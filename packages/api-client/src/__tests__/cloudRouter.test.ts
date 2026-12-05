import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  CANONICAL_HUMAN_FACE_BASELINE_512,
  FACE_EMBEDDING_DIM,
  cosineSimilarity,
  l2Normalize,
} from '@drtechcares/smart-biometric-core';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  DrTechCaresApiClient,
  clampTtsText,
  createCloudDelegatedRouter,
  formatClinicIsoDate,
  formatLocalIsoDate,
  isAdminRole,
  normalizeTtsLang,
  resolveClinicTodayDateContext,
  resolveNextAppointmentDate,
  resolveTodayPatientSchedule,
  synthesizeTtsAudio,
} from '../index';
import {
  HYDRATE_TTL_MS,
  fetchBiometricLibraryStatsFromSupabase,
  hydrateBiometricsLiveFromSupabase,
  hydrateStaffUsersOnly,
  hydrateStateFromSupabase,
  normalizeCompactExemplars,
  purgePatientInSupabaseBestEffort,
  purgeUserInSupabaseBestEffort,
  resetHydrationCacheForTests,
  resetSupabaseCircuitForTests,
  resetUnsupportedColumnsForTests,
  stripOversizedBase64ForDb,
  toSafeUuidOrNull,
  unsupportedColumnsByTable,
  type CloudRouterState,
} from '../supabasePersistence';

function makeHybridEmbedding(seed: number): number[] {
  const raw = new Array<number>(FACE_EMBEDDING_DIM);
  for (let i = 0; i < FACE_EMBEDDING_DIM; i += 1) {
    const dctRipple = i < 128 ? Math.sin((i + 1) * (seed * 0.37)) * 0.28 : 0;
    const patchRipple = i >= 128 && i < 256 ? Math.cos((i - 127) * (seed * 0.53)) * 0.24 : 0;
    const ratioRipple = i >= 256 ? Math.sin((i - 255) * (seed * 0.71)) * 0.045 : 0;
    raw[i] = CANONICAL_HUMAN_FACE_BASELINE_512[i] + dctRipple + patchRipple + ratioRipple;
  }
  return l2Normalize(raw);
}

async function callRouter(
  router: (req: Request) => Promise<Response>,
  path: string,
  init: { method?: string; token?: string; deviceId?: string; body?: unknown } = {},
) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (init.token) headers.Authorization = `Bearer ${init.token}`;
  if (init.deviceId) headers['x-device-id'] = init.deviceId;
  const req = new Request(`https://drtechcares.workers.dev${path}`, {
    method: init.method ?? 'GET',
    headers,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  return router(req);
}

describe('Cloudflare Worker Delegated API Router (Full Parity)', () => {
  const router = createCloudDelegatedRouter({});
  const ownerCentroid = makeHybridEmbedding(2.15);

  it('handles auth, RBAC, 10-shot biometric enroll + verify, clinical guards, security bans, and cascading purge', async () => {
    const health = await callRouter(router, '/api/health');
    expect(health.status).toBe(200);

    // Bad credentials
    const badLogin = await callRouter(router, '/api/auth/login', {
      method: 'POST',
      body: { username: 'admin', password: 'WrongPassword' },
    });
    expect(badLogin.status).toBe(401);

    // Valid logins
    const adminLogin = await callRouter(router, '/api/auth/login', {
      method: 'POST',
      body: { username: 'admin', password: 'Admin@2026' },
    });
    expect(adminLogin.status).toBe(200);
    const { token: adminToken } = (await adminLogin.json()) as { token: string };

    const pt1Login = await callRouter(router, '/api/auth/login', {
      method: 'POST',
      body: { username: 'pt_somchai', password: 'Pt@2026' },
    });
    expect(pt1Login.status).toBe(200);
    const { token: pt1Token } = (await pt1Login.json()) as { token: string };

    const pt2Login = await callRouter(router, '/api/auth/login', {
      method: 'POST',
      body: { username: 'pt_waranya', password: 'Pt@2026' },
    });
    expect(pt2Login.status).toBe(200);
    const { token: pt2Token } = (await pt2Login.json()) as { token: string };

    // RBAC checks
    const auditAsPt = await callRouter(router, '/api/audit-logs', { token: pt1Token });
    expect(auditAsPt.status).toBe(403);
    const auditAsAdmin = await callRouter(router, '/api/audit-logs', { token: adminToken });
    expect(auditAsAdmin.status).toBe(200);

    // 10-shot biometric enrollment
    const rawFrames = [
      ...Array.from({ length: 4 }, () => ({ pose: 'front', vector: ownerCentroid, qualityScore: 0.96 })),
      ...Array.from({ length: 2 }, () => ({ pose: 'left', vector: ownerCentroid, qualityScore: 0.91 })),
      ...Array.from({ length: 2 }, () => ({ pose: 'right', vector: ownerCentroid, qualityScore: 0.92 })),
      ...Array.from({ length: 2 }, () => ({ pose: 'nod', vector: ownerCentroid, qualityScore: 0.93 })),
    ];
    const enrollRes = await callRouter(router, '/api/biometric/enroll', {
      method: 'POST',
      token: pt1Token,
      body: {
        hn: 'HN-EDGE-01',
        fullName: 'คุณสมชาย EdgeTest',
        age: 65,
        diagnosis: 'Cognitive Rehab',
        frontalCentroid: ownerCentroid,
        overallCentroid: ownerCentroid,
        rawFrames,
      },
    });
    expect(enrollRes.status).toBe(201);
    const { patient } = (await enrollRes.json()) as { patient: { id: string } };

    // Verify genuine vs stranger
    const genuineRes = await callRouter(router, '/api/biometric/verify', {
      method: 'POST',
      body: { probeVector: ownerCentroid },
    });
    expect(genuineRes.status).toBe(200);
    const genuineJson = (await genuineRes.json()) as { matched: boolean; patient: { id: string } };
    expect(genuineJson.matched).toBe(true);
    expect(genuineJson.patient.id).toBe(patient.id);

    const strangerRes = await callRouter(router, '/api/biometric/verify', {
      method: 'POST',
      body: { probeVector: makeHybridEmbedding(9.12) },
    });
    expect(strangerRes.status).toBe(401);

    // Append-only medical notes
    const noteRes = await callRouter(router, `/api/patients/${patient.id}/notes`, {
      method: 'POST',
      token: pt1Token,
      body: { content: 'Good focus during matching exercise' },
    });
    expect(noteRes.status).toBe(201);
    const { note } = (await noteRes.json()) as { note: { id: string } };

    const editNoteAsPt = await callRouter(router, `/api/patients/${patient.id}/notes/${note.id}`, {
      method: 'PUT',
      token: pt1Token,
      body: { content: 'Edited' },
    });
    expect(editNoteAsPt.status).toBe(403);
    expect(((await editNoteAsPt.json()) as { error: string }).error).toBe('APPEND_ONLY_NOTES');

    // PT physio course lock
    const physioRes = await callRouter(router, `/api/courses/${patient.id}`, {
      method: 'PUT',
      token: pt1Token,
      body: {
        title: 'Blocked Physio',
        cognitiveModpackId: 'modpack-core-99',
        weeklySchedule: [0, 1, 2, 3, 4, 5, 6].map((dayIndex) => ({
          dayIndex,
          dayType: 'training',
          activityType: 'physio_exercise',
          difficulty: 'medium',
          label: 'Shoulder',
          exercises: [],
        })),
      },
    });
    expect(physioRes.status).toBe(403);
    expect(((await physioRes.json()) as { error: string }).error).toBe('PHYSIO_LOCKED_UNDER_DEVELOPMENT');

    // Delegation with date and note
    const delegateRes = await callRouter(router, `/api/patients/${patient.id}/delegate`, {
      method: 'POST',
      token: pt1Token,
      body: { targetPtId: 'user-pt-2', note: 'ฝากเคส', delegationDate: '2026-11-15' },
    });
    expect(delegateRes.status).toBe(200);
    const delegateJson = (await delegateRes.json()) as {
      patient: { delegatedToPtId: string | null; delegationNote: string | null; delegationDate?: string | null };
    };
    expect(delegateJson.patient.delegatedToPtId).toBe('user-pt-2');
    expect(delegateJson.patient.delegationNote).toBe('ฝากเคส');
    expect(delegateJson.patient.delegationDate).toBe('2026-11-15');

    const pt2Patients = await callRouter(router, '/api/patients', { token: pt2Token });
    const pt2List = ((await pt2Patients.json()) as { patients: { id: string }[] }).patients;
    expect(pt2List.some((p) => p.id === patient.id)).toBe(true);

    // Scoped global library
    const delGlobalEx = await callRouter(router, '/api/exercises/ex-sh-flex-left', {
      method: 'DELETE',
      token: pt1Token,
    });
    if (delGlobalEx.status !== 404) {
      expect(delGlobalEx.status).toBe(403);
    }

    // Inspect frame + biomechanics evaluate
    const inspectRes = await callRouter(router, '/api/biometric/inspect-frame', {
      method: 'POST',
      body: {
        faceCount: 1,
        requestedPose: 'TURN_LEFT',
        metrics: {
          faceHeightRatio: 0.55,
          brightness: 120,
          sharpness: 18,
          eyesVisible: true,
          mouthVisible: true,
          isLive: true,
          depthScore: 0.54,
          yawDeg: -24,
          pitchDeg: 0,
        },
      },
    });
    expect(inspectRes.status).toBe(200);
    expect(((await inspectRes.json()) as { scan_status: string }).scan_status).toBe('PASS');

    const bioEvalRes = await callRouter(router, '/api/biomechanics/evaluate', {
      method: 'POST',
      body: {
        auth_status: { verified: true, patient_id: patient.id, confidence: 0.95, liveness: true },
        spatial_framing: { distance_m: 2.0, full_body_visible: true },
        exercise_prescription: {
          exercise_name: 'Right Shoulder Abduction',
          target_rom_deg: 150,
          hold_sec: 3,
          target_reps: 10,
        },
        live_telemetry: {
          primary_angle_deg: 138.5,
          trunk_tilt_deg: 14.2,
          shoulder_elevation_cm: 1.1,
          angular_velocity_deg_s: 28,
          hold_elapsed_sec: 0,
          pain_score: 0.1,
        },
      },
    });
    expect(bioEvalRes.status).toBe(200);
    expect(((await bioEvalRes.json()) as { kiosk_state: string }).kiosk_state).toBe('ACTIVE_REP');

    // Staff Calls lifecycle: Create -> List -> Acknowledge -> Resolve -> Delete
    const createCallRes = await callRouter(router, '/api/staff-calls', {
      method: 'POST',
      body: {
        kioskId: 'KIOSK-OPD-01',
        patientId: 'HN-9988',
        reason: 'ทดสอบเรียกเจ้าหน้าที่ฉุกเฉินจากหน้าตู้ Kiosk',
      },
    });
    expect(createCallRes.status).toBe(201);
    const createdCall = ((await createCallRes.json()) as { call: { id: string; status: string; kioskId: string } }).call;
    expect(createdCall.status).toBe('open');
    expect(createdCall.kioskId).toBe('KIOSK-OPD-01');

    const listCallsRes = await callRouter(router, '/api/staff-calls', { token: pt1Token });
    expect(listCallsRes.status).toBe(200);
    const listedCalls = ((await listCallsRes.json()) as { calls: { id: string; status: string; createdAt: string }[] }).calls;
    expect(listedCalls.some((c) => c.id === createdCall.id && c.status === 'open')).toBe(true);
    for (let i = 1; i < listedCalls.length; i += 1) {
      expect(Date.parse(listedCalls[i - 1].createdAt)).toBeGreaterThanOrEqual(
        Date.parse(listedCalls[i].createdAt),
      );
    }

    const ackCallRes = await callRouter(router, `/api/staff-calls/${createdCall.id}/acknowledge`, {
      method: 'PATCH',
      token: pt1Token,
    });
    expect(ackCallRes.status).toBe(200);
    const ackedJson = (await ackCallRes.json()) as { ok: boolean; call: { status: string } };
    expect(ackedJson.ok).toBe(true);
    expect(ackedJson.call.status).toBe('acknowledged');

    const resolveCallRes = await callRouter(router, `/api/staff-calls/${createdCall.id}/resolve`, {
      method: 'PATCH',
      token: adminToken,
    });
    expect(resolveCallRes.status).toBe(200);
    const resolvedJson = (await resolveCallRes.json()) as { ok: boolean; call: { status: string } };
    expect(resolvedJson.ok).toBe(true);
    expect(resolvedJson.call.status).toBe('resolved');

    const deleteCallRes = await callRouter(router, `/api/staff-calls/${createdCall.id}`, {
      method: 'DELETE',
      token: adminToken,
    });
    expect(deleteCallRes.status).toBe(200);

    const listCallsAfterDelete = await callRouter(router, '/api/staff-calls', { token: adminToken });
    const afterDeleteJson = (await listCallsAfterDelete.json()) as { calls: { id: string }[] };
    expect(afterDeleteJson.calls.some((c) => c.id === createdCall.id)).toBe(false);

    const auditLogsRes = await callRouter(router, '/api/audit-logs', { token: adminToken });
    expect(auditLogsRes.status).toBe(200);
    const auditPayload = (await auditLogsRes.json()) as {
      logs: { eventType: string; createdAt: string }[];
      activeSessions: { token: string; createdAt: string }[];
    };
    const auditLogs = auditPayload.logs;
    expect(auditLogs.some((l) => l.eventType === 'KIOSK_STAFF_CALL')).toBe(true);
    expect(auditLogs.some((l) => l.eventType === 'STAFF_CALL_RESOLVED')).toBe(true);
    for (let i = 1; i < auditLogs.length; i += 1) {
      expect(Date.parse(auditLogs[i - 1].createdAt)).toBeGreaterThanOrEqual(
        Date.parse(auditLogs[i].createdAt),
      );
    }
    for (let i = 1; i < auditPayload.activeSessions.length; i += 1) {
      expect(Date.parse(auditPayload.activeSessions[i - 1].createdAt)).toBeGreaterThanOrEqual(
        Date.parse(auditPayload.activeSessions[i].createdAt),
      );
    }

    // Force logout + Device ban + Cascading patient purge
    const forceRes = await callRouter(router, '/api/security/force-logout/user-pt-2', {
      method: 'POST',
      token: adminToken,
    });
    expect(forceRes.status).toBe(200);
    const pt2Me = await callRouter(router, '/api/auth/me', { token: pt2Token });
    expect(pt2Me.status).toBe(401);

    const banRes = await callRouter(router, '/api/security/ban', {
      method: 'POST',
      token: adminToken,
      body: { targetType: 'device', value: 'DEV-BLOCKED', reason: 'Test ban' },
    });
    expect(banRes.status).toBe(201);
    const blocked = await callRouter(router, '/api/health', { deviceId: 'DEV-BLOCKED' });
    expect(blocked.status).toBe(403);

    const delPat = await callRouter(router, `/api/patients/${patient.id}`, {
      method: 'DELETE',
      token: adminToken,
    });
    expect(delPat.status).toBe(200);
    expect(((await delPat.json()) as { cascadingPurge: boolean }).cascadingPurge).toBe(true);

    const verifyDeleted = await callRouter(router, '/api/biometric/verify', {
      method: 'POST',
      body: { probeVector: ownerCentroid },
    });
    expect(verifyDeleted.status).toBe(401);
  });

  it('merges staff_calls, audit_logs, and banned_targets across Supabase hydration without wiping in-memory entries', async () => {
    const emptyResult = { data: [] as unknown[], error: null };
    const singleEmptyResult = { data: null, error: null };
    const makeQuery = () => {
      const q: Record<string, unknown> = {
        then: (resolve: (val: unknown) => void) => resolve(emptyResult),
      };
      q.select = () => q;
      q.order = () => q;
      q.limit = () => q;
      q.eq = () => q;
      q.maybeSingle = () => Promise.resolve(singleEmptyResult);
      return q;
    };
    const mockSupabase = {
      from: (table: string) => {
        const q = makeQuery();
        if (table === 'staff_calls') {
          q.then = (resolve: (val: unknown) => void) =>
            resolve({
              data: [
                {
                  id: 'call-shared',
                  kiosk_id: 'KIOSK-OPD-01',
                  patient_id: null,
                  reason: 'Old open copy from DB',
                  status: 'open',
                  created_at: '2026-11-14T10:00:00.000Z',
                },
                {
                  id: 'call-deleted',
                  kiosk_id: 'KIOSK-OPD-01',
                  patient_id: null,
                  reason: 'Deleted call should not return',
                  status: 'resolved',
                  created_at: '2026-11-14T09:00:00.000Z',
                },
              ],
              error: null,
            });
        }
        if (table === 'patients') {
          q.then = (resolve: (val: unknown) => void) =>
            resolve({
              data: [
                {
                  id: 'pat-delegated-1',
                  hn: 'HN-61716',
                  full_name: 'Pdasdwa',
                  age: 45,
                  gender: 'ชาย',
                  phone: '0811112233',
                  diagnosis: 'เข่า (Knee)',
                  assigned_pt_id: '00000000-0000-4000-8000-000000000002',
                  delegated_to_pt_id: null,
                  delegation_note: null,
                  next_appointment_date: '2026-11-15',
                  registration_status: 'active',
                  face_biometric_status: 'VERIFIED',
                  history: {},
                  created_at: '2026-11-14T10:00:00.000Z',
                },
              ],
              error: null,
            });
        }
        return q;
      },
    } as unknown as SupabaseClient;

    const state: CloudRouterState = {
      users: [],
      deleted_staff_call_ids: ['call-deleted'],
      patients: [
        {
          id: 'pat-delegated-1',
          hn: 'HN-61716',
          fullName: 'Pdasdwa',
          age: 45,
          gender: 'ชาย',
          phone: '0811112233',
          diagnosis: 'เข่า (Knee)',
          assignedPtId: '00000000-0000-4000-8000-000000000002',
          delegatedToPtId: '00000000-0000-4000-8000-000000000003',
          delegationDate: '2026-11-14',
          delegationNote: 'ดูแลฝึกช่วงบ่าย',
          nextAppointmentDate: '2026-11-15',
          registrationStatus: 'active',
          enrolledAt: '2026-11-14T10:00:00.000Z',
          faceBiometricStatus: 'VERIFIED',
        },
      ],
      face_templates: [],
      medical_notes: [],
      patient_courses: [],
      rehab_sessions: [],
      treatment_reports: [],
      exercises: [],
      modpacks: [],
      staff_calls: [
        {
          id: 'call-local-only',
          kioskId: 'KIOSK-OPD-01',
          patientId: null,
          reason: 'คำเรียกเจ้าหน้าที่ในหน่วยความจำ',
          status: 'open',
          createdAt: '2026-11-14T12:00:00.000Z',
        },
        {
          id: 'call-shared',
          kioskId: 'KIOSK-OPD-01',
          patientId: null,
          reason: 'Resolved in memory',
          status: 'resolved',
          createdAt: '2026-11-14T10:00:00.000Z',
        },
      ],
      audit_logs: [
        {
          id: 'audit-local',
          eventType: 'KIOSK_STAFF_CALL',
          actorRole: 'patient_kiosk',
          actorId: 'KIOSK-OPD-01',
          actorName: 'KIOSK-OPD-01',
          ipAddress: '127.0.0.1',
          deviceId: 'kiosk',
          detail: 'Local audit entry',
          createdAt: '2026-11-14T12:00:00.000Z',
        },
      ],
      banned_targets: [],
      active_sessions: [
        {
          token: 'tok-older',
          userId: 'user-super-1',
          role: 'super_admin',
          ipAddress: '127.0.0.1',
          deviceId: 'DEV-1',
          createdAt: '2026-11-14T10:00:00.000Z',
          revoked: false,
        },
        {
          token: 'tok-newer',
          userId: 'user-super-1',
          role: 'super_admin',
          ipAddress: '127.0.0.1',
          deviceId: 'DEV-2',
          createdAt: '2026-11-14T14:26:00.000Z',
          revoked: false,
        },
      ],
      system_settings: {
        aiFaceScanEnabled: true,
        aiFaceThreshold: 0.925,
        aiPoseDetectionEnabled: false,
        kioskAutoResetSec: 6,
      },
      kiosks: [],
    };

    await hydrateStateFromSupabase(mockSupabase, state);

    expect(state.staff_calls.some((c) => c.id === 'call-local-only')).toBe(true);
    expect(state.staff_calls.find((c) => c.id === 'call-shared')?.status).toBe('resolved');
    expect(state.staff_calls.some((c) => c.id === 'call-deleted')).toBe(false);
    expect(state.audit_logs.some((l) => l.id === 'audit-local')).toBe(true);
    expect(state.active_sessions[0].token).toBe('tok-newer');
    expect(state.active_sessions[1].token).toBe('tok-older');
    const hydratedPatient = state.patients.find((p) => p.id === 'pat-delegated-1');
    expect(hydratedPatient?.delegatedToPtId).toBe('00000000-0000-4000-8000-000000000003');
    expect(hydratedPatient?.delegationDate).toBe('2026-11-14');
    expect(hydratedPatient?.delegationNote).toBe('ดูแลฝึกช่วงบ่าย');

    // Verify explicit cancellation via override remains cleared across hydration
    state.delegation_overrides = {
      'pat-delegated-1': {
        delegatedToPtId: null,
        delegationDate: null,
        delegationNote: null,
      },
    };
    await hydrateStateFromSupabase(mockSupabase, state, { force: true });
    expect(state.patients.find((p) => p.id === 'pat-delegated-1')?.delegatedToPtId).toBeNull();
  });

  it('validates /api/tts query parameters and synthesizes audio via fallback upstream fetch', async () => {
    const badTts = await callRouter(router, '/api/tts?lang=th');
    expect(badTts.status).toBe(400);

    expect(normalizeTtsLang('th-TH')).toBe('th');
    expect(normalizeTtsLang('en-US')).toBe('en');
    expect(normalizeTtsLang('zh-CN')).toBe('zh-CN');
    expect(normalizeTtsLang('cn')).toBe('zh-CN');
    expect(clampTtsText('  ค่อยๆ   เคลื่อนไหว   ไปยังเป้าหมาย  ')).toBe('ค่อยๆ เคลื่อนไหว ไปยังเป้าหมาย');

    const calls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      calls.push(urlStr);
      if (urlStr.includes('client=tw-ob')) {
        return new Response(null, { status: 429 });
      }
      const fakeMp3 = new Uint8Array(512).fill(0xff);
      return new Response(fakeMp3, {
        status: 200,
        headers: { 'Content-Type': 'audio/mpeg' },
      });
    };

    const result = await synthesizeTtsAudio('th', 'สวัสดีครับ', mockFetch);
    expect(calls.length).toBe(2);
    expect(calls[0]).toContain('tl=th');
    expect(calls[1]).toContain('client=gtx');
    expect(result?.provider).toBe('google-gtx');
    expect(result?.contentType).toBe('audio/mpeg');
    expect(result?.audio.byteLength).toBe(512);
  });

  it('enforces 1 rehab session per day by marking completedToday in resolveTodayPatientSchedule and /api/sessions', async () => {
    const todayIso = formatLocalIsoDate(new Date());
    const baseSchedule = {
      id: 'sched-1',
      patientId: 'pat-1',
      ptId: 'user-pt-1',
      scheduledDate: todayIso,
      exerciseId: 'ex-shoulder-flexion-r',
      sets: 3,
      reps: 10,
      status: 'ACTIVE' as const,
    };

    const beforeDone = resolveTodayPatientSchedule({
      rehabSchedules: [baseSchedule],
      rehabSessions: [
        {
          id: 'sess-checkin',
          patientId: 'pat-1',
          activityType: 'physio_exercise',
          exerciseId: 'CLINIC_CHECKIN',
          exerciseName: 'Check-in',
          completedSets: 0,
          completedReps: 0,
          accuracyPercent: 100,
          maxRomDeg: 0,
          painStopTriggered: false,
          aiFeedback: 'Checked in',
          kinematicsReplay: [],
          createdAt: `${todayIso}T08:00:00.000Z`,
        },
      ],
    });
    expect(beforeDone.hasAppointmentToday).toBe(true);
    expect(beforeDone.completedToday).toBe(false);
    expect(beforeDone.todayExercises[0]?.status).toBe('ACTIVE');

    const afterSession = resolveTodayPatientSchedule({
      rehabSchedules: [baseSchedule],
      rehabSessions: [
        {
          id: 'sess-physio-1',
          patientId: 'pat-1',
          activityType: 'physio_exercise',
          exerciseId: 'ex-shoulder-flexion-r',
          exerciseName: 'ยกแขนตรงไปด้านหน้า (ขวา)',
          completedSets: 3,
          completedReps: 10,
          accuracyPercent: 100,
          maxRomDeg: 145,
          painStopTriggered: false,
          aiFeedback: 'Completed',
          kinematicsReplay: [],
          createdAt: new Date().toISOString(),
        },
      ],
    });
    expect(afterSession.completedToday).toBe(true);
    expect(afterSession.todayExercises[0]?.status).toBe('COMPLETED');

    // Router end-to-end check with POST /api/sessions -> /api/biometric/index + /api/biometric/verify
    const dailyRouter = createCloudDelegatedRouter({});
    const ptLogin = await callRouter(dailyRouter, '/api/auth/login', {
      method: 'POST',
      body: { username: 'pt_somchai', password: 'Pt@2026' },
    });
    const { token: ptToken } = (await ptLogin.json()) as { token: string };
    const dailyCentroid = makeHybridEmbedding(5.42);
    const rawFrames = [
      ...Array.from({ length: 4 }, () => ({ pose: 'front', vector: dailyCentroid, qualityScore: 0.96 })),
      ...Array.from({ length: 2 }, () => ({ pose: 'left', vector: dailyCentroid, qualityScore: 0.91 })),
      ...Array.from({ length: 2 }, () => ({ pose: 'right', vector: dailyCentroid, qualityScore: 0.92 })),
      ...Array.from({ length: 2 }, () => ({ pose: 'nod', vector: dailyCentroid, qualityScore: 0.93 })),
    ];
    const enrollRes = await callRouter(dailyRouter, '/api/biometric/enroll', {
      method: 'POST',
      token: ptToken,
      body: {
        hn: 'HN-DAILY-01',
        fullName: 'คุณทดสอบ วันละหนึ่งครั้ง',
        age: 60,
        diagnosis: 'Shoulder Rehab',
        frontalCentroid: dailyCentroid,
        overallCentroid: dailyCentroid,
        rawFrames,
      },
    });
    expect(enrollRes.status).toBe(201);
    const { patient } = (await enrollRes.json()) as { patient: { id: string } };

    // Schedule today's rehab for the patient
    const updateSchedRes = await callRouter(dailyRouter, `/api/patients/${patient.id}`, {
      method: 'PUT',
      token: ptToken,
      body: {
        rehabSchedules: [
          {
            id: 'sched-daily-1',
            patientId: patient.id,
            ptId: 'user-pt-1',
            scheduledDate: todayIso,
            exerciseId: 'ex-shoulder-flexion-r',
            sets: 3,
            reps: 10,
            status: 'ACTIVE',
          },
        ],
      },
    });
    expect(updateSchedRes.status).toBe(200);

    const beforeVerify = await callRouter(dailyRouter, '/api/biometric/verify', {
      method: 'POST',
      body: { probeVector: dailyCentroid },
    });
    expect(beforeVerify.status).toBe(200);
    const beforeVerifyJson = (await beforeVerify.json()) as {
      matched: boolean;
      hasAppointmentToday: boolean;
      completedToday: boolean;
    };
    expect(beforeVerifyJson.matched).toBe(true);
    expect(beforeVerifyJson.hasAppointmentToday).toBe(true);
    expect(beforeVerifyJson.completedToday).toBe(false);

    const sessionRes = await callRouter(dailyRouter, '/api/sessions', {
      method: 'POST',
      body: {
        patientId: patient.id,
        activityType: 'physio_exercise',
        exerciseId: 'ex-shoulder-flexion-r',
        exerciseName: 'ยกแขนตรงไปด้านหน้า (ขวา)',
        completedSets: 3,
        completedReps: 10,
        accuracyPercent: 100,
        maxRomDeg: 145,
        painStopTriggered: false,
        scheduledDate: todayIso,
        markDailyCompleted: true,
      },
    });
    expect(sessionRes.status).toBe(201);

    const afterVerify = await callRouter(dailyRouter, '/api/biometric/verify', {
      method: 'POST',
      body: { probeVector: dailyCentroid },
    });
    expect(afterVerify.status).toBe(200);
    const afterVerifyJson = (await afterVerify.json()) as {
      completedToday: boolean;
      todayExercises: Array<{ status: string }>;
    };
    expect(afterVerifyJson.completedToday).toBe(true);
    expect(afterVerifyJson.todayExercises[0]?.status).toBe('COMPLETED');

    const indexRes = await callRouter(dailyRouter, '/api/biometrics/index');
    expect(indexRes.status).toBe(200);
    const indexJson = (await indexRes.json()) as {
      index: Array<{ patientId: string; completedToday?: boolean }>;
    };
    const indexEntry = indexJson.index.find((e) => e.patientId === patient.id);
    expect(indexEntry?.completedToday).toBe(true);
  });

  it('resolves nextAppointmentDate and nextAppointmentAfterToday directly from rehabSchedules before and after daily completion', async () => {
    const today = new Date();
    const todayIso = formatLocalIsoDate(today);
    const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
    const tomorrowIso = formatLocalIsoDate(tomorrow);
    const future = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 3);
    const futureIso = formatLocalIsoDate(future);

    // 1. Unit checks: today (ACTIVE), tomorrow (REST), +3d (ACTIVE)
    const schedules = [
      {
        id: 'sched-today',
        patientId: 'pat-next-1',
        ptId: 'user-pt-1',
        scheduledDate: todayIso,
        exerciseId: 'ex-shoulder-flexion-r',
        sets: 3,
        reps: 10,
        status: 'ACTIVE' as const,
      },
      {
        id: 'sched-rest',
        patientId: 'pat-next-1',
        ptId: 'user-pt-1',
        scheduledDate: tomorrowIso,
        exerciseId: 'ex-shoulder-flexion-r',
        sets: 3,
        reps: 10,
        status: 'REST' as const,
      },
      {
        id: 'sched-future',
        patientId: 'pat-next-1',
        ptId: 'user-pt-1',
        scheduledDate: futureIso,
        exerciseId: 'ex-shoulder-flexion-l',
        sets: 3,
        reps: 10,
        status: 'ACTIVE' as const,
      },
    ];

    // Before today's completion: nextAppointmentDate = todayIso, nextAppointmentAfterToday = futureIso (skips REST tomorrowIso)
    const beforeSchedule = resolveTodayPatientSchedule({
      rehabSchedules: schedules,
      fallbackNextAppointmentDate: todayIso,
      now: today,
    });
    expect(beforeSchedule.nextAppointmentDate).toBe(todayIso);
    expect(beforeSchedule.nextAppointmentAfterToday).toBe(futureIso);

    // After today's completion: both advance to futureIso, never returning todayIso
    const completedSchedules = schedules.map((item) =>
      item.id === 'sched-today' ? { ...item, status: 'COMPLETED' as const } : item,
    );
    const afterSchedule = resolveTodayPatientSchedule({
      rehabSchedules: completedSchedules,
      fallbackNextAppointmentDate: todayIso,
      now: today,
    });
    expect(afterSchedule.completedToday).toBe(true);
    expect(afterSchedule.nextAppointmentDate).toBe(futureIso);
    expect(afterSchedule.nextAppointmentAfterToday).toBe(futureIso);

    // Even if only today was scheduled and completed, nextAppointmentAfterToday must never repeat todayIso
    expect(
      resolveNextAppointmentDate({
        rehabSchedules: [completedSchedules[0]],
        fallbackNextAppointmentDate: todayIso,
        todayIso,
        completedToday: true,
        afterTodayOnly: true,
      }),
    ).toBe('');

    // 2. End-to-end router check: completing today's session via POST /api/sessions advances patient.nextAppointmentDate to futureIso
    const router = createCloudDelegatedRouter({});
    const ptLogin = await callRouter(router, '/api/auth/login', {
      method: 'POST',
      body: { username: 'pt_somchai', password: 'Pt@2026' },
    });
    const { token: ptToken } = (await ptLogin.json()) as { token: string };
    const centroid = makeHybridEmbedding(6.19);
    const rawFrames = [
      ...Array.from({ length: 4 }, () => ({ pose: 'front', vector: centroid, qualityScore: 0.96 })),
      ...Array.from({ length: 2 }, () => ({ pose: 'left', vector: centroid, qualityScore: 0.91 })),
      ...Array.from({ length: 2 }, () => ({ pose: 'right', vector: centroid, qualityScore: 0.92 })),
      ...Array.from({ length: 2 }, () => ({ pose: 'nod', vector: centroid, qualityScore: 0.93 })),
    ];
    const enrollRes = await callRouter(router, '/api/biometric/enroll', {
      method: 'POST',
      token: ptToken,
      body: {
        hn: 'HN-NEXT-01',
        fullName: 'Pize Next Date Test',
        age: 34,
        diagnosis: 'Shoulder Flexion',
        frontalCentroid: centroid,
        overallCentroid: centroid,
        rawFrames,
      },
    });
    expect(enrollRes.status).toBe(201);
    const { patient } = (await enrollRes.json()) as { patient: { id: string } };

    // Deliberately pass stale nextAppointmentDate alongside rehabSchedules; router normalizes against schedule table
    const putSchedRes = await callRouter(router, `/api/patients/${patient.id}`, {
      method: 'PUT',
      token: ptToken,
      body: {
        nextAppointmentDate: todayIso,
        rehabSchedules: schedules.map((s) => ({ ...s, patientId: patient.id })),
      },
    });
    expect(putSchedRes.status).toBe(200);

    const beforeVerify = await callRouter(router, '/api/biometric/verify', {
      method: 'POST',
      body: { probeVector: centroid },
    });
    const beforeVerifyJson = (await beforeVerify.json()) as {
      patient: { nextAppointmentDate: string };
    };
    expect(beforeVerifyJson.patient.nextAppointmentDate).toBe(todayIso);

    const completeRes = await callRouter(router, '/api/sessions', {
      method: 'POST',
      body: {
        patientId: patient.id,
        activityType: 'physio_exercise',
        exerciseId: 'ex-shoulder-flexion-r',
        exerciseName: 'ยกแขนตรงไปด้านหน้า (ขวา)',
        completedSets: 3,
        completedReps: 10,
        accuracyPercent: 100,
        maxRomDeg: 145,
        painStopTriggered: false,
        scheduledDate: todayIso,
        markDailyCompleted: true,
      },
    });
    expect(completeRes.status).toBe(201);

    const afterVerify = await callRouter(router, '/api/biometric/verify', {
      method: 'POST',
      body: { probeVector: centroid },
    });
    const afterVerifyJson = (await afterVerify.json()) as {
      completedToday: boolean;
      patient: { nextAppointmentDate: string };
    };
    expect(afterVerifyJson.completedToday).toBe(true);
    expect(afterVerifyJson.patient.nextAppointmentDate).toBe(futureIso);

    const indexRes = await callRouter(router, '/api/biometrics/index');
    const indexJson = (await indexRes.json()) as {
      index: Array<{ patientId: string; nextAppointmentDate: string }>;
    };
    expect(indexJson.index.find((e) => e.patientId === patient.id)?.nextAppointmentDate).toBe(
      futureIso,
    );
  });

  it('persists initial rehabSchedules and synced nextAppointmentDate during POST /api/biometric/enroll', async () => {
    const router = createCloudDelegatedRouter({});
    const ptLogin = await callRouter(router, '/api/auth/login', {
      method: 'POST',
      body: { username: 'pt_somchai', password: 'Pt@2026' },
    });
    const { token: ptToken } = (await ptLogin.json()) as { token: string };

    const today = new Date();
    const todayIso = formatLocalIsoDate(today);
    const plus2 = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 2);
    const plus2Iso = formatLocalIsoDate(plus2);

    const centroid = makeHybridEmbedding(7.41);
    const rawFrames = [
      ...Array.from({ length: 4 }, () => ({ pose: 'front', vector: centroid, qualityScore: 0.97 })),
      ...Array.from({ length: 2 }, () => ({ pose: 'left', vector: centroid, qualityScore: 0.93 })),
      ...Array.from({ length: 2 }, () => ({ pose: 'right', vector: centroid, qualityScore: 0.94 })),
      ...Array.from({ length: 2 }, () => ({ pose: 'nod', vector: centroid, qualityScore: 0.95 })),
    ];

    const enrollRes = await callRouter(router, '/api/biometric/enroll', {
      method: 'POST',
      token: ptToken,
      body: {
        hn: 'HN-ENROLL-RX-01',
        fullName: 'คนไข้ใหม่ กำหนดท่ากายภาพ',
        age: 52,
        diagnosis: 'ข้อไหล่ติด',
        nextAppointmentDate: '',
        rehabSchedules: [
          {
            id: 'sched-init-2',
            patientId: 'pending',
            exerciseId: 'ELDERLY_SH_ABD_R',
            scheduledDate: plus2Iso,
            sets: 3,
            reps: 10,
            status: 'ACTIVE',
            notes: 'ฝึกต่อที่คลินิก',
          },
          {
            id: 'sched-init-1',
            patientId: 'pending',
            exerciseId: 'ELDERLY_SH_FLEX_R',
            scheduledDate: todayIso,
            sets: 3,
            reps: 12,
            status: 'ACTIVE',
            notes: 'เริ่มฝึกวันแรกที่ตู้',
          },
        ],
        frontalCentroid: centroid,
        overallCentroid: centroid,
        rawFrames,
      },
    });
    expect(enrollRes.status).toBe(201);
    const { patient } = (await enrollRes.json()) as {
      patient: {
        id: string;
        nextAppointmentDate: string;
        rehabSchedules: Array<{ id: string; patientId: string; exerciseId?: string; scheduledDate: string }>;
      };
    };

    expect(patient.nextAppointmentDate).toBe(todayIso);
    expect(patient.rehabSchedules).toHaveLength(2);
    expect(patient.rehabSchedules.every((s) => s.patientId === patient.id)).toBe(true);
    expect(patient.rehabSchedules[0]?.exerciseId).toBe('ELDERLY_SH_FLEX_R');

    const verifyRes = await callRouter(router, '/api/biometric/verify', {
      method: 'POST',
      body: { probeVector: centroid },
    });
    expect(verifyRes.status).toBe(200);
    const verifyJson = (await verifyRes.json()) as {
      matched: boolean;
      hasAppointmentToday: boolean;
      todayExercises: Array<{ exerciseId: string; sets: number; reps: number }>;
      patient: { nextAppointmentDate: string };
    };
    expect(verifyJson.matched).toBe(true);
    expect(verifyJson.hasAppointmentToday).toBe(true);
    expect(verifyJson.patient.nextAppointmentDate).toBe(todayIso);
    expect(verifyJson.todayExercises.map((e) => e.exerciseId)).toEqual(['ELDERLY_SH_FLEX_R']);
    expect(verifyJson.todayExercises[0]?.sets).toBe(3);
    expect(verifyJson.todayExercises[0]?.reps).toBe(12);
  });

  it('rejects unregistered stranger sharing 3D craniofacial subband during POST /api/biometric/verify', async () => {
    const router = createCloudDelegatedRouter({});
    const ptLogin = await callRouter(router, '/api/auth/login', {
      method: 'POST',
      body: { username: 'pt_somchai', password: 'Pt@2026' },
    });
    const { token: ptToken } = (await ptLogin.json()) as { token: string };

    const ownerVec = makeHybridEmbedding(4.25);
    const rawFrames = [
      ...Array.from({ length: 4 }, () => ({ pose: 'front', vector: ownerVec, qualityScore: 0.97 })),
      ...Array.from({ length: 2 }, () => ({ pose: 'left', vector: ownerVec, qualityScore: 0.93 })),
      ...Array.from({ length: 2 }, () => ({ pose: 'right', vector: ownerVec, qualityScore: 0.94 })),
      ...Array.from({ length: 2 }, () => ({ pose: 'nod', vector: ownerVec, qualityScore: 0.95 })),
    ];

    const enrollRes = await callRouter(router, '/api/biometric/enroll', {
      method: 'POST',
      token: ptToken,
      body: {
        hn: 'HN-STRANGER-GUARD-01',
        fullName: 'พัทธดนย์ ทดสอบยืนยันตัวตน',
        age: 30,
        diagnosis: 'ฟื้นฟูข้อไหล่',
        frontalCentroid: ownerVec,
        overallCentroid: ownerVec,
        rawFrames,
      },
    });
    expect(enrollRes.status).toBe(201);

    const strangerShared3D = l2Normalize([
      ...makeHybridEmbedding(19.75).slice(0, 256),
      ...ownerVec.slice(256),
    ]);

    const strangerVerify = await callRouter(router, '/api/biometric/verify', {
      method: 'POST',
      body: { probeVector: strangerShared3D },
    });
    expect(strangerVerify.status).toBe(401);
    const strangerJson = (await strangerVerify.json()) as {
      matched: boolean;
      patient?: unknown;
    };
    expect(strangerJson.matched).toBe(false);
    expect(strangerJson.patient).toBeUndefined();

    const ownerVerify = await callRouter(router, '/api/biometric/verify', {
      method: 'POST',
      body: { probeVector: ownerVec },
    });
    expect(ownerVerify.status).toBe(200);
    const ownerJson = (await ownerVerify.json()) as {
      matched: boolean;
      confidencePercent: number;
    };
    expect(ownerJson.matched).toBe(true);
    expect(ownerJson.confidencePercent).toBeGreaterThanOrEqual(85);
  });

  it('persists 5-angle face photos and auto-heals VERIFIED rows with face_frames_count = 0 during hydration', async () => {
    const router = createCloudDelegatedRouter({});
    const ptLogin = await callRouter(router, '/api/auth/login', {
      method: 'POST',
      body: { username: 'pt_somchai', password: 'Pt@2026' },
    });
    const { token: ptToken } = (await ptLogin.json()) as { token: string };

    const vec = makeHybridEmbedding(7.5);
    const angleUrls = {
      center: 'https://cdn.example.test/center.jpg',
      left: 'https://cdn.example.test/left.jpg',
      right: 'https://cdn.example.test/right.jpg',
      up: 'https://cdn.example.test/up.jpg',
      down: 'https://cdn.example.test/down.jpg',
    };
    const compositeUrl = 'https://cdn.example.test/composite-5angles.jpg';

    const enrollRes = await callRouter(router, '/api/biometric/enroll', {
      method: 'POST',
      token: ptToken,
      body: {
        hn: 'HN-5ANGLE-01',
        fullName: 'ผู้ป่วย ทดสอบห้ามุมกล้อง',
        age: 29,
        diagnosis: 'ฟื้นฟูข้อเข่า',
        faceImageUrl: compositeUrl,
        angleImageUrls: angleUrls,
        faceImageUrls: [compositeUrl, ...Object.values(angleUrls)],
        masterEmbedding: vec,
        angleEmbeddings: {
          center: vec,
          left: vec,
          right: vec,
          up: vec,
          down: vec,
        },
        framesCaptured: 120,
        qualityScore: 0.96,
      },
    });
    expect(enrollRes.status).toBe(201);
    const enrolledJson = (await enrollRes.json()) as {
      patient: {
        faceFramesCount?: number;
        faceImageUrl?: string;
        faceImageUrls?: string[];
        angleImageUrls?: Record<string, string>;
      };
    };
    expect(enrolledJson.patient.faceFramesCount).toBe(120);
    expect(enrolledJson.patient.faceImageUrl).toBe(compositeUrl);
    expect(enrolledJson.patient.angleImageUrls).toEqual(angleUrls);
    expect(enrolledJson.patient.faceImageUrls).toHaveLength(6);

    const updatedPayloads: { id: string; payload: Record<string, unknown> }[] = [];
    const emptyResult = { data: [] as unknown[], error: null };
    const singleEmptyResult = { data: null, error: null };
    const makeQuery = (table: string) => {
      const q: Record<string, unknown> = {
        then: (resolve: (val: unknown) => void) => resolve(emptyResult),
      };
      q.select = () => q;
      q.order = () => q;
      q.limit = () => q;
      q.eq = (col: string, val: string) => {
        if (table === 'patients' && q._pendingUpdate && col === 'id') {
          updatedPayloads.push({
            id: val,
            payload: q._pendingUpdate as Record<string, unknown>,
          });
          return Promise.resolve({ error: null });
        }
        return q;
      };
      q.update = (payload: Record<string, unknown>) => {
        const uq = makeQuery(table);
        uq._pendingUpdate = payload;
        return uq;
      };
      q.maybeSingle = () => Promise.resolve(singleEmptyResult);
      return q;
    };

    const mockSupabase = {
      from: (table: string) => {
        const q = makeQuery(table);
        if (table === 'patients') {
          q.then = (resolve: (val: unknown) => void) =>
            resolve({
              data: [
                {
                  id: 'pat-heal-120',
                  hn: 'HN-65964',
                  full_name: 'พัทธดนย์ ทดสอบ',
                  age: 18,
                  phone: '0914448744',
                  diagnosis: 'ปวดข้อเข่า',
                  assigned_pt_id: '00000000-0000-4000-8000-000000000002',
                  registration_status: 'active',
                  face_biometric_status: 'VERIFIED',
                  face_frames_count: 0,
                  face_image_url: compositeUrl,
                  history: {
                    gender: 'ชาย',
                    faceBiometricStatus: 'VERIFIED',
                    faceFramesCount: 0,
                    faceImageUrl: compositeUrl,
                    faceImageUrls: [compositeUrl, ...Object.values(angleUrls)],
                    angleImageUrls: angleUrls,
                  },
                  created_at: '2026-11-15T14:00:00.000Z',
                },
              ],
              error: null,
            });
        }
        return q;
      },
    } as unknown as SupabaseClient;

    const state: CloudRouterState = {
      users: [],
      patients: [],
      face_templates: [],
      medical_notes: [],
      patient_courses: [],
      rehab_sessions: [],
      treatment_reports: [],
      exercises: [],
      modpacks: [],
      staff_calls: [],
      audit_logs: [],
      banned_targets: [],
      active_sessions: [],
      system_settings: {
        aiFaceScanEnabled: true,
        aiFaceThreshold: 0.925,
        aiPoseDetectionEnabled: false,
        kioskAutoResetSec: 6,
      },
      kiosks: [],
    };

    await hydrateStateFromSupabase(mockSupabase, state);
    const healed = state.patients.find((p) => p.id === 'pat-heal-120');
    expect(healed?.faceFramesCount).toBe(120);
    expect(healed?.angleImageUrls).toEqual(angleUrls);
    expect(healed?.faceImageUrls).toHaveLength(6);
    // Zero unnecessary background Postgres UPDATE writes triggered during read hydration
    expect(updatedPayloads).toHaveLength(0);
  });

  it('resolves duplicate same-person enrollments without margin self-collision during POST /api/biometric/verify', async () => {
    const router = createCloudDelegatedRouter({});
    const ptLogin = await callRouter(router, '/api/auth/login', {
      method: 'POST',
      body: { username: 'pt_somchai', password: 'Pt@2026' },
    });
    const { token: ptToken } = (await ptLogin.json()) as { token: string };

    const olderVec = makeHybridEmbedding(5.25);
    const newerVec = l2Normalize(
      olderVec.map((v, i) => v * 0.85 + makeHybridEmbedding(6.15)[i] * 0.15),
    );
    const buildFrames = (vec: number[]) => [
      ...Array.from({ length: 4 }, () => ({ pose: 'front', vector: vec, qualityScore: 0.96 })),
      ...Array.from({ length: 2 }, () => ({ pose: 'left', vector: vec, qualityScore: 0.94 })),
      ...Array.from({ length: 2 }, () => ({ pose: 'right', vector: vec, qualityScore: 0.95 })),
      ...Array.from({ length: 2 }, () => ({ pose: 'nod', vector: vec, qualityScore: 0.94 })),
    ];

    const oldEnroll = await callRouter(router, '/api/biometric/enroll', {
      method: 'POST',
      token: ptToken,
      body: {
        hn: 'HN-40683',
        fullName: 'พัทธดนย์ ผ่องอารมย์',
        age: 28,
        diagnosis: 'ฟื้นฟูข้อไหล่',
        frontalCentroid: olderVec,
        overallCentroid: olderVec,
        rawFrames: buildFrames(olderVec),
      },
    });
    expect(oldEnroll.status).toBe(201);

    // Attempting to enroll the exact same face a second time via /api/biometric/enroll is now blocked with 409!
    const dupBlockEnroll = await callRouter(router, '/api/biometric/enroll', {
      method: 'POST',
      token: ptToken,
      body: {
        hn: 'HN-54720',
        fullName: 'พัทธดนย์ ผ่องอารมย์',
        age: 28,
        diagnosis: 'ฟื้นฟูข้อไหล่',
        frontalCentroid: newerVec,
        overallCentroid: newerVec,
        rawFrames: buildFrames(newerVec),
      },
    });
    expect(dupBlockEnroll.status).toBe(409);

    // Simulate legacy pre-existing same-person duplicate DB rows via skipFaceScan + /api/biometrics
    const newEnroll = await callRouter(router, '/api/biometric/enroll', {
      method: 'POST',
      token: ptToken,
      body: {
        hn: 'HN-54720',
        fullName: 'พัทธดนย์ ผ่องอารมย์',
        age: 28,
        diagnosis: 'ฟื้นฟูข้อไหล่',
        skipFaceScan: true,
      },
    });
    expect(newEnroll.status).toBe(201);
    const { patient: newerPat } = (await newEnroll.json()) as { patient: { id: string; hn: string } };
    const attachNewerRes = await callRouter(router, '/api/biometrics', {
      method: 'POST',
      token: ptToken,
      body: {
        patientId: newerPat.id,
        hn: newerPat.hn,
        fullName: 'พัทธดนย์ ผ่องอารมย์',
        masterEmbedding: newerVec,
        angleEmbeddings: {
          center: newerVec,
          left: newerVec,
          right: newerVec,
          up: newerVec,
          down: newerVec,
        },
        framesCaptured: 120,
      },
    });
    expect(attachNewerRes.status).toBe(201);

    // Probe near both duplicate enrollments (~0.83-0.96 similarity) must match the newer HN rather than colliding on margin
    const liveProbe = l2Normalize(olderVec.map((v, i) => v * 0.45 + newerVec[i] * 0.55));
    const verifyRes = await callRouter(router, '/api/biometric/verify', {
      method: 'POST',
      body: { probeVector: liveProbe },
    });
    expect(verifyRes.status).toBe(200);
    const verifyJson = (await verifyRes.json()) as {
      matched: boolean;
      confidencePercent: number;
      patient?: { hn: string };
    };
    expect(verifyJson.matched).toBe(true);
    expect(verifyJson.confidencePercent).toBeGreaterThanOrEqual(85);
    expect(verifyJson.patient?.hn).toBe('HN-54720');
  });

  it('persists Elderly Mahidol 0-6 score, computes ROM baseline deltas, and links Universal EHR records', async () => {
    const router = createCloudDelegatedRouter({});
    const loginRes = await callRouter(router, '/api/auth/login', {
      method: 'POST',
      body: { username: 'pt_somchai', password: 'Pt@2026' },
    });
    const ptToken = ((await loginRes.json()) as { token: string }).token;

    // 1. Enroll Elderly patient with Mahidol Grade 3 & safe max ROM 115 deg
    const enrollRes = await callRouter(router, '/api/biometric/enroll', {
      method: 'POST',
      token: ptToken,
      body: {
        hn: 'HN-ELDERLY-01',
        fullName: 'คุณวิชัย ฟื้นฟูผู้สูงอายุ',
        age: 67,
        diagnosis: 'ผู้สูงอายุแขนขวาอ่อนแรง',
        careGroup: 'MOBILITY_RECOVERY',
        affectedSide: 'RIGHT',
        motorAssessmentScore: 3,
        adlDressingScore: 2,
        maxSafeRomDeg: 115,
        skipFaceScan: true,
      },
    });
    expect(enrollRes.status).toBe(201);
    const enrolledPatient = ((await enrollRes.json()) as {
      patient: { id: string; universalHealthLinkCode: string; motorAssessmentScore: number; maxSafeRomDeg: number };
    }).patient;
    expect(enrolledPatient.motorAssessmentScore).toBe(3);
    expect(enrolledPatient.maxSafeRomDeg).toBe(115);
    expect(enrolledPatient.universalHealthLinkCode.startsWith('DTC-EHR-')).toBe(true);

    // 2. Record Session 1 (Baseline 35°) then Session 2 (58° -> delta +23°)
    const s1 = await callRouter(router, '/api/sessions', {
      method: 'POST',
      token: ptToken,
      body: {
        patientId: enrolledPatient.id,
        activityType: 'physio_exercise',
        exerciseId: 'ELDERLY_SH_FLEX_R',
        exerciseName: '[ผู้สูงอายุ] ยกแขนขวาไปด้านหน้า',
        completedSets: 2,
        completedReps: 6,
        accuracyPercent: 88,
        maxRomDeg: 35,
      },
    });
    expect(s1.status).toBe(201);

    const s2 = await callRouter(router, '/api/sessions', {
      method: 'POST',
      token: ptToken,
      body: {
        patientId: enrolledPatient.id,
        activityType: 'physio_exercise',
        exerciseId: 'ELDERLY_SH_FLEX_R',
        exerciseName: '[ผู้สูงอายุ] ยกแขนขวาไปด้านหน้า',
        completedSets: 2,
        completedReps: 8,
        accuracyPercent: 94,
        maxRomDeg: 58,
      },
    });
    expect(s2.status).toBe(201);

    const histRes = await callRouter(router, `/api/patients/${enrolledPatient.id}/session-history`, {
      method: 'GET',
      token: ptToken,
    });
    expect(histRes.status).toBe(200);
    const histList = ((await histRes.json()) as {
      history: { baselineRomDeg: number; achievedMaxRomDeg: number; romDeltaDeg: number }[];
    }).history;
    expect(histList.length).toBeGreaterThanOrEqual(2);
    expect(histList[0].baselineRomDeg).toBe(35);
    expect(histList[0].achievedMaxRomDeg).toBe(58);
    expect(histList[0].romDeltaDeg).toBe(23);

    // 3. Universal EHR lookup + external cross-clinic merge into second clinic patient
    const targetEnroll = await callRouter(router, '/api/biometric/enroll', {
      method: 'POST',
      token: ptToken,
      body: {
        hn: 'HN-EXT-99',
        fullName: 'คุณวิชัย ฟื้นฟูผู้สูงอายุ',
        age: 67,
        diagnosis: 'Refer from Hub Clinic',
        skipFaceScan: true,
      },
    });
    const targetId = ((await targetEnroll.json()) as { patient: { id: string } }).patient.id;

    const lookupRes = await callRouter(
      router,
      `/api/ehr/lookup?code=${encodeURIComponent(enrolledPatient.universalHealthLinkCode)}`,
      { method: 'GET', token: ptToken },
    );
    expect(lookupRes.status).toBe(200);
    const lookupJson = (await lookupRes.json()) as { ehrPackage: { sessionHistory: unknown[] } | null };
    expect(lookupJson.ehrPackage?.sessionHistory.length).toBeGreaterThanOrEqual(2);

    const linkRes = await callRouter(router, `/api/patients/${targetId}/link-ehr`, {
      method: 'POST',
      token: ptToken,
      body: { linkCode: enrolledPatient.universalHealthLinkCode },
    });
    expect(linkRes.status).toBe(200);
    const linkJson = (await linkRes.json()) as { importedCount: number; patient: { careGroup: string } };
    expect(linkJson.importedCount).toBeGreaterThanOrEqual(2);
    expect(linkJson.patient.careGroup).toBe('MOBILITY_RECOVERY');
  });

  it('rejects /api/biometric/verify with 403 BIOMETRIC_SPOOF_DETECTED when biological liveness fails', async () => {
    const router = createCloudDelegatedRouter({});
    const loginRes = await callRouter(router, '/api/auth/login', {
      method: 'POST',
      body: { username: 'pt_somchai', password: 'Pt@2026' },
    });
    const ptToken = ((await loginRes.json()) as { token: string }).token;

    const ownerVec = makeHybridEmbedding(6.15);
    const rawFrames = [
      ...Array.from({ length: 4 }, () => ({ pose: 'front', vector: ownerVec, qualityScore: 0.97 })),
      ...Array.from({ length: 2 }, () => ({ pose: 'left', vector: ownerVec, qualityScore: 0.93 })),
      ...Array.from({ length: 2 }, () => ({ pose: 'right', vector: ownerVec, qualityScore: 0.94 })),
      ...Array.from({ length: 2 }, () => ({ pose: 'nod', vector: ownerVec, qualityScore: 0.95 })),
    ];
    const enrollRes = await callRouter(router, '/api/biometric/enroll', {
      method: 'POST',
      token: ptToken,
      body: {
        hn: 'HN-BIOSPOOF-01',
        fullName: 'คุณสมชาย ทดสอบชีววิทยา',
        age: 61,
        diagnosis: 'Elderly recovery',
        frontalCentroid: ownerVec,
        overallCentroid: ownerVec,
        rawFrames,
      },
    });
    expect(enrollRes.status).toBe(201);

    // Even with a 100% matching owner face vector, missing blink / phone screen spoof risk is blocked with 403
    const phoneSpoofRes = await callRouter(router, '/api/biometric/verify', {
      method: 'POST',
      body: {
        probeVector: ownerVec,
        livenessEvidence: {
          biologicalVerified: false,
          blinkCount: 0,
          spoofRisk: 0.78,
          nonRigidScore: 0.001,
        },
      },
    });
    expect(phoneSpoofRes.status).toBe(403);
    const phoneSpoofJson = (await phoneSpoofRes.json()) as { matched: boolean; error: string };
    expect(phoneSpoofJson.matched).toBe(false);
    expect(phoneSpoofJson.error).toBe('BIOMETRIC_SPOOF_DETECTED');

    // Genuine biological blink + clean risk passes normally
    const liveRes = await callRouter(router, '/api/biometric/verify', {
      method: 'POST',
      body: {
        probeVector: ownerVec,
        livenessEvidence: {
          biologicalVerified: true,
          blinkCount: 1,
          spoofRisk: 0.08,
          nonRigidScore: 0.14,
          rppgScore: 0.62,
        },
      },
    });
    expect(liveRes.status).toBe(200);
    const liveJson = (await liveRes.json()) as { matched: boolean };
    expect(liveJson.matched).toBe(true);

    // Long-range verified scan (faceHeightRatio = 0.09) with strong genuine core passes
    const slightDiff = makeHybridEmbedding(12.5);
    const longRangeProbe = l2Normalize(
      ownerVec.map((v, i) => v * 0.90 + slightDiff[i] * 0.10),
    );
    const lrRes = await callRouter(router, '/api/biometric/verify', {
      method: 'POST',
      body: {
        probeVector: longRangeProbe,
        livenessEvidence: {
          biologicalVerified: true,
          blinkCount: 0,
          spoofRisk: 0,
          nonRigidScore: 0.08,
          faceHeightRatio: 0.09,
        },
      },
    });
    expect(lrRes.status).toBe(200);
    const lrJson = (await lrRes.json()) as { matched: boolean; patient?: { hn: string } };
    expect(lrJson.matched).toBe(true);
    expect(lrJson.patient?.hn).toBe('HN-BIOSPOOF-01');

    // Attempting direct /api/biometric/enroll with near-identical face is blocked at 409; seed pre-existing twin row via skipFaceScan + /api/biometrics
    const closeLookAlikeVec = l2Normalize(
      ownerVec.map((v, i) => v * 0.96 + makeHybridEmbedding(44.2)[i] * 0.04),
    );
    const blockedTwinRes = await callRouter(router, '/api/biometric/enroll', {
      method: 'POST',
      token: ptToken,
      body: {
        hn: 'HN-BIOSPOOF-02',
        fullName: 'คุณแฝด คนละบัญชี',
        age: 62,
        phone: '0890000002',
        diagnosis: 'Knee Rehab',
        frontalCentroid: closeLookAlikeVec,
        overallCentroid: closeLookAlikeVec,
        rawFrames: [
          ...Array.from({ length: 4 }, () => ({ pose: 'front', vector: closeLookAlikeVec, qualityScore: 0.96 })),
          ...Array.from({ length: 2 }, () => ({ pose: 'left', vector: closeLookAlikeVec, qualityScore: 0.95 })),
          ...Array.from({ length: 2 }, () => ({ pose: 'right', vector: closeLookAlikeVec, qualityScore: 0.95 })),
          ...Array.from({ length: 2 }, () => ({ pose: 'nod', vector: closeLookAlikeVec, qualityScore: 0.95 })),
        ],
      },
    });
    expect(blockedTwinRes.status).toBe(409);

    const twinEnrollRes = await callRouter(router, '/api/biometric/enroll', {
      method: 'POST',
      token: ptToken,
      body: {
        hn: 'HN-BIOSPOOF-02',
        fullName: 'คุณแฝด คนละบัญชี',
        age: 62,
        phone: '0890000002',
        diagnosis: 'Knee Rehab',
        skipFaceScan: true,
      },
    });
    expect(twinEnrollRes.status).toBe(201);
    const twinPatient = (await twinEnrollRes.json()) as { patient: { id: string; hn: string } };
    const attachTwinRes = await callRouter(router, '/api/biometrics', {
      method: 'POST',
      token: ptToken,
      body: {
        patientId: twinPatient.patient.id,
        hn: twinPatient.patient.hn,
        fullName: 'คุณแฝด คนละบัญชี',
        masterEmbedding: closeLookAlikeVec,
        angleEmbeddings: {
          center: closeLookAlikeVec,
          left: closeLookAlikeVec,
          right: closeLookAlikeVec,
          up: closeLookAlikeVec,
          down: closeLookAlikeVec,
        },
        framesCaptured: 120,
      },
    });
    expect(attachTwinRes.status).toBe(201);

    // Ambiguous close candidates must reject instead of guessing between patient 1 & patient 2
    const ambiguousProbe = l2Normalize(
      ownerVec.map((v, i) => v * 0.985 + makeHybridEmbedding(44.2)[i] * 0.015),
    );
    const ambRes = await callRouter(router, '/api/biometric/verify', {
      method: 'POST',
      body: {
        probeVector: ambiguousProbe,
        livenessEvidence: {
          biologicalVerified: true,
          blinkCount: 1,
          spoofRisk: 0.05,
          nonRigidScore: 0.14,
        },
      },
    });
    expect(ambRes.status).toBe(401);
    const ambJson = (await ambRes.json()) as { matched: boolean; error?: string };
    expect(ambJson.matched).toBe(false);

    // Excluding twinPatient.patient.id ("ไม่ใช่ฉัน (สแกนใหม่)") restores clean unambiguous match to owner
    const excludedRes = await callRouter(router, '/api/biometric/verify', {
      method: 'POST',
      body: {
        probeVector: ambiguousProbe,
        excludedPatientIds: [twinPatient.patient.id],
        livenessEvidence: {
          biologicalVerified: true,
          blinkCount: 1,
          spoofRisk: 0.05,
          nonRigidScore: 0.14,
          excludedPatientIds: [twinPatient.patient.id],
        },
      },
    });
    expect(excludedRes.status).toBe(200);
    const excludedJson = (await excludedRes.json()) as { matched: boolean; patient?: { hn: string } };
    expect(excludedJson.matched).toBe(true);
    expect(excludedJson.patient?.hn).toBe('HN-BIOSPOOF-01');
  });

  it('matches Legacy V1 enrolled patients via legacyV1ProbeVector bridge while rejecting strangers at 401', async () => {
    const router = createCloudDelegatedRouter({});
    const ptLogin = await callRouter(router, '/api/auth/login', {
      method: 'POST',
      body: { username: 'pt_somchai', password: 'Pt@2026' },
    });
    const { token: ptToken } = (await ptLogin.json()) as { token: string };

    const makeLegacyV1Synthetic = (seed: number): number[] => {
      const raw = new Array<number>(FACE_EMBEDDING_DIM);
      for (let i = 0; i < FACE_EMBEDDING_DIM; i += 1) {
        const dctRipple = i < 128 ? Math.sin((i + 1) * (seed * 0.41)) * 0.25 : 0;
        const patchRipple = i >= 128 && i < 256 ? Math.cos((i - 127) * (seed * 0.59)) * 0.22 : 0;
        const ratioRipple = i >= 256 ? Math.sin((i - 255) * (seed * 0.67)) * 0.01 : 0;
        raw[i] =
          i >= 256
            ? CANONICAL_HUMAN_FACE_BASELINE_512[i] * 0.65 + ratioRipple
            : CANONICAL_HUMAN_FACE_BASELINE_512[i] * 0.5 + dctRipple + patchRipple;
      }
      return l2Normalize(raw);
    };

    const v1Owner = makeLegacyV1Synthetic(3.14);
    const v1Stranger = makeLegacyV1Synthetic(9.72);
    const unrelatedV2Probe = l2Normalize(
      makeHybridEmbedding(77.7).map((v, i) => (i >= 256 ? v * 0.14 : v)),
    );

    const enrollV1Res = await callRouter(router, '/api/biometric/enroll', {
      method: 'POST',
      token: ptToken,
      body: {
        hn: 'HN-LEGACY-V1',
        fullName: 'Phattadon LegacyV1',
        age: 29,
        phone: '0897776655',
        diagnosis: 'Knee Rehab',
        frontalCentroid: v1Owner,
        overallCentroid: v1Owner,
        rawFrames: [
          ...Array.from({ length: 4 }, () => ({ pose: 'front', vector: v1Owner, qualityScore: 0.96 })),
          ...Array.from({ length: 2 }, () => ({ pose: 'left', vector: v1Owner, qualityScore: 0.95 })),
          ...Array.from({ length: 2 }, () => ({ pose: 'right', vector: v1Owner, qualityScore: 0.95 })),
          ...Array.from({ length: 2 }, () => ({ pose: 'nod', vector: v1Owner, qualityScore: 0.95 })),
        ],
      },
    });
    expect(enrollV1Res.status).toBe(201);

    const genuineBridgeRes = await callRouter(router, '/api/biometric/verify', {
      method: 'POST',
      body: {
        probeVector: unrelatedV2Probe,
        legacyV1ProbeVector: v1Owner,
        livenessEvidence: {
          biologicalVerified: true,
          blinkCount: 1,
          spoofRisk: 0.05,
          nonRigidScore: 0.14,
          legacyV1ProbeVector: v1Owner,
        },
      },
    });
    expect(genuineBridgeRes.status).toBe(200);
    const genuineJson = (await genuineBridgeRes.json()) as {
      matched: boolean;
      patient?: { hn: string };
    };
    expect(genuineJson.matched).toBe(true);
    expect(genuineJson.patient?.hn).toBe('HN-LEGACY-V1');

    const strangerBridgeRes = await callRouter(router, '/api/biometric/verify', {
      method: 'POST',
      body: {
        probeVector: unrelatedV2Probe,
        legacyV1ProbeVector: v1Stranger,
        livenessEvidence: {
          biologicalVerified: true,
          blinkCount: 1,
          spoofRisk: 0.05,
          nonRigidScore: 0.14,
          legacyV1ProbeVector: v1Stranger,
        },
      },
    });
    expect(strangerBridgeRes.status).toBe(401);
    const strangerJson = (await strangerBridgeRes.json()) as { matched: boolean };
    expect(strangerJson.matched).toBe(false);
  });

  it('enforces engine-isolated ArcFace ResNet-50 1:N verification with zero hybrid cross-matching on POST /api/biometric/verify', async () => {
    const router = createCloudDelegatedRouter({});
    const ptLogin = await callRouter(router, '/api/auth/login', {
      method: 'POST',
      body: { username: 'pt_somchai', password: 'Pt@2026' },
    });
    const { token: ptToken } = (await ptLogin.json()) as { token: string };

    const mkArcVec = (seed: number): number[] => {
      const vec = new Array<number>(FACE_EMBEDDING_DIM);
      let s = seed >>> 0;
      for (let i = 0; i < FACE_EMBEDDING_DIM; i += 1) {
        s = (s * 1664525 + 1013904223 + i * 71) >>> 0;
        vec[i] = ((s % 2000) / 1000 - 1) * (i >= 256 ? 1.4 : 1.0);
      }
      return l2Normalize(vec);
    };

    const arcOwner = mkArcVec(9001);
    const arcOther = mkArcVec(9002);

    const enrollArcRes = await callRouter(router, '/api/biometric/enroll', {
      method: 'POST',
      token: ptToken,
      body: {
        hn: 'HN-ARC-API-01',
        fullName: 'คุณวิชัย อาร์คเฟซ',
        age: 34,
        phone: '0891230001',
        diagnosis: 'Shoulder Rehab',
        biometricEngine: 'arcface-onnx',
        masterEmbedding: arcOwner,
        angleEmbeddings: {
          center: arcOwner,
          left: arcOwner,
          right: arcOwner,
          up: arcOwner,
          down: arcOwner,
        },
        framesCaptured: 120,
        qualityScore: 0.96,
      },
    });
    expect(enrollArcRes.status).toBe(201);

    const arcVerifyOk = await callRouter(router, '/api/biometric/verify', {
      method: 'POST',
      body: {
        probeVector: l2Normalize(arcOwner.map((v, i) => v * 0.72 + mkArcVec(42)[i] * 0.36)),
        engine: 'arcface-onnx',
        livenessEvidence: {
          biologicalVerified: true,
          blinkCount: 1,
          spoofRisk: 0.04,
          nonRigidScore: 0.14,
          engine: 'arcface-onnx',
        },
      },
    });
    expect(arcVerifyOk.status).toBe(200);
    const okJson = (await arcVerifyOk.json()) as { matched: boolean; patient?: { hn: string } };
    expect(okJson.matched).toBe(true);
    expect(okJson.patient?.hn).toBe('HN-ARC-API-01');

    // Different person in ArcFace space rejected cleanly at 401
    const arcVerifyDiff = await callRouter(router, '/api/biometric/verify', {
      method: 'POST',
      body: {
        probeVector: arcOther,
        engine: 'arcface-onnx',
        livenessEvidence: {
          biologicalVerified: true,
          blinkCount: 1,
          spoofRisk: 0.04,
          nonRigidScore: 0.14,
          engine: 'arcface-onnx',
        },
      },
    });
    expect(arcVerifyDiff.status).toBe(401);

    // Hybrid probe MUST NEVER cross-match an ArcFace account
    const hybridCrossReject = await callRouter(router, '/api/biometric/verify', {
      method: 'POST',
      body: {
        probeVector: arcOwner,
        engine: 'hybrid-512d',
        livenessEvidence: {
          biologicalVerified: true,
          blinkCount: 1,
          spoofRisk: 0.04,
          nonRigidScore: 0.14,
          engine: 'hybrid-512d',
        },
      },
    });
    expect(hybridCrossReject.status).toBe(401);
  });

  it('enrolls and verifies @vladmandic/human faceres 1024-D KNN exemplar embeddings on /api/biometric/enroll, /api/biometrics/index, and /api/biometric/verify', async () => {
    const router = createCloudDelegatedRouter({});
    const ptLogin = await callRouter(router, '/api/auth/login', {
      method: 'POST',
      body: { username: 'pt_somchai', password: 'Pt@2026' },
    });
    const { token: ptToken } = (await ptLogin.json()) as { token: string };

    const mk1024Vec = (seed: number): number[] => {
      const vec = new Array<number>(1024);
      for (let i = 0; i < 1024; i += 1) {
        vec[i] = Math.sin((i + 1) * (seed * 0.91 + 0.37)) + 0.5 * Math.cos((i + 5) * seed);
      }
      return l2Normalize(vec);
    };

    const ownerMaster = mk1024Vec(12);
    const ownerExemplarLeft = l2Normalize(
      ownerMaster.map((v, i) => v * 0.8 + mk1024Vec(24)[i] * 0.25),
    );
    const otherUser = mk1024Vec(77);

    const enrollRes = await callRouter(router, '/api/biometric/enroll', {
      method: 'POST',
      token: ptToken,
      body: {
        hn: 'HN-HUMAN-1024-01',
        fullName: 'คุณพิมพ์พร ฮิวแมน',
        age: 29,
        phone: '0898881024',
        diagnosis: 'Upper Limb Rehab',
        biometricEngine: 'human-faceres-1024d',
        masterEmbedding: ownerMaster,
        angleEmbeddings: {
          center: ownerMaster,
          left: ownerExemplarLeft,
          right: ownerMaster,
          up: ownerMaster,
          down: ownerMaster,
        },
        exemplarEmbeddings: [ownerMaster, ownerExemplarLeft],
        framesCaptured: 120,
        qualityScore: 0.98,
      },
    });
    expect(enrollRes.status).toBe(201);

    // Biometric index should expose 1024-D vectors & exemplarEmbeddings
    const idxRes = await callRouter(router, '/api/biometrics/index', {});
    expect(idxRes.status).toBe(200);
    const idxJson = (await idxRes.json()) as {
      index: { hn: string; biometricEngine?: string; masterEmbedding: number[]; exemplarEmbeddings?: number[][] }[];
    };
    const found = idxJson.index.find((item) => item.hn === 'HN-HUMAN-1024-01');
    expect(found).toBeDefined();
    expect(found?.biometricEngine).toBe('human-faceres-1024d');
    expect(found?.masterEmbedding).toHaveLength(1024);
    expect(found?.exemplarEmbeddings?.length).toBeGreaterThanOrEqual(2);

    // Verify genuine 1024-D probe against left exemplar with noise -> matched!
    const liveProbe = l2Normalize(
      ownerExemplarLeft.map((v, i) => v * 0.78 + mk1024Vec(99)[i] * 0.22),
    );
    const verifyOk = await callRouter(router, '/api/biometric/verify', {
      method: 'POST',
      body: {
        probeVector: liveProbe,
        engine: 'human-faceres-1024d',
        livenessEvidence: {
          biologicalVerified: true,
          blinkCount: 1,
          spoofRisk: 0.03,
          nonRigidScore: 0.16,
          engine: 'human-faceres-1024d',
        },
      },
    });
    expect(verifyOk.status).toBe(200);
    const okJson = (await verifyOk.json()) as { matched: boolean; patient?: { hn: string } };
    expect(okJson.matched).toBe(true);
    expect(okJson.patient?.hn).toBe('HN-HUMAN-1024-01');

    // Stranger 1024-D probe must be rejected at 401
    const strangerRes = await callRouter(router, '/api/biometric/verify', {
      method: 'POST',
      body: {
        probeVector: otherUser,
        engine: 'human-faceres-1024d',
        livenessEvidence: {
          biologicalVerified: true,
          blinkCount: 1,
          spoofRisk: 0.03,
          nonRigidScore: 0.16,
          engine: 'human-faceres-1024d',
        },
      },
    });
    expect(strangerRes.status).toBe(401);
  });

  it('returns exact 15 unified master Elderly & MOPH exercises and purges legacy rows via POST /api/exercises/sync-elderly-library', async () => {
    const router = createCloudDelegatedRouter({});
    const ptLogin = await callRouter(router, '/api/auth/login', {
      method: 'POST',
      body: { username: 'pt_somchai', password: 'Pt@2026' },
    });
    const { token: ptToken } = (await ptLogin.json()) as { token: string };

    // Inject deprecated leg/ortho exercise into router and confirm GET strips it
    const badCreate = await callRouter(router, '/api/exercises', {
      method: 'POST',
      token: ptToken,
      body: {
        id: 'ex-26',
        code: 'SIT_TO_STAND',
        category: 'lower_limb',
        name: { th: 'ลุกนั่งเก้าอี้', en: 'Sit to Stand', cn: '坐站' },
        instruction: { th: '-', en: '-', cn: '-' },
        detection: {
          mode: 'angle_rep_hold',
          jointGroup: 'knee',
          side: 'both',
          targetMinDeg: 85,
          targetMaxDeg: 170,
          startRestMaxDeg: 100,
          holdSec: 2,
          defaultSets: 2,
          defaultReps: 10,
        },
      },
    });
    expect(badCreate.status).toBe(201);

    const listBeforeSync = await callRouter(router, '/api/exercises');
    expect(listBeforeSync.status).toBe(200);
    const listBeforeJson = (await listBeforeSync.json()) as { exercises: Array<{ id: string; code: string; category: string }> };
    expect(listBeforeJson.exercises).toHaveLength(15);
    expect(listBeforeJson.exercises.some((e) => e.category === 'lower_limb' || e.category === 'balance')).toBe(false);
    expect(listBeforeJson.exercises.some((e) => e.id === 'ex-26' || e.code === 'SIT_TO_STAND')).toBe(false);

    const syncRes = await callRouter(router, '/api/exercises/sync-elderly-library', {
      method: 'POST',
      token: ptToken,
    });
    expect(syncRes.status).toBe(200);
    const syncJson = (await syncRes.json()) as {
      ok: boolean;
      purgedCount: number;
      syncedCount: number;
      exercises: Array<{ id: string; code: string; category: string }>;
    };
    expect(syncJson.ok).toBe(true);
    expect(syncJson.purgedCount).toBeGreaterThanOrEqual(1);
    expect(syncJson.syncedCount).toBe(15);
    expect(syncJson.exercises).toHaveLength(15);
  });

  it('never resurrects deleted seeded PT accounts (pt_somchai / pt_waranya) during hydrateStateFromSupabase across fresh Worker isolates', async () => {
    const seededNow = new Date().toISOString();
    const freshIsolateState = {
      users: [
        {
          id: '00000000-0000-4000-8000-000000000001',
          username: 'admin',
          passwordHash: 'plain:Admin@2026',
          role: 'super_admin',
          fullName: 'Super Admin',
          phone: '02-000-0001',
          active: true,
          forceLoggedOutAt: null,
          createdAt: seededNow,
        },
        {
          id: '00000000-0000-4000-8000-000000000002',
          username: 'pt_somchai',
          passwordHash: 'plain:Pt@2026',
          role: 'pt',
          fullName: 'กภ.สมชาย ใจดี (PT)',
          phone: '081-111-2233',
          active: true,
          forceLoggedOutAt: null,
          createdAt: seededNow,
        },
        {
          id: '00000000-0000-4000-8000-000000000003',
          username: 'pt_waranya',
          passwordHash: 'plain:Pt@2026',
          role: 'pt',
          fullName: 'กภ.วรัญญา สุขสันต์ (PT)',
          phone: '089-222-3344',
          active: true,
          forceLoggedOutAt: null,
          createdAt: seededNow,
        },
      ],
      deleted_user_ids: [],
      deleted_patient_ids: [],
      patients: [],
      face_templates: [],
      medical_notes: [],
      patient_courses: [],
      rehab_sessions: [],
      rehab_session_history: [],
      treatment_reports: [],
      exercises: [],
      modpacks: [],
      staff_calls: [],
      audit_logs: [],
      banned_targets: [],
      active_sessions: [],
      system_settings: {
        aiFaceScanEnabled: true,
        aiFaceThreshold: 0.925,
        aiPoseDetectionEnabled: false,
        kioskAutoResetSec: 6,
      },
      kiosks: [],
    } as unknown as CloudRouterState;

    const makeMockSupabaseWithUsers = (rows: Record<string, unknown>[]) =>
      ({
        from: (table: string) => ({
          select: () => ({
            eq: () => ({
              order: async () => ({ data: [], error: null }),
              maybeSingle: async () => ({ data: null, error: null }),
              then: (cb: (v: { data: unknown[]; error: null }) => void) =>
                Promise.resolve({ data: [], error: null }).then(cb),
            }),
            order: () => ({
              limit: async () => ({ data: [], error: null }),
              then: (cb: (v: { data: unknown[]; error: null }) => void) =>
                Promise.resolve({ data: [], error: null }).then(cb),
            }),
            then: (cb: (v: { data: Record<string, unknown>[]; error: null }) => void) =>
              Promise.resolve({ data: table === 'staff_users' ? rows : [], error: null }).then(cb),
          }),
        }),
      }) as unknown as SupabaseClient;

    // 1. Supabase has ONLY admin + 1 patient (pt_somchai & pt_waranya were deleted permanently)
    await hydrateStateFromSupabase(
      makeMockSupabaseWithUsers([
        {
          id: '00000000-0000-4000-8000-000000000001',
          username: 'admin',
          password_hash: 'plain:Admin@2026',
          role: 'super_admin',
          full_name: 'Super Admin',
          phone: '02-000-0001',
          active: true,
          created_at: seededNow,
        },
        {
          id: 'pat-u-1',
          username: 'hn29466',
          password_hash: 'hash',
          role: 'patient',
          full_name: 'lym',
          active: true,
          created_at: seededNow,
        },
      ]),
      freshIsolateState,
    );

    expect(freshIsolateState.users.map((u) => u.username)).toEqual(['admin', 'hn29466']);

    // 2. If staff_users is completely empty (brand-new DB), emergency admin bootstraps without pt_somchai/pt_waranya
    const emptyDbState = {
      ...freshIsolateState,
      users: [
        {
          id: '00000000-0000-4000-8000-000000000001',
          username: 'admin',
          passwordHash: 'plain:Admin@2026',
          role: 'super_admin',
          fullName: 'Super Admin',
          phone: '02-000-0001',
          active: true,
          forceLoggedOutAt: null,
          createdAt: seededNow,
        },
        {
          id: '00000000-0000-4000-8000-000000000002',
          username: 'pt_somchai',
          passwordHash: 'plain:Pt@2026',
          role: 'pt',
          fullName: 'กภ.สมชาย ใจดี (PT)',
          phone: '081-111-2233',
          active: true,
          forceLoggedOutAt: null,
          createdAt: seededNow,
        },
      ],
    } as unknown as CloudRouterState;

    await hydrateStateFromSupabase(makeMockSupabaseWithUsers([]), emptyDbState);
    expect(emptyDbState.users.map((u) => u.username)).toEqual(['admin']);
  });

  it('locks licenseNo against PT self-modification while allowing Admin updates via PUT/PATCH /api/users/:id', async () => {
    expect(isAdminRole('super_admin')).toBe(true);
    expect(isAdminRole('ADMIN')).toBe(true);
    expect(isAdminRole('SUPER_ADMIN')).toBe(true);
    expect(isAdminRole('ผู้ดูแลระบบ')).toBe(true);
    expect(isAdminRole('pt')).toBe(false);
    expect(isAdminRole('patient')).toBe(false);

    const router = createCloudDelegatedRouter({});
    const ptLogin = await callRouter(router, '/api/auth/login', {
      method: 'POST',
      body: { username: 'pt_somchai', password: 'Pt@2026' },
    });
    expect(ptLogin.status).toBe(200);
    const { token: ptToken, user: ptUser } = (await ptLogin.json()) as {
      token: string;
      user: { id: string; licenseNo?: string };
    };
    expect(ptUser.licenseNo).toBe('PT-44012');

    // PT updates specialty & phone while attempting to spoof licenseNo -> specialty/phone save, licenseNo MUST remain PT-44012
    const ptUpdateRes = await callRouter(router, `/api/users/${ptUser.id}`, {
      method: 'PUT',
      token: ptToken,
      body: {
        phone: '0899998888',
        specialty: 'Neurological Elderly Rehabilitation',
        licenseNo: 'PT-SPOOF-999',
      },
    });
    expect(ptUpdateRes.status).toBe(200);
    const ptUpdatedJson = (await ptUpdateRes.json()) as {
      user: { phone: string; specialty?: string; licenseNo?: string };
    };
    expect(ptUpdatedJson.user.phone).toBe('0899998888');
    expect(ptUpdatedJson.user.specialty).toBe('Neurological Elderly Rehabilitation');
    expect(ptUpdatedJson.user.licenseNo).toBe('PT-44012');

    // PATCH by PT also refuses to mutate licenseNo or license_number / license_no
    const ptPatchRes = await callRouter(router, `/api/users/${ptUser.id}`, {
      method: 'PATCH',
      token: ptToken,
      body: { licenseNo: 'PT-PATCH-HACK', license_number: 'PT-SNAKE-HACK', license_no: 'PT-SNAKE-HACK2' },
    });
    expect(ptPatchRes.status).toBe(200);
    expect(
      ((await ptPatchRes.json()) as { user: { licenseNo?: string } }).user.licenseNo,
    ).toBe('PT-44012');

    // Super Admin updates PT licenseNo (and snake_case license_number) -> allowed cleanly
    const adminLogin = await callRouter(router, '/api/auth/login', {
      method: 'POST',
      body: { username: 'admin', password: 'Admin@2026' },
    });
    const { token: adminToken } = (await adminLogin.json()) as { token: string };
    const adminUpdateRes = await callRouter(router, `/api/users/${ptUser.id}`, {
      method: 'PUT',
      token: adminToken,
      body: { license_number: 'PT-88776' },
    });
    expect(adminUpdateRes.status).toBe(200);
    expect(
      ((await adminUpdateRes.json()) as { user: { licenseNo?: string } }).user.licenseNo,
    ).toBe('PT-88776');
  });

  it('serves /api/health and /api/exercises in fast-path and bounds hydrateStaffUsersOnly timeout', async () => {
    const router = createCloudDelegatedRouter({});
    const t0 = Date.now();
    const healthRes = await callRouter(router, '/api/health');
    const healthJson = (await healthRes.json()) as { ok: boolean; status?: string; timestamp?: string };
    expect(healthRes.status).toBe(200);
    expect(healthJson.ok).toBe(true);
    expect(healthJson.status).toBe('healthy');
    expect(typeof healthJson.timestamp).toBe('string');

    const exRes = await callRouter(router, '/api/exercises');
    const exJson = (await exRes.json()) as { exercises: unknown[] };
    expect(exRes.status).toBe(200);
    expect(exJson.exercises).toHaveLength(15);
    expect(Date.now() - t0).toBeLessThan(200);

    // hydrateStaffUsersOnly queries ONLY staff_users and resolves false on timeout without throwing
    let queriedTables: string[] = [];
    const stalledSupabase = {
      from: (table: string) => {
        queriedTables.push(table);
        return {
          select: () => ({
            limit: () => new Promise(() => {}),
          }),
        };
      },
    } as unknown as SupabaseClient;
    const dummyState = { users: [], deleted_user_ids: [] } as unknown as CloudRouterState;
    const ok = await hydrateStaffUsersOnly(stalledSupabase, dummyState, 30);
    expect(ok).toBe(false);
    expect(queriedTables).toEqual(['staff_users']);

    // Staged hydration preserves Stage 1 patients even if Stage 2/3 biometric or log queries fail
    const queryOrder: string[] = [];
    const stagedState = {
      users: [],
      deleted_user_ids: [],
      deleted_patient_ids: [],
      deleted_ban_ids: [],
      deleted_staff_call_ids: [],
      delegation_overrides: {},
      patients: [],
      face_templates: [],
      medical_notes: [],
      patient_courses: [],
      rehab_sessions: [],
      rehab_session_history: [],
      treatment_reports: [],
      exercises: [],
      modpacks: [],
      staff_calls: [],
      audit_logs: [],
      banned_targets: [],
      active_sessions: [],
      system_settings: {
        aiFaceScanEnabled: true,
        aiFaceThreshold: 0.925,
        aiPoseDetectionEnabled: false,
        kioskAutoResetSec: 6,
      },
      kiosks: [],
    } as unknown as CloudRouterState;
    const stagedSupabase = {
      from: (table: string) => {
        queryOrder.push(table);
        const failIfHeavy =
          table === 'patient_biometrics' || table === 'face_templates' || table === 'audit_logs';
        const q: Record<string, unknown> = {
          then: (resolve: (val: unknown) => void) =>
            resolve(
              failIfHeavy
                ? { data: null, error: { message: 'Upstream 522 simulated' } }
                : table === 'patients'
                  ? {
                      data: [
                        {
                          id: 'pat-stage1-1',
                          hn: 'HN-75127',
                          full_name: 'นายพงศกร จิตตเกตุ',
                          age: 62,
                          phone: '0811112233',
                          diagnosis: 'Right Upper Limb Weakness',
                          registration_status: 'active',
                          face_biometric_status: 'VERIFIED',
                          history: {},
                          created_at: new Date().toISOString(),
                        },
                      ],
                      error: null,
                    }
                  : { data: [], error: null },
            ),
        };
        q.select = () => q;
        q.order = () => q;
        q.limit = () => q;
        q.eq = () => q;
        q.maybeSingle = () => Promise.resolve({ data: null, error: null });
        return q;
      },
    } as unknown as SupabaseClient;

    await hydrateStateFromSupabase(stagedSupabase, stagedState);
    expect(stagedState.patients.length).toBe(1);
    expect(stagedState.patients[0].hn).toBe('HN-75127');
    expect(queryOrder.indexOf('patients')).toBeLessThan(queryOrder.indexOf('patient_biometrics'));
    expect(queryOrder.indexOf('patients')).toBeLessThan(queryOrder.indexOf('face_templates'));
  });

  it('never returns 404 or 500 when deleting users or patients (UUID, non-UUID, missing, or DB FK failures)', async () => {
    const router = createCloudDelegatedRouter({});
    const adminLogin = await callRouter(router, '/api/auth/login', {
      method: 'POST',
      body: { username: 'admin', password: 'Admin@2026' },
    });
    const { token: adminToken } = (await adminLogin.json()) as { token: string };

    // Enroll a patient so we have both valid UUID-like/generated ID and HN-75127
    const enrollRes = await callRouter(router, '/api/biometric/enroll', {
      method: 'POST',
      token: adminToken,
      body: {
        hn: 'HN-75127',
        fullName: 'นายพงศกร จิตตเกตุ',
        age: 61,
        diagnosis: 'Right Upper Limb Weakness',
        skipFaceScan: true,
      },
    });
    expect(enrollRes.status).toBe(201);
    const { patient } = (await enrollRes.json()) as { patient: { id: string; hn: string } };

    // 1. Delete existing non-UUID seeded PT (`user-pt-1`), delete by username via /api/staff/:id, and delete non-existent ID
    for (const url of [
      '/api/users/user-pt-1',
      '/api/staff/pt_waranya',
      '/api/physiotherapists/non-existent-pt',
      '/api/users?username=already_gone_user',
    ]) {
      const delRes = await callRouter(router, url, { method: 'DELETE', token: adminToken });
      expect(delRes.status).toBe(200);
      const delJson = (await delRes.json()) as { ok: boolean; deleted: boolean };
      expect(delJson.ok).toBe(true);
      expect(delJson.deleted).toBe(true);
    }

    // 2. Delete existing patient by id, re-delete by non-UUID HN-75127, delete missing patient, and delete biometrics
    for (const url of [
      `/api/patients/${patient.id}`,
      '/api/patients/HN-75127',
      '/api/patients?hn=ghost-patient-404',
      '/api/biometrics/HN-75127',
    ]) {
      const delRes = await callRouter(router, url, { method: 'DELETE', token: adminToken });
      expect(delRes.status).toBe(200);
      const delJson = (await delRes.json()) as { ok: boolean; deleted: boolean };
      expect(delJson.ok).toBe(true);
      expect(delJson.deleted).toBe(true);
    }

    // 3. Direct Supabase purge helpers validate UUID before querying uuid columns and swallow FK 23503 / 500 errors
    const eqCalls: { table: string; col: string; val: unknown }[] = [];
    const failingSupabase = {
      from: (table: string) => {
        const builder: Record<string, unknown> = {
          delete: () => builder,
          update: () => builder,
          eq: (col: string, val: unknown) => {
            eqCalls.push({ table, col, val });
            return Promise.reject(new Error('23503 foreign key violation / 500 simulated'));
          },
        };
        return builder;
      },
    } as unknown as SupabaseClient;

    await expect(
      purgeUserInSupabaseBestEffort(failingSupabase, {
        rawId: 'user-pt-1',
        matchedUserId: 'user-pt-1',
        username: 'pt_somchai',
      }),
    ).resolves.toBeUndefined();
    // Must NEVER pass non-UUID `user-pt-1` into `.eq('id', ...)` or `.eq('user_id', ...)`
    expect(eqCalls.some((c) => (c.col === 'id' || c.col === 'user_id') && c.val === 'user-pt-1')).toBe(false);
    expect(eqCalls.some((c) => c.col === 'username' && c.val === 'pt_somchai')).toBe(true);

    const uuidPid = '11111111-2222-4333-8444-555555555555';
    await expect(
      purgePatientInSupabaseBestEffort(failingSupabase, {
        rawId: uuidPid,
        patientId: uuidPid,
        hn: 'HN-75127',
      }),
    ).resolves.toBeUndefined();
    expect(eqCalls.some((c) => c.table === 'face_templates' && c.col === 'patient_id' && c.val === uuidPid)).toBe(true);
    expect(eqCalls.some((c) => c.table === 'patients' && c.col === 'id' && c.val === uuidPid)).toBe(true);

    // 4. Client deleteUser / deletePatientCascading / deleteStaff NEVER throw on 404, 500, 522, or network rejection
    const origFetch = globalThis.fetch;
    try {
      for (const status of [404, 500, 522]) {
        globalThis.fetch = (async () =>
          new Response(JSON.stringify({ error: `HTTP_${status}` }), { status })) as typeof fetch;
        const client = new DrTechCaresApiClient({});
        await expect(client.deleteUser('user-pt-1', 'pt_somchai')).resolves.toBeUndefined();
        await expect(client.deleteStaff('pt_waranya')).resolves.toBeUndefined();
        await expect(client.deletePatientCascading(uuidPid, 'HN-75127')).resolves.toBeUndefined();
      }
      globalThis.fetch = (async () => {
        throw new TypeError('Network failure');
      }) as typeof fetch;
      const offlineClient = new DrTechCaresApiClient({});
      await expect(offlineClient.deleteUser('user-pt-1')).resolves.toBeUndefined();
      await expect(offlineClient.deletePatientCascading('HN-75127')).resolves.toBeUndefined();
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('prevents orphan zombie resurrection in hydrateStateFromSupabase and rejects 0.68 strangers / 1-outlier probes without leaking names', async () => {
    const mkUnit1024 = (seed: number): number[] => {
      const vec = Array.from({ length: 1024 }, (_, idx) => Math.sin((idx + 1) * (seed * 0.17 + 0.03)));
      return l2Normalize(vec);
    };
    const liveMaster = mkUnit1024(11);
    const deadVec = mkUnit1024(22);
    const ghostVec = mkUnit1024(33);
    const outlierLeft = mkUnit1024(99);
    const liveCenter = l2Normalize(liveMaster.map((v, i) => 0.96 * v + 0.28 * outlierLeft[i] * (i % 2 === 0 ? 1 : -1)));
    const liveRight = l2Normalize(liveMaster.map((v, i) => 0.95 * v + 0.31 * mkUnit1024(44)[i]));

    // 1. Orphaned / soft-deleted records in patient_biometrics & face_templates MUST NOT resurrect into state.patients or state.face_templates
    const hydrateState = {
      users: [],
      deleted_user_ids: [],
      deleted_patient_ids: [],
      deleted_ban_ids: [],
      deleted_staff_call_ids: [],
      delegation_overrides: {},
      patients: [],
      face_templates: [],
      medical_notes: [],
      patient_courses: [],
      rehab_sessions: [],
      rehab_session_history: [],
      treatment_reports: [],
      exercises: [],
      modpacks: [],
      staff_calls: [],
      audit_logs: [],
      banned_targets: [],
      active_sessions: [],
      system_settings: { aiFaceScanEnabled: true, aiFaceThreshold: 0.925, aiPoseDetectionEnabled: false, kioskAutoResetSec: 6 },
      kiosks: [],
    } as unknown as CloudRouterState;

    const zombieSupabase = {
      from: (table: string) => {
        const q: Record<string, unknown> = {
          then: (resolve: (val: unknown) => void) => {
            if (table === 'patients') {
              resolve({
                data: [
                  {
                    id: 'pat-live-1',
                    hn: 'HN-LIVE-01',
                    full_name: 'คุณวิไล ปัจจุบัน',
                    age: 58,
                    phone: '0810000001',
                    diagnosis: 'Elderly Rehab',
                    registration_status: 'active',
                    face_biometric_status: 'VERIFIED',
                    history: {},
                    created_at: new Date().toISOString(),
                  },
                  {
                    id: 'pat-dead-1',
                    hn: 'HN-DEAD-01',
                    full_name: 'สมชาย ที่ถูกลบแล้ว',
                    age: 64,
                    phone: '0810000002',
                    diagnosis: 'Elderly Rehab',
                    registration_status: 'deleted',
                    deleted_at: new Date().toISOString(),
                    face_biometric_status: 'NONE',
                    history: {},
                    created_at: new Date().toISOString(),
                  },
                ],
                error: null,
              });
              return;
            }
            if (table === 'patient_biometrics') {
              resolve({
                data: [
                  {
                    patient_id: 'pat-live-1',
                    patient_hn: 'HN-LIVE-01',
                    full_name: 'คุณวิไล ปัจจุบัน',
                    biometric_engine: 'human-faceres-1024d',
                    dimension: 1024,
                    master_embedding: liveMaster,
                    angle_embeddings: { center: liveCenter, left: outlierLeft, right: liveRight },
                    exemplar_embeddings: [liveMaster, liveCenter, liveRight],
                  },
                  {
                    patient_id: 'pat-dead-1',
                    patient_hn: 'HN-DEAD-01',
                    full_name: 'สมชาย ที่ถูกลบแล้ว',
                    biometric_engine: 'human-faceres-1024d',
                    dimension: 1024,
                    master_embedding: deadVec,
                    angle_embeddings: { center: deadVec },
                  },
                  {
                    patient_id: 'pat-ghost-999',
                    patient_hn: 'HN-GHOST-999',
                    full_name: 'ผีที่ไม่มีใน patients',
                    biometric_engine: 'human-faceres-1024d',
                    dimension: 1024,
                    master_embedding: ghostVec,
                    angle_embeddings: { center: ghostVec },
                  },
                ],
                error: null,
              });
              return;
            }
            if (table === 'face_templates') {
              resolve({
                data: [
                  {
                    patient_id: 'pat-ghost-999',
                    patient_hn: 'HN-GHOST-999',
                    full_name: 'ผีที่ไม่มีใน patients',
                    embedding_json: {
                      masterEmbedding: ghostVec,
                      angleEmbeddings: { center: ghostVec },
                      biometricEngine: 'human-faceres-1024d',
                    },
                  },
                ],
                error: null,
              });
              return;
            }
            resolve({ data: [], error: null });
          },
        };
        q.select = () => q;
        q.order = () => q;
        q.limit = () => q;
        q.eq = () => q;
        q.maybeSingle = () => Promise.resolve({ data: null, error: null });
        return q;
      },
    } as unknown as SupabaseClient;

    await hydrateStateFromSupabase(zombieSupabase, hydrateState);
    expect(hydrateState.patients.map((p) => p.id)).toEqual(['pat-live-1']);
    expect(Array.from(new Set(hydrateState.face_templates.map((t) => t.patientId)))).toEqual(['pat-live-1']);
    expect(hydrateState.deleted_patient_ids).toContain('pat-dead-1');

    // 2. Open-set /api/biometric/verify rejects 0.68 stranger and 1-outlier probe without leaking candidate names
    const router = createCloudDelegatedRouter({});
    const adminLogin = await callRouter(router, '/api/auth/login', {
      method: 'POST',
      body: { username: 'admin', password: 'Admin@2026' },
    });
    const { token } = (await adminLogin.json()) as { token: string };
    const eRes = await callRouter(router, '/api/biometric/enroll', {
      method: 'POST',
      token,
      body: {
        hn: 'HN-GATE-1024',
        fullName: 'นางสาวมัลลิกา เกตแน่น',
        age: 57,
        phone: '0897771024',
        diagnosis: 'Elderly Rehab',
        biometricEngine: 'human-faceres-1024d',
        masterEmbedding: liveMaster,
        angleEmbeddings: {
          center: liveCenter,
          left: outlierLeft,
          right: liveRight,
          up: liveMaster,
          down: liveCenter,
        },
        exemplarEmbeddings: [liveMaster, liveCenter, liveRight],
        framesCaptured: 120,
        qualityScore: 0.98,
      },
    });
    expect(eRes.status).toBe(201);

    // 2a. Stranger probe at ~0.50 similarity to liveMaster -> 401 + NO topCandidate name leaked!
    const rawO = mkUnit1024(77);
    const dotMO = liveMaster.reduce((acc, v, i) => acc + v * rawO[i], 0);
    const orthoVec = l2Normalize(rawO.map((v, i) => v - dotMO * liveMaster[i]));
    const probe050 = l2Normalize(
      liveMaster.map((v, i) => 0.50 * v + Math.sqrt(1 - 0.50 * 0.50) * orthoVec[i]),
    );
    const rej050 = await callRouter(router, '/api/biometric/verify', {
      method: 'POST',
      body: {
        probeVector: probe050,
        engine: 'human-faceres-1024d',
        livenessEvidence: { biologicalVerified: true, blinkCount: 1, spoofRisk: 0.02, nonRigidScore: 0.16, engine: 'human-faceres-1024d' },
      },
    });
    expect(rej050.status).toBe(401);
    const rej050Json = (await rej050.json()) as {
      matched: boolean;
      confidencePercent: number;
      topCandidate?: unknown;
      patient?: unknown;
    };
    expect(rej050Json.matched).toBe(false);
    expect(rej050Json.confidencePercent).toBeLessThan(60);
    expect(rej050Json.topCandidate).toBeNull();
    expect(rej050Json.patient).toBeUndefined();

    // 2b. Sub-threshold stranger probe at ~0.66 is STRICTLY rejected (401, matched: false)
    const probe066 = l2Normalize(
      liveMaster.map((v, i) => 0.66 * v + Math.sqrt(1 - 0.66 * 0.66) * orthoVec[i]),
    );
    const rej066 = await callRouter(router, '/api/biometric/verify', {
      method: 'POST',
      body: {
        probeVector: probe066,
        engine: 'human-faceres-1024d',
        livenessEvidence: { biologicalVerified: true, blinkCount: 1, spoofRisk: 0.02, nonRigidScore: 0.16, engine: 'human-faceres-1024d' },
      },
    });
    expect(rej066.status).toBe(401);
    const rej066Json = (await rej066.json()) as { matched: boolean; patientId: string | null };
    expect(rej066Json.matched).toBe(false);
    expect(rej066Json.patientId).toBeNull();

    // 2c. Genuine calibrated probe at ~0.92 (>= 0.84 raw, >= 0.80 centered, L2 <= 0.56) passes cleanly!
    const probe092 = l2Normalize(
      liveMaster.map((v, i) => 0.92 * v + Math.sqrt(1 - 0.92 * 0.92) * orthoVec[i]),
    );
    const accept092 = await callRouter(router, '/api/biometric/verify', {
      method: 'POST',
      body: {
        probeVector: probe092,
        engine: 'human-faceres-1024d',
        livenessEvidence: { biologicalVerified: true, blinkCount: 1, spoofRisk: 0.02, nonRigidScore: 0.16, engine: 'human-faceres-1024d' },
      },
    });
    expect(accept092.status).toBe(200);
    const accept092Json = (await accept092.json()) as { matched: boolean; patient?: { hn: string } };
    expect(accept092Json.matched).toBe(true);
    expect(accept092Json.patient?.hn).toBe('HN-GATE-1024');
  });

  it('sanitizes UUID/exemplar payloads and never returns HTTP 500 during enrollment/course saves even when Supabase fails', async () => {
    expect(toSafeUuidOrNull('user-pt-1')).toBe('00000000-0000-4000-8000-000000000002');
    expect(toSafeUuidOrNull('non-uuid-pt')).toBeNull();
    expect(toSafeUuidOrNull('11111111-1111-4111-8111-111111111111')).toBe(
      '11111111-1111-4111-8111-111111111111',
    );

    const mk1024 = (seed: number) =>
      l2Normalize(Array.from({ length: 1024 }, (_, idx) => Math.sin((idx + 1) * seed)));
    const exemplars18 = Array.from({ length: 18 }, (_, i) => mk1024(i + 1));
    expect(normalizeCompactExemplars(exemplars18, 1024, 9)).toHaveLength(9);

    const capturedRestCalls: { url: string; method: string; body: unknown }[] = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
      let parsedBody: unknown = null;
      const rawBodyText =
        typeof init?.body === 'string'
          ? init.body
          : input instanceof Request && method !== 'GET'
            ? await input.clone().text().catch(() => '')
            : '';
      if (rawBodyText) {
        try {
          parsedBody = JSON.parse(rawBodyText);
        } catch {
          parsedBody = rawBodyText;
        }
      }
      capturedRestCalls.push({ url, method, body: parsedBody });
      if (url.includes('/rest/v1/staff_users') && method === 'GET') {
        return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      // Simulate failing Supabase Postgres RPC / REST writes (400 + 22P02/23503)
      return new Response(
        JSON.stringify({
          code: '22P02',
          message: 'simulated postgres error on write',
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    try {
      const fakeJwt =
        'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.signaturevaltestsafe1234567890';
      const resilientRouter = createCloudDelegatedRouter({
        supabaseUrl: 'https://vyjuwjhbdhknjdzyqctz.supabase.co',
        supabaseServiceKey: fakeJwt,
      });

      const adminLogin = await callRouter(resilientRouter, '/api/auth/login', {
        method: 'POST',
        body: { username: 'admin', password: 'Admin@2026' },
      });
      expect(adminLogin.status).toBe(200);
      const { token } = (await adminLogin.json()) as { token: string };

      const master1024 = mk1024(3.14);
      const enrollRes = await callRouter(resilientRouter, '/api/biometric/enroll', {
        method: 'POST',
        token,
        body: {
          hn: 'HN-43143',
          fullName: 'Sdas Test',
          age: 64,
          phone: '0812345678',
          diagnosis: 'Elderly Shoulder Rehab',
          assignedPtId: 'arbitrary-non-uuid-pt',
          nextAppointmentDate: '2026-11-20',
          rehabSchedules: [
            {
              id: 'sched-1',
              patientId: 'pending',
              exerciseId: 'ELDERLY_SH_FLEX_BOTH',
              scheduledDate: '2026-11-20',
              sets: 3,
              reps: 10,
              status: 'ACTIVE',
            },
          ],
          biometricEngine: 'human-faceres-1024d',
          masterEmbedding: master1024,
          angleEmbeddings: {
            center: master1024,
            left: mk1024(4.1),
            right: mk1024(5.2),
            up: mk1024(6.3),
            down: mk1024(7.4),
          },
          exemplarEmbeddings: exemplars18,
          rawFrames: Array.from({ length: 120 }, (_, idx) => ({
            pose: 'front' as const,
            vector: mk1024(idx + 1),
            qualityScore: 0.95,
          })),
          framesCaptured: 120,
          qualityScore: 0.96,
        },
      });
      expect(enrollRes.status).toBe(201);
      const enrollJson = (await enrollRes.json()) as {
        ok: boolean;
        patient: { id: string; hn: string };
      };
      expect(enrollJson.ok).toBe(true);
      expect(enrollJson.patient.hn).toBe('HN-43143');

      // Inspect outbound REST payloads sent to Supabase to prove sanitization & compact storage
      const patientWrite = capturedRestCalls.find(
        (c) => c.url.includes('/rest/v1/patients') && (c.method === 'POST' || c.method === 'PATCH'),
      );
      expect(patientWrite).toBeDefined();
      const patPayload = Array.isArray(patientWrite?.body)
        ? (patientWrite?.body[0] as Record<string, unknown>)
        : (patientWrite?.body as Record<string, unknown>);
      expect(patPayload.assigned_pt_id ?? null).toBeNull();

      const faceTplWrite = capturedRestCalls.find(
        (c) => c.url.includes('/rest/v1/face_templates') && c.method === 'POST',
      );
      if (faceTplWrite && Array.isArray(faceTplWrite.body)) {
        expect(faceTplWrite.body.length).toBeLessThanOrEqual(6);
      }

      // PUT /api/courses/:patientId and POST /api/patients also never return 500
      const courseRes = await callRouter(resilientRouter, `/api/courses/${enrollJson.patient.id}`, {
        method: 'PUT',
        token,
        body: {
          title: 'Elderly Shoulder Plan',
          cognitiveModpackId: 'missing-modpack-id',
          weeklySchedule: [],
        },
      });
      expect(courseRes.status).toBe(200);
      const createPatRes = await callRouter(resilientRouter, '/api/patients', {
        method: 'POST',
        token,
        body: {
          hn: 'HN-POST-500',
          fullName: 'Fallback Create',
          age: 58,
          assignedPtId: 'user-pt-1',
        },
      });
      expect(createPatRes.status).toBe(201);
    } finally {
      globalThis.fetch = origFetch;
    }

    // Frontend DrTechCaresApiClient falls back cleanly on HTTP 500 without throwing "Request failed (500)"
    const prevStorage = globalThis.localStorage;
    const memStore = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => memStore.get(k) ?? null,
        setItem: (k: string, v: string) => {
          memStore.set(k, String(v));
        },
        removeItem: (k: string) => {
          memStore.delete(k);
        },
      },
    });
    const prevFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ message: 'Upstream 500' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    try {
      const api = new DrTechCaresApiClient({ apiBaseUrl: 'https://drtechcares.workers.dev' });
      const enrolledFallback = await api.enrollPatient10Shot({
        hn: 'HN-OFFLINE-500',
        fullName: 'Offline Fallback Patient',
        age: 61,
        diagnosis: 'Elderly Rehab',
        assignedPtId: 'user-pt-1',
        masterEmbedding: mk1024(9.1),
      });
      expect(enrolledFallback.hn).toBe('HN-OFFLINE-500');
      expect(memStore.get('drtech_patients')).toContain('HN-OFFLINE-500');

      const courseFallback = await api.upsertPatientCourse({
        patientId: enrolledFallback.id,
        title: 'Offline Course',
        cognitiveModpackId: 'elderly_adl_basic',
        weeklySchedule: [],
      });
      expect(courseFallback.patientId).toBe(enrolledFallback.id);
      expect(memStore.get('drtech_patient_courses')).toContain(enrolledFallback.id);
    } finally {
      globalThis.fetch = prevFetch;
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: prevStorage });
    }
  });

  it('enrolls patient dddd (HN-37751) during Supabase HTTP 544 outage, trips 20s circuit breaker, strips oversized Base64, recovers immediately on /api/health, and logs dddd in on Kiosk scan', async () => {
    const oversizedBase64 = `data:image/jpeg;base64,${'A'.repeat(12000)}`;
    const sanitized = stripOversizedBase64ForDb({
      face_image_url: oversizedBase64,
      avatar_url: oversizedBase64,
      history: {
        faceImageUrl: oversizedBase64,
        faceImageUrls: [oversizedBase64, 'https://cdn.example.com/ok.jpg'],
        angleImageUrls: { center: oversizedBase64, left: 'https://cdn.example.com/left.jpg' },
      },
    });
    expect(sanitized.face_image_url).toBeNull();
    expect(sanitized.avatar_url).toBeNull();
    expect(sanitized.history.faceImageUrl).toBeNull();
    expect(sanitized.history.faceImageUrls).toEqual(['https://cdn.example.com/ok.jpg']);
    expect(sanitized.history.angleImageUrls.center).toBeNull();
    expect(sanitized.history.angleImageUrls.left).toBe('https://cdn.example.com/left.jpg');

    const mk1024 = (seed: number) =>
      l2Normalize(Array.from({ length: 1024 }, (_, idx) => Math.sin((idx + 1) * seed)));
    let outboundSupabaseCalls = 0;
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      outboundSupabaseCalls += 1;
      return new Response(
        JSON.stringify({
          code: '544',
          message: 'DbConnectionTimeout: Connection terminated due to connection timeout',
        }),
        { status: 544, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    try {
      const fakeJwt =
        'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.signaturevaltestsafe1234567890';
      const outageRouter = createCloudDelegatedRouter({
        supabaseUrl: 'https://vyjuwjhbdhknjdzyqctz.supabase.co',
        supabaseServiceKey: fakeJwt,
      });

      const loginRes = await callRouter(outageRouter, '/api/auth/login', {
        method: 'POST',
        body: { username: 'admin', password: 'Admin@2026' },
      });
      expect(loginRes.status).toBe(200);
      const { token } = (await loginRes.json()) as { token: string };

      // Realistic 5-angle captures of the SAME person (turning left/right/up/down shifts embedding ~10% vs center)
      const masterVec = mk1024(1.37);
      const mkSamePersonAngle = (seed: number) => {
        const rawA = mk1024(seed);
        const dot = masterVec.reduce((acc, v, idx) => acc + v * rawA[idx], 0);
        const ortho = l2Normalize(rawA.map((v, idx) => v - dot * masterVec[idx]));
        return l2Normalize(masterVec.map((v, idx) => 0.9 * v + Math.sqrt(1 - 0.9 * 0.9) * ortho[idx]));
      };
      const enrollRes = await callRouter(outageRouter, '/api/biometric/enroll', {
        method: 'POST',
        token,
        body: {
          hn: 'HN-37751',
          fullName: 'dddd',
          age: 60,
          phone: '0813775100',
          diagnosis: 'Elderly Rehab',
          biometricEngine: 'human-faceres-1024d',
          faceImageUrl: oversizedBase64,
          angleImageUrls: {
            center: oversizedBase64,
            left: oversizedBase64,
            right: oversizedBase64,
            up: oversizedBase64,
            down: oversizedBase64,
          },
          masterEmbedding: masterVec,
          angleEmbeddings: {
            center: masterVec,
            left: mkSamePersonAngle(2.11),
            right: mkSamePersonAngle(3.23),
            up: mkSamePersonAngle(4.37),
            down: mkSamePersonAngle(5.41),
          },
          exemplarEmbeddings: [masterVec],
          framesCaptured: 120,
          qualityScore: 0.97,
        },
      });
      expect(enrollRes.status).toBe(201);
      const enrollJson = (await enrollRes.json()) as {
        ok: boolean;
        patient: { id: string; hn: string; fullName: string };
      };
      expect(enrollJson.ok).toBe(true);
      expect(enrollJson.patient.hn).toBe('HN-37751');
      expect(enrollJson.patient.fullName).toBe('dddd');

      // Verify /api/health resets downUntil=0, tests SELECT id FROM patients LIMIT 1, and stays in 20s circuit breaker while HTTP 544 persists
      const healthRes = await callRouter(outageRouter, '/api/health');
      const healthJson = (await healthRes.json()) as {
        ok: boolean;
        supabaseConnected?: boolean;
        supabaseCircuitOpen?: boolean;
        supabaseCircuitRemainingSec?: number;
      };
      expect(healthJson.ok).toBe(true);
      expect(healthJson.supabaseConnected).toBe(false);
      expect(healthJson.supabaseCircuitOpen).toBe(true);
      expect((healthJson.supabaseCircuitRemainingSec ?? 0)).toBeGreaterThan(0);
      expect((healthJson.supabaseCircuitRemainingSec ?? 0)).toBeLessThanOrEqual(20);

      const callsAfterTrip = outboundSupabaseCalls;

      // Subsequent Kiosk index & patient list calls make ZERO extra outbound Supabase calls (0ms circuit fast-path)
      const idxRes = await callRouter(outageRouter, '/api/biometrics/index');
      expect(idxRes.status).toBe(200);
      const idxJson = (await idxRes.json()) as {
        index: Array<{ hn: string; fullName: string }>;
        biometrics: Array<{ hn: string; fullName: string }>;
      };
      expect(idxJson.index.some((e) => e.hn === 'HN-37751' && e.fullName === 'dddd')).toBe(true);
      expect(idxJson.biometrics.some((e) => e.hn === 'HN-37751')).toBe(true);

      // Unregistered stranger scan at ~0.65 cosine against single-patient dddd DB MUST fail 401 matched: false (zero single-patient loophole!)
      const rawO = mk1024(9.87);
      const dotMO = masterVec.reduce((acc, v, i) => acc + v * rawO[i], 0);
      const orthoVec = l2Normalize(rawO.map((v, i) => v - dotMO * masterVec[i]));
      const probe065Stranger = l2Normalize(
        masterVec.map((v, i) => 0.65 * v + Math.sqrt(1 - 0.65 * 0.65) * orthoVec[i]),
      );
      const strangerVerifyRes = await callRouter(outageRouter, '/api/biometric/verify', {
        method: 'POST',
        body: {
          probeVector: probe065Stranger,
          engine: 'human-faceres-1024d',
          livenessEvidence: {
            biologicalVerified: true,
            blinkCount: 1,
            spoofRisk: 0.02,
            nonRigidScore: 0.14,
            engine: 'human-faceres-1024d',
          },
        },
      });
      expect(strangerVerifyRes.status).toBe(401);
      const strangerJson = (await strangerVerifyRes.json()) as {
        matched: boolean;
        patientId: string | null;
      };
      expect(strangerJson.matched).toBe(false);
      expect(strangerJson.patientId).toBeNull();

      // Genuine Kiosk scan at ~0.92 cosine against dddd MUST succeed with matched: true!
      const probe092Genuine = l2Normalize(
        masterVec.map((v, i) => 0.92 * v + Math.sqrt(1 - 0.92 * 0.92) * orthoVec[i]),
      );
      const verifyRes = await callRouter(outageRouter, '/api/biometric/verify', {
        method: 'POST',
        body: {
          probeVector: probe092Genuine,
          engine: 'human-faceres-1024d',
          livenessEvidence: {
            biologicalVerified: true,
            blinkCount: 1,
            spoofRisk: 0.02,
            nonRigidScore: 0.14,
            engine: 'human-faceres-1024d',
          },
        },
      });
      expect(verifyRes.status).toBe(200);
      const verifyJson = (await verifyRes.json()) as {
        matched: boolean;
        patient?: { hn: string; fullName: string };
      };
      expect(verifyJson.matched).toBe(true);
      expect(verifyJson.patient?.hn).toBe('HN-37751');
      expect(verifyJson.patient?.fullName).toBe('dddd');

      // Also enroll a 2nd patient via POST /api/biometrics and confirm multi-patient matching with >= 0.08 margin works cleanly while stranger stays rejected!
      const bio2Res = await callRouter(outageRouter, '/api/biometrics', {
        method: 'POST',
        token,
        body: {
          hn: 'HN-99881',
          fullName: 'Another Patient',
          master_embedding: mk1024(19.5),
        },
      });
      expect(bio2Res.status).toBe(201);

      const multiStrangerRes = await callRouter(outageRouter, '/api/biometric/verify', {
        method: 'POST',
        body: {
          probeVector: probe065Stranger,
          engine: 'human-faceres-1024d',
          livenessEvidence: {
            biologicalVerified: true,
            blinkCount: 1,
            spoofRisk: 0.02,
            nonRigidScore: 0.14,
            engine: 'human-faceres-1024d',
          },
        },
      });
      expect(multiStrangerRes.status).toBe(401);

      const multiVerifyRes = await callRouter(outageRouter, '/api/biometric/verify', {
        method: 'POST',
        body: {
          probeVector: probe092Genuine,
          engine: 'human-faceres-1024d',
          livenessEvidence: {
            biologicalVerified: true,
            blinkCount: 1,
            spoofRisk: 0.02,
            nonRigidScore: 0.14,
            engine: 'human-faceres-1024d',
          },
        },
      });
      expect(multiVerifyRes.status).toBe(200);
      const multiJson = (await multiVerifyRes.json()) as {
        matched: boolean;
        patient?: { hn: string; fullName: string };
      };
      expect(multiJson.matched).toBe(true);
      expect(multiJson.patient?.fullName).toBe('dddd');

      // Confirm circuit breaker prevented any additional HTTP requests to Supabase while open!
      expect(outboundSupabaseCalls).toBe(callsAfterTrip);

      // Once Supabase recovers (HTTP 200 on SELECT id FROM patients LIMIT 1), /api/health resets supabaseDownUntil = 0 and immediately reports supabaseConnected: true
      globalThis.fetch = (async () =>
        new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;

      const recoveredHealthRes = await callRouter(outageRouter, '/api/health');
      expect(recoveredHealthRes.status).toBe(200);
      const recoveredHealth = (await recoveredHealthRes.json()) as {
        ok: boolean;
        supabaseConnected: boolean;
        supabaseCircuitOpen: boolean;
        supabaseCircuitRemainingSec: number;
      };
      expect(recoveredHealth.ok).toBe(true);
      expect(recoveredHealth.supabaseConnected).toBe(true);
      expect(recoveredHealth.supabaseCircuitOpen).toBe(false);
      expect(recoveredHealth.supabaseCircuitRemainingSec).toBe(0);

      // Re-trip on simulated 503, then verify ?refresh=1 on regular API requests clears the open circuit immediately when Supabase returns 200
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ message: 'restarting' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;
      const reTripHealth = (await (await callRouter(outageRouter, '/api/health')).json()) as {
        supabaseCircuitOpen: boolean;
      };
      expect(reTripHealth.supabaseCircuitOpen).toBe(true);

      globalThis.fetch = (async () =>
        new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;
      const refreshPatientsRes = await callRouter(outageRouter, '/api/patients?refresh=1', { token });
      expect(refreshPatientsRes.status).toBe(200);
      const afterRefreshHealth = (await (await callRouter(outageRouter, '/api/health')).json()) as {
        supabaseConnected: boolean;
        supabaseCircuitOpen: boolean;
      };
      expect(afterRefreshHealth.supabaseConnected).toBe(true);
      expect(afterRefreshHealth.supabaseCircuitOpen).toBe(false);
    } finally {
      globalThis.fetch = origFetch;
      resetSupabaseCircuitForTests();
    }
  });

  it('uses safe base schema columns, caches 42703 missing columns permanently in unsupportedColumnsByTable, and deduplicates 60s hydration', async () => {
    resetUnsupportedColumnsForTests();
    const patientsSelectHistory: string[] = [];
    const seenColsByTable: Record<string, string[]> = {};
    let patientsError42703Count = 0;

    const createBaseSchemaMockSupabase = () =>
      ({
        from: (table: string) => ({
          select: (cols: string) => {
            seenColsByTable[table] ??= [];
            seenColsByTable[table].push(cols);
            if (table === 'patients') {
              patientsSelectHistory.push(cols);
            }
            const makeResult = () => {
              if (table === 'patients' && cols.split(',').includes('delegation_note')) {
                patientsError42703Count += 1;
                return {
                  data: null,
                  error: { code: '42703', message: 'column patients.delegation_note does not exist' },
                };
              }
              return { data: [], error: null };
            };
            const chain = {
              eq: () => chain,
              order: () => chain,
              limit: async () => makeResult(),
              maybeSingle: async () => ({ data: null, error: null }),
              then: (resolve: (val: unknown) => unknown) => Promise.resolve(makeResult()).then(resolve),
            };
            return chain;
          },
        }),
      }) as unknown as SupabaseClient;

    const mockSupabase = createBaseSchemaMockSupabase();
    const state = {
      users: [],
      patients: [],
      face_templates: [],
      medical_notes: [],
      patient_courses: [],
      rehab_sessions: [],
      rehab_session_history: [],
      treatment_reports: [],
      exercises: [],
      modpacks: [],
      staff_calls: [],
      audit_logs: [],
      banned_targets: [],
      active_sessions: [],
      system_settings: {
        aiFaceScanEnabled: true,
        aiFaceThreshold: 0.84,
        aiPoseDetectionEnabled: false,
        kioskAutoResetSec: 6,
      },
      kiosks: [],
    } as unknown as CloudRouterState;

    try {
      // 1. Concurrent initial calls deduplicate via hydrationInFlight and never spam unmigrated 42703 cols
      await Promise.all([
        hydrateStateFromSupabase(mockSupabase, state),
        hydrateStateFromSupabase(mockSupabase, state),
        hydrateStateFromSupabase(mockSupabase, state),
      ]);

      // Base schema column lists MUST NEVER request the 9 missing columns
      for (const unmigrated of [
        'gender',
        'care_group',
        'affected_side',
        'motor_assessment_score',
        'adl_dressing_score',
      ]) {
        expect(seenColsByTable.patients?.some((c) => c.split(',').includes(unmigrated))).toBe(false);
      }
      expect(seenColsByTable.exercises?.some((c) => c.split(',').includes('name_th'))).toBe(false);
      expect(seenColsByTable.modpacks?.some((c) => c.split(',').includes('category'))).toBe(false);
      expect(seenColsByTable.kiosks?.some((c) => c.split(',').includes('pairing_token'))).toBe(false);
      expect(seenColsByTable.audit_logs?.some((c) => c.split(',').includes('action'))).toBe(false);

      // Observed missing column is permanently cached after 1 fallback retry (never 5-retry loop)
      expect(patientsError42703Count).toBe(1);
      expect(unsupportedColumnsByTable.get('patients')?.has('delegation_note')).toBe(true);
      expect(patientsSelectHistory).toHaveLength(2);

      // 2. Subsequent call within HYDRATE_TTL_MS (60_000ms) skips Postgres completely
      expect(HYDRATE_TTL_MS).toBe(60_000);
      await hydrateStateFromSupabase(mockSupabase, state);
      expect(patientsSelectHistory).toHaveLength(2);

      // 3. Forced refresh strips cached unsupported column BEFORE querying -> 0 new 42703 errors!
      await hydrateStateFromSupabase(mockSupabase, state, { force: true });
      expect(patientsError42703Count).toBe(1);
      expect(patientsSelectHistory).toHaveLength(3);
      expect(patientsSelectHistory[2].split(',').includes('delegation_note')).toBe(false);
    } finally {
      resetHydrationCacheForTests(state);
      resetUnsupportedColumnsForTests();
    }
  });

  it('enforces sliding-window failed-attempt rate limiting (429 RATE_LIMITED) on /api/biometric/verify while keeping valid patients unblocked', async () => {
    const rlRouter = createCloudDelegatedRouter({});
    const ptLogin = await callRouter(rlRouter, '/api/auth/login', {
      method: 'POST',
      body: { username: 'pt_somchai', password: 'Pt@2026' },
    });
    const { token: ptToken } = (await ptLogin.json()) as { token: string };

    const genuineVec = makeHybridEmbedding(3.41);
    const imposterVec = makeHybridEmbedding(17.89);
    const rawFrames = Array.from({ length: 10 }, (_, idx) => ({
      pose: idx < 4 ? 'front' : idx < 6 ? 'left' : idx < 8 ? 'right' : 'nod',
      vector: genuineVec,
      qualityScore: 0.95,
    }));
    const enrollRes = await callRouter(rlRouter, '/api/biometric/enroll', {
      method: 'POST',
      token: ptToken,
      body: {
        hn: 'HN-RL-TEST',
        fullName: 'คุณทดสอบ อัตราจำกัด',
        age: 62,
        diagnosis: 'Elderly Rehab',
        frontalCentroid: genuineVec,
        overallCentroid: genuineVec,
        rawFrames,
      },
    });
    expect(enrollRes.status).toBe(201);

    // 15 consecutive failed imposter attempts from KIOSK-RL-A return 401
    for (let i = 0; i < 15; i += 1) {
      const failRes = await callRouter(rlRouter, '/api/biometric/verify', {
        method: 'POST',
        deviceId: 'KIOSK-RL-A',
        body: { probeVector: imposterVec },
      });
      expect(failRes.status).toBe(401);
    }

    // 16th attempt from KIOSK-RL-A is strictly rate-limited with 429 RATE_LIMITED
    const blockedRes = await callRouter(rlRouter, '/api/biometric/verify', {
      method: 'POST',
      deviceId: 'KIOSK-RL-A',
      body: { probeVector: genuineVec },
    });
    expect(blockedRes.status).toBe(429);
    const blockedJson = (await blockedRes.json()) as {
      matched: boolean;
      error: string;
      failureReasons: string[];
    };
    expect(blockedJson.matched).toBe(false);
    expect(blockedJson.error).toBe('RATE_LIMITED');
    expect(blockedJson.failureReasons).toContain('TOO_MANY_FAILED_ATTEMPTS');

    // Separate Kiosk device KIOSK-RL-B stays unaffected and authenticates genuine patient cleanly
    const cleanRes = await callRouter(rlRouter, '/api/biometric/verify', {
      method: 'POST',
      deviceId: 'KIOSK-RL-B',
      body: { probeVector: genuineVec },
    });
    expect(cleanRes.status).toBe(200);
    expect(((await cleanRes.json()) as { matched: boolean }).matched).toBe(true);
  });

  it('serves count-only /api/biometrics/stats (zero vectors/PII) and classifies all structured biometric reason codes accurately', async () => {
    const makeRelu6 = (seed: number): number[] => {
      const raw = new Array<number>(1024);
      for (let i = 0; i < 1024; i += 1) {
        const v = Math.sin((i + 1) * seed * 0.17) + 0.6 * Math.cos((i + 5) * seed * 0.31) + 0.3;
        raw[i] = v > 0 ? v : 0;
      }
      return l2Normalize(raw);
    };
    const mixRelu6 = (a: number[], b: number[], alpha: number): number[] =>
      l2Normalize(a.map((v, i) => v * (1 - alpha) + b[i] * alpha));

    // 1. Empty library -> NO_TEMPLATES_IN_LIBRARY
    const emptyRouter = createCloudDelegatedRouter({});
    const emptyVerify = await callRouter(emptyRouter, '/api/biometric/verify', {
      method: 'POST',
      deviceId: 'KIOSK-DIAG-1',
      body: {
        probeVector: makeRelu6(1.1),
        engine: 'human-faceres-1024d',
        livenessEvidence: { biologicalVerified: true, blinkCount: 1, spoofRisk: 0.05 },
      },
    });
    expect(emptyVerify.status).toBe(401);
    const emptyJson = (await emptyVerify.json()) as {
      reasonCode: string;
      diagnostics: { compatibleTemplatesCount: number; evaluatedCandidatesCount: number };
    };
    expect(emptyJson.reasonCode).toBe('NO_TEMPLATES_IN_LIBRARY');
    expect(emptyJson.diagnostics.compatibleTemplatesCount).toBe(0);

    // 2. Enroll 512-D legacy patient -> querying with 1024-D probe returns VERSION_MISMATCH (never cross-matched)
    const legacyLogin = await callRouter(emptyRouter, '/api/auth/login', {
      method: 'POST',
      body: { username: 'pt_somchai', password: 'Pt@2026' },
    });
    const { token: ptTokenEmpty } = (await legacyLogin.json()) as { token: string };
    const legacy512 = makeHybridEmbedding(6.6);
    await callRouter(emptyRouter, '/api/biometric/enroll', {
      method: 'POST',
      token: ptTokenEmpty,
      body: {
        hn: 'HN-OLD-512',
        fullName: 'คุณรุ่นเก่า ห้าหนึ่งสอง',
        age: 70,
        diagnosis: 'Knee Rehab',
        frontalCentroid: legacy512,
        overallCentroid: legacy512,
        rawFrames: Array.from({ length: 10 }, () => ({ pose: 'front', vector: legacy512, qualityScore: 0.95 })),
      },
    });
    const mismatchVerify = await callRouter(emptyRouter, '/api/biometric/verify', {
      method: 'POST',
      deviceId: 'KIOSK-DIAG-2',
      body: {
        probeVector: makeRelu6(1.1),
        engine: 'human-faceres-1024d',
        livenessEvidence: { biologicalVerified: true, blinkCount: 1, spoofRisk: 0.04 },
      },
    });
    expect(mismatchVerify.status).toBe(401);
    const mismatchJson = (await mismatchVerify.json()) as {
      reasonCode: string;
      diagnostics: { versionMismatchCount: number; compatibleTemplatesCount: number };
    };
    expect(mismatchJson.reasonCode).toBe('VERSION_MISMATCH');
    expect(mismatchJson.diagnostics.versionMismatchCount).toBe(1);
    expect(mismatchJson.diagnostics.compatibleTemplatesCount).toBe(0);

    // 3. Realistic 1024-D ReLU6 patient with sharp-turn left/right/up/down centroids (~0.77 cos from center)
    const diagRouter = createCloudDelegatedRouter({});
    const ptAuth = await callRouter(diagRouter, '/api/auth/login', {
      method: 'POST',
      body: { username: 'pt_somchai', password: 'Pt@2026' },
    });
    const { token: ptToken } = (await ptAuth.json()) as { token: string };

    const p1Center = makeRelu6(2.3);
    const p1Left = mixRelu6(p1Center, makeRelu6(10.1), 0.55);
    const p1Right = mixRelu6(p1Center, makeRelu6(12.3), 0.55);
    const p1Up = mixRelu6(p1Center, makeRelu6(14.7), 0.55);
    const p1Down = mixRelu6(p1Center, makeRelu6(16.9), 0.55);
    const p1Master = l2Normalize(
      p1Center.map((_, i) => p1Center[i] * 0.4 + (p1Left[i] + p1Right[i] + p1Up[i] + p1Down[i]) * 0.15),
    );
    const enroll1 = await callRouter(diagRouter, '/api/biometric/enroll', {
      method: 'POST',
      token: ptToken,
      body: {
        hn: 'HN-LIVE-1024',
        fullName: 'คุณสมหมาย สแกนผ่าน',
        age: 64,
        diagnosis: 'Elderly Shoulder Rehab',
        masterEmbedding: p1Master,
        frontalCentroid: p1Center,
        overallCentroid: p1Master,
        angleEmbeddings: {
          center: p1Center,
          left: p1Left,
          right: p1Right,
          up: p1Up,
          down: p1Down,
        },
        exemplarEmbeddings: [p1Center, p1Left, p1Right, p1Up, p1Down],
        biometricEngine: 'human-faceres-1024d',
        framesCaptured: 120,
      },
    });
    expect(enroll1.status).toBe(201);
    const { patient: pat1 } = (await enroll1.json()) as { patient: { id: string } };

    // Count-only /api/biometrics/stats returns counts with ZERO vectors and ZERO PII!
    const statsRes = await callRouter(diagRouter, '/api/biometrics/stats');
    expect(statsRes.status).toBe(200);
    const statsRaw = await statsRes.text();
    const statsJson = JSON.parse(statsRaw) as {
      totalActivePatients: number;
      compatibleTemplatesCount: number;
      versionMismatchCount: number;
      activeDimension: number;
    };
    expect(statsJson.totalActivePatients).toBe(1);
    expect(statsJson.compatibleTemplatesCount).toBe(1);
    expect(statsJson.versionMismatchCount).toBe(0);
    expect(statsJson.activeDimension).toBe(1024);
    expect(statsRaw).not.toContain('คุณสมหมาย');
    expect(statsRaw).not.toContain('HN-LIVE-1024');
    expect(statsRaw).not.toContain('masterEmbedding');

    // Genuine frontal probe with slight live noise -> MATCHED immediately!
    const genuineProbe = mixRelu6(p1Center, makeRelu6(5.5), 0.11);
    const genuineRes = await callRouter(diagRouter, '/api/biometric/verify', {
      method: 'POST',
      deviceId: 'KIOSK-DIAG-3',
      body: {
        probeVector: genuineProbe,
        engine: 'human-faceres-1024d',
        livenessEvidence: { biologicalVerified: true, blinkCount: 1, spoofRisk: 0.05 },
      },
    });
    expect(genuineRes.status).toBe(200);
    const genuineJson = (await genuineRes.json()) as {
      matched: boolean;
      reasonCode: string;
      patient: { id: string };
      diagnostics: { top1Code: string | null; top1ScorePercent: number };
    };
    expect(genuineJson.matched).toBe(true);
    expect(genuineJson.reasonCode).toBe('MATCHED');
    expect(genuineJson.patient.id).toBe(pat1.id);
    expect(genuineJson.diagnostics.top1Code).toMatch(/^P#/);
    expect(genuineJson.diagnostics.top1ScorePercent).toBeGreaterThanOrEqual(89);

    // Liveness failure -> HTTP 403 LIVENESS_FAILED
    const spoofRes = await callRouter(diagRouter, '/api/biometric/verify', {
      method: 'POST',
      deviceId: 'KIOSK-DIAG-3',
      body: {
        probeVector: genuineProbe,
        engine: 'human-faceres-1024d',
        livenessEvidence: { biologicalVerified: false, blinkCount: 0, spoofRisk: 0.9 },
      },
    });
    expect(spoofRes.status).toBe(403);
    expect(((await spoofRes.json()) as { reasonCode: string }).reasonCode).toBe('LIVENESS_FAILED');

    // Unregistered stranger -> HTTP 401 BELOW_THRESHOLD with masked diagnostics (ZERO patient names/HNs!)
    const strangerRes = await callRouter(diagRouter, '/api/biometric/verify', {
      method: 'POST',
      deviceId: 'KIOSK-DIAG-4',
      body: {
        probeVector: makeRelu6(99.1),
        engine: 'human-faceres-1024d',
        livenessEvidence: { biologicalVerified: true, blinkCount: 1, spoofRisk: 0.05 },
      },
    });
    expect(strangerRes.status).toBe(401);
    const strangerRaw = await strangerRes.text();
    const strangerJson = JSON.parse(strangerRaw) as {
      matched: boolean;
      reasonCode: string;
      diagnostics: { top1Code: string | null; evaluatedCandidatesCount: number };
    };
    expect(strangerJson.matched).toBe(false);
    expect(strangerJson.reasonCode).toBe('BELOW_THRESHOLD');
    expect(strangerJson.diagnostics.evaluatedCandidatesCount).toBe(1);
    expect(strangerJson.diagnostics.top1Code).toMatch(/^P#/);
    expect(strangerRaw).not.toContain('คุณสมหมาย');
    expect(strangerRaw).not.toContain('HN-LIVE-1024');

    // Attempt to enroll a distinct-name near-identical face -> blocked with HTTP 409 DUPLICATE_FACE_ENROLLMENT!
    const twinCenter = mixRelu6(p1Center, makeRelu6(7.9), 0.04);
    const dupBlockRes = await callRouter(diagRouter, '/api/biometric/enroll', {
      method: 'POST',
      token: ptToken,
      body: {
        hn: 'HN-TWIN-1024',
        fullName: 'คุณฝาแฝด ใกล้เคียง',
        age: 64,
        diagnosis: 'Elderly Shoulder Rehab',
        masterEmbedding: twinCenter,
        frontalCentroid: twinCenter,
        overallCentroid: twinCenter,
        angleEmbeddings: {
          center: twinCenter,
          left: twinCenter,
          right: twinCenter,
          up: twinCenter,
          down: twinCenter,
        },
        biometricEngine: 'human-faceres-1024d',
        framesCaptured: 120,
      },
    });
    expect(dupBlockRes.status).toBe(409);

    // Simulate legacy pre-existing duplicate DB accounts via skipFaceScan + /api/biometrics -> AMBIGUOUS (within 0.08 margin)
    const legacyTwinCreate = await callRouter(diagRouter, '/api/biometric/enroll', {
      method: 'POST',
      token: ptToken,
      body: {
        hn: 'HN-TWIN-1024',
        fullName: 'คุณฝาแฝด ใกล้เคียง',
        age: 64,
        diagnosis: 'Elderly Shoulder Rehab',
        skipFaceScan: true,
      },
    });
    expect(legacyTwinCreate.status).toBe(201);
    const { patient: twinPat } = (await legacyTwinCreate.json()) as { patient: { id: string; hn: string } };
    await callRouter(diagRouter, '/api/biometrics', {
      method: 'POST',
      token: ptToken,
      body: {
        patientId: twinPat.id,
        hn: twinPat.hn,
        fullName: 'คุณฝาแฝด ใกล้เคียง',
        masterEmbedding: twinCenter,
        angleEmbeddings: {
          center: twinCenter,
          left: twinCenter,
          right: twinCenter,
          up: twinCenter,
          down: twinCenter,
        },
        biometricEngine: 'human-faceres-1024d',
        framesCaptured: 120,
      },
    });
    const ambigRes = await callRouter(diagRouter, '/api/biometric/verify', {
      method: 'POST',
      deviceId: 'KIOSK-DIAG-5',
      body: {
        probeVector: p1Center,
        engine: 'human-faceres-1024d',
        livenessEvidence: { biologicalVerified: true, blinkCount: 1, spoofRisk: 0.03 },
      },
    });
    expect(ambigRes.status).toBe(401);
    const ambigJson = (await ambigRes.json()) as { matched: boolean; reasonCode: string; error: string };
    expect(ambigJson.matched).toBe(false);
    expect(ambigJson.reasonCode).toBe('AMBIGUOUS');
    expect(ambigJson.error).toBe('AMBIGUOUS_CLOSE_CANDIDATES');
  });

  it('derives biometric status strictly from real vectors, blocks archived ghosts, and separates RLS 42501 / timeout errors on live Supabase verify', async () => {
    const makeRelu6 = (seed: number): number[] => {
      const raw = new Array<number>(1024);
      for (let i = 0; i < 1024; i += 1) {
        const v = Math.sin((i + 1) * seed * 0.19) + 0.55 * Math.cos((i + 3) * seed * 0.27) + 0.35;
        raw[i] = v > 0 ? v : 0;
      }
      return l2Normalize(raw);
    };

    const vec1024 = makeRelu6(8.4);
    const vec512 = makeHybridEmbedding(4.2);

    // 1. Live hydration derives VERIFIED / PENDING / REENROLL_REQUIRED from real vectors + excludes archived ghost
    const makeMockSb = (
      mode: 'normal' | 'rls_denied' | 'timeout',
      extraRows?: { patients?: Record<string, unknown>[]; biometrics?: Record<string, unknown>[] },
    ) => {
      const makeQuery = (table: string) => {
        const q: Record<string, unknown> = {};
        q.select = () => q;
        q.order = () => q;
        q.limit = () => q;
        q.eq = () => q;
        q.then = (resolve: (val: unknown) => void) => {
          if (mode === 'rls_denied') {
            resolve({ data: null, error: { code: '42501', message: 'permission denied for table patients' } });
            return;
          }
          if (mode === 'timeout') {
            resolve({ data: null, error: { code: '57014', message: 'statement timeout' } });
            return;
          }
          if (table === 'patients') {
            resolve({
              data: extraRows?.patients ?? [
                {
                  id: 'pat-real-pending-col',
                  hn: 'HN-REAL-1',
                  full_name: 'คุณจริง มีเวกเตอร์แต่คอลัมน์ค้าง',
                  age: 60,
                  registration_status: null,
                  face_biometric_status: 'PENDING',
                  history: {},
                },
                {
                  id: 'pat-fake-verified-no-vec',
                  hn: 'HN-NO-VEC',
                  full_name: 'คุณไม่มีเวกเตอร์',
                  age: 61,
                  registration_status: 'active',
                  face_biometric_status: 'VERIFIED',
                  history: {},
                },
                {
                  id: 'pat-legacy-512',
                  hn: 'HN-OLD-512B',
                  full_name: 'คุณเวกเตอร์เก่า',
                  age: 62,
                  registration_status: 'active',
                  face_biometric_status: 'VERIFIED',
                  history: {},
                },
                {
                  id: 'pat-archived-ghost',
                  hn: 'HN-GHOST',
                  full_name: 'คุณถูกลบแล้ว',
                  age: 63,
                  registration_status: 'archived',
                  face_biometric_status: 'VERIFIED',
                  history: {},
                },
              ],
              error: null,
            });
            return;
          }
          if (table === 'patient_biometrics') {
            resolve({
              data: extraRows?.biometrics ?? [
                {
                  patient_id: 'pat-real-pending-col',
                  hn: 'HN-REAL-1',
                  master_embedding: vec1024,
                  angle_embeddings: { center: vec1024, left: vec1024, right: vec1024, up: vec1024, down: vec1024 },
                  embedding_dim: 1024,
                  frames_captured: 120,
                },
                {
                  patient_id: 'pat-legacy-512',
                  hn: 'HN-OLD-512B',
                  master_embedding: vec512,
                  embedding_dim: 512,
                  frames_captured: 10,
                },
                {
                  patient_id: 'pat-archived-ghost',
                  hn: 'HN-GHOST',
                  master_embedding: makeRelu6(19.2),
                  embedding_dim: 1024,
                  frames_captured: 120,
                },
              ],
              error: null,
            });
            return;
          }
          resolve({ data: [], error: null });
        };
        return q;
      };
      return { from: (t: string) => makeQuery(t) } as unknown as SupabaseClient;
    };

    const state: CloudRouterState = {
      users: [],
      patients: [],
      face_templates: [],
      medical_notes: [],
      patient_courses: [],
      rehab_sessions: [],
      treatment_reports: [],
      exercises: [],
      modpacks: [],
      staff_calls: [],
      audit_logs: [],
      banned_targets: [],
      active_sessions: [],
      system_settings: {
        aiFaceScanEnabled: true,
        aiFaceThreshold: 0.84,
        aiPoseDetectionEnabled: false,
        kioskAutoResetSec: 6,
      },
      kiosks: [],
    };

    const normalSb = makeMockSb('normal');
    const syncOk = await hydrateBiometricsLiveFromSupabase(normalSb, state, 1500);
    expect(syncOk.ok).toBe(true);

    // Null registration_status treated as active; archived ghost excluded and counted in filtered_out
    expect(state.patients.some((p) => p.id === 'pat-archived-ghost')).toBe(false);
    expect(state.filtered_out_template_patients_count).toBe(1);

    const realPat = state.patients.find((p) => p.id === 'pat-real-pending-col');
    expect(realPat?.faceBiometricStatus).toBe('VERIFIED');
    expect(realPat?.biometricStatusDetail).toBe('VERIFIED');
    expect(realPat?.biometricEmbeddingDim).toBe(1024);

    const fakePat = state.patients.find((p) => p.id === 'pat-fake-verified-no-vec');
    expect(fakePat?.faceBiometricStatus).toBe('PENDING');
    expect(fakePat?.biometricStatusDetail).toBe('PENDING');

    const legacyPat = state.patients.find((p) => p.id === 'pat-legacy-512');
    expect(legacyPat?.faceBiometricStatus).toBe('PENDING');
    expect(legacyPat?.biometricStatusDetail).toBe('REENROLL_REQUIRED');
    expect(legacyPat?.biometricEmbeddingDim).toBe(512);

    // 2. RLS permission denied -> classified strictly as PERMISSION_DENIED (never swallowed as "not found")
    const rlsRes = await hydrateBiometricsLiveFromSupabase(makeMockSb('rls_denied'), state, 1500);
    expect(rlsRes.ok).toBe(false);
    expect(rlsRes.errorCode).toBe('PERMISSION_DENIED');

    // 3. DB statement timeout -> classified strictly as TIMEOUT
    const timeoutRes = await hydrateBiometricsLiveFromSupabase(makeMockSb('timeout'), state, 1500);
    expect(timeoutRes.ok).toBe(false);
    expect(timeoutRes.errorCode).toBe('TIMEOUT');

    // 4. Lightweight /api/biometrics/stats metadata fetch NEVER downloads history or embedding vectors!
    const seenStatsCols: Record<string, string[]> = {};
    const metaSb = {
      from: (table: string) => {
        const q: Record<string, unknown> = {};
        q.select = (cols: string) => {
          seenStatsCols[table] = [...(seenStatsCols[table] ?? []), cols];
          return q;
        };
        q.limit = () => q;
        q.then = (resolve: (val: unknown) => void) => {
          if (table === 'patients') {
            resolve({
              data: [
                { id: 'p-1', hn: 'HN-1', registration_status: 'active' },
                { id: 'p-2', hn: 'HN-2', registration_status: 'archived' },
              ],
              error: null,
            });
            return;
          }
          if (table === 'patient_biometrics') {
            resolve({
              data: [
                { patient_id: 'p-1', hn: 'HN-1', embedding_dim: 1024, biometric_engine: 'human-faceres-1024d' },
                { patient_id: 'p-2', hn: 'HN-2', embedding_dim: 1024, biometric_engine: 'human-faceres-1024d' },
              ],
              error: null,
            });
            return;
          }
          resolve({ data: [], error: null });
        };
        return q;
      },
    } as unknown as SupabaseClient;
    const statsMeta = await fetchBiometricLibraryStatsFromSupabase(metaSb, state, 2000);
    expect(statsMeta.ok).toBe(true);
    expect(statsMeta.totalActivePatients).toBe(1);
    expect(statsMeta.compatibleTemplatesCount).toBe(1);
    expect(statsMeta.filteredOutCount).toBe(1);
    expect((seenStatsCols.patients ?? []).join(',')).not.toContain('history');
    expect((seenStatsCols.patient_biometrics ?? []).join(',')).not.toContain('master_embedding');
  });

  it('preserves face_biometric_status=VERIFIED and face_frames_count=120 when unmigrated optional patient columns fail PGRST204', async () => {
    resetUnsupportedColumnsForTests();
    const makeRelu6 = (seed: number): number[] => {
      const raw = new Array<number>(1024);
      for (let i = 0; i < 1024; i += 1) {
        const v = Math.sin((i + 1) * seed * 0.21) + 0.5 * Math.cos((i + 2) * seed * 0.33) + 0.35;
        raw[i] = v > 0 ? v : 0;
      }
      return l2Normalize(raw);
    };
    const vec = makeRelu6(12.3);
    const missingDbCols = new Set([
      'max_safe_rom_deg',
      'universal_health_link_code',
      'biometric_data',
      'face_embedding',
      'biometric_updated_at',
    ]);
    const acceptedPayloads: Record<string, unknown>[] = [];
    const origFetch = globalThis.fetch;

    try {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
        if (url.includes('/rest/v1/patients') && method === 'POST') {
          const parsed = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          const row = Array.isArray(parsed) ? (parsed[0] as Record<string, unknown>) : parsed;
          for (const col of missingDbCols) {
            if (col in row) {
              return new Response(
                JSON.stringify({
                  code: 'PGRST204',
                  message: `Could not find the '${col}' column of 'patients' in the schema cache`,
                }),
                { status: 400, headers: { 'Content-Type': 'application/json' } },
              );
            }
          }
          acceptedPayloads.push(row);
          return new Response(JSON.stringify([row]), {
            status: 201,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch;

      const fakeJwt =
        'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.signaturevaltestsafe1234567890';
      const router = createCloudDelegatedRouter({
        supabaseUrl: 'https://unit-test.supabase.co',
        supabaseServiceKey: fakeJwt,
      });
      const loginRes = await callRouter(router, '/api/auth/login', {
        method: 'POST',
        body: { username: 'admin', password: 'Admin@2026' },
      });
      expect(loginRes.status).toBe(200);
      const { token } = (await loginRes.json()) as { token: string };

      const enrollRes = await callRouter(router, '/api/biometric/enroll', {
        method: 'POST',
        token,
        body: {
          hn: 'HN-COL-PRESERVE',
          fullName: 'คุณทดสอบ คงคอลัมน์ชีวมาตร',
          age: 55,
          diagnosis: 'Elderly Shoulder Rehab',
          masterEmbedding: vec,
          frontalCentroid: vec,
          overallCentroid: vec,
          angleEmbeddings: { center: vec, left: vec, right: vec, up: vec, down: vec },
          biometricEngine: 'human-faceres-1024d',
          framesCaptured: 120,
          qualityScore: 0.97,
        },
      });
      expect(enrollRes.status).toBe(201);
      const acceptedPatientInsertPayload = acceptedPayloads[0];
      expect(acceptedPatientInsertPayload).toBeDefined();
      expect(acceptedPatientInsertPayload?.face_biometric_status).toBe('VERIFIED');
      expect(acceptedPatientInsertPayload?.face_frames_count).toBe(120);
      expect(acceptedPatientInsertPayload?.max_safe_rom_deg).toBeUndefined();
      expect(acceptedPatientInsertPayload?.biometric_data).toBeUndefined();
    } finally {
      globalThis.fetch = origFetch;
      resetUnsupportedColumnsForTests();
    }
  });

  it('enforces duplicate-face guard (409 on enroll, privacy-safe check-duplicate, self re-enroll allowed) and atomic 3-frame verify consensus + JSONB projection', async () => {
    const makeRelu6 = (seed: number): number[] => {
      const raw = new Array<number>(1024);
      for (let i = 0; i < 1024; i += 1) {
        const v = Math.sin((i + 1) * seed * 0.17) + 0.55 * Math.cos((i + 5) * seed * 0.29) + 0.35;
        raw[i] = v > 0 ? v : 0;
      }
      return l2Normalize(raw);
    };
    const mixRelu6 = (a: number[], b: number[], alpha: number): number[] =>
      l2Normalize(a.map((v, i) => v * (1 - alpha) + b[i] * alpha));

    const router = createCloudDelegatedRouter({});
    const loginRes = await callRouter(router, '/api/auth/login', {
      method: 'POST',
      body: { username: 'pt_somchai', password: 'Pt@2026' },
    });
    const { token: ptToken } = (await loginRes.json()) as { token: string };

    const personA = makeRelu6(3.7);
    const personACenter = mixRelu6(personA, makeRelu6(4.1), 0.05);
    const personB = makeRelu6(27.9);

    // 1. Enroll Patient A (English name)
    const enrollA = await callRouter(router, '/api/biometric/enroll', {
      method: 'POST',
      token: ptToken,
      body: {
        hn: 'HN-DUP-EN',
        fullName: 'Phatdanai Phongarom',
        age: 30,
        diagnosis: 'Elderly Shoulder Rehab',
        masterEmbedding: personA,
        frontalCentroid: personACenter,
        overallCentroid: personA,
        angleEmbeddings: {
          center: personACenter,
          left: mixRelu6(personA, makeRelu6(5.1), 0.08),
          right: mixRelu6(personA, makeRelu6(6.1), 0.08),
          up: mixRelu6(personA, makeRelu6(7.1), 0.08),
          down: mixRelu6(personA, makeRelu6(8.1), 0.08),
        },
        biometricEngine: 'human-faceres-1024d',
        framesCaptured: 120,
      },
    });
    expect(enrollA.status).toBe(201);
    const { patient: patA } = (await enrollA.json()) as { patient: { id: string; hn: string } };

    // 2. Unauthenticated check-duplicate returns duplicate:true with ZERO PII leaked!
    const dupProbe = mixRelu6(personA, makeRelu6(9.2), 0.06);
    const pubDupRes = await callRouter(router, '/api/biometric/check-duplicate', {
      method: 'POST',
      body: { masterEmbedding: dupProbe, centerEmbedding: dupProbe },
    });
    expect(pubDupRes.status).toBe(200);
    const pubDupRaw = await pubDupRes.text();
    const pubDupJson = JSON.parse(pubDupRaw) as {
      duplicate: boolean;
      existingPatient?: unknown;
      message?: string;
    };
    expect(pubDupJson.duplicate).toBe(true);
    expect(pubDupJson.existingPatient).toBeUndefined();
    expect(pubDupRaw).not.toContain('Phatdanai');
    expect(pubDupRaw).not.toContain('HN-DUP-EN');

    // 3. Authenticated Staff check-duplicate returns existingPatient metadata
    const staffDupRes = await callRouter(router, '/api/biometric/check-duplicate', {
      method: 'POST',
      token: ptToken,
      body: { masterEmbedding: dupProbe, centerEmbedding: dupProbe },
    });
    expect(staffDupRes.status).toBe(200);
    const staffDupJson = (await staffDupRes.json()) as {
      duplicate: boolean;
      existingPatient?: { id: string; hn: string; fullName: string };
    };
    expect(staffDupJson.duplicate).toBe(true);
    expect(staffDupJson.existingPatient?.hn).toBe('HN-DUP-EN');
    expect(staffDupJson.existingPatient?.fullName).toBe('Phatdanai Phongarom');

    // 4. Self re-enrollment check with excludePatientId returns duplicate:false
    const selfDupRes = await callRouter(router, '/api/biometric/check-duplicate', {
      method: 'POST',
      token: ptToken,
      body: { masterEmbedding: dupProbe, centerEmbedding: dupProbe, excludePatientId: patA.id },
    });
    expect(selfDupRes.status).toBe(200);
    expect(((await selfDupRes.json()) as { duplicate: boolean }).duplicate).toBe(false);

    // 5. Enrolling same face under Thai name -> HTTP 409 DUPLICATE_FACE_ENROLLMENT
    const enrollDupThai = await callRouter(router, '/api/biometric/enroll', {
      method: 'POST',
      token: ptToken,
      body: {
        hn: 'HN-DUP-TH',
        fullName: 'ภัทรดนย์ ผ่องอารมย์',
        age: 30,
        diagnosis: 'Elderly Shoulder Rehab',
        masterEmbedding: dupProbe,
        frontalCentroid: dupProbe,
        overallCentroid: dupProbe,
        angleEmbeddings: { center: dupProbe, left: dupProbe, right: dupProbe, up: dupProbe, down: dupProbe },
        biometricEngine: 'human-faceres-1024d',
        framesCaptured: 120,
      },
    });
    expect(enrollDupThai.status).toBe(409);
    const enrollDupJson = (await enrollDupThai.json()) as {
      error: string;
      existingPatient?: { hn: string };
    };
    expect(enrollDupJson.error).toBe('DUPLICATE_FACE_ENROLLMENT');
    expect(enrollDupJson.existingPatient?.hn).toBe('HN-DUP-EN');

    // 6. Enrolling genuinely different Person B succeeds (201), and trying to overwrite Person B with Person A's face returns 409
    const enrollB = await callRouter(router, '/api/biometric/enroll', {
      method: 'POST',
      token: ptToken,
      body: {
        hn: 'HN-PERSON-B',
        fullName: 'คุณสมศรี คนละคน',
        age: 58,
        diagnosis: 'Elderly Shoulder Rehab',
        masterEmbedding: personB,
        frontalCentroid: personB,
        overallCentroid: personB,
        angleEmbeddings: { center: personB, left: personB, right: personB, up: personB, down: personB },
        biometricEngine: 'human-faceres-1024d',
        framesCaptured: 120,
      },
    });
    expect(enrollB.status).toBe(201);
    const { patient: patB } = (await enrollB.json()) as { patient: { id: string } };

    const crossOverwrite = await callRouter(router, `/api/patients/${patB.id}/enroll-face`, {
      method: 'POST',
      token: ptToken,
      body: {
        masterEmbedding: dupProbe,
        angleEmbeddings: { center: dupProbe, left: dupProbe, right: dupProbe, up: dupProbe, down: dupProbe },
        biometricEngine: 'human-faceres-1024d',
        framesCaptured: 120,
      },
    });
    expect(crossOverwrite.status).toBe(409);

    // Self re-enroll on Patient A succeeds (200)
    const selfReenroll = await callRouter(router, `/api/patients/${patA.id}/enroll-face`, {
      method: 'POST',
      token: ptToken,
      body: {
        masterEmbedding: dupProbe,
        angleEmbeddings: { center: dupProbe, left: dupProbe, right: dupProbe, up: dupProbe, down: dupProbe },
        biometricEngine: 'human-faceres-1024d',
        framesCaptured: 120,
      },
    });
    expect(selfReenroll.status).toBe(200);

    // 7. Atomic 3-frame verify consensus (1 RTT -> consensusFramesVerified: 3)
    const f1 = mixRelu6(personA, makeRelu6(11.1), 0.04);
    const f2 = mixRelu6(personA, makeRelu6(12.2), 0.05);
    const f3 = mixRelu6(personA, makeRelu6(13.3), 0.045);
    const centroid = l2Normalize(f1.map((v, i) => v + f2[i] + f3[i]));
    const atomicOk = await callRouter(router, '/api/biometric/verify', {
      method: 'POST',
      deviceId: 'KIOSK-ATOMIC-1',
      body: {
        probeVector: centroid,
        frameVectors: [f1, f2, f3],
        frameTimestamps: [1000, 1180, 1340],
        engine: 'human-faceres-1024d',
        livenessEvidence: { biologicalVerified: true, blinkCount: 1, spoofRisk: 0.02 },
      },
    });
    expect(atomicOk.status).toBe(200);
    const atomicOkJson = (await atomicOk.json()) as {
      matched: boolean;
      consensusFramesVerified?: number;
      patient?: { hn: string };
    };
    expect(atomicOkJson.matched).toBe(true);
    expect(atomicOkJson.consensusFramesVerified).toBe(3);
    expect(atomicOkJson.patient?.hn).toBe('HN-DUP-EN');

    // 8. Bit-identical replay frames [f1, f1, f1] MUST be rejected (401 FRAME_CONSENSUS_FAILED)
    const replayRes = await callRouter(router, '/api/biometric/verify', {
      method: 'POST',
      deviceId: 'KIOSK-ATOMIC-2',
      body: {
        probeVector: f1,
        frameVectors: [f1, f1, f1],
        frameTimestamps: [1000, 1180, 1340],
        engine: 'human-faceres-1024d',
        livenessEvidence: { biologicalVerified: true, blinkCount: 1, spoofRisk: 0.02 },
      },
    });
    expect(replayRes.status).toBe(401);
    const replayJson = (await replayRes.json()) as { matched: boolean; failureReasons?: string[] };
    expect(replayJson.matched).toBe(false);
    expect(replayJson.failureReasons).toContain('FRAME_CONSENSUS_FAILED');

    // 9. Mixed stranger frame in [f1, f2, personB] MUST be rejected (401 FRAME_CONSENSUS_FAILED)
    const mixedRes = await callRouter(router, '/api/biometric/verify', {
      method: 'POST',
      deviceId: 'KIOSK-ATOMIC-3',
      body: {
        probeVector: centroid,
        frameVectors: [f1, f2, personB],
        frameTimestamps: [1000, 1180, 1340],
        engine: 'human-faceres-1024d',
        livenessEvidence: { biologicalVerified: true, blinkCount: 1, spoofRisk: 0.02 },
      },
    });
    expect(mixedRes.status).toBe(401);
    const mixedJson = (await mixedRes.json()) as { matched: boolean; failureReasons?: string[] };
    expect(mixedJson.matched).toBe(false);
    expect(mixedJson.failureReasons).toContain('FRAME_CONSENSUS_FAILED');

    // 9b. Mild 1-frame dip (genuine >= 0.84 and < 0.88 raw, variance <= 0.08, centroid passes full Triple-Gate)
    //     falls back safely to consensusFramesVerified: 1 (requiring full 3-call streak) instead of false 401
    const fDip = mixRelu6(personA, makeRelu6(17.7), 0.49);
    const fStrong2 = mixRelu6(personA, makeRelu6(18.8), 0.39);
    const fStrong3 = mixRelu6(personA, makeRelu6(19.9), 0.37);
    const dipRawCos = cosineSimilarity(fDip, personA);
    expect(dipRawCos).toBeGreaterThanOrEqual(0.84);
    expect(dipRawCos).toBeLessThan(0.88);
    const dipCentroid = l2Normalize(fDip.map((v, i) => v + fStrong2[i] + fStrong3[i]));
    const dipRes = await callRouter(router, '/api/biometric/verify', {
      method: 'POST',
      deviceId: 'KIOSK-ATOMIC-DIP',
      body: {
        probeVector: dipCentroid,
        frameVectors: [fDip, fStrong2, fStrong3],
        frameTimestamps: [2000, 2180, 2360],
        engine: 'human-faceres-1024d',
        livenessEvidence: { biologicalVerified: true, blinkCount: 1, spoofRisk: 0.02 },
      },
    });
    expect(dipRes.status).toBe(200);
    const dipJson = (await dipRes.json()) as {
      matched: boolean;
      consensusFramesVerified?: number;
      patient?: { hn: string };
    };
    expect(dipJson.matched).toBe(true);
    expect(dipJson.consensusFramesVerified).toBe(1);
    expect(dipJson.patient?.hn).toBe('HN-DUP-EN');

    // 9c. BELOW_THRESHOLD writes a throttled ZERO-PII masked diagnostic entry to audit_logs
    const strangerVec = makeRelu6(88.8);
    const belowRes = await callRouter(router, '/api/biometric/verify', {
      method: 'POST',
      deviceId: 'KIOSK-DIAG-AUDIT',
      body: {
        probeVector: strangerVec,
        engine: 'human-faceres-1024d',
        livenessEvidence: { biologicalVerified: true, blinkCount: 1, spoofRisk: 0.02 },
      },
    });
    expect(belowRes.status).toBe(401);
    const adminLoginRes = await callRouter(router, '/api/auth/login', {
      method: 'POST',
      body: { username: 'admin', password: 'Admin@2026' },
    });
    const { token: adminToken } = (await adminLoginRes.json()) as { token: string };
    const auditLogsRes = await callRouter(router, '/api/audit-logs', { token: adminToken });
    expect(auditLogsRes.status).toBe(200);
    const auditLogsJson = (await auditLogsRes.json()) as {
      logs: Array<{ eventType: string; deviceId?: string; detail?: string }>;
    };
    const belowAudit = auditLogsJson.logs.find(
      (log) => log.eventType === 'BIOMETRIC_VERIFY_BELOW_THRESHOLD' && log.deviceId === 'KIOSK-DIAG-AUDIT',
    );
    expect(belowAudit).toBeDefined();
    expect(belowAudit?.detail).toContain('top1=P#');
    expect(belowAudit?.detail).not.toContain('Phatdanai');
    expect(belowAudit?.detail).not.toContain('HN-DUP-EN');

    // 10. GET /api/biometrics/stats?warm=1 returns count-only JSON with ZERO vectors / ZERO PII
    const warmStatsRes = await callRouter(router, '/api/biometrics/stats?warm=1');
    expect(warmStatsRes.status).toBe(200);
    const warmStatsRaw = await warmStatsRes.text();
    const warmStatsJson = JSON.parse(warmStatsRaw) as { compatibleTemplatesCount: number };
    expect(warmStatsJson.compatibleTemplatesCount).toBe(2);
    expect(warmStatsRaw).not.toContain('Phatdanai');
    expect(warmStatsRaw).not.toContain('masterEmbedding');

    // 11. hydrateBiometricsLiveFromSupabase uses PostgREST JSONB projection (never downloads raw history embeddings)
    const seenLiveCols: Record<string, string[]> = {};
    const projSb = {
      from: (table: string) => {
        const q: Record<string, unknown> = {};
        q.select = (cols: string) => {
          seenLiveCols[table] = [...(seenLiveCols[table] ?? []), cols];
          return q;
        };
        q.limit = () => q;
        q.then = (resolve: (val: unknown) => void) => {
          if (table === 'patients') {
            resolve({
              data: [
                {
                  id: 'pat-proj-1',
                  hn: 'HN-PROJ-1',
                  full_name: 'คุณทดสอบ โปรเจคชัน',
                  age: 60,
                  registration_status: 'active',
                  geometricRatios: { eyeToNoseRatio: 1.2, faceWidthToUpperHeight: 1.1, mouthToEyeRatio: 0.8, noseToChinRatio: 0.9 },
                  rehabSchedules: [{ id: 's1', patientId: 'pat-proj-1', ptId: 'pt-1', exerciseId: 'ELDERLY_SH_FLEX', scheduledDate: '2026-11-23', sets: 3, reps: 10, status: 'ACTIVE' }],
                  careGroup: 'MOBILITY_RECOVERY',
                  affectedSide: 'RIGHT',
                  motorAssessmentScore: 4,
                  maxSafeRomDeg: 135,
                  universalHealthLinkCode: 'DTC-EHR-PROJ01',
                },
              ],
              error: null,
            });
            return;
          }
          if (table === 'patient_biometrics') {
            resolve({
              data: [
                {
                  patient_id: 'pat-proj-1',
                  hn: 'HN-PROJ-1',
                  master_embedding: personA,
                  angle_embeddings: { center: personA, left: personA, right: personA, up: personA, down: personA },
                  embedding_dim: 1024,
                  frames_captured: 120,
                },
              ],
              error: null,
            });
            return;
          }
          resolve({ data: [], error: null });
        };
        return q;
      },
    } as unknown as SupabaseClient;
    const projState = {
      users: [],
      patients: [],
      face_templates: [],
      medical_notes: [],
      patient_courses: [],
      rehab_sessions: [],
      treatment_reports: [],
      exercises: [],
      modpacks: [],
      staff_calls: [],
      audit_logs: [],
      banned_targets: [],
      active_sessions: [],
      system_settings: { aiFaceScanEnabled: true, aiFaceThreshold: 0.84, aiPoseDetectionEnabled: false, kioskAutoResetSec: 6 },
      kiosks: [],
    } as unknown as CloudRouterState;
    const projRes = await hydrateBiometricsLiveFromSupabase(projSb, projState, 2000);
    expect(projRes.ok).toBe(true);
    const patientSelectCsv = (seenLiveCols.patients ?? []).join(',');
    expect(patientSelectCsv).toContain('geometricRatios:history->geometricRatios');
    expect(patientSelectCsv).toContain('rehabSchedules:history->rehabSchedules');
    expect(patientSelectCsv.split(',').includes('history')).toBe(false);
    expect(projState.patients[0]?.geometricRatios?.eyeToNoseRatio).toBe(1.2);
    expect(projState.patients[0]?.rehabSchedules).toHaveLength(1);
    expect(projState.patients[0]?.careGroup).toBe('MOBILITY_RECOVERY');
    expect(projState.patients[0]?.universalHealthLinkCode).toBe('DTC-EHR-PROJ01');

    // 12. Multi-isolate stale RAM cache recovery: if a patient was just enrolled on another Worker isolate,
    //     POST /api/biometric/verify misses on warm RAM cache (evalPass=0), triggers a live Supabase re-sync
    //     (evalPass=1), and matches the newly enrolled patient on the VERY SAME request!
    resetHydrationCacheForTests();
    resetSupabaseCircuitForTests();
    const personC = makeRelu6(77.7);
    let includePersonCInDb = false;
    let dbBioReads = 0;
    const origFetchIso = globalThis.fetch;
    const realDateNow = Date.now;
    let fakeNow = realDateNow();
    vi.spyOn(Date, 'now').mockImplementation(() => fakeNow);
    try {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
        if (method === 'GET' && url.includes('/rest/v1/patients')) {
          return new Response(
            JSON.stringify([
              {
                id: 'pat-iso-a',
                hn: 'HN-ISO-A',
                full_name: 'คนไข้เก่า ไอโซเลตเอ',
                age: 62,
                registration_status: 'active',
              },
              ...(includePersonCInDb
                ? [
                    {
                      id: 'pat-iso-c',
                      hn: 'HN-ISO-C',
                      full_name: 'คนไข้ใหม่ สมัครสด',
                      age: 45,
                      registration_status: 'active',
                    },
                  ]
                : []),
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (method === 'GET' && url.includes('/rest/v1/patient_biometrics')) {
          dbBioReads += 1;
          return new Response(
            JSON.stringify([
              {
                patient_id: 'pat-iso-a',
                hn: 'HN-ISO-A',
                master_embedding: personA,
                angle_embeddings: { center: personA, left: personA, right: personA, up: personA, down: personA },
                embedding_dim: 1024,
                frames_captured: 120,
                biometric_engine: 'human-faceres-1024d',
              },
              ...(includePersonCInDb
                ? [
                    {
                      patient_id: 'pat-iso-c',
                      hn: 'HN-ISO-C',
                      master_embedding: personC,
                      angle_embeddings: { center: personC, left: personC, right: personC, up: personC, down: personC },
                      embedding_dim: 1024,
                      frames_captured: 120,
                      biometric_engine: 'human-faceres-1024d',
                    },
                  ]
                : []),
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch;

      const fakeJwtIso =
        'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.signaturevaltestsafe9876543210';
      const staleRouter = createCloudDelegatedRouter({
        supabaseUrl: 'https://unit-test-iso.supabase.co',
        supabaseServiceKey: fakeJwtIso,
      });
      // Step A: Warm this isolate when only Patient A exists in Supabase
      const warm1 = await callRouter(staleRouter, '/api/biometrics/stats?warm=1');
      expect(warm1.status).toBe(200);
      expect(dbBioReads).toBeGreaterThanOrEqual(1);
      const readsAfterWarm = dbBioReads;

      // Step B: 3 seconds later, Patient C finishes 120-frame enrollment on a DIFFERENT Worker isolate
      includePersonCInDb = true;
      fakeNow += 3000;

      // Step C: Patient C scans at Kiosk hitting THIS isolate (within 15s RAM cache TTL, >= 1.5s since warm)
      const cProbe = mixRelu6(personC, makeRelu6(55.5), 0.04);
      const verifyFreshRes = await callRouter(staleRouter, '/api/biometric/verify', {
        method: 'POST',
        deviceId: 'KIOSK-ISOLATE-RECOVERY',
        body: {
          probeVector: cProbe,
          engine: 'human-faceres-1024d',
          livenessEvidence: { biologicalVerified: true, blinkCount: 1, spoofRisk: 0.01 },
        },
      });
      expect(verifyFreshRes.status).toBe(200);
      const verifyFreshJson = (await verifyFreshRes.json()) as {
        matched: boolean;
        patient?: { id: string; hn: string };
      };
      expect(verifyFreshJson.matched).toBe(true);
      expect(verifyFreshJson.patient?.id).toBe('pat-iso-c');
      expect(verifyFreshJson.patient?.hn).toBe('HN-ISO-C');
      expect(dbBioReads).toBeGreaterThan(readsAfterWarm);

      // Step D: Even within 100ms (well inside 15s RAM cache TTL and 1.5s retry cooldown),
      // livenessEvidence.forceRefresh=true MUST immediately probe live Supabase instead of using warm RAM cache.
      const readsBeforeForce = dbBioReads;
      fakeNow += 100;
      const forceRefreshRes = await callRouter(staleRouter, '/api/biometric/verify', {
        method: 'POST',
        deviceId: 'KIOSK-ISOLATE-FORCE-REFRESH',
        body: {
          probeVector: cProbe,
          engine: 'human-faceres-1024d',
          livenessEvidence: {
            biologicalVerified: true,
            blinkCount: 1,
            spoofRisk: 0.01,
            forceRefresh: true,
          },
        },
      });
      expect(forceRefreshRes.status).toBe(200);
      const forceRefreshJson = (await forceRefreshRes.json()) as {
        matched: boolean;
        patient?: { id: string };
      };
      expect(forceRefreshJson.matched).toBe(true);
      expect(forceRefreshJson.patient?.id).toBe('pat-iso-c');
      expect(dbBioReads).toBeGreaterThan(readsBeforeForce);
    } finally {
      globalThis.fetch = origFetchIso;
      vi.restoreAllMocks();
      resetHydrationCacheForTests();
      resetSupabaseCircuitForTests();
    }
  });

  it('syncs newly added doctor calendar rehabSchedules across warm Cloudflare Worker isolates on Face Scan, PIN Login, and cold-isolate PUT /api/patients/:id', async () => {
    const origFetchCal = globalThis.fetch;
    resetHydrationCacheForTests();
    resetSupabaseCircuitForTests();
    try {
      const makeRelu6 = (seed: number): number[] => {
        const raw = Array.from({ length: 1024 }, (_, idx) => {
          const v =
            Math.sin((idx + 1) * (seed * 0.19 + 0.05)) +
            0.5 * Math.cos((idx + 3) * (seed * 0.11 + 0.02));
          return Math.max(0, v);
        });
        return l2Normalize(raw);
      };
      const mixRelu6 = (base: number[], noise: number[], alpha: number): number[] =>
        l2Normalize(base.map((v, i) => Math.max(0, (1 - alpha) * v + alpha * noise[i])));

      const patUuid = '11111111-2222-4333-8444-555555555501';
      const personA = makeRelu6(41);
      const patientRowDb: Record<string, unknown> = {
        id: patUuid,
        hn: 'HN-CAL-9001',
        full_name: 'สมชาย ตารางสด',
        age: 66,
        phone: '081-234-0890',
        diagnosis: 'ฟื้นฟูข้อไหล่หลังผ่าตัด',
        registration_status: 'active',
        assigned_pt_id: null,
        next_appointment_date: '',
        face_biometric_status: 'VERIFIED',
        face_frames_count: 120,
        history: {
          faceBiometricStatus: 'VERIFIED',
          faceFramesCount: 120,
          biometricEngine: 'human-faceres-1024d',
          masterEmbedding: personA,
          angleEmbeddings: {
            center: personA,
            left: personA,
            right: personA,
            up: personA,
            down: personA,
          },
          rehabSchedules: [] as Record<string, unknown>[],
        },
        created_at: '2026-12-01T00:00:00.000Z',
        updated_at: '2026-12-01T00:00:00.000Z',
      };
      const dbCourses: Record<string, unknown>[] = [
        {
          id: 'course-cal-1',
          patient_id: patUuid,
          title: 'คอร์สรายสัปดาห์เดิม',
          weekly_schedule: [0, 1, 2, 3, 4, 5, 6].map((dayIndex) => ({
            dayIndex,
            dayType: 'rest',
            activityType: 'minigame',
            difficulty: 'easy',
            label: 'พักฟื้น',
            exercises: [],
            cognitiveModpackId: 'modpack-core-99',
          })),
          cognitive_modpack_id: 'modpack-core-99',
          updated_at: '2026-12-01T00:00:00.000Z',
        },
      ];
      const dbSessions: Record<string, unknown>[] = [];
      let patientLiveScheduleSelectCount = 0;
      let patientDbPatchCount = 0;

      const projectPatientRowForUrl = (urlStr: string): Record<string, unknown> => {
        const hist = patientRowDb.history as Record<string, unknown>;
        if (urlStr.includes('rehabSchedules')) {
          return {
            ...patientRowDb,
            rehabSchedules: hist.rehabSchedules ?? [],
            careGroup: hist.careGroup ?? 'ELDERLY_GENERAL',
            affectedSide: hist.affectedSide ?? 'RIGHT',
            maxSafeRomDeg: hist.maxSafeRomDeg ?? 150,
            historyFaceStatus: hist.faceBiometricStatus ?? 'VERIFIED',
            historyFaceFramesCount: hist.faceFramesCount ?? 120,
            biometricEngine: hist.biometricEngine ?? 'human-faceres-1024d',
          };
        }
        return { ...patientRowDb };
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
              patientRowDb.next_appointment_date = patchBody.next_appointment_date ?? '';
            }
            if (patchBody.history && typeof patchBody.history === 'object') {
              patientDbPatchCount += 1;
              patientRowDb.history = patchBody.history;
            }
            patientRowDb.updated_at = String(patchBody.updated_at ?? new Date().toISOString());
            return new Response(JSON.stringify([patientRowDb]), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          if (method === 'GET') {
            const isSingleIdLookup = url.includes(`id=eq.${patUuid}`);
            if (isSingleIdLookup && url.includes('rehabSchedules')) {
              patientLiveScheduleSelectCount += 1;
            }
            // Simulate cold-isolate PUT where initial hydration had NOT yet loaded patients
            const isInitialFullListOnDoctorIsolate =
              !isSingleIdLookup && url.includes('select=id%2Chn%2Cfull_name') && patientDbPatchCount === 0 && !url.includes('historyMasterEmbedding');
            if (isInitialFullListOnDoctorIsolate) {
              return new Response(JSON.stringify([]), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
              });
            }
            return new Response(JSON.stringify([projectPatientRowForUrl(url)]), {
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
                hn: 'HN-CAL-9001',
                master_embedding: personA,
                angle_embeddings: {
                  center: personA,
                  left: personA,
                  right: personA,
                  up: personA,
                  down: personA,
                },
                embedding_dim: 1024,
                frames_captured: 120,
                biometric_engine: 'human-faceres-1024d',
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (method === 'GET' && url.includes('/rest/v1/patient_courses')) {
          return new Response(JSON.stringify(dbCourses), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (method === 'GET' && url.includes('/rest/v1/rehab_sessions')) {
          return new Response(JSON.stringify(dbSessions), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch;

      const fakeJwtCal =
        'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.signaturecaltestsafe9876543210';

      // Isolate B (Kiosk): warms biometric RAM cache BEFORE the doctor adds any calendar course
      const kioskIsolate = createCloudDelegatedRouter({
        supabaseUrl: 'https://unit-test-cal.supabase.co',
        supabaseServiceKey: fakeJwtCal,
      });
      const warmRes = await callRouter(kioskIsolate, '/api/biometrics/index');
      expect(warmRes.status).toBe(200);

      // Isolate A (Doctor Portal): separate Worker isolate whose in-memory list does NOT have patient yet
      const doctorIsolate = createCloudDelegatedRouter({
        supabaseUrl: 'https://unit-test-cal.supabase.co',
        supabaseServiceKey: fakeJwtCal,
      });
      const loginRes = await callRouter(doctorIsolate, '/api/auth/login', {
        method: 'POST',
        body: { username: 'admin', password: 'Admin@2026' },
      });
      expect(loginRes.status).toBe(200);
      const { token: adminToken } = (await loginRes.json()) as { token: string };

      const targetDay1 = '2026-12-04';
      const schedRound1Id = `sched-${Date.now()}-1`;
      const putRes = await callRouter(doctorIsolate, `/api/patients/${patUuid}`, {
        method: 'PUT',
        token: adminToken,
        body: {
          nextAppointmentDate: targetDay1,
          rehabSchedules: [
            {
              id: schedRound1Id,
              patientId: patUuid,
              ptId: 'user-pt-1',
              exerciseId: 'ELDERLY_SH_FLEX_RIGHT',
              exerciseCode: 'ELDERLY_SH_FLEX',
              side: 'RIGHT',
              effectiveCode: 'ELDERLY_SH_FLEX_RIGHT',
              scheduledDate: targetDay1,
              sets: 3,
              reps: 10,
              status: 'ACTIVE',
              notes: 'คอร์สเพิ่มใหม่จากปฏิทินหมอ',
            },
          ],
        },
      });
      expect(putRes.status).toBe(200);
      const putJson = (await putRes.json()) as { ok: boolean; persisted: boolean };
      expect(putJson.ok).toBe(true);
      expect(putJson.persisted).toBe(true);
      expect(patientDbPatchCount).toBe(1);
      // Confirm biometrics stored in patients.history were preserved during non-biometric schedule update
      const savedHistAfterPut = patientRowDb.history as Record<string, unknown>;
      expect(Array.isArray(savedHistAfterPut.masterEmbedding)).toBe(true);
      expect((savedHistAfterPut.masterEmbedding as number[]).length).toBe(1024);

      // Now patient immediately scans face on warm Kiosk Isolate B (within 5-min LIVE_BIO_REFRESH_MS!)
      const probeA = mixRelu6(personA, makeRelu6(41.7), 0.03);
      const faceRes = await callRouter(kioskIsolate, '/api/biometric/verify', {
        method: 'POST',
        deviceId: 'KIOSK-CAL-SYNC-1',
        body: {
          probeVector: probeA,
          engine: 'human-faceres-1024d',
          clientTodayIso: targetDay1,
          livenessEvidence: { biologicalVerified: true, blinkCount: 1, spoofRisk: 0.01 },
        },
      });
      expect(faceRes.status).toBe(200);
      const faceJson = (await faceRes.json()) as {
        matched: boolean;
        hasAppointmentToday: boolean;
        completedToday: boolean;
        rehabSchedules: Array<{ id: string; exerciseId: string; scheduledDate: string; status: string }>;
        todayExercises: Array<{ id: string; effectiveCode?: string; status: string }>;
      };
      expect(faceJson.matched).toBe(true);
      expect(patientLiveScheduleSelectCount).toBeGreaterThanOrEqual(1);
      expect(faceJson.hasAppointmentToday).toBe(true);
      expect(faceJson.completedToday).toBe(false);
      expect(faceJson.rehabSchedules).toHaveLength(1);
      expect(faceJson.rehabSchedules[0]?.id).toBe(schedRound1Id);
      expect(faceJson.todayExercises).toHaveLength(1);
      expect(faceJson.todayExercises[0]?.effectiveCode).toBe('ELDERLY_SH_FLEX_RIGHT');
      expect(faceJson.todayExercises[0]?.status).toBe('ACTIVE');

      // Doctor now adds a Round 2 course on the same day after Round 1 was completed, plus a next-day course
      const targetDay2 = '2026-12-05';
      const earlierSessionTs = new Date(Date.now() - 60_000).toISOString();
      dbSessions.push({
        id: 'sess-round1-done',
        patient_id: patUuid,
        exercise_id: 'ELDERLY_SH_FLEX_RIGHT',
        completed_sets: 3,
        completed_reps: 10,
        accuracy_percent: 94,
        max_rom_deg: 165,
        pain_stop_triggered: false,
        created_at: earlierSessionTs,
      });
      const round2CreatedMs = Date.now() + 10_000;
      const putRound2Res = await callRouter(doctorIsolate, `/api/patients/${patUuid}`, {
        method: 'PUT',
        token: adminToken,
        body: {
          nextAppointmentDate: targetDay1,
          rehabSchedules: [
            {
              id: schedRound1Id,
              patientId: patUuid,
              ptId: 'user-pt-1',
              exerciseId: 'ELDERLY_SH_FLEX_RIGHT',
              exerciseCode: 'ELDERLY_SH_FLEX',
              side: 'RIGHT',
              effectiveCode: 'ELDERLY_SH_FLEX_RIGHT',
              scheduledDate: targetDay1,
              sets: 3,
              reps: 10,
              status: 'COMPLETED',
              notes: 'รอบแรกรายงานเสร็จแล้ว',
            },
            {
              id: `sched-${round2CreatedMs}-2`,
              patientId: patUuid,
              ptId: 'user-pt-1',
              exerciseId: 'ELDERLY_SH_ABD_RIGHT',
              exerciseCode: 'ELDERLY_SH_ABD',
              side: 'RIGHT',
              effectiveCode: 'ELDERLY_SH_ABD_RIGHT',
              scheduledDate: targetDay1,
              sets: 2,
              reps: 8,
              status: 'ACTIVE',
              notes: 'คอร์สรอบ 2 วันเดียวกัน',
            },
            {
              id: `sched-${round2CreatedMs}-3`,
              patientId: patUuid,
              ptId: 'user-pt-1',
              exerciseId: 'ELDERLY_ELB_FLEX_EXT_LEFT',
              exerciseCode: 'ELDERLY_ELB_FLEX_EXT',
              side: 'LEFT',
              effectiveCode: 'ELDERLY_ELB_FLEX_EXT_LEFT',
              scheduledDate: targetDay2,
              sets: 3,
              reps: 10,
              status: 'ACTIVE',
              notes: 'คอร์สวันถัดไป (ตรวจ clientTodayIso ข้ามวัน UTC/ICT)',
            },
          ],
        },
      });
      expect(putRound2Res.status).toBe(200);

      // Face scan on warm Isolate B sees Round 2 ACTIVE course (NOT locked as completedToday)
      const faceRound2Res = await callRouter(kioskIsolate, '/api/biometric/verify', {
        method: 'POST',
        deviceId: 'KIOSK-CAL-SYNC-2',
        body: {
          probeVector: probeA,
          engine: 'human-faceres-1024d',
          clientTodayIso: targetDay1,
          livenessEvidence: { biologicalVerified: true, blinkCount: 1, spoofRisk: 0.01 },
        },
      });
      expect(faceRound2Res.status).toBe(200);
      const faceRound2Json = (await faceRound2Res.json()) as {
        matched: boolean;
        hasAppointmentToday: boolean;
        completedToday: boolean;
        todayExercises: Array<{ effectiveCode?: string; status: string }>;
      };
      expect(faceRound2Json.matched).toBe(true);
      expect(faceRound2Json.hasAppointmentToday).toBe(true);
      expect(faceRound2Json.completedToday).toBe(false);
      expect(faceRound2Json.todayExercises.some((e) => e.effectiveCode === 'ELDERLY_SH_ABD_RIGHT' && e.status === 'ACTIVE')).toBe(true);

      // PIN login on warm Isolate B with clientTodayIso=targetDay2 also receives live schedule cleanly
      const pinRes = await callRouter(kioskIsolate, '/api/kiosk/pin-login', {
        method: 'POST',
        body: { pin: '0890', clientTodayIso: targetDay2 },
      });
      expect(pinRes.status).toBe(200);
      const pinJson = (await pinRes.json()) as {
        matched: boolean;
        hasAppointmentToday: boolean;
        completedToday: boolean;
        todayExercises: Array<{ effectiveCode?: string; status: string }>;
      };
      expect(pinJson.matched).toBe(true);
      expect(pinJson.hasAppointmentToday).toBe(true);
      expect(pinJson.completedToday).toBe(false);
      expect(pinJson.todayExercises).toHaveLength(1);
      expect(pinJson.todayExercises[0]?.effectiveCode).toBe('ELDERLY_ELB_FLEX_EXT_LEFT');
    } finally {
      globalThis.fetch = origFetchCal;
      vi.restoreAllMocks();
      resetHydrationCacheForTests();
      resetSupabaseCircuitForTests();
    }
  });

  it('blocks unauthenticated super_admin/ADMIN/DIRECTOR registration (403) while allowing super_admin and PT onboarding', async () => {
    const authRouter = createCloudDelegatedRouter({});

    for (const escalatedRole of ['super_admin', 'ADMIN', 'DIRECTOR']) {
      const unauthRes = await callRouter(authRouter, '/api/auth/register', {
        method: 'POST',
        body: {
          username: `escalate_${escalatedRole.toLowerCase()}`,
          password: 'Password123',
          role: escalatedRole,
          fullName: 'Escalation Attempt',
        },
      });
      expect(unauthRes.status).toBe(403);
    }

    // PT onboarding remains permitted without pre-existing session
    const ptRegRes = await callRouter(authRouter, '/api/auth/register', {
      method: 'POST',
      body: {
        username: 'pt_new_onboard',
        password: 'Password123',
        role: 'pt',
        fullName: 'PT Onboarded',
      },
    });
    expect(ptRegRes.status).toBe(201);
    const ptRegJson = (await ptRegRes.json()) as { token: string; user: { role: string } };
    expect(ptRegJson.user.role).toBe('pt');

    // PT token still cannot register super_admin (403)
    const ptEscalateRes = await callRouter(authRouter, '/api/auth/register', {
      method: 'POST',
      token: ptRegJson.token,
      body: {
        username: 'pt_escalated_admin',
        password: 'Password123',
        role: 'super_admin',
        fullName: 'PT Escalate',
      },
    });
    expect(ptEscalateRes.status).toBe(403);

    // Authenticated super_admin can register another super_admin (201)
    const adminLogin = await callRouter(authRouter, '/api/auth/login', {
      method: 'POST',
      body: { username: 'admin', password: 'Admin@2026' },
    });
    const { token: adminToken } = (await adminLogin.json()) as { token: string };
    const adminCreateRes = await callRouter(authRouter, '/api/auth/register', {
      method: 'POST',
      token: adminToken,
      body: {
        username: 'director_authorized',
        password: 'Password123',
        role: 'DIRECTOR',
        fullName: 'Authorized Director',
      },
    });
    expect(adminCreateRes.status).toBe(201);
    const createdAdminJson = (await adminCreateRes.json()) as { user: { role: string } };
    expect(createdAdminJson.user.role).toBe('super_admin');
  });

  it('enforces per-IP sliding-window rate limiting (429) on POST /api/kiosk/pin-login without blocking other IPs', async () => {
    const pinRouter = createCloudDelegatedRouter({});
    const callPinWithIp = (ip: string, pin: string) =>
      pinRouter(
        new Request('https://drtechcares.workers.dev/api/kiosk/pin-login', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'cf-connecting-ip': ip,
          },
          body: JSON.stringify({ pin }),
        }),
      );

    // First 15 attempts from IP A are processed normally (404 not found)
    for (let i = 0; i < 15; i += 1) {
      const res = await callPinWithIp('203.0.113.10', String(1000 + i));
      expect(res.status).toBe(404);
    }

    // 16th attempt from IP A within 5 min window returns 429 RATE_LIMITED
    const limitedRes = await callPinWithIp('203.0.113.10', '9999');
    expect(limitedRes.status).toBe(429);
    const limitedJson = (await limitedRes.json()) as { error: string; retryAfterSec?: number };
    expect(limitedJson.error).toBe('RATE_LIMITED');
    expect((limitedJson.retryAfterSec ?? 0)).toBeGreaterThan(0);

    // Different IP B is NOT rate limited
    const otherIpRes = await callPinWithIp('203.0.113.20', '1001');
    expect(otherIpRes.status).toBe(404);
  });

  it('fails closed (503) on production login when DB sync fails, rejects JWT username impersonation, and enforces cross-isolate token revocation', async () => {
    const serviceKey =
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.servicekeysecretvalue1234567890';
    const revokedTokens = new Set<string>();

    // 1. Production mode fails closed with HTTP 503 when staff_users hydration fails
    const prodDownRouter = createCloudDelegatedRouter({
      supabaseUrl: 'https://prod-sec-test.supabase.co',
      supabaseServiceKey: serviceKey,
      authTokenSecret: 'prod-hmac-secret-key-2026-strong',
      appEnv: 'production',
      customSupabaseFetch: async () =>
        new Response(JSON.stringify({ message: 'db down' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        }),
    });
    const prodFailLogin = await callRouter(prodDownRouter, '/api/auth/login', {
      method: 'POST',
      body: { username: 'admin', password: 'Admin@2026' },
    });
    expect(prodFailLogin.status).toBe(503);
    resetSupabaseCircuitForTests();

    // 2. Cross-isolate revocation + JWT username impersonation rejection
    const mockFetch: typeof fetch = async (input, init) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const url = new URL(urlStr);
      const method = (init?.method || 'GET').toUpperCase();
      if (url.pathname.includes('/auth/v1/user')) {
        // Simulated attacker Supabase JWT whose user_metadata.username claims "admin" with a random non-matching UUID
        return new Response(
          JSON.stringify({
            id: '99999999-9999-4999-8999-999999999999',
            email: 'admin@evil.example',
            user_metadata: { username: 'admin' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.pathname.includes('/rest/v1/active_sessions')) {
        if (method === 'POST') {
          const body = JSON.parse(String(init?.body ?? '{}')) as { token?: string; revoked?: boolean };
          if (body.token && body.revoked) revokedTokens.add(body.token);
          return new Response(JSON.stringify([body]), { status: 201, headers: { 'Content-Type': 'application/json' } });
        }
        const tokenParam = url.searchParams.get('token') ?? '';
        const tok = tokenParam.startsWith('eq.') ? tokenParam.slice(3) : '';
        const accept = new Headers(init?.headers).get('accept') || '';
        const row = revokedTokens.has(tok) ? { revoked: true } : null;
        if (accept.includes('application/vnd.pgrst.object+json')) {
          return new Response(JSON.stringify(row), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return new Response(JSON.stringify(row ? [row] : []), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };

    const isolateA = createCloudDelegatedRouter({
      supabaseUrl: 'https://rev-sec-test.supabase.co',
      supabaseServiceKey: serviceKey,
      authTokenSecret: 'shared-hmac-secret-2026-strong',
      customSupabaseFetch: mockFetch,
    });
    const isolateB = createCloudDelegatedRouter({
      supabaseUrl: 'https://rev-sec-test.supabase.co',
      supabaseServiceKey: serviceKey,
      authTokenSecret: 'shared-hmac-secret-2026-strong',
      customSupabaseFetch: mockFetch,
    });

    // Attacker JWT claiming user_metadata.username = 'admin' must be rejected (401)
    const forgedJwtRes = await callRouter(isolateA, '/api/audit-logs', {
      token: 'eyJhbGciOiJIUzI1NiJ9.eyJpYXQiOjE3NzAwMDAwMDB9.sig',
    });
    expect(forgedJwtRes.status).toBe(401);

    // Login on Isolate A, logout (marks revoked in Postgres), then use same token on Isolate B -> 401
    const loginA = await callRouter(isolateA, '/api/auth/login', {
      method: 'POST',
      body: { username: 'admin', password: 'Admin@2026' },
    });
    expect(loginA.status).toBe(200);
    const { token: tokA } = (await loginA.json()) as { token: string };
    expect(tokA.startsWith('stf.')).toBe(true);

    const logoutA = await callRouter(isolateA, '/api/auth/logout', { method: 'POST', token: tokA });
    expect(logoutA.status).toBe(200);
    expect(revokedTokens.has(tokA)).toBe(true);

    const meOnB = await callRouter(isolateB, '/api/auth/me', { token: tokA });
    expect(meOnB.status).toBe(401);
    resetSupabaseCircuitForTests();
  });

  it('preserves patients.history biometrics across assessments, sessions, and EHR linking, and clears patients columns on DELETE /api/biometrics/:id', async () => {
    const pid = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const masterVec = l2Normalize(Array.from({ length: 1024 }, (_, i) => Math.max(0, Math.sin(i * 0.17 + 1.2))));
    const angleEmbeddings = {
      center: masterVec,
      left: masterVec,
      right: masterVec,
      up: masterVec,
      down: masterVec,
    };
    const dbPatients: Record<string, unknown>[] = [
      {
        id: pid,
        hn: 'HN-BIOPRESERVE-01',
        full_name: 'Patient Biometric Vault',
        age: 66,
        phone: '081-222-3333',
        diagnosis: 'Shoulder Rehab',
        registration_status: 'active',
        assigned_pt_id: '00000000-0000-4000-8000-000000000002',
        face_biometric_status: 'VERIFIED',
        face_frames_count: 120,
        master_embedding: masterVec,
        angle_embeddings: angleEmbeddings,
        face_embedding: { master_embedding: masterVec },
        biometric_data: { master_embedding: masterVec },
        history: {
          faceBiometricStatus: 'VERIFIED',
          faceFramesCount: 120,
          biometricEngine: 'human-faceres-1024d',
          masterEmbedding: masterVec,
          angleEmbeddings,
          rehabSchedules: [],
          clinicalAssessments: [],
        },
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ];
    const deletedTables: string[] = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const url = new URL(urlStr);
      const method = (init?.method || 'GET').toUpperCase();
      const table = url.pathname.split('/rest/v1/')[1]?.split('/')[0] ?? '';

      if (table === 'patients') {
        if (method === 'GET') {
          const selectParam = url.searchParams.get('select') ?? '';
          const accept = new Headers(init?.headers).get('accept') || '';
          // Cold directory hydrate does NOT return history.masterEmbedding when selecting directory cols
          if (selectParam === 'history' || accept.includes('application/vnd.pgrst.object+json')) {
            return new Response(JSON.stringify(dbPatients[0] ? { history: dbPatients[0].history } : null), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          // Simulate directory listing without embedding arrays in memory
          const liteRow = {
            id: dbPatients[0].id,
            hn: dbPatients[0].hn,
            full_name: dbPatients[0].full_name,
            age: dbPatients[0].age,
            phone: dbPatients[0].phone,
            diagnosis: dbPatients[0].diagnosis,
            registration_status: dbPatients[0].registration_status,
            assigned_pt_id: dbPatients[0].assigned_pt_id,
            face_biometric_status: dbPatients[0].face_biometric_status,
            face_frames_count: dbPatients[0].face_frames_count,
            created_at: dbPatients[0].created_at,
            updated_at: dbPatients[0].updated_at,
          };
          return new Response(JSON.stringify([liteRow]), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (method === 'PATCH') {
          const patch = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          Object.assign(dbPatients[0], patch);
          return new Response(JSON.stringify([dbPatients[0]]), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
      }
      if (method === 'DELETE') {
        deletedTables.push(table);
      }
      return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };

    const bioRouter = createCloudDelegatedRouter({
      supabaseUrl: 'https://bio-preserve-test.supabase.co',
      supabaseServiceKey:
        'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.servicekeysecretvalue1234567890',
      customSupabaseFetch: mockFetch,
    });
    const loginRes = await callRouter(bioRouter, '/api/auth/login', {
      method: 'POST',
      body: { username: 'admin', password: 'Admin@2026' },
    });
    const { token } = (await loginRes.json()) as { token: string };

    // Load patient into memory WITHOUT masterEmbedding
    const listRes = await callRouter(bioRouter, '/api/patients', { token });
    expect(listRes.status).toBe(200);

    // 1. POST assessment MUST NOT wipe patients.history.masterEmbedding
    const createAssessRes = await callRouter(bioRouter, `/api/patients/${pid}/assessments`, {
      method: 'POST',
      token,
      body: {
        exercise_code: 'ELDERLY_SH_FLEX',
        target_side: 'RIGHT',
        initial_score_0_to_6: 4,
        measured_rom_deg: 115,
        target_rom_deg: 130,
      },
    });
    expect(createAssessRes.status).toBe(201);
    const { assessment } = (await createAssessRes.json()) as { assessment: { id: string } };
    expect(((dbPatients[0].history as Record<string, unknown>).masterEmbedding as number[])?.length).toBe(1024);

    // 2. DELETE assessment MUST NOT wipe patients.history.masterEmbedding
    const delAssessRes = await callRouter(bioRouter, `/api/patients/${pid}/assessments/${assessment.id}`, {
      method: 'DELETE',
      token,
    });
    expect(delAssessRes.status).toBe(200);
    expect(((dbPatients[0].history as Record<string, unknown>).masterEmbedding as number[])?.length).toBe(1024);

    // 3. POST /api/sessions MUST NOT wipe patients.history.masterEmbedding
    const sessRes = await callRouter(bioRouter, '/api/sessions', {
      method: 'POST',
      body: {
        patientId: pid,
        activityType: 'physio_exercise',
        exerciseId: 'ELDERLY_SH_FLEX',
        exerciseName: 'Shoulder Flexion',
        completedSets: 2,
        completedReps: 8,
        accuracyPercent: 95,
        maxRomDeg: 120,
        painStopTriggered: false,
      },
    });
    expect(sessRes.status).toBe(201);
    expect(((dbPatients[0].history as Record<string, unknown>).masterEmbedding as number[])?.length).toBe(1024);

    // 4. POST /api/patients/:id/link-ehr MUST NOT wipe patients.history.masterEmbedding
    const ehrRes = await callRouter(bioRouter, `/api/patients/${pid}/link-ehr`, {
      method: 'POST',
      token,
      body: {
        ehrPackage: {
          version: '1.0',
          exportedAt: new Date().toISOString(),
          universalHealthLinkCode: 'DTC-EHR-EXT001',
          facilityName: 'Partner Clinic',
          patientProfile: {
            hn: 'HN-EXT',
            fullName: 'Patient Biometric Vault',
            age: 66,
            diagnosis: 'Shoulder Rehab',
          },
          sessionHistory: [],
        },
      },
    });
    expect(ehrRes.status).toBe(200);
    expect(((dbPatients[0].history as Record<string, unknown>).masterEmbedding as number[])?.length).toBe(1024);

    // 5. DELETE /api/biometrics/:id MUST clear top-level columns + history biometrics + patient_biometric_vectors
    const delBioRes = await callRouter(bioRouter, `/api/biometrics/${pid}`, {
      method: 'DELETE',
      token,
    });
    expect(delBioRes.status).toBe(200);
    expect(deletedTables).toContain('face_templates');
    expect(deletedTables).toContain('patient_biometrics');
    expect(deletedTables).toContain('patient_biometric_vectors');
    expect(dbPatients[0].master_embedding).toBeNull();
    expect(dbPatients[0].angle_embeddings).toBeNull();
    expect(dbPatients[0].face_embedding).toBeNull();
    expect(dbPatients[0].biometric_data).toBeNull();
    expect(dbPatients[0].face_biometric_status).toBe('PENDING');
    expect(dbPatients[0].face_frames_count).toBe(0);
    expect((dbPatients[0].history as Record<string, unknown>).masterEmbedding).toBeNull();
    expect((dbPatients[0].history as Record<string, unknown>).faceBiometricStatus).toBe('PENDING');
    resetSupabaseCircuitForTests();
  });

  it('enforces UTC+7 (Asia/Bangkok) date consistency regardless of runtime timezone or navigator.userAgent', () => {
    // 2026-06-15T18:30:00.000Z is 2026-06-16 01:30:00 ICT (Tuesday, dayIndex = 2)
    const utcEveningMs = Date.parse('2026-06-15T18:30:00.000Z');
    const clinicCtx = resolveClinicTodayDateContext(undefined, utcEveningMs);
    expect(clinicCtx.todayIso).toBe('2026-06-16');
    expect(clinicCtx.dayIndex).toBe(2);
    expect(formatClinicIsoDate(new Date(utcEveningMs))).toBe('2026-06-16');

    const baseScheduleDay1 = {
      id: 'sched-ict-1',
      patientId: 'pat-ict',
      ptId: 'user-pt-1',
      scheduledDate: '2026-06-15',
      exerciseId: 'ELDERLY_SH_FLEX',
      sets: 2,
      reps: 8,
      status: 'ACTIVE' as const,
    };
    const baseScheduleDay2 = {
      id: 'sched-ict-2',
      patientId: 'pat-ict',
      ptId: 'user-pt-1',
      scheduledDate: '2026-06-16',
      exerciseId: 'ELDERLY_SH_FLEX',
      sets: 2,
      reps: 8,
      status: 'ACTIVE' as const,
    };
    const ictEarlyMorningSession = {
      id: 'sess-ict-1',
      patientId: 'pat-ict',
      activityType: 'physio_exercise' as const,
      exerciseId: 'ELDERLY_SH_FLEX',
      exerciseName: 'Shoulder Flexion',
      completedSets: 2,
      completedReps: 8,
      accuracyPercent: 98,
      maxRomDeg: 130,
      painStopTriggered: false,
      aiFeedback: 'Great',
      kinematicsReplay: [],
      createdAt: '2026-06-15T18:30:00.000Z', // 01:30 ICT on 2026-06-16
    };

    // Session at 2026-06-15T18:30:00Z MUST NOT count as completed on 2026-06-15
    const day1Result = resolveTodayPatientSchedule({
      rehabSchedules: [baseScheduleDay1, baseScheduleDay2],
      rehabSessions: [ictEarlyMorningSession],
      todayIso: '2026-06-15',
    });
    expect(day1Result.completedToday).toBe(false);

    // Session at 2026-06-15T18:30:00Z MUST count as completed on 2026-06-16 (ICT)
    const day2Result = resolveTodayPatientSchedule({
      rehabSchedules: [baseScheduleDay1, baseScheduleDay2],
      rehabSessions: [ictEarlyMorningSession],
      todayIso: '2026-06-16',
    });
    expect(day2Result.completedToday).toBe(true);
  });

  it('enforces patient IDOR ownership (403) on notes & courses and prevents PUT /api/users/:id virtual mirror RBAC bypass', async () => {
    const idorRouter = createCloudDelegatedRouter({});
    const ptLogin = await callRouter(idorRouter, '/api/auth/login', {
      method: 'POST',
      body: { username: 'pt_somchai', password: 'Pt@2026' },
    });
    const { token: ptToken } = (await ptLogin.json()) as { token: string };

    // Create two patients with patient portal accounts
    const p1Res = await callRouter(idorRouter, '/api/patients', {
      method: 'POST',
      token: ptToken,
      body: { hn: 'HN-IDOR-01', fullName: 'Patient One', age: 61, diagnosis: 'Shoulder' },
    });
    const { patient: p1 } = (await p1Res.json()) as { patient: { id: string } };
    const p2Res = await callRouter(idorRouter, '/api/patients', {
      method: 'POST',
      token: ptToken,
      body: { hn: 'HN-IDOR-02', fullName: 'Patient Two', age: 62, diagnosis: 'Elbow' },
    });
    const { patient: p2 } = (await p2Res.json()) as { patient: { id: string } };

    // Create note & course for Patient Two
    await callRouter(idorRouter, `/api/patients/${p2.id}/notes`, {
      method: 'POST',
      token: ptToken,
      body: { content: 'Private clinical note for Patient Two' },
    });
    await callRouter(idorRouter, `/api/courses/${p2.id}`, {
      method: 'PUT',
      token: ptToken,
      body: {
        title: 'Patient Two Course',
        cognitiveModpackId: 'modpack-core-99',
        weeklySchedule: [0, 1, 2, 3, 4, 5, 6].map((dayIndex) => ({
          dayIndex,
          dayType: 'rest',
          activityType: 'minigame',
          difficulty: 'easy',
          label: 'Rest',
          exercises: [],
        })),
      },
    });

    // Login as Patient One
    const p1Login = await callRouter(idorRouter, '/api/auth/login', {
      method: 'POST',
      body: { username: 'hnidor01', password: 'Patient@2026' },
    });
    expect(p1Login.status).toBe(200);
    const { token: p1Token } = (await p1Login.json()) as { token: string };

    // Patient One MUST get 403 reading Patient Two's notes and course
    const otherNotesRes = await callRouter(idorRouter, `/api/patients/${p2.id}/notes`, { token: p1Token });
    expect(otherNotesRes.status).toBe(403);
    const otherCourseRes = await callRouter(idorRouter, `/api/courses/${p2.id}`, { token: p1Token });
    expect(otherCourseRes.status).toBe(403);

    // Patient One CAN read own notes (200)
    const ownNotesRes = await callRouter(idorRouter, `/api/patients/${p1.id}/notes`, { token: p1Token });
    expect(ownNotesRes.status).toBe(200);

    // Patient One MUST get 403 trying to edit Patient Two via PUT /api/users/:id
    const putOtherUserRes = await callRouter(idorRouter, `/api/users/${p2.id}`, {
      method: 'PUT',
      token: p1Token,
      body: { active: false, fullName: 'Hacked' },
    });
    expect(putOtherUserRes.status).toBe(403);
  });

  it('includes migration 015 triggers/RLS hardening and updates setup_new_project.sql with HNSW 1024-D & AFTER DELETE trigger', () => {
    const mig015Path = path.resolve(
      process.cwd(),
      'supabase/migrations/015_security_harden_rls_and_biometrics_triggers.sql',
    );
    expect(fs.existsSync(mig015Path)).toBe(true);
    const mig015 = fs.readFileSync(mig015Path, 'utf8');
    expect(mig015).toContain('trg_delete_patient_biometric_vectors_1024');
    expect(mig015).toContain('AFTER DELETE');
    expect(mig015).toContain("vector_kind = 'exemplar_far'");
    expect(mig015).toContain("vector_kind = 'exemplar_close'");
    expect(mig015).toContain('service_role_only_');
    expect(mig015).toContain('staff_users');
    expect(mig015).toContain('active_sessions');

    const setupSqlPath = path.resolve(process.cwd(), 'supabase/setup_new_project.sql');
    const setupSql = fs.readFileSync(setupSqlPath, 'utf8');
    expect(setupSql).toContain('patient_biometric_vectors');
    expect(setupSql).toContain('match_patient_face_1024');
    expect(setupSql).toContain('count_active_biometric_patients_1024');
    expect(setupSql).toContain('trg_delete_patient_biometric_vectors_1024');
  });
});

