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

const CHUNK_RELOAD_GUARD_KEY = 'drtech_chunk_reload_v1';

// Automatically recover once if a stale cached browser tries to load an outdated Vite chunk hash after a deploy
if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    try {
      const alreadyReloaded = window.sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY);
      if (!alreadyReloaded) {
        event.preventDefault();
        window.sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, String(Date.now()));
        window.location.reload();
      }
    } catch {
      // Ignore storage access restrictions
    }
  });
  // Clear guard once app boots cleanly
  window.setTimeout(() => {
    try {
      window.sessionStorage.removeItem(CHUNK_RELOAD_GUARD_KEY);
    } catch {
      // Ignore storage restrictions
    }
  }, 4000);
}

const routeSuspenseFallback = (
  <div className="arcade-arena-bg relative min-h-screen w-full overflow-hidden flex flex-col items-center justify-center gap-6 text-[#0B2545] p-6">
    <div className="arcade-cyber-grid pointer-events-none absolute inset-0 opacity-60" aria-hidden="true" />
    <div
      className="pointer-events-none absolute h-80 w-80 rounded-full bg-emerald-200/45 blur-3xl arcade-orb-drift"
      aria-hidden="true"
    />
    <div
      className="pointer-events-none absolute h-72 w-72 translate-x-24 translate-y-16 rounded-full bg-[#0F3460]/12 blur-3xl arcade-orb-drift-alt"
      aria-hidden="true"
    />
    <div className="arcade-glass-panel relative z-10 flex flex-col items-center gap-5 rounded-[2rem] px-10 py-8">
      <div className="arcade-energy-rail absolute inset-x-8 top-0 h-1.5 rounded-full" aria-hidden="true" />
      <div className="relative flex items-center justify-center">
        <span
          className="pointer-events-none absolute -inset-4 rounded-full border-2 border-dashed border-emerald-400/70 arcade-orbit-spin"
          aria-hidden="true"
        />
        <span
          className="pointer-events-none absolute -inset-7 rounded-full border border-[#0F3460]/25 arcade-orbit-spin-reverse"
          aria-hidden="true"
        />
        <div className="relative rounded-3xl bg-white px-5 py-3 shadow-md ring-2 ring-emerald-200">
          <DrTechCareLogo variant="full" className="relative h-24 sm:h-28 w-auto" />
        </div>
      </div>
      <div className="w-60 sm:w-72 space-y-2 text-center">
        <div className="h-3.5 w-full overflow-hidden rounded-full border border-emerald-300 bg-emerald-50 p-0.5 shadow-inner">
          <div className="game-progress-stripes h-full w-3/4 rounded-full bg-gradient-to-r from-[#0F3460] via-[#10B981] to-[#6EE7B7]" />
        </div>
        <div className="font-display text-sm sm:text-base font-extrabold tracking-wide text-[#0B2545]">
          กำลังเปิดสนามฟื้นฟูอัจฉริยะ หมอเทค Dr.Tech.Care...
        </div>
        <div className="inline-block rounded-full bg-emerald-50 border border-emerald-200 px-3 py-0.5 text-[11px] font-extrabold uppercase tracking-[0.18em] text-[#047857]">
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

