import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  createCloudDelegatedRouter,
  type PatientRecord,
  type RehabSessionRecord,
  type UserAccount,
} from '@drtechcares/api-client';
import {
  computeLongitudinalProgressSummary,
  type PatientClinicalAssessmentRecord,
} from '../types/clinicalAssessment';
import {
  ENCOURAGE_TRY_HARDER_PHRASE_TH,
  buildPatientMinigameSummary,
  buildPatientProgressSummaryReport,
  buildUnifiedRehabMinigameSummary,
  computeAverageScoreOutOf10,
  evaluateMinigameRoundVerdict,
  isMinigameRehabSession,
  shortenThaiExerciseLabel,
} from '../utils/unifiedRehabMinigameSummary';
import {
  PatientClinicalRecordPanel,
  buildDailyDetailReport,
  buildGradebookExerciseItems,
  groupStreamTimelineByDay,
} from '../components/PatientClinicalRecordPanel';
import { PatientProgressSummaryModal } from '../components/PatientProgressSummaryModal';

const EMOJI_RE = /[\p{Extended_Pictographic}\u{FE0F}\u{2600}-\u{27BF}\u{23E9}-\u{23FA}]/u;

function makeAssessment(
  overrides: Partial<PatientClinicalAssessmentRecord>,
): PatientClinicalAssessmentRecord {
  return {
    id: overrides.id ?? 'assess-1',
    patient_id: overrides.patient_id ?? 'pat-sync-1',
    patient_hn: overrides.patient_hn ?? 'HN-837042',
    universal_link_code: overrides.universal_link_code ?? 'DTC-EHR-E74E95BC',
    visit_number: overrides.visit_number ?? 1,
    assessed_at: overrides.assessed_at ?? '2026-11-20T09:00:00.000Z',
    facility_name: overrides.facility_name ?? 'ตู้ Kiosk กายภาพอัจฉริยะ Dr.Tech.Care',
    assessor_staff_id: overrides.assessor_staff_id ?? 'SYSTEM_KIOSK_AUTO_SYNC',
    assessor_staff_name: overrides.assessor_staff_name ?? 'ระบบวัดผลอัตโนมัติ (Kiosk AI)',
    exercise_code: overrides.exercise_code ?? 'ELDERLY_SHOULDER_FLEXION',
    exercise_name_th: overrides.exercise_name_th ?? '[ผู้สูงอายุ] ยกแขนไปด้านหน้า',
    target_side: overrides.target_side ?? 'RIGHT',
    initial_score_0_to_6: overrides.initial_score_0_to_6 ?? 4,
    measured_rom_deg: overrides.measured_rom_deg ?? 95,
    target_rom_deg: overrides.target_rom_deg ?? 125,
    pain_vas_0_to_10: overrides.pain_vas_0_to_10 ?? null,
    chief_complaint: overrides.chief_complaint ?? 'ฝึกกายภาพผ่านตู้ Kiosk',
    clinical_handover_note: overrides.clinical_handover_note ?? 'บันทึกอัตโนมัติ',
    next_session_goal: overrides.next_session_goal ?? 'ฝึกต่อเนื่อง',
    source_channel: overrides.source_channel ?? 'KIOSK_SESSION_AUTO_SYNC',
    measurement_method: overrides.measurement_method ?? 'KIOSK_SESSION_AUTO_SYNC',
  };
}

function makeMinigameSession(
  overrides: Partial<RehabSessionRecord> & {
    correct?: number;
    total?: number;
    durationSec?: number;
  },
): RehabSessionRecord {
  const total = overrides.total ?? 10;
  const correct = overrides.correct ?? 8;
  const accuracyPercent =
    typeof overrides.accuracyPercent === 'number'
      ? overrides.accuracyPercent
      : Math.round((correct / Math.max(1, total)) * 100);
  return {
    id: overrides.id ?? `mg-${Date.now()}`,
    patientId: overrides.patientId ?? 'pat-sync-1',
    activityType: 'minigame',
    exerciseId: overrides.exerciseId ?? 'cognitive-card-game',
    exerciseName: overrides.exerciseName ?? 'มินิเกมฝึกสมอง (การ์ดกายภาพ)',
    completedSets: 1,
    completedReps: total,
    accuracyPercent,
    maxRomDeg: 0,
    painStopTriggered: false,
    aiFeedback: `Cognitive Accuracy ${accuracyPercent}% (${correct}/${total})`,
    kinematicsReplay: [],
    minigameScore: {
      correct,
      total,
      category: 'mixed-99',
      durationSec: overrides.durationSec ?? 48,
      accuracyPct: accuracyPercent,
    },
    createdAt: overrides.createdAt ?? '2026-11-20T10:00:00.000Z',
  };
}

describe('Unified Physical Therapy + Minigame Summary & Clinical Verdict Engine', () => {
  it('classifies IMPROVED, STABLE, TRY_HARDER (with encouraging Thai phrase), and FIRST_SESSION accurately for minigames', () => {
    const improved = evaluateMinigameRoundVerdict({
      currentAccuracyPct: 90,
      currentCorrect: 9,
      currentTotal: 10,
      previousAccuracyPct: 70,
      previousCorrect: 7,
    });
    expect(improved.code).toBe('IMPROVED');
    expect(improved.badgeTh).toBe('ดีขึ้น');

    const stable = evaluateMinigameRoundVerdict({
      currentAccuracyPct: 80,
      currentCorrect: 8,
      currentTotal: 10,
      previousAccuracyPct: 80,
      previousCorrect: 8,
    });
    expect(stable.code).toBe('STABLE');
    expect(stable.badgeTh).toBe('เท่าเดิม');

    const tryHarder = evaluateMinigameRoundVerdict({
      currentAccuracyPct: 60,
      currentCorrect: 6,
      currentTotal: 10,
      previousAccuracyPct: 80,
      previousCorrect: 8,
    });
    expect(tryHarder.code).toBe('TRY_HARDER');
    expect(tryHarder.headlineTh).toBe(ENCOURAGE_TRY_HARDER_PHRASE_TH);

    const firstGood = evaluateMinigameRoundVerdict({
      currentAccuracyPct: 90,
      currentCorrect: 9,
      currentTotal: 10,
      previousAccuracyPct: null,
    });
    expect(firstGood.code).toBe('FIRST_SESSION');

    const firstLow = evaluateMinigameRoundVerdict({
      currentAccuracyPct: 50,
      currentCorrect: 5,
      currentTotal: 10,
      previousAccuracyPct: null,
    });
    expect(firstLow.code).toBe('TRY_HARDER');
    expect(firstLow.headlineTh).toBe(ENCOURAGE_TRY_HARDER_PHRASE_TH);
  });

  it('recognizes peak clinical attainment across different exercises without false regression and strictly isolates per patient', () => {
    // 3 different exercises all at 6/6 and > 100% target (mirroring the mockup: 140%, 146.7%, 117.9%)
    const peakRecords: PatientClinicalAssessmentRecord[] = [
      makeAssessment({
        id: 'a1',
        visit_number: 1,
        assessed_at: '2026-11-26T10:57:00.000Z',
        exercise_code: 'ELDERLY_SHOULDER_FLEXION',
        exercise_name_th: '[ผู้สูงอายุ] ยกแขนไปด้านหน้า',
        initial_score_0_to_6: 6,
        measured_rom_deg: 175.0,
        target_rom_deg: 125.0,
      }),
      makeAssessment({
        id: 'a2',
        visit_number: 2,
        assessed_at: '2026-11-26T10:58:00.000Z',
        exercise_code: 'ELDERLY_SHOULDER_ABDUCTION',
        exercise_name_th: '[ผู้สูงอายุ] กางแขนด้านข้าง',
        initial_score_0_to_6: 6,
        measured_rom_deg: 168.7,
        target_rom_deg: 115.0,
      }),
      makeAssessment({
        id: 'a3',
        visit_number: 3,
        assessed_at: '2026-11-26T10:59:00.000Z',
        exercise_code: 'ELDERLY_OVERHEAD_REACH',
        exercise_name_th: '[สธ. ผู้สูงอายุ] ประสานมือชูขึ้นเหนือศีรษะ',
        initial_score_0_to_6: 6,
        measured_rom_deg: 159.2,
        target_rom_deg: 135.0,
      }),
    ];

    const sessions: RehabSessionRecord[] = [
      makeMinigameSession({
        id: 'mg-1',
        patientId: 'pat-sync-1',
        correct: 7,
        total: 10,
        createdAt: '2026-11-25T09:00:00.000Z',
      }),
      makeMinigameSession({
        id: 'mg-2',
        patientId: 'pat-sync-1',
        correct: 9,
        total: 10,
        createdAt: '2026-11-26T11:05:00.000Z',
      }),
      // Another patient's minigame MUST be ignored (strict patient isolation)
      makeMinigameSession({
        id: 'mg-leak',
        patientId: 'pat-other-999',
        correct: 2,
        total: 10,
        createdAt: '2026-11-26T11:10:00.000Z',
      }),
    ];

    const longitudinal = computeLongitudinalProgressSummary(peakRecords, 'ALL');
    const unified = buildUnifiedRehabMinigameSummary({
      patientId: 'pat-sync-1',
      longitudinalSummary: longitudinal,
      sessions,
    });

    // Peak 6/6 across 3 exercises must be STABLE (peak excellence), NOT TRY_HARDER
    expect(unified.rehab.verdict.code).toBe('STABLE');
    // Minigame improved 70% -> 90% (+20%)
    expect(unified.minigame.totalRounds).toBe(2);
    expect(unified.minigame.verdict.code).toBe('IMPROVED');
    expect(unified.minigame.deltaAccuracyFromPrevious).toBe(20);
    // Combined overall verdict is IMPROVED (stable peak rehab + improved minigame)
    expect(unified.overall.verdict.code).toBe('IMPROVED');
    expect(unified.overall.totalActivities).toBe(5);
    expect(unified.timeline).toHaveLength(5);
    // Newest item in timeline is minigame round 2 (11:05)
    expect(unified.timeline[0]?.kind).toBe('minigame');
    expect(isMinigameRehabSession(sessions[0])).toBe(true);
  });

  it('produces encouraging TRY_HARDER verdict when performance dips from previous session', () => {
    const dipRecords: PatientClinicalAssessmentRecord[] = [
      makeAssessment({
        id: 'd1',
        visit_number: 1,
        assessed_at: '2026-11-20T09:00:00.000Z',
        initial_score_0_to_6: 4,
        measured_rom_deg: 105.0,
        target_rom_deg: 125.0,
      }),
      makeAssessment({
        id: 'd2',
        visit_number: 2,
        assessed_at: '2026-11-24T09:00:00.000Z',
        initial_score_0_to_6: 3,
        measured_rom_deg: 82.0,
        target_rom_deg: 125.0,
      }),
    ];
    const dipMinigames: RehabSessionRecord[] = [
      makeMinigameSession({
        id: 'mg-d1',
        patientId: 'pat-sync-1',
        correct: 8,
        total: 10,
        createdAt: '2026-11-20T09:30:00.000Z',
      }),
      makeMinigameSession({
        id: 'mg-d2',
        patientId: 'pat-sync-1',
        correct: 6,
        total: 10,
        createdAt: '2026-11-24T09:30:00.000Z',
      }),
    ];

    const longitudinal = computeLongitudinalProgressSummary(dipRecords, 'ALL');
    const unified = buildUnifiedRehabMinigameSummary({
      patientId: 'pat-sync-1',
      longitudinalSummary: longitudinal,
      sessions: dipMinigames,
    });

    expect(unified.rehab.verdict.code).toBe('TRY_HARDER');
    expect(unified.rehab.verdict.headlineTh).toBe(ENCOURAGE_TRY_HARDER_PHRASE_TH);
    expect(unified.minigame.verdict.code).toBe('TRY_HARDER');
    expect(unified.overall.verdict.code).toBe('TRY_HARDER');
    expect(unified.overall.verdict.headlineTh).toBe(ENCOURAGE_TRY_HARDER_PHRASE_TH);
  });

  it('syncs both physio and minigame sessions end-to-end through Cloudflare Worker /api/sessions and /api/kiosk/pin-login', async () => {
    const router = createCloudDelegatedRouter({});
    const loginRes = await router(
      new Request('https://drtechcares.workers.dev/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'admin', password: 'Admin@2026' }),
      }),
    );
    const { token } = (await loginRes.json()) as { token: string };

    const createRes = await router(
      new Request('https://drtechcares.workers.dev/api/patients', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          fullName: 'คุณสมหวัง ฝึกดี',
          hn: 'HN-778899',
          age: 64,
          gender: 'ชาย',
          phone: '0817788990',
          diagnosis: 'Elderly Rehab (Shoulder & Arm)',
          affectedSide: 'RIGHT',
        }),
      }),
    );
    const { patient } = (await createRes.json()) as { patient: { id: string; hn: string } };

    // Record 1 physio session + 2 minigame sessions
    await router(
      new Request('https://drtechcares.workers.dev/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          patientId: patient.id,
          activityType: 'physio_exercise',
          exerciseId: 'ELDERLY_SHOULDER_FLEXION',
          exerciseName: 'ยกแขนไปด้านหน้า',
          completedSets: 1,
          completedReps: 10,
          accuracyPercent: 95,
          maxRomDeg: 132.5,
          painStopTriggered: false,
        }),
      }),
    );
    await router(
      new Request('https://drtechcares.workers.dev/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          patientId: patient.id,
          activityType: 'minigame',
          exerciseId: 'cognitive-card-game',
          exerciseName: 'มินิเกมฝึกสมอง (การ์ดกายภาพ)',
          completedSets: 1,
          completedReps: 10,
          accuracyPercent: 70,
          maxRomDeg: 0,
          minigameScore: { correct: 7, total: 10, category: 'mixed-99', durationSec: 52, accuracyPct: 70 },
        }),
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 12));
    await router(
      new Request('https://drtechcares.workers.dev/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          patientId: patient.id,
          activityType: 'minigame',
          exerciseId: 'cognitive-card-game',
          exerciseName: 'มินิเกมฝึกสมอง (การ์ดกายภาพ)',
          completedSets: 1,
          completedReps: 10,
          accuracyPercent: 90,
          maxRomDeg: 0,
          minigameScore: { correct: 9, total: 10, category: 'mixed-99', durationSec: 40, accuracyPct: 90 },
        }),
      }),
    );

    // Verify GET /api/sessions returns all 3 sessions accurately
    const sessionsRes = await router(
      new Request(`https://drtechcares.workers.dev/api/sessions?patientId=${encodeURIComponent(patient.id)}`, {
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    const sessionsJson = (await sessionsRes.json()) as { sessions: RehabSessionRecord[] };
    expect(sessionsJson.sessions).toHaveLength(3);

    const mgSummary = buildPatientMinigameSummary(patient.id, sessionsJson.sessions);
    expect(mgSummary.totalRounds).toBe(2);
    expect(mgSummary.latestAccuracyPct).toBe(90);
    expect(mgSummary.verdict.code).toBe('IMPROVED');

    // Verify Kiosk PIN login also receives recentSessions so Kiosk summary syncs automatically
    const pinRes = await router(
      new Request('https://drtechcares.workers.dev/api/kiosk/pin-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '8990' }),
      }),
    );
    expect(pinRes.status).toBe(200);
    const pinJson = (await pinRes.json()) as { matched: boolean; recentSessions?: RehabSessionRecord[] };
    expect(pinJson.matched).toBe(true);
    expect(pinJson.recentSessions?.length).toBe(3);
  });

  it('renders 3-column PatientClinicalRecordPanel with unified Rehab + Minigame verdict, table, timeline, and zero emojis', () => {
    const patient: PatientRecord = {
      id: 'pat-ui-sync',
      hn: 'HN-837042',
      fullName: 'นายภัทรนนท์ ผ่องอารมณ์',
      age: 45,
      gender: 'ชาย',
      phone: '0891112233',
      diagnosis: 'Elderly Rehab (Shoulder & Arm)',
      affectedSide: 'RIGHT',
      assignedPtId: 'pt-1',
      delegatedToPtId: null,
      delegationNote: null,
      nextAppointmentDate: '2026-12-01',
      registrationStatus: 'active',
      enrolledAt: '2026-11-01T00:00:00.000Z',
    };
    const admin: UserAccount = {
      id: 'admin-1',
      username: 'admin',
      role: 'super_admin',
      fullName: 'นพ.สมชาย',
      phone: '02-000-0001',
      active: true,
      createdAt: '2026-11-01T00:00:00.000Z',
    };
    const records: PatientClinicalAssessmentRecord[] = [
      makeAssessment({
        id: 'ui-r1',
        patient_id: patient.id,
        visit_number: 1,
        assessed_at: '2026-11-24T09:00:00.000Z',
        initial_score_0_to_6: 4,
        measured_rom_deg: 100.0,
        target_rom_deg: 125.0,
      }),
      makeAssessment({
        id: 'ui-r2',
        patient_id: patient.id,
        visit_number: 2,
        assessed_at: '2026-11-26T09:00:00.000Z',
        initial_score_0_to_6: 5,
        measured_rom_deg: 122.0,
        target_rom_deg: 125.0,
      }),
    ];
    const sessions: RehabSessionRecord[] = [
      makeMinigameSession({
        id: 'ui-mg-1',
        patientId: patient.id,
        correct: 7,
        total: 10,
        createdAt: '2026-11-24T09:20:00.000Z',
      }),
      makeMinigameSession({
        id: 'ui-mg-2',
        patientId: patient.id,
        correct: 9,
        total: 10,
        createdAt: '2026-11-26T09:20:00.000Z',
      }),
    ];

    const html = renderToStaticMarkup(
      React.createElement(PatientClinicalRecordPanel, {
        patients: [patient],
        sessions,
        currentUser: admin,
        selectedPatientId: patient.id,
        onSelectPatientId: () => {},
        initialRecordsOverride: records,
      }),
    );

    expect(html).toContain('data-testid="google-classroom-clinical-workspace"');
    expect(html).toContain('data-testid="classroom-top-navbar"');
    expect(html).toContain('data-testid="classroom-tab-STREAM"');
    expect(html).toContain('data-testid="classroom-tab-CLASSWORK"');
    expect(html).toContain('data-testid="classroom-tab-PEOPLE"');
    expect(html).toContain('data-testid="classroom-tab-GRADES"');
    expect(html).toContain('data-testid="classroom-hero-banner"');
    expect(html).toContain('data-testid="classroom-customize-theme-btn"');
    expect(html).toContain('data-testid="classroom-stream-composer"');
    expect(html).toContain('data-testid="classroom-stream-daily-feed"');
    expect(html).toContain('data-testid="classroom-stream-toggle-all-days-btn"');
    expect(html).toContain('หัวข้อกิจกรรมรายวัน');
    expect(html).toContain('ดูเพิ่มเติม (');
    expect(html).toContain('data-testid="classroom-gradebook-matrix"');
    expect(html).toContain('สตรีม');
    expect(html).toContain('งานของชั้นเรียน');
    expect(html).toContain('ผู้คน');
    expect(html).toContain('คะแนน');
    expect(html).toContain('data-testid="classroom-gradebook-patient-name"');
    expect(html).toContain('data-testid="gradebook-exercise-scroll-list"');
    expect(html).toContain('data-testid="classroom-grades-kpi-strip"');
    expect(html).toContain('data-testid="kpi-card-max-rom"');
    expect(html).toContain('data-testid="kpi-card-min-rom"');
    expect(html).toContain('data-testid="kpi-card-muscle-score"');
    expect(html).toContain('องศาสูงสุดในท่านี้');
    expect(html).toContain('องศาน้อยที่สุดในท่านี้');
    expect(html).not.toContain('เกณฑ์มาตรฐานคลินิก');
    expect(html).not.toContain('ผู้ป่วย / รายวิชาฟื้นฟู');
    expect(html).toContain(patient.fullName);
    expect(html).not.toContain('สมุดคะแนนห้องเรียนฟื้นฟู (Gradebook)');
    expect(html).not.toContain('คลิกช่องคะแนนแต่ละท่าเพื่อเปิดหน้าตรวจประเมิน 0-6 ได้ทันที');
    expect(html).toContain('data-testid="unified-progress-verdict-card"');
    expect(html).toContain('data-testid="clinical-chart-tab-switcher"');
    expect(html).toContain('data-testid="workspace-tab-STOCK"');
    expect(html).toContain('data-testid="workspace-tab-ROM"');
    expect(html).toContain('data-testid="workspace-tab-MINIGAME"');
    expect(html).toContain('data-testid="workspace-tab-MONTHLY"');
    expect(html).toContain('data-testid="workspace-tab-TABLE"');
    expect(html).toContain('data-testid="workspace-tab-TIMELINE"');
    expect(html).not.toContain('data-testid="doctor-clinical-brief-card"');
    expect(html).toContain('data-testid="doctor-rom-brief-card"');
    expect(html).toContain('data-testid="doctor-minigame-brief-card"');
    expect(html).toContain('data-testid="rehab-simple-bar-chart"');
    expect(html).toContain('กราฟแท่งรายครั้ง');
    expect(html).toContain('data-testid="verdict-domain-rehab"');
    expect(html).toContain('data-testid="verdict-domain-minigame"');
    expect(html).toContain('data-testid="unified-exercise-minigame-table"');
    expect(html).toContain('data-testid="unified-table-minigame-row"');
    expect(html).toContain('data-testid="unified-activity-timeline"');
    expect(html).toContain('ดีขึ้นทั้งกายภาพและมินิเกม');
    expect(html).toContain('มินิเกมฝึกสมอง');
    expect(EMOJI_RE.test(html)).toBe(false);

    const root = process.cwd();
    const auditFiles = [
      'src/utils/unifiedRehabMinigameSummary.ts',
      'src/utils/doctorClinicalBrief.ts',
      'src/components/PatientProgressSummaryModal.tsx',
      'src/components/PatientClinicalRecordPanel.tsx',
      'src/components/RehabStockPerformanceCard.tsx',
      'src/PatientPersonalPortal.tsx',
      'src/App.tsx',
      'apps/kiosk/src/PhysicalCardGame.tsx',
      'src/__tests__/unifiedRehabMinigameSummary.test.ts',
    ];
    for (const rel of auditFiles) {
      const content = fs.readFileSync(path.join(root, rel), 'utf8');
      expect(EMOJI_RE.test(content), `Unexpected Unicode emoji in ${rel}`).toBe(false);
    }
  });

  it('builds and renders PatientProgressSummaryModal with before-vs-now ROM & minigame comparison bars and zero emojis', () => {
    expect(shortenThaiExerciseLabel('[ผู้สูงอายุ] ยกแขนไปด้านหน้า')).toBe('ยกแขน');
    expect(shortenThaiExerciseLabel('[ผู้สูงอายุ] กางแขนด้านข้าง')).toBe('กางแขน');
    expect(shortenThaiExerciseLabel('[สธ. ผู้สูงอายุ] ประสานมือชูขึ้นเหนือศีรษะ')).toBe('ประสานมือ');

    const records: PatientClinicalAssessmentRecord[] = [
      makeAssessment({
        id: 'w1-flex',
        visit_number: 1,
        assessed_at: '2026-11-18T09:00:00.000Z',
        exercise_code: 'ELDERLY_SHOULDER_FLEXION',
        exercise_name_th: '[ผู้สูงอายุ] ยกแขนไปด้านหน้า',
        initial_score_0_to_6: 4,
        measured_rom_deg: 105.0,
        target_rom_deg: 125.0,
      }),
      makeAssessment({
        id: 'w1-abd',
        visit_number: 2,
        assessed_at: '2026-11-18T09:10:00.000Z',
        exercise_code: 'ELDERLY_SHOULDER_ABDUCTION',
        exercise_name_th: '[ผู้สูงอายุ] กางแขนด้านข้าง',
        initial_score_0_to_6: 4,
        measured_rom_deg: 98.0,
        target_rom_deg: 115.0,
      }),
      makeAssessment({
        id: 'w2-flex',
        visit_number: 3,
        assessed_at: '2026-11-26T09:00:00.000Z',
        exercise_code: 'ELDERLY_SHOULDER_FLEXION',
        exercise_name_th: '[ผู้สูงอายุ] ยกแขนไปด้านหน้า',
        initial_score_0_to_6: 6,
        measured_rom_deg: 122.0,
        target_rom_deg: 125.0,
      }),
      makeAssessment({
        id: 'w2-abd',
        visit_number: 4,
        assessed_at: '2026-11-26T09:10:00.000Z',
        exercise_code: 'ELDERLY_SHOULDER_ABDUCTION',
        exercise_name_th: '[ผู้สูงอายุ] กางแขนด้านข้าง',
        initial_score_0_to_6: 6,
        measured_rom_deg: 112.0,
        target_rom_deg: 115.0,
      }),
    ];

    const sessions: RehabSessionRecord[] = [
      makeMinigameSession({
        id: 'mg-w1',
        patientId: 'pat-sync-1',
        correct: 7,
        total: 10,
        createdAt: '2026-11-18T09:20:00.000Z',
      }),
      makeMinigameSession({
        id: 'mg-w2',
        patientId: 'pat-sync-1',
        correct: 9,
        total: 10,
        createdAt: '2026-11-26T09:20:00.000Z',
      }),
    ];

    const longitudinal = computeLongitudinalProgressSummary(records, 'ALL');
    const unified = buildUnifiedRehabMinigameSummary({
      patientId: 'pat-sync-1',
      longitudinalSummary: longitudinal,
      sessions,
    });
    const report = buildPatientProgressSummaryReport({
      patientName: 'นายภัทรนนท์ ผ่องอารมณ์',
      patientHn: 'HN-837042',
      unifiedSummary: unified,
      assessments: records,
      referenceNow: new Date('2026-11-26T12:00:00.000Z'),
    });

    expect(report.exerciseBars).toHaveLength(2);
    expect(report.exerciseBars[0]).toMatchObject({
      shortLabelTh: 'ยกแขน',
      previousRomDeg: 105,
      currentRomDeg: 122,
      deltaDeg: 17,
      status: 'IMPROVED',
    });
    expect(report.avgRomDeltaDeg).toBe(15.5);
    expect(report.minigameComparison.played).toBe(true);
    expect(report.minigameComparison.deltaAccuracyPct).toBe(20);
    expect(report.overallVerdict.code).toBe('IMPROVED');
    // 2 recent week physio assessments (6/6 = 10 each) + 1 recent minigame (9/10 = 9) => (10+10+9)/3 = 9.7 / 10
    expect(report.avgScoreOutOf10).toBe(9.7);
    expect(report.scoredActivityCount).toBe(3);

    const html = renderToStaticMarkup(
      React.createElement(PatientProgressSummaryModal, {
        open: true,
        report,
        onClose: () => {},
      }),
    );

    expect(html).toContain('data-testid="patient-progress-summary-modal"');
    expect(html).toContain('max-w-4xl');
    expect(html).toContain('สรุปผลการฝึกของคุณ (Progress Summary)');
    expect(html).toContain('ฟังเสียงสรุป');
    expect(html).toContain('data-testid="summary-overall-progress-pct"');
    expect(html).toContain('data-testid="drtechcare-mascot"');
    expect(html).toContain('data-testid="summary-metric-cards-grid"');
    expect(html).toContain('ฝึกไปแล้ว');
    expect(html).toContain('คะแนนการฝึก');
    expect(html).toContain('9.7 / 10 คะแนน');
    expect(html).toContain('เฉลี่ยจาก 3 ครั้ง');
    expect(html).not.toContain('/ 6 คะแนน');
    expect(html).toContain('ยกแขนได้สูงสุด');
    expect(html).toContain('เพิ่มขึ้น +15.5° เทียบครั้งก่อน');
    expect(html).toContain('เกมฝึกสมอง');
    expect(html).toContain('data-testid="summary-comparison-bar-chart"');
    expect(html).toContain('data-testid="summary-bar-ELDERLY_SHOULDER_FLEXION"');
    expect(html).toContain('data-testid="summary-bar-MINIGAME_COGNITIVE"');
    expect(html).toContain('คำแนะนำจากนักกายภาพและน้องหมอเทค');
    expect(html).toContain('พิมพ์ใบสรุป');
    expect(html).toContain('ปิดหน้าต่าง');
    // Guard against duplicate card titles (each of the 4 metric card titles appears strictly once)
    expect(html.match(/ฝึกไปแล้ว/g)?.length).toBe(1);
    expect(html.match(/คะแนนการฝึก/g)?.length).toBe(1);
    expect(html.match(/ยกแขนได้สูงสุด/g)?.length).toBe(1);
    expect(report.voiceSummaryTh).not.toContain('คุณคุณ');
    expect(report.recommendationTh).not.toContain('ท่าท่า');
    expect(EMOJI_RE.test(html)).toBe(false);
  });

  it('always averages scores strictly out of 10 regardless of session count (1, 3, or 15 activities)', () => {
    // 1 session: 3/6 -> 5.0 / 10
    const one = computeAverageScoreOutOf10({
      assessments: [{ initial_score_0_to_6: 3 }],
    });
    expect(one).toEqual({ avgScoreOutOf10: 5, scoredActivityCount: 1 });

    // 3 mixed sessions (6/6 = 10, 6/6 = 10, minigame 20% = 2) -> 22/3 = 7.3 / 10
    const three = computeAverageScoreOutOf10({
      assessments: [{ initial_score_0_to_6: 6 }, { initial_score_0_to_6: 6 }],
      minigameSessions: [{ accuracyPct: 20 }],
    });
    expect(three).toEqual({ avgScoreOutOf10: 7.3, scoredActivityCount: 3 });

    // 15 sessions (10 physio at 6/6 + 5 minigame at 100%) -> capped strictly at 10.0 / 10
    const fifteen = computeAverageScoreOutOf10({
      assessments: Array.from({ length: 10 }, () => ({ initial_score_0_to_6: 6 })),
      minigameSessions: Array.from({ length: 5 }, () => ({ accuracyPct: 100 })),
    });
    expect(fifteen).toEqual({ avgScoreOutOf10: 10, scoredActivityCount: 15 });

    // 0 sessions -> null
    const none = computeAverageScoreOutOf10({ assessments: [], minigameSessions: [] });
    expect(none).toEqual({ avgScoreOutOf10: null, scoredActivityCount: 0 });
  });

  it('groups Classroom Stream timeline items into newest-first daily topic summaries', () => {
    const records: PatientClinicalAssessmentRecord[] = [
      makeAssessment({
        id: 'day1-flex',
        visit_number: 1,
        assessed_at: '2026-12-01T09:15:00+07:00',
        exercise_code: 'ELDERLY_SHOULDER_FLEXION',
        exercise_name_th: 'ยกแขนไปด้านหน้า',
        initial_score_0_to_6: 4,
        measured_rom_deg: 120,
        target_rom_deg: 180,
      }),
      makeAssessment({
        id: 'day2-flex',
        visit_number: 2,
        assessed_at: '2026-12-02T14:34:00+07:00',
        exercise_code: 'ELDERLY_SHOULDER_FLEXION',
        exercise_name_th: 'ยกแขนไปด้านหน้า',
        initial_score_0_to_6: 6,
        measured_rom_deg: 180,
        target_rom_deg: 180,
      }),
      makeAssessment({
        id: 'day2-abd',
        visit_number: 3,
        assessed_at: '2026-12-02T14:38:00+07:00',
        exercise_code: 'ELDERLY_SHOULDER_ABDUCTION',
        exercise_name_th: 'กางแขนด้านข้าง',
        initial_score_0_to_6: 6,
        measured_rom_deg: 175,
        target_rom_deg: 180,
      }),
    ];
    const sessions: RehabSessionRecord[] = [
      makeMinigameSession({
        id: 'day2-mg',
        patientId: 'pat-sync-1',
        createdAt: '2026-12-02T14:39:00+07:00',
        correct: 9,
        total: 10,
        accuracyPercent: 90,
      }),
    ];

    const summary = computeLongitudinalProgressSummary(records);
    const unified = buildUnifiedRehabMinigameSummary({
      patientId: 'pat-sync-1',
      sessions,
      longitudinalSummary: summary,
    });

    const groups = groupStreamTimelineByDay(unified.timeline, '2026-12-02');
    expect(groups).toHaveLength(2);

    expect(groups[0].dayKey).toBe('2026-12-02');
    expect(groups[0].isToday).toBe(true);
    expect(groups[0].dateHeadingTh).toBe('วันพุธที่ 2 ธันวาคม 2569');
    expect(groups[0].dayOfMonthNum).toBe('2');
    expect(groups[0].monthShortTh).toBe('ธ.ค.');
    expect(groups[0].items).toHaveLength(3);
    expect(groups[0].physioCount).toBe(2);
    expect(groups[0].minigameCount).toBe(1);
    expect(groups[0].maxRomDeg).toBe(180);
    expect(groups[0].bestScore0To6).toBe(6);
    expect(groups[0].bestMinigameLabel).toBe('9/10 (90%)');
    expect(groups[0].previewTags.length).toBeGreaterThanOrEqual(2);

    expect(groups[1].dayKey).toBe('2026-12-01');
    expect(groups[1].isToday).toBe(false);
    expect(groups[1].dateHeadingTh).toBe('วันอังคารที่ 1 ธันวาคม 2569');
    expect(groups[1].items).toHaveLength(1);
    expect(groups[1].physioCount).toBe(1);
    expect(groups[1].minigameCount).toBe(0);
    expect(groups[1].maxRomDeg).toBe(120);
    expect(groups[1].bestScore0To6).toBe(4);
    expect(groups[1].bestMinigameLabel).toBeNull();
  });

  it('builds per-exercise scrollable gradebook items with accurate percentage, max ROM, and min ROM', () => {
    const records: PatientClinicalAssessmentRecord[] = [
      makeAssessment({
        id: 'ex-1',
        visit_number: 1,
        assessed_at: '2026-12-01T09:00:00+07:00',
        exercise_code: 'ELDERLY_SHOULDER_FLEXION',
        exercise_name_th: 'ยกแขนไปด้านหน้า',
        target_side: 'RIGHT',
        initial_score_0_to_6: 4,
        measured_rom_deg: 90,
        target_rom_deg: 180,
      }),
      makeAssessment({
        id: 'ex-2',
        visit_number: 2,
        assessed_at: '2026-12-02T09:00:00+07:00',
        exercise_code: 'ELDERLY_SHOULDER_FLEXION',
        exercise_name_th: 'ยกแขนไปด้านหน้า',
        target_side: 'RIGHT',
        initial_score_0_to_6: 6,
        measured_rom_deg: 162,
        target_rom_deg: 180,
      }),
      makeAssessment({
        id: 'ex-3',
        visit_number: 3,
        assessed_at: '2026-12-02T09:10:00+07:00',
        exercise_code: 'ELDERLY_SHOULDER_ABDUCTION',
        exercise_name_th: 'กางแขนด้านข้าง',
        target_side: 'BOTH',
        initial_score_0_to_6: 5,
        measured_rom_deg: 120,
        target_rom_deg: 150,
      }),
    ];

    const items = buildGradebookExerciseItems({ records, courseSummaries: [] });
    expect(items).toHaveLength(2);

    // Most recently practiced first (Abduction at 09:10)
    expect(items[0].exerciseCode).toBe('ELDERLY_SHOULDER_ABDUCTION');
    expect(items[0].achievementPct).toBe(80);
    expect(items[0].maxRomDeg).toBe(120);
    expect(items[0].minRomDeg).toBe(120);
    expect(items[0].latestScore0To6).toBe(5);
    expect(items[0].sessionCount).toBe(1);

    // Shoulder flexion across 2 visits: min 90°, max 162°, latest 162/180 = 90%
    expect(items[1].exerciseCode).toBe('ELDERLY_SHOULDER_FLEXION');
    expect(items[1].achievementPct).toBe(90);
    expect(items[1].maxRomDeg).toBe(162);
    expect(items[1].minRomDeg).toBe(90);
    expect(items[1].latestScore0To6).toBe(6);
    expect(items[1].sessionCount).toBe(2);
  });

  it('builds a strictly date-scoped daily detail report and renders the clicked day training list and results view', () => {
    const records: PatientClinicalAssessmentRecord[] = [
      makeAssessment({
        id: 'day1-rec-1',
        visit_number: 1,
        assessed_at: '2026-12-01T09:00:00+07:00',
        exercise_code: 'ELDERLY_ELBOW_FLEXION',
        exercise_name_th: 'งอข้อศอก (เฉพาะวันที่ 1)',
        target_side: 'LEFT',
        initial_score_0_to_6: 3,
        measured_rom_deg: 100,
        target_rom_deg: 180,
      }),
      makeAssessment({
        id: 'day2-rec-1',
        visit_number: 2,
        assessed_at: '2026-12-02T14:34:00+07:00',
        exercise_code: 'ELDERLY_SHOULDER_FLEXION',
        exercise_name_th: 'ยกแขนไปด้านหน้า',
        target_side: 'BOTH',
        initial_score_0_to_6: 5,
        measured_rom_deg: 144,
        target_rom_deg: 180,
      }),
      makeAssessment({
        id: 'day2-rec-2',
        visit_number: 3,
        assessed_at: '2026-12-02T14:36:00+07:00',
        exercise_code: 'ELDERLY_SHOULDER_ABDUCTION',
        exercise_name_th: 'กางแขนด้านข้าง',
        target_side: 'BOTH',
        initial_score_0_to_6: 6,
        measured_rom_deg: 180,
        target_rom_deg: 180,
      }),
    ];
    const sessions: RehabSessionRecord[] = [
      makeMinigameSession({
        id: 'mg-day2-1',
        patientId: 'pat-sync-1',
        correct: 9,
        total: 10,
        accuracyPercent: 90,
        createdAt: '2026-12-02T14:39:00+07:00',
      }),
    ];

    const summary = computeLongitudinalProgressSummary(records);
    const unified = buildUnifiedRehabMinigameSummary({
      patientId: 'pat-sync-1',
      sessions,
      longitudinalSummary: summary,
    });
    const groups = groupStreamTimelineByDay(unified.timeline, '2026-12-02');
    const dec2Group = groups.find((g) => g.dayKey === '2026-12-02');
    expect(dec2Group).toBeDefined();

    const report = buildDailyDetailReport(dec2Group!);
    expect(report.dayKey).toBe('2026-12-02');
    expect(report.dateHeadingTh).toBe('วันพุธที่ 2 ธันวาคม 2569');
    expect(report.totalItems).toBe(3);
    expect(report.physioCount).toBe(2);
    expect(report.minigameCount).toBe(1);
    // Physio avg = (80% + 100%) / 2 = 90.0%, Minigame = 90.0%, Overall = 90.0%
    expect(report.avgPhysioAchievementPct).toBe(90);
    expect(report.maxRomDeg).toBe(180);
    expect(report.minRomDeg).toBe(144);
    expect(report.bestScore0To6).toBe(6);
    expect(report.avgMinigameAccuracyPct).toBe(90);
    expect(report.minigameTotalCorrect).toBe(9);
    expect(report.minigameTotalQuestions).toBe(10);
    expect(report.overallDayPct).toBe(90);
    expect(report.exercises).toHaveLength(2);
    expect(report.chronologicalSessions).toHaveLength(3);
    expect(report.chronologicalSessions[0].orderIndex).toBe(1);
    expect(report.chronologicalSessions[2].kind).toBe('minigame');

    const patient: PatientRecord = {
      id: 'pat-sync-1',
      hn: 'HN-840407',
      fullName: 'นาย pj pj',
      age: 65,
      gender: 'ชาย',
      phone: '0891112233',
      diagnosis: 'Elderly Upper Limb Weakness',
      affectedSide: 'BOTH',
      assignedPtId: 'pt-1',
      delegatedToPtId: null,
      delegationNote: null,
      nextAppointmentDate: '2026-12-05',
      registrationStatus: 'active',
      enrolledAt: '2026-11-01T00:00:00.000Z',
      universalHealthLinkCode: 'DTC-EHR-A34CDBE9',
    };
    const staffUser: UserAccount = {
      id: 'staff-1',
      username: 'pt_demo',
      fullName: 'กภ. หมอเทค',
      role: 'pt',
      phone: '02-000-0001',
      active: true,
      createdAt: '2026-11-01T00:00:00.000Z',
    };

    const detailHtml = renderToStaticMarkup(
      React.createElement(PatientClinicalRecordPanel, {
        patients: [patient],
        sessions,
        currentUser: staffUser,
        selectedPatientId: patient.id,
        onSelectPatientId: () => {},
        initialRecordsOverride: records,
        initialSelectedStreamDayKey: '2026-12-02',
      }),
    );

    // Extract the Stream Daily Detail section (excluding SSR-hidden GRADES all-time tab)
    const detailStart = detailHtml.indexOf('data-testid="classroom-stream-daily-detail"');
    const classworkStart = detailHtml.indexOf('data-testid="classroom-panel-CLASSWORK"');
    expect(detailStart).toBeGreaterThan(-1);
    const streamDetailSlice =
      classworkStart > detailStart ? detailHtml.slice(detailStart, classworkStart) : detailHtml.slice(detailStart);

    expect(streamDetailSlice).toContain('data-testid="daily-detail-back-btn"');
    expect(streamDetailSlice).toContain('วันพุธที่ 2 ธันวาคม 2569');
    expect(streamDetailSlice).toContain('data-testid="daily-detail-kpi-strip"');
    expect(streamDetailSlice).toContain('data-testid="daily-detail-exercise-breakdown"');
    expect(streamDetailSlice).toContain('data-testid="daily-detail-bar-chart"');
    expect(streamDetailSlice).toContain('data-testid="daily-detail-activity-list"');
    expect(streamDetailSlice).toContain('ผลรวมประจำวัน');
    expect(streamDetailSlice).toContain('90.0%');
    expect(streamDetailSlice).toContain('9/10 ข้อ');
    // Must strictly isolate Dec 2 and NOT show Dec 1's exercise inside Dec 2's daily detail view
    expect(streamDetailSlice).not.toContain('งอข้อศอก (เฉพาะวันที่ 1)');
    expect(streamDetailSlice).not.toContain('day1-rec-1');
    expect(EMOJI_RE.test(detailHtml)).toBe(false);
  });
});

