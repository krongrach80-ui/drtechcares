import React, { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, Maximize2, X } from 'lucide-react';
import type { ExerciseSideCode } from '@drtechcares/pose-engine';
import type { ExercisePrescriptionOption } from '../hooks/useKioskSocket';
import {
  COACH_3D_RIG_ASSETS,
  COACH_FLUID_RIG_VERSION,
  COACH_FLUID_STAGE_H,
  COACH_FLUID_STAGE_W,
  COACH_FLUID_TARGET_FPS,
  createRehabCoach3DWebGLRenderer,
  type RehabCoach3DWebGLRenderer,
} from '../utils/rehabCoach3DWebGL';

export type CoachPhaseId = 'prepare' | 'move' | 'hold' | 'lower';

export interface CoachTimelineFrame {
  cycleElapsedSec: number;
  phase: CoachPhaseId;
  /** 1-based step highlight matching Zone 4 cards (1=เตรียม, 2=ขยับ, 3=ค้างท่า) */
  activeStepNumber: 1 | 2 | 3;
  /** 0.0 -> 1.0 kinematic interpolation progress from neutral to peak ROM */
  motionProgress: number;
  phaseProgress: number;
  phaseLabelTh: string;
  countdownSec: number;
}

export const COACH_PREPARE_END_SEC = 1.2;
export const COACH_MOVE_END_SEC = 3.0;
export const COACH_HOLD_END_SEC = 5.0;
export const COACH_CYCLE_DURATION_SEC = 6.2;

function easeInOutCubic(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return clamped < 0.5
    ? 4 * clamped * clamped * clamped
    : 1 - Math.pow(-2 * clamped + 2, 3) / 2;
}

export function computeCoachTimelineFrame(
  rawElapsedSec: number,
  displayHoldSec = 1.5,
): CoachTimelineFrame {
  const safeMod =
    ((rawElapsedSec % COACH_CYCLE_DURATION_SEC) + COACH_CYCLE_DURATION_SEC) %
    COACH_CYCLE_DURATION_SEC;
  const safeDisplayHold = Math.max(0.5, Number(displayHoldSec.toFixed(1)));

  if (safeMod < COACH_PREPARE_END_SEC) {
    const p = safeMod / COACH_PREPARE_END_SEC;
    return {
      cycleElapsedSec: safeMod,
      phase: 'prepare',
      activeStepNumber: 1,
      motionProgress: 0,
      phaseProgress: p,
      phaseLabelTh: '1. เตรียมท่า',
      countdownSec: safeDisplayHold,
    };
  }

  if (safeMod < COACH_MOVE_END_SEC) {
    const p = (safeMod - COACH_PREPARE_END_SEC) / (COACH_MOVE_END_SEC - COACH_PREPARE_END_SEC);
    return {
      cycleElapsedSec: safeMod,
      phase: 'move',
      activeStepNumber: 2,
      motionProgress: easeInOutCubic(p),
      phaseProgress: p,
      phaseLabelTh: '2. ขยับขึ้น',
      countdownSec: safeDisplayHold,
    };
  }

  if (safeMod < COACH_HOLD_END_SEC) {
    const p = (safeMod - COACH_MOVE_END_SEC) / (COACH_HOLD_END_SEC - COACH_MOVE_END_SEC);
    const visualCountdown = Number(Math.max(0.1, (1 - p) * safeDisplayHold).toFixed(1));
    return {
      cycleElapsedSec: safeMod,
      phase: 'hold',
      activeStepNumber: 3,
      motionProgress: 1,
      phaseProgress: p,
      phaseLabelTh: '3. ค้างท่า',
      countdownSec: visualCountdown,
    };
  }

  const p = (safeMod - COACH_HOLD_END_SEC) / (COACH_CYCLE_DURATION_SEC - COACH_HOLD_END_SEC);
  return {
    cycleElapsedSec: safeMod,
    phase: 'lower',
    activeStepNumber: 3,
    motionProgress: 1 - easeInOutCubic(p),
    phaseProgress: p,
    phaseLabelTh: '4. เอาลงช้าๆ',
    countdownSec: 0,
  };
}

// Shared native 60-120 FPS singleton RAF hub so Zone 2 PiP, Zone 4 Coach, and Expanded Modal
// stay 100% synchronized at full display refresh rate while never re-rendering the MediaPipe parent.
type CoachClockListener = (cycleElapsedSec: number) => void;
const coachClockListeners = new Set<CoachClockListener>();
let coachRafHandle = 0;
let coachEpochMs = 0;
let lastCoachEmitMs = 0;

export function getLiveSharedCoachElapsedSec(nowMs?: number): number {
  const t =
    typeof nowMs === 'number'
      ? nowMs
      : typeof performance !== 'undefined'
        ? performance.now()
        : 0;
  if (coachEpochMs === 0) {
    coachEpochMs = t;
  }
  const deltaSec = Math.max(0, (t - coachEpochMs) / 1000);
  return deltaSec % COACH_CYCLE_DURATION_SEC;
}

function runSharedCoachClock(nowMs: number) {
  if (coachClockListeners.size === 0) {
    coachRafHandle = 0;
    return;
  }
  if (coachEpochMs === 0) {
    coachEpochMs = nowMs;
  }
  // Smooth 60FPS HUD/SVG clock while the GPU WebGL character runs unthrottled at 60-120FPS
  if (lastCoachEmitMs === 0 || nowMs - lastCoachEmitMs >= 15) {
    lastCoachEmitMs = nowMs;
    const elapsedSec = ((nowMs - coachEpochMs) / 1000) % COACH_CYCLE_DURATION_SEC;
    coachClockListeners.forEach((listener) => listener(elapsedSec));
  }
  coachRafHandle = window.requestAnimationFrame(runSharedCoachClock);
}

export function resetSharedCoachClockEpoch(): void {
  coachEpochMs = typeof performance !== 'undefined' ? performance.now() : 0;
  coachClockListeners.forEach((listener) => listener(0));
}

export function useSyncedCoachClock(enabled = true): number {
  const [elapsedSec, setElapsedSec] = useState<number>(0);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') {
      return;
    }
    const listener: CoachClockListener = (sec) => {
      setElapsedSec(sec);
    };
    coachClockListeners.add(listener);
    if (coachRafHandle === 0) {
      coachRafHandle = window.requestAnimationFrame(runSharedCoachClock);
    }
    return () => {
      coachClockListeners.delete(listener);
      if (coachClockListeners.size === 0 && coachRafHandle !== 0) {
        window.cancelAnimationFrame(coachRafHandle);
        coachRafHandle = 0;
      }
    };
  }, [enabled]);

  return elapsedSec;
}

export type CoachMotionKind =
  | 'shoulder_flexion'
  | 'shoulder_abduction'
  | 'shoulder_rotation'
  | 'cross_body_reach'
  | 'scap_protract'
  | 'elbow_flexion'
  | 'hand_to_head'
  | 'forearm_turn'
  | 'wrist_finger'
  | 'thumb_pinch'
  | 'clasped_arm_raise'
  | 'clasped_forward_push'
  | 'neck_tilt'
  | 'neck_turn'
  | 'shoulder_shrug_roll'
  | 'sit_to_stand'
  | 'knee_lift'
  | 'hip_abduction'
  | 'heel_toe_raise'
  | 'knee_extension'
  | 'trunk_reach';

export function resolveCoachMotionKind(exercise: ExercisePrescriptionOption): CoachMotionKind {
  const combined =
    `${exercise.exercise_id} ${exercise.base_code ?? ''} ${exercise.catalog_exercise_id ?? ''} ${exercise.effective_code ?? ''} ${exercise.expected_plane ?? ''} ${exercise.name_th} ${exercise.name_en} ${exercise.target_joint}`.toLowerCase();

  if (combined.includes('sit_to_stand') || combined.includes('ลุกนั่ง') || combined.includes('squat')) {
    return 'sit_to_stand';
  }
  if (combined.includes('knee_lift') || combined.includes('ยกเข่า') || combined.includes('high knee')) {
    return 'knee_lift';
  }
  if (combined.includes('hip_abd') || combined.includes('กางขา')) {
    return 'hip_abduction';
  }
  if (combined.includes('heel') || combined.includes('tiptoe') || combined.includes('เขย่ง')) {
    return 'heel_toe_raise';
  }
  if (combined.includes('knee_ext') || combined.includes('เหยียดเข่า')) {
    return 'knee_extension';
  }
  if (combined.includes('trunk_reach') || combined.includes('เอื้อมตัว') || combined.includes('เอื้อมลำตัว')) {
    return 'trunk_reach';
  }
  if (combined.includes('neck_turn') || combined.includes('หันคอ')) {
    return 'neck_turn';
  }
  if (combined.includes('neck_tilt') || combined.includes('เอียงคอ') || combined.includes('neck')) {
    return 'neck_tilt';
  }
  if (combined.includes('shrug') || combined.includes('ยักไหล่') || combined.includes('หมุนหัวไหล่')) {
    return 'shoulder_shrug_roll';
  }
  if (combined.includes('thumb_pinch') || combined.includes('จีบนิ้ว') || combined.includes('pinch')) {
    return 'thumb_pinch';
  }
  if (combined.includes('forearm_turn') || combined.includes('คว่ำ') || combined.includes('หงายมือ')) {
    return 'forearm_turn';
  }
  if (combined.includes('wrist_finger') || combined.includes('กระดกข้อมือ') || combined.includes('นิ้วมือ') || combined.includes('wrist')) {
    return 'wrist_finger';
  }
  if (combined.includes('forward_push') || combined.includes('bilateral_push') || combined.includes('ดันแขนตรงไปด้านหน้า')) {
    return 'clasped_forward_push';
  }
  if (combined.includes('arm_raise') || combined.includes('ประสานมือยกแขน') || exercise.expected_plane === 'bilateral') {
    return 'clasped_arm_raise';
  }
  if (combined.includes('hand_to_head') || combined.includes('แตะศีรษะ') || combined.includes('หวีผม')) {
    return 'hand_to_head';
  }
  if (combined.includes('elb_flex') || combined.includes('งอ-เหยียดข้อศอก') || combined.includes('ข้อศอก') || combined.includes('elbow')) {
    return 'elbow_flexion';
  }
  if (combined.includes('scap_protract') || combined.includes('ยื่นมือเอื้อมไปด้านหน้า') || combined.includes('protract')) {
    return 'scap_protract';
  }
  if (combined.includes('cross_body') || combined.includes('เอื้อมแขนไขว้')) {
    return 'cross_body_reach';
  }
  if (combined.includes('sh_rot') || combined.includes('หมุนข้อไหล่') || exercise.expected_plane === 'rotation') {
    return 'shoulder_rotation';
  }
  if (combined.includes('sh_abd') || combined.includes('กางแขน') || exercise.expected_plane === 'abduction') {
    return 'shoulder_abduction';
  }
  return 'shoulder_flexion';
}

export function resolveCoachSide(
  exercise: ExercisePrescriptionOption,
  explicitSide?: ExerciseSideCode,
): ExerciseSideCode {
  if (explicitSide === 'LEFT' || explicitSide === 'RIGHT' || explicitSide === 'BOTH') {
    return explicitSide;
  }
  if (exercise.prescribed_side === 'LEFT' || exercise.prescribed_side === 'RIGHT' || exercise.prescribed_side === 'BOTH') {
    return exercise.prescribed_side;
  }
  if (exercise.target_joint === 'left_shoulder') return 'LEFT';
  if (exercise.target_joint === 'right_shoulder') return 'RIGHT';
  return 'BOTH';
}

interface Pt {
  x: number;
  y: number;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function makeCurvedArrow(from: Pt, to: Pt, bulge = 20): { d: string; tipAngleDeg: number } {
  const mx = (from.x + to.x) / 2;
  const my = (from.y + to.y) / 2;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.max(1, Math.hypot(dx, dy));
  const nx = -dy / len;
  const ny = dx / len;
  const cx = mx + nx * bulge;
  const cy = my + ny * bulge;
  const tipAngleDeg = (Math.atan2(to.y - cy, to.x - cx) * 180) / Math.PI;
  return {
    d: `M ${from.x.toFixed(1)} ${from.y.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${to.x.toFixed(1)} ${to.y.toFixed(1)}`,
    tipAngleDeg,
  };
}

const EMERALD = '#10b981';
const EMERALD_DARK = '#047857';
const EMERALD_LIGHT = '#34d399';
const OTTER_FUR_3D_DARK = '#7b5233';
const OTTER_PAD_ROSE = '#f3a4b8';
const OTTER_PAD_ROSE_HIGHLIGHT = '#ffd9e3';

export const COACH_3D_ASSET_VERSION = COACH_FLUID_RIG_VERSION;
const withCoach3dVersion = (assetPath: string): string => `${assetPath}?v=${COACH_3D_ASSET_VERSION}`;

export const OTTER_COACH_3D_ASSETS = {
  // 60-120 FPS GPU WebGL articulated Pixar 3D rig textures (body, arms, legs)
  ...COACH_3D_RIG_ASSETS,
  // Unified whole-body Pixar 3D studio poses (SSR & non-WebGL fallback + keyframe references)
  neutralSide: withCoach3dVersion('/mascot/coach3d/poses/neutral_side.webp'),
  shFlex90: withCoach3dVersion('/mascot/coach3d/poses/sh_flex_90.webp'),
  shFlex180: withCoach3dVersion('/mascot/coach3d/poses/sh_flex_180.webp'),
  neutralFront: withCoach3dVersion('/mascot/coach3d/poses/neutral_front.webp'),
  shAbdRight: withCoach3dVersion('/mascot/coach3d/poses/sh_abd_right.webp'),
  shAbdLeft: withCoach3dVersion('/mascot/coach3d/poses/sh_abd_left.webp'),
  shAbdBoth: withCoach3dVersion('/mascot/coach3d/poses/sh_abd_both.webp'),
  elbowBoth: withCoach3dVersion('/mascot/coach3d/poses/elbow_both.webp'),
  elbowRight: withCoach3dVersion('/mascot/coach3d/poses/elbow_right.webp'),
  elbowLeft: withCoach3dVersion('/mascot/coach3d/poses/elbow_left.webp'),
  handHeadRight: withCoach3dVersion('/mascot/coach3d/poses/hand_head_right.webp'),
  handHeadLeft: withCoach3dVersion('/mascot/coach3d/poses/hand_head_left.webp'),
  handHeadBoth: withCoach3dVersion('/mascot/coach3d/poses/hand_head_both.webp'),
  claspedRaise: withCoach3dVersion('/mascot/coach3d/poses/clasped_raise.webp'),
  neckTiltRight: withCoach3dVersion('/mascot/coach3d/poses/neck_tilt_right.webp'),
  neckTiltLeft: withCoach3dVersion('/mascot/coach3d/poses/neck_tilt_left.webp'),
  neckTurnRight: withCoach3dVersion('/mascot/coach3d/poses/neck_turn_right.webp'),
  neckTurnLeft: withCoach3dVersion('/mascot/coach3d/poses/neck_turn_left.webp'),
  shrugPeak: withCoach3dVersion('/mascot/coach3d/poses/shrug_peak.webp'),
  heelRaise: withCoach3dVersion('/mascot/coach3d/poses/heel_raise.webp'),
  kneeLiftLeft: withCoach3dVersion('/mascot/coach3d/poses/knee_lift_left.webp'),
  kneeLiftRight: withCoach3dVersion('/mascot/coach3d/poses/knee_lift_right.webp'),
  hipAbdLeft: withCoach3dVersion('/mascot/coach3d/poses/hip_abd_left.webp'),
  hipAbdRight: withCoach3dVersion('/mascot/coach3d/poses/hip_abd_right.webp'),
  sitSeated: withCoach3dVersion('/mascot/coach3d/poses/sit_seated.webp'),
  sitKneeExt: withCoach3dVersion('/mascot/coach3d/poses/sit_knee_ext.webp'),
  sitTrunkReach: withCoach3dVersion('/mascot/coach3d/poses/sit_trunk_reach.webp'),
  // Zoomed 3D hand-detail studio assets (for wrist_finger, forearm_turn, thumb_pinch)
  headFront: withCoach3dVersion('/mascot/coach3d/otter-coach-head-front.png'),
  sleeveForearm: withCoach3dVersion('/mascot/coach3d/otter-coach-sleeve-forearm.png'),
  pawFront: withCoach3dVersion('/mascot/coach3d/otter-coach-paw-front.png'),
  pawBack: withCoach3dVersion('/mascot/coach3d/otter-coach-paw-back.png'),
  finger3d: withCoach3dVersion('/mascot/coach3d/otter-coach-finger-3d.png'),
} as const;

function smoothstep01(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

function MascotOtterHeadFront({
  cx,
  cy,
  scale = 1,
}: {
  cx: number;
  cy: number;
  scale?: number;
}) {
  const w = 68 * scale;
  const h = 56 * scale;
  return (
    <g transform={`translate(${cx.toFixed(1)}, ${cy.toFixed(1)})`}>
      <image
        href={OTTER_COACH_3D_ASSETS.headFront}
        x={(-w / 2).toFixed(1)}
        y={(-h / 2).toFixed(1)}
        width={w.toFixed(1)}
        height={h.toFixed(1)}
        preserveAspectRatio="xMidYMid meet"
        filter="url(#coachSoftDrop)"
      />
    </g>
  );
}

function TexturedLimbSegment({
  from,
  to,
  href,
  thickness,
  padStart = 0.22,
  padEnd = 0.2,
}: {
  from: Pt;
  to: Pt;
  href: string;
  thickness: number;
  padStart?: number;
  padEnd?: number;
}) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.max(4, Math.hypot(dx, dy));
  const rotDeg = (Math.atan2(dy, dx) * 180) / Math.PI - 90;
  const imgH = len * (1 + padStart + padEnd);
  return (
    <g transform={`translate(${from.x.toFixed(1)}, ${from.y.toFixed(1)}) rotate(${rotDeg.toFixed(1)})`}>
      <image
        href={href}
        x={(-thickness / 2).toFixed(1)}
        y={(-padStart * len).toFixed(1)}
        width={thickness.toFixed(1)}
        height={imgH.toFixed(1)}
        preserveAspectRatio="none"
      />
    </g>
  );
}

function ZoomedHandLimb({
  p1,
  p2,
  p3,
  width = 14,
  kind = 'forearm',
}: {
  p1: Pt;
  p2: Pt;
  p3?: Pt;
  width?: number;
  kind?: 'forearm' | 'finger';
}) {
  if (kind === 'finger') {
    const fingerW = Math.max(10, width * 1.25);
    return (
      <g filter="url(#coachActiveGlow)">
        <TexturedLimbSegment
          from={p1}
          to={p2}
          href={OTTER_COACH_3D_ASSETS.finger3d}
          thickness={fingerW}
          padStart={0.2}
          padEnd={0.24}
        />
        {p3 && (
          <TexturedLimbSegment
            from={p2}
            to={p3}
            href={OTTER_COACH_3D_ASSETS.finger3d}
            thickness={fingerW * 0.94}
            padStart={0.2}
            padEnd={0.22}
          />
        )}
      </g>
    );
  }
  const forearmW = Math.max(18, width * 1.44);
  return (
    <g filter="url(#coachActiveGlow)">
      <TexturedLimbSegment
        from={p1}
        to={p2}
        href={OTTER_COACH_3D_ASSETS.sleeveForearm}
        thickness={forearmW}
        padStart={0.18}
        padEnd={0.1}
      />
    </g>
  );
}

interface WholeBodyPoseSequenceSpec {
  frames: string[];
  mirrorX?: boolean;
  showChair?: boolean;
  highlightPt: Pt;
  arrowFrom?: Pt;
  arrowTo?: Pt;
  arrowBulge?: number;
  starPt?: Pt;
  /** Subtle live breathing/body elevation on 60FPS progress (px) */
  liveLiftPx?: number;
  /** Keep badge cleanly off to the side of the head/body */
  badgeAnchor?: Pt;
}

function WholeBody3DPoseStage({
  spec,
  progress,
  elapsedSec,
  isMoving,
  isHoldOrLower,
  frame,
  targetHoldSec,
  compact,
  holdBounds,
  webglActive,
  renderLayer = 'all',
}: {
  spec: WholeBodyPoseSequenceSpec;
  progress: number;
  elapsedSec: number;
  isMoving: boolean;
  isHoldOrLower: boolean;
  frame: CoachTimelineFrame;
  targetHoldSec: number;
  compact?: boolean;
  holdBounds: { minX: number; maxX: number; minY: number };
  webglActive?: boolean;
  renderLayer?: 'all' | 'underlay' | 'overlay';
}) {
  const clampedP = Math.max(0, Math.min(1, progress));
  const segCount = Math.max(1, spec.frames.length - 1);
  const scaled = clampedP * segCount;
  const idx0 = Math.min(segCount - 1, Math.floor(scaled));
  const idx1 = Math.min(spec.frames.length - 1, idx0 + 1);
  const rawT = scaled - idx0;
  // Crisp zero-ghost crossfade fallback when WebGL is inactive or during SSR
  const blendT = idx0 === idx1 ? 0 : smoothstep01((rawT - 0.12) / 0.76);
  const showBase = idx0 === idx1 || blendT < 0.995;
  const baseOpacity = idx0 === idx1 ? 1 : blendT <= 0.45 ? 1 : Math.max(0, 1 - (blendT - 0.45) / 0.55);

  // Subtle organic studio breathing + natural posture lift for SVG fallback
  const breatheScaleY = 1 + Math.sin(elapsedSec * 2.4) * 0.006;
  const liftY = -(spec.liveLiftPx ?? 0) * clampedP;

  const mirrorTransform = spec.mirrorX ? 'translate(220, 0) scale(-1, 1)' : undefined;
  const mirrorPt = (pt: Pt): Pt => (spec.mirrorX ? { x: 220 - pt.x, y: pt.y } : pt);
  const hlPt = mirrorPt(spec.highlightPt);
  const badgePt = spec.badgeAnchor ? mirrorPt(spec.badgeAnchor) : undefined;
  const aFrom = spec.arrowFrom ? mirrorPt(spec.arrowFrom) : undefined;
  const aTo = spec.arrowTo ? mirrorPt(spec.arrowTo) : undefined;
  const aBulge = spec.mirrorX ? -(spec.arrowBulge ?? -22) : (spec.arrowBulge ?? -22);
  const starP = spec.starPt ? mirrorPt(spec.starPt) : undefined;

  const drawUnderlay = renderLayer === 'all' || renderLayer === 'underlay';
  const drawOverlay = renderLayer === 'all' || renderLayer === 'overlay';

  return (
    <g data-testid={drawUnderlay ? 'mascot-coach-character' : undefined}>
      {drawUnderlay && (
        <>
          {/* Studio radial floor shadow */}
          <ellipse cx={110} cy={227} rx={58} ry={8} fill="url(#coachFloorGrad)" />

          {/* Sleek 3D Brushed Clinical Chair (behind seated 3D Doctor Otter) */}
          {spec.showChair && (
            <g transform={mirrorTransform} filter="url(#coachSoftDrop)">
              <path
                d="M 58 112 L 64 176 L 122 176 L 122 225 M 64 176 L 64 225"
                fill="none"
                stroke="url(#coachChairFrameGrad)"
                strokeWidth={6}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <rect x={64} y={170} width={60} height={9} rx={4.5} fill="#cbd5e1" stroke="#64748b" strokeWidth={1.4} />
            </g>
          )}

          {/* Static SSR / pre-WebGL fallback Pixar 3D Otter (hides instantly once 60-120FPS GPU WebGL is live) */}
          <g
            style={{ opacity: webglActive ? 0 : 1 }}
            transform={`translate(110, 226) scale(1, ${breatheScaleY.toFixed(4)}) translate(-110, ${(liftY - 226).toFixed(2)})`}
          >
            <g transform={mirrorTransform} filter="url(#coachSoftDrop)">
              {showBase && (
                <image
                  href={spec.frames[idx0]}
                  x="16"
                  y="-4"
                  width="188"
                  height="250"
                  preserveAspectRatio="xMidYMid meet"
                  opacity={baseOpacity.toFixed(3)}
                />
              )}
              {idx1 !== idx0 && blendT > 0.005 && (
                <image
                  href={spec.frames[idx1]}
                  x="16"
                  y="-4"
                  width="188"
                  height="250"
                  preserveAspectRatio="xMidYMid meet"
                  opacity={blendT.toFixed(3)}
                />
              )}
            </g>
          </g>
        </>
      )}

      {drawOverlay && (
        <>
          {/* Optional Gold Target Star for forward-reach exercises */}
          {starP && <TargetStarBadge x={starP.x} y={starP.y} />}

          {/* Clean Curved Motion Direction Arrow during active movement phase */}
          {isMoving && aFrom && aTo && <DirectionalArrow from={aFrom} to={aTo} bulge={aBulge} />}

          {/* Clean Emerald Pulse Ring & Non-Overlapping Hold Countdown / +1 Rep Badge */}
          {isHoldOrLower && (
            <HoldPulseTarget
              pt={hlPt}
              badgeOverride={badgePt}
              phase={frame.phase}
              countdownSec={frame.countdownSec}
              targetHoldSec={targetHoldSec}
              phaseProgress={frame.phaseProgress}
              compact={compact}
              bounds={holdBounds}
            />
          )}
        </>
      )}
    </g>
  );
}

function HoldPulseTarget({
  pt,
  badgeOverride,
  phase,
  countdownSec,
  targetHoldSec,
  phaseProgress,
  compact,
  bounds = { minX: 58, maxX: 162, minY: 18 },
}: {
  pt: Pt;
  badgeOverride?: Pt;
  phase: CoachPhaseId;
  countdownSec: number;
  targetHoldSec: number;
  phaseProgress: number;
  compact?: boolean;
  bounds?: { minX: number; maxX: number; minY: number };
}) {
  if (phase === 'hold') {
    const ringRadius = 15 + Math.sin(phaseProgress * Math.PI * 4) * 2.5;
    const rawX = badgeOverride ? badgeOverride.x : pt.x;
    const rawY = badgeOverride ? badgeOverride.y : pt.y - 22;
    const safeX = Math.min(bounds.maxX, Math.max(bounds.minX, rawX));
    const safeY = Math.max(bounds.minY, rawY);
    return (
      <g>
        <circle
          cx={pt.x}
          cy={pt.y}
          r={ringRadius}
          fill="none"
          stroke={EMERALD}
          strokeWidth={2.2}
          strokeOpacity={0.62}
        />
        <g transform={`translate(${safeX}, ${safeY})`}>
          <rect x={-40} y={-9} width={80} height={18} rx={9} fill={EMERALD_DARK} fillOpacity={0.94} />
          <text
            x={0}
            y={3}
            textAnchor="middle"
            fill="#ffffff"
            fontSize={compact ? 8.8 : 9.4}
            fontWeight={800}
          >
            ค้าง {targetHoldSec}วิ ({countdownSec}s)
          </text>
        </g>
      </g>
    );
  }
  if (phase === 'lower') {
    const lx = Math.min(bounds.maxX, Math.max(bounds.minX, badgeOverride ? badgeOverride.x : pt.x));
    const ly = Math.max(bounds.minY, badgeOverride ? badgeOverride.y : pt.y - 16);
    return (
      <g transform={`translate(${lx}, ${ly})`}>
        <rect x={-32} y={-10} width={64} height={20} rx={10} fill="#0284c7" />
        <text x={0} y={3.5} textAnchor="middle" fill="#ffffff" fontSize={10.5} fontWeight={900}>
          +1 ครั้ง!
        </text>
      </g>
    );
  }
  return null;
}

function TargetStarBadge({ x, y }: { x: number; y: number }) {
  return (
    <polygon
      points="0,-8 2.4,-2.6 8,-2.4 3.6,1.2 5.2,6.8 0,3.6 -5.2,6.8 -3.6,1.2 -8,-2.4 -2.4,-2.6"
      fill="#f59e0b"
      stroke="#b45309"
      strokeWidth={1.2}
      transform={`translate(${x.toFixed(1)}, ${y.toFixed(1)})`}
    />
  );
}

function DirectionalArrow({ from, to, bulge = -20 }: { from: Pt; to: Pt; bulge?: number }) {
  if (Math.hypot(to.x - from.x, to.y - from.y) < 10) return null;
  const { d, tipAngleDeg } = makeCurvedArrow(from, to, bulge);
  return (
    <g>
      <path d={d} fill="none" stroke="#0284c7" strokeWidth={3} strokeDasharray="5 3" strokeLinecap="round" />
      <polygon
        points="-5,-4 5,0 -5,4"
        fill="#0284c7"
        transform={`translate(${to.x}, ${to.y}) rotate(${tipAngleDeg})`}
      />
    </g>
  );
}

function resolveWholeBodyPoseSpec(
  kind: CoachMotionKind,
  resolvedSide: ExerciseSideCode,
  viewMode: 'auto' | 'side' | 'front',
): WholeBodyPoseSequenceSpec {
  const A = OTTER_COACH_3D_ASSETS;
  const isLeft = resolvedSide === 'LEFT';
  const isBoth = resolvedSide === 'BOTH';

  if (kind === 'shoulder_flexion') {
    if (isBoth) {
      return {
        frames: [A.neutralFront, A.shAbdBoth],
        highlightPt: { x: 168, y: 54 },
        badgeAnchor: { x: 162, y: 30 },
        arrowFrom: { x: 168, y: 152 },
        arrowTo: { x: 170, y: 58 },
        arrowBulge: 18,
        liveLiftPx: 3,
      };
    }
    if (viewMode === 'front') {
      return {
        frames: [A.neutralFront, isLeft ? A.shAbdLeft : A.shAbdRight],
        highlightPt: isLeft ? { x: 52, y: 56 } : { x: 168, y: 56 },
        badgeAnchor: isLeft ? { x: 64, y: 28 } : { x: 156, y: 28 },
        arrowFrom: isLeft ? { x: 56, y: 152 } : { x: 164, y: 152 },
        arrowTo: isLeft ? { x: 52, y: 60 } : { x: 168, y: 60 },
        arrowBulge: isLeft ? -18 : 18,
        liveLiftPx: 2.5,
      };
    }
    // Default 3/4 view: 3-stage Pixar sequence (0 deg -> 90 deg -> 180 deg overhead!)
    return {
      frames: [A.neutralSide, A.shFlex90, A.shFlex180],
      mirrorX: isLeft,
      highlightPt: { x: 66, y: 26 },
      badgeAnchor: { x: 162, y: 20 },
      arrowFrom: { x: 68, y: 148 },
      arrowTo: { x: 66, y: 34 },
      arrowBulge: -22,
      liveLiftPx: 2.5,
    };
  }

  if (kind === 'scap_protract' || kind === 'clasped_forward_push' || kind === 'cross_body_reach') {
    if (kind === 'cross_body_reach' && isBoth) {
      return {
        frames: [A.neutralFront, A.elbowBoth],
        highlightPt: { x: 162, y: 84 },
        badgeAnchor: { x: 158, y: 112 },
        arrowFrom: { x: 166, y: 146 },
        arrowTo: { x: 162, y: 88 },
        arrowBulge: 14,
      };
    }
    return {
      frames: [A.neutralSide, A.shFlex90],
      mirrorX: isLeft,
      highlightPt: { x: 150, y: 82 },
      badgeAnchor: { x: 156, y: 112 },
      arrowFrom: { x: 84, y: 138 },
      arrowTo: { x: 150, y: 82 },
      arrowBulge: 18,
      starPt: kind === 'cross_body_reach' ? undefined : { x: 170, y: 82 },
    };
  }

  if (kind === 'shoulder_abduction') {
    if (isBoth) {
      return {
        frames: [A.neutralFront, A.shAbdBoth],
        highlightPt: { x: 168, y: 56 },
        badgeAnchor: { x: 158, y: 28 },
        arrowFrom: { x: 168, y: 152 },
        arrowTo: { x: 168, y: 60 },
        arrowBulge: 18,
        liveLiftPx: 2.5,
      };
    }
    return {
      frames: [A.neutralFront, isLeft ? A.shAbdLeft : A.shAbdRight],
      highlightPt: isLeft ? { x: 52, y: 56 } : { x: 168, y: 56 },
      badgeAnchor: isLeft ? { x: 64, y: 28 } : { x: 156, y: 28 },
      arrowFrom: isLeft ? { x: 56, y: 152 } : { x: 164, y: 152 },
      arrowTo: isLeft ? { x: 52, y: 60 } : { x: 168, y: 60 },
      arrowBulge: isLeft ? -18 : 18,
      liveLiftPx: 2,
    };
  }

  if (kind === 'elbow_flexion' || kind === 'shoulder_rotation') {
    const peak = isBoth ? A.elbowBoth : isLeft ? A.elbowLeft : A.elbowRight;
    const pt = isLeft ? { x: 56, y: 84 } : { x: 164, y: 84 };
    return {
      frames: [A.neutralFront, peak],
      highlightPt: pt,
      badgeAnchor: isLeft ? { x: 64, y: 112 } : { x: 156, y: 112 },
      arrowFrom: isLeft ? { x: 56, y: 150 } : { x: 164, y: 150 },
      arrowTo: pt,
      arrowBulge: isLeft ? -16 : 16,
    };
  }

  if (kind === 'hand_to_head') {
    const peak = isBoth ? A.handHeadBoth : isLeft ? A.handHeadLeft : A.handHeadRight;
    const pt = isLeft ? { x: 74, y: 36 } : { x: 146, y: 36 };
    return {
      frames: [A.neutralFront, peak],
      highlightPt: pt,
      badgeAnchor: isLeft ? { x: 64, y: 18 } : { x: 156, y: 18 },
      arrowFrom: isLeft ? { x: 54, y: 146 } : { x: 166, y: 146 },
      arrowTo: pt,
      arrowBulge: isLeft ? -22 : 22,
    };
  }

  if (kind === 'clasped_arm_raise') {
    return {
      frames: [A.neutralFront, A.claspedRaise],
      highlightPt: { x: 110, y: 18 },
      badgeAnchor: { x: 158, y: 30 },
      arrowFrom: { x: 110, y: 138 },
      arrowTo: { x: 110, y: 24 },
      arrowBulge: -24,
      liveLiftPx: 3,
    };
  }

  if (kind === 'neck_tilt') {
    return {
      frames: isBoth
        ? [A.neckTiltLeft, A.neutralFront, A.neckTiltRight]
        : [A.neutralFront, isLeft ? A.neckTiltLeft : A.neckTiltRight],
      highlightPt: { x: 110, y: 42 },
      badgeAnchor: { x: 158, y: 30 },
    };
  }

  if (kind === 'neck_turn') {
    return {
      frames: isBoth
        ? [A.neckTurnLeft, A.neutralFront, A.neckTurnRight]
        : [A.neutralFront, isLeft ? A.neckTurnLeft : A.neckTurnRight],
      highlightPt: { x: 110, y: 46 },
      badgeAnchor: { x: 158, y: 30 },
    };
  }

  if (kind === 'shoulder_shrug_roll') {
    return {
      frames: [A.neutralFront, A.shrugPeak],
      highlightPt: { x: 148, y: 84 },
      badgeAnchor: { x: 158, y: 110 },
      arrowFrom: { x: 156, y: 108 },
      arrowTo: { x: 156, y: 74 },
      arrowBulge: 10,
      liveLiftPx: 3,
    };
  }

  if (kind === 'heel_toe_raise') {
    return {
      frames: [A.neutralFront, A.heelRaise],
      highlightPt: { x: 110, y: 214 },
      badgeAnchor: { x: 110, y: 196 },
      arrowFrom: { x: 164, y: 204 },
      arrowTo: { x: 164, y: 158 },
      arrowBulge: 12,
      liveLiftPx: 8,
    };
  }

  if (kind === 'knee_lift') {
    return {
      frames: isBoth
        ? [A.kneeLiftLeft, A.neutralFront, A.kneeLiftRight]
        : [A.neutralFront, isLeft ? A.kneeLiftLeft : A.kneeLiftRight],
      highlightPt: isLeft ? { x: 92, y: 194 } : { x: 128, y: 194 },
      badgeAnchor: isLeft ? { x: 74, y: 166 } : { x: 146, y: 166 },
      arrowFrom: isLeft ? { x: 82, y: 216 } : { x: 138, y: 216 },
      arrowTo: isLeft ? { x: 82, y: 176 } : { x: 138, y: 176 },
      arrowBulge: isLeft ? -14 : 14,
    };
  }

  if (kind === 'hip_abduction') {
    return {
      frames: isBoth
        ? [A.hipAbdLeft, A.neutralFront, A.hipAbdRight]
        : [A.neutralFront, isLeft ? A.hipAbdLeft : A.hipAbdRight],
      highlightPt: isLeft ? { x: 74, y: 214 } : { x: 146, y: 214 },
      badgeAnchor: isLeft ? { x: 74, y: 186 } : { x: 148, y: 186 },
      arrowFrom: isLeft ? { x: 94, y: 216 } : { x: 126, y: 216 },
      arrowTo: isLeft ? { x: 64, y: 210 } : { x: 156, y: 210 },
      arrowBulge: isLeft ? 12 : -12,
    };
  }

  if (kind === 'sit_to_stand') {
    return {
      frames: [A.sitSeated, A.neutralSide],
      showChair: true,
      highlightPt: { x: 112, y: 66 },
      badgeAnchor: { x: 156, y: 36 },
      arrowFrom: { x: 146, y: 158 },
      arrowTo: { x: 146, y: 78 },
      arrowBulge: 14,
      liveLiftPx: 4,
    };
  }

  if (kind === 'knee_extension') {
    return {
      frames: [A.sitSeated, A.sitKneeExt],
      showChair: true,
      highlightPt: { x: 144, y: 204 },
      badgeAnchor: { x: 152, y: 178 },
      arrowFrom: { x: 126, y: 222 },
      arrowTo: { x: 158, y: 196 },
      arrowBulge: 14,
    };
  }

  // trunk_reach
  return {
    frames: [A.sitSeated, A.sitTrunkReach],
    showChair: true,
    highlightPt: { x: 150, y: 98 },
    badgeAnchor: { x: 154, y: 126 },
    arrowFrom: { x: 108, y: 118 },
    arrowTo: { x: 154, y: 96 },
    arrowBulge: -14,
    starPt: { x: 170, y: 96 },
  };
}

export function resolveElderlyLimbCueTh(
  exercise: ExercisePrescriptionOption,
  targetSide: ExerciseSideCode,
): {
  headlineTh: string;
  shortSideTh: string;
  direction: 'left' | 'right' | 'both';
} {
  const kind = resolveCoachMotionKind(exercise);
  const isLeg =
    kind === 'knee_lift' ||
    kind === 'hip_abduction' ||
    kind === 'knee_extension' ||
    kind === 'heel_toe_raise' ||
    kind === 'sit_to_stand';
  const isNeck = kind === 'neck_tilt' || kind === 'neck_turn';

  if (targetSide === 'BOTH') {
    return {
      headlineTh: isNeck ? 'ทำซ้าย - ขวา' : isLeg ? 'ทำทั้ง 2 ข้าง' : 'ทำทั้ง 2 แขน',
      shortSideTh: 'ทั้ง 2 ข้าง',
      direction: 'both',
    };
  }
  if (targetSide === 'LEFT') {
    return {
      headlineTh: isNeck ? 'ทำข้างซ้าย' : isLeg ? 'ทำขาซ้าย' : 'ทำแขนซ้าย',
      shortSideTh: 'แขนซ้าย',
      direction: 'left',
    };
  }
  return {
    headlineTh: isNeck ? 'ทำข้างขวา' : isLeg ? 'ทำขาขวา' : 'ทำแขนขวา',
    shortSideTh: 'แขนขวา',
    direction: 'right',
  };
}

export function formatConciseExerciseNameTh(rawNameTh: string): string {
  const cleaned = rawNameTh
    .replace(/^\[[^\]]+\]\s*/g, '')
    .replace(/\s*—\s*ข้าง.*$/g, '')
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || rawNameTh;
}

export interface AnimatedRehabCoachModelProps {
  exercise: ExercisePrescriptionOption;
  targetSide?: ExerciseSideCode;
  /** Optional explicit cycle time; if omitted, subscribes to 60FPS shared clock cleanly */
  cycleElapsedSec?: number;
  /** Optional explicit 0..1 kinematic progress override (for interactive slider / pose inspector) */
  manualProgress?: number;
  /** Optional camera angle override ('auto' keeps exercise default; 'side' / 'front' toggles orientation) */
  viewMode?: 'auto' | 'side' | 'front';
  /** When true, omits embedded SVG background rect & tiny top pills so outer modal renders crisp chrome */
  hideEmbeddedChrome?: boolean;
  compact?: boolean;
  className?: string;
}

function AnimatedRehabCoachModelInner({
  exercise,
  targetSide,
  cycleElapsedSec,
  manualProgress,
  viewMode = 'auto',
  hideEmbeddedChrome = false,
  compact = false,
  className = 'w-full h-full',
}: AnimatedRehabCoachModelProps) {
  const isManual = typeof manualProgress === 'number' && Number.isFinite(manualProgress);
  const isExplicitClock = typeof cycleElapsedSec === 'number' && Number.isFinite(cycleElapsedSec);
  const internalElapsed = useSyncedCoachClock(!isManual && !isExplicitClock);
  const effectiveElapsed = isExplicitClock ? cycleElapsedSec : internalElapsed;
  const targetHoldSec = Math.max(0.5, Number((exercise.hold_sec || 1.5).toFixed(1)));
  const targetRom = Math.max(20, Math.round(exercise.target_rom_deg || 110));
  const baseFrame = computeCoachTimelineFrame(effectiveElapsed, targetHoldSec);
  const clampedManual = isManual ? Math.max(0, Math.min(1, manualProgress)) : baseFrame.motionProgress;
  const frame: CoachTimelineFrame = isManual
    ? {
        ...baseFrame,
        motionProgress: clampedManual,
        phase:
          clampedManual <= 0.04
            ? 'prepare'
            : clampedManual >= 0.65
              ? 'hold'
              : 'move',
        phaseLabelTh:
          clampedManual <= 0.04
            ? '1. เตรียมท่า'
            : clampedManual >= 0.65
              ? '3. ค้างท่า'
              : '2. ขยับขึ้น',
      }
    : baseFrame;
  const kind = resolveCoachMotionKind(exercise);
  const resolvedSide = resolveCoachSide(exercise, targetSide);

  const currentDeg = Math.round(targetRom * frame.motionProgress);
  const isMoving = !hideEmbeddedChrome && frame.phase === 'move';
  const isHoldOrLower = !hideEmbeddedChrome && (frame.phase === 'hold' || frame.phase === 'lower');
  const sideLabel =
    resolvedSide === 'BOTH' ? 'ทั้ง 2 ข้าง' : resolvedSide === 'LEFT' ? 'ซ้าย (L)' : 'ขวา (R)';

  const isHandZoomKind =
    kind === 'wrist_finger' || kind === 'thumb_pinch' || kind === 'forearm_turn';

  // Native 60-120 FPS GPU WebGL articulated Pixar 3D character renderer (zero React re-renders per frame!)
  const webglCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [webglActive, setWebglActive] = useState(false);
  const liveRenderParamsRef = useRef({
    kind,
    resolvedSide,
    viewMode,
    isManual,
    clampedManual,
    isExplicitClock,
    explicitElapsed: effectiveElapsed,
    targetHoldSec,
  });
  liveRenderParamsRef.current = {
    kind,
    resolvedSide,
    viewMode,
    isManual,
    clampedManual,
    isExplicitClock,
    explicitElapsed: effectiveElapsed,
    targetHoldSec,
  };

  useEffect(() => {
    if (isHandZoomKind || typeof window === 'undefined') {
      setWebglActive(false);
      return;
    }
    const canvas = webglCanvasRef.current;
    if (!canvas) return;

    let renderer: RehabCoach3DWebGLRenderer | null = null;
    let rafId = 0;
    let alive = true;
    let paintedOnce = false;

    renderer = createRehabCoach3DWebGLRenderer(canvas, {
      onContextLost: () => {
        if (alive) setWebglActive(false);
      },
    });
    if (!renderer) {
      setWebglActive(false);
      return;
    }

    let resizeObs: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObs = new ResizeObserver(() => {
        renderer?.resize();
      });
      resizeObs.observe(canvas);
    }

    const tick = (nowMs: number) => {
      if (!alive || !renderer) return;
      const p = liveRenderParamsRef.current;
      const liveElapsedSec = p.isExplicitClock
        ? p.explicitElapsed
        : getLiveSharedCoachElapsedSec(nowMs);
      const motionProgress = p.isManual
        ? p.clampedManual
        : computeCoachTimelineFrame(liveElapsedSec, p.targetHoldSec).motionProgress;
      const livingTimeSec = p.isExplicitClock
        ? p.explicitElapsed
        : nowMs / 1000;
      const ok = renderer.render(
        p.kind,
        p.resolvedSide,
        p.viewMode,
        motionProgress,
        livingTimeSec,
      );
      if (ok && !paintedOnce) {
        paintedOnce = true;
        setWebglActive(true);
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      alive = false;
      if (rafId) window.cancelAnimationFrame(rafId);
      resizeObs?.disconnect();
      renderer?.dispose();
    };
  }, [isHandZoomKind]);

  // Tight heroic studio framing so our unified Pixar 3D Doctor Otter fills the stage cleanly with wing headroom!
  const stageFrame = isHandZoomKind
    ? {
        x: 20,
        y: 16,
        w: 208,
        h: 178,
        leftPillX: 60,
        rightPillX: 186,
        pillY: 28,
        holdBounds: { minX: 68, maxX: 184, minY: 44 },
      }
    : {
        x: 16,
        y: -18,
        w: 188,
        h: 256,
        leftPillX: 56,
        rightPillX: 164,
        pillY: -7,
        holdBounds: { minX: 60, maxX: 162, minY: 16 },
      };

  const renderHandZoomScene = () => {
    // 1. ZOOMED 3D HAND / WRIST / FOREARM SCENES (#8, #9, #10)
    const cx = 130;
    const wrist = { x: cx - 14, y: 124 };
    const forearmStart = { x: 46, y: 152 };

    if (kind === 'forearm_turn') {
      const turnCos = Math.cos(frame.motionProgress * Math.PI);
      const flipScaleY = Math.max(0.18, Math.abs(turnCos));
      const isPalmUp = frame.motionProgress > 0.5;
      const palmLabel = isPalmUp ? 'หงายมือ (Up)' : 'คว่ำมือ (Down)';
      return (
        <g data-testid="mascot-coach-character">
          <MascotOtterHeadFront cx={62} cy={70} scale={0.8} />
          <ZoomedHandLimb p1={forearmStart} p2={wrist} width={16} kind="forearm" />
          <g transform={`translate(${wrist.x + 29}, ${wrist.y - 5}) scale(1, ${flipScaleY.toFixed(3)})`}>
            <ellipse cx={6} cy={0} rx={36} ry={26} fill={EMERALD_LIGHT} fillOpacity={0.22} stroke={EMERALD} strokeWidth={1.8} strokeOpacity={0.7} />
            <g transform="rotate(84)">
              <image
                href={isPalmUp ? OTTER_COACH_3D_ASSETS.pawFront : OTTER_COACH_3D_ASSETS.pawBack}
                x={-34}
                y={-40}
                width={68}
                height={76}
                preserveAspectRatio="xMidYMid meet"
                filter="url(#coachSoftDrop)"
              />
            </g>
          </g>
          <path
            d="M 158 68 A 30 30 0 0 1 198 110"
            fill="none"
            stroke="#0284c7"
            strokeWidth={3.5}
            strokeDasharray="5 3"
            strokeLinecap="round"
          />
          <polygon points="-5,-4 5,0 -5,4" fill="#0284c7" transform="translate(198, 110) rotate(82)" />
          <text x={124} y={182} textAnchor="middle" fill="#0f172a" fontSize={11.5} fontWeight={800}>
            {palmLabel} • {sideLabel}
          </text>
          {isHoldOrLower && (
            <HoldPulseTarget
              pt={{ x: wrist.x + 36, y: wrist.y - 16 }}
              badgeOverride={{ x: 158, y: 66 }}
              phase={frame.phase}
              countdownSec={frame.countdownSec}
              targetHoldSec={targetHoldSec}
              phaseProgress={frame.phaseProgress}
              compact={compact}
              bounds={stageFrame.holdBounds}
            />
          )}
        </g>
      );
    }

    if (kind === 'thumb_pinch') {
      const openGap = lerp(34, 4, frame.motionProgress);
      const fingerBase = { x: wrist.x + 28, y: wrist.y - 8 };
      const indexTip = { x: wrist.x + 68, y: wrist.y - 8 - openGap * 0.55 };
      const thumbTip = { x: wrist.x + 66, y: wrist.y - 4 + openGap * 0.55 };
      return (
        <g data-testid="mascot-coach-character">
          <MascotOtterHeadFront cx={60} cy={70} scale={0.78} />
          <ZoomedHandLimb p1={forearmStart} p2={wrist} width={15} kind="forearm" />
          <circle cx={fingerBase.x - 4} cy={fingerBase.y + 4} r={22} fill={EMERALD_LIGHT} fillOpacity={0.22} />
          <circle cx={fingerBase.x - 4} cy={fingerBase.y + 4} r={19.5} fill="url(#coachFurLimbGrad)" stroke={OTTER_FUR_3D_DARK} strokeWidth={1.6} filter="url(#coachSoftDrop)" />
          <ellipse cx={fingerBase.x - 3} cy={fingerBase.y + 5} rx={10.5} ry={8.5} fill={OTTER_PAD_ROSE} />
          <ellipse cx={fingerBase.x - 6} cy={fingerBase.y + 2} rx={3.6} ry={2.2} fill={OTTER_PAD_ROSE_HIGHLIGHT} opacity={0.8} />
          <ZoomedHandLimb p1={fingerBase} p2={{ x: wrist.x + 50, y: wrist.y - 18 }} p3={indexTip} width={9.5} kind="finger" />
          <ZoomedHandLimb p1={{ x: wrist.x + 18, y: wrist.y + 10 }} p2={{ x: wrist.x + 48, y: wrist.y + 14 }} p3={thumbTip} width={9.5} kind="finger" />
          {frame.motionProgress > 0.78 && (
            <circle cx={(indexTip.x + thumbTip.x) / 2} cy={(indexTip.y + thumbTip.y) / 2} r={12} fill={EMERALD} fillOpacity={0.35} stroke={EMERALD_DARK} strokeWidth={2.5} />
          )}
          <text x={124} y={186} textAnchor="middle" fill="#0f172a" fontSize={11.5} fontWeight={800}>
            {frame.motionProgress > 0.75 ? 'จีบนิ้วโป้ง-ชี้' : 'กางนิ้วออก'} • {sideLabel}
          </text>
          {isHoldOrLower && (
            <HoldPulseTarget
              pt={{ x: wrist.x + 68, y: wrist.y - 6 }}
              badgeOverride={{ x: 162, y: 78 }}
              phase={frame.phase}
              countdownSec={frame.countdownSec}
              targetHoldSec={targetHoldSec}
              phaseProgress={frame.phaseProgress}
              compact={compact}
              bounds={stageFrame.holdBounds}
            />
          )}
        </g>
      );
    }

    const wristTiltDeg = lerp(-12, Math.min(72, targetRom), frame.motionProgress);
    const spreadRatio = frame.motionProgress;
    const targetWristTilt = Math.min(72, targetRom);
    const wristJoint = { x: 100, y: 132 };
    const palmOrigin = { x: wristJoint.x, y: wristJoint.y };
    const spreadScaleX = lerp(0.84, 1.12, spreadRatio);
    const spreadScaleY = lerp(0.92, 1.05, spreadRatio);

    return (
      <g data-testid="mascot-coach-character">
        <MascotOtterHeadFront cx={54} cy={66} scale={0.72} />
        <ZoomedHandLimb p1={{ x: 36, y: 158 }} p2={wristJoint} width={16} kind="forearm" />
        <g transform={`translate(${palmOrigin.x}, ${palmOrigin.y}) rotate(${-targetWristTilt})`} opacity={0.38}>
          <rect x={4} y={-22} width={58} height={44} rx={20} fill="none" stroke={EMERALD_DARK} strokeWidth={2.5} strokeDasharray="5 3" />
        </g>
        <g transform={`translate(${palmOrigin.x}, ${palmOrigin.y}) rotate(${90 - wristTiltDeg}) scale(${spreadScaleX.toFixed(3)}, ${spreadScaleY.toFixed(3)})`}>
          <ellipse cx={0} cy={-38} rx={30} ry={34} fill={EMERALD_LIGHT} fillOpacity={0.2} stroke={EMERALD} strokeWidth={1.6} strokeOpacity={0.68} />
          <image
            href={OTTER_COACH_3D_ASSETS.pawFront}
            x={-37}
            y={-76}
            width={74}
            height={82}
            preserveAspectRatio="xMidYMid meet"
            filter="url(#coachSoftDrop)"
          />
        </g>
        {isMoving && <DirectionalArrow from={{ x: 164, y: 132 }} to={{ x: 152, y: 66 }} bulge={18} />}
        <text x={124} y={186} textAnchor="middle" fill="#0f172a" fontSize={10.8} fontWeight={800}>
          {spreadRatio > 0.5 ? 'กระดกข้อมือ + กาง 5 นิ้ว' : 'ผ่อนข้อมือ / กำหลวมๆ'} • {sideLabel}
        </text>
        {isHoldOrLower && (
          <HoldPulseTarget
            pt={{ x: 146, y: 80 }}
            badgeOverride={{ x: 174, y: 66 }}
            phase={frame.phase}
            countdownSec={frame.countdownSec}
            targetHoldSec={targetHoldSec}
            phaseProgress={frame.phaseProgress}
            compact={compact}
            bounds={stageFrame.holdBounds}
          />
        )}
      </g>
    );
  };

  if (isHandZoomKind) {
    return (
      <div
        data-testid="animated-rehab-coach-model"
        data-coach-phase={frame.phase}
        data-render-style="3d"
        data-motion-engine="svg-60fps"
        className={`relative flex flex-col items-center justify-center overflow-hidden ${!hideEmbeddedChrome ? 'rounded-2xl bg-gradient-to-b from-sky-50 to-emerald-50/90' : ''} ${className}`}
      >
        <svg
          viewBox={`${stageFrame.x} ${stageFrame.y} ${stageFrame.w} ${stageFrame.h}`}
          preserveAspectRatio="xMidYMid meet"
          className="w-full h-full max-h-full select-none"
          role="img"
          aria-label={`น้องหมอเทคมาสคอต 3D สาธิต ${exercise.name_th} (${sideLabel})`}
        >
          <defs>
            <linearGradient id="coachBgGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#f0f9ff" />
              <stop offset="100%" stopColor="#ecfdf5" />
            </linearGradient>
            <linearGradient id="coachFurLimbGrad" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#d9b086" />
              <stop offset="55%" stopColor="#b88b62" />
              <stop offset="100%" stopColor="#855a39" />
            </linearGradient>
            <filter id="coachSoftDrop" x="-18%" y="-18%" width="136%" height="136%">
              <feDropShadow dx="0" dy="1.8" stdDeviation="1.5" floodColor="#0f172a" floodOpacity="0.16" />
            </filter>
            <filter id="coachActiveGlow" x="-30%" y="-30%" width="160%" height="160%">
              <feDropShadow dx="0" dy="0" stdDeviation="2.6" floodColor="#10b981" floodOpacity="0.82" />
              <feDropShadow dx="0" dy="1.6" stdDeviation="1.3" floodColor="#047857" floodOpacity="0.28" />
            </filter>
          </defs>
          {!hideEmbeddedChrome && (
            <rect
              x={stageFrame.x}
              y={stageFrame.y}
              width={stageFrame.w}
              height={stageFrame.h}
              rx={12}
              fill="url(#coachBgGrad)"
            />
          )}
          {renderHandZoomScene()}
          {!hideEmbeddedChrome && (
            <>
              <g transform={`translate(${stageFrame.leftPillX}, ${stageFrame.pillY})`}>
                <rect x={-35} y={-9} width={70} height={18} rx={9} fill="#10b981" />
                <circle cx={-26} cy={0} r={2.6} fill="#ffffff" />
                <text x={4} y={3.2} textAnchor="middle" fill="#ffffff" fontSize={9.5} fontWeight={900}>
                  {sideLabel}
                </text>
              </g>
              <g transform={`translate(${stageFrame.rightPillX}, ${stageFrame.pillY})`}>
                <rect
                  x={-37}
                  y={-9}
                  width={74}
                  height={18}
                  rx={9}
                  fill="#ffffff"
                  fillOpacity={0.94}
                  stroke="#0284c7"
                  strokeWidth={1.6}
                />
                <text x={0} y={3.2} textAnchor="middle" fill="#0f172a" fontSize={9.5} fontWeight={900}>
                  {currentDeg}° → {targetRom}°
                </text>
              </g>
            </>
          )}
        </svg>
      </div>
    );
  }

  // 2. ALL STANDING & SEATED EXERCISES: 60-120 FPS GPU WEBGL ARTICULATED PIXAR 3D DOCTOR OTTER!
  // Unified 520x620 stage matches WebGL gl.viewport (xMidYMid meet) to 0.0px so floor shadow, chair, arrows & badges align seamlessly.
  const poseSpec = resolveWholeBodyPoseSpec(kind, resolvedSide, viewMode);
  const stageTransform = 'translate(44, 36) scale(2.29787, 2.304) translate(-16, 4)';

  return (
    <div
      data-testid="animated-rehab-coach-model"
      data-coach-phase={frame.phase}
      data-render-style="3d"
      data-motion-engine="webgl-60-120fps"
      className={`relative flex flex-col items-center justify-center overflow-hidden ${!hideEmbeddedChrome ? 'rounded-2xl bg-gradient-to-b from-sky-50 to-emerald-50/90' : ''} ${className}`}
    >
      {/* Layer 1: Studio Background, Floor Shadow, Clinical Chair & SSR/Fallback Pixar 3D Otter */}
      <svg
        viewBox={`0 0 ${COACH_FLUID_STAGE_W} ${COACH_FLUID_STAGE_H}`}
        preserveAspectRatio="xMidYMid meet"
        className="w-full h-full max-h-full select-none"
        role="img"
        aria-label={`น้องหมอเทคมาสคอต 3D สาธิต ${exercise.name_th} (${sideLabel})`}
      >
        <defs>
          <linearGradient id="coachBgGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#f0f9ff" />
            <stop offset="100%" stopColor="#ecfdf5" />
          </linearGradient>
          <radialGradient id="coachFloorGrad" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#0f4c81" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#0f4c81" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="coachChairFrameGrad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#94a3b8" />
            <stop offset="100%" stopColor="#475569" />
          </linearGradient>
          <filter id="coachSoftDrop" x="-18%" y="-18%" width="136%" height="136%">
            <feDropShadow dx="0" dy="1.8" stdDeviation="1.5" floodColor="#0f172a" floodOpacity="0.16" />
          </filter>
        </defs>
        {!hideEmbeddedChrome && (
          <rect
            x={0}
            y={0}
            width={COACH_FLUID_STAGE_W}
            height={COACH_FLUID_STAGE_H}
            rx={24}
            fill="url(#coachBgGrad)"
          />
        )}
        <g transform={stageTransform}>
          <WholeBody3DPoseStage
            spec={poseSpec}
            progress={frame.motionProgress}
            elapsedSec={effectiveElapsed}
            isMoving={isMoving}
            isHoldOrLower={isHoldOrLower}
            frame={frame}
            targetHoldSec={targetHoldSec}
            compact={compact}
            holdBounds={stageFrame.holdBounds}
            webglActive={webglActive}
            renderLayer="underlay"
          />
        </g>
      </svg>

      {/* Layer 2: Unthrottled Native 60-120 FPS GPU WebGL Articulated 3D Doctor Otter */}
      <canvas
        ref={webglCanvasRef}
        data-testid="rehab-coach-webgl-canvas"
        data-target-fps={String(COACH_FLUID_TARGET_FPS)}
        data-webgl-active={webglActive ? 'true' : 'false'}
        aria-hidden="true"
        className={`absolute inset-0 w-full h-full pointer-events-none select-none transition-opacity duration-150 ${webglActive ? 'opacity-100' : 'opacity-0'}`}
      />

      {/* Layer 3: Crisp Vector Overlay (Directional Arc Arrow, Target Star, Hold Pulse Ring & Top Pills) */}
      <svg
        viewBox={`0 0 ${COACH_FLUID_STAGE_W} ${COACH_FLUID_STAGE_H}`}
        preserveAspectRatio="xMidYMid meet"
        aria-hidden="true"
        className="absolute inset-0 w-full h-full pointer-events-none select-none"
      >
        <g transform={stageTransform}>
          <WholeBody3DPoseStage
            spec={poseSpec}
            progress={frame.motionProgress}
            elapsedSec={effectiveElapsed}
            isMoving={isMoving}
            isHoldOrLower={isHoldOrLower}
            frame={frame}
            targetHoldSec={targetHoldSec}
            compact={compact}
            holdBounds={stageFrame.holdBounds}
            webglActive={webglActive}
            renderLayer="overlay"
          />

          {!hideEmbeddedChrome && (
            <>
              {/* Compact Active Side Pill Top-Left (clear of otter head) */}
              <g transform={`translate(${stageFrame.leftPillX}, ${stageFrame.pillY})`}>
                <rect x={-35} y={-9} width={70} height={18} rx={9} fill="#10b981" />
                <circle cx={-26} cy={0} r={2.6} fill="#ffffff" />
                <text x={4} y={3.2} textAnchor="middle" fill="#ffffff" fontSize={9.5} fontWeight={900}>
                  {sideLabel}
                </text>
              </g>

              {/* Compact Live Angle Pill Top-Right (clear of otter head) */}
              <g transform={`translate(${stageFrame.rightPillX}, ${stageFrame.pillY})`}>
                <rect
                  x={-37}
                  y={-9}
                  width={74}
                  height={18}
                  rx={9}
                  fill="#ffffff"
                  fillOpacity={0.94}
                  stroke="#0284c7"
                  strokeWidth={1.6}
                />
                <text x={0} y={3.2} textAnchor="middle" fill="#0f172a" fontSize={9.5} fontWeight={900}>
                  {currentDeg}° → {targetRom}°
                </text>
              </g>
            </>
          )}
        </g>
      </svg>
    </div>
  );
}

export const AnimatedRehabCoachModel = React.memo(AnimatedRehabCoachModelInner);

export interface Zone2PipCoachOverlayProps {
  exercise: ExercisePrescriptionOption;
  targetSide: ExerciseSideCode;
  visible: boolean;
  onToggleVisible: () => void;
}

export function Zone2PipCoachOverlay({
  exercise,
  targetSide,
  visible,
  onToggleVisible,
}: Zone2PipCoachOverlayProps) {
  const elapsedSec = useSyncedCoachClock(visible);
  const frame = computeCoachTimelineFrame(elapsedSec, Math.max(0.5, Number((exercise.hold_sec || 1.5).toFixed(1))));
  const limbCue = resolveElderlyLimbCueTh(exercise, targetSide);

  if (!visible) {
    return (
      <div className="absolute top-20 left-3 z-20 animate-toast-in transition-all duration-250 ease-out">
        <button
          type="button"
          onClick={onToggleVisible}
          data-testid="kiosk-pip-coach-toggle"
          aria-label="ซ่อน/แสดงหุ่นโค้ชบนจอ"
          className="inline-flex items-center gap-1.5 bg-white/95 border-2 border-emerald-500 text-emerald-900 font-extrabold text-sm px-3.5 py-1.5 rounded-full shadow-lg hover:bg-emerald-50 cursor-pointer active:scale-95 transition-all duration-250 ease-out"
        >
          <Eye className="w-4 h-4 shrink-0" />
          <span>แสดงหุ่นตัวอย่าง</span>
        </button>
      </div>
    );
  }

  return (
    <div
      data-testid="kiosk-pip-coach-box"
      className="absolute top-20 left-3 z-20 w-56 h-64 sm:w-68 sm:h-80 md:w-76 md:h-88 bg-white/96 border-[3px] border-emerald-500 rounded-3xl shadow-2xl p-1.5 flex flex-col items-center justify-between gap-1 animate-popup-spring transition-all duration-250 ease-out"
    >
      <div className="w-full flex items-center justify-between gap-1.5 shrink-0">
        <span
          className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl px-2 py-1 text-sm sm:text-base font-black text-white shadow-xs truncate ${
            limbCue.direction === 'left'
              ? 'bg-gradient-to-r from-indigo-700 to-blue-600'
              : limbCue.direction === 'both'
                ? 'bg-gradient-to-r from-emerald-600 to-teal-600'
                : 'bg-gradient-to-r from-[#0F4C81] to-emerald-600'
          }`}
        >
          <span className="truncate">{limbCue.headlineTh}</span>
        </span>
        <button
          type="button"
          onClick={onToggleVisible}
          data-testid="kiosk-pip-coach-toggle"
          title="ซ่อน/แสดงหุ่นโค้ชบนจอ"
          aria-label="ซ่อน/แสดงหุ่นโค้ชบนจอ"
          className="inline-flex items-center justify-center rounded-xl bg-slate-100 hover:bg-slate-200 p-1.5 text-slate-700 shrink-0 cursor-pointer"
        >
          <EyeOff className="w-4 h-4 shrink-0" />
        </button>
      </div>

      <AnimatedRehabCoachModel
        exercise={exercise}
        targetSide={targetSide}
        className="w-full flex-1 min-h-0"
      />

      <div className="w-full text-center rounded-xl bg-emerald-50 border border-emerald-200 py-0.5 px-2 text-xs sm:text-sm font-black text-emerald-900 shrink-0 truncate">
        {frame.phaseLabelTh}
      </div>
    </div>
  );
}

export interface Zone4CoachStageAndStepsProps {
  exercise: ExercisePrescriptionOption;
  targetSide: ExerciseSideCode;
  steps: [string, string, string];
  holdTargetSec: number;
  targetRomDeg: number;
  onExpandPreview: () => void;
}

export function Zone4CoachStageAndSteps({
  exercise,
  targetSide,
  holdTargetSec,
  targetRomDeg,
  onExpandPreview,
}: Zone4CoachStageAndStepsProps) {
  const elapsedSec = useSyncedCoachClock(true);
  const frame = computeCoachTimelineFrame(elapsedSec, holdTargetSec);
  const limbCue = resolveElderlyLimbCueTh(exercise, targetSide);
  const conciseName = formatConciseExerciseNameTh(exercise.name_th);
  const cleanPhaseLabel = frame.phaseLabelTh.replace(/^\d+\.\s*/, '');

  useEffect(() => {
    resetSharedCoachClockEpoch();
  }, [exercise.exercise_id, targetSide]);

  return (
    <>
      {/* Left 8 Columns: GIANT Zoomed Nong MorTech Mascot Coach Stage */}
      <div className="col-span-7 sm:col-span-8 min-h-0 h-full bg-gradient-to-b from-sky-50 via-white to-emerald-50/70 border-2 border-emerald-400 rounded-2xl p-1 flex flex-col items-center justify-between relative overflow-hidden card-hover-lift">
        <div className="w-full flex items-center justify-between gap-2 shrink-0 z-10 px-1 pt-0.5">
          <span className="inline-flex items-center gap-1.5 bg-emerald-600 text-white text-xs sm:text-sm font-black px-2.5 py-0.5 rounded-full truncate shadow-xs">
            <span className="inline-block w-2 h-2 rounded-full bg-white animate-pulse shrink-0" />
            <span className="truncate">น้องหมอเทคสาธิต • {cleanPhaseLabel}</span>
          </span>
          <button
            type="button"
            onClick={onExpandPreview}
            data-testid="kiosk-coach-expand-btn"
            className="inline-flex items-center gap-1 bg-white hover:bg-sky-50 border-2 border-blue-300 text-blue-800 text-xs sm:text-sm font-black px-2.5 py-0.5 rounded-xl shrink-0 cursor-pointer shadow-xs active:scale-95 transition"
          >
            <Maximize2 className="w-3.5 h-3.5 shrink-0" />
            <span>ขยายใหญ่</span>
          </button>
        </div>

        <AnimatedRehabCoachModel
          exercise={exercise}
          targetSide={targetSide}
          className="w-full h-full min-h-0 flex-1"
        />
      </div>

      {/* Right 4 Columns: Oversized High-Contrast Arm Cue & Target Readout (Zero 1-2-3 Step Clutter) */}
      <div
        data-testid="zone4-elderly-arm-callout"
        className={`col-span-5 sm:col-span-4 min-h-0 h-full rounded-2xl border-2 px-4 py-3 flex flex-col items-center justify-center gap-3 shadow-sm overflow-hidden text-center ${
          limbCue.direction === 'left'
            ? 'border-blue-500 bg-gradient-to-br from-indigo-700 via-blue-600 to-sky-600 text-white'
            : limbCue.direction === 'both'
              ? 'border-emerald-500 bg-gradient-to-br from-emerald-600 via-teal-600 to-cyan-600 text-white'
              : 'border-emerald-400 bg-gradient-to-br from-[#0F4C81] via-[#0284C7] to-[#059669] text-white'
        }`}
      >
        <p className="text-base sm:text-lg md:text-xl font-black text-white/95 leading-snug line-clamp-2">
          {conciseName}
        </p>

        <div className="flex items-center justify-center gap-2.5">
          {limbCue.direction === 'left' && (
            <svg viewBox="0 0 36 36" className="w-7 h-7 sm:w-9 sm:h-9 shrink-0 text-amber-300" fill="none" stroke="currentColor" strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M30 18H6" />
              <path d="M16 8L6 18l10 10" />
            </svg>
          )}
          {limbCue.direction === 'both' && (
            <svg viewBox="0 0 36 36" className="w-7 h-7 sm:w-9 sm:h-9 shrink-0 text-amber-300" fill="none" stroke="currentColor" strokeWidth="3.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M13 8L5 18l8 10" />
              <path d="M23 8l8 10-8 10" />
              <path d="M7 18h22" />
            </svg>
          )}
          <span className="text-2xl sm:text-3xl md:text-4xl font-black tracking-tight leading-none drop-shadow-sm">
            {limbCue.headlineTh}
          </span>
          {limbCue.direction === 'right' && (
            <svg viewBox="0 0 36 36" className="w-7 h-7 sm:w-9 sm:h-9 shrink-0 text-amber-300" fill="none" stroke="currentColor" strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M6 18h24" />
              <path d="M20 8l10 10-10 10" />
            </svg>
          )}
        </div>

        <div className="w-full grid grid-cols-2 gap-2">
          <div className="rounded-xl bg-white/18 border border-white/35 px-2.5 py-2 flex flex-col items-center justify-center">
            <span className="text-xs sm:text-sm font-bold text-white/85 leading-none">เป้ามุม</span>
            <span className="mt-1 text-xl sm:text-2xl md:text-3xl font-black tabular-mono leading-none text-white">
              {targetRomDeg}°
            </span>
          </div>
          <div className="rounded-xl bg-white/18 border border-white/35 px-2.5 py-2 flex flex-col items-center justify-center">
            <span className="text-xs sm:text-sm font-bold text-white/85 leading-none">ค้างท่า</span>
            <span className="mt-1 text-xl sm:text-2xl md:text-3xl font-black tabular-mono leading-none text-white">
              {Number(holdTargetSec.toFixed(1))} วิ
            </span>
          </div>
        </div>
      </div>
    </>
  );
}

export interface ExpandedCoachModalProps {
  open: boolean;
  exercise: ExercisePrescriptionOption;
  targetSide: ExerciseSideCode;
  targetSideLabel: string;
  steps: [string, string, string];
  onClose: () => void;
}

export function ExpandedCoachModal({
  open,
  exercise,
  targetSide,
  targetSideLabel,
  onClose,
}: ExpandedCoachModalProps) {
  const elapsedSec = useSyncedCoachClock(open);
  if (!open) return null;
  const frame = computeCoachTimelineFrame(elapsedSec, Math.max(0.5, Number((exercise.hold_sec || 1.5).toFixed(1))));
  const cleanPhaseLabel = frame.phaseLabelTh.replace(/^\d+\.\s*/, '');

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`ตัวอย่างหุ่นโค้ชท่า ${exercise.name_th}`}
      className="fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-sm flex items-center justify-center p-4 animate-backdrop-fade"
    >
      <div className="w-full max-w-3xl bg-white border-2 border-emerald-400 rounded-3xl p-6 shadow-2xl space-y-4 animate-popup-spring">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div className="min-w-0">
            <p className="text-sm font-extrabold text-emerald-700">
              น้องหมอเทคสาธิต 60–120FPS ({cleanPhaseLabel})
            </p>
            <h3 className="text-xl md:text-2xl font-black text-blue-950 truncate">
              {exercise.name_th} — {targetSideLabel}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white font-extrabold px-5 py-2.5 rounded-xl text-base shrink-0 cursor-pointer"
          >
            <span>ปิดหน้าต่าง</span>
            <X className="w-5 h-5 shrink-0" />
          </button>
        </div>

        <div className="w-full h-96 sm:h-[28rem] rounded-2xl border-2 border-sky-200 overflow-hidden bg-sky-50">
          <AnimatedRehabCoachModel
            exercise={exercise}
            targetSide={targetSide}
            className="w-full h-full"
          />
        </div>
      </div>
    </div>
  );
}
