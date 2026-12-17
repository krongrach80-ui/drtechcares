import React from 'react';
import { AlertTriangle, Home, RotateCcw } from 'lucide-react';
import { DrTechCareLogo } from './DrTechCareLogo';

interface ClinicalErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

const CHUNK_ERR_RE =
  /Failed to fetch dynamically imported module|Importing a module script failed|ChunkLoadError|Loading chunk \d+ failed|error loading dynamically imported module/i;
const CHUNK_RELOAD_GUARD_KEY = 'drtech_chunk_reload_v1';

/**
 * Top-level React error boundary preventing blank/white-screen crashes on Kiosk & Portal routes.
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
    if (typeof window !== 'undefined' && CHUNK_ERR_RE.test(msg)) {
      try {
        if (!window.sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY)) {
          window.sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, String(Date.now()));
          window.location.reload();
        }
      } catch {
        // Ignore storage restrictions
      }
    }
  }

  private handleReload = (): void => {
    if (typeof window !== 'undefined') {
      try {
        window.sessionStorage.removeItem(CHUNK_RELOAD_GUARD_KEY);
      } catch {
        // Ignore storage restrictions
      }
      window.location.reload();
    }
  };

  private handleGoHome = (): void => {
    if (typeof window !== 'undefined') {
      try {
        window.sessionStorage.removeItem(CHUNK_RELOAD_GUARD_KEY);
      } catch {
        // Ignore storage restrictions
      }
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
        className="arcade-arena-bg animate-view-enter min-h-screen w-full flex items-center justify-center p-6 text-white font-sans"
      >
        <div className="arcade-glass-panel relative w-full max-w-lg rounded-3xl border-2 border-cyan-400/50 shadow-2xl p-7 sm:p-9 text-center space-y-5 animate-popup-spring overflow-hidden">
          <div className="arcade-energy-rail absolute inset-x-0 top-0 h-1.5" aria-hidden="true" />
          <div className="flex flex-col items-center gap-3">
            <div className="rounded-3xl bg-white/95 px-5 py-2.5 shadow-[0_0_24px_rgba(56,189,248,0.45)] ring-2 ring-cyan-300/60">
              <DrTechCareLogo variant="full" className="h-20 w-auto" />
            </div>
            <div className="w-12 h-12 rounded-2xl bg-amber-500/20 border border-amber-400/55 text-amber-300 flex items-center justify-center shadow-inner">
              <AlertTriangle className="w-6 h-6" />
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="inline-block px-3 py-1 rounded-full bg-cyan-500/20 border border-cyan-400/45 text-[11px] font-extrabold tracking-wide text-cyan-200">
              DR.TECH.CARE CLINICAL RECOVERY
            </span>
            <h1 className="font-display text-xl sm:text-2xl font-black text-white">
              ระบบพบข้อขัดข้องชั่วคราว / Temporary Display Error
            </h1>
            <p className="text-xs sm:text-sm text-cyan-100/85 leading-relaxed">
              หน้าจอกำลังกู้คืนสถานะอย่างปลอดภัย ข้อมูลผู้ป่วยและบันทึกกายภาพบำบัดยังคงปลอดภัยในระบบ
            </p>
          </div>

          {this.state.errorMessage && (
            <div className="rounded-2xl border border-cyan-400/30 bg-slate-950/75 px-4 py-3 text-left text-xs font-mono text-amber-200 break-words">
              {this.state.errorMessage}
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-3 pt-1">
            <button
              type="button"
              onClick={this.handleReload}
              className="btn-arcade-emerald btn-tactile btn-primary-sheen flex-1 inline-flex items-center justify-center gap-2 rounded-2xl text-white font-extrabold text-sm px-5 py-3.5 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4 shrink-0" />
              <span>รีโหลดหน้าเว็บ</span>
            </button>
            <button
              type="button"
              onClick={this.handleGoHome}
              className="btn-arcade-glass btn-tactile inline-flex items-center justify-center gap-2 rounded-2xl font-extrabold text-sm px-5 py-3.5 cursor-pointer"
            >
              <Home className="w-4 h-4 shrink-0" />
              <span>กลับหน้าหลัก</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
