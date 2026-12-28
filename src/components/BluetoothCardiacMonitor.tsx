import React, { useEffect, useRef } from 'react';
import {
  Activity,
  AlertTriangle,
  Battery,
  Bluetooth,
  Cpu,
  HeartPulse,
  Play,
  Radio,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Square,
  X,
} from 'lucide-react';
import {
  evaluateCardiacArmStrapActive,
  type BleCardiacMonitorState,
  type BleHeartRateMonitorController,
  type CardiacSimulationPreset,
} from '../lib/bleHeartRateMonitor';
import type { CardiacSafetyAlertId, CardiacZoneId } from '../lib/rustClinicalWasm';

function resolveZonePalette(zone: CardiacZoneId, alert: CardiacSafetyAlertId) {
  if (
    alert === 'OVEREXERTION_STOP' ||
    alert === 'RAPID_SPIKE_ALERT' ||
    alert === 'BRADYCARDIA_ALERT' ||
    zone === 'OVEREXERTION'
  ) {
    return {
      stroke: '#FB7185',
      glow: 'rgba(244, 63, 94, 0.55)',
      badgeBg: 'bg-rose-500/20 border-rose-400/70 text-rose-200',
      pillBg: 'bg-rose-600 hover:bg-rose-700 border-rose-300 text-white',
      cardBorder: 'border-rose-400/90 ring-2 ring-rose-500/45',
      numberColor: 'text-rose-300',
      heartColor: 'text-rose-400',
    };
  }
  if (alert === 'LOOSE_STRAP' || alert === 'HIGH_HR_CAUTION' || zone === 'CAUTION') {
    return {
      stroke: '#FBBF24',
      glow: 'rgba(245, 158, 11, 0.50)',
      badgeBg: 'bg-amber-500/20 border-amber-400/70 text-amber-200',
      pillBg: 'bg-amber-500 hover:bg-amber-600 border-amber-200 text-slate-950',
      cardBorder: 'border-amber-400/85 ring-1 ring-amber-400/35',
      numberColor: 'text-amber-300',
      heartColor: 'text-amber-400',
    };
  }
  if (zone === 'THERAPEUTIC' || zone === 'MODERATE') {
    return {
      stroke: '#34D399',
      glow: 'rgba(16, 185, 129, 0.50)',
      badgeBg: 'bg-emerald-500/20 border-emerald-400/70 text-emerald-200',
      pillBg: 'bg-emerald-600 hover:bg-emerald-700 border-emerald-300 text-white',
      cardBorder: 'border-emerald-400/80',
      numberColor: 'text-emerald-300',
      heartColor: 'text-emerald-400',
    };
  }
  return {
    stroke: '#38BDF8',
    glow: 'rgba(14, 165, 233, 0.50)',
    badgeBg: 'bg-sky-500/20 border-sky-400/70 text-sky-200',
    pillBg: 'bg-[#0284C7] hover:bg-[#0369A1] border-sky-300 text-white',
    cardBorder: 'border-sky-400/80',
    numberColor: 'text-sky-200',
    heartColor: 'text-sky-400',
  };
}

/**
 * 60FPS Real-Time Lead-II P-QRS-T ECG Oscilloscope Canvas powered directly by
 * `drtech_clinical_wasm.wasm` (`cardiac_engine_synthesize_ecg_strip_wasm`).
 */
export function RustLiveEcgCanvas({
  controller,
  strokeColor,
  glowColor,
  active = true,
  height = 56,
  windowSec = 2.6,
  className = '',
}: {
  controller: BleHeartRateMonitorController;
  strokeColor: string;
  glowColor: string;
  active?: boolean;
  height?: number;
  windowSec?: number;
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const strokeRef = useRef(strokeColor);
  const glowRef = useRef(glowColor);
  const activeRef = useRef(active);
  strokeRef.current = strokeColor;
  glowRef.current = glowColor;
  activeRef.current = active;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof window === 'undefined') return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let mounted = true;

    const draw = (nowMs: number) => {
      if (!mounted) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cssW = Math.max(80, canvas.clientWidth || 100);
      const cssH = Math.max(28, canvas.clientHeight || height);
      const targetW = Math.round(cssW * dpr);
      const targetH = Math.round(cssH * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, cssW, cssH);

      // Subtle medical ECG oscilloscope grid
      ctx.strokeStyle = activeRef.current
        ? 'rgba(56, 189, 248, 0.12)'
        : 'rgba(148, 163, 184, 0.10)';
      ctx.lineWidth = 1;
      const stepX = 16;
      const stepY = Math.max(10, cssH / 4);
      ctx.beginPath();
      for (let x = stepX; x < cssW; x += stepX) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, cssH);
      }
      for (let y = stepY; y < cssH; y += stepY) {
        ctx.moveTo(0, y);
        ctx.lineTo(cssW, y);
      }
      ctx.stroke();

      if (!activeRef.current) {
        // Inactive flatline when arm strap is disconnected or not worn on arm
        const midY = Math.round(cssH * 0.55) + 0.5;
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.42)';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(4, midY);
        ctx.lineTo(cssW - 4, midY);
        ctx.stroke();
        ctx.restore();
        return;
      }

      // Synthesize Lead-II P-QRS-T waveform directly in Rust SIMD128 WASM
      const samples = controller.synthesizeEcgStrip(nowMs / 1000, windowSec, 160);
      const n = samples.length;
      if (n >= 2) {
        const baselineY = cssH * 0.67;
        const ampY = cssH * 0.55;

        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = glowRef.current;
        ctx.lineWidth = 4.5;
        ctx.beginPath();
        for (let i = 0; i < n; i += 1) {
          const px = (i / (n - 1)) * (cssW - 6) + 2;
          const py = baselineY - samples[i] * ampY;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();

        const grad = ctx.createLinearGradient(0, 0, cssW, 0);
        grad.addColorStop(0, 'rgba(56, 189, 248, 0.18)');
        grad.addColorStop(0.28, strokeRef.current);
        grad.addColorStop(1, '#FFFFFF');
        ctx.strokeStyle = grad;
        ctx.lineWidth = 2.0;
        ctx.stroke();

        const lastX = cssW - 4;
        const lastY = baselineY - samples[n - 1] * ampY;
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(lastX, lastY, 2.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      ctx.restore();
      rafId = window.requestAnimationFrame(draw);
    };

    rafId = window.requestAnimationFrame(draw);
    return () => {
      mounted = false;
      window.cancelAnimationFrame(rafId);
    };
  }, [controller, active, height, windowSec]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="ble-rust-ecg-canvas"
      data-ecg-active={active ? 'true' : 'false'}
      aria-label="กราฟคลื่นชีพจรเรียลไทม์ Rust SIMD128"
      className={`block w-full rounded-lg bg-[#030D1F]/85 ${className}`}
      style={{ height: `${height}px` }}
    />
  );
}

/**
 * Compact Header Control Pill in Zone 1 of SmartRehabKioskUI.
 * One click opens the Bluetooth pairing / clinical telemetry control modal.
 */
export function BluetoothCardiacHeaderPill({
  state,
  onClick,
}: {
  state: BleCardiacMonitorState;
  onClick: () => void;
}) {
  const gate = evaluateCardiacArmStrapActive(state);
  const reading = state.reading;
  const bpm = gate.isActive && reading ? Math.round(reading.filteredBpm) : null;
  const palette = resolveZonePalette(
    reading?.zone ?? 'REST',
    reading?.safetyAlert ?? 'OK',
  );

  if (!gate.isActive) {
    const isWaitContact = gate.phase === 'WAIT_SKIN_CONTACT';
    return (
      <button
        type="button"
        data-testid="ble-hr-header-btn"
        onClick={onClick}
        className={`inline-flex items-center gap-1.5 font-extrabold text-xs sm:text-sm md:text-base px-3 py-1.5 rounded-xl cursor-pointer whitespace-nowrap border ${
          isWaitContact
            ? 'bg-amber-50 border-amber-400 text-amber-900 hover:bg-amber-100'
            : 'btn-azure-soft border-sky-300'
        }`}
      >
        {isWaitContact ? (
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
        ) : (
          <Bluetooth className="w-4 h-4 shrink-0 text-[#0284C7]" />
        )}
        <span>
          {isWaitContact
            ? 'สวมสายรัดให้แนบแขน'
            : state.status === 'connecting'
              ? 'กำลังเชื่อม BLE...'
              : 'สายรัดชีพจร BLE'}
        </span>
      </button>
    );
  }

  return (
    <button
      type="button"
      data-testid="ble-hr-header-btn"
      onClick={onClick}
      className={`inline-flex items-center gap-2 font-black text-xs sm:text-sm md:text-base px-3 py-1.5 rounded-xl border-2 shadow-sm cursor-pointer whitespace-nowrap transition-colors ${palette.pillBg}`}
    >
      <HeartPulse
        className="w-4 h-4 shrink-0 animate-pulse"
        style={{
          animationDuration: bpm && bpm > 35 ? `${(60 / bpm).toFixed(2)}s` : '1s',
        }}
      />
      <span className="tabular-mono">{bpm !== null ? `${bpm} BPM` : '-- BPM'}</span>
      {state.batteryPct !== null && (
        <span className="hidden lg:inline-flex items-center gap-0.5 text-[11px] font-bold opacity-90">
          <Battery className="w-3.5 h-3.5" />
          {state.batteryPct}%
        </span>
      )}
    </button>
  );
}

/**
 * Ultra-Clean Left-Side BPM Number Badge ("ตัวเลขชีพจรด้านซ้ายมือ") powered by Rust SIMD128 WASM.
 * Matches the compact visual weight of the top-right ROM angle readout with zero clutter:
 * - Shows strictly `-- BPM` (inactive) whenever the Bluetooth arm strap is disconnected or not worn.
 * - Lights up with the live Rust-filtered BPM number once the arm strap is connected and worn.
 * - Click to open the full Bluetooth pairing, Rust ECG oscilloscope & HRV modal.
 */
export function BluetoothCardiacLiveHud({
  state,
  onOpenModal,
}: {
  state: BleCardiacMonitorState;
  controller?: BleHeartRateMonitorController;
  onOpenModal: () => void;
}) {
  const gate = evaluateCardiacArmStrapActive(state);
  const r = state.reading;
  const isActive = gate.isActive && r !== null;
  const bpm = isActive ? Math.round(r.filteredBpm) : null;
  const beatDurSec = bpm && bpm > 35 ? Math.max(0.32, Math.min(1.5, 60 / bpm)) : 1.0;

  const isAlert =
    isActive &&
    (r.safetyAlert === 'OVEREXERTION_STOP' ||
      r.safetyAlert === 'RAPID_SPIKE_ALERT' ||
      r.safetyAlert === 'BRADYCARDIA_ALERT' ||
      r.zone === 'OVEREXERTION');
  const isCaution =
    (isActive && (r.safetyAlert === 'HIGH_HR_CAUTION' || r.zone === 'CAUTION')) ||
    gate.phase === 'WAIT_SKIN_CONTACT';

  const badgeTone = !isActive
    ? isCaution
      ? 'bg-amber-50/95 border-amber-500 text-amber-800'
      : 'bg-white/92 border-slate-300 text-slate-400'
    : isAlert
      ? 'bg-rose-50/96 border-rose-600 text-rose-700 ring-2 ring-rose-400/60'
      : isCaution
        ? 'bg-amber-50/96 border-amber-500 text-amber-800'
        : 'bg-white/96 border-emerald-500 text-emerald-700';

  const heartTone = !isActive
    ? isCaution
      ? 'text-amber-500'
      : 'text-slate-400'
    : isAlert
      ? 'text-rose-600'
      : isCaution
        ? 'text-amber-500'
        : 'text-rose-500';

  return (
    <button
      type="button"
      data-testid="ble-cardiac-live-hud"
      data-cardiac-active={isActive ? 'true' : 'false'}
      data-cardiac-phase={gate.phase}
      onClick={onOpenModal}
      aria-label={
        isActive
          ? `ชีพจร ${bpm} ครั้งต่อนาที กดเพื่อดูรายละเอียดสายรัด Bluetooth`
          : 'ยังไม่ได้สวมสายรัดแขน Bluetooth กดเพื่อเชื่อมต่อ'
      }
      className={`absolute top-3 left-3 z-20 inline-flex items-center gap-2 rounded-2xl border-[3px] px-4 sm:px-5 py-2 shadow-lg cursor-pointer transition-all hover:scale-[1.02] active:scale-[0.98] ${badgeTone}`}
    >
      <HeartPulse
        className={`w-6 h-6 sm:w-8 sm:h-8 shrink-0 ${isActive ? 'animate-pulse' : ''} ${heartTone}`}
        style={isActive ? { animationDuration: `${beatDurSec.toFixed(2)}s` } : undefined}
      />
      <span
        data-testid="ble-live-bpm-value"
        className="font-black text-3xl sm:text-4xl md:text-5xl tabular-mono leading-none tracking-tight"
      >
        {bpm !== null ? bpm : '--'}
      </span>
      <span className="text-sm sm:text-base font-black opacity-80 leading-none self-end pb-0.5">
        BPM
      </span>
    </button>
  );
}

/**
 * Full Bluetooth Cardiac Telemetry Pairing, Diagnostics & Elderly Safety Modal.
 */
export function BluetoothCardiacControlModal({
  open,
  state,
  controller,
  patientAgeYears,
  customMaxSafeBpm,
  onChangeAge,
  onChangeCustomMaxSafeBpm,
  onClose,
}: {
  open: boolean;
  state: BleCardiacMonitorState;
  controller: BleHeartRateMonitorController;
  patientAgeYears: number;
  customMaxSafeBpm: number;
  onChangeAge: (age: number) => void;
  onChangeCustomMaxSafeBpm: (bpm: number) => void;
  onClose: () => void;
}) {
  if (!open) return null;

  const gate = evaluateCardiacArmStrapActive(state);
  const isLive =
    state.status === 'connected' ||
    state.status === 'simulating' ||
    state.status === 'reconnecting';
  const r = state.reading;
  const palette = resolveZonePalette(r?.zone ?? 'REST', r?.safetyAlert ?? 'OK');
  const tanakaMax = Math.round(208 - 0.7 * patientAgeYears);
  const autoSafeCeiling = Math.max(100, Math.min(185, Math.round(tanakaMax * 0.85)));

  const simPresets: Array<{ id: CardiacSimulationPreset; label: string; sub: string }> = [
    { id: 'unworn', label: 'ยังไม่สวม (หลอดปิด)', sub: 'ทดสอบล็อก' },
    { id: 'normal', label: 'พักผ่อน ~74 BPM', sub: 'โซนปกติ' },
    { id: 'therapeutic', label: 'กายภาพ ~104 BPM', sub: 'โซนเหมาะสม' },
    { id: 'overexertion', label: 'ชีพจรสูง ~144 BPM', sub: 'ทดสอบเตือนพัก' },
  ];

  return (
    <div
      data-testid="ble-cardiac-control-modal"
      role="dialog"
      aria-modal="true"
      aria-label="เชื่อมต่อและตั้งค่าสายรัดวัดชีพจร Bluetooth"
      className="fixed inset-0 z-[70] flex items-center justify-center bg-[#071E44]/60 p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-2xl max-h-[92dvh] overflow-y-auto rounded-3xl border-2 border-sky-200 bg-gradient-to-b from-[#F4FAFF] via-white to-[#EEFBF7] p-5 sm:p-6 shadow-2xl text-[#071E44]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#0284C7] to-[#10B981] text-white shadow-md">
              <HeartPulse className="h-7 w-7" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-xl sm:text-2xl font-black text-[#071E44] leading-tight">
                  สายรัดวัดชีพจร Bluetooth (BLE)
                </h2>
                <span className="inline-flex items-center gap-1 rounded-full bg-sky-100 border border-sky-300 px-2.5 py-0.5 text-xs font-black text-[#0369A1]">
                  <Cpu className="w-3.5 h-3.5" />
                  Rust SIMD128 Engine
                </span>
              </div>
              <p className="text-sm font-semibold text-slate-600 mt-0.5">
                ถอดรหัสสัญญาณ BLE 0x180D / 0x2A37 วิเคราะห์ HRV และเฝ้าระวังชีพจรผู้สูงอายุแบบเรียลไทม์
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="ปิดหน้าต่างสายรัดชีพจร"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Error / Status Banner */}
        {state.errorMessageTh && (
          <div
            role="alert"
            className="mb-4 flex items-start gap-2.5 rounded-2xl border-2 border-amber-300 bg-amber-50 px-4 py-3 text-sm font-bold text-amber-950"
          >
            <AlertTriangle className="h-5 w-5 shrink-0 text-amber-600 mt-0.5" />
            <span>{state.errorMessageTh}</span>
          </div>
        )}

        {/* Live Dark Medical Oscilloscope Preview */}
        <div className="rounded-2xl border-2 border-slate-700/80 bg-[#051226] p-4 text-white shadow-inner mb-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
            <div className="flex items-center gap-2.5">
              <HeartPulse
                className={`h-8 w-8 ${isLive ? `animate-pulse ${palette.heartColor}` : 'text-slate-500'}`}
              />
              <div>
                <div className="flex items-baseline gap-1.5">
                  <span className={`text-4xl sm:text-5xl font-black tabular-mono leading-none ${isLive ? palette.numberColor : 'text-slate-400'}`}>
                    {r && r.filteredBpm > 0 ? Math.round(r.filteredBpm) : '--'}
                  </span>
                  <span className="text-base font-extrabold text-slate-300">BPM</span>
                </div>
                <p className="text-xs font-bold text-sky-200/85 mt-0.5">
                  {state.deviceName
                    ? `${state.deviceName}${state.manufacturer ? ` • ${state.manufacturer}` : ''}`
                    : 'ยังไม่ได้เชื่อมต่อสายรัดข้อมือ'}
                </p>
              </div>
            </div>

            <div className="flex flex-col items-end gap-1">
              <span className={`rounded-full border px-3 py-1 text-xs font-black ${isLive ? palette.badgeBg : 'bg-slate-800 border-slate-600 text-slate-300'}`}>
                {r ? r.zoneLabelTh : 'พร้อมเชื่อมต่อ BLE'}
              </span>
              <div className="flex items-center gap-2 text-xs font-bold text-slate-300 tabular-mono">
                {state.batteryPct !== null && (
                  <span className="inline-flex items-center gap-1">
                    <Battery className="w-3.5 h-3.5 text-emerald-400" />
                    แบต {state.batteryPct}%
                  </span>
                )}
                {r && (
                  <span>
                    คุณภาพสัญญาณ {Math.round(r.signalQuality0To100)}%
                  </span>
                )}
              </div>
            </div>
          </div>

          <RustLiveEcgCanvas
            controller={controller}
            strokeColor={gate.isActive ? palette.stroke : '#38BDF8'}
            glowColor={gate.isActive ? palette.glow : 'rgba(56, 189, 248, 0.25)'}
            active={gate.isActive}
            height={78}
            windowSec={3.0}
          />

          {/* 6 Clinical Cardiology Metrics Grid */}
          <div className="mt-3 grid grid-cols-2 sm:grid-cols-3 gap-2">
            <div className="rounded-xl bg-white/6 border border-white/10 px-3 py-2">
              <p className="text-[11px] font-bold text-slate-300">ต่ำสุด / เฉลี่ย / สูงสุด</p>
              <p className="text-base sm:text-lg font-black text-white tabular-mono mt-0.5">
                {r && r.sampleCount > 0
                  ? `${Math.round(r.minBpm)} / ${Math.round(r.avgBpm)} / ${Math.round(r.maxBpm)}`
                  : '-- / -- / --'}
              </p>
            </div>
            <div className="rounded-xl bg-white/6 border border-white/10 px-3 py-2">
              <p className="text-[11px] font-bold text-slate-300">HRV (RMSSD / SDNN)</p>
              <p className="text-base sm:text-lg font-black text-emerald-300 tabular-mono mt-0.5">
                {r && r.rmssdMs > 0
                  ? `${r.rmssdMs.toFixed(0)} / ${r.sdnnMs.toFixed(0)} ms`
                  : '-- ms'}
              </p>
            </div>
            <div className="rounded-xl bg-white/6 border border-white/10 px-3 py-2">
              <p className="text-[11px] font-bold text-slate-300">เพดานปลอดภัย / %HRmax</p>
              <p className="text-base sm:text-lg font-black text-sky-300 tabular-mono mt-0.5">
                {r ? `${Math.round(r.safeCeilingBpm)} BPM (${Math.round(r.pctHrMax)}%)` : `${customMaxSafeBpm || autoSafeCeiling} BPM`}
              </p>
            </div>
            <div className="rounded-xl bg-white/6 border border-white/10 px-3 py-2">
              <p className="text-[11px] font-bold text-slate-300">ช่วง R-R ล่าสุด / pNN50</p>
              <p className="text-base sm:text-lg font-black text-cyan-200 tabular-mono mt-0.5">
                {r && r.latestRrMs > 0
                  ? `${Math.round(r.latestRrMs)} ms • ${Math.round(r.pnn50Pct)}%`
                  : '--'}
              </p>
            </div>
            <div className="rounded-xl bg-white/6 border border-white/10 px-3 py-2">
              <p className="text-[11px] font-bold text-slate-300">ดัชนีภาระหัวใจ (Stress)</p>
              <p className="text-base sm:text-lg font-black text-amber-300 tabular-mono mt-0.5">
                {r && r.sampleCount > 0 ? `${Math.round(r.stressIndex0To100)} / 100` : '--'}
              </p>
            </div>
            <div className="rounded-xl bg-white/6 border border-white/10 px-3 py-2">
              <p className="text-[11px] font-bold text-slate-300">เผาผลาญ / แนวโน้ม</p>
              <p className="text-base sm:text-lg font-black text-teal-200 tabular-mono mt-0.5">
                {r && r.sampleCount > 0
                  ? `${r.estimatedKcal.toFixed(1)} kcal • ${r.bpmSlopePerMin >= 0 ? '+' : ''}${r.bpmSlopePerMin.toFixed(0)}/m`
                  : '--'}
              </p>
            </div>
          </div>
        </div>

        {/* Primary Hardware BLE Connection Actions */}
        <div className="flex flex-col sm:flex-row gap-2.5 mb-4">
          <button
            type="button"
            data-testid="ble-connect-standard-btn"
            disabled={state.status === 'connecting'}
            onClick={() => void controller.connect({ scanAllBleDevices: false })}
            className="flex-1 inline-flex items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#0284C7] via-[#0EA5E9] to-[#10B981] px-5 py-3.5 text-base sm:text-lg font-black text-white shadow-lg hover:brightness-105 active:scale-[0.99] transition-all cursor-pointer disabled:opacity-60"
          >
            <Bluetooth className="h-5 w-5 shrink-0" />
            <span>
              {state.status === 'connecting'
                ? 'กำลังเปิดหน้าต่างค้นหาสายรัด...'
                : 'เชื่อมต่อสายรัดชีพจร Bluetooth'}
            </span>
          </button>

          {isLive ? (
            <button
              type="button"
              data-testid="ble-disconnect-btn"
              onClick={() => controller.disconnect()}
              className="inline-flex items-center justify-center gap-2 rounded-2xl border-2 border-rose-300 bg-rose-50 px-5 py-3.5 text-base font-black text-rose-700 hover:bg-rose-100 cursor-pointer"
            >
              <Square className="h-4 w-4 shrink-0" />
              <span>ตัดการเชื่อมต่อ</span>
            </button>
          ) : (
            <button
              type="button"
              data-testid="ble-connect-all-btn"
              disabled={state.status === 'connecting'}
              onClick={() => void controller.connect({ scanAllBleDevices: true })}
              className="inline-flex items-center justify-center gap-2 rounded-2xl border-2 border-sky-300 bg-white px-4 py-3.5 text-sm sm:text-base font-extrabold text-[#0369A1] hover:bg-sky-50 cursor-pointer"
            >
              <Radio className="h-4 w-4 shrink-0" />
              <span>สแกนทุกอุปกรณ์ BLE</span>
            </button>
          )}
        </div>

        {/* Elderly Safety Threshold Configuration */}
        <div className="rounded-2xl border-2 border-sky-100 bg-white p-4 mb-4">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-emerald-600" />
              <h3 className="text-base font-black text-[#071E44]">
                ตั้งค่าความปลอดภัยผู้สูงอายุ (สูตร Tanaka &amp; Karvonen)
              </h3>
            </div>
            {isLive && (
              <button
                type="button"
                onClick={() => controller.resetSessionStats()}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-extrabold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                รีเซ็ตสถิติ
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-xl bg-sky-50/70 border border-sky-200/80 px-3.5 py-2.5">
              <div className="flex items-center justify-between text-xs font-extrabold text-[#0369A1] mb-1.5">
                <span className="inline-flex items-center gap-1">
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  อายุผู้ป่วย
                </span>
                <span className="text-sm font-black tabular-mono">
                  {patientAgeYears} ปี (HRmax {tanakaMax})
                </span>
              </div>
              <input
                type="range"
                min={20}
                max={95}
                value={patientAgeYears}
                onChange={(e) => onChangeAge(Number(e.target.value))}
                className="w-full accent-[#0284C7] cursor-pointer"
              />
            </div>

            <div className="rounded-xl bg-emerald-50/70 border border-emerald-200/80 px-3.5 py-2.5">
              <p className="text-xs font-extrabold text-emerald-900 mb-1.5">
                เพดานแจ้งเตือนให้พัก (BPM)
              </p>
              <div className="flex flex-wrap gap-1.5">
                {[0, 120, 130, 140, 150].map((val) => {
                  const active = customMaxSafeBpm === val;
                  return (
                    <button
                      key={val}
                      type="button"
                      onClick={() => onChangeCustomMaxSafeBpm(val)}
                      className={`rounded-lg px-2.5 py-1 text-xs font-black cursor-pointer transition-colors ${
                        active
                          ? 'bg-emerald-600 text-white shadow-xs'
                          : 'bg-white border border-emerald-200 text-emerald-900 hover:bg-emerald-100'
                      }`}
                    >
                      {val === 0 ? `อัตโนมัติ (${autoSafeCeiling})` : `${val}`}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Built-in Rust Binary BLE Simulator for Instant Verification */}
        <div className="rounded-2xl border border-slate-200 bg-slate-50/90 p-3.5">
          <div className="flex items-center justify-between gap-2 mb-2">
            <span className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-black text-slate-700">
              <Activity className="w-4 h-4 text-[#0284C7]" />
              โหมดทดสอบจำลองสัญญาณ BLE (ส่งแพ็กเก็ต 0x2A37 เข้า Rust WASM จริง)
            </span>
            {state.status === 'simulating' && (
              <button
                type="button"
                onClick={() => controller.stopSimulation()}
                className="text-xs font-black text-rose-600 hover:underline cursor-pointer"
              >
                หยุดจำลอง
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {simPresets.map((p) => {
              const active = state.status === 'simulating' && state.simulationPreset === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  data-testid={`ble-sim-btn-${p.id}`}
                  onClick={() => controller.startSimulation(p.id)}
                  className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs sm:text-sm font-extrabold cursor-pointer transition-all ${
                    active
                      ? 'border-[#0284C7] bg-[#0284C7] text-white shadow-sm'
                      : 'border-slate-200 bg-white text-slate-700 hover:border-sky-300 hover:bg-sky-50'
                  }`}
                >
                  <Play className="w-3.5 h-3.5 shrink-0" />
                  <span>{p.label}</span>
                </button>
              );
            })}
          </div>
          <p className="mt-2.5 text-[11px] font-semibold text-slate-500 leading-relaxed">
            คำแนะนำ: สำหรับสายรัดข้อมือ/นาฬิกาบางรุ่น (เช่น Garmin, Amazfit, Coros, Mi Band, Coospo, Polar)
            ให้เปิดโหมด Broadcast Heart Rate บนสายรัดก่อนกดเชื่อมต่อ หากไม่พบในรายการแรกให้กดปุ่ม สแกนทุกอุปกรณ์ BLE
          </p>
        </div>
      </div>
    </div>
  );
}
