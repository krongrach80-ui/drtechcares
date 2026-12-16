import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ClinicalLang } from '@drtechcares/clinical-i18n';
import type { ManagedExerciseRecord } from '@drtechcares/api-client';
import type { ExerciseSideCode } from '@drtechcares/pose-engine';
import { Camera, CheckCircle2, X } from 'lucide-react';
import type { ExercisePrescriptionOption } from '../hooks/useKioskSocket';
import { AnimatedRehabCoachModel, resolveCoachMotionKind } from './AnimatedRehabCoachModel';
import {
  parseExerciseDisplayMeta,
  resolveExerciseBodyPartGroup,
} from '../utils/exerciseDisplayMeta';

export interface ExercisePoseDemoSpec {
  maxRomDeg: number;
  targetMinDeg: number;
  targetPresetDeg: number;
  startRestMaxDeg: number;
  holdSec: number;
  targetReps: number;
  defaultViewMode: 'side' | 'front';
  defaultSide: ExerciseSideCode;
  canToggleSide: boolean;
  sliderLabel: Record<ClinicalLang, string>;
  prescription: ExercisePrescriptionOption;
}

/**
 * Computes exact per-exercise ROM range, target preset angle, default camera angle
 * ('side' vs 'front'), and AnimatedRehabCoachModel prescription so every one of the 15+
 * clinical exercises renders its own tailored pose demo and metrics cleanly.
 */
export function buildExercisePoseDemoSpec(
  exercise: ManagedExerciseRecord,
  lang: ClinicalLang,
): ExercisePoseDemoSpec {
  const det = exercise.detection;
  const maxRomDeg = Math.max(
    30,
    Math.round(det?.targetMaxDeg || det?.targetRomDeg || 180),
  );
  const rawMin = Math.round(det?.targetMinDeg || Math.round(maxRomDeg * 0.6));
  const targetPresetDeg =
    maxRomDeg >= 165 ? 120 : Math.min(maxRomDeg - 5, Math.max(20, rawMin));
  const targetMinDeg = Math.min(targetPresetDeg, rawMin);
  const startRestMaxDeg = Math.max(5, Math.round(det?.startRestMaxDeg || Math.round(maxRomDeg * 0.15)));
  const holdSec = Math.max(0.5, Number((det?.holdSec || 1.5).toFixed(1)));
  const targetReps = Math.max(4, Math.round(det?.defaultReps || 10));

  const meta = parseExerciseDisplayMeta(exercise, lang);
  const canToggleSide = meta.sideLabel === 'L/R';
  const defaultSide: ExerciseSideCode = !canToggleSide
    ? 'BOTH'
    : det?.side === 'left'
      ? 'LEFT'
      : 'RIGHT';

  const bodyPart = resolveExerciseBodyPartGroup(exercise);
  const targetJoint: ExercisePrescriptionOption['target_joint'] =
    bodyPart === 'neck_trunk'
      ? 'spine'
      : defaultSide === 'LEFT'
        ? 'left_shoulder'
        : 'right_shoulder';

  const prescription: ExercisePrescriptionOption = {
    exercise_id: exercise.code || exercise.id,
    base_code: exercise.code || exercise.id,
    catalog_exercise_id: exercise.id,
    effective_code: exercise.code || exercise.id,
    name_th: exercise.name?.th || exercise.code,
    name_en: exercise.name?.en || exercise.name?.th || exercise.code,
    target_joint: targetJoint,
    target_sets: det?.defaultSets || 2,
    target_reps: targetReps,
    target_rom_deg: maxRomDeg,
    hold_sec: holdSec,
    expected_plane: det?.expectedPlane,
    prescribed_side: defaultSide,
  };

  const kind = resolveCoachMotionKind(prescription);
  const defaultViewMode: 'side' | 'front' =
    kind === 'shoulder_flexion' ||
    kind === 'scap_protract' ||
    kind === 'clasped_forward_push' ||
    kind === 'elbow_flexion'
      ? 'side'
      : 'front';

  const sliderLabel: Record<ClinicalLang, string> =
    bodyPart === 'wrist'
      ? {
          th: 'ปรับองศาข้อมือและนิ้วมาสคอต',
          en: 'Adjust mascot wrist & finger angle',
          cn: '调节吉祥物手腕与手指角度',
        }
      : bodyPart === 'neck_trunk'
        ? {
            th: 'ปรับองศาคอและไหล่มาสคอต',
            en: 'Adjust mascot neck & shoulder angle',
            cn: '调节吉祥物颈肩角度',
          }
        : {
            th: 'ปรับองศาแขนมาสคอต',
            en: 'Adjust mascot arm angle',
            cn: '调节吉祥物手臂角度',
          };

  return {
    maxRomDeg,
    targetMinDeg,
    targetPresetDeg,
    startRestMaxDeg,
    holdSec,
    targetReps,
    defaultViewMode,
    defaultSide,
    canToggleSide,
    sliderLabel,
    prescription,
  };
}

export interface ExercisePoseDemoModalProps {
  open: boolean;
  exercise: ManagedExerciseRecord | null;
  lang: ClinicalLang;
  onClose: () => void;
  onLaunchRealCamera?: (exerciseCode: string) => void;
}

export const ExercisePoseDemoModal: React.FC<ExercisePoseDemoModalProps> = ({
  open,
  exercise,
  lang,
  onClose,
  onLaunchRealCamera,
}) => {
  const spec = useMemo(
    () => (exercise ? buildExercisePoseDemoSpec(exercise, lang) : null),
    [exercise, lang],
  );
  const meta = useMemo(
    () => (exercise ? parseExerciseDisplayMeta(exercise, lang) : null),
    [exercise, lang],
  );

  const [viewMode, setViewMode] = useState<'side' | 'front'>(
    () => spec?.defaultViewMode ?? 'side',
  );
  const [activeSide, setActiveSide] = useState<ExerciseSideCode>(
    () => spec?.defaultSide ?? 'RIGHT',
  );
  const [angleDeg, setAngleDeg] = useState(0);
  const [completedReps, setCompletedReps] = useState(0);
  const [isSimulatingRep, setIsSimulatingRep] = useState(false);

  const simRafRef = useRef<number>(0);

  // Reset modal state cleanly whenever a different exercise is opened
  useEffect(() => {
    if (simRafRef.current) {
      cancelAnimationFrame(simRafRef.current);
      simRafRef.current = 0;
    }
    setIsSimulatingRep(false);
    if (!spec) return;
    setViewMode(spec.defaultViewMode);
    setActiveSide(spec.defaultSide);
    setAngleDeg(0);
    setCompletedReps(0);
  }, [exercise?.id, exercise?.code, open, spec?.defaultViewMode, spec?.defaultSide]);

  // Escape key closes modal cleanly
  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    return () => {
      if (simRafRef.current) {
        cancelAnimationFrame(simRafRef.current);
        simRafRef.current = 0;
      }
    };
  }, []);

  if (!open || !exercise || !spec || !meta) {
    return null;
  }

  const maxRom = spec.maxRomDeg;
  const clampedAngle = Math.max(0, Math.min(maxRom, Math.round(angleDeg)));
  // Keep sub-degree float precision for silky 60-120FPS WebGL interpolation (never quantized to integer steps!)
  const manualProgress = maxRom > 0 ? Math.max(0, Math.min(1, angleDeg / maxRom)) : 0;

  const stageInfo = (() => {
    if (clampedAngle <= spec.startRestMaxDeg) {
      return {
        badge: lang === 'en' ? '1 Prepare' : lang === 'cn' ? '1 准备姿势' : '1 เตรียมท่า',
        short: lang === 'en' ? 'Prepare' : lang === 'cn' ? '准备' : 'เตรียมท่า',
      };
    }
    if (clampedAngle < spec.targetPresetDeg) {
      return {
        badge: lang === 'en' ? '2 Raising' : lang === 'cn' ? '2 抬起动作' : '2 กำลังเคลื่อนไหว',
        short: lang === 'en' ? 'Moving' : lang === 'cn' ? '移动中' : 'กำลังขยับ',
      };
    }
    if (clampedAngle < Math.round(maxRom * 0.94)) {
      return {
        badge:
          lang === 'en'
            ? `3 Target (Hold ${spec.holdSec}s)`
            : lang === 'cn'
              ? `3 达标 (保持 ${spec.holdSec}秒)`
              : `3 เป้าหมาย (ค้าง ${spec.holdSec} วิ)`,
        short: lang === 'en' ? 'Target' : lang === 'cn' ? '目标' : 'เป้าหมาย',
      };
    }
    return {
      badge: lang === 'en' ? '4 Full ROM' : lang === 'cn' ? '4 最大幅度' : '4 สุดช่วงมุม',
      short: lang === 'en' ? 'Full ROM' : lang === 'cn' ? '最大幅度' : 'สุดช่วง',
    };
  })();

  const resolvedActiveSide: ExerciseSideCode = spec.canToggleSide ? activeSide : spec.defaultSide;
  const sidePillLabel =
    resolvedActiveSide === 'BOTH'
      ? lang === 'en'
        ? 'Both (L+R)'
        : lang === 'cn'
          ? '双侧 (L+R)'
          : 'สองข้าง (L+R)'
      : resolvedActiveSide === 'LEFT'
        ? lang === 'en'
          ? 'Left (L)'
          : lang === 'cn'
            ? '左侧 (L)'
            : 'ซ้าย (L)'
        : lang === 'en'
          ? 'Right (R)'
          : lang === 'cn'
            ? '右侧 (R)'
            : 'ขวา (R)';

  const accuracyPct =
    completedReps > 0
      ? Math.min(100, 96 + Math.min(4, completedReps))
      : clampedAngle >= spec.targetPresetDeg
        ? 99
        : 98;

  const handleSimulateRep = () => {
    if (simRafRef.current) {
      cancelAnimationFrame(simRafRef.current);
      simRafRef.current = 0;
    }
    setIsSimulatingRep(true);
    const startTs = performance.now();
    const upMs = 1150;
    const holdMs = 1050;
    const downMs = 1000;
    const totalMs = upMs + holdMs + downMs;
    const quintic = (u: number) => {
      const c = Math.max(0, Math.min(1, u));
      return c * c * c * (c * (c * 6 - 15) + 10);
    };

    const tick = (now: number) => {
      const elapsed = now - startTs;
      if (elapsed < upMs) {
        const eased = quintic(elapsed / upMs);
        setAngleDeg(eased * maxRom);
      } else if (elapsed < upMs + holdMs) {
        setAngleDeg(maxRom);
      } else if (elapsed < totalMs) {
        const eased = quintic((elapsed - upMs - holdMs) / downMs);
        setAngleDeg((1 - eased) * maxRom);
      } else {
        setAngleDeg(0);
        setIsSimulatingRep(false);
        setCompletedReps((prev) => (prev >= spec.targetReps ? 1 : prev + 1));
        simRafRef.current = 0;
        return;
      }
      simRafRef.current = requestAnimationFrame(tick);
    };

    simRafRef.current = requestAnimationFrame(tick);
  };

  const handleManualAngle = (next: number) => {
    if (simRafRef.current) {
      cancelAnimationFrame(simRafRef.current);
      simRafRef.current = 0;
      setIsSimulatingRep(false);
    }
    setAngleDeg(Math.max(0, Math.min(maxRom, Math.round(next))));
  };

  const instructionText =
    (exercise.instruction?.[lang] || exercise.instruction?.th || meta.goal).trim();

  const labels =
    lang === 'en'
      ? {
          sideLabelPrefix: 'Training Side',
          sideView: 'Side View',
          frontView: 'Front View',
          liveCamera: 'Live Camera',
          mascotDemoPrefix: 'MorTech Demo',
          demoPoseLabel: 'Demo Pose:',
          presetPrepare: '0° Prepare',
          presetTarget: `${spec.targetPresetDeg}° Target`,
          presetFull: `${maxRom}° Full ROM`,
          guideTitle: 'Exercise Instructions',
          romLabel: 'Joint Angle (ROM)',
          romTarget: `Target: ${spec.targetPresetDeg}° - ${maxRom}°`,
          repsLabel: 'Completed Reps',
          accuracyLabel: `Accuracy ${accuracyPct}%`,
          simulateBtn: 'Simulate +1 Completed Rep',
          simulatingBtn: 'Simulating Full Pose...',
          closeBtn: 'Close Test Window',
        }
      : lang === 'cn'
        ? {
            sideLabelPrefix: '训练侧',
            sideView: '侧面视角',
            frontView: '正面视角',
            liveCamera: '真实摄像头',
            mascotDemoPrefix: '小医示范',
            demoPoseLabel: '示范姿势:',
            presetPrepare: '0° 准备',
            presetTarget: `${spec.targetPresetDeg}° 目标`,
            presetFull: `${maxRom}° 最大幅度`,
            guideTitle: '训练动作指导',
            romLabel: '关节角度 (ROM)',
            romTarget: `目标: ${spec.targetPresetDeg}° - ${maxRom}°`,
            repsLabel: '完成次数',
            accuracyLabel: `准确度 ${accuracyPct}%`,
            simulateBtn: '模拟完成 +1 次',
            simulatingBtn: '正在演示完整动作...',
            closeBtn: '关闭测试窗口',
          }
        : {
            sideLabelPrefix: 'ข้างที่ฝึก',
            sideView: 'มุมด้านข้าง',
            frontView: 'มุมด้านหน้า',
            liveCamera: 'เปิดกล้องจริง',
            mascotDemoPrefix: 'น้องหมอเทคสาธิต',
            demoPoseLabel: 'ท่าสาธิต:',
            presetPrepare: '0° เตรียมท่า',
            presetTarget: `${spec.targetPresetDeg}° เป้าหมาย`,
            presetFull: `${maxRom}° สุดช่วง`,
            guideTitle: 'คำแนะนำท่าฝึก',
            romLabel: 'มุมข้อต่อ (ROM)',
            romTarget: `เป้าหมาย: ${spec.targetPresetDeg}° - ${maxRom}°`,
            repsLabel: 'จำนวนครั้งสำเร็จ',
            accuracyLabel: `ความแม่นยำ ${accuracyPct}%`,
            simulateBtn: 'จำลองทำท่าสำเร็จ +1 ครั้ง',
            simulatingBtn: 'กำลังจำลองท่าทาง...',
            closeBtn: 'ปิดหน้าต่างทดสอบ',
          };

  const presetValues = [
    { key: 'prepare', angle: 0, text: labels.presetPrepare },
    { key: 'target', angle: spec.targetPresetDeg, text: labels.presetTarget },
    { key: 'full', angle: maxRom, text: labels.presetFull },
  ] as const;

  const activePresetKey =
    clampedAngle <= spec.startRestMaxDeg
      ? 'prepare'
      : clampedAngle >= Math.round(maxRom * 0.94)
        ? 'full'
        : Math.abs(clampedAngle - spec.targetPresetDeg) <= Math.max(15, Math.round(maxRom * 0.15))
          ? 'target'
          : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={meta.title}
      data-testid="exercise-pose-demo-modal"
      className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 animate-backdrop-fade"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-5xl max-h-[94dvh] overflow-y-auto rounded-[28px] bg-[#0F172A] border border-slate-700/70 shadow-2xl flex flex-col animate-popup-spring">
        {/* Top Dark Header Bar */}
        <header className="bg-[#162033] border-b border-slate-700/70 px-5 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <span className="mt-2 h-2.5 w-2.5 rounded-full bg-[#10B981] shadow-[0_0_10px_#10B981] shrink-0" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <h2
                  data-testid="pose-demo-modal-title"
                  className="text-base sm:text-lg font-black text-white leading-tight truncate"
                >
                  {meta.title}
                </h2>
                <span
                  data-testid="pose-demo-modal-code"
                  className="rounded-md bg-emerald-500/15 border border-emerald-400/30 px-2.5 py-0.5 font-mono text-[11px] sm:text-xs font-bold text-emerald-300 tracking-wide shrink-0"
                >
                  {exercise.code}
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5 truncate">
                {meta.goal} • {labels.sideLabelPrefix} ({meta.sideLabel})
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {/* Side / Front View Segmented Toggle */}
            <div
              className="inline-flex items-center rounded-xl bg-[#0B1220] border border-slate-700/80 p-1"
              role="group"
              aria-label="Camera perspective toggle"
            >
              <button
                type="button"
                data-testid="pose-demo-view-side-btn"
                onClick={() => setViewMode('side')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-extrabold transition cursor-pointer ${
                  viewMode === 'side'
                    ? 'bg-[#00A86B] text-white shadow-xs'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {labels.sideView}
              </button>
              <button
                type="button"
                data-testid="pose-demo-view-front-btn"
                onClick={() => setViewMode('front')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-extrabold transition cursor-pointer ${
                  viewMode === 'front'
                    ? 'bg-[#00A86B] text-white shadow-xs'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {labels.frontView}
              </button>
            </div>

            {onLaunchRealCamera && (
              <button
                type="button"
                data-testid="pose-demo-launch-live-camera-btn"
                onClick={() => {
                  onClose();
                  onLaunchRealCamera(exercise.code || exercise.id);
                }}
                className="h-9 px-3 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/35 text-emerald-300 text-xs font-extrabold inline-flex items-center gap-1.5 transition cursor-pointer"
                title={labels.liveCamera}
              >
                <Camera className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">{labels.liveCamera}</span>
              </button>
            )}

            <button
              type="button"
              data-testid="pose-demo-close-x-btn"
              onClick={onClose}
              aria-label={labels.closeBtn}
              className="w-9 h-9 rounded-xl bg-slate-800/90 hover:bg-slate-700 border border-slate-700/80 text-slate-300 hover:text-white flex items-center justify-center transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Main 2-Column Split Stage */}
        <div className="grid grid-cols-1 lg:grid-cols-12 flex-1 min-h-[460px]">
          {/* LEFT COLUMN: Bright White Interactive Nong MorTech Mascot Stage */}
          <div className="lg:col-span-7 bg-gradient-to-b from-white via-[#F8FAFC] to-[#CBD5E1]/65 p-5 flex flex-col justify-between relative overflow-hidden min-h-[410px]">
            {/* Top Overlay Pills */}
            <div className="flex items-start justify-between gap-3 z-10">
              <div className="flex flex-col items-start gap-2">
                <span
                  data-testid="pose-demo-stage-badge"
                  className="inline-flex items-center gap-2 rounded-full bg-[#00A86B] px-3.5 py-1.5 text-xs font-extrabold text-white shadow-sm"
                >
                  <span className="h-2 w-2 rounded-full bg-white shrink-0" />
                  <span>
                    {labels.mascotDemoPrefix} • {stageInfo.badge}
                  </span>
                </span>

                <button
                  type="button"
                  data-testid="pose-demo-side-pill"
                  disabled={!spec.canToggleSide}
                  onClick={() => {
                    if (!spec.canToggleSide) return;
                    setActiveSide((prev) => (prev === 'RIGHT' ? 'LEFT' : 'RIGHT'));
                  }}
                  title={
                    spec.canToggleSide
                      ? lang === 'en'
                        ? 'Click to switch Left / Right side'
                        : 'คลิกเพื่อสลับข้างซ้าย / ขวา'
                      : undefined
                  }
                  className={`inline-flex items-center gap-2 rounded-full bg-[#00A86B] px-4 py-1.5 text-sm font-black text-white shadow-sm transition ${
                    spec.canToggleSide
                      ? 'hover:bg-[#059669] cursor-pointer active:scale-95'
                      : 'cursor-default'
                  }`}
                >
                  <span className="h-2 w-2 rounded-full bg-white shrink-0" />
                  <span>{sidePillLabel}</span>
                </button>
              </div>

              <div
                data-testid="pose-demo-rom-pill"
                className="rounded-full bg-white border-2 border-[#0284C7] px-4 py-1.5 text-sm sm:text-base font-black text-slate-900 font-mono shadow-xs shrink-0"
              >
                0° → {maxRom}°
              </div>
            </div>

            {/* Center Interactive Otter Mascot + Soft Mint Halo */}
            <div className="relative flex-1 flex items-center justify-center my-2 min-h-[260px]">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute w-64 h-64 sm:w-72 sm:h-72 rounded-full bg-emerald-50/75 border border-dashed border-emerald-300/70"
              />
              <div className="relative z-10 w-full max-w-[330px] h-[270px] sm:h-[300px]">
                <AnimatedRehabCoachModel
                  exercise={spec.prescription}
                  targetSide={resolvedActiveSide}
                  manualProgress={manualProgress}
                  viewMode={viewMode}
                  hideEmbeddedChrome
                  className="w-full h-full"
                />
              </div>
            </div>

            {/* Bottom Floating Demo Preset Bar */}
            <div className="z-10 rounded-2xl bg-white border border-slate-200/90 shadow-sm px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs sm:text-sm font-bold text-slate-500">
                <span>{labels.demoPoseLabel} </span>
                <span className="font-black text-[#00A86B] tabular-nums">
                  {clampedAngle}° ({stageInfo.short})
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {presetValues.map((preset) => {
                  const active = activePresetKey === preset.key;
                  const isTarget = preset.key === 'target';
                  return (
                    <button
                      key={preset.key}
                      type="button"
                      data-testid={`pose-demo-preset-${preset.key}`}
                      onClick={() => handleManualAngle(preset.angle)}
                      className={`px-3 py-1 rounded-lg text-xs font-extrabold transition cursor-pointer ${
                        active
                          ? 'bg-[#00A86B] text-white shadow-xs'
                          : isTarget
                            ? 'bg-sky-50 hover:bg-sky-100 text-[#0284C7] border border-sky-200/80'
                            : 'bg-slate-100 hover:bg-slate-200/80 text-slate-600'
                      }`}
                    >
                      {preset.text}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* RIGHT COLUMN: Dark Navy Telemetry, Instructions, Slider & Simulation Controls */}
          <div className="lg:col-span-5 bg-[#0F172A] p-5 sm:p-6 flex flex-col justify-between gap-4 text-white">
            <div className="space-y-4">
              {/* Exercise Instructions */}
              <div>
                <h3 className="text-xs font-bold text-slate-400 mb-2">{labels.guideTitle}</h3>
                <div
                  data-testid="pose-demo-instructions"
                  className="rounded-2xl bg-[#182235] border border-slate-700/70 p-4 text-xs sm:text-sm font-medium text-slate-200 leading-relaxed"
                >
                  {instructionText}
                </div>
              </div>

              {/* 2 Metric Cards: ROM Angle & Completed Reps */}
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-2xl bg-[#182235] border border-slate-700/70 p-4">
                  <div className="text-xs font-semibold text-slate-400">{labels.romLabel}</div>
                  <div
                    data-testid="pose-demo-rom-value"
                    className="text-3xl sm:text-4xl font-black text-[#10B981] mt-1.5 tabular-nums leading-none"
                  >
                    {clampedAngle}°
                  </div>
                  <div className="text-[11px] sm:text-xs font-bold text-emerald-400/90 mt-2">
                    {labels.romTarget}
                  </div>
                </div>

                <div className="rounded-2xl bg-[#182235] border border-slate-700/70 p-4">
                  <div className="text-xs font-semibold text-slate-400">{labels.repsLabel}</div>
                  <div className="mt-1.5 flex items-baseline gap-1 leading-none">
                    <span
                      data-testid="pose-demo-rep-count"
                      className="text-3xl sm:text-4xl font-black text-[#38BDF8] tabular-nums"
                    >
                      {completedReps}
                    </span>
                    <span className="text-base sm:text-lg font-bold text-slate-400 tabular-nums">
                      / {spec.targetReps}
                    </span>
                  </div>
                  <div className="text-[11px] sm:text-xs font-semibold text-slate-400 mt-2">
                    {labels.accuracyLabel}
                  </div>
                </div>
              </div>

              {/* Angle Slider Control */}
              <div className="rounded-2xl bg-[#182235] border border-slate-700/70 p-4">
                <div className="flex items-center justify-between gap-2 text-xs mb-3">
                  <label
                    htmlFor="pose-demo-angle-slider"
                    className="font-bold text-slate-300"
                  >
                    {spec.sliderLabel[lang]}
                  </label>
                  <span className="font-mono font-bold text-slate-400">
                    0° — {maxRom}°
                  </span>
                </div>
                <input
                  id="pose-demo-angle-slider"
                  data-testid="pose-demo-angle-slider"
                  type="range"
                  min={0}
                  max={maxRom}
                  step={1}
                  value={clampedAngle}
                  onChange={(e) => handleManualAngle(Number(e.target.value))}
                  className="w-full h-2 rounded-full bg-slate-700 accent-[#10B981] cursor-pointer"
                />
              </div>
            </div>

            {/* Bottom Action Buttons */}
            <div className="space-y-2.5 pt-2">
              <button
                type="button"
                data-testid="pose-demo-simulate-rep-btn"
                disabled={isSimulatingRep}
                onClick={handleSimulateRep}
                className="btn-primary-sheen w-full h-12 rounded-xl bg-[#00A86B] hover:bg-[#059669] disabled:opacity-75 text-white font-extrabold text-sm inline-flex items-center justify-center gap-2 shadow-lg shadow-emerald-950/35 transition cursor-pointer active:scale-[0.99]"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{isSimulatingRep ? labels.simulatingBtn : labels.simulateBtn}</span>
              </button>

              <button
                type="button"
                data-testid="pose-demo-close-btn"
                onClick={onClose}
                className="w-full h-11 rounded-xl bg-[#182235] hover:bg-[#1E293B] border border-slate-700/80 text-slate-200 font-bold text-sm transition cursor-pointer"
              >
                {labels.closeBtn}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
