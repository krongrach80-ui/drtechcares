import { POSE_INDEX, type PoseLandmark } from '@drtechcares/pose-engine';
import type { ClinicalLang } from '@drtechcares/clinical-i18n';
import {
  computeObjectCoverLayout,
  evaluateOwnerBoundKinematicHands,
  isPoseSkeletonLinkedToOwnerFace,
  projectMirroredNormToCoverViewport,
  projectRawNormToCoverCanvas,
  type OwnerBoundHandEvaluation,
  type OwnerBoundPalmPoint,
  type OwnerFaceBoxMetrics,
  type OwnerLockStatus,
} from './ownerBiometricLock';

export const OWNER_TOUCHLESS_CLOSE_FACE_H = 0.14;
export const OWNER_TOUCHLESS_MAX_WINGSPAN_FACE_W = 1.95;
export const OWNER_TOUCHLESS_FAR_POSE_MAX_REACH_FACE_W = 2.2;

export type TouchlessHandGesture = 'left' | 'right' | 'both';
export type DetectedHandGestureState = TouchlessHandGesture | 'none';

export const ALL_TOUCHLESS_HAND_GESTURES: readonly TouchlessHandGesture[] = [
  'left',
  'right',
  'both',
] as const;

/** Crisp 0.9s steady hold triggers the assigned button smoothly without accidental misfires. */
export const TOUCHLESS_ACTION_HOLD_MS = 900;
/** Brief detection flicker grace so 1-2 dropped webcam frames never reset progress to 0%. */
export const TOUCHLESS_ACTION_GLITCH_GRACE_MS = 280;
/** Minimum neutral hand-lower duration after a trigger before another action can start filling. */
export const TOUCHLESS_ACTION_NEUTRAL_RELEASE_MS = 180;
/** Fallback safety cooldown after a trigger even if neutral reset wasn't reached yet. */
export const TOUCHLESS_ACTION_POST_TRIGGER_COOLDOWN_MS = 850;

export interface HandLandmarkPoint {
  x: number;
  y: number;
  z?: number;
}

export interface DetectedHandSidesResult {
  gesture: DetectedHandGestureState;
  leftRaised: boolean;
  rightRaised: boolean;
}

export interface TouchlessGestureCopy {
  shortLabel: string;
  holdInstruction: string;
  detectedPrompt: string;
  badgeClass: string;
  badgeOnDarkClass: string;
  fillBarClass: string;
  activeRingClass: string;
}

function getCryptoRandomUnit(): number {
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
    const buf = new Uint32Array(1);
    globalThis.crypto.getRandomValues(buf);
    return buf[0] / 4294967296;
  }
  return Math.random();
}

/**
 * Randomly assigns strictly unique hand-raise gestures (`left`, `right`, `both`) to each action ID
 * using Fisher-Yates shuffle. Supports 1 to 3 distinct actions per screen.
 */
export function assignRandomHandGestures<T extends string>(
  actionIds: readonly T[],
  rng: () => number = getCryptoRandomUnit,
): Record<T, TouchlessHandGesture> {
  const pool: TouchlessHandGesture[] = [...ALL_TOUCHLESS_HAND_GESTURES];
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const raw = rng();
    const clamped = Number.isFinite(raw) ? Math.max(0, Math.min(0.999999, raw)) : 0;
    const j = Math.floor(clamped * (i + 1));
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }

  const map = {} as Record<T, TouchlessHandGesture>;
  for (let i = 0; i < actionIds.length; i += 1) {
    map[actionIds[i]] = pool[i % pool.length];
  }
  return map;
}

function isDeliberatelyRaisedHand(hand: readonly HandLandmarkPoint[]): boolean {
  if (hand.length < 21) return false;
  const wrist = hand[0];
  const middleMcp = hand[9] ?? wrist;
  const middleTip = hand[12] ?? middleMcp;
  if (!wrist || !Number.isFinite(wrist.x) || !Number.isFinite(wrist.y)) return false;
  // Require the hand to be visibly lifted into the active upper/mid frame (not resting low on a lap/desk)
  const anchorY = (wrist.y + middleMcp.y) * 0.5;
  if (anchorY <= 0.84) return true;
  // Allow seated close-up hands whose fingers are pointing upward even near lower frame edge
  return wrist.y <= 0.91 && middleTip.y < wrist.y - 0.02;
}

function isPoseWristClearlyRaised(
  poseLandmarks: readonly PoseLandmark[],
  side: 'left' | 'right',
): boolean {
  const shoulderIdx = side === 'left' ? POSE_INDEX.LEFT_SHOULDER : POSE_INDEX.RIGHT_SHOULDER;
  const elbowIdx = side === 'left' ? POSE_INDEX.LEFT_ELBOW : POSE_INDEX.RIGHT_ELBOW;
  const wristIdx = side === 'left' ? POSE_INDEX.LEFT_WRIST : POSE_INDEX.RIGHT_WRIST;
  const indexIdx = side === 'left' ? 19 : 20;

  const shoulder = poseLandmarks[shoulderIdx];
  const oppositeShoulder =
    poseLandmarks[side === 'left' ? POSE_INDEX.RIGHT_SHOULDER : POSE_INDEX.LEFT_SHOULDER];
  const refShoulderY =
    shoulder && (shoulder.visibility ?? 1) >= 0.25
      ? shoulder.y
      : oppositeShoulder && (oppositeShoulder.visibility ?? 1) >= 0.25
        ? oppositeShoulder.y
        : null;

  const wrist = poseLandmarks[wristIdx];
  const indexTip = poseLandmarks[indexIdx];
  const elbow = poseLandmarks[elbowIdx];

  // Require the hand/wrist to be clearly lifted near or above shoulder height so relaxed/resting arms never misfire
  const thresholdY = refShoulderY !== null ? Math.min(0.84, refShoulderY + 0.05) : 0.62;
  if (wrist && (wrist.visibility ?? 1) >= 0.3 && wrist.y <= thresholdY) {
    return true;
  }
  if (indexTip && (indexTip.visibility ?? 1) >= 0.3 && indexTip.y <= thresholdY - 0.02) {
    return true;
  }
  if (
    elbow &&
    (elbow.visibility ?? 1) >= 0.3 &&
    refShoulderY !== null &&
    elbow.y <= refShoulderY - 0.02
  ) {
    return true;
  }
  return false;
}

/**
 * Classifies MediaPipe HandLandmarker (primary) + optional PoseLandmarker (distant fallback)
 * into a single mutually-exclusive gesture: `'left'`, `'right'`, `'both'`, or `'none'`.
 *
 * Uses raw unmirrored front-camera coordinates:
 * - `x >= 0.5` corresponds to the user's real LEFT hand (shown on screen left when mirrored).
 * - `x < 0.5` corresponds to the user's real RIGHT hand (shown on screen right when mirrored).
 */
export function resolveDetectedHandGesture(
  hands: ReadonlyArray<ReadonlyArray<HandLandmarkPoint>>,
  poseLandmarks?: readonly PoseLandmark[] | null,
): DetectedHandSidesResult {
  const validHands = hands.filter(isDeliberatelyRaisedHand);

  if (validHands.length >= 2) {
    // Verify the two hands are distinct (not duplicate overlapping detections on one hand)
    for (let i = 0; i < validHands.length; i += 1) {
      for (let j = i + 1; j < validHands.length; j += 1) {
        const aRef = validHands[i][9] ?? validHands[i][0];
        const bRef = validHands[j][9] ?? validHands[j][0];
        if (Math.hypot(aRef.x - bRef.x, aRef.y - bRef.y) >= 0.05) {
          return { gesture: 'both', leftRaised: true, rightRaised: true };
        }
      }
    }
  }

  let leftRaised = false;
  let rightRaised = false;

  if (validHands.length >= 1) {
    const singleHand = validHands[0];
    const anchorX = (singleHand[9] ?? singleHand[0]).x;
    if (anchorX >= 0.5) {
      leftRaised = true;
    } else {
      rightRaised = true;
    }
    // If PoseLandmarker is also available and confirms the opposite arm is clearly lifted, upgrade to 'both'
    if (poseLandmarks && poseLandmarks.length > 0) {
      if (isPoseWristClearlyRaised(poseLandmarks, 'left')) leftRaised = true;
      if (isPoseWristClearlyRaised(poseLandmarks, 'right')) rightRaised = true;
    }
  } else if (poseLandmarks && poseLandmarks.length > 0) {
    leftRaised = isPoseWristClearlyRaised(poseLandmarks, 'left');
    rightRaised = isPoseWristClearlyRaised(poseLandmarks, 'right');
  }

  const gesture: DetectedHandGestureState =
    leftRaised && rightRaised
      ? 'both'
      : leftRaised
        ? 'left'
        : rightRaised
          ? 'right'
          : 'none';

  return { gesture, leftRaised, rightRaised };
}

export interface OwnerGatedTouchlessGestureInput {
  ownerFaceVerified: boolean;
  hasCompletedFirstVerify: boolean;
  ownerFaceBox: OwnerFaceBoxMetrics | null;
  faceCount: number;
  ownerName: string;
  hands: ReadonlyArray<ReadonlyArray<HandLandmarkPoint>>;
  pose?: ReadonlyArray<{ x: number; y: number; visibility?: number }> | null;
  poseCount?: number;
  videoW: number;
  videoH: number;
  canvasW: number;
  canvasH: number;
  lang?: ClinicalLang;
}

export interface OwnerGatedTouchlessGestureResult {
  gesture: DetectedHandGestureState;
  leftRaised: boolean;
  rightRaised: boolean;
  blocked: boolean;
  verifying: boolean;
  status: OwnerLockStatus;
  alertText: string | null;
  handEval: OwnerBoundHandEvaluation;
}

/**
 * Formats localized alert/status copy matching `evaluateOwnerBoundKinematicHands`
 * and initial 1:1 owner-verification lock states, with zero Unicode emojis.
 */
export function formatTouchlessOwnerGuardText(
  status: OwnerLockStatus | null,
  verifying: boolean,
  ownerName: string | null,
  lang: ClinicalLang = 'th',
): string | null {
  if (verifying) {
    return lang === 'en'
      ? 'Verifying account owner...'
      : lang === 'cn'
        ? '正在验证账户本人身份...'
        : 'กำลังยืนยันตัวตนเจ้าของบัญชี...';
  }
  if (status === 'MULTI_PERSON') {
    return lang === 'en'
      ? 'Multiple people detected — account owner must be alone in front of the camera'
      : lang === 'cn'
        ? '画面中检测到多名人员，请仅由账户本人面向摄像头'
        : 'พบผู้อื่นอยู่ในเฟรม กรุณาให้เจ้าของบัญชีอยู่หน้ากล้องเพียงคนเดียว';
  }
  if (status === 'NO_OWNER_FACE') {
    return lang === 'en'
      ? 'Owner face not found — please face the camera while raising hands'
      : lang === 'cn'
        ? '未检测到本人面部，请在举手时直视摄像头'
        : 'ไม่พบใบหน้าเจ้าของบัญชี กรุณามองกล้องขณะยกมือ';
  }
  if (status === 'IMPOSTOR_FACE') {
    const cleanName =
      (ownerName ?? '').trim() ||
      (lang === 'en' ? 'account owner' : lang === 'cn' ? '账户本人' : 'เจ้าของบัญชี');
    return lang === 'en'
      ? `Identity mismatch — you are not the account owner (${cleanName})`
      : lang === 'cn'
        ? `身份不匹配 — 您不是账户本人 (${cleanName})，无法代为操作`
        : `คุณไม่ใช่เจ้าของบัญชี (${cleanName}) ไม่สามารถทำรายการแทนกันได้`;
  }
  if (status === 'INTRUDER_HAND') {
    return lang === 'en'
      ? 'Another person’s hand detected — only the account owner may raise hands'
      : lang === 'cn'
        ? '检测到他人手部，请仅由账户本人亲自举起双手'
        : 'ตรวจพบมือของบุคคลอื่น กรุณาให้เจ้าของบัญชียกมือด้วยตนเองเท่านั้น';
  }
  return null;
}

/**
 * Owner-bound touchless gesture gate mirroring the Face ID Verified Welcome screen:
 * Blocks all hand-raise loading bars (`gesture: 'none'`, `blocked: true`) whenever
 * multiple people, no owner face, an impostor face, or an external hand is detected.
 */
export function resolveOwnerGatedTouchlessGesture(
  input: OwnerGatedTouchlessGestureInput,
): OwnerGatedTouchlessGestureResult {
  const lang = input.lang ?? 'th';
  let sanitizedHands = input.hands;
  let sanitizedPose = input.pose ?? null;

  if (
    input.ownerFaceVerified &&
    input.faceCount === 1 &&
    input.ownerFaceBox &&
    (typeof input.poseCount !== 'number' || input.poseCount <= 1)
  ) {
    const box = input.ownerFaceBox;
    const layout = computeObjectCoverLayout(
      input.videoW,
      input.videoH,
      input.canvasW,
      input.canvasH,
    );
    const poseLinked = input.pose
      ? isPoseSkeletonLinkedToOwnerFace(input.pose, box, layout)
      : false;

    const raisedHands = input.hands.filter(isDeliberatelyRaisedHand);
    const acceptedHands: Array<ReadonlyArray<HandLandmarkPoint>> = [];
    const rejectedIntruderPalms: OwnerBoundPalmPoint[] = [];

    for (const h of raisedHands) {
      const anchor = h[9] ?? h[0];
      if (!anchor) continue;
      const sv = projectMirroredNormToCoverViewport(anchor.x, anchor.y, layout);
      const rp = projectRawNormToCoverCanvas(anchor.x, anchor.y, layout);
      const pt: OwnerBoundPalmPoint = {
        rawX: rp.x,
        rawY: rp.y,
        screenNormX: sv.x,
        screenNormY: sv.y,
      };

      if (Math.abs(sv.x - box.centerX) > OWNER_TOUCHLESS_MAX_WINGSPAN_FACE_W * box.width) {
        rejectedIntruderPalms.push(pt);
        continue;
      }

      if (sv.y > Math.min(0.86, box.yMax + 0.85 * box.height)) {
        continue;
      }

      if (poseLinked && input.pose && input.pose.length >= 21) {
        const isLeftSide = sv.x < box.centerX;
        const sh = input.pose[isLeftSide ? POSE_INDEX.LEFT_SHOULDER : POSE_INDEX.RIGHT_SHOULDER];
        const wr = input.pose[isLeftSide ? POSE_INDEX.LEFT_WRIST : POSE_INDEX.RIGHT_WRIST];
        if (sh && (sh.visibility ?? 0) >= 0.45 && wr && (wr.visibility ?? 0) >= 0.55) {
          const wrSv = projectMirroredNormToCoverViewport(wr.x, wr.y, layout);
          const ownerArmClearlyDown = wr.y > sh.y + 0.14;
          const handDetachedFromOwnerWrist =
            Math.hypot(sv.x - wrSv.x, sv.y - wrSv.y) > Math.max(0.18, 1.15 * box.width);
          if (ownerArmClearlyDown && handDetachedFromOwnerWrist) {
            rejectedIntruderPalms.push(pt);
            continue;
          }
        }
      }

      acceptedHands.push(h);
    }

    if (rejectedIntruderPalms.length > 0) {
      const alertText = formatTouchlessOwnerGuardText('INTRUDER_HAND', false, input.ownerName, lang);
      const intruderEval: OwnerBoundHandEvaluation = {
        status: 'INTRUDER_HAND',
        leftUp: false,
        rightUp: false,
        bothUp: false,
        singleOnly: false,
        intruderHandDetected: true,
        poseLinkedToOwner: poseLinked,
        alertBannerTh:
          formatTouchlessOwnerGuardText('INTRUDER_HAND', false, input.ownerName, 'th') ?? undefined,
        alertBannerEn:
          formatTouchlessOwnerGuardText('INTRUDER_HAND', false, input.ownerName, 'en') ?? undefined,
        alertBannerCn:
          formatTouchlessOwnerGuardText('INTRUDER_HAND', false, input.ownerName, 'cn') ?? undefined,
        intruderPalms: rejectedIntruderPalms,
      };
      return {
        gesture: 'none',
        leftRaised: false,
        rightRaised: false,
        blocked: true,
        verifying: false,
        status: 'INTRUDER_HAND',
        alertText,
        handEval: intruderEval,
      };
    }

    sanitizedHands = acceptedHands;

    if (
      box.height < OWNER_TOUCHLESS_CLOSE_FACE_H &&
      poseLinked &&
      input.pose &&
      input.pose.length >= 21
    ) {
      const clonedPose = input.pose.map((pt) => ({ ...pt }));
      for (const side of ['left', 'right'] as const) {
        const shIdx = side === 'left' ? POSE_INDEX.LEFT_SHOULDER : POSE_INDEX.RIGHT_SHOULDER;
        const elIdx = side === 'left' ? POSE_INDEX.LEFT_ELBOW : POSE_INDEX.RIGHT_ELBOW;
        const wrIdx = side === 'left' ? POSE_INDEX.LEFT_WRIST : POSE_INDEX.RIGHT_WRIST;
        const sh = clonedPose[shIdx];
        const el = clonedPose[elIdx];
        const wr = clonedPose[wrIdx];
        if (!wr) continue;

        const wrSv = projectMirroredNormToCoverViewport(wr.x, wr.y, layout);
        const shoulderVisible = Boolean(sh && (sh.visibility ?? 0) >= 0.5);
        const wristVisible = (wr.visibility ?? 0) >= 0.55;
        const wristRaisedAboveShoulder = Boolean(sh && wr.y <= sh.y - 0.04);
        const elbowLowDrop = Boolean(
          sh && el && (el.visibility ?? 0) >= 0.45 && el.y > sh.y + 0.06,
        );
        const reachDist = sh ? Math.hypot(wr.x - sh.x, wr.y - sh.y) : Infinity;
        const reachTooFar =
          reachDist > Math.max(0.28, OWNER_TOUCHLESS_FAR_POSE_MAX_REACH_FACE_W * box.width);
        const outsideWingspan =
          Math.abs(wrSv.x - box.centerX) > OWNER_TOUCHLESS_MAX_WINGSPAN_FACE_W * box.width;

        if (
          !shoulderVisible ||
          !wristVisible ||
          !wristRaisedAboveShoulder ||
          elbowLowDrop ||
          reachTooFar ||
          outsideWingspan
        ) {
          clonedPose[wrIdx] = { ...wr, visibility: 0 };
        }
      }
      sanitizedPose = clonedPose;
    } else {
      sanitizedPose = null;
    }
  }

  const handEval = evaluateOwnerBoundKinematicHands({
    ownerFaceVerified: input.ownerFaceVerified,
    ownerFaceBox: input.ownerFaceBox,
    faceCount: input.faceCount,
    ownerName: input.ownerName,
    hands: sanitizedHands,
    pose: sanitizedPose,
    poseCount: input.poseCount,
    videoW: input.videoW,
    videoH: input.videoH,
    canvasW: input.canvasW,
    canvasH: input.canvasH,
  });

  const isBlocked =
    handEval.status === 'IMPOSTOR_FACE' ||
    handEval.status === 'NO_OWNER_FACE' ||
    handEval.status === 'MULTI_PERSON' ||
    handEval.status === 'INTRUDER_HAND';

  if (handEval.status === 'IMPOSTOR_FACE' && !input.hasCompletedFirstVerify) {
    return {
      gesture: 'none',
      leftRaised: false,
      rightRaised: false,
      blocked: true,
      verifying: true,
      status: handEval.status,
      alertText: formatTouchlessOwnerGuardText(handEval.status, true, input.ownerName, lang),
      handEval,
    };
  }

  if (isBlocked) {
    const alertText =
      lang === 'en'
        ? handEval.alertBannerEn ?? handEval.alertBannerTh ?? null
        : lang === 'cn'
          ? handEval.alertBannerCn ?? handEval.alertBannerTh ?? null
          : handEval.alertBannerTh ?? null;
    return {
      gesture: 'none',
      leftRaised: false,
      rightRaised: false,
      blocked: true,
      verifying: false,
      status: handEval.status,
      alertText,
      handEval,
    };
  }

  const leftRaised = handEval.leftUp;
  const rightRaised = handEval.rightUp;
  const gesture: DetectedHandGestureState =
    leftRaised && rightRaised
      ? 'both'
      : leftRaised
        ? 'left'
        : rightRaised
          ? 'right'
          : 'none';

  return {
    gesture,
    leftRaised,
    rightRaised,
    blocked: false,
    verifying: false,
    status: handEval.status,
    alertText: null,
    handEval,
  };
}

export function getTouchlessGestureCopy(
  gesture: TouchlessHandGesture,
  lang: ClinicalLang = 'th',
): TouchlessGestureCopy {
  if (gesture === 'left') {
    return {
      shortLabel:
        lang === 'en' ? 'Left Hand' : lang === 'cn' ? '举左手' : 'ยกมือซ้าย',
      holdInstruction:
        lang === 'en'
          ? 'Raise LEFT hand to select'
          : lang === 'cn'
            ? '举起左手保持选择'
            : 'ยกมือซ้ายค้างไว้',
      detectedPrompt:
        lang === 'en'
          ? 'Left hand detected — holding...'
          : lang === 'cn'
            ? '已检测到左手 — 保持中...'
            : 'ตรวจพบยกมือซ้าย — ค้างไว้สักครู่...',
      badgeClass: 'border-sky-300 bg-sky-100 text-sky-900',
      badgeOnDarkClass: 'border-white/40 bg-white/20 text-white',
      fillBarClass: 'bg-sky-400/35',
      activeRingClass: 'ring-4 ring-sky-400/70 scale-[1.015]',
    };
  }
  if (gesture === 'right') {
    return {
      shortLabel:
        lang === 'en' ? 'Right Hand' : lang === 'cn' ? '举右手' : 'ยกมือขวา',
      holdInstruction:
        lang === 'en'
          ? 'Raise RIGHT hand to select'
          : lang === 'cn'
            ? '举起右手保持选择'
            : 'ยกมือขวาค้างไว้',
      detectedPrompt:
        lang === 'en'
          ? 'Right hand detected — holding...'
          : lang === 'cn'
            ? '已检测到右手 — 保持中...'
            : 'ตรวจพบยกมือขวา — ค้างไว้สักครู่...',
      badgeClass: 'border-emerald-300 bg-emerald-100 text-emerald-900',
      badgeOnDarkClass: 'border-white/40 bg-white/20 text-white',
      fillBarClass: 'bg-emerald-400/35',
      activeRingClass: 'ring-4 ring-emerald-400/70 scale-[1.015]',
    };
  }
  return {
    shortLabel:
      lang === 'en' ? 'Both Hands' : lang === 'cn' ? '举双手' : 'ยกสองมือ',
    holdInstruction:
      lang === 'en'
        ? 'Raise BOTH hands to select'
        : lang === 'cn'
          ? '举起双手保持选择'
          : 'ยกสองมือค้างไว้',
    detectedPrompt:
      lang === 'en'
        ? 'Both hands detected — holding...'
        : lang === 'cn'
          ? '已检测到双手 — 保持中...'
          : 'ตรวจพบยกสองมือ — ค้างไว้สักครู่...',
    badgeClass: 'border-amber-300 bg-amber-100 text-amber-900',
    badgeOnDarkClass: 'border-white/40 bg-white/20 text-white',
    fillBarClass: 'bg-amber-400/35',
    activeRingClass: 'ring-4 ring-amber-400/75 scale-[1.015]',
  };
}

export interface TouchlessActionStepInput {
  detectedGesture: DetectedHandGestureState;
  allowedGestures: readonly TouchlessHandGesture[];
  nowMs: number;
  dtMs: number;
}

export interface TouchlessActionStepOutput {
  activeGesture: DetectedHandGestureState;
  progress: Record<TouchlessHandGesture, number>;
  triggeredGesture: TouchlessHandGesture | null;
  waitingForHandLower: boolean;
}

/**
 * Pure 60FPS state machine for smooth multi-gesture hold confirmation with:
 * - Glitch grace window (transient 1-2 frame dropouts don't wipe hold progress)
 * - Smooth exponential fill & decay curves across all 3 gestures
 * - Mandatory neutral-hand release after every trigger or screen switch so a raised hand
 *   never accidentally triggers a button on the next screen or modal.
 */
export class TouchlessHandActionTracker {
  private readonly holdMs: number;
  private readonly glitchGraceMs: number;
  private readonly neutralReleaseMs: number;
  private readonly postTriggerCooldownMs: number;

  private activeGesture: DetectedHandGestureState = 'none';
  private activeHoldMs = 0;
  private dropoutElapsedMs = 0;
  private waitingForHandLower = false;
  private neutralElapsedMs = 0;
  private lockedUntilMs = 0;
  private smoothProgress: Record<TouchlessHandGesture, number> = {
    left: 0,
    right: 0,
    both: 0,
  };

  constructor(options?: {
    holdMs?: number;
    glitchGraceMs?: number;
    neutralReleaseMs?: number;
    postTriggerCooldownMs?: number;
  }) {
    this.holdMs = Math.max(250, options?.holdMs ?? TOUCHLESS_ACTION_HOLD_MS);
    this.glitchGraceMs = Math.max(0, options?.glitchGraceMs ?? TOUCHLESS_ACTION_GLITCH_GRACE_MS);
    this.neutralReleaseMs = Math.max(
      0,
      options?.neutralReleaseMs ?? TOUCHLESS_ACTION_NEUTRAL_RELEASE_MS,
    );
    this.postTriggerCooldownMs = Math.max(
      0,
      options?.postTriggerCooldownMs ?? TOUCHLESS_ACTION_POST_TRIGGER_COOLDOWN_MS,
    );
  }

  /**
   * Resets active progress cleanly. When `requireHandLower` is true (e.g. after a trigger
   * or switching between Screen 1 and Screen 2), waits until the user lowers their hand
   * briefly before accepting a new gesture.
   */
  reset(nowMs = 0, requireHandLower = false): void {
    this.activeGesture = 'none';
    this.activeHoldMs = 0;
    this.dropoutElapsedMs = 0;
    this.smoothProgress = { left: 0, right: 0, both: 0 };
    this.waitingForHandLower = requireHandLower;
    this.neutralElapsedMs = 0;
    this.lockedUntilMs = requireHandLower ? nowMs + this.postTriggerCooldownMs : 0;
  }

  step(input: TouchlessActionStepInput): TouchlessActionStepOutput {
    const dt = Math.max(1, Math.min(120, Number.isFinite(input.dtMs) ? input.dtMs : 16));
    const allowedSet = new Set(input.allowedGestures);
    const detected =
      input.detectedGesture !== 'none' && allowedSet.has(input.detectedGesture)
        ? input.detectedGesture
        : 'none';

    if (this.waitingForHandLower) {
      // Decay any lingering bars smoothly to 0 while waiting for the user to lower their hand
      this.decayAllProgress(dt);
      if (input.detectedGesture === 'none') {
        this.neutralElapsedMs += dt;
        if (this.neutralElapsedMs >= this.neutralReleaseMs) {
          this.waitingForHandLower = false;
          this.neutralElapsedMs = 0;
        }
      } else {
        this.neutralElapsedMs = 0;
        // Also unlock once full safety cooldown has passed ONLY if they lowered or switched cleanly
        if (this.lockedUntilMs > 0 && input.nowMs >= this.lockedUntilMs + 1200) {
          this.waitingForHandLower = false;
        }
      }
      return {
        activeGesture: 'none',
        progress: { ...this.smoothProgress },
        triggeredGesture: null,
        waitingForHandLower: this.waitingForHandLower,
      };
    }

    if (detected !== 'none') {
      if (this.activeGesture === detected) {
        this.dropoutElapsedMs = 0;
        this.activeHoldMs = Math.min(this.holdMs, this.activeHoldMs + dt);
      } else {
        // Switching directly to a different gesture (e.g., left -> both as second hand rises)
        this.activeGesture = detected;
        this.activeHoldMs = dt;
        this.dropoutElapsedMs = 0;
      }
    } else if (this.activeGesture !== 'none') {
      this.dropoutElapsedMs += dt;
      if (this.dropoutElapsedMs > this.glitchGraceMs) {
        this.activeGesture = 'none';
        this.activeHoldMs = 0;
        this.dropoutElapsedMs = 0;
      }
    }

    const rawActiveProgress =
      this.activeGesture !== 'none' ? Math.min(1, this.activeHoldMs / this.holdMs) : 0;

    // 60FPS critically-damped visual smoothing for silky progress bars
    const riseAlpha = 1 - Math.exp(-dt / 55);
    const decayAlpha = 1 - Math.exp(-dt / 85);
    for (const g of ALL_TOUCHLESS_HAND_GESTURES) {
      const target = g === this.activeGesture ? rawActiveProgress : 0;
      const alpha = target >= this.smoothProgress[g] ? riseAlpha : decayAlpha;
      const nextVal = this.smoothProgress[g] + (target - this.smoothProgress[g]) * alpha;
      this.smoothProgress[g] = nextVal < 0.004 && target === 0 ? 0 : Math.min(1, nextVal);
    }

    let triggeredGesture: TouchlessHandGesture | null = null;
    if (this.activeGesture !== 'none' && this.activeHoldMs >= this.holdMs) {
      triggeredGesture = this.activeGesture;
      this.smoothProgress[triggeredGesture] = 1;
      // Lock immediately and require brief hand lower before next trigger
      this.activeGesture = 'none';
      this.activeHoldMs = 0;
      this.dropoutElapsedMs = 0;
      this.waitingForHandLower = true;
      this.neutralElapsedMs = 0;
      this.lockedUntilMs = input.nowMs + this.postTriggerCooldownMs;
    }

    return {
      activeGesture: triggeredGesture ?? this.activeGesture,
      progress: { ...this.smoothProgress },
      triggeredGesture,
      waitingForHandLower: this.waitingForHandLower,
    };
  }

  private decayAllProgress(dt: number): void {
    const decayAlpha = 1 - Math.exp(-dt / 70);
    for (const g of ALL_TOUCHLESS_HAND_GESTURES) {
      const next = this.smoothProgress[g] * (1 - decayAlpha);
      this.smoothProgress[g] = next < 0.005 ? 0 : next;
    }
  }
}

