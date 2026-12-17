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
  /** Smooth signed motion velocity (-1..+1: + on lift, - on lower, 0 at prepare/hold) */
  velocity: number;
  phaseLabelTh: string;
  countdownSec: number;
}

export const COACH_PREPARE_END_SEC = 1.2;
export const COACH_MOVE_END_SEC = 3.0;
export const COACH_HOLD_END_SEC = 5.0;
export const COACH_CYCLE_DURATION_SEC = 6.2;

/** C2 Quintic smootherstep: zero velocity AND zero acceleration at both endpoints for silky Pixar easing! */
function easeInOutQuinticC2(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * c * (c * (c * 6 - 15) + 10);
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
      velocity: 0,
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
      motionProgress: easeInOutQuinticC2(p),
      phaseProgress: p,
      velocity: Math.sin(p * Math.PI),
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
      velocity: 0,
      phaseLabelTh: '3. ค้างท่า',
      countdownSec: visualCountdown,
    };
  }

  const p = (safeMod - COACH_HOLD_END_SEC) / (COACH_CYCLE_DURATION_SEC - COACH_HOLD_END_SEC);
  return {
    cycleElapsedSec: safeMod,
    phase: 'lower',
    activeStepNumber: 3,
    motionProgress: 1 - easeInOutQuinticC2(p),
    phaseProgress: p,
    velocity: -Math.sin(p * Math.PI),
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

export function getLiveSharedCoachTotalSec(nowMs?: number): number {
  const t =
    typeof nowMs === 'number'
      ? nowMs
      : typeof performance !== 'undefined'
        ? performance.now()
        : 0;
  if (coachEpochMs === 0) {
    coachEpochMs = t;
  }
  return Math.max(0, (t - coachEpochMs) / 1000);
}

export function getLiveSharedCoachElapsedSec(nowMs?: number): number {
  return getLiveSharedCoachTotalSec(nowMs) % COACH_CYCLE_DURATION_SEC;
}

function runSharedCoachClock(nowMs: number) {
  if (coachClockListeners.size === 0) {
    coachRafHandle = 0;
    return;
  }
  if (typeof document !== 'undefined' && document.hidden) {
    coachRafHandle = window.requestAnimationFrame(runSharedCoachClock);
    return;
  }
  if (coachEpochMs === 0) {
    coachEpochMs = nowMs;
  }
  // 21FPS React HUD/SVG text & overlay cadence cuts main-thread React diffing by ~70%
  // while the GPU WebGL 3D character stays 100% unthrottled at native 60-120FPS!
  if (lastCoachEmitMs === 0 || nowMs - lastCoachEmitMs >= 46) {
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

function makeCurvedArrow(
  from: Pt,
  to: Pt,
  bulge = 20,
): { d: string; tipAngleDeg: number; ctrl: Pt } {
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
    ctrl: { x: cx, y: cy },
  };
}

const EMERALD = '#10b981';
const EMERALD_DARK = '#047857';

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

interface WholeBodyPoseSequenceSpec {
  frames: string[];
  mirrorX?: boolean;
  showChair?: boolean;
  highlightPt: Pt;
  arrowFrom?: Pt;
  arrowTo?: Pt;
  arrowBulge?: number;
  /** Optional second symmetric arrow for bilateral (BOTH) exercises */
  arrow2From?: Pt;
  arrow2To?: Pt;
  arrow2Bulge?: number;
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
  const a2From = spec.arrow2From ? mirrorPt(spec.arrow2From) : undefined;
  const a2To = spec.arrow2To ? mirrorPt(spec.arrow2To) : undefined;
  const a2Bulge = spec.mirrorX ? -(spec.arrow2Bulge ?? 22) : (spec.arrow2Bulge ?? 22);
  const starP = spec.starPt ? mirrorPt(spec.starPt) : undefined;

  const drawUnderlay = renderLayer === 'all' || renderLayer === 'underlay';
  const drawOverlay = renderLayer === 'all' || renderLayer === 'overlay';

  return (
    <g data-testid={drawUnderlay ? 'mascot-coach-character' : undefined}>
      {drawUnderlay && (
        <>
          {/* Studio radial floor shadow dynamically responding to vertical body lift & poise */}
          <ellipse
            cx={110}
            cy={227}
            rx={Number((58 - Math.min(8, (spec.liveLiftPx ?? 0) * clampedP * 0.9)).toFixed(2))}
            ry={Number((8 - Math.min(1.8, (spec.liveLiftPx ?? 0) * clampedP * 0.16)).toFixed(2))}
            opacity={Number((1 - Math.min(0.28, (spec.liveLiftPx ?? 0) * clampedP * 0.032)).toFixed(3))}
            fill="url(#coachFloorGrad)"
          />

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

          {/* Living Flowing Motion Direction Arrow(s) with smooth glowing guide bead */}
          {isMoving && aFrom && aTo && (
            <DirectionalArrow
              from={aFrom}
              to={aTo}
              bulge={aBulge}
              progress={clampedP}
              elapsedSec={elapsedSec}
              phaseProgress={frame.phaseProgress}
            />
          )}
          {isMoving && a2From && a2To && (
            <DirectionalArrow
              from={a2From}
              to={a2To}
              bulge={a2Bulge}
              progress={clampedP}
              elapsedSec={elapsedSec}
              phaseProgress={frame.phaseProgress}
            />
          )}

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

function DirectionalArrow({
  from,
  to,
  bulge = -20,
  progress = 0.5,
  elapsedSec = 0,
  phaseProgress = 0.5,
}: {
  from: Pt;
  to: Pt;
  bulge?: number;
  progress?: number;
  elapsedSec?: number;
  phaseProgress?: number;
}) {
  if (Math.hypot(to.x - from.x, to.y - from.y) < 10) return null;
  const { d, tipAngleDeg, ctrl } = makeCurvedArrow(from, to, bulge);
  const clampedP = Math.max(0, Math.min(1, progress));
  const u = 1 - clampedP;
  const beadX = u * u * from.x + 2 * u * clampedP * ctrl.x + clampedP * clampedP * to.x;
  const beadY = u * u * from.y + 2 * u * clampedP * ctrl.y + clampedP * clampedP * to.y;
  const dashOffset = -((elapsedSec * 28) % 24);
  const fadeAlpha = Math.max(0.2, Math.min(1, Math.sin(Math.max(0.04, Math.min(0.96, phaseProgress)) * Math.PI) * 1.45));
  return (
    <g opacity={fadeAlpha.toFixed(3)}>
      <path
        d={d}
        fill="none"
        stroke="#0284c7"
        strokeWidth={3.1}
        strokeDasharray="6 4"
        strokeDashoffset={dashOffset.toFixed(2)}
        strokeLinecap="round"
      />
      <circle cx={beadX.toFixed(1)} cy={beadY.toFixed(1)} r={5.2} fill="#38bdf8" fillOpacity={0.34} />
      <circle
        cx={beadX.toFixed(1)}
        cy={beadY.toFixed(1)}
        r={2.9}
        fill="#0284c7"
        stroke="#ffffff"
        strokeWidth={1.2}
      />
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
      // Straight vertical forward-flexion arrows along BOTH shoulder columns (distinct from wide lateral abduction!)
      return {
        frames: [A.neutralFront, A.shFlex180],
        highlightPt: { x: 138, y: 24 },
        badgeAnchor: { x: 158, y: 30 },
        arrowFrom: { x: 142, y: 150 },
        arrowTo: { x: 140, y: 26 },
        arrowBulge: -6,
        arrow2From: { x: 78, y: 150 },
        arrow2To: { x: 80, y: 26 },
        arrow2Bulge: 6,
        liveLiftPx: 3,
      };
    }
    if (viewMode === 'front') {
      return {
        frames: [A.neutralFront, A.shFlex180],
        highlightPt: isLeft ? { x: 80, y: 24 } : { x: 140, y: 24 },
        badgeAnchor: isLeft ? { x: 64, y: 28 } : { x: 156, y: 28 },
        arrowFrom: isLeft ? { x: 78, y: 150 } : { x: 142, y: 150 },
        arrowTo: isLeft ? { x: 80, y: 26 } : { x: 140, y: 26 },
        arrowBulge: isLeft ? 6 : -6,
        liveLiftPx: 2.5,
      };
    }
    // Default 3/4 side view (otter faces +X right): arrow sweeps FORWARD in front of chest (+bulge) and UP to 180 deg overhead!
    return {
      frames: [A.neutralSide, A.shFlex90, A.shFlex180],
      mirrorX: isLeft,
      highlightPt: { x: 84, y: 24 },
      badgeAnchor: { x: 158, y: 20 },
      arrowFrom: { x: 78, y: 152 },
      arrowTo: { x: 84, y: 26 },
      arrowBulge: 36,
      liveLiftPx: 2.5,
    };
  }

  if (kind === 'cross_body_reach') {
    const peak = isBoth ? A.elbowBoth : isLeft ? A.elbowLeft : A.elbowRight;
    if (isBoth) {
      return {
        frames: [A.neutralFront, peak],
        highlightPt: { x: 110, y: 88 },
        badgeAnchor: { x: 158, y: 118 },
        arrowFrom: { x: 156, y: 148 },
        arrowTo: { x: 88, y: 88 },
        arrowBulge: 16,
        arrow2From: { x: 64, y: 148 },
        arrow2To: { x: 132, y: 88 },
        arrow2Bulge: -16,
      };
    }
    return {
      frames: [A.neutralFront, peak],
      highlightPt: isLeft ? { x: 136, y: 86 } : { x: 84, y: 86 },
      badgeAnchor: isLeft ? { x: 156, y: 114 } : { x: 64, y: 114 },
      arrowFrom: isLeft ? { x: 64, y: 148 } : { x: 156, y: 148 },
      arrowTo: isLeft ? { x: 136, y: 86 } : { x: 84, y: 86 },
      arrowBulge: isLeft ? 18 : -18,
    };
  }

  if (kind === 'scap_protract' || kind === 'clasped_forward_push') {
    return {
      frames: [A.neutralSide, A.shFlex90],
      mirrorX: isLeft,
      highlightPt: { x: 154, y: 88 },
      badgeAnchor: { x: 156, y: 116 },
      arrowFrom: kind === 'clasped_forward_push' ? { x: 108, y: 94 } : { x: 116, y: 88 },
      arrowTo: { x: 162, y: 88 },
      arrowBulge: 0,
      starPt: { x: 174, y: 88 },
    };
  }

  if (kind === 'forearm_turn' || kind === 'wrist_finger' || kind === 'thumb_pinch') {
    const peak = isBoth ? A.elbowBoth : isLeft ? A.elbowLeft : A.elbowRight;
    const isThumb = kind === 'thumb_pinch';
    const pt = isLeft
      ? { x: isThumb ? 42 : 34, y: isThumb ? 96 : 114 }
      : { x: isThumb ? 178 : 186, y: isThumb ? 96 : 114 };
    const badge = isLeft
      ? { x: 62, y: isThumb ? 68 : 84 }
      : { x: 158, y: isThumb ? 68 : 84 };
    const hasArrow = kind === 'wrist_finger' || kind === 'forearm_turn';
    const rFrom = kind === 'wrist_finger' ? { x: 194, y: 134 } : { x: 190, y: 134 };
    const rTo = kind === 'wrist_finger' ? { x: 188, y: 92 } : { x: 178, y: 98 };
    const lFrom = kind === 'wrist_finger' ? { x: 26, y: 134 } : { x: 30, y: 134 };
    const lTo = kind === 'wrist_finger' ? { x: 32, y: 92 } : { x: 42, y: 98 };
    return {
      frames: [A.neutralFront, peak],
      highlightPt: pt,
      badgeAnchor: badge,
      arrowFrom: hasArrow ? (isLeft ? lFrom : rFrom) : undefined,
      arrowTo: hasArrow ? (isLeft ? lTo : rTo) : undefined,
      arrowBulge: isLeft ? -16 : 16,
      arrow2From: hasArrow && isBoth ? lFrom : undefined,
      arrow2To: hasArrow && isBoth ? lTo : undefined,
      arrow2Bulge: -16,
    };
  }

  if (kind === 'shoulder_abduction') {
    // Wide lateral angel-wing abduction arcs sweeping outward through 90 deg T-pose to overhead!
    if (isBoth) {
      return {
        frames: [A.neutralFront, A.shAbdBoth],
        highlightPt: { x: 164, y: 38 },
        badgeAnchor: { x: 158, y: 28 },
        arrowFrom: { x: 158, y: 152 },
        arrowTo: { x: 164, y: 40 },
        arrowBulge: 32,
        arrow2From: { x: 62, y: 152 },
        arrow2To: { x: 56, y: 40 },
        arrow2Bulge: -32,
        liveLiftPx: 2.5,
      };
    }
    return {
      frames: [A.neutralFront, isLeft ? A.shAbdLeft : A.shAbdRight],
      highlightPt: isLeft ? { x: 56, y: 38 } : { x: 164, y: 38 },
      badgeAnchor: isLeft ? { x: 64, y: 28 } : { x: 156, y: 28 },
      arrowFrom: isLeft ? { x: 62, y: 152 } : { x: 158, y: 152 },
      arrowTo: isLeft ? { x: 56, y: 40 } : { x: 164, y: 40 },
      arrowBulge: isLeft ? -32 : 32,
      liveLiftPx: 2,
    };
  }

  if (kind === 'shoulder_rotation') {
    // Dedicated HORIZONTAL outward external-rotation arrow at waist height (distinct from elbow bicep curl!)
    const peak = isBoth ? A.elbowBoth : isLeft ? A.elbowLeft : A.elbowRight;
    if (isBoth) {
      return {
        frames: [A.neutralFront, peak],
        highlightPt: { x: 178, y: 114 },
        badgeAnchor: { x: 158, y: 84 },
        arrowFrom: { x: 114, y: 120 },
        arrowTo: { x: 180, y: 114 },
        arrowBulge: 14,
        arrow2From: { x: 106, y: 120 },
        arrow2To: { x: 40, y: 114 },
        arrow2Bulge: -14,
      };
    }
    return {
      frames: [A.neutralFront, peak],
      highlightPt: isLeft ? { x: 42, y: 114 } : { x: 178, y: 114 },
      badgeAnchor: isLeft ? { x: 62, y: 84 } : { x: 158, y: 84 },
      arrowFrom: isLeft ? { x: 106, y: 120 } : { x: 114, y: 120 },
      arrowTo: isLeft ? { x: 40, y: 114 } : { x: 180, y: 114 },
      arrowBulge: isLeft ? -14 : 14,
    };
  }

  if (kind === 'elbow_flexion') {
    // Tight upward bicep-curl arc right into front of shoulder
    const peak = isBoth ? A.elbowBoth : isLeft ? A.elbowLeft : A.elbowRight;
    const pt = isLeft ? { x: 80, y: 88 } : { x: 140, y: 88 };
    return {
      frames: [A.neutralFront, peak],
      highlightPt: pt,
      badgeAnchor: isLeft ? { x: 64, y: 116 } : { x: 156, y: 116 },
      arrowFrom: isLeft ? { x: 66, y: 156 } : { x: 154, y: 156 },
      arrowTo: pt,
      arrowBulge: isLeft ? -18 : 18,
      arrow2From: isBoth ? { x: 66, y: 156 } : undefined,
      arrow2To: isBoth ? { x: 80, y: 88 } : undefined,
      arrow2Bulge: -18,
    };
  }

  if (kind === 'hand_to_head') {
    const peak = isBoth ? A.handHeadBoth : isLeft ? A.handHeadLeft : A.handHeadRight;
    const pt = isLeft ? { x: 92, y: 34 } : { x: 128, y: 34 };
    return {
      frames: [A.neutralFront, peak],
      highlightPt: pt,
      badgeAnchor: isLeft ? { x: 64, y: 18 } : { x: 156, y: 18 },
      arrowFrom: isLeft ? { x: 56, y: 148 } : { x: 164, y: 148 },
      arrowTo: pt,
      arrowBulge: isLeft ? -26 : 26,
      arrow2From: isBoth ? { x: 56, y: 148 } : undefined,
      arrow2To: isBoth ? { x: 92, y: 34 } : undefined,
      arrow2Bulge: -26,
    };
  }

  if (kind === 'clasped_arm_raise') {
    return {
      frames: [A.neutralFront, A.claspedRaise],
      highlightPt: { x: 110, y: 18 },
      badgeAnchor: { x: 158, y: 30 },
      arrowFrom: { x: 110, y: 134 },
      arrowTo: { x: 110, y: 20 },
      arrowBulge: 0,
      liveLiftPx: 3,
    };
  }

  if (kind === 'neck_tilt') {
    return {
      frames: isBoth
        ? [A.neutralFront, A.neckTiltLeft, A.neckTiltRight]
        : [A.neutralFront, isLeft ? A.neckTiltLeft : A.neckTiltRight],
      highlightPt: { x: 110, y: 42 },
      badgeAnchor: { x: 158, y: 30 },
      arrowFrom: isLeft ? { x: 110, y: 16 } : { x: 110, y: 16 },
      arrowTo: isLeft ? { x: 74, y: 34 } : { x: 146, y: 34 },
      arrowBulge: isLeft ? 10 : -10,
      arrow2From: isBoth ? { x: 110, y: 16 } : undefined,
      arrow2To: isBoth ? { x: 74, y: 34 } : undefined,
      arrow2Bulge: 10,
    };
  }

  if (kind === 'neck_turn') {
    return {
      frames: isBoth
        ? [A.neutralFront, A.neckTurnLeft, A.neckTurnRight]
        : [A.neutralFront, isLeft ? A.neckTurnLeft : A.neckTurnRight],
      highlightPt: { x: 110, y: 46 },
      badgeAnchor: { x: 158, y: 30 },
      arrowFrom: { x: 110, y: 66 },
      arrowTo: isLeft ? { x: 70, y: 62 } : { x: 150, y: 62 },
      arrowBulge: isLeft ? -10 : 10,
      arrow2From: isBoth ? { x: 110, y: 66 } : undefined,
      arrow2To: isBoth ? { x: 70, y: 62 } : undefined,
      arrow2Bulge: -10,
    };
  }

  if (kind === 'shoulder_shrug_roll') {
    return {
      frames: [A.neutralFront, A.shrugPeak],
      highlightPt: { x: 148, y: 84 },
      badgeAnchor: { x: 158, y: 112 },
      arrowFrom: { x: 154, y: 108 },
      arrowTo: { x: 154, y: 74 },
      arrowBulge: 12,
      arrow2From: { x: 66, y: 108 },
      arrow2To: { x: 66, y: 74 },
      arrow2Bulge: -12,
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

  // Native 60-120 FPS GPU WebGL articulated Pixar 3D character renderer for ALL 21 clinical exercises!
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
    if (typeof window === 'undefined') {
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
      if (typeof document !== 'undefined' && document.hidden) {
        rafId = window.requestAnimationFrame(tick);
        return;
      }
      const p = liveRenderParamsRef.current;
      const totalSec = p.isExplicitClock
        ? p.explicitElapsed
        : getLiveSharedCoachTotalSec(nowMs);
      const liveElapsedSec = totalSec % COACH_CYCLE_DURATION_SEC;
      const liveFrame = computeCoachTimelineFrame(liveElapsedSec, p.targetHoldSec);
      const motionProgress = p.isManual ? p.clampedManual : liveFrame.motionProgress;
      const motionCtx = p.isManual
        ? undefined
        : {
            phase: liveFrame.phase,
            phaseProgress: liveFrame.phaseProgress,
            velocity: liveFrame.velocity,
          };
      const ok = renderer.render(
        p.kind,
        p.resolvedSide,
        p.viewMode,
        motionProgress,
        totalSec,
        motionCtx,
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
  }, []);

  // Unified studio framing so our full-body Pixar 3D Doctor Otter renders complete on EVERY exercise (#1-#21)!
  const stageFrame = {
    x: 16,
    y: -18,
    w: 188,
    h: 256,
    leftPillX: 56,
    rightPillX: 164,
    pillY: -7,
    holdBounds: { minX: 60, maxX: 162, minY: 16 },
  };

  // Optional live bottom action caption pill for fine wrist/hand exercises (#8, #9, #10)
  const handActionCueLabel =
    kind === 'forearm_turn'
      ? frame.motionProgress > 0.5
        ? 'หงายมือ (Up)'
        : 'คว่ำมือ (Down)'
      : kind === 'wrist_finger'
        ? frame.motionProgress > 0.5
          ? 'กระดกข้อมือ + กาง 5 นิ้ว'
          : 'ผ่อนข้อมือ / กำหลวมๆ'
        : kind === 'thumb_pinch'
          ? frame.motionProgress > 0.72
            ? 'จีบนิ้วโป้ง-ชี้'
            : 'กางนิ้วออก'
          : null;

  // ALL 21 REHAB EXERCISES: 60-120 FPS GPU WEBGL FULL-BODY ARTICULATED PIXAR 3D DOCTOR OTTER!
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

              {/* Crisp live wrist/finger cue pill at bottom for fine hand exercises (#8, #9, #10) */}
              {handActionCueLabel && (
                <g transform="translate(110, 234)">
                  <rect
                    x={-68}
                    y={-9}
                    width={136}
                    height={18}
                    rx={9}
                    fill="#ffffff"
                    fillOpacity={0.94}
                    stroke="#10b981"
                    strokeWidth={1.3}
                  />
                  <text x={0} y={3.1} textAnchor="middle" fill="#065f46" fontSize={8.2} fontWeight={800}>
                    {handActionCueLabel}
                  </text>
                </g>
              )}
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
      {/* Left 8 Columns: GIANT Holographic Nong MorTech Mascot Coach Stage */}
      <div className="col-span-7 sm:col-span-8 min-h-0 h-full bg-gradient-to-b from-sky-50 via-white to-emerald-50/85 border-2 border-cyan-400/75 rounded-2xl p-1 flex flex-col items-center justify-between relative overflow-hidden shadow-[0_0_24px_-8px_rgba(34,211,238,0.45)] card-hover-lift">
        <div className="w-full flex items-center justify-between gap-2 shrink-0 z-10 px-1.5 pt-0.5">
          <span className="inline-flex items-center gap-1.5 bg-gradient-to-r from-[#071d42] to-[#084c47] border border-emerald-400/70 text-emerald-100 text-xs sm:text-sm font-black px-3 py-0.5 rounded-full truncate shadow-sm">
            <span className="inline-block w-2 h-2 rounded-full bg-emerald-400 animate-pulse shrink-0 shadow-[0_0_8px_#34d399]" />
            <span className="truncate">น้องหมอเทคสาธิต • {cleanPhaseLabel}</span>
          </span>
          <button
            type="button"
            onClick={onExpandPreview}
            data-testid="kiosk-coach-expand-btn"
            className="btn-arcade-cyan inline-flex items-center gap-1 text-xs sm:text-sm font-black px-3 py-0.5 rounded-xl shrink-0 cursor-pointer"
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

      {/* Right 4 Columns: Collectible Holographic Mission Target Card */}
      <div
        data-testid="zone4-elderly-arm-callout"
        className={`arcade-holo-card col-span-5 sm:col-span-4 min-h-0 h-full rounded-2xl border-2 px-4 py-3 flex flex-col items-center justify-center gap-3 overflow-hidden text-center ${
          limbCue.direction === 'left'
            ? 'border-violet-400/80 bg-gradient-to-br from-[#23195c] via-[#12306b] to-[#0a4a6e] text-white'
            : limbCue.direction === 'both'
              ? 'border-emerald-400/80 bg-gradient-to-br from-[#064e3b] via-[#0d5a58] to-[#0c4a6e] text-white'
              : 'border-cyan-400/80 bg-gradient-to-br from-[#0a2d64] via-[#0b4e7c] to-[#065f46] text-white'
        }`}
      >
        <p className="font-display text-base sm:text-lg md:text-xl font-black text-cyan-100 leading-snug line-clamp-2">
          {conciseName}
        </p>

        <div className="flex items-center justify-center gap-2.5">
          {limbCue.direction === 'left' && (
            <svg viewBox="0 0 36 36" className="w-7 h-7 sm:w-9 sm:h-9 shrink-0 text-amber-300 drop-shadow-[0_0_8px_rgba(251,191,36,0.7)]" fill="none" stroke="currentColor" strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M30 18H6" />
              <path d="M16 8L6 18l10 10" />
            </svg>
          )}
          {limbCue.direction === 'both' && (
            <svg viewBox="0 0 36 36" className="w-7 h-7 sm:w-9 sm:h-9 shrink-0 text-amber-300 drop-shadow-[0_0_8px_rgba(251,191,36,0.7)]" fill="none" stroke="currentColor" strokeWidth="3.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M13 8L5 18l8 10" />
              <path d="M23 8l8 10-8 10" />
              <path d="M7 18h22" />
            </svg>
          )}
          <span className="font-display arcade-title-glow text-2xl sm:text-3xl md:text-4xl font-black tracking-tight leading-none">
            {limbCue.headlineTh}
          </span>
          {limbCue.direction === 'right' && (
            <svg viewBox="0 0 36 36" className="w-7 h-7 sm:w-9 sm:h-9 shrink-0 text-amber-300 drop-shadow-[0_0_8px_rgba(251,191,36,0.7)]" fill="none" stroke="currentColor" strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M6 18h24" />
              <path d="M20 8l10 10-10 10" />
            </svg>
          )}
        </div>

        <div className="w-full grid grid-cols-2 gap-2">
          <div className="rounded-xl bg-slate-950/55 border border-cyan-300/45 px-2.5 py-2 flex flex-col items-center justify-center shadow-inner">
            <span className="text-xs sm:text-sm font-bold text-cyan-200 leading-none">เป้ามุม</span>
            <span className="mt-1 text-xl sm:text-2xl md:text-3xl font-black tabular-mono leading-none text-white">
              {targetRomDeg}°
            </span>
          </div>
          <div className="rounded-xl bg-slate-950/55 border border-emerald-300/45 px-2.5 py-2 flex flex-col items-center justify-center shadow-inner">
            <span className="text-xs sm:text-sm font-bold text-emerald-200 leading-none">ค้างท่า</span>
            <span className="mt-1 text-xl sm:text-2xl md:text-3xl font-black tabular-mono leading-none text-amber-300">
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
      className="fixed inset-0 z-50 bg-[#040a1d]/80 backdrop-blur-md flex items-center justify-center p-4 animate-backdrop-fade"
    >
      <div className="arcade-glass-panel relative overflow-hidden w-full max-w-3xl border-[3px] border-cyan-400/75 rounded-3xl p-6 text-white space-y-4 animate-popup-spring">
        <div className="arcade-energy-rail absolute inset-x-0 top-0 h-1.5" aria-hidden="true" />
        <div className="flex items-center justify-between gap-3 border-b border-cyan-400/30 pb-3">
          <div className="min-w-0">
            <p className="text-sm font-extrabold text-emerald-300">
              น้องหมอเทคสาธิต 60–120FPS ({cleanPhaseLabel})
            </p>
            <h3 className="font-display text-xl md:text-2xl font-black text-white truncate">
              {exercise.name_th} — {targetSideLabel}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn-arcade-cyan inline-flex items-center gap-1.5 font-extrabold px-5 py-2.5 rounded-xl text-base shrink-0 cursor-pointer"
          >
            <span>ปิดหน้าต่าง</span>
            <X className="w-5 h-5 shrink-0" />
          </button>
        </div>

        <div className="w-full h-96 sm:h-[28rem] rounded-2xl border-2 border-cyan-400/60 overflow-hidden bg-sky-50 shadow-[0_0_28px_-8px_rgba(34,211,238,0.45)]">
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
