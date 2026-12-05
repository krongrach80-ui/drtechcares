import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_MINIGAME_QUESTION_COUNT,
  clampMinigameQuestionCount,
  resolvePrescribedMinigameQuestionCount,
  resolveTodayPatientSchedule,
  type DrTechCaresApiClient,
  type ManagedExerciseRecord,
  type ModpackRecord,
  type PatientRecord,
  type RehabScheduleItem,
} from '@drtechcares/api-client';
import { createCloudRouter } from '../../packages/api-client/src/cloudRouter';
import {
  resetHydrationCacheForTests,
  resetSupabaseCircuitForTests,
} from '../../packages/api-client/src/supabasePersistence';
import { CLINICAL_EXERCISES } from '@drtechcares/pose-engine';
import { l2Normalize } from '@drtechcares/smart-biometric-core';
import {
  sampleCognitiveCards,
  sampleTenCognitiveCards,
} from '../../apps/kiosk/src/PhysicalCardGameData';
import { ScheduleCreatorAndDayModal } from '../components/PortalSubModals';

const SAMPLE_EXERCISES: ManagedExerciseRecord[] = CLINICAL_EXERCISES.map((ex) => ({
  ...ex,
  createdBy: 'system',
  active: true,
}));

const SAMPLE_MODPACKS: ModpackRecord[] = [
  {
    id: 'modpack-core-99',
    name: 'Clinical Cognitive Core (99 Cards)',
    categories: ['food_fruit', 'safety_routine'],
    questionCount: 99,
    createdBy: 'system',
    active: true,
  },
];

const SAMPLE_PATIENT: PatientRecord = {
  id: 'pat-mg-1',
  hn: 'HN-MG-001',
  fullName: 'คุณสมศรี ทดสอบมินิเกม',
  age: 68,
  phone: '0891112233',
  diagnosis: 'ฟื้นฟูการเคลื่อนไหวและสมอง',
  assignedPtId: 'user-pt-1',
  delegatedToPtId: null,
  delegationNote: null,
  nextAppointmentDate: '2026-12-05',
  registrationStatus: 'active',
  enrolledAt: '2026-12-01T00:00:00.000Z',
  rehabSchedules: [
    {
      id: 'sched-1796400000000-1',
      patientId: 'pat-mg-1',
      ptId: 'user-pt-1',
      exerciseId: 'cognitive-card-game',
      modpackId: 'modpack-core-99',
      minigameQuestionCount: 5,
      scheduledDate: '2026-12-05',
      sets: 1,
      reps: 5,
      status: 'ACTIVE',
      notes: 'ทดสอบมินิเกม 5 ข้อ',
    },
  ],
};

describe('Minigame Question Count Selection & End-to-End Sync', () => {
  it('clamps minigame question count to valid bounds and samples exact requested card count', () => {
    expect(clampMinigameQuestionCount(undefined)).toBe(DEFAULT_MINIGAME_QUESTION_COUNT);
    expect(clampMinigameQuestionCount(0)).toBe(1);
    expect(clampMinigameQuestionCount(-4)).toBe(1);
    expect(clampMinigameQuestionCount(5)).toBe(5);
    expect(clampMinigameQuestionCount('15')).toBe(15);
    expect(clampMinigameQuestionCount(99)).toBe(50);

    for (const count of [1, 3, 5, 10, 15, 20]) {
      const cards = sampleCognitiveCards(count);
      expect(cards).toHaveLength(count);
      const uniqueIds = new Set(cards.map((c) => c.id));
      expect(uniqueIds.size).toBe(count);
    }
    expect(sampleTenCognitiveCards()).toHaveLength(10);
  });

  it('propagates minigameQuestionCount through resolveTodayPatientSchedule and supports minigame-only and multi-round schedules', () => {
    const todayIso = '2026-12-05';
    const round1CreatedMs = Date.parse('2026-12-05T02:00:00.000Z');
    const round1Schedules: RehabScheduleItem[] = [
      {
        id: `sched-${round1CreatedMs}-1`,
        patientId: 'pat-mg-1',
        exerciseId: 'cognitive-card-game',
        modpackId: 'modpack-core-99',
        minigameQuestionCount: 5,
        scheduledDate: todayIso,
        sets: 1,
        reps: 5,
        status: 'ACTIVE',
      },
    ];

    const beforeDone = resolveTodayPatientSchedule({
      rehabSchedules: round1Schedules,
      rehabSessions: [],
      todayIso,
    });
    expect(beforeDone.hasAppointmentToday).toBe(true);
    expect(beforeDone.completedToday).toBe(false);
    expect(beforeDone.todayExercises).toHaveLength(1);
    expect(beforeDone.todayExercises[0]?.activityType).toBe('minigame');
    expect(beforeDone.todayExercises[0]?.minigameQuestionCount).toBe(5);
    expect(
      resolvePrescribedMinigameQuestionCount({
        todayExercises: beforeDone.todayExercises,
        rehabSchedules: round1Schedules,
        todayIso,
      }),
    ).toBe(5);

    // After finishing Round 1 minigame, adding Round 2 with 15 questions stays ACTIVE with 15
    const round2CreatedMs = Date.parse('2026-12-05T05:00:00.000Z');
    const twoRoundSchedules: RehabScheduleItem[] = [
      { ...round1Schedules[0], status: 'COMPLETED' },
      {
        id: `sched-${round2CreatedMs}-2`,
        patientId: 'pat-mg-1',
        exerciseId: 'ELDERLY_SH_FLEX_RIGHT',
        exerciseCode: 'ELDERLY_SH_FLEX',
        side: 'RIGHT',
        effectiveCode: 'ELDERLY_SH_FLEX_RIGHT',
        modpackId: 'modpack-core-99',
        minigameQuestionCount: 15,
        scheduledDate: todayIso,
        sets: 2,
        reps: 8,
        status: 'ACTIVE',
      },
    ];
    const afterRound2Added = resolveTodayPatientSchedule({
      rehabSchedules: twoRoundSchedules,
      rehabSessions: [
        {
          id: 'sess-mg-1',
          patientId: 'pat-mg-1',
          activityType: 'minigame',
          exerciseId: 'cognitive-card-game',
          exerciseName: 'มินิเกมฝึกสมอง (การ์ดกายภาพ)',
          completedSets: 1,
          completedReps: 5,
          accuracyPercent: 100,
          maxRomDeg: 0,
          painStopTriggered: false,
          aiFeedback: '',
          kinematicsReplay: [],
          minigameScore: { correct: 5, total: 5, category: 'mixed-99', accuracyPct: 100 },
          createdAt: '2026-12-05T03:00:00.000Z',
        },
      ],
      todayIso,
    });
    expect(afterRound2Added.completedToday).toBe(false);
    const pendingActive = afterRound2Added.todayExercises.filter((e) => e.status !== 'COMPLETED');
    expect(
      resolvePrescribedMinigameQuestionCount({
        todayExercises: pendingActive,
        rehabSchedules: twoRoundSchedules,
        todayIso,
      }),
    ).toBe(15);
  });

  it('renders minigame question count presets, custom input, and minigame-only toggle in ScheduleCreatorAndDayModal', () => {
    const mockApiClient = {
      updatePatient: vi.fn(),
    } as unknown as DrTechCaresApiClient;

    const html = renderToStaticMarkup(
      <ScheduleCreatorAndDayModal
        mode="day_detail"
        selectedDateIso="2026-12-05"
        patient={SAMPLE_PATIENT}
        patients={[SAMPLE_PATIENT]}
        ptUsers={[]}
        exercises={SAMPLE_EXERCISES}
        modpacks={SAMPLE_MODPACKS}
        apiClient={mockApiClient}
        onClose={() => {}}
        onSaved={async () => {}}
      />,
    );

    expect(html).toContain('data-testid="schedule-minigame-config-box"');
    expect(html).toContain('data-testid="schedule-minigame-question-count-input"');
    expect(html).toContain('data-testid="schedule-minigame-preset-3"');
    expect(html).toContain('data-testid="schedule-minigame-preset-5"');
    expect(html).toContain('data-testid="schedule-minigame-preset-10"');
    expect(html).toContain('data-testid="schedule-minigame-preset-15"');
    expect(html).toContain('data-testid="schedule-minigame-preset-20"');
    expect(html).toContain('data-testid="schedule-minigame-only-checkbox"');
    expect(html).toContain('มินิเกม 5 ข้อ');
  });

  it('syncs minigameQuestionCount across warm Worker isolates via PUT /api/patients/:id -> POST /api/biometric/verify and PIN login', async () => {
    const origFetch = globalThis.fetch;
    resetHydrationCacheForTests();
    resetSupabaseCircuitForTests();
    try {
      const makeRelu6 = (seed: number): number[] =>
        l2Normalize(
          Array.from({ length: 1024 }, (_, idx) =>
            Math.max(
              0,
              Math.sin((idx + 1) * (seed * 0.17 + 0.04)) +
                0.4 * Math.cos((idx + 5) * (seed * 0.09 + 0.03)),
            ),
          ),
        );
      const patUuid = '22222222-3333-4444-8555-666666666601';
      const faceVec = makeRelu6(63);
      const patientDbRow: Record<string, unknown> = {
        id: patUuid,
        hn: 'HN-MG-SYNC',
        full_name: 'สมหมาย ซิงก์มินิเกม',
        age: 70,
        phone: '082-555-7788',
        diagnosis: 'ฟื้นฟูสมองและข้อไหล่',
        registration_status: 'active',
        assigned_pt_id: null,
        next_appointment_date: '',
        face_biometric_status: 'VERIFIED',
        face_frames_count: 120,
        history: {
          faceBiometricStatus: 'VERIFIED',
          faceFramesCount: 120,
          biometricEngine: 'human-faceres-1024d',
          masterEmbedding: faceVec,
          angleEmbeddings: {
            center: faceVec,
            left: faceVec,
            right: faceVec,
            up: faceVec,
            down: faceVec,
          },
          rehabSchedules: [] as Record<string, unknown>[],
        },
        created_at: '2026-12-01T00:00:00.000Z',
        updated_at: '2026-12-01T00:00:00.000Z',
      };

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input.toString();
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.includes('/rest/v1/rpc/')) {
          return new Response(JSON.stringify({ code: 'PGRST202', message: 'not found' }), {
            status: 404,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('/rest/v1/patients')) {
          if (method === 'PATCH') {
            const patchBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
            if (typeof patchBody.next_appointment_date === 'string' || patchBody.next_appointment_date === null) {
              patientDbRow.next_appointment_date = patchBody.next_appointment_date ?? '';
            }
            if (patchBody.history && typeof patchBody.history === 'object') {
              patientDbRow.history = patchBody.history;
            }
            return new Response(JSON.stringify([patientDbRow]), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          if (method === 'GET') {
            const hist = patientDbRow.history as Record<string, unknown>;
            const projected = url.includes('rehabSchedules')
              ? {
                  ...patientDbRow,
                  rehabSchedules: hist.rehabSchedules ?? [],
                  historyFaceStatus: 'VERIFIED',
                  historyFaceFramesCount: 120,
                  biometricEngine: 'human-faceres-1024d',
                }
              : { ...patientDbRow };
            return new Response(JSON.stringify([projected]), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
        }
        if (method === 'GET' && url.includes('/rest/v1/patient_biometrics')) {
          return new Response(
            JSON.stringify([
              {
                patient_id: patUuid,
                hn: 'HN-MG-SYNC',
                master_embedding: faceVec,
                angle_embeddings: {
                  center: faceVec,
                  left: faceVec,
                  right: faceVec,
                  up: faceVec,
                  down: faceVec,
                },
                embedding_dim: 1024,
                frames_captured: 120,
                biometric_engine: 'human-faceres-1024d',
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch;

      const fakeJwt =
        'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.signaturemgtestsafe1234567890';
      const kioskRouter = createCloudRouter({
        supabaseUrl: 'https://unit-test-mg.supabase.co',
        supabaseServiceKey: fakeJwt,
      });
      const doctorRouter = createCloudRouter({
        supabaseUrl: 'https://unit-test-mg.supabase.co',
        supabaseServiceKey: fakeJwt,
      });

      // Warm Kiosk isolate before doctor adds minigame course
      const warmRes = await kioskRouter(new Request('http://localhost/api/biometrics/index'));
      expect(warmRes.status).toBe(200);

      // Doctor logs in on separate isolate and saves a 5-question minigame course for today
      const loginRes = await doctorRouter(
        new Request('http://localhost/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'admin', password: 'Admin@2026' }),
        }),
      );
      const { token } = (await loginRes.json()) as { token: string };

      const targetDate = '2026-12-05';
      const putRes = await doctorRouter(
        new Request(`http://localhost/api/patients/${patUuid}`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            nextAppointmentDate: targetDate,
            rehabSchedules: [
              {
                id: `sched-${Date.now()}-1`,
                patientId: patUuid,
                ptId: 'user-pt-1',
                exerciseId: 'cognitive-card-game',
                modpackId: 'modpack-core-99',
                minigameQuestionCount: 5,
                scheduledDate: targetDate,
                sets: 1,
                reps: 5,
                status: 'ACTIVE',
                notes: 'มินิเกม 5 ข้อ',
              },
            ],
          }),
        }),
      );
      expect(putRes.status).toBe(200);

      // Patient scans face on warm Kiosk isolate
      const verifyRes = await kioskRouter(
        new Request('http://localhost/api/biometric/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-device-id': 'KIOSK-MG-TEST' },
          body: JSON.stringify({
            probeVector: faceVec,
            engine: 'human-faceres-1024d',
            clientTodayIso: targetDate,
            livenessEvidence: { biologicalVerified: true, blinkCount: 1, spoofRisk: 0.01 },
          }),
        }),
      );
      expect(verifyRes.status).toBe(200);
      const verifyJson = (await verifyRes.json()) as {
        matched: boolean;
        hasAppointmentToday: boolean;
        completedToday: boolean;
        rehabSchedules: RehabScheduleItem[];
        todayExercises: Array<{ activityType: string; minigameQuestionCount?: number }>;
      };
      expect(verifyJson.matched).toBe(true);
      expect(verifyJson.hasAppointmentToday).toBe(true);
      expect(verifyJson.completedToday).toBe(false);
      expect(verifyJson.rehabSchedules[0]?.minigameQuestionCount).toBe(5);
      expect(verifyJson.todayExercises[0]?.activityType).toBe('minigame');
      expect(verifyJson.todayExercises[0]?.minigameQuestionCount).toBe(5);

      // PIN login on warm Kiosk isolate also receives synced minigameQuestionCount=5
      const pinRes = await kioskRouter(
        new Request('http://localhost/api/kiosk/pin-login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pin: '7788', clientTodayIso: targetDate }),
        }),
      );
      expect(pinRes.status).toBe(200);
      const pinJson = (await pinRes.json()) as {
        matched: boolean;
        todayExercises: Array<{ minigameQuestionCount?: number }>;
      };
      expect(pinJson.matched).toBe(true);
      expect(pinJson.todayExercises[0]?.minigameQuestionCount).toBe(5);
    } finally {
      globalThis.fetch = origFetch;
      vi.restoreAllMocks();
      resetHydrationCacheForTests();
      resetSupabaseCircuitForTests();
    }
  });
});
