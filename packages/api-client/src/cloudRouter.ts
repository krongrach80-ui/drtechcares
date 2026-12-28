import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  EdgeRustTopKVectorIndex,
  getEdgeRustWasmStatus,
  isEdgeRustTopKIndexSupported,
} from './edgeWasmAccelerator';
import {
  CLINICAL_EXERCISES,
  DEPRECATED_EXERCISE_CODES,
  evaluateClinicalBiomechanicsPacket,
  isDeprecatedExerciseRecord,
  mergeDuplicateSideExercises,
  parseExerciseCodeAndSide,
} from '@drtechcares/pose-engine';
import {
  ACTIVE_BIOMETRIC_DIM,
  ACTIVE_BIOMETRIC_PIPELINE_VERSION,
  COMMON_MODE_ALPHA,
  FACE_EMBEDDING_DIM,
  CANONICAL_HUMAN_FACE_BASELINE_512,
  STRICT_CENTERED_COSINE_THRESHOLD,
  STRICT_COHORT_MARGIN,
  STRICT_DISTINCTIVENESS_MARGIN,
  STRICT_MAX_EUCLIDEAN_DISTANCE,
  STRICT_RAW_COSINE_THRESHOLD,
  STRICT_RELU6_CENTERED_COSINE_THRESHOLD,
  STRICT_RELU6_MAX_EUCLIDEAN_DISTANCE,
  STRICT_RELU6_RAW_COSINE_THRESHOLD,
  classifyLivePoseZone,
  computeArcFaceBiometricScore,
  computeDualFactorBiometricScore,
  computeFaceCoreMetrics,
  computeMaxImposterCohortScore,
  computeZeroMeanCenteredVectorStrict,
  cosineSimilarity,
  detectBiometricVectorEngine,
  euclideanDistance,
  evaluateAppearanceAndCraniofacialGate,
  evaluateTripleGateNeuralCandidate,
  flipIrisOcularRatios8Horizontally,
  flipOcularIrisPatch256Horizontally,
  flipPatch384Horizontally,
  isLegacyV1HybridVector,
  isNonNegativeRelu6Vector,
  l2Normalize,
  mirrorPoseZone,
  parseEmbeddingVector,
  verifyHybridBiometricIdentity,
  whitenEmbedding,
  type BiometricPose,
  type BiometricVectorEngine,
  type BiometricVerifyReasonCode,
  type EnrolledTemplateCandidate,
  type FacePoseZone5,
  type GeometricAnthropometricRatios,
} from '@drtechcares/smart-biometric-core';
import {
  inspectBiometricFrame3D,
  type Detected3DPose,
} from '../../face-client/src/biometricAssistant';

type BiomechanicsEvaluationPacket = Parameters<typeof evaluateClinicalBiomechanicsPacket>[0];
type RepCounterState = NonNullable<Parameters<typeof evaluateClinicalBiomechanicsPacket>[1]>;
type FrameInspectionInput = Parameters<typeof inspectBiometricFrame3D>[0];
import {
  clampMinigameQuestionCount,
  isAdminRole,
  resolveClinicTodayDateContext,
  resolveNextAppointmentDate,
  resolveTodayPatientSchedule,
  sanitizeAccidentalDefaultKneePrefix,
  type ActiveSessionRecord,
  type AffectedSide,
  type AngleEmbeddings5D,
  type AuditLogRecord,
  type BannedTargetRecord,
  type BiometricLibraryStatsResponse,
  type BiometricVerifyDiagnostics,
  type ClinicalAssessmentMeasurementMethod,
  type ClinicalAssessmentRecord,
  type ClinicalAssessmentSourceChannel,
  type ClinicalAssessmentTargetSide,
  type CloudClientConfig,
  type CreateClinicalAssessmentPayload,
  type DailyScheduleDay,
  type DuplicateFaceCheckResponse,
  type ManagedExerciseRecord,
  type MedicalNoteRecord,
  type ModpackRecord,
  type PatientBiometricIndexEntry,
  type PatientCourseRecord,
  type PatientRecord,
  type RehabScheduleItem,
  type RehabSessionHistoryEntry,
  type RehabSessionRecord,
  type StaffCallRecord,
  type ElderlyCareGroup,
  type SystemSettingsRecord,
  type TreatmentReportRecord,
  type UniversalEhrPackage,
  type UserAccount,
  type UserRole,
} from './index';
import {
  HYDRATE_TTL_MS,
  PATIENTS_DIRECTORY_EGRESS_SAFE_COLS,
  PATIENTS_MINIMAL_SAFE_COLS,
  STAFF_PROFILE_STORAGE_BUCKET,
  clearSupabaseCircuit,
  fetchBiometricLibraryStatsFromSupabase,
  getSupabaseCircuitState,
  hydrateBiometricsLiveFromSupabase,
  hydrateStaffCallsOnly,
  hydrateStaffUsersOnly,
  hydrateStateFromSupabase,
  isSupabaseCircuitOpen,
  isUuidString,
  markSupabaseDown,
  markUnsupportedColumnForTable,
  newRecordId,
  normalizeCompactExemplars,
  normalizeStaffRole,
  persistStaffProfileToStorageManifest,
  persistToSupabase,
  persistWithTimeoutBestEffort,
  probeSupabaseHealth,
  purgePatientInSupabaseBestEffort,
  purgeUserInSupabaseBestEffort,
  recordUnsupportedColumn,
  selectExplicitWithFallback,
  stripOversizedBase64ForDb,
  stripUnsupportedColumnsForWrite,
  stripUnsupportedColumnsForWriteRows,
  toSafeUuidOrNull,
  upsertCourseSafeToSupabase,
  type CloudRouterState,
  type StoredUserAccount,
} from './supabasePersistence';
import { clampTtsText, synthesizeTtsAudio } from './ttsProxy';
import {
  buildPatientDualWriteColumns,
  inspectPatientRecordHydration,
  resolveProtectedBiometricStatus,
  schedulePatientTopLevelRepairInBackground,
} from './patientNormalization';

function randomHex(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return globalThis.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(b64u: string): Uint8Array | null {
  try {
    const padded = b64u.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64u.length % 4)) % 4);
    const binary = globalThis.atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

interface SignedStaffTokenPayload {
  uid: string;
  usr: string;
  role: UserRole;
  iat: number;
  rnd: string;
}

async function signPayloadEdge(payloadB64: string, secret: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await globalThis.crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sigBuf = await globalThis.crypto.subtle.sign('HMAC', key, enc.encode(payloadB64));
  return Array.from(new Uint8Array(sigBuf), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function verifyPayloadSignatureEdge(
  payloadB64: string,
  sigHex: string,
  secret: string,
): Promise<boolean> {
  const expected = await signPayloadEdge(payloadB64, secret);
  return timingSafeEqualStr(sigHex, expected);
}

async function createStaffToken(user: StoredUserAccount, secret: string): Promise<string> {
  const payload: SignedStaffTokenPayload = {
    uid: user.id,
    usr: user.username,
    role: user.role,
    iat: Date.now(),
    rnd: randomHex(8),
  };
  const payloadB64 = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = await signPayloadEdge(payloadB64, secret);
  return `stf.${payloadB64}.${sig}`;
}

async function verifyStaffToken(token: string, secret: string): Promise<SignedStaffTokenPayload | null> {
  if (!token.startsWith('stf.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, payloadB64, sigHex] = parts;
  if (!(await verifyPayloadSignatureEdge(payloadB64, sigHex, secret))) return null;
  const bytes = base64UrlToBytes(payloadB64);
  if (!bytes) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Partial<SignedStaffTokenPayload>;
    if (!parsed.uid || !parsed.usr || !parsed.role || typeof parsed.iat !== 'number') return null;
    if (Date.now() - parsed.iat > 7 * 24 * 60 * 60 * 1000) return null;
    return parsed as SignedStaffTokenPayload;
  } catch {
    return null;
  }
}

async function hashPasswordEdge(password: string): Promise<string> {
  const salt = randomHex(16);
  const enc = new TextEncoder();
  const keyMaterial = await globalThis.crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await globalThis.crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: enc.encode(salt),
      iterations: 10_000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256,
  );
  const hex = Array.from(new Uint8Array(bits), (b) => b.toString(16).padStart(2, '0')).join('');
  return `pbkdf2:${salt}:${hex}`;
}

async function verifyPasswordEdge(
  password: string,
  storedHash: string,
  allowPlain = true,
): Promise<boolean> {
  if (storedHash.startsWith('pbkdf2:')) {
    const parts = storedHash.split(':');
    if (parts.length !== 3) return false;
    const [, salt, expectedHex] = parts;
    const enc = new TextEncoder();
    const keyMaterial = await globalThis.crypto.subtle.importKey(
      'raw',
      enc.encode(password),
      'PBKDF2',
      false,
      ['deriveBits'],
    );
    const bits = await globalThis.crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: enc.encode(salt),
        iterations: 10_000,
        hash: 'SHA-256',
      },
      keyMaterial,
      256,
    );
    const actualHex = Array.from(new Uint8Array(bits), (b) => b.toString(16).padStart(2, '0')).join('');
    return timingSafeEqualStr(actualHex, expectedHex);
  }
  if (allowPlain && storedHash.startsWith('plain:')) {
    return timingSafeEqualStr(password, storedHash.slice(6));
  }
  return false;
}

function defaultWeeklySchedule(): DailyScheduleDay[] {
  return [0, 1, 2, 3, 4, 5, 6].map((dayIndex) => ({
    dayIndex,
    dayType: 'rest',
    activityType: 'minigame',
    difficulty: 'easy',
    label: 'พักฟื้น',
    exercises: [],
    cognitiveModpackId: 'modpack-core-99',
  }));
}

function createInitialState(useUuidIds = false): CloudRouterState {
  const now = new Date().toISOString();
  return {
    users: [
      {
        id: useUuidIds ? '00000000-0000-4000-8000-000000000001' : 'user-super-1',
        username: 'admin',
        passwordHash: 'plain:Admin@2026',
        role: 'super_admin',
        fullName: 'นพ.สมชาย ผู้อำนวยการโรงพยาบาล (Super Admin)',
        phone: '02-000-0001',
        specialty: 'Hospital Director',
        licenseNo: 'MD-10001',
        active: true,
        forceLoggedOutAt: null,
        createdAt: now,
      },
      {
        id: useUuidIds ? '00000000-0000-4000-8000-000000000002' : 'user-pt-1',
        username: 'pt_somchai',
        passwordHash: 'plain:Pt@2026',
        role: 'pt',
        fullName: 'กภ.สมชาย ใจดี (PT)',
        phone: '081-111-2233',
        specialty: 'Orthopedic & Shoulder Rehab',
        licenseNo: 'PT-44012',
        active: true,
        forceLoggedOutAt: null,
        createdAt: now,
      },
      {
        id: useUuidIds ? '00000000-0000-4000-8000-000000000003' : 'user-pt-2',
        username: 'pt_waranya',
        passwordHash: 'plain:Pt@2026',
        role: 'pt',
        fullName: 'กภ.วรัญญา สุขสันต์ (PT)',
        phone: '089-222-3344',
        specialty: 'Neuro & Cognitive Rehab',
        licenseNo: 'PT-44089',
        active: true,
        forceLoggedOutAt: null,
        createdAt: now,
      },
    ],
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
    exercises: CLINICAL_EXERCISES.map((ex) => ({ ...ex, createdBy: 'system' })),
    modpacks: [
      {
        id: 'modpack-core-99',
        name: 'Clinical Cognitive Core (99 Cards)',
        categories: [
          'food_fruit',
          'objects',
          'animals',
          'counting',
          'safety_routine',
          'color_shape_time',
          'position',
        ],
        questionCount: 99,
        createdBy: 'system',
        active: true,
      },
      {
        id: 'modpack-memory-safety',
        name: 'Fall Prevention & Daily Safety Pack',
        categories: ['safety_routine', 'counting', 'position'],
        questionCount: 42,
        createdBy: 'system',
        active: true,
      },
    ],
    staff_calls: [],
    audit_logs: [
      {
        id: newRecordId(useUuidIds, 'audit'),
        eventType: 'SYSTEM_READY',
        actorRole: 'system',
        actorId: 'drtechcares-edge',
        actorName: 'Dr.Tech.Care Clinical Engine',
        ipAddress: '127.0.0.1',
        deviceId: 'cloud-worker',
        detail: 'Dr.Tech.Care Smart Rehab clinical security and audit trail initialized',
        createdAt: now,
      },
    ],
    banned_targets: [],
    active_sessions: [],
    system_settings: {
      aiFaceScanEnabled: true,
      aiFaceThreshold: 0.925,
      aiPoseDetectionEnabled: false,
      kioskAutoResetSec: 6,
    },
    kiosks: [
      {
        kioskId: 'KIOSK-OPD-01',
        location: 'OPD Rehab Zone A',
        online: true,
        currentState: 'STANDBY',
        lastHeartbeatAt: now,
      },
    ],
  };
}

function isVector512(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.length === FACE_EMBEDDING_DIM &&
    value.every((n) => typeof n === 'number' && Number.isFinite(n))
  );
}

function isValidBiometricVector(value: unknown, expectedLen?: number): value is number[] {
  return (
    Array.isArray(value) &&
    value.length >= 128 &&
    value.length <= 2048 &&
    (expectedLen === undefined || value.length === expectedLen) &&
    value.every((n) => typeof n === 'number' && Number.isFinite(n))
  );
}

function parseExemplarArrayInput(raw: unknown, expectedLen: number): number[][] {
  return normalizeCompactExemplars(raw, expectedLen, 9);
}

function buildAngleEmbeddingsFromPayload(
  rawAngles: unknown,
  fallbackFrontal: number[],
  fallbackOverall: number[],
  rawFrames: { pose: string; vector: number[] }[],
): AngleEmbeddings5D {
  const rec = (rawAngles && typeof rawAngles === 'object' ? rawAngles : {}) as Record<string, unknown>;
  const center = isValidBiometricVector(rec.center)
    ? l2Normalize(rec.center)
    : rawFrames.find((f) => f.pose === 'front')?.vector ?? fallbackFrontal;
  const left = isValidBiometricVector(rec.left)
    ? l2Normalize(rec.left)
    : rawFrames.find((f) => f.pose === 'left')?.vector ?? fallbackOverall;
  const right = isValidBiometricVector(rec.right)
    ? l2Normalize(rec.right)
    : rawFrames.find((f) => f.pose === 'right')?.vector ?? fallbackOverall;
  const up = isValidBiometricVector(rec.up)
    ? l2Normalize(rec.up)
    : rawFrames.find((f) => f.pose === 'nod')?.vector ?? fallbackOverall;
  const down = isValidBiometricVector(rec.down)
    ? l2Normalize(rec.down)
    : rawFrames.find((f) => f.pose === 'nod')?.vector ?? fallbackOverall;
  return { center, left, right, up, down };
}

function normalizeAngleEmbeddingsInput(rawAngles: unknown): AngleEmbeddings5D | null {
  if (!rawAngles || typeof rawAngles !== 'object') return null;
  const rec = rawAngles as Record<string, unknown>;
  if (
    isValidBiometricVector(rec.center) &&
    isValidBiometricVector(rec.left, rec.center.length) &&
    isValidBiometricVector(rec.right, rec.center.length) &&
    isValidBiometricVector(rec.up, rec.center.length) &&
    isValidBiometricVector(rec.down, rec.center.length)
  ) {
    return {
      center: l2Normalize(rec.center),
      left: l2Normalize(rec.left),
      right: l2Normalize(rec.right),
      up: l2Normalize(rec.up),
      down: l2Normalize(rec.down),
    };
  }
  return null;
}

function parsePostgrestMissingCol(err: unknown): string | null {
  if (!err || typeof err !== 'object') return null;
  const msg = String((err as { message?: unknown }).message ?? '');
  const m =
    msg.match(/Could not find the ['"]?([a-zA-Z0-9_]+)['"]? column/i) ||
    msg.match(/column\s+["']?([a-zA-Z0-9_]+)["']?\s+(?:of relation|does not exist)/i);
  return m?.[1] ?? null;
}

function isPgVectorDimensionOrTypeMismatch(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const rec = err as { code?: unknown; message?: unknown };
  const code = String(rec.code ?? '');
  const msg = String(rec.message ?? '').toLowerCase();
  return (
    code === '22000' ||
    code === '22P02' ||
    msg.includes('expected ') ||
    msg.includes('dimensions') ||
    msg.includes('vector') ||
    msg.includes('invalid input syntax')
  );
}

function isPgDuplicateKeyError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const rec = err as { code?: unknown; message?: unknown };
  return (
    String(rec.code ?? '') === '23505' ||
    String(rec.message ?? '').toLowerCase().includes('duplicate key')
  );
}

async function upsertPatientBiometricsCompat(
  db: SupabaseClient,
  payload: Record<string, unknown>,
): Promise<{ ok: boolean; errorMessage?: string }> {
  if (isSupabaseCircuitOpen(db)) {
    return { ok: false, errorMessage: 'supabase_circuit_open' };
  }
  const safePatientUuid = toSafeUuidOrNull(
    typeof payload.patient_id === 'string' ? payload.patient_id : null,
  );
  if (!safePatientUuid) {
    return { ok: false, errorMessage: 'invalid_patient_uuid' };
  }
  const working: Record<string, unknown> = stripUnsupportedColumnsForWrite(
    'patient_biometrics',
    stripOversizedBase64ForDb({
      ...payload,
      patient_id: safePatientUuid,
    }),
  );
  const protectedBioCols = new Set(['patient_id', 'hn', 'master_embedding', 'angle_embeddings']);
  let lastErrorMessage = 'patient_biometrics_upsert_failed';
  for (let attempt = 0; attempt < 14; attempt += 1) {
    try {
      const res = (await db
        .from('patient_biometrics')
        .upsert(working, { onConflict: 'patient_id' })) as
        | { error?: { code?: string; message?: string } | null }
        | undefined;
      if (!res?.error) return { ok: true };
      lastErrorMessage = res.error.message || String(res.error.code ?? 'upsert_error');
      if (isPgDuplicateKeyError(res.error) && typeof working.hn === 'string' && working.hn) {
        const updateRes = (await db
          .from('patient_biometrics')
          .update(working)
          .eq('hn', working.hn)) as { error?: { code?: string; message?: string } | null } | undefined;
        if (!updateRes?.error) return { ok: true };
        lastErrorMessage = updateRes.error.message || lastErrorMessage;
      }
      const missingCol =
        recordUnsupportedColumn('patient_biometrics', res.error) ??
        parsePostgrestMissingCol(res.error);
      if (missingCol && missingCol in working && !protectedBioCols.has(missingCol)) {
        delete working[missingCol];
        continue;
      }
      if (isPgVectorDimensionOrTypeMismatch(res.error)) {
        // Never silently strip `master_embedding` and pretend `patient_biometrics` succeeded
        return { ok: false, errorMessage: lastErrorMessage };
      }
      return { ok: false, errorMessage: lastErrorMessage };
    } catch (err) {
      return { ok: false, errorMessage: err instanceof Error ? err.message : String(err) };
    }
  }
  return { ok: false, errorMessage: lastErrorMessage };
}

type FaceAngleKey = 'center' | 'left' | 'right' | 'up' | 'down';
const FACE_ANGLE_KEYS: readonly FaceAngleKey[] = ['center', 'left', 'right', 'up', 'down'];

function normalizeAngleUrlMap(
  raw: unknown,
): Partial<Record<FaceAngleKey, string>> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const rec = raw as Record<string, unknown>;
  const out: Partial<Record<FaceAngleKey, string>> = {};
  for (const key of FACE_ANGLE_KEYS) {
    const val = rec[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      out[key] = val;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function generateUniversalLinkCode(patientId: string): string {
  const cleaned = patientId.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  const suffix = (cleaned.slice(0, 8) || randomHex(4).toUpperCase()).padStart(8, '0');
  return `DTC-EHR-${suffix}`;
}

function clampScore(val: unknown, min: number, max: number, fallback: number): number {
  const num = typeof val === 'number' && Number.isFinite(val) ? val : fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

function buildPatientHistoryPayload(patient: PatientRecord): Record<string, unknown> {
  const effectiveStatus = resolveProtectedBiometricStatus(patient);
  const hasValidEmbeddings = Boolean(
    (patient.masterEmbedding && patient.masterEmbedding.length >= 128) ||
      (patient.angleEmbeddings?.center && patient.angleEmbeddings.center.length >= 128),
  );
  const effectiveFrames =
    typeof patient.faceFramesCount === 'number' && patient.faceFramesCount > 0
      ? Math.round(patient.faceFramesCount)
      : hasValidEmbeddings || effectiveStatus === 'VERIFIED'
        ? 120
        : 0;
  return {
    gender: patient.gender ?? 'ชาย',
    assignedPtId: patient.assignedPtId ?? null,
    careGroup: patient.careGroup ?? 'ELDERLY_GENERAL',
    affectedSide: patient.affectedSide ?? 'NONE',
    motorAssessmentScore: patient.motorAssessmentScore ?? 3,
    adlDressingScore: patient.adlDressingScore ?? 3,
    maxSafeRomDeg: patient.maxSafeRomDeg ?? 150,
    universalHealthLinkCode: patient.universalHealthLinkCode ?? generateUniversalLinkCode(patient.id),
    rehabSessionHistory: patient.rehabSessionHistory ?? [],
    clinicalAssessments: patient.clinicalAssessments ?? [],
    faceBiometricStatus: effectiveStatus,
    faceFramesCount: effectiveFrames,
    faceImageUrl: patient.faceImageUrl ?? null,
    faceImageUrls: patient.faceImageUrls ?? [],
    angleImageUrls: patient.angleImageUrls ?? null,
    rehabSchedules: patient.rehabSchedules ?? [],
    delegatedToPtId: patient.delegatedToPtId ?? null,
    delegationDate: patient.delegationDate ?? null,
    delegationNote: patient.delegationNote ?? null,
    masterEmbedding: patient.masterEmbedding ?? null,
    angleEmbeddings: patient.angleEmbeddings ?? null,
    exemplarEmbeddings: patient.exemplarEmbeddings ?? null,
    biometricEngine: patient.biometricEngine ?? null,
    ...(patient.masterEmbedding?.length || patient.biometricEmbeddingDim
      ? { biometricEmbeddingDim: patient.masterEmbedding?.length ?? patient.biometricEmbeddingDim }
      : {}),
    geometricRatios: patient.geometricRatios ?? null,
    ...(patient.biometricUpdatedAt ? { biometricUpdatedAt: patient.biometricUpdatedAt } : {}),
  };
}

/**
 * Preserves any existing biometric vectors stored inside `patients.history` when a non-biometric
 * update (`PUT /api/patients/:id` or quick check-in) runs on a cold isolate whose in-memory
 * `patient` object has not yet hydrated embeddings.
 */
async function preserveExistingHistoryBiometricsIfEmpty(
  db: SupabaseClient,
  patient: PatientRecord,
  nextHistory: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const hasInMemoryMaster =
    Array.isArray(patient.masterEmbedding) && patient.masterEmbedding.length >= 128;
  if (hasInMemoryMaster || !isUuidString(patient.id) || isSupabaseCircuitOpen(db)) {
    return nextHistory;
  }
  try {
    const existingRes = (await db
      .from('patients')
      .select('history')
      .eq('id', patient.id)
      .maybeSingle()) as { data?: { history?: unknown } | null; error?: unknown } | undefined;
    const prevHist =
      existingRes?.data?.history && typeof existingRes.data.history === 'object'
        ? (existingRes.data.history as Record<string, unknown>)
        : null;
    if (!prevHist) return nextHistory;
    const preserved: Record<string, unknown> = { ...nextHistory };
    const prevMaster = parseEmbeddingVector(prevHist.masterEmbedding);
    if (prevMaster && prevMaster.length >= 128) {
      preserved.masterEmbedding = prevHist.masterEmbedding;
      if (prevHist.angleEmbeddings && !preserved.angleEmbeddings) {
        preserved.angleEmbeddings = prevHist.angleEmbeddings;
      }
      if (prevHist.exemplarEmbeddings && !preserved.exemplarEmbeddings) {
        preserved.exemplarEmbeddings = prevHist.exemplarEmbeddings;
      }
      if (prevHist.biometricEngine && !preserved.biometricEngine) {
        preserved.biometricEngine = prevHist.biometricEngine;
      }
      if (prevHist.geometricRatios && !preserved.geometricRatios) {
        preserved.geometricRatios = prevHist.geometricRatios;
      }
      if (prevHist.biometricUpdatedAt && !preserved.biometricUpdatedAt) {
        preserved.biometricUpdatedAt = prevHist.biometricUpdatedAt;
      }
      preserved.faceBiometricStatus = 'VERIFIED';
      if (typeof prevHist.faceFramesCount === 'number' && prevHist.faceFramesCount > 0) {
        preserved.faceFramesCount = Math.max(
          Number(preserved.faceFramesCount ?? 0),
          prevHist.faceFramesCount,
        );
      }
    }
    return preserved;
  } catch {
    return nextHistory;
  }
}

/** Writes a `patients` row safely: pre-strips cached missing cols + oversized base64 images and switches to HN update on 23505. */
async function writePatientRowWithFramesFallback(
  db: SupabaseClient,
  mode: 'insert' | 'update',
  fields: Record<string, unknown>,
  patientId?: string,
  _strict = false,
): Promise<{ ok: boolean; errorMessage?: string }> {
  if (isSupabaseCircuitOpen(db)) {
    return { ok: false, errorMessage: 'supabase_circuit_open' };
  }
  const working: Record<string, unknown> = stripUnsupportedColumnsForWrite(
    'patients',
    stripOversizedBase64ForDb({ ...fields }),
  );
  let activeMode = mode;
  let updateTargetCol: 'id' | 'hn' = 'id';
  let updateTargetVal = patientId;

  const exec = async (payload: Record<string, unknown>) =>
    (activeMode === 'insert'
      ? await db.from('patients').insert(payload)
      : await db.from('patients').update(payload).eq(updateTargetCol, updateTargetVal!)) as
      | { error?: { code?: string; message?: string } | null }
      | undefined;

  const legacyOptionalCols = new Set([
    'biometric_updated_at',
    'master_embedding',
    'angle_embeddings',
    'face_embedding',
    'biometric_data',
    'gender',
    'care_group',
    'affected_side',
    'motor_assessment_score',
    'adl_dressing_score',
    'max_safe_rom_deg',
    'universal_health_link_code',
    'assigned_pt_id',
    'delegated_to_pt_id',
    'delegation_note',
    'updated_at',
  ]);
  let missingColStrips = 0;
  let lastErrorMessage = 'patients_write_failed';
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      const res = await exec(working);
      if (!res?.error) return { ok: true };
      lastErrorMessage = res.error.message || String(res.error.code ?? 'patients_write_error');
      if (
        activeMode === 'insert' &&
        isPgDuplicateKeyError(res.error) &&
        typeof working.hn === 'string' &&
        working.hn
      ) {
        activeMode = 'update';
        updateTargetCol = 'hn';
        updateTargetVal = working.hn;
        delete working.id;
        continue;
      }
      const missingCol =
        recordUnsupportedColumn('patients', res.error) ?? parsePostgrestMissingCol(res.error);
      if (missingCol && missingCol !== 'history' && missingCol !== 'hn') {
        if (missingCol in working) {
          delete working[missingCol];
          missingColStrips += 1;
          // After 4 individual missing-column discoveries on a cold isolate, batch-strip any
          // remaining unmigrated legacy optional columns (while preserving `history`,
          // `face_biometric_status`, `face_frames_count`, and `face_image_url`) so cold writes
          // complete in <= 5 round-trips instead of 14.
          if (missingColStrips >= 4) {
            for (const optCol of legacyOptionalCols) {
              if (optCol in working && optCol !== 'assigned_pt_id') {
                delete working[optCol];
              }
            }
          }
          continue;
        }
      }
      if (isPgVectorDimensionOrTypeMismatch(res.error)) {
        let fixed = false;
        for (const col of [
          'master_embedding',
          'angle_embeddings',
          'face_embedding',
          'biometric_data',
          'assigned_pt_id',
          'delegated_to_pt_id',
        ] as const) {
          if (col in working && working[col] !== null) {
            if (col === 'assigned_pt_id' || col === 'delegated_to_pt_id') {
              working[col] = null;
            } else {
              markUnsupportedColumnForTable('patients', col);
              delete working[col];
            }
            fixed = true;
          }
        }
        if (fixed) continue;
      }
      let strippedAny = false;
      for (const optCol of legacyOptionalCols) {
        if (optCol in working) {
          delete working[optCol];
          strippedAny = true;
        }
      }
      if (strippedAny) continue;
      return { ok: false, errorMessage: lastErrorMessage };
    } catch (err) {
      return { ok: false, errorMessage: err instanceof Error ? err.message : String(err) };
    }
  }
  return { ok: false, errorMessage: lastErrorMessage };
}

/** Inserts an enrollment audit row safely with UUID-validated `enrolled_by` and `shot_count: 10` compat fallback. */
async function insertFaceEnrollmentWithCompatShotCount(
  db: SupabaseClient,
  payload: {
    patient_id: string;
    shot_count: number;
    liveness_verified: boolean;
    enrolled_by: string | null;
  },
): Promise<void> {
  const safePid = toSafeUuidOrNull(payload.patient_id);
  if (!safePid) return;
  const cleanPayload = {
    patient_id: safePid,
    shot_count: payload.shot_count,
    liveness_verified: payload.liveness_verified,
    enrolled_by: toSafeUuidOrNull(payload.enrolled_by),
  };
  try {
    const res = (await db.from('face_enrollments').insert(cleanPayload)) as { error?: unknown } | undefined;
    if (res?.error && cleanPayload.shot_count !== 10) {
      await db.from('face_enrollments').insert({ ...cleanPayload, shot_count: 10 });
    }
  } catch {
    // Best-effort audit record
  }
}

let patientFacesBucketReady = false;

/** Uploads a base64 face snapshot into Supabase Storage and falls back cleanly on offline/errors. */
async function uploadFaceImageIfNeeded(
  supabase: SupabaseClient | null,
  patientId: string,
  rawUrl: string | undefined,
  tag = 'main',
): Promise<string | undefined> {
  if (!supabase || !rawUrl || !rawUrl.startsWith('data:image/')) {
    return rawUrl;
  }
  const match = rawUrl.match(/^data:image\/([a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) return rawUrl;
  const rawSubtype = match[1].toLowerCase();
  const ext = rawSubtype === 'jpeg' ? 'jpg' : rawSubtype.replace(/[^a-z0-9]/g, '') || 'jpg';
  const contentType = `image/${rawSubtype}`;
  const safeTag = tag.replace(/[^a-zA-Z0-9_-]/g, '') || 'main';
  try {
    const binary = globalThis.atob(match[2]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const objectPath = `patients/${patientId}-${safeTag}-${Date.now()}.${ext}`;
    let uploadRes = await supabase.storage
      .from('patient-faces')
      .upload(objectPath, bytes, { contentType, upsert: true });
    if (uploadRes.error && !patientFacesBucketReady) {
      const msgLower = String(uploadRes.error.message ?? '').toLowerCase();
      if (msgLower.includes('not found') || msgLower.includes('bucket')) {
        await supabase.storage.createBucket('patient-faces', { public: true }).catch(() => {});
        patientFacesBucketReady = true;
        uploadRes = await supabase.storage
          .from('patient-faces')
          .upload(objectPath, bytes, { contentType, upsert: true });
      }
    }
    if (uploadRes.error) return rawUrl;
    patientFacesBucketReady = true;
    const { data } = supabase.storage.from('patient-faces').getPublicUrl(objectPath);
    return data?.publicUrl || rawUrl;
  } catch {
    return rawUrl;
  }
}

/**
 * Uploads a staff member's uploaded base64 profile photo (`data:image/jpeg;base64,...`, PNG, WebP)
 * into Supabase Storage (`patient-faces/staff-avatars/...`) and returns a permanent public HTTPS URL
 * so all devices render the updated profile photo without hitting the DB base64 size cap.
 * Compact SVG presets (`data:image/svg+xml;utf8,...`) and existing HTTPS URLs are preserved cleanly.
 */
async function uploadStaffAvatarIfNeeded(
  supabase: SupabaseClient | null,
  userId: string,
  rawUrl: string | undefined,
): Promise<string | undefined> {
  if (!supabase || !rawUrl) return rawUrl;
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith('data:image/')) return trimmed;
  const match = trimmed.match(/^data:image\/([a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) return trimmed;
  if (!supabase.storage || typeof supabase.storage.from !== 'function' || isSupabaseCircuitOpen(supabase)) {
    return trimmed;
  }
  const rawSubtype = match[1].toLowerCase();
  const ext = rawSubtype === 'jpeg' ? 'jpg' : rawSubtype.replace(/[^a-z0-9]/g, '') || 'jpg';
  const contentType = `image/${rawSubtype}`;
  const safeUserId = userId.replace(/[^a-zA-Z0-9_-]/g, '') || 'staff';
  let timerId: ReturnType<typeof setTimeout> | undefined;
  try {
    const runUpload = async (): Promise<string> => {
      const binary = globalThis.atob(match[2]);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      const objectPath = `staff-avatars/${safeUserId}-${Date.now()}.${ext}`;
      let uploadRes = await supabase.storage
        .from(STAFF_PROFILE_STORAGE_BUCKET)
        .upload(objectPath, bytes, { contentType, upsert: true, cacheControl: '31536000' });
      if (uploadRes.error && !patientFacesBucketReady) {
        const msgLower = String(uploadRes.error.message ?? '').toLowerCase();
        if (
          (msgLower.includes('not found') || msgLower.includes('bucket')) &&
          typeof supabase.storage.createBucket === 'function'
        ) {
          await supabase.storage.createBucket(STAFF_PROFILE_STORAGE_BUCKET, { public: true }).catch(() => {});
          patientFacesBucketReady = true;
          uploadRes = await supabase.storage
            .from(STAFF_PROFILE_STORAGE_BUCKET)
            .upload(objectPath, bytes, { contentType, upsert: true, cacheControl: '31536000' });
        }
      }
      if (uploadRes.error) return trimmed;
      patientFacesBucketReady = true;
      const { data } = supabase.storage.from(STAFF_PROFILE_STORAGE_BUCKET).getPublicUrl(objectPath);
      return data?.publicUrl || trimmed;
    };
    return await Promise.race([
      runUpload(),
      new Promise<string>((resolve) => {
        timerId = setTimeout(() => resolve(trimmed), 4000);
      }),
    ]);
  } catch {
    return trimmed;
  } finally {
    if (timerId !== undefined) clearTimeout(timerId);
  }
}

async function uploadMultiAngleFaceBundle(
  supabase: SupabaseClient | null,
  patientId: string,
  input: {
    faceImageUrl?: string;
    angleImageUrls?: unknown;
    faceImageUrls?: unknown;
  },
): Promise<{
  primaryFaceImageUrl?: string;
  angleImageUrls?: Partial<Record<FaceAngleKey, string>>;
  faceImageUrls?: string[];
}> {
  const cleanAngles = normalizeAngleUrlMap(input.angleImageUrls);
  const localOnlyBundle = () => {
    const extraRaw = Array.isArray(input.faceImageUrls)
      ? input.faceImageUrls.filter((u): u is string => typeof u === 'string' && u.length > 0)
      : [];
    const combined = Array.from(
      new Set(
        [
          input.faceImageUrl,
          ...FACE_ANGLE_KEYS.map((k) => cleanAngles?.[k]),
          ...extraRaw,
        ].filter((u): u is string => typeof u === 'string' && u.length > 0),
      ),
    );
    return {
      primaryFaceImageUrl: input.faceImageUrl ?? cleanAngles?.center ?? combined[0],
      angleImageUrls: cleanAngles,
      faceImageUrls: combined.length > 0 ? combined : undefined,
    };
  };
  if (!supabase || isSupabaseCircuitOpen(supabase)) {
    return localOnlyBundle();
  }
  const runAll = async () => {
    const angleEntries = await Promise.all(
      FACE_ANGLE_KEYS.map(async (key) => {
        const raw = cleanAngles?.[key];
        if (!raw) return [key, undefined] as const;
        const uploaded = await uploadFaceImageIfNeeded(supabase, patientId, raw, key);
        return [key, uploaded] as const;
      }),
    );

    const storedAngleUrls: Partial<Record<FaceAngleKey, string>> = {};
    for (const [key, url] of angleEntries) {
      if (url) storedAngleUrls[key] = url;
    }

    const hasMultipleAngles = Object.keys(storedAngleUrls).length > 1;
    const storedPrimary = input.faceImageUrl
      ? await uploadFaceImageIfNeeded(
          supabase,
          patientId,
          input.faceImageUrl,
          hasMultipleAngles ? 'composite-5angles' : 'main',
        )
      : storedAngleUrls.center;

    const extraUrls: string[] = [];
    if (Array.isArray(input.faceImageUrls)) {
      const seenInputs = new Set<string>(
        [
          input.faceImageUrl ?? '',
          ...FACE_ANGLE_KEYS.map((k) => cleanAngles?.[k] ?? ''),
        ].filter(Boolean),
      );
      for (let i = 0; i < input.faceImageUrls.length; i += 1) {
        const raw = input.faceImageUrls[i];
        if (typeof raw !== 'string' || !raw || seenInputs.has(raw)) continue;
        const uploaded = await uploadFaceImageIfNeeded(supabase, patientId, raw, `extra-${i + 1}`);
        if (uploaded) extraUrls.push(uploaded);
      }
    }

    const combinedUrls = Array.from(
      new Set(
        [
          storedPrimary,
          ...FACE_ANGLE_KEYS.map((k) => storedAngleUrls[k]),
          ...extraUrls,
        ].filter((u): u is string => typeof u === 'string' && u.length > 0),
      ),
    );

    return {
      primaryFaceImageUrl: storedPrimary ?? combinedUrls[0],
      angleImageUrls: Object.keys(storedAngleUrls).length > 0 ? storedAngleUrls : undefined,
      faceImageUrls: combinedUrls.length > 0 ? combinedUrls : undefined,
    };
  };

  let timerId: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      runAll(),
      new Promise<{
        primaryFaceImageUrl?: string;
        angleImageUrls?: Partial<Record<FaceAngleKey, string>>;
        faceImageUrls?: string[];
      }>((resolve) => {
        timerId = setTimeout(
          () =>
            resolve({
              primaryFaceImageUrl: input.faceImageUrl ?? cleanAngles?.center,
              angleImageUrls: cleanAngles,
              faceImageUrls: Array.isArray(input.faceImageUrls)
                ? input.faceImageUrls.filter((u): u is string => typeof u === 'string' && u.length > 0)
                : undefined,
            }),
          1400,
        );
      }),
    ]);
  } finally {
    if (timerId !== undefined) clearTimeout(timerId);
  }
}

function sortNewestFirst<T extends { createdAt: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));
}

function publicUser(u: StoredUserAccount): UserAccount {
  const { passwordHash: _omit, ...rest } = u;
  return rest;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'Content-Type, Authorization, X-Staff-Token, x-device-id',
      'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    },
  });
}

function decodePathSegment(raw: string | undefined | null): string {
  const clean = (raw ?? '').trim();
  if (!clean) return '';
  try {
    return decodeURIComponent(clean).trim();
  } catch {
    return clean;
  }
}

async function resolveDeleteTargetKey(
  request: Request,
  reqUrl: URL,
  pathSegment?: string,
  queryKeys: readonly string[] = ['id', 'userId', 'patientId', 'username', 'email', 'hn'],
): Promise<string> {
  const fromPath = decodePathSegment(pathSegment);
  if (fromPath) return fromPath;
  for (const key of queryKeys) {
    const val = decodePathSegment(reqUrl.searchParams.get(key));
    if (val) return val;
  }
  const body = await readJsonBody<Record<string, unknown>>(request);
  if (body && typeof body === 'object') {
    for (const key of queryKeys) {
      const val = body[key];
      if (typeof val === 'string' && val.trim()) {
        return val.trim();
      }
    }
  }
  return '';
}

async function readJsonBody<T = Record<string, unknown>>(request: Request): Promise<T | null> {
  try {
    return (await request.json()) as T;
  } catch {
    return null;
  }
}

/**
 * Full-parity edge/cloud API router for Cloudflare Workers & Supabase delegation.
 * Mirrors every route, RBAC rule, biometric gate, and clinical guard in apps/api/src/app.ts.
 */
function normalizeInitialRehabSchedules(
  rawSchedules: unknown,
  patientId: string,
  assignedPtId: string,
): RehabScheduleItem[] {
  if (!Array.isArray(rawSchedules)) return [];
  const validStatuses = new Set<RehabScheduleItem['status']>(['ACTIVE', 'REST', 'COMPLETED', 'MISSED']);
  const out: RehabScheduleItem[] = [];
  rawSchedules.forEach((raw, idx) => {
    if (!raw || typeof raw !== 'object') return;
    const item = raw as Record<string, unknown>;
    const scheduledDate = typeof item.scheduledDate === 'string' ? item.scheduledDate.trim() : '';
    if (!scheduledDate) return;
    const rawStatus = typeof item.status === 'string' ? (item.status as RehabScheduleItem['status']) : 'ACTIVE';
    const status = validStatuses.has(rawStatus) ? rawStatus : 'ACTIVE';
    const sets = typeof item.sets === 'number' && Number.isFinite(item.sets) ? Math.max(1, Math.round(item.sets)) : 3;
    const reps = typeof item.reps === 'number' && Number.isFinite(item.reps) ? Math.max(1, Math.round(item.reps)) : 10;
    const rawExerciseId =
      typeof item.effectiveCode === 'string' && item.effectiveCode.trim()
        ? item.effectiveCode.trim()
        : typeof item.effective_code === 'string' && item.effective_code.trim()
          ? item.effective_code.trim()
          : typeof item.exerciseId === 'string' && item.exerciseId.trim()
            ? item.exerciseId.trim()
            : typeof item.exercise_code === 'string' && item.exercise_code.trim()
              ? item.exercise_code.trim()
              : undefined;
    const rawSide = typeof item.side === 'string' ? item.side : undefined;
    const rawCodeField =
      typeof item.exerciseCode === 'string' && item.exerciseCode.trim()
        ? item.exerciseCode.trim()
        : typeof item.exercise_code === 'string' && item.exercise_code.trim()
          ? item.exercise_code.trim()
          : undefined;
    const isMinigameEntry = rawExerciseId
      ? /minigame|cognitive-card-game|\bcard\b/i.test(rawExerciseId)
      : Boolean(typeof item.modpackId === 'string' && item.modpackId.trim());
    const parsedEx = rawExerciseId && !isMinigameEntry ? parseExerciseCodeAndSide(rawExerciseId, rawSide) : null;
    const rawMgCount =
      typeof item.minigameQuestionCount === 'number' && Number.isFinite(item.minigameQuestionCount)
        ? item.minigameQuestionCount
        : typeof item.minigame_question_count === 'number' && Number.isFinite(item.minigame_question_count)
          ? item.minigame_question_count
          : undefined;
    out.push({
      id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `sched-${Date.now()}-${idx + 1}`,
      patientId,
      ptId: typeof item.ptId === 'string' && item.ptId.trim() ? item.ptId.trim() : assignedPtId,
      exerciseId: rawExerciseId,
      ...(parsedEx ? { exerciseCode: rawCodeField || parsedEx.baseCode, side: parsedEx.side, effectiveCode: rawExerciseId || parsedEx.effectiveCode } : {}),
      modpackId: typeof item.modpackId === 'string' && item.modpackId.trim() ? item.modpackId.trim() : undefined,
      ...(rawMgCount !== undefined ? { minigameQuestionCount: clampMinigameQuestionCount(rawMgCount) } : {}),
      scheduledDate,
      sets,
      reps,
      status,
      notes: typeof item.notes === 'string' ? item.notes : undefined,
    });
  });
  return out.sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate));
}

function isUsableSupabaseKey(raw?: string): boolean {
  const clean = (raw ?? '').trim();
  if (clean.length < 20) return false;
  const lower = clean.toLowerCase();
  if (
    lower.includes('placeholder') ||
    lower.includes('your-') ||
    lower.includes('your_') ||
    lower.includes('dummy') ||
    lower.includes('example') ||
    lower.includes('changeme')
  ) {
    return false;
  }
  return true;
}

function createBoundedSupabaseFetch(
  timeoutMs = 1500,
  primaryKey = '',
  anonFallbackKey = '',
  customFetch?: typeof fetch,
  circuitHook?: { isOpen: () => boolean; trip: (reason: string) => void },
): typeof fetch {
  const runOnce = async (
    input: RequestInfo | URL,
    init: RequestInit | undefined,
    overrideKey?: string,
  ): Promise<Response> => {
    const transportFetch = customFetch ?? globalThis.fetch;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const parentSignal = init?.signal;
    const onParentAbort = () => controller.abort();
    if (parentSignal) {
      if (parentSignal.aborted) {
        controller.abort();
      } else {
        parentSignal.addEventListener('abort', onParentAbort, { once: true });
      }
    }
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    const effectiveKey = overrideKey || primaryKey;
    if (effectiveKey) {
      if (overrideKey || !headers.has('apikey')) {
        headers.set('apikey', effectiveKey);
      }
      if (overrideKey || !headers.has('authorization')) {
        headers.set('authorization', `Bearer ${effectiveKey}`);
      }
    }
    try {
      return await transportFetch(input, { ...init, headers, signal: controller.signal });
    } finally {
      clearTimeout(timer);
      if (parentSignal) {
        parentSignal.removeEventListener('abort', onParentAbort);
      }
    }
  };

  let consecutiveServerErrors = 0;

  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (circuitHook?.isOpen()) {
      // Return HTTP 502 (not 503/520) so @supabase/postgrest-js fetchWithRetry fails fast in 0ms
      // instead of sleeping 1s+2s+4s=7s retrying against an intentionally open circuit breaker.
      return new Response(
        JSON.stringify({
          code: 'SUPABASE_CIRCUIT_OPEN',
          message: 'Supabase circuit breaker active (memory-only mode)',
        }),
        { status: 502, headers: { 'Content-Type': 'application/json' } },
      );
    }
    try {
      const urlStr =
        typeof input === 'string'
          ? input
          : typeof URL !== 'undefined' && input instanceof URL
            ? input.toString()
            : typeof (input as { url?: unknown })?.url === 'string'
              ? String((input as { url: string }).url)
              : '';
      const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
      const isIdempotentRead = method === 'GET' || method === 'HEAD';
      const isAuthEndpoint = urlStr.includes('/auth/v1/');
      let effectiveKey: string | undefined;
      let res = await runOnce(input, init);
      if (!isAuthEndpoint && res.status === 401 && anonFallbackKey && anonFallbackKey !== primaryKey) {
        effectiveKey = anonFallbackKey;
        res = await runOnce(input, init, effectiveKey);
      }
      // Fast single retry (150ms) on transient 503/520 for idempotent reads so cold Supabase wakeups
      // recover immediately instead of tripping the circuit breaker and triggering a 7s postgrest-js backoff loop.
      if (isIdempotentRead && (res.status === 503 || res.status === 520)) {
        await res.text().catch(() => {});
        await new Promise((resolve) => setTimeout(resolve, 150));
        res = await runOnce(input, init, effectiveKey);
      }
      const isUpstreamOutageStatus =
        (!isAuthEndpoint && res.status === 401) ||
        res.status === 502 ||
        res.status === 503 ||
        res.status === 504 ||
        res.status === 520 ||
        res.status === 522 ||
        res.status === 524 ||
        res.status === 544;
      if (isUpstreamOutageStatus) {
        consecutiveServerErrors += 1;
        circuitHook?.trip(`supabase_http_${res.status}`);
        // Translate terminal 503/520 on idempotent reads to 502 so postgrest-js fetchWithRetry does not
        // hang for 7+ seconds retrying against the newly tripped circuit breaker.
        if (isIdempotentRead && (res.status === 503 || res.status === 520)) {
          const bodyText = await res.text().catch(() => '');
          return new Response(
            bodyText || JSON.stringify({ code: `SUPABASE_HTTP_${res.status}`, message: `Supabase HTTP ${res.status}` }),
            {
              status: 502,
              headers: { 'Content-Type': res.headers.get('content-type') || 'application/json' },
            },
          );
        }
      } else if (res.status === 500) {
        consecutiveServerErrors += 1;
        if (consecutiveServerErrors >= 3) {
          circuitHook?.trip('supabase_http_500_consecutive');
        }
      } else {
        consecutiveServerErrors = 0;
      }
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      consecutiveServerErrors += 1;
      circuitHook?.trip(`supabase_fetch_error:${msg}`);
      return new Response(
        JSON.stringify({
          code: 'SUPABASE_FETCH_TIMEOUT',
          message: msg || 'Supabase request failed or timed out',
        }),
        { status: 544, headers: { 'Content-Type': 'application/json' } },
      );
    }
  };
}

export function createCloudRouter(config: CloudClientConfig = {}) {
  const url = (config.supabaseUrl || '').trim();
  const resolvedServiceKey = isUsableSupabaseKey(config.supabaseServiceKey)
    ? config.supabaseServiceKey!.trim()
    : '';
  const resolvedAnonKey =
    [config.supabaseAnonKey, config.viteSupabaseAnonKey].find(isUsableSupabaseKey)?.trim() ?? '';
  const key = resolvedServiceKey || resolvedAnonKey;
  const anonFallbackKey = resolvedAnonKey && resolvedAnonKey !== key ? resolvedAnonKey : '';
  const resolvedAppEnv = (
    config.appEnv ??
    (typeof process !== 'undefined' ? process.env?.APP_ENV : '') ??
    ''
  )
    .trim()
    .toLowerCase();
  const isProductionEnv = resolvedAppEnv === 'production';
  const explicitAuthSecret = (
    config.authTokenSecret ??
    (typeof process !== 'undefined' ? process.env?.AUTH_TOKEN_SECRET : '') ??
    ''
  ).trim();
  const tokenSecret = isProductionEnv
    ? explicitAuthSecret || resolvedServiceKey || randomHex(32)
    : explicitAuthSecret ||
      resolvedServiceKey ||
      resolvedAnonKey ||
      'drtechcares-clinical-edge-token-secret-2026';
  const circuitHook = {
    isOpen: () => false,
    trip: (_reason: string) => {},
  };
  const supabase: SupabaseClient | null =
    url && key
      ? createClient(url, key, {
          auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
          global: {
            fetch: createBoundedSupabaseFetch(
              8500,
              key,
              anonFallbackKey,
              config.customSupabaseFetch,
              circuitHook,
            ),
          },
        })
      : null;
  if (supabase) {
    circuitHook.isOpen = () => isSupabaseCircuitOpen(supabase);
    circuitHook.trip = (reason: string) => markSupabaseDown(reason, supabase);
  }
  const allowPlainPasswords = !(isProductionEnv && Boolean(supabase));
  const state = createInitialState(Boolean(supabase));
  const MAX_ACTIVE_SESSIONS = 500;
  const pushActiveSession = (row: ActiveSessionRecord): void => {
    state.active_sessions.unshift(row);
    if (state.active_sessions.length > MAX_ACTIVE_SESSIONS) {
      state.active_sessions.length = MAX_ACTIVE_SESSIONS;
    }
  };

  let hydrated = false;
  let lastHydratedAt = 0;
  let lastLiveBioHydratedAt = 0;
  let lastStaffCallsHydratedAt = 0;
  let lastBiometricStatsCache: { at: number; payload: BiometricLibraryStatsResponse } | null = null;
  const FULL_STATE_REHYDRATE_TTL_MS = Math.max(HYDRATE_TTL_MS, 600_000);
  const LIVE_BIO_REFRESH_MS = 300_000;
  const STATS_CACHE_TTL_MS = 45_000;
  const DUPLICATE_CHECK_REFRESH_MS = 2000;
  const HNSW_RETRY_COOLDOWN_MS = 300_000;
  const HNSW_STATS_TTL_MS = 20_000;
  const RUST_TOPK_ACTIVATION_THRESHOLD = 24;
  const UUID_STRICT_RE_LOCAL =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  let biometricStateRevision = 1;
  let hnsw1024RpcAvailable: boolean | null = null;
  let hnsw1024RetryAfterMs = 0;
  let hnswStatsCache: {
    at: number;
    totalActivePatients: number;
    compatible1024Count: number;
    hnswVectorRows: number;
  } | null = null;

  let rustTopKCache: {
    fingerprint: string;
    dim: number;
    index: EdgeRustTopKVectorIndex;
    compatibleCount: number;
    versionMismatchCount: number;
  } | null = null;

  const disposeRustTopKCache = () => {
    if (rustTopKCache) {
      rustTopKCache.index.dispose();
      rustTopKCache = null;
    }
  };

  const invalidateBiometricCaches = () => {
    lastLiveBioHydratedAt = 0;
    lastBiometricStatsCache = null;
    hnswStatsCache = null;
    biometricStateRevision += 1;
    disposeRustTopKCache();
  };

  /**
   * Loads a single patient row directly from Supabase by primary key (`id`) and merges it into
   * `state.patients`. Used by write endpoints (`PUT /api/patients/:id`, `/api/schedules`) when a
   * warm Cloudflare Worker isolate has not yet hydrated a newly registered patient.
   */
  const loadSinglePatientFromSupabaseById = async (
    patientId: string,
    timeoutMs = 3000,
  ): Promise<PatientRecord | null> => {
    const pid = patientId.trim();
    if (!pid || !supabase || isSupabaseCircuitOpen(supabase)) {
      return null;
    }
    let loadTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      const res = (await Promise.race([
        selectExplicitWithFallback(
          'patients',
          (cols) => supabase.from('patients').select(cols).eq('id', pid) as PromiseLike<unknown>,
          PATIENTS_DIRECTORY_EGRESS_SAFE_COLS,
          PATIENTS_MINIMAL_SAFE_COLS,
          1,
        ),
        new Promise<null>((resolve) => {
          loadTimer = setTimeout(() => resolve(null), timeoutMs);
        }),
      ])) as { data?: Record<string, unknown>[] | null; error?: unknown } | null | undefined;
      if (!res || res.error || !Array.isArray(res.data) || !res.data[0]) {
        return null;
      }
      const row = res.data[0];
      const regLo = String(row.registration_status ?? '').trim().toLowerCase();
      if (
        Boolean(row.deleted_at) ||
        regLo === 'deleted' ||
        regLo === 'archived' ||
        regLo === 'rejected' ||
        regLo === 'inactive'
      ) {
        return null;
      }
      const prev = state.patients.find((p) => p.id === pid) ?? null;
      const inspected = inspectPatientRecordHydration(row, {
        prevPatient: prev,
        requireRealVectorsForVerified: false,
        applyClinicalDefaults: true,
      });
      const hydratedPatient = inspected.patient;
      if (prev) {
        Object.assign(prev, hydratedPatient);
        return prev;
      }
      state.patients.push(hydratedPatient);
      return hydratedPatient;
    } catch {
      return null;
    } finally {
      if (loadTimer !== undefined) clearTimeout(loadTimer);
    }
  };

  /**
   * Always fetches the matched patient's latest calendar schedules (`patients.history->rehabSchedules`
   * + `next_appointment_date`), weekly course (`patient_courses`), and recent sessions (`rehab_sessions`)
   * directly from Supabase via indexed single-patient queries before returning a Kiosk Face/PIN login
   * response. Prevents stale 5-minute Worker isolate caches and HNSW candidate rows from hiding newly
   * prescribed calendar courses added by a doctor in another Worker isolate or tab.
   */
  const hydrateMatchedPatientLiveSchedule = async (
    targetPatient: PatientRecord,
    timeoutMs = 2400,
  ): Promise<{
    course: PatientCourseRecord | null;
    sessions: RehabSessionRecord[];
  }> => {
    const pid = targetPatient.id;
    let course = state.patient_courses.find((c) => c.patientId === pid) ?? null;
    let patientSessions = state.rehab_sessions.filter((s) => s.patientId === pid);
    if (!supabase || isSupabaseCircuitOpen(supabase)) {
      return { course, sessions: patientSessions };
    }
    let schedTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      const singleFetch = Promise.allSettled([
        selectExplicitWithFallback(
          'patients',
          (cols) => supabase.from('patients').select(cols).eq('id', pid) as PromiseLike<unknown>,
          'id,next_appointment_date,rehabSchedules:history->rehabSchedules,careGroup:history->>careGroup,affectedSide:history->>affectedSide,motorAssessmentScore:history->motorAssessmentScore,adlDressingScore:history->adlDressingScore,maxSafeRomDeg:history->maxSafeRomDeg,universalHealthLinkCode:history->>universalHealthLinkCode',
          'id,next_appointment_date,history',
          1,
        ),
        supabase
          .from('patient_courses')
          .select('id,patient_id,title,weekly_schedule,cognitive_modpack_id,updated_at')
          .eq('patient_id', pid)
          .limit(1),
        supabase
          .from('rehab_sessions')
          .select('id,patient_id,exercise_id,completed_sets,completed_reps,accuracy_percent,max_rom_deg,pain_stop_triggered,kinematics_replay,minigame_score,created_at')
          .eq('patient_id', pid)
          .order('created_at', { ascending: false })
          .limit(20),
      ]);
      const resTuple = await Promise.race([
        singleFetch,
        new Promise<null>((resolve) => {
          schedTimer = setTimeout(() => resolve(null), timeoutMs);
        }),
      ]);
      if (Array.isArray(resTuple)) {
        const [pRes, cRes, sRes] = resTuple;
        if (pRes.status === 'fulfilled') {
          const pVal = pRes.value as { data?: Record<string, unknown>[] | null; error?: unknown } | undefined;
          const pRow = !pVal?.error && Array.isArray(pVal?.data) ? pVal.data[0] : null;
          if (pRow) {
            const pHist =
              pRow.history && typeof pRow.history === 'object'
                ? (pRow.history as Record<string, unknown>)
                : null;
            const rawFreshSchedules = Array.isArray(pRow.rehabSchedules)
              ? (pRow.rehabSchedules as RehabScheduleItem[])
              : Array.isArray(pHist?.rehabSchedules)
                ? (pHist.rehabSchedules as RehabScheduleItem[])
                : null;
            const statePatient = state.patients.find((p) => p.id === pid) ?? null;
            const applyPatientUpdate = (target: PatientRecord) => {
              if (rawFreshSchedules !== null) {
                target.rehabSchedules = sanitizeAccidentalDefaultKneePrefix(rawFreshSchedules);
              }
              if (typeof pRow.next_appointment_date === 'string') {
                target.nextAppointmentDate = pRow.next_appointment_date;
              }
              const freshCareGroup =
                typeof pRow.careGroup === 'string' && pRow.careGroup
                  ? (pRow.careGroup as ElderlyCareGroup)
                  : typeof pHist?.careGroup === 'string' && pHist.careGroup
                    ? (pHist.careGroup as ElderlyCareGroup)
                    : null;
              if (freshCareGroup) target.careGroup = freshCareGroup;
              const freshAffectedSide =
                typeof pRow.affectedSide === 'string' && pRow.affectedSide
                  ? (pRow.affectedSide as AffectedSide)
                  : typeof pHist?.affectedSide === 'string' && pHist.affectedSide
                    ? (pHist.affectedSide as AffectedSide)
                    : null;
              if (freshAffectedSide) target.affectedSide = freshAffectedSide;
              if (typeof pRow.motorAssessmentScore === 'number') {
                target.motorAssessmentScore = pRow.motorAssessmentScore;
              } else if (typeof pHist?.motorAssessmentScore === 'number') {
                target.motorAssessmentScore = pHist.motorAssessmentScore;
              }
              if (typeof pRow.adlDressingScore === 'number') {
                target.adlDressingScore = pRow.adlDressingScore;
              } else if (typeof pHist?.adlDressingScore === 'number') {
                target.adlDressingScore = pHist.adlDressingScore;
              }
              if (typeof pRow.maxSafeRomDeg === 'number') {
                target.maxSafeRomDeg = pRow.maxSafeRomDeg;
              } else if (typeof pHist?.maxSafeRomDeg === 'number') {
                target.maxSafeRomDeg = pHist.maxSafeRomDeg;
              }
              const freshLinkCode =
                typeof pRow.universalHealthLinkCode === 'string' && pRow.universalHealthLinkCode
                  ? pRow.universalHealthLinkCode
                  : typeof pHist?.universalHealthLinkCode === 'string' && pHist.universalHealthLinkCode
                    ? pHist.universalHealthLinkCode
                    : null;
              if (freshLinkCode) target.universalHealthLinkCode = freshLinkCode;
            };
            applyPatientUpdate(targetPatient);
            if (statePatient && statePatient !== targetPatient) {
              applyPatientUpdate(statePatient);
            }
          }
        }

        if (cRes.status === 'fulfilled' && !cRes.value.error && Array.isArray(cRes.value.data)) {
          if (cRes.value.data[0]) {
            const r = cRes.value.data[0] as Record<string, unknown>;
            course = {
              id: String(r.id),
              patientId: String(r.patient_id),
              title: String(r.title ?? ''),
              weeklySchedule: Array.isArray(r.weekly_schedule) ? (r.weekly_schedule as DailyScheduleDay[]) : [],
              cognitiveModpackId: String(r.cognitive_modpack_id ?? 'modpack-core-99'),
              updatedAt: String(r.updated_at ?? new Date().toISOString()),
            };
            state.patient_courses = [
              ...state.patient_courses.filter((c) => c.patientId !== pid),
              course,
            ];
          }
        }

        if (sRes.status === 'fulfilled' && !sRes.value.error && Array.isArray(sRes.value.data)) {
          const dbSessions: RehabSessionRecord[] = (sRes.value.data as Record<string, unknown>[]).map((s) => {
            const exId = String(s.exercise_id ?? '');
            const hasMinigameScore = s.minigame_score !== null && s.minigame_score !== undefined;
            const isMinigame = hasMinigameScore || /minigame|cognitive-card-game|\bcard\b/i.test(exId);
            return {
              id: String(s.id),
              patientId: String(s.patient_id),
              activityType: (isMinigame ? 'minigame' : 'physio_exercise') as 'minigame' | 'physio_exercise',
              exerciseId: exId,
              exerciseName: isMinigame ? 'มินิเกมฝึกสมอง (การ์ดกายภาพ)' : exId,
              completedSets: Number(s.completed_sets ?? 0),
              completedReps: Number(s.completed_reps ?? 0),
              accuracyPercent: Number(s.accuracy_percent ?? 0),
              maxRomDeg: Number(s.max_rom_deg ?? 0),
              painStopTriggered: Boolean(s.pain_stop_triggered),
              aiFeedback: '',
              kinematicsReplay: [],
              minigameScore: hasMinigameScore
                ? (s.minigame_score as RehabSessionRecord['minigameScore'])
                : undefined,
              createdAt: String(s.created_at ?? new Date().toISOString()),
            };
          });
          if (dbSessions.length > 0) {
            const seenIds = new Set(dbSessions.map((s) => s.id));
            const memExtras = patientSessions.filter((s) => !seenIds.has(s.id));
            patientSessions = [...dbSessions, ...memExtras].sort((a, b) =>
              String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')),
            );
          }
        }
      }
    } catch {
      // Best-effort live schedule hydrate for matched patient
    } finally {
      if (schedTimer !== undefined) clearTimeout(schedTimer);
    }
    return { course, sessions: patientSessions };
  };

  const formatPgVectorLiteral = (vec: readonly number[]): string => {
    let out = '[';
    for (let i = 0; i < vec.length; i += 1) {
      if (i > 0) out += ',';
      const v = vec[i];
      out += Number.isFinite(v) ? v.toFixed(6) : '0';
    }
    out += ']';
    return out;
  };

  const parseHnswRpcPatientRow = (row: Record<string, unknown>, expectedDim: number): PatientRecord | null => {
    const id = typeof row.patient_id === 'string' ? row.patient_id.trim() : '';
    if (!id) return null;
    const master = parseEmbeddingVector(row.master_embedding);
    if (!master || master.length !== expectedDim) return null;
    const rawAngles =
      row.angle_embeddings && typeof row.angle_embeddings === 'object'
        ? (row.angle_embeddings as Record<string, unknown>)
        : {};
    const parseAngle = (k: FacePoseZone5): number[] | undefined => {
      const v = parseEmbeddingVector(rawAngles[k]);
      return v && v.length === expectedDim ? v : undefined;
    };
    const rawExemplars = Array.isArray(row.exemplar_embeddings) ? row.exemplar_embeddings : [];
    const exemplars: number[][] = [];
    for (const item of rawExemplars) {
      const v = parseEmbeddingVector(item);
      if (v && v.length === expectedDim) exemplars.push(v);
    }
    const geom =
      row.geometric_ratios && typeof row.geometric_ratios === 'object'
        ? (row.geometric_ratios as GeometricAnthropometricRatios)
        : undefined;

    return {
      id,
      hn: typeof row.hn === 'string' ? row.hn : '',
      fullName: typeof row.full_name === 'string' ? row.full_name : '',
      age: Number.isFinite(Number(row.age)) ? Number(row.age) : 0,
      phone: typeof row.phone === 'string' ? row.phone : '',
      diagnosis: typeof row.diagnosis === 'string' ? row.diagnosis : '',
      assignedPtId: typeof row.assigned_pt_id === 'string' ? row.assigned_pt_id : '',
      delegatedToPtId: null,
      delegationNote: null,
      nextAppointmentDate:
        typeof row.next_appointment_date === 'string' ? row.next_appointment_date : '',
      registrationStatus:
        typeof row.registration_status === 'string' &&
        row.registration_status.trim().toLowerCase() === 'archived'
          ? 'archived'
          : 'active',
      enrolledAt:
        typeof row.updated_at === 'string' ? row.updated_at : new Date().toISOString(),
      faceBiometricStatus: 'VERIFIED',
      faceFramesCount: Number.isFinite(Number(row.frames_captured)) ? Number(row.frames_captured) : 120,
      faceImageUrl: typeof row.face_image_url === 'string' && row.face_image_url ? row.face_image_url : undefined,
      biometricEngine:
        row.biometric_engine === 'human-faceres-1024d' ||
        row.biometric_engine === 'arcface-onnx' ||
        row.biometric_engine === 'hybrid-512d'
          ? row.biometric_engine
          : 'human-faceres-1024d',
      masterEmbedding: master,
      angleEmbeddings: {
        center: parseAngle('center') ?? master,
        left: parseAngle('left') ?? master,
        right: parseAngle('right') ?? master,
        up: parseAngle('up') ?? master,
        down: parseAngle('down') ?? master,
      },
      exemplarEmbeddings: exemplars,
      ...(geom ? { geometricRatios: geom } : {}),
      biometricUpdatedAt:
        typeof row.updated_at === 'string' ? row.updated_at : new Date().toISOString(),
    };
  };

  /**
   * Stage-1A Hospital-Scale Retrieval: calls Supabase pgvector HNSW 1024-D RPC (`match_patient_face_1024`)
   * to retrieve Top-16 distinct active patients across `master`/`center`/`far`/`close` vectors in ~2-10ms
   * without downloading 10,000+ rows into Worker RAM. Auto-disables cleanly if Migration 014 is not applied.
   */
  const retrieveHnsw1024CandidatesFromSupabase = async (
    probeVec: readonly number[],
    mirroredVec: readonly number[] | null,
    excludedIds: ReadonlySet<string>,
    timeoutMs = 3200,
  ): Promise<{
    available: boolean;
    candidates: PatientRecord[];
    totalActivePatients: number;
    compatible1024Count: number;
  }> => {
    const empty = {
      available: false,
      candidates: [] as PatientRecord[],
      totalActivePatients: 0,
      compatible1024Count: 0,
    };
    if (
      !supabase ||
      isSupabaseCircuitOpen(supabase) ||
      probeVec.length !== ACTIVE_BIOMETRIC_DIM ||
      Date.now() < hnsw1024RetryAfterMs
    ) {
      return empty;
    }

    const excludedUuids = Array.from(excludedIds).filter((id) => UUID_STRICT_RE_LOCAL.test(id));
    const queryLit = formatPgVectorLiteral(probeVec);
    const mirroredLit =
      mirroredVec && mirroredVec.length === ACTIVE_BIOMETRIC_DIM
        ? formatPgVectorLiteral(mirroredVec)
        : null;

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const needStats = !hnswStatsCache || Date.now() - hnswStatsCache.at >= HNSW_STATS_TTL_MS;
      const rpcTasks = Promise.all([
        supabase.rpc('match_patient_face_1024', {
          query_embedding: queryLit,
          match_count: 16,
          excluded_ids: excludedUuids,
        }),
        mirroredLit
          ? supabase.rpc('match_patient_face_1024', {
              query_embedding: mirroredLit,
              match_count: 12,
              excluded_ids: excludedUuids,
            })
          : Promise.resolve({ data: null, error: null }),
        needStats
          ? supabase.rpc('count_active_biometric_patients_1024')
          : Promise.resolve({ data: null, error: null }),
      ]);
      const raced = await Promise.race([
        rpcTasks,
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), timeoutMs);
        }),
      ]);
      if (!raced) {
        return empty;
      }
      const [primaryRpc, mirroredRpc, statsRpc] = raced;
      if (primaryRpc.error) {
        const msg = String((primaryRpc.error as { message?: string; code?: string }).message ?? '').toLowerCase();
        const code = String((primaryRpc.error as { code?: string }).code ?? '');
        if (
          code === 'PGRST202' ||
          code === '42883' ||
          code === '42P01' ||
          msg.includes('could not find the function') ||
          msg.includes('does not exist') ||
          msg.includes('not found')
        ) {
          hnsw1024RpcAvailable = false;
          hnsw1024RetryAfterMs = Date.now() + HNSW_RETRY_COOLDOWN_MS;
        }
        return empty;
      }

      if (needStats && !statsRpc.error && Array.isArray(statsRpc.data) && statsRpc.data.length > 0) {
        const sRow = statsRpc.data[0] as Record<string, unknown>;
        const totalAct = Number(sRow.total_active_patients);
        const compat1024 = Number(sRow.compatible_1024_count);
        const vecRows = Number(sRow.hnsw_vector_rows);
        if (Number.isFinite(totalAct) && Number.isFinite(compat1024) && Number.isFinite(vecRows)) {
          hnswStatsCache = {
            at: Date.now(),
            totalActivePatients: totalAct,
            compatible1024Count: compat1024,
            hnswVectorRows: vecRows,
          };
        }
      }

      const rawPrimary = Array.isArray(primaryRpc.data) ? (primaryRpc.data as Record<string, unknown>[]) : [];
      const rawMirrored =
        !mirroredRpc.error && Array.isArray(mirroredRpc.data)
          ? (mirroredRpc.data as Record<string, unknown>[])
          : [];
      const parsedMap = new Map<string, PatientRecord>();
      for (const r of [...rawPrimary, ...rawMirrored]) {
        const p = parseHnswRpcPatientRow(r, ACTIVE_BIOMETRIC_DIM);
        if (p && !parsedMap.has(p.id)) {
          parsedMap.set(p.id, p);
        }
      }

      // Confirm RPC is genuinely live (non-empty parsed rows OR verified populated HNSW vector rows).
      // Prevents stubbed mock HTTP handlers returning empty `[]` from bypassing normal hydration.
      const hasPopulatedHnsw =
        parsedMap.size > 0 || Boolean(hnswStatsCache && hnswStatsCache.hnswVectorRows > 0);
      if (!hasPopulatedHnsw) {
        if (!hnswStatsCache) {
          hnsw1024RpcAvailable = false;
          hnsw1024RetryAfterMs = Date.now() + HNSW_RETRY_COOLDOWN_MS;
        }
        return empty;
      }

      hnsw1024RpcAvailable = true;
      const candidates = Array.from(parsedMap.values());
      return {
        available: true,
        candidates,
        totalActivePatients: Math.max(candidates.length, hnswStatsCache?.totalActivePatients ?? candidates.length),
        compatible1024Count: Math.max(candidates.length, hnswStatsCache?.compatible1024Count ?? candidates.length),
      };
    } catch {
      return empty;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  };

  /**
   * Stage-1B Hospital-Scale In-Memory/Edge Retrieval: lazily builds & caches a Rust WASM v11.0
   * Pillar 21 `EdgeRustTopKVectorIndex` (Int8 Q8 + 3-Table Multi-Probe LSH, ~1 KB/vector)
   * indexing up to 4 multi-distance vectors per active patient (`master`, `center`, `far`, `close`).
   * Retrieves Top-20 distinct patient indices from 10,000+ patients in < 1.5ms.
   */
  const getOrBuildEdgeRustTopKIndex = (
    expectedDim: number,
    activePatientIds: ReadonlySet<string>,
  ): {
    index: EdgeRustTopKVectorIndex;
    compatibleCount: number;
    versionMismatchCount: number;
  } | null => {
    if (!isEdgeRustTopKIndexSupported() || activePatientIds.size <= RUST_TOPK_ACTIVATION_THRESHOLD) {
      return null;
    }
    const firstId = state.patients[0]?.id ?? '';
    const lastId = state.patients[state.patients.length - 1]?.id ?? '';
    const fingerprint = `${biometricStateRevision}|${lastLiveBioHydratedAt}|${state.patients.length}|${activePatientIds.size}|${expectedDim}|${firstId}|${lastId}`;
    if (rustTopKCache && rustTopKCache.fingerprint === fingerprint && rustTopKCache.index.isReady()) {
      return rustTopKCache;
    }
    disposeRustTopKCache();
    const index = new EdgeRustTopKVectorIndex(expectedDim);
    if (!index.isReady()) {
      index.dispose();
      return null;
    }
    let compatibleCount = 0;
    let versionMismatchCount = 0;
    for (let orderIdx = 0; orderIdx < state.patients.length; orderIdx += 1) {
      const p = state.patients[orderIdx];
      if (!activePatientIds.has(p.id)) continue;
      const master = parseEmbeddingVector(p.masterEmbedding);
      if (!master || master.length < 128) continue;
      if (master.length !== expectedDim) {
        versionMismatchCount += 1;
        continue;
      }
      compatibleCount += 1;
      index.add(orderIdx, master);
      const center = parseEmbeddingVector(p.angleEmbeddings?.center);
      if (center && center.length === expectedDim) {
        index.add(orderIdx, center);
      }
      const exList = p.exemplarEmbeddings;
      if (Array.isArray(exList)) {
        // Index cross-distance slots (3=far, 4=close) when present so Stage-1B catches extreme close<->far!
        for (const slot of [3, 4]) {
          const ex = exList[slot];
          if (Array.isArray(ex) && ex.length === expectedDim) {
            index.add(orderIdx, l2Normalize(ex));
          }
        }
      }
    }
    rustTopKCache = { fingerprint, dim: expectedDim, index, compatibleCount, versionMismatchCount };
    return rustTopKCache;
  };

  const findDuplicateEnrolledFace = async (params: {
    masterEmbedding: readonly number[];
    centerEmbedding?: readonly number[];
    geometricRatios?: GeometricAnthropometricRatios | null;
    excludePatientId?: string;
    waitUntil?: (p: Promise<unknown>) => void;
  }): Promise<{ id: string; hn: string; fullName: string; similarityPercent: number } | null> => {
    const probeMaster = l2Normalize(params.masterEmbedding);
    const probeCenter =
      params.centerEmbedding && params.centerEmbedding.length === probeMaster.length
        ? l2Normalize(params.centerEmbedding)
        : probeMaster;
    const expectedDim = probeMaster.length;
    const isRelu6 = isNonNegativeRelu6Vector(probeMaster) || expectedDim >= ACTIVE_BIOMETRIC_DIM;
    const probeMasterCentered = computeZeroMeanCenteredVectorStrict(probeMaster);
    const probeCenterCentered = computeZeroMeanCenteredVectorStrict(probeCenter);

    const deletedLower = new Set(
      (state.deleted_patient_ids ?? []).map((x) => x.trim().toLowerCase()).filter(Boolean),
    );
    const inactiveUserPatientIds = new Set(
      state.users.filter((u) => !u.active && u.patientId).map((u) => u.patientId as string),
    );
    const excludeLower = (params.excludePatientId ?? '').trim().toLowerCase();

    // Hospital-Scale Stage-1A Duplicate Check: query pgvector HNSW 1024-D directly when active
    let dupPool: PatientRecord[] | null = null;
    if (
      supabase &&
      !isSupabaseCircuitOpen(supabase) &&
      expectedDim === ACTIVE_BIOMETRIC_DIM
    ) {
      const hnswDup = await retrieveHnsw1024CandidatesFromSupabase(
        probeMaster,
        probeCenter,
        params.excludePatientId ? new Set([params.excludePatientId]) : new Set(),
        3200,
      );
      if (hnswDup.available) {
        dupPool = hnswDup.candidates;
      }
    }

    if (
      !dupPool &&
      supabase &&
      !isSupabaseCircuitOpen(supabase) &&
      (lastLiveBioHydratedAt === 0 || Date.now() - lastLiveBioHydratedAt >= DUPLICATE_CHECK_REFRESH_MS)
    ) {
      const syncRes = await hydrateBiometricsLiveFromSupabase(supabase, state, 4500, {
        waitUntil: params.waitUntil,
      });
      if (syncRes.ok) {
        lastLiveBioHydratedAt = Date.now();
        disposeRustTopKCache();
      }
    }

    if (!dupPool && state.patients.length > RUST_TOPK_ACTIVATION_THRESHOLD && isEdgeRustTopKIndexSupported()) {
      const activeIdsForDup = new Set<string>();
      for (const p of state.patients) {
        const regLo = String(p.registrationStatus ?? '').trim().toLowerCase();
        if (regLo === '' || regLo === 'active') activeIdsForDup.add(p.id);
      }
      const rustIdx = getOrBuildEdgeRustTopKIndex(expectedDim, activeIdsForDup);
      if (rustIdx) {
        const picked = new Set<number>();
        for (const h of rustIdx.index.searchTopK(probeMaster, 16)) picked.add(h.externalId);
        for (const h of rustIdx.index.searchTopK(probeCenter, 12)) picked.add(h.externalId);
        dupPool = Array.from(picked)
          .map((idx) => state.patients[idx])
          .filter((p): p is PatientRecord => Boolean(p));
      }
    }

    const candidatesToScan = dupPool ?? state.patients;
    let bestMatch: { id: string; hn: string; fullName: string; rawScore: number } | null = null;

    for (const p of candidatesToScan) {
      const pidLo = p.id.trim().toLowerCase();
      const hnLo = (p.hn ?? '').trim().toLowerCase();
      if (excludeLower && (pidLo === excludeLower || (hnLo && hnLo === excludeLower))) {
        continue;
      }
      const regLo = String(p.registrationStatus ?? '').trim().toLowerCase();
      if (
        (regLo !== '' && regLo !== 'active') ||
        deletedLower.has(pidLo) ||
        (hnLo && deletedLower.has(hnLo)) ||
        inactiveUserPatientIds.has(p.id)
      ) {
        continue;
      }

      const tplFront = parseEmbeddingVector(
        state.face_templates.find((t) => t.patientId === p.id && t.pose === 'frontal_centroid')?.vector,
      );
      const tplOverall = parseEmbeddingVector(
        state.face_templates.find((t) => t.patientId === p.id && t.pose === 'overall_centroid')?.vector,
      );
      const existingMasterRaw = [
        parseEmbeddingVector(p.masterEmbedding),
        tplOverall,
        tplFront,
        parseEmbeddingVector(p.biometricHistory?.overall_centroid),
        parseEmbeddingVector(p.biometricHistory?.frontal_centroid),
      ].find((v): v is number[] => Boolean(v && v.length === expectedDim));
      if (!existingMasterRaw) continue;

      const existingMaster = l2Normalize(existingMasterRaw);
      const existingCenterRaw =
        parseEmbeddingVector(p.angleEmbeddings?.center) ?? tplFront ?? existingMaster;
      const existingCenter =
        existingCenterRaw.length === expectedDim ? l2Normalize(existingCenterRaw) : existingMaster;

      const rawCosMaster = cosineSimilarity(probeMaster, existingMaster);
      const rawCosCenter = cosineSimilarity(probeCenter, existingCenter);
      const rawCosCross = Math.max(
        cosineSimilarity(probeCenter, existingMaster),
        cosineSimilarity(probeMaster, existingCenter),
      );
      const bestRaw = Math.max(rawCosMaster, rawCosCenter, rawCosCross);

      const existingMasterCentered = computeZeroMeanCenteredVectorStrict(existingMaster);
      const existingCenterCentered = computeZeroMeanCenteredVectorStrict(existingCenter);
      const bestCentered = Math.max(
        probeMasterCentered && existingMasterCentered
          ? cosineSimilarity(probeMasterCentered, existingMasterCentered)
          : 0,
        probeCenterCentered && existingCenterCentered
          ? cosineSimilarity(probeCenterCentered, existingCenterCentered)
          : 0,
        probeCenterCentered && existingMasterCentered
          ? cosineSimilarity(probeCenterCentered, existingMasterCentered)
          : 0,
      );

      let isDuplicate = false;
      if (isRelu6) {
        const candidateInput = {
          masterEmbedding: existingMaster,
          angleEmbeddings: {
            center: existingCenter,
            left: parseEmbeddingVector(p.angleEmbeddings?.left),
            right: parseEmbeddingVector(p.angleEmbeddings?.right),
            up: parseEmbeddingVector(p.angleEmbeddings?.up),
            down: parseEmbeddingVector(p.angleEmbeddings?.down),
          },
          exemplarEmbeddings: (p.exemplarEmbeddings ?? []).filter(
            (ex) => Array.isArray(ex) && ex.length === expectedDim,
          ),
          geometricRatios: p.geometricRatios ?? null,
        };
        const gateCenter = evaluateTripleGateNeuralCandidate(
          probeCenter,
          candidateInput,
          params.geometricRatios ?? null,
          'center',
        );
        const gateMaster = evaluateTripleGateNeuralCandidate(
          probeMaster,
          candidateInput,
          params.geometricRatios ?? null,
          'center',
        );
        const strictRelu6Match =
          bestRaw >= STRICT_RELU6_RAW_COSINE_THRESHOLD &&
          bestCentered >= STRICT_RELU6_CENTERED_COSINE_THRESHOLD;
        isDuplicate = gateCenter.passed || gateMaster.passed || strictRelu6Match;
      } else {
        isDuplicate = bestRaw >= 0.88 && bestCentered >= 0.82;
      }

      if (isDuplicate && (!bestMatch || bestRaw > bestMatch.rawScore)) {
        bestMatch = {
          id: p.id,
          hn: p.hn,
          fullName: p.fullName,
          rawScore: bestRaw,
        };
      }
    }

    if (!bestMatch) return null;
    return {
      id: bestMatch.id,
      hn: bestMatch.hn,
      fullName: bestMatch.fullName,
      similarityPercent: Number((Math.max(0, Math.min(1, bestMatch.rawScore)) * 100).toFixed(1)),
    };
  };
  // Sliding-window failed biometric verify rate limiter per (clientIp, deviceId)
  const BIOMETRIC_VERIFY_RATE_WINDOW_MS = 60_000;
  const BIOMETRIC_VERIFY_MAX_FAILED_PER_WINDOW = 15;
  const failedBiometricVerifyLog = new Map<string, number[]>();
  const lastBelowThresholdAuditByDevice = new Map<string, number>();
  const recordFailedBiometricVerify = (rateKey: string, nowMs: number): number => {
    const list = (failedBiometricVerifyLog.get(rateKey) ?? []).filter(
      (ts) => nowMs - ts < BIOMETRIC_VERIFY_RATE_WINDOW_MS,
    );
    list.push(nowMs);
    failedBiometricVerifyLog.set(rateKey, list);
    if (failedBiometricVerifyLog.size > 500) {
      const oldestKey = failedBiometricVerifyLog.keys().next().value;
      if (oldestKey) failedBiometricVerifyLog.delete(oldestKey);
    }
    return list.length;
  };
  const isBiometricVerifyRateLimited = (rateKey: string, nowMs: number): boolean => {
    const list = (failedBiometricVerifyLog.get(rateKey) ?? []).filter(
      (ts) => nowMs - ts < BIOMETRIC_VERIFY_RATE_WINDOW_MS,
    );
    if (list.length === 0) {
      failedBiometricVerifyLog.delete(rateKey);
      return false;
    }
    failedBiometricVerifyLog.set(rateKey, list);
    return list.length >= BIOMETRIC_VERIFY_MAX_FAILED_PER_WINDOW;
  };
  // Sliding-window per-IP rate limiter for Kiosk 4-digit PIN login (max 15 attempts / 5 min)
  const PIN_LOGIN_RATE_WINDOW_MS = 5 * 60_000;
  const PIN_LOGIN_MAX_ATTEMPTS_PER_WINDOW = 15;
  const pinLoginAttemptsByIp = new Map<string, number[]>();
  const checkAndRecordPinLoginAttempt = (
    ipKey: string,
    nowMs: number,
  ): { limited: boolean; retryAfterSec: number } => {
    const recent = (pinLoginAttemptsByIp.get(ipKey) ?? []).filter(
      (ts) => nowMs - ts < PIN_LOGIN_RATE_WINDOW_MS,
    );
    if (recent.length >= PIN_LOGIN_MAX_ATTEMPTS_PER_WINDOW) {
      pinLoginAttemptsByIp.set(ipKey, recent);
      const oldest = recent[0] ?? nowMs;
      const retryAfterSec = Math.max(1, Math.ceil((PIN_LOGIN_RATE_WINDOW_MS - (nowMs - oldest)) / 1000));
      return { limited: true, retryAfterSec };
    }
    recent.push(nowMs);
    pinLoginAttemptsByIp.set(ipKey, recent);
    if (pinLoginAttemptsByIp.size > 1000) {
      const oldestKey = pinLoginAttemptsByIp.keys().next().value;
      if (oldestKey) pinLoginAttemptsByIp.delete(oldestKey);
    }
    return { limited: false, retryAfterSec: 0 };
  };

  const ensureHydrated = async (
    force = false,
    bypassTtl = false,
    waitUntilFn?: (p: Promise<unknown>) => void,
  ) => {
    if (!supabase || isSupabaseCircuitOpen(supabase)) return;
    const now = Date.now();
    const shouldHydrate =
      !hydrated ||
      bypassTtl ||
      (force && now - lastHydratedAt >= FULL_STATE_REHYDRATE_TTL_MS);
    if (!shouldHydrate) return;
    // Never cache a pending Promise across separate Worker requests (in workerd, awaiting
    // another request's I/O promise causes script hang errors). Only flip `hydrated = true`
    // after hydration settles without timing out or tripping the circuit breaker.
    let timedOut = false;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        hydrateStateFromSupabase(supabase, state, { force: true, waitUntil: waitUntilFn }),
        new Promise<void>((resolve) => {
          timeoutId = setTimeout(() => {
            timedOut = true;
            if (state.patients.length === 0) {
              markSupabaseDown('ensure_hydrated_timeout', supabase);
            }
            resolve();
          }, 4800);
        }),
      ]);
      if (!timedOut && !isSupabaseCircuitOpen(supabase)) {
        hydrated = true;
        lastHydratedAt = Date.now();
      }
    } catch {
      markSupabaseDown('ensure_hydrated_exception', supabase);
    } finally {
      if (timeoutId !== undefined) {
        clearTimeout(timeoutId);
      }
    }
  };

  const appendAuditLog = (
    entry: Omit<AuditLogRecord, 'id' | 'createdAt'>,
    waitUntilFn: (p: Promise<unknown>) => void,
  ): AuditLogRecord => {
    const log: AuditLogRecord = {
      id: newRecordId(Boolean(supabase), 'audit'),
      ...entry,
      createdAt: new Date().toISOString(),
    };
    state.audit_logs.unshift(log);
    if (state.audit_logs.length > 1000) {
      state.audit_logs.length = 1000;
    }
    if (supabase) {
      waitUntilFn(
        persistToSupabase(supabase, async (db) => {
          const res = (await db.from('audit_logs').insert(
            stripUnsupportedColumnsForWrite('audit_logs', {
              id: log.id,
              event_type: log.eventType,
              actor_role: log.actorRole,
              actor_id: log.actorId,
              actor_name: log.actorName,
              ip_address: log.ipAddress,
              device_id: log.deviceId,
              target_id: log.targetId ?? null,
              detail: { message: log.detail },
            }),
          )) as { error?: unknown } | undefined;
          if (res?.error) {
            recordUnsupportedColumn('audit_logs', res.error);
          }
          return res;
        }),
      );
    }
    return log;
  };

  const extractToken = (request: Request): string | null => {
    const authHeader = request.headers.get('authorization');
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const t = authHeader.slice(7).trim();
      if (t) return t;
    }
    const staffHeader = request.headers.get('x-staff-token');
    if (staffHeader && staffHeader.trim()) {
      return staffHeader.trim();
    }
    return null;
  };

  const authenticate = async (
    request: Request,
    clientIp = 'unknown',
    clientDeviceId = 'kiosk-browser',
    waitUntilFn?: (p: Promise<unknown>) => void,
  ): Promise<{ user?: StoredUserAccount; token?: string }> => {
    const token = extractToken(request);
    if (!token) return {};

    // 1. Check existing in-memory / hydrated session row (honors revocations & force logouts)
    const session = state.active_sessions.find((s) => s.token === token);
    if (session) {
      if (session.revoked) return {};
      let user = state.users.find((u) => u.id === session.userId && u.active);
      if (!user && supabase) {
        await ensureHydrated(true, true, waitUntilFn);
        user = state.users.find((u) => u.id === session.userId && u.active);
      }
      if (!user) return {};
      const forcedBefore =
        user.forceLoggedOutAt && new Date(session.createdAt) <= new Date(user.forceLoggedOutAt);
      if (forcedBefore) return {};
      return { user, token };
    }

    // 2. Stateless HMAC-SHA256 verification for stf.<payload>.<sig> tokens across edge isolates
    const signed = await verifyStaffToken(token, tokenSecret);
    if (signed) {
      let user = state.users.find(
        (u) => (u.id === signed.uid || u.username.toLowerCase() === signed.usr.toLowerCase()) && u.active,
      );
      if (!user && supabase) {
        await ensureHydrated(true, true, waitUntilFn);
        user = state.users.find(
          (u) => (u.id === signed.uid || u.username.toLowerCase() === signed.usr.toLowerCase()) && u.active,
        );
      }
      if (!user) return {};
      const forcedBefore =
        user.forceLoggedOutAt && signed.iat <= new Date(user.forceLoggedOutAt).getTime();
      if (forcedBefore) return {};
      // Cross-isolate revocation check against Postgres active_sessions before accepting unknown token
      if (supabase && !isSupabaseCircuitOpen(supabase)) {
        let revTimer: ReturnType<typeof setTimeout> | undefined;
        try {
          const revRes = (await Promise.race([
            supabase
              .from('active_sessions')
              .select('revoked')
              .eq('token', token)
              .maybeSingle(),
            new Promise<null>((resolve) => {
              revTimer = setTimeout(() => resolve(null), 1200);
            }),
          ])) as { data?: { revoked?: boolean } | null; error?: unknown } | null | undefined;
          if (revRes && !revRes.error && revRes.data?.revoked === true) {
            pushActiveSession({
              token,
              userId: user.id,
              role: user.role,
              ipAddress: clientIp,
              deviceId: clientDeviceId,
              createdAt: new Date(signed.iat).toISOString(),
              revoked: true,
            });
            return {};
          }
        } catch {
          // Best-effort revocation check
        } finally {
          if (revTimer !== undefined) clearTimeout(revTimer);
        }
      }
      pushActiveSession({
        token,
        userId: user.id,
        role: user.role,
        ipAddress: clientIp,
        deviceId: clientDeviceId,
        createdAt: new Date(signed.iat).toISOString(),
        revoked: false,
      });
      return { user, token };
    }

    // 3. Fallback: verify Supabase Auth JWT strictly on verified sbUser.id === u.id (never user_metadata/email-prefix)
    if (supabase && !token.startsWith('stf.') && token.split('.').length === 3) {
      try {
        const { data } = await supabase.auth.getUser(token);
        const sbUser = data?.user;
        if (sbUser?.id) {
          let matched = state.users.find((u) => u.id === sbUser.id && u.active);
          if (!matched) {
            await ensureHydrated(true, true, waitUntilFn);
            matched = state.users.find((u) => u.id === sbUser.id && u.active);
          }
          if (matched && matched.active) {
            if (matched.forceLoggedOutAt) {
              const forceOutMs = new Date(matched.forceLoggedOutAt).getTime();
              let issuedAtMs: number | null = null;
              const jwtParts = token.split('.');
              const payloadBytes = jwtParts[1] ? base64UrlToBytes(jwtParts[1]) : null;
              if (payloadBytes) {
                try {
                  const claims = JSON.parse(new TextDecoder().decode(payloadBytes)) as { iat?: unknown };
                  if (typeof claims.iat === 'number' && Number.isFinite(claims.iat)) {
                    issuedAtMs = claims.iat * 1000;
                  }
                } catch {
                  // Ignore malformed JWT claims payload
                }
              }
              if (issuedAtMs === null && typeof sbUser.last_sign_in_at === 'string') {
                const parsedSignIn = Date.parse(sbUser.last_sign_in_at);
                if (Number.isFinite(parsedSignIn)) issuedAtMs = parsedSignIn;
              }
              if (issuedAtMs === null || issuedAtMs <= forceOutMs) {
                return {};
              }
            }
            return { user: matched, token };
          }
        }
      } catch {
        // Ignore invalid JWT
      }
    }

    return {};
  };

  const requireAuth = (
    authUser: StoredUserAccount | undefined,
    roles?: UserRole[],
  ): Response | null => {
    if (!authUser) {
      return jsonResponse({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }
    if (roles && !roles.includes(authUser.role)) {
      return jsonResponse({ error: 'FORBIDDEN', message: 'Insufficient role permissions' }, 403);
    }
    return null;
  };

  const normalizeHnLookupKey = (raw: unknown): string =>
    String(raw ?? '').trim().replace(/^@+/, '').replace(/[\s_-]+/g, '').toLowerCase();

  const normalizeNameLookupKey = (raw: unknown): string =>
    String(raw ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

  const purgePatientInMemory = (rawKey: string, explicitPatient?: PatientRecord | null) => {
    const cleanKey = decodePathSegment(rawKey);
    const keyLower = cleanKey.toLowerCase();
    const keyHnNorm = normalizeHnLookupKey(cleanKey);
    const patient =
      explicitPatient ??
      state.patients.find(
        (p) =>
          p.id === cleanKey ||
          (keyLower.length > 0 && p.hn.toLowerCase() === keyLower) ||
          (keyHnNorm.length > 0 && normalizeHnLookupKey(p.hn) === keyHnNorm),
      ) ??
      null;
    const pid = patient?.id ?? cleanKey;
    const hnLower = patient?.hn?.toLowerCase();
    const hnNorm = normalizeHnLookupKey(patient?.hn || cleanKey);
    const fullNameNorm = normalizeNameLookupKey(patient?.fullName);

    const deletedIds = [pid, patient?.hn, hnNorm, cleanKey].filter(
      (v): v is string => typeof v === 'string' && v.trim().length > 0,
    );
    if (deletedIds.length > 0) {
      state.deleted_patient_ids = Array.from(
        new Set([...(state.deleted_patient_ids ?? []), ...deletedIds]),
      );
    }

    const linkedUsers = state.users.filter(
      (u) =>
        (pid && u.patientId === pid) ||
        (pid && u.id === pid) ||
        (hnLower && u.username.toLowerCase() === hnLower) ||
        (hnNorm && normalizeHnLookupKey(u.username) === hnNorm) ||
        (keyLower && (u.patientId === cleanKey || u.username.toLowerCase() === keyLower)) ||
        (u.role === 'patient' && fullNameNorm && normalizeNameLookupKey(u.fullName) === fullNameNorm),
    );
    const linkedUserIds = linkedUsers.map((u) => u.id);
    const linkedUsernames = Array.from(
      new Set(
        [...linkedUsers.map((u) => u.username), hnNorm, patient?.hn].filter(
          (v): v is string => typeof v === 'string' && v.trim().length > 0,
        ),
      ),
    );
    if (linkedUserIds.length > 0 || linkedUsernames.length > 0) {
      state.deleted_user_ids = Array.from(
        new Set([
          ...(state.deleted_user_ids ?? []),
          ...linkedUserIds,
          ...linkedUsernames.map((u) => u.toLowerCase()),
        ]),
      );
    }

    const matchesTargetPid = (candidatePid?: string | null) =>
      Boolean(candidatePid && (candidatePid === pid || candidatePid === cleanKey));
    state.patients = state.patients.filter(
      (p) =>
        p.id !== pid &&
        p.id !== cleanKey &&
        (!keyLower || p.hn.toLowerCase() !== keyLower) &&
        (!hnNorm || normalizeHnLookupKey(p.hn) !== hnNorm),
    );
    state.face_templates = state.face_templates.filter((t) => !matchesTargetPid(t.patientId));
    state.patient_courses = state.patient_courses.filter((c) => !matchesTargetPid(c.patientId));
    state.rehab_sessions = state.rehab_sessions.filter((s) => !matchesTargetPid(s.patientId));
    state.rehab_session_history = (state.rehab_session_history ?? []).filter(
      (h) => !matchesTargetPid(h.patientId) && (!hnNorm || normalizeHnLookupKey(h.hn) !== hnNorm),
    );
    state.clinical_assessments = (state.clinical_assessments ?? []).filter(
      (a) => !matchesTargetPid(a.patient_id) && (!hnNorm || normalizeHnLookupKey(a.patient_hn) !== hnNorm),
    );
    state.medical_notes = state.medical_notes.filter((n) => !matchesTargetPid(n.patientId));
    state.treatment_reports = state.treatment_reports.filter((r) => !matchesTargetPid(r.patientId));
    state.staff_calls = state.staff_calls.filter((c) => !matchesTargetPid(c.patientId));

    const linkedUserIdSet = new Set(linkedUserIds);
    state.users = state.users.filter(
      (u) =>
        !linkedUserIdSet.has(u.id) &&
        (!pid || u.patientId !== pid) &&
        (!hnLower || u.username.toLowerCase() !== hnLower) &&
        (!hnNorm || normalizeHnLookupKey(u.username) !== hnNorm),
    );
    if (linkedUserIdSet.size > 0) {
      state.active_sessions = state.active_sessions.filter((s) => !linkedUserIdSet.has(s.userId));
    }

    return { patient, pid, linkedUserIds, linkedUsernames };
  };

  return async function handleApiRequest(
    request: Request,
    execCtx?: { waitUntil?: (promise: Promise<unknown>) => void },
  ): Promise<Response> {
    // Request-scoped ExecutionContext waitUntil so concurrent Worker requests never race
    const boundWaitUntil = execCtx?.waitUntil ? execCtx.waitUntil.bind(execCtx) : undefined;
    const runWaitUntil = (p: Promise<unknown>): void => {
      const safePromise = p.catch(() => {});
      try {
        boundWaitUntil?.(safePromise);
      } catch {
        // Ignore waitUntil outside Cloudflare Worker execution context
      }
      void safePromise;
    };
    const requestWaitUntil = boundWaitUntil ? runWaitUntil : undefined;
    const recordAudit = (entry: Omit<AuditLogRecord, 'id' | 'createdAt'>): AuditLogRecord =>
      appendAuditLog(entry, runWaitUntil);

    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'access-control-allow-origin': '*',
          'access-control-allow-headers': 'Content-Type, Authorization, X-Staff-Token, x-device-id',
          'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
        },
      });
    }

    const reqUrl = new URL(request.url);
    const pathname = reqUrl.pathname;
    const method = request.method.toUpperCase();

    // Fast-path TTS audio proxy (th / en / zh-CN) before Supabase hydration for zero DB latency
    if (pathname === '/api/tts' && method === 'GET') {
      const cleanText = clampTtsText(reqUrl.searchParams.get('text') || reqUrl.searchParams.get('q') || '');
      if (!cleanText) {
        return jsonResponse({ error: 'VALIDATION_ERROR', message: 'Missing text parameter' }, 400);
      }
      const langParam = reqUrl.searchParams.get('lang') || 'th';
      const synthesized = await synthesizeTtsAudio(langParam, cleanText);
      if (!synthesized) {
        return jsonResponse({ error: 'TTS_UPSTREAM_UNAVAILABLE', message: 'TTS synthesis unavailable' }, 502);
      }
      return new Response(synthesized.audio, {
        status: 200,
        headers: {
          'Content-Type': synthesized.contentType,
          'Content-Length': String(synthesized.audio.byteLength),
          'Cache-Control': 'public, max-age=86400',
          'Access-Control-Allow-Origin': '*',
          'X-TTS-Provider': synthesized.provider,
        },
      });
    }

    const clientIp =
      request.headers.get('cf-connecting-ip')?.trim() ||
      request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      '127.0.0.1';
    const clientDeviceId = request.headers.get('x-device-id') || 'kiosk-browser';

    // Enforce in-memory IP / Device Bans immediately (0 DB latency, protects all endpoints including /api/health)
    const banned = state.banned_targets.find(
      (b) =>
        (b.targetType === 'ip' && b.value === clientIp) ||
        (b.targetType === 'device' && b.value === clientDeviceId),
    );
    if (banned) {
      return jsonResponse(
        {
          error: 'BANNED_IP_OR_DEVICE',
          message: `Access denied: ${banned.targetType.toUpperCase()} is banned (${banned.reason})`,
        },
        403,
      );
    }

    const forceSupabaseProbe = reqUrl.searchParams.get('refresh') === '1';

    // Health check & explicit refresh probe: reset stale circuit breaker and test lightweight SELECT id FROM patients LIMIT 1 (1500ms timeout)
    if (pathname === '/api/health' && method === 'GET') {
      const ping = supabase ? await probeSupabaseHealth(supabase, 1500) : { ok: false, latencyMs: 0 };
      const circuit = getSupabaseCircuitState(supabase);
      const edgeWasm = getEdgeRustWasmStatus();
      return jsonResponse({
        ok: true,
        status: 'healthy',
        timestamp: new Date().toISOString(),
        service: 'drtechcares-cloud-router',
        persistentDb: Boolean(supabase),
        supabaseConnected: Boolean(supabase) && ping.ok && !circuit.open,
        supabaseCircuitOpen: circuit.open,
        supabaseCircuitRemainingSec: Math.ceil(circuit.remainingMs / 1000),
        ...(circuit.reason ? { supabaseCircuitReason: circuit.reason } : ping.reason ? { supabaseCircuitReason: ping.reason } : {}),
        latencyMs: ping.latencyMs,
        edgeRustWasmReady: edgeWasm.ready,
        edgeRustWasmVersion: edgeWasm.version,
        biometricTopKIndexReady: isEdgeRustTopKIndexSupported(),
        hnsw1024Available: hnsw1024RpcAvailable === true,
        biometricScalingMode:
          hnsw1024RpcAvailable === true
            ? 'pgvector-hnsw-1024d+rust-topk-q8'
            : isEdgeRustTopKIndexSupported()
              ? 'rust-topk-q8-in-memory'
              : 'standard-in-memory',
        zeroGhostCache: true,
      });
    }

    if (forceSupabaseProbe && supabase) {
      if (
        pathname === '/api/biometric/verify' ||
        pathname === '/api/biometrics/stats' ||
        pathname === '/api/biometrics/index' ||
        pathname === '/api/biometrics'
      ) {
        clearSupabaseCircuit(supabase);
      } else {
        await probeSupabaseHealth(supabase, 2500);
      }
    }

    // Fast-path exercise library: immediately serve seeded exercises when offline or already hydrated
    if (
      pathname === '/api/exercises' &&
      method === 'GET' &&
      state.exercises.length > 0 &&
      (hydrated || !supabase || isSupabaseCircuitOpen(supabase))
    ) {
      const merged = mergeDuplicateSideExercises(state.exercises);
      return jsonResponse({
        exercises: merged.map((ex) => ({
          ...ex,
          createdBy: (ex as { createdBy?: string }).createdBy ?? 'system',
        })),
      });
    }

    // Fast-path login: check ONLY staff_users (bounded 2.5s timeout) or in-memory credentials — never block on 17 tables
    if (pathname === '/api/auth/login' && method === 'POST') {
      const body = await readJsonBody<{ username?: string; password?: string }>(request);
      if (!body?.username || !body?.password) {
        return jsonResponse({ error: 'VALIDATION_ERROR' }, 400);
      }
      const rawUsername = body.username.trim().toLowerCase();
      const normalizedUsername = rawUsername === 'director' ? 'admin' : rawUsername;

      const dbSynced = supabase ? await hydrateStaffUsersOnly(supabase, state, 2500) : false;
      if (isProductionEnv && supabase && !dbSynced) {
        return jsonResponse(
          {
            error: 'AUTH_DB_UNAVAILABLE',
            message: 'Authentication database is temporarily unavailable; please retry shortly',
          },
          503,
        );
      }
      const user = state.users.find(
        (u) => u.username.toLowerCase() === normalizedUsername && u.active,
      );
      if (!user || !(await verifyPasswordEdge(body.password, user.passwordHash, allowPlainPasswords))) {
        recordAudit({
          eventType: 'LOGIN_FAILED',
          actorRole: 'anonymous',
          actorId: body.username,
          actorName: body.username,
          ipAddress: clientIp,
          deviceId: clientDeviceId,
          detail: `Failed login attempt for username "${body.username}"`,
        });
        return jsonResponse(
          { error: 'INVALID_CREDENTIALS', message: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' },
          401,
        );
      }

      const token = await createStaffToken(user, tokenSecret);
      const sessionRow = {
        token,
        userId: user.id,
        role: user.role,
        ipAddress: clientIp,
        deviceId: clientDeviceId,
        createdAt: new Date().toISOString(),
        revoked: false,
      };
      pushActiveSession(sessionRow);
      if (supabase) {
        if (dbSynced) {
          let persistTimerId: ReturnType<typeof setTimeout> | undefined;
          try {
            await Promise.race([
              persistToSupabase(supabase, (db) =>
                db.from('active_sessions').insert({
                  token: sessionRow.token,
                  user_id: sessionRow.userId,
                  role: sessionRow.role,
                  ip_address: sessionRow.ipAddress,
                  device_id: sessionRow.deviceId,
                  revoked: false,
                }),
              ),
              new Promise<void>((resolve) => {
                persistTimerId = setTimeout(resolve, 800);
              }),
            ]);
          } finally {
            if (persistTimerId !== undefined) clearTimeout(persistTimerId);
          }
        } else {
          runWaitUntil(
            persistToSupabase(supabase, (db) =>
              db.from('active_sessions').insert({
                token: sessionRow.token,
                user_id: sessionRow.userId,
                role: sessionRow.role,
                ip_address: sessionRow.ipAddress,
                device_id: sessionRow.deviceId,
                revoked: false,
              }),
            ),
          );
        }
      }

      recordAudit({
        eventType: 'USER_LOGIN',
        actorRole: user.role,
        actorId: user.id,
        actorName: user.fullName,
        ipAddress: clientIp,
        deviceId: clientDeviceId,
        detail: `Successful login as ${user.role}`,
      });

      return jsonResponse({ token, user: publicUser(user) });
    }

    const isLightweightBiometricEndpoint =
      pathname === '/api/biometrics/stats' ||
      ((pathname === '/api/biometrics/index' || pathname === '/api/biometrics') && method === 'GET') ||
      pathname === '/api/biometric/verify' ||
      pathname === '/api/biometric/check-duplicate';
    const isLightweightPatientsGet = pathname === '/api/patients' && method === 'GET';
    const isLightweightUsersGet =
      (pathname === '/api/users' || pathname === '/api/staff') && method === 'GET';
    const isLightweightStaffCallsGet = pathname === '/api/staff-calls' && method === 'GET';
    const isLightweightDirectoryGet =
      isLightweightPatientsGet || isLightweightUsersGet || isLightweightStaffCallsGet;

    const shouldHydrateRequest =
      !isLightweightBiometricEndpoint &&
      !isLightweightDirectoryGet &&
      (forceSupabaseProbe ||
        pathname === '/api/kiosk/pin-login' ||
        pathname.includes('/assessments') ||
        (method === 'GET' && pathname !== '/api/exercises' && pathname !== '/api/health'));

    if (!isLightweightBiometricEndpoint && !isLightweightDirectoryGet) {
      await ensureHydrated(shouldHydrateRequest, forceSupabaseProbe, requestWaitUntil);
    } else if (isLightweightDirectoryGet && supabase && state.users.length <= 3) {
      await hydrateStaffUsersOnly(supabase, state, 1500);
    }

    const { user: authUser, token: authToken } = await authenticate(
      request,
      clientIp,
      clientDeviceId,
      requestWaitUntil,
    );

    // ========================
    // 1. AUTHENTICATION
    // ========================

    if (pathname === '/api/auth/register' && method === 'POST') {
      const body = await readJsonBody<{
        username?: string;
        password?: string;
        role?: string;
        fullName?: string;
        phone?: string;
        specialty?: string;
        licenseNo?: string;
      }>(request);
      const cleanUsername = body?.username?.trim();
      const cleanFullName = body?.fullName?.trim();
      const rawPassword = body?.password ?? '';
      if (!cleanUsername || !cleanFullName || rawPassword.length < 4) {
        return jsonResponse(
          {
            error: 'VALIDATION_ERROR',
            message: 'กรุณากรอกชื่อ-นามสกุล, Username และรหัสผ่านอย่างน้อย 4 ตัวอักษร',
          },
          400,
        );
      }
      const targetRole = normalizeStaffRole(body?.role ?? 'pt');
      if (targetRole === 'patient') {
        return jsonResponse({ error: 'FORBIDDEN_ROLE', message: 'Invalid staff registration role' }, 400);
      }
      if (targetRole === 'super_admin') {
        if (!authUser || authUser.role !== 'super_admin') {
          return jsonResponse(
            {
              error: 'FORBIDDEN',
              message: 'Creating a Super Admin account requires an authenticated Super Admin session',
            },
            403,
          );
        }
      }
      if (supabase) {
        await ensureHydrated(true, true, requestWaitUntil);
      }
      if (state.users.some((u) => u.username.toLowerCase() === cleanUsername.toLowerCase())) {
        return jsonResponse(
          { error: 'USERNAME_EXISTS', message: `ชื่อผู้ใช้ "@${cleanUsername}" ถูกใช้งานแล้ว` },
          409,
        );
      }

      const created: StoredUserAccount = {
        id: newRecordId(Boolean(supabase), 'user'),
        username: cleanUsername,
        passwordHash: await hashPasswordEdge(rawPassword),
        role: targetRole,
        fullName: cleanFullName,
        phone: body?.phone?.trim() ?? '',
        specialty: body?.specialty?.trim() || (targetRole === 'super_admin' ? 'บริหารโรงพยาบาล' : 'เวชศาสตร์ฟื้นฟูกายภาพบำบัด'),
        licenseNo: body?.licenseNo?.trim() || undefined,
        active: true,
        forceLoggedOutAt: null,
        createdAt: new Date().toISOString(),
      };
      state.users.push(created);

      await persistToSupabase(supabase, (db) =>
        db.from('staff_users').insert({
          id: created.id,
          username: created.username,
          password_hash: created.passwordHash,
          full_name: created.fullName,
          phone: created.phone,
          specialty: created.specialty ?? null,
          license_no: created.licenseNo ?? null,
          patient_id: null,
          role: created.role,
          active: created.active,
        }),
      );

      const token = await createStaffToken(created, tokenSecret);
      const sessionRow = {
        token,
        userId: created.id,
        role: created.role,
        ipAddress: clientIp,
        deviceId: clientDeviceId,
        createdAt: new Date().toISOString(),
        revoked: false,
      };
      pushActiveSession(sessionRow);
      await persistToSupabase(supabase, (db) =>
        db.from('active_sessions').insert({
          token: sessionRow.token,
          user_id: sessionRow.userId,
          role: sessionRow.role,
          ip_address: sessionRow.ipAddress,
          device_id: sessionRow.deviceId,
          revoked: false,
        }),
      );

      recordAudit({
        eventType: 'STAFF_REGISTERED',
        actorRole: created.role,
        actorId: created.id,
        actorName: created.fullName,
        ipAddress: clientIp,
        deviceId: clientDeviceId,
        targetId: created.id,
        detail: `Self-registered ${created.role} account @${created.username}`,
      });

      return jsonResponse({ token, user: publicUser(created) }, 201);
    }

    if (pathname === '/api/auth/logout' && method === 'POST') {
      const err = requireAuth(authUser);
      if (err) return err;
      const existingSession = state.active_sessions.find((s) => s.token === authToken);
      if (existingSession) {
        existingSession.revoked = true;
      } else if (authToken) {
        pushActiveSession({
          token: authToken,
          userId: authUser!.id,
          role: authUser!.role,
          ipAddress: clientIp,
          deviceId: clientDeviceId,
          createdAt: new Date().toISOString(),
          revoked: true,
        });
      }
      if (authToken) {
        await persistToSupabase(supabase, (db) =>
          db.from('active_sessions').upsert(
            {
              token: authToken,
              user_id: authUser!.id,
              role: authUser!.role,
              ip_address: clientIp,
              device_id: clientDeviceId,
              revoked: true,
            },
            { onConflict: 'token' },
          ),
        );
      }
      return jsonResponse({ ok: true });
    }

    if (pathname === '/api/auth/me' && method === 'GET') {
      const err = requireAuth(authUser);
      if (err) return err;
      if (supabase && forceSupabaseProbe) {
        await hydrateStaffUsersOnly(supabase, state, 2500);
      }
      const freshUser =
        state.users.find(
          (u) => u.id === authUser!.id || u.username.toLowerCase() === authUser!.username.toLowerCase(),
        ) ?? authUser!;
      return jsonResponse({ user: publicUser(freshUser) });
    }

    if (pathname === '/api/auth/change-password' && method === 'POST') {
      const err = requireAuth(authUser);
      if (err) return err;
      const body = await readJsonBody<{ currentPassword?: string; newPassword?: string }>(request);
      if (!body?.currentPassword || !body?.newPassword || body.newPassword.length < 6) {
        return jsonResponse(
          { error: 'INVALID_PASSWORD', message: 'New password must be at least 6 characters' },
          400,
        );
      }
      if (!(await verifyPasswordEdge(body.currentPassword, authUser!.passwordHash, allowPlainPasswords))) {
        return jsonResponse(
          { error: 'WRONG_CURRENT_PASSWORD', message: 'รหัสผ่านเดิมไม่ถูกต้อง' },
          400,
        );
      }
      authUser!.passwordHash = await hashPasswordEdge(body.newPassword);
      await persistToSupabase(supabase, (db) =>
        db.from('staff_users').update({ password_hash: authUser!.passwordHash }).eq('id', authUser!.id),
      );
      recordAudit({
        eventType: 'PASSWORD_CHANGED',
        actorRole: authUser!.role,
        actorId: authUser!.id,
        actorName: authUser!.fullName,
        ipAddress: clientIp,
        deviceId: clientDeviceId,
        detail: 'User changed own password',
      });
      return jsonResponse({ ok: true });
    }

    // ========================
    // 2. USER & RBAC MANAGEMENT
    // ========================
    const findPatientLinkedToUserKey = (rawKey: string): PatientRecord | undefined => {
      const clean = rawKey.trim();
      if (!clean) return undefined;
      const cleanLower = clean.toLowerCase();
      const hnNorm = normalizeHnLookupKey(clean);
      const deletedSet = new Set((state.deleted_patient_ids ?? []).map((v) => v.toLowerCase()));
      return state.patients.find((p) => {
        if ((p.registrationStatus ?? 'active') !== 'active') return false;
        if (deletedSet.has(p.id.toLowerCase()) || deletedSet.has(p.hn.toLowerCase())) return false;
        return (
          p.id === clean ||
          p.id.toLowerCase() === cleanLower ||
          p.hn.toLowerCase() === cleanLower ||
          (Boolean(hnNorm) && normalizeHnLookupKey(p.hn) === hnNorm)
        );
      });
    };

    const persistPatientStaffUserCompat = async (
      db: SupabaseClient,
      userRec: StoredUserAccount,
    ): Promise<void> => {
      const patientUuid = toSafeUuidOrNull(userRec.patientId ?? userRec.id);
      const safeUserUuid = toSafeUuidOrNull(userRec.id) ?? patientUuid ?? newRecordId(true, 'user-pat');
      const fullPayload: Record<string, unknown> = {
        id: safeUserUuid,
        username: userRec.username,
        password_hash: userRec.passwordHash,
        full_name: userRec.fullName,
        phone: userRec.phone || '',
        patient_id: patientUuid,
        role: 'patient',
        active: userRec.active,
        status: userRec.active ? 'ACTIVE' : 'SUSPENDED',
      };
      try {
        const res = await db.from('staff_users').upsert(fullPayload, { onConflict: 'username' });
        if (!res.error) return;
        const compatPayload: Record<string, unknown> = {
          username: userRec.username,
          password_hash: userRec.passwordHash,
          full_name: userRec.fullName,
          phone: userRec.phone || '',
          patient_id: patientUuid,
          role: 'patient',
          active: userRec.active,
        };
        const retryRes = await db.from('staff_users').upsert(compatPayload, { onConflict: 'username' });
        if (retryRes.error) {
          console.warn(
            '[CloudRouter staff_users dual-write] Non-blocking warning:',
            retryRes.error.message,
          );
        }
      } catch (warnErr) {
        console.warn(
          '[CloudRouter staff_users dual-write] Non-blocking warning:',
          warnErr instanceof Error ? warnErr.message : String(warnErr),
        );
      }
    };

    const upsertPatientMirrorInStateUsers = async (
      patient: PatientRecord,
      options?: { rawPassword?: string; customUsername?: string; activeOverride?: boolean },
    ): Promise<StoredUserAccount> => {
      const patUsername = (
        options?.customUsername?.replace(/^@+/, '') ||
        normalizeHnLookupKey(patient.hn) ||
        patient.hn.replace(/[^a-zA-Z0-9]/g, '')
      ).toLowerCase();
      const pidLo = patient.id.trim().toLowerCase();
      const nameNorm = normalizeNameLookupKey(patient.fullName);
      const existing = state.users.find(
        (u) =>
          u.id.toLowerCase() === pidLo ||
          (u.patientId && u.patientId.toLowerCase() === pidLo) ||
          (u.role === 'patient' && normalizeHnLookupKey(u.username) === patUsername) ||
          (u.role === 'patient' && Boolean(nameNorm) && normalizeNameLookupKey(u.fullName) === nameNorm),
      );
      if (existing) {
        existing.username = patUsername;
        existing.fullName = patient.fullName;
        existing.phone = patient.phone ?? existing.phone ?? '';
        existing.patientId = patient.id;
        existing.role = 'patient';
        if (typeof options?.activeOverride === 'boolean') {
          existing.active = options.activeOverride;
        }
        if (options?.rawPassword) {
          existing.passwordHash = await hashPasswordEdge(options.rawPassword);
        }
        return existing;
      }

      const created: StoredUserAccount = {
        id: patient.id,
        username: patUsername,
        passwordHash: await hashPasswordEdge(options?.rawPassword || 'Patient@2026'),
        role: 'patient',
        fullName: patient.fullName,
        phone: patient.phone ?? '',
        patientId: patient.id,
        active:
          typeof options?.activeOverride === 'boolean'
            ? options.activeOverride
            : (patient.registrationStatus ?? 'active') === 'active',
        forceLoggedOutAt: null,
        createdAt: patient.enrolledAt || new Date().toISOString(),
      };
      state.users.push(created);
      return created;
    };

    if ((pathname === '/api/users' || pathname === '/api/staff') && method === 'GET') {
      const err = requireAuth(authUser, ['super_admin', 'pt']);
      if (err) return err;
      if (supabase && forceSupabaseProbe) {
        await hydrateStaffUsersOnly(supabase, state, 2500);
      }
      const deletedPatientSet = new Set(
        (state.deleted_patient_ids ?? []).map((v) => v.trim().toLowerCase()),
      );
      const isSuperAdmin = authUser!.role === 'super_admin';
      const ownedPatients = isSuperAdmin
        ? state.patients
        : state.patients.filter(
            (p) =>
              (p.registrationStatus ?? 'active') === 'active' &&
              (p.assignedPtId === authUser!.id || p.delegatedToPtId === authUser!.id),
          );
      const ownedPatientIds = new Set(ownedPatients.map((p) => p.id.toLowerCase()));
      const ownedPatientHns = new Set(
        ownedPatients.map((p) => normalizeHnLookupKey(p.hn)).filter(Boolean),
      );
      const baseUsers = isSuperAdmin
        ? state.users
        : state.users.filter((u) => {
            if (u.role === 'pt') return true;
            if (u.role !== 'patient') return false;
            const uHn = normalizeHnLookupKey(u.username);
            return (
              ownedPatientIds.has(u.id.toLowerCase()) ||
              Boolean(u.patientId && ownedPatientIds.has(u.patientId.toLowerCase())) ||
              Boolean(uHn && ownedPatientHns.has(uHn))
            );
          });
      const unifiedUsers: UserAccount[] = baseUsers.map(publicUser);
      const existingIds = new Set(unifiedUsers.map((u) => u.id.toLowerCase()));
      const existingPatientIds = new Set(
        unifiedUsers.map((u) => (u.patientId ?? '').toLowerCase()).filter(Boolean),
      );
      const existingPatientHns = new Set(
        unifiedUsers
          .filter((u) => u.role === 'patient')
          .map((u) => normalizeHnLookupKey(u.username))
          .filter(Boolean),
      );
      const existingPatientNames = new Set(
        unifiedUsers
          .filter((u) => u.role === 'patient')
          .map((u) => normalizeNameLookupKey(u.fullName))
          .filter(Boolean),
      );
      for (const p of ownedPatients) {
        if ((p.registrationStatus ?? 'active') !== 'active') continue;
        const pidLo = p.id.toLowerCase();
        const pHnNorm = normalizeHnLookupKey(p.hn);
        const pNameNorm = normalizeNameLookupKey(p.fullName);
        if (deletedPatientSet.has(pidLo) || deletedPatientSet.has(p.hn.toLowerCase())) continue;
        if (
          existingIds.has(pidLo) ||
          existingPatientIds.has(pidLo) ||
          (pHnNorm && existingPatientHns.has(pHnNorm)) ||
          (pNameNorm && existingPatientNames.has(pNameNorm))
        ) {
          continue;
        }
        unifiedUsers.push({
          id: p.id,
          username: pHnNorm || p.hn.replace(/[^a-zA-Z0-9]/g, '').toLowerCase(),
          role: 'patient',
          fullName: p.fullName,
          phone: p.phone || '',
          patientId: p.id,
          active: true,
          forceLoggedOutAt: null,
          createdAt: p.enrolledAt || new Date().toISOString(),
        });
        existingIds.add(pidLo);
        existingPatientIds.add(pidLo);
        if (pHnNorm) existingPatientHns.add(pHnNorm);
        if (pNameNorm) existingPatientNames.add(pNameNorm);
      }
      return jsonResponse({ users: unifiedUsers });
    }

    if ((pathname === '/api/users' || pathname === '/api/staff') && method === 'POST') {
      const err = requireAuth(authUser, ['super_admin', 'pt']);
      if (err) return err;
      const body = await readJsonBody<{
        username?: string;
        password?: string;
        role?: string;
        fullName?: string;
        phone?: string;
        specialty?: string;
        licenseNo?: string;
        patientId?: string;
      }>(request);
      if (!body?.username || !body?.password || !body?.role || !body?.fullName) {
        return jsonResponse({ error: 'VALIDATION_ERROR' }, 400);
      }
      const normalizedRole = normalizeStaffRole(body.role);
      if (authUser!.role === 'pt' && normalizedRole !== 'patient') {
        return jsonResponse(
          { error: 'FORBIDDEN', message: 'PT cannot create Admin or PT accounts' },
          403,
        );
      }
      if (supabase) {
        await ensureHydrated(true, true, requestWaitUntil);
      }
      if (state.users.some((u) => u.username.toLowerCase() === body.username!.trim().toLowerCase())) {
        return jsonResponse({ error: 'USERNAME_EXISTS', message: 'ชื่อผู้ใช้นี้มีอยู่ในระบบแล้ว' }, 409);
      }
      const created: StoredUserAccount = {
        id: newRecordId(Boolean(supabase), 'user'),
        username: body.username.trim(),
        passwordHash: await hashPasswordEdge(body.password),
        role: normalizedRole,
        fullName: body.fullName.trim(),
        phone: body.phone?.trim() ?? '',
        specialty: body.specialty?.trim(),
        licenseNo: body.licenseNo?.trim(),
        patientId: body.patientId,
        active: true,
        forceLoggedOutAt: null,
        createdAt: new Date().toISOString(),
      };
      state.users.push(created);
      await persistWithTimeoutBestEffort(
        supabase,
        (db) =>
          db.from('staff_users').upsert(
            {
              id: toSafeUuidOrNull(created.id, state.users) ?? newRecordId(true, 'user'),
              username: created.username,
              password_hash: created.passwordHash,
              full_name: created.fullName,
              phone: created.phone,
              specialty: created.specialty ?? null,
              license_no: created.licenseNo ?? null,
              patient_id: toSafeUuidOrNull(created.patientId, state.users),
              role: created.role,
              active: created.active,
            },
            { onConflict: 'username' },
          ),
        2000,
        'create_user',
        requestWaitUntil,
      );
      recordAudit({
        eventType: 'USER_CREATED',
        actorRole: authUser!.role,
        actorId: authUser!.id,
        actorName: authUser!.fullName,
        ipAddress: clientIp,
        deviceId: clientDeviceId,
        targetId: created.id,
        detail: `Created ${normalizedRole} account @${created.username}`,
      });
      return jsonResponse({ ok: true, user: publicUser(created) }, 201);
    }

    const userResetMatch = pathname.match(/^\/api\/(?:users|staff)\/([^/]+)\/reset-password$/);
    if (userResetMatch && method === 'POST') {
      const err = requireAuth(authUser, ['super_admin', 'pt']);
      if (err) return err;
      let target = state.users.find(
        (u) => u.id === userResetMatch[1] || u.patientId === userResetMatch[1],
      );
      if (!target && supabase) {
        await ensureHydrated(true, true, requestWaitUntil);
        target = state.users.find(
          (u) => u.id === userResetMatch[1] || u.patientId === userResetMatch[1],
        );
      }
      const body = await readJsonBody<{ newPassword?: string }>(request);
      const nextPass = body?.newPassword || 'Patient@2026';
      let materializedVirtualPatient = false;
      if (!target) {
        const linkedPat = findPatientLinkedToUserKey(userResetMatch[1]);
        if (linkedPat) {
          target = await upsertPatientMirrorInStateUsers(linkedPat, { rawPassword: nextPass });
          materializedVirtualPatient = true;
        }
      }
      if (!target) return jsonResponse({ error: 'USER_NOT_FOUND' }, 404);
      if (authUser!.role === 'pt' && target.role !== 'patient') {
        return jsonResponse(
          { error: 'FORBIDDEN', message: 'PT can only reset Patient passwords' },
          403,
        );
      }
      if (!materializedVirtualPatient) {
        target.passwordHash = await hashPasswordEdge(nextPass);
      }
      await persistToSupabase(supabase, async (db) => {
        if (materializedVirtualPatient || target!.role === 'patient') {
          await persistPatientStaffUserCompat(db, target!);
          return { error: null };
        }
        return db.from('staff_users').update({ password_hash: target!.passwordHash }).eq('id', target!.id);
      });
      recordAudit({
        eventType: 'PASSWORD_RESET',
        actorRole: authUser!.role,
        actorId: authUser!.id,
        actorName: authUser!.fullName,
        ipAddress: clientIp,
        deviceId: clientDeviceId,
        targetId: target.id,
        detail: `Reset password for @${target.username}`,
      });
      return jsonResponse({ ok: true });
    }

    const userMatch = pathname.match(/^\/api\/(?:users|staff)\/([^/]+)$/);
    if (userMatch && (method === 'PUT' || method === 'PATCH')) {
      const err = requireAuth(authUser);
      if (err) return err;
      const actor = authUser!;
      const actorIsAdmin = isAdminRole(actor.role);
      let target = state.users.find((u) => u.id === userMatch[1] || u.patientId === userMatch[1]);
      if (!target && supabase) {
        await ensureHydrated(true, true, requestWaitUntil);
        target = state.users.find((u) => u.id === userMatch[1] || u.patientId === userMatch[1]);
      }
      const body =
        (await readJsonBody<
          Partial<UserAccount> & { license_number?: string; license_no?: string }
        >(request)) ?? {};
      const linkedPat = !target ? findPatientLinkedToUserKey(userMatch[1]) : undefined;
      if (!target && !linkedPat) return jsonResponse({ error: 'USER_NOT_FOUND' }, 404);
      const effectiveTargetId = target ? target.id : linkedPat!.id;
      const effectiveTargetRole: UserRole = target ? target.role : 'patient';
      if (!actorIsAdmin && effectiveTargetId !== actor.id && effectiveTargetRole !== 'patient') {
        return jsonResponse(
          { error: 'FORBIDDEN', message: 'PT cannot edit Admin or other PT accounts' },
          403,
        );
      }
      if (
        actor.role === 'patient' &&
        effectiveTargetId !== actor.id &&
        effectiveTargetId !== actor.patientId
      ) {
        return jsonResponse({ error: 'FORBIDDEN' }, 403);
      }
      let materializedVirtualPatient = false;
      if (!target && linkedPat) {
        target = await upsertPatientMirrorInStateUsers(linkedPat, {
          activeOverride: actorIsAdmin && typeof body.active === 'boolean' ? body.active : undefined,
        });
        materializedVirtualPatient = true;
      }
      if (!target) return jsonResponse({ error: 'USER_NOT_FOUND' }, 404);
      if (body.fullName !== undefined) target.fullName = body.fullName;
      if (body.phone !== undefined) target.phone = body.phone;
      if (body.specialty !== undefined && actor.role !== 'patient') target.specialty = body.specialty;
      // Strict RBAC Field Lock: Only Hospital Admin (ADMIN / SUPER_ADMIN) may modify licenseNo / license_number; PT keeps DB value.
      const requestedLicense = body.licenseNo ?? body.license_number ?? body.license_no;
      if (requestedLicense !== undefined && actorIsAdmin) {
        target.licenseNo = String(requestedLicense).trim() || undefined;
      }
      if (body.avatarUrl !== undefined) {
        target.avatarUrl = await uploadStaffAvatarIfNeeded(supabase, target.id, body.avatarUrl);
      }
      if (body.bio !== undefined) target.bio = body.bio;
      if (body.role !== undefined && actorIsAdmin) target.role = normalizeStaffRole(body.role);
      if (body.active !== undefined && actorIsAdmin) target.active = body.active;

      await persistToSupabase(supabase, async (db) => {
        if (materializedVirtualPatient || target!.role === 'patient') {
          await persistPatientStaffUserCompat(db, target!);
          return { error: null };
        }
        return db
          .from('staff_users')
          .update({
            full_name: target!.fullName,
            phone: target!.phone,
            specialty: target!.specialty ?? null,
            license_no: target!.licenseNo ?? null,
            role: target!.role,
            active: target!.active,
          })
          .eq('id', target!.id);
      });
      const extendedProfilePatch = stripUnsupportedColumnsForWrite(
        'staff_users',
        stripOversizedBase64ForDb({
          avatar_url: target!.avatarUrl ?? null,
          bio: target!.bio ?? null,
        }),
      );
      if (Object.keys(extendedProfilePatch).length > 0) {
        await persistToSupabase(supabase, async (db) => {
          const res = (await db
            .from('staff_users')
            .update(extendedProfilePatch)
            .eq('id', target!.id)) as { error?: unknown } | undefined;
          if (res?.error) {
            recordUnsupportedColumn('staff_users', res.error);
          }
          return res;
        });
      }
      if (body.avatarUrl !== undefined || body.bio !== undefined) {
        await persistStaffProfileToStorageManifest(supabase, {
          id: target.id,
          username: target.username,
          avatarUrl: target.avatarUrl,
          bio: target.bio,
          updatedAt: new Date().toISOString(),
        });
      }

      recordAudit({
        eventType: 'USER_UPDATED',
        actorRole: actor.role,
        actorId: actor.id,
        actorName: actor.fullName,
        ipAddress: clientIp,
        deviceId: clientDeviceId,
        targetId: target.id,
        detail: `Updated user @${target.username}`,
      });
      return jsonResponse({ user: publicUser(target) });
    }

    const userDeleteItemMatch = pathname.match(/^\/api\/(?:users|staff|physiotherapists)\/([^/]+)$/);
    const isUserCollectionDelete =
      (pathname === '/api/users' || pathname === '/api/staff' || pathname === '/api/physiotherapists') &&
      method === 'DELETE';
    if ((userDeleteItemMatch || isUserCollectionDelete) && method === 'DELETE') {
      const err = requireAuth(authUser, ['super_admin']);
      if (err) return err;
      const rawTargetKey = await resolveDeleteTargetKey(
        request,
        reqUrl,
        userDeleteItemMatch?.[1],
        ['id', 'userId', 'username', 'email'],
      );
      const cleanKeyLower = rawTargetKey.replace(/^@/, '').toLowerCase();
      let idx = state.users.findIndex(
        (u) =>
          u.id === rawTargetKey ||
          (cleanKeyLower.length > 0 && u.username.toLowerCase() === cleanKeyLower),
      );
      const removed = idx !== -1 ? state.users.splice(idx, 1)[0] : undefined;
      const effectiveId = removed?.id ?? rawTargetKey;
      const deletedIdentifiers = [
        rawTargetKey,
        cleanKeyLower,
        removed?.id,
        removed?.username,
        removed?.username?.toLowerCase(),
      ].filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
      if (deletedIdentifiers.length > 0) {
        state.deleted_user_ids = Array.from(
          new Set([...(state.deleted_user_ids ?? []), ...deletedIdentifiers]),
        );
      }

      // Unassign patients referencing this staff / PT user so no orphan references remain
      for (const p of state.patients) {
        if (
          p.assignedPtId === effectiveId ||
          (rawTargetKey && p.assignedPtId === rawTargetKey)
        ) {
          p.assignedPtId = '';
        }
        if (
          p.delegatedToPtId === effectiveId ||
          (rawTargetKey && p.delegatedToPtId === rawTargetKey)
        ) {
          p.delegatedToPtId = null;
          p.delegationNote = null;
          p.delegationDate = null;
        }
      }
      state.active_sessions = state.active_sessions.filter(
        (s) => s.userId !== effectiveId && s.userId !== rawTargetKey,
      );

      const removedHnNorm = removed ? normalizeHnLookupKey(removed.username) : normalizeHnLookupKey(rawTargetKey);
      const removedNameNorm = removed ? normalizeNameLookupKey(removed.fullName) : '';
      const linkedPatient = removed
        ? state.patients.find(
            (p) =>
              (removed.patientId && p.id === removed.patientId) ||
              p.id === removed.id ||
              p.hn.toLowerCase() === removed.username.toLowerCase() ||
              (removedHnNorm && normalizeHnLookupKey(p.hn) === removedHnNorm) ||
              (removed.role === 'patient' &&
                removedNameNorm &&
                normalizeNameLookupKey(p.fullName) === removedNameNorm),
          )
        : state.patients.find(
            (p) =>
              p.id === rawTargetKey ||
              (cleanKeyLower.length > 0 && p.hn.toLowerCase() === cleanKeyLower) ||
              (removedHnNorm && normalizeHnLookupKey(p.hn) === removedHnNorm),
          );
      const linkedPatientId = linkedPatient?.id ?? removed?.patientId ?? null;
      const derivedHn = (() => {
        if (linkedPatient?.hn) return linkedPatient.hn;
        if (removed && removed.role !== 'patient') return null;
        const cleanUsr = (removed?.username ?? rawTargetKey).replace(/^@+/, '');
        const m = cleanUsr.match(/^hn[-_\s]*([a-zA-Z0-9]+)$/i);
        return m?.[1] ? `HN-${m[1].toUpperCase()}` : removed ? cleanUsr || null : null;
      })();
      if (linkedPatientId || derivedHn) {
        purgePatientInMemory(linkedPatientId ?? derivedHn ?? rawTargetKey, linkedPatient ?? null);
      }

      try {
        await purgeUserInSupabaseBestEffort(supabase, {
          rawId: rawTargetKey,
          matchedUserId: removed?.id ?? linkedPatient?.id,
          username: removed?.username ?? (derivedHn ? normalizeHnLookupKey(derivedHn) : undefined),
          role: removed?.role ?? (linkedPatient ? 'patient' : undefined),
          fullName: removed?.fullName ?? linkedPatient?.fullName,
          linkedPatientId,
          linkedHn: derivedHn,
        });
      } catch {
        // Best-effort purge never fails delete
      }

      recordAudit({
        eventType: 'USER_DELETED',
        actorRole: authUser!.role,
        actorId: authUser!.id,
        actorName: authUser!.fullName,
        ipAddress: clientIp,
        deviceId: clientDeviceId,
        targetId: effectiveId || 'unknown',
        detail: linkedPatientId
          ? `Deleted user @${removed?.username ?? rawTargetKey} and cascaded patient ${linkedPatientId}`
          : `Deleted user @${removed?.username ?? rawTargetKey}`,
      });
      return jsonResponse({
        ok: true,
        deleted: true,
        id: effectiveId,
        cascadedPatientId: linkedPatientId,
      });
    }

    // ========================
    // 3. BIOMETRICS & KIOSK FACE AUTH
    // ========================
    if (pathname === '/api/biometric/check-duplicate' && method === 'POST') {
      const body = await readJsonBody<{
        masterEmbedding?: unknown;
        centerEmbedding?: unknown;
        geometricRatios?: GeometricAnthropometricRatios;
        excludePatientId?: string;
      }>(request);
      const validMaster = isValidBiometricVector(body?.masterEmbedding)
        ? (body!.masterEmbedding as number[])
        : null;
      const validCenter = isValidBiometricVector(body?.centerEmbedding)
        ? (body!.centerEmbedding as number[])
        : null;
      const primaryVec = validMaster ?? validCenter;
      if (!primaryVec) {
        return jsonResponse({ error: 'VALIDATION_ERROR' }, 400);
      }

      const duplicate = await findDuplicateEnrolledFace({
        masterEmbedding: primaryVec,
        centerEmbedding: validCenter ?? undefined,
        geometricRatios: body?.geometricRatios ?? null,
        excludePatientId: typeof body?.excludePatientId === 'string' ? body.excludePatientId : undefined,
        waitUntil: runWaitUntil,
      });

      if (!duplicate) {
        const resPayload: DuplicateFaceCheckResponse = { duplicate: false };
        return jsonResponse(resPayload);
      }

      const isAuthorizedStaff = authUser?.role === 'super_admin' || authUser?.role === 'pt';
      if (isAuthorizedStaff) {
        const staffPayload: DuplicateFaceCheckResponse = {
          duplicate: true,
          similarityPercent: duplicate.similarityPercent,
          existingPatient: {
            id: duplicate.id,
            hn: duplicate.hn,
            fullName: duplicate.fullName,
          },
          message: `ตรวจพบใบหน้าซ้ำกับบัญชีที่มีอยู่แล้วในระบบ: ${duplicate.fullName} (${duplicate.hn}) (ความคล้าย ${duplicate.similarityPercent.toFixed(1)}%) กรุณาอัปเดตใบหน้าในบัญชีเดิมแทนการสร้างบัญชีใหม่`,
        };
        return jsonResponse(staffPayload);
      }

      // Privacy-safe response for unauthenticated callers (ZERO other patient PII leaked)
      const publicPayload: DuplicateFaceCheckResponse = {
        duplicate: true,
        similarityPercent: duplicate.similarityPercent,
        message: 'ใบหน้านี้มีบัญชีอยู่ในระบบแล้ว กรุณากลับไปสแกนหน้าเข้าสู่ระบบ หรือติดต่อเจ้าหน้าที่',
      };
      return jsonResponse(publicPayload);
    }

    if (pathname === '/api/biometric/enroll' && method === 'POST') {
      const err = requireAuth(authUser, ['super_admin', 'pt']);
      if (err) return err;
      const body = await readJsonBody<{
        hn?: string;
        fullName?: string;
        age?: number;
        gender?: string;
        phone?: string;
        diagnosis?: string;
        careGroup?: ElderlyCareGroup;
        affectedSide?: AffectedSide;
        motorAssessmentScore?: number;
        adlDressingScore?: number;
        maxSafeRomDeg?: number;
        universalHealthLinkCode?: string;
        assignedPtId?: string;
        nextAppointmentDate?: string;
        username?: string;
        password?: string;
        skipFaceScan?: boolean;
        faceBiometricStatus?: 'PENDING' | 'VERIFIED';
        faceImageUrl?: string;
        faceImageUrls?: unknown;
        angleImageUrls?: unknown;
        frontalCentroid?: unknown;
        overallCentroid?: unknown;
        rawFrames?: { pose?: string; vector?: unknown; qualityScore?: number }[];
        masterEmbedding?: unknown;
        angleEmbeddings?: unknown;
        exemplarEmbeddings?: unknown;
        biometricEngine?: 'human-faceres-1024d' | 'arcface-onnx' | 'hybrid-512d';
        geometricRatios?: GeometricAnthropometricRatios;
        framesCaptured?: number;
        qualityScore?: number;
        rehabSchedules?: unknown;
      }>(request);

      const isPendingSkip = Boolean(body?.skipFaceScan);
      const valid120Payload =
        Boolean(body) &&
        isValidBiometricVector(body?.masterEmbedding) &&
        normalizeAngleEmbeddingsInput(body?.angleEmbeddings) !== null;
      const valid10ShotPayload =
        Boolean(body) &&
        isValidBiometricVector(body?.frontalCentroid) &&
        isValidBiometricVector(body?.overallCentroid, (body?.frontalCentroid as number[])?.length) &&
        Array.isArray(body?.rawFrames) &&
        body!.rawFrames.length >= 10 &&
        body!.rawFrames.every(
          (f) =>
            (f.pose === 'front' || f.pose === 'left' || f.pose === 'right' || f.pose === 'nod') &&
            isValidBiometricVector(f.vector, (body?.frontalCentroid as number[])?.length) &&
            typeof f.qualityScore === 'number' &&
            f.qualityScore > 0,
        );

      if (
        !body ||
        typeof body.hn !== 'string' ||
        body.hn.length < 2 ||
        typeof body.fullName !== 'string' ||
        body.fullName.length < 2 ||
        typeof body.age !== 'number' ||
        !Number.isInteger(body.age) ||
        body.age < 1 ||
        body.age > 120 ||
        (!isPendingSkip && !valid10ShotPayload && !valid120Payload)
      ) {
        return jsonResponse({ error: 'VALIDATION_ERROR' }, 400);
      }

      const patientId = newRecordId(Boolean(supabase), 'pat');
      const assignedPtId =
        authUser!.role === 'pt'
          ? authUser!.id
          : body.assignedPtId || state.users.find((u) => u.role === 'pt')?.id || authUser!.id;
      const initialSchedules = normalizeInitialRehabSchedules(body.rehabSchedules, patientId, assignedPtId);
      const nextAppt =
        initialSchedules.length > 0
          ? resolveNextAppointmentDate({
              rehabSchedules: initialSchedules,
              fallbackNextAppointmentDate: body.nextAppointmentDate ?? '',
              todayIso: resolveClinicTodayDateContext(
                (body as { clientTodayIso?: string }).clientTodayIso,
              ).todayIso,
            })
          : body.nextAppointmentDate ?? '';

      const rawFrames = (!isPendingSkip && Array.isArray(body.rawFrames) ? body.rawFrames : []) as {
        pose: 'front' | 'left' | 'right' | 'nod';
        vector: number[];
        qualityScore: number;
      }[];

      const resolvedAngles = !isPendingSkip
        ? normalizeAngleEmbeddingsInput(body.angleEmbeddings) ??
          buildAngleEmbeddingsFromPayload(
            body.angleEmbeddings,
            isValidBiometricVector(body.frontalCentroid) ? l2Normalize(body.frontalCentroid) : l2Normalize(body.masterEmbedding as number[]),
            isValidBiometricVector(body.overallCentroid) ? l2Normalize(body.overallCentroid) : l2Normalize(body.masterEmbedding as number[]),
            rawFrames,
          )
        : undefined;
      const masterVec = !isPendingSkip
        ? isValidBiometricVector(body.masterEmbedding)
          ? l2Normalize(body.masterEmbedding)
          : isValidBiometricVector(body.overallCentroid)
            ? l2Normalize(body.overallCentroid)
            : resolvedAngles!.center
        : undefined;
      const frontalVec = !isPendingSkip
        ? isValidBiometricVector(body.frontalCentroid)
          ? l2Normalize(body.frontalCentroid)
          : resolvedAngles!.center
        : undefined;
      const exemplarList =
        !isPendingSkip && masterVec
          ? parseExemplarArrayInput(body.exemplarEmbeddings, masterVec.length)
          : [];
      const resolvedBiometricEngine: PatientRecord['biometricEngine'] = !isPendingSkip && masterVec
        ? body.biometricEngine ?? (masterVec.length >= 768 ? 'human-faceres-1024d' : undefined)
        : undefined;
      const framesCaptured = isPendingSkip
        ? 0
        : typeof body.framesCaptured === 'number' && body.framesCaptured > 0
          ? body.framesCaptured
          : Math.max(rawFrames.length, 120);
      const qualityScore = typeof body.qualityScore === 'number' ? body.qualityScore : 0.96;

      if (!isPendingSkip && masterVec) {
        const duplicate = await findDuplicateEnrolledFace({
          masterEmbedding: masterVec,
          centerEmbedding: resolvedAngles?.center ?? frontalVec,
          geometricRatios: body.geometricRatios ?? null,
          waitUntil: runWaitUntil,
        });
        if (duplicate) {
          recordAudit({
            eventType: 'DUPLICATE_FACE_ENROLLMENT_BLOCKED',
            actorRole: authUser!.role,
            actorId: authUser!.id,
            actorName: authUser!.fullName,
            ipAddress: clientIp,
            deviceId: clientDeviceId,
            targetId: duplicate.id,
            detail: `Blocked duplicate face enrollment for ${body.fullName} (${body.hn}); matches existing ${duplicate.fullName} (${duplicate.hn}) at ${duplicate.similarityPercent}%`,
          });
          return jsonResponse(
            {
              error: 'DUPLICATE_FACE_ENROLLMENT',
              similarityPercent: duplicate.similarityPercent,
              existingPatient: {
                id: duplicate.id,
                hn: duplicate.hn,
                fullName: duplicate.fullName,
              },
              message: `ตรวจพบใบหน้าซ้ำกับบัญชีที่มีอยู่แล้วในระบบ: ${duplicate.fullName} (${duplicate.hn}) (ความคล้าย ${duplicate.similarityPercent.toFixed(1)}%) ห้ามสร้างบัญชีซ้ำเพราะจะทำให้การสแกนหน้า Kiosk สับสน กรุณาอัปเดตใบหน้าในบัญชีเดิมแทน`,
            },
            409,
          );
        }
      }

      const faceStatus: 'PENDING' | 'VERIFIED' = isPendingSkip
        ? 'PENDING'
        : body.faceBiometricStatus ?? 'VERIFIED';
      const gender = body.gender || 'ชาย';
      const faceBundle = await uploadMultiAngleFaceBundle(supabase, patientId, {
        faceImageUrl: body.faceImageUrl,
        angleImageUrls: body.angleImageUrls,
        faceImageUrls: body.faceImageUrls,
      });
      const storedFaceImageUrl = faceBundle.primaryFaceImageUrl;

      const patient: PatientRecord = {
        id: patientId,
        hn: body.hn,
        fullName: body.fullName,
        age: body.age,
        gender,
        phone: body.phone ?? '',
        diagnosis: body.diagnosis ?? 'General Rehabilitation',
        careGroup: (body.careGroup ?? 'ELDERLY_GENERAL') as ElderlyCareGroup,
        affectedSide: (body.affectedSide ?? 'NONE') as AffectedSide,
        motorAssessmentScore: clampScore(body.motorAssessmentScore, 0, 6, 3),
        adlDressingScore: clampScore(body.adlDressingScore, 0, 5, 3),
        maxSafeRomDeg:
          typeof body.maxSafeRomDeg === 'number' && Number.isFinite(body.maxSafeRomDeg)
            ? Math.max(30, Math.min(180, body.maxSafeRomDeg))
            : 150,
        universalHealthLinkCode:
          typeof body.universalHealthLinkCode === 'string' && body.universalHealthLinkCode.trim()
            ? body.universalHealthLinkCode.trim().toUpperCase()
            : generateUniversalLinkCode(patientId),
        assignedPtId,
        delegatedToPtId: null,
        delegationNote: null,
        delegationDate: null,
        nextAppointmentDate: nextAppt,
        registrationStatus: 'active',
        enrolledAt: new Date().toISOString(),
        faceBiometricStatus: faceStatus,
        faceFramesCount: framesCaptured,
        faceImageUrl: storedFaceImageUrl,
        faceImageUrls: faceBundle.faceImageUrls,
        angleImageUrls: faceBundle.angleImageUrls,
        masterEmbedding: masterVec,
        angleEmbeddings: resolvedAngles,
        ...(exemplarList.length > 0 ? { exemplarEmbeddings: exemplarList } : {}),
        ...(resolvedBiometricEngine ? { biometricEngine: resolvedBiometricEngine } : {}),
        ...(body.geometricRatios ? { geometricRatios: body.geometricRatios } : {}),
        rehabSchedules: initialSchedules,
        biometricHistory:
          !isPendingSkip && frontalVec && masterVec
            ? {
                frontal_centroid: frontalVec,
                overall_centroid: masterVec,
                raw_frames: rawFrames,
              }
            : undefined,
      };

      const enrolledAtIso = new Date().toISOString();
      if (!isPendingSkip && masterVec) {
        patient.biometricUpdatedAt = enrolledAtIso;
      }
      const compactExemplars =
        masterVec && exemplarList.length > 0
          ? normalizeCompactExemplars(exemplarList, masterVec.length, 9)
          : [];
      if (compactExemplars.length > 0) {
        patient.exemplarEmbeddings = compactExemplars;
      }
      const patientDualWriteCols = buildPatientDualWriteColumns(patient, {
        updatedAtIso: enrolledAtIso,
        includeProfileFields: true,
      });
      const safeAssignedPtUuid = toSafeUuidOrNull(patient.assignedPtId, state.users);
      const safeActorUuid = toSafeUuidOrNull(authUser!.id, state.users);

      // 1. Always update authoritative in-memory state FIRST so transient DB errors never drop the enrollment
      state.patients = state.patients.filter(
        (existing) => existing.id !== patient.id && existing.hn.toLowerCase() !== patient.hn.toLowerCase(),
      );
      state.patients.push(patient);

      const compactAngleRows: {
        patientId: string;
        patientName: string;
        pose: BiometricPose;
        vector: number[];
        qualityScore: number;
      }[] =
        !isPendingSkip && frontalVec && masterVec && resolvedAngles
          ? [
              { patientId, patientName: body.fullName!, pose: 'front' as BiometricPose, vector: resolvedAngles.center, qualityScore },
              { patientId, patientName: body.fullName!, pose: 'left' as BiometricPose, vector: resolvedAngles.left, qualityScore },
              { patientId, patientName: body.fullName!, pose: 'right' as BiometricPose, vector: resolvedAngles.right, qualityScore },
              { patientId, patientName: body.fullName!, pose: 'nod' as BiometricPose, vector: resolvedAngles.down, qualityScore },
            ]
          : [];

      if (!isPendingSkip && frontalVec && masterVec && resolvedAngles) {
        const templateRows =
          rawFrames.length > 0
            ? rawFrames.map((f) => ({
                patientId,
                patientName: body.fullName!,
                pose: f.pose as BiometricPose,
                vector: f.vector,
                qualityScore: f.qualityScore,
              }))
            : compactAngleRows;
        state.face_templates = state.face_templates.filter((t) => t.patientId !== patientId);
        if (masterVec.length === FACE_EMBEDDING_DIM) {
          state.face_templates.push(
            {
              patientId,
              patientName: body.fullName,
              pose: 'frontal_centroid',
              vector: frontalVec,
            },
            {
              patientId,
              patientName: body.fullName,
              pose: 'overall_centroid',
              vector: masterVec,
            },
            ...templateRows.map((f) => ({
              patientId,
              patientName: body.fullName,
              pose: f.pose,
              vector: f.vector,
            })),
          );
        }
      }

      const defaultCourse: PatientCourseRecord = {
        id: newRecordId(Boolean(supabase), 'course'),
        patientId,
        title: `${body.fullName} — แผนฟื้นฟูสมรรถภาพ`,
        weeklySchedule: defaultWeeklySchedule(),
        cognitiveModpackId: 'modpack-core-99',
        updatedAt: enrolledAtIso,
      };
      state.patient_courses = state.patient_courses.filter((c) => c.patientId !== patientId);
      state.patient_courses.push(defaultCourse);

      const createdPatUser = await upsertPatientMirrorInStateUsers(patient, {
        rawPassword: body.password || 'Patient@2026',
        customUsername: body.username,
        activeOverride: true,
      });

      // 2. Persist durably to Supabase with generous 6000ms budget + Cloudflare waitUntil guarantee
      const persistRes = await persistWithTimeoutBestEffort(
        supabase,
        async (db) => {
          const patWrite = await writePatientRowWithFramesFallback(
            db,
            'insert',
            {
              id: patient.id,
              hn: patient.hn,
              full_name: patient.fullName,
              age: patient.age,
              phone: patient.phone,
              diagnosis: patient.diagnosis,
              assigned_pt_id: safeAssignedPtUuid,
              next_appointment_date: patient.nextAppointmentDate || null,
              registration_status: 'active',
              face_image_url: storedFaceImageUrl ?? null,
              ...patientDualWriteCols,
              history: buildPatientHistoryPayload(patient),
              updated_at: enrolledAtIso,
            },
            undefined,
            false,
          );

          let bioWrite: { ok: boolean; errorMessage?: string } = { ok: true };
          const secondaryTasks: Promise<unknown>[] = [
            persistPatientStaffUserCompat(db, createdPatUser),
            upsertCourseSafeToSupabase(db, {
              id: defaultCourse.id,
              patient_id: defaultCourse.patientId,
              title: defaultCourse.title,
              weekly_schedule: defaultCourse.weeklySchedule,
              cognitive_modpack_id: defaultCourse.cognitiveModpackId,
              updated_at: defaultCourse.updatedAt,
            }),
          ];

          if (!isPendingSkip && masterVec && resolvedAngles && frontalVec) {
            secondaryTasks.push(
              upsertPatientBiometricsCompat(db, {
                patient_id: patientId,
                hn: patient.hn,
                master_embedding: masterVec,
                angle_embeddings: resolvedAngles,
                exemplar_embeddings: compactExemplars,
                ...(patient.geometricRatios ? { geometric_ratios: patient.geometricRatios } : {}),
                biometric_engine: resolvedBiometricEngine ?? null,
                model_version: resolvedBiometricEngine ?? null,
                embedding_dim: masterVec.length,
                frame_count: framesCaptured,
                frames_captured: framesCaptured,
                quality_score: qualityScore,
                avatar_url: storedFaceImageUrl ?? null,
                updated_at: enrolledAtIso,
              }).then((r) => {
                bioWrite = r;
                return r;
              }),
            );
            secondaryTasks.push(
              insertFaceEnrollmentWithCompatShotCount(db, {
                patient_id: patientId,
                shot_count: framesCaptured,
                liveness_verified: true,
                enrolled_by: safeActorUuid,
              }),
            );
            // Persist at most 6 compact centroids (never 120 raw rows) and only when 512-D pgvector matches
            if (masterVec.length === FACE_EMBEDDING_DIM) {
              secondaryTasks.push(
                Promise.resolve(
                  db.from('face_templates').insert([
                    { patient_id: patientId, pose: 'frontal_centroid', embedding: frontalVec, quality_score: qualityScore },
                    { patient_id: patientId, pose: 'overall_centroid', embedding: masterVec, quality_score: qualityScore },
                    ...compactAngleRows.map((f) => ({
                      patient_id: patientId,
                      pose: f.pose,
                      embedding: f.vector,
                      quality_score: f.qualityScore,
                    })),
                  ]),
                ).catch(() => {}),
              );
            }
          }

          await Promise.allSettled(secondaryTasks);

          // Automatic single retry for patient_biometrics if first attempt hit a transient cold-start hiccup
          if (!isPendingSkip && masterVec && resolvedAngles && !bioWrite.ok) {
            await new Promise((resolve) => setTimeout(resolve, 250));
            bioWrite = await upsertPatientBiometricsCompat(db, {
              patient_id: patientId,
              hn: patient.hn,
              master_embedding: masterVec,
              angle_embeddings: resolvedAngles,
              exemplar_embeddings: compactExemplars,
              ...(patient.geometricRatios ? { geometric_ratios: patient.geometricRatios } : {}),
              biometric_engine: resolvedBiometricEngine ?? null,
              model_version: resolvedBiometricEngine ?? null,
              embedding_dim: masterVec.length,
              frame_count: framesCaptured,
              frames_captured: framesCaptured,
              quality_score: qualityScore,
              avatar_url: storedFaceImageUrl ?? null,
              updated_at: enrolledAtIso,
            });
          }

          if (!patWrite.ok) {
            return {
              error: { message: patWrite.errorMessage || 'patients_insert_failed' },
              persisted: false,
            };
          }
          if (!isPendingSkip && masterVec && !bioWrite.ok) {
            console.warn(
              '[cloudRouter] biometric_enroll saved patients.history but patient_biometrics failed:',
              bioWrite.errorMessage,
            );
          }
          return { error: null, persisted: true };
        },
        9500,
        'biometric_enroll',
        requestWaitUntil,
      );

      if (!persistRes.persisted) {
        (patient as { pendingDbFlushAt?: number }).pendingDbFlushAt = Date.now();
      } else {
        delete (patient as { pendingDbFlushAt?: number }).pendingDbFlushAt;
      }

      recordAudit({
        eventType: isPendingSkip ? 'PATIENT_REGISTERED_PENDING_FACE' : 'PATIENT_ENROLLED_120_FACE_ID',
        actorRole: authUser!.role,
        actorId: authUser!.id,
        actorName: authUser!.fullName,
        ipAddress: clientIp,
        deviceId: clientDeviceId,
        targetId: patientId,
        detail: isPendingSkip
          ? `Registered patient ${body.fullName} (${body.hn}) — Face ID pending`
          : `Enrolled patient ${body.fullName} (${body.hn}) with ${framesCaptured}-frame 3D Face ID`,
      });

      invalidateBiometricCaches();
      return jsonResponse({ ok: true, patient, course: defaultCourse, persisted: persistRes.persisted }, 201);
    }

    if (pathname === '/api/biometrics/stats' && method === 'GET') {
      if (
        !forceSupabaseProbe &&
        lastBiometricStatsCache &&
        Date.now() - lastBiometricStatsCache.at < STATS_CACHE_TTL_MS
      ) {
        return jsonResponse(lastBiometricStatsCache.payload);
      }

      // O(1) Hospital-Scale Stats Fast Path via Migration 014 (`count_active_biometric_patients_1024`):
      // Reports accurate 10,000 - 100,000+ active patient counts in <5ms without downloading rows!
      if (supabase && !isSupabaseCircuitOpen(supabase) && Date.now() >= hnsw1024RetryAfterMs) {
        try {
          const statsRpc = await Promise.race([
            supabase.rpc('count_active_biometric_patients_1024'),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 2200)),
          ]);
          if (
            statsRpc &&
            !statsRpc.error &&
            Array.isArray(statsRpc.data) &&
            statsRpc.data.length > 0
          ) {
            const sRow = statsRpc.data[0] as Record<string, unknown>;
            const totalAct = Number(sRow.total_active_patients);
            const compat1024 = Number(sRow.compatible_1024_count);
            const vecRows = Number(sRow.hnsw_vector_rows);
            if (
              Number.isFinite(totalAct) &&
              Number.isFinite(compat1024) &&
              Number.isFinite(vecRows) &&
              vecRows > 0
            ) {
              hnsw1024RpcAvailable = true;
              hnswStatsCache = {
                at: Date.now(),
                totalActivePatients: totalAct,
                compatible1024Count: compat1024,
                hnswVectorRows: vecRows,
              };
              const payload: BiometricLibraryStatsResponse = {
                totalActivePatients: totalAct,
                compatibleTemplatesCount: compat1024,
                versionMismatchCount: 0,
                missingTemplateCount: Math.max(0, totalAct - compat1024),
                filteredOutCount: 0,
                activeEngine: 'human-faceres-1024d',
                activeDimension: ACTIVE_BIOMETRIC_DIM,
                activePipelineVersion: ACTIVE_BIOMETRIC_PIPELINE_VERSION,
                dbSynced: true,
                updatedAt: new Date().toISOString(),
              };
              lastBiometricStatsCache = { at: Date.now(), payload };
              return jsonResponse(payload);
            }
          }
        } catch {
          // Fall back cleanly to standard metadata stats fetch
        }
      }

      const shouldWarmVerifyCache =
        (reqUrl.searchParams.get('warm') === '1' || forceSupabaseProbe) &&
        hnsw1024RpcAvailable !== true &&
        Boolean(supabase) &&
        !isSupabaseCircuitOpen(supabase!) &&
        (forceSupabaseProbe ||
          lastLiveBioHydratedAt === 0 ||
          Date.now() - lastLiveBioHydratedAt >= LIVE_BIO_REFRESH_MS);
      if (shouldWarmVerifyCache && supabase) {
        const warmStartedAt = Date.now();
        runWaitUntil(
          hydrateBiometricsLiveFromSupabase(supabase, state, 7000, {
            tripCircuitOnTimeout: false,
            allowCircuitProbe: forceSupabaseProbe,
            waitUntil: runWaitUntil,
          })
            .then((syncRes) => {
              if (syncRes.ok) {
                lastLiveBioHydratedAt = warmStartedAt;
                disposeRustTopKCache();
              }
            })
            .catch(() => {}),
        );
      }
      if (supabase && !isSupabaseCircuitOpen(supabase)) {
        const meta = await fetchBiometricLibraryStatsFromSupabase(supabase, state, 4500);
        if (meta.ok) {
          const payload: BiometricLibraryStatsResponse = {
            totalActivePatients: meta.totalActivePatients,
            compatibleTemplatesCount: meta.compatibleTemplatesCount,
            versionMismatchCount: meta.versionMismatchCount,
            missingTemplateCount: meta.missingTemplateCount,
            filteredOutCount: meta.filteredOutCount,
            activeEngine: 'human-faceres-1024d',
            activeDimension: ACTIVE_BIOMETRIC_DIM,
            activePipelineVersion: ACTIVE_BIOMETRIC_PIPELINE_VERSION,
            dbSynced: true,
            updatedAt: new Date().toISOString(),
          };
          lastBiometricStatsCache = { at: Date.now(), payload };
          return jsonResponse(payload);
        }
        if (meta.errorCode === 'PERMISSION_DENIED') {
          return jsonResponse(
            {
              error: 'PERMISSION_DENIED',
              reasonCode: 'PERMISSION_DENIED',
              message: 'Permission denied while reading biometric library stats',
            },
            403,
          );
        }
      }

      const dbSynced = !supabase;

      const deletedPatientSet = new Set(state.deleted_patient_ids ?? []);
      const deletedPatientLower = new Set(
        (state.deleted_patient_ids ?? []).map((x) => x.trim().toLowerCase()).filter(Boolean),
      );
      const inactiveUserPatientIds = new Set(
        state.users.filter((u) => !u.active && u.patientId).map((u) => u.patientId as string),
      );
      let totalActivePatients = 0;
      let compatibleTemplatesCount = 0;
      let versionMismatchCount = 0;
      let missingTemplateCount = 0;

      for (const p of state.patients) {
        const regLo = String(p.registrationStatus ?? '').trim().toLowerCase();
        const isActive =
          (regLo === '' || regLo === 'active') &&
          !deletedPatientSet.has(p.id) &&
          !deletedPatientLower.has(p.id.toLowerCase()) &&
          (!p.hn || !deletedPatientLower.has(p.hn.toLowerCase())) &&
          !inactiveUserPatientIds.has(p.id);
        if (!isActive) continue;
        totalActivePatients += 1;

        const tplFront = parseEmbeddingVector(
          state.face_templates.find((t) => t.patientId === p.id && t.pose === 'frontal_centroid')?.vector,
        );
        const tplOverall = parseEmbeddingVector(
          state.face_templates.find((t) => t.patientId === p.id && t.pose === 'overall_centroid')?.vector,
        );
        const rawMaster =
          parseEmbeddingVector(p.masterEmbedding) ??
          tplOverall ??
          tplFront ??
          parseEmbeddingVector(p.biometricHistory?.overall_centroid) ??
          parseEmbeddingVector(p.biometricHistory?.frontal_centroid);
        if (!rawMaster || rawMaster.length < 128) {
          missingTemplateCount += 1;
          continue;
        }
        const isCompatible =
          rawMaster.length >= ACTIVE_BIOMETRIC_DIM &&
          (!p.biometricEngine || p.biometricEngine === 'human-faceres-1024d');
        if (isCompatible) {
          compatibleTemplatesCount += 1;
        } else {
          versionMismatchCount += 1;
        }
      }

      const payload: BiometricLibraryStatsResponse = {
        totalActivePatients,
        compatibleTemplatesCount,
        versionMismatchCount,
        missingTemplateCount,
        filteredOutCount: state.filtered_out_template_patients_count ?? 0,
        activeEngine: 'human-faceres-1024d',
        activeDimension: ACTIVE_BIOMETRIC_DIM,
        activePipelineVersion: ACTIVE_BIOMETRIC_PIPELINE_VERSION,
        dbSynced,
        updatedAt: new Date().toISOString(),
      };
      return jsonResponse(payload);
    }

    if ((pathname === '/api/biometrics/index' || pathname === '/api/biometrics') && method === 'GET') {
      let supabaseIndexAuthoritative = !supabase;
      if (supabase) {
        const isColdIndex = lastLiveBioHydratedAt === 0 || state.patients.length === 0;
        const circuitOpen = isSupabaseCircuitOpen(supabase);
        const shouldRefresh =
          (!circuitOpen || forceSupabaseProbe) &&
          (forceSupabaseProbe ||
            isColdIndex ||
            Date.now() - lastLiveBioHydratedAt >= LIVE_BIO_REFRESH_MS);
        if (shouldRefresh) {
          const syncTimeoutMs = isColdIndex ? 8000 : 4500;
          let liveIdxSync = await hydrateBiometricsLiveFromSupabase(supabase, state, syncTimeoutMs, {
            tripCircuitOnTimeout: false,
            allowCircuitProbe: forceSupabaseProbe,
            waitUntil: runWaitUntil,
          });
          if (!liveIdxSync.ok && liveIdxSync.errorCode !== 'PERMISSION_DENIED' && isColdIndex && !isSupabaseCircuitOpen(supabase)) {
            await new Promise((resolve) => setTimeout(resolve, 250));
            liveIdxSync = await hydrateBiometricsLiveFromSupabase(supabase, state, 5000, {
              tripCircuitOnTimeout: false,
              allowCircuitProbe: forceSupabaseProbe,
              waitUntil: runWaitUntil,
            });
          }
          if (liveIdxSync.ok) {
            lastLiveBioHydratedAt = Date.now();
            supabaseIndexAuthoritative = true;
          } else {
            supabaseIndexAuthoritative = lastLiveBioHydratedAt > 0 && state.patients.length > 0;
          }
        } else {
          supabaseIndexAuthoritative = !circuitOpen && lastLiveBioHydratedAt > 0;
        }

        // Self-healing flush: retry any in-memory pendingDbFlushAt patients once Supabase is healthy
        if (supabaseIndexAuthoritative) {
          const pendingPatients = state.patients.filter(
            (p) => typeof (p as { pendingDbFlushAt?: number }).pendingDbFlushAt === 'number',
          );
          if (pendingPatients.length > 0) {
            runWaitUntil(
              Promise.allSettled(
                pendingPatients.map(async (pp) => {
                  const dualCols = buildPatientDualWriteColumns(pp, {
                    updatedAtIso: pp.biometricUpdatedAt ?? new Date().toISOString(),
                    includeProfileFields: true,
                  });
                  const patRes = await writePatientRowWithFramesFallback(
                    supabase,
                    'insert',
                    {
                      id: pp.id,
                      hn: pp.hn,
                      full_name: pp.fullName,
                      age: pp.age,
                      phone: pp.phone,
                      diagnosis: pp.diagnosis,
                      assigned_pt_id: toSafeUuidOrNull(pp.assignedPtId, state.users),
                      next_appointment_date: pp.nextAppointmentDate || null,
                      registration_status: pp.registrationStatus ?? 'active',
                      face_image_url: pp.faceImageUrl ?? null,
                      ...dualCols,
                      history: buildPatientHistoryPayload(pp),
                      updated_at: new Date().toISOString(),
                    },
                    undefined,
                    false,
                  );
                  let bioOk = true;
                  if (pp.masterEmbedding && pp.masterEmbedding.length >= 128) {
                    const bRes = await upsertPatientBiometricsCompat(supabase, {
                      patient_id: pp.id,
                      hn: pp.hn,
                      master_embedding: pp.masterEmbedding,
                      angle_embeddings: pp.angleEmbeddings ?? {
                        center: pp.masterEmbedding,
                        left: pp.masterEmbedding,
                        right: pp.masterEmbedding,
                        up: pp.masterEmbedding,
                        down: pp.masterEmbedding,
                      },
                      exemplar_embeddings: normalizeCompactExemplars(
                        pp.exemplarEmbeddings ?? [],
                        pp.masterEmbedding.length,
                        9,
                      ),
                      ...(pp.geometricRatios ? { geometric_ratios: pp.geometricRatios } : {}),
                      biometric_engine: pp.biometricEngine ?? 'human-faceres-1024d',
                      model_version: pp.biometricEngine ?? 'human-faceres-1024d',
                      embedding_dim: pp.masterEmbedding.length,
                      frame_count: pp.faceFramesCount ?? 120,
                      frames_captured: pp.faceFramesCount ?? 120,
                      quality_score: 0.96,
                      avatar_url: pp.faceImageUrl ?? null,
                      updated_at: new Date().toISOString(),
                    });
                    bioOk = bRes.ok;
                  }
                  if (patRes.ok && bioOk) {
                    delete (pp as { pendingDbFlushAt?: number }).pendingDbFlushAt;
                  }
                }),
              ),
            );
          }
        }
      }
      const indexClinicDate = resolveClinicTodayDateContext(
        reqUrl.searchParams.get('clientTodayIso') ?? undefined,
      );
      const todayIdx = indexClinicDate.dayIndex;
      const deletedPatientSet = new Set(state.deleted_patient_ids ?? []);
      const deletedPatientLower = new Set(
        (state.deleted_patient_ids ?? []).map((x) => x.trim().toLowerCase()).filter(Boolean),
      );
      const inactiveUserPatientIds = new Set(
        state.users.filter((u) => !u.active && u.patientId).map((u) => u.patientId as string),
      );
      // Purge any orphan templates left from deleted/inactive patients
      const activePatientIdSet = new Set(
        state.patients
          .filter(
            (p) =>
              (p.registrationStatus ?? 'active') === 'active' &&
              !deletedPatientSet.has(p.id) &&
              !deletedPatientLower.has(p.id.toLowerCase()) &&
              (!p.hn || !deletedPatientLower.has(p.hn.toLowerCase())) &&
              !inactiveUserPatientIds.has(p.id),
          )
          .map((p) => p.id),
      );
      state.face_templates = state.face_templates.filter((t) => activePatientIdSet.has(t.patientId));

      const activePatients: { id: string; hn: string; fullName: string; registrationStatus: string }[] = [];
      const index: PatientBiometricIndexEntry[] = [];
      for (const p of state.patients) {
        if (!activePatientIdSet.has(p.id)) {
          continue;
        }
        activePatients.push({
          id: p.id,
          hn: p.hn,
          fullName: p.fullName,
          registrationStatus: p.registrationStatus ?? 'active',
        });
        const tplFront = parseEmbeddingVector(
          state.face_templates.find((t) => t.patientId === p.id && t.pose === 'frontal_centroid')?.vector,
        );
        const tplOverall = parseEmbeddingVector(
          state.face_templates.find((t) => t.patientId === p.id && t.pose === 'overall_centroid')?.vector,
        );
        const rawMaster =
          parseEmbeddingVector(p.masterEmbedding) ??
          tplOverall ??
          tplFront ??
          parseEmbeddingVector(p.biometricHistory?.overall_centroid) ??
          parseEmbeddingVector(p.biometricHistory?.frontal_centroid);
        if (!rawMaster || rawMaster.length === 0) continue;
        const masterNorm = l2Normalize(rawMaster);
        const angleEmbeddings = p.angleEmbeddings
          ? {
              center: parseEmbeddingVector(p.angleEmbeddings.center) ?? masterNorm,
              left: parseEmbeddingVector(p.angleEmbeddings.left) ?? masterNorm,
              right: parseEmbeddingVector(p.angleEmbeddings.right) ?? masterNorm,
              up: parseEmbeddingVector(p.angleEmbeddings.up) ?? masterNorm,
              down: parseEmbeddingVector(p.angleEmbeddings.down) ?? masterNorm,
            }
          : {
              center: tplFront ?? parseEmbeddingVector(p.biometricHistory?.frontal_centroid) ?? masterNorm,
              left:
                parseEmbeddingVector(state.face_templates.find((t) => t.patientId === p.id && t.pose === 'left')?.vector) ??
                masterNorm,
              right:
                parseEmbeddingVector(state.face_templates.find((t) => t.patientId === p.id && t.pose === 'right')?.vector) ??
                masterNorm,
              up:
                parseEmbeddingVector(state.face_templates.find((t) => t.patientId === p.id && t.pose === 'nod')?.vector) ??
                masterNorm,
              down:
                parseEmbeddingVector(state.face_templates.find((t) => t.patientId === p.id && t.pose === 'nod')?.vector) ??
                masterNorm,
            };
        const extraEmbeddings = [
          tplFront,
          tplOverall,
          parseEmbeddingVector(p.biometricHistory?.frontal_centroid),
          parseEmbeddingVector(p.biometricHistory?.overall_centroid),
        ].filter((v): v is number[] => Array.isArray(v) && v.length === rawMaster.length);
        const course = state.patient_courses.find((c) => c.patientId === p.id) ?? null;
        const todayRoutine = course?.weeklySchedule.find((d) => d.dayIndex === todayIdx) ?? null;
        const todaySchedule = resolveTodayPatientSchedule({
          rehabSchedules: p.rehabSchedules,
          rehabSessions: state.rehab_sessions.filter((s) => s.patientId === p.id),
          todayRoutine,
          weeklySchedule: course?.weeklySchedule,
          nextAppointmentDate: p.nextAppointmentDate,
          fallbackNextAppointmentDate: p.nextAppointmentDate,
          exercisesCatalog: state.exercises,
          todayIso: indexClinicDate.todayIso,
        });
        const exemplarEmbeddings = (p.exemplarEmbeddings ?? [])
          .filter((v) => Array.isArray(v) && v.length === rawMaster.length)
          .map((v) => l2Normalize(v));
        const resolvedBiometricEngine =
          p.biometricEngine ?? (rawMaster.length >= 768 ? 'human-faceres-1024d' : undefined);
        index.push({
          patientId: p.id,
          hn: p.hn,
          fullName: p.fullName,
          diagnosis: p.diagnosis,
          assignedPtId: p.assignedPtId,
          nextAppointmentDate: todaySchedule.nextAppointmentDate,
          avatarUrl: p.faceImageUrl,
          framesCaptured: p.faceFramesCount ?? 120,
          qualityScore: 0.96,
          masterEmbedding: masterNorm,
          angleEmbeddings,
          ...(exemplarEmbeddings.length > 0 ? { exemplarEmbeddings } : {}),
          ...(resolvedBiometricEngine ? { biometricEngine: resolvedBiometricEngine } : {}),
          ...(p.geometricRatios ? { geometricRatios: p.geometricRatios } : {}),
          ...(extraEmbeddings.length > 0 ? { extraEmbeddings } : {}),
          todayRoutine,
          rehabSchedules: p.rehabSchedules ?? [],
          todayExercises: todaySchedule.todayExercises,
          hasAppointmentToday: todaySchedule.hasAppointmentToday,
          completedToday: todaySchedule.completedToday,
        });
      }
      return jsonResponse({
        index,
        biometrics: index,
        ...(supabaseIndexAuthoritative ? { activePatients } : {}),
        authoritative: supabaseIndexAuthoritative,
        syncedAt: new Date().toISOString(),
        deletedIds: state.deleted_patient_ids ?? [],
      });
    }

    if (pathname === '/api/biometrics' && method === 'POST') {
      const err = requireAuth(authUser, ['super_admin', 'pt']);
      if (err) return err;
      const body = await readJsonBody<{
        patientId?: string;
        hn?: string;
        fullName?: string;
        masterEmbedding?: unknown;
        master_embedding?: unknown;
        angleEmbeddings?: unknown;
        angle_embeddings?: unknown;
        faceEmbedding?: unknown;
        face_embedding?: unknown;
        exemplarEmbeddings?: unknown;
        biometricEngine?: 'human-faceres-1024d' | 'arcface-onnx' | 'hybrid-512d';
        geometricRatios?: GeometricAnthropometricRatios;
        framesCaptured?: number;
        qualityScore?: number;
        faceImageUrl?: string;
        angleImageUrls?: unknown;
        faceImageUrls?: unknown;
      }>(request);

      const rawMaster =
        parseEmbeddingVector(body?.masterEmbedding) ??
        parseEmbeddingVector(body?.master_embedding) ??
        parseEmbeddingVector(body?.faceEmbedding) ??
        parseEmbeddingVector(body?.face_embedding);
      if (!body || !rawMaster || rawMaster.length < 128) {
        return jsonResponse({ error: 'VALIDATION_ERROR' }, 400);
      }

      const masterVec = l2Normalize(rawMaster);
      const rawAnglesInput = body.angleEmbeddings ?? body.angle_embeddings;
      const resolvedAngles =
        normalizeAngleEmbeddingsInput(rawAnglesInput) ?? {
          center: masterVec,
          left: masterVec,
          right: masterVec,
          up: masterVec,
          down: masterVec,
        };
      const exemplarList = parseExemplarArrayInput(body.exemplarEmbeddings, masterVec.length);
      const resolvedEngine: PatientRecord['biometricEngine'] =
        body.biometricEngine ?? (masterVec.length >= 768 ? 'human-faceres-1024d' : 'hybrid-512d');
      const framesCaptured =
        typeof body.framesCaptured === 'number' && body.framesCaptured > 0 ? body.framesCaptured : 120;
      const qualityScore = typeof body.qualityScore === 'number' ? body.qualityScore : 0.96;

      const lookupId = (body.patientId ?? '').trim();
      const lookupHn = (body.hn ?? '').trim().toLowerCase();
      let patient = state.patients.find(
        (p) => (lookupId && p.id === lookupId) || (lookupHn && p.hn.toLowerCase() === lookupHn),
      );
      if (!patient) {
        const pid = lookupId || newRecordId(Boolean(supabase), 'pat');
        const assignedPtId =
          authUser!.role === 'pt'
            ? authUser!.id
            : state.users.find((u) => u.role === 'pt')?.id || authUser!.id;
        patient = {
          id: pid,
          hn: (body.hn || `HN-${Math.floor(10000 + Math.random() * 90000)}`).trim(),
          fullName: (body.fullName || 'Patient').trim(),
          age: 45,
          gender: 'ชาย',
          phone: '',
          diagnosis: 'General Rehabilitation',
          assignedPtId,
          delegatedToPtId: null,
          delegationNote: null,
          nextAppointmentDate: '',
          registrationStatus: 'active',
          enrolledAt: new Date().toISOString(),
          faceBiometricStatus: 'VERIFIED',
          faceFramesCount: framesCaptured,
        };
        state.patients.push(patient);
      }

      patient.faceBiometricStatus = 'VERIFIED';
      patient.faceFramesCount = framesCaptured;
      patient.masterEmbedding = masterVec;
      patient.angleEmbeddings = resolvedAngles;
      patient.exemplarEmbeddings = exemplarList.length > 0 ? exemplarList : undefined;
      patient.biometricEngine = resolvedEngine;
      if (body.geometricRatios) {
        patient.geometricRatios = body.geometricRatios;
      }
      patient.biometricHistory = {
        frontal_centroid: resolvedAngles.center,
        overall_centroid: masterVec,
        raw_frames: [],
      };
      if (body.faceImageUrl || body.angleImageUrls || body.faceImageUrls) {
        const faceBundle = await uploadMultiAngleFaceBundle(supabase, patient.id, {
          faceImageUrl: body.faceImageUrl,
          angleImageUrls: body.angleImageUrls,
          faceImageUrls: body.faceImageUrls,
        });
        if (faceBundle.primaryFaceImageUrl) patient.faceImageUrl = faceBundle.primaryFaceImageUrl;
        if (faceBundle.angleImageUrls) patient.angleImageUrls = faceBundle.angleImageUrls;
        if (faceBundle.faceImageUrls) patient.faceImageUrls = faceBundle.faceImageUrls;
      }

      if (masterVec.length === FACE_EMBEDDING_DIM) {
        state.face_templates = state.face_templates.filter((t) => t.patientId !== patient!.id);
        state.face_templates.push(
          { patientId: patient.id, patientName: patient.fullName, pose: 'frontal_centroid', vector: resolvedAngles.center },
          { patientId: patient.id, patientName: patient.fullName, pose: 'overall_centroid', vector: masterVec },
          { patientId: patient.id, patientName: patient.fullName, pose: 'front', vector: resolvedAngles.center },
          { patientId: patient.id, patientName: patient.fullName, pose: 'left', vector: resolvedAngles.left },
          { patientId: patient.id, patientName: patient.fullName, pose: 'right', vector: resolvedAngles.right },
          { patientId: patient.id, patientName: patient.fullName, pose: 'nod', vector: resolvedAngles.down },
        );
      }

      const bioUpdatedAtIso = new Date().toISOString();
      patient.biometricUpdatedAt = bioUpdatedAtIso;
      const dualColsForUpsert = buildPatientDualWriteColumns(patient, {
        updatedAtIso: bioUpdatedAtIso,
        includeProfileFields: true,
      });

      const persistRes = await persistWithTimeoutBestEffort(
        supabase,
        async (db) => {
          const [bioWrite, patWrite] = await Promise.all([
            upsertPatientBiometricsCompat(db, {
              patient_id: patient!.id,
              hn: patient!.hn,
              master_embedding: masterVec,
              angle_embeddings: resolvedAngles,
              exemplar_embeddings: normalizeCompactExemplars(exemplarList, masterVec.length, 9),
              ...(patient!.geometricRatios ? { geometric_ratios: patient!.geometricRatios } : {}),
              biometric_engine: resolvedEngine,
              model_version: resolvedEngine,
              embedding_dim: masterVec.length,
              frame_count: framesCaptured,
              frames_captured: framesCaptured,
              quality_score: qualityScore,
              avatar_url: patient!.faceImageUrl ?? null,
              updated_at: bioUpdatedAtIso,
            }),
            writePatientRowWithFramesFallback(
              db,
              'update',
              {
                ...dualColsForUpsert,
                history: buildPatientHistoryPayload(patient!),
                updated_at: bioUpdatedAtIso,
              },
              patient!.id,
              false,
            ),
          ]);
          if (!bioWrite.ok && !patWrite.ok) {
            return {
              error: { message: bioWrite.errorMessage || patWrite.errorMessage || 'biometrics_upsert_failed' },
              persisted: false,
            };
          }
          return { error: null, persisted: true };
        },
        9500,
        'upsert_biometrics',
        requestWaitUntil,
      );

      invalidateBiometricCaches();
      return jsonResponse({ ok: true, patient, persisted: persistRes.persisted }, 201);
    }

    if (pathname === '/api/biometric/inspect-frame' && method === 'POST') {
      const body = await readJsonBody<FrameInspectionInput & { requestedPose?: Detected3DPose }>(
        request,
      );
      if (!body) return jsonResponse({ error: 'VALIDATION_ERROR' }, 400);

      const inspection = inspectBiometricFrame3D({
        landmarks3D: body.landmarks3D,
        faceCount: body.faceCount,
        requestedPose: body.requestedPose,
        metrics: body.metrics,
      });

      if (inspection.scan_status === 'SPOOF_DETECTED') {
        recordAudit({
          eventType: 'BIOMETRIC_SPOOF_DETECTED',
          actorRole: authUser?.role ?? 'patient_kiosk',
          actorId: authUser?.id ?? clientDeviceId,
          actorName: authUser?.fullName ?? 'Kiosk Face Sensor',
          ipAddress: clientIp,
          deviceId: clientDeviceId,
          detail: `Blocked spoof attempt (${inspection.error_code})`,
        });
      }

      return jsonResponse(inspection);
    }

    if (pathname === '/api/biometric/verify' && method === 'POST') {
      const maskCandidateCode = (pid: string | null | undefined): string | null => {
        if (!pid) return null;
        const clean = pid.replace(/[^a-zA-Z0-9]/g, '');
        return clean ? `P#${clean.slice(0, 6)}` : 'P#anon';
      };

      if (!state.system_settings.aiFaceScanEnabled) {
        return jsonResponse(
          {
            matched: false,
            error: 'FACE_SCAN_DISABLED',
            reasonCode: 'SERVER_ERROR' as BiometricVerifyReasonCode,
            message: 'ระบบสแกนใบหน้าถูกปิดชั่วคราวโดยผู้ดูแลระบบ',
          },
          503,
        );
      }
      const verifyRateKey = `${clientIp}|${clientDeviceId}`;
      const verifyNowMs = Date.now();
      if (isBiometricVerifyRateLimited(verifyRateKey, verifyNowMs)) {
        recordAudit({
          eventType: 'BIOMETRIC_RATE_LIMITED',
          actorRole: authUser?.role ?? 'patient_kiosk',
          actorId: authUser?.id ?? clientDeviceId,
          actorName: authUser?.fullName ?? 'Kiosk Face Sensor',
          ipAddress: clientIp,
          deviceId: clientDeviceId,
          detail: 'Rate-limited repeated failed biometric verify requests',
        });
        return jsonResponse(
          {
            matched: false,
            patientId: null,
            patientName: null,
            confidencePercent: 0,
            error: 'RATE_LIMITED',
            reasonCode: 'RATE_LIMITED' as BiometricVerifyReasonCode,
            failureReasons: ['TOO_MANY_FAILED_ATTEMPTS'],
            message: 'สแกนไม่ผ่านหลายครั้งเกินกำหนด กรุณารอสักครู่หรือติดต่อเจ้าหน้าที่',
          },
          429,
        );
      }
      const body = await readJsonBody<{
        probeVector?: unknown;
        frameVectors?: unknown;
        frameTimestamps?: unknown;
        mirroredProbeVector?: unknown;
        hybridV2ProbeVector?: unknown;
        mirroredHybridV2ProbeVector?: unknown;
        legacyV1ProbeVector?: unknown;
        mirroredLegacyV1ProbeVector?: unknown;
        yawDeg?: number;
        pitchDeg?: number;
        rollDeg?: number;
        engine?: 'human-faceres-1024d' | 'arcface-onnx' | 'hybrid-512d';
        geometricRatios?: GeometricAnthropometricRatios;
        excludedPatientIds?: string[];
        forceRefresh?: boolean;
        crossDistanceProbe?: boolean;
        clientTodayIso?: string;
        livenessEvidence?: {
          biologicalVerified?: boolean;
          blinkCount?: number;
          spoofRisk?: number;
          nonRigidScore?: number;
          rppgScore?: number;
          faceHeightRatio?: number;
          yawDeg?: number;
          pitchDeg?: number;
          rollDeg?: number;
          engine?: 'human-faceres-1024d' | 'arcface-onnx' | 'hybrid-512d';
          mirroredProbeVector?: unknown;
          hybridV2ProbeVector?: unknown;
          mirroredHybridV2ProbeVector?: unknown;
          legacyV1ProbeVector?: unknown;
          mirroredLegacyV1ProbeVector?: unknown;
          geometricRatios?: GeometricAnthropometricRatios;
          excludedPatientIds?: string[];
          forceRefresh?: boolean;
          crossDistanceProbe?: boolean;
        };
      }>(request);
      if (!body || !isValidBiometricVector(body.probeVector)) {
        return jsonResponse({ error: 'VALIDATION_ERROR', reasonCode: 'QUALITY_TOO_LOW' }, 400);
      }
      if (
        body.livenessEvidence &&
        (body.livenessEvidence.biologicalVerified !== true ||
          (typeof body.livenessEvidence.spoofRisk === 'number' &&
            body.livenessEvidence.spoofRisk >= 0.62))
      ) {
        recordAudit({
          eventType: 'BIOMETRIC_SPOOF_DETECTED',
          actorRole: authUser?.role ?? 'patient_kiosk',
          actorId: authUser?.id ?? clientDeviceId,
          actorName: authUser?.fullName ?? 'Kiosk Face Sensor',
          ipAddress: clientIp,
          deviceId: clientDeviceId,
          detail: `Blocked face login without valid biological liveness (blinkCount=${body.livenessEvidence.blinkCount ?? 0}, spoofRisk=${body.livenessEvidence.spoofRisk ?? 0})`,
        });
        return jsonResponse(
          {
            matched: false,
            confidencePercent: 0,
            error: 'BIOMETRIC_SPOOF_DETECTED',
            reasonCode: 'LIVENESS_FAILED' as BiometricVerifyReasonCode,
            failureReasons: ['BIOLOGICAL_SPOOF_BLOCKED'],
            message: 'ตรวจพบภาพถ่าย/หน้าจอ หรือยังไม่ผ่านการยืนยันชีววิทยา (กรุณากะพริบตา)',
          },
          403,
        );
      }

      const probeNorm = l2Normalize(body.probeVector);
      const probeEngine = detectBiometricVectorEngine(
        probeNorm,
        body.engine ?? body.livenessEvidence?.engine,
      );
      const probeRatios = body.geometricRatios ?? body.livenessEvidence?.geometricRatios ?? null;
      const excludedPatientList =
        body.excludedPatientIds ?? body.livenessEvidence?.excludedPatientIds ?? [];
      const excludedPatientSet = new Set(
        Array.isArray(excludedPatientList) ? excludedPatientList.map(String) : [],
      );
      const rawMirroredEarly = body.mirroredProbeVector ?? body.livenessEvidence?.mirroredProbeVector;
      const mirroredProbeNormEarly =
        Array.isArray(rawMirroredEarly) &&
        rawMirroredEarly.length === probeNorm.length &&
        rawMirroredEarly.every((n) => typeof n === 'number' && Number.isFinite(n))
          ? l2Normalize(rawMirroredEarly as number[])
          : null;

      // Stage-1A Hospital-Scale Cloud Retrieval (10,000 - 100,000+ patients in ~5-15ms, <2MB RAM):
      // When Migration 014 (`match_patient_face_1024` pgvector HNSW) is installed on Supabase,
      // retrieve ONLY Top-16 distinct candidates directly from Postgres HNSW without downloading
      // the entire patient table into Cloudflare Worker RAM! Gracefully falls through to Stage-1B
      // (Rust WASM Pillar 21 Top-K QuantizedVectorIndex) if Migration 014 is not yet applied.
      let dbFresh = !supabase;
      let usedWarmRamCache = false;
      const hnswCandidateMap = new Map<string, PatientRecord>();
      let usedHnsw1024Direct = false;
      let hnswTotalActiveCount = 0;
      let hnswCompatible1024Count = 0;
      const bodyForceRefresh = Boolean(body.forceRefresh || body.livenessEvidence?.forceRefresh);
      const effectiveForceRefresh = forceSupabaseProbe || bodyForceRefresh;

      if (
        supabase &&
        probeEngine === 'human-faceres-1024d' &&
        probeNorm.length === ACTIVE_BIOMETRIC_DIM
      ) {
        const hnswRes = await retrieveHnsw1024CandidatesFromSupabase(
          probeNorm,
          mirroredProbeNormEarly,
          excludedPatientSet,
          3200,
        );
        if (hnswRes.available) {
          usedHnsw1024Direct = true;
          dbFresh = true;
          hnswTotalActiveCount = hnswRes.totalActivePatients;
          hnswCompatible1024Count = hnswRes.compatible1024Count;
          for (const candPat of hnswRes.candidates) {
            hnswCandidateMap.set(candPat.id, candPat);
          }
        }
      }

      // Live DB refresh on verify when HNSW 1024-D is not yet active (small/mid clinics or pre-Migration 014).
      // Cold Worker isolates receive an 8s budget + half-open circuit recovery + 1 transient retry so
      // overnight Supabase wakeups never trigger false 503 lockouts.
      if (supabase && !usedHnsw1024Direct) {
        const hasAnyCachedTemplateBeforeSync =
          state.face_templates.length > 0 ||
          state.patients.some((p) => Boolean(parseEmbeddingVector(p.masterEmbedding)));
        const needsLiveRefresh =
          effectiveForceRefresh ||
          lastLiveBioHydratedAt === 0 ||
          !hasAnyCachedTemplateBeforeSync ||
          Date.now() - lastLiveBioHydratedAt >= LIVE_BIO_REFRESH_MS;
        if (needsLiveRefresh) {
          const syncTimeoutMs = hasAnyCachedTemplateBeforeSync ? 4500 : 8000;
          let liveSync = await hydrateBiometricsLiveFromSupabase(supabase, state, syncTimeoutMs, {
            tripCircuitOnTimeout: false,
            allowCircuitProbe: effectiveForceRefresh || !hasAnyCachedTemplateBeforeSync,
            waitUntil: runWaitUntil,
          });
          if (
            !liveSync.ok &&
            liveSync.errorCode !== 'PERMISSION_DENIED' &&
            !hasAnyCachedTemplateBeforeSync
          ) {
            await new Promise((resolve) => setTimeout(resolve, 200));
            liveSync = await hydrateBiometricsLiveFromSupabase(supabase, state, 4500, {
              tripCircuitOnTimeout: false,
              allowCircuitProbe: true,
              waitUntil: runWaitUntil,
            });
          }
          if (liveSync.ok) {
            lastLiveBioHydratedAt = Date.now();
            dbFresh = true;
            disposeRustTopKCache();
          } else if (liveSync.errorCode === 'PERMISSION_DENIED') {
            recordAudit({
              eventType: 'BIOMETRIC_DB_PERMISSION_DENIED',
              actorRole: 'patient_kiosk',
              actorId: clientDeviceId,
              actorName: 'Kiosk Face Sensor',
              ipAddress: clientIp,
              deviceId: clientDeviceId,
              detail: 'Biometric verify blocked by Supabase RLS/permission error',
            });
            return jsonResponse(
              {
                matched: false,
                confidencePercent: 0,
                error: 'PERMISSION_DENIED',
                reasonCode: 'PERMISSION_DENIED' as BiometricVerifyReasonCode,
                message: 'ระบบตรวจสอบขัดข้องชั่วคราว กรุณาลองใหม่หรือเรียกเจ้าหน้าที่',
              },
              403,
            );
          } else {
            const hasAnyCachedTemplate =
              state.face_templates.length > 0 ||
              state.patients.some((p) => Boolean(parseEmbeddingVector(p.masterEmbedding)));
            if (!hasAnyCachedTemplate) {
              const errCode: BiometricVerifyReasonCode =
                liveSync.errorCode === 'TIMEOUT' ? 'TIMEOUT' : 'SERVER_ERROR';
              recordAudit({
                eventType: 'BIOMETRIC_VERIFY_SYSTEM_ERROR',
                actorRole: 'patient_kiosk',
                actorId: clientDeviceId,
                actorName: 'Kiosk Face Sensor',
                ipAddress: clientIp,
                deviceId: clientDeviceId,
                detail: `Live biometric DB sync failed (${errCode})`,
              });
              return jsonResponse(
                {
                  matched: false,
                  confidencePercent: 0,
                  error: errCode,
                  reasonCode: errCode,
                  message: 'ระบบตรวจสอบขัดข้องชั่วคราว กรุณาลองใหม่หรือเรียกเจ้าหน้าที่',
                },
                503,
              );
            }
          }
        } else {
          dbFresh = true;
          usedWarmRamCache = true;
        }
      }

      let activePatientIds = new Set<string>();
      let stage2CompetingPatients: PatientRecord[] = [];
      let filteredOutByStatusOrExclude = 0;
      let result: ReturnType<typeof verifyHybridBiometricIdentity> = {
        matched: false,
        patientId: null,
        patientName: null,
        confidencePercent: 0,
        rawMargin: 0,
        whitenedMargin: 0,
        topCandidate: null,
        runnerUp: null,
        failureReasons: [],
      };
      let matchedPatientId: string | null = null;
      let matchedPatientName: string | null = null;
      let matchedConfidence = 0;
      let verifyErrorCode: string | undefined;
      let diagEvaluatedCount = 0;
      let diagVersionMismatchCount = 0;
      let diagTop1Code: string | null = null;
      let diagTop1RawPct = 0;
      let diagTop1CenteredPct = 0;
      let diagTop2Code: string | null = null;
      let diagTop2RawPct = 0;
      let diagMarginPct = 0;
      let diagGateFailCodes: string[] = [];
      let compatibleTemplatesCount = 0;

      // Pass 0 evaluates immediately on warm RAM cache (0ms DB wait); if unmatched on a multi-isolate
      // warm cache, Pass 1 ALWAYS performs one live Supabase sync so newly enrolled patients on
      // another Worker isolate (even < 1s ago) match immediately on the very first verify request!
      for (let evalPass = 0; evalPass < 2; evalPass += 1) {
        if (evalPass === 1) {
          if (
            !supabase ||
            isSupabaseCircuitOpen(supabase) ||
            !usedWarmRamCache
          ) {
            break;
          }
          const retrySync = await hydrateBiometricsLiveFromSupabase(supabase, state, 4500, {
            tripCircuitOnTimeout: false,
            waitUntil: runWaitUntil,
          });
          if (!retrySync.ok) {
            break;
          }
          lastLiveBioHydratedAt = Date.now();
          dbFresh = true;
          usedWarmRamCache = false;
        }

        const deletedPatientSet = new Set(state.deleted_patient_ids ?? []);
        const deletedPatientLower = new Set(
          (state.deleted_patient_ids ?? []).map((x) => x.trim().toLowerCase()).filter(Boolean),
        );
        const inactiveUserPatientIds = new Set(
          state.users.filter((u) => !u.active && u.patientId).map((u) => u.patientId as string),
        );
        filteredOutByStatusOrExclude = state.filtered_out_template_patients_count ?? 0;
        activePatientIds = new Set<string>();
        for (const p of state.patients) {
          const regLo = String(p.registrationStatus ?? '').trim().toLowerCase();
          const isActiveStatus = regLo === '' || regLo === 'active';
          const isExcludedOrDeleted =
            deletedPatientSet.has(p.id) ||
            deletedPatientLower.has(p.id.toLowerCase()) ||
            (Boolean(p.hn) && deletedPatientLower.has(p.hn.toLowerCase())) ||
            excludedPatientSet.has(p.id) ||
            excludedPatientSet.has(p.hn) ||
            inactiveUserPatientIds.has(p.id);
          if (isActiveStatus && !isExcludedOrDeleted) {
            activePatientIds.add(p.id);
          } else if (
            parseEmbeddingVector(p.masterEmbedding) ||
            state.face_templates.some((t) => t.patientId === p.id)
          ) {
            filteredOutByStatusOrExclude += 1;
          }
        }

        // Build 512-D legacy hybrid candidate list ONLY for non-neural legacy 512-D probes
        // (avoids O(N) l2Normalize work over 10,000+ patients on the primary 1024-D neural path!)
        let candidates: EnrolledTemplateCandidate[] = [];
        if (probeEngine !== 'human-faceres-1024d' && probeEngine !== 'arcface-onnx') {
          candidates = state.face_templates
            .filter((t) => activePatientIds.has(t.patientId))
            .map((t) => ({ ...t, vector: l2Normalize(t.vector) }));

          // Ensure active patients with master/angle embeddings but no face_templates row are still in candidates
          const candidatePatientIds = new Set(candidates.map((c) => c.patientId));
          for (const p of state.patients) {
            if (!activePatientIds.has(p.id) || candidatePatientIds.has(p.id)) continue;
            if (p.angleEmbeddings?.center) {
              candidates.push({
                patientId: p.id,
                patientName: p.fullName,
                pose: 'frontal_centroid',
                vector: l2Normalize(p.angleEmbeddings.center),
              });
            }
            if (p.masterEmbedding) {
              candidates.push({
                patientId: p.id,
                patientName: p.fullName,
                pose: 'overall_centroid',
                vector: l2Normalize(p.masterEmbedding),
              });
            }
          }
        }
        let totalPatients = activePatientIds.size;

        if (
          supabase &&
          candidates.length === 0 &&
          activePatientIds.size > 0 &&
          probeNorm.length === FACE_EMBEDDING_DIM
        ) {
          const { data, error } = await supabase.rpc('match_patient_face', {
            query_embedding: probeNorm,
            match_count: 5,
          });
          if (!error && Array.isArray(data) && data.length > 0) {
            candidates = data
              .filter(
                (row: Record<string, unknown>) =>
                  Array.isArray(row.embedding) && activePatientIds.has(String(row.patient_id)),
              )
              .map((row: Record<string, unknown>) => ({
                patientId: String(row.patient_id),
                patientName: typeof row.full_name === 'string' ? row.full_name : undefined,
                pose: (row.pose as BiometricPose) || 'frontal_centroid',
                vector: l2Normalize(row.embedding as number[]),
              }));
            totalPatients = Math.max(1, new Set(candidates.map((c) => c.patientId)).size);
          }
        }

        const nonArcFacePatientIds = new Set(
          state.patients
            .filter(
              (p) =>
                activePatientIds.has(p.id) &&
                p.biometricEngine !== 'arcface-onnx' &&
                p.biometricEngine !== 'human-faceres-1024d',
            )
            .map((p) => p.id),
        );
        const hybridCandidates = candidates.filter((c) => nonArcFacePatientIds.has(c.patientId));
        result =
          probeEngine === 'arcface-onnx' || probeEngine === 'human-faceres-1024d'
            ? {
                matched: false,
                patientId: null,
                patientName: null,
                confidencePercent: 0,
                rawMargin: 0,
                whitenedMargin: 0,
                topCandidate: null,
                runnerUp: null,
                failureReasons: ['NEURAL_PRIMARY_MATCHER'],
              }
            : verifyHybridBiometricIdentity(probeNorm, hybridCandidates, {
                totalEnrolledPatients: totalPatients,
                excludedPatientIds: Array.from(excludedPatientSet),
                thresholds: {
                  minRawCosSingle: Math.max(
                    STRICT_RAW_COSINE_THRESHOLD,
                    state.system_settings.aiFaceThreshold ?? STRICT_RAW_COSINE_THRESHOLD,
                  ),
                  minRawCosMulti: Math.max(
                    STRICT_RAW_COSINE_THRESHOLD,
                    state.system_settings.aiFaceThreshold ?? STRICT_RAW_COSINE_THRESHOLD,
                  ),
                },
              });

        matchedPatientId =
          result.matched && result.patientId && activePatientIds.has(result.patientId)
            ? result.patientId
            : null;
        matchedPatientName = matchedPatientId ? result.patientName : null;
        matchedConfidence = result.confidencePercent;
        verifyErrorCode = undefined;
        diagEvaluatedCount = 0;
        diagVersionMismatchCount = 0;
        diagTop1Code = null;
        diagTop1RawPct = 0;
        diagTop1CenteredPct = 0;
        diagTop2Code = null;
        diagTop2RawPct = 0;
        diagMarginPct = 0;
        diagGateFailCodes = [];

        // Count active patients with compatible vs mismatched vector dimensions/versions
        // O(1) fast path when HNSW 1024-D or cached Rust Pillar 21 Top-K index already computed counts!
        compatibleTemplatesCount = 0;
        if (usedHnsw1024Direct) {
          compatibleTemplatesCount = Math.max(hnswCompatible1024Count, hnswCandidateMap.size);
        } else if (
          probeEngine === 'human-faceres-1024d' &&
          activePatientIds.size > RUST_TOPK_ACTIVATION_THRESHOLD &&
          isEdgeRustTopKIndexSupported()
        ) {
          const cachedCountIdx = getOrBuildEdgeRustTopKIndex(probeNorm.length, activePatientIds);
          if (cachedCountIdx) {
            compatibleTemplatesCount = cachedCountIdx.compatibleCount;
            diagVersionMismatchCount = cachedCountIdx.versionMismatchCount;
          }
        } else {
          for (const p of state.patients) {
            if (!activePatientIds.has(p.id)) continue;
            const tplFront = parseEmbeddingVector(
              state.face_templates.find((t) => t.patientId === p.id && t.pose === 'frontal_centroid')?.vector,
            );
            const tplOverall = parseEmbeddingVector(
              state.face_templates.find((t) => t.patientId === p.id && t.pose === 'overall_centroid')?.vector,
            );
            const anyMaster =
              parseEmbeddingVector(p.masterEmbedding) ??
              tplOverall ??
              tplFront ??
              parseEmbeddingVector(p.biometricHistory?.overall_centroid) ??
              parseEmbeddingVector(p.biometricHistory?.frontal_centroid);
            if (!anyMaster || anyMaster.length < 128) continue;
            if (anyMaster.length === probeNorm.length) {
              compatibleTemplatesCount += 1;
            } else {
              diagVersionMismatchCount += 1;
            }
          }
        }

      if (matchedPatientId) {
        const matchedPat = state.patients.find((p) => p.id === matchedPatientId);
        const gate2 = evaluateAppearanceAndCraniofacialGate(
          probeRatios,
          matchedPat?.geometricRatios ?? null,
        );
        const topRaw = result.topCandidate?.metrics.rawCos ?? 0;
        const cohortScore = computeMaxImposterCohortScore(probeNorm);
        if (
          !gate2.passed ||
          topRaw < STRICT_RAW_COSINE_THRESHOLD ||
          topRaw <= cohortScore + STRICT_COHORT_MARGIN
        ) {
          matchedPatientId = null;
          matchedPatientName = null;
          matchedConfidence = Number((Math.max(0, Math.min(1, topRaw)) * 100).toFixed(1));
        }
      }

      // Triple-Gate Open-Set Deep Neural Matcher (human-faceres-1024d):
      // Gate 1: master AND center rawCos >= 0.84, centeredCos >= 0.80, L2 <= 0.56, >= 2 centroids >= 0.82
      // Gate 2: Patch ZNCC >= 0.76, Craniofacial deviation <= 0.065, std >= 0.02 when missing patch
      // Gate 3: bestRaw > maxImposterCohort + 0.08 AND Rank #1 - Rank #2 >= 0.08 (ZERO single-patient loophole)
      if (!matchedPatientId && probeEngine === 'human-faceres-1024d') {
        const expectedDim = probeNorm.length;
        const normalizePatientName = (name: string) => name.trim().toLowerCase().replace(/\s+/g, ' ');
        const maxCohortScore = computeMaxImposterCohortScore(probeNorm);
        const yawDegVal = body.yawDeg ?? body.livenessEvidence?.yawDeg ?? 0;
        const pitchDegVal = body.pitchDeg ?? body.livenessEvidence?.pitchDeg ?? 0;
        const faceHeightRatioVal = body.livenessEvidence?.faceHeightRatio;
        const isCrossDistanceProbe = Boolean(
          body.crossDistanceProbe || body.livenessEvidence?.crossDistanceProbe,
        );
        const liveBucket = classifyLivePoseZone(yawDegVal, pitchDegVal);

        const rawMirrored = body.mirroredProbeVector ?? body.livenessEvidence?.mirroredProbeVector;
        const mirroredProbeNorm =
          Array.isArray(rawMirrored) &&
          rawMirrored.length === expectedDim &&
          rawMirrored.every((n) => typeof n === 'number' && Number.isFinite(n))
            ? l2Normalize(rawMirrored as number[])
            : null;
        const flippedRatios: GeometricAnthropometricRatios | null =
          mirroredProbeNorm && probeRatios
            ? {
                ...probeRatios,
                ...(probeRatios.appearancePatch384?.length === 384
                  ? { appearancePatch384: flipPatch384Horizontally(probeRatios.appearancePatch384) }
                  : {}),
                ...(probeRatios.ocularIrisPatch256?.length === 256
                  ? {
                      ocularIrisPatch256: flipOcularIrisPatch256Horizontally(
                        probeRatios.ocularIrisPatch256,
                      ),
                    }
                  : {}),
                ...(probeRatios.irisOcularRatios8?.length === 8
                  ? { irisOcularRatios8: flipIrisOcularRatios8Horizontally(probeRatios.irisOcularRatios8) }
                  : {}),
              }
            : null;
        const mirroredBucket = mirrorPoseZone(liveBucket);

        const resolveAngleVec = (p: PatientRecord, zone: FacePoseZone5): number[] | undefined => {
          const direct = parseEmbeddingVector(p.angleEmbeddings?.[zone]);
          if (direct && direct.length === expectedDim) return direct;
          const poseKey =
            zone === 'center' ? 'frontal_centroid' : zone === 'up' || zone === 'down' ? 'nod' : zone;
          const tpl = parseEmbeddingVector(
            state.face_templates.find((t) => t.patientId === p.id && t.pose === poseKey)?.vector,
          );
          return tpl && tpl.length === expectedDim ? tpl : undefined;
        };

        const knnScores: {
          patientId: string;
          fullName: string;
          orderIdx: number;
          bestRawSim: number;
          centeredCosine: number;
          bestCentroidCosine: number;
          gatePassed: boolean;
          failureReasons: string[];
        }[] = [];

        // Hybrid Two-Stage Candidate Selection:
        // - Stage 1A (Cloud 10k-100k+): Top-16 from Supabase pgvector HNSW 1024-D (+ newly enrolled RAM rows)
        // - Stage 1B (Edge/Offline 10k+): Top-20 from Rust WASM v11.0 Pillar 21 QuantizedVectorIndex (Int8 Q8 + 3-Table LSH)
        // - Small clinic (<= 24 active): Direct exact evaluation over all active patients (<0.5ms)
        const stage2Entries: { patient: PatientRecord; orderIdx: number }[] = [];
        if (usedHnsw1024Direct) {
          const seenIds = new Set<string>();
          let idxCounter = 0;
          for (const hnswPat of hnswCandidateMap.values()) {
            if (
              excludedPatientSet.has(hnswPat.id) ||
              (hnswPat.hn && excludedPatientSet.has(hnswPat.hn)) ||
              deletedPatientSet.has(hnswPat.id) ||
              deletedPatientLower.has(hnswPat.id.toLowerCase()) ||
              inactiveUserPatientIds.has(hnswPat.id)
            ) {
              continue;
            }
            activePatientIds.add(hnswPat.id);
            seenIds.add(hnswPat.id);
            stage2Entries.push({ patient: hnswPat, orderIdx: idxCounter });
            idxCounter += 1;
          }
          // Merge any just-enrolled local isolate patients whose write is still flushing to Postgres
          for (let i = 0; i < state.patients.length; i += 1) {
            const p = state.patients[i];
            if (seenIds.has(p.id) || !activePatientIds.has(p.id)) continue;
            const pendingFlush = Boolean((p as { pendingDbFlushAt?: number }).pendingDbFlushAt);
            if (!pendingFlush) continue;
            seenIds.add(p.id);
            stage2Entries.push({ patient: p, orderIdx: idxCounter });
            idxCounter += 1;
          }
          compatibleTemplatesCount = Math.max(compatibleTemplatesCount, hnswCompatible1024Count, stage2Entries.length);
        } else {
          const rustTopK = getOrBuildEdgeRustTopKIndex(expectedDim, activePatientIds);
          if (rustTopK) {
            compatibleTemplatesCount = rustTopK.compatibleCount;
            diagVersionMismatchCount = rustTopK.versionMismatchCount;
            const pickedOrderIndices = new Set<number>();
            for (const hit of rustTopK.index.searchTopK(probeNorm, 20)) {
              pickedOrderIndices.add(hit.externalId);
            }
            if (mirroredProbeNorm) {
              for (const hit of rustTopK.index.searchTopK(mirroredProbeNorm, 16)) {
                pickedOrderIndices.add(hit.externalId);
              }
            }
            for (const orderIdx of pickedOrderIndices) {
              const p = state.patients[orderIdx];
              if (p && activePatientIds.has(p.id)) {
                stage2Entries.push({ patient: p, orderIdx });
              }
            }
          } else {
            for (let orderIdx = 0; orderIdx < state.patients.length; orderIdx += 1) {
              const p = state.patients[orderIdx];
              if (activePatientIds.has(p.id)) {
                stage2Entries.push({ patient: p, orderIdx });
              }
            }
          }
        }
        stage2CompetingPatients = stage2Entries.map((e) => e.patient);

        for (const { patient: p, orderIdx } of stage2Entries) {

          const tplFront = parseEmbeddingVector(
            state.face_templates.find((t) => t.patientId === p.id && t.pose === 'frontal_centroid')?.vector,
          );
          const tplOverall = parseEmbeddingVector(
            state.face_templates.find((t) => t.patientId === p.id && t.pose === 'overall_centroid')?.vector,
          );
          const parsedMaster = [parseEmbeddingVector(p.masterEmbedding), tplOverall, tplFront].find(
            (v): v is number[] => Boolean(v && v.length === expectedDim),
          );
          if (!parsedMaster) continue;

          const candidateInput = {
            masterEmbedding: parsedMaster,
            angleEmbeddings: {
              center: resolveAngleVec(p, 'center'),
              left: resolveAngleVec(p, 'left'),
              right: resolveAngleVec(p, 'right'),
              up: resolveAngleVec(p, 'up'),
              down: resolveAngleVec(p, 'down'),
            },
            exemplarEmbeddings: (p.exemplarEmbeddings ?? []).filter(
              (ex) => Array.isArray(ex) && ex.length === expectedDim,
            ),
            geometricRatios: p.geometricRatios ?? null,
          };

          const primaryGate = evaluateTripleGateNeuralCandidate(
            probeNorm,
            candidateInput,
            probeRatios,
            liveBucket,
            {
              yawDeg: yawDegVal,
              pitchDeg: pitchDegVal,
              faceHeightRatio: faceHeightRatioVal,
              crossDistanceProbe: isCrossDistanceProbe,
            },
          );
          const mirroredGate = mirroredProbeNorm
            ? evaluateTripleGateNeuralCandidate(
                mirroredProbeNorm,
                candidateInput,
                flippedRatios,
                mirroredBucket,
                {
                  yawDeg: -yawDegVal,
                  pitchDeg: pitchDegVal,
                  faceHeightRatio: faceHeightRatioVal,
                  crossDistanceProbe: isCrossDistanceProbe,
                },
              )
            : null;
          const gate =
            mirroredGate &&
            ((mirroredGate.passed && !primaryGate.passed) ||
              (mirroredGate.passed === primaryGate.passed &&
                mirroredGate.rawCosine > primaryGate.rawCosine))
              ? mirroredGate
              : primaryGate;

          knnScores.push({
            patientId: p.id,
            fullName: p.fullName,
            orderIdx,
            bestRawSim: gate.rawCosine,
            centeredCosine: gate.centeredCosine,
            bestCentroidCosine: gate.bestCentroidCosine,
            gatePassed: gate.passed,
            failureReasons: gate.failureReasons,
          });
        }

        knnScores.sort(
          (a, b) =>
            Number(b.gatePassed) - Number(a.gatePassed) ||
            b.bestRawSim - a.bestRawSim ||
            b.centeredCosine - a.centeredCosine ||
            b.bestCentroidCosine - a.bestCentroidCosine ||
            b.orderIdx - a.orderIdx,
        );
        const top = knnScores[0] ?? null;
        const topName = top ? normalizePatientName(top.fullName) : '';
        const distinctRunners = top
          ? knnScores
              .slice(1)
              .filter((s) => !(topName && normalizePatientName(s.fullName) === topName))
          : [];
        const runner = distinctRunners[0] ?? null;
        const runnerScore = runner ? runner.bestRawSim : 0;
        const margin = top && runner ? top.bestRawSim - runnerScore : 1;

        diagEvaluatedCount = knnScores.length;
        diagTop1Code = maskCandidateCode(top?.patientId);
        diagTop1RawPct = top ? Number((Math.max(0, Math.min(1, top.bestRawSim)) * 100).toFixed(1)) : 0;
        diagTop1CenteredPct = top
          ? Number((Math.max(0, Math.min(1, top.centeredCosine)) * 100).toFixed(1))
          : 0;
        diagTop2Code = maskCandidateCode(runner?.patientId);
        diagTop2RawPct = runner
          ? Number((Math.max(0, Math.min(1, runner.bestRawSim)) * 100).toFixed(1))
          : 0;
        diagMarginPct = top && runner ? Number((margin * 100).toFixed(1)) : 100;
        diagGateFailCodes = top ? top.failureReasons.slice(0, 4) : [];

        const passesCohortGuard = Boolean(
          top && top.bestRawSim > maxCohortScore + STRICT_COHORT_MARGIN,
        );
        const passesMargin =
          distinctRunners.length === 0 || margin >= STRICT_DISTINCTIVENESS_MARGIN;
        const passesCenteredMargin =
          distinctRunners.length === 0 ||
          !runner ||
          (top ? top.centeredCosine - runner.centeredCosine >= 0.06 : false);

        if (top && top.gatePassed && passesCohortGuard && passesMargin && passesCenteredMargin) {
          matchedPatientId = top.patientId;
          matchedPatientName = top.fullName;
          matchedConfidence = Number((Math.max(0, Math.min(1, top.bestRawSim)) * 100).toFixed(1));
        } else if (top && top.gatePassed && passesCohortGuard && (!passesMargin || !passesCenteredMargin)) {
          verifyErrorCode = 'AMBIGUOUS_CLOSE_CANDIDATES';
          matchedConfidence = Number((Math.max(0, Math.min(1, top.bestRawSim)) * 100).toFixed(1));
          diagGateFailCodes = [...diagGateFailCodes, 'AMBIGUOUS_MARGIN'];
        } else if (top) {
          matchedConfidence = Number((Math.max(0, Math.min(1, top.bestRawSim)) * 100).toFixed(1));
          if (!passesCohortGuard) {
            diagGateFailCodes = [...diagGateFailCodes, 'IMPOSTER_COHORT_MARGIN'];
          }
        }
      }

      // Engine-Isolated Pose-Synchronized Multi-Angle Matching (512-D ArcFace ResNet-50 + Hybrid/V1 fallback)
      if (!matchedPatientId && probeEngine !== 'human-faceres-1024d') {
        const yawDegVal = body.yawDeg ?? body.livenessEvidence?.yawDeg ?? 0;
        const pitchDegVal = body.pitchDeg ?? body.livenessEvidence?.pitchDeg ?? 0;
        const rollDegVal = body.rollDeg ?? body.livenessEvidence?.rollDeg ?? 0;
        const livePoseZone = classifyLivePoseZone(yawDegVal, pitchDegVal);
        const mirroredZone = mirrorPoseZone(livePoseZone);

        const mirroredProbeNorm = isVector512(body.mirroredProbeVector)
          ? l2Normalize(body.mirroredProbeVector)
          : isVector512(body.livenessEvidence?.mirroredProbeVector)
            ? l2Normalize(body.livenessEvidence!.mirroredProbeVector)
            : null;
        const primaryVariants: { zone: FacePoseZone5; vec: number[] }[] = [
          { zone: livePoseZone, vec: probeNorm },
        ];
        if (mirroredProbeNorm) {
          primaryVariants.push({ zone: mirroredZone, vec: mirroredProbeNorm });
        }

        const hybridV2Raw =
          body.hybridV2ProbeVector ?? body.livenessEvidence?.hybridV2ProbeVector;
        const mirroredHybridV2Raw =
          body.mirroredHybridV2ProbeVector ?? body.livenessEvidence?.mirroredHybridV2ProbeVector;
        const hybridV2Norm = isVector512(hybridV2Raw) ? l2Normalize(hybridV2Raw) : null;
        const mirroredHybridV2Norm = isVector512(mirroredHybridV2Raw)
          ? l2Normalize(mirroredHybridV2Raw)
          : null;
        const hybridV2Variants: { zone: FacePoseZone5; vec: number[] }[] = hybridV2Norm
          ? [
              { zone: livePoseZone, vec: hybridV2Norm },
              ...(mirroredHybridV2Norm
                ? [{ zone: mirroredZone, vec: mirroredHybridV2Norm }]
                : []),
            ]
          : probeEngine === 'hybrid-v2'
            ? primaryVariants
            : [];

        const legacyV1Raw =
          body.legacyV1ProbeVector ?? body.livenessEvidence?.legacyV1ProbeVector;
        const mirroredLegacyV1Raw =
          body.mirroredLegacyV1ProbeVector ?? body.livenessEvidence?.mirroredLegacyV1ProbeVector;
        const legacyV1ProbeNorm = isVector512(legacyV1Raw) ? l2Normalize(legacyV1Raw) : null;
        const mirroredLegacyV1Norm = isVector512(mirroredLegacyV1Raw)
          ? l2Normalize(mirroredLegacyV1Raw)
          : null;
        const legacyV1Variants: { zone: FacePoseZone5; vec: number[] }[] = legacyV1ProbeNorm
          ? [
              { zone: livePoseZone, vec: legacyV1ProbeNorm },
              ...(mirroredLegacyV1Norm
                ? [{ zone: mirroredZone, vec: mirroredLegacyV1Norm }]
                : []),
            ]
          : probeEngine === 'legacy-v1'
            ? primaryVariants
            : [];
        const arcFaceVariants: { zone: FacePoseZone5; vec: number[] }[] =
          probeEngine === 'arcface-onnx' ? primaryVariants : [];

        const maxArcCohortScore = mirroredProbeNorm
          ? Math.max(computeMaxImposterCohortScore(probeNorm), computeMaxImposterCohortScore(mirroredProbeNorm))
          : computeMaxImposterCohortScore(probeNorm);

        const normalizePatientName = (name: string) => name.trim().toLowerCase().replace(/\s+/g, ' ');
        const scoresByPatient: {
          patientId: string;
          fullName: string;
          orderIdx: number;
          masterNorm: number[];
          dualScore: number;
          engine: BiometricVectorEngine;
          isLegacyV1: boolean;
          raw: number;
          bestCentroidCosine: number;
          euclidDist: number;
          meanCentered: number;
          white: number;
          geometricPenalty: number;
          gate2Passed: boolean;
          tripleGatePassed: boolean;
          bestCos3D: number;
          bestCraniofacialCos: number;
          bestInnerDctCos: number;
          bestInnerDctWhite: number;
          bestInnerPatchCos: number;
          bestInnerPatchWhite: number;
          rankScore: number;
        }[] = [];

        for (let orderIdx = 0; orderIdx < state.patients.length; orderIdx += 1) {
          const p = state.patients[orderIdx];
          if (!activePatientIds.has(p.id)) continue;

          const tplFront = parseEmbeddingVector(
            state.face_templates.find((t) => t.patientId === p.id && t.pose === 'frontal_centroid')?.vector,
          );
          const tplOverall = parseEmbeddingVector(
            state.face_templates.find((t) => t.patientId === p.id && t.pose === 'overall_centroid')?.vector,
          );
          const parsedMaster =
            parseEmbeddingVector(p.masterEmbedding) ??
            tplOverall ??
            tplFront ??
            parseEmbeddingVector(p.biometricHistory?.overall_centroid) ??
            parseEmbeddingVector(p.biometricHistory?.frontal_centroid);
          if (!parsedMaster || parsedMaster.length !== FACE_EMBEDDING_DIM) continue;
          const masterNorm = l2Normalize(parsedMaster);

          const candEngine = detectBiometricVectorEngine(masterNorm, p.biometricEngine);
          const activeVariants =
            candEngine === 'arcface-onnx'
              ? arcFaceVariants
              : candEngine === 'legacy-v1'
                ? legacyV1Variants.length > 0
                  ? legacyV1Variants
                  : hybridV2Variants.length > 0
                    ? hybridV2Variants
                    : probeEngine !== 'arcface-onnx'
                      ? primaryVariants
                      : []
                : hybridV2Variants.length > 0
                  ? hybridV2Variants
                  : probeEngine !== 'arcface-onnx'
                    ? primaryVariants
                    : [];
          if (activeVariants.length === 0) continue;

          const rawAngleMap: Record<FacePoseZone5, number[] | undefined> = {
            center:
              parseEmbeddingVector(p.angleEmbeddings?.center) ??
              tplFront ??
              parseEmbeddingVector(p.biometricHistory?.frontal_centroid),
            left:
              parseEmbeddingVector(p.angleEmbeddings?.left) ??
              parseEmbeddingVector(state.face_templates.find((t) => t.patientId === p.id && t.pose === 'left')?.vector),
            right:
              parseEmbeddingVector(p.angleEmbeddings?.right) ??
              parseEmbeddingVector(state.face_templates.find((t) => t.patientId === p.id && t.pose === 'right')?.vector),
            up:
              parseEmbeddingVector(p.angleEmbeddings?.up) ??
              parseEmbeddingVector(state.face_templates.find((t) => t.patientId === p.id && t.pose === 'nod')?.vector),
            down:
              parseEmbeddingVector(p.angleEmbeddings?.down) ??
              parseEmbeddingVector(state.face_templates.find((t) => t.patientId === p.id && t.pose === 'nod')?.vector),
          };
          const angleMap: Record<FacePoseZone5, number[]> = {
            center: rawAngleMap.center ?? masterNorm,
            left: rawAngleMap.left ?? masterNorm,
            right: rawAngleMap.right ?? masterNorm,
            up: rawAngleMap.up ?? masterNorm,
            down: rawAngleMap.down ?? masterNorm,
          };

          const gate2Check = evaluateAppearanceAndCraniofacialGate(
            probeRatios,
            p.geometricRatios ?? null,
          );

          let bestDual = -1;
          let bestRaw = 0;
          let bestCentroidCos = 0;
          let bestEuclid = Number.POSITIVE_INFINITY;
          let bestMeanCentered = 0;
          let bestWhite = 0;
          let bestGeomPenalty = 0;
          let tripleGatePassed = false;
          let bestCos3D = 0;
          let bestCraniofacialCos = 0;
          let bestInnerDctCos = 0;
          let bestInnerDctWhite = 0;
          let bestInnerPatchCos = 0;
          let bestInnerPatchWhite = 0;

          if (candEngine === 'arcface-onnx') {
            for (const variant of activeVariants) {
              const gate = evaluateTripleGateNeuralCandidate(
                variant.vec,
                {
                  masterEmbedding: masterNorm,
                  angleEmbeddings: rawAngleMap,
                  exemplarEmbeddings: p.exemplarEmbeddings,
                  geometricRatios: p.geometricRatios ?? null,
                },
                probeRatios,
              );
              const candidateScore = gate.passed ? gate.rawCosine : gate.rawCosine * 0.5;
              if (candidateScore > bestDual) {
                bestDual = candidateScore;
                bestRaw = gate.rawCosine;
                bestCentroidCos = gate.bestCentroidCosine;
                bestEuclid = gate.l2Dist;
                bestMeanCentered = gate.centeredCosine;
                bestWhite = gate.rawCosine;
                tripleGatePassed = gate.passed;
              }
            }
          } else {
            for (const variant of activeVariants) {
              const sameZoneVec = angleMap[variant.zone] ?? masterNorm;
              const sameZoneDual = computeDualFactorBiometricScore(variant.vec, sameZoneVec, {
                probeRatios,
                candidateRatios: p.geometricRatios ?? null,
              });
              const masterDual = computeDualFactorBiometricScore(variant.vec, masterNorm, {
                probeRatios,
                candidateRatios: p.geometricRatios ?? null,
              });
              const dualScore =
                0.55 * sameZoneDual.dualFactorScore + 0.45 * masterDual.dualFactorScore;
              if (dualScore > bestDual) {
                bestDual = dualScore;
                const dom =
                  sameZoneDual.dualFactorScore >= masterDual.dualFactorScore
                    ? sameZoneDual
                    : masterDual;
                bestRaw = dom.rawCos;
                bestCentroidCos = dom.rawCos;
                bestEuclid = euclideanDistance(variant.vec, masterNorm);
                bestMeanCentered = dom.meanCenteredCos;
                bestWhite = Math.max(sameZoneDual.whitenedCos, masterDual.whitenedCos);
                bestGeomPenalty = Math.max(
                  sameZoneDual.geometricPenalty,
                  masterDual.geometricPenalty,
                );
                if (dom.faceCore) {
                  bestCos3D = dom.faceCore.cos3DNormalized;
                  bestCraniofacialCos = dom.faceCore.craniofacialCos;
                  bestInnerDctCos = dom.faceCore.innerDctCos;
                  bestInnerDctWhite = dom.faceCore.innerDctWhitenedCos;
                  bestInnerPatchCos = dom.faceCore.innerPatchCos;
                  bestInnerPatchWhite = dom.faceCore.innerPatchWhitenedCos;
                }
              }
            }
          }

          if (bestDual >= 0) {
            scoresByPatient.push({
              patientId: p.id,
              fullName: p.fullName,
              orderIdx,
              masterNorm,
              dualScore: bestDual,
              engine: candEngine,
              isLegacyV1: candEngine === 'legacy-v1',
              raw: bestRaw,
              bestCentroidCosine: bestCentroidCos,
              euclidDist: bestEuclid,
              meanCentered: bestMeanCentered,
              white: bestWhite,
              geometricPenalty: bestGeomPenalty,
              gate2Passed: gate2Check.passed,
              tripleGatePassed,
              bestCos3D,
              bestCraniofacialCos,
              bestInnerDctCos,
              bestInnerDctWhite,
              bestInnerPatchCos,
              bestInnerPatchWhite,
              rankScore: candEngine === 'arcface-onnx'
                ? tripleGatePassed
                  ? bestRaw
                  : bestRaw * 0.5
                : bestDual,
            });
          }
        }

        const sortScores = (list: typeof scoresByPatient) =>
          [...list].sort((a, b) => {
            if (a.tripleGatePassed !== b.tripleGatePassed) {
              return Number(b.tripleGatePassed) - Number(a.tripleGatePassed);
            }
            const nameA = normalizePatientName(a.fullName);
            const nameB = normalizePatientName(b.fullName);
            if (nameA && nameA === nameB && Math.abs(b.rankScore - a.rankScore) < 0.035) {
              return b.orderIdx - a.orderIdx;
            }
            return b.rankScore - a.rankScore;
          });

        const isAngledPose =
          livePoseZone !== 'center' ||
          Math.abs(yawDegVal) > 8 ||
          Math.abs(pitchDegVal) > 6 ||
          Math.abs(rollDegVal) > 10;

        // 1. Prioritize pure ArcFace ResNet-50 candidates with full Triple-Gate (Zero Loopholes)
        const arcScores = sortScores(scoresByPatient.filter((s) => s.engine === 'arcface-onnx'));
        const arcTop = arcScores[0];
        if (arcTop) {
          const arcTopName = normalizePatientName(arcTop.fullName);
          const arcRunners = arcScores.slice(1).filter((s) => {
            const sName = normalizePatientName(s.fullName);
            return !(arcTopName && sName && sName === arcTopName);
          });
          const arcRunner = arcRunners[0];
          const arcRunnerScore = arcRunner
            ? Math.max(arcRunner.raw, arcRunner.bestCentroidCosine)
            : 0;
          const arcMargin = arcRunner ? arcTop.raw - arcRunnerScore : 1;
          const arcPassesCohort = arcTop.raw > maxArcCohortScore + STRICT_COHORT_MARGIN;
          const arcPassesGate = arcTop.tripleGatePassed && arcPassesCohort;
          const arcPassesMargin =
            arcRunners.length === 0 || arcMargin >= STRICT_DISTINCTIVENESS_MARGIN;

          if (arcPassesGate && !arcPassesMargin) {
            verifyErrorCode = 'AMBIGUOUS_CLOSE_CANDIDATES';
          } else if (arcPassesGate && arcPassesMargin) {
            matchedConfidence = Number((Math.max(0, Math.min(1, arcTop.raw)) * 100).toFixed(1));
            matchedPatientId = arcTop.patientId;
            matchedPatientName = arcTop.fullName;
          }
        }

        // 2. Fallback to isolated Hybrid-V2 / Legacy-V1 pool ONLY if no ArcFace candidate matched/collided
        if (!matchedPatientId && !verifyErrorCode) {
          const legacyScores = sortScores(
            scoresByPatient.filter((s) => s.engine !== 'arcface-onnx'),
          );
          const top = legacyScores[0];
          const topName = top ? normalizePatientName(top.fullName) : '';
          const distinctRunners = top
            ? legacyScores.slice(1).filter((s) => {
                const sName = normalizePatientName(s.fullName);
                return !(topName && sName && sName === topName);
              })
            : [];
          const runner = distinctRunners[0];
          const margin = runner ? top.dualScore - runner.dualScore : 1;
          const passesMargin =
            distinctRunners.length === 0 || margin >= STRICT_DISTINCTIVENESS_MARGIN;
          const topIsLegacyV1 = Boolean(top?.isLegacyV1);
          const minDualThresh = topIsLegacyV1
            ? isAngledPose
              ? 0.80
              : 0.84
            : isAngledPose
              ? 0.78
              : 0.82;
          const minWhiteThresh = topIsLegacyV1 ? 0.45 : 0.42;

          const passesSubbandFloor = Boolean(
            top &&
              top.bestInnerDctCos >= 0.42 &&
              top.bestInnerDctWhite >= 0.22 &&
              top.bestInnerPatchCos >= 0.38 &&
              top.bestInnerPatchWhite >= 0.18 &&
              top.bestCos3D >= 0.68 &&
              top.bestCraniofacialCos >= 0.36,
          );
          const passesDualGate = Boolean(
            top &&
              top.gate2Passed &&
              top.raw >= STRICT_RAW_COSINE_THRESHOLD &&
              top.raw > maxArcCohortScore + STRICT_COHORT_MARGIN &&
              top.meanCentered >= STRICT_CENTERED_COSINE_THRESHOLD &&
              top.euclidDist <= STRICT_MAX_EUCLIDEAN_DISTANCE &&
              top.dualScore >= minDualThresh &&
              top.white >= minWhiteThresh &&
              top.geometricPenalty <= 0.14 &&
              passesSubbandFloor,
          );

          if (top && passesDualGate && !passesMargin) {
            verifyErrorCode = 'AMBIGUOUS_CLOSE_CANDIDATES';
          }

          if (top && passesDualGate && passesMargin) {
            matchedConfidence = Number((Math.max(0, Math.min(1, top.raw)) * 100).toFixed(1));
            matchedPatientId = top.patientId;
            matchedPatientName = top.fullName;
          } else if (top || arcTop) {
            const bestScore = Math.max(top?.raw ?? 0, arcTop?.raw ?? 0);
            matchedConfidence = Number((Math.max(0, Math.min(1, bestScore)) * 100).toFixed(1));
          }
        }
      }

        if (matchedPatientId) {
          break;
        }
      }

      const minConfidenceFloor = STRICT_RAW_COSINE_THRESHOLD * 100;
      const effectiveThresholdPct = isNonNegativeRelu6Vector(probeNorm)
        ? Number((STRICT_RELU6_RAW_COSINE_THRESHOLD * 100).toFixed(1))
        : Number(minConfidenceFloor.toFixed(1));
      const buildVerifyDiagnostics = (
        reasonCode: BiometricVerifyReasonCode,
      ): BiometricVerifyDiagnostics => ({
        reasonCode,
        evaluatedCandidatesCount:
          diagEvaluatedCount > 0 ? diagEvaluatedCount : compatibleTemplatesCount,
        totalActivePatients: Math.max(activePatientIds.size, hnswTotalActiveCount),
        compatibleTemplatesCount,
        versionMismatchCount: diagVersionMismatchCount,
        filteredOutCount: filteredOutByStatusOrExclude,
        thresholdPercent: effectiveThresholdPct,
        livenessPassed: body.livenessEvidence ? body.livenessEvidence.biologicalVerified === true : true,
        top1Code: diagTop1Code,
        top1ScorePercent: diagTop1RawPct || matchedConfidence,
        top1CenteredPercent: diagTop1CenteredPct,
        top2Code: diagTop2Code,
        top2ScorePercent: diagTop2RawPct,
        marginPercent: diagMarginPct,
        gateFailCodes: diagGateFailCodes,
        probeDim: probeNorm.length,
        probeEngine,
        dbFresh,
      });

      if (!matchedPatientId || matchedConfidence < minConfidenceFloor) {
        const computedReasonCode: BiometricVerifyReasonCode =
          verifyErrorCode === 'AMBIGUOUS_CLOSE_CANDIDATES'
            ? 'AMBIGUOUS'
            : compatibleTemplatesCount > 0
              ? 'BELOW_THRESHOLD'
              : diagVersionMismatchCount > 0
                ? 'VERSION_MISMATCH'
                : filteredOutByStatusOrExclude > 0
                  ? 'PATIENT_FILTERED_OUT'
                  : 'NO_TEMPLATES_IN_LIBRARY';
        const diagnostics = buildVerifyDiagnostics(computedReasonCode);
        recordFailedBiometricVerify(verifyRateKey, verifyNowMs);
        if (computedReasonCode !== 'BELOW_THRESHOLD') {
          recordAudit({
            eventType: `BIOMETRIC_VERIFY_${computedReasonCode}`,
            actorRole: 'patient_kiosk',
            actorId: clientDeviceId,
            actorName: 'Kiosk Face Sensor',
            ipAddress: clientIp,
            deviceId: clientDeviceId,
            detail: `Unmatched face login (${computedReasonCode}, compat=${compatibleTemplatesCount}, mismatch=${diagVersionMismatchCount}, filtered=${filteredOutByStatusOrExclude})`,
          });
        } else {
          const lastLogAt = lastBelowThresholdAuditByDevice.get(clientDeviceId) ?? 0;
          if (verifyNowMs - lastLogAt >= 4000) {
            lastBelowThresholdAuditByDevice.set(clientDeviceId, verifyNowMs);
            if (lastBelowThresholdAuditByDevice.size > 300) {
              const oldest = lastBelowThresholdAuditByDevice.keys().next().value;
              if (oldest) lastBelowThresholdAuditByDevice.delete(oldest);
            }
            recordAudit({
              eventType: 'BIOMETRIC_VERIFY_BELOW_THRESHOLD',
              actorRole: 'patient_kiosk',
              actorId: clientDeviceId,
              actorName: 'Kiosk Face Sensor',
              ipAddress: clientIp,
              deviceId: clientDeviceId,
              detail: `Unmatched face login (BELOW_THRESHOLD, top1=${diagTop1Code ?? 'none'}@${diagTop1RawPct || matchedConfidence}%/c=${diagTop1CenteredPct}%, thr=${effectiveThresholdPct}%, compat=${compatibleTemplatesCount}, fails=${diagGateFailCodes.slice(0, 3).join('|') || 'none'})`,
            });
          }
        }
        return jsonResponse(
          {
            ...result,
            matched: false,
            patientId: null,
            patientName: null,
            topCandidate: null,
            runnerUp: null,
            confidencePercent: matchedConfidence,
            reasonCode: computedReasonCode,
            diagnostics,
            ...(verifyErrorCode ? { error: verifyErrorCode, failureReasons: [verifyErrorCode] } : {}),
          },
          401,
        );
      }

      const patient =
        (matchedPatientId ? hnswCandidateMap.get(matchedPatientId) : undefined) ??
        state.patients.find((p) => p.id === matchedPatientId && activePatientIds.has(p.id)) ??
        null;
      if (!patient) {
        recordFailedBiometricVerify(verifyRateKey, verifyNowMs);
        return jsonResponse(
          {
            ...result,
            matched: false,
            patientId: null,
            patientName: null,
            topCandidate: null,
            runnerUp: null,
            reason: 'PATIENT_NOT_FOUND_OR_DELETED',
            reasonCode: 'PATIENT_FILTERED_OUT' as BiometricVerifyReasonCode,
            diagnostics: buildVerifyDiagnostics('PATIENT_FILTERED_OUT'),
          },
          401,
        );
      }

      // Atomic Multi-Frame Consensus Check (supports fast 2-frame Kiosk lock AND 3-frame callers in 1 RTT):
      // Preserves multi-frame voting, low variance (<= 0.08), monotonic timestamps, anti-replay,
      // and per-frame biometric strictness across ALL stored angles without serial network round trips.
      let consensusFramesVerified = 1;
      const rawFrameVectorsInput = Array.isArray(body.frameVectors)
        ? body.frameVectors
        : Array.isArray((body.livenessEvidence as { frameVectors?: unknown } | undefined)?.frameVectors)
          ? ((body.livenessEvidence as { frameVectors?: unknown }).frameVectors as unknown[])
          : null;
      const rawFrameTimestampsInput = Array.isArray(body.frameTimestamps)
        ? body.frameTimestamps
        : Array.isArray((body.livenessEvidence as { frameTimestamps?: unknown } | undefined)?.frameTimestamps)
          ? ((body.livenessEvidence as { frameTimestamps?: unknown }).frameTimestamps as unknown[])
          : null;

      if (rawFrameVectorsInput && rawFrameVectorsInput.length >= 2) {
        const expectedDim = probeNorm.length;
        const targetConsensusCount = Math.min(3, rawFrameVectorsInput.length);
        const consensusSlice = rawFrameVectorsInput.slice(-targetConsensusCount);
        const validFrames = consensusSlice.every((v) => isValidBiometricVector(v, expectedDim))
          ? (consensusSlice as number[][]).map((v) => l2Normalize(v))
          : null;

        let timestampsValid = true;
        if (rawFrameTimestampsInput && rawFrameTimestampsInput.length >= targetConsensusCount) {
          const tsSlice = rawFrameTimestampsInput.slice(-targetConsensusCount).map((n) => Number(n));
          let strictlyIncreasing = tsSlice.every((t) => Number.isFinite(t));
          for (let tIdx = 1; strictlyIncreasing && tIdx < tsSlice.length; tIdx += 1) {
            if (tsSlice[tIdx] <= tsSlice[tIdx - 1]) {
              strictlyIncreasing = false;
            }
          }
          timestampsValid =
            strictlyIncreasing && tsSlice[tsSlice.length - 1] - tsSlice[0] <= 10_000;
        }

        let isReplayDuplicate = false;
        if (validFrames) {
          for (let i = 0; i < validFrames.length; i += 1) {
            for (let j = i + 1; j < validFrames.length; j += 1) {
              if (cosineSimilarity(validFrames[i], validFrames[j]) >= 0.9999995) {
                isReplayDuplicate = true;
                break;
              }
            }
          }
        }

        const matchedTemplates: number[][] = [];
        const addTemplateIfValid = (raw: unknown) => {
          const parsed = parseEmbeddingVector(raw);
          if (parsed && parsed.length === expectedDim) {
            matchedTemplates.push(l2Normalize(parsed));
          }
        };
        addTemplateIfValid(patient.masterEmbedding);
        addTemplateIfValid(patient.angleEmbeddings?.center);
        addTemplateIfValid(patient.angleEmbeddings?.left);
        addTemplateIfValid(patient.angleEmbeddings?.right);
        addTemplateIfValid(patient.angleEmbeddings?.up);
        addTemplateIfValid(patient.angleEmbeddings?.down);
        for (const ex of patient.exemplarEmbeddings ?? []) {
          addTemplateIfValid(ex);
        }
        for (const tpl of state.face_templates) {
          if (tpl.patientId === patient.id) {
            addTemplateIfValid(tpl.vector);
          }
        }

        const matchedCenteredTemplates = matchedTemplates
          .map((t) => computeZeroMeanCenteredVectorStrict(t))
          .filter((v): v is number[] => Boolean(v));
        const isRelu6Probe = isNonNegativeRelu6Vector(probeNorm);
        const perFrameMinRaw = isRelu6Probe ? 0.865 : STRICT_RAW_COSINE_THRESHOLD;
        const perFrameMinCentered = isRelu6Probe ? 0.82 : STRICT_CENTERED_COSINE_THRESHOLD;
        const perFrameMaxL2 = isRelu6Probe
          ? STRICT_RELU6_MAX_EUCLIDEAN_DISTANCE + 0.02
          : STRICT_MAX_EUCLIDEAN_DISTANCE;

        const normalizeName = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
        const matchedNormName = normalizeName(patient.fullName);
        const otherActiveMasters: number[][] = [];
        const competitorPool =
          stage2CompetingPatients.length > 0 ? stage2CompetingPatients : state.patients;
        for (const other of competitorPool) {
          if (!activePatientIds.has(other.id) || other.id === patient.id) continue;
          if (matchedNormName && normalizeName(other.fullName) === matchedNormName) continue;
          const om = parseEmbeddingVector(other.masterEmbedding);
          if (om && om.length === expectedDim) {
            otherActiveMasters.push(l2Normalize(om));
          }
        }

        let hardConsensusReject = Boolean(!validFrames || !timestampsValid || isReplayDuplicate || matchedTemplates.length === 0);
        let allFramesStrict = !hardConsensusReject;
        const frameRawScores: number[] = [];
        const frameCenteredScores: number[] = [];

        if (!hardConsensusReject && validFrames) {
          for (const fNorm of validFrames) {
            let bestRaw = -1;
            let bestL2 = Number.POSITIVE_INFINITY;
            for (const tpl of matchedTemplates) {
              const rCos = cosineSimilarity(fNorm, tpl);
              if (rCos > bestRaw) bestRaw = rCos;
              const dist = euclideanDistance(fNorm, tpl);
              if (dist < bestL2) bestL2 = dist;
            }
            const fCentered = computeZeroMeanCenteredVectorStrict(fNorm);
            let bestCentered = -1;
            if (fCentered) {
              for (const tplC of matchedCenteredTemplates) {
                const cCos = cosineSimilarity(fCentered, tplC);
                if (cCos > bestCentered) bestCentered = cCos;
              }
            }
            const beatsAllOthers = otherActiveMasters.every(
              (om) => bestRaw > cosineSimilarity(fNorm, om),
            );
            frameRawScores.push(bestRaw);
            frameCenteredScores.push(bestCentered);
            // Hard-reject mixed stranger frames (< 0.84 raw or beaten by another patient)
            if (bestRaw < STRICT_RAW_COSINE_THRESHOLD || !beatsAllOthers) {
              hardConsensusReject = true;
              allFramesStrict = false;
              break;
            }
            if (
              bestRaw < perFrameMinRaw ||
              bestCentered < perFrameMinCentered ||
              bestL2 > perFrameMaxL2
            ) {
              allFramesStrict = false;
            }
          }
        }

        if (!hardConsensusReject && frameRawScores.length === targetConsensusCount) {
          const minRaw = Math.min(...frameRawScores);
          const maxRaw = Math.max(...frameRawScores);
          const meanRaw =
            frameRawScores.reduce((acc, s) => acc + s, 0) / frameRawScores.length;
          const meanCentered =
            frameCenteredScores.reduce((acc, s) => acc + s, 0) / frameCenteredScores.length;
          const meanRawFloor = isRelu6Probe
            ? STRICT_RELU6_RAW_COSINE_THRESHOLD
            : STRICT_RAW_COSINE_THRESHOLD;
          const meanCenteredFloor = isRelu6Probe
            ? STRICT_RELU6_CENTERED_COSINE_THRESHOLD
            : STRICT_CENTERED_COSINE_THRESHOLD;
          if (maxRaw - minRaw > 0.08) {
            hardConsensusReject = true;
          } else if (
            allFramesStrict &&
            meanRaw >= meanRawFloor &&
            meanCentered >= meanCenteredFloor
          ) {
            consensusFramesVerified = targetConsensusCount;
          } else {
            // Probe centroid already passed full Triple-Gate + Cohort + Margin and raw frames
            // are genuine (>= 0.84, distinct, low-variance); require standard multi-call streak instead of
            // discarding a valid patient match because 1 pre-warm frame dipped slightly below 0.88.
            consensusFramesVerified = 1;
          }
        }

        if (hardConsensusReject) {
          diagGateFailCodes = [...diagGateFailCodes, 'FRAME_CONSENSUS_FAILED'];
          recordFailedBiometricVerify(verifyRateKey, verifyNowMs);
          return jsonResponse(
            {
              ...result,
              matched: false,
              patientId: null,
              patientName: null,
              topCandidate: null,
              runnerUp: null,
              confidencePercent: matchedConfidence,
              consensusFramesVerified: 0,
              reasonCode: 'BELOW_THRESHOLD' as BiometricVerifyReasonCode,
              diagnostics: buildVerifyDiagnostics('BELOW_THRESHOLD'),
              failureReasons: ['FRAME_CONSENSUS_FAILED'],
            },
            401,
          );
        }
      }

      failedBiometricVerifyLog.delete(verifyRateKey);

      const { course, sessions: patientSessions } = await hydrateMatchedPatientLiveSchedule(patient, 2400);
      const clinicDate = resolveClinicTodayDateContext(body.clientTodayIso);
      const todayRoutine = course?.weeklySchedule.find((d) => d.dayIndex === clinicDate.dayIndex) ?? null;
      const todaySchedule = resolveTodayPatientSchedule({
        rehabSchedules: patient.rehabSchedules,
        rehabSessions: patientSessions,
        todayRoutine,
        weeklySchedule: course?.weeklySchedule,
        nextAppointmentDate: patient.nextAppointmentDate,
        fallbackNextAppointmentDate: patient.nextAppointmentDate,
        exercisesCatalog: state.exercises,
        todayIso: clinicDate.todayIso,
      });

      recordAudit({
        eventType: 'BIOMETRIC_FACE_VERIFIED',
        actorRole: 'patient_kiosk',
        actorId: matchedPatientId,
        actorName: matchedPatientName ?? patient.fullName,
        ipAddress: clientIp,
        deviceId: clientDeviceId,
        targetId: matchedPatientId,
        detail: `3D Multi-Angle Face ID matched (${matchedConfidence}%)`,
      });

      return jsonResponse({
        ...result,
        matched: true,
        patientId: matchedPatientId,
        patientName: matchedPatientName ?? patient.fullName,
        confidencePercent: matchedConfidence,
        consensusFramesVerified,
        reasonCode: 'MATCHED' as BiometricVerifyReasonCode,
        diagnostics: buildVerifyDiagnostics('MATCHED'),
        patient: {
          id: patient.id,
          hn: patient.hn,
          fullName: patient.fullName,
          nextAppointmentDate: todaySchedule.nextAppointmentDate,
          careGroup: patient.careGroup,
          affectedSide: patient.affectedSide,
          motorAssessmentScore: patient.motorAssessmentScore,
          adlDressingScore: patient.adlDressingScore,
          maxSafeRomDeg: patient.maxSafeRomDeg,
          universalHealthLinkCode: patient.universalHealthLinkCode,
        },
        todayRoutine,
        rehabSchedules: patient.rehabSchedules ?? [],
        recentSessions: patientSessions.slice(0, 30),
        todayExercises: todaySchedule.todayExercises,
        hasAppointmentToday: todaySchedule.hasAppointmentToday,
        completedToday: todaySchedule.completedToday,
        biometricTemplate:
          patient.masterEmbedding && patient.masterEmbedding.length > 0
            ? {
                patientId: patient.id,
                hn: patient.hn,
                fullName: patient.fullName,
                masterEmbedding: patient.masterEmbedding,
                angleEmbeddings: patient.angleEmbeddings,
                exemplarEmbeddings: patient.exemplarEmbeddings,
                biometricEngine: patient.biometricEngine,
                geometricRatios: patient.geometricRatios,
              }
            : null,
      });
    }

    // Public Kiosk PIN Login (matches active patient server-side without exposing listPatients PHI)
    if (pathname === '/api/kiosk/pin-login' && method === 'POST') {
      const pinRate = checkAndRecordPinLoginAttempt(clientIp, Date.now());
      if (pinRate.limited) {
        recordAudit({
          eventType: 'KIOSK_PIN_RATE_LIMITED',
          actorRole: 'patient_kiosk',
          actorId: clientDeviceId,
          actorName: 'Kiosk PIN Pad',
          ipAddress: clientIp,
          deviceId: clientDeviceId,
          detail: `Rate limited PIN login attempts from ${clientIp} (retry after ${pinRate.retryAfterSec}s)`,
        });
        return jsonResponse(
          {
            matched: false,
            error: 'RATE_LIMITED',
            retryAfterSec: pinRate.retryAfterSec,
            message: 'ลองกรอกรหัสเกินจำนวนครั้งที่กำหนด กรุณารอสักครู่แล้วลองใหม่อีกครั้ง',
          },
          429,
        );
      }
      const body = await readJsonBody<{ pin?: string; clientTodayIso?: string }>(request);
      const rawPin = String(body?.pin ?? '').trim();
      const digits = rawPin.replace(/\D/g, '');
      const normalized = rawPin.toLowerCase();
      if (rawPin.length < 4 && digits.length < 4) {
        return jsonResponse(
          { matched: false, error: 'VALIDATION_ERROR', message: 'กรุณาระบุเลข HN หรือเบอร์โทร 4 ตัวท้าย' },
          400,
        );
      }

      const findActivePinMatch = (): PatientRecord | null => {
        const deletedSet = new Set((state.deleted_patient_ids ?? []).map((x) => x.trim().toLowerCase()));
        const activeList = state.patients.filter(
          (p) =>
            (p.registrationStatus ?? 'active') === 'active' &&
            !deletedSet.has(p.id.trim().toLowerCase()) &&
            (!p.hn || !deletedSet.has(p.hn.trim().toLowerCase())),
        );
        return (
          activeList.find((p) => {
            const cleanPhone = (p.phone ?? '').replace(/\D/g, '');
            const cleanHn = (p.hn ?? '').replace(/\D/g, '');
            return (
              (digits.length >= 4 && cleanPhone.length >= 4 && cleanPhone.endsWith(digits)) ||
              (digits.length >= 4 && cleanHn.length >= 4 && cleanHn.endsWith(digits)) ||
              (p.hn ?? '').trim().toLowerCase() === normalized
            );
          }) ?? null
        );
      };

      let matchedPatient = findActivePinMatch();
      if (!matchedPatient && supabase && !isSupabaseCircuitOpen(supabase)) {
        const livePinSync = await hydrateBiometricsLiveFromSupabase(supabase, state, 3500, {
          tripCircuitOnTimeout: false,
          allowCircuitProbe: true,
          waitUntil: runWaitUntil,
        });
        if (livePinSync.ok) {
          lastLiveBioHydratedAt = Date.now();
          matchedPatient = findActivePinMatch();
        }
      }

      if (!matchedPatient) {
        return jsonResponse(
          { matched: false, error: 'PATIENT_NOT_FOUND', message: 'ไม่พบบัญชีผู้ป่วยที่ตรงกับเลขยืนยันนี้' },
          404,
        );
      }

      const { course, sessions: pinPatientSessions } = await hydrateMatchedPatientLiveSchedule(
        matchedPatient,
        2400,
      );
      const pinClinicDate = resolveClinicTodayDateContext(body?.clientTodayIso);
      const todayRoutine = course?.weeklySchedule.find((d) => d.dayIndex === pinClinicDate.dayIndex) ?? null;
      const todaySchedule = resolveTodayPatientSchedule({
        rehabSchedules: matchedPatient.rehabSchedules,
        rehabSessions: pinPatientSessions,
        todayRoutine,
        weeklySchedule: course?.weeklySchedule,
        nextAppointmentDate: matchedPatient.nextAppointmentDate,
        fallbackNextAppointmentDate: matchedPatient.nextAppointmentDate,
        exercisesCatalog: state.exercises,
        todayIso: pinClinicDate.todayIso,
      });

      recordAudit({
        eventType: 'KIOSK_PIN_LOGIN',
        actorRole: 'patient_kiosk',
        actorId: matchedPatient.id,
        actorName: matchedPatient.fullName,
        ipAddress: clientIp,
        deviceId: clientDeviceId,
        targetId: matchedPatient.id,
        detail: `Kiosk PIN fallback login for ${matchedPatient.fullName} (${matchedPatient.hn})`,
      });

      return jsonResponse({
        matched: true,
        patientId: matchedPatient.id,
        patientName: matchedPatient.fullName,
        patient: {
          id: matchedPatient.id,
          hn: matchedPatient.hn,
          fullName: matchedPatient.fullName,
          nextAppointmentDate: todaySchedule.nextAppointmentDate,
          careGroup: matchedPatient.careGroup,
          affectedSide: matchedPatient.affectedSide,
          motorAssessmentScore: matchedPatient.motorAssessmentScore,
          adlDressingScore: matchedPatient.adlDressingScore,
          maxSafeRomDeg: matchedPatient.maxSafeRomDeg,
          universalHealthLinkCode: matchedPatient.universalHealthLinkCode,
        },
        biometricTemplate:
          matchedPatient.masterEmbedding && matchedPatient.masterEmbedding.length > 0
            ? {
                patientId: matchedPatient.id,
                hn: matchedPatient.hn,
                fullName: matchedPatient.fullName,
                masterEmbedding: matchedPatient.masterEmbedding,
                angleEmbeddings: matchedPatient.angleEmbeddings,
                exemplarEmbeddings: matchedPatient.exemplarEmbeddings,
                biometricEngine: matchedPatient.biometricEngine,
                geometricRatios: matchedPatient.geometricRatios,
              }
            : null,
        todayRoutine,
        rehabSchedules: matchedPatient.rehabSchedules ?? [],
        recentSessions: pinPatientSessions.slice(0, 30),
        todayExercises: todaySchedule.todayExercises,
        hasAppointmentToday: todaySchedule.hasAppointmentToday,
        completedToday: todaySchedule.completedToday,
      });
    }

    // ========================
    // 4. PATIENTS, DELEGATION & APPEND-ONLY NOTES
    // ========================
    if (pathname === '/api/patients' && method === 'GET') {
      const err = requireAuth(authUser);
      if (err) return err;
      const actor = authUser!;
      const wantRefresh =
        reqUrl.searchParams.get('refresh') === '1' || reqUrl.searchParams.get('refresh') === 'true';

      // Fast-path direct Supabase read (identical to Kiosk reliability: never blocked by 17-table hydration timeout)
      let syncErrorMessage: string | null = null;
      if (supabase && (wantRefresh || state.patients.length === 0 || !hydrated)) {
        try {
          let directTimer: ReturnType<typeof setTimeout> | undefined;
          const runDirectPatientsSelect = () =>
            selectExplicitWithFallback(
              'patients',
              (cols) => {
                const q = supabase.from('patients').select(cols) as unknown as {
                  order?: (col: string, opts?: { ascending?: boolean }) => PromiseLike<unknown>;
                } & PromiseLike<unknown>;
                return typeof q.order === 'function'
                  ? q.order('created_at', { ascending: false })
                  : q;
              },
              PATIENTS_DIRECTORY_EGRESS_SAFE_COLS,
              PATIENTS_MINIMAL_SAFE_COLS,
              250,
            );
          // Fetch ONLY lightweight scalar biometric metadata (NEVER 1024-D float arrays!) for Admin directory listing
          const runDirectBiometricsSelect = () =>
            selectExplicitWithFallback(
              'patient_biometrics',
              (cols) => supabase.from('patient_biometrics').select(cols),
              'patient_id,hn,embedding_dim,biometric_engine,frames_captured,avatar_url,updated_at',
              'patient_id,hn,frames_captured,updated_at',
              250,
            );
          const directOutcome = await Promise.race([
            Promise.allSettled([
              runDirectPatientsSelect(),
              runDirectBiometricsSelect(),
            ]).then((results) => ({ timedOut: false as const, results })),
            new Promise<{ timedOut: true }>((resolve) => {
              directTimer = setTimeout(() => resolve({ timedOut: true }), 4000);
            }),
          ]).finally(() => {
            if (directTimer !== undefined) clearTimeout(directTimer);
          });

          if (directOutcome.timedOut) {
            syncErrorMessage = 'หมดเวลาการเชื่อมต่อ Supabase ระหว่างดึงรายชื่อผู้ป่วย';
          } else {
            const [patSettled, bioSettled] = directOutcome.results;
            const rawRes =
              patSettled.status === 'fulfilled'
                ? (patSettled.value as {
                    data?: Record<string, unknown>[] | null;
                    error?: { code?: string; message?: string } | null;
                  })
                : null;
            if (patSettled.status === 'rejected') {
              syncErrorMessage =
                patSettled.reason instanceof Error ? patSettled.reason.message : String(patSettled.reason);
            } else if (rawRes?.error) {
              syncErrorMessage = rawRes.error.code
                ? `[${rawRes.error.code}] ${rawRes.error.message ?? 'Supabase query error'}`
                : rawRes.error.message ?? 'Supabase query error';
            }

            const bioByPatientId = new Map<
              string,
              {
                hasRecord?: boolean;
                embeddingDim?: number;
                masterEmbedding?: number[];
                angleEmbeddings?: AngleEmbeddings5D;
                exemplarEmbeddings?: number[][];
                biometricEngine?: 'human-faceres-1024d' | 'arcface-onnx' | 'hybrid-512d';
                framesCaptured?: number;
                avatarUrl?: string;
                updatedAt?: string;
              }
            >();
            if (bioSettled.status === 'fulfilled') {
              const bioRes = bioSettled.value as {
                data?: Record<string, unknown>[] | null;
                error?: unknown;
              };
              if (!bioRes?.error && Array.isArray(bioRes?.data)) {
                for (const br of bioRes.data) {
                  const bpid = String(br.patient_id ?? '').trim();
                  if (!bpid) continue;
                  const mVec = parseEmbeddingVector(br.master_embedding);
                  const aObj = normalizeAngleEmbeddingsInput(br.angle_embeddings) ?? undefined;
                  const metaDim = Number(br.embedding_dim ?? 0);
                  const metaFrames = typeof br.frames_captured === 'number' ? br.frames_captured : 0;
                  bioByPatientId.set(bpid, {
                    hasRecord: true,
                    ...(Number.isFinite(metaDim) && metaDim > 0 ? { embeddingDim: Math.round(metaDim) } : {}),
                    ...(mVec || aObj?.center ? { masterEmbedding: mVec ?? aObj?.center } : {}),
                    ...(aObj ? { angleEmbeddings: aObj } : {}),
                    ...(typeof br.biometric_engine === 'string' && br.biometric_engine
                      ? { biometricEngine: br.biometric_engine as 'human-faceres-1024d' | 'arcface-onnx' | 'hybrid-512d' }
                      : {}),
                    framesCaptured: metaFrames > 0 ? metaFrames : metaDim >= 128 ? 120 : undefined,
                    avatarUrl: typeof br.avatar_url === 'string' && br.avatar_url ? br.avatar_url : undefined,
                    updatedAt: typeof br.updated_at === 'string' ? br.updated_at : undefined,
                  });
                }
              }
            }

            if (rawRes && !rawRes.error && Array.isArray(rawRes.data)) {
              // Single source of truth: public.patients ONLY (never resurrect deleted patients from staff_users on read)
              const deletedLower = new Set(
                (state.deleted_patient_ids ?? []).map((x) => x.trim().toLowerCase()).filter(Boolean),
              );
              const deletedHnNorm = new Set(
                (state.deleted_patient_ids ?? []).map((x) => normalizeHnLookupKey(x)).filter(Boolean),
              );
              const prevById = new Map(state.patients.map((p) => [p.id, p]));
              const hydratedRows: PatientRecord[] = [];

              for (const row of rawRes.data) {
                const pid = String(row.id ?? '').trim();
                const hn = String(row.hn ?? '').trim();
                const hnKey = normalizeHnLookupKey(hn);
                const regLo = String(row.registration_status ?? '').trim().toLowerCase();
                if (
                  !pid ||
                  Boolean(row.deleted_at) ||
                  regLo === 'deleted' ||
                  regLo === 'archived' ||
                  regLo === 'rejected' ||
                  regLo === 'inactive' ||
                  deletedLower.has(pid.toLowerCase()) ||
                  (hn && deletedLower.has(hn.toLowerCase())) ||
                  (hnKey && deletedHnNorm.has(hnKey))
                ) {
                  continue;
                }
                const inspected = inspectPatientRecordHydration(row, {
                  biometricsRow: bioByPatientId.get(pid) ?? null,
                  prevPatient: prevById.get(pid) ?? null,
                  requireRealVectorsForVerified: false,
                  applyClinicalDefaults: true,
                });
                if (inspected.needsTopLevelRepair && inspected.topLevelRepairPatch) {
                  runWaitUntil(
                    schedulePatientTopLevelRepairInBackground(
                      supabase,
                      pid,
                      inspected.topLevelRepairPatch,
                    ),
                  );
                }
                hydratedRows.push(inspected.patient);
              }

              state.patients = hydratedRows;
            }
          }
        } catch (err) {
          syncErrorMessage = err instanceof Error ? err.message : String(err);
        }
      }

      let list = state.patients;
      if (actor.role === 'pt') {
        list = list.filter((p) => p.assignedPtId === actor.id || p.delegatedToPtId === actor.id);
      } else if (actor.role === 'patient') {
        list = list.filter((p) => p.id === actor.patientId);
      }
      return jsonResponse({
        patients: list,
        ...(syncErrorMessage ? { syncError: syncErrorMessage } : {}),
      });
    }

    const delegateMatch = pathname.match(/^\/api\/patients\/([^/]+)\/delegate$/);
    if (delegateMatch && method === 'POST') {
      const err = requireAuth(authUser, ['super_admin', 'pt']);
      if (err) return err;
      const patient = state.patients.find((p) => p.id === delegateMatch[1]);
      if (!patient) return jsonResponse({ error: 'PATIENT_NOT_FOUND' }, 404);
      const actor = authUser!;
      if (actor.role === 'pt' && patient.assignedPtId !== actor.id && patient.delegatedToPtId !== actor.id) {
        return jsonResponse({ error: 'FORBIDDEN', message: 'Only primary PT can delegate case' }, 403);
      }
      const body =
        (await readJsonBody<{ targetPtId?: string | null; note?: string; delegationDate?: string }>(request)) ?? {};
      patient.delegatedToPtId = body.targetPtId || null;
      patient.delegationNote = body.targetPtId ? (body.note || null) : null;
      patient.delegationDate = body.targetPtId
        ? (body.delegationDate || resolveClinicTodayDateContext().todayIso)
        : null;
      const serializedDelegationNote = patient.delegatedToPtId
        ? patient.delegationDate
          ? `[${patient.delegationDate}] ${patient.delegationNote ?? ''}`.trim()
          : patient.delegationNote
        : null;
      state.delegation_overrides = state.delegation_overrides ?? {};
      state.delegation_overrides[patient.id] = {
        delegatedToPtId: patient.delegatedToPtId,
        delegationDate: patient.delegationDate ?? null,
        delegationNote: patient.delegationNote ?? null,
      };
      await persistToSupabase(supabase, async (db) => {
        if (patient.delegatedToPtId) {
          const targetPt = state.users.find((u) => u.id === patient.delegatedToPtId);
          if (targetPt) {
            await db.from('staff_users').upsert({
              id: targetPt.id,
              username: targetPt.username,
              password_hash: targetPt.passwordHash,
              full_name: targetPt.fullName,
              phone: targetPt.phone,
              specialty: targetPt.specialty ?? null,
              license_no: targetPt.licenseNo ?? null,
              patient_id: null,
              role: targetPt.role,
              active: targetPt.active,
            });
          }
        }
        const existingRow = await db
          .from('patients')
          .select('history')
          .eq('id', patient.id)
          .maybeSingle();
        const existingHistory =
          existingRow.data?.history && typeof existingRow.data.history === 'object'
            ? { ...(existingRow.data.history as Record<string, unknown>) }
            : {};
        existingHistory.delegatedToPtId = patient.delegatedToPtId;
        existingHistory.delegationDate = patient.delegationDate ?? null;
        existingHistory.delegationNote = patient.delegationNote ?? null;

        const updateRes = await db
          .from('patients')
          .update({
            delegated_to_pt_id: toSafeUuidOrNull(patient.delegatedToPtId, state.users),
            delegation_note: serializedDelegationNote,
            history: existingHistory,
            updated_at: new Date().toISOString(),
          })
          .eq('id', patient.id);

        if (updateRes.error) {
          await db
            .from('patients')
            .update({
              delegation_note: serializedDelegationNote,
              history: existingHistory,
              updated_at: new Date().toISOString(),
            })
            .eq('id', patient.id);
        }
      });
      recordAudit({
        eventType: 'CASE_DELEGATED',
        actorRole: actor.role,
        actorId: actor.id,
        actorName: actor.fullName,
        ipAddress: clientIp,
        deviceId: clientDeviceId,
        targetId: patient.id,
        detail: body.targetPtId
          ? `Delegated case ${patient.fullName} to PT ${body.targetPtId} on ${patient.delegationDate}`
          : `Reclaimed case ${patient.fullName}`,
      });
      return jsonResponse({ patient });
    }

    const noteItemMatch = pathname.match(/^\/api\/patients\/([^/]+)\/notes\/([^/]+)$/);
    if (noteItemMatch && method === 'PUT') {
      const err = requireAuth(authUser, ['super_admin', 'pt']);
      if (err) return err;
      if (authUser!.role === 'pt') {
        return jsonResponse(
          {
            error: 'APPEND_ONLY_NOTES',
            message: 'นักกายภาพบำบัดไม่สามารถแก้ไขโน้ตประวัติเก่าที่เคยเขียนไปแล้วได้',
          },
          403,
        );
      }
      const note = state.medical_notes.find((n) => n.id === noteItemMatch[2]);
      if (!note) return jsonResponse({ error: 'NOTE_NOT_FOUND' }, 404);
      const body = await readJsonBody<{ content?: string }>(request);
      note.content = String(body?.content ?? note.content);
      await persistToSupabase(supabase, (db) =>
        db.from('medical_notes').update({ content: note.content }).eq('id', note.id),
      );
      return jsonResponse({ note });
    }

    if (noteItemMatch && method === 'DELETE') {
      const err = requireAuth(authUser, ['super_admin', 'pt']);
      if (err) return err;
      if (authUser!.role === 'pt') {
        return jsonResponse(
          {
            error: 'APPEND_ONLY_NOTES',
            message: 'นักกายภาพบำบัดไม่สามารถลบโน้ตประวัติเก่าที่เคยเขียนไปแล้วได้',
          },
          403,
        );
      }
      state.medical_notes = state.medical_notes.filter((n) => n.id !== noteItemMatch[2]);
      await persistToSupabase(supabase, (db) => db.from('medical_notes').delete().eq('id', noteItemMatch[2]));
      return jsonResponse({ deleted: true });
    }

    const notesMatch = pathname.match(/^\/api\/patients\/([^/]+)\/notes$/);
    if (notesMatch && method === 'GET') {
      const err = requireAuth(authUser);
      if (err) return err;
      const requestedPid = decodePathSegment(notesMatch[1]);
      const matchedPatient = state.patients.find((p) => p.id === requestedPid || p.hn === requestedPid);
      const targetId = matchedPatient?.id ?? requestedPid;
      if (authUser!.role === 'patient' && authUser!.patientId !== targetId) {
        return jsonResponse({ error: 'FORBIDDEN' }, 403);
      }
      const notes = state.medical_notes.filter((n) => n.patientId === targetId || n.patientId === requestedPid);
      return jsonResponse({ notes });
    }

    if (notesMatch && method === 'POST') {
      const err = requireAuth(authUser, ['super_admin', 'pt']);
      if (err) return err;
      const body = await readJsonBody<{ content?: string }>(request);
      const content = body?.content?.trim();
      if (!content) return jsonResponse({ error: 'EMPTY_NOTE' }, 400);
      const note: MedicalNoteRecord = {
        id: newRecordId(Boolean(supabase), 'note'),
        patientId: notesMatch[1],
        authorId: authUser!.id,
        authorName: authUser!.fullName,
        content,
        createdAt: new Date().toISOString(),
      };
      state.medical_notes.push(note);
      await persistToSupabase(supabase, (db) =>
        db.from('medical_notes').insert({
          id: note.id,
          patient_id: toSafeUuidOrNull(note.patientId) ?? note.patientId,
          author_id: toSafeUuidOrNull(note.authorId, state.users) ?? note.authorId,
          author_name: note.authorName,
          content: note.content,
        }),
      );
      recordAudit({
        eventType: 'MEDICAL_NOTE_APPENDED',
        actorRole: authUser!.role,
        actorId: authUser!.id,
        actorName: authUser!.fullName,
        ipAddress: clientIp,
        deviceId: clientDeviceId,
        targetId: note.patientId,
        detail: `Appended medical note to patient ${note.patientId}`,
      });
      return jsonResponse({ note }, 201);
    }

    // Individual Patient Clinical Assessments (0-6 Scale) & Unified Real Kiosk Progress History
    const deriveScore0To6FromRom = (measuredRom: number, targetRom: number): 0 | 1 | 2 | 3 | 4 | 5 | 6 => {
      const ratio = targetRom > 0 ? measuredRom / targetRom : 0;
      if (ratio >= 0.98) return 6;
      if (ratio >= 0.85) return 5;
      if (ratio >= 0.65) return 4;
      if (ratio >= 0.45) return 3;
      if (ratio >= 0.25) return 2;
      if (ratio > 0.05) return 1;
      return 0;
    };

    const normalizeAssessmentSide = (raw: unknown): ClinicalAssessmentTargetSide => {
      const s = String(raw ?? 'RIGHT').trim().toUpperCase();
      if (s === 'LEFT') return 'LEFT';
      if (s === 'BOTH') return 'BOTH';
      return 'RIGHT';
    };

    const assessmentItemMatch = pathname.match(/^\/api\/patients\/([^/]+)\/assessments\/([^/]+)$/);
    if (assessmentItemMatch && method === 'DELETE') {
      const err = requireAuth(authUser, ['super_admin', 'pt']);
      if (err) return err;
      const pid = decodePathSegment(assessmentItemMatch[1]);
      const assessmentId = decodePathSegment(assessmentItemMatch[2]);
      const patient = state.patients.find((p) => p.id === pid || p.hn === pid);
      if (!patient) return jsonResponse({ error: 'PATIENT_NOT_FOUND' }, 404);
      if (assessmentId.startsWith('kiosk-sess-') || assessmentId.startsWith('hist-sess-')) {
        return jsonResponse(
          {
            error: 'CANNOT_DELETE_KIOSK_SESSION_RECORD',
            message: 'ไม่สามารถลบประวัติการฝึกอัตโนมัติจากตู้ Kiosk ออกจากเวชระเบียนได้',
          },
          400,
        );
      }

      const existedInState = (state.clinical_assessments ?? []).some((a) => a.id === assessmentId);
      const existedOnPatient = (patient.clinicalAssessments ?? []).some((a) => a.id === assessmentId);
      if (!existedInState && !existedOnPatient) {
        return jsonResponse({ error: 'ASSESSMENT_NOT_FOUND' }, 404);
      }

      state.deleted_assessment_ids = Array.from(
        new Set([...(state.deleted_assessment_ids ?? []), assessmentId]),
      );
      state.clinical_assessments = (state.clinical_assessments ?? []).filter((a) => a.id !== assessmentId);
      patient.clinicalAssessments = (patient.clinicalAssessments ?? []).filter((a) => a.id !== assessmentId);

      await persistWithTimeoutBestEffort(
        supabase,
        async (db) => {
          if (isUuidString(assessmentId)) {
            await db.from('patient_clinical_assessments').delete().eq('id', assessmentId);
          }
          const safeDeleteAssessmentHistory = await preserveExistingHistoryBiometricsIfEmpty(
            db,
            patient,
            buildPatientHistoryPayload(patient),
          );
          await writePatientRowWithFramesFallback(
            db,
            'update',
            {
              face_biometric_status:
                safeDeleteAssessmentHistory.faceBiometricStatus === 'VERIFIED'
                  ? 'VERIFIED'
                  : resolveProtectedBiometricStatus(patient),
              face_frames_count: Math.max(
                patient.faceFramesCount ?? 0,
                Number(safeDeleteAssessmentHistory.faceFramesCount ?? 0),
              ),
              history: safeDeleteAssessmentHistory,
            },
            patient.id,
          );
          return { error: null };
        },
        1500,
        'delete_clinical_assessment',
        requestWaitUntil,
      );

      recordAudit({
        eventType: 'CLINICAL_ASSESSMENT_DELETED',
        actorRole: authUser!.role,
        actorId: authUser!.id,
        actorName: authUser!.fullName,
        ipAddress: clientIp,
        deviceId: clientDeviceId,
        targetId: patient.id,
        detail: `Deleted clinical assessment ${assessmentId} for ${patient.hn}`,
      });
      return jsonResponse({ deleted: true });
    }

    const assessmentsMatch = pathname.match(/^\/api\/patients\/([^/]+)\/assessments$/);
    if (assessmentsMatch && method === 'GET') {
      const err = requireAuth(authUser);
      if (err) return err;
      const pid = decodePathSegment(assessmentsMatch[1]);
      const patient = state.patients.find((p) => p.id === pid || p.hn === pid);
      const targetId = patient?.id ?? pid;
      if (authUser!.role === 'patient' && authUser!.patientId !== targetId) {
        return jsonResponse({ error: 'FORBIDDEN' }, 403);
      }
      const includeCrossFacility = reqUrl.searchParams.get('includeCrossFacility') !== 'false';
      const targetLinkCode = (
        patient?.universalHealthLinkCode ?? generateUniversalLinkCode(targetId)
      ).toUpperCase();
      const deletedSet = new Set(state.deleted_assessment_ids ?? []);

      const matchingPatientIds = new Set<string>([targetId]);
      if (includeCrossFacility && targetLinkCode) {
        for (const p of state.patients) {
          const pCode = (p.universalHealthLinkCode ?? generateUniversalLinkCode(p.id)).toUpperCase();
          if (pCode === targetLinkCode) {
            matchingPatientIds.add(p.id);
          }
        }
      }

      const byId = new Map<string, ClinicalAssessmentRecord>();
      const addIfMatched = (rec: ClinicalAssessmentRecord | null | undefined) => {
        if (!rec || !rec.id || deletedSet.has(rec.id)) return;
        if (rec.assessor_staff_id === 'pt-demo-01' || rec.assessor_staff_id === 'pt-demo-02') return;
        const recLink = (rec.universal_link_code ?? '').trim().toUpperCase();
        const matchesId = matchingPatientIds.has(rec.patient_id);
        const matchesLink = includeCrossFacility && Boolean(targetLinkCode) && recLink === targetLinkCode;
        if (!matchesId && !matchesLink) return;
        byId.set(rec.id, rec);
      };

      for (const a of state.clinical_assessments ?? []) {
        addIfMatched(a);
      }
      for (const p of state.patients) {
        if (matchingPatientIds.has(p.id)) {
          for (const embedded of p.clinicalAssessments ?? []) {
            addIfMatched(embedded);
          }
        }
      }

      const hasEquivalentRecord = (
        exCode: string,
        assessedIso: string,
        romDeg: number,
        sessionId?: string,
      ): boolean => {
        const targetTs = new Date(assessedIso).getTime();
        for (const existing of byId.values()) {
          if (
            sessionId &&
            (existing.source_session_id === sessionId ||
              existing.session_id === sessionId ||
              existing.id === sessionId)
          ) {
            return true;
          }
          if (existing.exercise_code.toUpperCase() !== exCode.toUpperCase()) continue;
          const existingTs = new Date(existing.assessed_at).getTime();
          if (
            Number.isFinite(targetTs) &&
            Number.isFinite(existingTs) &&
            Math.abs(targetTs - existingTs) <= 90_000 &&
            Math.abs(existing.measured_rom_deg - romDeg) <= 0.6
          ) {
            return true;
          }
        }
        return false;
      };

      // Unify real Kiosk physio rehab sessions with measured ROM > 0 into longitudinal tracking
      for (const s of state.rehab_sessions) {
        if (!matchingPatientIds.has(s.patientId)) continue;
        if (s.activityType !== 'physio_exercise' || s.exerciseId === 'CLINIC_CHECKIN') continue;
        if (!(typeof s.maxRomDeg === 'number' && Number.isFinite(s.maxRomDeg) && s.maxRomDeg > 0)) continue;

        const parsed = parseExerciseCodeAndSide(s.exerciseId, s.bodySide);
        const catalogEx =
          state.exercises.find((e) => e.code === parsed.baseCode || e.id === s.exerciseId) ??
          CLINICAL_EXERCISES.find((e) => e.code === parsed.baseCode || e.id === s.exerciseId);
        const exCode = (catalogEx?.code || parsed.baseCode || s.exerciseId).toUpperCase();
        const romRounded = Number(s.maxRomDeg.toFixed(1));
        if (hasEquivalentRecord(exCode, s.createdAt, romRounded, s.id)) continue;

        const targetRom = Number((catalogEx?.detection.targetMinDeg ?? 120).toFixed(1));
        const rawScore =
          typeof s.motorScoreAtSession === 'number' && Number.isFinite(s.motorScoreAtSession)
            ? clampScore(s.motorScoreAtSession, 0, 6, 3)
            : deriveScore0To6FromRom(romRounded, targetRom);
        const sideNorm: ClinicalAssessmentTargetSide =
          parsed.side === 'LEFT' ? 'LEFT' : parsed.side === 'BOTH' ? 'BOTH' : 'RIGHT';
        const ownerPat = state.patients.find((p) => p.id === s.patientId) ?? patient;

        const syntheticId = `kiosk-sess-${s.id}`;
        byId.set(syntheticId, {
          id: syntheticId,
          patient_id: s.patientId,
          patient_hn: ownerPat?.hn ?? '',
          universal_link_code:
            ownerPat?.universalHealthLinkCode ?? generateUniversalLinkCode(s.patientId),
          visit_number: 1,
          assessed_at: s.createdAt,
          facility_name: s.facilityName || 'ตู้ Kiosk กายภาพอัจฉริยะ Dr.Tech.Care',
          assessor_staff_id: 'SYSTEM_KIOSK_AUTO_SYNC',
          assessor_staff_name: s.recordedByPtName || 'ระบบวัดผลอัตโนมัติ (Kiosk AI)',
          exercise_code: exCode,
          exercise_name_th: catalogEx?.name.th || s.exerciseName || exCode,
          target_side: sideNorm,
          initial_score_0_to_6: rawScore as 0 | 1 | 2 | 3 | 4 | 5 | 6,
          measured_rom_deg: romRounded,
          target_rom_deg: targetRom,
          pain_vas_0_to_10: null,
          chief_complaint: `ฝึกท่า ${catalogEx?.name.th || s.exerciseName || exCode} ผ่านตู้ Kiosk (${s.completedReps} ครั้ง / ความแม่นยำ ${Math.round(s.accuracyPercent ?? 100)}%)`,
          clinical_handover_note:
            s.aiFeedback ||
            `วัดมุมข้อต่อสูงสุดจริงได้ ${romRounded.toFixed(1)}° เทียบเป้าหมาย ${targetRom.toFixed(1)}°`,
          next_session_goal: `ติดตามพัฒนาการท่า ${catalogEx?.name.th || s.exerciseName || exCode} ต่อเนื่อง`,
          source_channel: 'KIOSK_SESSION_AUTO_SYNC',
          measurement_method: 'KIOSK_SESSION_AUTO_SYNC',
          completed_reps: s.completedReps ?? null,
          accuracy_percent: typeof s.accuracyPercent === 'number' ? Math.round(s.accuracyPercent) : null,
          session_id: s.id,
          created_at: s.createdAt,
        });
      }

      // Also unify any explicit imported EHR / patient rehabSessionHistory rows with ROM > 0
      const historyCandidates: RehabSessionHistoryEntry[] = [
        ...(state.rehab_session_history ?? []).filter((h) => matchingPatientIds.has(h.patientId)),
        ...state.patients
          .filter((p) => matchingPatientIds.has(p.id))
          .flatMap((p) => p.rehabSessionHistory ?? []),
      ];
      for (const h of historyCandidates) {
        if (!(typeof h.achievedMaxRomDeg === 'number' && Number.isFinite(h.achievedMaxRomDeg) && h.achievedMaxRomDeg > 0)) {
          continue;
        }
        const parsed = parseExerciseCodeAndSide(h.exerciseCode, h.bodySide);
        const catalogEx =
          state.exercises.find((e) => e.code === parsed.baseCode || e.id === h.exerciseCode) ??
          CLINICAL_EXERCISES.find((e) => e.code === parsed.baseCode || e.id === h.exerciseCode);
        const exCode = (catalogEx?.code || parsed.baseCode || h.exerciseCode).toUpperCase();
        const romRounded = Number(h.achievedMaxRomDeg.toFixed(1));
        if (hasEquivalentRecord(exCode, h.sessionDate, romRounded, h.id)) continue;

        const targetRom = Number((catalogEx?.detection.targetMinDeg ?? 120).toFixed(1));
        const rawScore =
          typeof h.motorScoreAtSession === 'number' && Number.isFinite(h.motorScoreAtSession)
            ? clampScore(h.motorScoreAtSession, 0, 6, 3)
            : deriveScore0To6FromRom(romRounded, targetRom);
        const sideNorm: ClinicalAssessmentTargetSide =
          parsed.side === 'LEFT' ? 'LEFT' : parsed.side === 'BOTH' ? 'BOTH' : 'RIGHT';
        const ownerPat = state.patients.find((p) => p.id === h.patientId) ?? patient;
        const syntheticId = `hist-sess-${h.id}`;
        byId.set(syntheticId, {
          id: syntheticId,
          patient_id: h.patientId,
          patient_hn: h.hn || ownerPat?.hn || '',
          universal_link_code:
            ownerPat?.universalHealthLinkCode ?? generateUniversalLinkCode(h.patientId),
          visit_number: 1,
          assessed_at: h.sessionDate,
          facility_name: h.facilityName || 'Dr.Tech.Care Clinic',
          assessor_staff_id: h.recordedByPtId || 'SYSTEM_KIOSK_AUTO_SYNC',
          assessor_staff_name: h.recordedByPtName || 'ระบบบันทึกประวัติการฝึก (EHR/Kiosk)',
          exercise_code: exCode,
          exercise_name_th: catalogEx?.name.th || h.exerciseName || exCode,
          target_side: sideNorm,
          initial_score_0_to_6: rawScore as 0 | 1 | 2 | 3 | 4 | 5 | 6,
          measured_rom_deg: romRounded,
          target_rom_deg: targetRom,
          pain_vas_0_to_10: null,
          chief_complaint: `ประวัติการฝึกท่า ${catalogEx?.name.th || h.exerciseName || exCode} (${h.validReps} ครั้ง)`,
          clinical_handover_note:
            h.clinicalNotes || `องศาข้อต่อสูงสุดที่วัดได้ ${romRounded.toFixed(1)}°`,
          next_session_goal: '',
          source_channel: 'KIOSK_SESSION_AUTO_SYNC',
          measurement_method: 'KIOSK_SESSION_AUTO_SYNC',
          completed_reps: h.validReps ?? null,
          accuracy_percent: null,
          session_id: h.id,
          created_at: h.sessionDate,
        });
      }

      const sorted = Array.from(byId.values())
        .sort((a, b) => {
          const ta = new Date(a.assessed_at).getTime();
          const tb = new Date(b.assessed_at).getTime();
          const va = Number.isFinite(ta) ? ta : 0;
          const vb = Number.isFinite(tb) ? tb : 0;
          if (va !== vb) return va - vb;
          return a.visit_number - b.visit_number;
        })
        .map((rec, idx) => ({
          ...rec,
          visit_number: idx + 1,
        }));

      return jsonResponse({ assessments: sorted });
    }

    if (assessmentsMatch && method === 'POST') {
      const err = requireAuth(authUser, ['super_admin', 'pt']);
      if (err) return err;
      const pid = decodePathSegment(assessmentsMatch[1]);
      const patient = state.patients.find((p) => p.id === pid || p.hn === pid);
      if (!patient) return jsonResponse({ error: 'PATIENT_NOT_FOUND' }, 404);

      const body = await readJsonBody<CreateClinicalAssessmentPayload>(request);
      if (!body) return jsonResponse({ error: 'VALIDATION_ERROR' }, 400);

      const rawScore = Number(body.initial_score_0_to_6);
      if (!Number.isInteger(rawScore) || rawScore < 0 || rawScore > 6) {
        return jsonResponse(
          {
            error: 'INVALID_MAHIDOL_SCORE',
            message: 'คะแนนประเมินตามเกณฑ์มหิดลต้องเป็นจำนวนเต็ม 0 ถึง 6 เท่านั้น',
          },
          400,
        );
      }
      const rawRom = Number(body.measured_rom_deg);
      if (!Number.isFinite(rawRom) || rawRom < 0 || rawRom > 220) {
        return jsonResponse(
          {
            error: 'INVALID_ROM_VALUE',
            message: 'องศาข้อต่อ (ROM) ต้องอยู่ระหว่าง 0 ถึง 220 องศา',
          },
          400,
        );
      }

      const parsedEx = parseExerciseCodeAndSide(body.exercise_code || 'ELDERLY_SHOULDER_FLEXION', body.target_side);
      const catalogEx =
        state.exercises.find((e) => e.code === parsedEx.baseCode || e.id === body.exercise_code) ??
        CLINICAL_EXERCISES.find((e) => e.code === parsedEx.baseCode || e.id === body.exercise_code);
      const exCode = (catalogEx?.code || parsedEx.baseCode || 'ELDERLY_SHOULDER_FLEXION').toUpperCase();
      const targetRomRaw = Number(body.target_rom_deg);
      const safeTargetRom =
        Number.isFinite(targetRomRaw) && targetRomRaw >= 10 && targetRomRaw <= 220
          ? Number(targetRomRaw.toFixed(1))
          : Number((catalogEx?.detection.targetMinDeg ?? 120).toFixed(1));
      const safePain =
        body.pain_vas_0_to_10 === null || body.pain_vas_0_to_10 === undefined
          ? null
          : Number.isFinite(Number(body.pain_vas_0_to_10))
            ? Math.max(0, Math.min(10, Math.round(Number(body.pain_vas_0_to_10))))
            : null;

      let assessedAtIso = new Date().toISOString();
      if (typeof body.assessed_at === 'string' && body.assessed_at.trim()) {
        const parsedDate = new Date(body.assessed_at.trim());
        if (!Number.isNaN(parsedDate.getTime())) {
          assessedAtIso = parsedDate.toISOString();
        }
      }

      const existingPersisted = [
        ...(state.clinical_assessments ?? []).filter((a) => a.patient_id === patient.id),
        ...(patient.clinicalAssessments ?? []),
      ];
      const cleanSourceSessionId =
        String(body.source_session_id ?? body.session_id ?? '').trim() || null;
      if (cleanSourceSessionId) {
        const duplicateExisting = existingPersisted.find(
          (a) =>
            !a.id.startsWith('kiosk-sess-') &&
            !a.id.startsWith('hist-sess-') &&
            (a.source_session_id === cleanSourceSessionId || a.session_id === cleanSourceSessionId),
        );
        if (duplicateExisting) {
          return jsonResponse({ assessment: duplicateExisting, deduplicated: true }, 200);
        }
      }
      const nextVisitNumber =
        existingPersisted.reduce((maxV, rec) => Math.max(maxV, rec.visit_number || 0), 0) + 1;

      const sourceChannel: ClinicalAssessmentSourceChannel =
        body.source_channel === 'COURSE_AUTO_CALCULATED'
          ? 'COURSE_AUTO_CALCULATED'
          : body.source_channel === 'KIOSK_SESSION_AUTO_SYNC'
            ? 'KIOSK_SESSION_AUTO_SYNC'
            : 'STAFF_MANUAL_ASSESSMENT';
      const measurementMethod: ClinicalAssessmentMeasurementMethod =
        body.measurement_method === 'COURSE_AUTO_CALCULATED' || sourceChannel === 'COURSE_AUTO_CALCULATED'
          ? 'COURSE_AUTO_CALCULATED'
          : body.measurement_method === 'CAMERA_AI_LIVE'
            ? 'CAMERA_AI_LIVE'
            : body.measurement_method === 'KIOSK_SESSION_AUTO_SYNC' || sourceChannel === 'KIOSK_SESSION_AUTO_SYNC'
              ? 'KIOSK_SESSION_AUTO_SYNC'
              : 'MANUAL_INPUT';

      const linkCode =
        (body.universal_link_code ?? '').trim().toUpperCase() ||
        patient.universalHealthLinkCode ||
        generateUniversalLinkCode(patient.id);

      const assessment: ClinicalAssessmentRecord = {
        id: newRecordId(Boolean(supabase), 'assess'),
        patient_id: patient.id,
        patient_hn: patient.hn,
        universal_link_code: linkCode,
        visit_number: nextVisitNumber,
        assessed_at: assessedAtIso,
        facility_name:
          (body.facility_name ?? '').trim() || 'ศูนย์กายภาพบำบัด Dr.Tech.Care สาขาหลัก',
        assessor_staff_id: (body.assessor_staff_id ?? '').trim() || authUser!.id,
        assessor_staff_name:
          (body.assessor_staff_name ?? '').trim() ||
          `${authUser!.fullName} (${authUser!.role === 'super_admin' ? 'ผู้อำนวยการ/Admin' : 'นักกายภาพบำบัด'})`,
        exercise_code: exCode,
        exercise_name_th: (body.exercise_name_th ?? '').trim() || catalogEx?.name.th || exCode,
        target_side: normalizeAssessmentSide(body.target_side),
        initial_score_0_to_6: rawScore as 0 | 1 | 2 | 3 | 4 | 5 | 6,
        measured_rom_deg: Number(rawRom.toFixed(1)),
        target_rom_deg: safeTargetRom,
        pain_vas_0_to_10: safePain,
        chief_complaint: (body.chief_complaint ?? '').trim(),
        clinical_handover_note: (body.clinical_handover_note ?? '').trim(),
        next_session_goal: (body.next_session_goal ?? '').trim(),
        source_channel: sourceChannel,
        measurement_method: measurementMethod,
        completed_reps:
          typeof body.completed_reps === 'number' && Number.isFinite(body.completed_reps)
            ? Math.max(0, Math.round(body.completed_reps))
            : null,
        accuracy_percent:
          typeof body.accuracy_percent === 'number' && Number.isFinite(body.accuracy_percent)
            ? Math.max(0, Math.min(100, Math.round(body.accuracy_percent)))
            : null,
        session_id: cleanSourceSessionId,
        source_session_id: cleanSourceSessionId,
        created_at: new Date().toISOString(),
      };

      state.clinical_assessments = [...(state.clinical_assessments ?? []), assessment];
      patient.clinicalAssessments = [
        ...(patient.clinicalAssessments ?? []).filter((a) => a.id !== assessment.id),
        assessment,
      ].slice(-120);

      // Update patient's latest motorAssessmentScore if this visit is the newest chronologically
      const latestTs = patient.clinicalAssessments.reduce(
        (maxTs, a) => Math.max(maxTs, new Date(a.assessed_at).getTime() || 0),
        0,
      );
      if ((new Date(assessment.assessed_at).getTime() || 0) >= latestTs) {
        patient.motorAssessmentScore = assessment.initial_score_0_to_6;
      }

      await persistWithTimeoutBestEffort(
        supabase,
        async (db) => {
          const tablePayload: Record<string, unknown> = {
            id: assessment.id,
            patient_id: assessment.patient_id,
            patient_hn: assessment.patient_hn,
            universal_link_code: assessment.universal_link_code,
            visit_number: assessment.visit_number,
            assessed_at: assessment.assessed_at,
            facility_name: assessment.facility_name,
            assessor_staff_id: assessment.assessor_staff_id,
            assessor_staff_name: assessment.assessor_staff_name,
            exercise_code: assessment.exercise_code,
            exercise_name_th: assessment.exercise_name_th,
            target_side: assessment.target_side,
            initial_score_0_to_6: assessment.initial_score_0_to_6,
            measured_rom_deg: assessment.measured_rom_deg,
            target_rom_deg: assessment.target_rom_deg,
            pain_vas_0_to_10: assessment.pain_vas_0_to_10,
            chief_complaint: assessment.chief_complaint,
            clinical_handover_note: assessment.clinical_handover_note,
            next_session_goal: assessment.next_session_goal,
            source_channel: assessment.source_channel,
            created_at: assessment.created_at,
          };
          if (assessment.source_session_id) {
            tablePayload.source_session_id = assessment.source_session_id;
          }
          // Best-effort dedicated table insert with graceful fallback if migration 012 is not yet applied
          const insRes = await db.from('patient_clinical_assessments').insert(tablePayload);
          if (insRes.error && (assessment.source_channel === 'COURSE_AUTO_CALCULATED' || tablePayload.source_session_id)) {
            const legacyPayload = { ...tablePayload };
            delete legacyPayload.source_session_id;
            legacyPayload.source_channel =
              assessment.source_channel === 'COURSE_AUTO_CALCULATED'
                ? 'KIOSK_SESSION_AUTO_SYNC'
                : assessment.source_channel;
            await db.from('patient_clinical_assessments').insert(legacyPayload);
          }
          // Guaranteed persistence inside patients.history JSONB + motor_assessment_score
          const safeAssessmentHistory = await preserveExistingHistoryBiometricsIfEmpty(
            db,
            patient,
            buildPatientHistoryPayload(patient),
          );
          await writePatientRowWithFramesFallback(
            db,
            'update',
            {
              motor_assessment_score: patient.motorAssessmentScore,
              face_biometric_status:
                safeAssessmentHistory.faceBiometricStatus === 'VERIFIED'
                  ? 'VERIFIED'
                  : resolveProtectedBiometricStatus(patient),
              face_frames_count: Math.max(
                patient.faceFramesCount ?? 0,
                Number(safeAssessmentHistory.faceFramesCount ?? 0),
              ),
              history: safeAssessmentHistory,
            },
            patient.id,
          );
          return { error: null };
        },
        1500,
        'create_clinical_assessment',
        requestWaitUntil,
      );

      recordAudit({
        eventType: 'CLINICAL_ASSESSMENT_RECORDED',
        actorRole: authUser!.role,
        actorId: authUser!.id,
        actorName: authUser!.fullName,
        ipAddress: clientIp,
        deviceId: clientDeviceId,
        targetId: patient.id,
        detail: `Recorded assessment #${assessment.visit_number} (${assessment.exercise_code} ROM ${assessment.measured_rom_deg} deg, Mahidol ${assessment.initial_score_0_to_6}/6) for ${patient.hn}`,
      });

      return jsonResponse({ assessment }, 201);
    }

    const enrollExistingMatch = pathname.match(/^\/api\/patients\/([^/]+)\/enroll-face$/);
    if (enrollExistingMatch && method === 'POST') {
      const err = requireAuth(authUser, ['super_admin', 'pt']);
      if (err) return err;
      const patient = state.patients.find((p) => p.id === enrollExistingMatch[1]);
      if (!patient) return jsonResponse({ error: 'PATIENT_NOT_FOUND' }, 404);
      const body = await readJsonBody<{
        frontalCentroid?: unknown;
        overallCentroid?: unknown;
        rawFrames?: { pose?: string; vector?: unknown; qualityScore?: number }[];
        faceImageUrl?: string;
        faceImageUrls?: unknown;
        angleImageUrls?: unknown;
        masterEmbedding?: unknown;
        angleEmbeddings?: unknown;
        exemplarEmbeddings?: unknown;
        biometricEngine?: 'human-faceres-1024d' | 'arcface-onnx' | 'hybrid-512d';
        geometricRatios?: GeometricAnthropometricRatios;
        framesCaptured?: number;
        qualityScore?: number;
      }>(request);
      const valid120 =
        Boolean(body) &&
        isValidBiometricVector(body?.masterEmbedding) &&
        normalizeAngleEmbeddingsInput(body?.angleEmbeddings) !== null;
      const valid10 =
        Boolean(body) &&
        isValidBiometricVector(body?.frontalCentroid) &&
        isValidBiometricVector(body?.overallCentroid, (body?.frontalCentroid as number[])?.length) &&
        Array.isArray(body?.rawFrames) &&
        body!.rawFrames.length >= 10;

      if (!body || (!valid10 && !valid120)) {
        return jsonResponse({ error: 'VALIDATION_ERROR' }, 400);
      }

      const rawFrames = (Array.isArray(body.rawFrames) ? body.rawFrames : []) as {
        pose: 'front' | 'left' | 'right' | 'nod';
        vector: number[];
        qualityScore: number;
      }[];

      const resolvedAngles =
        normalizeAngleEmbeddingsInput(body.angleEmbeddings) ??
        buildAngleEmbeddingsFromPayload(
          body.angleEmbeddings,
          isValidBiometricVector(body.frontalCentroid)
            ? l2Normalize(body.frontalCentroid)
            : l2Normalize(body.masterEmbedding as number[]),
          isValidBiometricVector(body.overallCentroid)
            ? l2Normalize(body.overallCentroid)
            : l2Normalize(body.masterEmbedding as number[]),
          rawFrames,
        );
      const masterVec = isValidBiometricVector(body.masterEmbedding)
        ? l2Normalize(body.masterEmbedding)
        : isValidBiometricVector(body.overallCentroid)
          ? l2Normalize(body.overallCentroid)
          : resolvedAngles.center;
      const frontalVec = isValidBiometricVector(body.frontalCentroid)
        ? l2Normalize(body.frontalCentroid)
        : resolvedAngles.center;
      const exemplarList = parseExemplarArrayInput(body.exemplarEmbeddings, masterVec.length);
      const resolvedBiometricEngine: PatientRecord['biometricEngine'] =
        body.biometricEngine ?? (masterVec.length >= 768 ? 'human-faceres-1024d' : undefined);
      const framesCaptured =
        typeof body.framesCaptured === 'number' && body.framesCaptured > 0
          ? body.framesCaptured
          : Math.max(rawFrames.length, 120);
      const qualityScore = typeof body.qualityScore === 'number' ? body.qualityScore : 0.96;

      const duplicateOther = await findDuplicateEnrolledFace({
        masterEmbedding: masterVec,
        centerEmbedding: resolvedAngles.center,
        geometricRatios: body.geometricRatios ?? null,
        excludePatientId: patient.id,
        waitUntil: runWaitUntil,
      });
      if (duplicateOther) {
        recordAudit({
          eventType: 'DUPLICATE_FACE_ENROLLMENT_BLOCKED',
          actorRole: authUser!.role,
          actorId: authUser!.id,
          actorName: authUser!.fullName,
          ipAddress: clientIp,
          deviceId: clientDeviceId,
          targetId: duplicateOther.id,
          detail: `Blocked cross-patient face overwrite on ${patient.fullName} (${patient.hn}); matches ${duplicateOther.fullName} (${duplicateOther.hn}) at ${duplicateOther.similarityPercent}%`,
        });
        return jsonResponse(
          {
            error: 'DUPLICATE_FACE_ENROLLMENT',
            similarityPercent: duplicateOther.similarityPercent,
            existingPatient: {
              id: duplicateOther.id,
              hn: duplicateOther.hn,
              fullName: duplicateOther.fullName,
            },
            message: `ตรวจพบใบหน้าซ้ำกับบัญชีอื่นที่มีอยู่แล้วในระบบ: ${duplicateOther.fullName} (${duplicateOther.hn}) (ความคล้าย ${duplicateOther.similarityPercent.toFixed(1)}%) กรุณาตรวจสอบว่าสแกนใบหน้าผู้ป่วยตรงกับบัญชีที่เลือก`,
          },
          409,
        );
      }

      patient.faceBiometricStatus = 'VERIFIED';
      patient.biometricStatusDetail =
        masterVec.length >= ACTIVE_BIOMETRIC_DIM &&
        (!resolvedBiometricEngine || resolvedBiometricEngine === 'human-faceres-1024d')
          ? 'VERIFIED'
          : 'REENROLL_REQUIRED';
      patient.biometricEmbeddingDim = masterVec.length;
      patient.faceFramesCount = framesCaptured;
      patient.masterEmbedding = masterVec;
      patient.angleEmbeddings = resolvedAngles;
      patient.exemplarEmbeddings = exemplarList.length > 0 ? exemplarList : undefined;
      patient.biometricEngine = resolvedBiometricEngine;
      if (body.geometricRatios) {
        patient.geometricRatios = body.geometricRatios;
      }
      if (body.faceImageUrl || body.angleImageUrls || body.faceImageUrls) {
        const faceBundle = await uploadMultiAngleFaceBundle(supabase, patient.id, {
          faceImageUrl: body.faceImageUrl,
          angleImageUrls: body.angleImageUrls,
          faceImageUrls: body.faceImageUrls,
        });
        if (faceBundle.primaryFaceImageUrl) {
          patient.faceImageUrl = faceBundle.primaryFaceImageUrl;
        }
        if (faceBundle.angleImageUrls) {
          patient.angleImageUrls = faceBundle.angleImageUrls;
        }
        if (faceBundle.faceImageUrls) {
          patient.faceImageUrls = faceBundle.faceImageUrls;
        }
      }
      patient.biometricHistory = {
        frontal_centroid: frontalVec,
        overall_centroid: masterVec,
        raw_frames: rawFrames,
      };

      const templateRows =
        rawFrames.length > 0
          ? rawFrames
          : [
              { pose: 'front' as const, vector: resolvedAngles.center, qualityScore },
              { pose: 'left' as const, vector: resolvedAngles.left, qualityScore },
              { pose: 'right' as const, vector: resolvedAngles.right, qualityScore },
              { pose: 'nod' as const, vector: resolvedAngles.down, qualityScore },
            ];

      state.face_templates = state.face_templates.filter((t) => t.patientId !== patient.id);
      if (masterVec.length === FACE_EMBEDDING_DIM) {
        state.face_templates.push(
          {
            patientId: patient.id,
            patientName: patient.fullName,
            pose: 'frontal_centroid',
            vector: frontalVec,
          },
          {
            patientId: patient.id,
            patientName: patient.fullName,
            pose: 'overall_centroid',
            vector: masterVec,
          },
          ...templateRows.map((f) => ({
            patientId: patient.id,
            patientName: patient.fullName,
            pose: f.pose as BiometricPose,
            vector: f.vector,
          })),
        );
      }

      const enrollUpdatedAtIso = new Date().toISOString();
      patient.biometricUpdatedAt = enrollUpdatedAtIso;
      const compactExemplars = normalizeCompactExemplars(exemplarList, masterVec.length, 9);
      if (compactExemplars.length > 0) {
        patient.exemplarEmbeddings = compactExemplars;
      }
      const enrollDualCols = buildPatientDualWriteColumns(patient, {
        updatedAtIso: enrollUpdatedAtIso,
        includeProfileFields: true,
      });
      const safeActorUuid = toSafeUuidOrNull(authUser!.id, state.users);
      const compactAngleRows: {
        patientId: string;
        patientName: string;
        pose: BiometricPose;
        vector: number[];
        qualityScore: number;
      }[] = [
        { patientId: patient.id, patientName: patient.fullName, pose: 'front', vector: resolvedAngles.center, qualityScore },
        { patientId: patient.id, patientName: patient.fullName, pose: 'left', vector: resolvedAngles.left, qualityScore },
        { patientId: patient.id, patientName: patient.fullName, pose: 'right', vector: resolvedAngles.right, qualityScore },
        { patientId: patient.id, patientName: patient.fullName, pose: 'nod', vector: resolvedAngles.down, qualityScore },
      ];

      const mirroredFaceUser = await upsertPatientMirrorInStateUsers(patient);
      const persistRes = await persistWithTimeoutBestEffort(
        supabase,
        async (db) => {
          const [bioWrite, patWrite] = await Promise.all([
            upsertPatientBiometricsCompat(db, {
              patient_id: patient.id,
              hn: patient.hn,
              master_embedding: masterVec,
              angle_embeddings: resolvedAngles,
              exemplar_embeddings: compactExemplars,
              ...(patient.geometricRatios ? { geometric_ratios: patient.geometricRatios } : {}),
              biometric_engine: resolvedBiometricEngine ?? null,
              model_version: resolvedBiometricEngine ?? null,
              embedding_dim: masterVec.length,
              frame_count: framesCaptured,
              frames_captured: framesCaptured,
              quality_score: qualityScore,
              avatar_url: patient.faceImageUrl ?? null,
              updated_at: enrollUpdatedAtIso,
            }),
            writePatientRowWithFramesFallback(
              db,
              'update',
              {
                face_image_url: patient.faceImageUrl ?? null,
                ...enrollDualCols,
                history: buildPatientHistoryPayload(patient),
                updated_at: enrollUpdatedAtIso,
              },
              patient.id,
              false,
            ),
            persistPatientStaffUserCompat(db, mirroredFaceUser),
            insertFaceEnrollmentWithCompatShotCount(db, {
              patient_id: patient.id,
              shot_count: framesCaptured,
              liveness_verified: true,
              enrolled_by: safeActorUuid,
            }),
            masterVec.length === FACE_EMBEDDING_DIM
              ? Promise.resolve()
                  .then(() => db.from('face_templates').delete().eq('patient_id', patient.id))
                  .then(() =>
                    db.from('face_templates').insert([
                      { patient_id: patient.id, pose: 'frontal_centroid', embedding: frontalVec, quality_score: qualityScore },
                      { patient_id: patient.id, pose: 'overall_centroid', embedding: masterVec, quality_score: qualityScore },
                      ...compactAngleRows.map((f) => ({
                        patient_id: patient.id,
                        pose: f.pose,
                        embedding: f.vector,
                        quality_score: f.qualityScore,
                      })),
                    ]),
                  )
                  .catch(() => {})
              : Promise.resolve(),
          ]);
          if (!bioWrite.ok && !patWrite.ok) {
            return {
              error: { message: bioWrite.errorMessage || patWrite.errorMessage || 'enroll_face_failed' },
              persisted: false,
            };
          }
          return { error: null, persisted: true };
        },
        9500,
        'enroll_existing_face',
        requestWaitUntil,
      );

      recordAudit({
        eventType: 'PATIENT_FACE_ENROLLED',
        actorRole: authUser!.role,
        actorId: authUser!.id,
        actorName: authUser!.fullName,
        ipAddress: clientIp,
        deviceId: clientDeviceId,
        targetId: patient.id,
        detail: `Captured ${framesCaptured}-frame 3D Face ID for ${patient.fullName} (${patient.hn})`,
      });
      invalidateBiometricCaches();
      return jsonResponse({ ok: true, patient, persisted: persistRes.persisted });
    }

    const checkinMatch = pathname.match(/^\/api\/patients\/([^/]+)\/checkin$/);
    if (checkinMatch && method === 'POST') {
      const err = requireAuth(authUser, ['super_admin', 'pt']);
      if (err) return err;
      const patient = state.patients.find((p) => p.id === checkinMatch[1]);
      if (!patient) return jsonResponse({ error: 'PATIENT_NOT_FOUND' }, 404);
      const body = await readJsonBody<{ note?: string; scheduledDate?: string }>(request);
      const clientDate =
        typeof body?.scheduledDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.scheduledDate.trim())
          ? body.scheduledDate.trim()
          : '';
      const todayIso = clientDate || resolveClinicTodayDateContext().todayIso;
      patient.nextAppointmentDate = todayIso;

      const existingSchedules = [...(patient.rehabSchedules ?? [])];
      const todayScheduleIdx = existingSchedules.findIndex((s) => s.scheduledDate === todayIso);
      if (todayScheduleIdx >= 0) {
        existingSchedules[todayScheduleIdx] = { ...existingSchedules[todayScheduleIdx], status: 'ACTIVE' };
      } else {
        existingSchedules.push({
          id: `sched-${Date.now()}`,
          patientId: patient.id,
          ptId: patient.delegatedToPtId || patient.assignedPtId,
          scheduledDate: todayIso,
          sets: 2,
          reps: 8,
          status: 'ACTIVE',
          notes: body?.note || 'Quick Check-in at clinic reception',
        });
      }
      patient.rehabSchedules = existingSchedules;

      const session: RehabSessionRecord = {
        id: newRecordId(Boolean(supabase), 'sess-checkin'),
        patientId: patient.id,
        activityType: 'physio_exercise',
        exerciseId: 'CLINIC_CHECKIN',
        exerciseName: body?.note?.trim() || 'เช็คอินเข้าฝึกกายภาพบำบัด',
        completedSets: 0,
        completedReps: 0,
        accuracyPercent: 100,
        maxRomDeg: 0,
        painStopTriggered: false,
        aiFeedback: `Checked in by ${authUser!.fullName}`,
        kinematicsReplay: [],
        createdAt: new Date().toISOString(),
      };
      state.rehab_sessions.unshift(session);

      await persistToSupabase(supabase, async (db) => {
        const safeCheckinHistory = await preserveExistingHistoryBiometricsIfEmpty(
          db,
          patient,
          buildPatientHistoryPayload(patient),
        );
        await writePatientRowWithFramesFallback(
          db,
          'update',
          {
            next_appointment_date: todayIso,
            face_biometric_status:
              safeCheckinHistory.faceBiometricStatus === 'VERIFIED'
                ? 'VERIFIED'
                : resolveProtectedBiometricStatus(patient),
            face_frames_count: Math.max(
              patient.faceFramesCount ?? 0,
              Number(safeCheckinHistory.faceFramesCount ?? 0),
            ),
            history: safeCheckinHistory,
            updated_at: new Date().toISOString(),
          },
          patient.id,
        );
        const safeCheckinPatientUuid = toSafeUuidOrNull(session.patientId);
        if (safeCheckinPatientUuid) {
          await db.from('rehab_sessions').insert({
            id: session.id,
            patient_id: safeCheckinPatientUuid,
            exercise_id: session.exerciseId,
            completed_sets: 0,
            completed_reps: 0,
            accuracy_percent: 100,
            max_rom_deg: 0,
            pain_stop_triggered: false,
            kinematics_replay: [],
          });
        }
      });

      recordAudit({
        eventType: 'PATIENT_QUICK_CHECKIN',
        actorRole: authUser!.role,
        actorId: authUser!.id,
        actorName: authUser!.fullName,
        ipAddress: clientIp,
        deviceId: clientDeviceId,
        targetId: patient.id,
        detail: `Quick check-in for ${patient.fullName} (${patient.hn})`,
      });
      return jsonResponse({ patient, session });
    }

    const patientMatch = pathname.match(/^\/api\/patients\/([^/]+)$/);
    if (patientMatch && method === 'PUT') {
      const err = requireAuth(authUser);
      if (err) return err;
      let patient = state.patients.find((p) => p.id === patientMatch[1]);
      if (!patient && supabase) {
        patient = (await loadSinglePatientFromSupabaseById(patientMatch[1], 3000)) ?? undefined;
      }
      if (!patient) return jsonResponse({ error: 'PATIENT_NOT_FOUND' }, 404);
      const actor = authUser!;
      if (actor.role === 'pt' && patient.assignedPtId !== actor.id && patient.delegatedToPtId !== actor.id) {
        return jsonResponse(
          { error: 'FORBIDDEN', message: 'PT can only edit own assigned patients' },
          403,
        );
      }
      if (actor.role === 'patient' && patient.id !== actor.patientId) {
        return jsonResponse({ error: 'FORBIDDEN' }, 403);
      }
      const body = (await readJsonBody<Partial<PatientRecord> & { clientTodayIso?: string }>(request)) ?? {};
      if (actor.role === 'patient') {
        if (body.phone !== undefined) patient.phone = body.phone;
      } else {
        if (body.fullName !== undefined) patient.fullName = body.fullName;
        if (body.age !== undefined) patient.age = body.age;
        if (body.gender !== undefined) patient.gender = body.gender;
        if (body.phone !== undefined) patient.phone = body.phone;
        if (body.diagnosis !== undefined) patient.diagnosis = body.diagnosis;
        if (body.careGroup !== undefined) patient.careGroup = body.careGroup;
        if (body.affectedSide !== undefined) patient.affectedSide = body.affectedSide;
        if (body.motorAssessmentScore !== undefined) {
          patient.motorAssessmentScore = clampScore(body.motorAssessmentScore, 0, 6, patient.motorAssessmentScore ?? 3);
        }
        if (body.adlDressingScore !== undefined) {
          patient.adlDressingScore = clampScore(body.adlDressingScore, 0, 5, patient.adlDressingScore ?? 3);
        }
        if (body.maxSafeRomDeg !== undefined && Number.isFinite(body.maxSafeRomDeg)) {
          patient.maxSafeRomDeg = Math.max(30, Math.min(180, body.maxSafeRomDeg));
        }
        if (body.universalHealthLinkCode !== undefined && body.universalHealthLinkCode.trim()) {
          patient.universalHealthLinkCode = body.universalHealthLinkCode.trim().toUpperCase();
        }
        if (body.nextAppointmentDate !== undefined) {
          patient.nextAppointmentDate = body.nextAppointmentDate;
        }
        if (body.assignedPtId !== undefined && actor.role === 'super_admin') {
          patient.assignedPtId = body.assignedPtId;
        }
        if (body.faceBiometricStatus !== undefined) {
          patient.faceBiometricStatus = resolveProtectedBiometricStatus(
            patient,
            body.faceBiometricStatus,
          );
        }
        if (
          body.faceImageUrl !== undefined ||
          body.angleImageUrls !== undefined ||
          body.faceImageUrls !== undefined
        ) {
          const faceBundle = await uploadMultiAngleFaceBundle(supabase, patient.id, {
            faceImageUrl: body.faceImageUrl,
            angleImageUrls: body.angleImageUrls,
            faceImageUrls: body.faceImageUrls,
          });
          if (faceBundle.primaryFaceImageUrl !== undefined) {
            patient.faceImageUrl = faceBundle.primaryFaceImageUrl;
          }
          if (faceBundle.angleImageUrls !== undefined) {
            patient.angleImageUrls = faceBundle.angleImageUrls;
          }
          if (faceBundle.faceImageUrls !== undefined) {
            patient.faceImageUrls = faceBundle.faceImageUrls;
          }
        }
        if (Array.isArray(body.rehabSchedules)) {
          patient.rehabSchedules = body.rehabSchedules as RehabScheduleItem[];
          const todayStr = resolveClinicTodayDateContext(body.clientTodayIso).todayIso;
          patient.nextAppointmentDate = resolveNextAppointmentDate({
            rehabSchedules: patient.rehabSchedules,
            fallbackNextAppointmentDate:
              typeof body.nextAppointmentDate === 'string'
                ? body.nextAppointmentDate
                : patient.nextAppointmentDate,
            todayIso: todayStr,
          });
        }
      }
      patient.faceBiometricStatus = resolveProtectedBiometricStatus(patient);
      const safeAssignedPtUuid = toSafeUuidOrNull(patient.assignedPtId, state.users);
      const safeDelegatedPtUuid = toSafeUuidOrNull(patient.delegatedToPtId, state.users);
      const updateNowIso = new Date().toISOString();
      const updateDualCols = buildPatientDualWriteColumns(patient, {
        updatedAtIso: patient.biometricUpdatedAt ?? updateNowIso,
        includeProfileFields: true,
      });
      const updatedPatUser = await upsertPatientMirrorInStateUsers(patient);
      const persistRes = await persistWithTimeoutBestEffort(
        supabase,
        async (db) => {
          const safeUpdateHistory = await preserveExistingHistoryBiometricsIfEmpty(
            db,
            patient,
            buildPatientHistoryPayload(patient),
          );
          const patWrite = await writePatientRowWithFramesFallback(
            db,
            'update',
            {
              full_name: patient.fullName,
              age: patient.age,
              phone: patient.phone,
              diagnosis: patient.diagnosis,
              assigned_pt_id: safeAssignedPtUuid,
              delegated_to_pt_id: safeDelegatedPtUuid,
              next_appointment_date: patient.nextAppointmentDate || null,
              face_image_url: patient.faceImageUrl ?? null,
              ...updateDualCols,
              ...(safeUpdateHistory.faceBiometricStatus === 'VERIFIED'
                ? {
                    face_biometric_status: 'VERIFIED',
                    face_frames_count: Math.max(
                      Number(updateDualCols.face_frames_count ?? 0),
                      Number(safeUpdateHistory.faceFramesCount ?? 0),
                    ),
                  }
                : {}),
              history: safeUpdateHistory,
              updated_at: updateNowIso,
            },
            patient.id,
          );
          await persistPatientStaffUserCompat(db, updatedPatUser);
          if (!patWrite.ok) {
            return {
              error: { message: patWrite.errorMessage || 'update_patient_failed' },
              persisted: false,
            };
          }
          return { error: null, persisted: true };
        },
        6500,
        'update_patient',
        requestWaitUntil,
        { bypassCircuit: Array.isArray(body.rehabSchedules) },
      );
      recordAudit({
        eventType: 'PATIENT_UPDATED',
        actorRole: actor.role,
        actorId: actor.id,
        actorName: actor.fullName,
        ipAddress: clientIp,
        deviceId: clientDeviceId,
        targetId: patient.id,
        detail: `Updated patient ${patient.fullName}`,
      });
      invalidateBiometricCaches();
      return jsonResponse({ ok: true, patient, persisted: persistRes.persisted });
    }

    const biometricsDeleteMatch = pathname.match(/^\/api\/biometrics\/([^/]+)$/);
    const isBiometricsCollectionDelete = pathname === '/api/biometrics' && method === 'DELETE';
    if ((biometricsDeleteMatch || isBiometricsCollectionDelete) && method === 'DELETE') {
      const err = requireAuth(authUser, ['super_admin', 'pt']);
      if (err) return err;
      const targetId = await resolveDeleteTargetKey(
        request,
        reqUrl,
        biometricsDeleteMatch?.[1],
        ['id', 'patientId', 'hn'],
      );
      if (targetId) {
        const lower = targetId.toLowerCase();
        const matchedPatient = state.patients.find(
          (p) => p.id === targetId || p.hn.toLowerCase() === lower,
        );
        const pid = matchedPatient?.id ?? targetId;
        state.face_templates = state.face_templates.filter(
          (t) => t.patientId !== pid && t.patientId !== targetId,
        );
        if (matchedPatient) {
          matchedPatient.faceBiometricStatus = 'PENDING';
          matchedPatient.faceFramesCount = 0;
          matchedPatient.masterEmbedding = undefined;
          matchedPatient.angleEmbeddings = undefined;
          matchedPatient.exemplarEmbeddings = undefined;
          matchedPatient.biometricHistory = undefined;
          matchedPatient.geometricRatios = undefined;
          matchedPatient.biometricEngine = undefined;
          matchedPatient.biometricUpdatedAt = undefined;
        }
        let bioDelTimer: ReturnType<typeof setTimeout> | undefined;
        try {
          if (supabase && isUuidString(pid)) {
            const clearPatientRowBiometrics = async () => {
              let existingHistory: Record<string, unknown> = matchedPatient
                ? buildPatientHistoryPayload(matchedPatient)
                : {};
              try {
                const existingRow = (await supabase
                  .from('patients')
                  .select('history')
                  .eq('id', pid)
                  .maybeSingle()) as { data?: { history?: unknown } | null; error?: unknown } | undefined;
                if (existingRow?.data?.history && typeof existingRow.data.history === 'object') {
                  existingHistory = { ...(existingRow.data.history as Record<string, unknown>) };
                }
              } catch {
                // Use in-memory history fallback
              }
              existingHistory.faceBiometricStatus = 'PENDING';
              existingHistory.faceFramesCount = 0;
              existingHistory.masterEmbedding = null;
              existingHistory.angleEmbeddings = null;
              existingHistory.exemplarEmbeddings = null;
              existingHistory.biometricEngine = null;
              existingHistory.geometricRatios = null;
              delete existingHistory.biometricUpdatedAt;

              await writePatientRowWithFramesFallback(
                supabase,
                'update',
                {
                  master_embedding: null,
                  angle_embeddings: null,
                  face_embedding: null,
                  biometric_data: null,
                  biometric_updated_at: null,
                  face_biometric_status: 'PENDING',
                  face_frames_count: 0,
                  history: existingHistory,
                  updated_at: new Date().toISOString(),
                },
                pid,
              );
            };
            await Promise.race([
              Promise.allSettled([
                supabase.from('face_templates').delete().eq('patient_id', pid),
                supabase.from('patient_biometric_vectors').delete().eq('patient_id', pid),
                supabase.from('patient_biometrics').delete().eq('patient_id', pid),
                clearPatientRowBiometrics(),
              ]),
              new Promise<void>((resolve) => {
                bioDelTimer = setTimeout(resolve, 3000);
              }),
            ]);
          }
        } catch {
          // Best-effort biometric cleanup never fails with 500
        } finally {
          if (bioDelTimer !== undefined) clearTimeout(bioDelTimer);
        }
      }
      invalidateBiometricCaches();
      return jsonResponse({ ok: true, deleted: true, id: targetId });
    }

    const isPatientCollectionDelete = pathname === '/api/patients' && method === 'DELETE';
    if ((patientMatch || isPatientCollectionDelete) && method === 'DELETE') {
      const err = requireAuth(authUser, ['super_admin', 'pt']);
      if (err) return err;
      const rawPid = await resolveDeleteTargetKey(
        request,
        reqUrl,
        patientMatch?.[1],
        ['id', 'patientId', 'hn'],
      );
      const rawLower = rawPid.toLowerCase();
      const existingPatient = state.patients.find(
        (p) => p.id === rawPid || (rawLower.length > 0 && p.hn.toLowerCase() === rawLower),
      );
      const actor = authUser!;
      if (
        actor.role === 'pt' &&
        existingPatient &&
        existingPatient.assignedPtId &&
        existingPatient.assignedPtId !== actor.id
      ) {
        return jsonResponse(
          { error: 'FORBIDDEN', message: 'PT can only delete own assigned patients' },
          403,
        );
      }

      const purged = purgePatientInMemory(rawPid, existingPatient ?? null);
      try {
        await purgePatientInSupabaseBestEffort(supabase, {
          rawId: rawPid,
          patientId: purged.patient?.id ?? rawPid,
          hn: purged.patient?.hn ?? null,
          fullName: purged.patient?.fullName ?? null,
          linkedUserIds: purged.linkedUserIds,
          linkedUsernames: purged.linkedUsernames,
        });
      } catch {
        // Best-effort cascading delete never fails with 500
      }

      recordAudit({
        eventType: 'PATIENT_CASCADING_PURGE',
        actorRole: actor.role,
        actorId: actor.id,
        actorName: actor.fullName,
        ipAddress: clientIp,
        deviceId: clientDeviceId,
        targetId: purged.pid || 'unknown',
        detail: purged.patient
          ? `Cascading purge for patient ${purged.patient.fullName} (${purged.patient.hn})`
          : `Cascading purge for patient ${purged.pid || rawPid}`,
      });
      invalidateBiometricCaches();
      return jsonResponse({
        ok: true,
        deleted: true,
        id: purged.pid,
        patientId: purged.pid,
        cascadingPurge: true,
      });
    }

    if (pathname === '/api/patients' && method === 'POST') {
      const err = requireAuth(authUser, ['super_admin', 'pt']);
      if (err) return err;
      const body =
        (await readJsonBody<
          Partial<PatientRecord> & {
            scheduledDate?: string;
            master_embedding?: unknown;
            angle_embeddings?: unknown;
            face_embedding?: unknown;
            faceEmbedding?: unknown;
            biometric?: { master_embedding?: unknown; angle_embeddings?: unknown; embeddings?: unknown };
          }
        >(request)) ?? {};
      const hn = (body.hn || `HN-${Math.floor(10000 + Math.random() * 90000)}`).trim();
      const fullName = (body.fullName || 'Patient').trim();
      const patientId = newRecordId(Boolean(supabase), 'pat');
      const assignedPtId =
        authUser!.role === 'pt'
          ? authUser!.id
          : body.assignedPtId || state.users.find((u) => u.role === 'pt')?.id || authUser!.id;
      const initialSchedules = normalizeInitialRehabSchedules(body.rehabSchedules, patientId, assignedPtId);

      const rawMaster =
        parseEmbeddingVector(body.masterEmbedding) ??
        parseEmbeddingVector(body.master_embedding) ??
        parseEmbeddingVector(body.faceEmbedding) ??
        parseEmbeddingVector(body.face_embedding) ??
        parseEmbeddingVector(body.biometric?.master_embedding) ??
        parseEmbeddingVector(body.biometric?.embeddings);
      const masterVec = rawMaster && rawMaster.length >= 128 ? l2Normalize(rawMaster) : undefined;
      const angleInput =
        body.angleEmbeddings ?? body.angle_embeddings ?? body.biometric?.angle_embeddings;
      const resolvedAngles = masterVec
        ? normalizeAngleEmbeddingsInput(angleInput) ?? {
            center: masterVec,
            left: masterVec,
            right: masterVec,
            up: masterVec,
            down: masterVec,
          }
        : undefined;
      const exemplarList = masterVec
        ? parseExemplarArrayInput(body.exemplarEmbeddings, masterVec.length)
        : [];
      const resolvedEngine: PatientRecord['biometricEngine'] = masterVec
        ? body.biometricEngine ?? (masterVec.length >= 768 ? 'human-faceres-1024d' : 'hybrid-512d')
        : body.biometricEngine;
      const hasBio = Boolean(masterVec && resolvedAngles);

      if (hasBio && masterVec) {
        const duplicate = await findDuplicateEnrolledFace({
          masterEmbedding: masterVec,
          centerEmbedding: resolvedAngles?.center,
          geometricRatios: body.geometricRatios ?? null,
          waitUntil: runWaitUntil,
        });
        if (duplicate) {
          recordAudit({
            eventType: 'DUPLICATE_FACE_ENROLLMENT_BLOCKED',
            actorRole: authUser!.role,
            actorId: authUser!.id,
            actorName: authUser!.fullName,
            ipAddress: clientIp,
            deviceId: clientDeviceId,
            targetId: duplicate.id,
            detail: `Blocked duplicate face patient creation for ${fullName} (${hn}); matches existing ${duplicate.fullName} (${duplicate.hn}) at ${duplicate.similarityPercent}%`,
          });
          return jsonResponse(
            {
              error: 'DUPLICATE_FACE_ENROLLMENT',
              similarityPercent: duplicate.similarityPercent,
              existingPatient: {
                id: duplicate.id,
                hn: duplicate.hn,
                fullName: duplicate.fullName,
              },
              message: `ตรวจพบใบหน้าซ้ำกับบัญชีที่มีอยู่แล้วในระบบ: ${duplicate.fullName} (${duplicate.hn}) (ความคล้าย ${duplicate.similarityPercent.toFixed(1)}%) ห้ามสร้างบัญชีซ้ำ กรุณาอัปเดตใบหน้าในบัญชีเดิมแทน`,
            },
            409,
          );
        }
      }

      const created: PatientRecord = {
        id: patientId,
        hn,
        fullName,
        age: typeof body.age === 'number' && Number.isFinite(body.age) ? body.age : 45,
        gender: body.gender || 'ชาย',
        phone: body.phone ?? '',
        diagnosis: body.diagnosis ?? 'General Rehabilitation',
        careGroup: (body.careGroup ?? 'ELDERLY_GENERAL') as ElderlyCareGroup,
        affectedSide: (body.affectedSide ?? 'NONE') as AffectedSide,
        motorAssessmentScore: clampScore(body.motorAssessmentScore, 0, 6, 3),
        adlDressingScore: clampScore(body.adlDressingScore, 0, 5, 3),
        maxSafeRomDeg:
          typeof body.maxSafeRomDeg === 'number' && Number.isFinite(body.maxSafeRomDeg)
            ? Math.max(30, Math.min(180, body.maxSafeRomDeg))
            : 150,
        universalHealthLinkCode: body.universalHealthLinkCode?.trim() || generateUniversalLinkCode(patientId),
        assignedPtId,
        delegatedToPtId: null,
        delegationNote: null,
        delegationDate: null,
        nextAppointmentDate: body.nextAppointmentDate ?? '',
        registrationStatus: 'active',
        enrolledAt: new Date().toISOString(),
        faceBiometricStatus: hasBio ? 'VERIFIED' : body.faceBiometricStatus ?? 'PENDING',
        biometricStatusDetail: hasBio && masterVec
          ? masterVec.length >= ACTIVE_BIOMETRIC_DIM &&
            (!resolvedEngine || resolvedEngine === 'human-faceres-1024d')
            ? 'VERIFIED'
            : 'REENROLL_REQUIRED'
          : 'PENDING',
        ...(masterVec ? { biometricEmbeddingDim: masterVec.length } : {}),
        faceFramesCount: body.faceFramesCount ?? (hasBio ? 120 : 0),
        ...(body.faceImageUrl ? { faceImageUrl: body.faceImageUrl } : {}),
        ...(masterVec ? { masterEmbedding: masterVec } : {}),
        ...(resolvedAngles ? { angleEmbeddings: resolvedAngles } : {}),
        ...(exemplarList.length > 0 ? { exemplarEmbeddings: exemplarList } : {}),
        ...(resolvedEngine ? { biometricEngine: resolvedEngine } : {}),
        rehabSchedules: initialSchedules,
      };
      state.patients = state.patients.filter(
        (existing) => existing.id !== created.id && existing.hn.toLowerCase() !== created.hn.toLowerCase(),
      );
      state.patients.push(created);

      if (hasBio && masterVec && resolvedAngles && masterVec.length === FACE_EMBEDDING_DIM) {
        state.face_templates = state.face_templates.filter((t) => t.patientId !== created.id);
        state.face_templates.push(
          { patientId: created.id, patientName: created.fullName, pose: 'frontal_centroid', vector: resolvedAngles.center },
          { patientId: created.id, patientName: created.fullName, pose: 'overall_centroid', vector: masterVec },
          { patientId: created.id, patientName: created.fullName, pose: 'front', vector: resolvedAngles.center },
          { patientId: created.id, patientName: created.fullName, pose: 'left', vector: resolvedAngles.left },
          { patientId: created.id, patientName: created.fullName, pose: 'right', vector: resolvedAngles.right },
          { patientId: created.id, patientName: created.fullName, pose: 'nod', vector: resolvedAngles.down },
        );
      }

      if (hasBio) {
        created.biometricUpdatedAt = created.enrolledAt;
      }
      const createdPatUser = await upsertPatientMirrorInStateUsers(created, {
        activeOverride: true,
      });
      const createdDualCols = buildPatientDualWriteColumns(created, {
        updatedAtIso: created.enrolledAt,
        includeProfileFields: true,
      });
      const persistRes = await persistWithTimeoutBestEffort(
        supabase,
        async (db) => {
          const patWrite = await writePatientRowWithFramesFallback(db, 'insert', {
            id: created.id,
            hn: created.hn,
            full_name: created.fullName,
            age: created.age,
            phone: created.phone,
            diagnosis: created.diagnosis,
            assigned_pt_id: toSafeUuidOrNull(created.assignedPtId, state.users),
            next_appointment_date: created.nextAppointmentDate || null,
            registration_status: 'active',
            face_image_url: created.faceImageUrl ?? null,
            ...createdDualCols,
            history: buildPatientHistoryPayload(created),
            updated_at: created.enrolledAt,
          });
          const secondaryTasks: Promise<unknown>[] = [
            persistPatientStaffUserCompat(db, createdPatUser),
          ];
          if (hasBio && masterVec && resolvedAngles) {
            secondaryTasks.push(
              upsertPatientBiometricsCompat(db, {
                patient_id: created.id,
                hn: created.hn,
                master_embedding: masterVec,
                angle_embeddings: resolvedAngles,
                exemplar_embeddings: normalizeCompactExemplars(exemplarList, masterVec.length, 9),
                biometric_engine: resolvedEngine ?? null,
                model_version: resolvedEngine ?? null,
                embedding_dim: masterVec.length,
                frame_count: created.faceFramesCount ?? 120,
                frames_captured: created.faceFramesCount ?? 120,
                quality_score: 0.96,
                avatar_url: created.faceImageUrl ?? null,
                updated_at: created.enrolledAt,
              }),
            );
          }
          await Promise.allSettled(secondaryTasks);
          if (!patWrite.ok) {
            return {
              error: { message: patWrite.errorMessage || 'create_patient_failed' },
              persisted: false,
            };
          }
          return { error: null, persisted: true };
        },
        6000,
        'create_patient',
        requestWaitUntil,
      );
      invalidateBiometricCaches();
      return jsonResponse({ ok: true, patient: created, persisted: persistRes.persisted }, 201);
    }

    // ========================
    // 5. COURSES, SESSIONS, BIOMECHANICS & REPORTS
    // ========================
    const courseMatch = pathname.match(/^\/api\/courses\/([^/]+)$/);
    if (courseMatch && method === 'GET') {
      const err = requireAuth(authUser);
      if (err) return err;
      const requestedPid = decodePathSegment(courseMatch[1]);
      const matchedPatient = state.patients.find((p) => p.id === requestedPid || p.hn === requestedPid);
      const targetId = matchedPatient?.id ?? requestedPid;
      if (authUser!.role === 'patient' && authUser!.patientId !== targetId) {
        return jsonResponse({ error: 'FORBIDDEN' }, 403);
      }
      const course = state.patient_courses.find((c) => c.patientId === targetId || c.patientId === requestedPid);
      if (!course) return jsonResponse({ error: 'COURSE_NOT_FOUND' }, 404);
      return jsonResponse({ course });
    }

    if ((courseMatch && (method === 'PUT' || method === 'POST')) || (pathname === '/api/courses' && method === 'POST')) {
      const err = requireAuth(authUser, ['super_admin', 'pt']);
      if (err) return err;
      const body = await readJsonBody<{
        patientId?: string;
        title?: string;
        cognitiveModpackId?: string;
        weeklySchedule?: DailyScheduleDay[];
      }>(request);
      if (!body?.title || !body?.cognitiveModpackId || !Array.isArray(body.weeklySchedule)) {
        return jsonResponse({ error: 'VALIDATION_ERROR' }, 400);
      }
      if (
        authUser!.role === 'pt' &&
        !state.system_settings.aiPoseDetectionEnabled &&
        body.weeklySchedule.some((d) => d.dayType === 'training' && d.activityType === 'physio_exercise')
      ) {
        return jsonResponse(
          {
            error: 'PHYSIO_LOCKED_UNDER_DEVELOPMENT',
            message:
              'ท่ากายภาพบำบัดถูกล็อกสถานะ "อยู่ระหว่างพัฒนา" PT สามารถสั่งจ่ายตารางได้เฉพาะ "มินิเกม"',
          },
          403,
        );
      }

      const pid = (courseMatch?.[1] || body.patientId || '').trim();
      const existing = state.patient_courses.find((c) => c.patientId === pid);
      if (existing) {
        existing.title = body.title;
        existing.cognitiveModpackId = body.cognitiveModpackId;
        existing.weeklySchedule = body.weeklySchedule;
        existing.updatedAt = new Date().toISOString();
        const persistRes = await persistWithTimeoutBestEffort(
          supabase,
          async (db) => {
            const upsertRes = await upsertCourseSafeToSupabase(db, {
              id: existing.id,
              patient_id: existing.patientId,
              title: existing.title,
              cognitive_modpack_id: existing.cognitiveModpackId,
              weekly_schedule: existing.weeklySchedule,
              updated_at: existing.updatedAt,
            });
            if (!upsertRes.ok) {
              return {
                error: { message: upsertRes.errorMessage || 'update_course_failed' },
                persisted: false,
              };
            }
            return { error: null, persisted: true };
          },
          2400,
          'update_course',
          requestWaitUntil,
        );
        recordAudit({
          eventType: 'COURSE_SCHEDULE_UPDATED',
          actorRole: authUser!.role,
          actorId: authUser!.id,
          actorName: authUser!.fullName,
          ipAddress: clientIp,
          deviceId: clientDeviceId,
          targetId: pid,
          detail: `Updated weekly course schedule "${existing.title}" for patient ${pid}`,
        });
        return jsonResponse({ ok: true, course: existing, persisted: persistRes.persisted });
      }
      const created: PatientCourseRecord = {
        id: newRecordId(Boolean(supabase), 'course'),
        patientId: pid,
        title: body.title,
        cognitiveModpackId: body.cognitiveModpackId,
        weeklySchedule: body.weeklySchedule,
        updatedAt: new Date().toISOString(),
      };
      state.patient_courses.push(created);
      const persistRes = await persistWithTimeoutBestEffort(
        supabase,
        async (db) => {
          const upsertRes = await upsertCourseSafeToSupabase(db, {
            id: created.id,
            patient_id: created.patientId,
            title: created.title,
            weekly_schedule: created.weeklySchedule,
            cognitive_modpack_id: created.cognitiveModpackId,
            updated_at: created.updatedAt,
          });
          if (!upsertRes.ok) {
            return {
              error: { message: upsertRes.errorMessage || 'create_course_failed' },
              persisted: false,
            };
          }
          return { error: null, persisted: true };
        },
        2400,
        'create_course',
        requestWaitUntil,
      );
      recordAudit({
        eventType: 'COURSE_SCHEDULE_UPDATED',
        actorRole: authUser!.role,
        actorId: authUser!.id,
        actorName: authUser!.fullName,
        ipAddress: clientIp,
        deviceId: clientDeviceId,
        targetId: pid,
        detail: `Created weekly course schedule "${created.title}" for patient ${pid}`,
      });
      return jsonResponse({ ok: true, course: created, persisted: persistRes.persisted });
    }

    const scheduleMatch = pathname.match(/^\/api\/schedules\/([^/]+)$/);
    if (
      (pathname === '/api/schedules' && method === 'POST') ||
      (scheduleMatch && (method === 'PUT' || method === 'PATCH'))
    ) {
      const err = requireAuth(authUser, ['super_admin', 'pt']);
      if (err) return err;
      const body = (await readJsonBody<{
        patientId?: string;
        rehabSchedules?: unknown;
        nextAppointmentDate?: string;
        clientTodayIso?: string;
      }>(request)) ?? {};
      const pid = (scheduleMatch?.[1] || body.patientId || '').trim();
      let patient = state.patients.find((p) => p.id === pid || p.hn === pid);
      if (!patient && pid && supabase) {
        patient = (await loadSinglePatientFromSupabaseById(pid, 3000)) ?? undefined;
      }
      const safeSchedules = normalizeInitialRehabSchedules(
        body.rehabSchedules,
        patient?.id ?? pid,
        toSafeUuidOrNull(authUser!.id, state.users) ?? authUser!.id,
      );
      let schedulePersisted = !supabase;
      if (patient) {
        patient.rehabSchedules = safeSchedules;
        if (safeSchedules.length > 0 || body.nextAppointmentDate !== undefined) {
          patient.nextAppointmentDate = resolveNextAppointmentDate({
            rehabSchedules: safeSchedules,
            fallbackNextAppointmentDate: body.nextAppointmentDate ?? patient.nextAppointmentDate,
            todayIso: resolveClinicTodayDateContext(body.clientTodayIso).todayIso,
          });
        }
        const schedPersistRes = await persistWithTimeoutBestEffort(
          supabase,
          async (db) => {
            const safeSchedHistory = await preserveExistingHistoryBiometricsIfEmpty(
              db,
              patient!,
              buildPatientHistoryPayload(patient!),
            );
            const patWrite = await writePatientRowWithFramesFallback(
              db,
              'update',
              {
                next_appointment_date: patient!.nextAppointmentDate || null,
                history: safeSchedHistory,
                updated_at: new Date().toISOString(),
              },
              patient!.id,
            );
            if (!patWrite.ok) {
              return { error: { message: patWrite.errorMessage || 'save_schedules_failed' }, persisted: false };
            }
            return { error: null, persisted: true };
          },
          5500,
          'save_schedules',
          requestWaitUntil,
          { bypassCircuit: true },
        );
        schedulePersisted = schedPersistRes.persisted;
        invalidateBiometricCaches();
      }
      return jsonResponse({ ok: true, patient: patient ?? null, schedules: safeSchedules, persisted: schedulePersisted });
    }

    if (pathname === '/api/sessions' && method === 'GET') {
      const err = requireAuth(authUser);
      if (err) return err;
      await ensureHydrated(false, false, requestWaitUntil);
      const pid = reqUrl.searchParams.get('patientId') ?? undefined;
      let list = state.rehab_sessions;
      if (authUser!.role === 'patient') {
        list = list.filter((s) => s.patientId === authUser!.patientId);
      } else if (pid) {
        list = list.filter((s) => s.patientId === pid);
      }
      return jsonResponse({ sessions: list });
    }

    if (pathname === '/api/sessions' && method === 'POST') {
      await ensureHydrated(false, false, requestWaitUntil);
      const body = await readJsonBody<
        Partial<RehabSessionRecord> & {
          scheduledDate?: string;
          markDailyCompleted?: boolean;
          targetReps?: number;
          targetRomDeg?: number;
          sourceSessionId?: string;
          courseTitle?: string;
        }
      >(request);
      if (!body?.patientId || !body?.exerciseId || !body?.exerciseName) {
        return jsonResponse({ error: 'VALIDATION_ERROR' }, 400);
      }
      const matchedPatient = state.patients.find(
        (p) => p.id === body.patientId || p.hn === body.patientId,
      );
      const resolvedPatientId = matchedPatient?.id ?? body.patientId;
      const bodyWithNotes = body as Partial<RehabSessionRecord> & { clinicalNotes?: string };
      const catalogMatch = state.exercises.find(
        (ex) => ex.id === body.exerciseId || ex.code === body.exerciseId,
      );
      const exCode = catalogMatch?.code || body.exerciseId;
      const priorSameExercise = (state.rehab_session_history ?? [])
        .filter((h) => h.patientId === resolvedPatientId && h.exerciseCode === exCode && h.achievedMaxRomDeg > 0)
        .sort((a, b) => new Date(a.sessionDate).getTime() - new Date(b.sessionDate).getTime());
      const achievedMaxRom = Number((body.maxRomDeg ?? 0).toFixed(1));
      const baselineRom =
        typeof body.baselineRomDeg === 'number' && Number.isFinite(body.baselineRomDeg)
          ? body.baselineRomDeg
          : priorSameExercise[0]?.baselineRomDeg ?? achievedMaxRom;
      const romDelta =
        typeof body.romDeltaDeg === 'number' && Number.isFinite(body.romDeltaDeg)
          ? body.romDeltaDeg
          : Number((achievedMaxRom - baselineRom).toFixed(1));
      const ptUser = matchedPatient
        ? state.users.find((u) => u.id === (matchedPatient.delegatedToPtId || matchedPatient.assignedPtId))
        : undefined;
      const recordedPtId = authUser?.role === 'pt' ? authUser.id : ptUser?.id ?? authUser?.id ?? null;
      const recordedPtName =
        body.recordedByPtName ??
        (authUser && (authUser.role === 'pt' || authUser.role === 'super_admin')
          ? authUser.fullName
          : ptUser?.fullName ?? 'กภ. ประจำคลินิก');
      const motorScoreSnap =
        typeof body.motorScoreAtSession === 'number'
          ? body.motorScoreAtSession
          : matchedPatient?.motorAssessmentScore ?? null;
      const facilityName = body.facilityName || 'Dr.Tech.Care Main Clinic';

      const session: RehabSessionRecord = {
        id: newRecordId(Boolean(supabase), 'sess'),
        patientId: resolvedPatientId,
        activityType: body.activityType ?? 'minigame',
        exerciseId: body.exerciseId,
        exerciseName: body.exerciseName,
        jointName: body.jointName || catalogMatch?.detection.jointGroup || 'upper_limb',
        bodySide: (body.bodySide ||
          (catalogMatch?.detection.side ? catalogMatch.detection.side.toUpperCase() : matchedPatient?.affectedSide) ||
          'BOTH') as AffectedSide,
        completedSets: body.completedSets ?? 0,
        completedReps: body.completedReps ?? 0,
        accuracyPercent: body.accuracyPercent ?? 100,
        maxRomDeg: achievedMaxRom,
        baselineRomDeg: baselineRom,
        romDeltaDeg: romDelta,
        motorScoreAtSession: motorScoreSnap,
        compensationsCount: body.compensationsCount ?? 0,
        facilityName,
        recordedByPtName: recordedPtName,
        painStopTriggered: body.painStopTriggered ?? false,
        aiFeedback: body.aiFeedback ?? 'Good posture stability observed.',
        kinematicsReplay: body.kinematicsReplay ?? [],
        minigameScore: body.minigameScore,
        createdAt: new Date().toISOString(),
      };
      state.rehab_sessions.unshift(session);

      let historyEntry: RehabSessionHistoryEntry | null = null;
      if (session.activityType === 'physio_exercise' && session.exerciseId !== 'CLINIC_CHECKIN') {
        historyEntry = {
          id: newRecordId(Boolean(supabase), 'hist'),
          patientId: resolvedPatientId,
          hn: matchedPatient?.hn ?? '',
          sessionDate: session.createdAt,
          exerciseCode: exCode,
          exerciseName: session.exerciseName,
          jointName: session.jointName ?? 'upper_limb',
          bodySide: session.bodySide ?? 'BOTH',
          baselineRomDeg: baselineRom,
          achievedMaxRomDeg: achievedMaxRom,
          romDeltaDeg: romDelta,
          motorScoreAtSession: motorScoreSnap,
          validReps: session.completedReps,
          compensationsCount: session.compensationsCount ?? 0,
          facilityName,
          recordedByPtId: recordedPtId,
          recordedByPtName: recordedPtName,
          clinicalNotes: bodyWithNotes.clinicalNotes || session.aiFeedback,
        };
        state.rehab_session_history = state.rehab_session_history ?? [];
        state.rehab_session_history.unshift(historyEntry);
        if (matchedPatient) {
          matchedPatient.rehabSessionHistory = [
            historyEntry,
            ...(matchedPatient.rehabSessionHistory ?? []),
          ].slice(0, 120);
        }
      }

      // Auto-record COURSE_AUTO_CALCULATED 0-6 Mahidol assessment on completed Kiosk course session
      let autoCourseAssessment: ClinicalAssessmentRecord | null = null;
      if (
        matchedPatient &&
        session.activityType === 'physio_exercise' &&
        session.exerciseId !== 'CLINIC_CHECKIN'
      ) {
        const parsedAuto = parseExerciseCodeAndSide(session.exerciseId, session.bodySide);
        const catalogAuto =
          state.exercises.find((e) => e.code === parsedAuto.baseCode || e.id === session.exerciseId) ??
          CLINICAL_EXERCISES.find((e) => e.code === parsedAuto.baseCode || e.id === session.exerciseId);
        const autoExCode = (catalogAuto?.code || parsedAuto.baseCode || session.exerciseId).toUpperCase();
        const autoSide: ClinicalAssessmentTargetSide =
          parsedAuto.side === 'LEFT' ? 'LEFT' : parsedAuto.side === 'BOTH' ? 'BOTH' : 'RIGHT';

        // Match PT-assigned course target ROM & reps from patient_courses / rehabSchedules
        const patientCourse = state.patient_courses.find((c) => c.patientId === matchedPatient.id);
        let matchedAssignedCourse = false;
        let prescribedTargetRom: number | null =
          typeof body.targetRomDeg === 'number' && Number.isFinite(body.targetRomDeg) && body.targetRomDeg >= 10
            ? body.targetRomDeg
            : null;
        let prescribedTargetReps: number | null =
          typeof body.targetReps === 'number' && Number.isFinite(body.targetReps) && body.targetReps > 0
            ? Math.round(body.targetReps)
            : null;
        if (patientCourse) {
          for (const day of patientCourse.weeklySchedule ?? []) {
            for (const exItem of day.exercises ?? []) {
              const exParsed = parseExerciseCodeAndSide(exItem.exerciseId, exItem.side);
              if (exParsed.baseCode.toUpperCase() === autoExCode) {
                matchedAssignedCourse = true;
                if (prescribedTargetRom === null && exItem.targetMinDeg > 0) {
                  prescribedTargetRom = exItem.targetMinDeg;
                }
                if (prescribedTargetReps === null && exItem.reps > 0) {
                  prescribedTargetReps = exItem.reps;
                }
              }
            }
          }
        }
        const matchedSched = (matchedPatient.rehabSchedules ?? []).find((sc) => {
          const code = sc.effectiveCode || sc.exerciseCode || sc.exerciseId || '';
          return Boolean(code) && parseExerciseCodeAndSide(code, sc.side).baseCode.toUpperCase() === autoExCode;
        });
        if (matchedSched) {
          matchedAssignedCourse = true;
          if (prescribedTargetReps === null && matchedSched.reps > 0) {
            prescribedTargetReps = matchedSched.reps;
          }
        }

        const isCourseAutoEligible =
          matchedAssignedCourse ||
          Boolean((body.sourceSessionId ?? '').trim()) ||
          Boolean((body.courseTitle ?? '').trim());

        const safeTargetRom = Number(
          Math.max(10, Math.min(220, prescribedTargetRom ?? catalogAuto?.detection.targetMinDeg ?? 90)).toFixed(1),
        );
        const safeTargetReps = Math.max(1, prescribedTargetReps ?? Math.max(1, session.completedReps || 10));
        const safeCompletedReps = Math.max(0, Math.round(session.completedReps ?? 0));
        const hasRawRom = achievedMaxRom > 0;
        const completionRatio = Math.max(0, Math.min(1, safeCompletedReps / Math.max(1, safeTargetReps)));
        const effectiveRom = hasRawRom
          ? Number(Math.max(0, Math.min(220, achievedMaxRom)).toFixed(1))
          : safeCompletedReps > 0
            ? Math.round(safeTargetRom * completionRatio * 10) / 10
            : 0;
        const safeAccuracy = Math.max(
          0,
          Math.min(100, Number.isFinite(session.accuracyPercent) ? session.accuracyPercent : 85),
        );
        let compositePct = 0;
        let autoScore: 0 | 1 | 2 | 3 | 4 | 5 | 6 = 0;
        if (safeCompletedReps > 0 || effectiveRom > 0) {
          const romRatio = Math.max(0, Math.min(1.15, effectiveRom / Math.max(1, safeTargetRom)));
          const repRatio = Math.max(0, Math.min(1.0, safeCompletedReps / Math.max(1, safeTargetReps)));
          const accRatio = Math.max(0, Math.min(1.0, safeAccuracy / 100));
          compositePct = Math.max(
            0,
            Math.min(100, Math.round((romRatio * 0.5 + repRatio * 0.3 + accRatio * 0.2) * 100)),
          );
          if (compositePct === 0) autoScore = 0;
          else if (compositePct <= 19) autoScore = 1;
          else if (compositePct <= 39) autoScore = 2;
          else if (compositePct <= 59) autoScore = 3;
          else if (compositePct <= 79) autoScore = 4;
          else if (compositePct <= 94) autoScore = 5;
          else autoScore = 6;
        }

        const sourceSessionId = (body.sourceSessionId ?? '').trim() || session.id;
        const existingAssessmentsForPat = [
          ...(state.clinical_assessments ?? []).filter((a) => a.patient_id === matchedPatient.id),
          ...(matchedPatient.clinicalAssessments ?? []),
        ];
        const alreadyRecorded = existingAssessmentsForPat.some(
          (a) =>
            !a.id.startsWith('kiosk-sess-') &&
            !a.id.startsWith('hist-sess-') &&
            (a.source_session_id === sourceSessionId || a.session_id === sourceSessionId),
        );

        if (isCourseAutoEligible && !alreadyRecorded) {
          const nextVisitNum =
            existingAssessmentsForPat.reduce((maxV, rec) => Math.max(maxV, rec.visit_number || 0), 0) + 1;
          const romPct = Math.round((effectiveRom / Math.max(1, safeTargetRom)) * 100);
          const courseLabel =
            (body.courseTitle ?? '').trim() || patientCourse?.title || 'คอร์สฟื้นฟูที่นักกายภาพจัดให้';
          const exNameTh = catalogAuto?.name.th || session.exerciseName || autoExCode;
          const breakdownTh = `คำนวณอัตโนมัติจากคอร์ส: องศาเฉลี่ย/สูงสุด ${effectiveRom.toFixed(1)}° จากเป้า ${Math.round(safeTargetRom)}° (${romPct}%) • ทำครบ ${safeCompletedReps}/${safeTargetReps} ครั้ง • ความแม่นยำ ${Math.round(safeAccuracy)}% -> ประเมินได้ระดับ ${autoScore}/6${!hasRawRom && safeCompletedReps > 0 ? ' (คำนวณองศาตามสัดส่วนความสำเร็จของคอร์ส)' : ''}`;
          const nextTargetDeg =
            effectiveRom >= safeTargetRom
              ? Math.round(safeTargetRom)
              : Math.min(Math.round(safeTargetRom), Math.round(effectiveRom + 10));

          autoCourseAssessment = {
            id: newRecordId(Boolean(supabase), 'assess'),
            patient_id: matchedPatient.id,
            patient_hn: matchedPatient.hn,
            universal_link_code:
              matchedPatient.universalHealthLinkCode || generateUniversalLinkCode(matchedPatient.id),
            visit_number: nextVisitNum,
            assessed_at: session.createdAt,
            facility_name: facilityName || 'ตู้ Kiosk กายภาพอัจฉริยะ Dr.Tech.Care',
            assessor_staff_id: 'SYSTEM_COURSE_AUTO_CALC',
            assessor_staff_name: 'ระบบคำนวณอัตโนมัติจากคอร์สกายภาพ',
            exercise_code: autoExCode,
            exercise_name_th: exNameTh,
            target_side: autoSide,
            initial_score_0_to_6: autoScore,
            measured_rom_deg: effectiveRom,
            target_rom_deg: safeTargetRom,
            pain_vas_0_to_10: null,
            chief_complaint: `ประเมินอัตโนมัติจาก${courseLabel} ท่า ${exNameTh} (${safeCompletedReps}/${safeTargetReps} ครั้ง)`,
            clinical_handover_note: breakdownTh,
            next_session_goal:
              autoScore >= 6
                ? `คงความสมบูรณ์การเคลื่อนไหวท่า ${exNameTh} และฝึกตามคอร์สต่อเนื่อง`
                : `เพิ่มมุมการเคลื่อนไหวท่า ${exNameTh} สู่ ${nextTargetDeg}° และยกระดับคะแนนมหิดลเป็น ${Math.min(6, autoScore + 1)}/6`,
            source_channel: 'COURSE_AUTO_CALCULATED',
            measurement_method: 'COURSE_AUTO_CALCULATED',
            completed_reps: safeCompletedReps,
            accuracy_percent: Math.round(safeAccuracy),
            session_id: sourceSessionId,
            source_session_id: sourceSessionId,
            created_at: session.createdAt,
          };

          state.clinical_assessments = [...(state.clinical_assessments ?? []), autoCourseAssessment];
          matchedPatient.clinicalAssessments = [
            ...(matchedPatient.clinicalAssessments ?? []).filter(
              (a) => a.id !== autoCourseAssessment!.id,
            ),
            autoCourseAssessment,
          ].slice(-120);
          matchedPatient.motorAssessmentScore = autoScore;
        }
      }

      if (matchedPatient && session.exerciseId !== 'CLINIC_CHECKIN') {
        const clinicTodayIso = resolveClinicTodayDateContext(body.scheduledDate).todayIso;
        const targetDates = new Set<string>(
          [body.scheduledDate?.trim(), clinicTodayIso].filter((d): d is string => Boolean(d)),
        );
        const existingSchedules = [...(matchedPatient.rehabSchedules ?? [])];
        let matchedAnyToday = false;
        let consumedSingleExerciseMatch = false;
        let updatedSchedules = existingSchedules.map((item) => {
          if (!targetDates.has(item.scheduledDate)) return item;
          matchedAnyToday = true;
          if (item.status !== 'ACTIVE') return item;
          if (body.markDailyCompleted === true || session.activityType === 'minigame') {
            return { ...item, status: 'COMPLETED' as const };
          }
          const matchesThisExercise =
            item.exerciseId === session.exerciseId ||
            item.effectiveCode === session.exerciseId ||
            item.exerciseCode === session.exerciseId ||
            (!item.exerciseId && item.modpackId === session.exerciseId);
          if (matchesThisExercise && !consumedSingleExerciseMatch) {
            consumedSingleExerciseMatch = true;
            return { ...item, status: 'COMPLETED' as const };
          }
          return item;
        });

        const anyActiveLeft = updatedSchedules.some(
          (item) => targetDates.has(item.scheduledDate) && item.status === 'ACTIVE',
        );
        if (!anyActiveLeft && matchedAnyToday) {
          updatedSchedules = updatedSchedules.map((item) =>
            targetDates.has(item.scheduledDate) ? { ...item, status: 'COMPLETED' as const } : item,
          );
        }

        if (!matchedAnyToday && (body.markDailyCompleted === true || session.activityType === 'minigame')) {
          updatedSchedules.push({
            id: `sched-done-${Date.now()}`,
            patientId: matchedPatient.id,
            ptId: matchedPatient.delegatedToPtId || matchedPatient.assignedPtId,
            scheduledDate: body.scheduledDate?.trim() || clinicTodayIso,
            exerciseId: session.exerciseId,
            sets: Math.max(1, session.completedSets || 1),
            reps: Math.max(1, session.completedReps || 1),
            status: 'COMPLETED',
            notes: 'Completed daily physical therapy at Kiosk',
          });
        }
        matchedPatient.rehabSchedules = updatedSchedules;
        const referenceTodayIso = body.scheduledDate?.trim() || clinicTodayIso;
        const anyActiveLeftToday = updatedSchedules.some(
          (item) => targetDates.has(item.scheduledDate) && item.status === 'ACTIVE',
        );
        matchedPatient.nextAppointmentDate = resolveNextAppointmentDate({
          rehabSchedules: updatedSchedules,
          fallbackNextAppointmentDate: matchedPatient.nextAppointmentDate,
          todayIso: referenceTodayIso,
          completedToday: Boolean(body.markDailyCompleted || session.activityType === 'minigame' || !anyActiveLeftToday),
        });
      }

      await persistToSupabase(supabase, async (db) => {
        const safeSessionPatientUuid = toSafeUuidOrNull(session.patientId);
        if (safeSessionPatientUuid) {
          await db.from('rehab_sessions').insert({
            id: session.id,
            patient_id: safeSessionPatientUuid,
            exercise_id: session.exerciseId,
            completed_sets: session.completedSets,
            completed_reps: session.completedReps,
            accuracy_percent: session.accuracyPercent,
            max_rom_deg: session.maxRomDeg,
            pain_stop_triggered: session.painStopTriggered,
            kinematics_replay: session.kinematicsReplay,
            minigame_score: session.minigameScore ?? null,
          });
        }
        if (historyEntry) {
          try {
            await db.from('rehab_session_history').insert({
              id: historyEntry.id,
              patient_id: historyEntry.patientId,
              hn: historyEntry.hn,
              session_date: historyEntry.sessionDate,
              exercise_code: historyEntry.exerciseCode,
              exercise_name: historyEntry.exerciseName,
              joint_name: historyEntry.jointName,
              body_side: historyEntry.bodySide,
              baseline_rom_deg: historyEntry.baselineRomDeg,
              achieved_max_rom_deg: historyEntry.achievedMaxRomDeg,
              rom_delta_deg: historyEntry.romDeltaDeg,
              motor_score_at_session: historyEntry.motorScoreAtSession ?? null,
              valid_reps: historyEntry.validReps,
              compensations_count: historyEntry.compensationsCount,
              facility_name: historyEntry.facilityName,
              recorded_by_pt_id: historyEntry.recordedByPtId ?? null,
              recorded_by_pt_name: historyEntry.recordedByPtName ?? null,
              clinical_notes: historyEntry.clinicalNotes ?? null,
            });
          } catch {
            // Best-effort if table 004 is not yet migrated; patient.history JSONB already preserves it.
          }
        }
        if (autoCourseAssessment) {
          try {
            const autoPayload: Record<string, unknown> = {
              id: autoCourseAssessment.id,
              patient_id: autoCourseAssessment.patient_id,
              patient_hn: autoCourseAssessment.patient_hn,
              universal_link_code: autoCourseAssessment.universal_link_code,
              visit_number: autoCourseAssessment.visit_number,
              assessed_at: autoCourseAssessment.assessed_at,
              facility_name: autoCourseAssessment.facility_name,
              assessor_staff_id: autoCourseAssessment.assessor_staff_id,
              assessor_staff_name: autoCourseAssessment.assessor_staff_name,
              exercise_code: autoCourseAssessment.exercise_code,
              exercise_name_th: autoCourseAssessment.exercise_name_th,
              target_side: autoCourseAssessment.target_side,
              initial_score_0_to_6: autoCourseAssessment.initial_score_0_to_6,
              measured_rom_deg: autoCourseAssessment.measured_rom_deg,
              target_rom_deg: autoCourseAssessment.target_rom_deg,
              pain_vas_0_to_10: autoCourseAssessment.pain_vas_0_to_10,
              chief_complaint: autoCourseAssessment.chief_complaint,
              clinical_handover_note: autoCourseAssessment.clinical_handover_note,
              next_session_goal: autoCourseAssessment.next_session_goal,
              source_channel: autoCourseAssessment.source_channel,
              source_session_id: autoCourseAssessment.source_session_id,
              created_at: autoCourseAssessment.created_at,
            };
            const insAuto = await db.from('patient_clinical_assessments').insert(autoPayload);
            if (insAuto.error) {
              const legacyAuto = { ...autoPayload };
              delete legacyAuto.source_session_id;
              legacyAuto.source_channel = 'KIOSK_SESSION_AUTO_SYNC';
              await db.from('patient_clinical_assessments').insert(legacyAuto);
            }
          } catch {
            // Guaranteed fallback inside patients.history.clinicalAssessments below
          }
        }
        if (matchedPatient && session.exerciseId !== 'CLINIC_CHECKIN') {
          const safeSessionHistory = await preserveExistingHistoryBiometricsIfEmpty(
            db,
            matchedPatient,
            buildPatientHistoryPayload(matchedPatient),
          );
          await writePatientRowWithFramesFallback(
            db,
            'update',
            {
              next_appointment_date: matchedPatient.nextAppointmentDate || null,
              motor_assessment_score: matchedPatient.motorAssessmentScore,
              face_biometric_status:
                safeSessionHistory.faceBiometricStatus === 'VERIFIED'
                  ? 'VERIFIED'
                  : resolveProtectedBiometricStatus(matchedPatient),
              face_frames_count: Math.max(
                matchedPatient.faceFramesCount ?? 0,
                Number(safeSessionHistory.faceFramesCount ?? 0),
              ),
              history: safeSessionHistory,
              updated_at: new Date().toISOString(),
            },
            matchedPatient.id,
          );
        }
      });
      return jsonResponse({ session }, 201);
    }

    const sessionHistoryMatch = pathname.match(/^\/api\/patients\/([^/]+)\/session-history$/);
    if (sessionHistoryMatch && method === 'GET') {
      const err = requireAuth(authUser);
      if (err) return err;
      const pid = sessionHistoryMatch[1];
      const patient = state.patients.find((p) => p.id === pid || p.hn === pid);
      const targetId = patient?.id ?? pid;
      if (authUser!.role === 'patient' && authUser!.patientId !== targetId) {
        return jsonResponse({ error: 'FORBIDDEN' }, 403);
      }

      const explicitHistory = (state.rehab_session_history ?? []).filter(
        (h) => h.patientId === targetId,
      );
      const patientHistoryEmbedded = (patient?.rehabSessionHistory ?? []).filter(Boolean);
      const byId = new Map<string, RehabSessionHistoryEntry>();
      for (const h of [...patientHistoryEmbedded, ...explicitHistory]) {
        byId.set(h.id, h);
      }

      // Derive longitudinal timeline entries from any older physio sessions lacking an explicit history row
      const existingDates = new Set(Array.from(byId.values()).map((h) => `${h.exerciseCode}|${h.sessionDate}`));
      const baselineByCode = new Map<string, number>();
      const orderedSessions = state.rehab_sessions
        .filter((s) => s.patientId === targetId && s.activityType === 'physio_exercise' && s.exerciseId !== 'CLINIC_CHECKIN')
        .slice()
        .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
      for (const s of orderedSessions) {
        const cat = state.exercises.find((e) => e.id === s.exerciseId || e.code === s.exerciseId);
        const code = cat?.code || s.exerciseId;
        const base = s.baselineRomDeg ?? baselineByCode.get(code) ?? s.maxRomDeg;
        if (!baselineByCode.has(code) && base > 0) baselineByCode.set(code, base);
        const effBase = baselineByCode.get(code) ?? base;
        if (!existingDates.has(`${code}|${s.createdAt}`) && !byId.has(s.id)) {
          byId.set(s.id, {
            id: s.id,
            patientId: targetId,
            hn: patient?.hn ?? '',
            sessionDate: s.createdAt,
            exerciseCode: code,
            exerciseName: s.exerciseName || cat?.name.th || code,
            jointName: s.jointName || cat?.detection.jointGroup || 'upper_limb',
            bodySide: (s.bodySide || patient?.affectedSide || 'BOTH') as AffectedSide,
            baselineRomDeg: effBase,
            achievedMaxRomDeg: s.maxRomDeg,
            romDeltaDeg: s.romDeltaDeg ?? Number((s.maxRomDeg - effBase).toFixed(1)),
            motorScoreAtSession: s.motorScoreAtSession ?? patient?.motorAssessmentScore ?? null,
            validReps: s.completedReps,
            compensationsCount: s.compensationsCount ?? 0,
            facilityName: s.facilityName || 'Dr.Tech.Care Clinic',
            recordedByPtName: s.recordedByPtName || 'กภ. ประจำคลินิก',
            clinicalNotes: s.aiFeedback,
          });
        }
      }

      const history = Array.from(byId.values()).sort(
        (a, b) => new Date(b.sessionDate).getTime() - new Date(a.sessionDate).getTime(),
      );
      return jsonResponse({ history });
    }

    if (pathname === '/api/ehr/lookup' && method === 'GET') {
      const err = requireAuth(authUser, ['super_admin', 'pt']);
      if (err) return err;
      const code = (reqUrl.searchParams.get('code') ?? '').trim().toUpperCase();
      if (!code) return jsonResponse({ error: 'VALIDATION_ERROR' }, 400);
      const matched = state.patients.find(
        (p) =>
          (p.universalHealthLinkCode ?? '').toUpperCase() === code ||
          p.hn.toUpperCase() === code ||
          p.id.toUpperCase() === code,
      );
      if (!matched) {
        return jsonResponse({ ehrPackage: null }, 200);
      }
      const hist = (state.rehab_session_history ?? [])
        .filter((h) => h.patientId === matched.id)
        .sort((a, b) => new Date(b.sessionDate).getTime() - new Date(a.sessionDate).getTime());
      const ehrPackage: UniversalEhrPackage = {
        version: '1.0',
        exportedAt: new Date().toISOString(),
        universalHealthLinkCode: matched.universalHealthLinkCode ?? generateUniversalLinkCode(matched.id),
        facilityName: 'Dr.Tech.Care Main Clinic',
        patientProfile: {
          hn: matched.hn,
          fullName: matched.fullName,
          age: matched.age,
          gender: matched.gender,
          diagnosis: matched.diagnosis,
          careGroup: matched.careGroup,
          affectedSide: matched.affectedSide,
          motorAssessmentScore: matched.motorAssessmentScore,
          adlDressingScore: matched.adlDressingScore,
          maxSafeRomDeg: matched.maxSafeRomDeg,
        },
        sessionHistory: hist,
      };
      return jsonResponse({ ehrPackage });
    }

    const linkEhrMatch = pathname.match(/^\/api\/patients\/([^/]+)\/link-ehr$/);
    if (linkEhrMatch && method === 'POST') {
      const err = requireAuth(authUser, ['super_admin', 'pt']);
      if (err) return err;
      const patient = state.patients.find((p) => p.id === linkEhrMatch[1]);
      if (!patient) return jsonResponse({ error: 'PATIENT_NOT_FOUND' }, 404);
      const body = await readJsonBody<{ linkCode?: string; ehrPackage?: UniversalEhrPackage }>(request);
      if (!body?.linkCode && !body?.ehrPackage) {
        return jsonResponse({ error: 'VALIDATION_ERROR' }, 400);
      }

      let pkg: UniversalEhrPackage | null = body.ehrPackage ?? null;
      if (!pkg && body.linkCode) {
        const cleanCode = body.linkCode.trim().toUpperCase();
        const sourcePatient = state.patients.find(
          (p) =>
            (p.universalHealthLinkCode ?? '').toUpperCase() === cleanCode ||
            p.hn.toUpperCase() === cleanCode,
        );
        if (!sourcePatient) {
          return jsonResponse({ error: 'EHR_LINK_CODE_NOT_FOUND' }, 404);
        }
        const sourceHistory = (state.rehab_session_history ?? []).filter(
          (h) => h.patientId === sourcePatient.id,
        );
        pkg = {
          version: '1.0',
          exportedAt: new Date().toISOString(),
          universalHealthLinkCode:
            sourcePatient.universalHealthLinkCode ?? generateUniversalLinkCode(sourcePatient.id),
          facilityName: 'External Partner Facility',
          patientProfile: {
            hn: sourcePatient.hn,
            fullName: sourcePatient.fullName,
            age: sourcePatient.age,
            gender: sourcePatient.gender,
            diagnosis: sourcePatient.diagnosis,
            careGroup: sourcePatient.careGroup,
            affectedSide: sourcePatient.affectedSide,
            motorAssessmentScore: sourcePatient.motorAssessmentScore,
            adlDressingScore: sourcePatient.adlDressingScore,
            maxSafeRomDeg: sourcePatient.maxSafeRomDeg,
          },
          sessionHistory: sourceHistory,
        };
      }

      if (!pkg) return jsonResponse({ error: 'VALIDATION_ERROR' }, 400);

      // Update Elderly clinical profile defaults if missing or provided externally
      if (pkg.patientProfile.careGroup && (!patient.careGroup || patient.careGroup === 'ELDERLY_GENERAL')) {
        patient.careGroup = pkg.patientProfile.careGroup;
      }
      if (pkg.patientProfile.affectedSide && (!patient.affectedSide || patient.affectedSide === 'NONE')) {
        patient.affectedSide = pkg.patientProfile.affectedSide;
      }
      if (typeof pkg.patientProfile.motorAssessmentScore === 'number') {
        patient.motorAssessmentScore = pkg.patientProfile.motorAssessmentScore;
      }
      if (typeof pkg.patientProfile.maxSafeRomDeg === 'number') {
        patient.maxSafeRomDeg = pkg.patientProfile.maxSafeRomDeg;
      }
      if (!patient.universalHealthLinkCode) {
        patient.universalHealthLinkCode = generateUniversalLinkCode(patient.id);
      }

      const existingIds = new Set(
        (state.rehab_session_history ?? [])
          .filter((h) => h.patientId === patient.id)
          .map((h) => `${h.exerciseCode}|${h.sessionDate}|${h.achievedMaxRomDeg}`),
      );
      const importedRows: RehabSessionHistoryEntry[] = [];
      for (const item of pkg.sessionHistory ?? []) {
        const sig = `${item.exerciseCode}|${item.sessionDate}|${item.achievedMaxRomDeg}`;
        if (existingIds.has(sig)) continue;
        existingIds.add(sig);
        const imported: RehabSessionHistoryEntry = {
          ...item,
          id: newRecordId(Boolean(supabase), 'hist'),
          patientId: patient.id,
          hn: patient.hn,
          facilityName: item.facilityName || pkg.facilityName || 'External Linked Clinic',
          clinicalNotes: item.clinicalNotes
            ? `[Linked from ${pkg.universalHealthLinkCode}] ${item.clinicalNotes}`
            : `[Linked from ${pkg.universalHealthLinkCode}]`,
        };
        importedRows.push(imported);
      }

      state.rehab_session_history = state.rehab_session_history ?? [];
      state.rehab_session_history.unshift(...importedRows);
      patient.rehabSessionHistory = [
        ...importedRows,
        ...(patient.rehabSessionHistory ?? []),
      ].slice(0, 150);

      await persistToSupabase(supabase, async (db) => {
        if (importedRows.length > 0) {
          try {
            await db.from('rehab_session_history').insert(
              importedRows.map((h) => ({
                id: h.id,
                patient_id: h.patientId,
                hn: h.hn,
                session_date: h.sessionDate,
                exercise_code: h.exerciseCode,
                exercise_name: h.exerciseName,
                joint_name: h.jointName,
                body_side: h.bodySide,
                baseline_rom_deg: h.baselineRomDeg,
                achieved_max_rom_deg: h.achievedMaxRomDeg,
                rom_delta_deg: h.romDeltaDeg,
                motor_score_at_session: h.motorScoreAtSession ?? null,
                valid_reps: h.validReps,
                compensations_count: h.compensationsCount,
                facility_name: h.facilityName,
                recorded_by_pt_id: h.recordedByPtId ?? null,
                recorded_by_pt_name: h.recordedByPtName ?? null,
                clinical_notes: h.clinicalNotes ?? null,
              })),
            );
          } catch {
            // Fallback already stored inside patient.history JSONB
          }
        }
        const safeEhrHistory = await preserveExistingHistoryBiometricsIfEmpty(
          db,
          patient,
          buildPatientHistoryPayload(patient),
        );
        await writePatientRowWithFramesFallback(
          db,
          'update',
          {
            care_group: patient.careGroup ?? 'ELDERLY_GENERAL',
            affected_side: patient.affectedSide ?? 'NONE',
            motor_assessment_score: patient.motorAssessmentScore ?? 3,
            max_safe_rom_deg: patient.maxSafeRomDeg ?? 150,
            universal_health_link_code: patient.universalHealthLinkCode,
            face_biometric_status:
              safeEhrHistory.faceBiometricStatus === 'VERIFIED'
                ? 'VERIFIED'
                : resolveProtectedBiometricStatus(patient),
            face_frames_count: Math.max(
              patient.faceFramesCount ?? 0,
              Number(safeEhrHistory.faceFramesCount ?? 0),
            ),
            history: safeEhrHistory,
            updated_at: new Date().toISOString(),
          },
          patient.id,
        );
      });

      recordAudit({
        eventType: 'PATIENT_EHR_LINKED',
        actorRole: authUser!.role,
        actorId: authUser!.id,
        actorName: authUser!.fullName,
        ipAddress: clientIp,
        deviceId: clientDeviceId,
        targetId: patient.id,
        detail: `Linked EHR (${pkg.universalHealthLinkCode}) importing ${importedRows.length} session history entries`,
      });

      const mergedForPatient = (state.rehab_session_history ?? [])
        .filter((h) => h.patientId === patient.id)
        .sort((a, b) => new Date(b.sessionDate).getTime() - new Date(a.sessionDate).getTime());
      return jsonResponse({ patient, importedCount: importedRows.length, history: mergedForPatient });
    }

    if (pathname === '/api/biomechanics/evaluate' && method === 'POST') {
      const body = await readJsonBody<
        BiomechanicsEvaluationPacket & { counterState?: RepCounterState }
      >(request);
      if (!body?.auth_status || !body?.spatial_framing || !body?.exercise_prescription || !body?.live_telemetry) {
        return jsonResponse({ error: 'VALIDATION_ERROR' }, 400);
      }
      const { counterState, ...packet } = body;
      const { decision } = evaluateClinicalBiomechanicsPacket(
        packet,
        counterState ?? { valid_reps: 0, invalid_reps: 0, hold_elapsed_sec: 0 },
      );

      if (decision.kiosk_state === 'EMERGENCY_HALT') {
        recordAudit({
          eventType: 'BIOMECHANICS_EMERGENCY_HALT',
          actorRole: authUser?.role ?? 'patient_kiosk',
          actorId: packet.auth_status.patient_id ?? authUser?.id ?? clientDeviceId,
          actorName: authUser?.fullName ?? 'Kiosk Biomechanics AI Agent',
          ipAddress: clientIp,
          deviceId: clientDeviceId,
          detail: `Emergency halt during ${packet.exercise_prescription.exercise_name ?? packet.exercise_prescription.exercise_id ?? 'rehab'}: ${decision.tts_voice_th}`,
        });
      }

      return jsonResponse(decision);
    }

    if (pathname === '/api/reports' && method === 'GET') {
      const err = requireAuth(authUser);
      if (err) return err;
      const actor = authUser!;
      let list = state.treatment_reports;
      if (actor.role === 'patient') {
        list = list.filter((r) => r.patientId === actor.patientId);
      } else if (actor.role === 'pt') {
        const allowed = new Set(
          state.patients
            .filter((p) => p.assignedPtId === actor.id || p.delegatedToPtId === actor.id)
            .map((p) => p.id),
        );
        list = list.filter((r) => allowed.has(r.patientId));
      }
      return jsonResponse({ reports: list });
    }

    if (pathname === '/api/reports' && method === 'POST') {
      const err = requireAuth(authUser, ['super_admin', 'pt']);
      if (err) return err;
      const body = await readJsonBody<{
        patientId?: string;
        summary?: string;
        aiRecommendation?: string;
        scoreSummary?: string;
      }>(request);
      if (!body?.patientId || !body?.summary) {
        return jsonResponse({ error: 'VALIDATION_ERROR' }, 400);
      }
      const now = new Date().toISOString();
      const report: TreatmentReportRecord = {
        id: newRecordId(Boolean(supabase), 'rep'),
        patientId: body.patientId,
        ptId: authUser!.id,
        ptName: authUser!.fullName,
        summary: body.summary,
        aiRecommendation: body.aiRecommendation ?? 'Continue daily cognitive & guided rehab routine.',
        scoreSummary: body.scoreSummary ?? 'Stable progress',
        createdAt: now,
        updatedAt: now,
      };
      state.treatment_reports.unshift(report);
      await persistToSupabase(supabase, (db) =>
        db.from('treatment_reports').insert({
          id: report.id,
          patient_id: toSafeUuidOrNull(report.patientId) ?? report.patientId,
          pt_id: toSafeUuidOrNull(report.ptId, state.users) ?? report.ptId,
          pt_name: report.ptName,
          summary: report.summary,
          ai_recommendation: report.aiRecommendation,
          score_summary: report.scoreSummary,
        }),
      );
      return jsonResponse({ report }, 201);
    }

    const reportMatch = pathname.match(/^\/api\/reports\/([^/]+)$/);
    if (reportMatch && method === 'PUT') {
      const err = requireAuth(authUser, ['super_admin', 'pt']);
      if (err) return err;
      const rep = state.treatment_reports.find((r) => r.id === reportMatch[1]);
      if (!rep) return jsonResponse({ error: 'REPORT_NOT_FOUND' }, 404);
      const body = (await readJsonBody<Partial<TreatmentReportRecord>>(request)) ?? {};
      if (body.summary) rep.summary = String(body.summary);
      if (body.aiRecommendation) rep.aiRecommendation = String(body.aiRecommendation);
      if (body.scoreSummary) rep.scoreSummary = String(body.scoreSummary);
      rep.updatedAt = new Date().toISOString();
      await persistToSupabase(supabase, (db) =>
        db
          .from('treatment_reports')
          .update({
            summary: rep.summary,
            ai_recommendation: rep.aiRecommendation,
            score_summary: rep.scoreSummary,
            updated_at: rep.updatedAt,
          })
          .eq('id', rep.id),
      );
      return jsonResponse({ report: rep });
    }

    // ========================
    // 6. EXERCISES & MODPACKS
    // ========================
    if (pathname === '/api/exercises' && method === 'GET') {
      const merged = mergeDuplicateSideExercises(state.exercises);
      return jsonResponse({
        exercises: merged.map((ex) => ({
          ...ex,
          createdBy: (ex as { createdBy?: string }).createdBy ?? 'system',
        })),
      });
    }

    if (pathname === '/api/exercises/sync-elderly-library' && method === 'POST') {
      const err = requireAuth(authUser, ['super_admin', 'pt']);
      if (err) return err;

      const beforeCount = state.exercises.length;
      const customRemaining = state.exercises.filter(
        (ex) => !isDeprecatedExerciseRecord(ex) && !CLINICAL_EXERCISES.some((c) => c.id === ex.id || c.code === ex.code),
      );
      const canonical = CLINICAL_EXERCISES.map((ex) => ({
        ...ex,
        createdBy: 'system',
      }));
      state.exercises = [...canonical, ...customRemaining];
      const purgedCount = Math.max(0, beforeCount - customRemaining.length);

      await persistToSupabase(supabase, async (db) => {
        const legacyIds = Array.from({ length: 40 }, (_, i) => `ex-${String(i + 1).padStart(2, '0')}`);
        await db.from('exercises').delete().in('id', legacyIds);
        await db.from('exercises').delete().in('code', [...DEPRECATED_EXERCISE_CODES]);
        await db.from('exercises').delete().in('category', ['lower_limb', 'balance']);
        await db.from('exercises').upsert(
          stripUnsupportedColumnsForWriteRows(
            'exercises',
            CLINICAL_EXERCISES.map((ex) => ({
              id: ex.id,
              code: ex.code,
              category: ex.category,
              name_i18n: ex.name,
              instruction_i18n: ex.instruction,
              detection_config: ex.detection,
              active: true,
            })),
          ),
          { onConflict: 'id' },
        );
      });

      recordAudit({
        eventType: 'ELDERLY_LIBRARY_SYNCED',
        actorRole: authUser!.role,
        actorId: authUser!.id,
        actorName: authUser!.fullName,
        ipAddress: clientIp,
        deviceId: clientDeviceId,
        detail: `Synchronized ${canonical.length} standardized Elderly & MOPH upper-body exercises (purged=${purgedCount})`,
      });
      return jsonResponse({
        ok: true,
        purgedCount,
        syncedCount: canonical.length,
        exercises: state.exercises,
      });
    }

    if (pathname === '/api/exercises' && method === 'POST') {
      const err = requireAuth(authUser, ['super_admin', 'pt']);
      if (err) return err;
      const body = await readJsonBody<ManagedExerciseRecord>(request);
      if (!body?.code || !body?.name) {
        return jsonResponse({ error: 'VALIDATION_ERROR' }, 400);
      }
      const created: ManagedExerciseRecord = {
        ...body,
        id: body.id || `ex-custom-${Date.now()}`,
        createdBy: authUser!.role === 'super_admin' ? 'system' : authUser!.id,
      };
      state.exercises.push(created);
      await persistToSupabase(supabase, (db) =>
        db.from('exercises').upsert({
          id: created.id,
          code: created.code,
          category: created.category,
          name_i18n: created.name,
          instruction_i18n: created.instruction,
          detection_config: created.detection,
          active: true,
        }),
      );
      recordAudit({
        eventType: 'EXERCISE_CREATED',
        actorRole: authUser!.role,
        actorId: authUser!.id,
        actorName: authUser!.fullName,
        ipAddress: clientIp,
        deviceId: clientDeviceId,
        targetId: created.id,
        detail: `Added exercise ${created.code} (${created.name.th})`,
      });
      return jsonResponse({ exercise: created }, 201);
    }

    const exerciseMatch = pathname.match(/^\/api\/exercises\/([^/]+)$/);
    if (exerciseMatch && method === 'DELETE') {
      const err = requireAuth(authUser, ['super_admin', 'pt']);
      if (err) return err;
      const target = state.exercises.find((e) => e.id === exerciseMatch[1]);
      if (!target) return jsonResponse({ error: 'NOT_FOUND' }, 404);
      if (authUser!.role === 'pt' && target.createdBy !== authUser!.id) {
        return jsonResponse(
          {
            error: 'FORBIDDEN_GLOBAL_LIBRARY',
            message: 'ห้ามลบหรือแก้ไขคลังท่าฝึกส่วนกลางของโรงพยาบาล',
          },
          403,
        );
      }
      state.exercises = state.exercises.filter((e) => e.id !== exerciseMatch[1]);
      await persistToSupabase(supabase, (db) => db.from('exercises').delete().eq('id', exerciseMatch[1]));
      recordAudit({
        eventType: 'EXERCISE_DELETED',
        actorRole: authUser!.role,
        actorId: authUser!.id,
        actorName: authUser!.fullName,
        ipAddress: clientIp,
        deviceId: clientDeviceId,
        targetId: exerciseMatch[1],
        detail: `Deleted exercise ${target.code}`,
      });
      return jsonResponse({ deleted: true });
    }

    if (pathname === '/api/modpacks' && method === 'GET') {
      return jsonResponse({ modpacks: state.modpacks });
    }

    if (pathname === '/api/modpacks' && method === 'POST') {
      const err = requireAuth(authUser, ['super_admin', 'pt']);
      if (err) return err;
      const body = await readJsonBody<{ name?: string; categories?: string[]; questionCount?: number }>(
        request,
      );
      if (!body?.name) return jsonResponse({ error: 'VALIDATION_ERROR' }, 400);
      const created: ModpackRecord = {
        id: `modpack-${Date.now()}`,
        name: body.name,
        categories: body.categories ?? ['food_fruit', 'safety_routine'],
        questionCount: body.questionCount ?? 20,
        createdBy: authUser!.role === 'super_admin' ? 'system' : authUser!.id,
        active: true,
      };
      state.modpacks.push(created);
      await persistToSupabase(supabase, (db) =>
        db.from('modpacks').upsert({
          id: created.id,
          name: created.name,
          categories: created.categories,
          questions: Array.from({ length: created.questionCount }, (_, i) => ({ index: i + 1 })),
          active: true,
        }),
      );
      recordAudit({
        eventType: 'MODPACK_CREATED',
        actorRole: authUser!.role,
        actorId: authUser!.id,
        actorName: authUser!.fullName,
        ipAddress: clientIp,
        deviceId: clientDeviceId,
        targetId: created.id,
        detail: `Created modpack "${created.name}" (${created.questionCount} cards)`,
      });
      return jsonResponse({ modpack: created }, 201);
    }

    const modpackMatch = pathname.match(/^\/api\/modpacks\/([^/]+)$/);
    if (modpackMatch && method === 'DELETE') {
      const err = requireAuth(authUser, ['super_admin', 'pt']);
      if (err) return err;
      const target = state.modpacks.find((m) => m.id === modpackMatch[1]);
      if (!target) return jsonResponse({ error: 'NOT_FOUND' }, 404);
      if (authUser!.role === 'pt' && target.createdBy !== authUser!.id) {
        return jsonResponse(
          {
            error: 'FORBIDDEN_GLOBAL_LIBRARY',
            message: 'ห้ามลบหรือแก้ไขชุดมินิเกมส่วนกลางของโรงพยาบาล',
          },
          403,
        );
      }
      state.modpacks = state.modpacks.filter((m) => m.id !== modpackMatch[1]);
      await persistToSupabase(supabase, (db) => db.from('modpacks').delete().eq('id', modpackMatch[1]));
      recordAudit({
        eventType: 'MODPACK_DELETED',
        actorRole: authUser!.role,
        actorId: authUser!.id,
        actorName: authUser!.fullName,
        ipAddress: clientIp,
        deviceId: clientDeviceId,
        targetId: modpackMatch[1],
        detail: `Deleted modpack "${target.name}"`,
      });
      return jsonResponse({ deleted: true });
    }

    // ========================
    // 7. STAFF CALLS, SECURITY, AUDIT LOGS & SETTINGS
    // ========================
    const isUuid = (val: string | null | undefined): val is string =>
      Boolean(val && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val));

    if (pathname === '/api/staff-calls' && method === 'GET') {
      const err = requireAuth(authUser, ['super_admin', 'pt']);
      if (err) return err;
      if (
        supabase &&
        !isSupabaseCircuitOpen(supabase) &&
        (forceSupabaseProbe ||
          lastStaffCallsHydratedAt === 0 ||
          Date.now() - lastStaffCallsHydratedAt >= 60_000)
      ) {
        const synced = await hydrateStaffCallsOnly(supabase, state, 2000);
        if (synced) {
          lastStaffCallsHydratedAt = Date.now();
        }
      }
      return jsonResponse({ calls: sortNewestFirst(state.staff_calls) });
    }

    if (pathname === '/api/staff-calls' && method === 'POST') {
      const body = await readJsonBody<{ kioskId?: string; patientId?: string | null; reason?: string }>(
        request,
      );
      const cleanReason = body?.reason?.trim();
      if (!cleanReason || cleanReason.length > 240) {
        return jsonResponse({ error: 'VALIDATION_ERROR' }, 400);
      }
      const kioskId = (body?.kioskId || 'KIOSK-OPD-01').trim() || 'KIOSK-OPD-01';
      const rawPatientRef = body?.patientId?.trim() || null;
      const matchedPatient = rawPatientRef
        ? state.patients.find((p) => p.id === rawPatientRef || p.hn === rawPatientRef)
        : undefined;
      const resolvedPatientId = matchedPatient?.id ?? rawPatientRef;
      const dbPatientId = isUuid(resolvedPatientId) ? resolvedPatientId : null;
      const callId = newRecordId(Boolean(supabase), 'call');
      const call: StaffCallRecord = {
        id: callId,
        kioskId,
        patientId: resolvedPatientId,
        reason: cleanReason,
        status: 'open',
        createdAt: new Date().toISOString(),
      };
      state.deleted_staff_call_ids = (state.deleted_staff_call_ids ?? []).filter((id) => id !== call.id);
      state.staff_calls.unshift(call);
      await persistToSupabase(supabase, (db) =>
        db.from('staff_calls').insert({
          id: call.id,
          kiosk_id: call.kioskId,
          patient_id: dbPatientId,
          reason: call.reason,
          status: call.status,
        }),
      );
      recordAudit({
        eventType: 'KIOSK_STAFF_CALL',
        actorRole: authUser ? authUser.role : 'patient_kiosk',
        actorId: authUser ? authUser.id : kioskId,
        actorName: authUser ? authUser.fullName : kioskId,
        ipAddress: clientIp,
        deviceId: clientDeviceId,
        targetId: call.id,
        detail: cleanReason,
      });
      return jsonResponse({ call }, 201);
    }

    const staffCallAckMatch = pathname.match(/^\/api\/staff-calls\/([^/]+)\/acknowledge$/);
    if (staffCallAckMatch && method === 'PATCH') {
      const err = requireAuth(authUser, ['super_admin', 'pt']);
      if (err) return err;
      const callId = decodePathSegment(staffCallAckMatch[1]);
      let target = state.staff_calls.find((c) => c.id === callId);
      if (!target) {
        target = {
          id: callId,
          kioskId: 'KIOSK-OPD-01',
          patientId: null,
          reason: 'คำขอความช่วยเหลือจากตู้ Kiosk',
          status: 'acknowledged',
          createdAt: new Date().toISOString(),
        };
        state.staff_calls.unshift(target);
      }
      target.status = 'acknowledged';
      target.reason = target.reason.replace(/^\[ACKNOWLEDGED\]\s*/, '');
      const ackReason = `[ACKNOWLEDGED] ${target.reason}`;
      if (isUuidString(target.id)) {
        await persistToSupabase(supabase, async (db) => {
          const res = await db
            .from('staff_calls')
            .update({ status: 'acknowledged', reason: target!.reason })
            .eq('id', target!.id);
          if (res?.error) {
            return db.from('staff_calls').update({ status: 'open', reason: ackReason }).eq('id', target!.id);
          }
          return res;
        });
      }
      recordAudit({
        eventType: 'STAFF_CALL_ACKNOWLEDGED',
        actorRole: authUser!.role,
        actorId: authUser!.id,
        actorName: authUser!.fullName,
        ipAddress: clientIp,
        deviceId: clientDeviceId,
        targetId: target.id,
        detail: `Acknowledged Kiosk call from ${target.kioskId}`,
      });
      return jsonResponse({ ok: true, call: target });
    }

    const staffCallResolveMatch = pathname.match(/^\/api\/staff-calls\/([^/]+)\/resolve$/);
    if (staffCallResolveMatch && method === 'PATCH') {
      const err = requireAuth(authUser, ['super_admin', 'pt']);
      if (err) return err;
      const callId = decodePathSegment(staffCallResolveMatch[1]);
      let target = state.staff_calls.find((c) => c.id === callId);
      if (!target) {
        target = {
          id: callId,
          kioskId: 'KIOSK-OPD-01',
          patientId: null,
          reason: 'คำขอความช่วยเหลือจากตู้ Kiosk',
          status: 'resolved',
          createdAt: new Date().toISOString(),
        };
        state.staff_calls.unshift(target);
      }
      target.status = 'resolved';
      target.reason = target.reason.replace(/^\[ACKNOWLEDGED\]\s*/, '');
      if (isUuidString(target.id)) {
        await persistToSupabase(supabase, (db) =>
          db.from('staff_calls').update({ status: 'resolved', reason: target!.reason }).eq('id', target!.id),
        );
      }
      recordAudit({
        eventType: 'STAFF_CALL_RESOLVED',
        actorRole: authUser!.role,
        actorId: authUser!.id,
        actorName: authUser!.fullName,
        ipAddress: clientIp,
        deviceId: clientDeviceId,
        targetId: target.id,
        detail: `Resolved Kiosk call from ${target.kioskId}`,
      });
      return jsonResponse({ ok: true, call: target });
    }

    const staffCallDeleteMatch = pathname.match(/^\/api\/staff-calls\/([^/]+)$/);
    if (staffCallDeleteMatch && method === 'DELETE') {
      const err = requireAuth(authUser, ['super_admin', 'pt']);
      if (err) return err;
      const callId = decodePathSegment(staffCallDeleteMatch[1]);
      state.staff_calls = state.staff_calls.filter((c) => c.id !== callId);
      state.deleted_staff_call_ids = Array.from(new Set([...(state.deleted_staff_call_ids ?? []), callId]));
      if (isUuidString(callId)) {
        await persistToSupabase(supabase, (db) => db.from('staff_calls').delete().eq('id', callId));
      }
      recordAudit({
        eventType: 'STAFF_CALL_DELETED',
        actorRole: authUser!.role,
        actorId: authUser!.id,
        actorName: authUser!.fullName,
        ipAddress: clientIp,
        deviceId: clientDeviceId,
        targetId: callId,
        detail: `Removed staff call record ${callId}`,
      });
      return jsonResponse({ ok: true, deleted: true, id: callId });
    }

    if (pathname === '/api/audit-logs' && method === 'GET') {
      const err = requireAuth(authUser, ['super_admin']);
      if (err) return err;
      return jsonResponse({
        logs: sortNewestFirst(state.audit_logs),
        bannedTargets: sortNewestFirst(state.banned_targets),
        activeSessions: sortNewestFirst(state.active_sessions.filter((s) => !s.revoked)),
      });
    }

    if (pathname === '/api/security/ban' && method === 'POST') {
      const err = requireAuth(authUser, ['super_admin']);
      if (err) return err;
      const body = await readJsonBody<{ targetType?: 'ip' | 'device'; value?: string; reason?: string }>(
        request,
      );
      if ((body?.targetType !== 'ip' && body?.targetType !== 'device') || !body?.value) {
        return jsonResponse({ error: 'VALIDATION_ERROR' }, 400);
      }
      const ban: BannedTargetRecord = {
        id: newRecordId(Boolean(supabase), 'ban'),
        targetType: body.targetType,
        value: body.value.trim(),
        reason: body.reason?.trim() || 'Banned by Hospital Super Admin',
        bannedBy: authUser!.fullName,
        createdAt: new Date().toISOString(),
      };
      state.banned_targets.unshift(ban);
      await persistToSupabase(supabase, (db) =>
        db.from('banned_targets').insert({
          id: ban.id,
          target_type: ban.targetType,
          value: ban.value,
          reason: ban.reason,
          banned_by: ban.bannedBy,
        }),
      );
      recordAudit({
        eventType: 'SECURITY_TARGET_BANNED',
        actorRole: authUser!.role,
        actorId: authUser!.id,
        actorName: authUser!.fullName,
        ipAddress: clientIp,
        deviceId: clientDeviceId,
        detail: `Banned ${body.targetType}: ${body.value}`,
      });
      return jsonResponse({ ban }, 201);
    }

    const banDeleteMatch = pathname.match(/^\/api\/security\/ban\/([^/]+)$/);
    if (banDeleteMatch && method === 'DELETE') {
      const err = requireAuth(authUser, ['super_admin']);
      if (err) return err;
      const banId = decodePathSegment(banDeleteMatch[1]);
      state.deleted_ban_ids = Array.from(new Set([...(state.deleted_ban_ids ?? []), banId]));
      state.banned_targets = state.banned_targets.filter((b) => b.id !== banId);
      if (isUuidString(banId)) {
        await persistToSupabase(supabase, (db) => db.from('banned_targets').delete().eq('id', banId));
      }
      recordAudit({
        eventType: 'SECURITY_TARGET_UNBANNED',
        actorRole: authUser!.role,
        actorId: authUser!.id,
        actorName: authUser!.fullName,
        ipAddress: clientIp,
        deviceId: clientDeviceId,
        targetId: banId,
        detail: `Removed ban ${banId}`,
      });
      return jsonResponse({ ok: true, deleted: true, id: banId });
    }

    if (pathname === '/api/kiosks' && method === 'POST') {
      const err = requireAuth(authUser, ['super_admin']);
      if (err) return err;
      const body = await readJsonBody<{ kioskId?: string; location?: string }>(request);
      if (!body?.kioskId?.trim()) return jsonResponse({ error: 'VALIDATION_ERROR' }, 400);
      const cleanId = body.kioskId.trim().toUpperCase();
      const pairingToken = `KPAIR-${randomHex(3).toUpperCase()}`;
      const kiosk = {
        kioskId: cleanId,
        location: body.location?.trim() || 'OPD Rehab Zone',
        online: true,
        currentState: 'STANDBY',
        pairingToken,
        lastHeartbeatAt: new Date().toISOString(),
      };
      state.kiosks = state.kiosks.filter((k) => k.kioskId !== cleanId);
      state.kiosks.push(kiosk);
      await persistToSupabase(supabase, (db) =>
        db.from('kiosks').upsert({
          kiosk_id: kiosk.kioskId,
          location: kiosk.location,
          online: true,
          current_state: `STANDBY:${pairingToken}`,
          last_heartbeat_at: kiosk.lastHeartbeatAt,
        }),
      );
      recordAudit({
        eventType: 'KIOSK_REGISTERED',
        actorRole: authUser!.role,
        actorId: authUser!.id,
        actorName: authUser!.fullName,
        ipAddress: clientIp,
        deviceId: clientDeviceId,
        targetId: kiosk.kioskId,
        detail: `Registered Kiosk ${kiosk.kioskId} (${kiosk.location})`,
      });
      return jsonResponse({ kiosk }, 201);
    }

    const kioskDeleteMatch = pathname.match(/^\/api\/kiosks\/([^/]+)$/);
    if (kioskDeleteMatch && method === 'DELETE') {
      const err = requireAuth(authUser, ['super_admin']);
      if (err) return err;
      const kid = decodePathSegment(kioskDeleteMatch[1]);
      state.kiosks = state.kiosks.filter((k) => k.kioskId !== kid);
      await persistToSupabase(supabase, (db) => db.from('kiosks').delete().eq('kiosk_id', kid));
      recordAudit({
        eventType: 'KIOSK_REMOVED',
        actorRole: authUser!.role,
        actorId: authUser!.id,
        actorName: authUser!.fullName,
        ipAddress: clientIp,
        deviceId: clientDeviceId,
        targetId: kid,
        detail: `Removed Kiosk ${kid}`,
      });
      return jsonResponse({ ok: true, deleted: true, id: kid });
    }

    const forceLogoutMatch = pathname.match(/^\/api\/security\/force-logout\/([^/]+)$/);
    if (forceLogoutMatch && method === 'POST') {
      const err = requireAuth(authUser, ['super_admin']);
      if (err) return err;
      const user = state.users.find((u) => u.id === forceLogoutMatch[1]);
      if (!user) return jsonResponse({ error: 'USER_NOT_FOUND' }, 404);
      user.forceLoggedOutAt = new Date().toISOString();
      for (const s of state.active_sessions) {
        if (s.userId === user.id) s.revoked = true;
      }
      await persistToSupabase(supabase, async (db) => {
        await db
          .from('staff_users')
          .update({ force_logged_out_at: user.forceLoggedOutAt })
          .eq('id', user.id);
        await db.from('active_sessions').update({ revoked: true }).eq('user_id', user.id);
      });
      recordAudit({
        eventType: 'FORCE_LOGOUT',
        actorRole: authUser!.role,
        actorId: authUser!.id,
        actorName: authUser!.fullName,
        ipAddress: clientIp,
        deviceId: clientDeviceId,
        targetId: user.id,
        detail: `Forced logout for @${user.username}`,
      });
      return jsonResponse({ ok: true });
    }

    if (pathname === '/api/settings' && method === 'GET') {
      return jsonResponse({ settings: state.system_settings, kiosks: state.kiosks });
    }

    if (pathname === '/api/settings' && method === 'PUT') {
      const err = requireAuth(authUser, ['super_admin']);
      if (err) return err;
      const patch = (await readJsonBody<Partial<SystemSettingsRecord>>(request)) ?? {};
      const nextSettings: SystemSettingsRecord = {
        aiFaceScanEnabled:
          typeof patch.aiFaceScanEnabled === 'boolean'
            ? patch.aiFaceScanEnabled
            : state.system_settings.aiFaceScanEnabled,
        aiFaceThreshold:
          typeof patch.aiFaceThreshold === 'number' && Number.isFinite(patch.aiFaceThreshold)
            ? Math.max(0.55, Math.min(0.98, patch.aiFaceThreshold))
            : state.system_settings.aiFaceThreshold,
        aiPoseDetectionEnabled:
          typeof patch.aiPoseDetectionEnabled === 'boolean'
            ? patch.aiPoseDetectionEnabled
            : state.system_settings.aiPoseDetectionEnabled,
        kioskAutoResetSec:
          typeof patch.kioskAutoResetSec === 'number' && Number.isFinite(patch.kioskAutoResetSec)
            ? Math.max(5, Math.min(300, Math.round(patch.kioskAutoResetSec)))
            : state.system_settings.kioskAutoResetSec,
      };
      state.system_settings = nextSettings;
      await persistToSupabase(supabase, (db) =>
        db
          .from('system_settings')
          .upsert({
            id: 1,
            ai_face_scan_enabled: state.system_settings.aiFaceScanEnabled,
            ai_face_threshold: state.system_settings.aiFaceThreshold,
            ai_pose_detection_enabled: state.system_settings.aiPoseDetectionEnabled,
            kiosk_auto_reset_sec: state.system_settings.kioskAutoResetSec,
            updated_at: new Date().toISOString(),
          }),
      );
      recordAudit({
        eventType: 'SYSTEM_SETTINGS_UPDATED',
        actorRole: authUser!.role,
        actorId: authUser!.id,
        actorName: authUser!.fullName,
        ipAddress: clientIp,
        deviceId: clientDeviceId,
        detail: JSON.stringify(state.system_settings),
      });
      return jsonResponse({ settings: state.system_settings });
    }

    return jsonResponse({ error: 'NOT_FOUND', path: pathname }, 404);
  };
}
