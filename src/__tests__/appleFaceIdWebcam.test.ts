import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  APPLE_FACE_ID_CENTER_QUOTA,
  APPLE_FACE_ID_SECTOR_COUNT,
  AppleFaceId360RingTracker,
  analyzeWebcamTrueDepth3D,
  clockAngleToCanonicalBucket,
  computeHeadRollClockAngleDeg,
  evaluateFaceIdAttention,
  type FaceLandmark3D,
} from '../lib/appleFaceIdEngine';
import { AppleFaceIdGlyph } from '../components/AppleFaceIdGlyph';

const EMOJI_PATTERN = /[\p{Extended_Pictographic}\u{1F300}-\u{1FAFF}]/u;

function makeMockFace478(params: {
  flat2D?: boolean;
  eyesClosed?: boolean;
  lookingAway?: boolean;
} = {}): FaceLandmark3D[] {
  const pts: FaceLandmark3D[] = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  const flat = Boolean(params.flat2D);

  // Outer/inner eye corners (IPD ~ 0.16 at 1:1)
  pts[33] = { x: 0.36, y: 0.42, z: flat ? 0 : -0.01 };
  pts[133] = { x: 0.44, y: 0.42, z: flat ? 0 : -0.015 };
  pts[362] = { x: 0.56, y: 0.42, z: flat ? 0 : -0.015 };
  pts[263] = { x: 0.64, y: 0.42, z: flat ? 0 : -0.01 };

  // Upper/lower lids
  const lidGap = params.eyesClosed ? 0.002 : 0.022;
  pts[159] = { x: 0.4, y: 0.42 - lidGap * 0.5, z: flat ? 0 : -0.012 };
  pts[145] = { x: 0.4, y: 0.42 + lidGap * 0.5, z: flat ? 0 : -0.012 };
  pts[386] = { x: 0.6, y: 0.42 - lidGap * 0.5, z: flat ? 0 : -0.012 };
  pts[374] = { x: 0.6, y: 0.42 + lidGap * 0.5, z: flat ? 0 : -0.012 };

  // Iris centers (468, 473)
  const gazeShift = params.lookingAway ? 0.036 : 0;
  pts[468] = { x: 0.4 + gazeShift, y: 0.42, z: flat ? 0 : -0.014 };
  pts[473] = { x: 0.6 + gazeShift, y: 0.42, z: flat ? 0 : -0.014 };

  // Real 3D nose protrusion vs recessed cheeks & forehead/chin
  pts[1] = { x: 0.5, y: 0.54, z: flat ? -0.002 : -0.14 }; // nose tip projects strongly forward
  pts[6] = { x: 0.5, y: 0.45, z: flat ? -0.001 : -0.075 }; // nose bridge
  pts[10] = { x: 0.5, y: 0.24, z: flat ? 0 : 0.02 }; // forehead
  pts[152] = { x: 0.5, y: 0.78, z: flat ? 0 : 0.01 }; // chin
  pts[234] = { x: 0.28, y: 0.5, z: flat ? 0 : 0.08 }; // left cheek/ear edge
  pts[454] = { x: 0.72, y: 0.5, z: flat ? 0 : 0.08 }; // right cheek/ear edge

  return pts;
}

describe('Apple Face ID-Equivalent Webcam TrueDepth Engine', () => {
  it('verifies genuine 3D facial depth relief and flags flat 2D plane photos', () => {
    const live3DFace = makeMockFace478({ flat2D: false });
    const identityMat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const report3D = analyzeWebcamTrueDepth3D(live3DFace, 16 / 9, identityMat4);

    expect(report3D.is3DSurfaceVerified).toBe(true);
    expect(report3D.flatPlaneSuspected).toBe(false);
    expect(report3D.depthScore01).toBeGreaterThanOrEqual(0.5);
    expect(report3D.estimatedReliefMm).toBeGreaterThan(20);

    const flatPhoto = makeMockFace478({ flat2D: true });
    const reportFlat = analyzeWebcamTrueDepth3D(flatPhoto, 16 / 9, null);

    expect(reportFlat.flatPlaneSuspected).toBe(true);
    expect(reportFlat.is3DSurfaceVerified).toBe(false);
    expect(reportFlat.depthScore01).toBeLessThan(0.25);
  });

  it('evaluates iPhone-style Require Attention gaze and eyelid state via blendshapes & iris landmarks', () => {
    const openFace = makeMockFace478({ eyesClosed: false, lookingAway: false });
    const attentive = evaluateFaceIdAttention(openFace, [
      { categoryName: 'eyeBlinkLeft', score: 0.08 },
      { categoryName: 'eyeBlinkRight', score: 0.09 },
      { categoryName: 'eyeLookOutLeft', score: 0.05 },
      { categoryName: 'eyeLookOutRight', score: 0.06 },
    ]);
    expect(attentive.eyesOpen).toBe(true);
    expect(attentive.lookingAtCamera).toBe(true);
    expect(attentive.attentionVerified).toBe(true);
    expect(attentive.attentionScore01).toBeGreaterThan(0.8);

    // Closed eyes fail attention check
    const closedEyes = evaluateFaceIdAttention(makeMockFace478({ eyesClosed: true }), [
      { categoryName: 'eyeBlinkLeft', score: 0.88 },
      { categoryName: 'eyeBlinkRight', score: 0.91 },
    ]);
    expect(closedEyes.eyesOpen).toBe(false);
    expect(closedEyes.attentionVerified).toBe(false);

    // Looking sharply away fails attention check
    const lookingAway = evaluateFaceIdAttention(makeMockFace478({ lookingAway: true }), [
      { categoryName: 'eyeBlinkLeft', score: 0.05 },
      { categoryName: 'eyeBlinkRight', score: 0.05 },
      { categoryName: 'eyeLookOutLeft', score: 0.82 },
    ]);
    expect(lookingAway.lookingAtCamera).toBe(false);
    expect(lookingAway.attentionVerified).toBe(false);
  });

  it('maps 360-degree head-roll angles into clock coordinates and completes full circle smoothly in either direction', () => {
    // 12 o'clock (up: pitch < 0), 3 o'clock (right: yaw > 0), 6 o'clock (down: pitch > 0), 9 o'clock (left: yaw < 0)
    expect(computeHeadRollClockAngleDeg(0, -10).clockDeg).toBeCloseTo(0, 0);
    expect(computeHeadRollClockAngleDeg(12, 0).clockDeg).toBeCloseTo(90, 0);
    expect(computeHeadRollClockAngleDeg(0, 10).clockDeg).toBeCloseTo(180, 0);
    expect(computeHeadRollClockAngleDeg(-12, 0).clockDeg).toBeCloseTo(270, 0);

    expect(clockAngleToCanonicalBucket(0)).toBe('up');
    expect(clockAngleToCanonicalBucket(90)).toBe('right');
    expect(clockAngleToCanonicalBucket(180)).toBe('down');
    expect(clockAngleToCanonicalBucket(270)).toBe('left');

    const tracker = new AppleFaceId360RingTracker();
    // Phase 1: Center 3D depth framing lock
    for (let i = 0; i < APPLE_FACE_ID_CENTER_QUOTA; i += 1) {
      const res = tracker.step({ deltaYawDeg: 0, deltaPitchDeg: 0, inCircleGuide: true, lang: 'th' });
      expect(res.canonicalBucket).toBe('center');
    }
    expect(tracker.getCenterFramesCount()).toBe(APPLE_FACE_ID_CENTER_QUOTA);

    // Phase 2: Smooth counter-clockwise 360-degree gentle elderly head roll (~11 deg yaw, ~9 deg pitch)
    const bucketsSeen = new Set<string>();
    let lastRes = tracker.step({ deltaYawDeg: 0, deltaPitchDeg: 0, inCircleGuide: true, lang: 'th' });
    expect(lastRes.phase).toBe('CIRCLE_SWEEP');

    for (let deg = 360; deg >= 0; deg -= 15) {
      const rad = (deg * Math.PI) / 180;
      const yaw = Math.sin(rad) * 11;
      const pitch = -Math.cos(rad) * 9;
      lastRes = tracker.step({ deltaYawDeg: yaw, deltaPitchDeg: pitch, inCircleGuide: true, lang: 'th' });
      if (lastRes.canonicalBucket) {
        bucketsSeen.add(lastRes.canonicalBucket);
      }
    }

    expect(lastRes.phase).toBe('COMPLETE');
    expect(lastRes.completedSectorsCount).toBe(APPLE_FACE_ID_SECTOR_COUNT);
    expect(lastRes.overallProgress01).toBe(1);
    expect(lastRes.equivalentFrames120).toBe(120);
    expect(bucketsSeen.has('up')).toBe(true);
    expect(bucketsSeen.has('right')).toBe(true);
    expect(bucketsSeen.has('down')).toBe(true);
    expect(bucketsSeen.has('left')).toBe(true);
  });

  it('renders AppleFaceIdGlyph cleanly across all states and enforces zero-emoji compliance', () => {
    for (const state of ['idle', 'scanning', 'verified', 'error'] as const) {
      const html = renderToStaticMarkup(React.createElement(AppleFaceIdGlyph, { state, size: 36 }));
      expect(html).toContain(`data-testid="apple-faceid-glyph-${state}"`);
      expect(EMOJI_PATTERN.test(html)).toBe(false);
    }

    const root = process.cwd();
    const files = [
      'src/lib/appleFaceIdEngine.ts',
      'src/components/AppleFaceIdGlyph.tsx',
      'src/components/FaceID120Scanner.tsx',
      'src/components/FaceIdCircularOverlay.tsx',
    ];
    for (const rel of files) {
      const src = fs.readFileSync(path.join(root, rel), 'utf8');
      expect(EMOJI_PATTERN.test(src), `Unexpected emoji in ${rel}`).toBe(false);
    }
  });
});
