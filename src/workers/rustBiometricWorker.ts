/**
 * Dedicated Off-Main-Thread Rust WebAssembly Biometric Worker (`drtech_face_wasm.wasm` v6.0 SIMD128)
 *
 * Runs heavy pixel & vector math (Backlight CLAHE/Retinex, 384-D Patch, 256-D Ocular Iris,
 * Umeyama 112x112 ArcFace Alignment, 1:N Gallery Matching, rPPG Heartbeat DFT, SHA-256 Audit Chain)
 * completely off the browser UI thread with Zero-Copy `Transferable ArrayBuffer` messaging.
 */

import {
  initRustBiometricsWasm,
  wasmAlignFaceUmeyama112Nchw,
  wasmAnalyzeRppgHeartbeat,
  wasmAuditChainHashHex,
  wasmBatchMatch1ToN,
  wasmComputeRgbaSharpness,
  wasmEnhanceBacklightRgba,
  wasmExtractOcularIris256FromRgba,
  wasmExtractPatch384FromRgba,
  type RppgHeartbeatSample,
} from '../lib/rustBiometricsWasm';

export type BiometricWorkerRequest =
  | { id: number; op: 'init'; wasmUrl?: string }
  | {
      id: number;
      op: 'enhanceBacklight';
      buffer: ArrayBuffer;
      width: number;
      height: number;
      targetMean?: number;
      targetStd?: number;
    }
  | { id: number; op: 'computeSharpness'; buffer: ArrayBuffer; width: number; height: number }
  | { id: number; op: 'extractPatch384'; buffer: ArrayBuffer; width: number; height: number }
  | {
      id: number;
      op: 'extractOcularIris256';
      leftBuffer: ArrayBuffer;
      leftWidth: number;
      leftHeight: number;
      rightBuffer: ArrayBuffer;
      rightWidth: number;
      rightHeight: number;
    }
  | {
      id: number;
      op: 'alignArcface112';
      buffer: ArrayBuffer;
      width: number;
      height: number;
      pts5Px: number[];
    }
  | { id: number; op: 'batchMatch1ToN'; probe: number[]; gallery: number[][] }
  | { id: number; op: 'analyzeRppg'; samples: RppgHeartbeatSample[] }
  | { id: number; op: 'auditChainHash'; prevHashHex: string; payload: string };

export interface BiometricWorkerResponse {
  id: number;
  ok: boolean;
  result?: unknown;
  buffer?: ArrayBuffer;
  error?: string;
}

const workerScope = self as unknown as {
  onmessage: ((ev: MessageEvent<BiometricWorkerRequest>) => void) | null;
  postMessage: (msg: BiometricWorkerResponse, transfer?: Transferable[]) => void;
};

let readyPromise: Promise<boolean> | null = null;
function ensureReady(wasmUrl = '/wasm/drtech_face_wasm.wasm'): Promise<boolean> {
  if (!readyPromise) {
    readyPromise = initRustBiometricsWasm(wasmUrl)
      .then((ok) => {
        if (!ok) {
          readyPromise = null;
        }
        return ok;
      })
      .catch(() => {
        readyPromise = null;
        return false;
      });
  }
  return readyPromise;
}

workerScope.onmessage = async (ev: MessageEvent<BiometricWorkerRequest>) => {
  const msg = ev.data;
  try {
    if (msg.op === 'init') {
      const ok = await ensureReady(msg.wasmUrl);
      workerScope.postMessage({ id: msg.id, ok, result: ok });
      return;
    }

    const ok = await ensureReady();
    if (!ok) {
      workerScope.postMessage({ id: msg.id, ok: false, error: 'WASM_NOT_READY' });
      return;
    }

    switch (msg.op) {
      case 'enhanceBacklight': {
        const rgba = new Uint8ClampedArray(msg.buffer);
        const mean = wasmEnhanceBacklightRgba(
          rgba,
          msg.width,
          msg.height,
          msg.targetMean ?? 128,
          msg.targetStd ?? 42,
        );
        workerScope.postMessage(
          { id: msg.id, ok: mean !== null, result: mean, buffer: rgba.buffer },
          [rgba.buffer],
        );
        return;
      }
      case 'computeSharpness': {
        const rgba = new Uint8ClampedArray(msg.buffer);
        const sharpness = wasmComputeRgbaSharpness(rgba, msg.width, msg.height);
        workerScope.postMessage({ id: msg.id, ok: sharpness !== null, result: sharpness });
        return;
      }
      case 'extractPatch384': {
        const rgba = new Uint8ClampedArray(msg.buffer);
        const patch = wasmExtractPatch384FromRgba(rgba, msg.width, msg.height);
        workerScope.postMessage({ id: msg.id, ok: patch !== undefined, result: patch ?? null });
        return;
      }
      case 'extractOcularIris256': {
        const iris = wasmExtractOcularIris256FromRgba(
          { width: msg.leftWidth, height: msg.leftHeight, data: new Uint8ClampedArray(msg.leftBuffer) },
          { width: msg.rightWidth, height: msg.rightHeight, data: new Uint8ClampedArray(msg.rightBuffer) },
        );
        workerScope.postMessage({ id: msg.id, ok: iris !== undefined, result: iris ?? null });
        return;
      }
      case 'alignArcface112': {
        const rgba = new Uint8ClampedArray(msg.buffer);
        const aligned = wasmAlignFaceUmeyama112Nchw(rgba, msg.width, msg.height, msg.pts5Px);
        if (aligned) {
          const ab: ArrayBuffer =
            aligned.buffer instanceof ArrayBuffer
              ? aligned.buffer
              : new Float32Array(aligned).buffer;
          workerScope.postMessage({ id: msg.id, ok: true, buffer: ab }, [ab]);
        } else {
          workerScope.postMessage({ id: msg.id, ok: false, result: null });
        }
        return;
      }
      case 'batchMatch1ToN': {
        const match = wasmBatchMatch1ToN(msg.probe, msg.gallery);
        workerScope.postMessage({ id: msg.id, ok: match !== null, result: match });
        return;
      }
      case 'analyzeRppg': {
        const rep = wasmAnalyzeRppgHeartbeat(msg.samples);
        workerScope.postMessage({ id: msg.id, ok: rep !== null, result: rep });
        return;
      }
      case 'auditChainHash': {
        const hash = wasmAuditChainHashHex(msg.prevHashHex, msg.payload);
        workerScope.postMessage({ id: msg.id, ok: hash !== null, result: hash });
        return;
      }
    }
  } catch (err) {
    workerScope.postMessage({
      id: msg.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};

