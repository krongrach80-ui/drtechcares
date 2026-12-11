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
    arenaBadge: string;
    gameSubtitle: string;
    leftHandLabel: string;
    rightHandLabel: string;
    readyState: string;
    lockedState: string;
    idlePrompt: string;
    oneHandPrompt: string;
    chargingPrompt: string;
    tapFallback: string;
  }
> = {
  th: {
    ariaWake: 'ยกมือทั้ง 2 ข้างค้างไว้ 3 วินาทีเพื่อเริ่มต้นใช้งานระบบ Dr.Tech.Care',
    arenaBadge: 'AI REHAB ARCADE • KIOSK READY',
    gameSubtitle: 'ท้าประลองกายภาพ & เกมฝึกสมอง AI',
    leftHandLabel: 'มือซ้าย',
    rightHandLabel: 'มือขวา',
    readyState: 'READY',
    lockedState: 'LOCK',
    idlePrompt: 'ยกมือ 2 ข้าง ค้าง 3 วิ เพื่อเริ่มเล่น',
    oneHandPrompt: 'อีกข้างนึง! ยกให้ครบ 2 มือเพื่อชาร์จพลัง',
    chargingPrompt: 'กำลังชาร์จพลัง! ค้างไว้ให้เต็ม 100%',
    tapFallback: 'หรือแตะหน้าจอเพื่อเข้าสู่ระบบทันที',
  },
  en: {
    ariaWake: 'Raise both hands for 3 seconds to start Dr.Tech.Care',
    arenaBadge: 'AI REHAB ARCADE • KIOSK READY',
    gameSubtitle: 'AI Rehab Challenge & Brain Arena',
    leftHandLabel: 'LEFT HAND',
    rightHandLabel: 'RIGHT HAND',
    readyState: 'READY',
    lockedState: 'LOCK',
    idlePrompt: 'Raise both hands for 3s to start playing',
    oneHandPrompt: 'One more! Raise both hands to charge power',
    chargingPrompt: 'CHARGING ENERGY! Hold steady to 100%',
    tapFallback: 'Or tap anywhere on screen to begin immediately',
  },
  cn: {
    ariaWake: '举起双手保持3秒开始使用 Dr.Tech.Care',
    arenaBadge: 'AI REHAB ARCADE • KIOSK READY',
    gameSubtitle: 'AI 康复挑战与脑力竞技',
    leftHandLabel: '左手',
    rightHandLabel: '右手',
    readyState: 'READY',
    lockedState: 'LOCK',
    idlePrompt: '举起双手保持3秒立即开始',
    oneHandPrompt: '再举一只手！双手能量蓄力',
    chargingPrompt: '能量蓄力中！保持至 100%',
    tapFallback: '或轻触屏幕立即进入系统',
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
  idleSweepRef: React.RefObject<HTMLDivElement | null>;
  energyAuraRef: React.RefObject<HTMLDivElement | null>;
  leftOuterRingRef: React.RefObject<SVGGElement | null>;
  leftInnerRingRef: React.RefObject<SVGGElement | null>;
  rightOuterRingRef: React.RefObject<SVGGElement | null>;
  rightInnerRingRef: React.RefObject<SVGGElement | null>;
  particleCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  bgFxCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  chargeBarFillRef: React.RefObject<HTMLDivElement | null>;
  chargePctTextRef: React.RefObject<HTMLSpanElement | null>;
  bgColorRevealRef: React.RefObject<HTMLDivElement | null>;
  bgHorizonBeamRef: React.RefObject<HTMLDivElement | null>;
  bgMonoNebulaRef: React.RefObject<HTMLDivElement | null>;
  bgColorNebulaARef: React.RefObject<HTMLDivElement | null>;
  bgColorNebulaBRef: React.RefObject<HTMLDivElement | null>;
}

interface HolographicEmberSeed {
  side: 0 | 1;
  offsetX: number;
  yStart: number;
  speedY: number;
  swayFreq: number;
  swayAmp: number;
  radius: number;
  isGold: boolean;
  phase: number;
}

const HOLOGRAPHIC_EMBER_SEEDS: readonly HolographicEmberSeed[] = Array.from(
  { length: 38 },
  (_, i) => ({
    side: i % 2 === 0 ? 0 : 1,
    offsetX: (((i * 37) % 100) / 100 - 0.5) * 0.25,
    yStart: ((i * 53) % 100) / 100,
    speedY: 0.032 + (i % 5) * 0.011,
    swayFreq: 0.9 + (i % 4) * 0.35,
    swayAmp: 0.008 + (i % 3) * 0.004,
    radius: 0.9 + (i % 4) * 0.55,
    isGold: i % 3 === 0,
    phase: i * 0.73,
  }),
);

interface StandbyBgSparkSeed {
  xNorm: number;
  yStart: number;
  speedY: number;
  swayAmp: number;
  swayFreq: number;
  radius: number;
  depth: number;
  isGold: boolean;
  phase: number;
}

const STANDBY_BG_SPARK_SEEDS: ReadonlyArray<StandbyBgSparkSeed> = Array.from(
  { length: 48 },
  (_, i) => ({
    xNorm: (((i * 43 + 11) % 96) + 2) / 100,
    yStart: ((i * 61 + 7) % 100) / 100,
    speedY: 0.016 + (i % 6) * 0.0065,
    swayAmp: 0.006 + (i % 3) * 0.004,
    swayFreq: 0.65 + (i % 4) * 0.28,
    radius: 0.85 + (i % 4) * 0.55,
    depth: 0.4 + ((i * 19) % 7) * 0.1,
    isGold: i % 4 === 0,
    phase: i * 0.91,
  }),
);

interface StandbyWavePhotonSeed {
  strandIdx: number;
  secondary: boolean;
  speed: number;
  phase: number;
  dir: 1 | -1;
  isGold: boolean;
}

const STANDBY_WAVE_PHOTON_SEEDS: ReadonlyArray<StandbyWavePhotonSeed> = Array.from(
  { length: 18 },
  (_, i) => ({
    strandIdx: i % 2 === 0 ? (i * 5) % 13 : (i * 3) % 9,
    secondary: i % 2 === 1,
    speed: 0.16 + (i % 5) * 0.045,
    phase: (i * 0.37) % 1,
    dir: i % 3 === 0 ? -1 : 1,
    isGold: i % 4 === 0,
  }),
);

const STANDBY_HAND_EDGE_MASK =
  'radial-gradient(ellipse 92% 84% at 50% 48%, #000 58%, rgba(0,0,0,0.58) 78%, transparent 98%)';

interface StandbyFloatingCrossConfig {
  xNorm: number;
  yNorm: number;
  sizeFrac: number;
  floatCfg: {
    ampX: number;
    ampY: number;
    ampRotDeg: number;
    ampScale: number;
    freqX: number;
    freqY: number;
    phase: number;
  };
}

const STANDBY_FLOATING_CROSSES: ReadonlyArray<StandbyFloatingCrossConfig> = [
  {
    xNorm: 0.855,
    yNorm: 0.135,
    sizeFrac: 0.044,
    floatCfg: { ampX: 12, ampY: 16, ampRotDeg: 4.5, ampScale: 0.08, freqX: 0.34, freqY: 0.27, phase: 0.2 },
  },
  {
    xNorm: 0.125,
    yNorm: 0.205,
    sizeFrac: 0.025,
    floatCfg: { ampX: 10, ampY: 12, ampRotDeg: 5.5, ampScale: 0.07, freqX: 0.42, freqY: 0.31, phase: 1.4 },
  },
  {
    xNorm: 0.815,
    yNorm: 0.63,
    sizeFrac: 0.027,
    floatCfg: { ampX: 11, ampY: 14, ampRotDeg: 5.0, ampScale: 0.08, freqX: 0.38, freqY: 0.29, phase: 2.7 },
  },
  {
    xNorm: 0.21,
    yNorm: 0.815,
    sizeFrac: 0.044,
    floatCfg: { ampX: 14, ampY: 12, ampRotDeg: 4.0, ampScale: 0.09, freqX: 0.31, freqY: 0.36, phase: 4.1 },
  },
  {
    xNorm: 0.31,
    yNorm: 0.145,
    sizeFrac: 0.019,
    floatCfg: { ampX: 9, ampY: 11, ampRotDeg: 6.0, ampScale: 0.06, freqX: 0.45, freqY: 0.33, phase: 5.2 },
  },
];

function drawNeonMedicalCross(
  ctx: CanvasRenderingContext2D,
  size: number,
  isColored: boolean,
  colorStrength: number,
  pulseAlpha: number,
): void {
  const outer = size;
  const arm = size * 0.34;
  const haloR = size * 1.45;
  const rgb = isColored ? '34,211,238' : '226,232,240';
  const haloAlpha = (isColored ? 0.34 + colorStrength * 0.28 : 0.16) * pulseAlpha;

  const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, haloR);
  halo.addColorStop(0, `rgba(${rgb}, ${haloAlpha.toFixed(3)})`);
  halo.addColorStop(1, `rgba(${rgb}, 0)`);
  ctx.globalAlpha = 1;
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(0, 0, haloR, 0, Math.PI * 2);
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(-arm, -outer);
  ctx.lineTo(arm, -outer);
  ctx.lineTo(arm, -arm);
  ctx.lineTo(outer, -arm);
  ctx.lineTo(outer, arm);
  ctx.lineTo(arm, arm);
  ctx.lineTo(arm, outer);
  ctx.lineTo(-arm, outer);
  ctx.lineTo(-arm, arm);
  ctx.lineTo(-outer, arm);
  ctx.lineTo(-outer, -arm);
  ctx.lineTo(-arm, -arm);
  ctx.closePath();

  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = isColored ? '#22d3ee' : '#cbd5e1';
  ctx.globalAlpha = (isColored ? 0.22 + colorStrength * 0.12 : 0.09) * pulseAlpha;
  ctx.lineWidth = Math.max(4, size * 0.22);
  ctx.stroke();

  ctx.globalAlpha = (isColored ? 0.5 : 0.22) * pulseAlpha;
  ctx.lineWidth = Math.max(2.2, size * 0.11);
  ctx.stroke();

  ctx.strokeStyle = isColored ? '#a5f3fc' : '#e2e8f0';
  ctx.globalAlpha = (isColored ? 0.92 : 0.48) * pulseAlpha;
  ctx.lineWidth = 1.6;
  ctx.stroke();
}

function evalEcgSpikeOffset(localU: number): number {
  const qrs =
    Math.exp(-Math.pow((localU - 0.5) / 0.028, 2)) * -1.0 +
    Math.exp(-Math.pow((localU - 0.545) / 0.022, 2)) * 0.48 +
    Math.exp(-Math.pow((localU - 0.445) / 0.022, 2)) * 0.22;
  const tWave = Math.exp(-Math.pow((localU - 0.66) / 0.05, 2)) * -0.24;
  return qrs + tWave;
}

/**
 * Renders 100% live 60FPS futuristic sci-fi medical background animations (scrolling
 * & radar-rippled cybernetic grid, floating hollow neon `+` crosses, 22-strand 3D
 * silk wave mesh, 18 surfing photons, center telemetry core & synaptic hand arcs,
 * grid data packets + intersection pings, oscilloscope-decay ECG monitors, and
 * 48 quantum bokeh particles) split pixel-for-pixel along the rising reveal frontier.
 */
function drawStandbyBackgroundFx(
  ctx: CanvasRenderingContext2D,
  bw: number,
  bh: number,
  tSec: number,
  activeProg: number,
  topInsetPct: number,
): void {
  if (bw <= 0 || bh <= 0) return;
  ctx.clearRect(0, 0, bw, bh);

  const colorStrength = Math.max(0, Math.min(1, activeProg));
  const waveSpeed = 0.85 + colorStrength * 0.65;
  const bandCenterY = bh * 0.51;
  const primaryBandH = bh * 0.24;
  const secondaryBandH = bh * 0.2;
  const frontierY = Math.max(0, Math.min(bh, (topInsetPct / 100) * bh));
  const minDim = Math.min(bw, bh);
  const gridStep = 44;
  const gridOffsetX = (tSec * 9) % gridStep;
  const gridOffsetY = (tSec * 13) % gridStep;
  const diagWavePos = computeEcgSweepProgress(tSec, 6.5, 0) * 1.6 - 0.3;

  const evalRibbonY = (xNorm: number, strandIdx: number, secondary: boolean): number => {
    if (!secondary) {
      return sampleStandbySilkWaveY(
        xNorm,
        strandIdx,
        13,
        tSec * waveSpeed,
        bandCenterY,
        primaryBandH,
        false,
      );
    }
    const diagShift = Math.sin(xNorm * Math.PI * 1.4 - tSec * 0.5) * bh * 0.025;
    return (
      sampleStandbySilkWaveY(
        xNorm,
        strandIdx,
        9,
        tSec * waveSpeed,
        bandCenterY,
        secondaryBandH,
        true,
      ) + diagShift
    );
  };

  const renderScene = (isColored: boolean) => {
    // A0. Live Scrolling & Diagonal-Radar-Rippled Cybernetic Square Grid (44px x 44px)
    const gridHex = isColored ? '#22d3ee' : '#cbd5e1';
    ctx.lineWidth = 0.85;
    for (let x = gridOffsetX; x <= bw; x += gridStep) {
      const diagNorm = (x / bw + 0.5) * 0.5;
      const waveGlow = Math.exp(-Math.pow((diagNorm - diagWavePos) / 0.18, 2));
      ctx.strokeStyle = gridHex;
      ctx.globalAlpha = (isColored ? 0.085 + colorStrength * 0.065 : 0.042) + waveGlow * (isColored ? 0.14 : 0.06);
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, bh);
      ctx.stroke();
    }
    for (let y = gridOffsetY; y <= bh; y += gridStep) {
      const diagNorm = (0.5 + y / bh) * 0.5;
      const waveGlow = Math.exp(-Math.pow((diagNorm - diagWavePos) / 0.18, 2));
      ctx.strokeStyle = gridHex;
      ctx.globalAlpha = (isColored ? 0.085 + colorStrength * 0.065 : 0.042) + waveGlow * (isColored ? 0.14 : 0.06);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(bw, y);
      ctx.stroke();

      // Subtle glowing intersection `+` node ticks caught inside radar wave sweep
      for (let x = gridOffsetX; x <= bw; x += gridStep) {
        const nodeDiag = (x / bw + y / bh) * 0.5;
        const nodeGlow = Math.exp(-Math.pow((nodeDiag - diagWavePos) / 0.14, 2));
        if (nodeGlow > 0.24) {
          ctx.globalAlpha = nodeGlow * (isColored ? 0.42 : 0.18);
          ctx.beginPath();
          ctx.moveTo(x - 3, y);
          ctx.lineTo(x + 3, y);
          ctx.moveTo(x, y - 3);
          ctx.lineTo(x, y + 3);
          ctx.stroke();
        }
      }
    }

    // A1. 5 Living Floating, Tilting & Breathing Hollow Neon Medical Crosses (+)
    for (const cross of STANDBY_FLOATING_CROSSES) {
      const ft = computeStandbyFloatTransform(tSec, cross.floatCfg);
      const cx = cross.xNorm * bw + ft.x;
      const cy = cross.yNorm * bh + ft.y;
      const size = Math.max(12, cross.sizeFrac * minDim) * ft.scale;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate((ft.rotDeg * Math.PI) / 180);
      drawNeonMedicalCross(ctx, size, isColored, colorStrength, ft.opacity);
      ctx.restore();
    }

    // A2. 22-Strand Living 3D Silk Fiber-Optic Wave Ribbon Mesh (13 primary + 9 secondary)
    const primaryPalette = ['#22d3ee', '#38bdf8', '#2dd4bf', '#67e8f9'];
    const secondaryPalette = ['#2dd4bf', '#22d3ee', '#fbbf24'];
    const waveSteps = 30;

    const strokeRibbonCurtain = (count: number, secondary: boolean) => {
      for (let s = 0; s < count; s += 1) {
        const isLead = secondary ? s === 4 : s === 3 || s === 6 || s === 9;
        const isCenterCore = !secondary && s === 6;
        ctx.beginPath();
        for (let k = 0; k <= waveSteps; k += 1) {
          const xNorm = k / waveSteps;
          const x = xNorm * bw;
          const y = evalRibbonY(xNorm, s, secondary);
          if (k === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }

        const monoAlpha = isCenterCore ? 0.44 : isLead ? 0.34 : secondary ? 0.16 : 0.21;
        const colorAlpha = isCenterCore
          ? 0.62 + colorStrength * 0.23
          : isLead
            ? 0.46 + colorStrength * 0.24
            : 0.28 + colorStrength * 0.22;

        ctx.strokeStyle = isColored
          ? secondary
            ? secondaryPalette[s % secondaryPalette.length]
            : isCenterCore
              ? '#67e8f9'
              : primaryPalette[s % primaryPalette.length]
          : isLead
            ? '#e2e8f0'
            : '#cbd5e1';
        ctx.globalAlpha = isColored ? colorAlpha : monoAlpha;
        ctx.lineWidth = isCenterCore ? 1.85 : isLead ? 1.45 : 0.95;
        ctx.stroke();

        if (isLead) {
          ctx.globalAlpha = (isColored ? colorAlpha : monoAlpha) * 0.28;
          ctx.lineWidth = isCenterCore ? 6.0 : 4.2;
          ctx.stroke();
        }
      }
    };

    strokeRibbonCurtain(13, false);
    strokeRibbonCurtain(9, true);

    // B. 18 Wave-Riding Photon Pulses Surfing Along Live Center Ribbons
    for (let i = 0; i < STANDBY_WAVE_PHOTON_SEEDS.length; i += 1) {
      const photon = STANDBY_WAVE_PHOTON_SEEDS[i];
      const u = computeEcgSweepProgress(
        tSec,
        1 / (photon.speed * (1 + colorStrength * 0.55)),
        photon.phase,
      );
      const headXNorm = photon.dir === 1 ? u : 1 - u;
      const tailSpan = 0.085;
      const photonColor = isColored
        ? photon.isGold
          ? '#fbbf24'
          : '#67e8f9'
        : '#f8fafc';
      const haloRgb = isColored
        ? photon.isGold
          ? '251,191,36'
          : '34,211,238'
        : '226,232,240';

      ctx.lineWidth = isColored ? 2.1 : 1.45;
      for (let tStep = 0; tStep < 6; tStep += 1) {
        const f0 = tStep / 6;
        const f1 = (tStep + 1) / 6;
        const x0N = Math.max(0, Math.min(1, headXNorm - photon.dir * tailSpan * (1 - f0)));
        const x1N = Math.max(0, Math.min(1, headXNorm - photon.dir * tailSpan * (1 - f1)));
        const y0 = evalRibbonY(x0N, photon.strandIdx, photon.secondary);
        const y1 = evalRibbonY(x1N, photon.strandIdx, photon.secondary);
        ctx.globalAlpha =
          ((tStep + 1) / 6) * (isColored ? 0.5 + colorStrength * 0.38 : 0.32);
        ctx.strokeStyle = photonColor;
        ctx.beginPath();
        ctx.moveTo(x0N * bw, y0);
        ctx.lineTo(x1N * bw, y1);
        ctx.stroke();
      }

      const px = headXNorm * bw;
      const py = evalRibbonY(headXNorm, photon.strandIdx, photon.secondary);
      const haloR = 10 + colorStrength * 5;
      const halo = ctx.createRadialGradient(px, py, 0, px, py, haloR);
      halo.addColorStop(0, `rgba(${haloRgb}, ${(isColored ? 0.72 : 0.38).toFixed(2)})`);
      halo.addColorStop(1, `rgba(${haloRgb}, 0)`);
      ctx.globalAlpha = 1;
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(px, py, haloR, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = photonColor;
      ctx.beginPath();
      ctx.arc(px, py, isColored ? 2.5 : 1.9, 0, Math.PI * 2);
      ctx.fill();
    }

    // C. Center Holographic Telemetry Core & Synaptic Hand-to-Hand Energy Arcs
    const coreCx = bw * 0.5;
    const coreCy = bh * 0.5;
    const coreR = minDim * (0.085 + 0.012 * Math.sin(tSec * 1.4));

    ctx.save();
    ctx.translate(coreCx, coreCy);

    ctx.save();
    ctx.rotate(tSec * (0.45 + colorStrength * 0.85));
    ctx.strokeStyle = isColored ? '#22d3ee' : '#cbd5e1';
    ctx.globalAlpha = isColored ? 0.38 + colorStrength * 0.28 : 0.18;
    ctx.lineWidth = isColored ? 1.5 : 1.1;
    ctx.setLineDash([12, 8, 4, 8]);
    ctx.beginPath();
    ctx.arc(0, 0, coreR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.rotate(-tSec * (0.32 + colorStrength * 0.65));
    ctx.strokeStyle = isColored ? '#fbbf24' : '#e2e8f0';
    ctx.globalAlpha = isColored ? 0.42 + colorStrength * 0.26 : 0.22;
    ctx.lineWidth = isColored ? 1.35 : 0.95;
    ctx.setLineDash([3, 7]);
    ctx.beginPath();
    ctx.arc(0, 0, coreR * 0.72, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    for (let tick = 0; tick < 12; tick += 1) {
      const ang = (tick / 12) * Math.PI * 2;
      const rIn = coreR * 1.07;
      const rOut = coreR * (tick % 3 === 0 ? 1.22 : 1.15);
      ctx.beginPath();
      ctx.moveTo(Math.cos(ang) * rIn, Math.sin(ang) * rIn);
      ctx.lineTo(Math.cos(ang) * rOut, Math.sin(ang) * rOut);
      ctx.stroke();
    }
    ctx.restore();
    ctx.restore();

    if (colorStrength > 0.04) {
      const leftAx = bw * 0.3;
      const rightAx = bw * 0.7;
      const anchorY = bh * 0.5;
      for (let a = 0; a < 3; a += 1) {
        const sign = a === 1 ? -1 : 1;
        const arcOffset =
          sign * (bh * (0.045 + a * 0.025) + Math.sin(tSec * (2.6 + a * 0.7) + a) * bh * 0.02);
        const ctrlY = anchorY + arcOffset;
        const ctrlX = bw * (0.5 + Math.cos(tSec * 1.7 + a * 2.1) * 0.04);
        ctx.globalAlpha = (0.28 + colorStrength * 0.46) * (a === 0 ? 1 : 0.72);
        ctx.strokeStyle = isColored ? (a === 1 ? '#fbbf24' : '#67e8f9') : '#e2e8f0';
        ctx.lineWidth = isColored ? 1.65 : 1.05;
        ctx.beginPath();
        ctx.moveTo(leftAx, anchorY);
        ctx.quadraticCurveTo(ctrlX, ctrlY, rightAx, anchorY);
        ctx.stroke();

        const synU = computeEcgSweepProgress(tSec, 1.35 + a * 0.35, a * 0.31);
        const invU = 1 - synU;
        const px = invU * invU * leftAx + 2 * invU * synU * ctrlX + synU * synU * rightAx;
        const py = invU * invU * anchorY + 2 * invU * synU * ctrlY + synU * synU * anchorY;
        const synRgb = isColored ? (a === 1 ? '251,191,36' : '34,211,238') : '226,232,240';
        const synGlow = ctx.createRadialGradient(px, py, 0, px, py, 10);
        synGlow.addColorStop(0, `rgba(${synRgb}, 0.85)`);
        synGlow.addColorStop(1, `rgba(${synRgb}, 0)`);
        ctx.globalAlpha = 1;
        ctx.fillStyle = synGlow;
        ctx.beginPath();
        ctx.arc(px, py, 10, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // D. Cybernetic Grid Data Packets Locked to Live Scrolling Grid + Intersection Flares
    const hTracks = Math.max(2, Math.floor(bh / gridStep));
    const vTracks = Math.max(2, Math.floor(bw / gridStep));
    for (let g = 0; g < 4; g += 1) {
      const rowIdx = Math.max(1, Math.min(hTracks - 1, Math.round(hTracks * (0.16 + g * 0.22))));
      const gy = (rowIdx * gridStep + gridOffsetY) % bh;
      const uH = computeEcgSweepProgress(tSec, 4.4 + g * 0.9, g * 0.27);
      const dirH = g % 2 === 0;
      const headX = dirH ? uH * (bw + 120) - 60 : bw + 60 - uH * (bw + 120);
      const tailX = dirH ? headX - 88 : headX + 88;
      const gradH = ctx.createLinearGradient(tailX, gy, headX, gy);
      const packetColor = isColored ? (g % 2 === 1 ? '251,191,36' : '34,211,238') : '226,232,240';
      const packetAlpha = isColored ? 0.56 + colorStrength * 0.36 : 0.26;
      gradH.addColorStop(0, `rgba(${packetColor}, 0)`);
      gradH.addColorStop(1, `rgba(${packetColor}, ${packetAlpha.toFixed(2)})`);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = gradH;
      ctx.lineWidth = 1.65;
      ctx.beginPath();
      ctx.moveTo(tailX, gy);
      ctx.lineTo(headX, gy);
      ctx.stroke();

      if (((((headX - gridOffsetX) % gridStep) + gridStep) % gridStep) < 5) {
        const pingH = ctx.createRadialGradient(headX, gy, 0, headX, gy, 9);
        pingH.addColorStop(0, `rgba(${packetColor}, ${(packetAlpha * 0.85).toFixed(2)})`);
        pingH.addColorStop(1, `rgba(${packetColor}, 0)`);
        ctx.fillStyle = pingH;
        ctx.beginPath();
        ctx.arc(headX, gy, 9, 0, Math.PI * 2);
        ctx.fill();
      }

      const colIdx = Math.max(1, Math.min(vTracks - 1, Math.round(vTracks * (0.14 + g * 0.24))));
      const gx = (colIdx * gridStep + gridOffsetX) % bw;
      const uV = computeEcgSweepProgress(tSec, 5.1 + g * 1.1, 0.15 + g * 0.23);
      const headY = uV * (bh + 120) - 60;
      const tailY = headY - 80;
      const gradV = ctx.createLinearGradient(gx, tailY, gx, headY);
      gradV.addColorStop(0, `rgba(${packetColor}, 0)`);
      gradV.addColorStop(1, `rgba(${packetColor}, ${(packetAlpha * 0.88).toFixed(2)})`);
      ctx.strokeStyle = gradV;
      ctx.beginPath();
      ctx.moveTo(gx, tailY);
      ctx.lineTo(gx, headY);
      ctx.stroke();

      if (((((headY - gridOffsetY) % gridStep) + gridStep) % gridStep) < 5) {
        const pingV = ctx.createRadialGradient(gx, headY, 0, gx, headY, 9);
        pingV.addColorStop(0, `rgba(${packetColor}, ${(packetAlpha * 0.78).toFixed(2)})`);
        pingV.addColorStop(1, `rgba(${packetColor}, 0)`);
        ctx.fillStyle = pingV;
        ctx.beginPath();
        ctx.arc(gx, headY, 9, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // E. Full Oscilloscope-Style Dual Live ECG Heartbeat Monitors (Right Gold & Bottom-Left Cyan/Gold)
    const ecgTracks = [
      {
        xStart: bw * 0.66,
        xSpan: bw * 0.34,
        yBase: bh * 0.378,
        amp: Math.min(34, bh * 0.036),
        u: computeEcgSweepProgress(tSec, 3.2, 0.1),
        coreHex: isColored ? '#fde047' : '#e2e8f0',
        haloRgb: isColored ? '251,191,36' : '226,232,240',
      },
      {
        xStart: 0,
        xSpan: bw * 0.4,
        yBase: bh * 0.822,
        amp: Math.min(36, bh * 0.038),
        u: computeEcgSweepProgress(tSec, 3.7, 0.55),
        coreHex: isColored ? '#67e8f9' : '#e2e8f0',
        haloRgb: isColored ? '34,211,238' : '226,232,240',
      },
    ];
    for (const track of ecgTracks) {
      const traceSteps = 26;
      ctx.lineWidth = isColored ? 1.25 : 0.9;
      for (let s = 0; s < traceSteps; s += 1) {
        const f0 = s / traceSteps;
        const f1 = (s + 1) / traceSteps;
        const ageBehind = (((track.u - f1) % 1) + 1) % 1;
        const phosphorFade = Math.exp(-ageBehind * 3.8);
        const x0 = track.xStart + f0 * track.xSpan;
        const y0 = track.yBase + evalEcgSpikeOffset(f0) * track.amp;
        const x1 = track.xStart + f1 * track.xSpan;
        const y1 = track.yBase + evalEcgSpikeOffset(f1) * track.amp;
        ctx.globalAlpha = (isColored ? 0.08 + phosphorFade * 0.28 : 0.04 + phosphorFade * 0.14);
        ctx.strokeStyle = track.coreHex;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
      }

      const tailSteps = 18;
      const tailLen = 0.22;
      ctx.lineWidth = isColored ? 2.1 : 1.35;
      for (let s = 0; s < tailSteps; s += 1) {
        const f0 = Math.max(0, track.u - tailLen * (1 - s / tailSteps));
        const f1 = Math.max(0, track.u - tailLen * (1 - (s + 1) / tailSteps));
        const x0 = track.xStart + f0 * track.xSpan;
        const y0 = track.yBase + evalEcgSpikeOffset(f0) * track.amp;
        const x1 = track.xStart + f1 * track.xSpan;
        const y1 = track.yBase + evalEcgSpikeOffset(f1) * track.amp;
        ctx.globalAlpha = ((s + 1) / tailSteps) * (isColored ? 0.55 + colorStrength * 0.4 : 0.32);
        ctx.strokeStyle = track.coreHex;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
      }

      const tipX = track.xStart + track.u * track.xSpan;
      const tipY = track.yBase + evalEcgSpikeOffset(track.u) * track.amp;
      const haloR = 16;
      const haloGrad = ctx.createRadialGradient(tipX, tipY, 0, tipX, tipY, haloR);
      haloGrad.addColorStop(0, `rgba(${track.haloRgb}, ${(isColored ? 0.78 : 0.42).toFixed(2)})`);
      haloGrad.addColorStop(1, `rgba(${track.haloRgb}, 0)`);
      ctx.globalAlpha = 1;
      ctx.fillStyle = haloGrad;
      ctx.beginPath();
      ctx.arc(tipX, tipY, haloR, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = track.coreHex;
      ctx.beginPath();
      ctx.arc(tipX, tipY, isColored ? 2.8 : 2.1, 0, Math.PI * 2);
      ctx.fill();
    }

    // F. 48 Multi-Depth Rising Quantum Bokeh & Spark Particles
    const sparkSpeed = 1 + colorStrength * 2.2;
    for (let i = 0; i < STANDBY_BG_SPARK_SEEDS.length; i += 1) {
      const sp = STANDBY_BG_SPARK_SEEDS[i];
      const pyNorm = (((sp.yStart - tSec * sp.speedY * sp.depth * sparkSpeed) % 1) + 1) % 1;
      const swayX = Math.sin(tSec * sp.swayFreq + sp.phase) * sp.swayAmp;
      const x = (sp.xNorm + swayX) * bw;
      const y = pyNorm * bh;
      const twinkle = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(tSec * 2.2 + sp.phase));
      const edgeFade = Math.sin(pyNorm * Math.PI);
      const alpha = edgeFade * twinkle * (0.5 + sp.depth * 0.5) * (isColored ? 0.36 + colorStrength * 0.48 : 0.25);
      if (alpha <= 0.01) continue;

      ctx.globalAlpha = alpha;
      ctx.fillStyle = isColored
        ? sp.isGold
          ? '#fcd34d'
          : '#67e8f9'
        : sp.isGold
          ? '#f1f5f9'
          : '#bae6fd';
      const dotR = sp.radius * (0.7 + sp.depth * 0.75) * (1 + colorStrength * 0.35);
      ctx.beginPath();
      ctx.arc(x, y, dotR, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  };

  if (frontierY > 1) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, bw, frontierY);
    ctx.clip();
    renderScene(false);
    ctx.restore();
  }

  if (frontierY < bh - 1) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, frontierY, bw, bh - frontierY);
    ctx.clip();
    renderScene(true);
    ctx.restore();
  }
}

/**
 * Dual-ring precision sci-fi orbital HUD centered over a holographic hand.
 * Uses pure inline SVG + GPU `<g transform="translate(50,50)">` rotation with zero emojis.
 */
function HolographicHandOrbitalHud({
  testId,
  active,
  charging,
  outerRingRef,
  innerRingRef,
  positionClassName,
}: {
  testId: string;
  active: boolean;
  charging: boolean;
  outerRingRef?: React.RefObject<SVGGElement | null>;
  innerRingRef?: React.RefObject<SVGGElement | null>;
  positionClassName: string;
}) {
  const outerStroke = charging || active ? '#22d3ee' : 'rgba(207, 250, 254, 0.36)';
  const innerStroke = charging || active ? '#fbbf24' : 'rgba(255, 255, 255, 0.34)';

  return (
    <svg
      data-testid={testId}
      viewBox="0 0 100 100"
      fill="none"
      aria-hidden="true"
      className={`standby-gpu-layer pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 w-[34%] aspect-square ${positionClassName}`}
    >
      <g transform="translate(50, 50)">
        <g ref={outerRingRef}>
          <circle
            cx="0"
            cy="0"
            r="46"
            stroke={outerStroke}
            strokeWidth={charging || active ? '0.85' : '0.55'}
            strokeDasharray="11 5 2.5 5"
            strokeLinecap="round"
          />
          <circle
            cx="0"
            cy="0"
            r="43"
            stroke={outerStroke}
            strokeOpacity={charging || active ? '0.45' : '0.18'}
            strokeWidth="0.35"
          />
        </g>
        <g ref={innerRingRef}>
          <circle
            cx="0"
            cy="0"
            r="39"
            stroke={innerStroke}
            strokeWidth={charging || active ? '0.9' : '0.5'}
            strokeDasharray="1.4 4.8"
            strokeLinecap="round"
          />
          <path
            d="M 0 -41.5 V -36.5 M 0 36.5 V 41.5 M -41.5 0 H -36.5 M 36.5 0 H 41.5"
            stroke={innerStroke}
            strokeWidth={charging || active ? '1.1' : '0.65'}
            strokeLinecap="round"
          />
        </g>
      </g>
    </svg>
  );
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
  const dockPrompt = activeGesture.isHolding
    ? copy.chargingPrompt
    : activeGesture.leftRaised || activeGesture.rightRaised
      ? copy.oneHandPrompt
      : copy.idlePrompt;
  const cornerBracketTone = activeGesture.isHolding
    ? 'border-amber-300/85'
    : 'border-cyan-400/45';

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
      {/* Layer BG-1: Living Animated Dark Monochrome Atmospheric Mist over Pure Pitch-Black */}
      <div
        data-testid="standby-bg-monochrome"
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-0 overflow-hidden bg-[#000000]"
      >
        <div
          ref={motionRefs?.bgMonoNebulaRef}
          className="standby-gpu-layer pointer-events-none absolute -inset-[20%]"
          style={{
            background:
              'radial-gradient(circle at 48% 46%, rgba(148,163,184,0.12) 0%, rgba(71,85,105,0.05) 38%, rgba(0,0,0,0) 72%)',
            opacity: 0.75,
          }}
        />
      </div>

      {/* Layer BG-2: 60FPS Rising Living Volumetric Aurora Color Layer Synchronized with Hands */}
      <div
        ref={motionRefs?.bgColorRevealRef}
        data-testid="standby-bg-color-reveal"
        aria-hidden="true"
        className="standby-gpu-layer pointer-events-none absolute inset-0 z-0 overflow-hidden bg-[#020c14]"
        style={{
          clipPath: 'inset(100% 0% 0% 0%)',
          opacity: 0,
        }}
      >
        <div
          ref={motionRefs?.bgColorNebulaARef}
          className="standby-gpu-layer pointer-events-none absolute -inset-[22%]"
          style={{
            background:
              'radial-gradient(circle at 46% 52%, rgba(8,145,178,0.42) 0%, rgba(13,148,136,0.22) 38%, rgba(2,12,20,0) 74%)',
          }}
        />
        <div
          ref={motionRefs?.bgColorNebulaBRef}
          className="standby-gpu-layer pointer-events-none absolute -inset-[22%]"
          style={{
            background:
              'radial-gradient(circle at 76% 36%, rgba(56,189,248,0.26) 0%, rgba(251,191,36,0.14) 34%, rgba(2,12,20,0) 68%)',
          }}
        />
      </div>

      {/* Layer BG-2.5: 60FPS Live Animated Sci-Fi Waves, ECG Pulse Comets, Grid Packets & Floating Sparks */}
      <canvas
        ref={motionRefs?.bgFxCanvasRef}
        data-testid="standby-bg-fx-canvas"
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[1] h-full w-full mix-blend-screen"
      />

      {/* Layer BG-3: Full-Width Plasma Horizon Beam Sweeping Upward with Color Fill */}
      <div
        ref={motionRefs?.bgHorizonBeamRef}
        data-testid="standby-bg-horizon-beam"
        aria-hidden="true"
        className="standby-gpu-layer pointer-events-none absolute inset-x-0 z-[1] -translate-y-1/2"
        style={{
          top: '100%',
          opacity: 0,
        }}
      >
        <div
          className="h-[2px] w-full"
          style={{
            background:
              'linear-gradient(90deg, transparent 0%, rgba(34,211,238,0.88) 18%, rgba(254,240,138,0.95) 50%, rgba(34,211,238,0.88) 82%, transparent 100%)',
            boxShadow: '0 0 18px 2px rgba(34,211,238,0.55)',
          }}
        />
        <div
          className="h-12 w-full"
          style={{
            background:
              'linear-gradient(180deg, rgba(34,211,238,0.22) 0%, rgba(45,212,191,0.08) 45%, transparent 100%)',
          }}
        />
      </div>
      {/* Sci-Fi Arcade Viewfinder Corner L-Brackets */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute top-4 left-4 sm:top-6 sm:left-6 z-20 h-7 w-7 sm:h-9 sm:w-9 border-t-2 border-l-2 rounded-tl-sm transition-colors duration-300 ${cornerBracketTone}`}
      />
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute top-4 right-4 sm:top-6 sm:right-6 z-20 h-7 w-7 sm:h-9 sm:w-9 border-t-2 border-r-2 rounded-tr-sm transition-colors duration-300 ${cornerBracketTone}`}
      />
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute bottom-4 left-4 sm:bottom-6 sm:left-6 z-20 h-7 w-7 sm:h-9 sm:w-9 border-b-2 border-l-2 rounded-bl-sm transition-colors duration-300 ${cornerBracketTone}`}
      />
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute bottom-4 right-4 sm:bottom-6 sm:right-6 z-20 h-7 w-7 sm:h-9 sm:w-9 border-b-2 border-r-2 rounded-br-sm transition-colors duration-300 ${cornerBracketTone}`}
      />

      {/* Top Neon Game-Attract Header */}
      <div
        data-testid="standby-game-header"
        aria-hidden="true"
        className="pointer-events-none absolute top-5 sm:top-8 inset-x-0 z-20 flex flex-col items-center px-6 text-center"
      >
        <div className="inline-flex items-center gap-2 rounded-full border border-cyan-400/35 bg-black/75 px-3.5 py-1 backdrop-blur-md shadow-[0_0_24px_rgba(34,211,238,0.16)]">
          <span
            className={`h-2 w-2 rounded-full ${
              activeGesture.sensorStatus === 'ready'
                ? 'bg-cyan-400 shadow-[0_0_8px_#22d3ee] animate-pulse'
                : activeGesture.sensorStatus === 'connecting'
                  ? 'bg-amber-300 animate-pulse'
                  : 'bg-slate-400'
            }`}
          />
          <span className="text-[10px] sm:text-xs font-semibold tracking-[0.22em] text-cyan-200 uppercase">
            {copy.arenaBadge}
          </span>
        </div>

        <h1 className="mt-2.5 sm:mt-3 text-3xl sm:text-5xl md:text-6xl font-black tracking-[0.14em] bg-gradient-to-r from-cyan-300 via-sky-100 to-amber-300 bg-clip-text text-transparent drop-shadow-[0_0_24px_rgba(34,211,238,0.38)]">
          DR.TECH.CARE
        </h1>
        <p className="mt-1 sm:mt-1.5 text-sm sm:text-lg font-medium tracking-wide text-cyan-100/80">
          {copy.gameSubtitle}
        </p>
      </div>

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
        className="relative z-10 mix-blend-screen flex items-center justify-center w-full h-full bg-transparent border-0 p-0 focus:outline-none cursor-pointer overflow-hidden"
      >
        <div
          ref={motionRefs?.handsStageRef}
          className="standby-gpu-layer relative shrink-0 w-[min(126vw,176dvh)] aspect-[16/9]"
        >
          {/* Volumetric Energy Core Aura: hidden (opacity 0) when idle so #000000 corners stay pure black */}
          <div
            ref={motionRefs?.energyAuraRef}
            data-testid="standby-hands-energy-aura"
            aria-hidden="true"
            className="standby-gpu-layer pointer-events-none absolute inset-0"
            style={{ opacity: 0 }}
          >
            <div
              className="absolute left-[30.5%] top-[51%] -translate-x-1/2 -translate-y-1/2 w-[38%] aspect-square rounded-full blur-2xl"
              style={{
                background:
                  'radial-gradient(circle, rgba(34,211,238,0.28) 0%, rgba(251,191,36,0.12) 42%, transparent 72%)',
              }}
            />
            <div
              className="absolute left-[69.5%] top-[51%] -translate-x-1/2 -translate-y-1/2 w-[38%] aspect-square rounded-full blur-2xl"
              style={{
                background:
                  'radial-gradient(circle, rgba(34,211,238,0.28) 0%, rgba(251,191,36,0.12) 42%, transparent 72%)',
              }}
            />
          </div>

          {/* Layer 1: Idle Monochrome Wireframe Outlines before hands are raised */}
          <img
            ref={motionRefs?.handsOutlineRef}
            data-testid="standby-hands-outline-layer"
            src={STANDBY_HOLOGRAPHIC_HANDS_SRC}
            alt=""
            draggable={false}
            className="standby-gpu-layer h-full w-full object-contain pointer-events-none select-none mix-blend-screen"
            style={{
              filter: 'grayscale(100%) brightness(0.86) contrast(1.48)',
              opacity: 0.68,
              maskImage: STANDBY_HAND_EDGE_MASK,
              WebkitMaskImage: STANDBY_HAND_EDGE_MASK,
            }}
          />

          {/* Subtle Idle Holographic Radar Sweep across monochrome lines while waiting */}
          <div
            ref={motionRefs?.idleSweepRef}
            data-testid="standby-hands-idle-sweep"
            aria-hidden="true"
            className="standby-gpu-layer pointer-events-none absolute inset-x-[10%] h-[18%] mix-blend-screen"
            style={{
              top: '-20%',
              opacity: 0,
              background:
                'linear-gradient(180deg, transparent 0%, rgba(207,250,254,0.22) 50%, transparent 100%)',
            }}
          />

          {/* Layer 2: Subtle Single-Hand Side Preview when 1 hand lifts first */}
          {activeGesture.leftRaised !== activeGesture.rightRaised && !activeGesture.isHolding && (
            <div
              data-testid="standby-hands-side-hint-layer"
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 mix-blend-screen"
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
                  filter: 'contrast(1.32) brightness(1.06) saturate(1.4)',
                  maskImage: STANDBY_HAND_EDGE_MASK,
                  WebkitMaskImage: STANDBY_HAND_EDGE_MASK,
                }}
              />
            </div>
          )}

          {/* Layer 3: Full-Color Rising Reveal Layer driven at 60FPS */}
          <div
            ref={motionRefs?.colorRevealRef}
            data-testid="standby-hands-color-reveal"
            aria-hidden="true"
            className="standby-gpu-layer pointer-events-none absolute inset-0 mix-blend-screen"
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
                filter: 'contrast(1.32) brightness(1.08) saturate(1.48)',
                maskImage: STANDBY_HAND_EDGE_MASK,
                WebkitMaskImage: STANDBY_HAND_EDGE_MASK,
              }}
            />
          </div>

          {/* Layer 4: Plasma Frontier Beam & Trail marking active color-fill elevation */}
          <div
            ref={motionRefs?.scanlineRef}
            data-testid="standby-hands-scanline"
            aria-hidden="true"
            className="standby-gpu-layer pointer-events-none absolute inset-x-[6%] -translate-y-1/2"
            style={{
              top: '100%',
              opacity: 0,
            }}
          >
            <div
              className="h-[2px] w-full rounded-full"
              style={{
                background:
                  'linear-gradient(90deg, transparent 0%, rgba(34,211,238,0.92) 20%, rgba(254,240,138,0.98) 50%, rgba(34,211,238,0.92) 80%, transparent 100%)',
                boxShadow: '0 0 20px 4px rgba(34,211,238,0.75)',
              }}
            />
            <div
              className="h-7 w-full"
              style={{
                background:
                  'linear-gradient(180deg, rgba(34,211,238,0.34) 0%, rgba(251,191,36,0.12) 45%, transparent 100%)',
              }}
            />
          </div>

          {/* Layer 5: Dual Symmetrical Orbital HUD Rings (Left & Right Hands) */}
          <HolographicHandOrbitalHud
            testId="standby-hands-hud-left"
            active={activeGesture.leftRaised}
            charging={activeGesture.isHolding}
            outerRingRef={motionRefs?.leftOuterRingRef}
            innerRingRef={motionRefs?.leftInnerRingRef}
            positionClassName="left-[30.5%] top-[51%]"
          />
          <HolographicHandOrbitalHud
            testId="standby-hands-hud-right"
            active={activeGesture.rightRaised}
            charging={activeGesture.isHolding}
            outerRingRef={motionRefs?.rightOuterRingRef}
            innerRingRef={motionRefs?.rightInnerRingRef}
            positionClassName="left-[69.5%] top-[51%]"
          />

          {/* Layer 6: 60FPS Floating Digital Dust, Energy Embers & Lock-On Pulse Waves */}
          <canvas
            ref={motionRefs?.particleCanvasRef}
            data-testid="standby-hands-particle-canvas"
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full"
          />
        </div>
      </button>

      {/* Bottom Interactive Arcade Attract Dock */}
      <div
        data-testid="standby-game-attract-dock"
        aria-hidden="true"
        className="pointer-events-none absolute bottom-5 sm:bottom-8 inset-x-0 z-20 flex flex-col items-center px-4 sm:px-6"
      >
        <div className="w-full max-w-md sm:max-w-xl rounded-2xl border border-cyan-400/30 bg-black/75 px-4 py-3.5 sm:px-6 sm:py-4 backdrop-blur-md shadow-[0_0_32px_rgba(34,211,238,0.14)]">
          {/* Dual Hand Sensor Lock Chips */}
          <div className="flex items-center justify-between gap-2.5 sm:gap-3">
            <div
              data-testid="standby-left-hand-chip"
              className={`flex flex-1 items-center justify-between rounded-xl border px-3 py-1.5 transition-all duration-200 ${
                activeGesture.leftRaised
                  ? 'border-cyan-300/90 bg-cyan-500/20 shadow-[0_0_16px_rgba(34,211,238,0.35)]'
                  : 'border-cyan-400/25 bg-black/60'
              }`}
            >
              <span className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-cyan-100">
                <span
                  className={`h-2 w-2 rounded-full ${
                    activeGesture.leftRaised
                      ? 'bg-cyan-300 shadow-[0_0_8px_#67e8f9]'
                      : 'bg-cyan-500/45'
                  }`}
                />
                {copy.leftHandLabel}
              </span>
              <span
                className={`text-[10px] sm:text-xs font-bold tracking-[0.16em] uppercase ${
                  activeGesture.leftRaised ? 'text-cyan-200' : 'text-cyan-400/75'
                }`}
              >
                {activeGesture.leftRaised ? copy.lockedState : copy.readyState}
              </span>
            </div>

            <div
              data-testid="standby-right-hand-chip"
              className={`flex flex-1 items-center justify-between rounded-xl border px-3 py-1.5 transition-all duration-200 ${
                activeGesture.rightRaised
                  ? 'border-amber-300/90 bg-amber-500/20 shadow-[0_0_16px_rgba(251,191,36,0.35)]'
                  : 'border-amber-400/25 bg-black/60'
              }`}
            >
              <span className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-amber-100">
                <span
                  className={`h-2 w-2 rounded-full ${
                    activeGesture.rightRaised
                      ? 'bg-amber-300 shadow-[0_0_8px_#fcd34d]'
                      : 'bg-amber-400/45'
                  }`}
                />
                {copy.rightHandLabel}
              </span>
              <span
                className={`text-[10px] sm:text-xs font-bold tracking-[0.16em] uppercase ${
                  activeGesture.rightRaised ? 'text-amber-200' : 'text-amber-300/75'
                }`}
              >
                {activeGesture.rightRaised ? copy.lockedState : copy.readyState}
              </span>
            </div>
          </div>

          {/* Arcade Prompt Headline & 60FPS Percentage Readout */}
          <div className="mt-3 flex items-center justify-between gap-3">
            <span
              className={`text-sm sm:text-base font-bold tracking-wide transition-colors duration-200 ${
                activeGesture.isHolding ? 'text-amber-200' : 'text-white'
              }`}
            >
              {dockPrompt}
            </span>
            <span
              ref={motionRefs?.chargePctTextRef}
              data-testid="standby-charge-pct"
              className="shrink-0 font-mono text-sm sm:text-base font-extrabold text-cyan-200"
            >
              0%
            </span>
          </div>

          {/* Sleek Cyan-to-Gold Power-Charge Bar (GPU scaleX, zero per-frame React state) */}
          <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-white/10 border border-white/10">
            <div
              ref={motionRefs?.chargeBarFillRef}
              className="h-full w-full rounded-full bg-gradient-to-r from-cyan-400 via-sky-300 to-amber-300 shadow-[0_0_14px_rgba(34,211,238,0.6)]"
              style={{
                transform: 'scaleX(0)',
                transformOrigin: 'left center',
                willChange: 'transform',
              }}
            />
          </div>
        </div>

        <p className="mt-2.5 text-[11px] sm:text-xs font-medium tracking-wide text-cyan-200/55">
          {copy.tapFallback}
        </p>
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
  const idleSweepRef = useRef<HTMLDivElement | null>(null);
  const energyAuraRef = useRef<HTMLDivElement | null>(null);
  const leftOuterRingRef = useRef<SVGGElement | null>(null);
  const leftInnerRingRef = useRef<SVGGElement | null>(null);
  const rightOuterRingRef = useRef<SVGGElement | null>(null);
  const rightInnerRingRef = useRef<SVGGElement | null>(null);
  const particleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const bgFxCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const chargeBarFillRef = useRef<HTMLDivElement | null>(null);
  const chargePctTextRef = useRef<HTMLSpanElement | null>(null);
  const bgColorRevealRef = useRef<HTMLDivElement | null>(null);
  const bgHorizonBeamRef = useRef<HTMLDivElement | null>(null);
  const bgMonoNebulaRef = useRef<HTMLDivElement | null>(null);
  const bgColorNebulaARef = useRef<HTMLDivElement | null>(null);
  const bgColorNebulaBRef = useRef<HTMLDivElement | null>(null);

  const motionRefs = useMemo<KioskStandbyMotionRefs>(
    () => ({
      handsStageRef,
      handsOutlineRef,
      colorRevealRef,
      scanlineRef,
      idleSweepRef,
      energyAuraRef,
      leftOuterRingRef,
      leftInnerRingRef,
      rightOuterRingRef,
      rightInnerRingRef,
      particleCanvasRef,
      bgFxCanvasRef,
      chargeBarFillRef,
      chargePctTextRef,
      bgColorRevealRef,
      bgHorizonBeamRef,
      bgMonoNebulaRef,
      bgColorNebulaARef,
      bgColorNebulaBRef,
    }),
    [],
  );

  // Unified 60FPS Holographic HUD Rings, Particle Embers & Color-Reveal Engine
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
    let outerAngleDeg = 0;
    let innerAngleDeg = 0;
    let canvasLogicalW = 0;
    let canvasLogicalH = 0;
    let bgCanvasLogicalW = 0;
    let bgCanvasLogicalH = 0;
    let pulseWaves: Array<{ startedAtMs: number; isGold: boolean }> = [];

    const syncParticleCanvasSize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.25);
      const cvs = particleCanvasRef.current;
      if (cvs) {
        const cw = Math.max(1, Math.round(cvs.clientWidth || window.innerWidth));
        const ch = Math.max(1, Math.round(cvs.clientHeight || (cw * 9) / 16));
        const targetW = Math.round(cw * dpr);
        const targetH = Math.round(ch * dpr);
        if (cvs.width !== targetW || cvs.height !== targetH) {
          cvs.width = targetW;
          cvs.height = targetH;
        }
        canvasLogicalW = cw;
        canvasLogicalH = ch;
        const pCtx = cvs.getContext('2d');
        if (pCtx) {
          pCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        }
      }

      const bgCvs = bgFxCanvasRef.current;
      if (bgCvs) {
        const bw = Math.max(1, Math.round(bgCvs.clientWidth || window.innerWidth));
        const bh = Math.max(1, Math.round(bgCvs.clientHeight || window.innerHeight));
        const targetBW = Math.round(bw * dpr);
        const targetBH = Math.round(bh * dpr);
        if (bgCvs.width !== targetBW || bgCvs.height !== targetBH) {
          bgCvs.width = targetBW;
          bgCvs.height = targetBH;
        }
        bgCanvasLogicalW = bw;
        bgCanvasLogicalH = bh;
        const bCtx = bgCvs.getContext('2d');
        if (bCtx) {
          bCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        }
      }
    };

    syncParticleCanvasSize();
    window.addEventListener('resize', syncParticleCanvasSize);

    const drawFluidFrame = (nowMs: number) => {
      if (typeof document !== 'undefined' && document.hidden) {
        prevFrameMs = nowMs;
        rafId = window.requestAnimationFrame(drawFluidFrame);
        return;
      }

      const dtMs = Math.max(0, Math.min(100, nowMs - prevFrameMs));
      prevFrameMs = nowMs;
      const dtSec = dtMs / 1000;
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
          pulseWaves = [
            ...pulseWaves.slice(-2),
            { startedAtMs: nowMs, isGold: nextHold.remainingSec === 1 },
          ];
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

      // 1. 60FPS GPU-only Color Reveal, Weightless Hover, Radar Sweep & Counter-Rotating Orbital HUD Rings
      const activeProg = visualProgressRef.current;
      const topInsetPct = Math.max(0, Math.min(100, (1 - activeProg) * 100));

      if (handsStageRef.current) {
        const hoverY = Math.sin(t * 0.85) * 4.5 * (1 - activeProg * 0.4);
        const boostScale = 1 + activeProg * 0.035;
        handsStageRef.current.style.transform = `translate3d(0, ${hoverY.toFixed(2)}px, 0) scale(${boostScale.toFixed(4)})`;
      }
      if (handsOutlineRef.current) {
        const breathAlpha = 0.56 + 0.2 * (0.5 + 0.5 * Math.sin(t * 1.4));
        handsOutlineRef.current.style.opacity = breathAlpha.toFixed(3);
      }
      if (energyAuraRef.current) {
        energyAuraRef.current.style.opacity =
          activeProg > 0.01 ? Math.min(0.95, 0.16 + activeProg * 0.82).toFixed(3) : '0';
      }
      if (idleSweepRef.current) {
        if (activeProg <= 0.01) {
          const sweepCycle = computeEcgSweepProgress(t, 4.8, 0);
          const sweepTop = -20 + sweepCycle * 140;
          const sweepOpacity = 0.72 * Math.sin(sweepCycle * Math.PI);
          idleSweepRef.current.style.top = `${sweepTop.toFixed(2)}%`;
          idleSweepRef.current.style.opacity = Math.max(0, sweepOpacity).toFixed(3);
        } else {
          idleSweepRef.current.style.opacity = '0';
        }
      }
      if (colorRevealRef.current) {
        colorRevealRef.current.style.clipPath = `inset(${topInsetPct.toFixed(2)}% 0% 0% 0%)`;
        colorRevealRef.current.style.opacity = activeProg > 0.004 ? '1' : '0';
      }
      if (scanlineRef.current) {
        scanlineRef.current.style.top = `${topInsetPct.toFixed(2)}%`;
        scanlineRef.current.style.opacity =
          activeProg > 0.008 && activeProg < 0.992 ? '0.96' : '0';
      }

      if (chargeBarFillRef.current) {
        chargeBarFillRef.current.style.transform = `scaleX(${activeProg.toFixed(4)})`;
      }

      if (chargePctTextRef.current) {
        const pctText = `${Math.max(0, Math.min(100, Math.round(activeProg * 100)))}%`;
        if (chargePctTextRef.current.textContent !== pctText) {
          chargePctTextRef.current.textContent = pctText;
        }
      }

      if (bgColorRevealRef.current) {
        bgColorRevealRef.current.style.clipPath = `inset(${topInsetPct.toFixed(2)}% 0% 0% 0%)`;
        bgColorRevealRef.current.style.opacity =
          activeProg > 0.004 ? Math.min(1, 0.45 + activeProg * 0.55).toFixed(3) : '0';
      }

      if (bgHorizonBeamRef.current) {
        bgHorizonBeamRef.current.style.top = `${topInsetPct.toFixed(2)}%`;
        bgHorizonBeamRef.current.style.opacity =
          activeProg > 0.008 && activeProg < 0.992 ? '0.92' : '0';
      }

      const nebScaleA = 1.04 + Math.sin(t * 0.36) * 0.045 + activeProg * 0.06;
      const nebAx = Math.sin(t * 0.24) * 28;
      const nebAy = Math.cos(t * 0.19) * 24;
      if (bgMonoNebulaRef.current) {
        bgMonoNebulaRef.current.style.transform = `translate3d(${nebAx.toFixed(1)}px, ${nebAy.toFixed(1)}px, 0) scale(${nebScaleA.toFixed(4)})`;
        bgMonoNebulaRef.current.style.opacity = (
          0.62 +
          0.22 * (0.5 + 0.5 * Math.sin(t * 0.9))
        ).toFixed(3);
      }
      if (bgColorNebulaARef.current) {
        bgColorNebulaARef.current.style.transform = `translate3d(${nebAx.toFixed(1)}px, ${nebAy.toFixed(1)}px, 0) scale(${nebScaleA.toFixed(4)})`;
      }
      if (bgColorNebulaBRef.current) {
        const nebBx = Math.cos(t * 0.27) * 34;
        const nebBy = Math.sin(t * 0.22) * 26;
        const nebScaleB = 1.05 + Math.cos(t * 0.42) * 0.05 + activeProg * 0.05;
        bgColorNebulaBRef.current.style.transform = `translate3d(${nebBx.toFixed(1)}px, ${nebBy.toFixed(1)}px, 0) scale(${nebScaleB.toFixed(4)})`;
      }

      const bgCvs = bgFxCanvasRef.current;
      if (bgCvs) {
        if (bgCanvasLogicalW <= 1) syncParticleCanvasSize();
        const bCtx = bgCvs.getContext('2d');
        if (bCtx) {
          drawStandbyBackgroundFx(
            bCtx,
            bgCanvasLogicalW,
            bgCanvasLogicalH,
            t,
            activeProg,
            topInsetPct,
          );
        }
      }

      outerAngleDeg = (outerAngleDeg + (9 + activeProg * 52) * dtSec) % 360;
      innerAngleDeg = (innerAngleDeg - (13 + activeProg * 68) * dtSec) % 360;
      const outerScale = 1.03 - activeProg * 0.08;
      const innerScale = 1.02 - activeProg * 0.06;
      const outerTransform = `rotate(${outerAngleDeg.toFixed(2)}) scale(${outerScale.toFixed(4)})`;
      const innerTransform = `rotate(${innerAngleDeg.toFixed(2)}) scale(${innerScale.toFixed(4)})`;

      leftOuterRingRef.current?.setAttribute('transform', outerTransform);
      rightOuterRingRef.current?.setAttribute('transform', outerTransform);
      leftInnerRingRef.current?.setAttribute('transform', innerTransform);
      rightInnerRingRef.current?.setAttribute('transform', innerTransform);

      // 2. Live 60FPS Floating Particle Dust, Plasma Embers & Expanding Pulse Waves (Zero shadowBlur)
      const pCanvas = particleCanvasRef.current;
      if (pCanvas) {
        if (canvasLogicalW <= 1) syncParticleCanvasSize();
        const pCtx = pCanvas.getContext('2d');
        const pw = canvasLogicalW;
        const ph = canvasLogicalH;
        if (pCtx && pw > 0 && ph > 0) {
          pCtx.clearRect(0, 0, pw, ph);
          const frontierNormY = topInsetPct / 100;
          const isCharging = activeProg > 0.01;
          const speedMult = 1 + activeProg * 2.8;

          for (let i = 0; i < HOLOGRAPHIC_EMBER_SEEDS.length; i += 1) {
            const p = HOLOGRAPHIC_EMBER_SEEDS[i];
            const centerAnchorX = p.side === 0 ? 0.305 : 0.695;
            const pyNorm = (((p.yStart - t * p.speedY * speedMult) % 1) + 1) % 1;
            const swayX = Math.sin(t * p.swayFreq + p.phase) * p.swayAmp;
            const pxNorm = centerAnchorX + p.offsetX + swayX;
            const x = pxNorm * pw;
            const y = (0.16 + pyNorm * 0.68) * ph;

            const edgeAlpha = Math.sin(pyNorm * Math.PI);
            const nearFrontier =
              isCharging && Math.abs(0.16 + pyNorm * 0.68 - frontierNormY) <= 0.1;
            const baseAlpha = isCharging
              ? (nearFrontier ? 0.88 : 0.48) * edgeAlpha
              : 0.24 * edgeAlpha;

            if (baseAlpha <= 0.01) continue;
            pCtx.globalAlpha = Math.min(1, baseAlpha);

            if (!isCharging) {
              pCtx.fillStyle = p.isGold ? '#e2e8f0' : '#bae6fd';
              pCtx.beginPath();
              pCtx.arc(x, y, p.radius, 0, Math.PI * 2);
              pCtx.fill();
            } else {
              pCtx.fillStyle = p.isGold ? '#fbbf24' : '#22d3ee';
              const sparkH = 4 + activeProg * 7;
              pCtx.fillRect(x - p.radius * 0.55, y - sparkH * 0.5, p.radius * 1.1, sparkH);
              pCtx.beginPath();
              pCtx.arc(x, y - sparkH * 0.5, p.radius * 0.9, 0, Math.PI * 2);
              pCtx.fill();
            }
          }

          // Expanding lock-on sonar ripples at each countdown tick (3 -> 2 -> 1)
          const activePulses: Array<{ startedAtMs: number; isGold: boolean }> = [];
          const maxRingR = Math.min(pw, ph) * 0.22;
          for (const wave of pulseWaves) {
            const ageMs = nowMs - wave.startedAtMs;
            if (ageMs >= 0 && ageMs < 650) {
              activePulses.push(wave);
              const u = ageMs / 650;
              const radius = maxRingR * (0.28 + u * 0.72);
              pCtx.globalAlpha = (1 - u) * 0.65;
              pCtx.strokeStyle = wave.isGold ? '#fbbf24' : '#22d3ee';
              pCtx.lineWidth = 1.6 * (1 - u * 0.5);
              for (const cxNorm of [0.305, 0.695]) {
                pCtx.beginPath();
                pCtx.arc(cxNorm * pw, 0.51 * ph, radius, 0, Math.PI * 2);
                pCtx.stroke();
              }
            }
          }
          pulseWaves = activePulses;
          pCtx.globalAlpha = 1;
        }
      }

      rafId = window.requestAnimationFrame(drawFluidFrame);
    };

    rafId = window.requestAnimationFrame(drawFluidFrame);

    return () => {
      window.removeEventListener('resize', syncParticleCanvasSize);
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
