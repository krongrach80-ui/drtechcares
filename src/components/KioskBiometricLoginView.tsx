import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  FaceLandmarker,
  FilesetResolver,
  HandLandmarker,
  PoseLandmarker,
  type NormalizedLandmark,
} from '@mediapipe/tasks-vision';
import {
  ApiError,
  DrTechCaresApiClient,
  clearPatientCompletedTodayInStorage,
  formatLocalIsoDate,
  isPatientCompletedTodayInStorage,
  resolveTodayPatientSchedule,
  type BiometricLibraryStatsResponse,
  type BiometricVerifyDiagnostics,
  type BiometricVerifyReasonCode,
  type DailyScheduleDay,
  type KioskFaceVerifyResponse,
  type PatientBiometricIndexEntry,
  type PatientRecord,
  type RehabScheduleItem,
  type RehabSessionRecord,
  type ElderlyCareGroup,
  type AffectedSide,
  type TodayPrescribedExerciseItem,
} from '@drtechcares/api-client';
import {
  BIOMETRIC_INDEX_CHANGED_EVENT,
  computeBoundingBoxFromLandmarks,
} from '../lib/faceMatcher';
import { GameCelebrationBurst } from './GameJuiceEffects';
import { AzureNeuralCanvas } from './AzureNeuralCanvas';
import { MorTechMascot } from './MorTechMascot';
import {
  getKioskStepVoiceScript,
  speakNaturalKioskStep,
} from '../utils/kioskNaturalVoice';
import { playGameSfx } from '../lib/gameUiSfx';
import { normalizePatientRecord, normalizePatientRecordList } from '../lib/patientHydration';
import { upsertPatientStaffUserInSupabase } from '../utils/unifyPatientDirectory';
import {
  BIOMETRIC_CENTERED_COSINE_THRESHOLD,
  BIOMETRIC_ENGINE_ID,
  BIOMETRIC_MATCH_THRESHOLD,
  REQUIRED_MATCH_STREAK,
  captureAndExtractOcularIris256,
  captureCanonicalFaceSnapshot,
  captureCanonicalFaceSnapshotWithMetrics,
  captureWideCanonicalFaceFallback,
  computeBestMultiAngleSimilarity,
  computeDistanceInvariantCraniofacialRatios12,
  cosineSimilarityNormalized,
  createCrossDistanceVariantCanvas,
  createMirroredCanvasSnapshot,
  extractCanonicalFaceDescriptor,
  fuseFarFaceBurstToCanvas,
  getHumanEngineTelemetry,
  readLocalBiometricVault,
  reconcileLocalBiometricCachesWithCloud,
  warmupBiometricEngine,
  type OcularIrisCaptureResult,
} from '../lib/biometricEngine';
import {
  convertVaultProfilesToPatientRecords,
  loadAllProfilesFromPermanentIdb,
} from '../lib/permanentBiometricVault';
import {
  KioskBiometricScanProfiler,
  type BiometricLivenessCue,
  type KioskProfilerLiveSnapshot,
} from '../lib/biometricScanProfiler';
import {
  computeContrastNormalizedSharpness,
  resolveKioskReadinessGuidance,
  smoothBiometricBox,
  smoothFacialLandmarks,
  type SmoothedBoxState,
} from '../lib/biometricTrackerSmoothing';
import {
  getCachedHandLandmarker,
  getCachedPoseLandmarker,
  getCachedPrimaryFaceLandmarker,
  getCachedRoiFaceLandmarker,
  getNextMonotonicHandDetectTs,
  getNextMonotonicPoseDetectTs,
  getNextMonotonicVideoDetectTs,
  getVisionWarmupTelemetry,
  preloadRehabPosePipeline,
} from '../lib/biometricVisionCache';
import {
  CONFIRM_AUTO_ZOOM_FACE_ROI_MARGIN,
  CONFIRM_AUTO_ZOOM_MAX_FACTOR,
  CONFIRM_AUTO_ZOOM_TARGET_FACE_H,
  CONFIRM_OWNER_ANCHOR_HOLD_MS,
  computeConfirmAutoZoomRoi,
  computeConfirmAutoZoomTransform,
  computeConfirmGestureAutoZoomRoi,
  computeObjectCoverLayout,
  computeOwnerFaceBoxMetrics,
  drawOwnerBiometricOverlayOnCanvas,
  evaluateOwnerBoundKinematicHands,
  isPoseSkeletonLinkedToOwnerFace,
  mapRoiLandmarksToFullFrame,
  seedConfirmAutoZoomFromBox,
  selectOwnerAnchoredFace,
  smoothOwnerFaceBoxMetrics,
  verifyOwnerFace1to1,
  type OwnerBiometricTemplate,
  type OwnerBoundHandEvaluation,
  type OwnerFaceBoxMetrics,
  type OwnerLockRoiRect,
  type OwnerLockStatus,
} from '../lib/ownerBiometricLock';
import {
  analyzeWebcamTrueDepth3D,
  drawAppleTrueDepthMeshOverlay,
} from '../lib/appleFaceIdEngine';
import {
  RustFaceAutoZoomController,
  RustParallax3DTracker,
  RustRppgHeartbeatMonitor,
  analyzeLiveVideoFaceAntiSpoofWasm,
  initRustBiometricsWasm,
  type CrossDistanceSynthMode,
  type RustFaceAutoZoomState,
} from '../lib/rustBiometricsWasm';
import {
  KIOSK_AUTO_ZOOM_MAX_FACTOR,
  KIOSK_AUTO_ZOOM_TARGET_FACE_H,
  KIOSK_TELEPHOTO_ROI_MAX_LONG_SIDE_PX,
  KioskCameraAutoFocusController,
  KioskFarRangePyramidScanner,
  getUprightVideoDimensions,
  mapTileLandmarksToFullFrame,
  mapUprightPointToRawVideo,
  prepareUprightVideoSource,
  type NormalizedRoiRect,
} from '../lib/kioskLongRangeVision';
import { AppleFaceIdGlyph } from './AppleFaceIdGlyph';
import { useClinicalI18n, type ClinicalLang } from '@drtechcares/clinical-i18n';
import {
  buildTtsProxyUrl,
  cancelAllKioskVoiceSpeech,
  getSeniorVoiceToggleLabel,
  pickSpeechVoice,
  readStoredKioskVoiceMuted,
  sanitizeSpeechText,
  subscribeKioskVoiceMuted,
  writeStoredKioskVoiceMuted,
  type VoiceCoachLanguage,
} from './VoiceCoachBanner';
import {
  alignFaceTo112,
  BiologicalLivenessTracker,
  captureDownscaledContextFrame,
  computeEyeRollAngleDeg,
  computeHeadZoneRoiFromFaceBox,
  computeHeadZoneRoiFromPose,
  evaluateLivenessAndPose,
  extractGeometricAnthropometricRatios,
  inspectBiometricFrame3D,
  listClinicalCameraDevices,
  openBestAvailableCameraStream,
  remapRoiLandmarksToFrame,
  renderUpscaledRoi256,
  selectClinicalCameraDeviceId,
  selectPrimaryFace,
  type BiologicalLivenessReport,
  type BiometricVerificationJson,
  type ClinicalCameraDevice,
  type LivenessAndPoseReport,
} from '@drtechcares/face-client';
import { FacePresenceTracker } from '@drtechcares/kiosk-input';
import { POSE_INDEX } from '@drtechcares/pose-engine';
import {
  STRICT_LOGIN_MAX_PITCH_DEG,
  STRICT_LOGIN_MAX_YAW_DEG,
  computeCraniofacialRatios12,
  flipIrisOcularRatios8Horizontally,
  flipOcularIrisPatch256Horizontally,
  flipPatch384Horizontally,
  l2Normalize,
  normalizeOcularIrisPatch256,
  purgeLegacyBiometricCache,
  type GeometricAnthropometricRatios,
} from '@drtechcares/smart-biometric-core';
import {
  useEdgeVisionSocket,
  type EdgeKioskTelemetryPayload,
} from '../hooks/useEdgeVisionSocket';
import {
  KIOSK_AUTH_HOLD_DELAY_MS,
  KineticAuthStatusBadge,
  KineticEmblemSvg,
} from './KineticAuthStatusBadge';
import { DrTechCareMascot } from './DrTechCareMascot';
import { DoctorOtterLiveRig } from './DoctorOtterLiveRig';
import { DrTechCareLogo } from './DrTechCareLogo';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Bell,
  Camera,
  CameraOff,
  ChevronRight,
  FlipHorizontal2,
  Hand,
  Info,
  KeyRound,
  Moon,
  RefreshCw,
  RotateCw,
  ScanFace,
  ShieldCheck,
  Sparkles,
  UserPlus,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';

export const KIOSK_FAST_MATCH_STREAK = 2;
export const KIOSK_STREAK_GRACE_MS = 500;
export const KIOSK_INFERENCE_INTERVAL_MS = 190;
export const KIOSK_INFERENCE_CANVAS_MAX_WIDTH = 320;
export const KIOSK_MIN_CLEAR_FACE_SCORE = 0.65;
export const KIOSK_MIN_CLEAR_FACE_WIDTH_RATIO = 0.18;
export const KIOSK_FAST_UNREGISTERED_FRAMES = 3;
export const KIOSK_FAST_UNREGISTERED_TIMEOUT_MS = 1100;
export const KIOSK_MAX_DECISION_WINDOW_MS = 2600;
export const KIOSK_MAX_DECISION_EVAL_FRAMES = 6;
export const KIOSK_NO_FACE_GUIDANCE_DELAY_MS = 1500;
export const KIOSK_RESCAN_COOLDOWN_MS = 1500;
export const KIOSK_MAX_EXPOSURE_SETTLE_MS = 800;
export const KIOSK_DETECT_MAX_LONG_SIDE_PX = KIOSK_INFERENCE_CANVAS_MAX_WIDTH;

/**
 * Computes an exact aspect-ratio-preserving downscaled canvas size for landmark detection
 * across both landscape (e.g. 1280x720 -> 320x180) and portrait kiosks (e.g. 720x1280 -> 180x320).
 * Never clamps width and height independently, preventing horizontal facial stretching on portrait monitors.
 */
export function computeAspectPreservingDetectSize(
  rawWidth: number,
  rawHeight: number,
  maxLongSide: number = KIOSK_DETECT_MAX_LONG_SIDE_PX,
): { width: number; height: number } {
  const safeW = Math.max(1, Math.round(Number.isFinite(rawWidth) ? rawWidth : 1280));
  const safeH = Math.max(1, Math.round(Number.isFinite(rawHeight) ? rawHeight : 720));
  const longSide = Math.max(safeW, safeH);
  const scale = Math.min(1, Math.max(64, maxLongSide) / longSide);
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
  };
}

/**
 * Non-overlapping async inference mutex with ~190ms (180-220ms) throttle interval so
 * WebGL/WASM face inference never blocks the 60FPS browser render thread or overlaps.
 */
export class AsyncInferenceMutex {
  private inferring = false;
  private lastDispatchMs = -Infinity;
  public readonly minIntervalMs: number;

  constructor(minIntervalMs = KIOSK_INFERENCE_INTERVAL_MS) {
    this.minIntervalMs = Math.max(100, minIntervalMs);
  }

  get isBusy(): boolean {
    return this.inferring;
  }

  canDispatch(nowMs: number): boolean {
    return !this.inferring && nowMs - this.lastDispatchMs >= this.minIntervalMs;
  }

  tryRun<T>(nowMs: number, task: () => Promise<T>): Promise<T> | null {
    if (!this.canDispatch(nowMs)) {
      return null;
    }
    this.inferring = true;
    this.lastDispatchMs = nowMs;
    return Promise.resolve()
      .then(task)
      .finally(() => {
        this.inferring = false;
      });
  }

  reset(): void {
    this.inferring = false;
    this.lastDispatchMs = -Infinity;
  }
}

/**
 * Forgiving fast-scan face readiness gate: accepts any clear, non-spoof face detection
 * (`faceScore >= 0.65` and bounding box width `>= 18%` of frame width) without fragile
 * iris-focus or micro-stillness locks.
 */
export function isClearFaceForFastScan(input: {
  faceScore: number;
  boxWidthRatio: number;
  isSpoof?: boolean;
}): boolean {
  if (input.isSpoof) return false;
  return (
    Number.isFinite(input.faceScore) &&
    input.faceScore >= KIOSK_MIN_CLEAR_FACE_SCORE &&
    Number.isFinite(input.boxWidthRatio) &&
    input.boxWidthRatio >= KIOSK_MIN_CLEAR_FACE_WIDTH_RATIO
  );
}

export interface FastScanStreakState {
  patientId: string | null;
  streak: number;
  scores: number[];
  lastMatchAtMs: number;
  dropoutStartedAtMs: number | null;
}

export function createInitialFastScanStreakState(): FastScanStreakState {
  return {
    patientId: null,
    streak: 0,
    scores: [],
    lastMatchAtMs: -Infinity,
    dropoutStartedAtMs: null,
  };
}

/**
 * Advances the 2-frame fast confirmation streak (`1/2` -> `2/2`) with a 500ms grace buffer
 * before resetting to `0` on transient single-frame dropouts or flicker.
 */
export function stepFastScanStreakWithGrace(
  prev: FastScanStreakState,
  event:
    | { type: 'match'; patientId: string; score: number; nowMs: number }
    | { type: 'dropout'; nowMs: number; forceReset?: boolean },
  options?: { requiredStreak?: number; graceMs?: number },
): FastScanStreakState & { confirmed: boolean; didReset: boolean } {
  const required = Math.max(1, options?.requiredStreak ?? KIOSK_FAST_MATCH_STREAK);
  const graceMs = Math.max(0, options?.graceMs ?? KIOSK_STREAK_GRACE_MS);

  if (event.type === 'match') {
    const withinWindow =
      prev.patientId === event.patientId &&
      Number.isFinite(prev.lastMatchAtMs) &&
      event.nowMs - prev.lastMatchAtMs <= Math.max(3000, graceMs * 6);
    const nextScores = withinWindow ? [...prev.scores, event.score] : [event.score];
    const minScore = Math.min(...nextScores);
    const maxScore = Math.max(...nextScores);
    const stableScores = maxScore - minScore <= 0.12 ? nextScores : [event.score];
    const streak = Math.min(required, stableScores.length);
    return {
      patientId: event.patientId,
      streak,
      scores: stableScores,
      lastMatchAtMs: event.nowMs,
      dropoutStartedAtMs: null,
      confirmed: streak >= required,
      didReset: false,
    };
  }

  if (event.forceReset || prev.streak === 0 || !prev.patientId) {
    return {
      ...createInitialFastScanStreakState(),
      confirmed: false,
      didReset: prev.streak > 0,
    };
  }

  const dropoutStart = prev.dropoutStartedAtMs ?? event.nowMs;
  if (event.nowMs - dropoutStart <= graceMs) {
    return {
      ...prev,
      dropoutStartedAtMs: dropoutStart,
      confirmed: false,
      didReset: false,
    };
  }

  return {
    ...createInitialFastScanStreakState(),
    confirmed: false,
    didReset: true,
  };
}

/**
 * Formats the Kiosk Supabase sync status pill clearly so staff and patients see both
 * face-verified accounts ready for scanning and total registered patients when PENDING
 * accounts exist in `public.patients`.
 */
export function formatKioskSupabaseSyncBadgeLabel(
  verifiedCount: number,
  totalPatients: number,
): string {
  const safeVerified = Math.max(0, Math.round(Number.isFinite(verifiedCount) ? verifiedCount : 0));
  const safeTotal = Math.max(0, Math.round(Number.isFinite(totalPatients) ? totalPatients : 0));
  if (safeTotal > safeVerified) {
    return `ซิงก์ใบหน้าพร้อมสแกนจาก Supabase: ${safeVerified} บัญชี (คนไข้ในระบบทั้งหมด ${safeTotal} บัญชี)`;
  }
  return `ซิงก์ฐานข้อมูลใบหน้าจาก Supabase สำเร็จ: ${safeVerified} บัญชี`;
}
export const KIOSK_OVERLAY_MIN_INTERVAL_MS = 32;
export const KIOSK_IDLE_STANDBY_TIMEOUT_MS = 45000;
export const KIOSK_NOT_FOUND_IDLE_STANDBY_MS = 60000;
export const KIOSK_NOT_FOUND_VOICE_PROMPT_TH =
  'ไม่พบบัญชีในระบบครับ กรุณากดปุ่มสมัครบัญชี เพื่อลงทะเบียนคนไข้ใหม่ก่อนใช้งานนะครับ';

export function shouldAutoReturnToStandby(params: {
  hasCallback: boolean;
  staffModalOpen: boolean;
  hasVerifiedModal: boolean;
  isFaceDetected: boolean;
  scanStage: string;
  idleElapsedMs: number;
}): boolean {
  if (!params.hasCallback || params.staffModalOpen || params.hasVerifiedModal) {
    return false;
  }
  if (params.scanStage === 'not_found' || params.scanStage === 'system_error') {
    return params.idleElapsedMs >= KIOSK_NOT_FOUND_IDLE_STANDBY_MS;
  }
  if (params.isFaceDetected) {
    return false;
  }
  return params.idleElapsedMs >= KIOSK_IDLE_STANDBY_TIMEOUT_MS;
}

export function shouldTriggerFastNotFoundVerdict(params: {
  candidatesLoaded: boolean;
  humanWarmupReady: boolean;
  documentHidden: boolean;
  isAmbiguous: boolean;
  isSpoof: boolean;
  bioVerified: boolean;
  matchStreak: number;
  hasMatchedPatient?: boolean;
  unmatchedClearFrames: number;
  unmatchedElapsedMs: number;
  inRescanCooldown: boolean;
  hasZeroCandidates: boolean;
  totalEvaluatedFrames?: number;
  totalDecisionElapsedMs?: number;
  serverRejectedCount?: number;
  systemError?: boolean;
}): boolean {
  if (
    !params.candidatesLoaded ||
    !params.humanWarmupReady ||
    params.documentHidden ||
    params.isSpoof ||
    params.inRescanCooldown ||
    params.systemError ||
    params.hasMatchedPatient
  ) {
    return false;
  }
  if ((params.serverRejectedCount ?? 0) >= 1) {
    return true;
  }
  if (
    (params.totalEvaluatedFrames ?? 0) >= KIOSK_MAX_DECISION_EVAL_FRAMES &&
    (params.totalDecisionElapsedMs ?? 0) >= KIOSK_MAX_DECISION_WINDOW_MS
  ) {
    return true;
  }
  if (params.isAmbiguous || params.matchStreak > 0) {
    return false;
  }
  if (params.hasZeroCandidates) {
    return (
      params.unmatchedClearFrames >= 2 ||
      params.unmatchedElapsedMs >= KIOSK_FAST_UNREGISTERED_TIMEOUT_MS
    );
  }
  return (
    params.unmatchedClearFrames >= KIOSK_FAST_UNREGISTERED_FRAMES ||
    params.unmatchedElapsedMs >= KIOSK_FAST_UNREGISTERED_TIMEOUT_MS
  );
}

export const PASSIVE_LIVENESS_MIN_PIXEL_SHIFT = 0.8;

export interface PassiveLivenessAnchorsPx {
  boxCenterX: number;
  boxCenterY: number;
  noseX?: number;
  noseY?: number;
  jawX?: number;
  jawY?: number;
  yawDeg?: number;
  pitchDeg?: number;
}

/**
 * Passive live-webcam liveness check: detects natural sub-pixel webcam micro-movement
 * (>= 0.8px shift in face box center or nose/jaw landmarks across consecutive frames),
 * natural head movement, or biological blink/liveness WITHOUT forcing exaggerated eye blinks
 * after a registered patient has already matched.
 */
export function evaluatePassiveWebcamLiveness(params: {
  prevAnchors: PassiveLivenessAnchorsPx | null;
  nextAnchors: PassiveLivenessAnchorsPx | null;
  bioBiologicalVerified?: boolean;
  blinkCount?: number;
  isSpoof: boolean;
  alreadyLiveVerified?: boolean;
}): {
  liveVerified: boolean;
  pixelShiftPx: number;
  signalReason: 'spoof' | 'bio_verified' | 'micro_motion' | 'head_motion' | 'retained' | 'pending';
} {
  if (params.isSpoof) {
    return { liveVerified: false, pixelShiftPx: 0, signalReason: 'spoof' };
  }
  if (params.bioBiologicalVerified || (params.blinkCount ?? 0) > 0) {
    return { liveVerified: true, pixelShiftPx: 0, signalReason: 'bio_verified' };
  }
  let maxShiftPx = 0;
  let headAngleDelta = 0;
  if (params.prevAnchors && params.nextAnchors) {
    const boxShift = Math.hypot(
      params.nextAnchors.boxCenterX - params.prevAnchors.boxCenterX,
      params.nextAnchors.boxCenterY - params.prevAnchors.boxCenterY,
    );
    maxShiftPx = Math.max(maxShiftPx, boxShift);
    if (
      params.prevAnchors.noseX !== undefined &&
      params.prevAnchors.noseY !== undefined &&
      params.nextAnchors.noseX !== undefined &&
      params.nextAnchors.noseY !== undefined
    ) {
      maxShiftPx = Math.max(
        maxShiftPx,
        Math.hypot(
          params.nextAnchors.noseX - params.prevAnchors.noseX,
          params.nextAnchors.noseY - params.prevAnchors.noseY,
        ),
      );
    }
    if (
      params.prevAnchors.jawX !== undefined &&
      params.prevAnchors.jawY !== undefined &&
      params.nextAnchors.jawX !== undefined &&
      params.nextAnchors.jawY !== undefined
    ) {
      maxShiftPx = Math.max(
        maxShiftPx,
        Math.hypot(
          params.nextAnchors.jawX - params.prevAnchors.jawX,
          params.nextAnchors.jawY - params.prevAnchors.jawY,
        ),
      );
    }
    if (
      params.prevAnchors.yawDeg !== undefined &&
      params.nextAnchors.yawDeg !== undefined &&
      params.prevAnchors.pitchDeg !== undefined &&
      params.nextAnchors.pitchDeg !== undefined
    ) {
      headAngleDelta = Math.max(
        Math.abs(params.nextAnchors.yawDeg - params.prevAnchors.yawDeg),
        Math.abs(params.nextAnchors.pitchDeg - params.prevAnchors.pitchDeg),
      );
    }
  }
  if (maxShiftPx >= PASSIVE_LIVENESS_MIN_PIXEL_SHIFT) {
    return { liveVerified: true, pixelShiftPx: maxShiftPx, signalReason: 'micro_motion' };
  }
  if (headAngleDelta >= 0.35) {
    return { liveVerified: true, pixelShiftPx: maxShiftPx, signalReason: 'head_motion' };
  }
  if (params.alreadyLiveVerified) {
    return { liveVerified: true, pixelShiftPx: maxShiftPx, signalReason: 'retained' };
  }
  return { liveVerified: false, pixelShiftPx: maxShiftPx, signalReason: 'pending' };
}

/**
 * Normalizes and immediately prepends/upserts a newly registered patient into the Kiosk's
 * active in-memory patient list so newly enrolled users can scan and log in immediately
 * without reloading the page.
 */
export function mergeEnrolledPatientIntoKioskList(
  existing: readonly PatientRecord[],
  incoming: PatientRecord,
): PatientRecord[] {
  const normalized = normalizePatientRecord(incoming, {
    requireRealVectorsForVerified: false,
  });
  const hasVectors = Boolean(
    (normalized.masterEmbedding && normalized.masterEmbedding.length >= 128) ||
      (normalized.angleEmbeddings?.center && normalized.angleEmbeddings.center.length >= 128),
  );
  const readyPatient: PatientRecord = {
    ...normalized,
    faceBiometricStatus: hasVectors ? 'VERIFIED' : normalized.faceBiometricStatus,
    faceFramesCount:
      normalized.faceFramesCount && normalized.faceFramesCount > 0
        ? normalized.faceFramesCount
        : hasVectors
          ? 120
          : 0,
  };
  const incomingIdLo = readyPatient.id.trim().toLowerCase();
  const incomingHnLo = readyPatient.hn.trim().toLowerCase();
  const rest = existing.filter((p) => {
    const pidLo = (p.id ?? '').trim().toLowerCase();
    const hnLo = (p.hn ?? '').trim().toLowerCase();
    if (incomingIdLo && pidLo === incomingIdLo) return false;
    if (incomingHnLo && hnLo === incomingHnLo) return false;
    return true;
  });
  return [readyPatient, ...rest];
}

/**
 * Strictly matches a live 1024D embedding against locally injected newly-registered patients
 * (`faceBiometricStatus === 'VERIFIED'`) using best-of-all-angles cosine similarity while
 * preserving strict identity thresholds so unregistered strangers remain rejected.
 */
export function matchLocalEnrolledPatientsStrict(
  probeEmbedding: readonly number[],
  enrolledPatients: readonly PatientRecord[],
  excludedIds: readonly string[] = [],
  matchThreshold = BIOMETRIC_MATCH_THRESHOLD,
): { patient: PatientRecord; similarity: number; confidencePercent: number } | null {
  if (!probeEmbedding || probeEmbedding.length < 128 || enrolledPatients.length === 0) {
    return null;
  }
  const excludedSet = new Set(excludedIds.map((id) => id.trim().toLowerCase()).filter(Boolean));
  let best: { patient: PatientRecord; similarity: number } | null = null;
  for (const pat of enrolledPatients) {
    if (pat.faceBiometricStatus !== 'VERIFIED') continue;
    if (
      excludedSet.has((pat.id ?? '').trim().toLowerCase()) ||
      excludedSet.has((pat.hn ?? '').trim().toLowerCase())
    ) {
      continue;
    }
    const score = computeBestMultiAngleSimilarity(probeEmbedding, {
      masterEmbedding: pat.masterEmbedding,
      angleEmbeddings: pat.angleEmbeddings,
      exemplarEmbeddings: pat.exemplarEmbeddings,
    });
    if (score.evaluatedCount === 0) continue;
    if (score.maxSimilarity >= matchThreshold && (!best || score.maxSimilarity > best.similarity)) {
      best = { patient: pat, similarity: score.maxSimilarity };
    }
  }
  if (!best) return null;
  return {
    patient: best.patient,
    similarity: best.similarity,
    confidencePercent: Number((Math.min(1, best.similarity) * 100).toFixed(1)),
  };
}

/**
 * Single source of truth for Kiosk face-scan progress shared by both the top status pill
 * and the bottom-right counter so they NEVER contradict each other (`2/2` vs `0/2`).
 */
export function resolveKioskUnifiedScanProgress(params: {
  scanMatchCount: number;
  requiredStreak?: number;
  isMatched: boolean;
  readinessHint?: string | null;
}): {
  clampedCount: number;
  required: number;
  isComplete: boolean;
  topLabel: string;
  counterLabel: string;
  progressPct: number;
} {
  const required = Math.max(1, params.requiredStreak ?? KIOSK_FAST_MATCH_STREAK);
  const clampedCount = params.isMatched
    ? required
    : Math.max(0, Math.min(required, Math.floor(params.scanMatchCount || 0)));
  const isComplete = params.isMatched || clampedCount >= required;
  const counterLabel = `กำลังตรวจสอบใบหน้า... (${clampedCount}/${required})`;
  const topLabel = isComplete
    ? `ยืนยันสำเร็จ! (${required}/${required})`
    : params.readinessHint
      ? params.readinessHint
      : counterLabel;
  const progressPct = isComplete
    ? 100
    : Math.max(18, Math.round((clampedCount / required) * 100));
  return {
    clampedCount,
    required,
    isComplete,
    topLabel,
    counterLabel,
    progressPct,
  };
}

export interface KioskSystemErrorPopupProps {
  reasonCode?: BiometricVerifyReasonCode | null;
  onRescan: () => void;
  onUsePin: () => void;
  onCallStaff: () => void;
}

export function KioskSystemErrorPopup({
  reasonCode = 'SERVER_ERROR',
  onRescan,
  onUsePin,
  onCallStaff,
}: KioskSystemErrorPopupProps) {
  const isRateLimited = reasonCode === 'RATE_LIMITED';
  return (
    <div
      className="fixed inset-0 z-50 bg-[#0F4C81]/45 backdrop-blur-md flex items-center justify-center p-4 sm:p-6 animate-backdrop-fade"
      data-testid="kiosk-system-error-modal"
    >
      <div className="w-[94vw] max-w-3xl rounded-[32px] bg-white border-[3px] border-amber-400/75 shadow-2xl p-7 sm:p-10 md:p-12 text-center animate-popup-spring">
        <div className="mx-auto mb-5 flex h-20 w-20 sm:h-24 sm:w-24 items-center justify-center rounded-3xl border-2 border-amber-300 bg-amber-50 text-amber-600 shadow-sm">
          <AlertTriangle className="h-11 w-11 sm:h-12 sm:w-12" />
        </div>
        <h2 className="text-3xl sm:text-4xl font-black text-amber-800 leading-tight">
          {isRateLimited ? 'กรุณารอสักครู่ก่อนสแกนใหม่' : 'ระบบตรวจสอบขัดข้องชั่วคราว'}
        </h2>
        <p className="text-xl sm:text-2xl font-bold text-slate-700 mt-3 leading-snug">
          {isRateLimited
            ? 'มีการลองสแกนไม่ผ่านหลายครั้งเกินกำหนด กรุณารอสักครู่แล้วลองใหม่ หรือเรียกเจ้าหน้าที่ช่วยเหลือ'
            : 'ระบบตรวจสอบขัดข้องชั่วคราว กรุณาลองใหม่หรือเรียกเจ้าหน้าที่'}
        </p>

        <div className="flex flex-col sm:flex-row gap-4 mt-8">
          <button
            type="button"
            data-testid="system-error-rescan-btn"
            onClick={onRescan}
            className="btn-azure-primary btn-azure-glow text-white font-black text-xl sm:text-2xl px-8 py-5 sm:py-6 rounded-2xl flex-1 inline-flex items-center justify-center gap-3 cursor-pointer"
          >
            <RefreshCw className="w-6 h-6 sm:w-7 sm:h-7 shrink-0" />
            <span>ลองสแกนใหม่อีกครั้ง</span>
          </button>
          <button
            type="button"
            data-testid="system-error-pin-btn"
            onClick={onUsePin}
            className="btn-azure-white font-extrabold text-xl sm:text-2xl px-7 py-5 sm:py-6 rounded-2xl inline-flex items-center justify-center gap-2.5 cursor-pointer"
          >
            <KeyRound className="w-6 h-6 text-[#0284C7] shrink-0" />
            <span>ใช้รหัส PIN 4 หลัก</span>
          </button>
        </div>

        <div className="mt-5 flex justify-center">
          <button
            type="button"
            data-testid="system-error-call-staff-btn"
            onClick={onCallStaff}
            className="btn-azure-soft inline-flex items-center justify-center gap-2 rounded-2xl px-6 py-3.5 text-lg sm:text-xl font-extrabold cursor-pointer"
          >
            <Bell className="w-5 h-5 text-[#0284C7] shrink-0" />
            <span>เรียกเจ้าหน้าที่ช่วยเหลือ</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export interface NotFoundPeekabooOtterStageProps {
  isSpeaking?: boolean;
  className?: string;
}

/**
 * 2.5D clipped clinical counter stage for the Account Not Found screen:
 * Doctor Otter slowly peeks its face up from behind the foreground ledge (peek-a-boo),
 * checks the patient clipboard, and shakes its head + waves paw to signal "not found".
 */
export function NotFoundPeekabooOtterStage({
  isSpeaking = false,
  className = '',
}: NotFoundPeekabooOtterStageProps) {
  return (
    <div
      className={`relative shrink-0 w-[224px] h-[248px] sm:w-[252px] sm:h-[274px] rounded-[28px] overflow-hidden border-2 border-rose-200/95 bg-gradient-to-b from-sky-50/95 via-white to-rose-100/85 shadow-[inset_0_2px_14px_rgba(225,29,72,0.08)] select-none ${className}`}
      data-testid="drtechcare-mascot"
      data-character="mortech-sea-otter"
      data-render-style="3d"
      data-pose="not-found-peekaboo"
      data-speaking={isSpeaking ? 'true' : 'false'}
      role="img"
      aria-label="น้องหมอเทคค่อยๆ โผล่หน้าขึ้นมาเหมือนการจ๊ะเอ๋และทำท่าทางไม่พบบัญชี"
    >
      {/* Soft radial clinical spotlight behind Doctor Otter */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(circle at 50% 42%, rgba(255,255,255,0.98) 0%, rgba(224,242,254,0.74) 54%, rgba(255,228,230,0.9) 100%)',
        }}
      />

      {/* Clipped viewport keeping torso tucked behind the foreground clinical desk rim */}
      <div
        data-testid="not-found-peekaboo-stage"
        className="absolute inset-x-0 top-0 bottom-[18px] z-10 overflow-hidden flex items-end justify-center"
      >
        <div
          className="h-full aspect-[318/420] max-w-full translate-y-[4px]"
          style={{
            filter: 'drop-shadow(0 12px 20px rgba(15, 76, 129, 0.2))',
          }}
        >
          <DoctorOtterLiveRig
            mode="not-found-peekaboo"
            speaking={isSpeaking}
            altText="น้องหมอเทคค่อยๆ โผล่หน้าจ๊ะเอ๋ ส่องแว่นขยาย และกอดอกทำสัญลักษณ์ไม่พบบัญชี"
          />
        </div>
      </div>

      {/* Foreground 2.5D curved clinical desk ledge + subtle chevron cue toward CTA */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-[21px] rounded-t-[16px] border-t-2 border-rose-200/95 bg-gradient-to-b from-white via-rose-50 to-rose-100 shadow-[0_-4px_10px_rgba(190,18,60,0.08)] flex items-center justify-center"
      >
        <svg viewBox="0 0 28 10" className="h-2.5 w-7" fill="none">
          <path
            d="M4 3 L14 7.5 L24 3"
            stroke="#FB7185"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>
    </div>
  );
}

export interface UnregisteredFaceSignupPopupProps {
  scanKey: number;
  isSpeaking?: boolean;
  onRegisterNewPatient: () => void;
  onRescan: () => void;
  onCallStaff: () => void;
}

export function UnregisteredFaceSignupPopup({
  scanKey,
  isSpeaking = false,
  onRegisterNewPatient,
  onRescan,
  onCallStaff,
}: UnregisteredFaceSignupPopupProps) {
  return (
    <div
      className="fixed inset-0 z-50 bg-[#0F4C81]/45 backdrop-blur-md flex items-center justify-center p-4 sm:p-6 animate-backdrop-fade"
      data-testid="unregistered-face-signup-modal"
    >
      <div className="w-[94vw] max-w-2xl rounded-[28px] bg-white border-2 border-rose-200/90 shadow-2xl p-6 sm:p-8 text-center animate-popup-spring">
        <div
          data-testid="kiosk-not-found-feedback-panel"
          className="rounded-3xl border border-rose-200/80 bg-rose-50/60 p-5 sm:p-6 flex flex-col sm:flex-row items-center gap-5 sm:gap-6 text-center sm:text-left"
        >
          <NotFoundPeekabooOtterStage key={`not-found-otter-${scanKey}`} isSpeaking={isSpeaking} />
          <div className="min-w-0 flex-1">
            <h2 className="text-2xl sm:text-[26px] font-bold tracking-tight text-rose-700 leading-snug">
              ไม่พบบัญชีผู้ป่วยในระบบ
            </h2>
            <p className="text-base sm:text-lg font-medium text-slate-600 mt-2 leading-relaxed">
              ยังไม่ได้ลงทะเบียนในระบบ
              <br />
              กรุณาสมัครบัญชีใหม่ก่อนเริ่มฝึก
            </p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-3.5 mt-6">
          <button
            type="button"
            data-testid="unregistered-signup-btn"
            onClick={onRegisterNewPatient}
            className="btn-azure-primary btn-azure-glow text-white font-bold text-lg sm:text-xl px-6 py-4 rounded-2xl flex-1 inline-flex items-center justify-center gap-2.5 cursor-pointer whitespace-nowrap"
          >
            <UserPlus className="w-6 h-6 shrink-0" />
            <span>สมัครบัญชีใหม่</span>
          </button>
          <button
            type="button"
            data-testid="unregistered-rescan-btn"
            onClick={onRescan}
            className="btn-azure-white font-bold text-lg sm:text-xl px-6 py-4 rounded-2xl inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className="w-5 h-5 shrink-0 text-[#0284C7]" />
            <span>สแกนใหม่</span>
          </button>
        </div>

        <div className="mt-4 flex justify-center">
          <button
            type="button"
            data-testid="unregistered-call-staff-btn"
            onClick={onCallStaff}
            className="btn-azure-soft inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-base sm:text-lg font-bold cursor-pointer whitespace-nowrap"
          >
            <Bell className="w-4 h-4 text-[#0284C7] shrink-0" />
            <span>เรียกเจ้าหน้าที่</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export interface KioskLoginSuccessPayload {
  patient: {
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
  };
  todayRoutine: DailyScheduleDay | null;
  confidencePercent: number;
  rehabSchedules?: RehabScheduleItem[];
  recentSessions?: RehabSessionRecord[];
  todayExercises?: TodayPrescribedExerciseItem[];
  hasAppointmentToday?: boolean;
  completedToday?: boolean;
  biometricTemplate?: OwnerBiometricTemplate;
}

export function buildKioskLoginSuccessPayload(params: {
  patient: {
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
  };
  confidencePercent: number;
  todayRoutine?: DailyScheduleDay | null;
  rehabSchedules?: RehabScheduleItem[];
  recentSessions?: RehabSessionRecord[];
  serverTodayExercises?: TodayPrescribedExerciseItem[];
  serverCompletedToday?: boolean;
  indexEntry?: PatientBiometricIndexEntry | null;
  directBiometricTemplate?: OwnerBiometricTemplate;
}): KioskLoginSuccessPayload {
  const resolvedSchedules = params.rehabSchedules ?? params.indexEntry?.rehabSchedules;
  const resolvedRoutine = params.todayRoutine ?? params.indexEntry?.todayRoutine ?? null;
  const serverExercises = params.serverTodayExercises ?? params.indexEntry?.todayExercises;
  const nowDate = new Date();
  const todayIso = formatLocalIsoDate(nowDate);
  const hasPendingActiveToday = (resolvedSchedules ?? []).some(
    (s) => s.scheduledDate === todayIso && s.status === 'ACTIVE',
  );
  if (hasPendingActiveToday) {
    // A fresh ACTIVE course was added for today — clear any stale local completion flag from earlier rounds
    clearPatientCompletedTodayInStorage([params.patient.id, params.patient.hn], todayIso);
  }
  const storedDone =
    !hasPendingActiveToday &&
    (isPatientCompletedTodayInStorage(params.patient.id, todayIso) ||
      isPatientCompletedTodayInStorage(params.patient.hn, todayIso));
  const completedOverride = hasPendingActiveToday
    ? false
    : Boolean(params.serverCompletedToday || params.indexEntry?.completedToday || storedDone);
  const todaySchedule = resolveTodayPatientSchedule({
    rehabSchedules: resolvedSchedules,
    rehabSessions: params.recentSessions,
    todayRoutine: resolvedRoutine,
    nextAppointmentDate: params.patient.nextAppointmentDate,
    fallbackNextAppointmentDate: params.patient.nextAppointmentDate,
    serverTodayExercises: serverExercises,
    completedTodayOverride: completedOverride,
    now: nowDate,
  });
  const biometricTemplate: OwnerBiometricTemplate | undefined =
    params.directBiometricTemplate ??
    (params.indexEntry &&
    Array.isArray(params.indexEntry.masterEmbedding) &&
    params.indexEntry.masterEmbedding.length > 0
      ? {
          patientId: params.patient.id,
          hn: params.patient.hn,
          fullName: params.patient.fullName,
          masterEmbedding: params.indexEntry.masterEmbedding,
          angleEmbeddings: params.indexEntry.angleEmbeddings,
          ...(Array.isArray(params.indexEntry.exemplarEmbeddings) &&
          params.indexEntry.exemplarEmbeddings.length > 0
            ? { exemplarEmbeddings: params.indexEntry.exemplarEmbeddings }
            : {}),
          ...(params.indexEntry.biometricEngine
            ? { biometricEngine: params.indexEntry.biometricEngine }
            : {}),
          geometricRatios: params.indexEntry.geometricRatios,
        }
      : undefined);
  return {
    patient: {
      ...params.patient,
      nextAppointmentDate: todaySchedule.nextAppointmentDate,
    },
    todayRoutine: resolvedRoutine,
    confidencePercent: params.confidencePercent,
    rehabSchedules: resolvedSchedules ?? [],
    recentSessions: params.recentSessions ?? [],
    todayExercises: todaySchedule.todayExercises,
    hasAppointmentToday: todaySchedule.hasAppointmentToday,
    completedToday: todaySchedule.completedToday,
    ...(biometricTemplate ? { biometricTemplate } : {}),
  };
}

interface KioskBiometricLoginViewProps {
  apiClient: DrTechCaresApiClient;
  kioskId?: string;
  staffModalOpen?: boolean;
  recentlyEnrolledPatient?: PatientRecord | null;
  onRecentlyEnrolledConsumed?: () => void;
  onPatientAuthenticated: (payload: KioskLoginSuccessPayload) => void;
  onOpenStaffLogin: () => void;
  onOpenStaffRegister: () => void;
  onOpenTelemetrySimulator?: () => void;
  onReturnToStandby?: () => void;
}

type LangButtonOption = {
  code: ClinicalLang;
  prefix: string;
  label: string;
  numberedLabel: string;
  ttsLang: VoiceCoachLanguage;
  bcp47: string;
};

const LANG_OPTIONS: LangButtonOption[] = [
  { code: 'th', prefix: 'TH', label: 'ไทย', numberedLabel: '1. ไทย', ttsLang: 'th', bcp47: 'th-TH' },
  { code: 'en', prefix: 'EN', label: 'ENG', numberedLabel: '2. อังกฤษ (EN)', ttsLang: 'en', bcp47: 'en-US' },
  { code: 'cn', prefix: 'CN', label: '中文', numberedLabel: '3. จีน (中文)', ttsLang: 'zh', bcp47: 'zh-CN' },
];

export interface KioskVerifiedModalCopy {
  confidenceBadge: string;
  hnAndNextAppointment: string;
  openingCamera: string;
  speechCornerBadge: string;
  speechListenBanner: string;
  speechEarlyRaiseBanner: string;
  speechBarHeader: string;
  gestureDetectedPill: string;
  gestureSingleHandPill: string;
  gestureLoadingPill: string;
  gestureReadyPill: string;
  startBtnHolding: string;
  startBtnIdle: string;
  backBtn: string;
  telemetryBtn: string;
  notMeBtn: string;
  voiceGreeting: string;
}

export const VERIFIED_HAND_HOLD_MS = 2000;
export const HAND_SWITCH_GRACE_MS = 600;
export const HAND_GLITCH_GRACE_MS = 250;
export const VERIFIED_MODAL_SPEECH_RATE = 1.12;
export const VERIFIED_MODAL_TTS_STALL_TIMEOUT_MS = 2500;

export interface ActiveVideoCandidateLike {
  readyState: number;
  videoWidth: number;
  videoHeight?: number;
  paused?: boolean;
  ended?: boolean;
  currentTime?: number;
}

/**
 * Selects the actively playing camera `<video>` element during the post-match `Success`
 * confirmation card so face tracking and dual-hand raise detection NEVER read from a
 * paused or frozen video element.
 */
export function resolvePostMatchActiveVideoElement<T extends ActiveVideoCandidateLike>(
  confirmVideo: T | null | undefined,
  scanVideo: T | null | undefined,
): T | null {
  const isLivePlaying = (el: T | null | undefined): boolean =>
    Boolean(el && el.readyState >= 2 && el.videoWidth > 0 && !el.paused && !el.ended);

  if (confirmVideo && isLivePlaying(confirmVideo)) return confirmVideo;
  if (scanVideo && isLivePlaying(scanVideo)) return scanVideo;
  if (confirmVideo && confirmVideo.readyState >= 2 && confirmVideo.videoWidth > 0) {
    return confirmVideo;
  }
  if (scanVideo && scanVideo.readyState >= 2 && scanVideo.videoWidth > 0) {
    return scanVideo;
  }
  return confirmVideo ?? scanVideo ?? null;
}

export interface PostMatchGestureGateState {
  targetFaceBox: OwnerFaceBoxMetrics | null;
  smoothedFaceBox: OwnerFaceBoxMetrics | null;
  holdMs: number;
  lastRaisedAtMs: number;
  leftHandRaised: boolean;
  rightHandRaised: boolean;
  bothHandsRaised: boolean;
  confirmed: boolean;
  handEval: OwnerBoundHandEvaluation | null;
}

export function createInitialPostMatchGestureGateState(): PostMatchGestureGateState {
  return {
    targetFaceBox: null,
    smoothedFaceBox: null,
    holdMs: 0,
    lastRaisedAtMs: -Infinity,
    leftHandRaised: false,
    rightHandRaised: false,
    bothHandsRaised: false,
    confirmed: false,
    handEval: null,
  };
}

/**
 * Pure 60FPS frame stepper for the `post_match_gesture_gate` mode inside the Kiosk `Success`
 * confirmation card:
 * 1. Smoothly tracks the live owner face bounding box on every frame (including during speech).
 * 2. Evaluates dual-detector hand landmarks + pose wrists to update left/right hand badges.
 * 3. Smoothly accumulates the 4.0-second dual-hand hold timer (`deltaMs / 1000`) with a
 *    250ms brief-drop grace buffer and gentle decay, triggering confirmation at >= 4.0s.
 */
export function stepPostMatchGestureGateFrame(
  prev: PostMatchGestureGateState,
  input: {
    nowMs: number;
    dtMs: number;
    speechBlocked: boolean;
    ownerName: string;
    ownerFaceVerified: boolean;
    faceLandmarks?: ReadonlyArray<{ x: number; y: number }> | null;
    faceCount: number;
    hands: ReadonlyArray<ReadonlyArray<{ x: number; y: number }>>;
    pose?: ReadonlyArray<{ x: number; y: number; visibility?: number }> | null;
    poseCount?: number;
    videoW: number;
    videoH: number;
    canvasW: number;
    canvasH: number;
    runInference?: boolean;
  },
): PostMatchGestureGateState & {
  progress: number;
  holdSeconds: number;
  isGuardBlocked: boolean;
  shouldProceedToExercise: boolean;
} {
  let targetFaceBox = prev.targetFaceBox;
  let handEval = prev.handEval;
  let leftHandRaised = prev.leftHandRaised;
  let rightHandRaised = prev.rightHandRaised;
  let bothHandsRaised = prev.bothHandsRaised;
  let holdMs = prev.holdMs;
  let lastRaisedAtMs = prev.lastRaisedAtMs;

  if (input.runInference !== false) {
    targetFaceBox =
      input.faceLandmarks && input.faceLandmarks.length >= 10 && input.faceCount > 0
        ? computeOwnerFaceBoxMetrics(
            input.faceLandmarks,
            input.videoW,
            input.videoH,
            input.canvasW,
            input.canvasH,
          )
        : null;
  }

  const smoothedFaceBox = smoothOwnerFaceBoxMetrics(prev.smoothedFaceBox, targetFaceBox, input.dtMs);

  if (input.speechBlocked) {
    return {
      targetFaceBox,
      smoothedFaceBox,
      holdMs: 0,
      lastRaisedAtMs: -Infinity,
      leftHandRaised: false,
      rightHandRaised: false,
      bothHandsRaised: false,
      confirmed: false,
      handEval: null,
      progress: 0,
      holdSeconds: 0,
      isGuardBlocked: false,
      shouldProceedToExercise: false,
    };
  }

  let isGuardBlocked = false;
  if (input.runInference !== false) {
    handEval = evaluateOwnerBoundKinematicHands({
      ownerFaceVerified: input.ownerFaceVerified,
      ownerFaceBox: targetFaceBox,
      faceCount: input.faceCount,
      ownerName: input.ownerName,
      hands: input.hands,
      pose: input.pose,
      poseCount: input.poseCount,
      videoW: input.videoW,
      videoH: input.videoH,
      canvasW: input.canvasW,
      canvasH: input.canvasH,
    });
    isGuardBlocked =
      handEval.status === 'IMPOSTOR_FACE' ||
      handEval.status === 'NO_OWNER_FACE' ||
      handEval.status === 'MULTI_PERSON' ||
      handEval.status === 'INTRUDER_HAND';

    if (isGuardBlocked) {
      leftHandRaised = false;
      rightHandRaised = false;
      bothHandsRaised = false;
      holdMs = 0;
      lastRaisedAtMs = -Infinity;
    } else {
      leftHandRaised = handEval.leftUp;
      rightHandRaised = handEval.rightUp;
      bothHandsRaised = handEval.bothUp;
    }
  } else if (handEval) {
    isGuardBlocked =
      handEval.status === 'IMPOSTOR_FACE' ||
      handEval.status === 'NO_OWNER_FACE' ||
      handEval.status === 'MULTI_PERSON' ||
      handEval.status === 'INTRUDER_HAND';
  }

  const holdStep = stepVerifiedHandHold({
    bothHandsNow: bothHandsRaised && !isGuardBlocked,
    speechBlocked: isGuardBlocked,
    nowMs: input.nowMs,
    dtMs: input.dtMs,
    lastRaisedAtMs: isGuardBlocked ? -Infinity : lastRaisedAtMs,
    holdMs: isGuardBlocked ? 0 : holdMs,
  });

  const confirmed = prev.confirmed || holdStep.confirmed;
  return {
    targetFaceBox,
    smoothedFaceBox,
    holdMs: holdStep.holdMs,
    lastRaisedAtMs: holdStep.lastRaisedAtMs,
    leftHandRaised,
    rightHandRaised,
    bothHandsRaised: holdStep.detected,
    confirmed,
    handEval,
    progress: holdStep.progress,
    holdSeconds: holdStep.holdMs / 1000,
    isGuardBlocked,
    shouldProceedToExercise: !prev.confirmed && holdStep.confirmed,
  };
}

export function computeWelcomeSpeechFallbackMs(greetingText: string): number {
  return Math.max(3500, greetingText.trim().length * 75);
}

export function isVerifiedModalSpeechBlocked(params: {
  speechDone: boolean;
  browserSpeaking?: boolean;
  voiceMuted?: boolean;
}): boolean {
  if (params.voiceMuted) return false;
  return !params.speechDone || Boolean(params.browserSpeaking);
}

export type KioskFaceOverlayVariant = 'SPOOF' | 'LIVENESS' | 'UNREGISTERED' | 'CONFIRMING' | 'VERIFIED';

export interface KioskFaceBoundingBoxOverlay {
  variant: KioskFaceOverlayVariant;
  boxColor: 'rose' | 'amber' | 'blue' | 'emerald';
  label: string;
  subLabel: string | null;
  displayName: string | null;
}

/**
 * Resolves Kiosk face bounding-box visual state with strict zero-leak privacy:
 * NEVER returns a candidate name when rawCosine < 0.84, centeredCosine < 0.80, or before 6/6 streak completes.
 */
export function resolveKioskFaceBoundingBoxOverlay(params: {
  isSpoof: boolean;
  isBioVerified: boolean;
  rawCosine: number;
  centeredCosine?: number;
  hasEvaluatedMatch?: boolean;
  gatePassed?: boolean;
  streak: number;
  requiredStreak: number;
  confirmedCandidateName: string | null;
  confirmedCandidateHn?: string | null;
  distanceM?: number;
  confidencePercent?: number;
  isLongRange?: boolean;
  isAmbiguous?: boolean;
}): KioskFaceBoundingBoxOverlay {
  if (params.isSpoof) {
    return {
      variant: 'SPOOF',
      boxColor: 'rose',
      label: 'ตรวจพบความเสี่ยง Spoof (ภาพถ่าย/หน้าจอมือถือ)',
      subLabel: null,
      displayName: null,
    };
  }
  if (!params.isBioVerified) {
    const required = Math.max(1, params.requiredStreak || REQUIRED_MATCH_STREAK);
    const clampedStreak = Math.max(0, Math.min(required, params.streak));
    return {
      variant: 'LIVENESS',
      boxColor: 'blue',
      label:
        clampedStreak > 0
          ? 'กำลังยืนยันใบหน้าจริง...'
          : params.isLongRange
            ? 'พบใบหน้าจากระยะไกล — กำลังยืนยันใบหน้าจริง...'
            : 'กำลังยืนยันใบหน้าจริง...',
      subLabel: `ระยะ ${(params.distanceM ?? 1.8).toFixed(1)} ม.`,
      displayName: null,
    };
  }
  const required = Math.max(1, params.requiredStreak || REQUIRED_MATCH_STREAK);
  const clampedStreak = Math.max(0, Math.min(required, params.streak));
  const centeredOk =
    params.centeredCosine === undefined ||
    params.centeredCosine >= BIOMETRIC_CENTERED_COSINE_THRESHOLD;
  const gate1Ok = params.rawCosine >= BIOMETRIC_MATCH_THRESHOLD && centeredOk;

  if (
    gate1Ok &&
    params.gatePassed !== false &&
    clampedStreak >= required &&
    params.confirmedCandidateName &&
    !params.isAmbiguous
  ) {
    const pct = (params.confidencePercent ?? params.rawCosine * 100).toFixed(1);
    const fullLabel = params.confirmedCandidateHn
      ? `ยืนยันเจ้าของบัญชี: ${params.confirmedCandidateName} (${params.confirmedCandidateHn})`
      : `ยืนยันเจ้าของบัญชี: ${params.confirmedCandidateName}`;
    return {
      variant: 'VERIFIED',
      boxColor: 'emerald',
      label: fullLabel,
      subLabel: `ความตรงกัน ${pct}% (${clampedStreak}/${required})`,
      displayName: params.confirmedCandidateName,
    };
  }
  if (gate1Ok && params.gatePassed !== false && clampedStreak >= 1 && !params.isAmbiguous) {
    return {
      variant: 'CONFIRMING',
      boxColor: 'blue',
      label: `กำลังตรวจสอบใบหน้า... (${clampedStreak}/${required})`,
      subLabel: `ระยะ ${(params.distanceM ?? 1.8).toFixed(1)} ม.`,
      displayName: null,
    };
  }
  if (params.isAmbiguous) {
    return {
      variant: 'UNREGISTERED',
      boxColor: 'amber',
      label: 'พบใบหน้าตรงกับหลายบัญชีในระบบ — กรุณามองตรงหรือแจ้งเจ้าหน้าที่ตรวจสอบบัญชีซ้ำ',
      subLabel: null,
      displayName: null,
    };
  }
  if (params.hasEvaluatedMatch && (!gate1Ok || params.gatePassed === false)) {
    return {
      variant: 'UNREGISTERED',
      boxColor: 'rose',
      label: 'ไม่พบบัญชีที่ตรงกับใบหน้านี้ (กรุณาลงทะเบียนคนไข้ใหม่ก่อนใช้งาน)',
      subLabel: null,
      displayName: null,
    };
  }
  return {
    variant: 'UNREGISTERED',
    boxColor: 'amber',
    label: `กำลังตรวจสอบใบหน้า... (${clampedStreak}/${required})`,
    subLabel: null,
    displayName: null,
  };
}

export function evaluateStrictTwoHandsForStartModal(
  hands: ReadonlyArray<ReadonlyArray<{ x: number; y: number }>>,
  pose?: ReadonlyArray<{ x: number; y: number; visibility?: number }> | null,
): {
  leftUp: boolean;
  rightUp: boolean;
  bothUp: boolean;
  singleOnly: boolean;
} {
  const raisedHands = hands.filter((h) => h.length >= 21 && (h[0]?.y ?? 1) <= 0.88);
  let leftUp = false;
  let rightUp = false;

  if (raisedHands.length >= 2) {
    for (let i = 0; i < raisedHands.length; i += 1) {
      for (let j = i + 1; j < raisedHands.length; j += 1) {
        const a = raisedHands[i][9] ?? raisedHands[i][0];
        const b = raisedHands[j][9] ?? raisedHands[j][0];
        if (Math.hypot(a.x - b.x, a.y - b.y) >= 0.05) {
          leftUp = true;
          rightUp = true;
        }
      }
    }
  }

  if (!leftUp || !rightUp) {
    for (const h of raisedHands) {
      const anchor = h[9] ?? h[0];
      const mirroredX = 1 - anchor.x;
      if (mirroredX < 0.5) leftUp = true;
      else rightUp = true;
    }
  }

  if (pose && pose.length >= 21) {
    const lSh = pose[POSE_INDEX.LEFT_SHOULDER];
    const rSh = pose[POSE_INDEX.RIGHT_SHOULDER];
    const lWr = pose[POSE_INDEX.LEFT_WRIST];
    const rWr = pose[POSE_INDEX.RIGHT_WRIST];
    const lShY = lSh && (lSh.visibility ?? 1) >= 0.3 ? lSh.y : 0.72;
    const rShY = rSh && (rSh.visibility ?? 1) >= 0.3 ? rSh.y : 0.72;
    if (lWr && (lWr.visibility ?? 0) >= 0.35 && lWr.y <= Math.min(0.82, lShY + 0.06)) {
      if (1 - lWr.x < 0.5) leftUp = true;
      else rightUp = true;
    }
    if (rWr && (rWr.visibility ?? 0) >= 0.35 && rWr.y <= Math.min(0.82, rShY + 0.06)) {
      if (1 - rWr.x < 0.5) leftUp = true;
      else rightUp = true;
    }
  }

  const bothUp = leftUp && rightUp;
  return {
    leftUp,
    rightUp,
    bothUp,
    singleOnly: (leftUp || rightUp) && !bothUp,
  };
}

export function stepVerifiedHandHold(input: {
  bothHandsNow?: boolean;
  anyHandNow?: boolean;
  speechBlocked?: boolean;
  nowMs: number;
  dtMs: number;
  lastRaisedAtMs: number;
  holdMs: number;
}): {
  detected: boolean;
  lastRaisedAtMs: number;
  holdMs: number;
  progress: number;
  confirmed: boolean;
} {
  if (input.speechBlocked) {
    return {
      detected: false,
      lastRaisedAtMs: -Infinity,
      holdMs: 0,
      progress: 0,
      confirmed: false,
    };
  }

  const activeBoth = input.bothHandsNow ?? input.anyHandNow ?? false;
  const nextLastRaised = activeBoth ? input.nowMs : input.lastRaisedAtMs;
  const withinMicroGlitch =
    !activeBoth && Number.isFinite(nextLastRaised) && input.nowMs - nextLastRaised <= HAND_GLITCH_GRACE_MS;

  // Genuine 4.0s hold timer: only increments while BOTH hands are held up simultaneously
  // AND after the welcome speech relay lock has released.
  const nextHoldMs = activeBoth
    ? Math.min(VERIFIED_HAND_HOLD_MS, input.holdMs + input.dtMs)
    : withinMicroGlitch
      ? input.holdMs
      : Math.max(0, input.holdMs - input.dtMs * 1.5);
  const progress = Math.min(1, nextHoldMs / VERIFIED_HAND_HOLD_MS);
  return {
    detected: activeBoth,
    lastRaisedAtMs: nextLastRaised,
    holdMs: nextHoldMs,
    progress,
    confirmed: nextHoldMs >= VERIFIED_HAND_HOLD_MS,
  };
}

export function getKioskVerifiedModalCopy(
  lang: ClinicalLang,
  params: {
    fullName: string;
    hn: string;
    nextAppointmentDate: string;
    confidencePercent: number;
    twoHandProgressPct: number;
  },
): KioskVerifiedModalCopy {
  const nextAppt = params.nextAppointmentDate || '-';
  const totalSec = VERIFIED_HAND_HOLD_MS / 1000;
  const heldSecNum = Math.min(totalSec, (params.twoHandProgressPct / 100) * totalSec);
  const heldSec = heldSecNum.toFixed(1);
  const remainSec = Math.max(0, totalSec - heldSecNum).toFixed(1);

  if (lang === 'en') {
    return {
      confidenceBadge: `Biometric Confidence ${params.confidencePercent}% (Verified)`,
      hnAndNextAppointment: `HN: ${params.hn} • Next Appointment: ${nextAppt}`,
      openingCamera: 'Opening camera for hand-raise detection...',
      speechCornerBadge: 'Speaking guide...',
      speechListenBanner: 'Please listen until the guide finishes before raising your hand...',
      speechEarlyRaiseBanner: 'Please wait for the voice guide to finish before holding your hand up',
      speechBarHeader: 'Waiting for voice guide to finish before starting...',
      gestureDetectedPill: `Hand detected! Hold steady ${heldSec}/${totalSec.toFixed(0)}.0s (${params.twoHandProgressPct}%)`,
      gestureSingleHandPill: `1 hand detected! Keep holding ${heldSec}/${totalSec.toFixed(0)}.0s (${params.twoHandProgressPct}%)`,
      gestureLoadingPill: 'Preparing AI hand detector...',
      gestureReadyPill: `Guide finished! Raise 1 hand or both hands & hold ${totalSec.toFixed(0)}s to start`,
      startBtnHolding: `Holding hand to start... ${heldSec}/${totalSec.toFixed(0)}.0s (${remainSec}s left)`,
      startBtnIdle: `Raise 1 Hand or Both Hands ${totalSec.toFixed(0)}s or Tap to Start Immediately →`,
      backBtn: 'Go Back',
      telemetryBtn: 'Open Biomechanics Telemetry (Smart Rehab Telemetry)',
      notMeBtn: 'Not me (Scan again)',
      voiceGreeting: `Identity verified. Welcome, ${params.fullName}. Please raise one comfortable hand or both hands for ${totalSec.toFixed(0)} seconds, or tap the green button to start.`,
    };
  }
  if (lang === 'cn') {
    return {
      confidenceBadge: `生物识别准确度 ${params.confidencePercent}%（验证通过）`,
      hnAndNextAppointment: `病历号 HN: ${params.hn} • 下次预约: ${nextAppt}`,
      openingCamera: '正在开启举手识别摄像头...',
      speechCornerBadge: '语音引导中...',
      speechListenBanner: '请先听完语音引导后再举手...',
      speechEarlyRaiseBanner: '请等语音引导结束后再举手保持',
      speechBarHeader: '等待语音引导结束后开始举手检测...',
      gestureDetectedPill: `已检测到举手！请保持 ${heldSec}/${totalSec.toFixed(0)}.0 秒 (${params.twoHandProgressPct}%)`,
      gestureSingleHandPill: `已检测到单手举起！请保持 ${heldSec}/${totalSec.toFixed(0)}.0 秒 (${params.twoHandProgressPct}%)`,
      gestureLoadingPill: '正在准备 AI 举手识别模块...',
      gestureReadyPill: `语音引导已结束！举起单手或双手保持 ${totalSec.toFixed(0)} 秒即可开始训练`,
      startBtnHolding: `正在加载确认... ${heldSec}/${totalSec.toFixed(0)}.0 秒（剩余 ${remainSec} 秒）`,
      startBtnIdle: `举起单手或双手保持 ${totalSec.toFixed(0)} 秒 或 点击立即开始训练 →`,
      backBtn: '返回',
      telemetryBtn: '打开生物力学分析界面 (Smart Rehab Telemetry)',
      notMeBtn: '不是我本人（重新扫描）',
      voiceGreeting: `身份验证成功，欢迎您，${params.fullName}。请举起任意一只手或双手保持 ${totalSec.toFixed(0)} 秒，或点击绿色按钮开始训练。`,
    };
  }
  return {
    confidenceBadge: `ความแม่นยำชีวมาตร ${params.confidencePercent}% (ผ่านเกณฑ์)`,
    hnAndNextAppointment: `HN: ${params.hn} • นัดถัดไป: ${nextAppt}`,
    openingCamera: 'กำลังเปิดกล้องตรวจจับการยกมือ...',
    speechCornerBadge: 'กำลังพูดแนะนำ...',
    speechListenBanner: 'กรุณาฟังเสียงแนะนำให้จบก่อนยกมือนะครับ...',
    speechEarlyRaiseBanner: 'รอให้เสียงพูดจบก่อนนะครับ แล้วค่อยยกมือค้างไว้',
    speechBarHeader: 'กำลังรอเสียงแนะนำพูดจบก่อนเริ่มตรวจจับ (ล็อก 0%)',
    gestureDetectedPill: `ตรวจพบการยกมือแล้ว! ค้างไว้ ${heldSec}/${totalSec.toFixed(0)}.0 วิ (${params.twoHandProgressPct}%)`,
    gestureSingleHandPill: `ตรวจพบยกมือ 1 ข้าง! ค้างไว้ ${heldSec}/${totalSec.toFixed(0)}.0 วิ (${params.twoHandProgressPct}%)`,
    gestureLoadingPill: 'กำลังเตรียม AI ตรวจจับการยกมือ...',
    gestureReadyPill: `เสียงพูดจบแล้ว! ยกมือ 1 ข้าง หรือ 2 ข้าง ค้างไว้ ${totalSec.toFixed(0)} วิ เพื่อเริ่มฝึก`,
    startBtnHolding: `กำลังโหลดยืนยัน... ${heldSec}/${totalSec.toFixed(0)}.0 วิ (เหลือ ${remainSec} วิ)`,
    startBtnIdle: `ยกมือ 1 ข้าง หรือ 2 ข้าง ค้าง ${totalSec.toFixed(0)} วิ หรือ กดเพื่อเริ่มฝึกทันที →`,
    backBtn: 'กลับไป',
    telemetryBtn: 'เปิดหน้าจอวิเคราะห์ชีวกลศาสตร์ (Smart Rehab Telemetry)',
    notMeBtn: 'ไม่ใช่ฉัน (สแกนใหม่)',
    voiceGreeting: `ยืนยันตัวตนสำเร็จแล้วครับ ยินดีต้อนรับคุณ ${params.fullName} สามารถยกมือข้างใดข้างหนึ่ง หรือยกทั้งสองข้างค้างไว้ ${totalSec.toFixed(0)} วินาที หรือกดปุ่มสีเขียวเพื่อเริ่มฝึกได้เลยครับ`,
  };
}

const REQUIRED_LOGIN_FACE_LANDMARKS = [33, 263, 1, 61, 291] as const;

export function isFullFrontalFaceReadyForLogin(
  landmarks: readonly { x: number; y: number; z?: number }[],
  liveness: Pick<LivenessAndPoseReport, 'yawDeg' | 'pitchDeg' | 'depthScore'>,
  inspection: Pick<BiometricVerificationJson, 'scan_status' | 'error_code'>,
): boolean {
  if (landmarks.length < 300) return false;
  if (inspection.scan_status === 'SPOOF_DETECTED' || inspection.error_code === 'SPOOF_ATTEMPT') {
    return false;
  }
  if (
    inspection.error_code === 'OBSTRUCTED_EYES' ||
    inspection.error_code === 'OBSTRUCTED_MOUTH' ||
    inspection.error_code === 'BLURRY'
  ) {
    return false;
  }

  for (const idx of REQUIRED_LOGIN_FACE_LANDMARKS) {
    const pt = landmarks[idx];
    if (
      !pt ||
      !Number.isFinite(pt.x) ||
      !Number.isFinite(pt.y) ||
      pt.x < 0.01 ||
      pt.x > 0.99 ||
      pt.y < 0.01 ||
      pt.y > 0.99
    ) {
      return false;
    }
  }

  const box = computeBoundingBoxFromLandmarks(landmarks);
  // Supports all distances: close-up (0.25m) to ultra-long-range (5.0m+, down to ~2.2% frame height)
  if (!box || box.height < 0.022 || box.width < 0.018) {
    return false;
  }

  // Strict frontal pose requirement for Kiosk login (|yaw| <= 14 deg, |pitch| <= 14 deg)
  if (
    Math.abs(liveness.yawDeg) > STRICT_LOGIN_MAX_YAW_DEG ||
    Math.abs(liveness.pitchDeg) > STRICT_LOGIN_MAX_PITCH_DEG
  ) {
    return false;
  }

  if (liveness.depthScore < 0.22) {
    return false;
  }

  return true;
}

const COPY: Record<
  ClinicalLang,
  {
    subtitle: string;
    registerNewPatient: string;
    callStaff: string;
    staffLogin: string;
    checkingLiveness: string;
    longRangePrompt: string;
    distancePrefix: string;
    distanceUnit: string;
    liveVerified: string;
    spoofBlocked: string;
    alignFace: string;
    verifying: string;
    turnHeadPrefix: string;
    turnHeadSuffix: string;
    ambiguousClosePrompt: string;
    rescanBtn: string;
    pinBtn: string;
    enrollSelfBtn: string;
    footerBio: string;
    aboutSystem: string;
    cameraPausedTitle: string;
    cameraPausedDesc: string;
    resumeCameraBtn: string;
    usePinFallbackBtn: string;
    staffCalledToast: string;
    notFoundTitle: string;
    notFoundDesc: string;
    staffAssistBtn: string;
    retryScanBtn: string;
    countdownLabel: string;
    liveMatchVerified: string;
    liveMatchAccuracy: string;
    framesUnit: string;
    scanningDbTitle: string;
    comparingAccountsPrefix: string;
    comparingAccountsSuffix: string;
    pinModalTitle: string;
    pinModalDesc: string;
    pinClearBtn: string;
    pinNotFoundError: string;
    pinAuthError: string;
    aboutBullet1: string;
    aboutBullet2Prefix: string;
    aboutBullet2Suffix: string;
    aboutBullet3: string;
    aboutTelemetryBtn: string;
    aboutCloseBtn: string;
  }
> = {
  th: {
    subtitle: 'ระบบฟื้นฟูกายภาพบำบัดผู้สูงอายุอัจฉริยะ',
    registerNewPatient: 'ลงทะเบียนคนไข้ใหม่',
    callStaff: 'เรียกเจ้าหน้าที่ช่วยเหลือ',
    staffLogin: 'เข้าสู่ระบบเจ้าหน้าที่',
    checkingLiveness: 'กรุณากะพริบตาหรือขยับศีรษะเล็กน้อยเพื่อยืนยันตัวตน',
    longRangePrompt: 'ตรวจพบใบหน้าระยะไกล • มองตรงหรือพยักหน้าเบาๆ เพื่อเข้าสู่ระบบ',
    distancePrefix: 'ระยะห่าง',
    distanceUnit: 'ม.',
    liveVerified: 'ยืนยันบุคคลจริง (Liveness Verified)',
    spoofBlocked: 'ตรวจพบภาพถ่ายหรือหน้าจอมือถือ — กรุณากะพริบตาหรือขยับศีรษะด้วยใบหน้าจริง',
    alignFace: 'ระบบสแกนอัตโนมัติเต็มจอ • มองกล้องเพื่อยืนยันตัวตน',
    verifying: 'กำลังสแกนและเปรียบเทียบกับฐานข้อมูลใบหน้า...',
    turnHeadPrefix: 'กรุณาหันหน้าเข้าหากล้องอีกนิด กำลังจับคู่บัญชี... (ความคล้าย',
    turnHeadSuffix: '%)',
    ambiguousClosePrompt:
      'กำลังแยกแยะความละเอียดใบหน้า กรุณามองตรงเข้าหากล้องและขยับเข้ามาใกล้ขึ้นเล็กน้อย',
    rescanBtn: 'เริ่มสแกนใบหน้าใหม่อีกครั้ง',
    pinBtn: 'ใช้รหัส PIN 4 หลัก',
    enrollSelfBtn: 'สมัครคนไข้ใหม่',
    footerBio: 'มาตรฐานชีวมาตร • เชื่อมต่อ Supabase Cloud สด',
    aboutSystem: 'เกี่ยวกับระบบ',
    cameraPausedTitle: 'หยุดกล้องชั่วคราวหรือกล้องไม่พร้อมใช้งาน',
    cameraPausedDesc: 'กดปุ่มด้านล่างเพื่อเปิดกล้องสแกนใบหน้า หรือใช้รหัส PIN 4 หลักแทน',
    resumeCameraBtn: 'เปิดกล้องเริ่มสแกนใหม่',
    usePinFallbackBtn: 'ใช้รหัส PIN 4 หลักแทน',
    staffCalledToast: 'ส่งสัญญาณเรียกเจ้าหน้าที่เรียบร้อยแล้ว กรุณารอสักครู่',
    notFoundTitle: 'ยังไม่พบบัญชีที่ตรงกับใบหน้านี้',
    notFoundDesc:
      'ระบบตรวจสอบใบหน้าจากคลังผู้ป่วยที่ลงทะเบียนแล้วไม่พบความตรงกันตามเกณฑ์ กรุณาให้เจ้าหน้าที่ช่วยลงทะเบียน หรือลองสแกนใหม่อีกครั้ง',
    staffAssistBtn: 'เจ้าหน้าที่ลงทะเบียนให้',
    retryScanBtn: 'ลองสแกนใหม่อีกครั้ง',
    countdownLabel: 'กำลังนับถอยหลัง',
    liveMatchVerified: 'พบบัญชีตรงกัน',
    liveMatchAccuracy: 'ความแม่นยำ',
    framesUnit: 'เฟรม',
    scanningDbTitle: 'กำลังสแกนใบหน้าเทียบฐานข้อมูล...',
    comparingAccountsPrefix: 'เทียบฐานข้อมูล',
    comparingAccountsSuffix: 'บัญชี • ตรวจจับละเอียด 478 จุดใบหน้า',
    pinModalTitle: 'ยืนยันตัวตนด้วยรหัส PIN',
    pinModalDesc: 'กรอกรหัส PIN 4 หลักประจำตัวผู้ป่วยเพื่อเริ่มฝึก',
    pinClearBtn: 'ล้าง',
    pinNotFoundError: 'ไม่พบข้อมูลผู้ป่วยสำหรับรหัส PIN นี้ (หรือต้องให้เจ้าหน้าที่เข้าสู่ระบบก่อน)',
    pinAuthError: 'การค้นหารหัส PIN 4 หลักต้องใช้สิทธิ์เจ้าหน้าที่ หรือติดต่อเคาน์เตอร์พยาบาล',
    aboutBullet1: '• ระบบยืนยันตัวตนชีวมาตร 1024 มิติ พร้อม Anti-Spoofing 3D Liveness Detection',
    aboutBullet2Prefix: '• เชื่อมต่อฐานข้อมูล Supabase Cloud (',
    aboutBullet2Suffix: ') แบบเรียลไทม์',
    aboutBullet3: '• รองรับการใช้งาน 3 ภาษา (ไทย / 中文 / English) และการควบคุมไร้สัมผัส',
    aboutTelemetryBtn: 'เปิดโหมดจำลองกายภาพบำบัด (SmartRehab Telemetry)',
    aboutCloseBtn: 'ปิดหน้าต่าง',
  },
  en: {
    subtitle: 'AI Smart Elderly Rehabilitation Platform',
    registerNewPatient: 'Register Patient',
    callStaff: 'Call Staff',
    staffLogin: 'Staff Login',
    checkingLiveness: 'Please blink or gently move your head to verify',
    longRangePrompt: 'Long-Range Face Locked • Look ahead or nod gently to sign in',
    distancePrefix: 'Distance',
    distanceUnit: 'm',
    liveVerified: 'Live Person Verified (Liveness Verified)',
    spoofBlocked: 'Photo or Phone Screen Detected — Blink or move head with a live face',
    alignFace: 'Full-screen auto-scan active • Look at the camera',
    verifying: 'Scanning & matching face against database...',
    turnHeadPrefix: 'Turn slightly toward the camera, matching profile... (',
    turnHeadSuffix: '% match)',
    ambiguousClosePrompt:
      'Refining facial distinction — please look straight into the camera and move slightly closer',
    rescanBtn: 'Restart Face Scan',
    pinBtn: 'Use 4-Digit PIN',
    enrollSelfBtn: 'New Patient Sign Up',
    footerBio: 'Biometric Standard • Connected to Live Supabase Cloud',
    aboutSystem: 'About System',
    cameraPausedTitle: 'Camera Paused or Unavailable',
    cameraPausedDesc: 'Tap below to restart camera face scanning or sign in with your 4-digit PIN.',
    resumeCameraBtn: 'Restart Camera Scan',
    usePinFallbackBtn: 'Use 4-Digit PIN Instead',
    staffCalledToast: 'Staff alert dispatched cleanly. Assistance is on the way.',
    notFoundTitle: 'Account Not Found',
    notFoundDesc:
      'No matching biometric profile was found among enrolled patients. Please ask staff to enroll you or try scanning again.',
    staffAssistBtn: 'Staff Register Patient',
    retryScanBtn: 'Scan Face Again',
    countdownLabel: 'Hold steady',
    liveMatchVerified: 'Account Matched',
    liveMatchAccuracy: 'Confidence',
    framesUnit: 'frames',
    scanningDbTitle: 'Scanning face against database...',
    comparingAccountsPrefix: 'Matching',
    comparingAccountsSuffix: 'profiles • 478-point 3D facial mesh',
    pinModalTitle: 'Sign In with 4-Digit PIN',
    pinModalDesc: 'Enter your 4-digit patient PIN to begin rehabilitation',
    pinClearBtn: 'Clear',
    pinNotFoundError: 'No patient matched that PIN (or staff login may be required first)',
    pinAuthError: 'PIN lookup requires clinical authorization. Please ask staff for assistance.',
    aboutBullet1: '• 1024-D facial biometric authentication with 3D Anti-Spoofing Liveness Detection',
    aboutBullet2Prefix: '• Connected in real time to Supabase Cloud (',
    aboutBullet2Suffix: ')',
    aboutBullet3: '• Full trilingual support (Thai / English / 中文) & touchless gesture control',
    aboutTelemetryBtn: 'Open Physical Therapy Simulator (SmartRehab Telemetry)',
    aboutCloseBtn: 'Close',
  },
  cn: {
    subtitle: '智能老年物理康复训练系统',
    registerNewPatient: '注册新患者',
    callStaff: '呼叫医护人员',
    staffLogin: '医护系统登录',
    checkingLiveness: '请轻眨眼或微转头部以验证真人身份',
    longRangePrompt: '远距离人脸已锁定 • 请直视镜头或轻点头以登录',
    distancePrefix: '距离',
    distanceUnit: '米',
    liveVerified: '真人活体已验证 (Liveness Verified)',
    spoofBlocked: '检测到照片或手机屏幕 — 请使用真人眨眼或轻转头部',
    alignFace: '全屏自动扫描已开启 • 请注视摄像头',
    verifying: '正在扫描并与人脸数据库比对...',
    turnHeadPrefix: '请略微转正面向摄像头，正在匹配档案…（相似度',
    turnHeadSuffix: '%）',
    ambiguousClosePrompt:
      '正在精细区分面部特征 — 请直视摄像头并稍微靠近一些',
    rescanBtn: '重新开始人脸扫描',
    pinBtn: '使用 4 位 PIN 码',
    enrollSelfBtn: '新患者注册',
    footerBio: '医疗级生物识别标准 • 实时连接 Supabase 云端',
    aboutSystem: '关于系统',
    cameraPausedTitle: '摄像头已暂停或未就绪',
    cameraPausedDesc: '点击下方重新开启人脸扫描，或使用 4 位 PIN 码登录。',
    resumeCameraBtn: '开启摄像头重新扫描',
    usePinFallbackBtn: '改用 4 位 PIN 码',
    staffCalledToast: '已呼叫医护人员，请稍候...',
    notFoundTitle: '未找到匹配的生物识别账户',
    notFoundDesc: '当前已建档患者库中未匹配到该人脸档案，请联系医护人员协助建档或重新扫描。',
    staffAssistBtn: '医护人员协助建档',
    retryScanBtn: '重新识别人脸',
    countdownLabel: '倒计时准备中',
    liveMatchVerified: '已匹配账户',
    liveMatchAccuracy: '匹配准确度',
    framesUnit: '帧',
    scanningDbTitle: '正在扫描并与人脸库比对...',
    comparingAccountsPrefix: '比对数据库共',
    comparingAccountsSuffix: '位档案 • 478 点三维人脸特征追踪',
    pinModalTitle: '使用 4 位 PIN 码验证',
    pinModalDesc: '请输入患者 4 位 PIN 码开始康复训练',
    pinClearBtn: '清空',
    pinNotFoundError: '未找到匹配该 PIN 码的患者档案（或需医护人员先登录）',
    pinAuthError: '查询 4 位 PIN 码需要医护权限，请联系护士台协助。',
    aboutBullet1: '• 1024 维面部生物识别认证，配备 3D 防伪活体检测',
    aboutBullet2Prefix: '• 实时连接 Supabase 云端数据库（',
    aboutBullet2Suffix: '）',
    aboutBullet3: '• 支持三语界面（泰语 / 英语 / 中文）及无接触手势控制',
    aboutTelemetryBtn: '打开物理康复分析界面 (SmartRehab Telemetry)',
    aboutCloseBtn: '关闭窗口',
  },
};

export type VerifiedBackHandSide = 'left' | 'right';

export const VERIFIED_BACK_HAND_HOLD_MS = 1500;

function getBackHandCryptoRandomUnit(): number {
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
    const buf = new Uint32Array(1);
    globalThis.crypto.getRandomValues(buf);
    return buf[0] / 4294967296;
  }
  return Math.random();
}

export function pickRandomVerifiedBackHandSide(
  rng: () => number = getBackHandCryptoRandomUnit,
): VerifiedBackHandSide {
  const raw = rng();
  const unit = Number.isFinite(raw) ? raw : 0.5;
  return unit < 0.5 ? 'left' : 'right';
}

export function getVerifiedBackHandBadgeLabel(
  side: VerifiedBackHandSide,
  lang: ClinicalLang = 'th',
): string {
  const isLeft = side === 'left';
  if (lang === 'en') {
    return isLeft ? 'Hold Left Arm 1.5s' : 'Hold Right Arm 1.5s';
  }
  if (lang === 'cn') {
    return isLeft ? '举起左臂保持 1.5 秒' : '举起右臂保持 1.5 秒';
  }
  return isLeft ? 'ยกแขนซ้ายค้าง 1.5 วิ' : 'ยกแขนขวาค้าง 1.5 วิ';
}

export function stepVerifiedBackHandHold(input: {
  leftUp: boolean;
  rightUp: boolean;
  targetSide: VerifiedBackHandSide;
  blocked: boolean;
  dtMs: number;
  holdMs: number;
  holdTargetMs?: number;
}): { active: boolean; holdMs: number; progress: number; confirmed: boolean } {
  const targetMs = Math.max(400, input.holdTargetMs ?? VERIFIED_BACK_HAND_HOLD_MS);
  const safeDt = Math.max(0, Math.min(120, Number.isFinite(input.dtMs) ? input.dtMs : 16));
  if (input.blocked || (input.leftUp && input.rightUp)) {
    return { active: false, holdMs: 0, progress: 0, confirmed: false };
  }
  const singleTargetActive =
    input.targetSide === 'left'
      ? input.leftUp && !input.rightUp
      : input.rightUp && !input.leftUp;
  const nextHold = singleTargetActive
    ? Math.min(targetMs, input.holdMs + safeDt)
    : Math.max(0, input.holdMs - safeDt * 1.4);
  const progress = Math.min(1, nextHold / targetMs);
  return {
    active: singleTargetActive,
    holdMs: nextHold,
    progress,
    confirmed: nextHold >= targetMs,
  };
}

export interface KioskVerifiedConfirmationCardProps {
  lang: ClinicalLang;
  verifiedModalPayload: KioskLoginSuccessPayload;
  modalCopy: KioskVerifiedModalCopy;
  scanGeneration: number;
  verifiedAnimDone: boolean;
  voiceMuted: boolean;
  isWelcomeSpeechDone: boolean;
  raisedDuringSpeech: boolean;
  twoHandCameraReady: boolean;
  twoHandDetectorReady: boolean;
  twoHandDetected: boolean;
  twoHandProgress: number;
  leftHandUpState: boolean;
  rightHandUpState: boolean;
  ownerGuardBanner: { status: OwnerLockStatus; text: string } | null;
  confirmVideoRef: React.RefObject<HTMLVideoElement | null>;
  confirmCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  confirmAutoZoomStageRef?: React.RefObject<HTMLDivElement | null>;
  confirmAutoZoomFactor?: number;
  confirmFarSearchActive?: boolean;
  confirmProgressFillRef: React.RefObject<HTMLDivElement | null>;
  confirmProgressTextRef: React.RefObject<HTMLSpanElement | null>;
  confirmPillLabelRef: React.RefObject<HTMLSpanElement | null>;
  confirmBtnFillRef: React.RefObject<HTMLSpanElement | null>;
  confirmBtnLabelRef: React.RefObject<HTMLSpanElement | null>;
  backHandSide?: VerifiedBackHandSide;
  confirmBackBtnFillRef?: React.RefObject<HTMLSpanElement | null>;
  confirmBackBtnPctRef?: React.RefObject<HTMLSpanElement | null>;
  onSelectLang: (nextLang: ClinicalLang) => void;
  onToggleVoiceMute: () => void;
  onProceedToExercise: () => void;
  onBack?: () => void;
  onOpenTelemetrySimulator?: () => void;
  onRejectWrongMatch: () => void;
}

export function KioskVerifiedConfirmationCard({
  lang,
  verifiedModalPayload,
  modalCopy,
  scanGeneration,
  verifiedAnimDone,
  voiceMuted,
  isWelcomeSpeechDone,
  raisedDuringSpeech,
  twoHandCameraReady,
  twoHandDetectorReady,
  twoHandDetected,
  twoHandProgress,
  leftHandUpState,
  rightHandUpState,
  ownerGuardBanner,
  confirmVideoRef,
  confirmCanvasRef,
  confirmAutoZoomStageRef,
  confirmAutoZoomFactor = 1,
  confirmFarSearchActive = false,
  confirmProgressFillRef,
  confirmProgressTextRef,
  confirmPillLabelRef,
  confirmBtnFillRef,
  confirmBtnLabelRef,
  backHandSide = 'left',
  confirmBackBtnFillRef,
  confirmBackBtnPctRef,
  onSelectLang,
  onToggleVoiceMute,
  onProceedToExercise,
  onBack,
  onRejectWrongMatch,
}: KioskVerifiedConfirmationCardProps) {
  const clampedProgress = Math.max(0, Math.min(1, twoHandProgress));
  const totalSec = VERIFIED_HAND_HOLD_MS / 1000;
  const heldSecStr = (clampedProgress * totalSec).toFixed(1);
  const pctInt = Math.round(clampedProgress * 100);
  const progressText = `${heldSecStr} / ${totalSec.toFixed(0)}.0 วิ (${pctInt}%)`;
  const backSideHoldingNow = Boolean(
    isWelcomeSpeechDone &&
      !ownerGuardBanner &&
      (backHandSide === 'left'
        ? leftHandUpState && !rightHandUpState
        : rightHandUpState && !leftHandUpState),
  );

  return (
    <div className="fixed inset-0 z-50 bg-[#071E44]/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 animate-backdrop-fade">
      <div className="w-[95vw] max-w-4xl max-h-[95dvh] overflow-y-auto rounded-[40px] bg-white border-[4px] border-sky-300 shadow-[0_28px_72px_-16px_rgba(7,30,68,0.45)] px-6 py-6 sm:px-10 sm:py-8 md:px-12 md:py-10 text-center animate-popup-spring">
        {/* 3-Language Selector Bar & Senior Voice Toggle inside Verified Patient Modal */}
        <div className="mb-4 flex flex-col items-center gap-3">
          <div
            className="inline-flex flex-wrap items-center justify-center gap-1.5 rounded-2xl border-2 border-sky-200 bg-sky-50/90 p-1.5"
            data-testid="verified-modal-language-switcher"
          >
            {LANG_OPTIONS.map((opt) => {
              const active = lang === opt.code;
              return (
                <button
                  key={opt.code}
                  type="button"
                  onClick={() => onSelectLang(opt.code)}
                  className={`rounded-xl px-4 sm:px-6 py-2 sm:py-2.5 text-base sm:text-xl font-black transition cursor-pointer ${
                    active
                      ? 'btn-azure-primary text-white shadow-md'
                      : 'text-[#0F4C81] hover:bg-white'
                  }`}
                >
                  {opt.numberedLabel}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={onToggleVoiceMute}
            aria-pressed={voiceMuted}
            data-testid="verified-modal-voice-mute-toggle"
            className={`inline-flex items-center justify-center gap-3 rounded-2xl px-6 sm:px-8 py-3 sm:py-3.5 text-lg sm:text-2xl font-black cursor-pointer ${
              voiceMuted
                ? 'btn-azure-white border-amber-300 bg-amber-50 text-amber-950'
                : 'btn-azure-soft text-[#0B2545]'
            }`}
          >
            {voiceMuted ? (
              <VolumeX className="h-6 w-6 sm:h-7 sm:w-7 shrink-0 text-amber-700" />
            ) : (
              <Volume2 className="h-6 w-6 sm:h-7 sm:w-7 shrink-0 text-[#0284C7]" />
            )}
            <span>{getSeniorVoiceToggleLabel(lang, voiceMuted)}</span>
          </button>
        </div>

        <div
          className="mb-3 flex flex-col items-center justify-center gap-1.5"
          data-testid="verified-centered-mascot-stage"
          data-anim-complete={verifiedAnimDone ? 'true' : 'false'}
        >
          <DrTechCareMascot
            key={`kiosk-burrow-otter-${verifiedModalPayload.patient.id}-${scanGeneration}`}
            pose="greeting"
            popFromBurrow
            isSpeaking={!isWelcomeSpeechDone && !voiceMuted}
            size="lg"
            className="scale-110 sm:scale-125 my-1"
          />
          <KineticAuthStatusBadge
            key={`kiosk-success-${verifiedModalPayload.patient.id}-${scanGeneration}`}
            status="success"
            testId="kiosk-face-success-panel"
            subtitle={`${verifiedModalPayload.patient.fullName} • ${modalCopy.confidenceBadge}`}
          />
        </div>
        <h2 className="text-4xl sm:text-5xl md:text-6xl font-black text-slate-900 leading-tight mt-1">
          {verifiedModalPayload.patient.fullName}
        </h2>
        <p className="text-xl sm:text-2xl md:text-3xl font-extrabold text-slate-600 mt-2 font-mono">
          {modalCopy.hnAndNextAppointment}
        </p>

        {/* Wide 16:9 Upper-Body Camera Preview with Rust WASM Auto-Zoom Locking onto Verified Owner */}
        <div
          data-testid="kiosk-confirm-camera-stage"
          className="mt-5 relative mx-auto aspect-video w-full overflow-hidden rounded-3xl bg-[#071E44] border-[3px] border-sky-400 shadow-inner"
        >
          <div
            ref={confirmAutoZoomStageRef}
            data-testid="kiosk-confirm-auto-zoom-stage"
            className="absolute inset-0 will-change-transform origin-top-left"
            style={{ transformOrigin: '0 0' }}
          >
            <video
              ref={confirmVideoRef}
              data-testid="kiosk-confirm-video"
              autoPlay
              playsInline
              muted
              className="absolute inset-0 w-full h-full object-cover scale-x-[-1]"
            />
            <canvas
              ref={confirmCanvasRef}
              data-testid="kiosk-confirm-canvas"
              className="pointer-events-none absolute inset-0 w-full h-full object-cover scale-x-[-1]"
            />
          </div>
          {!twoHandCameraReady && (
            <div className="absolute inset-0 flex items-center justify-center bg-white/90 text-xl sm:text-2xl font-black text-[#0F4C81] px-5">
              {modalCopy.openingCamera}
            </div>
          )}
          <div className="absolute top-3 inset-x-3 flex items-center justify-between gap-2 pointer-events-none">
            {!isWelcomeSpeechDone ? (
              <>
                <span className="px-4 sm:px-5 py-2 rounded-full text-sm sm:text-xl font-black shadow-lg bg-sky-600/95 text-white border-2 border-sky-200/80 truncate">
                  {modalCopy.speechCornerBadge}
                </span>
                {confirmAutoZoomFactor >= 1.15 ? (
                  <span
                    data-testid="kiosk-confirm-auto-zoom-badge"
                    className="px-3 sm:px-3.5 py-1.5 rounded-full text-xs sm:text-sm font-black shadow-lg bg-slate-900/90 text-emerald-200 border border-emerald-400/75 inline-flex items-center gap-1.5 shrink-0"
                  >
                    <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                    <span>
                      {lang === 'en'
                        ? `Auto-Zoom ${confirmAutoZoomFactor.toFixed(1)}x`
                        : lang === 'cn'
                          ? `自动变焦 ${confirmAutoZoomFactor.toFixed(1)}x`
                          : `ซูมอัตโนมัติ ${confirmAutoZoomFactor.toFixed(1)}x`}
                    </span>
                  </span>
                ) : confirmFarSearchActive ? (
                  <span
                    data-testid="kiosk-confirm-far-search-badge"
                    className="px-3 sm:px-3.5 py-1.5 rounded-full text-xs sm:text-sm font-black shadow-lg bg-sky-700/95 text-white border border-sky-300/75 inline-flex items-center gap-1.5 shrink-0"
                  >
                    <span className="h-2 w-2 rounded-full bg-sky-200 animate-ping" />
                    <span>
                      {lang === 'en'
                        ? 'Far-Range Search...'
                        : lang === 'cn'
                          ? '正在远距离搜寻...'
                          : 'กำลังค้นหาระยะไกล...'}
                    </span>
                  </span>
                ) : null}
                <span className="px-4 sm:px-5 py-2 rounded-full text-sm sm:text-xl font-black shadow-lg bg-sky-600/95 text-white border-2 border-sky-200/80 truncate">
                  {modalCopy.speechCornerBadge}
                </span>
              </>
            ) : (
              <>
                <span
                  data-testid="kiosk-left-hand-badge"
                  className={`px-4 sm:px-5 py-2 rounded-full text-sm sm:text-xl font-black shadow-lg transition-colors duration-150 ${
                    leftHandUpState
                      ? 'bg-emerald-600 text-white border-2 border-emerald-200'
                      : 'bg-slate-800/80 text-white border-2 border-white/30'
                  }`}
                >
                  {leftHandUpState ? 'ยกมือซ้ายแล้ว' : 'รอมือซ้าย'}
                </span>
                {confirmAutoZoomFactor >= 1.15 ? (
                  <span
                    data-testid="kiosk-confirm-auto-zoom-badge"
                    className="px-3 sm:px-3.5 py-1.5 rounded-full text-xs sm:text-sm font-black shadow-lg bg-slate-900/90 text-emerald-200 border border-emerald-400/75 inline-flex items-center gap-1.5 shrink-0"
                  >
                    <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                    <span>
                      {lang === 'en'
                        ? `Auto-Zoom ${confirmAutoZoomFactor.toFixed(1)}x`
                        : lang === 'cn'
                          ? `自动变焦 ${confirmAutoZoomFactor.toFixed(1)}x`
                          : `ซูมอัตโนมัติ ${confirmAutoZoomFactor.toFixed(1)}x`}
                    </span>
                  </span>
                ) : confirmFarSearchActive ? (
                  <span
                    data-testid="kiosk-confirm-far-search-badge"
                    className="px-3 sm:px-3.5 py-1.5 rounded-full text-xs sm:text-sm font-black shadow-lg bg-sky-700/95 text-white border border-sky-300/75 inline-flex items-center gap-1.5 shrink-0"
                  >
                    <span className="h-2 w-2 rounded-full bg-sky-200 animate-ping" />
                    <span>
                      {lang === 'en'
                        ? 'Far-Range Search...'
                        : lang === 'cn'
                          ? '正在远距离搜寻...'
                          : 'กำลังค้นหาระยะไกล...'}
                    </span>
                  </span>
                ) : null}
                <span
                  data-testid="kiosk-right-hand-badge"
                  className={`px-4 sm:px-5 py-2 rounded-full text-sm sm:text-xl font-black shadow-lg transition-colors duration-150 ${
                    rightHandUpState
                      ? 'bg-emerald-600 text-white border-2 border-emerald-200'
                      : 'bg-slate-800/80 text-white border-2 border-white/30'
                  }`}
                >
                  {rightHandUpState ? 'ยกมือขวาแล้ว' : 'รอมือขวา'}
                </span>
              </>
            )}
          </div>
          <div className="absolute inset-x-3 bottom-3 flex items-center justify-center pointer-events-none">
            {ownerGuardBanner ? (
              <span
                key={`guard-${ownerGuardBanner.status}`}
                className={`px-5 sm:px-6 py-2 sm:py-2.5 rounded-full text-sm sm:text-xl font-black border-2 shadow-xl ${
                  ownerGuardBanner.status === 'IMPOSTOR_FACE' ||
                  ownerGuardBanner.status === 'INTRUDER_HAND'
                    ? 'bg-rose-600/95 text-white border-rose-200'
                    : 'bg-amber-500/95 text-white border-amber-200'
                }`}
              >
                {ownerGuardBanner.text}
              </span>
            ) : !isWelcomeSpeechDone ? (
              <span
                key="pill-speech"
                className={`px-5 sm:px-6 py-2 sm:py-2.5 rounded-full text-sm sm:text-xl font-black border-2 shadow-xl ${
                  raisedDuringSpeech
                    ? 'bg-amber-500/95 text-white border-amber-200'
                    : 'bg-sky-600/95 text-white border-sky-200'
                }`}
              >
                {raisedDuringSpeech ? modalCopy.speechEarlyRaiseBanner : modalCopy.speechListenBanner}
              </span>
            ) : twoHandDetected ? (
              <span
                key="pill-holding"
                ref={confirmPillLabelRef}
                className="px-5 sm:px-6 py-2 sm:py-2.5 rounded-full text-sm sm:text-xl font-black border-2 shadow-xl bg-emerald-600/95 text-white border-emerald-200"
              >
                {modalCopy.gestureDetectedPill}
              </span>
            ) : (
              <span
                key="pill-ready"
                className={`px-5 sm:px-6 py-2 sm:py-2.5 rounded-full text-base sm:text-xl font-black border-2 shadow-xl ${
                  leftHandUpState || rightHandUpState
                    ? 'bg-emerald-600/95 text-white border-emerald-200'
                    : !twoHandDetectorReady
                      ? 'bg-white/95 text-[#0F4C81] border-emerald-300'
                      : 'bg-emerald-600/95 text-white border-emerald-200'
                }`}
              >
                {leftHandUpState !== rightHandUpState
                  ? modalCopy.gestureSingleHandPill
                  : !twoHandDetectorReady
                    ? modalCopy.gestureLoadingPill
                    : modalCopy.gestureReadyPill}
              </span>
            )}
          </div>
        </div>

        {/* Dedicated 4-Second Loading Bar (locked at 0% until welcome voice completes + Owner 1:1 Lock passes) */}
        <div
          className={`mt-5 rounded-3xl border-[3px] p-4 sm:p-5 text-left ${
            ownerGuardBanner
              ? ownerGuardBanner.status === 'IMPOSTOR_FACE' ||
                ownerGuardBanner.status === 'INTRUDER_HAND'
                ? 'border-rose-300 bg-rose-50/90'
                : 'border-amber-300 bg-amber-50/85'
              : !isWelcomeSpeechDone
                ? raisedDuringSpeech
                  ? 'border-amber-200 bg-amber-50/75'
                  : 'border-slate-200 bg-slate-50/90'
                : 'border-emerald-300 bg-emerald-50/75'
          }`}
        >
          <div
            className={`flex items-center justify-between gap-3 text-base sm:text-2xl font-black mb-3 ${
              ownerGuardBanner
                ? ownerGuardBanner.status === 'IMPOSTOR_FACE' ||
                  ownerGuardBanner.status === 'INTRUDER_HAND'
                  ? 'text-rose-800'
                  : 'text-amber-900'
                : !isWelcomeSpeechDone
                  ? raisedDuringSpeech
                    ? 'text-amber-900'
                    : 'text-slate-700'
                  : 'text-emerald-950'
            }`}
          >
            <span className="truncate">
              {ownerGuardBanner
                ? ownerGuardBanner.text
                : !isWelcomeSpeechDone
                  ? raisedDuringSpeech
                    ? modalCopy.speechEarlyRaiseBanner
                    : modalCopy.speechBarHeader
                  : twoHandDetected
                    ? `กำลังโหลดยืนยันเริ่มฝึก ค้างไว้ ${totalSec.toFixed(0)} วินาที...`
                    : leftHandUpState || rightHandUpState
                      ? `ตรวจพบยกมือแล้ว ค้างไว้ ${totalSec.toFixed(0)} วินาที...`
                      : `หลอดโหลดเริ่มฝึก (ยกมือ 1 ข้าง หรือ 2 ข้าง ค้าง ${totalSec.toFixed(0)} วิ)`}
            </span>
            <span
              key={isWelcomeSpeechDone ? lang : 'locked'}
              ref={confirmProgressTextRef}
              data-testid="kiosk-hold-progress-text"
              className={`font-mono shrink-0 ${
                ownerGuardBanner
                  ? ownerGuardBanner.status === 'IMPOSTOR_FACE' ||
                    ownerGuardBanner.status === 'INTRUDER_HAND'
                    ? 'text-rose-700'
                    : 'text-amber-800'
                  : !isWelcomeSpeechDone
                    ? 'text-slate-500'
                    : 'text-emerald-700'
              }`}
            >
              {progressText}
            </span>
          </div>
          <div className="h-7 sm:h-8 w-full overflow-hidden rounded-full bg-sky-100 border-2 border-sky-200 shadow-inner">
            <div
              ref={confirmProgressFillRef}
              data-testid="kiosk-hold-progress-fill"
              className={`h-full w-full origin-left rounded-full ${
                ownerGuardBanner
                  ? 'bg-rose-500'
                  : !isWelcomeSpeechDone
                    ? 'bg-slate-400'
                    : twoHandDetected || leftHandUpState || rightHandUpState
                      ? 'bg-gradient-to-r from-[#0B2545] via-[#0284C7] to-[#38BDF8]'
                      : 'bg-[#0284C7]'
              }`}
              style={{ transform: `scaleX(${clampedProgress.toFixed(4)})`, willChange: 'transform' }}
            />
          </div>
        </div>

        <div className="mt-6 flex flex-col gap-3.5">
          <button
            type="button"
            data-testid="kiosk-confirm-start-btn"
            onClick={onProceedToExercise}
            className="btn-azure-primary btn-azure-glow w-full py-6 sm:py-7 px-8 rounded-3xl text-white font-black text-2xl sm:text-3xl cursor-pointer"
          >
            <span
              ref={confirmBtnFillRef}
              className="pointer-events-none absolute inset-0 w-full origin-left bg-white/25"
              style={{ transform: `scaleX(${clampedProgress.toFixed(4)})`, willChange: 'transform' }}
            />
            <span className="relative z-10 flex items-center justify-center gap-2">
              {isWelcomeSpeechDone && clampedProgress > 0 ? (
                <span key="btn-holding" ref={confirmBtnLabelRef}>
                  {modalCopy.startBtnHolding}
                </span>
              ) : (
                <span key="btn-idle">
                  {modalCopy.startBtnIdle}
                </span>
              )}
            </span>
          </button>
          <button
            type="button"
            data-testid="kiosk-confirm-back-btn"
            data-back-hand-side={backHandSide}
            onClick={onBack ?? onRejectWrongMatch}
            className={`btn-azure-white w-full py-4 sm:py-5 px-6 rounded-2xl text-lg sm:text-2xl font-extrabold flex items-center justify-center gap-2.5 cursor-pointer ${
              backSideHoldingNow
                ? 'border-[#0284C7] bg-sky-50 text-[#0B2545]'
                : ''
            }`}
          >
            <span
              ref={confirmBackBtnFillRef}
              aria-hidden="true"
              className={`pointer-events-none absolute inset-0 w-full origin-left ${
                backHandSide === 'left' ? 'bg-sky-300/45' : 'bg-amber-300/45'
              }`}
              style={{ transform: 'scaleX(0)', willChange: 'transform' }}
            />
            <span className="relative z-10 flex flex-wrap items-center justify-center gap-2.5">
              <ArrowLeft className="w-6 h-6 shrink-0" />
              <span>{modalCopy.backBtn}</span>
              <span
                data-testid="kiosk-confirm-back-hand-badge"
                className={`rounded-xl border px-3 py-1 text-xs sm:text-base font-black ${
                  backHandSide === 'left'
                    ? 'border-sky-300 bg-sky-100 text-sky-900'
                    : 'border-amber-300 bg-amber-100 text-amber-900'
                }`}
              >
                <span>{getVerifiedBackHandBadgeLabel(backHandSide, lang)}</span>
                <span ref={confirmBackBtnPctRef} className="font-mono empty:hidden" />
              </span>
            </span>
          </button>
          <button
            type="button"
            onClick={onRejectWrongMatch}
            className="text-lg sm:text-xl font-bold text-slate-600 hover:text-slate-900 underline py-2 cursor-pointer"
          >
            {modalCopy.notMeBtn}
          </button>
        </div>
      </div>
    </div>
  );
}

export function KioskBiometricLoginView({
  apiClient,
  kioskId = 'kiosk-01',
  staffModalOpen = false,
  recentlyEnrolledPatient = null,
  onRecentlyEnrolledConsumed,
  onPatientAuthenticated,
  onOpenStaffLogin,
  onOpenStaffRegister,
  onOpenTelemetrySimulator,
  onReturnToStandby,
}: KioskBiometricLoginViewProps) {
  const { lang, setLang } = useClinicalI18n();
  const langRef = useRef<ClinicalLang>(lang);
  langRef.current = lang;
  const c = COPY[lang];

  const [verifiedModalPayload, setVerifiedModalPayload] = useState<KioskLoginSuccessPayload | null>(null);
  const [twoHandProgress, setTwoHandProgress] = useState(0);
  const [twoHandDetected, setTwoHandDetected] = useState(false);
  const [leftHandUpState, setLeftHandUpState] = useState(false);
  const [rightHandUpState, setRightHandUpState] = useState(false);
  const [twoHandCameraReady, setTwoHandCameraReady] = useState(false);
  const [twoHandDetectorReady, setTwoHandDetectorReady] = useState(false);
  const [ownerGuardBanner, setOwnerGuardBanner] = useState<{
    status: OwnerLockStatus;
    text: string;
  } | null>(null);
  const [isWelcomeSpeechDone, setIsWelcomeSpeechDone] = useState(() => readStoredKioskVoiceMuted());
  const [raisedDuringSpeech, setRaisedDuringSpeech] = useState(false);
  const [voiceMuted, setVoiceMuted] = useState<boolean>(() => readStoredKioskVoiceMuted());
  const voiceMutedRef = useRef<boolean>(voiceMuted);
  voiceMutedRef.current = voiceMuted;
  const isSpeechDoneRef = useRef<boolean>(readStoredKioskVoiceMuted());
  const activeUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);

  const handleToggleVoiceMute = useCallback(() => {
    const nextMuted = writeStoredKioskVoiceMuted(!voiceMutedRef.current);
    voiceMutedRef.current = nextMuted;
    setVoiceMuted(nextMuted);
    if (nextMuted) {
      modalSpeakSeqRef.current += 1;
      cancelAllKioskVoiceSpeech(modalAudioRef.current);
      activeUtteranceRef.current = null;
      isSpeechDoneRef.current = true;
      setIsWelcomeSpeechDone(true);
      setRaisedDuringSpeech(false);
    }
  }, []);

  useEffect(() => {
    return subscribeKioskVoiceMuted((muted) => {
      voiceMutedRef.current = muted;
      setVoiceMuted(muted);
      if (muted) {
        modalSpeakSeqRef.current += 1;
        cancelAllKioskVoiceSpeech(modalAudioRef.current);
        activeUtteranceRef.current = null;
        isSpeechDoneRef.current = true;
        setIsWelcomeSpeechDone(true);
        setRaisedDuringSpeech(false);
      }
    });
  }, []);

  const handleSelectLang = useCallback(
    (nextLang: ClinicalLang) => {
      // Re-lock Speech-First Relay only when voice narration is enabled; keep unlocked when muted
      const muted = voiceMutedRef.current;
      isSpeechDoneRef.current = muted;
      setIsWelcomeSpeechDone(muted);
      setRaisedDuringSpeech(false);
      setTwoHandProgress(0);
      setTwoHandDetected(false);
      setLeftHandUpState(false);
      setRightHandUpState(false);
      setLang(nextLang);
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(
            'drtechcares_voice_coach_lang_v1',
            nextLang === 'cn' ? 'zh' : nextLang,
          );
        } catch {
          // Ignore storage errors
        }
      }
    },
    [setLang],
  );

  const [cameraPaused, setCameraPaused] = useState(false);
  const [clockText, setClockText] = useState<string>(() =>
    new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', hour12: false }),
  );

  useEffect(() => {
    const updateClock = () => {
      setClockText(
        new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', hour12: false }),
      );
    };
    updateClock();
    const timer = window.setInterval(updateClock, 15000);
    return () => window.clearInterval(timer);
  }, []);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [selectedCameraId, setSelectedCameraId] = useState<string | null>(() => {
    try {
      return typeof window !== 'undefined'
        ? window.localStorage.getItem('drtech_preferred_camera_id')
        : null;
    } catch {
      return null;
    }
  });
  const [activeCameraId, setActiveCameraId] = useState<string | null>(selectedCameraId);
  const [availableCameras, setAvailableCameras] = useState<ClinicalCameraDevice[]>([]);
  const [rotationDeg, setRotationDeg] = useState<0 | 90 | 180 | 270>(0);
  const rotationDegRef = useRef<0 | 90 | 180 | 270>(0);
  rotationDegRef.current = rotationDeg;
  const [mirrored, setMirrored] = useState(true);
  const [showCalibHud, setShowCalibHud] = useState(false);
  const showCalibHudRef = useRef(showCalibHud);
  showCalibHudRef.current = showCalibHud;
  const cameraPausedRef = useRef(false);
  const cameraErrorRef = useRef<string | null>(null);
  cameraErrorRef.current = cameraError;

  useEffect(() => {
    if (!showCalibHud) {
      setStaffPerfSnapshot(null);
      if (typeof window !== 'undefined') {
        delete (window as unknown as Record<string, unknown>).__drtechBiometricPerf;
      }
      return;
    }
    const snap = profilerRef.current.getSnapshot(performance.now());
    setStaffPerfSnapshot(snap);
    if (typeof window !== 'undefined') {
      (window as unknown as Record<string, unknown>).__drtechBiometricPerf = snap;
    }
    return () => {
      if (typeof window !== 'undefined') {
        delete (window as unknown as Record<string, unknown>).__drtechBiometricPerf;
      }
    };
  }, [showCalibHud]);

  useEffect(() => {
    let active = true;
    const syncDevices = async () => {
      const list = await listClinicalCameraDevices();
      if (active) {
        setAvailableCameras(list);
        // Auto-recover if a webcam is plugged back in while Kiosk was paused due to missing device
        if (list.length > 0 && cameraPausedRef.current && cameraErrorRef.current) {
          setSelectedCameraId(list[0].deviceId || null);
          setCameraError(null);
          setCameraPaused(false);
        }
      }
    };
    void syncDevices();
    const md = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    if (md?.addEventListener) {
      md.addEventListener('devicechange', syncDevices);
    }
    return () => {
      active = false;
      if (md?.removeEventListener) {
        md.removeEventListener('devicechange', syncDevices);
      }
    };
  }, []);

  const handleCycleCamera = useCallback(() => {
    if (availableCameras.length < 2) return;
    const activeId = activeCameraId ?? selectedCameraId;
    const currentIdx = availableCameras.findIndex((d) => d.deviceId === activeId);
    const nextCam = availableCameras[(currentIdx + 1) % availableCameras.length];
    if (!nextCam?.deviceId) return;
    setActiveCameraId(nextCam.deviceId);
    setSelectedCameraId(nextCam.deviceId);
    setCameraError(null);
    setCameraPaused(false);
    // Flush prior-camera embeddings, mirror cache, and liveness anchors so Camera 2 matches cleanly on Frame 1
    preferredMirrorModeRef.current = null;
    preferredDistanceModeRef.current = null;
    preferredWideCropRef.current = false;
    farBurstFramesRef.current = [];
    probeWindowRef.current = [];
    serverStreakRef.current = { patientId: null, scores: [] };
    streakGraceRef.current = createInitialFastScanStreakState();
    bioLivenessRef.current.reset();
    prevLivenessAnchorsRef.current = null;
    unmatchedClearFramesRef.current = 0;
    setScanMatchCount(0);
    setLiveMatchHud(null);
    setAmbiguousCloseHint(false);
    setScanStage('scanning');
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('drtech_preferred_camera_id', nextCam.deviceId);
      }
    } catch {
      // Ignore storage write errors
    }
  }, [activeCameraId, availableCameras, selectedCameraId]);

  const [scanStage, setScanStage] = useState<'scanning' | 'burst' | 'verifying' | 'not_found' | 'system_error'>('scanning');
  const [systemErrorReason, setSystemErrorReason] = useState<BiometricVerifyReasonCode | null>(null);
  const [staffDiagnostics, setStaffDiagnostics] = useState<
    (BiometricVerifyDiagnostics & { qualityPassedFrames: number; lastUpdatedAt: string }) | null
  >(null);
  // Single source of truth for confirmed match progress (0..KIOSK_FAST_MATCH_STREAK) shared by top badge & bottom counter
  const [scanMatchCount, setScanMatchCount] = useState(0);
  const [passiveLivenessVerified, setPassiveLivenessVerified] = useState(false);
  const passiveLivenessVerifiedRef = useRef(false);
  const prevLivenessAnchorsRef = useRef<PassiveLivenessAnchorsPx | null>(null);
  const [enrolledPatients, setEnrolledPatients] = useState<PatientRecord[]>([]);
  const enrolledPatientsRef = useRef<PatientRecord[]>([]);
  enrolledPatientsRef.current = enrolledPatients;
  // Default true so the very first Kiosk scan after opening Kiosk (e.g. immediately after
  // enrolling a new patient in /admin) always forces a fresh Supabase sync across edge isolates.
  const forceVerifyFreshDbRef = useRef(true);
  const [showNoFaceGuidance, setShowNoFaceGuidance] = useState(false);
  const [isNotFoundVoiceSpeaking, setIsNotFoundVoiceSpeaking] = useState(false);
  const [livenessInfo, setLivenessInfo] = useState<LivenessAndPoseReport | null>(null);
  const [bioReport, setBioReport] = useState<BiologicalLivenessReport | null>(null);
  const [inspectionInfo, setInspectionInfo] = useState<BiometricVerificationJson | null>(null);
  const [lastVerifyResult, setLastVerifyResult] = useState<KioskFaceVerifyResponse | null>(null);

  const modalCopy = verifiedModalPayload
    ? getKioskVerifiedModalCopy(lang, {
        fullName: verifiedModalPayload.patient.fullName,
        hn: verifiedModalPayload.patient.hn,
        nextAppointmentDate: verifiedModalPayload.patient.nextAppointmentDate,
        confidencePercent: verifiedModalPayload.confidencePercent,
        twoHandProgressPct: Math.round(twoHandProgress * 100),
      })
    : null;
  const modalAudioRef = useRef<HTMLAudioElement | null>(null);
  const modalSpeakSeqRef = useRef<number>(0);

  useEffect(() => {
    if (verifiedModalPayload?.patient?.id) {
      playGameSfx('unlock', { muted: voiceMuted });
    }
  }, [verifiedModalPayload?.patient?.id, voiceMuted]);

  useEffect(() => {
    const greeting = modalCopy?.voiceGreeting;
    if (!verifiedModalPayload || !greeting || typeof window === 'undefined') {
      isSpeechDoneRef.current = voiceMuted;
      setIsWelcomeSpeechDone(voiceMuted);
      setRaisedDuringSpeech(false);
      return;
    }

    const seq = ++modalSpeakSeqRef.current;
    const langOpt = LANG_OPTIONS.find((item) => item.code === lang) ?? LANG_OPTIONS[0];

    if (voiceMuted) {
      cancelAllKioskVoiceSpeech(modalAudioRef.current);
      activeUtteranceRef.current = null;
      isSpeechDoneRef.current = true;
      setIsWelcomeSpeechDone(true);
      setRaisedDuringSpeech(false);
      return;
    }

    // Lock two-hand confirmation strictly at 0% until welcome voice guidance completes
    isSpeechDoneRef.current = false;
    setIsWelcomeSpeechDone(false);
    setRaisedDuringSpeech(false);
    setTwoHandProgress(0);
    setTwoHandDetected(false);
    setLeftHandUpState(false);
    setRightHandUpState(false);

    let finished = false;
    let webFallbackTimer: number | null = null;
    let safetyTimer: number | null = null;
    let speakingPollTimer: number | null = null;
    let synthStallTimer: number | null = null;
    const fallbackMs = computeWelcomeSpeechFallbackMs(greeting);
    const hardDeadlineAt = Date.now() + fallbackMs + 5000;

    const clearTimers = () => {
      if (webFallbackTimer !== null) {
        window.clearTimeout(webFallbackTimer);
        webFallbackTimer = null;
      }
      if (safetyTimer !== null) {
        window.clearTimeout(safetyTimer);
        safetyTimer = null;
      }
      if (speakingPollTimer !== null) {
        window.clearInterval(speakingPollTimer);
        speakingPollTimer = null;
      }
      if (synthStallTimer !== null) {
        window.clearTimeout(synthStallTimer);
        synthStallTimer = null;
      }
    };

    const markSpeechDone = () => {
      if (finished || modalSpeakSeqRef.current !== seq) return;
      finished = true;
      clearTimers();
      activeUtteranceRef.current = null;
      // Clear any stalled browser speechSynthesis utterance so `browserSpeaking` cannot stay true
      if ('speechSynthesis' in window) {
        try {
          if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
            window.speechSynthesis.cancel();
          }
        } catch {
          // Ignore synthesis cancel errors
        }
      }
      isSpeechDoneRef.current = true;
      setIsWelcomeSpeechDone(true);
      setRaisedDuringSpeech(false);
    };

    const stopSpeech = () => {
      modalSpeakSeqRef.current += 1;
      finished = true;
      clearTimers();
      activeUtteranceRef.current = null;
      const audio = modalAudioRef.current;
      if (audio) {
        try {
          audio.onended = null;
          audio.onerror = null;
          audio.pause();
          audio.currentTime = 0;
        } catch {
          // Ignore audio cleanup errors
        }
      }
      if ('speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // Ignore synthesis cancel errors
        }
      }
      isSpeechDoneRef.current = voiceMutedRef.current;
      setIsWelcomeSpeechDone(voiceMutedRef.current);
      setRaisedDuringSpeech(false);
    };

    // Cancel any residual utterance before speaking the welcome instructions
    if ('speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore synthesis cancel errors
      }
    }

    const startSafetyMonitor = () => {
      safetyTimer = window.setTimeout(() => {
        safetyTimer = null;
        if (finished || modalSpeakSeqRef.current !== seq) return;
        const checkAndUnlock = () => {
          if (finished || modalSpeakSeqRef.current !== seq) return;
          const synthSpeaking =
            'speechSynthesis' in window &&
            Boolean(window.speechSynthesis.speaking || window.speechSynthesis.pending);
          const audioEl = modalAudioRef.current;
          const audioPlaying = Boolean(
            audioEl && !audioEl.paused && !audioEl.ended && audioEl.currentTime > 0,
          );
          if ((!synthSpeaking && !audioPlaying) || Date.now() >= hardDeadlineAt) {
            markSpeechDone();
          }
        };
        checkAndUnlock();
        if (!finished && modalSpeakSeqRef.current === seq) {
          speakingPollTimer = window.setInterval(checkAndUnlock, 250);
        }
      }, fallbackMs);
    };
    startSafetyMonitor();

    let fallbackTriggered = false;
    let startWatchdog: number | null = window.setTimeout(() => {
      if (!finished && modalSpeakSeqRef.current === seq) {
        markSpeechDone();
      }
    }, VERIFIED_MODAL_TTS_STALL_TIMEOUT_MS);
    const clearStartWatchdog = () => {
      if (startWatchdog !== null) {
        window.clearTimeout(startWatchdog);
        startWatchdog = null;
      }
    };

    const speakWebFallback = () => {
      if (fallbackTriggered || finished || modalSpeakSeqRef.current !== seq) return;
      fallbackTriggered = true;
      clearStartWatchdog();
      if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
        markSpeechDone();
        return;
      }
      try {
        const synth = window.speechSynthesis;
        const wasBusy = synth.speaking || synth.pending;
        if (wasBusy) synth.cancel();
        const startUtterance = () => {
          if (finished || modalSpeakSeqRef.current !== seq) return;
          const voices = synth.getVoices();
          const matchedVoice = pickSpeechVoice(voices, langOpt.bcp47);
          const cleanSpeechText = sanitizeSpeechText(greeting);
          if (!cleanSpeechText) {
            markSpeechDone();
            return;
          }
          const utterance = new SpeechSynthesisUtterance(cleanSpeechText);
          utterance.lang = matchedVoice?.lang || langOpt.bcp47;
          if (matchedVoice) utterance.voice = matchedVoice;
          utterance.rate = VERIFIED_MODAL_SPEECH_RATE;
          // 2500ms fallback guard so muted/stalled browser speechSynthesis never blocks the gesture gate
          if (synthStallTimer !== null) {
            window.clearTimeout(synthStallTimer);
          }
          synthStallTimer = window.setTimeout(() => {
            synthStallTimer = null;
            if (!finished && modalSpeakSeqRef.current === seq) {
              markSpeechDone();
            }
          }, VERIFIED_MODAL_TTS_STALL_TIMEOUT_MS);
          utterance.onstart = () => {
            if (synthStallTimer !== null) {
              window.clearTimeout(synthStallTimer);
              synthStallTimer = null;
            }
          };
          utterance.onend = () => markSpeechDone();
          utterance.onerror = () => {
            activeUtteranceRef.current = null;
            markSpeechDone();
          };
          activeUtteranceRef.current = utterance;
          synth.speak(utterance);
        };
        if (wasBusy) {
          webFallbackTimer = window.setTimeout(() => {
            webFallbackTimer = null;
            startUtterance();
          }, 60);
        } else {
          startUtterance();
        }
      } catch {
        markSpeechDone();
      }
    };

    if (typeof Audio !== 'undefined') {
      try {
        let audio = modalAudioRef.current;
        if (!audio) {
          audio = new Audio();
          audio.preload = 'auto';
          modalAudioRef.current = audio;
        }
        audio.onplaying = () => clearStartWatchdog();
        audio.onended = () => {
          clearStartWatchdog();
          markSpeechDone();
        };
        audio.onerror = () => speakWebFallback();
        audio.defaultPlaybackRate = 0.93;
        const pitchAudio = audio as HTMLAudioElement & {
          preservesPitch?: boolean;
          webkitPreservesPitch?: boolean;
        };
        if ('preservesPitch' in pitchAudio) pitchAudio.preservesPitch = true;
        if ('webkitPreservesPitch' in pitchAudio) pitchAudio.webkitPreservesPitch = true;
        audio.src = buildTtsProxyUrl(greeting, langOpt.ttsLang);
        audio.playbackRate = 0.93;
        const p = audio.play();
        if (p && typeof p.catch === 'function') {
          p.catch((err: unknown) => {
            const name =
              err && typeof err === 'object' && 'name' in err ? String((err as { name: string }).name) : '';
            if (name !== 'AbortError') {
              speakWebFallback();
            } else {
              clearStartWatchdog();
            }
          });
        }
      } catch {
        speakWebFallback();
      }
    } else {
      speakWebFallback();
    }

    return () => {
      clearStartWatchdog();
      stopSpeech();
    };
  }, [verifiedModalPayload?.patient.id, lang, modalCopy?.voiceGreeting, voiceMuted]);

  const [showPinModal, setShowPinModal] = useState(false);
  const [pinDigits, setPinDigits] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinSubmitting, setPinSubmitting] = useState(false);

  const [showAboutModal, setShowAboutModal] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [scanGeneration, setScanGeneration] = useState(0);
  const [hudBox, setHudBox] = useState<{ xPct: number; yPct: number; wPct: number; hPct: number } | null>(null);
  const hudBoxElRef = useRef<HTMLDivElement | null>(null);
  const autoZoomStageRef = useRef<HTMLDivElement | null>(null);
  const [autoZoomHudFactor, setAutoZoomHudFactor] = useState<number>(1);
  const [autoFocusHud, setAutoFocusHud] = useState<{
    mode: 'continuous' | 'single-shot' | 'software';
    farSearch: boolean;
    opticalZoom: number;
  }>({ mode: 'software', farSearch: false, opticalZoom: 1 });
  const uprightVideoCanvasRef = useRef<HTMLCanvasElement | null>(null);
  cameraPausedRef.current = cameraPaused;
  const faceMeshCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const clearFaceMeshCanvas = useCallback(() => {
    const canvas = faceMeshCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  }, []);
  const [dbAccountCount, setDbAccountCount] = useState(0);
  const [totalAccountCount, setTotalAccountCount] = useState(0);
  const [legacyAccountCount, setLegacyAccountCount] = useState(0);
  const [supabaseSyncedFromCloud, setSupabaseSyncedFromCloud] = useState<boolean>(false);
  const [supabaseSyncError, setSupabaseSyncError] = useState<string | null>(null);
  const [liveMatchHud, setLiveMatchHud] = useState<{
    patientId: string;
    hn: string;
    fullName: string;
    confidencePercent: number;
    streak: number;
    confirmed: boolean;
  } | null>(null);
  const [liveOverlay, setLiveOverlay] = useState<KioskFaceBoundingBoxOverlay | null>(null);
  const liveOverlayRef = useRef<KioskFaceBoundingBoxOverlay | null>(null);
  const [liveDebugHud, setLiveDebugHud] = useState<{
    validAccounts: number;
    totalAccounts: number;
    legacyAccounts: number;
    syncedFromSupabase?: boolean;
    hasEvaluatedMatch?: boolean;
    gatePassed?: boolean;
    topName: string | null;
    topPct: number;
    centeredPct?: number;
    streak: number;
    requiredStreak: number;
    reason: string;
  } | null>(null);
  const probeWindowRef = useRef<
    Array<{
      ts: number;
      embedding: number[];
      sharpness: number;
      appearancePatch384?: number[];
      craniofacialRatios12?: number[];
      ocularIrisPatch256?: number[];
      irisOcularRatios8?: number[];
      yawDeg: number;
      pitchDeg: number;
    }>
  >([]);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const activeStreamRef = useRef<MediaStream | null>(null);
  const confirmVideoRef = useRef<HTMLVideoElement | null>(null);
  const confirmCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const confirmAutoZoomStageRef = useRef<HTMLDivElement | null>(null);
  const [confirmAutoZoomHudFactor, setConfirmAutoZoomHudFactor] = useState<number>(1);
  const [confirmFarSearchHud, setConfirmFarSearchHud] = useState<boolean>(false);
  const confirmProgressFillRef = useRef<HTMLDivElement | null>(null);
  const confirmProgressTextRef = useRef<HTMLSpanElement | null>(null);
  const confirmPillLabelRef = useRef<HTMLSpanElement | null>(null);
  const confirmBtnFillRef = useRef<HTMLSpanElement | null>(null);
  const confirmBtnLabelRef = useRef<HTMLSpanElement | null>(null);
  const [verifiedBackHandSide, setVerifiedBackHandSide] = useState<VerifiedBackHandSide>(() =>
    pickRandomVerifiedBackHandSide(),
  );
  const verifiedBackHandSideRef = useRef<VerifiedBackHandSide>(verifiedBackHandSide);
  verifiedBackHandSideRef.current = verifiedBackHandSide;
  const confirmBackBtnFillRef = useRef<HTMLSpanElement | null>(null);
  const confirmBackBtnPctRef = useRef<HTMLSpanElement | null>(null);
  const alignCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const contextCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const roiCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const matchSnapCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const detectCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fallbackSnapCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const mirrorSnapCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const preferredMirrorModeRef = useRef<'normal' | 'mirrored' | null>(null);
  const crossDistanceSnapCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const farBurstCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const farBurstFramesRef = useRef<
    { rgba: Uint8ClampedArray; width: number; height: number; fhr: number; ts: number }[]
  >([]);
  const preferredDistanceModeRef = useRef<CrossDistanceSynthMode | null>(null);
  const preferredWideCropRef = useRef<boolean>(false);
  const irisLeftCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const irisRightCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const profilerRef = useRef<KioskBiometricScanProfiler>(new KioskBiometricScanProfiler());
  const [staffPerfSnapshot, setStaffPerfSnapshot] = useState<KioskProfilerLiveSnapshot | null>(null);
  const qualityPassedFramesRef = useRef<number>(0);
  const isInferringRef = useRef<boolean>(false);
  const streakGraceRef = useRef<FastScanStreakState>(createInitialFastScanStreakState());
  const serverStreakRef = useRef<{ patientId: string | null; scores: number[] }>({
    patientId: null,
    scores: [],
  });
  const ambiguousSeenInAttemptRef = useRef<boolean>(false);
  const [readinessHint, setReadinessHint] = useState<string | null>(null);
  const readinessHintRef = useRef<string | null>(null);
  const updateReadinessHint = useCallback((next: string | null) => {
    if (readinessHintRef.current === next) return;
    readinessHintRef.current = next;
    setReadinessHint(next);
  }, []);
  const [irisHudState, setIrisHudState] = useState<{
    irisLocked: boolean;
    ocularMatchPct: number | null;
    ipdPx: number | null;
    latencyMs: number | null;
  }>({
    irisLocked: false,
    ocularMatchPct: null,
    ipdPx: null,
    latencyMs: null,
  });
  const bioLivenessRef = useRef(new BiologicalLivenessTracker());
  const bioReportRef = useRef<BiologicalLivenessReport | null>(null);
  bioReportRef.current = bioReport;
  const verifiedModalPayloadRef = useRef<KioskLoginSuccessPayload | null>(null);
  verifiedModalPayloadRef.current = verifiedModalPayload;
  const openVerifiedModal = useCallback((payload: KioskLoginSuccessPayload) => {
    const startUnlocked = Boolean(voiceMutedRef.current);
    isSpeechDoneRef.current = startUnlocked;
    setIsWelcomeSpeechDone(startUnlocked);
    setRaisedDuringSpeech(false);
    setTwoHandProgress(0);
    setTwoHandDetected(false);
    setLeftHandUpState(false);
    setRightHandUpState(false);
    setOwnerGuardBanner(null);
    setConfirmFarSearchHud(false);
    probeWindowRef.current = [];
    if (confirmProgressFillRef.current) {
      confirmProgressFillRef.current.style.transform = 'scaleX(0)';
    }
    if (confirmBtnFillRef.current) {
      confirmBtnFillRef.current.style.transform = 'scaleX(0)';
    }
    verifiedModalPayloadRef.current = payload;
    setVerifiedModalPayload(payload);
    // Warm the heavy Rehab PoseLandmarker ONLY after face login succeeds, never mid-face-scan!
    void preloadRehabPosePipeline();
    if (confirmBackBtnFillRef.current) {
      confirmBackBtnFillRef.current.style.transform = 'scaleX(0)';
    }
    if (confirmBackBtnPctRef.current) {
      confirmBackBtnPctRef.current.textContent = '';
    }
    const nextBackSide = pickRandomVerifiedBackHandSide();
    verifiedBackHandSideRef.current = nextBackSide;
    setVerifiedBackHandSide(nextBackSide);
  }, []);
  useEffect(() => {
    // Keep camera MediaStream live across the Success confirmation card:
    // NEVER pause `videoRef.current` here (pausing froze post-match face & hand detection!).
    // Immediately bind the live stream onto `confirmVideoRef.current` and start playback.
    if (verifiedModalPayload) {
      const cv = confirmVideoRef.current;
      const liveStream = activeStreamRef.current ?? (videoRef.current?.srcObject as MediaStream | null);
      if (cv && liveStream) {
        if (cv.srcObject !== liveStream) {
          cv.srcObject = liveStream;
        }
        void cv.play().catch(() => {});
      }
      return;
    }
    const v = videoRef.current;
    if (v && v.srcObject && !cameraPaused && v.paused) {
      void v.play().catch(() => {});
    }
  }, [verifiedModalPayload, cameraPaused]);
  const [verifiedAnimDone, setVerifiedAnimDone] = useState(false);
  useEffect(() => {
    if (!verifiedModalPayload) {
      setVerifiedAnimDone(false);
      return;
    }
    setVerifiedAnimDone(false);
    const timerId = window.setTimeout(() => {
      setVerifiedAnimDone(true);
    }, KIOSK_AUTH_HOLD_DELAY_MS);
    return () => window.clearTimeout(timerId);
  }, [verifiedModalPayload]);
  const onPatientAuthenticatedRef = useRef(onPatientAuthenticated);
  onPatientAuthenticatedRef.current = onPatientAuthenticated;
  const proceedToExerciseSession = useCallback((payload: KioskLoginSuccessPayload) => {
    modalSpeakSeqRef.current += 1;
    cancelAllKioskVoiceSpeech(modalAudioRef.current);
    activeUtteranceRef.current = null;
    excludedPatientIdsRef.current = [];
    onPatientAuthenticatedRef.current(payload);
  }, []);
  const presenceRef = useRef(new FacePresenceTracker());
  const verifyingLockRef = useRef(false);
  const edgeTelemetryRef = useRef<EdgeKioskTelemetryPayload | null>(null);

  const edgeMatchStreakRef = useRef<{ patientId: string | null; count: number }>({
    patientId: null,
    count: 0,
  });

  const { connected: edgeConnected, telemetry: edgeTelemetry } = useEdgeVisionSocket({
    enabled: !cameraPaused && !staffModalOpen && !showPinModal,
    onPatientMatch: (edgeMatch) => {
      if (verifiedModalPayloadRef.current || verifyingLockRef.current || !edgeMatch.id) return;
      if (
        excludedPatientIdsRef.current.includes(edgeMatch.id) ||
        (edgeMatch.hn && excludedPatientIdsRef.current.includes(edgeMatch.hn))
      ) {
        edgeMatchStreakRef.current = { patientId: null, count: 0 };
        return;
      }
      // Edge Python socket is telemetry-only: NEVER bypass live server /api/biometric/verify
      if (typeof edgeMatch.similarity === 'number' && edgeMatch.similarity >= 0.88) {
        if (edgeMatchStreakRef.current.patientId === edgeMatch.id) {
          edgeMatchStreakRef.current.count += 1;
        } else {
          edgeMatchStreakRef.current = { patientId: edgeMatch.id, count: 1 };
        }
        if (edgeMatchStreakRef.current.count >= 4) {
          edgeMatchStreakRef.current = { patientId: null, count: 0 };
          void refreshBiometricLibraryStats(true);
        }
      }
    },
  });
  edgeTelemetryRef.current = edgeTelemetry;
  const accountCountsRef = useRef<{ valid: number; total: number; legacy: number; filtered: number }>({
    valid: 0,
    total: 0,
    legacy: 0,
    filtered: 0,
  });
  const rescanCooldownUntilRef = useRef<number>(0);
  const backMatchCooldownUntilRef = useRef<number>(0);
  const unmatchedClearFramesRef = useRef<number>(0);
  const noFaceSinceRef = useRef<number | null>(null);
  const scanDecisionStartAtRef = useRef<number>(0);
  const totalEvaluatedFramesRef = useRef<number>(0);
  const serverRejectCountRef = useRef<number>(0);
  const excludedPatientIdsRef = useRef<string[]>([]);
  const [turningHintPct, setTurningHintPct] = useState<number | null>(null);
  const [ambiguousCloseHint, setAmbiguousCloseHint] = useState(false);
  const mirroredRef = useRef(mirrored);
  mirroredRef.current = mirrored;
  const lastCandidatesSyncAtRef = useRef<number>(0);
  const candidatesLoadedRef = useRef<boolean>(false);
  const humanWarmupReadyRef = useRef<boolean>(false);
  const toastTimerRef = useRef<number | null>(null);
  const pinSubmitTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      if (pinSubmitTimerRef.current !== null) window.clearTimeout(pinSubmitTimerRef.current);
    };
  }, []);

  const getPendingOutboxPatientKeys = useCallback((): Set<string> => {
    const keys = new Set<string>();
    if (typeof DrTechCaresApiClient.readPendingBiometricOutbox === 'function') {
      for (const item of DrTechCaresApiClient.readPendingBiometricOutbox()) {
        const pid = (item.patientId ?? '').trim().toLowerCase();
        const hn = (item.hn ?? '').trim().toLowerCase();
        if (pid) keys.add(pid);
        if (hn) keys.add(hn);
      }
    }
    return keys;
  }, []);

  /**
   * Refreshes count-only biometric library telemetry from /api/biometrics/stats.
   * ZERO patient face vectors, names, or HNs are ever downloaded to the Kiosk browser.
   * When `warmVerifyCache` is true, asks the edge Worker to warm its server-side template RAM cache.
   */
  const refreshBiometricLibraryStats = useCallback(async (force = false, warmVerifyCache = false) => {
    const now = Date.now();
    if (!force && lastCandidatesSyncAtRef.current > 0 && now - lastCandidatesSyncAtRef.current < 120_000) {
      return;
    }
    lastCandidatesSyncAtRef.current = now;
    if (typeof apiClient.getBiometricLibraryStats !== 'function') {
      candidatesLoadedRef.current = true;
      return;
    }
    try {
      const stats: BiometricLibraryStatsResponse = await apiClient.getBiometricLibraryStats(
        force,
        warmVerifyCache,
      );
      const pendingKeys = getPendingOutboxPatientKeys();

      // Authoritative Cloud Reconciliation:
      // When live Supabase confirms 0 active patients (`dbSynced === true`), purge any stale
      // deleted/old-project ghost profiles left in IndexedDB / localStorage (preserving only
      // genuine offline enrollments still queued in pendingOutbox waiting to upload).
      if (stats.dbSynced && stats.totalActivePatients === 0) {
        void reconcileLocalBiometricCachesWithCloud(pendingKeys);
        const retainedPending =
          pendingKeys.size === 0
            ? []
            : enrolledPatientsRef.current.filter((p) => {
                const pid = (p.id ?? '').trim().toLowerCase();
                const hn = (p.hn ?? '').trim().toLowerCase();
                return (pid && pendingKeys.has(pid)) || (hn && pendingKeys.has(hn));
              });
        enrolledPatientsRef.current = retainedPending;
        setEnrolledPatients(retainedPending);
      }

      const localVerifiedCount = enrolledPatientsRef.current.filter((p) => {
        if (p.faceBiometricStatus !== 'VERIFIED') return false;
        if (!stats.dbSynced) return true;
        const pid = (p.id ?? '').trim().toLowerCase();
        const hn = (p.hn ?? '').trim().toLowerCase();
        return (pid && pendingKeys.has(pid)) || (hn && pendingKeys.has(hn));
      }).length;
      const effectiveValidCount = stats.dbSynced
        ? stats.compatibleTemplatesCount + localVerifiedCount
        : Math.max(stats.compatibleTemplatesCount, localVerifiedCount);
      const effectiveTotalCount = stats.dbSynced
        ? Math.max(stats.totalActivePatients, effectiveValidCount)
        : Math.max(stats.totalActivePatients, enrolledPatientsRef.current.length, effectiveValidCount);
      candidatesLoadedRef.current = true;
      accountCountsRef.current = {
        valid: effectiveValidCount,
        total: effectiveTotalCount,
        legacy: stats.versionMismatchCount,
        filtered: stats.filteredOutCount,
      };
      setDbAccountCount(effectiveValidCount);
      setTotalAccountCount(effectiveTotalCount);
      setLegacyAccountCount(stats.versionMismatchCount);
      setSupabaseSyncedFromCloud(stats.dbSynced);
      setSupabaseSyncError(null);
      setLiveDebugHud((prev) => ({
        validAccounts: effectiveValidCount,
        totalAccounts: effectiveTotalCount,
        legacyAccounts: stats.versionMismatchCount,
        syncedFromSupabase: stats.dbSynced,
        hasEvaluatedMatch: prev?.hasEvaluatedMatch,
        gatePassed: prev?.gatePassed,
        topName: prev?.topName ?? null,
        topPct: prev?.topPct ?? 0,
        centeredPct: prev?.centeredPct,
        streak: prev?.streak ?? 0,
        requiredStreak: KIOSK_FAST_MATCH_STREAK,
        reason: prev?.reason ?? (effectiveValidCount === 0 ? 'NO_TEMPLATES_IN_LIBRARY' : 'READY'),
      }));
    } catch (err) {
      candidatesLoadedRef.current = true;
      const errCode: BiometricVerifyReasonCode =
        err instanceof ApiError && err.status === 403
          ? 'PERMISSION_DENIED'
          : err instanceof ApiError && err.status === 408
            ? 'TIMEOUT'
            : 'SERVER_ERROR';
      setSupabaseSyncedFromCloud(false);
      setSupabaseSyncError(err instanceof Error ? err.message : 'Supabase sync unavailable');
      setStaffDiagnostics((prev) => ({
        reasonCode: errCode,
        evaluatedCandidatesCount: prev?.evaluatedCandidatesCount ?? 0,
        totalActivePatients: prev?.totalActivePatients ?? accountCountsRef.current.total,
        compatibleTemplatesCount: prev?.compatibleTemplatesCount ?? accountCountsRef.current.valid,
        versionMismatchCount: prev?.versionMismatchCount ?? accountCountsRef.current.legacy,
        filteredOutCount: prev?.filteredOutCount ?? accountCountsRef.current.filtered,
        thresholdPercent: prev?.thresholdPercent ?? 87,
        livenessPassed: prev?.livenessPassed ?? false,
        top1Code: prev?.top1Code ?? null,
        top1ScorePercent: prev?.top1ScorePercent ?? 0,
        top1CenteredPercent: prev?.top1CenteredPercent ?? 0,
        top2Code: prev?.top2Code ?? null,
        top2ScorePercent: prev?.top2ScorePercent ?? 0,
        marginPercent: prev?.marginPercent ?? 0,
        gateFailCodes: [errCode],
        probeDim: prev?.probeDim ?? 1024,
        probeEngine: prev?.probeEngine ?? BIOMETRIC_ENGINE_ID,
        dbFresh: false,
        qualityPassedFrames: qualityPassedFramesRef.current,
        lastUpdatedAt: new Date().toISOString(),
      }));
    }
  }, [apiClient, getPendingOutboxPatientKeys]);

  /**
   * Hydrates permanently enrolled 120-frame patient templates from Permanent IndexedDB,
   * Rust ChaCha20-Poly1305 AEAD Vault, Durable Outbox, and localStorage so Kiosk face scan
   * ALWAYS finds registered accounts across deploys, restarts, and temporary Supabase outages.
   */
  const hydratePermanentLocalEnrolledPatients = useCallback(async () => {
    try {
      const deletedSet =
        typeof DrTechCaresApiClient.readDeletedTombstones === 'function'
          ? DrTechCaresApiClient.readDeletedTombstones()
          : new Set<string>();
      const [idbProfiles, lsProfiles] = await Promise.all([
        loadAllProfilesFromPermanentIdb().catch(() => []),
        Promise.resolve(readLocalBiometricVault()),
      ]);
      const combined = convertVaultProfilesToPatientRecords([...idbProfiles, ...lsProfiles]);

      // Also include any queued Durable Outbox enrollments waiting for Supabase cloud sync
      if (typeof DrTechCaresApiClient.readPendingBiometricOutbox === 'function') {
        const pending = DrTechCaresApiClient.readPendingBiometricOutbox();
        for (const item of pending) {
          const pay = item.payload ?? {};
          const rawMaster = pay.masterEmbedding ?? pay.master_embedding;
          if (!Array.isArray(rawMaster) || rawMaster.length < 128) continue;
          const normRec = normalizePatientRecord(
            {
              id: item.patientId,
              hn: item.hn || String(pay.hn ?? ''),
              fullName: String(pay.fullName ?? pay.full_name ?? item.hn ?? item.patientId),
              diagnosis: String(pay.diagnosis ?? 'General Rehabilitation'),
              assignedPtId: String(pay.assignedPtId ?? 'user-pt-1'),
              nextAppointmentDate: String(pay.nextAppointmentDate ?? ''),
              registrationStatus: 'active',
              faceBiometricStatus: 'VERIFIED',
              faceFramesCount: typeof pay.framesCaptured === 'number' ? pay.framesCaptured : 120,
              masterEmbedding: rawMaster,
              angleEmbeddings: pay.angleEmbeddings ?? pay.angle_embeddings,
              exemplarEmbeddings: pay.exemplarEmbeddings ?? pay.exemplar_embeddings,
              geometricRatios: pay.geometricRatios ?? pay.geometric_ratios,
              faceImageUrl: typeof pay.faceImageUrl === 'string' ? pay.faceImageUrl : undefined,
              rehabSchedules: Array.isArray(pay.rehabSchedules) ? pay.rehabSchedules : undefined,
            },
            { requireRealVectorsForVerified: false },
          );
          if (normRec.masterEmbedding && normRec.masterEmbedding.length >= 128) {
            combined.push(normRec);
          }
        }
      }

      // Also read drtech_patients localStorage mirror if present
      if (typeof globalThis.localStorage !== 'undefined') {
        try {
          const rawPatients = globalThis.localStorage.getItem('drtech_patients');
          const parsed = rawPatients ? (JSON.parse(rawPatients) as unknown) : [];
          if (Array.isArray(parsed)) {
            for (const rec of parsed) {
              const norm = normalizePatientRecord(rec, { requireRealVectorsForVerified: true });
              if (norm.id && norm.faceBiometricStatus === 'VERIFIED' && norm.masterEmbedding && norm.masterEmbedding.length >= 128) {
                combined.push(norm);
              }
            }
          }
        } catch {
          // Ignore malformed localStorage cache
        }
      }

      let merged = enrolledPatientsRef.current;
      for (const pat of combined) {
        const pidLo = (pat.id ?? '').trim().toLowerCase();
        const hnLo = (pat.hn ?? '').trim().toLowerCase();
        if (!pidLo || deletedSet.has(pidLo) || (hnLo && deletedSet.has(hnLo))) continue;
        merged = mergeEnrolledPatientIntoKioskList(merged, pat);
      }

      if (merged !== enrolledPatientsRef.current) {
        enrolledPatientsRef.current = merged;
        setEnrolledPatients(merged);
        const localVerifiedCount = merged.filter((p) => p.faceBiometricStatus === 'VERIFIED').length;
        if (localVerifiedCount > 0) {
          const nextValid = Math.max(accountCountsRef.current.valid, localVerifiedCount);
          const nextTotal = Math.max(accountCountsRef.current.total, merged.length, nextValid);
          accountCountsRef.current = {
            ...accountCountsRef.current,
            valid: nextValid,
            total: nextTotal,
          };
          setDbAccountCount(nextValid);
          setTotalAccountCount(nextTotal);
        }
      }
    } catch {
      // Best-effort permanent vault hydration
    }
  }, []);

  useEffect(() => {
    // Hydrate Permanent IndexedDB + Rust AEAD Vault immediately on mount, then warm server RAM cache once
    void hydratePermanentLocalEnrolledPatients();
    void apiClient.flushPendingBiometricOutbox?.().catch(() => 0);
    void refreshBiometricLibraryStats(true, true);
    if (typeof window === 'undefined') return;
    const onFocus = () => {
      void hydratePermanentLocalEnrolledPatients();
      void apiClient.flushPendingBiometricOutbox?.().catch(() => 0);
      void refreshBiometricLibraryStats(false, false);
    };
    const onOnline = () => {
      void apiClient.flushPendingBiometricOutbox?.().then((flushed) => {
        if (flushed > 0) void refreshBiometricLibraryStats(true, true);
      }).catch(() => {});
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onOnline);
    const pollTimer = window.setInterval(() => {
      if (!document.hidden) {
        void refreshBiometricLibraryStats(false, false);
      }
    }, 300_000);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onOnline);
      window.clearInterval(pollTimer);
    };
  }, [apiClient, hydratePermanentLocalEnrolledPatients, refreshBiometricLibraryStats]);

  const supabaseHost = (() => {
    const raw = import.meta.env.VITE_SUPABASE_URL as string | undefined;
    if (!raw) return 'cloud-api';
    try {
      return new URL(raw).host;
    } catch {
      return raw;
    }
  })();

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToastMsg((prev) => (prev === msg ? null : prev));
    }, 4500);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    // Listen ONLY for explicit enrollment/update/delete events instead of polling GET /api/biometrics/index
    // every 30s (prevents downloading megabytes of unused 1024-D vectors to the Kiosk browser).
    const onIndexChanged = () => {
      forceVerifyFreshDbRef.current = true;
      void hydratePermanentLocalEnrolledPatients();
      void refreshBiometricLibraryStats(true, false);
    };
    window.addEventListener(BIOMETRIC_INDEX_CHANGED_EVENT, onIndexChanged);
    return () => {
      window.removeEventListener(BIOMETRIC_INDEX_CHANGED_EVENT, onIndexChanged);
    };
  }, [hydratePermanentLocalEnrolledPatients, refreshBiometricLibraryStats]);

  const handleRestartScan = useCallback(() => {
    verifyingLockRef.current = false;
    isInferringRef.current = false;
    streakGraceRef.current = createInitialFastScanStreakState();
    serverStreakRef.current = { patientId: null, scores: [] };
    ambiguousSeenInAttemptRef.current = false;
    qualityPassedFramesRef.current = 0;
    profilerRef.current.resetFaceAttempt();
    presenceRef.current.reset();
    bioLivenessRef.current.reset();
    probeWindowRef.current = [];
    unmatchedClearFramesRef.current = 0;
    noFaceSinceRef.current = null;
    scanDecisionStartAtRef.current = 0;
    totalEvaluatedFramesRef.current = 0;
    serverRejectCountRef.current = 0;
    rescanCooldownUntilRef.current = Date.now() + KIOSK_RESCAN_COOLDOWN_MS;
    backMatchCooldownUntilRef.current = 0;
    forceVerifyFreshDbRef.current = true;
    setSystemErrorReason(null);
    setShowNoFaceGuidance(false);
    setIsNotFoundVoiceSpeaking(false);
    updateReadinessHint(null);
    preferredMirrorModeRef.current = null;
    preferredDistanceModeRef.current = null;
    preferredWideCropRef.current = false;
    farBurstFramesRef.current = [];
    setIrisHudState({ irisLocked: false, ocularMatchPct: null, ipdPx: null, latencyMs: null });
    cancelAllKioskVoiceSpeech(modalAudioRef.current);
    setScanMatchCount(0);
    passiveLivenessVerifiedRef.current = false;
    setPassiveLivenessVerified(false);
    prevLivenessAnchorsRef.current = null;
    setInspectionInfo(null);
    setLivenessInfo(null);
    setBioReport(null);
    setHudBox(null);
    clearFaceMeshCanvas();
    setLiveMatchHud(null);
    liveOverlayRef.current = null;
    setLiveOverlay(null);
    setLiveDebugHud((prev) =>
      prev
        ? {
            ...prev,
            hasEvaluatedMatch: false,
            gatePassed: false,
            topName: null,
            topPct: 0,
            streak: 0,
          }
        : null,
    );
    setTurningHintPct(null);
    setAmbiguousCloseHint(false);
    isSpeechDoneRef.current = false;
    setIsWelcomeSpeechDone(false);
    setRaisedDuringSpeech(false);
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore synthesis cancel errors
      }
    }
    verifiedModalPayloadRef.current = null;
    setVerifiedModalPayload(null);
    setTwoHandProgress(0);
    setTwoHandDetected(false);
    setLeftHandUpState(false);
    setRightHandUpState(false);
    setTwoHandCameraReady(false);
    setOwnerGuardBanner(null);
    setConfirmAutoZoomHudFactor(1);
    setConfirmFarSearchHud(false);
    setCameraError(null);
    setCameraPaused(false);
    setScanStage('scanning');
    setScanGeneration((g) => g + 1);
    edgeMatchStreakRef.current = { patientId: null, count: 0 };
    void refreshBiometricLibraryStats(true, true);
  }, [refreshBiometricLibraryStats]);

  const handleBackFromVerifiedModal = useCallback(() => {
    handleRestartScan();
    // Pause automatic re-match briefly so clicking "Back" returns cleanly to the Face Login screen
    // instead of immediately re-triggering the Success modal while standing in front of the camera.
    backMatchCooldownUntilRef.current = Date.now() + 3000;
  }, [handleRestartScan]);
  const handleBackFromVerifiedModalRef = useRef(handleBackFromVerifiedModal);
  handleBackFromVerifiedModalRef.current = handleBackFromVerifiedModal;

  const handleRejectWrongMatchAndRescan = useCallback(() => {
    const wrong = verifiedModalPayloadRef.current?.patient;
    if (wrong) {
      const nextExcluded = new Set(excludedPatientIdsRef.current);
      if (wrong.id) nextExcluded.add(wrong.id);
      if (wrong.hn) nextExcluded.add(wrong.hn);
      excludedPatientIdsRef.current = Array.from(nextExcluded);
    }
    handleRestartScan();
  }, [handleRestartScan]);

  useEffect(() => {
    purgeLegacyBiometricCache();
  }, []);

  const isNotFoundStage = scanStage === 'not_found';
  const isSystemErrorStage = scanStage === 'system_error';
  const prevStaffModalOpenRef = useRef(staffModalOpen);

  const onReturnToStandbyRef = useRef(onReturnToStandby);
  onReturnToStandbyRef.current = onReturnToStandby;
  const lastStandbyActivityAtRef = useRef<number>(Date.now());
  const idleStandbyStateRef = useRef({
    hasCallback: Boolean(onReturnToStandby),
    staffModalOpen,
    hasVerifiedModal: Boolean(verifiedModalPayload),
    isFaceDetected: Boolean(hudBox),
    scanStage,
  });
  idleStandbyStateRef.current = {
    hasCallback: Boolean(onReturnToStandby),
    staffModalOpen,
    hasVerifiedModal: Boolean(verifiedModalPayload),
    isFaceDetected: Boolean(hudBox),
    scanStage,
  };
  if (hudBox || staffModalOpen || verifiedModalPayload) {
    lastStandbyActivityAtRef.current = Date.now();
  }

  useEffect(() => {
    if (!onReturnToStandby || typeof window === 'undefined') return;
    lastStandbyActivityAtRef.current = Date.now();
    const touchActivity = () => {
      lastStandbyActivityAtRef.current = Date.now();
    };
    window.addEventListener('pointerdown', touchActivity, { passive: true });
    window.addEventListener('touchstart', touchActivity, { passive: true });
    window.addEventListener('keydown', touchActivity);

    const intervalId = window.setInterval(() => {
      const state = idleStandbyStateRef.current;
      const idleElapsedMs = Date.now() - lastStandbyActivityAtRef.current;
      if (
        shouldAutoReturnToStandby({
          ...state,
          idleElapsedMs,
        })
      ) {
        cancelAllKioskVoiceSpeech(modalAudioRef.current);
        onReturnToStandbyRef.current?.();
      }
    }, 1000);

    return () => {
      window.removeEventListener('pointerdown', touchActivity);
      window.removeEventListener('touchstart', touchActivity);
      window.removeEventListener('keydown', touchActivity);
      window.clearInterval(intervalId);
    };
  }, [Boolean(onReturnToStandby)]);

  useEffect(() => {
    if (!isNotFoundStage || staffModalOpen || voiceMuted || typeof window === 'undefined') {
      setIsNotFoundVoiceSpeaking(false);
      return;
    }

    let cancelled = false;
    const speakText = sanitizeSpeechText(KIOSK_NOT_FOUND_VOICE_PROMPT_TH);
    if (!speakText) return;

    const finishSpeaking = () => {
      if (!cancelled) setIsNotFoundVoiceSpeaking(false);
    };

    const runWebFallback = () => {
      if (cancelled || !('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
        finishSpeaking();
        return;
      }
      try {
        const synth = window.speechSynthesis;
        synth.cancel();
        const voices = synth.getVoices();
        const voice = pickSpeechVoice(voices, 'th-TH');
        const utt = new SpeechSynthesisUtterance(speakText);
        utt.lang = voice?.lang || 'th-TH';
        if (voice) utt.voice = voice;
        utt.rate = VERIFIED_MODAL_SPEECH_RATE;
        utt.onstart = () => {
          if (!cancelled) setIsNotFoundVoiceSpeaking(true);
        };
        utt.onend = finishSpeaking;
        utt.onerror = finishSpeaking;
        activeUtteranceRef.current = utt;
        setIsNotFoundVoiceSpeaking(true);
        synth.speak(utt);
      } catch {
        finishSpeaking();
      }
    };

    if (typeof Audio !== 'undefined') {
      try {
        let audio = modalAudioRef.current;
        if (!audio) {
          audio = new Audio();
          audio.preload = 'auto';
          modalAudioRef.current = audio;
        }
        audio.onplaying = () => {
          if (!cancelled) setIsNotFoundVoiceSpeaking(true);
        };
        audio.onended = finishSpeaking;
        audio.onerror = runWebFallback;
        audio.defaultPlaybackRate = VERIFIED_MODAL_SPEECH_RATE;
        audio.src = buildTtsProxyUrl(speakText, 'th');
        audio.playbackRate = VERIFIED_MODAL_SPEECH_RATE;
        const p = audio.play();
        if (p && typeof p.catch === 'function') {
          p.catch(() => {
            if (!cancelled) runWebFallback();
          });
        }
      } catch {
        runWebFallback();
      }
    } else {
      runWebFallback();
    }

    return () => {
      cancelled = true;
      setIsNotFoundVoiceSpeaking(false);
      cancelAllKioskVoiceSpeech(modalAudioRef.current);
    };
  }, [isNotFoundStage, staffModalOpen, voiceMuted]);

  useEffect(() => {
    const wasOpen = prevStaffModalOpenRef.current;
    prevStaffModalOpenRef.current = staffModalOpen;
    if (staffModalOpen && !wasOpen) {
      verifyingLockRef.current = false;
      serverStreakRef.current = { patientId: null, scores: [] };
      qualityPassedFramesRef.current = 0;
      profilerRef.current.resetFaceAttempt();
      presenceRef.current.reset();
      bioLivenessRef.current.reset();
      probeWindowRef.current = [];
      unmatchedClearFramesRef.current = 0;
      scanDecisionStartAtRef.current = 0;
      totalEvaluatedFramesRef.current = 0;
      serverRejectCountRef.current = 0;
      setSystemErrorReason(null);
      setScanStage('scanning');
      setHudBox(null);
      updateReadinessHint(null);
      clearFaceMeshCanvas();
      setLiveMatchHud(null);
      liveOverlayRef.current = null;
      setLiveOverlay(null);
      setLiveDebugHud((prev) =>
        prev
          ? {
              ...prev,
              hasEvaluatedMatch: false,
              gatePassed: false,
              topName: null,
              topPct: 0,
              streak: 0,
            }
          : null,
      );
      setTurningHintPct(null);
      setScanMatchCount(0);
      passiveLivenessVerifiedRef.current = false;
      setPassiveLivenessVerified(false);
      prevLivenessAnchorsRef.current = null;
    } else if (!staffModalOpen && wasOpen) {
      excludedPatientIdsRef.current = [];
      handleRestartScan();
    }
  }, [staffModalOpen, handleRestartScan]);

  // Immediate in-memory injection & Supabase sync right after a new patient finishes registration
  const onRecentlyEnrolledConsumedRef = useRef(onRecentlyEnrolledConsumed);
  onRecentlyEnrolledConsumedRef.current = onRecentlyEnrolledConsumed;
  useEffect(() => {
    if (!recentlyEnrolledPatient) return;
    const nextList = mergeEnrolledPatientIntoKioskList(
      enrolledPatientsRef.current,
      recentlyEnrolledPatient,
    );
    enrolledPatientsRef.current = nextList;
    setEnrolledPatients(nextList);

    const localVerifiedCount = nextList.filter((p) => p.faceBiometricStatus === 'VERIFIED').length;
    const prevValid = accountCountsRef.current.valid;
    const nextValid = Math.max(prevValid + 1, localVerifiedCount);
    const nextTotal = Math.max(accountCountsRef.current.total + 1, nextList.length, nextValid);
    accountCountsRef.current = {
      ...accountCountsRef.current,
      valid: nextValid,
      total: nextTotal,
    };
    setDbAccountCount(nextValid);
    setTotalAccountCount(nextTotal);
    setLiveDebugHud((prev) => ({
      validAccounts: nextValid,
      totalAccounts: nextTotal,
      legacyAccounts: prev?.legacyAccounts ?? accountCountsRef.current.legacy,
      syncedFromSupabase: true,
      hasEvaluatedMatch: false,
      gatePassed: false,
      topName: null,
      topPct: 0,
      streak: 0,
      requiredStreak: KIOSK_FAST_MATCH_STREAK,
      reason: 'READY',
    }));

    // Reset stale not_found popup, cooldown, and exclusions so the newly registered user can scan immediately
    excludedPatientIdsRef.current = [];
    rescanCooldownUntilRef.current = 0;
    unmatchedClearFramesRef.current = 0;
    scanDecisionStartAtRef.current = 0;
    totalEvaluatedFramesRef.current = 0;
    serverRejectCountRef.current = 0;
    streakGraceRef.current = createInitialFastScanStreakState();
    serverStreakRef.current = { patientId: null, scores: [] };
    probeWindowRef.current = [];
    passiveLivenessVerifiedRef.current = false;
    setPassiveLivenessVerified(false);
    prevLivenessAnchorsRef.current = null;
    setScanMatchCount(0);
    setScanStage('scanning');
    forceVerifyFreshDbRef.current = true;
    void upsertPatientStaffUserInSupabase(
      apiClient?.getSupabaseClient?.(),
      recentlyEnrolledPatient,
    );
    void refreshBiometricLibraryStats(true, true);
    onRecentlyEnrolledConsumedRef.current?.();
  }, [recentlyEnrolledPatient, refreshBiometricLibraryStats]);

  useEffect(() => {
    if (cameraPaused || staffModalOpen || isNotFoundStage || isSystemErrorStage || showPinModal) {
      setTwoHandProgress(0);
      setTwoHandDetected(false);
      setTwoHandCameraReady(false);
      return;
    }

    let active = true;
    let stream: MediaStream | null = null;
    let rafId = 0;
    let landmarker: FaceLandmarker | null = null;
    let roiLandmarker: FaceLandmarker | null = null;
    let handLandmarker: HandLandmarker | null = null;
    let poseLandmarker: PoseLandmarker | null = null;
    let gestureOffscreenCanvas: HTMLCanvasElement | null = null;
    let prevLandmarks: { x: number; y: number; z?: number }[] | null = null;
    const rustParallaxTracker = new RustParallax3DTracker(32);
    const rustRppgMonitor = new RustRppgHeartbeatMonitor();
    let lastRustRgbaAt = 0;
    let lastRustScreenSpoof = false;
    let consecutiveRustScreenSpoof = 0;
    void initRustBiometricsWasm();
    let wasEyeClosed = false;
    let lastDetectTs = 0;
    let lastPoseDetectTs = 0;
    let lastProcessedVideoTime = -1;
    let lastProcessedWallMs = 0;
    let lastTelemetryUiSyncAt = 0;
    let lastBioVerifiedUi = false;
    let lastSpoofUi = false;
    let lastBioModeUi = '';
    let hudBoxMounted = false;
    let asyncMatchInFlight = false;
    let lastKnownRoiBox: { x: number; y: number; width: number; height: number } | null = null;
    let roiSweepIdx = 0;
    let unreadyFrameStreak = 0;
    let blurryFrameStreak = 0;
    let bioVerifiedUnmatchedStartAt = 0;
    let isLastVerifyAmbiguous = false;
    let mirrorProbedForCurrentFace = false;
    let wideCropProbedForCurrentFace = false;
    let crossDistanceProbedForCurrentFace = false;
    let lastAlignSampleAt = 0;
    let cachedAlignCrop: ImageData | null = null;
    let cachedContextFrame: ImageData | null = null;
    let cachedAlignContrastSharpness: number | undefined = undefined;
    let smoothedYawDeg = 0;
    let smoothedPitchDeg = 0;
    let hasSmoothedPose = false;
    let lastVisualRafAt = 0;
    let smoothedVisualBox: SmoothedBoxState | null = null;
    let targetVisualBox: SmoothedBoxState | null = null;
    let smoothedVisualLandmarks: { x: number; y: number; z?: number }[] | null = null;
    let targetVisualLandmarks: { x: number; y: number; z?: number }[] | null = null;
    let lastVisualOverlayColor: 'rose' | 'amber' | 'blue' | 'emerald' = 'blue';
    let lastVisualRenderedW = 0;
    let lastVisualRenderedH = 0;
    let lastVisualOffsetX = 0;
    let lastVisualOffsetY = 0;
    let lastVisualCw = 0;
    let lastVisualCh = 0;
    let lastGestureVideoTime = -1;
    let lastGestureInferenceAt = 0;
    let lastPoseFallbackAt = 0;
    let cachedConfirmPose: NormalizedLandmark[] | null = null;
    let cachedConfirmPoseCount = 0;
    let cachedConfirmPoseAt = 0;
    let confirmFullPoseCanvas: HTMLCanvasElement | null = null;
    let lastGestureFrameAt = 0;
    let gestureHoldMs = 0;
    let backGestureHoldMs = 0;
    let lastAnyHandRaisedAt = -Infinity;
    let latestAnyHandUp = false;
    let persistedBackLeftUp = false;
    let persistedBackRightUp = false;
    let lastReportedHolding = false;
    let lastReportedDetected = false;
    let twoHandCameraReadySent = false;
    let gestureTriggered = false;
    let confirmFaceCycle = 0;
    let lastConfirmedPatientId: string | null = null;
    let cachedConfirmOwnerVerified = true;
    let cachedConfirmFaceCount = 0;
    let cachedConfirmFaceBox: OwnerFaceBoxMetrics | null = null;
    let smoothedConfirmFaceBox: OwnerFaceBoxMetrics | null = null;
    let cachedConfirmExtraFaceBoxes: OwnerFaceBoxMetrics[] = [];
    let cachedConfirmHandEval: OwnerBoundHandEvaluation | null = null;
    let lastConfirmFaceDetectAt = 0;
    let lastConfirmFaceVideoTime = -1;
    let confirmSnapCanvas: HTMLCanvasElement | null = null;
    let confirmEmbedInFlight = false;
    let lastOwnerGuardKey = '';
    let gestureWarmupTimerId: number | null = null;
    let gestureWarmupStarted = false;
    let videoFrameCallbackId: number | null = null;
    let hasVideoFrameCallbackApi = false;
    let hasFreshVideoFrame = false;
    let lastOverlayDrawAt = 0;
    let lastPerfHudSyncAt = 0;
    let firstFrameWallMs = 0;
    let exposureSettled = false;
    const rustAutoZoom = new RustFaceAutoZoomController();
    const confirmAutoZoom = new RustFaceAutoZoomController();
    const farPyramidScanner = new KioskFarRangePyramidScanner();
    const confirmFarPyramidScanner = new KioskFarRangePyramidScanner();
    const autoFocusController = new KioskCameraAutoFocusController();
    let lastFarSearchHudFlag = false;
    let lastConfirmFarSearchHud = false;
    let confirmOwnerLastSeenAt = 0;
    let lastAutoZoomState: RustFaceAutoZoomState = {
      zoom: 1,
      panCx: 0.5,
      panCy: 0.5,
      roiX: 0,
      roiY: 0,
      roiW: 1,
      roiH: 1,
      isZoomActive: false,
      farDistanceMode: false,
      acceleratedByRustWasm: false,
    };
    let confirmAutoZoomState: RustFaceAutoZoomState = {
      zoom: 1,
      panCx: 0.5,
      panCy: 0.5,
      roiX: 0,
      roiY: 0,
      roiW: 1,
      roiH: 1,
      isZoomActive: false,
      farDistanceMode: false,
      acceleratedByRustWasm: false,
    };
    let confirmOwnerRawFaceBox: { x: number; y: number; width: number; height: number } | null = null;
    let confirmFaceDetectCanvas: HTMLCanvasElement | null = null;
    let lastConfirmZoomHudDisplay = 1;
    let lastRawFaceBoxForZoom: { x: number; y: number; width: number; height: number } | null = null;
    let currentZoomTx = 0;
    let currentZoomTy = 0;
    let currentZoomScale = 1;
    let lastZoomHudDisplay = 1;
    const videoEl = videoRef.current;

    const stopMediaAndDetectors = () => {
      cancelAnimationFrame(rafId);
      rustAutoZoom.dispose();
      confirmAutoZoom.dispose();
      farPyramidScanner.reset();
      confirmFarPyramidScanner.reset();
      autoFocusController.reset();
      if (autoZoomStageRef.current) {
        autoZoomStageRef.current.style.transform = 'translate3d(0px, 0px, 0) scale(1)';
      }
      if (confirmAutoZoomStageRef.current) {
        confirmAutoZoomStageRef.current.style.transform = 'translate3d(0px, 0px, 0) scale(1)';
      }
      setAutoZoomHudFactor(1);
      setConfirmAutoZoomHudFactor(1);
      setConfirmFarSearchHud(false);
      setAutoFocusHud({ mode: 'software', farSearch: false, opticalZoom: 1 });
      if (videoFrameCallbackId !== null && videoEl) {
        const vWithCancel = videoEl as HTMLVideoElement & {
          cancelVideoFrameCallback?: (id: number) => void;
        };
        if (typeof vWithCancel.cancelVideoFrameCallback === 'function') {
          try {
            vWithCancel.cancelVideoFrameCallback(videoFrameCallbackId);
          } catch {
            // Ignore cancelVideoFrameCallback cleanup errors
          }
        }
        videoFrameCallbackId = null;
      }
      if (gestureWarmupTimerId !== null) {
        window.clearTimeout(gestureWarmupTimerId);
        gestureWarmupTimerId = null;
      }
      // Shared cached Face/ROI/Hand/Pose landmarkers stay alive in RAM for 0ms next-scan resume
      landmarker = null;
      roiLandmarker = null;
      handLandmarker = null;
      poseLandmarker = null;
      stream?.getTracks().forEach((track) => track.stop());
      stream = null;
      activeStreamRef.current = null;
      if (videoEl) {
        videoEl.srcObject = null;
      }
      if (confirmVideoRef.current) {
        confirmVideoRef.current.srcObject = null;
      }
    };

    async function warmupGestureDetectors() {
      setTwoHandDetectorReady(false);
      const [handResult, poseResult] = await Promise.allSettled([
        getCachedHandLandmarker({ numHands: 4, minConfidence: 0.45 }),
        getCachedPoseLandmarker({ numPoses: 3 }),
      ]);
      if (!active) return;
      let anyReady = false;
      if (handResult.status === 'fulfilled') {
        handLandmarker = handResult.value.instance;
        anyReady = true;
      }
      if (poseResult.status === 'fulfilled') {
        poseLandmarker = poseResult.value.instance;
        anyReady = true;
      }
      if (anyReady) {
        setTwoHandDetectorReady(true);
      } else {
        gestureWarmupStarted = false;
      }
    }

    async function startFacePipeline() {
      try {
        const sessionStartMs = performance.now();
        profilerRef.current.startSession(sessionStartMs);
        const wasPrewarmed =
          getVisionWarmupTelemetry().prewarmCompleted && getHumanEngineTelemetry().ready;

        setTwoHandProgress(0);
        setTwoHandDetected(false);
        setTwoHandCameraReady(false);
        // Eagerly warm up shared @vladmandic/human faceres (1024-D) engine & refresh count-only library stats
        void warmupBiometricEngine().then((ready) => {
          humanWarmupReadyRef.current = Boolean(ready);
          const vTel = getVisionWarmupTelemetry();
          const hTel = getHumanEngineTelemetry();
          profilerRef.current.recordModelsReady({
            modelWarmupMs: wasPrewarmed
              ? 0
              : Math.max(vTel.primaryFaceWarmupMs, hTel.warmupMs),
            wasPrewarmed,
            faceDelegate: vTel.primaryFaceDelegate,
            humanBackend: hTel.backend,
          });
        });
        void refreshBiometricLibraryStats(false, true);
        if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
          setCameraError('Browser does not support camera access');
          setCameraPaused(true);
          return;
        }
        // Open remembered camera directly (skipPostEnumerate avoids blocking on 5-camera enumeration)
        // in parallel with shared pre-warmed 478-pt FaceLandmarker for fastest Frame-0 start
        const modelAcquireStartMs = performance.now();
        const [opened, primaryResult] = await Promise.all([
          openBestAvailableCameraStream(selectedCameraId, { skipPostEnumerate: true }),
          getCachedPrimaryFaceLandmarker().catch(() => null),
        ]);
        const primaryAcquireMs = performance.now() - modelAcquireStartMs;
        if (!active) {
          opened.stream.getTracks().forEach((track) => track.stop());
          return;
        }
        profilerRef.current.recordCameraOpen({
          openDurationMs: opened.openDurationMs,
          probeCount: opened.probeCount,
          usedRememberedDevice: opened.usedRememberedDevice,
        });
        const visionTel = getVisionWarmupTelemetry();
        const humanTel = getHumanEngineTelemetry();
        profilerRef.current.recordModelsReady({
          modelWarmupMs: wasPrewarmed
            ? 0
            : Math.max(visionTel.primaryFaceWarmupMs, humanTel.warmupMs, primaryAcquireMs),
          wasPrewarmed,
          faceDelegate: visionTel.primaryFaceDelegate,
          humanBackend: humanTel.backend,
        });
        stream = opened.stream;
        activeStreamRef.current = stream;
        const afInitTel = autoFocusController.configureForStream(stream, performance.now());
        setAutoFocusHud({
          mode: afInitTel.focusModeApplied,
          farSearch: false,
          opticalZoom: afInitTel.opticalZoomApplied,
        });
        if (opened.devices.length > 0) {
          setAvailableCameras(opened.devices);
        }
        if (opened.activeDeviceId) {
          setActiveCameraId(opened.activeDeviceId);
          // Persist the working camera ID whenever none was saved OR previous saved camera was missing/unplugged
          if ((!selectedCameraId || !opened.usedRememberedDevice) && typeof window !== 'undefined') {
            try {
              window.localStorage.setItem('drtech_preferred_camera_id', opened.activeDeviceId);
            } catch {
              // Ignore storage quota/privacy errors
            }
          }
        }
        if (!active || !videoRef.current) {
          stream.getTracks().forEach((track) => track.stop());
          stream = null;
          return;
        }
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        if (!active) return;
        setCameraError(null);

        // Refresh camera list asynchronously AFTER video starts playing so device labels update
        // without adding any startup latency to Frame 1
        void listClinicalCameraDevices().then((list) => {
          if (active && list.length > 0) {
            setAvailableCameras(list);
          }
        });

        // Subscribe to decoded video frames when requestVideoFrameCallback is available
        // so FaceLandmarker processes each real camera frame exactly once without duplicate inference
        const vWithRvfc = videoRef.current as HTMLVideoElement & {
          requestVideoFrameCallback?: (cb: () => void) => number;
        };
        if (typeof vWithRvfc.requestVideoFrameCallback === 'function') {
          hasVideoFrameCallbackApi = true;
          const onVideoFrame = () => {
            if (!active) return;
            if (hasFreshVideoFrame) {
              profilerRef.current.recordSkippedStaleFrame();
            }
            hasFreshVideoFrame = true;
            videoFrameCallbackId = vWithRvfc.requestVideoFrameCallback!(onVideoFrame);
          };
          videoFrameCallbackId = vWithRvfc.requestVideoFrameCallback(onVideoFrame);
        }

        if (!primaryResult) {
          setCameraError('ไม่สามารถเริ่มตัวตรวจจับใบหน้า (FaceLandmarker) ได้');
          stopMediaAndDetectors();
          return;
        }
        landmarker = primaryResult;
        isInferringRef.current = false;
        // Disable unused sub-models during 'scanning' mode (no ROI sweep, hand, or pose models loaded
        // until after face match succeeds) so active face detection + 1024D embedding runs at < 60ms.

        let lastEmbedCheckAt = 0;
        let lastEmbeddedVideoTime = -1;
        let lastInferenceDispatchAt = -Infinity;
        let lastFaceSeenAt = 0;
        let shouldContinueLoop = true;

        const runAsyncBiometricMatchStep = async (params: {
          snapCanvas: HTMLCanvasElement;
          snapSharpness: number;
          snapPatch384: number[] | null;
          snapRawBox: { x: number; y: number; width: number; height: number } | null;
          snapLandmarks: { x: number; y: number; z?: number }[];
          snapOcularIris: OcularIrisCaptureResult | null;
          snapIrisMs?: number;
          snapVideoW: number;
          snapVideoH: number;
          snapYawDeg: number;
          snapPitchDeg: number;
          snapFaceHeightRatio: number;
          snapBioVerified: boolean;
          snapBioNonRigidScore: number;
          snapBioRppgScore: number;
          snapBioSpoofScore: number;
          snapBioBlinkCount: number;
          snapBioIrisLocked: boolean;
          snapIsSpoof: boolean;
          snapNow: number;
        }) => {
          if (!active || !shouldContinueLoop || verifiedModalPayloadRef.current || verifyingLockRef.current) {
            return;
          }
          asyncMatchInFlight = true;
          const stepStartMs = performance.now();
          try {
            const canonicalYawDeg = -params.snapYawDeg;
            // Full multi-angle Kiosk support (up to 38 deg yaw / 34 deg pitch) for low/high/side camera mounts
            // and natural turned postures since templates store 360-deg multi-angle centroids & exemplars.
            const maxScanYawDeg = Math.max(STRICT_LOGIN_MAX_YAW_DEG, 38);
            const maxScanPitchDeg = Math.max(STRICT_LOGIN_MAX_PITCH_DEG, 34);
            if (
              Math.abs(canonicalYawDeg) > maxScanYawDeg ||
              Math.abs(params.snapPitchDeg) > maxScanPitchDeg
            ) {
              updateReadinessHint(
                resolveKioskReadinessGuidance({
                  isSpoof: params.snapIsSpoof,
                  isBioVerified: params.snapBioVerified,
                  yawDeg: params.snapYawDeg,
                  pitchDeg: params.snapPitchDeg,
                  inspection: null,
                  blurryFrameStreak: 0,
                  lang: langRef.current,
                }),
              );
              probeWindowRef.current = [];
              serverStreakRef.current = { patientId: null, scores: [] };
              setScanMatchCount(0);
              setLiveMatchHud(null);
              return;
            }
            const frameSharpness = params.snapSharpness;
            if (frameSharpness < 1.4) {
              blurryFrameStreak += 1;
              if (blurryFrameStreak >= 2) {
                updateReadinessHint(
                  resolveKioskReadinessGuidance({
                    isSpoof: params.snapIsSpoof,
                    isBioVerified: params.snapBioVerified,
                    yawDeg: params.snapYawDeg,
                    pitchDeg: params.snapPitchDeg,
                    inspection: null,
                    blurryFrameStreak,
                    lang: langRef.current,
                  }),
                );
              }
              if (blurryFrameStreak >= 4) {
                serverStreakRef.current = { patientId: null, scores: [] };
                setScanMatchCount(0);
              }
              return;
            }
            blurryFrameStreak = 0;

            const useMirroredFirst = preferredMirrorModeRef.current === 'mirrored';
            const useWideCropLocked = preferredWideCropRef.current;
            let baseInputCanvas = params.snapCanvas;
            if (
              useWideCropLocked &&
              videoRef.current &&
              videoRef.current.readyState >= 2 &&
              videoRef.current.videoWidth > 0
            ) {
              if (!fallbackSnapCanvasRef.current) {
                fallbackSnapCanvasRef.current = document.createElement('canvas');
              }
              const wideSrc =
                rotationDegRef.current !== 0 && uprightVideoCanvasRef.current
                  ? uprightVideoCanvasRef.current
                  : videoRef.current;
              const lockedWide = captureWideCanonicalFaceFallback(
                wideSrc,
                params.snapRawBox,
                fallbackSnapCanvasRef.current,
                params.snapLandmarks,
              );
              if (lockedWide) {
                baseInputCanvas = lockedWide;
              }
            }
            const orientedInputCanvas = useMirroredFirst
              ? (createMirroredCanvasSnapshot(baseInputCanvas, mirrorSnapCanvasRef.current) ?? baseInputCanvas)
              : baseInputCanvas;
            if (useMirroredFirst && orientedInputCanvas !== baseInputCanvas) {
              mirrorSnapCanvasRef.current = orientedInputCanvas;
            }
            const lockedDistanceMode = preferredDistanceModeRef.current;
            const lockedDistanceVariant = lockedDistanceMode
              ? createCrossDistanceVariantCanvas(
                  orientedInputCanvas,
                  lockedDistanceMode,
                  crossDistanceSnapCanvasRef.current,
                )
              : null;
            if (lockedDistanceVariant) {
              crossDistanceSnapCanvasRef.current = lockedDistanceVariant.canvas;
            }
            const primaryInputCanvas = lockedDistanceVariant?.canvas ?? orientedInputCanvas;

            // Yield one macrotask so the browser paints the current tracking frame cleanly before TF.js WebGL runs
            await new Promise<void>((resolve) => {
              window.setTimeout(resolve, 0);
            });
            if (!active || !shouldContinueLoop || verifiedModalPayloadRef.current) {
              return;
            }

            // Single Shared Neural Extractor (@vladmandic/human faceres 1024-D) — ZERO fake geometric/pixel fallbacks
            const embedStartMs = performance.now();
            let extracted = await extractCanonicalFaceDescriptor(primaryInputCanvas);
            humanWarmupReadyRef.current = true;
            if (!active || !shouldContinueLoop || verifiedModalPayloadRef.current) {
              return;
            }
            if (!extracted.embedding && videoRef.current && videoRef.current.readyState >= 2 && videoRef.current.videoWidth > 0) {
              // Fast bounded 288x288 (1.72x padded, backlight-normalized) fallback instead of slow raw 1080p full-frame stall
              if (!fallbackSnapCanvasRef.current) {
                fallbackSnapCanvasRef.current = document.createElement('canvas');
              }
              const wideFallbackSrc =
                rotationDegRef.current !== 0 && uprightVideoCanvasRef.current
                  ? uprightVideoCanvasRef.current
                  : videoRef.current;
              const wideCrop = captureWideCanonicalFaceFallback(
                wideFallbackSrc,
                params.snapRawBox,
                fallbackSnapCanvasRef.current,
                params.snapLandmarks,
              );
              const fallbackInput =
                wideCrop && useMirroredFirst
                  ? (createMirroredCanvasSnapshot(wideCrop, mirrorSnapCanvasRef.current) ?? wideCrop)
                  : (wideCrop ?? videoRef.current);
              const fallbackExtracted = await extractCanonicalFaceDescriptor(fallbackInput);
              if (!active || !shouldContinueLoop || verifiedModalPayloadRef.current) {
                return;
              }
              if (fallbackExtracted.embedding) {
                extracted = fallbackExtracted;
              }
            }
            const humanEmbedMs = performance.now() - embedStartMs;
            if (!extracted.embedding) {
              profilerRef.current.recordEmbedStep({
                irisMs: params.snapIrisMs ?? 0,
                humanEmbedMs,
                localMatchMs: 0,
              });
              return;
            }
            qualityPassedFramesRef.current += 1;
            profilerRef.current.recordEmbedStep({
              irisMs: params.snapIrisMs ?? 0,
              humanEmbedMs,
              localMatchMs: 0,
            });

            const rollDeg = computeEyeRollAngleDeg(
              params.snapLandmarks,
              params.snapVideoW,
              params.snapVideoH,
            );
            const effectiveYawDeg = useMirroredFirst ? -canonicalYawDeg : canonicalYawDeg;

            const rawGeom = extractGeometricAnthropometricRatios(params.snapLandmarks);
            const rawPatch384 = lockedDistanceVariant?.patch384 ?? params.snapPatch384;
            const patch384 =
              lockedDistanceVariant?.patch384
                ? lockedDistanceVariant.patch384
                : useMirroredFirst && rawPatch384
                  ? flipPatch384Horizontally(rawPatch384)
                  : rawPatch384;
            const snapAspect = (params.snapVideoW || 1280) / (params.snapVideoH || 720);
            const ratios12 =
              computeDistanceInvariantCraniofacialRatios12(
                params.snapLandmarks,
                snapAspect,
                params.snapFaceHeightRatio || 0.25,
              ) ?? computeCraniofacialRatios12(params.snapLandmarks, snapAspect);
            const rawOcularPatch256 = params.snapOcularIris?.patch256 ?? null;
            const ocularPatch256 =
              useMirroredFirst && rawOcularPatch256
                ? flipOcularIrisPatch256Horizontally(rawOcularPatch256)
                : rawOcularPatch256;
            const rawIrisRatios8 = params.snapOcularIris?.ratios8 ?? null;
            const irisRatios8 =
              useMirroredFirst && rawIrisRatios8
                ? flipIrisOcularRatios8Horizontally(rawIrisRatios8)
                : rawIrisRatios8;
            const geometricRatios: GeometricAnthropometricRatios | undefined =
              rawGeom || patch384 || ratios12 || ocularPatch256 || irisRatios8
                ? {
                    eyeToNoseRatio: rawGeom?.eyeToNoseRatio ?? 1,
                    faceWidthToUpperHeight: rawGeom?.faceWidthToUpperHeight ?? 1,
                    mouthToEyeRatio: rawGeom?.mouthToEyeRatio ?? 1,
                    noseToChinRatio: rawGeom?.noseToChinRatio ?? 1,
                    ...(patch384 ? { appearancePatch384: patch384 } : {}),
                    ...(ratios12 ? { craniofacialRatios12: ratios12 } : {}),
                    ...(ocularPatch256 ? { ocularIrisPatch256: ocularPatch256 } : {}),
                    ...(irisRatios8 ? { irisOcularRatios8: irisRatios8 } : {}),
                  }
                : undefined;

            // Sharpness-weighted rolling 4-frame centroid across consecutive same-person frontal frames within 1.8s
            let activeEmbedding = extracted.embedding;
            let activeGeometricRatios = geometricRatios;
            if (params.snapIsSpoof) {
              probeWindowRef.current = [];
            } else {
              // Flush rolling buffer immediately if inter-frame embedding jumps (different person entered camera)
              const prevLatest = probeWindowRef.current[probeWindowRef.current.length - 1];
              const samePersonContinuity =
                !prevLatest ||
                prevLatest.embedding.length !== extracted.embedding.length ||
                cosineSimilarityNormalized(extracted.embedding, prevLatest.embedding) >= 0.86;
              if (!samePersonContinuity) {
                ambiguousSeenInAttemptRef.current = false;
              }
              const baseWindow = samePersonContinuity ? probeWindowRef.current : [];
              const validWindow = baseWindow.filter(
                (item) =>
                  params.snapNow - item.ts <= 3500 &&
                  item.embedding.length === extracted.embedding!.length &&
                  Math.abs(item.yawDeg - effectiveYawDeg) <= 18 &&
                  Math.abs(item.pitchDeg - params.snapPitchDeg) <= 16,
              );
              validWindow.push({
                ts: params.snapNow,
                embedding: extracted.embedding,
                sharpness: frameSharpness,
                appearancePatch384: patch384 ?? undefined,
                craniofacialRatios12: ratios12 ?? undefined,
                ocularIrisPatch256: ocularPatch256 ?? undefined,
                irisOcularRatios8: irisRatios8 ?? undefined,
                yawDeg: effectiveYawDeg,
                pitchDeg: params.snapPitchDeg,
              });
              const rolling = validWindow.slice(-4);
              probeWindowRef.current = rolling;

              if (rolling.length >= 2) {
                const dim = extracted.embedding.length;
                const embSum = new Array<number>(dim).fill(0);
                let totalWeight = 0;
                for (const item of rolling) {
                  const weight = 1 + Math.min(2, Math.max(0, item.sharpness) / 60);
                  totalWeight += weight;
                  for (let i = 0; i < dim; i += 1) {
                    embSum[i] += item.embedding[i] * weight;
                  }
                }
                activeEmbedding = l2Normalize(embSum);

                const p384Len = patch384?.length ?? 0;
                const averagedPatch =
                  p384Len === 384 &&
                  totalWeight > 0 &&
                  rolling.every((item) => item.appearancePatch384?.length === 384)
                    ? rolling[0].appearancePatch384!.map(
                        (_, idx) =>
                          rolling.reduce(
                            (acc, item) =>
                              acc +
                              item.appearancePatch384![idx] *
                                (1 + Math.min(2, Math.max(0, item.sharpness) / 60)),
                            0,
                          ) / totalWeight,
                      )
                    : geometricRatios?.appearancePatch384;
                const r12Len = ratios12?.length ?? 0;
                const averagedRatios12 =
                  r12Len === 12 &&
                  totalWeight > 0 &&
                  rolling.every((item) => item.craniofacialRatios12?.length === 12)
                    ? rolling[0].craniofacialRatios12!.map(
                        (_, idx) =>
                          rolling.reduce(
                            (acc, item) =>
                              acc +
                              item.craniofacialRatios12![idx] *
                                (1 + Math.min(2, Math.max(0, item.sharpness) / 60)),
                            0,
                          ) / totalWeight,
                      )
                    : geometricRatios?.craniofacialRatios12;
                const averagedOcularPatch =
                  ocularPatch256?.length === 256 &&
                  totalWeight > 0 &&
                  rolling.every((item) => item.ocularIrisPatch256?.length === 256)
                    ? (normalizeOcularIrisPatch256(
                        rolling[0].ocularIrisPatch256!.map(
                          (_, idx) =>
                            rolling.reduce(
                              (acc, item) =>
                                acc +
                                item.ocularIrisPatch256![idx] *
                                  (1 + Math.min(2, Math.max(0, item.sharpness) / 60)),
                              0,
                            ) / totalWeight,
                        ),
                      ) ?? geometricRatios?.ocularIrisPatch256)
                    : geometricRatios?.ocularIrisPatch256;
                const averagedIrisRatios8 =
                  irisRatios8?.length === 8 &&
                  totalWeight > 0 &&
                  rolling.every((item) => item.irisOcularRatios8?.length === 8)
                    ? rolling[0].irisOcularRatios8!.map(
                        (_, idx) =>
                          Number(
                            (
                              rolling.reduce(
                                (acc, item) =>
                                  acc +
                                  item.irisOcularRatios8![idx] *
                                    (1 + Math.min(2, Math.max(0, item.sharpness) / 60)),
                                0,
                              ) / totalWeight
                            ).toFixed(4),
                          ),
                      )
                    : geometricRatios?.irisOcularRatios8;
                if (geometricRatios) {
                  activeGeometricRatios = {
                    ...geometricRatios,
                    ...(averagedPatch ? { appearancePatch384: averagedPatch } : {}),
                    ...(averagedRatios12 ? { craniofacialRatios12: averagedRatios12 } : {}),
                    ...(averagedOcularPatch ? { ocularIrisPatch256: averagedOcularPatch } : {}),
                    ...(averagedIrisRatios8 ? { irisOcularRatios8: averagedIrisRatios8 } : {}),
                  };
                }
              }
            }

            setIrisHudState({
              irisLocked: Boolean(params.snapBioIrisLocked || params.snapOcularIris?.patch256),
              ocularMatchPct: null,
              ipdPx: params.snapOcularIris?.ipdPx ?? null,
              latencyMs: Math.max(1, Math.round(performance.now() - stepStartMs)),
            });

            if (params.snapIsSpoof) {
              streakGraceRef.current = createInitialFastScanStreakState();
              serverStreakRef.current = { patientId: null, scores: [] };
              bioVerifiedUnmatchedStartAt = 0;
              unmatchedClearFramesRef.current = 0;
              scanDecisionStartAtRef.current = 0;
              totalEvaluatedFramesRef.current = 0;
              setScanMatchCount(0);
              setLiveMatchHud(null);
              setTurningHintPct(null);
              setScanStage('scanning');
              return;
            }

            // Passive live-webcam liveness (no forced exaggerated blink blocking):
            // any clear, non-spoof 3D face proceeds immediately to strict server cosine verification.
            const effectiveBioVerified =
              !params.snapIsSpoof &&
              (params.snapBioVerified || passiveLivenessVerifiedRef.current || params.snapFaceHeightRatio >= 0.08);
            if (!effectiveBioVerified) {
              return;
            }

            const consensusWindow = probeWindowRef.current.slice(-KIOSK_FAST_MATCH_STREAK);
            if (consensusWindow.length < KIOSK_FAST_MATCH_STREAK) {
              // Keep scanMatchCount synchronized cleanly (0 until verified match, or 1 if already matched frame 1)
              setScanStage('burst');
              return;
            }

            const frameVectors = consensusWindow.map((item) => item.embedding);
            const frameTimestamps = consensusWindow.map((item) => Math.round(item.ts));
            const shouldForceFreshDb = forceVerifyFreshDbRef.current;

            const livenessEvidence = {
              biologicalVerified: effectiveBioVerified,
              blinkCount: params.snapBioBlinkCount,
              spoofRisk: params.snapIsSpoof ? Math.max(0.75, params.snapBioSpoofScore) : Math.min(0.45, params.snapBioSpoofScore),
              nonRigidScore: params.snapBioNonRigidScore,
              rppgScore: params.snapBioRppgScore,
              faceHeightRatio: params.snapFaceHeightRatio,
              yawDeg: effectiveYawDeg,
              pitchDeg: params.snapPitchDeg,
              rollDeg,
              engine: BIOMETRIC_ENGINE_ID,
              frameVectors,
              frameTimestamps,
              forceRefresh: shouldForceFreshDb,
              ...(lockedDistanceMode ? { crossDistanceProbe: true } : {}),
              ...(activeGeometricRatios ? { geometricRatios: activeGeometricRatios } : {}),
              ...(excludedPatientIdsRef.current.length > 0
                ? { excludedPatientIds: excludedPatientIdsRef.current }
                : {}),
            };

            // Live Server-Side Verification (NEVER set scanMatchCount=2 prematurely before a match succeeds!)
            if (!verifyingLockRef.current) {
              updateReadinessHint(null);
              let verifyRes: KioskFaceVerifyResponse;
              let usedEmbedding = activeEmbedding;
              let usedGeometricRatios = activeGeometricRatios;
              try {
                const verifyStartMs = performance.now();
                const MAX_TRANSIENT_VERIFY_RETRIES = 2;
                let attempt = 0;
                while (true) {
                  try {
                    const attemptEvidence =
                      attempt > 0
                        ? { ...livenessEvidence, forceRefresh: true }
                        : livenessEvidence;
                    const candidateRes = await apiClient.verifyFaceLogin(activeEmbedding, attemptEvidence);
                    const isTransientBodyError =
                      !candidateRes.matched &&
                      candidateRes.error !== 'FACE_SCAN_DISABLED' &&
                      (candidateRes.reasonCode === 'SERVER_ERROR' || candidateRes.reasonCode === 'TIMEOUT');
                    if (isTransientBodyError && attempt < MAX_TRANSIENT_VERIFY_RETRIES) {
                      attempt += 1;
                      await new Promise((resolve) => setTimeout(resolve, 450 * attempt));
                      if (!active || !shouldContinueLoop || verifiedModalPayloadRef.current) {
                        return;
                      }
                      continue;
                    }
                    verifyRes = candidateRes;
                    break;
                  } catch (attemptErr) {
                    const isNonRetryableApiErr =
                      attemptErr instanceof ApiError &&
                      (attemptErr.status === 403 ||
                        attemptErr.status === 429 ||
                        attemptErr.code === 'PERMISSION_DENIED' ||
                        attemptErr.code === 'RATE_LIMITED' ||
                        attemptErr.code === 'FACE_SCAN_DISABLED');
                    if (!isNonRetryableApiErr && attempt < MAX_TRANSIENT_VERIFY_RETRIES) {
                      attempt += 1;
                      await new Promise((resolve) => setTimeout(resolve, 450 * attempt));
                      if (!active || !shouldContinueLoop || verifiedModalPayloadRef.current) {
                        return;
                      }
                      continue;
                    }
                    throw attemptErr;
                  }
                }
                if (shouldForceFreshDb) {
                  forceVerifyFreshDbRef.current = false;
                }
                profilerRef.current.recordServerVerify(performance.now() - verifyStartMs, 0);

                if (!active || !shouldContinueLoop || verifiedModalPayloadRef.current) {
                  return;
                }

                const pendingOutboxKeys = getPendingOutboxPatientKeys();
                const serverIsOfflineOrStale =
                  verifyRes.reasonCode === 'SERVER_ERROR' ||
                  verifyRes.reasonCode === 'TIMEOUT' ||
                  verifyRes.diagnostics?.dbFresh === false;

                // If live authoritative Supabase confirms ZERO templates in library and there are NO
                // pending offline outbox uploads, immediately purge stale ghost accounts from local
                // IndexedDB/localStorage so deleted accounts never resurrect on Face Scan Login.
                if (
                  !verifyRes.matched &&
                  !serverIsOfflineOrStale &&
                  verifyRes.reasonCode === 'NO_TEMPLATES_IN_LIBRARY' &&
                  pendingOutboxKeys.size === 0
                ) {
                  if (enrolledPatientsRef.current.length > 0) {
                    enrolledPatientsRef.current = [];
                    setEnrolledPatients([]);
                    accountCountsRef.current = { valid: 0, total: 0, legacy: 0, filtered: 0 };
                    setDbAccountCount(0);
                    setTotalAccountCount(0);
                  }
                  void reconcileLocalBiometricCachesWithCloud(new Set());
                }

                const tryPermanentLocalVaultMatch = (
                  probeVec: readonly number[],
                  baseRes?: KioskFaceVerifyResponse,
                  allowOfflineAll = false,
                ): KioskFaceVerifyResponse | null => {
                  if (!params.snapBioVerified || enrolledPatientsRef.current.length === 0) {
                    return null;
                  }
                  const candidatePool = allowOfflineAll
                    ? enrolledPatientsRef.current
                    : enrolledPatientsRef.current.filter((p) => {
                        const pid = (p.id ?? '').trim().toLowerCase();
                        const hn = (p.hn ?? '').trim().toLowerCase();
                        return (pid && pendingOutboxKeys.has(pid)) || (hn && pendingOutboxKeys.has(hn));
                      });
                  if (candidatePool.length === 0) {
                    return null;
                  }
                  const localNewMatch = matchLocalEnrolledPatientsStrict(
                    probeVec,
                    candidatePool,
                    excludedPatientIdsRef.current,
                  );
                  if (!localNewMatch) return null;
                  return {
                    rawMargin: 1,
                    whitenedMargin: 1,
                    topCandidate: null,
                    runnerUp: null,
                    failureReasons: [],
                    ...(baseRes ?? {}),
                    matched: true,
                    patientId: localNewMatch.patient.id,
                    patientName: localNewMatch.patient.fullName,
                    confidencePercent: localNewMatch.confidencePercent,
                    consensusFramesVerified: KIOSK_FAST_MATCH_STREAK,
                    reasonCode: 'MATCHED',
                    patient: {
                      id: localNewMatch.patient.id,
                      hn: localNewMatch.patient.hn,
                      fullName: localNewMatch.patient.fullName,
                      nextAppointmentDate: localNewMatch.patient.nextAppointmentDate,
                      careGroup: localNewMatch.patient.careGroup,
                      affectedSide: localNewMatch.patient.affectedSide,
                      motorAssessmentScore: localNewMatch.patient.motorAssessmentScore,
                      adlDressingScore: localNewMatch.patient.adlDressingScore,
                      maxSafeRomDeg: localNewMatch.patient.maxSafeRomDeg,
                      universalHealthLinkCode: localNewMatch.patient.universalHealthLinkCode,
                    },
                    rehabSchedules: localNewMatch.patient.rehabSchedules,
                    biometricTemplate:
                      Array.isArray(localNewMatch.patient.masterEmbedding) &&
                      localNewMatch.patient.masterEmbedding.length >= 128
                        ? {
                            patientId: localNewMatch.patient.id,
                            hn: localNewMatch.patient.hn,
                            fullName: localNewMatch.patient.fullName,
                            masterEmbedding: localNewMatch.patient.masterEmbedding,
                            angleEmbeddings: localNewMatch.patient.angleEmbeddings,
                            exemplarEmbeddings: localNewMatch.patient.exemplarEmbeddings,
                            biometricEngine: localNewMatch.patient.biometricEngine,
                            geometricRatios: localNewMatch.patient.geometricRatios,
                          }
                        : null,
                  };
                };

                // Fallback against Permanent IndexedDB + Rust AEAD Vault ONLY when:
                // 1) Cloud / Supabase is offline, errored, timed out, or not fresh (`serverIsOfflineOrStale`), OR
                // 2) That patient is genuinely queued in Durable Outbox waiting for cloud sync (`pendingOutboxKeys`).
                if (
                  !verifyRes.matched &&
                  enrolledPatientsRef.current.length > 0 &&
                  (serverIsOfflineOrStale || pendingOutboxKeys.size > 0)
                ) {
                  const localMatchRes = tryPermanentLocalVaultMatch(
                    activeEmbedding,
                    verifyRes,
                    serverIsOfflineOrStale,
                  );
                  if (localMatchRes) {
                    verifyRes = localMatchRes;
                  }
                }

                // One-time alternate horizontal orientation probe per face session if near threshold
                // OR when offline/pending local vault has accounts awaiting cloud propagation
                const diagTop1 = verifyRes.diagnostics?.top1ScorePercent ?? 0;
                const shouldTryMirrorLocal =
                  enrolledPatientsRef.current.length > 0 &&
                  (serverIsOfflineOrStale || pendingOutboxKeys.size > 0);
                // After switching cameras (`!preferredMirrorModeRef.current`), allow mirror retry down to 52%
                // so horizontally inverted external USB webcams auto-lock orientation on the very first pass.
                const mirrorRetryFloorPct = preferredMirrorModeRef.current ? 65 : 52;
                if (
                  !verifyRes.matched &&
                  !mirrorProbedForCurrentFace &&
                  ((verifyRes.reasonCode === 'BELOW_THRESHOLD' && diagTop1 >= mirrorRetryFloorPct) ||
                    shouldTryMirrorLocal)
                ) {
                  mirrorProbedForCurrentFace = true;
                  try {
                    const altCanvas = useMirroredFirst
                      ? params.snapCanvas
                      : createMirroredCanvasSnapshot(params.snapCanvas, mirrorSnapCanvasRef.current);
                    if (!useMirroredFirst && altCanvas) {
                      mirrorSnapCanvasRef.current = altCanvas;
                    }
                    if (altCanvas) {
                      const mirroredExt = await extractCanonicalFaceDescriptor(altCanvas);
                      if (!active || !shouldContinueLoop || verifiedModalPayloadRef.current) {
                        return;
                      }
                      if (mirroredExt.embedding) {
                        const localMirrorRes =
                          serverIsOfflineOrStale || pendingOutboxKeys.size > 0
                            ? tryPermanentLocalVaultMatch(
                                mirroredExt.embedding,
                                verifyRes,
                                serverIsOfflineOrStale,
                              )
                            : null;
                        if (localMirrorRes && shouldTryMirrorLocal) {
                          preferredMirrorModeRef.current = useMirroredFirst ? 'normal' : 'mirrored';
                          probeWindowRef.current = [];
                          verifyRes = localMirrorRes;
                          usedEmbedding = mirroredExt.embedding;
                        } else {
                          const flippedPatch = activeGeometricRatios?.appearancePatch384
                            ? flipPatch384Horizontally(activeGeometricRatios.appearancePatch384)
                            : undefined;
                          const flippedOcular = activeGeometricRatios?.ocularIrisPatch256
                            ? flipOcularIrisPatch256Horizontally(activeGeometricRatios.ocularIrisPatch256)
                            : undefined;
                          const flippedIris8 = activeGeometricRatios?.irisOcularRatios8
                            ? flipIrisOcularRatios8Horizontally(activeGeometricRatios.irisOcularRatios8)
                            : undefined;
                          const mirroredRatios: GeometricAnthropometricRatios | undefined =
                            activeGeometricRatios
                              ? {
                                  ...activeGeometricRatios,
                                  ...(flippedPatch ? { appearancePatch384: flippedPatch } : {}),
                                  ...(flippedOcular ? { ocularIrisPatch256: flippedOcular } : {}),
                                  ...(flippedIris8 ? { irisOcularRatios8: flippedIris8 } : {}),
                                }
                              : undefined;
                          const mirrorVerifyStart = performance.now();
                          const { frameVectors: _fv, frameTimestamps: _ft, ...singleMirrorEvidence } = livenessEvidence;
                          const mirrorRes = await apiClient.verifyFaceLogin(mirroredExt.embedding, {
                            ...singleMirrorEvidence,
                            yawDeg: -effectiveYawDeg,
                            ...(mirroredRatios ? { geometricRatios: mirroredRatios } : {}),
                            mirroredProbeVector: activeEmbedding,
                          });
                          profilerRef.current.recordServerVerify(performance.now() - mirrorVerifyStart, 0);
                          if (!active || !shouldContinueLoop || verifiedModalPayloadRef.current) {
                            return;
                          }
                          if (mirrorRes.matched) {
                            preferredMirrorModeRef.current = useMirroredFirst ? 'normal' : 'mirrored';
                            probeWindowRef.current = [];
                            verifyRes = mirrorRes;
                            usedEmbedding = mirroredExt.embedding;
                            usedGeometricRatios = mirroredRatios;
                          } else if (localMirrorRes) {
                            preferredMirrorModeRef.current = useMirroredFirst ? 'normal' : 'mirrored';
                            probeWindowRef.current = [];
                            verifyRes = localMirrorRes;
                            usedEmbedding = mirroredExt.embedding;
                            usedGeometricRatios = mirroredRatios;
                          }
                        }
                      }
                    }
                  } catch {
                    // Optional mirror probe failed transiently — retain primary verifyRes cleanly
                  }
                }

                // One-Shot Wide-Context (1.72x 288x288) Multi-Angle Probe:
                // When scanning from a changed camera angle (low-angle looking up, high-angle looking down,
                // or side angle with ceiling glare), tight 1.32x crops can clip jaw/forehead alignment;
                // evaluating the wider 1.72x canonical crop gives BlazeFace full head context under strict Triple-Gate.
                const diagTop1BeforeWide = verifyRes.diagnostics?.top1ScorePercent ?? diagTop1;
                if (
                  !verifyRes.matched &&
                  !wideCropProbedForCurrentFace &&
                  !preferredWideCropRef.current &&
                  verifyRes.reasonCode === 'BELOW_THRESHOLD' &&
                  diagTop1BeforeWide >= 50 &&
                  videoRef.current &&
                  videoRef.current.readyState >= 2 &&
                  videoRef.current.videoWidth > 0
                ) {
                  wideCropProbedForCurrentFace = true;
                  try {
                    if (!fallbackSnapCanvasRef.current) {
                      fallbackSnapCanvasRef.current = document.createElement('canvas');
                    }
                    const wideRetrySrc =
                      rotationDegRef.current !== 0 && uprightVideoCanvasRef.current
                        ? uprightVideoCanvasRef.current
                        : videoRef.current;
                    const wideCropCanvas = captureWideCanonicalFaceFallback(
                      wideRetrySrc,
                      params.snapRawBox,
                      fallbackSnapCanvasRef.current,
                      params.snapLandmarks,
                    );
                    if (wideCropCanvas) {
                      const wideOriented = useMirroredFirst
                        ? (createMirroredCanvasSnapshot(wideCropCanvas, mirrorSnapCanvasRef.current) ?? wideCropCanvas)
                        : wideCropCanvas;
                      const wideExt = await extractCanonicalFaceDescriptor(wideOriented);
                      if (!active || !shouldContinueLoop || verifiedModalPayloadRef.current) {
                        return;
                      }
                      if (wideExt.embedding) {
                        const wideVerifyStart = performance.now();
                        const { frameVectors: _fvW, frameTimestamps: _ftW, ...singleWideEvidence } =
                          livenessEvidence;
                        const wideRes = await apiClient.verifyFaceLogin(wideExt.embedding, {
                          ...singleWideEvidence,
                          yawDeg: effectiveYawDeg,
                          pitchDeg: params.snapPitchDeg,
                        });
                        profilerRef.current.recordServerVerify(performance.now() - wideVerifyStart, 0);
                        if (!active || !shouldContinueLoop || verifiedModalPayloadRef.current) {
                          return;
                        }
                        if (wideRes.matched) {
                          preferredWideCropRef.current = true;
                          probeWindowRef.current = [];
                          verifyRes = wideRes;
                          usedEmbedding = wideExt.embedding;
                        }
                      }
                    }
                  } catch {
                    // Optional wide-angle probe failed transiently — retain primary verifyRes cleanly
                  }
                }

                // Rust WASM v10.0 Pillar 28 — One-Shot Cross-Distance Optical Domain Fallback:
                // Handles symmetric Close <-> Far verification even for accounts enrolled before
                // multi-distance augmentation (e.g., enrolled far & walking close, or enrolled close & standing far).
                const diagTop1AfterMirror = verifyRes.diagnostics?.top1ScorePercent ?? diagTop1;
                if (
                  !verifyRes.matched &&
                  !crossDistanceProbedForCurrentFace &&
                  !lockedDistanceMode &&
                  verifyRes.reasonCode === 'BELOW_THRESHOLD' &&
                  diagTop1AfterMirror >= 54
                ) {
                  crossDistanceProbedForCurrentFace = true;
                  try {
                    const liveFhr = params.snapFaceHeightRatio || 0.25;
                    const synthModes: CrossDistanceSynthMode[] =
                      liveFhr >= 0.25 ? ['far', 'mid'] : ['close', 'mid'];
                    const { frameVectors: _fv2, frameTimestamps: _ft2, ...singleDistanceEvidence } =
                      livenessEvidence;

                    for (const synthMode of synthModes) {
                      if (!active || !shouldContinueLoop || verifiedModalPayloadRef.current) {
                        return;
                      }
                      const variant = createCrossDistanceVariantCanvas(
                        orientedInputCanvas,
                        synthMode,
                        crossDistanceSnapCanvasRef.current,
                      );
                      if (!variant) continue;
                      crossDistanceSnapCanvasRef.current = variant.canvas;
                      const variantExt = await extractCanonicalFaceDescriptor(variant.canvas);
                      if (!active || !shouldContinueLoop || verifiedModalPayloadRef.current) {
                        return;
                      }
                      if (!variantExt.embedding) continue;

                      const variantRatios: GeometricAnthropometricRatios | undefined =
                        activeGeometricRatios
                          ? {
                              ...activeGeometricRatios,
                              ...(variant.patch384 ? { appearancePatch384: variant.patch384 } : {}),
                            }
                          : undefined;
                      const localVariantRes =
                        serverIsOfflineOrStale || pendingOutboxKeys.size > 0
                          ? tryPermanentLocalVaultMatch(
                              variantExt.embedding,
                              verifyRes,
                              serverIsOfflineOrStale,
                            )
                          : null;
                      if (localVariantRes && shouldTryMirrorLocal) {
                        preferredDistanceModeRef.current = synthMode;
                        probeWindowRef.current = [];
                        verifyRes = localVariantRes;
                        usedEmbedding = variantExt.embedding;
                        usedGeometricRatios = variantRatios;
                        break;
                      }

                      const synthVerifyStart = performance.now();
                      const synthRes = await apiClient.verifyFaceLogin(variantExt.embedding, {
                        ...singleDistanceEvidence,
                        crossDistanceProbe: true,
                        ...(variantRatios ? { geometricRatios: variantRatios } : {}),
                      });
                      profilerRef.current.recordServerVerify(performance.now() - synthVerifyStart, 0);
                      if (!active || !shouldContinueLoop || verifiedModalPayloadRef.current) {
                        return;
                      }
                      if (synthRes.matched) {
                        preferredDistanceModeRef.current = synthMode;
                        probeWindowRef.current = [];
                        verifyRes = synthRes;
                        usedEmbedding = variantExt.embedding;
                        usedGeometricRatios = variantRatios;
                        break;
                      }
                      if (localVariantRes) {
                        preferredDistanceModeRef.current = synthMode;
                        probeWindowRef.current = [];
                        verifyRes = localVariantRes;
                        usedEmbedding = variantExt.embedding;
                        usedGeometricRatios = variantRatios;
                        break;
                      }
                      // If clearly a stranger (< 58% even in opposite optical domain), abort remaining synth modes
                      const synthTop1 = synthRes.diagnostics?.top1ScorePercent ?? 0;
                      if (synthTop1 < 58) {
                        break;
                      }
                    }
                  } catch {
                    // Optional cross-distance probe failed transiently — retain primary verifyRes cleanly
                  }
                }
              } catch (err) {
                if (!active || !shouldContinueLoop || verifiedModalPayloadRef.current) {
                  return;
                }
                // Resilient Permanent IndexedDB + Rust AEAD Vault fallback on cloud/network outage
                // (requires strict biological liveness + 3D TrueDepth + strict threshold match)
                const offlineLocalMatch =
                  params.snapBioVerified && enrolledPatientsRef.current.length > 0
                    ? matchLocalEnrolledPatientsStrict(
                        activeEmbedding,
                        enrolledPatientsRef.current,
                        excludedPatientIdsRef.current,
                      )
                    : null;
                if (offlineLocalMatch) {
                  verifyRes = {
                    matched: true,
                    patientId: offlineLocalMatch.patient.id,
                    patientName: offlineLocalMatch.patient.fullName,
                    confidencePercent: offlineLocalMatch.confidencePercent,
                    rawMargin: 1,
                    whitenedMargin: 1,
                    topCandidate: null,
                    runnerUp: null,
                    failureReasons: [],
                    consensusFramesVerified: KIOSK_FAST_MATCH_STREAK,
                    reasonCode: 'MATCHED',
                    patient: {
                      id: offlineLocalMatch.patient.id,
                      hn: offlineLocalMatch.patient.hn,
                      fullName: offlineLocalMatch.patient.fullName,
                      nextAppointmentDate: offlineLocalMatch.patient.nextAppointmentDate,
                      careGroup: offlineLocalMatch.patient.careGroup,
                      affectedSide: offlineLocalMatch.patient.affectedSide,
                      motorAssessmentScore: offlineLocalMatch.patient.motorAssessmentScore,
                      adlDressingScore: offlineLocalMatch.patient.adlDressingScore,
                      maxSafeRomDeg: offlineLocalMatch.patient.maxSafeRomDeg,
                      universalHealthLinkCode: offlineLocalMatch.patient.universalHealthLinkCode,
                    },
                    rehabSchedules: offlineLocalMatch.patient.rehabSchedules,
                    biometricTemplate:
                      Array.isArray(offlineLocalMatch.patient.masterEmbedding) &&
                      offlineLocalMatch.patient.masterEmbedding.length >= 128
                        ? {
                            patientId: offlineLocalMatch.patient.id,
                            hn: offlineLocalMatch.patient.hn,
                            fullName: offlineLocalMatch.patient.fullName,
                            masterEmbedding: offlineLocalMatch.patient.masterEmbedding,
                            angleEmbeddings: offlineLocalMatch.patient.angleEmbeddings,
                            exemplarEmbeddings: offlineLocalMatch.patient.exemplarEmbeddings,
                            biometricEngine: offlineLocalMatch.patient.biometricEngine,
                            geometricRatios: offlineLocalMatch.patient.geometricRatios,
                          }
                        : null,
                  };
                } else {
                  const errReason: BiometricVerifyReasonCode =
                    err instanceof ApiError && err.status === 403
                      ? 'PERMISSION_DENIED'
                      : err instanceof ApiError && (err.status === 408 || err.code === 'TIMEOUT')
                        ? 'TIMEOUT'
                        : 'SERVER_ERROR';
                  serverStreakRef.current = { patientId: null, scores: [] };
                  setScanMatchCount(0);
                  setLiveMatchHud(null);
                  setAmbiguousCloseHint(false);
                  setSystemErrorReason(errReason);
                  setStaffDiagnostics((prev) => ({
                    reasonCode: errReason,
                    evaluatedCandidatesCount: prev?.evaluatedCandidatesCount ?? 0,
                    totalActivePatients: accountCountsRef.current.total,
                    compatibleTemplatesCount: accountCountsRef.current.valid,
                    versionMismatchCount: accountCountsRef.current.legacy,
                    filteredOutCount: accountCountsRef.current.filtered,
                    thresholdPercent: prev?.thresholdPercent ?? 87,
                    livenessPassed: params.snapBioVerified,
                    top1Code: prev?.top1Code ?? null,
                    top1ScorePercent: prev?.top1ScorePercent ?? 0,
                    top1CenteredPercent: prev?.top1CenteredPercent ?? 0,
                    top2Code: prev?.top2Code ?? null,
                    top2ScorePercent: prev?.top2ScorePercent ?? 0,
                    marginPercent: prev?.marginPercent ?? 0,
                    gateFailCodes: [errReason],
                    probeDim: activeEmbedding.length,
                    probeEngine: BIOMETRIC_ENGINE_ID,
                    dbFresh: false,
                    qualityPassedFrames: qualityPassedFramesRef.current,
                    lastUpdatedAt: new Date().toISOString(),
                  }));
                  shouldContinueLoop = false;
                  setScanStage('system_error');
                  return;
                }
              }

              setLastVerifyResult(verifyRes);

              const resolvedReason: BiometricVerifyReasonCode =
                verifyRes.reasonCode ??
                (verifyRes.matched
                  ? 'MATCHED'
                  : verifyRes.error === 'RATE_LIMITED' || verifyRes.httpStatus === 429
                    ? 'RATE_LIMITED'
                    : verifyRes.error === 'BIOMETRIC_SPOOF_DETECTED' ||
                        verifyRes.failureReasons?.includes('BIOLOGICAL_SPOOF_BLOCKED')
                      ? 'LIVENESS_FAILED'
                      : verifyRes.error === 'AMBIGUOUS_CLOSE_CANDIDATES'
                        ? 'AMBIGUOUS'
                        : 'BELOW_THRESHOLD');

              if (verifyRes.diagnostics) {
                const localVerifiedCount = enrolledPatientsRef.current.filter(
                  (p) => p.faceBiometricStatus === 'VERIFIED',
                ).length;
                const effValid = Math.max(
                  verifyRes.diagnostics.compatibleTemplatesCount,
                  localVerifiedCount,
                );
                const effTotal = Math.max(
                  verifyRes.diagnostics.totalActivePatients,
                  enrolledPatientsRef.current.length,
                  effValid,
                );
                accountCountsRef.current = {
                  valid: effValid,
                  total: effTotal,
                  legacy: verifyRes.diagnostics.versionMismatchCount,
                  filtered: verifyRes.diagnostics.filteredOutCount,
                };
                setDbAccountCount(effValid);
                setTotalAccountCount(effTotal);
                setLegacyAccountCount(verifyRes.diagnostics.versionMismatchCount);
                setSupabaseSyncedFromCloud(verifyRes.diagnostics.dbFresh);
                setStaffDiagnostics({
                  ...verifyRes.diagnostics,
                  qualityPassedFrames: qualityPassedFramesRef.current,
                  lastUpdatedAt: new Date().toISOString(),
                });
              } else {
                setStaffDiagnostics((prev) => ({
                  reasonCode: resolvedReason,
                  evaluatedCandidatesCount: prev?.evaluatedCandidatesCount ?? accountCountsRef.current.valid,
                  totalActivePatients: accountCountsRef.current.total,
                  compatibleTemplatesCount: accountCountsRef.current.valid,
                  versionMismatchCount: accountCountsRef.current.legacy,
                  filteredOutCount: accountCountsRef.current.filtered,
                  thresholdPercent: prev?.thresholdPercent ?? 87,
                  livenessPassed: params.snapBioVerified,
                  top1Code: prev?.top1Code ?? null,
                  top1ScorePercent: verifyRes.confidencePercent ?? 0,
                  top1CenteredPercent: prev?.top1CenteredPercent ?? 0,
                  top2Code: prev?.top2Code ?? null,
                  top2ScorePercent: prev?.top2ScorePercent ?? 0,
                  marginPercent: prev?.marginPercent ?? 0,
                  gateFailCodes: verifyRes.failureReasons ?? [resolvedReason],
                  probeDim: activeEmbedding.length,
                  probeEngine: BIOMETRIC_ENGINE_ID,
                  dbFresh: true,
                  qualityPassedFrames: qualityPassedFramesRef.current,
                  lastUpdatedAt: new Date().toISOString(),
                }));
              }

              // 1. Rate-Limited / System Error -> NEVER display "Account Not Found"!
              if (
                resolvedReason === 'RATE_LIMITED' ||
                resolvedReason === 'SERVER_ERROR' ||
                resolvedReason === 'TIMEOUT' ||
                resolvedReason === 'PERMISSION_DENIED'
              ) {
                serverStreakRef.current = { patientId: null, scores: [] };
                setScanMatchCount(0);
                setLiveMatchHud(null);
                setAmbiguousCloseHint(false);
                setSystemErrorReason(resolvedReason);
                shouldContinueLoop = false;
                setScanStage('system_error');
                return;
              }

              // 2. Biological Liveness Failed on server -> show spoof warning, NEVER "not_found"
              if (resolvedReason === 'LIVENESS_FAILED') {
                serverStreakRef.current = { patientId: null, scores: [] };
                setScanMatchCount(0);
                setLiveMatchHud(null);
                setAmbiguousCloseHint(false);
                const spoofOverlay = resolveKioskFaceBoundingBoxOverlay({
                  isSpoof: true,
                  isBioVerified: false,
                  rawCosine: 0,
                  streak: 0,
                  requiredStreak: KIOSK_FAST_MATCH_STREAK,
                  confirmedCandidateName: null,
                  distanceM: bioReportRef.current?.estimatedDistanceM ?? 1.8,
                });
                liveOverlayRef.current = spoofOverlay;
                setLiveOverlay(spoofOverlay);
                setScanStage('scanning');
                return;
              }

              // 3. Ambiguous Close Candidates -> calm neutral prompt, NEVER jump to "not_found"
              if (resolvedReason === 'AMBIGUOUS') {
                isLastVerifyAmbiguous = true;
                ambiguousSeenInAttemptRef.current = true;
                bioVerifiedUnmatchedStartAt = 0;
                unmatchedClearFramesRef.current = 0;
                serverStreakRef.current = { patientId: null, scores: [] };
                setScanMatchCount(0);
                setLiveMatchHud(null);
                setAmbiguousCloseHint(true);
                const ambigOverlay = resolveKioskFaceBoundingBoxOverlay({
                  isSpoof: false,
                  isBioVerified: true,
                  rawCosine: (verifyRes.confidencePercent ?? 0) / 100,
                  hasEvaluatedMatch: true,
                  gatePassed: false,
                  streak: 0,
                  requiredStreak: KIOSK_FAST_MATCH_STREAK,
                  confirmedCandidateName: null,
                  distanceM: bioReportRef.current?.estimatedDistanceM ?? 1.8,
                  isAmbiguous: true,
                });
                liveOverlayRef.current = ambigOverlay;
                setLiveOverlay(ambigOverlay);
                setLiveDebugHud({
                  validAccounts: accountCountsRef.current.valid,
                  totalAccounts: accountCountsRef.current.total,
                  legacyAccounts: accountCountsRef.current.legacy,
                  syncedFromSupabase: verifyRes.diagnostics?.dbFresh ?? supabaseSyncedFromCloud,
                  hasEvaluatedMatch: false,
                  gatePassed: false,
                  topName: null,
                  topPct: 0,
                  streak: 0,
                  requiredStreak: KIOSK_FAST_MATCH_STREAK,
                  reason: 'AMBIGUOUS',
                });
                setScanStage('burst');
                return;
              }

              isLastVerifyAmbiguous = false;
              if (!ambiguousSeenInAttemptRef.current) {
                setAmbiguousCloseHint(false);
              }

              // 4. Genuine Server-Verified Match -> Strict 3/3 Consecutive Same-Patient Voting with Low Variance!
              const matchedPat = verifyRes.patient;
              if (
                verifyRes.matched &&
                matchedPat &&
                verifyRes.confidencePercent >= 84 &&
                !excludedPatientIdsRef.current.includes(matchedPat.id) &&
                !excludedPatientIdsRef.current.includes(matchedPat.hn)
              ) {
                preferredMirrorModeRef.current = useMirroredFirst ? 'mirrored' : 'normal';
                const scoreNorm = Math.max(0, Math.min(1, verifyRes.confidencePercent / 100));
                const atomicConsensusVerified =
                  typeof verifyRes.consensusFramesVerified === 'number' &&
                  verifyRes.consensusFramesVerified >= KIOSK_FAST_MATCH_STREAK;
                if (atomicConsensusVerified) {
                  streakGraceRef.current = {
                    patientId: matchedPat.id,
                    streak: KIOSK_FAST_MATCH_STREAK,
                    scores: Array.from({ length: KIOSK_FAST_MATCH_STREAK }, () => scoreNorm),
                    lastMatchAtMs: params.snapNow,
                    dropoutStartedAtMs: null,
                  };
                  serverStreakRef.current = {
                    patientId: matchedPat.id,
                    scores: streakGraceRef.current.scores,
                  };
                } else {
                  const stepped = stepFastScanStreakWithGrace(
                    streakGraceRef.current,
                    {
                      type: 'match',
                      patientId: matchedPat.id,
                      score: scoreNorm,
                      nowMs: params.snapNow,
                    },
                    { requiredStreak: KIOSK_FAST_MATCH_STREAK, graceMs: KIOSK_STREAK_GRACE_MS },
                  );
                  streakGraceRef.current = stepped;
                  serverStreakRef.current = {
                    patientId: stepped.patientId,
                    scores: stepped.scores,
                  };
                }

                const nextStreak = Math.min(KIOSK_FAST_MATCH_STREAK, serverStreakRef.current.scores.length);
                const isConfirmed = nextStreak >= KIOSK_FAST_MATCH_STREAK;
                bioVerifiedUnmatchedStartAt = 0;
                unmatchedClearFramesRef.current = 0;
                passiveLivenessVerifiedRef.current = true;
                setPassiveLivenessVerified(true);
                setScanMatchCount(nextStreak);
                setTurningHintPct(null);

                const matchOverlay = resolveKioskFaceBoundingBoxOverlay({
                  isSpoof: false,
                  isBioVerified: true,
                  rawCosine: scoreNorm,
                  centeredCosine:
                    verifyRes.diagnostics?.top1CenteredPercent !== undefined
                      ? verifyRes.diagnostics.top1CenteredPercent / 100
                      : BIOMETRIC_CENTERED_COSINE_THRESHOLD,
                  hasEvaluatedMatch: true,
                  gatePassed: true,
                  streak: nextStreak,
                  requiredStreak: KIOSK_FAST_MATCH_STREAK,
                  confirmedCandidateName: isConfirmed ? matchedPat.fullName : null,
                  confirmedCandidateHn: isConfirmed ? matchedPat.hn : null,
                  distanceM: bioReportRef.current?.estimatedDistanceM ?? 1.8,
                  confidencePercent: verifyRes.confidencePercent,
                  isLongRange: bioReportRef.current?.livenessMode === 'LONG_RANGE',
                  isAmbiguous: false,
                });
                liveOverlayRef.current = matchOverlay;
                setLiveOverlay(matchOverlay);
                setLiveMatchHud(
                  isConfirmed
                    ? {
                        patientId: matchedPat.id,
                        hn: matchedPat.hn,
                        fullName: matchedPat.fullName,
                        confidencePercent: verifyRes.confidencePercent,
                        streak: nextStreak,
                        confirmed: true,
                      }
                    : null,
                );
                setLiveDebugHud({
                  validAccounts: accountCountsRef.current.valid,
                  totalAccounts: accountCountsRef.current.total,
                  legacyAccounts: accountCountsRef.current.legacy,
                  syncedFromSupabase: verifyRes.diagnostics?.dbFresh ?? true,
                  hasEvaluatedMatch: true,
                  gatePassed: true,
                  topName: isConfirmed ? matchedPat.fullName : null,
                  topPct: isConfirmed ? verifyRes.confidencePercent : 0,
                  streak: nextStreak,
                  requiredStreak: KIOSK_FAST_MATCH_STREAK,
                  reason: isConfirmed ? 'MATCHED' : 'CONFIRMING',
                });

                if (isConfirmed) {
                  verifyingLockRef.current = true;
                  const lockConfirmedAt = performance.now();
                  setScanStage('verifying');
                  // Prefer the authenticated owner's full 5-angle + 384-D patch template returned
                  // exclusively for this verified patient so Owner Face Guard validates all head angles
                  // strictly against the true account owner (with zero other patients' templates exposed).
                  const serverOwnTemplate = verifyRes.biometricTemplate;
                  const ownSessionTemplate: OwnerBiometricTemplate =
                    serverOwnTemplate &&
                    Array.isArray(serverOwnTemplate.masterEmbedding) &&
                    serverOwnTemplate.masterEmbedding.length >= 128
                      ? {
                          patientId: matchedPat.id,
                          hn: matchedPat.hn,
                          fullName: matchedPat.fullName,
                          masterEmbedding: serverOwnTemplate.masterEmbedding,
                          angleEmbeddings: serverOwnTemplate.angleEmbeddings ?? {
                            center: usedEmbedding,
                            left: usedEmbedding,
                            right: usedEmbedding,
                            up: usedEmbedding,
                            down: usedEmbedding,
                          },
                          exemplarEmbeddings: [
                            ...(serverOwnTemplate.exemplarEmbeddings ?? []),
                            usedEmbedding,
                          ].slice(-12),
                          biometricEngine: serverOwnTemplate.biometricEngine ?? BIOMETRIC_ENGINE_ID,
                          geometricRatios: serverOwnTemplate.geometricRatios ?? usedGeometricRatios,
                          ...(usedGeometricRatios?.appearancePatch384?.length === 384
                            ? { sessionVerifiedPatch384: usedGeometricRatios.appearancePatch384 }
                            : {}),
                          verifiedByFaceLogin: true,
                        }
                      : {
                          patientId: matchedPat.id,
                          hn: matchedPat.hn,
                          fullName: matchedPat.fullName,
                          masterEmbedding: usedEmbedding,
                          angleEmbeddings: {
                            center: usedEmbedding,
                            left: usedEmbedding,
                            right: usedEmbedding,
                            up: usedEmbedding,
                            down: usedEmbedding,
                          },
                          biometricEngine: BIOMETRIC_ENGINE_ID,
                          geometricRatios: usedGeometricRatios,
                          ...(usedGeometricRatios?.appearancePatch384?.length === 384
                            ? { sessionVerifiedPatch384: usedGeometricRatios.appearancePatch384 }
                            : {}),
                          verifiedByFaceLogin: true,
                        };
                  const nextPayload = buildKioskLoginSuccessPayload({
                    patient: matchedPat,
                    todayRoutine: verifyRes.todayRoutine ?? null,
                    confidencePercent: verifyRes.confidencePercent,
                    rehabSchedules: verifyRes.rehabSchedules,
                    recentSessions: verifyRes.recentSessions,
                    serverTodayExercises: verifyRes.todayExercises,
                    serverCompletedToday: verifyRes.completedToday,
                    directBiometricTemplate: ownSessionTemplate,
                  });
                  const commitNow = performance.now();
                  profilerRef.current.commitRound(
                    'matched',
                    commitNow,
                    Math.max(0, commitNow - lockConfirmedAt),
                  );
                  if (showCalibHudRef.current) {
                    const nextSnap = profilerRef.current.getSnapshot(commitNow);
                    setStaffPerfSnapshot(nextSnap);
                    if (typeof window !== 'undefined') {
                      (window as unknown as Record<string, unknown>).__drtechBiometricPerf = nextSnap;
                    }
                  }
                  openVerifiedModal(nextPayload);
                  return;
                }
                setScanStage('burst');
                return;
              }

              // 5. Genuine Unmatched Result (BELOW_THRESHOLD / NO_TEMPLATES_IN_LIBRARY / VERSION_MISMATCH / PATIENT_FILTERED_OUT)
              const dropoutStep = stepFastScanStreakWithGrace(
                streakGraceRef.current,
                { type: 'dropout', nowMs: params.snapNow },
                { requiredStreak: KIOSK_FAST_MATCH_STREAK, graceMs: KIOSK_STREAK_GRACE_MS },
              );
              streakGraceRef.current = dropoutStep;
              if (dropoutStep.didReset || dropoutStep.streak === 0) {
                serverStreakRef.current = { patientId: null, scores: [] };
                setScanMatchCount(0);
              }
              setLiveMatchHud(null);
              // If the exact same face just collided with multiple close accounts (AMBIGUOUS),
              // do NOT mislabel them as "unregistered / account not found" on a subsequent jitter frame!
              if (resolvedReason === 'BELOW_THRESHOLD' && ambiguousSeenInAttemptRef.current) {
                setAmbiguousCloseHint(true);
                const stayAmbigOverlay = resolveKioskFaceBoundingBoxOverlay({
                  isSpoof: false,
                  isBioVerified: true,
                  rawCosine: (verifyRes.confidencePercent ?? 0) / 100,
                  hasEvaluatedMatch: true,
                  gatePassed: false,
                  streak: 0,
                  requiredStreak: KIOSK_FAST_MATCH_STREAK,
                  confirmedCandidateName: null,
                  distanceM: bioReportRef.current?.estimatedDistanceM ?? 1.8,
                  isAmbiguous: true,
                });
                liveOverlayRef.current = stayAmbigOverlay;
                setLiveOverlay(stayAmbigOverlay);
                setScanStage('burst');
                return;
              }
              const noMatchOverlay = resolveKioskFaceBoundingBoxOverlay({
                isSpoof: false,
                isBioVerified: true,
                rawCosine: 0,
                hasEvaluatedMatch: true,
                gatePassed: false,
                streak: 0,
                requiredStreak: KIOSK_FAST_MATCH_STREAK,
                confirmedCandidateName: null,
                distanceM: bioReportRef.current?.estimatedDistanceM ?? 1.8,
                isLongRange: bioReportRef.current?.livenessMode === 'LONG_RANGE',
                isAmbiguous: false,
              });
              liveOverlayRef.current = noMatchOverlay;
              setLiveOverlay(noMatchOverlay);
              setLiveDebugHud({
                validAccounts: accountCountsRef.current.valid,
                totalAccounts: accountCountsRef.current.total,
                legacyAccounts: accountCountsRef.current.legacy,
                syncedFromSupabase: verifyRes.diagnostics?.dbFresh ?? supabaseSyncedFromCloud,
                hasEvaluatedMatch: true,
                gatePassed: false,
                topName: null,
                topPct: 0,
                streak: 0,
                requiredStreak: KIOSK_FAST_MATCH_STREAK,
                reason: resolvedReason,
              });

              const inCooldown = Date.now() < rescanCooldownUntilRef.current;
              const isHidden = typeof document !== 'undefined' && document.hidden;
              const hasZeroCompatCandidates =
                resolvedReason === 'NO_TEMPLATES_IN_LIBRARY' ||
                resolvedReason === 'VERSION_MISMATCH' ||
                resolvedReason === 'PATIENT_FILTERED_OUT';

              if (!inCooldown && candidatesLoadedRef.current && humanWarmupReadyRef.current && !isHidden) {
                if (bioVerifiedUnmatchedStartAt === 0) {
                  bioVerifiedUnmatchedStartAt = params.snapNow;
                }
                if (scanDecisionStartAtRef.current === 0) {
                  scanDecisionStartAtRef.current = params.snapNow;
                }
                // Slide the rolling window by dropping the oldest frame so any stale pre-exposure or
                // post-blink frame is immediately replaced on the next capture instead of causing an
                // instant single-call false "not_found" verdict for a newly registered patient!
                if (probeWindowRef.current.length > 0) {
                  probeWindowRef.current = probeWindowRef.current.slice(1);
                }
                // On the very first miss, force a live DB sync on the follow-up frame in case a new
                // patient was just registered seconds ago from another terminal or Worker isolate.
                if (unmatchedClearFramesRef.current === 0 && !shouldForceFreshDb) {
                  forceVerifyFreshDbRef.current = true;
                }
                totalEvaluatedFramesRef.current += 1;
                unmatchedClearFramesRef.current += 1;
                const unmatchedElapsed = params.snapNow - bioVerifiedUnmatchedStartAt;
                const totalDecisionElapsed = params.snapNow - scanDecisionStartAtRef.current;

                if (
                  shouldTriggerFastNotFoundVerdict({
                    candidatesLoaded: candidatesLoadedRef.current,
                    humanWarmupReady: humanWarmupReadyRef.current,
                    documentHidden: isHidden,
                    isAmbiguous: false,
                    isSpoof: params.snapIsSpoof,
                    bioVerified: params.snapBioVerified,
                    matchStreak: serverStreakRef.current.scores.length,
                    hasMatchedPatient: Boolean(verifiedModalPayloadRef.current || verifyingLockRef.current),
                    unmatchedClearFrames: unmatchedClearFramesRef.current,
                    unmatchedElapsedMs: unmatchedElapsed,
                    inRescanCooldown: inCooldown,
                    hasZeroCandidates: hasZeroCompatCandidates,
                    totalEvaluatedFrames: totalEvaluatedFramesRef.current,
                    totalDecisionElapsedMs: totalDecisionElapsed,
                    serverRejectedCount: 0,
                  })
                ) {
                  profilerRef.current.commitRound('not_found', performance.now(), 0);
                  shouldContinueLoop = false;
                  setScanStage('not_found');
                  return;
                }
                setScanStage('burst');
              } else {
                bioVerifiedUnmatchedStartAt = 0;
                unmatchedClearFramesRef.current = 0;
                scanDecisionStartAtRef.current = 0;
                totalEvaluatedFramesRef.current = 0;
                setScanStage('scanning');
              }
            }
          } catch {
            // Keep async matcher resilient across transient detector errors
          } finally {
            asyncMatchInFlight = false;
          }
        };

        const loop = () => {
          if (
            !active ||
            !shouldContinueLoop ||
            (!videoRef.current && !confirmVideoRef.current) ||
            !landmarker
          ) {
            return;
          }
          try {
            const verifiedPayload = verifiedModalPayloadRef.current;
            if (verifiedPayload) {
              // Dedicated 'post_match_gesture_gate' 60FPS mode:
              // Keeps MediaStream live on `confirmVideoRef`, tracks owner face smoothly on every
              // frame (never freezing), and runs dual-detector (Hands + Pose Wrists) 4.0s hold gate.
              if (!gestureWarmupStarted && !handLandmarker && !poseLandmarker) {
                gestureWarmupStarted = true;
                if (gestureWarmupTimerId !== null) {
                  window.clearTimeout(gestureWarmupTimerId);
                  gestureWarmupTimerId = null;
                }
                if (active) {
                  void warmupGestureDetectors().catch(() => {
                    gestureWarmupStarted = false;
                  });
                }
              }
              if (lastConfirmedPatientId !== verifiedPayload.patient.id) {
                lastConfirmedPatientId = verifiedPayload.patient.id;
                confirmFaceCycle = 0;
                // Patient just passed strict 3-frame server biometric verification; start locked green
                // while continuous 1:1 owner verification monitors every few frames for impersonators.
                cachedConfirmOwnerVerified = true;
                cachedConfirmFaceCount = 0;
                cachedConfirmFaceBox = null;
                smoothedConfirmFaceBox = null;
                cachedConfirmExtraFaceBoxes = [];
                cachedConfirmHandEval = null;
                cachedConfirmPose = null;
                cachedConfirmPoseCount = 0;
                cachedConfirmPoseAt = 0;
                lastConfirmFaceDetectAt = 0;
                lastConfirmFaceVideoTime = -1;
                lastGestureVideoTime = -1;
                lastOwnerGuardKey = '';
                gestureHoldMs = 0;
                backGestureHoldMs = 0;
                lastAnyHandRaisedAt = -Infinity;
                latestAnyHandUp = false;
                persistedBackLeftUp = false;
                persistedBackRightUp = false;
                gestureTriggered = false;
                confirmFarPyramidScanner.reset();
                lastConfirmFarSearchHud = false;
                setConfirmFarSearchHud(false);
                confirmOwnerRawFaceBox = lastRawFaceBoxForZoom ? { ...lastRawFaceBoxForZoom } : null;
                confirmOwnerLastSeenAt = confirmOwnerRawFaceBox ? performance.now() : 0;
                if (confirmOwnerRawFaceBox) {
                  // Seamless Login-parity Auto-Zoom handoff: pre-converge Rust Auto-Zoom from the
                  // just-verified owner's face box (targetFaceH=0.38, maxZoom=3.8x) so distant
                  // patients stay locked in on Frame 1 with zero snap-out to 1.0x.
                  confirmAutoZoomState = seedConfirmAutoZoomFromBox(
                    confirmAutoZoom,
                    confirmOwnerRawFaceBox,
                    5,
                  );
                  const seededDisplayZ =
                    confirmAutoZoomState.zoom >= 1.15
                      ? Number(confirmAutoZoomState.zoom.toFixed(1))
                      : 1;
                  lastConfirmZoomHudDisplay = seededDisplayZ;
                  setConfirmAutoZoomHudFactor(seededDisplayZ);
                } else {
                  confirmAutoZoom.reset();
                  lastConfirmZoomHudDisplay = 1;
                  setConfirmAutoZoomHudFactor(1);
                  confirmAutoZoomState = {
                    zoom: 1,
                    panCx: 0.5,
                    panCy: 0.5,
                    roiX: 0,
                    roiY: 0,
                    roiW: 1,
                    roiH: 1,
                    isZoomActive: false,
                    farDistanceMode: false,
                    acceleratedByRustWasm: false,
                  };
                }
              }
              if (confirmVideoRef.current && stream) {
                if (confirmVideoRef.current.srcObject !== stream) {
                  confirmVideoRef.current.srcObject = stream;
                  void confirmVideoRef.current.play().catch(() => {});
                } else if (confirmVideoRef.current.paused) {
                  void confirmVideoRef.current.play().catch(() => {});
                }
                if (!twoHandCameraReadySent) {
                  twoHandCameraReadySent = true;
                  setTwoHandCameraReady(true);
                }
              }

              const now = performance.now();
              const dt = lastGestureFrameAt > 0 ? Math.min(250, Math.max(1, now - lastGestureFrameAt)) : 16.67;
              lastGestureFrameAt = now;

              // CRITICAL: Always read frames from the live playing `confirmVideoRef` (falling back
              // to `videoRef` only during the initial mount frame) so detection NEVER sees a paused frame.
              const activeVideo = resolvePostMatchActiveVideoElement(
                confirmVideoRef.current,
                videoRef.current,
              );

              const browserSpeaking =
                typeof window !== 'undefined' &&
                'speechSynthesis' in window &&
                Boolean(window.speechSynthesis.speaking);
              const speechBlocked = isVerifiedModalSpeechBlocked({
                speechDone: isSpeechDoneRef.current,
                browserSpeaking,
                voiceMuted: voiceMutedRef.current,
              });

              const cCanvas = confirmCanvasRef.current;
              const confirmZoomStageEl = confirmAutoZoomStageRef.current;
              const cw =
                confirmZoomStageEl?.clientWidth ||
                cCanvas?.clientWidth ||
                confirmVideoRef.current?.clientWidth ||
                320;
              const ch =
                confirmZoomStageEl?.clientHeight ||
                cCanvas?.clientHeight ||
                confirmVideoRef.current?.clientHeight ||
                180;

              // 0. 60FPS Login-Parity Rust WASM Auto-Zoom Stage Controller (targetFaceH=0.38, up to 3.8x):
              //    Identical far-range framing & smooth tracking to the Face Login screen so distant
              //    verified owners zoom cleanly and far-edge room bystanders stay cropped out.
              const hasLiveConfirmFaceForZoom = Boolean(
                confirmOwnerRawFaceBox &&
                  (confirmOwnerLastSeenAt === 0 || now - confirmOwnerLastSeenAt < 180),
              );
              confirmAutoZoomState = confirmAutoZoom.step({
                hasFace: hasLiveConfirmFaceForZoom,
                faceCx: confirmOwnerRawFaceBox
                  ? confirmOwnerRawFaceBox.x + confirmOwnerRawFaceBox.width * 0.5
                  : 0.5,
                faceCy: confirmOwnerRawFaceBox
                  ? confirmOwnerRawFaceBox.y + confirmOwnerRawFaceBox.height * 0.5
                  : 0.5,
                faceW: confirmOwnerRawFaceBox?.width ?? 0,
                faceH: confirmOwnerRawFaceBox?.height ?? 0,
                dtMs: dt,
                targetFaceH: CONFIRM_AUTO_ZOOM_TARGET_FACE_H,
                maxZoom: CONFIRM_AUTO_ZOOM_MAX_FACTOR,
              });
              if (
                confirmOwnerRawFaceBox &&
                confirmOwnerLastSeenAt > 0 &&
                now - confirmOwnerLastSeenAt >= CONFIRM_OWNER_ANCHOR_HOLD_MS
              ) {
                confirmOwnerRawFaceBox = null;
              }
              if (confirmZoomStageEl && activeVideo && activeVideo.videoWidth > 0 && activeVideo.videoHeight > 0) {
                const confirmZoomXf = computeConfirmAutoZoomTransform({
                  videoW: activeVideo.videoWidth,
                  videoH: activeVideo.videoHeight,
                  containerW: cw,
                  containerH: ch,
                  zoom: confirmAutoZoomState.zoom,
                  panCx: confirmAutoZoomState.panCx,
                  panCy: confirmAutoZoomState.panCy,
                  mirrored: true,
                });
                confirmZoomStageEl.style.transform = confirmZoomXf.cssTransform;
                const displayConfirmZ =
                  confirmAutoZoomState.zoom >= 1.15
                    ? Number(confirmAutoZoomState.zoom.toFixed(1))
                    : 1;
                if (Math.abs(displayConfirmZ - lastConfirmZoomHudDisplay) >= 0.1) {
                  lastConfirmZoomHudDisplay = displayConfirmZ;
                  setConfirmAutoZoomHudFactor(displayConfirmZ);
                }
              }

              // 1. Live 60FPS 3-Stage Long-Range Auto-Zoom Face Tracking (matches Face Login pipeline:
              //    Stage 1: 448px Zoomed Telephoto ROI -> Stage 2: 320px Full Frame -> Stage 3: 5-Tile Far Pyramid)
              if (
                activeVideo &&
                activeVideo.readyState >= 2 &&
                activeVideo.videoWidth > 0 &&
                landmarker
              ) {
                if (
                  now - lastConfirmFaceDetectAt >= 32 &&
                  (activeVideo.currentTime !== lastConfirmFaceVideoTime ||
                    now - lastConfirmFaceDetectAt >= 55)
                ) {
                  lastConfirmFaceVideoTime = activeVideo.currentTime;
                  lastConfirmFaceDetectAt = now;
                  confirmFaceCycle += 1;
                  try {
                    const rawVw = activeVideo.videoWidth;
                    const rawVh = activeVideo.videoHeight;
                    const faceRoi = computeConfirmAutoZoomRoi(
                      confirmAutoZoomState,
                      CONFIRM_AUTO_ZOOM_FACE_ROI_MARGIN,
                    );
                    if (!confirmFaceDetectCanvas) {
                      confirmFaceDetectCanvas = document.createElement('canvas');
                    }
                    const fCtx = confirmFaceDetectCanvas.getContext('2d', { alpha: false });
                    let usedFaceRoi: OwnerLockRoiRect | null = null;
                    let matchedConfirmTileIndex: number | null = null;
                    let faceSource: HTMLVideoElement | HTMLCanvasElement = activeVideo;

                    if (faceRoi && fCtx) {
                      const { width: roiWpx, height: roiHpx } = computeAspectPreservingDetectSize(
                        Math.max(32, Math.round(faceRoi.w * rawVw)),
                        Math.max(32, Math.round(faceRoi.h * rawVh)),
                        KIOSK_TELEPHOTO_ROI_MAX_LONG_SIDE_PX,
                      );
                      if (
                        confirmFaceDetectCanvas.width !== roiWpx ||
                        confirmFaceDetectCanvas.height !== roiHpx
                      ) {
                        confirmFaceDetectCanvas.width = roiWpx;
                        confirmFaceDetectCanvas.height = roiHpx;
                      }
                      fCtx.drawImage(
                        activeVideo,
                        faceRoi.x * rawVw,
                        faceRoi.y * rawVh,
                        faceRoi.w * rawVw,
                        faceRoi.h * rawVh,
                        0,
                        0,
                        roiWpx,
                        roiHpx,
                      );
                      faceSource = confirmFaceDetectCanvas;
                      usedFaceRoi = faceRoi;
                    } else if (fCtx) {
                      const fullSz = computeAspectPreservingDetectSize(
                        rawVw,
                        rawVh,
                        KIOSK_DETECT_MAX_LONG_SIDE_PX,
                      );
                      if (
                        confirmFaceDetectCanvas.width !== fullSz.width ||
                        confirmFaceDetectCanvas.height !== fullSz.height
                      ) {
                        confirmFaceDetectCanvas.width = fullSz.width;
                        confirmFaceDetectCanvas.height = fullSz.height;
                      }
                      fCtx.drawImage(activeVideo, 0, 0, fullSz.width, fullSz.height);
                      faceSource = confirmFaceDetectCanvas;
                    }

                    const faceTs = getNextMonotonicVideoDetectTs(now);
                    let fRes = landmarker.detectForVideo(faceSource, faceTs);
                    // Stage 2: If zoomed ROI momentarily lost the face, immediately re-acquire full-frame
                    if (usedFaceRoi && (!fRes.faceLandmarks || fRes.faceLandmarks.length === 0)) {
                      if (fCtx) {
                        const fullSz = computeAspectPreservingDetectSize(
                          rawVw,
                          rawVh,
                          KIOSK_DETECT_MAX_LONG_SIDE_PX,
                        );
                        if (
                          confirmFaceDetectCanvas.width !== fullSz.width ||
                          confirmFaceDetectCanvas.height !== fullSz.height
                        ) {
                          confirmFaceDetectCanvas.width = fullSz.width;
                          confirmFaceDetectCanvas.height = fullSz.height;
                        }
                        fCtx.drawImage(activeVideo, 0, 0, fullSz.width, fullSz.height);
                        const fullTs = getNextMonotonicVideoDetectTs(performance.now());
                        fRes = landmarker.detectForVideo(confirmFaceDetectCanvas, fullTs);
                      } else {
                        const fullTs = getNextMonotonicVideoDetectTs(performance.now());
                        fRes = landmarker.detectForVideo(activeVideo, fullTs);
                      }
                      usedFaceRoi = null;
                    }

                    // Stage 3: Long-Range Digital Telephoto Pyramid (2.0m-4.5m) identical to Face Login:
                    // Sweep full-sensor 2.0x-3.0x tiles at 448px whenever full-frame misses a distant face!
                    if ((!fRes.faceLandmarks || fRes.faceLandmarks.length === 0) && fCtx) {
                      const { tile, tileIndex } =
                        confirmFarPyramidScanner.nextSearchTileOnFullFrameMiss();
                      const tileSz = computeAspectPreservingDetectSize(
                        Math.max(32, Math.round(tile.w * rawVw)),
                        Math.max(32, Math.round(tile.h * rawVh)),
                        KIOSK_TELEPHOTO_ROI_MAX_LONG_SIDE_PX,
                      );
                      if (
                        confirmFaceDetectCanvas.width !== tileSz.width ||
                        confirmFaceDetectCanvas.height !== tileSz.height
                      ) {
                        confirmFaceDetectCanvas.width = tileSz.width;
                        confirmFaceDetectCanvas.height = tileSz.height;
                      }
                      fCtx.drawImage(
                        activeVideo,
                        tile.x * rawVw,
                        tile.y * rawVh,
                        tile.w * rawVw,
                        tile.h * rawVh,
                        0,
                        0,
                        tileSz.width,
                        tileSz.height,
                      );
                      const tileTs = getNextMonotonicVideoDetectTs(performance.now());
                      const tileRes = landmarker.detectForVideo(confirmFaceDetectCanvas, tileTs);
                      if (tileRes.faceLandmarks && tileRes.faceLandmarks.length > 0) {
                        fRes = tileRes;
                        usedFaceRoi = tile;
                        matchedConfirmTileIndex = tileIndex;
                      }
                    }

                    const rawFaces = (fRes.faceLandmarks ?? []).map((face) =>
                      mapRoiLandmarksToFullFrame(face, usedFaceRoi),
                    );
                    const anchoredSelection = selectOwnerAnchoredFace(
                      rawFaces,
                      confirmOwnerRawFaceBox,
                      usedFaceRoi,
                    );
                    const primaryLm = anchoredSelection.primaryFace;
                    const effCount = anchoredSelection.effectiveFaceCount;
                    cachedConfirmFaceCount = effCount;

                    if (!primaryLm || effCount === 0) {
                      cachedConfirmFaceBox = null;
                      cachedConfirmExtraFaceBoxes = [];
                      cachedConfirmOwnerVerified = false;
                      if (
                        confirmOwnerLastSeenAt === 0 ||
                        now - confirmOwnerLastSeenAt >= CONFIRM_OWNER_ANCHOR_HOLD_MS
                      ) {
                        confirmOwnerRawFaceBox = null;
                      }
                    } else {
                      confirmFarPyramidScanner.markFaceFound(matchedConfirmTileIndex);
                      confirmOwnerLastSeenAt = now;
                      const liveRawBox = computeBoundingBoxFromLandmarks(primaryLm);
                      if (effCount === 1 && (cachedConfirmOwnerVerified || !confirmOwnerRawFaceBox)) {
                        confirmOwnerRawFaceBox = liveRawBox;
                      }
                      if (liveRawBox && activeStreamRef.current) {
                        autoFocusController.updateForTrackedFace({
                          stream: activeStreamRef.current,
                          rawFaceCx: liveRawBox.x + liveRawBox.width * 0.5,
                          rawFaceCy: liveRawBox.y + liveRawBox.height * 0.5,
                          desiredZoom: confirmAutoZoomState.zoom,
                          nowMs: now,
                        });
                      }
                      cachedConfirmFaceBox = computeOwnerFaceBoxMetrics(
                        primaryLm,
                        activeVideo.videoWidth,
                        activeVideo.videoHeight,
                        cw,
                        ch,
                      );
                      cachedConfirmExtraFaceBoxes = anchoredSelection.extraFaces
                        .map((lm) =>
                          computeOwnerFaceBoxMetrics(
                            lm,
                            activeVideo.videoWidth,
                            activeVideo.videoHeight,
                            cw,
                            ch,
                          ),
                        )
                        .filter((b): b is OwnerFaceBoxMetrics => b !== null);

                      if (effCount > 1) {
                        cachedConfirmOwnerVerified = false;
                      } else if (
                        !verifiedPayload.biometricTemplate ||
                        verifiedPayload.biometricTemplate.masterEmbedding.length === 0
                      ) {
                        cachedConfirmOwnerVerified = true;
                      } else if (
                        !confirmEmbedInFlight &&
                        (confirmFaceCycle === 1 ||
                          confirmFaceCycle % 5 === 0 ||
                          !cachedConfirmOwnerVerified)
                      ) {
                        if (!confirmSnapCanvas) {
                          confirmSnapCanvas = document.createElement('canvas');
                        }
                        const snapCanvas = captureCanonicalFaceSnapshot(
                          activeVideo,
                          liveRawBox,
                          confirmSnapCanvas,
                          primaryLm,
                        );
                        if (snapCanvas) {
                          const snapLm = primaryLm.map((p) => ({ x: p.x, y: p.y, z: p.z }));
                          const snapEffCount = effCount;
                          const snapW = activeVideo.videoWidth || 1280;
                          const snapH = activeVideo.videoHeight || 720;
                          const snapTemplate = verifiedPayload.biometricTemplate;
                          confirmEmbedInFlight = true;
                          void extractCanonicalFaceDescriptor(snapCanvas)
                            .then((extracted) => {
                              if (!active || !verifiedModalPayloadRef.current || !extracted.embedding) {
                                return;
                              }
                              const livePose = evaluateLivenessAndPose(
                                snapLm,
                                null,
                                snapEffCount,
                              );
                              const rollDeg = computeEyeRollAngleDeg(snapLm, snapW, snapH);
                              const probeRatios = extractGeometricAnthropometricRatios(snapLm);
                              const ownerCheck = verifyOwnerFace1to1({
                                probeVector: extracted.embedding,
                                probeEngine: BIOMETRIC_ENGINE_ID,
                                yawDeg: -livePose.yawDeg,
                                pitchDeg: livePose.pitchDeg,
                                rollDeg,
                                probeRatios,
                                ownerTemplate: snapTemplate,
                              });
                              if (ownerCheck.hasTemplate) {
                                cachedConfirmOwnerVerified = ownerCheck.matched;
                              }
                            })
                            .catch(() => {})
                            .finally(() => {
                              confirmEmbedInFlight = false;
                            });
                        }
                      }
                    }
                    const nextConfirmFarSearch = confirmFarPyramidScanner.isFarSearchActive();
                    if (nextConfirmFarSearch !== lastConfirmFarSearchHud) {
                      lastConfirmFarSearchHud = nextConfirmFarSearch;
                      setConfirmFarSearchHud(nextConfirmFarSearch);
                    }
                  } catch {
                    // Keep loop resilient across transient MediaPipe frame errors
                  }
                }
              }

              smoothedConfirmFaceBox = smoothOwnerFaceBoxMetrics(
                smoothedConfirmFaceBox,
                cachedConfirmFaceBox,
                dt,
              );

              const drawLiveConfirmOverlay = (activeHandEval: OwnerBoundHandEvaluation | null) => {
                if (!cCanvas) return;
                if (cCanvas.width !== cw || cCanvas.height !== ch) {
                  cCanvas.width = cw;
                  cCanvas.height = ch;
                }
                const cCtx = cCanvas.getContext('2d');
                if (!cCtx) return;
                cCtx.clearRect(0, 0, cw, ch);
                drawOwnerBiometricOverlayOnCanvas(cCtx, cw, ch, {
                  ownerName: verifiedPayload.patient.fullName,
                  faceBox: smoothedConfirmFaceBox,
                  extraFaceBoxes: cachedConfirmExtraFaceBoxes,
                  ownerFaceVerified: cachedConfirmOwnerVerified,
                  faceCount: cachedConfirmFaceCount,
                  handEval: activeHandEval,
                  stageZoom: confirmAutoZoomState.zoom,
                });
              };

              if (speechBlocked) {
                // Speech-First Relay Lock: hold 4.0s gesture timer at 0% until welcome voice
                // completes (or 2500ms stall timeout fires), while STILL rendering the 60FPS live face box!
                gestureHoldMs = 0;
                backGestureHoldMs = 0;
                lastAnyHandRaisedAt = -Infinity;
                latestAnyHandUp = false;
                persistedBackLeftUp = false;
                persistedBackRightUp = false;
                cachedConfirmHandEval = null;
                if (lastReportedHolding) {
                  lastReportedHolding = false;
                  setTwoHandProgress(0);
                }
                if (lastReportedDetected) {
                  lastReportedDetected = false;
                  setTwoHandDetected(false);
                }
                setLeftHandUpState((prev) => (prev ? false : prev));
                setRightHandUpState((prev) => (prev ? false : prev));

                const zeroSecStr = `0.0 / ${(VERIFIED_HAND_HOLD_MS / 1000).toFixed(0)}.0 วิ (0%)`;
                if (confirmProgressFillRef.current) {
                  confirmProgressFillRef.current.style.transform = 'scaleX(0)';
                }
                if (confirmBtnFillRef.current) {
                  confirmBtnFillRef.current.style.transform = 'scaleX(0)';
                }
                if (confirmBackBtnFillRef.current) {
                  confirmBackBtnFillRef.current.style.transform = 'scaleX(0)';
                }
                if (confirmBackBtnPctRef.current && confirmBackBtnPctRef.current.textContent !== '') {
                  confirmBackBtnPctRef.current.textContent = '';
                }
                if (
                  confirmProgressTextRef.current &&
                  confirmProgressTextRef.current.textContent !== zeroSecStr
                ) {
                  confirmProgressTextRef.current.textContent = zeroSecStr;
                }
                drawLiveConfirmOverlay(null);

                // Lightly sense early hand raises (~8Hz) purely to remind user to wait for speech
                if (
                  activeVideo &&
                  activeVideo.readyState >= 2 &&
                  activeVideo.videoWidth > 0 &&
                  (handLandmarker || poseLandmarker || Boolean(edgeTelemetryRef.current?.hand_status)) &&
                  now - lastGestureInferenceAt >= 120
                ) {
                  lastGestureInferenceAt = now;
                  const edgeHands = edgeTelemetryRef.current?.hand_status;
                  let detectedEarlyHands: NormalizedLandmark[][] = [];
                  let detectedEarlyPose: NormalizedLandmark[] | null = null;
                  if (handLandmarker || poseLandmarker) {
                    try {
                      if (!gestureOffscreenCanvas) {
                        gestureOffscreenCanvas = document.createElement('canvas');
                      }
                      const offW = 480;
                      const offH = Math.max(
                        270,
                        Math.round(offW * ((activeVideo.videoHeight || 720) / (activeVideo.videoWidth || 1280))),
                      );
                      if (
                        gestureOffscreenCanvas.width !== offW ||
                        gestureOffscreenCanvas.height !== offH
                      ) {
                        gestureOffscreenCanvas.width = offW;
                        gestureOffscreenCanvas.height = offH;
                      }
                      const offCtx = gestureOffscreenCanvas.getContext('2d', { alpha: false });
                      const earlyRoi = computeConfirmGestureAutoZoomRoi(confirmAutoZoomState);
                      if (offCtx) {
                        if (earlyRoi) {
                          offCtx.drawImage(
                            activeVideo,
                            earlyRoi.x * activeVideo.videoWidth,
                            earlyRoi.y * activeVideo.videoHeight,
                            earlyRoi.w * activeVideo.videoWidth,
                            earlyRoi.h * activeVideo.videoHeight,
                            0,
                            0,
                            offW,
                            offH,
                          );
                        } else {
                          offCtx.drawImage(activeVideo, 0, 0, offW, offH);
                        }
                      }
                      const earlySource = offCtx ? gestureOffscreenCanvas : activeVideo;
                      const appliedEarlyRoi = offCtx ? earlyRoi : null;
                      if (handLandmarker) {
                        const handRes = handLandmarker.detectForVideo(
                          earlySource,
                          getNextMonotonicHandDetectTs(now),
                        );
                        detectedEarlyHands = (handRes.landmarks ?? []).map((hand) =>
                          mapRoiLandmarksToFullFrame(hand, appliedEarlyRoi),
                        );
                      }
                      if (poseLandmarker && detectedEarlyHands.length < 2) {
                        const poseRes = poseLandmarker.detectForVideo(
                          earlySource,
                          getNextMonotonicPoseDetectTs(now),
                        );
                        const firstPose = poseRes.landmarks?.[0] ?? null;
                        detectedEarlyPose = firstPose
                          ? mapRoiLandmarksToFullFrame(firstPose, appliedEarlyRoi)
                          : null;
                      }
                    } catch {
                      // Ignore transient MediaPipe frame errors while locked for speech
                    }
                  }
                  const earlyStrict = evaluateStrictTwoHandsForStartModal(
                    detectedEarlyHands,
                    detectedEarlyPose,
                  );
                  const earlyRaised = Boolean(
                    edgeHands?.left_raised ||
                      edgeHands?.right_raised ||
                      earlyStrict.leftUp ||
                      earlyStrict.rightUp,
                  );
                  setRaisedDuringSpeech((prev) => (prev === earlyRaised ? prev : earlyRaised));
                }
                return;
              }

              if (
                activeVideo &&
                activeVideo.readyState >= 2 &&
                activeVideo.videoWidth > 0 &&
                (landmarker || handLandmarker || poseLandmarker)
              ) {
                let latestLeftUp = false;
                let latestRightUp = false;

                // 2. Dual-Detector Hand + Pose Wrist inference (~25Hz max, >=40ms apart) on live activeVideo
                if (
                  now - lastGestureInferenceAt >= 40 &&
                  (activeVideo.currentTime !== lastGestureVideoTime ||
                    now - lastGestureInferenceAt >= 65)
                ) {
                  lastGestureVideoTime = activeVideo.currentTime;
                  lastGestureInferenceAt = now;

                  if (!gestureOffscreenCanvas) {
                    gestureOffscreenCanvas = document.createElement('canvas');
                  }
                  const offW = 480;
                  const offH = Math.max(
                    270,
                    Math.round(offW * ((activeVideo.videoHeight || 720) / (activeVideo.videoWidth || 1280))),
                  );
                  if (
                    gestureOffscreenCanvas.width !== offW ||
                    gestureOffscreenCanvas.height !== offH
                  ) {
                    gestureOffscreenCanvas.width = offW;
                    gestureOffscreenCanvas.height = offH;
                  }
                  const offCtx = gestureOffscreenCanvas.getContext('2d', { alpha: false });
                  const gestureRoi = computeConfirmGestureAutoZoomRoi(confirmAutoZoomState);
                  if (offCtx) {
                    if (gestureRoi) {
                      offCtx.drawImage(
                        activeVideo,
                        gestureRoi.x * activeVideo.videoWidth,
                        gestureRoi.y * activeVideo.videoHeight,
                        gestureRoi.w * activeVideo.videoWidth,
                        gestureRoi.h * activeVideo.videoHeight,
                        0,
                        0,
                        offW,
                        offH,
                      );
                    } else {
                      offCtx.drawImage(activeVideo, 0, 0, offW, offH);
                    }
                  }
                  const inferenceSource = offCtx ? gestureOffscreenCanvas : activeVideo;
                  const appliedGestureRoi = offCtx ? gestureRoi : null;

                  let detectedHands: NormalizedLandmark[][] = [];
                  let detectedPose: NormalizedLandmark[] | null = null;
                  let detectedPoseCount = 0;
                  if (handLandmarker) {
                    try {
                      const handTs = getNextMonotonicHandDetectTs(now);
                      const handRes = handLandmarker.detectForVideo(inferenceSource, handTs);
                      detectedHands = (handRes.landmarks ?? []).map((hand) =>
                        mapRoiLandmarksToFullFrame(hand, appliedGestureRoi),
                      );
                    } catch {
                      // Keep gesture loop running across transient MediaPipe frame errors
                    }
                  }
                  // Run PoseLandmarker across the FULL uncropped camera frame (numPoses: 3)
                  // even when >= 2 hands are detected, so background spectators always trigger MULTI_PERSON
                  // and foreground hand-to-pose wrist attachment stays synchronized.
                  if (poseLandmarker && now - lastPoseFallbackAt >= 110) {
                    lastPoseFallbackAt = now;
                    try {
                      let poseSource: HTMLVideoElement | HTMLCanvasElement = inferenceSource;
                      if (appliedGestureRoi) {
                        if (!confirmFullPoseCanvas) {
                          confirmFullPoseCanvas = document.createElement('canvas');
                        }
                        const fullW = 384;
                        const fullH = Math.max(
                          216,
                          Math.round(
                            fullW * ((activeVideo.videoHeight || 720) / (activeVideo.videoWidth || 1280)),
                          ),
                        );
                        if (
                          confirmFullPoseCanvas.width !== fullW ||
                          confirmFullPoseCanvas.height !== fullH
                        ) {
                          confirmFullPoseCanvas.width = fullW;
                          confirmFullPoseCanvas.height = fullH;
                        }
                        const fullPoseCtx = confirmFullPoseCanvas.getContext('2d', {
                          alpha: false,
                        });
                        if (fullPoseCtx) {
                          fullPoseCtx.drawImage(activeVideo, 0, 0, fullW, fullH);
                          poseSource = confirmFullPoseCanvas;
                        } else {
                          poseSource = activeVideo;
                        }
                      }
                      const poseTs = getNextMonotonicPoseDetectTs(now);
                      const poseRes = poseLandmarker.detectForVideo(poseSource, poseTs);
                      const allPoses = poseRes.landmarks ?? [];
                      cachedConfirmPoseCount = allPoses.length;
                      let selectedPose = allPoses[0] ?? null;
                      if (allPoses.length > 0 && cachedConfirmFaceBox) {
                        const poseLayout = computeObjectCoverLayout(
                          activeVideo.videoWidth,
                          activeVideo.videoHeight,
                          cw,
                          ch,
                        );
                        selectedPose =
                          allPoses.find((p) =>
                            isPoseSkeletonLinkedToOwnerFace(p, cachedConfirmFaceBox, poseLayout),
                          ) ??
                          allPoses[0] ??
                          null;
                      }
                      cachedConfirmPose = selectedPose;
                      cachedConfirmPoseAt = now;
                    } catch {
                      cachedConfirmPose = null;
                      cachedConfirmPoseCount = 0;
                    }
                  }
                  if (now - cachedConfirmPoseAt > 350) {
                    cachedConfirmPose = null;
                    cachedConfirmPoseCount = 0;
                  }
                  detectedPose = cachedConfirmPose;
                  detectedPoseCount = cachedConfirmPoseCount;

                  const handEval = evaluateOwnerBoundKinematicHands({
                    ownerFaceVerified: cachedConfirmOwnerVerified,
                    ownerFaceBox: cachedConfirmFaceBox,
                    faceCount: cachedConfirmFaceCount,
                    ownerName: verifiedPayload.patient.fullName,
                    hands: detectedHands,
                    pose: detectedPose,
                    poseCount: detectedPoseCount,
                    videoW: activeVideo.videoWidth,
                    videoH: activeVideo.videoHeight,
                    canvasW: cw,
                    canvasH: ch,
                    strictHandScaleAndPoseAttachment: true,
                  });
                  cachedConfirmHandEval = handEval;

                  const isGuardBlocked =
                    handEval.status === 'IMPOSTOR_FACE' ||
                    handEval.status === 'NO_OWNER_FACE' ||
                    handEval.status === 'MULTI_PERSON' ||
                    handEval.status === 'INTRUDER_HAND';

                  if (isGuardBlocked) {
                    latestLeftUp = false;
                    latestRightUp = false;
                    latestAnyHandUp = false;
                    persistedBackLeftUp = false;
                    persistedBackRightUp = false;
                    gestureHoldMs = 0;
                    backGestureHoldMs = 0;
                    lastAnyHandRaisedAt = -Infinity;
                    const activeLangNow = langRef.current;
                    const alertStr =
                      activeLangNow === 'en'
                        ? handEval.alertBannerEn ?? handEval.alertBannerTh ?? ''
                        : activeLangNow === 'cn'
                          ? handEval.alertBannerCn ?? handEval.alertBannerTh ?? ''
                          : handEval.alertBannerTh ?? '';
                    const guardKey = `${handEval.status}:${alertStr}`;
                    if (lastOwnerGuardKey !== guardKey) {
                      lastOwnerGuardKey = guardKey;
                      setOwnerGuardBanner(
                        alertStr ? { status: handEval.status, text: alertStr } : null,
                      );
                    }
                  } else {
                    if (lastOwnerGuardKey !== '') {
                      lastOwnerGuardKey = '';
                      setOwnerGuardBanner(null);
                    }
                    latestLeftUp = handEval.leftUp;
                    latestRightUp = handEval.rightUp;
                    // Elderly single-hand support: ANY owner-bound hand (left OR right OR both) confirms Start Training
                    latestAnyHandUp = handEval.leftUp || handEval.rightUp;
                    persistedBackLeftUp = handEval.leftUp;
                    persistedBackRightUp = handEval.rightUp;
                  }

                  setLeftHandUpState((prev) => (prev === latestLeftUp ? prev : latestLeftUp));
                  setRightHandUpState((prev) => (prev === latestRightUp ? prev : latestRightUp));
                }

                // 3. Draw 60FPS Live Face Box + Biometric Tether HUD on EVERY animation frame
                drawLiveConfirmOverlay(cachedConfirmHandEval);

                const isLockedByOwnerSecurity = lastOwnerGuardKey !== '';
                const holdStep = stepVerifiedHandHold({
                  bothHandsNow: latestAnyHandUp && !isLockedByOwnerSecurity,
                  speechBlocked: speechBlocked || isLockedByOwnerSecurity,
                  nowMs: now,
                  dtMs: dt,
                  lastRaisedAtMs: isLockedByOwnerSecurity ? -Infinity : lastAnyHandRaisedAt,
                  holdMs: isLockedByOwnerSecurity ? 0 : gestureHoldMs,
                });
                lastAnyHandRaisedAt = holdStep.lastRaisedAtMs;
                gestureHoldMs = holdStep.holdMs;
                const nextProgress = holdStep.progress;

                // Zero-reflow 60-120Hz GPU compositor updates (scaleX + synchronized text labels)
                const scaleCss = `scaleX(${nextProgress.toFixed(4)})`;
                const heldSecStr = (gestureHoldMs / 1000).toFixed(1);
                const remainSecStr = Math.max(0, (VERIFIED_HAND_HOLD_MS - gestureHoldMs) / 1000).toFixed(1);
                const pctInt = Math.round(nextProgress * 100);

                if (confirmProgressFillRef.current) {
                  confirmProgressFillRef.current.style.transform = scaleCss;
                }
                if (confirmBtnFillRef.current) {
                  confirmBtnFillRef.current.style.transform = scaleCss;
                }
                const totalSecStr = (VERIFIED_HAND_HOLD_MS / 1000).toFixed(1);
                if (confirmProgressTextRef.current) {
                  confirmProgressTextRef.current.textContent = `${heldSecStr} / ${totalSecStr} วิ (${pctInt}%)`;
                }
                if (holdStep.detected && confirmPillLabelRef.current) {
                  const activeLangNow = langRef.current;
                  confirmPillLabelRef.current.textContent =
                    activeLangNow === 'en'
                      ? `Hand detected! Hold ${heldSecStr}/${totalSecStr}s (${pctInt}%)`
                      : activeLangNow === 'cn'
                        ? `已检测到举手！保持 ${heldSecStr}/${totalSecStr} 秒 (${pctInt}%)`
                        : `ตรวจพบการยกมือแล้ว! ค้างไว้ ${heldSecStr}/${totalSecStr} วิ (${pctInt}%)`;
                }
                if (nextProgress > 0 && confirmBtnLabelRef.current) {
                  const activeLangNow = langRef.current;
                  confirmBtnLabelRef.current.textContent =
                    activeLangNow === 'en'
                      ? `Confirming start... ${heldSecStr}/${totalSecStr}s (${remainSecStr}s left)`
                      : activeLangNow === 'cn'
                        ? `正在加载确认... ${heldSecStr}/${totalSecStr} 秒（剩余 ${remainSecStr} 秒）`
                        : `กำลังโหลดยืนยัน... ${heldSecStr}/${totalSecStr} วิ (เหลือ ${remainSecStr} วิ)`;
                }

                if (holdStep.detected !== lastReportedDetected) {
                  lastReportedDetected = holdStep.detected;
                  setTwoHandDetected(holdStep.detected);
                }
                const nowHolding = nextProgress > 0;
                if (nowHolding !== lastReportedHolding) {
                  lastReportedHolding = nowHolding;
                  setTwoHandProgress(nowHolding ? 0.01 : 0);
                }

                if (holdStep.confirmed && !gestureTriggered) {
                  gestureTriggered = true;
                  shouldContinueLoop = false;
                  active = false;
                  stopMediaAndDetectors();
                  proceedToExerciseSession(verifiedPayload);
                  return;
                }

                // Keep single-hand Start conflict-free: do not trigger auto-Back while single-hand Start is active
                // (users can always tap the large Back button cleanly without getting kicked back when lifting their only working arm).
                const backStep = stepVerifiedBackHandHold({
                  leftUp: persistedBackLeftUp && !isLockedByOwnerSecurity,
                  rightUp: persistedBackRightUp && !isLockedByOwnerSecurity,
                  targetSide: verifiedBackHandSideRef.current,
                  blocked: true,
                  dtMs: dt,
                  holdMs: backGestureHoldMs,
                });
                backGestureHoldMs = backStep.holdMs;
                if (confirmBackBtnFillRef.current) {
                  confirmBackBtnFillRef.current.style.transform = `scaleX(${backStep.progress.toFixed(4)})`;
                }
                if (confirmBackBtnPctRef.current) {
                  const nextPctText =
                    backStep.progress > 0 ? ` ${Math.round(backStep.progress * 100)}%` : '';
                  if (confirmBackBtnPctRef.current.textContent !== nextPctText) {
                    confirmBackBtnPctRef.current.textContent = nextPctText;
                  }
                }
                if (backStep.confirmed && !gestureTriggered) {
                  gestureTriggered = true;
                  backGestureHoldMs = 0;
                  persistedBackLeftUp = false;
                  persistedBackRightUp = false;
                  handleBackFromVerifiedModalRef.current();
                  return;
                }
              } else {
                drawLiveConfirmOverlay(cachedConfirmHandEval);
              }
              return;
            }

            if (lastConfirmedPatientId !== null) {
              lastConfirmedPatientId = null;
              backGestureHoldMs = 0;
              persistedBackLeftUp = false;
              persistedBackRightUp = false;
              confirmOwnerRawFaceBox = null;
              confirmOwnerLastSeenAt = 0;
              confirmAutoZoom.reset();
              confirmFarPyramidScanner.reset();
              lastConfirmZoomHudDisplay = 1;
              lastConfirmFarSearchHud = false;
              setConfirmAutoZoomHudFactor(1);
              setConfirmFarSearchHud(false);
            }

            if (!videoRef.current) return;
            if (videoRef.current.readyState >= 2 && videoRef.current.videoWidth > 0 && videoRef.current.videoHeight > 0) {
              const now = performance.now();
              profilerRef.current.recordFirstVideoFrame(now);
              if (firstFrameWallMs === 0) {
                firstFrameWallMs = now;
              }
              const visualDtMs = lastVisualRafAt > 0 ? Math.min(100, Math.max(4, now - lastVisualRafAt)) : 16.67;
              lastVisualRafAt = now;

              // 60FPS Rust WASM v8.0 Auto-Zoom Stage Controller (smoothly zooms distant faces up to 3.8x)
              lastAutoZoomState = rustAutoZoom.step({
                hasFace: Boolean(lastRawFaceBoxForZoom),
                faceCx: lastRawFaceBoxForZoom
                  ? lastRawFaceBoxForZoom.x + lastRawFaceBoxForZoom.width * 0.5
                  : 0.5,
                faceCy: lastRawFaceBoxForZoom
                  ? lastRawFaceBoxForZoom.y + lastRawFaceBoxForZoom.height * 0.5
                  : 0.5,
                faceW: lastRawFaceBoxForZoom?.width ?? 0,
                faceH: lastRawFaceBoxForZoom?.height ?? 0,
                dtMs: visualDtMs,
                targetFaceH: KIOSK_AUTO_ZOOM_TARGET_FACE_H,
                maxZoom: KIOSK_AUTO_ZOOM_MAX_FACTOR,
              });
              const zoomStageEl = autoZoomStageRef.current;
              if (zoomStageEl && videoRef.current) {
                const { width: vwZ, height: vhZ } = getUprightVideoDimensions(
                  videoRef.current.videoWidth,
                  videoRef.current.videoHeight,
                  rotationDegRef.current,
                );
                const cwZ = videoRef.current.clientWidth;
                const chZ = videoRef.current.clientHeight;
                const z = lastAutoZoomState.zoom;
                if (z > 1.005 && cwZ > 0 && chZ > 0 && vwZ > 0 && vhZ > 0) {
                  const coverScaleZ = Math.max(cwZ / vwZ, chZ / vhZ);
                  const rWZ = vwZ * coverScaleZ;
                  const rHZ = vhZ * coverScaleZ;
                  const oxZ = (rWZ - cwZ) * 0.5;
                  const oyZ = (rHZ - chZ) * 0.5;
                  const visCx =
                    (mirroredRef.current ? 1 - lastAutoZoomState.panCx : lastAutoZoomState.panCx) *
                      rWZ -
                    oxZ;
                  const visCy = lastAutoZoomState.panCy * rHZ - oyZ;
                  currentZoomTx = Math.max(cwZ * (1 - z), Math.min(0, cwZ * 0.5 - visCx * z));
                  currentZoomTy = Math.max(chZ * (1 - z), Math.min(0, chZ * 0.5 - visCy * z));
                  currentZoomScale = z;
                  zoomStageEl.style.transform = `translate3d(${currentZoomTx.toFixed(1)}px, ${currentZoomTy.toFixed(1)}px, 0) scale(${z.toFixed(4)})`;
                } else {
                  currentZoomTx = 0;
                  currentZoomTy = 0;
                  currentZoomScale = 1;
                  zoomStageEl.style.transform = 'translate3d(0px, 0px, 0) scale(1)';
                }
                const displayZ = z >= 1.15 ? Number(z.toFixed(1)) : 1;
                if (Math.abs(displayZ - lastZoomHudDisplay) >= 0.1) {
                  lastZoomHudDisplay = displayZ;
                  setAutoZoomHudFactor(displayZ);
                }
              }

              // Lightweight 30FPS GPU-composited targeting frame renderer (matches camera cadence & avoids 60Hz HiDPI fill lag)
              const drawSmoothBiometricOverlay = (frameNow: number, dtMs: number) => {
                if (!targetVisualBox || lastVisualCw <= 0 || lastVisualCh <= 0) {
                  return;
                }
                if (frameNow - lastOverlayDrawAt < KIOSK_OVERLAY_MIN_INTERVAL_MS) {
                  return;
                }
                lastOverlayDrawAt = frameNow;
                const drawStartMs = performance.now();
                smoothedVisualBox = smoothBiometricBox(smoothedVisualBox, targetVisualBox, dtMs);

                const b = smoothedVisualBox;
                const cw = lastVisualCw;
                const ch = lastVisualCh;

                const clampedLeft = Math.max(4, Math.min(cw - 24, b.left));
                const clampedTop = Math.max(4, Math.min(ch - 24, b.top));
                const clampedW = Math.max(24, Math.min(cw - clampedLeft - 4, b.width));
                const clampedH = Math.max(24, Math.min(ch - clampedTop - 4, b.height));

                // GPU-only translate3d positioning for floating status pill below face box (mapped through Auto-Zoom stage!)
                if (hudBoxElRef.current && hudBoxMounted) {
                  const zoomedCx = (clampedLeft + clampedW * 0.5) * currentZoomScale + currentZoomTx;
                  const zoomedBottom = (clampedTop + clampedH) * currentZoomScale + currentZoomTy;
                  const pillAnchorX = Math.max(90, Math.min(cw - 90, zoomedCx));
                  const pillAnchorY = Math.max(54, Math.min(ch - 68, zoomedBottom + 10));
                  hudBoxElRef.current.style.transform = `translate3d(${pillAnchorX.toFixed(1)}px, ${pillAnchorY.toFixed(1)}px, 0)`;
                }

                const mCanvas = faceMeshCanvasRef.current;
                if (!mCanvas) return;
                const dpr = 1;
                const targetW = Math.round(cw * dpr);
                const targetH = Math.round(ch * dpr);
                if (mCanvas.width !== targetW || mCanvas.height !== targetH) {
                  mCanvas.width = targetW;
                  mCanvas.height = targetH;
                }
                const mCtx = mCanvas.getContext('2d');
                if (!mCtx) return;

                mCtx.save();
                mCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
                mCtx.clearRect(0, 0, cw, ch);

                const overlayBoxColor = lastVisualOverlayColor;
                const strokeHex =
                  overlayBoxColor === 'rose'
                    ? '#f43f5e'
                    : overlayBoxColor === 'emerald'
                      ? '#10b981'
                      : overlayBoxColor === 'blue'
                        ? '#38bdf8'
                        : '#f59e0b';
                const accentHex =
                  overlayBoxColor === 'rose'
                    ? '#fb7185'
                    : overlayBoxColor === 'emerald'
                      ? '#34d399'
                      : overlayBoxColor === 'blue'
                        ? '#60a5fa'
                        : '#22d3ee';

                const boxRadius = Math.min(18, clampedW * 0.12, clampedH * 0.12);
                const drawRoundedRectPath = (x: number, y: number, w: number, h: number, r: number) => {
                  mCtx.beginPath();
                  mCtx.moveTo(x + r, y);
                  mCtx.lineTo(x + w - r, y);
                  mCtx.quadraticCurveTo(x + w, y, x + w, y + r);
                  mCtx.lineTo(x + w, y + h - r);
                  mCtx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
                  mCtx.lineTo(x + r, y + h);
                  mCtx.quadraticCurveTo(x, y + h, x, y + h - r);
                  mCtx.lineTo(x, y + r);
                  mCtx.quadraticCurveTo(x, y, x + r, y);
                  mCtx.closePath();
                };

                // 60FPS GPU-composited Apple TrueDepth 3D Mesh + iPhone Face ID Corner Brackets (ZERO ctx.shadowBlur)
                if (targetVisualLandmarks && targetVisualLandmarks.length >= 455) {
                  smoothedVisualLandmarks = smoothFacialLandmarks(
                    smoothedVisualLandmarks,
                    targetVisualLandmarks,
                    dtMs,
                  );
                  if (smoothedVisualLandmarks && smoothedVisualLandmarks.length >= 455) {
                    const vwDraw = videoRef.current?.videoWidth || lastVisualRenderedW || cw;
                    const vhDraw = videoRef.current?.videoHeight || lastVisualRenderedH || ch;
                    drawAppleTrueDepthMeshOverlay({
                      ctx: mCtx,
                      width: cw,
                      height: ch,
                      landmarks3D: smoothedVisualLandmarks,
                      mirrored: mirroredRef.current,
                      videoWidth: vwDraw,
                      videoHeight: vhDraw,
                      tone:
                        overlayBoxColor === 'rose'
                          ? 'spoof'
                          : overlayBoxColor === 'emerald'
                            ? 'verified'
                            : overlayBoxColor === 'amber'
                              ? 'attention'
                              : 'scanning',
                      nowMs: frameNow,
                      showContourLines: true,
                    });
                  }
                }

                // Sleek iPhone Face ID rounded framing brackets + subtle circular pulse halo
                mCtx.save();
                const cornerLen = Math.max(18, Math.min(30, clampedW * 0.16));
                mCtx.globalAlpha = 0.96;
                mCtx.strokeStyle = strokeHex;
                mCtx.lineWidth = 3.2;
                mCtx.lineCap = 'round';
                mCtx.beginPath();
                mCtx.moveTo(clampedLeft, clampedTop + cornerLen);
                mCtx.lineTo(clampedLeft, clampedTop + boxRadius * 0.65);
                mCtx.quadraticCurveTo(clampedLeft, clampedTop, clampedLeft + boxRadius * 0.65, clampedTop);
                mCtx.lineTo(clampedLeft + cornerLen, clampedTop);
                mCtx.moveTo(clampedLeft + clampedW - cornerLen, clampedTop);
                mCtx.lineTo(clampedLeft + clampedW - boxRadius * 0.65, clampedTop);
                mCtx.quadraticCurveTo(clampedLeft + clampedW, clampedTop, clampedLeft + clampedW, clampedTop + boxRadius * 0.65);
                mCtx.lineTo(clampedLeft + clampedW, clampedTop + cornerLen);
                mCtx.moveTo(clampedLeft, clampedTop + clampedH - cornerLen);
                mCtx.lineTo(clampedLeft, clampedTop + clampedH - boxRadius * 0.65);
                mCtx.quadraticCurveTo(clampedLeft, clampedTop + clampedH, clampedLeft + boxRadius * 0.65, clampedTop + clampedH);
                mCtx.lineTo(clampedLeft + cornerLen, clampedTop + clampedH);
                mCtx.moveTo(clampedLeft + clampedW - cornerLen, clampedTop + clampedH);
                mCtx.lineTo(clampedLeft + clampedW - boxRadius * 0.65, clampedTop + clampedH);
                mCtx.quadraticCurveTo(clampedLeft + clampedW, clampedTop + clampedH, clampedLeft + clampedW, clampedTop + clampedH - boxRadius * 0.65);
                mCtx.lineTo(clampedLeft + clampedW, clampedTop + clampedH - cornerLen);
                mCtx.stroke();

                // Subtle Apple Face ID radial ring around face center
                const faceCenterX = clampedLeft + clampedW * 0.5;
                const faceCenterY = clampedTop + clampedH * 0.48;
                const haloR = Math.max(clampedW, clampedH) * 0.58;
                const pulsePhase = 0.5 + 0.5 * Math.sin((frameNow / 450) % (Math.PI * 2));
                mCtx.beginPath();
                mCtx.arc(faceCenterX, faceCenterY, haloR, 0, Math.PI * 2);
                mCtx.globalAlpha = 0.14 + pulsePhase * 0.14;
                mCtx.strokeStyle = accentHex;
                mCtx.lineWidth = 1.6;
                mCtx.stroke();
                mCtx.restore();
                mCtx.restore();
                profilerRef.current.recordOverlayDraw(frameNow, performance.now() - drawStartMs);
              };

              // Always render the lightweight 60FPS tracking overlay without waiting for AI inference
              drawSmoothBiometricOverlay(now, visualDtMs);

              // Strict Async Inference Mutex + 190ms Throttle (~5 inferences/sec):
              // Never run synchronous full-resolution detection every RAF frame and never allow overlapping calls!
              const currentVideoTime = videoRef.current.currentTime;
              const isStaleVideoFrame = hasVideoFrameCallbackApi
                ? !hasFreshVideoFrame && now - lastProcessedWallMs < KIOSK_INFERENCE_INTERVAL_MS
                : currentVideoTime === lastProcessedVideoTime && now - lastProcessedWallMs < KIOSK_INFERENCE_INTERVAL_MS;
              // Keep lightweight 320px MediaPipe landmark tracking running smoothly (~15Hz) even while
              // an async neural embedding + server verify HTTP call is in flight — never freeze tracking!
              const trackingMinIntervalMs = asyncMatchInFlight ? 85 : 65;
              if (
                isInferringRef.current ||
                verifyingLockRef.current ||
                isStaleVideoFrame ||
                now - lastInferenceDispatchAt < trackingMinIntervalMs
              ) {
                return;
              }

              hasFreshVideoFrame = false;
              lastProcessedVideoTime = currentVideoTime;
              lastProcessedWallMs = now;
              lastInferenceDispatchAt = now;
              isInferringRef.current = true;

              const snapVideoEl = videoRef.current;
              const curRotationDeg = rotationDegRef.current;
              if (curRotationDeg !== 0 && !uprightVideoCanvasRef.current) {
                uprightVideoCanvasRef.current = document.createElement('canvas');
              }
              const uprightFrame = prepareUprightVideoSource(
                snapVideoEl,
                curRotationDeg,
                uprightVideoCanvasRef.current,
              );
              const uprightSource = uprightFrame.source;
              const rawVw = uprightFrame.width;
              const rawVh = uprightFrame.height;

              // Downscale uniformly along the long side (320px full-frame fast pass, upgraded to 448px
              // telephoto ROI when Rust Auto-Zoom is active so distant faces stay razor-sharp).
              const useZoomedRoiPass = Boolean(lastAutoZoomState.isZoomActive && lastRawFaceBoxForZoom);
              const { width: detectInputW, height: detectInputH } = computeAspectPreservingDetectSize(
                rawVw,
                rawVh,
                useZoomedRoiPass ? KIOSK_TELEPHOTO_ROI_MAX_LONG_SIDE_PX : KIOSK_DETECT_MAX_LONG_SIDE_PX,
              );
              if (!detectCanvasRef.current) {
                detectCanvasRef.current = document.createElement('canvas');
              }
              const dCanvas = detectCanvasRef.current;
              if (dCanvas.width !== detectInputW || dCanvas.height !== detectInputH) {
                dCanvas.width = detectInputW;
                dCanvas.height = detectInputH;
              }
              const dCtx = dCanvas.getContext('2d', { alpha: false });
              const detectInput: HTMLVideoElement | HTMLCanvasElement = dCtx ? dCanvas : uprightSource;
              // 2-Stage Rust Auto-Zoom ROI Detection: when person is far away, feed the zoomed
              // full-resolution sensor ROI into MediaPipe so 478-pt landmarks stay razor-sharp!
              let activeDetectRoi: NormalizedRoiRect | null = null;
              if (dCtx) {
                if (useZoomedRoiPass) {
                  const padW = Math.min(1, lastAutoZoomState.roiW * 1.18);
                  const padH = Math.min(1, lastAutoZoomState.roiH * 1.18);
                  const rx = Math.max(0, Math.min(1 - padW, lastAutoZoomState.panCx - padW * 0.5));
                  const ry = Math.max(0, Math.min(1 - padH, lastAutoZoomState.panCy - padH * 0.5));
                  activeDetectRoi = { x: rx, y: ry, w: padW, h: padH };
                  dCtx.drawImage(
                    uprightSource,
                    rx * rawVw,
                    ry * rawVh,
                    padW * rawVw,
                    padH * rawVh,
                    0,
                    0,
                    detectInputW,
                    detectInputH,
                  );
                } else {
                  dCtx.drawImage(uprightSource, 0, 0, detectInputW, detectInputH);
                }
              }

              // Yield to a macrotask so RAF returns in <1ms and the compositor paints before MediaPipe runs
              window.setTimeout(() => {
                void (async () => {
                  if (!active || !shouldContinueLoop || verifiedModalPayloadRef.current || !landmarker) {
                    return;
                  }
                  const detectTs = getNextMonotonicVideoDetectTs(now);
                  lastDetectTs = detectTs;
                  const detectStartMs = performance.now();
                  let res = landmarker.detectForVideo(detectInput, detectTs);
                  let usedRoi: NormalizedRoiRect | null = activeDetectRoi;
                  let matchedFarTileIndex: number | null = null;
                  // If zoomed ROI lost the face (sudden step/exit), immediately re-acquire on full frame
                  if (usedRoi && (!res.faceLandmarks || res.faceLandmarks.length === 0) && dCtx) {
                    const fullSz = computeAspectPreservingDetectSize(
                      rawVw,
                      rawVh,
                      KIOSK_DETECT_MAX_LONG_SIDE_PX,
                    );
                    if (dCanvas.width !== fullSz.width || dCanvas.height !== fullSz.height) {
                      dCanvas.width = fullSz.width;
                      dCanvas.height = fullSz.height;
                    }
                    dCtx.drawImage(uprightSource, 0, 0, fullSz.width, fullSz.height);
                    const fullTs = getNextMonotonicVideoDetectTs(performance.now());
                    lastDetectTs = fullTs;
                    res = landmarker.detectForVideo(detectInput, fullTs);
                    usedRoi = null;
                  }

                  // Stage 3 — Long-Range Digital Telephoto Pyramid (2.0m-4.5m):
                  // When standard 320px full-frame sees 0 faces (distant person < 28px wide), sweep
                  // full-sensor 2.0x-3.0x telephoto tiles at 448px so distant faces trigger Auto-Zoom immediately!
                  if ((!res.faceLandmarks || res.faceLandmarks.length === 0) && dCtx) {
                    const { tile, tileIndex } = farPyramidScanner.nextSearchTileOnFullFrameMiss();
                    const tileSz = computeAspectPreservingDetectSize(
                      Math.max(32, Math.round(tile.w * rawVw)),
                      Math.max(32, Math.round(tile.h * rawVh)),
                      KIOSK_TELEPHOTO_ROI_MAX_LONG_SIDE_PX,
                    );
                    if (dCanvas.width !== tileSz.width || dCanvas.height !== tileSz.height) {
                      dCanvas.width = tileSz.width;
                      dCanvas.height = tileSz.height;
                    }
                    dCtx.drawImage(
                      uprightSource,
                      tile.x * rawVw,
                      tile.y * rawVh,
                      tile.w * rawVw,
                      tile.h * rawVh,
                      0,
                      0,
                      tileSz.width,
                      tileSz.height,
                    );
                    const tileTs = getNextMonotonicVideoDetectTs(performance.now());
                    lastDetectTs = tileTs;
                    const tileRes = landmarker.detectForVideo(detectInput, tileTs);
                    if (tileRes.faceLandmarks && tileRes.faceLandmarks.length > 0) {
                      res = tileRes;
                      usedRoi = tile;
                      matchedFarTileIndex = tileIndex;
                    }
                  }
                  const detectMs = performance.now() - detectStartMs;

                  const mappedFaces = (res.faceLandmarks ?? []).map((face) =>
                    mapTileLandmarksToFullFrame(face, usedRoi),
                  );
                  const selection = selectPrimaryFace(mappedFaces);
                  const activeBlendshapes = res.faceBlendshapes?.[0]?.categories;
                  const faceCount = selection.effectiveFaceCount;
                  const landmarks = selection.primaryFace ? [...selection.primaryFace] : [];
                  if (faceCount >= 1) {
                    farPyramidScanner.markFaceFound(matchedFarTileIndex);
                  }
                  const nextFarSearchFlag = farPyramidScanner.isFarSearchActive();
                  if (nextFarSearchFlag !== lastFarSearchHudFlag) {
                    lastFarSearchHudFlag = nextFarSearchFlag;
                    const afTelNow = autoFocusController.getTelemetry();
                    setAutoFocusHud({
                      mode: afTelNow.focusModeApplied,
                      farSearch: nextFarSearchFlag,
                      opticalZoom: afTelNow.opticalZoomApplied,
                    });
                  }

                  const rawLiveness = evaluateLivenessAndPose(landmarks, prevLandmarks, faceCount, wasEyeClosed);
                  if (faceCount === 1 && landmarks.length >= 300) {
                    if (!hasSmoothedPose) {
                      smoothedYawDeg = rawLiveness.yawDeg;
                      smoothedPitchDeg = rawLiveness.pitchDeg;
                      hasSmoothedPose = true;
                    } else {
                      smoothedYawDeg = smoothedYawDeg * 0.45 + rawLiveness.yawDeg * 0.55;
                      smoothedPitchDeg = smoothedPitchDeg * 0.45 + rawLiveness.pitchDeg * 0.55;
                    }
                  } else {
                    hasSmoothedPose = false;
                    smoothedYawDeg = 0;
                    smoothedPitchDeg = 0;
                  }
                  const liveness =
                    faceCount === 1 && landmarks.length >= 300
                      ? {
                          ...rawLiveness,
                          yawDeg: Number(smoothedYawDeg.toFixed(1)),
                          pitchDeg: Number(smoothedPitchDeg.toFixed(1)),
                        }
                      : rawLiveness;
                  const meanEar = (liveness.earLeft + liveness.earRight) / 2;
                  wasEyeClosed = meanEar < 0.21;

                  const faceRatio =
                    landmarks.length > 400 ? Math.abs(landmarks[454].x - landmarks[234].x) : 0;
                  presenceRef.current.update({
                    facePresent: faceCount === 1,
                    faceSizeRatio: faceRatio,
                    timestampMs: now,
                  });

                  if (faceCount !== 1 || landmarks.length < 300) {
                    lastRawFaceBoxForZoom = null;
                    targetVisualBox = null;
                    smoothedVisualBox = null;
                    targetVisualLandmarks = null;
                    smoothedVisualLandmarks = null;
                    clearFaceMeshCanvas();
                    updateReadinessHint(null);
                    if (noFaceSinceRef.current === null) {
                      noFaceSinceRef.current = now;
                    } else if (now - noFaceSinceRef.current >= KIOSK_NO_FACE_GUIDANCE_DELAY_MS) {
                      setShowNoFaceGuidance(true);
                    }
                    unreadyFrameStreak += 1;
                    if (unreadyFrameStreak >= 2 && hudBoxMounted) {
                      hudBoxMounted = false;
                      setHudBox(null);
                    }
                    // Honor 500ms grace buffer before resetting streak on brief dropout/flicker
                    const dropoutRes = stepFastScanStreakWithGrace(
                      streakGraceRef.current,
                      { type: 'dropout', nowMs: now },
                      { requiredStreak: KIOSK_FAST_MATCH_STREAK, graceMs: KIOSK_STREAK_GRACE_MS },
                    );
                    streakGraceRef.current = dropoutRes;
                    if (dropoutRes.didReset) {
                      serverStreakRef.current = { patientId: null, scores: [] };
                      setScanMatchCount(0);
                      setLiveMatchHud(null);
                    }
                    if (lastFaceSeenAt > 0 && now - lastFaceSeenAt >= 1800 && !verifyingLockRef.current) {
                      ambiguousSeenInAttemptRef.current = false;
                      qualityPassedFramesRef.current = 0;
                      profilerRef.current.resetFaceAttempt();
                      setTurningHintPct(null);
                      bioLivenessRef.current.reset();
                      passiveLivenessVerifiedRef.current = false;
                      setPassiveLivenessVerified(false);
                      prevLivenessAnchorsRef.current = null;
                      probeWindowRef.current = [];
                      bioVerifiedUnmatchedStartAt = 0;
                      unmatchedClearFramesRef.current = 0;
                      scanDecisionStartAtRef.current = 0;
                      totalEvaluatedFramesRef.current = 0;
                      serverRejectCountRef.current = 0;
                      isLastVerifyAmbiguous = false;
                      mirrorProbedForCurrentFace = false;
                      wideCropProbedForCurrentFace = false;
                      crossDistanceProbedForCurrentFace = false;
                      preferredDistanceModeRef.current = null;
                      preferredWideCropRef.current = false;
                      farBurstFramesRef.current = [];
                      setBioReport(null);
                      setScanStage('scanning');
                    }
                    return;
                  }

                  lastFaceSeenAt = now;
                  profilerRef.current.markFaceSeen(now);
                  noFaceSinceRef.current = null;
                  setShowNoFaceGuidance(false);

                  const rawBoxForBio = computeBoundingBoxFromLandmarks(landmarks);
                  lastRawFaceBoxForZoom = rawBoxForBio;
                  if (rawBoxForBio && activeStreamRef.current) {
                    const uprightCx = rawBoxForBio.x + rawBoxForBio.width * 0.5;
                    const uprightCy = rawBoxForBio.y + rawBoxForBio.height * 0.5;
                    const rawMeterPt = mapUprightPointToRawVideo(uprightCx, uprightCy, curRotationDeg);
                    const afUpdated = autoFocusController.updateForTrackedFace({
                      stream: activeStreamRef.current,
                      rawFaceCx: rawMeterPt.x,
                      rawFaceCy: rawMeterPt.y,
                      desiredZoom: lastAutoZoomState.zoom,
                      nowMs: now,
                    });
                    if (afUpdated) {
                      const afTelNow = autoFocusController.getTelemetry();
                      setAutoFocusHud({
                        mode: afTelNow.focusModeApplied,
                        farSearch: false,
                        opticalZoom: afTelNow.opticalZoomApplied,
                      });
                    }
                  }
                  if (!exposureSettled) {
                    const elapsedSinceFirstFrame = Math.max(0, now - firstFrameWallMs);
                    if (elapsedSinceFirstFrame >= 120 || elapsedSinceFirstFrame >= KIOSK_MAX_EXPOSURE_SETTLE_MS) {
                      exposureSettled = true;
                      profilerRef.current.recordExposureSettled(
                        Math.min(KIOSK_MAX_EXPOSURE_SETTLE_MS, elapsedSinceFirstFrame),
                      );
                    }
                  }

                  const livenessStartMs = performance.now();
                  const bio = bioLivenessRef.current.update({
                    landmarks3D: landmarks,
                    blendshapes: activeBlendshapes,
                    earLeft: liveness.earLeft,
                    earRight: liveness.earRight,
                    yawDeg: liveness.yawDeg,
                    pitchDeg: liveness.pitchDeg,
                    frameWidth: rawVw,
                    frameHeight: rawVh,
                    faceCrop: null,
                    contextFrame: null,
                    faceBox: rawBoxForBio,
                    timestampMs: now,
                  });
                  const livenessMs = performance.now() - livenessStartMs;

                  profilerRef.current.recordDetectFrame({
                    now,
                    detectMs,
                    roiMs: 0,
                    livenessMs,
                    inputWidth: detectInputW,
                    inputHeight: detectInputH,
                  });
                  prevLandmarks = landmarks;

                  const rustAspect = rawVw > 0 && rawVh > 0 ? rawVw / rawVh : 16 / 9;
                  const rustDepth = analyzeWebcamTrueDepth3D(landmarks, rustAspect);
                  const rustParallax = rustParallaxTracker.pushFrame(
                    landmarks,
                    liveness.yawDeg,
                    liveness.pitchDeg,
                    rustAspect,
                  );
                  if (now - lastRustRgbaAt >= 300 && videoRef.current) {
                    lastRustRgbaAt = now;
                    const rgbaRep = analyzeLiveVideoFaceAntiSpoofWasm(videoRef.current, landmarks);
                    if (rgbaRep?.screenSpoofSuspected) {
                      consecutiveRustScreenSpoof += 1;
                    } else {
                      consecutiveRustScreenSpoof = 0;
                    }
                    lastRustScreenSpoof = consecutiveRustScreenSpoof >= 3;
                    if (rgbaRep && !rgbaRep.screenSpoofSuspected) {
                      rustRppgMonitor.pushSample(rgbaRep.rppgGreenSignal, now);
                    }
                  }
                  const isRustWasmSpoof = Boolean(
                    rustDepth.flatPlaneSuspected ||
                      (rustParallax?.flatHomographySuspected && rustDepth.depthScore01 < 0.35) ||
                      lastRustScreenSpoof,
                  );
                  const rppgLiveVerified = Boolean(
                    rustRppgMonitor.getLatestReport()?.livePulseVerified,
                  );
                  const isFrameSpoof = Boolean(
                    (bio.spoofDetected && !bio.biologicalVerified && !rppgLiveVerified) ||
                      isRustWasmSpoof,
                  );
                  const noseLm = landmarks[1];
                  const jawLm = landmarks[152];
                  const nextLivenessAnchors: PassiveLivenessAnchorsPx | null = rawBoxForBio
                    ? {
                        boxCenterX: (rawBoxForBio.x + rawBoxForBio.width * 0.5) * rawVw,
                        boxCenterY: (rawBoxForBio.y + rawBoxForBio.height * 0.5) * rawVh,
                        ...(noseLm ? { noseX: noseLm.x * rawVw, noseY: noseLm.y * rawVh } : {}),
                        ...(jawLm ? { jawX: jawLm.x * rawVw, jawY: jawLm.y * rawVh } : {}),
                        yawDeg: liveness.yawDeg,
                        pitchDeg: liveness.pitchDeg,
                      }
                    : null;
                  const passiveLiveEval = evaluatePassiveWebcamLiveness({
                    prevAnchors: prevLivenessAnchorsRef.current,
                    nextAnchors: nextLivenessAnchors,
                    bioBiologicalVerified: bio.biologicalVerified,
                    blinkCount: bio.blinkCount,
                    isSpoof: isFrameSpoof,
                    alreadyLiveVerified: passiveLivenessVerifiedRef.current,
                  });
                  prevLivenessAnchorsRef.current = nextLivenessAnchors;
                  if (passiveLiveEval.liveVerified !== passiveLivenessVerifiedRef.current) {
                    passiveLivenessVerifiedRef.current = passiveLiveEval.liveVerified;
                    setPassiveLivenessVerified(passiveLiveEval.liveVerified);
                  }
                  const bioVerifiedNow = !isFrameSpoof && (passiveLiveEval.liveVerified || !bio.spoofDetected);
                  if (bioVerifiedNow) {
                    profilerRef.current.markLivenessVerified(now, 'head_pose');
                  }

                  const bioModeNow = bio.livenessMode ?? '';
                  const bioModeChanged =
                    bioVerifiedNow !== lastBioVerifiedUi ||
                    isFrameSpoof !== lastSpoofUi ||
                    bioModeNow !== lastBioModeUi;
                  if (bioModeChanged || (showCalibHudRef.current && now - lastTelemetryUiSyncAt >= 180)) {
                    lastTelemetryUiSyncAt = now;
                    lastBioVerifiedUi = bioVerifiedNow;
                    lastSpoofUi = isFrameSpoof;
                    lastBioModeUi = bioModeNow;
                    setLivenessInfo(liveness);
                    setBioReport(bio);
                  }
                  if (showCalibHudRef.current && now - lastPerfHudSyncAt >= 250) {
                    lastPerfHudSyncAt = now;
                    const perfSnap = profilerRef.current.getSnapshot(now);
                    setStaffPerfSnapshot(perfSnap);
                    if (typeof window !== 'undefined') {
                      (window as unknown as Record<string, unknown>).__drtechBiometricPerf = perfSnap;
                    }
                  }

                  // Update 60FPS tracking box target immediately (in upright display dimensions)
                  if (rawBoxForBio && videoRef.current) {
                    const vw = rawVw;
                    const vh = rawVh;
                    const cw = videoRef.current.clientWidth || vw;
                    const ch = videoRef.current.clientHeight || vh;
                    const scale = Math.max(cw / vw, ch / vh);
                    const renderedW = vw * scale;
                    const renderedH = vh * scale;
                    const offsetX = (renderedW - cw) / 2;
                    const offsetY = (renderedH - ch) / 2;

                    const leftNorm = mirroredRef.current ? 1 - rawBoxForBio.x - rawBoxForBio.width : rawBoxForBio.x;
                    const pxLeft = leftNorm * renderedW - offsetX;
                    const pxTop = rawBoxForBio.y * renderedH - offsetY;
                    const pxW = rawBoxForBio.width * renderedW;
                    const pxH = rawBoxForBio.height * renderedH;

                    lastVisualRenderedW = renderedW;
                    lastVisualRenderedH = renderedH;
                    lastVisualOffsetX = offsetX;
                    lastVisualOffsetY = offsetY;
                    lastVisualCw = cw;
                    lastVisualCh = ch;
                    lastVisualOverlayColor = isFrameSpoof
                      ? 'rose'
                      : (liveOverlayRef.current?.boxColor ?? 'emerald');
                    targetVisualBox = { left: pxLeft, top: pxTop, width: pxW, height: pxH };
                    targetVisualLandmarks = landmarks;

                    if (!hudBoxMounted) {
                      const xPct = Math.max(0.5, Math.min(94, (pxLeft / cw) * 100));
                      const yPct = Math.max(0.5, Math.min(94, (pxTop / ch) * 100));
                      const wPct = Math.max(4, Math.min(99 - xPct, (pxW / cw) * 100));
                      const hPct = Math.max(4, Math.min(99 - yPct, (pxH / ch) * 100));
                      hudBoxMounted = true;
                      setHudBox({ xPct, yPct, wPct, hPct });
                    }
                  }

                  // Forgiving fast-scan face readiness (extended far-range 4m bounds & multi-angle camera mounts)
                  const faceBoxWidth = rawBoxForBio?.width ?? 0;
                  const faceBoxHeight = rawBoxForBio?.height ?? 0;
                  const minFaceBoxW = lastAutoZoomState.farDistanceMode ? 0.026 : 0.055;
                  const minFaceBoxH = lastAutoZoomState.farDistanceMode ? 0.036 : 0.075;
                  const faceReadyForFastScan =
                    !isFrameSpoof &&
                    faceBoxWidth >= minFaceBoxW &&
                    faceBoxHeight >= minFaceBoxH &&
                    Math.abs(liveness.yawDeg) <= 38 &&
                    Math.abs(liveness.pitchDeg) <= 34;

                  if (!faceReadyForFastScan) {
                    unreadyFrameStreak += 1;
                    if (unreadyFrameStreak >= 4) {
                      updateReadinessHint(
                        resolveKioskReadinessGuidance({
                          isSpoof: isFrameSpoof,
                          isBioVerified: bioVerifiedNow,
                          yawDeg: liveness.yawDeg,
                          pitchDeg: liveness.pitchDeg,
                          inspection: null,
                          blurryFrameStreak: 0,
                          lang: langRef.current,
                        }),
                      );
                    }
                    const dropRes = stepFastScanStreakWithGrace(
                      streakGraceRef.current,
                      { type: 'dropout', nowMs: now, forceReset: isFrameSpoof },
                      { requiredStreak: KIOSK_FAST_MATCH_STREAK, graceMs: KIOSK_STREAK_GRACE_MS },
                    );
                    streakGraceRef.current = dropRes;
                    if (isFrameSpoof || dropRes.didReset) {
                      if (isFrameSpoof) {
                        probeWindowRef.current = [];
                      }
                      serverStreakRef.current = { patientId: null, scores: [] };
                      setScanMatchCount(0);
                      setLiveMatchHud(null);
                    }
                    return;
                  }

                  unreadyFrameStreak = 0;
                  profilerRef.current.markFaceReady(now);
                  if (
                    Math.abs(liveness.yawDeg) <= Math.max(STRICT_LOGIN_MAX_YAW_DEG, 38) &&
                    Math.abs(liveness.pitchDeg) <= Math.max(STRICT_LOGIN_MAX_PITCH_DEG, 34)
                  ) {
                    updateReadinessHint(null);
                  }

                  const isDistinctDecodedFrame =
                    currentVideoTime !== lastEmbeddedVideoTime || now - lastEmbedCheckAt >= KIOSK_INFERENCE_INTERVAL_MS;
                  if (
                    !asyncMatchInFlight &&
                    !verifyingLockRef.current &&
                    Date.now() >= backMatchCooldownUntilRef.current &&
                    exposureSettled &&
                    isDistinctDecodedFrame &&
                    now - lastEmbedCheckAt >= KIOSK_INFERENCE_INTERVAL_MS &&
                    videoRef.current
                  ) {
                    lastEmbeddedVideoTime = currentVideoTime;
                    if (!matchSnapCanvasRef.current) {
                      matchSnapCanvasRef.current = document.createElement('canvas');
                    }
                    const snapBundle = captureCanonicalFaceSnapshotWithMetrics(
                      uprightSource,
                      rawBoxForBio,
                      matchSnapCanvasRef.current,
                      landmarks,
                    );
                    if (snapBundle) {
                      // Rust WASM v10.0 Pillar 29A: Multi-Frame Huber Super-Resolution Burst Fusion
                      // when standing far away (`faceHeightRatio < 0.24` or Auto-Zoom far mode).
                      // Cancels CMOS shot noise & compression jitter across 2-3 aligned far frames!
                      let effectiveSnapCanvas = snapBundle.canvas;
                      let effectiveSnapSharpness = snapBundle.sharpness;
                      let effectiveSnapPatch384 = snapBundle.patch384;
                      const liveFhrForBurst = faceBoxHeight || bio.faceScale || snapBundle.faceHeightRatio || 0.25;
                      const isFarForBurst = Boolean(
                        snapBundle.rgba &&
                          (liveFhrForBurst < 0.24 || lastAutoZoomState.farDistanceMode),
                      );
                      if (isFarForBurst && snapBundle.rgba) {
                        const prevFrames = farBurstFramesRef.current.filter(
                          (item) =>
                            now - item.ts <= 1600 &&
                            item.width === snapBundle.canvas.width &&
                            item.height === snapBundle.canvas.height &&
                            Math.abs(item.fhr - liveFhrForBurst) <= 0.075,
                        );
                        prevFrames.push({
                          rgba: snapBundle.rgba,
                          width: snapBundle.canvas.width,
                          height: snapBundle.canvas.height,
                          fhr: liveFhrForBurst,
                          ts: now,
                        });
                        const recentFarBurst = prevFrames.slice(-3);
                        farBurstFramesRef.current = recentFarBurst;
                        if (recentFarBurst.length >= 2) {
                          const fusedBurst = fuseFarFaceBurstToCanvas(
                            recentFarBurst.map((item) => item.rgba),
                            snapBundle.canvas.width,
                            snapBundle.canvas.height,
                            farBurstCanvasRef.current,
                          );
                          if (fusedBurst) {
                            farBurstCanvasRef.current = fusedBurst.canvas;
                            effectiveSnapCanvas = fusedBurst.canvas;
                            effectiveSnapSharpness = Math.max(snapBundle.sharpness, fusedBurst.sharpness);
                            if (fusedBurst.patch384) {
                              effectiveSnapPatch384 = fusedBurst.patch384;
                            }
                          }
                        }
                      } else if (farBurstFramesRef.current.length > 0) {
                        farBurstFramesRef.current = [];
                      }

                      if (rawBoxForBio && activeStreamRef.current && effectiveSnapSharpness < 14) {
                        const rawMeterPt = mapUprightPointToRawVideo(
                          rawBoxForBio.x + rawBoxForBio.width * 0.5,
                          rawBoxForBio.y + rawBoxForBio.height * 0.5,
                          curRotationDeg,
                        );
                        autoFocusController.updateForTrackedFace({
                          stream: activeStreamRef.current,
                          rawFaceCx: rawMeterPt.x,
                          rawFaceCy: rawMeterPt.y,
                          desiredZoom: lastAutoZoomState.zoom,
                          sharpness: effectiveSnapSharpness,
                          nowMs: now,
                        });
                      }
                      lastEmbedCheckAt = now;
                      const snapLandmarks = landmarks.map((p) => ({ x: p.x, y: p.y, z: p.z }));
                      // Fire-and-forget guarded by asyncMatchInFlight so MediaPipe tracking + overlay stay silky smooth!
                      void runAsyncBiometricMatchStep({
                        snapCanvas: effectiveSnapCanvas,
                        snapSharpness: effectiveSnapSharpness,
                        snapPatch384: effectiveSnapPatch384,
                        snapRawBox: rawBoxForBio ?? null,
                        snapLandmarks,
                        // Skip heavy iris sub-model extraction during fast scanning to eliminate lag & jitter resets
                        snapOcularIris: null,
                        snapIrisMs: 0,
                        snapVideoW: rawVw,
                        snapVideoH: rawVh,
                        snapYawDeg: liveness.yawDeg,
                        snapPitchDeg: liveness.pitchDeg,
                        snapFaceHeightRatio: faceBoxHeight || bio.faceScale,
                        snapBioVerified: bioVerifiedNow,
                        snapBioNonRigidScore: bio.nonRigidScore,
                        snapBioRppgScore: bio.rppgScore,
                        snapBioSpoofScore: bio.spoofScore,
                        snapBioBlinkCount: bio.blinkCount,
                        snapBioIrisLocked: false,
                        snapIsSpoof: isFrameSpoof,
                        snapNow: now,
                      });
                    }
                  }
                })()
                  .catch(() => {
                    // Keep 60FPS loop resilient across transient inference errors
                  })
                  .finally(() => {
                    isInferringRef.current = false;
                  });
              }, 0);
            }
          } catch {
            // Swallow transient MediaPipe / frame errors while async verification manages its own locks
          } finally {
            if (active && shouldContinueLoop) {
              rafId = requestAnimationFrame(loop);
            }
          }
        };

        rafId = requestAnimationFrame(loop);
      } catch (err) {
        if (!active) return;
        setCameraError(err instanceof Error ? err.message : 'ไม่สามารถเปิดกล้องได้');
        setCameraPaused(true);
      }
    }

    startFacePipeline();

    return () => {
      active = false;
      stopMediaAndDetectors();
    };
  }, [
    apiClient,
    cameraPaused,
    isNotFoundStage,
    isSystemErrorStage,
    refreshBiometricLibraryStats,
    scanGeneration,
    selectedCameraId,
    showPinModal,
    staffModalOpen,
  ]);

  const handleCallStaff = async () => {
    try {
      await apiClient.createStaffCall(kioskId, 'ผู้ป่วยกดเรียกเจ้าหน้าที่จากหน้าตู้ Kiosk');
      showToast(c.staffCalledToast);
      if (!voiceMutedRef.current) {
        speakNaturalKioskStep({
          text: getKioskStepVoiceScript('face_login_staff_called', langRef.current),
          lang: langRef.current,
          audioRef: modalAudioRef,
        });
      }
    } catch {
      showToast('ไม่สามารถส่งคำขอเรียกเจ้าหน้าที่ได้ กรุณาลองใหม่อีกครั้ง');
    }
  };

  const handlePinSubmit = async (digits: string) => {
    setPinSubmitting(true);
    setPinError(null);
    try {
      const normalized = digits.trim();
      const pinRes = await apiClient.verifyKioskPinLogin(normalized).catch(() => null);
      if (pinRes?.matched && pinRes.patient) {
        const pinServerTpl = pinRes.biometricTemplate;
        const pinOwnerTemplate: OwnerBiometricTemplate | undefined =
          pinServerTpl &&
          Array.isArray(pinServerTpl.masterEmbedding) &&
          pinServerTpl.masterEmbedding.length >= 128
            ? {
                patientId: pinRes.patient.id,
                hn: pinRes.patient.hn,
                fullName: pinRes.patient.fullName,
                masterEmbedding: pinServerTpl.masterEmbedding,
                angleEmbeddings: pinServerTpl.angleEmbeddings,
                exemplarEmbeddings: pinServerTpl.exemplarEmbeddings,
                biometricEngine: pinServerTpl.biometricEngine,
                geometricRatios: pinServerTpl.geometricRatios,
              }
            : undefined;
        const pinPayload = buildKioskLoginSuccessPayload({
          patient: {
            id: pinRes.patient.id,
            hn: pinRes.patient.hn,
            fullName: pinRes.patient.fullName,
            nextAppointmentDate: pinRes.patient.nextAppointmentDate,
            careGroup: pinRes.patient.careGroup,
            affectedSide: pinRes.patient.affectedSide,
            motorAssessmentScore: pinRes.patient.motorAssessmentScore,
            adlDressingScore: pinRes.patient.adlDressingScore,
            maxSafeRomDeg: pinRes.patient.maxSafeRomDeg,
            universalHealthLinkCode: pinRes.patient.universalHealthLinkCode,
          },
          todayRoutine: pinRes.todayRoutine ?? null,
          confidencePercent: 100,
          rehabSchedules: pinRes.rehabSchedules,
          recentSessions: pinRes.recentSessions,
          serverTodayExercises: pinRes.todayExercises,
          serverCompletedToday: pinRes.completedToday,
          directBiometricTemplate: pinOwnerTemplate,
        });
        setShowPinModal(false);
        setCameraPaused(false);
        setPinDigits('');
        openVerifiedModal(pinPayload);
        return;
      }

      // Fallback to authenticated patient list only when staff session already exists in browser
      const patients: PatientRecord[] = normalizePatientRecordList(await apiClient.listPatients(), {
        requireRealVectorsForVerified: false,
      });
      const matched = patients.find((p) => {
        const cleanPhone = (p.phone ?? '').replace(/\D/g, '');
        const cleanHn = (p.hn ?? '').replace(/\D/g, '');
        return (
          cleanPhone.endsWith(normalized) ||
          cleanHn.endsWith(normalized) ||
          (p.hn ?? '').toLowerCase() === normalized.toLowerCase()
        );
      });
      if (matched) {
        const [fallbackSessions, fallbackCourse] = await Promise.all([
          apiClient.listRehabSessions(matched.id).catch(() => [] as RehabSessionRecord[]),
          apiClient.getPatientCourse(matched.id).catch(() => null),
        ]);
        const todayDow = new Date().getDay();
        const fallbackTodayRoutine =
          fallbackCourse?.weeklySchedule?.find((d) => d.dayIndex === todayDow) ?? null;
        const matchedEntry =
          matched.masterEmbedding && matched.masterEmbedding.length > 0
            ? ({
                patientId: matched.id,
                hn: matched.hn,
                fullName: matched.fullName,
                diagnosis: matched.diagnosis,
                assignedPtId: matched.assignedPtId,
                nextAppointmentDate: matched.nextAppointmentDate,
                framesCaptured: matched.faceFramesCount ?? 120,
                qualityScore: 0.96,
                masterEmbedding: matched.masterEmbedding,
                angleEmbeddings: matched.angleEmbeddings ?? {
                  center: matched.masterEmbedding,
                  left: matched.masterEmbedding,
                  right: matched.masterEmbedding,
                  up: matched.masterEmbedding,
                  down: matched.masterEmbedding,
                },
                ...(Array.isArray(matched.exemplarEmbeddings) && matched.exemplarEmbeddings.length > 0
                  ? { exemplarEmbeddings: matched.exemplarEmbeddings }
                  : {}),
                ...(matched.biometricEngine ? { biometricEngine: matched.biometricEngine } : {}),
                geometricRatios: matched.geometricRatios,
                rehabSchedules: matched.rehabSchedules,
              } as PatientBiometricIndexEntry)
            : null;
        const pinPayload = buildKioskLoginSuccessPayload({
          patient: {
            id: matched.id,
            hn: matched.hn,
            fullName: matched.fullName,
            nextAppointmentDate: matched.nextAppointmentDate,
            careGroup: matched.careGroup,
            affectedSide: matched.affectedSide,
            motorAssessmentScore: matched.motorAssessmentScore,
            adlDressingScore: matched.adlDressingScore,
            maxSafeRomDeg: matched.maxSafeRomDeg,
            universalHealthLinkCode: matched.universalHealthLinkCode,
          },
          todayRoutine: fallbackTodayRoutine,
          confidencePercent: 100,
          rehabSchedules: matched.rehabSchedules,
          recentSessions: fallbackSessions,
          indexEntry: matchedEntry,
        });
        setShowPinModal(false);
        setCameraPaused(false);
        setPinDigits('');
        openVerifiedModal(pinPayload);
        return;
      }
      setPinError(c.pinNotFoundError);
    } catch {
      setPinError(c.pinAuthError);
    } finally {
      setPinSubmitting(false);
    }
  };

  const pressPinKey = (digit: string) => {
    if (pinSubmitting || pinDigits.length >= 4) return;
    const next = pinDigits + digit;
    setPinDigits(next);
    setPinError(null);
    if (next.length === 4) {
      if (pinSubmitTimerRef.current !== null) window.clearTimeout(pinSubmitTimerRef.current);
      pinSubmitTimerRef.current = window.setTimeout(() => {
        pinSubmitTimerRef.current = null;
        void handlePinSubmit(next);
      }, 180);
    }
  };

  const isSpoof =
    Boolean(bioReport?.spoofDetected && !bioReport?.biologicalVerified) ||
    inspectionInfo?.scan_status === 'SPOOF_DETECTED';
  const isBioVerified =
    !isSpoof &&
    (Boolean(bioReport?.biologicalVerified) ||
      passiveLivenessVerified ||
      scanMatchCount > 0 ||
      scanStage === 'verifying' ||
      Boolean(verifiedModalPayload));
  const isFaceDetected = Boolean(hudBox);
  const unifiedScanProgress = resolveKioskUnifiedScanProgress({
    scanMatchCount,
    requiredStreak: KIOSK_FAST_MATCH_STREAK,
    isMatched: Boolean(verifiedModalPayload || scanStage === 'verifying' || liveMatchHud?.confirmed),
    readinessHint,
  });

  const bottomPillText =
    scanStage === 'verifying'
      ? c.verifying
      : c.alignFace;

  // Natural step-by-step voice guidance across Face Login, No-Face prompt, Spoof warning, PIN Modal & System Error
  const stepVoiceStopRef = useRef<(() => void) | null>(null);
  const lastStepVoiceKeyRef = useRef<string>('');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    // Let Verified Modal & Not-Found Modal own their dedicated narrations without overlap
    if (
      voiceMuted ||
      staffModalOpen ||
      Boolean(verifiedModalPayload) ||
      scanStage === 'not_found'
    ) {
      stepVoiceStopRef.current?.();
      stepVoiceStopRef.current = null;
      return;
    }

    let stepId:
      | 'face_login_pin_modal'
      | 'face_login_system_error'
      | 'face_login_spoof'
      | 'face_login_no_face'
      | 'face_login_ready'
      | null = null;

    if (showPinModal) {
      stepId = 'face_login_pin_modal';
    } else if (scanStage === 'system_error') {
      stepId = 'face_login_system_error';
    } else if (isSpoof) {
      stepId = 'face_login_spoof';
    } else if (showNoFaceGuidance && !isFaceDetected) {
      stepId = 'face_login_no_face';
    } else if (!cameraPaused) {
      stepId = 'face_login_ready';
    }

    if (!stepId) return;
    const key = `${lang}:${stepId}`;
    if (lastStepVoiceKeyRef.current === key) return;
    lastStepVoiceKeyRef.current = key;

    const timer = window.setTimeout(() => {
      if (voiceMutedRef.current || verifiedModalPayloadRef.current) return;
      stepVoiceStopRef.current?.();
      stepVoiceStopRef.current = speakNaturalKioskStep({
        text: getKioskStepVoiceScript(stepId, lang),
        lang,
      });
    }, stepId === 'face_login_ready' ? 350 : 120);

    return () => {
      window.clearTimeout(timer);
    };
  }, [
    cameraPaused,
    isFaceDetected,
    isSpoof,
    lang,
    scanStage,
    showNoFaceGuidance,
    showPinModal,
    staffModalOpen,
    verifiedModalPayload,
    voiceMuted,
  ]);

  useEffect(() => {
    return () => {
      stepVoiceStopRef.current?.();
      stepVoiceStopRef.current = null;
    };
  }, []);

  return (
    <div className="animate-view-enter azure-luxury-canvas relative min-h-screen flex flex-col text-[#071E44] font-sans select-none overflow-x-hidden">
      {/* Subtle 60FPS ambient sky light clouds behind the whole workspace */}
      <div
        aria-hidden="true"
        className="azure-aurora-orb-1 pointer-events-none fixed -top-32 -left-24 h-[420px] w-[420px] rounded-full bg-gradient-to-br from-sky-300/35 via-cyan-200/20 to-transparent blur-3xl z-0"
      />
      <div
        aria-hidden="true"
        className="azure-aurora-orb-2 pointer-events-none fixed -bottom-36 -right-24 h-[460px] w-[460px] rounded-full bg-gradient-to-tl from-emerald-300/32 via-teal-200/24 to-transparent blur-3xl z-0"
      />

      {/* Top Floating Porcelain-Glass Navigation Bar */}
      <header className="azure-keynote-reveal relative z-40 w-full px-2.5 sm:px-4 pt-2.5">
        <div className="azure-glass-nav relative overflow-hidden rounded-[26px] px-3.5 sm:px-5 py-2.5">
          {/* Signature Deep Navy -> Sky -> Soft Mint luminous top hairline accent */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-[#071E44] via-[#0EA5E9] to-[#34D399]"
          />

          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 w-full">
            {/* Left Brand Lockup */}
            <div className="flex items-center gap-3 shrink-0 min-w-0 max-w-full">
              <div className="animate-float-gentle w-11 h-11 sm:w-12 sm:h-12 rounded-2xl bg-gradient-to-br from-[#071E44] via-[#0284C7] to-[#34D399] p-1 flex items-center justify-center ring-2 ring-emerald-200/80 shadow-[0_10px_24px_-8px_rgba(16,185,129,0.42)] shrink-0 overflow-hidden">
                <DrTechCareLogo variant="icon" className="w-full h-full" />
              </div>
              <div className="leading-tight min-w-0">
                <div className="flex items-center gap-2">
                  <span className="azure-text-shimmer text-xl sm:text-2xl font-black tracking-tight whitespace-nowrap">
                    Dr.Tech.Care
                  </span>
                  <span className="text-xs sm:text-sm font-extrabold px-2.5 py-0.5 rounded-full bg-gradient-to-r from-[#071E44] via-[#0284C7] to-[#10B981] text-white shadow-xs whitespace-nowrap shrink-0">
                    AI Kiosk
                  </span>
                </div>
                <p className="mt-0.5 text-xs sm:text-sm font-semibold text-[#0F4C81]/80 whitespace-nowrap truncate max-w-[280px] sm:max-w-[460px]">
                  {c.subtitle} • <span className="font-mono font-bold text-[#0284C7]">{kioskId}</span>
                </p>
              </div>
            </div>

            {/* Right Utility Controls */}
            <div className="flex flex-wrap items-center justify-end gap-2 min-w-0">
              <button
                type="button"
                onClick={handleToggleVoiceMute}
                aria-pressed={voiceMuted}
                data-testid="kiosk-login-voice-mute-toggle"
                className={`azure-btn-stagger-1 h-10 sm:h-11 inline-flex items-center gap-2 rounded-2xl px-3.5 sm:px-4 text-sm sm:text-base font-extrabold cursor-pointer whitespace-nowrap ${
                  voiceMuted
                    ? 'btn-azure-white border-amber-300 bg-amber-50 text-amber-950'
                    : 'btn-azure-soft text-[#071E44]'
                }`}
              >
                {voiceMuted ? (
                  <VolumeX className="h-4 w-4 sm:h-5 sm:w-5 shrink-0 text-amber-700" />
                ) : (
                  <span className="inline-flex items-center gap-1.5 shrink-0">
                    <Volume2 className="h-4 w-4 sm:h-5 sm:w-5 shrink-0 text-[#0284C7]" />
                    <span aria-hidden="true" className="inline-flex items-end gap-[2px] h-3.5">
                      <span className="azure-voice-eq-bar h-2 bg-[#0284C7]" style={{ animationDelay: '0ms' }} />
                      <span className="azure-voice-eq-bar h-3.5 bg-[#10B981]" style={{ animationDelay: '180ms' }} />
                      <span className="azure-voice-eq-bar h-2.5 bg-[#34D399]" style={{ animationDelay: '340ms' }} />
                    </span>
                  </span>
                )}
                <span>{getSeniorVoiceToggleLabel(lang, voiceMuted)}</span>
              </button>

              {onReturnToStandby && (
                <button
                  type="button"
                  data-testid="kiosk-enter-standby-btn"
                  onClick={() => {
                    stepVoiceStopRef.current?.();
                    cancelAllKioskVoiceSpeech(modalAudioRef.current);
                    onReturnToStandby();
                  }}
                  className="btn-azure-white azure-btn-stagger-2 h-10 sm:h-11 inline-flex items-center gap-1.5 rounded-2xl px-3.5 sm:px-4 text-sm sm:text-base font-extrabold text-[#071E44] cursor-pointer whitespace-nowrap"
                >
                  <Moon className="h-4 w-4 sm:h-5 sm:w-5 shrink-0 text-[#0284C7] icon-bounce-hover" />
                  <span>{lang === 'en' ? 'Standby' : lang === 'cn' ? '待机' : 'พักหน้าจอ'}</span>
                </button>
              )}

              {/* Jewel Deep Navy Cloud Online + Clock Capsule */}
              <div className="azure-navy-capsule hidden sm:inline-flex h-10 sm:h-11 px-3.5 items-center gap-2 rounded-2xl text-sm font-bold text-white whitespace-nowrap">
                <span className="relative inline-flex h-2.5 w-2.5 shrink-0 items-center justify-center">
                  <span className="azure-beacon-ping absolute inset-0 rounded-full bg-emerald-300" />
                  <span className="relative h-2 w-2 rounded-full bg-emerald-300 shadow-[0_0_8px_#6ee7b7]" />
                </span>
                <span className="text-sky-100">{edgeConnected ? 'Cloud + Edge 3D' : 'Cloud Online'}</span>
                <span className="text-sky-300/60">•</span>
                <span className="font-mono tabular-nums font-black text-white">{clockText}</span>
              </div>

              {/* Apple-Style Segmented Language Control */}
              <div
                className="flex items-center gap-1 rounded-2xl bg-sky-100/75 border border-sky-200/90 p-1 shrink-0"
                data-testid="language-switcher"
              >
                {LANG_OPTIONS.map((opt) => {
                  const active = lang === opt.code;
                  return (
                    <button
                      key={opt.code}
                      type="button"
                      onClick={() => handleSelectLang(opt.code)}
                      className={`h-8 sm:h-9 px-2.5 sm:px-3 inline-flex items-center justify-center gap-1 whitespace-nowrap rounded-xl text-xs sm:text-sm font-black transition-all cursor-pointer ${
                        active
                          ? 'bg-gradient-to-r from-[#071E44] to-[#0284C7] text-white shadow-md shadow-sky-900/20'
                          : 'text-[#0F4C81] hover:bg-white hover:text-[#071E44]'
                      }`}
                    >
                      <span className="opacity-80">{opt.prefix}</span>
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* Floating Sculpted Bento Quick-Action Dock (3 Distinct Luminous Action Cards) */}
      <div className="relative z-30 w-full px-2.5 sm:px-4 pt-2.5">
        <div className="grid grid-cols-3 gap-2.5 sm:gap-3 w-full">
          {/* Card 1: Register New Patient (Porcelain White + Sky Medallion) */}
          <button
            type="button"
            id="header-open-new-patient-btn"
            data-testid="header-open-new-patient-btn"
            onClick={onOpenStaffRegister}
            className="btn-azure-card-white azure-btn-stagger-1 azure-keynote-reveal azure-keynote-delay-1 w-full rounded-[22px] px-3 sm:px-4 py-2.5 sm:py-3 flex items-center justify-between gap-2.5 text-left cursor-pointer min-w-0"
          >
            <div className="flex items-center gap-2.5 sm:gap-3.5 min-w-0">
              <span className="azure-icon-medallion-mint flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-2xl text-white">
                <UserPlus className="w-5 h-5 sm:w-6 sm:h-6 icon-bounce-hover" />
              </span>
              <div className="min-w-0">
                <div className="text-sm sm:text-lg lg:text-xl font-black text-[#071E44] truncate leading-tight">
                  {c.registerNewPatient}
                </div>
                <div className="hidden lg:block text-xs font-semibold text-[#0F4C81]/75 truncate mt-0.5">
                  {lang === 'en'
                    ? 'Create patient profile & Face ID'
                    : lang === 'cn'
                      ? '创建患者档案与 3D 人脸录入'
                      : 'สร้างประวัติและบันทึกใบหน้า 3D'}
                </div>
              </div>
            </div>
            <ChevronRight className="hidden sm:block w-5 h-5 text-[#0284C7] shrink-0 icon-arrow-hover" />
          </button>

          {/* Card 2: Call Staff (Glacier Sky Card + Deep Navy Medallion) */}
          <button
            type="button"
            id="header-call-staff-btn"
            data-testid="header-call-staff-btn"
            onClick={handleCallStaff}
            className="btn-azure-card-sky azure-btn-stagger-2 azure-keynote-reveal azure-keynote-delay-2 w-full rounded-[22px] px-3 sm:px-4 py-2.5 sm:py-3 flex items-center justify-between gap-2.5 text-left cursor-pointer min-w-0"
          >
            <div className="flex items-center gap-2.5 sm:gap-3.5 min-w-0">
              <span className="azure-icon-medallion-navy flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-2xl text-sky-200">
                <Bell className="w-5 h-5 sm:w-6 sm:h-6 icon-bell-hover" />
              </span>
              <div className="min-w-0">
                <div className="text-sm sm:text-lg lg:text-xl font-black text-[#071E44] truncate leading-tight">
                  {c.callStaff}
                </div>
                <div className="hidden lg:block text-xs font-semibold text-[#0F4C81]/80 truncate mt-0.5">
                  {lang === 'en'
                    ? 'Instant nurse & PT alert'
                    : lang === 'cn'
                      ? '即时通知现场医护协助'
                      : 'ส่งสัญญาณแจ้งเตือนพยาบาลทันที'}
                </div>
              </div>
            </div>
            <ChevronRight className="hidden sm:block w-5 h-5 text-[#0F4C81] shrink-0 icon-arrow-hover" />
          </button>

          {/* Card 3: Staff Login (Signature Deep Navy -> Cerulean Gradient + Glass Medallion) */}
          <button
            type="button"
            id="header-open-staff-login-btn"
            data-testid="open-staff-login-btn"
            onClick={onOpenStaffLogin}
            className="btn-azure-primary btn-azure-glow azure-btn-stagger-3 azure-keynote-reveal azure-keynote-delay-3 w-full rounded-[22px] px-3 sm:px-4 py-2.5 sm:py-3 flex items-center justify-between gap-2.5 text-left text-white cursor-pointer min-w-0"
          >
            <div className="flex items-center gap-2.5 sm:gap-3.5 min-w-0">
              <span className="azure-icon-medallion-glass flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-2xl text-white">
                <KeyRound className="w-5 h-5 sm:w-6 sm:h-6 icon-arrow-hover" />
              </span>
              <div className="min-w-0">
                <div className="text-sm sm:text-lg lg:text-xl font-black text-white truncate leading-tight">
                  {c.staffLogin}
                </div>
                <div className="hidden lg:block text-xs font-semibold text-sky-100/90 truncate mt-0.5">
                  {lang === 'en'
                    ? 'Doctor & PT clinical workspace'
                    : lang === 'cn'
                      ? '医生与物理理疗师工作台'
                      : 'ระบบจัดการแพทย์และนักกายภาพ'}
                </div>
              </div>
            </div>
            <ChevronRight className="hidden sm:block w-5 h-5 text-sky-200 shrink-0 icon-arrow-hover" />
          </button>
        </div>
      </div>

      {/* Main Content Stage — Sculpted Frosted Glass Biometric Frame */}
      <main className="flex-1 w-full mx-auto py-2.5 px-2.5 sm:px-4 flex flex-col relative z-10 min-h-0">
        {toastMsg && (
          <div className="mb-2.5 w-full rounded-2xl border border-sky-300 bg-white/92 backdrop-blur-xl px-5 py-3 text-base sm:text-lg font-extrabold text-[#071E44] shadow-lg shadow-sky-900/10 flex items-center justify-between animate-toast-in">
            <div className="flex items-center gap-2.5">
              <span className="h-2.5 w-2.5 rounded-full bg-[#0EA5E9] shrink-0" />
              <span>{toastMsg}</span>
            </div>
            <button type="button" onClick={() => setToastMsg(null)} className="rounded-xl p-1 text-[#0F4C81] hover:bg-sky-50 hover:text-[#071E44] cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Frosted Porcelain Center Kiosk Frame */}
        <div className="azure-glass-panel w-full flex-1 flex flex-col justify-between rounded-[30px] p-2 sm:p-2.5 relative z-10 min-h-0">
          {/* Luminous Biometric Viewport */}
          <div className="relative flex-1 w-full h-full min-h-[430px] sm:min-h-[520px] rounded-[24px] bg-gradient-to-br from-[#EDF7FF] via-white to-[#E2F2FE] overflow-hidden border border-sky-200/85">
            {!cameraPaused && !staffModalOpen ? (
              <>
                {/* GPU-Composited Rust WASM v8.0 Auto-Zoom Stage (keeps video + 3D TrueDepth mesh 100% locked) */}
                <div
                  ref={autoZoomStageRef}
                  style={{ transformOrigin: '0 0' }}
                  className="absolute inset-0 w-full h-full will-change-transform"
                >
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    style={
                      rotationDeg
                        ? {
                            transform: `rotate(${rotationDeg}deg) ${mirrored ? 'scaleX(-1)' : ''}`,
                          }
                        : undefined
                    }
                    className={`absolute inset-0 w-full h-full object-cover ${
                      mirrored ? 'scale-x-[-1]' : ''
                    } transition-transform duration-300`}
                  />

                  {/* Fine-Grained Facial Landmark Mesh Keypoints (60-120 FPS HiDPI GPU canvas) */}
                  <canvas
                    ref={faceMeshCanvasRef}
                    className="pointer-events-none absolute inset-0 h-full w-full z-10"
                  />
                </div>

                {/* 4 Inner Cyan Corner Brackets */}
                <div className="pointer-events-none absolute top-4 left-4 w-6 h-6 border-t-2 border-l-2 border-cyan-400 rounded-tl-sm z-10" />
                <div className="pointer-events-none absolute top-4 right-4 w-6 h-6 border-t-2 border-r-2 border-cyan-400 rounded-tr-sm z-10" />
                <div className="pointer-events-none absolute bottom-4 left-4 w-6 h-6 border-b-2 border-l-2 border-cyan-400 rounded-bl-sm z-10" />
                <div className="pointer-events-none absolute bottom-4 right-4 w-6 h-6 border-b-2 border-r-2 border-cyan-400 rounded-br-sm z-10" />

                {/* Top-Left Camera Controls */}
                <div className="absolute top-3.5 left-3.5 z-20 flex flex-wrap items-center gap-2">
                  {availableCameras.length >= 2 && (
                    <button
                      type="button"
                      onClick={handleCycleCamera}
                      className="btn-azure-white px-3.5 py-2 rounded-xl text-sm sm:text-base font-extrabold flex items-center gap-1.5 cursor-pointer"
                      title={
                        availableCameras.find((d) => d.deviceId === (activeCameraId ?? selectedCameraId))?.label ||
                        'สลับกล้อง'
                      }
                    >
                      <Camera className="w-4 h-4 sm:w-5 sm:h-5 text-[#0284C7]" />
                      <span>
                        กล้อง {(availableCameras.findIndex((d) => d.deviceId === (activeCameraId ?? selectedCameraId)) + 1) || 1}/
                        {availableCameras.length}
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      preferredMirrorModeRef.current = null;
                      preferredDistanceModeRef.current = null;
                      farBurstFramesRef.current = [];
                      probeWindowRef.current = [];
                      setRotationDeg((prev) => (((prev + 90) % 360) as 0 | 90 | 180 | 270));
                    }}
                    className="btn-azure-white px-3.5 py-2 rounded-xl text-sm sm:text-base font-extrabold flex items-center gap-1.5 cursor-pointer"
                    title="หมุนภาพกล้อง"
                  >
                    <RotateCw className="w-4 h-4 sm:w-5 sm:h-5 text-[#0284C7]" />
                    <span>{rotationDeg}°</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      preferredMirrorModeRef.current = null;
                      preferredDistanceModeRef.current = null;
                      farBurstFramesRef.current = [];
                      setMirrored((m) => !m);
                    }}
                    className={`p-2 rounded-xl cursor-pointer ${
                      mirrored
                        ? 'btn-azure-sky text-white'
                        : 'btn-azure-white text-[#0F4C81]'
                    }`}
                    title="สลับกระจกซ้าย-ขวา"
                  >
                    <FlipHorizontal2 className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowCalibHud((v) => !v)}
                    className={`px-3.5 py-2 rounded-xl text-sm sm:text-base font-extrabold flex items-center gap-1.5 cursor-pointer ${
                      showCalibHud
                        ? 'btn-azure-primary text-white'
                        : 'btn-azure-white text-[#0F4C81]'
                    }`}
                    title="โหมดสอบเทียบชีวมาตร (Calibration HUD)"
                  >
                    <Sparkles className={`w-4 h-4 sm:w-5 sm:h-5 ${showCalibHud ? 'text-white' : 'text-[#0284C7]'}`} />
                    <span>Calib</span>
                  </button>
                  {autoZoomHudFactor >= 1.15 ? (
                    <div
                      data-testid="kiosk-auto-zoom-badge"
                      className="px-3.5 py-2 rounded-xl bg-[#0284C7]/95 border-2 border-sky-300 text-white text-sm sm:text-base font-black flex items-center gap-1.5 shadow-sm"
                    >
                      <span className="h-2 w-2 rounded-full bg-sky-200 animate-pulse" />
                      <span>
                        {autoFocusHud.mode !== 'software' ? 'โฟกัสอัตโนมัติ • ' : ''}
                        ซูมอัตโนมัติ {autoZoomHudFactor.toFixed(1)}x
                      </span>
                    </div>
                  ) : autoFocusHud.farSearch ? (
                    <div
                      data-testid="kiosk-far-search-badge"
                      className="px-3.5 py-2 rounded-xl bg-[#0F4C81]/95 border-2 border-sky-300 text-white text-sm sm:text-base font-black flex items-center gap-1.5 shadow-sm"
                    >
                      <span className="h-2 w-2 rounded-full bg-sky-200 animate-pulse" />
                      <span>ค้นหาใบหน้าระยะไกล • Auto-Zoom</span>
                    </div>
                  ) : (
                    <div
                      data-testid="kiosk-auto-focus-badge"
                      className="px-3 py-2 rounded-xl bg-white/95 border-2 border-sky-200 text-[#0F4C81] text-xs sm:text-sm font-black flex items-center gap-1.5 shadow-sm"
                    >
                      <span className="h-2 w-2 rounded-full bg-[#0EA5E9]" />
                      <span>Auto-Focus &amp; Zoom พร้อม</span>
                    </div>
                  )}
                </div>

                {/* Top-Right Close/Pause Camera */}
                <button
                  type="button"
                  onClick={() => setCameraPaused(true)}
                  className="absolute top-3.5 right-3.5 z-20 w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-white/95 hover:bg-rose-600 border-2 border-sky-200 text-[#0F4C81] hover:text-white flex items-center justify-center transition cursor-pointer shadow-sm"
                  title="หยุดสแกน / ปิดกล้อง"
                >
                  <X className="w-5 h-5 sm:w-6 sm:h-6" />
                </button>

                {/* Staff-Only Calibration & Step 0 Performance Telemetry HUD (never visible to patients; zero images/PII) */}
                {showCalibHud && (
                  <div
                    data-testid="staff-biometric-perf-hud"
                    className="absolute top-12 left-3 right-3 sm:right-auto sm:w-[370px] max-h-[74%] overflow-y-auto z-30 rounded-xl bg-white/95 border border-sky-300 p-3 text-[10px] font-mono text-[#0F4C81] shadow-2xl space-y-1.5 animate-toast-in"
                  >
                    <div className="flex items-center justify-between border-b border-sky-200 pb-1">
                      <span className="font-bold text-[11px] text-[#0F4C81]">Staff Biometric & Perf HUD</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            profilerRef.current.clearStoredRounds();
                            const resetSnap = profilerRef.current.getSnapshot(performance.now());
                            setStaffPerfSnapshot(resetSnap);
                          }}
                          className="px-1.5 py-0.5 rounded bg-sky-100 hover:bg-sky-200 text-[#0F4C81] text-[9px] font-bold cursor-pointer"
                        >
                          Reset
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowCalibHud(false)}
                          aria-label="ปิดแถบข้อมูล"
                          className="text-slate-500 hover:text-[#0F4C81] cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="text-[10px] text-[#0284C7] truncate">Host: {supabaseHost}</div>
                    <div className="grid grid-cols-3 gap-1 pt-0.5">
                      <div>3D Depth: {livenessInfo?.depthScore.toFixed(2) ?? '0.00'}</div>
                      <div>EAR: {livenessInfo?.earLeft.toFixed(2) ?? '0.00'}</div>
                      <div>BaseEAR: {bioReport?.openEyeBaseline.toFixed(2) ?? '0.00'}</div>
                      <div>Scale: {bioReport?.faceScale.toFixed(2) ?? '0.00'}</div>
                      <div>Blink: {bioReport?.blinkCount ?? 0}</div>
                      <div>YawΔ: {bioReport?.deltaYawDeg.toFixed(1) ?? '0.0'}°</div>
                      <div>Spoof: {Math.round((bioReport?.spoofScore ?? 0) * 100)}%</div>
                      <div>rPPG: {Math.round((bioReport?.rppgScore ?? 0) * 100)}%</div>
                      <div>Burst: {unifiedScanProgress.clampedCount}/{unifiedScanProgress.required}</div>
                    </div>
                    {staffPerfSnapshot && (
                      <div className="pt-1.5 border-t border-sky-200 space-y-1">
                        <div className="flex items-center justify-between text-[10px] font-bold text-[#0284C7]">
                          <span>
                            Timeline ({staffPerfSnapshot.roundsCount}/{staffPerfSnapshot.targetRounds} rounds)
                          </span>
                          <span>
                            {staffPerfSnapshot.live.faceDelegate}/{staffPerfSnapshot.live.humanBackend} •{' '}
                            {staffPerfSnapshot.live.detectInputLabel}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-[9.5px] leading-tight">
                          <div>
                            Cam Open: {staffPerfSnapshot.live.cameraOpenMs}ms (p:{staffPerfSnapshot.live.cameraProbeCount}
                            {staffPerfSnapshot.live.usedRememberedCamera ? ' mem' : ' scan'})
                          </div>
                          <div>
                            1st Frame: {staffPerfSnapshot.live.firstFrameMs}ms (AE:{staffPerfSnapshot.live.exposureSettleMs}ms)
                          </div>
                          <div>
                            Warmup: {staffPerfSnapshot.live.modelWarmupMs}ms (
                            {staffPerfSnapshot.live.wasPrewarmed ? 'prewarm' : 'cold'})
                          </div>
                          <div>
                            Thread: {staffPerfSnapshot.live.executionThread} | Skip:{staffPerfSnapshot.live.skippedStaleFrames}
                          </div>
                          <div>
                            Detect478: {staffPerfSnapshot.live.faceDetectMs}ms (ROI:{staffPerfSnapshot.live.roiZoomMs}ms)
                          </div>
                          <div>
                            FPS: scan {staffPerfSnapshot.live.scanFps} / ovl {staffPerfSnapshot.live.overlayFps}
                          </div>
                          <div>
                            Face-&gt;Ready: {staffPerfSnapshot.live.faceToReadyMs}ms
                          </div>
                          <div>
                            Liveness: {staffPerfSnapshot.live.livenessLockMs}ms ({staffPerfSnapshot.live.livenessCue})
                          </div>
                          <div>
                            Embed 1024D: {staffPerfSnapshot.live.humanEmbedMs}ms (Iris:{staffPerfSnapshot.live.irisExtractMs}ms)
                          </div>
                          <div>
                            Local 1:N: {staffPerfSnapshot.live.localMatchMs}ms | Ovl:{staffPerfSnapshot.live.overlayDrawMs}ms
                          </div>
                          <div>
                            Server RTT: {staffPerfSnapshot.live.serverVerifyMs}ms (-{staffPerfSnapshot.live.pipelinedOverlapSavedMs}ms)
                          </div>
                          <div>
                            Post-Lock: {staffPerfSnapshot.live.postLockToModalMs}ms
                          </div>
                        </div>
                        {staffPerfSnapshot.roundsCount > 0 && (
                          <div className="pt-1 border-t border-sky-100 text-[9px] text-slate-700 space-y-0.5">
                            <div className="font-bold text-[#0F4C81]">Rolling avg / p50 / p95 (ms):</div>
                            <div>
                              Cam: {staffPerfSnapshot.stats.cameraOpenMs.avgMs}/{staffPerfSnapshot.stats.cameraOpenMs.p50Ms}/
                              {staffPerfSnapshot.stats.cameraOpenMs.p95Ms} | Det:{' '}
                              {staffPerfSnapshot.stats.faceDetectAvgMs.avgMs}/{staffPerfSnapshot.stats.faceDetectAvgMs.p50Ms}/
                              {staffPerfSnapshot.stats.faceDetectAvgMs.p95Ms}
                            </div>
                            <div>
                              Emb: {staffPerfSnapshot.stats.humanEmbedAvgMs.avgMs}/{staffPerfSnapshot.stats.humanEmbedAvgMs.p50Ms}/
                              {staffPerfSnapshot.stats.humanEmbedAvgMs.p95Ms} | Srv:{' '}
                              {staffPerfSnapshot.stats.serverVerifyMs.avgMs}/{staffPerfSnapshot.stats.serverVerifyMs.p50Ms}/
                              {staffPerfSnapshot.stats.serverVerifyMs.p95Ms}
                            </div>
                            <div>
                              Total Face-&gt;OK: {staffPerfSnapshot.stats.totalFaceToVerifiedMs.avgMs}/
                              {staffPerfSnapshot.stats.totalFaceToVerifiedMs.p50Ms}/
                              {staffPerfSnapshot.stats.totalFaceToVerifiedMs.p95Ms}
                            </div>
                          </div>
                        )}
                        {staffPerfSnapshot.topBottlenecks.length > 0 && (
                          <div className="pt-0.5 text-[9px] font-bold text-amber-800 truncate">
                            Top-3:{' '}
                            {staffPerfSnapshot.topBottlenecks
                              .map((b, idx) => `${idx + 1}.${b.stage}(${b.avgMs}ms)`)
                              .join(' ')}
                          </div>
                        )}
                      </div>
                    )}
                    {staffDiagnostics && (
                      <div
                        data-testid="staff-biometric-diagnostics"
                        className="pt-1.5 border-t border-sky-200 space-y-0.5 text-[9.5px] leading-tight text-slate-800"
                      >
                        <div className="flex items-center justify-between font-bold text-[#0F4C81]">
                          <span>Reason: {staffDiagnostics.reasonCode}</span>
                          <span>
                            {staffDiagnostics.probeEngine} ({staffDiagnostics.probeDim}D) •{' '}
                            {staffDiagnostics.dbFresh ? 'DB:LIVE' : 'DB:CACHE'}
                          </span>
                        </div>
                        <div>
                          Library: {staffDiagnostics.compatibleTemplatesCount} compat /{' '}
                          {staffDiagnostics.versionMismatchCount} mismatch /{' '}
                          {staffDiagnostics.filteredOutCount} filtered (eval:{' '}
                          {staffDiagnostics.evaluatedCandidatesCount})
                        </div>
                        <div>
                          Top-1: {staffDiagnostics.top1Code ?? '-'} {staffDiagnostics.top1ScorePercent}% (cen{' '}
                          {staffDiagnostics.top1CenteredPercent}%) | Top-2: {staffDiagnostics.top2Code ?? '-'}{' '}
                          {staffDiagnostics.top2ScorePercent}% (d:{staffDiagnostics.marginPercent}%)
                        </div>
                        <div>
                          Thresh: &gt;= {staffDiagnostics.thresholdPercent}% | Liveness:{' '}
                          {staffDiagnostics.livenessPassed ? 'PASS' : 'WAIT'} | QFrames:{' '}
                          {staffDiagnostics.qualityPassedFrames}
                        </div>
                        {staffDiagnostics.gateFailCodes.length > 0 && (
                          <div className="text-amber-800 truncate">
                            Gates: {staffDiagnostics.gateFailCodes.join(', ')}
                          </div>
                        )}
                      </div>
                    )}
                    {lastVerifyResult?.matched && lastVerifyResult.confidencePercent >= 84 && (
                      <div className="text-[10px] text-emerald-700 font-bold pt-1 border-t border-sky-200">
                        Verified Match ({lastVerifyResult.confidencePercent}%)
                      </div>
                    )}
                  </div>
                )}

                {/* Apple Dynamic Island-Style Live Face ID Status Pill */}
                {!verifiedModalPayload &&
                  scanStage !== 'not_found' &&
                  scanStage !== 'system_error' &&
                  isFaceDetected &&
                  !isSpoof && (
                  <div
                    className="pointer-events-none absolute top-4 left-1/2 -translate-x-1/2 z-25 max-w-[94%]"
                    data-testid="kiosk-scan-progress-pill"
                  >
                    <div
                      className={`rounded-[32px] bg-slate-950/92 border-2 shadow-[0_14px_36px_rgba(2,6,23,0.5)] px-6 py-3.5 text-white transition-all duration-200 ${
                        readinessHint ? 'border-amber-400/80' : 'border-emerald-400/75'
                      }`}
                    >
                      <div className="flex items-center justify-center gap-3.5">
                        <AppleFaceIdGlyph
                          state={unifiedScanProgress.progressPct >= 100 ? 'verified' : 'scanning'}
                          size={38}
                        />
                        <div className="text-left min-w-0">
                          <div className="text-lg sm:text-2xl font-black text-white whitespace-nowrap leading-tight">
                            {unifiedScanProgress.topLabel}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs sm:text-sm font-bold text-slate-300 whitespace-nowrap">
                            <span className="inline-flex items-center gap-1.5 text-emerald-300">
                              <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                              Face ID 3D • 478-pt TrueDepth • 1024-D
                            </span>
                            {irisHudState.latencyMs !== null && (
                              <span className="font-mono text-sky-300">
                                {irisHudState.latencyMs}ms
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="mt-2.5 h-2.5 w-72 sm:w-80 max-w-full mx-auto overflow-hidden rounded-full bg-white/20">
                        <div
                          className={`h-full w-full origin-left rounded-full transition-transform duration-150 ${
                            readinessHint
                              ? 'bg-gradient-to-r from-amber-400 to-sky-400'
                              : 'bg-gradient-to-r from-[#30D158] to-sky-400'
                          }`}
                          style={{
                            transform: `scaleX(${(unifiedScanProgress.progressPct / 100).toFixed(3)})`,
                          }}
                        />
                      </div>
                    </div>
                  </div>
                )}

                {!verifiedModalPayload &&
                  scanStage !== 'not_found' &&
                  scanStage !== 'system_error' &&
                  !isFaceDetected &&
                  showNoFaceGuidance && (
                  <div
                    className="pointer-events-none absolute top-4 left-1/2 -translate-x-1/2 z-25 max-w-[94%]"
                    data-testid="kiosk-no-face-guidance-pill"
                  >
                    <div className="rounded-full bg-white/95 border-[3px] border-sky-400 shadow-xl px-7 py-3.5 text-lg sm:text-2xl font-black text-[#0F4C81] whitespace-nowrap animate-toast-in">
                      กรุณามองกล้องในระยะพอดี
                    </div>
                  </div>
                )}

                {/* GPU-Composited Dynamic Face Status Pill (single canvas frame avoids double-box jitter & layout reflow) */}
                {hudBox && (() => {
                  const overlay =
                    isSpoof || !isBioVerified || !liveOverlay
                      ? resolveKioskFaceBoundingBoxOverlay({
                          isSpoof,
                          isBioVerified,
                          rawCosine: (liveDebugHud?.topPct ?? 0) / 100,
                          centeredCosine:
                            liveDebugHud?.centeredPct !== undefined
                              ? liveDebugHud.centeredPct / 100
                              : undefined,
                          hasEvaluatedMatch: Boolean(liveDebugHud?.hasEvaluatedMatch),
                          gatePassed: Boolean(liveDebugHud?.gatePassed ?? liveDebugHud?.topName),
                          streak: unifiedScanProgress.clampedCount,
                          requiredStreak: unifiedScanProgress.required,
                          confirmedCandidateName:
                            liveMatchHud?.confirmed ? liveMatchHud.fullName : null,
                          confirmedCandidateHn:
                            liveMatchHud?.confirmed ? liveMatchHud.hn : null,
                          distanceM: bioReport?.estimatedDistanceM ?? 1.8,
                          confidencePercent: liveMatchHud?.confidencePercent ?? liveDebugHud?.topPct,
                          isLongRange: bioReport?.livenessMode === 'LONG_RANGE',
                          isAmbiguous: ambiguousCloseHint,
                        })
                      : liveOverlay;
                  const pillClass =
                    overlay.boxColor === 'rose'
                      ? 'border-rose-400 bg-rose-50/95 text-rose-700'
                      : overlay.boxColor === 'emerald'
                        ? 'border-[#10B981] bg-emerald-50/95 text-emerald-800'
                        : overlay.boxColor === 'blue'
                          ? 'border-blue-400 bg-blue-50/95 text-blue-900'
                          : 'border-amber-500 bg-amber-50/95 text-amber-900';
                  const pillDisplayLabel =
                    overlay.variant === 'UNREGISTERED' &&
                    !liveDebugHud?.hasEvaluatedMatch &&
                    readinessHint
                      ? readinessHint
                      : overlay.label;

                  return (
                    <div
                      ref={hudBoxElRef}
                      className="pointer-events-none absolute top-0 left-0 z-25 will-change-transform"
                      style={{
                        transform: `translate3d(${((hudBox.xPct + hudBox.wPct * 0.5) / 100) * (videoRef.current?.clientWidth || 640)}px, ${((hudBox.yPct + hudBox.hPct) / 100) * (videoRef.current?.clientHeight || 480) + 10}px, 0)`,
                      }}
                    >
                      <div className={`w-max max-w-[540px] -translate-x-1/2 rounded-3xl border-[3px] px-6 py-3.5 text-center shadow-2xl transition-colors duration-150 ${pillClass}`}>
                        <div className="inline-flex items-center justify-center gap-2.5 text-lg sm:text-2xl font-black leading-snug">
                          {overlay.boxColor === 'emerald' && (
                            <KineticEmblemSvg key={`hud-success-${scanGeneration}`} status="success" className="w-8 h-8 shrink-0 overflow-visible" />
                          )}
                          {overlay.boxColor === 'rose' && (
                            <KineticEmblemSvg key={`hud-not-found-${scanGeneration}`} status="not_found" className="w-8 h-8 shrink-0 overflow-visible" />
                          )}
                          <span>{pillDisplayLabel}</span>
                        </div>
                        {overlay.subLabel && (
                          <div className="mt-1 text-sm sm:text-lg font-extrabold opacity-90">{overlay.subLabel}</div>
                        )}
                      </div>
                    </div>
                  );
                })()}

                {/* Single Idle Alignment Pill (shown only when no face box is present yet) */}
                {!isFaceDetected && (
                  <div className="pointer-events-none absolute bottom-5 inset-x-0 flex justify-center z-20 px-4">
                    <div className="px-7 py-4 rounded-full bg-white/95 border-[3px] border-sky-300 text-[#0F4C81] text-xl sm:text-2xl md:text-3xl font-black flex items-center gap-3 shadow-xl max-w-full truncate">
                      <span className="w-4 h-4 rounded-full bg-[#0284C7] shrink-0" />
                      <span className="truncate">{bottomPillText}</span>
                    </div>
                  </div>
                )}
              </>
            ) : (
              /* Camera Paused / Fallback Stage — Interactive 60FPS Neural Constellation + 3D Gyroscope Holo Card */
              <div className="azure-dot-grid absolute inset-0 overflow-hidden w-full h-full flex flex-col items-center justify-center p-4 sm:p-8 text-center text-[#071E44] bg-gradient-to-br from-[#E6F4FF]/88 via-[#FAFFFD]/95 to-[#E2FAF0]/85">
                {/* Interactive 60FPS Neural-Biometric Particle Field & Click Shockwaves */}
                <AzureNeuralCanvas nodeCount={42} paused={!cameraPaused && !staffModalOpen} />

                {/* 60FPS GPU Drifting Sky-Blue & Soft-Mint Ambient Aurora Blooms */}
                <div
                  aria-hidden="true"
                  className="azure-aurora-orb-1 pointer-events-none absolute -top-24 -left-24 h-80 w-80 rounded-full bg-gradient-to-br from-sky-300/45 via-cyan-200/25 to-transparent blur-3xl"
                />
                <div
                  aria-hidden="true"
                  className="azure-aurora-orb-2 pointer-events-none absolute -bottom-28 -right-24 h-96 w-96 rounded-full bg-gradient-to-tl from-emerald-300/38 via-teal-200/32 to-transparent blur-3xl"
                />

                {/* Subtle Vertical 60FPS Biometric Laser Scan Curtain */}
                <div
                  aria-hidden="true"
                  className="azure-scan-beam pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-transparent via-emerald-300/18 to-transparent border-b border-teal-400/35"
                />

                {/* Sleek Viewfinder Reticle Corners */}
                <div aria-hidden="true" className="pointer-events-none absolute top-5 left-5 w-9 h-9 border-t-[2.5px] border-l-[2.5px] border-sky-400/75 rounded-tl-xl" />
                <div aria-hidden="true" className="pointer-events-none absolute top-5 right-5 w-9 h-9 border-t-[2.5px] border-r-[2.5px] border-emerald-400/75 rounded-tr-xl" />
                <div aria-hidden="true" className="pointer-events-none absolute bottom-5 left-5 w-9 h-9 border-b-[2.5px] border-l-[2.5px] border-emerald-400/75 rounded-bl-xl" />
                <div aria-hidden="true" className="pointer-events-none absolute bottom-5 right-5 w-9 h-9 border-b-[2.5px] border-r-[2.5px] border-sky-400/75 rounded-br-xl" />

                {/* Floating Holographic Telemetry Spec Chips (Desktop Wide Flanks) */}
                <div
                  aria-hidden="true"
                  className="azure-chip-float-a pointer-events-none hidden xl:flex items-center gap-2 absolute top-14 left-10 z-10 rounded-2xl bg-white/88 backdrop-blur-xl border border-sky-200/90 px-3.5 py-2 shadow-lg shadow-sky-900/10 text-xs font-extrabold text-[#071E44]"
                >
                  <span className="h-2 w-2 rounded-full bg-[#0EA5E9] shadow-[0_0_8px_#38bdf8]" />
                  <span>478-pt TrueDepth 3D</span>
                </div>
                <div
                  aria-hidden="true"
                  className="azure-chip-float-b pointer-events-none hidden xl:flex items-center gap-2 absolute bottom-16 left-12 z-10 rounded-2xl bg-white/88 backdrop-blur-xl border border-emerald-200/90 px-3.5 py-2 shadow-lg shadow-emerald-900/10 text-xs font-extrabold text-[#0F4C81]"
                >
                  <ShieldCheck className="w-4 h-4 text-[#10B981]" />
                  <span>3D Anti-Spoof Liveness</span>
                </div>
                <div
                  aria-hidden="true"
                  className="azure-chip-float-b pointer-events-none hidden xl:flex items-center gap-2 absolute top-14 right-10 z-10 rounded-2xl bg-white/88 backdrop-blur-xl border border-emerald-200/90 px-3.5 py-2 shadow-lg shadow-emerald-900/10 text-xs font-extrabold text-[#071E44]"
                >
                  <Sparkles className="w-4 h-4 text-[#10B981]" />
                  <span>1024-D Neural Biometrics</span>
                </div>
                <div
                  aria-hidden="true"
                  className="azure-chip-float-a pointer-events-none hidden xl:flex items-center gap-2 absolute bottom-16 right-12 z-10 rounded-2xl bg-white/88 backdrop-blur-xl border border-sky-200/90 px-3.5 py-2 shadow-lg shadow-sky-900/10 text-xs font-extrabold text-[#0F4C81]"
                >
                  <Activity className="w-4 h-4 text-[#10B981]" />
                  <span>60FPS Real-Time ROM AI</span>
                </div>

                {/* Plasma-Bordered 3D Tilting Frosted Porcelain Hero Card */}
                <div className="azure-holo-shell azure-tilt-3d azure-keynote-reveal azure-keynote-delay-2 relative z-10 w-full max-w-3xl rounded-[34px] shadow-[0_30px_76px_-22px_rgba(7,30,68,0.24)]">
                  <div aria-hidden="true" className="azure-holo-rotor" />
                  <div className="azure-holo-inner azure-glass-panel border-0 rounded-[32px] px-6 sm:px-10 py-6 sm:py-8 flex flex-col items-center">
                    {/* Top Luminous Status Pill + Live Clinical ECG Waveform */}
                    <div className="mb-4 inline-flex items-center gap-2.5 rounded-full bg-gradient-to-r from-sky-50 via-white to-emerald-50 border border-emerald-200/90 px-4 py-1.5 text-xs sm:text-sm font-extrabold text-[#0F4C81] shadow-2xs">
                      <span className="relative inline-flex h-2.5 w-2.5 items-center justify-center">
                        <span className="azure-beacon-ping absolute inset-0 rounded-full bg-emerald-400" />
                        <span className="relative h-2 w-2 rounded-full bg-[#10B981]" />
                      </span>
                      <span>
                        {lang === 'en'
                          ? 'TrueDepth 3D Biometric • Touchless Kiosk Ready'
                          : lang === 'cn'
                            ? 'TrueDepth 3D 生物识别 • 无接触康复终端'
                            : 'ระบบยืนยันตัวตน 3D TrueDepth • พร้อมใช้งาน'}
                      </span>
                      <svg
                        viewBox="0 0 96 20"
                        fill="none"
                        aria-hidden="true"
                        className="hidden sm:block w-14 h-4 shrink-0"
                      >
                        <path
                          d="M0 10 H20 L26 10 L31 3 L37 17 L43 2 L49 15 L54 10 H70 L75 7 L80 12 L84 10 H96"
                          stroke="#a7f3d0"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                        <path
                          d="M0 10 H20 L26 10 L31 3 L37 17 L43 2 L49 15 L54 10 H70 L75 7 L80 12 L84 10 H96"
                          stroke="#10b981"
                          strokeWidth="2.1"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          className="azure-ecg-path"
                        />
                      </svg>
                    </div>

                    {/* Triple-Axis 3D Holographic Gyroscope Camera Orb */}
                    <div className="azure-gyro-scene relative mb-5 flex h-32 w-32 sm:h-36 sm:w-36 items-center justify-center">
                      <span
                        aria-hidden="true"
                        className="azure-radar-ring pointer-events-none absolute h-28 w-28 sm:h-32 sm:w-32 rounded-full border-2 border-sky-400/50"
                      />
                      <span
                        aria-hidden="true"
                        className="azure-radar-ring-delay-1 pointer-events-none absolute h-28 w-28 sm:h-32 sm:w-32 rounded-full border-2 border-emerald-400/45"
                      />
                      {/* 3D Spinning Gyroscope Rings (Sky Blue + Soft Mint + Deep Navy) */}
                      <span
                        aria-hidden="true"
                        className="azure-gyro-ring-x pointer-events-none absolute inset-1 rounded-full border-[2.5px] border-sky-400/80 shadow-[0_0_16px_rgba(56,189,248,0.45)]"
                      />
                      <span
                        aria-hidden="true"
                        className="azure-gyro-ring-y pointer-events-none absolute inset-2.5 rounded-full border-2 border-dashed border-emerald-400/85 shadow-[0_0_14px_rgba(52,211,153,0.35)]"
                      />
                      <span
                        aria-hidden="true"
                        className="azure-gyro-ring-z pointer-events-none absolute inset-0 rounded-full border border-[#0F4C81]/45"
                      />
                      {/* Floating Porcelain-Sapphire-Mint Core */}
                      <div className="azure-orb-float relative flex h-20 w-20 sm:h-22 sm:w-22 items-center justify-center rounded-full bg-gradient-to-br from-white via-[#F0FDF9] to-[#E0F2FE] border-2 border-emerald-200 shadow-[0_20px_42px_-14px_rgba(16,185,129,0.34),inset_0_2px_0_rgba(255,255,255,1)]">
                        <CameraOff className="w-9 h-9 sm:w-10 sm:h-10 text-[#0284C7]" />
                      </div>
                    </div>

                    <h3 className="text-2xl sm:text-3xl md:text-[34px] font-black tracking-tight text-[#071E44] leading-tight">
                      {c.cameraPausedTitle}
                    </h3>
                    <p className="text-sm sm:text-base md:text-lg font-semibold text-slate-600 mt-2 max-w-xl leading-relaxed">
                      {cameraError ? `${c.cameraPausedDesc} (${cameraError})` : c.cameraPausedDesc}
                    </p>

                    {/* Primary Dual Pill CTA Row */}
                    <div className="mt-6 flex flex-wrap items-center justify-center gap-3.5 w-full">
                      <button
                        type="button"
                        onClick={handleRestartScan}
                        className="btn-azure-primary btn-azure-glow azure-btn-stagger-1 px-7 sm:px-8 py-3.5 sm:py-4 rounded-2xl text-white text-base sm:text-xl font-black flex items-center justify-center gap-2.5 cursor-pointer"
                      >
                        <RefreshCw className="w-5 h-5 sm:w-6 sm:h-6 icon-spin-hover" />
                        <span>{c.resumeCameraBtn}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPinDigits('');
                          setPinError(null);
                          setShowPinModal(true);
                        }}
                        className="btn-azure-white azure-btn-stagger-2 px-7 sm:px-8 py-3.5 sm:py-4 rounded-2xl text-base sm:text-xl font-black flex items-center justify-center gap-2.5 cursor-pointer"
                      >
                        <KeyRound className="w-5 h-5 sm:w-6 sm:h-6 text-[#0284C7] icon-arrow-hover" />
                        <span>{c.usePinFallbackBtn}</span>
                      </button>
                    </div>

                    {/* 3-Step Interactive 3D-Tilt Visual Clinical Journey Strip */}
                    <div className="mt-6 pt-5 border-t border-sky-100/90 grid grid-cols-1 sm:grid-cols-3 gap-2.5 w-full text-left">
                      <div className="azure-bento-tile azure-tilt-3d rounded-2xl px-3.5 py-2.5 flex items-center gap-3">
                        <span className="azure-icon-medallion-sky flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white">
                          <ScanFace className="w-5 h-5" />
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs sm:text-sm font-black text-[#071E44] truncate">
                            {lang === 'en' ? '1. Face ID or PIN' : lang === 'cn' ? '1. 人脸识别或 PIN' : '1. สแกนหน้า หรือ PIN'}
                          </div>
                          <div className="text-[11px] sm:text-xs font-semibold text-slate-500 truncate">
                            {lang === 'en' ? 'Fast biometric sign-in' : lang === 'cn' ? '快速安全验证身份' : 'ยืนยันตัวตนรวดเร็ว'}
                          </div>
                        </div>
                      </div>

                      <div className="azure-bento-tile azure-tilt-3d rounded-2xl px-3.5 py-2.5 flex items-center gap-3">
                        <span className="azure-icon-medallion-navy flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-sky-200">
                          <Hand className="w-5 h-5" />
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs sm:text-sm font-black text-[#071E44] truncate">
                            {lang === 'en' ? '2. Raise Hand' : lang === 'cn' ? '2. 举手确认' : '2. ยกมือยืนยัน'}
                          </div>
                          <div className="text-[11px] sm:text-xs font-semibold text-slate-500 truncate">
                            {lang === 'en' ? '100% touchless flow' : lang === 'cn' ? '全程无接触操控' : 'ควบคุมไร้สัมผัส 100%'}
                          </div>
                        </div>
                      </div>

                      <div className="azure-bento-tile azure-tilt-3d rounded-2xl px-3.5 py-2.5 flex items-center gap-3">
                        <span className="azure-icon-medallion-mint flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white">
                          <Activity className="w-5 h-5" />
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs sm:text-sm font-black text-[#071E44] truncate">
                            {lang === 'en' ? '3. AI Rehab Coach' : lang === 'cn' ? '3. AI 康复训练' : '3. ฝึกกายภาพกับ AI'}
                          </div>
                          <div className="text-[11px] sm:text-xs font-semibold text-slate-500 truncate">
                            {lang === 'en' ? 'Live joint ROM tracking' : lang === 'cn' ? '实时关节角度分析' : 'วัดองศาข้อต่อเรียลไทม์'}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Patient-Safe Biometric Telemetry Capsule with Live ECG Heartbeat Pulse */}
          <div
            data-testid="kiosk-biometric-debug-hud"
            className="azure-navy-capsule azure-status-scan azure-keynote-reveal azure-keynote-delay-4 mt-2.5 rounded-2xl px-4 sm:px-5 py-2.5 text-sm sm:text-base font-sans text-sky-50 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 shrink-0"
          >
            <div className="flex items-center gap-2.5">
              <span className="inline-flex items-center gap-2 rounded-full bg-white/10 border border-sky-300/30 px-3 py-0.5">
                <span className="relative inline-flex h-2.5 w-2.5 shrink-0 items-center justify-center">
                  {!(supabaseSyncError && !supabaseSyncedFromCloud) && (
                    <span className="azure-beacon-ping absolute inset-0 rounded-full bg-emerald-300" />
                  )}
                  <span
                    className={`relative inline-block h-2 w-2 rounded-full ${
                      supabaseSyncError && !supabaseSyncedFromCloud ? 'bg-amber-400' : 'bg-emerald-300 shadow-[0_0_8px_#6ee7b7]'
                    }`}
                  />
                </span>
                <span
                  data-testid="kiosk-supabase-sync-label"
                  className={`font-extrabold tabular-nums ${
                    supabaseSyncError && !supabaseSyncedFromCloud ? 'text-amber-300' : 'text-sky-100'
                  }`}
                >
                  {liveDebugHud?.syncedFromSupabase || supabaseSyncedFromCloud
                    ? formatKioskSupabaseSyncBadgeLabel(
                        liveDebugHud?.validAccounts ?? dbAccountCount,
                        liveDebugHud?.totalAccounts ?? totalAccountCount,
                      )
                    : `คลังใบหน้า: ${liveDebugHud?.validAccounts ?? dbAccountCount} บัญชี`}
                </span>
              </span>
              <svg
                viewBox="0 0 110 20"
                fill="none"
                aria-hidden="true"
                className="hidden md:block w-20 h-4 shrink-0 opacity-90"
              >
                <path
                  d="M0 10 H24 L30 10 L36 3 L43 17 L49 2 L56 15 L62 10 H80 L86 7 L92 13 L97 10 H110"
                  stroke="rgba(125,211,252,0.28)"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M0 10 H24 L30 10 L36 3 L43 17 L49 2 L56 15 L62 10 H80 L86 7 L92 13 L97 10 H110"
                  stroke="#34d399"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="azure-ecg-path"
                />
              </svg>
              {(liveDebugHud?.legacyAccounts ?? legacyAccountCount) > 0 && (
                <span className="text-amber-300 font-bold text-xs sm:text-sm">
                  (บัญชีเก่ารออัปเดต {liveDebugHud?.legacyAccounts ?? legacyAccountCount})
                </span>
              )}
            </div>
            <div className="text-sky-100 font-bold tabular-nums truncate max-w-full">
              {scanStage === 'system_error' ? (
                <span className="text-amber-300 font-black">
                  ระบบตรวจสอบขัดข้องชั่วคราว กรุณาลองใหม่หรือเรียกเจ้าหน้าที่
                </span>
              ) : liveDebugHud?.topName ? (
                <>
                  ยืนยันเจ้าของบัญชี:{' '}
                  <span className="font-black text-sky-200">{liveDebugHud.topName}</span>{' '}
                  ({unifiedScanProgress.clampedCount}/{unifiedScanProgress.required})
                </>
              ) : ambiguousCloseHint ? (
                <span className="text-amber-200">
                  พบใบหน้าใกล้เคียงหลายคน — กรุณามองตรงเข้าหากล้องและขยับเข้าใกล้ขึ้นเล็กน้อย
                </span>
              ) : (liveDebugHud?.validAccounts ?? dbAccountCount) === 0 ? (
                <span className="text-amber-200">
                  ยังไม่มีข้อมูลใบหน้าในคลัง (กรุณาลงทะเบียนคนไข้ใหม่ก่อนใช้งาน)
                </span>
              ) : unifiedScanProgress.clampedCount > 0 ? (
                <span className="text-sky-200" data-testid="kiosk-bottom-scan-counter">
                  {unifiedScanProgress.counterLabel}
                </span>
              ) : liveDebugHud?.hasEvaluatedMatch ? (
                <span className="text-rose-300 font-black">
                  ไม่พบบัญชีที่ตรงกับใบหน้านี้ (กรุณาลงทะเบียนคนไข้ใหม่ก่อนใช้งาน)
                </span>
              ) : (
                <span className="text-sky-100/95" data-testid="kiosk-bottom-scan-counter">
                  {unifiedScanProgress.counterLabel}
                </span>
              )}
            </div>
          </div>

          {/* Single Non-Duplicate Bottom Action Row (hidden when paused fallback already displays Resume + PIN) */}
          {!cameraPaused && (
            <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-3 shrink-0">
              <button
                type="button"
                id="kiosk-scan-face-btn"
                data-testid="kiosk-scan-face-btn"
                onClick={handleRestartScan}
                className="btn-primary-sheen btn-azure-primary btn-azure-glow azure-btn-stagger-1 w-full py-5 px-6 rounded-3xl text-white font-black text-xl sm:text-2xl md:text-3xl flex items-center justify-center gap-3 cursor-pointer"
              >
                <RefreshCw className={`w-6 h-6 sm:w-7 sm:h-7 ${scanStage === 'verifying' ? 'animate-spin' : 'icon-spin-hover'}`} />
                <span>{scanStage === 'verifying' ? c.verifying : c.rescanBtn}</span>
              </button>

              <button
                type="button"
                id="kiosk-pin-login-btn"
                data-testid="kiosk-pin-login-btn"
                onClick={() => {
                  setPinDigits('');
                  setPinError(null);
                  setShowPinModal(true);
                }}
                className="btn-azure-white azure-btn-stagger-2 w-full py-5 px-6 rounded-3xl text-xl sm:text-2xl md:text-3xl font-black flex items-center justify-center gap-3 cursor-pointer"
              >
                <KeyRound className="w-6 h-6 sm:w-7 sm:h-7 text-[#0284C7] shrink-0 icon-arrow-hover" />
                <span>{c.pinBtn}</span>
              </button>
            </div>
          )}

          {/* Card Footer */}
          <div className="mt-2 pt-2 px-1 border-t border-sky-100/90 flex flex-wrap items-center justify-between gap-2 text-sm sm:text-base text-[#0F4C81] shrink-0">
            <div className="flex items-center gap-2 font-bold">
              <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-sky-100/90 text-[#0284C7]">
                <ShieldCheck className="w-4 h-4" />
              </span>
              <span>{c.footerBio}</span>
            </div>
            <button
              type="button"
              onClick={() => setShowAboutModal(true)}
              className="btn-azure-white azure-btn-stagger-3 px-4 py-1.5 rounded-full text-sm sm:text-base font-extrabold flex items-center gap-1.5 cursor-pointer"
            >
              <Info className="w-4 h-4 text-[#0284C7] icon-bounce-hover" />
              <span>{c.aboutSystem}</span>
            </button>
          </div>
        </div>
      </main>

      {/* 4-Digit PIN Login Modal (Frosted Porcelain Glass) */}
      {showPinModal && (
        <div className="fixed inset-0 z-50 bg-[#061838]/48 backdrop-blur-md flex items-center justify-center p-4 animate-backdrop-fade">
          <div className="azure-glass-panel w-[94vw] max-w-xl rounded-[36px] p-7 sm:p-10 text-center relative overflow-hidden animate-popup-spring">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-[#071E44] via-[#0EA5E9] to-[#38BDF8]"
            />
            <button
              type="button"
              onClick={() => {
                if (pinSubmitTimerRef.current !== null) {
                  window.clearTimeout(pinSubmitTimerRef.current);
                  pinSubmitTimerRef.current = null;
                }
                setShowPinModal(false);
              }}
              className="btn-azure-soft absolute top-5 right-5 p-2.5 rounded-full cursor-pointer"
            >
              <X className="w-6 h-6" />
            </button>
            <div className="azure-icon-medallion-sky azure-orb-float w-18 h-18 rounded-3xl text-white flex items-center justify-center mx-auto mb-4">
              <KeyRound className="w-9 h-9 text-white" />
            </div>
            <h3 className="text-2xl sm:text-3xl font-black text-[#071E44] tracking-tight">{c.pinModalTitle}</h3>
            <p className="text-base sm:text-lg font-semibold text-slate-500 mt-1.5">{c.pinModalDesc}</p>

            <div className="flex justify-center gap-4 my-6">
              {[0, 1, 2, 3].map((idx) => (
                <div
                  key={idx}
                  className={`w-12 h-12 rounded-2xl border-2 flex items-center justify-center transition-all duration-200 ${
                    idx < pinDigits.length
                      ? 'bg-gradient-to-br from-[#071E44] to-[#0284C7] border-sky-300 scale-105 shadow-lg shadow-sky-500/35'
                      : 'border-sky-200 bg-sky-50/70'
                  }`}
                >
                  <span
                    className={`w-3.5 h-3.5 rounded-full transition-transform duration-200 ${
                      idx < pinDigits.length ? 'bg-white scale-100' : 'bg-sky-200 scale-75'
                    }`}
                  />
                </div>
              ))}
            </div>

            {pinError && (
              <div className="mb-5 rounded-2xl bg-rose-50 border border-rose-200 px-5 py-3 text-base sm:text-lg font-extrabold text-rose-700 animate-toast-in animate-gentle-shake">
                {pinError}
              </div>
            )}

            <div className="grid grid-cols-3 gap-3 max-w-sm mx-auto">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
                <button
                  key={digit}
                  type="button"
                  onClick={() => pressPinKey(digit)}
                  className="btn-azure-white h-16 sm:h-20 rounded-2xl font-black text-2xl sm:text-3xl cursor-pointer"
                >
                  {digit}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  if (pinSubmitTimerRef.current !== null) {
                    window.clearTimeout(pinSubmitTimerRef.current);
                    pinSubmitTimerRef.current = null;
                  }
                  setPinDigits('');
                  setPinError(null);
                }}
                className="btn-azure-soft h-16 sm:h-20 rounded-2xl font-black text-lg sm:text-xl cursor-pointer"
              >
                {c.pinClearBtn}
              </button>
              <button
                type="button"
                onClick={() => pressPinKey('0')}
                className="btn-azure-white h-16 sm:h-20 rounded-2xl font-black text-2xl sm:text-3xl cursor-pointer"
              >
                0
              </button>
              <button
                type="button"
                onClick={() => {
                  if (pinSubmitTimerRef.current !== null) {
                    window.clearTimeout(pinSubmitTimerRef.current);
                    pinSubmitTimerRef.current = null;
                  }
                  setPinDigits((d) => d.slice(0, -1));
                }}
                className="btn-azure-soft h-16 sm:h-20 rounded-2xl font-black text-2xl cursor-pointer"
              >
                ⌫
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Temporary System Error / Rate Limit Popup (strictly separated from Account Not Found) */}
      {scanStage === 'system_error' && !staffModalOpen && (
        <KioskSystemErrorPopup
          reasonCode={systemErrorReason}
          onRescan={handleRestartScan}
          onUsePin={() => {
            setSystemErrorReason(null);
            setScanStage('scanning');
            setPinDigits('');
            setPinError(null);
            setShowPinModal(true);
          }}
          onCallStaff={() => {
            void handleCallStaff();
            handleRestartScan();
          }}
        />
      )}

      {/* Account Not Found -> Automatic Registration Prompt Popup */}
      {scanStage === 'not_found' && !staffModalOpen && (
        <UnregisteredFaceSignupPopup
          scanKey={scanGeneration}
          isSpeaking={isNotFoundVoiceSpeaking}
          onRegisterNewPatient={() => {
            cancelAllKioskVoiceSpeech(modalAudioRef.current);
            setIsNotFoundVoiceSpeaking(false);
            setScanStage('scanning');
            onOpenStaffRegister();
          }}
          onRescan={handleRestartScan}
          onCallStaff={() => {
            void handleCallStaff();
            handleRestartScan();
          }}
        />
      )}

      {/* Verified Patient Confirmation Modal */}
      {verifiedModalPayload && modalCopy && (
        <>
          <div className="pointer-events-none fixed inset-0 z-[55]">
            <GameCelebrationBurst
              triggerKey={`${verifiedModalPayload.patient.id}-${scanGeneration}`}
              variant="unlock"
            />
          </div>
          <KioskVerifiedConfirmationCard
          lang={lang}
          verifiedModalPayload={verifiedModalPayload}
          modalCopy={modalCopy}
          scanGeneration={scanGeneration}
          verifiedAnimDone={verifiedAnimDone}
          voiceMuted={voiceMuted}
          isWelcomeSpeechDone={isWelcomeSpeechDone}
          raisedDuringSpeech={raisedDuringSpeech}
          twoHandCameraReady={twoHandCameraReady}
          twoHandDetectorReady={twoHandDetectorReady}
          twoHandDetected={twoHandDetected}
          twoHandProgress={twoHandProgress}
          leftHandUpState={leftHandUpState}
          rightHandUpState={rightHandUpState}
          ownerGuardBanner={ownerGuardBanner}
          confirmVideoRef={confirmVideoRef}
          confirmCanvasRef={confirmCanvasRef}
          confirmAutoZoomStageRef={confirmAutoZoomStageRef}
          confirmAutoZoomFactor={confirmAutoZoomHudFactor}
          confirmFarSearchActive={confirmFarSearchHud}
          confirmProgressFillRef={confirmProgressFillRef}
          confirmProgressTextRef={confirmProgressTextRef}
          confirmPillLabelRef={confirmPillLabelRef}
          confirmBtnFillRef={confirmBtnFillRef}
          confirmBtnLabelRef={confirmBtnLabelRef}
          backHandSide={verifiedBackHandSide}
          confirmBackBtnFillRef={confirmBackBtnFillRef}
          confirmBackBtnPctRef={confirmBackBtnPctRef}
          onSelectLang={handleSelectLang}
          onToggleVoiceMute={handleToggleVoiceMute}
          onProceedToExercise={() => proceedToExerciseSession(verifiedModalPayload)}
          onBack={handleBackFromVerifiedModal}
          onRejectWrongMatch={handleRejectWrongMatchAndRescan}
        />
        </>
      )}

      {/* About System Modal (Frosted Porcelain Glass Bento) */}
      {showAboutModal && (
        <div className="fixed inset-0 z-50 bg-[#061838]/48 backdrop-blur-md flex items-center justify-center p-4 animate-backdrop-fade">
          <div className="azure-glass-panel w-[94vw] max-w-2xl rounded-[36px] p-7 sm:p-9 relative overflow-hidden animate-popup-spring">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-[#071E44] via-[#0EA5E9] to-[#38BDF8]"
            />
            <button
              type="button"
              onClick={() => setShowAboutModal(false)}
              className="btn-azure-soft absolute top-5 right-5 p-2.5 rounded-full cursor-pointer"
            >
              <X className="w-6 h-6" />
            </button>
            <div className="flex items-center gap-4 mb-6">
              <div className="animate-float-gentle flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-[#071E44] via-[#0F4C81] to-[#0EA5E9] p-1.5 shadow-lg shadow-sky-500/30">
                <DrTechCareLogo variant="icon" className="w-full h-full" />
              </div>
              <div>
                <h3 className="text-2xl sm:text-3xl font-black text-[#071E44] tracking-tight">หมอเทค Dr.Tech.Care AI Kiosk</h3>
                <p className="text-sm sm:text-base font-bold text-[#0284C7]">Clinical Biometrics &amp; Smart Rehab Platform</p>
              </div>
            </div>
            <div className="space-y-2.5 text-sm sm:text-base font-semibold text-slate-700 leading-relaxed">
              <div className="azure-bento-tile rounded-2xl px-4 py-3 flex items-start gap-3">
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-sky-100 text-[#0284C7]">
                  <ScanFace className="w-4 h-4" />
                </span>
                <p>{c.aboutBullet1.replace(/^•\s*/, '')}</p>
              </div>
              <div className="azure-bento-tile rounded-2xl px-4 py-3 flex items-start gap-3">
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-sky-100 text-[#0284C7]">
                  <ShieldCheck className="w-4 h-4" />
                </span>
                <p>
                  {c.aboutBullet2Prefix.replace(/^•\s*/, '')}
                  {supabaseHost}
                  {c.aboutBullet2Suffix}
                </p>
              </div>
              <div className="azure-bento-tile rounded-2xl px-4 py-3 flex items-start gap-3">
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-sky-100 text-[#0284C7]">
                  <Activity className="w-4 h-4" />
                </span>
                <p>{c.aboutBullet3.replace(/^•\s*/, '')}</p>
              </div>
            </div>
            <div className="mt-7 flex flex-col gap-3">
              {onOpenTelemetrySimulator && (
                <button
                  type="button"
                  onClick={() => {
                    setShowAboutModal(false);
                    onOpenTelemetrySimulator();
                  }}
                  className="btn-azure-primary btn-azure-glow azure-btn-stagger-1 w-full py-4 px-6 rounded-2xl text-white text-base sm:text-xl font-black cursor-pointer"
                >
                  {c.aboutTelemetryBtn}
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowAboutModal(false)}
                className="btn-azure-white azure-btn-stagger-2 w-full py-3.5 px-6 rounded-2xl text-base sm:text-xl font-black cursor-pointer"
              >
                {c.aboutCloseBtn}
              </button>
            </div>
          </div>
        </div>
      )}
      <MorTechMascot
        mode="face-login"
        lang={lang}
        hidden={
          staffModalOpen ||
          showPinModal ||
          showAboutModal ||
          Boolean(verifiedModalPayload) ||
          scanStage === 'system_error' ||
          scanStage === 'not_found'
        }
      />
    </div>
  );
}

