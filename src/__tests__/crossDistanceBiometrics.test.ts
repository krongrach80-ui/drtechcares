import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  STRICT_OCULAR_IRIS_ZNCC_THRESHOLD,
  evaluateTripleGateNeuralCandidate,
  l2Normalize,
  type GeometricAnthropometricRatios,
} from '@drtechcares/smart-biometric-core';
import { buildBiometricProfileFromSamples } from '../lib/biometricEngine';
import {
  initRustBiometricsWasmFromBytes,
  wasmCanonicalizeCrossDistanceFaceRgba,
  wasmComputeDistanceInvariantCraniofacial12,
  wasmComputePatchZncc384,
  wasmExtractPatch384FromRgba,
  wasmFuseFarFaceBurstRgba,
  wasmSynthesizeCrossDistanceVariantRgba,
} from '../lib/rustBiometricsWasm';
import type { FaceLandmark3D } from '../lib/appleFaceIdEngine';

function makeRelu6Vector(seed: number, dim = 1024): number[] {
  const raw = new Array<number>(dim);
  for (let i = 0; i < dim; i += 1) {
    const val =
      Math.sin((i + 1) * seed * 0.131 + seed * 0.7) +
      0.65 * Math.cos((i + 3) * seed * 0.071 - seed * 0.3) +
      0.35 * Math.sin((i + 7) * seed * 0.293);
    raw[i] = Math.max(0, val);
  }
  return l2Normalize(raw);
}

function blendRelu6(a: readonly number[], b: readonly number[], weightB: number): number[] {
  const out = new Array<number>(a.length);
  const wA = 1 - weightB;
  for (let i = 0; i < a.length; i += 1) {
    out[i] = Math.max(0, a[i] * wA + b[i] * weightB);
  }
  return l2Normalize(out);
}

function makeNormalizedPatch384(seed: number): number[] {
  const arr = new Array<number>(384);
  for (let i = 0; i < 384; i += 1) {
    arr[i] = Math.sin((i + 1) * seed * 0.19) + 0.5 * Math.cos((i + 5) * seed * 0.083);
  }
  const normBlock = (start: number, len: number) => {
    let sum = 0;
    for (let i = 0; i < len; i += 1) sum += arr[start + i];
    const mean = sum / len;
    let varSum = 0;
    for (let i = 0; i < len; i += 1) {
      const d = arr[start + i] - mean;
      varSum += d * d;
    }
    const std = Math.sqrt(varSum / len) || 1;
    for (let i = 0; i < len; i += 1) {
      arr[start + i] = Number(((arr[start + i] - mean) / std).toFixed(4));
    }
  };
  normBlock(0, 256);
  normBlock(256, 64);
  normBlock(320, 64);
  return arr;
}

function blendPatch384(a: readonly number[], b: readonly number[], weightB: number): number[] {
  const out = new Array<number>(384);
  for (let i = 0; i < 384; i += 1) {
    out[i] = a[i] * (1 - weightB) + b[i] * weightB;
  }
  const normBlock = (start: number, len: number) => {
    let sum = 0;
    for (let i = 0; i < len; i += 1) sum += out[start + i];
    const mean = sum / len;
    let varSum = 0;
    for (let i = 0; i < len; i += 1) {
      const d = out[start + i] - mean;
      varSum += d * d;
    }
    const std = Math.sqrt(varSum / len) || 1;
    for (let i = 0; i < len; i += 1) {
      out[start + i] = Number(((out[start + i] - mean) / std).toFixed(4));
    }
  };
  normBlock(0, 256);
  normBlock(256, 64);
  normBlock(320, 64);
  return out;
}

function buildSyntheticFace478(): FaceLandmark3D[] {
  const pts: FaceLandmark3D[] = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  const set = (idx: number, x: number, y: number, z: number) => {
    pts[idx] = { x, y, z };
  };
  set(1, 0.5, 0.52, -0.095);
  set(10, 0.5, 0.2, 0.02);
  set(33, 0.37, 0.4, -0.022);
  set(133, 0.44, 0.4, -0.032);
  set(362, 0.56, 0.4, -0.032);
  set(263, 0.63, 0.4, -0.022);
  set(61, 0.43, 0.63, -0.03);
  set(98, 0.46, 0.54, -0.048);
  set(152, 0.5, 0.8, 0.012);
  set(168, 0.5, 0.38, -0.052);
  set(172, 0.36, 0.72, 0.04);
  set(234, 0.28, 0.5, 0.082);
  set(291, 0.57, 0.63, -0.03);
  set(327, 0.54, 0.54, -0.048);
  set(397, 0.64, 0.72, 0.04);
  set(454, 0.72, 0.5, 0.082);
  return pts;
}

describe('Rust WASM v10.0 Cross-Distance Biometric Invariance (Close <-> Far)', () => {
  beforeAll(async () => {
    const wasmPath = path.resolve(process.cwd(), 'public', 'wasm', 'drtech_face_wasm.wasm');
    const loaded = await initRustBiometricsWasmFromBytes(fs.readFileSync(wasmPath));
    expect(loaded).toBe(true);
  });

  it('preserves Rust cross-distance far and close exemplars inside the top 9 DB slots during enrollment', () => {
    const ownerClose = makeRelu6Vector(11.3);
    const farDomainShift = makeRelu6Vector(77.9);
    const closeDomainShift = makeRelu6Vector(53.1);
    const turnShiftL = makeRelu6Vector(21.4);
    const turnShiftR = makeRelu6Vector(31.7);
    const turnShiftU = makeRelu6Vector(41.2);
    const turnShiftD = makeRelu6Vector(61.8);

    // Simulate enrolling CLOSE while Rust Pillar 28 synthesizes 'far', 'close', and 'mid' variants
    const synthFarVec = blendRelu6(ownerClose, farDomainShift, 0.36);
    const synthCloseVec = blendRelu6(ownerClose, closeDomainShift, 0.14);
    const synthMidVec = blendRelu6(ownerClose, farDomainShift, 0.20);

    const profile = buildBiometricProfileFromSamples(
      [
        { bucket: 'center', sharpness: 92, yawDeg: 0, pitchDeg: 0, embedding: ownerClose },
        { bucket: 'center', sharpness: 88, yawDeg: 1, pitchDeg: -1, embedding: blendRelu6(ownerClose, turnShiftL, 0.04) },
        { bucket: 'center', sharpness: 85, yawDeg: -1, pitchDeg: 1, embedding: blendRelu6(ownerClose, turnShiftR, 0.04) },
        { bucket: 'center', sharpness: 82, yawDeg: 0, pitchDeg: 0, embedding: blendRelu6(ownerClose, turnShiftU, 0.05) },
        { bucket: 'left', sharpness: 75, yawDeg: -18, pitchDeg: 0, embedding: blendRelu6(ownerClose, turnShiftL, 0.34) },
        { bucket: 'right', sharpness: 76, yawDeg: 18, pitchDeg: 0, embedding: blendRelu6(ownerClose, turnShiftR, 0.34) },
        { bucket: 'up', sharpness: 72, yawDeg: 0, pitchDeg: -14, embedding: blendRelu6(ownerClose, turnShiftU, 0.34) },
        { bucket: 'down', sharpness: 71, yawDeg: 0, pitchDeg: 14, embedding: blendRelu6(ownerClose, turnShiftD, 0.34) },
        { bucket: 'center', sharpness: 68, yawDeg: 0, pitchDeg: 0, embedding: synthFarVec, crossDistanceTag: 'far' },
        { bucket: 'center', sharpness: 74, yawDeg: 0, pitchDeg: 0, embedding: synthCloseVec, crossDistanceTag: 'close' },
        { bucket: 'center', sharpness: 72, yawDeg: 0, pitchDeg: 0, embedding: synthMidVec, crossDistanceTag: 'mid' },
      ],
      { patientId: 'pat-xdist-1', hn: 'HN-880001', fullName: 'Cross Distance Patient' },
    );

    expect(profile).not.toBeNull();
    const top9 = profile!.exemplar_embeddings.slice(0, 9);
    const hasFarInTop9 = top9.some((v) => v.every((x, idx) => Math.abs(x - synthFarVec[idx]) < 1e-4));
    const hasCloseInTop9 = top9.some((v) => v.every((x, idx) => Math.abs(x - synthCloseVec[idx]) < 1e-4));
    expect(hasFarInTop9).toBe(true);
    expect(hasCloseInTop9).toBe(true);
  });

  it('matches symmetrically when Enrolled Close -> Login Far AND Enrolled Far -> Login Close, while rejecting strangers 100%', () => {
    const ownerBase = makeRelu6Vector(17.7);
    const distanceDrift = makeRelu6Vector(83.2);
    const turnL = makeRelu6Vector(23.1);
    const turnR = makeRelu6Vector(29.3);
    const turnU = makeRelu6Vector(37.5);
    const turnD = makeRelu6Vector(43.9);
    const strangerBase = makeRelu6Vector(99.4);

    // Close domain vs Far domain vectors of the SAME person
    const closeVec = ownerBase;
    const farVec = blendRelu6(ownerBase, distanceDrift, 0.32);
    const midVec = blendRelu6(ownerBase, distanceDrift, 0.16);

    const closePatch = makeNormalizedPatch384(5.2);
    const farPatch = blendPatch384(closePatch, makeNormalizedPatch384(19.7), 0.42);
    const strangerPatch = closePatch.map((v) => -v);

    const baseRatios12 = [0.46, 0.34, 0.56, 0.82, 0.72, 0.78, 0.76, 0.48, 0.88, 0.41, 0.52, 0.58];
    const farShiftedRatios12 = baseRatios12.map((v, i) =>
      Number((v * (i % 2 === 0 ? 1.11 : 0.91)).toFixed(4)),
    );

    const closeGeom: GeometricAnthropometricRatios = {
      eyeToNoseRatio: 1.45,
      faceWidthToUpperHeight: 1.65,
      mouthToEyeRatio: 0.82,
      noseToChinRatio: 0.88,
      appearancePatch384: closePatch,
      craniofacialRatios12: baseRatios12,
    };
    const farGeom: GeometricAnthropometricRatios = {
      eyeToNoseRatio: 1.52,
      faceWidthToUpperHeight: 1.58,
      mouthToEyeRatio: 0.84,
      noseToChinRatio: 0.84,
      appearancePatch384: farPatch,
      craniofacialRatios12: farShiftedRatios12,
    };

    // Scenario A: Enrolled CLOSE (with Rust multi-distance exemplars), Login FAR (~3.0m, faceHeightRatio = 0.12)
    const enrolledCloseProfile = buildBiometricProfileFromSamples(
      [
        { bucket: 'center', sharpness: 95, yawDeg: 0, pitchDeg: 0, embedding: closeVec, geometricRatios: closeGeom },
        { bucket: 'center', sharpness: 92, yawDeg: 1, pitchDeg: 0, embedding: blendRelu6(closeVec, turnL, 0.04), geometricRatios: closeGeom },
        { bucket: 'center', sharpness: 90, yawDeg: -1, pitchDeg: 0, embedding: blendRelu6(closeVec, turnR, 0.04), geometricRatios: closeGeom },
        { bucket: 'left', sharpness: 78, yawDeg: -18, pitchDeg: 0, embedding: blendRelu6(closeVec, turnL, 0.32) },
        { bucket: 'right', sharpness: 78, yawDeg: 18, pitchDeg: 0, embedding: blendRelu6(closeVec, turnR, 0.32) },
        { bucket: 'up', sharpness: 74, yawDeg: 0, pitchDeg: -14, embedding: blendRelu6(closeVec, turnU, 0.32) },
        { bucket: 'down', sharpness: 74, yawDeg: 0, pitchDeg: 14, embedding: blendRelu6(closeVec, turnD, 0.32) },
        { bucket: 'center', sharpness: 70, yawDeg: 0, pitchDeg: 0, embedding: farVec, crossDistanceTag: 'far' },
        { bucket: 'center', sharpness: 76, yawDeg: 0, pitchDeg: 0, embedding: closeVec, crossDistanceTag: 'close' },
        { bucket: 'center', sharpness: 73, yawDeg: 0, pitchDeg: 0, embedding: midVec, crossDistanceTag: 'mid' },
      ],
      { patientId: 'pat-close-enroll', hn: 'HN-880002', fullName: 'Close Enrolled' },
    )!;

    const liveFarProbe = blendRelu6(farVec, turnL, 0.05);
    const closeToFarRes = evaluateTripleGateNeuralCandidate(
      liveFarProbe,
      {
        masterEmbedding: enrolledCloseProfile.master_embedding,
        angleEmbeddings: enrolledCloseProfile.angle_embeddings,
        exemplarEmbeddings: enrolledCloseProfile.exemplar_embeddings.slice(0, 9),
        geometricRatios: enrolledCloseProfile.geometricRatios ?? closeGeom,
      },
      farGeom,
      'center',
      { yawDeg: 2, pitchDeg: -1, faceHeightRatio: 0.12 },
    );
    expect(closeToFarRes.passed).toBe(true);
    expect(closeToFarRes.rawCosine).toBeGreaterThanOrEqual(0.9);

    // Scenario B: Enrolled FAR (~2.8m with Rust multi-distance exemplars), Walk CLOSE to Login (faceHeightRatio = 0.46)
    const enrolledFarProfile = buildBiometricProfileFromSamples(
      [
        { bucket: 'center', sharpness: 64, yawDeg: 0, pitchDeg: 0, embedding: farVec, geometricRatios: farGeom },
        { bucket: 'center', sharpness: 62, yawDeg: 1, pitchDeg: 0, embedding: blendRelu6(farVec, turnL, 0.04), geometricRatios: farGeom },
        { bucket: 'center', sharpness: 60, yawDeg: -1, pitchDeg: 0, embedding: blendRelu6(farVec, turnR, 0.04), geometricRatios: farGeom },
        { bucket: 'left', sharpness: 56, yawDeg: -18, pitchDeg: 0, embedding: blendRelu6(farVec, turnL, 0.32) },
        { bucket: 'right', sharpness: 56, yawDeg: 18, pitchDeg: 0, embedding: blendRelu6(farVec, turnR, 0.32) },
        { bucket: 'up', sharpness: 54, yawDeg: 0, pitchDeg: -14, embedding: blendRelu6(farVec, turnU, 0.32) },
        { bucket: 'down', sharpness: 54, yawDeg: 0, pitchDeg: 14, embedding: blendRelu6(farVec, turnD, 0.32) },
        { bucket: 'center', sharpness: 60, yawDeg: 0, pitchDeg: 0, embedding: farVec, crossDistanceTag: 'far' },
        { bucket: 'center', sharpness: 66, yawDeg: 0, pitchDeg: 0, embedding: closeVec, crossDistanceTag: 'close' },
        { bucket: 'center', sharpness: 63, yawDeg: 0, pitchDeg: 0, embedding: midVec, crossDistanceTag: 'mid' },
      ],
      { patientId: 'pat-far-enroll', hn: 'HN-880003', fullName: 'Far Enrolled' },
    )!;

    const liveCloseProbe = blendRelu6(closeVec, turnR, 0.05);
    const farToCloseRes = evaluateTripleGateNeuralCandidate(
      liveCloseProbe,
      {
        masterEmbedding: enrolledFarProfile.master_embedding,
        angleEmbeddings: enrolledFarProfile.angle_embeddings,
        exemplarEmbeddings: enrolledFarProfile.exemplar_embeddings.slice(0, 9),
        geometricRatios: enrolledFarProfile.geometricRatios ?? farGeom,
      },
      closeGeom,
      'center',
      { yawDeg: -2, pitchDeg: 1, faceHeightRatio: 0.46 },
    );
    expect(farToCloseRes.passed).toBe(true);
    expect(farToCloseRes.rawCosine).toBeGreaterThanOrEqual(0.9);

    // Security Guard 1: Stranger at close OR far distance MUST be 100% REJECTED
    const strangerFarRes = evaluateTripleGateNeuralCandidate(
      strangerBase,
      {
        masterEmbedding: enrolledCloseProfile.master_embedding,
        angleEmbeddings: enrolledCloseProfile.angle_embeddings,
        exemplarEmbeddings: enrolledCloseProfile.exemplar_embeddings.slice(0, 9),
        geometricRatios: closeGeom,
      },
      farGeom,
      'center',
      { yawDeg: 0, pitchDeg: 0, faceHeightRatio: 0.12, crossDistanceProbe: true },
    );
    expect(strangerFarRes.passed).toBe(false);

    // Security Guard 2: Inverted stranger patch MUST STILL be 100% REJECTED even with crossDistanceProbe
    const invertedPatchRes = evaluateTripleGateNeuralCandidate(
      liveFarProbe,
      {
        masterEmbedding: enrolledCloseProfile.master_embedding,
        angleEmbeddings: enrolledCloseProfile.angle_embeddings,
        exemplarEmbeddings: enrolledCloseProfile.exemplar_embeddings.slice(0, 9),
        geometricRatios: closeGeom,
      },
      { ...farGeom, appearancePatch384: strangerPatch },
      'center',
      { yawDeg: 0, pitchDeg: 0, faceHeightRatio: 0.12, crossDistanceProbe: true },
    );
    expect(invertedPatchRes.passed).toBe(false);
    expect(invertedPatchRes.failureReasons.some((r) => r.includes('PATCH_ZNCC'))).toBe(true);

    // Security Guard 3: Ocular iris mismatch MUST STILL be 100% REJECTED even with crossDistanceProbe
    const ownerIris = Array.from({ length: 256 }, (_, i) => Number(Math.sin((i + 1) * 0.27).toFixed(4)));
    const imposterIris = ownerIris.map((v) => -v);
    const irisSpoofRes = evaluateTripleGateNeuralCandidate(
      liveCloseProbe,
      {
        masterEmbedding: enrolledFarProfile.master_embedding,
        angleEmbeddings: enrolledFarProfile.angle_embeddings,
        exemplarEmbeddings: enrolledFarProfile.exemplar_embeddings.slice(0, 9),
        geometricRatios: { ...farGeom, ocularIrisPatch256: ownerIris },
      },
      { ...closeGeom, ocularIrisPatch256: imposterIris },
      'center',
      { yawDeg: 0, pitchDeg: 0, faceHeightRatio: 0.46, crossDistanceProbe: true },
    );
    expect(irisSpoofRes.passed).toBe(false);
    expect(irisSpoofRes.ocularIrisZncc).toBeLessThan(STRICT_OCULAR_IRIS_ZNCC_THRESHOLD);
    expect(
      irisSpoofRes.failureReasons.some((r) => r.includes('OCULAR_IRIS_ZNCC_BELOW_THRESHOLD')),
    ).toBe(true);
  });

  it('reduces pinhole perspective craniofacial drift and improves multi-frame far burst SNR via real Rust WASM', () => {
    const neutralLm = buildSyntheticFace478();
    const neutral12 = wasmComputeDistanceInvariantCraniofacial12(neutralLm, 16 / 9, 0.25)!;
    expect(neutral12).toHaveLength(12);

    // Simulate strong close-up wide-angle pinhole distortion (faceHeightRatio = 0.50)
    const cx = 0.5;
    const cy = 0.46;
    const zRef = -0.027;
    const closeDistortedLm: FaceLandmark3D[] = neutralLm.map((p) => {
      const pz = p.z ?? 0;
      if (p.x === 0.5 && p.y === 0.5 && pz === 0) return { ...p };
      const zRel = (pz - zRef) / 0.6;
      const pinholeScale = 1 - 0.36 * zRel * 0.42;
      return {
        x: cx + (p.x - cx) * pinholeScale,
        y: cy + (p.y - cy) * pinholeScale,
        z: pz,
      };
    });

    const unrectifiedClose12 = wasmComputeDistanceInvariantCraniofacial12(closeDistortedLm, 16 / 9, 0.25)!;
    const rectifiedClose12 = wasmComputeDistanceInvariantCraniofacial12(closeDistortedLm, 16 / 9, 0.50)!;
    const meanRelDev = (a: number[], b: number[]) =>
      a.reduce((acc, v, i) => acc + Math.abs(v - b[i]) / Math.max(0.2, Math.abs(b[i])), 0) / a.length;

    const rawDev = meanRelDev(unrectifiedClose12, neutral12);
    const rectDev = meanRelDev(rectifiedClose12, neutral12);
    expect(rectDev).toBeLessThan(rawDev * 0.55);

    // Verify canonicalizer + synthesizer + burst fusion pipeline end-to-end on real RGBA buffer
    const w = 128;
    const h = 128;
    const faceImg = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const idx = (y * w + x) * 4;
        const eye = Math.hypot(x - 44, y - 50) < 9 || Math.hypot(x - 84, y - 50) < 9;
        const mouth = y >= 88 && y <= 95 && x >= 44 && x <= 84;
        const v = eye ? 44 : mouth ? 88 : 186;
        faceImg[idx] = v;
        faceImg[idx + 1] = Math.max(0, v - 14);
        faceImg[idx + 2] = Math.max(0, v - 26);
        faceImg[idx + 3] = 255;
      }
    }

    const canonClose = new Uint8ClampedArray(faceImg);
    const canonReport = wasmCanonicalizeCrossDistanceFaceRgba(canonClose, w, h, 300, 0.48)!;
    expect(canonReport.perspectiveK).toBeGreaterThan(0.04);

    const synthFar = wasmSynthesizeCrossDistanceVariantRgba(canonClose, w, h, 'far')!;
    const burstFused = wasmFuseFarFaceBurstRgba([synthFar, synthFar, synthFar], w, h)!;
    const pClose = wasmExtractPatch384FromRgba(canonClose, w, h)!;
    const pFusedFar = wasmExtractPatch384FromRgba(burstFused.rgba, w, h)!;
    expect(wasmComputePatchZncc384(pClose, pFusedFar)).toBeGreaterThan(0.68);
  });
});

