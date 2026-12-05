/**
 * Unified Rust SIMD128 Turbo Runtime (`drtech-clinical-wasm` + `drtech-face-wasm` + `drtech-pose-wasm`)
 *
 * Preloads all 3 compiled Rust SIMD128 WebAssembly binaries in parallel (~250 KB total)
 * and optionally wakes the dedicated Off-Main-Thread Rust Biometric Web Worker without
 * ever blocking initial React paint.
 */

import {
  getRustPoseWasmVersion,
  initRustPoseWasm,
  isRustPoseWasmReady,
} from '@drtechcares/pose-engine';
import {
  getRustBiometricsEngineVersion,
  initRustBiometricsWasm,
  isRustBiometricsWasmReady,
} from './rustBiometricsWasm';
import {
  getRustClinicalTelemetry,
  getRustClinicalWasmVersion,
  initRustClinicalWasm,
  isRustClinicalWasmReady,
} from './rustClinicalWasm';
import { getRustBiometricWorkerClient } from './rustBiometricWorkerClient';

export interface RustTurboStatusSnapshot {
  clinicalReady: boolean;
  clinicalVersion: number;
  faceReady: boolean;
  faceVersion: number;
  poseReady: boolean;
  poseVersion: number;
  workerReady: boolean;
  loadedEngines: number;
  totalEngines: number;
  bootMs: number;
  clinicalCalls: number;
  clinicalAvgUs: number;
}

type Listener = (snapshot: RustTurboStatusSnapshot) => void;

const listeners = new Set<Listener>();
let bootPromise: Promise<RustTurboStatusSnapshot> | null = null;
let bootDurationMs = 0;
let workerReadyFlag = false;

export function getRustTurboSnapshot(): RustTurboStatusSnapshot {
  const clinicalReady = isRustClinicalWasmReady();
  const faceReady = isRustBiometricsWasmReady();
  const poseReady = isRustPoseWasmReady();
  const clinicalStats = getRustClinicalTelemetry();
  const loadedEngines =
    (clinicalReady ? 1 : 0) + (faceReady ? 1 : 0) + (poseReady ? 1 : 0);
  return {
    clinicalReady,
    clinicalVersion: getRustClinicalWasmVersion(),
    faceReady,
    faceVersion: getRustBiometricsEngineVersion(),
    poseReady,
    poseVersion: getRustPoseWasmVersion(),
    workerReady: workerReadyFlag,
    loadedEngines,
    totalEngines: 3,
    bootMs: bootDurationMs,
    clinicalCalls: clinicalStats.totalCalls,
    clinicalAvgUs: clinicalStats.avgCallUs,
  };
}

function notifyListeners(): void {
  const snap = getRustTurboSnapshot();
  for (const fn of listeners) {
    try {
      fn(snap);
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function subscribeRustTurbo(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Boots all 3 Rust SIMD128 WASM engines concurrently via streaming compilation.
 * Safe to invoke multiple times; shares a single in-flight Promise.
 */
export function initRustTurboRuntime(options?: {
  warmWorker?: boolean;
}): Promise<RustTurboStatusSnapshot> {
  if (typeof window === 'undefined') {
    return Promise.resolve(getRustTurboSnapshot());
  }
  if (bootPromise) return bootPromise;

  const startMs =
    typeof performance !== 'undefined' ? performance.now() : Date.now();

  bootPromise = Promise.allSettled([
    initRustClinicalWasm(),
    initRustBiometricsWasm(),
    initRustPoseWasm(),
  ])
    .then(async () => {
      const endMs =
        typeof performance !== 'undefined' ? performance.now() : Date.now();
      bootDurationMs = Math.max(1, Math.round(endMs - startMs));
      notifyListeners();

      // Lazy-spawn the biometric worker on first *OffThread call instead of eagerly spawning
      // on idle boot; warm only when explicitly requested via `options.warmWorker === true`.
      if (options?.warmWorker === true && typeof Worker !== 'undefined') {
        try {
          const workerClient = getRustBiometricWorkerClient();
          workerReadyFlag = await workerClient.warmup();
          notifyListeners();
        } catch {
          workerReadyFlag = false;
        }
      }
      const snap = getRustTurboSnapshot();
      if (snap.loadedEngines < snap.totalEngines) {
        bootPromise = null;
      }
      return snap;
    })
    .catch(() => {
      bootPromise = null;
      return getRustTurboSnapshot();
    });

  return bootPromise;
}
