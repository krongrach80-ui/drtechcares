import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  ENROLLMENT_MAX_ZOOM,
  ENROLLMENT_TARGET_FACE_H,
  EnrollmentAutoZoomGate,
  computeCircularStageAutoZoomTransform,
  mapEnrollmentRoiLandmarksToFull,
  tryApplyHardwareOpticalZoom,
} from '../lib/enrollmentAutoZoomGate';
import FaceID120Scanner from '../components/FaceID120Scanner';

const EMOJI_RE = /[\p{Extended_Pictographic}\u{FE0F}\u{2600}-\u{27BF}\u{23E9}-\u{23FA}]/u;

describe('Face ID 3D Enrollment Auto-Zoom Until Satisfied Gate', () => {
  it('auto-zooms onto a distant off-center face, blocks scan until satisfied, then unlocks powerful 360-deg scanning', () => {
    const gate = new EnrollmentAutoZoomGate();
    const distantBox = { x: 0.5775, y: 0.49, width: 0.085, height: 0.14 };

    // Frame 1: face spotted far away -> actively ZOOMING, MUST NOT start scan prematurely!
    const first = gate.step({
      hasFace: true,
      faceBox: distantBox,
      faceCount: 1,
      sharpness: 42,
      dtMs: 16.67,
      targetFaceH: ENROLLMENT_TARGET_FACE_H,
      maxZoom: ENROLLMENT_MAX_ZOOM,
    });
    expect(first.phase).toBe('ZOOMING');
    expect(first.canStartScan).toBe(false);
    expect(first.isSatisfied).toBe(false);

    // Step smoothly at ~30fps until Auto-Zoom magnifies & settles to satisfaction
    let sawLocking = false;
    let lockedReport = first;
    for (let i = 0; i < 65; i += 1) {
      lockedReport = gate.step({
        hasFace: true,
        faceBox: distantBox,
        faceCount: 1,
        sharpness: 45,
        dtMs: 33.3,
        targetFaceH: ENROLLMENT_TARGET_FACE_H,
        maxZoom: ENROLLMENT_MAX_ZOOM,
      });
      if (lockedReport.phase === 'LOCKING') {
        sawLocking = true;
        expect(lockedReport.canStartScan).toBe(false);
      }
      if (lockedReport.canStartScan) break;
    }

    expect(sawLocking).toBe(true);
    expect(lockedReport.phase).toBe('SATISFIED_SCANNING');
    expect(lockedReport.isSatisfied).toBe(true);
    expect(lockedReport.canStartScan).toBe(true);
    expect(lockedReport.zoomState.zoom).toBeGreaterThanOrEqual(2.4);
    expect(lockedReport.zoomState.zoom).toBeLessThanOrEqual(ENROLLMENT_MAX_ZOOM);
    expect(lockedReport.effectiveFaceH).toBeGreaterThanOrEqual(0.34);
    expect(lockedReport.inZoomedCircleGuide).toBe(true);
    expect(lockedReport.detectionRoi).not.toBeNull();

    // Circular viewfinder GPU transform stays cleanly edge-clamped
    const xf = computeCircularStageAutoZoomTransform({
      videoW: 1280,
      videoH: 720,
      apertureSizePx: 236,
      zoom: lockedReport.zoomState.zoom,
      panCx: lockedReport.zoomState.panCx,
      panCy: lockedReport.zoomState.panCy,
      mirrored: true,
    });
    expect(xf.scale).toBeCloseTo(lockedReport.zoomState.zoom, 3);
    expect(xf.tx).toBeLessThanOrEqual(0);
    expect(xf.tx).toBeGreaterThanOrEqual(236 * (1 - lockedReport.zoomState.zoom));
    expect(xf.ty).toBeLessThanOrEqual(0);
    expect(xf.ty).toBeGreaterThanOrEqual(236 * (1 - lockedReport.zoomState.zoom));

    // 2-Stage ROI landmarks map back accurately to full-frame normalized coords
    const roi = lockedReport.detectionRoi!;
    const mapped = mapEnrollmentRoiLandmarksToFull([{ x: 0.5, y: 0.5, z: -0.02 }], roi);
    expect(mapped[0].x).toBeCloseTo(roi.x + 0.5 * roi.w, 4);
    expect(mapped[0].y).toBeCloseTo(roi.y + 0.5 * roi.h, 4);
    expect(mapped[0].z).toBeCloseTo(-0.02 * roi.w, 5);

    // During active 360-deg head turn (slightly narrower side profile), stays locked in SATISFIED_SCANNING
    const turned = gate.step({
      hasFace: true,
      faceBox: { x: 0.585, y: 0.495, width: 0.068, height: 0.135 },
      faceCount: 1,
      sharpness: 38,
      dtMs: 33.3,
    });
    expect(turned.phase).toBe('SATISFIED_SCANNING');
    expect(turned.canStartScan).toBe(true);

    // Leaving frame completely for > 1.6s re-arms the satisfaction gate cleanly
    let afterLeave = turned;
    for (let i = 0; i < 45; i += 1) {
      afterLeave = gate.step({ hasFace: false, dtMs: 50 });
    }
    expect(afterLeave.phase).toBe('SEARCHING');
    expect(afterLeave.canStartScan).toBe(false);
    expect(afterLeave.zoomState.zoom).toBeLessThan(1.3);
    gate.dispose();
  });

  it('blocks satisfaction on multi-face, blurry frames, or spoof attempts, and locks quickly for close faces', () => {
    const gate = new EnrollmentAutoZoomGate();
    const closeBox = { x: 0.36, y: 0.28, width: 0.28, height: 0.42 };

    // Multi-face blocks satisfaction
    const multi = gate.step({
      hasFace: true,
      faceBox: closeBox,
      faceCount: 2,
      sharpness: 60,
      dtMs: 100,
    });
    expect(multi.canStartScan).toBe(false);
    expect(multi.reasonCode).toBe('MULTI_FACE');

    // Blurry frame blocks satisfaction
    const blurry = gate.step({
      hasFace: true,
      faceBox: closeBox,
      faceCount: 1,
      sharpness: 2.0,
      dtMs: 100,
    });
    expect(blurry.canStartScan).toBe(false);
    expect(blurry.reasonCode).toBe('BLURRY');

    // Spoof blocks satisfaction
    const spoof = gate.step({
      hasFace: true,
      faceBox: closeBox,
      faceCount: 1,
      spoofDetected: true,
      sharpness: 60,
      dtMs: 100,
    });
    expect(spoof.canStartScan).toBe(false);
    expect(spoof.reasonCode).toBe('SPOOF_BLOCKED');

    // Clear close-up single face settles & unlocks swiftly (~380ms)
    let ok = spoof;
    for (let i = 0; i < 15; i += 1) {
      ok = gate.step({
        hasFace: true,
        faceBox: closeBox,
        faceCount: 1,
        sharpness: 65,
        dtMs: 33.3,
      });
      if (ok.canStartScan) break;
    }
    expect(ok.phase).toBe('SATISFIED_SCANNING');
    expect(ok.canStartScan).toBe(true);
    expect(ok.displayZoom).toBe(1);
    gate.dispose();
  });

  it('never deadlocks at 74% on softly-lit 720p indoor webcams (sharpness ~2.4, zoom ~2.1x) or medium-distance faces (rawH=0.29)', () => {
    // Regression 1: user sitting ~1m away on softly-lit 720p webcam where Laplacian sharpness reads 2.4
    const indoorGate = new EnrollmentAutoZoomGate();
    const indoorBox = { x: 0.42, y: 0.36, width: 0.15, height: 0.21 };
    let indoorReport = indoorGate.step({
      hasFace: true,
      faceBox: indoorBox,
      faceCount: 1,
      sharpness: 2.4,
      dtMs: 33.3,
    });
    for (let i = 0; i < 60; i += 1) {
      indoorReport = indoorGate.step({
        hasFace: true,
        faceBox: indoorBox,
        faceCount: 1,
        sharpness: 2.4,
        dtMs: 33.3,
      });
      if (indoorReport.canStartScan) break;
    }
    expect(indoorReport.phase).toBe('SATISFIED_SCANNING');
    expect(indoorReport.canStartScan).toBe(true);
    expect(indoorReport.displayZoom).toBeGreaterThanOrEqual(1.9);
    indoorGate.dispose();

    // Regression 2: user at medium laptop distance (rawH=0.29, zoom stays 1.0x) must NOT deadlock
    const mediumGate = new EnrollmentAutoZoomGate();
    const mediumBox = { x: 0.39, y: 0.33, width: 0.22, height: 0.29 };
    let mediumReport = mediumGate.step({
      hasFace: true,
      faceBox: mediumBox,
      faceCount: 1,
      sharpness: 18,
      dtMs: 33.3,
    });
    for (let i = 0; i < 20; i += 1) {
      mediumReport = mediumGate.step({
        hasFace: true,
        faceBox: mediumBox,
        faceCount: 1,
        sharpness: 18,
        dtMs: 33.3,
      });
      if (mediumReport.canStartScan) break;
    }
    expect(mediumReport.phase).toBe('SATISFIED_SCANNING');
    expect(mediumReport.canStartScan).toBe(true);
    expect(mediumReport.displayZoom).toBe(1);
    mediumGate.dispose();
  });

  it('applies hardware optical zoom assist when supported and renders FaceID120Scanner Auto-Zoom stage with zero emojis', () => {
    const applyConstraints = vi.fn().mockResolvedValue(undefined);
    const mockStream = {
      getVideoTracks: () => [
        {
          getCapabilities: () => ({ zoom: { min: 1, max: 3, step: 0.1 } }),
          applyConstraints,
        },
      ],
    } as unknown as MediaStream;
    const lastOptical = { current: 1 };
    expect(tryApplyHardwareOpticalZoom(mockStream, 2.2, lastOptical)).toBe(true);
    expect(applyConstraints).toHaveBeenCalledTimes(1);
    expect(lastOptical.current).toBeGreaterThan(1.4);

    // Cached capabilities prevent repeated UVC driver queries across 60FPS frames
    const getCapabilitiesSpy = vi.fn(() => ({ zoom: { min: 1, max: 3, step: 0.1 } }));
    const mockCachedTrack = {
      getCapabilities: getCapabilitiesSpy,
      applyConstraints: vi.fn().mockResolvedValue(undefined),
    };
    const cachedStream = {
      getVideoTracks: () => [mockCachedTrack],
    } as unknown as MediaStream;
    const optRef = { current: 1 };
    tryApplyHardwareOpticalZoom(cachedStream, 1.8, optRef);
    tryApplyHardwareOpticalZoom(cachedStream, 2.1, optRef);
    tryApplyHardwareOpticalZoom(cachedStream, 2.4, optRef);
    expect(getCapabilitiesSpy).toHaveBeenCalledTimes(1);

    // Render FaceID120Scanner cleanly with Auto-Zoom circular stage and telemetry pill
    const html = renderToStaticMarkup(
      <FaceID120Scanner
        active={false}
        patientName="นางสาวสมศรี มีสุข"
        hn="HN-450769"
        onComplete={() => {}}
      />,
    );
    expect(html).toContain('data-testid="faceid120-auto-zoom-stage"');
    expect(html).toContain('data-testid="faceid120-auto-zoom-pill"');
    expect(html).toContain('Auto-Zoom:');
    expect(EMOJI_RE.test(html)).toBe(false);

    // Strict zero-emoji audit across modified enrollment Auto-Zoom files
    const root = process.cwd();
    for (const rel of [
      'src/lib/enrollmentAutoZoomGate.ts',
      'src/components/FaceID120Scanner.tsx',
      'src/__tests__/enrollmentAutoZoomGate.test.tsx',
    ]) {
      const content = fs.readFileSync(path.join(root, rel), 'utf8');
      expect(EMOJI_RE.test(content), `Unexpected Unicode emoji in ${rel}`).toBe(false);
    }
  });
});

