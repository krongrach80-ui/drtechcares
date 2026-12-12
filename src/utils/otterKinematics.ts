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

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** C2-continuous quintic smootherstep (zero velocity & zero acceleration discontinuity at edges). */
export function smootherstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * t * (t * (t * 6 - 15) + 10);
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

