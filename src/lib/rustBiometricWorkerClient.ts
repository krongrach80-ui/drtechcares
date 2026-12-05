/**
 * Zero-Copy Off-Main-Thread Rust WASM Biometric Worker Client
 *
 * Keeps the browser UI main thread at 0.0ms blocking during heavy pixel & 1:N vector operations.
 * Automatically falls back to synchronous main-thread Rust WASM when Web Workers are unavailable
 * (e.g., Node/Vitest or restricted Kiosk sandboxes).
 */

import {
  wasmAlignFaceUmeyama112Nchw,
  wasmAnalyzeRppgHeartbeat,
  wasmBatchMatch1ToN,
  wasmEnhanceBacklightRgba,
  wasmExtractOcularIris256FromRgba,
  wasmExtractPatch384FromRgba,
  type BatchGalleryMatchResult,
  type RppgHeartbeatReport,
  type RppgHeartbeatSample,
} from './rustBiometricsWasm';
import type { BiometricWorkerRequest, BiometricWorkerResponse } from '../workers/rustBiometricWorker';

const WORKER_CALL_TIMEOUT_MS = 15_000;

interface PendingCall {
  resolve: (res: BiometricWorkerResponse | null) => void;
  reject: (err: Error) => void;
  timerId: ReturnType<typeof globalThis.setTimeout>;
}

export class RustBiometricWorkerClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, PendingCall>();
  private failedToSpawn = false;
  private readonly callTimeoutMs: number;

  constructor(callTimeoutMs = WORKER_CALL_TIMEOUT_MS) {
    this.callTimeoutMs = Math.max(50, callTimeoutMs);
  }

  private rejectAllPending(reason: string): void {
    for (const [, p] of this.pending) {
      globalThis.clearTimeout(p.timerId);
      p.reject(new Error(reason));
    }
    this.pending.clear();
  }

  private ensureWorker(): Worker | null {
    if (this.worker) return this.worker;
    if (this.failedToSpawn || typeof Worker === 'undefined' || typeof window === 'undefined') {
      return null;
    }
    try {
      const w = new Worker(new URL('../workers/rustBiometricWorker.ts', import.meta.url), {
        type: 'module',
      });
      w.onmessage = (ev: MessageEvent<BiometricWorkerResponse>) => {
        const res = ev.data;
        if (!res || typeof res.id !== 'number') return;
        const p = this.pending.get(res.id);
        if (p) {
          this.pending.delete(res.id);
          globalThis.clearTimeout(p.timerId);
          p.resolve(res);
        }
      };
      w.onmessageerror = () => {
        this.rejectAllPending('worker_message_deserialization_error');
      };
      w.onerror = () => {
        this.failedToSpawn = true;
        this.dispose();
      };
      this.worker = w;
      return w;
    } catch {
      this.failedToSpawn = true;
      return null;
    }
  }

  private send(req: BiometricWorkerRequest, transfer: Transferable[] = []): Promise<BiometricWorkerResponse | null> {
    const w = this.ensureWorker();
    if (!w) return Promise.resolve(null);
    return new Promise((resolve) => {
      const timerId = globalThis.setTimeout(() => {
        const pendingEntry = this.pending.get(req.id);
        if (pendingEntry) {
          this.pending.delete(req.id);
          resolve(null);
        }
      }, this.callTimeoutMs);
      this.pending.set(req.id, {
        resolve,
        reject: () => resolve(null),
        timerId,
      });
      try {
        w.postMessage(req, transfer);
      } catch {
        this.pending.delete(req.id);
        globalThis.clearTimeout(timerId);
        resolve(null);
      }
    });
  }

  private call(req: BiometricWorkerRequest, transfer: Transferable[] = []): Promise<BiometricWorkerResponse | null> {
    return this.send(req, transfer);
  }

  async warmup(): Promise<boolean> {
    const id = this.nextId++;
    const res = await this.call({ id, op: 'init' });
    return Boolean(res?.ok);
  }

  async enhanceBacklightOffThread(
    rgba: Uint8ClampedArray,
    width: number,
    height: number,
    targetMean = 128,
    targetStd = 42,
  ): Promise<{ rgba: Uint8ClampedArray; postMean: number } | null> {
    const copy = new Uint8ClampedArray(rgba);
    const res = await this.call(
      {
        id: this.nextId++,
        op: 'enhanceBacklight',
        buffer: copy.buffer,
        width,
        height,
        targetMean,
        targetStd,
      },
      [copy.buffer],
    );
    if (res?.ok && res.buffer) {
      return { rgba: new Uint8ClampedArray(res.buffer), postMean: Number(res.result ?? targetMean) };
    }
    const localCopy = new Uint8ClampedArray(rgba);
    const mean = wasmEnhanceBacklightRgba(localCopy, width, height, targetMean, targetStd);
    return mean !== null ? { rgba: localCopy, postMean: mean } : null;
  }

  async extractPatch384OffThread(
    rgba: Uint8ClampedArray,
    width: number,
    height: number,
  ): Promise<number[] | null> {
    const copy = new Uint8ClampedArray(rgba);
    const res = await this.call(
      { id: this.nextId++, op: 'extractPatch384', buffer: copy.buffer, width, height },
      [copy.buffer],
    );
    if (res?.ok) return (res.result as number[] | null) ?? null;
    const direct = wasmExtractPatch384FromRgba(rgba, width, height);
    return direct ?? null;
  }

  async extractOcularIris256OffThread(
    leftEye: { width: number; height: number; data: Uint8ClampedArray },
    rightEye: { width: number; height: number; data: Uint8ClampedArray },
  ): Promise<number[] | null> {
    const lCopy = new Uint8ClampedArray(leftEye.data);
    const rCopy = new Uint8ClampedArray(rightEye.data);
    const res = await this.call(
      {
        id: this.nextId++,
        op: 'extractOcularIris256',
        leftBuffer: lCopy.buffer,
        leftWidth: leftEye.width,
        leftHeight: leftEye.height,
        rightBuffer: rCopy.buffer,
        rightWidth: rightEye.width,
        rightHeight: rightEye.height,
      },
      [lCopy.buffer, rCopy.buffer],
    );
    if (res?.ok) return (res.result as number[] | null) ?? null;
    const direct = wasmExtractOcularIris256FromRgba(leftEye, rightEye);
    return direct ?? null;
  }

  async alignArcface112OffThread(
    rgba: Uint8ClampedArray,
    width: number,
    height: number,
    pts5Px: readonly number[],
  ): Promise<Float32Array | null> {
    const copy = new Uint8ClampedArray(rgba);
    const res = await this.call(
      {
        id: this.nextId++,
        op: 'alignArcface112',
        buffer: copy.buffer,
        width,
        height,
        pts5Px: Array.from(pts5Px),
      },
      [copy.buffer],
    );
    if (res?.ok && res.buffer) return new Float32Array(res.buffer);
    return wasmAlignFaceUmeyama112Nchw(rgba, width, height, pts5Px);
  }

  async batchMatch1ToNOffThread(
    probe: readonly number[],
    gallery: readonly (readonly number[])[],
  ): Promise<BatchGalleryMatchResult | null> {
    const res = await this.call({
      id: this.nextId++,
      op: 'batchMatch1ToN',
      probe: Array.from(probe),
      gallery: gallery.map((v) => Array.from(v)),
    });
    if (res?.ok) return (res.result as BatchGalleryMatchResult | null) ?? null;
    return wasmBatchMatch1ToN(probe, gallery);
  }

  async analyzeRppgOffThread(
    samples: readonly RppgHeartbeatSample[],
  ): Promise<RppgHeartbeatReport | null> {
    const res = await this.call({
      id: this.nextId++,
      op: 'analyzeRppg',
      samples: [...samples],
    });
    if (res?.ok) return (res.result as RppgHeartbeatReport | null) ?? null;
    return wasmAnalyzeRppgHeartbeat(samples);
  }

  dispose(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.rejectAllPending('worker_disposed');
  }
}

let singletonClient: RustBiometricWorkerClient | null = null;

export function getRustBiometricWorkerClient(): RustBiometricWorkerClient {
  if (!singletonClient) {
    singletonClient = new RustBiometricWorkerClient();
  }
  return singletonClient;
}

