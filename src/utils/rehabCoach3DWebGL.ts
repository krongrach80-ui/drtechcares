import type { ExerciseSideCode } from '@drtechcares/pose-engine';

/**
 * Unified 520x600 virtual stage for the 60-120 FPS GPU WebGL Doctor Otter Rehab Coach.
 * The 432x576 Pixar 3D rig textures sit cleanly at (44..476, 16..592), giving 44px horizontal
 * wing clearance on both sides and 16px overhead headroom so outstretched arms never clip.
 */
export const COACH_FLUID_STAGE_W = 520;
export const COACH_FLUID_STAGE_H = 620;
export const COACH_RIG_TEX_W = 432;
export const COACH_RIG_TEX_H = 576;
export const COACH_RIG_OFF_X = 44;
export const COACH_RIG_OFF_Y = 36;
export const COACH_FLUID_TARGET_FPS = 120;
export const COACH_FLUID_RIG_VERSION = '20261216v27';

export type FluidCoachMotionKind =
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

const withRigVer = (p: string): string => `${p}?v=${COACH_FLUID_RIG_VERSION}`;

export const COACH_3D_RIG_ASSETS = {
  neutralFront: withRigVer('/mascot/coach3d/poses/neutral_front.webp'),
  neutralSide: withRigVer('/mascot/coach3d/poses/neutral_side.webp'),
  bodyFrontClean: withRigVer('/mascot/coach3d/rig/body_front_clean.webp'),
  bodyFrontNoRarm: withRigVer('/mascot/coach3d/rig/body_front_no_rarm.webp'),
  bodyFrontNoLarm: withRigVer('/mascot/coach3d/rig/body_front_no_larm.webp'),
  bodySideClean: withRigVer('/mascot/coach3d/rig/body_side_clean.webp'),
  armFrontRestR: withRigVer('/mascot/coach3d/rig/arm_front_rest_r.webp'),
  armFrontAbdR: withRigVer('/mascot/coach3d/rig/arm_front_abd_r.webp'),
  armFrontSleeveR: withRigVer('/mascot/coach3d/rig/arm_front_sleeve_r.webp'),
  pawFront3d: withRigVer('/mascot/coach3d/rig/paw_front_3d.webp'),
  pawBack3d: withRigVer('/mascot/coach3d/rig/paw_back_3d.webp'),
  armSideRest: withRigVer('/mascot/coach3d/rig/arm_side_rest.webp'),
  armSideFlex180: withRigVer('/mascot/coach3d/rig/arm_side_flex180.webp'),
  bodyFrontNoLleg: withRigVer('/mascot/coach3d/rig/body_front_no_lleg.webp'),
  legFrontLeft: withRigVer('/mascot/coach3d/rig/leg_front_left.webp'),
  bodyFrontNoRleg: withRigVer('/mascot/coach3d/rig/body_front_no_rleg.webp'),
  legFrontRight: withRigVer('/mascot/coach3d/rig/leg_front_right.webp'),
  bodySitNoFleg: withRigVer('/mascot/coach3d/rig/body_sit_no_fleg.webp'),
  legSitFront: withRigVer('/mascot/coach3d/rig/leg_sit_front.webp'),
} as const;

export type CoachRigTexKey = keyof typeof COACH_3D_RIG_ASSETS;

export interface Vec2 {
  x: number;
  y: number;
}

export interface ArmBoneChain {
  S: Vec2;
  E: Vec2;
  W: Vec2;
}

export interface FluidMotionContext {
  phase?: 'prepare' | 'move' | 'hold' | 'lower';
  /** 0..1 progress inside the current phase */
  phaseProgress?: number;
  /** -1..+1 signed motion velocity (+ on lift, - on lower, 0 at rest/hold) */
  velocity?: number;
}

export interface FluidBodyCoupling {
  /** Upward clavicle/collar elevation (px) synced 1:1 with left/right overhead arm lifts */
  clavicleLiftL: number;
  clavicleLiftR: number;
  /** Subtle chest/sternum elevation (+ proud expansion at peak, - anticipation inhale dip) */
  chestLiftPx: number;
  /** Organic spinal counter-balance tilt (deg) reacting to single-arm lifts & reaches */
  spineCounterDeg: number;
  /** Delayed white lab-coat hem inertia sway (px) */
  coatHemSwayPx: number;
  /** Adorable subtle ear perk (0..1) on peak hold & rep completion */
  earPerk: number;
  /** Living biological eyelid blink closure (0 = open, 1 = closed) */
  eyeBlink: number;
  /** Gentle joyful lower-cheek smile crinkle (0..1) during hold & completion */
  eyeSmile: number;
  /** Subtle living gaze shift (-1..+1) tracking active arm or neck turn lead */
  eyeLookX: number;
  eyeLookY: number;
  /** Grounded horizontal center-of-mass shift (px) for floor shadow sync */
  weightShiftX: number;
}

export interface FluidArmRenderCmd {
  texA: CoachRigTexKey;
  srcA: ArmBoneChain;
  texB: CoachRigTexKey;
  srcB: ArmBoneChain;
  dst: ArmBoneChain;
  /** 0 = 100% texA, 1 = 100% texB */
  morphT: number;
  /** Optional symmetry axis in 432x576 rig space (216 for mirrored left arm on front view) */
  mirrorRigX?: number;
  /** Subtle 3D perspective studio key-light multiplier (0.92..1.08) */
  lightMul?: number;
}

export interface FluidPawRenderCmd {
  tex: 'pawFront3d' | 'pawBack3d';
  /** Wrist cuff attachment center in 432x576 rig space */
  wristPt: Vec2;
  /** Forearm axis angle in radians (0 = +X right, -pi/2 = up) */
  forearmRad: number;
  /** Additional wrist hinge angle in degrees (negative = cock wrist UP) */
  wristBendDeg: number;
  /** Scale of 256x256 paw texture into 432x576 rig space (~0.35 = ~90px paw) */
  scale: number;
  /** Cross-palm width scale (for 3D forearm pronation/supination roll) */
  rollScaleX: number;
  /** Action mode for 16x16 vertex-level finger deformation */
  fingerMode: 'none' | 'wrist_spread' | 'thumb_pinch';
  /** 0..1 continuous finger articulation progress */
  fingerProgress: number;
  /** Mirror horizontally around FRONT_CX (216) for LEFT side */
  mirrorRigX?: number;
  /** Subtle 3D perspective studio key-light multiplier (0.90..1.08) */
  lightMul?: number;
}

export interface FluidPoseRenderPlan {
  bodyTex: CoachRigTexKey;
  mirrorStageX: boolean;
  arms: FluidArmRenderCmd[];
  paws?: FluidPawRenderCmd[];
  leg?: {
    tex: CoachRigTexKey;
    mode: 'knee_lift' | 'hip_abduction' | 'knee_extension';
    side: 'left' | 'right';
    progress: number;
    softFadeTopStageY: [number, number];
  };
  /** Optional body transform parameters */
  bodyMode:
    | 'idle'
    | 'neck_tilt'
    | 'neck_turn'
    | 'shoulder_shrug_roll'
    | 'heel_toe_raise'
    | 'sit_to_stand'
    | 'trunk_reach'
    | 'balance_sway';
  bodyParam: number;
  bodyParam2?: number;
  headGlanceDeg: number;
  isSideView: boolean;
  /** Whole-body Pixar biomechanical coupling, facial expression, and secondary motion */
  coupling: FluidBodyCoupling;
}

const DEG2RAD = Math.PI / 180;
const FRONT_CX = 216;

// Pixel-verified 2-bone rest skeletons in 432x576 rig texture coordinates
export const SRC_ARM_FRONT_REST_R: ArmBoneChain = {
  S: { x: 278, y: 198 },
  E: { x: 302, y: 278 },
  W: { x: 325, y: 376 },
};

export const SRC_ARM_FRONT_ABD_R: ArmBoneChain = {
  S: { x: 278, y: 198 },
  E: { x: 324, y: 174 },
  W: { x: 368, y: 118 },
};

export const SRC_ARM_SIDE_REST: ArmBoneChain = {
  S: { x: 152, y: 200 },
  E: { x: 128, y: 286 },
  W: { x: 124, y: 388 },
};

export const SRC_ARM_SIDE_FLEX180: ArmBoneChain = {
  S: { x: 152, y: 200 },
  E: { x: 126, y: 134 },
  W: { x: 105, y: 58 },
};

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function quintic01(edge0: number, edge1: number, x: number): number {
  const denom = edge1 - edge0;
  if (Math.abs(denom) < 1e-6) return x >= edge1 ? 1 : 0;
  const t = clamp01((x - edge0) / denom);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function wrapPi(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function rotate2D(x: number, y: number, cx: number, cy: number, rad: number): [number, number] {
  if (Math.abs(rad) < 1e-6) return [x, y];
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const dx = x - cx;
  const dy = y - cy;
  return [cx + dx * c - dy * s, cy + dx * s + dy * c];
}

function fk2Bone(S: Vec2, ang1Deg: number, L1: number, ang2Deg: number, L2: number): ArmBoneChain {
  const r1 = ang1Deg * DEG2RAD;
  const r2 = ang2Deg * DEG2RAD;
  const E = { x: S.x + Math.cos(r1) * L1, y: S.y + Math.sin(r1) * L1 };
  const W = { x: E.x + Math.cos(r2) * L2, y: E.y + Math.sin(r2) * L2 };
  return { S, E, W };
}

function quadBezierPt(p0: Vec2, p1: Vec2, p2: Vec2, t: number): Vec2 {
  const u = 1 - t;
  return {
    x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x,
    y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y,
  };
}

/**
 * Natural Pixar biological blink curve (0 = wide open, 1 = closed).
 * Rapid 55ms close, soft 25ms kiss, silky 115ms open; includes occasional cute double-blink every ~11.4s.
 */
export function computeNaturalBlink(elapsedSec: number): number {
  const safeT = Math.max(0, elapsedSec);
  const pulseAt = (localT: number): number => {
    if (localT < 0 || localT > 0.2) return 0;
    if (localT < 0.058) return quintic01(0, 0.058, localT);
    if (localT < 0.084) return 1;
    return 1 - quintic01(0.084, 0.2, localT);
  };
  const primary = pulseAt((safeT + 1.35) % 3.85);
  const dblCycle = (safeT + 4.9) % 11.4;
  const secondary = dblCycle < 0.55 ? pulseAt(dblCycle - 0.26) * 0.92 : 0;
  return Math.max(primary, secondary);
}

interface BiomechanicalEnvelope {
  /** Base clamped 0..1 progress */
  t: number;
  /** Shoulder/clavicle/gaze leading channel (initiates lift slightly ahead of elbow) */
  tLead: number;
  /** Upper-arm driving channel with subtle spring-damped arrival settle on hold */
  tUpper: number;
  /** Forearm trailing channel (creates fluid S-curve follow-through & cushioned gravity return) */
  tForearm: number;
  /** Distal wrist/finger trailing channel */
  tWrist: number;
  /** Pre-launch anticipation bell (0..1 during final 35% of prepare phase) */
  anticipation: number;
  /** Alive isometric micro-poise oscillation during peak hold (-1..+1) */
  holdPoise: number;
  /** Signed movement speed (-1..+1) */
  vel: number;
  /** Warm celebratory smile factor during hold & early lower (0..1) */
  smile: number;
  /** Adorable ear perk on peak hold & completion (0..1) */
  earPerk: number;
}

/**
 * 12-Principles-of-Animation Biomechanical Timing Envelope:
 * Adds anticipation dip, shoulder-lead -> forearm-lag overlapping action, subtle spring arrival settle,
 * and alive isometric hold breathing when live phase context is provided — while remaining 100% exact
 * and deterministic when scrubbing manually (`ctx` omitted).
 */
export function computeBiomechanicalEnvelope(
  rawProgress: number,
  elapsedSec: number,
  ctx?: FluidMotionContext,
): BiomechanicalEnvelope {
  const t = clamp01(rawProgress);
  if (!ctx || !ctx.phase) {
    return {
      t,
      tLead: t,
      tUpper: t,
      tForearm: t,
      tWrist: t,
      anticipation: 0,
      holdPoise: 0,
      vel: 0,
      smile: quintic01(0.75, 1.0, t) * 0.55,
      earPerk: quintic01(0.75, 1.0, t) * 0.65,
    };
  }
  const p = clamp01(ctx.phaseProgress ?? 0);
  const vel = Math.max(-1, Math.min(1, ctx.velocity ?? 0));

  // Pre-launch anticipation breath-in during last 36% of 'prepare'
  const anticipation =
    ctx.phase === 'prepare' && p > 0.64
      ? Math.sin(((p - 0.64) / 0.36) * Math.PI)
      : 0;

  // Gentle biomechanically damped spring settle right as limb lands at peak ('hold' first 32%)
  const settleImpulse =
    ctx.phase === 'hold' && p < 0.34
      ? Math.exp(-p * 11.5) * Math.sin(p * 26.0) * 0.019
      : 0;

  // Alive isometric poise during hold so the character breathes naturally instead of freezing like a JPG
  const holdPoise =
    ctx.phase === 'hold'
      ? Math.sin(elapsedSec * 3.1) * (0.45 + 0.55 * Math.sin(p * Math.PI))
      : 0;

  // Soft landing cushion right at the bottom of 'lower'
  const lowerCushion =
    ctx.phase === 'lower' && p > 0.72
      ? Math.sin(((p - 0.72) / 0.28) * Math.PI) * 0.012
      : 0;

  // Overlapping kinematic chain: shoulder leads -> upper arm drives -> forearm trails -> wrist settles!
  const tLead = clamp01(t + vel * 0.058 + settleImpulse * 0.5);
  const tUpper = clamp01(t + settleImpulse + holdPoise * 0.008 - lowerCushion);
  const tForearm = clamp01(t - vel * 0.086 + settleImpulse * 1.35 + holdPoise * 0.011);
  const tWrist = clamp01(t - vel * 0.115 + settleImpulse * 1.5 + holdPoise * 0.013);

  const smile =
    ctx.phase === 'hold'
      ? 0.45 + 0.45 * Math.sin(p * Math.PI)
      : ctx.phase === 'lower'
        ? (1 - quintic01(0.15, 0.78, p)) * 0.72
        : quintic01(0.62, 1.0, t) * 0.42;

  const earPerk =
    ctx.phase === 'hold'
      ? 0.65 + 0.35 * Math.sin(p * Math.PI * 2) * 0.5 + 0.18
      : ctx.phase === 'lower'
        ? (1 - quintic01(0.1, 0.65, p)) * 0.85
        : anticipation * 0.35 + quintic01(0.55, 1.0, t) * 0.55;

  return {
    t,
    tLead,
    tUpper,
    tForearm,
    tWrist,
    anticipation,
    holdPoise,
    vel,
    smile: clamp01(smile),
    earPerk: clamp01(earPerk),
  };
}

/**
 * Forward 2-Bone Volume-Preserving Spherical-Blend Skinning (DQS-inspired) on straight Pixar 3D arm meshes.
 * Guarantees zero elbow pinching at tight 135-deg curls, zero shoulder gaps, and crisp paw proportions.
 * Zero-GC inner writer (`deformFluidArmVertexInto`) writes directly into caller scratch buffer for 120FPS.
 */
export function deformFluidArmVertexInto(
  vx: number,
  vy: number,
  src: ArmBoneChain,
  dst: ArmBoneChain,
  mirrorRigX: number | undefined,
  out: Float32Array,
  outIdx: number,
): void {
  const sv1x = src.E.x - src.S.x;
  const sv1y = src.E.y - src.S.y;
  const sv2x = src.W.x - src.E.x;
  const sv2y = src.W.y - src.E.y;
  const sL1 = Math.max(1e-3, Math.hypot(sv1x, sv1y));
  const sL2 = Math.max(1e-3, Math.hypot(sv2x, sv2y));
  const sux1 = sv1x / sL1;
  const suy1 = sv1y / sL1;
  const sux2 = sv2x / sL2;
  const suy2 = sv2y / sL2;

  const dv1x = dst.E.x - dst.S.x;
  const dv1y = dst.E.y - dst.S.y;
  const dv2x = dst.W.x - dst.E.x;
  const dv2y = dst.W.y - dst.E.y;
  const dL1 = Math.max(1e-3, Math.hypot(dv1x, dv1y));
  const dL2 = Math.max(1e-3, Math.hypot(dv2x, dv2y));
  const dux2 = dv2x / dL2;
  const duy2 = dv2y / dL2;

  // Bone 1 (Shoulder -> Elbow) local coordinates
  const dx1 = vx - src.S.x;
  const dy1 = vy - src.S.y;
  const par1 = dx1 * sux1 + dy1 * suy1;
  const perp1 = -dx1 * suy1 + dy1 * sux1;
  const u1 = par1 / sL1;

  // Bone 2 (Elbow -> Wrist/Paw) local coordinates
  const dx2 = vx - src.E.x;
  const dy2 = vy - src.E.y;
  const par2 = dx2 * sux2 + dy2 * suy2;
  const perp2 = -dx2 * suy2 + dy2 * sux2;

  const sa1 = Math.atan2(suy1, sux1);
  const da1 = Math.atan2(dv1y, dv1x);
  const dth1 = wrapPi(da1 - sa1);

  const wSh = quintic01(-0.28, 0.16, u1);
  const a1Eff = sa1 + dth1 * wSh;
  const c1 = Math.cos(a1Eff);
  const s1 = Math.sin(a1Eff);
  const scale1 = 1 + (dL1 / sL1 - 1) * wSh;
  const p1x = dst.S.x + par1 * scale1 * c1 - perp1 * s1;
  const p1y = dst.S.y + par1 * scale1 * s1 + perp1 * c1;

  // Preserve paw volume past wrist (par2 > 0.72 * sL2) so fingers & pink pads stay plump & crisp
  const scale2 = dL2 / sL2;
  let par2Eff = par2 * scale2;
  let perp2Eff = perp2;
  const wristSplit = sL2 * 0.72;
  if (par2 > wristSplit) {
    const pawScale = Math.max(0.86, Math.min(1.14, scale2));
    par2Eff = wristSplit * scale2 + (par2 - wristSplit) * pawScale;
    perp2Eff = perp2 * pawScale;
  }
  const p2x = dst.E.x + par2Eff * dux2 - perp2Eff * duy2;
  const p2y = dst.E.y + par2Eff * duy2 + perp2Eff * dux2;

  const w2 = quintic01(0.76, 1.24, u1);
  let ox: number;
  let oy: number;
  if (w2 <= 1e-4) {
    ox = p1x;
    oy = p1y;
  } else if (w2 >= 1 - 1e-4) {
    ox = p2x;
    oy = p2y;
  } else {
    // Volume-preserving spherical blend around moved elbow joint dst.E
    const v1x = p1x - dst.E.x;
    const v1y = p1y - dst.E.y;
    const v2x = p2x - dst.E.x;
    const v2y = p2y - dst.E.y;
    const r1 = Math.hypot(v1x, v1y);
    const r2 = Math.hypot(v2x, v2y);
    if (r1 < 1e-3 || r2 < 1e-3) {
      ox = lerp(p1x, p2x, w2);
      oy = lerp(p1y, p2y, w2);
    } else {
      const ang1 = Math.atan2(v1y, v1x);
      const ang2 = Math.atan2(v2y, v2x);
      const ang = ang1 + wrapPi(ang2 - ang1) * w2;
      const rad = lerp(r1, r2, w2);
      ox = dst.E.x + Math.cos(ang) * rad;
      oy = dst.E.y + Math.sin(ang) * rad;
    }
  }

  if (typeof mirrorRigX === 'number') {
    ox = 2 * mirrorRigX - ox;
  }
  out[outIdx] = ox;
  out[outIdx + 1] = oy;
}

const SCRATCH_PT = new Float32Array(2);

export function deformFluidArmVertex(
  vx: number,
  vy: number,
  src: ArmBoneChain,
  dst: ArmBoneChain,
  mirrorRigX?: number,
): [number, number] {
  deformFluidArmVertexInto(vx, vy, src, dst, mirrorRigX, SCRATCH_PT, 0);
  return [SCRATCH_PT[0], SCRATCH_PT[1]];
}

/**
 * Continuous C2 Whole-Body Vertex Deformer (432x576 rig space, Zero-GC direct writer):
 * - Drives neck_tilt, neck_turn, shoulder_shrug_roll, heel_toe_raise, sit_to_stand, trunk_reach, balance_sway
 * - Couples real Scapulohumeral clavicle elevation, proud chest expansion, spine counter-balance,
 *   delayed white lab-coat hem inertia, adorable Pixar ear perk, ribcage breathing, and anchored S-wave tail wag!
 */
export function deformFluidBodyVertexInto(
  rx: number,
  ry: number,
  plan: FluidPoseRenderPlan,
  elapsedSec: number,
  out: Float32Array,
  outIdx: number,
): void {
  let x = rx;
  let y = ry;
  const cx = plan.isSideView ? 196 : FRONT_CX;
  const cpl = plan.coupling;

  // 1. Anchored Pixar S-wave tail wag (accelerates subtly with cheerful hold/completion energy, zero hip tear!)
  const tailEnergy = 1 + (cpl ? cpl.earPerk * 0.35 : 0);
  if (!plan.isSideView && rx > 276 && ry > 442 && ry < 538) {
    const s = clamp01((rx - 278) / 96);
    const vMask = quintic01(442, 464, ry) * (1 - quintic01(522, 540, ry));
    const wTail = s * s * vMask;
    if (wTail > 0.001) {
      const ph = elapsedSec * 3.15;
      y += Math.sin(ph - s * 1.65) * 5.6 * tailEnergy * wTail;
    }
  } else if (plan.isSideView && rx < 138 && ry > 438 && ry < 540) {
    const s = clamp01((138 - rx) / 106);
    const vMask = quintic01(438, 462, ry) * (1 - quintic01(522, 542, ry));
    const wTail = s * s * vMask;
    if (wTail > 0.001) {
      const ph = elapsedSec * 3.15;
      y += Math.sin(ph - s * 1.65) * 6.0 * tailEnergy * wTail;
    }
  }

  // 2. Volumetric ribcage breathing + anticipation/peak sternum lift (feet stay 100% planted!)
  const breath = Math.sin(elapsedSec * 2.45);
  const dxB = (x - cx) / 76;
  const dyB = (y - 292) / 88;
  const r2B = dxB * dxB + dyB * dyB;
  if (r2B < 1.35) {
    const bw = Math.exp(-r2B * 2.1);
    const chestExpand = cpl ? cpl.chestLiftPx * 0.0045 : 0;
    x = cx + (x - cx) * (1 + (breath * 0.010 + chestExpand) * bw);
    y = 292 + (y - 292) * (1 + (breath * 0.012 + chestExpand) * bw);
  }

  // 2B. Whole-body Pixar coupling: clavicle/collar elevation synced 1:1 with arm lifts, coat hem inertia, & ear perk!
  if (cpl) {
    // Upper torso chest lift (feet anchored below y=490)
    if (Math.abs(cpl.chestLiftPx) > 0.02) {
      const wChest = 1 - quintic01(425, 505, ry);
      y -= cpl.chestLiftPx * wChest;
    }

    // Scapulohumeral clavicle & white lab-coat shoulder elevation synced seamlessly with arm socket!
    if (!plan.isSideView) {
      if (cpl.clavicleLiftR > 0.02 && rx > FRONT_CX - 10 && ry > 148 && ry < 350) {
        const wRx = quintic01(FRONT_CX + 4, 272, rx);
        const wRy = quintic01(148, 192, ry) * (1 - quintic01(252, 348, ry));
        const wClav = wRx * wRy;
        y -= cpl.clavicleLiftR * wClav;
        x -= cpl.clavicleLiftR * 0.16 * wClav;
      }
      if (cpl.clavicleLiftL > 0.02 && rx < FRONT_CX + 10 && ry > 148 && ry < 350) {
        const wLx = quintic01(FRONT_CX - 4, 160, rx);
        const wLy = quintic01(148, 192, ry) * (1 - quintic01(252, 348, ry));
        const wClav = wLx * wLy;
        y -= cpl.clavicleLiftL * wClav;
        x += cpl.clavicleLiftL * 0.16 * wClav;
      }
    } else if (cpl.clavicleLiftR > 0.02 && rx > 92 && rx < 225 && ry > 148 && ry < 340) {
      const wSx = quintic01(92, 146, rx) * (1 - quintic01(188, 226, rx));
      const wSy = quintic01(148, 192, ry) * (1 - quintic01(248, 336, ry));
      y -= cpl.clavicleLiftR * wSx * wSy;
    }

    // Delayed white lab-coat hem sway (follows spine/arm inertia softly between waist & hem)
    if (Math.abs(cpl.coatHemSwayPx) > 0.02 && ry > 305 && ry < 462) {
      const wHemY = quintic01(308, 398, ry) * (1 - quintic01(438, 464, ry));
      const wHemX = quintic01(34, 88, Math.abs(rx - cx));
      x += cpl.coatHemSwayPx * wHemY * (0.45 + 0.55 * wHemX);
    }

    // Adorable Pixar ear perk & subtle joy wiggle on peak hold & rep completion!
    if (cpl.earPerk > 0.02 && ry > 44 && ry < 98) {
      const earLift = cpl.earPerk * 3.2;
      const earTiltRad = cpl.earPerk * 4.2 * DEG2RAD;
      if (!plan.isSideView) {
        if (rx < 162) {
          const wEar = (1 - quintic01(136, 160, rx)) * quintic01(46, 62, ry) * (1 - quintic01(82, 96, ry));
          if (wEar > 0.002) {
            [x, y] = rotate2D(x, y, 156, 76, earTiltRad * wEar);
            y -= earLift * wEar;
          }
        } else if (rx > 270) {
          const wEar = quintic01(272, 296, rx) * quintic01(46, 62, ry) * (1 - quintic01(82, 96, ry));
          if (wEar > 0.002) {
            [x, y] = rotate2D(x, y, 276, 76, -earTiltRad * wEar);
            y -= earLift * wEar;
          }
        }
      } else if (rx < 170) {
        const wEar = (1 - quintic01(142, 168, rx)) * quintic01(48, 64, ry) * (1 - quintic01(84, 98, ry));
        if (wEar > 0.002) {
          [x, y] = rotate2D(x, y, 162, 76, earTiltRad * wEar);
          y -= earLift * wEar;
        }
      }
    }

    // Subtle organic spinal counter-balance tilt (keeps character grounded & weighted!)
    if (
      Math.abs(cpl.spineCounterDeg) > 0.02 &&
      plan.bodyMode === 'idle'
    ) {
      const wSpine = 1 - quintic01(385, 488, ry);
      if (wSpine > 0.001) {
        [x, y] = rotate2D(x, y, cx, 438, cpl.spineCounterDeg * DEG2RAD * wSpine);
      }
    }
  }

  // 3. Exercise-specific continuous whole-body C2 articulation
  if (plan.bodyMode === 'neck_tilt') {
    const wHead = 1 - quintic01(152, 208, ry);
    if (wHead > 0.001) {
      [x, y] = rotate2D(x, y, FRONT_CX, 174, plan.bodyParam * DEG2RAD * wHead);
    }
  } else if (plan.bodyMode === 'neck_turn') {
    const wHead =
      (1 - quintic01(156, 198, ry)) * Math.exp(-(((rx - FRONT_CX) / 112) * ((rx - FRONT_CX) / 112)));
    if (wHead > 0.001) {
      const u = Math.max(-1.2, Math.min(1.2, (rx - FRONT_CX) / 92));
      const v = Math.max(-1.2, Math.min(1.2, (ry - 102) / 78));
      const sphere = Math.exp(-0.55 * (u * u + v * v));
      x += plan.bodyParam * sphere * wHead;
      // Subtle 3D perspective ear depth shift & micro chin turn
      y += Math.abs(plan.bodyParam) * 0.065 * u * Math.sign(plan.bodyParam || 1) * wHead;
    }
  } else if (plan.bodyMode === 'shoulder_shrug_roll') {
    const lift = plan.bodyParam; // 0..34px upward lift
    const rollX = plan.bodyParam2 ?? 0; // true circular backward shoulder roll horizontal offset
    const distX = Math.abs(rx - FRONT_CX);
    const wX = quintic01(18, 78, distX);
    const wY = quintic01(152, 198, ry) * (1 - quintic01(380, 455, ry));
    const w = wX * wY;
    if (w > 0.001) {
      y -= lift * w;
      x -= Math.sign(rx - FRONT_CX) * (lift * 0.22 + rollX) * w;
    }
  } else if (plan.bodyMode === 'heel_toe_raise') {
    const lift = plan.bodyParam; // -3.5..+28px (includes anticipation micro-bend before tiptoe rise!)
    const wBody = 1 - quintic01(505, 550, ry);
    if (wBody > 0.001) {
      y -= lift * wBody;
    }
  } else if (plan.bodyMode === 'sit_to_stand' || plan.bodyMode === 'trunk_reach') {
    // Continuous C2 seated squat & forward trunk lean on 432x576 neutral_side space
    const squatDrop = plan.bodyParam; // 1 = seated, 0 = standing tall
    const leanDeg = plan.bodyParam2 ?? 4 * squatDrop;
    const hipX = 207.5;
    const hipY = 412.5;
    const wUpper = 1 - quintic01(390, 455, ry);
    if (wUpper > 0.001 && Math.abs(leanDeg) > 0.01) {
      [x, y] = rotate2D(x, y, hipX, hipY, leanDeg * DEG2RAD * wUpper);
    }
    const wDrop = (1 - quintic01(460, 520, ry)) * squatDrop;
    y += 44 * wDrop;
    const wKneeFwd =
      quintic01(150, 198, rx) *
      quintic01(380, 440, ry) *
      (1 - quintic01(508, 542, ry)) *
      squatDrop;
    x += 31 * wKneeFwd;
  } else if (plan.bodyMode === 'balance_sway') {
    const swayDeg = plan.bodyParam;
    const wTorso = 1 - quintic01(430, 505, ry);
    if (wTorso > 0.001 && Math.abs(swayDeg) > 0.01) {
      [x, y] = rotate2D(x, y, FRONT_CX, 445, swayDeg * DEG2RAD * wTorso);
    }
  }

  // 4. Subtle Pixar living-character head follow-through when not directly doing a neck exercise
  if (
    plan.bodyMode !== 'neck_tilt' &&
    plan.bodyMode !== 'neck_turn' &&
    Math.abs(plan.headGlanceDeg) > 0.01
  ) {
    const wHead = 1 - quintic01(154, 196, ry);
    if (wHead > 0.001) {
      [x, y] = rotate2D(x, y, cx, 174, plan.headGlanceDeg * DEG2RAD * wHead);
    }
  }

  out[outIdx] = x;
  out[outIdx + 1] = y;
}

export function deformFluidBodyVertex(
  rx: number,
  ry: number,
  plan: FluidPoseRenderPlan,
  elapsedSec: number,
): [number, number] {
  deformFluidBodyVertexInto(rx, ry, plan, elapsedSec, SCRATCH_PT, 0);
  return [SCRATCH_PT[0], SCRATCH_PT[1]];
}

/**
 * Continuous 60-120 FPS 3rd-Bone Articulated 3D Paw Vertex Deformer (256x256 paw space -> 432x576 rig space).
 * Zero-GC direct writer with organic 5-finger blooming stagger wave (wrist_finger), tactile thumb-index
 * kiss bounce (thumb_pinch), and 3D pronation/supination roll (forearm_turn).
 */
export function deformFluidPawVertexInto(
  px: number,
  py: number,
  paw: FluidPawRenderCmd,
  out: Float32Array,
  outIdx: number,
): void {
  let vx = px;
  let vy = py;
  const t = clamp01(paw.fingerProgress);

  if (paw.fingerMode === 'wrist_spread') {
    // Organic finger-by-finger blooming cascade (thumb/index lead slightly ahead of pinky for lifelike fluidity!)
    const fingerLead = clamp01((px - 52) / 152);
    const tFinger = clamp01(t * 1.12 - (1 - fingerLead) * 0.12);
    const wFing = quintic01(164, 72, py);
    const fanX = lerp(0.66, 1.26, tFinger);
    const curlDownY = lerp(54, -12, tFinger);
    vx = 128 + (vx - 128) * (1 + (fanX - 1) * wFing);
    vy = vy + curlDownY * wFing;
  } else if (paw.fingerMode === 'thumb_pinch') {
    // Organic opposing pinch between index finger (x~140, y~68) and thumb (x~196, y~126) -> crisp tactile kiss at (168, 96)!
    const wIdx =
      quintic01(106, 130, px) *
      (1 - quintic01(158, 178, px)) *
      (1 - quintic01(98, 138, py));
    const wThumb =
      quintic01(160, 186, px) *
      quintic01(82, 110, py) *
      (1 - quintic01(158, 186, py));
    const pinchAmt = lerp(-0.26, 1.1, t);
    vx += (28 * wIdx - 32 * wThumb) * pinchAmt;
    vy += (30 * wIdx - 30 * wThumb) * pinchAmt;
  }

  // Local paw coords anchored at wrist root (128, 208): -Y points along fingers!
  const lx = (vx - 128) * paw.scale * paw.rollScaleX;
  const ly = (vy - 208) * paw.scale;

  // Align -Y (fingers) along forearmRad + wristBendDeg
  const worldRot = paw.forearmRad + Math.PI * 0.5 + paw.wristBendDeg * DEG2RAD;
  const c = Math.cos(worldRot);
  const s = Math.sin(worldRot);
  let ox = paw.wristPt.x + lx * c - ly * s;
  const oy = paw.wristPt.y + lx * s + ly * c;

  if (typeof paw.mirrorRigX === 'number') {
    ox = 2 * paw.mirrorRigX - ox;
  }
  out[outIdx] = ox;
  out[outIdx + 1] = oy;
}

export function deformFluidPawVertex(
  px: number,
  py: number,
  paw: FluidPawRenderCmd,
): [number, number] {
  deformFluidPawVertexInto(px, py, paw, SCRATCH_PT, 0);
  return [SCRATCH_PT[0], SCRATCH_PT[1]];
}

/**
 * Continuous 60-120 FPS Solid 3D Leg Vertex Deformer (432x576 rig space, Zero-GC direct writer).
 */
export function deformFluidLegVertexInto(
  rx: number,
  ry: number,
  leg: NonNullable<FluidPoseRenderPlan['leg']>,
  out: Float32Array,
  outIdx: number,
): void {
  const p = clamp01(leg.progress);
  if (leg.mode === 'knee_lift') {
    out[outIdx] = rx;
    out[outIdx + 1] = ry - 50 * p;
    return;
  }
  if (leg.mode === 'hip_abduction') {
    const hipX = leg.side === 'left' ? 178 : 252;
    const hipY = 432;
    const deg = (leg.side === 'left' ? 24 : -24) * p;
    const [ox, oy] = rotate2D(rx, ry, hipX, hipY, deg * DEG2RAD);
    out[outIdx] = ox;
    out[outIdx + 1] = oy;
    return;
  }
  // knee_extension (seated front leg pivots forward around knee (246, 478) by -64 deg)
  const [ox, oy] = rotate2D(rx, ry, 246, 478, -64 * p * DEG2RAD);
  out[outIdx] = ox;
  out[outIdx + 1] = oy;
}

export function deformFluidLegVertex(
  rx: number,
  ry: number,
  leg: NonNullable<FluidPoseRenderPlan['leg']>,
): [number, number] {
  deformFluidLegVertexInto(rx, ry, leg, SCRATCH_PT, 0);
  return [SCRATCH_PT[0], SCRATCH_PT[1]];
}

/**
 * Computes the complete continuous 60-120 FPS multi-layer pose plan for EVERY whole-body rehab exercise,
 * incorporating Disney/Pixar 12 Principles of Animation (anticipation, shoulder-lead / forearm-lag follow-through,
 * scapulohumeral clavicle elevation, spine counter-balance, natural blinking, living gaze, and 3D depth shading).
 */
export function buildFluidPoseRenderPlan(
  kind: FluidCoachMotionKind,
  side: ExerciseSideCode,
  viewMode: 'auto' | 'side' | 'front',
  rawProgress: number,
  elapsedSec: number,
  ctx?: FluidMotionContext,
): FluidPoseRenderPlan {
  const env = computeBiomechanicalEnvelope(rawProgress, elapsedSec, ctx);
  const { t, tLead, tUpper, tForearm, tWrist, anticipation, vel, smile, earPerk } = env;
  const isLeft = side === 'LEFT';
  const isBoth = side === 'BOTH';
  const idleNod = Math.sin(elapsedSec * 1.45) * 1.25;
  const eyeBlink = computeNaturalBlink(elapsedSec);
  const sideSign = isBoth ? 0 : isLeft ? -1 : 1;

  // Base living whole-body coupling (individual exercises override specific channels cleanly)
  const makeCoupling = (overrides: Partial<FluidBodyCoupling> = {}): FluidBodyCoupling => ({
    clavicleLiftL: 0,
    clavicleLiftR: 0,
    chestLiftPx: -anticipation * 2.1 + tUpper * 1.8,
    spineCounterDeg: 0,
    coatHemSwayPx: -vel * sideSign * 2.4 + Math.sin(elapsedSec * 1.8) * 0.65,
    earPerk,
    eyeBlink,
    eyeSmile: smile,
    eyeLookX: sideSign * (0.28 + 0.35 * tLead),
    eyeLookY: -0.1 * tLead,
    weightShiftX: 0,
    ...overrides,
  });

  const frontArmHelper = (
    dst: ArmBoneChain,
    morphT: number,
    mirrorForLeft: boolean,
    lightMul = 1.0,
  ): FluidArmRenderCmd => ({
    texA: 'armFrontRestR',
    srcA: SRC_ARM_FRONT_REST_R,
    texB: 'armFrontAbdR',
    srcB: SRC_ARM_FRONT_ABD_R,
    dst,
    morphT,
    mirrorRigX: mirrorForLeft ? FRONT_CX : undefined,
    lightMul,
  });

  const frontBodyForSide = (): CoachRigTexKey =>
    isBoth ? 'bodyFrontClean' : isLeft ? 'bodyFrontNoLarm' : 'bodyFrontNoRarm';

  const makeFrontSideArms = (
    dstR: ArmBoneChain,
    morphT: number,
    lightMul = 1.0,
  ): FluidArmRenderCmd[] => {
    if (isBoth) {
      return [
        frontArmHelper(dstR, morphT, true, lightMul),
        frontArmHelper(dstR, morphT, false, lightMul),
      ];
    }
    return [frontArmHelper(dstR, morphT, isLeft, lightMul)];
  };

  // 1. SHOULDER FLEXION (#1 ยกแขนไปด้านหน้า: 0 -> 90 deg straight FORWARD -> 180 deg straight OVERHEAD!)
  if (kind === 'shoulder_flexion') {
    // Real Scapulohumeral Rhythm: shoulder girdle stays anchored 0..90 deg (t<=0.5), then elevates smoothly 90..180 deg!
    const clavLift = quintic01(0.48, 1.0, tLead) * 7.2 - anticipation * 1.6;
    if (isBoth || viewMode === 'front') {
      // True 3D sagittal forward flexion viewed from front with overlapping forearm follow-through & warm forward studio key light!
      const a1 = lerp(82.0, -86.0, tUpper);
      const a2 = lerp(84.0, -90.0, tForearm);
      const forwardForeshorten1 = 1 - 0.54 * Math.sin(tUpper * Math.PI);
      const forwardForeshorten2 = 1 - 0.51 * Math.sin(tForearm * Math.PI);
      const L1 = lerp(80.0, 76.0, tUpper) * forwardForeshorten1;
      const L2 = lerp(88.0, 84.0, tForearm) * forwardForeshorten2;
      const S: Vec2 = {
        x: SRC_ARM_FRONT_REST_R.S.x - Math.max(0, clavLift) * 0.16,
        y: SRC_ARM_FRONT_REST_R.S.y - clavLift,
      };
      const dst = fk2Bone(S, a1, L1, a2, L2);
      const fwdGlow = 1.0 + 0.065 * Math.sin(tUpper * Math.PI);
      return {
        bodyTex: frontBodyForSide(),
        mirrorStageX: false,
        arms: makeFrontSideArms(dst, quintic01(0.42, 0.78, tForearm), fwdGlow),
        bodyMode: 'idle',
        bodyParam: 0,
        headGlanceDeg: idleNod + (isBoth ? 0 : isLeft ? -2.4 * tLead : 2.4 * tLead),
        isSideView: false,
        coupling: makeCoupling({
          clavicleLiftL: isBoth || isLeft ? Math.max(0, clavLift) : 0,
          clavicleLiftR: isBoth || !isLeft ? Math.max(0, clavLift) : 0,
          chestLiftPx: -anticipation * 2.4 + tUpper * 3.8,
          spineCounterDeg: isBoth ? 0 : -sideSign * 1.45 * tUpper,
          coatHemSwayPx: -vel * (isBoth ? 0 : sideSign * 3.2) + Math.sin(elapsedSec * 1.9) * 0.7,
          eyeLookY: -0.58 * tLead,
          weightShiftX: isBoth ? 0 : -sideSign * 2.2 * tUpper,
        }),
      };
    }
    // 3/4 side profile (otter faces RIGHT +X): arm sweeps FORWARD through 0 deg (chest height in front!) up to -88 deg (180 deg overhead!)
    const a1 = lerp(100.0, -88.0, tUpper);
    const a2 = lerp(92.0, -92.0, tForearm);
    const midForwardForeshorten = 1 - 0.1 * Math.sin(tUpper * Math.PI);
    const L1 = lerp(86.0, 74.0, tUpper) * midForwardForeshorten;
    const L2 = lerp(94.0, 78.0, tForearm) * midForwardForeshorten;
    const sideS: Vec2 = {
      x: SRC_ARM_SIDE_REST.S.x,
      y: SRC_ARM_SIDE_REST.S.y - Math.max(0, clavLift),
    };
    const dst = fk2Bone(sideS, a1, L1, a2, L2);
    const fwdGlow = 1.0 + 0.055 * Math.sin(tUpper * Math.PI);
    return {
      bodyTex: 'bodySideClean',
      mirrorStageX: isLeft,
      arms: [
        {
          texA: 'armSideRest',
          srcA: SRC_ARM_SIDE_REST,
          texB: 'armSideFlex180',
          srcB: SRC_ARM_SIDE_FLEX180,
          dst,
          morphT: quintic01(0.44, 0.80, tForearm),
          lightMul: fwdGlow,
        },
      ],
      bodyMode: 'idle',
      bodyParam: 0,
      headGlanceDeg: idleNod - 2.8 * tLead,
      isSideView: true,
      coupling: makeCoupling({
        clavicleLiftR: Math.max(0, clavLift),
        chestLiftPx: -anticipation * 2.2 + tUpper * 3.4,
        spineCounterDeg: -1.4 * tUpper,
        coatHemSwayPx: -vel * 3.4,
        eyeLookX: 0.45 * tLead,
        eyeLookY: -0.62 * tLead,
      }),
    };
  }

  // 2. SHOULDER ABDUCTION (#2 กางแขนด้านข้าง: graceful lateral swan-wing arc with forearm follow-through & scapular lift!)
  if (kind === 'shoulder_abduction') {
    const clavLift = quintic01(0.45, 1.0, tLead) * 7.8 - anticipation * 1.5;
    const a1 = lerp(74.0, -64.0, tUpper);
    const a2 = lerp(76.0, -68.0, tForearm);
    const L1 = lerp(82.0, 70.0, tUpper);
    const L2 = lerp(90.0, 74.0, tForearm);
    const S: Vec2 = {
      x: SRC_ARM_FRONT_REST_R.S.x - Math.max(0, clavLift) * 0.16,
      y: SRC_ARM_FRONT_REST_R.S.y - clavLift,
    };
    const dst = fk2Bone(S, a1, L1, a2, L2);
    return {
      bodyTex: frontBodyForSide(),
      mirrorStageX: false,
      arms: makeFrontSideArms(dst, quintic01(0.32, 0.72, tForearm), 1.0 + 0.03 * tUpper),
      bodyMode: 'idle',
      bodyParam: 0,
      headGlanceDeg: idleNod + (isBoth ? 0 : isLeft ? -3.4 * tLead : 3.4 * tLead),
      isSideView: false,
      coupling: makeCoupling({
        clavicleLiftL: isBoth || isLeft ? Math.max(0, clavLift) : 0,
        clavicleLiftR: isBoth || !isLeft ? Math.max(0, clavLift) : 0,
        chestLiftPx: -anticipation * 2.2 + tUpper * 3.6,
        spineCounterDeg: isBoth ? 0 : -sideSign * 2.1 * tUpper,
        coatHemSwayPx: -vel * (isBoth ? 0 : sideSign * 3.8),
        eyeLookX: sideSign * 0.62 * tLead,
        eyeLookY: -0.42 * tLead,
        weightShiftX: isBoth ? 0 : -sideSign * 3.2 * tUpper,
      }),
    };
  }

  // 3. ELBOW FLEXION (#6 งอ-เหยียดข้อศอก: upper arm stays pinned at ribs, forearm curls smoothly with wrist trail!)
  if (kind === 'elbow_flexion') {
    const a1 = lerp(76.0, 78.0, tUpper) + anticipation * 2.2;
    const a2 = lerp(78.0, -88.0, tForearm);
    const L1 = lerp(82.0, 78.0, tUpper);
    const L2 = lerp(92.0, 76.0, tForearm);
    const dst = fk2Bone(SRC_ARM_FRONT_REST_R.S, a1, L1, a2, L2);
    const curlGlow = 1.0 + 0.055 * Math.sin(tForearm * Math.PI);
    return {
      bodyTex: frontBodyForSide(),
      mirrorStageX: false,
      arms: makeFrontSideArms(dst, quintic01(0.38, 0.76, tForearm), curlGlow),
      bodyMode: 'idle',
      bodyParam: 0,
      headGlanceDeg: idleNod + (isBoth ? 0 : isLeft ? -2.6 * tLead : 2.6 * tLead),
      isSideView: false,
      coupling: makeCoupling({
        chestLiftPx: -anticipation * 1.8 + tUpper * 2.2,
        spineCounterDeg: isBoth ? 0 : -sideSign * 1.05 * tUpper,
        eyeLookX: sideSign * 0.55 * tLead,
        eyeLookY: 0.12 - 0.25 * tForearm,
      }),
    };
  }

  // 4. SHOULDER EXTERNAL ROTATION (#4 หมุนข้อไหล่เข้า-ออก: elbow glued at waist, smooth 3D perspective horizontal arc + studio depth shading!)
  if (kind === 'shoulder_rotation') {
    const S = SRC_ARM_FRONT_REST_R.S;
    const E: Vec2 = { x: S.x + 12, y: S.y + 76 }; // Elbow stays strictly tucked against waist!
    const W = quadBezierPt(
      { x: 220, y: 278 },
      { x: 296, y: 356 },
      { x: 378, y: 264 },
      tForearm,
    );
    const dst: ArmBoneChain = { S, E, W };
    // Brighten subtly as hand passes closest to camera at t=0.5!
    const rotGlow = 0.97 + 0.095 * Math.sin(tForearm * Math.PI);
    return {
      bodyTex: frontBodyForSide(),
      mirrorStageX: false,
      arms: makeFrontSideArms(dst, quintic01(0.36, 0.78, tForearm), rotGlow),
      bodyMode: 'idle',
      bodyParam: 0,
      headGlanceDeg: idleNod + (isBoth ? 0 : isLeft ? -2.8 * tLead : 2.8 * tLead),
      isSideView: false,
      coupling: makeCoupling({
        chestLiftPx: -anticipation * 1.6 + tUpper * 2.6,
        spineCounterDeg: isBoth ? 0 : -sideSign * 1.15 * tUpper,
        eyeLookX: sideSign * (0.2 + 0.5 * tLead),
        eyeLookY: 0.22 * (1 - 0.5 * tLead),
      }),
    };
  }

  // 5. HAND TO HEAD (#7 ยกมือแตะศีรษะ: fluid elbow-lead sweep onto head crown while keeping head proudly upright!)
  if (kind === 'hand_to_head') {
    const clavLift = quintic01(0.42, 1.0, tLead) * 6.8;
    const tSh = Math.pow(tUpper, 0.85);
    const tEl = Math.pow(tForearm, 1.08);
    const a1 = lerp(74.0, -38.0, tSh);
    const a2 = lerp(76.0, -142.0, tEl);
    const L1 = lerp(82.0, 76.0, tUpper);
    const L2 = lerp(92.0, 88.0, tForearm);
    const S: Vec2 = {
      x: SRC_ARM_FRONT_REST_R.S.x - clavLift * 0.16,
      y: SRC_ARM_FRONT_REST_R.S.y - clavLift,
    };
    const dst = fk2Bone(S, a1, L1, a2, L2);
    return {
      bodyTex: frontBodyForSide(),
      mirrorStageX: false,
      arms: makeFrontSideArms(dst, quintic01(0.32, 0.74, tForearm), 1.0 + 0.04 * tUpper),
      bodyMode: 'idle',
      bodyParam: 0,
      // Clinical cue: keep head upright ("โดยไม่ก้มคอหาแขน")!
      headGlanceDeg: idleNod * 0.35,
      isSideView: false,
      coupling: makeCoupling({
        clavicleLiftL: isBoth || isLeft ? clavLift : 0,
        clavicleLiftR: isBoth || !isLeft ? clavLift : 0,
        chestLiftPx: -anticipation * 2.0 + tUpper * 3.0,
        spineCounterDeg: isBoth ? 0 : -sideSign * 1.35 * tUpper,
        eyeLookX: sideSign * 0.32 * tLead,
        eyeLookY: -0.68 * tLead,
      }),
    };
  }

  // 6. CLASPED ARM RAISE (#11 ประสานมือชูขึ้นเหนือศีรษะ: BOTH paws stay CLASPED TOGETHER along centerline with synchronized shoulder elevation!)
  if (kind === 'clasped_arm_raise') {
    const clavLift = quintic01(0.44, 1.0, tLead) * 7.6;
    const S: Vec2 = {
      x: SRC_ARM_FRONT_REST_R.S.x - clavLift * 0.16,
      y: SRC_ARM_FRONT_REST_R.S.y - clavLift,
    };
    const E = quadBezierPt(
      { x: 306, y: 266 },
      { x: 336, y: 188 },
      { x: 314, y: 118 - clavLift * 0.6 },
      tUpper,
    );
    // Keep right wrist locked at x=224 (mirrored left wrist x=208 -> paws clasped seamlessly at centerline 216!)
    const W = quadBezierPt(
      { x: 224, y: 302 },
      { x: 224, y: 170 },
      { x: 224, y: 40 },
      tForearm,
    );
    const dst: ArmBoneChain = { S, E, W };
    const claspGlow = 1.0 + 0.055 * Math.sin(tUpper * Math.PI);
    return {
      bodyTex: 'bodyFrontClean',
      mirrorStageX: false,
      arms: [
        frontArmHelper(dst, quintic01(0.36, 0.78, tForearm), true, claspGlow),
        frontArmHelper(dst, quintic01(0.36, 0.78, tForearm), false, claspGlow),
      ],
      bodyMode: 'idle',
      bodyParam: 0,
      headGlanceDeg: idleNod * 0.4,
      isSideView: false,
      coupling: makeCoupling({
        clavicleLiftL: clavLift,
        clavicleLiftR: clavLift,
        chestLiftPx: -anticipation * 2.4 + tUpper * 4.2,
        eyeLookX: 0,
        eyeLookY: -0.72 * tLead,
      }),
    };
  }

  // 7A. CROSS BODY REACH (#3 เอื้อมมือแตะไหล่ฝั่งตรงข้าม: fluid chest sweep with subtle upper-trunk turn toward target shoulder!)
  if (kind === 'cross_body_reach') {
    const S = SRC_ARM_FRONT_REST_R.S;
    const E = quadBezierPt(
      { x: 302, y: 278 },
      { x: 282, y: 272 },
      { x: isBoth ? 252 : 242, y: 256 },
      tUpper,
    );
    const W = quadBezierPt(
      { x: 325, y: 374 },
      { x: 224, y: 304 },
      { x: isBoth ? 168 : 154, y: isBoth ? 206 : 198 },
      tForearm,
    );
    const dst: ArmBoneChain = { S, E, W };
    const crossGlow = 1.0 + 0.06 * Math.sin(tForearm * Math.PI);
    return {
      bodyTex: frontBodyForSide(),
      mirrorStageX: false,
      arms: makeFrontSideArms(dst, quintic01(0.36, 0.80, tForearm) * 0.72, crossGlow),
      bodyMode: 'idle',
      bodyParam: 0,
      headGlanceDeg: idleNod + (isBoth ? 0 : isLeft ? 3.2 * tLead : -3.2 * tLead),
      isSideView: false,
      coupling: makeCoupling({
        chestLiftPx: -anticipation * 1.8 + tUpper * 1.6,
        spineCounterDeg: isBoth ? 0 : -sideSign * 1.85 * tUpper,
        coatHemSwayPx: -vel * sideSign * 2.8,
        eyeLookX: -sideSign * 0.58 * tLead,
        eyeLookY: 0.14 * tLead,
      }),
    };
  }

  // 7B. SCAP PROTRACT (#5 เหยียดแขนดันไปด้านหน้าระดับอก) & CLASPED FORWARD PUSH (#12 ประสานมือดันเหยียดแขนไปด้านหน้า)
  if (kind === 'scap_protract' || kind === 'clasped_forward_push') {
    const isForwardPush = kind === 'clasped_forward_push';
    const protractX = isForwardPush
      ? 16 * quintic01(0.28, 1, tLead) - anticipation * 3.0
      : 26 * quintic01(0.18, 1, tLead) - anticipation * 3.5;
    const SPro: Vec2 = { x: SRC_ARM_SIDE_REST.S.x + protractX, y: SRC_ARM_SIDE_REST.S.y - 3 * tUpper };
    const a1 = isForwardPush ? lerp(64.0, 2.0, tUpper) : lerp(18.0, 0.0, tUpper);
    const a2 = isForwardPush ? lerp(-48.0, -1.0, tForearm) : lerp(12.0, 0.0, tForearm);
    const L1 = isForwardPush ? lerp(50.0, 74.0, tUpper) : lerp(68.0, 74.0, tUpper);
    const L2 = isForwardPush ? lerp(54.0, 86.0, tForearm) : lerp(76.0, 84.0, tForearm);
    const dst = fk2Bone(SPro, a1, L1, a2, L2);
    return {
      bodyTex: 'bodySideClean',
      mirrorStageX: isLeft,
      arms: [
        {
          texA: 'armSideRest',
          srcA: SRC_ARM_SIDE_REST,
          texB: 'armSideRest',
          srcB: SRC_ARM_SIDE_REST,
          dst,
          morphT: 0,
          lightMul: 1.0 + 0.06 * tUpper,
        },
      ],
      bodyMode: 'idle',
      bodyParam: 0,
      headGlanceDeg: idleNod + 2.6 * tLead,
      isSideView: true,
      coupling: makeCoupling({
        chestLiftPx: -anticipation * 1.8 + tUpper * 2.0,
        spineCounterDeg: 2.3 * tUpper,
        coatHemSwayPx: -vel * 3.6,
        eyeLookX: 0.65 * tLead,
        eyeLookY: 0.05,
      }),
    };
  }

  // 7C. FULL-BODY 3D WRIST / FOREARM / HAND EXERCISES (#8 forearm_turn, #9 wrist_finger, #10 thumb_pinch)
  if (kind === 'forearm_turn' || kind === 'wrist_finger' || kind === 'thumb_pinch') {
    const makeSleeveAndPaw = (
      dstR: ArmBoneChain,
      pawSpec: Omit<FluidPawRenderCmd, 'wristPt' | 'forearmRad' | 'mirrorRigX'>,
    ): { arms: FluidArmRenderCmd[]; paws: FluidPawRenderCmd[] } => {
      const wristPt: Vec2 = {
        x: lerp(dstR.E.x, dstR.W.x, 0.62),
        y: lerp(dstR.E.y, dstR.W.y, 0.62),
      };
      const forearmRad = Math.atan2(dstR.W.y - dstR.E.y, dstR.W.x - dstR.E.x);
      const makeArm = (mirrorForLeft: boolean): FluidArmRenderCmd => ({
        texA: 'armFrontSleeveR',
        srcA: SRC_ARM_FRONT_ABD_R,
        texB: 'armFrontSleeveR',
        srcB: SRC_ARM_FRONT_ABD_R,
        dst: dstR,
        morphT: 0,
        mirrorRigX: mirrorForLeft ? FRONT_CX : undefined,
        lightMul: 1.02,
      });
      const makePaw = (mirrorForLeft: boolean): FluidPawRenderCmd => ({
        ...pawSpec,
        wristPt,
        forearmRad,
        mirrorRigX: mirrorForLeft ? FRONT_CX : undefined,
      });
      if (isBoth) {
        return {
          arms: [makeArm(true), makeArm(false)],
          paws: [makePaw(true), makePaw(false)],
        };
      }
      return {
        arms: [makeArm(isLeft)],
        paws: [makePaw(isLeft)],
      };
    };

    if (kind === 'forearm_turn') {
      const dstR = fk2Bone(SRC_ARM_FRONT_REST_R.S, 72.0, 74.0, 4.0 - 10.0 * tUpper, 76.0);
      const flipCos = Math.cos(tForearm * Math.PI);
      const isPalmUp = tForearm > 0.5;
      const rollLight = 0.92 + 0.14 * Math.abs(flipCos);
      const { arms, paws } = makeSleeveAndPaw(dstR, {
        tex: isPalmUp ? 'pawFront3d' : 'pawBack3d',
        wristBendDeg: lerp(8.0, -14.0, tWrist),
        scale: 0.48,
        rollScaleX: Math.max(0.18, Math.abs(flipCos)),
        fingerMode: 'none',
        fingerProgress: tWrist,
        lightMul: rollLight,
      });
      return {
        bodyTex: frontBodyForSide(),
        mirrorStageX: false,
        arms,
        paws,
        bodyMode: 'idle',
        bodyParam: 0,
        headGlanceDeg: idleNod + (isBoth ? 0 : isLeft ? -3.0 : 3.0),
        isSideView: false,
        coupling: makeCoupling({
          eyeLookX: sideSign * 0.65,
          eyeLookY: 0.34,
        }),
      };
    }

    if (kind === 'wrist_finger') {
      const dstR = fk2Bone(SRC_ARM_FRONT_REST_R.S, 72.0, 74.0, 8.0 - 4.0 * tUpper, 74.0);
      const { arms, paws } = makeSleeveAndPaw(dstR, {
        tex: 'pawFront3d',
        wristBendDeg: lerp(38.0, -72.0, tForearm),
        scale: 0.48,
        rollScaleX: 1.0,
        fingerMode: 'wrist_spread',
        fingerProgress: tWrist,
        lightMul: 1.0 + 0.05 * tWrist,
      });
      return {
        bodyTex: frontBodyForSide(),
        mirrorStageX: false,
        arms,
        paws,
        bodyMode: 'idle',
        bodyParam: 0,
        headGlanceDeg: idleNod + (isBoth ? 0 : isLeft ? -3.0 : 3.0),
        isSideView: false,
        coupling: makeCoupling({
          eyeLookX: sideSign * 0.65,
          eyeLookY: 0.28 - 0.18 * tForearm,
        }),
      };
    }

    // thumb_pinch (#10): Forearm raised gently at chest height with crisp tactile thumb-to-index kiss!
    const dstR = fk2Bone(SRC_ARM_FRONT_REST_R.S, 62.0, 70.0, -30.0 - 3.0 * tUpper, 74.0);
    const { arms, paws } = makeSleeveAndPaw(dstR, {
      tex: 'pawFront3d',
      wristBendDeg: lerp(-10.0, 6.0, tForearm),
      scale: 0.50,
      rollScaleX: 1.0,
      fingerMode: 'thumb_pinch',
      fingerProgress: tWrist,
      lightMul: 1.03,
    });
    return {
      bodyTex: frontBodyForSide(),
      mirrorStageX: false,
      arms,
      paws,
      bodyMode: 'idle',
      bodyParam: 0,
      headGlanceDeg: idleNod + (isBoth ? 0 : isLeft ? -3.2 : 3.2),
      isSideView: false,
      coupling: makeCoupling({
        eyeLookX: sideSign * 0.68,
        eyeLookY: 0.16,
      }),
    };
  }

  // 8. NECK TILT (#13 เอียงคอช้าๆ: ALWAYS starts straight upright 0 deg at t=0, smooth cervical bend + eye lead!)
  if (kind === 'neck_tilt') {
    const cycleParity = Math.floor(Math.max(0, elapsedSec) / 6.2) % 2 === 0 ? -1 : 1;
    const dir = isBoth ? cycleParity : isLeft ? -1 : 1;
    const angle = dir * 24.0 * tUpper || 0;
    return {
      bodyTex: 'neutralFront',
      mirrorStageX: false,
      arms: [],
      bodyMode: 'neck_tilt',
      bodyParam: angle,
      headGlanceDeg: 0,
      isSideView: false,
      coupling: makeCoupling({
        chestLiftPx: -anticipation * 1.4 + tUpper * 1.2,
        eyeLookX: dir * 0.42 * tLead,
        eyeLookY: 0,
      }),
    };
  }

  // 9. NECK TURN (#14 หันศีรษะมองซ้าย-ขวาช้าๆ: eyes glance FIRST toward turn direction, then head smoothly follows!)
  if (kind === 'neck_turn') {
    const cycleParity = Math.floor(Math.max(0, elapsedSec) / 6.2) % 2 === 0 ? -1 : 1;
    const dir = isBoth ? cycleParity : isLeft ? -1 : 1;
    const shiftPx = dir * 28.0 * tUpper || 0;
    return {
      bodyTex: 'neutralFront',
      mirrorStageX: false,
      arms: [],
      bodyMode: 'neck_turn',
      bodyParam: shiftPx,
      headGlanceDeg: 0,
      isSideView: false,
      coupling: makeCoupling({
        chestLiftPx: -anticipation * 1.4 + tUpper * 1.0,
        // Classic Disney animation rule: eyes lead the head turn!
        eyeLookX: dir * Math.min(1, tLead * 1.18 + anticipation * 0.35),
        eyeLookY: 0,
      }),
    };
  }

  // 10. SHOULDER SHRUG & ROLL (#15 ยักไหล่-หมุนไหล่: true elliptical upward -> roll-back -> circular settle!)
  if (kind === 'shoulder_shrug_roll') {
    const circularRollX = Math.sin(tUpper * Math.PI) * 9.5 + vel * 5.2;
    return {
      bodyTex: 'neutralFront',
      mirrorStageX: false,
      arms: [],
      bodyMode: 'shoulder_shrug_roll',
      bodyParam: 34 * tUpper,
      bodyParam2: circularRollX,
      headGlanceDeg: idleNod * 0.8,
      isSideView: false,
      coupling: makeCoupling({
        chestLiftPx: -anticipation * 2.0 + tUpper * 2.8,
        eyeLookX: 0,
        eyeLookY: -0.18 * tUpper,
      }),
    };
  }

  // 11. HEEL-TOE RAISE (Anticipation knee dip -> graceful tiptoe poise!)
  if (kind === 'heel_toe_raise') {
    return {
      bodyTex: 'neutralFront',
      mirrorStageX: false,
      arms: [],
      bodyMode: 'heel_toe_raise',
      bodyParam: 27 * tUpper - anticipation * 3.5,
      headGlanceDeg: idleNod,
      isSideView: false,
      coupling: makeCoupling({
        chestLiftPx: -anticipation * 2.4 + tUpper * 3.2,
        eyeLookX: 0,
        eyeLookY: -0.22 * tUpper,
      }),
    };
  }

  // 12. KNEE LIFT (Grounded weight shift onto standing leg slightly BEFORE knee lifts!)
  if (kind === 'knee_lift') {
    let activeLegSide: 'left' | 'right' = isLeft ? 'left' : 'right';
    let legProg = tUpper;
    if (isBoth) {
      if (t < 0.48) {
        activeLegSide = 'left';
        legProg = Math.sin((t / 0.48) * Math.PI);
      } else {
        activeLegSide = 'right';
        legProg = clamp01((t - 0.5) / 0.48);
      }
    }
    const swayLead = clamp01(legProg + (isBoth ? 0 : vel * 0.08));
    const swaySign = activeLegSide === 'left' ? 1 : -1;
    return {
      bodyTex: activeLegSide === 'left' ? 'bodyFrontNoLleg' : 'bodyFrontNoRleg',
      mirrorStageX: false,
      arms: [],
      leg: {
        tex: activeLegSide === 'left' ? 'legFrontLeft' : 'legFrontRight',
        mode: 'knee_lift',
        side: activeLegSide,
        progress: legProg,
        softFadeTopStageY: [COACH_RIG_OFF_Y + 382, COACH_RIG_OFF_Y + 412],
      },
      bodyMode: 'balance_sway',
      bodyParam: swaySign * 2.6 * swayLead || 0,
      headGlanceDeg: idleNod,
      isSideView: false,
      coupling: makeCoupling({
        chestLiftPx: -anticipation * 1.8 + legProg * 2.2,
        coatHemSwayPx: swaySign * 3.4 * legProg,
        weightShiftX: swaySign * 4.5 * swayLead,
      }),
    };
  }

  // 13. HIP ABDUCTION (Grounded counter-weight balance shift + smooth outward leg swing!)
  if (kind === 'hip_abduction') {
    let activeLegSide: 'left' | 'right' = isLeft ? 'left' : 'right';
    let legProg = tUpper;
    if (isBoth) {
      if (t < 0.48) {
        activeLegSide = 'left';
        legProg = Math.sin((t / 0.48) * Math.PI);
      } else {
        activeLegSide = 'right';
        legProg = clamp01((t - 0.5) / 0.48);
      }
    }
    const swayLead = clamp01(legProg + (isBoth ? 0 : vel * 0.08));
    const swaySign = activeLegSide === 'left' ? 1 : -1;
    return {
      bodyTex: activeLegSide === 'left' ? 'bodyFrontNoLleg' : 'bodyFrontNoRleg',
      mirrorStageX: false,
      arms: [],
      leg: {
        tex: activeLegSide === 'left' ? 'legFrontLeft' : 'legFrontRight',
        mode: 'hip_abduction',
        side: activeLegSide,
        progress: legProg,
        softFadeTopStageY: [COACH_RIG_OFF_Y + 428, COACH_RIG_OFF_Y + 452],
      },
      bodyMode: 'balance_sway',
      bodyParam: swaySign * 3.4 * swayLead || 0,
      headGlanceDeg: idleNod,
      isSideView: false,
      coupling: makeCoupling({
        chestLiftPx: -anticipation * 1.8 + legProg * 2.0,
        coatHemSwayPx: swaySign * 4.0 * legProg,
        weightShiftX: swaySign * 5.2 * swayLead,
      }),
    };
  }

  // 14. SIT TO STAND (Authentic nose-over-toes forward momentum lean peaking at t~0.38, then smooth tall rise!)
  if (kind === 'sit_to_stand') {
    const squatDrop = 1 - tUpper;
    const forwardMomentumPeak = Math.sin(Math.pow(tUpper, 0.78) * Math.PI);
    const midPushLean = 10.5 * forwardMomentumPeak + 4.0 * squatDrop;
    return {
      bodyTex: 'neutralSide',
      mirrorStageX: false,
      arms: [],
      bodyMode: 'sit_to_stand',
      bodyParam: squatDrop,
      bodyParam2: midPushLean,
      headGlanceDeg: idleNod - 2.2 * forwardMomentumPeak,
      isSideView: true,
      coupling: makeCoupling({
        chestLiftPx: tUpper * 2.4,
        coatHemSwayPx: -vel * 4.2,
        eyeLookX: 0.35,
        eyeLookY: -0.25 * tUpper,
      }),
    };
  }

  // 15. KNEE EXTENSION (Seated intact 3D front shin smoothly extending -64 deg with crisp pause!)
  if (kind === 'knee_extension') {
    return {
      bodyTex: 'bodySitNoFleg',
      mirrorStageX: false,
      arms: [],
      leg: {
        tex: 'legSitFront',
        mode: 'knee_extension',
        side: 'right',
        progress: tUpper,
        softFadeTopStageY: [COACH_RIG_OFF_Y + 454, COACH_RIG_OFF_Y + 478],
      },
      bodyMode: 'idle',
      bodyParam: 0,
      headGlanceDeg: idleNod,
      isSideView: true,
      coupling: makeCoupling({
        chestLiftPx: tUpper * 1.5,
      }),
    };
  }

  // 16. TRUNK REACH (Seated torso forward lean 4 -> 18 deg + synchronized overlapping arm reach!)
  const leanDeg = lerp(4.0, 18.0, tUpper);
  const [rotSx, rotSy] = rotate2D(
    SRC_ARM_SIDE_REST.S.x,
    SRC_ARM_SIDE_REST.S.y,
    207.5,
    412.5,
    leanDeg * DEG2RAD,
  );
  const seatedS: Vec2 = { x: rotSx + 8 * tLead, y: rotSy + 44 };
  const a1 = lerp(105.6, 12.0, tUpper);
  const a2 = lerp(92.3, 2.0, tForearm);
  const L1 = lerp(89.3, 62.0, tUpper);
  const L2 = lerp(98.1, 78.0, tForearm);
  const dst = fk2Bone(seatedS, a1, L1, a2, L2);
  return {
    bodyTex: 'bodySideClean',
    mirrorStageX: false,
    arms: [
      {
        texA: 'armSideRest',
        srcA: SRC_ARM_SIDE_REST,
        texB: 'armSideRest',
        srcB: SRC_ARM_SIDE_REST,
        dst,
        morphT: 0,
        lightMul: 1.0 + 0.055 * tUpper,
      },
    ],
    bodyMode: 'trunk_reach',
    bodyParam: 1,
    bodyParam2: leanDeg,
    headGlanceDeg: idleNod,
    isSideView: true,
    coupling: makeCoupling({
      chestLiftPx: 0,
      eyeLookX: 0.58 * tLead,
      eyeLookY: 0.12 * tLead,
    }),
  };
}

// =============================================================================
// SHARED MODULE-LEVEL IMAGE CACHE + HIGH-FPS WEBGL (WEBGL2 / WEBGL1) ENGINE
// =============================================================================
const sharedImageCache = new Map<string, Promise<HTMLImageElement>>();

function loadCachedRigImage(url: string): Promise<HTMLImageElement> {
  const existing = sharedImageCache.get(url);
  if (existing) return existing;
  const p = new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load 3D coach rig image: ${url}`));
    img.src = url;
  });
  sharedImageCache.set(url, p);
  return p;
}

const VERT_SRC = `
attribute vec2 aPos;
attribute vec2 aUv;
uniform vec2 uStageSize;
varying vec2 vUv;
varying float vStageY;

void main() {
  vUv = aUv;
  vStageY = aPos.y;
  vec2 clip = vec2(
    (aPos.x / uStageSize.x) * 2.0 - 1.0,
    1.0 - (aPos.y / uStageSize.y) * 2.0
  );
  gl_Position = vec4(clip, 0.0, 1.0);
}
`;

const FRAG_SRC = `
precision mediump float;
uniform sampler2D uTex;
uniform float uOpacity;
uniform vec2 uSoftFadeTopY;
uniform float uLightMul;
uniform float uIsBody;
uniform vec4 uEyeL;
uniform vec4 uEyeR;
uniform float uBlink;
uniform float uSmile;
uniform vec2 uGazeUv;
varying vec2 vUv;
varying float vStageY;

vec4 applyLivingEye(vec4 baseTex, vec2 uv, vec4 eye, float blinkAmt, float smileAmt, vec2 gazeUv) {
  vec2 e = (uv - eye.xy) / eye.zw;
  float r2 = dot(e, e);
  if (r2 >= 1.32) return baseTex;

  vec4 col = baseTex;
  // 1. Subtle living iris/pupil micro-glance inside the eye socket (keeps sclera rim 100% anchored)
  if (r2 < 0.72 && blinkAmt < 0.85) {
    float irisW = (1.0 - smoothstep(0.28, 0.72, r2)) * (1.0 - blinkAmt);
    vec2 shiftedUv = clamp(uv - gazeUv * irisW, 0.002, 0.998);
    col = mix(col, texture2D(uTex, shiftedUv), irisW * 0.88);
  }

  float eyeMask = 1.0 - smoothstep(0.94, 1.28, r2);
  if (eyeMask <= 0.001) return col;

  // Natural Pixar closed-lid meeting seam (curves gently like a warm peaceful blink!)
  float meetY = 0.48 - 0.22 * (e.x * e.x);

  // 2. Smooth 3-tap cream cheek lift (warm smile crinkle on hold + lower-lid closure during blink)
  if (smileAmt > 0.01 || blinkAmt > 0.01) {
    float smileLift = smileAmt * 0.26;
    float lowerEdge = mix(1.12 - smileLift, meetY, blinkAmt) + 0.14 * (1.0 - e.x * e.x) * (1.0 - blinkAmt);
    float botCover = smoothstep(lowerEdge - 0.16, lowerEdge + 0.14, e.y) * eyeMask;
    if (botCover > 0.002) {
      float botV = clamp(eye.y + eye.w * (1.26 - 0.14 * max(0.0, 1.0 - e.y)), 0.01, 0.99);
      vec3 botFur = (
        texture2D(uTex, vec2(uv.x, botV)).rgb +
        texture2D(uTex, vec2(clamp(uv.x - eye.z * 0.25, 0.01, 0.99), botV)).rgb +
        texture2D(uTex, vec2(clamp(uv.x + eye.z * 0.25, 0.01, 0.99), botV)).rgb
      ) * 0.3333;
      col.rgb = mix(col.rgb, botFur, botCover * 0.96);
    }
  }

  // 3. Photorealistic 3-tap 2D velvety brow-fur upper eyelid + delicate curved dark-brown lash line
  if (blinkAmt > 0.01) {
    float upperEdge = mix(-1.18, meetY + 0.04, blinkAmt) - 0.14 * (1.0 - e.x * e.x) * (1.0 - blinkAmt);
    float topCover = (1.0 - smoothstep(upperEdge - 0.14, upperEdge + 0.12, e.y)) * eyeMask;
    if (topCover > 0.002) {
      float lidV = clamp(eye.y - eye.w * 1.48 + (e.y + 1.0) * eye.w * 0.26, 0.01, 0.99);
      vec3 topFur =
        texture2D(uTex, vec2(uv.x, lidV)).rgb * 0.40 +
        texture2D(uTex, vec2(clamp(uv.x - eye.z * 0.35, 0.01, 0.99), lidV)).rgb * 0.30 +
        texture2D(uTex, vec2(clamp(uv.x + eye.z * 0.35, 0.01, 0.99), lidV)).rgb * 0.30;
      float eyCenter = e.y - 0.1;
      float domeShade = 0.88 + 0.16 * clamp(1.0 - 0.45 * e.x * e.x - 0.35 * eyCenter * eyCenter, 0.0, 1.0);
      col.rgb = mix(col.rgb, min(vec3(col.a), topFur * domeShade), topCover);
    }
    float lashX = 1.0 - smoothstep(0.76, 1.04, abs(e.x));
    float distToCrease = (e.y - upperEdge) / 0.105;
    float lash = exp(-distToCrease * distToCrease) * eyeMask * lashX * smoothstep(0.08, 0.28, blinkAmt);
    if (lash > 0.002) {
      vec3 lashCol = vec3(0.19, 0.10, 0.05) * col.a;
      col.rgb = mix(col.rgb, lashCol, lash * 0.86);
    }
  }

  return col;
}

void main() {
  if (vUv.x < 0.0 || vUv.x > 1.0 || vUv.y < 0.0 || vUv.y > 1.0) discard;
  vec4 tex = texture2D(uTex, vUv);
  float topMask = 1.0;
  if (uSoftFadeTopY.y > uSoftFadeTopY.x) {
    topMask = smoothstep(uSoftFadeTopY.x, uSoftFadeTopY.y, vStageY);
  }
  float m = uOpacity * topMask;
  if (tex.a * m < 0.004) discard;

  if (uIsBody > 0.5 && vUv.y > 0.11 && vUv.y < 0.23) {
    tex = applyLivingEye(tex, vUv, uEyeL, uBlink, uSmile, uGazeUv);
    tex = applyLivingEye(tex, vUv, uEyeR, uBlink, uSmile, uGazeUv);
  }

  if (abs(uLightMul - 1.0) > 0.002) {
    tex.rgb = min(vec3(tex.a), tex.rgb * uLightMul);
  }

  gl_FragColor = tex * m;
}
`;

interface GridMesh {
  baseRig: Float32Array;
  positions: Float32Array;
  posBuffer: WebGLBuffer;
  uvBuffer: WebGLBuffer;
  indexBuffer: WebGLBuffer;
  indexCount: number;
}

function compileShader(
  gl: WebGLRenderingContext,
  type: number,
  source: string,
): WebGLShader | null {
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, source);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

function createSubGridMesh(
  gl: WebGLRenderingContext,
  cols: number,
  rows: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  sortByArmAxis?: { S: Vec2; W: Vec2 },
  texW = COACH_RIG_TEX_W,
  texH = COACH_RIG_TEX_H,
): GridMesh | null {
  const vxCount = (cols + 1) * (rows + 1);
  const baseRig = new Float32Array(vxCount * 2);
  const uvs = new Float32Array(vxCount * 2);
  const positions = new Float32Array(vxCount * 2);

  let k = 0;
  for (let r = 0; r <= rows; r += 1) {
    const ry = y0 + ((y1 - y0) * r) / rows;
    const v = ry / texH;
    for (let c = 0; c <= cols; c += 1) {
      const rx = x0 + ((x1 - x0) * c) / cols;
      const u = rx / texW;
      baseRig[k] = rx;
      baseRig[k + 1] = ry;
      positions[k] = rx + COACH_RIG_OFF_X;
      positions[k + 1] = ry + COACH_RIG_OFF_Y;
      uvs[k] = u;
      uvs[k + 1] = v;
      k += 2;
    }
  }

  const stride = cols + 1;
  const cells: Array<{ key: number; i0: number; i1: number; i2: number; i3: number }> = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const i0 = r * stride + c;
      const i1 = i0 + 1;
      const i2 = i0 + stride;
      const i3 = i2 + 1;
      let sortKey = r * cols + c;
      if (sortByArmAxis) {
        const cx = x0 + ((x1 - x0) * (c + 0.5)) / cols;
        const cy = y0 + ((y1 - y0) * (r + 0.5)) / rows;
        sortKey =
          (cx - sortByArmAxis.S.x) * (sortByArmAxis.W.x - sortByArmAxis.S.x) +
          (cy - sortByArmAxis.S.y) * (sortByArmAxis.W.y - sortByArmAxis.S.y);
      }
      cells.push({ key: sortKey, i0, i1, i2, i3 });
    }
  }
  if (sortByArmAxis) {
    // Draw shoulder/upper-arm cells first, forearm + paw cells last so acute bends always overlap cleanly in front!
    cells.sort((a, b) => a.key - b.key);
  }

  const indexCount = cells.length * 6;
  const indices = new Uint16Array(indexCount);
  let p = 0;
  for (const cell of cells) {
    indices[p++] = cell.i0;
    indices[p++] = cell.i2;
    indices[p++] = cell.i1;
    indices[p++] = cell.i1;
    indices[p++] = cell.i2;
    indices[p++] = cell.i3;
  }

  const posBuffer = gl.createBuffer();
  const uvBuffer = gl.createBuffer();
  const indexBuffer = gl.createBuffer();
  if (!posBuffer || !uvBuffer || !indexBuffer) return null;

  gl.bindBuffer(gl.ARRAY_BUFFER, posBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, positions, gl.DYNAMIC_DRAW);

  gl.bindBuffer(gl.ARRAY_BUFFER, uvBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, uvs, gl.STATIC_DRAW);

  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);

  return { baseRig, positions, posBuffer, uvBuffer, indexBuffer, indexCount };
}

export interface RehabCoach3DWebGLRenderer {
  isReady: () => boolean;
  resize: () => void;
  render: (
    kind: FluidCoachMotionKind,
    side: ExerciseSideCode,
    viewMode: 'auto' | 'side' | 'front',
    progress: number,
    elapsedSec: number,
    ctx?: FluidMotionContext,
  ) => boolean;
  dispose: () => void;
}

export function createRehabCoach3DWebGLRenderer(
  canvas: HTMLCanvasElement,
  callbacks: { onReady?: () => void; onContextLost?: () => void } = {},
): RehabCoach3DWebGLRenderer | null {
  let gl: WebGLRenderingContext | null = null;
  const opts: WebGLContextAttributes = {
    alpha: true,
    premultipliedAlpha: true,
    antialias: true,
    depth: false,
    stencil: false,
    powerPreference: 'high-performance',
  };
  try {
    gl =
      (canvas.getContext('webgl2', opts) as WebGLRenderingContext | null) ??
      (canvas.getContext('webgl', opts) as WebGLRenderingContext | null) ??
      (canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true }) as WebGLRenderingContext | null);
  } catch {
    return null;
  }
  if (!gl) return null;

  const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }
  const prog = gl.createProgram();
  if (!prog) return null;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog);
    return null;
  }

  // Dense precision triangle grids matching tight limb & full-body regions
  const bodyMesh = createSubGridMesh(gl, 28, 38, 0, 0, COACH_RIG_TEX_W, COACH_RIG_TEX_H);
  const legMesh = createSubGridMesh(gl, 16, 20, 90, 405, 345, 576);
  const armFrontRestMesh = createSubGridMesh(gl, 18, 28, 268, 170, 354, 418, {
    S: SRC_ARM_FRONT_REST_R.S,
    W: SRC_ARM_FRONT_REST_R.W,
  });
  const armFrontAbdMesh = createSubGridMesh(gl, 20, 22, 268, 76, 408, 244, {
    S: SRC_ARM_FRONT_ABD_R.S,
    W: SRC_ARM_FRONT_ABD_R.W,
  });
  const armFrontSleeveMesh = createSubGridMesh(gl, 18, 20, 268, 118, 376, 244, {
    S: SRC_ARM_FRONT_ABD_R.S,
    W: SRC_ARM_FRONT_ABD_R.W,
  });
  const pawMesh = createSubGridMesh(gl, 16, 16, 0, 0, 256, 256, undefined, 256, 256);
  const armSideRestMesh = createSubGridMesh(gl, 18, 28, 96, 172, 176, 442, {
    S: SRC_ARM_SIDE_REST.S,
    W: SRC_ARM_SIDE_REST.W,
  });
  const armSideFlex180Mesh = createSubGridMesh(gl, 18, 26, 78, 16, 178, 244, {
    S: SRC_ARM_SIDE_FLEX180.S,
    W: SRC_ARM_SIDE_FLEX180.W,
  });

  if (
    !bodyMesh ||
    !legMesh ||
    !armFrontRestMesh ||
    !armFrontAbdMesh ||
    !armFrontSleeveMesh ||
    !pawMesh ||
    !armSideRestMesh ||
    !armSideFlex180Mesh
  ) {
    gl.deleteProgram(prog);
    return null;
  }

  const armMeshByKey: Partial<Record<CoachRigTexKey, GridMesh>> = {
    armFrontRestR: armFrontRestMesh,
    armFrontAbdR: armFrontAbdMesh,
    armFrontSleeveR: armFrontSleeveMesh,
    armSideRest: armSideRestMesh,
    armSideFlex180: armSideFlex180Mesh,
  };

  const textures: Partial<Record<CoachRigTexKey, WebGLTexture>> = {};
  const texLoading = new Set<CoachRigTexKey>();
  let disposed = false;
  let notifiedReady = false;

  const uploadTexture = (key: CoachRigTexKey, img: HTMLImageElement) => {
    if (!gl || disposed) return;
    const tex = gl.createTexture();
    if (!tex) return;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    textures[key] = tex;
  };

  const ensureTexture = (key: CoachRigTexKey): WebGLTexture | null => {
    const existing = textures[key];
    if (existing) return existing;
    if (!texLoading.has(key)) {
      texLoading.add(key);
      void loadCachedRigImage(COACH_3D_RIG_ASSETS[key])
        .then((img) => {
          uploadTexture(key, img);
          if (!notifiedReady && !disposed) {
            notifiedReady = true;
            callbacks.onReady?.();
          }
        })
        .catch(() => {
          texLoading.delete(key);
        });
    }
    return null;
  };

  // Preload core textures immediately so initial switch-on is instant
  for (const key of Object.keys(COACH_3D_RIG_ASSETS) as CoachRigTexKey[]) {
    ensureTexture(key);
  }

  let needsResize = true;
  const resize = () => {
    if (!gl || disposed) return;
    needsResize = false;
    const dpr = Math.min(2.0, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
    const rect =
      canvas.clientWidth > 0 && canvas.clientHeight > 0 ? null : canvas.getBoundingClientRect();
    const cssW = Math.max(80, Math.round(canvas.clientWidth || rect?.width || 240));
    const cssH = Math.max(80, Math.round(canvas.clientHeight || rect?.height || 280));
    const targetW = Math.max(1, Math.round(cssW * dpr));
    const targetH = Math.max(1, Math.round(cssH * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    // Exact xMidYMid meet viewport matching <svg viewBox="0 0 520 620" preserveAspectRatio="xMidYMid meet">
    const scale = Math.min(targetW / COACH_FLUID_STAGE_W, targetH / COACH_FLUID_STAGE_H);
    const drawW = Math.max(1, Math.round(COACH_FLUID_STAGE_W * scale));
    const drawH = Math.max(1, Math.round(COACH_FLUID_STAGE_H * scale));
    const padX = Math.round((targetW - drawW) * 0.5);
    const padY = Math.round((targetH - drawH) * 0.5);
    gl.viewport(padX, padY, drawW, drawH);
  };

  const handleContextLost = (e: Event) => {
    e.preventDefault();
    callbacks.onContextLost?.();
  };
  canvas.addEventListener('webglcontextlost', handleContextLost);

  const aPos = gl.getAttribLocation(prog, 'aPos');
  const aUv = gl.getAttribLocation(prog, 'aUv');
  const uStageSize = gl.getUniformLocation(prog, 'uStageSize');
  const uOpacity = gl.getUniformLocation(prog, 'uOpacity');
  const uSoftFadeTopY = gl.getUniformLocation(prog, 'uSoftFadeTopY');
  const uLightMul = gl.getUniformLocation(prog, 'uLightMul');
  const uIsBody = gl.getUniformLocation(prog, 'uIsBody');
  const uEyeL = gl.getUniformLocation(prog, 'uEyeL');
  const uEyeR = gl.getUniformLocation(prog, 'uEyeR');
  const uBlink = gl.getUniformLocation(prog, 'uBlink');
  const uSmile = gl.getUniformLocation(prog, 'uSmile');
  const uGazeUv = gl.getUniformLocation(prog, 'uGazeUv');
  const uTex = gl.getUniformLocation(prog, 'uTex');

  const scratchPt = new Float32Array(2);

  const drawMeshWithWriter = (
    mesh: GridMesh,
    tex: WebGLTexture,
    writeStagePositions: (baseRig: Float32Array, positions: Float32Array, mirrorStageX: boolean) => void,
    mirrorStageX: boolean,
    opacity = 1,
    softFadeTopY: [number, number] = [0, 0],
    lightMul = 1,
    isBody = false,
  ) => {
    if (!gl || opacity <= 0.004) return;
    writeStagePositions(mesh.baseRig, mesh.positions, mirrorStageX);

    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.posBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, mesh.positions);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.uvBuffer);
    gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.indexBuffer);

    gl.uniform1f(uOpacity, opacity);
    gl.uniform2f(uSoftFadeTopY, softFadeTopY[0], softFadeTopY[1]);
    gl.uniform1f(uLightMul, lightMul);
    gl.uniform1f(uIsBody, isBody ? 1 : 0);

    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.drawElements(gl.TRIANGLES, mesh.indexCount, gl.UNSIGNED_SHORT, 0);
  };

  const render: RehabCoach3DWebGLRenderer['render'] = (
    kind,
    side,
    viewMode,
    progress,
    elapsedSec,
    ctx,
  ) => {
    if (!gl || disposed) return false;
    const plan = buildFluidPoseRenderPlan(kind, side, viewMode, progress, elapsedSec, ctx);

    // Ensure every texture needed for THIS frame is uploaded (if still decoding, keep crisp SVG fallback visible)
    const bodyTex = ensureTexture(plan.bodyTex);
    if (!bodyTex) return false;

    const legTex = plan.leg ? ensureTexture(plan.leg.tex) : null;
    if (plan.leg && !legTex) return false;

    for (const arm of plan.arms) {
      if (!ensureTexture(arm.texA)) return false;
      if (arm.morphT > 0.01 && !ensureTexture(arm.texB)) return false;
    }
    if (plan.paws) {
      for (const paw of plan.paws) {
        if (!ensureTexture(paw.tex)) return false;
      }
    }

    if (needsResize || canvas.width <= 1 || canvas.height <= 1) {
      resize();
    }
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    // Bind shader program & shared uniforms ONCE per frame (zero redundant GL state thrashing!)
    gl.useProgram(prog);
    gl.enableVertexAttribArray(aPos);
    gl.enableVertexAttribArray(aUv);
    gl.uniform2f(uStageSize, COACH_FLUID_STAGE_W, COACH_FLUID_STAGE_H);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(uTex, 0);

    // Configure exact pixel-verified living eye sockets & expression uniforms for this body texture
    const supportsLivingEyes = plan.bodyTex !== 'bodySitNoFleg';
    if (supportsLivingEyes) {
      if (plan.isSideView) {
        gl.uniform4f(
          uEyeL,
          204.5 / COACH_RIG_TEX_W,
          96.5 / COACH_RIG_TEX_H,
          17.0 / COACH_RIG_TEX_W,
          13.0 / COACH_RIG_TEX_H,
        );
        gl.uniform4f(
          uEyeR,
          274.0 / COACH_RIG_TEX_W,
          96.5 / COACH_RIG_TEX_H,
          12.0 / COACH_RIG_TEX_W,
          13.0 / COACH_RIG_TEX_H,
        );
      } else {
        gl.uniform4f(
          uEyeL,
          179.5 / COACH_RIG_TEX_W,
          94.5 / COACH_RIG_TEX_H,
          15.0 / COACH_RIG_TEX_W,
          14.0 / COACH_RIG_TEX_H,
        );
        gl.uniform4f(
          uEyeR,
          252.5 / COACH_RIG_TEX_W,
          94.5 / COACH_RIG_TEX_H,
          15.0 / COACH_RIG_TEX_W,
          14.0 / COACH_RIG_TEX_H,
        );
      }
      gl.uniform1f(uBlink, plan.coupling.eyeBlink);
      gl.uniform1f(uSmile, plan.coupling.eyeSmile);
      const gazeSignX = plan.mirrorStageX ? -1 : 1;
      gl.uniform2f(
        uGazeUv,
        (plan.coupling.eyeLookX * gazeSignX * 2.1) / COACH_RIG_TEX_W,
        (plan.coupling.eyeLookY * 1.8) / COACH_RIG_TEX_H,
      );
    }

    // 1. Draw continuous skinned Pixar 3D body base (Zero-GC direct writer!)
    drawMeshWithWriter(
      bodyMesh,
      bodyTex,
      (baseRig, positions, mirror) => {
        const n = baseRig.length;
        for (let i = 0; i < n; i += 2) {
          deformFluidBodyVertexInto(baseRig[i], baseRig[i + 1], plan, elapsedSec, scratchPt, 0);
          let sx = scratchPt[0] + COACH_RIG_OFF_X;
          if (mirror) sx = COACH_FLUID_STAGE_W - sx;
          positions[i] = sx;
          positions[i + 1] = scratchPt[1] + COACH_RIG_OFF_Y;
        }
      },
      plan.mirrorStageX,
      1,
      [0, 0],
      1,
      supportsLivingEyes,
    );

    // 2. Draw intact 3D moving leg (tucked softly into white lab-coat hem, Zero-GC!)
    if (plan.leg && legTex) {
      const activeLeg = plan.leg;
      drawMeshWithWriter(
        legMesh,
        legTex,
        (baseRig, positions, mirror) => {
          const n = baseRig.length;
          for (let i = 0; i < n; i += 2) {
            deformFluidLegVertexInto(baseRig[i], baseRig[i + 1], activeLeg, scratchPt, 0);
            let sx = scratchPt[0] + COACH_RIG_OFF_X;
            if (mirror) sx = COACH_FLUID_STAGE_W - sx;
            positions[i] = sx;
            positions[i + 1] = scratchPt[1] + COACH_RIG_OFF_Y;
          }
        },
        plan.mirrorStageX,
        1,
        activeLeg.softFadeTopStageY,
        1,
        false,
      );
    }

    // 3. Draw 3rd-bone articulated 3D paw(s) BEFORE the white coat sleeve cuff (Zero-GC + 3D roll shading!)
    if (plan.paws) {
      for (const paw of plan.paws) {
        const pawTex = textures[paw.tex];
        if (pawTex) {
          drawMeshWithWriter(
            pawMesh,
            pawTex,
            (baseRig, positions, mirror) => {
              const n = baseRig.length;
              for (let i = 0; i < n; i += 2) {
                deformFluidPawVertexInto(baseRig[i], baseRig[i + 1], paw, scratchPt, 0);
                let sx = scratchPt[0] + COACH_RIG_OFF_X;
                if (mirror) sx = COACH_FLUID_STAGE_W - sx;
                positions[i] = sx;
                positions[i + 1] = scratchPt[1] + COACH_RIG_OFF_Y;
              }
            },
            plan.mirrorStageX,
            1,
            [0, 0],
            paw.lightMul ?? 1,
            false,
          );
        }
      }
    }

    // 4. Draw co-skinned 2-bone articulated Pixar 3D arm(s) with tight ghost-free cross-blend & 3D studio key-light!
    for (const arm of plan.arms) {
      const bt = arm.texA === arm.texB ? 0 : quintic01(0.28, 0.72, arm.morphT);
      const texA = textures[arm.texA];
      const meshA = armMeshByKey[arm.texA];
      const opA = bt >= 0.996 ? 0 : Math.min(1, (1 - bt) * 1.95);
      const opB = bt <= 0.004 ? 0 : bt >= 0.996 ? 1 : Math.min(1, bt + bt * (1 - bt) * 0.48);
      const lightMul = arm.lightMul ?? 1;
      if (texA && meshA && opA > 0.004) {
        drawMeshWithWriter(
          meshA,
          texA,
          (baseRig, positions, mirror) => {
            const n = baseRig.length;
            for (let i = 0; i < n; i += 2) {
              deformFluidArmVertexInto(
                baseRig[i],
                baseRig[i + 1],
                arm.srcA,
                arm.dst,
                arm.mirrorRigX,
                scratchPt,
                0,
              );
              let sx = scratchPt[0] + COACH_RIG_OFF_X;
              if (mirror) sx = COACH_FLUID_STAGE_W - sx;
              positions[i] = sx;
              positions[i + 1] = scratchPt[1] + COACH_RIG_OFF_Y;
            }
          },
          plan.mirrorStageX,
          opA,
          [0, 0],
          lightMul,
          false,
        );
      }
      if (opB > 0.004) {
        const texB = textures[arm.texB];
        const meshB = armMeshByKey[arm.texB];
        if (texB && meshB) {
          drawMeshWithWriter(
            meshB,
            texB,
            (baseRig, positions, mirror) => {
              const n = baseRig.length;
              for (let i = 0; i < n; i += 2) {
                deformFluidArmVertexInto(
                  baseRig[i],
                  baseRig[i + 1],
                  arm.srcB,
                  arm.dst,
                  arm.mirrorRigX,
                  scratchPt,
                  0,
                );
                let sx = scratchPt[0] + COACH_RIG_OFF_X;
                if (mirror) sx = COACH_FLUID_STAGE_W - sx;
                positions[i] = sx;
                positions[i + 1] = scratchPt[1] + COACH_RIG_OFF_Y;
              }
            },
            plan.mirrorStageX,
            opB,
            [0, 0],
            lightMul,
            false,
          );
        }
      }
    }

    return true;
  };

  const dispose = () => {
    disposed = true;
    canvas.removeEventListener('webglcontextlost', handleContextLost);
    if (!gl) return;
    for (const tex of Object.values(textures)) {
      if (tex) gl.deleteTexture(tex);
    }
    for (const mesh of [
      bodyMesh,
      legMesh,
      armFrontRestMesh,
      armFrontAbdMesh,
      armFrontSleeveMesh,
      pawMesh,
      armSideRestMesh,
      armSideFlex180Mesh,
    ]) {
      gl.deleteBuffer(mesh.posBuffer);
      gl.deleteBuffer(mesh.uvBuffer);
      gl.deleteBuffer(mesh.indexBuffer);
    }
    gl.deleteProgram(prog);
  };

  return {
    isReady: () => notifiedReady && !disposed,
    resize,
    render,
    dispose,
  };
}
