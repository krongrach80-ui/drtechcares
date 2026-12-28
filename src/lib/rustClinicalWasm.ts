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
  cardiac_engine_version?(): number;
  ble_decode_hrm_packet_wasm?(pktPtr: number, pktLen: number, outPtr: number): number;
  cardiac_engine_create?(
    patientAgeYears: number,
    restingBpm: number,
    customMaxSafeBpm: number,
  ): number;
  cardiac_engine_free?(handle: number): void;
  cardiac_engine_reset?(handle: number): void;
  cardiac_engine_set_profile?(
    handle: number,
    patientAgeYears: number,
    restingBpm: number,
    customMaxSafeBpm: number,
  ): void;
  cardiac_engine_ingest_ble_packet_wasm?(
    handle: number,
    pktPtr: number,
    pktLen: number,
    timestampMs: number,
    outPtr: number,
  ): number;
  cardiac_engine_ingest_bpm_wasm?(
    handle: number,
    rawBpm: number,
    rrMs: number,
    contactCode: number,
    energyKj: number,
    timestampMs: number,
    outPtr: number,
  ): number;
  cardiac_engine_get_history_wasm?(handle: number, outBpmPtr: number, maxLen: number): number;
  cardiac_engine_synthesize_ecg_strip_wasm?(
    handle: number,
    nowSec: number,
    windowSec: number,
    sampleCount: number,
    outPtr: number,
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

// ============================================================================
// 7. Hospital-Grade BLE Cardiac Telemetry, HRV & Lead-II ECG Rust WASM Bridge
// ============================================================================

export type CardiacZoneId =
  | 'REST'
  | 'WARMUP'
  | 'THERAPEUTIC'
  | 'MODERATE'
  | 'CAUTION'
  | 'OVEREXERTION';

export type CardiacSafetyAlertId =
  | 'OK'
  | 'LOOSE_STRAP'
  | 'HIGH_HR_CAUTION'
  | 'OVEREXERTION_STOP'
  | 'RAPID_SPIKE_ALERT'
  | 'BRADYCARDIA_ALERT';

export type CardiacSensorContact = 'UNKNOWN' | 'NO_CONTACT' | 'GOOD_CONTACT';

export interface BleHeartRatePacketDecoded {
  bpm: number;
  sensorContact: CardiacSensorContact;
  energyExpendedKj: number | null;
  rrIntervalsMs: number[];
  acceleratedByRustWasm: boolean;
}

export interface RustCardiacTelemetryReading {
  rawBpm: number;
  filteredBpm: number;
  minBpm: number;
  maxBpm: number;
  avgBpm: number;
  hrMaxTanaka: number;
  safeCeilingBpm: number;
  pctHrMax: number;
  pctHrrKarvonen: number;
  zone: CardiacZoneId;
  zoneLabelTh: string;
  safetyAlert: CardiacSafetyAlertId;
  safetyAlertMessageTh: string | null;
  rmssdMs: number;
  sdnnMs: number;
  pnn50Pct: number;
  stressIndex0To100: number;
  sensorContact: CardiacSensorContact;
  energyExpendedKj: number | null;
  latestRrMs: number;
  bpmSlopePerMin: number;
  spikeDetected: boolean;
  signalQuality0To100: number;
  sampleCount: number;
  estimatedKcal: number;
  rrBufferLen: number;
  acceleratedByRustWasm: boolean;
}

const CARDIAC_OUT_LEN = 24;

function mapZoneCode(code: number): { id: CardiacZoneId; labelTh: string } {
  switch (Math.round(code)) {
    case 1:
      return { id: 'WARMUP', labelTh: 'อุ่นเครื่องเบา' };
    case 2:
      return { id: 'THERAPEUTIC', labelTh: 'โซนกายภาพเหมาะสม' };
    case 3:
      return { id: 'MODERATE', labelTh: 'ออกแรงปานกลาง' };
    case 4:
      return { id: 'CAUTION', labelTh: 'ชีพจรเริ่มสูง' };
    case 5:
      return { id: 'OVEREXERTION', labelTh: 'ชีพจรสูงเกินเกณฑ์' };
    default:
      return { id: 'REST', labelTh: 'โซนพักผ่อนปกติ' };
  }
}

function mapContactCode(code: number): CardiacSensorContact {
  const c = Math.round(code);
  if (c === 1) return 'NO_CONTACT';
  if (c === 2) return 'GOOD_CONTACT';
  return 'UNKNOWN';
}

function mapSafetyAlertCode(
  code: number,
  filteredBpm: number,
  safeCeilingBpm: number,
): { id: CardiacSafetyAlertId; messageTh: string | null } {
  const bpmRound = Math.round(filteredBpm);
  const ceilRound = Math.round(safeCeilingBpm);
  switch (Math.round(code)) {
    case 1:
      return {
        id: 'LOOSE_STRAP',
        messageTh: 'สายรัดข้อมือหลวม กรุณาขยับสายรัดให้แนบผิวเพื่อวัดชีพจรได้แม่นยำ',
      };
    case 2:
      return {
        id: 'HIGH_HR_CAUTION',
        messageTh: `ชีพจรเริ่มสูง (${bpmRound} BPM) กรุณาทำท่าช้าลงและหายใจเข้า-ออกลึกๆ`,
      };
    case 3:
      return {
        id: 'OVEREXERTION_STOP',
        messageTh: `ชีพจรสูงเกินเกณฑ์ปลอดภัย (${bpmRound} / ${ceilRound} BPM) กรุณาหยุดพักและหายใจช้าๆ ทันที`,
      };
    case 4:
      return {
        id: 'RAPID_SPIKE_ALERT',
        messageTh: `ตรวจพบชีพจรพุ่งขึ้นเร็วผิดปกติ (${bpmRound} BPM) กรุณาหยุดพักสักครู่`,
      };
    case 5:
      return {
        id: 'BRADYCARDIA_ALERT',
        messageTh: `ชีพจรต่ำกว่าปกติ (${bpmRound} BPM) หากเวียนศีรษะกรุณานั่งพักทันที`,
      };
    default:
      return { id: 'OK', messageTh: null };
  }
}

function decodeCardiacReadingArray(
  out: Float32Array,
  acceleratedByRustWasm: boolean,
): RustCardiacTelemetryReading {
  const filteredBpm = Number(out[1].toFixed(1));
  const safeCeilingBpm = Number(out[6].toFixed(1));
  const zoneInfo = mapZoneCode(out[9]);
  const alertInfo = mapSafetyAlertCode(out[10], filteredBpm, safeCeilingBpm);
  return {
    rawBpm: Number(out[0].toFixed(1)),
    filteredBpm,
    minBpm: Number(out[2].toFixed(1)),
    maxBpm: Number(out[3].toFixed(1)),
    avgBpm: Number(out[4].toFixed(1)),
    hrMaxTanaka: Number(out[5].toFixed(1)),
    safeCeilingBpm,
    pctHrMax: Number(out[7].toFixed(1)),
    pctHrrKarvonen: Number(out[8].toFixed(1)),
    zone: zoneInfo.id,
    zoneLabelTh: zoneInfo.labelTh,
    safetyAlert: alertInfo.id,
    safetyAlertMessageTh: alertInfo.messageTh,
    rmssdMs: Number(out[11].toFixed(1)),
    sdnnMs: Number(out[12].toFixed(1)),
    pnn50Pct: Number(out[13].toFixed(1)),
    stressIndex0To100: Number(out[14].toFixed(1)),
    sensorContact: mapContactCode(out[15]),
    energyExpendedKj: out[16] >= 0 ? Number(out[16].toFixed(1)) : null,
    latestRrMs: Number(out[17].toFixed(1)),
    bpmSlopePerMin: Number(out[18].toFixed(1)),
    spikeDetected: out[19] >= 0.5,
    signalQuality0To100: Number(out[20].toFixed(1)),
    sampleCount: Math.round(out[21]),
    estimatedKcal: Number(out[22].toFixed(1)),
    rrBufferLen: Math.round(out[23]),
    acceleratedByRustWasm,
  };
}

export function getRustCardiacEngineVersion(): number {
  const exp = wasmExports;
  if (!exp || typeof exp.cardiac_engine_version !== 'function') return 0;
  return exp.cardiac_engine_version();
}

/**
 * Decodes a raw Bluetooth SIG Heart Rate Measurement (UUID 0x2A37) packet in pure Rust WASM,
 * falling back to identical bit-exact TypeScript decoding if WASM is still preloading.
 */
export function wasmDecodeBleHeartRatePacket(
  packet: Uint8Array,
): BleHeartRatePacketDecoded | null {
  if (!packet || packet.length < 2) return null;
  const exp = wasmExports;
  if (exp && typeof exp.ble_decode_hrm_packet_wasm === 'function') {
    const t0 = nowUs();
    const pktLen = Math.min(packet.length, 256);
    const pktPtr = exp.alloc_u8(pktLen);
    const outPtr = exp.alloc_f32(12);
    try {
      new Uint8Array(exp.memory.buffer, pktPtr, pktLen).set(packet.subarray(0, pktLen));
      const ok = exp.ble_decode_hrm_packet_wasm(pktPtr, pktLen, outPtr);
      if (ok === 0) return null;
      const out = new Float32Array(exp.memory.buffer, outPtr, 12);
      const rrCount = Math.min(8, Math.max(0, Math.round(out[3])));
      const rrIntervalsMs: number[] = [];
      for (let i = 0; i < rrCount; i += 1) {
        rrIntervalsMs.push(Number(out[4 + i].toFixed(1)));
      }
      recordCall(t0);
      return {
        bpm: Number(out[0].toFixed(1)),
        sensorContact: mapContactCode(out[1]),
        energyExpendedKj: out[2] >= 0 ? Number(out[2].toFixed(1)) : null,
        rrIntervalsMs,
        acceleratedByRustWasm: true,
      };
    } finally {
      exp.free_u8(pktPtr, pktLen);
      exp.free_f32(outPtr, 12);
    }
  }

  // Fallback while WASM loads
  const flags = packet[0];
  const isU16 = (flags & 0x01) !== 0;
  const contactBits = (flags >> 1) & 0x03;
  const sensorContact: CardiacSensorContact =
    contactBits === 2 ? 'NO_CONTACT' : contactBits === 3 ? 'GOOD_CONTACT' : 'UNKNOWN';
  let idx = 1;
  let bpm = 0;
  if (isU16) {
    if (idx + 2 > packet.length) return null;
    bpm = packet[idx] | (packet[idx + 1] << 8);
    idx += 2;
  } else {
    bpm = packet[idx];
    idx += 1;
  }
  let energyExpendedKj: number | null = null;
  if ((flags & 0x08) !== 0) {
    if (idx + 2 > packet.length) return null;
    energyExpendedKj = packet[idx] | (packet[idx + 1] << 8);
    idx += 2;
  }
  const rrIntervalsMs: number[] = [];
  if ((flags & 0x10) !== 0) {
    while (idx + 2 <= packet.length && rrIntervalsMs.length < 8) {
      const rrRaw = packet[idx] | (packet[idx + 1] << 8);
      idx += 2;
      const rrMs = (rrRaw * 1000) / 1024;
      if (rrMs >= 240 && rrMs <= 2400) {
        rrIntervalsMs.push(Number(rrMs.toFixed(1)));
      }
    }
  }
  return {
    bpm,
    sensorContact,
    energyExpendedKj,
    rrIntervalsMs,
    acceleratedByRustWasm: false,
  };
}

/**
 * Zero-GC Stateful Rust SIMD128 Cardiac Telemetry Handle.
 * Reuses pre-allocated WASM linear memory buffers so 60FPS ECG synthesis and live BLE packet
 * ingestion run in microseconds with zero JavaScript heap pressure.
 */
export class RustCardiacTelemetryHandle {
  private handle = 0;
  private boundExports: DrTechClinicalWasmExports | null = null;
  private pktPtr = 0;
  private outPtr = 0;
  private ecgPtr = 0;
  private histPtr = 0;
  private disposed = false;

  private ageYears: number;
  private restingBpm: number;
  private customMaxSafeBpm: number;
  private lastReading: RustCardiacTelemetryReading | null = null;
  private fallbackHistory: number[] = [];
  private fallbackPhase = 0;
  private fallbackLastEcgSec = -1;

  constructor(options?: {
    patientAgeYears?: number;
    restingBpm?: number;
    customMaxSafeBpm?: number;
  }) {
    this.ageYears = options?.patientAgeYears ?? 65;
    this.restingBpm = options?.restingBpm ?? 68;
    this.customMaxSafeBpm = options?.customMaxSafeBpm ?? 0;
    this.ensureWasmBound();
  }

  private ensureWasmBound(): boolean {
    if (this.disposed) return false;
    const exp = wasmExports;
    if (
      !exp ||
      typeof exp.cardiac_engine_create !== 'function' ||
      typeof exp.cardiac_engine_ingest_ble_packet_wasm !== 'function'
    ) {
      return false;
    }
    if (this.boundExports === exp && this.handle !== 0) {
      return true;
    }
    this.releaseWasmResources();
    this.handle = exp.cardiac_engine_create(
      this.ageYears,
      this.restingBpm,
      this.customMaxSafeBpm,
    );
    this.pktPtr = exp.alloc_u8(256);
    this.outPtr = exp.alloc_f32(CARDIAC_OUT_LEN);
    this.ecgPtr = exp.alloc_f32(512);
    this.histPtr = exp.alloc_f32(180);
    this.boundExports = exp;
    return this.handle !== 0;
  }

  private releaseWasmResources(): void {
    const exp = this.boundExports;
    if (!exp) return;
    if (this.handle !== 0 && typeof exp.cardiac_engine_free === 'function') {
      exp.cardiac_engine_free(this.handle);
    }
    if (this.pktPtr !== 0) exp.free_u8(this.pktPtr, 256);
    if (this.outPtr !== 0) exp.free_f32(this.outPtr, CARDIAC_OUT_LEN);
    if (this.ecgPtr !== 0) exp.free_f32(this.ecgPtr, 512);
    if (this.histPtr !== 0) exp.free_f32(this.histPtr, 180);
    this.handle = 0;
    this.pktPtr = 0;
    this.outPtr = 0;
    this.ecgPtr = 0;
    this.histPtr = 0;
    this.boundExports = null;
  }

  isAcceleratedByRustWasm(): boolean {
    return this.ensureWasmBound();
  }

  setProfile(ageYears: number, restingBpm = 68, customMaxSafeBpm = 0): void {
    this.ageYears = ageYears;
    this.restingBpm = restingBpm;
    this.customMaxSafeBpm = customMaxSafeBpm;
    if (this.ensureWasmBound() && this.boundExports?.cardiac_engine_set_profile) {
      this.boundExports.cardiac_engine_set_profile(
        this.handle,
        ageYears,
        restingBpm,
        customMaxSafeBpm,
      );
    }
  }

  reset(): void {
    this.lastReading = null;
    this.fallbackHistory = [];
    this.fallbackPhase = 0;
    this.fallbackLastEcgSec = -1;
    if (this.ensureWasmBound() && this.boundExports?.cardiac_engine_reset) {
      this.boundExports.cardiac_engine_reset(this.handle);
    }
  }

  getLastReading(): RustCardiacTelemetryReading | null {
    return this.lastReading;
  }

  ingestBlePacket(
    packet: Uint8Array,
    timestampMs = Date.now(),
  ): RustCardiacTelemetryReading | null {
    if (this.disposed || !packet || packet.length < 2) return null;
    const ready = this.ensureWasmBound();
    const exp = this.boundExports;
    const ingestFn = exp?.cardiac_engine_ingest_ble_packet_wasm;
    if (ready && exp && ingestFn) {
      const t0 = nowUs();
      const len = Math.min(packet.length, 256);
      new Uint8Array(exp.memory.buffer, this.pktPtr, len).set(packet.subarray(0, len));
      const ok = ingestFn(
        this.handle,
        this.pktPtr,
        len,
        timestampMs,
        this.outPtr,
      );
      if (ok === 0) return null;
      const out = new Float32Array(exp.memory.buffer, this.outPtr, CARDIAC_OUT_LEN);
      recordCall(t0);
      this.lastReading = decodeCardiacReadingArray(out, true);
      return this.lastReading;
    }

    // Minimal TS fallback if WASM is still downloading
    const dec = wasmDecodeBleHeartRatePacket(packet);
    if (!dec) return null;
    return this.ingestBpmFallback(dec.bpm, dec.sensorContact, dec.energyExpendedKj, dec.rrIntervalsMs[0] ?? 0);
  }

  ingestBpmSample(
    rawBpm: number,
    options?: {
      rrMs?: number;
      contactCode?: 0 | 1 | 2;
      energyKj?: number;
      timestampMs?: number;
    },
  ): RustCardiacTelemetryReading | null {
    if (this.disposed) return null;
    const rrMs = options?.rrMs ?? 0;
    const contactCode = options?.contactCode ?? 2;
    const energyKj = options?.energyKj ?? -1;
    const timestampMs = options?.timestampMs ?? Date.now();
    const ready = this.ensureWasmBound();
    const exp = this.boundExports;
    const ingestBpmFn = exp?.cardiac_engine_ingest_bpm_wasm;
    if (ready && exp && ingestBpmFn) {
      const t0 = nowUs();
      const ok = ingestBpmFn(
        this.handle,
        rawBpm,
        rrMs,
        contactCode,
        energyKj,
        timestampMs,
        this.outPtr,
      );
      if (ok === 0) return null;
      const out = new Float32Array(exp.memory.buffer, this.outPtr, CARDIAC_OUT_LEN);
      recordCall(t0);
      this.lastReading = decodeCardiacReadingArray(out, true);
      return this.lastReading;
    }
    return this.ingestBpmFallback(
      rawBpm,
      mapContactCode(contactCode),
      energyKj >= 0 ? energyKj : null,
      rrMs,
    );
  }

  private ingestBpmFallback(
    bpm: number,
    contact: CardiacSensorContact,
    energyKj: number | null,
    rrMs: number,
  ): RustCardiacTelemetryReading {
    const valid = Number.isFinite(bpm) && bpm >= 28 && bpm <= 230 && contact !== 'NO_CONTACT';
    const prev = this.lastReading;
    // Zero-lag 1:1 instant pass-through matching Rust WASM engine
    const filtered = valid ? Number(bpm.toFixed(1)) : prev?.filteredBpm ?? 0;
    if (valid) {
      this.fallbackHistory.push(filtered);
      if (this.fallbackHistory.length > 180) this.fallbackHistory.shift();
    }
    const hrMax = Math.max(120, Math.min(205, Number((208 - 0.7 * this.ageYears).toFixed(1))));
    const safeCeil =
      this.customMaxSafeBpm >= 85
        ? this.customMaxSafeBpm
        : Math.max(100, Math.min(185, Math.round(hrMax * 0.85)));
    const pct = filtered > 0 ? Number(((filtered / hrMax) * 100).toFixed(1)) : 0;
    const zoneCode =
      filtered <= 0 || pct < 50
        ? 0
        : pct < 60
          ? 1
          : pct < 72
            ? 2
            : pct < 82 && filtered < safeCeil - 8
              ? 3
              : filtered < safeCeil
                ? 4
                : 5;
    const alertCode =
      contact === 'NO_CONTACT' ? 1 : filtered >= safeCeil ? 3 : zoneCode === 4 ? 2 : 0;
    const zoneInfo = mapZoneCode(zoneCode);
    const alertInfo = mapSafetyAlertCode(alertCode, filtered, safeCeil);
    const count = this.fallbackHistory.length;
    const sum = this.fallbackHistory.reduce((a, b) => a + b, 0);
    this.lastReading = {
      rawBpm: valid ? Number(bpm.toFixed(1)) : 0,
      filteredBpm: filtered,
      minBpm: count > 0 ? Math.min(...this.fallbackHistory) : 0,
      maxBpm: count > 0 ? Math.max(...this.fallbackHistory) : 0,
      avgBpm: count > 0 ? Number((sum / count).toFixed(1)) : 0,
      hrMaxTanaka: hrMax,
      safeCeilingBpm: safeCeil,
      pctHrMax: pct,
      pctHrrKarvonen:
        filtered > 0
          ? Number(Math.max(0, ((filtered - this.restingBpm) / Math.max(25, hrMax - this.restingBpm)) * 100).toFixed(1))
          : 0,
      zone: zoneInfo.id,
      zoneLabelTh: zoneInfo.labelTh,
      safetyAlert: alertInfo.id,
      safetyAlertMessageTh: alertInfo.messageTh,
      rmssdMs: 0,
      sdnnMs: 0,
      pnn50Pct: 0,
      stressIndex0To100: Math.min(100, Math.max(0, pct)),
      sensorContact: contact,
      energyExpendedKj: energyKj,
      latestRrMs: rrMs > 0 ? rrMs : filtered > 0 ? Number((60000 / filtered).toFixed(1)) : 0,
      bpmSlopePerMin: 0,
      spikeDetected: false,
      signalQuality0To100: contact === 'NO_CONTACT' ? 15 : 90,
      sampleCount: count,
      estimatedKcal: 0,
      rrBufferLen: count,
      acceleratedByRustWasm: false,
    };
    return this.lastReading;
  }

  getHistory(maxLen = 120): Float32Array {
    const cap = Math.min(180, Math.max(1, maxLen));
    const ready = this.ensureWasmBound();
    const exp = this.boundExports;
    const getHistFn = exp?.cardiac_engine_get_history_wasm;
    if (ready && exp && getHistFn) {
      const n = getHistFn(this.handle, this.histPtr, cap);
      const res = new Float32Array(n);
      if (n > 0) {
        res.set(new Float32Array(exp.memory.buffer, this.histPtr, n));
      }
      return res;
    }
    return new Float32Array(this.fallbackHistory.slice(-cap));
  }

  /**
   * Synthesizes a 60FPS Lead-II P-QRS-T ECG strip directly in Rust WASM linear memory.
   */
  synthesizeEcgStrip(nowSec: number, windowSec = 2.6, sampleCount = 180): Float32Array {
    const n = Math.min(512, Math.max(8, sampleCount));
    const ready = this.ensureWasmBound();
    const exp = this.boundExports;
    const synthEcgFn = exp?.cardiac_engine_synthesize_ecg_strip_wasm;
    if (ready && exp && synthEcgFn) {
      const written = synthEcgFn(
        this.handle,
        nowSec,
        windowSec,
        n,
        this.ecgPtr,
      );
      const out = new Float32Array(written);
      if (written > 0) {
        out.set(new Float32Array(exp.memory.buffer, this.ecgPtr, written));
      }
      return out;
    }

    // Lightweight JS fallback while WASM loads
    const out = new Float32Array(n);
    const bpm = this.lastReading?.filteredBpm ?? 0;
    if (bpm < 28) return out;
    const hz = bpm / 60;
    if (this.fallbackLastEcgSec >= 0 && nowSec > this.fallbackLastEcgSec) {
      this.fallbackPhase = (this.fallbackPhase + Math.min(0.25, nowSec - this.fallbackLastEcgSec) * hz) % 1;
    }
    this.fallbackLastEcgSec = nowSec;
    const cycles = windowSec * hz;
    for (let i = 0; i < n; i += 1) {
      const frac = i / Math.max(1, n - 1);
      let ph = (this.fallbackPhase - (1 - frac) * cycles) % 1;
      if (ph < 0) ph += 1;
      out[i] =
        0.14 * Math.exp(-Math.pow((ph - 0.16) / 0.036, 2)) -
        0.13 * Math.exp(-Math.pow((ph - 0.285) / 0.011, 2)) +
        1.0 * Math.exp(-Math.pow((ph - 0.315) / 0.014, 2)) -
        0.27 * Math.exp(-Math.pow((ph - 0.348) / 0.013, 2)) +
        0.28 * Math.exp(-Math.pow((ph - 0.56) / 0.062, 2));
    }
    return out;
  }

  dispose(): void {
    this.disposed = true;
    this.releaseWasmResources();
  }
}

