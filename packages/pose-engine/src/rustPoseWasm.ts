/**
 * Zero-Copy Rust WebAssembly 3D Pose Biomechanics & 21-pt Hand Engine Bridge (`drtech-pose-wasm` v2.0)
 *
 * Accelerates 33-pt Pose & 21-pt Hand One-Euro Filter banks, 0-180 deg 3D arm/elbow biomechanics,
 * clinical compensation checks (trunk lean, shoulder hike, abduction plane), 21-pt hand pinch/open
 * tracking, and multi-person subject locking with zero JavaScript GC pauses.
 */

import type { BodySide, PoseLandmark } from './types';

interface DrTechPoseWasmExports {
  memory: WebAssembly.Memory;
  pose_engine_version(): number;
  alloc_f32(len: number): number;
  free_f32(ptr: number, len: number): void;
  pose_filter_create(
    landmarkCount: number,
    minCutoff: number,
    beta: number,
    dCutoff: number,
  ): number;
  pose_filter_reset(handle: number): void;
  pose_filter_step_wasm(
    handle: number,
    inPtr: number,
    outPtr: number,
    landmarkCount: number,
    tsMs: number,
  ): void;
  pose_filter_free(handle: number): void;
  analyze_arm_biomechanics_3d_wasm(
    posePtr: number,
    poseF32Len: number,
    sideCode: number,
    expectedAbduction: number,
    outPtr: number,
  ): void;
  analyze_hand_21_wasm(handPtr: number, outPtr: number): void;
  select_locked_subject_wasm(
    posesPtr: number,
    personCount: number,
    lockCx: number,
    lockCy: number,
    lockScale: number,
  ): number;
  pose_kalman_create?(landmarkCount: number, processNoise: number, measNoise: number): number;
  pose_kalman_reset?(handle: number): void;
  pose_kalman_step_wasm?(
    handle: number,
    inPtr: number,
    outPtr: number,
    landmarkCount: number,
    tsMs: number,
    leadMs: number,
  ): void;
  pose_kalman_free?(handle: number): void;
  stabilize_arm_identity_wasm?(
    currentPtr: number,
    prevPtr: number,
    outPtr: number,
    landmarkCount: number,
  ): number;
  solve_elderly_exercise_15_wasm?(
    posePtr: number,
    poseF32Len: number,
    handPtr: number,
    handF32Len: number,
    exerciseId: number,
    sideCode: number,
    outPtr: number,
  ): void;
  analyze_tremor_fft_wasm?(
    samplesPtr: number,
    sampleCount: number,
    minRmsThreshold: number,
    outPtr: number,
  ): void;
  analyze_motion_smoothness_wasm?(
    samplesPtr: number,
    sampleCount: number,
    outPtr: number,
  ): void;
  analyze_fatigue_asymmetry_wasm?(
    repsPtr: number,
    repCount: number,
    leftAvgRom: number,
    rightAvgRom: number,
    outPtr: number,
  ): void;
  fall_guard_create?(): number;
  fall_guard_reset?(handle: number): void;
  fall_guard_step_wasm?(
    handle: number,
    posePtr: number,
    poseF32Len: number,
    tsMs: number,
    outPtr: number,
  ): void;
  fall_guard_free?(handle: number): void;
}

export interface RustArmBiomechanicsReport {
  armElevationDeg: number;
  leftArmDeg: number;
  rightArmDeg: number;
  leftElbowDeg: number;
  rightElbowDeg: number;
  trunkTiltDeg: number;
  shoulderHikeNorm: number;
  trunkLeanAlert: boolean;
  shoulderHikeAlert: boolean;
  abductionPlaneAlert: boolean;
}

export interface RustHand21Report {
  fingerOpenRatio01: number;
  thumbIndexPinchNorm: number;
  thumbAnyPinchNorm: number;
  wristExtensionDeg: number;
  isPinching: boolean;
  isHandOpen: boolean;
}

export interface RustArmIdentityStabilizeResult {
  landmarks: PoseLandmark[];
  swappedElbows: boolean;
  swappedWrists: boolean;
}

export interface RustElderlyExercise15Report {
  exerciseId: number;
  measuredDeg: number;
  targetRomDeg: number;
  completionPct: number;
  trunkTiltDeg: number;
  isArm180: boolean;
  formValid: boolean;
}

/** Exact mapping from canonical Dr.Tech.Care 15 Master Exercise codes to Rust Pose v3.0 IDs (0..14). */
export const ELDERLY_EXERCISE_15_IDS: Readonly<Record<string, number>> = {
  ELDERLY_SH_FLEX: 0,
  ELDERLY_SH_ABD: 1,
  ELDERLY_CROSS_BODY: 2,
  ELDERLY_SH_ROT: 3,
  ELDERLY_SCAP_PROTRACT: 4,
  ELDERLY_ELB_FLEX_EXT: 5,
  ELDERLY_HAND_TO_HEAD: 6,
  ELDERLY_FOREARM_TURN: 7,
  ELDERLY_WRIST_FINGER: 8,
  ELDERLY_THUMB_PINCH: 9,
  ELDERLY_CLASPED_ARM_RAISE: 10,
  ELDERLY_CLASPED_FORWARD_PUSH: 11,
  MOPH_NECK_TILT: 12,
  MOPH_NECK_TURN: 13,
  MOPH_SHOULDER_SHRUG_ROLL: 14,
};

const MAX_POSE_LANDMARKS = 64;

interface PoseWasmRuntime {
  exports: DrTechPoseWasmExports;
  version: number;
  inPtr: number;
  prevPtr: number;
  outLmPtr: number;
  handPtr: number;
  metricsPtr: number;
}

let poseRuntime: PoseWasmRuntime | null = null;
let poseInitPromise: Promise<boolean> | null = null;

function bindPoseInstance(instance: WebAssembly.Instance): boolean {
  const exports = instance.exports as unknown as DrTechPoseWasmExports;
  if (!exports || !exports.memory || typeof exports.pose_engine_version !== 'function') {
    return false;
  }
  poseRuntime = {
    exports,
    version: exports.pose_engine_version(),
    inPtr: exports.alloc_f32(MAX_POSE_LANDMARKS * 4),
    prevPtr: exports.alloc_f32(MAX_POSE_LANDMARKS * 4),
    outLmPtr: exports.alloc_f32(MAX_POSE_LANDMARKS * 4),
    handPtr: exports.alloc_f32(21 * 3),
    metricsPtr: exports.alloc_f32(16),
  };
  return true;
}

export async function initRustPoseWasm(
  wasmUrl = '/wasm/drtech_pose_wasm.wasm',
): Promise<boolean> {
  if (poseRuntime) return true;
  if (typeof WebAssembly === 'undefined' || typeof fetch !== 'function') return false;
  if (!poseInitPromise) {
    poseInitPromise = (async () => {
      try {
        const resp = await fetch(wasmUrl);
        if (!resp.ok) return false;
        const ab = await resp.arrayBuffer();
        const { instance } = await WebAssembly.instantiate(ab, {});
        return bindPoseInstance(instance);
      } catch {
        return false;
      }
    })();
  }
  return poseInitPromise;
}

export async function initRustPoseWasmFromBytes(
  bytes: ArrayBuffer | Uint8Array,
): Promise<boolean> {
  if (poseRuntime) return true;
  if (typeof WebAssembly === 'undefined') return false;
  try {
    const ab: ArrayBuffer = bytes instanceof ArrayBuffer ? bytes : bytes.slice().buffer;
    const { instance } = await WebAssembly.instantiate(ab, {});
    return bindPoseInstance(instance);
  } catch {
    return false;
  }
}

export function isRustPoseWasmReady(): boolean {
  return poseRuntime !== null;
}

export function getRustPoseWasmVersion(): number {
  return poseRuntime?.version ?? 0;
}

/**
 * Stateful Rust WASM One-Euro Landmark Filter Bank wrapper (used transparently by ClinicalOneEuroLandmarkFilter).
 */
export class RustPoseOneEuroFilterHandle {
  private handle = 0;

  constructor(
    private readonly landmarkCount: number,
    private readonly minCutoff: number,
    private readonly beta: number,
    private readonly dCutoff: number,
  ) {}

  private ensureHandle(): PoseWasmRuntime | null {
    const rt = poseRuntime;
    if (!rt) return null;
    if (this.handle === 0) {
      this.handle = rt.exports.pose_filter_create(
        this.landmarkCount,
        this.minCutoff,
        this.beta,
        this.dCutoff,
      );
    }
    return rt;
  }

  reset(): void {
    if (poseRuntime && this.handle !== 0) {
      poseRuntime.exports.pose_filter_reset(this.handle);
    }
  }

  dispose(): void {
    if (poseRuntime && this.handle !== 0) {
      poseRuntime.exports.pose_filter_free(this.handle);
      this.handle = 0;
    }
  }

  filter(landmarks: readonly PoseLandmark[], timestampMs: number): PoseLandmark[] | null {
    const rt = this.ensureHandle();
    const count = Math.min(landmarks.length, MAX_POSE_LANDMARKS);
    if (!rt || this.handle === 0 || count === 0) return null;

    const inView = new Float32Array(rt.exports.memory.buffer, rt.inPtr, count * 4);
    for (let i = 0; i < count; i += 1) {
      const lm = landmarks[i];
      const b = i * 4;
      inView[b] = lm.x;
      inView[b + 1] = lm.y;
      inView[b + 2] = lm.z ?? 0;
      inView[b + 3] = lm.visibility ?? 1;
    }

    rt.exports.pose_filter_step_wasm(this.handle, rt.inPtr, rt.outLmPtr, count, timestampMs);

    const outView = new Float32Array(rt.exports.memory.buffer, rt.outLmPtr, count * 4);
    const result = new Array<PoseLandmark>(count);
    for (let i = 0; i < count; i += 1) {
      const b = i * 4;
      result[i] = {
        x: outView[b],
        y: outView[b + 1],
        z: outView[b + 2],
        visibility: outView[b + 3],
      };
    }
    return result;
  }
}

export function wasmAnalyzeArmBiomechanics3D(
  landmarks: readonly PoseLandmark[],
  side: BodySide,
  expectedAbduction = false,
): RustArmBiomechanicsReport | null {
  const rt = poseRuntime;
  const count = Math.min(landmarks.length, MAX_POSE_LANDMARKS);
  if (!rt || count < 25) return null;

  const inView = new Float32Array(rt.exports.memory.buffer, rt.inPtr, count * 4);
  for (let i = 0; i < count; i += 1) {
    const lm = landmarks[i];
    const b = i * 4;
    inView[b] = lm.x;
    inView[b + 1] = lm.y;
    inView[b + 2] = lm.z ?? 0;
    inView[b + 3] = lm.visibility ?? 1;
  }

  const sideCode = side === 'left' ? 0 : side === 'right' ? 1 : 2;
  rt.exports.analyze_arm_biomechanics_3d_wasm(
    rt.inPtr,
    count * 4,
    sideCode,
    expectedAbduction ? 1 : 0,
    rt.metricsPtr,
  );
  const out = new Float32Array(rt.exports.memory.buffer, rt.metricsPtr, 10);
  return {
    armElevationDeg: Number(out[0].toFixed(1)),
    leftArmDeg: Number(out[1].toFixed(1)),
    rightArmDeg: Number(out[2].toFixed(1)),
    leftElbowDeg: Number(out[3].toFixed(1)),
    rightElbowDeg: Number(out[4].toFixed(1)),
    trunkTiltDeg: Number(out[5].toFixed(1)),
    shoulderHikeNorm: Number(out[6].toFixed(3)),
    trunkLeanAlert: out[7] >= 0.5,
    shoulderHikeAlert: out[8] >= 0.5,
    abductionPlaneAlert: out[9] >= 0.5,
  };
}

export function wasmAnalyzeHand21(
  handLandmarks: readonly { x: number; y: number; z?: number }[],
): RustHand21Report | null {
  const rt = poseRuntime;
  if (!rt || handLandmarks.length < 21) return null;

  const hView = new Float32Array(rt.exports.memory.buffer, rt.handPtr, 21 * 3);
  for (let i = 0; i < 21; i += 1) {
    const lm = handLandmarks[i];
    const b = i * 3;
    hView[b] = lm.x;
    hView[b + 1] = lm.y;
    hView[b + 2] = lm.z ?? 0;
  }

  rt.exports.analyze_hand_21_wasm(rt.handPtr, rt.metricsPtr);
  const out = new Float32Array(rt.exports.memory.buffer, rt.metricsPtr, 6);
  return {
    fingerOpenRatio01: Number(out[0].toFixed(3)),
    thumbIndexPinchNorm: Number(out[1].toFixed(3)),
    thumbAnyPinchNorm: Number(out[2].toFixed(3)),
    wristExtensionDeg: Number(out[3].toFixed(1)),
    isPinching: out[4] >= 0.5,
    isHandOpen: out[5] >= 0.5,
  };
}

export function wasmSelectLockedSubject(
  poses: readonly (readonly PoseLandmark[])[],
  lockAnchor?: { cx: number; cy: number; scale: number } | null,
): number | null {
  const rt = poseRuntime;
  if (!rt || poses.length === 0) return null;

  const stride = 33 * 4;
  const total = poses.length * stride;
  const ptr = rt.exports.alloc_f32(total);
  try {
    const view = new Float32Array(rt.exports.memory.buffer, ptr, total);
    for (let p = 0; p < poses.length; p += 1) {
      const lms = poses[p];
      const baseP = p * stride;
      const n = Math.min(33, lms.length);
      for (let i = 0; i < n; i += 1) {
        const lm = lms[i];
        const b = baseP + i * 4;
        view[b] = lm.x;
        view[b + 1] = lm.y;
        view[b + 2] = lm.z ?? 0;
        view[b + 3] = lm.visibility ?? 1;
      }
    }
    return rt.exports.select_locked_subject_wasm(
      ptr,
      poses.length,
      lockAnchor?.cx ?? 0.5,
      lockAnchor?.cy ?? 0.45,
      lockAnchor?.scale ?? 0,
    );
  } finally {
    rt.exports.free_f32(ptr, total);
  }
}

/**
 * (v3.0 SIMD128 Rust WASM) Stateful Predictive 3D Constant-Velocity Kalman Extrapolator.
 * Filters 33-pt pose jitter while predicting ahead by `leadMs` (default 25ms) to eliminate camera latency.
 */
export class RustPoseKalmanPredictor {
  private handle = 0;

  constructor(
    private readonly landmarkCount = 33,
    private readonly processNoise = 18.0,
    private readonly measNoise = 0.002,
  ) {}

  private ensureHandle(): PoseWasmRuntime | null {
    const rt = poseRuntime;
    if (!rt || typeof rt.exports.pose_kalman_create !== 'function') return null;
    if (this.handle === 0) {
      this.handle = rt.exports.pose_kalman_create(
        this.landmarkCount,
        this.processNoise,
        this.measNoise,
      );
    }
    return rt;
  }

  reset(): void {
    if (poseRuntime && this.handle !== 0 && typeof poseRuntime.exports.pose_kalman_reset === 'function') {
      poseRuntime.exports.pose_kalman_reset(this.handle);
    }
  }

  dispose(): void {
    if (poseRuntime && this.handle !== 0 && typeof poseRuntime.exports.pose_kalman_free === 'function') {
      poseRuntime.exports.pose_kalman_free(this.handle);
      this.handle = 0;
    }
  }

  predict(
    landmarks: readonly PoseLandmark[],
    timestampMs: number,
    leadMs = 25,
  ): PoseLandmark[] | null {
    const rt = this.ensureHandle();
    const fn = rt?.exports.pose_kalman_step_wasm;
    const count = Math.min(landmarks.length, MAX_POSE_LANDMARKS);
    if (!rt || typeof fn !== 'function' || this.handle === 0 || count === 0) return null;

    const inView = new Float32Array(rt.exports.memory.buffer, rt.inPtr, count * 4);
    for (let i = 0; i < count; i += 1) {
      const lm = landmarks[i];
      const b = i * 4;
      inView[b] = lm.x;
      inView[b + 1] = lm.y;
      inView[b + 2] = lm.z ?? 0;
      inView[b + 3] = lm.visibility ?? 1;
    }

    fn(this.handle, rt.inPtr, rt.outLmPtr, count, timestampMs, leadMs);

    const outView = new Float32Array(rt.exports.memory.buffer, rt.outLmPtr, count * 4);
    const result = new Array<PoseLandmark>(count);
    for (let i = 0; i < count; i += 1) {
      const b = i * 4;
      result[i] = {
        x: outView[b],
        y: outView[b + 1],
        z: outView[b + 2],
        visibility: outView[b + 3],
      };
    }
    return result;
  }
}

/**
 * (v3.0 SIMD128 Rust WASM) Arm-Identity Anti-Swap Stabilizer.
 * Detects and fixes MediaPipe left/right elbow & wrist flips during cross-body reaches.
 */
export function wasmStabilizeArmIdentity(
  current: readonly PoseLandmark[],
  previous: readonly PoseLandmark[] | null,
): RustArmIdentityStabilizeResult | null {
  const rt = poseRuntime;
  const fn = rt?.exports.stabilize_arm_identity_wasm;
  if (!rt || typeof fn !== 'function' || !previous) return null;
  const count = Math.min(current.length, previous.length, MAX_POSE_LANDMARKS);
  if (count < 17) return null;

  const curView = new Float32Array(rt.exports.memory.buffer, rt.inPtr, count * 4);
  const prevView = new Float32Array(rt.exports.memory.buffer, rt.prevPtr, count * 4);
  for (let i = 0; i < count; i += 1) {
    const b = i * 4;
    const c = current[i];
    const p = previous[i];
    curView[b] = c.x;
    curView[b + 1] = c.y;
    curView[b + 2] = c.z ?? 0;
    curView[b + 3] = c.visibility ?? 1;
    prevView[b] = p.x;
    prevView[b + 1] = p.y;
    prevView[b + 2] = p.z ?? 0;
    prevView[b + 3] = p.visibility ?? 1;
  }

  const flags = fn(rt.inPtr, rt.prevPtr, rt.outLmPtr, count);
  const outView = new Float32Array(rt.exports.memory.buffer, rt.outLmPtr, count * 4);
  const landmarks = new Array<PoseLandmark>(current.length);
  for (let i = 0; i < count; i += 1) {
    const b = i * 4;
    landmarks[i] = {
      ...current[i],
      x: outView[b],
      y: outView[b + 1],
      z: outView[b + 2],
      visibility: outView[b + 3],
    };
  }
  for (let i = count; i < current.length; i += 1) {
    landmarks[i] = { ...current[i] };
  }
  return {
    landmarks,
    swappedElbows: (flags & 1) !== 0,
    swappedWrists: (flags & 2) !== 0,
  };
}

/**
 * (v3.0 SIMD128 Rust WASM) Full 15-Exercise Elderly Biomechanics Solver.
 * Supports all 8 arm exercises targeting 180 deg + all 7 non-arm clinical exercises.
 */
export function wasmSolveElderlyExercise15(
  landmarks: readonly PoseLandmark[],
  exerciseIdOrCode: number | string,
  side: BodySide | 'both' = 'right',
  handLandmarks?: readonly { x: number; y: number; z?: number }[] | null,
): RustElderlyExercise15Report | null {
  const rt = poseRuntime;
  const fn = rt?.exports.solve_elderly_exercise_15_wasm;
  const count = Math.min(landmarks.length, MAX_POSE_LANDMARKS);
  if (!rt || typeof fn !== 'function' || count < 25) return null;

  let exerciseId = 0;
  if (typeof exerciseIdOrCode === 'number') {
    exerciseId = Math.max(0, Math.min(14, Math.floor(exerciseIdOrCode)));
  } else {
    const clean = exerciseIdOrCode
      .trim()
      .toUpperCase()
      .replace(/_(LEFT|RIGHT|BOTH|BILATERAL|L|R)$/i, '');
    exerciseId = ELDERLY_EXERCISE_15_IDS[clean] ?? 0;
  }

  const inView = new Float32Array(rt.exports.memory.buffer, rt.inPtr, count * 4);
  for (let i = 0; i < count; i += 1) {
    const lm = landmarks[i];
    const b = i * 4;
    inView[b] = lm.x;
    inView[b + 1] = lm.y;
    inView[b + 2] = lm.z ?? 0;
    inView[b + 3] = lm.visibility ?? 1;
  }

  let handPtr = 0;
  let handLen = 0;
  if (handLandmarks && handLandmarks.length >= 21) {
    const hView = new Float32Array(rt.exports.memory.buffer, rt.handPtr, 21 * 3);
    for (let i = 0; i < 21; i += 1) {
      const h = handLandmarks[i];
      hView[i * 3] = h.x;
      hView[i * 3 + 1] = h.y;
      hView[i * 3 + 2] = h.z ?? 0;
    }
    handPtr = rt.handPtr;
    handLen = 21 * 3;
  }

  const sideCode = side === 'left' ? 0 : side === 'right' ? 1 : 2;
  fn(rt.inPtr, count * 4, handPtr, handLen, exerciseId, sideCode, rt.metricsPtr);
  const out = new Float32Array(rt.exports.memory.buffer, rt.metricsPtr, 6);
  return {
    exerciseId,
    measuredDeg: Number(out[0].toFixed(1)),
    targetRomDeg: Number(out[1].toFixed(1)),
    completionPct: Number(out[2].toFixed(1)),
    trunkTiltDeg: Number(out[3].toFixed(1)),
    isArm180: out[4] >= 0.5,
    formValid: out[5] >= 0.5,
  };
}

// ============================================================================
// Modules 8-10 (v4.0 SIMD128 Rust WASM): Clinical Tremor FFT (4-12 Hz),
// Motion Smoothness (LDLJ 0-100) & Fatigue / Bilateral Asymmetry Analytics
// ============================================================================

export interface RustTremorReport {
  peakTremorHz: number;
  tremorRms: number;
  snrDb: number;
  severity01: number;
  tremorDetected: boolean;
}

export interface RustMotionSmoothnessReport {
  smoothnessScore0To100: number;
  logDimensionlessJerk: number;
  meanVelocityDegPerSec: number;
  peakVelocityDegPerSec: number;
  submovementPeaks: number;
}

export interface RustFatigueAsymmetryReport {
  asymmetryPct: number;
  fatigueDrift0To100: number;
  romDropDeg: number;
  restRecommended: boolean;
}

export interface RustCompletedRepSummary {
  maxRomDeg: number;
  durationSec: number;
  trunkTiltDeg: number;
  smoothness0To100: number;
}

/**
 * Module 8 (v4.0): 4-12 Hz Clinical Tremor Spectral DFT Detector.
 */
export function wasmAnalyzeTremorFft(
  samples: readonly { value: number; timestampMs: number }[],
  minRmsThreshold = 1.0,
): RustTremorReport | null {
  const rt = poseRuntime;
  const fn = rt?.exports.analyze_tremor_fft_wasm;
  const count = samples.length;
  if (!rt || typeof fn !== 'function' || count < 24) return null;

  const ptr = rt.exports.alloc_f32(count * 2);
  try {
    const view = new Float32Array(rt.exports.memory.buffer, ptr, count * 2);
    for (let i = 0; i < count; i += 1) {
      view[i * 2] = samples[i].value;
      view[i * 2 + 1] = samples[i].timestampMs;
    }
    fn(ptr, count, minRmsThreshold, rt.metricsPtr);
    const out = new Float32Array(rt.exports.memory.buffer, rt.metricsPtr, 5);
    return {
      peakTremorHz: Number(out[0].toFixed(2)),
      tremorRms: Number(out[1].toFixed(3)),
      snrDb: Number(out[2].toFixed(2)),
      severity01: Number(out[3].toFixed(3)),
      tremorDetected: out[4] >= 0.5,
    };
  } finally {
    rt.exports.free_f32(ptr, count * 2);
  }
}

/**
 * Module 9 (v4.0): Clinical Motion Smoothness Engine (Log-Dimensionless Jerk, 0-100).
 */
export function wasmAnalyzeMotionSmoothness(
  samples: readonly { angleDeg: number; timestampMs: number }[],
): RustMotionSmoothnessReport | null {
  const rt = poseRuntime;
  const fn = rt?.exports.analyze_motion_smoothness_wasm;
  const count = samples.length;
  if (!rt || typeof fn !== 'function' || count < 8) return null;

  const ptr = rt.exports.alloc_f32(count * 2);
  try {
    const view = new Float32Array(rt.exports.memory.buffer, ptr, count * 2);
    for (let i = 0; i < count; i += 1) {
      view[i * 2] = samples[i].angleDeg;
      view[i * 2 + 1] = samples[i].timestampMs;
    }
    fn(ptr, count, rt.metricsPtr);
    const out = new Float32Array(rt.exports.memory.buffer, rt.metricsPtr, 5);
    return {
      smoothnessScore0To100: Number(out[0].toFixed(1)),
      logDimensionlessJerk: Number(out[1].toFixed(2)),
      meanVelocityDegPerSec: Number(out[2].toFixed(1)),
      peakVelocityDegPerSec: Number(out[3].toFixed(1)),
      submovementPeaks: Math.round(out[4]),
    };
  } finally {
    rt.exports.free_f32(ptr, count * 2);
  }
}

/**
 * Module 10 (v4.0): Rep-to-Rep Muscular Fatigue Drift & Bilateral ROM Asymmetry Evaluator.
 */
export function wasmAnalyzeFatigueAsymmetry(
  reps: readonly RustCompletedRepSummary[],
  leftAvgRomDeg = 0,
  rightAvgRomDeg = 0,
): RustFatigueAsymmetryReport | null {
  const rt = poseRuntime;
  const fn = rt?.exports.analyze_fatigue_asymmetry_wasm;
  if (!rt || typeof fn !== 'function') return null;

  const count = reps.length;
  const ptr = count > 0 ? rt.exports.alloc_f32(count * 4) : 0;
  try {
    if (count > 0) {
      const view = new Float32Array(rt.exports.memory.buffer, ptr, count * 4);
      for (let i = 0; i < count; i += 1) {
        const b = i * 4;
        view[b] = reps[i].maxRomDeg;
        view[b + 1] = reps[i].durationSec;
        view[b + 2] = reps[i].trunkTiltDeg;
        view[b + 3] = reps[i].smoothness0To100;
      }
    }
    fn(ptr, count, leftAvgRomDeg, rightAvgRomDeg, rt.metricsPtr);
    const out = new Float32Array(rt.exports.memory.buffer, rt.metricsPtr, 4);
    return {
      asymmetryPct: Number(out[0].toFixed(1)),
      fatigueDrift0To100: Number(out[1].toFixed(1)),
      romDropDeg: Number(out[2].toFixed(1)),
      restRecommended: out[3] >= 0.5,
    };
  } finally {
    if (ptr !== 0) rt.exports.free_f32(ptr, count * 4);
  }
}

/**
 * Stateful real-time Clinical Motion Quality Tracker for Elderly Rehab Sessions.
 * Accumulates live joint trajectories to report Smoothness (0-100), 4-12 Hz Tremor, and Fatigue Drift.
 */
export class RustClinicalMotionTracker {
  private readonly trajectory: { angleDeg: number; timestampMs: number }[] = [];
  private readonly completedReps: RustCompletedRepSummary[] = [];

  constructor(private readonly maxTrajectorySamples = 180) {}

  reset(): void {
    this.trajectory.length = 0;
    this.completedReps.length = 0;
  }

  pushAngleSample(angleDeg: number, timestampMs: number): void {
    if (!Number.isFinite(angleDeg) || !Number.isFinite(timestampMs)) return;
    this.trajectory.push({ angleDeg, timestampMs });
    if (this.trajectory.length > this.maxTrajectorySamples) {
      this.trajectory.shift();
    }
  }

  recordCompletedRep(rep: Omit<RustCompletedRepSummary, 'smoothness0To100'> & { smoothness0To100?: number }): void {
    const smooth = rep.smoothness0To100 ?? this.evaluateSmoothness()?.smoothnessScore0To100 ?? 80;
    this.completedReps.push({
      maxRomDeg: rep.maxRomDeg,
      durationSec: rep.durationSec,
      trunkTiltDeg: rep.trunkTiltDeg,
      smoothness0To100: smooth,
    });
  }

  evaluateTremor(minRmsThreshold = 1.0): RustTremorReport | null {
    return wasmAnalyzeTremorFft(
      this.trajectory.map((s) => ({ value: s.angleDeg, timestampMs: s.timestampMs })),
      minRmsThreshold,
    );
  }

  evaluateSmoothness(): RustMotionSmoothnessReport | null {
    return wasmAnalyzeMotionSmoothness(this.trajectory);
  }

  evaluateFatigue(leftAvgRomDeg = 0, rightAvgRomDeg = 0): RustFatigueAsymmetryReport | null {
    return wasmAnalyzeFatigueAsymmetry(this.completedReps, leftAvgRomDeg, rightAvgRomDeg);
  }
}

// ============================================================================
// Module 11 (v5.0 SIMD128 Rust WASM): Elderly Rapid Vertical-Drop / Fall Safety Guard
// ============================================================================

export interface RustFallSafetyReport {
  torsoDropVelSpansPerSec: number;
  headDropVelSpansPerSec: number;
  totalDropSpans: number;
  fallRisk01: number;
  rapidVerticalDropDetected: boolean;
}

/**
 * Stateful 60FPS Elderly Clinical Safety Guard detecting sudden chair slips,
 * rapid vertical torso/head collapse, or severe postural slump in < 0.05ms.
 */
export class RustFallSafetyGuard {
  private handle = 0;

  private ensureHandle(): PoseWasmRuntime | null {
    const rt = poseRuntime;
    if (!rt || typeof rt.exports.fall_guard_create !== 'function') return null;
    if (this.handle === 0) {
      this.handle = rt.exports.fall_guard_create();
    }
    return rt;
  }

  reset(): void {
    if (poseRuntime && this.handle !== 0 && typeof poseRuntime.exports.fall_guard_reset === 'function') {
      poseRuntime.exports.fall_guard_reset(this.handle);
    }
  }

  dispose(): void {
    if (poseRuntime && this.handle !== 0 && typeof poseRuntime.exports.fall_guard_free === 'function') {
      poseRuntime.exports.fall_guard_free(this.handle);
      this.handle = 0;
    }
  }

  step(landmarks: readonly PoseLandmark[], timestampMs: number): RustFallSafetyReport | null {
    const rt = this.ensureHandle();
    const fn = rt?.exports.fall_guard_step_wasm;
    const count = Math.min(landmarks.length, MAX_POSE_LANDMARKS);
    if (!rt || typeof fn !== 'function' || this.handle === 0 || count < 25) return null;

    const inView = new Float32Array(rt.exports.memory.buffer, rt.inPtr, count * 4);
    for (let i = 0; i < count; i += 1) {
      const lm = landmarks[i];
      const b = i * 4;
      inView[b] = lm.x;
      inView[b + 1] = lm.y;
      inView[b + 2] = lm.z ?? 0;
      inView[b + 3] = lm.visibility ?? 1;
    }

    fn(this.handle, rt.inPtr, count * 4, timestampMs, rt.metricsPtr);
    const out = new Float32Array(rt.exports.memory.buffer, rt.metricsPtr, 5);
    return {
      torsoDropVelSpansPerSec: Number(out[0].toFixed(2)),
      headDropVelSpansPerSec: Number(out[1].toFixed(2)),
      totalDropSpans: Number(out[2].toFixed(3)),
      fallRisk01: Number(out[3].toFixed(3)),
      rapidVerticalDropDetected: out[4] >= 0.5,
    };
  }
}

