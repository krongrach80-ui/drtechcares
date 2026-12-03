/**
 * Cloudflare Workers Edge & Node.js Rust SIMD128 WASM Biometric Accelerator
 *
 * Instantiates `drtech_face_wasm.wasm` (v7.0 SIMD128) inside Cloudflare Workers
 * (via static ESM `WebAssembly.Module` import) or Node.js (via raw `.wasm` bytes)
 * and binds zero-copy scratch buffers into `@drtechcares/smart-biometric-core`.
 */

import { registerBiometricWasmAccelerator } from '@drtechcares/smart-biometric-core';

interface EdgeFaceWasmExports {
  memory: WebAssembly.Memory;
  engine_version(): number;
  alloc_f32(len: number): number;
  free_f32(ptr: number, len: number): void;
  alloc_u8(len: number): number;
  free_u8(ptr: number, len: number): void;
  zncc_patch_384_wasm(aPtr: number, bPtr: number): number;
  zncc_patch_grad_384_wasm(aPtr: number, bPtr: number): number;
  zncc_ocular_iris_256_wasm(aPtr: number, bPtr: number): number;
  compute_max_imposter_cohort_wasm?(
    probePtr: number,
    cohortPtr: number,
    count: number,
    dim: number,
  ): number;
  pack_embedding_q8_wasm?(vecPtr: number, dim: number, outBytesPtr: number): number;
  unpack_embedding_q8_wasm?(packedPtr: number, packedLen: number, outVecPtr: number): number;
  vector_index_create?(dim: number): number;
  vector_index_clear?(handle: number): void;
  vector_index_add_f32?(handle: number, externalId: number, vecPtr: number, dim: number): number;
  vector_index_search_topk_f32?(
    handle: number,
    probePtr: number,
    dim: number,
    topK: number,
    outIdsPtr: number,
    outScoresPtr: number,
  ): number;
  vector_index_len?(handle: number): number;
  vector_index_free?(handle: number): void;
}

interface EdgeWasmRuntime {
  exports: EdgeFaceWasmExports;
  version: number;
  vecAPtr: number;
  vecBPtr: number;
  topKIdsPtr: number;
  topKScoresPtr: number;
}

const MAX_EDGE_VEC_DIM = 2048;
const MAX_EDGE_TOPK = 64;

let edgeRuntime: EdgeWasmRuntime | null = null;

function u8ToB64(bytes: Uint8Array): string {
  if (typeof globalThis.btoa === 'function') {
    let bin = '';
    const chunk = 8192;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode(...bytes.subarray(i, Math.min(i + chunk, bytes.length)));
    }
    return globalThis.btoa(bin);
  }
  const Buf = (globalThis as unknown as { Buffer?: { from(b: Uint8Array): { toString(enc: string): string } } }).Buffer;
  return Buf ? Buf.from(bytes).toString('base64') : '';
}

function b64ToU8(b64: string): Uint8Array | null {
  try {
    if (typeof globalThis.atob === 'function') {
      const bin = globalThis.atob(b64);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) {
        out[i] = bin.charCodeAt(i);
      }
      return out;
    }
    const Buf = (globalThis as unknown as { Buffer?: { from(s: string, enc: string): Uint8Array } }).Buffer;
    if (Buf) {
      const b = Buf.from(b64, 'base64');
      return new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
    }
    return null;
  } catch {
    return null;
  }
}

function bindEdgeInstance(instance: WebAssembly.Instance): boolean {
  const exports = instance.exports as unknown as EdgeFaceWasmExports;
  if (!exports || !exports.memory || typeof exports.engine_version !== 'function') {
    return false;
  }
  const rt: EdgeWasmRuntime = {
    exports,
    version: exports.engine_version(),
    vecAPtr: exports.alloc_f32(MAX_EDGE_VEC_DIM),
    vecBPtr: exports.alloc_f32(MAX_EDGE_VEC_DIM),
    topKIdsPtr: exports.alloc_u8(MAX_EDGE_TOPK * 4),
    topKScoresPtr: exports.alloc_f32(MAX_EDGE_TOPK),
  };
  edgeRuntime = rt;

  registerBiometricWasmAccelerator({
    computePatchZncc384: (a, b) => {
      if (a.length !== 384 || b.length !== 384) return null;
      new Float32Array(rt.exports.memory.buffer, rt.vecAPtr, 384).set(a);
      new Float32Array(rt.exports.memory.buffer, rt.vecBPtr, 384).set(b);
      return Number(rt.exports.zncc_patch_384_wasm(rt.vecAPtr, rt.vecBPtr).toFixed(4));
    },
    computePatchGradZncc384: (a, b) => {
      if (a.length !== 384 || b.length !== 384) return undefined;
      new Float32Array(rt.exports.memory.buffer, rt.vecAPtr, 384).set(a);
      new Float32Array(rt.exports.memory.buffer, rt.vecBPtr, 384).set(b);
      const res = rt.exports.zncc_patch_grad_384_wasm(rt.vecAPtr, rt.vecBPtr);
      return Number.isFinite(res) ? Number(res.toFixed(4)) : null;
    },
    computeOcularIrisZncc256: (a, b) => {
      if (a.length !== 256 || b.length !== 256) return null;
      new Float32Array(rt.exports.memory.buffer, rt.vecAPtr, 256).set(a);
      new Float32Array(rt.exports.memory.buffer, rt.vecBPtr, 256).set(b);
      return Number(rt.exports.zncc_ocular_iris_256_wasm(rt.vecAPtr, rt.vecBPtr).toFixed(4));
    },
    computeMaxImposterCohort: (probe, cohort) => {
      const fn = rt.exports.compute_max_imposter_cohort_wasm;
      const dim = probe.length;
      const count = cohort.length;
      if (typeof fn !== 'function' || dim === 0 || count === 0 || dim > MAX_EDGE_VEC_DIM) {
        return null;
      }
      const total = count * dim;
      const cohPtr = rt.exports.alloc_f32(total);
      try {
        new Float32Array(rt.exports.memory.buffer, rt.vecAPtr, dim).set(probe);
        const view = new Float32Array(rt.exports.memory.buffer, cohPtr, total);
        for (let i = 0; i < count; i += 1) {
          if (cohort[i].length !== dim) return null;
          view.set(cohort[i], i * dim);
        }
        return fn(rt.vecAPtr, cohPtr, count, dim);
      } finally {
        rt.exports.free_f32(cohPtr, total);
      }
    },
    packEmbeddingQ8: (vec) => {
      const fn = rt.exports.pack_embedding_q8_wasm;
      const dim = vec.length;
      if (typeof fn !== 'function' || dim === 0 || dim > MAX_EDGE_VEC_DIM) return null;
      const outLen = dim + 8;
      const outPtr = rt.exports.alloc_u8(outLen);
      try {
        new Float32Array(rt.exports.memory.buffer, rt.vecAPtr, dim).set(vec);
        if (fn(rt.vecAPtr, dim, outPtr) !== outLen) return null;
        const packed = new Uint8Array(rt.exports.memory.buffer, outPtr, outLen).slice();
        const b64 = u8ToB64(packed);
        return b64 ? `q8:${b64}` : null;
      } finally {
        rt.exports.free_u8(outPtr, outLen);
      }
    },
    unpackEmbeddingQ8: (encoded) => {
      const fn = rt.exports.unpack_embedding_q8_wasm;
      if (typeof fn !== 'function' || !encoded.startsWith('q8:')) return null;
      const bytes = b64ToU8(encoded.slice(3));
      if (!bytes || bytes.length < 9) return null;
      const dim = bytes.length - 8;
      if (dim > MAX_EDGE_VEC_DIM) return null;
      const inPtr = rt.exports.alloc_u8(bytes.length);
      try {
        new Uint8Array(rt.exports.memory.buffer, inPtr, bytes.length).set(bytes);
        if (fn(inPtr, bytes.length, rt.vecAPtr) !== dim) return null;
        return Array.from(new Float32Array(rt.exports.memory.buffer, rt.vecAPtr, dim));
      } finally {
        rt.exports.free_u8(inPtr, bytes.length);
      }
    },
  });

  return true;
}

/**
 * Instantiates a pre-compiled `WebAssembly.Module` (Cloudflare Workers static `.wasm` import).
 * Safe to invoke on every Worker request: returns immediately once initialized in this isolate.
 */
export async function initEdgeRustWasmFromModule(
  wasmModule: WebAssembly.Module | null | undefined,
): Promise<boolean> {
  if (edgeRuntime) return true;
  if (!wasmModule || typeof WebAssembly === 'undefined') return false;
  try {
    const instance = await WebAssembly.instantiate(wasmModule, {});
    return bindEdgeInstance(instance);
  } catch {
    return false;
  }
}

/**
 * Instantiates compiled Rust WASM bytes (used in Node.js local API server and unit tests).
 */
export async function initEdgeRustWasmFromBytes(
  bytes: ArrayBuffer | Uint8Array | null | undefined,
): Promise<boolean> {
  if (edgeRuntime) return true;
  if (!bytes || typeof WebAssembly === 'undefined') return false;
  try {
    const ab: ArrayBuffer = bytes instanceof ArrayBuffer ? bytes : bytes.slice().buffer;
    const { instance } = await WebAssembly.instantiate(ab, {});
    return bindEdgeInstance(instance);
  } catch {
    return false;
  }
}

export function getEdgeRustWasmStatus(): { ready: boolean; version: number } {
  return {
    ready: edgeRuntime !== null,
    version: edgeRuntime?.version ?? 0,
  };
}

export function isEdgeRustTopKIndexSupported(): boolean {
  const rt = edgeRuntime;
  return Boolean(
    rt &&
      typeof rt.exports.vector_index_create === 'function' &&
      typeof rt.exports.vector_index_add_f32 === 'function' &&
      typeof rt.exports.vector_index_search_topk_f32 === 'function' &&
      typeof rt.exports.vector_index_free === 'function',
  );
}

export interface EdgeTopKSearchHit {
  externalId: number;
  cosine: number;
}

/**
 * Hospital-Scale (10,000 - 100,000+ patients) Cloudflare Worker / Node.js Rust WASM v11.0
 * Pillar 21 Quantized Int8 Top-K Vector Index (3-Table Multi-Probe LSH + Deduplicated SIMD Rerank).
 * Consumes ~1 KB RAM per indexed 1024-D vector and retrieves Top-16 distinct patients in < 1.5ms.
 */
export class EdgeRustTopKVectorIndex {
  private handle = 0;
  private readonly dim: number;
  private count = 0;

  constructor(dim = 1024) {
    this.dim = dim;
    const rt = edgeRuntime;
    if (rt && typeof rt.exports.vector_index_create === 'function') {
      this.handle = rt.exports.vector_index_create(dim);
    }
  }

  isReady(): boolean {
    return this.handle !== 0 && isEdgeRustTopKIndexSupported();
  }

  size(): number {
    return this.count;
  }

  clear(): void {
    const rt = edgeRuntime;
    this.count = 0;
    if (rt && this.handle !== 0 && typeof rt.exports.vector_index_clear === 'function') {
      rt.exports.vector_index_clear(this.handle);
    }
  }

  add(externalId: number, vec: readonly number[]): boolean {
    const rt = edgeRuntime;
    if (
      !rt ||
      this.handle === 0 ||
      typeof rt.exports.vector_index_add_f32 !== 'function' ||
      vec.length !== this.dim ||
      this.dim > MAX_EDGE_VEC_DIM
    ) {
      return false;
    }
    new Float32Array(rt.exports.memory.buffer, rt.vecAPtr, this.dim).set(vec);
    const ok = rt.exports.vector_index_add_f32(this.handle, externalId >>> 0, rt.vecAPtr, this.dim);
    if (ok === 1) {
      this.count += 1;
      return true;
    }
    return false;
  }

  searchTopK(probe: readonly number[], topK = 16): EdgeTopKSearchHit[] {
    const rt = edgeRuntime;
    if (
      !rt ||
      this.handle === 0 ||
      this.count === 0 ||
      typeof rt.exports.vector_index_search_topk_f32 !== 'function' ||
      probe.length !== this.dim ||
      this.dim > MAX_EDGE_VEC_DIM
    ) {
      return [];
    }
    const k = Math.max(1, Math.min(MAX_EDGE_TOPK, Math.floor(topK)));
    new Float32Array(rt.exports.memory.buffer, rt.vecAPtr, this.dim).set(probe);
    const found = rt.exports.vector_index_search_topk_f32(
      this.handle,
      rt.vecAPtr,
      this.dim,
      k,
      rt.topKIdsPtr,
      rt.topKScoresPtr,
    );
    if (found <= 0) return [];
    const idsView = new Uint32Array(rt.exports.memory.buffer, rt.topKIdsPtr, found);
    const scoresView = new Float32Array(rt.exports.memory.buffer, rt.topKScoresPtr, found);
    const hits: EdgeTopKSearchHit[] = new Array(found);
    for (let i = 0; i < found; i += 1) {
      hits[i] = {
        externalId: idsView[i],
        cosine: Number(scoresView[i].toFixed(4)),
      };
    }
    return hits;
  }

  dispose(): void {
    const rt = edgeRuntime;
    if (rt && this.handle !== 0 && typeof rt.exports.vector_index_free === 'function') {
      rt.exports.vector_index_free(this.handle);
      this.handle = 0;
    }
    this.count = 0;
  }
}

