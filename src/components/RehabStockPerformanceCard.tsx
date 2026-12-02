import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CLINICAL_EXERCISES, parseExerciseCodeAndSide } from '@drtechcares/pose-engine';
import type { PatientClinicalAssessmentRecord } from '../types/clinicalAssessment';
import type { NormalizedCompletedCourseSession } from '../utils/courseClinicalScoring';
import { formatThaiShortDate } from '../utils/clinicalChartAnalytics';
import type {
  RehabStockDayPoint,
  RehabStockIndexSummary,
  StockScoreCalculationMode,
} from '../utils/rehabStockScoreEngine';
import type { DoctorClinicalBrief } from '../utils/doctorClinicalBrief';
import { GameRankBadge } from './GameJuiceEffects';

export interface RehabStockPerformanceCardProps {
  patientName: string;
  patientHn: string;
  stockIndex: RehabStockIndexSummary;
  completedSessions?: readonly NormalizedCompletedCourseSession[];
  assessments?: readonly PatientClinicalAssessmentRecord[];
  compact?: boolean;
  fillHeight?: boolean;
  doctorBrief?: DoctorClinicalBrief;
}

type StockChartStyle = 'AREA' | 'CANDLE';
type StockVisualView = 'EXERCISE_BARS' | 'DAILY_TREND';

export interface RealPerSetChartPoint {
  key: string;
  dateKey: string;
  setIndex: number;
  labelShortTh: string;
  exerciseNameTh: string;
  detailTh: string;
  pctVal: number;
  runningAvgVal: number;
  openVal: number;
  highVal: number;
  lowVal: number;
  closeVal: number;
  volumeReps: number;
  achievedRomDeg: number | null;
  targetRomDeg: number;
  accuracyPct: number | null;
}

function clampPct(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

function round1(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10) / 10;
}

function toLocalDateKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'unknown';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function formatFriendlyStockExerciseName(rawName: string, rawCode: string): string {
  const cleanRaw = String(rawName ?? '').trim();
  const isRawCodeLike = !cleanRaw || /^[A-Z0-9_]+$/.test(cleanRaw);
  let resolved = cleanRaw;
  if (isRawCodeLike || cleanRaw.includes('_')) {
    const parsed = parseExerciseCodeAndSide(rawCode || cleanRaw);
    const found = CLINICAL_EXERCISES.find(
      (ex) => ex.code.toUpperCase() === parsed.baseCode.toUpperCase(),
    );
    if (found) {
      resolved = found.name.th;
    }
  }
  const concise = resolved
    .replace(/^\[[^\]]+\]\s*/g, '')
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/\s*—\s*.*$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return concise || resolved.replace(/^\[[^\]]+\]\s*/g, '').trim() || rawCode;
}

function lookupTargetSpecs(
  exerciseCode: string,
  stockIndex: RehabStockIndexSummary,
): { targetRomDeg: number; targetReps: number } {
  const parsed = parseExerciseCodeAndSide(exerciseCode);
  const upperBase = parsed.baseCode.toUpperCase();
  const upperRaw = exerciseCode.trim().toUpperCase();
  const fromStock = stockIndex.prescribedExercises.find((spec) => {
    const sc = spec.exerciseCode.toUpperCase();
    return sc === upperRaw || sc === upperBase || parseExerciseCodeAndSide(sc).baseCode.toUpperCase() === upperBase;
  });
  if (fromStock) {
    return {
      targetRomDeg: fromStock.targetRomDeg > 0 ? fromStock.targetRomDeg : 90,
      targetReps: fromStock.targetReps > 0 ? fromStock.targetReps : 10,
    };
  }
  const catalog = CLINICAL_EXERCISES.find((ex) => ex.code.toUpperCase() === upperBase);
  return {
    targetRomDeg: catalog?.detection.targetMinDeg && catalog.detection.targetMinDeg > 0
      ? catalog.detection.targetMinDeg
      : 90,
    targetReps: 10,
  };
}

function computeRealSetPct(params: {
  achievedRomDeg: number | null;
  targetRomDeg: number;
  accuracyPct: number | null;
  completedReps: number;
  targetReps: number;
  isSmartMode: boolean;
}): number {
  const repPct =
    params.targetReps > 0
      ? clampPct((Math.max(0, params.completedReps) / params.targetReps) * 100)
      : 100;
  if (!params.isSmartMode) {
    return round1(repPct);
  }
  const romPct =
    params.achievedRomDeg !== null && Number.isFinite(params.achievedRomDeg) && params.targetRomDeg > 0
      ? clampPct((Math.max(0, params.achievedRomDeg) / params.targetRomDeg) * 100)
      : null;
  const accPct =
    params.accuracyPct !== null && Number.isFinite(params.accuracyPct) && params.accuracyPct > 0
      ? clampPct(params.accuracyPct)
      : null;

  if (romPct !== null && accPct !== null) {
    return round1(clampPct(0.45 * romPct + 0.35 * accPct + 0.2 * repPct));
  }
  if (romPct !== null) {
    return round1(clampPct(0.65 * romPct + 0.35 * repPct));
  }
  if (accPct !== null) {
    return round1(clampPct(0.65 * accPct + 0.35 * repPct));
  }
  return round1(repPct);
}

export function buildRealPerSetChartSeries(params: {
  stockIndex: RehabStockIndexSummary;
  completedSessions?: readonly NormalizedCompletedCourseSession[];
  assessments?: readonly PatientClinicalAssessmentRecord[];
  isSmartMode: boolean;
}): RealPerSetChartPoint[] {
  const { stockIndex, completedSessions, assessments, isSmartMode } = params;

  interface RawSetRow {
    key: string;
    dateKey: string;
    dateShortTh: string;
    exerciseNameTh: string;
    setPct: number;
    volumeReps: number;
    achievedRomDeg: number | null;
    targetRomDeg: number;
    accuracyPct: number | null;
  }

  const rawRows: RawSetRow[] = [];

  // 1. Prefer authentic completed exercise sets/sessions from Kiosk/Course history
  if (completedSessions && completedSessions.length > 0) {
    const sorted = completedSessions
      .slice()
      .sort((a, b) => new Date(a.assessedAt).getTime() - new Date(b.assessedAt).getTime())
      .slice(-16);

    sorted.forEach((sess, idx) => {
      const specs = lookupTargetSpecs(sess.exerciseCode, stockIndex);
      const romVal =
        sess.achievedRomDeg !== null && Number.isFinite(sess.achievedRomDeg) && sess.achievedRomDeg > 0
          ? sess.achievedRomDeg
          : null;
      const accVal =
        sess.accuracyScore !== null && Number.isFinite(sess.accuracyScore) && sess.accuracyScore > 0
          ? clampPct(sess.accuracyScore)
          : null;
      const repsVal = Math.max(0, Math.round(sess.completedReps || 0));
      const setPct = computeRealSetPct({
        achievedRomDeg: romVal,
        targetRomDeg: specs.targetRomDeg,
        accuracyPct: accVal,
        completedReps: repsVal > 0 ? repsVal : specs.targetReps,
        targetReps: specs.targetReps,
        isSmartMode,
      });
      rawRows.push({
        key: `set-sess-${sess.sourceSessionId || idx}`,
        dateKey: toLocalDateKey(sess.assessedAt),
        dateShortTh: formatThaiShortDate(sess.assessedAt),
        exerciseNameTh: formatFriendlyStockExerciseName(sess.exerciseNameTh, sess.exerciseCode),
        setPct,
        volumeReps: repsVal,
        achievedRomDeg: romVal,
        targetRomDeg: specs.targetRomDeg,
        accuracyPct: accVal,
      });
    });
  } else if (assessments && assessments.length > 0) {
    // 2. Fallback to authentic physical therapy clinical assessment visits
    const sorted = assessments
      .slice()
      .sort((a, b) => new Date(a.assessed_at).getTime() - new Date(b.assessed_at).getTime())
      .slice(-16);

    sorted.forEach((rec, idx) => {
      const specs = lookupTargetSpecs(rec.exercise_code, stockIndex);
      const targetRom = rec.target_rom_deg > 0 ? rec.target_rom_deg : specs.targetRomDeg;
      const romVal = Number.isFinite(rec.measured_rom_deg) ? rec.measured_rom_deg : null;
      const accVal =
        rec.accuracy_percent !== null &&
        rec.accuracy_percent !== undefined &&
        Number.isFinite(rec.accuracy_percent) &&
        rec.accuracy_percent > 0
          ? clampPct(rec.accuracy_percent)
          : null;
      const repsVal =
        rec.completed_reps !== null &&
        rec.completed_reps !== undefined &&
        Number.isFinite(rec.completed_reps) &&
        rec.completed_reps > 0
          ? Math.round(rec.completed_reps)
          : specs.targetReps;
      const setPct = computeRealSetPct({
        achievedRomDeg: romVal,
        targetRomDeg: targetRom,
        accuracyPct: accVal,
        completedReps: repsVal,
        targetReps: specs.targetReps,
        isSmartMode,
      });
      rawRows.push({
        key: `set-assess-${rec.id || idx}`,
        dateKey: toLocalDateKey(rec.assessed_at),
        dateShortTh: formatThaiShortDate(rec.assessed_at),
        exerciseNameTh: formatFriendlyStockExerciseName(rec.exercise_name_th, rec.exercise_code),
        setPct,
        volumeReps: repsVal,
        achievedRomDeg: romVal,
        targetRomDeg: targetRom,
        accuracyPct: accVal,
      });
    });
  } else if (stockIndex.points.length > 0) {
    // 3. Standalone fallback using real played exercise percentages from stockIndex
    const days = stockIndex.points.slice(-16);
    for (const day of days) {
      const played = day.exerciseBreakdown.filter((ex) => ex.played);
      if (played.length > 0) {
        for (const ex of played) {
          const setPct = round1(clampPct(isSmartMode ? ex.smartPct : ex.rawPct));
          rawRows.push({
            key: `set-day-${day.dateKey}-${ex.exerciseCode}`,
            dateKey: day.dateKey,
            dateShortTh: day.labelShortTh,
            exerciseNameTh: formatFriendlyStockExerciseName(ex.exerciseNameTh, ex.exerciseCode),
            setPct,
            volumeReps: ex.completedReps,
            achievedRomDeg: ex.achievedRomDeg,
            targetRomDeg: ex.targetRomDeg,
            accuracyPct: ex.accuracyPct > 0 ? ex.accuracyPct : null,
          });
        }
      } else {
        const pct = round1(clampPct(isSmartMode ? day.smartTotalPct : day.rawTotalPct));
        rawRows.push({
          key: `set-day-${day.dateKey}`,
          dateKey: day.dateKey,
          dateShortTh: day.labelShortTh,
          exerciseNameTh: 'ฝึกกายภาพบำบัด',
          setPct: pct,
          volumeReps: day.volumeReps,
          achievedRomDeg: null,
          targetRomDeg: 90,
          accuracyPct: day.avgAccuracyPct > 0 ? day.avgAccuracyPct : null,
        });
      }
    }
  }

  const trimmed = rawRows.slice(-16);
  let sumPct = 0;
  let prevPct: number | null = null;

  return trimmed.map((row, idx): RealPerSetChartPoint => {
    sumPct += row.setPct;
    const runningAvgVal = round1(sumPct / (idx + 1));
    const openVal = prevPct !== null ? prevPct : row.setPct;
    const closeVal = row.setPct;
    const highVal = Math.max(openVal, closeVal);
    const lowVal = Math.min(openVal, closeVal);
    prevPct = row.setPct;

    const setIndex = idx + 1;
    const metricParts: string[] = [];
    if (row.volumeReps > 0) metricParts.push(`${row.volumeReps} ครั้ง`);
    if (row.achievedRomDeg !== null) metricParts.push(`ROM ${row.achievedRomDeg.toFixed(0)}°`);
    if (row.accuracyPct !== null) metricParts.push(`แม่นยำ ${Math.round(row.accuracyPct)}%`);

    return {
      key: row.key,
      dateKey: row.dateKey,
      setIndex,
      labelShortTh: `เซตที่ ${setIndex}`,
      exerciseNameTh: row.exerciseNameTh,
      detailTh: `${row.dateShortTh} • เซตที่ ${setIndex}: ${row.exerciseNameTh}${
        metricParts.length > 0 ? ` (${metricParts.join(' • ')})` : ''
      } • ทำได้ ${row.setPct.toFixed(1)}% • เฉลี่ยรายเซต ${runningAvgVal.toFixed(1)}%`,
      pctVal: row.setPct,
      runningAvgVal,
      openVal,
      highVal,
      lowVal,
      closeVal,
      volumeReps: row.volumeReps,
      achievedRomDeg: row.achievedRomDeg,
      targetRomDeg: row.targetRomDeg,
      accuracyPct: row.accuracyPct,
    };
  });
}

export const RehabStockPerformanceCard = React.memo(function RehabStockPerformanceCard({
  patientName,
  patientHn,
  stockIndex,
  completedSessions,
  assessments,
  compact = false,
  fillHeight = false,
}: RehabStockPerformanceCardProps) {
  const [chartStyle, setChartStyle] = useState<StockChartStyle>('AREA');
  const [scoreMode, setScoreMode] = useState<StockScoreCalculationMode>('SMART_WEIGHTED');
  const [showAverageLine, setShowAverageLine] = useState<boolean>(true);
  const [showAdvancedControls, setShowAdvancedControls] = useState<boolean>(false);
  const [activeTrendKey, setActiveTrendKey] = useState<string | null>(null);
  const [manualVisualView, setManualVisualView] = useState<StockVisualView | null>(null);
  const [barChartPage, setBarChartPage] = useState<number>(0);
  const cardRootRef = useRef<HTMLDivElement | null>(null);

  const effectiveVisualView: StockVisualView = manualVisualView ?? 'DAILY_TREND';
  const isSmartMode = scoreMode === 'SMART_WEIGHTED';

  const realSetPoints = useMemo(
    () =>
      buildRealPerSetChartSeries({
        stockIndex,
        completedSessions,
        assessments,
        isSmartMode,
      }),
    [stockIndex, completedSessions, assessments, isSmartMode],
  );

  useEffect(() => {
    setBarChartPage(0);
    setActiveTrendKey(null);
  }, [realSetPoints.length, stockIndex.points.length]);

  const activePoint: RehabStockDayPoint | null = stockIndex.latestPoint;

  const averageSetPct = useMemo(() => {
    if (realSetPoints.length === 0) return 0;
    const sum = realSetPoints.reduce((acc, p) => acc + p.pctVal, 0);
    return round1(sum / realSetPoints.length);
  }, [realSetPoints]);

  const highStat = useMemo(
    () => (realSetPoints.length > 0 ? Math.max(...realSetPoints.map((p) => p.pctVal)) : null),
    [realSetPoints],
  );
  const lowStat = useMemo(
    () => (realSetPoints.length > 0 ? Math.min(...realSetPoints.map((p) => p.pctVal)) : null),
    [realSetPoints],
  );

  const latestSetDeltaPct = useMemo(() => {
    if (realSetPoints.length < 2) return null;
    const latest = realSetPoints[realSetPoints.length - 1];
    const prev = realSetPoints[realSetPoints.length - 2];
    return round1(latest.pctVal - prev.pctVal);
  }, [realSetPoints]);

  const headlineTrend: 'UP' | 'DOWN' | 'FLAT' =
    latestSetDeltaPct === null || Math.abs(latestSetDeltaPct) < 0.1
      ? 'FLAT'
      : latestSetDeltaPct > 0
        ? 'UP'
        : 'DOWN';

  const accentStroke = headlineTrend === 'DOWN' ? '#e11d48' : '#059669';

  // Pure 60FPS Dual-Pane SVG Geometry (Real Per-Set % Upper Pane + Rep Volume Lower Pane)
  const svgGeom = useMemo(() => {
    const nodes = realSetPoints;
    const minW = compact ? 560 : 640;
    const width = Math.max(minW, nodes.length > 8 ? nodes.length * 72 + 136 : minW);
    const height = compact ? 250 : 298;
    const padL = 62;
    const padR = 64;
    const padT = compact ? 24 : 28;
    const priceH = compact ? 132 : 164;
    const gapBetweenPanes = compact ? 16 : 18;
    const volTop = padT + priceH + gapBetweenPanes;
    const volH = compact ? 34 : 42;
    const innerPadX = 36;
    const plotW = width - padL - padR;
    const usableW = Math.max(40, plotW - innerPadX * 2);

    const maxVol = Math.max(10, ...nodes.map((n) => n.volumeReps));

    const yForPct = (pct: number) =>
      padT + priceH - (clampPct(pct) / 100) * priceH;

    const mapped = nodes.map((n, idx) => {
      const x =
        nodes.length === 1
          ? padL + plotW / 2
          : padL + innerPadX + (idx / Math.max(1, nodes.length - 1)) * usableW;
      const y = yForPct(n.pctVal);
      const yOpen = yForPct(n.openVal);
      const yHigh = yForPct(n.highVal);
      const yLow = yForPct(n.lowVal);
      const yClose = yForPct(n.closeVal);
      const yAvg = yForPct(n.runningAvgVal);
      const bullish = n.closeVal >= n.openVal;

      const volBarH = n.volumeReps > 0 ? Math.max(4, (n.volumeReps / maxVol) * volH) : 0;
      const volY = volTop + volH - volBarH;

      return {
        node: n,
        x,
        y,
        pctVal: n.pctVal,
        yOpen,
        yHigh,
        yLow,
        yClose,
        yAvg,
        bullish,
        volBarH,
        volY,
      };
    });

    const linePoints = mapped.map((m) => `${m.x.toFixed(1)},${m.y.toFixed(1)}`).join(' ');
    const avgPoints = mapped.map((m) => `${m.x.toFixed(1)},${m.yAvg.toFixed(1)}`).join(' ');
    const areaPoints =
      mapped.length > 0
        ? `${mapped[0].x.toFixed(1)},${(padT + priceH).toFixed(1)} ${linePoints} ${mapped[mapped.length - 1].x.toFixed(1)},${(padT + priceH).toFixed(1)}`
        : '';

    const candleW = Math.min(18, Math.max(8, usableW / Math.max(8, mapped.length * 2.2)));
    const volBarW = Math.min(22, Math.max(8, usableW / Math.max(8, mapped.length * 1.9)));

    return {
      width,
      height,
      padL,
      padR,
      padT,
      priceH,
      volTop,
      volH,
      plotW,
      maxVol,
      yForPct,
      mapped,
      linePoints,
      avgPoints,
      areaPoints,
      candleW,
      volBarW,
    };
  }, [realSetPoints, compact]);

  const activeMapped = useMemo(() => {
    if (svgGeom.mapped.length === 0) return null;
    if (activeTrendKey) {
      const foundKey = svgGeom.mapped.find((m) => m.node.key === activeTrendKey);
      if (foundKey) return foundKey;
    }
    return svgGeom.mapped[svgGeom.mapped.length - 1];
  }, [svgGeom.mapped, activeTrendKey]);

  const totalBreakdownItems = activePoint?.exerciseBreakdown.length ?? 0;
  const BAR_CHART_PER_PAGE = 9;
  const totalBarPages = Math.max(1, Math.ceil(totalBreakdownItems / BAR_CHART_PER_PAGE));
  const safeBarPage = Math.min(barChartPage, totalBarPages - 1);
  const visibleBarItems = activePoint
    ? activePoint.exerciseBreakdown.slice(
        safeBarPage * BAR_CHART_PER_PAGE,
        (safeBarPage + 1) * BAR_CHART_PER_PAGE,
      )
    : [];

  return (
    <div
      ref={cardRootRef}
      data-testid="rehab-stock-performance-card"
      className={
        fillHeight
          ? 'flex-1 min-h-0 h-full flex flex-col gap-2.5 overflow-hidden rounded-2xl border border-slate-200/90 bg-white p-3.5 shadow-[0_2px_14px_rgba(15,76,129,0.05)] animate-view-enter'
          : compact
            ? 'rounded-2xl border border-slate-200/90 bg-white p-4 shadow-sm space-y-3 animate-view-enter'
            : 'rounded-3xl border border-slate-200/90 bg-white p-5 shadow-md space-y-4 animate-view-enter'
      }
    >
      {/* Clean Balanced Executive Card Header — Real Per-Set Average Percentage */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2.5 pb-1">
        <div className="flex flex-wrap items-baseline gap-2.5 min-w-0">
          <span className="text-base sm:text-lg font-black tracking-tight text-slate-900">
            REHAB INDEX
          </span>
          <span className="sr-only">
            REHAB INDEX • {patientHn || 'PATIENT'} • {patientName}
          </span>
          <span className="text-slate-300 font-black">•</span>
          <span
            data-testid="stock-index-current-pct"
            className={`text-2xl sm:text-3xl font-black tracking-tight tabular-nums leading-none ${
              headlineTrend === 'DOWN' ? 'text-rose-600' : 'text-[#17725B]'
            }`}
          >
            {realSetPoints.length > 0 ? `${averageSetPct.toFixed(1)}%` : '0.0%'}
          </span>
          <span
            data-testid="stock-index-score-fraction"
            className="text-xs sm:text-sm font-bold text-slate-600 tabular-nums"
          >
            (เฉลี่ยรายเซต {realSetPoints.length} เซต • ฝึกแล้ว{' '}
            {activePoint
              ? `${activePoint.completedExercisesCount}/${activePoint.totalExercisesCount}`
              : `0/${stockIndex.totalPrescribedExercises}`}{' '}
            ท่า)
          </span>
          <span className="hidden 2xl:inline-flex">
            <GameRankBadge pct={realSetPoints.length > 0 ? averageSetPct : 0} />
          </span>
          {latestSetDeltaPct !== null && (
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-extrabold tabular-nums ${
                latestSetDeltaPct > 0
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : latestSetDeltaPct < 0
                    ? 'border-rose-200 bg-rose-50 text-rose-700'
                    : 'border-slate-200 bg-slate-50 text-slate-600'
              }`}
            >
              {latestSetDeltaPct >= 0 ? '+' : ''}
              {latestSetDeltaPct.toFixed(1)}%
            </span>
          )}
        </div>

        {/* Sleek Segmented View Switch + Compact Settings Toggle */}
        <div className="flex items-center gap-1.5 shrink-0">
          {realSetPoints.length > 0 && (
            <div className="inline-flex rounded-full border border-slate-200 bg-slate-100/90 p-0.5 text-xs font-black">
              <button
                type="button"
                data-testid="stock-view-daily-trend"
                onClick={() => setManualVisualView('DAILY_TREND')}
                className={`rounded-full px-3.5 py-1 cursor-pointer transition-all ${
                  effectiveVisualView === 'DAILY_TREND'
                    ? 'bg-[#1A537E] text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                ค่าเฉลี่ยรายเซต
              </button>
              <button
                type="button"
                data-testid="stock-view-exercise-bars"
                onClick={() => setManualVisualView('EXERCISE_BARS')}
                className={`rounded-full px-3.5 py-1 cursor-pointer transition-all ${
                  effectiveVisualView === 'EXERCISE_BARS'
                    ? 'bg-[#17856B] text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                แยกตามท่า
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => setShowAdvancedControls((v) => !v)}
            className={`rounded-full border px-3 py-1.5 text-xs font-bold cursor-pointer transition-colors ${
              showAdvancedControls
                ? 'border-sky-300 bg-sky-50 text-[#0F4C81]'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            ตั้งค่ากราฟ
          </button>
        </div>
      </div>

      {/* Collapsible Advanced Options */}
      <div
        hidden={!showAdvancedControls}
        className={
          showAdvancedControls
            ? 'shrink-0 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/80 px-2.5 py-1.5 text-xs font-extrabold'
            : 'hidden'
        }
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
            <button
              type="button"
              data-testid="stock-style-area"
              onClick={() => {
                setChartStyle('AREA');
                setManualVisualView('DAILY_TREND');
              }}
              className={`rounded-md px-2.5 py-1 cursor-pointer ${
                chartStyle === 'AREA' ? 'bg-[#0F4C81] text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              กราฟพื้นที่ (Area)
            </button>
            <button
              type="button"
              data-testid="stock-style-candle"
              onClick={() => {
                setChartStyle('CANDLE');
                setManualVisualView('DAILY_TREND');
              }}
              className={`rounded-md px-2.5 py-1 cursor-pointer ${
                chartStyle === 'CANDLE' ? 'bg-emerald-600 text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              แท่งเทียน (Candle)
            </button>
          </div>

          <div className="inline-flex rounded-lg border border-sky-200 bg-white p-0.5">
            <button
              type="button"
              data-testid="stock-mode-smart"
              onClick={() => setScoreMode('SMART_WEIGHTED')}
              className={`rounded-md px-2.5 py-1 cursor-pointer ${
                scoreMode === 'SMART_WEIGHTED' ? 'bg-emerald-600 text-white' : 'text-emerald-800'
              }`}
            >
              อัจฉริยะ (ROM+แม่นยำ)
            </button>
            <button
              type="button"
              data-testid="stock-mode-raw"
              onClick={() => setScoreMode('RAW_REPS')}
              className={`rounded-md px-2.5 py-1 cursor-pointer ${
                scoreMode === 'RAW_REPS' ? 'bg-[#0F4C81] text-white' : 'text-[#0F4C81]'
              }`}
            >
              เทียบจำนวนครั้ง (Reps %)
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowAverageLine((v) => !v)}
            className={`rounded-lg border px-2.5 py-1 cursor-pointer ${
              showAverageLine ? 'border-sky-300 bg-sky-50 text-[#0F4C81]' : 'border-slate-200 bg-white text-slate-500'
            }`}
          >
            เส้นค่าเฉลี่ยรายเซต
          </button>
        </div>

        <span className="text-slate-500 font-bold">
          สูงสุด {highStat !== null ? `${highStat.toFixed(1)}%` : '-'} • ต่ำสุด{' '}
          {lowStat !== null ? `${lowStat.toFixed(1)}%` : '-'} • เฉลี่ย{' '}
          {realSetPoints.length > 0 ? `${averageSetPct.toFixed(1)}%` : '-'}
        </span>
      </div>

      {/* FULL-WIDTH REAL PER-SET PERCENTAGE CHART ARENA */}
      {svgGeom.mapped.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center rounded-2xl border border-dashed border-sky-200 bg-slate-50/60 p-6 text-center space-y-2">
          <div className="text-base font-black text-slate-800">
            {stockIndex.totalPrescribedExercises > 0
              ? `พร้อมเริ่มเก็บสถิติ (${stockIndex.totalPrescribedExercises} ท่า • เฉลี่ยรายเซต 0-100%)`
              : 'ยังไม่มีข้อมูลการฝึกสำหรับผู้ป่วยรายนี้'}
          </div>
          <p className="text-sm text-slate-600 max-w-md">
            เมื่อผู้ป่วยฝึกหน้าตู้ Kiosk กราฟเปอร์เซ็นต์เฉลี่ยรายเซตจะแสดงที่นี่อัตโนมัติ
          </p>
        </div>
      ) : (
        <div
          className={
            fillHeight
              ? 'flex-1 min-h-0 flex flex-col gap-2 overflow-hidden'
              : compact
                ? 'space-y-2.5'
                : 'space-y-3.5'
          }
        >
          <div
            className={
              fillHeight
                ? 'flex-1 min-h-[260px] w-full overflow-hidden rounded-2xl border border-slate-200/80 bg-gradient-to-b from-[#FAFDFE] via-white to-[#F8FCFA] p-3.5 flex flex-col'
                : 'w-full overflow-x-auto rounded-2xl border border-slate-200/80 bg-gradient-to-b from-[#FAFDFE] via-white to-[#F8FCFA] p-3.5 flex flex-col'
            }
          >
            {effectiveVisualView === 'EXERCISE_BARS' && activePoint ? (
              <div
                data-testid="stock-single-day-exercise-bars"
                className="flex-1 min-h-0 flex flex-col gap-2.5 overflow-hidden"
              >
                <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b border-slate-100">
                  <div className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
                    <span className="text-sm font-black text-slate-900">
                      ผลฝึกแต่ละท่า • {activePoint.labelFullTh}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-[11px] font-extrabold">
                    <span className="inline-flex items-center gap-1.5 text-emerald-700">
                      <span className="h-2 w-2 rounded-full bg-emerald-500" />
                      ผ่านเกณฑ์ (80%+)
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-slate-500">
                      <span className="h-2 w-2 rounded-full bg-slate-300" />
                      รอฝึก
                    </span>
                    {totalBarPages > 1 && (
                      <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white p-0.5">
                        <button
                          type="button"
                          aria-label="ชุดท่าก่อนหน้า"
                          onClick={() => setBarChartPage((p) => (p - 1 + totalBarPages) % totalBarPages)}
                          className="px-2 py-0.5 text-xs font-black text-slate-700 hover:text-[#0F4C81] cursor-pointer"
                        >
                          &lt;
                        </button>
                        <span className="px-1.5 text-xs font-black text-slate-800 tabular-nums">
                          {safeBarPage + 1}/{totalBarPages}
                        </span>
                        <button
                          type="button"
                          aria-label="ชุดท่าถัดไป"
                          onClick={() => setBarChartPage((p) => (p + 1) % totalBarPages)}
                          className="px-2 py-0.5 text-xs font-black text-slate-700 hover:text-[#0F4C81] cursor-pointer"
                        >
                          &gt;
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto space-y-2 pr-0.5">
                  {visibleBarItems.map((ex, idx) => {
                    const rowIndex = safeBarPage * BAR_CHART_PER_PAGE + idx + 1;
                    const pctVal = isSmartMode ? ex.smartPct : ex.rawPct;
                    const clampedPct = clampPct(pctVal);
                    const friendlyTitle = formatFriendlyStockExerciseName(
                      ex.exerciseNameTh,
                      ex.exerciseCode,
                    );
                    const barColor = !ex.played
                      ? 'bg-slate-200'
                      : pctVal >= 80
                        ? 'bg-gradient-to-r from-emerald-500 to-teal-400'
                        : pctVal >= 60
                          ? 'bg-gradient-to-r from-[#0F4C81] to-sky-400'
                          : 'bg-gradient-to-r from-amber-500 to-orange-400';
                    return (
                      <div
                        key={ex.exerciseCode}
                        className={`rounded-xl border px-3 py-2 flex items-center gap-3 min-w-0 transition-colors ${
                          ex.played
                            ? 'border-emerald-200/70 bg-white hover:border-emerald-300 shadow-[0_1px_3px_rgba(15,23,42,0.03)]'
                            : 'border-slate-200/70 bg-slate-50/70'
                        }`}
                      >
                        <span
                          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-black tabular-nums ${
                            ex.played
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-slate-200/80 text-slate-500'
                          }`}
                        >
                          {rowIndex}
                        </span>

                        <div className="w-36 sm:w-48 shrink-0 text-xs sm:text-sm font-bold text-slate-900 truncate">
                          {friendlyTitle}
                        </div>

                        <div className="relative flex-1 h-7 rounded-full bg-slate-100 border border-slate-200/70 overflow-hidden">
                          <div
                            aria-hidden="true"
                            className="pointer-events-none absolute top-0 bottom-0 left-[80%] z-10 border-r-2 border-dashed border-sky-500/70"
                          />
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${barColor}`}
                            style={{ width: `${ex.played ? Math.max(10, clampedPct) : 0}%` }}
                          />
                          <div className="absolute inset-0 flex items-center justify-between px-3 text-xs font-black">
                            <span
                              className={
                                ex.played && clampedPct >= 34 ? 'text-white drop-shadow-2xs' : 'text-slate-500'
                              }
                            >
                              {ex.played ? `${pctVal.toFixed(0)}% • ${ex.completedReps}/${ex.targetReps} ครั้ง` : 'รอฝึก'}
                            </span>
                          </div>
                        </div>

                        <div className="w-24 sm:w-28 shrink-0 text-right">
                          {ex.played ? (
                            <span className="inline-block rounded-lg bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-xs font-black text-emerald-800 tabular-nums whitespace-nowrap">
                              {ex.achievedRomDeg !== null
                                ? `${ex.achievedRomDeg.toFixed(0)}° / ${Math.round(ex.targetRomDeg)}°`
                                : `${ex.accuracyPct}%`}
                            </span>
                          ) : (
                            <span className="inline-block rounded-lg bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-400">
                              รอฝึก
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="flex-1 min-h-0 flex flex-col gap-2">
                {/* Live Real-Data Set Strip */}
                {activeMapped && (
                  <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-100 bg-sky-50/60 px-3 py-1.5 text-xs">
                    <span className="font-extrabold text-[#0F4C81] leading-snug">
                      {activeMapped.node.detailTh}
                    </span>
                    <span className="shrink-0 rounded-full bg-white border border-emerald-200 px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-700 shadow-2xs">
                      เปอร์เซ็นต์จริงรายเซต ({realSetPoints.length} เซต)
                    </span>
                  </div>
                )}

                <svg
                  viewBox={`0 0 ${svgGeom.width} ${svgGeom.height}`}
                  preserveAspectRatio="xMidYMid meet"
                  className={fillHeight ? 'flex-1 w-full h-full max-h-full select-none' : 'w-full h-auto select-none'}
                  role="img"
                  aria-label="กราฟเปอร์เซ็นต์ที่ทำได้จริงเฉลี่ยในแต่ละเซต"
                >
                  <defs>
                    <linearGradient id="stockUpAreaGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#10b981" stopOpacity="0.16" />
                      <stop offset="75%" stopColor="#34d399" stopOpacity="0.04" />
                      <stop offset="100%" stopColor="#34d399" stopOpacity="0.0" />
                    </linearGradient>
                    <linearGradient id="stockDownAreaGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#e11d48" stopOpacity="0.18" />
                      <stop offset="75%" stopColor="#f43f5e" stopOpacity="0.04" />
                      <stop offset="100%" stopColor="#f43f5e" stopOpacity="0.0" />
                    </linearGradient>
                    <linearGradient id="stockMintColGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#65D0B1" stopOpacity="0.72" />
                      <stop offset="100%" stopColor="#A7E8D4" stopOpacity="0.45" />
                    </linearGradient>
                    <linearGradient id="stockMintColActiveGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#1A9C7E" stopOpacity="0.95" />
                      <stop offset="100%" stopColor="#34C29E" stopOpacity="0.82" />
                    </linearGradient>
                  </defs>

                  <rect
                    x={svgGeom.padL}
                    y={svgGeom.yForPct(100)}
                    width={svgGeom.plotW}
                    height={svgGeom.yForPct(80) - svgGeom.yForPct(100)}
                    fill="#10b981"
                    fillOpacity="0.10"
                  />
                  <rect
                    x={svgGeom.padL}
                    y={svgGeom.yForPct(80)}
                    width={svgGeom.plotW}
                    height={svgGeom.yForPct(60) - svgGeom.yForPct(80)}
                    fill="#0284c7"
                    fillOpacity="0.04"
                  />

                  {/* Clean Translucent Mint Column Bars Behind the Trend Line */}
                  {chartStyle === 'AREA' &&
                    svgGeom.mapped.map((m) => {
                      if (m.pctVal <= 0) return null;
                      const isSelected = activeMapped?.node.key === m.node.key;
                      const colW = Math.min(44, Math.max(18, (svgGeom.plotW / Math.max(3, svgGeom.mapped.length)) * 0.42));
                      const baseY = svgGeom.yForPct(0);
                      const colH = Math.max(6, baseY - m.y);
                      return (
                        <rect
                          key={`col-${m.node.key}`}
                          x={m.x - colW / 2}
                          y={m.y}
                          width={colW}
                          height={colH}
                          rx="8"
                          fill={isSelected ? 'url(#stockMintColActiveGrad)' : 'url(#stockMintColGrad)'}
                          pointerEvents="none"
                        />
                      );
                    })}

                  {/* Percentage Y-Axis Ticks (0% - 100% on both sides — Zero Points Scale) */}
                  {[0, 25, 50, 75, 100].map((pctTick) => {
                    const y = svgGeom.yForPct(pctTick);
                    return (
                      <g key={pctTick}>
                        <line
                          x1={svgGeom.padL}
                          y1={y}
                          x2={svgGeom.width - svgGeom.padR}
                          y2={y}
                          stroke={pctTick === 0 ? '#cbd5e1' : '#e2e8f0'}
                          strokeDasharray={pctTick === 0 ? undefined : '3 3'}
                          strokeWidth="1.2"
                        />
                        <text x={svgGeom.padL - 8} y={y + 4} textAnchor="end" fill="#475569" fontSize="12" fontWeight="800">
                          {pctTick}%
                        </text>
                        <text x={svgGeom.width - svgGeom.padR + 8} y={y + 4} textAnchor="start" fill="#334155" fontSize="12" fontWeight="800">
                          {pctTick}%
                        </text>
                      </g>
                    );
                  })}

                  <g>
                    <line
                      x1={svgGeom.padL}
                      y1={svgGeom.yForPct(80)}
                      x2={svgGeom.width - svgGeom.padR}
                      y2={svgGeom.yForPct(80)}
                      stroke="#0284c7"
                      strokeDasharray="6 4"
                      strokeWidth="1.6"
                      opacity="0.8"
                    />
                    <rect x={svgGeom.padL + 6} y={svgGeom.yForPct(80) - 20} width="138" height="17" rx="8" fill="#ffffff" fillOpacity="0.92" />
                    <text x={svgGeom.padL + 12} y={svgGeom.yForPct(80) - 8} textAnchor="start" fill="#0369a1" fontSize="11.5" fontWeight="900">
                      เกณฑ์ฟื้นตัวดีเยี่ยม 80%
                    </text>
                  </g>

                  {activeMapped && (
                    <g pointerEvents="none">
                      <line x1={activeMapped.x} y1={svgGeom.padT} x2={activeMapped.x} y2={svgGeom.volTop + svgGeom.volH} stroke="#64748b" strokeDasharray="3 3" strokeWidth="1.2" opacity="0.65" />
                      <line x1={svgGeom.padL} y1={activeMapped.y} x2={svgGeom.width - svgGeom.padR} y2={activeMapped.y} stroke={accentStroke} strokeDasharray="3 3" strokeWidth="1.2" opacity="0.65" />
                      <rect x={svgGeom.width - svgGeom.padR + 3} y={activeMapped.y - 11} width="58" height="22" rx="6" fill={accentStroke} />
                      <text x={svgGeom.width - svgGeom.padR + 32} y={activeMapped.y + 4} textAnchor="middle" fill="#ffffff" fontSize="11.5" fontWeight="900">
                        {activeMapped.pctVal.toFixed(1)}%
                      </text>
                    </g>
                  )}

                  {chartStyle === 'AREA' && (
                    <>
                      {svgGeom.areaPoints && svgGeom.mapped.length >= 2 && (
                        <polygon points={svgGeom.areaPoints} fill={headlineTrend === 'DOWN' ? 'url(#stockDownAreaGrad)' : 'url(#stockUpAreaGrad)'} />
                      )}
                      {svgGeom.mapped.length >= 2 && (
                        <polyline data-testid="stock-area-polyline" fill="none" stroke={accentStroke} strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" points={svgGeom.linePoints} />
                      )}
                    </>
                  )}

                  {chartStyle === 'CANDLE' &&
                    svgGeom.mapped.map((m) => {
                      const color = m.bullish ? '#059669' : '#e11d48';
                      const bodyTop = Math.min(m.yOpen, m.yClose);
                      const bodyH = Math.max(5, Math.abs(m.yClose - m.yOpen));
                      return (
                        <g key={`candle-${m.node.key}`} data-testid={`stock-candle-${m.node.key}`}>
                          <line x1={m.x} y1={m.yHigh} x2={m.x} y2={m.yLow} stroke={color} strokeWidth="2.2" />
                          <rect x={m.x - svgGeom.candleW / 2} y={bodyTop} width={svgGeom.candleW} height={bodyH} rx="3" fill={color} stroke={color} strokeWidth="1" />
                        </g>
                      );
                    })}

                  {showAverageLine && svgGeom.mapped.length >= 2 && (
                    <polyline data-testid="stock-ma3-polyline" fill="none" stroke="#0284c7" strokeWidth="2.2" strokeDasharray="6 4" strokeLinecap="round" strokeLinejoin="round" opacity="0.88" points={svgGeom.avgPoints} />
                  )}

                  <line x1={svgGeom.padL} y1={svgGeom.volTop - 6} x2={svgGeom.width - svgGeom.padR} y2={svgGeom.volTop - 6} stroke="#cbd5e1" strokeWidth="1.2" />
                  <text x={svgGeom.padL - 8} y={svgGeom.volTop + 16} textAnchor="end" fill="#475569" fontSize="11" fontWeight="800">
                    จำนวนครั้ง
                  </text>

                  {svgGeom.mapped.map((m) => {
                    const isSelected = activeMapped?.node.key === m.node.key;
                    const volFill = m.bullish ? '#10b981' : '#f43f5e';
                    const labelY = m.y < svgGeom.padT + 24 ? m.y + 24 : m.y - 14;
                    return (
                      <g
                        key={m.node.key}
                        onMouseEnter={() => setActiveTrendKey(m.node.key)}
                        onClick={() => setActiveTrendKey(m.node.key)}
                        className="cursor-pointer"
                      >
                        <rect x={m.x - 26} y={svgGeom.padT} width="52" height={svgGeom.volTop + svgGeom.volH - svgGeom.padT} fill="transparent" />
                        {m.volBarH > 0 && (
                          <rect x={m.x - svgGeom.volBarW / 2} y={m.volY} width={svgGeom.volBarW} height={m.volBarH} rx="4" fill={volFill} fillOpacity={isSelected ? '0.9' : '0.42'} />
                        )}
                        {chartStyle === 'AREA' && (
                          <>
                            {isSelected && <circle cx={m.x} cy={m.y} r="12" fill={accentStroke} fillOpacity="0.16" stroke={accentStroke} strokeWidth="1.4" />}
                            <circle cx={m.x} cy={m.y} r={isSelected ? '7' : '5'} fill={isSelected ? accentStroke : '#ffffff'} stroke={accentStroke} strokeWidth="2.8" />
                            <rect x={m.x - 24} y={labelY - 12} width="48" height="18" rx="9" fill={isSelected ? accentStroke : '#ffffff'} stroke={accentStroke} strokeWidth="1.4" opacity="0.98" />
                            <text x={m.x} y={labelY + 1} textAnchor="middle" fill={isSelected ? '#ffffff' : '#0f172a'} fontSize="11.5" fontWeight="900">
                              {m.pctVal.toFixed(0)}%
                            </text>
                          </>
                        )}
                        <text x={m.x} y={svgGeom.volTop + svgGeom.volH + 14} textAnchor="middle" fill="#475569" fontSize="11" fontWeight="800">
                          {m.node.volumeReps > 0 ? `${m.node.volumeReps} ครั้ง` : '-'}
                        </text>
                        <text x={m.x} y={svgGeom.volTop + svgGeom.volH + 29} textAnchor="middle" fill={isSelected ? '#0F4C81' : '#334155'} fontSize="11.5" fontWeight="900">
                          {m.node.labelShortTh}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
});
