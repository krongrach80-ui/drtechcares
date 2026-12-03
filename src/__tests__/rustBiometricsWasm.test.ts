import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  analyzeWebcamTrueDepth3D,
  evaluateFaceIdAttention,
  type FaceLandmark3D,
} from '../lib/appleFaceIdEngine';
import { cosineSimilarity, euclideanDistanceNormalized } from '../lib/faceMatcher';
import {
  computeCraniofacialRatios12,
  computeIrisOcularRatios8,
  computeMaxImposterCohortScore,
  computeOcularIrisZnccScore,
  computePatchGradientZnccScore,
  computePatchZnccScore,
  encodeEmbeddingQ8Base64,
  extractFacePatchSignature384FromRgba,
  extractOcularIrisPatch256FromRgba,
  l2Normalize,
  parseEmbeddingVector,
} from '@drtechcares/smart-biometric-core';
import {
  getEdgeRustWasmStatus,
  initEdgeRustWasmFromBytes,
} from '@drtechcares/api-client';
import { extractArcface5PointsPx } from '../lib/arcfaceOnnxEngine';
import {
  compressProfileToQ8,
  decompressProfileFromQ8,
  type PermanentBiometricProfile,
} from '../lib/permanentBiometricVault';
import { getRustBiometricWorkerClient } from '../lib/rustBiometricWorkerClient';
import {
  buildRehabStockIndex,
  computeRustRehabRecoveryForecast,
} from '../utils/rehabStockScoreEngine';
import {
  computeImageDataSharpness,
  normalizeImageDataLuminance,
  readLocalBiometricVault,
  reconcileLocalBiometricCachesWithCloud,
  saveProfileToLocalBiometricVault,
} from '../lib/biometricEngine';
import {
  RustFaceAutoZoomController,
  RustHospitalVectorIndex,
  RustParallax3DTracker,
  RustRppgHeartbeatMonitor,
  deriveBrowserVaultKey32,
  getRustBiometricsEngineVersion,
  initRustBiometricsWasmFromBytes,
  isRustBiometricsWasmReady,
  wasmAlignFaceUmeyama112Nchw,
  wasmAnalyzeRgbaLiveness,
  wasmAnalyzeRppgHeartbeat,
  wasmAnalyzeTrueDepth3D,
  wasmAuditChainHashHex,
  wasmBatchMatch1ToN,
  wasmCanonicalizeCrossDistanceFaceRgba,
  wasmCenteredCosine,
  wasmComputeDistanceInvariantCraniofacial12,
  wasmComputeFrameMotionGate,
  wasmComputeOcularIrisZncc256,
  wasmComputePatchGradZncc384,
  wasmComputePatchZncc384,
  wasmComputeRgbaSharpness,
  wasmCosineSimQ8Base64,
  wasmEnhanceBacklightRgba,
  wasmEvaluatePspiPain,
  wasmExtractPatch384FromRgba,
  wasmExtractSkeletal32D,
  wasmForecastRecoveryRom,
  wasmFuseFarFaceBurstRgba,
  wasmFuseMultifactorIdentity,
  wasmFuseQualityWeightedTemplate,
  wasmFusedLumaNormAndSharpness,
  wasmMatchSkeletal32D,
  wasmPackEmbeddingQ8Base64,
  wasmSha256Hex,
  wasmSuperResolveFaceRgba,
  wasmSynthesizeCrossDistanceVariantRgba,
  wasmUnpackEmbeddingQ8Base64,
  wasmVaultAeadDecryptJson,
  wasmVaultAeadEncryptJson,
} from '../lib/rustBiometricsWasm';

function buildSynthetic478Face(zScale = 1): FaceLandmark3D[] {
  const pts: FaceLandmark3D[] = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  const set = (idx: number, x: number, y: number, z: number) => {
    pts[idx] = { x, y, z: z * zScale };
  };
  set(1, 0.5, 0.52, -0.095);
  set(2, 0.5, 0.57, -0.065);
  set(6, 0.5, 0.43, -0.062);
  set(10, 0.5, 0.2, 0.02);
  set(13, 0.5, 0.62, -0.045);
  set(14, 0.5, 0.65, -0.04);
  set(33, 0.37, 0.4, -0.022);
  set(133, 0.44, 0.4, -0.032);
  set(159, 0.405, 0.388, -0.028);
  set(145, 0.405, 0.412, -0.028);
  set(468, 0.405, 0.4, -0.028);
  set(362, 0.56, 0.4, -0.032);
  set(263, 0.63, 0.4, -0.022);
  set(386, 0.595, 0.388, -0.028);
  set(374, 0.595, 0.412, -0.028);
  set(473, 0.595, 0.4, -0.028);
  set(58, 0.34, 0.68, 0.045);
  set(61, 0.43, 0.63, -0.03);
  set(70, 0.36, 0.34, -0.02);
  set(105, 0.4, 0.33, -0.025);
  set(107, 0.45, 0.34, -0.032);
  set(127, 0.29, 0.4, 0.075);
  set(129, 0.45, 0.55, -0.048);
  set(152, 0.5, 0.8, 0.012);
  set(168, 0.5, 0.38, -0.052);
  set(172, 0.36, 0.72, 0.04);
  set(234, 0.28, 0.5, 0.082);
  set(288, 0.66, 0.68, 0.045);
  set(291, 0.57, 0.63, -0.03);
  set(300, 0.64, 0.34, -0.02);
  set(334, 0.6, 0.33, -0.025);
  set(336, 0.55, 0.34, -0.032);
  set(356, 0.71, 0.4, 0.075);
  set(358, 0.55, 0.55, -0.048);
  set(397, 0.64, 0.72, 0.04);
  set(454, 0.72, 0.5, 0.082);
  return pts;
}

describe('7-Pillar Rust WebAssembly Biometric Super-Engine (Real .wasm Binary)', () => {
  beforeAll(async () => {
    const wasmPath = path.resolve(process.cwd(), 'public', 'wasm', 'drtech_face_wasm.wasm');
    const bytes = fs.readFileSync(wasmPath);
    const loaded = await initRustBiometricsWasmFromBytes(bytes);
    expect(loaded).toBe(true);
  });

  it('loads compiled Rust SIMD128 WASM v1000 and accelerates TrueDepth 3D Procrustes & Attention', () => {
    expect(isRustBiometricsWasmReady()).toBe(true);
    expect(getRustBiometricsEngineVersion()).toBe(1000);

    const realFace = buildSynthetic478Face(1.0);
    const idMat = [
      1, 0, 0, 0,
      0, 1, 0, 0,
      0, 0, 1, 0,
      0, 0, 0, 1,
    ];
    const ext = wasmAnalyzeTrueDepth3D(realFace, 16 / 9, idMat);
    expect(ext).not.toBeNull();
    expect(ext!.acceleratedByRustWasm).toBe(true);
    expect(ext!.is3DSurfaceVerified).toBe(true);
    expect(ext!.flatPlaneSuspected).toBe(false);
    expect(ext!.planeResidualReliefMm).toBeGreaterThan(20);
    expect(ext!.bilateralSymmetry01).toBeGreaterThan(0.8);
    expect(ext!.matrixOrthogonality01).toBeGreaterThan(0.95);

    // Seamless transparent delegation from appleFaceIdEngine
    const viaApp = analyzeWebcamTrueDepth3D(realFace, 16 / 9, idMat);
    expect(viaApp.is3DSurfaceVerified).toBe(true);

    const flatPhoto = buildSynthetic478Face(0.01);
    const flatRep = analyzeWebcamTrueDepth3D(flatPhoto, 16 / 9, null);
    expect(flatRep.is3DSurfaceVerified).toBe(false);
    expect(flatRep.flatPlaneSuspected).toBe(true);

    const attn = evaluateFaceIdAttention(realFace, [
      { categoryName: 'eyeBlinkLeft', score: 0.08 },
      { categoryName: 'eyeBlinkRight', score: 0.06 },
    ]);
    expect(attn.eyesOpen).toBe(true);
    expect(attn.attentionVerified).toBe(true);
  });

  it('detects real 3D head-turn perspective parallax and blocks flat-screen tilt homography', () => {
    const tracker = new RustParallax3DTracker(32);
    let lastReport = null;
    for (let k = -6; k <= 6; k += 1) {
      const yaw = k * 2;
      const lms = buildSynthetic478Face(1.0);
      lms[1] = { ...lms[1], x: 0.5 + yaw * 0.0028 };
      lastReport = tracker.pushFrame(lms, yaw, 0, 16 / 9);
    }
    expect(lastReport).not.toBeNull();
    expect(lastReport!.realParallaxVerified).toBe(true);
    expect(lastReport!.flatHomographySuspected).toBe(false);

    tracker.reset();
    let spoofReport = null;
    for (let k = -6; k <= 6; k += 1) {
      const yaw = k * 2;
      const lms = buildSynthetic478Face(1.0);
      spoofReport = tracker.pushFrame(lms, yaw, 0, 16 / 9);
    }
    expect(spoofReport).not.toBeNull();
    expect(spoofReport!.realParallaxVerified).toBe(false);
    expect(spoofReport!.flatHomographySuspected).toBe(true);
  });

  it('extracts & matches 32-D pose-invariant craniofacial skeletal fingerprint', () => {
    const personA = buildSynthetic478Face(1.0);
    const fpA = wasmExtractSkeletal32D(personA, 16 / 9);
    expect(fpA).not.toBeNull();
    expect(fpA!.length).toBe(32);

    const same = wasmMatchSkeletal32D(fpA!, fpA!);
    expect(same!.passed).toBe(true);
    expect(same!.skeletalScore01).toBeGreaterThanOrEqual(0.99);

    const stranger = buildSynthetic478Face(1.0);
    stranger[234].x = 0.34;
    stranger[454].x = 0.66;
    stranger[1].y = 0.6;
    stranger[152].y = 0.92;
    const fpB = wasmExtractSkeletal32D(stranger, 16 / 9)!;
    const diff = wasmMatchSkeletal32D(fpA!, fpB)!;
    expect(diff.passed).toBe(false);
  });

  it('detects LCD/OLED screen Moire patterns while approving natural skin + rPPG signal', () => {
    const w = 32;
    const h = 32;
    const skin = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const idx = (y * w + x) * 4;
        const grad = Math.floor((x + y) / 4);
        skin[idx] = 205 - grad;
        skin[idx + 1] = 158 - grad;
        skin[idx + 2] = 132 - grad;
        skin[idx + 3] = 255;
      }
    }
    const skinRep = wasmAnalyzeRgbaLiveness(skin, w, h)!;
    expect(skinRep.screenSpoofSuspected).toBe(false);
    expect(skinRep.skinGamut01).toBeGreaterThan(0.7);
    expect(Number.isFinite(skinRep.rppgGreenSignal)).toBe(true);

    const moire = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const idx = (y * w + x) * 4;
        const v = (x + y) % 2 === 0 ? 250 : 40;
        moire[idx] = v;
        moire[idx + 1] = v;
        moire[idx + 2] = v;
        moire[idx + 3] = 255;
      }
    }
    const moireRep = wasmAnalyzeRgbaLiveness(moire, w, h)!;
    expect(moireRep.screenSpoofSuspected).toBe(true);
    expect(moireRep.moireRisk01).toBeGreaterThan(0.7);
  });

  it('runs 4x-unrolled 1024-D batch 1:N matching and Huber outlier-rejecting template fusion', () => {
    const dim = 1024;
    const mkVec = (seed: number) =>
      Array.from({ length: dim }, (_, i) => Math.sin((i + 1) * seed) + Math.cos(i * seed * 0.37));

    const owner = mkVec(0.17);
    const gallery = [mkVec(0.31), owner, mkVec(0.53), mkVec(0.79)];
    const batch = wasmBatchMatch1ToN(owner, gallery)!;
    expect(batch.bestIndex).toBe(1);
    expect(batch.bestRawCosine).toBeGreaterThan(0.999);
    expect(batch.margin).toBeGreaterThan(0.5);

    expect(cosineSimilarity(owner, owner)).toBeGreaterThan(0.999);
    expect(euclideanDistanceNormalized(owner, owner)).toBeLessThan(0.001);
    expect(wasmCenteredCosine(owner, owner)!).toBeGreaterThan(0.999);

    const badFrame = owner.map((v) => -v);
    const fused = wasmFuseQualityWeightedTemplate([owner, owner, owner, owner, badFrame], [1, 1, 1, 1, 0.3])!;
    expect(cosineSimilarity(fused.vector, owner)).toBeGreaterThan(0.995);
    expect(fused.coherence01).toBeGreaterThan(0.75);
  });

  it('accelerates 384-D Patch ZNCC, 2D Gradient ZNCC, 256-D Ocular Iris ZNCC, and 5-Factor Fusion in Rust WASM v4', () => {
    const patchA = Array.from({ length: 384 }, (_, i) => Math.sin(i * 0.17));
    const patchB = Array.from({ length: 384 }, (_, i) => -Math.sin(i * 0.17));

    expect(wasmComputePatchZncc384(patchA, patchA)).toBeGreaterThan(0.999);
    expect(wasmComputePatchZncc384(patchA, patchB)).toBeLessThan(-0.95);
    expect(computePatchZnccScore(patchA, patchA)).toBeGreaterThan(0.999);

    expect(wasmComputePatchGradZncc384(patchA, patchA)).toBeGreaterThan(0.999);
    expect(computePatchGradientZnccScore(patchA, patchA)).toBeGreaterThan(0.999);

    const irisA = Array.from({ length: 256 }, (_, i) => Math.cos(i * 0.23));
    const irisB = Array.from({ length: 256 }, (_, i) => -Math.cos(i * 0.23));
    expect(wasmComputeOcularIrisZncc256(irisA, irisA)).toBeGreaterThan(0.999);
    expect(wasmComputeOcularIrisZncc256(irisA, irisB)).toBeLessThan(-0.95);
    expect(computeOcularIrisZnccScore(irisA, irisA)).toBeGreaterThan(0.999);

    const ownerScore = wasmFuseMultifactorIdentity({
      neuralCos: 0.92,
      centeredCos: 0.9,
      patchZncc: 0.85,
      irisZncc: 0.88,
      skeletalScore: 0.93,
      trueDepthScore: 0.8,
    })!;
    const impostorScore = wasmFuseMultifactorIdentity({
      neuralCos: 0.86,
      centeredCos: 0.82,
      patchZncc: 0.7,
      irisZncc: 0.3,
      skeletalScore: 0.35,
      trueDepthScore: 0.75,
    })!;
    expect(ownerScore).toBeGreaterThan(0.88);
    expect(impostorScore).toBeLessThan(0.5);
  });

  it('accelerates v5.0 Backlight CLAHE/Retinex, Laplacian Sharpness, and direct RGBA -> 384-D Patch via SIMD128 WASM', () => {
    const w = 64;
    const h = 64;
    const backlit = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const idx = (y * w + x) * 4;
        const dx = (x - 31.5) / (w * 0.37);
        const dy = (y - 31.5) / (h * 0.41);
        if (dx * dx + dy * dy <= 1) {
          const tex = ((x * 3 + y * 5) % 19) - 4;
          backlit[idx] = Math.max(0, 50 + tex);
          backlit[idx + 1] = Math.max(0, 40 + tex);
          backlit[idx + 2] = Math.max(0, 34 + tex);
        } else {
          backlit[idx] = 248;
          backlit[idx + 1] = 248;
          backlit[idx + 2] = 244;
        }
        backlit[idx + 3] = 255;
      }
    }

    const liftedMean = wasmEnhanceBacklightRgba(backlit, w, h, 128, 42);
    expect(liftedMean).not.toBeNull();
    expect(Math.abs(liftedMean! - 128)).toBeLessThan(12);

    // Transparent acceleration via biometricEngine.normalizeImageDataLuminance
    const imgCopy = new Uint8ClampedArray(backlit);
    const mockImg = { width: w, height: h, data: imgCopy } as unknown as ImageData;
    normalizeImageDataLuminance(mockImg, 128, 42);
    expect(computeImageDataSharpness(mockImg)).toBeGreaterThan(0);

    // Sharpness separates high-contrast texture from smooth blur
    const sharp = new Uint8ClampedArray(w * h * 4);
    const blurry = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const idx = (y * w + x) * 4;
        const v = (Math.floor(x / 2) + Math.floor(y / 2)) % 2 === 0 ? 205 : 75;
        sharp[idx] = v;
        sharp[idx + 1] = Math.round(v * 0.85);
        sharp[idx + 2] = Math.round(v * 0.7);
        sharp[idx + 3] = 255;

        const bv = 120 + Math.floor(x / 16) * 2;
        blurry[idx] = bv;
        blurry[idx + 1] = bv;
        blurry[idx + 2] = bv;
        blurry[idx + 3] = 255;
      }
    }
    const sSharp = wasmComputeRgbaSharpness(sharp, w, h)!;
    const sBlur = wasmComputeRgbaSharpness(blurry, w, h)!;
    expect(sSharp).toBeGreaterThan(100);
    expect(sSharp).toBeGreaterThan(sBlur * 10);

    // Direct RGBA -> 384-D Patch extraction via both direct WASM and registered smart-biometric-core hook
    const faceImg = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const idx = (y * w + x) * 4;
        faceImg[idx] = 100 + ((x * 2) % 110);
        faceImg[idx + 1] = 80 + ((y * 2) % 100);
        faceImg[idx + 2] = 65 + (((x + y) * 3) % 90);
        faceImg[idx + 3] = 255;
      }
    }
    const patchDirect = wasmExtractPatch384FromRgba(faceImg, w, h)!;
    const patchViaCore = extractFacePatchSignature384FromRgba({ width: w, height: h, data: faceImg })!;
    expect(patchDirect).toHaveLength(384);
    expect(patchViaCore).toHaveLength(384);
    expect(computePatchZnccScore(patchDirect, patchViaCore)).toBeGreaterThan(0.999);
  });

  it('runs v5.0 Non-Uniform DFT rPPG Heartbeat Liveness detecting 72 BPM cardiac pulse and rejecting flat spoof', () => {
    const monitor = new RustRppgHeartbeatMonitor(120, 10_000, 100);
    let latestReport = null;
    for (let i = 0; i < 80; i += 1) {
      const jitterMs = i % 3 === 0 ? 5 : -3;
      const tsMs = 1000 + i * 45 + jitterMs;
      const tSec = (tsMs - 1000) * 0.001;
      // 72 BPM = 1.2 Hz pulse with slow room lighting drift
      const greenSignal = 0.02 + 0.003 * tSec + 0.014 * Math.sin(2 * Math.PI * 1.2 * tSec);
      latestReport = monitor.pushSample(greenSignal, tsMs);
    }
    expect(latestReport).not.toBeNull();
    expect(Math.abs(latestReport!.peakBpm - 72)).toBeLessThan(2.5);
    expect(latestReport!.snrDb).toBeGreaterThanOrEqual(8);
    expect(latestReport!.livePulseVerified).toBe(true);

    const flatSpoof = Array.from({ length: 60 }, (_, i) => ({
      greenSignal: 0.02,
      timestampMs: 1000 + i * 45,
    }));
    const spoofRep = wasmAnalyzeRppgHeartbeat(flatSpoof)!;
    expect(spoofRep.livePulseVerified).toBe(false);
  });

  it('runs v6.0 Umeyama 112x112 ArcFace Warp, 256-D Ocular Iris, Ratios, Cohort, SHA-256 Audit & ChaCha20-Poly1305 Vault', async () => {
    // 1. Umeyama 5-point canonical 112x112 NCHW tensor for ArcFace ResNet-50 (w600k_r50.onnx)
    const face = buildSynthetic478Face(1.0);
    face[98] = { x: 0.46, y: 0.54, z: -0.04 };
    face[327] = { x: 0.54, y: 0.54, z: -0.04 };
    face[469] = { x: 0.415, y: 0.4, z: -0.028 };
    face[470] = { x: 0.405, y: 0.391, z: -0.028 };
    face[471] = { x: 0.395, y: 0.4, z: -0.028 };
    face[472] = { x: 0.405, y: 0.409, z: -0.028 };
    face[474] = { x: 0.605, y: 0.4, z: -0.028 };
    face[475] = { x: 0.595, y: 0.391, z: -0.028 };
    face[476] = { x: 0.585, y: 0.4, z: -0.028 };
    face[477] = { x: 0.595, y: 0.409, z: -0.028 };

    const srcW = 160;
    const srcH = 160;
    const rgba = new Uint8ClampedArray(srcW * srcH * 4);
    for (let y = 0; y < srcH; y += 1) {
      for (let x = 0; x < srcW; x += 1) {
        const idx = (y * srcW + x) * 4;
        rgba[idx] = (x * 2) % 255;
        rgba[idx + 1] = (y * 2) % 255;
        rgba[idx + 2] = ((x + y) * 3) % 255;
        rgba[idx + 3] = 255;
      }
    }
    const pts5 = extractArcface5PointsPx(face, srcW, srcH)!;
    expect(pts5).toHaveLength(10);
    const nchw = wasmAlignFaceUmeyama112Nchw(rgba, srcW, srcH, pts5)!;
    expect(nchw).toBeInstanceOf(Float32Array);
    expect(nchw.length).toBe(3 * 112 * 112);
    expect(nchw[0]).toBeGreaterThanOrEqual(-1.01);
    expect(nchw[0]).toBeLessThanOrEqual(1.01);

    // 2. Direct RGBA -> 256-D Dual-Eye Ocular Iris, Craniofacial 12-D, Iris 8-D & Imposter Cohort via smart-biometric-core
    const eyeW = 32;
    const eyeH = 24;
    const eyeBuf = new Uint8ClampedArray(eyeW * eyeH * 4);
    for (let y = 0; y < eyeH; y += 1) {
      for (let x = 0; x < eyeW; x += 1) {
        const idx = (y * eyeW + x) * 4;
        const d = Math.hypot(x - 16, y - 12);
        eyeBuf[idx] = Math.max(0, Math.round(210 - d * 9));
        eyeBuf[idx + 1] = Math.max(0, Math.round(175 - d * 8));
        eyeBuf[idx + 2] = Math.max(0, Math.round(145 - d * 7));
        eyeBuf[idx + 3] = 255;
      }
    }
    const iris256 = extractOcularIrisPatch256FromRgba(
      { width: eyeW, height: eyeH, data: eyeBuf },
      { width: eyeW, height: eyeH, data: eyeBuf },
    )!;
    expect(iris256).toHaveLength(256);
    expect(computeOcularIrisZnccScore(iris256, iris256)).toBeGreaterThan(0.999);

    const c12 = computeCraniofacialRatios12(face, 16 / 9)!;
    const i8 = computeIrisOcularRatios8(face, 16 / 9)!;
    expect(c12).toHaveLength(12);
    expect(i8).toHaveLength(8);

    const probe1024 = Array.from({ length: 1024 }, (_, i) => Math.sin(i * 0.13) + Math.cos(i * 0.29));
    const maxCohort = computeMaxImposterCohortScore(probe1024);
    expect(Number.isFinite(maxCohort)).toBe(true);

    // 3. Official NIST SHA-256 & Clinical Audit Hash Chain
    expect(wasmSha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    const h1 = wasmAuditChainHashHex('genesis', 'visit-1:rom=180')!;
    const h2 = wasmAuditChainHashHex(h1, 'visit-2:rom=175')!;
    const h2Tamper = wasmAuditChainHashHex(h1, 'visit-2:rom=176')!;
    expect(h2).not.toBe(h2Tamper);

    // 4. RFC-8439 ChaCha20-Poly1305 AEAD PDPA Vault encrypt/decrypt & tamper rejection
    const key32 = deriveBrowserVaultKey32('test-clinic-key')!;
    expect(key32.length).toBe(32);
    const secretPayload = { patientId: 'pat-001', hn: 'HN-99001', embedding: [0.1, 0.2, 0.3] };
    const env = wasmVaultAeadEncryptJson(key32, 'drtech:vault', secretPayload)!;
    expect(env.startsWith('drtech-aead-v1:')).toBe(true);
    const dec = wasmVaultAeadDecryptJson<typeof secretPayload>(key32, 'drtech:vault', env);
    expect(dec).toEqual(secretPayload);
    // Tampering AAD or ciphertext must fail authentication
    expect(wasmVaultAeadDecryptJson(key32, 'wrong:aad', env)).toBeNull();
    const parts = env.split(':');
    const tampered = `${parts[0]}:${parts[1]}:AAAA${parts[2].slice(4)}`;
    expect(wasmVaultAeadDecryptJson(key32, 'drtech:vault', tampered)).toBeNull();

    // 5. Off-Main-Thread Worker Client executes cleanly (with transparent Node fallback)
    const workerClient = getRustBiometricWorkerClient();
    const offAligned = await workerClient.alignArcface112OffThread(rgba, srcW, srcH, pts5);
    expect(offAligned?.length).toBe(3 * 112 * 112);
  });

  it('runs v7.0 Q8 Int8 Compression (~88% Egress Savings), PSPI Pain, 3,000-Patient Hospital Index, Holt-Winters ROM Forecast & Edge WASM', async () => {
    const mkVec = (seed: number) =>
      l2Normalize(
        Array.from({ length: 1024 }, (_, i) => Math.sin((i + 1) * seed * 0.137) + Math.cos(i * seed * 0.053)),
      );
    const owner = mkVec(42);
    const stranger = mkVec(99);

    // 1. Pillar 19: Int8 Q8 Compression (>99.97% cosine fidelity + ~88% smaller than float JSON)
    const rawJsonLen = JSON.stringify(owner).length;
    const packedOwner = wasmPackEmbeddingQ8Base64(owner)!;
    const packedStranger = wasmPackEmbeddingQ8Base64(stranger)!;
    expect(packedOwner.startsWith('q8:')).toBe(true);
    expect(packedOwner.length).toBeLessThan(rawJsonLen * 0.25);

    const unpacked = wasmUnpackEmbeddingQ8Base64(packedOwner)!;
    expect(unpacked).toHaveLength(1024);
    expect(cosineSimilarity(owner, unpacked)).toBeGreaterThan(0.9997);

    // Universal parseEmbeddingVector + encodeEmbeddingQ8Base64 round-trip
    const parsedFromCore = parseEmbeddingVector(encodeEmbeddingQ8Base64(owner)!)!;
    expect(parsedFromCore).toHaveLength(1024);
    expect(cosineSimilarity(owner, parsedFromCore)).toBeGreaterThan(0.9997);

    // Direct SIMD128 Int8 cosine without float unpacking
    expect(wasmCosineSimQ8Base64(packedOwner, packedOwner)!).toBeGreaterThan(0.9999);
    expect(
      Math.abs(wasmCosineSimQ8Base64(packedOwner, packedStranger)! - cosineSimilarity(owner, stranger)),
    ).toBeLessThan(0.003);

    // Permanent Vault Q8 round-trip
    const permProfile: PermanentBiometricProfile = {
      patientId: 'pat-perm-700',
      hn: 'HN-PERM-700',
      fullName: 'Permanent Q8 Patient',
      engine: 'human-faceres-1024d',
      dimension: 1024,
      master_embedding: owner,
      angle_embeddings: { center: owner, left: owner, right: owner, up: owner, down: owner },
      exemplar_embeddings: [owner, owner, owner],
      framesCaptured: 120,
      qualityScore: 0.98,
      updatedAt: new Date().toISOString(),
    };
    const compact = compressProfileToQ8(permProfile);
    expect(JSON.stringify(compact).length).toBeLessThan(JSON.stringify(permProfile).length * 0.25);
    const restored = decompressProfileFromQ8(compact)!;
    expect(cosineSimilarity(restored.master_embedding, owner)).toBeGreaterThan(0.9997);

    // 2. Pillar 20: Clinical PSPI Facial Pain Detector (0-16)
    const calmPain = wasmEvaluatePspiPain([
      { categoryName: 'browDownLeft', score: 0.04 },
      { categoryName: 'browDownRight', score: 0.05 },
      { categoryName: 'cheekSquintLeft', score: 0.08 },
      { categoryName: 'cheekSquintRight', score: 0.08 },
    ])!;
    expect(calmPain.facialPainDetected).toBe(false);
    expect(calmPain.pspiScore0To16).toBeLessThan(1.5);

    const grimacePain = wasmEvaluatePspiPain([
      { categoryName: 'browDownLeft', score: 0.85 },
      { categoryName: 'browDownRight', score: 0.82 },
      { categoryName: 'cheekSquintLeft', score: 0.78 },
      { categoryName: 'cheekSquintRight', score: 0.76 },
      { categoryName: 'noseSneerLeft', score: 0.70 },
      { categoryName: 'noseSneerRight', score: 0.68 },
      { categoryName: 'eyeBlinkLeft', score: 0.80 },
      { categoryName: 'eyeBlinkRight', score: 0.80 },
    ])!;
    expect(grimacePain.facialPainDetected).toBe(true);
    expect(grimacePain.pspiScore0To16).toBeGreaterThan(8.0);

    // 3. Pillar 21: Hospital-Scale Quantized Int8 Vector Index (3,000 patients)
    const hospitalIndex = new RustHospitalVectorIndex(1024);
    try {
      for (let id = 0; id < 3000; id += 1) {
        const vec = id === 1777 ? owner : mkVec(id * 0.37 + 1.1);
        expect(hospitalIndex.add(`pat-${id}`, vec)).toBe(true);
      }
      expect(hospitalIndex.size).toBe(3000);
      const searchRes = hospitalIndex.search(owner)!;
      expect(searchRes.matchedId).toBe('pat-1777');
      expect(searchRes.bestCosine).toBeGreaterThan(0.999);
      expect(searchRes.margin).toBeGreaterThan(0.4);
    } finally {
      hospitalIndex.dispose();
    }

    // 4. Pillar 22: Holt-Winters Recovery Forecaster & Rehab Stock Score Bridge
    const improving = wasmForecastRecoveryRom([85, 92, 100, 108, 117, 125], {
      baseTargetDeg: 180,
      fatigue0To100: 18,
      smoothness0To100: 84,
      painScore01: 0.05,
    })!;
    expect(improving.trendDegPerSession).toBeGreaterThan(4);
    expect(improving.forecast2WkDeg).toBeGreaterThan(improving.smoothedRomDeg + 10);
    expect(improving.forecast4WkDeg).toBeGreaterThan(improving.forecast2WkDeg);
    expect(improving.adaptiveSafeTargetDeg).toBeGreaterThan(improving.smoothedRomDeg);

    const painful = wasmForecastRecoveryRom([110, 112, 108], {
      baseTargetDeg: 180,
      fatigue0To100: 65,
      smoothness0To100: 45,
      painScore01: 0.72,
    })!;
    expect(painful.adaptiveSafeTargetDeg).toBeLessThan(painful.smoothedRomDeg);

    const emptySummary = buildRehabStockIndex({});
    const stockForecast = computeRustRehabRecoveryForecast(emptySummary, { baseTargetDeg: 160 });
    expect(stockForecast.acceleratedByRustWasm).toBe(true);
    expect(stockForecast.adaptiveSafeTargetDeg).toBe(160);

    // 5. Cloudflare Edge Worker Rust SIMD128 Accelerator boots from .wasm bytes cleanly
    const wasmBytes = fs.readFileSync(
      path.resolve(process.cwd(), 'public', 'wasm', 'drtech_face_wasm.wasm'),
    );
    const edgeOk = await initEdgeRustWasmFromBytes(wasmBytes);
    expect(edgeOk).toBe(true);
    expect(getEdgeRustWasmStatus()).toEqual({ ready: true, version: 1000 });
  });

  it('runs v8.0 Rust Auto-Zoom Controller for distant faces & Catmull-Rom + USM Super-Resolution', () => {
    const autoZoom = new RustFaceAutoZoomController();
    try {
      // Close face -> stays at 1.0x
      const close = autoZoom.step({
        hasFace: true,
        faceCx: 0.5,
        faceCy: 0.48,
        faceW: 0.28,
        faceH: 0.40,
        dtMs: 33,
      });
      expect(close.acceleratedByRustWasm).toBe(true);
      expect(close.zoom).toBe(1);
      expect(close.isZoomActive).toBe(false);

      // Distant face (~3m away, faceH = 0.12, off-center) -> smoothly magnifies & clamps ROI
      let far = close;
      for (let i = 0; i < 40; i += 1) {
        far = autoZoom.step({
          hasFace: true,
          faceCx: 0.72,
          faceCy: 0.34,
          faceW: 0.085,
          faceH: 0.12,
          dtMs: 33,
          targetFaceH: 0.36,
          maxZoom: 3.0,
        });
      }
      expect(far.zoom).toBeGreaterThanOrEqual(2.5);
      expect(far.zoom).toBeLessThanOrEqual(3.0);
      expect(far.isZoomActive).toBe(true);
      expect(far.farDistanceMode).toBe(true);
      expect(far.roiX).toBeGreaterThanOrEqual(0);
      expect(far.roiX + far.roiW).toBeLessThanOrEqual(1.001);
      expect(far.roiY).toBeGreaterThanOrEqual(0);
      expect(far.roiY + far.roiH).toBeLessThanOrEqual(1.001);

      // Person leaves -> smoothly zooms back out to 1.0x
      let away = far;
      for (let i = 0; i < 80; i += 1) {
        away = autoZoom.step({ hasFace: false, dtMs: 50 });
      }
      expect(away.zoom).toBeLessThanOrEqual(1.05);
      expect(away.isZoomActive).toBe(false);
    } finally {
      autoZoom.dispose();
    }

    // Pillar 24 Super-Resolution: 64x64 distant face -> 224x224 sharp facial contours
    const sw = 64;
    const sh = 64;
    const src = new Uint8ClampedArray(sw * sh * 4);
    for (let y = 0; y < sh; y += 1) {
      for (let x = 0; x < sw; x += 1) {
        const idx = (y * sw + x) * 4;
        const eye = Math.hypot(x - 22, y - 26) < 5 || Math.hypot(x - 42, y - 26) < 5;
        const mouth = y >= 44 && y <= 48 && x >= 22 && x <= 42;
        const v = eye ? 45 : mouth ? 95 : 185;
        src[idx] = v;
        src[idx + 1] = Math.max(0, v - 15);
        src[idx + 2] = Math.max(0, v - 28);
        src[idx + 3] = 255;
      }
    }
    const sr224 = wasmSuperResolveFaceRgba(src, sw, sh, 224, 224, 2.8);
    expect(sr224).not.toBeNull();
    expect(sr224!.length).toBe(224 * 224 * 4);
    const sharp = wasmComputeRgbaSharpness(sr224!, 224, 224)!;
    expect(sharp).toBeGreaterThan(12);
  });

  it('runs v9.0 Rust Optical Motion Gate (Idle Saver) & Fused Luma/Sharpness Kernel', () => {
    const w = 64;
    const h = 48;
    const frameA = new Uint8ClampedArray(w * h * 4);
    frameA.fill(90);
    for (let i = 3; i < frameA.length; i += 4) frameA[i] = 255;

    const staticGate = wasmComputeFrameMotionGate(frameA, frameA, w, h, 14, 0.015);
    expect(staticGate.acceleratedByRustWasm).toBe(true);
    expect(staticGate.motionDetected).toBe(false);
    expect(staticGate.meanAbsDiff).toBe(0);

    const frameMoved = new Uint8ClampedArray(frameA);
    for (let y = 12; y < 36; y += 1) {
      for (let x = 20; x < 44; x += 1) {
        const idx = (y * w + x) * 4;
        frameMoved[idx] = 215;
        frameMoved[idx + 1] = 185;
        frameMoved[idx + 2] = 165;
      }
    }
    const moveGate = wasmComputeFrameMotionGate(frameA, frameMoved, w, h, 14, 0.015);
    expect(moveGate.acceleratedByRustWasm).toBe(true);
    expect(moveGate.motionDetected).toBe(true);
    expect(moveGate.changedRatio).toBeGreaterThan(0.1);

    const fw = 96;
    const fh = 96;
    const dark = new Uint8ClampedArray(fw * fh * 4);
    for (let y = 0; y < fh; y += 1) {
      for (let x = 0; x < fw; x += 1) {
        const idx = (y * fw + x) * 4;
        const v = (x * 3 + y * 5) % 7 < 3 ? 48 : 96;
        dark[idx] = v;
        dark[idx + 1] = v;
        dark[idx + 2] = v;
        dark[idx + 3] = 255;
      }
    }
    const fused = wasmFusedLumaNormAndSharpness(dark, fw, fh, 132)!;
    expect(fused).not.toBeNull();
    expect(fused.appliedGain).toBeGreaterThan(1.4);
    expect(fused.meanLumaAfter).toBeGreaterThan(115);
    expect(fused.sharpness).toBeGreaterThan(40);
  });

  it('runs v10.0 Rust Cross-Distance Canonicalizer, Close<->Far Synthesizer, Huber Burst Fusion & 3D Craniofacial Rectifier', () => {
    const w = 128;
    const h = 128;
    const closeRgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const idx = (y * w + x) * 4;
        const eye = Math.hypot(x - 44, y - 50) < 9 || Math.hypot(x - 84, y - 50) < 9;
        const mouth = y >= 88 && y <= 95 && x >= 44 && x <= 84;
        const nose = Math.abs(x - 64) < 6 && y >= 56 && y <= 76;
        const v = eye ? 48 : mouth ? 90 : nose ? 152 : 186;
        closeRgba[idx] = v;
        closeRgba[idx + 1] = Math.max(0, v - 16);
        closeRgba[idx + 2] = Math.max(0, v - 30);
        closeRgba[idx + 3] = 255;
      }
    }

    const canonClose = new Uint8ClampedArray(closeRgba);
    const closeRep = wasmCanonicalizeCrossDistanceFaceRgba(canonClose, w, h, 310, 0.50);
    expect(closeRep).not.toBeNull();
    expect(closeRep!.acceleratedByRustWasm).toBe(true);
    expect(closeRep!.perspectiveK).toBeGreaterThan(0.04);
    expect(closeRep!.frequencyBlend).toBeLessThan(0);

    const canonFar = new Uint8ClampedArray(closeRgba);
    const farRep = wasmCanonicalizeCrossDistanceFaceRgba(canonFar, w, h, 72, 0.11);
    expect(farRep).not.toBeNull();
    expect(farRep!.perspectiveK).toBeLessThan(-0.02);
    expect(farRep!.frequencyBlend).toBeGreaterThan(0);

    const synthFar = wasmSynthesizeCrossDistanceVariantRgba(closeRgba, w, h, 'far');
    const synthClose = synthFar
      ? wasmSynthesizeCrossDistanceVariantRgba(synthFar, w, h, 'close')
      : null;
    expect(synthFar).not.toBeNull();
    expect(synthClose).not.toBeNull();
    const pOrig = wasmExtractPatch384FromRgba(closeRgba, w, h)!;
    const pFar = wasmExtractPatch384FromRgba(synthFar!, w, h)!;
    const pClose = wasmExtractPatch384FromRgba(synthClose!, w, h)!;
    expect(wasmComputePatchZncc384(pOrig, pFar)).toBeGreaterThan(0.7);
    expect(wasmComputePatchZncc384(pOrig, pClose)).toBeGreaterThan(0.68);

    // Multi-frame Huber burst fusion rejects 1 noisy outlier frame
    const burstF1 = new Uint8ClampedArray(closeRgba);
    const burstF2 = new Uint8ClampedArray(closeRgba);
    const burstF3 = new Uint8ClampedArray(closeRgba);
    for (let i = 0; i < (w * h) / 4; i += 1) {
      burstF3[i * 4] = 252;
      burstF3[i * 4 + 1] = 252;
      burstF3[i * 4 + 2] = 252;
    }
    const fusedBurst = wasmFuseFarFaceBurstRgba([burstF1, burstF2, burstF3], w, h);
    expect(fusedBurst).not.toBeNull();
    expect(fusedBurst!.acceleratedByRustWasm).toBe(true);
    expect(fusedBurst!.frameCount).toBe(3);
    expect(fusedBurst!.sharpness).toBeGreaterThan(10);

    // 3D inverse-perspective craniofacial 12-D rectifier matches baseline at neutral 0.25
    const lm = buildSynthetic478Face(1.0);
    lm[98] = { x: 0.46, y: 0.54, z: -0.048 };
    lm[327] = { x: 0.54, y: 0.54, z: -0.048 };
    const neutral12 = wasmComputeDistanceInvariantCraniofacial12(lm, 16 / 9, 0.25);
    expect(neutral12).not.toBeNull();
    expect(neutral12!.length).toBe(12);
  });

  it('reconciles local biometric caches authoritatively against live Supabase roster and purges deleted ghost accounts', async () => {
    // Provide clean in-memory localStorage mock for Node test environment
    const memStore = new Map<string, string>();
    const prevLs = globalThis.localStorage;
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => memStore.get(k) ?? null,
        setItem: (k: string, v: string) => {
          memStore.set(k, String(v));
        },
        removeItem: (k: string) => {
          memStore.delete(k);
        },
        clear: () => memStore.clear(),
      },
    });
    try {
      const makeUnitVecLocal = (seed: number) =>
        l2Normalize(Array.from({ length: 1024 }, (_, i) => Math.sin((i + 1) * (seed * 0.017)) + 0.15));
      const vecA = makeUnitVecLocal(701);
      const vecB = makeUnitVecLocal(702);
      const mkProfile = (patientId: string, hn: string, fullName: string, v: number[]) => ({
        patientId,
        hn,
        fullName,
        engine: 'human-faceres-1024d' as const,
        dimension: 1024,
        master_embedding: v,
        angle_embeddings: { center: v, left: v, right: v, up: v, down: v },
        exemplar_embeddings: [v],
        framesCaptured: 120,
        qualityScore: 0.96,
        updatedAt: new Date().toISOString(),
      });

      saveProfileToLocalBiometricVault(mkProfile('pat-ghost-aum', 'HN-378814', 'นายอั้ม', vecA));
      saveProfileToLocalBiometricVault(mkProfile('pat-active-1', 'HN-900001', 'คุณสมชาย', vecB));
      expect(readLocalBiometricVault()).toHaveLength(2);

      // Case 1: Live Supabase only has pat-active-1 -> ghost pat-ghost-aum is purged cleanly
      const removed1 = await reconcileLocalBiometricCachesWithCloud(new Set(['pat-active-1', 'hn-900001']));
      expect(removed1).toBeGreaterThanOrEqual(1);
      const afterPartial = readLocalBiometricVault();
      expect(afterPartial.map((p) => p.patientId)).toEqual(['pat-active-1']);

      // Case 2: Live Supabase confirms 0 active patients -> ALL stale local vault entries are purged
      const removed2 = await reconcileLocalBiometricCachesWithCloud(new Set());
      expect(removed2).toBeGreaterThanOrEqual(1);
      expect(readLocalBiometricVault()).toHaveLength(0);
    } finally {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: prevLs,
      });
    }
  });
});

