import React from 'react';
import { createRoot } from 'react-dom/client';
import { ClinicalI18nProvider } from '@drtechcares/clinical-i18n';
import App from './App';
import { ClinicalErrorBoundary } from './components/ClinicalErrorBoundary';
import { DrTechCareLogo } from './components/DrTechCareLogo';
import './index.css';
import { installGlobalTactileMotion } from './lib/globalTactileMotion';
import { STALE_CHUNK_ERROR_RE, triggerStaleChunkReload } from './lib/lazyWithRetry';
import { initRustTurboRuntime } from './lib/rustTurboRuntime';

if (typeof window !== 'undefined') {
  // Strip any one-time cache-bust query parameter cleanly once booted
  try {
    const curUrl = new URL(window.location.href);
    if (curUrl.searchParams.has('_r')) {
      curUrl.searchParams.delete('_r');
      window.history.replaceState({}, '', `${curUrl.pathname}${curUrl.search}${curUrl.hash}`);
    }
  } catch {
    // Ignore history replace errors
  }

  window.addEventListener('vite:preloadError', () => {
    triggerStaleChunkReload();
  });
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const msg = reason instanceof Error ? reason.message : String(reason || '');
    if (STALE_CHUNK_ERROR_RE.test(msg)) {
      triggerStaleChunkReload();
    }
  });
}

installGlobalTactileMotion();
void initRustTurboRuntime();

const routeSuspenseFallback = (
  <div className="min-h-screen w-full flex flex-col items-center justify-center gap-4 bg-gradient-to-br from-white via-[#F0F9FF] to-[#E0F2FE] text-[#0B2545] p-6">
    <DrTechCareLogo variant="full" className="h-32 w-auto drop-shadow-[0_12px_24px_rgba(11,37,69,0.16)]" />
    <div className="h-10 w-10 rounded-full border-4 border-sky-200 border-t-[#0284C7] border-r-[#0B2545] animate-spin" />
    <div className="text-sm font-extrabold tracking-tight text-[#0F4C81]">กำลังโหลดระบบหมอเทค Dr.Tech.Care (Rust SIMD128)...</div>
  </div>
);

try {
  const rootEl = document.getElementById('root');
  if (!rootEl) {
    throw new Error('Root mount element #root not found');
  }
  createRoot(rootEl).render(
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
  (window as unknown as { __DRTECH_APP_MOUNTED__?: boolean }).__DRTECH_APP_MOUNTED__ = true;
} catch (bootErr) {
  const showDiag = (
    window as unknown as { __DRTECH_SHOW_BOOT_DIAGNOSTIC__?: (reason: string) => void }
  ).__DRTECH_SHOW_BOOT_DIAGNOSTIC__;
  showDiag?.(bootErr instanceof Error ? bootErr.message : String(bootErr || 'Boot error'));
}

