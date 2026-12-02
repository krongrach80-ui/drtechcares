import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  ClinicalOneEuroLandmarkFilter,
  ELDERLY_EXERCISE_15_IDS,
  RustClinicalMotionTracker,
  RustFallSafetyGuard,
  RustPerformanceGovernor,
  RustPoseKalmanPredictor,
  RustRealtimePoseTracker,
  evaluateCompensations,
  getRustPoseWasmVersion,
  initRustPoseWasmFromBytes,
  isRustPoseWasmReady,
  stabilizeArmIdentity,
  wasmAnalyzeArmBiomechanics3D,
  wasmAnalyzeHand21,
  wasmComputeStandbyWaveMesh,
  wasmEvaluateStandbyTwoHands,
  wasmProjectSkeletonScreen,
  wasmSelectLockedSubject,
  wasmSolveElderlyExercise15,
  wasmStabilizeArmIdentity,
  type PoseLandmark,
} from '@drtechcares/pose-engine';

function buildPose33ArmOverhead(): PoseLandmark[] {
  const pts: PoseLandmark[] = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0.95 }));
  pts[11] = { x: 0.4, y: 0.45, z: 0, visibility: 0.98 };
  pts[12] = { x: 0.6, y: 0.45, z: 0, visibility: 0.98 };
  pts[13] = { x: 0.35, y: 0.62, z: 0, visibility: 0.95 };
  pts[14] = { x: 0.6, y: 0.28, z: 0, visibility: 0.98 };
  pts[15] = { x: 0.35, y: 0.78, z: 0, visibility: 0.95 };
  pts[16] = { x: 0.6, y: 0.1, z: 0, visibility: 0.98 };
  pts[23] = { x: 0.4, y: 0.75, z: 0, visibility: 0.98 };
  pts[24] = { x: 0.6, y: 0.75, z: 0, visibility: 0.98 };
  return pts;
}

describe('Rust WebAssembly 3D Pose Biomechanics & 21-pt Hand Engine (Real .wasm Binary)', () => {
  beforeAll(async () => {
    const wasmPath = path.resolve(process.cwd(), 'public', 'wasm', 'drtech_pose_wasm.wasm');
    const bytes = fs.readFileSync(wasmPath);
    const loaded = await initRustPoseWasmFromBytes(bytes);
    expect(loaded).toBe(true);
  });

  it('loads drtech_pose_wasm SIMD128 v700, measures 180-deg arm ROM, and detects trunk lean / shrug', () => {
    expect(isRustPoseWasmReady()).toBe(true);
    expect(getRustPoseWasmVersion()).toBe(700);

    const overhead = buildPose33ArmOverhead();
    const bio = wasmAnalyzeArmBiomechanics3D(overhead, 'right', false)!;
    expect(bio.armElevationDeg).toBeGreaterThanOrEqual(178);
    expect(bio.rightElbowDeg).toBeGreaterThanOrEqual(178);
    expect(bio.trunkLeanAlert).toBe(false);
    expect(bio.shoulderHikeAlert).toBe(false);
    expect(evaluateCompensations(overhead, 'right', { elbowAngleDeg: bio.rightElbowDeg })).toHaveLength(0);

    const tilted = buildPose33ArmOverhead();
    tilted[11] = { ...tilted[11], x: 0.56 };
    tilted[12] = { ...tilted[12], x: 0.76, y: 0.32 };
    const alerts = evaluateCompensations(tilted, 'right', { elbowAngleDeg: 170 });
    expect(alerts.some((a) => a.type === 'trunk_lean')).toBe(true);
    expect(alerts.some((a) => a.type === 'scapular_hiking')).toBe(true);
  });

  it('smooths 33-pt pose jitter via vectorized Rust One-Euro bank and locks elderly subject', () => {
    const filter = new ClinicalOneEuroLandmarkFilter(1.8, 16.0, 1.0);
    const base = buildPose33ArmOverhead();
    const f1 = filter.filterLandmarks(base, 100);
    expect(f1[16].x).toBeCloseTo(0.6, 3);

    const jittered = buildPose33ArmOverhead();
    jittered[16] = { ...jittered[16], x: 0.68 };
    const f2 = filter.filterLandmarks(jittered, 116);
    expect(f2[16].x).toBeGreaterThan(0.6);
    expect(f2[16].x).toBeLessThan(0.68);

    // Subject lock picks centered patient (index 1) over passer-by at edge (index 0)
    const passerBy = buildPose33ArmOverhead().map((p) => ({ ...p, x: p.x - 0.35 }));
    const chosen = wasmSelectLockedSubject([passerBy, base], { cx: 0.5, cy: 0.45, scale: 0.2 });
    expect(chosen).toBe(1);
  });

  it('detects 21-pt hand open vs thumb-index pinch in Rust WASM', () => {
    const hand = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
    hand[0] = { x: 0.5, y: 0.8, z: 0 };
    hand[5] = { x: 0.44, y: 0.6, z: 0 };
    hand[9] = { x: 0.5, y: 0.58, z: 0 };
    hand[13] = { x: 0.56, y: 0.6, z: 0 };
    hand[17] = { x: 0.61, y: 0.63, z: 0 };
    hand[4] = { x: 0.32, y: 0.55, z: 0 };
    hand[8] = { x: 0.42, y: 0.36, z: 0 };
    hand[12] = { x: 0.5, y: 0.34, z: 0 };
    hand[16] = { x: 0.58, y: 0.37, z: 0 };
    hand[20] = { x: 0.65, y: 0.42, z: 0 };

    const open = wasmAnalyzeHand21(hand)!;
    expect(open.isHandOpen).toBe(true);
    expect(open.isPinching).toBe(false);

    hand[4] = { x: 0.43, y: 0.37, z: 0 };
    const pinched = wasmAnalyzeHand21(hand)!;
    expect(pinched.isPinching).toBe(true);
  });

  it('runs v3.0 Predictive 3D Kalman Extrapolator, Arm-Identity Anti-Swap, and Full 15-Exercise Solver', () => {
    // 1. Predictive 3D Kalman look-ahead eliminates camera lag during upward arm raise
    const kf = new RustPoseKalmanPredictor(33, 18.0, 0.002);
    let predicted: PoseLandmark[] | null = null;
    let lastRawY = 0.7;
    for (let step = 0; step < 8; step += 1) {
      const frame = buildPose33ArmOverhead();
      lastRawY = 0.7 - step * 0.015;
      frame[16] = { ...frame[16], y: lastRawY };
      predicted = kf.predict(frame, step * 16, 25);
    }
    expect(predicted).not.toBeNull();
    expect(predicted![16].y).toBeLessThan(lastRawY);
    kf.dispose();

    // 2. Arm-Identity Anti-Swap Stabilizer catches MediaPipe L/R flip seamlessly
    const prev = buildPose33ArmOverhead();
    const swapped = prev.map((p) => ({ ...p }));
    [swapped[13], swapped[14]] = [swapped[14], swapped[13]];
    [swapped[15], swapped[16]] = [swapped[16], swapped[15]];

    const directSwap = wasmStabilizeArmIdentity(swapped, prev)!;
    expect(directSwap.swappedElbows).toBe(true);
    expect(directSwap.swappedWrists).toBe(true);
    expect(directSwap.landmarks[16].x).toBeCloseTo(prev[16].x, 4);

    // Transparent acceleration via stabilizeArmIdentity
    const viaApp = stabilizeArmIdentity(swapped, prev);
    expect(viaApp[16].x).toBeCloseTo(prev[16].x, 4);
    expect(viaApp[15].x).toBeCloseTo(prev[15].x, 4);

    // 3. Full 15-Exercise Elderly Biomechanics Solver: 8 arm exercises targeting 180 deg + 7 clinical
    const pose = buildPose33ArmOverhead();
    pose[0] = { x: 0.5, y: 0.25, z: 0, visibility: 0.99 };
    pose[7] = { x: 0.44, y: 0.25, z: 0, visibility: 0.98 };
    pose[8] = { x: 0.56, y: 0.25, z: 0, visibility: 0.98 };

    const codes = Object.keys(ELDERLY_EXERCISE_15_IDS);
    expect(codes).toHaveLength(15);
    let arm180Count = 0;
    for (const code of codes) {
      const rep = wasmSolveElderlyExercise15(pose, code, 'right')!;
      expect(rep).not.toBeNull();
      if (rep.isArm180) {
        expect(rep.targetRomDeg).toBe(180);
        arm180Count += 1;
      }
    }
    expect(arm180Count).toBe(8);

    const flexRep = wasmSolveElderlyExercise15(pose, 'ELDERLY_SH_FLEX_RIGHT', 'right')!;
    expect(flexRep.measuredDeg).toBeGreaterThanOrEqual(178);
    expect(flexRep.completionPct).toBeGreaterThanOrEqual(98);
    expect(flexRep.formValid).toBe(true);

    // MOPH_NECK_TURN check
    pose[0] = { ...pose[0], x: 0.55 };
    const neckTurn = wasmSolveElderlyExercise15(pose, 'MOPH_NECK_TURN', 'both')!;
    expect(neckTurn.targetRomDeg).toBe(50);
    expect(neckTurn.measuredDeg).toBeGreaterThanOrEqual(40);
  });

  it('runs v4.0 Clinical Biomechanics Analytics: 4-12 Hz Tremor FFT, Smoothness LDLJ & Fatigue Asymmetry', () => {
    const tremorTracker = new RustClinicalMotionTracker(180);
    const smoothTracker = new RustClinicalMotionTracker(180);

    for (let i = 0; i < 90; i += 1) {
      const ts = i * 33.33;
      const t = ts * 0.001;
      const u = t / 3.0;
      const baseDeg = 180 * (10 * u ** 3 - 15 * u ** 4 + 6 * u ** 5);
      const tremor = 3.2 * Math.sin(2 * Math.PI * 5.5 * t);
      tremorTracker.pushAngleSample(baseDeg + tremor, ts);
      smoothTracker.pushAngleSample(baseDeg, ts);
    }

    const tremorRep = tremorTracker.evaluateTremor(1.0)!;
    expect(tremorRep.tremorDetected).toBe(true);
    expect(Math.abs(tremorRep.peakTremorHz - 5.5)).toBeLessThanOrEqual(0.5);

    const cleanRep = smoothTracker.evaluateTremor(1.0)!;
    expect(cleanRep.tremorDetected).toBe(false);

    const smoothMetrics = smoothTracker.evaluateSmoothness()!;
    const jerkyMetrics = tremorTracker.evaluateSmoothness()!;
    expect(smoothMetrics.smoothnessScore0To100).toBeGreaterThan(jerkyMetrics.smoothnessScore0To100 + 20);

    // Record 6 progressively fatiguing reps
    const repData = [
      { maxRomDeg: 174, durationSec: 3.0, trunkTiltDeg: 3, smoothness0To100: 88 },
      { maxRomDeg: 172, durationSec: 3.1, trunkTiltDeg: 3.5, smoothness0To100: 86 },
      { maxRomDeg: 168, durationSec: 3.4, trunkTiltDeg: 5, smoothness0To100: 82 },
      { maxRomDeg: 152, durationSec: 4.1, trunkTiltDeg: 8.5, smoothness0To100: 70 },
      { maxRomDeg: 144, durationSec: 4.5, trunkTiltDeg: 10.5, smoothness0To100: 62 },
      { maxRomDeg: 136, durationSec: 4.9, trunkTiltDeg: 12, smoothness0To100: 56 },
    ];
    for (const r of repData) tremorTracker.recordCompletedRep(r);

    const fatigue = tremorTracker.evaluateFatigue(170, 127.5)!;
    expect(fatigue.asymmetryPct).toBeCloseTo(25, 0);
    expect(fatigue.fatigueDrift0To100).toBeGreaterThanOrEqual(45);
    expect(fatigue.romDropDeg).toBeGreaterThanOrEqual(25);
    expect(fatigue.restRecommended).toBe(true);
  });

  it('runs v5.0 Elderly Rapid Vertical-Drop / Fall Safety Guard detecting sudden fall and ignoring calm sitting', () => {
    const guard = new RustFallSafetyGuard();
    try {
      const makePoseAtY = (shY: number, noseY: number): PoseLandmark[] => {
        const pts = buildPose33ArmOverhead();
        pts[0] = { x: 0.5, y: noseY, z: 0, visibility: 0.98 };
        pts[11] = { x: 0.4, y: shY, z: 0, visibility: 0.98 };
        pts[12] = { x: 0.6, y: shY, z: 0, visibility: 0.98 };
        pts[23] = { x: 0.4, y: shY + 0.3, z: 0, visibility: 0.98 };
        pts[24] = { x: 0.6, y: shY + 0.3, z: 0, visibility: 0.98 };
        return pts;
      };

      // Calm seated elderly frames
      for (let i = 0; i < 6; i += 1) {
        const rep = guard.step(makePoseAtY(0.42 + i * 0.001, 0.28 + i * 0.001), 1000 + i * 33)!;
        expect(rep.rapidVerticalDropDetected).toBe(false);
        expect(rep.fallRisk01).toBeLessThan(0.25);
      }

      // Sudden rapid vertical collapse (chair slip / fainting)
      let triggered = false;
      for (let i = 1; i <= 5; i += 1) {
        const drop = i * 0.032;
        const rep = guard.step(makePoseAtY(0.425 + drop, 0.285 + drop * 1.15), 1200 + i * 33)!;
        if (rep.rapidVerticalDropDetected) triggered = true;
      }
      expect(triggered).toBe(true);
    } finally {
      guard.dispose();
    }
  });

  it('runs v6.0 RustRealtimePoseTracker with zero-lag phase lead, 60FPS sub-frame extrapolation, and zero overshoot on stop', () => {
    const tracker = new RustRealtimePoseTracker(33, 3.6, 48.0, 0.036);
    const legacy = new ClinicalOneEuroLandmarkFilter(1.8, 16.0, 1.0);
    try {
      // 1. Stationary micro-tremor remains damped without noise amplification
      let lastStillY = 0.6;
      for (let i = 0; i < 10; i += 1) {
        const frame = buildPose33ArmOverhead();
        frame[16] = { ...frame[16], y: 0.6 + (i % 2 === 0 ? 0.0012 : -0.0012) };
        const out = tracker.update(frame, i * 33.3, 28);
        lastStillY = out[16].y;
      }
      expect(Math.abs(lastStillY - 0.6)).toBeLessThan(0.0016);

      // 2. Active arm raise at 30FPS: Realtime tracker leads camera frame to cancel inference lag,
      //    while legacy One-Euro drags behind.
      let rtY = 0.6;
      let legacyY = 0.6;
      let lastRawY = 0.6;
      for (let i = 10; i < 20; i += 1) {
        const ts = i * 33.3;
        lastRawY = 0.6 - (i - 9) * 0.018;
        const frame = buildPose33ArmOverhead();
        frame[16] = { ...frame[16], y: lastRawY };
        const rtOut = tracker.update(frame, ts, 28);
        const legOut = legacy.filterLandmarks(frame, ts);
        rtY = rtOut[16].y;
        legacyY = legOut[16].y;
      }
      expect(rtY).toBeLessThan(lastRawY);
      expect(legacyY).toBeGreaterThan(lastRawY);

      // 3. Intermediate 60FPS sub-frame extrapolate smoothly advances wrist & honors visibility=0 mask
      const maskFrame = buildPose33ArmOverhead();
      maskFrame[15] = { ...maskFrame[15], visibility: 0 };
      const sub = tracker.extrapolate(19 * 33.3 + 16.6, maskFrame)!;
      expect(sub).not.toBeNull();
      expect(sub[16].y).toBeLessThan(rtY);
      expect(rtY - sub[16].y).toBeLessThan(0.025);
      expect(sub[15].visibility).toBe(0);

      // 4. Sudden stop triggers reversal brake with zero overshoot
      let settledY = rtY;
      for (let i = 20; i < 24; i += 1) {
        const frame = buildPose33ArmOverhead();
        frame[16] = { ...frame[16], y: lastRawY };
        settledY = tracker.update(frame, i * 33.3, 28)[16].y;
      }
      expect(Math.abs(settledY - lastRawY)).toBeLessThan(0.004);
    } finally {
      tracker.dispose();
    }
  });

  it('runs v7.0 Rust Adaptive Perf Governor, Standby Wave Mesh, Skeleton Screen Projector & 2-Hand Detector', () => {
    const gov = new RustPerformanceGovernor();
    try {
      const lowSpec = gov.step(46, 14, { cores: 2, memoryGb: 4 });
      expect(lowSpec.acceleratedByRustWasm).toBe(true);
      expect(lowSpec.tier).toBe('ECO_SAVER');
      expect(lowSpec.aiStride).toBe(2);
      expect(lowSpec.recommendedDpr).toBe(1);
      expect(lowSpec.ecoBlurOff).toBe(true);

      const ultra = gov.setModePreference('ultra');
      expect(ultra.tier).toBe('ULTRA');
      expect(ultra.aiStride).toBe(1);
    } finally {
      gov.dispose();
    }

    const waveBuf = new Float32Array((12 + 6) * 48);
    const mesh = wasmComputeStandbyWaveMesh(1.5, 420, 220, 48, 12, 6, waveBuf);
    expect(mesh).not.toBeNull();
    expect(mesh!.length).toBe(18 * 48);
    expect(Number.isFinite(mesh![0])).toBe(true);

    const pose = buildPose33ArmOverhead();
    const proj = wasmProjectSkeletonScreen(pose, 640, 480, 640, 480, true);
    expect(proj).not.toBeNull();
    expect(proj!.length).toBe(33 * 3);
    expect(proj![12 * 3]).toBeCloseTo(256, 1);

    const bothUp = buildPose33ArmOverhead();
    bothUp[15] = { ...bothUp[15], y: 0.12 };
    const hands = wasmEvaluateStandbyTwoHands(bothUp, false, false)!;
    expect(hands.leftRaised).toBe(true);
    expect(hands.rightRaised).toBe(true);
    expect(hands.bothRaised).toBe(true);
  });
});

