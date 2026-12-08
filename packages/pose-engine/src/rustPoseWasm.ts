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
  realtime_pose_create?(
    landmarkCount: number,
    minCutoff: number,
    beta: number,
    maxLeadDisp: number,
  ): number;
  realtime_pose_reset?(handle: number): void;
  realtime_pose_update_wasm?(
    handle: number,
    inPtr: number,
    outPtr: number,
    landmarkCount: number,
    tsMs: number,
    leadMs: number,
  ): void;
  realtime_pose_extrapolate_wasm?(
    handle: number,
    outPtr: number,
    landmarkCount: number,
    nowMs: number,
  ): number;
  realtime_pose_free?(handle: number): void;
  process_rehab_frame_unified_wasm?(
    trackerHandle: number,
    fallHandle: number,
    rawPosePtr: number,
    prevPosePtr: number,
    poseLandmarkCount: number,
    handPtr: number,
    handF32Len: number,
    exerciseId: number,
    sideCode: number,
    tsMs: number,
    leadMs: number,
    outFilteredPosePtr: number,
    outMetricsPtr: number,
  ): number;
  evaluate_minigame_hand_choice_wasm?(
    leftPtr: number,
    leftLen: number,
    rightPtr: number,
    rightLen: number,
    thresholdY: number,
    holdTargetSec: number,
    dtSec: number,
    statePtr: number,
    outPtr: number,
  ): void;
  project_landmarks_cover_2d_wasm?(
    landmarksPtr: number,
    count: number,
    videoW: number,
    videoH: number,
    canvasW: number,
    canvasH: number,
    mirrored: number,
    outPtr: number,
  ): number;
  alloc_u8?(len: number): number;
  free_u8?(ptr: number, len: number): void;
  rehab_enhance_face_rgba_wasm?(
    rgbaPtr: number,
    width: number,
    height: number,
    outStatsPtr: number,
  ): void;
  rehab_extract_torso_sig48_wasm?(
    rgbaPtr: number,
    width: number,
    height: number,
    rx: number,
    ry: number,
    rw: number,
    rh: number,
    outSig48Ptr: number,
  ): number;
  rehab_score_embedding_bank_wasm?(
    probePtr: number,
    refsPtr: number,
    refCount: number,
    dim: number,
    outMetricsPtr: number,
  ): void;
  rehab_owner_guard_create?(nowMs: number): number;
  rehab_owner_guard_reset?(handle: number, nowMs: number): void;
  rehab_owner_guard_update_torso_wasm?(
    handle: number,
    sig48Ptr: number,
    isTrustedOwner: number,
  ): number;
  rehab_owner_guard_step_wasm?(
    handle: number,
    inParamsPtr: number,
    nowMs: number,
    outVerdictPtr: number,
  ): void;
  rehab_owner_guard_free?(handle: number): void;
  solve_precision_arm_goniometer_wasm?(
    posePtr: number,
    poseF32Len: number,
    worldPtr: number,
    worldF32Len: number,
    videoAspect: number,
    planeMode: number,
    baselineUpperArmLen: number,
    outPtr: number,
  ): void;
  compute_single_rep_rom_wasm?(
    samplesPtr: number,
    sampleCount: number,
    fallbackRom: number,
  ): number;
  score_rep_angles_batch_wasm?(
    repsPtr: number,
    repCount: number,
    targetRomDeg: number,
    targetReps: number,
    outPtr: number,
  ): void;
  step_clinical_rom_smoother_wasm?(
    hasCurrent: number,
    currentRom: number,
    targetRom: number,
    dtMs: number,
  ): number;
  bytetrack_lock_create?(): number;
  bytetrack_lock_reset?(handle: number): void;
  bytetrack_lock_free?(handle: number): void;
  bytetrack_lock_step_wasm?(
    handle: number,
    posesPtr: number,
    personCount: number,
    sigs48Ptr: number,
    sigsCount: number,
    ownerFaceCx: number,
    ownerFaceCy: number,
    ownerFaceW: number,
    ownerFaceH: number,
    hasOwnerFace: number,
    tsMs: number,
    outPtr: number,
  ): void;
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
  worldPtr: number;
  outLmPtr: number;
  handPtr: number;
  handRightPtr: number;
  minigameStatePtr: number;
  cover2dOutPtr: number;
  metricsPtr: number;
  ownerGuardInPtr: number;
  ownerGuardOutPtr: number;
  torsoSigPtr: number;
  rgbaScratchPtr: number;
  rgbaScratchCap: number;
  embProbePtr: number;
  embProbeCap: number;
  embRefsPtr: number;
  embRefsCap: number;
  btPosesPtr: number;
  btSigsPtr: number;
  btOutPtr: number;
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
    worldPtr: exports.alloc_f32(MAX_POSE_LANDMARKS * 4),
    outLmPtr: exports.alloc_f32(MAX_POSE_LANDMARKS * 4),
    handPtr: exports.alloc_f32(21 * 3),
    handRightPtr: exports.alloc_f32(21 * 3),
    minigameStatePtr: exports.alloc_f32(2),
    cover2dOutPtr: exports.alloc_f32(MAX_POSE_LANDMARKS * 3),
    metricsPtr: exports.alloc_f32(32),
    ownerGuardInPtr: exports.alloc_f32(32),
    ownerGuardOutPtr: exports.alloc_f32(16),
    torsoSigPtr: exports.alloc_f32(48),
    rgbaScratchPtr: 0,
    rgbaScratchCap: 0,
    embProbePtr: 0,
    embProbeCap: 0,
    embRefsPtr: 0,
    embRefsCap: 0,
    btPosesPtr: exports.alloc_f32(8 * 33 * 4),
    btSigsPtr: exports.alloc_f32(8 * 48),
    btOutPtr: exports.alloc_f32(12),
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
        if (!resp.ok) {
          poseInitPromise = null;
          return false;
        }
        if (typeof WebAssembly.instantiateStreaming === 'function') {
          try {
            const { instance } = await WebAssembly.instantiateStreaming(resp.clone(), {});
            if (bindPoseInstance(instance)) return true;
          } catch {
            // Fallback to ArrayBuffer instantiation
          }
        }
        const ab = await resp.arrayBuffer();
        const { instance } = await WebAssembly.instantiate(ab, {});
        const ok = bindPoseInstance(instance);
        if (!ok) {
          poseInitPromise = null;
        }
        return ok;
      } catch {
        poseInitPromise = null;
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
    view.fill(0);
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
    const count = Math.min(landmarks.length, this.landmarkCount, MAX_POSE_LANDMARKS);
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
    const t0 = samples[0].timestampMs;
    for (let i = 0; i < count; i += 1) {
      view[i * 2] = samples[i].value;
      view[i * 2 + 1] = samples[i].timestampMs - t0;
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
    const t0 = samples[0].timestampMs;
    for (let i = 0; i < count; i += 1) {
      view[i * 2] = samples[i].angleDeg;
      view[i * 2 + 1] = samples[i].timestampMs - t0;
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

  getRawHandle(): number {
    this.ensureHandle();
    return this.handle;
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

// ============================================================================
// Module 12 (v6.0 SIMD128 Rust WASM): Zero-Lag Velocity-Adaptive Phase-Lead &
// 60-120FPS Sub-Frame Predictive Skeleton Tracker
// ============================================================================

interface FallbackRealtimeJoint {
  init: boolean;
  x: number;
  y: number;
  z: number;
  dx: number;
  dy: number;
  dz: number;
  vx: number;
  vy: number;
  vz: number;
  vis: number;
  lastTs: number;
  lastLeadSec: number;
}

function rtAlpha(cutoff: number, dt: number): number {
  const r = 2 * Math.PI * cutoff * dt;
  return r / (r + 1);
}

function rtClamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Zero-Lag Real-Time Skeleton Tracker powered by Rust Pose WASM v6.0 (`drtech-pose-wasm`).
 * - `update(landmarks, tsMs, leadMs)`: runs on every new camera frame to cancel camera +
 *   MediaPipe inference delay with reversal-safe phase-lead and stationary micro-tremor damping.
 * - `extrapolate(nowMs)`: runs on every 60-120Hz `requestAnimationFrame` tick between camera
 *   frames so the skeleton stays glued 1:1 onto moving arms & torso with zero rubber-band lag.
 * - Pass `maxLeadDisp = 0` & `leadMs = 0` for pure zero-lag, zero-overshoot angle measurement.
 */
export class RustRealtimePoseTracker {
  private handle = 0;
  private lastCount = 0;
  private readonly fb: FallbackRealtimeJoint[];
  private fbAnyInit = false;

  constructor(
    private readonly landmarkCount = 33,
    private readonly minCutoff = 3.6,
    private readonly beta = 48.0,
    private readonly maxLeadDisp = 0.036,
  ) {
    const count = Math.max(1, Math.min(MAX_POSE_LANDMARKS, landmarkCount));
    this.fb = Array.from({ length: count }, () => ({
      init: false,
      x: 0,
      y: 0,
      z: 0,
      dx: 0,
      dy: 0,
      dz: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      vis: 0,
      lastTs: 0,
      lastLeadSec: 0,
    }));
  }

  private ensureHandle(): PoseWasmRuntime | null {
    const rt = poseRuntime;
    if (!rt || typeof rt.exports.realtime_pose_create !== 'function') return null;
    if (this.handle === 0) {
      this.handle = rt.exports.realtime_pose_create(
        this.landmarkCount,
        this.minCutoff,
        this.beta,
        this.maxLeadDisp,
      );
    }
    return rt;
  }

  reset(): void {
    if (
      poseRuntime &&
      this.handle !== 0 &&
      typeof poseRuntime.exports.realtime_pose_reset === 'function'
    ) {
      poseRuntime.exports.realtime_pose_reset(this.handle);
    }
    this.lastCount = 0;
    this.fbAnyInit = false;
    for (const j of this.fb) {
      j.init = false;
      j.dx = 0;
      j.dy = 0;
      j.dz = 0;
      j.vx = 0;
      j.vy = 0;
      j.vz = 0;
      j.vis = 0;
      j.lastTs = 0;
      j.lastLeadSec = 0;
    }
  }

  dispose(): void {
    if (
      poseRuntime &&
      this.handle !== 0 &&
      typeof poseRuntime.exports.realtime_pose_free === 'function'
    ) {
      poseRuntime.exports.realtime_pose_free(this.handle);
      this.handle = 0;
    }
    this.lastCount = 0;
    this.fbAnyInit = false;
  }

  getRawHandle(): number {
    this.ensureHandle();
    return this.handle;
  }

  private projectFb(j: FallbackRealtimeJoint, effLeadSec: number, maxDisp: number): PoseLandmark {
    if (effLeadSec <= 0 || maxDisp <= 0) {
      return { x: j.x, y: j.y, z: j.z, visibility: j.vis };
    }
    const speed2d = Math.hypot(j.vx, j.vy);
    const gate = rtClamp((speed2d - 0.14) / 0.24, 0, 1);
    if (gate <= 0) {
      return { x: j.x, y: j.y, z: j.z, visibility: j.vis };
    }
    let lx = j.vx * effLeadSec * gate;
    let ly = j.vy * effLeadSec * gate;
    let lz = j.vz * effLeadSec * gate * 0.5;
    const mag = Math.hypot(lx, ly);
    if (mag > maxDisp && mag > 1e-9) {
      const s = maxDisp / mag;
      lx *= s;
      ly *= s;
      lz *= s;
    }
    return {
      x: rtClamp(j.x + lx, -0.05, 1.05),
      y: rtClamp(j.y + ly, -0.05, 1.05),
      z: j.z + lz,
      visibility: j.vis,
    };
  }

  update(
    landmarks: readonly PoseLandmark[],
    timestampMs: number,
    leadMs = 24,
  ): PoseLandmark[] {
    const count = Math.min(landmarks.length, this.landmarkCount, MAX_POSE_LANDMARKS);
    this.lastCount = count;
    if (count === 0) return [];

    const rt = this.ensureHandle();
    const fn = rt?.exports.realtime_pose_update_wasm;
    if (rt && typeof fn === 'function' && this.handle !== 0) {
      const inView = new Float32Array(rt.exports.memory.buffer, rt.inPtr, count * 4);
      for (let i = 0; i < count; i += 1) {
        const lm = landmarks[i];
        const b = i * 4;
        inView[b] = lm.x;
        inView[b + 1] = lm.y;
        inView[b + 2] = lm.z ?? 0;
        inView[b + 3] = lm.visibility !== undefined ? lm.visibility : 1;
      }
      fn(this.handle, rt.inPtr, rt.outLmPtr, count, timestampMs, leadMs);
      const outView = new Float32Array(rt.exports.memory.buffer, rt.outLmPtr, count * 4);
      const result: PoseLandmark[] = new Array(count);
      for (let i = 0; i < count; i += 1) {
        const b = i * 4;
        const srcVis = landmarks[i]?.visibility;
        result[i] = {
          x: outView[b],
          y: outView[b + 1],
          z: outView[b + 2],
          visibility: srcVis !== undefined && srcVis < 0.05 ? 0 : (outView[b + 3] ?? srcVis ?? 1),
        };
      }
      return result;
    }

    // Exact deterministic TypeScript fallback while WASM finishes fetching
    const leadSec = rtClamp(leadMs * 0.001, 0, 0.042);
    const out: PoseLandmark[] = new Array(count);
    for (let i = 0; i < count; i += 1) {
      const lm = landmarks[i];
      const rx = lm.x;
      const ry = lm.y;
      const rz = Number.isFinite(lm.z) ? (lm.z as number) : 0;
      const rv = lm.visibility !== undefined ? lm.visibility : 1;
      const j = this.fb[i];

      if (!Number.isFinite(rx) || !Number.isFinite(ry) || rv < 0.05) {
        j.init = false;
        j.vx = 0;
        j.vy = 0;
        j.vz = 0;
        j.vis = Number.isFinite(rv) ? rv : 0;
        out[i] = { x: rx, y: ry, z: rz, visibility: rv < 0.05 ? 0 : j.vis };
        continue;
      }

      const needsReset =
        !j.init || !Number.isFinite(timestampMs) || timestampMs <= j.lastTs || timestampMs - j.lastTs > 650;
      if (needsReset) {
        j.init = true;
        j.x = rx;
        j.y = ry;
        j.z = rz;
        j.dx = 0;
        j.dy = 0;
        j.dz = 0;
        j.vx = 0;
        j.vy = 0;
        j.vz = 0;
        j.vis = rv;
        j.lastTs = timestampMs;
        j.lastLeadSec = leadSec;
        this.fbAnyInit = true;
        out[i] = { x: rx, y: ry, z: rz, visibility: rv };
        continue;
      }

      const dt = rtClamp((timestampMs - j.lastTs) * 0.001, 0.004, 0.25);
      const px = j.x;
      const py = j.y;
      const pz = j.z;

      // Clamp single-frame MediaPipe outlier teleport spikes while joint is calm
      const rawStep2d = Math.hypot(rx - px, ry - py);
      const prevSpeed2d = Math.hypot(j.dx, j.dy);
      let effRx = rx;
      let effRy = ry;
      let effRz = rz;
      if (dt <= 0.08 && rawStep2d > 0.12 && prevSpeed2d < 0.45) {
        const s = 0.055 / rawStep2d;
        effRx = px + (rx - px) * s;
        effRy = py + (ry - py) * s;
        effRz = pz + (rz - pz) * s;
      }

      const alphaD = rtAlpha(1.0, dt);
      j.dx = alphaD * ((effRx - px) / dt) + (1 - alphaD) * j.dx;
      j.dy = alphaD * ((effRy - py) / dt) + (1 - alphaD) * j.dy;
      j.dz = alphaD * ((effRz - pz) / dt) + (1 - alphaD) * j.dz;

      const filtSpeed = Math.hypot(j.dx, j.dy);
      const cutoff = Math.min(140, this.minCutoff + this.beta * filtSpeed);
      let alphaX = rtAlpha(cutoff, dt);
      const step2d = Math.hypot(effRx - px, effRy - py);
      const deadband = 0.0075;
      if (step2d < deadband && filtSpeed < 0.22) {
        const stepT = rtClamp(step2d / deadband, 0, 1);
        const speedT = rtClamp(filtSpeed / 0.22, 0, 1);
        const motionT = Math.max(stepT, speedT);
        alphaX *= 0.10 + 0.90 * (motionT * motionT);
      }

      j.x = alphaX * effRx + (1 - alphaX) * px;
      j.y = alphaX * effRy + (1 - alphaX) * py;
      j.z = alphaX * effRz + (1 - alphaX) * pz;

      const updateVel = (prevV: number, effV: number): number => {
        let nextV: number;
        if (step2d < 0.0025 && filtSpeed < 0.10) nextV = prevV * 0.35;
        else if (effV * prevV < 0) nextV = effV * 0.20;
        else if (Math.abs(effV) < 0.03 && Math.abs(prevV) > 0.06) nextV = prevV * 0.15;
        else nextV = prevV * 0.46 + effV * 0.54;
        return rtClamp(nextV, -3.2, 3.2);
      };
      j.vx = updateVel(j.vx, (j.x - px) / dt);
      j.vy = updateVel(j.vy, (j.y - py) / dt);
      j.vz = updateVel(j.vz, (j.z - pz) / dt);

      j.vis = rv;
      j.lastTs = timestampMs;
      j.lastLeadSec = leadSec;
      this.fbAnyInit = true;
      out[i] = this.projectFb(j, leadSec, this.maxLeadDisp);
    }
    return out;
  }

  extrapolate(
    nowMs: number,
    visibilityMask?: readonly PoseLandmark[] | null,
  ): PoseLandmark[] | null {
    const count = this.lastCount;
    if (count === 0) return null;

    const rt = poseRuntime;
    const fn = rt?.exports.realtime_pose_extrapolate_wasm;
    if (rt && typeof fn === 'function' && this.handle !== 0) {
      const ok = fn(this.handle, rt.outLmPtr, count, nowMs);
      if (ok === 0) return null;
      const outView = new Float32Array(rt.exports.memory.buffer, rt.outLmPtr, count * 4);
      const result: PoseLandmark[] = new Array(count);
      for (let i = 0; i < count; i += 1) {
        const b = i * 4;
        const maskVis = visibilityMask?.[i]?.visibility;
        result[i] = {
          x: outView[b],
          y: outView[b + 1],
          z: outView[b + 2],
          visibility: maskVis !== undefined && maskVis < 0.05 ? 0 : outView[b + 3],
        };
      }
      return result;
    }

    if (!this.fbAnyInit) return null;
    const maxDisp = this.maxLeadDisp * 1.25;
    const out: PoseLandmark[] = new Array(count);
    for (let i = 0; i < count; i += 1) {
      const j = this.fb[i];
      const maskVis = visibilityMask?.[i]?.visibility;
      if (!j.init || j.vis < 0.05 || (maskVis !== undefined && maskVis < 0.05)) {
        out[i] = { x: j.x, y: j.y, z: j.z, visibility: maskVis !== undefined && maskVis < 0.05 ? 0 : j.vis };
        continue;
      }
      const elapsed = rtClamp((nowMs - j.lastTs) * 0.001, 0, 0.045);
      const decay = Math.exp(-elapsed * 12);
      const effT = this.maxLeadDisp > 0 ? j.lastLeadSec + elapsed * decay : 0;
      out[i] = this.projectFb(j, effT, maxDisp);
    }
    return out;
  }
}

export interface RustUnifiedRehabFrameResult {
  filteredLandmarks: PoseLandmark[];
  measuredDeg: number;
  targetRomDeg: number;
  completionPct: number;
  trunkTiltDeg: number;
  isArm180: boolean;
  formValid: boolean;
  /** Backward-compatible alias for `measuredDeg`. */
  exerciseMetricDeg: number;
  /** Backward-compatible alias for `targetRomDeg`. */
  exerciseSecondaryDeg: number;
  /** Backward-compatible alias for `armBiomechanics.leftArmDeg`. */
  exerciseLeftDeg: number;
  /** Backward-compatible alias for `armBiomechanics.rightArmDeg`. */
  exerciseRightDeg: number;
  /** Backward-compatible alias for `isArm180`. */
  isArm180Exercise: boolean;
  armBiomechanics: RustArmBiomechanicsReport;
  hand21: RustHand21Report | null;
  torsoDropVelSpansPerSec: number;
  headDropVelSpansPerSec: number;
  totalDropSpans: number;
  fallRisk01: number;
  fallDetected: boolean;
  severeVerticalDrop: boolean;
  fallSafety: RustFallSafetyReport;
  armSwapMask: number;
}

/**
 * Single-Call Unified Rust SIMD128 60-120FPS Rehab Frame Pipeline (`drtech-pose-wasm` v7.0).
 * Runs Arm Anti-Swap + Realtime Phase-Lead Filter + 15-Exercise Solver + 3D Biomechanics +
 * 21-pt Hand + Elderly Fall Safety Guard in ONE zero-copy WASM call.
 */
export function wasmProcessRehabFrameUnified(params: {
  landmarks: readonly PoseLandmark[];
  previousLandmarks?: readonly PoseLandmark[] | null;
  handLandmarks21?: readonly PoseLandmark[] | null;
  exerciseCodeOrId: string | number;
  side: BodySide | 'both';
  timestampMs: number;
  leadMs?: number;
  trackerHandle?: number | RustRealtimePoseTracker | null;
  fallHandle?: number | RustFallSafetyGuard | null;
}): RustUnifiedRehabFrameResult | null {
  const rt = poseRuntime;
  const fn = rt?.exports.process_rehab_frame_unified_wasm;
  const count = Math.min(params.landmarks.length, MAX_POSE_LANDMARKS);
  if (!rt || typeof fn !== 'function' || count < 25) return null;

  let exerciseId = 0;
  if (typeof params.exerciseCodeOrId === 'number') {
    exerciseId = Math.max(0, Math.min(14, Math.floor(params.exerciseCodeOrId)));
  } else {
    const clean = params.exerciseCodeOrId
      .trim()
      .toUpperCase()
      .replace(/_(LEFT|RIGHT|BOTH|BILATERAL|L|R)$/i, '');
    exerciseId = ELDERLY_EXERCISE_15_IDS[clean] ?? 0;
  }
  const sideCode = params.side === 'left' ? 0 : params.side === 'right' ? 1 : 2;

  const inView = new Float32Array(rt.exports.memory.buffer, rt.inPtr, count * 4);
  for (let i = 0; i < count; i += 1) {
    const lm = params.landmarks[i];
    const b = i * 4;
    inView[b] = lm.x;
    inView[b + 1] = lm.y;
    inView[b + 2] = lm.z ?? 0;
    inView[b + 3] = lm.visibility ?? 1;
  }

  let prevPtr = 0;
  if (params.previousLandmarks && params.previousLandmarks.length >= count) {
    const prevView = new Float32Array(rt.exports.memory.buffer, rt.prevPtr, count * 4);
    for (let i = 0; i < count; i += 1) {
      const lm = params.previousLandmarks[i];
      const b = i * 4;
      prevView[b] = lm.x;
      prevView[b + 1] = lm.y;
      prevView[b + 2] = lm.z ?? 0;
      prevView[b + 3] = lm.visibility ?? 1;
    }
    prevPtr = rt.prevPtr;
  }

  let handPtr = 0;
  let handLen = 0;
  if (params.handLandmarks21 && params.handLandmarks21.length >= 21) {
    const hView = new Float32Array(rt.exports.memory.buffer, rt.handPtr, 21 * 3);
    for (let i = 0; i < 21; i += 1) {
      const h = params.handLandmarks21[i];
      hView[i * 3] = h.x;
      hView[i * 3 + 1] = h.y;
      hView[i * 3 + 2] = h.z ?? 0;
    }
    handPtr = rt.handPtr;
    handLen = 21 * 3;
  }

  const rawTrackerHandle =
    typeof params.trackerHandle === 'number'
      ? params.trackerHandle
      : params.trackerHandle
        ? params.trackerHandle.getRawHandle()
        : 0;
  const rawFallHandle =
    typeof params.fallHandle === 'number'
      ? params.fallHandle
      : params.fallHandle
        ? params.fallHandle.getRawHandle()
        : 0;

  const ok = fn(
    rawTrackerHandle,
    rawFallHandle,
    rt.inPtr,
    prevPtr,
    count,
    handPtr,
    handLen,
    exerciseId,
    sideCode,
    params.timestampMs,
    params.leadMs ?? 18,
    rt.outLmPtr,
    rt.metricsPtr,
  );
  if (ok === 0) return null;

  const outLm = new Float32Array(rt.exports.memory.buffer, rt.outLmPtr, count * 4);
  const filteredLandmarks: PoseLandmark[] = new Array(count);
  for (let i = 0; i < count; i += 1) {
    const b = i * 4;
    filteredLandmarks[i] = {
      x: outLm[b],
      y: outLm[b + 1],
      z: outLm[b + 2],
      visibility: outLm[b + 3],
    };
  }

  const m = new Float32Array(rt.exports.memory.buffer, rt.metricsPtr, 28);
  const measuredDeg = m[0];
  const targetRomDeg = m[1];
  const completionPct = m[2];
  const trunkTiltDeg = m[3];
  const isArm180 = m[4] >= 0.5;
  const formValid = m[5] >= 0.5;
  const torsoDropVelSpansPerSec = m[22];
  const headDropVelSpansPerSec = m[23];
  const totalDropSpans = m[24];
  const fallRisk01 = m[25];
  const fallDetected = m[26] >= 0.5;

  return {
    filteredLandmarks,
    measuredDeg,
    targetRomDeg,
    completionPct,
    trunkTiltDeg,
    isArm180,
    formValid,
    exerciseMetricDeg: measuredDeg,
    exerciseSecondaryDeg: targetRomDeg,
    exerciseLeftDeg: m[7],
    exerciseRightDeg: m[8],
    isArm180Exercise: isArm180,
    armBiomechanics: {
      armElevationDeg: m[6],
      leftArmDeg: m[7],
      rightArmDeg: m[8],
      leftElbowDeg: m[9],
      rightElbowDeg: m[10],
      trunkTiltDeg: m[11],
      shoulderHikeNorm: m[12],
      trunkLeanAlert: m[13] >= 0.5,
      shoulderHikeAlert: m[14] >= 0.5,
      abductionPlaneAlert: m[15] >= 0.5,
    },
    hand21:
      handLen >= 63
        ? {
            fingerOpenRatio01: m[16],
            thumbIndexPinchNorm: m[17],
            thumbAnyPinchNorm: m[18],
            wristExtensionDeg: m[19],
            isPinching: m[20] >= 0.5,
            isHandOpen: m[21] >= 0.5,
          }
        : null,
    torsoDropVelSpansPerSec,
    headDropVelSpansPerSec,
    totalDropSpans,
    fallRisk01,
    fallDetected,
    severeVerticalDrop: fallDetected,
    fallSafety: {
      torsoDropVelSpansPerSec,
      headDropVelSpansPerSec,
      totalDropSpans,
      fallRisk01,
      rapidVerticalDropDetected: fallDetected,
    },
    armSwapMask: Math.round(m[27]),
  };
}

export interface RustMinigameHandChoiceResult {
  detectedChoice: 'NO' | 'YES' | null;
  holdElapsedSec: number;
  holdProgressPct: number;
  confirmedChoice: 'NO' | 'YES' | null;
  leftMinY: number;
  rightMinY: number;
  nextState: [number, number];
}

export function wasmEvaluateMinigameHandChoice(params: {
  leftHand21?: readonly PoseLandmark[] | null;
  rightHand21?: readonly PoseLandmark[] | null;
  thresholdY: number;
  holdTargetSec: number;
  dtSec: number;
  prevState: [number, number];
}): RustMinigameHandChoiceResult | null {
  const rt = poseRuntime;
  const fn = rt?.exports.evaluate_minigame_hand_choice_wasm;
  if (!rt || typeof fn !== 'function') return null;

  let lPtr = 0;
  let lLen = 0;
  if (params.leftHand21 && params.leftHand21.length >= 21) {
    const lv = new Float32Array(rt.exports.memory.buffer, rt.handPtr, 63);
    for (let i = 0; i < 21; i += 1) {
      lv[i * 3] = params.leftHand21[i].x;
      lv[i * 3 + 1] = params.leftHand21[i].y;
      lv[i * 3 + 2] = params.leftHand21[i].z ?? 0;
    }
    lPtr = rt.handPtr;
    lLen = 63;
  }

  let rPtr = 0;
  let rLen = 0;
  if (params.rightHand21 && params.rightHand21.length >= 21) {
    const rv = new Float32Array(rt.exports.memory.buffer, rt.handRightPtr, 63);
    for (let i = 0; i < 21; i += 1) {
      rv[i * 3] = params.rightHand21[i].x;
      rv[i * 3 + 1] = params.rightHand21[i].y;
      rv[i * 3 + 2] = params.rightHand21[i].z ?? 0;
    }
    rPtr = rt.handRightPtr;
    rLen = 63;
  }

  const stView = new Float32Array(rt.exports.memory.buffer, rt.minigameStatePtr, 2);
  stView[0] = params.prevState[0];
  stView[1] = params.prevState[1];

  fn(
    lPtr,
    lLen,
    rPtr,
    rLen,
    params.thresholdY,
    params.holdTargetSec,
    params.dtSec,
    rt.minigameStatePtr,
    rt.metricsPtr,
  );

  const out = new Float32Array(rt.exports.memory.buffer, rt.metricsPtr, 6);
  const nextSt = new Float32Array(rt.exports.memory.buffer, rt.minigameStatePtr, 2);
  const decode = (v: number): 'NO' | 'YES' | null => (v < -0.5 ? 'NO' : v > 0.5 ? 'YES' : null);
  return {
    detectedChoice: decode(out[0]),
    holdElapsedSec: out[1],
    holdProgressPct: out[2],
    confirmedChoice: decode(out[3]),
    leftMinY: out[4],
    rightMinY: out[5],
    nextState: [nextSt[0], nextSt[1]],
  };
}

/**
 * Batch-projects normalized landmarks `[x, y, z, vis]` through aspect-ratio `object-cover`
 * & horizontal mirror transform into flat pixel coordinates `[px, py, vis, ...]` inside Rust.
 */
export function wasmProjectLandmarksCover2D(
  landmarks: readonly PoseLandmark[],
  videoW: number,
  videoH: number,
  canvasW: number,
  canvasH: number,
  mirrored: boolean,
): Float32Array | null {
  const rt = poseRuntime;
  const fn = rt?.exports.project_landmarks_cover_2d_wasm;
  const count = Math.min(landmarks.length, MAX_POSE_LANDMARKS);
  if (!rt || typeof fn !== 'function' || count === 0) return null;

  const inView = new Float32Array(rt.exports.memory.buffer, rt.inPtr, count * 4);
  for (let i = 0; i < count; i += 1) {
    const lm = landmarks[i];
    const b = i * 4;
    inView[b] = lm.x;
    inView[b + 1] = lm.y;
    inView[b + 2] = lm.z ?? 0;
    inView[b + 3] = lm.visibility ?? 1;
  }

  const written = fn(
    rt.inPtr,
    count,
    videoW,
    videoH,
    canvasW,
    canvasH,
    mirrored ? 1 : 0,
    rt.cover2dOutPtr,
  );
  if (written === 0) return null;
  const res = new Float32Array(written * 3);
  res.set(new Float32Array(rt.exports.memory.buffer, rt.cover2dOutPtr, written * 3));
  return res;
}

// ============================================================================
// v8.0 Rust SIMD128 Rehab Owner Continuity, Shadow-Recovery CLAHE,
//      HSV Torso Lock & Vectorized Embedding Bank Matcher
// ============================================================================

export interface RustRehabFaceEnhanceStats {
  meanLuma: number;
  contrastStd: number;
  backlitRatio: number;
  shadowBoostApplied: number;
}

export interface RustRehabEmbeddingBankScore {
  bestRawCosine: number;
  bestCenteredCosine: number;
  bestL2Dist: number;
  bestIndex: number;
  isRelu6: boolean;
}

export interface RustRehabOwnerGuardStepInput {
  matchedOwner: boolean;
  keepAliveMatched: boolean;
  isClearImpostor: boolean;
  bestRawCosine: number;
  bestCenteredCosine: number;
  isRelu6: boolean;
  hasEvaluatedEmbedding: boolean;
  faceCount: number;
  faceBox?: { x: number; y: number; width: number; height: number } | null;
  faceScore?: number;
  torsoBhattacharyya?: number;
  activeRomDeg?: number;
  armsNearOrAboveFace?: boolean;
  posePersonCount?: number;
  poseTorsoCx?: number;
  poseTorsoCy?: number;
  poseShoulderWidth?: number;
  patchZncc?: number | null;
  enrolledRawCosine?: number;
  enrolledCenteredCosine?: number;
}

export interface RustRehabOwnerGuardVerdict {
  identityStatus: 'VERIFIED_OWNER' | 'UNAUTHORIZED_PERSON' | 'NO_OWNER_FACE';
  canExercise: boolean;
  fusedConfidence: number;
  continuityTrust: number;
  torsoSimilarity: number;
  occlusionShieldActive: boolean;
  seatSwapEvidence: number;
  mismatchStreak: number;
  allowDistanceAnchor: boolean;
  singleSubjectUnbroken: boolean;
  acceleratedByRust: boolean;
}

function ensureRgbaScratch(rt: PoseWasmRuntime, byteLen: number): number {
  const allocU8 = rt.exports.alloc_u8;
  const freeU8 = rt.exports.free_u8;
  if (typeof allocU8 !== 'function') return 0;
  if (rt.rgbaScratchCap < byteLen || rt.rgbaScratchPtr === 0) {
    if (rt.rgbaScratchPtr !== 0 && typeof freeU8 === 'function') {
      freeU8(rt.rgbaScratchPtr, rt.rgbaScratchCap);
    }
    const nextCap = Math.max(byteLen, 480 * 360 * 4);
    rt.rgbaScratchPtr = allocU8(nextCap);
    rt.rgbaScratchCap = nextCap;
  }
  return rt.rgbaScratchPtr;
}

/**
 * Enhances a shadowed/backlit RGBA face crop in-place using Rust WASM inner-face CLAHE
 * + adaptive shadow-lift gamma while preserving natural skin chroma.
 */
export function wasmEnhanceRehabFaceRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): RustRehabFaceEnhanceStats | null {
  const rt = poseRuntime;
  const fn = rt?.exports.rehab_enhance_face_rgba_wasm;
  const byteLen = width * height * 4;
  if (!rt || typeof fn !== 'function' || byteLen <= 0 || rgba.length < byteLen) {
    return null;
  }
  const ptr = ensureRgbaScratch(rt, byteLen);
  if (ptr === 0) return null;

  new Uint8Array(rt.exports.memory.buffer, ptr, byteLen).set(rgba.subarray(0, byteLen));
  fn(ptr, width, height, rt.metricsPtr);
  rgba.set(new Uint8Array(rt.exports.memory.buffer, ptr, byteLen));

  const out = new Float32Array(rt.exports.memory.buffer, rt.metricsPtr, 4);
  return {
    meanLuma: out[0],
    contrastStd: out[1],
    backlitRatio: out[2],
    shadowBoostApplied: out[3],
  };
}

/**
 * Extracts a 48-bin illumination-invariant HSV + coarse-luma torso clothing signature
 * from an RGBA frame directly inside Rust WASM memory.
 */
export function wasmExtractRehabTorsoSig48(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
): Float32Array | null {
  const rt = poseRuntime;
  const fn = rt?.exports.rehab_extract_torso_sig48_wasm;
  const byteLen = width * height * 4;
  if (!rt || typeof fn !== 'function' || byteLen <= 0 || rgba.length < byteLen) {
    return null;
  }
  const ptr = ensureRgbaScratch(rt, byteLen);
  if (ptr === 0) return null;

  new Uint8Array(rt.exports.memory.buffer, ptr, byteLen).set(rgba.subarray(0, byteLen));
  const ok = fn(ptr, width, height, rx, ry, rw, rh, rt.torsoSigPtr);
  if (ok === 0) return null;

  const sig = new Float32Array(48);
  sig.set(new Float32Array(rt.exports.memory.buffer, rt.torsoSigPtr, 48));
  return sig;
}

/**
 * Vectorized SIMD128 Rust embedding bank scorer: computes raw cosine, mean-centered cosine
 * (for ReLU6 1024-D embeddings), and Euclidean L2 distance across all reference vectors in <0.05ms.
 */
export function wasmScoreRehabEmbeddingBank(
  probe: readonly number[],
  refs: readonly (readonly number[])[],
): RustRehabEmbeddingBankScore | null {
  const rt = poseRuntime;
  const fn = rt?.exports.rehab_score_embedding_bank_wasm;
  const dim = probe.length;
  const refCount = refs.length;
  if (!rt || typeof fn !== 'function' || dim === 0 || refCount === 0) {
    return null;
  }

  const totalRefFloats = refCount * dim;
  if (rt.embProbeCap < dim || rt.embProbePtr === 0) {
    if (rt.embProbePtr !== 0) rt.exports.free_f32(rt.embProbePtr, rt.embProbeCap);
    rt.embProbeCap = Math.max(dim, 1024);
    rt.embProbePtr = rt.exports.alloc_f32(rt.embProbeCap);
  }
  if (rt.embRefsCap < totalRefFloats || rt.embRefsPtr === 0) {
    if (rt.embRefsPtr !== 0) rt.exports.free_f32(rt.embRefsPtr, rt.embRefsCap);
    rt.embRefsCap = Math.max(totalRefFloats, 1024 * 16);
    rt.embRefsPtr = rt.exports.alloc_f32(rt.embRefsCap);
  }

  const probeView = new Float32Array(rt.exports.memory.buffer, rt.embProbePtr, dim);
  for (let i = 0; i < dim; i += 1) {
    probeView[i] = probe[i];
  }
  const refsView = new Float32Array(rt.exports.memory.buffer, rt.embRefsPtr, totalRefFloats);
  for (let r = 0; r < refCount; r += 1) {
    const refVec = refs[r];
    const base = r * dim;
    for (let i = 0; i < dim; i += 1) {
      refsView[base + i] = refVec[i] ?? 0;
    }
  }

  fn(rt.embProbePtr, rt.embRefsPtr, refCount, dim, rt.metricsPtr);
  const out = new Float32Array(rt.exports.memory.buffer, rt.metricsPtr, 5);
  return {
    bestRawCosine: out[0],
    bestCenteredCosine: out[1],
    bestL2Dist: out[2],
    bestIndex: Math.round(out[3]),
    isRelu6: out[4] >= 0.5,
  };
}

/**
 * Stateful Rust WASM Multi-Signal Rehab Owner Continuity & Anti-False-Lockout Guard.
 * Combines neural face similarity + face spatial IoU + pose torso tracking +
 * HSV clothing Bhattacharyya lock + active arm-elevation shadow shield.
 */
export class RustRehabOwnerGuardHandle {
  private handle = 0;

  constructor(private initialNowMs: number = Date.now()) {}

  private ensureHandle(): PoseWasmRuntime | null {
    const rt = poseRuntime;
    if (
      !rt ||
      typeof rt.exports.rehab_owner_guard_create !== 'function' ||
      typeof rt.exports.rehab_owner_guard_step_wasm !== 'function'
    ) {
      return null;
    }
    if (this.handle === 0) {
      this.handle = rt.exports.rehab_owner_guard_create(this.initialNowMs);
    }
    return rt;
  }

  reset(nowMs: number): void {
    this.initialNowMs = nowMs;
    const rt = poseRuntime;
    if (rt && this.handle !== 0 && typeof rt.exports.rehab_owner_guard_reset === 'function') {
      rt.exports.rehab_owner_guard_reset(this.handle, nowMs);
    }
  }

  updateTorsoSig(sig48: Float32Array, isTrustedOwner: boolean): number {
    const rt = this.ensureHandle();
    const fn = rt?.exports.rehab_owner_guard_update_torso_wasm;
    if (!rt || typeof fn !== 'function' || sig48.length < 48) return -1;
    const view = new Float32Array(rt.exports.memory.buffer, rt.torsoSigPtr, 48);
    view.set(sig48.subarray(0, 48));
    return fn(this.handle, rt.torsoSigPtr, isTrustedOwner ? 1 : 0);
  }

  step(input: RustRehabOwnerGuardStepInput, nowMs: number): RustRehabOwnerGuardVerdict | null {
    const rt = this.ensureHandle();
    const fn = rt?.exports.rehab_owner_guard_step_wasm;
    if (!rt || typeof fn !== 'function') return null;

    const p = new Float32Array(rt.exports.memory.buffer, rt.ownerGuardInPtr, 23);
    p[0] = input.matchedOwner ? 1 : 0;
    p[1] = input.keepAliveMatched ? 1 : 0;
    p[2] = input.isClearImpostor ? 1 : 0;
    p[3] = input.bestRawCosine;
    p[4] = input.bestCenteredCosine;
    p[5] = input.isRelu6 ? 1 : 0;
    p[6] = input.hasEvaluatedEmbedding ? 1 : 0;
    p[7] = input.faceCount;
    if (input.faceBox) {
      p[8] = input.faceBox.x;
      p[9] = input.faceBox.y;
      p[10] = input.faceBox.width;
      p[11] = input.faceBox.height;
    } else {
      p[8] = -1;
      p[9] = -1;
      p[10] = -1;
      p[11] = -1;
    }
    p[12] = input.faceScore ?? 0.9;
    p[13] = input.torsoBhattacharyya ?? -1;
    p[14] = input.activeRomDeg ?? 0;
    p[15] = input.armsNearOrAboveFace ? 1 : 0;
    p[16] = input.posePersonCount ?? 1;
    p[17] = input.poseTorsoCx ?? -1;
    p[18] = input.poseTorsoCy ?? -1;
    p[19] = input.poseShoulderWidth ?? -1;
    p[20] = input.patchZncc ?? -1;
    p[21] = input.enrolledRawCosine ?? input.bestRawCosine;
    p[22] = input.enrolledCenteredCosine ?? input.bestCenteredCosine;

    fn(this.handle, rt.ownerGuardInPtr, nowMs, rt.ownerGuardOutPtr);
    const out = new Float32Array(rt.exports.memory.buffer, rt.ownerGuardOutPtr, 10);
    const statusCode = Math.round(out[0]);
    const identityStatus: RustRehabOwnerGuardVerdict['identityStatus'] =
      statusCode === 1
        ? 'UNAUTHORIZED_PERSON'
        : statusCode === 2
          ? 'NO_OWNER_FACE'
          : 'VERIFIED_OWNER';

    return {
      identityStatus,
      canExercise: out[1] >= 0.5,
      fusedConfidence: out[2],
      continuityTrust: out[3],
      torsoSimilarity: out[4],
      occlusionShieldActive: out[5] >= 0.5,
      seatSwapEvidence: out[6],
      mismatchStreak: Math.round(out[7]),
      allowDistanceAnchor: out[8] >= 0.5,
      singleSubjectUnbroken: out[9] >= 0.5,
      acceleratedByRust: true,
    };
  }

  dispose(): void {
    const rt = poseRuntime;
    if (rt && this.handle !== 0 && typeof rt.exports.rehab_owner_guard_free === 'function') {
      rt.exports.rehab_owner_guard_free(this.handle);
      this.handle = 0;
    }
  }
}

// ============================================================================
// Module 15 (v8.2 Rust WASM): Ultra-Precise 0-90-180 deg Clinical Goniometer
// & Per-Rep True ROM Statistical Scorer
// ============================================================================

export interface RustPrecisionArmGoniometerResult {
  leftAbductionDeg: number;
  rightAbductionDeg: number;
  leftFlexionDeg: number;
  rightFlexionDeg: number;
  leftElbowDeg: number;
  rightElbowDeg: number;
  trunkTiltSignedDeg: number;
  leftLateralRatio: number;
  rightLateralRatio: number;
  leftValid: boolean;
  rightValid: boolean;
  bilateralSymmetryPct: number;
  acceleratedByRust: true;
}

export interface RustRepBatchScoreResult {
  avgRomDeg: number;
  maxRomDeg: number;
  minRomDeg: number;
  romAchievementPct: number;
  detailedScoreOutOf10: number;
  accuracyPercent: number;
  mahidolScore0To6: number;
  acceleratedByRust: true;
}

/**
 * High-precision Rust `f64` WASM 0-90-180 deg clinical arm goniometer.
 *
 * Uses an aspect-corrected orthonormal torso coordinate frame `(e_out, e_down)` and signed `atan2`
 * so:
 * - Straight down at rest = exact `0.0 deg`
 * - Half-body horizontal at shoulder level = exact `90.0 deg` (portrait & landscape invariant)
 * - Straight overhead including hands touching/converging medially above the head = exact `180.0 deg`
 *   (never folds backward to `169 deg` via unsigned `acos` or monocular Z drift).
 */
export function wasmSolvePrecisionArmGoniometer(
  landmarks: readonly PoseLandmark[],
  worldLandmarks?: readonly PoseLandmark[] | null,
  videoAspect = 1.22,
  expectedPlane: 'flexion' | 'abduction' | 'any' = 'any',
  baselineUpperArmLen = 0,
): RustPrecisionArmGoniometerResult | null {
  const rt = poseRuntime;
  const fn = rt?.exports.solve_precision_arm_goniometer_wasm;
  const count = Math.min(landmarks.length, MAX_POSE_LANDMARKS);
  if (!rt || typeof fn !== 'function' || count < 25) return null;

  const inView = new Float32Array(rt.exports.memory.buffer, rt.inPtr, count * 4);
  for (let i = 0; i < count; i += 1) {
    const lm = landmarks[i];
    const b = i * 4;
    inView[b] = lm.x;
    inView[b + 1] = lm.y;
    inView[b + 2] = lm.z ?? 0;
    inView[b + 3] = lm.visibility ?? 1;
  }

  let worldPtr = 0;
  let worldF32Len = 0;
  if (worldLandmarks && worldLandmarks.length >= 25) {
    const wCount = Math.min(worldLandmarks.length, MAX_POSE_LANDMARKS);
    const wView = new Float32Array(rt.exports.memory.buffer, rt.worldPtr, wCount * 4);
    for (let i = 0; i < wCount; i += 1) {
      const w = worldLandmarks[i];
      const b = i * 4;
      wView[b] = w.x;
      wView[b + 1] = w.y;
      wView[b + 2] = w.z ?? 0;
      wView[b + 3] = w.visibility ?? 1;
    }
    worldPtr = rt.worldPtr;
    worldF32Len = wCount * 4;
  }

  const planeMode = expectedPlane === 'flexion' ? 0 : expectedPlane === 'abduction' ? 1 : 2;
  fn(
    rt.inPtr,
    count * 4,
    worldPtr,
    worldF32Len,
    Number.isFinite(videoAspect) ? videoAspect : 1.22,
    planeMode,
    Number.isFinite(baselineUpperArmLen) ? baselineUpperArmLen : 0,
    rt.metricsPtr,
  );

  const out = new Float32Array(rt.exports.memory.buffer, rt.metricsPtr, 12);
  return {
    leftAbductionDeg: Number(out[0].toFixed(1)),
    rightAbductionDeg: Number(out[1].toFixed(1)),
    leftFlexionDeg: Number(out[2].toFixed(1)),
    rightFlexionDeg: Number(out[3].toFixed(1)),
    leftElbowDeg: Number(out[4].toFixed(1)),
    rightElbowDeg: Number(out[5].toFixed(1)),
    trunkTiltSignedDeg: Number(out[6].toFixed(1)),
    leftLateralRatio: Number(out[7].toFixed(3)),
    rightLateralRatio: Number(out[8].toFixed(3)),
    leftValid: out[9] >= 0.5,
    rightValid: out[10] >= 0.5,
    bilateralSymmetryPct: Number(out[11].toFixed(1)),
    acceleratedByRust: true,
  };
}

/**
 * Rust `f64` WASM boundary-exact clinical ROM smoother (v9.0).
 * Suppresses micro-jitter mid-range while always locking cleanly onto exact `180.0 deg` and `0.0 deg`.
 */
export function wasmStepClinicalRomSmoother(
  currentRom: number | null,
  targetRom: number,
  dtMs: number,
): number | null {
  const rt = poseRuntime;
  const fn = rt?.exports.step_clinical_rom_smoother_wasm;
  if (!rt || typeof fn !== 'function') return null;
  const hasCur = currentRom !== null && Number.isFinite(currentRom) ? 1 : 0;
  return fn(
    hasCur,
    hasCur ? (currentRom as number) : 0,
    Number.isFinite(targetRom) ? targetRom : 0,
    Number.isFinite(dtMs) ? dtMs : 16.67,
  );
}

/**
 * Rust `f64` WASM steady-hold per-rep ROM extractor (rejects single-frame jitter spikes and
 * averages the top 30% plateau so holding at 160 deg records exact 160.0 deg).
 */
export function wasmComputeSingleRepRom(
  holdSamplesDeg: readonly number[],
  fallbackRomDeg = 0,
): number | null {
  const rt = poseRuntime;
  const fn = rt?.exports.compute_single_rep_rom_wasm;
  if (!rt || typeof fn !== 'function') return null;

  const count = holdSamplesDeg.length;
  if (count === 0) {
    const val = fn(0, 0, Number.isFinite(fallbackRomDeg) ? fallbackRomDeg : 0);
    return Number(val.toFixed(1));
  }

  const ptr = rt.exports.alloc_f32(count);
  try {
    const view = new Float32Array(rt.exports.memory.buffer, ptr, count);
    for (let i = 0; i < count; i += 1) {
      view[i] = holdSamplesDeg[i];
    }
    const val = fn(ptr, count, Number.isFinite(fallbackRomDeg) ? fallbackRomDeg : 0);
    return Number(val.toFixed(1));
  } finally {
    rt.exports.free_f32(ptr, count);
  }
}

/**
 * Rust `f64` WASM per-rep batch scorer (e.g. `[160, 180]` -> `avgRomDeg = 170.0`,
 * `romAchievementPct = 94.4`, `detailedScoreOutOf10 = 9.4`, `accuracyPercent = 94`).
 */
export function wasmScoreRepAnglesBatch(
  repAnglesDeg: readonly number[],
  targetRomDeg: number,
  targetReps: number,
): RustRepBatchScoreResult | null {
  const rt = poseRuntime;
  const fn = rt?.exports.score_rep_angles_batch_wasm;
  if (!rt || typeof fn !== 'function') return null;

  const count = repAnglesDeg.length;
  const ptr = count > 0 ? rt.exports.alloc_f32(count) : 0;
  try {
    if (count > 0 && ptr !== 0) {
      const view = new Float32Array(rt.exports.memory.buffer, ptr, count);
      for (let i = 0; i < count; i += 1) {
        view[i] = repAnglesDeg[i];
      }
    }
    fn(
      ptr,
      count,
      Number.isFinite(targetRomDeg) ? targetRomDeg : 180,
      Math.max(1, Math.round(Number.isFinite(targetReps) ? targetReps : 1)),
      rt.metricsPtr,
    );
    const out = new Float32Array(rt.exports.memory.buffer, rt.metricsPtr, 7);
    return {
      avgRomDeg: Number(out[0].toFixed(1)),
      maxRomDeg: Number(out[1].toFixed(1)),
      minRomDeg: Number(out[2].toFixed(1)),
      romAchievementPct: Number(out[3].toFixed(1)),
      detailedScoreOutOf10: Number(out[4].toFixed(1)),
      accuracyPercent: Math.round(out[5]),
      mahidolScore0To6: Math.round(out[6]),
      acceleratedByRust: true,
    };
  } finally {
    if (ptr !== 0) {
      rt.exports.free_f32(ptr, count);
    }
  }
}

export interface RustByteTrackOwnerFaceBox {
  cx: number;
  cy: number;
  w: number;
  h: number;
}

export interface RustByteTrackStepResult {
  matchedPoseIndex: number;
  lockedTrackId: number;
  activeTrackCount: number;
  bystandersIgnoredCount: number;
  lockConfidence: number;
  reidSimilarity: number;
  isCoasting: boolean;
  coastFrames: number;
  lockedBox: {
    cx: number;
    cy: number;
    w: number;
    h: number;
  };
  acceleratedByRust: boolean;
}

/**
 * Computes a tight normalized torso crop `[rx, ry, rw, rh]` (`0..1`) from a 33-pt MediaPipe pose
 * suitable for zero-copy 48-D HSV torso appearance Re-ID extraction (`wasmExtractRehabTorsoSig48`).
 */
export function computePoseTorsoCropNormalized(
  pose: readonly PoseLandmark[] | null | undefined,
): { rx: number; ry: number; rw: number; rh: number } | null {
  if (!pose || pose.length < 25) return null;
  const lSh = pose[11];
  const rSh = pose[12];
  if (!lSh || !rSh || (lSh.visibility ?? 1) < 0.2 || (rSh.visibility ?? 1) < 0.2) return null;
  const shCx = (lSh.x + rSh.x) * 0.5;
  const shCy = (lSh.y + rSh.y) * 0.5;
  const shW = Math.hypot(lSh.x - rSh.x, lSh.y - rSh.y);
  if (!Number.isFinite(shW) || shW < 0.04) return null;

  const lHip = pose[23];
  const rHip = pose[24];
  const hipsVis =
    Boolean(lHip && rHip) && (lHip.visibility ?? 0) >= 0.25 && (rHip.visibility ?? 0) >= 0.25;
  const hipCy = hipsVis ? (lHip.y + rHip.y) * 0.5 : Math.min(0.96, shCy + shW * 1.35);
  const torsoH = Math.max(shW * 0.75, Math.abs(hipCy - shCy));

  const rw = Math.max(0.06, Math.min(0.48, shW * 0.78));
  const rh = Math.max(0.08, Math.min(0.50, torsoH * 0.68));
  const rx = Math.max(0.01, Math.min(0.98 - rw, shCx - rw * 0.5));
  const ry = Math.max(0.01, Math.min(0.98 - rh, shCy + torsoH * 0.14));
  return { rx, ry, rw, rh };
}

/**
 * Rust WASM v10.0 Stateful Mini-ByteTrack Multi-Person Patient Lock Handle.
 * Combines Constant-Velocity Kalman Prediction, Exact 8x8 Hungarian Assignment,
 * Two-Stage High/Low-Score ByteTrack Occlusion Rescue, 48-D Torso HSV Re-ID,
 * and Verified Owner Face-Box Alignment so bystanders walking behind or across
 * the camera never steal or pause the active patient's skeleton.
 */
export class RustByteTrackPatientLockHandle {
  private handle = 0;
  private fallbackAnchor: { cx: number; cy: number; shW: number } | null = null;

  private ensureHandle(): PoseWasmRuntime | null {
    const rt = poseRuntime;
    if (!rt || typeof rt.exports.bytetrack_lock_create !== 'function') return null;
    if (this.handle === 0) {
      this.handle = rt.exports.bytetrack_lock_create();
    }
    return rt;
  }

  reset(): void {
    this.fallbackAnchor = null;
    if (poseRuntime && this.handle !== 0 && typeof poseRuntime.exports.bytetrack_lock_reset === 'function') {
      poseRuntime.exports.bytetrack_lock_reset(this.handle);
    }
  }

  dispose(): void {
    this.fallbackAnchor = null;
    if (poseRuntime && this.handle !== 0 && typeof poseRuntime.exports.bytetrack_lock_free === 'function') {
      poseRuntime.exports.bytetrack_lock_free(this.handle);
      this.handle = 0;
    }
  }

  step(
    poses: readonly (readonly PoseLandmark[])[],
    options: {
      candidateTorsoSigs48?: readonly (Float32Array | null | undefined)[];
      ownerFaceBox?: RustByteTrackOwnerFaceBox | null;
      tsMs: number;
    },
  ): RustByteTrackStepResult {
    const personCount = Math.min(poses.length, 8);
    const rt = this.ensureHandle();
    const stepFn = rt?.exports.bytetrack_lock_step_wasm;
    if (rt && this.handle !== 0 && typeof stepFn === 'function') {
      if (personCount > 0) {
        const pView = new Float32Array(rt.exports.memory.buffer, rt.btPosesPtr, personCount * 33 * 4);
        pView.fill(0);
        for (let p = 0; p < personCount; p += 1) {
          const lmList = poses[p];
          const pOff = p * 33 * 4;
          const lmLen = Math.min(lmList.length, 33);
          for (let i = 0; i < lmLen; i += 1) {
            const lm = lmList[i];
            const b = pOff + i * 4;
            pView[b] = lm.x;
            pView[b + 1] = lm.y;
            pView[b + 2] = lm.z ?? 0;
            pView[b + 3] = lm.visibility ?? 1;
          }
        }
      }

      let sigsCount = 0;
      const rawSigs = options.candidateTorsoSigs48;
      if (rawSigs && rawSigs.length > 0 && personCount > 0) {
        sigsCount = Math.min(rawSigs.length, personCount);
        const sView = new Float32Array(rt.exports.memory.buffer, rt.btSigsPtr, sigsCount * 48);
        sView.fill(0);
        for (let p = 0; p < sigsCount; p += 1) {
          const sig = rawSigs[p];
          if (sig && sig.length >= 48) {
            sView.set(sig.subarray(0, 48), p * 48);
          }
        }
      }

      const fBox = options.ownerFaceBox;
      const hasFace =
        fBox &&
        Number.isFinite(fBox.cx) &&
        Number.isFinite(fBox.cy) &&
        Number.isFinite(fBox.w) &&
        Number.isFinite(fBox.h) &&
        fBox.w > 0.01 &&
        fBox.h > 0.01
          ? 1
          : 0;

      stepFn(
        this.handle,
        personCount > 0 ? rt.btPosesPtr : 0,
        personCount,
        sigsCount > 0 ? rt.btSigsPtr : 0,
        sigsCount,
        hasFace ? fBox!.cx : 0,
        hasFace ? fBox!.cy : 0,
        hasFace ? fBox!.w : 0,
        hasFace ? fBox!.h : 0,
        hasFace,
        Number.isFinite(options.tsMs) ? options.tsMs : performance.now(),
        rt.btOutPtr,
      );

      const out = new Float32Array(rt.exports.memory.buffer, rt.btOutPtr, 12);
      const matchedIdx = Math.round(out[0]);
      return {
        matchedPoseIndex: matchedIdx >= 0 && matchedIdx < personCount ? matchedIdx : -1,
        lockedTrackId: Math.max(0, Math.round(out[1])),
        activeTrackCount: Math.max(0, Math.round(out[2])),
        bystandersIgnoredCount: Math.max(0, Math.round(out[3])),
        lockConfidence: Number(Math.max(0, Math.min(1, out[4])).toFixed(3)),
        reidSimilarity: Number(Math.max(0, Math.min(1, out[5])).toFixed(3)),
        isCoasting: out[6] >= 0.5,
        coastFrames: Math.max(0, Math.round(out[7])),
        lockedBox: {
          cx: out[8],
          cy: out[9],
          w: out[10],
          h: out[11],
        },
        acceleratedByRust: true,
      };
    }

    // Minimal deterministic JS fallback when WASM has not booted yet
    if (personCount === 0) {
      return {
        matchedPoseIndex: -1,
        lockedTrackId: 0,
        activeTrackCount: 0,
        bystandersIgnoredCount: 0,
        lockConfidence: 0,
        reidSimilarity: 0,
        isCoasting: false,
        coastFrames: 0,
        lockedBox: { cx: 0.5, cy: 0.5, w: 0, h: 0 },
        acceleratedByRust: false,
      };
    }
    let bestIdx = 0;
    let bestScore = -Infinity;
    let bestGeo = { cx: 0.5, cy: 0.45, shW: 0.18 };
    for (let i = 0; i < personCount; i += 1) {
      const lm = poses[i];
      const lSh = lm[11];
      const rSh = lm[12];
      const nose = lm[0];
      if (!lSh || !rSh) continue;
      const cx = (lSh.x + rSh.x) * 0.5;
      const cy = (lSh.y + rSh.y) * 0.5;
      const shW = Math.hypot(lSh.x - rSh.x, lSh.y - rSh.y);
      let score = 0;
      if (this.fallbackAnchor) {
        score -= Math.hypot(cx - this.fallbackAnchor.cx, cy - this.fallbackAnchor.cy) * 2.5;
      } else {
        score -= Math.hypot(cx - 0.5, cy - 0.45);
      }
      if (options.ownerFaceBox && nose) {
        score -= Math.hypot(nose.x - options.ownerFaceBox.cx, nose.y - options.ownerFaceBox.cy) * 3.0;
      }
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
        bestGeo = { cx, cy, shW };
      }
    }
    this.fallbackAnchor = bestGeo;
    return {
      matchedPoseIndex: bestIdx,
      lockedTrackId: 1,
      activeTrackCount: personCount,
      bystandersIgnoredCount: Math.max(0, personCount - 1),
      lockConfidence: 0.72,
      reidSimilarity: 0,
      isCoasting: false,
      coastFrames: 0,
      lockedBox: { cx: bestGeo.cx, cy: bestGeo.cy, w: bestGeo.shW * 1.48, h: bestGeo.shW * 1.85 },
      acceleratedByRust: false,
    };
  }
}


