import React, { memo, useEffect, useId, useRef } from 'react';

export const OTTER_RIG_TAIL_SRC = '/mascot/rig/otter-rig-tail.png';
export const OTTER_RIG_BODY_SRC = '/mascot/rig/otter-rig-body.png';
export const OTTER_RIG_ARM_RIGHT_SRC = '/mascot/rig/otter-rig-arm-right.png';
export const OTTER_RIG_ARM_LEFT_SRC = '/mascot/rig/otter-rig-arm-left.png';
export const OTTER_RIG_HEAD_SRC = '/mascot/rig/otter-rig-head.png';
export const OTTER_RIG_HEAD_TALK_SRC = '/mascot/rig/otter-rig-head-talk.png';
export const OTTER_RIG_TALK_SHEET_SRC = '/mascot/rig/otter-rig-talk-sheet.png';
export const OTTER_RIG_HEAD_BLINK_SRC = '/mascot/rig/otter-rig-head-blink.png';
export const OTTER_RIG_JAW_SRC = '/mascot/rig/otter-rig-jaw.png';

export const OTTER_RIG_TARGET_FPS = 60;
export const OTTER_RIG_VISEME_COUNT = 16;
export const OTTER_RIG_VISEME_BOX = { x: 98, y: 126, width: 120, height: 62 } as const;

export const OTTER_CHOREOGRAPHY_GESTURES = [
  'welcome-wave',
  'present-clipboard',
  'thai-bow-greet',
  'energetic-cheer',
  'attentive-head-tilt',
  'warm-explaining',
] as const;

export type OtterChoreographyGesture = (typeof OTTER_CHOREOGRAPHY_GESTURES)[number];

export const OTTER_CHOREOGRAPHY_ACT_DURATION_SEC = 2.4;
export const OTTER_CHOREOGRAPHY_LOOP_SEC =
  OTTER_CHOREOGRAPHY_GESTURES.length * OTTER_CHOREOGRAPHY_ACT_DURATION_SEC;

/** Exact anatomical joint pivot origins calibrated to the 318x420 rig canvas. */
export const OTTER_RIG_PIVOTS = {
  root: '50% 95%',
  tail: '69.18% 84.52%',
  body: '50% 72%',
  armRight: '24.53% 44.76%',
  armLeft: '64.78% 48.57%',
  head: '49.69% 40.95%',
  jaw: '48.74% 35.0%',
} as const;

export interface OtterLipSyncFrame {
  jawOpen: number;
  mouthWidth: number;
  lipRound: number;
  tongueLift: number;
  cheekLift: number;
  noseTwitch: number;
  whiskerFlex: number;
  mouthOpacity: number;
  teethOpacity: number;
}

export interface OtterKinematicsFrame {
  activeGesture: OtterChoreographyGesture;
  rootRotateDeg: number;
  rootY: number;
  rootScaleX: number;
  rootScaleY: number;
  bodyScaleX: number;
  bodyScaleY: number;
  tailRotateDeg: number;
  tailScaleX: number;
  armRightRotateDeg: number;
  armRightY: number;
  armLeftRotateDeg: number;
  armLeftY: number;
  headRotateZ: number;
  headRotateY: number;
  headRotateX: number;
  headY: number;
  blinkOpacity: number;
}

interface GestureTargetPose {
  armRightBias: number;
  armRightAmp: number;
  armRightFreq: number;
  armRightLift: number;
  armLeftBias: number;
  armLeftAmp: number;
  armLeftLift: number;
  headZBias: number;
  headYBias: number;
  headXBias: number;
  headNodAmp: number;
  tailAmp: number;
  tailFreqMul: number;
  rootCrouchY: number;
  bounceAmp: number;
  chestLift: number;
  blinkAdd: number;
}

const GESTURE_TARGETS: Record<OtterChoreographyGesture, GestureTargetPose> = {
  'welcome-wave': {
    armRightBias: 3.0,
    armRightAmp: 17.5,
    armRightFreq: 1.05,
    armRightLift: -1.8,
    armLeftBias: -1.0,
    armLeftAmp: 3.0,
    armLeftLift: 0,
    headZBias: 5.0,
    headYBias: -6.5,
    headXBias: 1.0,
    headNodAmp: 3.2,
    tailAmp: 12.5,
    tailFreqMul: 1.0,
    rootCrouchY: 0,
    bounceAmp: 2.4,
    chestLift: 0.012,
    blinkAdd: 0,
  },
  'present-clipboard': {
    armRightBias: -9.0,
    armRightAmp: 5.5,
    armRightFreq: 0.65,
    armRightLift: 1.2,
    armLeftBias: -11.5,
    armLeftAmp: 3.8,
    armLeftLift: -4.8,
    headZBias: -3.5,
    headYBias: 10.5,
    headXBias: 5.5,
    headNodAmp: 4.0,
    tailAmp: 9.5,
    tailFreqMul: 0.85,
    rootCrouchY: -1.0,
    bounceAmp: 1.6,
    chestLift: 0.016,
    blinkAdd: 0,
  },
  'thai-bow-greet': {
    armRightBias: -11.0,
    armRightAmp: 3.5,
    armRightFreq: 0.5,
    armRightLift: 2.2,
    armLeftBias: 2.5,
    armLeftAmp: 2.0,
    armLeftLift: 1.5,
    headZBias: 0.5,
    headYBias: 0,
    headXBias: 11.5,
    headNodAmp: 1.8,
    tailAmp: 7.5,
    tailFreqMul: 0.72,
    rootCrouchY: 3.4,
    bounceAmp: 0.9,
    chestLift: -0.006,
    blinkAdd: 0.45,
  },
  'energetic-cheer': {
    armRightBias: 8.5,
    armRightAmp: 19.5,
    armRightFreq: 1.38,
    armRightLift: -3.6,
    armLeftBias: -5.5,
    armLeftAmp: 5.0,
    armLeftLift: -2.4,
    headZBias: 2.5,
    headYBias: 5.0,
    headXBias: -2.5,
    headNodAmp: 4.5,
    tailAmp: 16.5,
    tailFreqMul: 1.35,
    rootCrouchY: -2.2,
    bounceAmp: 3.8,
    chestLift: 0.024,
    blinkAdd: 0,
  },
  'attentive-head-tilt': {
    armRightBias: -4.0,
    armRightAmp: 7.5,
    armRightFreq: 0.72,
    armRightLift: 0.4,
    armLeftBias: -2.5,
    armLeftAmp: 2.8,
    armLeftLift: -1.0,
    headZBias: -9.2,
    headYBias: -11.0,
    headXBias: 2.0,
    headNodAmp: 2.4,
    tailAmp: 13.5,
    tailFreqMul: 1.12,
    rootCrouchY: 0.5,
    bounceAmp: 1.5,
    chestLift: 0.01,
    blinkAdd: 0,
  },
  'warm-explaining': {
    armRightBias: 1.5,
    armRightAmp: 12.5,
    armRightFreq: 0.92,
    armRightLift: -1.2,
    armLeftBias: -6.5,
    armLeftAmp: 4.5,
    armLeftLift: -2.5,
    headZBias: 4.0,
    headYBias: 6.0,
    headXBias: 3.5,
    headNodAmp: 4.8,
    tailAmp: 10.5,
    tailFreqMul: 0.95,
    rootCrouchY: -0.4,
    bounceAmp: 2.0,
    chestLift: 0.015,
    blinkAdd: 0,
  },
};

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** C2-continuous quintic smootherstep (zero velocity & zero acceleration discontinuity at edges). */
function smootherstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/** Returns the primary choreographed gesture active at `timeSec`. */
export function getActiveOtterGesture(timeSec: number): OtterChoreographyGesture {
  const tWrap = ((Math.max(0, timeSec) % OTTER_CHOREOGRAPHY_LOOP_SEC) + OTTER_CHOREOGRAPHY_LOOP_SEC) %
    OTTER_CHOREOGRAPHY_LOOP_SEC;
  const idx = Math.floor(tWrap / OTTER_CHOREOGRAPHY_ACT_DURATION_SEC) % OTTER_CHOREOGRAPHY_GESTURES.length;
  return OTTER_CHOREOGRAPHY_GESTURES[idx];
}

function sampleC2BlendedChoreography(timeSec: number, energetic: boolean): {
  gesture: OtterChoreographyGesture;
  pose: GestureTargetPose;
} {
  const n = OTTER_CHOREOGRAPHY_GESTURES.length;
  const actDur = OTTER_CHOREOGRAPHY_ACT_DURATION_SEC;
  const loopDur = OTTER_CHOREOGRAPHY_LOOP_SEC;
  const tWrap = ((Math.max(0, timeSec) % loopDur) + loopDur) % loopDur;
  const idx = Math.floor(tWrap / actDur) % n;
  const localT = tWrap - idx * actDur;
  // Blend smoothly over 0.72s across neighboring acts using C2 quintic curve (never snaps!)
  const blendWindow = 0.72;
  const nextIdx = (idx + 1) % n;
  const blendAlpha =
    localT > actDur - blendWindow
      ? smootherstep(actDur - blendWindow, actDur, localT)
      : 0;

  const curG = GESTURE_TARGETS[OTTER_CHOREOGRAPHY_GESTURES[idx]];
  const nxtG = GESTURE_TARGETS[OTTER_CHOREOGRAPHY_GESTURES[nextIdx]];
  const scaleE = energetic ? 1.12 : 0.86;
  const lerp = (a: number, b: number) => a + (b - a) * blendAlpha;

  const pose: GestureTargetPose = {
    armRightBias: lerp(curG.armRightBias, nxtG.armRightBias),
    armRightAmp: lerp(curG.armRightAmp, nxtG.armRightAmp) * scaleE,
    armRightFreq: lerp(curG.armRightFreq, nxtG.armRightFreq),
    armRightLift: lerp(curG.armRightLift, nxtG.armRightLift) * scaleE,
    armLeftBias: lerp(curG.armLeftBias, nxtG.armLeftBias),
    armLeftAmp: lerp(curG.armLeftAmp, nxtG.armLeftAmp) * scaleE,
    armLeftLift: lerp(curG.armLeftLift, nxtG.armLeftLift) * scaleE,
    headZBias: lerp(curG.headZBias, nxtG.headZBias) * scaleE,
    headYBias: lerp(curG.headYBias, nxtG.headYBias) * scaleE,
    headXBias: lerp(curG.headXBias, nxtG.headXBias) * scaleE,
    headNodAmp: lerp(curG.headNodAmp, nxtG.headNodAmp) * scaleE,
    tailAmp: lerp(curG.tailAmp, nxtG.tailAmp) * scaleE,
    tailFreqMul: lerp(curG.tailFreqMul, nxtG.tailFreqMul),
    rootCrouchY: lerp(curG.rootCrouchY, nxtG.rootCrouchY),
    bounceAmp: lerp(curG.bounceAmp, nxtG.bounceAmp) * scaleE,
    chestLift: lerp(curG.chestLift, nxtG.chestLift),
    blinkAdd: lerp(curG.blinkAdd, nxtG.blinkAdd),
  };

  return {
    gesture: OTTER_CHOREOGRAPHY_GESTURES[idx],
    pose,
  };
}

/**
 * Pure 60 FPS continuous multi-phoneme lip-sync synthesizer.
 * Produces fluid jaw drop, vowel width (`AA`/`EE`/`OO`), tongue lift, teeth glint,
 * and secondary muzzle whisker bounce with natural phrase pauses.
 */
export function sampleOtterLipSync(timeSec: number, speaking: boolean): OtterLipSyncFrame {
  if (!speaking) {
    return {
      jawOpen: 0,
      mouthWidth: 1,
      lipRound: 0,
      tongueLift: 0,
      cheekLift: 0,
      noseTwitch: 0,
      whiskerFlex: 0,
      mouthOpacity: 0,
      teethOpacity: 0,
    };
  }

  const t = Math.max(0, timeSec);
  const cycle = t % 4.2;
  let phraseGate = 1.0;
  if (cycle > 1.72 && cycle < 2.08) {
    const d = Math.abs(cycle - 1.9) / 0.18;
    phraseGate = 0.08 + 0.92 * smootherstep(0.35, 1.0, d);
  } else if (cycle > 3.78) {
    phraseGate = smootherstep(4.12, 3.8, cycle);
  }

  const sylA = 0.5 + 0.5 * Math.sin(t * Math.PI * 2 * 3.75);
  const sylB = 0.5 + 0.5 * Math.sin(t * Math.PI * 2 * 2.35 + 1.15);
  const consCut = smootherstep(0.12, 0.95, 0.52 + 0.48 * Math.cos(t * Math.PI * 2 * 6.05 + 0.4));

  const rawOpen = (0.18 + 0.52 * sylA + 0.3 * sylB) * (0.38 + 0.62 * consCut) * phraseGate;
  const jawOpen = clamp01(rawOpen);

  const vowelWave = Math.sin(t * Math.PI * 2 * 1.35 + 0.4);
  const roundWave = Math.max(0, Math.sin(t * Math.PI * 2 * 0.95 + 2.1));
  const lipRound = clamp01(roundWave * 0.85 * (0.4 + 0.6 * jawOpen));
  const mouthWidth = Math.max(0.68, Math.min(1.24, 1.0 + 0.22 * vowelWave - 0.3 * lipRound));
  const tongueLift = clamp01(0.28 + 0.48 * Math.max(0, Math.sin(t * Math.PI * 2 * 3.1 + 0.8)) * jawOpen);
  const cheekLift = clamp01(0.22 + 0.45 * jawOpen * (1.0 - lipRound * 0.5));
  const noseTwitch = Math.sin(t * Math.PI * 2 * 2.9) * (0.28 + 0.72 * jawOpen);
  const whiskerFlex = Math.sin(t * Math.PI * 2 * 3.75 - 0.35) * (0.32 + 0.68 * jawOpen);

  const mouthOpacity = smootherstep(0.03, 0.14, jawOpen);
  const teethOpacity = clamp01(smootherstep(0.24, 0.55, jawOpen) * smootherstep(0.86, 1.12, mouthWidth));

  return {
    jawOpen,
    mouthWidth,
    lipRound,
    tongueLift,
    cheekLift,
    noseTwitch,
    whiskerFlex,
    mouthOpacity,
    teethOpacity,
  };
}

/**
 * Pure 60 FPS hierarchical joint kinematics solver uniting 6 C2-blended choreographed gestures,
 * breathing, waving wrist overlap, clipboard presentation, river-otter tail swish, and organic blinks.
 */
export function sampleOtterKinematics(
  timeSec: number,
  speaking: boolean,
  energetic: boolean,
): OtterKinematicsFrame {
  const t = Math.max(0, timeSec);
  const tau = Math.PI * 2;
  const lip = sampleOtterLipSync(t, speaking);
  const { gesture, pose } = sampleC2BlendedChoreography(t, energetic);

  // 1. Grounded weight shift + silky bounce + gesture posture crouch/lift
  const swayFreq = energetic ? 0.48 : 0.36;
  const rootRotateDeg =
    Math.sin(t * tau * swayFreq) * (energetic ? 2.2 : 1.4) +
    pose.headZBias * 0.14;
  const bounceWave = (Math.sin(t * tau * swayFreq * 2.0 + 0.35) - 1.0) * 0.5;
  const rootY =
    bounceWave * pose.bounceAmp +
    pose.rootCrouchY -
    lip.jawOpen * 1.1;
  const rootSquash = Math.sin(t * tau * swayFreq * 2.0) * (energetic ? 0.014 : 0.007);
  const rootScaleX = 1 + rootSquash;
  const rootScaleY = 1 - rootSquash;

  // 2. Physiological ribcage breathing + proud gesture chest expansion
  const breath = 0.5 + 0.5 * Math.sin(t * tau * 0.42);
  const bodyScaleX = 1 + breath * 0.013 + pose.chestLift * 0.4;
  const bodyScaleY = 1 + breath * 0.018 + pose.chestLift;

  // 3. Muscular river-otter tail fluid multi-harmonic whip & counterbalance
  const tailFreq = (energetic ? 0.84 : 0.62) * pose.tailFreqMul;
  const tailRotateDeg =
    Math.sin(t * tau * tailFreq) * pose.tailAmp +
    Math.sin(t * tau * tailFreq * 2.0 + 0.9) * (pose.tailAmp * 0.28) +
    1.5;
  const tailScaleX = 1 + Math.cos(t * tau * tailFreq) * 0.028;

  // 4. Right arm expressive wave / cheer / relax gesture with 2x follow-through ripple
  const armRightRotateDeg =
    pose.armRightBias +
    Math.sin(t * tau * pose.armRightFreq) * pose.armRightAmp +
    Math.sin(t * tau * pose.armRightFreq * 2.0 - 0.6) * (pose.armRightAmp * 0.16);
  const armRightY =
    pose.armRightLift -
    Math.abs(Math.sin(t * tau * pose.armRightFreq)) * (energetic ? 1.8 : 1.0);

  // 5. Left arm patient-record clipboard presentation & counterbalance inertia (lags behind body bounce!)
  const armLeftRotateDeg =
    pose.armLeftBias +
    Math.sin(t * tau * 0.58 + 1.25) * pose.armLeftAmp;
  const armLeftY =
    pose.armLeftLift + Math.sin(t * tau * 0.42 - 0.65) * 1.4;

  // 6. Head expressive gaze, bow/tilt, 3D turn & subtle speech accent bob (soft 80ms follow-through lag)
  const headRotateZ =
    pose.headZBias + Math.sin(t * tau * 0.42 - 0.35) * 2.6;
  const headRotateY =
    pose.headYBias + Math.sin(t * tau * 0.35 + 0.8) * 3.8;
  const headRotateX =
    pose.headXBias +
    Math.sin(t * tau * 0.62 + 0.3) * pose.headNodAmp +
    lip.jawOpen * 2.6;
  const headY =
    Math.sin(t * tau * 0.42 - 0.45) * 1.4 +
    (speaking ? lip.jawOpen * 2.1 : 0);

  // 7. Organic 130ms natural blinks + warm eye-smile squint during greeting bow
  const bCycle = t % 3.8;
  const blinkAt = (center: number, dur = 0.14): number => {
    const dist = Math.abs(bCycle - center);
    if (dist > dur) return 0;
    return smootherstep(dur, 0.018, dist);
  };
  const blinkOpacity = clamp01(
    Math.max(blinkAt(1.55, 0.14), blinkAt(3.15, 0.13), blinkAt(3.42, 0.12)) + pose.blinkAdd,
  );

  return {
    activeGesture: gesture,
    rootRotateDeg,
    rootY,
    rootScaleX,
    rootScaleY,
    bodyScaleX,
    bodyScaleY,
    tailRotateDeg,
    tailScaleX,
    armRightRotateDeg,
    armRightY,
    armLeftRotateDeg,
    armLeftY,
    headRotateZ,
    headRotateY,
    headRotateX,
    headY,
    blinkOpacity,
  };
}

/**
 * Maps continuous 60 FPS lip-sync parameters (`jawOpen`, `mouthWidth`, `lipRound`)
 * to the matching real-3D optical-warped viseme cell (`0..15`) in `otter-rig-talk-sheet.png`.
 */
export function selectOtterVisemeIndex(frame: OtterLipSyncFrame): number {
  if (frame.jawOpen < 0.05) return 0;

  if (frame.lipRound >= 0.45) {
    if (frame.jawOpen < 0.48) return 11; // Tight OO
    if (frame.jawOpen < 0.58) return 10; // Round OH
    if (frame.jawOpen < 0.68) return 9;  // Soft Round AW
    return 13;                           // Deeper Mid OH
  }

  if (frame.mouthWidth >= 1.07) {
    if (frame.jawOpen < 0.56) return 7;  // Gentle smile EE
    if (frame.jawOpen < 0.84) return 8;  // Wide smile EE
    return 14;                           // Joyful wide laugh
  }

  if (frame.jawOpen < 0.19) return 15;   // Soft closing transition
  if (frame.jawOpen < 0.25) return 1;    // Micro lip part
  if (frame.jawOpen < 0.33) return 12;   // Quiet murmur
  if (frame.jawOpen < 0.45) return 2;    // Soft IH/UH
  if (frame.jawOpen < 0.64) return 3;    // Mid EH
  if (frame.jawOpen < 0.86) return 4;    // Open AE
  if (frame.jawOpen < 1.02) return 5;    // Full Pixar 3D AA
  return 6;                              // Emphatic Wide AA
}

/**
 * Computes crisp 318x420 SVG path strings for compatibility checks and fallback geometry.
 */
export function buildOtterMouthSvgGeometry(frame: OtterLipSyncFrame) {
  const mcx = 154.5;
  const mcy = 144.8;
  const halfW = 17.5 * frame.mouthWidth * (1 - 0.34 * frame.lipRound);
  const dropH = 3.2 + 15.8 * frame.jawOpen;
  const curveLift = 1.8;

  const samplePt = (u: number, isLower: boolean): [number, number] => {
    const x = mcx + u * halfW;
    if (!isLower) {
      const y = mcy - curveLift * (1 - u * u) + 1.35 * Math.abs(u) * (1 - frame.lipRound * 0.4);
      return [x, y];
    }
    const y = mcy + dropH * Math.pow(Math.max(0, 1 - u * u), 0.72);
    return [x, y];
  };

  const upperPts: string[] = [];
  for (let i = 0; i <= 8; i += 1) {
    const u = -1 + (2 * i) / 8;
    const [x, y] = samplePt(u, false);
    upperPts.push(`${i === 0 ? 'M' : 'L'} ${x.toFixed(2)} ${y.toFixed(2)}`);
  }
  const lowerPts: string[] = [];
  for (let i = 8; i >= 0; i -= 1) {
    const u = -1 + (2 * i) / 8;
    const [x, y] = samplePt(u, true);
    lowerPts.push(`L ${x.toFixed(2)} ${y.toFixed(2)}`);
  }
  const cavityD = `${upperPts.join(' ')} ${lowerPts.join(' ')} Z`;

  const tw = Math.max(4, halfW * 0.72);
  const tTop = mcy + dropH * (0.45 - 0.14 * frame.tongueLift);
  const tBot = mcy + dropH * 1.18;
  const tongueD = `M ${(mcx - tw).toFixed(2)} ${tBot.toFixed(2)} Q ${mcx.toFixed(2)} ${tTop.toFixed(2)} ${(mcx + tw).toFixed(2)} ${tBot.toFixed(2)} Z`;

  const teethW = Math.max(3, halfW * 0.44);
  const teethTop = mcy - 0.8;
  const teethBot = mcy + Math.min(2.6, dropH * 0.28);
  const teethD = `M ${(mcx - teethW).toFixed(2)} ${teethTop.toFixed(2)} L ${(mcx + teethW).toFixed(2)} ${teethTop.toFixed(2)} Q ${(mcx + teethW).toFixed(2)} ${teethBot.toFixed(2)} ${(mcx + teethW - 1.5).toFixed(2)} ${teethBot.toFixed(2)} L ${(mcx - teethW + 1.5).toFixed(2)} ${teethBot.toFixed(2)} Q ${(mcx - teethW).toFixed(2)} ${teethBot.toFixed(2)} ${(mcx - teethW).toFixed(2)} ${teethTop.toFixed(2)} Z`;

  const shadowBot = mcy + Math.min(4.2, dropH * 0.42);
  const shadowD = `M ${(mcx - halfW).toFixed(2)} ${(mcy - 2).toFixed(2)} L ${(mcx + halfW).toFixed(2)} ${(mcy - 2).toFixed(2)} Q ${mcx.toFixed(2)} ${shadowBot.toFixed(2)} ${(mcx - halfW).toFixed(2)} ${(mcy - 2).toFixed(2)} Z`;

  return { cavityD, tongueD, teethD, shadowD };
}

export interface DoctorOtterLiveRigProps {
  /** Enables true 60 FPS multi-phoneme lip-sync and expressive speaking head nods. */
  speaking?: boolean;
  /** Amplifies gesture arc and bounce amplitude for the full-screen welcome showcase. */
  energetic?: boolean;
  /** Optional `data-testid` applied to the speaking mouth layer (used by welcome intro tests). */
  mouthTestId?: string;
  /** Optional accessible alt text on the base character frame. */
  altText?: string;
  /** Additional classes applied to the root rig wrapper. */
  className?: string;
}

/**
 * True 60 FPS Choreographed 3D Sea Otter Puppet Rig for Doctor Nong MorTech.
 * Cycles smoothly across 6 expressive gestures (welcome wave, clipboard presentation,
 * polite bow, celebratory cheer, curious head-tilt, conversational explaining) with
 * exponential spring damping, real-time whisker flexion, blinking, and jaw lip-sync
 * inside flat 2D z-ordered stacking (zero Z-buffer clipping).
 */
export const DoctorOtterLiveRig = memo(function DoctorOtterLiveRig({
  speaking = false,
  energetic = false,
  mouthTestId = 'otter-rig-mouth-layer',
  altText = 'น้องหมอเทค คุณหมอนากทะเล 3 มิติ',
  className = '',
}: DoctorOtterLiveRigProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const clipId = `otterMouthClip-${uid}`;

  const rootRef = useRef<HTMLDivElement | null>(null);
  const tailRef = useRef<HTMLImageElement | null>(null);
  const armRightRef = useRef<HTMLImageElement | null>(null);
  const bodyRef = useRef<HTMLImageElement | null>(null);
  const armLeftRef = useRef<HTMLImageElement | null>(null);
  const headRef = useRef<HTMLDivElement | null>(null);
  const jawRef = useRef<HTMLImageElement | null>(null);
  const whiskersLeftRef = useRef<SVGGElement | null>(null);
  const whiskersRightRef = useRef<SVGGElement | null>(null);
  const blinkRef = useRef<HTMLImageElement | null>(null);
  const mouthSvgRef = useRef<SVGSVGElement | null>(null);
  const mouthFlexRef = useRef<SVGGElement | null>(null);
  const mouthImageRef = useRef<SVGImageElement | null>(null);

  const initialLip = sampleOtterLipSync(speaking ? 0.34 : 0, speaking);
  const initialVisemeIdx = selectOtterVisemeIndex(initialLip);

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      typeof window.requestAnimationFrame !== 'function'
    ) {
      return;
    }

    let rafId = 0;
    let lastVisemeIdx = -1;
    const startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let prevMs = startMs;
    let smoothedKin = sampleOtterKinematics(0, speaking, energetic);
    let smoothedLip = sampleOtterLipSync(0, speaking);

    const stepFrame = (nowMs: number) => {
      if (typeof document !== 'undefined' && document.hidden) {
        prevMs = nowMs;
        rafId = window.requestAnimationFrame(stepFrame);
        return;
      }

      const dtSec = Math.max(1 / 240, Math.min(0.05, (nowMs - prevMs) / 1000));
      prevMs = nowMs;
      const t = (nowMs - startMs) / 1000;

      const rawKin = sampleOtterKinematics(t, speaking, energetic);
      const rawLip = sampleOtterLipSync(t, speaking);

      const kBody = 1 - Math.exp(-10.5 * dtSec);
      const kLimb = 1 - Math.exp(-12.5 * dtSec);
      const kMouth = 1 - Math.exp(-24.0 * dtSec);
      const damp = (cur: number, nxt: number, alpha: number) => cur + (nxt - cur) * alpha;

      smoothedKin = {
        activeGesture: rawKin.activeGesture,
        rootRotateDeg: damp(smoothedKin.rootRotateDeg, rawKin.rootRotateDeg, kBody),
        rootY: damp(smoothedKin.rootY, rawKin.rootY, kBody),
        rootScaleX: damp(smoothedKin.rootScaleX, rawKin.rootScaleX, kBody),
        rootScaleY: damp(smoothedKin.rootScaleY, rawKin.rootScaleY, kBody),
        bodyScaleX: damp(smoothedKin.bodyScaleX, rawKin.bodyScaleX, kBody),
        bodyScaleY: damp(smoothedKin.bodyScaleY, rawKin.bodyScaleY, kBody),
        tailRotateDeg: damp(smoothedKin.tailRotateDeg, rawKin.tailRotateDeg, kLimb),
        tailScaleX: damp(smoothedKin.tailScaleX, rawKin.tailScaleX, kLimb),
        armRightRotateDeg: damp(smoothedKin.armRightRotateDeg, rawKin.armRightRotateDeg, kLimb),
        armRightY: damp(smoothedKin.armRightY, rawKin.armRightY, kLimb),
        armLeftRotateDeg: damp(smoothedKin.armLeftRotateDeg, rawKin.armLeftRotateDeg, kLimb),
        armLeftY: damp(smoothedKin.armLeftY, rawKin.armLeftY, kLimb),
        headRotateZ: damp(smoothedKin.headRotateZ, rawKin.headRotateZ, kBody),
        headRotateY: damp(smoothedKin.headRotateY, rawKin.headRotateY, kBody),
        headRotateX: damp(smoothedKin.headRotateX, rawKin.headRotateX, kBody),
        headY: damp(smoothedKin.headY, rawKin.headY, kBody),
        blinkOpacity: rawKin.blinkOpacity,
      };

      smoothedLip = {
        jawOpen: damp(smoothedLip.jawOpen, rawLip.jawOpen, kMouth),
        mouthWidth: damp(smoothedLip.mouthWidth, rawLip.mouthWidth, kMouth),
        lipRound: damp(smoothedLip.lipRound, rawLip.lipRound, kMouth),
        tongueLift: damp(smoothedLip.tongueLift, rawLip.tongueLift, kMouth),
        cheekLift: damp(smoothedLip.cheekLift, rawLip.cheekLift, kLimb),
        noseTwitch: damp(smoothedLip.noseTwitch, rawLip.noseTwitch, kLimb),
        whiskerFlex: damp(smoothedLip.whiskerFlex, rawLip.whiskerFlex, kLimb),
        mouthOpacity: damp(smoothedLip.mouthOpacity, rawLip.mouthOpacity, kMouth),
        teethOpacity: damp(smoothedLip.teethOpacity, rawLip.teethOpacity, kMouth),
      };

      const toPctY = (rigUnits: number) => `${((rigUnits / 420) * 100).toFixed(3)}%`;

      if (rootRef.current) {
        rootRef.current.style.transform = `translate3d(0, ${toPctY(smoothedKin.rootY)}, 0) rotate(${smoothedKin.rootRotateDeg.toFixed(3)}deg) scale(${smoothedKin.rootScaleX.toFixed(4)}, ${smoothedKin.rootScaleY.toFixed(4)})`;
      }
      if (tailRef.current) {
        tailRef.current.style.transform = `rotate(${smoothedKin.tailRotateDeg.toFixed(2)}deg) scaleX(${smoothedKin.tailScaleX.toFixed(4)})`;
      }
      if (armRightRef.current) {
        armRightRef.current.style.transform = `translate3d(0, ${toPctY(smoothedKin.armRightY)}, 0) rotate(${smoothedKin.armRightRotateDeg.toFixed(2)}deg)`;
      }
      if (bodyRef.current) {
        bodyRef.current.style.transform = `scale(${smoothedKin.bodyScaleX.toFixed(4)}, ${smoothedKin.bodyScaleY.toFixed(4)})`;
      }
      if (armLeftRef.current) {
        armLeftRef.current.style.transform = `translate3d(0, ${toPctY(smoothedKin.armLeftY)}, 0) rotate(${smoothedKin.armLeftRotateDeg.toFixed(2)}deg)`;
      }
      if (headRef.current) {
        headRef.current.style.transform = `perspective(900px) translate3d(0, ${toPctY(smoothedKin.headY)}, 0) rotateZ(${smoothedKin.headRotateZ.toFixed(2)}deg) rotateY(${smoothedKin.headRotateY.toFixed(2)}deg) rotateX(${smoothedKin.headRotateX.toFixed(2)}deg)`;
      }
      if (jawRef.current) {
        // When real 3D talk sprite is active, let the sprite carry its coherent lower chin fur smoothly
        jawRef.current.style.opacity = speaking && smoothedLip.mouthOpacity > 0.05 ? '0' : '1';
      }

      const whAngle =
        smoothedLip.whiskerFlex * (speaking ? 4.2 : 1.5) + Math.sin(t * 2.6) * 1.4;
      const whLift = -smoothedLip.cheekLift * 1.3;
      if (whiskersLeftRef.current) {
        whiskersLeftRef.current.setAttribute(
          'transform',
          `translate(0, ${whLift.toFixed(2)}) rotate(${(-whAngle).toFixed(2)}, 131, 134)`,
        );
      }
      if (whiskersRightRef.current) {
        whiskersRightRef.current.setAttribute(
          'transform',
          `translate(0, ${whLift.toFixed(2)}) rotate(${whAngle.toFixed(2)}, 179, 136)`,
        );
      }

      if (blinkRef.current) {
        blinkRef.current.style.opacity = smoothedKin.blinkOpacity.toFixed(3);
      }

      if (speaking && mouthSvgRef.current) {
        mouthSvgRef.current.style.opacity = smoothedLip.mouthOpacity.toFixed(3);
        const visemeIdx = selectOtterVisemeIndex(smoothedLip);
        if (visemeIdx !== lastVisemeIdx && mouthImageRef.current) {
          lastVisemeIdx = visemeIdx;
          mouthImageRef.current.setAttribute(
            'x',
            String(OTTER_RIG_VISEME_BOX.x - visemeIdx * OTTER_RIG_VISEME_BOX.width),
          );
        }
        // Subtle continuous 60 FPS muscle stretch around upper lip anchor (154.5, 141) between viseme frames
        if (mouthFlexRef.current) {
          const sx = 1 + (smoothedLip.mouthWidth - 1) * 0.04;
          const sy = 0.985 + smoothedLip.jawOpen * 0.035;
          mouthFlexRef.current.setAttribute(
            'transform',
            `translate(154.5, 141) scale(${sx.toFixed(4)}, ${sy.toFixed(4)}) translate(-154.5, -141)`,
          );
        }
      }

      rafId = window.requestAnimationFrame(stepFrame);
    };

    rafId = window.requestAnimationFrame(stepFrame);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [speaking, energetic]);

  return (
    <div
      data-testid="doctor-otter-live-rig"
      data-rig-speaking={speaking ? 'true' : 'false'}
      data-rig-fps="60"
      data-rig-gestures={OTTER_CHOREOGRAPHY_GESTURES.length}
      className={`relative h-full w-full select-none pointer-events-none ${className}`}
    >
      {/* Root Skeletal Container: flat 2D stacking prevents Z-buffer clipping over head/mouth */}
      <div
        ref={rootRef}
        className="relative h-full w-full"
        style={{
          isolation: 'isolate',
          transformOrigin: OTTER_RIG_PIVOTS.root,
          willChange: 'transform',
        }}
      >
        {/* Layer 1 (Back): Long Tapered Muscular River-Otter Tail */}
        <img
          ref={tailRef}
          data-testid="otter-rig-tail"
          src={OTTER_RIG_TAIL_SRC}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="pointer-events-none absolute inset-0 z-[1] h-full w-full select-none object-contain object-bottom"
          style={{
            transformOrigin: OTTER_RIG_PIVOTS.tail,
            willChange: 'transform',
          }}
        />

        {/* Layer 2 (Back-Socket): Right Expressive Arm (Waves, Cheers, Points, Bows) */}
        <img
          ref={armRightRef}
          data-testid="otter-rig-arm-right"
          src={OTTER_RIG_ARM_RIGHT_SRC}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="pointer-events-none absolute inset-0 z-[2] h-full w-full select-none object-contain object-bottom"
          style={{
            transformOrigin: OTTER_RIG_PIVOTS.armRight,
            willChange: 'transform',
          }}
        />

        {/* Layer 3 (Mid): Clean Doctor Torso (Scrubs + White Lab Coat + Stethoscope + Legs) */}
        <img
          ref={bodyRef}
          data-testid="otter-rig-body"
          src={OTTER_RIG_BODY_SRC}
          alt={altText}
          draggable={false}
          className="pointer-events-none absolute inset-0 z-[3] h-full w-full select-none object-contain object-bottom"
          style={{
            transformOrigin: OTTER_RIG_PIVOTS.body,
            willChange: 'transform',
          }}
        />

        {/* Layer 4 (Front): Left Arm + Patient-Record Clipboard Presentation & Counterbalance */}
        <img
          ref={armLeftRef}
          data-testid="otter-rig-arm-left"
          src={OTTER_RIG_ARM_LEFT_SRC}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="pointer-events-none absolute inset-0 z-[4] h-full w-full select-none object-contain object-bottom"
          style={{
            transformOrigin: OTTER_RIG_PIVOTS.armLeft,
            willChange: 'transform',
          }}
        />

        {/* Layer 5 (Top Child): Realistic Otter Head + 16-Viseme Real-3D Mouth + Whiskers + Blink */}
        <div
          ref={headRef}
          data-testid="otter-rig-head"
          className="pointer-events-none absolute inset-0 z-[5]"
          style={{
            transformOrigin: OTTER_RIG_PIVOTS.head,
            willChange: 'transform',
          }}
        >
          {/* 5a: Realistic Streamlined Otter Head */}
          <img
            src={OTTER_RIG_HEAD_SRC}
            alt=""
            aria-hidden="true"
            draggable={false}
            className="pointer-events-none relative z-[1] h-full w-full select-none object-contain object-bottom"
          />

          {/* 5b: True 60 FPS Real-3D Multi-Viseme Mouth & Chin Sprite Strip (Zero Cartoon Sticker) */}
          {speaking && (
            <svg
              ref={mouthSvgRef}
              data-testid={mouthTestId}
              data-mouth-style="real-3d-visemes"
              data-viseme-count={OTTER_RIG_VISEME_COUNT}
              viewBox="0 0 318 420"
              preserveAspectRatio="xMidYMax meet"
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 z-[2] h-full w-full select-none"
              style={{ opacity: initialLip.mouthOpacity }}
            >
              <defs>
                <clipPath id={clipId}>
                  <rect
                    x={OTTER_RIG_VISEME_BOX.x}
                    y={OTTER_RIG_VISEME_BOX.y}
                    width={OTTER_RIG_VISEME_BOX.width}
                    height={OTTER_RIG_VISEME_BOX.height}
                  />
                </clipPath>
              </defs>
              <g clipPath={`url(#${clipId})`}>
                <g ref={mouthFlexRef}>
                  <image
                    ref={mouthImageRef}
                    href={OTTER_RIG_TALK_SHEET_SRC}
                    x={OTTER_RIG_VISEME_BOX.x - initialVisemeIdx * OTTER_RIG_VISEME_BOX.width}
                    y={OTTER_RIG_VISEME_BOX.y}
                    width={OTTER_RIG_VISEME_BOX.width * OTTER_RIG_VISEME_COUNT}
                    height={OTTER_RIG_VISEME_BOX.height}
                    preserveAspectRatio="none"
                  />
                </g>
              </g>
            </svg>
          )}

          {/* 5c: Articulated Furry Lower Chin Asset */}
          <img
            ref={jawRef}
            data-testid="otter-rig-jaw"
            src={OTTER_RIG_JAW_SRC}
            alt=""
            aria-hidden="true"
            draggable={false}
            className="pointer-events-none absolute inset-0 z-[3] h-full w-full select-none object-contain object-bottom"
            style={{
              opacity: speaking && initialLip.mouthOpacity > 0.05 ? 0 : 1,
              transformOrigin: OTTER_RIG_PIVOTS.jaw,
              willChange: 'transform, opacity',
            }}
          />

          {/* 5d: Live 60 FPS Spring-Animated Silky White River-Otter Whiskers */}
          <svg
            data-testid="otter-rig-whiskers"
            viewBox="0 0 318 420"
            preserveAspectRatio="xMidYMax meet"
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-[4] h-full w-full select-none overflow-visible"
          >
            <g ref={whiskersLeftRef} fill="none" strokeLinecap="round">
              <path d="M 131 129 Q 103 122 68 126" stroke="#FAF6EE" strokeOpacity="0.88" strokeWidth="1.35" />
              <path d="M 129 132 Q 96 131 59 139" stroke="#FAF6EE" strokeOpacity="0.92" strokeWidth="1.45" />
              <path d="M 127 135 Q 96 141 62 152" stroke="#F8F2E6" strokeOpacity="0.86" strokeWidth="1.3" />
              <path d="M 131 138 Q 102 147 73 161" stroke="#F6EFE2" strokeOpacity="0.78" strokeWidth="1.15" />
              <path d="M 134 140 Q 109 152 86 167" stroke="#F4ECDE" strokeOpacity="0.68" strokeWidth="1.0" />
            </g>
            <g ref={whiskersRightRef} fill="none" strokeLinecap="round">
              <path d="M 177 131 Q 206 124 242 128" stroke="#FAF6EE" strokeOpacity="0.88" strokeWidth="1.35" />
              <path d="M 180 134 Q 213 134 250 143" stroke="#FAF6EE" strokeOpacity="0.92" strokeWidth="1.45" />
              <path d="M 182 137 Q 214 143 248 156" stroke="#F8F2E6" strokeOpacity="0.86" strokeWidth="1.3" />
              <path d="M 179 140 Q 208 149 239 163" stroke="#F6EFE2" strokeOpacity="0.78" strokeWidth="1.15" />
              <path d="M 175 142 Q 202 154 226 169" stroke="#F4ECDE" strokeOpacity="0.68" strokeWidth="1.0" />
            </g>
          </svg>

          {/* 5e: Organic 60 FPS Eyelid Blink Overlay (Upper Eyes Only) */}
          <img
            ref={blinkRef}
            data-testid="otter-rig-blink-layer"
            src={OTTER_RIG_HEAD_BLINK_SRC}
            alt=""
            aria-hidden="true"
            draggable={false}
            className="pointer-events-none absolute inset-0 z-[5] h-full w-full select-none object-contain object-bottom"
            style={{ opacity: 0 }}
          />
        </div>
      </div>
    </div>
  );
});

export default DoctorOtterLiveRig;
