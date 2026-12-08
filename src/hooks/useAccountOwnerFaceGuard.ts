import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import {
  RustRehabOwnerGuardHandle,
  initRustPoseWasm,
  isRustPoseWasmReady,
  wasmEnhanceRehabFaceRgba,
  wasmExtractRehabTorsoSig48,
  wasmScoreRehabEmbeddingBank,
} from '@drtechcares/pose-engine';
import {
  computePatchZnccScore,
  computeVectorPairMetrics,
  flipPatch384Horizontally,
  isNonNegativeRelu6Vector,
} from '@drtechcares/smart-biometric-core';
import {
  captureCanonicalFaceSnapshot,
  captureWideCanonicalFaceFallback,
  cosineSimilarityNormalized,
  createMirroredCanvasSnapshot,
  extractAllCanonicalFaceDescriptors,
  extractCanonicalFaceDescriptor,
  extractFacePatchSignature384,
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

export interface RehabPoseGuardTelemetry {
  activeRomDeg: number;
  armsNearOrAboveFace: boolean;
  posePersonCount: number;
  torsoCx: number;
  torsoCy: number;
  shoulderWidth: number;
  updatedAtMs: number;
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
  rustContinuityActive?: boolean;
  occlusionShieldActive?: boolean;
  continuityTrust?: number;
  torsoSimilarity?: number;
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
export const OWNER_GUARD_MAX_JS_ARM_SHIELD_MS = 7000;

/**
 * Calibrated ReLU6 non-negative 1024-D thresholds (`@vladmandic/human` faceres):
 * Empirical cross-patient strangers in the positive ReLU6 orthant stay <= 0.765 raw / <= 0.648 centered / >= 0.685 L2,
 * while genuine seated/backlit rehab owners stay well above 0.81 raw / 0.70 centered with landmark-aligned crops.
 */
export const OWNER_GUARD_RELU6_RAW_THRESHOLD = 0.81;
export const OWNER_GUARD_RELU6_CENTERED_THRESHOLD = 0.70;
export const OWNER_GUARD_RELU6_MAX_L2_DIST = 0.62;
export const OWNER_GUARD_RELU6_STRONG_RAW_THRESHOLD = 0.85;
export const OWNER_GUARD_RELU6_STRONG_CENTERED_THRESHOLD = 0.76;
export const OWNER_GUARD_RELU6_KEEP_ALIVE_RAW = 0.77;
export const OWNER_GUARD_RELU6_KEEP_ALIVE_CENTERED = 0.52;
export const OWNER_GUARD_RELU6_KEEP_ALIVE_MAX_L2 = 0.68;
export const OWNER_GUARD_RELU6_CLEAR_IMPOSTOR_RAW = 0.76;
export const OWNER_GUARD_RELU6_CLEAR_IMPOSTOR_CENTERED = 0.38;
export const OWNER_GUARD_RELU6_ANCHOR_RAW = 0.84;
export const OWNER_GUARD_RELU6_ANCHOR_CENTERED = 0.74;
export const OWNER_GUARD_RELU6_ANCHOR_MAX_L2 = 0.56;
export const OWNER_GUARD_PATCH384_MIN_ZNCC = 0.30;
export const OWNER_GUARD_PATCH384_STRONG_NEURAL_MIN_ZNCC = 0.16;
export const OWNER_GUARD_PATCH384_KEEP_ALIVE_ZNCC = 0.18;
export const OWNER_GUARD_PATCH384_CLEAR_IMPOSTOR_ZNCC = 0.14;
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
 * - Low-confidence/motion-blurred detections (`score < 0.50`) and tiny distant background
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
  sessionAppearancePatch384?: readonly number[] | null;
  probeAppearancePatch384?: readonly number[] | null;
}): AccountOwnerGuardFrameEvaluation {
  const {
    faces,
    ownerEmbeddings,
    sessionAnchorEmbeddings = [],
    ownerAppearancePatch384 = null,
    sessionAppearancePatch384 = null,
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
  const hasOwnerPatch = Boolean(ownerAppearancePatch384 && ownerAppearancePatch384.length === 384);
  const hasSessionPatch = Boolean(sessionAppearancePatch384 && sessionAppearancePatch384.length === 384);
  const scorePatchAgainstOwner = (probePatch: readonly number[] | null | undefined): number | null => {
    if ((!hasOwnerPatch && !hasSessionPatch) || !probePatch || probePatch.length !== 384) return null;
    const flipped = flipPatch384Horizontally(probePatch);
    let bestZncc = -Infinity;
    if (hasOwnerPatch) {
      bestZncc = Math.max(
        bestZncc,
        computePatchZnccScore(probePatch, ownerAppearancePatch384!),
        computePatchZnccScore(flipped, ownerAppearancePatch384!),
      );
    }
    if (hasSessionPatch) {
      bestZncc = Math.max(
        bestZncc,
        computePatchZnccScore(probePatch, sessionAppearancePatch384!),
        computePatchZnccScore(flipped, sessionAppearancePatch384!),
      );
    }
    return Number.isFinite(bestZncc) ? bestZncc : null;
  };
  const fallbackPatchZncc = scorePatchAgainstOwner(probeAppearancePatch384);

  let bestOwnerMatch: {
    similarity: number;
    centeredCosine: number;
    enrolledSim: number;
    enrolledCentered: number;
    enrolledL2: number;
    isRelu6: boolean;
    patchZncc: number | null;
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
    patchZncc: number | null;
    box: NormalizedFaceBox | null;
  } | null = null;
  let highestForegroundSim = -1;
  let highestForegroundCentered = -1;
  let highestForegroundClearImpostor = false;
  let highestForegroundIsRelu6 = ownerIsRelu6;
  let highestForegroundPatchZncc: number | null = fallbackPatchZncc;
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

    // Fast path: Rust SIMD128 WebAssembly embedding bank scoring (<0.04ms for 1024-D banks)
    const rustEnrolledScore = isRustPoseWasmReady()
      ? wasmScoreRehabEmbeddingBank(probeNorm, ownerEmbeddings)
      : null;
    if (rustEnrolledScore && rustEnrolledScore.bestIndex >= 0) {
      enrolledSim = rustEnrolledScore.bestRawCosine;
      enrolledCentered = rustEnrolledScore.bestCenteredCosine;
      enrolledL2 = rustEnrolledScore.bestL2Dist;
      enrolledRank = isRelu6Face
        ? enrolledCentered * 0.65 + enrolledSim * 0.35
        : enrolledSim;
    } else {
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
    }

    let faceBestSim = enrolledSim;
    let faceBestCentered = enrolledCentered;
    let faceBestL2 = enrolledL2;
    let faceBestRank = enrolledRank;

    if (sessionAnchorEmbeddings.length > 0) {
      const rustAnchorScore = isRustPoseWasmReady()
        ? wasmScoreRehabEmbeddingBank(probeNorm, sessionAnchorEmbeddings)
        : null;
      if (rustAnchorScore && rustAnchorScore.bestIndex >= 0) {
        const rank = isRelu6Face
          ? rustAnchorScore.bestCenteredCosine * 0.65 + rustAnchorScore.bestRawCosine * 0.35
          : rustAnchorScore.bestRawCosine;
        if (rank > faceBestRank) {
          faceBestRank = rank;
          faceBestSim = rustAnchorScore.bestRawCosine;
          faceBestCentered = rustAnchorScore.bestCenteredCosine;
          faceBestL2 = rustAnchorScore.bestL2Dist;
        }
      } else {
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
    const facePatchZncc =
      face.appearancePatch384 && face.appearancePatch384.length === 384
        ? scorePatchAgainstOwner(face.appearancePatch384)
        : fallbackPatchZncc;
    const faceHasPatchPair = facePatchZncc !== null;

    if (isRelu6Face) {
      const strongNeural =
        faceBestSim >= OWNER_GUARD_RELU6_STRONG_RAW_THRESHOLD &&
        faceBestCentered >= OWNER_GUARD_RELU6_STRONG_CENTERED_THRESHOLD &&
        faceBestL2 <= OWNER_GUARD_RELU6_MAX_L2_DIST;
      const neuralAboveStrangerBand =
        faceBestSim >= OWNER_GUARD_RELU6_RAW_THRESHOLD &&
        faceBestCentered >= 0.68 &&
        faceBestL2 <= OWNER_GUARD_RELU6_MAX_L2_DIST;
      const patchMatchOk =
        !faceHasPatchPair ||
        (strongNeural
          ? facePatchZncc! >= OWNER_GUARD_PATCH384_STRONG_NEURAL_MIN_ZNCC
          : facePatchZncc! >= OWNER_GUARD_PATCH384_MIN_ZNCC);
      const patchKeepAliveOk =
        !faceHasPatchPair ||
        facePatchZncc! >= OWNER_GUARD_PATCH384_KEEP_ALIVE_ZNCC ||
        (neuralAboveStrangerBand && facePatchZncc! >= 0.05);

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
        (faceHasPatchPair &&
          facePatchZncc! < OWNER_GUARD_PATCH384_CLEAR_IMPOSTOR_ZNCC &&
          faceBestCentered < OWNER_GUARD_RELU6_CENTERED_THRESHOLD);
    } else {
      const patchMatchOk = !faceHasPatchPair || facePatchZncc! >= OWNER_GUARD_PATCH384_MIN_ZNCC;
      const patchKeepAliveOk =
        !faceHasPatchPair || facePatchZncc! >= OWNER_GUARD_PATCH384_KEEP_ALIVE_ZNCC;
      faceMatchedOwner = faceBestSim >= threshold && patchMatchOk;
      faceKeepAliveMatched =
        !isTinyBackground && faceBestSim >= keepAliveThreshold && patchKeepAliveOk;
      faceClearImpostor =
        faceBestSim < OWNER_GUARD_CLEAR_IMPOSTOR_CEILING ||
        (faceHasPatchPair && facePatchZncc! < OWNER_GUARD_PATCH384_CLEAR_IMPOSTOR_ZNCC);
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
          patchZncc: facePatchZncc,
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
          patchZncc: facePatchZncc,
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
        highestForegroundPatchZncc = facePatchZncc;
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
      patchZncc: bestOwnerMatch.patchZncc,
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
      patchZncc: bestKeepAliveMatch.patchZncc,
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
    patchZncc: highestForegroundPatchZncc,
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

  // No face detected in frame: enforce 2500ms grace buffer before locking to NO_OWNER_FACE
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

export interface JsArmShieldEvaluationInput {
  prevIdentityStatus: AccountOwnerIdentityStatus;
  hasVerifiedNeuralOwner: boolean;
  evaluation: AccountOwnerGuardFrameEvaluation;
  armsNearOrAboveFace: boolean;
  activeRomDeg: number;
  posePersonCount: number;
  nowMs: number;
  shieldStartedAtMs: number | null;
  maxDurationMs?: number;
}

export interface JsArmShieldEvaluationResult {
  active: boolean;
  nextShieldStartedAtMs: number | null;
}

/**
 * Hardened JS fallback arm-elevation continuity shield (used only when Rust WASM verdict is absent):
 * - Requires at least one actual neural owner match in the current session (`hasVerifiedNeuralOwner`),
 *   preventing an unverified fresh PIN-session impostor from holding an arm up to bypass face checks.
 * - Immediately blocks shielding when `evaluation.isClearImpostor` is true or multi-person is detected.
 * - Enforces a hard maximum continuous duration (`<= 7000ms`) so arm-raise occlusion can never grant
 *   indefinite lockout immunity.
 */
export function evaluateJsArmShieldFallback(
  input: JsArmShieldEvaluationInput,
): JsArmShieldEvaluationResult {
  const maxDurationMs = Math.min(
    OWNER_GUARD_MAX_JS_ARM_SHIELD_MS,
    input.maxDurationMs ?? OWNER_GUARD_MAX_JS_ARM_SHIELD_MS,
  );
  const armElevated = input.armsNearOrAboveFace || input.activeRomDeg >= 25;

  if (input.evaluation.matchedOwner || !armElevated) {
    return { active: false, nextShieldStartedAtMs: null };
  }

  if (
    input.prevIdentityStatus !== 'VERIFIED_OWNER' ||
    !input.hasVerifiedNeuralOwner ||
    Boolean(input.evaluation.isClearImpostor) ||
    input.evaluation.faceCount > 1 ||
    input.posePersonCount > 1
  ) {
    return { active: false, nextShieldStartedAtMs: input.shieldStartedAtMs };
  }

  const startedAt = input.shieldStartedAtMs ?? input.nowMs;
  const elapsedMs = Math.max(0, input.nowMs - startedAt);
  if (elapsedMs > maxDurationMs) {
    return { active: false, nextShieldStartedAtMs: startedAt };
  }

  return { active: true, nextShieldStartedAtMs: startedAt };
}

export interface UseAccountOwnerFaceGuardOptions {
  enabled: boolean;
  videoRef: RefObject<HTMLVideoElement | null>;
  ownerBiometrics?: OwnerBiometricTemplate | null;
  baseMatchThreshold?: number;
  checkIntervalMs?: number;
  /** Optional 60FPS live pose telemetry ref feeding Rust v8.0 arm-elevation occlusion shield & body continuity */
  poseTelemetryRef?: RefObject<RehabPoseGuardTelemetry | null>;
}

/**
 * Non-blocking, mutex-locked continuous account-owner biometric verification hook.
 * Powered by Rust SIMD128 WebAssembly (`drtech-pose-wasm` v8.0) combining:
 * - Inner-face CLAHE + Shadow-Lift Gamma recovery for backlit/3.1m rehab sessions
 * - Illumination-invariant 48-bin HSV Torso/Clothing Bhattacharyya lock
 * - Spatial face-box IoU + Pose torso/arm-elevation occlusion shield
 * - Self-calibrating exercise-distance session anchor bank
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
    poseTelemetryRef,
  } = options;

  const ownerEmbeddings = useMemo(
    () => collectOwnerReferenceEmbeddings(ownerBiometrics),
    [ownerBiometrics],
  );
  const ownerAppearancePatch384 = useMemo(() => {
    const patch = ownerBiometrics?.geometricRatios?.appearancePatch384;
    return Array.isArray(patch) && patch.length === 384 ? patch : null;
  }, [ownerBiometrics]);
  const sessionAppearancePatch384 = useMemo(() => {
    const patch = ownerBiometrics?.sessionVerifiedPatch384;
    return Array.isArray(patch) && patch.length === 384 ? patch : null;
  }, [ownerBiometrics]);
  const effectiveThreshold = useMemo(
    () => computeOwnerGuardMatchThreshold(baseMatchThreshold),
    [baseMatchThreshold],
  );
  const isActive = enabled && ownerEmbeddings.length > 0;

  const [guardState, setGuardState] = useState<AccountOwnerGuardMachineState>(() =>
    createInitialAccountOwnerGuardState(Date.now()),
  );
  const [rustTelemetryUi, setRustTelemetryUi] = useState<{
    rustContinuityActive: boolean;
    occlusionShieldActive: boolean;
    continuityTrust: number;
    torsoSimilarity: number;
  }>({
    rustContinuityActive: false,
    occlusionShieldActive: false,
    continuityTrust: 0.9,
    torsoSimilarity: -1,
  });
  const stateRef = useRef<AccountOwnerGuardMachineState>(guardState);
  const rustGuardRef = useRef<RustRehabOwnerGuardHandle | null>(null);
  const isCheckingRef = useRef(false);
  const offscreenCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cropCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const wideCropCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const mirrorCropCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const shadowCropCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const preferredMirrorRef = useRef<'normal' | 'mirrored'>('normal');
  const torsoBaselineInitializedRef = useRef<boolean>(false);
  const wasmWarmupAttemptedRef = useRef<boolean>(false);
  const hasVerifiedNeuralOwnerRef = useRef<boolean>(false);
  const jsArmShieldStartedAtRef = useRef<number | null>(null);
  const sessionAnchorsRef = useRef<number[][]>([]);
  const ownerEmbeddingsRef = useRef(ownerEmbeddings);
  ownerEmbeddingsRef.current = ownerEmbeddings;
  const ownerAppearancePatch384Ref = useRef<readonly number[] | null>(ownerAppearancePatch384);
  ownerAppearancePatch384Ref.current = ownerAppearancePatch384;
  const sessionAppearancePatch384Ref = useRef<readonly number[] | null>(sessionAppearancePatch384);
  sessionAppearancePatch384Ref.current = sessionAppearancePatch384;
  const baseThresholdRef = useRef(baseMatchThreshold);
  baseThresholdRef.current = baseMatchThreshold;

  const ownerIdentityKey = `${ownerBiometrics?.patientId ?? ''}:${ownerEmbeddings.length}`;

  useEffect(() => {
    const startNow = Date.now();
    const initial = createInitialAccountOwnerGuardState(startNow);
    stateRef.current = initial;
    setGuardState(initial);
    setRustTelemetryUi({
      rustContinuityActive: isRustPoseWasmReady(),
      occlusionShieldActive: false,
      continuityTrust: 0.9,
      torsoSimilarity: -1,
    });
    isCheckingRef.current = false;
    preferredMirrorRef.current = 'normal';
    torsoBaselineInitializedRef.current = false;
    hasVerifiedNeuralOwnerRef.current = false;
    jsArmShieldStartedAtRef.current = null;
    sessionAnchorsRef.current = [];

    rustGuardRef.current?.dispose();
    rustGuardRef.current = new RustRehabOwnerGuardHandle(startNow);

    if (!isActive || typeof window === 'undefined' || typeof document === 'undefined') {
      return () => {
        rustGuardRef.current?.dispose();
        rustGuardRef.current = null;
      };
    }

    let cancelled = false;
    void initRustPoseWasm();

    const rankEvaluationScore = (ev: AccountOwnerGuardFrameEvaluation): number =>
      ev.isRelu6
        ? (ev.bestCenteredCosine ?? 0) * 0.65 + ev.bestSimilarity * 0.35
        : ev.bestSimilarity;

    const isStrictlyBetterEvaluation = (
      next: AccountOwnerGuardFrameEvaluation,
      cur: AccountOwnerGuardFrameEvaluation,
    ): boolean => {
      if (next.matchedOwner !== cur.matchedOwner) {
        return next.matchedOwner;
      }
      if (Boolean(next.keepAliveMatched) !== Boolean(cur.keepAliveMatched)) {
        return Boolean(next.keepAliveMatched);
      }
      return rankEvaluationScore(next) > rankEvaluationScore(cur) + 0.005;
    };

    const runSingleCheck = async () => {
      if (cancelled || isCheckingRef.current) return;
      const video = videoRef.current;
      if (!video || video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) {
        return;
      }

      isCheckingRef.current = true;
      try {
        // Ensure Rust v8.1 continuity engine is initialized BEFORE the very first check evaluates
        // so the initial 120ms tick never races into bare JS fallback without torso/arm protection.
        if (!isRustPoseWasmReady() && !wasmWarmupAttemptedRef.current) {
          wasmWarmupAttemptedRef.current = true;
          await Promise.race([
            initRustPoseWasm(),
            new Promise<boolean>((resolve) => {
              window.setTimeout(() => resolve(false), 500);
            }),
          ]);
          if (cancelled) return;
        }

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

        // Read live 60FPS pose kinematics (if fresh within last 1200ms)
        const nowPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const poseSnap = poseTelemetryRef?.current;
        const poseFresh = Boolean(poseSnap && nowPerf - poseSnap.updatedAtMs <= 1200);
        const activeRomDeg = poseFresh ? poseSnap!.activeRomDeg : 0;
        const armsNearOrAboveFace = poseFresh ? poseSnap!.armsNearOrAboveFace : false;
        const posePersonCount = poseFresh ? poseSnap!.posePersonCount : Math.max(1, faces.length);
        const poseTorsoCx = poseFresh ? poseSnap!.torsoCx : -1;
        const poseTorsoCy = poseFresh ? poseSnap!.torsoCy : -1;
        const poseShoulderWidth = poseFresh ? poseSnap!.shoulderWidth : -1;

        const foregroundCandidate =
          faces.length > 0
            ? faces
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
                )[0] ?? faces[0]
            : null;

        const ownerPatch384 = ownerAppearancePatch384Ref.current;
        const sessionPatch384 = sessionAppearancePatch384Ref.current;
        let stage1CanonicalCrop: HTMLCanvasElement | null = null;
        let stage1ProbePatch384: number[] | null = null;
        let stage1Faces: DetectedCanonicalFaceEntry[] = faces;
        if ((ownerPatch384 || sessionPatch384) && faces.length > 0) {
          if (!cropCanvasRef.current) {
            cropCanvasRef.current = document.createElement('canvas');
          }
          if (faces.length > 1) {
            stage1Faces = faces.map((faceEntry) => {
              if (!faceEntry.box || faceEntry === foregroundCandidate) return faceEntry;
              const hasAlignedLandmarks = Boolean(faceEntry.landmarks && faceEntry.landmarks.length >= 264);
              if (!hasAlignedLandmarks) return faceEntry;
              const otherCrop = captureCanonicalFaceSnapshot(
                video,
                faceEntry.box,
                cropCanvasRef.current,
                faceEntry.landmarks,
              );
              const otherPatch = otherCrop ? extractFacePatchSignature384(otherCrop) : null;
              return otherPatch ? { ...faceEntry, appearancePatch384: otherPatch } : faceEntry;
            });
          }
          if (foregroundCandidate?.box) {
            const hasFgLandmarks = Boolean(
              foregroundCandidate.landmarks && foregroundCandidate.landmarks.length >= 264,
            );
            stage1CanonicalCrop = captureCanonicalFaceSnapshot(
              video,
              foregroundCandidate.box,
              cropCanvasRef.current,
              foregroundCandidate.landmarks,
            );
            // Only extract 16x16 pixel-grid patch384 when 468-pt landmarks aligned the crop to match enrollment!
            // Comparing a misaligned BlazeFace box crop against a landmark-aligned enrolled patch causes ZNCC collapse.
            stage1ProbePatch384 =
              hasFgLandmarks && stage1CanonicalCrop
                ? extractFacePatchSignature384(stage1CanonicalCrop)
                : null;
            if (stage1ProbePatch384 && faces.length > 1) {
              stage1Faces = stage1Faces.map((faceEntry, idx) =>
                faces[idx] === foregroundCandidate
                  ? { ...faceEntry, appearancePatch384: stage1ProbePatch384 }
                  : faceEntry,
              );
            }
          }
        }

        let evaluation = evaluateDetectedFacesAgainstOwner({
          faces: stage1Faces,
          ownerEmbeddings: ownerEmbeddingsRef.current,
          sessionAnchorEmbeddings: sessionAnchorsRef.current,
          baseMatchThreshold: baseThresholdRef.current,
          ownerAppearancePatch384: ownerPatch384,
          sessionAppearancePatch384: sessionPatch384,
          probeAppearancePatch384: stage1ProbePatch384,
        });

        let bestEvaluatedEmbedding: number[] | null =
          evaluation.matchedEmbedding ??
          (foregroundCandidate?.embedding?.length
            ? normalizeVector(foregroundCandidate.embedding)
            : null);

        // Rust Pillar 1: Extract Illumination-Invariant 48-bin HSV Torso/Clothing Signature
        // directly beneath the face box (or pose shoulders) so same-shirt continuity protects
        // against overhead arm shadows while immediately catching a person swap!
        let torsoSig48: Float32Array | null = null;
        if (isRustPoseWasmReady() && (foregroundCandidate?.box || (poseTorsoCx >= 0 && poseShoulderWidth > 0.05))) {
          try {
            const frameImgData = ctx.getImageData(0, 0, targetW, targetH);
            let rx = 0.3;
            let ry = 0.45;
            let rw = 0.35;
            let rh = 0.32;
            if (foregroundCandidate?.box) {
              const b = foregroundCandidate.box;
              rw = Math.min(0.65, Math.max(0.14, b.width * 1.45));
              rh = Math.min(0.50, Math.max(0.14, b.height * 1.45));
              rx = Math.max(0.02, Math.min(0.96 - rw, b.x + b.width * 0.5 - rw * 0.5));
              ry = Math.max(0.05, Math.min(0.95 - rh, b.y + b.height * 1.12));
            } else if (poseTorsoCx >= 0 && poseTorsoCy >= 0) {
              rw = Math.min(0.55, Math.max(0.14, poseShoulderWidth * 0.75));
              rh = Math.min(0.45, Math.max(0.14, poseShoulderWidth * 0.85));
              rx = Math.max(0.02, Math.min(0.96 - rw, poseTorsoCx - rw * 0.5));
              ry = Math.max(0.05, Math.min(0.95 - rh, poseTorsoCy));
            }
            torsoSig48 = wasmExtractRehabTorsoSig48(
              frameImgData.data,
              targetW,
              targetH,
              rx,
              ry,
              rw,
              rh,
            );
          } catch {
            torsoSig48 = null;
          }
        }

        // Stage 2: Enrollment-Parity Canonical Crop (with Rust Super-Resolution + Luminance Norm)
        // + Horizontal Mirror Fallback + Rust SIMD128 Inner-Face CLAHE Shadow-Lift Recovery.
        // STRICT INVARIANT: Stage 2 ONLY upgrades/improves recognition — it NEVER overwrites a
        // valid Stage 1 neural match with a worse crop or a misaligned pixel-patch false reject!
        if (!evaluation.matchedOwner && foregroundCandidate?.box) {
          const hasFgLandmarks = Boolean(
            foregroundCandidate.landmarks && foregroundCandidate.landmarks.length >= 264,
          );
          const evaluateCroppedCanvas = async (
            srcCanvas: HTMLCanvasElement,
            isLandmarkAlignedPatch: boolean,
            overridePatch384?: number[] | null,
          ): Promise<{ evalRes: AccountOwnerGuardFrameEvaluation; emb: number[] } | null> => {
            const extracted = await extractCanonicalFaceDescriptor(srcCanvas);
            if (cancelled || !extracted.embedding || extracted.embedding.length === 0) {
              return null;
            }
            const embNorm = normalizeVector(extracted.embedding);
            const cropPatch384 =
              overridePatch384 !== undefined
                ? overridePatch384
                : isLandmarkAlignedPatch && (ownerPatch384 || sessionPatch384)
                  ? extractFacePatchSignature384(srcCanvas)
                  : null;
            const evalRes = evaluateDetectedFacesAgainstOwner({
              faces: [
                {
                  embedding: embNorm,
                  embeddingDim: extracted.embeddingDim,
                  score: Math.max(foregroundCandidate.score, extracted.score),
                  box: foregroundCandidate.box,
                  appearancePatch384: cropPatch384,
                },
              ],
              ownerEmbeddings: ownerEmbeddingsRef.current,
              sessionAnchorEmbeddings: sessionAnchorsRef.current,
              baseMatchThreshold: baseThresholdRef.current,
              ownerAppearancePatch384: ownerPatch384,
              sessionAppearancePatch384: sessionPatch384,
              probeAppearancePatch384: cropPatch384,
            });
            return { evalRes, emb: embNorm };
          };

          const adoptIfImproved = (
            candidateRes: { evalRes: AccountOwnerGuardFrameEvaluation; emb: number[] } | null,
          ): boolean => {
            if (!candidateRes) return false;
            if (isStrictlyBetterEvaluation(candidateRes.evalRes, evaluation)) {
              evaluation = {
                ...candidateRes.evalRes,
                faceCount: faces.length,
                trackedRawBox: foregroundCandidate.box,
              };
              bestEvaluatedEmbedding = candidateRes.evalRes.matchedEmbedding ?? candidateRes.emb;
              return true;
            }
            return false;
          };

          // Stage 2A: Landmark-aligned enrollment-parity crop (224x224, 1.32x, eye-roll leveled,
          // Rust super-resolution + Mean=128 inner-face luminance norm) + horizontal mirror parity
          if (!cropCanvasRef.current) {
            cropCanvasRef.current = document.createElement('canvas');
          }
          const canonicalCrop =
            stage1CanonicalCrop ??
            captureCanonicalFaceSnapshot(
              video,
              foregroundCandidate.box,
              cropCanvasRef.current,
              foregroundCandidate.landmarks,
            );
          if (canonicalCrop) {
            const preferredIsMirrored = preferredMirrorRef.current === 'mirrored';
            const getMirroredCrop = () => {
              const m = createMirroredCanvasSnapshot(canonicalCrop, mirrorCropCanvasRef.current);
              if (m) mirrorCropCanvasRef.current = m;
              return m;
            };

            const primaryCanvas = preferredIsMirrored ? (getMirroredCrop() ?? canonicalCrop) : canonicalCrop;
            const primaryRes = await evaluateCroppedCanvas(primaryCanvas, hasFgLandmarks);
            if (cancelled) return;
            adoptIfImproved(primaryRes);

            // Try alternate horizontal orientation when primary didn't fully match
            // (matches accounts enrolled or authenticated via mirrored login camera)
            if (!evaluation.matchedOwner) {
              const altCanvas = preferredIsMirrored ? canonicalCrop : getMirroredCrop();
              if (altCanvas) {
                const altRes = await evaluateCroppedCanvas(altCanvas, hasFgLandmarks);
                if (cancelled) return;
                if (adoptIfImproved(altRes)) {
                  preferredMirrorRef.current = preferredIsMirrored ? 'normal' : 'mirrored';
                }
              }
            }
          }

          // Stage 2A-Wide: 288x288 (1.72x pad) enrollment/login-parity fallback when tight 224x224 crop
          // clips a close-up seated face or causes BlazeFace inside extractCanonicalFaceDescriptor to miss!
          if (!evaluation.matchedOwner) {
            if (!wideCropCanvasRef.current) {
              wideCropCanvasRef.current = document.createElement('canvas');
            }
            const wideCrop = captureWideCanonicalFaceFallback(
              video,
              foregroundCandidate.box,
              wideCropCanvasRef.current,
              foregroundCandidate.landmarks,
            );
            if (wideCrop) {
              const preferredIsMirrored = preferredMirrorRef.current === 'mirrored';
              const widePrimary = preferredIsMirrored
                ? (createMirroredCanvasSnapshot(wideCrop, mirrorCropCanvasRef.current) ?? wideCrop)
                : wideCrop;
              // Wide 1.72x crop has a different scale than 1.32x patch384 -> reuse Stage 1 landmark patch when available
              const wideRes = await evaluateCroppedCanvas(widePrimary, false, stage1ProbePatch384);
              if (cancelled) return;
              adoptIfImproved(wideRes);
              if (!evaluation.matchedOwner) {
                const wideAlt = preferredIsMirrored
                  ? wideCrop
                  : createMirroredCanvasSnapshot(wideCrop, mirrorCropCanvasRef.current);
                if (wideAlt) {
                  const wideAltRes = await evaluateCroppedCanvas(wideAlt, false, stage1ProbePatch384);
                  if (cancelled) return;
                  if (adoptIfImproved(wideAltRes)) {
                    preferredMirrorRef.current = preferredIsMirrored ? 'normal' : 'mirrored';
                  }
                }
              }
            }
          }

          // Stage 2B: Rust SIMD128 Inner-Face CLAHE + Shadow-Lift Gamma for heavily backlit/dim faces
          if (!evaluation.matchedOwner) {
            let shadowCanvas = shadowCropCanvasRef.current;
            if (!shadowCanvas) {
              shadowCanvas = document.createElement('canvas');
              shadowCanvas.width = OWNER_GUARD_ENHANCED_CROP_SIZE;
              shadowCanvas.height = OWNER_GUARD_ENHANCED_CROP_SIZE;
              shadowCropCanvasRef.current = shadowCanvas;
            }
            const shadowCtx = shadowCanvas.getContext('2d', { alpha: false, willReadFrequently: true });
            if (shadowCtx) {
              if (canonicalCrop) {
                shadowCtx.save();
                if (preferredMirrorRef.current === 'mirrored') {
                  shadowCtx.translate(OWNER_GUARD_ENHANCED_CROP_SIZE, 0);
                  shadowCtx.scale(-1, 1);
                }
                shadowCtx.drawImage(
                  canonicalCrop,
                  0,
                  0,
                  OWNER_GUARD_ENHANCED_CROP_SIZE,
                  OWNER_GUARD_ENHANCED_CROP_SIZE,
                );
                shadowCtx.restore();
              } else {
                const vw = video.videoWidth;
                const vh = video.videoHeight;
                const b = foregroundCandidate.box;
                const boxW = b.width * vw;
                const boxH = b.height * vh;
                const cx = (b.x + b.width * 0.5) * vw;
                const cy = (b.y + b.height * 0.5) * vh;
                const marginFactor = b.width < 0.22 ? 1.48 : 1.36;
                const cropSize = Math.min(Math.min(vw, vh), Math.max(boxW, boxH) * marginFactor);
                const sx = Math.max(0, Math.min(vw - cropSize, cx - cropSize * 0.5));
                const sy = Math.max(0, Math.min(vh - cropSize, cy - cropSize * 0.5));

                shadowCtx.save();
                if (preferredMirrorRef.current === 'mirrored') {
                  shadowCtx.translate(OWNER_GUARD_ENHANCED_CROP_SIZE, 0);
                  shadowCtx.scale(-1, 1);
                }
                shadowCtx.drawImage(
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
                shadowCtx.restore();
              }

              const imgData = shadowCtx.getImageData(
                0,
                0,
                OWNER_GUARD_ENHANCED_CROP_SIZE,
                OWNER_GUARD_ENHANCED_CROP_SIZE,
              );
              const rustEnhanced = wasmEnhanceRehabFaceRgba(
                imgData.data,
                OWNER_GUARD_ENHANCED_CROP_SIZE,
                OWNER_GUARD_ENHANCED_CROP_SIZE,
              );
              if (!rustEnhanced) {
                normalizeImageDataLuminance(imgData);
              }
              shadowCtx.putImageData(imgData, 0, 0);

              const shadowRes = await evaluateCroppedCanvas(shadowCanvas, hasFgLandmarks);
              if (cancelled) return;
              adoptIfImproved(shadowRes);
              if (!evaluation.matchedOwner) {
                const shadowFlipped = createMirroredCanvasSnapshot(
                  shadowCanvas,
                  mirrorCropCanvasRef.current,
                );
                if (shadowFlipped) {
                  const shadowFlipRes = await evaluateCroppedCanvas(shadowFlipped, hasFgLandmarks);
                  if (cancelled) return;
                  if (adoptIfImproved(shadowFlipRes)) {
                    preferredMirrorRef.current =
                      preferredMirrorRef.current === 'mirrored' ? 'normal' : 'mirrored';
                  }
                }
              }
            }
          }
        }

        // Rust Pillar 2 & 3: Update HSV Torso Baseline (ONLY on verified owner) & Step Rust Continuity Engine
        const nowMs = Date.now();
        const rustHandle = rustGuardRef.current;
        let torsoBhattacharyya = -1;
        if (rustHandle && torsoSig48) {
          const isTrustedForTorso =
            faces.length <= 1 &&
            posePersonCount <= 1 &&
            !armsNearOrAboveFace &&
            activeRomDeg < 35 &&
            (evaluation.matchedOwner ||
              (stateRef.current.identityStatus === 'VERIFIED_OWNER' &&
                Boolean(evaluation.keepAliveMatched) &&
                !torsoBaselineInitializedRef.current));
          torsoBhattacharyya = rustHandle.updateTorsoSig(torsoSig48, isTrustedForTorso);
          if (isTrustedForTorso) {
            torsoBaselineInitializedRef.current = true;
          }
        }

        const rustVerdict = rustHandle
          ? rustHandle.step(
              {
                matchedOwner: evaluation.matchedOwner,
                keepAliveMatched: Boolean(evaluation.keepAliveMatched),
                isClearImpostor: Boolean(evaluation.isClearImpostor),
                bestRawCosine: evaluation.bestSimilarity,
                bestCenteredCosine: evaluation.bestCenteredCosine ?? evaluation.bestSimilarity,
                isRelu6: Boolean(evaluation.isRelu6),
                hasEvaluatedEmbedding: evaluation.hasEvaluatedEmbedding,
                faceCount: evaluation.faceCount,
                faceBox: evaluation.trackedRawBox ?? foregroundCandidate?.box ?? null,
                faceScore: foregroundCandidate?.score ?? 0.9,
                torsoBhattacharyya,
                activeRomDeg,
                armsNearOrAboveFace,
                posePersonCount,
                poseTorsoCx,
                poseTorsoCy,
                poseShoulderWidth,
                patchZncc: evaluation.patchZncc ?? null,
                enrolledRawCosine: evaluation.enrolledBestSimilarity ?? evaluation.bestSimilarity,
                enrolledCenteredCosine:
                  evaluation.enrolledBestCenteredCosine ??
                  evaluation.bestCenteredCosine ??
                  evaluation.bestSimilarity,
              },
              nowMs,
            )
          : null;

        // Online Verified-Session Anchor Bank (enhanced with Rust exercise-distance safe self-calibration!)
        const enrollThreshold = computeOwnerGuardMatchThreshold(baseThresholdRef.current) + 0.04;
        const canEnrollAnchor =
          Boolean(rustVerdict?.allowDistanceAnchor) ||
          (evaluation.isRelu6
            ? (evaluation.enrolledBestSimilarity ?? 0) >= OWNER_GUARD_RELU6_ANCHOR_RAW &&
              (evaluation.enrolledBestCenteredCosine ?? 0) >= OWNER_GUARD_RELU6_ANCHOR_CENTERED &&
              (evaluation.enrolledBestL2Dist ?? Number.POSITIVE_INFINITY) <=
                OWNER_GUARD_RELU6_ANCHOR_MAX_L2
            : (evaluation.enrolledBestSimilarity ?? 0) >= enrollThreshold);

        const candidateAnchorEmb =
          evaluation.matchedEmbedding ??
          (rustVerdict?.allowDistanceAnchor ? bestEvaluatedEmbedding : null);

        if ((evaluation.matchedOwner || rustVerdict?.allowDistanceAnchor) && candidateAnchorEmb && canEnrollAnchor) {
          const anchors = sessionAnchorsRef.current;
          const tooRedundant = anchors.some(
            (existing) =>
              existing.length === candidateAnchorEmb.length &&
              cosineSimilarityNormalized(existing, candidateAnchorEmb) >= 0.965,
          );
          if (!tooRedundant) {
            if (anchors.length >= OWNER_GUARD_MAX_SESSION_ANCHORS) {
              anchors.shift();
            }
            anchors.push(candidateAnchorEmb);
          }
        }

        const prev = stateRef.current;
        if (evaluation.matchedOwner) {
          hasVerifiedNeuralOwnerRef.current = true;
        }
        const jsArmShieldEval = !rustVerdict
          ? evaluateJsArmShieldFallback({
              prevIdentityStatus: prev.identityStatus,
              hasVerifiedNeuralOwner: hasVerifiedNeuralOwnerRef.current,
              evaluation,
              armsNearOrAboveFace,
              activeRomDeg,
              posePersonCount,
              nowMs,
              shieldStartedAtMs: jsArmShieldStartedAtRef.current,
            })
          : { active: false, nextShieldStartedAtMs: null };
        jsArmShieldStartedAtRef.current = jsArmShieldEval.nextShieldStartedAtMs;
        const jsArmShieldActive = jsArmShieldEval.active;
        const nextState: AccountOwnerGuardMachineState = rustVerdict
          ? {
              identityStatus: rustVerdict.identityStatus,
              canExercise: rustVerdict.canExercise,
              similarity: rustVerdict.fusedConfidence,
              mismatchStreak: rustVerdict.mismatchStreak,
              lastFaceSeenAtMs: evaluation.faceCount > 0 ? nowMs : prev.lastFaceSeenAtMs,
              trackedRawBox:
                evaluation.trackedRawBox ?? foregroundCandidate?.box ?? (evaluation.faceCount > 0 ? prev.trackedRawBox : null),
              faceCount: evaluation.faceCount,
              unauthorizedSinceMs:
                rustVerdict.identityStatus === 'UNAUTHORIZED_PERSON'
                  ? prev.unauthorizedSinceMs ?? nowMs
                  : null,
            }
          : jsArmShieldActive
            ? {
                ...prev,
                identityStatus: 'VERIFIED_OWNER',
                canExercise: true,
                mismatchStreak: 0,
                lastFaceSeenAtMs: evaluation.faceCount > 0 ? nowMs : prev.lastFaceSeenAtMs,
                trackedRawBox:
                  evaluation.trackedRawBox ?? foregroundCandidate?.box ?? prev.trackedRawBox,
                faceCount: evaluation.faceCount,
                unauthorizedSinceMs: null,
              }
            : stepAccountOwnerGuardState(prev, {
                ...evaluation,
                nowMs,
              });
        if (nextState.identityStatus === 'UNAUTHORIZED_PERSON') {
          hasVerifiedNeuralOwnerRef.current = false;
          jsArmShieldStartedAtRef.current = null;
        }
        stateRef.current = nextState;

        if (rustVerdict) {
          setRustTelemetryUi((prevRt) => {
            const nextTrust = Number(rustVerdict.continuityTrust.toFixed(2));
            const nextTorso = Number(rustVerdict.torsoSimilarity.toFixed(2));
            if (
              prevRt.rustContinuityActive === true &&
              prevRt.occlusionShieldActive === rustVerdict.occlusionShieldActive &&
              Math.abs(prevRt.continuityTrust - nextTrust) < 0.05 &&
              Math.abs(prevRt.torsoSimilarity - nextTorso) < 0.05
            ) {
              return prevRt;
            }
            return {
              rustContinuityActive: true,
              occlusionShieldActive: rustVerdict.occlusionShieldActive,
              continuityTrust: nextTrust,
              torsoSimilarity: nextTorso,
            };
          });
        }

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
      rustGuardRef.current?.dispose();
      rustGuardRef.current = null;
    };
  }, [isActive, ownerIdentityKey, checkIntervalMs, videoRef, poseTelemetryRef]);

  return {
    active: isActive,
    identityStatus: isActive ? guardState.identityStatus : 'VERIFIED_OWNER',
    canExercise: isActive ? guardState.canExercise : true,
    similarity: isActive ? guardState.similarity : 1,
    trackedRawBox: isActive ? guardState.trackedRawBox : null,
    faceCount: isActive ? guardState.faceCount : 0,
    effectiveThreshold,
    ownerEmbeddingCount: ownerEmbeddings.length,
    rustContinuityActive: isActive ? rustTelemetryUi.rustContinuityActive : false,
    occlusionShieldActive: isActive ? rustTelemetryUi.occlusionShieldActive : false,
    continuityTrust: isActive ? rustTelemetryUi.continuityTrust : 1,
    torsoSimilarity: isActive ? rustTelemetryUi.torsoSimilarity : -1,
  };
}

