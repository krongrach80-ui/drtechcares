/**
 * InsightFace ArcFace ResNet-50 (`w600k_r50.onnx`) Engine powered by Rust WASM v6.0
 *
 * Uses `wasmAlignFaceUmeyama112Nchw` (SIMD128 Umeyama 5-point canonical similarity warp
 * to `112x112` NCHW `[-1..1]`) + `onnxruntime-web` (`ort-wasm-simd-threaded`) to produce
 * L2-normalized 512-D ArcFace identity embeddings from live webcam frames.
 *
 * Gracefully degrades (returns `null`) in environments without ONNX Runtime / model file
 * so UX/UI and existing 1024-D Human FaceRes pipelines are never blocked.
 */

import type { FaceLandmark3D } from './appleFaceIdEngine';
import { initRustBiometricsWasm, wasmAlignFaceUmeyama112Nchw } from './rustBiometricsWasm';

const DEFAULT_ARCFACE_MODEL_URL = '/models/w600k_r50.onnx';
const ARCFACE_DIM = 512;

interface OrtLikeTensor {
  data: Float32Array | ArrayLike<number>;
  dims: readonly number[];
  dispose?(): void;
}

interface OrtLikeSession {
  inputNames: readonly string[];
  outputNames: readonly string[];
  run(feeds: Record<string, unknown>): Promise<Record<string, OrtLikeTensor>>;
}

interface OrtLikeModule {
  env?: { wasm?: { wasmPaths?: string; numThreads?: number } };
  InferenceSession: {
    create(url: string, options?: Record<string, unknown>): Promise<OrtLikeSession>;
  };
  Tensor: new (type: string, data: Float32Array, dims: readonly number[]) => OrtLikeTensor;
}

let cachedOrt: OrtLikeModule | null = null;
let cachedSession: OrtLikeSession | null = null;
let loadPromise: Promise<boolean> | null = null;
let runQueue: Promise<unknown> = Promise.resolve();
let reusableCanvas: HTMLCanvasElement | null = null;
let reusableCtx: CanvasRenderingContext2D | null = null;

/**
 * Extracts canonical 5-point ArcFace source coordinates in pixels from MediaPipe 468/478 landmarks:
 * `[left_eye, right_eye, nose_tip, mouth_left, mouth_right]`.
 */
export function extractArcface5PointsPx(
  landmarks3D: readonly FaceLandmark3D[],
  imageWidth: number,
  imageHeight: number,
): number[] | null {
  if (!landmarks3D || landmarks3D.length < 455 || imageWidth < 16 || imageHeight < 16) {
    return null;
  }
  const avg = (aIdx: number, bIdx: number) => {
    const a = landmarks3D[aIdx];
    const b = landmarks3D[bIdx];
    if (!a || !b) return null;
    return { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
  };
  const leftEye = landmarks3D[468] ?? avg(33, 133);
  const rightEye = landmarks3D[473] ?? avg(362, 263);
  const noseTip = landmarks3D[1];
  const mouthLeft = landmarks3D[61];
  const mouthRight = landmarks3D[291];
  if (!leftEye || !rightEye || !noseTip || !mouthLeft || !mouthRight) return null;

  return [
    leftEye.x * imageWidth,
    leftEye.y * imageHeight,
    rightEye.x * imageWidth,
    rightEye.y * imageHeight,
    noseTip.x * imageWidth,
    noseTip.y * imageHeight,
    mouthLeft.x * imageWidth,
    mouthLeft.y * imageHeight,
    mouthRight.x * imageWidth,
    mouthRight.y * imageHeight,
  ];
}

function l2Normalize512(raw: ArrayLike<number>): number[] | null {
  if (raw.length < ARCFACE_DIM) return null;
  let sumSq = 0;
  for (let i = 0; i < ARCFACE_DIM; i += 1) {
    const v = Number(raw[i]);
    if (!Number.isFinite(v)) return null;
    sumSq += v * v;
  }
  const norm = Math.sqrt(sumSq);
  if (norm < 1e-8) return null;
  const out = new Array<number>(ARCFACE_DIM);
  for (let i = 0; i < ARCFACE_DIM; i += 1) {
    out[i] = Number((Number(raw[i]) / norm).toFixed(6));
  }
  return out;
}

/**
 * Preloads the ArcFace ResNet-50 ONNX session (`/models/w600k_r50.onnx`) + Rust WASM v6.0 aligner.
 */
export async function initArcfaceOnnxEngine(
  modelUrl = DEFAULT_ARCFACE_MODEL_URL,
): Promise<boolean> {
  if (cachedSession) return true;
  if (typeof window === 'undefined') return false;
  if (!loadPromise) {
    loadPromise = (async () => {
      try {
        await initRustBiometricsWasm();
        const ort = (await import('onnxruntime-web')) as unknown as OrtLikeModule;
        if (!ort?.InferenceSession) return false;
        const envMeta = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
        const resolvedUrl = (envMeta?.VITE_ARCFACE_MODEL_URL || modelUrl).trim() || DEFAULT_ARCFACE_MODEL_URL;
        if (ort.env?.wasm) {
          if (envMeta?.VITE_ORT_WASM_PATHS) {
            ort.env.wasm.wasmPaths = envMeta.VITE_ORT_WASM_PATHS;
          }
          // Cap ONNX WASM threads to <= 2 so multi-core PCs never spawn 8-16 worker heaps (saves 400-700 MB RAM)
          const hwCores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 2 : 2;
          ort.env.wasm.numThreads = Math.min(2, Math.max(1, Math.floor(hwCores / 4)));
        }
        const session = await ort.InferenceSession.create(resolvedUrl, {
          executionProviders: ['wasm'],
          graphOptimizationLevel: 'all',
        });
        cachedOrt = ort;
        cachedSession = session;
        return true;
      } catch {
        return false;
      }
    })().then((ok) => {
      if (!ok) {
        loadPromise = null;
      }
      return ok;
    });
  }
  return loadPromise;
}

export function isArcfaceOnnxReady(): boolean {
  return cachedSession !== null;
}

/**
 * Aligns an RGBA frame using Rust WASM v6.0 Umeyama 5-point warp (`112x112` NCHW)
 * and runs InsightFace ArcFace ResNet-50 to extract a 512-D L2-normalized embedding.
 */
export async function extractArcface512FromRgba(
  rgba: ArrayLike<number>,
  width: number,
  height: number,
  landmarks3D: readonly FaceLandmark3D[],
): Promise<number[] | null> {
  const pts5 = extractArcface5PointsPx(landmarks3D, width, height);
  if (!pts5) return null;
  const alignedNchw = wasmAlignFaceUmeyama112Nchw(rgba, width, height, pts5);
  if (!alignedNchw || !cachedSession || !cachedOrt) return null;

  const session = cachedSession;
  const ort = cachedOrt;
  const runInference = async (): Promise<number[] | null> => {
    let inputTensor: OrtLikeTensor | null = null;
    let outputs: Record<string, OrtLikeTensor> | null = null;
    try {
      const inputName = session.inputNames[0] ?? 'input.1';
      inputTensor = new ort.Tensor('float32', alignedNchw, [1, 3, 112, 112]);
      outputs = await session.run({ [inputName]: inputTensor });
      const outName = session.outputNames[0] ?? Object.keys(outputs)[0];
      const outTensor = outName ? outputs[outName] : undefined;
      if (!outTensor?.data) return null;
      return l2Normalize512(outTensor.data);
    } catch {
      return null;
    } finally {
      try {
        inputTensor?.dispose?.();
      } catch {
        // Ignore tensor disposal error
      }
      if (outputs) {
        for (const outTensor of Object.values(outputs)) {
          try {
            outTensor?.dispose?.();
          } catch {
            // Ignore tensor disposal error
          }
        }
      }
    }
  };

  // Serialize ONNX session execution so concurrent frames never crash with "Session already started".
  const queued = runQueue.then(runInference, runInference);
  runQueue = queued.then(
    () => undefined,
    () => undefined,
  );
  return queued;
}

/**
 * Convenience wrapper extracting a 512-D ArcFace embedding directly from a live HTMLVideoElement.
 */
export async function extractArcface512FromVideo(
  video: HTMLVideoElement,
  landmarks3D: readonly FaceLandmark3D[],
): Promise<number[] | null> {
  if (!cachedSession || typeof document === 'undefined' || video.readyState < 2) return null;
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (vw < 32 || vh < 32) return null;

  // Downscale gently to <= 320px wide for sub-millisecond readback while preserving 112x112 face detail
  const scale = vw > 320 ? 320 / vw : 1;
  const tw = Math.max(32, Math.round(vw * scale));
  const th = Math.max(32, Math.round(vh * scale));
  if (!reusableCanvas) {
    reusableCanvas = document.createElement('canvas');
    reusableCtx = reusableCanvas.getContext('2d', { willReadFrequently: true });
  }
  if (!reusableCtx) return null;
  if (reusableCanvas.width !== tw || reusableCanvas.height !== th) {
    reusableCanvas.width = tw;
    reusableCanvas.height = th;
  }
  try {
    reusableCtx.drawImage(video, 0, 0, tw, th);
    const img = reusableCtx.getImageData(0, 0, tw, th);
    return await extractArcface512FromRgba(img.data, tw, th, landmarks3D);
  } catch {
    return null;
  }
}

