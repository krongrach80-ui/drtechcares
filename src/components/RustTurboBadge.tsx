import React, { useEffect, useRef, useState } from 'react';
import { Cpu } from 'lucide-react';
import {
  getRustTurboSnapshot,
  initRustTurboRuntime,
  subscribeRustTurbo,
  type RustTurboStatusSnapshot,
} from '../lib/rustTurboRuntime';

export interface RustTurboBadgeProps {
  compact?: boolean;
  className?: string;
}

/**
 * Zero-re-render-storm live Rust SIMD128 Engine Telemetry Pill.
 * Displays active Rust WASM crate count (3/3) and updates live FPS directly on a DOM ref
 * so monitoring never triggers React re-renders.
 */
export const RustTurboBadge = React.memo(function RustTurboBadge({
  compact = false,
  className = '',
}: RustTurboBadgeProps) {
  const [status, setStatus] = useState<RustTurboStatusSnapshot>(() =>
    getRustTurboSnapshot(),
  );
  const [expanded, setExpanded] = useState(false);
  const fpsSpanRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    const unsub = subscribeRustTurbo(setStatus);
    void initRustTurboRuntime();
    return unsub;
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !expanded) return;
    let rafId = 0;
    let frames = 0;
    let lastTs = performance.now();
    const tick = (now: number) => {
      frames += 1;
      const elapsed = now - lastTs;
      if (elapsed >= 500) {
        const fps = Math.round((frames * 1000) / elapsed);
        if (fpsSpanRef.current) {
          fpsSpanRef.current.textContent = `${fps} FPS`;
        }
        frames = 0;
        lastTs = now;
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [expanded]);

  const allReady = status.loadedEngines === status.totalEngines;

  return (
    <div className={`relative inline-flex items-center ${className}`}>
      <button
        type="button"
        data-testid="rust-turbo-status-badge"
        onClick={() => setExpanded((v) => !v)}
        title="สถานะเครื่องยนต์ Rust SIMD128 WebAssembly"
        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-extrabold transition-colors cursor-pointer whitespace-nowrap ${
          allReady
            ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
            : 'border-sky-200 bg-sky-50 text-[#0F4C81] hover:bg-sky-100'
        }`}
      >
        <span
          className={`h-2 w-2 rounded-full ${
            allReady ? 'bg-emerald-500' : 'bg-sky-500'
          }`}
        />
        <Cpu className="h-3.5 w-3.5 shrink-0" />
        <span>
          {compact
            ? `Rust ${status.loadedEngines}/${status.totalEngines}`
            : `Rust SIMD128 (${status.loadedEngines}/${status.totalEngines})`}
        </span>
      </button>

      {expanded && (
        <div className="absolute right-0 top-full mt-2 z-50 w-72 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xl text-left text-xs space-y-2 animate-view-enter">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <span className="font-black text-slate-900">Rust SIMD128 Turbo Engine</span>
            <span
              ref={fpsSpanRef}
              className="rounded-md bg-emerald-50 border border-emerald-200 px-2 py-0.5 font-mono text-[11px] font-black text-emerald-700"
            >
              60 FPS
            </span>
          </div>
          <div className="space-y-1.5 font-semibold text-slate-700">
            <div className="flex items-center justify-between">
              <span>drtech-clinical-wasm</span>
              <span className={status.clinicalReady ? 'text-emerald-700 font-black' : 'text-slate-400'}>
                {status.clinicalReady ? `v${status.clinicalVersion} OK` : 'Loading'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span>drtech-pose-wasm</span>
              <span className={status.poseReady ? 'text-emerald-700 font-black' : 'text-slate-400'}>
                {status.poseReady ? `v${status.poseVersion} OK` : 'Loading'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span>drtech-face-wasm</span>
              <span className={status.faceReady ? 'text-emerald-700 font-black' : 'text-slate-400'}>
                {status.faceReady ? `v${status.faceVersion} OK` : 'Loading'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span>Off-Main-Thread Worker</span>
              <span className={status.workerReady ? 'text-emerald-700 font-black' : 'text-amber-700'}>
                {status.workerReady ? 'Active' : 'Direct WASM'}
              </span>
            </div>
          </div>
          <div className="flex items-center justify-between border-t border-slate-100 pt-2 text-[11px] text-slate-500 font-bold">
            <span>Boot: {status.bootMs || 1} ms</span>
            <span>
              Ops: {status.clinicalCalls} ({status.clinicalAvgUs} us)
            </span>
          </div>
        </div>
      )}
    </div>
  );
});

