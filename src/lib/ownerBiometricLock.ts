import { POSE_INDEX } from '@drtechcares/pose-engine';
import type { AngleEmbeddings5D } from '@drtechcares/api-client';
import {
  classifyLivePoseZone,
  computeArcFaceBiometricScore,
  computeDualFactorBiometricScore,
  computeVectorPairMetrics,
  cosineSimilarity,
  detectBiometricVectorEngine,
  evaluateAppearanceAndCraniofacialGate,
  isLegacyV1HybridVector,
  l2Normalize,
  mirrorPoseZone,
  type FacePoseZone5,
  type GeometricAnthropometricRatios,
} from '@drtechcares/smart-biometric-core';

export interface OwnerBiometricTemplate {
  patientId: string;
  hn?: string;
  fullName: string;
  masterEmbedding: number[];
  angleEmbeddings?: Partial<AngleEmbeddings5D>;
  exemplarEmbeddings?: number[][];
  biometricEngine?: 'human-faceres-1024d' | 'arcface-onnx' | 'hybrid-512d';
  geometricRatios?: GeometricAnthropometricRatios;
  /** Optional 384-D inner-face appearance patch captured during the verified Face ID login that opened this session. */
  sessionVerifiedPatch384?: number[];
  /** True ONLY when the session was opened via verified Face ID (never set on PIN login). */
  verifiedByFaceLogin?: boolean;
}

export interface Point2DPx {
  x: number;
  y: number;
}

export interface OwnerFaceBoxMetrics {
  /** Normalized [0..1] coordinates inside the visible mirrored camera viewport (matching on-screen left/right) */
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  centerX: number;
  centerY: number;
  width: number;
  height: number;
  /** Unmirrored raw pixel coordinates inside a `scale-x-[-1]` full-bleed canvas */
  rawPx: {
    xMin: number;
    xMax: number;
    yMin: number;
    yMax: number;
    centerX: number;
    centerY: number;
    width: number;
    height: number;
  };
}

export interface OwnerFace1to1Result {
  hasTemplate: boolean;
  matched: boolean;
  similarity: number;
  livePoseZone: FacePoseZone5;
  bestAngle: 'master' | FacePoseZone5 | 'none';
}

export type OwnerLockStatus =
  | 'OK_BOTH_HANDS'
  | 'OK_WAITING_BOTH'
  | 'NO_OWNER_FACE'
  | 'IMPOSTOR_FACE'
  | 'MULTI_PERSON'
  | 'INTRUDER_HAND';

export interface OwnerBoundPalmPoint {
  rawX: number;
  rawY: number;
  screenNormX: number;
  screenNormY: number;
}

export interface OwnerBoundHandEvaluation {
  status: OwnerLockStatus;
  leftUp: boolean;
  rightUp: boolean;
  bothUp: boolean;
  singleOnly: boolean;
  intruderHandDetected: boolean;
  poseLinkedToOwner: boolean;
  alertBannerTh?: string;
  alertBannerEn?: string;
  alertBannerCn?: string;
  boundLeftPalm?: OwnerBoundPalmPoint;
  boundRightPalm?: OwnerBoundPalmPoint;
  intruderPalms: OwnerBoundPalmPoint[];
}

export interface ObjectCoverLayout {
  scale: number;
  renderW: number;
  renderH: number;
  offsetX: number;
  offsetY: number;
  canvasW: number;
  canvasH: number;
}

export function computeObjectCoverLayout(
  videoW: number,
  videoH: number,
  canvasW: number,
  canvasH: number,
): ObjectCoverLayout {
  const cw = canvasW > 0 ? canvasW : 640;
  const ch = canvasH > 0 ? canvasH : 480;
  const vw = videoW > 0 ? videoW : cw;
  const vh = videoH > 0 ? videoH : ch;
  const scale = Math.max(cw / vw, ch / vh);
  const renderW = vw * scale;
  const renderH = vh * scale;
  const offsetX = (cw - renderW) / 2;
  const offsetY = (ch - renderH) / 2;
  return { scale, renderW, renderH, offsetX, offsetY, canvasW: cw, canvasH: ch };
}

/**
 * Projects raw camera normalized [0..1] point onto a `<canvas>` that shares
 * `object-cover scale-x-[-1]` CSS transforms with `<video>`.
 */
export function projectRawNormToCoverCanvas(
  normX: number,
  normY: number,
  layout: ObjectCoverLayout,
): Point2DPx {
  return {
    x: layout.offsetX + normX * layout.renderW,
    y: layout.offsetY + normY * layout.renderH,
  };
}

/**
 * Projects raw camera normalized [0..1] point into normalized [0..1] visible mirrored
 * screen coordinates (after `object-cover` cropping + `scale-x-[-1]` mirroring).
 */
export function projectMirroredNormToCoverViewport(
  normX: number,
  normY: number,
  layout: ObjectCoverLayout,
): Point2DPx {
  const pxX = layout.offsetX + (1 - normX) * layout.renderW;
  const pxY = layout.offsetY + normY * layout.renderH;
  return {
    x: pxX / layout.canvasW,
    y: pxY / layout.canvasH,
  };
}

/**
 * Computes tightly-fitted Owner Face bounding box in both visible mirrored viewport [0..1]
 * and `scale-x-[-1]` canvas pixel space.
 */
export function computeOwnerFaceBoxMetrics(
  landmarks: ReadonlyArray<{ x: number; y: number }>,
  videoW: number,
  videoH: number,
  canvasW: number,
  canvasH: number,
): OwnerFaceBoxMetrics | null {
  if (!landmarks || landmarks.length < 10) return null;
  const layout = computeObjectCoverLayout(videoW, videoH, canvasW, canvasH);

  let sMinX = Infinity;
  let sMaxX = -Infinity;
  let sMinY = Infinity;
  let sMaxY = -Infinity;

  let rMinX = Infinity;
  let rMaxX = -Infinity;
  let rMinY = Infinity;
  let rMaxY = -Infinity;

  for (const pt of landmarks) {
    if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
    const sv = projectMirroredNormToCoverViewport(pt.x, pt.y, layout);
    if (sv.x < sMinX) sMinX = sv.x;
    if (sv.x > sMaxX) sMaxX = sv.x;
    if (sv.y < sMinY) sMinY = sv.y;
    if (sv.y > sMaxY) sMaxY = sv.y;

    const rp = projectRawNormToCoverCanvas(pt.x, pt.y, layout);
    if (rp.x < rMinX) rMinX = rp.x;
    if (rp.x > rMaxX) rMaxX = rp.x;
    if (rp.y < rMinY) rMinY = rp.y;
    if (rp.y > rMaxY) rMaxY = rp.y;
  }

  if (!Number.isFinite(sMinX) || sMaxX <= sMinX || sMaxY <= sMinY) return null;
  const padSX = (sMaxX - sMinX) * 0.12;
  const padSY = (sMaxY - sMinY) * 0.14;
  const xMin = sMinX - padSX;
  const xMax = sMaxX + padSX;
  const yMin = sMinY - padSY;
  const yMax = sMaxY + padSY;

  const padRX = (rMaxX - rMinX) * 0.12;
  const padRY = (rMaxY - rMinY) * 0.14;
  const rawXMin = rMinX - padRX;
  const rawXMax = rMaxX + padRX;
  const rawYMin = rMinY - padRY;
  const rawYMax = rMaxY + padRY;

  return {
    xMin,
    xMax,
    yMin,
    yMax,
    centerX: (xMin + xMax) * 0.5,
    centerY: (yMin + yMax) * 0.5,
    width: Math.max(0.03, xMax - xMin),
    height: Math.max(0.04, yMax - yMin),
    rawPx: {
      xMin: rawXMin,
      xMax: rawXMax,
      yMin: rawYMin,
      yMax: rawYMax,
      centerX: (rawXMin + rawXMax) * 0.5,
      centerY: (rawYMin + rawYMax) * 0.5,
      width: Math.max(12, rawXMax - rawXMin),
      height: Math.max(16, rawYMax - rawYMin),
    },
  };
}

/**
 * 60FPS exponential smoother for the live Owner Face bounding box inside the Success
 * confirmation card: damps micro-jitter while snapping cleanly on fast head motion.
 */
export function smoothOwnerFaceBoxMetrics(
  prev: OwnerFaceBoxMetrics | null,
  target: OwnerFaceBoxMetrics | null,
  dtMs: number,
): OwnerFaceBoxMetrics | null {
  if (!target) return null;
  if (!prev) return target;

  const dxPx = Math.abs(target.rawPx.centerX - prev.rawPx.centerX);
  const dyPx = Math.abs(target.rawPx.centerY - prev.rawPx.centerY);
  const dwPx = Math.abs(target.rawPx.width - prev.rawPx.width);
  const dhPx = Math.abs(target.rawPx.height - prev.rawPx.height);
  if (Math.hypot(dxPx, dyPx) >= 42 || dwPx >= 48 || dhPx >= 48) {
    return target;
  }

  const safeDt = Number.isFinite(dtMs) ? Math.max(4, Math.min(200, dtMs)) : 16.67;
  const alpha = 1 - Math.exp(-safeDt / 44);
  const lerp = (a: number, b: number) => a + (b - a) * alpha;

  const xMin = lerp(prev.xMin, target.xMin);
  const xMax = lerp(prev.xMax, target.xMax);
  const yMin = lerp(prev.yMin, target.yMin);
  const yMax = lerp(prev.yMax, target.yMax);

  const rawXMin = lerp(prev.rawPx.xMin, target.rawPx.xMin);
  const rawXMax = lerp(prev.rawPx.xMax, target.rawPx.xMax);
  const rawYMin = lerp(prev.rawPx.yMin, target.rawPx.yMin);
  const rawYMax = lerp(prev.rawPx.yMax, target.rawPx.yMax);

  return {
    xMin,
    xMax,
    yMin,
    yMax,
    centerX: (xMin + xMax) * 0.5,
    centerY: (yMin + yMax) * 0.5,
    width: Math.max(0.03, xMax - xMin),
    height: Math.max(0.04, yMax - yMin),
    rawPx: {
      xMin: rawXMin,
      xMax: rawXMax,
      yMin: rawYMin,
      yMax: rawYMax,
      centerX: (rawXMin + rawXMax) * 0.5,
      centerY: (rawYMin + rawYMax) * 0.5,
      width: Math.max(12, rawXMax - rawXMin),
      height: Math.max(16, rawYMax - rawYMin),
    },
  };
}

/**
 * Continuous 1:1 Account Owner Face Lock verification:
 * compares live face probe strictly 1:1 against the currently logged-in account owner's
 * pose-synchronized angle template + master embedding + craniofacial ratios.
 */
export function verifyOwnerFace1to1(input: {
  probeVector: readonly number[];
  mirroredProbeVector?: readonly number[];
  hybridV2ProbeVector?: readonly number[];
  mirroredHybridV2ProbeVector?: readonly number[];
  legacyV1ProbeVector?: readonly number[];
  mirroredLegacyV1ProbeVector?: readonly number[];
  probeEngine?: 'human-faceres-1024d' | 'arcface-onnx' | 'hybrid-512d';
  yawDeg?: number;
  pitchDeg?: number;
  rollDeg?: number;
  probeRatios?: GeometricAnthropometricRatios;
  ownerTemplate?: OwnerBiometricTemplate | null;
}): OwnerFace1to1Result {
  const livePoseZone = classifyLivePoseZone(input.yawDeg ?? 0, input.pitchDeg ?? 0);
  const template = input.ownerTemplate;
  if (
    !template ||
    !Array.isArray(template.masterEmbedding) ||
    template.masterEmbedding.length === 0
  ) {
    return {
      hasTemplate: false,
      matched: false,
      similarity: 0,
      livePoseZone,
      bestAngle: 'none',
    };
  }

  const targetDim = template.masterEmbedding.length;
  const normMaster = l2Normalize(template.masterEmbedding);
  const ownerEngine = detectBiometricVectorEngine(normMaster, template.biometricEngine);
  const ownerIsLegacyV1 = ownerEngine === 'legacy-v1' || isLegacyV1HybridVector(normMaster);

  // Select the matching-dimension probe vector BEFORE checking length !== template.masterEmbedding.length
  // so 1024-D primary probes paired with 512-D hybridV2/legacyV1 fallbacks verify 512-D owners cleanly.
  let activePrimaryProbe: readonly number[] | undefined;
  let activeMirroredProbe: readonly number[] | undefined;
  let selectedFromFallback = false;

  if (ownerEngine === 'human-faceres-1024d' || ownerEngine === 'arcface-onnx') {
    if (input.probeVector.length === targetDim) {
      activePrimaryProbe = input.probeVector;
      activeMirroredProbe = input.mirroredProbeVector;
    }
  } else if (ownerIsLegacyV1) {
    if (input.legacyV1ProbeVector && input.legacyV1ProbeVector.length === targetDim) {
      activePrimaryProbe = input.legacyV1ProbeVector;
      activeMirroredProbe = input.mirroredLegacyV1ProbeVector;
      selectedFromFallback = true;
    } else if (input.probeVector.length === targetDim) {
      activePrimaryProbe = input.probeVector;
      activeMirroredProbe = input.mirroredProbeVector;
    } else if (input.hybridV2ProbeVector && input.hybridV2ProbeVector.length === targetDim) {
      activePrimaryProbe = input.hybridV2ProbeVector;
      activeMirroredProbe = input.mirroredHybridV2ProbeVector;
      selectedFromFallback = true;
    }
  } else if (input.hybridV2ProbeVector && input.hybridV2ProbeVector.length === targetDim) {
    activePrimaryProbe = input.hybridV2ProbeVector;
    activeMirroredProbe = input.mirroredHybridV2ProbeVector;
    selectedFromFallback = true;
  } else if (input.probeVector.length === targetDim) {
    activePrimaryProbe = input.probeVector;
    activeMirroredProbe = input.mirroredProbeVector;
  } else if (input.legacyV1ProbeVector && input.legacyV1ProbeVector.length === targetDim) {
    activePrimaryProbe = input.legacyV1ProbeVector;
    activeMirroredProbe = input.mirroredLegacyV1ProbeVector;
    selectedFromFallback = true;
  }

  if (!activePrimaryProbe || activePrimaryProbe.length !== targetDim) {
    return {
      hasTemplate: false,
      matched: false,
      similarity: 0,
      livePoseZone,
      bestAngle: 'none',
    };
  }

  const probeEngine = detectBiometricVectorEngine(
    activePrimaryProbe,
    selectedFromFallback ? 'hybrid-512d' : input.probeEngine,
  );
  const mirroredZone = mirrorPoseZone(livePoseZone);
  const isAngled =
    livePoseZone !== 'center' ||
    Math.abs(input.yawDeg ?? 0) > 8 ||
    Math.abs(input.pitchDeg ?? 0) > 6 ||
    Math.abs(input.rollDeg ?? 0) > 10;

  if (ownerEngine === 'human-faceres-1024d') {
    const probeNorm = l2Normalize(activePrimaryProbe);
    let bestSim = cosineSimilarity(probeNorm, normMaster);
    let bestMatchVec: readonly number[] = normMaster;
    let bestAngle: 'master' | FacePoseZone5 = 'master';
    const zones: FacePoseZone5[] = ['center', 'left', 'right', 'up', 'down'];
    for (const z of zones) {
      const av = template.angleEmbeddings?.[z];
      if (Array.isArray(av) && av.length === normMaster.length) {
        const normAv = l2Normalize(av);
        const sim = cosineSimilarity(probeNorm, normAv);
        if (sim > bestSim) {
          bestSim = sim;
          bestMatchVec = normAv;
          bestAngle = z;
        }
      }
    }
    for (const ex of template.exemplarEmbeddings ?? []) {
      if (Array.isArray(ex) && ex.length === normMaster.length) {
        const normEx = l2Normalize(ex);
        const sim = cosineSimilarity(probeNorm, normEx);
        if (sim > bestSim) {
          bestSim = sim;
          bestMatchVec = normEx;
          bestAngle = 'master';
        }
      }
    }
    const bestPair = computeVectorPairMetrics(probeNorm, bestMatchVec);
    const hasPatchPair = Boolean(
      input.probeRatios?.appearancePatch384?.length === 384 &&
        template.geometricRatios?.appearancePatch384?.length === 384,
    );
    const gate2Passed = hasPatchPair
      ? evaluateAppearanceAndCraniofacialGate(input.probeRatios, template.geometricRatios).passed
      : true;
    const owner1024Threshold = 0.76;
    const owner1024CenteredThreshold = 0.70;
    const ownerEuclideanDist = Math.sqrt(Math.max(0, 2 - 2 * Math.max(-1, Math.min(1, bestSim))));
    return {
      hasTemplate: true,
      matched:
        bestSim >= owner1024Threshold &&
        bestPair.centeredCosine >= owner1024CenteredThreshold &&
        ownerEuclideanDist <= 0.69 &&
        gate2Passed,
      similarity: Math.max(0, bestSim),
      livePoseZone,
      bestAngle,
    };
  }

  if (ownerEngine === 'arcface-onnx' && probeEngine !== 'arcface-onnx') {
    return {
      hasTemplate: true,
      matched: false,
      similarity: 0,
      livePoseZone,
      bestAngle: 'none',
    };
  }

  const variants: { zone: FacePoseZone5; vec: number[] }[] = [
    { zone: livePoseZone, vec: l2Normalize(activePrimaryProbe) },
  ];
  if (
    activeMirroredProbe &&
    activeMirroredProbe.length === template.masterEmbedding.length
  ) {
    variants.push({ zone: mirroredZone, vec: l2Normalize(activeMirroredProbe) });
  }

  let bestScore = -1;
  let bestRawCos = 0;
  let bestAngle: 'master' | FacePoseZone5 = 'master';
  let bestMeanCentered = 0;
  let bestWhitened = 0;
  let bestGeomPenalty = 0;

  if (ownerEngine === 'arcface-onnx') {
    for (const variant of variants) {
      const rawAngle = template.angleEmbeddings?.[variant.zone];
      const hasAngle = Array.isArray(rawAngle) && rawAngle.length === normMaster.length;
      const sameZoneVec = hasAngle ? l2Normalize(rawAngle) : normMaster;
      const sameZoneArc = computeArcFaceBiometricScore(variant.vec, sameZoneVec, {
        probeRatios: input.probeRatios ?? null,
        candidateRatios: template.geometricRatios ?? null,
      });
      const masterArc = computeArcFaceBiometricScore(variant.vec, normMaster, {
        probeRatios: input.probeRatios ?? null,
        candidateRatios: template.geometricRatios ?? null,
      });
      const arcScore = hasAngle
        ? 0.55 * sameZoneArc.score + 0.45 * masterArc.score
        : masterArc.score;
      if (arcScore > bestScore) {
        bestScore = arcScore;
        bestRawCos = Math.max(sameZoneArc.rawCos, masterArc.rawCos);
        bestAngle =
          hasAngle && sameZoneArc.score >= masterArc.score - 0.04 ? variant.zone : 'master';
        bestGeomPenalty = Math.max(sameZoneArc.geometricPenalty, masterArc.geometricPenalty);
      }
    }
  } else {
    for (const variant of variants) {
      const rawAngle = template.angleEmbeddings?.[variant.zone];
      const hasAngle = Array.isArray(rawAngle) && rawAngle.length === normMaster.length;
      const sameZoneVec = hasAngle ? l2Normalize(rawAngle) : normMaster;

      const sameZoneDual = computeDualFactorBiometricScore(variant.vec, sameZoneVec, {
        probeRatios: input.probeRatios ?? null,
        candidateRatios: template.geometricRatios ?? null,
      });
      const masterDual = computeDualFactorBiometricScore(variant.vec, normMaster, {
        probeRatios: input.probeRatios ?? null,
        candidateRatios: template.geometricRatios ?? null,
      });

      const dualScore = hasAngle
        ? 0.55 * sameZoneDual.dualFactorScore + 0.45 * masterDual.dualFactorScore
        : masterDual.dualFactorScore;

      if (dualScore > bestScore) {
        bestScore = dualScore;
        const dom =
          sameZoneDual.dualFactorScore >= masterDual.dualFactorScore ? sameZoneDual : masterDual;
        bestRawCos = Math.max(sameZoneDual.rawCos, masterDual.rawCos);
        bestAngle =
          hasAngle && sameZoneDual.dualFactorScore >= masterDual.dualFactorScore - 0.04
            ? variant.zone
            : 'master';
        bestMeanCentered = dom.meanCenteredCos;
        bestWhitened = Math.max(sameZoneDual.whitenedCos, masterDual.whitenedCos);
        bestGeomPenalty = Math.max(sameZoneDual.geometricPenalty, masterDual.geometricPenalty);
      }
    }
  }

  if (ownerEngine === 'arcface-onnx') {
    const arcOwnerThreshold = 0.76;
    const ownerEuclidOk = Math.sqrt(Math.max(0, 2 - 2 * Math.max(-1, Math.min(1, bestRawCos)))) <= 0.69;
    const matched = bestScore >= arcOwnerThreshold && bestRawCos >= arcOwnerThreshold && ownerEuclidOk && bestGeomPenalty <= 0.16;
    return {
      hasTemplate: true,
      matched,
      similarity: Math.max(0, bestScore),
      livePoseZone,
      bestAngle,
    };
  }

  const ownerThreshold = Math.max(
    0.76,
    ownerIsLegacyV1
      ? isAngled
        ? 0.76
        : 0.78
      : isAngled
        ? 0.76
        : 0.76,
  );
  const hybridEuclidOk =
    Math.sqrt(Math.max(0, 2 - 2 * Math.max(-1, Math.min(1, bestRawCos)))) <= 0.69;
  const matched =
    bestScore >= ownerThreshold &&
    bestRawCos >= 0.76 &&
    hybridEuclidOk &&
    bestMeanCentered >= (ownerIsLegacyV1 ? (isAngled ? 0.54 : 0.62) : isAngled ? 0.50 : 0.58) &&
    bestWhitened >= (ownerIsLegacyV1 ? (isAngled ? 0.34 : 0.40) : isAngled ? 0.30 : 0.35) &&
    bestGeomPenalty <= 0.16;

  return {
    hasTemplate: true,
    matched,
    similarity: Math.max(0, bestScore),
    livePoseZone,
    bestAngle,
  };
}

/**
 * Checks if a MediaPipe 33-pt Pose skeleton's head keypoints fall inside the owner's face box
 * (Condition 1: Skeleton & Shoulder linkage to Owner Face Box).
 */
export function isPoseSkeletonLinkedToOwnerFace(
  pose: ReadonlyArray<{ x: number; y: number; visibility?: number }> | null | undefined,
  ownerFaceBox: OwnerFaceBoxMetrics | null,
  layout: ObjectCoverLayout,
): boolean {
  if (!pose || pose.length < 13 || !ownerFaceBox) return false;
  const padX = Math.max(0.04, ownerFaceBox.width * 0.42);
  const padY = Math.max(0.04, ownerFaceBox.height * 0.48);
  const minX = ownerFaceBox.xMin - padX;
  const maxX = ownerFaceBox.xMax + padX;
  const minY = ownerFaceBox.yMin - padY;
  const maxY = ownerFaceBox.yMax + padY;

  let visibleHeadCount = 0;
  for (const idx of [0, 2, 5]) {
    const pt = pose[idx];
    if (!pt || (pt.visibility ?? 1) < 0.25) continue;
    visibleHeadCount += 1;
    const sv = projectMirroredNormToCoverViewport(pt.x, pt.y, layout);
    if (sv.x >= minX && sv.x <= maxX && sv.y >= minY && sv.y <= maxY) {
      return true;
    }
  }
  return visibleHeadCount === 0;
}

export const OWNER_STRICT_MIN_HAND_FACE_SCALE = 0.44;
export const OWNER_STRICT_MAX_HAND_FACE_SCALE = 2.6;
export const OWNER_STRICT_MAX_WINGSPAN_FACE_W = 1.95;
export const OWNER_STRICT_CLOSE_FACE_H = 0.14;
export const OWNER_STRICT_FAR_POSE_MAX_REACH_FACE_W = 2.2;

/**
 * Computes isotropic 2D pixel ratio of a detected 21-pt hand relative to the owner's face height
 * in the visible rendered viewport. Distant background hands shrink roughly with 1/z (~0.15-0.36),
 * whereas hands held up by the foreground owner typically measure ~0.50-1.40x owner face height.
 */
export function computeOwnerHandToFaceScaleRatio(
  hand: ReadonlyArray<{ x: number; y: number }>,
  ownerFaceBox: OwnerFaceBoxMetrics,
  layout: ObjectCoverLayout,
): number {
  const wrist = hand[0];
  if (!wrist || !Number.isFinite(wrist.x) || !Number.isFinite(wrist.y)) return 0;

  let maxFingerLenPx = 0;
  for (const idx of [4, 8, 12, 16, 20]) {
    const tip = hand[idx];
    if (!tip || !Number.isFinite(tip.x) || !Number.isFinite(tip.y)) continue;
    const lenPx = Math.hypot(
      (tip.x - wrist.x) * layout.renderW,
      (tip.y - wrist.y) * layout.renderH,
    );
    if (lenPx > maxFingerLenPx) {
      maxFingerLenPx = lenPx;
    }
  }

  const middleMcp = hand[9];
  const palmCoreLenPx =
    middleMcp && Number.isFinite(middleMcp.x) && Number.isFinite(middleMcp.y)
      ? Math.hypot(
          (middleMcp.x - wrist.x) * layout.renderW,
          (middleMcp.y - wrist.y) * layout.renderH,
        )
      : 0;

  const indexMcp = hand[5];
  const pinkyMcp = hand[17];
  const palmWidthPx =
    indexMcp &&
    pinkyMcp &&
    Number.isFinite(indexMcp.x) &&
    Number.isFinite(indexMcp.y) &&
    Number.isFinite(pinkyMcp.x) &&
    Number.isFinite(pinkyMcp.y)
      ? Math.hypot(
          (pinkyMcp.x - indexMcp.x) * layout.renderW,
          (pinkyMcp.y - indexMcp.y) * layout.renderH,
        )
      : 0;

  const effectiveHandPx = Math.max(maxFingerLenPx, palmCoreLenPx * 1.85, palmWidthPx * 1.95);
  const ownerFaceHeightPx = Math.max(16, ownerFaceBox.height * layout.canvasH);
  return effectiveHandPx / ownerFaceHeightPx;
}

/**
 * Owner-Bound Kinematic Hand Filter:
 * - Blocks immediately when owner face is missing, multi-person (`faceCount > 1`),
 *   impostor face (`!ownerFaceVerified`), or `hands.length > 2`.
 * - Accepts ONLY hands inside the Owner Anatomical Envelope anchored to `ownerFaceBox`:
 *   - Left hand (viewer left): `centerX - wingspan * faceW <= handX <= centerX - 0.06 * faceW`
 *   - Right hand (viewer right): `centerX + 0.06 * faceW <= handX <= centerX + wingspan * faceW`
 *   - Elevation height: `topY - 1.5 * faceH <= handY <= bottomY + 1.2 * faceH`
 * - When `strictHandScaleAndPoseAttachment` is enabled, also enforces 3D perspective hand-to-face
 *   scale gating, owner-pose wrist attachment, and disables close-range Pose-only wrist fallback.
 */
export function evaluateOwnerBoundKinematicHands(input: {
  ownerFaceVerified: boolean;
  ownerFaceBox: OwnerFaceBoxMetrics | null;
  faceCount: number;
  ownerName: string;
  hands: ReadonlyArray<ReadonlyArray<{ x: number; y: number }>>;
  pose?: ReadonlyArray<{ x: number; y: number; visibility?: number }> | null;
  poseCount?: number;
  videoW: number;
  videoH: number;
  canvasW: number;
  canvasH: number;
  strictHandScaleAndPoseAttachment?: boolean;
}): OwnerBoundHandEvaluation {
  const layout = computeObjectCoverLayout(
    input.videoW,
    input.videoH,
    input.canvasW,
    input.canvasH,
  );

  if (input.faceCount > 1 || (typeof input.poseCount === 'number' && input.poseCount > 1)) {
    return {
      status: 'MULTI_PERSON',
      leftUp: false,
      rightUp: false,
      bothUp: false,
      singleOnly: false,
      intruderHandDetected: false,
      poseLinkedToOwner: false,
      alertBannerTh: 'พบผู้อื่นอยู่ในเฟรม กรุณาให้เจ้าของบัญชีอยู่หน้ากล้องเพียงคนเดียว',
      alertBannerEn: 'Multiple people detected — account owner must be alone in front of the camera',
      alertBannerCn: '画面中检测到多名人员，请仅由账户本人面向摄像头',
      intruderPalms: [],
    };
  }

  if (input.faceCount === 0 || !input.ownerFaceBox) {
    return {
      status: 'NO_OWNER_FACE',
      leftUp: false,
      rightUp: false,
      bothUp: false,
      singleOnly: false,
      intruderHandDetected: false,
      poseLinkedToOwner: false,
      alertBannerTh: 'ไม่พบใบหน้าเจ้าของบัญชี กรุณามองกล้องขณะยกมือ',
      alertBannerEn: 'Owner face not found — please face the camera while raising hands',
      alertBannerCn: '未检测到本人面部，请在举手时直视摄像头',
      intruderPalms: [],
    };
  }

  if (!input.ownerFaceVerified) {
    return {
      status: 'IMPOSTOR_FACE',
      leftUp: false,
      rightUp: false,
      bothUp: false,
      singleOnly: false,
      intruderHandDetected: false,
      poseLinkedToOwner: false,
      alertBannerTh: `คุณไม่ใช่เจ้าของบัญชี (${input.ownerName}) ไม่สามารถทำรายการแทนกันได้`,
      alertBannerEn: `Identity mismatch — you are not the account owner (${input.ownerName})`,
      alertBannerCn: `身份不匹配 — 您不是账户本人 (${input.ownerName})，无法代为操作`,
      intruderPalms: [],
    };
  }

  const box = input.ownerFaceBox;
  const poseLinkedToOwner = input.pose
    ? isPoseSkeletonLinkedToOwnerFace(input.pose, box, layout)
    : true;

  if (input.hands.length > 2) {
    const intruderPalms: OwnerBoundPalmPoint[] = input.hands.map((h) => {
      const anchor = h[9] ?? h[0] ?? { x: 0.5, y: 0.5 };
      const rp = projectRawNormToCoverCanvas(anchor.x, anchor.y, layout);
      const sv = projectMirroredNormToCoverViewport(anchor.x, anchor.y, layout);
      return { rawX: rp.x, rawY: rp.y, screenNormX: sv.x, screenNormY: sv.y };
    });
    return {
      status: 'INTRUDER_HAND',
      leftUp: false,
      rightUp: false,
      bothUp: false,
      singleOnly: false,
      intruderHandDetected: true,
      poseLinkedToOwner,
      alertBannerTh: 'ตรวจพบมือของบุคคลอื่น กรุณาให้เจ้าของบัญชียกมือด้วยตนเองเท่านั้น',
      alertBannerEn: 'Another person’s hand detected — only the account owner may raise hands',
      alertBannerCn: '检测到他人手部，请仅由账户本人亲自举起双手',
      intruderPalms,
    };
  }

  const strict = Boolean(input.strictHandScaleAndPoseAttachment);
  const wingspanFactor = strict ? OWNER_STRICT_MAX_WINGSPAN_FACE_W : 2.8;
  const leftMinX = box.centerX - wingspanFactor * box.width;
  const leftMaxX = box.centerX - 0.06 * box.width;
  const rightMinX = box.centerX + 0.06 * box.width;
  const rightMaxX = box.centerX + wingspanFactor * box.width;
  // Allow elderly users to raise hands anywhere from chest/mid-frame (y <= 0.72+) up to top of frame
  const minHandY = Math.min(-0.08, box.yMin - 1.5 * box.height);
  const maxHandY = Math.min(0.92, Math.max(0.76, box.yMax + 1.2 * box.height));

  let boundLeftPalm: OwnerBoundPalmPoint | undefined;
  let boundRightPalm: OwnerBoundPalmPoint | undefined;
  let leftCountOnSide = 0;
  let rightCountOnSide = 0;
  let intruderHandDetected = false;
  const intruderPalms: OwnerBoundPalmPoint[] = [];
  const validInEnvelopePalms: OwnerBoundPalmPoint[] = [];

  for (const h of input.hands) {
    if (h.length < 21) continue;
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

    const horizontalInOwnerSpan =
      sv.x >= leftMinX && sv.x <= rightMaxX;
    const verticalInRaiseWindow =
      sv.y >= minHandY && (sv.y <= maxHandY || anchor.y < 0.72);

    if (!horizontalInOwnerSpan) {
      // Hand pokes in horizontally outside owner's anatomical wingspan
      intruderHandDetected = true;
      intruderPalms.push(pt);
      continue;
    }

    if (!verticalInRaiseWindow) {
      continue;
    }

    if (strict) {
      // 3D perspective depth check: distant background hands appear much smaller than owner's face
      const scaleRatio = computeOwnerHandToFaceScaleRatio(h, box, layout);
      if (
        scaleRatio < OWNER_STRICT_MIN_HAND_FACE_SCALE ||
        scaleRatio > OWNER_STRICT_MAX_HAND_FACE_SCALE
      ) {
        intruderHandDetected = true;
        intruderPalms.push(pt);
        continue;
      }

      // Owner-Pose wrist attachment check: reject bystander hand if owner's own arm is clearly down
      if (poseLinkedToOwner && input.pose && input.pose.length >= 21) {
        const isLeftSide = sv.x < box.centerX;
        const sh = input.pose[isLeftSide ? POSE_INDEX.LEFT_SHOULDER : POSE_INDEX.RIGHT_SHOULDER];
        const wr = input.pose[isLeftSide ? POSE_INDEX.LEFT_WRIST : POSE_INDEX.RIGHT_WRIST];
        if (sh && (sh.visibility ?? 0) >= 0.45 && wr && (wr.visibility ?? 0) >= 0.55) {
          const wrSv = projectMirroredNormToCoverViewport(wr.x, wr.y, layout);
          if (
            wr.y > sh.y + 0.14 &&
            Math.hypot(sv.x - wrSv.x, sv.y - wrSv.y) > Math.max(0.18, 1.15 * box.width)
          ) {
            intruderHandDetected = true;
            intruderPalms.push(pt);
            continue;
          }
        }
      }
    }

    validInEnvelopePalms.push(pt);

    const inLeftZone = sv.x >= leftMinX && sv.x <= leftMaxX;
    const inRightZone = sv.x >= rightMinX && sv.x <= rightMaxX;

    if (inLeftZone) {
      leftCountOnSide += 1;
      if (leftCountOnSide > 1) {
        intruderHandDetected = true;
        intruderPalms.push(pt);
      } else {
        boundLeftPalm = pt;
      }
    } else if (inRightZone) {
      rightCountOnSide += 1;
      if (rightCountOnSide > 1) {
        intruderHandDetected = true;
        intruderPalms.push(pt);
      } else {
        boundRightPalm = pt;
      }
    } else if (sv.x < box.centerX && !boundLeftPalm) {
      boundLeftPalm = pt;
    } else if (sv.x >= box.centerX && !boundRightPalm) {
      boundRightPalm = pt;
    }
  }

  // If 2 clearly separated owner hands were detected inside the anatomical envelope
  // while the user stood slightly off-center, bind leftmost -> Left and rightmost -> Right cleanly.
  if (
    !intruderHandDetected &&
    validInEnvelopePalms.length === 2 &&
    (!boundLeftPalm || !boundRightPalm)
  ) {
    const [first, second] = [...validInEnvelopePalms].sort(
      (a, b) => a.screenNormX - b.screenNormX,
    );
    if (second.screenNormX - first.screenNormX >= 0.06) {
      boundLeftPalm = first;
      boundRightPalm = second;
    }
  }

  // Dual-Detector Fallback: owner-linked upper-body Pose wrist keypoints (left_wrist / right_wrist).
  // In strict mode, close-range users must show real 21-pt HandLandmarker hands (prevents Pose
  // from stretching onto neighboring bystanders), and far-range Pose requires above-shoulder reach checks.
  const allowPoseWristFallback = !strict || box.height < OWNER_STRICT_CLOSE_FACE_H;
  if (
    allowPoseWristFallback &&
    !intruderHandDetected &&
    poseLinkedToOwner &&
    input.pose &&
    input.pose.length >= 21 &&
    (!boundLeftPalm || !boundRightPalm)
  ) {
    const lSh = input.pose[POSE_INDEX.LEFT_SHOULDER];
    const rSh = input.pose[POSE_INDEX.RIGHT_SHOULDER];
    const lEl = input.pose[POSE_INDEX.LEFT_ELBOW];
    const rEl = input.pose[POSE_INDEX.RIGHT_ELBOW];
    const lWr = input.pose[POSE_INDEX.LEFT_WRIST];
    const rWr = input.pose[POSE_INDEX.RIGHT_WRIST];
    const fallbackShY = Math.max(0.66, box.yMax + 0.08);
    const lShY = lSh && (lSh.visibility ?? 1) >= 0.3 ? lSh.y : fallbackShY;
    const rShY = rSh && (rSh.visibility ?? 1) >= 0.3 ? rSh.y : fallbackShY;

    for (const [wr, sh, el, shY] of [
      [lWr, lSh, lEl, lShY],
      [rWr, rSh, rEl, rShY],
    ] as const) {
      if (!wr) continue;
      if (strict) {
        if (!sh || (sh.visibility ?? 0) < 0.5 || (wr.visibility ?? 0) < 0.55) continue;
        if (wr.y > sh.y - 0.04) continue;
        if (el && (el.visibility ?? 0) >= 0.45 && el.y > sh.y + 0.06) continue;
        const reachDist = Math.hypot(wr.x - sh.x, wr.y - sh.y);
        if (reachDist > Math.max(0.28, OWNER_STRICT_FAR_POSE_MAX_REACH_FACE_W * box.width)) {
          continue;
        }
      } else {
        if ((wr.visibility ?? 0) < 0.35 || wr.y > Math.min(0.84, shY + 0.06)) continue;
      }
      const sv = projectMirroredNormToCoverViewport(wr.x, wr.y, layout);
      const rp = projectRawNormToCoverCanvas(wr.x, wr.y, layout);
      if (sv.y < minHandY || sv.y > maxHandY) continue;
      if (sv.x < leftMinX || sv.x > rightMaxX) continue;
      const pt: OwnerBoundPalmPoint = {
        rawX: rp.x,
        rawY: rp.y,
        screenNormX: sv.x,
        screenNormY: sv.y,
      };
      if (sv.x < box.centerX && !boundLeftPalm) {
        boundLeftPalm = pt;
      } else if (sv.x >= box.centerX && !boundRightPalm) {
        boundRightPalm = pt;
      }
    }
  }

  if (intruderHandDetected) {
    return {
      status: 'INTRUDER_HAND',
      leftUp: false,
      rightUp: false,
      bothUp: false,
      singleOnly: false,
      intruderHandDetected: true,
      poseLinkedToOwner,
      alertBannerTh: 'ตรวจพบมือของบุคคลอื่น กรุณาให้เจ้าของบัญชียกมือด้วยตนเองเท่านั้น',
      alertBannerEn: 'Another person’s hand detected — only the account owner may raise hands',
      alertBannerCn: '检测到他人手部，请仅由账户本人亲自举起双手',
      intruderPalms,
    };
  }

  const leftUp = Boolean(boundLeftPalm);
  const rightUp = Boolean(boundRightPalm);
  const bothUp = leftUp && rightUp;
  const singleOnly = (leftUp || rightUp) && !bothUp;

  return {
    status: bothUp ? 'OK_BOTH_HANDS' : 'OK_WAITING_BOTH',
    leftUp,
    rightUp,
    bothUp,
    singleOnly,
    intruderHandDetected: false,
    poseLinkedToOwner,
    boundLeftPalm,
    boundRightPalm,
    intruderPalms: [],
  };
}

/**
 * Draws upright, non-mirrored text + background pill onto a CSS `scale-x-[-1]` mirrored `<canvas>`.
 */
export function drawUprightLabelOnMirroredCanvas(
  ctx: CanvasRenderingContext2D,
  rawX: number,
  rawY: number,
  text: string,
  bgColor: string,
  textColor = '#FFFFFF',
  align: 'left' | 'center' = 'left',
  font = '800 16px "Sarabun", sans-serif',
): void {
  ctx.save();
  ctx.font = font;
  const fontSizeMatch = /(\d+(?:\.\d+)?)px/.exec(font);
  const fontSizePx = fontSizeMatch ? Number(fontSizeMatch[1]) : 16;
  const padX = Math.max(4, Number((fontSizePx * 0.78).toFixed(1)));
  const tw = ctx.measureText(text).width;
  const pillW = tw + padX * 2;
  const pillH = Math.max(9, Number((fontSizePx * 1.78).toFixed(1)));

  ctx.translate(rawX, rawY);
  // Cancel outer CSS `scale-x-[-1]` so glyphs appear left-to-right readable!
  ctx.scale(-1, 1);

  const rx = align === 'center' ? -pillW / 2 : 0;
  const ry = -pillH / 2;

  ctx.fillStyle = bgColor;
  ctx.beginPath();
  ctx.roundRect(rx, ry, pillW, pillH, pillH / 2);
  ctx.fill();

  ctx.fillStyle = textColor;
  ctx.textAlign = align === 'center' ? 'center' : 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, align === 'center' ? 0 : rx + padX, 0);
  ctx.restore();
}

export interface OwnerLockRoiRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ConfirmAutoZoomTransform {
  tx: number;
  ty: number;
  scale: number;
  cssTransform: string;
}

/**
 * Login-parity Auto-Zoom constants for the Verified Confirmation camera preview
 * (identical framing target & 3.8x telephoto magnification to the Face Login screen).
 */
export const CONFIRM_AUTO_ZOOM_TARGET_FACE_H = 0.38;
export const CONFIRM_AUTO_ZOOM_MAX_FACTOR = 3.8;
export const CONFIRM_AUTO_ZOOM_FACE_ROI_MARGIN = 1.18;
export const CONFIRM_OWNER_ANCHOR_HOLD_MS = 850;

/**
 * Pre-converges the Confirmation Modal Rust Auto-Zoom controller directly from the Face Login
 * screen's tracked face box so distant patients stay seamlessly zoomed in on Frame 1 instead of
 * resetting back to 1.0x when the Verified Confirmation Card opens.
 */
export function seedConfirmAutoZoomFromBox<TState>(
  controller: {
    reset(): void;
    step(input: {
      hasFace: boolean;
      faceCx?: number;
      faceCy?: number;
      faceW?: number;
      faceH?: number;
      dtMs: number;
      targetFaceH?: number;
      maxZoom?: number;
    }): TState;
  },
  rawFaceBox: { x: number; y: number; width: number; height: number },
  steps = 5,
): TState {
  controller.reset();
  const faceCx = rawFaceBox.x + rawFaceBox.width * 0.5;
  const faceCy = rawFaceBox.y + rawFaceBox.height * 0.5;
  const totalSteps = Math.max(1, Math.min(12, Math.floor(steps)));
  let state!: TState;
  for (let i = 0; i < totalSteps; i += 1) {
    state = controller.step({
      hasFace: true,
      faceCx,
      faceCy,
      faceW: rawFaceBox.width,
      faceH: rawFaceBox.height,
      dtMs: 220,
      targetFaceH: CONFIRM_AUTO_ZOOM_TARGET_FACE_H,
      maxZoom: CONFIRM_AUTO_ZOOM_MAX_FACTOR,
    });
  }
  return state;
}

/**
 * Computes GPU `translate3d + scale` CSS transform for the Verified Confirmation camera stage
 * (`origin-top-left` wrapper containing `object-cover scale-x-[-1]` video + canvas), keeping the
 * verified owner centered and edge-clamped with zero black borders.
 */
export function computeConfirmAutoZoomTransform(params: {
  videoW: number;
  videoH: number;
  containerW: number;
  containerH: number;
  zoom: number;
  panCx: number;
  panCy: number;
  mirrored?: boolean;
}): ConfirmAutoZoomTransform {
  const { videoW, videoH, containerW, containerH, zoom, panCx, panCy, mirrored = true } = params;
  if (
    !Number.isFinite(zoom) ||
    zoom <= 1.005 ||
    containerW <= 0 ||
    containerH <= 0 ||
    videoW <= 0 ||
    videoH <= 0
  ) {
    return {
      tx: 0,
      ty: 0,
      scale: 1,
      cssTransform: 'translate3d(0px, 0px, 0) scale(1)',
    };
  }
  const coverScale = Math.max(containerW / videoW, containerH / videoH);
  const renderW = videoW * coverScale;
  const renderH = videoH * coverScale;
  const ox = (renderW - containerW) * 0.5;
  const oy = (renderH - containerH) * 0.5;
  const visCx = (mirrored ? 1 - panCx : panCx) * renderW - ox;
  const visCy = panCy * renderH - oy;
  const tx = Math.max(containerW * (1 - zoom), Math.min(0, containerW * 0.5 - visCx * zoom));
  const ty = Math.max(containerH * (1 - zoom), Math.min(0, containerH * 0.5 - visCy * zoom));
  return {
    tx,
    ty,
    scale: zoom,
    cssTransform: `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${zoom.toFixed(4)})`,
  };
}

/**
 * Computes the active zoomed sensor ROI (`[0..1]` raw video coords) from Rust Auto-Zoom state
 * so Face, Hand, and Pose detectors zoom in onto the verified owner and crop out far-edge bystanders.
 */
export function computeConfirmAutoZoomRoi(
  zoomState: {
    isZoomActive: boolean;
    panCx: number;
    panCy: number;
    roiW: number;
    roiH: number;
  },
  marginScale = 1.04,
): OwnerLockRoiRect | null {
  if (!zoomState.isZoomActive || zoomState.roiW >= 0.96 || zoomState.roiH >= 0.96) {
    return null;
  }
  const w = Math.min(1, Math.max(0.18, zoomState.roiW * marginScale));
  const h = Math.min(1, Math.max(0.18, zoomState.roiH * marginScale));
  const x = Math.max(0, Math.min(1 - w, zoomState.panCx - w * 0.5));
  const y = Math.max(0, Math.min(1 - h, zoomState.panCy - h * 0.5));
  return { x, y, w, h };
}

/**
 * Computes a wider upper-body + raised-hands sensor ROI (`[0..1]` raw video coords) from the
 * active Rust Auto-Zoom state when visual/face zoom ramps up toward `3.8x`.
 * Keeps both raised hands and shoulders cleanly inside the gesture detector crop while still
 * excluding far-edge background bystanders.
 */
export function computeConfirmGestureAutoZoomRoi(
  zoomState: {
    isZoomActive: boolean;
    zoom?: number;
    panCx: number;
    panCy: number;
    roiW: number;
    roiH: number;
  },
  minWidthFrac = 0.44,
): OwnerLockRoiRect | null {
  if (!zoomState.isZoomActive || zoomState.roiW >= 0.94 || zoomState.roiH >= 0.94) {
    return null;
  }
  const effZoom =
    typeof zoomState.zoom === 'number' && Number.isFinite(zoomState.zoom) && zoomState.zoom > 1
      ? zoomState.zoom
      : zoomState.roiW > 0
        ? 1 / zoomState.roiW
        : 1;
  // Smoothly widen gesture ROI relative to tight face ROI as zoom rises (1.22x at 1.4x -> 1.86x at 3.8x)
  const dynMarginW = Math.min(1.88, Math.max(1.22, 1.05 + (effZoom - 1) * 0.29));
  const dynMarginH = Math.min(1.85, Math.max(1.2, 1.05 + (effZoom - 1) * 0.28));
  const w = Math.min(1, Math.max(minWidthFrac, zoomState.roiW * dynMarginW));
  const h = Math.min(1, Math.max(minWidthFrac, zoomState.roiH * dynMarginH));
  if (w >= 0.96 && h >= 0.96) {
    return null;
  }
  const centerY = Math.min(1, zoomState.panCy + h * 0.06);
  const x = Math.max(0, Math.min(1 - w, zoomState.panCx - w * 0.5));
  const y = Math.max(0, Math.min(1 - h, centerY - h * 0.5));
  return { x, y, w, h };
}

/**
 * Maps landmarks detected inside a zoomed sensor ROI back into full normalized `[0..1]` video
 * coordinates so face boxes, owner-hand envelopes, and canvas overlays stay 1:1 aligned.
 */
export function mapRoiLandmarksToFullFrame<
  T extends { x: number; y: number; z?: number; visibility?: number },
>(landmarks: readonly T[], roi: OwnerLockRoiRect | null): T[] {
  if (!roi) return [...landmarks];
  return landmarks.map((pt) => ({
    ...pt,
    x: roi.x + pt.x * roi.w,
    y: roi.y + pt.y * roi.h,
    ...(typeof pt.z === 'number' ? { z: pt.z * roi.w } : {}),
  }));
}

/**
 * Selects the verified owner's face when multiple faces appear in frame by prioritizing spatial
 * continuity with the verified owner's last known face anchor (instead of blindly jumping to a
 * closer bystander walking past the edge of the room).
 */
export function selectOwnerAnchoredFace<T extends { x: number; y: number }>(
  faces: ReadonlyArray<ReadonlyArray<T>>,
  ownerAnchorBox: { x: number; y: number; width: number; height: number } | null,
  activeRoi?: OwnerLockRoiRect | null,
): {
  primaryFace: ReadonlyArray<T> | null;
  extraFaces: ReadonlyArray<ReadonlyArray<T>>;
  effectiveFaceCount: number;
} {
  if (!faces || faces.length === 0) {
    return { primaryFace: null, extraFaces: [], effectiveFaceCount: 0 };
  }

  const measured = faces
    .map((lm) => {
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const p of lm) {
        if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
      if (!Number.isFinite(minX) || maxX <= minX || maxY <= minY) return null;
      const w = maxX - minX;
      const h = maxY - minY;
      return {
        lm,
        cx: (minX + maxX) * 0.5,
        cy: (minY + maxY) * 0.5,
        w,
        h,
        area: w * h,
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  if (measured.length === 0) {
    return { primaryFace: null, extraFaces: [], effectiveFaceCount: 0 };
  }

  // Filter out far-edge background bystanders strictly outside the active zoomed owner ROI
  const inZone = activeRoi
    ? measured.filter(
        (m) =>
          m.cx >= activeRoi.x &&
          m.cx <= activeRoi.x + activeRoi.w &&
          m.cy >= activeRoi.y &&
          m.cy <= activeRoi.y + activeRoi.h,
      )
    : measured;
  const pool = inZone.length > 0 ? inZone : measured;

  if (pool.length === 1) {
    return {
      primaryFace: pool[0].lm,
      extraFaces: [],
      effectiveFaceCount: 1,
    };
  }

  let primary = pool[0];
  if (ownerAnchorBox && ownerAnchorBox.width > 0.01 && ownerAnchorBox.height > 0.01) {
    const anchorCx = ownerAnchorBox.x + ownerAnchorBox.width * 0.5;
    const anchorCy = ownerAnchorBox.y + ownerAnchorBox.height * 0.5;
    const anchorDiag = Math.max(0.06, Math.hypot(ownerAnchorBox.width, ownerAnchorBox.height));
    let bestCost = Infinity;
    for (const cand of pool) {
      const dist = Math.hypot(cand.cx - anchorCx, cand.cy - anchorCy);
      const sizeRatio = Math.max(
        cand.h / Math.max(0.02, ownerAnchorBox.height),
        ownerAnchorBox.height / Math.max(0.02, cand.h),
      );
      const cost = dist / anchorDiag + Math.max(0, sizeRatio - 1) * 0.35;
      if (cost < bestCost) {
        bestCost = cost;
        primary = cand;
      }
    }
  } else {
    primary = [...pool].sort((a, b) => b.area - a.area)[0];
  }

  // Only count secondary faces that are meaningful in size (>= 35% of primary height) and inside the active zone
  const significantExtras = pool.filter(
    (cand) => cand !== primary && cand.h >= primary.h * 0.35,
  );
  return {
    primaryFace: primary.lm,
    extraFaces: significantExtras.map((c) => c.lm),
    effectiveFaceCount: 1 + significantExtras.length,
  };
}

/**
 * Renders the Owner Face Bounding Box + Label + Owner Biometric Tether HUD + Intruder warnings
 * directly onto a full-bleed `scale-x-[-1]` canvas matching `<video class="object-cover scale-x-[-1]" />`.
 */
export function drawOwnerBiometricOverlayOnCanvas(
  ctx: CanvasRenderingContext2D,
  cw: number,
  ch: number,
  params: {
    ownerName: string;
    faceBox: OwnerFaceBoxMetrics | null;
    extraFaceBoxes?: OwnerFaceBoxMetrics[];
    ownerFaceVerified: boolean;
    faceCount: number;
    handEval?: OwnerBoundHandEvaluation | null;
    stageZoom?: number;
  },
): void {
  const {
    ownerName,
    faceBox,
    extraFaceBoxes = [],
    ownerFaceVerified,
    faceCount,
    handEval,
    stageZoom = 1,
  } = params;
  const safeZoom = Number.isFinite(stageZoom) ? Math.max(1, Math.min(4.0, stageZoom)) : 1;
  const invZ = 1 / safeZoom;

  const drawFaceBox = (
    box: OwnerFaceBoxMetrics,
    color: string,
    labelText: string,
    dashed = false,
  ) => {
    const { xMin, yMin, width, height, xMax } = box.rawPx;
    ctx.save();
    ctx.shadowBlur = 0;
    if (dashed) ctx.setLineDash([7 * invZ, 5 * invZ]);
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.48)';
    ctx.lineWidth = Math.max(1.2, 5 * invZ);
    ctx.beginPath();
    ctx.roundRect(xMin, yMin, width, height, Math.max(3.5, 14 * invZ));
    ctx.stroke();

    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(0.8, 3 * invZ);
    ctx.beginPath();
    ctx.roundRect(xMin, yMin, width, height, Math.max(3.5, 14 * invZ));
    ctx.stroke();
    ctx.restore();

    // Put upright label above right edge (since scale-x-[-1] flips xMax -> visual left!)
    // Scale font & vertical offset inversely by stageZoom so pill stays crisp under GPU Auto-Zoom up to 3.8x
    const baseFontPx = cw >= 640 ? 20 : cw >= 460 ? 17 : 14;
    const dynamicFontPx = Math.max(4.8, Number((baseFontPx * invZ).toFixed(1)));
    const labelAnchorX = xMax;
    const labelAnchorY = Math.max(
      Number((dynamicFontPx * 1.15).toFixed(1)),
      yMin - Number((dynamicFontPx * 1.05).toFixed(1)),
    );
    drawUprightLabelOnMirroredCanvas(
      ctx,
      labelAnchorX,
      labelAnchorY,
      labelText,
      color,
      '#FFFFFF',
      'left',
      `800 ${dynamicFontPx}px "Sarabun", sans-serif`,
    );
  };

  if (faceBox) {
    if (faceCount > 1) {
      drawFaceBox(faceBox, '#F59E0B', 'พบมากกว่า 1 คนในเฟรม', true);
    } else if (ownerFaceVerified) {
      drawFaceBox(faceBox, '#10B981', `ยืนยันเจ้าของบัญชี: ${ownerName}`, false);
    } else {
      drawFaceBox(faceBox, '#EF4444', `ไม่ใช่เจ้าของบัญชี (${ownerName})`, false);
    }
  }

  for (const extra of extraFaceBoxes) {
    drawFaceBox(extra, '#EF4444', 'บุคคลอื่น', true);
  }

  if (handEval) {
    // Glowing Emerald Dashed Biometric Tether connecting Owner Face Box to bound Left & Right hands
    if (ownerFaceVerified && faceBox && !handEval.intruderHandDetected) {
      const faceLAnchorX = faceBox.rawPx.xMax - faceBox.rawPx.width * 0.15;
      const faceRAnchorX = faceBox.rawPx.xMin + faceBox.rawPx.width * 0.15;
      const faceAnchorY = faceBox.rawPx.centerY;

      const drawTetherAndPalm = (
        palm: OwnerBoundPalmPoint | undefined,
        anchorX: number,
        anchorY: number,
      ) => {
        if (!palm) return;
        ctx.save();
        ctx.shadowBlur = 0;
        ctx.setLineDash([7 * invZ, 5 * invZ]);
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.45)';
        ctx.lineWidth = Math.max(1.8, 4.5 * invZ);
        ctx.beginPath();
        ctx.moveTo(anchorX, anchorY);
        ctx.lineTo(palm.rawX, palm.rawY);
        ctx.stroke();

        ctx.strokeStyle = '#10B981';
        ctx.lineWidth = Math.max(1.2, 2.5 * invZ);
        ctx.beginPath();
        ctx.moveTo(anchorX, anchorY);
        ctx.lineTo(palm.rawX, palm.rawY);
        ctx.stroke();

        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.arc(palm.rawX, palm.rawY, Math.max(4.5, 16 * invZ), 0, Math.PI * 2);
        ctx.fillStyle = handEval.bothUp ? 'rgba(16,185,129,0.34)' : 'rgba(16,185,129,0.20)';
        ctx.fill();
        ctx.lineWidth = Math.max(0.85, 3 * invZ);
        ctx.strokeStyle = '#10B981';
        ctx.stroke();
        ctx.restore();
      };

      // Note: screen visual Left corresponds to higher rawX when camera is CSS scale-x-[-1]
      drawTetherAndPalm(handEval.boundLeftPalm, faceLAnchorX, faceAnchorY);
      drawTetherAndPalm(handEval.boundRightPalm, faceRAnchorX, faceAnchorY);
    }

    // Intruder hand markers (#EF4444)
    const badFontPx = Math.max(5.5, Number((16 * invZ).toFixed(1)));
    for (const bad of handEval.intruderPalms) {
      ctx.save();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.48)';
      ctx.lineWidth = Math.max(1.4, 5.5 * invZ);
      ctx.beginPath();
      ctx.arc(bad.rawX, bad.rawY, Math.max(5.0, 18 * invZ), 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(239,68,68,0.28)';
      ctx.fill();
      ctx.stroke();

      ctx.strokeStyle = '#EF4444';
      ctx.lineWidth = Math.max(0.95, 3.5 * invZ);
      ctx.stroke();
      ctx.restore();
      drawUprightLabelOnMirroredCanvas(
        ctx,
        bad.rawX,
        Math.max(Number((badFontPx * 1.1).toFixed(1)), bad.rawY - Number((24 * invZ).toFixed(1))),
        'มือบุคคลอื่น',
        '#EF4444',
        '#FFFFFF',
        'center',
        `800 ${badFontPx}px "Sarabun", sans-serif`,
      );
    }
  }

  void cw;
  void ch;
}

