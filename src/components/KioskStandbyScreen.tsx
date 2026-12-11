import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { HandLandmarker, PoseLandmarker } from '@mediapipe/tasks-vision';
import { useClinicalI18n, type ClinicalLang } from '@drtechcares/clinical-i18n';
import { selectClinicalCameraDeviceId } from '@drtechcares/face-client';
import {
  getCachedHandLandmarker,
  getCachedPoseLandmarker,
  getNextMonotonicHandDetectTs,
  getNextMonotonicPoseDetectTs,
} from '../lib/biometricVisionCache';
import { wasmComputeFrameMotionGate } from '../lib/rustBiometricsWasm';
import { playGameSfx } from '../lib/gameUiSfx';
import { DrTechCareLogo } from './DrTechCareLogo';
import {
  INITIAL_STANDBY_HAND_HOLD_STATE,
  STANDBY_HAND_WAKE_HOLD_MS,
  STANDBY_INTRO_EXIT_MS,
  STANDBY_INTRO_MAX_MS,
  STANDBY_INTRO_MIN_MS,
  STANDBY_WELCOME_COPY,
  advanceStandbyHandHold,
  evaluateTwoHandsRaised,
  playStandbyWelcomeVoice,
  smoothVisualProgress,
  type StandbyHandHoldState,
  type TwoHandsRaiseSample,
} from '../utils/standbyHandWakeHelpers';

export const STANDBY_HOLOGRAPHIC_HANDS_SRC = '/assets/standby-holographic-hands.jpg';

export {
  INITIAL_STANDBY_HAND_HOLD_STATE,
  STANDBY_HAND_WAKE_HOLD_MS,
  STANDBY_WELCOME_COPY,
  advanceStandbyHandHold,
  evaluateTwoHandsRaised,
  smoothVisualProgress,
};

export function formatStandbyClockHHMM(date: Date): string {
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

export function createSingleFireStandbyWake(onStart: () => void): () => void {
  let fired = false;
  return () => {
    if (fired) return;
    fired = true;
    onStart();
  };
}

export function sampleStandbySilkWaveY(
  xNorm: number,
  strandIndex: number,
  strandCount: number,
  timeSec: number,
  bandCenterY: number,
  bandHeight: number,
  secondary = false,
): number {
  const safeCount = Math.max(2, strandCount);
  const ratio = strandIndex / (safeCount - 1) - 0.5;
  const speed = secondary ? -0.78 : 0.94;
  const freq1 = secondary ? 5.1 : 6.2;
  const freq2 = secondary ? 10.6 : 12.1;
  const phase = timeSec * speed + ratio * (secondary ? 2.4 : 2.9);

  const primaryWave = Math.sin(xNorm * freq1 + phase) * (0.28 * bandHeight);
  const secondaryWave =
    Math.sin(xNorm * freq2 - timeSec * (speed * 0.62) + ratio * 4.2) * (0.11 * bandHeight);
  const swellWave =
    Math.cos(xNorm * 3.1 + timeSec * (secondary ? -0.44 : 0.48) + ratio * 1.4) * (0.09 * bandHeight);
  const strandSpread =
    ratio * bandHeight * (0.56 + 0.16 * Math.sin(xNorm * Math.PI + timeSec * 0.65));

  return bandCenterY + strandSpread + primaryWave + secondaryWave + swellWave;
}

export function computeStandbyFloatTransform(
  timeSec: number,
  cfg: {
    ampX: number;
    ampY: number;
    ampRotDeg: number;
    ampScale: number;
    freqX: number;
    freqY: number;
    phase: number;
  },
): { x: number; y: number; rotDeg: number; scale: number; opacity: number } {
  const x = Math.sin(timeSec * cfg.freqX + cfg.phase) * cfg.ampX;
  const y = Math.cos(timeSec * cfg.freqY + cfg.phase * 1.37) * cfg.ampY;
  const rotDeg = Math.sin(timeSec * (cfg.freqX * 0.72) + cfg.phase * 0.8) * cfg.ampRotDeg;
  const breathWave = Math.sin(timeSec * (cfg.freqY * 1.15) + cfg.phase * 1.9);
  const scale = 1 + breathWave * cfg.ampScale;
  const opacity = 0.82 + 0.18 * (0.5 + 0.5 * breathWave);

  return { x, y, rotDeg, scale, opacity };
}

export function computeHeartbeatScale(timeSec: number, cycleSec = 2.4): number {
  const safeCycle = Math.max(0.5, cycleSec);
  const p = (((timeSec % safeCycle) + safeCycle) % safeCycle) / safeCycle;
  const peak1 = Math.exp(-Math.pow((p - 0.14) / 0.045, 2)) * 0.075;
  const peak2 = Math.exp(-Math.pow((p - 0.28) / 0.055, 2)) * 0.045;
  return 1 + peak1 + peak2;
}

export function computeEcgSweepProgress(
  timeSec: number,
  cycleSec: number,
  phaseOffset = 0,
): number {
  const safeCycle = Math.max(0.5, cycleSec);
  const shifted = timeSec / safeCycle + phaseOffset;
  return ((shifted % 1) + 1) % 1;
}

type SegmentKey = 'a' | 'b' | 'c' | 'd' | 'e' | 'f' | 'g';

const SEGMENT_MAP: Record<string, readonly SegmentKey[]> = {
  '0': ['a', 'b', 'c', 'd', 'e', 'f'],
  '1': ['b', 'c'],
  '2': ['a', 'b', 'g', 'e', 'd'],
  '3': ['a', 'b', 'g', 'c', 'd'],
  '4': ['f', 'g', 'b', 'c'],
  '5': ['a', 'f', 'g', 'c', 'd'],
  '6': ['a', 'f', 'g', 'e', 'c', 'd'],
  '7': ['a', 'b', 'c'],
  '8': ['a', 'b', 'c', 'd', 'e', 'f', 'g'],
  '9': ['a', 'b', 'c', 'd', 'f', 'g'],
};

const SEGMENT_POLYGONS: Record<SegmentKey, string> = {
  a: '9,4 35,4 31,10 13,10',
  b: '37,6 41,10 41,34 37,37 33,33 33,12',
  c: '37,40 41,43 41,66 37,70 33,65 33,44',
  d: '13,66 31,66 35,72 9,72',
  e: '7,40 11,44 11,65 7,70 3,66 3,43',
  f: '7,6 11,12 11,33 7,37 3,34 3,10',
  g: '11,34 33,34 36,38 33,42 11,42 8,38',
};

export function SevenSegmentDigit({
  digit,
  className = '',
}: {
  digit: string;
  className?: string;
}) {
  const activeSegments = SEGMENT_MAP[digit] ?? SEGMENT_MAP['0'];

  return (
    <svg
      viewBox="0 0 44 76"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      data-testid="seven-segment-digit"
      data-digit={digit}
      className={`h-11 w-6 sm:h-12 sm:w-7 md:h-14 md:w-8 ${className}`}
      style={{
        filter: 'drop-shadow(0 0 8px rgba(165, 243, 252, 0.55))',
      }}
    >
      {activeSegments.map((key) => (
        <polygon key={key} points={SEGMENT_POLYGONS[key]} fill="#ffffff" />
      ))}
    </svg>
  );
}

export function SevenSegmentClock({
  timeText,
  colonRef,
}: {
  timeText: string;
  colonRef?: React.RefObject<HTMLDivElement | null>;
}) {
  const digits = timeText.replace(':', '').slice(0, 4).padEnd(4, '0').split('');

  return (
    <div
      data-testid="kiosk-standby-clock"
      data-time={timeText}
      aria-label={timeText}
      className="inline-flex items-center justify-center gap-1.5 sm:gap-2 select-none"
    >
      <SevenSegmentDigit digit={digits[0]} />
      <SevenSegmentDigit digit={digits[1]} />
      <div
        ref={colonRef}
        aria-hidden="true"
        className="standby-gpu-layer flex flex-col items-center justify-center gap-2.5 sm:gap-3 px-0.5 sm:px-1"
        style={{
          filter: 'drop-shadow(0 0 8px rgba(165, 243, 252, 0.6))',
        }}
      >
        <span className="block w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-[2px] bg-white" />
        <span className="block w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-[2px] bg-white" />
      </div>
      <SevenSegmentDigit digit={digits[2]} />
      <SevenSegmentDigit digit={digits[3]} />
    </div>
  );
}

const STANDBY_COPY: Record<
  ClinicalLang,
  {
    ariaWake: string;
  }
> = {
  th: {
    ariaWake: 'ยกมือทั้ง 2 ข้างค้างไว้ 3 วินาทีเพื่อเริ่มต้นใช้งานระบบ Dr.Tech.Care',
  },
  en: {
    ariaWake: 'Raise both hands for 3 seconds to start Dr.Tech.Care',
  },
  cn: {
    ariaWake: '举起双手保持3秒开始使用 Dr.Tech.Care',
  },
};

export type StandbySensorStatus = 'connecting' | 'ready' | 'unavailable';

export interface StandbyGestureUiState {
  sensorStatus: StandbySensorStatus;
  leftRaised: boolean;
  rightRaised: boolean;
  bothRaised: boolean;
  remainingSec: number;
  isHolding: boolean;
}

export interface KioskStandbyMotionRefs {
  handsStageRef: React.RefObject<HTMLDivElement | null>;
  handsOutlineRef: React.RefObject<HTMLImageElement | null>;
  colorRevealRef: React.RefObject<HTMLDivElement | null>;
  scanlineRef: React.RefObject<HTMLDivElement | null>;
}

/**
 * Full-Screen Cinematic Dr.Tech.Care Brand Intro Overlay shown right after the 3-second
 * two-hand raise completes, featuring the animated emblem, wordmark typography,
 * and warm Thai welcome voice subtitle.
 */
export function KioskBrandIntroOverlay({
  lang = 'th',
  isExiting = false,
  canSkip = false,
  onSkip,
}: {
  lang?: ClinicalLang;
  isExiting?: boolean;
  canSkip?: boolean;
  onSkip?: () => void;
}) {
  const welcome = STANDBY_WELCOME_COPY[lang] ?? STANDBY_WELCOME_COPY.th;

  return (
    <div
      data-testid="kiosk-brand-intro-overlay"
      data-no-ripple="true"
      data-no-lift="true"
      onClick={() => {
        if (canSkip) onSkip?.();
      }}
      className={`standby-intro-overlay fixed inset-0 z-50 flex flex-col items-center justify-center overflow-hidden px-6 text-center text-white select-none transition-all duration-400 ease-out ${
        isExiting ? 'opacity-0 scale-[1.03]' : 'opacity-100 scale-100'
      }`}
      style={{
        background:
          'radial-gradient(circle at 50% 42%, #0c6f9c 0%, #07447d 46%, #042556 100%)',
      }}
    >
      {/* Ambient Glowing Aurora Orbs */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-28 left-1/2 -translate-x-1/2 h-[440px] w-[440px] rounded-full opacity-45 blur-3xl"
        style={{
          background: 'radial-gradient(circle, rgba(45, 212, 191, 0.55) 0%, transparent 70%)',
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-32 left-1/2 -translate-x-1/2 h-[460px] w-[460px] rounded-full opacity-40 blur-3xl"
        style={{
          background: 'radial-gradient(circle, rgba(56, 189, 248, 0.5) 0%, transparent 72%)',
        }}
      />

      {/* Center Hero Brand Showcase */}
      <div className="relative z-10 flex flex-col items-center max-w-2xl">
        {/* Emblem with Expanding Holographic Halo Rings */}
        <div className="relative flex items-center justify-center mb-7">
          <div
            aria-hidden="true"
            className="standby-intro-ring-1 pointer-events-none absolute h-36 w-36 sm:h-44 sm:w-44 rounded-full border-2 border-cyan-200/55"
          />
          <div
            aria-hidden="true"
            className="standby-intro-ring-2 pointer-events-none absolute h-36 w-36 sm:h-44 sm:w-44 rounded-full border-2 border-emerald-300/45"
          />

          <div
            data-testid="kiosk-intro-logo"
            className="standby-intro-logo relative overflow-hidden flex h-28 w-28 sm:h-36 sm:w-36 items-center justify-center rounded-[32px] drop-shadow-[0_24px_45px_rgba(2,132,199,0.55)]"
          >
            <DrTechCareLogo variant="icon" className="relative z-10 h-full w-full" />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 rounded-[32px] bg-gradient-to-tr from-transparent via-white/15 to-white/25"
            />
          </div>
        </div>

        {/* Project Signature Font / Wordmark */}
        <div className="standby-intro-wordmark flex flex-col items-center">
          <h1
            data-testid="kiosk-intro-wordmark"
            className="text-4xl sm:text-6xl md:text-7xl font-black tracking-tight text-white drop-shadow-[0_6px_26px_rgba(3,28,66,0.48)] leading-none"
            style={{ fontFamily: "'Prompt', 'Inter', 'IBM Plex Sans Thai', sans-serif" }}
          >
            Dr.Tech.Care
          </h1>

          <div className="mt-4 inline-flex items-center gap-2 rounded-full border border-cyan-200/35 bg-white/14 px-5 py-1.5 backdrop-blur-md">
            <span className="h-2 w-2 rounded-full bg-emerald-300 shadow-[0_0_10px_#6ee7b7]" />
            <span className="text-xs sm:text-sm font-extrabold tracking-[0.22em] text-cyan-50 uppercase">
              {welcome.badgeLabel}
            </span>
          </div>

          <div
            aria-hidden="true"
            className="mt-6 h-0.5 w-44 sm:w-56 rounded-full bg-gradient-to-r from-transparent via-cyan-200/80 to-transparent"
          />
        </div>

        {/* Welcome Message + Live Voice Equalizer Bars */}
        <div className="standby-intro-caption mt-6 space-y-2.5 px-4">
          <p
            data-testid="kiosk-intro-welcome-headline"
            className="text-xl sm:text-3xl font-extrabold text-white drop-shadow-[0_2px_12px_rgba(4,34,74,0.45)]"
            style={{ fontFamily: "'Prompt', 'IBM Plex Sans Thai', sans-serif" }}
          >
            {welcome.headline}
          </p>
          <p
            data-testid="kiosk-intro-welcome-subline"
            className="text-base sm:text-xl font-semibold text-cyan-100/95"
            style={{ fontFamily: "'Prompt', 'IBM Plex Sans Thai', sans-serif" }}
          >
            {welcome.subline}
          </p>

          {/* 5-bar smooth voice wave indicator */}
          <div
            aria-hidden="true"
            className="pt-3 flex items-end justify-center gap-1.5 h-8"
          >
            {[0, 140, 280, 180, 80].map((delayMs, idx) => (
              <span
                key={idx}
                className="standby-intro-voice-bar w-1.5 rounded-full bg-gradient-to-t from-cyan-300 to-emerald-200"
                style={{
                  height: idx === 2 ? '26px' : idx === 1 || idx === 3 ? '20px' : '14px',
                  animationDelay: `${delayMs}ms`,
                }}
              />
            ))}
          </div>
        </div>
      </div>

      {/* Subtle Optional Skip Pill */}
      {canSkip && onSkip && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onSkip();
          }}
          className="absolute bottom-8 z-20 rounded-full border border-white/25 bg-white/10 px-5 py-2 text-xs sm:text-sm font-bold text-cyan-50/90 backdrop-blur-md transition hover:bg-white/20 cursor-pointer"
        >
          {welcome.skipLabel}
        </button>
      )}
    </div>
  );
}

export function KioskStandbyView({
  timeText: _timeText,
  lang = 'th',
  onWake,
  wakeRipple = null,
  isWaking = false,
  gestureUi,
  motionRefs,
}: {
  timeText?: string;
  lang?: ClinicalLang;
  onWake: (e?: { clientX?: number; clientY?: number }) => void;
  wakeRipple?: { xPct: number; yPct: number } | null;
  isWaking?: boolean;
  gestureUi?: StandbyGestureUiState;
  motionRefs?: KioskStandbyMotionRefs;
}) {
  const copy = STANDBY_COPY[lang] ?? STANDBY_COPY.th;
  const activeGesture: StandbyGestureUiState = gestureUi ?? {
    sensorStatus: 'ready',
    leftRaised: false,
    rightRaised: false,
    bothRaised: false,
    remainingSec: 3,
    isHolding: false,
  };

  return (
    <div
      data-testid="kiosk-standby-screen"
      data-no-ripple="true"
      data-no-lift="true"
      onClick={(e) => onWake(e)}
      aria-label={copy.ariaWake}
      className={`animate-view-enter standby-gpu-layer h-[100dvh] min-h-[100dvh] w-full bg-[#000000] relative overflow-hidden flex items-center justify-center select-none cursor-pointer transition-all duration-300 ease-out ${
        isWaking ? 'opacity-0 scale-[1.035]' : 'opacity-100 scale-100'
      }`}
      style={{
        backgroundColor: '#000000',
      }}
    >
      {/* Wake Expanding Ripple Overlay */}
      {wakeRipple && (
        <div
          aria-hidden="true"
          data-testid="standby-wake-ripple"
          className="animate-standby-wake-ripple pointer-events-none absolute z-30 h-56 w-56 rounded-full border-2 border-cyan-100/80"
          style={{
            left: `${wakeRipple.xPct}%`,
            top: `${wakeRipple.yPct}%`,
            background:
              'radial-gradient(circle, rgba(165, 243, 252, 0.34) 0%, rgba(56, 189, 248, 0.14) 55%, transparent 72%)',
          }}
        />
      )}

      <button
        type="button"
        data-testid="kiosk-standby-start-btn"
        aria-label={copy.ariaWake}
        onClick={(e) => {
          e.stopPropagation();
          onWake(e);
        }}
        className="relative flex items-center justify-center w-full h-full bg-transparent border-0 p-0 focus:outline-none cursor-pointer overflow-hidden"
      >
        <div
          ref={motionRefs?.handsStageRef}
          className="standby-gpu-layer relative shrink-0 w-[min(128vw,192dvh)] aspect-[16/9]"
        >
          {/* Layer 1: Idle Monochrome Wireframe Outlines before hands are raised */}
          <img
            ref={motionRefs?.handsOutlineRef}
            data-testid="standby-hands-outline-layer"
            src={STANDBY_HOLOGRAPHIC_HANDS_SRC}
            alt=""
            draggable={false}
            className="standby-gpu-layer h-full w-full object-contain pointer-events-none select-none mix-blend-screen"
            style={{
              filter: 'grayscale(100%) brightness(0.78) contrast(1.45)',
              opacity: 0.68,
            }}
          />

          {/* Layer 2: Subtle Single-Hand Side Preview when 1 hand lifts first */}
          {activeGesture.leftRaised !== activeGesture.rightRaised && !activeGesture.isHolding && (
            <div
              data-testid="standby-hands-side-hint-layer"
              aria-hidden="true"
              className="pointer-events-none absolute inset-0"
              style={{
                clipPath: activeGesture.leftRaised
                  ? 'inset(0% 50% 0% 0%)'
                  : 'inset(0% 0% 0% 50%)',
                opacity: 0.34,
              }}
            >
              <img
                src={STANDBY_HOLOGRAPHIC_HANDS_SRC}
                alt=""
                draggable={false}
                className="h-full w-full object-contain pointer-events-none select-none mix-blend-screen"
                style={{
                  filter: 'saturate(1.25) brightness(1.05)',
                }}
              />
            </div>
          )}

          {/* Layer 3: Full-Color Rising Reveal Layer driven at 60FPS */}
          <div
            ref={motionRefs?.colorRevealRef}
            data-testid="standby-hands-color-reveal"
            aria-hidden="true"
            className="standby-gpu-layer pointer-events-none absolute inset-0"
            style={{
              clipPath: 'inset(100% 0% 0% 0%)',
              opacity: 0,
            }}
          >
            <img
              src={STANDBY_HOLOGRAPHIC_HANDS_SRC}
              alt=""
              draggable={false}
              className="h-full w-full object-contain pointer-events-none select-none mix-blend-screen"
              style={{
                filter: 'saturate(1.4) brightness(1.18) contrast(1.08)',
              }}
            />
          </div>

          {/* Layer 4: Rising Luminous Scanline Beam marking active color-fill progress */}
          <div
            ref={motionRefs?.scanlineRef}
            data-testid="standby-hands-scanline"
            aria-hidden="true"
            className="standby-gpu-layer pointer-events-none absolute inset-x-[6%] h-[2px] rounded-full"
            style={{
              top: '100%',
              opacity: 0,
              background:
                'linear-gradient(90deg, transparent 0%, rgba(34,211,238,0.85) 22%, rgba(251,191,36,0.95) 50%, rgba(34,211,238,0.85) 78%, transparent 100%)',
              boxShadow: '0 0 18px 3px rgba(34,211,238,0.65)',
            }}
          />
        </div>
      </button>
    </div>
  );
}

export interface KioskStandbyScreenProps {
  onStart: () => void;
  initialDate?: Date;
}

export function KioskStandbyScreen({ onStart, initialDate }: KioskStandbyScreenProps) {
  const { lang } = useClinicalI18n();
  const [timeText, setTimeText] = useState<string>(() =>
    formatStandbyClockHHMM(initialDate ?? new Date()),
  );
  const [wakeRipple, setWakeRipple] = useState<{ xPct: number; yPct: number } | null>(null);
  const [phase, setPhase] = useState<'standby' | 'intro'>('standby');
  const [isIntroExiting, setIsIntroExiting] = useState(false);
  const [canSkipIntro, setCanSkipIntro] = useState(false);
  const [gestureUi, setGestureUi] = useState<StandbyGestureUiState>({
    sensorStatus: 'connecting',
    leftRaised: false,
    rightRaised: false,
    bothRaised: false,
    remainingSec: 3,
    isHolding: false,
  });

  const onStartRef = useRef(onStart);
  onStartRef.current = onStart;
  const langRef = useRef<ClinicalLang>(lang);
  langRef.current = lang;

  const hiddenVideoRef = useRef<HTMLVideoElement | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const handSampleRef = useRef<TwoHandsRaiseSample>({
    personDetected: false,
    leftRaised: false,
    rightRaised: false,
    bothRaised: false,
    raisedCount: 0,
  });
  const holdStateRef = useRef<StandbyHandHoldState>({ ...INITIAL_STANDBY_HAND_HOLD_STATE });
  const visualProgressRef = useRef(0);
  const lastAnnouncedSecRef = useRef<number | null>(null);
  const introStartedRef = useRef(false);
  const stopVoiceRef = useRef<(() => void) | null>(null);
  const introMinTimerRef = useRef<number | null>(null);
  const introMaxTimerRef = useRef<number | null>(null);
  const introSkipUnlockTimerRef = useRef<number | null>(null);
  const introExitTimerRef = useRef<number | null>(null);
  const introMinDoneRef = useRef(false);
  const introVoiceDoneRef = useRef(false);

  const singleWake = useMemo(() => createSingleFireStandbyWake(() => onStartRef.current()), []);

  const stopStandbyCamera = useCallback(() => {
    const stream = cameraStreamRef.current;
    cameraStreamRef.current = null;
    if (stream) {
      stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      });
    }
    if (hiddenVideoRef.current) {
      try {
        hiddenVideoRef.current.srcObject = null;
      } catch {
        // Ignore cleanup errors
      }
    }
  }, []);

  const finishIntroAndEnterKiosk = useCallback(() => {
    if (introExitTimerRef.current !== null) return;
    if (introMinTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(introMinTimerRef.current);
      introMinTimerRef.current = null;
    }
    if (introMaxTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(introMaxTimerRef.current);
      introMaxTimerRef.current = null;
    }
    if (introSkipUnlockTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(introSkipUnlockTimerRef.current);
      introSkipUnlockTimerRef.current = null;
    }
    setIsIntroExiting(true);
    if (typeof window === 'undefined') {
      singleWake();
      return;
    }
    introExitTimerRef.current = window.setTimeout(() => {
      introExitTimerRef.current = null;
      stopVoiceRef.current?.();
      stopVoiceRef.current = null;
      singleWake();
    }, STANDBY_INTRO_EXIT_MS);
  }, [singleWake]);

  const startBrandIntroSequence = useCallback(
    (e?: { clientX?: number; clientY?: number }) => {
      if (introStartedRef.current) return;
      introStartedRef.current = true;
      stopStandbyCamera();

      if (
        typeof window !== 'undefined' &&
        e &&
        typeof e.clientX === 'number' &&
        typeof e.clientY === 'number' &&
        (e.clientX > 0 || e.clientY > 0)
      ) {
        const vw = Math.max(1, window.innerWidth);
        const vh = Math.max(1, window.innerHeight);
        setWakeRipple({
          xPct: Math.min(95, Math.max(5, (e.clientX / vw) * 100)),
          yPct: Math.min(95, Math.max(5, (e.clientY / vh) * 100)),
        });
      } else {
        setWakeRipple({ xPct: 50, yPct: 50 });
      }

      playGameSfx('unlock');
      setPhase('intro');

      if (typeof window === 'undefined') {
        singleWake();
        return;
      }

      introMinDoneRef.current = false;
      introVoiceDoneRef.current = false;

      const tryComplete = () => {
        if (introMinDoneRef.current && introVoiceDoneRef.current) {
          finishIntroAndEnterKiosk();
        }
      };

      stopVoiceRef.current = playStandbyWelcomeVoice(langRef.current, {
        onEnd: () => {
          introVoiceDoneRef.current = true;
          tryComplete();
        },
      });

      introSkipUnlockTimerRef.current = window.setTimeout(() => {
        introSkipUnlockTimerRef.current = null;
        setCanSkipIntro(true);
      }, 1400);

      introMinTimerRef.current = window.setTimeout(() => {
        introMinTimerRef.current = null;
        introMinDoneRef.current = true;
        tryComplete();
      }, STANDBY_INTRO_MIN_MS);

      introMaxTimerRef.current = window.setTimeout(() => {
        introMaxTimerRef.current = null;
        introMinDoneRef.current = true;
        introVoiceDoneRef.current = true;
        finishIntroAndEnterKiosk();
      }, STANDBY_INTRO_MAX_MS);
    },
    [finishIntroAndEnterKiosk, singleWake, stopStandbyCamera],
  );

  const startBrandIntroRef = useRef(startBrandIntroSequence);
  startBrandIntroRef.current = startBrandIntroSequence;

  useEffect(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.getVoices();
      } catch {
        // Ignore unavailable voice synthesis warm-up
      }
    }
    return () => {
      stopStandbyCamera();
      stopVoiceRef.current?.();
      stopVoiceRef.current = null;
      if (typeof window !== 'undefined') {
        if (introMinTimerRef.current !== null) window.clearTimeout(introMinTimerRef.current);
        if (introMaxTimerRef.current !== null) window.clearTimeout(introMaxTimerRef.current);
        if (introSkipUnlockTimerRef.current !== null) {
          window.clearTimeout(introSkipUnlockTimerRef.current);
        }
        if (introExitTimerRef.current !== null) window.clearTimeout(introExitTimerRef.current);
      }
    };
  }, [stopStandbyCamera]);

  // Background Touchless 2-Hand-Raise Detector (MediaPipe PoseLandmarker on hidden video)
  useEffect(() => {
    if (
      phase !== 'standby' ||
      typeof window === 'undefined' ||
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      return;
    }

    let cancelled = false;
    let poseLandmarker: PoseLandmarker | null = null;
    let handLandmarker: HandLandmarker | null = null;
    let pollTimerId: number | null = null;
    let lastVideoTime = -1;

    async function initGestureCamera() {
      try {
        const deviceId = await selectClinicalCameraDeviceId().catch(() => undefined);
        // 320x240 @ 15fps uses 4x fewer pixels than 640x480 @ 30fps while remaining razor-sharp for 2-hand wake
        const constraintChain: MediaTrackConstraints[] = deviceId
          ? [
              { deviceId: { ideal: deviceId }, width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 15, max: 20 } },
              { deviceId: { ideal: deviceId }, width: { ideal: 640 }, height: { ideal: 480 } },
              { deviceId: { ideal: deviceId } },
              { width: { ideal: 320 }, height: { ideal: 240 }, facingMode: 'user' },
            ]
          : [
              { width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 15, max: 20 }, facingMode: 'user' },
              { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
              { facingMode: 'user' },
            ];

        let stream: MediaStream | null = null;
        for (const vc of constraintChain) {
          try {
            stream = await navigator.mediaDevices.getUserMedia({ video: vc, audio: false });
            break;
          } catch {
            // Try next fallback constraint
          }
        }
        if (!stream) {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        }

        if (cancelled || introStartedRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        cameraStreamRef.current = stream;
        const video = hiddenVideoRef.current;
        if (!video) {
          stopStandbyCamera();
          return;
        }
        video.srcObject = stream;
        await video.play().catch(() => {});
        if (cancelled || introStartedRef.current) {
          stopStandbyCamera();
          return;
        }

        const [poseRes, handRes] = await Promise.allSettled([
          getCachedPoseLandmarker({ numPoses: 1 }),
          getCachedHandLandmarker({ numHands: 2, minConfidence: 0.42 }),
        ]);
        if (cancelled || introStartedRef.current) {
          stopStandbyCamera();
          return;
        }
        poseLandmarker = poseRes.status === 'fulfilled' ? poseRes.value.instance : null;
        handLandmarker = handRes.status === 'fulfilled' ? handRes.value.instance : null;
        if (!poseLandmarker && !handLandmarker) {
          throw new Error('Standby hand and pose detectors unavailable');
        }

        setGestureUi((prev) =>
          prev.sensorStatus === 'ready' ? prev : { ...prev, sensorStatus: 'ready' },
        );

        // Rust v9.0 Optical Motion Gate (64x48 thumbnail checked in ~0.015ms!)
        const MOTION_W = 64;
        const MOTION_H = 48;
        const motionCanvas = document.createElement('canvas');
        motionCanvas.width = MOTION_W;
        motionCanvas.height = MOTION_H;
        const motionCtx = motionCanvas.getContext('2d', { willReadFrequently: true, alpha: false });
        let prevMotionRgba: Uint8ClampedArray | null = null;
        let lastPoseInferAtMs = 0;
        let activeMotionUntilMs = 0;
        let emaInferMs = 16;
        const getStandbyPerfSnapshot = () => {
          const eco = emaInferMs >= 38;
          return {
            tier: eco ? ('ECO_SAVER' as const) : ('BALANCED' as const),
            standbyPollMs: eco ? 170 : 115,
            recommendedDpr: eco ? 1.0 : 1.25,
          };
        };

        const detectStep = () => {
          if (cancelled || introStartedRef.current) return;
          const v = hiddenVideoRef.current;
          let nextPollMs = getStandbyPerfSnapshot().standbyPollMs;
          if (
            v &&
            (poseLandmarker || handLandmarker) &&
            v.readyState >= 2 &&
            v.videoWidth > 0 &&
            v.currentTime !== lastVideoTime &&
            !(typeof document !== 'undefined' && document.hidden)
          ) {
            lastVideoTime = v.currentTime;
            try {
              const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
              const prevSample = handSampleRef.current;
              const handsCurrentlyActive =
                prevSample.leftRaised || prevSample.rightRaised || prevSample.bothRaised;

              // Check tiny 64x48 Rust SIMD128 motion gate BEFORE running heavy MediaPipe Pose
              let shouldRunPose =
                handsCurrentlyActive ||
                nowMs < activeMotionUntilMs ||
                nowMs - lastPoseInferAtMs >= 1150;

              if (motionCtx) {
                motionCtx.drawImage(v, 0, 0, MOTION_W, MOTION_H);
                const currRgba = motionCtx.getImageData(0, 0, MOTION_W, MOTION_H).data;
                if (prevMotionRgba) {
                  const gate = wasmComputeFrameMotionGate(
                    prevMotionRgba,
                    currRgba,
                    MOTION_W,
                    MOTION_H,
                    12,
                    0.014,
                  );
                  if (gate.motionDetected) {
                    activeMotionUntilMs = nowMs + 1800;
                    shouldRunPose = true;
                  }
                } else {
                  shouldRunPose = true;
                }
                if (!prevMotionRgba || prevMotionRgba.length !== currRgba.length) {
                  prevMotionRgba = new Uint8ClampedArray(currRgba);
                } else {
                  prevMotionRgba.set(currRgba);
                }
              }

              if (shouldRunPose) {
                const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
                const landmarks = poseLandmarker
                  ? poseLandmarker.detectForVideo(v, getNextMonotonicPoseDetectTs(nowMs)).landmarks?.[0]
                  : undefined;
                let nextSample = evaluateTwoHandsRaised(landmarks, prevSample);

                if (!nextSample.bothRaised && handLandmarker) {
                  try {
                    const handRes = handLandmarker.detectForVideo(
                      v,
                      getNextMonotonicHandDetectTs(nowMs),
                    );
                    const raisedPts: Array<{ x: number; y: number }> = [];
                    for (const h of handRes.landmarks ?? []) {
                      const anchor = h[9] ?? h[0];
                      if (
                        anchor &&
                        Number.isFinite(anchor.x) &&
                        Number.isFinite(anchor.y) &&
                        anchor.y <= 0.86
                      ) {
                        raisedPts.push({ x: anchor.x, y: anchor.y });
                      }
                    }
                    let distinctCount = 0;
                    if (raisedPts.length >= 2) {
                      for (let i = 0; i < raisedPts.length; i += 1) {
                        for (let j = i + 1; j < raisedPts.length; j += 1) {
                          if (
                            Math.hypot(
                              raisedPts[i].x - raisedPts[j].x,
                              raisedPts[i].y - raisedPts[j].y,
                            ) >= 0.08
                          ) {
                            distinctCount = 2;
                            break;
                          }
                        }
                        if (distinctCount === 2) break;
                      }
                    }
                    if (distinctCount >= 2) {
                      nextSample = {
                        personDetected: true,
                        leftRaised: true,
                        rightRaised: true,
                        bothRaised: true,
                        raisedCount: 2,
                      };
                    } else if (raisedPts.length >= 1) {
                      const singleLeft = raisedPts[0].x >= 0.5;
                      const leftUp = nextSample.leftRaised || singleLeft;
                      const rightUp = nextSample.rightRaised || !singleLeft;
                      const bothUp = leftUp && rightUp;
                      nextSample = {
                        personDetected: true,
                        leftRaised: leftUp,
                        rightRaised: rightUp,
                        bothRaised: bothUp,
                        raisedCount: bothUp ? 2 : 1,
                      };
                    }
                  } catch {
                    // Ignore single-frame hand detector error
                  }
                }

                const inferMs =
                  (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
                lastPoseInferAtMs = nowMs;
                emaInferMs = emaInferMs * 0.8 + Math.min(120, Math.max(4, inferMs)) * 0.2;
                const snap = getStandbyPerfSnapshot();
                nextPollMs = handsCurrentlyActive
                  ? Math.min(72, snap.standbyPollMs)
                  : snap.standbyPollMs;

                handSampleRef.current = nextSample;

                if (
                  nextSample.leftRaised !== prevSample.leftRaised ||
                  nextSample.rightRaised !== prevSample.rightRaised ||
                  nextSample.bothRaised !== prevSample.bothRaised
                ) {
                  setGestureUi((prev) => ({
                    ...prev,
                    leftRaised: nextSample.leftRaised,
                    rightRaised: nextSample.rightRaised,
                    bothRaised: nextSample.bothRaised,
                  }));
                }
              } else {
                // Static room: sleep gently at ~220ms so CPU/GPU drops near zero
                nextPollMs = Math.max(190, getStandbyPerfSnapshot().standbyPollMs + 50);
              }
            } catch {
              // Ignore single-frame detection errors cleanly
            }
          }
          pollTimerId = window.setTimeout(detectStep, nextPollMs);
        };

        detectStep();
      } catch {
        if (!cancelled) {
          setGestureUi((prev) => ({ ...prev, sensorStatus: 'unavailable' }));
        }
      }
    }

    void initGestureCamera();

    return () => {
      cancelled = true;
      if (pollTimerId !== null) {
        window.clearTimeout(pollTimerId);
      }
      stopStandbyCamera();
    };
  }, [phase, stopStandbyCamera]);

  const handsStageRef = useRef<HTMLDivElement | null>(null);
  const handsOutlineRef = useRef<HTMLImageElement | null>(null);
  const colorRevealRef = useRef<HTMLDivElement | null>(null);
  const scanlineRef = useRef<HTMLDivElement | null>(null);

  const motionRefs = useMemo<KioskStandbyMotionRefs>(
    () => ({
      handsStageRef,
      handsOutlineRef,
      colorRevealRef,
      scanlineRef,
    }),
    [],
  );

  // Unified 60FPS Holographic Hands Color-Reveal & 3-Second Hold Progress Engine
  useEffect(() => {
    if (
      phase !== 'standby' ||
      typeof window === 'undefined' ||
      typeof window.requestAnimationFrame !== 'function'
    ) {
      return;
    }

    let rafId = 0;
    const startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let prevFrameMs = startMs;

    const drawFluidFrame = (nowMs: number) => {
      if (typeof document !== 'undefined' && document.hidden) {
        prevFrameMs = nowMs;
        rafId = window.requestAnimationFrame(drawFluidFrame);
        return;
      }

      const dtMs = Math.max(0, Math.min(100, nowMs - prevFrameMs));
      prevFrameMs = nowMs;
      const t = (nowMs - startMs) / 1000;

      // 0. Advance 3-Second Two-Hand Hold Timer & Smooth Visual Progress
      if (!introStartedRef.current) {
        const prevHold = holdStateRef.current;
        const nextHold = advanceStandbyHandHold(prevHold, {
          bothRaised: handSampleRef.current.bothRaised,
          dtMs,
          targetHoldMs: STANDBY_HAND_WAKE_HOLD_MS,
        });
        holdStateRef.current = nextHold;

        const visualProg = smoothVisualProgress(
          visualProgressRef.current,
          nextHold.progress,
          dtMs,
        );
        visualProgressRef.current = visualProg;

        const isHoldingNow = nextHold.holdMs > 30;
        const wasHolding = prevHold.holdMs > 30;

        if (isHoldingNow && lastAnnouncedSecRef.current !== nextHold.remainingSec) {
          lastAnnouncedSecRef.current = nextHold.remainingSec;
          if (nextHold.remainingSec === 3) {
            playGameSfx('tap');
          } else if (nextHold.remainingSec === 2) {
            playGameSfx('rep');
          } else if (nextHold.remainingSec === 1) {
            playGameSfx('combo', { comboCount: 3 });
          }
        } else if (!isHoldingNow) {
          lastAnnouncedSecRef.current = null;
        }

        if (isHoldingNow !== wasHolding || prevHold.remainingSec !== nextHold.remainingSec) {
          setGestureUi((prev) => ({
            ...prev,
            isHolding: isHoldingNow,
            remainingSec: nextHold.remainingSec,
          }));
        }

        if (nextHold.completed) {
          startBrandIntroRef.current();
          return;
        }
      }

      // 1. 60FPS GPU-only Color Reveal & Idle Wireframe Breathing on the Hands Artwork
      const activeProg = visualProgressRef.current;
      const topInsetPct = Math.max(0, Math.min(100, (1 - activeProg) * 100));

      if (handsStageRef.current) {
        const boostScale = 1 + activeProg * 0.03;
        handsStageRef.current.style.transform = `scale(${boostScale.toFixed(4)})`;
      }
      if (handsOutlineRef.current) {
        const breathAlpha = 0.56 + 0.2 * (0.5 + 0.5 * Math.sin(t * 1.4));
        handsOutlineRef.current.style.opacity = breathAlpha.toFixed(3);
      }
      if (colorRevealRef.current) {
        colorRevealRef.current.style.clipPath = `inset(${topInsetPct.toFixed(2)}% 0% 0% 0%)`;
        colorRevealRef.current.style.opacity = activeProg > 0.004 ? '1' : '0';
      }
      if (scanlineRef.current) {
        scanlineRef.current.style.top = `${topInsetPct.toFixed(2)}%`;
        scanlineRef.current.style.opacity =
          activeProg > 0.01 && activeProg < 0.99 ? '0.92' : '0';
      }

      rafId = window.requestAnimationFrame(drawFluidFrame);
    };

    rafId = window.requestAnimationFrame(drawFluidFrame);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [phase]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncClock = () => {
      setTimeText(formatStandbyClockHHMM(new Date()));
    };
    const timerId = window.setInterval(syncClock, 1000);
    return () => window.clearInterval(timerId);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (phase === 'standby') {
          startBrandIntroSequence();
        } else if (canSkipIntro) {
          finishIntroAndEnterKiosk();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [phase, canSkipIntro, startBrandIntroSequence, finishIntroAndEnterKiosk]);

  return (
    <>
      {/* Hidden Low-Bandwidth Camera Feed for Touchless 2-Hand-Raise Standby Wake */}
      {phase === 'standby' && (
        <video
          ref={hiddenVideoRef}
          muted
          playsInline
          autoPlay
          aria-hidden="true"
          className="sr-only pointer-events-none"
        />
      )}

      {phase === 'standby' ? (
        <KioskStandbyView
          timeText={timeText}
          lang={lang}
          onWake={startBrandIntroSequence}
          wakeRipple={wakeRipple}
          isWaking={false}
          gestureUi={gestureUi}
          motionRefs={motionRefs}
        />
      ) : (
        <KioskBrandIntroOverlay
          lang={lang}
          isExiting={isIntroExiting}
          canSkip={canSkipIntro}
          onSkip={finishIntroAndEnterKiosk}
        />
      )}
    </>
  );
}
