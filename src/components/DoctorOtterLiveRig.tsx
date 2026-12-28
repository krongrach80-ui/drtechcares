import React, { memo, useEffect, useId, useRef, useState } from 'react';
import {
  createOtterLive2DWebGLRenderer,
  deformHeadMeshVertex,
  type OtterWebGLRenderer,
} from '../utils/otterLive2DWebGL';
import {
  createOtterNotFoundCinemaWebGLRenderer,
  type OtterNotFoundCinemaRenderer,
} from '../utils/otterNotFoundCinemaWebGL';

export const OTTER_RIG_TAIL_SRC = '/mascot/rig/otter-rig-tail.png';
export const OTTER_RIG_TAIL_SHEET_SRC = '/mascot/rig/otter-rig-tail-sheet.png';
export const OTTER_RIG_BODY_SRC = '/mascot/rig/otter-rig-body.png';
export const OTTER_RIG_LEGS_SRC = '/mascot/rig/otter-rig-legs.png';
export const OTTER_RIG_TORSO_SRC = '/mascot/rig/otter-rig-torso.png';
export const OTTER_RIG_ARM_RIGHT_SRC = '/mascot/rig/otter-rig-arm-right.png';
export const OTTER_RIG_ARM_RIGHT_UPPER_SRC = '/mascot/rig/otter-rig-arm-right-upper.png';
export const OTTER_RIG_ARM_RIGHT_PAW_SRC = '/mascot/rig/otter-rig-arm-right-paw.png';
export const OTTER_RIG_ARM_LEFT_SRC = '/mascot/rig/otter-rig-arm-left.png';
export const OTTER_RIG_ARM_LEFT_SLEEVE_SRC = '/mascot/rig/otter-rig-arm-left-sleeve.png';
export const OTTER_RIG_CLIPBOARD_HAND_SRC = '/mascot/rig/otter-rig-clipboard-hand.png';
export const OTTER_RIG_HEAD_SRC = '/mascot/rig/otter-rig-head.png';
export const OTTER_RIG_HEAD_EYES_OPEN_SRC = '/mascot/rig/otter-rig-head-eyes-open.png';
export const OTTER_RIG_MUZZLE_SRC = '/mascot/rig/otter-rig-muzzle.png';
export const OTTER_RIG_EYE_PUPILS_SRC = '/mascot/rig/otter-rig-eye-pupils.png';
export const OTTER_RIG_EAR_LEFT_SRC = '/mascot/rig/otter-rig-ear-left.png';
export const OTTER_RIG_EAR_RIGHT_SRC = '/mascot/rig/otter-rig-ear-right.png';
export const OTTER_RIG_HEAD_TALK_SRC = '/mascot/rig/otter-rig-head-talk.png';
export const OTTER_RIG_TALK_SHEET_SRC = '/mascot/rig/otter-rig-talk-sheet.png';
export const OTTER_RIG_HEAD_BLINK_SRC = '/mascot/rig/otter-rig-head-blink.png';
export const OTTER_RIG_WINK_RIGHT_SRC = '/mascot/rig/otter-rig-wink-right.png';
export const OTTER_RIG_JAW_SRC = '/mascot/rig/otter-rig-jaw.png';

export const OTTER_RIG_ASSET_VERSION = '20261214v20';

export const OTTER_NOT_FOUND_PEEK_SRC = '/mascot/notfound/otter-notfound-peek.png';
export const OTTER_NOT_FOUND_SEARCH_SRC = '/mascot/notfound/otter-notfound-search.png';
export const OTTER_NOT_FOUND_CONFUSED_SRC = '/mascot/notfound/otter-notfound-confused.png';
export const OTTER_NOT_FOUND_SURPRISED_SRC = '/mascot/notfound/otter-notfound-surprised.png';
export const OTTER_NOT_FOUND_CROSS_X_SRC = '/mascot/notfound/otter-notfound-cross-x.png';
export const OTTER_NOT_FOUND_WAVE_NO_SRC = '/mascot/notfound/otter-notfound-wave-no.png';
export const OTTER_NOT_FOUND_EMPTY_CHART_SRC = '/mascot/notfound/otter-notfound-empty-chart.png';

export type OtterNotFoundPoseKey =
  | 'peek'
  | 'search'
  | 'confused'
  | 'surprised'
  | 'cross-x'
  | 'wave-no'
  | 'empty-chart';

export function withRigVersion(src: string): string {
  return `${src}?v=${OTTER_RIG_ASSET_VERSION}`;
}

export const OTTER_RIG_TARGET_FPS = 60;
export const OTTER_RIG_LAYERS_COUNT = 15;
export const OTTER_RIG_VISEME_COUNT = 16;
export const OTTER_RIG_VISEME_BOX = { x: 110, y: 82, width: 120, height: 62 } as const;
export const OTTER_RIG_TAIL_FRAME_COUNT = 24;
export const OTTER_RIG_TAIL_BOX = { x: 194, y: 300, width: 124, height: 118 } as const;

export const OTTER_EYE_CLIP_LEFT = {
  cx: 143.94,
  cy: 67.82,
  rx: 10.62,
  ry: 9.93,
  rotDeg: 0.0,
} as const;

export const OTTER_EYE_CLIP_RIGHT = {
  cx: 197.71,
  cy: 67.82,
  rx: 10.62,
  ry: 9.93,
  rotDeg: 0.0,
} as const;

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

export type OtterRigChoreographyMode = 'welcome' | 'not-found-peekaboo' | 'intro-fly-land-greet';

export const OTTER_NOT_FOUND_PHASES = [
  'peekaboo-creep',
  'peekaboo-peer',
  'peekaboo-emerge',
  'check-clipboard',
  'shake-not-found',
  'apologetic-hold',
  'peekaboo-tuck',
] as const;

export type OtterNotFoundPhase = (typeof OTTER_NOT_FOUND_PHASES)[number];

export const OTTER_NOT_FOUND_LOOP_SEC = 11.2;

export interface OtterNotFoundKinematicsFrame extends OtterKinematicsFrame {
  notFoundPhase: OtterNotFoundPhase;
  activeNotFoundPose: OtterNotFoundPoseKey;
  peekOffsetPct: number;
  peekScale: number;
  squashX: number;
  squashY: number;
  searchCueOpacity: number;
  notFoundCueOpacity: number;
  holoScanProgress: number;
  holoAlertIntensity: number;
  thinkBubbleOpacity: number;
  pawGripOpacity: number;
}

/** Exact anatomical joint pivot origins calibrated to the 318x420 viewBox coordinate system. */
export const OTTER_RIG_PIVOTS = {
  root: '51.5% 95%',
  legs: '51.5% 97%',
  waist: '51.5% 73.0%',
  tail: '67.5% 83.8%',
  body: '51.5% 65%',
  armRight: '36.5% 34.8%',
  pawRight: '21.4% 36.2%',
  armLeft: '65.4% 34.8%',
  clipboardHand: '63.5% 57.1%',
  head: '53.8% 27.6%',
  eyesGroup: '53.8% 16.0%',
  muzzle: '53.5% 19.3%',
  earLeft: '36.8% 12.1%',
  earRight: '70.4% 12.1%',
  jaw: '53.5% 22.9%',
} as const;

export interface SpringState {
  value: number;
  velocity: number;
}

/**
 * Pure 2nd-order harmonic spring integrator using 2 sub-steps of semi-implicit Euler.
 * Produces authentic Pixar anticipation, inertial follow-through lag, and elastic settle
 * while remaining unconditionally stable across 60Hz–144Hz displays.
 */
export function stepSpring1D(
  state: SpringState,
  target: number,
  stiffness: number,
  damping: number,
  dtSec: number,
): SpringState {
  const safeDt = Math.max(1 / 240, Math.min(0.04, Number.isFinite(dtSec) ? dtSec : 1 / 60));
  const h = safeDt * 0.5;
  let val = Number.isFinite(state.value) ? state.value : target;
  let vel = Number.isFinite(state.velocity) ? state.velocity : 0;

  for (let i = 0; i < 2; i += 1) {
    const force = stiffness * (target - val) - damping * vel;
    vel += force * h;
    val += vel * h;
  }

  return { value: val, velocity: vel };
}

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
  legsScaleX: number;
  legsScaleY: number;
  waistRotateDeg: number;
  waistY: number;
  bodyScaleX: number;
  bodyScaleY: number;
  tailRotateDeg: number;
  tailScaleX: number;
  tailWavePhase: number;
  armRightRotateDeg: number;
  armRightX: number;
  armRightY: number;
  pawRightRotateDeg: number;
  armLeftRotateDeg: number;
  armLeftX: number;
  armLeftY: number;
  clipboardWristDeg: number;
  clipboardSheenProgress: number;
  headRotateZ: number;
  headRotateY: number;
  headRotateX: number;
  headY: number;
  muzzleParallaxX: number;
  muzzleParallaxY: number;
  eyesParallaxX: number;
  eyesParallaxY: number;
  earLeftParallaxX: number;
  earRightParallaxX: number;
  earLeftScale: number;
  earRightScale: number;
  earLeftDeg: number;
  earRightDeg: number;
  eyeGazeX: number;
  eyeGazeY: number;
  blinkOpacity: number;
  winkRightOpacity: number;
  cheekSmileLift: number;
  browLiftY: number;
}

interface GestureTargetPose {
  waistLeanBias: number;
  armRightBias: number;
  armRightAmp: number;
  armRightFreq: number;
  armRightLift: number;
  pawRightAmp: number;
  armLeftBias: number;
  armLeftAmp: number;
  armLeftLift: number;
  clipboardWristBias: number;
  headZBias: number;
  headYBias: number;
  headXBias: number;
  headNodAmp: number;
  earPerkBias: number;
  earAsym: number;
  eyeGazeX: number;
  eyeGazeY: number;
  browLiftY: number;
  tailAmp: number;
  tailFreqMul: number;
  rootCrouchY: number;
  bounceAmp: number;
  chestLift: number;
  blinkAdd: number;
}

const GESTURE_TARGETS: Record<OtterChoreographyGesture, GestureTargetPose> = {
  'welcome-wave': {
    waistLeanBias: -2.6,
    armRightBias: 4.0,
    armRightAmp: 17.5,
    armRightFreq: 1.08,
    armRightLift: -1.8,
    pawRightAmp: 18.0,
    armLeftBias: -1.2,
    armLeftAmp: 2.8,
    armLeftLift: 0,
    clipboardWristBias: 1.5,
    headZBias: 5.0,
    headYBias: -6.5,
    headXBias: 1.0,
    headNodAmp: 2.5,
    earPerkBias: 7.5,
    earAsym: 1.5,
    eyeGazeX: -1.45,
    eyeGazeY: -0.65,
    browLiftY: -0.85,
    tailAmp: 12.8,
    tailFreqMul: 1.0,
    rootCrouchY: 0,
    bounceAmp: 2.4,
    chestLift: 0.012,
    blinkAdd: 0,
  },
  'present-clipboard': {
    waistLeanBias: 2.8,
    armRightBias: -9.0,
    armRightAmp: 5.2,
    armRightFreq: 0.65,
    armRightLift: 1.2,
    pawRightAmp: 6.5,
    armLeftBias: -11.5,
    armLeftAmp: 3.6,
    armLeftLift: -4.8,
    clipboardWristBias: -10.5,
    headZBias: -3.4,
    headYBias: 10.5,
    headXBias: 4.8,
    headNodAmp: 2.8,
    earPerkBias: 4.0,
    earAsym: -2.0,
    eyeGazeX: 2.1,
    eyeGazeY: 1.25,
    browLiftY: -0.35,
    tailAmp: 9.5,
    tailFreqMul: 0.85,
    rootCrouchY: -0.8,
    bounceAmp: 1.6,
    chestLift: 0.016,
    blinkAdd: 0,
  },
  'thai-bow-greet': {
    waistLeanBias: 4.8,
    armRightBias: -11.0,
    armRightAmp: 3.2,
    armRightFreq: 0.5,
    armRightLift: 2.2,
    pawRightAmp: 4.5,
    armLeftBias: 2.5,
    armLeftAmp: 2.0,
    armLeftLift: 1.5,
    clipboardWristBias: 3.0,
    headZBias: 0.5,
    headYBias: 0,
    headXBias: 9.0,
    headNodAmp: 1.5,
    earPerkBias: -7.5,
    earAsym: 0,
    eyeGazeX: 0.0,
    eyeGazeY: 1.05,
    browLiftY: 0.35,
    tailAmp: 7.5,
    tailFreqMul: 0.72,
    rootCrouchY: 3.2,
    bounceAmp: 0.9,
    chestLift: -0.006,
    blinkAdd: 0, // Solid sliding eyelid close driven deterministically in sampleOtterKinematics
  },
  'energetic-cheer': {
    waistLeanBias: -1.8,
    armRightBias: 8.5,
    armRightAmp: 19.5,
    armRightFreq: 1.38,
    armRightLift: -3.6,
    pawRightAmp: 20.0,
    armLeftBias: -5.5,
    armLeftAmp: 5.0,
    armLeftLift: -2.4,
    clipboardWristBias: -6.0,
    headZBias: 2.5,
    headYBias: 5.0,
    headXBias: -1.6,
    headNodAmp: 3.2,
    earPerkBias: 11.0,
    earAsym: 2.5,
    eyeGazeX: 0.25,
    eyeGazeY: -1.05,
    browLiftY: -1.4,
    tailAmp: 16.5,
    tailFreqMul: 1.35,
    rootCrouchY: -2.0,
    bounceAmp: 3.8,
    chestLift: 0.024,
    blinkAdd: 0,
  },
  'attentive-head-tilt': {
    waistLeanBias: -3.4,
    armRightBias: -4.0,
    armRightAmp: 7.5,
    armRightFreq: 0.72,
    armRightLift: 0.4,
    pawRightAmp: 9.0,
    armLeftBias: -2.5,
    armLeftAmp: 2.8,
    armLeftLift: -1.0,
    clipboardWristBias: -3.0,
    headZBias: -8.2,
    headYBias: -10.5,
    headXBias: 1.8,
    headNodAmp: 2.0,
    earPerkBias: 4.5,
    earAsym: 7.5,
    eyeGazeX: -1.75,
    eyeGazeY: 0.2,
    browLiftY: -1.1,
    tailAmp: 13.5,
    tailFreqMul: 1.12,
    rootCrouchY: 0.5,
    bounceAmp: 1.5,
    chestLift: 0.01,
    blinkAdd: 0,
  },
  'warm-explaining': {
    waistLeanBias: 1.4,
    armRightBias: 1.5,
    armRightAmp: 12.5,
    armRightFreq: 0.92,
    armRightLift: -1.2,
    pawRightAmp: 13.5,
    armLeftBias: -6.5,
    armLeftAmp: 4.5,
    armLeftLift: -2.5,
    clipboardWristBias: -6.5,
    headZBias: 4.0,
    headYBias: 6.0,
    headXBias: 2.8,
    headNodAmp: 3.4,
    earPerkBias: 5.5,
    earAsym: -2.5,
    eyeGazeX: 0.9,
    eyeGazeY: -0.22,
    browLiftY: -0.6,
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

function clampRange(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/** C2-continuous quintic smootherstep (zero velocity & zero acceleration discontinuity at edges). */
function smootherstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/** Returns the primary choreographed gesture active at `timeSec`. */
export function getActiveOtterGesture(timeSec: number): OtterChoreographyGesture {
  const tWrap =
    ((Math.max(0, timeSec) % OTTER_CHOREOGRAPHY_LOOP_SEC) + OTTER_CHOREOGRAPHY_LOOP_SEC) %
    OTTER_CHOREOGRAPHY_LOOP_SEC;
  const idx =
    Math.floor(tWrap / OTTER_CHOREOGRAPHY_ACT_DURATION_SEC) %
    OTTER_CHOREOGRAPHY_GESTURES.length;
  return OTTER_CHOREOGRAPHY_GESTURES[idx];
}

function sampleC2BlendedChoreography(
  timeSec: number,
  energetic: boolean,
): {
  gesture: OtterChoreographyGesture;
  localTimeSec: number;
  pose: GestureTargetPose;
} {
  const n = OTTER_CHOREOGRAPHY_GESTURES.length;
  const actDur = OTTER_CHOREOGRAPHY_ACT_DURATION_SEC;
  const loopDur = OTTER_CHOREOGRAPHY_LOOP_SEC;
  const tWrap = ((Math.max(0, timeSec) % loopDur) + loopDur) % loopDur;
  const idx = Math.floor(tWrap / actDur) % n;
  const localT = tWrap - idx * actDur;
  // Blend smoothly over 0.72s across neighboring acts using C2 quintic curve (never snaps);
  // give eye gaze an extra-silky 0.98s glide window so cross-screen glances feel buttery smooth!
  const blendWindow = 0.72;
  const eyeBlendWindow = 0.98;
  const nextIdx = (idx + 1) % n;
  const blendAlpha =
    localT > actDur - blendWindow ? smootherstep(actDur - blendWindow, actDur, localT) : 0;
  const eyeBlendAlpha =
    localT > actDur - eyeBlendWindow ? smootherstep(actDur - eyeBlendWindow, actDur, localT) : 0;

  const curG = GESTURE_TARGETS[OTTER_CHOREOGRAPHY_GESTURES[idx]];
  const nxtG = GESTURE_TARGETS[OTTER_CHOREOGRAPHY_GESTURES[nextIdx]];
  const scaleE = energetic ? 1.12 : 0.86;
  const lerp = (a: number, b: number) => a + (b - a) * blendAlpha;
  const lerpEye = (a: number, b: number) => a + (b - a) * eyeBlendAlpha;

  const pose: GestureTargetPose = {
    waistLeanBias: lerp(curG.waistLeanBias, nxtG.waistLeanBias) * scaleE,
    armRightBias: lerp(curG.armRightBias, nxtG.armRightBias),
    armRightAmp: lerp(curG.armRightAmp, nxtG.armRightAmp) * scaleE,
    armRightFreq: lerp(curG.armRightFreq, nxtG.armRightFreq),
    armRightLift: lerp(curG.armRightLift, nxtG.armRightLift) * scaleE,
    pawRightAmp: lerp(curG.pawRightAmp, nxtG.pawRightAmp) * scaleE,
    armLeftBias: lerp(curG.armLeftBias, nxtG.armLeftBias),
    armLeftAmp: lerp(curG.armLeftAmp, nxtG.armLeftAmp) * scaleE,
    armLeftLift: lerp(curG.armLeftLift, nxtG.armLeftLift) * scaleE,
    clipboardWristBias: lerp(curG.clipboardWristBias, nxtG.clipboardWristBias) * scaleE,
    headZBias: lerp(curG.headZBias, nxtG.headZBias) * scaleE,
    headYBias: lerp(curG.headYBias, nxtG.headYBias) * scaleE,
    headXBias: lerp(curG.headXBias, nxtG.headXBias) * scaleE,
    headNodAmp: lerp(curG.headNodAmp, nxtG.headNodAmp) * scaleE,
    earPerkBias: lerp(curG.earPerkBias, nxtG.earPerkBias) * scaleE,
    earAsym: lerp(curG.earAsym, nxtG.earAsym) * scaleE,
    eyeGazeX: lerpEye(curG.eyeGazeX, nxtG.eyeGazeX),
    eyeGazeY: lerpEye(curG.eyeGazeY, nxtG.eyeGazeY),
    browLiftY: lerpEye(curG.browLiftY, nxtG.browLiftY),
    tailAmp: lerp(curG.tailAmp, nxtG.tailAmp) * scaleE,
    tailFreqMul: lerp(curG.tailFreqMul, nxtG.tailFreqMul),
    rootCrouchY: lerp(curG.rootCrouchY, nxtG.rootCrouchY),
    bounceAmp: lerp(curG.bounceAmp, nxtG.bounceAmp) * scaleE,
    chestLift: lerp(curG.chestLift, nxtG.chestLift),
    blinkAdd: lerp(curG.blinkAdd, nxtG.blinkAdd),
  };

  return {
    gesture: OTTER_CHOREOGRAPHY_GESTURES[idx],
    localTimeSec: localT,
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
  const tongueLift = clamp01(
    0.28 + 0.48 * Math.max(0, Math.sin(t * Math.PI * 2 * 3.1 + 0.8)) * jawOpen,
  );
  const cheekLift = clamp01(0.22 + 0.45 * jawOpen * (1.0 - lipRound * 0.5));
  const noseTwitch = Math.sin(t * Math.PI * 2 * 2.9) * (0.28 + 0.72 * jawOpen);
  const whiskerFlex = Math.sin(t * Math.PI * 2 * 3.75 - 0.35) * (0.32 + 0.68 * jawOpen);

  const mouthOpacity = smootherstep(0.03, 0.14, jawOpen);
  const teethOpacity = clamp01(
    smootherstep(0.24, 0.55, jawOpen) * smootherstep(0.86, 1.12, mouthWidth),
  );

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
 * Pixar 3-beat phrasing envelope within each choreographed act (`anticipation -> accent -> moving hold`):
 * breaks monotonous metronomic sine curves while keeping all blink/wink timing windows exact.
 */
function samplePixarActBeat(localTimeSec: number, actDurationSec: number) {
  const prepIn = smootherstep(0.0, 0.24, localTimeSec);
  const prepOut = 1 - smootherstep(0.24, 0.52, localTimeSec);
  const anticipation = prepIn * prepOut;

  const accentIn = smootherstep(0.3, 0.78, localTimeSec);
  const accentSettle = 1 - 0.22 * smootherstep(1.18, actDurationSec - 0.36, localTimeSec);
  const accent = accentIn * accentSettle;

  const holdWave = Math.sin(clamp01((localTimeSec - 0.85) / 1.1) * Math.PI);
  return { anticipation, accent, holdWave };
}

/**
 * Pure 60 FPS hierarchical 15-layer Live2D joint kinematics solver uniting:
 * - Curvilinear 24-frame S-wave flexible river-otter tail (`tailWavePhase`)
 * - Grounded legs + waist sway/bow split (feet stay firmly planted on floor)
 * - Elliptical figure-8 waving arm arcs & 2-joint wrist follow-through
 * - Live2D 2.5D volumetric head parallax (opposite ears, mid eyes, forward nose/muzzle)
 * - 100%-opaque physical sliding eyelid blink & playful wink curtains
 * - Living 3D eye gaze saccades, eyebrow lift, and Duchenne cheek smile lift
 */
export function sampleOtterKinematics(
  timeSec: number,
  speaking: boolean,
  energetic: boolean,
): OtterKinematicsFrame {
  const t = Math.max(0, timeSec);
  const tau = Math.PI * 2;
  const lip = sampleOtterLipSync(t, speaking);
  const { gesture, localTimeSec, pose } = sampleC2BlendedChoreography(t, energetic);
  const beat = samplePixarActBeat(localTimeSec, OTTER_CHOREOGRAPHY_ACT_DURATION_SEC);
  const speechEnergy = speaking ? lip.jawOpen : 0;

  // 1. Grounded floor pedestal anchor + anticipation dip & soft knee cushion squash
  const swayFreq = energetic ? 0.48 : 0.36;
  const rootRotateDeg = Math.sin(t * tau * swayFreq) * (energetic ? 0.78 : 0.5);
  const bounceWave = (Math.sin(t * tau * swayFreq * 2.0 + 0.35) - 1.0) * 0.5;
  const bounceY =
    bounceWave * pose.bounceAmp +
    beat.anticipation * (energetic ? 1.85 : 1.05) -
    beat.accent * (energetic ? 0.9 : 0.45);
  const crouchComp = clamp01((pose.rootCrouchY + Math.max(0, -bounceY)) / 10.0);
  const legsScaleY = 1 - crouchComp * 0.048;
  const legsScaleX = 1 + crouchComp * 0.036;
  const rootY = bounceY * 0.42 + pose.rootCrouchY * 0.32;
  const rootSquash = Math.sin(t * tau * swayFreq * 2.0) * (energetic ? 0.008 : 0.004);
  const rootScaleX = 1 + rootSquash;
  const rootScaleY = 1 - rootSquash;

  // 2. Waist/upper-trunk sway & polite forward bow (isolated from grounded feet)
  const waistRotateDeg =
    pose.waistLeanBias * (0.86 + 0.22 * beat.accent) -
    beat.anticipation * (energetic ? 1.4 : 0.8) +
    Math.sin(t * tau * swayFreq - 0.25) * (energetic ? 2.6 : 1.7) +
    pose.headZBias * 0.16;
  const waistY = bounceY * 0.58 + pose.rootCrouchY * 0.68 - speechEnergy * 1.15;

  // 3. Physiological ribcage breathing + proud gesture chest expansion
  const breath = 0.5 + 0.5 * Math.sin(t * tau * 0.42);
  const bodyScaleX = 1 + breath * 0.013 + pose.chestLift * 0.4;
  const bodyScaleY = 1 + breath * 0.018 + pose.chestLift;

  // 4. Muscular river-otter flexible S-wave tail phase + subtle root hip counterbalance
  const tailFreq = (energetic ? 0.86 : 0.62) * pose.tailFreqMul;
  const tailRotateDeg =
    Math.sin(t * tau * tailFreq) * pose.tailAmp * (0.9 + 0.18 * beat.accent) +
    Math.sin(t * tau * tailFreq * 2.0 + 0.9) * (pose.tailAmp * 0.28) -
    waistRotateDeg * 0.32 +
    1.5;
  const tailScaleX = 1 + Math.cos(t * tau * tailFreq) * 0.028;
  const tailWavePhase = ((t * tailFreq) % 1.0 + 1.0) % 1.0;

  // 5. Right arm elliptical wave + nested wrist paw flick + speech cadence emphasis
  const speechPawKick = speechEnergy * (energetic ? 4.2 : 2.6) * Math.sin(t * tau * 2.2);
  const armRightRotateDeg =
    pose.armRightBias * (0.88 + 0.18 * beat.accent) -
    beat.anticipation * (energetic ? 3.2 : 1.8) +
    Math.sin(t * tau * pose.armRightFreq) * pose.armRightAmp +
    Math.sin(t * tau * pose.armRightFreq * 2.0 - 0.6) * (pose.armRightAmp * 0.16) +
    speechPawKick * 0.45;
  const armRightX = Math.cos(t * tau * pose.armRightFreq) * (energetic ? 1.85 : 1.1);
  const armRightY =
    pose.armRightLift -
    Math.abs(Math.sin(t * tau * pose.armRightFreq)) * (energetic ? 1.8 : 1.0);
  const pawRightRotateDeg =
    Math.sin(t * tau * pose.armRightFreq - 0.68) * pose.pawRightAmp +
    Math.sin(t * tau * pose.armRightFreq * 2.0 - 1.15) * (pose.pawRightAmp * 0.22) +
    speechPawKick;

  // 6. Left arm elliptical counterbalance + clipboard wrist tilt + specular gleam
  const armLeftRotateDeg =
    pose.armLeftBias + Math.sin(t * tau * 0.58 + 1.25) * pose.armLeftAmp;
  const armLeftX = Math.cos(t * tau * 0.58 + 1.25) * 0.85;
  const armLeftY = pose.armLeftLift + Math.sin(t * tau * 0.42 - 0.65) * 1.4;
  const clipboardWristDeg =
    pose.clipboardWristBias + Math.sin(t * tau * 0.58 + 0.45) * (pose.armLeftAmp * 1.35);
  const clipboardSheenProgress =
    gesture === 'present-clipboard' ? smootherstep(0.32, 1.88, localTimeSec) : 0;

  // 7. Head expressive gaze, bow/tilt, 3D turn & compact non-stretching speech accent bob
  const headRotateZ =
    pose.headZBias * (0.9 + 0.14 * beat.holdWave) + Math.sin(t * tau * 0.42 - 0.35) * 2.2;
  const headRotateY = pose.headYBias + Math.sin(t * tau * 0.35 + 0.8) * 3.4;
  const headRotateX =
    pose.headXBias * (0.88 + 0.16 * beat.accent) +
    beat.anticipation * (energetic ? 1.1 : 0.6) +
    Math.sin(t * tau * 0.62 + 0.3) * pose.headNodAmp +
    speechEnergy * 2.0;
  // Compact cozy head posture (`+0.2..+2.35`): gently nests chin onto the scrub collar, NEVER lifts/stretches the neck!
  const headY = clampRange(
    0.95 + Math.sin(t * tau * 0.42 - 0.45) * 0.55 + speechEnergy * 0.85,
    0.2,
    2.35,
  );

  // 8. Live2D 2.5D Volumetric Head Depth Parallax (opposite ears, mid eyes, forward muzzle!)
  const muzzleParallaxX = clampRange(headRotateY * 0.28, -3.2, 3.2);
  const muzzleParallaxY = clampRange(headRotateX * 0.14 + lip.noseTwitch * 0.35, -1.9, 1.9);
  const eyesParallaxX = clampRange(headRotateY * 0.13, -1.5, 1.5);
  const eyesParallaxY = clampRange(headRotateX * 0.07, -1.0, 1.0);
  const earLeftParallaxX = clampRange(-headRotateY * 0.22, -2.5, 2.5);
  const earRightParallaxX = clampRange(-headRotateY * 0.22, -2.5, 2.5);
  const earLeftScale = clampRange(1.0 - headRotateY * 0.0042, 0.94, 1.06);
  const earRightScale = clampRange(1.0 + headRotateY * 0.0042, 0.94, 1.06);

  // 9. Independent articulated otter ears
  const earWave = Math.sin(t * tau * 0.92 - 0.45) * (energetic ? 4.4 : 2.8);
  const earBounce = speechEnergy * 2.6;
  const earLeftDeg = clampRange(pose.earPerkBias + pose.earAsym + earWave + earBounce, -16, 18);
  const earRightDeg = clampRange(
    pose.earPerkBias - pose.earAsym - earWave * 0.72 + earBounce,
    -16,
    18,
  );

  // 10. Pixar Organic Fixation-Hold & Smooth C2 Gaze Glides (zero robotic sine buzz, C2-smooth across act seams!)
  // Eyes gently hold warm viewer eye-contact, smoothly arc to lead head turns, then settle softly back to 0 at seam.
  const glanceArc =
    smootherstep(0.18, 0.78, localTimeSec) *
    (1.0 - smootherstep(1.62, OTTER_CHOREOGRAPHY_ACT_DURATION_SEC - 0.08, localTimeSec));
  const softBreathDriftX = Math.sin(t * tau * 0.24 + 0.35) * 0.22;
  const softBreathDriftY = Math.sin(t * tau * 0.19 + 1.2) * 0.14;
  const gazeLeadX = clampRange(headRotateY * 0.048, -0.48, 0.48);
  const gazeLeadY = clampRange(headRotateX * 0.028, -0.28, 0.28);
  const eyeGazeX = clampRange(
    pose.eyeGazeX * (0.78 + 0.22 * glanceArc) + gazeLeadX + softBreathDriftX,
    -2.55,
    2.55,
  );
  const eyeGazeY = clampRange(
    pose.eyeGazeY * (0.78 + 0.22 * glanceArc) + gazeLeadY + softBreathDriftY,
    -1.65,
    1.65,
  );

  // 11. Organic Asymmetric Pixar Blinks (crisp ~70ms close, soft cushioned ~120ms open) + solid bow-smile close + wink
  const bCycle = t % 3.8;
  const blinkAt = (center: number, closeDur = 0.072, openDur = 0.125): number => {
    const dtB = bCycle - center;
    if (dtB < -closeDur || dtB > openDur) return 0;
    if (dtB <= 0) {
      return smootherstep(-closeDur, -0.012, dtB);
    }
    return smootherstep(openDur, 0.016, dtB);
  };
  let bowBlink = 0;
  if (gesture === 'thai-bow-greet') {
    if (localTimeSec >= 0.42 && localTimeSec < 0.56) {
      bowBlink = smootherstep(0.42, 0.56, localTimeSec);
    } else if (localTimeSec >= 0.56 && localTimeSec <= 1.72) {
      bowBlink = 1.0;
    } else if (localTimeSec > 1.72 && localTimeSec <= 1.92) {
      bowBlink = smootherstep(1.92, 1.72, localTimeSec);
    }
  }
  const blinkOpacity = clamp01(
    Math.max(
      blinkAt(1.55, 0.075, 0.13),
      blinkAt(3.15, 0.07, 0.12),
      blinkAt(3.44, 0.065, 0.11),
      bowBlink,
      pose.blinkAdd,
    ),
  );

  let rawWink = 0;
  if (gesture === 'attentive-head-tilt' && localTimeSec >= 0.55 && localTimeSec <= 1.25) {
    const winkDist = Math.abs(localTimeSec - 0.9);
    rawWink = smootherstep(0.35, 0.1, winkDist);
  }
  const winkRightOpacity = clamp01(rawWink * (1.0 - blinkOpacity));
  const cheekSmileLift = clamp01(
    lip.cheekLift * 0.72 +
      (gesture === 'energetic-cheer' || gesture === 'thai-bow-greet' ? 0.48 : 0.16),
  );
  const browLiftY = clampRange(pose.browLiftY - speechEnergy * 0.5, -1.9, 1.0);

  return {
    activeGesture: gesture,
    rootRotateDeg,
    rootY,
    rootScaleX,
    rootScaleY,
    legsScaleX,
    legsScaleY,
    waistRotateDeg,
    waistY,
    bodyScaleX,
    bodyScaleY,
    tailRotateDeg,
    tailScaleX,
    tailWavePhase,
    armRightRotateDeg,
    armRightX,
    armRightY,
    pawRightRotateDeg,
    armLeftRotateDeg,
    armLeftX,
    armLeftY,
    clipboardWristDeg,
    clipboardSheenProgress,
    headRotateZ,
    headRotateY,
    headRotateX,
    headY,
    muzzleParallaxX,
    muzzleParallaxY,
    eyesParallaxX,
    eyesParallaxY,
    earLeftParallaxX,
    earRightParallaxX,
    earLeftScale,
    earRightScale,
    earLeftDeg,
    earRightDeg,
    eyeGazeX,
    eyeGazeY,
    blinkOpacity,
    winkRightOpacity,
    cheekSmileLift,
    browLiftY,
  };
}

/**
 * Dedicated 4-act 60 FPS cinematic intro choreography:
 * 1. `0.00s -> 0.88s`: Top-right aerial flight swoop (arms flared, wind-swept ears, rapid tail)
 * 2. `0.88s -> 1.38s`: Hero landing knee-bend cushion & springy rebound
 * 3. `1.38s -> 2.85s`: Warm Thai Sawasdee bow (deep respectful bow, arms tucked inward, smiling closed eyes)
 * 4. `2.85s+`: Joyful upright welcome wave & lip-synced greeting
 */
export function sampleOtterIntroFlyLandGreetKinematics(
  timeSec: number,
  speaking: boolean,
  energetic: boolean,
): OtterKinematicsFrame {
  const t = Math.max(0, timeSec);
  const tau = Math.PI * 2;

  // Act 4 (`t >= 2.85s`): Smoothly hand off into energetic welcome-wave & cheer loop
  if (t >= 3.18) {
    return sampleOtterKinematics(t - 2.85, speaking, true);
  }

  const flyWeight = 1.0 - smootherstep(0.76, 0.94, t);
  const landPhase = clamp01((t - 0.86) / 0.52);
  const landImpact = t >= 0.86 && t <= 1.38 ? Math.sin(landPhase * Math.PI) : 0;
  const bowIn = smootherstep(1.32, 1.66, t);
  const bowOut = 1.0 - smootherstep(2.44, 2.86, t);
  const bowWeight = clamp01(bowIn * bowOut);
  const welcomeBlend = smootherstep(2.74, 3.18, t);

  const speechActive = speaking && t >= 1.32;
  const lip = sampleOtterLipSync(Math.max(0, t - 1.32), speechActive);
  const speechEnergy = speechActive ? lip.jawOpen : 0;

  // Flight & landing & Sawasdee bow kinematic synthesis
  const flyFlutter = Math.sin(t * tau * 4.6);
  const tailFreq = flyWeight > 0.2 ? 1.95 : bowWeight > 0.3 ? 0.65 : 1.15;
  const tailWavePhase = ((t * tailFreq) % 1.0 + 1.0) % 1.0;

  const rootRotateDeg = -2.2 * flyWeight + 1.2 * landImpact + Math.sin(t * tau * 0.5) * 0.45 * bowWeight;
  const rootY = -2.0 * flyWeight + 7.2 * landImpact + 3.4 * bowWeight;
  const rootScaleX = 1.0 - 0.03 * flyWeight + 0.065 * landImpact + 0.015 * bowWeight;
  const rootScaleY = 1.0 + 0.04 * flyWeight - 0.075 * landImpact - 0.015 * bowWeight;
  const legsScaleX = 1.0 - 0.02 * flyWeight + 0.09 * landImpact + 0.03 * bowWeight;
  const legsScaleY = 1.0 + 0.03 * flyWeight - 0.115 * landImpact - 0.04 * bowWeight;

  const waistRotateDeg = -6.2 * flyWeight + 6.8 * landImpact + 8.6 * bowWeight;
  const waistY = -2.5 * flyWeight + 6.4 * landImpact + 4.8 * bowWeight - speechEnergy * 0.8;
  const bodyScaleX = 1.0 + 0.02 * landImpact + 0.01 * bowWeight;
  const bodyScaleY = 1.0 + 0.035 * flyWeight - 0.025 * landImpact;

  const tailRotateDeg =
    Math.sin(t * tau * tailFreq) * (15.5 * flyWeight + 8.5 * bowWeight + 12.0 * (1 - flyWeight) * (1 - bowWeight));
  const tailScaleX = 1 + Math.cos(t * tau * tailFreq) * 0.03;

  // Arms: Superman soar (+15 deg) -> landing balance flare -> polite Sawasdee inward tuck (-20 deg)
  const armRightRotateDeg =
    (15.5 + flyFlutter * 4.2) * flyWeight +
    (9.0 * landImpact) +
    (-19.5 + Math.sin(t * tau * 0.55) * 1.6) * bowWeight;
  const armRightX = -1.8 * flyWeight + 2.8 * bowWeight;
  const armRightY = -4.2 * flyWeight + 1.5 * landImpact + 4.4 * bowWeight;
  const pawRightRotateDeg =
    (11.0 + flyFlutter * 7.5) * flyWeight + 8.0 * landImpact + 11.5 * bowWeight;

  const armLeftRotateDeg = -6.5 * flyWeight - 3.5 * landImpact + 6.8 * bowWeight;
  const armLeftX = -1.2 * bowWeight;
  const armLeftY = -1.8 * flyWeight + 1.4 * landImpact + 2.4 * bowWeight;
  const clipboardWristDeg = -5.0 * flyWeight + 5.2 * bowWeight;

  // Head: alert excited flight glance -> cushion nod -> deep warm Sawasdee bow
  const headRotateZ = -6.0 * flyWeight + 1.5 * landImpact + 0.8 * bowWeight;
  const headRotateY = -9.5 * flyWeight + 0.0 * bowWeight;
  const headRotateX = -3.8 * flyWeight + 6.5 * landImpact + 14.0 * bowWeight + speechEnergy * 1.4;
  const headY = clampRange(0.75 + 1.15 * landImpact + 1.1 * bowWeight + speechEnergy * 0.5, 0.2, 2.35);

  const muzzleParallaxX = clampRange(headRotateY * 0.28, -3.2, 3.2);
  const muzzleParallaxY = clampRange(headRotateX * 0.14 + lip.noseTwitch * 0.3, -1.9, 1.9);
  const eyesParallaxX = clampRange(headRotateY * 0.13, -1.5, 1.5);
  const eyesParallaxY = clampRange(headRotateX * 0.07, -1.0, 1.0);
  const earLeftParallaxX = clampRange(-headRotateY * 0.22, -2.5, 2.5);
  const earRightParallaxX = clampRange(-headRotateY * 0.22, -2.5, 2.5);
  const earLeftScale = clampRange(1.0 - headRotateY * 0.0042, 0.94, 1.06);
  const earRightScale = clampRange(1.0 + headRotateY * 0.0042, 0.94, 1.06);

  // Ears swept back in wind during flight, bounce on landing, soften gently during Sawasdee bow
  const earLeftDeg = clampRange(-11.5 * flyWeight - 4.5 * landImpact - 9.2 * bowWeight + flyFlutter * 2.2 * flyWeight, -16, 18);
  const earRightDeg = clampRange(-10.5 * flyWeight - 4.5 * landImpact - 9.2 * bowWeight - flyFlutter * 2.0 * flyWeight, -16, 18);

  const eyeGazeX = clampRange(-1.75 * flyWeight, -2.55, 2.55);
  const eyeGazeY = clampRange(1.05 * flyWeight + 1.1 * bowWeight, -1.65, 1.65);

  // Happy closed curved eyes during Sawasdee bow (`1.44s -> 2.66s`)
  let sawasdeeBlink = 0;
  if (t >= 1.44 && t < 1.62) {
    sawasdeeBlink = smootherstep(1.44, 1.62, t);
  } else if (t >= 1.62 && t <= 2.48) {
    sawasdeeBlink = 1.0;
  } else if (t > 2.48 && t <= 2.68) {
    sawasdeeBlink = smootherstep(2.68, 2.48, t);
  }
  const blinkOpacity = clamp01(sawasdeeBlink);
  const cheekSmileLift = clamp01(0.32 * flyWeight + 0.72 * bowWeight + lip.cheekLift * 0.5);
  const browLiftY = clampRange(-1.35 * flyWeight + 0.45 * bowWeight - speechEnergy * 0.35, -1.9, 1.0);

  const actFrame: OtterKinematicsFrame = {
    activeGesture: bowWeight > 0.35 ? 'thai-bow-greet' : 'welcome-wave',
    rootRotateDeg,
    rootY,
    rootScaleX,
    rootScaleY,
    legsScaleX,
    legsScaleY,
    waistRotateDeg,
    waistY,
    bodyScaleX,
    bodyScaleY,
    tailRotateDeg,
    tailScaleX,
    tailWavePhase,
    armRightRotateDeg,
    armRightX,
    armRightY,
    pawRightRotateDeg,
    armLeftRotateDeg,
    armLeftX,
    armLeftY,
    clipboardWristDeg,
    clipboardSheenProgress: 0,
    headRotateZ,
    headRotateY,
    headRotateX,
    headY,
    muzzleParallaxX,
    muzzleParallaxY,
    eyesParallaxX,
    eyesParallaxY,
    earLeftParallaxX,
    earRightParallaxX,
    earLeftScale,
    earRightScale,
    earLeftDeg,
    earRightDeg,
    eyeGazeX,
    eyeGazeY,
    blinkOpacity,
    winkRightOpacity: 0,
    cheekSmileLift,
    browLiftY,
  };

  if (welcomeBlend <= 0.001) {
    return actFrame;
  }

  // Smooth C2 handoff from Sawasdee bow upright into energetic welcome-wave
  const welcomeFrame = sampleOtterKinematics(Math.max(0, t - 2.85), speaking, energetic || true);
  const mix = (a: number, b: number) => a + (b - a) * welcomeBlend;

  return {
    activeGesture: welcomeBlend > 0.5 ? welcomeFrame.activeGesture : 'thai-bow-greet',
    rootRotateDeg: mix(actFrame.rootRotateDeg, welcomeFrame.rootRotateDeg),
    rootY: mix(actFrame.rootY, welcomeFrame.rootY),
    rootScaleX: mix(actFrame.rootScaleX, welcomeFrame.rootScaleX),
    rootScaleY: mix(actFrame.rootScaleY, welcomeFrame.rootScaleY),
    legsScaleX: mix(actFrame.legsScaleX, welcomeFrame.legsScaleX),
    legsScaleY: mix(actFrame.legsScaleY, welcomeFrame.legsScaleY),
    waistRotateDeg: mix(actFrame.waistRotateDeg, welcomeFrame.waistRotateDeg),
    waistY: mix(actFrame.waistY, welcomeFrame.waistY),
    bodyScaleX: mix(actFrame.bodyScaleX, welcomeFrame.bodyScaleX),
    bodyScaleY: mix(actFrame.bodyScaleY, welcomeFrame.bodyScaleY),
    tailRotateDeg: mix(actFrame.tailRotateDeg, welcomeFrame.tailRotateDeg),
    tailScaleX: mix(actFrame.tailScaleX, welcomeFrame.tailScaleX),
    tailWavePhase: welcomeFrame.tailWavePhase,
    armRightRotateDeg: mix(actFrame.armRightRotateDeg, welcomeFrame.armRightRotateDeg),
    armRightX: mix(actFrame.armRightX, welcomeFrame.armRightX),
    armRightY: mix(actFrame.armRightY, welcomeFrame.armRightY),
    pawRightRotateDeg: mix(actFrame.pawRightRotateDeg, welcomeFrame.pawRightRotateDeg),
    armLeftRotateDeg: mix(actFrame.armLeftRotateDeg, welcomeFrame.armLeftRotateDeg),
    armLeftX: mix(actFrame.armLeftX, welcomeFrame.armLeftX),
    armLeftY: mix(actFrame.armLeftY, welcomeFrame.armLeftY),
    clipboardWristDeg: mix(actFrame.clipboardWristDeg, welcomeFrame.clipboardWristDeg),
    clipboardSheenProgress: welcomeFrame.clipboardSheenProgress,
    headRotateZ: mix(actFrame.headRotateZ, welcomeFrame.headRotateZ),
    headRotateY: mix(actFrame.headRotateY, welcomeFrame.headRotateY),
    headRotateX: mix(actFrame.headRotateX, welcomeFrame.headRotateX),
    headY: mix(actFrame.headY, welcomeFrame.headY),
    muzzleParallaxX: mix(actFrame.muzzleParallaxX, welcomeFrame.muzzleParallaxX),
    muzzleParallaxY: mix(actFrame.muzzleParallaxY, welcomeFrame.muzzleParallaxY),
    eyesParallaxX: mix(actFrame.eyesParallaxX, welcomeFrame.eyesParallaxX),
    eyesParallaxY: mix(actFrame.eyesParallaxY, welcomeFrame.eyesParallaxY),
    earLeftParallaxX: mix(actFrame.earLeftParallaxX, welcomeFrame.earLeftParallaxX),
    earRightParallaxX: mix(actFrame.earRightParallaxX, welcomeFrame.earRightParallaxX),
    earLeftScale: mix(actFrame.earLeftScale, welcomeFrame.earLeftScale),
    earRightScale: mix(actFrame.earRightScale, welcomeFrame.earRightScale),
    earLeftDeg: mix(actFrame.earLeftDeg, welcomeFrame.earLeftDeg),
    earRightDeg: mix(actFrame.earRightDeg, welcomeFrame.earRightDeg),
    eyeGazeX: mix(actFrame.eyeGazeX, welcomeFrame.eyeGazeX),
    eyeGazeY: mix(actFrame.eyeGazeY, welcomeFrame.eyeGazeY),
    blinkOpacity: mix(actFrame.blinkOpacity, welcomeFrame.blinkOpacity),
    winkRightOpacity: welcomeFrame.winkRightOpacity * welcomeBlend,
    cheekSmileLift: mix(actFrame.cheekSmileLift, welcomeFrame.cheekSmileLift),
    browLiftY: mix(actFrame.browLiftY, welcomeFrame.browLiftY),
  };
}

/**
 * Pure 60 FPS kinematics solver for the Face Login "Account Not Found" stage:
 * Slowly creeps eyes-up behind the ledge like peek-a-boo, peers left/right,
 * pops up, checks the patient-record clipboard, then performs a clear polite
 * head-shake + waving-paw "not found" gesture before looping seamlessly.
 */
/**
 * Pure 60 FPS 7-scene cinema choreography solver for the Face Login "Account Not Found" clip:
 * 1. Peek-a-Boo creep & left/right scanning over counter rim (`peek`)
 * 2. Detective magnifying glass & holographic Face-ID laser search (`search`)
 * 3. Puzzled head-scratching double-check with `?` bubbles (`confused`)
 * 4. Startled red-X Face-ID alarm recoil (`surprised`)
 * 5. Emphatic crossed-arms "X" + vigorous 3D head-shake no (`cross-x`)
 * 6. Polite palm-out waving-no next to red-X chart (`wave-no`)
 * 7. Empathetic palm-up shrug presenting empty red-X chart + loop reset (`empty-chart`)
 */
export function sampleOtterNotFoundKinematics(
  timeSec: number,
  speaking: boolean,
): OtterNotFoundKinematicsFrame {
  const loopDur = OTTER_NOT_FOUND_LOOP_SEC;
  const t = ((Math.max(0, timeSec) % loopDur) + loopDur) % loopDur;
  const tau = Math.PI * 2;

  let notFoundPhase: OtterNotFoundPhase = 'peekaboo-creep';
  if (t >= 10.6) notFoundPhase = 'peekaboo-tuck';
  else if (t >= 7.8) notFoundPhase = 'apologetic-hold';
  else if (t >= 5.1) notFoundPhase = 'shake-not-found';
  else if (t >= 2.25) notFoundPhase = 'check-clipboard';
  else if (t >= 1.75) notFoundPhase = 'peekaboo-emerge';
  else if (t >= 0.65) notFoundPhase = 'peekaboo-peer';

  let activeNotFoundPose: OtterNotFoundPoseKey = 'peek';
  if (t >= 10.95) activeNotFoundPose = 'peek';
  else if (t >= 9.25) activeNotFoundPose = 'empty-chart';
  else if (t >= 7.8) activeNotFoundPose = 'wave-no';
  else if (t >= 5.95) activeNotFoundPose = 'cross-x';
  else if (t >= 5.1) activeNotFoundPose = 'surprised';
  else if (t >= 3.65) activeNotFoundPose = 'confused';
  else if (t >= 1.75) activeNotFoundPose = 'search';

  const phaseSpeaks =
    (speaking &&
      notFoundPhase !== 'peekaboo-creep' &&
      notFoundPhase !== 'peekaboo-peer' &&
      notFoundPhase !== 'peekaboo-tuck') ||
    notFoundPhase === 'shake-not-found';
  const lip = sampleOtterLipSync(t, phaseSpeaks);
  const speechEnergy = phaseSpeaks ? lip.jawOpen : 0;

  let peekOffsetPct = 0;
  let peekScale = 1.0;
  if (t < 0.65) {
    const p = smootherstep(0.0, 0.65, t);
    peekOffsetPct = 58 - 22 * p;
    peekScale = 0.96 + 0.03 * p;
  } else if (t < 1.75) {
    const p = smootherstep(0.65, 1.75, t);
    peekOffsetPct = 36 - Math.sin(p * Math.PI) * 3.0;
    peekScale = 0.99;
  } else if (t < 2.25) {
    const p = smootherstep(1.75, 2.22, t);
    const over = Math.sin(smootherstep(1.94, 2.25, t) * Math.PI) * 2.2;
    const pScaleRise = smootherstep(1.75, 2.1, t);
    const pScaleBump = Math.sin(smootherstep(1.92, 2.25, t) * Math.PI) * 0.028;
    peekOffsetPct = 36 * (1 - p) - over;
    peekScale = 0.99 + 0.01 * pScaleRise + pScaleBump;
  } else if (t < 10.6) {
    peekOffsetPct = 0;
    peekScale = 1.0;
  } else {
    const pTuck = smootherstep(10.6, 11.08, t);
    peekOffsetPct = 58 * pTuck;
    peekScale = 1.0 - 0.04 * pTuck;
  }

  let pawGripOpacity = 0;
  if (t < 1.75) pawGripOpacity = 1.0;
  else if (t < 2.08) pawGripOpacity = 1 - smootherstep(1.75, 2.08, t);
  else if (t >= 10.68 && t < 11.05) pawGripOpacity = smootherstep(10.68, 11.05, t);
  else if (t >= 11.05) pawGripOpacity = 1.0;

  const beatPulse = (start: number, peak: number, end: number, amp: number): number => {
    const mid = (start + end) * 0.5;
    if (t < start || t > end) return 0;
    return (
      Math.sin(smootherstep(start, peak, t) * Math.PI) * amp -
      Math.sin(smootherstep(mid, end, t) * Math.PI) * amp * 0.42
    );
  };
  const squashDelta =
    -beatPulse(1.75, 2.06, 2.35, 0.05) +
    beatPulse(3.65, 3.88, 4.12, 0.052) +
    beatPulse(5.1, 5.3, 5.56, 0.068) +
    beatPulse(5.95, 6.2, 6.48, 0.072) +
    beatPulse(7.8, 8.04, 8.32, 0.05) +
    beatPulse(9.25, 9.48, 9.75, 0.052);
  const squashX = clampRange(1.0 + squashDelta, 0.9, 1.12);
  const squashY = clampRange(1.0 / squashX, 0.9, 1.12);

  // Smooth C2 choreography envelopes
  const preCreepEnv = Math.max(1 - smootherstep(1.78, 2.24, t), smootherstep(10.82, 11.2, t));
  const lookLeftEnv = smootherstep(0.5, 0.88, t) * (1 - smootherstep(1.1, 1.28, t));
  const lookRightEnv = smootherstep(1.16, 1.38, t) * (1 - smootherstep(1.62, 1.84, t));
  const searchEnv = smootherstep(2.25, 2.55, t) * (1 - smootherstep(3.4, 3.68, t));
  const confusedEnv = smootherstep(3.62, 3.92, t) * (1 - smootherstep(4.86, 5.14, t));
  const surpEnv = smootherstep(5.06, 5.28, t) * (1 - smootherstep(5.78, 6.02, t));
  const shakeEnv = smootherstep(5.9, 6.18, t) * (1 - smootherstep(7.55, 7.85, t));
  const waveEnv = smootherstep(7.72, 8.05, t) * (1 - smootherstep(9.05, 9.35, t));
  const holdEnv = smootherstep(9.18, 9.52, t) * (1 - smootherstep(10.38, 10.68, t));

  const shakeWave = Math.sin((t - 5.95) * tau * 1.18);
  const pawWave = Math.sin((t - 5.95) * tau * 1.18 - 0.52);
  const waveArmSin = Math.sin((t - 7.8) * tau * 1.65);
  const searchSweep = Math.sin((t - 2.25) * tau * 0.92);

  const rootRotateDeg =
    Math.sin((t / loopDur) * tau * 3) * 0.35 + shakeWave * 0.5 * shakeEnv;
  const rootY =
    Math.sin((t / loopDur) * tau * 7) * 0.65 * (1 - preCreepEnv * 0.4) - surpEnv * 1.8;
  const legsScaleY = 1.0 - 0.015 * (0.5 + 0.5 * Math.sin((t / loopDur) * tau * 7));
  const legsScaleX = 1.0 + (1.0 - legsScaleY) * 0.75;
  const rootScaleX = 1.0 + Math.sin((t / loopDur) * tau * 7) * 0.004;
  const rootScaleY = 1.0 - Math.sin((t / loopDur) * tau * 7) * 0.004;

  const waistRotateDeg =
    searchEnv * 2.4 +
    confusedEnv * -2.2 +
    shakeWave * 3.0 * shakeEnv +
    waveArmSin * 1.6 * waveEnv +
    holdEnv * -1.8;
  const waistY = searchEnv * 1.4 - surpEnv * 2.0 - speechEnergy * 0.8;

  const breath = 0.5 + 0.5 * Math.sin((t / loopDur) * tau * 5);
  const bodyScaleX = 1 + breath * 0.012;
  const bodyScaleY = 1 + breath * 0.017;

  const tailFreq = 6 / loopDur;
  const tailAmp = 7.0 + (1 - preCreepEnv) * 2.4 + surpEnv * 2.0 - shakeEnv * 1.2;
  const tailRotateDeg =
    Math.sin(t * tau * tailFreq) * tailAmp - waistRotateDeg * 0.25 + 1.2;
  const tailScaleX = 1 + Math.cos(t * tau * tailFreq) * 0.02;
  const tailWavePhase = ((t * tailFreq) % 1.0 + 1.0) % 1.0;

  const scratchWave = Math.sin((t - 3.65) * tau * 3.2);
  const armRightRotateDeg =
    -6.0 * (1 - shakeEnv - waveEnv) +
    searchSweep * 10.0 * searchEnv +
    (4.0 + shakeWave * 17.5) * shakeEnv +
    waveArmSin * 18.0 * waveEnv;
  const armRightX =
    Math.cos((t - 2.25) * tau * 0.92) * 2.2 * searchEnv +
    Math.cos((t - 5.95) * tau * 1.18) * 1.7 * shakeEnv;
  const armRightY =
    preCreepEnv * 2.0 +
    Math.sin((t - 2.25) * tau * 1.84) * 1.6 * searchEnv -
    surpEnv * 3.5 -
    shakeEnv * 2.8 -
    holdEnv * 1.4;
  const pawRightRotateDeg =
    pawWave * 20.5 * shakeEnv +
    scratchWave * 16.0 * confusedEnv +
    Math.cos((t - 7.8) * tau * 1.65) * 22.0 * waveEnv +
    Math.sin((t / loopDur) * tau * 5) * 2.5 * (1 - preCreepEnv);

  const armLeftRotateDeg = searchEnv * -9.0 + shakeEnv * 4.0 + holdEnv * 3.0;
  const armLeftX = searchEnv * -1.4 + waveEnv * -1.0;
  const armLeftY = searchEnv * -4.2 + shakeEnv * 1.5 - holdEnv * 1.2;
  const clipboardWristDeg = searchEnv * -10.5 + waveEnv * 5.0 + holdEnv * -9.0;
  const clipboardSheenProgress =
    t >= 2.35 && t <= 3.5
      ? smootherstep(2.35, 3.5, t)
      : t >= 9.35 && t <= 10.35
        ? smootherstep(9.35, 10.35, t)
        : 0;

  const headRotateY =
    lookLeftEnv * -13.0 +
    lookRightEnv * 13.0 +
    searchSweep * 10.5 * searchEnv +
    confusedEnv * -8.5 +
    surpEnv * 5.0 +
    shakeWave * 17.5 * shakeEnv +
    waveArmSin * 10.0 * waveEnv +
    holdEnv * -4.5;
  const headRotateZ =
    preCreepEnv * 3.0 +
    lookLeftEnv * -5.8 +
    lookRightEnv * 5.8 +
    searchEnv * -4.8 +
    confusedEnv * 11.5 +
    surpEnv * -6.5 -
    shakeWave * 7.8 * shakeEnv -
    waveArmSin * 4.0 * waveEnv +
    holdEnv * -6.2;
  const headRotateX =
    preCreepEnv * -5.5 +
    searchEnv * 10.5 +
    confusedEnv * -4.0 +
    surpEnv * -7.5 +
    shakeEnv * 2.0 +
    holdEnv * 2.5 +
    speechEnergy * 2.0;
  const headY =
    Math.sin((t / loopDur) * tau * 5) * 0.9 - surpEnv * 2.2 + speechEnergy * 1.4;

  const muzzleParallaxX = clampRange(headRotateY * 0.28, -3.2, 3.2);
  const muzzleParallaxY = clampRange(headRotateX * 0.14 + lip.noseTwitch * 0.35, -1.9, 1.9);
  const eyesParallaxX = clampRange(headRotateY * 0.13, -1.5, 1.5);
  const eyesParallaxY = clampRange(headRotateX * 0.07, -1.0, 1.0);
  const earLeftParallaxX = clampRange(-headRotateY * 0.22, -2.5, 2.5);
  const earRightParallaxX = clampRange(-headRotateY * 0.22, -2.5, 2.5);
  const earLeftScale = clampRange(1.0 - headRotateY * 0.0042, 0.94, 1.06);
  const earRightScale = clampRange(1.0 + headRotateY * 0.0042, 0.94, 1.06);

  const earWave = Math.sin((t / loopDur) * tau * 8) * 1.3;
  const earBase =
    preCreepEnv * 10.0 +
    (lookLeftEnv + lookRightEnv) * 2.0 +
    searchEnv * 5.5 +
    confusedEnv * 3.0 +
    surpEnv * 9.0 +
    shakeEnv * -13.5 +
    waveEnv * -9.5 +
    holdEnv * -9.5;
  const earAsym =
    lookLeftEnv * -3.5 +
    lookRightEnv * 3.5 +
    confusedEnv * 5.0 +
    holdEnv * 1.2;
  const earLeftDeg = clampRange(earBase + earAsym + earWave, -16, 18);
  const earRightDeg = clampRange(earBase - earAsym - earWave * 0.72, -16, 18);

  const eyeGazeX = clampRange(
    lookLeftEnv * -3.0 +
      lookRightEnv * 3.0 +
      searchSweep * 2.4 * searchEnv +
      confusedEnv * 2.2 -
      shakeWave * 1.6 * shakeEnv +
      holdEnv * -0.5,
    -3.2,
    3.2,
  );
  const eyeGazeY = clampRange(
    preCreepEnv * -1.1 + searchEnv * 1.85 + confusedEnv * -1.2 + holdEnv * 0.5,
    -2.1,
    2.1,
  );

  const blinkAt = (center: number, dur = 0.14): number => {
    const dist = Math.abs(t - center);
    if (dist > dur) return 0;
    return smootherstep(dur, 0.018, dist);
  };
  const blinkOpacity = clamp01(
    Math.max(
      blinkAt(1.15, 0.13),
      blinkAt(3.15, 0.13),
      blinkAt(4.55, 0.14),
      blinkAt(6.95, 0.14),
      blinkAt(9.85, 0.14),
    ),
  );
  const winkRightOpacity = 0;
  const cheekSmileLift = clamp01(
    0.05 + preCreepEnv * 0.14 + lip.cheekLift * 0.25,
  );
  const browLiftY = clampRange(
    preCreepEnv * -0.7 -
      (lookLeftEnv + lookRightEnv) * 0.45 -
      surpEnv * 1.3 -
      shakeEnv * 1.4 -
      (waveEnv + holdEnv) * 0.9 -
      speechEnergy * 0.35,
    -1.9,
    1.0,
  );

  const searchCueOpacity =
    smootherstep(2.22, 2.52, t) * (1 - smootherstep(4.85, 5.1, t));
  const notFoundCueOpacity =
    smootherstep(5.08, 5.28, t) * (1 - smootherstep(10.22, 10.6, t));
  const holoScanProgress =
    t >= 2.25 && t <= 5.1
      ? 0.5 - 0.5 * Math.cos(((t - 2.25) / 2.85) * tau * 3.0)
      : 0;
  const holoAlertIntensity = clamp01(
    notFoundCueOpacity *
      (notFoundPhase === 'shake-not-found' ? 1.0 : 0.8),
  );
  const thinkBubbleOpacity =
    smootherstep(3.65, 3.95, t) * (1 - smootherstep(4.86, 5.12, t));

  return {
    activeGesture:
      notFoundPhase === 'check-clipboard' ? 'present-clipboard' : 'attentive-head-tilt',
    notFoundPhase,
    activeNotFoundPose,
    peekOffsetPct,
    peekScale,
    squashX,
    squashY,
    searchCueOpacity,
    notFoundCueOpacity,
    holoScanProgress,
    holoAlertIntensity,
    thinkBubbleOpacity,
    pawGripOpacity,
    rootRotateDeg,
    rootY,
    rootScaleX,
    rootScaleY,
    legsScaleX,
    legsScaleY,
    waistRotateDeg,
    waistY,
    bodyScaleX,
    bodyScaleY,
    tailRotateDeg,
    tailScaleX,
    tailWavePhase,
    armRightRotateDeg,
    armRightX,
    armRightY,
    pawRightRotateDeg,
    armLeftRotateDeg,
    armLeftX,
    armLeftY,
    clipboardWristDeg,
    clipboardSheenProgress,
    headRotateZ,
    headRotateY,
    headRotateX,
    headY,
    muzzleParallaxX,
    muzzleParallaxY,
    eyesParallaxX,
    eyesParallaxY,
    earLeftParallaxX,
    earRightParallaxX,
    earLeftScale,
    earRightScale,
    earLeftDeg,
    earRightDeg,
    eyeGazeX,
    eyeGazeY,
    blinkOpacity,
    winkRightOpacity,
    cheekSmileLift,
    browLiftY,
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
    if (frame.jawOpen < 0.68) return 9; // Soft Round AW
    return 13; // Deeper Mid OH
  }

  if (frame.mouthWidth >= 1.07) {
    if (frame.jawOpen < 0.56) return 7; // Gentle smile EE
    if (frame.jawOpen < 0.84) return 8; // Wide smile EE
    return 14; // Joyful wide laugh
  }

  if (frame.jawOpen < 0.19) return 15; // Soft closing transition
  if (frame.jawOpen < 0.25) return 1; // Micro lip part
  if (frame.jawOpen < 0.33) return 12; // Quiet murmur
  if (frame.jawOpen < 0.45) return 2; // Soft IH/UH
  if (frame.jawOpen < 0.64) return 3; // Mid EH
  if (frame.jawOpen < 0.86) return 4; // Open AE
  if (frame.jawOpen < 1.02) return 5; // Full Pixar 3D AA
  return 6; // Emphatic Wide AA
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

const OTTER_WHISKERS_LEFT: ReadonlyArray<{
  a: [number, number];
  c: [number, number];
  t: [number, number];
  w: number;
}> = [
  { a: [142, 74], c: [122, 74], t: [100, 80], w: 0.65 },
  { a: [140, 78], c: [120, 81], t: [98, 90], w: 0.7 },
  { a: [142, 82], c: [124, 88], t: [106, 99], w: 0.62 },
];

const OTTER_WHISKERS_RIGHT: ReadonlyArray<{
  a: [number, number];
  c: [number, number];
  t: [number, number];
  w: number;
}> = [
  { a: [188, 74], c: [208, 74], t: [230, 80], w: 0.65 },
  { a: [190, 78], c: [210, 81], t: [232, 90], w: 0.7 },
  { a: [188, 82], c: [206, 88], t: [224, 99], w: 0.62 },
];

function rotatePoint2D(
  px: number,
  py: number,
  cx: number,
  cy: number,
  deg: number,
): [number, number] {
  const th = (deg * Math.PI) / 180;
  const c = Math.cos(th);
  const s = Math.sin(th);
  const dx = px - cx;
  const dy = py - cy;
  return [cx + dx * c - dy * s, cy + dx * s + dy * c];
}

export interface DoctorOtterLiveRigProps {
  /** Choreography preset ('welcome' full showcase vs. 'not-found-peekaboo' peek-a-boo + shake no). */
  mode?: OtterRigChoreographyMode;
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
 * True 60 FPS 15-Layer 2nd-Order Spring & Live2D 2.5D Volumetric Character Rig for Doctor Nong MorTech.
 * Features a 24-frame curvilinear S-wave flexible tail, 2x HiDPI fur textures, 2.5D depth-parallaxed
 * muzzle/eyes/ears, physical sliding eyelid curtains (full bow-smile & wink), living 3D eye-gaze tracking,
 * 2-joint elliptical arms & wrists, grounded legs/waist split, dual-buffer 16-viseme mouth crossfade,
 * and tapered cream-to-transparent live spring whiskers.
 * Uses flat 2D z-ordered stacking only so layers compose crisply without Z-buffer clipping.
 */
export const DoctorOtterLiveRig = memo(function DoctorOtterLiveRig({
  mode = 'welcome',
  speaking = false,
  energetic = false,
  mouthTestId = 'otter-rig-mouth-layer',
  altText = 'น้องหมอเทค คุณหมอนากทะเล 3 มิติ',
  className = '',
}: DoctorOtterLiveRigProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const clipId = `otterMouthClip-${uid}`;
  const tailClipId = `otterTailClip-${uid}`;
  const eyeClipId = `otterEyeSocketClip-${uid}`;
  const eyeLidGradId = `otterEyeLidAo-${uid}`;
  const blinkCurtainId = `otterBlinkCurtain-${uid}`;
  const winkCurtainId = `otterWinkCurtain-${uid}`;
  const clipboardClipId = `otterClipboardClip-${uid}`;
  const sheenGradId = `otterClipboardSheen-${uid}`;
  const whiskerGradLeftId = `otterWhiskerL-${uid}`;
  const whiskerGradRightId = `otterWhiskerR-${uid}`;

  const [webglActive, setWebglActive] = useState(false);
  const [notFoundWebglActive, setNotFoundWebglActive] = useState(false);
  const modeRef = useRef<OtterRigChoreographyMode>(mode);
  modeRef.current = mode;
  const speakingRef = useRef(speaking);
  speakingRef.current = speaking;
  const energeticRef = useRef(energetic);
  energeticRef.current = energetic;

  const peekCarrierRef = useRef<HTMLDivElement | null>(null);
  const poseBodyRef = useRef<HTMLDivElement | null>(null);
  const alertBgRef = useRef<SVGSVGElement | null>(null);
  const thinkBubblesRef = useRef<SVGSVGElement | null>(null);
  const notFoundWebglCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const posePeekRef = useRef<HTMLImageElement | null>(null);
  const poseSearchRef = useRef<HTMLImageElement | null>(null);
  const poseConfusedRef = useRef<HTMLImageElement | null>(null);
  const poseSurprisedRef = useRef<HTMLImageElement | null>(null);
  const poseCrossRef = useRef<HTMLImageElement | null>(null);
  const poseWaveRef = useRef<HTMLImageElement | null>(null);
  const poseChartRef = useRef<HTMLImageElement | null>(null);
  const crossArcsRef = useRef<SVGSVGElement | null>(null);
  const notFoundSheenRef = useRef<HTMLDivElement | null>(null);
  const gripPawsRef = useRef<HTMLDivElement | null>(null);
  const searchCueRef = useRef<HTMLDivElement | null>(null);
  const notFoundCueRef = useRef<HTMLDivElement | null>(null);
  const holoLaserRef = useRef<HTMLDivElement | null>(null);
  const holoRingRef = useRef<HTMLDivElement | null>(null);
  const webglCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const webglWhiskerLeftPathRefs = useRef<Array<SVGPathElement | null>>([]);
  const webglWhiskerRightPathRefs = useRef<Array<SVGPathElement | null>>([]);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const tailSvgRef = useRef<SVGSVGElement | null>(null);
  const tailImageARef = useRef<SVGImageElement | null>(null);
  const tailImageBRef = useRef<SVGImageElement | null>(null);
  const legsRef = useRef<HTMLImageElement | null>(null);
  const waistRef = useRef<HTMLDivElement | null>(null);
  const armRightRef = useRef<HTMLDivElement | null>(null);
  const pawRightRef = useRef<HTMLImageElement | null>(null);
  const bodyRef = useRef<HTMLImageElement | null>(null);
  const armLeftRef = useRef<HTMLDivElement | null>(null);
  const clipboardHandRef = useRef<HTMLDivElement | null>(null);
  const sheenRectRef = useRef<SVGRectElement | null>(null);
  const headRef = useRef<HTMLDivElement | null>(null);
  const earLeftRef = useRef<HTMLImageElement | null>(null);
  const earRightRef = useRef<HTMLImageElement | null>(null);
  const eyesDepthRef = useRef<HTMLDivElement | null>(null);
  const pupilsRef = useRef<SVGGElement | null>(null);
  const catchlightRef = useRef<SVGGElement | null>(null);
  const lowerLidSmileRef = useRef<SVGGElement | null>(null);
  const browGroupRef = useRef<SVGGElement | null>(null);
  const blinkImgRef = useRef<SVGImageElement | null>(null);
  const blinkCurtainRectRef = useRef<SVGRectElement | null>(null);
  const winkImgRef = useRef<SVGImageElement | null>(null);
  const winkCurtainRectRef = useRef<SVGRectElement | null>(null);
  const muzzleGroupRef = useRef<HTMLDivElement | null>(null);
  const jawRef = useRef<HTMLImageElement | null>(null);
  const whiskersLeftRef = useRef<SVGGElement | null>(null);
  const whiskersRightRef = useRef<SVGGElement | null>(null);
  const mouthSvgRef = useRef<SVGSVGElement | null>(null);
  const mouthFlexRef = useRef<SVGGElement | null>(null);
  const mouthImageARef = useRef<SVGImageElement | null>(null);
  const mouthImageBRef = useRef<SVGImageElement | null>(null);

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
    let unmounted = false;
    let webglReadyFlag = false;
    let didActivateWebGL = false;
    let renderer: OtterWebGLRenderer | null = null;
    let notFoundWebglReady = false;
    let didActivateNotFoundWebGL = false;
    let notFoundRenderer: OtterNotFoundCinemaRenderer | null = null;

    if (modeRef.current === 'not-found-peekaboo' && notFoundWebglCanvasRef.current) {
      notFoundRenderer = createOtterNotFoundCinemaWebGLRenderer(notFoundWebglCanvasRef.current, {
        onReady: () => {
          if (!unmounted) {
            notFoundWebglReady = true;
          }
        },
        onContextLost: () => {
          notFoundWebglReady = false;
          didActivateNotFoundWebGL = false;
          if (!unmounted) {
            setNotFoundWebglActive(false);
          }
        },
      });
    }

    if (modeRef.current !== 'not-found-peekaboo' && webglCanvasRef.current) {
      renderer = createOtterLive2DWebGLRenderer(webglCanvasRef.current, {
        onReady: () => {
          if (!unmounted) {
            webglReadyFlag = true;
          }
        },
        onContextLost: () => {
          webglReadyFlag = false;
          didActivateWebGL = false;
          if (!unmounted) {
            setWebglActive(false);
          }
        },
      });
    }

    const startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let prevMs = startMs;

    const isNotFoundInit = modeRef.current === 'not-found-peekaboo';
    const k0Peek = isNotFoundInit
      ? sampleOtterNotFoundKinematics(0, speakingRef.current)
      : null;
    const k0: OtterKinematicsFrame =
      k0Peek ?? sampleOtterKinematics(0, speakingRef.current, energeticRef.current);
    const l0 = sampleOtterLipSync(0, speakingRef.current && !isNotFoundInit);

    const makeSpring = (initial: number): SpringState => ({ value: initial, velocity: 0 });
    const springs = {
      peekOffsetPct: makeSpring(k0Peek?.peekOffsetPct ?? 0),
      peekScale: makeSpring(k0Peek?.peekScale ?? 1),
      squashX: makeSpring(k0Peek?.squashX ?? 1),
      squashY: makeSpring(k0Peek?.squashY ?? 1),
      rootRotateDeg: makeSpring(k0.rootRotateDeg),
      rootY: makeSpring(k0.rootY),
      rootScaleX: makeSpring(k0.rootScaleX),
      rootScaleY: makeSpring(k0.rootScaleY),
      legsScaleX: makeSpring(k0.legsScaleX),
      legsScaleY: makeSpring(k0.legsScaleY),
      waistRotateDeg: makeSpring(k0.waistRotateDeg),
      waistY: makeSpring(k0.waistY),
      bodyScaleX: makeSpring(k0.bodyScaleX),
      bodyScaleY: makeSpring(k0.bodyScaleY),
      armRightRotateDeg: makeSpring(k0.armRightRotateDeg),
      armRightX: makeSpring(k0.armRightX),
      armRightY: makeSpring(k0.armRightY),
      pawRightRotateDeg: makeSpring(k0.pawRightRotateDeg),
      armLeftRotateDeg: makeSpring(k0.armLeftRotateDeg),
      armLeftX: makeSpring(k0.armLeftX),
      armLeftY: makeSpring(k0.armLeftY),
      clipboardWristDeg: makeSpring(k0.clipboardWristDeg),
      headRotateZ: makeSpring(k0.headRotateZ),
      headRotateY: makeSpring(k0.headRotateY),
      headRotateX: makeSpring(k0.headRotateX),
      headY: makeSpring(k0.headY),
      muzzleParallaxX: makeSpring(k0.muzzleParallaxX),
      muzzleParallaxY: makeSpring(k0.muzzleParallaxY),
      eyesParallaxX: makeSpring(k0.eyesParallaxX),
      eyesParallaxY: makeSpring(k0.eyesParallaxY),
      earLeftParallaxX: makeSpring(k0.earLeftParallaxX),
      earRightParallaxX: makeSpring(k0.earRightParallaxX),
      earLeftDeg: makeSpring(k0.earLeftDeg),
      earRightDeg: makeSpring(k0.earRightDeg),
      eyeGazeX: makeSpring(k0.eyeGazeX),
      eyeGazeY: makeSpring(k0.eyeGazeY),
      browLiftY: makeSpring(k0.browLiftY),
      jawOpen: makeSpring(l0.jawOpen),
      mouthWidth: makeSpring(l0.mouthWidth),
      lipRound: makeSpring(l0.lipRound),
      tongueLift: makeSpring(l0.tongueLift),
      cheekLift: makeSpring(l0.cheekLift),
      whiskerFlex: makeSpring(l0.whiskerFlex),
      mouthOpacity: makeSpring(l0.mouthOpacity),
    };

    // Dual-buffer viseme, anti-chatter hold, tail frame, and 7-pose cinema cross-dissolve state
    let activeVisemeIdx = initialVisemeIdx;
    let outgoingVisemeIdx = initialVisemeIdx;
    let crossfadeT = 1.0;
    let visemeHoldSec = 0.05;
    let lastVisemeJawOpen = l0.jawOpen;
    let lastTailIdxA = -1;
    let lastTailIdxB = -1;
    let activeCinemaPose: OtterNotFoundPoseKey = k0Peek?.activeNotFoundPose ?? 'peek';
    let outgoingCinemaPose: OtterNotFoundPoseKey | null = null;
    let cinemaBlendT = 1.0;

    const stepFrame = (nowMs: number) => {
      if (typeof document !== 'undefined' && document.hidden) {
        prevMs = nowMs;
        rafId = window.requestAnimationFrame(stepFrame);
        return;
      }

      const currentMode = modeRef.current;
      const isSpeaking = speakingRef.current;
      const isEnergetic = energeticRef.current;
      const isHighPriorityAnim =
        isSpeaking ||
        isEnergetic ||
        currentMode === 'not-found-peekaboo' ||
        currentMode === 'intro-fly-land-greet';
      const minFrameMs = isHighPriorityAnim ? 15.5 : 31.5; // 60FPS active, 30FPS calm corner mascot
      if (nowMs - prevMs < minFrameMs) {
        rafId = window.requestAnimationFrame(stepFrame);
        return;
      }

      const dtSec = Math.max(1 / 240, Math.min(0.05, (nowMs - prevMs) / 1000));
      prevMs = nowMs;
      const t = (nowMs - startMs) / 1000;

      const notFoundKin =
        currentMode === 'not-found-peekaboo'
          ? sampleOtterNotFoundKinematics(t, isSpeaking)
          : null;
      const rawKin: OtterKinematicsFrame =
        notFoundKin ??
        (currentMode === 'intro-fly-land-greet'
          ? sampleOtterIntroFlyLandGreetKinematics(t, isSpeaking, isEnergetic)
          : sampleOtterKinematics(t, isSpeaking, isEnergetic));
      const effectiveSpeaking = notFoundKin
        ? (isSpeaking &&
            notFoundKin.notFoundPhase !== 'peekaboo-creep' &&
            notFoundKin.notFoundPhase !== 'peekaboo-peer' &&
            notFoundKin.notFoundPhase !== 'peekaboo-tuck') ||
          notFoundKin.notFoundPhase === 'shake-not-found'
        : currentMode === 'intro-fly-land-greet'
          ? isSpeaking && t >= 1.32
          : isSpeaking;
      const rawLip = sampleOtterLipSync(
        currentMode === 'intro-fly-land-greet' ? Math.max(0, t - 1.32) : t,
        effectiveSpeaking,
      );

      const upd = (key: keyof typeof springs, target: number, k: number, d: number) => {
        springs[key] = stepSpring1D(springs[key], target, k, d, dtSec);
        return springs[key].value;
      };

      const peekY = upd('peekOffsetPct', notFoundKin?.peekOffsetPct ?? 0, 118, 17.5);
      const peekS = upd('peekScale', notFoundKin?.peekScale ?? 1, 130, 17);
      const sqX = upd('squashX', notFoundKin?.squashX ?? 1, 225, 16);
      const sqY = upd('squashY', notFoundKin?.squashY ?? 1, 225, 16);
      if (notFoundKin) {
        if (notFoundKin.activeNotFoundPose !== activeCinemaPose) {
          outgoingCinemaPose = activeCinemaPose;
          activeCinemaPose = notFoundKin.activeNotFoundPose;
          cinemaBlendT = 0;
        }
        cinemaBlendT = Math.min(1.0, cinemaBlendT + dtSec / 0.115);
      }
      if (peekCarrierRef.current) {
        if (notFoundKin) {
          peekCarrierRef.current.style.transform = `translate3d(0, ${peekY.toFixed(3)}%, 0) scale(${peekS.toFixed(4)})`;
          peekCarrierRef.current.style.transformOrigin = '50% 100%';
        } else if (peekCarrierRef.current.style.transform) {
          peekCarrierRef.current.style.transform = '';
          peekCarrierRef.current.style.transformOrigin = '';
        }
      }

      const rootRot = upd('rootRotateDeg', rawKin.rootRotateDeg, 120, 15);
      const rootY = upd('rootY', rawKin.rootY, 130, 15);
      const rootSx = upd('rootScaleX', rawKin.rootScaleX, 140, 16);
      const rootSy = upd('rootScaleY', rawKin.rootScaleY, 140, 16);
      const legsSx = upd('legsScaleX', rawKin.legsScaleX, 150, 16);
      const legsSy = upd('legsScaleY', rawKin.legsScaleY, 150, 16);

      const waistRot = upd('waistRotateDeg', rawKin.waistRotateDeg, 115, 13.5);
      const waistY = upd('waistY', rawKin.waistY, 125, 14);
      const bodySx = upd('bodyScaleX', rawKin.bodyScaleX, 110, 15);
      const bodySy = upd('bodyScaleY', rawKin.bodyScaleY, 110, 15);

      const armRRot = upd('armRightRotateDeg', rawKin.armRightRotateDeg, 150, 13.5);
      const armRX = upd('armRightX', rawKin.armRightX, 150, 14);
      const armRY = upd('armRightY', rawKin.armRightY, 150, 14);
      const pawRRot = upd('pawRightRotateDeg', rawKin.pawRightRotateDeg, 168, 11.2);

      const armLRot = upd('armLeftRotateDeg', rawKin.armLeftRotateDeg, 140, 14);
      const armLX = upd('armLeftX', rawKin.armLeftX, 140, 14);
      const armLY = upd('armLeftY', rawKin.armLeftY, 140, 14);
      const cbWrist = upd('clipboardWristDeg', rawKin.clipboardWristDeg, 135, 12.6);

      const headZ = upd('headRotateZ', rawKin.headRotateZ, 125, 13.5);
      const headY = upd('headRotateY', rawKin.headRotateY, 125, 13.5);
      const headX = upd('headRotateX', rawKin.headRotateX, 125, 13.5);
      const headTY = upd('headY', rawKin.headY, 130, 14);

      const muzPX = upd('muzzleParallaxX', rawKin.muzzleParallaxX, 165, 16);
      const muzPY = upd('muzzleParallaxY', rawKin.muzzleParallaxY, 165, 16);
      const eyePX = upd('eyesParallaxX', rawKin.eyesParallaxX, 155, 15.5);
      const eyePY = upd('eyesParallaxY', rawKin.eyesParallaxY, 155, 15.5);
      const earLPX = upd('earLeftParallaxX', rawKin.earLeftParallaxX, 160, 15);
      const earRPX = upd('earRightParallaxX', rawKin.earRightParallaxX, 160, 15);

      const earL = upd('earLeftDeg', rawKin.earLeftDeg, 178, 11.6);
      const earR = upd('earRightDeg', rawKin.earRightDeg, 178, 11.6);
      // Silky near-critically-damped Pixar eyeball glide (zero stiff mechanical twitch!)
      const gazeX = upd('eyeGazeX', rawKin.eyeGazeX, 115, 20.8);
      const gazeY = upd('eyeGazeY', rawKin.eyeGazeY, 115, 20.8);
      const browY = upd('browLiftY', rawKin.browLiftY, 135, 19);

      const jawOpen = upd('jawOpen', rawLip.jawOpen, 320, 25);
      const mouthWidth = upd('mouthWidth', rawLip.mouthWidth, 300, 25);
      const lipRound = upd('lipRound', rawLip.lipRound, 300, 25);
      const tongueLift = upd('tongueLift', rawLip.tongueLift, 280, 24);
      const cheekLift = upd('cheekLift', rawLip.cheekLift, 190, 14);
      const whiskerFlex = upd('whiskerFlex', rawLip.whiskerFlex, 185, 11.5);
      const mouthOpacity = upd('mouthOpacity', rawLip.mouthOpacity, 340, 28);

      const toPctX = (rigUnits: number) => `${((rigUnits / 318) * 100).toFixed(3)}%`;
      const toPctY = (rigUnits: number) => `${((rigUnits / 420) * 100).toFixed(3)}%`;

      const whAngle = whiskerFlex * (effectiveSpeaking ? 4.4 : 1.7) + Math.sin(t * 2.6) * 1.4;
      const whLift = -cheekLift * 1.3;

      if (searchCueRef.current) {
        const sOp = notFoundKin ? clamp01(notFoundKin.searchCueOpacity) : 0;
        const sScale = 0.8 + sOp * 0.2;
        searchCueRef.current.style.opacity = sOp.toFixed(3);
        searchCueRef.current.style.transform = `translate3d(0, ${((1 - sOp) * 6).toFixed(2)}px, 0) scale(${sScale.toFixed(3)})`;
      }
      if (holoLaserRef.current && notFoundKin) {
        const scanY = notFoundKin.holoScanProgress * 26;
        holoLaserRef.current.style.transform = `translate3d(0, ${scanY.toFixed(2)}px, 0)`;
      }
      if (notFoundCueRef.current) {
        const nOp = notFoundKin ? clamp01(notFoundKin.holoAlertIntensity) : 0;
        const nScale = 0.82 + nOp * 0.18;
        const nShakeX = notFoundKin?.notFoundPhase === 'shake-not-found' ? -headY * 0.2 : 0;
        const nRot = notFoundKin?.notFoundPhase === 'shake-not-found' ? headY * 0.55 : 0;
        notFoundCueRef.current.style.opacity = nOp.toFixed(3);
        notFoundCueRef.current.style.transform = `translate3d(${nShakeX.toFixed(2)}px, ${((1 - nOp) * 6).toFixed(2)}px, 0) scale(${nScale.toFixed(3)}) rotate(${nRot.toFixed(2)}deg)`;
      }
      if (holoRingRef.current && notFoundKin) {
        const ringCycle = (t * 1.65) % 1.0;
        const ringScale = 0.9 + ringCycle * 0.55;
        const ringOp = notFoundKin.holoAlertIntensity * (1 - ringCycle) * 0.72;
        holoRingRef.current.style.opacity = ringOp.toFixed(3);
        holoRingRef.current.style.transform = `scale(${ringScale.toFixed(3)})`;
      }
      if (gripPawsRef.current && notFoundKin) {
        const gOp = clamp01(notFoundKin.pawGripOpacity);
        const gripWiggle = Math.sin(t * 7.2) * 1.2 * gOp;
        gripPawsRef.current.style.opacity = gOp.toFixed(3);
        gripPawsRef.current.style.transform = `translate3d(0, ${gripWiggle.toFixed(2)}px, 0)`;
      }
      if (alertBgRef.current && notFoundKin) {
        const bgIntensity =
          notFoundKin.notFoundPhase === 'shake-not-found'
            ? clamp01(notFoundKin.holoAlertIntensity * (0.45 + 0.35 * Math.sin(t * 10.5)))
            : 0;
        alertBgRef.current.style.opacity = bgIntensity.toFixed(3);
        alertBgRef.current.style.transform = `rotate(${(t * 18).toFixed(1)}deg)`;
      }
      if (thinkBubblesRef.current && notFoundKin) {
        const thOp = clamp01(notFoundKin.thinkBubbleOpacity);
        const floatY = Math.sin(t * 4.5) * 3.5;
        thinkBubblesRef.current.style.opacity = thOp.toFixed(3);
        thinkBubblesRef.current.style.transform = `translate3d(0, ${(floatY - thOp * 3).toFixed(2)}px, 0) scale(${(0.8 + thOp * 0.2).toFixed(3)})`;
      }

      if (notFoundKin) {
        const primaryAlpha = smootherstep(0, 1, cinemaBlendT);
        const secondaryAlpha = 1.0 - primaryAlpha;
        const cinemaKin = {
          ...rawKin,
          rootRotateDeg: rootRot,
          rootY,
          rootScaleX: rootSx,
          rootScaleY: rootSy,
          legsScaleX: legsSx,
          legsScaleY: legsSy,
          waistRotateDeg: waistRot,
          waistY,
          bodyScaleX: bodySx,
          bodyScaleY: bodySy,
          armRightRotateDeg: armRRot,
          armRightX: armRX,
          armRightY: armRY,
          pawRightRotateDeg: pawRRot,
          armLeftRotateDeg: armLRot,
          armLeftX: armLX,
          armLeftY: armLY,
          clipboardWristDeg: cbWrist,
          headRotateZ: headZ,
          headRotateY: headY,
          headRotateX: headX,
          headY: headTY,
          earLeftDeg: earL,
          earRightDeg: earR,
          squashX: sqX,
          squashY: sqY,
        };

        if (notFoundRenderer && notFoundWebglReady && notFoundRenderer.isReady()) {
          notFoundRenderer.render(
            cinemaKin,
            activeCinemaPose,
            outgoingCinemaPose,
            primaryAlpha,
            secondaryAlpha,
            rawKin.clipboardSheenProgress,
            rawKin.blinkOpacity,
          );
          if (!didActivateNotFoundWebGL) {
            didActivateNotFoundWebGL = true;
            setNotFoundWebglActive(true);
          }
          if (poseBodyRef.current && poseBodyRef.current.style.transform) {
            poseBodyRef.current.style.transform = '';
          }
        } else {
          const bodyYaw = headY * 0.85;
          const bodyRoll = headZ * 0.72 + waistRot * 0.45;
          const bodyShiftX =
            notFoundKin.notFoundPhase === 'shake-not-found'
              ? -headY * 0.28
              : notFoundKin.notFoundPhase === 'check-clipboard'
                ? 1.5
                : 0;
          const bodyShiftY = headTY * 0.75 + rootY * 0.5;
          if (poseBodyRef.current) {
            poseBodyRef.current.style.transform = `perspective(720px) translate3d(${bodyShiftX.toFixed(2)}px, ${bodyShiftY.toFixed(2)}px, 0) scale(${(sqX * bodySx).toFixed(4)}, ${(sqY * bodySy).toFixed(4)}) rotateY(${bodyYaw.toFixed(2)}deg) rotateZ(${bodyRoll.toFixed(2)}deg)`;
          }
          const poseRefMap: Record<OtterNotFoundPoseKey, HTMLImageElement | null> = {
            peek: posePeekRef.current,
            search: poseSearchRef.current,
            confused: poseConfusedRef.current,
            surprised: poseSurprisedRef.current,
            'cross-x': poseCrossRef.current,
            'wave-no': poseWaveRef.current,
            'empty-chart': poseChartRef.current,
          };
          for (const [k, el] of Object.entries(poseRefMap) as [
            OtterNotFoundPoseKey,
            HTMLImageElement | null,
          ][]) {
            if (!el) continue;
            const op =
              k === activeCinemaPose
                ? primaryAlpha
                : k === outgoingCinemaPose
                  ? secondaryAlpha
                  : 0;
            el.style.opacity = op.toFixed(3);
          }
        }

        if (crossArcsRef.current) {
          const arcOp =
            notFoundKin.activeNotFoundPose === 'cross-x'
              ? clamp01(
                  notFoundKin.holoAlertIntensity * (0.55 + 0.45 * Math.abs(Math.sin(t * 9.5))),
                )
              : 0;
          crossArcsRef.current.style.opacity = arcOp.toFixed(3);
        }
        if (notFoundSheenRef.current) {
          const sProg = notFoundKin.clipboardSheenProgress;
          const sheenOp = sProg > 0.02 && sProg < 0.98 ? Math.sin(sProg * Math.PI) * 0.55 : 0;
          notFoundSheenRef.current.style.opacity = sheenOp.toFixed(3);
          notFoundSheenRef.current.style.transform = `translate3d(${(-40 + sProg * 95).toFixed(1)}%, 0, 0) rotate(-18deg)`;
        }
        rafId = window.requestAnimationFrame(stepFrame);
        return;
      }

      // Crisp anti-chatter viseme state machine (minimum 42ms hold + snappy 22ms transition = zero double-mouth blur!)
      if (effectiveSpeaking) {
        visemeHoldSec += dtSec;
        const visemeIdx = selectOtterVisemeIndex({
          jawOpen,
          mouthWidth,
          lipRound,
          tongueLift,
          cheekLift,
          noseTwitch: rawLip.noseTwitch,
          whiskerFlex,
          mouthOpacity,
          teethOpacity: rawLip.teethOpacity,
        });
        const largeJawJump = Math.abs(jawOpen - lastVisemeJawOpen) > 0.16;
        const canSwitch = visemeHoldSec >= 0.042 || largeJawJump || visemeIdx === 0;
        if (visemeIdx !== activeVisemeIdx && canSwitch) {
          outgoingVisemeIdx = activeVisemeIdx;
          activeVisemeIdx = visemeIdx;
          crossfadeT = 0;
          visemeHoldSec = 0;
          lastVisemeJawOpen = jawOpen;
        }
        crossfadeT = Math.min(1.0, crossfadeT + dtSec / 0.022);
      } else {
        crossfadeT = 1.0;
        visemeHoldSec = 0.05;
      }

      if (renderer && webglReadyFlag && renderer.isReady()) {
        const smoothedKin: OtterKinematicsFrame = {
          ...rawKin,
          rootRotateDeg: rootRot,
          rootY,
          rootScaleX: rootSx,
          rootScaleY: rootSy,
          legsScaleX: legsSx,
          legsScaleY: legsSy,
          waistRotateDeg: waistRot,
          waistY,
          bodyScaleX: bodySx,
          bodyScaleY: bodySy,
          armRightRotateDeg: armRRot,
          armRightX: armRX,
          armRightY: armRY,
          pawRightRotateDeg: pawRRot,
          armLeftRotateDeg: armLRot,
          armLeftX: armLX,
          armLeftY: armLY,
          clipboardWristDeg: cbWrist,
          headRotateZ: headZ,
          headRotateY: headY,
          headRotateX: headX,
          headY: headTY,
          muzzleParallaxX: muzPX,
          muzzleParallaxY: muzPY,
          eyesParallaxX: eyePX,
          eyesParallaxY: eyePY,
          earLeftParallaxX: earLPX,
          earRightParallaxX: earRPX,
          earLeftDeg: earL,
          earRightDeg: earR,
          eyeGazeX: gazeX,
          eyeGazeY: gazeY,
          browLiftY: browY,
        };
        const smoothedLip: OtterLipSyncFrame = {
          ...rawLip,
          jawOpen,
          mouthWidth,
          lipRound,
          tongueLift,
          cheekLift,
          whiskerFlex,
          mouthOpacity,
        };

        renderer.render(smoothedKin, smoothedLip, {
          speaking: effectiveSpeaking,
          visemeIdxA: activeVisemeIdx,
          visemeIdxB: outgoingVisemeIdx,
          crossfadeAlpha: crossfadeT,
          timeSec: t,
        });

        // Project delicate animated SVG micro-whiskers onto the adult 3D ellipsoid muzzle surface
        for (let wi = 0; wi < OTTER_WHISKERS_LEFT.length; wi += 1) {
          const el = webglWhiskerLeftPathRefs.current[wi];
          if (!el) continue;
          const wSpec = OTTER_WHISKERS_LEFT[wi];
          const [caX, caY] = rotatePoint2D(wSpec.c[0], wSpec.c[1] + whLift, 142, 78, -whAngle * 0.65);
          const [taX, taY] = rotatePoint2D(wSpec.t[0], wSpec.t[1] + whLift, 142, 78, -whAngle * 1.25);
          const [paX, paY] = deformHeadMeshVertex(wSpec.a[0], wSpec.a[1] + whLift, smoothedKin, smoothedLip, 4);
          const [pcX, pcY] = deformHeadMeshVertex(caX, caY, smoothedKin, smoothedLip, 4);
          const [ptX, ptY] = deformHeadMeshVertex(taX, taY, smoothedKin, smoothedLip, 4);
          el.setAttribute('d', `M ${paX.toFixed(2)} ${paY.toFixed(2)} Q ${pcX.toFixed(2)} ${pcY.toFixed(2)} ${ptX.toFixed(2)} ${ptY.toFixed(2)}`);
        }
        for (let wi = 0; wi < OTTER_WHISKERS_RIGHT.length; wi += 1) {
          const el = webglWhiskerRightPathRefs.current[wi];
          if (!el) continue;
          const wSpec = OTTER_WHISKERS_RIGHT[wi];
          const [caX, caY] = rotatePoint2D(wSpec.c[0], wSpec.c[1] + whLift, 188, 78, whAngle * 0.65);
          const [taX, taY] = rotatePoint2D(wSpec.t[0], wSpec.t[1] + whLift, 188, 78, whAngle * 1.25);
          const [paX, paY] = deformHeadMeshVertex(wSpec.a[0], wSpec.a[1] + whLift, smoothedKin, smoothedLip, 4);
          const [pcX, pcY] = deformHeadMeshVertex(caX, caY, smoothedKin, smoothedLip, 4);
          const [ptX, ptY] = deformHeadMeshVertex(taX, taY, smoothedKin, smoothedLip, 4);
          el.setAttribute('d', `M ${paX.toFixed(2)} ${paY.toFixed(2)} Q ${pcX.toFixed(2)} ${pcY.toFixed(2)} ${ptX.toFixed(2)} ${ptY.toFixed(2)}`);
        }

        if (!didActivateWebGL) {
          didActivateWebGL = true;
          setWebglActive(true);
        }
        rafId = window.requestAnimationFrame(stepFrame);
        return;
      }

      if (rootRef.current) {
        rootRef.current.style.transform = `translate3d(0, ${toPctY(rootY)}, 0) rotate(${rootRot.toFixed(3)}deg) scale(${rootSx.toFixed(4)}, ${rootSy.toFixed(4)})`;
      }

      // Dual-buffer sub-frame 24-frame curvilinear S-wave flexible tail
      const tailFloat = rawKin.tailWavePhase * OTTER_RIG_TAIL_FRAME_COUNT;
      const tailIdxA = Math.floor(tailFloat) % OTTER_RIG_TAIL_FRAME_COUNT;
      const tailIdxB = (tailIdxA + 1) % OTTER_RIG_TAIL_FRAME_COUNT;
      const tailFrac = tailFloat - Math.floor(tailFloat);
      if (tailImageBRef.current) {
        if (tailIdxA !== lastTailIdxA) {
          lastTailIdxA = tailIdxA;
          tailImageBRef.current.setAttribute(
            'x',
            String(OTTER_RIG_TAIL_BOX.x - tailIdxA * OTTER_RIG_TAIL_BOX.width),
          );
        }
        tailImageBRef.current.style.opacity = (1.0 - tailFrac).toFixed(3);
      }
      if (tailImageARef.current) {
        if (tailIdxB !== lastTailIdxB) {
          lastTailIdxB = tailIdxB;
          tailImageARef.current.setAttribute(
            'x',
            String(OTTER_RIG_TAIL_BOX.x - tailIdxB * OTTER_RIG_TAIL_BOX.width),
          );
        }
        tailImageARef.current.style.opacity = tailFrac.toFixed(3);
      }

      if (legsRef.current) {
        legsRef.current.style.transform = `scale(${legsSx.toFixed(4)}, ${legsSy.toFixed(4)})`;
      }
      if (waistRef.current) {
        waistRef.current.style.transform = `translate3d(0, ${toPctY(waistY)}, 0) rotate(${waistRot.toFixed(3)}deg)`;
      }
      if (armRightRef.current) {
        armRightRef.current.style.transform = `translate3d(${toPctX(armRX)}, ${toPctY(armRY)}, 0) rotate(${armRRot.toFixed(2)}deg)`;
      }
      if (pawRightRef.current) {
        pawRightRef.current.style.transform = `rotate(${pawRRot.toFixed(2)}deg)`;
      }
      if (bodyRef.current) {
        bodyRef.current.style.transform = `scale(${bodySx.toFixed(4)}, ${bodySy.toFixed(4)})`;
      }
      if (armLeftRef.current) {
        armLeftRef.current.style.transform = `translate3d(${toPctX(armLX)}, ${toPctY(armLY)}, 0) rotate(${armLRot.toFixed(2)}deg)`;
      }
      if (clipboardHandRef.current) {
        clipboardHandRef.current.style.transform = `rotate(${cbWrist.toFixed(2)}deg)`;
      }
      if (sheenRectRef.current) {
        const p = rawKin.clipboardSheenProgress;
        const sheenOp = p > 0.01 && p < 0.99 ? Math.sin(p * Math.PI) * 0.42 : 0;
        const sheenX = 128 + p * 112;
        sheenRectRef.current.setAttribute('x', sheenX.toFixed(1));
        sheenRectRef.current.style.opacity = sheenOp.toFixed(3);
      }
      if (headRef.current) {
        headRef.current.style.transform = `perspective(900px) translate3d(0, ${toPctY(headTY)}, 0) rotateZ(${headZ.toFixed(2)}deg) rotateY(${headY.toFixed(2)}deg) rotateX(${headX.toFixed(2)}deg)`;
      }
      if (earLeftRef.current) {
        earLeftRef.current.style.transform = `translate3d(${toPctX(earLPX)}, 0, 0) rotate(${earL.toFixed(2)}deg) scale(${rawKin.earLeftScale.toFixed(4)})`;
      }
      if (earRightRef.current) {
        earRightRef.current.style.transform = `translate3d(${toPctX(earRPX)}, 0, 0) rotate(${earR.toFixed(2)}deg) scale(${rawKin.earRightScale.toFixed(4)})`;
      }
      if (eyesDepthRef.current) {
        eyesDepthRef.current.style.transform = `translate3d(${toPctX(eyePX)}, ${toPctY(eyePY)}, 0)`;
      }
      if (muzzleGroupRef.current) {
        muzzleGroupRef.current.style.transform = `translate3d(${toPctX(muzPX)}, ${toPctY(muzPY)}, 0)`;
      }
      if (pupilsRef.current) {
        pupilsRef.current.setAttribute(
          'transform',
          `translate(${gazeX.toFixed(2)}, ${gazeY.toFixed(2)})`,
        );
      }
      if (catchlightRef.current) {
        catchlightRef.current.setAttribute(
          'transform',
          `translate(${(gazeX * 0.22).toFixed(2)}, ${(gazeY * 0.22).toFixed(2)})`,
        );
      }
      if (lowerLidSmileRef.current) {
        const lidLiftY = -rawKin.cheekSmileLift * 1.35;
        lowerLidSmileRef.current.setAttribute('transform', `translate(0, ${lidLiftY.toFixed(2)})`);
        lowerLidSmileRef.current.style.opacity = (0.18 + rawKin.cheekSmileLift * 0.45).toFixed(3);
      }
      if (browGroupRef.current) {
        browGroupRef.current.setAttribute('transform', `translate(0, ${browY.toFixed(2)})`);
      }

      // Physical sliding eyelid curtains (100% solid eyelid reveals from top down — zero ghost alpha)
      const blinkSweep = smootherstep(0.02, 0.96, rawKin.blinkOpacity);
      if (blinkCurtainRectRef.current) {
        blinkCurtainRectRef.current.setAttribute('height', (blinkSweep * 66).toFixed(2));
      }
      if (blinkImgRef.current) {
        blinkImgRef.current.style.opacity = smootherstep(0, 0.08, rawKin.blinkOpacity).toFixed(3);
      }

      const winkSweep = smootherstep(0.02, 0.96, rawKin.winkRightOpacity);
      if (winkCurtainRectRef.current) {
        winkCurtainRectRef.current.setAttribute('height', (winkSweep * 54).toFixed(2));
      }
      if (winkImgRef.current) {
        winkImgRef.current.style.opacity = smootherstep(0, 0.08, rawKin.winkRightOpacity).toFixed(
          3,
        );
      }

      if (jawRef.current) {
        jawRef.current.style.opacity = effectiveSpeaking && mouthOpacity > 0.05 ? '0' : '1';
      }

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

      if (effectiveSpeaking && mouthSvgRef.current) {
        const mouthBlend = smootherstep(0, 1, crossfadeT);
        mouthSvgRef.current.style.opacity = smootherstep(0.02, 0.1, mouthOpacity).toFixed(3);
        if (mouthImageBRef.current) {
          mouthImageBRef.current.setAttribute(
            'x',
            String(OTTER_RIG_VISEME_BOX.x - outgoingVisemeIdx * OTTER_RIG_VISEME_BOX.width),
          );
          mouthImageBRef.current.style.opacity = mouthBlend >= 0.99 ? '0' : '1';
        }
        if (mouthImageARef.current) {
          mouthImageARef.current.setAttribute(
            'x',
            String(OTTER_RIG_VISEME_BOX.x - activeVisemeIdx * OTTER_RIG_VISEME_BOX.width),
          );
          mouthImageARef.current.style.opacity = mouthBlend.toFixed(3);
        }

        if (mouthFlexRef.current) {
          const sx = 1 + (mouthWidth - 1) * 0.024;
          const sy = 0.992 + Math.max(0, jawOpen) * 0.018;
          mouthFlexRef.current.setAttribute(
            'transform',
            `translate(165, 86) scale(${sx.toFixed(4)}, ${sy.toFixed(4)}) translate(-165, -86)`,
          );
        }
      } else if (mouthSvgRef.current) {
        mouthSvgRef.current.style.opacity = '0';
      }

      rafId = window.requestAnimationFrame(stepFrame);
    };

    rafId = window.requestAnimationFrame(stepFrame);
    return () => {
      unmounted = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      renderer?.dispose();
      notFoundRenderer?.dispose();
    };
  }, []);

  if (mode === 'not-found-peekaboo') {
    return (
      <div
        data-testid="doctor-otter-live-rig"
        data-rig-mode={mode}
        data-rig-speaking={speaking ? 'true' : 'false'}
        data-rig-fps="60"
        data-rig-layers={OTTER_RIG_LAYERS_COUNT}
        data-rig-physics="spring-2nd-order"
        data-rig-mesh="webgl2-live2d-skinned"
        data-rig-version={OTTER_RIG_ASSET_VERSION}
        data-rig-gestures={OTTER_CHOREOGRAPHY_GESTURES.length}
        className={`relative h-full w-full select-none pointer-events-none ${className}`}
      >
        {/* Radial Alert Speed-Lines Backdrop Behind Otter During Crimson Reject */}
        <svg
          ref={alertBgRef}
          viewBox="0 0 240 240"
          aria-hidden="true"
          className="pointer-events-none absolute -top-4 left-1/2 -translate-x-1/2 z-[1] h-64 w-64 select-none"
          style={{ opacity: 0, transformOrigin: '50% 50%' }}
        >
          <g stroke="#FDA4AF" strokeWidth="2.2" strokeLinecap="round" strokeOpacity="0.55">
            <line x1="120" y1="8" x2="120" y2="34" />
            <line x1="120" y1="206" x2="120" y2="232" />
            <line x1="8" y1="120" x2="34" y2="120" />
            <line x1="206" y1="120" x2="232" y2="120" />
            <line x1="38" y1="38" x2="58" y2="58" />
            <line x1="202" y1="38" x2="182" y2="58" />
            <line x1="38" y1="202" x2="58" y2="182" />
            <line x1="202" y1="202" x2="182" y2="182" />
          </g>
        </svg>

        {/* Puzzled Floating Question-Mark Bubbles During Confused Pose (zero emojis) */}
        <svg
          ref={thinkBubblesRef}
          data-testid="otter-not-found-think-bubbles"
          viewBox="0 0 64 76"
          aria-hidden="true"
          className="pointer-events-none absolute top-7 left-2 z-[14] h-14 w-12 select-none"
          style={{ opacity: 0 }}
        >
          <circle cx="14" cy="54" r="7.5" fill="#FFFBEB" stroke="#F59E0B" strokeWidth="1.8" />
          <path d="M12.2 52 a2 2 0 0 1 3.8 0.8 c0 1.2-1.8 1.4-1.8 2.6" fill="none" stroke="#B45309" strokeWidth="1.7" strokeLinecap="round" />
          <circle cx="14.1" cy="57.8" r="1.0" fill="#B45309" />
          <circle cx="34" cy="24" r="12" fill="#FFFBEB" stroke="#F59E0B" strokeWidth="2.1" />
          <path d="M30.5 20.5 a3.7 3.7 0 0 1 7.1 1.4 c0 2.1-3.3 2.5-3.3 4.5" fill="none" stroke="#B45309" strokeWidth="2.2" strokeLinecap="round" />
          <circle cx="34.2" cy="30.2" r="1.5" fill="#B45309" />
        </svg>

        {/* Top-Right 60 FPS Holographic Biometric Face-ID Scanner HUD (zero emojis) */}
        <div
          data-testid="otter-not-found-holo-scanner"
          aria-hidden="true"
          className="pointer-events-none absolute top-2 right-1 z-[15] h-11 w-11"
        >
          {/* Cyan Searching Face-ID Scan Card + Sweeping Laser Beam */}
          <div
            ref={searchCueRef}
            data-testid="otter-not-found-search-cue"
            className="absolute inset-0 flex items-center justify-center overflow-hidden rounded-xl border-2 border-cyan-400/90 bg-cyan-50/95 shadow-[0_0_14px_rgba(6,182,212,0.35)]"
            style={{ opacity: 0, transform: 'translate3d(0, 6px, 0) scale(0.8)' }}
          >
            <svg viewBox="0 0 36 36" className="h-8 w-8" fill="none">
              <path
                d="M5 10 V6 H9 M27 6 H31 V10 M5 26 V30 H9 M27 30 H31 V26"
                stroke="#0284C7"
                strokeWidth="2.1"
                strokeLinecap="round"
              />
              <circle cx="18" cy="14" r="4.6" stroke="#0369A1" strokeWidth="1.9" />
              <path
                d="M10.5 26.5 C11.5 22 14.3 20.5 18 20.5 C21.7 20.5 24.5 22 25.5 26.5"
                stroke="#0369A1"
                strokeWidth="1.9"
                strokeLinecap="round"
              />
            </svg>
            <div
              ref={holoLaserRef}
              className="pointer-events-none absolute top-2 inset-x-1 h-[2.5px] rounded-full bg-gradient-to-r from-cyan-300 via-sky-500 to-cyan-300 shadow-[0_0_8px_rgba(14,165,233,0.9)]"
              style={{ transform: 'translate3d(0, 0, 0)' }}
            />
          </div>

          {/* Crimson Face-ID Not-Found Alert + Expanding Shockwave Ring */}
          <div
            ref={notFoundCueRef}
            data-testid="otter-not-found-cross-cue"
            className="relative flex h-full w-full items-center justify-center rounded-xl border-2 border-rose-500 bg-rose-50/95 shadow-[0_0_16px_rgba(225,29,72,0.38)]"
            style={{ opacity: 0, transform: 'translate3d(0, 6px, 0) scale(0.82)' }}
          >
            <div
              ref={holoRingRef}
              className="pointer-events-none absolute -inset-1 rounded-2xl border-2 border-rose-400/80"
              style={{ opacity: 0, transform: 'scale(0.9)' }}
            />
            <svg viewBox="0 0 36 36" className="h-8 w-8" fill="none">
              <circle cx="18" cy="14" r="4.5" stroke="#FDA4AF" strokeWidth="1.8" />
              <path
                d="M11 26 C12 22.2 14.6 20.6 18 20.6 C21.4 20.6 24 22.2 25 26"
                stroke="#FDA4AF"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
              <circle cx="18" cy="18" r="10.5" fill="#FFF1F2" fillOpacity="0.88" stroke="#E11D48" strokeWidth="2.2" />
              <path
                d="M14 14 L22 22 M22 14 L14 22"
                stroke="#E11D48"
                strokeWidth="2.8"
                strokeLinecap="round"
              />
            </svg>
          </div>
        </div>

        {/* Unified Vertical Peek-a-Boo Carrier (Starts visibly at 58% peek-ready — NEVER blank!) */}
        <div
          ref={peekCarrierRef}
          data-testid="otter-rig-peek-carrier"
          className="relative h-full w-full"
          style={{
            transform: 'translate3d(0, 58%, 0) scale(0.96)',
            transformOrigin: '50% 100%',
            willChange: 'transform',
          }}
        >
          {/* GPU-Accelerated 60 FPS WebGL2 Continuous Skinned 7-Pose Cinema Mesh */}
          <canvas
            ref={notFoundWebglCanvasRef}
            data-testid="otter-not-found-cinema-canvas"
            data-render-engine="webgl2-live2d-mesh"
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-[11] h-full w-full select-none"
            style={{ opacity: notFoundWebglActive ? 1 : 0 }}
          />

          {/* Kinetic Crimson "X" Motion Arcs Flanking Crossed Arms During Shake */}
          <svg
            ref={crossArcsRef}
            viewBox="0 0 318 420"
            preserveAspectRatio="xMidYMax meet"
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-[12] h-full w-full select-none"
            style={{ opacity: 0 }}
          >
            <path d="M 62 214 Q 44 236 58 262" fill="none" stroke="#F43F5E" strokeWidth="4.2" strokeLinecap="round" />
            <path d="M 48 222 Q 36 238 46 254" fill="none" stroke="#FB7185" strokeWidth="3" strokeLinecap="round" />
            <path d="M 244 214 Q 262 236 248 262" fill="none" stroke="#F43F5E" strokeWidth="4.2" strokeLinecap="round" />
            <path d="M 258 222 Q 270 238 260 254" fill="none" stroke="#FB7185" strokeWidth="3" strokeLinecap="round" />
          </svg>

          {/* Diagonal Clipboard Specular Gleam While Inspecting Chart */}
          <div
            ref={notFoundSheenRef}
            aria-hidden="true"
            className="pointer-events-none absolute top-[54%] left-[44%] z-[13] h-24 w-7 bg-gradient-to-r from-transparent via-white/75 to-transparent"
            style={{ opacity: 0, transform: 'translate3d(-40%, 0, 0) rotate(-18deg)' }}
          />

          {/* SSR + Non-WebGL2 7-Pose Preloaded Fallback Layers */}
          <div
            ref={poseBodyRef}
            className="relative z-[10] h-full w-full"
            style={{
              opacity: notFoundWebglActive ? 0 : 1,
              transformOrigin: '50% 95%',
              willChange: 'transform, opacity',
            }}
          >
            <img
              ref={posePeekRef}
              data-testid="otter-not-found-pose-peek"
              src={withRigVersion(OTTER_NOT_FOUND_PEEK_SRC)}
              alt={altText}
              decoding="sync"
              loading="eager"
              draggable={false}
              className="pointer-events-none absolute inset-0 h-full w-full select-none object-contain object-bottom"
              style={{ opacity: 1 }}
            />
            <img
              ref={poseSearchRef}
              data-testid="otter-not-found-pose-search"
              src={withRigVersion(OTTER_NOT_FOUND_SEARCH_SRC)}
              alt=""
              aria-hidden="true"
              decoding="sync"
              loading="eager"
              draggable={false}
              className="pointer-events-none absolute inset-0 h-full w-full select-none object-contain object-bottom"
              style={{ opacity: 0 }}
            />
            <img
              ref={poseConfusedRef}
              data-testid="otter-not-found-pose-confused"
              src={withRigVersion(OTTER_NOT_FOUND_CONFUSED_SRC)}
              alt=""
              aria-hidden="true"
              decoding="sync"
              loading="eager"
              draggable={false}
              className="pointer-events-none absolute inset-0 h-full w-full select-none object-contain object-bottom"
              style={{ opacity: 0 }}
            />
            <img
              ref={poseSurprisedRef}
              data-testid="otter-not-found-pose-surprised"
              src={withRigVersion(OTTER_NOT_FOUND_SURPRISED_SRC)}
              alt=""
              aria-hidden="true"
              decoding="sync"
              loading="eager"
              draggable={false}
              className="pointer-events-none absolute inset-0 h-full w-full select-none object-contain object-bottom"
              style={{ opacity: 0 }}
            />
            <img
              ref={poseCrossRef}
              data-testid="otter-not-found-pose-cross"
              src={withRigVersion(OTTER_NOT_FOUND_CROSS_X_SRC)}
              alt=""
              aria-hidden="true"
              decoding="sync"
              loading="eager"
              draggable={false}
              className="pointer-events-none absolute inset-0 h-full w-full select-none object-contain object-bottom"
              style={{ opacity: 0 }}
            />
            <img
              ref={poseWaveRef}
              data-testid="otter-not-found-pose-wave"
              src={withRigVersion(OTTER_NOT_FOUND_WAVE_NO_SRC)}
              alt=""
              aria-hidden="true"
              decoding="sync"
              loading="eager"
              draggable={false}
              className="pointer-events-none absolute inset-0 h-full w-full select-none object-contain object-bottom"
              style={{ opacity: 0 }}
            />
            <img
              ref={poseChartRef}
              data-testid="otter-not-found-pose-chart"
              src={withRigVersion(OTTER_NOT_FOUND_EMPTY_CHART_SRC)}
              alt=""
              aria-hidden="true"
              decoding="sync"
              loading="eager"
              draggable={false}
              className="pointer-events-none absolute inset-0 h-full w-full select-none object-contain object-bottom"
              style={{ opacity: 0 }}
            />
          </div>
        </div>

        {/* Cute Counter-Rim Gripping Otter Paws While Peeking Over Desk */}
        <div
          ref={gripPawsRef}
          data-testid="otter-not-found-grip-paws"
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-[-2px] z-[16] flex justify-center"
          style={{ opacity: 1 }}
        >
          <svg viewBox="0 0 220 26" className="h-5 w-36 drop-shadow-sm" fill="none">
            <ellipse cx="52" cy="18" rx="18" ry="8.5" fill="#7C4A27" stroke="#5A3318" strokeWidth="1.5" />
            <ellipse cx="44" cy="15" rx="4.2" ry="3.2" fill="#A9744F" />
            <ellipse cx="52" cy="13.5" rx="4.2" ry="3.2" fill="#A9744F" />
            <ellipse cx="60" cy="15" rx="4.2" ry="3.2" fill="#A9744F" />
            <ellipse cx="168" cy="18" rx="18" ry="8.5" fill="#7C4A27" stroke="#5A3318" strokeWidth="1.5" />
            <ellipse cx="160" cy="15" rx="4.2" ry="3.2" fill="#A9744F" />
            <ellipse cx="168" cy="13.5" rx="4.2" ry="3.2" fill="#A9744F" />
            <ellipse cx="176" cy="15" rx="4.2" ry="3.2" fill="#A9744F" />
          </svg>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="doctor-otter-live-rig"
      data-rig-mode={mode}
      data-rig-speaking={speaking ? 'true' : 'false'}
      data-rig-fps="60"
      data-rig-layers={OTTER_RIG_LAYERS_COUNT}
      data-rig-physics="spring-2nd-order"
      data-rig-mesh="webgl2-live2d-skinned"
      data-rig-version={OTTER_RIG_ASSET_VERSION}
      data-rig-gestures={OTTER_CHOREOGRAPHY_GESTURES.length}
      className={`relative h-full w-full select-none pointer-events-none ${className}`}
    >
      {/* Hardware-accelerated WebGL2 Continuous Skinned Live2D Mesh Canvas */}
      <canvas
        ref={webglCanvasRef}
        data-testid="otter-live2d-webgl-canvas"
        data-render-engine="webgl2-live2d-mesh"
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[10] h-full w-full select-none"
        style={{ opacity: webglActive ? 1 : 0 }}
      />

      {/* Crisp Vector Whiskers Projected Onto WebGL2 3D Ellipsoid Muzzle */}
      <svg
        data-testid="otter-live2d-whiskers-overlay"
        viewBox="0 0 318 420"
        preserveAspectRatio="xMidYMax meet"
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[11] h-full w-full select-none overflow-visible"
        style={{ opacity: webglActive ? 1 : 0 }}
      >
        <defs>
          <linearGradient id={`${whiskerGradLeftId}-gl`} x1="100%" y1="0%" x2="0%" y2="25%">
            <stop offset="0%" stopColor="#FAF6EE" stopOpacity="0.36" />
            <stop offset="55%" stopColor="#F8F2E6" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#F4ECDE" stopOpacity="0.02" />
          </linearGradient>
          <linearGradient id={`${whiskerGradRightId}-gl`} x1="0%" y1="0%" x2="100%" y2="25%">
            <stop offset="0%" stopColor="#FAF6EE" stopOpacity="0.36" />
            <stop offset="55%" stopColor="#F8F2E6" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#F4ECDE" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <g fill="none" strokeLinecap="round">
          {OTTER_WHISKERS_LEFT.map((wSpec, idx) => (
            <path
              key={`wl-${idx}`}
              ref={(el) => {
                webglWhiskerLeftPathRefs.current[idx] = el;
              }}
              d={`M ${wSpec.a[0]} ${wSpec.a[1]} Q ${wSpec.c[0]} ${wSpec.c[1]} ${wSpec.t[0]} ${wSpec.t[1]}`}
              stroke={`url(#${whiskerGradLeftId}-gl)`}
              strokeWidth={wSpec.w}
            />
          ))}
          {OTTER_WHISKERS_RIGHT.map((wSpec, idx) => (
            <path
              key={`wr-${idx}`}
              ref={(el) => {
                webglWhiskerRightPathRefs.current[idx] = el;
              }}
              d={`M ${wSpec.a[0]} ${wSpec.a[1]} Q ${wSpec.c[0]} ${wSpec.c[1]} ${wSpec.t[0]} ${wSpec.t[1]}`}
              stroke={`url(#${whiskerGradRightId}-gl)`}
              strokeWidth={wSpec.w}
            />
          ))}
        </g>
      </svg>

      {/* Root Skeletal Container: flat 2D z-order stacking (SSR + non-WebGL2 fallback) */}
      <div
        ref={rootRef}
        className="relative h-full w-full"
        style={{
          opacity: webglActive ? 0 : 1,
          isolation: 'isolate',
          transformOrigin: OTTER_RIG_PIVOTS.root,
          willChange: 'transform',
        }}
      >
        {/* Layer 1 (Back-most z-[0]): 24-Frame Curvilinear S-Wave Flexible Otter Tail (100% Opaque Root) */}
        <svg
          ref={tailSvgRef}
          data-testid="otter-rig-tail"
          data-tail-style="curvilinear-wave-24"
          viewBox="0 0 318 420"
          preserveAspectRatio="xMidYMax meet"
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-[0] h-full w-full select-none"
        >
          <defs>
            <clipPath id={tailClipId}>
              <rect
                x={OTTER_RIG_TAIL_BOX.x}
                y={OTTER_RIG_TAIL_BOX.y}
                width={OTTER_RIG_TAIL_BOX.width}
                height={OTTER_RIG_TAIL_BOX.height}
              />
            </clipPath>
          </defs>
          <g clipPath={`url(#${tailClipId})`}>
            <image
              ref={tailImageBRef}
              href={withRigVersion(OTTER_RIG_TAIL_SHEET_SRC)}
              x={OTTER_RIG_TAIL_BOX.x}
              y={OTTER_RIG_TAIL_BOX.y}
              width={OTTER_RIG_TAIL_BOX.width * OTTER_RIG_TAIL_FRAME_COUNT}
              height={OTTER_RIG_TAIL_BOX.height}
              preserveAspectRatio="none"
              style={{ opacity: 1 }}
            />
            <image
              ref={tailImageARef}
              href={withRigVersion(OTTER_RIG_TAIL_SHEET_SRC)}
              x={OTTER_RIG_TAIL_BOX.x - OTTER_RIG_TAIL_BOX.width}
              y={OTTER_RIG_TAIL_BOX.y}
              width={OTTER_RIG_TAIL_BOX.width * OTTER_RIG_TAIL_FRAME_COUNT}
              height={OTTER_RIG_TAIL_BOX.height}
              preserveAspectRatio="none"
              style={{ opacity: 0 }}
            />
          </g>
        </svg>

        {/* Layer 2 (Grounded z-[1]): Kept for DOM fallback compatibility; unified body holds legs */}
        <img
          ref={legsRef}
          data-testid="otter-rig-legs"
          src={withRigVersion(OTTER_RIG_LEGS_SRC)}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="pointer-events-none absolute inset-0 z-[1] h-full w-full select-none object-contain object-bottom opacity-0"
          style={{
            transformOrigin: OTTER_RIG_PIVOTS.legs,
            willChange: 'transform',
          }}
        />

        {/* Layer 3 (Waist Pivot Container z-[2]): Unified Seamless Fallback Body + 2.5D Head */}
        <div
          ref={waistRef}
          data-testid="otter-rig-waist"
          className="pointer-events-none absolute inset-0 z-[2]"
          style={{
            transformOrigin: OTTER_RIG_PIVOTS.waist,
            willChange: 'transform',
          }}
        >
          {/* 3a (Back-Socket z-[2]): Obsolete arm cutouts kept invisible so unified body has 0 seams */}
          <div
            ref={armRightRef}
            data-testid="otter-rig-arm-right"
            className="pointer-events-none absolute inset-0 z-[2] opacity-0"
            style={{
              transformOrigin: OTTER_RIG_PIVOTS.armRight,
              willChange: 'transform',
            }}
          >
            <img
              ref={pawRightRef}
              data-testid="otter-rig-arm-right-paw"
              src={withRigVersion(OTTER_RIG_ARM_RIGHT_PAW_SRC)}
              alt=""
              aria-hidden="true"
              draggable={false}
              className="pointer-events-none absolute inset-0 z-[1] h-full w-full select-none object-contain object-bottom"
              style={{
                transformOrigin: OTTER_RIG_PIVOTS.pawRight,
                willChange: 'transform',
              }}
            />
            <img
              src={withRigVersion(OTTER_RIG_ARM_RIGHT_UPPER_SRC)}
              alt=""
              aria-hidden="true"
              draggable={false}
              className="pointer-events-none absolute inset-0 z-[2] h-full w-full select-none object-contain object-bottom"
            />
          </div>

          {/* 3b (Mid z-[3]): Unified Unbroken 2x HiDPI Doctor Body (Legs + Arms + Coat + Symmetrical Neck) */}
          <img
            ref={bodyRef}
            data-testid="otter-rig-body"
            src={withRigVersion(OTTER_RIG_BODY_SRC)}
            alt={altText}
            draggable={false}
            className="pointer-events-none absolute inset-0 z-[3] h-full w-full select-none object-contain object-bottom"
            style={{
              transformOrigin: OTTER_RIG_PIVOTS.body,
              willChange: 'transform',
            }}
          />

          {/* 3c (Front z-[4]): Specular Clipboard Sheen + Hidden Legacy Left Cutouts */}
          <div
            ref={armLeftRef}
            data-testid="otter-rig-arm-left"
            className="pointer-events-none absolute inset-0 z-[4]"
            style={{
              transformOrigin: OTTER_RIG_PIVOTS.armLeft,
              willChange: 'transform',
            }}
          >
            <div
              ref={clipboardHandRef}
              data-testid="otter-rig-clipboard-hand"
              className="pointer-events-none absolute inset-0 z-[1]"
              style={{
                transformOrigin: OTTER_RIG_PIVOTS.clipboardHand,
                willChange: 'transform',
              }}
            >
              <img
                src={withRigVersion(OTTER_RIG_CLIPBOARD_HAND_SRC)}
                alt=""
                aria-hidden="true"
                draggable={false}
                className="pointer-events-none h-full w-full select-none object-contain object-bottom opacity-0"
              />
              <svg
                data-testid="otter-rig-clipboard-sheen"
                viewBox="0 0 318 420"
                preserveAspectRatio="xMidYMax meet"
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 h-full w-full select-none"
              >
                <defs>
                  <clipPath id={clipboardClipId}>
                    <rect
                      x="159"
                      y="285"
                      width="56"
                      height="72"
                      rx="5"
                      transform="rotate(6.2 187 321)"
                    />
                  </clipPath>
                  <linearGradient id={sheenGradId} x1="0%" y1="0%" x2="100%" y2="25%">
                    <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0" />
                    <stop offset="50%" stopColor="#E0F2FE" stopOpacity="0.85" />
                    <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
                  </linearGradient>
                </defs>
                <g clipPath={`url(#${clipboardClipId})`}>
                  <rect
                    ref={sheenRectRef}
                    x="128"
                    y="270"
                    width="24"
                    height="105"
                    fill={`url(#${sheenGradId})`}
                    transform="rotate(-18 187 321)"
                    style={{ opacity: 0 }}
                  />
                </g>
              </svg>
            </div>
            <img
              src={withRigVersion(OTTER_RIG_ARM_LEFT_SLEEVE_SRC)}
              alt=""
              aria-hidden="true"
              draggable={false}
              className="pointer-events-none absolute inset-0 z-[2] h-full w-full select-none object-contain object-bottom opacity-0"
            />
          </div>

          {/* 3d (Top Child z-[5]): Live2D 2.5D Multi-Depth Volumetric Head */}
          <div
            ref={headRef}
            data-testid="otter-rig-head"
            className="pointer-events-none absolute inset-0 z-[5]"
            style={{
              transformOrigin: OTTER_RIG_PIVOTS.head,
              willChange: 'transform',
            }}
          >
            {/* Depth 0 (Far): Counter-Shifted Perspective Articulated Otter Ears */}
            <img
              ref={earLeftRef}
              data-testid="otter-rig-ear-left"
              src={withRigVersion(OTTER_RIG_EAR_LEFT_SRC)}
              alt=""
              aria-hidden="true"
              draggable={false}
              className="pointer-events-none absolute inset-0 z-[0] h-full w-full select-none object-contain object-bottom"
              style={{
                transformOrigin: OTTER_RIG_PIVOTS.earLeft,
                willChange: 'transform',
              }}
            />
            <img
              ref={earRightRef}
              data-testid="otter-rig-ear-right"
              src={withRigVersion(OTTER_RIG_EAR_RIGHT_SRC)}
              alt=""
              aria-hidden="true"
              draggable={false}
              className="pointer-events-none absolute inset-0 z-[0] h-full w-full select-none object-contain object-bottom"
              style={{
                transformOrigin: OTTER_RIG_PIVOTS.earRight,
                willChange: 'transform',
              }}
            />

            {/* Depth 1 (Behind-the-Eyelids Eyeballs): Spherical Sclera + Moving Pure Irises Behind Eyelid Mask */}
            <div
              ref={eyesDepthRef}
              className="pointer-events-none absolute inset-0 z-[1]"
              style={{
                transformOrigin: OTTER_RIG_PIVOTS.eyesGroup,
                willChange: 'transform',
              }}
            >
              <svg
                data-testid="otter-rig-eyes"
                viewBox="0 0 318 420"
                preserveAspectRatio="xMidYMax meet"
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 z-[1] h-full w-full select-none"
              >
                <defs>
                  <clipPath id={eyeClipId}>
                    <ellipse
                      cx={OTTER_EYE_CLIP_LEFT.cx}
                      cy={OTTER_EYE_CLIP_LEFT.cy}
                      rx={OTTER_EYE_CLIP_LEFT.rx + 2}
                      ry={OTTER_EYE_CLIP_LEFT.ry + 2}
                    />
                    <ellipse
                      cx={OTTER_EYE_CLIP_RIGHT.cx}
                      cy={OTTER_EYE_CLIP_RIGHT.cy}
                      rx={OTTER_EYE_CLIP_RIGHT.rx + 2}
                      ry={OTTER_EYE_CLIP_RIGHT.ry + 2}
                    />
                  </clipPath>
                  <linearGradient id={eyeLidGradId} x1="0%" y1="0%" x2="0%" y2="100%">
                    <stop offset="0%" stopColor="#2D1B10" stopOpacity="0.24" />
                    <stop offset="34%" stopColor="#2D1B10" stopOpacity="0.06" />
                    <stop offset="100%" stopColor="#2D1B10" stopOpacity="0" />
                  </linearGradient>
                </defs>

                <g clipPath={`url(#${eyeClipId})`}>
                  <ellipse
                    cx={OTTER_EYE_CLIP_LEFT.cx}
                    cy={OTTER_EYE_CLIP_LEFT.cy}
                    rx={OTTER_EYE_CLIP_LEFT.rx + 2}
                    ry={OTTER_EYE_CLIP_LEFT.ry + 2}
                    fill="#F5F2EE"
                  />
                  <ellipse
                    cx={OTTER_EYE_CLIP_RIGHT.cx}
                    cy={OTTER_EYE_CLIP_RIGHT.cy}
                    rx={OTTER_EYE_CLIP_RIGHT.rx + 2}
                    ry={OTTER_EYE_CLIP_RIGHT.ry + 2}
                    fill="#F5F2EE"
                  />
                  <g ref={pupilsRef}>
                    <image
                      href={withRigVersion(OTTER_RIG_EYE_PUPILS_SRC)}
                      x="0"
                      y="0"
                      width="318"
                      height="420"
                      preserveAspectRatio="none"
                    />
                  </g>
                  <g ref={catchlightRef} style={{ opacity: 0.2 }}>
                    <circle cx="145.4" cy="65.2" r="1.3" fill="#FFFFFF" />
                    <circle cx="196.2" cy="65.2" r="1.3" fill="#FFFFFF" />
                  </g>
                  <rect x="128" y="54" width="32" height="24" fill={`url(#${eyeLidGradId})`} />
                  <rect x="182" y="54" width="32" height="24" fill={`url(#${eyeLidGradId})`} />
                </g>

                <g ref={lowerLidSmileRef} fill="none" strokeLinecap="round" style={{ opacity: 0.16 }}>
                  <path d="M 131 76 Q 144 73 156 76" stroke="#E5C9A8" strokeWidth="1.2" />
                  <path d="M 185 76 Q 198 73 210 76" stroke="#E5C9A8" strokeWidth="1.2" />
                </g>

                <g ref={browGroupRef} fill="none" strokeLinecap="round">
                  <path d="M 131 51 Q 144 47 156 51" stroke="#5E3D28" strokeOpacity="0.20" strokeWidth="1.2" />
                  <path d="M 185 51 Q 198 47 210 51" stroke="#5E3D28" strokeOpacity="0.20" strokeWidth="1.2" />
                </g>
              </svg>
            </div>

            {/* Depth 2 (Skull Frame Over Eyeballs): Real 3D Eyelashes Framing Pixel-Exact Eye Apertures */}
            <img
              src={withRigVersion(OTTER_RIG_HEAD_EYES_OPEN_SRC)}
              alt=""
              aria-hidden="true"
              draggable={false}
              className="pointer-events-none relative z-[2] h-full w-full select-none object-contain object-bottom"
            />

            {/* Depth 2b (Physical Sliding Upper Eyelid Curtains Over Skull) */}
            <svg
              viewBox="0 0 318 420"
              preserveAspectRatio="xMidYMax meet"
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 z-[2] h-full w-full select-none"
            >
              <defs>
                <clipPath id={blinkCurtainId}>
                  <rect ref={blinkCurtainRectRef} x="116" y="46" width="110" height="0" />
                </clipPath>
                <clipPath id={winkCurtainId}>
                  <rect ref={winkCurtainRectRef} x="174" y="48" width="52" height="0" />
                </clipPath>
              </defs>
              <g clipPath={`url(#${blinkCurtainId})`}>
                <image
                  ref={blinkImgRef}
                  data-testid="otter-rig-blink-layer"
                  href={withRigVersion(OTTER_RIG_HEAD_BLINK_SRC)}
                  x="0"
                  y="0"
                  width="318"
                  height="420"
                  preserveAspectRatio="none"
                  style={{ opacity: 0 }}
                />
              </g>
              <g clipPath={`url(#${winkCurtainId})`}>
                <image
                  ref={winkImgRef}
                  data-testid="otter-rig-wink-right"
                  href={withRigVersion(OTTER_RIG_WINK_RIGHT_SRC)}
                  x="0"
                  y="0"
                  width="318"
                  height="420"
                  preserveAspectRatio="none"
                  style={{ opacity: 0 }}
                />
              </g>
            </svg>

            {/* Depth 3 (Near Foreground): 2.5D Volumetric Muzzle + 16-Viseme Mouth + Jaw + Tapered Whiskers */}
            <div
              ref={muzzleGroupRef}
              data-testid="otter-rig-muzzle"
              className="pointer-events-none absolute inset-0 z-[3]"
              style={{
                transformOrigin: OTTER_RIG_PIVOTS.muzzle,
                willChange: 'transform',
              }}
            >
              {/* Protruding 3D Wet Nose & Upper Cheek Pads */}
              <img
                src={withRigVersion(OTTER_RIG_MUZZLE_SRC)}
                alt=""
                aria-hidden="true"
                draggable={false}
                className="pointer-events-none relative z-[1] h-full w-full select-none object-contain object-bottom"
              />

              {/* Dual-Buffer Sub-Frame Crossfaded Real-3D 16-Viseme Mouth */}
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
                        ref={mouthImageBRef}
                        href={withRigVersion(OTTER_RIG_TALK_SHEET_SRC)}
                        x={OTTER_RIG_VISEME_BOX.x - initialVisemeIdx * OTTER_RIG_VISEME_BOX.width}
                        y={OTTER_RIG_VISEME_BOX.y}
                        width={OTTER_RIG_VISEME_BOX.width * OTTER_RIG_VISEME_COUNT}
                        height={OTTER_RIG_VISEME_BOX.height}
                        preserveAspectRatio="none"
                        style={{ opacity: 0 }}
                      />
                      <image
                        ref={mouthImageARef}
                        href={withRigVersion(OTTER_RIG_TALK_SHEET_SRC)}
                        x={OTTER_RIG_VISEME_BOX.x - initialVisemeIdx * OTTER_RIG_VISEME_BOX.width}
                        y={OTTER_RIG_VISEME_BOX.y}
                        width={OTTER_RIG_VISEME_BOX.width * OTTER_RIG_VISEME_COUNT}
                        height={OTTER_RIG_VISEME_BOX.height}
                        preserveAspectRatio="none"
                        style={{ opacity: 1 }}
                      />
                    </g>
                  </g>
                </svg>
              )}

              {/* Articulated Lower Chin Texture */}
              <img
                ref={jawRef}
                data-testid="otter-rig-jaw"
                src={withRigVersion(OTTER_RIG_JAW_SRC)}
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

              {/* Tapered Cream-to-Transparent Delicate Whiskers */}
              <svg
                data-testid="otter-rig-whiskers"
                viewBox="0 0 318 420"
                preserveAspectRatio="xMidYMax meet"
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 z-[4] h-full w-full select-none overflow-visible"
              >
                <defs>
                  <linearGradient id={whiskerGradLeftId} x1="100%" y1="0%" x2="0%" y2="25%">
                    <stop offset="0%" stopColor="#FAF6EE" stopOpacity="0.90" />
                    <stop offset="55%" stopColor="#F8F2E6" stopOpacity="0.62" />
                    <stop offset="100%" stopColor="#F4ECDE" stopOpacity="0.06" />
                  </linearGradient>
                  <linearGradient id={whiskerGradRightId} x1="0%" y1="0%" x2="100%" y2="25%">
                    <stop offset="0%" stopColor="#FAF6EE" stopOpacity="0.90" />
                    <stop offset="55%" stopColor="#F8F2E6" stopOpacity="0.62" />
                    <stop offset="100%" stopColor="#F4ECDE" stopOpacity="0.06" />
                  </linearGradient>
                </defs>
                <g ref={whiskersLeftRef} fill="none" strokeLinecap="round">
                  <path
                    d="M 131 129 Q 103 122 68 126"
                    stroke={`url(#${whiskerGradLeftId})`}
                    strokeWidth="1.05"
                  />
                  <path
                    d="M 129 132 Q 96 131 59 139"
                    stroke={`url(#${whiskerGradLeftId})`}
                    strokeWidth="1.15"
                  />
                  <path
                    d="M 127 135 Q 96 141 62 152"
                    stroke={`url(#${whiskerGradLeftId})`}
                    strokeWidth="1.05"
                  />
                  <path
                    d="M 131 138 Q 102 147 73 161"
                    stroke={`url(#${whiskerGradLeftId})`}
                    strokeWidth="0.92"
                  />
                  <path
                    d="M 134 140 Q 109 152 86 167"
                    stroke={`url(#${whiskerGradLeftId})`}
                    strokeWidth="0.82"
                  />
                </g>
                <g ref={whiskersRightRef} fill="none" strokeLinecap="round">
                  <path
                    d="M 177 131 Q 206 124 242 128"
                    stroke={`url(#${whiskerGradRightId})`}
                    strokeWidth="1.05"
                  />
                  <path
                    d="M 180 134 Q 213 134 250 143"
                    stroke={`url(#${whiskerGradRightId})`}
                    strokeWidth="1.15"
                  />
                  <path
                    d="M 182 137 Q 214 143 248 156"
                    stroke={`url(#${whiskerGradRightId})`}
                    strokeWidth="1.05"
                  />
                  <path
                    d="M 179 140 Q 208 149 239 163"
                    stroke={`url(#${whiskerGradRightId})`}
                    strokeWidth="0.92"
                  />
                  <path
                    d="M 175 142 Q 202 154 226 169"
                    stroke={`url(#${whiskerGradRightId})`}
                    strokeWidth="0.82"
                  />
                </g>
              </svg>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});

export default DoctorOtterLiveRig;
