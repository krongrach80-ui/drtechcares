import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, Maximize2, X } from 'lucide-react';
import type { ExerciseSideCode } from '@drtechcares/pose-engine';
import type { ExercisePrescriptionOption } from '../hooks/useKioskSocket';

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

// Shared 60FPS singleton RAF hub so Zone 2 PiP, Zone 4 Coach, Zone 4 Steps, and Expanded Modal
// stay 100% synchronized while never re-rendering the parent MediaPipe container.
type CoachClockListener = (cycleElapsedSec: number) => void;
const coachClockListeners = new Set<CoachClockListener>();
let coachRafHandle = 0;
let coachEpochMs = 0;
let lastCoachEmitMs = 0;

function runSharedCoachClock(nowMs: number) {
  if (coachClockListeners.size === 0) {
    coachRafHandle = 0;
    return;
  }
  if (coachEpochMs === 0) {
    coachEpochMs = nowMs;
  }
  // Cap SVG coach updates to ~30FPS to prevent 60Hz React reconciliation from competing with pose tracking
  if (lastCoachEmitMs === 0 || nowMs - lastCoachEmitMs >= 33) {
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

function polarPt(origin: Pt, length: number, angleDeg: number): Pt {
  // 0° = straight down, positive angles depend on caller direction
  const rad = (angleDeg * Math.PI) / 180;
  return {
    x: origin.x + Math.sin(rad) * length,
    y: origin.y + Math.cos(rad) * length,
  };
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpPt(a: Pt, b: Pt, t: number): Pt {
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) };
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

export const COACH_3D_ASSET_VERSION = '20261214v22';
const withCoach3dVersion = (assetPath: string): string => `${assetPath}?v=${COACH_3D_ASSET_VERSION}`;

export const OTTER_COACH_3D_ASSETS = {
  headFront: withCoach3dVersion('/mascot/coach3d/otter-coach-head-front.png'),
  headSide: withCoach3dVersion('/mascot/coach3d/otter-coach-head-side.png'),
  torsoFront: withCoach3dVersion('/mascot/coach3d/otter-coach-torso-front.png'),
  torsoSide: withCoach3dVersion('/mascot/coach3d/otter-coach-torso-side.png'),
  legsStanding: withCoach3dVersion('/mascot/coach3d/otter-coach-legs-standing.png'),
  legsSide: withCoach3dVersion('/mascot/coach3d/otter-coach-legs-side.png'),
  sleeveUpper: withCoach3dVersion('/mascot/coach3d/otter-coach-sleeve-upper.png'),
  sleeveForearm: withCoach3dVersion('/mascot/coach3d/otter-coach-sleeve-forearm.png'),
  legThigh: withCoach3dVersion('/mascot/coach3d/otter-coach-leg-thigh.png'),
  legShin: withCoach3dVersion('/mascot/coach3d/otter-coach-leg-shin.png'),
  pawFront: withCoach3dVersion('/mascot/coach3d/otter-coach-paw-front.png'),
  pawBack: withCoach3dVersion('/mascot/coach3d/otter-coach-paw-back.png'),
  foot: withCoach3dVersion('/mascot/coach3d/otter-coach-foot.png'),
  tail: withCoach3dVersion('/mascot/coach3d/otter-coach-tail.png'),
  finger3d: withCoach3dVersion('/mascot/coach3d/otter-coach-finger-3d.png'),
} as const;

function MascotOtterHeadFront({
  cx,
  cy,
  headTiltDeg = 0,
  neckTurnShiftX = 0,
  scale = 1,
}: {
  cx: number;
  cy: number;
  headTiltDeg?: number;
  neckTurnShiftX?: number;
  scale?: number;
}) {
  const w = 68 * scale;
  const h = 56 * scale;
  const turnShiftX = neckTurnShiftX * 0.55;
  const turnScaleX = 1 - Math.min(0.14, Math.abs(neckTurnShiftX) * 0.011);
  const turnTiltDeg = headTiltDeg + neckTurnShiftX * 0.55;
  return (
    <g
      transform={`translate(${(cx + turnShiftX).toFixed(1)}, ${cy.toFixed(1)}) rotate(${turnTiltDeg.toFixed(1)}, 0, ${(16 * scale).toFixed(1)}) scale(${turnScaleX.toFixed(3)}, 1)`}
    >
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

function MascotOtterHeadSide({ cx, cy, scale = 1 }: { cx: number; cy: number; scale?: number }) {
  const w = 72 * scale;
  const h = 56 * scale;
  return (
    <g transform={`translate(${cx.toFixed(1)}, ${cy.toFixed(1)})`}>
      <image
        href={OTTER_COACH_3D_ASSETS.headSide}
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

function Otter3DTail({
  x,
  y,
  flipX = false,
  rotateDeg = 0,
  scale = 1,
}: {
  x: number;
  y: number;
  flipX?: boolean;
  rotateDeg?: number;
  scale?: number;
}) {
  const w = 54 * scale;
  const h = 31 * scale;
  return (
    <g
      transform={`translate(${x.toFixed(1)}, ${y.toFixed(1)}) rotate(${rotateDeg.toFixed(1)}) scale(${flipX ? -1 : 1}, 1)`}
    >
      <image
        href={OTTER_COACH_3D_ASSETS.tail}
        x={(-4 * scale).toFixed(1)}
        y={(-h * 0.58).toFixed(1)}
        width={w.toFixed(1)}
        height={h.toFixed(1)}
        preserveAspectRatio="xMidYMid meet"
      />
    </g>
  );
}

function Otter3DTorso({
  cx,
  topY,
  width = 64,
  height = 94,
  rotateDeg = 0,
  pivotY,
  scaleX = 1,
  variant = 'front',
}: {
  cx: number;
  topY: number;
  width?: number;
  height?: number;
  rotateDeg?: number;
  pivotY?: number;
  scaleX?: number;
  variant?: 'front' | 'side';
}) {
  const py = pivotY ?? topY + height * 0.8;
  const href = variant === 'side' ? OTTER_COACH_3D_ASSETS.torsoSide : OTTER_COACH_3D_ASSETS.torsoFront;
  return (
    <g transform={`translate(${cx.toFixed(1)}, ${py.toFixed(1)}) rotate(${rotateDeg.toFixed(1)}) scale(${scaleX.toFixed(3)}, 1)`}>
      <image
        href={href}
        x={(-width / 2).toFixed(1)}
        y={(topY - py).toFixed(1)}
        width={width.toFixed(1)}
        height={height.toFixed(1)}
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

type CoachLimbKind = 'arm' | 'leg' | 'finger';

function ActiveOrMutedLimb({
  p1,
  p2,
  p3,
  active,
  width = 14,
  showEndpointDot = true,
  limbKind = 'arm',
  pawFace = 'front',
  mirrorPaw = false,
  flipFoot = false,
  footTiltDeg = 0,
}: {
  p1: Pt;
  p2: Pt;
  p3?: Pt;
  active: boolean;
  width?: number;
  showEndpointDot?: boolean;
  limbKind?: CoachLimbKind;
  pawFace?: 'front' | 'back';
  mirrorPaw?: boolean;
  flipFoot?: boolean;
  footTiltDeg?: number;
}) {
  const endPt = p3 ?? p2;
  const distalFrom = p3 ? p2 : p1;
  const distalAngleDeg = (Math.atan2(endPt.y - distalFrom.y, endPt.x - distalFrom.x) * 180) / Math.PI;
  const limbFilter = active ? 'url(#coachActiveGlow)' : 'url(#coachSoftDrop)';

  if (limbKind === 'leg') {
    const thighW = Math.max(20, width * 1.56);
    const shinW = Math.max(18.5, width * 1.46);
    return (
      <g filter={limbFilter}>
        <TexturedLimbSegment
          from={p1}
          to={p2}
          href={OTTER_COACH_3D_ASSETS.legThigh}
          thickness={thighW}
          padStart={0.22}
          padEnd={0.24}
        />
        {p3 && (
          <TexturedLimbSegment
            from={p2}
            to={p3}
            href={OTTER_COACH_3D_ASSETS.legShin}
            thickness={shinW}
            padStart={0.22}
            padEnd={0.14}
          />
        )}
        {showEndpointDot && p3 && (
          <g
            transform={`translate(${endPt.x.toFixed(1)}, ${(endPt.y + 2).toFixed(1)}) rotate(${footTiltDeg.toFixed(1)}) scale(${flipFoot ? -1 : 1}, 1)`}
          >
            <image
              href={OTTER_COACH_3D_ASSETS.foot}
              x={-17}
              y={-6}
              width={33}
              height={13.5}
              preserveAspectRatio="xMidYMid meet"
            />
          </g>
        )}
      </g>
    );
  }

  if (limbKind === 'finger') {
    const fingerW = Math.max(10, width * 1.25);
    return (
      <g filter={limbFilter}>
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

  // Real Pixar 3D White Lab-Coat Upper Sleeve + Tailored Forearm Cuff + Sculpted 3D Pink-Pad Paw
  const upperW = Math.max(17, width * 1.44);
  const forearmW = Math.max(16, width * 1.36);
  const pawW = active ? 25.5 : 22;
  const pawH = active ? 28.5 : 24.5;

  return (
    <g filter={limbFilter}>
      {/* Draw paw first at the cuff mouth so the crisp tailored white doctor cuff overlaps the wrist naturally */}
      {showEndpointDot && p3 && (
        <g
          transform={`translate(${endPt.x.toFixed(1)}, ${endPt.y.toFixed(1)}) rotate(${(distalAngleDeg + 90).toFixed(1)}) scale(${mirrorPaw ? -1 : 1}, 1)`}
        >
          <image
            href={pawFace === 'back' ? OTTER_COACH_3D_ASSETS.pawBack : OTTER_COACH_3D_ASSETS.pawFront}
            x={(-pawW / 2).toFixed(1)}
            y={(-pawH * 0.86).toFixed(1)}
            width={pawW.toFixed(1)}
            height={pawH.toFixed(1)}
            preserveAspectRatio="xMidYMid meet"
          />
        </g>
      )}
      {p3 ? (
        <>
          <TexturedLimbSegment
            from={p1}
            to={p2}
            href={OTTER_COACH_3D_ASSETS.sleeveUpper}
            thickness={upperW}
            padStart={0.24}
            padEnd={0.26}
          />
          <TexturedLimbSegment
            from={p2}
            to={p3}
            href={OTTER_COACH_3D_ASSETS.sleeveForearm}
            thickness={forearmW}
            padStart={0.24}
            padEnd={0.12}
          />
        </>
      ) : (
        <TexturedLimbSegment
          from={p1}
          to={p2}
          href={OTTER_COACH_3D_ASSETS.sleeveForearm}
          thickness={forearmW * 1.1}
          padStart={0.18}
          padEnd={0.1}
        />
      )}
    </g>
  );
}

function TargetGhostLimb({ p1, p2, p3 }: { p1: Pt; p2: Pt; p3?: Pt }) {
  const pathD = p3
    ? `M ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} L ${p2.x.toFixed(1)} ${p2.y.toFixed(1)} L ${p3.x.toFixed(1)} ${p3.y.toFixed(1)}`
    : `M ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} L ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  const endPt = p3 ?? p2;
  return (
    <g opacity={0.45}>
      <path
        d={pathD}
        fill="none"
        stroke={EMERALD_DARK}
        strokeWidth={7}
        strokeDasharray="6 5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle
        cx={endPt.x}
        cy={endPt.y}
        r={7}
        fill="none"
        stroke={EMERALD_DARK}
        strokeWidth={2.5}
        strokeDasharray="3 2"
      />
    </g>
  );
}

function HoldPulseTarget({
  pt,
  phase,
  countdownSec,
  targetHoldSec,
  phaseProgress,
  compact,
  bounds = { minX: 58, maxX: 200, minY: 18 },
}: {
  pt: Pt;
  phase: CoachPhaseId;
  countdownSec: number;
  targetHoldSec: number;
  phaseProgress: number;
  compact?: boolean;
  bounds?: { minX: number; maxX: number; minY: number };
}) {
  if (phase === 'hold') {
    const ringRadius = 15 + Math.sin(phaseProgress * Math.PI * 4) * 2.5;
    // Keep badge crisp and cleanly off to open whitespace (never over otter head, chin, or ears!)
    const isNearTop = pt.y < bounds.minY + 42;
    const isMidChest = !isNearTop && pt.y < bounds.minY + 84;
    const midX = (bounds.minX + bounds.maxX) * 0.5;
    const safeY = isNearTop
      ? Math.max(bounds.minY + 2, pt.y - 4)
      : isMidChest
        ? pt.y + 24
        : Math.max(bounds.minY, pt.y - 24);
    const shiftedX = isNearTop
      ? pt.x <= midX
        ? Math.min(bounds.maxX, Math.max(bounds.minX, pt.x + 76))
        : Math.min(bounds.maxX, Math.max(bounds.minX, pt.x + 24))
      : pt.x;
    const safeX = Math.min(bounds.maxX, Math.max(bounds.minX, shiftedX));
    return (
      <g>
        <circle
          cx={pt.x}
          cy={pt.y}
          r={ringRadius}
          fill="none"
          stroke={EMERALD}
          strokeWidth={2}
          strokeOpacity={0.55}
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
    return (
      <g
        transform={`translate(${Math.min(bounds.maxX, Math.max(bounds.minX, pt.x))}, ${Math.max(bounds.minY, pt.y - 14)})`}
      >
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

function FrontStandingBase({
  cx = 130,
  headTiltDeg = 0,
  neckTurnShiftX = 0,
  shoulderLiftLeft = 0,
  shoulderLiftRight = 0,
  leftHipHighlight = false,
  rightHipHighlight = false,
  leftKneeLift = 0,
  rightKneeLift = 0,
  leftLegOutDeg = 0,
  rightLegOutDeg = 0,
  tiptoeLift = 0,
}: {
  cx?: number;
  headTiltDeg?: number;
  neckTurnShiftX?: number;
  shoulderLiftLeft?: number;
  shoulderLiftRight?: number;
  leftHipHighlight?: boolean;
  rightHipHighlight?: boolean;
  leftKneeLift?: number;
  rightKneeLift?: number;
  leftLegOutDeg?: number;
  rightLegOutDeg?: number;
  tiptoeLift?: number;
}) {
  const headCenter = { x: cx, y: 40 };
  const leftHip = { x: cx - 13, y: 122 };
  const rightHip = { x: cx + 13, y: 122 };

  const legsStationary =
    leftKneeLift === 0 &&
    rightKneeLift === 0 &&
    leftLegOutDeg === 0 &&
    rightLegOutDeg === 0 &&
    tiptoeLift === 0 &&
    !leftHipHighlight &&
    !rightHipHighlight;

  const leftKnee = polarPt(leftHip, 32 - leftKneeLift * 0.35, -leftLegOutDeg);
  leftKnee.y -= leftKneeLift * 0.62;
  leftKnee.x -= leftKneeLift * 0.14;
  const leftAnkle = polarPt(leftKnee, 30, -leftLegOutDeg * 0.8);
  leftAnkle.y -= leftKneeLift * 0.42 + tiptoeLift;

  const rightKnee = polarPt(rightHip, 32 - rightKneeLift * 0.35, rightLegOutDeg);
  rightKnee.y -= rightKneeLift * 0.62;
  rightKnee.x += rightKneeLift * 0.14;
  const rightAnkle = polarPt(rightKnee, 30, rightLegOutDeg * 0.8);
  rightAnkle.y -= rightKneeLift * 0.42 + tiptoeLift;

  const avgShoulderLift = (shoulderLiftLeft + shoulderLiftRight) * 0.35;
  const tiptoeFootTilt = tiptoeLift * 1.4;

  return (
    <g data-testid="mascot-coach-character">
      {/* Studio floor shadow */}
      <ellipse cx={cx} cy={186} rx={52} ry={7.5} fill="url(#coachFloorGrad)" />

      {/* 3D Light-Brown Otter Tail peeking smoothly behind coat */}
      <Otter3DTail x={cx + 16} y={146} flipX={false} rotateDeg={6} scale={0.96} />

      {/* Complete Photorealistic 3D Standing Legs (when upper-body pose) OR Articulated 3D Scrub Trousers */}
      {legsStationary ? (
        <image
          href={OTTER_COACH_3D_ASSETS.legsStanding}
          x={(cx - 43).toFixed(1)}
          y="136"
          width="82"
          height="49"
          preserveAspectRatio="xMidYMid meet"
          filter="url(#coachSoftDrop)"
        />
      ) : (
        <>
          <ActiveOrMutedLimb
            p1={leftHip}
            p2={leftKnee}
            p3={leftAnkle}
            active={leftHipHighlight}
            width={16}
            limbKind="leg"
            flipFoot={false}
            footTiltDeg={tiptoeFootTilt}
          />
          <ActiveOrMutedLimb
            p1={rightHip}
            p2={rightKnee}
            p3={rightAnkle}
            active={rightHipHighlight}
            width={16}
            limbKind="leg"
            flipFoot={true}
            footTiltDeg={-tiptoeFootTilt}
          />
        </>
      )}

      {/* 3D Doctor Otter White Lab Coat + Teal Scrubs + Stethoscope + Heart Pin */}
      <Otter3DTorso
        cx={cx}
        topY={51 - avgShoulderLift}
        width={68}
        height={98}
        variant="front"
      />

      {/* 3D Doctor Otter Head */}
      <MascotOtterHeadFront
        cx={headCenter.x}
        cy={headCenter.y}
        headTiltDeg={headTiltDeg}
        neckTurnShiftX={neckTurnShiftX}
        scale={1.12}
      />
    </g>
  );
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
  const internalElapsed = useSyncedCoachClock(!isManual && cycleElapsedSec === undefined);
  const effectiveElapsed = cycleElapsedSec ?? internalElapsed;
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
  const activeLeft = resolvedSide === 'LEFT' || resolvedSide === 'BOTH';
  const activeRight = resolvedSide === 'RIGHT' || resolvedSide === 'BOTH';

  const currentDeg = Math.round(targetRom * frame.motionProgress);
  const isMoving = !hideEmbeddedChrome && frame.phase === 'move';
  const isHoldOrLower = !hideEmbeddedChrome && (frame.phase === 'hold' || frame.phase === 'lower');
  const sideLabel =
    resolvedSide === 'BOTH' ? 'ทั้ง 2 ข้าง' : resolvedSide === 'LEFT' ? 'ซ้าย (L)' : 'ขวา (R)';

  const isHandZoomKind =
    kind === 'wrist_finger' || kind === 'thumb_pinch' || kind === 'forearm_turn';
  const isSeatedLowerKind =
    kind === 'sit_to_stand' || kind === 'knee_extension' || kind === 'trunk_reach';
  const isDefaultSideKind =
    kind === 'shoulder_flexion' ||
    kind === 'scap_protract' ||
    kind === 'clasped_forward_push';
  const useSideStandingView =
    !isHandZoomKind &&
    !isSeatedLowerKind &&
    (viewMode === 'side' || (viewMode === 'auto' && isDefaultSideKind));

  // Tight heroic full-body framing so our 3D Doctor Otter fills ~94% of the stage large, centered, and complete (head to feet!)
  const stageFrame = (() => {
    if (hideEmbeddedChrome) {
      if (useSideStandingView) {
        return {
          x: 34,
          y: -18,
          w: 168,
          h: 204,
          leftPillX: 74,
          rightPillX: 162,
          pillY: -8,
          holdBounds: { minX: 76, maxX: 164, minY: 6 },
        };
      }
      if (isHandZoomKind) {
        return {
          x: 20,
          y: 16,
          w: 208,
          h: 178,
          leftPillX: 60,
          rightPillX: 186,
          pillY: 28,
          holdBounds: { minX: 68, maxX: 184, minY: 44 },
        };
      }
      if (isSeatedLowerKind) {
        return {
          x: 36,
          y: -8,
          w: 186,
          h: 210,
          leftPillX: 74,
          rightPillX: 184,
          pillY: 4,
          holdBounds: { minX: 76, maxX: 182, minY: 20 },
        };
      }
      return {
        x: 34,
        y: -18,
        w: 192,
        h: 204,
        leftPillX: 72,
        rightPillX: 188,
        pillY: -8,
        holdBounds: { minX: 72, maxX: 188, minY: 6 },
      };
    }
    if (useSideStandingView) {
      return {
        x: 34,
        y: -20,
        w: 168,
        h: 206,
        leftPillX: 72,
        rightPillX: 164,
        pillY: -10,
        holdBounds: { minX: 76, maxX: 166, minY: 6 },
      };
    }
    if (isHandZoomKind) {
      return {
        x: 20,
        y: 18,
        w: 208,
        h: 176,
        leftPillX: 60,
        rightPillX: 186,
        pillY: 30,
        holdBounds: { minX: 68, maxX: 184, minY: 44 },
      };
    }
    if (isSeatedLowerKind) {
      return {
        x: 36,
        y: -6,
        w: 186,
        h: 210,
        leftPillX: 74,
        rightPillX: 184,
        pillY: 6,
        holdBounds: { minX: 76, maxX: 182, minY: 20 },
      };
    }
    return {
      x: 34,
      y: -20,
      w: 192,
      h: 206,
      leftPillX: 72,
      rightPillX: 188,
      pillY: -10,
      holdBounds: { minX: 72, maxX: 188, minY: 6 },
    };
  })();

  const renderScene = () => {
    // 1. SIDE / 3/4 VIEW: SHOULDER FLEXION / SCAP PROTRACT / CLASPED FORWARD PUSH (GENUINE PIXAR 3D 3/4 PROFILE!)
    if (useSideStandingView) {
      // Centered heroically inside x=34..202 so full 3D Doctor Otter is BIG, balanced, and complete from head to both 3D feet!
      const cx = 114;
      const sideShrugLift =
        kind === 'shoulder_shrug_roll'
          ? (isManual ? frame.motionProgress : Math.sin(frame.motionProgress * Math.PI)) * 10
          : 0;
      const sideNeckDeg =
        kind === 'neck_tilt' || kind === 'neck_turn'
          ? (isManual ? frame.motionProgress : Math.sin(frame.motionProgress * Math.PI)) * 20
          : 0;
      // Near left-side 3/4 shoulder (aligns seamlessly onto otter-coach-torso-side shoulder seam!)
      const shoulder = { x: cx - 19, y: 74 - sideShrugLift };

      const reachMaxDeg =
        kind === 'shoulder_flexion' || kind === 'shoulder_abduction' || kind === 'clasped_arm_raise'
          ? Math.min(176, Math.max(60, targetRom))
          : 90;
      const forwardPushPx =
        kind === 'scap_protract' || kind === 'clasped_forward_push'
          ? 20 * frame.motionProgress
          : 0;

      let curElbow: Pt;
      let curWrist: Pt;
      let targetElbow: Pt;
      let targetWrist: Pt;
      let restWrist = polarPt(shoulder, 50, kind === 'scap_protract' || kind === 'clasped_forward_push' ? 90 : 4);

      if (kind === 'elbow_flexion') {
        const elbowPt = { x: shoulder.x + 1, y: shoulder.y + 26 };
        const faAng = lerp(4, 146, frame.motionProgress);
        curElbow = elbowPt;
        curWrist = polarPt(elbowPt, 24, faAng);
        targetElbow = elbowPt;
        targetWrist = polarPt(elbowPt, 24, 146);
        restWrist = polarPt(elbowPt, 24, 4);
      } else if (kind === 'hand_to_head') {
        const restE = { x: shoulder.x + 1, y: shoulder.y + 26 };
        const restW = { x: shoulder.x + 2, y: shoulder.y + 50 };
        targetElbow = { x: shoulder.x + 26, y: 48 };
        targetWrist = { x: cx + 4, y: 20 };
        curElbow = lerpPt(restE, targetElbow, frame.motionProgress);
        curWrist = lerpPt(restW, targetWrist, frame.motionProgress);
        restWrist = restW;
      } else if (kind === 'shoulder_rotation') {
        const elbowPt = { x: shoulder.x + 1, y: shoulder.y + 26 };
        const faAng = lerp(88, 152, frame.motionProgress);
        curElbow = elbowPt;
        curWrist = polarPt(elbowPt, 24, faAng);
        targetElbow = elbowPt;
        targetWrist = polarPt(elbowPt, 24, 152);
        restWrist = polarPt(elbowPt, 24, 88);
      } else if (kind === 'cross_body_reach') {
        const restE = { x: shoulder.x + 1, y: shoulder.y + 26 };
        const restW = { x: shoulder.x + 2, y: shoulder.y + 50 };
        targetElbow = { x: shoulder.x + 24, y: 88 };
        targetWrist = { x: shoulder.x + 42, y: 72 };
        curElbow = lerpPt(restE, targetElbow, frame.motionProgress);
        curWrist = lerpPt(restW, targetWrist, frame.motionProgress);
        restWrist = restW;
      } else if (kind === 'neck_tilt' || kind === 'neck_turn' || kind === 'shoulder_shrug_roll') {
        curElbow = { x: shoulder.x + 1, y: shoulder.y + 26 };
        curWrist = { x: shoulder.x + 2, y: shoulder.y + 50 };
        targetElbow = curElbow;
        targetWrist = curWrist;
      } else {
        const currentArmAngle =
          kind === 'scap_protract' || kind === 'clasped_forward_push'
            ? 90
            : reachMaxDeg * frame.motionProgress;
        curElbow = polarPt(
          { x: shoulder.x + forwardPushPx * 0.45, y: shoulder.y },
          27,
          currentArmAngle,
        );
        curWrist = polarPt(curElbow, 24, currentArmAngle);
        targetElbow = polarPt(
          { x: shoulder.x + (kind === 'scap_protract' || kind === 'clasped_forward_push' ? 10 : 0), y: shoulder.y },
          27,
          reachMaxDeg,
        );
        targetWrist = polarPt(targetElbow, 24, reachMaxDeg);
      }

      const flipLeftTransform =
        isManual && resolvedSide === 'LEFT'
          ? `translate(${stageFrame.x * 2 + stageFrame.w}, 0) scale(-1, 1)`
          : undefined;

      return (
        <g data-testid="mascot-coach-character" transform={flipLeftTransform}>
          <ellipse cx={cx} cy={184} rx={52} ry={7.5} fill="url(#coachFloorGrad)" />
          {/* 3D Light-Brown Otter Tail curving behind back */}
          <Otter3DTail x={cx - 18} y={146} flipX={true} rotateDeg={-8} scale={0.98} />
          {/* Far/Rear 3D White Lab-Coat Arm (drawn cleanly behind torso — zero stray fingers under coat hem!) */}
          {kind !== 'clasped_forward_push' &&
            (resolvedSide === 'BOTH' ? (
              <ActiveOrMutedLimb
                p1={{ x: cx + 18, y: shoulder.y }}
                p2={{ x: curElbow.x + 36, y: curElbow.y - 2 }}
                p3={{ x: curWrist.x + 36, y: curWrist.y - 3 }}
                active={kind !== 'neck_tilt' && kind !== 'neck_turn'}
                width={12}
                limbKind="arm"
                mirrorPaw={true}
              />
            ) : (
              <ActiveOrMutedLimb
                p1={{ x: cx + 18, y: shoulder.y + 1 }}
                p2={{ x: cx + 22, y: shoulder.y + 24 }}
                p3={{ x: cx + 24, y: shoulder.y + 44 }}
                active={false}
                width={11.5}
                limbKind="arm"
                pawFace="back"
                mirrorPaw={true}
              />
            ))}
          {/* Real Pixar 3D 3/4-Right Standing Teal Scrub Trousers & BOTH 3D Feet */}
          <image
            href={OTTER_COACH_3D_ASSETS.legsSide}
            x={(cx - 35).toFixed(1)}
            y="137"
            width="78"
            height="46"
            preserveAspectRatio="xMidYMid meet"
            filter="url(#coachSoftDrop)"
          />
          {/* Real Pixar 3D 3/4-Right Doctor Lab Coat + Teal Scrubs + Stethoscope + Heart Pin */}
          <Otter3DTorso
            cx={cx}
            topY={51 - sideShrugLift * 0.5}
            width={60}
            height={104}
            variant="side"
          />
          {/* Real Pixar 3D 3/4-Right Doctor Otter Head */}
          <g transform={sideNeckDeg ? `rotate(${sideNeckDeg.toFixed(1)} ${cx + 2} 66)` : undefined}>
            <MascotOtterHeadSide cx={cx + 2} cy={40} scale={1.1} />
          </g>

          {/* Dashed Target Ghost + Star */}
          {kind !== 'neck_tilt' && kind !== 'neck_turn' && kind !== 'shoulder_shrug_roll' && (
            <TargetGhostLimb p1={shoulder} p2={targetElbow} p3={targetWrist} />
          )}
          {(kind === 'scap_protract' || kind === 'clasped_forward_push') && (
            <TargetStarBadge x={targetWrist.x + 18} y={targetWrist.y} />
          )}
          {/* Active Photorealistic 3D White Lab-Coat Arm + Sculpted 3D Pink-Pad Paw */}
          <ActiveOrMutedLimb
            p1={{ x: shoulder.x + forwardPushPx * 0.45, y: shoulder.y }}
            p2={curElbow}
            p3={curWrist}
            active={kind !== 'neck_tilt' && kind !== 'neck_turn'}
            width={13}
            limbKind="arm"
          />
          {(kind === 'clasped_forward_push' || kind === 'clasped_arm_raise') && (
            <circle cx={curWrist.x} cy={curWrist.y} r={11} fill="#10b981" fillOpacity={0.28} stroke="#047857" strokeWidth={2} />
          )}
          {isMoving && <DirectionalArrow from={restWrist} to={targetWrist} bulge={-22} />}
          {isHoldOrLower && (
            <HoldPulseTarget
              pt={curWrist}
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

    // 2. ZOOMED WRIST EXTENSION & FINGER SPREAD (#8) OR THUMB PINCH (#9) OR FOREARM TURN (#10)
    if (kind === 'wrist_finger' || kind === 'thumb_pinch' || kind === 'forearm_turn') {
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
            {/* 3D Doctor White Lab-Coat Forearm */}
            <ActiveOrMutedLimb p1={forearmStart} p2={wrist} active width={16} limbKind="arm" showEndpointDot={false} />
            {/* Rotating 3D Otter Paw (swaps seamlessly between 3D dorsal back-of-paw and 3D pink-pad palm) */}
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
            {/* Curved rotation indicator */}
            <path
              d="M 158 68 A 30 30 0 0 1 198 110"
              fill="none"
              stroke="#0284c7"
              strokeWidth={3.5}
              strokeDasharray="5 3"
              strokeLinecap="round"
            />
            <polygon points="-5,-4 5,0 -5,4" fill="#0284c7" transform="translate(198, 110) rotate(82)" />
            <text x={130} y={182} textAnchor="middle" fill="#0f172a" fontSize={12} fontWeight={800}>
              {palmLabel} • {sideLabel}
            </text>
            {isHoldOrLower && (
              <HoldPulseTarget
                pt={{ x: wrist.x + 36, y: wrist.y - 18 }}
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
            <ActiveOrMutedLimb p1={forearmStart} p2={wrist} active width={15} limbKind="arm" showEndpointDot={false} />
            {/* 3D Caramel Otter Palm with Glossy Rose Cushion */}
            <circle cx={fingerBase.x - 4} cy={fingerBase.y + 4} r={22} fill={EMERALD_LIGHT} fillOpacity={0.22} />
            <circle cx={fingerBase.x - 4} cy={fingerBase.y + 4} r={19.5} fill="url(#coachFurLimbGrad)" stroke={OTTER_FUR_3D_DARK} strokeWidth={1.6} filter="url(#coachSoftDrop)" />
            <ellipse cx={fingerBase.x - 3} cy={fingerBase.y + 5} rx={10.5} ry={8.5} fill={OTTER_PAD_ROSE} />
            <ellipse cx={fingerBase.x - 6} cy={fingerBase.y + 2} rx={3.6} ry={2.2} fill={OTTER_PAD_ROSE_HIGHLIGHT} opacity={0.8} />
            {/* 3D Shaded Index Finger & Thumb */}
            <ActiveOrMutedLimb p1={fingerBase} p2={{ x: wrist.x + 50, y: wrist.y - 18 }} p3={indexTip} active width={9.5} limbKind="finger" />
            <ActiveOrMutedLimb p1={{ x: wrist.x + 18, y: wrist.y + 10 }} p2={{ x: wrist.x + 48, y: wrist.y + 14 }} p3={thumbTip} active width={9.5} limbKind="finger" />
            {/* Pinch Star */}
            {frame.motionProgress > 0.78 && (
              <circle cx={(indexTip.x + thumbTip.x) / 2} cy={(indexTip.y + thumbTip.y) / 2} r={12} fill={EMERALD} fillOpacity={0.35} stroke={EMERALD_DARK} strokeWidth={2.5} />
            )}
            <text x={130} y={188} textAnchor="middle" fill="#0f172a" fontSize={12} fontWeight={800}>
              {frame.motionProgress > 0.75 ? 'จีบนิ้วโป้ง-ชี้' : 'กางนิ้วออก'} • {sideLabel}
            </text>
            {isHoldOrLower && (
              <HoldPulseTarget
                pt={{ x: wrist.x + 68, y: wrist.y - 6 }}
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

      // WRIST EXTENSION & FINGER SPREAD (3D Sculpted Doctor Otter Paw)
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
          {/* 3D Doctor White Lab-Coat Forearm */}
          <ActiveOrMutedLimb p1={{ x: 36, y: 158 }} p2={wristJoint} active width={16} limbKind="arm" showEndpointDot={false} />
          {/* Dashed Target Ghost Paw Silhouette */}
          <g transform={`translate(${palmOrigin.x}, ${palmOrigin.y}) rotate(${-targetWristTilt})`} opacity={0.38}>
            <rect x={4} y={-22} width={58} height={44} rx={20} fill="none" stroke={EMERALD_DARK} strokeWidth={2.5} strokeDasharray="5 3" />
          </g>
          {/* Active Articulated 3D Doctor Otter Paw (Pivots & Spreads at Wrist!) */}
          <g transform={`translate(${palmOrigin.x}, ${palmOrigin.y}) rotate(${90 - wristTiltDeg}) scale(${spreadScaleX.toFixed(3)}, ${spreadScaleY.toFixed(3)})`}>
            <ellipse cx={0} cy={-38} rx={30} ry={34} fill={EMERALD_LIGHT} fillOpacity={0.20} stroke={EMERALD} strokeWidth={1.6} strokeOpacity={0.68} />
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
          {isMoving && (
            <DirectionalArrow
              from={{ x: 164, y: 132 }}
              to={{ x: 152, y: 66 }}
              bulge={18}
            />
          )}
          <text x={124} y={188} textAnchor="middle" fill="#0f172a" fontSize={10.8} fontWeight={800}>
            {spreadRatio > 0.5 ? 'กระดกข้อมือ + กาง 5 นิ้ว' : 'ผ่อนข้อมือ / กำหลวมๆ'} • {sideLabel}
          </text>
          {isHoldOrLower && (
            <HoldPulseTarget
              pt={{ x: 146, y: 80 }}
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

    // 3. SIT-TO-STAND OR SEATED KNEE EXTENSION / TRUNK REACH (#10, #14, #15)
    if (kind === 'sit_to_stand' || kind === 'knee_extension' || kind === 'trunk_reach') {
      const chairX = 88;
      if (kind === 'sit_to_stand') {
        const standT = frame.motionProgress;
        const hip = { x: lerp(96, 134, standT), y: lerp(136, 114, standT) };
        const leanForward = standT < 0.45 ? standT * 18 : lerp(8, 0, (standT - 0.45) / 0.55);
        const shoulder = { x: hip.x + leanForward, y: hip.y - 52 };
        const knee = { x: lerp(136, 136, standT), y: lerp(142, 160, standT) };
        const ankle = { x: 134, y: 202 };
        const hand = { x: shoulder.x + lerp(28, 10, standT), y: shoulder.y + lerp(26, 48, standT) };

        const trunkAngleDeg = (Math.atan2(shoulder.x - hip.x, hip.y - shoulder.y) * 180) / Math.PI;
        return (
          <g data-testid="mascot-coach-character">
            <ellipse cx={112} cy={206} rx={62} ry={8} fill="url(#coachFloorGrad)" />
            {/* 3D Brushed Clinical Chair */}
            <path d="M 62 78 L 68 142 L 118 142 L 118 202 M 68 142 L 68 202" fill="none" stroke="url(#coachChairFrameGrad)" strokeWidth={6.5} strokeLinecap="round" strokeLinejoin="round" />
            <rect x={68} y={136} width={52} height={8} rx={4} fill="#cbd5e1" stroke="#64748b" strokeWidth={1.5} />
            <Otter3DTail x={hip.x - 10} y={hip.y + 8} flipX={true} rotateDeg={-10} scale={0.84} />
            <ActiveOrMutedLimb p1={hip} p2={knee} p3={ankle} active width={15.5} limbKind="leg" flipFoot={true} />
            {/* Real Pixar 3D 3/4-Right Doctor Lab-Coat Torso dynamically tilting with trunk */}
            <Otter3DTorso
              cx={hip.x + 2}
              topY={hip.y - 75}
              width={62}
              height={96}
              rotateDeg={trunkAngleDeg}
              pivotY={hip.y}
              variant="side"
            />
            <MascotOtterHeadSide cx={shoulder.x + 2} cy={shoulder.y - 25} scale={1.04} />
            <ActiveOrMutedLimb p1={{ x: shoulder.x - 10, y: shoulder.y + 8 }} p2={lerpPt({ x: shoulder.x - 8, y: shoulder.y + 8 }, hand, 0.5)} p3={{ x: hand.x - 4, y: hand.y - 8 }} active={false} width={11.5} limbKind="arm" />
            {isMoving && <DirectionalArrow from={{ x: 112, y: 120 }} to={{ x: 148, y: 58 }} bulge={-16} />}
            {isHoldOrLower && (
              <HoldPulseTarget
                pt={{ x: shoulder.x, y: shoulder.y - 36 }}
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

      // Seated Knee Extension / Trunk Reach
      const hip = { x: 100, y: 132 };
      const trunkLeanDeg = kind === 'trunk_reach' ? 35 * frame.motionProgress : 4;
      const shoulder = {
        x: hip.x + Math.sin((trunkLeanDeg * Math.PI) / 180) * 52,
        y: hip.y - Math.cos((trunkLeanDeg * Math.PI) / 180) * 52,
      };
      const knee = { x: 142, y: 136 };
      const ankleAngle = kind === 'knee_extension' ? lerp(8, 86, frame.motionProgress) : 8;
      const ankle = polarPt(knee, 46, ankleAngle);
      const reachHand =
        kind === 'trunk_reach'
          ? { x: shoulder.x + lerp(18, 62, frame.motionProgress), y: shoulder.y + lerp(28, 12, frame.motionProgress) }
          : { x: hip.x + 18, y: hip.y - 6 };

      return (
        <g data-testid="mascot-coach-character">
          <ellipse cx={120} cy={206} rx={68} ry={8} fill="url(#coachFloorGrad)" />
          {/* 3D Brushed Clinical Chair */}
          <path d={`M ${chairX - 24} 78 L ${chairX - 18} 142 L 136 142 L 136 202 M ${chairX - 18} 142 L ${chairX - 18} 202`} fill="none" stroke="url(#coachChairFrameGrad)" strokeWidth={6.5} strokeLinecap="round" strokeLinejoin="round" />
          <rect x={chairX - 18} y={136} width={68} height={8} rx={4} fill="#cbd5e1" stroke="#64748b" strokeWidth={1.5} />
          <Otter3DTail x={hip.x - 10} y={hip.y + 8} flipX={true} rotateDeg={-10} scale={0.84} />
          <ActiveOrMutedLimb
            p1={hip}
            p2={knee}
            p3={ankle}
            active={kind === 'knee_extension'}
            width={15.5}
            limbKind="leg"
            flipFoot={true}
            footTiltDeg={kind === 'knee_extension' ? -frame.motionProgress * 54 : 0}
          />
          <Otter3DTorso
            cx={hip.x + 2}
            topY={hip.y - 75}
            width={62}
            height={96}
            rotateDeg={trunkLeanDeg}
            pivotY={hip.y}
            variant="side"
          />
          <MascotOtterHeadSide cx={shoulder.x + 2} cy={shoulder.y - 24} scale={1.04} />
          <ActiveOrMutedLimb
            p1={{ x: shoulder.x - 10, y: shoulder.y + 8 }}
            p2={lerpPt({ x: shoulder.x - 8, y: shoulder.y + 8 }, reachHand, 0.5)}
            p3={reachHand}
            active={kind === 'trunk_reach'}
            width={11.5}
            limbKind="arm"
          />
          {kind === 'trunk_reach' && <TargetStarBadge x={218} y={88} />}
          {kind === 'knee_extension' && isMoving && (
            <DirectionalArrow from={{ x: 146, y: 184 }} to={{ x: 194, y: 140 }} bulge={16} />
          )}
          {isHoldOrLower && (
            <HoldPulseTarget
              pt={kind === 'knee_extension' ? ankle : reachHand}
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

    // 4. FRONT MIRROR FULL-BODY VIEW (All remaining shoulder, elbow, clasped, neck, shrug, leg exercises)
    const cx = 130;
    const isLeftArm = activeLeft;
    const isRightArm = activeRight;
    const linearOrWave = isManual ? frame.motionProgress : Math.sin(frame.motionProgress * Math.PI);
    const shoulderLiftLeft =
      kind === 'shoulder_shrug_roll' ? linearOrWave * 14 : 0;
    const shoulderLiftRight =
      kind === 'shoulder_shrug_roll' ? linearOrWave * 14 : 0;
    const neckTiltDeg =
      kind === 'neck_tilt'
        ? linearOrWave * (resolvedSide === 'LEFT' ? -30 : 30)
        : 0;
    const neckShiftX =
      kind === 'neck_turn'
        ? linearOrWave * (resolvedSide === 'LEFT' ? -10 : 10)
        : 0;

    const ls: Pt = { x: cx - 20, y: 69 - shoulderLiftLeft };
    const rs: Pt = { x: cx + 20, y: 69 - shoulderLiftRight };

    // Rest arm poses (Pixar-proportioned doctor sleeves reaching coat pocket height)
    const lowerBodyRestSplay = kind === 'knee_lift' || kind === 'hip_abduction' ? 8 : 0;
    let leftElbow = { x: ls.x - 7 - lowerBodyRestSplay * 0.5, y: ls.y + 26 };
    let leftWrist = { x: ls.x - 9 - lowerBodyRestSplay, y: ls.y + 50 };
    let rightElbow = { x: rs.x + 7 + lowerBodyRestSplay * 0.5, y: rs.y + 26 };
    let rightWrist = { x: rs.x + 9 + lowerBodyRestSplay, y: rs.y + 50 };

    let targetGhostLeft: [Pt, Pt, Pt] | null = null;
    let targetGhostRight: [Pt, Pt, Pt] | null = null;
    let activeEndpoint: Pt = rs;
    let arrowFrom: Pt | null = null;
    let arrowTo: Pt | null = null;

    if (kind === 'shoulder_flexion') {
      const t = frame.motionProgress;
      const liftY = lerp(50, -52, t);
      const midY = lerp(26, -26, t);
      if (isLeftArm) {
        leftElbow = { x: ls.x - 4, y: ls.y + midY };
        leftWrist = { x: ls.x - 5, y: ls.y + liftY };
        targetGhostLeft = [ls, { x: ls.x - 4, y: ls.y - 26 }, { x: ls.x - 5, y: ls.y - 52 }];
        arrowFrom = { x: ls.x - 8, y: ls.y + 46 };
        arrowTo = { x: ls.x - 5, y: ls.y - 48 };
        activeEndpoint = leftWrist;
      }
      if (isRightArm) {
        rightElbow = { x: rs.x + 4, y: rs.y + midY };
        rightWrist = { x: rs.x + 5, y: rs.y + liftY };
        targetGhostRight = [rs, { x: rs.x + 4, y: rs.y - 26 }, { x: rs.x + 5, y: rs.y - 52 }];
        arrowFrom = { x: rs.x + 8, y: rs.y + 46 };
        arrowTo = { x: rs.x + 5, y: rs.y - 48 };
        activeEndpoint = rightWrist;
      }
    } else if (kind === 'scap_protract' || kind === 'clasped_forward_push') {
      const t = frame.motionProgress;
      if (kind === 'clasped_forward_push') {
        const pushPt = { x: cx, y: lerp(92, 74, t) };
        leftElbow = { x: ls.x - 6, y: lerp(94, 82, t) };
        rightElbow = { x: rs.x + 6, y: lerp(94, 82, t) };
        leftWrist = { x: pushPt.x - 4, y: pushPt.y };
        rightWrist = { x: pushPt.x + 4, y: pushPt.y };
        targetGhostLeft = [ls, { x: ls.x - 6, y: 82 }, { x: cx - 4, y: 74 }];
        targetGhostRight = [rs, { x: rs.x + 6, y: 82 }, { x: cx + 4, y: 74 }];
        activeEndpoint = pushPt;
      } else {
        if (isLeftArm) {
          leftElbow = { x: ls.x - 4, y: lerp(ls.y + 26, ls.y + 12, t) };
          leftWrist = { x: ls.x - 2, y: lerp(ls.y + 50, ls.y + 16, t) };
          targetGhostLeft = [ls, { x: ls.x - 4, y: ls.y + 12 }, { x: ls.x - 2, y: ls.y + 16 }];
          activeEndpoint = leftWrist;
        }
        if (isRightArm) {
          rightElbow = { x: rs.x + 4, y: lerp(rs.y + 26, rs.y + 12, t) };
          rightWrist = { x: rs.x + 2, y: lerp(rs.y + 50, rs.y + 16, t) };
          targetGhostRight = [rs, { x: rs.x + 4, y: rs.y + 12 }, { x: rs.x + 2, y: rs.y + 16 }];
          activeEndpoint = rightWrist;
        }
      }
    } else if (kind === 'shoulder_abduction') {
      const maxAbd = Math.min(168, Math.max(45, targetRom));
      const ang = maxAbd * frame.motionProgress;
      if (isLeftArm) {
        leftElbow = polarPt(ls, 27, -ang - 8);
        leftWrist = polarPt(leftElbow, 25, -ang - 8);
        const ge = polarPt(ls, 27, -maxAbd - 8);
        const gw = polarPt(ge, 25, -maxAbd - 8);
        targetGhostLeft = [ls, ge, gw];
        arrowFrom = polarPt(ls, 52, -12);
        arrowTo = gw;
        activeEndpoint = leftWrist;
      }
      if (isRightArm) {
        rightElbow = polarPt(rs, 27, ang + 8);
        rightWrist = polarPt(rightElbow, 25, ang + 8);
        const ge = polarPt(rs, 27, maxAbd + 8);
        const gw = polarPt(ge, 25, maxAbd + 8);
        targetGhostRight = [rs, ge, gw];
        arrowFrom = polarPt(rs, 52, 12);
        arrowTo = gw;
        activeEndpoint = rightWrist;
      }
    } else if (kind === 'elbow_flexion') {
      const curlT = frame.motionProgress;
      if (isLeftArm) {
        leftElbow = { x: ls.x - 6, y: ls.y + 28 };
        const faAng = lerp(-8, -144, curlT);
        leftWrist = polarPt(leftElbow, 26, faAng);
        const gw = polarPt(leftElbow, 26, -144);
        targetGhostLeft = [ls, leftElbow, gw];
        arrowFrom = polarPt(leftElbow, 26, -12);
        arrowTo = gw;
        activeEndpoint = leftWrist;
      }
      if (isRightArm) {
        rightElbow = { x: rs.x + 6, y: rs.y + 28 };
        const faAng = lerp(8, 144, curlT);
        rightWrist = polarPt(rightElbow, 26, faAng);
        const gw = polarPt(rightElbow, 26, 144);
        targetGhostRight = [rs, rightElbow, gw];
        arrowFrom = polarPt(rightElbow, 26, 12);
        arrowTo = gw;
        activeEndpoint = rightWrist;
      }
    } else if (kind === 'shoulder_rotation') {
      const rotT = frame.motionProgress;
      if (isLeftArm) {
        leftElbow = { x: ls.x - 9, y: ls.y + 27 };
        const rotAng = lerp(-90, -158, rotT);
        leftWrist = polarPt(leftElbow, 26, rotAng);
        const gw = polarPt(leftElbow, 26, -158);
        targetGhostLeft = [ls, leftElbow, gw];
        arrowFrom = polarPt(leftElbow, 26, -92);
        arrowTo = gw;
        activeEndpoint = leftWrist;
      }
      if (isRightArm) {
        rightElbow = { x: rs.x + 9, y: rs.y + 27 };
        const rotAng = lerp(90, 158, rotT);
        rightWrist = polarPt(rightElbow, 26, rotAng);
        const gw = polarPt(rightElbow, 26, 158);
        targetGhostRight = [rs, rightElbow, gw];
        arrowFrom = polarPt(rightElbow, 26, 92);
        arrowTo = gw;
        activeEndpoint = rightWrist;
      }
    } else if (kind === 'hand_to_head') {
      const t = frame.motionProgress;
      if (isLeftArm) {
        const tgtE = { x: ls.x - 28, y: 48 };
        const tgtW = { x: cx - 10, y: 20 };
        leftElbow = lerpPt(leftElbow, tgtE, t);
        leftWrist = lerpPt(leftWrist, tgtW, t);
        targetGhostLeft = [ls, tgtE, tgtW];
        arrowFrom = { x: ls.x - 12, y: 120 };
        arrowTo = tgtW;
        activeEndpoint = leftWrist;
      }
      if (isRightArm) {
        const tgtE = { x: rs.x + 28, y: 48 };
        const tgtW = { x: cx + 10, y: 20 };
        rightElbow = lerpPt(rightElbow, tgtE, t);
        rightWrist = lerpPt(rightWrist, tgtW, t);
        targetGhostRight = [rs, tgtE, tgtW];
        arrowFrom = { x: rs.x + 12, y: 120 };
        arrowTo = tgtW;
        activeEndpoint = rightWrist;
      }
    } else if (kind === 'cross_body_reach') {
      const t = frame.motionProgress;
      if (isLeftArm) {
        const tgtE = { x: cx - 2, y: 80 };
        const tgtW = { x: rs.x + 6, y: 66 };
        leftElbow = lerpPt(leftElbow, tgtE, t);
        leftWrist = lerpPt(leftWrist, tgtW, t);
        targetGhostLeft = [ls, tgtE, tgtW];
        arrowFrom = { x: ls.x - 10, y: 120 };
        arrowTo = tgtW;
        activeEndpoint = leftWrist;
      }
      if (isRightArm) {
        const tgtE = { x: cx + 2, y: 80 };
        const tgtW = { x: ls.x - 6, y: 66 };
        rightElbow = lerpPt(rightElbow, tgtE, t);
        rightWrist = lerpPt(rightWrist, tgtW, t);
        targetGhostRight = [rs, tgtE, tgtW];
        arrowFrom = { x: rs.x + 10, y: 120 };
        arrowTo = tgtW;
        activeEndpoint = rightWrist;
      }
    } else if (kind === 'clasped_arm_raise') {
      const t = frame.motionProgress;
      const claspPeak = { x: cx, y: 16 };
      const claspRest = { x: cx, y: 118 };
      const claspCur = lerpPt(claspRest, claspPeak, t);
      leftElbow = lerpPt({ x: ls.x - 14, y: 94 }, { x: ls.x - 14, y: 40 }, t);
      rightElbow = lerpPt({ x: rs.x + 14, y: 94 }, { x: rs.x + 14, y: 40 }, t);
      leftWrist = { x: claspCur.x - 4, y: claspCur.y };
      rightWrist = { x: claspCur.x + 4, y: claspCur.y };
      targetGhostLeft = [ls, { x: ls.x - 14, y: 40 }, { x: claspPeak.x - 4, y: claspPeak.y }];
      targetGhostRight = [rs, { x: rs.x + 14, y: 40 }, { x: claspPeak.x + 4, y: claspPeak.y }];
      arrowFrom = claspRest;
      arrowTo = claspPeak;
      activeEndpoint = claspCur;
    } else if (kind === 'neck_tilt' || kind === 'neck_turn') {
      activeEndpoint = { x: cx, y: 36 };
    } else if (kind === 'shoulder_shrug_roll') {
      activeEndpoint = isLeftArm ? ls : rs;
    } else if (kind === 'knee_lift') {
      activeEndpoint = { x: cx + (isLeftArm ? -20 : 20), y: 146 };
    } else if (kind === 'hip_abduction') {
      activeEndpoint = { x: cx + (isLeftArm ? -44 : 44), y: 192 };
    } else if (kind === 'heel_toe_raise') {
      activeEndpoint = { x: cx, y: 196 };
    }

    return (
      <g>
        <FrontStandingBase
          cx={cx}
          headTiltDeg={neckTiltDeg}
          neckTurnShiftX={neckShiftX}
          shoulderLiftLeft={shoulderLiftLeft}
          shoulderLiftRight={shoulderLiftRight}
          leftHipHighlight={
            (kind === 'knee_lift' || kind === 'hip_abduction' || kind === 'heel_toe_raise') &&
            isLeftArm
          }
          rightHipHighlight={
            (kind === 'knee_lift' || kind === 'hip_abduction' || kind === 'heel_toe_raise') &&
            isRightArm
          }
          leftKneeLift={kind === 'knee_lift' && isLeftArm ? 34 * frame.motionProgress : 0}
          rightKneeLift={kind === 'knee_lift' && isRightArm ? 34 * frame.motionProgress : 0}
          leftLegOutDeg={kind === 'hip_abduction' && isLeftArm ? 36 * frame.motionProgress : 0}
          rightLegOutDeg={kind === 'hip_abduction' && isRightArm ? 36 * frame.motionProgress : 0}
          tiptoeLift={kind === 'heel_toe_raise' ? 12 * frame.motionProgress : 0}
        />

        {targetGhostLeft && (
          <TargetGhostLimb p1={targetGhostLeft[0]} p2={targetGhostLeft[1]} p3={targetGhostLeft[2]} />
        )}
        {targetGhostRight && (
          <TargetGhostLimb p1={targetGhostRight[0]} p2={targetGhostRight[1]} p3={targetGhostRight[2]} />
        )}

        <ActiveOrMutedLimb
          p1={ls}
          p2={leftElbow}
          p3={leftWrist}
          active={
            kind !== 'neck_tilt' &&
            kind !== 'neck_turn' &&
            kind !== 'knee_lift' &&
            kind !== 'hip_abduction' &&
            kind !== 'heel_toe_raise' &&
            isLeftArm
          }
          width={12.5}
          limbKind="arm"
          mirrorPaw={false}
        />
        <ActiveOrMutedLimb
          p1={rs}
          p2={rightElbow}
          p3={rightWrist}
          active={
            kind !== 'neck_tilt' &&
            kind !== 'neck_turn' &&
            kind !== 'knee_lift' &&
            kind !== 'hip_abduction' &&
            kind !== 'heel_toe_raise' &&
            isRightArm
          }
          width={12.5}
          limbKind="arm"
          mirrorPaw={true}
        />

        {kind === 'clasped_arm_raise' && (
          <circle
            cx={(leftWrist.x + rightWrist.x) / 2}
            cy={leftWrist.y}
            r={9}
            fill={EMERALD}
            fillOpacity={0.25}
            stroke={EMERALD_DARK}
            strokeWidth={2}
          />
        )}

        {isMoving && arrowFrom && arrowTo && (
          <DirectionalArrow from={arrowFrom} to={arrowTo} bulge={isLeftArm && !isRightArm ? 18 : -18} />
        )}

        {isHoldOrLower && (
          <HoldPulseTarget
            pt={activeEndpoint}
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

  return (
    <div
      data-testid="animated-rehab-coach-model"
      data-coach-phase={frame.phase}
      data-render-style="3d"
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
          <radialGradient id="coachFloorGrad" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#0f4c81" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#0f4c81" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="coachFurLimbGrad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#d9b086" />
            <stop offset="55%" stopColor="#b88b62" />
            <stop offset="100%" stopColor="#855a39" />
          </linearGradient>
          <linearGradient id="coachChairFrameGrad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#94a3b8" />
            <stop offset="100%" stopColor="#475569" />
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

        {renderScene()}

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
        cycleElapsedSec={elapsedSec}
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
          cycleElapsedSec={elapsedSec}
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
              น้องหมอเทคสาธิต 60FPS ({cleanPhaseLabel})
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
            cycleElapsedSec={elapsedSec}
            className="w-full h-full"
          />
        </div>
      </div>
    </div>
  );
}
