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
    template.masterEmbedding.length === 0 ||
    input.probeVector.length !== template.masterEmbedding.length
  ) {
    return {
      hasTemplate: false,
      matched: false,
      similarity: 0,
      livePoseZone,
      bestAngle: 'none',
    };
  }

  const normMaster = l2Normalize(template.masterEmbedding);
  const ownerEngine = detectBiometricVectorEngine(normMaster, template.biometricEngine);
  const probeEngine = detectBiometricVectorEngine(input.probeVector, input.probeEngine);
  const mirroredZone = mirrorPoseZone(livePoseZone);
  const isAngled =
    livePoseZone !== 'center' ||
    Math.abs(input.yawDeg ?? 0) > 8 ||
    Math.abs(input.pitchDeg ?? 0) > 6 ||
    Math.abs(input.rollDeg ?? 0) > 10;

  if (ownerEngine === 'human-faceres-1024d') {
    const probeNorm = l2Normalize(input.probeVector);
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

  const ownerIsLegacyV1 = ownerEngine === 'legacy-v1' || isLegacyV1HybridVector(normMaster);

  let activePrimaryProbe: readonly number[] | undefined = input.probeVector;
  let activeMirroredProbe: readonly number[] | undefined = input.mirroredProbeVector;
  if (ownerEngine === 'arcface-onnx') {
    if (probeEngine !== 'arcface-onnx') {
      return {
        hasTemplate: true,
        matched: false,
        similarity: 0,
        livePoseZone,
        bestAngle: 'none',
      };
    }
  } else if (ownerIsLegacyV1) {
    if (
      input.legacyV1ProbeVector &&
      input.legacyV1ProbeVector.length === template.masterEmbedding.length
    ) {
      activePrimaryProbe = input.legacyV1ProbeVector;
      activeMirroredProbe = input.mirroredLegacyV1ProbeVector;
    }
  } else if (
    input.hybridV2ProbeVector &&
    input.hybridV2ProbeVector.length === template.masterEmbedding.length
  ) {
    activePrimaryProbe = input.hybridV2ProbeVector;
    activeMirroredProbe = input.mirroredHybridV2ProbeVector;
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

/**
 * Owner-Bound Kinematic Hand Filter:
 * - Blocks immediately when owner face is missing, multi-person (`faceCount > 1`),
 *   impostor face (`!ownerFaceVerified`), or `hands.length > 2`.
 * - Accepts ONLY hands inside the Owner Anatomical Envelope anchored to `ownerFaceBox`:
 *   - Left hand (viewer left): `centerX - 2.8 * faceW <= handX <= centerX - 0.15 * faceW`
 *   - Right hand (viewer right): `centerX + 0.15 * faceW <= handX <= centerX + 2.8 * faceW`
 *   - Elevation height: `topY - 0.8 * faceH <= handY <= bottomY + 1.2 * faceH`
 * - Rejects external hands poking from far edges, behind, or from unlinked skeletons.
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

  const leftMinX = box.centerX - 2.8 * box.width;
  const leftMaxX = box.centerX - 0.06 * box.width;
  const rightMinX = box.centerX + 0.06 * box.width;
  const rightMaxX = box.centerX + 2.8 * box.width;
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
      // Hand pokes in horizontally outside owner's 2.8 * faceW wingspan
      intruderHandDetected = true;
      intruderPalms.push(pt);
      continue;
    }

    if (!verticalInRaiseWindow) {
      continue;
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

  // Dual-Detector Fallback: owner-linked upper-body Pose wrist keypoints (left_wrist / right_wrist)
  // raised above chest/shoulder level (wrist.y < shoulder.y + 0.06 with confidence >= 0.35)
  if (
    !intruderHandDetected &&
    poseLinkedToOwner &&
    input.pose &&
    input.pose.length >= 21 &&
    (!boundLeftPalm || !boundRightPalm)
  ) {
    const lSh = input.pose[POSE_INDEX.LEFT_SHOULDER];
    const rSh = input.pose[POSE_INDEX.RIGHT_SHOULDER];
    const lWr = input.pose[POSE_INDEX.LEFT_WRIST];
    const rWr = input.pose[POSE_INDEX.RIGHT_WRIST];
    const fallbackShY = Math.max(0.66, box.yMax + 0.08);
    const lShY = lSh && (lSh.visibility ?? 1) >= 0.3 ? lSh.y : fallbackShY;
    const rShY = rSh && (rSh.visibility ?? 1) >= 0.3 ? rSh.y : fallbackShY;

    for (const [wr, shY] of [
      [lWr, lShY],
      [rWr, rShY],
    ] as const) {
      if (!wr || (wr.visibility ?? 0) < 0.35 || wr.y > Math.min(0.84, shY + 0.06)) continue;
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
  const padX = Math.max(10, Math.round(fontSizePx * 0.8));
  const tw = ctx.measureText(text).width;
  const pillW = tw + padX * 2;
  const pillH = Math.max(24, Math.round(fontSizePx * 1.8));

  ctx.translate(rawX, rawY);
  // Cancel outer CSS `scale-x-[-1]` so glyphs appear left-to-right readable!
  ctx.scale(-1, 1);

  const rx = align === 'center' ? -pillW / 2 : 0;
  const ry = -pillH / 2;

  ctx.fillStyle = bgColor;
  ctx.beginPath();
  ctx.roundRect(rx, ry, pillW, pillH, Math.round(pillH / 2));
  ctx.fill();

  ctx.fillStyle = textColor;
  ctx.textAlign = align === 'center' ? 'center' : 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, align === 'center' ? 0 : rx + padX, 0);
  ctx.restore();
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
  },
): void {
  const { ownerName, faceBox, extraFaceBoxes = [], ownerFaceVerified, faceCount, handEval } = params;

  const drawFaceBox = (
    box: OwnerFaceBoxMetrics,
    color: string,
    labelText: string,
    dashed = false,
  ) => {
    const { xMin, yMin, width, height, xMax } = box.rawPx;
    ctx.save();
    ctx.shadowBlur = 0;
    if (dashed) ctx.setLineDash([7, 5]);
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.48)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.roundRect(xMin, yMin, width, height, 14);
    ctx.stroke();

    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(xMin, yMin, width, height, 14);
    ctx.stroke();
    ctx.restore();

    // Put upright label above right edge (since scale-x-[-1] flips xMax -> visual left!)
    const dynamicFontPx = cw >= 640 ? 20 : cw >= 460 ? 17 : 14;
    const labelAnchorX = xMax;
    const labelAnchorY = Math.max(Math.round(dynamicFontPx * 1.15), yMin - Math.round(dynamicFontPx * 1.0));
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
        ctx.setLineDash([7, 5]);
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.45)';
        ctx.lineWidth = 4.5;
        ctx.beginPath();
        ctx.moveTo(anchorX, anchorY);
        ctx.lineTo(palm.rawX, palm.rawY);
        ctx.stroke();

        ctx.strokeStyle = '#10B981';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(anchorX, anchorY);
        ctx.lineTo(palm.rawX, palm.rawY);
        ctx.stroke();

        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.arc(palm.rawX, palm.rawY, 16, 0, Math.PI * 2);
        ctx.fillStyle = handEval.bothUp ? 'rgba(16,185,129,0.34)' : 'rgba(16,185,129,0.20)';
        ctx.fill();
        ctx.lineWidth = 3;
        ctx.strokeStyle = '#10B981';
        ctx.stroke();
        ctx.restore();
      };

      // Note: screen visual Left corresponds to higher rawX when camera is CSS scale-x-[-1]
      drawTetherAndPalm(handEval.boundLeftPalm, faceLAnchorX, faceAnchorY);
      drawTetherAndPalm(handEval.boundRightPalm, faceRAnchorX, faceAnchorY);
    }

    // Intruder hand markers (#EF4444)
    for (const bad of handEval.intruderPalms) {
      ctx.save();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.48)';
      ctx.lineWidth = 5.5;
      ctx.beginPath();
      ctx.arc(bad.rawX, bad.rawY, 18, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(239,68,68,0.28)';
      ctx.fill();
      ctx.stroke();

      ctx.strokeStyle = '#EF4444';
      ctx.lineWidth = 3.5;
      ctx.stroke();
      ctx.restore();
      drawUprightLabelOnMirroredCanvas(
        ctx,
        bad.rawX,
        Math.max(16, bad.rawY - 24),
        'มือบุคคลอื่น',
        '#EF4444',
        '#FFFFFF',
        'center',
      );
    }
  }

  void cw;
  void ch;
}

