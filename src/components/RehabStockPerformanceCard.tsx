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
    return (
      sc === upperRaw ||
      sc === upperBase ||
      parseExerciseCodeAndSide(sc).baseCode.toUpperCase() === upperBase
    );
  });
  if (fromStock) {
    return {
      targetRomDeg: fromStock.targetRomDeg > 0 ? fromStock.targetRomDeg : 90,
      targetReps: fromStock.targetReps > 0 ? fromStock.targetReps : 10,
    };
  }
  const catalog = CLINICAL_EXERCISES.find((ex) => ex.code.toUpperCase() === upperBase);
  return {
    targetRomDeg:
      catalog?.detection.targetMinDeg && catalog.detection.targetMinDeg > 0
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
    params.achievedRomDeg !== null &&
    Number.isFinite(params.achievedRomDeg) &&
    params.targetRomDeg > 0
      ? clampPct((Math.max(0, params.achievedRomDeg) / params.targetRomDeg) * 100)
      : null;
  const accPct =
    params.accuracyPct !== null &&
    Number.isFinite(params.accuracyPct) &&
    params.accuracyPct > 0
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

  if (completedSessions && completedSessions.length > 0) {
    const sorted = completedSessions
      .slice()
      .sort((a, b) => new Date(a.assessedAt).getTime() - new Date(b.assessedAt).getTime())
      .slice(-16);

    sorted.forEach((sess, idx) => {
      const specs = lookupTargetSpecs(sess.exerciseCode, stockIndex);
      const romVal =
        sess.achievedRomDeg !== null &&
        Number.isFinite(sess.achievedRomDeg) &&
        sess.achievedRomDeg > 0
          ? sess.achievedRomDeg
          : null;
      const accVal =
        sess.accuracyScore !== null &&
        Number.isFinite(sess.accuracyScore) &&
        sess.accuracyScore > 0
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

    return {
      key: row.key,
      dateKey: row.dateKey,
      setIndex,
      labelShortTh: `เซตที่ ${setIndex}`,
      exerciseNameTh: row.exerciseNameTh,
      detailTh: `เซตที่ ${setIndex} • ${row.exerciseNameTh} — ${row.setPct.toFixed(1)}%${
        metricParts.length > 0 ? ` (${metricParts.join(' • ')})` : ''
      }`,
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

  const accentStroke =
    latestSetDeltaPct !== null && latestSetDeltaPct < -0.1 ? '#e11d48' : '#059669';

  // Clean Single-Pane Minimal SVG Geometry (Zero duplicate axes, zero overlapping labels, zero sub-chart clutter)
  const svgGeom = useMemo(() => {
    const nodes = realSetPoints;
    const minW = compact ? 560 : 640;
    const width = Math.max(minW, nodes.length > 8 ? nodes.length * 76 + 128 : minW);
    const height = compact ? 236 : 268;
    const padL = 52;
    const padR = 58;
    const padT = 36;
    const padB = 46;
    const priceH = height - padT - padB;
    const innerPadX = 48;
    const plotW = width - padL - padR;
    const usableW = Math.max(40, plotW - innerPadX * 2);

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
      };
    });

    const linePoints = mapped.map((m) => `${m.x.toFixed(1)},${m.y.toFixed(1)}`).join(' ');
    const avgPoints = mapped.map((m) => `${m.x.toFixed(1)},${m.yAvg.toFixed(1)}`).join(' ');
    const areaPoints =
      mapped.length > 0
        ? `${mapped[0].x.toFixed(1)},${(padT + priceH).toFixed(1)} ${linePoints} ${mapped[mapped.length - 1].x.toFixed(1)},${(padT + priceH).toFixed(1)}`
        : '';

    const candleW = Math.min(18, Math.max(8, usableW / Math.max(8, mapped.length * 2.2)));

    return {
      width,
      height,
      padL,
      padR,
      padT,
      priceH,
      plotW,
      yForPct,
      mapped,
      linePoints,
      avgPoints,
      areaPoints,
      candleW,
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
          ? 'flex-1 min-h-0 h-full flex flex-col gap-3 overflow-hidden rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs animate-view-enter'
          : compact
            ? 'rounded-2xl border border-slate-200/80 bg-white p-4 sm:p-5 shadow-2xs space-y-3 animate-view-enter'
            : 'rounded-3xl border border-slate-200/80 bg-white p-5 sm:p-6 shadow-xs space-y-4 animate-view-enter'
      }
    >
      {/* Calm Minimal Header */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-2.5 min-w-0">
          <span className="text-sm sm:text-base font-black tracking-tight text-slate-800">
            REHAB INDEX
          </span>
          <span className="sr-only">
            REHAB INDEX • {patientHn || 'PATIENT'} • {patientName}
          </span>
          <span
            data-testid="stock-index-current-pct"
            className="text-2xl sm:text-3xl font-black tracking-tight tabular-nums leading-none text-[#17725B]"
          >
            {realSetPoints.length > 0 ? `${averageSetPct.toFixed(1)}%` : '0.0%'}
          </span>
          <span
            data-testid="stock-index-score-fraction"
            className="text-xs font-semibold text-slate-500 tabular-nums"
          >
            เฉลี่ยรายเซต {realSetPoints.length} เซต
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {realSetPoints.length > 0 && (
            <div className="inline-flex rounded-full border border-slate-200 bg-slate-50 p-0.5 text-xs font-bold">
              <button
                type="button"
                data-testid="stock-view-daily-trend"
                onClick={() => setManualVisualView('DAILY_TREND')}
                className={`rounded-full px-3 py-1 cursor-pointer transition-colors ${
                  effectiveVisualView === 'DAILY_TREND'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                รายเซต
              </button>
              <button
                type="button"
                data-testid="stock-view-exercise-bars"
                onClick={() => setManualVisualView('EXERCISE_BARS')}
                className={`rounded-full px-3 py-1 cursor-pointer transition-colors ${
                  effectiveVisualView === 'EXERCISE_BARS'
                    ? 'bg-[#17856B] text-white'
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
            className={`rounded-full border px-2.5 py-1 text-xs font-bold cursor-pointer transition-colors ${
              showAdvancedControls
                ? 'border-sky-300 bg-sky-50 text-[#0F4C81]'
                : 'border-slate-200 bg-white text-slate-500 hover:text-slate-800 hover:bg-slate-50'
            }`}
          >
            ตั้งค่า
          </button>
        </div>
      </div>

      {/* Collapsible Advanced Options */}
      <div
        hidden={!showAdvancedControls}
        className={
          showAdvancedControls
            ? 'shrink-0 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2 text-xs font-bold'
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
                chartStyle === 'AREA' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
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

          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
            <button
              type="button"
              data-testid="stock-mode-smart"
              onClick={() => setScoreMode('SMART_WEIGHTED')}
              className={`rounded-md px-2.5 py-1 cursor-pointer ${
                scoreMode === 'SMART_WEIGHTED' ? 'bg-emerald-600 text-white' : 'text-slate-700'
              }`}
            >
              อัจฉริยะ (ROM+แม่นยำ)
            </button>
            <button
              type="button"
              data-testid="stock-mode-raw"
              onClick={() => setScoreMode('RAW_REPS')}
              className={`rounded-md px-2.5 py-1 cursor-pointer ${
                scoreMode === 'RAW_REPS' ? 'bg-[#0F4C81] text-white' : 'text-slate-700'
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
            เส้นค่าเฉลี่ย
          </button>
        </div>

        <span className="text-slate-500 font-semibold tabular-nums">
          สูงสุด {highStat !== null ? `${highStat.toFixed(1)}%` : '-'} • ต่ำสุด{' '}
          {lowStat !== null ? `${lowStat.toFixed(1)}%` : '-'}
        </span>
      </div>

      {/* CLEAN SINGLE-PANE CHART AREA */}
      {svgGeom.mapped.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 bg-slate-50/40 p-6 text-center space-y-1.5">
          <div className="text-sm font-black text-slate-700">
            ยังไม่มีข้อมูลการฝึกสำหรับผู้ป่วยรายนี้
          </div>
          <p className="text-xs text-slate-500 max-w-md">
            เมื่อผู้ป่วยฝึกหน้าตู้ Kiosk กราฟเปอร์เซ็นต์เฉลี่ยรายเซตจะแสดงที่นี่อัตโนมัติ
          </p>
        </div>
      ) : effectiveVisualView === 'EXERCISE_BARS' && activePoint ? (
        <div
          data-testid="stock-single-day-exercise-bars"
          className="flex-1 min-h-0 flex flex-col gap-2.5 pt-1 overflow-hidden"
        >
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <span className="font-bold text-slate-700">
              ผลฝึกแต่ละท่า • {activePoint.labelFullTh}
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
                  ? 'bg-emerald-500'
                  : pctVal >= 60
                    ? 'bg-sky-500'
                    : 'bg-amber-500';
              return (
                <div
                  key={ex.exerciseCode}
                  className="rounded-xl border border-slate-100 bg-slate-50/50 px-3 py-2 flex items-center gap-3 min-w-0"
                >
                  <span className="text-xs font-bold text-slate-400 w-5 text-center tabular-nums">
                    {rowIndex}
                  </span>
                  <div className="w-36 sm:w-44 shrink-0 text-xs sm:text-sm font-bold text-slate-800 truncate">
                    {friendlyTitle}
                  </div>
                  <div className="relative flex-1 h-6 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${barColor}`}
                      style={{ width: `${ex.played ? Math.max(8, clampedPct) : 0}%` }}
                    />
                  </div>
                  <span className="w-16 shrink-0 text-right text-xs font-black text-slate-800 tabular-nums">
                    {ex.played ? `${pctVal.toFixed(0)}%` : 'รอฝึก'}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col gap-1.5">
          {/* Calm Single-Line Caption (Zero cluttered border box or duplicate right pill) */}
          {activeMapped && (
            <div className="text-xs font-semibold text-slate-500 px-0.5 truncate">
              {activeMapped.node.detailTh}
            </div>
          )}

          <div className="w-full overflow-x-auto">
            <svg
              viewBox={`0 0 ${svgGeom.width} ${svgGeom.height}`}
              preserveAspectRatio="xMidYMid meet"
              className={fillHeight ? 'flex-1 w-full h-full max-h-full select-none' : 'w-full h-auto select-none'}
              role="img"
              aria-label="กราฟเปอร์เซ็นต์ที่ทำได้จริงเฉลี่ยในแต่ละเซต"
            >
              <defs>
                <linearGradient id="stockUpAreaGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#10b981" stopOpacity="0.10" />
                  <stop offset="100%" stopColor="#10b981" stopOpacity="0.0" />
                </linearGradient>
                <linearGradient id="stockDownAreaGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#e11d48" stopOpacity="0.10" />
                  <stop offset="100%" stopColor="#e11d48" stopOpacity="0.0" />
                </linearGradient>
              </defs>

              {/* Subtle Horizontal Gridlines + Left-Only Percentage Axis */}
              {[0, 25, 50, 75, 100].map((pctTick) => {
                const y = svgGeom.yForPct(pctTick);
                return (
                  <g key={pctTick}>
                    <line
                      x1={svgGeom.padL}
                      y1={y}
                      x2={svgGeom.width - svgGeom.padR}
                      y2={y}
                      stroke={pctTick === 0 ? '#e2e8f0' : '#f1f5f9'}
                      strokeDasharray={pctTick === 0 ? undefined : '4 4'}
                      strokeWidth="1"
                    />
                    <text
                      x={svgGeom.padL - 10}
                      y={y + 4}
                      textAnchor="end"
                      fill="#94a3b8"
                      fontSize="11.5"
                      fontWeight="700"
                    >
                      {pctTick}%
                    </text>
                  </g>
                );
              })}

              {/* Subtle 80% Target Line with Clean Margin Label (Never overlaps any point or bar!) */}
              <g pointerEvents="none">
                <line
                  x1={svgGeom.padL}
                  y1={svgGeom.yForPct(80)}
                  x2={svgGeom.width - svgGeom.padR}
                  y2={svgGeom.yForPct(80)}
                  stroke="#93c5fd"
                  strokeDasharray="5 5"
                  strokeWidth="1.25"
                />
                <text
                  x={svgGeom.width - svgGeom.padR + 8}
                  y={svgGeom.yForPct(80) + 4}
                  textAnchor="start"
                  fill="#0284c7"
                  fontSize="11"
                  fontWeight="800"
                >
                  เป้า 80%
                </text>
              </g>

              {/* Soft Rounded Column Bars */}
              {chartStyle === 'AREA' &&
                svgGeom.mapped.map((m) => {
                  if (m.pctVal <= 0) return null;
                  const isSelected = activeMapped?.node.key === m.node.key;
                  const colW = Math.min(
                    34,
                    Math.max(16, (svgGeom.plotW / Math.max(4, svgGeom.mapped.length)) * 0.32),
                  );
                  const baseY = svgGeom.yForPct(0);
                  const colH = Math.max(4, baseY - m.y);
                  return (
                    <rect
                      key={`col-${m.node.key}`}
                      x={m.x - colW / 2}
                      y={m.y}
                      width={colW}
                      height={colH}
                      rx="7"
                      fill={isSelected ? '#10b981' : '#d1fae5'}
                      fillOpacity={isSelected ? '0.88' : '0.85'}
                      pointerEvents="none"
                    />
                  );
                })}

              {/* Trend Area + Smooth Line */}
              {chartStyle === 'AREA' && (
                <>
                  {svgGeom.areaPoints && svgGeom.mapped.length >= 2 && (
                    <polygon
                      points={svgGeom.areaPoints}
                      fill={
                        latestSetDeltaPct !== null && latestSetDeltaPct < -0.1
                          ? 'url(#stockDownAreaGrad)'
                          : 'url(#stockUpAreaGrad)'
                      }
                    />
                  )}
                  {svgGeom.mapped.length >= 2 && (
                    <polyline
                      data-testid="stock-area-polyline"
                      fill="none"
                      stroke={accentStroke}
                      strokeWidth="2.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points={svgGeom.linePoints}
                    />
                  )}
                </>
              )}

              {/* Optional Candle Style */}
              {chartStyle === 'CANDLE' &&
                svgGeom.mapped.map((m) => {
                  const color = m.bullish ? '#059669' : '#e11d48';
                  const bodyTop = Math.min(m.yOpen, m.yClose);
                  const bodyH = Math.max(5, Math.abs(m.yClose - m.yOpen));
                  return (
                    <g key={`candle-${m.node.key}`} data-testid={`stock-candle-${m.node.key}`}>
                      <line x1={m.x} y1={m.yHigh} x2={m.x} y2={m.yLow} stroke={color} strokeWidth="2" />
                      <rect
                        x={m.x - svgGeom.candleW / 2}
                        y={bodyTop}
                        width={svgGeom.candleW}
                        height={bodyH}
                        rx="3"
                        fill={color}
                      />
                    </g>
                  );
                })}

              {/* Subtle Dashed Running Average Line */}
              {showAverageLine && svgGeom.mapped.length >= 2 && (
                <polyline
                  data-testid="stock-ma3-polyline"
                  fill="none"
                  stroke="#0284c7"
                  strokeWidth="1.8"
                  strokeDasharray="5 4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  opacity="0.55"
                  points={svgGeom.avgPoints}
                />
              )}

              {/* Clean Interactive Set Points & Non-Overlapping Labels */}
              {svgGeom.mapped.map((m) => {
                const isSelected = activeMapped?.node.key === m.node.key;
                const baselineY = svgGeom.yForPct(0);
                return (
                  <g
                    key={m.node.key}
                    onMouseEnter={() => setActiveTrendKey(m.node.key)}
                    onClick={() => setActiveTrendKey(m.node.key)}
                    className="cursor-pointer"
                  >
                    <rect
                      x={m.x - 28}
                      y={svgGeom.padT - 12}
                      width="56"
                      height={svgGeom.priceH + 54}
                      fill="transparent"
                    />
                    {chartStyle === 'AREA' && (
                      <>
                        <circle
                          cx={m.x}
                          cy={m.y}
                          r={isSelected ? '5.5' : '4'}
                          fill={isSelected ? accentStroke : '#ffffff'}
                          stroke={accentStroke}
                          strokeWidth="2.4"
                        />
                        <text
                          x={m.x}
                          y={m.y - 12}
                          textAnchor="middle"
                          fill={isSelected ? '#047857' : '#334155'}
                          fontSize="12"
                          fontWeight="800"
                        >
                          {m.pctVal.toFixed(0)}%
                        </text>
                      </>
                    )}
                    <text
                      x={m.x}
                      y={baselineY + 18}
                      textAnchor="middle"
                      fill={isSelected ? '#0f172a' : '#475569'}
                      fontSize="12"
                      fontWeight={isSelected ? '800' : '700'}
                    >
                      {m.node.labelShortTh}
                    </text>
                    {m.node.volumeReps > 0 && (
                      <text
                        x={m.x}
                        y={baselineY + 33}
                        textAnchor="middle"
                        fill="#94a3b8"
                        fontSize="10.5"
                        fontWeight="600"
                      >
                        {m.node.volumeReps} ครั้ง
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>
        </div>
      )}
    </div>
  );
});
