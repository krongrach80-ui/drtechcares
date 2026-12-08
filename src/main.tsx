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
  <div className="min-h-screen w-full flex flex-col items-center justify-center gap-4 bg-gradient-to-br from-[#EAF8F5] via-[#EFF6FF] to-[#F8FAFC] text-[#0F4C81] p-6">
    <DrTechCareLogo variant="full" className="h-32 w-auto drop-shadow-md" />
    <div className="h-9 w-9 rounded-full border-4 border-sky-200 border-t-[#0F4C81] animate-spin" />
    <div className="text-sm font-extrabold tracking-tight">กำลังโหลดระบบหมอเทค Dr.Tech.Care (Rust SIMD128)...</div>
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

