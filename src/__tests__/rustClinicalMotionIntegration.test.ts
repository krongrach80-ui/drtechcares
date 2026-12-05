import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  RustClinicalMotionTracker,
  RustFallSafetyGuard,
  initRustPoseWasmFromBytes,
  isRustPoseWasmReady,
  type PoseLandmark,
} from '@drtechcares/pose-engine';
import {
  RUST_CLINICAL_TREMOR_MIN_RMS_DEG,
  evaluateRustFallGuardFusion,
  formatRustClinicalHandoverNoteTh,
  resolvePassiveClinicalMotionCueTh,
  type RustClinicalTelemetrySnapshot,
} from '../utils/rustClinicalMotionTelemetry';

function buildSeatedPose(midShoulderY: number, noseY: number, trunkShiftX = 0): PoseLandmark[] {
  const pts: PoseLandmark[] = Array.from({ length: 33 }, () => ({
    x: 0.5,
    y: midShoulderY,
    z: 0,
    visibility: 0.96,
  }));
  pts[0] = { x: 0.5 + trunkShiftX, y: noseY, z: 0, visibility: 0.98 };
  pts[11] = { x: 0.4 + trunkShiftX, y: midShoulderY, z: 0, visibility: 0.98 };
  pts[12] = { x: 0.6 + trunkShiftX, y: midShoulderY, z: 0, visibility: 0.98 };
  pts[23] = { x: 0.42, y: Math.min(0.98, midShoulderY + 0.28), z: 0, visibility: 0.95 };
  pts[24] = { x: 0.58, y: Math.min(0.98, midShoulderY + 0.28), z: 0, visibility: 0.95 };
  return pts;
}

describe('RustClinicalMotionTracker + RustFallSafetyGuard Live Integration (Real .wasm Binary)', () => {
  beforeAll(async () => {
    const wasmPath = path.resolve(process.cwd(), 'public', 'wasm', 'drtech_pose_wasm.wasm');
    const bytes = fs.readFileSync(wasmPath);
    const loaded = await initRustPoseWasmFromBytes(bytes);
    expect(loaded).toBe(true);
    expect(isRustPoseWasmReady()).toBe(true);
  });

  it('ignores normal slow sitting/nodding and confirms sustained rapid chair-slip collapse via RustFallSafetyGuard', () => {
    const guard = new RustFallSafetyGuard();
    try {
      // Phase 1: Calm sitting posture for 10 frames
      let startAt = 0;
      for (let i = 0; i < 10; i += 1) {
        const ts = i * 50;
        const rep = guard.step(buildSeatedPose(0.42 + i * 0.002, 0.26 + i * 0.002), ts);
        const fusion = evaluateRustFallGuardFusion({
          report: rep,
          headY: 0.26 + i * 0.002,
          nowMs: ts,
          prevStartAtMs: startAt,
          suppressSafety: false,
        });
        startAt = fusion.nextStartAtMs;
        expect(fusion.confirmedEmergency).toBe(false);
      }

      // Phase 2: Rapid vertical chair-slip collapse (sustained >= 420ms)
      guard.reset();
      startAt = 0;
      guard.step(buildSeatedPose(0.36, 0.22), 1000);
      let confirmedReason: string | null = null;
      const dropSteps = [
        { ts: 1080, shY: 0.44, headY: 0.32, shiftX: 0.05 },
        { ts: 1160, shY: 0.54, headY: 0.44, shiftX: 0.1 },
        { ts: 1240, shY: 0.64, headY: 0.55, shiftX: 0.14 },
        { ts: 1360, shY: 0.72, headY: 0.63, shiftX: 0.18 },
        { ts: 1520, shY: 0.76, headY: 0.68, shiftX: 0.2 },
        { ts: 1700, shY: 0.78, headY: 0.71, shiftX: 0.22 },
      ];
      for (const st of dropSteps) {
        const rep = guard.step(buildSeatedPose(st.shY, st.headY, st.shiftX), st.ts);
        const fusion = evaluateRustFallGuardFusion({
          report: rep,
          headY: st.headY,
          nowMs: st.ts,
          prevStartAtMs: startAt,
          suppressSafety: false,
        });
        startAt = fusion.nextStartAtMs;
        if (fusion.confirmedEmergency) {
          confirmedReason = fusion.reasonTh;
          break;
        }
      }
      expect(confirmedReason).not.toBeNull();
      expect(confirmedReason!).toContain('RUST_FALL_SAFETY_GUARD');

      // Phase 3: Suppressed during prep countdown / pose test mode / bystander coasting
      const suppressed = evaluateRustFallGuardFusion({
        report: {
          torsoDropVelSpansPerSec: 2.4,
          headDropVelSpansPerSec: 2.6,
          totalDropSpans: 0.8,
          fallRisk01: 0.92,
          rapidVerticalDropDetected: true,
        },
        headY: 0.72,
        nowMs: 2500,
        prevStartAtMs: 1800,
        suppressSafety: true,
      });
      expect(suppressed.confirmedEmergency).toBe(false);
      expect(suppressed.nextStartAtMs).toBe(0);
    } finally {
      guard.dispose();
    }
  });

  it('tracks real-time smoothness, 5.5 Hz tremor FFT, and rep-to-rep fatigue drift with Thai handover notes', () => {
    const tracker = new RustClinicalMotionTracker(180);

    // 1. Smooth clean arm raise -> high smoothness, zero tremor, no distracting UI cue
    for (let i = 0; i < 64; i += 1) {
      const tSec = i / 30;
      const angle = 20 + 140 * Math.sin((Math.PI * i) / 63);
      tracker.pushAngleSample(angle, tSec * 1000);
    }
    const smoothReport = tracker.evaluateSmoothness();
    const calmTremor = tracker.evaluateTremor(RUST_CLINICAL_TREMOR_MIN_RMS_DEG);
    expect(smoothReport).not.toBeNull();
    expect(smoothReport!.smoothnessScore0To100).toBeGreaterThanOrEqual(60);
    expect(calmTremor?.tremorDetected).toBe(false);
    expect(
      resolvePassiveClinicalMotionCueTh({
        smoothness: smoothReport,
        tremor: calmTremor,
        fatigue: null,
        fallGuard: null,
        updatedAtMs: 2200,
      }),
    ).toBeNull();

    // 2. Inject 5.5 Hz tremor oscillation + progressive rep fatigue & bilateral asymmetry
    tracker.reset();
    for (let i = 0; i < 90; i += 1) {
      const tSec = i / 30;
      const angle = 110 + 4.2 * Math.sin(2 * Math.PI * 5.5 * tSec);
      tracker.pushAngleSample(angle, tSec * 1000);
    }
    tracker.recordCompletedRep({ maxRomDeg: 172, durationSec: 2.4, trunkTiltDeg: 5, smoothness0To100: 88 });
    tracker.recordCompletedRep({ maxRomDeg: 164, durationSec: 2.8, trunkTiltDeg: 8, smoothness0To100: 81 });
    tracker.recordCompletedRep({ maxRomDeg: 146, durationSec: 3.6, trunkTiltDeg: 14, smoothness0To100: 66 });
    tracker.recordCompletedRep({ maxRomDeg: 132, durationSec: 4.5, trunkTiltDeg: 19, smoothness0To100: 54 });

    const tremor = tracker.evaluateTremor(RUST_CLINICAL_TREMOR_MIN_RMS_DEG);
    const fatigue = tracker.evaluateFatigue(168, 134);
    const smoothness = tracker.evaluateSmoothness();

    expect(tremor).not.toBeNull();
    expect(tremor!.tremorDetected).toBe(true);
    expect(tremor!.peakTremorHz).toBeGreaterThanOrEqual(4.8);
    expect(tremor!.peakTremorHz).toBeLessThanOrEqual(6.2);

    expect(fatigue).not.toBeNull();
    expect(fatigue!.fatigueDrift0To100).toBeGreaterThanOrEqual(45);
    expect(fatigue!.romDropDeg).toBeGreaterThanOrEqual(20);
    expect(fatigue!.asymmetryPct).toBeGreaterThanOrEqual(15);
    expect(fatigue!.restRecommended).toBe(true);

    const snapshot: RustClinicalTelemetrySnapshot = {
      smoothness,
      tremor,
      fatigue,
      fallGuard: null,
      updatedAtMs: 5000,
    };
    const handoverNote = formatRustClinicalHandoverNoteTh(snapshot);
    expect(handoverNote).not.toBeNull();
    expect(handoverNote!).toContain('Rust AI ชีวกลศาสตร์:');
    expect(handoverNote!).toContain('พบอาการสั่น');
    expect(handoverNote!).toContain('ความล้า');
    expect(handoverNote!).toContain('ต่างซ้าย-ขวา');

    const cue = resolvePassiveClinicalMotionCueTh(snapshot);
    expect(cue).not.toBeNull();
    expect(cue!.kind).toBe('fatigue');
  });

  it('verifies SmartRehabKioskUI and ClinicalAiTelemetryHud wiring cleanly without touching core auth/calendar/minigame', () => {
    const kioskSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src', 'components', 'SmartRehabKioskUI.tsx'),
      'utf8',
    );
    const hudSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src', 'components', 'ClinicalAiTelemetryHud.tsx'),
      'utf8',
    );
    expect(kioskSrc).toContain('RustFallSafetyGuard');
    expect(kioskSrc).toContain('RustClinicalMotionTracker');
    expect(kioskSrc).toContain('evaluateRustFallGuardFusion');
    expect(kioskSrc).toContain('formatRustClinicalHandoverNoteTh');
    expect(kioskSrc).toContain('data-testid="rust-clinical-motion-cue"');
    expect(kioskSrc).toContain('rustClinical={liveAiHudSnap.rustClinical}');
    expect(hudSrc).toContain('data-testid="hud-rust-clinical-motion-section"');
  });
});

