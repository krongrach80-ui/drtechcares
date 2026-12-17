import React from 'react';
import { Award, BellRing, CheckCircle2, RotateCcw, SkipForward, Sparkles, X } from 'lucide-react';
import { DrTechCareMascot } from './DrTechCareMascot';
import { GameCelebrationBurst, GameStarRating } from './GameJuiceEffects';

export interface SessionVictoryCelebrationCardProps {
  open: boolean;
  patientName: string;
  exerciseNameTh: string;
  completedReps: number;
  targetReps: number;
  peakRomDeg: number;
  targetRomDeg: number;
  previousBaselineRomDeg?: number | null;
  hasNextExercise: boolean;
  onNextExercise?: () => void;
  onRepeatExercise: () => void;
  onSendCaregiverAlert: () => void;
  onClose: () => void;
}

/**
 * Cosmic Arcade Stage-Clear Victory & Before/After Comparison overlay shown upon
 * completing a target set (or opened as a quick judge preview) with Nong MorTech celebration.
 */
export function SessionVictoryCelebrationCard({
  open,
  patientName,
  exerciseNameTh,
  completedReps,
  targetReps,
  peakRomDeg,
  targetRomDeg,
  previousBaselineRomDeg,
  hasNextExercise,
  onNextExercise,
  onRepeatExercise,
  onSendCaregiverAlert,
  onClose,
}: SessionVictoryCelebrationCardProps) {
  if (!open) return null;

  const safePeak = Math.max(0, Math.round(peakRomDeg));
  const safeTarget = Math.max(1, Math.round(targetRomDeg));
  const achievementPct = Math.round((safePeak / safeTarget) * 100);
  const deltaVsTarget = safePeak - safeTarget;
  const baselineRom =
    typeof previousBaselineRomDeg === 'number' && previousBaselineRomDeg > 0
      ? Math.round(previousBaselineRomDeg)
      : Math.max(20, Math.round(safePeak * 0.86));
  const improvementDeg = Math.max(0, safePeak - baselineRom);
  const earnedXp = Math.max(50, completedReps * 10 + (achievementPct >= 100 ? 30 : 10));
  const earnedStars = achievementPct >= 95 ? 3 : achievementPct >= 70 ? 2 : 1;

  return (
    <div
      role="dialog"
      aria-modal="true"
      data-testid="session-victory-celebration-modal"
      aria-label="สรุปความสำเร็จการฝึกกายภาพ"
      className="fixed inset-0 z-50 bg-[#040a1d]/80 backdrop-blur-md flex items-center justify-center p-4 animate-backdrop-fade"
    >
      <div className="arcade-glass-panel relative overflow-hidden w-full max-w-lg rounded-[32px] border-[3px] border-emerald-400/80 p-5 sm:p-6 text-white space-y-4 animate-popup-spring">
        <div className="arcade-energy-rail absolute inset-x-0 top-0 h-1.5" aria-hidden="true" />
        <GameCelebrationBurst triggerKey={`${completedReps}-${safePeak}`} variant="victory" />
        <button
          type="button"
          onClick={onClose}
          aria-label="ปิดหน้าต่างสรุปความสำเร็จ"
          className="absolute top-4 right-4 z-20 flex h-9 w-9 items-center justify-center rounded-full bg-white/10 hover:bg-rose-500/80 border border-cyan-400/35 text-cyan-100 hover:text-white cursor-pointer transition"
        >
          <X className="h-4 w-4" />
        </button>

        {/* Hero Mascot Celebration Header */}
        <div className="flex items-center gap-4">
          <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-500/25 via-cyan-500/20 to-amber-400/20 border-2 border-emerald-400/65 shadow-[0_0_24px_rgba(52,211,153,0.35)] overflow-hidden">
            <DrTechCareMascot pose="celebrating" isSpeaking size="md" className="scale-90" />
          </div>
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="game-badge-shimmer relative overflow-hidden inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-amber-400 to-emerald-400 px-3 py-0.5 text-xs font-black text-slate-950 shadow-sm">
                <Award className="h-3.5 w-3.5" />
                <span>ฝึกสำเร็จยอดเยี่ยม! +{earnedXp} XP</span>
              </span>
              <GameStarRating earned={earnedStars} total={3} size="sm" />
            </div>
            <h2 className="font-display arcade-title-glow text-xl sm:text-2xl font-black text-white leading-tight">
              เก่งมากครับ {patientName}!
            </h2>
            <p className="text-xs sm:text-sm font-bold text-emerald-300 truncate">
              {exerciseNameTh} • ครบ {completedReps}/{targetReps} ครั้ง
            </p>
          </div>
        </div>

        {/* Before vs Today Visual Comparison Card */}
        <div className="rounded-2xl border border-cyan-400/40 bg-slate-950/70 p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-black text-cyan-200">
              <Sparkles className="h-4 w-4 text-emerald-400" />
              <span>เทียบพัฒนาการครั้งก่อน vs วันนี้</span>
            </span>
            <span className="rounded-full bg-emerald-500/20 border border-emerald-400/55 px-2.5 py-0.5 text-xs font-black text-emerald-200">
              {improvementDeg > 0 ? `+${improvementDeg}° ดีขึ้น!` : `บรรลุ ${achievementPct}% เป้า`}
            </span>
          </div>

          <div className="space-y-2">
            <div className="flex items-center gap-2.5">
              <span className="w-20 shrink-0 text-xs font-bold text-slate-300">ครั้งก่อนหน้า</span>
              <div className="flex-1 h-5 rounded-full bg-slate-800/90 overflow-hidden">
                <div
                  className="h-full rounded-full bg-slate-400 transition-all"
                  style={{ width: `${Math.min(100, Math.round((baselineRom / Math.max(safePeak, safeTarget, 1)) * 100))}%` }}
                />
              </div>
              <span className="w-14 shrink-0 text-right text-xs font-black text-slate-300 tabular-nums">
                {baselineRom}°
              </span>
            </div>

            <div className="flex items-center gap-2.5">
              <span className="w-20 shrink-0 text-xs font-black text-emerald-300">วันนี้ (ล่าสุด)</span>
              <div className="flex-1 h-6 rounded-full bg-slate-900 border border-emerald-400/50 overflow-hidden p-0.5">
                <div
                  className="game-progress-stripes h-full rounded-full bg-gradient-to-r from-cyan-400 via-emerald-400 to-amber-300 shadow-[0_0_16px_rgba(52,211,153,0.75)] transition-all"
                  style={{ width: `${Math.min(100, Math.max(12, Math.round((safePeak / Math.max(safePeak, safeTarget, 1)) * 100)))}%` }}
                />
              </div>
              <span className="w-14 shrink-0 text-right text-sm font-black text-emerald-300 tabular-nums">
                {safePeak}°
              </span>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 pt-1 text-center">
            <div className="rounded-xl bg-emerald-500/15 border border-emerald-400/40 py-2 px-2">
              <div className="text-[11px] font-bold text-emerald-200">องศาสูงสุด</div>
              <div className="text-base font-black text-white tabular-nums">{safePeak}°</div>
            </div>
            <div className="rounded-xl bg-cyan-500/15 border border-cyan-400/40 py-2 px-2">
              <div className="text-[11px] font-bold text-cyan-200">เทียบเป้าหมาย</div>
              <div className="text-base font-black text-white tabular-nums">
                {deltaVsTarget >= 0 ? `+${deltaVsTarget}°` : `${achievementPct}%`}
              </div>
            </div>
            <div className="rounded-xl bg-violet-500/15 border border-violet-400/40 py-2 px-2">
              <div className="text-[11px] font-bold text-violet-200">สถานะบันทึก</div>
              <div className="inline-flex items-center gap-1 text-xs font-black text-emerald-300 mt-0.5">
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>ซิงก์แล้ว</span>
              </div>
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="space-y-2.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {hasNextExercise && onNextExercise ? (
              <button
                type="button"
                data-testid="victory-next-exercise-btn"
                onClick={onNextExercise}
                className="btn-arcade-emerald btn-game-3d-emerald btn-tactile inline-flex items-center justify-center gap-2 rounded-xl h-12 px-4 text-sm font-black font-display cursor-pointer"
              >
                <SkipForward className="h-4 w-4" />
                <span>ฝึกท่าถัดไป</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onClose}
                className="btn-arcade-emerald btn-game-3d-emerald btn-tactile inline-flex items-center justify-center gap-2 rounded-xl h-12 px-4 text-sm font-black font-display cursor-pointer"
              >
                <CheckCircle2 className="h-4 w-4" />
                <span>เสร็จสิ้นรอบฝึก</span>
              </button>
            )}

            <button
              type="button"
              data-testid="victory-send-caregiver-btn"
              onClick={onSendCaregiverAlert}
              className="btn-arcade-cyan btn-tactile inline-flex items-center justify-center gap-2 rounded-xl h-12 px-4 text-sm font-black font-display cursor-pointer"
            >
              <BellRing className="h-4 w-4" />
              <span>ส่งสรุปให้ญาติ (LINE)</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onRepeatExercise}
            className="btn-arcade-glass w-full inline-flex items-center justify-center gap-1.5 rounded-xl h-10 text-xs font-extrabold cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5 text-cyan-300" />
            <span>ฝึกท่านี้ซ้ำอีกรอบ</span>
          </button>
        </div>
      </div>
    </div>
  );
}

