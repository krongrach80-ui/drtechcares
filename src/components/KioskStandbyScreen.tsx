import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PoseLandmarker } from '@mediapipe/tasks-vision';
import { MotionConfig, motion } from 'framer-motion';
import { useClinicalI18n, type ClinicalLang } from '@drtechcares/clinical-i18n';
import { selectClinicalCameraDeviceId } from '@drtechcares/face-client';
import { Check } from 'lucide-react';
import {
  getCachedPoseLandmarker,
  getNextMonotonicPoseDetectTs,
} from '../lib/biometricVisionCache';
import { wasmComputeFrameMotionGate } from '../lib/rustBiometricsWasm';
import { playGameSfx } from '../lib/gameUiSfx';
import { MorTechMascot } from './MorTechMascot';
import { DoctorOtterLiveRig } from './DoctorOtterLiveRig';
import { DrTechCareLogo } from './DrTechCareLogo';
import {
  getKioskStepVoiceScript,
  speakNaturalKioskStep,
} from '../utils/kioskNaturalVoice';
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
      className={`h-20 w-12 sm:h-24 sm:w-14 md:h-28 md:w-16 lg:h-[132px] lg:w-[76px] ${className}`}
      style={{
        filter: 'drop-shadow(0 0 16px rgba(165, 243, 252, 0.72))',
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
      className="inline-flex items-center justify-center gap-3 sm:gap-4 md:gap-5 select-none"
    >
      <SevenSegmentDigit digit={digits[0]} />
      <SevenSegmentDigit digit={digits[1]} />
      <div
        ref={colonRef}
        aria-hidden="true"
        className="standby-gpu-layer flex flex-col items-center justify-center gap-5 sm:gap-6 md:gap-7 px-1.5 sm:px-2.5"
        style={{
          filter: 'drop-shadow(0 0 14px rgba(165, 243, 252, 0.75))',
        }}
      >
        <span className="block w-3 h-3 sm:w-3.5 sm:h-3.5 md:w-4 md:h-4 rounded-[3px] bg-white" />
        <span className="block w-3 h-3 sm:w-3.5 sm:h-3.5 md:w-4 md:h-4 rounded-[3px] bg-white" />
      </div>
      <SevenSegmentDigit digit={digits[2]} />
      <SevenSegmentDigit digit={digits[3]} />
    </div>
  );
}

const STANDBY_COPY: Record<
  ClinicalLang,
  {
    ctaLabel: string;
    ctaHoldingPrefix: string;
    ctaHoldingSuffix: string;
    tagline: string;
    ariaWake: string;
    leftHandLabel: string;
    rightHandLabel: string;
    sensorConnecting: string;
    sensorReady: string;
    sensorOneHand: string;
    sensorHolding: string;
    sensorFallback: string;
  }
> = {
  th: {
    ctaLabel: 'ยกมือ 1 ข้าง หรือ 2 ข้าง ค้างไว้ 3 วินาทีเพื่อเริ่มต้น',
    ctaHoldingPrefix: 'ค้างไว้สักครู่ อีก',
    ctaHoldingSuffix: 'วินาที',
    tagline: 'ระบบฟื้นฟูกายภาพบำบัดผู้สูงอายุอัจฉริยะ',
    ariaWake: 'ยกมือ 1 ข้าง หรือ 2 ข้างค้างไว้ 3 วินาทีเพื่อเริ่มต้นใช้งานระบบ Dr.Tech.Care',
    leftHandLabel: 'มือซ้าย',
    rightHandLabel: 'มือขวา',
    sensorConnecting: 'กำลังเปิดกล้อง AI ตรวจจับการยกมือ...',
    sensorReady: 'ยืนหน้าตู้แล้วยกมือข้างที่ถนัด 1 ข้าง หรือยกทั้ง 2 ข้างได้เลยครับ',
    sensorOneHand: 'ตรวจพบการยกมือแล้ว ค้างไว้สักครู่กำลังเริ่มต้นครับ',
    sensorHolding: 'ตรวจพบการยกมือแล้ว กำลังเริ่มต้นอย่างนุ่มนวล',
    sensorFallback: 'ไม่พบกล้อง — สามารถแตะหน้าจอเพื่อเริ่มต้นได้ทันที',
  },
  en: {
    ctaLabel: 'Raise 1 Hand or Both Hands for 3 Seconds to Start',
    ctaHoldingPrefix: 'Hold steady for',
    ctaHoldingSuffix: 'sec',
    tagline: 'Intelligent Elderly Physical Rehabilitation System',
    ariaWake: 'Raise 1 hand or both hands for 3 seconds to start Dr.Tech.Care',
    leftHandLabel: 'Left Hand',
    rightHandLabel: 'Right Hand',
    sensorConnecting: 'Starting AI gesture camera...',
    sensorReady: 'Stand in view and raise either 1 hand or both hands',
    sensorOneHand: 'Hand detected — keep holding smoothly to start',
    sensorHolding: 'Hand detected — waking smoothly',
    sensorFallback: 'Camera unavailable — tap screen to begin',
  },
  cn: {
    ctaLabel: '举起单手或双手保持 3 秒即可开始',
    ctaHoldingPrefix: '请保持举手',
    ctaHoldingSuffix: '秒',
    tagline: '智能老年物理康复治疗系统',
    ariaWake: '举起单手或双手保持 3 秒开始使用 Dr.Tech.Care',
    leftHandLabel: '左手',
    rightHandLabel: '右手',
    sensorConnecting: '正在启动 AI 手势识别摄像头...',
    sensorReady: '请站在屏幕前举起任意一只手或双手即可启动',
    sensorOneHand: '已检测到举手 — 请继续保持片刻即可开始',
    sensorHolding: '已检测到举手，正在平滑启动',
    sensorFallback: '未检测到摄像头 — 可点击屏幕开始',
  },
};

function buildPrimarySilkWaves() {
  return Array.from({ length: 14 }, (_, idx) => {
    const offset = idx * 14 - 84;
    const ctrlA = 320 + idx * 16;
    const ctrlB = 820 - idx * 12;
    const yStart = 240 + offset * 0.45;
    const yMid1 = 90 + offset * 0.85;
    const yMid2 = 415 - offset * 0.72;
    const yEnd = 225 + offset * 0.52;
    const opacity = (0.04 + (1 - Math.abs(idx - 6.5) / 7) * 0.1).toFixed(3);
    return {
      key: idx,
      d: `M -60 ${yStart} C ${ctrlA} ${yMid1}, ${ctrlB} ${yMid2}, 1260 ${yEnd}`,
      opacity,
    };
  });
}

function buildSecondarySilkWaves() {
  return Array.from({ length: 8 }, (_, idx) => {
    const offset = idx * 18 - 54;
    const opacity = (0.03 + (1 - Math.abs(idx - 3.5) / 4) * 0.08).toFixed(3);
    return {
      key: idx,
      d: `M -60 ${310 + offset * 0.5} C 360 ${440 - offset * 0.75}, 780 ${110 + offset * 0.8}, 1260 ${290 - offset * 0.45}`,
      opacity,
    };
  });
}

const DEFAULT_PRIMARY_SILK_WAVES = buildPrimarySilkWaves();
const DEFAULT_SECONDARY_SILK_WAVES = buildSecondarySilkWaves();
const ECG_TOP_PATH =
  'M 0 64 L 78 64 L 94 46 L 106 72 L 122 14 L 138 96 L 154 52 L 166 64 L 194 64 L 208 48 L 218 70 L 232 28 L 246 86 L 260 56 L 272 64 L 360 64';
const ECG_BOTTOM_PATH =
  'M 0 70 L 42 70 L 58 54 L 70 76 L 86 24 L 102 102 L 118 58 L 132 70 L 188 70 L 204 54 L 218 76 L 236 16 L 254 108 L 272 56 L 288 70 L 460 70';

const PLUS_FLOAT_CONFIGS = [
  { ampX: 7, ampY: 13, ampRotDeg: 4.5, ampScale: 0.055, freqX: 0.42, freqY: 0.56, phase: 0.2 },
  { ampX: 9, ampY: 11, ampRotDeg: 5.2, ampScale: 0.048, freqX: 0.36, freqY: 0.49, phase: 1.7 },
  { ampX: 6, ampY: 12, ampRotDeg: 4.8, ampScale: 0.052, freqX: 0.46, freqY: 0.61, phase: 3.1 },
  { ampX: 8, ampY: 14, ampRotDeg: 3.8, ampScale: 0.058, freqX: 0.39, freqY: 0.52, phase: 4.4 },
] as const;

interface BokehSeed {
  xPhase: number;
  yOffset: number;
  speedY: number;
  speedX: number;
  swayPx: number;
  radius: number;
  alpha: number;
}

const BOKEH_SEEDS: readonly BokehSeed[] = Array.from({ length: 26 }, (_, i) => ({
  xPhase: ((i * 37) % 100) / 100,
  yOffset: ((i * 53) % 100) / 100,
  speedY: 0.022 + (i % 5) * 0.0055,
  speedX: 0.35 + (i % 4) * 0.14,
  swayPx: 14 + (i % 6) * 4.5,
  radius: 1.3 + (i % 4) * 0.85,
  alpha: 0.22 + (i % 5) * 0.09,
}));

const RING_RADIUS = 24;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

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
  waveCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  orbTopRef: React.RefObject<HTMLDivElement | null>;
  orbBottomRef: React.RefObject<HTMLDivElement | null>;
  plusRefs: [
    React.RefObject<HTMLDivElement | null>,
    React.RefObject<HTMLDivElement | null>,
    React.RefObject<HTMLDivElement | null>,
    React.RefObject<HTMLDivElement | null>,
  ];
  ecgTopPathRef: React.RefObject<SVGPathElement | null>;
  ecgTopGlowPathRef: React.RefObject<SVGPathElement | null>;
  ecgTopCometGroupRef: React.RefObject<SVGGElement | null>;
  ecgBottomPathRef: React.RefObject<SVGPathElement | null>;
  ecgBottomGlowPathRef: React.RefObject<SVGPathElement | null>;
  ecgBottomCometGroupRef: React.RefObject<SVGGElement | null>;
  brandLockupRef: React.RefObject<HTMLElement | null>;
  emblemRef: React.RefObject<HTMLDivElement | null>;
  emblemSheenRef: React.RefObject<HTMLDivElement | null>;
  ctaWrapperRef: React.RefObject<HTMLDivElement | null>;
  ctaGlowRef: React.RefObject<HTMLDivElement | null>;
  ctaSheenRef: React.RefObject<HTMLDivElement | null>;
  ctaProgressFillRef: React.RefObject<HTMLDivElement | null>;
  leftHandFillRef?: React.RefObject<HTMLDivElement | null>;
  rightHandFillRef?: React.RefObject<HTMLDivElement | null>;
  progressPctRef?: React.RefObject<HTMLSpanElement | null>;
  progressRingRef: React.RefObject<SVGCircleElement | null>;
  handSvgRef: React.RefObject<SVGSVGElement | null>;
  handRippleInnerRef: React.RefObject<SVGPathElement | null>;
  handRippleOuterRef: React.RefObject<SVGPathElement | null>;
  colonRef: React.RefObject<HTMLDivElement | null>;
}

function GlowingMedicalPlusSvg({
  idSuffix,
  className,
}: {
  idSuffix: string;
  className?: string;
}) {
  const fillGradId = `plusFill-${idSuffix}`;

  return (
    <svg
      viewBox="0 0 120 120"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      data-testid="standby-glow-plus"
      className={className}
    >
      <defs>
        <linearGradient id={fillGradId} x1="20" y1="16" x2="100" y2="104" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="rgba(14, 165, 233, 0.22)" />
          <stop offset="100%" stopColor="rgba(20, 184, 166, 0.14)" />
        </linearGradient>
      </defs>
      <path
        d="M45 18 C45 14.5 47.5 12 51 12 L69 12 C72.5 12 75 14.5 75 18 L75 45 L102 45 C105.5 45 108 47.5 108 51 L108 69 C108 72.5 105.5 75 102 75 L75 75 L75 102 C75 105.5 72.5 108 69 108 L51 108 C47.5 108 45 105.5 45 102 L45 75 L18 75 C14.5 75 12 72.5 12 69 L12 51 C12 47.5 14.5 45 18 45 L45 45 Z"
        fill={`url(#${fillGradId})`}
        stroke="#38bdf8"
        strokeOpacity="0.45"
        strokeWidth="2.4"
      />
    </svg>
  );
}

export const STANDBY_HAND_LEFT_ASSET_SRC = '/assets/standby-holo-hand-left.png';
const STANDBY_HAND_LEFT_RENDER_SRC = `${STANDBY_HAND_LEFT_ASSET_SRC}?v=natural2`;

/**
 * Natural slender 3D-hologram open palm guide (`left` or horizontally mirrored `right`)
 * with organic human anatomy, softly dissolved ethereal wrist, pulsing palm-heart glow,
 * holographic scan shimmer, and 60FPS internal liquid energy fill (zero CSS filter flicker).
 */
function StandbyBiometricHandGuideSvg({
  side,
  raised = false,
  isHolding = false,
  fillRef,
  className = 'h-[min(44vh,56vw,540px)] aspect-[640/799]',
}: {
  side: 'left' | 'right';
  raised?: boolean;
  isHolding?: boolean;
  fillRef?: React.RefObject<HTMLDivElement | null>;
  className?: string;
}) {
  const isLit = raised || isHolding;

  return (
    <div
      aria-hidden="true"
      data-testid={side === 'left' ? 'standby-hand-guide-left' : 'standby-hand-guide-right'}
      className={`relative select-none transition-transform duration-300 ${
        side === 'left' ? 'standby-holo-float-left' : 'standby-holo-float-right'
      } ${isLit ? 'scale-[1.06]' : 'scale-100'} ${className}`}
    >
      {/* Soft Baked Radial Sky-Mint Hologram Aura Behind Hand (Zero Filter Flicker) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -inset-6 rounded-full transition-opacity duration-300"
        style={{
          opacity: isLit ? 0.95 : 0.62,
          background: isLit
            ? 'radial-gradient(circle at 50% 48%, rgba(52, 211, 153, 0.34) 0%, rgba(56, 189, 248, 0.24) 46%, transparent 72%)'
            : 'radial-gradient(circle at 50% 48%, rgba(56, 189, 248, 0.22) 0%, rgba(45, 212, 191, 0.14) 48%, transparent 72%)',
        }}
      />

      <div className={side === 'right' ? 'relative h-full w-full -scale-x-100' : 'relative h-full w-full'}>
        {/* Natural Slender Translucent Hologram Left Hand Asset */}
        <img
          src={STANDBY_HAND_LEFT_RENDER_SRC}
          alt=""
          draggable={false}
          className="pointer-events-none relative z-10 h-full w-full select-none object-contain"
        />

        {/* Subtle Breathing Luminescence Aligned With the Glowing Palm Heart */}
        <div
          aria-hidden="true"
          className="standby-holo-heart pointer-events-none absolute left-[43%] top-[59%] z-20 h-[15%] w-[19%] -translate-x-1/2 -translate-y-1/2 rounded-full"
          style={{
            background:
              'radial-gradient(circle, rgba(255, 255, 255, 0.72) 0%, rgba(103, 232, 249, 0.36) 48%, transparent 75%)',
          }}
        />

        {/* Masked Holographic Scan Shimmer + 60FPS Internal Liquid Energy Fill */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-20 overflow-hidden"
          style={{
            maskImage: `url('${STANDBY_HAND_LEFT_RENDER_SRC}')`,
            WebkitMaskImage: `url('${STANDBY_HAND_LEFT_RENDER_SRC}')`,
            maskSize: 'contain',
            WebkitMaskSize: 'contain',
            maskRepeat: 'no-repeat',
            WebkitMaskRepeat: 'no-repeat',
            maskPosition: 'center',
            WebkitMaskPosition: 'center',
          }}
        >
          {/* Gentle Travelling Holographic Light Band */}
          <div
            className="standby-holo-scan-beam absolute inset-x-0 top-0 h-20"
            style={{
              background:
                'linear-gradient(180deg, rgba(255, 255, 255, 0) 0%, rgba(255, 255, 255, 0.42) 50%, rgba(167, 243, 208, 0) 100%)',
            }}
          />

          {/* 60FPS Liquid Loading Energy Filling Up When Hand Is Raised */}
          <div
            ref={fillRef}
            data-testid={side === 'left' ? 'standby-hand-fill-left' : 'standby-hand-fill-right'}
            className="standby-gpu-layer absolute inset-0 origin-bottom"
            style={{
              transform: 'scaleY(0)',
              background:
                'linear-gradient(0deg, rgba(16, 185, 129, 0.86) 0%, rgba(14, 165, 233, 0.88) 54%, rgba(224, 242, 254, 0.96) 100%)',
            }}
          />
        </div>
      </div>
    </div>
  );
}

export const KIOSK_INTRO_VIDEO_SRC = '/assets/otter-welcome-intro.mp4';
export const KIOSK_INTRO_VIDEO_WEBM_SRC = '/assets/otter-welcome-intro.webm';

/**
 * Full-Screen Video-First Otter Welcome Intro Overlay shown right after waking from standby:
 * - Plays `/assets/otter-welcome-intro.mp4` (or `.webm`) hardware-accelerated at full screen
 *   when present, preloaded silently during standby and synced smoothly with the welcome voice.
 * - Automatically falls back to the clean, stable 60FPS `DoctorOtterLiveRig` on the unified
 *   bright Dr.Tech.Care Pearl-Sky-Mint theme background if no video file is installed yet.
 */
export function KioskBrandIntroOverlay({
  lang = 'th',
  isExiting = false,
  canSkip = false,
  forceFallback = false,
  onSkip,
  onVideoStart,
  onVideoEnded,
}: {
  lang?: ClinicalLang;
  isExiting?: boolean;
  canSkip?: boolean;
  forceFallback?: boolean;
  onSkip?: () => void;
  onVideoStart?: () => void;
  onVideoEnded?: () => void;
}) {
  const welcome = STANDBY_WELCOME_COPY[lang] ?? STANDBY_WELCOME_COPY.th;
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [videoState, setVideoState] = useState<'loading' | 'playing' | 'fallback'>(
    forceFallback ? 'fallback' : 'loading',
  );

  useEffect(() => {
    if (forceFallback) return;
    const v = videoRef.current;
    if (!v || typeof window === 'undefined') return;
    v.muted = true;
    const playPromise = v.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        setVideoState('fallback');
      });
    }
  }, [forceFallback]);

  const showFallback = forceFallback || videoState === 'fallback';

  return (
    <MotionConfig reducedMotion="never">
      <div
        data-testid="kiosk-brand-intro-overlay"
        data-no-ripple="true"
        data-no-lift="true"
        aria-label={welcome.headline}
        onClick={() => {
          if (canSkip) onSkip?.();
        }}
        className={`standby-intro-overlay fixed inset-0 z-50 flex items-center justify-center overflow-hidden select-none transition-opacity duration-400 ease-out ${
          isExiting ? 'opacity-0' : 'opacity-100'
        }`}
        style={{
          background:
            'linear-gradient(160deg, #E8F5FF 0%, #F7FBFF 38%, #E6FAF5 72%, #DFF2FE 100%)',
        }}
      >
        {/* Primary Full-Screen Hardware-Accelerated Intro Video (ZERO Overlapping Fallback Behind It!) */}
        {!showFallback && (
          <video
            ref={videoRef}
            data-testid="kiosk-intro-video"
            autoPlay
            muted
            playsInline
            preload="auto"
            onPlaying={() => {
              setVideoState('playing');
              onVideoStart?.();
            }}
            onEnded={() => {
              onVideoEnded?.();
            }}
            onError={() => {
              setVideoState('fallback');
            }}
            className="pointer-events-none absolute inset-0 z-30 h-full w-full object-contain"
            style={{
              WebkitMaskImage:
                'linear-gradient(90deg, transparent 0%, #000 5%, #000 95%, transparent 100%)',
              maskImage:
                'linear-gradient(90deg, transparent 0%, #000 5%, #000 95%, transparent 100%)',
            }}
          >
            <source
              src={`${KIOSK_INTRO_VIDEO_SRC}?v=20261225v5`}
              type="video/mp4"
              onError={() => {
                setVideoState('fallback');
              }}
            />
          </video>
        )}

        {/* Fallback Otter Stage: Mounted ONLY If Video Fails To Load (Never Overlaps The Video!) */}
        {showFallback && (
        <>
        <motion.div
          aria-hidden="true"
          animate={{ x: [0, 34, -20, 0], y: [0, -22, 16, 0], scale: [1, 1.12, 0.94, 1] }}
          transition={{ duration: 8.5, repeat: Infinity, ease: 'easeInOut' }}
          className="pointer-events-none absolute -top-28 -left-24 h-[520px] w-[520px] rounded-full opacity-70"
          style={{
            background: 'radial-gradient(circle, rgba(56, 189, 248, 0.34) 0%, transparent 70%)',
          }}
        />
        <motion.div
          aria-hidden="true"
          animate={{ x: [0, -32, 22, 0], y: [0, 24, -18, 0], scale: [1, 0.95, 1.14, 1] }}
          transition={{ duration: 9.5, repeat: Infinity, ease: 'easeInOut' }}
          className="pointer-events-none absolute -bottom-32 -right-24 h-[560px] w-[560px] rounded-full opacity-70"
          style={{
            background: 'radial-gradient(circle, rgba(52, 211, 153, 0.34) 0%, transparent 70%)',
          }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 h-[min(92vw,74vh,780px)] w-[min(92vw,74vh,780px)] rounded-full"
          style={{
            background:
              'radial-gradient(circle, rgba(255, 255, 255, 0.92) 0%, rgba(186, 230, 253, 0.42) 45%, rgba(167, 243, 208, 0.18) 65%, transparent 78%)',
          }}
        />

        <div className="relative z-10 flex items-center justify-center">
          {/* Expanding Luminous Sky-Mint Halo Rings */}
          <div
            aria-hidden="true"
            className="standby-intro-ring-1 pointer-events-none absolute h-[min(92vw,68vh,740px)] w-[min(92vw,68vh,740px)] rounded-full border-2 border-[#38BDF8]/45"
          />
          <div
            aria-hidden="true"
            className="standby-intro-ring-2 pointer-events-none absolute h-[min(92vw,68vh,740px)] w-[min(92vw,68vh,740px)] rounded-full border-2 border-[#34D399]/45"
          />

          {/* Orbiting Dynamic Pure-SVG Stars, Medical Plus Badges & Theme Hearts */}
          <div
            data-testid="kiosk-intro-ambient-particles"
            aria-hidden="true"
            className="pointer-events-none absolute -inset-6 sm:-inset-12 z-0"
          >
            <motion.svg
              viewBox="0 0 32 32"
              className="absolute top-[8%] left-[4%] h-7 w-7 sm:h-9 sm:w-9"
              animate={{
                y: [0, -14, 0],
                rotate: [0, 35, 0],
                scale: [0.85, 1.25, 0.85],
                opacity: [0.65, 1, 0.65],
              }}
              transition={{ duration: 2.1, repeat: Infinity, ease: 'easeInOut' }}
            >
              <path
                d="M16 2 L19.8 12.2 L30 16 L19.8 19.8 L16 30 L12.2 19.8 L2 16 L12.2 12.2 Z"
                fill="#0EA5E9"
              />
            </motion.svg>

            <motion.svg
              viewBox="0 0 32 32"
              className="absolute top-[10%] right-[4%] h-7 w-7 sm:h-9 sm:w-9"
              animate={{
                y: [0, -18, 0],
                rotate: [-10, 12, -10],
                scale: [0.92, 1.2, 0.92],
                opacity: [0.6, 1, 0.6],
              }}
              transition={{ duration: 2.4, delay: 0.3, repeat: Infinity, ease: 'easeInOut' }}
            >
              <path
                d="M16 28 C16 28 4 20.4 4 11.8 C4 7.8 7.1 4.8 11 4.8 C13.2 4.8 15.1 5.9 16 7.6 C16.9 5.9 18.8 4.8 21 4.8 C24.9 4.8 28 7.8 28 11.8 C28 20.4 16 28 16 28 Z"
                fill="#10B981"
              />
            </motion.svg>

            <motion.svg
              viewBox="0 0 28 28"
              className="absolute top-[42%] left-0 h-6 w-6 sm:h-8 sm:w-8"
              animate={{
                y: [0, -10, 4, 0],
                x: [0, -4, 2, 0],
                rotate: [0, -18, 12, 0],
                opacity: [0.5, 0.95, 0.5],
              }}
              transition={{ duration: 2.8, delay: 0.6, repeat: Infinity, ease: 'easeInOut' }}
            >
              <rect x="11" y="3" width="6" height="22" rx="3" fill="#0284C7" />
              <rect x="3" y="11" width="22" height="6" rx="3" fill="#0284C7" />
            </motion.svg>

            <motion.svg
              viewBox="0 0 28 28"
              className="absolute top-[40%] right-0 h-6 w-6 sm:h-8 sm:w-8"
              animate={{
                y: [0, -12, 0],
                rotate: [0, -40, 0],
                scale: [0.85, 1.22, 0.85],
                opacity: [0.55, 1, 0.55],
              }}
              transition={{ duration: 2.2, delay: 0.45, repeat: Infinity, ease: 'easeInOut' }}
            >
              <path
                d="M14 2 L17.1 10.9 L26 14 L17.1 17.1 L14 26 L10.9 17.1 L2 14 L10.9 10.9 Z"
                fill="#14B8A6"
              />
            </motion.svg>

            <motion.svg
              viewBox="0 0 24 24"
              className="absolute bottom-[18%] left-[6%] h-5 w-5 sm:h-6 sm:w-6"
              animate={{
                y: [0, -15, 0],
                rotate: [0, 90, 180],
                opacity: [0.45, 0.95, 0.45],
              }}
              transition={{ duration: 2.6, delay: 0.2, repeat: Infinity, ease: 'easeInOut' }}
            >
              <polygon points="12,2 22,12 12,22 2,12" fill="#38BDF8" />
            </motion.svg>

            <motion.svg
              viewBox="0 0 28 28"
              className="absolute bottom-[16%] right-[6%] h-6 w-6 sm:h-7 sm:w-7"
              animate={{
                y: [0, -16, 0],
                scale: [0.85, 1.2, 0.85],
                opacity: [0.5, 0.95, 0.5],
              }}
              transition={{ duration: 2.3, delay: 0.75, repeat: Infinity, ease: 'easeInOut' }}
            >
              <path
                d="M14 24.5 C14 24.5 3.5 17.8 3.5 10.3 C3.5 6.8 6.2 4.2 9.6 4.2 C11.6 4.2 13.2 5.2 14 6.7 C14.8 5.2 16.4 4.2 18.4 4.2 C21.8 4.2 24.5 6.8 24.5 10.3 C24.5 17.8 14 24.5 14 24.5 Z"
                fill="#38BDF8"
              />
            </motion.svg>
          </div>

          {/* Animated Acoustic Voice Arcs */}
          <div
            data-testid="kiosk-intro-voice-arcs"
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-[-14px] sm:inset-x-[-28px] top-[14%] flex items-center justify-between"
          >
            <motion.svg
              viewBox="0 0 36 68"
              className="h-18 w-10 sm:h-24 sm:w-12"
              animate={{
                scale: [0.94, 1.16, 0.94],
                opacity: [0.45, 1, 0.45],
              }}
              transition={{ duration: 0.95, repeat: Infinity, ease: 'easeInOut' }}
            >
              <path
                d="M28 16 C18 24 18 44 28 52"
                stroke="#0EA5E9"
                strokeWidth="3.4"
                strokeLinecap="round"
                fill="none"
              />
              <path
                d="M18 8 C5 20 5 48 18 60"
                stroke="#14B8A6"
                strokeWidth="3"
                strokeLinecap="round"
                fill="none"
                opacity="0.78"
              />
            </motion.svg>

            <motion.svg
              viewBox="0 0 36 68"
              className="h-18 w-10 sm:h-24 sm:w-12"
              animate={{
                scale: [0.94, 1.16, 0.94],
                opacity: [0.45, 1, 0.45],
              }}
              transition={{ duration: 0.95, delay: 0.18, repeat: Infinity, ease: 'easeInOut' }}
            >
              <path
                d="M8 16 C18 24 18 44 8 52"
                stroke="#0EA5E9"
                strokeWidth="3.4"
                strokeLinecap="round"
                fill="none"
              />
              <path
                d="M18 8 C31 20 31 48 18 60"
                stroke="#14B8A6"
                strokeWidth="3"
                strokeLinecap="round"
                fill="none"
                opacity="0.78"
              />
            </motion.svg>
          </div>

          {/* Stable 60FPS Live2D Welcome Otter Fallback */}
          <motion.div
            data-testid="kiosk-intro-3d-mascot"
            data-intro-act="video-first-welcome"
            initial={{ y: 48, scale: 0.84, opacity: 0 }}
            animate={{ y: 0, scale: 1, opacity: 1 }}
            transition={{ type: 'spring', stiffness: 180, damping: 18 }}
            className="relative z-10 flex items-end justify-center w-[min(90vw,64vh,760px)] aspect-[318/420]"
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -bottom-2 left-1/2 -translate-x-1/2 h-10 sm:h-12 w-[72%] rounded-full"
              style={{
                background:
                  'radial-gradient(ellipse at center, rgba(2, 132, 199, 0.24) 0%, rgba(20, 184, 166, 0.14) 52%, transparent 78%)',
              }}
            />

            <div className="pointer-events-none relative h-full w-full">
              <DoctorOtterLiveRig
                mode="welcome"
                speaking
                energetic
                mouthTestId="kiosk-intro-mascot-mouth-layer"
                altText="น้องหมอเทค คุณหมอนากทะเล 3 มิติโบกมือพูดต้อนรับ"
              />
            </div>
          </motion.div>
        </div>
        </>
        )}
      </div>
    </MotionConfig>
  );
}

export function KioskStandbyView({
  timeText,
  lang = 'th',
  onWake,
  wakeRipple = null,
  isWaking = false,
  gestureUi,
  motionRefs,
}: {
  timeText: string;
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
  const topHeadline = activeGesture.isHolding
    ? `${copy.ctaHoldingPrefix} ${activeGesture.remainingSec} ${copy.ctaHoldingSuffix}`
    : copy.ctaLabel;

  const orLabel = lang === 'en' ? 'OR' : lang === 'cn' ? '或' : 'หรือ';
  const tapHintLabel =
    lang === 'en'
      ? 'Raise 1 or 2 hands • or tap anywhere to begin'
      : lang === 'cn'
        ? '举起单手或双手 • 或轻触屏幕立即开始'
        : 'ยกมือค้างไว้ หรือแตะหน้าจอเพื่อเริ่มต้นได้ทันที';

  return (
    <div
      data-testid="kiosk-standby-screen"
      data-no-ripple="true"
      data-no-lift="true"
      onClick={(e) => onWake(e)}
      aria-label={copy.ariaWake}
      className={`min-h-screen w-full relative overflow-hidden flex flex-col items-center justify-between gap-5 sm:gap-7 px-5 sm:px-8 pt-7 sm:pt-10 pb-24 sm:pb-28 select-none cursor-pointer text-[#071E44] transition-opacity duration-300 ease-out ${
        isWaking ? 'opacity-0' : 'opacity-100'
      }`}
      style={{
        background: 'linear-gradient(160deg, #E8F5FF 0%, #F7FBFF 38%, #E6FAF5 72%, #DFF2FE 100%)',
      }}
    >
      {/* Static Soft Pastel Ambient Glow Clouds (Zero Backdrop-Filter Flicker!) */}
      <div
        ref={motionRefs?.orbTopRef}
        aria-hidden="true"
        className="pointer-events-none absolute -top-28 -right-24 w-[520px] h-[520px] rounded-full opacity-55"
        style={{ background: 'radial-gradient(circle, rgba(56, 189, 248, 0.34) 0%, transparent 70%)' }}
      />
      <div
        ref={motionRefs?.orbBottomRef}
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-28 -left-24 w-[540px] h-[540px] rounded-full opacity-55"
        style={{ background: 'radial-gradient(circle, rgba(52, 211, 153, 0.32) 0%, transparent 70%)' }}
      />

      {/* Live Silky Fluid Silk Ribbons + Micro-Particles Canvas */}
      <canvas
        ref={motionRefs?.waveCanvasRef}
        data-testid="standby-fluid-wave-canvas"
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full z-[1]"
      />

      {/* Subtle SSR Fallback Silk Waves */}
      <svg
        aria-hidden="true"
        viewBox="0 0 1200 540"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-x-[-4%] top-[24%] h-[56%] w-[108%]"
      >
        <defs>
          <linearGradient id="standbySilkGradA" x1="0" y1="0" x2="1200" y2="540" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#0284c7" />
            <stop offset="50%" stopColor="#0ea5e9" />
            <stop offset="100%" stopColor="#14b8a6" />
          </linearGradient>
        </defs>
        {DEFAULT_PRIMARY_SILK_WAVES.map((w) => (
          <path
            key={w.key}
            d={w.d}
            stroke="url(#standbySilkGradA)"
            strokeWidth="1.2"
            strokeOpacity={w.opacity}
            fill="none"
          />
        ))}
      </svg>

      <svg
        aria-hidden="true"
        viewBox="0 0 1200 540"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-x-[-4%] top-[28%] h-[52%] w-[108%]"
      >
        {DEFAULT_SECONDARY_SILK_WAVES.map((w) => (
          <path
            key={w.key}
            d={w.d}
            stroke="#14b8a6"
            strokeWidth="1.05"
            strokeOpacity={w.opacity}
            fill="none"
          />
        ))}
      </svg>

      {/* Layer 2a: Upper-Right Sweeping Telemetry ECG Waveform */}
      <svg
        aria-hidden="true"
        data-testid="standby-ecg-waveform-top"
        viewBox="0 0 360 110"
        fill="none"
        className="pointer-events-none absolute right-[2%] top-[26%] w-48 sm:w-64 md:w-72 z-[2] overflow-visible opacity-75"
      >
        <path
          ref={motionRefs?.ecgTopPathRef}
          d={ECG_TOP_PATH}
          stroke="#0284c7"
          strokeOpacity="0.22"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          ref={motionRefs?.ecgTopGlowPathRef}
          d={ECG_TOP_PATH}
          stroke="#0ea5e9"
          strokeWidth="2.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <g
          ref={motionRefs?.ecgTopCometGroupRef}
          data-testid="standby-ecg-comet-top"
          transform="translate(0, 64)"
        >
          <circle cx="0" cy="0" r="8" fill="rgba(14, 165, 233, 0.25)" />
          <circle cx="0" cy="0" r="3.4" fill="#0284c7" />
        </g>
      </svg>

      {/* Layer 2b: Lower-Left Sweeping Telemetry ECG Waveform */}
      <svg
        aria-hidden="true"
        data-testid="standby-ecg-waveform-bottom"
        viewBox="0 0 460 120"
        fill="none"
        className="pointer-events-none absolute left-0 bottom-[14%] w-72 sm:w-96 md:w-[440px] z-[2] overflow-visible opacity-75"
      >
        <path
          ref={motionRefs?.ecgBottomPathRef}
          d={ECG_BOTTOM_PATH}
          stroke="#0d9488"
          strokeOpacity="0.22"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          ref={motionRefs?.ecgBottomGlowPathRef}
          d={ECG_BOTTOM_PATH}
          stroke="#14b8a6"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <g
          ref={motionRefs?.ecgBottomCometGroupRef}
          data-testid="standby-ecg-comet-bottom"
          transform="translate(0, 70)"
        >
          <circle cx="0" cy="0" r="9" fill="rgba(20, 184, 166, 0.25)" />
          <circle cx="0" cy="0" r="3.6" fill="#0d9488" />
        </g>
      </svg>

      {/* Layer 3: Four Subtle Floating Medical Plus Symbols */}
      <div
        ref={motionRefs?.plusRefs[0]}
        aria-hidden="true"
        className="pointer-events-none absolute top-[5%] right-[5%] sm:right-[7%] z-[3]"
      >
        <GlowingMedicalPlusSvg idSuffix="top-right" className="w-16 h-16 sm:w-20 sm:h-20" />
      </div>
      <div
        ref={motionRefs?.plusRefs[1]}
        aria-hidden="true"
        className="pointer-events-none absolute top-[24%] left-[6%] sm:left-[10%] z-[3]"
      >
        <GlowingMedicalPlusSvg idSuffix="upper-left" className="w-12 h-12 sm:w-14 sm:h-14" />
      </div>
      <div
        ref={motionRefs?.plusRefs[2]}
        aria-hidden="true"
        className="pointer-events-none absolute bottom-[22%] right-[6%] sm:right-[9%] z-[3]"
      >
        <GlowingMedicalPlusSvg idSuffix="lower-right" className="w-12 h-12 sm:w-14 sm:h-14" />
      </div>
      <div
        ref={motionRefs?.plusRefs[3]}
        aria-hidden="true"
        className="pointer-events-none absolute bottom-[12%] left-[7%] sm:left-[11%] z-[3]"
      >
        <GlowingMedicalPlusSvg idSuffix="bottom-left" className="w-16 h-16 sm:w-20 sm:h-20" />
      </div>

      {/* Wake Expanding Ripple Overlay */}
      {wakeRipple && (
        <div
          aria-hidden="true"
          data-testid="standby-wake-ripple"
          className="animate-standby-wake-ripple pointer-events-none absolute z-30 h-56 w-56 rounded-full border-2 border-sky-400/80"
          style={{
            left: `${wakeRipple.xPct}%`,
            top: `${wakeRipple.yPct}%`,
            background:
              'radial-gradient(circle, rgba(56, 189, 248, 0.34) 0%, rgba(52, 211, 153, 0.14) 55%, transparent 72%)',
          }}
        />
      )}

      {/* Foreground Vertical Composition */}
      {/* 1. Clean Bright Executive Brand Header + High-Contrast Instruction Card */}
      <div className="relative z-10 w-full max-w-5xl flex flex-col items-center gap-5 sm:gap-6">
        <header
          ref={motionRefs?.brandLockupRef}
          className="relative flex flex-wrap items-center justify-center gap-4 sm:gap-6 max-w-full"
        >
          <div
            ref={motionRefs?.emblemRef}
            className="relative overflow-hidden w-24 h-24 sm:w-28 sm:h-28 md:w-32 md:h-32 rounded-[28px] sm:rounded-[34px] flex items-center justify-center bg-white p-1.5 ring-2 ring-sky-200/80 shadow-[0_20px_44px_-12px_rgba(2,132,199,0.34)] shrink-0"
          >
            <DrTechCareLogo variant="icon" className="relative z-10 w-full h-full rounded-[22px]" />
            <div
              ref={motionRefs?.emblemSheenRef}
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 -left-1/2 w-1/2 z-20"
              style={{
                background:
                  'linear-gradient(105deg, transparent 15%, rgba(255,255,255,0.45) 50%, transparent 85%)',
              }}
            />
          </div>

          <div className="flex flex-col items-start">
            <h1
              className="text-6xl sm:text-7xl md:text-[88px] lg:text-[98px] font-black tracking-tight bg-gradient-to-r from-[#071E44] via-[#0F4C81] to-[#0284C7] bg-clip-text text-transparent leading-none whitespace-nowrap"
              style={{ fontFamily: "'Prompt', 'IBM Plex Sans Thai', sans-serif" }}
            >
              หมอเทค
            </h1>
            <span className="mt-2 inline-flex items-center gap-2 rounded-full border border-sky-200 bg-white px-4 py-1 text-sm sm:text-base font-extrabold tracking-[0.18em] text-[#0284C7] uppercase shadow-sm">
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-500 animate-pulse" />
              <span>Dr.Tech.Care</span>
            </span>
          </div>
        </header>

        {/* 2. Ultra-Clear White Pill Guidance Banner (Turns Vibrant Emerald-Cyan When Holding) */}
        <div
          data-testid="standby-top-raise-prompt"
          className={`relative overflow-hidden w-full max-w-4xl rounded-[32px] border-2 px-7 sm:px-10 py-4 sm:py-5 text-center transition-colors duration-300 ${
            activeGesture.isHolding
              ? 'border-emerald-300 bg-gradient-to-r from-[#0284C7] via-[#0D9488] to-[#10B981] text-white shadow-[0_24px_54px_-12px_rgba(16,185,129,0.52)]'
              : 'border-sky-200/90 bg-white text-[#071E44] shadow-[0_20px_48px_-14px_rgba(7,30,68,0.14)]'
          }`}
        >
          <p
            data-testid="standby-top-raise-headline"
            className="relative z-10 text-2xl sm:text-3xl md:text-[36px] font-black tracking-wide leading-snug text-balance"
            style={{ fontFamily: "'Prompt', 'IBM Plex Sans Thai', sans-serif" }}
          >
            {topHeadline}
          </p>
        </div>
      </div>

      {/* 3. CenterPIECE: Open Seamless Floating Slender Hologram Hands (Zero Box Frame) */}
      <main className="relative z-10 flex-1 flex flex-col items-center justify-center w-full max-w-6xl py-1">
        <div ref={motionRefs?.ctaWrapperRef} className="relative w-full">
          <button
            type="button"
            data-testid="kiosk-standby-start-btn"
            onClick={(e) => {
              e.stopPropagation();
              onWake(e);
            }}
            className="group relative w-full border-0 bg-transparent p-0 shadow-none transition-transform duration-200 hover:scale-[1.008] active:scale-[0.992] cursor-pointer focus:outline-none text-[#071E44]"
          >
            {/* Twin Large Natural Slender Hologram Hands */}
            <div
              data-testid="standby-two-hands-stage"
              className="relative z-10 flex items-center justify-center gap-4 sm:gap-10 md:gap-16"
            >
              {/* Left Natural Hologram Hand */}
              <div
                data-testid="standby-left-hand-badge"
                className="relative flex flex-col items-center"
              >
                <StandbyBiometricHandGuideSvg
                  side="left"
                  raised={activeGesture.leftRaised}
                  isHolding={activeGesture.isHolding}
                  fillRef={motionRefs?.leftHandFillRef}
                  className="h-[min(45vh,54vw,550px)] aspect-[640/799]"
                />
              </div>

              {/* Right Natural Hologram Hand */}
              <div
                data-testid="standby-right-hand-badge"
                className="relative flex flex-col items-center"
              >
                <StandbyBiometricHandGuideSvg
                  side="right"
                  raised={activeGesture.rightRaised}
                  isHolding={activeGesture.isHolding}
                  fillRef={motionRefs?.rightHandFillRef}
                  className="h-[min(45vh,54vw,550px)] aspect-[640/799]"
                />
              </div>
            </div>
          </button>
        </div>
      </main>

      {/* 4. Matching Dr.Tech.Care Azure-Sky-Mint Digital Clock Capsule */}
      <div
        className="relative z-10 inline-flex items-center justify-center rounded-[32px] border-4 border-white px-10 sm:px-14 py-4 sm:py-5 shadow-[0_22px_50px_-12px_rgba(2,132,199,0.34)]"
        style={{
          background: 'linear-gradient(105deg, #0284C7 0%, #0EA5E9 52%, #10B981 100%)',
        }}
      >
        <SevenSegmentClock timeText={timeText} colonRef={motionRefs?.colonRef} />
      </div>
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
    anyRaised: false,
    raisedCount: 0,
  });
  const standbyGuideStopRef = useRef<(() => void) | null>(null);
  const lastStandbyPresenceVoiceAtRef = useRef<number>(0);
  const holdStateRef = useRef<StandbyHandHoldState>({ ...INITIAL_STANDBY_HAND_HOLD_STATE });
  const visualProgressRef = useRef(0);
  const lastAnnouncedSecRef = useRef<number | null>(null);
  const introStartedRef = useRef(false);
  const stopVoiceRef = useRef<(() => void) | null>(null);
  const introMinTimerRef = useRef<number | null>(null);
  const introMaxTimerRef = useRef<number | null>(null);
  const introSkipUnlockTimerRef = useRef<number | null>(null);
  const introExitTimerRef = useRef<number | null>(null);
  const introVoiceTailTimerRef = useRef<number | null>(null);
  const introMinDoneRef = useRef(false);
  const introVoiceDoneRef = useRef(false);
  const introVideoActiveRef = useRef(false);
  const introVideoDoneRef = useRef(false);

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
    if (introVoiceTailTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(introVoiceTailTimerRef.current);
      introVoiceTailTimerRef.current = null;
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
      standbyGuideStopRef.current?.();
      standbyGuideStopRef.current = null;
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
      introVideoActiveRef.current = false;
      introVideoDoneRef.current = false;

      const tryComplete = (withVoiceBreath = false) => {
        const readyToExit = introVideoActiveRef.current
          ? introVideoDoneRef.current && introVoiceDoneRef.current
          : introMinDoneRef.current && introVoiceDoneRef.current;
        if (!readyToExit) return;

        if (withVoiceBreath && typeof window !== 'undefined') {
          if (introVoiceTailTimerRef.current !== null) return;
          introVoiceTailTimerRef.current = window.setTimeout(() => {
            introVoiceTailTimerRef.current = null;
            finishIntroAndEnterKiosk();
          }, 260);
          return;
        }
        finishIntroAndEnterKiosk();
      };

      stopVoiceRef.current = playStandbyWelcomeVoice(langRef.current, {
        onEnd: () => {
          introVoiceDoneRef.current = true;
          tryComplete(true);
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
        if (introVoiceTailTimerRef.current !== null) {
          window.clearTimeout(introVoiceTailTimerRef.current);
        }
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

        const handle = await getCachedPoseLandmarker({ numPoses: 1 });
        if (cancelled || introStartedRef.current) {
          stopStandbyCamera();
          return;
        }
        poseLandmarker = handle.instance;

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
            poseLandmarker &&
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
                const res = poseLandmarker.detectForVideo(v, getNextMonotonicPoseDetectTs(nowMs));
                const inferMs =
                  (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
                lastPoseInferAtMs = nowMs;
                emaInferMs = emaInferMs * 0.8 + Math.min(120, Math.max(4, inferMs)) * 0.2;
                const snap = getStandbyPerfSnapshot();
                nextPollMs = handsCurrentlyActive
                  ? Math.min(72, snap.standbyPollMs)
                  : snap.standbyPollMs;

                const landmarks = res.landmarks?.[0];
                const nextSample = evaluateTwoHandsRaised(landmarks, prevSample);
                handSampleRef.current = nextSample;

                // Natural voice guidance for seniors who cannot read: gently greet when a person walks up to the standby screen
                if (nextSample.personDetected && !prevSample.personDetected && !introStartedRef.current) {
                  const wallNow = Date.now();
                  if (wallNow - lastStandbyPresenceVoiceAtRef.current >= 28_000) {
                    lastStandbyPresenceVoiceAtRef.current = wallNow;
                    standbyGuideStopRef.current?.();
                    standbyGuideStopRef.current = speakNaturalKioskStep({
                      text: getKioskStepVoiceScript('standby_welcome', langRef.current),
                      lang: langRef.current,
                    });
                  }
                }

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
      standbyGuideStopRef.current?.();
      standbyGuideStopRef.current = null;
      stopStandbyCamera();
    };
  }, [phase, stopStandbyCamera]);

  const waveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const orbTopRef = useRef<HTMLDivElement | null>(null);
  const orbBottomRef = useRef<HTMLDivElement | null>(null);
  const plusRef0 = useRef<HTMLDivElement | null>(null);
  const plusRef1 = useRef<HTMLDivElement | null>(null);
  const plusRef2 = useRef<HTMLDivElement | null>(null);
  const plusRef3 = useRef<HTMLDivElement | null>(null);
  const ecgTopPathRef = useRef<SVGPathElement | null>(null);
  const ecgTopGlowPathRef = useRef<SVGPathElement | null>(null);
  const ecgTopCometGroupRef = useRef<SVGGElement | null>(null);
  const ecgBottomPathRef = useRef<SVGPathElement | null>(null);
  const ecgBottomGlowPathRef = useRef<SVGPathElement | null>(null);
  const ecgBottomCometGroupRef = useRef<SVGGElement | null>(null);
  const brandLockupRef = useRef<HTMLElement | null>(null);
  const emblemRef = useRef<HTMLDivElement | null>(null);
  const emblemSheenRef = useRef<HTMLDivElement | null>(null);
  const ctaWrapperRef = useRef<HTMLDivElement | null>(null);
  const ctaGlowRef = useRef<HTMLDivElement | null>(null);
  const ctaSheenRef = useRef<HTMLDivElement | null>(null);
  const ctaProgressFillRef = useRef<HTMLDivElement | null>(null);
  const leftHandFillRef = useRef<HTMLDivElement | null>(null);
  const rightHandFillRef = useRef<HTMLDivElement | null>(null);
  const progressPctRef = useRef<HTMLSpanElement | null>(null);
  const progressRingRef = useRef<SVGCircleElement | null>(null);
  const handSvgRef = useRef<SVGSVGElement | null>(null);
  const handRippleInnerRef = useRef<SVGPathElement | null>(null);
  const handRippleOuterRef = useRef<SVGPathElement | null>(null);
  const colonRef = useRef<HTMLDivElement | null>(null);

  const motionRefs = useMemo<KioskStandbyMotionRefs>(
    () => ({
      waveCanvasRef,
      orbTopRef,
      orbBottomRef,
      plusRefs: [plusRef0, plusRef1, plusRef2, plusRef3],
      ecgTopPathRef,
      ecgTopGlowPathRef,
      ecgTopCometGroupRef,
      ecgBottomPathRef,
      ecgBottomGlowPathRef,
      ecgBottomCometGroupRef,
      brandLockupRef,
      emblemRef,
      emblemSheenRef,
      ctaWrapperRef,
      ctaGlowRef,
      ctaSheenRef,
      ctaProgressFillRef,
      leftHandFillRef,
      rightHandFillRef,
      progressPctRef,
      progressRingRef,
      handSvgRef,
      handRippleInnerRef,
      handRippleOuterRef,
      colonRef,
    }),
    [],
  );

  // Unified 60FPS RequestAnimationFrame Fluid Motion & Silky 3-Second Hold Progress Engine
  useEffect(() => {
    if (
      phase !== 'standby' ||
      typeof window === 'undefined' ||
      typeof window.requestAnimationFrame !== 'function'
    ) {
      return;
    }

    let rafId = 0;
    let width = Math.max(1, window.innerWidth);
    let height = Math.max(1, window.innerHeight);
    const hwCores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
    const isEcoDevice = hwCores <= 4;
    const standbyDprCap = isEcoDevice ? 1.0 : 1.25;
    let lastWaveDrawMs = 0;

    const resizeCanvas = () => {
      const canvas = waveCanvasRef.current;
      if (!canvas) return;
      width = Math.max(1, window.innerWidth);
      height = Math.max(1, window.innerHeight);
      // Cap Standby decorative canvas DPR (1.0 - 1.25x saves >60% GPU fill rate)
      const dpr = Math.min(window.devicePixelRatio || 1, standbyDprCap, 1.25);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
    };

    resizeCanvas();
    window.addEventListener('resize', resizeCanvas);

    const ecgTopLen =
      ecgTopPathRef.current && typeof ecgTopPathRef.current.getTotalLength === 'function'
        ? ecgTopPathRef.current.getTotalLength()
        : 0;
    const ecgBottomLen =
      ecgBottomPathRef.current && typeof ecgBottomPathRef.current.getTotalLength === 'function'
        ? ecgBottomPathRef.current.getTotalLength()
        : 0;

    // Pre-bake 64-point ECG SVG path lookup tables ONCE on mount (eliminates 120/sec getPointAtLength stalls!)
    const ECG_LUT_SAMPLES = 64;
    const bakeEcgLut = (pathEl: SVGPathElement | null, totalLen: number): Float32Array | null => {
      if (!pathEl || totalLen <= 0 || typeof pathEl.getPointAtLength !== 'function') return null;
      const lut = new Float32Array(ECG_LUT_SAMPLES * 2);
      for (let i = 0; i < ECG_LUT_SAMPLES; i += 1) {
        const pt = pathEl.getPointAtLength((i / (ECG_LUT_SAMPLES - 1)) * totalLen);
        lut[i * 2] = pt.x;
        lut[i * 2 + 1] = pt.y;
      }
      return lut;
    };
    const ecgTopLut = bakeEcgLut(ecgTopPathRef.current, ecgTopLen);
    const ecgBottomLut = bakeEcgLut(ecgBottomPathRef.current, ecgBottomLen);
    const sampleEcgLut = (lut: Float32Array, prog01: number): [number, number] => {
      const f = Math.max(0, Math.min(1, prog01)) * (ECG_LUT_SAMPLES - 1);
      const i0 = Math.floor(f);
      const i1 = Math.min(ECG_LUT_SAMPLES - 1, i0 + 1);
      const frac = f - i0;
      return [
        lut[i0 * 2] + (lut[i1 * 2] - lut[i0 * 2]) * frac,
        lut[i0 * 2 + 1] + (lut[i1 * 2 + 1] - lut[i0 * 2 + 1]) * frac,
      ];
    };

    if (ecgTopGlowPathRef.current && ecgTopLen > 0) {
      ecgTopGlowPathRef.current.style.strokeDasharray = `${(ecgTopLen * 0.34).toFixed(1)} ${ecgTopLen.toFixed(1)}`;
    }
    if (ecgBottomGlowPathRef.current && ecgBottomLen > 0) {
      ecgBottomGlowPathRef.current.style.strokeDasharray = `${(ecgBottomLen * 0.32).toFixed(1)} ${ecgBottomLen.toFixed(1)}`;
    }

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

      // 0. Advance 3-Second Single-Hand or Two-Hand Hold Timer & 60FPS Silky Progress Visuals
      if (!introStartedRef.current) {
        const prevHold = holdStateRef.current;
        const sampleNow = handSampleRef.current;
        const nextHold = advanceStandbyHandHold(prevHold, {
          bothRaised: sampleNow.bothRaised,
          anyHandRaised: sampleNow.anyRaised,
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

        if (progressRingRef.current) {
          const offset = RING_CIRCUMFERENCE * (1 - visualProg);
          progressRingRef.current.style.strokeDashoffset = offset.toFixed(2);
        }
        if (ctaProgressFillRef.current) {
          ctaProgressFillRef.current.style.transform = `scaleX(${visualProg.toFixed(4)})`;
        }
        const fillScaleY = Math.max(0, Math.min(1, visualProg)).toFixed(4);
        const fillLeft = sampleNow.leftRaised || sampleNow.bothRaised || (!sampleNow.leftRaised && !sampleNow.rightRaised);
        const fillRight = sampleNow.rightRaised || sampleNow.bothRaised || (!sampleNow.leftRaised && !sampleNow.rightRaised);
        if (leftHandFillRef.current) {
          leftHandFillRef.current.style.transform = `scaleY(${fillLeft ? fillScaleY : '0'})`;
        }
        if (rightHandFillRef.current) {
          rightHandFillRef.current.style.transform = `scaleY(${fillRight ? fillScaleY : '0'})`;
        }
        if (progressPctRef.current) {
          const pctStr = `${Math.round(visualProg * 100)}%`;
          if (progressPctRef.current.textContent !== pctStr) {
            progressPctRef.current.textContent = pctStr;
          }
        }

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

      const activeProg = visualProgressRef.current;
      // Pace decorative silk wave canvas at ~30FPS while idle (full 60FPS while actively holding hands!)
      const waveIntervalMs = activeProg > 0.02 ? 16 : isEcoDevice ? 42 : 30;

      // 1. Canvas Liquid-Silk Multi-Strand Ribbons
      const canvas = waveCanvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (canvas && ctx && nowMs - lastWaveDrawMs >= waveIntervalMs) {
        lastWaveDrawMs = nowMs;
        ctx.clearRect(0, 0, width, height);

        const bandCenterY = height * 0.51;
        const bandHeight = Math.max(170, height * 0.3) * (1 + activeProg * 0.14);
        const cols = isEcoDevice ? 36 : 52;
        const primaryCount = isEcoDevice ? 10 : 14;
        const secondaryCount = isEcoDevice ? 5 : 8;

        const primaryGrad = ctx.createLinearGradient(0, bandCenterY - bandHeight, width, bandCenterY + bandHeight);
        primaryGrad.addColorStop(0, 'rgba(2, 132, 199, 0.16)');
        primaryGrad.addColorStop(0.5, activeProg > 0.1 ? 'rgba(16, 185, 129, 0.36)' : 'rgba(14, 165, 233, 0.24)');
        primaryGrad.addColorStop(1, 'rgba(20, 184, 166, 0.22)');

        ctx.strokeStyle = primaryGrad;
        ctx.lineWidth = 1.25 + activeProg * 0.45;
        const dx = width / (cols - 1);
        for (let s = 0; s < primaryCount; s++) {
          const bell = 1 - Math.abs(s / (primaryCount - 1) - 0.5) * 2;
          ctx.globalAlpha = 0.08 + bell * (0.24 + activeProg * 0.12);
          ctx.beginPath();
          for (let c = 0; c < cols; c++) {
            const x = c * dx;
            const y = sampleStandbySilkWaveY(c / (cols - 1), s, primaryCount, t, bandCenterY, bandHeight, false);
            if (c === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }

        ctx.strokeStyle = 'rgba(20, 184, 166, 0.28)';
        ctx.lineWidth = 1.05;
        for (let s = 0; s < secondaryCount; s++) {
          const bell = 1 - Math.abs(s / (secondaryCount - 1) - 0.5) * 2;
          ctx.globalAlpha = 0.06 + bell * 0.16;
          ctx.beginPath();
          for (let c = 0; c < cols; c++) {
            const x = c * dx;
            const y = sampleStandbySilkWaveY(
              c / (cols - 1),
              s,
              secondaryCount,
              t,
              bandCenterY + height * 0.025,
              bandHeight * 0.92,
              true,
            );
            if (c === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }

        // Drifting glowing sky-mint micro bokeh (capped in Eco mode)
        const bokehLimit = isEcoDevice ? Math.min(12, BOKEH_SEEDS.length) : BOKEH_SEEDS.length;
        for (let i = 0; i < bokehLimit; i++) {
          const b = BOKEH_SEEDS[i];
          const pyNorm = (((b.yOffset - t * b.speedY) % 1) + 1) % 1;
          const edgeFade = Math.sin(pyNorm * Math.PI);
          const px = b.xPhase * width + Math.sin(t * b.speedX + i) * b.swayPx;
          const py = pyNorm * height;
          ctx.globalAlpha = b.alpha * edgeFade * 0.75;
          ctx.fillStyle = i % 2 === 0 ? '#0ea5e9' : '#14b8a6';
          ctx.beginPath();
          ctx.arc(px, py, b.radius, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }

      // 2. Real-Time Travelling ECG Telemetry Glows & Comets (Zero-Layout Pre-Baked LUT!)
      if (ecgTopGlowPathRef.current && ecgTopLen > 0) {
        const progTop = computeEcgSweepProgress(t, 3.8, 0.0);
        const dashOffsetTop = ecgTopLen * (1 - progTop);
        ecgTopGlowPathRef.current.style.strokeDashoffset = dashOffsetTop.toFixed(2);
        if (ecgTopCometGroupRef.current && ecgTopLut) {
          const [tx, ty] = sampleEcgLut(ecgTopLut, progTop);
          ecgTopCometGroupRef.current.setAttribute('transform', `translate(${tx.toFixed(1)}, ${ty.toFixed(1)})`);
        }
      }

      if (ecgBottomGlowPathRef.current && ecgBottomLen > 0) {
        const progBottom = computeEcgSweepProgress(t, 4.4, 0.35);
        const dashOffsetBottom = ecgBottomLen * (1 - progBottom);
        ecgBottomGlowPathRef.current.style.strokeDashoffset = dashOffsetBottom.toFixed(2);
        if (ecgBottomCometGroupRef.current && ecgBottomLut) {
          const [bx, by] = sampleEcgLut(ecgBottomLut, progBottom);
          ecgBottomCometGroupRef.current.setAttribute('transform', `translate(${bx.toFixed(1)}, ${by.toFixed(1)})`);
        }
      }

      // 3. Weightless Holographic Floating '+' Symbols
      PLUS_FLOAT_CONFIGS.forEach((cfg, idx) => {
        const el = motionRefs.plusRefs[idx].current;
        if (!el) return;
        const ft = computeStandbyFloatTransform(t, cfg);
        el.style.transform = `translate3d(${ft.x.toFixed(2)}px, ${ft.y.toFixed(2)}px, 0) rotate(${ft.rotDeg.toFixed(2)}deg) scale(${ft.scale.toFixed(4)})`;
        el.style.opacity = ft.opacity.toFixed(3);
      });

      // 4. Liquid Ambient Aurora Orbs
      if (orbTopRef.current) {
        const ox = Math.sin(t * 0.25) * 28;
        const oy = Math.cos(t * 0.32) * 22;
        const os = 1 + Math.sin(t * 0.4) * 0.08 + activeProg * 0.1;
        orbTopRef.current.style.transform = `translate3d(${ox.toFixed(1)}px, ${oy.toFixed(1)}px, 0) scale(${os.toFixed(3)})`;
      }
      if (orbBottomRef.current) {
        const ox = Math.cos(t * 0.22) * 32;
        const oy = Math.sin(t * 0.29) * 24;
        const os = 1 + Math.cos(t * 0.35) * 0.08 + activeProg * 0.1;
        orbBottomRef.current.style.transform = `translate3d(${ox.toFixed(1)}px, ${oy.toFixed(1)}px, 0) scale(${os.toFixed(3)})`;
      }

      // 5. Living Heartbeat Brand Emblem + Gloss Sweep (Static Layout Containers = Zero Flicker!)
      if (emblemRef.current) {
        const hbScale = computeHeartbeatScale(t, 2.4);
        emblemRef.current.style.transform = `scale(${hbScale.toFixed(4)})`;
      }
      if (emblemSheenRef.current) {
        const sheenCycle = computeEcgSweepProgress(t, 4.2, 0.15);
        const sheenX = -120 + sheenCycle * 360;
        emblemSheenRef.current.style.transform = `translate3d(${sheenX.toFixed(1)}%, 0, 0) skewX(-18deg)`;
      }

      // 6. Smooth Breathing Digital Colon & Subtle Hand Progress Scale
      if (ctaWrapperRef.current) {
        const ctaBoostScale = 1 + activeProg * 0.025;
        ctaWrapperRef.current.style.transform = activeProg > 0.01 ? `scale(${ctaBoostScale.toFixed(4)})` : 'none';
      }
      if (colonRef.current) {
        const colonOpacity = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * 3.1));
        colonRef.current.style.opacity = colonOpacity.toFixed(3);
      }

      rafId = window.requestAnimationFrame(drawFluidFrame);
    };

    rafId = window.requestAnimationFrame(drawFluidFrame);

    return () => {
      window.removeEventListener('resize', resizeCanvas);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [motionRefs, phase]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncClock = () => {
      const next = formatStandbyClockHHMM(new Date());
      setTimeText((prev) => (prev === next ? prev : next));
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
      {/* Hidden Low-Bandwidth Camera Feed + Silent Intro Video Preloader During Standby */}
      {phase === 'standby' && (
        <>
          <video
            ref={hiddenVideoRef}
            muted
            playsInline
            autoPlay
            aria-hidden="true"
            className="sr-only pointer-events-none"
          />
          <video
            muted
            playsInline
            preload="auto"
            aria-hidden="true"
            className="hidden pointer-events-none"
          >
            <source src={`${KIOSK_INTRO_VIDEO_SRC}?v=20261225v5`} type="video/mp4" />
          </video>
        </>
      )}

      {phase === 'standby' ? (
        <>
          <KioskStandbyView
            timeText={timeText}
            lang={lang}
            onWake={startBrandIntroSequence}
            wakeRipple={wakeRipple}
            isWaking={false}
            gestureUi={gestureUi}
            motionRefs={motionRefs}
          />
          <MorTechMascot mode="standby" lang={lang} />
        </>
      ) : (
        <KioskBrandIntroOverlay
          lang={lang}
          isExiting={isIntroExiting}
          canSkip={canSkipIntro}
          onSkip={finishIntroAndEnterKiosk}
          onVideoStart={() => {
            introVideoActiveRef.current = true;
          }}
          onVideoEnded={() => {
            introVideoDoneRef.current = true;
            // NEVER cut off the welcome voice mid-sentence when the video ends — hold cleanly on the final frame until onEnd fires!
            if (introVoiceDoneRef.current) {
              finishIntroAndEnterKiosk();
            }
          }}
        />
      )}
    </>
  );
}
