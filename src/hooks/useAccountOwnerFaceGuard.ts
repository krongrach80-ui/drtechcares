import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import {
  computePatchZnccScore,
  computeVectorPairMetrics,
  extractFacePatchSignature384FromRgba,
  flipPatch384Horizontally,
  isNonNegativeRelu6Vector,
} from '@drtechcares/smart-biometric-core';
import {
  cosineSimilarityNormalized,
  extractAllCanonicalFaceDescriptors,
  extractCanonicalFaceDescriptor,
  isValidNeuralEmbedding,
  normalizeImageDataLuminance,
  normalizeVector,
  type DetectedCanonicalFaceEntry,
} from '../lib/biometricEngine';
import {
  computeObjectCoverLayout,
  projectMirroredNormToCoverViewport,
  type OwnerBiometricTemplate,
} from '../lib/ownerBiometricLock';

export type AccountOwnerIdentityStatus =
  | 'VERIFIED_OWNER'
  | 'UNAUTHORIZED_PERSON'
  | 'NO_OWNER_FACE';

export interface NormalizedFaceBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MirroredOverlayFaceBox {
  leftPct: number;
  topPct: number;
  widthPct: number;
  heightPct: number;
}

export interface AccountOwnerGuardMachineState {
  identityStatus: AccountOwnerIdentityStatus;
  canExercise: boolean;
  similarity: number;
  mismatchStreak: number;
  lastFaceSeenAtMs: number;
  trackedRawBox: NormalizedFaceBox | null;
  faceCount: number;
  unauthorizedSinceMs: number | null;
}

export interface AccountOwnerGuardFrameEvaluation {
  matchedOwner: boolean;
  /** True when similarity stays safely inside the verified-owner keep-alive hysteresis band during exercise motion/backlight. */
  keepAliveMatched?: boolean;
  /** True when similarity falls clearly in stranger territory rather than borderline lighting dip. */
  isClearImpostor?: boolean;
  /** Best similarity against the immutable enrolled owner template (used to gate session anchor admission). */
  enrolledBestSimilarity?: number;
  /** Best mean-centered cosine against the immutable enrolled owner template (for ReLU6 drift prevention). */
  enrolledBestCenteredCosine?: number;
  /** Best Euclidean L2 distance against the immutable enrolled owner template (for ReLU6 drift prevention). */
  enrolledBestL2Dist?: number;
  /** Best mean-centered cosine across owner + session anchors (crucial for non-negative ReLU6 1024-D vectors). */
  bestCenteredCosine?: number;
  /** True when evaluated vectors are non-negative ReLU6 (e.g. Human faceres 1024-D). */
  isRelu6?: boolean;
  /** Optional 384-D inner-face appearance ZNCC score when both owner and probe patches are present. */
  patchZncc?: number | null;
  /** Live normalized embedding of the strongest matching owner face (for online room-lighting anchor bank). */
  matchedEmbedding?: number[] | null;
  bestSimilarity: number;
  trackedRawBox: NormalizedFaceBox | null;
  faceCount: number;
  hasEvaluatedEmbedding: boolean;
}

export interface AccountOwnerFaceGuardResult {
  active: boolean;
  identityStatus: AccountOwnerIdentityStatus;
  canExercise: boolean;
  similarity: number;
  trackedRawBox: NormalizedFaceBox | null;
  faceCount: number;
  effectiveThreshold: number;
  ownerEmbeddingCount: number;
}

export const OWNER_GUARD_INITIAL_CHECK_DELAY_MS = 120;
export const OWNER_GUARD_CHECK_INTERVAL_MS = 450;
export const OWNER_GUARD_MAX_CANVAS_WIDTH = 480;
export const OWNER_GUARD_ENHANCED_CROP_SIZE = 224;
export const OWNER_GUARD_MISMATCH_STREAK_REQUIRED = 2;
export const OWNER_GUARD_BORDERLINE_STREAK_REQUIRED = 4;
export const OWNER_GUARD_NO_FACE_GRACE_MS = 2500;
export const OWNER_GUARD_DEFAULT_BASE_THRESHOLD = 0.72;
export const OWNER_GUARD_MIN_MATCH_THRESHOLD = 0.66;
export const OWNER_GUARD_THRESHOLD_MARGIN = 0.04;
export const OWNER_GUARD_KEEP_ALIVE_HYSTERESIS_DROP = 0.12;
export const OWNER_GUARD_KEEP_ALIVE_FLOOR = 0.54;
export const OWNER_GUARD_CLEAR_IMPOSTOR_CEILING = 0.48;
export const OWNER_GUARD_MIN_CONFIDENCE_FOR_LOCKOUT = 0.50;
export const OWNER_GUARD_MIN_FOREGROUND_BOX_W = 0.08;
export const OWNER_GUARD_MIN_FOREGROUND_BOX_H = 0.09;
export const OWNER_GUARD_MAX_SESSION_ANCHORS = 8;
export const OWNER_GUARD_VOICE_COOLDOWN_MS = 6000;

/**
 * Strict ReLU6 non-negative 1024-D thresholds (`@vladmandic/human` faceres):
 * Two unrelated people in the positive ReLU6 orthant routinely score ~0.65-0.79 raw cosine,
 * so mean-centered cosine + Euclidean L2 + optional 384-D inner-face appearance ZNCC are mandatory.
 */
export const OWNER_GUARD_RELU6_RAW_THRESHOLD = 0.83;
export const OWNER_GUARD_RELU6_CENTERED_THRESHOLD = 0.74;
export const OWNER_GUARD_RELU6_MAX_L2_DIST = 0.58;
export const OWNER_GUARD_RELU6_STRONG_RAW_THRESHOLD = 0.89;
export const OWNER_GUARD_RELU6_STRONG_CENTERED_THRESHOLD = 0.83;
export const OWNER_GUARD_RELU6_KEEP_ALIVE_RAW = 0.80;
export const OWNER_GUARD_RELU6_KEEP_ALIVE_CENTERED = 0.68;
export const OWNER_GUARD_RELU6_KEEP_ALIVE_MAX_L2 = 0.63;
export const OWNER_GUARD_RELU6_CLEAR_IMPOSTOR_RAW = 0.79;
export const OWNER_GUARD_RELU6_CLEAR_IMPOSTOR_CENTERED = 0.62;
export const OWNER_GUARD_RELU6_ANCHOR_RAW = 0.87;
export const OWNER_GUARD_RELU6_ANCHOR_CENTERED = 0.80;
export const OWNER_GUARD_RELU6_ANCHOR_MAX_L2 = 0.51;
export const OWNER_GUARD_PATCH384_MIN_ZNCC = 0.42;
export const OWNER_GUARD_PATCH384_STRONG_NEURAL_MIN_ZNCC = 0.25;
export const OWNER_GUARD_PATCH384_KEEP_ALIVE_ZNCC = 0.34;
export const OWNER_GUARD_PATCH384_CLEAR_IMPOSTOR_ZNCC = 0.30;
export const OWNER_GUARD_UNAUTHORIZED_TTS_TH =
  'ตรวจพบบุคคลอื่นหน้ากล้องครับ ระบบระงับการนับรอบชั่วคราว กรุณาให้เจ้าของบัญชีเป็นผู้ทำกายภาพบำบัดนะครับ';

/**
 * Computes the continuous exercise-session owner match threshold:
 * `Math.max(0.66, baseMatchThreshold - 0.04)` so natural exercise head tilts
 * remain smooth while clearly rejecting unauthorized individuals.
 */
export function computeOwnerGuardMatchThreshold(
  baseMatchThreshold: number = OWNER_GUARD_DEFAULT_BASE_THRESHOLD,
): number {
  const safeBase = Number.isFinite(baseMatchThreshold)
    ? baseMatchThreshold
    : OWNER_GUARD_DEFAULT_BASE_THRESHOLD;
  return Number(
    Math.max(OWNER_GUARD_MIN_MATCH_THRESHOLD, safeBase - OWNER_GUARD_THRESHOLD_MARGIN).toFixed(4),
  );
}

/**
 * Computes the hysteresis keep-alive floor for an ALREADY verified account owner during active
 * physical therapy (head tilts, arm passing near face, overhead ceiling backlight).
 * Unlocking from UNAUTHORIZED_PERSON still requires the full `computeOwnerGuardMatchThreshold`.
 */
export function computeOwnerGuardKeepAliveThreshold(
  baseMatchThreshold: number = OWNER_GUARD_DEFAULT_BASE_THRESHOLD,
): number {
  const matchThreshold = computeOwnerGuardMatchThreshold(baseMatchThreshold);
  return Number(
    Math.max(
      OWNER_GUARD_KEEP_ALIVE_FLOOR,
      matchThreshold - OWNER_GUARD_KEEP_ALIVE_HYSTERESIS_DROP,
    ).toFixed(4),
  );
}

/**
 * Collects ALL valid L2-normalized reference embeddings belonging exclusively to the
 * logged-in account owner (`masterEmbedding`, all 5 `angleEmbeddings`, and `exemplarEmbeddings`).
 */
export function collectOwnerReferenceEmbeddings(
  ownerBiometrics?: OwnerBiometricTemplate | null,
): number[][] {
  if (!ownerBiometrics) return [];
  const rawList: Array<readonly number[] | undefined | null> = [
    ownerBiometrics.masterEmbedding,
    ownerBiometrics.angleEmbeddings?.center,
    ownerBiometrics.angleEmbeddings?.left,
    ownerBiometrics.angleEmbeddings?.right,
    ownerBiometrics.angleEmbeddings?.up,
    ownerBiometrics.angleEmbeddings?.down,
    ...(ownerBiometrics.exemplarEmbeddings ?? []),
  ];

  const collected: number[][] = [];
  let expectedDim = 0;
  for (const candidate of rawList) {
    if (!candidate || !isValidNeuralEmbedding(candidate, 128)) continue;
    if (expectedDim === 0) {
      expectedDim = candidate.length;
    }
    if (candidate.length !== expectedDim) continue;
    const norm = normalizeVector(candidate);
    if (norm.length === expectedDim) {
      collected.push(norm);
    }
  }
  return collected;
}

/**
 * Evaluates all detected faces in the current camera frame against the logged-in
 * account owner's exclusive embedding bank (`master` + `5 angles` + `exemplars`) plus
 * optional verified in-session room-lighting anchors.
 *
 * Anti-false-lockout safeguards during physical therapy:
 * - Low-confidence/motion-blurred detections (`score < 0.62`) and tiny distant background
 *   faces (`width < 0.08` or `height < 0.09`) never falsely trigger `UNAUTHORIZED_PERSON`.
 * - Reports `keepAliveMatched` (`>= max(0.54, threshold - 0.12)`) so an already verified
 *   owner experiencing brief backlight/head-turn dips stays smoothly verified, while real
 *   strangers (`< 0.48`, high confidence foreground) still lock out immediately.
 */
export function evaluateDetectedFacesAgainstOwner(params: {
  faces: readonly DetectedCanonicalFaceEntry[];
  ownerEmbeddings: readonly (readonly number[])[];
  sessionAnchorEmbeddings?: readonly (readonly number[])[];
  baseMatchThreshold?: number;
  ownerAppearancePatch384?: readonly number[] | null;
  probeAppearancePatch384?: readonly number[] | null;
}): AccountOwnerGuardFrameEvaluation {
  const {
    faces,
    ownerEmbeddings,
    sessionAnchorEmbeddings = [],
    ownerAppearancePatch384 = null,
    probeAppearancePatch384 = null,
  } = params;
  const threshold = computeOwnerGuardMatchThreshold(params.baseMatchThreshold);
  const keepAliveThreshold = computeOwnerGuardKeepAliveThreshold(params.baseMatchThreshold);
  if (!faces || faces.length === 0) {
    return {
      matchedOwner: false,
      keepAliveMatched: false,
      isClearImpostor: false,
      enrolledBestSimilarity: 0,
      enrolledBestCenteredCosine: 0,
      enrolledBestL2Dist: Number.POSITIVE_INFINITY,
      bestCenteredCosine: 0,
      isRelu6: false,
      patchZncc: null,
      matchedEmbedding: null,
      bestSimilarity: 0,
      trackedRawBox: null,
      faceCount: 0,
      hasEvaluatedEmbedding: false,
    };
  }
  if (!ownerEmbeddings || ownerEmbeddings.length === 0) {
    return {
      matchedOwner: true,
      keepAliveMatched: true,
      isClearImpostor: false,
      enrolledBestSimilarity: 1,
      enrolledBestCenteredCosine: 1,
      enrolledBestL2Dist: 0,
      bestCenteredCosine: 1,
      isRelu6: false,
      patchZncc: null,
      matchedEmbedding: null,
      bestSimilarity: 1,
      trackedRawBox: faces[0]?.box ?? null,
      faceCount: faces.length,
      hasEvaluatedEmbedding: false,
    };
  }

  const targetDim = ownerEmbeddings[0].length;
  const ownerIsRelu6 = isNonNegativeRelu6Vector(ownerEmbeddings[0]);
  const hasPatchPair = Boolean(
    ownerAppearancePatch384 &&
      probeAppearancePatch384 &&
      ownerAppearancePatch384.length === 384 &&
      probeAppearancePatch384.length === 384,
  );
  const patchZncc = hasPatchPair
    ? Math.max(
        computePatchZnccScore(probeAppearancePatch384!, ownerAppearancePatch384!),
        computePatchZnccScore(
          flipPatch384Horizontally(probeAppearancePatch384!),
          ownerAppearancePatch384!,
        ),
      )
    : null;

  let bestOwnerMatch: {
    similarity: number;
    centeredCosine: number;
    enrolledSim: number;
    enrolledCentered: number;
    enrolledL2: number;
    isRelu6: boolean;
    box: NormalizedFaceBox | null;
    embedding: number[];
  } | null = null;
  let bestKeepAliveMatch: {
    similarity: number;
    centeredCosine: number;
    enrolledSim: number;
    enrolledCentered: number;
    enrolledL2: number;
    isRelu6: boolean;
    box: NormalizedFaceBox | null;
  } | null = null;
  let highestForegroundSim = -1;
  let highestForegroundCentered = -1;
  let highestForegroundClearImpostor = false;
  let highestForegroundIsRelu6 = ownerIsRelu6;
  let highestEnrolledSim = -1;
  let highestEnrolledCentered = -1;
  let lowestEnrolledL2 = Number.POSITIVE_INFINITY;
  let largestForegroundBox: NormalizedFaceBox | null = null;
  let largestForegroundArea = -1;
  let hasClearForegroundEmbedding = false;

  for (const face of faces) {
    const isTinyBackground =
      Boolean(face.box) &&
      (face.box!.width < OWNER_GUARD_MIN_FOREGROUND_BOX_W ||
        face.box!.height < OWNER_GUARD_MIN_FOREGROUND_BOX_H);
    const area = face.box ? face.box.width * face.box.height : 0;
    const isLowConfidence =
      typeof face.score === 'number' &&
      Number.isFinite(face.score) &&
      face.score > 0 &&
      face.score < OWNER_GUARD_MIN_CONFIDENCE_FOR_LOCKOUT;

    if (face.box && !isTinyBackground && area > largestForegroundArea) {
      largestForegroundArea = area;
      largestForegroundBox = face.box;
    }

    if (!face.embedding || face.embedding.length !== targetDim) {
      continue;
    }
    const probeNorm = normalizeVector(face.embedding);
    const isRelu6Face = ownerIsRelu6 && isNonNegativeRelu6Vector(probeNorm);

    let enrolledSim = -1;
    let enrolledCentered = -1;
    let enrolledL2 = Number.POSITIVE_INFINITY;
    let enrolledRank = -Infinity;

    for (const ref of ownerEmbeddings) {
      if (ref.length !== targetDim) continue;
      if (isRelu6Face) {
        const m = computeVectorPairMetrics(probeNorm, ref);
        const rank = m.centeredCosine * 0.65 + m.rawCosine * 0.35;
        if (rank > enrolledRank) {
          enrolledRank = rank;
          enrolledSim = m.rawCosine;
          enrolledCentered = m.centeredCosine;
          enrolledL2 = m.l2Dist;
        }
      } else {
        const sim = cosineSimilarityNormalized(probeNorm, ref);
        if (sim > enrolledSim) {
          enrolledSim = sim;
          enrolledCentered = sim;
          enrolledL2 = Math.sqrt(Math.max(0, 2 - 2 * Math.max(-1, Math.min(1, sim))));
          enrolledRank = sim;
        }
      }
    }

    let faceBestSim = enrolledSim;
    let faceBestCentered = enrolledCentered;
    let faceBestL2 = enrolledL2;
    let faceBestRank = enrolledRank;

    for (const anchor of sessionAnchorEmbeddings) {
      if (anchor.length !== targetDim) continue;
      if (isRelu6Face) {
        const m = computeVectorPairMetrics(probeNorm, anchor);
        const rank = m.centeredCosine * 0.65 + m.rawCosine * 0.35;
        if (rank > faceBestRank) {
          faceBestRank = rank;
          faceBestSim = m.rawCosine;
          faceBestCentered = m.centeredCosine;
          faceBestL2 = m.l2Dist;
        }
      } else {
        const sim = cosineSimilarityNormalized(probeNorm, anchor);
        if (sim > faceBestSim) {
          faceBestSim = sim;
          faceBestCentered = sim;
          faceBestL2 = Math.sqrt(Math.max(0, 2 - 2 * Math.max(-1, Math.min(1, sim))));
          faceBestRank = sim;
        }
      }
    }

    if (enrolledSim > highestEnrolledSim) {
      highestEnrolledSim = enrolledSim;
      highestEnrolledCentered = enrolledCentered;
      lowestEnrolledL2 = enrolledL2;
    }

    let faceMatchedOwner = false;
    let faceKeepAliveMatched = false;
    let faceClearImpostor = false;

    if (isRelu6Face) {
      const strongNeural =
        faceBestSim >= OWNER_GUARD_RELU6_STRONG_RAW_THRESHOLD &&
        faceBestCentered >= OWNER_GUARD_RELU6_STRONG_CENTERED_THRESHOLD &&
        faceBestL2 <= OWNER_GUARD_RELU6_MAX_L2_DIST;
      const patchMatchOk =
        !hasPatchPair ||
        (strongNeural
          ? patchZncc! >= OWNER_GUARD_PATCH384_STRONG_NEURAL_MIN_ZNCC
          : patchZncc! >= OWNER_GUARD_PATCH384_MIN_ZNCC);
      const patchKeepAliveOk =
        !hasPatchPair || patchZncc! >= OWNER_GUARD_PATCH384_KEEP_ALIVE_ZNCC;

      faceMatchedOwner =
        faceBestSim >= OWNER_GUARD_RELU6_RAW_THRESHOLD &&
        faceBestCentered >= OWNER_GUARD_RELU6_CENTERED_THRESHOLD &&
        faceBestL2 <= OWNER_GUARD_RELU6_MAX_L2_DIST &&
        patchMatchOk;
      faceKeepAliveMatched =
        !isTinyBackground &&
        faceBestSim >= OWNER_GUARD_RELU6_KEEP_ALIVE_RAW &&
        faceBestCentered >= OWNER_GUARD_RELU6_KEEP_ALIVE_CENTERED &&
        faceBestL2 <= OWNER_GUARD_RELU6_KEEP_ALIVE_MAX_L2 &&
        patchKeepAliveOk;
      faceClearImpostor =
        faceBestSim < OWNER_GUARD_RELU6_CLEAR_IMPOSTOR_RAW ||
        faceBestCentered < OWNER_GUARD_RELU6_CLEAR_IMPOSTOR_CENTERED ||
        (hasPatchPair &&
          patchZncc! < OWNER_GUARD_PATCH384_CLEAR_IMPOSTOR_ZNCC &&
          faceBestCentered < OWNER_GUARD_RELU6_STRONG_CENTERED_THRESHOLD);
    } else {
      const patchMatchOk = !hasPatchPair || patchZncc! >= OWNER_GUARD_PATCH384_MIN_ZNCC;
      const patchKeepAliveOk =
        !hasPatchPair || patchZncc! >= OWNER_GUARD_PATCH384_KEEP_ALIVE_ZNCC;
      faceMatchedOwner = faceBestSim >= threshold && patchMatchOk;
      faceKeepAliveMatched =
        !isTinyBackground && faceBestSim >= keepAliveThreshold && patchKeepAliveOk;
      faceClearImpostor =
        faceBestSim < OWNER_GUARD_CLEAR_IMPOSTOR_CEILING ||
        (hasPatchPair && patchZncc! < OWNER_GUARD_PATCH384_CLEAR_IMPOSTOR_ZNCC);
    }

    // Any face matching the owner (even slightly blurred or far) unlocks cleanly
    if (faceMatchedOwner) {
      if (!bestOwnerMatch || faceBestSim > bestOwnerMatch.similarity) {
        bestOwnerMatch = {
          similarity: faceBestSim,
          centeredCosine: faceBestCentered,
          enrolledSim,
          enrolledCentered,
          enrolledL2,
          isRelu6: isRelu6Face,
          box: face.box ?? largestForegroundBox,
          embedding: probeNorm,
        };
      }
    } else if (faceKeepAliveMatched) {
      if (!bestKeepAliveMatch || faceBestSim > bestKeepAliveMatch.similarity) {
        bestKeepAliveMatch = {
          similarity: faceBestSim,
          centeredCosine: faceBestCentered,
          enrolledSim,
          enrolledCentered,
          enrolledL2,
          isRelu6: isRelu6Face,
          box: face.box ?? largestForegroundBox,
        };
      }
    }

    // Only crisp foreground faces count as a potential unauthorized impostor
    if (!isTinyBackground && !isLowConfidence) {
      hasClearForegroundEmbedding = true;
      if (faceBestSim > highestForegroundSim) {
        highestForegroundSim = faceBestSim;
        highestForegroundCentered = faceBestCentered;
        highestForegroundClearImpostor = faceClearImpostor;
        highestForegroundIsRelu6 = isRelu6Face;
      }
    }
  }

  if (bestOwnerMatch) {
    return {
      matchedOwner: true,
      keepAliveMatched: true,
      isClearImpostor: false,
      enrolledBestSimilarity: Math.max(0, Math.min(1, bestOwnerMatch.enrolledSim)),
      enrolledBestCenteredCosine: Math.max(-1, Math.min(1, bestOwnerMatch.enrolledCentered)),
      enrolledBestL2Dist: bestOwnerMatch.enrolledL2,
      bestCenteredCosine: Math.max(-1, Math.min(1, bestOwnerMatch.centeredCosine)),
      isRelu6: bestOwnerMatch.isRelu6,
      patchZncc,
      matchedEmbedding: bestOwnerMatch.embedding,
      bestSimilarity: Math.max(0, Math.min(1, bestOwnerMatch.similarity)),
      trackedRawBox: bestOwnerMatch.box,
      faceCount: faces.length,
      hasEvaluatedEmbedding: true,
    };
  }

  if (bestKeepAliveMatch) {
    return {
      matchedOwner: false,
      keepAliveMatched: true,
      isClearImpostor: false,
      enrolledBestSimilarity: Math.max(0, Math.min(1, bestKeepAliveMatch.enrolledSim)),
      enrolledBestCenteredCosine: Math.max(-1, Math.min(1, bestKeepAliveMatch.enrolledCentered)),
      enrolledBestL2Dist: bestKeepAliveMatch.enrolledL2,
      bestCenteredCosine: Math.max(-1, Math.min(1, bestKeepAliveMatch.centeredCosine)),
      isRelu6: bestKeepAliveMatch.isRelu6,
      patchZncc,
      matchedEmbedding: null,
      bestSimilarity: Math.max(0, Math.min(1, bestKeepAliveMatch.similarity)),
      trackedRawBox: bestKeepAliveMatch.box,
      faceCount: faces.length,
      hasEvaluatedEmbedding: hasClearForegroundEmbedding,
    };
  }

  const clampedSim = Math.max(0, Math.min(1, highestForegroundSim));
  return {
    matchedOwner: false,
    keepAliveMatched: false,
    isClearImpostor: hasClearForegroundEmbedding && highestForegroundClearImpostor,
    enrolledBestSimilarity: Math.max(0, Math.min(1, highestEnrolledSim)),
    enrolledBestCenteredCosine: Math.max(-1, Math.min(1, highestEnrolledCentered)),
    enrolledBestL2Dist: lowestEnrolledL2,
    bestCenteredCosine: Math.max(-1, Math.min(1, highestForegroundCentered)),
    isRelu6: highestForegroundIsRelu6,
    patchZncc,
    matchedEmbedding: null,
    bestSimilarity: clampedSim,
    trackedRawBox: largestForegroundBox,
    faceCount: faces.length,
    hasEvaluatedEmbedding: hasClearForegroundEmbedding,
  };
}

export function createInitialAccountOwnerGuardState(nowMs: number): AccountOwnerGuardMachineState {
  return {
    identityStatus: 'VERIFIED_OWNER',
    canExercise: true,
    similarity: 1,
    mismatchStreak: 0,
    lastFaceSeenAtMs: nowMs,
    trackedRawBox: null,
    faceCount: 0,
    unauthorizedSinceMs: null,
  };
}

/**
 * Pure 3-state anti-flicker identity state machine with exercise-motion hysteresis:
 * 1. `'VERIFIED_OWNER'` -> immediately unlocks exercise (`canExercise = true`) when `matchedOwner`,
 *    and stays smoothly verified inside the keep-alive band (`keepAliveMatched`) during head tilts
 *    or backlight shifts.
 * 2. `'UNAUTHORIZED_PERSON'` -> locks promptly after 2 consecutive clear-impostor checks (~900ms),
 *    or 4 consecutive borderline-gray-zone checks (~1.8s), preventing motion-blur false alarms.
 * 3. `'NO_OWNER_FACE'` -> allows a 2500ms grace buffer when no face is visible (e.g. arm crossing face).
 */
export function stepAccountOwnerGuardState(
  prev: AccountOwnerGuardMachineState,
  observation: AccountOwnerGuardFrameEvaluation & { nowMs: number },
): AccountOwnerGuardMachineState {
  const {
    nowMs,
    matchedOwner,
    keepAliveMatched = false,
    isClearImpostor,
    bestSimilarity,
    trackedRawBox,
    faceCount,
    hasEvaluatedEmbedding,
  } = observation;

  if (matchedOwner) {
    return {
      identityStatus: 'VERIFIED_OWNER',
      canExercise: true,
      similarity: bestSimilarity,
      mismatchStreak: 0,
      lastFaceSeenAtMs: nowMs,
      trackedRawBox,
      faceCount,
      unauthorizedSinceMs: null,
    };
  }

  // Exercise-motion hysteresis: when ALREADY verified as owner, staying inside the keep-alive band
  // (e.g. >= 0.56 under ceiling backlight or head turn) preserves continuous training with zero flicker.
  if (prev.identityStatus === 'VERIFIED_OWNER' && keepAliveMatched) {
    return {
      ...prev,
      identityStatus: 'VERIFIED_OWNER',
      canExercise: true,
      similarity: Math.max(bestSimilarity, prev.similarity * 0.7 + bestSimilarity * 0.3),
      mismatchStreak: 0,
      lastFaceSeenAtMs: nowMs,
      trackedRawBox: trackedRawBox ?? prev.trackedRawBox,
      faceCount,
      unauthorizedSinceMs: null,
    };
  }

  if (faceCount > 0 && hasEvaluatedEmbedding) {
    const nextStreak = prev.mismatchStreak + 1;
    const clearMismatch =
      isClearImpostor !== undefined
        ? isClearImpostor
        : bestSimilarity < OWNER_GUARD_CLEAR_IMPOSTOR_CEILING;
    const requiredStreak = clearMismatch
      ? OWNER_GUARD_MISMATCH_STREAK_REQUIRED
      : OWNER_GUARD_BORDERLINE_STREAK_REQUIRED;
    if (nextStreak >= requiredStreak) {
      return {
        identityStatus: 'UNAUTHORIZED_PERSON',
        canExercise: false,
        similarity: bestSimilarity,
        mismatchStreak: nextStreak,
        lastFaceSeenAtMs: nowMs,
        trackedRawBox,
        faceCount,
        unauthorizedSinceMs: prev.unauthorizedSinceMs ?? nowMs,
      };
    }
    return {
      ...prev,
      similarity: prev.identityStatus === 'VERIFIED_OWNER' ? prev.similarity : bestSimilarity,
      mismatchStreak: nextStreak,
      lastFaceSeenAtMs: nowMs,
      trackedRawBox: trackedRawBox ?? prev.trackedRawBox,
      faceCount,
    };
  }

  // Face present without extracted neural descriptor (transient blur): keep current grace state
  if (faceCount > 0 && !hasEvaluatedEmbedding) {
    return {
      ...prev,
      lastFaceSeenAtMs: nowMs,
      trackedRawBox: trackedRawBox ?? prev.trackedRawBox,
      faceCount,
    };
  }

  // No face detected in frame: enforce 1500ms grace buffer before locking to NO_OWNER_FACE
  const elapsedNoFaceMs = nowMs - prev.lastFaceSeenAtMs;
  if (elapsedNoFaceMs > OWNER_GUARD_NO_FACE_GRACE_MS) {
    return {
      identityStatus: 'NO_OWNER_FACE',
      canExercise: false,
      similarity: 0,
      mismatchStreak: 0,
      lastFaceSeenAtMs: prev.lastFaceSeenAtMs,
      trackedRawBox: null,
      faceCount: 0,
      unauthorizedSinceMs: null,
    };
  }

  return {
    ...prev,
    mismatchStreak: 0,
    trackedRawBox: null,
    faceCount: 0,
  };
}

/**
 * Projects a raw normalized face bounding box (`[0..1]` in video space) into mirrored
 * `object-cover` viewport percentage coordinates so the HTML/SVG face tracking box aligns
 * cleanly over `<video className="object-cover scale-x-[-1]" />`.
 */
export function projectRawFaceBoxToMirroredCover(
  rawBox: NormalizedFaceBox | null,
  videoW: number,
  videoH: number,
  containerW: number,
  containerH: number,
): MirroredOverlayFaceBox | null {
  if (!rawBox || videoW <= 0 || videoH <= 0 || containerW <= 0 || containerH <= 0) {
    return null;
  }
  const layout = computeObjectCoverLayout(videoW, videoH, containerW, containerH);
  const padX = rawBox.width * 0.08;
  const padY = rawBox.height * 0.1;
  const rxMin = Math.max(0, rawBox.x - padX);
  const rxMax = Math.min(1, rawBox.x + rawBox.width + padX);
  const ryMin = Math.max(0, rawBox.y - padY);
  const ryMax = Math.min(1, rawBox.y + rawBox.height + padY);

  const pRightMirrored = projectMirroredNormToCoverViewport(rxMax, ryMin, layout);
  const pLeftMirrored = projectMirroredNormToCoverViewport(rxMin, ryMax, layout);

  const left = Math.max(0, Math.min(0.95, Math.min(pRightMirrored.x, pLeftMirrored.x)));
  const right = Math.max(left + 0.04, Math.min(1, Math.max(pRightMirrored.x, pLeftMirrored.x)));
  const top = Math.max(0, Math.min(0.95, Math.min(pRightMirrored.y, pLeftMirrored.y)));
  const bottom = Math.max(top + 0.04, Math.min(1, Math.max(pRightMirrored.y, pLeftMirrored.y)));

  return {
    leftPct: Number((left * 100).toFixed(2)),
    topPct: Number((top * 100).toFixed(2)),
    widthPct: Number(((right - left) * 100).toFixed(2)),
    heightPct: Number(((bottom - top) * 100).toFixed(2)),
  };
}

export interface UseAccountOwnerFaceGuardOptions {
  enabled: boolean;
  videoRef: RefObject<HTMLVideoElement | null>;
  ownerBiometrics?: OwnerBiometricTemplate | null;
  baseMatchThreshold?: number;
  checkIntervalMs?: number;
}

/**
 * Non-blocking, mutex-locked continuous account-owner biometric verification hook.
 * Runs async 1024D face embedding checks every ~450ms on a 320px offscreen canvas
 * so 60FPS MediaPipe pose tracking and ROM calculation never stall.
 */
export function useAccountOwnerFaceGuard(
  options: UseAccountOwnerFaceGuardOptions,
): AccountOwnerFaceGuardResult {
  const {
    enabled,
    videoRef,
    ownerBiometrics,
    baseMatchThreshold = OWNER_GUARD_DEFAULT_BASE_THRESHOLD,
    checkIntervalMs = OWNER_GUARD_CHECK_INTERVAL_MS,
  } = options;

  const ownerEmbeddings = useMemo(
    () => collectOwnerReferenceEmbeddings(ownerBiometrics),
    [ownerBiometrics],
  );
  const effectiveThreshold = useMemo(
    () => computeOwnerGuardMatchThreshold(baseMatchThreshold),
    [baseMatchThreshold],
  );
  const isActive = enabled && ownerEmbeddings.length > 0;

  const [guardState, setGuardState] = useState<AccountOwnerGuardMachineState>(() =>
    createInitialAccountOwnerGuardState(Date.now()),
  );
  const stateRef = useRef<AccountOwnerGuardMachineState>(guardState);
  const isCheckingRef = useRef(false);
  const offscreenCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cropCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sessionAnchorsRef = useRef<number[][]>([]);
  const ownerEmbeddingsRef = useRef(ownerEmbeddings);
  ownerEmbeddingsRef.current = ownerEmbeddings;
  const ownerPatch384Ref = useRef<readonly number[] | null>(
    ownerBiometrics?.geometricRatios?.appearancePatch384?.length === 384
      ? ownerBiometrics.geometricRatios.appearancePatch384
      : null,
  );
  ownerPatch384Ref.current =
    ownerBiometrics?.geometricRatios?.appearancePatch384?.length === 384
      ? ownerBiometrics.geometricRatios.appearancePatch384
      : null;
  const baseThresholdRef = useRef(baseMatchThreshold);
  baseThresholdRef.current = baseMatchThreshold;

  const ownerIdentityKey = `${ownerBiometrics?.patientId ?? ''}:${ownerEmbeddings.length}`;

  useEffect(() => {
    const initial = createInitialAccountOwnerGuardState(Date.now());
    stateRef.current = initial;
    setGuardState(initial);
    isCheckingRef.current = false;
    sessionAnchorsRef.current = [];

    if (!isActive || typeof window === 'undefined' || typeof document === 'undefined') {
      return undefined;
    }

    let cancelled = false;

    const runSingleCheck = async () => {
      if (cancelled || isCheckingRef.current) return;
      const video = videoRef.current;
      if (!video || video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) {
        return;
      }

      isCheckingRef.current = true;
      try {
        let canvas = offscreenCanvasRef.current;
        if (!canvas) {
          canvas = document.createElement('canvas');
          offscreenCanvasRef.current = canvas;
        }
        const targetW = Math.min(OWNER_GUARD_MAX_CANVAS_WIDTH, video.videoWidth);
        const targetH = Math.max(
          160,
          Math.round(targetW * (video.videoHeight / Math.max(1, video.videoWidth))),
        );
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }
        const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
        if (!ctx) return;
        ctx.drawImage(video, 0, 0, targetW, targetH);

        const faces = await extractAllCanonicalFaceDescriptors(canvas);
        if (cancelled) return;

        let evaluation = evaluateDetectedFacesAgainstOwner({
          faces,
          ownerEmbeddings: ownerEmbeddingsRef.current,
          sessionAnchorEmbeddings: sessionAnchorsRef.current,
          baseMatchThreshold: baseThresholdRef.current,
        });

        // Stage 2: Full-Resolution Rust CLAHE/Retinex Backlight-Enhanced Face Crop + 384-D Appearance Cross-Check.
        // Runs whenever Stage 1 failed direct match (helps real owner under overhead backlight/distance) OR
        // whenever a moderate ReLU6 match needs 384-D inner-face appearance ZNCC confirmation against strangers.
        const hasOwnerPatch = Boolean(ownerPatch384Ref.current?.length === 384);
        const needsPatchCrossCheck =
          hasOwnerPatch &&
          evaluation.matchedOwner &&
          Boolean(evaluation.isRelu6) &&
          (evaluation.bestSimilarity < OWNER_GUARD_RELU6_STRONG_RAW_THRESHOLD ||
            (evaluation.bestCenteredCosine ?? 0) < OWNER_GUARD_RELU6_STRONG_CENTERED_THRESHOLD);
        if ((!evaluation.matchedOwner || needsPatchCrossCheck) && faces.length > 0) {
          const foregroundCandidate = faces
            .filter(
              (f) =>
                f.box &&
                f.box.width >= OWNER_GUARD_MIN_FOREGROUND_BOX_W &&
                f.box.height >= OWNER_GUARD_MIN_FOREGROUND_BOX_H,
            )
            .sort(
              (a, b) =>
                (b.box ? b.box.width * b.box.height : 0) -
                (a.box ? a.box.width * a.box.height : 0),
            )[0];

          if (foregroundCandidate?.box) {
            let cropCanvas = cropCanvasRef.current;
            if (!cropCanvas) {
              cropCanvas = document.createElement('canvas');
              cropCanvas.width = OWNER_GUARD_ENHANCED_CROP_SIZE;
              cropCanvas.height = OWNER_GUARD_ENHANCED_CROP_SIZE;
              cropCanvasRef.current = cropCanvas;
            }
            const cropCtx = cropCanvas.getContext('2d', { alpha: false, willReadFrequently: true });
            if (cropCtx) {
              const vw = video.videoWidth;
              const vh = video.videoHeight;
              const b = foregroundCandidate.box;
              const boxW = b.width * vw;
              const boxH = b.height * vh;
              const cx = (b.x + b.width * 0.5) * vw;
              const cy = (b.y + b.height * 0.5) * vh;
              const cropSize = Math.min(Math.min(vw, vh), Math.max(boxW, boxH) * 1.35);
              const sx = Math.max(0, Math.min(vw - cropSize, cx - cropSize * 0.5));
              const sy = Math.max(0, Math.min(vh - cropSize, cy - cropSize * 0.5));

              cropCtx.drawImage(
                video,
                sx,
                sy,
                cropSize,
                cropSize,
                0,
                0,
                OWNER_GUARD_ENHANCED_CROP_SIZE,
                OWNER_GUARD_ENHANCED_CROP_SIZE,
              );
              const imgData = cropCtx.getImageData(
                0,
                0,
                OWNER_GUARD_ENHANCED_CROP_SIZE,
                OWNER_GUARD_ENHANCED_CROP_SIZE,
              );
              normalizeImageDataLuminance(imgData);
              cropCtx.putImageData(imgData, 0, 0);
              const probePatch384 = hasOwnerPatch
                ? extractFacePatchSignature384FromRgba(imgData)
                : null;

              const enhanced = await extractCanonicalFaceDescriptor(cropCanvas);
              if (cancelled) return;
              if (enhanced.embedding && enhanced.embedding.length > 0) {
                const enhancedEval = evaluateDetectedFacesAgainstOwner({
                  faces: [
                    {
                      embedding: enhanced.embedding,
                      embeddingDim: enhanced.embeddingDim,
                      score: Math.max(foregroundCandidate.score, enhanced.score),
                      box: foregroundCandidate.box,
                    },
                  ],
                  ownerEmbeddings: ownerEmbeddingsRef.current,
                  sessionAnchorEmbeddings: sessionAnchorsRef.current,
                  baseMatchThreshold: baseThresholdRef.current,
                  ownerAppearancePatch384: ownerPatch384Ref.current,
                  probeAppearancePatch384: probePatch384,
                });
                if (
                  needsPatchCrossCheck ||
                  enhancedEval.matchedOwner ||
                  enhancedEval.bestSimilarity > evaluation.bestSimilarity ||
                  enhancedEval.isClearImpostor
                ) {
                  evaluation = {
                    ...enhancedEval,
                    faceCount: faces.length,
                    trackedRawBox: foregroundCandidate.box,
                  };
                }
              }
            }
          }
        }

        // Online Verified-Session Anchor Bank: only high-confidence matches against the
        // immutable enrolled owner template may enter the room-lighting bank (zero drift to strangers).
        const enrollThreshold = computeOwnerGuardMatchThreshold(baseThresholdRef.current) + 0.04;
        const canEnrollAnchor = evaluation.isRelu6
          ? (evaluation.enrolledBestSimilarity ?? 0) >= OWNER_GUARD_RELU6_ANCHOR_RAW &&
            (evaluation.enrolledBestCenteredCosine ?? 0) >= OWNER_GUARD_RELU6_ANCHOR_CENTERED &&
            (evaluation.enrolledBestL2Dist ?? Number.POSITIVE_INFINITY) <=
              OWNER_GUARD_RELU6_ANCHOR_MAX_L2 &&
            (evaluation.patchZncc === null ||
              evaluation.patchZncc === undefined ||
              evaluation.patchZncc >= 0.48)
          : (evaluation.enrolledBestSimilarity ?? 0) >= enrollThreshold;
        if (evaluation.matchedOwner && evaluation.matchedEmbedding && canEnrollAnchor) {
          const anchors = sessionAnchorsRef.current;
          const candidate = evaluation.matchedEmbedding;
          const tooRedundant = anchors.some(
            (existing) =>
              existing.length === candidate.length &&
              cosineSimilarityNormalized(existing, candidate) >= 0.965,
          );
          if (!tooRedundant) {
            if (anchors.length >= OWNER_GUARD_MAX_SESSION_ANCHORS) {
              anchors.shift();
            }
            anchors.push(candidate);
          }
        }

        const nextState = stepAccountOwnerGuardState(stateRef.current, {
          ...evaluation,
          nowMs: Date.now(),
        });
        const prev = stateRef.current;
        stateRef.current = nextState;

        const boxChanged =
          Boolean(prev.trackedRawBox) !== Boolean(nextState.trackedRawBox) ||
          (prev.trackedRawBox &&
            nextState.trackedRawBox &&
            (Math.abs(prev.trackedRawBox.x - nextState.trackedRawBox.x) > 0.008 ||
              Math.abs(prev.trackedRawBox.y - nextState.trackedRawBox.y) > 0.008 ||
              Math.abs(prev.trackedRawBox.width - nextState.trackedRawBox.width) > 0.008 ||
              Math.abs(prev.trackedRawBox.height - nextState.trackedRawBox.height) > 0.008));

        if (
          prev.identityStatus !== nextState.identityStatus ||
          prev.canExercise !== nextState.canExercise ||
          prev.faceCount !== nextState.faceCount ||
          Math.round(prev.similarity * 100) !== Math.round(nextState.similarity * 100) ||
          boxChanged
        ) {
          setGuardState(nextState);
        }
      } catch {
        // Never disrupt 60FPS pose tracking on transient Human/WebGL detection errors
      } finally {
        isCheckingRef.current = false;
      }
    };

    const initialTimerId = window.setTimeout(() => {
      void runSingleCheck();
    }, OWNER_GUARD_INITIAL_CHECK_DELAY_MS);
    const intervalId = window.setInterval(() => {
      void runSingleCheck();
    }, Math.max(250, checkIntervalMs));

    return () => {
      cancelled = true;
      window.clearTimeout(initialTimerId);
      window.clearInterval(intervalId);
      isCheckingRef.current = false;
    };
  }, [isActive, ownerIdentityKey, checkIntervalMs, videoRef]);

  return {
    active: isActive,
    identityStatus: isActive ? guardState.identityStatus : 'VERIFIED_OWNER',
    canExercise: isActive ? guardState.canExercise : true,
    similarity: isActive ? guardState.similarity : 1,
    trackedRawBox: isActive ? guardState.trackedRawBox : null,
    faceCount: isActive ? guardState.faceCount : 0,
    effectiveThreshold,
    ownerEmbeddingCount: ownerEmbeddings.length,
  };
}

