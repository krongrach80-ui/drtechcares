import React from 'react';
import { createRoot } from 'react-dom/client';
import { ClinicalI18nProvider } from '@drtechcares/clinical-i18n';
import App from './App';
import { ClinicalErrorBoundary } from './components/ClinicalErrorBoundary';
import { DrTechCareLogo } from './components/DrTechCareLogo';
import './index.css';
import { installGlobalTactileMotion } from './lib/globalTactileMotion';
import { initRustTurboRuntime } from './lib/rustTurboRuntime';
import { initUiStyleMode } from './lib/uiStyleMode';

initUiStyleMode();
installGlobalTactileMotion();
void initRustTurboRuntime();

const routeSuspenseFallback = (
  <div className="min-h-screen w-full flex flex-col items-center justify-center gap-4 bg-gradient-to-br from-white via-[#F0F9FF] to-[#E0F2FE] text-[#0B2545] p-6">
    <DrTechCareLogo variant="full" className="h-32 w-auto drop-shadow-[0_12px_24px_rgba(11,37,69,0.16)]" />
    <div className="h-10 w-10 rounded-full border-4 border-sky-200 border-t-[#0284C7] border-r-[#0B2545] animate-spin" />
    <div className="text-sm font-extrabold tracking-tight text-[#0F4C81]">กำลังโหลดระบบหมอเทค Dr.Tech.Care (Rust SIMD128)...</div>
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

