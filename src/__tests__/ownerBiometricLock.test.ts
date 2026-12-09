import { describe, expect, it } from 'vitest';
import {
  CANONICAL_HUMAN_FACE_BASELINE_512,
  FACE_EMBEDDING_DIM,
  l2Normalize,
} from '@drtechcares/smart-biometric-core';
import {
  CONFIRM_AUTO_ZOOM_FACE_ROI_MARGIN,
  CONFIRM_AUTO_ZOOM_MAX_FACTOR,
  CONFIRM_AUTO_ZOOM_TARGET_FACE_H,
  computeConfirmAutoZoomRoi,
  computeConfirmAutoZoomTransform,
  computeConfirmGestureAutoZoomRoi,
  computeObjectCoverLayout,
  computeOwnerFaceBoxMetrics,
  evaluateOwnerBoundKinematicHands,
  mapRoiLandmarksToFullFrame,
  projectMirroredNormToCoverViewport,
  projectRawNormToCoverCanvas,
  seedConfirmAutoZoomFromBox,
  selectOwnerAnchoredFace,
  verifyOwnerFace1to1,
  type OwnerBiometricTemplate,
} from '../lib/ownerBiometricLock';
import {
  KIOSK_AUTO_ZOOM_MAX_FACTOR,
  KIOSK_AUTO_ZOOM_TARGET_FACE_H,
} from '../lib/kioskLongRangeVision';
import { RustFaceAutoZoomController } from '../lib/rustBiometricsWasm';

function mkPersonVec(seed: number): number[] {
  const out = new Array<number>(FACE_EMBEDDING_DIM);
  let s = seed >>> 0;
  for (let i = 0; i < FACE_EMBEDDING_DIM; i += 1) {
    s = (s * 1664525 + 1013904223 + i * 31) >>> 0;
    const wave = ((s % 2000) / 1000 - 1) * 0.45;
    out[i] = CANONICAL_HUMAN_FACE_BASELINE_512[i] * 0.48 + wave;
  }
  return l2Normalize(out);
}

function mkHand(anchorX: number, anchorY: number) {
  return Array.from({ length: 21 }, (_, idx) => ({
    x: anchorX + (idx % 3) * 0.005,
    y: anchorY + Math.floor(idx / 3) * 0.004,
  }));
}

describe('Continuous 1:1 Owner Lock, Full-Bleed Cover Math & Owner-Bound Hand Filter', () => {
  const ownerVec = mkPersonVec(123456);
  const impostorVec = mkPersonVec(987654);

  const ownerTemplate: OwnerBiometricTemplate = {
    patientId: 'pat-owner-1',
    hn: 'HN-44524',
    fullName: 'Phattadon Phongarrom',
    masterEmbedding: ownerVec,
    angleEmbeddings: {
      center: ownerVec,
      left: ownerVec,
      right: ownerVec,
      up: ownerVec,
      down: ownerVec,
    },
  };

  it('computes exact full-bleed object-cover scaling and mirrored projections without black bars', () => {
    // 4:3 webcam (640x480) rendered inside wider 16:9 container (640x360)
    const layout = computeObjectCoverLayout(640, 480, 640, 360);
    expect(layout.scale).toBeCloseTo(1, 5);
    expect(layout.renderW).toBe(640);
    expect(layout.renderH).toBe(480);
    expect(layout.offsetX).toBe(0);
    expect(layout.offsetY).toBe(-60);

    const centerPt = projectRawNormToCoverCanvas(0.5, 0.5, layout);
    expect(centerPt.x).toBeCloseTo(320, 4);
    expect(centerPt.y).toBeCloseTo(180, 4);

    // Mirrored X maps raw left (0.25) -> screen right (0.75)
    const mirrorPt = projectMirroredNormToCoverViewport(0.25, 0.5, layout);
    expect(mirrorPt.x).toBeCloseTo(0.75, 4);
    expect(mirrorPt.y).toBeCloseTo(0.5, 4);
  });

  it('verifies 1:1 account owner cleanly and blocks impersonator with similarity < ownerThreshold', () => {
    const ownerRes = verifyOwnerFace1to1({
      probeVector: ownerVec,
      yawDeg: 0,
      pitchDeg: 0,
      ownerTemplate,
    });
    expect(ownerRes.hasTemplate).toBe(true);
    expect(ownerRes.matched).toBe(true);
    expect(ownerRes.similarity).toBeGreaterThanOrEqual(0.95);

    const impostorRes = verifyOwnerFace1to1({
      probeVector: impostorVec,
      yawDeg: 0,
      pitchDeg: 0,
      ownerTemplate,
    });
    expect(impostorRes.hasTemplate).toBe(true);
    expect(impostorRes.matched).toBe(false);
    expect(impostorRes.similarity).toBeLessThan(0.76);
  });

  it('allows owner-bound raised hands inside anatomical envelope and blocks impostors, multi-person, missing face, and intruder hands', () => {
    // Face landmarks centered at (0.5, 0.45), width ~0.12 -> with pad ~0.149 width, ~0.18 height
    const ownerFaceLandmarks = [
      { x: 0.44, y: 0.38 },
      { x: 0.56, y: 0.38 },
      { x: 0.50, y: 0.45 },
      { x: 0.45, y: 0.52 },
      { x: 0.55, y: 0.52 },
      { x: 0.44, y: 0.44 },
      { x: 0.56, y: 0.44 },
      { x: 0.47, y: 0.41 },
      { x: 0.53, y: 0.41 },
      { x: 0.50, y: 0.37 },
    ];
    const ownerBox = computeOwnerFaceBoxMetrics(ownerFaceLandmarks, 640, 360, 640, 360)!;
    expect(ownerBox).not.toBeNull();
    expect(ownerBox.centerX).toBeCloseTo(0.5, 2);

    // Raw X=0.70 -> Mirrored viewport X=0.30 (viewer LEFT, within centerX - 2.8*W..centerX - 0.15*W)
    // Raw X=0.30 -> Mirrored viewport X=0.70 (viewer RIGHT, within centerX + 0.15*W..centerX + 2.8*W)
    const ownLeftRaw = mkHand(0.70, 0.48);
    const ownRightRaw = mkHand(0.30, 0.48);

    // 1. Owner alone lifting both own hands inside anatomical envelope -> PASSES!
    const valid = evaluateOwnerBoundKinematicHands({
      ownerFaceVerified: true,
      ownerFaceBox: ownerBox,
      faceCount: 1,
      ownerName: ownerTemplate.fullName,
      hands: [ownLeftRaw, ownRightRaw],
      videoW: 640,
      videoH: 360,
      canvasW: 640,
      canvasH: 360,
    });
    expect(valid.status).toBe('OK_BOTH_HANDS');
    expect(valid.bothUp).toBe(true);
    expect(valid.leftUp).toBe(true);
    expect(valid.rightUp).toBe(true);
    expect(valid.boundLeftPalm).toBeDefined();
    expect(valid.boundRightPalm).toBeDefined();

    // 2. Non-owner sitting & raising BOTH hands -> IMPOSTOR_FACE block!
    const impostorSitting = evaluateOwnerBoundKinematicHands({
      ownerFaceVerified: false,
      ownerFaceBox: ownerBox,
      faceCount: 1,
      ownerName: ownerTemplate.fullName,
      hands: [ownLeftRaw, ownRightRaw],
      videoW: 640,
      videoH: 360,
      canvasW: 640,
      canvasH: 360,
    });
    expect(impostorSitting.status).toBe('IMPOSTOR_FACE');
    expect(impostorSitting.bothUp).toBe(false);
    expect(impostorSitting.alertBannerTh).toContain('คุณไม่ใช่เจ้าของบัญชี');

    // 3. No face visible -> NO_OWNER_FACE block!
    const missingFace = evaluateOwnerBoundKinematicHands({
      ownerFaceVerified: false,
      ownerFaceBox: null,
      faceCount: 0,
      ownerName: ownerTemplate.fullName,
      hands: [ownLeftRaw, ownRightRaw],
      videoW: 640,
      videoH: 360,
      canvasW: 640,
      canvasH: 360,
    });
    expect(missingFace.status).toBe('NO_OWNER_FACE');
    expect(missingFace.bothUp).toBe(false);
    expect(missingFace.alertBannerTh).toContain('ไม่พบใบหน้าเจ้าของบัญชี');

    // 4. Two faces in frame -> MULTI_PERSON block!
    const twoFaces = evaluateOwnerBoundKinematicHands({
      ownerFaceVerified: true,
      ownerFaceBox: ownerBox,
      faceCount: 2,
      ownerName: ownerTemplate.fullName,
      hands: [ownLeftRaw, ownRightRaw],
      videoW: 640,
      videoH: 360,
      canvasW: 640,
      canvasH: 360,
    });
    expect(twoFaces.status).toBe('MULTI_PERSON');
    expect(twoFaces.bothUp).toBe(false);
    expect(twoFaces.alertBannerTh).toContain('พบผู้อื่นอยู่ในเฟรม');

    // 5a. External hand reaching from far frame edge (> 2.8 * faceW away) -> INTRUDER_HAND!
    const farEdgeHand = mkHand(0.96, 0.48); // mirroredX = 0.04, diff = 0.46 >> 2.8 * 0.148 = 0.414
    const intruderSide = evaluateOwnerBoundKinematicHands({
      ownerFaceVerified: true,
      ownerFaceBox: ownerBox,
      faceCount: 1,
      ownerName: ownerTemplate.fullName,
      hands: [farEdgeHand, ownRightRaw],
      videoW: 640,
      videoH: 360,
      canvasW: 640,
      canvasH: 360,
    });
    expect(intruderSide.status).toBe('INTRUDER_HAND');
    expect(intruderSide.intruderHandDetected).toBe(true);
    expect(intruderSide.bothUp).toBe(false);
    expect(intruderSide.alertBannerTh).toContain('ตรวจพบมือของบุคคลอื่น');

    // 5b. Owner raises both hands AND third helper hand enters frame (totalHands > 2) -> INTRUDER_HAND!
    const thirdHand = mkHand(0.65, 0.45);
    const threeHands = evaluateOwnerBoundKinematicHands({
      ownerFaceVerified: true,
      ownerFaceBox: ownerBox,
      faceCount: 1,
      ownerName: ownerTemplate.fullName,
      hands: [ownLeftRaw, ownRightRaw, thirdHand],
      videoW: 640,
      videoH: 360,
      canvasW: 640,
      canvasH: 360,
    });
    expect(threeHands.status).toBe('INTRUDER_HAND');
    expect(threeHands.intruderHandDetected).toBe(true);
    expect(threeHands.bothUp).toBe(false);
  });

  it('verifies 1:1 Legacy V1 account owners via legacyV1ProbeVector while rejecting V1 impostors', () => {
    const mkLegacy = (seed: number): number[] => {
      const out = new Array<number>(FACE_EMBEDDING_DIM);
      let s = seed >>> 0;
      for (let i = 0; i < FACE_EMBEDDING_DIM; i += 1) {
        s = (s * 1664525 + 1013904223 + i * 29) >>> 0;
        const wave = ((s % 2000) / 1000 - 1) * (i >= 256 ? 0.01 : 0.35);
        out[i] = CANONICAL_HUMAN_FACE_BASELINE_512[i] * (i >= 256 ? 0.65 : 0.5) + wave;
      }
      return l2Normalize(out);
    };
    const v1Owner = mkLegacy(111222);
    const v1Impostor = mkLegacy(999888);
    const dummyV2Probe = mkPersonVec(444555);
    const legacyTemplate: OwnerBiometricTemplate = {
      patientId: 'pat-legacy-owner',
      hn: 'HN-44524',
      fullName: 'Phattadon Phongarrom',
      masterEmbedding: v1Owner,
      angleEmbeddings: {
        center: v1Owner,
        left: v1Owner,
        right: v1Owner,
        up: v1Owner,
        down: v1Owner,
      },
    };

    const okOwner = verifyOwnerFace1to1({
      probeVector: dummyV2Probe,
      legacyV1ProbeVector: v1Owner,
      yawDeg: 0,
      pitchDeg: 0,
      ownerTemplate: legacyTemplate,
    });
    expect(okOwner.matched).toBe(true);

    const blockedImpostor = verifyOwnerFace1to1({
      probeVector: dummyV2Probe,
      legacyV1ProbeVector: v1Impostor,
      yawDeg: 0,
      pitchDeg: 0,
      ownerTemplate: legacyTemplate,
    });
    expect(blockedImpostor.matched).toBe(false);
  });

  it('verifies 1:1 ArcFace ResNet-50 owners strictly with engine isolation', () => {
    const mkArc = (seed: number): number[] => {
      const out = new Array<number>(FACE_EMBEDDING_DIM);
      let s = seed >>> 0;
      for (let i = 0; i < FACE_EMBEDDING_DIM; i += 1) {
        s = (s * 1664525 + 1013904223 + i * 41) >>> 0;
        out[i] = ((s % 2000) / 1000 - 1) * (i >= 256 ? 1.4 : 1.0);
      }
      return l2Normalize(out);
    };
    const arcOwner = mkArc(7001);
    const arcImpostor = mkArc(7002);
    const arcTemplate: OwnerBiometricTemplate = {
      patientId: 'pat-arc-owner',
      hn: 'HN-ARC-LOCK',
      fullName: 'คุณวิชัย อาร์คเฟซ',
      biometricEngine: 'arcface-onnx',
      masterEmbedding: arcOwner,
      angleEmbeddings: {
        center: arcOwner,
        left: arcOwner,
        right: arcOwner,
        up: arcOwner,
        down: arcOwner,
      },
    };

    expect(
      verifyOwnerFace1to1({
        probeVector: l2Normalize(arcOwner.map((v, i) => v * 0.72 + mkArc(5)[i] * 0.35)),
        probeEngine: 'arcface-onnx',
        ownerTemplate: arcTemplate,
      }).matched,
    ).toBe(true);

    expect(
      verifyOwnerFace1to1({
        probeVector: arcImpostor,
        probeEngine: 'arcface-onnx',
        ownerTemplate: arcTemplate,
      }).matched,
    ).toBe(false);

    // Hybrid probe cannot spoof an ArcFace owner lock
    expect(
      verifyOwnerFace1to1({
        probeVector: arcOwner,
        probeEngine: 'hybrid-512d',
        ownerTemplate: arcTemplate,
      }).matched,
    ).toBe(false);
  });

  it('verifies 1:1 Human faceres (1024-D) owner via exemplarEmbeddings while rejecting impostors', () => {
    const mk1024 = (seed: number): number[] => {
      const out = new Array<number>(1024);
      for (let i = 0; i < 1024; i += 1) {
        out[i] = Math.sin((i + 1) * (seed * 1.13 + 0.27)) + 0.4 * Math.cos((i + 7) * seed);
      }
      return l2Normalize(out);
    };
    const ownerMaster = mk1024(1);
    const ownerSide = l2Normalize(ownerMaster.map((v, i) => v * 0.85 + mk1024(9)[i] * 0.2));
    const impostor = mk1024(44);
    const humanTemplate: OwnerBiometricTemplate = {
      patientId: 'pat-human-1024',
      hn: 'HN-88001',
      fullName: 'Human 1024 Owner',
      biometricEngine: 'human-faceres-1024d',
      masterEmbedding: ownerMaster,
      angleEmbeddings: {
        center: ownerMaster,
        left: ownerSide,
        right: ownerSide,
        up: ownerMaster,
        down: ownerMaster,
      },
      exemplarEmbeddings: [ownerMaster, ownerSide],
    };

    expect(
      verifyOwnerFace1to1({
        probeVector: l2Normalize(ownerSide.map((v, i) => v * 0.78 + mk1024(15)[i] * 0.24)),
        probeEngine: 'human-faceres-1024d',
        ownerTemplate: humanTemplate,
      }).matched,
    ).toBe(true);

    expect(
      verifyOwnerFace1to1({
        probeVector: impostor,
        probeEngine: 'human-faceres-1024d',
        ownerTemplate: humanTemplate,
      }).matched,
    ).toBe(false);
  });

  it('auto-zooms onto distant verified owner, crops out far-edge bystanders, maps ROI landmarks 1:1, and preserves close-range multi-person lock', () => {
    // Distant seated patient matching screenshot geometry: small face (w=0.085, h=0.145) at center
    // while a bystander stands on the far-left edge (x=0.06..0.14).
    const controller = new RustFaceAutoZoomController();
    let zState = controller.step({
      hasFace: true,
      faceCx: 0.49,
      faceCy: 0.54,
      faceW: 0.085,
      faceH: 0.145,
      dtMs: 180,
      targetFaceH: 0.27,
      maxZoom: 2.35,
    });
    for (let i = 0; i < 18; i += 1) {
      zState = controller.step({
        hasFace: true,
        faceCx: 0.49,
        faceCy: 0.54,
        faceW: 0.085,
        faceH: 0.145,
        dtMs: 33,
        targetFaceH: 0.27,
        maxZoom: 2.35,
      });
    }
    expect(zState.isZoomActive).toBe(true);
    expect(zState.zoom).toBeGreaterThanOrEqual(1.7);
    expect(zState.zoom).toBeLessThanOrEqual(2.35);

    const xf = computeConfirmAutoZoomTransform({
      videoW: 1280,
      videoH: 720,
      containerW: 640,
      containerH: 360,
      zoom: zState.zoom,
      panCx: zState.panCx,
      panCy: zState.panCy,
      mirrored: true,
    });
    expect(xf.scale).toBeCloseTo(zState.zoom, 3);
    expect(xf.tx).toBeLessThanOrEqual(0);
    expect(xf.tx).toBeGreaterThanOrEqual(640 * (1 - zState.zoom));
    expect(xf.ty).toBeLessThanOrEqual(0);
    expect(xf.ty).toBeGreaterThanOrEqual(360 * (1 - zState.zoom));
    expect(xf.cssTransform).toContain('translate3d(');

    // Zoomed sensor ROI crops out far-left bystander (x=0.08) while keeping owner & raised hands inside!
    const roi = computeConfirmAutoZoomRoi(zState, 1.04)!;
    expect(roi).not.toBeNull();
    expect(roi.x).toBeGreaterThan(0.16);
    expect(roi.x).toBeLessThan(0.32);
    expect(roi.x + roi.w).toBeGreaterThan(0.68);

    // Build owner face at (0.49, 0.54) + far-left closer bystander at (0.08, 0.45, taller!)
    const mkFace = (cx: number, cy: number, w: number, h: number) => [
      { x: cx - w * 0.5, y: cy - h * 0.5 },
      { x: cx + w * 0.5, y: cy - h * 0.5 },
      { x: cx, y: cy },
      { x: cx - w * 0.45, y: cy + h * 0.5 },
      { x: cx + w * 0.45, y: cy + h * 0.5 },
      { x: cx - w * 0.5, y: cy },
      { x: cx + w * 0.5, y: cy },
      { x: cx - w * 0.25, y: cy - h * 0.2 },
      { x: cx + w * 0.25, y: cy - h * 0.2 },
      { x: cx, y: cy - h * 0.45 },
    ];
    const ownerFace = mkFace(0.49, 0.54, 0.085, 0.145);
    const farBystanderFace = mkFace(0.08, 0.45, 0.14, 0.22);
    const ownerAnchor = { x: 0.4475, y: 0.4675, width: 0.085, height: 0.145 };

    // Inside zoomed ROI: far bystander is excluded -> owner alone (effectiveFaceCount === 1)!
    const isolated = selectOwnerAnchoredFace([farBystanderFace, ownerFace], ownerAnchor, roi);
    expect(isolated.effectiveFaceCount).toBe(1);
    expect(isolated.primaryFace).toBe(ownerFace);
    expect(isolated.extraFaces).toHaveLength(0);

    // Even on full frame (before zoom ramps up): owner anchor still selects owner over larger bystander!
    const anchoredFull = selectOwnerAnchoredFace([farBystanderFace, ownerFace], ownerAnchor, null);
    expect(anchoredFull.primaryFace).toBe(ownerFace);
    expect(anchoredFull.effectiveFaceCount).toBe(2);

    // Real second person stepping RIGHT NEXT TO owner INSIDE zoomed ROI MUST still flag MULTI_PERSON!
    const closeIntruder = mkFace(0.62, 0.52, 0.085, 0.145);
    const crowded = selectOwnerAnchoredFace([ownerFace, closeIntruder], ownerAnchor, roi);
    expect(crowded.primaryFace).toBe(ownerFace);
    expect(crowded.effectiveFaceCount).toBe(2);
    expect(crowded.extraFaces).toHaveLength(1);

    // ROI-to-full-frame mapping preserves exact coordinates for both owner hands inside zoomed crop
    const roiLocalLeftHand = mkHand((0.63 - roi.x) / roi.w, (0.50 - roi.y) / roi.h);
    const roiLocalRightHand = mkHand((0.35 - roi.x) / roi.w, (0.50 - roi.y) / roi.h);
    const fullLeftHand = mapRoiLandmarksToFullFrame(roiLocalLeftHand, roi);
    const fullRightHand = mapRoiLandmarksToFullFrame(roiLocalRightHand, roi);
    const ownerBox = computeOwnerFaceBoxMetrics(ownerFace, 1280, 720, 640, 360)!;
    const handEval = evaluateOwnerBoundKinematicHands({
      ownerFaceVerified: true,
      ownerFaceBox: ownerBox,
      faceCount: 1,
      ownerName: ownerTemplate.fullName,
      hands: [fullLeftHand, fullRightHand],
      videoW: 1280,
      videoH: 720,
      canvasW: 640,
      canvasH: 360,
    });
    expect(handEval.status).toBe('OK_BOTH_HANDS');
    expect(handEval.bothUp).toBe(true);
  });

  it('matches Face Login auto-zoom framing (0.38 target / 3.8x max), seamlessly hands off from Login, and keeps raised hands inside widened gesture ROI at 3.8x', () => {
    expect(CONFIRM_AUTO_ZOOM_TARGET_FACE_H).toBe(KIOSK_AUTO_ZOOM_TARGET_FACE_H);
    expect(CONFIRM_AUTO_ZOOM_MAX_FACTOR).toBe(KIOSK_AUTO_ZOOM_MAX_FACTOR);
    expect(CONFIRM_AUTO_ZOOM_FACE_ROI_MARGIN).toBeCloseTo(1.18, 4);

    // Case 1: Mid-far seated patient (~1.8m, face box w=0.145, h=0.255) — previously stayed near 1.05x
    // with weak 0.27 target, now zooms decisively >= 1.55x on Frame 1 via Login-parity handoff!
    const midFarCtrl = new RustFaceAutoZoomController();
    const midFarState = seedConfirmAutoZoomFromBox(midFarCtrl, {
      x: 0.4275,
      y: 0.4125,
      width: 0.145,
      height: 0.255,
    });
    expect(midFarState.isZoomActive).toBe(true);
    expect(midFarState.zoom).toBeGreaterThanOrEqual(1.55);

    // Case 2: Deep-far standing patient (~3.5m, face box w=0.06, h=0.10) -> zooms right up to ~3.8x
    const deepFarCtrl = new RustFaceAutoZoomController();
    const deepFarState = seedConfirmAutoZoomFromBox(deepFarCtrl, {
      x: 0.47,
      y: 0.40,
      width: 0.06,
      height: 0.10,
    });
    expect(deepFarState.isZoomActive).toBe(true);
    expect(deepFarState.zoom).toBeGreaterThanOrEqual(3.6);
    expect(deepFarState.zoom).toBeLessThanOrEqual(3.8);

    // Tight face ROI (1.18x) stays focused on distant face, while widened gesture ROI keeps BOTH
    // raised hands inside the crop while STILL excluding far-left bystanders (x=0.08)!
    const faceRoi = computeConfirmAutoZoomRoi(deepFarState, CONFIRM_AUTO_ZOOM_FACE_ROI_MARGIN)!;
    const gestureRoi = computeConfirmGestureAutoZoomRoi(deepFarState)!;
    expect(faceRoi).not.toBeNull();
    expect(gestureRoi).not.toBeNull();
    expect(gestureRoi.w).toBeGreaterThan(faceRoi.w);
    expect(gestureRoi.x).toBeGreaterThan(0.18); // Far-left bystander at x=0.08 stays cropped out
    expect(gestureRoi.x + gestureRoi.w).toBeLessThan(0.82);

    // Owner hands raised beside shoulders at 3.5m (raw X=0.61 left, 0.39 right) fit cleanly inside gestureRoi
    expect(0.61).toBeGreaterThan(gestureRoi.x);
    expect(0.61).toBeLessThan(gestureRoi.x + gestureRoi.w);
    expect(0.39).toBeGreaterThan(gestureRoi.x);
    expect(0.39).toBeLessThan(gestureRoi.x + gestureRoi.w);

    const mkFace = (cx: number, cy: number, w: number, h: number) => [
      { x: cx - w * 0.5, y: cy - h * 0.5 },
      { x: cx + w * 0.5, y: cy - h * 0.5 },
      { x: cx, y: cy },
      { x: cx - w * 0.45, y: cy + h * 0.5 },
      { x: cx + w * 0.45, y: cy + h * 0.5 },
      { x: cx - w * 0.5, y: cy },
      { x: cx + w * 0.5, y: cy },
      { x: cx - w * 0.25, y: cy - h * 0.2 },
      { x: cx + w * 0.25, y: cy - h * 0.2 },
      { x: cx, y: cy - h * 0.45 },
    ];
    const farOwnerFace = mkFace(0.5, 0.45, 0.06, 0.1);
    const localLeft = mkHand((0.61 - gestureRoi.x) / gestureRoi.w, (0.47 - gestureRoi.y) / gestureRoi.h);
    const localRight = mkHand((0.39 - gestureRoi.x) / gestureRoi.w, (0.47 - gestureRoi.y) / gestureRoi.h);
    const mappedLeft = mapRoiLandmarksToFullFrame(localLeft, gestureRoi);
    const mappedRight = mapRoiLandmarksToFullFrame(localRight, gestureRoi);
    const ownerBox = computeOwnerFaceBoxMetrics(farOwnerFace, 1280, 720, 640, 360)!;
    const evalRes = evaluateOwnerBoundKinematicHands({
      ownerFaceVerified: true,
      ownerFaceBox: ownerBox,
      faceCount: 1,
      ownerName: ownerTemplate.fullName,
      hands: [mappedLeft, mappedRight],
      videoW: 1280,
      videoH: 720,
      canvasW: 640,
      canvasH: 360,
    });
    expect(evalRes.status).toBe('OK_BOTH_HANDS');
    expect(evalRes.bothUp).toBe(true);
  });

  it('rejects small distant background hands via 3D perspective scale gate while accepting foreground owner open hands and fists', () => {
    const mkRealisticHand = (
      centerX: number,
      wristY: number,
      handHeight: number,
      curledFist = false,
    ) => {
      const pts = Array.from({ length: 21 }, () => ({
        x: centerX,
        y: wristY - handHeight * 0.42,
      }));
      pts[0] = { x: centerX, y: wristY };
      pts[5] = { x: centerX - handHeight * 0.16, y: wristY - handHeight * 0.42 };
      pts[9] = { x: centerX, y: wristY - handHeight * 0.45 };
      pts[17] = { x: centerX + handHeight * 0.16, y: wristY - handHeight * 0.42 };
      if (!curledFist) {
        pts[4] = { x: centerX - handHeight * 0.22, y: wristY - handHeight * 0.55 };
        pts[8] = { x: centerX - handHeight * 0.14, y: wristY - handHeight * 0.92 };
        pts[12] = { x: centerX, y: wristY - handHeight };
        pts[16] = { x: centerX + handHeight * 0.14, y: wristY - handHeight * 0.92 };
        pts[20] = { x: centerX + handHeight * 0.2, y: wristY - handHeight * 0.78 };
      }
      return pts;
    };

    // Foreground owner sitting in close-up (height ~0.435 of 360p viewport)
    const fgOwnerFaceLandmarks = [
      { x: 0.38, y: 0.26 },
      { x: 0.62, y: 0.26 },
      { x: 0.5, y: 0.43 },
      { x: 0.39, y: 0.6 },
      { x: 0.61, y: 0.6 },
      { x: 0.38, y: 0.42 },
      { x: 0.62, y: 0.42 },
      { x: 0.44, y: 0.35 },
      { x: 0.56, y: 0.35 },
      { x: 0.5, y: 0.27 },
    ];
    const fgBox = computeOwnerFaceBoxMetrics(fgOwnerFaceLandmarks, 1280, 720, 640, 360)!;
    expect(fgBox).not.toBeNull();
    expect(fgBox.height).toBeCloseTo(0.435, 2);

    // 1. Reproduces screenshot: owner has hands DOWN, two distant background friends raise small hands
    //    (handHeight=0.11, ratio ~0.25) while FaceLandmarker/Pose see only 1 -> MUST block as INTRUDER_HAND!
    const bgLeftHand = mkRealisticHand(0.76, 0.5, 0.11);
    const bgRightHand = mkRealisticHand(0.24, 0.56, 0.11);
    const blockedBgRes = evaluateOwnerBoundKinematicHands({
      ownerFaceVerified: true,
      ownerFaceBox: fgBox,
      faceCount: 1,
      poseCount: 1,
      ownerName: 'นายครองราช เหล่าพาณิชยางกูร',
      hands: [bgLeftHand, bgRightHand],
      videoW: 1280,
      videoH: 720,
      canvasW: 640,
      canvasH: 360,
      strictHandScaleAndPoseAttachment: true,
    });
    expect(blockedBgRes.status).toBe('INTRUDER_HAND');
    expect(blockedBgRes.intruderHandDetected).toBe(true);
    expect(blockedBgRes.bothUp).toBe(false);
    expect(blockedBgRes.leftUp).toBe(false);
    expect(blockedBgRes.rightUp).toBe(false);
    expect(blockedBgRes.intruderPalms.length).toBe(2);

    // 2. Foreground owner alone raising open hands (handHeight=0.34, ratio ~0.78) -> PASSES!
    const fgOpenLeft = mkRealisticHand(0.74, 0.56, 0.34);
    const fgOpenRight = mkRealisticHand(0.26, 0.56, 0.34);
    const openOwnerRes = evaluateOwnerBoundKinematicHands({
      ownerFaceVerified: true,
      ownerFaceBox: fgBox,
      faceCount: 1,
      poseCount: 1,
      ownerName: 'นายครองราช เหล่าพาณิชยางกูร',
      hands: [fgOpenLeft, fgOpenRight],
      videoW: 1280,
      videoH: 720,
      canvasW: 640,
      canvasH: 360,
      strictHandScaleAndPoseAttachment: true,
    });
    expect(openOwnerRes.status).toBe('OK_BOTH_HANDS');
    expect(openOwnerRes.bothUp).toBe(true);

    // 3. Foreground owner raising closed fists (palmCore=0.18 -> effective ~0.33, ratio ~0.76) -> PASSES!
    const fgFistLeft = mkRealisticHand(0.74, 0.56, 0.4, true);
    const fgFistRight = mkRealisticHand(0.26, 0.56, 0.4, true);
    const fistOwnerRes = evaluateOwnerBoundKinematicHands({
      ownerFaceVerified: true,
      ownerFaceBox: fgBox,
      faceCount: 1,
      poseCount: 1,
      ownerName: 'นายครองราช เหล่าพาณิชยางกูร',
      hands: [fgFistLeft, fgFistRight],
      videoW: 1280,
      videoH: 720,
      canvasW: 640,
      canvasH: 360,
      strictHandScaleAndPoseAttachment: true,
    });
    expect(fistOwnerRes.status).toBe('OK_BOTH_HANDS');
    expect(fistOwnerRes.bothUp).toBe(true);

    // 4. Multi-person pose (poseCount: 2 or 3) -> MULTI_PERSON lock!
    const multiPoseRes = evaluateOwnerBoundKinematicHands({
      ownerFaceVerified: true,
      ownerFaceBox: fgBox,
      faceCount: 1,
      poseCount: 3,
      ownerName: 'นายครองราช เหล่าพาณิชยางกูร',
      hands: [fgOpenLeft, fgOpenRight],
      videoW: 1280,
      videoH: 720,
      canvasW: 640,
      canvasH: 360,
      strictHandScaleAndPoseAttachment: true,
    });
    expect(multiPoseRes.status).toBe('MULTI_PERSON');
    expect(multiPoseRes.bothUp).toBe(false);
  });
});

