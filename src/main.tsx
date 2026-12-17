import React from 'react';
import { createRoot } from 'react-dom/client';
import { ClinicalI18nProvider } from '@drtechcares/clinical-i18n';
import App from './App';
import { ClinicalErrorBoundary } from './components/ClinicalErrorBoundary';
import { DrTechCareLogo } from './components/DrTechCareLogo';
import './index.css';
import { installGlobalTactileMotion } from './lib/globalTactileMotion';
import { initRustTurboRuntime } from './lib/rustTurboRuntime';

const CHUNK_RELOAD_KEY = 'drtech_chunk_reload_ts';
const CHUNK_ERROR_RE =
  /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|ChunkLoadError/i;

function recoverFromStaleChunk(): void {
  if (typeof window === 'undefined') return;
  try {
    const last = Number(window.sessionStorage.getItem(CHUNK_RELOAD_KEY) || '0');
    if (Date.now() - last < 15000) return;
    window.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
  } catch {
    // Proceed with single reload even if sessionStorage is restricted
  }
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('_r', String(Date.now()));
    window.location.replace(url.toString());
  } catch {
    window.location.reload();
  }
}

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

  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    recoverFromStaleChunk();
  });
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const msg = reason instanceof Error ? reason.message : String(reason || '');
    if (CHUNK_ERROR_RE.test(msg)) {
      recoverFromStaleChunk();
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

