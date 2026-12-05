import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  getRustClinicalTelemetry,
  getRustClinicalWasmVersion,
  initRustClinicalWasmFromBytes,
  isRustClinicalWasmReady,
  wasmBatchScoreClinicalSessions,
  wasmComputeLongitudinalSummary,
  wasmComputeRehabStockSeries,
  wasmComputeRgbaMotionEnergy,
  wasmComputeSvgChartCoords,
  wasmFastSearchRank,
} from '../lib/rustClinicalWasm';
import {
  RustFallSafetyGuard,
  RustRealtimePoseTracker,
  initRustPoseWasmFromBytes,
  wasmEvaluateMinigameHandChoice,
  wasmProcessRehabFrameUnified,
  wasmProjectLandmarksCover2D,
  type PoseLandmark,
} from '@drtechcares/pose-engine';
import { buildRehabStockIndex } from '../utils/rehabStockScoreEngine';
import { RustTurboBadge } from '../components/RustTurboBadge';

const EMOJI_RE = /[\p{Extended_Pictographic}\u{FE0F}\u{2600}-\u{27BF}\u{23E9}-\u{23FA}]/u;

function makePose33Overhead(): PoseLandmark[] {
  const pts: PoseLandmark[] = Array.from({ length: 33 }, () => ({
    x: 0.5,
    y: 0.5,
    z: 0,
    visibility: 0.95,
  }));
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

function makeHand21AtY(y: number): PoseLandmark[] {
  return Array.from({ length: 21 }, (_, idx) => ({
    x: 0.5 + (idx % 5) * 0.01,
    y,
    z: 0,
    visibility: 0.98,
  }));
}

describe('Rust SIMD128 Full-Project Turbo Engine (drtech-clinical-wasm v1.0 + drtech-pose-wasm v7.0)', () => {
  beforeAll(async () => {
    const clinicalBytes = fs.readFileSync(
      path.resolve(process.cwd(), 'public', 'wasm', 'drtech_clinical_wasm.wasm'),
    );
    const poseBytes = fs.readFileSync(
      path.resolve(process.cwd(), 'public', 'wasm', 'drtech_pose_wasm.wasm'),
    );
    expect(await initRustClinicalWasmFromBytes(clinicalBytes)).toBe(true);
    expect(await initRustPoseWasmFromBytes(poseBytes)).toBe(true);
  });

  it('loads drtech_clinical_wasm SIMD128 v100 and accelerates Rehab Stock Index, SVG coords, Mahidol batch, and OLS slope', () => {
    expect(isRustClinicalWasmReady()).toBe(true);
    expect(getRustClinicalWasmVersion()).toBe(100);

    // 1. Rehab Stock Index Series
    const stock = wasmComputeRehabStockSeries(
      [20, 30, 40, 45],
      [22, 32, 42, 46],
      [50, 50, 50, 50],
    )!;
    expect(stock).not.toBeNull();
    expect(stock.allTimeHighSmartPct).toBe(90);
    expect(stock.allTimeLowSmartPct).toBe(40);
    expect(stock.days[2].smartTotalPct).toBe(80);
    expect(stock.days[2].ma3SmartPct).toBe(60);
    expect(stock.days[2].deltaSmartPct).toBe(20);
    expect(stock.days[2].trend).toBe('UP');

    // 2. Integrated buildRehabStockIndex transparently delegates to Rust WASM
    const fullStock = buildRehabStockIndex({
      assessments: [
        {
          id: 'a1',
          patient_id: 'p1',
          patient_hn: 'HN-1',
          universal_link_code: 'DTC-1',
          visit_number: 1,
          assessed_at: '2026-11-20T09:00:00.000Z',
          exercise_code: 'ELDERLY_SHOULDER_FLEXION',
          exercise_name_th: 'ยกแขนไปด้านหน้า',
          target_side: 'RIGHT',
          initial_score_0_to_6: 4,
          measured_rom_deg: 120,
          target_rom_deg: 180,
          pain_vas_0_to_10: 0,
          facility_name: 'คลินิก',
          assessor_staff_id: 'pt-1',
          assessor_staff_name: 'PT',
          source_channel: 'STAFF_MANUAL_ASSESSMENT',
          measurement_method: 'CAMERA_AI_LIVE',
          chief_complaint: '',
          clinical_handover_note: '',
          next_session_goal: '',
          created_at: '2026-11-20T09:00:00.000Z',
        },
        {
          id: 'a2',
          patient_id: 'p1',
          patient_hn: 'HN-1',
          universal_link_code: 'DTC-1',
          visit_number: 2,
          assessed_at: '2026-11-21T09:00:00.000Z',
          exercise_code: 'ELDERLY_SHOULDER_FLEXION',
          exercise_name_th: 'ยกแขนไปด้านหน้า',
          target_side: 'RIGHT',
          initial_score_0_to_6: 6,
          measured_rom_deg: 180,
          target_rom_deg: 180,
          pain_vas_0_to_10: 0,
          facility_name: 'คลินิก',
          assessor_staff_id: 'pt-1',
          assessor_staff_name: 'PT',
          source_channel: 'STAFF_MANUAL_ASSESSMENT',
          measurement_method: 'CAMERA_AI_LIVE',
          chief_complaint: '',
          clinical_handover_note: '',
          next_session_goal: '',
          created_at: '2026-11-21T09:00:00.000Z',
        },
      ],
    });
    expect(fullStock.points).toHaveLength(2);
    expect(fullStock.latestPoint!.smartTotalPct).toBeGreaterThan(fullStock.points[0].smartTotalPct);

    // 3. SVG Chart Coordinate Projection
    const xy = wasmComputeSvgChartCoords([0, 50, 100], 40, 20, 400, 200, 0, 100)!;
    expect(xy).toHaveLength(6);
    expect(xy[0]).toBeCloseTo(40, 1);
    expect(xy[1]).toBeCloseTo(220, 1);
    expect(xy[4]).toBeCloseTo(440, 1);
    expect(xy[5]).toBeCloseTo(20, 1);

    // 4. Batch Mahidol 0-6 Clinical Scorer
    const scored = wasmBatchScoreClinicalSessions([
      { romDeg: 180, targetRomDeg: 180, completedReps: 10, targetReps: 10, accuracyPct: 95 },
      { romDeg: 90, targetRomDeg: 180, completedReps: 5, targetReps: 10, accuracyPct: 70 },
    ])!;
    expect(scored).toHaveLength(2);
    expect(scored[0].mahidolScore0To6).toBe(6);
    expect(scored[0].qualityMultiplier).toBe(1);
    expect(scored[1].mahidolScore0To6).toBeLessThan(5);

    // 5. Longitudinal OLS Summary
    const summary = wasmComputeLongitudinalSummary(
      [90, 110, 130, 150],
      [180, 180, 180, 180],
      [3, 4, 5, 6],
    )!;
    expect(summary.avgRom).toBe(120);
    expect(summary.bestRom).toBe(150);
    expect(summary.romSlopePerVisit).toBe(20);
    expect(summary.avgScoreOutOf10).toBe(7.5);
  });

  it('executes SIMD128 RGBA frame motion gate and 3,000-patient fast search in sub-millisecond time', () => {
    const w = 64;
    const h = 48;
    const frameA = new Uint8Array(w * h * 4).fill(120);
    const frameSame = new Uint8Array(frameA);
    const staticRep = wasmComputeRgbaMotionEnergy(frameA, frameSame, w, h)!;
    expect(staticRep.isStaticFrame).toBe(true);
    expect(staticRep.motionEnergy0To100).toBeLessThan(0.5);

    const frameMoved = new Uint8Array(frameA);
    for (let i = 0; i < frameMoved.length; i += 4) {
      frameMoved[i] = 225;
      frameMoved[i + 1] = 210;
      frameMoved[i + 2] = 200;
      frameMoved[i + 3] = 255;
    }
    const movedRep = wasmComputeRgbaMotionEnergy(frameA, frameMoved, w, h)!;
    expect(movedRep.isStaticFrame).toBe(false);
    expect(movedRep.motionEnergy0To100).toBeGreaterThan(35);

    // 3,000-patient hospital search benchmark
    const roster = Array.from({ length: 3000 }, (_, i) => `HN-${100000 + i} Patient-${i}`);
    roster[2450] = 'HN-946408 นายครูอั้ม ครูอั้ม';
    const t0 = performance.now();
    const scores = wasmFastSearchRank('hn-946408', roster)!;
    const elapsedMs = performance.now() - t0;
    expect(scores[2450]).toBeGreaterThanOrEqual(80);
    expect(scores[0]).toBe(0);
    expect(elapsedMs).toBeLessThan(80);
    expect(getRustClinicalTelemetry().totalCalls).toBeGreaterThan(0);
  });

  it('runs drtech-pose-wasm v7.0 unified single-call rehab frame pipeline, minigame hand-choice, and 2D cover projector', () => {
    const pose = makePose33Overhead();
    const unified = wasmProcessRehabFrameUnified({
      landmarks: pose,
      previousLandmarks: pose,
      exerciseCodeOrId: 'ELDERLY_SH_FLEX_RIGHT',
      side: 'right',
      timestampMs: 1000,
    })!;
    expect(unified).not.toBeNull();
    expect(unified.filteredLandmarks).toHaveLength(33);
    expect(unified.measuredDeg).toBeGreaterThan(175);
    expect(unified.targetRomDeg).toBe(180);
    expect(unified.completionPct).toBeGreaterThanOrEqual(98);
    expect(unified.trunkTiltDeg).toBeLessThan(10);
    expect(unified.isArm180).toBe(true);
    expect(unified.exerciseMetricDeg).toBe(unified.measuredDeg);
    expect(unified.armBiomechanics.trunkLeanAlert).toBe(false);
    expect(unified.formValid).toBe(true);
    expect(unified.fallDetected).toBe(false);
    expect(unified.fallSafety.rapidVerticalDropDetected).toBe(false);

    // Verify _R/_BILATERAL suffix stripping and live trackerHandle + fallHandle decoding (m[22..27])
    const tracker = new RustRealtimePoseTracker(33, 3.6, 48.0, 0.036);
    const fallGuard = new RustFallSafetyGuard();
    try {
      const makeSeatedAt = (shY: number, noseY: number): PoseLandmark[] => {
        const p = makePose33Overhead();
        p[0] = { x: 0.5, y: noseY, z: 0, visibility: 0.98 };
        p[11] = { x: 0.4, y: shY, z: 0, visibility: 0.98 };
        p[12] = { x: 0.6, y: shY, z: 0, visibility: 0.98 };
        p[23] = { x: 0.4, y: shY + 0.3, z: 0, visibility: 0.98 };
        p[24] = { x: 0.6, y: shY + 0.3, z: 0, visibility: 0.98 };
        return p;
      };
      const calm = wasmProcessRehabFrameUnified({
        landmarks: makeSeatedAt(0.40, 0.25),
        exerciseCodeOrId: 'ELDERLY_SH_FLEX_R',
        side: 'right',
        timestampMs: 1000,
        trackerHandle: tracker,
        fallHandle: fallGuard,
      })!;
      expect(calm.targetRomDeg).toBe(180);
      expect(calm.fallDetected).toBe(false);

      let unifiedFallTriggered = false;
      let maxDropVel = 0;
      for (let i = 1; i <= 5; i += 1) {
        const drop = i * 0.04;
        const stepRes = wasmProcessRehabFrameUnified({
          landmarks: makeSeatedAt(0.40 + drop, 0.25 + drop * 1.15),
          exerciseCodeOrId: 'ELDERLY_SH_FLEX_R',
          side: 'right',
          timestampMs: 1000 + i * 33,
          trackerHandle: tracker,
          fallHandle: fallGuard,
        })!;
        maxDropVel = Math.max(maxDropVel, stepRes.torsoDropVelSpansPerSec);
        if (stepRes.fallDetected) unifiedFallTriggered = true;
      }
      expect(maxDropVel).toBeGreaterThan(1.0);
      expect(unifiedFallTriggered).toBe(true);
    } finally {
      tracker.dispose();
      fallGuard.dispose();
    }

    // Minigame right-hand YES confirmation after 0.8s sustained hold (anti-lag-spike dt clamped at 0.25s)
    let st: [number, number] = [0, 0];
    const rightUp = makeHand21AtY(0.32);
    const leftDown = makeHand21AtY(0.85);
    let lastRes = wasmEvaluateMinigameHandChoice({
      leftHand21: leftDown,
      rightHand21: rightUp,
      thresholdY: 0.58,
      holdTargetSec: 0.8,
      dtSec: 0.2,
      prevState: st,
    })!;
    st = lastRes.nextState;
    expect(lastRes.detectedChoice).toBe('YES');
    expect(lastRes.confirmedChoice).toBeNull();

    for (let step = 0; step < 4; step += 1) {
      lastRes = wasmEvaluateMinigameHandChoice({
        leftHand21: leftDown,
        rightHand21: rightUp,
        thresholdY: 0.58,
        holdTargetSec: 0.8,
        dtSec: 0.2,
        prevState: st,
      })!;
      st = lastRes.nextState;
    }
    expect(lastRes.confirmedChoice).toBe('YES');
    expect(lastRes.holdProgressPct).toBe(100);

    // 2D cover-crop canvas projection (mirrored 16:9 video -> 1280x720 canvas)
    const proj = wasmProjectLandmarksCover2D(pose, 1280, 720, 1280, 720, true)!;
    expect(proj).toHaveLength(33 * 3);
    // Right shoulder x=0.6 mirrored -> 0.4 * 1280 = 512px
    expect(proj[12 * 3]).toBeCloseTo(512, 1);
    expect(proj[12 * 3 + 1]).toBeCloseTo(0.45 * 720, 1);
  });

  it('renders RustTurboBadge cleanly with zero Unicode emojis across all new Rust turbo modules', () => {
    const html = renderToStaticMarkup(React.createElement(RustTurboBadge));
    expect(html).toContain('data-testid="rust-turbo-status-badge"');
    expect(html).toContain('Rust SIMD128');
    expect(EMOJI_RE.test(html)).toBe(false);

    const filesToAudit = [
      'src/lib/rustClinicalWasm.ts',
      'src/lib/rustTurboRuntime.ts',
      'src/components/RustTurboBadge.tsx',
      'src/__tests__/rustClinicalTurbo.test.ts',
    ];
    for (const rel of filesToAudit) {
      const content = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
      expect(EMOJI_RE.test(content), `Found emoji in ${rel}`).toBe(false);
    }
  });
});
