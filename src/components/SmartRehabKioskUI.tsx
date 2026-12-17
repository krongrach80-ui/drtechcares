import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  type FaceLandmarker,
  type HandLandmarker,
  type PoseLandmarker,
  type NormalizedLandmark,
} from '@mediapipe/tasks-vision';
import { formatLocalIsoDate } from '@drtechcares/api-client';
import {
  selectClinicalCameraDeviceId,
  selectPrimaryFace,
} from '@drtechcares/face-client';
import {
  computeObjectCoverLayout,
  computeOwnerFaceBoxMetrics,
  type OwnerBiometricTemplate,
  type OwnerFaceBoxMetrics,
  type OwnerLockStatus,
} from '../lib/ownerBiometricLock';
import {
  CLINICAL_HAND_ONE_EURO_PRESET,
  CLINICAL_POSE_ONE_EURO_PRESET,
  AutoBoneBaselineCalibrator,
  ClinicalHandOneEuroFilter,
  ClinicalOneEuroLandmarkFilter,
  ClinicalRotationCycleTracker,
  HOLD_COMPLETED_WAIT_LOWER_BANNER_TH,
  HAND21_CONNECTIONS,
  HAND21_FINGER_CHAINS,
  HAND21_INDEX,
  PHASE_2_LOWER_ARM_PROMPT_BANNER_TH,
  POSE_INDEX,
  WRONG_FORM_LOWER_HANDS_SUBTITLE_TH,
  WRONG_FORM_LOWER_HANDS_TITLE_TH,
  WRONG_FORM_LOWER_HANDS_TTS_TH,
  RustByteTrackPatientLockHandle,
  RustClinicalMotionTracker,
  RustFallSafetyGuard,
  RustRealtimePoseTracker,
  computeDtNormalizedLerpAlpha,
  computeJointAngle3D,
  computePoseTorsoCropNormalized,
  createRepPlaneTrajectoryLockState,
  createWrongFormLowerGateState,
  evaluateActiveWristsLowered,
  formatRepScoredBannerTh,
  glideRenderPoseLandmarks,
  initRustPoseWasm,
  isRustPoseWasmReady,
  parseExerciseCodeAndSide,
  resolveActiveExerciseSide,
  resolveRehabCountMinRomDeg,
  solveElderlyClinicalJointBiomechanics,
  stabilizeArmIdentity,
  stepElderlyHoldAndRepStateMachine,
  stepRepPlaneTrajectoryLock,
  stepWrongFormLowerGate,
  wasmExtractRehabTorsoSig48,
  wasmStepClinicalRomSmoother,
  type RustByteTrackOwnerFaceBox,
  type RustFallSafetyReport,
  type ExerciseSideCode,
  type ElderlyAnatomyBaseline,
  type ElderlyHoldRepState,
  type ElderlySideViolationCode,
  type ElderlyTargetOverlayHint,
  type Hand21Biomechanics,
  type RepPlaneTrajectoryLockState,
  type RotationCycleEvaluation,
  type WrongFormLowerGateReason,
  type WrongFormLowerGateState,
} from '@drtechcares/pose-engine';
import {
  getCachedHandLandmarker,
  getCachedPoseLandmarker,
  getCachedRehabFaceLandmarker,
  getCachedRoiHandLandmarker,
  getNextMonotonicHandDetectTs,
  getNextMonotonicPoseDetectTs,
  getNextMonotonicRehabFaceDetectTs,
  type VisionDelegate,
} from '../lib/biometricVisionCache';
import { MorTechMascot } from './MorTechMascot';
import {
  ArcadeCornerBrackets,
  FloatingScorePopup,
  GameCelebrationBurst,
  GameComboBadge,
} from './GameJuiceEffects';
import { playGameSfx } from '../lib/gameUiSfx';
import {
  computeSingleRepAchievedRomDeg,
  summarizeCompletedRepRomMetrics,
} from '../utils/rehabRepRomMetrics';
import {
  RUST_CLINICAL_TREMOR_MIN_RMS_DEG,
  evaluateRustFallGuardFusion,
  formatRustClinicalHandoverNoteTh,
  resolvePassiveClinicalMotionCueTh,
  type PassiveClinicalMotionCue,
  type RustClinicalTelemetrySnapshot,
} from '../utils/rustClinicalMotionTelemetry';
import {
  HAND_OUT_OF_FRAME_BADGE_TH,
  SKELETON_JOINT_MIN_SCORE,
  applyKinematicSkeletonLock,
  computeCanvasShoulderWidth,
  computeHandRoiCropBox,
  evaluatePoseCanvasSkeletonSafety,
  filterAndAssignDetectedHands,
  isJointValidInFrame,
  mapVideoPointToCoverCanvas,
  projectRoiHandToFullVideo,
  stabilizeStraightArmElbows,
  validateTetheredHandLandmarks21,
} from '../lib/poseSkeletonSafety';
import { DrTechCareLogo } from './DrTechCareLogo';
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BellRing,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  Crosshair,
  Eye,
  EyeOff,
  Gamepad2,
  Hand,
  Mic,
  Pause,
  Play,
  PlusCircle,
  RotateCcw,
  Ruler,
  Shield,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Timer,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  ExpandedCoachModal,
  Zone2PipCoachOverlay,
  Zone4CoachStageAndSteps,
  resolveElderlyLimbCueTh,
} from './AnimatedRehabCoachModel';
import { resolveExercisePostureSpec } from './ExercisePostureGuide';
import { DrTechCareMascot } from './DrTechCareMascot';
import { FaceScanOverlay } from './FaceScanOverlay';
import { SkeletonCanvas } from './SkeletonCanvas';
import { ClinicalAiTelemetryHud } from './ClinicalAiTelemetryHud';
import {
  CaregiverLineAlertPreview,
  type CaregiverAlertPayload,
} from './CaregiverLineAlertPreview';
import {
  OWNER_GUARD_UNAUTHORIZED_TTS_TH,
  projectRawFaceBoxToMirroredCover,
  useAccountOwnerFaceGuard,
  type AccountOwnerIdentityStatus,
  type RehabPoseGuardTelemetry,
} from '../hooks/useAccountOwnerFaceGuard';
import {
  cancelAllKioskVoiceSpeech,
  readStoredKioskVoiceLang,
  readStoredKioskVoiceMuted,
  sanitizeSpeechText,
  subscribeKioskVoiceLang,
  subscribeKioskVoiceMuted,
  translateVoiceCoachText,
  writeStoredKioskVoiceLang,
  writeStoredKioskVoiceMuted,
  type VoiceCoachLanguage,
} from './VoiceCoachBanner';
import {
  REHAB_POST_SPEECH_COOLDOWN_SEC,
  buildRehabExerciseBriefing,
  evaluateBothHandsRaisedForBriefingSkip,
  isRehabExerciseLockedByBriefing,
  playRehabBriefingSpeech,
  stepBriefingSkipHoldState,
  type RehabBriefingPhase,
} from '../utils/rehabExerciseBriefing';
import {
  POSE_TEST_PATIENT,
  applyExerciseSideOverride,
  buildAll15ClinicalExercisePrescriptions,
  getPrescribedLimbPromptTh,
  getPrescribedPlanePromptTh,
  resolveExpectedPlaneForExercise,
  useKioskSocket,
  type DemoPresetId,
  type ExercisePrescriptionOption,
  type ExpectedMovementPlane,
  type PatientSummary,
} from '../hooks/useKioskSocket';
import { isUpperBodyVisibleInFrame } from '../hooks/useEdgeVisionSocket';
import { upsertCourseAutoAssessment } from '../lib/clinicalAssessmentStore';
import {
  buildAssessmentInputFromCourseResult,
  calculateMahidolScoreFromCourse,
} from '../utils/courseClinicalScoring';

export {
  isUpperBodyVisibleInFrame,
  mapVideoPointToCoverCanvas,
  isJointValidInFrame,
  applyKinematicSkeletonLock,
  validateTetheredHandLandmarks21,
  evaluatePoseCanvasSkeletonSafety,
  HAND_OUT_OF_FRAME_BADGE_TH,
};

interface SmartRehabKioskUIProps {
  patient?: PatientSummary | null;
  ownerBiometrics?: OwnerBiometricTemplate | null;
  prescribedExercises?: ExercisePrescriptionOption[];
  isStaffAuthorized?: boolean;
  isPoseTestMode?: boolean;
  /** When true, fills parent flex `100dvh` shell (`flex-1 min-h-0 h-full`) so an outer top bar never pushes total height past 100dvh. */
  embeddedInViewport?: boolean;
  initialExerciseCode?: string | null;
  onBackToAdminPortal?: () => void;
  onBackToOverview?: () => void;
  onSkipToMinigame?: () => void;
  onExerciseCompleted?: (
    exercise: ExercisePrescriptionOption,
    metrics?: {
      peakRomDeg?: number;
      avgRomDeg?: number;
      repAnglesDeg?: number[];
      accuracyPercent?: number;
      detailedScoreOutOf10?: number;
      completedReps?: number;
      sourceSessionId?: string;
      clinicalMotion?: RustClinicalTelemetrySnapshot | null;
    },
  ) => void;
  onAllExercisesCompleted?: () => void;
  onEmergencyStop?: (info: { reason: string; patientId?: string; exerciseNameTh?: string }) => void;
  onOpenStaffPortal?: () => void;
  onOpenLegacyKiosk?: () => void;
  onSwitchAccount?: () => void;
}

const PRIVACY_MODE_STORAGE_KEY = 'drtechcares_kiosk_privacy_v2';
const SKELETON_OVERLAY_STORAGE_KEY = 'drtechcares_kiosk_show_skeleton_v1';

const DEMO_PRESETS: { id: DemoPresetId; label: string; shortLabel: string }[] = [
  { id: 'FACE_SCAN', label: 'Face Scan Login', shortLabel: '1. Face Scan' },
  { id: 'ACTIVE_REP', label: 'Active Exercise', shortLabel: '2. Active' },
  { id: 'TRUNK_LEAN', label: 'Cheating / Trunk Lean', shortLabel: '3. Trunk Lean' },
  { id: 'WRONG_LIMB', label: 'Wrong Arm (ยกผิดข้าง)', shortLabel: '3b. Wrong Arm' },
  { id: 'WRONG_PLANE', label: 'Wrong Plane (ยกผิดทิศทาง)', shortLabel: '3c. Wrong Plane' },
  { id: 'HOLD_PHASE', label: 'Hold Phase', shortLabel: '4. Hold' },
  { id: 'REP_COMPLETED', label: 'Rep Completed', shortLabel: '5. Rep +' },
  { id: 'SET_FINISHED', label: 'Set Finished', shortLabel: '6. Finished' },
  { id: 'MULTI_PERSON', label: 'Multi-Person Alert (2+ คน)', shortLabel: '7. Multi-Person' },
  { id: 'IMPOSTOR', label: 'Impostor Blocked (ผิดคน)', shortLabel: '8. Impostor' },
];

export type FormAssessmentRuleKey =
  | 'limb'
  | 'plane'
  | 'trunk'
  | 'posture'
  | 'velocity'
  | 'identity';

export interface FormAssessmentRulesConfig {
  enabled: boolean;
  limb: boolean;
  plane: boolean;
  trunk: boolean;
  posture: boolean;
  velocity: boolean;
  identity: boolean;
}

export const DEFAULT_FORM_ASSESSMENT_RULES: FormAssessmentRulesConfig = {
  enabled: true,
  limb: true,
  plane: true,
  trunk: true,
  posture: true,
  velocity: true,
  identity: true,
};

const FORM_ASSESSMENT_STORAGE_KEY = 'drtechcares_form_assessment_rules_v1';

export function isFormRuleActive(
  config: FormAssessmentRulesConfig,
  rule: FormAssessmentRuleKey,
): boolean {
  return Boolean(config.enabled && config[rule]);
}

export interface LiveJointMeasurement {
  romDeg: number | null;
  rawPrimaryRomDeg?: number | null;
  leftArmRom?: number | null;
  rightArmRom?: number | null;
  trunkTiltDeg: number;
  sideViolation?: ElderlySideViolationCode;
  sideViolationBannerTh?: string | null;
  wrongSideRaised: boolean;
  oppositeRomDeg: number | null;
  wrongSideBannerTh: string | null;
  wrongPlaneRaised: boolean;
  wrongPlaneBannerTh: string | null;
  xyzVector?: { x: number; y: number; z: number } | null;
  lowVisibilityAlertTh?: string | null;
  postureCompensated?: boolean;
  postureBannerTh?: string | null;
  elbowAngleDeg?: number | null;
  shoulderTiltDeg?: number;
  shoulderHikeRatio?: number;
  neckDropDeg?: number;
  compensations?: string[];
  overlayHint?: ElderlyTargetOverlayHint | null;
  headY?: number | null;
  shoulderMidY?: number | null;
  handBiomechanics?: {
    left: Hand21Biomechanics | null;
    right: Hand21Biomechanics | null;
    active: Hand21Biomechanics | null;
  } | null;
  rotationTelemetry?: {
    mode: 'forearm_turn' | 'shoulder_rotation' | 'shoulder_shrug';
    signedAngleDeg: number | null;
    secondaryRollSignal?: number;
    postureReady: boolean;
  } | null;
}

export interface TorsoAnchorState {
  leftShoulder: NormalizedLandmark;
  rightShoulder: NormalizedLandmark;
  nose?: NormalizedLandmark;
  spanX: number;
}

const LOWER_BODY_POSE_INDICES = [
  POSE_INDEX.LEFT_HIP,
  POSE_INDEX.RIGHT_HIP,
  POSE_INDEX.LEFT_KNEE,
  POSE_INDEX.RIGHT_KNEE,
  POSE_INDEX.LEFT_ANKLE,
  POSE_INDEX.RIGHT_ANKLE,
] as const;

/**
 * Validates anatomical torso landmarks and prevents MediaPipe self-occlusion collapse
 * (e.g., shoulders/hips jumping onto an outstretched hand approaching the camera lens).
 */
export function sanitizeAndStabilizePoseLandmarks(
  rawLandmarks: readonly NormalizedLandmark[],
  prevAnchor: TorsoAnchorState | null,
  targetJoint: ExercisePrescriptionOption['target_joint'],
): { landmarks: NormalizedLandmark[]; anchor: TorsoAnchorState | null; occludedFallback: boolean } {
  const stabilized = rawLandmarks.map((lm) => ({ ...lm }));
  const lSh = stabilized[POSE_INDEX.LEFT_SHOULDER];
  const rSh = stabilized[POSE_INDEX.RIGHT_SHOULDER];
  const nose = stabilized[POSE_INDEX.NOSE];
  const lWrist = stabilized[POSE_INDEX.LEFT_WRIST];
  const rWrist = stabilized[POSE_INDEX.RIGHT_WRIST];

  let occludedFallback = false;
  let nextAnchor = prevAnchor;

  const hasShoulderVis = Boolean(
    lSh && rSh && (lSh.visibility ?? 0) >= 0.15 && (rSh.visibility ?? 0) >= 0.15,
  );
  const rawSpanX = lSh && rSh ? Math.abs(lSh.x - rSh.x) : 0;

  const isWristCollapsedCluster = (wrist: NormalizedLandmark | undefined) => {
    if (!wrist || (wrist.visibility ?? 0) < 0.35 || !lSh || !rSh) return false;
    const dL = Math.hypot(lSh.x - wrist.x, lSh.y - wrist.y);
    const dR = Math.hypot(rSh.x - wrist.x, rSh.y - wrist.y);
    return dL < 0.075 && dR < 0.075;
  };

  const shouldersAnatomical =
    hasShoulderVis &&
    rawSpanX >= 0.085 &&
    !isWristCollapsedCluster(rWrist) &&
    !isWristCollapsedCluster(lWrist);

  if (shouldersAnatomical && lSh && rSh) {
    nextAnchor = {
      leftShoulder: { ...lSh },
      rightShoulder: { ...rSh },
      nose:
        nose && (nose.visibility ?? 0) >= 0.25
          ? { ...nose }
          : prevAnchor?.nose
            ? { ...prevAnchor.nose }
            : undefined,
      spanX: rawSpanX,
    };
  } else if (prevAnchor) {
    occludedFallback = true;
    stabilized[POSE_INDEX.LEFT_SHOULDER] = {
      ...prevAnchor.leftShoulder,
      visibility: Math.max(0.65, prevAnchor.leftShoulder.visibility ?? 0.65),
    };
    stabilized[POSE_INDEX.RIGHT_SHOULDER] = {
      ...prevAnchor.rightShoulder,
      visibility: Math.max(0.65, prevAnchor.rightShoulder.visibility ?? 0.65),
    };
    if (prevAnchor.nose) {
      const midX = (prevAnchor.leftShoulder.x + prevAnchor.rightShoulder.x) / 2;
      const midY = (prevAnchor.leftShoulder.y + prevAnchor.rightShoulder.y) / 2;
      const noseOk =
        nose &&
        (nose.visibility ?? 0) >= 0.25 &&
        Math.hypot(nose.x - midX, nose.y - midY) <= prevAnchor.spanX * 1.85;
      if (!noseOk) {
        stabilized[POSE_INDEX.NOSE] = {
          ...prevAnchor.nose,
          visibility: Math.max(0.65, prevAnchor.nose.visibility ?? 0.65),
        };
      }
    }
  }

  const effLSh = stabilized[POSE_INDEX.LEFT_SHOULDER];
  const effRSh = stabilized[POSE_INDEX.RIGHT_SHOULDER];

  // Suppress anatomically impossible chest/hand-height hallucinated hips/knees/ankles across all exercises
  const maxShY = effLSh && effRSh ? Math.max(effLSh.y, effRSh.y) : 0.5;
  for (const lowerIdx of LOWER_BODY_POSE_INDICES) {
    const lm = stabilized[lowerIdx];
    const isHipIdx = lowerIdx === POSE_INDEX.LEFT_HIP || lowerIdx === POSE_INDEX.RIGHT_HIP;
    const maxHallucinatedOffset = isHipIdx ? 0.05 : 0.12;
    if (lm && lm.y <= maxShY + maxHallucinatedOffset) {
      stabilized[lowerIdx] = { ...lm, visibility: 0 };
    }
  }

  // Repair overhead out-of-frame wrist foldback when hand exits the top of the camera frame
  if (targetJoint === 'left_shoulder' || targetJoint === 'right_shoulder') {
    const shIdx =
      targetJoint === 'left_shoulder' ? POSE_INDEX.LEFT_SHOULDER : POSE_INDEX.RIGHT_SHOULDER;
    const elbowIdx =
      targetJoint === 'left_shoulder' ? POSE_INDEX.LEFT_ELBOW : POSE_INDEX.RIGHT_ELBOW;
    const wristIdx =
      targetJoint === 'left_shoulder' ? POSE_INDEX.LEFT_WRIST : POSE_INDEX.RIGHT_WRIST;
    const activeSh = stabilized[shIdx];
    const activeElbow = stabilized[elbowIdx];
    const activeWrist = stabilized[wristIdx];
    if (
      activeSh &&
      activeElbow &&
      (activeElbow.visibility ?? 0) >= 0.3 &&
      activeElbow.y < activeSh.y - 0.08 &&
      activeWrist &&
      activeWrist.y > activeElbow.y + 0.08 &&
      (activeWrist.visibility ?? 0) < 0.65
    ) {
      stabilized[wristIdx] = {
        x: activeElbow.x + (activeElbow.x - activeSh.x) * 0.85,
        y: activeElbow.y + (activeElbow.y - activeSh.y) * 0.85,
        z:
          activeElbow.z !== undefined && activeSh.z !== undefined
            ? activeElbow.z + (activeElbow.z - activeSh.z) * 0.85
            : (activeElbow.z ?? 0),
        visibility: Math.max(0.55, activeElbow.visibility ?? 0.55),
      };
    }
  }

  return { landmarks: stabilized, anchor: nextAnchor, occludedFallback };
}

export type ExerciseJointMode =
  | 'elbow'
  | 'cross_body'
  | 'scap_protract'
  | 'clasped_push'
  | 'hand_to_head'
  | 'forearm_turn'
  | 'wrist_finger'
  | 'thumb_pinch'
  | 'shoulder_rotation'
  | 'shoulder_shrug'
  | 'bilateral_raise'
  | 'neck'
  | 'neck_turn'
  | 'default';

export interface ExerciseMetaHint {
  exercise_id?: string;
  catalog_exercise_id?: string;
  effective_code?: string;
  code?: string;
  prescribed_side?: ExerciseSideCode | string;
  side?: string | null;
  target_side?: string | null;
  name_th?: string;
  name_en?: string;
  target_joint?: string;
  expected_plane?: ExpectedMovementPlane;
}

export function resolveExerciseSideFromMeta(
  exerciseMeta?: ExerciseMetaHint,
  targetJoint?: string,
  expectedPlane?: ExpectedMovementPlane,
): ExerciseSideCode | undefined {
  const canonical = resolveActiveExerciseSide(
    exerciseMeta,
    undefined,
    targetJoint,
    expectedPlane,
  );
  if (canonical) return canonical;
  const jointMode = classifyExerciseJointMode(exerciseMeta);
  if (
    jointMode === 'bilateral_raise' ||
    jointMode === 'clasped_push' ||
    jointMode === 'shoulder_shrug' ||
    jointMode === 'neck_turn'
  ) {
    return 'BOTH';
  }
  return undefined;
}

export function classifyExerciseJointMode(
  exerciseMeta?: ExerciseMetaHint,
): ExerciseJointMode {
  if (!exerciseMeta) return 'default';
  const id = (exerciseMeta.catalog_exercise_id || exerciseMeta.exercise_id || '').toLowerCase();
  const name = `${exerciseMeta.name_th ?? ''} ${exerciseMeta.name_en ?? ''}`.toLowerCase();
  if (
    id.includes('hand_to_head') ||
    name.includes('แตะศีรษะ') ||
    name.includes('หวีผม') ||
    name.includes('hand-to-head')
  ) {
    return 'hand_to_head';
  }
  if (
    id.includes('forward_push') ||
    name.includes('ดันแขนตรงไปด้านหน้า') ||
    name.includes('ดันเหยียดแขนไปด้านหน้า') ||
    name.includes('forward push') ||
    name.includes('forward elbow push')
  ) {
    return 'clasped_push';
  }
  if (
    id.includes('elb') ||
    name.includes('ข้อศอก') ||
    name.includes('elbow')
  ) {
    return 'elbow';
  }
  if (
    id.includes('cross_body') ||
    name.includes('ไขว้หน้าอก') ||
    name.includes('cross-body')
  ) {
    return 'cross_body';
  }
  if (
    id.includes('scap_protract') ||
    name.includes('ผลักสะบัก') ||
    name.includes('ยื่นมือเอื้อมไปด้านหน้า') ||
    name.includes('protraction')
  ) {
    return 'scap_protract';
  }
  if (
    id.includes('arm_raise') ||
    id.includes('bilateral_arm_raise') ||
    name.includes('ประสานมือ') ||
    name.includes('bilateral')
  ) {
    return 'bilateral_raise';
  }
  if (
    id.includes('sh_rot') ||
    name.includes('หมุนข้อไหล่') ||
    name.includes('shoulder rotation')
  ) {
    return 'shoulder_rotation';
  }
  if (
    id.includes('forearm_turn') ||
    name.includes('คว่ำ') ||
    name.includes('หงายมือ') ||
    name.includes('supination')
  ) {
    return 'forearm_turn';
  }
  if (
    id.includes('thumb_pinch') ||
    name.includes('จีบนิ้ว') ||
    name.includes('pinch')
  ) {
    return 'thumb_pinch';
  }
  if (
    id.includes('wrist_finger') ||
    name.includes('กระดกข้อมือ') ||
    name.includes('wrist & finger')
  ) {
    return 'wrist_finger';
  }
  if (
    id.includes('shrug_roll') ||
    name.includes('ยักไหล่') ||
    name.includes('shoulder shrug')
  ) {
    return 'shoulder_shrug';
  }
  if (
    id.includes('neck_turn') ||
    name.includes('หันคอ') ||
    name.includes('neck rotation')
  ) {
    return 'neck_turn';
  }
  if (
    id.includes('neck') ||
    name.includes('เอียงคอ') ||
    name.includes('neck')
  ) {
    return 'neck';
  }
  return 'default';
}

export function measureLiveJointAngleAndTilt(
  landmarks: readonly NormalizedLandmark[],
  targetJoint: ExercisePrescriptionOption['target_joint'],
  expectedPlane: ExpectedMovementPlane = 'any',
  worldLandmarks?: readonly NormalizedLandmark[],
  exerciseMeta?: ExerciseMetaHint,
  rehabOptions?: {
    handLandmarksBySide?: {
      left?: readonly NormalizedLandmark[];
      right?: readonly NormalizedLandmark[];
    };
    handWorldLandmarksBySide?: {
      left?: readonly NormalizedLandmark[];
      right?: readonly NormalizedLandmark[];
    };
    baseline?: ElderlyAnatomyBaseline;
    targetRomDeg?: number;
    videoAspect?: number;
  },
): LiveJointMeasurement {
  const UPPER_MIN_VIS = 0.02;
  const jointMode = classifyExerciseJointMode(exerciseMeta);
  if (targetJoint !== 'left_knee' && targetJoint !== 'right_knee') {
    const inferredSide = resolveExerciseSideFromMeta(exerciseMeta, targetJoint, expectedPlane);
    const solved = solveElderlyClinicalJointBiomechanics({
      landmarks,
      worldLandmarks,
      handLandmarksBySide: rehabOptions?.handLandmarksBySide,
      handWorldLandmarksBySide: rehabOptions?.handWorldLandmarksBySide,
      targetJoint,
      exerciseSide: inferredSide,
      expectedPlane,
      targetRomDeg: rehabOptions?.targetRomDeg,
      jointMode,
      baseline: rehabOptions?.baseline,
      videoAspect: rehabOptions?.videoAspect,
    });
    if (solved.wrongSideRaised) {
      solved.wrongSideBannerTh =
        solved.sideViolationBannerTh ??
        getPrescribedLimbPromptTh(targetJoint, expectedPlane, inferredSide).bannerAlertTh;
    }
    if (solved.wrongPlaneRaised) {
      solved.wrongPlaneBannerTh = getPrescribedPlanePromptTh(expectedPlane).bannerAlertTh;
    }
    return solved;
  }

  const lSh = landmarks[POSE_INDEX.LEFT_SHOULDER];
  const rSh = landmarks[POSE_INDEX.RIGHT_SHOULDER];
  const lHip = landmarks[POSE_INDEX.LEFT_HIP];
  const rHip = landmarks[POSE_INDEX.RIGHT_HIP];
  let trunkTiltDeg = 2.0;
  if (lSh && rSh && lHip && rHip && (lHip.visibility ?? 0) >= 0.2 && (rHip.visibility ?? 0) >= 0.2) {
    const midShX = (lSh.x + rSh.x) / 2;
    const midShY = (lSh.y + rSh.y) / 2;
    const midHipX = (lHip.x + rHip.x) / 2;
    const midHipY = (lHip.y + rHip.y) / 2;
    trunkTiltDeg = Math.abs(
      (Math.atan2(midShX - midHipX, Math.max(0.05, midHipY - midShY)) * 180) / Math.PI,
    );
  }
  let romDeg: number | null = null;
  let lowVisibilityAlertTh: string | null = null;

  if (targetJoint === 'left_knee' || targetJoint === 'right_knee') {
    const isLeft = targetJoint === 'left_knee';
    const hipIdx = isLeft ? POSE_INDEX.LEFT_HIP : POSE_INDEX.RIGHT_HIP;
    const kneeIdx = isLeft ? POSE_INDEX.LEFT_KNEE : POSE_INDEX.RIGHT_KNEE;
    const ankleIdx = isLeft ? POSE_INDEX.LEFT_ANKLE : POSE_INDEX.RIGHT_ANKLE;
    const hip = landmarks[hipIdx];
    const knee = landmarks[kneeIdx];
    const ankle = landmarks[ankleIdx];
    const KNEE_JOINT_MIN_VIS = 0.55;
    const hasShouldersForOrder = Boolean(
      lSh && rSh && (lSh.visibility ?? 0) >= 0.35 && (rSh.visibility ?? 0) >= 0.35,
    );
    const maxShY = hasShouldersForOrder && lSh && rSh ? Math.max(lSh.y, rSh.y) : 0;
    const anatomicalOrderOk = Boolean(
      hip &&
      knee &&
      ankle &&
      (!hasShouldersForOrder || hip.y > maxShY + 0.10) &&
      knee.y >= hip.y - 0.08 &&
      ankle.y > knee.y + 0.06,
    );
    const inFrameKneeJoint = Boolean(
      hip &&
      knee &&
      ankle &&
      (hip.visibility ?? 0) >= KNEE_JOINT_MIN_VIS &&
      (knee.visibility ?? 0) >= KNEE_JOINT_MIN_VIS &&
      (ankle.visibility ?? 0) >= KNEE_JOINT_MIN_VIS &&
      hip.y <= 0.96 &&
      knee.y <= 0.96 &&
      ankle.y <= 0.96 &&
      anatomicalOrderOk,
    );
    if (inFrameKneeJoint && hip && knee && ankle) {
      const wHip = worldLandmarks?.[hipIdx];
      const wKnee = worldLandmarks?.[kneeIdx];
      const wAnkle = worldLandmarks?.[ankleIdx];
      const hasValidWorldKnee = Boolean(
        wHip &&
        wKnee &&
        wAnkle &&
        Math.hypot(wHip.x - wKnee.x, wHip.y - wKnee.y, (wHip.z ?? 0) - (wKnee.z ?? 0)) >= 0.08 &&
        Math.hypot(wAnkle.x - wKnee.x, wAnkle.y - wKnee.y, (wAnkle.z ?? 0) - (wKnee.z ?? 0)) >= 0.08,
      );
      romDeg =
        hasValidWorldKnee && wHip && wKnee && wAnkle
          ? computeJointAngle3D(wHip, wKnee, wAnkle)
          : computeJointAngle3D(hip, knee, ankle);
    } else {
      lowVisibilityAlertTh = 'มองไม่เห็นสะโพก-เข่า-ข้อเท้าชัดเจน กรุณาถอยห่างจากกล้องให้เห็นช่วงข้อต่อครบ';
    }
  }

  return {
    romDeg,
    rawPrimaryRomDeg: romDeg,
    trunkTiltDeg: Number(trunkTiltDeg.toFixed(1)),
    wrongSideRaised: false,
    oppositeRomDeg: null,
    wrongSideBannerTh: null,
    wrongPlaneRaised: false,
    wrongPlaneBannerTh: null,
    xyzVector: null,
    lowVisibilityAlertTh,
    postureCompensated: false,
    postureBannerTh: null,
    elbowAngleDeg: null,
    shoulderTiltDeg: 0,
    headY: landmarks[POSE_INDEX.NOSE] && (landmarks[POSE_INDEX.NOSE].visibility ?? 0) >= UPPER_MIN_VIS ? landmarks[POSE_INDEX.NOSE].y : null,
    shoulderMidY: lSh && rSh ? (lSh.y + rSh.y) / 2 : null,
  };
}

export interface UnifiedCoachingBannerSpec {
  tone: 'emerald' | 'sky' | 'amber' | 'rose' | 'slate';
  titleTh: string;
  subtitleTh: string;
  badgeTh?: string;
  suggestedRomDeg?: number | null;
  fatigueRestSec?: number;
  showSafetyAcknowledge?: boolean;
}

/**
 * Resolves a single non-overlapping coaching banner rendered cleanly BELOW the camera
 * viewport using canonical exercise side resolution so BOTH/LEFT exercises never show right-arm warnings.
 */
export function resolveUnifiedKioskCoachingBanner(params: {
  exercise: ExerciseMetaHint & { name_th: string; name_en: string; hold_sec: number; target_reps: number; target_rom_deg: number };
  expectedPlane: ExpectedMovementPlane;
  kioskState: string;
  wrongLimbAlert: boolean;
  wrongPlaneAlert: boolean;
  trunkLeanAlert: boolean;
  shoulderHikeAlert: boolean;
  tooFastAlert: boolean;
  isMultiPerson: boolean;
  isImpostor: boolean;
  ownerRehabGuardAlert?: { text: string; status: string } | null;
  rehabSafetyAlert?: { type: string; messageTh: string; suggestedRom?: number } | null;
  fatigueRestSec?: number;
  safetyGuardBannerTh?: string | null;
  framingHintTh?: string | null;
  repSuccessToastTh?: string | null;
  holdRemainingSec: number;
  holdTargetSec: number;
  currentRomDeg: number;
  targetRomDeg: number;
  validReps: number;
  targetReps: number;
  calibrationMessageTh?: string | null;
  wrongFormLowerLock?: {
    locked: boolean;
    reason: WrongFormLowerGateReason;
    detailTh: string | null;
  } | null;
}): UnifiedCoachingBannerSpec {
  const activeSide =
    resolveExerciseSideFromMeta(params.exercise, params.exercise.target_joint, params.expectedPlane) ??
    (/both|ทั้งสองข้าง|ทั้ง\s*2\s*ข้าง|ประสานมือ|clasped/i.test(
      `${params.exercise.name_th} ${params.exercise.name_en}`,
    )
      ? 'BOTH'
      : undefined);

  if (params.ownerRehabGuardAlert && params.ownerRehabGuardAlert.status === 'MULTI_PERSON') {
    return {
      tone: 'amber',
      titleTh: params.ownerRehabGuardAlert.text,
      subtitleTh: 'กรุณาให้ผู้ป่วยเจ้าของบัญชีฝึกเพียงลำพังหน้ากล้องครับ',
      badgeTh: 'PAUSED',
    };
  }

  if (params.isImpostor || params.isMultiPerson) {
    return {
      tone: params.isImpostor ? 'rose' : 'amber',
      titleTh: params.isImpostor
        ? 'ผู้ใช้งานไม่ใช่คนไข้ที่ลงทะเบียนไว้'
        : 'พบมากกว่า 1 คนในเฟรม • ระบบหยุดนับชั่วคราว',
      subtitleTh: params.isImpostor
        ? 'กรุณาให้คนไข้ตัวจริงเข้าฝึกครับ ระบบจะไม่นับรอบให้บุคคลอื่น'
        : 'กรุณาให้คนไข้ยืนหน้ากล้องเพียงลำพัง ระบบจึงจะนับรอบการฝึกต่อครับ',
      badgeTh: params.isImpostor ? 'LOCKED' : 'PAUSED',
    };
  }

  if (params.wrongFormLowerLock?.locked) {
    return {
      tone: 'rose',
      titleTh: WRONG_FORM_LOWER_HANDS_TITLE_TH,
      subtitleTh: params.wrongFormLowerLock.detailTh ?? WRONG_FORM_LOWER_HANDS_SUBTITLE_TH,
      badgeTh: 'เอามือลงก่อน',
    };
  }

  if (params.wrongLimbAlert) {
    const mode = classifyExerciseJointMode(params.exercise);
    if (mode === 'neck' || mode === 'neck_turn') {
      const verb = mode === 'neck_turn' ? 'หันศีรษะ' : 'เอียงคอ';
      if (activeSide === 'LEFT') {
        return {
          tone: 'rose',
          titleTh: `ท่านี้${verb}ไปทางซ้าย (Left Side Only)`,
          subtitleTh: `กรุณาค่อยๆ ${verb}ไปทางด้านซ้ายครับ`,
          badgeTh: 'LEFT ONLY',
        };
      }
      if (activeSide === 'RIGHT') {
        return {
          tone: 'rose',
          titleTh: `ท่านี้${verb}ไปทางขวา (Right Side Only)`,
          subtitleTh: `กรุณาค่อยๆ ${verb}ไปทางด้านขวาครับ`,
          badgeTh: 'RIGHT ONLY',
        };
      }
    }
    if (activeSide === 'BOTH') {
      return {
        tone: 'rose',
        titleTh: 'ท่านี้ต้องยกแขนทั้ง 2 ข้างพร้อมกัน (Both Arms)',
        subtitleTh: 'กรุณายกแขนทั้งข้างซ้ายและข้างขวาขึ้นพร้อมกันให้ได้ระดับเดียวกันครับ',
        badgeTh: 'BOTH ARMS',
      };
    }
    if (activeSide === 'LEFT') {
      return {
        tone: 'rose',
        titleTh: 'ท่านี้ฝึกเฉพาะข้างซ้าย (Left Arm Only)',
        subtitleTh: 'กรุณาลดแขนขวาลงข้างลำตัว และยกเฉพาะแขนซ้ายข้างเดียวครับ',
        badgeTh: 'LEFT ONLY',
      };
    }
    return {
      tone: 'rose',
      titleTh: 'ท่านี้ฝึกเฉพาะข้างขวา (Right Arm Only)',
      subtitleTh: 'กรุณาลดแขนซ้ายลงข้างลำตัว และยกเฉพาะแขนขวาข้างเดียวครับ',
      badgeTh: 'RIGHT ONLY',
    };
  }

  if (params.wrongPlaneAlert) {
    const planePrompt = getPrescribedPlanePromptTh(params.expectedPlane);
    return {
      tone: 'amber',
      titleTh: `เคลื่อนไหวผิดทิศทาง — กรุณา${planePrompt.requiredPlaneTh}`,
      subtitleTh: planePrompt.bannerAlertTh,
      badgeTh: `กำลัง${planePrompt.wrongPlaneTh}`,
    };
  }

  if (params.repSuccessToastTh && params.repSuccessToastTh.includes('ได้ +1 แต้มแล้ว')) {
    return {
      tone: 'emerald',
      titleTh: params.repSuccessToastTh,
      subtitleTh: 'ค้างครบเวลาแล้ว! ลดแขนลงข้างลำตัวเพื่อเริ่มนับรอบถัดไป',
      badgeTh: `${params.validReps}/${params.targetReps} REPS • ครบ!`,
    };
  }

  const waitLowerRequested = Boolean(
    params.repSuccessToastTh &&
      (params.repSuccessToastTh.includes('เอาแขนลง') || params.repSuccessToastTh.includes('ค้างครบ')),
  );
  if (waitLowerRequested || (params.kioskState === 'HOLD_PHASE' && params.holdRemainingSec <= 0)) {
    return {
      tone: 'sky',
      titleTh: 'ค้างครบเวลาแล้ว! ค่อยๆ เอาแขนลงข้างลำตัวเพื่อนับ +1 ครั้ง',
      subtitleTh: 'ลดแขนลงกลับสู่ท่าพักช้าๆ เพื่อเตรียมพร้อมรอบถัดไป',
      badgeTh: 'WAIT LOWER',
    };
  }

  if (params.repSuccessToastTh || params.kioskState === 'REP_COMPLETED' || params.kioskState === 'SET_FINISHED') {
    return {
      tone: 'emerald',
      titleTh:
        params.repSuccessToastTh ??
        `ได้ +1 แต้มแล้ว! (รวม ${params.validReps}/${params.targetReps} ครั้ง) • กรุณาเอาแขนลงข้างลำตัวเพื่อเริ่มนับรอบถัดไป`,
      subtitleTh: 'ลดแขนลงกลับสู่ท่าพักเพื่อเริ่มนับรอบถัดไปครับ',
      badgeTh: `${params.validReps}/${params.targetReps} REPS`,
    };
  }

  if (params.kioskState === 'HOLD_PHASE') {
    const elapsedSec = Math.max(0, params.holdTargetSec - params.holdRemainingSec);
    return {
      tone: 'emerald',
      titleTh: `กำลังค้างท่าเป้าหมาย — ${elapsedSec.toFixed(1)} / ${params.holdTargetSec.toFixed(1)} วินาที`,
      subtitleTh: 'ค้างไว้ให้นิ่งที่สุดครับ ถึงเป้าแล้วจะบวก +1 ครั้งทันที',
      badgeTh: `${params.holdRemainingSec.toFixed(1)}s LEFT`,
    };
  }

  if (
    params.trunkLeanAlert ||
    params.shoulderHikeAlert ||
    params.tooFastAlert ||
    (params.rehabSafetyAlert && params.rehabSafetyAlert.type !== 'emergency') ||
    params.safetyGuardBannerTh ||
    (params.fatigueRestSec ?? 0) > 0
  ) {
    const titleTh =
      params.rehabSafetyAlert?.messageTh ??
      params.safetyGuardBannerTh ??
      (params.trunkLeanAlert
        ? 'ลำตัวเอียงมากกว่า 18° — กรุณาค่อยๆ ปรับลำตัวให้ตรงครับ'
        : params.shoulderHikeAlert
          ? 'ผ่อนคลายหัวไหล่ลงเล็กน้อยครับ'
          : 'เคลื่อนไหวช้าลงนิดนึงครับ ไม่ต้องฝืนยกสูงเกินไปนะครับ');
    const subtitleTh = 'ตัวนับเวลายังคงทำงานต่อตามปกติครับ';
    return {
      tone: 'amber',
      titleTh,
      subtitleTh,
      suggestedRomDeg: params.rehabSafetyAlert?.suggestedRom ?? null,
      fatigueRestSec: params.fatigueRestSec ?? 0,
      showSafetyAcknowledge: Boolean(params.rehabSafetyAlert || (params.fatigueRestSec ?? 0) > 0),
    };
  }

  if (params.framingHintTh || params.calibrationMessageTh) {
    return {
      tone: 'amber',
      titleTh: params.framingHintTh ?? params.calibrationMessageTh ?? 'กรุณาจัดตำแหน่งร่างกายหน้ากล้อง',
      subtitleTh: 'ยืนห่างกล้อง ~1.8–2.2 เมตร ให้กล้องเห็นศีรษะ ไหล่ และลำตัวชัดเจน',
    };
  }

  const bannerJointMode = classifyExerciseJointMode(params.exercise);
  const bannerIsRotation =
    bannerJointMode === 'forearm_turn' ||
    bannerJointMode === 'shoulder_rotation' ||
    bannerJointMode === 'shoulder_shrug';
  const bannerMinCountDeg = Math.round(
    resolveRehabCountMinRomDeg(params.targetRomDeg, {
      isKneeFlex:
        Boolean(params.exercise.target_joint?.includes('knee')) && params.targetRomDeg < 140,
      isRotation: bannerIsRotation,
    }),
  );

  const movePrompt =
    bannerJointMode === 'neck'
      ? activeSide === 'LEFT'
        ? `ค่อยๆ เอียงคอไปด้านซ้ายให้ถึง ${bannerMinCountDeg}° ขึ้นไป`
        : activeSide === 'RIGHT'
          ? `ค่อยๆ เอียงคอไปด้านขวาให้ถึง ${bannerMinCountDeg}° ขึ้นไป`
          : `ค่อยๆ เอียงศีรษะไปด้านข้างให้ถึง ${bannerMinCountDeg}° ขึ้นไป`
      : bannerJointMode === 'neck_turn'
        ? activeSide === 'LEFT'
          ? `ค่อยๆ หันศีรษะมองด้านซ้ายให้ถึง ${bannerMinCountDeg}° ขึ้นไป`
          : activeSide === 'RIGHT'
            ? `ค่อยๆ หันศีรษะมองด้านขวาให้ถึง ${bannerMinCountDeg}° ขึ้นไป`
            : `ค่อยๆ หันศีรษะมองด้านข้างให้ถึง ${bannerMinCountDeg}° ขึ้นไป`
        : bannerJointMode === 'shoulder_shrug'
          ? `ยักและหมุนหัวไหล่ขึ้นเป็นวงกลมให้ถึง ${bannerMinCountDeg}° ขึ้นไป`
          : bannerJointMode === 'elbow'
            ? activeSide === 'BOTH'
              ? `พับข้อศอกทั้ง 2 ข้างเข้าหาไหล่ให้ถึง ${bannerMinCountDeg}° ขึ้นไป`
              : `พับข้อศอก${activeSide === 'LEFT' ? 'ซ้าย' : 'ขวา'}เข้าหาไหล่ให้ถึง ${bannerMinCountDeg}° ขึ้นไป`
            : bannerJointMode === 'forearm_turn'
              ? `พลิกหงาย-คว่ำฝ่ามือ${activeSide === 'LEFT' ? 'ซ้าย' : activeSide === 'RIGHT' ? 'ขวา' : ''}ให้ครบจังหวะ (${bannerMinCountDeg}° ขึ้นไป)`
              : bannerJointMode === 'wrist_finger'
                ? `กระดกข้อมือพร้อมกางนิ้วทั้ง 5 นิ้วให้ถึง ${bannerMinCountDeg}° ขึ้นไป`
                : bannerJointMode === 'thumb_pinch'
                  ? `จีบปลายนิ้วโป้งแตะปลายนิ้วให้ถึง ${bannerMinCountDeg}° ขึ้นไป`
                  : bannerJointMode === 'shoulder_rotation'
                    ? `แนบศอกชิดลำตัวแล้วหมุนปลายแขนออกด้านข้างให้ถึง ${bannerMinCountDeg}° ขึ้นไป`
                    : bannerJointMode === 'cross_body'
                      ? `เอื้อมมือข้ามหน้าอกแตะไหล่ฝั่งตรงข้ามให้ถึง ${bannerMinCountDeg}° ขึ้นไป`
                      : bannerJointMode === 'scap_protract'
                        ? `เหยียดแขนระดับอกแล้วดันไปด้านหน้าให้ถึง ${bannerMinCountDeg}° ขึ้นไป`
                        : bannerJointMode === 'clasped_push'
                          ? `ประสานมือระดับอกแล้วดันเหยียดศอกตรงไปด้านหน้า (${bannerMinCountDeg}° ขึ้นไป)`
                          : bannerJointMode === 'hand_to_head'
                            ? `ยกมือขึ้นแตะศีรษะช้าๆ ให้ถึง ${bannerMinCountDeg}° ขึ้นไป`
                            : activeSide === 'BOTH'
                              ? `ยกแขนทั้ง 2 ข้างขึ้นพร้อมกันถึง ${bannerMinCountDeg}° ขึ้นไป`
                              : activeSide === 'LEFT'
                                ? `ยกแขนข้างซ้ายขึ้นถึง ${bannerMinCountDeg}° ขึ้นไป`
                                : activeSide === 'RIGHT'
                                  ? `ยกแขนข้างขวาขึ้นถึง ${bannerMinCountDeg}° ขึ้นไป`
                                  : `เคลื่อนไหวตามท่าทางเป้าหมาย (${bannerMinCountDeg}° ขึ้นไป)`;

  return {
    tone: 'emerald',
    titleTh: movePrompt,
    subtitleTh: `มุมปัจจุบัน ${Math.round(params.currentRomDeg)}° • เริ่มนับที่ ${bannerMinCountDeg}° ขึ้นไป (เป้าสูงสุด ${Math.round(params.targetRomDeg)}°) • ค้าง ${params.holdTargetSec.toFixed(1)} วินาที`,
    badgeTh: `${Math.round(params.currentRomDeg)}° / ${Math.round(params.targetRomDeg)}°`,
  };
}

/**
 * Smooths noisy joint ROM readings with a compact anti-jitter deadband and instant
 * fast-pursuit slew rate so gauge arcs and degree readouts lock onto rapid arm motion.
 */
export function stepSmoothRomAngle(
  currentRom: number | null,
  targetRom: number,
  dtMs: number,
): number {
  const rustSmoothed = wasmStepClinicalRomSmoother(currentRom, targetRom, dtMs);
  if (rustSmoothed !== null && Number.isFinite(rustSmoothed)) {
    return rustSmoothed;
  }
  const safeTarget = Math.max(0, Math.min(180, targetRom));
  if (currentRom === null || !Number.isFinite(currentRom)) {
    return safeTarget;
  }
  const safeDt = Math.min(100, Math.max(1, dtMs));
  const rawDelta = safeTarget - currentRom;
  const absDelta = Math.abs(rawDelta);
  // Exact boundary endpoint lock: never trap displayed ROM at 179.6 deg or 0.3 deg inside deadband!
  if (safeTarget >= 179.6 && absDelta <= 1.2) {
    return 180;
  }
  if (safeTarget <= 0.4 && absDelta <= 1.2) {
    return 0;
  }
  // Tight deadband of 0.35 deg suppresses stationary jitter while locking onto motion without lag
  if (absDelta < 0.35) {
    return currentRom;
  }
  // Instant fast-pursuit filter (tau: 3..12ms) + high slew cap (1800 deg/s)
  const adaptiveTau = absDelta >= 12 ? 3 : absDelta >= 4 ? 6 : 12;
  const alpha = 1 - Math.exp(-safeDt / adaptiveTau);
  const emaStep = rawDelta * alpha;
  const maxStep = (1800 * safeDt) / 1000;
  const step = emaStep > 0 ? Math.min(emaStep, maxStep) : Math.max(emaStep, -maxStep);
  const next = Math.max(0, Math.min(180, currentRom + step));
  if (safeTarget >= 179.8 && next >= 179.4) return 180;
  if (safeTarget <= 0.2 && next <= 0.6) return 0;
  return next;
}

export interface LandmarkSmootherOptions {
  alpha?: number;
  adaptive?: boolean;
  minAlpha?: number;
  maxAlpha?: number;
  velocityScale?: number;
}

/**
 * Dual-mode EMA & Velocity-based Adaptive EMA smoother over (N, 3) pose [x, y, z] coordinates.
 */
export class LandmarkSmoother {
  alpha: number;
  adaptive: boolean;
  minAlpha: number;
  maxAlpha: number;
  velocityScale: number;
  private smoothedCoords: Array<[number, number, number]> | null = null;

  constructor(options: LandmarkSmootherOptions = {}) {
    this.alpha = options.alpha ?? 0.3;
    this.adaptive = options.adaptive ?? true;
    this.minAlpha = options.minAlpha ?? 0.1;
    this.maxAlpha = options.maxAlpha ?? 0.8;
    this.velocityScale = options.velocityScale ?? 15.0;
  }

  apply(currentLandmarks: readonly NormalizedLandmark[]): NormalizedLandmark[] {
    if (currentLandmarks.length === 0) return [];
    if (!this.smoothedCoords || this.smoothedCoords.length !== currentLandmarks.length) {
      this.smoothedCoords = currentLandmarks.map((lm) => [lm.x, lm.y, lm.z ?? 0]);
      return currentLandmarks.map((lm) => ({ ...lm }));
    }

    const nextCoords: Array<[number, number, number]> = [];
    const output: NormalizedLandmark[] = new Array(currentLandmarks.length);

    for (let i = 0; i < currentLandmarks.length; i += 1) {
      const lm = currentLandmarks[i]!;
      const prev = this.smoothedCoords[i]!;
      const curX = lm.x;
      const curY = lm.y;
      const curZ = lm.z ?? 0;
      const isValid =
        Number.isFinite(curX) &&
        Number.isFinite(curY) &&
        Number.isFinite(curZ) &&
        (lm.visibility === undefined || lm.visibility >= 0.05);
      if (!isValid) {
        nextCoords.push([prev[0], prev[1], prev[2]]);
        output[i] = { ...lm };
        continue;
      }

      let effectiveAlpha = this.alpha;
      if (this.adaptive) {
        const velocity = Math.hypot(curX - prev[0], curY - prev[1], curZ - prev[2]);
        effectiveAlpha = Math.max(
          this.minAlpha,
          Math.min(this.maxAlpha, this.minAlpha + velocity * this.velocityScale),
        );
      }

      const sx = effectiveAlpha * curX + (1 - effectiveAlpha) * prev[0];
      const sy = effectiveAlpha * curY + (1 - effectiveAlpha) * prev[1];
      const sz = effectiveAlpha * curZ + (1 - effectiveAlpha) * prev[2];
      nextCoords.push([sx, sy, sz]);
      output[i] = {
        ...lm,
        x: sx,
        y: sy,
        z: sz,
      };
    }

    this.smoothedCoords = nextCoords;
    return output;
  }

  reset(): void {
    this.smoothedCoords = null;
  }
}

/**
 * Zero-delay 1:1 landmark follower: MediaPipe VIDEO mode already applies its internal C++ One-Euro
 * filter, so only sub-pixel stationary tremor (< 0.0015 norm) is damped while active movement snaps 1:1.
 */
export function interpolatePoseLandmarks(
  prev: NormalizedLandmark[] | null,
  next: readonly NormalizedLandmark[],
  dtMs: number,
): NormalizedLandmark[] {
  if (!prev || prev.length !== next.length) {
    return next.map((lm) => ({ ...lm }));
  }
  const safeDt = Math.min(100, Math.max(1, dtMs));
  const jitterAlpha = Math.min(1, 1 - Math.exp(-safeDt / 22));
  return next.map((target, idx) => {
    const cur = prev[idx];
    if (!cur) return { ...target };
    const dx = target.x - cur.x;
    const dy = target.y - cur.y;
    const dist2D = Math.hypot(dx, dy);
    const alpha = dist2D < 0.0015 ? jitterAlpha : dist2D < 0.0025 ? 0.9 : 1.0;
    if (alpha >= 1) {
      return { ...target };
    }
    const vis =
      target.visibility !== undefined
        ? (cur.visibility ?? target.visibility) +
        (target.visibility - (cur.visibility ?? target.visibility)) * alpha
        : cur.visibility;
    return {
      x: cur.x + dx * alpha,
      y: cur.y + dy * alpha,
      z: cur.z + (target.z - cur.z) * alpha,
      visibility: vis,
    };
  });
}

/**
 * High-speed 60FPS Frame-to-Frame Linear Interpolation (`alpha = 0.42`) paired with
 * One-Euro Filter coordinates so live skeletal lines glue tightly to the patient with zero stutter.
 */
export function lerpPoseLandmarksAlpha(
  prev: NormalizedLandmark[] | null,
  targetList: readonly NormalizedLandmark[],
  alpha = 0.42,
): NormalizedLandmark[] {
  if (!prev || prev.length !== targetList.length) {
    return targetList.map((lm) => ({ ...lm }));
  }
  const safeAlpha = Math.max(0.05, Math.min(1, alpha));
  return targetList.map((target, idx) => {
    const cur = prev[idx];
    if (!cur || (cur.visibility ?? 0) < 0.35) return { ...target };
    return {
      x: cur.x + (target.x - cur.x) * safeAlpha,
      y: cur.y + (target.y - cur.y) * safeAlpha,
      z: (cur.z ?? 0) + ((target.z ?? 0) - (cur.z ?? 0)) * safeAlpha,
      visibility: target.visibility ?? cur.visibility,
    };
  });
}

const LIVE_BODY_BONELINE_PAIRS: readonly [number, number][] = [
  [POSE_INDEX.LEFT_SHOULDER, POSE_INDEX.RIGHT_SHOULDER],
  [POSE_INDEX.LEFT_SHOULDER, POSE_INDEX.LEFT_ELBOW],
  [POSE_INDEX.LEFT_ELBOW, POSE_INDEX.LEFT_WRIST],
  [POSE_INDEX.RIGHT_SHOULDER, POSE_INDEX.RIGHT_ELBOW],
  [POSE_INDEX.RIGHT_ELBOW, POSE_INDEX.RIGHT_WRIST],
  [POSE_INDEX.LEFT_SHOULDER, POSE_INDEX.LEFT_HIP],
  [POSE_INDEX.RIGHT_SHOULDER, POSE_INDEX.RIGHT_HIP],
  [POSE_INDEX.LEFT_HIP, POSE_INDEX.RIGHT_HIP],
  [POSE_INDEX.LEFT_HIP, POSE_INDEX.LEFT_KNEE],
  [POSE_INDEX.LEFT_KNEE, POSE_INDEX.LEFT_ANKLE],
  [POSE_INDEX.RIGHT_HIP, POSE_INDEX.RIGHT_KNEE],
  [POSE_INDEX.RIGHT_KNEE, POSE_INDEX.RIGHT_ANKLE],
];

const LIVE_KEYPOINT_INDICES: readonly number[] = [
  POSE_INDEX.LEFT_SHOULDER,
  POSE_INDEX.RIGHT_SHOULDER,
  POSE_INDEX.LEFT_ELBOW,
  POSE_INDEX.RIGHT_ELBOW,
  POSE_INDEX.LEFT_WRIST,
  POSE_INDEX.RIGHT_WRIST,
  POSE_INDEX.LEFT_HIP,
  POSE_INDEX.RIGHT_HIP,
  POSE_INDEX.LEFT_KNEE,
  POSE_INDEX.RIGHT_KNEE,
  POSE_INDEX.LEFT_ANKLE,
  POSE_INDEX.RIGHT_ANKLE,
];

const LIVE_HAND_BONELINE_PAIRS: readonly [number, number][] = [
  [POSE_INDEX.LEFT_WRIST, POSE_INDEX.LEFT_PINKY],
  [POSE_INDEX.LEFT_WRIST, POSE_INDEX.LEFT_INDEX],
  [POSE_INDEX.LEFT_WRIST, POSE_INDEX.LEFT_THUMB],
  [POSE_INDEX.LEFT_PINKY, POSE_INDEX.LEFT_INDEX],
  [POSE_INDEX.RIGHT_WRIST, POSE_INDEX.RIGHT_PINKY],
  [POSE_INDEX.RIGHT_WRIST, POSE_INDEX.RIGHT_INDEX],
  [POSE_INDEX.RIGHT_WRIST, POSE_INDEX.RIGHT_THUMB],
  [POSE_INDEX.RIGHT_PINKY, POSE_INDEX.RIGHT_INDEX],
];

const LIVE_FOOT_BONELINE_PAIRS: readonly [number, number][] = [
  [POSE_INDEX.LEFT_ANKLE, POSE_INDEX.LEFT_HEEL],
  [POSE_INDEX.LEFT_ANKLE, POSE_INDEX.LEFT_FOOT_INDEX],
  [POSE_INDEX.LEFT_HEEL, POSE_INDEX.LEFT_FOOT_INDEX],
  [POSE_INDEX.RIGHT_ANKLE, POSE_INDEX.RIGHT_HEEL],
  [POSE_INDEX.RIGHT_ANKLE, POSE_INDEX.RIGHT_FOOT_INDEX],
  [POSE_INDEX.RIGHT_HEEL, POSE_INDEX.RIGHT_FOOT_INDEX],
];

const LIVE_EXTREMITY_KEYPOINT_INDICES: readonly number[] = [
  POSE_INDEX.LEFT_PINKY,
  POSE_INDEX.RIGHT_PINKY,
  POSE_INDEX.LEFT_INDEX,
  POSE_INDEX.RIGHT_INDEX,
  POSE_INDEX.LEFT_THUMB,
  POSE_INDEX.RIGHT_THUMB,
  POSE_INDEX.LEFT_HEEL,
  POSE_INDEX.RIGHT_HEEL,
  POSE_INDEX.LEFT_FOOT_INDEX,
  POSE_INDEX.RIGHT_FOOT_INDEX,
];

const UPPER_BODY_KEYPOINTS = new Set<number>([
  POSE_INDEX.LEFT_SHOULDER,
  POSE_INDEX.RIGHT_SHOULDER,
  POSE_INDEX.LEFT_ELBOW,
  POSE_INDEX.RIGHT_ELBOW,
  POSE_INDEX.LEFT_WRIST,
  POSE_INDEX.RIGHT_WRIST,
  POSE_INDEX.LEFT_PINKY,
  POSE_INDEX.RIGHT_PINKY,
  POSE_INDEX.LEFT_INDEX,
  POSE_INDEX.RIGHT_INDEX,
  POSE_INDEX.LEFT_THUMB,
  POSE_INDEX.RIGHT_THUMB,
]);

export function drawLivePoseOverlayOnCanvas(
  canvas: HTMLCanvasElement | null,
  landmarksList: readonly (readonly NormalizedLandmark[])[],
  opts: {
    targetJoint: ExercisePrescriptionOption['target_joint'];
    expectedPlane?: ExpectedMovementPlane;
    exerciseMeta?: ExerciseMetaHint;
    romDeg: number | null;
    targetRomDeg: number;
    holdRatio: number;
    trunkTiltDeg: number;
    isMultiPerson: boolean;
    isImpostorOrEmergency: boolean;
    sideViolation?: ElderlySideViolationCode;
    wrongSideRaised?: boolean;
    wrongSideBannerTh?: string | null;
    wrongPlaneRaised?: boolean;
    wrongPlaneBannerTh?: string | null;
    wrongFormLocked?: boolean;
    lowVisibilityAlertTh?: string | null;
    postureBannerTh?: string | null;
    repSuccessBannerTh?: string | null;
    overlayHint?: ElderlyTargetOverlayHint | null;
    handLandmarks21?: readonly NormalizedLandmark[];
    handLandmarksBySide?: {
      left?: readonly NormalizedLandmark[];
      right?: readonly NormalizedLandmark[];
    };
    handBiomechanics?: {
      left: Hand21Biomechanics | null;
      right: Hand21Biomechanics | null;
      active: Hand21Biomechanics | null;
    } | null;
    rotationEval?: RotationCycleEvaluation | null;
    videoWidth?: number;
    videoHeight?: number;
    canvasWidth?: number;
    canvasHeight?: number;
    smoothingStatusText?: string;
    showSkeleton?: boolean;
    isPrivacyMode?: boolean;
    rustByteTrackActive?: boolean;
    ownerLock?: {
      ownerName: string;
      faceBox: OwnerFaceBoxMetrics | null;
      extraFaceBoxes?: OwnerFaceBoxMetrics[];
      ownerFaceVerified: boolean;
      faceCount: number;
    };
  },
): void {
  if (!canvas) return;
  const w =
    opts.canvasWidth && opts.canvasWidth > 0
      ? opts.canvasWidth
      : canvas.clientWidth || 640;
  const h =
    opts.canvasHeight && opts.canvasHeight > 0
      ? opts.canvasHeight
      : canvas.clientHeight || 480;
  const dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2);
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d', { desynchronized: true }) ?? canvas.getContext('2d');
  if (!ctx) return;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  // Draw Continuous 1:1 Account Owner Face Lock HUD + Biometric Tether onto full-bleed overlay
  if (opts.ownerLock && opts.showSkeleton !== false) {
    const { ownerName, faceBox, extraFaceBoxes = [], ownerFaceVerified, faceCount } = opts.ownerLock;
    const drawRehabFaceBox = (box: OwnerFaceBoxMetrics, hex: string, label: string, dashed = false) => {
      const x1 = Math.max(4, box.xMin * w);
      const y1 = Math.max(4, box.yMin * h);
      const bw = Math.max(24, box.width * w);
      const bh = Math.max(28, box.height * h);
      ctx.save();
      ctx.strokeStyle = hex;
      if (dashed) ctx.setLineDash([7, 5]);
      ctx.globalAlpha = 0.22;
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.roundRect(x1, y1, bw, bh, 14);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.roundRect(x1, y1, bw, bh, 14);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = '800 12px "Sarabun", sans-serif';
      const lw = ctx.measureText(label).width + 18;
      const ly = Math.max(6, y1 - 24);
      ctx.fillStyle = hex;
      ctx.beginPath();
      ctx.roundRect(x1, ly, lw, 22, 8);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, x1 + 9, ly + 11);
      ctx.restore();
    };
    if (faceBox) {
      if (faceCount > 1) {
        drawRehabFaceBox(faceBox, '#F59E0B', 'พบมากกว่า 1 คนในเฟรม', true);
      } else if (ownerFaceVerified) {
        drawRehabFaceBox(faceBox, '#10B981', `เจ้าของบัญชี: ${ownerName}`, false);
      } else {
        drawRehabFaceBox(faceBox, '#EF4444', `ไม่ใช่เจ้าของบัญชี (${ownerName})`, false);
      }
    }
    for (const extra of extraFaceBoxes) {
      drawRehabFaceBox(extra, '#EF4444', 'บุคคลอื่น', true);
    }

    // Crisp Emerald Dashed Biometric Tether linking Owner Face Box to active wrists (zero shadowBlur overhead)
    if (
      ownerFaceVerified &&
      faceBox &&
      faceCount === 1 &&
      landmarksList.length > 0 &&
      isUpperBodyVisibleInFrame(landmarksList[0])
    ) {
      const vwT = opts.videoWidth && opts.videoWidth > 0 ? opts.videoWidth : w;
      const vhT = opts.videoHeight && opts.videoHeight > 0 ? opts.videoHeight : h;
      const covT = computeObjectCoverLayout(vwT, vhT, w, h);
      const p0 = landmarksList[0];
      const fAnchorLX = faceBox.xMin * w + faceBox.width * w * 0.2;
      const fAnchorRX = faceBox.xMax * w - faceBox.width * w * 0.2;
      const fAnchorY = faceBox.centerY * h;
      for (const [wIdx, ax] of [
        [POSE_INDEX.LEFT_WRIST, fAnchorLX],
        [POSE_INDEX.RIGHT_WRIST, fAnchorRX],
      ] as const) {
        const wLm = p0[wIdx];
        if (!wLm) continue;
        const wx = covT.offsetX + (1 - wLm.x) * covT.renderW;
        const wy = covT.offsetY + wLm.y * covT.renderH;
        if (!isJointValidInFrame({ lm: wLm, canvasPt: { x: wx, y: wy }, canvasW: w, canvasH: h, minScore: SKELETON_JOINT_MIN_SCORE })) {
          continue;
        }
        ctx.save();
        ctx.strokeStyle = '#10B981';
        ctx.lineWidth = 2.2;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(ax, fAnchorY);
        ctx.lineTo(wx, wy);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  if (
    opts.showSkeleton === false ||
    landmarksList.length === 0 ||
    !isUpperBodyVisibleInFrame(landmarksList[0])
  ) {
    return;
  }

  // Match CSS object-cover scale-x-[-1] full-bleed framing so mirrored landmarks align 1:1 with zero black bars
  const vw = opts.videoWidth && opts.videoWidth > 0 ? opts.videoWidth : w;
  const vh = opts.videoHeight && opts.videoHeight > 0 ? opts.videoHeight : h;
  const rawCanvasX = (normX: number) => mapVideoPointToCoverCanvas(normX, 0, vw, vh, w, h, true).x;
  const rawCanvasY = (normY: number) => mapVideoPointToCoverCanvas(0, normY, vw, vh, w, h, true).y;
  const toCanvasPt = (_idx: number, lm: NormalizedLandmark) =>
    mapVideoPointToCoverCanvas(lm.x, lm.y, vw, vh, w, h, true);
  const minVisFor = (idx: number) => {
    if (
      idx === POSE_INDEX.LEFT_ELBOW ||
      idx === POSE_INDEX.RIGHT_ELBOW ||
      idx === POSE_INDEX.LEFT_WRIST ||
      idx === POSE_INDEX.RIGHT_WRIST ||
      idx === POSE_INDEX.LEFT_PINKY ||
      idx === POSE_INDEX.RIGHT_PINKY ||
      idx === POSE_INDEX.LEFT_INDEX ||
      idx === POSE_INDEX.RIGHT_INDEX ||
      idx === POSE_INDEX.LEFT_THUMB ||
      idx === POSE_INDEX.RIGHT_THUMB
    ) {
      return SKELETON_JOINT_MIN_SCORE;
    }
    return UPPER_BODY_KEYPOINTS.has(idx) ? 0.35 : 0.55;
  };

  const activeColor =
    opts.isImpostorOrEmergency || opts.wrongSideRaised || opts.wrongFormLocked
      ? '#EF4444'
      : opts.postureBannerTh || opts.wrongPlaneRaised || opts.isMultiPerson || opts.trunkTiltDeg > 18 || opts.lowVisibilityAlertTh
        ? '#F59E0B'
        : '#10B981';

  const primary = landmarksList[0];
  const isUpperLimbOrSpine =
    opts.targetJoint === 'left_shoulder' ||
    opts.targetJoint === 'right_shoulder' ||
    opts.targetJoint === 'spine';
  const lShLm = primary[POSE_INDEX.LEFT_SHOULDER];
  const rShLm = primary[POSE_INDEX.RIGHT_SHOULDER];
  const maxShY =
    lShLm && rShLm ? Math.max(lShLm.y, rShLm.y) : (lShLm?.y ?? rShLm?.y ?? 0.5);
  const lHipLm = primary[POSE_INDEX.LEFT_HIP];
  const rHipLm = primary[POSE_INDEX.RIGHT_HIP];
  const hipsCleanlyBelowShoulders = Boolean(
    lHipLm &&
    rHipLm &&
    (lHipLm.visibility ?? 0) >= 0.55 &&
    (rHipLm.visibility ?? 0) >= 0.55 &&
    lHipLm.y > maxShY + 0.16 &&
    rHipLm.y > maxShY + 0.16 &&
    Math.abs(lHipLm.x - rHipLm.x) >= 0.09,
  );
  const resolvedDrawSide = resolveExerciseSideFromMeta(
    opts.exerciseMeta,
    opts.targetJoint,
    opts.expectedPlane,
  );
  const isBilateralMode =
    resolvedDrawSide === 'BOTH' ||
    opts.expectedPlane === 'bilateral' ||
    opts.expectedPlane === 'bilateral_push';

  const activeWristLm =
    resolvedDrawSide === 'BOTH'
      ? undefined
      : resolvedDrawSide === 'LEFT' || opts.targetJoint === 'left_shoulder'
        ? primary[POSE_INDEX.LEFT_WRIST]
        : opts.targetJoint === 'right_shoulder'
          ? primary[POSE_INDEX.RIGHT_WRIST]
          : undefined;

  const isOppositeArmIdx = (idx: number) => {
    if (isBilateralMode) return false;
    if (resolvedDrawSide === 'LEFT' || opts.targetJoint === 'left_shoulder') {
      return (
        idx === POSE_INDEX.RIGHT_ELBOW ||
        idx === POSE_INDEX.RIGHT_WRIST ||
        idx === POSE_INDEX.RIGHT_PINKY ||
        idx === POSE_INDEX.RIGHT_INDEX ||
        idx === POSE_INDEX.RIGHT_THUMB
      );
    }
    if (resolvedDrawSide === 'RIGHT' || opts.targetJoint === 'right_shoulder') {
      return (
        idx === POSE_INDEX.LEFT_ELBOW ||
        idx === POSE_INDEX.LEFT_WRIST ||
        idx === POSE_INDEX.LEFT_PINKY ||
        idx === POSE_INDEX.LEFT_INDEX ||
        idx === POSE_INDEX.LEFT_THUMB
      );
    }
    return false;
  };

  const skeletonSafety = evaluatePoseCanvasSkeletonSafety({
    landmarks: primary,
    videoW: vw,
    videoH: vh,
    canvasW: w,
    canvasH: h,
    isMirrored: true,
    minScoreForIdx: (idx) => (isOppositeArmIdx(idx) ? SKELETON_JOINT_MIN_SCORE : minVisFor(idx)),
  });

  const isPointDrawable = (idx: number): boolean => {
    const lm = primary[idx];
    if (!lm) return false;
    if (!skeletonSafety.validMask[idx]) return false;
    const isKnee = idx === POSE_INDEX.LEFT_KNEE || idx === POSE_INDEX.RIGHT_KNEE;
    const isFootOrAnkle =
      idx === POSE_INDEX.LEFT_ANKLE ||
      idx === POSE_INDEX.RIGHT_ANKLE ||
      idx === POSE_INDEX.LEFT_HEEL ||
      idx === POSE_INDEX.RIGHT_HEEL ||
      idx === POSE_INDEX.LEFT_FOOT_INDEX ||
      idx === POSE_INDEX.RIGHT_FOOT_INDEX;
    const isHip = idx === POSE_INDEX.LEFT_HIP || idx === POSE_INDEX.RIGHT_HIP;
    if (isUpperLimbOrSpine) {
      if (isKnee) return false;
      if (isFootOrAnkle && (lm.visibility ?? 0) < 0.55) return false;
      if (isHip && !hipsCleanlyBelowShoulders) return false;
    }
    const minV = minVisFor(idx);
    if ((lm.visibility ?? 0) < minV) return false;
    if (
      isOppositeArmIdx(idx) &&
      !opts.wrongSideRaised &&
      activeWristLm &&
      (activeWristLm.visibility ?? 0) >= SKELETON_JOINT_MIN_SCORE &&
      Math.hypot(lm.x - activeWristLm.x, lm.y - activeWristLm.y) < 0.08
    ) {
      return false;
    }
    return true;
  };

  const isHighlightedEdge = (a: number, b: number) => {
    const isLeftEdge =
      (a === POSE_INDEX.LEFT_SHOULDER && b === POSE_INDEX.LEFT_ELBOW) ||
      (a === POSE_INDEX.LEFT_ELBOW && b === POSE_INDEX.LEFT_WRIST);
    const isRightEdge =
      (a === POSE_INDEX.RIGHT_SHOULDER && b === POSE_INDEX.RIGHT_ELBOW) ||
      (a === POSE_INDEX.RIGHT_ELBOW && b === POSE_INDEX.RIGHT_WRIST);
    if (isBilateralMode) {
      return isLeftEdge || isRightEdge;
    }
    if (resolvedDrawSide === 'LEFT' || opts.targetJoint === 'left_shoulder') {
      return isLeftEdge;
    }
    if (resolvedDrawSide === 'RIGHT' || opts.targetJoint === 'right_shoulder') {
      return isRightEdge;
    }
    if (opts.targetJoint === 'left_knee') {
      return (
        (a === POSE_INDEX.LEFT_HIP && b === POSE_INDEX.LEFT_KNEE) ||
        (a === POSE_INDEX.LEFT_KNEE && b === POSE_INDEX.LEFT_ANKLE)
      );
    }
    if (opts.targetJoint === 'right_knee') {
      return (
        (a === POSE_INDEX.RIGHT_HIP && b === POSE_INDEX.RIGHT_KNEE) ||
        (a === POSE_INDEX.RIGHT_KNEE && b === POSE_INDEX.RIGHT_ANKLE)
      );
    }
    return (
      (a === POSE_INDEX.LEFT_SHOULDER && b === POSE_INDEX.RIGHT_SHOULDER) ||
      (a === POSE_INDEX.LEFT_SHOULDER && b === POSE_INDEX.LEFT_HIP) ||
      (a === POSE_INDEX.RIGHT_SHOULDER && b === POSE_INDEX.RIGHT_HIP)
    );
  };

  const isOppositeArmEdge = (a: number, b: number) => {
    const isLeftEdge =
      (a === POSE_INDEX.LEFT_SHOULDER && b === POSE_INDEX.LEFT_ELBOW) ||
      (a === POSE_INDEX.LEFT_ELBOW && b === POSE_INDEX.LEFT_WRIST);
    const isRightEdge =
      (a === POSE_INDEX.RIGHT_SHOULDER && b === POSE_INDEX.RIGHT_ELBOW) ||
      (a === POSE_INDEX.RIGHT_ELBOW && b === POSE_INDEX.RIGHT_WRIST);
    if (opts.sideViolation === 'RIGHT_ARM_RAISED_IN_LEFT_MODE') return isRightEdge;
    if (opts.sideViolation === 'LEFT_ARM_RAISED_IN_RIGHT_MODE') return isLeftEdge;
    if (opts.sideViolation === 'SINGLE_ARM_IN_BOTH_MODE') return isLeftEdge || isRightEdge;
    if (opts.targetJoint === 'left_shoulder') return isRightEdge;
    if (opts.targetJoint === 'right_shoulder') return isLeftEdge;
    return false;
  };

  // Primary patient live skeleton overlay (reuses pre-mapped skeletonSafety.points)
  const getSafePoint = (idx: number, lm: NormalizedLandmark) =>
    skeletonSafety.points[idx] ?? toCanvasPt(idx, lm);

  // Suppress crude 3-line PoseLandmarker palm stub on sides that already have detailed 21-point HandLandmarker overlay
  const hasDetailedLeftHand = Boolean(
    opts.handLandmarksBySide?.left && opts.handLandmarksBySide.left.length >= 21,
  );
  const hasDetailedRightHand = Boolean(
    opts.handLandmarksBySide?.right && opts.handLandmarksBySide.right.length >= 21,
  );
  const isPosePalmStubEdge = (aIdx: number, bIdx: number): boolean => {
    const leftPalmSet = new Set<number>([
      POSE_INDEX.LEFT_PINKY,
      POSE_INDEX.LEFT_INDEX,
      POSE_INDEX.LEFT_THUMB,
    ]);
    const rightPalmSet = new Set<number>([
      POSE_INDEX.RIGHT_PINKY,
      POSE_INDEX.RIGHT_INDEX,
      POSE_INDEX.RIGHT_THUMB,
    ]);
    if (hasDetailedLeftHand && (leftPalmSet.has(aIdx) || leftPalmSet.has(bIdx))) return true;
    if (hasDetailedRightHand && (rightPalmSet.has(aIdx) || rightPalmSet.has(bIdx))) return true;
    return false;
  };

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const [aIdx, bIdx] of LIVE_BODY_BONELINE_PAIRS) {
    if (
      isPosePalmStubEdge(aIdx, bIdx) ||
      !isPointDrawable(aIdx) ||
      !isPointDrawable(bIdx) ||
      !skeletonSafety.shouldDrawBone(aIdx, bIdx)
    ) {
      continue;
    }
    const a = primary[aIdx]!;
    const b = primary[bIdx]!;
    const aPt = getSafePoint(aIdx, a);
    const bPt = getSafePoint(bIdx, b);
    const emphasized = isHighlightedEdge(aIdx, bIdx);
    const isWrongSideArmEdge = Boolean(opts.wrongSideRaised && isOppositeArmEdge(aIdx, bIdx));
    const isWrongRaisedEdge = Boolean(
      isWrongSideArmEdge || (opts.wrongPlaneRaised && emphasized),
    );

    const strokeHex = isWrongRaisedEdge
      ? '#EF4444'
      : emphasized
        ? activeColor
        : 'rgba(56, 189, 248, 0.9)';
    ctx.setLineDash([]);
    if (isWrongRaisedEdge || emphasized) {
      ctx.beginPath();
      ctx.moveTo(aPt.x, aPt.y);
      ctx.lineTo(bPt.x, bPt.y);
      ctx.lineWidth = 13;
      ctx.globalAlpha = 0.24;
      ctx.strokeStyle = strokeHex;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    ctx.beginPath();
    if (isWrongSideArmEdge) {
      ctx.setLineDash([8, 6]);
    }
    ctx.moveTo(aPt.x, aPt.y);
    ctx.lineTo(bPt.x, bPt.y);
    ctx.lineWidth = isWrongRaisedEdge ? 6 : emphasized ? 6 : 3.5;
    ctx.strokeStyle = strokeHex;
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Draw Stickman head circle & neck stem only in Privacy Mode (avoid covering user's real face in live camera)
  if (opts.isPrivacyMode) {
    const noseLm = primary[POSE_INDEX.NOSE];
    const lEarLm = primary[POSE_INDEX.LEFT_EAR];
    const rEarLm = primary[POSE_INDEX.RIGHT_EAR];
    const headLm =
      noseLm && (noseLm.visibility ?? 0) >= 0.18
        ? noseLm
        : lEarLm && rEarLm && (lEarLm.visibility ?? 0) >= 0.18 && (rEarLm.visibility ?? 0) >= 0.18
          ? {
            x: (lEarLm.x + rEarLm.x) / 2,
            y: (lEarLm.y + rEarLm.y) / 2,
            z: ((lEarLm.z ?? 0) + (rEarLm.z ?? 0)) / 2,
          }
          : null;
    let shoulderSpanPx = vw * Math.max(w / vw, h / vh) * 0.18;
    let neckPt: { x: number; y: number } | null = null;
    if (
      lShLm &&
      rShLm &&
      (lShLm.visibility ?? 0) >= 0.18 &&
      (rShLm.visibility ?? 0) >= 0.18
    ) {
      const lShPt = getSafePoint(POSE_INDEX.LEFT_SHOULDER, lShLm);
      const rShPt = getSafePoint(POSE_INDEX.RIGHT_SHOULDER, rShLm);
      shoulderSpanPx = Math.max(44, Math.hypot(lShPt.x - rShPt.x, lShPt.y - rShPt.y));
      neckPt = { x: (lShPt.x + rShPt.x) / 2, y: (lShPt.y + rShPt.y) / 2 };

      ctx.strokeStyle = 'rgba(13, 148, 136, 0.85)';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(lShPt.x, lShPt.y);
      ctx.lineTo(neckPt.x, neckPt.y);
      ctx.lineTo(rShPt.x, rShPt.y);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(neckPt.x, neckPt.y, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = activeColor;
      ctx.stroke();
    }

    if (headLm) {
      const headPt =
        headLm === noseLm
          ? getSafePoint(POSE_INDEX.NOSE, headLm as NormalizedLandmark)
          : toCanvasPt(POSE_INDEX.NOSE, headLm as NormalizedLandmark);
      const headRadius = Math.max(18, Math.min(44, shoulderSpanPx * 0.28));

      if (neckPt) {
        const dx = headPt.x - neckPt.x;
        const dy = headPt.y - neckPt.y;
        const dist = Math.hypot(dx, dy);
        if (dist > headRadius + 2) {
          const edgeX = headPt.x - (dx / dist) * headRadius;
          const edgeY = headPt.y - (dy / dist) * headRadius;
          ctx.beginPath();
          ctx.moveTo(neckPt.x, neckPt.y);
          ctx.lineTo(edgeX, edgeY);
          ctx.lineWidth = 3.2;
          ctx.strokeStyle = 'rgba(13, 148, 136, 0.9)';
          ctx.stroke();
        }
      }

      ctx.beginPath();
      ctx.arc(headPt.x, headPt.y, headRadius, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.55)';
      ctx.fill();
      ctx.lineWidth = 3.2;
      ctx.strokeStyle = activeColor;
      ctx.stroke();
    }
  }
  // Hand wrist-rotation & foot stance bones
  const drawExtremityPairs = (
    pairs: readonly [number, number][],
    leftStroke: string,
    rightStroke: string,
    isLeftFn: (idx: number) => boolean,
  ) => {
    ctx.lineWidth = 2.2;
    for (const [aIdx, bIdx] of pairs) {
      if (!isPointDrawable(aIdx) || !isPointDrawable(bIdx) || !skeletonSafety.shouldDrawBone(aIdx, bIdx)) continue;
      const aPt = getSafePoint(aIdx, primary[aIdx]!);
      const bPt = getSafePoint(bIdx, primary[bIdx]!);
      ctx.beginPath();
      ctx.moveTo(aPt.x, aPt.y);
      ctx.lineTo(bPt.x, bPt.y);
      ctx.strokeStyle = isLeftFn(aIdx) ? leftStroke : rightStroke;
      ctx.stroke();
    }
  };
  drawExtremityPairs(
    LIVE_HAND_BONELINE_PAIRS.filter(([aIdx, bIdx]) => !isPosePalmStubEdge(aIdx, bIdx)),
    '#818CF8',
    '#34D399',
    (idx) =>
      idx === POSE_INDEX.LEFT_WRIST ||
      idx === POSE_INDEX.LEFT_PINKY ||
      idx === POSE_INDEX.LEFT_INDEX ||
      idx === POSE_INDEX.LEFT_THUMB,
  );
  drawExtremityPairs(
    LIVE_FOOT_BONELINE_PAIRS,
    '#38BDF8',
    '#38BDF8',
    () => true,
  );

  // Body joint keypoints (facial landmarks excluded for clean Stickman head)
  for (const idx of LIVE_KEYPOINT_INDICES) {
    if (!isPointDrawable(idx)) continue;
    const lm = primary[idx]!;
    if (lm.x < -0.02 || lm.x > 1.02 || lm.y < -0.02 || lm.y > 1.02) {
      continue;
    }
    const pt = getSafePoint(idx, lm);
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 6, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = activeColor;
    ctx.stroke();
  }

  // Hand (wrist-twist rotation) & Foot keypoint nodes (hide crude 3-pt palm dots when 21-pt HandLandmarker is active)
  for (const idx of LIVE_EXTREMITY_KEYPOINT_INDICES) {
    if (!isPointDrawable(idx)) continue;
    if (isPosePalmStubEdge(idx, idx)) continue;
    const lm = primary[idx]!;
    if (lm.x < -0.02 || lm.x > 1.02 || lm.y < -0.02 || lm.y > 1.02) {
      continue;
    }
    const isFoot =
      idx === POSE_INDEX.LEFT_HEEL ||
      idx === POSE_INDEX.RIGHT_HEEL ||
      idx === POSE_INDEX.LEFT_FOOT_INDEX ||
      idx === POSE_INDEX.RIGHT_FOOT_INDEX;
    const isLeftHand =
      idx === POSE_INDEX.LEFT_PINKY ||
      idx === POSE_INDEX.LEFT_INDEX ||
      idx === POSE_INDEX.LEFT_THUMB;
    const pt = getSafePoint(idx, lm);
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, isFoot ? 4.5 : 4, 0, Math.PI * 2);
    ctx.fillStyle = isFoot ? '#38BDF8' : isLeftHand ? '#818CF8' : '#34D399';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#FFFFFF';
    ctx.stroke();
  }

  // High-detail MediaPipe 21-point HandLandmarker finger skeleton overlay (both hands + color-coded 5 fingers + pinch & roll telemetry)
  let hand21OutOfFrame = false;
  const FINGER_COLORS: Record<'thumb' | 'index' | 'middle' | 'ring' | 'pinky', string> = {
    thumb: '#F59E0B',
    index: '#38BDF8',
    middle: '#10B981',
    ring: '#A78BFA',
    pinky: '#F472B6',
  };
  const handsToDraw: Array<{ side: 'left' | 'right'; lms: readonly NormalizedLandmark[]; bio: Hand21Biomechanics | null }> = [];
  if (opts.handLandmarksBySide?.left && opts.handLandmarksBySide.left.length >= 21) {
    handsToDraw.push({
      side: 'left',
      lms: opts.handLandmarksBySide.left,
      bio: opts.handBiomechanics?.left ?? null,
    });
  }
  if (opts.handLandmarksBySide?.right && opts.handLandmarksBySide.right.length >= 21) {
    handsToDraw.push({
      side: 'right',
      lms: opts.handLandmarksBySide.right,
      bio: opts.handBiomechanics?.right ?? null,
    });
  }
  if (handsToDraw.length === 0 && opts.handLandmarks21 && opts.handLandmarks21.length >= 21) {
    const chosenWristSide: 'left' | 'right' = (() => {
      if (resolvedDrawSide === 'LEFT') return 'left';
      if (resolvedDrawSide === 'RIGHT') return 'right';
      if (resolvedDrawSide !== 'BOTH') {
        if (opts.targetJoint === 'left_shoulder') return 'left';
        if (opts.targetJoint === 'right_shoulder') return 'right';
      }
      const r0 = mapVideoPointToCoverCanvas(
        opts.handLandmarks21[0].x,
        opts.handLandmarks21[0].y,
        vw,
        vh,
        w,
        h,
        true,
      );
      const lWrPt = skeletonSafety.points[POSE_INDEX.LEFT_WRIST];
      const rWrPt = skeletonSafety.points[POSE_INDEX.RIGHT_WRIST];
      const dL = skeletonSafety.validMask[POSE_INDEX.LEFT_WRIST] && lWrPt
        ? Math.hypot(r0.x - lWrPt.x, r0.y - lWrPt.y)
        : Number.POSITIVE_INFINITY;
      const dR = skeletonSafety.validMask[POSE_INDEX.RIGHT_WRIST] && rWrPt
        ? Math.hypot(r0.x - rWrPt.x, r0.y - rWrPt.y)
        : Number.POSITIVE_INFINITY;
      return dL <= dR ? 'left' : 'right';
    })();
    handsToDraw.push({
      side: chosenWristSide,
      lms: opts.handLandmarks21,
      bio: opts.handBiomechanics?.active ?? null,
    });
  }

  const drawJointMode = classifyExerciseJointMode(opts.exerciseMeta);
  const claimedWristSides = new Set<'left' | 'right'>();
  for (const handEntry of handsToDraw) {
    let handTether = validateTetheredHandLandmarks21({
      handLandmarks21: handEntry.lms,
      poseLandmarks: primary,
      wristSide: handEntry.side,
      videoW: vw,
      videoH: vh,
      canvasW: w,
      canvasH: h,
      isMirrored: true,
      armSafety: skeletonSafety,
    });
    let resolvedHandSide: 'left' | 'right' = handEntry.side;
    // Only check opposite wrist if PoseLandmarker briefly swapped L/R AND that opposite wrist is unclaimed
    if (!handTether.valid) {
      const oppSide: 'left' | 'right' = handEntry.side === 'left' ? 'right' : 'left';
      const oppAlreadyInList = handsToDraw.some((h) => h !== handEntry && h.side === oppSide);
      if (!oppAlreadyInList && !claimedWristSides.has(oppSide)) {
        const oppTether = validateTetheredHandLandmarks21({
          handLandmarks21: handEntry.lms,
          poseLandmarks: primary,
          wristSide: oppSide,
          videoW: vw,
          videoH: vh,
          canvasW: w,
          canvasH: h,
          isMirrored: true,
          armSafety: skeletonSafety,
        });
        if (oppTether.valid) {
          handTether = oppTether;
          resolvedHandSide = oppSide;
        }
      }
    }
    if (handTether.valid && !claimedWristSides.has(resolvedHandSide)) {
      claimedWristSides.add(resolvedHandSide);
      const pts21 = handTether.canvasPoints;
      const wristPt = pts21[HAND21_INDEX.WRIST];
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Bridge body Pose wrist to Hand21 carpal root seamlessly when both are visible and close
      const bodyWristIdx =
        resolvedHandSide === 'left' ? POSE_INDEX.LEFT_WRIST : POSE_INDEX.RIGHT_WRIST;
      const bodyWristCanvasPt = skeletonSafety.validMask[bodyWristIdx]
        ? skeletonSafety.points[bodyWristIdx]
        : null;
      if (
        bodyWristCanvasPt &&
        wristPt &&
        Math.hypot(wristPt.x - bodyWristCanvasPt.x, wristPt.y - bodyWristCanvasPt.y) <=
          skeletonSafety.shoulderWidthPx * 0.55
      ) {
        ctx.beginPath();
        ctx.moveTo(bodyWristCanvasPt.x, bodyWristCanvasPt.y);
        ctx.lineTo(wristPt.x, wristPt.y);
        ctx.strokeStyle = activeColor;
        ctx.lineWidth = 3.5;
        ctx.globalAlpha = 0.85;
        ctx.stroke();
      }

      // Translucent palm arch polygon + transverse knuckle metacarpal bridge (0 -> 5 -> 9 -> 13 -> 17)
      const palmRing = [
        pts21[HAND21_INDEX.WRIST],
        pts21[HAND21_INDEX.INDEX_MCP],
        pts21[HAND21_INDEX.MIDDLE_MCP],
        pts21[HAND21_INDEX.RING_MCP],
        pts21[HAND21_INDEX.PINKY_MCP],
      ];
      if (palmRing.every(Boolean)) {
        ctx.beginPath();
        ctx.moveTo(palmRing[0]!.x, palmRing[0]!.y);
        for (let pi = 1; pi < palmRing.length; pi += 1) {
          ctx.lineTo(palmRing[pi]!.x, palmRing[pi]!.y);
        }
        ctx.closePath();
        ctx.fillStyle = activeColor;
        ctx.globalAlpha = 0.12;
        ctx.fill();
        ctx.globalAlpha = 0.78;
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.52)';
        ctx.lineWidth = 3.2;
        ctx.stroke();
        ctx.strokeStyle = '#E2E8F0';
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }

      // Crisp dark contrast outline under all 21-point phalanx bones (zero shadowBlur!)
      // Keeps closely-spaced curled fingers razor sharp against bright objects (e.g., white mouse)
      ctx.beginPath();
      for (const [a, b] of HAND21_CONNECTIONS) {
        const ptA = pts21[a];
        const ptB = pts21[b];
        if (!ptA || !ptB) continue;
        ctx.moveTo(ptA.x, ptA.y);
        ctx.lineTo(ptB.x, ptB.y);
      }
      ctx.globalAlpha = 0.65;
      ctx.strokeStyle = '#0F172A';
      ctx.lineWidth = 4.4;
      ctx.stroke();

      // Color-coded high-precision anatomical phalanx chains per finger (MCP -> PIP -> DIP -> TIP)
      ctx.globalAlpha = 1;
      for (const fingerName of ['thumb', 'index', 'middle', 'ring', 'pinky'] as const) {
        const chain = HAND21_FINGER_CHAINS[fingerName];
        const fColor = FINGER_COLORS[fingerName];
        const fExt = handEntry.bio?.fingers[fingerName]?.isExtended ?? true;
        ctx.beginPath();
        if (wristPt && pts21[chain[0]]) {
          ctx.moveTo(wristPt.x, wristPt.y);
          ctx.lineTo(pts21[chain[0]]!.x, pts21[chain[0]]!.y);
        }
        for (let ci = 0; ci < chain.length - 1; ci += 1) {
          const pA = pts21[chain[ci]];
          const pB = pts21[chain[ci + 1]];
          if (!pA || !pB) continue;
          ctx.moveTo(pA.x, pA.y);
          ctx.lineTo(pB.x, pB.y);
        }
        ctx.strokeStyle = fColor;
        ctx.lineWidth = fExt ? 2.5 : 2.1;
        ctx.stroke();
      }

      // Active thumb-to-finger pinch beam when pinching
      if (handEntry.bio?.activePinchFinger) {
        const targetTipIdx =
          handEntry.bio.activePinchFinger === 'index'
            ? HAND21_INDEX.INDEX_TIP
            : handEntry.bio.activePinchFinger === 'middle'
              ? HAND21_INDEX.MIDDLE_TIP
              : handEntry.bio.activePinchFinger === 'ring'
                ? HAND21_INDEX.RING_TIP
                : HAND21_INDEX.PINKY_TIP;
        const thumbTipPt = pts21[HAND21_INDEX.THUMB_TIP];
        const targetTipPt = pts21[targetTipIdx];
        if (thumbTipPt && targetTipPt) {
          ctx.beginPath();
          ctx.moveTo(thumbTipPt.x, thumbTipPt.y);
          ctx.lineTo(targetTipPt.x, targetTipPt.y);
          ctx.strokeStyle = '#34D399';
          ctx.lineWidth = 3.2;
          ctx.stroke();
        }
      }

      // All 21 anatomical landmark joints: wrist ring, MCP knuckles, PIP/DIP interphalangeal joints, fingertips
      for (let i = 0; i < 21; i += 1) {
        const pt = pts21[i];
        if (!pt) continue;
        const isWrist = i === HAND21_INDEX.WRIST;
        const isMcp = i === 1 || i === 5 || i === 9 || i === 13 || i === 17;
        const isTip = i === 4 || i === 8 || i === 12 || i === 16 || i === 20;
        const nodeColor =
          i === 0
            ? activeColor
            : i <= 4
              ? FINGER_COLORS.thumb
              : i <= 8
                ? FINGER_COLORS.index
                : i <= 12
                  ? FINGER_COLORS.middle
                  : i <= 16
                    ? FINGER_COLORS.ring
                    : FINGER_COLORS.pinky;
        const radius = isWrist ? 4.8 : isTip ? 4.0 : isMcp ? 3.1 : 2.4;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, radius + 0.9, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
        ctx.fill();

        ctx.beginPath();
        ctx.arc(pt.x, pt.y, radius, 0, Math.PI * 2);
        ctx.fillStyle = isTip || isWrist ? nodeColor : '#FFFFFF';
        ctx.fill();
        ctx.lineWidth = isTip || isWrist ? 1.5 : 1.4;
        ctx.strokeStyle = isTip || isWrist ? '#FFFFFF' : nodeColor;
        ctx.stroke();
      }

      // Live Hand21 finger/pinch/forearm-roll telemetry micro-pill tethered near wrist (fine-hand exercises)
      const showHandBioPill =
        drawJointMode === 'wrist_finger' ||
        drawJointMode === 'forearm_turn' ||
        drawJointMode === 'thumb_pinch';
      if (showHandBioPill && handEntry.bio && wristPt) {
        const bio = handEntry.bio;
        const hudLabel =
          drawJointMode === 'thumb_pinch'
            ? bio.activePinchFingerTh
              ? `จีบนิ้วโป้ง-${bio.activePinchFingerTh} • ${bio.extendedFingerCount}/5 นิ้ว`
              : `แตะปลายนิ้วโป้ง • กาง ${bio.extendedFingerCount}/5 นิ้ว`
            : drawJointMode === 'forearm_turn'
              ? `${bio.palmOrientationTh} ${bio.forearmRollSignedDeg >= 0 ? '+' : ''}${Math.round(bio.forearmRollSignedDeg)}° • หมุน ${Math.round(opts.rotationEval?.sweptArcDeg ?? 0)}°`
              : `นิ้วเหยียด ${bio.extendedFingerCount}/5 • ข้อมือ ${Math.round(bio.wristExtensionDeg)}°`;
        ctx.font = '800 11px "Sarabun", sans-serif';
        const pillW = Math.min(w - 20, ctx.measureText(hudLabel).width + 18);
        const pillH = 22;
        const px = Math.max(pillW / 2 + 8, Math.min(w - pillW / 2 - 8, wristPt.x));
        const py = Math.max(24, Math.min(h - 18, wristPt.y + 24));
        ctx.fillStyle = 'rgba(15, 23, 42, 0.86)';
        ctx.strokeStyle = drawJointMode === 'forearm_turn' && opts.rotationEval?.rotationVerified ? '#10B981' : '#38BDF8';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.roundRect(px - pillW / 2, py - pillH / 2, pillW, pillH, 11);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#F8FAFC';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(hudLabel, px, py + 0.5);
      }

      ctx.restore();
    } else if (handTether.outOfFrame) {
      hand21OutOfFrame = true;
    }
  }

  // Real-rotation cycle status HUD pill for shoulder_rotation / shoulder_shrug / forearm_turn
  if (
    opts.rotationEval &&
    (drawJointMode === 'forearm_turn' ||
      drawJointMode === 'shoulder_rotation' ||
      drawJointMode === 'shoulder_shrug')
  ) {
    const anchorIdx =
      drawJointMode === 'shoulder_shrug'
        ? POSE_INDEX.LEFT_SHOULDER
        : resolvedDrawSide === 'LEFT' || opts.targetJoint === 'left_shoulder'
          ? POSE_INDEX.LEFT_ELBOW
          : POSE_INDEX.RIGHT_ELBOW;
    const anchorPt = skeletonSafety.validMask[anchorIdx] ? skeletonSafety.points[anchorIdx] : null;
    const rotLabel = opts.rotationEval.guidanceBannerTh ?? opts.rotationEval.phaseLabelTh;
    if (rotLabel) {
      ctx.save();
      ctx.font = '800 12px "Sarabun", sans-serif';
      const rw = Math.min(w - 24, ctx.measureText(rotLabel).width + 22);
      const rh = 26;
      const rx = anchorPt ? Math.max(rw / 2 + 10, Math.min(w - rw / 2 - 10, anchorPt.x)) : w / 2;
      const ry = anchorPt ? Math.max(28, Math.min(h - 24, anchorPt.y - 34)) : 54;
      ctx.fillStyle = opts.rotationEval.rotationVerified
        ? 'rgba(5, 150, 105, 0.92)'
        : 'rgba(15, 23, 42, 0.88)';
      ctx.strokeStyle = opts.rotationEval.rotationVerified ? '#6EE7B7' : '#38BDF8';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.roundRect(rx - rw / 2, ry - rh / 2, rw, rh, 13);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(rotLabel, rx, ry + 0.5);
      ctx.restore();
    }
  }

  // Show compact badge if active wrist/hand left camera frame while elbow remains inside frame
  const activeHandOutOfFrame =
    hand21OutOfFrame ||
    (isBilateralMode
      ? skeletonSafety.leftWristOutOfFrame || skeletonSafety.rightWristOutOfFrame
      : resolvedDrawSide === 'LEFT' || opts.targetJoint === 'left_shoulder'
        ? skeletonSafety.leftWristOutOfFrame
        : resolvedDrawSide === 'RIGHT' || opts.targetJoint === 'right_shoulder'
          ? skeletonSafety.rightWristOutOfFrame
          : false);
  if (activeHandOutOfFrame) {
    const anchorElbowIdx =
      resolvedDrawSide === 'LEFT' || opts.targetJoint === 'left_shoulder'
        ? POSE_INDEX.LEFT_ELBOW
        : POSE_INDEX.RIGHT_ELBOW;
    const elbowOk = skeletonSafety.validMask[anchorElbowIdx];
    const elbowPt = elbowOk ? skeletonSafety.points[anchorElbowIdx] : null;
    ctx.save();
    ctx.font = '800 12px "Sarabun", sans-serif';
    const bw = Math.min(w - 24, ctx.measureText(HAND_OUT_OF_FRAME_BADGE_TH).width + 20);
    const bh = 26;
    const bx = elbowPt ? Math.max(bw / 2 + 10, Math.min(w - bw / 2 - 10, elbowPt.x)) : w / 2;
    const by = elbowPt ? Math.max(24, Math.min(h - 24, elbowPt.y - 26)) : 52;
    ctx.fillStyle = 'rgba(217, 119, 6, 0.94)';
    ctx.strokeStyle = '#FDE68A';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.roundRect(bx - bw / 2, by - bh / 2, bw, bh, 13);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(HAND_OUT_OF_FRAME_BADGE_TH, bx, by, bw - 12);
    ctx.restore();
  }

  // Glowing Clinical Target Zone Circle + Dashed Trajectory Ray
  if (opts.overlayHint) {
    const tgtPt = {
      x: rawCanvasX(opts.overlayHint.targetNorm.x),
      y: rawCanvasY(opts.overlayHint.targetNorm.y),
    };
    const curPt = opts.overlayHint.currentNorm
      ? {
        x: rawCanvasX(opts.overlayHint.currentNorm.x),
        y: rawCanvasY(opts.overlayHint.currentNorm.y),
      }
      : null;
    const drawCountMinDeg = resolveRehabCountMinRomDeg(opts.targetRomDeg, {
      isKneeFlex: Boolean(opts.targetJoint?.includes('knee')) && opts.targetRomDeg < 140,
      isRotation:
        drawJointMode === 'forearm_turn' ||
        drawJointMode === 'shoulder_rotation' ||
        drawJointMode === 'shoulder_shrug',
    });
    const inTargetZone =
      opts.romDeg !== null &&
      opts.romDeg >= drawCountMinDeg &&
      !opts.postureBannerTh &&
      !opts.wrongPlaneRaised;
    const zoneColor = opts.postureBannerTh ? '#F59E0B' : inTargetZone ? '#10B981' : '#38BDF8';
    const zoneRadius = inTargetZone ? 24 : 20;
    ctx.save();
    if (curPt) {
      ctx.beginPath();
      ctx.setLineDash([6, 5]);
      ctx.moveTo(curPt.x, curPt.y);
      ctx.lineTo(tgtPt.x, tgtPt.y);
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = zoneColor;
      ctx.globalAlpha = 0.72;
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.globalAlpha = 0.16;
    ctx.lineWidth = 4;
    ctx.strokeStyle = zoneColor;
    ctx.beginPath();
    ctx.arc(tgtPt.x, tgtPt.y, zoneRadius + 6, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = inTargetZone ? 0.34 : 0.18;
    ctx.fillStyle = zoneColor;
    ctx.beginPath();
    ctx.arc(tgtPt.x, tgtPt.y, zoneRadius, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 0.96;
    ctx.lineWidth = 3;
    ctx.strokeStyle = zoneColor;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(tgtPt.x, tgtPt.y, 5, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.restore();
  }

  // On-body floating angle badge & radial hold indicator
  const overlayJointMode = classifyExerciseJointMode(opts.exerciseMeta);
  const isHandOrWristOverlay =
    overlayJointMode === 'wrist_finger' ||
    overlayJointMode === 'forearm_turn' ||
    overlayJointMode === 'thumb_pinch';
  const anchorIdx =
    opts.targetJoint === 'left_shoulder'
      ? isHandOrWristOverlay
        ? POSE_INDEX.LEFT_WRIST
        : overlayJointMode === 'elbow' || overlayJointMode === 'shoulder_rotation'
          ? POSE_INDEX.LEFT_ELBOW
          : POSE_INDEX.LEFT_SHOULDER
      : opts.targetJoint === 'right_shoulder'
        ? isHandOrWristOverlay
          ? POSE_INDEX.RIGHT_WRIST
          : overlayJointMode === 'elbow' || overlayJointMode === 'shoulder_rotation'
            ? POSE_INDEX.RIGHT_ELBOW
            : POSE_INDEX.RIGHT_SHOULDER
        : opts.targetJoint === 'left_knee'
          ? POSE_INDEX.LEFT_KNEE
          : opts.targetJoint === 'right_knee'
            ? POSE_INDEX.RIGHT_KNEE
            : POSE_INDEX.NOSE;
  const anchorLm = primary[anchorIdx] ?? primary[POSE_INDEX.NOSE];
  if (anchorLm && opts.romDeg !== null) {
    const anchorPt = primary[anchorIdx]
      ? getSafePoint(anchorIdx, anchorLm)
      : getSafePoint(POSE_INDEX.NOSE, anchorLm);

    // Draw real-time geometric angle arc directly at the active joint
    if (
      opts.targetJoint === 'left_shoulder' ||
      opts.targetJoint === 'right_shoulder' ||
      opts.targetJoint === 'left_knee' ||
      opts.targetJoint === 'right_knee'
    ) {
      const isLeftSide =
        opts.targetJoint === 'left_shoulder' || opts.targetJoint === 'left_knee';
      let refLm: NormalizedLandmark | undefined;
      let movLm: NormalizedLandmark | undefined;
      if (opts.targetJoint === 'left_shoulder' || opts.targetJoint === 'right_shoulder') {
        if (overlayJointMode === 'elbow' || overlayJointMode === 'shoulder_rotation') {
          refLm = primary[isLeftSide ? POSE_INDEX.LEFT_SHOULDER : POSE_INDEX.RIGHT_SHOULDER];
          movLm = primary[isLeftSide ? POSE_INDEX.LEFT_WRIST : POSE_INDEX.RIGHT_WRIST];
        } else if (!isHandOrWristOverlay) {
          refLm = primary[isLeftSide ? POSE_INDEX.LEFT_HIP : POSE_INDEX.RIGHT_HIP];
          movLm = primary[isLeftSide ? POSE_INDEX.LEFT_ELBOW : POSE_INDEX.RIGHT_ELBOW];
        }
      } else {
        refLm = primary[isLeftSide ? POSE_INDEX.LEFT_HIP : POSE_INDEX.RIGHT_HIP];
        movLm = primary[isLeftSide ? POSE_INDEX.LEFT_ANKLE : POSE_INDEX.RIGHT_ANKLE];
      }

      if (movLm && (movLm.visibility ?? 0) >= 0.18) {
        const movPt = toCanvasPt(anchorIdx, movLm);
        const refPt =
          refLm && (refLm.visibility ?? 0) >= 0.18
            ? toCanvasPt(anchorIdx, refLm)
            : { x: anchorPt.x, y: anchorPt.y + 80 };
        const aRef = Math.atan2(refPt.y - anchorPt.y, refPt.x - anchorPt.x);
        const aMov = Math.atan2(movPt.y - anchorPt.y, movPt.x - anchorPt.x);
        let deltaAng = aMov - aRef;
        while (deltaAng <= -Math.PI) deltaAng += Math.PI * 2;
        while (deltaAng > Math.PI) deltaAng -= Math.PI * 2;
        const anticlockwise = deltaAng < 0;

        ctx.save();
        ctx.beginPath();
        ctx.moveTo(anchorPt.x, anchorPt.y);
        ctx.arc(anchorPt.x, anchorPt.y, 32, aRef, aRef + deltaAng, anticlockwise);
        ctx.closePath();
        ctx.globalAlpha = 0.24;
        ctx.fillStyle = activeColor;
        ctx.fill();
        ctx.globalAlpha = 0.92;
        ctx.beginPath();
        ctx.arc(anchorPt.x, anchorPt.y, 32, aRef, aRef + deltaAng, anticlockwise);
        ctx.lineWidth = 3;
        ctx.strokeStyle = activeColor;
        ctx.stroke();
        ctx.restore();
      }
    }

    const jx = Math.max(64, Math.min(w - 64, anchorPt.x));
    const jy = Math.max(54, Math.min(h - 40, anchorPt.y - 42));

    if (opts.holdRatio > 0) {
      ctx.beginPath();
      ctx.arc(jx, jy, 34, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, opts.holdRatio));
      ctx.strokeStyle = '#10B981';
      ctx.lineWidth = 5;
      ctx.stroke();
    }

    const badgeText = `${opts.romDeg.toFixed(1)}° / ${opts.targetRomDeg}°`;
    ctx.font = '800 14px "Sarabun", sans-serif';
    const tw = ctx.measureText(badgeText).width;
    const bw = Math.max(82, tw + 20);
    const bh = 30;
    const bx = jx - bw / 2;
    const by = jy - bh / 2;

    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.strokeStyle = activeColor;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, 15);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(badgeText, jx, jy);
  }

  // All warning & status banners are rendered cleanly BELOW the camera viewport
  // via resolveUnifiedKioskCoachingBanner so nothing ever blocks the patient's body.
  // Multi-person camera bounding boxes when 2+ people enter view
  if (opts.isMultiPerson || landmarksList.length > 1) {
    landmarksList.forEach((person, pIdx) => {
      let minX = w;
      let maxX = 0;
      let minY = h;
      let maxY = 0;
      let any = false;
      for (const idx of LIVE_KEYPOINT_INDICES) {
        const lm = person[idx];
        if (!lm || (lm.visibility ?? 0) < minVisFor(idx)) continue;
        const pt = toCanvasPt(idx, lm);
        const cx = pt.x;
        const cy = pt.y;
        minX = Math.min(minX, cx);
        maxX = Math.max(maxX, cx);
        minY = Math.min(minY, cy);
        maxY = Math.max(maxY, cy);
        any = true;
      }
      if (!any) return;
      const x1 = Math.max(8, minX - 24);
      const y1 = Math.max(8, minY - 28);
      const bw = Math.min(w - x1 - 8, Math.max(72, maxX - minX + 48));
      const bh = Math.min(h - y1 - 8, Math.max(96, maxY - minY + 44));
      const isShieldedBystander = Boolean(opts.rustByteTrackActive && !opts.isMultiPerson);
      const boxHex =
        pIdx === 0
          ? '#10B981'
          : isShieldedBystander
            ? 'rgba(148, 163, 184, 0.85)'
            : '#F59E0B';
      const label =
        pIdx === 0
          ? isShieldedBystander
            ? 'ล็อกคนไข้หลัก (Rust)'
            : 'คนไข้หลัก'
          : isShieldedBystander
            ? 'ตัดออก (คนเดินผ่าน)'
            : 'บุคคลเกินในเฟรม';

      ctx.strokeStyle = boxHex;
      ctx.lineWidth = 3;
      ctx.setLineDash(pIdx === 0 ? [] : [8, 5]);
      ctx.strokeRect(x1, y1, bw, bh);
      ctx.setLineDash([]);

      ctx.font = '800 12px "Sarabun", sans-serif';
      const lw = ctx.measureText(label).width + 16;
      const ly = Math.max(6, y1 - 24);
      ctx.fillStyle = boxHex;
      ctx.fillRect(x1, ly, lw, 22);
      ctx.fillStyle = '#FFFFFF';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, x1 + 8, ly + 11);
    });
  }

  if (opts.smoothingStatusText) {
    ctx.font = '700 11px "Sarabun", sans-serif';
    const textW = ctx.measureText(opts.smoothingStatusText).width;
    const pillW = Math.min(w - 28, textW + 18);
    const pillH = 22;
    const pillX = 14;
    const pillY = h - 32;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
    ctx.beginPath();
    ctx.roundRect(pillX, pillY, pillW, pillH, 11);
    ctx.fill();
    ctx.fillStyle = 'rgba(226, 232, 240, 0.96)';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(opts.smoothingStatusText, pillX + 9, pillY + pillH / 2, pillW - 18);
  }
  ctx.restore();
}

export function SmartRehabKioskUI({
  patient: patientProp,
  ownerBiometrics: ownerBiometricsProp,
  prescribedExercises,
  isStaffAuthorized = false,
  isPoseTestMode = false,
  embeddedInViewport = false,
  initialExerciseCode = null,
  onBackToAdminPortal,
  onBackToOverview,
  onSkipToMinigame,
  onExerciseCompleted,
  onAllExercisesCompleted,
  onEmergencyStop,
  onOpenStaffPortal,
  onOpenLegacyKiosk,
  onSwitchAccount,
}: SmartRehabKioskUIProps) {
  const [testSideOverrides, setTestSideOverrides] = useState<Record<string, ExerciseSideCode>>({});
  const effectivePatient = useMemo(
    () => (patientProp !== undefined ? patientProp : isPoseTestMode ? POSE_TEST_PATIENT : undefined),
    [patientProp, isPoseTestMode],
  );
  const baseExercisesList = useMemo(() => {
    if (prescribedExercises && prescribedExercises.length > 0) {
      return prescribedExercises;
    }
    if (isPoseTestMode) {
      return buildAll15ClinicalExercisePrescriptions();
    }
    return undefined;
  }, [prescribedExercises, isPoseTestMode]);

  const effectivePrescribedExercises = useMemo(() => {
    if (!baseExercisesList) return undefined;
    if (Object.keys(testSideOverrides).length === 0) return baseExercisesList;
    return baseExercisesList.map((rx) => {
      const baseKey = rx.base_code ?? rx.catalog_exercise_id ?? rx.exercise_id;
      const sideOv = testSideOverrides[baseKey];
      return sideOv ? applyExerciseSideOverride(rx, sideOv) : rx;
    });
  }, [baseExercisesList, testSideOverrides]);

  const socketOptions = useMemo(
    () =>
      effectivePrescribedExercises || effectivePatient !== undefined || initialExerciseCode
        ? {
            prescribedExercises: effectivePrescribedExercises,
            patientOverride: effectivePatient,
            initialSelectedExerciseId: initialExerciseCode,
          }
        : undefined,
    [effectivePrescribedExercises, effectivePatient, initialExerciseCode],
  );

  const {
    payload,
    connectionStatus,
    isDemoMode,
    isEdgeDirectCamera,
    sendClientLandmarks,
    toggleDemoMode,
    exerciseOptions,
    selectedExercise,
    setSelectedExercise,
    demoPreset,
    setDemoPreset,
    setDemoPresetState,
    demoRomDeg,
    setDemoRomDeg,
    demoTrunkTiltDeg,
    setDemoTrunkTiltDeg,
    demoDistanceM,
    setDemoDistanceM,
    demoValidReps,
    setDemoHoldRemainingSec,
    setDemoValidReps,
    demoStreakFrames,
    demoFaceMatched,
    autoCycleDemo,
    setAutoCycleDemo,
    triggerEmergencyStop,
    resetDemoSession,
    completeCurrentExercise,
  } = useKioskSocket('ws://localhost:8000/ws/kiosk', socketOptions);

  const sendClientLandmarksRef = useRef(sendClientLandmarks);
  sendClientLandmarksRef.current = sendClientLandmarks;

  const [voiceMuted, setVoiceMuted] = useState<boolean>(() => readStoredKioskVoiceMuted());
  const voiceMutedRef = useRef(voiceMuted);
  voiceMutedRef.current = voiceMuted;
  useEffect(() => subscribeKioskVoiceMuted(setVoiceMuted), []);
  const [zone5VoiceLang, setZone5VoiceLang] = useState<VoiceCoachLanguage>(() =>
    readStoredKioskVoiceLang(),
  );
  const zone5VoiceLangRef = useRef<VoiceCoachLanguage>(zone5VoiceLang);
  zone5VoiceLangRef.current = zone5VoiceLang;
  useEffect(() => subscribeKioskVoiceLang(setZone5VoiceLang), []);

  // Strict per-exercise sequential gate: Speak [Name + Side + How-To] -> Wait until speech finishes -> 3s countdown -> Unlock exercise
  const [rehabBriefingPhase, setRehabBriefingPhase] = useState<RehabBriefingPhase>(() =>
    voiceMuted ? 'COUNTDOWN' : 'SPEAKING_BRIEFING',
  );
  const [briefingCountdownSec, setBriefingCountdownSec] = useState<number>(
    REHAB_POST_SPEECH_COOLDOWN_SEC,
  );
  const [briefingReplayNonce, setBriefingReplayNonce] = useState<number>(0);
  const rehabBriefingPhaseRef = useRef<RehabBriefingPhase>(rehabBriefingPhase);
  rehabBriefingPhaseRef.current = rehabBriefingPhase;
  const exercisePrepLocked = isRehabExerciseLockedByBriefing(rehabBriefingPhase);
  const exercisePrepLockedRef = useRef<boolean>(exercisePrepLocked);
  exercisePrepLockedRef.current = exercisePrepLocked;
  const stopBriefingSpeechRef = useRef<(() => void) | null>(null);
  const briefingStartedAtMsRef = useRef<number>(Date.now());
  const briefingSkipHoldMsRef = useRef<number>(0);
  const briefingSkipProgressUiRef = useRef<number>(0);
  const briefingSkipBlockedUiRef = useRef<boolean>(false);
  const [briefingSkipProgressPct, setBriefingSkipProgressPct] = useState<number>(0);
  const [briefingSkipBlockedByOwner, setBriefingSkipBlockedByOwner] = useState<boolean>(false);

  const handleSkipBriefingSpeech = () => {
    if (rehabBriefingPhaseRef.current !== 'SPEAKING_BRIEFING') return;
    stopBriefingSpeechRef.current?.();
    stopBriefingSpeechRef.current = null;
    cancelAllKioskVoiceSpeech();
    briefingSkipHoldMsRef.current = 0;
    briefingSkipProgressUiRef.current = 0;
    briefingSkipBlockedUiRef.current = false;
    setBriefingSkipProgressPct(0);
    setBriefingSkipBlockedByOwner(false);
    setBriefingCountdownSec(REHAB_POST_SPEECH_COOLDOWN_SEC);
    setRehabBriefingPhase('COUNTDOWN');
    playGameSfx('unlock', { muted: voiceMutedRef.current });
  };
  const handleSkipBriefingSpeechRef = useRef<() => void>(handleSkipBriefingSpeech);
  handleSkipBriefingSpeechRef.current = handleSkipBriefingSpeech;

  const handleToggleVoiceMute = () => {
    const next = writeStoredKioskVoiceMuted(!voiceMutedRef.current);
    voiceMutedRef.current = next;
    setVoiceMuted(next);
    if (next) {
      stopBriefingSpeechRef.current?.();
      stopBriefingSpeechRef.current = null;
      cancelAllKioskVoiceSpeech();
      if (rehabBriefingPhaseRef.current === 'SPEAKING_BRIEFING') {
        setBriefingCountdownSec(REHAB_POST_SPEECH_COOLDOWN_SEC);
        setRehabBriefingPhase('COUNTDOWN');
      }
    } else {
      // When user turns voice BACK ON, immediately play this exercise's briefing -> 3s cooldown
      setBriefingReplayNonce((n) => n + 1);
    }
  };
  const handleSelectZone5VoiceLang = (nextLang: VoiceCoachLanguage) => {
    zone5VoiceLangRef.current = nextLang;
    setZone5VoiceLang(nextLang);
    writeStoredKioskVoiceLang(nextLang);
    if (rehabBriefingPhaseRef.current === 'SPEAKING_BRIEFING') {
      setBriefingReplayNonce((n) => n + 1);
    }
  };
  const [toolsPopoverOpen, setToolsPopoverOpen] = useState<boolean>(false);
  const [showPipCoach, setShowPipCoach] = useState<boolean>(true);
  const [coachModalOpen, setCoachModalOpen] = useState<boolean>(false);
  const [drawerOpen, setDrawerOpen] = useState(() => !patientProp);
  const [formRules, setFormRules] = useState<FormAssessmentRulesConfig>(() => {
    try {
      const saved =
        typeof window !== 'undefined' ? window.localStorage.getItem(FORM_ASSESSMENT_STORAGE_KEY) : null;
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<FormAssessmentRulesConfig>;
        return { ...DEFAULT_FORM_ASSESSMENT_RULES, ...parsed };
      }
    } catch {
      // Ignore storage read errors
    }
    return DEFAULT_FORM_ASSESSMENT_RULES;
  });
  const [formChecklistExpanded, setFormChecklistExpanded] = useState<boolean>(true);
  const [completedIds, setCompletedIds] = useState<string[]>([]);
  const [livePoseActive, setLivePoseActive] = useState<boolean>(true);
  const [isPrivacyMode, setIsPrivacyMode] = useState<boolean>(() => {
    try {
      const saved =
        typeof window !== 'undefined'
          ? window.localStorage.getItem(PRIVACY_MODE_STORAGE_KEY)
          : null;
      if (saved === 'true') return true;
      if (saved === 'false') return false;
    } catch {
      // Ignore storage read errors
    }
    return false;
  });
  const [showSkeletonOverlay, setShowSkeletonOverlay] = useState<boolean>(() => {
    try {
      const saved =
        typeof window !== 'undefined'
          ? window.localStorage.getItem(SKELETON_OVERLAY_STORAGE_KEY)
          : null;
      if (saved === 'false') return false;
      if (saved === 'true') return true;
    } catch {
      // Ignore storage read errors
    }
    return true;
  });
  const [liveFramingHintTh, setLiveFramingHintTh] = useState<string | null>(null);
  const [rehabSafetyAlert, setRehabSafetyAlert] = useState<{
    type: 'emergency' | 'spasticity' | 'fatigue';
    messageTh: string;
    suggestedRom?: number;
  } | null>(null);
  const [fatigueRestSec, setFatigueRestSec] = useState<number>(0);
  const [reducedRomOverrideDeg, setReducedRomOverrideDeg] = useState<number | null>(null);
  const [ownerRehabGuardAlert, setOwnerRehabGuardAlert] = useState<{
    status: OwnerLockStatus;
    text: string;
  } | null>(null);
  const [byteTrackShieldStatus, setByteTrackShieldStatus] = useState<{
    bystandersIgnored: number;
    lockedTrackId: number;
    reidSimilarity: number;
    isCoasting: boolean;
    acceleratedByRust: boolean;
  } | null>(null);
  const [passiveClinicalMotionCue, setPassiveClinicalMotionCue] =
    useState<PassiveClinicalMotionCue | null>(null);
  const latestClinicalMotionRef = useRef<RustClinicalTelemetrySnapshot | null>(null);
  const isPoseTestModeRef = useRef<boolean>(isPoseTestMode);
  isPoseTestModeRef.current = isPoseTestMode;
  const ownerBiometricsRef = useRef<OwnerBiometricTemplate | null | undefined>(
    isPoseTestMode ? null : ownerBiometricsProp,
  );
  ownerBiometricsRef.current = isPoseTestMode ? null : ownerBiometricsProp;
  const manualResetNonceRef = useRef<number>(0);

  // Always use the configured standard target ROM of each exercise (never cap/lower it by enrollment severity/level).
  const effectiveTargetRomDeg = useMemo(() => {
    const manualReduction = reducedRomOverrideDeg ?? 180;
    return Math.max(25, Math.min(selectedExercise.target_rom_deg, manualReduction));
  }, [selectedExercise.target_rom_deg, reducedRomOverrideDeg]);

  const effectiveTargetRomRef = useRef(effectiveTargetRomDeg);
  effectiveTargetRomRef.current = effectiveTargetRomDeg;

  useEffect(() => {
    setReducedRomOverrideDeg(null);
    setRehabSafetyAlert(null);
    setFatigueRestSec(0);
  }, [selectedExercise.exercise_id]);

  useEffect(() => {
    if (fatigueRestSec <= 0) return;
    const timer = window.setInterval(() => {
      setFatigueRestSec((prev) => {
        if (prev <= 1) {
          setRehabSafetyAlert((cur) => (cur?.type === 'fatigue' ? null : cur));
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [fatigueRestSec]);

  const isPrivacyModeRef = useRef(isPrivacyMode);
  isPrivacyModeRef.current = isPrivacyMode;
  const showSkeletonOverlayRef = useRef(showSkeletonOverlay);
  showSkeletonOverlayRef.current = showSkeletonOverlay;

  const canShowManualRepButton = useMemo(() => {
    if (isDemoMode || isStaffAuthorized) return true;
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    return params.get('debug') === '1' || params.get('debug') === 'true';
  }, [isDemoMode, isStaffAuthorized]);

  const handleTogglePrivacyMode = () => {
    const next = !isPrivacyMode;
    setIsPrivacyMode(next);
    try {
      window.localStorage.setItem(PRIVACY_MODE_STORAGE_KEY, String(next));
    } catch {
      // Ignore storage write errors
    }
    if (!next && isDemoMode) {
      setAutoCycleDemo(false);
      setLivePoseActive(true);
      toggleDemoMode(false);
    }
  };

  const handleToggleSkeletonOverlay = () => {
    const next = !showSkeletonOverlay;
    setShowSkeletonOverlay(next);
    try {
      window.localStorage.setItem(SKELETON_OVERLAY_STORAGE_KEY, String(next));
    } catch {
      // Ignore storage write errors
    }
  };

  const handleToggleDemoMode = () => {
    if (isDemoMode) {
      setAutoCycleDemo(false);
      setLivePoseActive(true);
      toggleDemoMode(false);
    } else {
      setLivePoseActive(false);
      setLiveFramingHintTh(null);
      setWrongFormLowerLock(null);
      toggleDemoMode(true);
    }
  };
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [repSuccessToastTh, setRepSuccessToastTh] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const poseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoContainerRef = useRef<HTMLDivElement | null>(null);
  const canvasSizeRef = useRef<{ w: number; h: number }>({ w: 640, h: 480 });
  const holdProgressBarRef = useRef<HTMLDivElement | null>(null);
  const holdTimerTextRef = useRef<HTMLDivElement | null>(null);
  const liveAngleBadgeRef = useRef<HTMLDivElement | null>(null);
  const romGaugeArcRef = useRef<SVGPathElement | null>(null);
  const romGaugeTextRef = useRef<HTMLDivElement | null>(null);

  // Zero-stale-closure 60FPS Refs for Keypoints, Hold Timer & Rep State Machine
  const rawKeypointsRef = useRef<NormalizedLandmark[] | null>(null);
  const smoothedRenderKeypointsRef = useRef<NormalizedLandmark[] | null>(null);
  const allRawKeypointsRef = useRef<NormalizedLandmark[][]>([]);
  const latestKinematicsRef = useRef<LiveJointMeasurement | null>(null);
  const holdElapsedSecRef = useRef<number>(0);
  const completedRepsRef = useRef<number>(0);
  const repPhaseRef = useRef<ElderlyHoldRepState['phase']>('PHASE_1_HOLDING');
  const loweredFrameStreakRef = useRef<number>(0);
  const readyBannerUntilRef = useRef<number>(0);
  const waitLowerStartedAtRef = useRef<number>(0);
  const cooldownStartedAtRef = useRef<number>(0);
  const repCelebrateUntilRef = useRef<number>(0);
  const lastFrameTimeRef = useRef<number>(0);
  const repSuccessToastRef = useRef<string | null>(null);
  const [holdElapsedUiSec, setHoldElapsedUiSec] = useState<number>(0);
  const [isWaitLowerArmUi, setIsWaitLowerArmUi] = useState<boolean>(false);

  // Judge-Ready Clinical AI Pro Telemetry HUD, Session Victory Card & LINE Care Alert states
  const [aiProHudOpen, setAiProHudOpen] = useState<boolean>(false);
  const aiProHudOpenRef = useRef<boolean>(false);
  aiProHudOpenRef.current = aiProHudOpen;
  const [liveAiHudSnap, setLiveAiHudSnap] = useState<{
    kinematics: LiveJointMeasurement | null;
    rotationEval: RotationCycleEvaluation | null;
    rustClinical: RustClinicalTelemetrySnapshot | null;
  }>({ kinematics: null, rotationEval: null, rustClinical: null });
  const lastAiHudEmitAtRef = useRef<number>(0);
  const [caregiverAlert, setCaregiverAlert] = useState<CaregiverAlertPayload | null>(null);
  const [wrongFormLowerLock, setWrongFormLowerLock] = useState<{
    locked: boolean;
    reason: WrongFormLowerGateReason;
    detailTh: string | null;
  } | null>(null);
  const caregiverAlertTimerRef = useRef<number | null>(null);
  const peakRomInSetRef = useRef<number>(0);

  const triggerCaregiverAlert = (
    input: Omit<CaregiverAlertPayload, 'id' | 'timestampLabel'>,
  ) => {
    if (caregiverAlertTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(caregiverAlertTimerRef.current);
      caregiverAlertTimerRef.current = null;
    }
    const nowTime = new Date().toLocaleTimeString('th-TH', {
      hour: '2-digit',
      minute: '2-digit',
    });
    const nextAlert: CaregiverAlertPayload = {
      ...input,
      id: `line-care-${Date.now()}`,
      timestampLabel: `${nowTime} น.`,
    };
    setCaregiverAlert(nextAlert);
    if (typeof window !== 'undefined') {
      caregiverAlertTimerRef.current = window.setTimeout(() => {
        caregiverAlertTimerRef.current = null;
        setCaregiverAlert((cur) => (cur?.id === nextAlert.id ? null : cur));
      }, 8500);
    }
  };

  useEffect(() => {
    return () => {
      if (caregiverAlertTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(caregiverAlertTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    completedRepsRef.current = 0;
    holdElapsedSecRef.current = 0;
    peakRomInSetRef.current = 0;
    repPhaseRef.current = 'PHASE_1_HOLDING';
    loweredFrameStreakRef.current = 0;
    readyBannerUntilRef.current = 0;
    waitLowerStartedAtRef.current = 0;
    cooldownStartedAtRef.current = 0;
    repCelebrateUntilRef.current = 0;
    rawKeypointsRef.current = null;
    smoothedRenderKeypointsRef.current = null;
    allRawKeypointsRef.current = [];
    repSuccessToastRef.current = null;
    setHoldElapsedUiSec(0);
    setIsWaitLowerArmUi(false);
    setRepSuccessToastTh(null);
    setWrongFormLowerLock(null);
    if (holdProgressBarRef.current) {
      holdProgressBarRef.current.style.width = '0%';
    }
    if (holdTimerTextRef.current) {
      holdTimerTextRef.current.textContent = '0.0s';
    }
    if (liveAngleBadgeRef.current) {
      liveAngleBadgeRef.current.textContent = `0° / ${effectiveTargetRomRef.current}°`;
    }
    if (romGaugeTextRef.current) {
      romGaugeTextRef.current.textContent = '0.0°';
    }
    if (romGaugeArcRef.current) {
      romGaugeArcRef.current.style.strokeDashoffset = '150.8';
    }
  }, [selectedExercise.exercise_id, selectedExercise.hold_sec]);

  useEffect(() => {
    if (
      demoValidReps === 0 &&
      completedRepsRef.current > 0 &&
      repPhaseRef.current === 'PHASE_1_HOLDING' &&
      holdElapsedSecRef.current === 0
    ) {
      completedRepsRef.current = 0;
      holdElapsedSecRef.current = 0;
      repPhaseRef.current = 'PHASE_1_HOLDING';
      loweredFrameStreakRef.current = 0;
      readyBannerUntilRef.current = 0;
      waitLowerStartedAtRef.current = 0;
    } else if (demoValidReps > completedRepsRef.current) {
      completedRepsRef.current = demoValidReps;
    }
  }, [demoValidReps]);

  // Keep `<canvas>` dimensions synchronized 1:1 with `<div ref={videoContainerRef}>` via ResizeObserver
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    const container = videoContainerRef.current;
    if (!container) return;
    const syncDims = () => {
      const cw = Math.round(container.clientWidth || 640);
      const ch = Math.round(container.clientHeight || 480);
      if (cw > 0 && ch > 0) {
        canvasSizeRef.current = { w: cw, h: ch };
        const cvs = poseCanvasRef.current;
        if (cvs) {
          const dpr = Math.min(window.devicePixelRatio || 1, 2);
          const targetW = Math.round(cw * dpr);
          const targetH = Math.round(ch * dpr);
          if (cvs.width !== targetW || cvs.height !== targetH) {
            cvs.width = targetW;
            cvs.height = targetH;
          }
        }
      }
    };
    syncDims();
    const ro = new ResizeObserver(syncDims);
    ro.observe(container);
    return () => ro.disconnect();
  }, [livePoseActive, isEdgeDirectCamera, cameraError, isDemoMode, Boolean(payload.frame_base64)]);

  const onExerciseCompletedRef = useRef(onExerciseCompleted);
  const onAllExercisesCompletedRef = useRef(onAllExercisesCompleted);
  const selectedExerciseRef = useRef(selectedExercise);
  const demoValidRepsRef = useRef(demoValidReps);
  const demoPresetRef = useRef(demoPreset);
  const formRulesRef = useRef<FormAssessmentRulesConfig>(formRules);
  const countingLockedRef = useRef(false);

  const poseGuardTelemetryRef = useRef<RehabPoseGuardTelemetry>({
    activeRomDeg: 0,
    armsNearOrAboveFace: false,
    posePersonCount: 1,
    torsoCx: -1,
    torsoCy: -1,
    shoulderWidth: -1,
    updatedAtMs: 0,
  });

  const ownerGuardEnabled =
    !isPoseTestMode &&
    !autoCycleDemo &&
    !isEdgeDirectCamera &&
    livePoseActive &&
    payload.kiosk_state !== 'EMERGENCY_HALT' &&
    isFormRuleActive(formRules, 'identity') &&
    Boolean(payload.patient?.id || patientProp?.id) &&
    Boolean(ownerBiometricsProp?.masterEmbedding?.length);
  const ownerFaceGuard = useAccountOwnerFaceGuard({
    enabled: ownerGuardEnabled,
    videoRef,
    ownerBiometrics: ownerBiometricsProp,
    poseTelemetryRef: poseGuardTelemetryRef,
  });
  const ownerFaceGuardRef = useRef(ownerFaceGuard);
  ownerFaceGuardRef.current = ownerFaceGuard;

  const effectiveOwnerIdentityStatus: AccountOwnerIdentityStatus =
    !isPoseTestMode &&
    isFormRuleActive(formRules, 'identity') &&
    (payload.kiosk_state === 'PAUSED_IMPOSTOR' || payload.identity_guard?.status === 'IMPOSTOR')
      ? 'UNAUTHORIZED_PERSON'
      : ownerFaceGuard.identityStatus;
  const canExerciseByOwnerGuard =
    (!ownerFaceGuard.active || ownerFaceGuard.canExercise) &&
    effectiveOwnerIdentityStatus !== 'UNAUTHORIZED_PERSON';

  const prevIdentityStatusRef = useRef<AccountOwnerIdentityStatus>(effectiveOwnerIdentityStatus);

  useEffect(() => {
    const prevStatus = prevIdentityStatusRef.current;
    prevIdentityStatusRef.current = effectiveOwnerIdentityStatus;
    if (effectiveOwnerIdentityStatus !== 'UNAUTHORIZED_PERSON' || prevStatus === 'UNAUTHORIZED_PERSON') {
      return;
    }
    triggerCaregiverAlert({
      kind: 'OWNER_GUARD',
      titleTh: 'แจ้งเตือนความปลอดภัย: ตรวจพบบุคคลอื่นหน้ากล้อง',
      bodyTh: `ระบบ Owner Face Guard ระงับการนับรอบชั่วคราว เนื่องจากบุคคลหน้ากล้องไม่ตรงกับคุณ ${ownerBiometricsProp?.fullName || patient?.name || patientProp?.name || 'ผู้ป่วย'}`,
      patientName: ownerBiometricsProp?.fullName || patient?.name || patientProp?.name || 'ผู้ป่วย',
      metricBadgeTh: 'LOCKED',
    });
  }, [effectiveOwnerIdentityStatus]);

  onExerciseCompletedRef.current = onExerciseCompleted;
  onAllExercisesCompletedRef.current = onAllExercisesCompleted;
  selectedExerciseRef.current = selectedExercise;
  demoValidRepsRef.current = demoValidReps;
  demoPresetRef.current = demoPreset;
  formRulesRef.current = formRules;
  countingLockedRef.current =
    exercisePrepLocked ||
    (!isPoseTestMode &&
      isFormRuleActive(formRules, 'identity') &&
      (!canExerciseByOwnerGuard ||
        payload.kiosk_state === 'PAUSED_MULTI_PERSON' ||
        payload.kiosk_state === 'PAUSED_IMPOSTOR' ||
        payload.identity_guard?.is_counting_allowed === false));

  useEffect(() => {
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(FORM_ASSESSMENT_STORAGE_KEY, JSON.stringify(formRules));
      }
    } catch {
      // Ignore storage write errors
    }
  }, [formRules]);

  useEffect(() => {
    if (
      (demoPreset === 'WRONG_LIMB' && !isFormRuleActive(formRules, 'limb')) ||
      (demoPreset === 'WRONG_PLANE' && !isFormRuleActive(formRules, 'plane')) ||
      (demoPreset === 'TRUNK_LEAN' && !isFormRuleActive(formRules, 'trunk')) ||
      (demoPreset === 'MULTI_PERSON' && !isFormRuleActive(formRules, 'identity'))
    ) {
      setDemoPresetState('ACTIVE_REP');
    }
  }, [formRules, demoPreset, setDemoPresetState]);

  const toggleMasterFormAssessment = () => {
    setFormRules((prev) => {
      const nextEnabled = !prev.enabled;
      if (nextEnabled) {
        setFormChecklistExpanded(true);
      }
      return { ...prev, enabled: nextEnabled };
    });
  };

  const toggleSingleFormRule = (rule: FormAssessmentRuleKey) => {
    setFormRules((prev) => {
      if (!prev.enabled) {
        return { ...prev, enabled: true, [rule]: true };
      }
      return { ...prev, [rule]: !prev[rule] };
    });
  };

  const resetAllFormRules = () => {
    setFormRules(DEFAULT_FORM_ASSESSMENT_RULES);
    setFormChecklistExpanded(true);
  };

  const { kiosk_state, patient, telemetry_analysis, rep_counter, ui_directives, tts_voice_th } = payload;
  const compensations = telemetry_analysis.compensation_detected;
  // Strictly passive trunk lean indicator (> 18 deg) in live mode; shoulder hike never blocks or penalizes live timer.
  const trunkLeanAlert =
    isFormRuleActive(formRules, 'trunk') &&
    (isDemoMode ? compensations.includes('TRUNK_LEAN') : (telemetry_analysis.trunk_tilt_deg ?? 0) > 18);
  const shoulderHikeAlert =
    isFormRuleActive(formRules, 'posture') && isDemoMode && compensations.includes('SHOULDER_HIKE');
  const tooFastAlert = isFormRuleActive(formRules, 'velocity') && isDemoMode && compensations.includes('TOO_FAST');
  const wrongLimbAlert = isFormRuleActive(formRules, 'limb') && compensations.includes('WRONG_LIMB');
  const wrongPlaneAlert = isFormRuleActive(formRules, 'plane') && compensations.includes('WRONG_PLANE');
  const activeExpectedPlane = resolveExpectedPlaneForExercise(selectedExercise);
  const briefingSide: ExerciseSideCode =
    resolveExerciseSideFromMeta(selectedExercise, selectedExercise.target_joint, activeExpectedPlane) ??
    'RIGHT';
  const activeExerciseBriefing = useMemo(
    () => buildRehabExerciseBriefing(selectedExercise, briefingSide, zone5VoiceLang),
    [selectedExercise, briefingSide, zone5VoiceLang],
  );
  const activeExerciseBriefingRef = useRef(activeExerciseBriefing);
  activeExerciseBriefingRef.current = activeExerciseBriefing;
  const isHoldPhase = kiosk_state === 'HOLD_PHASE';
  const isRepCelebration = kiosk_state === 'REP_COMPLETED' || kiosk_state === 'SET_FINISHED';
  const isEmergency = kiosk_state === 'EMERGENCY_HALT';
  const isMultiPersonState =
    kiosk_state === 'PAUSED_MULTI_PERSON' || payload.identity_guard?.status === 'MULTI_PERSON';
  const isImpostorState =
    effectiveOwnerIdentityStatus === 'UNAUTHORIZED_PERSON' ||
    kiosk_state === 'PAUSED_IMPOSTOR' ||
    payload.identity_guard?.status === 'IMPOSTOR';
  const unifiedCoachingBanner = resolveUnifiedKioskCoachingBanner({
    exercise: selectedExercise,
    expectedPlane: activeExpectedPlane,
    kioskState: kiosk_state,
    wrongLimbAlert,
    wrongPlaneAlert,
    trunkLeanAlert,
    shoulderHikeAlert,
    tooFastAlert,
    isMultiPerson: isMultiPersonState,
    isImpostor: isImpostorState,
    ownerRehabGuardAlert,
    rehabSafetyAlert,
    fatigueRestSec,
    safetyGuardBannerTh: telemetry_analysis.safety_guard_banner_th,
    framingHintTh: liveFramingHintTh,
    repSuccessToastTh,
    holdRemainingSec: rep_counter.hold_remaining_sec,
    holdTargetSec: Math.min(1.5, Math.max(0.5, selectedExercise.hold_sec || 1.5)),
    currentRomDeg: telemetry_analysis.current_rom_deg,
    targetRomDeg: effectiveTargetRomDeg,
    validReps: rep_counter.valid_reps,
    targetReps: selectedExercise.target_reps,
    wrongFormLowerLock,
    calibrationMessageTh:
      !isDemoMode && livePoseActive && !isEdgeDirectCamera && !cameraReady && !cameraError
        ? 'กำลังเปิดกล้องตรวจจับท่าทาง...'
        : payload.calibration && !payload.calibration.is_calibrated
          ? payload.calibration.message_th
          : null,
  });

  const handleEmergencyStopClick = (customReason?: string) => {
    const reasonMsg =
      typeof customReason === 'string' && customReason.trim().length > 0
        ? customReason.trim()
        : `กดปุ่มหยุดฉุกเฉินระหว่างฝึกท่า ${selectedExercise.name_th}`;
    if (reasonMsg.includes('เสียสมดุล')) {
      setRehabSafetyAlert({
        type: 'emergency',
        messageTh: 'ตรวจพบการเสียสมดุล กรุณานั่งพักและจับราวจับ',
      });
    }
    triggerEmergencyStop();
    onEmergencyStop?.({
      reason: reasonMsg,
      patientId: patient?.id ?? patientProp?.id ?? undefined,
      exerciseNameTh: selectedExercise.name_th,
    });
  };
  const triggerBalanceEmergencyRef = useRef(handleEmergencyStopClick);
  triggerBalanceEmergencyRef.current = handleEmergencyStopClick;

  const sessionPeakRomRef = useRef<number>(0);
  const currentRepHoldSamplesRef = useRef<number[]>([]);
  const completedRepAnglesRef = useRef<number[]>([]);
  const [completedRepAnglesDeg, setCompletedRepAnglesDeg] = useState<number[]>([]);

  useEffect(() => {
    sessionPeakRomRef.current = 0;
    currentRepHoldSamplesRef.current = [];
    completedRepAnglesRef.current = [];
    setCompletedRepAnglesDeg([]);
  }, [selectedExercise.exercise_id]);

  // Only accumulate live session peak from genuine active movement frames (never during briefing/3s cooldown or synthetic SET_FINISHED/REP_COMPLETED 180 overrides)
  if (
    !exercisePrepLocked &&
    canExerciseByOwnerGuard &&
    !isRepCelebration &&
    Number.isFinite(telemetry_analysis.current_rom_deg) &&
    telemetry_analysis.current_rom_deg > sessionPeakRomRef.current
  ) {
    sessionPeakRomRef.current = telemetry_analysis.current_rom_deg;
  }

  const resolveCompletedExerciseMetrics = (completedRepsCount: number) => {
    const repAngles = completedRepAnglesRef.current;
    const summary = summarizeCompletedRepRomMetrics({
      repAnglesDeg: repAngles,
      targetRomDeg: effectiveTargetRomRef.current,
      targetReps: selectedExercise.target_reps,
    });
    if (summary.completedReps > 0) {
      return {
        avgRomDeg: summary.avgRomDeg,
        peakRomDeg: summary.maxRomDeg,
        repAnglesDeg: summary.repAnglesDeg,
        accuracyPercent: summary.accuracyPercent,
        detailedScoreOutOf10: summary.detailedScoreOutOf10,
        completedReps: Math.max(completedRepsCount, summary.completedReps),
      };
    }
    // No per-rep samples recorded (e.g. staff manual finish before rep 1): use real measured peak if any, never fake 180
    const measuredRealRom = Number(
      Math.max(
        sessionPeakRomRef.current,
        peakRomInSetRef.current,
        !isRepCelebration ? telemetry_analysis.current_rom_deg || 0 : 0,
      ).toFixed(1),
    );
    const safeGoal = Math.max(1, effectiveTargetRomRef.current);
    const derivedAcc =
      measuredRealRom > 0 ? Math.round(Math.min(100, (measuredRealRom / safeGoal) * 100)) : 0;
    const derivedScore10 = Number(((derivedAcc / 100) * 10).toFixed(1));
    return {
      avgRomDeg: measuredRealRom,
      peakRomDeg: measuredRealRom,
      repAnglesDeg: measuredRealRom > 0 ? [measuredRealRom] : [],
      accuracyPercent: derivedAcc,
      detailedScoreOutOf10: derivedScore10,
      completedReps: completedRepsCount,
    };
  };

  const syncCompletedExerciseHistory = (
    completedRepsCount: number,
    recordedRomDeg: number,
    sourceSessionId: string,
    accuracyScorePct: number,
    repAnglesDeg: readonly number[] = [],
  ) => {
    const pid = patient?.id ?? patientProp?.id;
    if (isPoseTestMode || !pid || !canExerciseByOwnerGuard) return;
    const parsed = parseExerciseCodeAndSide(
      selectedExercise.effective_code || selectedExercise.base_code || selectedExercise.exercise_id,
      selectedExercise.prescribed_side,
    );
    const targetSide = parsed.side === 'LEFT' ? 'LEFT' : parsed.side === 'BOTH' ? 'BOTH' : 'RIGHT';
    const patientHn = patient?.hn ?? patientProp?.hn ?? '';
    const autoResult = calculateMahidolScoreFromCourse({
      achievedRomDeg: recordedRomDeg,
      targetRomDeg: effectiveTargetRomRef.current,
      completedReps: completedRepsCount,
      targetReps: selectedExercise.target_reps,
      accuracyScore: accuracyScorePct,
      sourceSessionId,
      exerciseCode: parsed.baseCode,
      exerciseNameTh: selectedExercise.name_th,
      targetSide,
      assessedAt: new Date().toISOString(),
      facilityName: 'ตู้ Kiosk กายภาพอัจฉริยะ Dr.Tech.Care',
      patientId: pid,
      patientHn,
    });
    const payload = buildAssessmentInputFromCourseResult({
      result: autoResult,
      patient: {
        id: pid,
        hn: patientHn,
        universalHealthLinkCode:
          patient?.universalHealthLinkCode ?? patientProp?.universalHealthLinkCode ?? undefined,
      },
      facilityName: 'ตู้ Kiosk กายภาพอัจฉริยะ Dr.Tech.Care',
    });
    if (repAnglesDeg.length > 0) {
      const repSummary = summarizeCompletedRepRomMetrics({
        repAnglesDeg,
        targetRomDeg: effectiveTargetRomRef.current,
        targetReps: selectedExercise.target_reps,
      });
      payload.clinical_handover_note = `${repSummary.repBreakdownTextTh} | ${payload.clinical_handover_note}`;
    }
    const rustClinicalNoteTh = formatRustClinicalHandoverNoteTh(latestClinicalMotionRef.current);
    if (rustClinicalNoteTh) {
      payload.clinical_handover_note = `${payload.clinical_handover_note} | ${rustClinicalNoteTh}`;
    }
    void upsertCourseAutoAssessment(payload);
  };

  const buildCompletedCourseSessionId = (completedRepsCount: number): string => {
    const pid = patient?.id ?? patientProp?.id ?? 'kiosk';
    const parsed = parseExerciseCodeAndSide(
      selectedExercise.effective_code || selectedExercise.base_code || selectedExercise.exercise_id,
      selectedExercise.prescribed_side,
    );
    const todayIso = formatLocalIsoDate(new Date());
    return `kiosk-course-${pid}-${parsed.baseCode}-${todayIso}-${completedRepsCount}`;
  };

  const markCurrentExerciseCompleted = () => {
    if (!canExerciseByOwnerGuard) return;
    const realMetrics = resolveCompletedExerciseMetrics(
      Math.max(rep_counter.valid_reps, completedRepAnglesRef.current.length || selectedExercise.target_reps),
    );
    completeCurrentExercise();
    if (!completedIds.includes(selectedExercise.exercise_id)) {
      const sourceSessionId = buildCompletedCourseSessionId(realMetrics.completedReps);
      setCompletedIds((prev) =>
        prev.includes(selectedExercise.exercise_id)
          ? prev
          : [...prev, selectedExercise.exercise_id],
      );
      onExerciseCompletedRef.current?.(selectedExercise, {
        peakRomDeg: realMetrics.peakRomDeg,
        avgRomDeg: realMetrics.avgRomDeg,
        repAnglesDeg: realMetrics.repAnglesDeg,
        accuracyPercent: realMetrics.accuracyPercent,
        detailedScoreOutOf10: realMetrics.detailedScoreOutOf10,
        completedReps: realMetrics.completedReps,
        sourceSessionId,
        clinicalMotion: latestClinicalMotionRef.current,
      });
      syncCompletedExerciseHistory(
        realMetrics.completedReps,
        realMetrics.avgRomDeg,
        sourceSessionId,
        realMetrics.accuracyPercent,
        realMetrics.repAnglesDeg,
      );
    }
  };

  const exerciseListSignature = exerciseOptions.map((item) => item.exercise_id).join('|');
  useEffect(() => {
    setCompletedIds([]);
  }, [exerciseListSignature]);

  const currentExerciseIndex = Math.max(
    0,
    exerciseOptions.findIndex((opt) => opt.exercise_id === selectedExercise.exercise_id),
  );
  const allExercisesCompleted =
    exerciseOptions.length > 0 && completedIds.length >= exerciseOptions.length;
  const nextUncompletedExercise = useMemo(() => {
    const afterCurrent = exerciseOptions.find(
      (opt, idx) =>
        idx > currentExerciseIndex &&
        opt.exercise_id !== selectedExercise.exercise_id &&
        !completedIds.includes(opt.exercise_id),
    );
    if (afterCurrent) return afterCurrent;
    return exerciseOptions.find(
      (opt) => opt.exercise_id !== selectedExercise.exercise_id && !completedIds.includes(opt.exercise_id),
    );
  }, [exerciseOptions, currentExerciseIndex, selectedExercise.exercise_id, completedIds]);

  // Mark exercise completed once target reps are reached (strictly gated by verified account owner)
  useEffect(() => {
    if (!canExerciseByOwnerGuard) return;
    if (rep_counter.valid_reps < selectedExercise.target_reps) return;
    if (completedIds.includes(selectedExercise.exercise_id)) return;
    const realMetrics = resolveCompletedExerciseMetrics(rep_counter.valid_reps);
    const sourceSessionId = buildCompletedCourseSessionId(realMetrics.completedReps);
    setCompletedIds((prev) =>
      prev.includes(selectedExercise.exercise_id) ? prev : [...prev, selectedExercise.exercise_id],
    );
    onExerciseCompletedRef.current?.(selectedExercise, {
      peakRomDeg: realMetrics.peakRomDeg,
      avgRomDeg: realMetrics.avgRomDeg,
      repAnglesDeg: realMetrics.repAnglesDeg,
      accuracyPercent: realMetrics.accuracyPercent,
      detailedScoreOutOf10: realMetrics.detailedScoreOutOf10,
      completedReps: realMetrics.completedReps,
      sourceSessionId,
      clinicalMotion: latestClinicalMotionRef.current,
    });
    syncCompletedExerciseHistory(
      realMetrics.completedReps,
      realMetrics.avgRomDeg,
      sourceSessionId,
      realMetrics.accuracyPercent,
      realMetrics.repAnglesDeg,
    );
  }, [canExerciseByOwnerGuard, rep_counter.valid_reps, selectedExercise, completedIds]);

  // Auto-advance to the next uncompleted exercise after completing one set (disabled in staff Pose Test sandbox)
  useEffect(() => {
    if (isPoseTestMode) return;
    if (!completedIds.includes(selectedExercise.exercise_id)) return;
    if (allExercisesCompleted) {
      if (!onAllExercisesCompletedRef.current) return;
      const doneTimer = window.setTimeout(() => {
        onAllExercisesCompletedRef.current?.();
      }, 2200);
      return () => window.clearTimeout(doneTimer);
    }
    if (!nextUncompletedExercise) return;
    const nextTimer = window.setTimeout(() => {
      setSelectedExercise(nextUncompletedExercise);
    }, 1800);
    return () => window.clearTimeout(nextTimer);
  }, [
    isPoseTestMode,
    completedIds,
    selectedExercise.exercise_id,
    allExercisesCompleted,
    nextUncompletedExercise,
    setSelectedExercise,
  ]);

  // Sequential per-exercise voice briefing -> 3-second cooldown -> unlock gate (ONLY spoken voice in rehab)
  const exerciseBriefingKey = `${selectedExercise.exercise_id}|${briefingSide}|${briefingReplayNonce}`;
  useEffect(() => {
    if (typeof window === 'undefined') return;
    stopBriefingSpeechRef.current?.();
    stopBriefingSpeechRef.current = null;

    if (isEmergency || allExercisesCompleted || autoCycleDemo) {
      setRehabBriefingPhase('READY');
      setBriefingCountdownSec(0);
      return;
    }

    holdElapsedSecRef.current = 0;
    repPhaseRef.current = 'PHASE_1_HOLDING';
    loweredFrameStreakRef.current = 0;
    currentRepHoldSamplesRef.current = [];
    setHoldElapsedUiSec(0);
    setIsWaitLowerArmUi(false);

    if (voiceMutedRef.current) {
      cancelAllKioskVoiceSpeech();
      setBriefingCountdownSec(REHAB_POST_SPEECH_COOLDOWN_SEC);
      setRehabBriefingPhase('COUNTDOWN');
      return;
    }

    let cancelled = false;
    briefingStartedAtMsRef.current = Date.now();
    briefingSkipHoldMsRef.current = 0;
    briefingSkipProgressUiRef.current = 0;
    briefingSkipBlockedUiRef.current = false;
    setBriefingSkipProgressPct(0);
    setBriefingSkipBlockedByOwner(false);
    setBriefingCountdownSec(REHAB_POST_SPEECH_COOLDOWN_SEC);
    setRehabBriefingPhase('SPEAKING_BRIEFING');
    const stopHandle = playRehabBriefingSpeech(
      activeExerciseBriefingRef.current.spokenText,
      zone5VoiceLangRef.current,
      () => {
        if (cancelled) return;
        stopBriefingSpeechRef.current = null;
        setBriefingCountdownSec(REHAB_POST_SPEECH_COOLDOWN_SEC);
        setRehabBriefingPhase('COUNTDOWN');
      },
    );
    stopBriefingSpeechRef.current = stopHandle;

    return () => {
      cancelled = true;
      stopHandle();
      if (stopBriefingSpeechRef.current === stopHandle) {
        stopBriefingSpeechRef.current = null;
      }
    };
  }, [exerciseBriefingKey, isEmergency, allExercisesCompleted, autoCycleDemo]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (rehabBriefingPhase !== 'COUNTDOWN') return;

    let remaining = REHAB_POST_SPEECH_COOLDOWN_SEC;
    setBriefingCountdownSec(remaining);
    playGameSfx('tap', { muted: voiceMutedRef.current });

    const intervalId = window.setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        window.clearInterval(intervalId);
        holdElapsedSecRef.current = 0;
        repPhaseRef.current = 'PHASE_1_HOLDING';
        loweredFrameStreakRef.current = 0;
        currentRepHoldSamplesRef.current = [];
        setBriefingCountdownSec(0);
        setRehabBriefingPhase('READY');
        playGameSfx('unlock', { muted: voiceMutedRef.current });
        return;
      }
      setBriefingCountdownSec(remaining);
      playGameSfx('tap', { muted: voiceMutedRef.current });
    }, 1000);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [rehabBriefingPhase, exerciseBriefingKey]);

  // Live MediaPipe PoseLandmarker camera tracking (skip when Python Edge Vision owns the physical webcam)
  useEffect(() => {
    if (!livePoseActive || autoCycleDemo || isEmergency || isEdgeDirectCamera) {
      setCameraReady(false);
      return;
    }

    let active = true;
    let stream: MediaStream | null = null;
    let rafId = 0;
    let rvfcId: number | null = null;
    let poseLandmarker: PoseLandmarker | null = null;
    let poseDelegate: VisionDelegate = 'CPU';
    let faceLandmarker: FaceLandmarker | null = null;
    let handLandmarker: HandLandmarker | null = null;
    let handDelegate: VisionDelegate = 'CPU';
    let handInitRequested = false;
    let handFrameToggle = 0;
    let roiHandLandmarker: HandLandmarker | null = null;
    let roiHandDelegate: VisionDelegate = 'GPU';
    let roiHandInitRequested = false;
    let roiHandCpuFallbackRequested = false;
    let roiHandConsecutiveErrors = 0;
    let roiHandCanvas: HTMLCanvasElement | null = null;
    let roiHandCtx: CanvasRenderingContext2D | null = null;
    let aiCaptureCanvas: HTMLCanvasElement | null = null;
    let aiCaptureCtx: CanvasRenderingContext2D | null = null;
    let lastFaceCheckAt = 0;
    let hasNewVideoFrame = false;
    let prevStabilizedPose: NormalizedLandmark[] | null = null;
    let prevKinematicPose: NormalizedLandmark[] | null = null;
    let cachedOwnerFaceCount = 0;
    let cachedOwnerFaceBox: OwnerFaceBoxMetrics | null = null;
    let cachedOwnerExtraBoxes: OwnerFaceBoxMetrics[] = [];
    let lastOwnerRehabKey = '';
    let lastValidPoseAt = 0;
    let lastFrameAt = 0;
    let smoothedRom: number | null = 0;
    let smoothedTilt = 0;
    let singlePersonRecoveryFrames = 0;
    let trackedExId = selectedExerciseRef.current.exercise_id;
    let trackedResetNonce = manualResetNonceRef.current;
    let torsoAnchor: TorsoAnchorState | null = null;
    const landmarkSmoother = new LandmarkSmoother({
      alpha: 0.25,
      adaptive: true,
      minAlpha: 0.1,
      maxAlpha: 0.85,
      velocityScale: 15.0,
    });
    const measureLandmarkSmoother = new LandmarkSmoother({
      alpha: 0.25,
      adaptive: true,
      minAlpha: 0.1,
      maxAlpha: 0.85,
      velocityScale: 15.0,
    });
    const pose2dOneEuroFilter = new ClinicalOneEuroLandmarkFilter(
      CLINICAL_POSE_ONE_EURO_PRESET.minCutoff,
      CLINICAL_POSE_ONE_EURO_PRESET.beta,
      CLINICAL_POSE_ONE_EURO_PRESET.dCutoff,
    );
    const measurePose2dOneEuroFilter = new ClinicalOneEuroLandmarkFilter(
      CLINICAL_POSE_ONE_EURO_PRESET.minCutoff,
      CLINICAL_POSE_ONE_EURO_PRESET.beta,
      CLINICAL_POSE_ONE_EURO_PRESET.dCutoff,
    );
    const worldOneEuroFilter = new ClinicalOneEuroLandmarkFilter(
      CLINICAL_POSE_ONE_EURO_PRESET.minCutoff,
      CLINICAL_POSE_ONE_EURO_PRESET.beta,
      CLINICAL_POSE_ONE_EURO_PRESET.dCutoff,
    );
    const handOneEuroFilter = new ClinicalHandOneEuroFilter(
      1.25,
      12.0,
      CLINICAL_HAND_ONE_EURO_PRESET.dCutoff,
    );
    const handWorldOneEuroFilter = new ClinicalHandOneEuroFilter(
      1.25,
      12.0,
      CLINICAL_HAND_ONE_EURO_PRESET.dCutoff,
    );
    // Rust Pose WASM v6.0 Zero-Lag Trackers:
    // - Render tracker uses conservative stationary-gated phase-lead + 60-120FPS sub-frame extrapolation
    //   so skeleton lines stay rock-steady when still and glide 1:1 on deliberate limb motion.
    // - Measure & 3D World trackers use leadMs = 0 (zero overshoot) with tuned cutoff
    //   so clinical joint ROM angles stay clean and free of MediaPipe jitter spikes.
    const realtimeRenderTracker = new RustRealtimePoseTracker(33, 1.15, 16.0, 0.022);
    const realtimeMeasureTracker = new RustRealtimePoseTracker(33, 1.45, 22.0, 0.0);
    const realtimeWorldTracker = new RustRealtimePoseTracker(33, 1.45, 22.0, 0.0);
    // Rust Pose WASM v10.0 SIMD128 Mini-ByteTrack Multi-Person Patient Lock + 48-D Torso Re-ID:
    // Isolates the verified patient cleanly when nurses/relatives walk through frame without false pause.
    const byteTrackPatientLock = new RustByteTrackPatientLockHandle();
    // Rust Pose WASM v4.0/v5.0 SIMD128 Clinical Motion Quality (Tremor FFT 4-12Hz, Smoothness, Fatigue)
    // and Shoulder-Normalized Elderly Rapid Vertical-Drop / Chair-Slip Safety Guard.
    const rustFallSafetyGuard = new RustFallSafetyGuard();
    const clinicalMotionTracker = new RustClinicalMotionTracker(180);
    let btTorsoCanvas: HTMLCanvasElement | null = null;
    let btTorsoCtx: CanvasRenderingContext2D | null = null;
    let lastBtSingleTorsoSampleAt = 0;
    let lastBtMultiTorsoSampleAt = 0;
    let latestBtBystanderShield = false;
    let latestBtIsCoasting = false;
    let latestBtCoastFrames = 0;
    let lastBtUiEmitAt = 0;
    let lastBtUiKey = '';
    let rustFallStartAtMs = 0;
    let latestFallReport: RustFallSafetyReport | null = null;
    let lastClinicalEvalAt = 0;
    let lastPassiveCueKey = '';
    let repStartedAtMs = 0;
    let leftRomSum = 0;
    let leftRomCount = 0;
    let rightRomSum = 0;
    let rightRomCount = 0;
    let avgPoseInferMs = 18;
    let prevPoseDetectWallMs = 0;
    const boneBaselineCalibrator = new AutoBoneBaselineCalibrator();
    const rotationCycleTracker = new ClinicalRotationCycleTracker();
    let latestMeasureLandmarks: NormalizedLandmark[] | null = null;
    let latestHandLandmarksBySide: { left?: NormalizedLandmark[]; right?: NormalizedLandmark[] } = {};
    let latestHandWorldLandmarksBySide: { left?: NormalizedLandmark[]; right?: NormalizedLandmark[] } = {};
    let lastHandSeenAtBySide: { left: number; right: number } = { left: 0, right: 0 };
    let handConsecutiveErrors = 0;
    let handCpuFallbackRequested = false;
    let latestHandBiomechanics: LiveJointMeasurement['handBiomechanics'] = null;
    let latestRotationEval: RotationCycleEvaluation | null = null;
    let latestOverlayHint: ElderlyTargetOverlayHint | null = null;
    let smoothingMode: 'one_euro' | 'adaptive_ema' | 'fixed_ema' = 'one_euro';
    let enableCustomSmooth = true;
    const formatSmoothingHud = () => {
      if (!enableCustomSmooth) {
        return `Smoothing: OFF • [1] On/Off [2] Mode [+/-] Alpha`;
      }
      if (smoothingMode === 'one_euro') {
        const btTag = latestBtBystanderShield ? ' + ByteTrack Shield' : '';
        return `Tracking: Rust Zero-Lag 60FPS${isRustPoseWasmReady() ? ' SIMD' : ''}${btTag} • [1] On/Off [2] Mode`;
      }
      if (smoothingMode === 'adaptive_ema') {
        return `Smoothing: Adaptive EMA (min=${landmarkSmoother.minAlpha.toFixed(2)}, max=${landmarkSmoother.maxAlpha.toFixed(2)}) • [1] On/Off [2] Mode [+/-] Alpha`;
      }
      return `Smoothing: Fixed EMA (alpha=${landmarkSmoother.alpha.toFixed(2)}) • [1] On/Off [2] Mode [+/-] Alpha`;
    };
    const handleSmoothingKeyDown = (event: KeyboardEvent) => {
      const targetEl = event.target as HTMLElement | null;
      if (
        targetEl &&
        (targetEl.tagName === 'INPUT' ||
          targetEl.tagName === 'TEXTAREA' ||
          targetEl.tagName === 'SELECT' ||
          targetEl.isContentEditable)
      ) {
        return;
      }
      if (event.key === '1') {
        enableCustomSmooth = !enableCustomSmooth;
        if (!enableCustomSmooth) {
          landmarkSmoother.reset();
          measureLandmarkSmoother.reset();
          pose2dOneEuroFilter.reset();
          measurePose2dOneEuroFilter.reset();
          worldOneEuroFilter.reset();
          handOneEuroFilter.reset();
          handWorldOneEuroFilter.reset();
          realtimeRenderTracker.reset();
          realtimeMeasureTracker.reset();
          realtimeWorldTracker.reset();
        }
      } else if (event.key === '2') {
        smoothingMode =
          smoothingMode === 'one_euro'
            ? 'adaptive_ema'
            : smoothingMode === 'adaptive_ema'
              ? 'fixed_ema'
              : 'one_euro';
        landmarkSmoother.adaptive = smoothingMode === 'adaptive_ema';
        measureLandmarkSmoother.adaptive = smoothingMode === 'adaptive_ema';
      } else if (event.key === '+' || event.key === '=') {
        landmarkSmoother.alpha = Math.min(0.95, Number((landmarkSmoother.alpha + 0.05).toFixed(2)));
        measureLandmarkSmoother.alpha = landmarkSmoother.alpha;
      } else if (event.key === '-' || event.key === '_') {
        landmarkSmoother.alpha = Math.max(0.05, Number((landmarkSmoother.alpha - 0.05).toFixed(2)));
        measureLandmarkSmoother.alpha = landmarkSmoother.alpha;
      }
    };
    window.addEventListener('keydown', handleSmoothingKeyDown);
    let occludedFrames = 0;
    let lastVideoTime = -1;
    let lastDetectWallMs = 0;
    let wrongSideStreak = 0;
    let wrongPlaneStreak = 0;
    let armSwapStickyFrames = 0;
    let repPlaneLock: RepPlaneTrajectoryLockState = createRepPlaneTrajectoryLockState();
    let wrongFormGate: WrongFormLowerGateState = createWrongFormLowerGateState();
    let lastWrongFormLockKey = '';
    let swayStartedAtMs = 0;
    let dropStartedAtMs = 0;
    let dropStartHeadY: number | null = null;
    let dropStartShY: number | null = null;
    let consecutiveCompEvents = 0;
    let prevHeadY: number | null = null;
    let prevShoulderMidY: number | null = null;
    let prevSafetySampleAt = 0;
    let prevVelocityRom: number | null = null;
    let lastSpasticityAt = 0;
    let spasticityActive = false;
    let multiPersonStartAtMs = 0;
    let latestRawPrimaryRomDeg: number | null = null;
    let latestLeftArmRom: number | null = null;
    let latestRightArmRom: number | null = null;
    let targetRomDeg: number | null = null;
    let latestLandmarks: NormalizedLandmark[] | null = null;
    let renderPrimaryLandmarks: NormalizedLandmark[] | null = null;
    let latestAllLandmarks: NormalizedLandmark[][] = [];
    let latestPoseCount = 0;
    let latestRawTiltDeg = 0;
    let latestTrunkTiltDeg = 0;
    let latestSideViolation: ElderlySideViolationCode = 'NONE';
    let latestWrongSideRaised = false;
    let latestWrongSideBannerTh: string | null = null;
    let latestWrongPlaneRaised = false;
    let latestWrongPlaneBannerTh: string | null = null;
    let latestLowVisibilityAlertTh: string | null = null;
    let latestPostureCompensated = false;
    let latestPostureBannerTh: string | null = null;
    let lastEmittedRom = -999;
    let lastEmittedTilt = -999;
    let lastEmittedHold = -999;
    let lastEmittedDistanceM = -1;
    let lastEmittedFramingHint: string | null = null;
    let lastRomEmitAt = 0;
    let lastTiltEmitAt = 0;
    let lastHoldEmitAt = 0;
    let lastDistEmitAt = 0;
    let lastEdgeBridgeSentAt = 0;

    const cleanup = () => {
      window.removeEventListener('keydown', handleSmoothingKeyDown);
      landmarkSmoother.reset();
      measureLandmarkSmoother.reset();
      for (const flt of [
        pose2dOneEuroFilter,
        measurePose2dOneEuroFilter,
        worldOneEuroFilter,
        handOneEuroFilter,
        handWorldOneEuroFilter,
      ]) {
        flt.reset();
        (flt as { dispose?: () => void }).dispose?.();
      }
      realtimeRenderTracker.dispose();
      realtimeMeasureTracker.dispose();
      realtimeWorldTracker.dispose();
      byteTrackPatientLock.dispose();
      rustFallSafetyGuard.dispose();
      clinicalMotionTracker.reset();
      latestClinicalMotionRef.current = null;
      btTorsoCanvas = null;
      btTorsoCtx = null;
      setByteTrackShieldStatus(null);
      setPassiveClinicalMotionCue(null);
      boneBaselineCalibrator.reset();
      prevStabilizedPose = null;
      prevKinematicPose = null;
      latestMeasureLandmarks = null;
      rawKeypointsRef.current = null;
      smoothedRenderKeypointsRef.current = null;
      allRawKeypointsRef.current = [];
      setLiveFramingHintTh(null);
      wrongFormGate = createWrongFormLowerGateState();
      lastWrongFormLockKey = '';
      setWrongFormLowerLock(null);
      if (rvfcId !== null && videoRef.current) {
        const vidRvfc = videoRef.current as HTMLVideoElement & {
          cancelVideoFrameCallback?: (handle: number) => void;
        };
        vidRvfc.cancelVideoFrameCallback?.(rvfcId);
        rvfcId = null;
      }
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (poseCanvasRef.current) {
        const ctx = poseCanvasRef.current.getContext('2d');
        ctx?.clearRect(0, 0, poseCanvasRef.current.width, poseCanvasRef.current.height);
      }
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
        stream = null;
      }
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
      // Shared cached singletons remain warm in module cache across screen transitions
      poseLandmarker = null;
      faceLandmarker = null;
      handLandmarker = null;
      roiHandLandmarker = null;
      setOwnerRehabGuardAlert(null);
    };

    async function initPoseCamera() {
      try {
        if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
          setCameraError('เบราว์เซอร์ไม่รองรับกล้อง (สามารถฝึกผ่านโหมดควบคุมได้)');
          return;
        }
        setCameraError(null);

        void initRustPoseWasm();
        const poseWarmPromise = getCachedPoseLandmarker({ numPoses: 3 });
        const openCameraStream = async () => {
          const deviceId = await selectClinicalCameraDeviceId();
          if (!active) return null;
          const baseVideoConstraints: MediaTrackConstraints = {
            width: { ideal: 1280, min: 640 },
            height: { ideal: 720, min: 360 },
            aspectRatio: { ideal: 16 / 9 },
            frameRate: { ideal: 60, max: 120 },
            facingMode: 'user',
          };
          const videoConstraint = deviceId
            ? { deviceId: { exact: deviceId }, ...baseVideoConstraints }
            : baseVideoConstraints;
          try {
            return await navigator.mediaDevices.getUserMedia({ video: videoConstraint, audio: false });
          } catch (camErr) {
            const errName = camErr && typeof camErr === 'object' && 'name' in camErr ? String((camErr as { name: string }).name) : '';
            if (errName === 'NotReadableError') {
              await new Promise((r) => setTimeout(r, 180));
              if (!active) return null;
              return navigator.mediaDevices.getUserMedia({ video: baseVideoConstraints, audio: false });
            }
            throw camErr;
          }
        };

        const [openedStream, poseHandle] = await Promise.all([openCameraStream(), poseWarmPromise]);
        if (!active || !openedStream || !videoRef.current) {
          openedStream?.getTracks().forEach((t) => t.stop());
          cleanup();
          return;
        }
        stream = openedStream;
        const videoTrack = stream.getVideoTracks()[0];
        const caps = videoTrack?.getCapabilities?.() as { zoom?: { min?: number } } | undefined;
        if (videoTrack && caps?.zoom && typeof caps.zoom.min === 'number') {
          await videoTrack
            .applyConstraints({
              advanced: [{ zoom: caps.zoom.min } as MediaTrackConstraintSet],
            })
            .catch(() => undefined);
        }
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        if (!active) {
          cleanup();
          return;
        }

        poseLandmarker = poseHandle.instance;
        poseDelegate = poseHandle.delegate;
        setCameraReady(true);

        type VideoWithRvfc = HTMLVideoElement & {
          requestVideoFrameCallback?: (cb: () => void) => number;
        };
        const vidRvfc = videoRef.current as VideoWithRvfc;
        const scheduleRvfc = () => {
          if (!active || typeof vidRvfc.requestVideoFrameCallback !== 'function') return;
          rvfcId = vidRvfc.requestVideoFrameCallback(() => {
            hasNewVideoFrame = true;
            scheduleRvfc();
          });
        };
        scheduleRvfc();

        void getCachedRehabFaceLandmarker().then((faceHandle) => {
          if (active && faceHandle) {
            faceLandmarker = faceHandle.instance;
          }
        });

        const ensureRoiHandLandmarkerLoaded = (forceCpu = false) => {
          if (forceCpu) {
            if (roiHandCpuFallbackRequested) return;
            roiHandCpuFallbackRequested = true;
            void getCachedRoiHandLandmarker({ forceCpu: true })
              .then((roiHandle) => {
                if (active) {
                  roiHandLandmarker = roiHandle.instance;
                  roiHandDelegate = roiHandle.delegate;
                  roiHandConsecutiveErrors = 0;
                }
              })
              .catch(() => {
                roiHandCpuFallbackRequested = false;
              });
            return;
          }
          if (roiHandInitRequested || roiHandLandmarker) return;
          roiHandInitRequested = true;
          void getCachedRoiHandLandmarker()
            .then((roiHandle) => {
              if (active) {
                roiHandLandmarker = roiHandle.instance;
                roiHandDelegate = roiHandle.delegate;
                roiHandConsecutiveErrors = 0;
              }
            })
            .catch(() => {
              roiHandInitRequested = false;
            });
        };

        const ensureHandLandmarkerLoaded = (forceCpu = false) => {
          ensureRoiHandLandmarkerLoaded(forceCpu);
          if (forceCpu) {
            if (handCpuFallbackRequested) return;
            handCpuFallbackRequested = true;
            void getCachedHandLandmarker({ forceCpu: true })
              .then((handHandle) => {
                if (active) {
                  handLandmarker = handHandle.instance;
                  handDelegate = handHandle.delegate;
                  handConsecutiveErrors = 0;
                }
              })
              .catch(() => {
                handCpuFallbackRequested = false;
              });
            return;
          }
          if (handInitRequested || handLandmarker) return;
          handInitRequested = true;
          void getCachedHandLandmarker()
            .then((handHandle) => {
              if (active) {
                handLandmarker = handHandle.instance;
                handDelegate = handHandle.delegate;
                handConsecutiveErrors = 0;
              }
            })
            .catch(() => {
              handInitRequested = false;
            });
        };
        // Load 21-point HandLandmarker lazily ONLY on fine-hand exercises (wrist_finger, forearm_turn, thumb_pinch)
        // so shoulder/elbow/arm/neck exercises run PoseLandmarker uncontested at full 45-60FPS with zero lag.
        const initialMode = classifyExerciseJointMode(selectedExerciseRef.current);
        if (
          initialMode === 'wrist_finger' ||
          initialMode === 'forearm_turn' ||
          initialMode === 'thumb_pinch'
        ) {
          ensureHandLandmarkerLoaded();
        }

        const emitPresetState = (nextPreset: DemoPresetId) => {
          if (demoPresetRef.current !== nextPreset) {
            demoPresetRef.current = nextPreset;
            setDemoPresetState(nextPreset);
          }
        };

        const resetExerciseTrackingState = (nextExId: string) => {
          trackedExId = nextExId;
          torsoAnchor = null;
          prevStabilizedPose = null;
          prevKinematicPose = null;
          prevPoseDetectWallMs = 0;
          handFrameToggle = 0;
          landmarkSmoother.reset();
          measureLandmarkSmoother.reset();
          pose2dOneEuroFilter.reset();
          measurePose2dOneEuroFilter.reset();
          worldOneEuroFilter.reset();
          handOneEuroFilter.reset();
          handWorldOneEuroFilter.reset();
          realtimeRenderTracker.reset();
          realtimeMeasureTracker.reset();
          realtimeWorldTracker.reset();
          rustFallSafetyGuard.reset();
          clinicalMotionTracker.reset();
          latestClinicalMotionRef.current = null;
          rustFallStartAtMs = 0;
          latestFallReport = null;
          lastClinicalEvalAt = 0;
          if (lastPassiveCueKey !== '') {
            lastPassiveCueKey = '';
            setPassiveClinicalMotionCue(null);
          }
          repStartedAtMs = 0;
          leftRomSum = 0;
          leftRomCount = 0;
          rightRomSum = 0;
          rightRomCount = 0;
          boneBaselineCalibrator.reset();
          rotationCycleTracker.reset();
          latestMeasureLandmarks = null;
          latestHandLandmarksBySide = {};
          latestHandWorldLandmarksBySide = {};
          lastHandSeenAtBySide = { left: 0, right: 0 };
          latestHandBiomechanics = null;
          latestRotationEval = null;
          latestOverlayHint = null;
          rawKeypointsRef.current = null;
          smoothedRenderKeypointsRef.current = null;
          allRawKeypointsRef.current = [];
          occludedFrames = 0;
          wrongSideStreak = 0;
          wrongPlaneStreak = 0;
          armSwapStickyFrames = 0;
          repPlaneLock = createRepPlaneTrajectoryLockState();
          wrongFormGate = createWrongFormLowerGateState();
          if (lastWrongFormLockKey !== '') {
            lastWrongFormLockKey = '';
            setWrongFormLowerLock(null);
          }
          swayStartedAtMs = 0;
          dropStartedAtMs = 0;
          dropStartHeadY = null;
          dropStartShY = null;
          spasticityActive = false;
          consecutiveCompEvents = 0;
          prevHeadY = null;
          prevShoulderMidY = null;
          prevSafetySampleAt = 0;
          prevVelocityRom = null;
          latestRawPrimaryRomDeg = null;
          latestLeftArmRom = null;
          latestRightArmRom = null;
          targetRomDeg = null;
          smoothedRom = 0;
          smoothedTilt = 0;
          lastValidPoseAt = 0;
          latestPoseCount = 0;
          latestRawTiltDeg = 0;
          latestTrunkTiltDeg = 0;
          latestSideViolation = 'NONE';
          latestWrongSideRaised = false;
          latestWrongSideBannerTh = null;
          latestWrongPlaneRaised = false;
          latestWrongPlaneBannerTh = null;
          latestLowVisibilityAlertTh = null;
          latestPostureCompensated = false;
          latestPostureBannerTh = null;
          lastEmittedRom = -999;
          lastEmittedTilt = -999;
          lastEmittedHold = -999;
          lastRomEmitAt = 0;
          lastTiltEmitAt = 0;
          lastHoldEmitAt = 0;
          multiPersonStartAtMs = 0;
          holdElapsedSecRef.current = 0;
          completedRepsRef.current = 0;
          repPhaseRef.current = 'PHASE_1_HOLDING';
          loweredFrameStreakRef.current = 0;
          readyBannerUntilRef.current = 0;
          waitLowerStartedAtRef.current = 0;
          cooldownStartedAtRef.current = 0;
          repCelebrateUntilRef.current = 0;
          repSuccessToastRef.current = null;
          sessionPeakRomRef.current = 0;
          peakRomInSetRef.current = 0;
          currentRepHoldSamplesRef.current = [];
          completedRepAnglesRef.current = [];
          setCompletedRepAnglesDeg([]);
          setHoldElapsedUiSec(0);
          setIsWaitLowerArmUi(false);
          setRepSuccessToastTh(null);
        };

        // Vsync-aligned Pose + Lazy Hand + Interleaved Face pipeline (zero GPU readback on GPU delegate)
        const processCameraFrameIfReady = (v: HTMLVideoElement, now: number, frameArrived: boolean) => {
          if (!active || !poseLandmarker) return;
          const curEx = selectedExerciseRef.current;
          const curExpectedPlane = resolveExpectedPlaneForExercise(curEx);
          const stepARules = formRulesRef.current;
          const stepACheckIdentity = !isPoseTestModeRef.current && isFormRuleActive(stepARules, 'identity');

          // Interleave lightweight owner/multi-person FaceLandmarker on non-pose rAF frames (or 1350ms ceiling)
          if (
            faceLandmarker &&
            stepACheckIdentity &&
            v.readyState >= 2 &&
            v.videoWidth > 0 &&
            ((!frameArrived && now - lastFaceCheckAt >= 850) || now - lastFaceCheckAt >= 1350)
          ) {
            lastFaceCheckAt = now;
            try {
              const fTs = getNextMonotonicRehabFaceDetectTs(now);
              const fRes = faceLandmarker.detectForVideo(v, fTs);
              const rawFaces = fRes.faceLandmarks ?? [];
              const faceSel = selectPrimaryFace(rawFaces);
              const primaryFaceLm = faceSel.primaryFace ?? rawFaces[0] ?? null;
              const effFaceCount =
                rawFaces.length > 1 ? Math.max(1, faceSel.effectiveFaceCount) : rawFaces.length;
              cachedOwnerFaceCount = effFaceCount;
              const { w: cw, h: ch } = canvasSizeRef.current;

              if (!primaryFaceLm || effFaceCount === 0) {
                cachedOwnerFaceBox = null;
                cachedOwnerExtraBoxes = [];
              } else {
                cachedOwnerFaceBox = computeOwnerFaceBoxMetrics(
                  primaryFaceLm,
                  v.videoWidth,
                  v.videoHeight,
                  cw,
                  ch,
                );
                cachedOwnerExtraBoxes = rawFaces
                  .filter((lm) => lm !== primaryFaceLm)
                  .map((lm) => computeOwnerFaceBoxMetrics(lm, v.videoWidth, v.videoHeight, cw, ch))
                  .filter((b): b is OwnerFaceBoxMetrics => b !== null);
              }
            } catch {
              // keep loop resilient across transient face detection frames
            }
          }

          if (!frameArrived || v.readyState < 2 || v.videoWidth <= 0) {
            return;
          }
          hasNewVideoFrame = false;
          lastVideoTime = v.currentTime;
          lastDetectWallMs = now;

          try {
            const ts = getNextMonotonicPoseDetectTs(now);
            let poseSourceForFrame: HTMLVideoElement | HTMLCanvasElement = v;
            if (poseDelegate !== 'GPU') {
              if (!aiCaptureCanvas) {
                aiCaptureCanvas = document.createElement('canvas');
                aiCaptureCtx = aiCaptureCanvas.getContext('2d', { alpha: false });
              }
              const capW = 384;
              const capH = Math.max(
                144,
                Math.round(capW * ((v.videoHeight || 360) / (v.videoWidth || 640))),
              );
              if (aiCaptureCanvas.width !== capW || aiCaptureCanvas.height !== capH) {
                aiCaptureCanvas.width = capW;
                aiCaptureCanvas.height = capH;
              }
              if (aiCaptureCtx) {
                aiCaptureCtx.drawImage(v, 0, 0, capW, capH);
                poseSourceForFrame = aiCaptureCanvas;
              }
            }

            const poseInferStartMs = performance.now();
            let poseRes;
            try {
              poseRes = poseLandmarker.detectForVideo(poseSourceForFrame, ts);
            } catch {
              const retryTs = getNextMonotonicPoseDetectTs(now + 1);
              poseRes = poseLandmarker.detectForVideo(v, retryTs);
              poseSourceForFrame = v;
            }
            const poseInferMs = Math.min(80, Math.max(4, performance.now() - poseInferStartMs));
            avgPoseInferMs = avgPoseInferMs * 0.8 + poseInferMs * 0.2;
            const poseFrameDtMs =
              prevPoseDetectWallMs > 0
                ? Math.min(120, Math.max(8, now - prevPoseDetectWallMs))
                : 33.3;
            prevPoseDetectWallMs = now;

            const allLandmarks = poseRes?.landmarks ?? [];
            latestPoseCount = allLandmarks.length;

            // Rust WASM v10.0 SIMD128 Mini-ByteTrack + 48-D Torso HSV Re-ID + Verified Owner Face Anchor:
            // Keeps the patient's skeleton locked across up to 3 people in frame so bystanders walking
            // past never hijack joints or interrupt rehab, while preserving full Owner Face Guard security.
            const liveOwnerGuard = ownerFaceGuardRef.current;
            const isUnauthorizedOwner =
              liveOwnerGuard.active && liveOwnerGuard.identityStatus === 'UNAUTHORIZED_PERSON';
            const ownerFaceBoxForBt: RustByteTrackOwnerFaceBox | null =
              liveOwnerGuard.active &&
              liveOwnerGuard.identityStatus === 'VERIFIED_OWNER' &&
              liveOwnerGuard.trackedRawBox
                ? {
                    cx: liveOwnerGuard.trackedRawBox.x + liveOwnerGuard.trackedRawBox.width * 0.5,
                    cy: liveOwnerGuard.trackedRawBox.y + liveOwnerGuard.trackedRawBox.height * 0.5,
                    w: liveOwnerGuard.trackedRawBox.width,
                    h: liveOwnerGuard.trackedRawBox.height,
                  }
                : null;

            let candidateTorsoSigs48: Array<Float32Array | null> | undefined;
            const shouldSampleBtTorso =
              !isUnauthorizedOwner &&
              isRustPoseWasmReady() &&
              allLandmarks.length > 0 &&
              v.videoWidth > 0 &&
              v.videoHeight > 0 &&
              (allLandmarks.length >= 2
                ? now - lastBtMultiTorsoSampleAt >= 120
                : now - lastBtSingleTorsoSampleAt >= 450);

            if (shouldSampleBtTorso) {
              try {
                if (!btTorsoCanvas) {
                  btTorsoCanvas = document.createElement('canvas');
                  btTorsoCanvas.width = 160;
                  btTorsoCanvas.height = 90;
                  btTorsoCtx = btTorsoCanvas.getContext('2d', {
                    alpha: false,
                    willReadFrequently: true,
                  });
                }
                if (btTorsoCtx && btTorsoCanvas) {
                  const btW = btTorsoCanvas.width;
                  const btH = btTorsoCanvas.height;
                  btTorsoCtx.drawImage(v, 0, 0, btW, btH);
                  const rgba = btTorsoCtx.getImageData(0, 0, btW, btH).data;
                  candidateTorsoSigs48 = allLandmarks.map((poseLm) => {
                    const crop = computePoseTorsoCropNormalized(poseLm);
                    if (!crop) return null;
                    return wasmExtractRehabTorsoSig48(
                      rgba,
                      btW,
                      btH,
                      crop.rx,
                      crop.ry,
                      crop.rw,
                      crop.rh,
                    );
                  });
                  if (allLandmarks.length >= 2) {
                    lastBtMultiTorsoSampleAt = now;
                  } else {
                    lastBtSingleTorsoSampleAt = now;
                  }
                }
              } catch {
                candidateTorsoSigs48 = undefined;
              }
            }

            const btResult = byteTrackPatientLock.step(allLandmarks, {
              candidateTorsoSigs48,
              ownerFaceBox: ownerFaceBoxForBt,
              tsMs: now,
            });
            latestBtIsCoasting = btResult.isCoasting;
            latestBtCoastFrames = btResult.coastFrames;

            const chosenPoseIdx =
              btResult.matchedPoseIndex >= 0 && btResult.matchedPoseIndex < allLandmarks.length
                ? btResult.matchedPoseIndex
                : -1;
            const rustPatientLockedCleanly =
              !isUnauthorizedOwner &&
              btResult.lockedTrackId > 0 &&
              ((chosenPoseIdx >= 0 && btResult.lockConfidence >= 0.42) ||
                (btResult.isCoasting && btResult.coastFrames <= 45));

            const personCountInFrame = Math.max(latestPoseCount, cachedOwnerFaceCount);
            const bystanderShieldActiveNow =
              rustPatientLockedCleanly && (personCountInFrame >= 2 || btResult.isCoasting);
            latestBtBystanderShield = bystanderShieldActiveNow;

            if (bystanderShieldActiveNow) {
              const ignoredCount = Math.max(
                1,
                btResult.bystandersIgnoredCount,
                Math.max(0, personCountInFrame - 1),
              );
              const nextBtKey = `${ignoredCount}:${btResult.lockedTrackId}:${btResult.isCoasting ? 1 : 0}`;
              if (nextBtKey !== lastBtUiKey || now - lastBtUiEmitAt >= 400) {
                lastBtUiKey = nextBtKey;
                lastBtUiEmitAt = now;
                setByteTrackShieldStatus({
                  bystandersIgnored: ignoredCount,
                  lockedTrackId: btResult.lockedTrackId,
                  reidSimilarity: btResult.reidSimilarity,
                  isCoasting: btResult.isCoasting,
                  acceleratedByRust: btResult.acceleratedByRust,
                });
              }
            } else if (lastBtUiKey !== '') {
              lastBtUiKey = '';
              lastBtUiEmitAt = now;
              setByteTrackShieldStatus(null);
            }

            if (personCountInFrame >= 2 && stepACheckIdentity && !rustPatientLockedCleanly) {
              if (multiPersonStartAtMs === 0) {
                multiPersonStartAtMs = now;
              }
              if (now - multiPersonStartAtMs >= 1500) {
                if (lastOwnerRehabKey !== 'MULTI_PERSON') {
                  lastOwnerRehabKey = 'MULTI_PERSON';
                  setOwnerRehabGuardAlert({
                    status: 'MULTI_PERSON',
                    text: 'พบมากกว่า 1 คนในเฟรม กรุณาให้เจ้าของบัญชีฝึกเพียงลำพัง',
                  });
                }
              }
            } else {
              multiPersonStartAtMs = 0;
              if (lastOwnerRehabKey !== '') {
                lastOwnerRehabKey = '';
                setOwnerRehabGuardAlert(null);
              }
            }

            const multiPersonSustained =
              personCountInFrame >= 2 &&
              !rustPatientLockedCleanly &&
              multiPersonStartAtMs > 0 &&
              now - multiPersonStartAtMs >= 1500;
            if (multiPersonSustained && stepACheckIdentity) {
              singlePersonRecoveryFrames = 0;
              prevStabilizedPose = null;
              prevKinematicPose = null;
              rawKeypointsRef.current = null;
              smoothedRenderKeypointsRef.current = null;
              allRawKeypointsRef.current = allLandmarks;
              landmarkSmoother.reset();
              measureLandmarkSmoother.reset();
              pose2dOneEuroFilter.reset();
              measurePose2dOneEuroFilter.reset();
              worldOneEuroFilter.reset();
              handOneEuroFilter.reset();
              handWorldOneEuroFilter.reset();
              realtimeRenderTracker.reset();
              realtimeMeasureTracker.reset();
              realtimeWorldTracker.reset();
              rustFallSafetyGuard.reset();
              rustFallStartAtMs = 0;
              latestFallReport = null;
              prevPoseDetectWallMs = 0;
              latestMeasureLandmarks = null;
              latestHandLandmarksBySide = {};
              latestOverlayHint = null;
              latestSideViolation = 'NONE';
              latestWrongSideRaised = false;
              latestWrongSideBannerTh = null;
              repPlaneLock = createRepPlaneTrajectoryLockState();
              wrongFormGate = createWrongFormLowerGateState();
              if (lastWrongFormLockKey !== '') {
                lastWrongFormLockKey = '';
                setWrongFormLowerLock(null);
              }
            } else if (demoPresetRef.current !== 'IMPOSTOR' || !stepACheckIdentity) {
              const detectedRaw = chosenPoseIdx >= 0 ? (allLandmarks[chosenPoseIdx] ?? null) : null;
              let rawLandmarks: NormalizedLandmark[] | null = null;
              if (detectedRaw) {
                const candidateStabilized = stabilizeArmIdentity(
                  detectedRaw,
                  prevStabilizedPose,
                ) as NormalizedLandmark[];
                const rawLSh = detectedRaw[POSE_INDEX.LEFT_SHOULDER];
                const rawRSh = detectedRaw[POSE_INDEX.RIGHT_SHOULDER];
                const rawLEl = detectedRaw[POSE_INDEX.LEFT_ELBOW];
                const rawREl = detectedRaw[POSE_INDEX.RIGHT_ELBOW];
                const rawLWr = detectedRaw[POSE_INDEX.LEFT_WRIST];
                const rawRWr = detectedRaw[POSE_INDEX.RIGHT_WRIST];
                const didSwap =
                  Boolean(
                    rawLEl &&
                      candidateStabilized[POSE_INDEX.LEFT_ELBOW] &&
                      Math.hypot(
                        rawLEl.x - candidateStabilized[POSE_INDEX.LEFT_ELBOW].x,
                        rawLEl.y - candidateStabilized[POSE_INDEX.LEFT_ELBOW].y,
                      ) > 0.03,
                  ) ||
                  Boolean(
                    rawLWr &&
                      candidateStabilized[POSE_INDEX.LEFT_WRIST] &&
                      Math.hypot(
                        rawLWr.x - candidateStabilized[POSE_INDEX.LEFT_WRIST].x,
                        rawLWr.y - candidateStabilized[POSE_INDEX.LEFT_WRIST].y,
                      ) > 0.03,
                  );
                const rawAnatomicallyConsistent = Boolean(
                  rawLSh &&
                    rawRSh &&
                    rawLEl &&
                    rawREl &&
                    (rawLSh.visibility ?? 0) >= 0.3 &&
                    (rawRSh.visibility ?? 0) >= 0.3 &&
                    Math.hypot(rawLEl.x - rawLSh.x, rawLEl.y - rawLSh.y) +
                      Math.hypot(rawREl.x - rawRSh.x, rawREl.y - rawRSh.y) +
                      0.04 <
                      Math.hypot(rawLEl.x - rawRSh.x, rawLEl.y - rawRSh.y) +
                        Math.hypot(rawREl.x - rawLSh.x, rawREl.y - rawLSh.y),
                );
                if (didSwap && rawAnatomicallyConsistent) {
                  armSwapStickyFrames += 1;
                } else {
                  armSwapStickyFrames = 0;
                }
                // Auto-heal poisoned prevStabilizedPose if stabilizeArmIdentity stays fighting an
                // anatomically valid MediaPipe skeleton for >= 6 consecutive frames (~200ms).
                if (armSwapStickyFrames >= 6) {
                  armSwapStickyFrames = 0;
                  rawLandmarks = detectedRaw.map((lm) => ({ ...lm }));
                } else {
                  rawLandmarks = candidateStabilized;
                }
                prevStabilizedPose = rawLandmarks;
              }
              const upperBodyVisible = Boolean(
                rawLandmarks && isUpperBodyVisibleInFrame(rawLandmarks),
              );
              if (rawLandmarks && upperBodyVisible) {
                if (lastEmittedFramingHint !== null) {
                  lastEmittedFramingHint = null;
                  setLiveFramingHintTh(null);
      wrongFormGate = createWrongFormLowerGateState();
      lastWrongFormLockKey = '';
      setWrongFormLowerLock(null);
                }
                const stabilizedResult = sanitizeAndStabilizePoseLandmarks(
                  rawLandmarks,
                  torsoAnchor,
                  curEx.target_joint,
                );
                torsoAnchor = stabilizedResult.anchor;
                if (stabilizedResult.occludedFallback) {
                  occludedFrames += 1;
                  if (occludedFrames > 12) {
                    torsoAnchor = null;
                    occludedFrames = 0;
                  }
                } else {
                  occludedFrames = 0;
                }
                const applyOneEuro = (
                  flt: ClinicalOneEuroLandmarkFilter,
                  src: readonly NormalizedLandmark[],
                ): NormalizedLandmark[] =>
                  flt.filterLandmarks(src, now).map((lm, idx) => {
                    const srcVis = src[idx]?.visibility;
                    return {
                      x: lm.x,
                      y: lm.y,
                      z: lm.z ?? src[idx]?.z ?? 0,
                      // Preserve strict kinematic invalidation (`visibility === 0`) when explicitly present & < 0.05,
                      // while NOT clobbering MediaPipe worldLandmarks where `visibility` may be omitted (`undefined`).
                      visibility:
                        srcVis !== undefined && srcVis < 0.05
                          ? 0
                          : (lm.visibility ?? srcVis ?? 1),
                    };
                  });

                const frameVideoAspect =
                  v.videoWidth > 0 && v.videoHeight > 0 ? v.videoWidth / v.videoHeight : 1.333;
                const rawWorldLandmarks =
                  chosenPoseIdx >= 0 ? poseRes?.worldLandmarks?.[chosenPoseIdx] : undefined;
                const worldLandmarks =
                  rawWorldLandmarks && enableCustomSmooth
                    ? smoothingMode === 'one_euro'
                      ? (realtimeWorldTracker.update(rawWorldLandmarks, now, 0) as NormalizedLandmark[])
                      : applyOneEuro(worldOneEuroFilter, rawWorldLandmarks)
                    : rawWorldLandmarks;

                const loopJointMode = classifyExerciseJointMode(curEx);
                const allowForwardElbowRepair =
                  loopJointMode === 'default' ||
                  loopJointMode === 'bilateral_raise' ||
                  loopJointMode === 'scap_protract' ||
                  loopJointMode === 'clasped_push';

                // Correct occluded 2D elbow V-kinks on straight arms using 3D collinearity & forward foreshortening
                const elbowStabilizedRaw = stabilizeStraightArmElbows({
                  landmarks: stabilizedResult.landmarks,
                  worldLandmarks,
                  allowForwardOcclusionRepair: allowForwardElbowRepair,
                  videoAspect: frameVideoAspect,
                });

                const { landmarks: kinematicSafeLandmarks } = applyKinematicSkeletonLock({
                  prevSmoothed: prevKinematicPose ?? rawKeypointsRef.current,
                  rawLandmarks: elbowStabilizedRaw,
                  videoW: v.videoWidth || 640,
                  videoH: v.videoHeight || 480,
                  canvasW: canvasSizeRef.current.w,
                  canvasH: canvasSizeRef.current.h,
                  isMirrored: true,
                  dtMs: poseFrameDtMs,
                });
                prevKinematicPose = kinematicSafeLandmarks;

                // Dynamic phase-lead cancels measured camera + MediaPipe inference delay on genuine motion
                // without amplifying stationary micro-jitter, while measurement landmarks use leadMs=0.
                const dynamicLeadMs = Math.min(20, Math.max(8, avgPoseInferMs * 0.65));
                const landmarks = !enableCustomSmooth
                  ? kinematicSafeLandmarks
                  : smoothingMode === 'one_euro'
                    ? (realtimeRenderTracker.update(
                        kinematicSafeLandmarks,
                        now,
                        dynamicLeadMs,
                      ) as NormalizedLandmark[])
                    : landmarkSmoother.apply(kinematicSafeLandmarks).map((lm, idx) => ({
                        ...lm,
                        visibility: (kinematicSafeLandmarks[idx]?.visibility ?? 0) < 0.05 ? 0 : lm.visibility,
                      }));
                const measureLandmarks = !enableCustomSmooth
                  ? elbowStabilizedRaw
                  : smoothingMode === 'one_euro'
                    ? (realtimeMeasureTracker.update(
                        elbowStabilizedRaw,
                        now,
                        0,
                      ) as NormalizedLandmark[])
                    : measureLandmarkSmoother.apply(elbowStabilizedRaw).map((lm, idx) => ({
                        ...lm,
                        visibility:
                          (elbowStabilizedRaw[idx]?.visibility ?? 0) < 0.05 ? 0 : lm.visibility,
                      }));
                latestMeasureLandmarks = measureLandmarks;
                rawKeypointsRef.current = landmarks;
                const bystanderLandmarks = allLandmarks.filter((_, idx) => idx !== chosenPoseIdx);
                allRawKeypointsRef.current = [landmarks, ...bystanderLandmarks];
                lastValidPoseAt = now;

                const lShPt = measureLandmarks[POSE_INDEX.LEFT_SHOULDER];
                const rShPt = measureLandmarks[POSE_INDEX.RIGHT_SHOULDER];
                if (lShPt && rShPt) {
                  const spanX = Math.abs(lShPt.x - rShPt.x);
                  const estDistM = Number(
                    Math.max(0.6, Math.min(3.5, 0.42 / Math.max(0.1, spanX))).toFixed(1),
                  );
                  if (
                    estDistM !== lastEmittedDistanceM &&
                    (lastEmittedDistanceM <= 0 || now - lastDistEmitAt >= 350)
                  ) {
                    lastEmittedDistanceM = estDistM;
                    lastDistEmitAt = now;
                    setDemoDistanceM(estDistM);
                  }
                }

                if (demoPresetRef.current === 'MULTI_PERSON') {
                  singlePersonRecoveryFrames += 1;
                  if (singlePersonRecoveryFrames >= 3) {
                    singlePersonRecoveryFrames = 0;
                    emitPresetState('ACTIVE_REP');
                  }
                }
                boneBaselineCalibrator.update(measureLandmarks);

                const isFineHandMode =
                  loopJointMode === 'wrist_finger' ||
                  loopJointMode === 'forearm_turn' ||
                  loopJointMode === 'thumb_pinch';
                // Run heavy 21-point HandLandmarker + ROI zoom ONLY on fine-hand exercises so all
                // arm, shoulder, elbow, and neck exercises run PoseLandmarker uncontested at 45-60FPS.
                const needsHandLandmarker = isFineHandMode;
                if (needsHandLandmarker) {
                  ensureHandLandmarkerLoaded();
                  handFrameToggle += 1;
                  const shouldRunHandThisFrame =
                    handDelegate === 'GPU' || handFrameToggle % 2 === 1;
                  if (handLandmarker && shouldRunHandThisFrame) {
                    try {
                      const hTs = getNextMonotonicHandDetectTs(now);
                      const handRes = handLandmarker.detectForVideo(v, hTs);
                      handConsecutiveErrors = 0;
                      const detectedHands = handRes.landmarks ?? [];
                      const detectedWorldHands = handRes.worldLandmarks ?? [];
                      const detectedHandedness = handRes.handedness ?? [];
                      const filteredAssigned = filterAndAssignDetectedHands({
                        candidates: detectedHands.map((lms, hi) => ({
                          landmarks: lms,
                          worldLandmarks: detectedWorldHands[hi],
                          handednessCategory: detectedHandedness[hi]?.[0]?.categoryName,
                          handednessScore: detectedHandedness[hi]?.[0]?.score,
                        })),
                        poseLandmarks: measureLandmarks,
                        videoAspect: frameVideoAspect,
                        minConfidence: 0.36,
                      });

                      // Stage 2: High-Resolution 256x256 Active-Side ROI Zoom Refinement
                      // Sharpens distant hands while keeping inference bounded to 1 ROI pass per frame.
                      if (roiHandLandmarker) {
                        if (!roiHandCanvas) {
                          roiHandCanvas = document.createElement('canvas');
                          roiHandCanvas.width = 256;
                          roiHandCanvas.height = 256;
                          roiHandCtx = roiHandCanvas.getContext('2d', { alpha: false });
                        }
                        const vidW = v.videoWidth || 1280;
                        const vidH = v.videoHeight || 720;
                        const activeHandSide = resolveExerciseSideFromMeta(
                          curEx,
                          curEx.target_joint,
                          curExpectedPlane,
                        );
                        const sidesToRefine: Array<'left' | 'right'> =
                          activeHandSide === 'LEFT'
                            ? ['left']
                            : activeHandSide === 'RIGHT'
                              ? ['right']
                              : [handFrameToggle % 2 === 1 ? 'left' : 'right'];

                        for (const sideKey of sidesToRefine) {
                          const existing = filteredAssigned.handsBySide[sideKey];
                          const existingPalmLen =
                            existing && existing[0] && existing[9]
                              ? Math.hypot(
                                  (existing[9].x - existing[0].x) * frameVideoAspect,
                                  existing[9].y - existing[0].y,
                                )
                              : 0;
                          // Run zoomed 256x256 ROI only when side was missed OR hand appears small in full frame
                          if (existing && existingPalmLen >= 0.11) continue;

                          const crop = computeHandRoiCropBox({
                            poseLandmarks: measureLandmarks,
                            side: sideKey,
                            videoW: vidW,
                            videoH: vidH,
                          });
                          if (!crop || !roiHandCtx || !roiHandCanvas) continue;

                          try {
                            roiHandCtx.imageSmoothingEnabled = true;
                            roiHandCtx.imageSmoothingQuality = 'high';
                            roiHandCtx.drawImage(
                              v,
                              crop.x,
                              crop.y,
                              crop.size,
                              crop.size,
                              0,
                              0,
                              256,
                              256,
                            );
                            const roiRes = roiHandLandmarker.detect(roiHandCanvas);
                            roiHandConsecutiveErrors = 0;
                            const roiLms = roiRes.landmarks?.[0];
                            if (roiLms && roiLms.length >= 21) {
                              const projected = projectRoiHandToFullVideo(roiLms, crop);
                              const roiScore = roiRes.handedness?.[0]?.[0]?.score;
                              const roiChecked = filterAndAssignDetectedHands({
                                candidates: [
                                  {
                                    landmarks: projected,
                                    worldLandmarks: roiRes.worldLandmarks?.[0],
                                    handednessCategory: roiRes.handedness?.[0]?.[0]?.categoryName,
                                    handednessScore: roiScore,
                                  },
                                ],
                                poseLandmarks: measureLandmarks,
                                videoAspect: frameVideoAspect,
                                minConfidence: 0.28,
                              });
                              if (roiChecked.handsBySide[sideKey]) {
                                filteredAssigned.handsBySide[sideKey] = roiChecked.handsBySide[sideKey];
                                if (roiChecked.worldHandsBySide[sideKey]) {
                                  filteredAssigned.worldHandsBySide[sideKey] =
                                    roiChecked.worldHandsBySide[sideKey];
                                }
                              }
                            }
                          } catch {
                            roiHandConsecutiveErrors += 1;
                            if (roiHandConsecutiveErrors >= 2 && roiHandDelegate === 'GPU') {
                              ensureRoiHandLandmarkerLoaded(true);
                            }
                          }
                        }
                      }

                      const nextHands: { left?: NormalizedLandmark[]; right?: NormalizedLandmark[] } = {};
                      const nextWorldHands: { left?: NormalizedLandmark[]; right?: NormalizedLandmark[] } = {};
                      const shSpanHand =
                        lShPt && rShPt
                          ? Math.max(
                              0.09,
                              Math.hypot((rShPt.x - lShPt.x) * frameVideoAspect, rShPt.y - lShPt.y),
                            )
                          : 0.22;

                      for (const sideKey of ['left', 'right'] as const) {
                        const assignedHand = filteredAssigned.handsBySide[sideKey];
                        const assignedWorldHand = filteredAssigned.worldHandsBySide[sideKey];
                        if (assignedHand && assignedHand.length >= 21) {
                          nextHands[sideKey] = enableCustomSmooth
                            ? handOneEuroFilter.filterHand(sideKey, assignedHand, now).map((lm, li) => ({
                                x: lm.x,
                                y: lm.y,
                                z: lm.z ?? assignedHand[li]?.z ?? 0,
                                visibility: 1,
                              }))
                            : assignedHand;
                          lastHandSeenAtBySide[sideKey] = now;
                          if (assignedWorldHand && assignedWorldHand.length >= 21) {
                            nextWorldHands[sideKey] = enableCustomSmooth
                              ? handWorldOneEuroFilter
                                  .filterHand(sideKey, assignedWorldHand, now)
                                  .map((lm, li) => ({
                                    x: lm.x,
                                    y: lm.y,
                                    z: lm.z ?? assignedWorldHand[li]?.z ?? 0,
                                    visibility: 1,
                                  }))
                              : assignedWorldHand;
                          }
                        } else if (
                          latestHandLandmarksBySide[sideKey] &&
                          now - lastHandSeenAtBySide[sideKey] <= 260
                        ) {
                          // Only carry over briefly if the cached hand is STILL anchored right on the current body wrist
                          const curWr =
                            measureLandmarks[
                              sideKey === 'left' ? POSE_INDEX.LEFT_WRIST : POSE_INDEX.RIGHT_WRIST
                            ];
                          const prevRoot = latestHandLandmarksBySide[sideKey]?.[0];
                          const stillTethered = Boolean(
                            curWr &&
                              prevRoot &&
                              (curWr.visibility ?? 0) >= 0.25 &&
                              Math.hypot((prevRoot.x - curWr.x) * frameVideoAspect, prevRoot.y - curWr.y) <=
                                shSpanHand * 0.30,
                          );
                          if (stillTethered) {
                            nextHands[sideKey] = latestHandLandmarksBySide[sideKey];
                            if (latestHandWorldLandmarksBySide[sideKey]) {
                              nextWorldHands[sideKey] = latestHandWorldLandmarksBySide[sideKey];
                            }
                          } else {
                            handOneEuroFilter.reset(sideKey);
                            handWorldOneEuroFilter.reset(sideKey);
                          }
                        } else {
                          handOneEuroFilter.reset(sideKey);
                          handWorldOneEuroFilter.reset(sideKey);
                        }
                      }

                      // Co-align visual skeleton wrists seamlessly onto verified tethered 21-pt hand carpal roots
                      // so arm lines extend cleanly all the way into BOTH real hands
                      let visualAnchored: NormalizedLandmark[] | null = null;
                      for (const sideKey of ['left', 'right'] as const) {
                        const hRoot = nextHands[sideKey]?.[0];
                        const wrIdx = sideKey === 'left' ? POSE_INDEX.LEFT_WRIST : POSE_INDEX.RIGHT_WRIST;
                        const poseWr = landmarks[wrIdx];
                        if (
                          hRoot &&
                          poseWr &&
                          (poseWr.visibility ?? 0) >= SKELETON_JOINT_MIN_SCORE &&
                          Math.hypot((hRoot.x - poseWr.x) * frameVideoAspect, hRoot.y - poseWr.y) <=
                            shSpanHand * 0.45
                        ) {
                          if (!visualAnchored) visualAnchored = landmarks.map((p) => ({ ...p }));
                          visualAnchored[wrIdx] = {
                            ...poseWr,
                            x: poseWr.x * 0.25 + hRoot.x * 0.75,
                            y: poseWr.y * 0.25 + hRoot.y * 0.75,
                          };
                        }
                      }
                      if (visualAnchored) {
                        const reAlignedVisual = stabilizeStraightArmElbows({
                          landmarks: visualAnchored,
                          worldLandmarks,
                          allowForwardOcclusionRepair: allowForwardElbowRepair,
                          videoAspect: frameVideoAspect,
                        });
                        rawKeypointsRef.current = reAlignedVisual;
                        const bystanderLandmarksHand = allLandmarks.filter(
                          (_, idx) => idx !== chosenPoseIdx,
                        );
                        allRawKeypointsRef.current = [reAlignedVisual, ...bystanderLandmarksHand];
                      }

                      latestHandLandmarksBySide = nextHands;
                      latestHandWorldLandmarksBySide = nextWorldHands;
                    } catch {
                      handConsecutiveErrors += 1;
                      if (handConsecutiveErrors >= 2 && handDelegate === 'GPU') {
                        ensureHandLandmarkerLoaded(true);
                      }
                    }
                  }
                } else {
                  latestHandLandmarksBySide = {};
                  latestHandWorldLandmarksBySide = {};
                }

                if (now - lastEdgeBridgeSentAt >= 65) {
                  lastEdgeBridgeSentAt = now;
                  sendClientLandmarksRef.current(measureLandmarks, worldLandmarks, latestPoseCount);
                }
                const measured = measureLiveJointAngleAndTilt(
                  measureLandmarks,
                  curEx.target_joint,
                  curExpectedPlane,
                  worldLandmarks,
                  curEx,
                  {
                    handLandmarksBySide: latestHandLandmarksBySide,
                    handWorldLandmarksBySide: latestHandWorldLandmarksBySide,
                    baseline: boneBaselineCalibrator.getBaseline() ?? undefined,
                    targetRomDeg: effectiveTargetRomRef.current,
                    videoAspect: v.videoWidth > 0 && v.videoHeight > 0 ? v.videoWidth / v.videoHeight : 1.22,
                  },
                );
                latestKinematicsRef.current = measured;
                latestHandBiomechanics = measured.handBiomechanics ?? null;
                if (measured.rotationTelemetry) {
                  latestRotationEval = rotationCycleTracker.update({
                    mode: measured.rotationTelemetry.mode,
                    signedAngleDeg: measured.rotationTelemetry.signedAngleDeg,
                    secondaryRollSignal: measured.rotationTelemetry.secondaryRollSignal,
                    postureReady: measured.rotationTelemetry.postureReady,
                    targetRomDeg: effectiveTargetRomRef.current,
                    nowMs: now,
                  });
                } else {
                  latestRotationEval = null;
                }
                if (aiProHudOpenRef.current && now - lastAiHudEmitAtRef.current >= 160) {
                  lastAiHudEmitAtRef.current = now;
                  setLiveAiHudSnap({
                    kinematics: measured,
                    rotationEval: latestRotationEval,
                    rustClinical: latestClinicalMotionRef.current,
                  });
                }
                latestOverlayHint = measured.overlayHint ?? null;
                latestRawTiltDeg = measured.trunkTiltDeg;
                wrongSideStreak = measured.wrongSideRaised ? wrongSideStreak + 1 : 0;
                wrongPlaneStreak = measured.wrongPlaneRaised ? wrongPlaneStreak + 1 : 0;
                const activeExSideInFrame = resolveExerciseSideFromMeta(
                  curEx,
                  curEx.target_joint,
                  curExpectedPlane,
                );
                const sideDebounceFrames =
                  activeExSideInFrame === 'BOTH' ||
                  measured.sideViolation === 'SINGLE_ARM_IN_BOTH_MODE'
                    ? 12
                    : 6;
                const sideViolationConfirmed =
                  Boolean(measured.wrongSideRaised) && wrongSideStreak >= sideDebounceFrames;
                latestSideViolation = sideViolationConfirmed
                  ? (measured.sideViolation ?? 'NONE')
                  : 'NONE';
                latestWrongSideRaised = sideViolationConfirmed;
                latestWrongSideBannerTh = sideViolationConfirmed
                  ? measured.wrongSideBannerTh
                  : null;
                const frameArmWristLowered = evaluateActiveWristsLowered({
                  landmarks: measureLandmarks,
                  exerciseSide: activeExSideInFrame,
                  targetJoint: curEx.target_joint,
                  isSmallRomOrKnee:
                    curEx.target_joint.includes('knee') || curEx.target_joint === 'spine',
                });
                const inPostRepLowerGrace =
                  repPhaseRef.current === 'PHASE_2_WAIT_LOWER_TO_SCORE' ||
                  (cooldownStartedAtRef.current > 0 && now - cooldownStartedAtRef.current < 1200);
                const planeLockRes = stepRepPlaneTrajectoryLock(repPlaneLock, {
                  expectedPlane: curExpectedPlane,
                  rawRomDeg: measured.rawPrimaryRomDeg ?? measured.romDeg,
                  frameWrongPlane: Boolean(measured.wrongPlaneRaised) && wrongPlaneStreak >= 5,
                  armWristLowered: frameArmWristLowered,
                  isWaitingLowerPhase: inPostRepLowerGrace,
                });
                repPlaneLock = planeLockRes.nextState;
                latestWrongPlaneRaised =
                  !inPostRepLowerGrace && (wrongPlaneStreak >= 7 || planeLockRes.tainted);
                latestWrongPlaneBannerTh = planeLockRes.tainted
                  ? planeLockRes.bannerTh
                  : measured.wrongPlaneBannerTh;
                latestLowVisibilityAlertTh = measured.lowVisibilityAlertTh ?? null;
                latestPostureCompensated = Boolean(measured.postureCompensated);
                latestPostureBannerTh = measured.postureBannerTh ?? null;
                latestRawPrimaryRomDeg = latestRotationEval
                  ? latestRotationEval.effectiveRotationRomDeg
                  : (measured.rawPrimaryRomDeg ?? measured.romDeg);
                latestLeftArmRom = measured.leftArmRom ?? null;
                latestRightArmRom = measured.rightArmRom ?? null;

                // Rust SIMD128 Elderly Fall Safety Guard (shoulder-normalized drop velocity & collapse)
                // plus Clinical Motion Quality Tracker (4-12 Hz Tremor FFT, LDLJ Smoothness, Fatigue Drift).
                const suppressFallSafety =
                  isPoseTestModeRef.current ||
                  exercisePrepLockedRef.current ||
                  isUnauthorizedOwner ||
                  latestBtIsCoasting;
                latestFallReport = suppressFallSafety
                  ? null
                  : rustFallSafetyGuard.step(measureLandmarks, now);
                if (suppressFallSafety) {
                  rustFallSafetyGuard.reset();
                }
                const rustFallFusion = evaluateRustFallGuardFusion({
                  report: latestFallReport,
                  headY: measured.headY ?? null,
                  nowMs: now,
                  prevStartAtMs: rustFallStartAtMs,
                  suppressSafety: suppressFallSafety,
                });
                rustFallStartAtMs = rustFallFusion.nextStartAtMs;
                if (rustFallFusion.confirmedEmergency && rustFallFusion.reasonTh) {
                  swayStartedAtMs = 0;
                  dropStartedAtMs = 0;
                  dropStartHeadY = null;
                  dropStartShY = null;
                  rustFallSafetyGuard.reset();
                  triggerBalanceEmergencyRef.current(rustFallFusion.reasonTh);
                  return;
                }

                // Feed live ROM trajectory into RustClinicalMotionTracker (passive, never blocks reps/hold)
                if (
                  !isUnauthorizedOwner &&
                  !exercisePrepLockedRef.current &&
                  !latestBtIsCoasting &&
                  latestRawPrimaryRomDeg !== null &&
                  Number.isFinite(latestRawPrimaryRomDeg)
                ) {
                  if (repStartedAtMs === 0 && latestRawPrimaryRomDeg >= 15) {
                    repStartedAtMs = now;
                  }
                  clinicalMotionTracker.pushAngleSample(latestRawPrimaryRomDeg, now);
                  if (latestLeftArmRom !== null && latestLeftArmRom >= 15) {
                    leftRomSum += latestLeftArmRom;
                    leftRomCount += 1;
                  }
                  if (latestRightArmRom !== null && latestRightArmRom >= 15) {
                    rightRomSum += latestRightArmRom;
                    rightRomCount += 1;
                  }
                  if (isRustPoseWasmReady() && now - lastClinicalEvalAt >= 450) {
                    lastClinicalEvalAt = now;
                    const leftAvg = leftRomCount > 0 ? leftRomSum / leftRomCount : 0;
                    const rightAvg = rightRomCount > 0 ? rightRomSum / rightRomCount : 0;
                    const snapshot: RustClinicalTelemetrySnapshot = {
                      smoothness: clinicalMotionTracker.evaluateSmoothness(),
                      tremor: clinicalMotionTracker.evaluateTremor(RUST_CLINICAL_TREMOR_MIN_RMS_DEG),
                      fatigue: clinicalMotionTracker.evaluateFatigue(leftAvg, rightAvg),
                      fallGuard: latestFallReport,
                      updatedAtMs: now,
                    };
                    latestClinicalMotionRef.current = snapshot;
                    const nextCue = resolvePassiveClinicalMotionCueTh(snapshot);
                    const nextCueKey = nextCue ? `${nextCue.kind}:${nextCue.labelTh}` : '';
                    if (nextCueKey !== lastPassiveCueKey) {
                      lastPassiveCueKey = nextCueKey;
                      setPassiveClinicalMotionCue(nextCue);
                    }
                  }
                }

                // Elderly Safety Guards in Browser AI Mode (time-debounced sway guard + JS fallback when WASM inactive)
                const safetyDtSec = prevSafetySampleAt > 0 ? Math.max(0.03, (now - prevSafetySampleAt) / 1000) : 0.1;
                const headDropVel =
                  prevHeadY !== null && measured.headY !== null && measured.headY !== undefined
                    ? (measured.headY - prevHeadY) / safetyDtSec
                    : 0;
                const shDropVel =
                  prevShoulderMidY !== null && measured.shoulderMidY !== null && measured.shoulderMidY !== undefined
                    ? (measured.shoulderMidY - prevShoulderMidY) / safetyDtSec
                    : 0;
                const angVel =
                  prevVelocityRom !== null && latestRawPrimaryRomDeg !== null
                    ? Math.abs(latestRawPrimaryRomDeg - prevVelocityRom) / safetyDtSec
                    : 0;

                if (measured.headY !== null && measured.headY !== undefined) prevHeadY = measured.headY;
                if (measured.shoulderMidY !== null && measured.shoulderMidY !== undefined) prevShoulderMidY = measured.shoulderMidY;
                if (latestRawPrimaryRomDeg !== null) prevVelocityRom = latestRawPrimaryRomDeg;
                prevSafetySampleAt = now;

                if (measured.trunkTiltDeg > 42) {
                  if (swayStartedAtMs === 0) swayStartedAtMs = now;
                } else {
                  swayStartedAtMs = 0;
                }
                if (headDropVel > 1.25 && shDropVel > 1.05) {
                  if (dropStartedAtMs === 0) {
                    dropStartedAtMs = now;
                    dropStartHeadY = measured.headY ?? null;
                    dropStartShY = measured.shoulderMidY ?? null;
                  }
                } else {
                  dropStartedAtMs = 0;
                  dropStartHeadY = null;
                  dropStartShY = null;
                }
                const sustainedSwayEmergency = swayStartedAtMs > 0 && now - swayStartedAtMs >= 1800;
                const actualDropDisp = Math.max(
                  dropStartHeadY !== null && measured.headY !== null && measured.headY !== undefined
                    ? measured.headY - dropStartHeadY
                    : 0,
                  dropStartShY !== null && measured.shoulderMidY !== null && measured.shoulderMidY !== undefined
                    ? measured.shoulderMidY - dropStartShY
                    : 0,
                );
                const sustainedDropEmergency =
                  latestFallReport === null &&
                  dropStartedAtMs > 0 &&
                  now - dropStartedAtMs >= 600 &&
                  actualDropDisp >= 0.24 &&
                  (measured.headY ?? 0) > 0.55;
                if (!suppressFallSafety && (sustainedSwayEmergency || sustainedDropEmergency)) {
                  swayStartedAtMs = 0;
                  dropStartedAtMs = 0;
                  dropStartHeadY = null;
                  dropStartShY = null;
                  rustFallSafetyGuard.reset();
                  triggerBalanceEmergencyRef.current('POSTURAL_SWAY_AND_FALL_GUARD: ตรวจพบการเสียสมดุล กรุณานั่งพักและจับราวจับ');
                  return;
                }

                if (angVel > 195) {
                  if (now - lastSpasticityAt > 2500) {
                    lastSpasticityAt = now;
                    spasticityActive = true;
                    setRehabSafetyAlert({
                      type: 'spasticity',
                      messageTh: 'ช้าลงนิดนึงครับ ขยับแขนอย่างนุ่มนวลและควบคุมจังหวะนะครับ',
                    });
                  }
                } else if (spasticityActive && now - lastSpasticityAt > 3500) {
                  spasticityActive = false;
                  setRehabSafetyAlert((cur) => (cur?.type === 'spasticity' ? null : cur));
                }
                // Passive trunk lean indicator only (> 18 deg): never reset hold timer or trigger fatigue rest interruption!
                consecutiveCompEvents = 0;
              } else if (
                lastValidPoseAt === 0 ||
                now - lastValidPoseAt > (latestBtIsCoasting && latestBtCoastFrames <= 30 ? 1200 : 400)
              ) {
                wrongSideStreak = 0;
                wrongPlaneStreak = 0;
                armSwapStickyFrames = 0;
                repPlaneLock = createRepPlaneTrajectoryLockState();
                swayStartedAtMs = 0;
                dropStartedAtMs = 0;
                dropStartHeadY = null;
                dropStartShY = null;
                prevHeadY = null;
                prevShoulderMidY = null;
                prevSafetySampleAt = 0;
                prevVelocityRom = null;
                occludedFrames = 0;
                latestSideViolation = 'NONE';
                latestWrongSideRaised = false;
                latestWrongPlaneRaised = false;
                latestLowVisibilityAlertTh = null;
                latestPostureCompensated = false;
                latestPostureBannerTh = null;
                latestRawPrimaryRomDeg = null;
                latestLeftArmRom = null;
                latestRightArmRom = null;
                targetRomDeg = null;
                smoothedRom = 0;
                smoothedTilt = 0;
                latestMeasureLandmarks = null;
                prevStabilizedPose = null;
                prevKinematicPose = null;
                rawKeypointsRef.current = null;
                smoothedRenderKeypointsRef.current = null;
                allRawKeypointsRef.current = [];
                torsoAnchor = null;
                landmarkSmoother.reset();
                measureLandmarkSmoother.reset();
                pose2dOneEuroFilter.reset();
                measurePose2dOneEuroFilter.reset();
                worldOneEuroFilter.reset();
                handOneEuroFilter.reset();
                handWorldOneEuroFilter.reset();
                realtimeRenderTracker.reset();
                realtimeMeasureTracker.reset();
                realtimeWorldTracker.reset();
                rustFallSafetyGuard.reset();
                rustFallStartAtMs = 0;
                latestFallReport = null;
                prevPoseDetectWallMs = 0;
                rotationCycleTracker.reset();
                latestHandLandmarksBySide = {};
                latestHandWorldLandmarksBySide = {};
                lastHandSeenAtBySide = { left: 0, right: 0 };
                latestHandBiomechanics = null;
                latestRotationEval = null;
                if (lastEmittedRom !== 0) {
                  lastEmittedRom = 0;
                  lastRomEmitAt = now;
                  setDemoRomDeg(0);
                }
                if (lastEmittedTilt !== 0) {
                  lastEmittedTilt = 0;
                  lastTiltEmitAt = now;
                  setDemoTrunkTiltDeg(0);
                }
                if (lastEmittedDistanceM !== 0) {
                  lastEmittedDistanceM = 0;
                  lastDistEmitAt = now;
                  setDemoDistanceM(0);
                }
                const hintMsg = 'กรุณาถอยห่างให้เห็นช่วงไหล่และลำตัว';
                if (lastEmittedFramingHint !== hintMsg) {
                  lastEmittedFramingHint = hintMsg;
                  setLiveFramingHintTh(hintMsg);
                }
              }
            }
          } catch {
            // Ignore transient inference errors
          }
        };

        // Dedicated 60FPS Vsync-Aligned Loop (Camera inference on new video frame + dt-normalized lerp + Direct-DOM HUD)
        const render60FpsLoop = () => {
          if (!active || !videoRef.current || !poseLandmarker) return;
          const curEx = selectedExerciseRef.current;
          const curExpectedPlane = resolveExpectedPlaneForExercise(curEx);
          if (trackedExId !== curEx.exercise_id || trackedResetNonce !== manualResetNonceRef.current) {
            trackedResetNonce = manualResetNonceRef.current;
            resetExerciseTrackingState(curEx.exercise_id);
          }

          const v = videoRef.current;
          const now = performance.now();
          const wallDtMs = lastFrameAt > 0 ? Math.min(120, Math.max(1, now - lastFrameAt)) : 16.7;
          const dtSec = wallDtMs / 1000;
          lastFrameAt = now;
          lastFrameTimeRef.current = now;

          const frameArrived =
            hasNewVideoFrame || (v.readyState >= 2 && v.videoWidth > 0 && v.currentTime !== lastVideoTime && v.currentTime > 0);
          processCameraFrameIfReady(v, now, frameArrived);

          const activeRules = formRulesRef.current;
          const checkLimb = isFormRuleActive(activeRules, 'limb');
          const checkPlane = isFormRuleActive(activeRules, 'plane');
          const checkTrunk = isFormRuleActive(activeRules, 'trunk');
          const checkIdentity = isFormRuleActive(activeRules, 'identity');
          const holdTargetSec = Math.min(1.5, Math.max(0.5, curEx.hold_sec || 1.5));
          const { w: canvasW, h: canvasH } = canvasSizeRef.current;
          const multiPersonConfirmed =
            checkIdentity &&
            (latestPoseCount > 1 || cachedOwnerFaceCount > 1) &&
            multiPersonStartAtMs > 0 &&
            now - multiPersonStartAtMs >= 1500;

          if (multiPersonConfirmed) {
            emitPresetState('MULTI_PERSON');
            drawLivePoseOverlayOnCanvas(poseCanvasRef.current, allRawKeypointsRef.current, {
              targetJoint: curEx.target_joint,
              expectedPlane: curExpectedPlane,
              exerciseMeta: curEx,
              romDeg: targetRomDeg !== null ? smoothedRom : null,
              targetRomDeg: curEx.target_rom_deg,
              holdRatio: holdElapsedSecRef.current / holdTargetSec,
              trunkTiltDeg: 0,
              isMultiPerson: true,
              isImpostorOrEmergency: false,
              videoWidth: v.videoWidth,
              videoHeight: v.videoHeight,
              canvasWidth: canvasW,
              canvasHeight: canvasH,
              showSkeleton: showSkeletonOverlayRef.current,
              isPrivacyMode: isPrivacyModeRef.current,
            });
          } else if (demoPresetRef.current === 'IMPOSTOR' && checkIdentity) {
            drawLivePoseOverlayOnCanvas(poseCanvasRef.current, allRawKeypointsRef.current, {
              targetJoint: curEx.target_joint,
              expectedPlane: curExpectedPlane,
              exerciseMeta: curEx,
              romDeg: targetRomDeg !== null ? smoothedRom : null,
              targetRomDeg: curEx.target_rom_deg,
              holdRatio: 0,
              trunkTiltDeg: 0,
              isMultiPerson: false,
              isImpostorOrEmergency: true,
              videoWidth: v.videoWidth,
              videoHeight: v.videoHeight,
              canvasWidth: canvasW,
              canvasHeight: canvasH,
              showSkeleton: showSkeletonOverlayRef.current,
              isPrivacyMode: isPrivacyModeRef.current,
            });
          } else if (rawKeypointsRef.current) {
            if (enableCustomSmooth && smoothingMode === 'one_euro') {
              // Rust WASM v6.0 Zero-Lag 60-120FPS sub-frame extrapolation + speed-adaptive micro-glider:
              // suppresses stationary sawtooth noise while gliding directly on moving limbs with zero lag.
              const extrapolated = realtimeRenderTracker.extrapolate(now, rawKeypointsRef.current);
              const renderTarget = (extrapolated as NormalizedLandmark[] | null) ?? rawKeypointsRef.current;
              smoothedRenderKeypointsRef.current = glideRenderPoseLandmarks(
                smoothedRenderKeypointsRef.current,
                renderTarget,
                wallDtMs,
              ) as NormalizedLandmark[];
            } else {
              const renderAlpha = computeDtNormalizedLerpAlpha(wallDtMs, 16);
              smoothedRenderKeypointsRef.current = lerpPoseLandmarksAlpha(
                smoothedRenderKeypointsRef.current,
                rawKeypointsRef.current,
                renderAlpha,
              );
            }
            const renderLandmarksList: NormalizedLandmark[][] = [
              smoothedRenderKeypointsRef.current,
              ...allRawKeypointsRef.current.slice(1),
            ];

            // Zero-allocation 60FPS pose kinematics feed into Rust v8.0 Rehab Owner Continuity Guard:
            // informs Rust whenever the verified patient elevates arms overhead (150-180 deg) or near face
            // plus shoulder/torso position & person count so shadows mid-rep never cause false lockouts.
            const liveKp = smoothedRenderKeypointsRef.current;
            if (liveKp && liveKp.length >= 17) {
              const lSh = liveKp[11];
              const rSh = liveKp[12];
              const lEl = liveKp[13];
              const rEl = liveKp[14];
              const lWr = liveKp[15];
              const rWr = liveKp[16];
              const shMidX = (lSh.x + rSh.x) * 0.5;
              const shMidY = (lSh.y + rSh.y) * 0.5;
              const shWidth = Math.hypot(lSh.x - rSh.x, lSh.y - rSh.y);
              const wristOrElbowElevated =
                (lWr && (lWr.visibility ?? 1) > 0.25 && lWr.y <= shMidY + 0.06) ||
                (rWr && (rWr.visibility ?? 1) > 0.25 && rWr.y <= shMidY + 0.06) ||
                (lEl && (lEl.visibility ?? 1) > 0.25 && lEl.y <= shMidY + 0.03) ||
                (rEl && (rEl.visibility ?? 1) > 0.25 && rEl.y <= shMidY + 0.03);
              const sustainedMultiPose =
                latestPoseCount > 1 &&
                multiPersonStartAtMs > 0 &&
                now - multiPersonStartAtMs >= 500;
              const isCervicalHeadMove =
                Boolean(curEx.base_code?.startsWith('MOPH_NECK_')) &&
                Math.max(smoothedRom ?? 0, latestRawPrimaryRomDeg ?? 0) >= 15;
              const tRef = poseGuardTelemetryRef.current;
              tRef.activeRomDeg = Math.max(smoothedRom ?? 0, latestRawPrimaryRomDeg ?? 0);
              tRef.armsNearOrAboveFace =
                wristOrElbowElevated || isCervicalHeadMove || tRef.activeRomDeg >= 25;
              tRef.posePersonCount = sustainedMultiPose ? latestPoseCount : 1;
              tRef.torsoCx = shMidX;
              tRef.torsoCy = shMidY + shWidth * 0.45;
              tRef.shoulderWidth = shWidth;
              tRef.updatedAtMs = now;
            }

            const effRawTiltDeg = checkTrunk ? latestRawTiltDeg : 0;
            const effSideViolation: ElderlySideViolationCode = checkLimb ? latestSideViolation : 'NONE';
            const effWrongSideRaised = checkLimb ? latestWrongSideRaised : false;
            const effWrongSideBannerTh = checkLimb ? latestWrongSideBannerTh : null;
            const effWrongPlaneRaised = checkPlane ? latestWrongPlaneRaised : false;
            const effWrongPlaneBannerTh = checkPlane ? latestWrongPlaneBannerTh : null;
            // Trunk lean (> 18 deg) & posture are strictly passive visual indicators; NEVER reduce, pause, or reset holdElapsedSec!
            const effPostureCompensated = false;
            const effPostureBannerTh =
              checkTrunk && latestRawTiltDeg > 18
                ? 'ลำตัวเอียงมากกว่า 18° กรุณาค่อยๆ ปรับลำตัวให้ตรง'
                : null;

            const curLoopJointMode = classifyExerciseJointMode(curEx);
            const curExSide = resolveExerciseSideFromMeta(curEx, curEx.target_joint, curExpectedPlane);
            const isSmallRomEx =
              curLoopJointMode === 'neck' ||
              curLoopJointMode === 'neck_turn' ||
              curLoopJointMode === 'wrist_finger' ||
              curLoopJointMode === 'forearm_turn' ||
              curLoopJointMode === 'thumb_pinch' ||
              (effectiveTargetRomRef.current <= 70 && curLoopJointMode !== 'shoulder_rotation');
            const activeLms = latestMeasureLandmarks ?? smoothedRenderKeypointsRef.current ?? rawKeypointsRef.current;

            const isNonArmExForLowerGate =
              curEx.target_joint.includes('knee') ||
              curEx.target_joint === 'spine' ||
              curLoopJointMode === 'neck' ||
              curLoopJointMode === 'neck_turn';
            const bothWristsLoweredNow = isNonArmExForLowerGate
              ? false
              : evaluateActiveWristsLowered({
                  landmarks: activeLms,
                  exerciseSide: 'BOTH',
                  isSmallRomOrKnee: false,
                });
            const inWaitLowerGatePhase = repPhaseRef.current === 'PHASE_2_WAIT_LOWER_TO_SCORE';
            const wrongFormRes = stepWrongFormLowerGate(wrongFormGate, {
              wrongSideConfirmed: effWrongSideRaised,
              wrongPlaneConfirmed: effWrongPlaneRaised,
              wrongSideBannerTh: effWrongSideBannerTh,
              wrongPlaneBannerTh: effWrongPlaneBannerTh,
              leftArmRomDeg: latestLeftArmRom,
              rightArmRomDeg: latestRightArmRom,
              rawRomDeg: latestRawPrimaryRomDeg,
              bothWristsLowered: bothWristsLoweredNow,
              isWaitingLowerPhase: inWaitLowerGatePhase || exercisePrepLockedRef.current,
              isNonArmExercise: isNonArmExForLowerGate,
            });
            wrongFormGate = wrongFormRes.nextState;
            const nextLockKey = wrongFormRes.locked
              ? `${wrongFormGate.reason ?? ''}|${wrongFormGate.detailTh ?? ''}`
              : '';
            if (nextLockKey !== lastWrongFormLockKey) {
              lastWrongFormLockKey = nextLockKey;
              setWrongFormLowerLock(
                wrongFormRes.locked
                  ? {
                      locked: true,
                      reason: wrongFormGate.reason,
                      detailTh: wrongFormGate.detailTh,
                    }
                  : null,
              );
            }
            if (wrongFormRes.justUnlocked) {
              repPlaneLock = createRepPlaneTrajectoryLockState();
              wrongPlaneStreak = 0;
              wrongSideStreak = 0;
              latestWrongPlaneRaised = false;
              latestWrongPlaneBannerTh = null;
              latestWrongSideRaised = false;
              latestWrongSideBannerTh = null;
            }
            if (wrongFormRes.locked && !inWaitLowerGatePhase && holdElapsedSecRef.current > 0) {
              holdElapsedSecRef.current = 0;
              setHoldElapsedUiSec(0);
              setDemoHoldRemainingSec(holdTargetSec);
            }

            targetRomDeg =
              wrongFormRes.locked ||
              effWrongPlaneRaised ||
              (effWrongSideRaised && effSideViolation !== 'SINGLE_ARM_IN_BOTH_MODE')
                ? 0
                : latestRawPrimaryRomDeg;

            const tiltDelta = effRawTiltDeg - smoothedTilt;
            if (!checkTrunk) {
              smoothedTilt = 0;
            } else if (Math.abs(tiltDelta) >= 0.4) {
              const tiltAlpha = 1 - Math.exp(-wallDtMs / 120);
              smoothedTilt = Math.max(0, smoothedTilt + tiltDelta * tiltAlpha);
            }
            latestTrunkTiltDeg = Number(smoothedTilt.toFixed(1));
            const crossedTrunkLimit = (lastEmittedTilt <= 18 && latestTrunkTiltDeg > 18) || (lastEmittedTilt > 18 && latestTrunkTiltDeg <= 18);
            if ((crossedTrunkLimit || now - lastTiltEmitAt >= 220) && Math.abs(latestTrunkTiltDeg - lastEmittedTilt) >= 0.3) {
              lastEmittedTilt = latestTrunkTiltDeg;
              lastTiltEmitAt = now;
              setDemoTrunkTiltDeg(latestTrunkTiltDeg);
            }

            const ownerGuardLockedNow =
              checkIdentity &&
              ownerFaceGuardRef.current.active &&
              !ownerFaceGuardRef.current.canExercise;
            const isUnauthorizedLockNow =
              ownerGuardLockedNow &&
              ownerFaceGuardRef.current.identityStatus === 'UNAUTHORIZED_PERSON';
            if (isUnauthorizedLockNow && holdElapsedSecRef.current > 0) {
              holdElapsedSecRef.current = 0;
              setHoldElapsedUiSec(0);
              setDemoHoldRemainingSec(holdTargetSec);
            }
            const effGoalDeg = effectiveTargetRomRef.current;
            if (!ownerGuardLockedNow && targetRomDeg !== null) {
              smoothedRom = stepSmoothRomAngle(smoothedRom, targetRomDeg, wallDtMs);
              const nextEmitRom = Number(smoothedRom.toFixed(1));
              const liveRomPct = effGoalDeg > 0 ? Math.min(100, Math.max(0, (smoothedRom / effGoalDeg) * 100)) : 0;
              if (liveAngleBadgeRef.current) {
                liveAngleBadgeRef.current.textContent = `${Math.round(smoothedRom)}° / ${effGoalDeg}°`;
              }
              if (romGaugeTextRef.current) {
                romGaugeTextRef.current.textContent = `${nextEmitRom.toFixed(1)}°`;
              }
              if (romGaugeArcRef.current) {
                romGaugeArcRef.current.style.strokeDashoffset = (150.8 * (1 - liveRomPct / 100)).toFixed(2);
              }
              const hitBoundary =
                (nextEmitRom <= 0.1 || Math.abs(nextEmitRom - curEx.target_rom_deg) <= 0.2) &&
                Math.abs(nextEmitRom - lastEmittedRom) >= 0.1;
              if (
                hitBoundary ||
                Math.abs(nextEmitRom - lastEmittedRom) >= 1.5 ||
                (now - lastRomEmitAt >= 80 && Math.abs(nextEmitRom - lastEmittedRom) >= 0.4)
              ) {
                lastEmittedRom = nextEmitRom;
                lastRomEmitAt = now;
                setDemoRomDeg(nextEmitRom);
              }
            } else if (!ownerGuardLockedNow) {
              smoothedRom = 0;
              if (liveAngleBadgeRef.current) {
                liveAngleBadgeRef.current.textContent = `0° / ${effGoalDeg}°`;
              }
              if (romGaugeTextRef.current) {
                romGaugeTextRef.current.textContent = '0.0°';
              }
              if (romGaugeArcRef.current) {
                romGaugeArcRef.current.style.strokeDashoffset = '150.8';
              }
              if (lastEmittedRom !== 0) {
                lastEmittedRom = 0;
                lastRomEmitAt = now;
                setDemoRomDeg(0);
              }
            }

            const prepGateLockedNow = exercisePrepLockedRef.current;

            // Touchless AI voice briefing skip: allow owner raising 1 hand (left or right) OR both hands during SPEAKING_BRIEFING to skip immediately
            if (rehabBriefingPhaseRef.current === 'SPEAKING_BRIEFING') {
              const twoHandsSkip = evaluateBothHandsRaisedForBriefingSkip(activeLms);
              const skipStep = stepBriefingSkipHoldState({
                holdMs: briefingSkipHoldMsRef.current,
                dtMs: wallDtMs,
                elapsedSinceBriefingStartMs: Math.max(0, Date.now() - briefingStartedAtMsRef.current),
                bothHandsRaised: twoHandsSkip.bothHandsRaised,
                anyHandRaised: twoHandsSkip.anyHandRaised,
                ownerBlocked: ownerGuardLockedNow || multiPersonConfirmed,
              });
              briefingSkipHoldMsRef.current = skipStep.nextHoldMs;
              if (skipStep.progressPct !== briefingSkipProgressUiRef.current) {
                briefingSkipProgressUiRef.current = skipStep.progressPct;
                setBriefingSkipProgressPct(skipStep.progressPct);
              }
              if (skipStep.blockedByOwner !== briefingSkipBlockedUiRef.current) {
                briefingSkipBlockedUiRef.current = skipStep.blockedByOwner;
                setBriefingSkipBlockedByOwner(skipStep.blockedByOwner);
              }
              if (skipStep.triggered) {
                handleSkipBriefingSpeechRef.current();
              }
            } else if (
              briefingSkipHoldMsRef.current > 0 ||
              briefingSkipProgressUiRef.current > 0 ||
              briefingSkipBlockedUiRef.current
            ) {
              briefingSkipHoldMsRef.current = 0;
              briefingSkipProgressUiRef.current = 0;
              briefingSkipBlockedUiRef.current = false;
              setBriefingSkipProgressPct(0);
              setBriefingSkipBlockedByOwner(false);
            }
            const blockCounting =
              prepGateLockedNow ||
              multiPersonConfirmed ||
              ownerGuardLockedNow ||
              (demoPresetRef.current === 'MULTI_PERSON' && checkIdentity) ||
              countingLockedRef.current ||
              wrongFormRes.locked;

            // Only apply wrist-drop lower shortcut for true overhead/shoulder-elevation raises;
            // chest/waist/elbow/rotation/neck/fine-motor exercises MUST return to rest ROM (prevents auto-spamming reps).
            const usesOverheadWristLowerGate =
              !curEx.target_joint.includes('knee') &&
              curEx.target_joint !== 'spine' &&
              (curLoopJointMode === 'default' ||
                curLoopJointMode === 'bilateral_raise' ||
                curLoopJointMode === 'hand_to_head');
            const armWristLowered = usesOverheadWristLowerGate
              ? evaluateActiveWristsLowered({
                  landmarks: activeLms,
                  exerciseSide: curExSide,
                  targetJoint: curEx.target_joint,
                  isSmallRomOrKnee: false,
                })
              : false;

            // Detect raised arm whose wrist genuinely clipped above/outside top/side camera frame edge ("มืออยู่นอกกรอบกล้อง")
            const isSideWristClippedRaised = (side: 'left' | 'right'): boolean => {
              const sh = activeLms[side === 'left' ? POSE_INDEX.LEFT_SHOULDER : POSE_INDEX.RIGHT_SHOULDER];
              const el = activeLms[side === 'left' ? POSE_INDEX.LEFT_ELBOW : POSE_INDEX.RIGHT_ELBOW];
              const wr = activeLms[side === 'left' ? POSE_INDEX.LEFT_WRIST : POSE_INDEX.RIGHT_WRIST];
              if (!sh || (sh.visibility ?? 0) < 0.3) return false;
              const clippedMinCountDeg = resolveRehabCountMinRomDeg(effectiveTargetRomRef.current);
              const armElevated =
                Boolean(el && (el.visibility ?? 0) >= 0.3 && el.y <= sh.y + 0.02) &&
                ((targetRomDeg ?? 0) >= clippedMinCountDeg * 0.85 ||
                  Boolean(el && el.y < sh.y - 0.04));
              const wristClippedTopOrSide =
                !wr ||
                wr.y <= 0.12 ||
                wr.x <= 0.04 ||
                wr.x >= 0.96 ||
                ((wr.visibility ?? 0) < 0.45 && wr.y <= sh.y + 0.05);
              return armElevated && wristClippedTopOrSide;
            };
            const handsOutOfFrameRaised =
              usesOverheadWristLowerGate &&
              (curExSide === 'LEFT'
                ? isSideWristClippedRaised('left')
                : curExSide === 'RIGHT'
                  ? isSideWristClippedRaised('right')
                  : curExSide === 'BOTH'
                    ? isSideWristClippedRaised('left') && isSideWristClippedRaised('right')
                    : false);

            // Step Option A Rep Engine: freeze cleanly during ownerGuardLockedNow OR per-exercise briefing/3s cooldown gate
            if (prepGateLockedNow) {
              holdElapsedSecRef.current = 0;
              repPhaseRef.current = 'PHASE_1_HOLDING';
              loweredFrameStreakRef.current = 0;
              currentRepHoldSamplesRef.current = [];
            }
            const frozenHoldRatio = prepGateLockedNow
              ? 0
              : Math.min(1, Math.max(0, holdElapsedSecRef.current / holdTargetSec));
            const repStep = ownerGuardLockedNow || prepGateLockedNow
              ? {
                  nextState: {
                    phase: repPhaseRef.current,
                    holdElapsedSec: prepGateLockedNow ? 0 : holdElapsedSecRef.current,
                    completedReps: completedRepsRef.current,
                    cooldownStartedAtMs: cooldownStartedAtRef.current,
                    repCelebrateUntilMs: repCelebrateUntilRef.current,
                    loweredFrameStreak: loweredFrameStreakRef.current,
                    readyBannerUntilMs: readyBannerUntilRef.current,
                    waitLowerStartedAtMs: waitLowerStartedAtRef.current,
                  },
                  holdProgressPct: Math.round(frozenHoldRatio * 100),
                  holdRemainingSec: Number(
                    Math.max(0, holdTargetSec - (prepGateLockedNow ? 0 : holdElapsedSecRef.current)).toFixed(1),
                  ),
                  justCompletedRep: false,
                  unlockedToReady: false,
                  holdCompleteWaitLower: false,
                  bannerTh: null,
                  statusKind: 'ACTIVE_REP' as const,
                }
              : stepElderlyHoldAndRepStateMachine({
                  state: {
                    phase: repPhaseRef.current,
                    holdElapsedSec: holdElapsedSecRef.current,
                    completedReps: completedRepsRef.current,
                    cooldownStartedAtMs: cooldownStartedAtRef.current,
                    repCelebrateUntilMs: repCelebrateUntilRef.current,
                    loweredFrameStreak: loweredFrameStreakRef.current,
                    readyBannerUntilMs: readyBannerUntilRef.current,
                    waitLowerStartedAtMs: waitLowerStartedAtRef.current,
                  },
                  activeRomDeg: targetRomDeg !== null ? smoothedRom : null,
                  leftArmRomDeg: latestLeftArmRom,
                  rightArmRomDeg: latestRightArmRom,
                  exerciseCode: curEx.exercise_id,
                  exerciseSide: curExSide,
                  targetRomDeg: effectiveTargetRomRef.current,
                  targetHoldSec: holdTargetSec,
                  targetReps: curEx.target_reps,
                  dtSec,
                  nowMs: now,
                  isKneeExercise: curEx.target_joint.includes('knee'),
                  isSmallRomExercise: isSmallRomEx,
                  armWristLowered,
                  handsOutOfFrameRaised,
                  sideViolation: effSideViolation,
                  wrongSideBannerTh: effWrongSideBannerTh,
                  wrongPlaneRaised: effWrongPlaneRaised,
                  wrongPlaneBannerTh: effWrongPlaneBannerTh,
                  isCompensatedNow: effPostureCompensated,
                  postureBannerTh: effPostureBannerTh,
                  blockCounting,
                  rotationGate: latestRotationEval
                    ? {
                        required: true,
                        rotationVerified: latestRotationEval.rotationVerified,
                        returnedToStart: latestRotationEval.returnedToStart,
                        guidanceBannerTh: latestRotationEval.guidanceBannerTh,
                      }
                    : undefined,
                });

            if (repStep.justCompletedRep || repStep.unlockedToReady) {
              repPlaneLock = createRepPlaneTrajectoryLockState();
              wrongFormGate = createWrongFormLowerGateState();
              if (lastWrongFormLockKey !== '') {
                lastWrongFormLockKey = '';
                setWrongFormLowerLock(null);
              }
              wrongPlaneStreak = 0;
              wrongSideStreak = 0;
              latestWrongPlaneRaised = false;
              latestWrongPlaneBannerTh = null;
              if (repStep.justCompletedRep && latestRotationEval) {
                rotationCycleTracker.notifyRepCompleted();
                latestRotationEval = {
                  ...latestRotationEval,
                  rotationVerified: false,
                  returnedToStart: false,
                };
              }
            }

            repPhaseRef.current = repStep.nextState.phase;
            holdElapsedSecRef.current = repStep.nextState.holdElapsedSec;
            completedRepsRef.current = repStep.nextState.completedReps;
            loweredFrameStreakRef.current = repStep.nextState.loweredFrameStreak ?? 0;
            readyBannerUntilRef.current = repStep.nextState.readyBannerUntilMs ?? 0;
            waitLowerStartedAtRef.current = repStep.nextState.waitLowerStartedAtMs ?? 0;
            cooldownStartedAtRef.current = repStep.nextState.cooldownStartedAtMs;
            repCelebrateUntilRef.current = repStep.nextState.repCelebrateUntilMs;

            const isWaitingLower = repPhaseRef.current === 'PHASE_2_WAIT_LOWER_TO_SCORE';

            // Direct 60FPS DOM updates for jitter-free Hold Progress Bar & Elapsed Timer Text
            if (holdProgressBarRef.current) {
              holdProgressBarRef.current.style.width = `${repStep.holdProgressPct}%`;
            }
            if (holdTimerTextRef.current) {
              holdTimerTextRef.current.textContent = isWaitingLower
                ? `${holdTargetSec.toFixed(1)}s (ครบ!)`
                : `${repStep.nextState.holdElapsedSec.toFixed(1)}s`;
            }

            const liveSmoothedRom = smoothedRom ?? 0;
            if (!ownerGuardLockedNow && !prepGateLockedNow && targetRomDeg !== null && liveSmoothedRom > 0) {
              if (liveSmoothedRom > sessionPeakRomRef.current) {
                sessionPeakRomRef.current = Number(liveSmoothedRom.toFixed(1));
              }
              if (liveSmoothedRom > peakRomInSetRef.current) {
                peakRomInSetRef.current = Number(liveSmoothedRom.toFixed(1));
              }
            }

            // Collect real smoothed ROM samples exclusively during this rep's active hold window
            if (
              !ownerGuardLockedNow &&
              !prepGateLockedNow &&
              targetRomDeg !== null &&
              liveSmoothedRom > 0 &&
              (repStep.nextState.holdElapsedSec > 0 || repStep.statusKind === 'HOLD_PHASE' || repStep.justCompletedRep)
            ) {
              const samples = currentRepHoldSamplesRef.current;
              if (samples.length < 180) {
                samples.push(Number(liveSmoothedRom.toFixed(1)));
              }
            } else if (
              repStep.nextState.phase === 'PHASE_1_HOLDING' &&
              repStep.nextState.holdElapsedSec === 0 &&
              liveSmoothedRom < 30
            ) {
              currentRepHoldSamplesRef.current = [];
            }

            if (repStep.justCompletedRep) {
              const repAchievedDeg = computeSingleRepAchievedRomDeg(
                currentRepHoldSamplesRef.current,
                targetRomDeg !== null && liveSmoothedRom > 0 ? liveSmoothedRom : null,
              );
              currentRepHoldSamplesRef.current = [];
              if (repAchievedDeg > 0 && completedRepAnglesRef.current.length < curEx.target_reps) {
                completedRepAnglesRef.current = [...completedRepAnglesRef.current, repAchievedDeg];
                setCompletedRepAnglesDeg(completedRepAnglesRef.current);
              }
              const repDurationSec =
                repStartedAtMs > 0
                  ? Math.max(0.5, Math.min(30, (now - repStartedAtMs) / 1000))
                  : Math.max(1.5, holdTargetSec + 1.0);
              repStartedAtMs = now;
              clinicalMotionTracker.recordCompletedRep({
                maxRomDeg: repAchievedDeg > 0 ? repAchievedDeg : Math.max(0, liveSmoothedRom),
                durationSec: repDurationSec,
                trunkTiltDeg: latestRawTiltDeg,
              });
              if (isRustPoseWasmReady()) {
                const leftAvg = leftRomCount > 0 ? leftRomSum / leftRomCount : 0;
                const rightAvg = rightRomCount > 0 ? rightRomSum / rightRomCount : 0;
                const repClinicalSnap: RustClinicalTelemetrySnapshot = {
                  smoothness: clinicalMotionTracker.evaluateSmoothness(),
                  tremor: clinicalMotionTracker.evaluateTremor(RUST_CLINICAL_TREMOR_MIN_RMS_DEG),
                  fatigue: clinicalMotionTracker.evaluateFatigue(leftAvg, rightAvg),
                  fallGuard: latestFallReport,
                  updatedAtMs: now,
                };
                latestClinicalMotionRef.current = repClinicalSnap;
                lastClinicalEvalAt = now;
                const nextCue = resolvePassiveClinicalMotionCueTh(repClinicalSnap);
                const nextCueKey = nextCue ? `${nextCue.kind}:${nextCue.labelTh}` : '';
                if (nextCueKey !== lastPassiveCueKey) {
                  lastPassiveCueKey = nextCueKey;
                  setPassiveClinicalMotionCue(nextCue);
                }
              }
              const runningSummary = summarizeCompletedRepRomMetrics({
                repAnglesDeg: completedRepAnglesRef.current,
                targetRomDeg: effectiveTargetRomRef.current,
                targetReps: curEx.target_reps,
              });
              lastEmittedHold = repStep.holdRemainingSec;
              lastHoldEmitAt = now;
              setDemoHoldRemainingSec(repStep.holdRemainingSec);
              setHoldElapsedUiSec(Number(repStep.nextState.holdElapsedSec.toFixed(1)));
              setIsWaitLowerArmUi(isWaitingLower);
              setDemoValidReps(repStep.nextState.completedReps);
              const baseScoredMsg =
                repStep.bannerTh ??
                formatRepScoredBannerTh(repStep.nextState.completedReps, curEx.target_reps);
              const scoredMsg =
                repAchievedDeg > 0
                  ? `${baseScoredMsg} • ครั้งนี้ ${repAchievedDeg.toFixed(1)}° (เฉลี่ย ${runningSummary.avgRomDeg.toFixed(1)}°)`
                  : baseScoredMsg;
              if (repSuccessToastRef.current !== scoredMsg) {
                repSuccessToastRef.current = scoredMsg;
                setRepSuccessToastTh(scoredMsg);
              }
              emitPresetState(
                repStep.nextState.completedReps >= curEx.target_reps ? 'SET_FINISHED' : 'REP_COMPLETED',
              );
            } else if (repStep.unlockedToReady) {
              lastEmittedHold = repStep.holdRemainingSec;
              lastHoldEmitAt = now;
              setDemoHoldRemainingSec(repStep.holdRemainingSec);
              setHoldElapsedUiSec(0);
              setIsWaitLowerArmUi(false);
              repSuccessToastRef.current = null;
              setRepSuccessToastTh(null);
              emitPresetState('ACTIVE_REP');
            } else if (repStep.holdCompleteWaitLower || isWaitingLower) {
              lastEmittedHold = 0;
              if (now - lastHoldEmitAt >= 90) {
                lastHoldEmitAt = now;
                setDemoHoldRemainingSec(0);
                setHoldElapsedUiSec(holdTargetSec);
                setIsWaitLowerArmUi(true);
              }
              const waitMsg =
                repStep.bannerTh ??
                formatRepScoredBannerTh(repStep.nextState.completedReps, curEx.target_reps);
              if (repSuccessToastRef.current !== waitMsg) {
                repSuccessToastRef.current = waitMsg;
                setRepSuccessToastTh(waitMsg);
              }
              emitPresetState(
                repStep.nextState.completedReps >= curEx.target_reps
                  ? 'SET_FINISHED'
                  : now < repCelebrateUntilRef.current
                    ? 'REP_COMPLETED'
                    : 'HOLD_PHASE',
              );
            } else {
              if (repSuccessToastRef.current !== null) {
                repSuccessToastRef.current = null;
                setRepSuccessToastTh(null);
              }

              if (
                now - lastHoldEmitAt >= 200 &&
                (repStep.holdRemainingSec !== lastEmittedHold ||
                  Math.abs(repStep.nextState.holdElapsedSec - (holdTargetSec - lastEmittedHold)) >= 0.05)
              ) {
                lastEmittedHold = repStep.holdRemainingSec;
                lastHoldEmitAt = now;
                setDemoHoldRemainingSec(repStep.holdRemainingSec);
                setHoldElapsedUiSec(Number(repStep.nextState.holdElapsedSec.toFixed(1)));
                setIsWaitLowerArmUi(false);
              }

              if (repStep.statusKind === 'WRONG_LIMB') {
                emitPresetState('WRONG_LIMB');
              } else if (repStep.statusKind === 'WRONG_PLANE') {
                emitPresetState('WRONG_PLANE');
              } else if (repStep.statusKind === 'HOLD_PHASE') {
                emitPresetState('HOLD_PHASE');
              } else if (repStep.statusKind === 'SET_FINISHED') {
                emitPresetState('SET_FINISHED');
              } else {
                emitPresetState('ACTIVE_REP');
              }
            }

            drawLivePoseOverlayOnCanvas(poseCanvasRef.current, renderLandmarksList, {
              targetJoint: curEx.target_joint,
              expectedPlane: curExpectedPlane,
              exerciseMeta: curEx,
              romDeg: targetRomDeg !== null ? smoothedRom : null,
              targetRomDeg: effectiveTargetRomRef.current,
              holdRatio: repStep.holdProgressPct / 100,
              trunkTiltDeg: latestTrunkTiltDeg,
              isMultiPerson: (multiPersonConfirmed || demoPresetRef.current === 'MULTI_PERSON') && checkIdentity,
              isImpostorOrEmergency: countingLockedRef.current,
              sideViolation: effSideViolation,
              wrongSideRaised: effWrongSideRaised,
              wrongSideBannerTh: effWrongSideBannerTh,
              wrongPlaneRaised: effWrongPlaneRaised,
              wrongPlaneBannerTh: effWrongPlaneBannerTh,
              wrongFormLocked: wrongFormRes.locked,
              lowVisibilityAlertTh: latestLowVisibilityAlertTh,
              postureBannerTh: effPostureBannerTh,
              repSuccessBannerTh: repSuccessToastRef.current,
              overlayHint: latestOverlayHint,
              handLandmarks21: (() => {
                const activeSide = resolveExerciseSideFromMeta(curEx, curEx.target_joint, curExpectedPlane);
                if (activeSide === 'LEFT') return latestHandLandmarksBySide.left;
                if (activeSide === 'RIGHT') return latestHandLandmarksBySide.right;
                return latestHandLandmarksBySide.right ?? latestHandLandmarksBySide.left;
              })(),
              handLandmarksBySide: latestHandLandmarksBySide,
              handBiomechanics: latestHandBiomechanics,
              rotationEval: latestRotationEval,
              videoWidth: v.videoWidth,
              videoHeight: v.videoHeight,
              canvasWidth: canvasW,
              canvasHeight: canvasH,
              smoothingStatusText: formatSmoothingHud(),
              showSkeleton: showSkeletonOverlayRef.current,
              isPrivacyMode: isPrivacyModeRef.current,
              rustByteTrackActive: latestBtBystanderShield,
              ownerLock:
                checkIdentity &&
                !ownerFaceGuardRef.current.active &&
                multiPersonConfirmed &&
                (cachedOwnerFaceBox || cachedOwnerExtraBoxes.length > 0)
                  ? {
                    ownerName: ownerBiometricsRef.current?.fullName ?? payload.patient?.name ?? 'ผู้ป่วย',
                    faceBox: cachedOwnerFaceBox,
                    extraFaceBoxes: cachedOwnerExtraBoxes,
                    ownerFaceVerified: false,
                    faceCount: Math.max(2, cachedOwnerFaceCount),
                  }
                  : undefined,
            });
          } else {
            smoothedRenderKeypointsRef.current = null;
            if (briefingSkipHoldMsRef.current > 0 || briefingSkipProgressUiRef.current > 0) {
              briefingSkipHoldMsRef.current = 0;
              briefingSkipProgressUiRef.current = 0;
              setBriefingSkipProgressPct(0);
            }
            const holdPctKeep = Math.min(100, (holdElapsedSecRef.current / holdTargetSec) * 100);
            if (holdProgressBarRef.current) holdProgressBarRef.current.style.width = `${holdPctKeep}%`;
            if (holdTimerTextRef.current) {
              holdTimerTextRef.current.textContent =
                repPhaseRef.current === 'PHASE_2_WAIT_LOWER_TO_SCORE'
                  ? `${holdTargetSec.toFixed(1)}s (ครบ!)`
                  : `${holdElapsedSecRef.current.toFixed(1)}s`;
            }
            drawLivePoseOverlayOnCanvas(poseCanvasRef.current, [], {
              targetJoint: curEx.target_joint,
              expectedPlane: curExpectedPlane,
              exerciseMeta: curEx,
              romDeg: null,
              targetRomDeg: curEx.target_rom_deg,
              holdRatio: holdPctKeep / 100,
              trunkTiltDeg: 0,
              isMultiPerson: false,
              isImpostorOrEmergency: countingLockedRef.current,
              videoWidth: v.videoWidth,
              videoHeight: v.videoHeight,
              canvasWidth: canvasW,
              canvasHeight: canvasH,
              showSkeleton: showSkeletonOverlayRef.current,
              isPrivacyMode: isPrivacyModeRef.current,
              ownerLock:
                checkIdentity &&
                !ownerFaceGuardRef.current.active &&
                multiPersonConfirmed &&
                (cachedOwnerFaceBox || cachedOwnerExtraBoxes.length > 0)
                  ? {
                    ownerName: ownerBiometricsRef.current?.fullName ?? payload.patient?.name ?? 'ผู้ป่วย',
                    faceBox: cachedOwnerFaceBox,
                    extraFaceBoxes: cachedOwnerExtraBoxes,
                    ownerFaceVerified: false,
                    faceCount: Math.max(2, cachedOwnerFaceCount),
                  }
                  : undefined,
            });
          }

          if (active) {
            rafId = requestAnimationFrame(render60FpsLoop);
          }
        };

        rafId = requestAnimationFrame(render60FpsLoop);
      } catch {
        cleanup();
        if (active) {
          setCameraError('ไม่พบกล้องหรือไม่สามารถเปิดกล้องได้');
        }
      }
    }

    void initPoseCamera();
    return () => {
      active = false;
      cleanup();
    };
  }, [
    livePoseActive,
    autoCycleDemo,
    isEmergency,
    isEdgeDirectCamera,
    setDemoDistanceM,
    setDemoHoldRemainingSec,
    setDemoPresetState,
    setDemoRomDeg,
    setDemoTrunkTiltDeg,
    setDemoValidReps,
  ]);

  const patientRevealed = Boolean(
    patient?.name && (isPoseTestMode || kiosk_state !== 'AUTH_FRAMING' || demoFaceMatched),
  );

  const activePoseTestIndex = Math.max(
    0,
    exerciseOptions.findIndex((opt) => opt.exercise_id === selectedExercise.exercise_id),
  );
  const activePoseTestSide: ExerciseSideCode =
    resolveExerciseSideFromMeta(selectedExercise, selectedExercise.target_joint, activeExpectedPlane) ??
    'RIGHT';

  const resetPoseTestProgress = (nextHoldSec: number) => {
    manualResetNonceRef.current += 1;
    completedRepsRef.current = 0;
    holdElapsedSecRef.current = 0;
    repPhaseRef.current = 'PHASE_1_HOLDING';
    loweredFrameStreakRef.current = 0;
    readyBannerUntilRef.current = 0;
    waitLowerStartedAtRef.current = 0;
    repSuccessToastRef.current = null;
    sessionPeakRomRef.current = 0;
    peakRomInSetRef.current = 0;
    currentRepHoldSamplesRef.current = [];
    completedRepAnglesRef.current = [];
    setCompletedRepAnglesDeg([]);
    setDemoValidReps(0);
    setDemoHoldRemainingSec(nextHoldSec);
    setHoldElapsedUiSec(0);
    setIsWaitLowerArmUi(false);
    setRepSuccessToastTh(null);
    setWrongFormLowerLock(null);
    if (holdProgressBarRef.current) {
      holdProgressBarRef.current.style.width = '0%';
    }
    if (holdTimerTextRef.current) {
      holdTimerTextRef.current.textContent = '0.0s';
    }
    if (liveAngleBadgeRef.current) {
      liveAngleBadgeRef.current.textContent = `0° / ${effectiveTargetRomRef.current}°`;
    }
    if (romGaugeTextRef.current) {
      romGaugeTextRef.current.textContent = '0.0°';
    }
    if (romGaugeArcRef.current) {
      romGaugeArcRef.current.style.strokeDashoffset = '150.8';
    }
  };

  const handleSelectPoseTestExercise = (exerciseId: string) => {
    const nextRx = exerciseOptions.find((opt) => opt.exercise_id === exerciseId);
    if (!nextRx) return;
    setSelectedExercise(nextRx);
    resetPoseTestProgress(nextRx.hold_sec);
  };

  const handleStepPoseTestExercise = (delta: -1 | 1) => {
    if (exerciseOptions.length === 0) return;
    const nextIdx = (activePoseTestIndex + delta + exerciseOptions.length) % exerciseOptions.length;
    const nextRx = exerciseOptions[nextIdx];
    setSelectedExercise(nextRx);
    resetPoseTestProgress(nextRx.hold_sec);
  };

  const handleSwitchPoseTestSide = (nextSide: ExerciseSideCode) => {
    const baseKey =
      selectedExercise.base_code ?? selectedExercise.catalog_exercise_id ?? selectedExercise.exercise_id;
    const nextRx = applyExerciseSideOverride(selectedExercise, nextSide);
    setTestSideOverrides((prev) => ({ ...prev, [baseKey]: nextSide }));
    setSelectedExercise(nextRx);
    resetPoseTestProgress(nextRx.hold_sec);
  };

  const handleResetPoseTestReps = () => {
    resetPoseTestProgress(selectedExercise.hold_sec);
    resetDemoSession();
  };

  const checklistItems: {
    ruleKey: FormAssessmentRuleKey;
    label: string;
    ok: boolean;
    ruleActive: boolean;
    warnText: string;
  }[] = [
      ...((selectedExercise.target_joint === 'left_shoulder' ||
        selectedExercise.target_joint === 'right_shoulder' ||
        selectedExercise.prescribed_side !== undefined)
        ? (() => {
          const checkSide = resolveExerciseSideFromMeta(
            selectedExercise,
            selectedExercise.target_joint,
            activeExpectedPlane,
          );
          if (selectedExercise.target_joint === 'spine' && !checkSide) return [];
          return [
            {
              ruleKey: 'limb' as const,
              label:
                checkSide === 'BOTH'
                  ? 'ยกพร้อมกันทั้ง 2 ข้าง (ซ้าย + ขวา)'
                  : checkSide === 'LEFT'
                    ? 'ยกเฉพาะแขนซ้ายตามท่าที่กำหนด'
                    : 'ยกเฉพาะแขนขวาตามท่าที่กำหนด',
              ok: !wrongLimbAlert && !isEmergency,
              ruleActive: isFormRuleActive(formRules, 'limb'),
              warnText:
                checkSide === 'BOTH'
                  ? 'กรุณายกพร้อมกันทั้ง 2 ข้าง'
                  : checkSide === 'LEFT'
                    ? 'กรุณายกแขนซ้าย'
                    : 'กรุณายกแขนขวา',
            },
            ...(activeExpectedPlane === 'flexion' || activeExpectedPlane === 'abduction'
              ? [
                {
                  ruleKey: 'plane' as const,
                  label:
                    activeExpectedPlane === 'flexion'
                      ? 'ทิศทางถูกต้อง (ยกแขนไปด้านหน้าเท่านั้น)'
                      : 'ทิศทางถูกต้อง (กางแขนออกด้านข้างเท่านั้น)',
                  ok: !wrongPlaneAlert && !isEmergency,
                  ruleActive: isFormRuleActive(formRules, 'plane'),
                  warnText:
                    activeExpectedPlane === 'flexion' ? 'ห้ามกางด้านข้าง' : 'ห้ามยกด้านหน้า',
                },
              ]
              : []),
          ];
        })()
        : []),
      {
        ruleKey: 'trunk',
        label: 'ลำตัวตั้งตรง ไม่เอียงชดเชย',
        ok: !trunkLeanAlert && !isEmergency,
        ruleActive: isFormRuleActive(formRules, 'trunk'),
        warnText: 'เอียงลำตัว',
      },
      {
        ruleKey: 'posture',
        label: 'ผ่อนหัวไหล่ ไม่ยักไหล่ขึ้น',
        ok: !shoulderHikeAlert && !isEmergency,
        ruleActive: isFormRuleActive(formRules, 'posture'),
        warnText: 'ยักไหล่',
      },
      {
        ruleKey: 'velocity',
        label: 'ความเร็วเคลื่อนไหวสม่ำเสมอ',
        ok: !tooFastAlert && !isEmergency,
        ruleActive: isFormRuleActive(formRules, 'velocity'),
        warnText: 'เร็วเกินไป',
      },
      {
        ruleKey: 'identity',
        label: 'ยืนยันตัวตนคนไข้ตัวจริง (1 คนในเฟรม)',
        ok:
          !isFormRuleActive(formRules, 'identity') ||
          (canExerciseByOwnerGuard &&
            kiosk_state !== 'PAUSED_MULTI_PERSON' &&
            kiosk_state !== 'PAUSED_IMPOSTOR' &&
            payload.identity_guard?.is_counting_allowed !== false &&
            !isEmergency),
        ruleActive: isFormRuleActive(formRules, 'identity'),
        warnText:
          effectiveOwnerIdentityStatus === 'UNAUTHORIZED_PERSON' ||
          kiosk_state === 'PAUSED_IMPOSTOR' ||
          payload.identity_guard?.status === 'IMPOSTOR'
            ? 'บุคคลอื่น'
            : effectiveOwnerIdentityStatus === 'NO_OWNER_FACE'
              ? 'ไม่พบใบหน้า'
              : 'พบหลายคน',
      },
    ];
  const hasDisabledFormRule =
    !formRules.enabled || checklistItems.some((item) => !item.ruleActive);

  const isOnlineReady =
    (!isDemoMode || (livePoseActive && !autoCycleDemo && !cameraError)) &&
    (connectionStatus === 'connected' || livePoseActive);
  const displayedDistanceM =
    !isDemoMode && isEdgeDirectCamera
      ? (payload.calibration?.estimated_distance_m ?? 0)
      : demoDistanceM;
  const distanceLabel =
    displayedDistanceM > 0
      ? `${displayedDistanceM.toFixed(1)} ม.${displayedDistanceM >= 1.4 && displayedDistanceM <= 2.6 ? ' (เหมาะสม)' : ''}`
      : 'รอจับระยะ...';
  const currentUiSide =
    resolveExerciseSideFromMeta(
      selectedExercise,
      selectedExercise.target_joint,
      activeExpectedPlane,
    ) ?? activePoseTestSide;
  const targetSideLabel =
    currentUiSide === 'BOTH'
      ? 'ทั้งสองข้าง (Both)'
      : currentUiSide === 'LEFT'
        ? 'ซ้าย (Left)'
        : 'ขวา (Right)';
  const activeRom = Math.max(0, telemetry_analysis.current_rom_deg);
  const holdTargetSec = Math.min(1.5, Math.max(0.5, selectedExercise.hold_sec || 1.5));
  const liveHoldElapsed = isWaitLowerArmUi
    ? holdTargetSec
    : holdElapsedUiSec > 0
      ? holdElapsedUiSec
      : Math.max(0, holdTargetSec - rep_counter.hold_remaining_sec);
  const holdPct =
    isWaitLowerArmUi || kiosk_state === 'REP_COMPLETED' || kiosk_state === 'SET_FINISHED'
      ? 100
      : Math.max(0, Math.min(100, (liveHoldElapsed / holdTargetSec) * 100));
  const romPct =
    effectiveTargetRomDeg > 0
      ? Math.min(100, Math.max(0, Math.round((activeRom / effectiveTargetRomDeg) * 100)))
      : Math.min(100, Math.max(0, Math.round(telemetry_analysis.rom_completion_pct)));
  const postureSpec = resolveExercisePostureSpec(selectedExercise, 'th');
  const coreChecklistItems = [
    {
      ruleKey: 'trunk' as const,
      displayLabel: 'ลำตัวตั้งตรง ไม่เอียง',
      baseItem: checklistItems.find((item) => item.ruleKey === 'trunk'),
    },
    {
      ruleKey: 'posture' as const,
      displayLabel: 'ผ่อนหัวไหล่ ไม่ยกเกร็ง',
      baseItem: checklistItems.find((item) => item.ruleKey === 'posture'),
    },
    {
      ruleKey: 'identity' as const,
      displayLabel: 'ยืนยันตัวตนคนไข้ (1 คนในเฟรม)',
      baseItem: checklistItems.find((item) => item.ruleKey === 'identity'),
    },
  ].filter(
    (entry): entry is {
      ruleKey: 'trunk' | 'posture' | 'identity';
      displayLabel: string;
      baseItem: (typeof checklistItems)[number];
    } => Boolean(entry.baseItem),
  );
  const rawVoiceTextTh =
    effectiveOwnerIdentityStatus === 'UNAUTHORIZED_PERSON'
      ? OWNER_GUARD_UNAUTHORIZED_TTS_TH
      : wrongFormLowerLock?.locked
        ? WRONG_FORM_LOWER_HANDS_TTS_TH
        : rehabSafetyAlert?.messageTh ?? telemetry_analysis.safety_guard_banner_th ?? tts_voice_th;
  const cleanSpeechText = sanitizeSpeechText(rawVoiceTextTh);
  const displayedVoiceSubtitle =
    rehabBriefingPhase === 'SPEAKING_BRIEFING'
      ? activeExerciseBriefing.spokenText
      : rehabBriefingPhase === 'COUNTDOWN'
        ? zone5VoiceLang === 'en'
          ? `Get ready... starting in ${briefingCountdownSec}s`
          : zone5VoiceLang === 'zh'
            ? `准备开始... ${briefingCountdownSec} 秒后开始训练`
            : `เตรียมตัวให้พร้อม เริ่มฝึกได้ในอีก ${briefingCountdownSec} วินาที...`
        : sanitizeSpeechText(translateVoiceCoachText(cleanSpeechText, zone5VoiceLang));
  const ownerDisplayName =
    ownerBiometricsProp?.fullName || patient?.name || patientProp?.name || 'ผู้ป่วย';
  const ownerDisplayHn =
    ownerBiometricsProp?.hn || patient?.hn || patientProp?.hn || '';
  const mirroredOwnerFaceBox = useMemo(() => {
    if (!ownerFaceGuard.active || !ownerFaceGuard.trackedRawBox) return null;
    const vidEl = videoRef.current;
    const vidW = vidEl?.videoWidth || 640;
    const vidH = vidEl?.videoHeight || 360;
    const contW = vidEl?.clientWidth || canvasSizeRef.current.w || 640;
    const contH = vidEl?.clientHeight || canvasSizeRef.current.h || 360;
    return projectRawFaceBoxToMirroredCover(
      ownerFaceGuard.trackedRawBox,
      vidW,
      vidH,
      contW,
      contH,
    );
  }, [ownerFaceGuard.active, ownerFaceGuard.trackedRawBox]);
  const [repBurstKey, setRepBurstKey] = useState(0);
  const prevValidRepsRef = useRef<number>(rep_counter.valid_reps);
  const prevEmergencyRef = useRef<boolean>(isEmergency);
  const liveCompletedRepSummary = useMemo(
    () =>
      summarizeCompletedRepRomMetrics({
        repAnglesDeg: completedRepAnglesDeg,
        targetRomDeg: effectiveTargetRomDeg,
        targetReps: selectedExercise.target_reps,
      }),
    [completedRepAnglesDeg, effectiveTargetRomDeg, selectedExercise.target_reps],
  );
  const displayedAchievedRomDeg =
    liveCompletedRepSummary.completedReps > 0
      ? liveCompletedRepSummary.avgRomDeg
      : Number(Math.max(peakRomInSetRef.current, sessionPeakRomRef.current, !isRepCelebration ? activeRom : 0).toFixed(1));

  if (!exercisePrepLocked && !isRepCelebration && activeRom > peakRomInSetRef.current) {
    peakRomInSetRef.current = activeRom;
  }
  useEffect(() => {
    const prev = prevValidRepsRef.current;
    prevValidRepsRef.current = rep_counter.valid_reps;
    if (rep_counter.valid_reps > prev) {
      setRepBurstKey((k) => k + 1);
      if (rep_counter.valid_reps >= selectedExercise.target_reps) {
        playGameSfx('victory', { muted: voiceMuted });
      } else if (rep_counter.valid_reps >= 2) {
        playGameSfx('combo', { comboCount: rep_counter.valid_reps, muted: voiceMuted });
      } else {
        playGameSfx('rep', { muted: voiceMuted });
      }
    }
  }, [
    rep_counter.valid_reps,
    selectedExercise.target_reps,
    voiceMuted,
  ]);

  useEffect(() => {
    const prevEmerg = prevEmergencyRef.current;
    prevEmergencyRef.current = isEmergency;
    if (isEmergency && !prevEmerg) {
      triggerCaregiverAlert({
        kind: 'SAFETY_ALERT',
        titleTh: 'แจ้งเตือนหยุดพักฉุกเฉิน (Safety Guard)',
        bodyTh: `ระบบตรวจพบความเสี่ยงเสียสมดุลหรือผู้สูงอายุกดหยุดฉุกเฉินระหว่างท่า ${selectedExercise.name_th} กรุณาเข้าตรวจสอบทันที`,
        patientName: ownerDisplayName,
        metricBadgeTh: 'EMERGENCY',
      });
    }
  }, [isEmergency, selectedExercise.name_th, ownerDisplayName]);

  const activeJointModeUi = classifyExerciseJointMode(selectedExercise);
  const isSelectedRotationEx =
    activeJointModeUi === 'forearm_turn' ||
    activeJointModeUi === 'shoulder_rotation' ||
    activeJointModeUi === 'shoulder_shrug';
  const minCountRomDeg = Math.round(
    resolveRehabCountMinRomDeg(effectiveTargetRomDeg, {
      isKneeFlex: selectedExercise.target_joint.includes('knee') && effectiveTargetRomDeg < 140,
      isRotation: isSelectedRotationEx,
    }),
  );

  const ownerMascotPose: 'explaining' | 'encouraging' | 'speaking' | 'celebrating' =
    effectiveOwnerIdentityStatus === 'UNAUTHORIZED_PERSON'
      ? 'explaining'
      : isRepCelebration || allExercisesCompleted
        ? 'celebrating'
        : isHoldPhase
          ? 'encouraging'
          : 'speaking';
  const handleSwitchAccountAction = () => {
    if (onSwitchAccount) {
      onSwitchAccount();
      return;
    }
    if (onBackToAdminPortal) {
      onBackToAdminPortal();
      return;
    }
    onOpenStaffPortal?.();
  };

  const elderlyLimbCue = resolveElderlyLimbCueTh(selectedExercise, currentUiSide);

  return (
    <div
      className={`arcade-arena-bg ${
        embeddedInViewport
          ? 'flex-1 min-h-0 h-full max-h-full'
          : 'h-[100dvh] max-h-[100dvh]'
      } w-full overflow-hidden text-white flex flex-col justify-between p-2 md:p-2.5 gap-1.5 md:gap-2 select-none`}
    >
      {/* ZONE 1: Cosmic Arcade Command Header & Controls */}
      <header
        data-testid={isPoseTestMode ? 'pose-test-switcher-bar' : undefined}
        className="arcade-glass-panel relative overflow-hidden shrink-0 rounded-2xl px-3.5 py-2 flex flex-col gap-2"
      >
        <div className="arcade-energy-rail absolute inset-x-0 top-0 h-1" aria-hidden="true" />
        {/* Row 1: Brand, Status Pill, Quick Reset, Return/Navigation */}
        <div className="flex items-center justify-between gap-2.5 flex-nowrap">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="rounded-xl bg-cyan-500/20 p-0.5 ring-2 ring-cyan-300/60 shadow-[0_0_14px_rgba(34,211,238,0.4)] shrink-0">
              <DrTechCareLogo variant="icon" className="h-8 w-8" />
            </div>
            <div className="flex items-baseline gap-2.5 min-w-0 truncate">
              <h1 className="font-display arcade-title-glow font-black text-white text-base sm:text-lg md:text-xl truncate">
                หมอเทค Dr.Tech.Care • {isPoseTestMode ? 'โหมดทดสอบท่าทาง' : 'Smart Rehab Kiosk'}
              </h1>
              {patientRevealed && patient && (
                <span className={isPoseTestMode ? 'sr-only' : 'hidden sm:inline text-sm md:text-base font-extrabold text-cyan-300 truncate'}>
                  {patient.name} ({patient.hn || patient.id})
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div
              aria-label={
                isOnlineReady
                  ? 'ออนไลน์ (ระบบกล้องพร้อม)'
                  : isDemoMode
                    ? 'โหมดจำลอง'
                    : 'พักกล้องชั่วคราว'
              }
              className={`inline-flex items-center gap-1.5 rounded-full border-2 px-3 py-1 font-extrabold text-xs sm:text-sm md:text-base whitespace-nowrap ${
                isOnlineReady
                  ? 'bg-emerald-500/20 border-emerald-400/70 text-emerald-200 shadow-[0_0_14px_-4px_rgba(52,211,153,0.55)]'
                  : 'bg-amber-500/20 border-amber-400/70 text-amber-200'
              }`}
            >
              <span
                className={`inline-block w-2.5 h-2.5 rounded-full shrink-0 ${
                  isOnlineReady ? 'bg-emerald-400 animate-status-halo shadow-[0_0_8px_#34d399]' : 'bg-amber-400'
                }`}
              />
              <span>{isOnlineReady ? 'ออนไลน์' : isDemoMode ? 'จำลอง' : 'พักกล้อง'}</span>
            </div>

            <button
              type="button"
              onClick={() => {
                peakRomInSetRef.current = 0;
                resetPoseTestProgress(selectedExercise.hold_sec);
                resetDemoSession();
                setBriefingReplayNonce((n) => n + 1);
              }}
              className="btn-arcade-glass inline-flex items-center gap-1.5 font-extrabold text-xs sm:text-sm md:text-base px-3 py-1.5 rounded-xl cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-4 h-4 shrink-0 text-cyan-300" />
              <span>รีเซ็ต (0/{selectedExercise.target_reps})</span>
            </button>

            {!isPoseTestMode && onBackToOverview && (
              <button
                type="button"
                onClick={onBackToOverview}
                className="btn-arcade-glass hidden sm:inline-flex items-center gap-1.5 font-extrabold text-xs sm:text-sm md:text-base px-3 py-1.5 rounded-xl cursor-pointer whitespace-nowrap"
              >
                <ArrowLeft className="w-4 h-4 shrink-0 text-cyan-300" />
                <span>รายการวันนี้</span>
              </button>
            )}

            {!isPoseTestMode && onSkipToMinigame && (
              <button
                type="button"
                onClick={onSkipToMinigame}
                className="btn-arcade-violet hidden md:inline-flex items-center gap-1.5 font-black text-xs sm:text-sm md:text-base px-3 py-1.5 rounded-xl cursor-pointer whitespace-nowrap"
              >
                <Gamepad2 className="w-4 h-4 shrink-0" />
                <span>มินิเกม</span>
              </button>
            )}

            {!isPoseTestMode && (
              <button
                type="button"
                data-testid="rehab-header-emergency-stop-btn"
                onClick={() => handleEmergencyStopClick()}
                className="btn-arcade-rose inline-flex items-center gap-1.5 font-black text-xs sm:text-sm md:text-base px-4 py-1.5 rounded-xl cursor-pointer whitespace-nowrap"
              >
                <AlertOctagon className="w-4 h-4 shrink-0" />
                <span>หยุดฉุกเฉิน</span>
              </button>
            )}

            {onBackToAdminPortal ? (
              <button
                type="button"
                onClick={onBackToAdminPortal}
                className="btn-arcade-cyan inline-flex items-center gap-1.5 font-black text-xs sm:text-sm md:text-base px-3.5 py-1.5 rounded-xl cursor-pointer whitespace-nowrap"
              >
                <ArrowLeft className="w-4 h-4 shrink-0" />
                <span>กลับหน้า Admin Portal</span>
              </button>
            ) : onSwitchAccount ? (
              <button
                type="button"
                onClick={onSwitchAccount}
                className="btn-arcade-cyan inline-flex items-center gap-1.5 font-black text-xs sm:text-sm md:text-base px-3.5 py-1.5 rounded-xl cursor-pointer whitespace-nowrap"
              >
                <ArrowLeft className="w-4 h-4 shrink-0" />
                <span>ออกจากระบบ</span>
              </button>
            ) : onOpenStaffPortal ? (
              <button
                type="button"
                onClick={onOpenStaffPortal}
                className="btn-arcade-cyan inline-flex items-center gap-1.5 font-black text-xs sm:text-sm md:text-base px-3.5 py-1.5 rounded-xl cursor-pointer whitespace-nowrap"
              >
                <ArrowLeft className="w-4 h-4 shrink-0" />
                <span>กลับหน้า Admin Portal</span>
              </button>
            ) : null}
          </div>
        </div>

        {/* Row 2: Exercise Dropdown (1-15) + Prev/Next Buttons + Left/Right/Both Side Pills */}
        <div className="flex items-center justify-between gap-2 flex-wrap md:flex-nowrap">
          <label htmlFor="pose-test-exercise-select" className="sr-only">
            เลือกท่าที่จะทดลอง 1–{exerciseOptions.length}
          </label>
          <select
            id="pose-test-exercise-select"
            aria-label={`เลือกท่าที่จะทดลอง 1–${exerciseOptions.length}`}
            value={selectedExercise.exercise_id}
            onChange={(e) => {
              if (isPoseTestMode) {
                handleSelectPoseTestExercise(e.target.value);
              } else {
                const nextRx = exerciseOptions.find((opt) => opt.exercise_id === e.target.value);
                if (nextRx) setSelectedExercise(nextRx);
              }
            }}
            className="flex-1 min-w-[200px] bg-slate-950/85 border-2 border-cyan-400/50 text-white font-black text-sm sm:text-base md:text-lg rounded-xl px-3.5 py-1.5 focus:border-emerald-400 focus:outline-none cursor-pointer"
          >
            {exerciseOptions.map((opt, idx) => (
              <option key={opt.exercise_id} value={opt.exercise_id} className="bg-slate-900 text-white">
                {completedIds.includes(opt.exercise_id) && !isPoseTestMode ? '[ครบ]' : `${idx + 1}.`} {opt.name_th}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => {
              if (isPoseTestMode) {
                handleStepPoseTestExercise(-1);
              } else if (exerciseOptions.length > 0) {
                const prevIdx = (currentExerciseIndex - 1 + exerciseOptions.length) % exerciseOptions.length;
                setSelectedExercise(exerciseOptions[prevIdx]);
              }
            }}
            className="btn-arcade-glass inline-flex items-center gap-1.5 font-black text-xs sm:text-sm md:text-base px-3.5 py-1.5 rounded-xl shrink-0 cursor-pointer whitespace-nowrap"
          >
            <SkipBack className="w-4 h-4 shrink-0 text-cyan-300" />
            <span>ก่อนหน้า</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (isPoseTestMode) {
                handleStepPoseTestExercise(1);
              } else if (exerciseOptions.length > 0) {
                const nextIdx = (currentExerciseIndex + 1) % exerciseOptions.length;
                setSelectedExercise(exerciseOptions[nextIdx]);
              }
            }}
            className="btn-arcade-glass inline-flex items-center gap-1.5 font-black text-xs sm:text-sm md:text-base px-3.5 py-1.5 rounded-xl shrink-0 cursor-pointer whitespace-nowrap"
          >
            <span>ถัดไป</span>
            <SkipForward className="w-4 h-4 shrink-0 text-cyan-300" />
          </button>

          {isPoseTestMode ? (
            <div
              className="flex items-center gap-1.5 shrink-0"
              role="group"
              aria-label="เลือกข้างที่ต้องการทดสอบ"
            >
              {(
                [
                  { code: 'LEFT' as const, label: 'ซ้าย (L)' },
                  { code: 'RIGHT' as const, label: 'ขวา (R)' },
                  { code: 'BOTH' as const, label: 'ทั้งสองข้าง (Both)' },
                ] as const
              ).map((pill) => {
                const isActive = activePoseTestSide === pill.code;
                return (
                  <button
                    key={pill.code}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => handleSwitchPoseTestSide(pill.code)}
                    className={`cursor-pointer whitespace-nowrap rounded-xl ${
                      isActive
                        ? 'btn-arcade-emerald font-black text-xs sm:text-sm md:text-base px-4 py-1.5'
                        : 'btn-arcade-glass font-extrabold text-xs sm:text-sm md:text-base px-3.5 py-1.5'
                    }`}
                  >
                    {pill.label}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="bg-emerald-500/25 border-2 border-emerald-400/70 text-emerald-200 font-black text-xs sm:text-sm md:text-base px-4 py-1.5 rounded-xl shadow-[0_0_16px_-4px_rgba(52,211,153,0.5)] whitespace-nowrap">
                {targetSideLabel}
              </span>
              {nextUncompletedExercise && (
                <button
                  type="button"
                  onClick={() => {
                    markCurrentExerciseCompleted();
                    setSelectedExercise(nextUncompletedExercise);
                  }}
                  className="btn-arcade-cyan inline-flex items-center gap-1.5 font-black text-xs sm:text-sm md:text-base px-3.5 py-1.5 rounded-xl cursor-pointer whitespace-nowrap"
                >
                  <span>ไปท่าถัดไป</span>
                  <ArrowRight className="w-4 h-4 shrink-0" />
                </button>
              )}
              {!nextUncompletedExercise && onAllExercisesCompleted && (
                <button
                  type="button"
                  onClick={() => {
                    markCurrentExerciseCompleted();
                    onAllExercisesCompleted();
                  }}
                  className="btn-arcade-emerald inline-flex items-center gap-1.5 font-extrabold text-xs md:text-sm px-3 py-1.5 rounded-xl cursor-pointer whitespace-nowrap"
                >
                  <Gamepad2 className="w-3.5 h-3.5 shrink-0" />
                  <span>เข้าสู่มินิเกม</span>
                  <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                </button>
              )}
            </div>
          )}
        </div>
      </header>

      {/* Camera Hardware Alert Banner (only shown if local camera access fails) */}
      {!isDemoMode && !isEdgeDirectCamera && cameraError && (
        <div
          role="alert"
          className="shrink-0 flex items-center justify-between gap-2 rounded-xl border-2 border-rose-400/80 bg-rose-950/90 px-3 py-1.5 text-rose-100 shadow-md animate-toast-in animate-gentle-shake"
        >
          <div className="flex min-w-0 items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
            <p className="text-xs md:text-sm font-extrabold truncate">
              ไม่สามารถเปิดกล้องเว็บแคมได้: {cameraError}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setCameraError(null);
              setLivePoseActive(false);
              window.setTimeout(() => setLivePoseActive(true), 120);
            }}
            className="btn-arcade-rose inline-flex items-center gap-1 rounded-lg px-3 py-1 text-xs font-extrabold shrink-0 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>ลองเปิดกล้องใหม่</span>
          </button>
        </div>
      )}

      {allExercisesCompleted && onAllExercisesCompleted && (
        <div className="relative shrink-0 flex items-center justify-between gap-2 rounded-xl border-2 border-emerald-400/80 bg-gradient-to-r from-emerald-950/90 via-teal-950/90 to-cyan-950/90 px-3.5 py-2 shadow-[0_0_24px_-6px_rgba(52,211,153,0.55)] animate-toast-in">
          <GameCelebrationBurst triggerKey={`all-done-${completedIds.length}`} variant="victory" />
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-400" />
            <p className="font-display text-xs md:text-base font-black text-emerald-100 truncate">
              ทำท่ากายภาพครบทั้งหมด {exerciseOptions.length} ท่าแล้ว! ยอดเยี่ยมมาก
            </p>
          </div>
          <button
            type="button"
            onClick={onAllExercisesCompleted}
            className="btn-arcade-gold btn-primary-sheen btn-game-3d-emerald inline-flex items-center gap-1.5 rounded-xl px-4 py-1.5 text-xs sm:text-sm font-black shrink-0 cursor-pointer"
          >
            <Gamepad2 className="h-4 w-4" />
            <span>เข้าสู่มินิเกม</span>
            <ArrowRight className="h-4 w-4 shrink-0" />
          </button>
        </div>
      )}

      {/* ZONE 2: Giant Full-Width Holographic Battle Viewport (Takes 100% of remaining 100dvh vertical space) */}
      <section
        aria-label="หน้าจอกล้องวิเคราะห์ท่าทางสด"
        className="flex-1 min-h-0 relative w-full rounded-2xl overflow-hidden border-[3px] border-cyan-400/75 bg-slate-950 shadow-[0_0_36px_-10px_rgba(34,211,238,0.5)] [&>div]:!aspect-auto [&>div]:!h-full [&>div]:!w-full [&>div]:!min-h-0 [&>div]:!rounded-none [&>div]:!border-0 [&>div]:!bg-transparent [&>div]:!shadow-none [&>div>div:nth-child(2)]:hidden"
      >
        <ArcadeCornerBrackets tone={wrongFormLowerLock?.locked ? 'rose' : 'cyan'} size="lg" />
        <SkeletonCanvas
          payload={payload}
          exercise={selectedExercise}
          isDemoMode={isDemoMode}
          distanceM={
            !isDemoMode && isEdgeDirectCamera
              ? (payload.calibration?.estimated_distance_m ?? 0)
              : demoDistanceM
          }
          trunkTiltDeg={
            !isDemoMode && isEdgeDirectCamera
              ? (payload.telemetry_analysis?.trunk_tilt_deg ?? 0)
              : demoTrunkTiltDeg
          }
          hasLiveCamera={!isEdgeDirectCamera && livePoseActive && !cameraError}
          isPrivacyMode={isPrivacyMode}
          showSkeletonOverlay={showSkeletonOverlay}
          framingHintTh={liveFramingHintTh}
          liveVideoOverlay={
            !isEdgeDirectCamera && livePoseActive && !cameraError ? (
              <div
                ref={videoContainerRef}
                className={`relative h-full w-full overflow-hidden ${isPrivacyMode ? 'bg-[#050811]' : 'bg-emerald-950'
                  }`}
              >
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className={`w-full h-full object-cover scale-x-[-1] transition-opacity duration-200 ${isPrivacyMode ? 'opacity-0' : 'opacity-100'
                    }`}
                />
                <canvas
                  ref={poseCanvasRef}
                  aria-label="Live Pose Skeleton & Angle Overlay"
                  className="pointer-events-none absolute inset-0 w-full h-full"
                />
                {ownerFaceGuard.active && mirroredOwnerFaceBox && !isPrivacyMode && (
                  <div
                    data-testid="owner-face-tracking-box"
                    data-identity-status={effectiveOwnerIdentityStatus}
                    style={{
                      left: `${mirroredOwnerFaceBox.leftPct}%`,
                      top: `${mirroredOwnerFaceBox.topPct}%`,
                      width: `${mirroredOwnerFaceBox.widthPct}%`,
                      height: `${mirroredOwnerFaceBox.heightPct}%`,
                    }}
                    className={`pointer-events-none absolute z-20 rounded-2xl border-[3px] transition-all duration-150 ${
                      effectiveOwnerIdentityStatus === 'UNAUTHORIZED_PERSON'
                        ? 'border-red-600 bg-red-500/10 shadow-[0_0_0_2px_rgba(220,38,38,0.35)]'
                        : 'border-emerald-500 bg-emerald-500/5 shadow-[0_0_0_2px_rgba(16,185,129,0.28)]'
                    }`}
                  >
                    <div
                      className={`absolute -top-7 left-0 max-w-[320px] truncate rounded-full px-2.5 py-0.5 text-[11px] md:text-xs font-extrabold text-white shadow-md whitespace-nowrap ${
                        effectiveOwnerIdentityStatus === 'UNAUTHORIZED_PERSON'
                          ? 'bg-red-600'
                          : 'bg-emerald-600/95'
                      }`}
                    >
                      {effectiveOwnerIdentityStatus === 'UNAUTHORIZED_PERSON'
                        ? `ตรวจพบบุคคลอื่น (ไม่ใช่ ${ownerDisplayName})`
                        : ownerFaceGuard.occlusionShieldActive
                          ? `เจ้าของบัญชี: ${ownerDisplayName} • Rust Shield (${Math.round(ownerFaceGuard.similarity * 100)}%)`
                          : `เจ้าของบัญชี: ${ownerDisplayName} • ยืนยันตัวตนแล้ว (${Math.round(ownerFaceGuard.similarity * 100)}%)`}
                    </div>
                  </div>
                )}
              </div>
            ) : undefined
          }
        >
          {kiosk_state === 'AUTH_FRAMING' && (
            <FaceScanOverlay
              verified={demoFaceMatched || Boolean(patient?.id)}
              streakFrames={demoStreakFrames}
              requiredFrames={5}
              distanceM={demoDistanceM}
              patientName={patient?.name}
            />
          )}

          {!isEmergency && effectiveOwnerIdentityStatus === 'NO_OWNER_FACE' && ownerFaceGuard.active && (
            <div
              role="status"
              data-testid="owner-guard-no-face-pill"
              className="pointer-events-none absolute top-14 left-1/2 -translate-x-1/2 z-30 max-w-[92%] rounded-full border-2 border-sky-200 bg-blue-700/95 px-4 py-1.5 text-center text-xs md:text-sm font-extrabold text-white shadow-lg animate-toast-in"
            >
              กรุณาให้ใบหน้าของคุณ {ownerDisplayName} อยู่ในกรอบกล้องเพื่อทำกายภาพต่อ
            </div>
          )}

          {!isEmergency && effectiveOwnerIdentityStatus === 'UNAUTHORIZED_PERSON' && (
            <div
              role="alert"
              data-testid="owner-guard-unauthorized-overlay"
              className="absolute inset-0 z-30 flex items-center justify-center bg-slate-950/75 p-4"
            >
              <div className="w-full max-w-lg rounded-3xl border-[3px] border-red-600 bg-white/98 p-5 text-center shadow-2xl animate-popup-spring">
                <div className="flex items-center justify-center gap-3">
                  <DrTechCareMascot
                    pose="explaining"
                    isSpeaking={false}
                    size="sm"
                  />
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-red-100 text-red-600 border border-red-200">
                    <AlertTriangle className="h-7 w-7" />
                  </div>
                </div>
                <h2 className="mt-2.5 text-lg md:text-xl font-black text-red-700">
                  ระงับการฝึกชั่วคราว: ตรวจพบบุคคลอื่นหน้ากล้อง
                </h2>
                <p className="mt-1.5 text-sm md:text-base font-bold text-slate-800">
                  ต้องเป็นคุณ {ownerDisplayName}
                  {ownerDisplayHn ? ` (${ownerDisplayHn})` : ''} เจ้าของบัญชีเท่านั้นจึงจะกายภาพได้
                </p>
                <p className="mt-1 text-xs font-semibold text-slate-500">
                  ระบบหยุดนับรอบและหยุดบันทึกมุม ROM ชั่วคราว และจะฝึกต่อให้อัตโนมัติทันทีที่เจ้าของบัญชีกลับมาหน้ากล้อง
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    data-testid="owner-guard-switch-account-btn"
                    onClick={handleSwitchAccountAction}
                    className="btn-tactile inline-flex items-center gap-2 rounded-xl bg-red-600 px-5 py-2.5 text-sm font-extrabold text-white shadow-md hover:bg-red-700 cursor-pointer"
                  >
                    <RotateCcw className="h-4 w-4 shrink-0" />
                    <span>สลับบัญชี / สแกนใบหน้าใหม่</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {isEmergency && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-rose-950/92 p-4 text-center text-white"
            >
              <AlertOctagon className="h-14 w-14 text-rose-400" />
              <h2 className="mt-2 text-2xl font-extrabold">หยุดพักฉุกเฉิน (EMERGENCY HALT)</h2>
              <p className="mt-1 max-w-md text-sm font-extrabold text-rose-100">
                {rehabSafetyAlert?.type === 'emergency'
                  ? rehabSafetyAlert.messageTh
                  : telemetry_analysis.safety_guard_banner_th ||
                  'ตรวจพบการเสียสมดุล กรุณานั่งพักและจับราวจับ • ระบบแจ้งเตือนเจ้าหน้าที่แล้ว'}
              </p>
              <button
                type="button"
                onClick={() => {
                  setRehabSafetyAlert(null);
                  setFatigueRestSec(0);
                  resetPoseTestProgress(selectedExercise.hold_sec);
                  resetDemoSession();
                  if (isDemoMode) {
                    toggleDemoMode(false);
                  }
                }}
                className="mt-4 inline-flex items-center gap-2 rounded-xl bg-white px-5 py-2 text-sm font-bold text-rose-700 shadow-lg hover:bg-rose-50 cursor-pointer"
              >
                <RotateCcw className="h-4 w-4" />
                รีเซ็ตสถานะเพื่อฝึกต่อ
              </button>
            </motion.div>
          )}

          {!isEmergency &&
            effectiveOwnerIdentityStatus !== 'UNAUTHORIZED_PERSON' &&
            !isMultiPersonState &&
            !exercisePrepLocked &&
            Boolean(wrongFormLowerLock?.locked) && (
              <div
                role="alert"
                data-testid="wrong-form-lower-hands-overlay"
                className="pointer-events-none absolute inset-x-4 top-1/2 -translate-y-1/2 z-25 flex justify-center"
              >
                <div className="w-full max-w-lg rounded-3xl border-[3px] border-rose-600 bg-white/95 px-6 py-4 text-center shadow-2xl">
                  <div className="inline-flex items-center gap-1.5 rounded-full bg-rose-600 px-3.5 py-1 text-xs sm:text-sm font-black text-white shadow-xs">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>ทำท่าไม่ถูกต้อง</span>
                  </div>
                  <h3 className="mt-2.5 text-xl sm:text-2xl font-black text-rose-700 leading-snug">
                    {WRONG_FORM_LOWER_HANDS_TITLE_TH}
                  </h3>
                  {wrongFormLowerLock?.detailTh && (
                    <p className="mt-1 text-sm sm:text-base font-bold text-slate-800">
                      {wrongFormLowerLock.detailTh}
                    </p>
                  )}
                  <div className="mt-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs sm:text-sm font-extrabold text-rose-800">
                    {WRONG_FORM_LOWER_HANDS_SUBTITLE_TH}
                  </div>
                </div>
              </div>
            )}

          {/* Top-Left Compact Standing Distance Badge + Rust ByteTrack Bystander Shield */}
          <div className="pointer-events-none absolute top-3.5 left-3.5 z-20 flex flex-col items-start gap-1.5">
            <div className="inline-flex items-center gap-1.5 bg-slate-950/88 border-2 border-emerald-400/80 text-emerald-200 font-extrabold text-xs sm:text-sm px-3 py-1 rounded-full shadow-[0_0_16px_rgba(52,211,153,0.4)] backdrop-blur-md">
              <Ruler className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>{distanceLabel}</span>
            </div>
            {!isEmergency &&
              effectiveOwnerIdentityStatus !== 'UNAUTHORIZED_PERSON' &&
              byteTrackShieldStatus && (
                <div
                  role="status"
                  data-testid="rust-bytetrack-bystander-shield"
                  className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300/80 bg-emerald-950/88 px-3 py-1 text-[11px] sm:text-xs font-extrabold text-emerald-100 shadow-lg backdrop-blur-sm"
                >
                  <Shield className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  <span>
                    {byteTrackShieldStatus.isCoasting
                      ? `Rust ByteTrack: รอคนไข้ผ่านสิ่งกีดขวาง (ตัดคนเดินผ่าน ${byteTrackShieldStatus.bystandersIgnored} คน)`
                      : `Rust ByteTrack ล็อกตัวคนไข้ • ตัดคนเดินผ่าน ${byteTrackShieldStatus.bystandersIgnored} คน`}
                  </span>
                </div>
              )}
            {!isEmergency &&
              effectiveOwnerIdentityStatus !== 'UNAUTHORIZED_PERSON' &&
              passiveClinicalMotionCue && (
                <div
                  role="status"
                  data-testid="rust-clinical-motion-cue"
                  className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/80 bg-slate-950/88 px-3 py-1 text-[11px] sm:text-xs font-extrabold text-amber-200 shadow-lg backdrop-blur-sm max-w-[340px]"
                >
                  <Activity className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                  <span className="truncate">{passiveClinicalMotionCue.labelTh}</span>
                </div>
              )}
          </div>

          <ClinicalAiTelemetryHud
            visible={aiProHudOpen}
            onClose={() => setAiProHudOpen(false)}
            exerciseNameTh={selectedExercise.name_th}
            targetRomDeg={effectiveTargetRomDeg}
            currentRomDeg={activeRom}
            kinematics={liveAiHudSnap.kinematics}
            rotationEval={liveAiHudSnap.rotationEval}
            rustClinical={liveAiHudSnap.rustClinical}
            distanceM={displayedDistanceM}
            wrongSideRaised={wrongLimbAlert}
            wrongPlaneRaised={wrongPlaneAlert}
            trunkTiltDeg={telemetry_analysis.trunk_tilt_deg ?? 0}
          />

          {/* Top-Center GIANT Luminous Arcade Arm Callout Banner */}
          <div
            data-testid="kiosk-giant-arm-banner"
            className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-20"
          >
            <div
              className={`inline-flex items-center gap-2.5 rounded-2xl border-[3px] border-cyan-200/90 px-5 sm:px-7 py-1.5 sm:py-2 text-white shadow-[0_0_32px_rgba(34,211,238,0.55)] whitespace-nowrap ${
                elderlyLimbCue.direction === 'left'
                  ? 'bg-gradient-to-r from-violet-700 via-blue-600 to-cyan-500'
                  : elderlyLimbCue.direction === 'both'
                    ? 'bg-gradient-to-r from-emerald-600 via-teal-500 to-cyan-500'
                    : 'bg-gradient-to-r from-cyan-600 via-emerald-500 to-teal-500'
              }`}
            >
              {elderlyLimbCue.direction === 'left' && (
                <svg viewBox="0 0 36 36" className="w-7 h-7 sm:w-9 sm:h-9 shrink-0 text-amber-300" fill="none" stroke="currentColor" strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M30 18H6" />
                  <path d="M16 8L6 18l10 10" />
                </svg>
              )}
              {elderlyLimbCue.direction === 'both' && (
                <svg viewBox="0 0 36 36" className="w-7 h-7 sm:w-9 sm:h-9 shrink-0 text-amber-300" fill="none" stroke="currentColor" strokeWidth="3.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M13 8L5 18l8 10" />
                  <path d="M23 8l8 10-8 10" />
                  <path d="M7 18h22" />
                </svg>
              )}
              <span className="font-display text-2xl sm:text-4xl md:text-5xl font-black tracking-tight leading-none drop-shadow-sm">
                {elderlyLimbCue.headlineTh}
              </span>
              {elderlyLimbCue.direction === 'right' && (
                <svg viewBox="0 0 36 36" className="w-7 h-7 sm:w-9 sm:h-9 shrink-0 text-amber-300" fill="none" stroke="currentColor" strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M6 18h24" />
                  <path d="M20 8l10 10-10 10" />
                </svg>
              )}
            </div>
          </div>

          {/* Top-Right Oversized Digital Arcade ROM Speedometer */}
          <div className="pointer-events-none absolute top-3.5 right-3.5 z-20 flex flex-col items-end gap-1">
            <span className="sr-only">เป้าหมาย: {targetSideLabel}</span>
            <div
              ref={liveAngleBadgeRef}
              className="bg-slate-950/92 border-[3px] border-cyan-400 text-cyan-200 font-black text-3xl sm:text-4xl md:text-5xl px-5 py-2 rounded-2xl shadow-[0_0_28px_rgba(34,211,238,0.55)] tabular-mono leading-none backdrop-blur-md"
            >
              {Math.round(activeRom)}° / {effectiveTargetRomDeg}°
            </div>
            <div
              data-testid="kiosk-min-count-rom-badge"
              className={`rounded-full border-2 px-3 py-0.5 text-xs sm:text-sm font-black shadow-md tabular-mono ${
                activeRom >= minCountRomDeg
                  ? 'border-emerald-200 bg-emerald-500 text-slate-950 shadow-[0_0_16px_rgba(52,211,153,0.7)]'
                  : 'border-cyan-400/60 bg-slate-950/88 text-cyan-200'
              }`}
            >
              {activeRom >= minCountRomDeg
                ? `ถึงเกณฑ์แล้ว (${minCountRomDeg}° ขึ้นไป)`
                : `เริ่มนับ ${minCountRomDeg}° ขึ้นไป`}
            </div>
          </div>

          {/* Bottom Neon Coaching Banner Inside Camera (Concise Giant Elderly Font) */}
          <div className="absolute bottom-3 left-3 right-3 z-20">
            <div
              role="status"
              data-testid="kiosk-unified-coaching-banner"
              className={`rounded-2xl border-2 px-5 py-2.5 shadow-xl text-center backdrop-blur-md transition-all duration-200 ${
                unifiedCoachingBanner.tone === 'rose'
                  ? 'bg-rose-950/92 border-rose-400 text-rose-100 shadow-[0_0_28px_rgba(244,63,94,0.55)]'
                  : unifiedCoachingBanner.tone === 'amber'
                    ? 'bg-amber-950/92 border-amber-400 text-amber-100 shadow-[0_0_24px_rgba(245,158,11,0.5)]'
                    : 'bg-slate-950/90 border-emerald-400/85 text-white shadow-[0_0_24px_rgba(52,211,153,0.45)]'
              }`}
            >
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                {(unifiedCoachingBanner.tone === 'rose' || unifiedCoachingBanner.tone === 'amber') ? (
                  <AlertTriangle className="w-6 h-6 shrink-0 text-amber-300" />
                ) : isWaitLowerArmUi || holdPct >= 100 ? (
                  <CheckCircle2 className="w-6 h-6 text-emerald-400 shrink-0" />
                ) : (
                  <Timer className="w-6 h-6 text-cyan-400 shrink-0" />
                )}
                <p className="font-display text-lg sm:text-2xl md:text-3xl font-black leading-tight">
                  {unifiedCoachingBanner.tone === 'rose' || unifiedCoachingBanner.tone === 'amber'
                    ? unifiedCoachingBanner.titleTh
                    : isWaitLowerArmUi || holdPct >= 100
                      ? 'ครบเวลา! +1 ครั้ง ค่อยๆ เอาลง'
                      : isHoldPhase
                        ? `ค้างท่าไว้ ${Number(holdTargetSec.toFixed(1))} วินาที!`
                        : unifiedCoachingBanner.titleTh || `${elderlyLimbCue.headlineTh} ให้ถึง ${effectiveTargetRomDeg}°`}
                </p>
                {unifiedCoachingBanner.suggestedRomDeg ? (
                  <button
                    type="button"
                    onClick={() => {
                      const nextDeg = unifiedCoachingBanner.suggestedRomDeg ?? 90;
                      setReducedRomOverrideDeg(nextDeg);
                      setRehabSafetyAlert(null);
                    }}
                    className="btn-arcade-cyan rounded-xl px-3.5 py-1.5 text-sm sm:text-base font-extrabold cursor-pointer"
                  >
                    ลดเป้า {unifiedCoachingBanner.suggestedRomDeg}°
                  </button>
                ) : null}
                {unifiedCoachingBanner.showSafetyAcknowledge && (
                  <button
                    type="button"
                    onClick={() => {
                      setRehabSafetyAlert(null);
                      setFatigueRestSec(0);
                    }}
                    className="btn-arcade-glass rounded-xl px-3.5 py-1.5 text-sm sm:text-base font-extrabold cursor-pointer"
                  >
                    {(unifiedCoachingBanner.fatigueRestSec ?? 0) > 0 ? 'พร้อมฝึกต่อ' : 'รับทราบ'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </SkeletonCanvas>
      </section>

      {/* ZONE 3: Arcade Fighter Scoreboard Strip (Radiant Rep Gems + Plasma Hold Gauge) */}
      <section
        aria-label="สรุปผลคะแนนการทำกายภาพ"
        className="shrink-0 grid grid-cols-2 gap-2.5"
      >
        {/* Card 1: Completed Reps */}
        <div
          className={`arcade-glass-panel relative overflow-visible rounded-2xl px-4 py-2.5 flex flex-col justify-center gap-2 transition-all duration-300 ${
            isRepCelebration
              ? 'border-emerald-400 ring-2 ring-emerald-300/80 shadow-[0_0_28px_rgba(52,211,153,0.65)] scale-[1.01]'
              : 'border-cyan-400/50'
          }`}
        >
          <GameCelebrationBurst
            triggerKey={repBurstKey}
            variant={rep_counter.valid_reps >= selectedExercise.target_reps ? 'victory' : 'rep'}
          />
          <FloatingScorePopup
            triggerKey={repBurstKey}
            label="+1 ครั้ง!"
            sublabel="+10 XP"
            tone={rep_counter.valid_reps >= 3 ? 'gold' : 'emerald'}
          />
          <AnimatePresence>
            {isRepCelebration && (
              <motion.div
                key={`ripple-${rep_counter.valid_reps}`}
                initial={{ scale: 0.85, opacity: 0.65 }}
                animate={{ scale: 1.35, opacity: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.75, ease: 'easeOut' }}
                className="pointer-events-none absolute inset-0 rounded-2xl border-4 border-emerald-400"
              />
            )}
          </AnimatePresence>
          <div className="w-full flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <p className="font-display text-cyan-200 font-black text-sm sm:text-base md:text-lg leading-tight truncate">
                จำนวนครั้งสำเร็จ
              </p>
              <GameComboBadge count={rep_counter.valid_reps} labelTh="ต่อเนื่อง" compact />
            </div>
            <div
              key={`rep-readout-${rep_counter.valid_reps}`}
              className={`text-white arcade-title-glow font-black text-2xl sm:text-3xl md:text-4xl tabular-mono leading-none shrink-0 ${
                rep_counter.valid_reps > 0 ? 'animate-rep-pop' : ''
              }`}
            >
              {rep_counter.valid_reps} / {selectedExercise.target_reps} ครั้ง
            </div>
          </div>
          <div className="w-full flex items-center gap-1.5">
            {Array.from({ length: Math.min(10, Math.max(1, selectedExercise.target_reps)) }).map((_, idx) => (
              <span
                key={idx}
                className={`h-3 sm:h-3.5 flex-1 rounded-full transition-all duration-300 ${
                  idx < rep_counter.valid_reps
                    ? `bg-gradient-to-r from-cyan-400 via-emerald-400 to-amber-300 shadow-[0_0_12px_rgba(52,211,153,0.8)] ${
                        idx === rep_counter.valid_reps - 1 && isRepCelebration ? 'animate-rep-pop' : ''
                      }`
                    : 'bg-slate-800/90 border border-cyan-400/25'
                }`}
              />
            ))}
          </div>
        </div>

        {/* Card 2: Target Hold Timer */}
        <div
          className={`arcade-glass-panel rounded-2xl px-4 py-2.5 flex flex-col justify-center gap-2 transition-all duration-300 ${
            isWaitLowerArmUi || holdPct >= 100
              ? 'border-emerald-400 ring-2 ring-emerald-300/80 shadow-[0_0_28px_rgba(52,211,153,0.65)]'
              : 'border-emerald-400/50'
          }`}
        >
          <div className="w-full flex items-center justify-between gap-2">
            <p className="font-display inline-flex items-center gap-1.5 text-emerald-200 font-black text-sm sm:text-base md:text-lg leading-tight truncate">
              <Timer className="w-5 h-5 text-emerald-400 shrink-0" />
              <span className="truncate">ค้างท่าเป้าหมาย</span>
            </p>
            <div className="text-emerald-300 font-black text-2xl sm:text-3xl md:text-4xl tabular-mono leading-none flex items-baseline gap-1.5 shrink-0">
              <span
                ref={holdTimerTextRef}
                data-testid="kiosk-hold-timer-display"
                className={isWaitLowerArmUi || holdPct >= 100 ? 'animate-rep-pop text-amber-300' : ''}
              >
                {isWaitLowerArmUi || holdPct >= 100
                  ? `${holdTargetSec.toFixed(1)}s (ครบ!)`
                  : `${liveHoldElapsed.toFixed(1)}s`}
              </span>
              <span className="text-sm sm:text-base md:text-lg font-extrabold text-emerald-300/80">
                / {holdTargetSec.toFixed(1)}s
              </span>
            </div>
          </div>
          <div
            className={`w-full h-3 sm:h-3.5 bg-slate-950/90 border border-emerald-400/35 rounded-full overflow-hidden transition-shadow duration-200 ${
              isWaitLowerArmUi || holdPct >= 100 ? 'animate-status-halo' : ''
            }`}
          >
            <div
              ref={holdProgressBarRef}
              className={`game-progress-stripes h-full rounded-full transition-[width,background-color] duration-150 ease-linear ${
                isWaitLowerArmUi || holdPct >= 100
                  ? 'bg-gradient-to-r from-emerald-400 via-amber-300 to-yellow-300 shadow-[0_0_16px_rgba(251,191,36,0.9)]'
                  : 'bg-gradient-to-r from-cyan-400 via-emerald-400 to-teal-300 shadow-[0_0_14px_rgba(52,211,153,0.85)]'
              }`}
              style={{
                width: `${holdPct}%`,
                willChange: 'width',
              }}
            />
          </div>
        </div>
      </section>

      {/* ZONE 4: GIANT Holographic Nong MorTech Stage + Mission Card + Cyber Checklist Bar */}
      <section
        aria-label="ขั้นตอนการฝึกและตารางตรวจสอบเช็คลิสต์"
        className="arcade-glass-panel shrink-0 h-[clamp(270px,38dvh,450px)] rounded-2xl p-2 flex flex-col gap-1.5 overflow-hidden"
      >
        <div className="flex-1 min-h-0 grid grid-cols-12 gap-2.5 items-stretch overflow-hidden">
          <Zone4CoachStageAndSteps
            exercise={selectedExercise}
            targetSide={currentUiSide}
            steps={postureSpec.steps}
            holdTargetSec={holdTargetSec}
            targetRomDeg={effectiveTargetRomDeg}
            onExpandPreview={() => setCoachModalOpen(true)}
          />
        </div>

        {/* Enlarged Single-Row Cyber Checklist Toggle Bar */}
        <div className="shrink-0 flex items-center justify-between gap-2 rounded-xl bg-slate-950/80 border border-cyan-400/35 px-3 py-1.5 overflow-x-auto whitespace-nowrap">
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-xs sm:text-sm font-black text-cyan-200">ตารางตรวจสอบเช็คลิสต์</span>
            <button
              type="button"
              onClick={toggleMasterFormAssessment}
              aria-pressed={formRules.enabled}
              className={`rounded-lg px-2.5 py-0.5 text-xs font-black cursor-pointer transition ${
                formRules.enabled
                  ? 'bg-emerald-500 text-slate-950 shadow-[0_0_10px_rgba(52,211,153,0.6)]'
                  : 'bg-slate-700 text-slate-200'
              }`}
            >
              {formRules.enabled ? 'เปิด' : 'ปิด'}
            </button>
            {hasDisabledFormRule && (
              <button
                type="button"
                onClick={resetAllFormRules}
                className="rounded-lg bg-cyan-500 px-2.5 py-0.5 text-xs font-black text-slate-950 cursor-pointer"
              >
                เปิดหมด
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {coreChecklistItems.map(({ ruleKey, displayLabel, baseItem }) => (
              <button
                key={ruleKey}
                type="button"
                onClick={() => toggleSingleFormRule(ruleKey)}
                aria-pressed={baseItem.ruleActive}
                className="inline-flex items-center gap-1.5 rounded-full bg-slate-900/90 border border-cyan-400/40 hover:border-emerald-400 px-3 py-1 text-xs sm:text-sm font-extrabold cursor-pointer transition"
              >
                {!baseItem.ruleActive ? (
                  <Pause className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                ) : baseItem.ok ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                )}
                <span className={!baseItem.ruleActive ? 'text-slate-500 line-through' : 'text-cyan-50'}>
                  {displayLabel}
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-black ${
                    !baseItem.ruleActive
                      ? 'bg-slate-700 text-slate-300'
                      : baseItem.ok
                        ? 'bg-emerald-500 text-slate-950'
                        : 'bg-amber-400 text-slate-950'
                  }`}
                >
                  {!baseItem.ruleActive ? 'ปิด' : baseItem.ok ? 'ผ่าน' : baseItem.warnText}
                </span>
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* ZONE 5: Neon AI Voice Coach Console Footer */}
      <footer className="shrink-0 relative bg-gradient-to-r from-[#082246] via-[#0a3954] to-[#0d2252] border-2 border-cyan-400/50 text-white rounded-2xl px-4 py-2 flex items-center justify-between gap-3 shadow-[0_0_24px_-8px_rgba(34,211,238,0.45)]">
        {/* Left: Compact Mascot + Microphone badge + Live Spoken Subtitle */}
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <div className="hidden sm:flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-white/95 border-2 border-cyan-300 shadow-[0_0_12px_rgba(34,211,238,0.5)]">
            <DrTechCareMascot
              pose={ownerMascotPose}
              isSpeaking={rehabBriefingPhase === 'SPEAKING_BRIEFING' && !voiceMuted}
              size="sm"
              className="scale-[0.42] origin-center"
            />
          </div>
          <span
            aria-hidden="true"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-cyan-500/25 border border-cyan-300/50"
          >
            <Mic className="w-4 h-4 text-cyan-200" />
          </span>
          <span className="sr-only">
            {zone5VoiceLang === 'en'
              ? 'EN AI VOICE COACH:'
              : zone5VoiceLang === 'zh'
                ? 'ZH AI VOICE COACH:'
                : 'THAI AI VOICE COACH:'}
          </span>
          <p className="font-display text-white font-black text-base sm:text-lg md:text-xl truncate">
            {displayedVoiceSubtitle}
          </p>
        </div>

        {/* Right: Audio Toggle, Thai/EN Language Pills, and Floating Clinical Tools Popover */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleToggleVoiceMute}
            aria-pressed={voiceMuted}
            data-testid="kiosk-voice-mute-toggle"
            className={`font-black text-xs sm:text-sm md:text-base px-3.5 py-1.5 rounded-xl cursor-pointer transition whitespace-nowrap inline-flex items-center gap-1.5 ${
              voiceMuted
                ? 'btn-arcade-gold'
                : 'btn-arcade-emerald'
            }`}
          >
            {voiceMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            <span>{voiceMuted ? 'ปิดเสียงอยู่ (กดเปิด)' : 'เสียงพากย์'}</span>
          </button>

          <button
            type="button"
            data-testid="rehab-briefing-replay-btn"
            onClick={() => {
              if (voiceMutedRef.current) {
                const next = writeStoredKioskVoiceMuted(false);
                voiceMutedRef.current = next;
                setVoiceMuted(next);
              }
              setBriefingReplayNonce((n) => n + 1);
            }}
            title="ฟังเสียงแนะนำท่านี้ซ้ำ"
            className="btn-arcade-glass font-extrabold text-xs sm:text-sm px-3 py-1.5 rounded-xl cursor-pointer transition whitespace-nowrap inline-flex items-center gap-1.5"
          >
            <RotateCcw className="h-3.5 w-3.5 text-cyan-300" />
            <span className="hidden sm:inline">ฟังแนะนำซ้ำ</span>
          </button>

          <button
            type="button"
            onClick={() => handleSelectZone5VoiceLang('th')}
            aria-pressed={zone5VoiceLang === 'th'}
            className={`px-3 py-1.5 rounded-xl text-xs sm:text-sm md:text-base font-black cursor-pointer transition ${
              zone5VoiceLang === 'th'
                ? 'bg-gradient-to-r from-cyan-400 to-emerald-400 text-slate-950 shadow-[0_0_12px_rgba(34,211,238,0.5)]'
                : 'bg-slate-950/60 border border-cyan-400/35 hover:bg-slate-900 text-cyan-100'
            }`}
          >
            ไทย
          </button>

          <button
            type="button"
            onClick={() => handleSelectZone5VoiceLang('en')}
            aria-pressed={zone5VoiceLang === 'en'}
            className={`px-3 py-1.5 rounded-xl text-xs sm:text-sm md:text-base font-black cursor-pointer transition ${
              zone5VoiceLang === 'en'
                ? 'bg-gradient-to-r from-cyan-400 to-emerald-400 text-slate-950 shadow-[0_0_12px_rgba(34,211,238,0.5)]'
                : 'bg-slate-950/60 border border-cyan-400/35 hover:bg-slate-900 text-cyan-100'
            }`}
          >
            EN
          </button>

          <button
            type="button"
            onClick={() => setToolsPopoverOpen((prev) => !prev)}
            aria-expanded={toolsPopoverOpen}
            title="ตั้งค่ากล้อง / โหมดจำลอง"
            className="btn-arcade-glass font-extrabold px-3 py-1.5 rounded-xl text-xs sm:text-sm cursor-pointer transition inline-flex items-center gap-1.5"
          >
            <SlidersHorizontal className="h-4 w-4 text-cyan-300" />
            <span className="hidden sm:inline">ตั้งค่า</span>
          </button>
        </div>

        {/* Mid-exercise coaching TTS removed intentionally: only per-exercise intro briefing speaks before 3s cooldown */}

        {/* Floating Staff Utility & Demo Popover (Zero Impact on 100dvh Layout Height) */}
        {toolsPopoverOpen && (
          <div className="arcade-light-deck fixed bottom-14 right-3 z-40 w-[min(94vw,680px)] rounded-2xl border-2 border-cyan-400/70 p-3 text-slate-800 shadow-2xl space-y-2.5 animate-popup-spring">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-blue-950">
                <SlidersHorizontal className="w-3.5 h-3.5 text-blue-700" />
                <span>เครื่องมือผู้ดูแล &amp; การแสดงผลกล้อง</span>
              </span>
              <button
                type="button"
                onClick={() => setToolsPopoverOpen(false)}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-700 hover:bg-slate-200 cursor-pointer"
              >
                <span>ปิดหน้าต่าง</span>
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => {
                  const nextLive = !livePoseActive;
                  setLivePoseActive(nextLive);
                  if (nextLive && isDemoMode) {
                    setAutoCycleDemo(false);
                    toggleDemoMode(false);
                  }
                }}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 font-bold cursor-pointer ${
                  livePoseActive
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                    : 'border-slate-300 bg-slate-100 text-slate-600'
                }`}
              >
                <Camera className="h-3.5 w-3.5" />
                <span>{livePoseActive ? 'กล้อง AI: ON' : 'กล้อง AI: OFF'}</span>
              </button>

              <button
                type="button"
                onClick={handleTogglePrivacyMode}
                aria-pressed={isPrivacyMode}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 font-bold cursor-pointer ${
                  isPrivacyMode
                    ? 'border-emerald-500 bg-slate-900 text-emerald-300'
                    : 'border-sky-200 bg-sky-50 text-blue-900'
                }`}
              >
                {isPrivacyMode ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                <span>{isPrivacyMode ? 'โหมดความเป็นส่วนตัว' : 'โหมดภาพกล้องจริง'}</span>
              </button>

              <button
                type="button"
                onClick={handleToggleSkeletonOverlay}
                aria-pressed={showSkeletonOverlay}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 font-bold cursor-pointer ${
                  showSkeletonOverlay
                    ? 'border-teal-300 bg-teal-50 text-teal-800'
                    : 'border-slate-300 bg-slate-100 text-slate-600'
                }`}
              >
                <Activity className="h-3.5 w-3.5" />
                <span>{showSkeletonOverlay ? 'โครงกระดูก: ON' : 'โครงกระดูก: OFF'}</span>
              </button>

              <button
                type="button"
                data-testid="kiosk-ai-pro-hud-toggle"
                aria-pressed={aiProHudOpen}
                onClick={() => {
                  setAiProHudOpen((prev) => {
                    const next = !prev;
                    if (next) {
                      setLiveAiHudSnap((cur) => ({
                        kinematics: latestKinematicsRef.current ?? cur.kinematics,
                        rotationEval: cur.rotationEval,
                        rustClinical: latestClinicalMotionRef.current ?? cur.rustClinical,
                      }));
                    }
                    return next;
                  });
                }}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 font-bold cursor-pointer ${
                  aiProHudOpen
                    ? 'border-cyan-400 bg-slate-900 text-cyan-300'
                    : 'border-slate-300 bg-slate-100 text-slate-700'
                }`}
              >
                <Cpu className="h-3.5 w-3.5" />
                <span>{aiProHudOpen ? 'AI HUD: ON' : 'AI HUD: OFF'}</span>
              </button>

              <button
                type="button"
                data-testid="kiosk-victory-line-btn"
                onClick={() => {
                  const previewRom = displayedAchievedRomDeg;
                  const previewReps =
                    rep_counter.valid_reps > 0 ? rep_counter.valid_reps : selectedExercise.target_reps;
                  setToolsPopoverOpen(false);
                  triggerCaregiverAlert({
                    kind: 'SESSION_COMPLETE',
                    titleTh: 'รายงานผลกายภาพถึงญาติ (LINE Care)',
                    bodyTh: `คุณ${ownerDisplayName} ฝึกท่า ${selectedExercise.name_th} สำเร็จ ${previewReps}/${selectedExercise.target_reps} ครั้ง องศาเฉลี่ย ${previewRom.toFixed(1)}° (เป้า ${Math.round(effectiveTargetRomDeg)}°)`,
                    patientName: ownerDisplayName,
                    metricBadgeTh: `${previewRom.toFixed(1)}° • ส่งแล้ว`,
                  });
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 font-bold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
              >
                <BellRing className="h-3.5 w-3.5 text-emerald-600" />
                <span>สรุป/LINE</span>
              </button>

              <button
                type="button"
                onClick={handleToggleDemoMode}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 font-bold cursor-pointer ${
                  isDemoMode
                    ? 'border-blue-400 bg-blue-100 text-blue-950'
                    : 'border-slate-300 bg-slate-100 text-slate-700'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>{isDemoMode ? 'Demo: ON' : isEdgeDirectCamera ? 'Edge: ON' : 'Demo: OFF'}</span>
              </button>

              {canShowManualRepButton && (
                <button
                  type="button"
                  onClick={() => setDemoPreset('REP_COMPLETED')}
                  disabled={rep_counter.valid_reps >= selectedExercise.target_reps}
                  className="inline-flex items-center gap-1 rounded-xl border border-blue-300 bg-blue-50 px-2.5 py-1.5 font-bold text-blue-900 disabled:opacity-50 cursor-pointer"
                >
                  <PlusCircle className="h-3.5 w-3.5" />
                  <span>+1 ครั้ง</span>
                </button>
              )}

              {onOpenLegacyKiosk && (
                <button
                  type="button"
                  onClick={onOpenLegacyKiosk}
                  className="rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  สแกนเต็มระบบ
                </button>
              )}

              <button
                type="button"
                onClick={() => handleEmergencyStopClick()}
                className="inline-flex items-center gap-1 rounded-xl bg-rose-600 px-3 py-1.5 font-extrabold text-white hover:bg-rose-500 cursor-pointer"
              >
                <AlertOctagon className="h-3.5 w-3.5" />
                <span>หยุดฉุกเฉิน</span>
              </button>
            </div>

            {/* Interactive Demo Simulator Controls inside Popover */}
            {isDemoMode && (
              <div className="space-y-2 border-t border-slate-200 pt-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setDrawerOpen((o) => !o)}
                    className="flex items-center gap-1.5 text-xs font-extrabold text-blue-900 cursor-pointer"
                  >
                    <span>Demo Simulator Controls</span>
                    {drawerOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
                  </button>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setAutoCycleDemo((a) => !a)}
                      className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-bold cursor-pointer ${
                        autoCycleDemo ? 'bg-emerald-600 text-white' : 'bg-sky-100 text-blue-900'
                      }`}
                    >
                      {autoCycleDemo ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                      <span>{autoCycleDemo ? 'หยุดจำลอง' : 'เล่นจำลอง'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={resetDemoSession}
                      className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold text-slate-700 cursor-pointer"
                    >
                      <RotateCcw className="h-3 w-3" />
                      รีเซ็ต
                    </button>
                  </div>
                </div>

                {drawerOpen && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap gap-1">
                      {DEMO_PRESETS.map((p) => {
                        const active = demoPreset === p.id;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => setDemoPreset(p.id)}
                            className={`rounded-lg px-2.5 py-1 text-[11px] font-bold cursor-pointer ${
                              active
                                ? p.id === 'IMPOSTOR'
                                  ? 'bg-rose-600 text-white'
                                  : p.id === 'TRUNK_LEAN' ||
                                      p.id === 'MULTI_PERSON' ||
                                      p.id === 'WRONG_LIMB' ||
                                      p.id === 'WRONG_PLANE'
                                    ? 'bg-amber-500 text-white'
                                    : 'bg-blue-600 text-white'
                                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                            }`}
                          >
                            {p.label}
                          </button>
                        );
                      })}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                      <label className="flex flex-col gap-0.5">
                        <div className="flex justify-between font-bold">
                          <span>ROM</span>
                          <span className="text-blue-700">{demoRomDeg.toFixed(0)}°</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={180}
                          step={1}
                          value={demoRomDeg}
                          onChange={(e) => {
                            setAutoCycleDemo(false);
                            setDemoRomDeg(Number(e.target.value));
                          }}
                          className="accent-blue-600"
                        />
                      </label>
                      <label className="flex flex-col gap-0.5">
                        <div className="flex justify-between font-bold">
                          <span>เอียงลำตัว</span>
                          <span className="text-emerald-700">{demoTrunkTiltDeg.toFixed(1)}°</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={25}
                          step={0.5}
                          value={demoTrunkTiltDeg}
                          onChange={(e) => {
                            setAutoCycleDemo(false);
                            setDemoTrunkTiltDeg(Number(e.target.value));
                          }}
                          className="accent-amber-500"
                        />
                      </label>
                      <label className="flex flex-col gap-0.5">
                        <div className="flex justify-between font-bold">
                          <span>ระยะยืน</span>
                          <span className="text-teal-700">{demoDistanceM.toFixed(2)} ม.</span>
                        </div>
                        <input
                          type="range"
                          min={1.4}
                          max={2.6}
                          step={0.05}
                          value={demoDistanceM}
                          onChange={(e) => setDemoDistanceM(Number(e.target.value))}
                          className="accent-emerald-600"
                        />
                      </label>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </footer>

      <ExpandedCoachModal
        open={coachModalOpen}
        exercise={selectedExercise}
        targetSide={currentUiSide}
        targetSideLabel={targetSideLabel}
        steps={postureSpec.steps}
        onClose={() => setCoachModalOpen(false)}
      />

      {!isEmergency &&
        !allExercisesCompleted &&
        effectiveOwnerIdentityStatus !== 'UNAUTHORIZED_PERSON' &&
        exercisePrepLocked && (
          <div
            role="status"
            aria-live="polite"
            data-testid="rehab-briefing-gate-overlay"
            data-briefing-phase={rehabBriefingPhase}
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/72 p-4 sm:p-8 backdrop-blur-md"
          >
            <div className="w-[94vw] max-w-5xl max-h-[92dvh] overflow-y-auto rounded-[40px] border-[5px] border-emerald-400 bg-white/98 px-6 py-8 sm:px-12 sm:py-12 md:px-16 md:py-14 text-center shadow-[0_32px_90px_rgba(2,6,23,0.62)] animate-popup-spring flex flex-col items-center justify-center">
              {rehabBriefingPhase === 'SPEAKING_BRIEFING' ? (
                <>
                  <div className="inline-flex items-center gap-3 rounded-full border-2 border-sky-200 bg-sky-50 px-6 py-2.5 text-lg sm:text-2xl font-black text-[#0F4C81] shadow-xs">
                    <Volume2 className="h-6 w-6 sm:h-7 sm:w-7 text-[#0284C7] shrink-0" />
                    <span>
                      {zone5VoiceLang === 'en'
                        ? 'Exercise Briefing — Please listen before starting'
                        : zone5VoiceLang === 'zh'
                          ? '动作语音讲解 — 请听完后开始训练'
                          : 'กำลังแนะนำท่ากายภาพ — กรุณาฟังให้จบก่อนเริ่มทำ'}
                    </span>
                  </div>

                  <h2
                    data-testid="rehab-briefing-exercise-name"
                    className="mt-6 text-4xl sm:text-6xl md:text-7xl font-black text-[#0F4C81] leading-tight tracking-tight"
                  >
                    {activeExerciseBriefing.exerciseName}
                  </h2>

                  <div className="mt-5 flex justify-center">
                    <span
                      data-testid="rehab-briefing-side-pill"
                      className="inline-flex items-center rounded-full bg-gradient-to-r from-[#0F4C81] via-[#0284C7] to-[#0D9488] px-8 sm:px-12 py-3 sm:py-4 text-2xl sm:text-4xl md:text-5xl font-black text-white shadow-xl"
                    >
                      {zone5VoiceLang === 'en'
                        ? `Side: ${activeExerciseBriefing.sideLabel}`
                        : zone5VoiceLang === 'zh'
                          ? `训练部位：${activeExerciseBriefing.sideLabel}`
                          : `ทำด้วย: ${activeExerciseBriefing.sideLabel}`}
                    </span>
                  </div>

                  <p
                    data-testid="rehab-briefing-howto-text"
                    className="mt-6 w-full rounded-3xl border-[3px] border-emerald-300 bg-emerald-50/90 px-6 py-5 sm:px-10 sm:py-7 text-2xl sm:text-3xl md:text-4xl font-extrabold text-slate-900 leading-relaxed shadow-inner"
                  >
                    {activeExerciseBriefing.howTo}
                  </p>

                  <div
                    data-testid="rehab-briefing-skip-two-hands-bar"
                    className="mt-6 w-full max-w-2xl flex flex-col items-center gap-2.5"
                  >
                    <button
                      type="button"
                      data-testid="rehab-briefing-skip-btn"
                      onClick={handleSkipBriefingSpeech}
                      className="relative w-full overflow-hidden rounded-3xl border-[3px] border-sky-400 bg-sky-50/95 hover:bg-sky-100/90 px-6 py-4 shadow-md cursor-pointer transition active:scale-[0.99]"
                    >
                      <div
                        data-testid="rehab-briefing-skip-progress-fill"
                        className="pointer-events-none absolute inset-y-0 left-0 bg-gradient-to-r from-emerald-400/55 via-teal-400/60 to-sky-400/55 transition-[width] duration-75"
                        style={{ width: `${briefingSkipProgressPct}%` }}
                      />
                      <div className="relative z-10 flex items-center justify-center gap-3 text-xl sm:text-2xl font-black text-[#0F4C81]">
                        <Hand className="h-7 w-7 text-emerald-600 shrink-0" />
                        <span>
                          {briefingSkipProgressPct > 0
                            ? zone5VoiceLang === 'en'
                              ? `Skipping AI voice... ${briefingSkipProgressPct}%`
                              : zone5VoiceLang === 'zh'
                                ? `正在跳过 AI 语音讲解... ${briefingSkipProgressPct}%`
                                : `กำลังข้ามเสียงพูด AI... ${briefingSkipProgressPct}%`
                            : zone5VoiceLang === 'en'
                              ? 'Raise 1 hand or both hands to skip AI voice'
                              : zone5VoiceLang === 'zh'
                                ? '举起单手或双手保持片刻，跳过 AI 语音讲解'
                                : 'ยกมือ 1 ข้าง หรือ 2 ข้างค้างไว้ เพื่อข้ามเสียงพูด AI'}
                        </span>
                        <SkipForward className="h-6 w-6 text-[#0284C7] shrink-0" />
                      </div>
                    </button>

                    {briefingSkipBlockedByOwner ? (
                      <p className="text-base sm:text-lg font-extrabold text-amber-700">
                        {zone5VoiceLang === 'en'
                          ? 'Only the verified patient alone in frame can skip voice briefing.'
                          : zone5VoiceLang === 'zh'
                            ? '仅限已验证的患者本人独自在画面内时可举手跳过语音。'
                            : 'รอเจ้าของบัญชีอยู่ในกรอบกล้องคนเดียว จึงจะยกมือข้ามเสียงพูดได้ครับ'}
                      </p>
                    ) : (
                      <p className="text-base sm:text-xl font-bold text-slate-600">
                        {zone5VoiceLang === 'en'
                          ? 'Or listen until the end — a 3-second countdown will begin automatically.'
                          : zone5VoiceLang === 'zh'
                            ? '或听完讲解，结束后将自动开始 3 秒倒计时。'
                            : 'หรือฟังจนจบ ระบบจะนับถอยหลัง 3 วินาทีก่อนเริ่มนับท่าให้อัตโนมัติครับ'}
                      </p>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <div className="inline-flex items-center gap-3 rounded-full border-2 border-emerald-300 bg-emerald-50 px-7 py-2.5 text-xl sm:text-3xl font-black text-emerald-900 shadow-xs">
                    <span>
                      {zone5VoiceLang === 'en'
                        ? 'Get Ready to Begin'
                        : zone5VoiceLang === 'zh'
                          ? '准备开始训练'
                          : 'เตรียมตัวให้พร้อม'}
                    </span>
                  </div>

                  <h2
                    data-testid="rehab-briefing-exercise-name"
                    className="mt-4 text-3xl sm:text-5xl md:text-6xl font-black text-[#0F4C81] leading-tight"
                  >
                    {activeExerciseBriefing.exerciseName}
                  </h2>

                  <div className="mt-6 flex justify-center">
                    <div className="flex h-52 w-52 sm:h-64 sm:w-64 md:h-72 md:w-72 items-center justify-center rounded-full border-[10px] border-emerald-500 bg-gradient-to-br from-emerald-50 via-white to-sky-50 shadow-[0_24px_65px_rgba(16,185,129,0.35)]">
                      <span
                        key={briefingCountdownSec}
                        data-testid="rehab-briefing-countdown-number"
                        className="font-mono text-[8.5rem] sm:text-[10.5rem] md:text-[12rem] font-black text-[#0F4C81] tabular-mono leading-none game-combo-pop"
                      >
                        {Math.max(1, briefingCountdownSec)}
                      </span>
                    </div>
                  </div>

                  <p className="mt-6 text-2xl sm:text-4xl md:text-5xl font-black text-emerald-800 leading-snug">
                    {zone5VoiceLang === 'en'
                      ? `Use ${activeExerciseBriefing.sideLabel} — Starting in ${Math.max(1, briefingCountdownSec)}s`
                      : zone5VoiceLang === 'zh'
                        ? `请使用${activeExerciseBriefing.sideLabel} — ${Math.max(1, briefingCountdownSec)} 秒后开始`
                        : `ทำด้วย${activeExerciseBriefing.sideLabel} • เริ่มทำได้ในอีก ${Math.max(1, briefingCountdownSec)} วินาที`}
                  </p>

                  {voiceMuted && (
                    <button
                      type="button"
                      data-testid="rehab-briefing-unmute-btn"
                      onClick={handleToggleVoiceMute}
                      className="mt-6 inline-flex items-center gap-3 rounded-3xl bg-amber-400 hover:bg-amber-300 px-8 py-4 text-xl sm:text-2xl font-black text-slate-950 shadow-xl cursor-pointer transition"
                    >
                      <Volume2 className="h-7 w-7 shrink-0" />
                      <span>
                        {zone5VoiceLang === 'en'
                          ? 'Voice Muted — Tap to Unmute & Hear Instructions'
                          : zone5VoiceLang === 'zh'
                            ? '已静音 — 点击开启语音讲解'
                            : 'ปิดเสียงอยู่ — กดเพื่อเปิดเสียงแนะนำท่า'}
                      </span>
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        )}

      <CaregiverLineAlertPreview
        alert={caregiverAlert}
        onDismiss={() => setCaregiverAlert(null)}
      />

      <MorTechMascot
        mode="rehab"
        lang={zone5VoiceLang === 'en' ? 'en' : zone5VoiceLang === 'zh' ? 'cn' : 'th'}
        hidden
      />
    </div>
  );
}

