import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { RehabSessionRecord } from '@drtechcares/api-client';
import {
  computeSingleRepAchievedRomDeg,
  extractRepAnglesFromSession,
  parseRepAnglesFromBreakdownText,
  summarizeCompletedRepRomMetrics,
} from '../utils/rehabRepRomMetrics';
import { computeLongitudinalProgressSummary } from '../types/clinicalAssessment';
import { convertRehabSessionToAssessment } from '../lib/clinicalAssessmentStore';
import {
  buildPatientProgressSummaryReport,
  buildUnifiedRehabMinigameSummary,
  computeAverageScoreOutOf10,
} from '../utils/unifiedRehabMinigameSummary';
import { PatientProgressSummaryModal } from '../components/PatientProgressSummaryModal';
import { measureLiveJointAngleAndTilt } from '../components/SmartRehabKioskUI';
import { synthesizeDemoPayload, type ExercisePrescriptionOption } from '../hooks/useKioskSocket';
import { POSE_INDEX } from '@drtechcares/pose-engine';

const EMOJI_RE = /[\p{Extended_Pictographic}\u{FE0F}\u{2600}-\u{27BF}\u{23E9}-\u{23FA}]/u;

describe('Real Per-Rep ROM Capture, Averaged Detailed Scoring & Progress Summary Sync', () => {
  it('never inflates real angles to 180 deg on REP_COMPLETED or SET_FINISHED in synthesizeDemoPayload', () => {
    const shoulderFlex: ExercisePrescriptionOption = {
      exercise_id: 'ELDERLY_SH_FLEX_RIGHT',
      base_code: 'ELDERLY_SH_FLEX',
      effective_code: 'ELDERLY_SH_FLEX_RIGHT',
      prescribed_side: 'RIGHT',
      name_th: '[ผู้สูงอายุ] ยกแขนไปด้านหน้า',
      name_en: 'Elderly Care: Shoulder Forward Flexion',
      target_joint: 'right_shoulder',
      target_rom_deg: 180,
      hold_sec: 1.5,
      target_reps: 6,
      target_sets: 1,
    };

    const repDone = synthesizeDemoPayload({
      preset: 'REP_COMPLETED',
      romDeg: 135.4,
      trunkTiltDeg: 2,
      distanceM: 1.8,
      exercise: shoulderFlex,
      validReps: 1,
      invalidReps: 0,
      holdRemainingSec: 0,
    });
    expect(repDone.telemetry_analysis.current_rom_deg).toBe(135.4);
    expect(repDone.telemetry_analysis.current_rom_deg).toBeLessThan(180);

    const setDone = synthesizeDemoPayload({
      preset: 'SET_FINISHED',
      romDeg: 160,
      trunkTiltDeg: 2,
      distanceM: 1.8,
      exercise: shoulderFlex,
      validReps: 6,
      invalidReps: 0,
      holdRemainingSec: 0,
    });
    expect(setDone.telemetry_analysis.current_rom_deg).toBe(160);
    expect(setDone.telemetry_analysis.current_rom_deg).toBeLessThan(180);
  });

  it('captures exact per-rep angles (trimming 1-frame spikes) and averages Rep 1=160 deg + Rep 2=180 deg to 170.0 deg & 9.4/10', () => {
    // 1. Rep 1 holds steadily at 160 deg with one noisy 1-frame MediaPipe spike to 180 deg -> trims spike cleanly to ~160.0 deg
    const rep1Samples = [156, 158, 159.5, 160, 160.2, 160, 160.1, 159.8, 160, 180];
    const rep1Deg = computeSingleRepAchievedRomDeg(rep1Samples);
    expect(rep1Deg).toBeGreaterThanOrEqual(159.5);
    expect(rep1Deg).toBeLessThanOrEqual(160.5);

    // 2. Single rep at 160 deg -> avg 160.0 deg, NOT 180 deg, score = 8.9 / 10
    const singleRepSummary = summarizeCompletedRepRomMetrics({
      repAnglesDeg: [160],
      targetRomDeg: 180,
      targetReps: 1,
    });
    expect(singleRepSummary.avgRomDeg).toBe(160);
    expect(singleRepSummary.maxRomDeg).toBe(160);
    expect(singleRepSummary.detailedScoreOutOf10).toBe(8.9);
    expect(singleRepSummary.accuracyPercent).toBe(89);

    // 3. Exact user scenario: Rep 1 = 160 deg, Rep 2 = 180 deg -> avg 170.0 deg, peak 180.0 deg, score = 9.4 / 10 (94.4%)
    const twoRepSummary = summarizeCompletedRepRomMetrics({
      repAnglesDeg: [160, 180],
      targetRomDeg: 180,
      targetReps: 2,
    });
    expect(twoRepSummary.avgRomDeg).toBe(170);
    expect(twoRepSummary.maxRomDeg).toBe(180);
    expect(twoRepSummary.minRomDeg).toBe(160);
    expect(twoRepSummary.romAchievementPct).toBe(94.4);
    expect(twoRepSummary.detailedScoreOutOf10).toBe(9.4);
    expect(twoRepSummary.accuracyPercent).toBe(94);
    expect(twoRepSummary.kinematicsReplay).toEqual([
      { tMs: 1000, angleDeg: 160 },
      { tMs: 2000, angleDeg: 180 },
    ]);
    expect(twoRepSummary.repBreakdownTextTh).toContain('ครั้งที่ 1 = 160.0°');
    expect(twoRepSummary.repBreakdownTextTh).toContain('ครั้งที่ 2 = 180.0°');
    expect(twoRepSummary.repBreakdownTextTh).toContain('เฉลี่ย 170.0°');
    expect(parseRepAnglesFromBreakdownText(twoRepSummary.repBreakdownTextTh)).toEqual([160, 180]);
  });

  it('syncs per-rep angles and averaged detailed score end-to-end into PatientProgressSummaryModal with zero emojis', () => {
    const repSummary = summarizeCompletedRepRomMetrics({
      repAnglesDeg: [160, 180],
      targetRomDeg: 180,
      targetReps: 2,
    });

    const session: RehabSessionRecord = {
      id: 'sess-per-rep-sync-1',
      patientId: 'pat-real-rom-1',
      activityType: 'physio_exercise',
      exerciseId: 'ELDERLY_SH_FLEX_RIGHT',
      exerciseName: '[ผู้สูงอายุ] ยกแขนไปด้านหน้า',
      bodySide: 'RIGHT',
      completedSets: 1,
      completedReps: 2,
      accuracyPercent: repSummary.accuracyPercent,
      maxRomDeg: repSummary.avgRomDeg,
      painStopTriggered: false,
      aiFeedback: repSummary.repBreakdownTextTh,
      kinematicsReplay: repSummary.kinematicsReplay,
      createdAt: '2026-12-03T10:00:00.000Z',
    };

    expect(extractRepAnglesFromSession(session)).toEqual([160, 180]);

    const assessment = convertRehabSessionToAssessment(session, {
      id: 'pat-real-rom-1',
      hn: 'HN-963544',
      fullName: 'นายสุรพล สุขใจ',
    });
    expect(assessment).not.toBeNull();
    expect(assessment!.measured_rom_deg).toBe(170);
    expect(assessment!.target_rom_deg).toBe(180);
    expect(assessment!.rep_angles_deg).toEqual([160, 180]);
    expect(assessment!.detailed_score_out_of_10).toBe(9.4);

    // Continuous detailed score out of 10 uses 9.4 (NOT quantized 10.0)
    const avgScore = computeAverageScoreOutOf10({ assessments: [assessment!] });
    expect(avgScore.avgScoreOutOf10).toBe(9.4);

    const longitudinal = computeLongitudinalProgressSummary([assessment!], 'ALL');
    const unified = buildUnifiedRehabMinigameSummary({
      patientId: 'pat-real-rom-1',
      longitudinalSummary: longitudinal,
      sessions: [session],
    });
    const report = buildPatientProgressSummaryReport({
      patientName: 'นายสุรพล สุขใจ',
      patientHn: 'HN-963544',
      unifiedSummary: unified,
      assessments: [assessment!],
      referenceNow: new Date('2026-12-03T12:00:00.000Z'),
    });

    expect(report.avgScoreOutOf10).toBe(9.4);
    expect(report.exerciseBars).toHaveLength(1);
    expect(report.exerciseBars[0].currentRomDeg).toBe(170);
    expect(report.exerciseBars[0].maxRepRomDeg).toBe(180);
    expect(report.exerciseBars[0].repAnglesDeg).toEqual([160, 180]);
    expect(report.exerciseBars[0].detailedScoreOutOf10).toBe(9.4);

    const html = renderToStaticMarkup(
      React.createElement(PatientProgressSummaryModal, {
        open: true,
        report,
        onClose: () => {},
      }),
    );

    expect(html).toContain('9.4 / 10 คะแนน');
    expect(html).toContain('data-testid="summary-per-rep-avg-rom-sublabel"');
    expect(html).toContain('เฉลี่ยรายครั้งที่ทำได้จริง 170.0°');
    expect(html).toContain('data-testid="summary-per-rep-rom-breakdown"');
    expect(html).toContain('ครั้งที่ 1: 160.0°');
    expect(html).toContain('ครั้งที่ 2: 180.0°');
    expect(html).toContain('เฉลี่ย 170.0° / เป้า 180°');
    expect(EMOJI_RE.test(html)).toBe(false);

    // Zero Unicode emoji audit across all per-rep ROM & scoring files
    const root = process.cwd();
    const files = [
      'src/utils/rehabRepRomMetrics.ts',
      'src/hooks/useKioskSocket.ts',
      'src/components/SmartRehabKioskUI.tsx',
      'src/lib/clinicalAssessmentStore.ts',
      'src/utils/unifiedRehabMinigameSummary.ts',
      'src/components/PatientProgressSummaryModal.tsx',
      'src/types/clinicalAssessment.ts',
      'src/App.tsx',
      'src/__tests__/rehabRepRomMetrics.test.ts',
      'packages/pose-engine/src/rustPoseWasm.ts',
      'packages/pose-engine/src/elderlySolver.ts',
      'rust/drtech-pose-wasm/src/lib.rs',
    ];
    for (const rel of files) {
      const content = fs.readFileSync(path.join(root, rel), 'utf8');
      expect(EMOJI_RE.test(content), `Unexpected Unicode emoji in ${rel}`).toBe(false);
    }
  });

  it('measures exact 90 deg half-body and 180 deg hands-touching-overhead via measureLiveJointAngleAndTilt without folding to 169 deg', () => {
    const buildAbduction = (
      deg: number,
      aspect: number,
      medialOvershootDeg = 0,
    ): { x: number; y: number; z: number; visibility: number }[] => {
      const pts = Array.from({ length: 33 }, () => ({
        x: 0.5,
        y: 0.5,
        z: 0,
        visibility: 0.98,
      }));
      pts[POSE_INDEX.NOSE] = { x: 0.5, y: 0.34, z: 0, visibility: 0.99 };
      pts[POSE_INDEX.LEFT_SHOULDER] = { x: 0.63, y: 0.44, z: 0, visibility: 0.99 };
      pts[POSE_INDEX.RIGHT_SHOULDER] = { x: 0.37, y: 0.44, z: 0, visibility: 0.99 };
      pts[POSE_INDEX.LEFT_HIP] = { x: 0.61, y: 0.72, z: 0, visibility: 0.99 };
      pts[POSE_INDEX.RIGHT_HIP] = { x: 0.39, y: 0.72, z: 0, visibility: 0.99 };

      const rad = ((deg + medialOvershootDeg) * Math.PI) / 180;
      const dxEl = (Math.sin(rad) * 0.14) / aspect;
      const dyEl = Math.cos(rad) * 0.14;
      const dxWr = (Math.sin(rad) * 0.28) / aspect;
      const dyWr = Math.cos(rad) * 0.28;

      pts[POSE_INDEX.LEFT_ELBOW] = { x: 0.63 + dxEl, y: 0.44 + dyEl, z: 0, visibility: 0.99 };
      pts[POSE_INDEX.LEFT_WRIST] = { x: 0.63 + dxWr, y: 0.44 + dyWr, z: 0, visibility: 0.99 };
      pts[POSE_INDEX.RIGHT_ELBOW] = { x: 0.37 - dxEl, y: 0.44 + dyEl, z: 0, visibility: 0.99 };
      pts[POSE_INDEX.RIGHT_WRIST] = { x: 0.37 - dxWr, y: 0.44 + dyWr, z: 0, visibility: 0.99 };
      return pts;
    };

    const bilateralAbdMeta = {
      exercise_id: 'ELDERLY_SH_ABD_BOTH',
      base_code: 'ELDERLY_SH_ABD',
      prescribed_side: 'BOTH' as const,
      name_th: '[ผู้สูงอายุ] กางแขนด้านข้าง — ทั้งสองข้างพร้อมกัน (Both)',
    };

    const halfBody90 = measureLiveJointAngleAndTilt(
      buildAbduction(90, 0.5625),
      'right_shoulder',
      'abduction',
      undefined,
      bilateralAbdMeta,
      { videoAspect: 0.5625, targetRomDeg: 180 },
    );
    expect(halfBody90.wrongPlaneRaised).toBe(false);
    expect(halfBody90.romDeg).toBeGreaterThanOrEqual(89.5);
    expect(halfBody90.romDeg).toBeLessThanOrEqual(90.5);

    const overhead180 = measureLiveJointAngleAndTilt(
      buildAbduction(180, 0.5625, 11),
      'right_shoulder',
      'abduction',
      undefined,
      bilateralAbdMeta,
      { videoAspect: 0.5625, targetRomDeg: 180 },
    );
    expect(overhead180.wrongPlaneRaised).toBe(false);
    expect(overhead180.romDeg).toBe(180);
  });
});
