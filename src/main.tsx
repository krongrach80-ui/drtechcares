import React from 'react';
import { createRoot } from 'react-dom/client';
import { ClinicalI18nProvider } from '@drtechcares/clinical-i18n';
import App from './App';
import { ClinicalErrorBoundary } from './components/ClinicalErrorBoundary';
import { DrTechCareLogo } from './components/DrTechCareLogo';
import './index.css';
import { installGlobalTactileMotion } from './lib/globalTactileMotion';
import { initRustTurboRuntime } from './lib/rustTurboRuntime';

installGlobalTactileMotion();
void initRustTurboRuntime();

const routeSuspenseFallback = (
  <div className="arcade-arena-bg relative min-h-screen w-full overflow-hidden flex flex-col items-center justify-center gap-6 text-white p-6">
    <div className="arcade-cyber-grid pointer-events-none absolute inset-0 opacity-45" aria-hidden="true" />
    <div
      className="pointer-events-none absolute h-80 w-80 rounded-full bg-cyan-500/20 blur-3xl arcade-orb-drift"
      aria-hidden="true"
    />
    <div
      className="pointer-events-none absolute h-72 w-72 translate-x-24 translate-y-16 rounded-full bg-emerald-400/18 blur-3xl arcade-orb-drift-alt"
      aria-hidden="true"
    />
    <div className="relative z-10 flex flex-col items-center gap-5 rounded-[2rem] border border-cyan-400/35 bg-[#091632]/85 px-10 py-8 shadow-[0_24px_70px_-15px_rgba(6,182,212,0.45)] backdrop-blur-xl">
      <div className="arcade-energy-rail absolute inset-x-8 top-0 h-1 rounded-full" aria-hidden="true" />
      <div className="relative flex items-center justify-center">
        <span
          className="pointer-events-none absolute -inset-4 rounded-full border-2 border-dashed border-cyan-400/45 arcade-orbit-spin"
          aria-hidden="true"
        />
        <span
          className="pointer-events-none absolute -inset-7 rounded-full border border-emerald-400/30 arcade-orbit-spin-reverse"
          aria-hidden="true"
        />
        <DrTechCareLogo variant="full" className="relative h-28 sm:h-32 w-auto drop-shadow-[0_0_24px_rgba(56,189,248,0.5)]" />
      </div>
      <div className="w-60 sm:w-72 space-y-2 text-center">
        <div className="h-3 w-full overflow-hidden rounded-full border border-cyan-400/40 bg-slate-950/90 p-0.5 shadow-inner">
          <div className="game-progress-stripes h-full w-3/4 rounded-full bg-gradient-to-r from-cyan-400 via-emerald-400 to-amber-300 shadow-[0_0_16px_rgba(52,211,153,0.85)]" />
        </div>
        <div className="font-display text-sm sm:text-base font-extrabold tracking-wide text-cyan-100">
          กำลังเปิดสนามฟื้นฟูอัจฉริยะ หมอเทค Dr.Tech.Care...
        </div>
        <div className="text-[11px] font-bold uppercase tracking-[0.22em] text-emerald-300/90">
          AI REHAB ARENA • RUST SIMD128 ENGINE
        </div>
      </div>
    </div>
  </div>
);

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ClinicalErrorBoundary>
      <ClinicalI18nProvider initialLang="th">
        <React.Suspense fallback={routeSuspenseFallback}>
          <App />
        </React.Suspense>
      </ClinicalI18nProvider>
    </ClinicalErrorBoundary>
  </React.StrictMode>,
);

