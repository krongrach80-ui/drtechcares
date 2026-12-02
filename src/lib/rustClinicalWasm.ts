/**
 * Zero-Copy Rust WebAssembly Clinical Analytics, Rehab Stock Index & Motion Gate Bridge
 * (`drtech-clinical-wasm` v1.0 SIMD128)
 *
 * Loads `/wasm/drtech_clinical_wasm.wasm` (~28 KB pure Rust compiled with +simd128)
 * and reuses static scratch buffers in WASM linear memory so chart series, clinical scoring,
 * patient search, and frame motion gating execute in sub-millisecond time with zero GC churn.
 */

interface DrTechClinicalWasmExports {
  memory: WebAssembly.Memory;
  clinical_engine_version(): number;
  alloc_f32(len: number): number;
  free_f32(ptr: number, len: number): void;
  alloc_u8(len: number): number;
  free_u8(ptr: number, len: number): void;
  alloc_u32(len: number): number;
  free_u32(ptr: number, len: number): void;
  compute_rehab_stock_series_wasm(
    smartEarnedPtr: number,
    rawEarnedPtr: number,
    maxScoresPtr: number,
    count: number,
    outPtr: number,
  ): number;
  compute_svg_chart_coords_wasm(
    valuesPtr: number,
    count: number,
    padLeft: number,
    padTop: number,
    plotW: number,
    plotH: number,
    minVal: number,
    maxVal: number,
    outXyPtr: number,
  ): number;
  batch_score_clinical_sessions_wasm(
    romPtr: number,
    targetRomPtr: number,
    repsPtr: number,
    targetRepsPtr: number,
    accPtr: number,
    count: number,
    outPtr: number,
  ): number;
  compute_longitudinal_summary_wasm(
    romPtr: number,
    targetRomPtr: number,
    scorePtr: number,
    count: number,
    outPtr: number,
  ): number;
  compute_rgba_motion_energy_wasm(
    prevPtr: number,
    currPtr: number,
    width: number,
    height: number,
    outPtr: number,
  ): void;
  fast_search_rank_wasm(
    queryPtr: number,
    queryLen: number,
    haystackPtr: number,
    haystackLen: number,
    offsetsPtr: number,
    lengthsPtr: number,
    itemCount: number,
    outScoresPtr: number,
  ): number;
}

export interface RustRehabStockDayComputed {
  smartTotalPct: number;
  rawTotalPct: number;
  ma3SmartPct: number;
  ma3RawPct: number;
  deltaSmartPct: number | null;
  deltaRawPct: number | null;
  openPct: number;
  highPct: number;
  lowPct: number;
  closePct: number;
  trend: 'UP' | 'DOWN' | 'FLAT';
}

export interface RustRehabStockSeriesResult {
  allTimeHighSmartPct: number;
  allTimeLowSmartPct: number;
  avgSmartPct: number;
  allTimeHighRawPct: number;
  allTimeLowRawPct: number;
  avgRawPct: number;
  days: RustRehabStockDayComputed[];
}

export interface RustBatchClinicalSessionScore {
  romPct: number;
  qualityMultiplier: number;
  rawEarnedPoints: number;
  smartEarnedPoints: number;
  compositePct: number;
  mahidolScore0To6: number;
}

export interface RustLongitudinalSummaryResult {
  avgRom: number;
  bestRom: number;
  minRom: number;
  latestRom: number;
  deltaRomPrev: number;
  deltaRomFirst: number;
  avgTargetPct: number;
  latestTargetPct: number;
  avgScore0To6: number;
  avgScoreOutOf10: number;
  romSlopePerVisit: number;
  bestIndex: number;
}

export interface RustFrameMotionEnergyReport {
  motionEnergy0To100: number;
  meanLuma0To255: number;
  changedPixelRatio01: number;
  isStaticFrame: boolean;
}

export interface RustClinicalTelemetrySnapshot {
  ready: boolean;
  version: number;
  totalCalls: number;
  lastCallUs: number;
  avgCallUs: number;
}

let wasmExports: DrTechClinicalWasmExports | null = null;
let initPromise: Promise<boolean> | null = null;
let engineVersion = 0;

let telemetryCalls = 0;
let telemetryTotalUs = 0;
let telemetryLastUs = 0;

function nowUs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now() * 1000;
  }
  return Date.now() * 1000;
}

function recordCall(startUs: number): void {
  const dt = Math.max(1, nowUs() - startUs);
  telemetryCalls += 1;
  telemetryLastUs = Math.round(dt);
  telemetryTotalUs += dt;
}

export function isRustClinicalWasmReady(): boolean {
  return wasmExports !== null;
}

export function getRustClinicalWasmVersion(): number {
  return engineVersion;
}

export function getRustClinicalTelemetry(): RustClinicalTelemetrySnapshot {
  return {
    ready: wasmExports !== null,
    version: engineVersion,
    totalCalls: telemetryCalls,
    lastCallUs: telemetryLastUs,
    avgCallUs: telemetryCalls > 0 ? Math.round(telemetryTotalUs / telemetryCalls) : 0,
  };
}

function bindExports(instance: WebAssembly.Instance): boolean {
  const exp = instance.exports as unknown as DrTechClinicalWasmExports;
  if (!exp || !exp.memory || typeof exp.clinical_engine_version !== 'function') {
    return false;
  }
  wasmExports = exp;
  engineVersion = exp.clinical_engine_version();
  return true;
}

export async function initRustClinicalWasmFromBytes(
  bytes: ArrayBuffer | Uint8Array,
): Promise<boolean> {
  try {
    const view =
      bytes instanceof Uint8Array
        ? bytes
        : new Uint8Array(bytes);
    const copy = new Uint8Array(view.byteLength);
    copy.set(view);
    const { instance } = await WebAssembly.instantiate(copy.buffer, {});
    return bindExports(instance);
  } catch {
    return false;
  }
}

export async function initRustClinicalWasm(
  wasmUrl = '/wasm/drtech_clinical_wasm.wasm',
): Promise<boolean> {
  if (wasmExports) return true;
  if (initPromise) return initPromise;
  if (typeof fetch !== 'function' || typeof WebAssembly === 'undefined') {
    return false;
  }

  initPromise = (async () => {
    try {
      const response = await fetch(wasmUrl);
      if (!response.ok) return false;
      if (typeof WebAssembly.instantiateStreaming === 'function') {
        try {
          const { instance } = await WebAssembly.instantiateStreaming(response.clone(), {});
          if (bindExports(instance)) return true;
        } catch {
          // Fallback to ArrayBuffer instantiation if Content-Type header is generic
        }
      }
      const buf = await response.arrayBuffer();
      return await initRustClinicalWasmFromBytes(buf);
    } catch {
      return false;
    }
  })().finally(() => {
    if (!wasmExports) {
      initPromise = null;
    }
  });

  return initPromise;
}

export function wasmComputeRehabStockSeries(
  smartEarned: readonly number[],
  rawEarned: readonly number[],
  maxScores: readonly number[],
): RustRehabStockSeriesResult | null {
  const exp = wasmExports;
  const n = Math.min(smartEarned.length, rawEarned.length, maxScores.length);
  if (!exp || n === 0) return null;

  const t0 = nowUs();
  const smartPtr = exp.alloc_f32(n);
  const rawPtr = exp.alloc_f32(n);
  const maxPtr = exp.alloc_f32(n);
  const outLen = 6 + n * 11;
  const outPtr = exp.alloc_f32(outLen);
  try {
    new Float32Array(exp.memory.buffer, smartPtr, n).set(smartEarned.slice(0, n));
    new Float32Array(exp.memory.buffer, rawPtr, n).set(rawEarned.slice(0, n));
    new Float32Array(exp.memory.buffer, maxPtr, n).set(maxScores.slice(0, n));

    const written = exp.compute_rehab_stock_series_wasm(smartPtr, rawPtr, maxPtr, n, outPtr);
    if (written === 0) return null;

    const out = new Float32Array(exp.memory.buffer, outPtr, outLen);
    const days: RustRehabStockDayComputed[] = new Array(written);
    for (let i = 0; i < written; i += 1) {
      const base = 6 + i * 11;
      const dSmart = out[base + 4];
      const dRaw = out[base + 5];
      const tc = out[base + 10];
      days[i] = {
        smartTotalPct: Number(out[base].toFixed(1)),
        rawTotalPct: Number(out[base + 1].toFixed(1)),
        ma3SmartPct: Number(out[base + 2].toFixed(1)),
        ma3RawPct: Number(out[base + 3].toFixed(1)),
        deltaSmartPct: Number.isNaN(dSmart) ? null : Number(dSmart.toFixed(1)),
        deltaRawPct: Number.isNaN(dRaw) ? null : Number(dRaw.toFixed(1)),
        openPct: Number(out[base + 6].toFixed(1)),
        highPct: Number(out[base + 7].toFixed(1)),
        lowPct: Number(out[base + 8].toFixed(1)),
        closePct: Number(out[base + 9].toFixed(1)),
        trend: tc > 0.5 ? 'UP' : tc < -0.5 ? 'DOWN' : 'FLAT',
      };
    }

    const res: RustRehabStockSeriesResult = {
      allTimeHighSmartPct: Number(out[0].toFixed(1)),
      allTimeLowSmartPct: Number(out[1].toFixed(1)),
      avgSmartPct: Number(out[2].toFixed(1)),
      allTimeHighRawPct: Number(out[3].toFixed(1)),
      allTimeLowRawPct: Number(out[4].toFixed(1)),
      avgRawPct: Number(out[5].toFixed(1)),
      days,
    };
    recordCall(t0);
    return res;
  } finally {
    exp.free_f32(smartPtr, n);
    exp.free_f32(rawPtr, n);
    exp.free_f32(maxPtr, n);
    exp.free_f32(outPtr, outLen);
  }
}

export function wasmComputeSvgChartCoords(
  values: readonly number[],
  padLeft: number,
  padTop: number,
  plotW: number,
  plotH: number,
  minVal: number,
  maxVal: number,
): Float32Array | null {
  const exp = wasmExports;
  const n = values.length;
  if (!exp || n === 0) return null;

  const t0 = nowUs();
  const inPtr = exp.alloc_f32(n);
  const outPtr = exp.alloc_f32(n * 2);
  try {
    new Float32Array(exp.memory.buffer, inPtr, n).set(values);
    const count = exp.compute_svg_chart_coords_wasm(
      inPtr,
      n,
      padLeft,
      padTop,
      plotW,
      plotH,
      minVal,
      maxVal,
      outPtr,
    );
    if (count === 0) return null;
    const out = new Float32Array(count * 2);
    out.set(new Float32Array(exp.memory.buffer, outPtr, count * 2));
    recordCall(t0);
    return out;
  } finally {
    exp.free_f32(inPtr, n);
    exp.free_f32(outPtr, n * 2);
  }
}

export function wasmBatchScoreClinicalSessions(
  items: ReadonlyArray<{
    romDeg: number;
    targetRomDeg: number;
    completedReps: number;
    targetReps: number;
    accuracyPct: number;
  }>,
): RustBatchClinicalSessionScore[] | null {
  const exp = wasmExports;
  const n = items.length;
  if (!exp || n === 0) return null;

  const t0 = nowUs();
  const romPtr = exp.alloc_f32(n);
  const tRomPtr = exp.alloc_f32(n);
  const repsPtr = exp.alloc_f32(n);
  const tRepsPtr = exp.alloc_f32(n);
  const accPtr = exp.alloc_f32(n);
  const outPtr = exp.alloc_f32(n * 6);
  try {
    const rView = new Float32Array(exp.memory.buffer, romPtr, n);
    const trView = new Float32Array(exp.memory.buffer, tRomPtr, n);
    const repView = new Float32Array(exp.memory.buffer, repsPtr, n);
    const trepView = new Float32Array(exp.memory.buffer, tRepsPtr, n);
    const accView = new Float32Array(exp.memory.buffer, accPtr, n);
    for (let i = 0; i < n; i += 1) {
      rView[i] = items[i].romDeg;
      trView[i] = items[i].targetRomDeg;
      repView[i] = items[i].completedReps;
      trepView[i] = items[i].targetReps;
      accView[i] = items[i].accuracyPct;
    }

    const done = exp.batch_score_clinical_sessions_wasm(
      romPtr,
      tRomPtr,
      repsPtr,
      tRepsPtr,
      accPtr,
      n,
      outPtr,
    );
    if (done === 0) return null;

    const out = new Float32Array(exp.memory.buffer, outPtr, done * 6);
    const results: RustBatchClinicalSessionScore[] = new Array(done);
    for (let i = 0; i < done; i += 1) {
      const b = i * 6;
      results[i] = {
        romPct: Number(out[b].toFixed(1)),
        qualityMultiplier: Number(out[b + 1].toFixed(3)),
        rawEarnedPoints: Number(out[b + 2].toFixed(1)),
        smartEarnedPoints: Number(out[b + 3].toFixed(1)),
        compositePct: Number(out[b + 4].toFixed(1)),
        mahidolScore0To6: Math.round(out[b + 5]),
      };
    }
    recordCall(t0);
    return results;
  } finally {
    exp.free_f32(romPtr, n);
    exp.free_f32(tRomPtr, n);
    exp.free_f32(repsPtr, n);
    exp.free_f32(tRepsPtr, n);
    exp.free_f32(accPtr, n);
    exp.free_f32(outPtr, n * 6);
  }
}

export function wasmComputeLongitudinalSummary(
  roms: readonly number[],
  targetRoms: readonly number[],
  scores0To6: readonly number[],
): RustLongitudinalSummaryResult | null {
  const exp = wasmExports;
  const n = Math.min(roms.length, targetRoms.length, scores0To6.length);
  if (!exp || n === 0) return null;

  const t0 = nowUs();
  const romPtr = exp.alloc_f32(n);
  const tPtr = exp.alloc_f32(n);
  const scPtr = exp.alloc_f32(n);
  const outPtr = exp.alloc_f32(12);
  try {
    new Float32Array(exp.memory.buffer, romPtr, n).set(roms.slice(0, n));
    new Float32Array(exp.memory.buffer, tPtr, n).set(targetRoms.slice(0, n));
    new Float32Array(exp.memory.buffer, scPtr, n).set(scores0To6.slice(0, n));
    const ok = exp.compute_longitudinal_summary_wasm(romPtr, tPtr, scPtr, n, outPtr);
    if (ok === 0) return null;

    const out = new Float32Array(exp.memory.buffer, outPtr, 12);
    recordCall(t0);
    return {
      avgRom: Number(out[0].toFixed(1)),
      bestRom: Number(out[1].toFixed(1)),
      minRom: Number(out[2].toFixed(1)),
      latestRom: Number(out[3].toFixed(1)),
      deltaRomPrev: Number(out[4].toFixed(1)),
      deltaRomFirst: Number(out[5].toFixed(1)),
      avgTargetPct: Number(out[6].toFixed(1)),
      latestTargetPct: Number(out[7].toFixed(1)),
      avgScore0To6: Number(out[8].toFixed(1)),
      avgScoreOutOf10: Number(out[9].toFixed(1)),
      romSlopePerVisit: Number(out[10].toFixed(1)),
      bestIndex: Math.round(out[11]),
    };
  } finally {
    exp.free_f32(romPtr, n);
    exp.free_f32(tPtr, n);
    exp.free_f32(scPtr, n);
    exp.free_f32(outPtr, 12);
  }
}

export function wasmComputeRgbaMotionEnergy(
  prevRgba: Uint8Array | Uint8ClampedArray,
  currRgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
): RustFrameMotionEnergyReport | null {
  const exp = wasmExports;
  const len = width * height * 4;
  if (!exp || len < 4 || prevRgba.length < len || currRgba.length < len) return null;

  const t0 = nowUs();
  const prevPtr = exp.alloc_u8(len);
  const currPtr = exp.alloc_u8(len);
  const outPtr = exp.alloc_f32(4);
  try {
    new Uint8Array(exp.memory.buffer, prevPtr, len).set(
      prevRgba.subarray(0, len),
    );
    new Uint8Array(exp.memory.buffer, currPtr, len).set(
      currRgba.subarray(0, len),
    );
    exp.compute_rgba_motion_energy_wasm(prevPtr, currPtr, width, height, outPtr);
    const out = new Float32Array(exp.memory.buffer, outPtr, 4);
    recordCall(t0);
    return {
      motionEnergy0To100: Number(out[0].toFixed(1)),
      meanLuma0To255: Number(out[1].toFixed(1)),
      changedPixelRatio01: Number(out[2].toFixed(3)),
      isStaticFrame: out[3] >= 0.5,
    };
  } finally {
    exp.free_u8(prevPtr, len);
    exp.free_u8(currPtr, len);
    exp.free_f32(outPtr, 4);
  }
}

const utf8Encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

export function wasmFastSearchRank(
  query: string,
  items: readonly string[],
): Float32Array | null {
  const exp = wasmExports;
  const n = items.length;
  if (!exp || !utf8Encoder || n === 0) return null;

  const t0 = nowUs();
  const qBytes = utf8Encoder.encode(query.trim());
  const encodedItems: Uint8Array[] = new Array(n);
  let totalBytes = 0;
  for (let i = 0; i < n; i += 1) {
    const enc = utf8Encoder.encode(items[i]);
    encodedItems[i] = enc;
    totalBytes += enc.length;
  }

  const qLen = Math.max(1, qBytes.length);
  const hLen = Math.max(1, totalBytes);
  const qPtr = exp.alloc_u8(qLen);
  const hPtr = exp.alloc_u8(hLen);
  const offPtr = exp.alloc_u32(n);
  const lenPtr = exp.alloc_u32(n);
  const outPtr = exp.alloc_f32(n);

  try {
    if (qBytes.length > 0) {
      new Uint8Array(exp.memory.buffer, qPtr, qBytes.length).set(qBytes);
    }
    const hayBuf = new Uint8Array(exp.memory.buffer, hPtr, hLen);
    const offBuf = new Uint32Array(exp.memory.buffer, offPtr, n);
    const lenBuf = new Uint32Array(exp.memory.buffer, lenPtr, n);
    let cursor = 0;
    for (let i = 0; i < n; i += 1) {
      const enc = encodedItems[i];
      offBuf[i] = cursor;
      lenBuf[i] = enc.length;
      hayBuf.set(enc, cursor);
      cursor += enc.length;
    }

    exp.fast_search_rank_wasm(
      qPtr,
      qBytes.length,
      hPtr,
      totalBytes,
      offPtr,
      lenPtr,
      n,
      outPtr,
    );
    const res = new Float32Array(n);
    res.set(new Float32Array(exp.memory.buffer, outPtr, n));
    recordCall(t0);
    return res;
  } finally {
    exp.free_u8(qPtr, qLen);
    exp.free_u8(hPtr, hLen);
    exp.free_u32(offPtr, n);
    exp.free_u32(lenPtr, n);
    exp.free_f32(outPtr, n);
  }
}

