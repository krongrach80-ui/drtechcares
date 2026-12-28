import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { TodayPrescribedExerciseItem, UserAccount } from '@drtechcares/api-client';
import { ClinicalI18nProvider } from '@drtechcares/clinical-i18n';
import { AudioChimeSynthesizer } from '@drtechcares/kiosk-input';
import {
  isRehabSessionCompleteForFrozenList,
  resolveFrozenRehabSessionExercises,
  resolveRetestTargetStage,
} from '../App';
import {
  EXERCISE_OPTIONS,
  mapTodayExercisesToPrescriptions,
  synthesizeDemoPayload,
  type ExercisePrescriptionOption,
} from '../hooks/useKioskSocket';
import { SmartRehabKioskUI } from '../components/SmartRehabKioskUI';
import { PatientProgressSummaryModal } from '../components/PatientProgressSummaryModal';
import {
  executeStaffAuthSubmission,
  type StaffLoginAnimStatus,
} from '../StaffLoginModalOrPage';
import {
  inferClinicalRomExpectedPlane,
  inferClinicalRomTargetJoint,
} from '../components/ClinicalRomLiveMeasureModal';
import type { PatientProgressSummaryReport } from '../utils/unifiedRehabMinigameSummary';

const EMOJI_RE = /[\p{Extended_Pictographic}\u{FE0F}\u{2600}-\u{27BF}\u{23E9}-\u{23FA}]/u;

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

function makeSampleSummaryReport(): PatientProgressSummaryReport {
  const improvedVerdict = {
    code: 'IMPROVED' as const,
    tone: 'emerald' as const,
    badgeTh: 'พัฒนาการดีขึ้น',
    headlineTh: 'พัฒนาการดีขึ้นกว่าครั้งก่อนชัดเจน',
    detailTh: 'องศาการเคลื่อนไหวและคะแนนฝึกสมองดีขึ้นต่อเนื่อง',
    adviceTh: 'ฝึกต่อเนื่องตามตารางนัดสัปดาห์นี้ครับ',
  };
  return {
    patientName: 'คุณสมชาย ใจดี',
    patientHn: 'HN-99001',
    periodTitleTh: 'สรุปผลการฝึกกายภาพและมินิเกม (Progress Summary)',
    periodRangeTh: '1 ธ.ค. - 6 ธ.ค. 2569',
    overallProgressPct: 88,
    overallVerdict: improvedVerdict,
    weeklySessionCount: 4,
    weeklyGoalCount: 3,
    weeklyGoalMet: true,
    avgScoreOutOf10: 8.8,
    avgScore0To6: 5,
    scoredActivityCount: 4,
    avgRomDeg: 158.5,
    avgRomDeltaDeg: 12.5,
    exerciseBars: [
      {
        exerciseCode: 'ELDERLY_SH_FLEX_RIGHT',
        shortLabelTh: 'ยกแขนไปด้านหน้า',
        fullNameTh: 'ยกแขนขวาไปด้านหน้า',
        currentRomDeg: 158.5,
        previousRomDeg: 146.0,
        targetRomDeg: 180,
        achievedPct: 88,
        deltaDeg: 12.5,
        status: 'IMPROVED',
        maxRepRomDeg: 164.0,
        repAnglesDeg: [152.0, 159.5, 164.0],
        detailedScoreOutOf10: 8.8,
      },
    ],
    minigameComparison: {
      played: true,
      totalRounds: 2,
      currentCorrect: 9,
      currentTotal: 10,
      currentAccuracyPct: 90,
      previousAccuracyPct: 70,
      deltaAccuracyPct: 20,
      verdict: improvedVerdict,
    },
    recommendationTh: 'ทำได้ดีมากครับ ควรรักษาวินัยการฝึกสัปดาห์ละ 3-5 ครั้งอย่างต่อเนื่อง',
    voiceSummaryTh: 'สรุปผลการฝึกของคุณสมชาย สัปดาห์นี้พัฒนาการดีขึ้นชัดเจนครับ',
  };
}

describe('Frontend Audit Regression Suite (P0-1, P1-1..P1-7, P2)', () => {
  it('[P0-1] freezes multi-exercise rehab session list so mid-session liveKioskSessions updates never shrink or prematurely finish 2-3+ exercise courses', () => {
    const threeExercises: ExercisePrescriptionOption[] = [
      { ...EXERCISE_OPTIONS[0], exercise_id: 'sched-ex-1' },
      { ...EXERCISE_OPTIONS[1], exercise_id: 'sched-ex-2' },
      { ...EXERCISE_OPTIONS[2], exercise_id: 'sched-ex-3' },
    ];

    // After exercise 1 finishes, livePrescribedExercises shrinks to [ex-2, ex-3], then to [ex-3], then re-expands.
    // While trainingStage === 'rehab_exercises', the frozen snapshot must stay identical to all 3 exercises.
    const shrunkToTwo = threeExercises.slice(1);
    const shrunkToOne = threeExercises.slice(2);

    const activeDuringEx2 = resolveFrozenRehabSessionExercises({
      trainingStage: 'rehab_exercises',
      frozenExercises: threeExercises,
      livePrescribedExercises: shrunkToTwo,
    });
    expect(activeDuringEx2).toBe(threeExercises);
    expect(activeDuringEx2.map((e) => e.exercise_id)).toEqual([
      'sched-ex-1',
      'sched-ex-2',
      'sched-ex-3',
    ]);

    const activeDuringEx3 = resolveFrozenRehabSessionExercises({
      trainingStage: 'rehab_exercises',
      frozenExercises: threeExercises,
      livePrescribedExercises: shrunkToOne,
    });
    expect(activeDuringEx3).toBe(threeExercises);

    // Leaving rehab_exercises unfreezes back to live list
    const backOnOverview = resolveFrozenRehabSessionExercises({
      trainingStage: 'overview',
      frozenExercises: threeExercises,
      livePrescribedExercises: shrunkToTwo,
    });
    expect(backOnOverview).toBe(shrunkToTwo);

    // Completion check compares against the full frozen 3-exercise list, ignoring unrelated prior-round IDs
    expect(
      isRehabSessionCompleteForFrozenList({
        nextCompletedExerciseIds: ['sched-ex-1', 'prior-round-ex-99'],
        frozenSessionExercises: threeExercises,
      }),
    ).toBe(false);
    expect(
      isRehabSessionCompleteForFrozenList({
        nextCompletedExerciseIds: ['sched-ex-1', 'sched-ex-2'],
        frozenSessionExercises: threeExercises,
      }),
    ).toBe(false);
    expect(
      isRehabSessionCompleteForFrozenList({
        nextCompletedExerciseIds: ['sched-ex-1', 'sched-ex-2', 'sched-ex-3'],
        frozenSessionExercises: threeExercises,
      }),
    ).toBe(true);

    const appSrc = readRepoFile('src/App.tsx');
    expect(appSrc).toContain('prescribedExercises={activeRehabSessionExercises}');
    expect(appSrc).toContain('frozenRehabExercisesRef');
    expect(appSrc).toContain('isRehabSessionCompleteForFrozenList');
  });

  it('[P1-1] marks PatientProgressSummaryModal printable card with data-printable-clinical-report="true", hides interactive controls in print, and guards read-aloud speech', () => {
    const html = renderToStaticMarkup(
      React.createElement(PatientProgressSummaryModal, {
        open: true,
        report: makeSampleSummaryReport(),
        onClose: () => {},
      }),
    );

    expect(html).toContain('data-testid="patient-progress-summary-card"');
    expect(html).toContain('data-printable-clinical-report="true"');
    expect(html).toContain('print:hidden');
    expect(html).toContain('data-testid="summary-modal-verdict-banner"');
    expect(html).toContain('data-testid="summary-metric-cards-grid"');
    expect(html).toContain('data-testid="summary-modal-recommendation"');
    expect(EMOJI_RE.test(html)).toBe(false);

    const modalSrc = readRepoFile('src/components/PatientProgressSummaryModal.tsx');
    expect(modalSrc).toContain('playbackTokenRef');
    expect(modalSrc).toContain('audioRef.current.onended = null');
    expect(modalSrc).toContain('audioRef.current.onerror = null');
    expect(modalSrc).toContain('let fallbackTriggered = false');
    expect(modalSrc).toContain("errName === 'AbortError'");
  });

  it('[P1-2, P1-3, P2-13] snapshots prior minigame sessions before save, guards question-count sync on completion, and keeps dual-hand warnings from re-locking questionPhase', () => {
    const mgSrc = readRepoFile('apps/kiosk/src/PhysicalCardGame.tsx');

    // [P1-2] Baseline snapshot before onSessionFinished mutates previousMinigameSessions & direct handoff to progress graph
    expect(mgSrc).toContain('roundBaselineSessions');
    expect(mgSrc).toContain('onCompleteRef.current(summary)');

    // [P1-3] Guarded resolvedQuestionCount sync with full ref/timer/speech cleanup
    expect(mgSrc).toContain('if (completedSummaryRef.current) return;');
    expect(mgSrc).toContain('stopMinigameSpeech(true);');
    expect(mgSrc).toContain('submittingRef.current = false;');
    expect(mgSrc).toContain('activeFeedbackMetaRef.current = null;');
    expect(mgSrc).toContain("spokenTurnKeyRef.current = '';");
    expect(mgSrc).toContain('startedAtRef.current = Date.now();');

    // [P2-13] lockQuestionPhase option prevents dual-hand warning speech from hiding warning banner
    expect(mgSrc).toContain('lockQuestionPhase?: boolean');
    expect(mgSrc).toContain('lockQuestionPhase: false');
    expect(mgSrc).toContain('shouldLockQuestionPhase && !activeFeedbackMetaRef.current && !completedSummaryRef.current');
  });

  it('[P1-4, P1-5, P1-6] enforces live non-blocking trunk tilt contract, clean resets, full One-Euro disposal, visible Emergency Stop header button, local date IDs, and minigame-only routing', () => {
    const rightShoulder = EXERCISE_OPTIONS[0];

    // [P1-4] Live browser webcam path (isDemoMode: false) MUST NOT override HOLD_PHASE or block at >10 deg
    const liveHoldWithTilt = synthesizeDemoPayload({
      preset: 'HOLD_PHASE',
      romDeg: 160,
      trunkTiltDeg: 22.4,
      distanceM: 2.0,
      exercise: rightShoulder,
      validReps: 3,
      invalidReps: 0,
      holdRemainingSec: 0.8,
      isDemoMode: false,
    });
    expect(liveHoldWithTilt.kiosk_state).toBe('HOLD_PHASE');
    expect(liveHoldWithTilt.telemetry_analysis.is_form_valid).toBe(true);
    expect(liveHoldWithTilt.telemetry_analysis.trunk_tilt_deg).toBe(22.4);
    expect(liveHoldWithTilt.rep_counter.hold_remaining_sec).toBe(0.8);

    const liveActiveMidTilt = synthesizeDemoPayload({
      preset: 'ACTIVE_REP',
      romDeg: 110,
      trunkTiltDeg: 14.5,
      distanceM: 2.0,
      exercise: rightShoulder,
      validReps: 2,
      invalidReps: 0,
      holdRemainingSec: 1.5,
      isDemoMode: false,
    });
    expect(liveActiveMidTilt.kiosk_state).toBe('ACTIVE_REP');
    expect(liveActiveMidTilt.telemetry_analysis.is_form_valid).toBe(true);
    expect(liveActiveMidTilt.telemetry_analysis.compensation_detected).toEqual(['NONE']);
    expect(liveActiveMidTilt.telemetry_analysis.trunk_tilt_deg).toBe(14.5);

    // Demo Simulator mode (isDemoMode: true) still detects TRUNK_LEAN at >10 deg
    const demoTrunkLean = synthesizeDemoPayload({
      preset: 'ACTIVE_REP',
      romDeg: 110,
      trunkTiltDeg: 14.5,
      distanceM: 2.0,
      exercise: rightShoulder,
      validReps: 2,
      invalidReps: 0,
      holdRemainingSec: 1.5,
      isDemoMode: true,
    });
    expect(demoTrunkLean.telemetry_analysis.is_form_valid).toBe(false);
    expect(demoTrunkLean.telemetry_analysis.compensation_detected).toContain('TRUNK_LEAN');

    // [P1-4] React purity & [P1-5] resetDemoSession zeroing when !isDemoMode
    const socketSrc = readRepoFile('src/hooks/useKioskSocket.ts');
    expect(socketSrc).not.toMatch(/setDemoValidReps\s*\(\s*\(r\)\s*=>\s*\{[\s\S]*?setRawDemoPresetState/);
    expect(socketSrc).not.toMatch(/setDemoValidReps\s*\(\s*\(r\)\s*=>\s*\{[\s\S]*?setDemoPresetState/);
    expect(socketSrc).toContain('setDemoTrunkTiltDeg(0);');
    expect(socketSrc).toContain('setDemoRomDeg(0);');

    // [P1-6] Minigame-only schedule items MUST NOT become bogus 180-deg shoulder exercises
    const minigameOnlyItems: TodayPrescribedExerciseItem[] = [
      {
        id: 'sched-mg-only-1',
        exerciseId: 'cognitive-card-game',
        nameTh: 'มินิเกมฝึกสมอง',
        nameEn: 'Cognitive Card Minigame',
        targetJoint: 'Cognitive',
        activityType: 'minigame',
        sets: 1,
        reps: 5,
        holdSec: 1.5,
        status: 'ACTIVE',
        minigameQuestionCount: 5,
      },
    ];
    expect(mapTodayExercisesToPrescriptions(minigameOnlyItems)).toEqual([]);
    expect(mapTodayExercisesToPrescriptions([])).toEqual(EXERCISE_OPTIONS);

    // [P1-6] handleRetestPosture routes minigame-only schedules directly to minigame
    expect(resolveRetestTargetStage(true)).toBe('minigame');
    expect(resolveRetestTargetStage(false)).toBe('rehab_exercises');

    // [P1-5 & P1-6] SmartRehabKioskUI patient header keeps Emergency Stop visible alongside onSwitchAccount/onOpenStaffPortal
    const patientRehabHtml = renderToStaticMarkup(
      React.createElement(SmartRehabKioskUI, {
        patient: { id: 'pat-1', name: 'คุณสมชาย ใจดี', hn: 'HN-101' },
        prescribedExercises: EXERCISE_OPTIONS.slice(0, 2),
        onSwitchAccount: () => {},
        onOpenStaffPortal: () => {},
      }),
    );
    expect(patientRehabHtml).toContain('data-testid="rehab-header-emergency-stop-btn"');
    expect(patientRehabHtml).toContain('หยุดฉุกเฉิน');
    expect(patientRehabHtml).toContain('ออกจากระบบ');

    const rehabSrc = readRepoFile('src/components/SmartRehabKioskUI.tsx');
    expect(rehabSrc).toContain('formatLocalIsoDate(new Date())');
    expect(rehabSrc).not.toContain('const todayIso = new Date().toISOString().slice(0, 10)');
    expect(rehabSrc).toContain('handWorldOneEuroFilter');
    expect(rehabSrc).toContain('(flt as { dispose?: () => void }).dispose?.()');
    expect(rehabSrc).toMatch(/resetPoseTestProgress[\s\S]*?sessionPeakRomRef\.current = 0;[\s\S]*?peakRomInSetRef\.current = 0;[\s\S]*?currentRepHoldSamplesRef\.current = \[\];[\s\S]*?completedRepAnglesRef\.current = \[\];[\s\S]*?setCompletedRepAnglesDeg\(\[\]\);/);
    expect(rehabSrc).toMatch(/\[\s*isPoseTestMode,\s*completedIds,\s*selectedExercise\.exercise_id,/);
  });

  it('[P1-7] aborts stale/canceled StaffLoginModalOrPage auth submissions so canceled login never hijacks Kiosk', async () => {
    vi.useFakeTimers();
    try {
      const mockStaff: UserAccount = {
        id: 'user-pt-9',
        username: 'pt_somying',
        role: 'pt',
        fullName: 'กภ.สมหญิง รักษาดี',
        phone: '0811112222',
        active: true,
        createdAt: '2026-01-01T00:00:00.000Z',
      };

      // Case 1: Request becomes stale while awaiting network response
      let resolveReq!: (u: UserAccount) => void;
      const pendingPromise = new Promise<UserAccount>((resolve) => {
        resolveReq = resolve;
      });
      let stale = false;
      const statuses: StaffLoginAnimStatus[] = [];
      const onSuccess = vi.fn();
      const scheduleTimer = vi.fn((fn: () => void, ms: number) => setTimeout(fn, ms) as unknown as number);

      const submitPromise = executeStaffAuthSubmission({
        runRequest: () => pendingPromise,
        setAnimStatus: (s) => statuses.push(s),
        setLoading: () => {},
        setError: () => {},
        onSuccess,
        scheduleTimer,
        isStale: () => stale,
        redirectDelayMs: 4650,
      });

      // User cancels / returns to Kiosk while request is in flight
      stale = true;
      resolveReq(mockStaff);
      const outcome = await submitPromise;

      expect(outcome).toBe('idle');
      expect(statuses).toEqual(['checking']);
      expect(scheduleTimer).not.toHaveBeenCalled();
      vi.advanceTimersByTime(5000);
      expect(onSuccess).not.toHaveBeenCalled();

      // Case 2: Request becomes stale AFTER resolving, during the 4.65s celebration timer
      let stale2 = false;
      const onSuccess2 = vi.fn();
      const outcome2 = await executeStaffAuthSubmission({
        runRequest: async () => mockStaff,
        setAnimStatus: () => {},
        setLoading: () => {},
        setError: () => {},
        onSuccess: onSuccess2,
        scheduleTimer: (fn, ms) => setTimeout(fn, ms) as unknown as number,
        isStale: () => stale2,
        redirectDelayMs: 4650,
      });
      expect(outcome2).toBe('success');
      vi.advanceTimersByTime(2000);
      stale2 = true;
      vi.advanceTimersByTime(3000);
      expect(onSuccess2).not.toHaveBeenCalled();

      // Case 3: Request rejects after becoming stale -> no stale error or not_found update
      let rejectReq!: (err: Error) => void;
      const failingPromise = new Promise<UserAccount>((_resolve, reject) => {
        rejectReq = reject;
      });
      let stale3 = false;
      const statuses3: StaffLoginAnimStatus[] = [];
      const setError3 = vi.fn();
      const submitPromise3 = executeStaffAuthSubmission({
        runRequest: () => failingPromise,
        setAnimStatus: (s) => statuses3.push(s),
        setLoading: () => {},
        setError: setError3,
        onSuccess: vi.fn(),
        scheduleTimer: vi.fn(() => 1),
        isStale: () => stale3,
        treatErrorAsNotFound: false,
      });
      stale3 = true;
      rejectReq(new Error('Network aborted'));
      expect(await submitPromise3).toBe('idle');
      expect(statuses3).toEqual(['checking']);
      expect(setError3).toHaveBeenCalledTimes(1); // Only initial setError(null)
    } finally {
      vi.useRealTimers();
    }

    const staffSrc = readRepoFile('src/StaffLoginModalOrPage.tsx');
    expect(staffSrc).toContain('mountedRef');
    expect(staffSrc).toContain('requestSeqRef');
  });

  it('[P2] verifies ClinicalRomLiveMeasureModal codes, AudioChimeSynthesizer.close, localStorage safety, PatientPersonalPortal isolation, and zero emojis', () => {
    // ClinicalRomLiveMeasureModal plane & joint matching for ELDERLY_SH_FLEX, ELDERLY_SH_ABD, and bilateral shoulder codes
    expect(inferClinicalRomExpectedPlane('ELDERLY_SH_FLEX')).toBe('flexion');
    expect(inferClinicalRomExpectedPlane('ELDERLY_SH_FLEX_LEFT')).toBe('flexion');
    expect(inferClinicalRomExpectedPlane('ELDERLY_SH_ABD')).toBe('abduction');
    expect(inferClinicalRomExpectedPlane('ELDERLY_SH_ABD_BOTH')).toBe('abduction');
    expect(inferClinicalRomExpectedPlane('ELDERLY_CLASPED_ARM_RAISE')).toBe('bilateral');

    expect(inferClinicalRomTargetJoint('ELDERLY_SH_FLEX', 'LEFT')).toBe('left_shoulder');
    expect(inferClinicalRomTargetJoint('ELDERLY_SH_FLEX', 'RIGHT')).toBe('right_shoulder');
    expect(inferClinicalRomTargetJoint('ELDERLY_SH_FLEX', 'BOTH')).toBe('right_shoulder');
    expect(inferClinicalRomTargetJoint('ELDERLY_SH_ABD', 'BOTH')).toBe('right_shoulder');
    expect(inferClinicalRomTargetJoint('ELDERLY_CLASPED_ARM_RAISE', 'BOTH')).toBe('right_shoulder');
    expect(inferClinicalRomTargetJoint('ELDERLY_NECK_TILT', 'BOTH')).toBe('spine');

    // AudioChimeSynthesizer.close() is safe to call even without Web Audio context
    const chime = new AudioChimeSynthesizer();
    expect(typeof chime.close).toBe('function');
    expect(() => chime.close()).not.toThrow();

    // ClinicalI18nProvider renders cleanly in SSR and guards localStorage with try/catch
    const i18nHtml = renderToStaticMarkup(
      React.createElement(ClinicalI18nProvider, null, React.createElement('span', null, 'ok')),
    );
    expect(i18nHtml).toContain('ok');
    expect(readRepoFile('packages/clinical-i18n/src/index.ts')).toContain('try {');

    // PatientPersonalPortal removes unsafe pts[0] fallback and filters sessions by patient.id
    const portalSrc = readRepoFile('src/PatientPersonalPortal.tsx');
    expect(portalSrc).not.toContain('pts[0]');
    expect(portalSrc).toContain('s.patientId === patient.id');

    // DynamicExerciseSessionView removes '2026' placeholder leak and clears video srcObject
    const dynSrc = readRepoFile('apps/kiosk/src/DynamicExerciseSessionView.tsx');
    expect(dynSrc).not.toContain('(e.g. 2026)');
    expect(dynSrc).toContain('videoRef.current.srcObject = null');

    // KioskPortalApp avoids nested setState inside setState updaters
    const kioskPortalSrc = readRepoFile('apps/kiosk/src/KioskPortalApp.tsx');
    expect(kioskPortalSrc).not.toMatch(/setPhysioWaitLeft\s*\(\s*\(prev\)\s*=>/);
    expect(kioskPortalSrc).not.toMatch(/setAutoResetLeft\s*\(\s*\(prev\)\s*=>/);

    // Verify ZERO Unicode emojis in this test file
    expect(EMOJI_RE.test(readRepoFile('src/__tests__/frontendAuditFixes.test.ts'))).toBe(false);
  });
});
