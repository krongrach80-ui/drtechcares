import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  ClinicalHandOneEuroFilter,
  ClinicalOneEuroLandmarkFilter,
  ELDERLY_EXERCISE_15_IDS,
  RustByteTrackPatientLockHandle,
  RustClinicalMotionTracker,
  RustFallSafetyGuard,
  RustPoseKalmanPredictor,
  RustRealtimePoseTracker,
  RustRehabOwnerGuardHandle,
  computePoseTorsoCropNormalized,
  evaluateCompensations,
  getRustPoseWasmVersion,
  initRustPoseWasmFromBytes,
  isRustPoseWasmReady,
  solveElderlyClinicalJointBiomechanics,
  stabilizeArmIdentity,
  wasmAnalyzeArmBiomechanics3D,
  wasmAnalyzeHand21,
  wasmAnalyzeMotionSmoothness,
  wasmAnalyzeTremorFft,
  wasmComputeSingleRepRom,
  wasmEnhanceRehabFaceRgba,
  wasmExtractRehabTorsoSig48,
  wasmScoreRehabEmbeddingBank,
  wasmScoreRepAnglesBatch,
  wasmSelectLockedSubject,
  wasmSolveElderlyExercise15,
  wasmSolvePrecisionArmGoniometer,
  wasmStabilizeArmIdentity,
  wasmStepClinicalRomSmoother,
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

  it('loads drtech_pose_wasm SIMD128 v1000, measures 180-deg arm ROM, and detects trunk lean / shrug', () => {
    expect(isRustPoseWasmReady()).toBe(true);
    expect(getRustPoseWasmVersion()).toBe(1000);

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

  it('suppresses realistic +/-0.0055 MediaPipe stationary jitter and absorbs 1-frame teleport spikes in WASM', () => {
    const tracker = new RustRealtimePoseTracker(33, 1.15, 16.0, 0.022);
    try {
      const seed = buildPose33ArmOverhead();
      seed[16] = { ...seed[16], y: 0.6 };
      tracker.update(seed, 0, 18);

      let minY = Number.POSITIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;
      for (let i = 1; i <= 30; i += 1) {
        const frame = buildPose33ArmOverhead();
        frame[16] = { ...frame[16], y: 0.6 + (i % 2 === 0 ? 0.0055 : -0.0055) };
        const out = tracker.update(frame, i * 33.3, 18);
        if (i >= 6) {
          minY = Math.min(minY, out[16].y);
          maxY = Math.max(maxY, out[16].y);
        }
      }
      expect(maxY - minY).toBeLessThan(0.0022);

      // 1-frame teleport glitch (+0.20) is clamped/absorbed cleanly
      const spikeFrame = buildPose33ArmOverhead();
      spikeFrame[16] = { ...spikeFrame[16], y: 0.8 };
      const spikeOut = tracker.update(spikeFrame, 31 * 33.3, 18);
      expect(Math.abs(spikeOut[16].y - 0.6)).toBeLessThan(0.05);

      // Deliberate fast arm raise (0.60 -> 0.25 over 10 frames) still tracks cleanly
      let trackedY = spikeOut[16].y;
      for (let step = 1; step <= 10; step += 1) {
        const moveFrame = buildPose33ArmOverhead();
        moveFrame[16] = { ...moveFrame[16], y: 0.6 - step * 0.035 };
        trackedY = tracker.update(moveFrame, (31 + step) * 33.3, 18)[16].y;
      }
      expect(trackedY).toBeLessThan(0.32);
    } finally {
      tracker.dispose();
    }
  });

  it('runs v8.0 Rust Rehab Owner Continuity Engine: CLAHE shadow recovery, HSV torso lock, SIMD bank scoring & zero false lockouts mid-rep', () => {
    // 1. CLAHE + Shadow-Lift Gamma lifts backlit shadowed face pixels cleanly inside WASM memory
    const w = 64;
    const h = 64;
    const darkFace = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i += 1) {
      darkFace[i * 4] = 42;
      darkFace[i * 4 + 1] = 34;
      darkFace[i * 4 + 2] = 30;
      darkFace[i * 4 + 3] = 255;
    }
    const enhanceStats = wasmEnhanceRehabFaceRgba(darkFace, w, h)!;
    expect(enhanceStats).not.toBeNull();
    expect(enhanceStats.shadowBoostApplied).toBeGreaterThan(0.5);
    expect(darkFace[32 * w * 4]).toBeGreaterThan(65);

    // 2. Illumination-invariant HSV torso clothing signature: bright blue vs shadowed blue vs red jacket
    const makeSolidRgba = (r: number, g: number, b: number) => {
      const buf = new Uint8ClampedArray(w * h * 4);
      for (let i = 0; i < w * h; i += 1) {
        buf[i * 4] = r;
        buf[i * 4 + 1] = g;
        buf[i * 4 + 2] = b;
        buf[i * 4 + 3] = 255;
      }
      return buf;
    };
    const blueShirtSig = wasmExtractRehabTorsoSig48(makeSolidRgba(35, 110, 195), w, h, 0.2, 0.2, 0.6, 0.6)!;
    const shadowedBlueSig = wasmExtractRehabTorsoSig48(makeSolidRgba(20, 68, 125), w, h, 0.2, 0.2, 0.6, 0.6)!;
    const redJacketSig = wasmExtractRehabTorsoSig48(makeSolidRgba(200, 35, 35), w, h, 0.2, 0.2, 0.6, 0.6)!;
    expect(blueShirtSig).toHaveLength(48);
    expect(shadowedBlueSig).toHaveLength(48);
    expect(redJacketSig).toHaveLength(48);

    // 3. Vectorized SIMD128 embedding bank scorer
    const dim = 128;
    const refA = Array.from({ length: dim }, (_, i) => ((i % 7) * 0.12 + 0.05));
    const refB = Array.from({ length: dim }, (_, i) => (((i * 3 + 2) % 11) * 0.09 + 0.04));
    const bankScore = wasmScoreRehabEmbeddingBank(refB, [refA, refB])!;
    expect(bankScore.bestIndex).toBe(1);
    expect(bankScore.bestRawCosine).toBeGreaterThan(0.999);
    expect(bankScore.bestCenteredCosine).toBeGreaterThan(0.999);
    expect(bankScore.isRelu6).toBe(true);

    // 4. Stateful RustRehabOwnerGuardHandle:
    //    Owner at 3.1m distance raises BOTH arms to 153 deg casting shadows -> stays VERIFIED_OWNER with Rust Shield!
    //    Then a stranger wearing a red jacket swaps into the seat -> locks to UNAUTHORIZED_PERSON in 2 checks!
    const guard = new RustRehabOwnerGuardHandle(1000);
    try {
      const simBase = guard.updateTorsoSig(blueShirtSig, true);
      expect(simBase).toBeGreaterThan(0.95);
      const vInit = guard.step(
        {
          matchedOwner: true,
          keepAliveMatched: true,
          isClearImpostor: false,
          bestRawCosine: 0.90,
          bestCenteredCosine: 0.83,
          isRelu6: true,
          hasEvaluatedEmbedding: true,
          faceCount: 1,
          faceBox: { x: 0.44, y: 0.22, width: 0.12, height: 0.16 },
          torsoBhattacharyya: simBase,
          activeRomDeg: 10,
          armsNearOrAboveFace: false,
          posePersonCount: 1,
          poseTorsoCx: 0.5,
          poseTorsoCy: 0.55,
          poseShoulderWidth: 0.22,
          enrolledRawCosine: 0.90,
          enrolledCenteredCosine: 0.83,
        },
        1450,
      )!;
      expect(vInit.identityStatus).toBe('VERIFIED_OWNER');
      expect(vInit.canExercise).toBe(true);
      expect(vInit.allowDistanceAnchor).toBe(true);

      const simShadowed = guard.updateTorsoSig(shadowedBlueSig, false);
      expect(simShadowed).toBeGreaterThan(0.78);
      for (let repCheck = 1; repCheck <= 8; repCheck += 1) {
        const vMidRep = guard.step(
          {
            matchedOwner: false,
            keepAliveMatched: false,
            isClearImpostor: true,
            bestRawCosine: 0.72,
            bestCenteredCosine: 0.34,
            isRelu6: true,
            hasEvaluatedEmbedding: true,
            faceCount: 1,
            faceBox: { x: 0.44, y: 0.23, width: 0.12, height: 0.16 },
            torsoBhattacharyya: simShadowed,
            activeRomDeg: 153,
            armsNearOrAboveFace: true,
            posePersonCount: 1,
            poseTorsoCx: 0.5,
            poseTorsoCy: 0.54,
            poseShoulderWidth: 0.22,
          },
          1450 + repCheck * 450,
        )!;
        expect(vMidRep.identityStatus).toBe('VERIFIED_OWNER');
        expect(vMidRep.canExercise).toBe(true);
        expect(vMidRep.occlusionShieldActive).toBe(true);
        expect(vMidRep.acceleratedByRust).toBe(true);
      }

      // Real stranger swaps in with a red jacket -> locks out cleanly in 2 checks!
      const simStranger = guard.updateTorsoSig(redJacketSig, false);
      expect(simStranger).toBeLessThan(0.35);
      const vStranger1 = guard.step(
        {
          matchedOwner: false,
          keepAliveMatched: false,
          isClearImpostor: true,
          bestRawCosine: 0.68,
          bestCenteredCosine: 0.05,
          isRelu6: true,
          hasEvaluatedEmbedding: true,
          faceCount: 1,
          faceBox: { x: 0.46, y: 0.21, width: 0.14, height: 0.18 },
          torsoBhattacharyya: simStranger,
          activeRomDeg: 12,
          armsNearOrAboveFace: false,
          posePersonCount: 1,
          poseTorsoCx: 0.52,
          poseTorsoCy: 0.56,
          poseShoulderWidth: 0.24,
        },
        6000,
      )!;
      expect(vStranger1.seatSwapEvidence).toBeGreaterThanOrEqual(0.5);
      const vStranger2 = guard.step(
        {
          matchedOwner: false,
          keepAliveMatched: false,
          isClearImpostor: true,
          bestRawCosine: 0.67,
          bestCenteredCosine: 0.04,
          isRelu6: true,
          hasEvaluatedEmbedding: true,
          faceCount: 1,
          faceBox: { x: 0.46, y: 0.21, width: 0.14, height: 0.18 },
          torsoBhattacharyya: simStranger,
          activeRomDeg: 12,
          armsNearOrAboveFace: false,
          posePersonCount: 1,
          poseTorsoCx: 0.52,
          poseTorsoCy: 0.56,
          poseShoulderWidth: 0.24,
        },
        6450,
      )!;
      expect(vStranger2.identityStatus).toBe('UNAUTHORIZED_PERSON');
      expect(vStranger2.canExercise).toBe(false);

      // 5. Real owner returns at 3.1m distance (face_w = 0.20, blue shirt back on) -> auto-recovers in 2 keep-alive checks!
      const simReturn = guard.updateTorsoSig(blueShirtSig, false);
      expect(simReturn).toBeGreaterThan(0.9);
      const vRec1 = guard.step(
        {
          matchedOwner: false,
          keepAliveMatched: true,
          isClearImpostor: false,
          bestRawCosine: 0.80,
          bestCenteredCosine: 0.63,
          isRelu6: true,
          hasEvaluatedEmbedding: true,
          faceCount: 1,
          faceBox: { x: 0.40, y: 0.21, width: 0.20, height: 0.25 },
          torsoBhattacharyya: simReturn,
          activeRomDeg: 10,
          armsNearOrAboveFace: false,
          posePersonCount: 1,
          poseTorsoCx: 0.5,
          poseTorsoCy: 0.55,
          poseShoulderWidth: 0.22,
          enrolledRawCosine: 0.80,
          enrolledCenteredCosine: 0.63,
        },
        7000,
      )!;
      expect(vRec1.identityStatus).toBe('UNAUTHORIZED_PERSON');
      const vRec2 = guard.step(
        {
          matchedOwner: false,
          keepAliveMatched: true,
          isClearImpostor: false,
          bestRawCosine: 0.81,
          bestCenteredCosine: 0.64,
          isRelu6: true,
          hasEvaluatedEmbedding: true,
          faceCount: 1,
          faceBox: { x: 0.40, y: 0.21, width: 0.20, height: 0.25 },
          torsoBhattacharyya: simReturn,
          activeRomDeg: 10,
          armsNearOrAboveFace: false,
          posePersonCount: 1,
          poseTorsoCx: 0.5,
          poseTorsoCy: 0.55,
          poseShoulderWidth: 0.22,
          enrolledRawCosine: 0.81,
          enrolledCenteredCosine: 0.64,
        },
        7450,
      )!;
      expect(vRec2.identityStatus).toBe('VERIFIED_OWNER');
      expect(vRec2.canExercise).toBe(true);

      // 6. Owner rests for 15 continuous checks (~6.75s) at 3.1m with arms down and backlit/lanyard shadow
      //    (torso_sim = 0.62, centered = 0.36) -> NEVER expires into false lockout!
      for (let restTick = 1; restTick <= 15; restTick += 1) {
        const vRest = guard.step(
          {
            matchedOwner: false,
            keepAliveMatched: false,
            isClearImpostor: true,
            bestRawCosine: 0.75,
            bestCenteredCosine: 0.36,
            isRelu6: true,
            hasEvaluatedEmbedding: true,
            faceCount: 1,
            faceBox: { x: 0.40, y: 0.21, width: 0.20, height: 0.25 },
            torsoBhattacharyya: 0.62,
            activeRomDeg: 8,
            armsNearOrAboveFace: false,
            posePersonCount: 1,
            poseTorsoCx: 0.5,
            poseTorsoCy: 0.55,
            poseShoulderWidth: 0.22,
          },
          7450 + restTick * 450,
        )!;
        expect(vRest.identityStatus).toBe('VERIFIED_OWNER');
        expect(vRest.canExercise).toBe(true);
        expect(vRest.occlusionShieldActive).toBe(true);
      }
    } finally {
      guard.dispose();
    }
  });

  it('runs v8.2 Rust Precision Goniometer: exact 0 deg, 90 deg half-body (portrait & landscape), 160 deg, 180 deg hands-touching-overhead & per-rep batch scoring', () => {
    const buildBilateralAbductionPose = (
      angleDeg: number,
      aspect: number,
      inwardOverheadDeg = 0,
    ): PoseLandmark[] => {
      const pts: PoseLandmark[] = Array.from({ length: 33 }, () => ({
        x: 0.5,
        y: 0.5,
        z: 0,
        visibility: 0.98,
      }));
      pts[0] = { x: 0.5, y: 0.34, z: 0, visibility: 0.99 };
      pts[11] = { x: 0.63, y: 0.44, z: 0, visibility: 0.99 }; // left shoulder
      pts[12] = { x: 0.37, y: 0.44, z: 0, visibility: 0.99 }; // right shoulder
      pts[23] = { x: 0.61, y: 0.72, z: 0, visibility: 0.99 }; // left hip
      pts[24] = { x: 0.39, y: 0.72, z: 0, visibility: 0.99 }; // right hip

      const rad = ((angleDeg + inwardOverheadDeg) * Math.PI) / 180;
      const upperLen = 0.14;
      const fullLen = 0.28;
      // Left arm (+outward = +x), Right arm (+outward = -x)
      const dxEl = (Math.sin(rad) * upperLen) / aspect;
      const dyEl = Math.cos(rad) * upperLen;
      const dxWr = (Math.sin(rad) * fullLen) / aspect;
      const dyWr = Math.cos(rad) * fullLen;

      pts[13] = { x: pts[11].x + dxEl, y: pts[11].y + dyEl, z: 0, visibility: 0.99 };
      pts[15] = { x: pts[11].x + dxWr, y: pts[11].y + dyWr, z: 0, visibility: 0.99 };
      pts[14] = { x: pts[12].x - dxEl, y: pts[12].y + dyEl, z: 0, visibility: 0.99 };
      pts[16] = { x: pts[12].x - dxWr, y: pts[12].y + dyWr, z: 0, visibility: 0.99 };
      return pts;
    };

    // 1. Resting straight down = 0.0 deg
    const restPose = buildBilateralAbductionPose(0, 1.778);
    const restRes = wasmSolvePrecisionArmGoniometer(restPose, null, 1.778, 'abduction')!;
    expect(restRes.acceleratedByRust).toBe(true);
    expect(restRes.leftAbductionDeg).toBeLessThanOrEqual(1.0);
    expect(restRes.rightAbductionDeg).toBeLessThanOrEqual(1.0);

    // 2. Exact 90.0 deg half-body horizontal on BOTH portrait (9:16) and landscape (16:9),
    //    even with noisy monocular worldLandmarks Z/Y drift!
    const noisyWorld90: PoseLandmark[] = Array.from({ length: 33 }, () => ({
      x: 0,
      y: 0,
      z: 0,
      visibility: 0.95,
    }));
    noisyWorld90[11] = { x: 0.18, y: -0.25, z: 0, visibility: 0.99 };
    noisyWorld90[12] = { x: -0.18, y: -0.25, z: 0, visibility: 0.99 };
    noisyWorld90[23] = { x: 0.15, y: 0.15, z: 0, visibility: 0.99 };
    noisyWorld90[24] = { x: -0.15, y: 0.15, z: 0, visibility: 0.99 };
    noisyWorld90[13] = { x: 0.42, y: -0.17, z: -0.12, visibility: 0.99 };
    noisyWorld90[15] = { x: 0.65, y: -0.10, z: -0.20, visibility: 0.99 };
    noisyWorld90[14] = { x: -0.42, y: -0.17, z: -0.12, visibility: 0.99 };
    noisyWorld90[16] = { x: -0.65, y: -0.10, z: -0.20, visibility: 0.99 };

    for (const aspect of [0.5625, 1.333, 1.778]) {
      const halfBody90 = buildBilateralAbductionPose(90, aspect);
      const res90 = wasmSolvePrecisionArmGoniometer(halfBody90, noisyWorld90, aspect, 'abduction')!;
      expect(res90.leftAbductionDeg).toBeGreaterThanOrEqual(89.5);
      expect(res90.leftAbductionDeg).toBeLessThanOrEqual(90.5);
      expect(res90.rightAbductionDeg).toBeGreaterThanOrEqual(89.5);
      expect(res90.rightAbductionDeg).toBeLessThanOrEqual(90.5);
    }

    // 3. Exact 160.0 deg wide-V (must NOT inflate prematurely to 180 deg)
    const wide160 = buildBilateralAbductionPose(160, 0.5625);
    const res160 = wasmSolvePrecisionArmGoniometer(wide160, null, 0.5625, 'abduction')!;
    expect(res160.leftAbductionDeg).toBeGreaterThanOrEqual(159.0);
    expect(res160.leftAbductionDeg).toBeLessThanOrEqual(161.0);
    expect(res160.rightAbductionDeg).toBeGreaterThanOrEqual(159.0);
    expect(res160.rightAbductionDeg).toBeLessThanOrEqual(161.0);

    // 4. Exact 180.0 deg with BOTH hands touching/converging 11 deg medially above the head
    //    (exact user photo geometry + monocular world forward-Z noise that previously read 169.3 deg!)
    const handsTouching180 = buildBilateralAbductionPose(180, 0.5625, 11);
    const noisyWorldOverhead: PoseLandmark[] = Array.from({ length: 33 }, () => ({
      x: 0,
      y: 0,
      z: 0,
      visibility: 0.95,
    }));
    noisyWorldOverhead[11] = { x: 0.18, y: -0.25, z: 0, visibility: 0.99 };
    noisyWorldOverhead[12] = { x: -0.18, y: -0.25, z: 0, visibility: 0.99 };
    noisyWorldOverhead[23] = { x: 0.15, y: 0.15, z: 0, visibility: 0.99 };
    noisyWorldOverhead[24] = { x: -0.15, y: 0.15, z: 0, visibility: 0.99 };
    noisyWorldOverhead[13] = { x: 0.15, y: -0.53, z: -0.11, visibility: 0.99 };
    noisyWorldOverhead[15] = { x: 0.04, y: -0.80, z: -0.16, visibility: 0.99 };
    noisyWorldOverhead[14] = { x: -0.15, y: -0.53, z: -0.11, visibility: 0.99 };
    noisyWorldOverhead[16] = { x: -0.04, y: -0.80, z: -0.16, visibility: 0.99 };

    const res180 = wasmSolvePrecisionArmGoniometer(
      handsTouching180,
      noisyWorldOverhead,
      0.5625,
      'abduction',
    )!;
    expect(res180.leftAbductionDeg).toBe(180);
    expect(res180.rightAbductionDeg).toBe(180);

    // End-to-end via solveElderlyClinicalJointBiomechanics (BOTH abduction): reads exact 180.0 deg!
    const solvedBoth180 = solveElderlyClinicalJointBiomechanics({
      landmarks: handsTouching180,
      worldLandmarks: noisyWorldOverhead,
      targetJoint: 'right_shoulder',
      exerciseSide: 'BOTH',
      expectedPlane: 'abduction',
      jointMode: 'default',
      targetRomDeg: 180,
      videoAspect: 0.5625,
    });
    expect(solvedBoth180.wrongPlaneRaised).toBe(false);
    expect(solvedBoth180.romDeg).toBe(180);
    expect(solvedBoth180.leftArmRom).toBe(180);
    expect(solvedBoth180.rightArmRom).toBe(180);

    // 5. Rust WASM per-rep statistical scorer: Rep 1=160 (with 1-frame 180 spike), Rep 2=180 -> 170.0 deg / 9.4
    const rep1 = wasmComputeSingleRepRom([158, 159.5, 160, 160.2, 160, 160.1, 159.9, 180])!;
    expect(rep1).toBeGreaterThanOrEqual(159.5);
    expect(rep1).toBeLessThanOrEqual(160.5);

    const batch = wasmScoreRepAnglesBatch([160, 180], 180, 2)!;
    expect(batch.acceleratedByRust).toBe(true);
    expect(batch.avgRomDeg).toBe(170);
    expect(batch.maxRomDeg).toBe(180);
    expect(batch.minRomDeg).toBe(160);
    expect(batch.romAchievementPct).toBe(94.4);
    expect(batch.detailedScoreOutOf10).toBe(9.4);
    expect(batch.accuracyPercent).toBe(94);
    expect(batch.mahidolScore0To6).toBe(5);
  });

  it('runs v9.0 Rust WASM true-180 goniometer & boundary-exact smoother across real webcam overhead flexion, parallel ears, cropped-hip portrait, top-border clip, and bilateral raise', () => {
    const mkBlank = (): PoseLandmark[] =>
      Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0.95 }));

    // 1. Real seated 16:9 adult raising arms straight overhead beside ears (el ~166 deg, wr ~173 deg)
    //    with heavy monocular MediaPipe worldLandmarks forward-Z noise (wdz = -0.13m..-0.22m)
    const realOverhead = mkBlank();
    realOverhead[0] = { x: 0.5, y: 0.28, z: 0, visibility: 0.99 };
    realOverhead[11] = { x: 0.59, y: 0.44, z: 0, visibility: 0.99 };
    realOverhead[12] = { x: 0.41, y: 0.44, z: 0, visibility: 0.99 };
    realOverhead[23] = { x: 0.57, y: 0.78, z: 0, visibility: 0.99 };
    realOverhead[24] = { x: 0.43, y: 0.78, z: 0, visibility: 0.99 };
    realOverhead[13] = { x: 0.618, y: 0.25, z: -0.05, visibility: 0.98 };
    realOverhead[15] = { x: 0.616, y: 0.08, z: -0.08, visibility: 0.98 };
    realOverhead[14] = { x: 0.382, y: 0.25, z: -0.05, visibility: 0.98 };
    realOverhead[16] = { x: 0.384, y: 0.08, z: -0.08, visibility: 0.98 };

    const biasedWorld = mkBlank().map(() => ({ x: 0, y: 0, z: 0, visibility: 0.95 }));
    biasedWorld[11] = { x: 0.18, y: -0.25, z: 0, visibility: 0.99 };
    biasedWorld[12] = { x: -0.18, y: -0.25, z: 0, visibility: 0.99 };
    biasedWorld[23] = { x: 0.15, y: 0.15, z: 0, visibility: 0.99 };
    biasedWorld[24] = { x: -0.15, y: 0.15, z: 0, visibility: 0.99 };
    biasedWorld[13] = { x: 0.22, y: -0.52, z: -0.13, visibility: 0.98 };
    biasedWorld[15] = { x: 0.2, y: -0.78, z: -0.22, visibility: 0.98 };
    biasedWorld[14] = { x: -0.22, y: -0.52, z: -0.13, visibility: 0.98 };
    biasedWorld[16] = { x: -0.2, y: -0.78, z: -0.22, visibility: 0.98 };

    // Single-arm RIGHT forward flexion (left arm resting down) MUST hit true 180.0 deg despite monocular Z bias
    const rightOnlyOverhead = realOverhead.map((p) => ({ ...p }));
    rightOnlyOverhead[13] = { x: 0.6, y: 0.62, z: 0, visibility: 0.98 };
    rightOnlyOverhead[15] = { x: 0.6, y: 0.78, z: 0, visibility: 0.98 };
    const rightOnlyWorld = biasedWorld.map((p) => ({ ...p }));
    rightOnlyWorld[13] = { x: 0.19, y: 0.02, z: 0, visibility: 0.98 };
    rightOnlyWorld[15] = { x: 0.19, y: 0.28, z: 0, visibility: 0.98 };
    const flexSolved = solveElderlyClinicalJointBiomechanics({
      landmarks: rightOnlyOverhead,
      worldLandmarks: rightOnlyWorld,
      targetJoint: 'right_shoulder',
      exerciseSide: 'RIGHT',
      expectedPlane: 'flexion',
      jointMode: 'default',
      targetRomDeg: 180,
      videoAspect: 1.7778,
    });
    expect(flexSolved.wrongSideRaised).toBe(false);
    expect(flexSolved.wrongPlaneRaised).toBe(false);
    expect(flexSolved.romDeg).toBe(180);

    const bilateralSolved = solveElderlyClinicalJointBiomechanics({
      landmarks: realOverhead,
      worldLandmarks: biasedWorld,
      targetJoint: 'right_shoulder',
      exerciseSide: 'BOTH',
      expectedPlane: 'any',
      jointMode: 'bilateral_raise',
      targetRomDeg: 180,
      videoAspect: 1.7778,
    });
    expect(bilateralSolved.romDeg).toBe(180);

    // 2. Portrait 9:16 seated with hips off-screen (cropped hips)
    const portraitCropped = mkBlank();
    portraitCropped[0] = { x: 0.5, y: 0.42, z: 0, visibility: 0.99 };
    portraitCropped[11] = { x: 0.68, y: 0.58, z: 0, visibility: 0.99 };
    portraitCropped[12] = { x: 0.32, y: 0.58, z: 0, visibility: 0.99 };
    portraitCropped[23] = { x: 0.65, y: 0.99, z: 0, visibility: 0.05 };
    portraitCropped[24] = { x: 0.35, y: 0.99, z: 0, visibility: 0.05 };
    portraitCropped[13] = { x: 0.72, y: 0.43, z: -0.04, visibility: 0.98 };
    portraitCropped[15] = { x: 0.7, y: 0.28, z: -0.06, visibility: 0.98 };
    portraitCropped[14] = { x: 0.28, y: 0.43, z: -0.04, visibility: 0.98 };
    portraitCropped[16] = { x: 0.3, y: 0.28, z: -0.06, visibility: 0.98 };

    const portraitRes = wasmSolvePrecisionArmGoniometer(portraitCropped, null, 0.5625, 'flexion')!;
    expect(portraitRes.leftFlexionDeg).toBeGreaterThanOrEqual(178);
    expect(portraitRes.rightFlexionDeg).toBeGreaterThanOrEqual(178);

    // 3. Top-border clipped wrist overhead (hand exits top of webcam at y=0.02)
    const clippedTop = realOverhead.map((p) => ({ ...p }));
    clippedTop[13] = { x: 0.61, y: 0.24, z: -0.04, visibility: 0.98 };
    clippedTop[15] = { x: 0.58, y: 0.02, z: -0.09, visibility: 0.45 };
    clippedTop[14] = { x: 0.39, y: 0.24, z: -0.04, visibility: 0.98 };
    clippedTop[16] = { x: 0.42, y: 0.02, z: -0.09, visibility: 0.45 };
    const clipRes = wasmSolvePrecisionArmGoniometer(clippedTop, biasedWorld, 1.7778, 'flexion')!;
    expect(clipRes.leftFlexionDeg).toBeGreaterThanOrEqual(179);
    expect(clipRes.rightFlexionDeg).toBeGreaterThanOrEqual(179);

    // 4. Rust WASM boundary-exact ROM smoother snaps 179.7 -> 180.0 and 0.3 -> 0.0 cleanly
    expect(wasmStepClinicalRomSmoother(179.7, 180, 16.7)).toBe(180);
    expect(wasmStepClinicalRomSmoother(0.3, 0, 16.7)).toBe(0);
    expect(wasmStepClinicalRomSmoother(null, 90, 16.7)).toBe(90);
  });

  it('v10.0 Mini-ByteTrack locks patient through bystander entry, occlusion crossing, Stage-2 rescue, and owner face anchor', () => {
    const mkPersonPose = (cx: number, cy: number, halfSpan: number, vis: number): PoseLandmark[] => {
      const pts: PoseLandmark[] = Array.from({ length: 33 }, () => ({
        x: cx,
        y: cy,
        z: 0,
        visibility: vis,
      }));
      pts[0] = { x: cx, y: cy - 0.14, z: 0, visibility: vis };
      pts[11] = { x: cx - halfSpan, y: cy - 0.02, z: 0, visibility: vis };
      pts[12] = { x: cx + halfSpan, y: cy - 0.02, z: 0, visibility: vis };
      pts[13] = { x: cx - halfSpan - 0.03, y: cy + 0.08, z: 0, visibility: vis };
      pts[14] = { x: cx + halfSpan + 0.03, y: cy + 0.08, z: 0, visibility: vis };
      pts[23] = { x: cx - halfSpan * 0.85, y: cy + 0.2, z: 0, visibility: vis };
      pts[24] = { x: cx + halfSpan * 0.85, y: cy + 0.2, z: 0, visibility: vis };
      return pts;
    };

    const mkSig48 = (primaryHueBin: number, secondarySatBin: number): Float32Array => {
      const sig = new Float32Array(48);
      sig[primaryHueBin] = 0.72;
      sig[(primaryHueBin + 1) % 24] = 0.18;
      sig[24 + secondarySatBin] = 0.1;
      return sig;
    };

    const patientPose = mkPersonPose(0.5, 0.5, 0.09, 0.94);
    const patientSig = mkSig48(14, 7); // teal shirt
    const bystanderSig = mkSig48(2, 10); // red/orange shirt

    // Verify torso crop helper generates valid normalized ROI for Rust 48-D extractor
    const crop = computePoseTorsoCropNormalized(patientPose);
    expect(crop).not.toBeNull();
    expect(crop!.rw).toBeGreaterThan(0.1);
    expect(crop!.rh).toBeGreaterThan(0.12);

    const tracker = new RustByteTrackPatientLockHandle();
    try {
      // Phase 1: Patient alone for 6 frames -> establishes track lock #1 + 48-D torso Re-ID
      let res = tracker.step([patientPose], { candidateTorsoSigs48: [patientSig], tsMs: 0 });
      for (let f = 1; f <= 5; f += 1) {
        res = tracker.step([patientPose], {
          candidateTorsoSigs48: [patientSig],
          tsMs: f * 33,
        });
      }
      expect(res.acceleratedByRust).toBe(true);
      expect(res.lockedTrackId).toBe(1);
      expect(res.matchedPoseIndex).toBe(0);
      expect(res.isCoasting).toBe(false);
      expect(res.bystandersIgnoredCount).toBe(0);

      // Phase 2: Nurse walks into frame at index 0, shifting patient to index 1!
      const nurseLeft = mkPersonPose(0.24, 0.5, 0.09, 0.96);
      res = tracker.step([nurseLeft, patientPose], {
        candidateTorsoSigs48: [bystanderSig, patientSig],
        tsMs: 200,
      });
      expect(res.acceleratedByRust).toBe(true);
      expect(res.lockedTrackId).toBe(1);
      expect(res.matchedPoseIndex).toBe(1);
      expect(res.bystandersIgnoredCount).toBe(1);
      expect(res.reidSimilarity).toBeGreaterThan(0.85);

      // Phase 3: Nurse crosses directly in front of patient (patient briefly occluded for 4 frames)
      for (let k = 0; k < 4; k += 1) {
        const nursePassing = mkPersonPose(0.46 + k * 0.03, 0.5, 0.095, 0.96);
        res = tracker.step([nursePassing], {
          candidateTorsoSigs48: [bystanderSig],
          tsMs: 233 + k * 33,
        });
        expect(res.lockedTrackId).toBe(1);
        expect(res.matchedPoseIndex).toBe(-1);
        expect(res.isCoasting).toBe(true);
        expect(res.coastFrames).toBeGreaterThanOrEqual(1);
      }

      // Phase 4: Stage-2 occlusion rescue when patient re-emerges with low visibility (0.28)
      const nurseRight = mkPersonPose(0.76, 0.5, 0.09, 0.96);
      const lowVisPatient = mkPersonPose(0.51, 0.5, 0.09, 0.28);
      res = tracker.step([nurseRight, lowVisPatient], {
        candidateTorsoSigs48: [bystanderSig, patientSig],
        tsMs: 400,
      });
      expect(res.lockedTrackId).toBe(1);
      expect(res.matchedPoseIndex).toBe(1);
      expect(res.isCoasting).toBe(false);
      expect(res.bystandersIgnoredCount).toBe(1);
      expect(res.reidSimilarity).toBeGreaterThan(0.8);

      // Phase 5: Cold-start 2-person disambiguation using verified Owner Face Box anchor
      tracker.reset();
      const strangerLeft = mkPersonPose(0.28, 0.5, 0.09, 0.95);
      const ownerRight = mkPersonPose(0.72, 0.5, 0.09, 0.95);
      const coldRes = tracker.step([strangerLeft, ownerRight], {
        candidateTorsoSigs48: [bystanderSig, patientSig],
        ownerFaceBox: { cx: 0.72, cy: 0.36, w: 0.11, h: 0.14 },
        tsMs: 1000,
      });
      expect(coldRes.acceleratedByRust).toBe(true);
      expect(coldRes.matchedPoseIndex).toBe(1);
      expect(coldRes.bystandersIgnoredCount).toBe(1);
    } finally {
      tracker.dispose();
    }

    // Verify Kiosk UI & Vision Cache integration wiring for v10.0 multi-person ByteTrack
    const kioskSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src', 'components', 'SmartRehabKioskUI.tsx'),
      'utf8',
    );
    const cacheSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src', 'lib', 'biometricVisionCache.ts'),
      'utf8',
    );
    expect(kioskSrc).toContain('RustByteTrackPatientLockHandle');
    expect(kioskSrc).toContain('byteTrackPatientLock');
    expect(kioskSrc).not.toContain('rust-bytetrack-bystander-shield');
    expect(kioskSrc).toContain('getCachedPoseLandmarker({ numPoses: 3 })');
    expect(cacheSrc).toContain('getCachedPoseLandmarker({ numPoses: 3 })');
  });

  it('hardens PIN impostor arm-shield bypass, epoch-scale f64 timestamps, handle disposal, Kalman clamping & partial pose zero-fill', () => {
    // 1. Unverified PIN impostor holding arm >= 25 deg CANNOT bypass UNAUTHORIZED_PERSON
    const guard = new RustRehabOwnerGuardHandle(1000);
    try {
      const impostorInput = {
        matchedOwner: false,
        keepAliveMatched: false,
        isClearImpostor: true,
        bestRawCosine: 0.68,
        bestCenteredCosine: 0.05,
        isRelu6: true,
        hasEvaluatedEmbedding: true,
        faceCount: 1,
        faceBox: { x: 0.40, y: 0.22, width: 0.20, height: 0.25 },
        faceScore: 0.92,
        activeRomDeg: 65,
        armsNearOrAboveFace: true,
        posePersonCount: 1,
        poseTorsoCx: 0.50,
        poseTorsoCy: 0.55,
        poseShoulderWidth: 0.22,
        patchZncc: 0.12,
      };
      const v1 = guard.step(impostorInput, 1450)!;
      expect(v1.occlusionShieldActive).toBe(false);
      const v2 = guard.step(impostorInput, 1900)!;
      expect(v2.identityStatus).toBe('UNAUTHORIZED_PERSON');
      expect(v2.canExercise).toBe(false);
    } finally {
      guard.dispose();
    }

    // 2. Date.now()-scale epoch timestamps preserve sub-millisecond precision in tremor FFT & smoothness
    const epochBase = 1_770_000_000_000;
    const tremorSamples = Array.from({ length: 90 }, (_, i) => {
      const dtMs = i * 33.33;
      const t = dtMs * 0.001;
      const u = t / 3.0;
      const baseDeg = 180 * (10 * u ** 3 - 15 * u ** 4 + 6 * u ** 5);
      return {
        value: baseDeg + 3.2 * Math.sin(2 * Math.PI * 5.5 * t),
        angleDeg: baseDeg,
        timestampMs: epochBase + dtMs,
      };
    });
    const epochTremor = wasmAnalyzeTremorFft(tremorSamples, 1.0)!;
    expect(epochTremor.tremorDetected).toBe(true);
    expect(Math.abs(epochTremor.peakTremorHz - 5.5)).toBeLessThanOrEqual(0.5);

    const epochSmooth = wasmAnalyzeMotionSmoothness(tremorSamples)!;
    expect(epochSmooth.smoothnessScore0To100).toBeGreaterThanOrEqual(75);

    // 3. One-Euro pose & hand filter handle disposal works cleanly
    const poseFilter = new ClinicalOneEuroLandmarkFilter(1.8, 16.0, 1.0);
    poseFilter.filterLandmarks(buildPose33ArmOverhead(), 1000);
    poseFilter.dispose();

    const handFilter = new ClinicalHandOneEuroFilter(2.2, 20.0, 1.0);
    const dummyHand = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0.99 }));
    handFilter.filterHand('right', dummyHand, 1000);
    handFilter.dispose();

    // 4. Kalman predictor clamps input length to its configured landmarkCount
    const kf21 = new RustPoseKalmanPredictor(21, 18.0, 0.002);
    try {
      const pred21 = kf21.predict(buildPose33ArmOverhead(), 1000, 20)!;
      expect(pred21).toHaveLength(21);
    } finally {
      kf21.dispose();
    }

    // 5. Partial pose (<33 landmarks) is zero-filled cleanly in wasmSelectLockedSubject
    const partialPose = buildPose33ArmOverhead().slice(0, 15);
    const fullPose = buildPose33ArmOverhead();
    const selected = wasmSelectLockedSubject([partialPose, fullPose], { cx: 0.5, cy: 0.45, scale: 0.2 });
    expect(selected).not.toBeNull();
  });
});

