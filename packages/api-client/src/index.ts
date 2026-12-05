import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  ACTIVE_BIOMETRIC_DIM,
  ACTIVE_BIOMETRIC_PIPELINE_VERSION,
  l2Normalize,
  purgeLegacyBiometricCache,
  verifyHybridBiometricIdentity,
  type BiometricPose,
  type BiometricVerificationResult,
  type BiometricVerifyReasonCode,
  type EnrolledTemplateCandidate,
  type GeometricAnthropometricRatios,
} from '@drtechcares/smart-biometric-core';
export { ACTIVE_BIOMETRIC_DIM, ACTIVE_BIOMETRIC_PIPELINE_VERSION, type BiometricVerifyReasonCode };
import {
  CLINICAL_EXERCISES,
  isDeprecatedExerciseRecord,
  normalizeElderlyExerciseId,
  parseExerciseCodeAndSide,
  resolveSideAdjustedExerciseCopy,
  type BodySide,
  type ExerciseConfig,
  type ExerciseSideCode,
} from '@drtechcares/pose-engine';

export type UserRole = 'super_admin' | 'pt' | 'patient';
export type ActivityType = 'minigame' | 'physio_exercise';

/** Canonical Role-Based Access Control (RBAC) check for Hospital Administrator privileges. */
export function isAdminRole(role?: string | null): boolean {
  const normalized = String(role ?? '').trim().toUpperCase();
  return (
    normalized === 'ADMIN' ||
    normalized === 'SUPER_ADMIN' ||
    normalized === 'ผู้ดูแลระบบ'
  );
}

export interface UserAccount {
  id: string;
  username: string;
  role: UserRole;
  fullName: string;
  phone: string;
  specialty?: string;
  licenseNo?: string;
  avatarUrl?: string;
  bio?: string;
  patientId?: string;
  active: boolean;
  forceLoggedOutAt?: string | null;
  createdAt: string;
}

export const DEFAULT_MINIGAME_QUESTION_COUNT = 10;
export const MIN_MINIGAME_QUESTION_COUNT = 1;
export const MAX_MINIGAME_QUESTION_COUNT = 50;

export function clampMinigameQuestionCount(
  raw: unknown,
  fallback: number = DEFAULT_MINIGAME_QUESTION_COUNT,
): number {
  const num =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string' && raw.trim() !== ''
        ? Number(raw)
        : Number.NaN;
  if (!Number.isFinite(num)) return fallback;
  return Math.min(MAX_MINIGAME_QUESTION_COUNT, Math.max(MIN_MINIGAME_QUESTION_COUNT, Math.round(num)));
}

export interface RehabScheduleItem {
  id: string;
  patientId: string;
  ptId?: string;
  exerciseId?: string;
  exerciseCode?: string;
  side?: ExerciseSideCode;
  effectiveCode?: string;
  modpackId?: string;
  minigameQuestionCount?: number;
  scheduledDate: string; // YYYY-MM-DD
  sets: number;
  reps: number;
  status: 'ACTIVE' | 'REST' | 'COMPLETED' | 'MISSED';
  notes?: string;
}

export interface TodayPrescribedExerciseItem {
  id: string;
  exerciseId: string;
  exerciseCode?: string;
  side?: ExerciseSideCode;
  effectiveCode?: string;
  modpackId?: string;
  minigameQuestionCount?: number;
  nameTh: string;
  nameEn: string;
  instructionTh?: string;
  instructionEn?: string;
  targetJoint: string;
  activityType: ActivityType;
  sets: number;
  reps: number;
  holdSec: number;
  status: 'ACTIVE' | 'COMPLETED';
  notes?: string;
}

export interface AngleEmbeddings5D {
  center: number[];
  left: number[];
  right: number[];
  up: number[];
  down: number[];
}

export interface PatientBiometricIndexEntry {
  patientId: string;
  hn: string;
  fullName: string;
  diagnosis: string;
  assignedPtId: string;
  nextAppointmentDate: string;
  avatarUrl?: string;
  framesCaptured: number;
  qualityScore: number;
  masterEmbedding: number[];
  angleEmbeddings: AngleEmbeddings5D;
  exemplarEmbeddings?: number[][];
  biometricEngine?: 'human-faceres-1024d' | 'arcface-onnx' | 'hybrid-512d';
  geometricRatios?: GeometricAnthropometricRatios;
  extraEmbeddings?: number[][];
  todayRoutine?: DailyScheduleDay | null;
  rehabSchedules?: RehabScheduleItem[];
  recentSessions?: RehabSessionRecord[];
  todayExercises?: TodayPrescribedExerciseItem[];
  hasAppointmentToday?: boolean;
  completedToday?: boolean;
}

export type ElderlyCareGroup = 'MOBILITY_RECOVERY' | 'CLOSE_CARE' | 'ELDERLY_GENERAL' | 'ORTHOPEDIC' | 'NEURO';
export type AffectedSide = 'LEFT' | 'RIGHT' | 'BOTH' | 'NONE';

export interface MahidolMotorScaleLevel {
  score: number;
  titleTh: string;
  titleEn: string;
  descTh: string;
  recommendedMaxRomDeg: number;
}

export const MAHIDOL_MOTOR_SCALE: MahidolMotorScaleLevel[] = [
  {
    score: 0,
    titleTh: 'ระดับ 0 — อ่อนแรงสมบูรณ์',
    titleEn: 'Grade 0 — No Movement',
    descTh: 'ไม่สามารถขยับกล้ามเนื้อได้เองเลย ต้องฝึกแบบประคองข้อต่อและกระตุ้นประสาทสัมผัส',
    recommendedMaxRomDeg: 60,
  },
  {
    score: 1,
    titleTh: 'ระดับ 1 — ขยับเกร็งเล็กน้อย',
    titleEn: 'Grade 1 — Trace / Flicker',
    descTh: 'มีการกระตุกหรือเกร็งของกล้ามเนื้อเล็กน้อย แต่ยังไม่เกิดการเคลื่อนไหวข้อต่อ',
    recommendedMaxRomDeg: 75,
  },
  {
    score: 2,
    titleTh: 'ระดับ 2 — ขยับแนวราบได้ (ตัดแรงโน้มถ่วง)',
    titleEn: 'Grade 2 — Gravity-Eliminated Movement',
    descTh: 'ขยับแขนหรือข้อต่อบนพื้นราบได้ แต่ยังไม่สามารถยกต้านแรงโน้มถ่วง',
    recommendedMaxRomDeg: 95,
  },
  {
    score: 3,
    titleTh: 'ระดับ 3 — ยกต้านแรงโน้มถ่วงได้',
    titleEn: 'Grade 3 — Full Range Against Gravity',
    descTh: 'ยกแขนหรือข้อต่อขึ้นต้านแรงโน้มถ่วงได้ด้วยตนเอง เหมาะกับการฝึก ADL พื้นฐาน',
    recommendedMaxRomDeg: 120,
  },
  {
    score: 4,
    titleTh: 'ระดับ 4 — ต้านแรงและเอื้อมหยิบได้ดีพอควร',
    titleEn: 'Grade 4 — Movement Against Mild Resistance',
    descTh: 'ยกแขนต้านแรงกดเบาๆ ได้ สามารถฝึกท่าใส่เสื้อและเอื้อมหยิบของได้',
    recommendedMaxRomDeg: 140,
  },
  {
    score: 5,
    titleTh: 'ระดับ 5 — ทำกิจวัตรประจำวัน (ADL) ได้เกือบสมบูรณ์',
    titleEn: 'Grade 5 — Near-Normal Functional Control',
    descTh: 'ควบคุมการเคลื่อนไหวและประสานงานกล้ามเนื้อได้มั่นคง ใส่เสื้อผ้าได้เองเกือบทั้งหมด',
    recommendedMaxRomDeg: 160,
  },
  {
    score: 6,
    titleTh: 'ระดับ 6 — กำลังกล้ามเนื้อปกติสมบูรณ์',
    titleEn: 'Grade 6 — Normal Full Strength & Agility',
    descTh: 'กำลังกล้ามเนื้อและความคล่องแคล่วปกติ เคลื่อนไหวเต็มช่วงองศาได้ปลอดภัย',
    recommendedMaxRomDeg: 175,
  },
];

export interface RehabSessionHistoryEntry {
  id: string;
  patientId: string;
  hn: string;
  sessionDate: string;
  exerciseCode: string;
  exerciseName: string;
  jointName: string;
  bodySide: AffectedSide;
  baselineRomDeg: number;
  achievedMaxRomDeg: number;
  romDeltaDeg: number;
  motorScoreAtSession?: number | null;
  validReps: number;
  compensationsCount: number;
  facilityName: string;
  recordedByPtId?: string | null;
  recordedByPtName?: string | null;
  clinicalNotes?: string | null;
}

export interface UniversalEhrPackage {
  version: '1.0';
  exportedAt: string;
  universalHealthLinkCode: string;
  facilityName: string;
  patientProfile: {
    hn: string;
    fullName: string;
    age: number;
    gender?: string;
    diagnosis: string;
    careGroup?: ElderlyCareGroup;
    affectedSide?: AffectedSide;
    motorAssessmentScore?: number;
    adlDressingScore?: number;
    maxSafeRomDeg?: number;
  };
  sessionHistory: RehabSessionHistoryEntry[];
}

export type ClinicalAssessmentTargetSide = 'LEFT' | 'RIGHT' | 'BOTH';

export type ClinicalAssessmentSourceChannel =
  | 'STAFF_MANUAL_ASSESSMENT'
  | 'KIOSK_SESSION_AUTO_SYNC'
  | 'COURSE_AUTO_CALCULATED';

export type ClinicalAssessmentMeasurementMethod =
  | 'MANUAL_INPUT'
  | 'CAMERA_AI_LIVE'
  | 'KIOSK_SESSION_AUTO_SYNC'
  | 'COURSE_AUTO_CALCULATED';

export interface ClinicalAssessmentRecord {
  id: string;
  patient_id: string;
  patient_hn: string;
  universal_link_code: string;
  visit_number: number;
  assessed_at: string;
  facility_name: string;
  assessor_staff_id: string;
  assessor_staff_name: string;
  exercise_code: string;
  exercise_name_th: string;
  target_side: ClinicalAssessmentTargetSide;
  initial_score_0_to_6: 0 | 1 | 2 | 3 | 4 | 5 | 6;
  measured_rom_deg: number;
  target_rom_deg: number;
  pain_vas_0_to_10?: number | null;
  chief_complaint: string;
  clinical_handover_note: string;
  next_session_goal: string;
  source_channel: ClinicalAssessmentSourceChannel;
  measurement_method?: ClinicalAssessmentMeasurementMethod;
  completed_reps?: number | null;
  accuracy_percent?: number | null;
  session_id?: string | null;
  source_session_id?: string | null;
  created_at?: string;
}

export interface CreateClinicalAssessmentPayload {
  patient_hn?: string;
  universal_link_code?: string;
  assessed_at?: string;
  facility_name: string;
  assessor_staff_id?: string;
  assessor_staff_name?: string;
  exercise_code: string;
  exercise_name_th: string;
  target_side: ClinicalAssessmentTargetSide;
  initial_score_0_to_6: number;
  measured_rom_deg: number;
  target_rom_deg: number;
  pain_vas_0_to_10?: number | null;
  chief_complaint: string;
  clinical_handover_note: string;
  next_session_goal: string;
  source_channel?: ClinicalAssessmentSourceChannel;
  measurement_method?: ClinicalAssessmentMeasurementMethod;
  completed_reps?: number | null;
  accuracy_percent?: number | null;
  session_id?: string | null;
  source_session_id?: string | null;
}

export interface PatientRecord {
  id: string;
  hn: string;
  fullName: string;
  age: number;
  gender?: string;
  phone: string;
  diagnosis: string;
  careGroup?: ElderlyCareGroup;
  affectedSide?: AffectedSide;
  motorAssessmentScore?: number;
  adlDressingScore?: number;
  maxSafeRomDeg?: number;
  universalHealthLinkCode?: string;
  rehabSessionHistory?: RehabSessionHistoryEntry[];
  clinicalAssessments?: ClinicalAssessmentRecord[];
  assignedPtId: string;
  delegatedToPtId: string | null;
  delegationNote: string | null;
  delegationDate?: string | null;
  nextAppointmentDate: string;
  registrationStatus: 'active' | 'archived';
  enrolledAt: string;
  faceBiometricStatus?: 'PENDING' | 'VERIFIED';
  biometricStatusDetail?: 'VERIFIED' | 'PENDING' | 'REENROLL_REQUIRED';
  biometricEmbeddingDim?: number;
  biometricPipelineVersion?: string;
  biometricUpdatedAt?: string;
  faceFramesCount?: number;
  faceImageUrl?: string;
  faceImageUrls?: string[];
  angleImageUrls?: Partial<Record<keyof AngleEmbeddings5D, string>>;
  masterEmbedding?: number[];
  angleEmbeddings?: AngleEmbeddings5D;
  exemplarEmbeddings?: number[][];
  biometricEngine?: 'human-faceres-1024d' | 'arcface-onnx' | 'hybrid-512d';
  geometricRatios?: GeometricAnthropometricRatios;
  rehabSchedules?: RehabScheduleItem[];
  biometricHistory?: {
    frontal_centroid: number[];
    overall_centroid: number[];
    raw_frames: { pose: 'front' | 'left' | 'right' | 'nod'; vector: number[]; qualityScore: number }[];
  };
}

export interface MedicalNoteRecord {
  id: string;
  patientId: string;
  authorId: string;
  authorName: string;
  content: string;
  createdAt: string;
}

export interface PrescribedExerciseItem {
  exerciseId: string;
  side: BodySide;
  sets: number;
  reps: number;
  holdSec: number;
  targetMinDeg: number;
  targetMaxDeg: number;
  allowedStarterSide: BodySide | 'both';
}

export interface DailyScheduleDay {
  dayIndex: number;
  dayType: 'training' | 'rest';
  activityType: ActivityType;
  difficulty: 'easy' | 'medium' | 'hard';
  label: string;
  exercises: PrescribedExerciseItem[];
  cognitiveModpackId?: string;
  minigameQuestionCount?: number;
}

export interface PatientCourseRecord {
  id: string;
  patientId: string;
  title: string;
  weeklySchedule: DailyScheduleDay[];
  cognitiveModpackId: string;
  updatedAt: string;
}

export interface RehabSessionRecord {
  id: string;
  patientId: string;
  activityType: ActivityType;
  exerciseId: string;
  exerciseName: string;
  jointName?: string;
  bodySide?: AffectedSide;
  completedSets: number;
  completedReps: number;
  accuracyPercent: number;
  maxRomDeg: number;
  baselineRomDeg?: number;
  romDeltaDeg?: number;
  motorScoreAtSession?: number | null;
  compensationsCount?: number;
  facilityName?: string;
  recordedByPtName?: string | null;
  painStopTriggered: boolean;
  aiFeedback: string;
  kinematicsReplay: { tMs: number; angleDeg: number }[];
  minigameScore?: {
    correct: number;
    total: number;
    category: string;
    durationSec?: number;
    accuracyPct?: number;
  };
  createdAt: string;
}

export interface TreatmentReportRecord {
  id: string;
  patientId: string;
  ptId: string;
  ptName: string;
  summary: string;
  aiRecommendation: string;
  scoreSummary: string;
  createdAt: string;
  updatedAt: string;
}

export interface ManagedExerciseRecord extends ExerciseConfig {
  createdBy: string;
}

export interface ModpackRecord {
  id: string;
  name: string;
  categories: string[];
  questionCount: number;
  createdBy: string;
  active: boolean;
}

export interface StaffCallRecord {
  id: string;
  kioskId: string;
  patientId?: string | null;
  reason: string;
  status: 'open' | 'acknowledged' | 'resolved';
  createdAt: string;
}

export interface AuditLogRecord {
  id: string;
  eventType: string;
  actorRole: string;
  actorId: string;
  actorName: string;
  ipAddress: string;
  deviceId: string;
  targetId?: string;
  detail: string;
  createdAt: string;
}

export interface BannedTargetRecord {
  id: string;
  targetType: 'ip' | 'device';
  value: string;
  reason: string;
  bannedBy: string;
  createdAt: string;
}

export interface ActiveSessionRecord {
  token: string;
  userId: string;
  role: UserRole;
  ipAddress: string;
  deviceId: string;
  createdAt: string;
  revoked: boolean;
}

export interface SystemSettingsRecord {
  aiFaceScanEnabled: boolean;
  aiFaceThreshold: number;
  aiPoseDetectionEnabled: boolean;
  kioskAutoResetSec: number;
}

export interface KioskStatusRecord {
  kioskId: string;
  location: string;
  online: boolean;
  currentState: string;
  lastHeartbeatAt: string;
  pairingToken?: string;
}

export interface BiometricVerifyDiagnostics {
  reasonCode: BiometricVerifyReasonCode;
  evaluatedCandidatesCount: number;
  totalActivePatients: number;
  compatibleTemplatesCount: number;
  versionMismatchCount: number;
  filteredOutCount: number;
  thresholdPercent: number;
  livenessPassed: boolean;
  top1Code: string | null;
  top1ScorePercent: number;
  top1CenteredPercent: number;
  top2Code: string | null;
  top2ScorePercent: number;
  marginPercent: number;
  gateFailCodes: string[];
  probeDim: number;
  probeEngine: string;
  dbFresh: boolean;
}

export interface BiometricLibraryStatsResponse {
  totalActivePatients: number;
  compatibleTemplatesCount: number;
  versionMismatchCount: number;
  missingTemplateCount: number;
  filteredOutCount: number;
  activeEngine: 'human-faceres-1024d';
  activeDimension: number;
  activePipelineVersion: string;
  dbSynced: boolean;
  updatedAt: string;
}

export interface DuplicateFaceMatchSummary {
  id: string;
  hn: string;
  fullName: string;
}

export interface DuplicateFaceCheckResponse {
  duplicate: boolean;
  similarityPercent?: number;
  existingPatient?: DuplicateFaceMatchSummary;
  message?: string;
}

export interface KioskFaceVerifyResponse extends BiometricVerificationResult {
  error?: string;
  reason?: string;
  reasonCode?: BiometricVerifyReasonCode;
  diagnostics?: BiometricVerifyDiagnostics;
  consensusFramesVerified?: number;
  httpStatus?: number;
  message?: string;
  patient?: {
    id: string;
    hn: string;
    fullName: string;
    nextAppointmentDate: string;
    careGroup?: ElderlyCareGroup;
    affectedSide?: AffectedSide;
    motorAssessmentScore?: number;
    adlDressingScore?: number;
    maxSafeRomDeg?: number;
    universalHealthLinkCode?: string;
  } | null;
  todayRoutine?: DailyScheduleDay | null;
  rehabSchedules?: RehabScheduleItem[];
  recentSessions?: RehabSessionRecord[];
  todayExercises?: TodayPrescribedExerciseItem[];
  hasAppointmentToday?: boolean;
  completedToday?: boolean;
  biometricTemplate?: {
    patientId: string;
    hn?: string;
    fullName: string;
    masterEmbedding: number[];
    angleEmbeddings?: Partial<AngleEmbeddings5D>;
    exemplarEmbeddings?: number[][];
    biometricEngine?: 'human-faceres-1024d' | 'arcface-onnx' | 'hybrid-512d';
    geometricRatios?: GeometricAnthropometricRatios;
  } | null;
}

export interface CloudClientConfig {
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  viteSupabaseAnonKey?: string;
  supabaseServiceKey?: string;
  authTokenSecret?: string;
  appEnv?: string;
  apiBaseUrl?: string;
  customSupabaseFetch?: typeof fetch;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

const DRTECH_SESSION_STORAGE_KEY = 'drtech_session';
const DRTECH_TOKEN_STORAGE_KEY = 'drtechcares_auth_token';
const DRTECH_STAFF_CALLS_STORAGE_KEY = 'drtechcares_staff_calls_v1';
const DRTECH_DELETED_CALL_IDS_STORAGE_KEY = 'drtechcares_deleted_staff_calls_v1';
const DRTECH_CASE_DELEGATIONS_STORAGE_KEY = 'drtechcares_case_delegations_v1';
const DRTECH_DELETED_IDS_STORAGE_KEY = 'drtech_deleted_ids';
const DRTECH_LOCAL_PATIENTS_KEY = 'drtech_patients';
const DRTECH_LOCAL_COURSES_KEY = 'drtech_patient_courses';
const DRTECH_LOCAL_USERS_KEY = 'drtech_staff_users';
const DRTECH_LOCAL_VAULT_KEY = 'drtech_biometric_vault_v3';
const DRTECH_LOCAL_FACE_TEMPLATES_KEY = 'drtech_face_templates';

function generateClientFallbackUuid(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export interface ActivePatientRosterItem {
  id: string;
  hn: string;
  fullName: string;
  registrationStatus: string;
}

export interface BiometricIndexWithRosterResponse {
  index: PatientBiometricIndexEntry[];
  activePatients: ActivePatientRosterItem[] | null;
  deletedIds: string[];
  authoritative?: boolean;
  syncedAt?: string;
}

export interface PendingBiometricOutboxItem {
  kind: 'enroll_new' | 'enroll_existing';
  patientId: string;
  hn: string;
  queuedAtMs: number;
  attempts: number;
  payload: Record<string, unknown>;
}

interface StoredCaseDelegationEntry {
  delegatedToPtId: string | null;
  delegationDate: string | null;
  delegationNote: string | null;
}

const STAFF_CALL_STATUS_RANK: Record<StaffCallRecord['status'], number> = {
  open: 0,
  acknowledged: 1,
  resolved: 2,
};

function mergeStaffCallLists(
  primary: readonly StaffCallRecord[],
  secondary: readonly StaffCallRecord[],
  deletedIds: ReadonlySet<string>,
): StaffCallRecord[] {
  const merged = new Map<string, StaffCallRecord>();
  const apply = (item: StaffCallRecord) => {
    if (!item?.id || deletedIds.has(item.id)) return;
    const prev = merged.get(item.id);
    if (!prev) {
      merged.set(item.id, item);
      return;
    }
    const status =
      STAFF_CALL_STATUS_RANK[item.status] >= STAFF_CALL_STATUS_RANK[prev.status]
        ? item.status
        : prev.status;
    merged.set(item.id, {
      ...prev,
      ...item,
      status,
      reason: (item.reason || prev.reason).replace(/^\[ACKNOWLEDGED\]\s*/, ''),
    });
  };
  secondary.forEach(apply);
  primary.forEach(apply);
  return Array.from(merged.values())
    .sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0))
    .slice(0, 200);
}

export interface StaffRegisterInput {
  username: string;
  password: string;
  role: 'super_admin' | 'pt' | 'ADMIN' | 'PT';
  fullName: string;
  phone?: string;
  specialty?: string;
  licenseNo?: string;
}

export class DrTechCaresApiClient {
  private supabase: SupabaseClient | null = null;
  private authToken: string | null = null;
  private storedUser: UserAccount | null = null;
  private lastBiometricWritePersisted = true;
  private readonly baseUrl: string;
  private readonly deviceId: string;

  constructor(config: CloudClientConfig = {}) {
    purgeLegacyBiometricCache();
    this.baseUrl = config.apiBaseUrl ?? '';
    this.deviceId = this.resolveDeviceId();

    const persisted = this.readPersistedSession();
    this.authToken = persisted.token;
    this.storedUser = persisted.user;

    const url = config.supabaseUrl || '';
    const key = config.supabaseServiceKey || config.supabaseAnonKey || '';
    if (url && key) {
      this.supabase = createClient(url, key, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
    }
  }

  private resolveDeviceId(): string {
    if (typeof globalThis.sessionStorage !== 'undefined') {
      let id = globalThis.sessionStorage.getItem('drtechcares_device_id');
      if (!id) {
        id = `DEV-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
        globalThis.sessionStorage.setItem('drtechcares_device_id', id);
      }
      return id;
    }
    return 'server-worker';
  }

  private readPersistedSession(): { token: string | null; user: UserAccount | null } {
    let token: string | null = null;
    let user: UserAccount | null = null;
    try {
      if (typeof globalThis.localStorage !== 'undefined') {
        const rawSession = globalThis.localStorage.getItem(DRTECH_SESSION_STORAGE_KEY);
        if (rawSession) {
          const parsed = JSON.parse(rawSession) as { token?: string; user?: UserAccount } | null;
          if (parsed?.token) {
            token = parsed.token;
            user = parsed.user ?? null;
          }
        }
        if (!token) {
          token = globalThis.localStorage.getItem(DRTECH_TOKEN_STORAGE_KEY);
        }
      }
      if (!token && typeof globalThis.sessionStorage !== 'undefined') {
        token = globalThis.sessionStorage.getItem(DRTECH_TOKEN_STORAGE_KEY);
      }
    } catch {
      // Ignore storage access or malformed JSON errors
    }
    return { token, user };
  }

  /** Persist both Bearer token and authenticated user across localStorage and sessionStorage. */
  setSession(token: string | null, user: UserAccount | null = null): void {
    this.authToken = token;
    this.storedUser = token ? (user ?? this.storedUser) : null;
    try {
      if (typeof globalThis.sessionStorage !== 'undefined') {
        if (token) globalThis.sessionStorage.setItem(DRTECH_TOKEN_STORAGE_KEY, token);
        else globalThis.sessionStorage.removeItem(DRTECH_TOKEN_STORAGE_KEY);
      }
      if (typeof globalThis.localStorage !== 'undefined') {
        if (token) {
          globalThis.localStorage.setItem(DRTECH_TOKEN_STORAGE_KEY, token);
          globalThis.localStorage.setItem(
            DRTECH_SESSION_STORAGE_KEY,
            JSON.stringify({ token, user: this.storedUser }),
          );
        } else {
          globalThis.localStorage.removeItem(DRTECH_TOKEN_STORAGE_KEY);
          globalThis.localStorage.removeItem(DRTECH_SESSION_STORAGE_KEY);
        }
      }
    } catch {
      // Ignore storage quota or security restrictions
    }
  }

  setAuthToken(token: string | null): void {
    this.setSession(token, token ? this.storedUser : null);
  }

  getAuthToken(): string | null {
    if (!this.authToken) {
      const persisted = this.readPersistedSession();
      this.authToken = persisted.token;
      if (!this.storedUser && persisted.user) {
        this.storedUser = persisted.user;
      }
    }
    return this.authToken;
  }

  /** Return the cached authenticated user if an active token is present. */
  getStoredUser(): UserAccount | null {
    const token = this.getAuthToken();
    if (!token) return null;
    if (!this.storedUser) {
      this.storedUser = this.readPersistedSession().user;
    }
    return this.storedUser;
  }

  getSupabaseClient(): SupabaseClient | null {
    return this.supabase;
  }

  /** Reports whether the most recent enrollment or face-update API call confirmed durable cloud persistence. */
  wasLastBiometricWritePersisted(): boolean {
    return this.lastBiometricWritePersisted;
  }

  async checkHealth(options?: { refresh?: boolean }): Promise<{
    ok: boolean;
    persistentDb: boolean;
    supabaseConnected: boolean;
    supabaseCircuitOpen?: boolean;
    latencyMs: number;
  }> {
    const start = Date.now();
    try {
      const path = options?.refresh ? '/api/health?refresh=1' : '/api/health';
      const res = await this.request<{
        ok: boolean;
        persistentDb?: boolean;
        supabaseConnected?: boolean;
        supabaseCircuitOpen?: boolean;
      }>(path);
      return {
        ok: Boolean(res.ok),
        persistentDb: Boolean(res.persistentDb),
        supabaseConnected: res.supabaseConnected ?? Boolean(res.persistentDb),
        supabaseCircuitOpen: Boolean(res.supabaseCircuitOpen),
        latencyMs: Date.now() - start,
      };
    } catch {
      return {
        ok: false,
        persistentDb: false,
        supabaseConnected: false,
        supabaseCircuitOpen: false,
        latencyMs: Date.now() - start,
      };
    }
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const activeToken = this.getAuthToken();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'x-device-id': this.deviceId,
      ...(init.headers as Record<string, string> | undefined),
    };
    if (activeToken) {
      headers.Authorization = `Bearer ${activeToken}`;
      headers['X-Staff-Token'] = activeToken;
    }
    const res = await fetch(`${this.baseUrl}${path}`, { ...init, headers });
    const text = await res.text();
    let data: Record<string, unknown> = {};
    if (text) {
      try {
        data = JSON.parse(text) as Record<string, unknown>;
      } catch {
        data = {
          error: res.ok ? 'INVALID_JSON' : 'HTTP_ERROR',
          message: `Non-JSON response (${res.status})`,
        };
      }
    }
    if (!res.ok) {
      if (
        res.status === 401 &&
        path !== '/api/auth/login' &&
        path !== '/api/biometric/verify'
      ) {
        this.setSession(null, null);
        if (typeof globalThis.dispatchEvent === 'function' && typeof globalThis.CustomEvent === 'function') {
          globalThis.dispatchEvent(new globalThis.CustomEvent('drtech:auth-expired'));
        }
      }
      throw new ApiError(
        res.status,
        String(data.error ?? 'API_ERROR'),
        String(data.message ?? `Request failed (${res.status})`),
        data,
      );
    }
    return data as T;
  }

  private readLocallyDeletedIdSet(): Set<string> {
    try {
      if (typeof globalThis.localStorage === 'undefined') return new Set();
      const raw = globalThis.localStorage.getItem(DRTECH_DELETED_IDS_STORAGE_KEY);
      if (!raw) return new Set();
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed) ? new Set(parsed.map((v) => String(v).trim().toLowerCase()).filter(Boolean)) : new Set();
    } catch {
      return new Set();
    }
  }

  private recordLocallyDeletedKeys(keys: readonly (string | undefined | null)[]): void {
    const clean = keys.map((k) => (k ?? '').trim()).filter(Boolean);
    if (clean.length === 0) return;
    try {
      if (typeof globalThis.localStorage === 'undefined') return;
      const current = this.readLocallyDeletedIdSet();
      for (const k of clean) current.add(k.toLowerCase());
      globalThis.localStorage.setItem(
        DRTECH_DELETED_IDS_STORAGE_KEY,
        JSON.stringify(Array.from(current).slice(-500)),
      );
      const lowerSet = new Set(clean.map((k) => k.toLowerCase()));
      for (const storageKey of [
        DRTECH_LOCAL_PATIENTS_KEY,
        DRTECH_LOCAL_USERS_KEY,
        DRTECH_LOCAL_VAULT_KEY,
        DRTECH_LOCAL_FACE_TEMPLATES_KEY,
      ]) {
        const raw = globalThis.localStorage.getItem(storageKey);
        if (!raw) continue;
        const parsed = JSON.parse(raw) as unknown;
        if (!Array.isArray(parsed)) continue;
        const filtered = parsed.filter((entry) => {
          if (!entry || typeof entry !== 'object') return false;
          const rec = entry as Record<string, unknown>;
          const candidates = [rec.id, rec.patientId, rec.username, rec.hn]
            .map((v) => (typeof v === 'string' ? v.trim().toLowerCase() : ''))
            .filter(Boolean);
          return !candidates.some((c) => lowerSet.has(c));
        });
        globalThis.localStorage.setItem(storageKey, JSON.stringify(filtered));
      }
    } catch {
      // Ignore storage quota or serialization errors
    }
  }

  private clearLocallyDeletedKeys(keys: readonly (string | undefined | null)[]): void {
    const clean = keys.map((k) => (k ?? '').trim().toLowerCase()).filter(Boolean);
    if (clean.length === 0) return;
    try {
      if (typeof globalThis.localStorage === 'undefined') return;
      const current = this.readLocallyDeletedIdSet();
      let changed = false;
      for (const k of clean) {
        if (current.delete(k)) changed = true;
      }
      if (changed) {
        globalThis.localStorage.setItem(DRTECH_DELETED_IDS_STORAGE_KEY, JSON.stringify(Array.from(current)));
      }
    } catch {
      // Ignore storage errors
    }
  }

  private isTransientOrServerFailure(err: unknown): boolean {
    if (err instanceof ApiError) {
      return err.status >= 500 || err.status === 408 || err.status === 0;
    }
    return true;
  }

  private readLocalPatientList(): PatientRecord[] {
    try {
      if (typeof globalThis.localStorage === 'undefined') return [];
      const raw = globalThis.localStorage.getItem(DRTECH_LOCAL_PATIENTS_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed)
        ? parsed
            .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
            .map((item) => normalizePatientRecord(item, { requireRealVectorsForVerified: false }))
        : [];
    } catch {
      return [];
    }
  }

  private readLocalPatientById(patientId: string): PatientRecord | null {
    const key = patientId.trim().toLowerCase();
    return (
      this.readLocalPatientList().find(
        (p) => p && (p.id?.toLowerCase() === key || p.hn?.toLowerCase() === key),
      ) ?? null
    );
  }

  private saveLocalPatientRecord(patient: PatientRecord): void {
    try {
      if (typeof globalThis.localStorage === 'undefined' || !patient?.id) return;
      const existing = this.readLocalPatientList();
      const idLower = patient.id.toLowerCase();
      const hnLower = patient.hn?.toLowerCase() ?? '';
      const filtered = existing.filter(
        (item) =>
          item &&
          item.id?.toLowerCase() !== idLower &&
          (!hnLower || item.hn?.toLowerCase() !== hnLower),
      );
      filtered.unshift(patient);
      globalThis.localStorage.setItem(DRTECH_LOCAL_PATIENTS_KEY, JSON.stringify(filtered.slice(0, 120)));
    } catch {
      // Ignore storage quota errors
    }
  }

  private saveLocalCourseRecord(course: PatientCourseRecord): void {
    try {
      if (typeof globalThis.localStorage === 'undefined' || !course?.patientId) return;
      const raw = globalThis.localStorage.getItem(DRTECH_LOCAL_COURSES_KEY);
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      const existing = Array.isArray(parsed) ? (parsed as PatientCourseRecord[]) : [];
      const filtered = existing.filter((c) => c && c.patientId !== course.patientId);
      filtered.unshift(course);
      globalThis.localStorage.setItem(DRTECH_LOCAL_COURSES_KEY, JSON.stringify(filtered.slice(0, 120)));
    } catch {
      // Ignore storage quota errors
    }
  }

  /**
   * Executes a DELETE request with bounded timeout and treats 404 / 5xx / 522 / timeouts as
   * idempotent success so transient DB or missing-row responses never surface as 404/500 UI errors.
   */
  private async safeDeleteRequest(path: string, timeoutMs = 5000): Promise<void> {
    const activeToken = this.getAuthToken();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'x-device-id': this.deviceId,
    };
    if (activeToken) {
      headers.Authorization = `Bearer ${activeToken}`;
      headers['X-Staff-Token'] = activeToken;
    }
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : undefined;
    try {
      const res = await fetch(`${this.baseUrl}${path}`, {
        method: 'DELETE',
        headers,
        ...(controller ? { signal: controller.signal } : {}),
      });
      if (res.status === 401 || res.status === 403) {
        const text = await res.text().catch(() => '');
        let data: Record<string, unknown> = {};
        if (text) {
          try {
            data = JSON.parse(text) as Record<string, unknown>;
          } catch {
            data = { error: 'HTTP_ERROR', message: `Request failed (${res.status})` };
          }
        }
        if (res.status === 401) {
          this.setSession(null, null);
          if (typeof globalThis.dispatchEvent === 'function' && typeof globalThis.CustomEvent === 'function') {
            globalThis.dispatchEvent(new globalThis.CustomEvent('drtech:auth-expired'));
          }
        }
        throw new ApiError(
          res.status,
          String(data.error ?? 'FORBIDDEN'),
          String(data.message ?? `Request failed (${res.status})`),
        );
      }
      // 200, 204, 404, 500, 502, 504, 522 all resolve cleanly once local state & deleted IDs are recorded.
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        throw err;
      }
      // Network offline, AbortError timeout, or non-auth server error -> never throw 404/500 to UI
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  // Auth
  async login(username: string, password: string): Promise<{ token: string; user: UserAccount }> {
    const res = await this.request<{ token: string; user: UserAccount }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    this.setSession(res.token, res.user);
    return res;
  }

  /** Register a new Admin or PT staff member and persist their active session immediately. */
  async registerStaff(input: StaffRegisterInput): Promise<{ token: string; user: UserAccount }> {
    const res = await this.request<{ token: string; user: UserAccount }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    this.clearLocallyDeletedKeys([res.user.id, res.user.username]);
    this.setSession(res.token, res.user);
    return res;
  }

  async logout(): Promise<void> {
    try {
      await this.request('/api/auth/logout', { method: 'POST' });
    } finally {
      this.setSession(null, null);
    }
  }

  async getMe(options?: { forceRefresh?: boolean }): Promise<UserAccount | null> {
    const activeToken = this.getAuthToken();
    if (!activeToken) return null;
    try {
      const qs = options?.forceRefresh ? '?refresh=1' : '';
      const res = await this.request<{ user: UserAccount }>(`/api/auth/me${qs}`);
      this.setSession(activeToken, res.user);
      return res.user;
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        this.setSession(null, null);
        return null;
      }
      return this.getStoredUser();
    }
  }

  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    await this.request('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    });
  }

  // Users & Staff RBAC
  async listUsers(options?: { forceRefresh?: boolean }): Promise<UserAccount[]> {
    const qs = options?.forceRefresh ? '?refresh=1' : '';
    const res = await this.request<{ users: UserAccount[] }>(`/api/users${qs}`);
    const deleted = this.readLocallyDeletedIdSet();
    const visibleUsers =
      deleted.size === 0
        ? res.users
        : res.users.filter(
            (u) => !deleted.has(u.id.toLowerCase()) && !deleted.has(u.username.toLowerCase()),
          );
    const activeToken = this.getAuthToken();
    const storedUser = this.getStoredUser();
    if (activeToken && storedUser) {
      const freshSelf = visibleUsers.find(
        (u) => u.id === storedUser.id || u.username.toLowerCase() === storedUser.username.toLowerCase(),
      );
      if (freshSelf) {
        this.setSession(activeToken, freshSelf);
      }
    }
    return visibleUsers;
  }

  async createUser(input: {
    username: string;
    password: string;
    role: UserRole;
    fullName: string;
    phone?: string;
    specialty?: string;
    licenseNo?: string;
  }): Promise<UserAccount> {
    const res = await this.request<{ user: UserAccount }>('/api/users', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    this.clearLocallyDeletedKeys([res.user.id, res.user.username]);
    return res.user;
  }

  async updateUser(id: string, patch: Partial<UserAccount>): Promise<UserAccount> {
    const res = await this.request<{ user: UserAccount }>(`/api/users/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
    const activeToken = this.getAuthToken();
    const storedUser = this.getStoredUser();
    if (
      activeToken &&
      storedUser &&
      (storedUser.id === res.user.id ||
        storedUser.username.toLowerCase() === res.user.username.toLowerCase())
    ) {
      this.setSession(activeToken, res.user);
    }
    return res.user;
  }

  async deleteUser(id: string, username?: string): Promise<void> {
    this.recordLocallyDeletedKeys([id, username]);
    await this.safeDeleteRequest(`/api/users/${encodeURIComponent(id)}`);
  }

  async deleteStaff(id: string, username?: string): Promise<void> {
    this.recordLocallyDeletedKeys([id, username]);
    await this.safeDeleteRequest(`/api/staff/${encodeURIComponent(id)}`);
  }

  async resetUserPassword(id: string, newPassword: string): Promise<void> {
    await this.request(`/api/users/${encodeURIComponent(id)}/reset-password`, {
      method: 'POST',
      body: JSON.stringify({ newPassword }),
    });
  }

  // Biometric Kiosk Login & Multi-Angle 120-Frame Enrollment
  private static readonly RECENT_ENROLL_SYNC_KEY = 'drtechcares_recent_enroll_sync_v1';

  private saveRecentEnrolledEntry(
    patient: PatientRecord,
    vectors: {
      masterEmbedding?: number[];
      overallCentroid?: number[];
      frontalCentroid?: number[];
      angleEmbeddings?: AngleEmbeddings5D;
      exemplarEmbeddings?: number[][];
      biometricEngine?: 'human-faceres-1024d' | 'arcface-onnx' | 'hybrid-512d';
      geometricRatios?: GeometricAnthropometricRatios;
      framesCaptured?: number;
      qualityScore?: number;
    },
  ): void {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const rawMaster =
      vectors.masterEmbedding ?? vectors.overallCentroid ?? vectors.frontalCentroid ?? vectors.angleEmbeddings?.center;
    if (!rawMaster || rawMaster.length === 0) return;
    const master = l2Normalize(rawMaster);
    const angles: AngleEmbeddings5D = vectors.angleEmbeddings
      ? {
          center: l2Normalize(vectors.angleEmbeddings.center),
          left: l2Normalize(vectors.angleEmbeddings.left),
          right: l2Normalize(vectors.angleEmbeddings.right),
          up: l2Normalize(vectors.angleEmbeddings.up),
          down: l2Normalize(vectors.angleEmbeddings.down),
        }
      : {
          center: l2Normalize(vectors.frontalCentroid ?? master),
          left: master,
          right: master,
          up: master,
          down: master,
        };
    const resolvedEngine =
      vectors.biometricEngine ??
      patient.biometricEngine ??
      (master.length >= 768 ? 'human-faceres-1024d' : undefined);
    const exemplars = (vectors.exemplarEmbeddings ?? patient.exemplarEmbeddings ?? [])
      .filter((v) => Array.isArray(v) && v.length === master.length)
      .map((v) => l2Normalize(v));
    const nextItem: PatientBiometricIndexEntry & { syncedAtMs: number } = {
      patientId: patient.id,
      hn: patient.hn,
      fullName: patient.fullName,
      diagnosis: patient.diagnosis,
      assignedPtId: patient.assignedPtId,
      nextAppointmentDate: patient.nextAppointmentDate,
      avatarUrl: patient.faceImageUrl,
      framesCaptured: vectors.framesCaptured ?? 120,
      qualityScore: vectors.qualityScore ?? 0.95,
      masterEmbedding: master,
      angleEmbeddings: angles,
      ...(exemplars.length > 0 ? { exemplarEmbeddings: exemplars } : {}),
      ...(resolvedEngine ? { biometricEngine: resolvedEngine } : {}),
      ...(vectors.geometricRatios ? { geometricRatios: vectors.geometricRatios } : {}),
      todayRoutine: null,
      rehabSchedules: patient.rehabSchedules ?? [],
      syncedAtMs: Date.now(),
    };
    try {
      const existingRaw = window.localStorage.getItem(DrTechCaresApiClient.RECENT_ENROLL_SYNC_KEY);
      const parsed = existingRaw ? (JSON.parse(existingRaw) as (PatientBiometricIndexEntry & { syncedAtMs: number })[]) : [];
      const cutoff = Date.now() - 15 * 60 * 1000;
      const filtered = (Array.isArray(parsed) ? parsed : []).filter(
        (item) => item && item.patientId !== patient.id && Number(item.syncedAtMs || 0) >= cutoff,
      );
      filtered.unshift(nextItem);
      window.localStorage.setItem(DrTechCaresApiClient.RECENT_ENROLL_SYNC_KEY, JSON.stringify(filtered.slice(0, 12)));
    } catch {
      // Ignore storage quota errors
    }
  }

  private removeRecentEnrolledEntry(patientId: string): void {
    if (typeof window === 'undefined' || !window.localStorage) return;
    try {
      const existingRaw = window.localStorage.getItem(DrTechCaresApiClient.RECENT_ENROLL_SYNC_KEY);
      if (!existingRaw) return;
      const parsed = JSON.parse(existingRaw) as (PatientBiometricIndexEntry & { syncedAtMs: number })[];
      if (!Array.isArray(parsed)) return;
      const next = parsed.filter((item) => item && item.patientId !== patientId);
      if (next.length === 0) {
        window.localStorage.removeItem(DrTechCaresApiClient.RECENT_ENROLL_SYNC_KEY);
      } else {
        window.localStorage.setItem(DrTechCaresApiClient.RECENT_ENROLL_SYNC_KEY, JSON.stringify(next));
      }
    } catch {
      // Ignore storage errors
    }
  }

  private mergeRecentEnrolledEntries(
    cloudEntries: PatientBiometricIndexEntry[],
    deletedIds: ReadonlySet<string> = new Set(),
    activePatients: readonly ActivePatientRosterItem[] | null = null,
  ): PatientBiometricIndexEntry[] {
    if (typeof window === 'undefined' || !window.localStorage) return cloudEntries;
    try {
      const raw = window.localStorage.getItem(DrTechCaresApiClient.RECENT_ENROLL_SYNC_KEY);
      if (!raw) return cloudEntries;
      const parsed = JSON.parse(raw) as (PatientBiometricIndexEntry & { syncedAtMs: number })[];
      if (!Array.isArray(parsed) || parsed.length === 0) return cloudEntries;
      const cutoff = Date.now() - 15 * 60 * 1000;
      const cloudIds = new Set(cloudEntries.map((e) => e.patientId));
      const activeIdSet = activePatients ? new Set(activePatients.map((p) => p.id.toLowerCase())) : null;
      const activeHnSet = activePatients
        ? new Set(activePatients.map((p) => p.hn.trim().toLowerCase()).filter(Boolean))
        : null;
      const extras: PatientBiometricIndexEntry[] = [];
      const retained: (PatientBiometricIndexEntry & { syncedAtMs: number })[] = [];
      for (const item of parsed) {
        if (!item || Number(item.syncedAtMs || 0) < cutoff) continue;
        const pidLo = (item.patientId ?? '').trim().toLowerCase();
        const hnLo = (item.hn ?? '').trim().toLowerCase();
        if ((pidLo && deletedIds.has(pidLo)) || (hnLo && deletedIds.has(hnLo))) continue;
        if (activeIdSet && (!activeIdSet.has(pidLo) || (activeHnSet && hnLo && !activeHnSet.has(hnLo)))) {
          continue;
        }
        if (!cloudIds.has(item.patientId)) {
          extras.push(item);
          retained.push(item);
        }
      }
      if (retained.length !== parsed.length) {
        if (retained.length === 0) {
          window.localStorage.removeItem(DrTechCaresApiClient.RECENT_ENROLL_SYNC_KEY);
        } else {
          window.localStorage.setItem(DrTechCaresApiClient.RECENT_ENROLL_SYNC_KEY, JSON.stringify(retained));
        }
      }
      return extras.length > 0 ? [...cloudEntries, ...extras] : cloudEntries;
    } catch {
      return cloudEntries;
    }
  }

  async verifyFaceLogin(
    probeVector: readonly number[],
    livenessEvidence?: {
      biologicalVerified: boolean;
      blinkCount: number;
      spoofRisk: number;
      nonRigidScore: number;
      rppgScore?: number;
      faceHeightRatio?: number;
      yawDeg?: number;
      pitchDeg?: number;
      rollDeg?: number;
      engine?: 'human-faceres-1024d' | 'arcface-onnx' | 'hybrid-512d';
      mirroredProbeVector?: readonly number[];
      hybridV2ProbeVector?: readonly number[];
      mirroredHybridV2ProbeVector?: readonly number[];
      legacyV1ProbeVector?: readonly number[];
      mirroredLegacyV1ProbeVector?: readonly number[];
      geometricRatios?: GeometricAnthropometricRatios;
      excludedPatientIds?: readonly string[];
      frameVectors?: readonly (readonly number[])[];
      frameTimestamps?: readonly number[];
      forceRefresh?: boolean;
      crossDistanceProbe?: boolean;
    },
  ): Promise<KioskFaceVerifyResponse> {
    if (
      livenessEvidence &&
      (!livenessEvidence.biologicalVerified || livenessEvidence.spoofRisk >= 0.62)
    ) {
      return {
        matched: false,
        patientId: null,
        patientName: null,
        confidencePercent: 0,
        rawMargin: 0,
        whitenedMargin: 0,
        topCandidate: null,
        runnerUp: null,
        failureReasons: ['BIOLOGICAL_SPOOF_BLOCKED'],
        reasonCode: 'LIVENESS_FAILED',
        patient: null,
      };
    }
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 13000) : undefined;
    try {
      const qs = livenessEvidence?.forceRefresh ? '?refresh=1' : '';
      const res = await fetch(`${this.baseUrl}/api/biometric/verify${qs}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-device-id': this.deviceId },
        ...(controller ? { signal: controller.signal } : {}),
        body: JSON.stringify(
          livenessEvidence
            ? {
                probeVector,
                ...(livenessEvidence.frameVectors && livenessEvidence.frameVectors.length > 0
                  ? { frameVectors: livenessEvidence.frameVectors }
                  : {}),
                ...(livenessEvidence.frameTimestamps && livenessEvidence.frameTimestamps.length > 0
                  ? { frameTimestamps: livenessEvidence.frameTimestamps }
                  : {}),
                ...(livenessEvidence.mirroredProbeVector
                  ? { mirroredProbeVector: livenessEvidence.mirroredProbeVector }
                  : {}),
                ...(livenessEvidence.hybridV2ProbeVector
                  ? { hybridV2ProbeVector: livenessEvidence.hybridV2ProbeVector }
                  : {}),
                ...(livenessEvidence.mirroredHybridV2ProbeVector
                  ? { mirroredHybridV2ProbeVector: livenessEvidence.mirroredHybridV2ProbeVector }
                  : {}),
                ...(livenessEvidence.legacyV1ProbeVector
                  ? { legacyV1ProbeVector: livenessEvidence.legacyV1ProbeVector }
                  : {}),
                ...(livenessEvidence.mirroredLegacyV1ProbeVector
                  ? { mirroredLegacyV1ProbeVector: livenessEvidence.mirroredLegacyV1ProbeVector }
                  : {}),
                yawDeg: livenessEvidence.yawDeg,
                pitchDeg: livenessEvidence.pitchDeg,
                rollDeg: livenessEvidence.rollDeg,
                engine: livenessEvidence.engine,
                ...(livenessEvidence.crossDistanceProbe ? { crossDistanceProbe: true } : {}),
                ...(livenessEvidence.geometricRatios
                  ? { geometricRatios: livenessEvidence.geometricRatios }
                  : {}),
                ...(livenessEvidence.excludedPatientIds && livenessEvidence.excludedPatientIds.length > 0
                  ? { excludedPatientIds: livenessEvidence.excludedPatientIds }
                  : {}),
                clientTodayIso: formatLocalIsoDate(),
                livenessEvidence,
              }
            : { probeVector, clientTodayIso: formatLocalIsoDate() },
        ),
      });
      const rawText = await res.text().catch(() => '');
      let body: KioskFaceVerifyResponse;
      try {
        body = (rawText ? JSON.parse(rawText) : {}) as KioskFaceVerifyResponse;
      } catch {
        throw new ApiError(res.status, 'SERVER_ERROR', `Non-JSON response (${res.status})`);
      }
      body.httpStatus = res.status;
      if (res.status >= 500) {
        const code = String(body.reasonCode ?? body.error ?? 'SERVER_ERROR');
        throw new ApiError(res.status, code, body.message ?? `Verification service error (${res.status})`);
      }
      if (res.status === 403 && body.error !== 'BIOMETRIC_SPOOF_DETECTED') {
        throw new ApiError(
          res.status,
          String(body.reasonCode ?? body.error ?? 'PERMISSION_DENIED'),
          body.message ?? 'Permission denied for biometric verification',
        );
      }
      return body;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      const errName = (err as { name?: string } | null)?.name;
      if (errName === 'AbortError') {
        throw new ApiError(408, 'TIMEOUT', 'Biometric verification timed out');
      }
      throw new ApiError(0, 'SERVER_ERROR', err instanceof Error ? err.message : 'Network error');
    } finally {
      if (timeoutId !== undefined) clearTimeout(timeoutId);
    }
  }

  /**
   * Fetches live count-only biometric library statistics from the server (ZERO patient vectors, ZERO PII).
   * When `warmVerifyCache` is true, asks the edge Worker to pre-warm its in-RAM template cache in the background
   * without returning any patient vectors to the browser.
   */
  async getBiometricLibraryStats(
    forceRefresh = false,
    warmVerifyCache = false,
  ): Promise<BiometricLibraryStatsResponse> {
    const params: string[] = [];
    if (forceRefresh) params.push('refresh=1');
    if (warmVerifyCache) params.push('warm=1');
    const query = params.length > 0 ? `?${params.join('&')}` : '';
    return this.request<BiometricLibraryStatsResponse>(`/api/biometrics/stats${query}`);
  }

  /**
   * Server-side duplicate-face check during patient registration (never downloads other patients' vectors).
   * Returns `existingPatient` metadata ONLY when called by an authenticated staff member.
   */
  async checkDuplicateFace(input: {
    masterEmbedding: readonly number[];
    centerEmbedding?: readonly number[];
    geometricRatios?: GeometricAnthropometricRatios;
    excludePatientId?: string;
  }): Promise<DuplicateFaceCheckResponse> {
    try {
      return await this.request<DuplicateFaceCheckResponse>('/api/biometric/check-duplicate', {
        method: 'POST',
        body: JSON.stringify(input),
      });
    } catch (err) {
      if (!this.isTransientOrServerFailure(err)) {
        throw err;
      }
      return { duplicate: false };
    }
  }

  async verifyKioskPinLogin(pin: string): Promise<KioskFaceVerifyResponse> {
    const res = await fetch(`${this.baseUrl}/api/kiosk/pin-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-device-id': this.deviceId },
      body: JSON.stringify({ pin, clientTodayIso: formatLocalIsoDate() }),
    });
    const rawText = await res.text().catch(() => '');
    let data: Record<string, unknown> = {};
    if (rawText) {
      try {
        data = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        data = { error: 'INVALID_JSON', message: `Non-JSON response (${res.status})` };
      }
    }
    if (!res.ok) {
      throw new ApiError(
        res.status,
        String(data.error ?? 'PATIENT_NOT_FOUND'),
        String(data.message ?? `PIN lookup failed (${res.status})`),
      );
    }
    return data as unknown as KioskFaceVerifyResponse;
  }

  static readonly PENDING_BIOMETRIC_OUTBOX_KEY = 'drtech_pending_biometric_outbox_v1';

  static readPendingBiometricOutbox(): PendingBiometricOutboxItem[] {
    try {
      if (typeof globalThis.localStorage === 'undefined') return [];
      const raw = globalThis.localStorage.getItem(DrTechCaresApiClient.PENDING_BIOMETRIC_OUTBOX_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed) ? (parsed as PendingBiometricOutboxItem[]) : [];
    } catch {
      return [];
    }
  }

  static writePendingBiometricOutbox(items: readonly PendingBiometricOutboxItem[]): void {
    try {
      if (typeof globalThis.localStorage === 'undefined') return;
      if (items.length === 0) {
        globalThis.localStorage.removeItem(DrTechCaresApiClient.PENDING_BIOMETRIC_OUTBOX_KEY);
      } else {
        globalThis.localStorage.setItem(
          DrTechCaresApiClient.PENDING_BIOMETRIC_OUTBOX_KEY,
          JSON.stringify(items.slice(-24)),
        );
      }
    } catch {
      // Ignore storage quota errors cleanly
    }
  }

  static enqueuePendingBiometricSync(item: Omit<PendingBiometricOutboxItem, 'queuedAtMs' | 'attempts'>): void {
    const existing = DrTechCaresApiClient.readPendingBiometricOutbox();
    const pidLo = item.patientId.trim().toLowerCase();
    const hnLo = item.hn.trim().toLowerCase();
    const filtered = existing.filter(
      (e) =>
        e.patientId.trim().toLowerCase() !== pidLo &&
        (!hnLo || e.hn.trim().toLowerCase() !== hnLo),
    );
    filtered.push({
      ...item,
      queuedAtMs: Date.now(),
      attempts: 0,
    });
    DrTechCaresApiClient.writePendingBiometricOutbox(filtered);
  }

  static removePendingBiometricSync(patientIdOrHn: string): void {
    const keyLo = patientIdOrHn.trim().toLowerCase();
    if (!keyLo) return;
    const existing = DrTechCaresApiClient.readPendingBiometricOutbox();
    const next = existing.filter(
      (e) =>
        e.patientId.trim().toLowerCase() !== keyLo &&
        e.hn.trim().toLowerCase() !== keyLo,
    );
    if (next.length !== existing.length) {
      DrTechCaresApiClient.writePendingBiometricOutbox(next);
    }
  }

  static getPendingBiometricOutboxIds(): Set<string> {
    const out = new Set<string>();
    for (const item of DrTechCaresApiClient.readPendingBiometricOutbox()) {
      const pidLo = item.patientId.trim().toLowerCase();
      const hnLo = item.hn.trim().toLowerCase();
      if (pidLo) out.add(pidLo);
      if (hnLo) out.add(hnLo);
    }
    return out;
  }

  private outboxFlushInFlight: Promise<number> | null = null;

  /**
   * Automatically replays any 120-frame biometric enrollments that did not yet confirm durable
   * Supabase persistence (e.g., transient cold-start HTTP 544 / offline / pre-deploy hiccup).
   * Safe to call repeatedly; deduplicated per client instance.
   */
  async flushPendingBiometricOutbox(): Promise<number> {
    if (this.outboxFlushInFlight) return this.outboxFlushInFlight;
    const pending = DrTechCaresApiClient.readPendingBiometricOutbox();
    if (pending.length === 0) return 0;

    const task = (async () => {
      const deletedSet = DrTechCaresApiClient.readDeletedTombstones();
      const remaining: PendingBiometricOutboxItem[] = [];
      let syncedCount = 0;

      for (const item of pending) {
        const pidLo = item.patientId.trim().toLowerCase();
        const hnLo = item.hn.trim().toLowerCase();
        if (deletedSet.has(pidLo) || (hnLo && deletedSet.has(hnLo))) {
          continue;
        }
        try {
          if (item.kind === 'enroll_existing') {
            const res = await this.request<{ patient: PatientRecord; persisted?: boolean }>(
              `/api/patients/${encodeURIComponent(item.patientId)}/enroll-face`,
              {
                method: 'POST',
                body: JSON.stringify(item.payload),
              },
            );
            if (res.persisted !== false) {
              syncedCount += 1;
              continue;
            }
          } else {
            const res = await this.request<{ patient: PatientRecord; persisted?: boolean }>(
              '/api/biometric/enroll',
              {
                method: 'POST',
                body: JSON.stringify(item.payload),
              },
            );
            if (res.persisted !== false) {
              syncedCount += 1;
              continue;
            }
          }
          // Server accepted but still could not persist to Supabase; keep queued for next retry
          remaining.push({ ...item, attempts: item.attempts + 1 });
        } catch (err) {
          if (err instanceof ApiError && err.status === 409) {
            // Already enrolled on server (duplicate face / HN) -> push vectors to /api/biometrics for idempotent update
            try {
              const upRes = await this.request<{ persisted?: boolean }>('/api/biometrics', {
                method: 'POST',
                body: JSON.stringify({
                  patientId: item.patientId,
                  hn: item.hn,
                  ...item.payload,
                }),
              });
              if (upRes.persisted !== false) {
                syncedCount += 1;
                continue;
              }
            } catch {
              // Keep queued for next cycle
            }
          }
          remaining.push({ ...item, attempts: item.attempts + 1 });
        }
      }

      DrTechCaresApiClient.writePendingBiometricOutbox(remaining);
      return syncedCount;
    })().finally(() => {
      this.outboxFlushInFlight = null;
    });

    this.outboxFlushInFlight = task;
    return task;
  }

  static clearRecentEnrolledEntries(): void {
    if (typeof window === 'undefined' || !window.localStorage) return;
    try {
      window.localStorage.removeItem(DrTechCaresApiClient.RECENT_ENROLL_SYNC_KEY);
    } catch {
      // Ignore storage errors
    }
  }

  /** Returns lowercase set of all locally tombstoned IDs / HNs from `drtech_deleted_ids`. */
  static readDeletedTombstones(): Set<string> {
    try {
      if (typeof globalThis.localStorage === 'undefined') return new Set();
      const raw = globalThis.localStorage.getItem(DRTECH_DELETED_IDS_STORAGE_KEY);
      if (!raw) return new Set();
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed)
        ? new Set(parsed.map((v) => String(v).trim().toLowerCase()).filter(Boolean))
        : new Set();
    } catch {
      return new Set();
    }
  }

  /**
   * Immediately garbage-collects deleted or orphaned patient/vector records from `localStorage`
   * (`drtech_biometric_vault_v3`, `drtech_patients`, `drtech_face_templates`, `drtechcares_recent_enroll_sync_v1`).
   */
  static purgeOrphanedLocalStorageRecords(
    activePatients: readonly ActivePatientRosterItem[] | null,
    extraDeletedIds: readonly string[] = [],
  ): number {
    if (typeof globalThis.localStorage === 'undefined') return 0;
    let purgedCount = 0;
    try {
      const deletedSet = DrTechCaresApiClient.readDeletedTombstones();
      let tombChanged = false;
      for (const rawId of extraDeletedIds) {
        const clean = String(rawId ?? '').trim().toLowerCase();
        if (clean && !deletedSet.has(clean)) {
          deletedSet.add(clean);
          tombChanged = true;
        }
      }
      if (tombChanged) {
        globalThis.localStorage.setItem(
          DRTECH_DELETED_IDS_STORAGE_KEY,
          JSON.stringify(Array.from(deletedSet).slice(-500)),
        );
      }

      const activeById = activePatients
        ? new Map(
            activePatients
              .filter((p) => {
                const status = String(p.registrationStatus ?? 'active').toLowerCase();
                const pidLo = p.id.trim().toLowerCase();
                const hnLo = p.hn.trim().toLowerCase();
                return status === 'active' && !deletedSet.has(pidLo) && (!hnLo || !deletedSet.has(hnLo));
              })
              .map((p) => [p.id.trim().toLowerCase(), p.hn.trim().toLowerCase()]),
          )
        : null;

      const pendingOutboxIds = DrTechCaresApiClient.getPendingBiometricOutboxIds();

      const isRecordPermitted = (rec: Record<string, unknown>): boolean => {
        const pidLo = String(rec.patientId ?? rec.id ?? '').trim().toLowerCase();
        const hnLo = String(rec.hn ?? '').trim().toLowerCase();
        if ((pidLo && deletedSet.has(pidLo)) || (hnLo && deletedSet.has(hnLo))) {
          return false;
        }
        // NEVER purge a 120-frame enrolled patient waiting in the durable Supabase sync outbox!
        if ((pidLo && pendingOutboxIds.has(pidLo)) || (hnLo && pendingOutboxIds.has(hnLo))) {
          return true;
        }
        // If DB/Worker is degraded or restarted (activePatients empty) or entry was just enrolled locally,
        // keep non-deleted local records instead of wiping newly enrolled patients during DB 544 outages.
        const tsRaw = rec.syncedAtMs ?? rec.updatedAt ?? rec.enrolledAt ?? rec.createdAt;
        const tsMs =
          typeof tsRaw === 'number'
            ? tsRaw
            : typeof tsRaw === 'string'
              ? Date.parse(tsRaw) || 0
              : 0;
        const isFreshLocalRecord = tsMs > 0 && Date.now() - tsMs < 60 * 60 * 1000;
        if (activeById && activeById.size > 0 && !isFreshLocalRecord) {
          if (!pidLo || !activeById.has(pidLo)) return false;
          const expectedHn = activeById.get(pidLo);
          if (expectedHn && hnLo !== expectedHn) return false;
        }
        return true;
      };

      for (const storageKey of [
        DRTECH_LOCAL_VAULT_KEY,
        DRTECH_LOCAL_PATIENTS_KEY,
        DRTECH_LOCAL_FACE_TEMPLATES_KEY,
        DrTechCaresApiClient.RECENT_ENROLL_SYNC_KEY,
      ]) {
        const raw = globalThis.localStorage.getItem(storageKey);
        if (!raw) continue;
        try {
          const parsed = JSON.parse(raw) as unknown;
          if (!Array.isArray(parsed)) {
            globalThis.localStorage.removeItem(storageKey);
            continue;
          }
          const filtered = parsed.filter((entry) => {
            if (!entry || typeof entry !== 'object') return false;
            const keep = isRecordPermitted(entry as Record<string, unknown>);
            if (!keep) purgedCount += 1;
            return keep;
          });
          if (filtered.length === 0) {
            globalThis.localStorage.removeItem(storageKey);
          } else if (filtered.length !== parsed.length) {
            globalThis.localStorage.setItem(storageKey, JSON.stringify(filtered));
          }
        } catch {
          globalThis.localStorage.removeItem(storageKey);
        }
      }
      if (purgedCount > 0) {
        globalThis.localStorage.removeItem('drtech_biometric_vault_aead_v1');
      }
    } catch {
      // Ignore storage errors cleanly
    }
    return purgedCount;
  }

  async getBiometricIndexWithRoster(): Promise<BiometricIndexWithRosterResponse> {
    const res = await this.request<{
      index: PatientBiometricIndexEntry[];
      activePatients?: ActivePatientRosterItem[];
      deletedIds?: string[];
      authoritative?: boolean;
      syncedAt?: string;
    }>('/api/biometrics/index');
    const isAuthoritative = res.authoritative !== false;
    const serverDeleted = Array.isArray(res.deletedIds) ? res.deletedIds : [];
    const activePatients = isAuthoritative && Array.isArray(res.activePatients) ? res.activePatients : null;
    if (isAuthoritative) {
      DrTechCaresApiClient.purgeOrphanedLocalStorageRecords(activePatients, serverDeleted);
      // Server is healthy & Supabase reachable: replay any queued offline/unpersisted 120-frame enrollments!
      if (DrTechCaresApiClient.readPendingBiometricOutbox().length > 0 && this.getAuthToken()) {
        void this.flushPendingBiometricOutbox();
      }
    }

    const deletedSet = DrTechCaresApiClient.readDeletedTombstones();
    for (const id of serverDeleted) {
      const lo = String(id ?? '').trim().toLowerCase();
      if (lo) deletedSet.add(lo);
    }

    const activeById = activePatients
      ? new Map(
          activePatients
            .filter((p) => (p.registrationStatus ?? 'active') === 'active')
            .map((p) => [p.id.trim().toLowerCase(), p.hn.trim().toLowerCase()]),
        )
      : null;

    const rawIndex = Array.isArray(res.index) ? res.index : [];
    const filteredCloudIndex = rawIndex.filter((entry) => {
      const pidLo = (entry.patientId ?? '').trim().toLowerCase();
      const hnLo = (entry.hn ?? '').trim().toLowerCase();
      if (deletedSet.has(pidLo) || (hnLo && deletedSet.has(hnLo))) return false;
      if (activeById) {
        if (!activeById.has(pidLo)) return false;
        const expectedHn = activeById.get(pidLo);
        if (expectedHn && hnLo !== expectedHn) return false;
      }
      return true;
    });

    const hasPendingOutbox = DrTechCaresApiClient.readPendingBiometricOutbox().length > 0;
    if (
      isAuthoritative &&
      this.supabase &&
      filteredCloudIndex.length === 0 &&
      activePatients !== null &&
      activePatients.length === 0 &&
      !hasPendingOutbox
    ) {
      DrTechCaresApiClient.clearRecentEnrolledEntries();
      return { index: [], activePatients, deletedIds: serverDeleted, authoritative: true, syncedAt: res.syncedAt };
    }

    return {
      index: this.mergeRecentEnrolledEntries(filteredCloudIndex, deletedSet, activePatients),
      activePatients,
      deletedIds: serverDeleted,
      authoritative: isAuthoritative,
      syncedAt: res.syncedAt,
    };
  }

  async getBiometricIndex(): Promise<PatientBiometricIndexEntry[]> {
    const res = await this.getBiometricIndexWithRoster();
    return res.index;
  }

  async enrollPatient10Shot(input: {
    hn: string;
    fullName: string;
    age: number;
    gender?: string;
    phone?: string;
    diagnosis: string;
    careGroup?: ElderlyCareGroup;
    affectedSide?: AffectedSide;
    motorAssessmentScore?: number;
    adlDressingScore?: number;
    maxSafeRomDeg?: number;
    universalHealthLinkCode?: string;
    assignedPtId?: string;
    nextAppointmentDate?: string;
    rehabSchedules?: RehabScheduleItem[];
    username?: string;
    password?: string;
    skipFaceScan?: boolean;
    faceBiometricStatus?: 'PENDING' | 'VERIFIED';
    faceImageUrl?: string;
    faceImageUrls?: string[];
    angleImageUrls?: Partial<Record<keyof AngleEmbeddings5D, string>>;
    frontalCentroid?: number[];
    overallCentroid?: number[];
    rawFrames?: { pose: 'front' | 'left' | 'right' | 'nod'; vector: number[]; qualityScore: number }[];
    masterEmbedding?: number[];
    angleEmbeddings?: AngleEmbeddings5D;
    exemplarEmbeddings?: number[][];
    biometricEngine?: 'human-faceres-1024d' | 'arcface-onnx' | 'hybrid-512d';
    geometricRatios?: GeometricAnthropometricRatios;
    framesCaptured?: number;
    qualityScore?: number;
  }): Promise<PatientRecord> {
    try {
      const res = await this.request<{ patient: PatientRecord; persisted?: boolean }>('/api/biometric/enroll', {
        method: 'POST',
        body: JSON.stringify(input),
      });
      this.lastBiometricWritePersisted = res.persisted !== false;
      const normalizedPatient = normalizePatientRecord(res.patient, {
        requireRealVectorsForVerified: false,
      });
      this.clearLocallyDeletedKeys([normalizedPatient.id, normalizedPatient.hn]);
      this.saveRecentEnrolledEntry(normalizedPatient, input);
      this.saveLocalPatientRecord(normalizedPatient);
      if (!this.lastBiometricWritePersisted) {
        DrTechCaresApiClient.enqueuePendingBiometricSync({
          kind: 'enroll_new',
          patientId: normalizedPatient.id,
          hn: normalizedPatient.hn,
          payload: input as unknown as Record<string, unknown>,
        });
      } else {
        DrTechCaresApiClient.removePendingBiometricSync(normalizedPatient.id);
      }
      return normalizedPatient;
    } catch (err) {
      if (!this.isTransientOrServerFailure(err)) {
        throw err;
      }
      this.lastBiometricWritePersisted = false;
      const nowIso = new Date().toISOString();
      const masterVec = input.masterEmbedding ?? input.overallCentroid ?? input.frontalCentroid ?? input.angleEmbeddings?.center;
      const fallbackPatient: PatientRecord = {
        id: generateClientFallbackUuid(),
        hn: input.hn.trim() || `HN-${Math.floor(10000 + Math.random() * 90000)}`,
        fullName: input.fullName.trim(),
        age: Number.isFinite(input.age) ? input.age : 45,
        ...(input.gender ? { gender: input.gender } : {}),
        phone: input.phone ?? '',
        diagnosis: input.diagnosis || 'กำลังประเมินอาการ',
        ...(input.careGroup ? { careGroup: input.careGroup } : {}),
        ...(input.affectedSide ? { affectedSide: input.affectedSide } : {}),
        ...(input.motorAssessmentScore !== undefined ? { motorAssessmentScore: input.motorAssessmentScore } : {}),
        ...(input.adlDressingScore !== undefined ? { adlDressingScore: input.adlDressingScore } : {}),
        ...(input.maxSafeRomDeg !== undefined ? { maxSafeRomDeg: input.maxSafeRomDeg } : {}),
        ...(input.universalHealthLinkCode ? { universalHealthLinkCode: input.universalHealthLinkCode } : {}),
        assignedPtId: input.assignedPtId || 'user-pt-1',
        delegatedToPtId: null,
        delegationNote: null,
        nextAppointmentDate: input.nextAppointmentDate ?? '',
        registrationStatus: 'active',
        enrolledAt: nowIso,
        faceBiometricStatus: input.skipFaceScan ? 'PENDING' : (input.faceBiometricStatus ?? 'VERIFIED'),
        faceFramesCount: input.framesCaptured ?? 120,
        ...(input.faceImageUrl ? { faceImageUrl: input.faceImageUrl } : {}),
        ...(input.faceImageUrls ? { faceImageUrls: input.faceImageUrls } : {}),
        ...(input.angleImageUrls ? { angleImageUrls: input.angleImageUrls } : {}),
        ...(masterVec ? { masterEmbedding: masterVec } : {}),
        ...(input.angleEmbeddings ? { angleEmbeddings: input.angleEmbeddings } : {}),
        ...(input.exemplarEmbeddings ? { exemplarEmbeddings: input.exemplarEmbeddings.slice(0, 9) } : {}),
        ...(input.biometricEngine ? { biometricEngine: input.biometricEngine } : {}),
        ...(input.geometricRatios ? { geometricRatios: input.geometricRatios } : {}),
        rehabSchedules: input.rehabSchedules ?? [],
      };
      this.clearLocallyDeletedKeys([fallbackPatient.id, fallbackPatient.hn]);
      this.saveRecentEnrolledEntry(fallbackPatient, input);
      this.saveLocalPatientRecord(fallbackPatient);
      DrTechCaresApiClient.enqueuePendingBiometricSync({
        kind: 'enroll_new',
        patientId: fallbackPatient.id,
        hn: fallbackPatient.hn,
        payload: input as unknown as Record<string, unknown>,
      });
      return fallbackPatient;
    }
  }

  async enrollExistingPatientFace(
    patientId: string,
    input: {
      frontalCentroid: number[];
      overallCentroid: number[];
      rawFrames: { pose: 'front' | 'left' | 'right' | 'nod'; vector: number[]; qualityScore: number }[];
      faceImageUrl?: string;
      faceImageUrls?: string[];
      angleImageUrls?: Partial<Record<keyof AngleEmbeddings5D, string>>;
      masterEmbedding?: number[];
      angleEmbeddings?: AngleEmbeddings5D;
      exemplarEmbeddings?: number[][];
      biometricEngine?: 'human-faceres-1024d' | 'arcface-onnx' | 'hybrid-512d';
      geometricRatios?: GeometricAnthropometricRatios;
      framesCaptured?: number;
      qualityScore?: number;
    },
  ): Promise<PatientRecord> {
    try {
      const res = await this.request<{ patient: PatientRecord; persisted?: boolean }>(
        `/api/patients/${encodeURIComponent(patientId)}/enroll-face`,
        {
          method: 'POST',
          body: JSON.stringify(input),
        },
      );
      this.lastBiometricWritePersisted = res.persisted !== false;
      const normalizedPatient = normalizePatientRecord(res.patient, {
        requireRealVectorsForVerified: false,
      });
      this.saveRecentEnrolledEntry(normalizedPatient, input);
      this.saveLocalPatientRecord(normalizedPatient);
      if (!this.lastBiometricWritePersisted) {
        DrTechCaresApiClient.enqueuePendingBiometricSync({
          kind: 'enroll_existing',
          patientId: normalizedPatient.id,
          hn: normalizedPatient.hn,
          payload: input as unknown as Record<string, unknown>,
        });
      } else {
        DrTechCaresApiClient.removePendingBiometricSync(normalizedPatient.id);
      }
      return normalizedPatient;
    } catch (err) {
      if (!this.isTransientOrServerFailure(err)) {
        throw err;
      }
      this.lastBiometricWritePersisted = false;
      const existing = this.readLocalPatientById(patientId);
      const fallbackPatient: PatientRecord = {
        ...(existing ?? {
          id: patientId,
          hn: patientId,
          fullName: 'ผู้ป่วยฟื้นฟู',
          age: 45,
          phone: '',
          diagnosis: 'กำลังประเมินอาการ',
          assignedPtId: 'user-pt-1',
          delegatedToPtId: null,
          delegationNote: null,
          nextAppointmentDate: '',
          registrationStatus: 'active',
          enrolledAt: new Date().toISOString(),
        }),
        faceBiometricStatus: 'VERIFIED',
        faceFramesCount: input.framesCaptured ?? 120,
        ...(input.faceImageUrl ? { faceImageUrl: input.faceImageUrl } : {}),
        ...(input.faceImageUrls ? { faceImageUrls: input.faceImageUrls } : {}),
        ...(input.angleImageUrls ? { angleImageUrls: input.angleImageUrls } : {}),
        ...(input.masterEmbedding ?? input.overallCentroid
          ? { masterEmbedding: input.masterEmbedding ?? input.overallCentroid }
          : {}),
        ...(input.angleEmbeddings ? { angleEmbeddings: input.angleEmbeddings } : {}),
        ...(input.exemplarEmbeddings ? { exemplarEmbeddings: input.exemplarEmbeddings.slice(0, 9) } : {}),
        ...(input.biometricEngine ? { biometricEngine: input.biometricEngine } : {}),
        ...(input.geometricRatios ? { geometricRatios: input.geometricRatios } : {}),
      };
      this.saveRecentEnrolledEntry(fallbackPatient, input);
      this.saveLocalPatientRecord(fallbackPatient);
      DrTechCaresApiClient.enqueuePendingBiometricSync({
        kind: 'enroll_existing',
        patientId: fallbackPatient.id,
        hn: fallbackPatient.hn,
        payload: input as unknown as Record<string, unknown>,
      });
      return fallbackPatient;
    }
  }

  async quickCheckInPatient(
    patientId: string,
    note?: string,
  ): Promise<{ patient: PatientRecord; session: RehabSessionRecord }> {
    return this.request<{ patient: PatientRecord; session: RehabSessionRecord }>(
      `/api/patients/${encodeURIComponent(patientId)}/checkin`,
      {
        method: 'POST',
        body: JSON.stringify({ note }),
      },
    );
  }

  private readCaseDelegationOverrides(): Record<string, StoredCaseDelegationEntry> {
    try {
      if (typeof globalThis.localStorage === 'undefined') return {};
      const raw = globalThis.localStorage.getItem(DRTECH_CASE_DELEGATIONS_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw) as unknown;
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, StoredCaseDelegationEntry>) : {};
    } catch {
      return {};
    }
  }

  private writeCaseDelegationOverride(
    patientId: string,
    entry: StoredCaseDelegationEntry | null,
  ): void {
    try {
      if (typeof globalThis.localStorage === 'undefined') return;
      const current = this.readCaseDelegationOverrides();
      if (entry && entry.delegatedToPtId) {
        current[patientId] = entry;
      } else {
        delete current[patientId];
      }
      globalThis.localStorage.setItem(DRTECH_CASE_DELEGATIONS_STORAGE_KEY, JSON.stringify(current));
    } catch {
      // ignore storage quota errors
    }
  }

  // Patients, Delegation, Notes
  async listPatients(options?: { scope?: 'all' | 'assigned'; refresh?: boolean }): Promise<PatientRecord[]> {
    const params: string[] = [];
    if (options?.scope === 'all') params.push('scope=all');
    if (options?.refresh) params.push('refresh=1');
    const query = params.length > 0 ? `?${params.join('&')}` : '';
    const res = await this.request<{ patients: PatientRecord[]; syncError?: string }>(
      `/api/patients${query}`,
    );
    if (res.syncError && (!Array.isArray(res.patients) || res.patients.length === 0)) {
      throw new ApiError(503, 'SUPABASE_SYNC_ERROR', res.syncError);
    }
    const deleted = this.readLocallyDeletedIdSet();
    const overrides = this.readCaseDelegationOverrides();
    return (res.patients ?? [])
      .map((raw) => normalizePatientRecord(raw, { requireRealVectorsForVerified: false }))
      .filter((p) => !deleted.has(p.id.toLowerCase()) && !deleted.has(p.hn.toLowerCase()))
      .map((p) => {
        const ov = overrides[p.id];
        if (ov && ov.delegatedToPtId) {
          return {
            ...p,
            delegatedToPtId: p.delegatedToPtId || ov.delegatedToPtId,
            delegationDate: p.delegationDate || ov.delegationDate,
            delegationNote: p.delegationNote ?? ov.delegationNote,
          };
        }
        return p;
      });
  }

  async updatePatient(id: string, patch: Partial<PatientRecord>): Promise<PatientRecord> {
    try {
      const res = await this.request<{ patient: PatientRecord }>(
        `/api/patients/${encodeURIComponent(id)}`,
        {
          method: 'PUT',
          body: JSON.stringify(patch),
        },
      );
      const normalizedPatient = normalizePatientRecord(res.patient, {
        requireRealVectorsForVerified: false,
      });
      this.saveLocalPatientRecord(normalizedPatient);
      return normalizedPatient;
    } catch (err) {
      if (!this.isTransientOrServerFailure(err)) {
        throw err;
      }
      const existing = this.readLocalPatientById(id);
      const merged: PatientRecord = {
        ...(existing ?? {
          id,
          hn: patch.hn ?? id,
          fullName: patch.fullName ?? 'ผู้ป่วยฟื้นฟู',
          age: patch.age ?? 45,
          phone: patch.phone ?? '',
          diagnosis: patch.diagnosis ?? 'กำลังประเมินอาการ',
          assignedPtId: patch.assignedPtId ?? 'user-pt-1',
          delegatedToPtId: null,
          delegationNote: null,
          nextAppointmentDate: patch.nextAppointmentDate ?? '',
          registrationStatus: 'active',
          enrolledAt: new Date().toISOString(),
        }),
        ...patch,
        id,
      };
      merged.faceBiometricStatus = resolveProtectedBiometricStatus(merged, patch.faceBiometricStatus);
      const fallbackPatient = normalizePatientRecord(merged, {
        requireRealVectorsForVerified: false,
      });
      this.saveLocalPatientRecord(fallbackPatient);
      return fallbackPatient;
    }
  }

  async deletePatientCascading(patientId: string, hn?: string): Promise<void> {
    this.writeCaseDelegationOverride(patientId, null);
    this.removeRecentEnrolledEntry(patientId);
    DrTechCaresApiClient.removePendingBiometricSync(patientId);
    if (hn) DrTechCaresApiClient.removePendingBiometricSync(hn);
    this.recordLocallyDeletedKeys([patientId, hn]);
    purgeLegacyBiometricCache();
    await this.safeDeleteRequest(`/api/patients/${encodeURIComponent(patientId)}`);
  }

  async deletePatient(patientId: string, hn?: string): Promise<void> {
    return this.deletePatientCascading(patientId, hn);
  }

  async delegatePatientCase(
    patientId: string,
    targetPtId: string | null,
    note?: string,
    delegationDate?: string,
  ): Promise<PatientRecord> {
    const res = await this.request<{ patient: PatientRecord }>(
      `/api/patients/${encodeURIComponent(patientId)}/delegate`,
      {
        method: 'POST',
        body: JSON.stringify({ targetPtId, note, delegationDate }),
      },
    );
    if (targetPtId) {
      this.writeCaseDelegationOverride(patientId, {
        delegatedToPtId: res.patient.delegatedToPtId ?? targetPtId,
        delegationDate: res.patient.delegationDate ?? delegationDate ?? new Date().toISOString().slice(0, 10),
        delegationNote: res.patient.delegationNote ?? (note || null),
      });
    } else {
      this.writeCaseDelegationOverride(patientId, null);
    }
    return res.patient;
  }

  async listMedicalNotes(patientId: string): Promise<MedicalNoteRecord[]> {
    const res = await this.request<{ notes: MedicalNoteRecord[] }>(
      `/api/patients/${encodeURIComponent(patientId)}/notes`,
    );
    return res.notes;
  }

  async appendMedicalNote(patientId: string, content: string): Promise<MedicalNoteRecord> {
    const res = await this.request<{ note: MedicalNoteRecord }>(`/api/patients/${encodeURIComponent(patientId)}/notes`, {
      method: 'POST',
      body: JSON.stringify({ content }),
    });
    return res.note;
  }

  async listPatientClinicalAssessments(
    patientId: string,
    options?: { includeCrossFacility?: boolean },
  ): Promise<ClinicalAssessmentRecord[]> {
    const query =
      options?.includeCrossFacility === false ? '?includeCrossFacility=false' : '?includeCrossFacility=true';
    const res = await this.request<{ assessments: ClinicalAssessmentRecord[] }>(
      `/api/patients/${encodeURIComponent(patientId)}/assessments${query}`,
    );
    return Array.isArray(res.assessments) ? res.assessments : [];
  }

  async createPatientClinicalAssessment(
    patientId: string,
    payload: CreateClinicalAssessmentPayload,
  ): Promise<ClinicalAssessmentRecord> {
    const res = await this.request<{ assessment: ClinicalAssessmentRecord }>(
      `/api/patients/${encodeURIComponent(patientId)}/assessments`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
    return res.assessment;
  }

  async deletePatientClinicalAssessment(
    patientId: string,
    assessmentId: string,
  ): Promise<{ deleted: boolean }> {
    return this.request<{ deleted: boolean }>(
      `/api/patients/${encodeURIComponent(patientId)}/assessments/${encodeURIComponent(assessmentId)}`,
      { method: 'DELETE' },
    );
  }

  // Courses, Sessions, Reports
  async getPatientCourse(patientId: string): Promise<PatientCourseRecord | null> {
    try {
      const res = await this.request<{ course: PatientCourseRecord }>(
        `/api/courses/${encodeURIComponent(patientId)}`,
      );
      return res.course;
    } catch {
      return null;
    }
  }

  async upsertPatientCourse(course: Omit<PatientCourseRecord, 'id' | 'updatedAt'>): Promise<PatientCourseRecord> {
    try {
      const res = await this.request<{ course: PatientCourseRecord }>(
        `/api/courses/${encodeURIComponent(course.patientId)}`,
        {
          method: 'PUT',
          body: JSON.stringify(course),
        },
      );
      this.saveLocalCourseRecord(res.course);
      return res.course;
    } catch (err) {
      if (!this.isTransientOrServerFailure(err)) {
        throw err;
      }
      const fallbackCourse: PatientCourseRecord = {
        id: generateClientFallbackUuid(),
        ...course,
        updatedAt: new Date().toISOString(),
      };
      this.saveLocalCourseRecord(fallbackCourse);
      return fallbackCourse;
    }
  }

  async listRehabSessions(patientId?: string): Promise<RehabSessionRecord[]> {
    const q = patientId ? `?patientId=${encodeURIComponent(patientId)}` : '';
    const res = await this.request<{ sessions: RehabSessionRecord[] }>(`/api/sessions${q}`);
    return res.sessions;
  }

  async recordRehabSession(
    session: Omit<RehabSessionRecord, 'id' | 'createdAt'> & {
      scheduledDate?: string;
      markDailyCompleted?: boolean;
      clinicalNotes?: string;
      targetReps?: number;
      targetRomDeg?: number;
      sourceSessionId?: string;
      courseTitle?: string;
    },
  ): Promise<RehabSessionRecord> {
    const res = await this.request<{ session: RehabSessionRecord }>('/api/sessions', {
      method: 'POST',
      body: JSON.stringify(session),
    });
    return res.session;
  }

  async listRehabSessionHistory(patientId: string): Promise<RehabSessionHistoryEntry[]> {
    const res = await this.request<{ history: RehabSessionHistoryEntry[] }>(
      `/api/patients/${encodeURIComponent(patientId)}/session-history`,
    );
    return res.history;
  }

  async lookupUniversalEhr(codeOrHn: string): Promise<UniversalEhrPackage | null> {
    const res = await this.request<{ ehrPackage: UniversalEhrPackage | null }>(
      `/api/ehr/lookup?code=${encodeURIComponent(codeOrHn.trim())}`,
    );
    return res.ehrPackage;
  }

  async linkExternalEhrRecord(
    patientId: string,
    payload: { linkCode?: string; ehrPackage?: UniversalEhrPackage },
  ): Promise<{ patient: PatientRecord; importedCount: number; history: RehabSessionHistoryEntry[] }> {
    return this.request<{ patient: PatientRecord; importedCount: number; history: RehabSessionHistoryEntry[] }>(
      `/api/patients/${encodeURIComponent(patientId)}/link-ehr`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
  }

  async listTreatmentReports(): Promise<TreatmentReportRecord[]> {
    const res = await this.request<{ reports: TreatmentReportRecord[] }>('/api/reports');
    return res.reports;
  }

  async createTreatmentReport(input: {
    patientId: string;
    summary: string;
    aiRecommendation: string;
    scoreSummary: string;
  }): Promise<TreatmentReportRecord> {
    const res = await this.request<{ report: TreatmentReportRecord }>('/api/reports', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return res.report;
  }

  async updateTreatmentReport(id: string, patch: Partial<TreatmentReportRecord>): Promise<TreatmentReportRecord> {
    const res = await this.request<{ report: TreatmentReportRecord }>(
      `/api/reports/${encodeURIComponent(id)}`,
      {
        method: 'PUT',
        body: JSON.stringify(patch),
      },
    );
    return res.report;
  }

  // Exercises & Modpacks
  async listExercises(): Promise<ManagedExerciseRecord[]> {
    const res = await this.request<{ exercises: ManagedExerciseRecord[] }>('/api/exercises');
    return (res.exercises ?? []).filter((ex) => !isDeprecatedExerciseRecord(ex));
  }

  async syncElderlyExerciseLibrary(): Promise<{
    ok: boolean;
    purgedCount: number;
    syncedCount: number;
    exercises: ManagedExerciseRecord[];
  }> {
    if (typeof globalThis.localStorage !== 'undefined') {
      try {
        for (const key of ['drtech_exercises_cache', 'drtech_rehab_exercises_v1', 'exercises']) {
          globalThis.localStorage.removeItem(key);
        }
      } catch {
        // Ignore storage access errors
      }
    }
    return this.request('/api/exercises/sync-elderly-library', { method: 'POST' });
  }

  async createExercise(ex: ExerciseConfig): Promise<ManagedExerciseRecord> {
    const res = await this.request<{ exercise: ManagedExerciseRecord }>('/api/exercises', {
      method: 'POST',
      body: JSON.stringify(ex),
    });
    return res.exercise;
  }

  async deleteExercise(id: string): Promise<void> {
    await this.request(`/api/exercises/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  async listModpacks(): Promise<ModpackRecord[]> {
    const res = await this.request<{ modpacks: ModpackRecord[] }>('/api/modpacks');
    return res.modpacks;
  }

  async createModpack(input: { name: string; categories: string[]; questionCount: number }): Promise<ModpackRecord> {
    const res = await this.request<{ modpack: ModpackRecord }>('/api/modpacks', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return res.modpack;
  }

  async deleteModpack(id: string): Promise<void> {
    await this.request(`/api/modpacks/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  private readLocalStaffCalls(): StaffCallRecord[] {
    try {
      if (typeof globalThis.localStorage === 'undefined') return [];
      const raw = globalThis.localStorage.getItem(DRTECH_STAFF_CALLS_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed) ? (parsed as StaffCallRecord[]) : [];
    } catch {
      return [];
    }
  }

  private writeLocalStaffCalls(calls: StaffCallRecord[]): void {
    try {
      if (typeof globalThis.localStorage === 'undefined') return;
      globalThis.localStorage.setItem(DRTECH_STAFF_CALLS_STORAGE_KEY, JSON.stringify(calls.slice(0, 200)));
    } catch {
      // ignore storage quota errors
    }
  }

  private readDeletedStaffCallIds(): Set<string> {
    try {
      if (typeof globalThis.localStorage === 'undefined') return new Set();
      const raw = globalThis.localStorage.getItem(DRTECH_DELETED_CALL_IDS_STORAGE_KEY);
      if (!raw) return new Set();
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
    } catch {
      return new Set();
    }
  }

  private writeDeletedStaffCallId(callId: string, deleted: boolean): void {
    try {
      if (typeof globalThis.localStorage === 'undefined') return;
      const current = this.readDeletedStaffCallIds();
      if (deleted) current.add(callId);
      else current.delete(callId);
      globalThis.localStorage.setItem(
        DRTECH_DELETED_CALL_IDS_STORAGE_KEY,
        JSON.stringify(Array.from(current).slice(-300)),
      );
    } catch {
      // ignore storage quota errors
    }
  }

  // Staff Calls & Security & Settings
  async createStaffCall(kioskId: string, reason: string, patientId?: string | null): Promise<StaffCallRecord> {
    let created: StaffCallRecord;
    try {
      const res = await this.request<{ call: StaffCallRecord }>('/api/staff-calls', {
        method: 'POST',
        body: JSON.stringify({ kioskId, reason, patientId }),
      });
      created = res.call;
    } catch (err) {
      if (err instanceof ApiError && err.status < 500) {
        throw err;
      }
      created = {
        id: `call-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
        kioskId: kioskId || 'KIOSK-OPD-01',
        patientId: patientId ?? null,
        reason: reason.trim(),
        status: 'open',
        createdAt: new Date().toISOString(),
      };
    }
    this.writeDeletedStaffCallId(created.id, false);
    const merged = mergeStaffCallLists([created], this.readLocalStaffCalls(), this.readDeletedStaffCallIds());
    this.writeLocalStaffCalls(merged);
    return created;
  }

  async listStaffCalls(): Promise<StaffCallRecord[]> {
    const deleted = this.readDeletedStaffCallIds();
    const localCalls = this.readLocalStaffCalls();
    try {
      const res = await this.request<{ calls: StaffCallRecord[] }>('/api/staff-calls');
      const merged = mergeStaffCallLists(res.calls, localCalls, deleted);
      this.writeLocalStaffCalls(merged);
      return merged;
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        throw err;
      }
      return mergeStaffCallLists([], localCalls, deleted);
    }
  }

  async acknowledgeStaffCall(callId: string): Promise<void> {
    const updatedLocal = this.readLocalStaffCalls().map((c) =>
      c.id === callId && c.status === 'open' ? { ...c, status: 'acknowledged' as const } : c,
    );
    this.writeLocalStaffCalls(updatedLocal);
    await this.request(`/api/staff-calls/${encodeURIComponent(callId)}/acknowledge`, { method: 'PATCH' });
  }

  async resolveStaffCall(callId: string): Promise<void> {
    const updatedLocal = this.readLocalStaffCalls().map((c) =>
      c.id === callId ? { ...c, status: 'resolved' as const } : c,
    );
    this.writeLocalStaffCalls(updatedLocal);
    await this.request(`/api/staff-calls/${encodeURIComponent(callId)}/resolve`, { method: 'PATCH' });
  }

  async deleteStaffCall(callId: string): Promise<void> {
    this.writeDeletedStaffCallId(callId, true);
    this.writeLocalStaffCalls(this.readLocalStaffCalls().filter((c) => c.id !== callId));
    await this.safeDeleteRequest(`/api/staff-calls/${encodeURIComponent(callId)}`);
  }

  async registerKiosk(input: { kioskId: string; location: string }): Promise<KioskStatusRecord> {
    const res = await this.request<{ kiosk: KioskStatusRecord }>('/api/kiosks', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return res.kiosk;
  }

  async deleteKiosk(kioskId: string): Promise<void> {
    await this.safeDeleteRequest(`/api/kiosks/${encodeURIComponent(kioskId)}`);
  }

  async listSecurityAudit(): Promise<{
    logs: AuditLogRecord[];
    bannedTargets: BannedTargetRecord[];
    activeSessions: ActiveSessionRecord[];
  }> {
    return this.request('/api/audit-logs');
  }

  async banTarget(targetType: 'ip' | 'device', value: string, reason: string): Promise<BannedTargetRecord> {
    const res = await this.request<{ ban: BannedTargetRecord }>('/api/security/ban', {
      method: 'POST',
      body: JSON.stringify({ targetType, value, reason }),
    });
    return res.ban;
  }

  async unbanTarget(banId: string): Promise<void> {
    await this.safeDeleteRequest(`/api/security/ban/${encodeURIComponent(banId)}`);
  }

  async forceLogoutUser(userId: string): Promise<void> {
    await this.request(`/api/security/force-logout/${encodeURIComponent(userId)}`, { method: 'POST' });
  }

  async getSystemSettings(): Promise<{ settings: SystemSettingsRecord; kiosks: KioskStatusRecord[] }> {
    return this.request('/api/settings');
  }

  async updateSystemSettings(patch: Partial<SystemSettingsRecord>): Promise<SystemSettingsRecord> {
    const res = await this.request<{ settings: SystemSettingsRecord }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
    return res.settings;
  }
}

const JOINT_GROUP_LABELS: Record<ExerciseConfig['detection']['jointGroup'], string> = {
  shoulder: 'ข้อไหล่ (Shoulder)',
  elbow: 'ข้อศอก (Elbow)',
  wrist: 'ข้อมือและนิ้ว (Wrist & Fingers)',
  knee: 'ข้อเข่า (Knee)',
  hip: 'ข้อสะโพก (Hip)',
  ankle: 'ข้อเท้า (Ankle)',
  neck: 'ลำคอ (Neck)',
  trunk: 'ลำตัว (Trunk)',
  balance: 'การทรงตัว (Balance)',
};

const CLINIC_UTC_OFFSET_MS = 7 * 60 * 60 * 1000;

/** Formats a Date object as YYYY-MM-DD in the clinic timezone (Asia/Bangkok, UTC+7). */
export function formatClinicIsoDate(date: Date = new Date()): string {
  const ict = new Date(date.getTime() + CLINIC_UTC_OFFSET_MS);
  const year = ict.getUTCFullYear();
  const month = String(ict.getUTCMonth() + 1).padStart(2, '0');
  const day = String(ict.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Resolves the authoritative clinic calendar date (`YYYY-MM-DD`) and weekday index (`0..6`).
 * Prefers a valid `clientTodayIso` sent by the Kiosk/Staff browser; otherwise always falls back
 * to Asia/Bangkok (`UTC+7`) clinic time regardless of server OS or runtime timezone.
 */
export function resolveClinicTodayDateContext(
  clientTodayIso?: unknown,
  nowMs: number = Date.now(),
): {
  todayIso: string;
  dayIndex: number;
} {
  if (typeof clientTodayIso === 'string') {
    const trimmed = clientTodayIso.trim();
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    if (match) {
      const y = Number(match[1]);
      const m = Number(match[2]);
      const d = Number(match[3]);
      if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
        return {
          todayIso: trimmed,
          dayIndex: new Date(Date.UTC(y, m - 1, d)).getUTCDay(),
        };
      }
    }
  }
  const ict = new Date(nowMs + CLINIC_UTC_OFFSET_MS);
  const y = ict.getUTCFullYear();
  const m = String(ict.getUTCMonth() + 1).padStart(2, '0');
  const d = String(ict.getUTCDate()).padStart(2, '0');
  return {
    todayIso: `${y}-${m}-${d}`,
    dayIndex: ict.getUTCDay(),
  };
}

/** Formats a Date object as YYYY-MM-DD in the local calendar timezone. */
export function formatLocalIsoDate(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function buildExerciseSummary(
  exerciseId: string,
  catalog: readonly ExerciseConfig[],
  fallbackById?: Map<string, TodayPrescribedExerciseItem>,
  modpackId?: string,
  explicitSide?: ExerciseSideCode | string | null,
): {
  exerciseCode?: string;
  side?: ExerciseSideCode;
  effectiveCode?: string;
  nameTh: string;
  nameEn: string;
  instructionTh?: string;
  instructionEn?: string;
  targetJoint: string;
  holdSec: number;
  activityType: ActivityType;
} {
  const normalizedId = normalizeElderlyExerciseId(exerciseId);
  const parsed = parseExerciseCodeAndSide(exerciseId, explicitSide);
  const found = catalog.find(
    (c) =>
      c.id === parsed.baseCode ||
      c.code === parsed.baseCode ||
      c.id === exerciseId ||
      c.code === exerciseId ||
      c.id === normalizedId ||
      c.code === normalizedId,
  );
  if (found) {
    const adjusted = resolveSideAdjustedExerciseCopy(found, parsed.side);
    return {
      exerciseCode: parsed.baseCode,
      side: parsed.side,
      effectiveCode: parsed.effectiveCode,
      nameTh: adjusted.nameTh,
      nameEn: adjusted.nameEn,
      instructionTh: adjusted.instructionTh,
      instructionEn: adjusted.instructionEn,
      targetJoint: JOINT_GROUP_LABELS[found.detection.jointGroup] ?? found.detection.jointGroup,
      holdSec: Math.min(1.5, Math.max(0.5, found.detection.holdSec ?? 1.5)),
      activityType:
        exerciseId.includes('card') || exerciseId.includes('minigame') ? 'minigame' : 'physio_exercise',
    };
  }
  const existingMeta = fallbackById?.get(exerciseId);
  if (existingMeta) {
    return {
      nameTh: existingMeta.nameTh,
      nameEn: existingMeta.nameEn,
      targetJoint: existingMeta.targetJoint,
      holdSec: existingMeta.holdSec,
      activityType: existingMeta.activityType,
    };
  }
  const isMinigame =
    !exerciseId ||
    exerciseId.includes('card') ||
    exerciseId.includes('minigame') ||
    Boolean(modpackId && !exerciseId);
  return {
    nameTh: isMinigame ? 'มินิเกมฝึกสมอง (การ์ดกายภาพ)' : exerciseId || 'ท่ากายภาพบำบัดตามนัด',
    nameEn: isMinigame ? 'Physical Therapy Card Mini-Game' : exerciseId || 'Prescribed Rehab Exercise',
    targetJoint: isMinigame ? 'สมองและระบบประสาทสั่งการ (Cognitive & Hand)' : 'ร่างกายส่วนที่ฟื้นฟู (Targeted Rehab)',
    holdSec: 1.5,
    activityType: isMinigame ? 'minigame' : 'physio_exercise',
  };
}

export const DAILY_REHAB_DONE_STORAGE_KEY = 'drtechcares_daily_rehab_done_v1';

function readDailyRehabDoneMap(): Record<string, string> {
  if (typeof globalThis.window === 'undefined') return {};
  try {
    const raw = globalThis.window.localStorage.getItem(DAILY_REHAB_DONE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function isPatientCompletedTodayInStorage(
  patientKey: string,
  todayIso: string = formatLocalIsoDate(),
): boolean {
  if (!patientKey) return false;
  const map = readDailyRehabDoneMap();
  return map[patientKey] === todayIso;
}

export function markPatientCompletedTodayInStorage(
  patientKeys: readonly string[],
  todayIso: string = formatLocalIsoDate(),
): void {
  if (typeof globalThis.window === 'undefined') return;
  try {
    const map = readDailyRehabDoneMap();
    for (const key of patientKeys) {
      const trimmed = key.trim();
      if (trimmed) {
        map[trimmed] = todayIso;
      }
    }
    globalThis.window.localStorage.setItem(DAILY_REHAB_DONE_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota or private mode restrictions
  }
}

export function clearPatientCompletedTodayInStorage(
  patientKeys: readonly string[],
  todayIso?: string,
): void {
  if (typeof globalThis.window === 'undefined') return;
  try {
    const map = readDailyRehabDoneMap();
    let changed = false;
    for (const key of patientKeys) {
      const trimmed = key.trim();
      if (!trimmed) continue;
      if (trimmed in map && (!todayIso || map[trimmed] === todayIso)) {
        delete map[trimmed];
        changed = true;
      }
    }
    if (changed) {
      if (Object.keys(map).length === 0) {
        globalThis.window.localStorage.removeItem(DAILY_REHAB_DONE_STORAGE_KEY);
      } else {
        globalThis.window.localStorage.setItem(DAILY_REHAB_DONE_STORAGE_KEY, JSON.stringify(map));
      }
    }
  } catch {
    // Ignore storage quota or private mode restrictions
  }
}

function isSameCalendarDate(isoOrTimestamp: string | undefined, targetIso: string): boolean {
  if (!isoOrTimestamp) return false;
  const trimmed = isoOrTimestamp.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed === targetIso;
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return false;
  return formatClinicIsoDate(parsed) === targetIso;
}

/**
 * Resolves the next scheduled appointment date (`YYYY-MM-DD`) directly from the
 * patient's schedule table (`rehabSchedules`), falling back to `weeklySchedule` or
 * `fallbackNextAppointmentDate` only when no explicit calendar schedule exists.
 */
export function resolveNextAppointmentDate(input: {
  rehabSchedules?: readonly RehabScheduleItem[];
  weeklySchedule?: readonly DailyScheduleDay[];
  fallbackNextAppointmentDate?: string;
  todayIso?: string;
  completedToday?: boolean;
  afterTodayOnly?: boolean;
}): string {
  const todayIso = input.todayIso || formatLocalIsoDate();
  const schedules = input.rehabSchedules ?? [];
  const strictlyAfterToday = Boolean(input.afterTodayOnly || input.completedToday);

  if (schedules.length > 0) {
    const nonRestItems = schedules.filter((s) => s.status !== 'REST' && Boolean(s.scheduledDate));
    const activeTodayExists = nonRestItems.some(
      (s) => s.scheduledDate === todayIso && s.status === 'ACTIVE',
    );
    const completedTodayFromItems =
      nonRestItems.some((s) => s.scheduledDate === todayIso && s.status === 'COMPLETED') &&
      !activeTodayExists;
    const useAfterToday = strictlyAfterToday || completedTodayFromItems;

    const activeDates = Array.from(
      new Set(
        nonRestItems
          .filter((s) => s.status === 'ACTIVE')
          .map((s) => s.scheduledDate),
      ),
    ).sort();

    const matchedActive = activeDates.find((d) => (useAfterToday ? d > todayIso : d >= todayIso));
    if (matchedActive) {
      return matchedActive;
    }

    const allNonRestDates = Array.from(new Set(nonRestItems.map((s) => s.scheduledDate))).sort();
    const matchedFutureNonRest = allNonRestDates.find((d) =>
      useAfterToday ? d > todayIso : d >= todayIso,
    );
    if (matchedFutureNonRest) {
      return matchedFutureNonRest;
    }

    return '';
  }

  const weekly = input.weeklySchedule ?? [];
  if (weekly.length > 0) {
    const startOffset = strictlyAfterToday ? 1 : 0;
    const [y, m, d] = todayIso.split('-').map(Number);
    if (y && m && d) {
      for (let offset = startOffset; offset <= 14; offset += 1) {
        const candidateDate = new Date(y, m - 1, d + offset);
        const dayIndex = candidateDate.getDay();
        const planDay = weekly.find((entry) => entry.dayIndex === dayIndex);
        if (planDay?.dayType === 'training' && (planDay.exercises ?? []).length > 0) {
          return formatLocalIsoDate(candidateDate);
        }
      }
    }
  }

  const fallback = (input.fallbackNextAppointmentDate ?? '').trim();
  if (!fallback) return '';
  if (strictlyAfterToday && fallback <= todayIso) {
    return '';
  }
  return fallback;
}

const ACCIDENTAL_DEFAULT_KNEE_PREFIX = ['ex-13', 'ex-14', 'ex-26'] as const;
const ACCIDENTAL_DEFAULT_KNEE_SET = new Set<string>(ACCIDENTAL_DEFAULT_KNEE_PREFIX);

/**
 * Strips the legacy accidental 3-knee default bundle (`ex-13`, `ex-14`, `ex-26`)
 * when it appears as an exact prefix on a scheduled day followed by other chosen exercises.
 */
export function sanitizeAccidentalDefaultKneePrefix(
  rehabSchedules: readonly RehabScheduleItem[],
): RehabScheduleItem[] {
  if (rehabSchedules.length === 0) return [];
  const grouped = new Map<string, RehabScheduleItem[]>();
  const dateOrder: string[] = [];
  for (const item of rehabSchedules) {
    const key = item.scheduledDate || '__undated__';
    let list = grouped.get(key);
    if (!list) {
      list = [];
      grouped.set(key, list);
      dateOrder.push(key);
    }
    list.push(item);
  }

  const sanitized: RehabScheduleItem[] = [];
  for (const dateKey of dateOrder) {
    const items = grouped.get(dateKey) ?? [];
    const nonRest = items.filter((s) => s.status !== 'REST');
    const hasExactDefaultPrefix =
      nonRest.length > ACCIDENTAL_DEFAULT_KNEE_PREFIX.length &&
      ACCIDENTAL_DEFAULT_KNEE_PREFIX.every((id, idx) => nonRest[idx]?.exerciseId === id);
    const hasAdditionalChosenExercise =
      hasExactDefaultPrefix &&
      nonRest
        .slice(ACCIDENTAL_DEFAULT_KNEE_PREFIX.length)
        .some((item) => {
          const exId = item.exerciseId || item.modpackId || '';
          return Boolean(exId) && !ACCIDENTAL_DEFAULT_KNEE_SET.has(exId);
        });

    if (!hasAdditionalChosenExercise) {
      sanitized.push(...items);
      continue;
    }

    const idsToSkip = new Set(nonRest.slice(0, ACCIDENTAL_DEFAULT_KNEE_PREFIX.length));
    for (const item of items) {
      if (!idsToSkip.has(item)) {
        sanitized.push(item);
      }
    }
  }
  return sanitized;
}

/**
 * Resolves unique prescribed exercises across a patient's `rehabSchedules`
 * (used as fallback when practicing on a rest day or entering telemetry mode).
 */
export function resolvePrescribedExercisesFromSchedules(
  rehabSchedules?: readonly RehabScheduleItem[],
  exercisesCatalog?: readonly ExerciseConfig[],
): TodayPrescribedExerciseItem[] {
  const catalog =
    exercisesCatalog && exercisesCatalog.length > 0 ? exercisesCatalog : CLINICAL_EXERCISES;
  const sanitized = sanitizeAccidentalDefaultKneePrefix(rehabSchedules ?? []).filter(
    (item) => item.status !== 'REST',
  );
  if (sanitized.length === 0) return [];

  const activeFirst = sanitized.filter((item) => item.status === 'ACTIVE');
  const sourcePool = activeFirst.length > 0 ? activeFirst : sanitized;
  const emptyFallback = new Map<string, TodayPrescribedExerciseItem>();
  const seenExIds = new Set<string>();
  const result: TodayPrescribedExerciseItem[] = [];

  for (const item of sourcePool) {
    const exId = item.effectiveCode || item.exerciseId || item.exerciseCode || item.modpackId || 'minigame';
    const dedupeKey = `${exId}::${item.side ?? ''}`;
    if (seenExIds.has(dedupeKey)) continue;
    seenExIds.add(dedupeKey);
    const meta = buildExerciseSummary(exId, catalog, emptyFallback, item.modpackId, item.side);
    result.push({
      id: item.id,
      exerciseId: item.exerciseId || exId,
      ...(meta.exerciseCode ? { exerciseCode: meta.exerciseCode } : {}),
      ...(meta.side ? { side: meta.side } : {}),
      ...(meta.effectiveCode ? { effectiveCode: meta.effectiveCode } : {}),
      ...(item.modpackId ? { modpackId: item.modpackId } : {}),
      ...(typeof item.minigameQuestionCount === 'number' && Number.isFinite(item.minigameQuestionCount)
        ? { minigameQuestionCount: clampMinigameQuestionCount(item.minigameQuestionCount) }
        : {}),
      nameTh: meta.nameTh,
      nameEn: meta.nameEn,
      ...(meta.instructionTh ? { instructionTh: meta.instructionTh } : {}),
      ...(meta.instructionEn ? { instructionEn: meta.instructionEn } : {}),
      targetJoint: meta.targetJoint,
      activityType: meta.activityType,
      sets: item.sets,
      reps: item.reps,
      holdSec: meta.holdSec,
      status: item.status === 'COMPLETED' ? 'COMPLETED' : 'ACTIVE',
      notes: item.notes,
    });
  }
  return result;
}

/**
 * Resolves whether a patient has an appointment today (`todayIso`) and the list of
 * prescribed exercises/poses to perform today. Explicit `rehabSchedules` entries take
 * precedence over generic weekly course templates so rest days are never misreported.
 */
export function resolveTodayPatientSchedule(input: {
  rehabSchedules?: readonly RehabScheduleItem[];
  rehabSessions?: readonly RehabSessionRecord[];
  todayRoutine?: DailyScheduleDay | null;
  weeklySchedule?: readonly DailyScheduleDay[];
  nextAppointmentDate?: string;
  fallbackNextAppointmentDate?: string;
  exercisesCatalog?: readonly ExerciseConfig[];
  serverTodayExercises?: readonly TodayPrescribedExerciseItem[];
  completedTodayOverride?: boolean;
  todayIso?: string;
  now?: Date;
}): {
  todayIso: string;
  hasAppointmentToday: boolean;
  completedToday: boolean;
  todayExercises: TodayPrescribedExerciseItem[];
  nextAppointmentDate: string;
  nextAppointmentAfterToday: string;
} {
  const todayIso =
    typeof input.todayIso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.todayIso.trim())
      ? input.todayIso.trim()
      : formatLocalIsoDate(input.now ?? new Date());
  const catalog =
    input.exercisesCatalog && input.exercisesCatalog.length > 0 ? input.exercisesCatalog : CLINICAL_EXERCISES;
  const fallbackById = new Map<string, TodayPrescribedExerciseItem>();
  for (const item of input.serverTodayExercises ?? []) {
    fallbackById.set(item.exerciseId, item);
  }

  const hasCompletedSessionToday = (input.rehabSessions ?? []).some(
    (s) =>
      s.exerciseId !== 'CLINIC_CHECKIN' &&
      isSameCalendarDate(s.createdAt, todayIso) &&
      (s.activityType === 'minigame' || (s.completedReps ?? 0) > 0 || (s.completedSets ?? 0) > 0),
  );

  const fallbackDate = input.fallbackNextAppointmentDate ?? input.nextAppointmentDate;
  const schedules = sanitizeAccidentalDefaultKneePrefix(input.rehabSchedules ?? []);
  if (schedules.length > 0) {
    const scheduledToday = schedules.filter(
      (item) => item.scheduledDate === todayIso && (item.status === 'ACTIVE' || item.status === 'COMPLETED'),
    );
    if (scheduledToday.length === 0) {
      const completedToday = Boolean(input.completedTodayOverride || hasCompletedSessionToday);
      const nextAppointmentDate = resolveNextAppointmentDate({
        rehabSchedules: schedules,
        fallbackNextAppointmentDate: fallbackDate,
        todayIso,
        completedToday,
      });
      const nextAppointmentAfterToday = resolveNextAppointmentDate({
        rehabSchedules: schedules,
        fallbackNextAppointmentDate: fallbackDate,
        todayIso,
        completedToday: true,
        afterTodayOnly: true,
      });
      return {
        todayIso,
        hasAppointmentToday: false,
        completedToday,
        todayExercises: [],
        nextAppointmentDate,
        nextAppointmentAfterToday,
      };
    }
    const sessionsToday = (input.rehabSessions ?? []).filter(
      (s) =>
        s.exerciseId !== 'CLINIC_CHECKIN' &&
        isSameCalendarDate(s.createdAt, todayIso) &&
        (s.activityType === 'minigame' || (s.completedReps ?? 0) > 0 || (s.completedSets ?? 0) > 0),
    );
    // Support multiple courses/rounds on the same day:
    // 1) Each already-COMPLETED schedule item consumes 1 matching earlier session from today.
    // 2) Newly added ACTIVE schedule items (created after an earlier completed session, or
    //    when all earlier sessions were already consumed by COMPLETED items) remain ACTIVE
    //    so patients can immediately perform a new course on the same day without waiting.
    const extractScheduleCreatedMs = (item: RehabScheduleItem): number | null => {
      const match = /^sched-(\d{12,15})(?:-|$)/.exec(String(item.id ?? ''));
      if (!match) return null;
      const ms = Number(match[1]);
      return Number.isFinite(ms) ? ms : null;
    };
    const itemCandidateKeys = (item: RehabScheduleItem): string[] =>
      [item.effectiveCode, item.exerciseCode, item.exerciseId, item.modpackId]
        .map((v) => (v ?? '').trim().toLowerCase())
        .filter(Boolean);

    const isMinigameScheduleItem = (item: RehabScheduleItem): boolean => {
      const code = (item.effectiveCode || item.exerciseId || item.exerciseCode || '').trim().toLowerCase();
      if (!code) return Boolean(item.modpackId);
      return code.includes('minigame') || code.includes('cognitive-card-game') || /\bcard\b/.test(code);
    };

    const unconsumedPhysioSessions = sessionsToday
      .filter((s) => s.activityType !== 'minigame')
      .map((s) => ({
        key: (s.exerciseId ?? '').trim().toLowerCase(),
        createdMs: Number.isFinite(Date.parse(s.createdAt)) ? Date.parse(s.createdAt) : 0,
        used: false,
      }));

    const unconsumedMinigameSessions = sessionsToday
      .filter((s) => s.activityType === 'minigame')
      .map((s) => ({
        createdMs: Number.isFinite(Date.parse(s.createdAt)) ? Date.parse(s.createdAt) : 0,
        used: false,
      }));

    // Pass 1: Explicit COMPLETED schedule items consume matching earlier sessions first
    for (const item of scheduledToday) {
      if (item.status !== 'COMPLETED') continue;
      if (isMinigameScheduleItem(item)) {
        const foundMg = unconsumedMinigameSessions.find((s) => !s.used);
        if (foundMg) foundMg.used = true;
        continue;
      }
      const keys = itemCandidateKeys(item);
      const found = unconsumedPhysioSessions.find((s) => !s.used && keys.includes(s.key));
      if (found) found.used = true;
    }

    // Pass 2: Evaluate each schedule item; newly added ACTIVE courses stay ACTIVE
    const itemCompletionFlags = scheduledToday.map((item) => {
      if (item.status === 'COMPLETED') return true;
      const itemCreatedMs = extractScheduleCreatedMs(item);
      if (isMinigameScheduleItem(item)) {
        const matchedMg = unconsumedMinigameSessions.find(
          (s) =>
            !s.used &&
            (itemCreatedMs === null || s.createdMs === 0 || s.createdMs >= itemCreatedMs - 5_000),
        );
        if (matchedMg) {
          matchedMg.used = true;
          return true;
        }
        return false;
      }
      const keys = itemCandidateKeys(item);
      const matched = unconsumedPhysioSessions.find(
        (s) =>
          !s.used &&
          keys.includes(s.key) &&
          (itemCreatedMs === null || s.createdMs === 0 || s.createdMs >= itemCreatedMs - 5_000),
      );
      if (matched) {
        matched.used = true;
        return true;
      }
      return false;
    });

    const hasPendingActiveToday = itemCompletionFlags.some((done) => !done);
    const allScheduledCompleted = !hasPendingActiveToday;
    // Never let a stale completedTodayOverride lock out brand-new ACTIVE courses added on the same day
    const completedToday = hasPendingActiveToday
      ? false
      : Boolean(input.completedTodayOverride || allScheduledCompleted);
    const todayExercises: TodayPrescribedExerciseItem[] = scheduledToday.map((item, idx) => {
      const exId = item.effectiveCode || item.exerciseId || item.exerciseCode || item.modpackId || 'minigame';
      const meta = buildExerciseSummary(exId, catalog, fallbackById, item.modpackId, item.side);
      const itemCompleted = hasPendingActiveToday
        ? Boolean(itemCompletionFlags[idx])
        : Boolean(input.completedTodayOverride || itemCompletionFlags[idx]);
      const sanitizedMgCount =
        typeof item.minigameQuestionCount === 'number' && Number.isFinite(item.minigameQuestionCount)
          ? clampMinigameQuestionCount(item.minigameQuestionCount)
          : undefined;
      return {
        id: item.id,
        exerciseId: item.exerciseId || exId,
        ...(meta.exerciseCode ? { exerciseCode: meta.exerciseCode } : {}),
        ...(meta.side ? { side: meta.side } : {}),
        ...(meta.effectiveCode ? { effectiveCode: meta.effectiveCode } : {}),
        ...(item.modpackId ? { modpackId: item.modpackId } : {}),
        ...(sanitizedMgCount !== undefined ? { minigameQuestionCount: sanitizedMgCount } : {}),
        nameTh: meta.nameTh,
        nameEn: meta.nameEn,
        ...(meta.instructionTh ? { instructionTh: meta.instructionTh } : {}),
        ...(meta.instructionEn ? { instructionEn: meta.instructionEn } : {}),
        targetJoint: meta.targetJoint,
        activityType: meta.activityType,
        sets: item.sets,
        reps: item.reps,
        holdSec: meta.holdSec,
        status: itemCompleted ? 'COMPLETED' : 'ACTIVE',
        notes: item.notes,
      };
    });
    const nextAppointmentDate = resolveNextAppointmentDate({
      rehabSchedules: schedules,
      fallbackNextAppointmentDate: fallbackDate,
      todayIso,
      completedToday,
    });
    const nextAppointmentAfterToday = resolveNextAppointmentDate({
      rehabSchedules: schedules,
      fallbackNextAppointmentDate: fallbackDate,
      todayIso,
      completedToday: true,
      afterTodayOnly: true,
    });
    return {
      todayIso,
      hasAppointmentToday: true,
      completedToday,
      todayExercises,
      nextAppointmentDate,
      nextAppointmentAfterToday,
    };
  }

  const completedToday = Boolean(input.completedTodayOverride || hasCompletedSessionToday);
  const nextAppointmentDate = resolveNextAppointmentDate({
    weeklySchedule: input.weeklySchedule,
    fallbackNextAppointmentDate: fallbackDate,
    todayIso,
    completedToday,
  });
  const nextAppointmentAfterToday = resolveNextAppointmentDate({
    weeklySchedule: input.weeklySchedule,
    fallbackNextAppointmentDate: fallbackDate,
    todayIso,
    completedToday: true,
    afterTodayOnly: true,
  });
  const routine = input.todayRoutine;
  if (routine?.dayType === 'training' && (routine.exercises ?? []).length > 0) {
    const todayExercises: TodayPrescribedExerciseItem[] = routine.exercises.map((item, idx) => {
      const meta = buildExerciseSummary(item.exerciseId, catalog, fallbackById);
      return {
        id: `routine-${routine.dayIndex}-${item.exerciseId}-${idx}`,
        exerciseId: item.exerciseId,
        nameTh: meta.nameTh,
        nameEn: meta.nameEn,
        targetJoint: meta.targetJoint,
        activityType: meta.activityType,
        sets: item.sets,
        reps: item.reps,
        holdSec: Math.min(1.5, Math.max(0.5, item.holdSec ?? meta.holdSec)),
        status: completedToday ? 'COMPLETED' : 'ACTIVE',
      };
    });
    return {
      todayIso,
      hasAppointmentToday: true,
      completedToday,
      todayExercises,
      nextAppointmentDate,
      nextAppointmentAfterToday,
    };
  }

  if (routine?.dayType === 'training' && (input.nextAppointmentDate === todayIso || fallbackDate === todayIso)) {
    const routineQuestionCount =
      typeof routine.minigameQuestionCount === 'number' && Number.isFinite(routine.minigameQuestionCount)
        ? clampMinigameQuestionCount(routine.minigameQuestionCount)
        : DEFAULT_MINIGAME_QUESTION_COUNT;
    return {
      todayIso,
      hasAppointmentToday: true,
      completedToday,
      todayExercises: [
        {
          id: 'routine-today-default',
          exerciseId: 'ex-card-01',
          ...(routine.cognitiveModpackId ? { modpackId: routine.cognitiveModpackId } : {}),
          minigameQuestionCount: routineQuestionCount,
          nameTh: routine.label || 'มินิเกมฝึกสมอง (การ์ดกายภาพ)',
          nameEn: 'Physical Therapy Card Mini-Game',
          targetJoint: 'สมองและระบบประสาทสั่งการ (Cognitive & Hand)',
          activityType: routine.activityType ?? 'minigame',
          sets: 1,
          reps: routineQuestionCount,
          holdSec: 1.5,
          status: completedToday ? 'COMPLETED' : 'ACTIVE',
        },
      ],
      nextAppointmentDate,
      nextAppointmentAfterToday,
    };
  }

  return {
    todayIso,
    hasAppointmentToday: false,
    completedToday,
    todayExercises: [],
    nextAppointmentDate,
    nextAppointmentAfterToday,
  };
}

/**
 * Resolves the doctor-prescribed minigame question count (`1..50`, default `10`) for a patient's
 * active Kiosk session by prioritizing today's pending ACTIVE schedule items, then today's
 * schedules, then today's weekly routine, then any scheduled course item.
 */
export function resolvePrescribedMinigameQuestionCount(input: {
  todayExercises?: readonly TodayPrescribedExerciseItem[];
  rehabSchedules?: readonly RehabScheduleItem[];
  todayRoutine?: DailyScheduleDay | null;
  todayIso?: string;
}): number {
  const validCount = (val: unknown): number | null => {
    if (typeof val !== 'number' || !Number.isFinite(val)) return null;
    return clampMinigameQuestionCount(val);
  };

  const todayList = input.todayExercises ?? [];
  const activeTodayList = todayList.filter((ex) => ex.status !== 'COMPLETED');
  for (const pool of [activeTodayList, todayList]) {
    const minigameDirect = [...pool]
      .reverse()
      .find((ex) => ex.activityType === 'minigame' && validCount(ex.minigameQuestionCount) !== null);
    if (minigameDirect) {
      return clampMinigameQuestionCount(minigameDirect.minigameQuestionCount);
    }
    const pairedDirect = [...pool]
      .reverse()
      .find((ex) => validCount(ex.minigameQuestionCount) !== null);
    if (pairedDirect) {
      return clampMinigameQuestionCount(pairedDirect.minigameQuestionCount);
    }
  }

  const targetIso = input.todayIso || formatLocalIsoDate();
  const schedules = input.rehabSchedules ?? [];
  const todaySchedules = schedules.filter(
    (s) => s.scheduledDate === targetIso && (s.status === 'ACTIVE' || s.status === 'COMPLETED'),
  );
  const activeTodaySchedules = todaySchedules.filter((s) => s.status === 'ACTIVE');
  for (const pool of [activeTodaySchedules, todaySchedules, schedules.filter((s) => s.status === 'ACTIVE'), schedules]) {
    const found = [...pool].reverse().find((s) => validCount(s.minigameQuestionCount) !== null);
    if (found) {
      return clampMinigameQuestionCount(found.minigameQuestionCount);
    }
  }

  const routineCount = validCount(input.todayRoutine?.minigameQuestionCount);
  if (routineCount !== null) {
    return routineCount;
  }

  return DEFAULT_MINIGAME_QUESTION_COUNT;
}

import { createCloudRouter } from './cloudRouter';
import {
  buildPatientDualWriteColumns,
  inspectPatientRecordHydration,
  normalizeBiometricEngineTag,
  normalizePatientRecord,
  parseAngleEmbeddingsLoose,
  parseExemplarEmbeddingsLoose,
  resolveProtectedBiometricStatus,
  schedulePatientTopLevelRepairInBackground,
  type NormalizePatientOptions,
  type PatientHydrationInspection,
  type RawPatientBiometricsSource,
} from './patientNormalization';
export {
  buildPatientDualWriteColumns,
  inspectPatientRecordHydration,
  normalizeBiometricEngineTag,
  normalizePatientRecord,
  parseAngleEmbeddingsLoose,
  parseExemplarEmbeddingsLoose,
  resolveProtectedBiometricStatus,
  schedulePatientTopLevelRepairInBackground,
  type NormalizePatientOptions,
  type PatientHydrationInspection,
  type RawPatientBiometricsSource,
};
export {
  buildUpstreamTtsUrls,
  clampTtsText,
  normalizeTtsLang,
  synthesizeTtsAudio,
  type SupportedTtsLang,
  type SynthesizedTtsAudio,
} from './ttsProxy';

export {
  EdgeRustTopKVectorIndex,
  getEdgeRustWasmStatus,
  initEdgeRustWasmFromBytes,
  initEdgeRustWasmFromModule,
  isEdgeRustTopKIndexSupported,
  type EdgeTopKSearchHit,
} from './edgeWasmAccelerator';

export { createCloudRouter };

export function createCloudDelegatedRouter(config: CloudClientConfig = {}) {
  return createCloudRouter(config);
}
