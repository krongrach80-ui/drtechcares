import React from 'react';
import { AlertTriangle, Home, RotateCcw } from 'lucide-react';
import { DrTechCareLogo } from './DrTechCareLogo';

interface ClinicalErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

/**
 * Top-level React error boundary preventing white-screen crashes on Kiosk & Portal routes.
 */
export class ClinicalErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ClinicalErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
    };
  }

  static getDerivedStateFromError(error: unknown): ClinicalErrorBoundaryState {
    const message = error instanceof Error ? error.message : String(error || 'Unexpected UI error');
    return {
      hasError: true,
      errorMessage: message.slice(0, 240),
    };
  }

  componentDidCatch(error: unknown, errorInfo: React.ErrorInfo): void {
    if (typeof console !== 'undefined' && typeof console.error === 'function') {
      console.error('[ClinicalErrorBoundary]', error, errorInfo.componentStack);
    }
    const msg = error instanceof Error ? error.message : String(error || '');
    if (
      typeof window !== 'undefined' &&
      /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|ChunkLoadError/i.test(
        msg,
      )
    ) {
      try {
        const last = Number(window.sessionStorage.getItem('drtech_chunk_reload_ts') || '0');
        if (Date.now() - last >= 15000) {
          window.sessionStorage.setItem('drtech_chunk_reload_ts', String(Date.now()));
          window.location.reload();
        }
      } catch {
        // Keep safe error UI visible if storage is unavailable
      }
    }
  }

  private handleReload = (): void => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  private handleGoHome = (): void => {
    if (typeof window !== 'undefined') {
      window.location.assign('/');
    }
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        data-testid="clinical-error-boundary"
        className="animate-view-enter min-h-screen w-full bg-gradient-to-br from-white via-[#F0F9FF] to-[#E0F2FE] flex items-center justify-center p-6 text-[#0B2545] font-sans"
      >
        <div className="w-full max-w-lg rounded-3xl bg-white border-2 border-sky-200 shadow-[0_24px_60px_-16px_rgba(11,37,69,0.2)] p-7 sm:p-9 text-center space-y-5 animate-popup-spring">
          <div className="flex flex-col items-center gap-3">
            <DrTechCareLogo variant="full" className="h-20 w-auto drop-shadow-xs" />
            <div className="w-12 h-12 rounded-2xl bg-sky-50 border border-sky-200 text-[#0284C7] flex items-center justify-center shadow-inner">
              <AlertTriangle className="w-6 h-6" />
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="inline-block px-3 py-1 rounded-full bg-sky-50 border border-sky-200 text-[11px] font-extrabold tracking-wide text-[#0F4C81]">
              DR.TECH.CARE CLINICAL RECOVERY
            </span>
            <h1 className="text-xl sm:text-2xl font-black text-[#0B2545]">
              ระบบพบข้อขัดข้องชั่วคราว / Temporary Display Error
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              หน้าจอกำลังกู้คืนสถานะอย่างปลอดภัย ข้อมูลผู้ป่วยและบันทึกกายภาพบำบัดยังคงปลอดภัยในระบบ
            </p>
          </div>

          {this.state.errorMessage && (
            <div className="rounded-2xl border border-sky-200 bg-sky-50/60 px-4 py-3 text-left text-xs font-mono text-[#0F4C81] break-words">
              {this.state.errorMessage}
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-3 pt-1">
            <button
              type="button"
              onClick={this.handleReload}
              className="btn-azure-primary btn-azure-glow flex-1 inline-flex items-center justify-center gap-2 rounded-2xl text-white font-extrabold text-sm px-5 py-3.5 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4 shrink-0" />
              <span>รีโหลดหน้าเว็บ</span>
            </button>
            <button
              type="button"
              onClick={this.handleGoHome}
              className="btn-azure-white inline-flex items-center justify-center gap-2 rounded-2xl font-extrabold text-sm px-5 py-3.5 cursor-pointer"
            >
              <Home className="w-4 h-4 shrink-0 text-[#0284C7]" />
              <span>กลับหน้าหลัก</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
