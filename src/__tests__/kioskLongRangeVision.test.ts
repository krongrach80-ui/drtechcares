import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  evaluateTripleGateNeuralCandidate,
  l2Normalize,
} from '@drtechcares/smart-biometric-core';
import {
  KIOSK_AUTO_ZOOM_MAX_FACTOR,
  KIOSK_AUTO_ZOOM_TARGET_FACE_H,
  KIOSK_FAR_SEARCH_TILES,
  KioskCameraAutoFocusController,
  KioskFarRangePyramidScanner,
  getUprightVideoDimensions,
  mapTileLandmarksToFullFrame,
  mapUprightPointToRawVideo,
} from '../lib/kioskLongRangeVision';
import { RustFaceAutoZoomController } from '../lib/rustBiometricsWasm';

const EMOJI_RE = /[\p{Extended_Pictographic}\u{FE0F}\u{2600}-\u{27BF}\u{23E9}-\u{23FA}]/u;

function makeRelu6Vec(seed: number, dim = 1024): number[] {
  const out = new Array<number>(dim);
  for (let i = 0; i < dim; i += 1) {
    const v = Math.sin((i + 1) * seed * 0.13 + seed) + 0.55 * Math.cos((i + 3) * (seed * 0.37));
    out[i] = v > 0 ? v : 0;
  }
  return l2Normalize(out);
}

function mixVec(a: readonly number[], b: readonly number[], alphaB: number): number[] {
  return l2Normalize(a.map((v, i) => v * (1 - alphaB) + b[i] * alphaB));
}

function makeNormalizedPatch(seed: number): number[] {
  const raw = Array.from({ length: 384 }, (_, i) => Math.sin((i + 1) * seed * 0.21) + 0.4 * Math.cos(i * 0.17 + seed));
  const mean = raw.reduce((acc, v) => acc + v, 0) / raw.length;
  const centered = raw.map((v) => v - mean);
  const std = Math.sqrt(centered.reduce((acc, v) => acc + v * v, 0) / centered.length) || 1;
  return centered.map((v) => v / std);
}

describe('World-Class Kiosk Long-Range Pyramid, Hardware Auto-Focus, Rotation & Cross-Camera Matching', () => {
  it('sweeps 5 telephoto tiles on far-range miss, remaps distant face 1:1, and triggers up-to-3.8x Rust Auto-Zoom', () => {
    const scanner = new KioskFarRangePyramidScanner();
    expect(KIOSK_FAR_SEARCH_TILES.length).toBe(5);
    expect(scanner.isFarSearchActive()).toBe(false);

    const seenLabels: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      const next = scanner.nextSearchTileOnFullFrameMiss();
      seenLabels.push(next.tile.label);
    }
    expect(new Set(seenLabels).size).toBe(5);
    expect(scanner.isFarSearchActive()).toBe(true);

    // Hit on deep-center-3.0x tile (index 2) -> next brief miss re-checks tile 2 first!
    scanner.markFaceFound(2);
    expect(scanner.isFarSearchActive()).toBe(false);
    const recheck = scanner.nextSearchTileOnFullFrameMiss();
    expect(recheck.tileIndex).toBe(2);

    // Distant face detected inside deep-center-3.0x tile maps cleanly to full frame and drives 3.8x Auto-Zoom
    const tile = KIOSK_FAR_SEARCH_TILES[2];
    const mapped = mapTileLandmarksToFullFrame(
      [
        { x: 0.44, y: 0.42, z: -0.02 },
        { x: 0.56, y: 0.56, z: -0.02 },
      ],
      tile,
    );
    const fullW = mapped[1].x - mapped[0].x;
    const fullH = mapped[1].y - mapped[0].y;
    expect(fullW).toBeCloseTo(0.12 * tile.w, 4);
    expect(fullH).toBeCloseTo(0.14 * tile.h, 4);

    const autoZoom = new RustFaceAutoZoomController();
    let zState = autoZoom.step({
      hasFace: true,
      faceCx: (mapped[0].x + mapped[1].x) * 0.5,
      faceCy: (mapped[0].y + mapped[1].y) * 0.5,
      faceW: fullW,
      faceH: fullH,
      dtMs: 33,
      targetFaceH: KIOSK_AUTO_ZOOM_TARGET_FACE_H,
      maxZoom: KIOSK_AUTO_ZOOM_MAX_FACTOR,
    });
    for (let f = 0; f < 30; f += 1) {
      zState = autoZoom.step({
        hasFace: true,
        faceCx: (mapped[0].x + mapped[1].x) * 0.5,
        faceCy: (mapped[0].y + mapped[1].y) * 0.5,
        faceW: fullW,
        faceH: fullH,
        dtMs: 33,
        targetFaceH: KIOSK_AUTO_ZOOM_TARGET_FACE_H,
        maxZoom: KIOSK_AUTO_ZOOM_MAX_FACTOR,
      });
    }
    expect(zState.isZoomActive).toBe(true);
    expect(zState.farDistanceMode).toBe(true);
    expect(zState.zoom).toBeGreaterThanOrEqual(3.2);
    expect(zState.zoom).toBeLessThanOrEqual(KIOSK_AUTO_ZOOM_MAX_FACTOR);
    autoZoom.dispose();
  });

  it('configures continuous autofocus, steers pointsOfInterest & optical zoom onto tracked face, and pulses refocus on blur', () => {
    const applyConstraints = vi.fn().mockResolvedValue(undefined);
    const mockStream = {
      getVideoTracks: () => [
        {
          id: 'usb-cam-1',
          getCapabilities: () => ({
            focusMode: ['continuous', 'single-shot'],
            exposureMode: ['continuous'],
            whiteBalanceMode: ['continuous'],
            pointsOfInterest: true,
            zoom: { min: 1, max: 3, step: 0.1 },
          }),
          applyConstraints,
        },
      ],
    } as unknown as MediaStream;

    const af = new KioskCameraAutoFocusController();
    const initTel = af.configureForStream(mockStream, 1000);
    expect(initTel.hardwareAutoFocusSupported).toBe(true);
    expect(initTel.hardwareOpticalZoomSupported).toBe(true);
    expect(initTel.focusModeApplied).toBe('continuous');
    expect(applyConstraints).toHaveBeenCalledTimes(1);

    // Throttled within 650ms
    expect(
      af.updateForTrackedFace({
        stream: mockStream,
        rawFaceCx: 0.42,
        rawFaceCy: 0.36,
        desiredZoom: 2.6,
        sharpness: 52,
        nowMs: 1200,
      }),
    ).toBe(false);

    // After 650ms: steers pointsOfInterest + hardware optical zoom assist onto distant face
    expect(
      af.updateForTrackedFace({
        stream: mockStream,
        rawFaceCx: 0.42,
        rawFaceCy: 0.36,
        desiredZoom: 2.6,
        sharpness: 52,
        nowMs: 1800,
      }),
    ).toBe(true);
    expect(af.getTelemetry().lastMeterPoint).toEqual({ x: 0.42, y: 0.36 });
    expect(af.getTelemetry().opticalZoomApplied).toBeGreaterThan(1.5);

    // Blurry frame (sharpness < 14) triggers single-shot refocus pulse
    expect(
      af.updateForTrackedFace({
        stream: mockStream,
        rawFaceCx: 0.42,
        rawFaceCy: 0.36,
        desiredZoom: 2.6,
        sharpness: 8,
        nowMs: 3700,
      }),
    ).toBe(true);
    expect(af.getTelemetry().refocusPulseCount).toBe(1);
    expect(af.getTelemetry().focusModeApplied).toBe('single-shot');
  });

  it('computes exact upright dimensions and metering point remapping across 0, 90, 180, and 270 deg camera mounts', () => {
    expect(getUprightVideoDimensions(1280, 720, 0)).toEqual({ width: 1280, height: 720 });
    expect(getUprightVideoDimensions(1280, 720, 90)).toEqual({ width: 720, height: 1280 });
    expect(getUprightVideoDimensions(1280, 720, 180)).toEqual({ width: 1280, height: 720 });
    expect(getUprightVideoDimensions(1280, 720, 270)).toEqual({ width: 720, height: 1280 });

    expect(mapUprightPointToRawVideo(0.2, 0.3, 0)).toEqual({ x: 0.2, y: 0.3 });
    expect(mapUprightPointToRawVideo(0.2, 0.3, 90)).toEqual({ x: 0.3, y: 0.8 });
    expect(mapUprightPointToRawVideo(0.2, 0.3, 180)).toEqual({ x: 0.8, y: 0.7 });
    expect(mapUprightPointToRawVideo(0.2, 0.3, 270)).toEqual({ x: 0.7, y: 0.2 });
  });

  it('matches genuine registered patient across camera swap and tilted camera angle while strictly rejecting strangers', () => {
    const centerVec = makeRelu6Vec(11.3);
    const leftVec = mixVec(centerVec, makeRelu6Vec(29.1), 0.18);
    const rightVec = mixVec(centerVec, makeRelu6Vec(41.7), 0.18);
    const upVec = mixVec(centerVec, makeRelu6Vec(53.2), 0.18);
    const downVec = mixVec(centerVec, makeRelu6Vec(67.4), 0.18);
    const masterVec = l2Normalize(
      centerVec.map((_, i) => centerVec[i] * 0.4 + leftVec[i] * 0.15 + rightVec[i] * 0.15 + upVec[i] * 0.15 + downVec[i] * 0.15),
    );

    const enrolledPatch = makeNormalizedPatch(7.5);
    const altNoisePatch = makeNormalizedPatch(91.2);
    const enrolledRatios12 = [1.0, 0.85, 0.72, 1.15, 0.94, 0.68, 1.32, 0.88, 0.76, 1.05, 0.91, 0.82];

    const candidate = {
      masterEmbedding: masterVec,
      angleEmbeddings: {
        center: centerVec,
        left: leftVec,
        right: rightVec,
        up: upVec,
        down: downVec,
      },
      exemplarEmbeddings: [centerVec, leftVec, rightVec, upVec, downVec],
      geometricRatios: {
        eyeToNoseRatio: 1.5,
        faceWidthToUpperHeight: 1.85,
        mouthToEyeRatio: 0.8,
        noseToChinRatio: 1.1,
        appearancePatch384: enrolledPatch,
        craniofacialRatios12: enrolledRatios12,
      },
    };

    // 1. Cross-camera swap (different USB webcam sensor: simultaneous mild patchZncc ~0.48 + 13% craniofacial FOV shift)
    const crossCamProbe = mixVec(centerVec, makeRelu6Vec(105.5), 0.14);
    const crossCamPatch = enrolledPatch.map((v, i) => v * 0.50 + altNoisePatch[i] * 0.86);
    const crossCamRatios12 = enrolledRatios12.map((v, i) => (i % 3 === 0 ? v * 1.16 : v * 1.11));
    const crossCamRes = evaluateTripleGateNeuralCandidate(
      crossCamProbe,
      candidate,
      {
        eyeToNoseRatio: 1.62,
        faceWidthToUpperHeight: 1.98,
        mouthToEyeRatio: 0.85,
        noseToChinRatio: 1.21,
        appearancePatch384: crossCamPatch,
        craniofacialRatios12: crossCamRatios12,
      },
      'center',
      { yawDeg: 4, pitchDeg: 3 },
    );
    expect(crossCamRes.passed).toBe(true);

    // 2. Elevated / side-angled camera mount (pitch +16 deg, yaw +14 deg) matching stored `down` angle centroid
    const angledProbe = mixVec(downVec, makeRelu6Vec(131.9), 0.14);
    const angledPatch = enrolledPatch.map((v, i) => v * 0.42 + altNoisePatch[i] * 0.90);
    const angledRatios12 = enrolledRatios12.map((v, i) => (i % 2 === 0 ? v * 1.18 : v * 1.12));
    const angledRes = evaluateTripleGateNeuralCandidate(
      angledProbe,
      candidate,
      {
        eyeToNoseRatio: 1.66,
        faceWidthToUpperHeight: 2.02,
        mouthToEyeRatio: 0.87,
        noseToChinRatio: 1.25,
        appearancePatch384: angledPatch,
        craniofacialRatios12: angledRatios12,
      },
      'down',
      { yawDeg: 14, pitchDeg: 16 },
    );
    expect(angledRes.passed).toBe(true);

    // 3. Stranger with unrelated neural vector MUST STILL be rejected even with angled camera context!
    const strangerProbe = makeRelu6Vec(333.7);
    const strangerRes = evaluateTripleGateNeuralCandidate(
      strangerProbe,
      candidate,
      {
        eyeToNoseRatio: 1.5,
        faceWidthToUpperHeight: 1.85,
        mouthToEyeRatio: 0.8,
        noseToChinRatio: 1.1,
        appearancePatch384: enrolledPatch,
        craniofacialRatios12: enrolledRatios12,
      },
      'down',
      { yawDeg: 14, pitchDeg: 16 },
    );
    expect(strangerRes.passed).toBe(false);

    // 4. Inverted stranger patch MUST STILL be rejected even with high neural similarity and angled camera!
    const invertedPatch = enrolledPatch.map((v) => -v);
    const spoofRes = evaluateTripleGateNeuralCandidate(
      angledProbe,
      candidate,
      {
        eyeToNoseRatio: 1.5,
        faceWidthToUpperHeight: 1.85,
        mouthToEyeRatio: 0.8,
        noseToChinRatio: 1.1,
        appearancePatch384: invertedPatch,
        craniofacialRatios12: enrolledRatios12,
      },
      'down',
      { yawDeg: 14, pitchDeg: 16 },
    );
    expect(spoofRes.passed).toBe(false);

    // Zero Unicode emoji audit across all modified Kiosk vision & matcher files
    const root = process.cwd();
    for (const rel of [
      'src/lib/kioskLongRangeVision.ts',
      'src/lib/biometricEngine.ts',
      'packages/smart-biometric-core/src/vectorMath.ts',
      'packages/api-client/src/cloudRouter.ts',
      'src/components/KioskBiometricLoginView.tsx',
      'src/__tests__/kioskLongRangeVision.test.ts',
    ]) {
      const content = fs.readFileSync(path.join(root, rel), 'utf8');
      expect(EMOJI_RE.test(content), `Unexpected Unicode emoji in ${rel}`).toBe(false);
    }
  });
});

