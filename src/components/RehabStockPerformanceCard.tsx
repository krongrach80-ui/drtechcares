import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, Clock, X } from 'lucide-react';
import { CLINICAL_EXERCISES, parseExerciseCodeAndSide } from '@drtechcares/pose-engine';
import type { MahidolScore0To6, PatientClinicalAssessmentRecord } from '../types/clinicalAssessment';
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

type StockVisualView = 'BAR_SESSIONS' | 'EXERCISE_BARS';

export interface RealPerSetChartPoint {
  key: string;
  dateKey: string;
  timestampIso: string;
  dateShortTh: string;
  dateTimeFullTh: string;
  dateTimeShortTh: string;
  timeOnlyTh: string;
  setIndex: number;
  labelShortTh: string;
  exerciseCode: string;
  exerciseNameTh: string;
  facilityName: string;
  detailTh: string;
  pctVal: number;
  runningAvgVal: number;
  volumeReps: number;
  targetReps: number;
  achievedRomDeg: number | null;
  targetRomDeg: number;
  accuracyPct: number | null;
  score0To6: MahidolScore0To6 | null;
}

const THAI_WEEKDAY_FULL = [
  'อาทิตย์',
  'จันทร์',
  'อังคาร',
  'พุธ',
  'พฤหัสบดี',
  'ศุกร์',
  'เสาร์',
] as const;

const THAI_MONTH_FULL = [
  'มกราคม',
  'กุมภาพันธ์',
  'มีนาคม',
  'เมษายน',
  'พฤษภาคม',
  'มิถุนายน',
  'กรกฎาคม',
  'สิงหาคม',
  'กันยายน',
  'ตุลาคม',
  'พฤศจิกายน',
  'ธันวาคม',
] as const;

function clampPct(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

function round1(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10) / 10;
}

const THAI_UTC_OFFSET_MS = 7 * 60 * 60 * 1000;

function toBangkokShiftedDate(iso: string): Date | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Date(d.getTime() + THAI_UTC_OFFSET_MS);
}

function toLocalDateKey(iso: string): string {
  const bkk = toBangkokShiftedDate(iso);
  if (!bkk) return 'unknown';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${bkk.getUTCFullYear()}-${pad(bkk.getUTCMonth() + 1)}-${pad(bkk.getUTCDate())}`;
}

function formatThaiDateTimeDetails(iso: string, fallbackShortDate?: string): {
  dateShortTh: string;
  dateTimeFullTh: string;
  dateTimeShortTh: string;
  timeOnlyTh: string;
} {
  const bkk = toBangkokShiftedDate(iso);
  if (!bkk) {
    const shortStr = fallbackShortDate || '-';
    return {
      dateShortTh: shortStr,
      dateTimeFullTh: shortStr,
      dateTimeShortTh: shortStr,
      timeOnlyTh: '',
    };
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  const hhmm = `${pad(bkk.getUTCHours())}:${pad(bkk.getUTCMinutes())} น.`;
  const beYear = bkk.getUTCFullYear() + 543;
  const shortDate = formatThaiShortDate(iso);
  const fullDate = `วัน${THAI_WEEKDAY_FULL[bkk.getUTCDay()]}ที่ ${bkk.getUTCDate()} ${THAI_MONTH_FULL[bkk.getUTCMonth()]} ${beYear}`;
  return {
    dateShortTh: shortDate,
    dateTimeFullTh: `${fullDate} • เวลา ${hhmm}`,
    dateTimeShortTh: `${shortDate} • ${hhmm}`,
    timeOnlyTh: hhmm,
  };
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

function shortenAxisExerciseLabel(name: string): string {
  const clean = name.trim();
  if (clean.length <= 10) return clean;
  return `${clean.slice(0, 9)}...`;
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
    targetRomDeg:
      catalog?.detection.targetMinDeg && catalog.detection.targetMinDeg > 0
        ? catalog.detection.targetMinDeg
        : 90,
    targetReps: 10,
  };
}

function computeRealSessionPct(params: {
  achievedRomDeg: number | null;
  targetRomDeg: number;
  accuracyPct: number | null;
  completedReps: number;
  targetReps: number;
  score0To6: MahidolScore0To6 | null;
  isSmartMode: boolean;
}): number {
  const romPct =
    params.achievedRomDeg !== null &&
    Number.isFinite(params.achievedRomDeg) &&
    params.achievedRomDeg > 0 &&
    params.targetRomDeg > 0
      ? clampPct((params.achievedRomDeg / params.targetRomDeg) * 100)
      : null;
  const accPct =
    params.accuracyPct !== null && Number.isFinite(params.accuracyPct) && params.accuracyPct > 0
      ? clampPct(params.accuracyPct)
      : null;
  const repPct =
    params.completedReps > 0 && params.targetReps > 0
      ? clampPct((params.completedReps / params.targetReps) * 100)
      : null;
  const scorePct =
    params.score0To6 !== null && Number.isFinite(params.score0To6)
      ? clampPct((params.score0To6 / 6) * 100)
      : null;

  if (!params.isSmartMode) {
    if (repPct !== null) return round1(repPct);
    if (romPct !== null) return round1(romPct);
    if (scorePct !== null) return round1(scorePct);
    return 0;
  }

  // Strictly weight ONLY genuinely measured signals from this session (zero fabricated 100% defaults)
  let weightedSum = 0;
  let totalWeight = 0;
  if (romPct !== null) {
    weightedSum += 0.5 * romPct;
    totalWeight += 0.5;
  }
  if (accPct !== null) {
    weightedSum += 0.3 * accPct;
    totalWeight += 0.3;
  }
  if (repPct !== null) {
    weightedSum += 0.2 * repPct;
    totalWeight += 0.2;
  }
  if (totalWeight > 0) {
    return round1(clampPct(weightedSum / totalWeight));
  }
  return scorePct !== null ? round1(scorePct) : 0;
}

export function buildRealPerSetChartSeries(params: {
  stockIndex: RehabStockIndexSummary;
  completedSessions?: readonly NormalizedCompletedCourseSession[];
  assessments?: readonly PatientClinicalAssessmentRecord[];
  isSmartMode: boolean;
}): RealPerSetChartPoint[] {
  const { stockIndex, completedSessions, assessments, isSmartMode } = params;

  interface MergedSessionRow {
    key: string;
    sourceSessionId: string | null;
    exerciseBaseCode: string;
    exerciseCode: string;
    exerciseNameTh: string;
    timestampIso: string;
    tsMs: number;
    fallbackShortDate?: string;
    facilityName: string;
    volumeReps: number;
    targetReps: number;
    achievedRomDeg: number | null;
    targetRomDeg: number;
    accuracyPct: number | null;
    score0To6: MahidolScore0To6 | null;
    overridePct?: number;
  }

  const merged: MergedSessionRow[] = [];

  const findMatchingIndex = (candidate: {
    sourceSessionId: string | null;
    exerciseBaseCode: string;
    tsMs: number;
  }): number => {
    for (let i = 0; i < merged.length; i += 1) {
      const existing = merged[i];
      if (
        candidate.sourceSessionId &&
        existing.sourceSessionId &&
        candidate.sourceSessionId === existing.sourceSessionId
      ) {
        return i;
      }
      if (
        existing.exerciseBaseCode === candidate.exerciseBaseCode &&
        Number.isFinite(candidate.tsMs) &&
        Number.isFinite(existing.tsMs) &&
        candidate.tsMs > 0 &&
        existing.tsMs > 0 &&
        Math.abs(candidate.tsMs - existing.tsMs) <= 90_000
      ) {
        return i;
      }
    }
    return -1;
  };

  // 1. Collect ALL authentic physical therapy assessment records (both Kiosk auto-synced & PT-recorded)
  for (let i = 0; i < (assessments?.length ?? 0); i += 1) {
    const rec = assessments![i];
    const code = (rec.exercise_code || '').trim();
    if (!code) continue;
    const baseCode = parseExerciseCodeAndSide(code).baseCode.toUpperCase();
    const specs = lookupTargetSpecs(code, stockIndex);
    const targetRom = rec.target_rom_deg > 0 ? rec.target_rom_deg : specs.targetRomDeg;
    const romVal =
      Number.isFinite(rec.measured_rom_deg) && rec.measured_rom_deg > 0
        ? Number(rec.measured_rom_deg.toFixed(1))
        : null;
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
        : 0;
    const tsMs = new Date(rec.assessed_at).getTime();
    const srcSessId =
      rec.source_session_id ||
      rec.session_id ||
      (rec.id.startsWith('kiosk-sess-') ? rec.id.slice('kiosk-sess-'.length) : null);

    merged.push({
      key: `bar-rec-${rec.id || i}`,
      sourceSessionId: srcSessId,
      exerciseBaseCode: baseCode,
      exerciseCode: code,
      exerciseNameTh: formatFriendlyStockExerciseName(rec.exercise_name_th, code),
      timestampIso: rec.assessed_at,
      tsMs: Number.isFinite(tsMs) ? tsMs : 0,
      facilityName: rec.facility_name || 'ศูนย์กายภาพบำบัด Dr.Tech.Care',
      volumeReps: repsVal,
      targetReps: specs.targetReps,
      achievedRomDeg: romVal,
      targetRomDeg: targetRom,
      accuracyPct: accVal,
      score0To6: rec.initial_score_0_to_6,
    });
  }

  // 2. Merge & enrich with ALL live Kiosk/Course completedSessions (no missing sessions, zero duplicates!)
  for (let i = 0; i < (completedSessions?.length ?? 0); i += 1) {
    const sess = completedSessions![i];
    const code = (sess.exerciseCode || '').trim();
    if (!code) continue;
    const baseCode = parseExerciseCodeAndSide(code).baseCode.toUpperCase();
    const specs = lookupTargetSpecs(code, stockIndex);
    const romVal =
      sess.achievedRomDeg !== null &&
      Number.isFinite(sess.achievedRomDeg) &&
      sess.achievedRomDeg > 0
        ? Number(sess.achievedRomDeg.toFixed(1))
        : null;
    const accVal =
      sess.accuracyScore !== null &&
      Number.isFinite(sess.accuracyScore) &&
      sess.accuracyScore > 0
        ? clampPct(sess.accuracyScore)
        : null;
    const repsVal = Math.max(0, Math.round(sess.completedReps || 0));
    const tsMs = new Date(sess.assessedAt).getTime();

    const matchIdx = findMatchingIndex({
      sourceSessionId: sess.sourceSessionId || null,
      exerciseBaseCode: baseCode,
      tsMs: Number.isFinite(tsMs) ? tsMs : 0,
    });

    if (matchIdx >= 0) {
      const existing = merged[matchIdx];
      if (existing.achievedRomDeg === null && romVal !== null) existing.achievedRomDeg = romVal;
      if (existing.accuracyPct === null && accVal !== null) existing.accuracyPct = accVal;
      if (existing.volumeReps <= 0 && repsVal > 0) existing.volumeReps = repsVal;
      if (!existing.sourceSessionId && sess.sourceSessionId) {
        existing.sourceSessionId = sess.sourceSessionId;
      }
    } else {
      merged.push({
        key: `bar-sess-${sess.sourceSessionId || i}`,
        sourceSessionId: sess.sourceSessionId || null,
        exerciseBaseCode: baseCode,
        exerciseCode: code,
        exerciseNameTh: formatFriendlyStockExerciseName(sess.exerciseNameTh, code),
        timestampIso: sess.assessedAt,
        tsMs: Number.isFinite(tsMs) ? tsMs : 0,
        facilityName: sess.facilityName || 'ตู้ Kiosk กายภาพอัจฉริยะ Dr.Tech.Care',
        volumeReps: repsVal,
        targetReps: specs.targetReps,
        achievedRomDeg: romVal,
        targetRomDeg: specs.targetRomDeg,
        accuracyPct: accVal,
        score0To6: null,
      });
    }
  }

  // 3. Standalone fallback when card is rendered with stockIndex alone (e.g. direct component tests)
  if (merged.length === 0 && stockIndex.points.length > 0) {
    const days = stockIndex.points.slice(-16);
    for (const day of days) {
      const played = day.exerciseBreakdown.filter((ex) => ex.played);
      const dayTsMs = new Date(day.timestampIso).getTime();
      if (played.length > 0) {
        for (const ex of played) {
          merged.push({
            key: `bar-day-${day.dateKey}-${ex.exerciseCode}`,
            sourceSessionId: null,
            exerciseBaseCode: parseExerciseCodeAndSide(ex.exerciseCode).baseCode.toUpperCase(),
            exerciseCode: ex.exerciseCode,
            exerciseNameTh: formatFriendlyStockExerciseName(ex.exerciseNameTh, ex.exerciseCode),
            timestampIso: day.timestampIso,
            tsMs: Number.isFinite(dayTsMs) ? dayTsMs : 0,
            fallbackShortDate: day.labelShortTh,
            facilityName: 'ศูนย์กายภาพบำบัด Dr.Tech.Care',
            volumeReps: ex.completedReps,
            targetReps: ex.targetReps,
            achievedRomDeg: ex.achievedRomDeg,
            targetRomDeg: ex.targetRomDeg,
            accuracyPct: ex.accuracyPct > 0 ? ex.accuracyPct : null,
            score0To6: null,
            overridePct: round1(clampPct(isSmartMode ? ex.smartPct : ex.rawPct)),
          });
        }
      } else {
        merged.push({
          key: `bar-day-${day.dateKey}`,
          sourceSessionId: null,
          exerciseBaseCode: 'GENERAL',
          exerciseCode: 'GENERAL',
          exerciseNameTh: 'ฝึกกายภาพบำบัด',
          timestampIso: day.timestampIso,
          tsMs: Number.isFinite(dayTsMs) ? dayTsMs : 0,
          fallbackShortDate: day.labelShortTh,
          facilityName: 'ศูนย์กายภาพบำบัด Dr.Tech.Care',
          volumeReps: day.volumeReps,
          targetReps: Math.max(1, stockIndex.maxTotalScore),
          achievedRomDeg: null,
          targetRomDeg: 90,
          accuracyPct: day.avgAccuracyPct > 0 ? day.avgAccuracyPct : null,
          score0To6: null,
          overridePct: round1(clampPct(isSmartMode ? day.smartTotalPct : day.rawTotalPct)),
        });
      }
    }
  }

  const ordered = merged
    .slice()
    .sort((a, b) => a.tsMs - b.tsMs)
    .slice(-16);

  let sumPct = 0;

  return ordered.map((row, idx): RealPerSetChartPoint => {
    const pctVal =
      row.overridePct !== undefined
        ? row.overridePct
        : computeRealSessionPct({
            achievedRomDeg: row.achievedRomDeg,
            targetRomDeg: row.targetRomDeg,
            accuracyPct: row.accuracyPct,
            completedReps: row.volumeReps,
            targetReps: row.targetReps,
            score0To6: row.score0To6,
            isSmartMode,
          });
    sumPct += pctVal;
    const runningAvgVal = round1(sumPct / (idx + 1));
    const dt = formatThaiDateTimeDetails(row.timestampIso, row.fallbackShortDate);
    const setIndex = idx + 1;

    const metricParts: string[] = [];
    if (row.achievedRomDeg !== null) {
      metricParts.push(`ROM ${row.achievedRomDeg.toFixed(0)}°/${Math.round(row.targetRomDeg)}°`);
    }
    if (row.volumeReps > 0) metricParts.push(`${row.volumeReps} ครั้ง`);
    if (row.accuracyPct !== null) metricParts.push(`แม่นยำ ${Math.round(row.accuracyPct)}%`);
    if (row.score0To6 !== null) metricParts.push(`ระดับ ${row.score0To6}/6`);

    return {
      key: row.key,
      dateKey: toLocalDateKey(row.timestampIso),
      timestampIso: row.timestampIso,
      dateShortTh: dt.dateShortTh,
      dateTimeFullTh: dt.dateTimeFullTh,
      dateTimeShortTh: dt.dateTimeShortTh,
      timeOnlyTh: dt.timeOnlyTh,
      setIndex,
      labelShortTh: `ครั้งที่ ${setIndex}`,
      exerciseCode: row.exerciseCode,
      exerciseNameTh: row.exerciseNameTh,
      facilityName: row.facilityName,
      detailTh: `${dt.dateTimeFullTh} • ครั้งที่ ${setIndex}: ${row.exerciseNameTh}${
        metricParts.length > 0 ? ` (${metricParts.join(' • ')})` : ''
      } • ทำได้จริง ${pctVal.toFixed(1)}%`,
      pctVal,
      runningAvgVal,
      volumeReps: row.volumeReps,
      targetReps: row.targetReps,
      achievedRomDeg: row.achievedRomDeg,
      targetRomDeg: row.targetRomDeg,
      accuracyPct: row.accuracyPct,
      score0To6: row.score0To6,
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
  const [scoreMode, setScoreMode] = useState<StockScoreCalculationMode>('SMART_WEIGHTED');
  const [showAdvancedControls, setShowAdvancedControls] = useState<boolean>(false);
  const [selectedBarKey, setSelectedBarKey] = useState<string | null>(null);
  const [manualVisualView, setManualVisualView] = useState<StockVisualView | null>(null);
  const [barChartPage, setBarChartPage] = useState<number>(0);
  const cardRootRef = useRef<HTMLDivElement | null>(null);

  const effectiveVisualView: StockVisualView = manualVisualView ?? 'BAR_SESSIONS';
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
    setSelectedBarKey((prev) =>
      prev && realSetPoints.some((pt) => pt.key === prev) ? prev : null,
    );
  }, [realSetPoints]);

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

  const selectedBar = useMemo(
    () => (selectedBarKey ? realSetPoints.find((p) => p.key === selectedBarKey) ?? null : null),
    [realSetPoints, selectedBarKey],
  );

  // Clean, uncluttered vertical bar chart SVG geometry
  const barGeom = useMemo(() => {
    const nodes = realSetPoints;
    const minW = compact ? 560 : 640;
    const slotTargetW = 92;
    const width = Math.max(minW, nodes.length > 6 ? nodes.length * slotTargetW + 96 : minW);
    const height = compact ? 248 : 284;
    const padL = 54;
    const padR = 24;
    const padT = 36;
    const padB = 56;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;
    const slotW = nodes.length > 0 ? plotW / nodes.length : plotW;
    const barW = Math.min(58, Math.max(26, slotW * 0.48));

    const yForPct = (pct: number) => padT + plotH - (clampPct(pct) / 100) * plotH;

    const bars = nodes.map((n, idx) => {
      const cx = padL + slotW * idx + slotW / 2;
      const topY = yForPct(n.pctVal);
      const baseY = padT + plotH;
      const barH = Math.max(6, baseY - topY);
      const tone =
        n.pctVal >= 80 ? 'emerald' : n.pctVal >= 60 ? 'sky' : 'amber';
      return {
        node: n,
        cx,
        x: cx - barW / 2,
        y: topY,
        w: barW,
        h: barH,
        baseY,
        tone,
      };
    });

    return {
      width,
      height,
      padL,
      padR,
      padT,
      padB,
      plotW,
      plotH,
      yForPct,
      bars,
    };
  }, [realSetPoints, compact]);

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
      {/* Clean Card Header — Real Average Percentage Across All Sessions */}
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
            (เฉลี่ยจาก {realSetPoints.length} ครั้งจริง • ฝึกแล้ว{' '}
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

        <div className="flex items-center gap-1.5 shrink-0">
          {realSetPoints.length > 0 && (
            <div className="inline-flex rounded-full border border-slate-200 bg-slate-100/90 p-0.5 text-xs font-black">
              <button
                type="button"
                data-testid="stock-view-daily-trend"
                onClick={() => setManualVisualView('BAR_SESSIONS')}
                className={`rounded-full px-3.5 py-1 cursor-pointer transition-all ${
                  effectiveVisualView === 'BAR_SESSIONS'
                    ? 'bg-[#1A537E] text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                กราฟแท่งรายครั้ง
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

      {/* Collapsible Metric Mode Toggle */}
      <div
        hidden={!showAdvancedControls}
        className={
          showAdvancedControls
            ? 'shrink-0 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/80 px-2.5 py-1.5 text-xs font-extrabold'
            : 'hidden'
        }
      >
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

        <span className="text-slate-500 font-bold">
          สูงสุด {highStat !== null ? `${highStat.toFixed(1)}%` : '-'} • ต่ำสุด{' '}
          {lowStat !== null ? `${lowStat.toFixed(1)}%` : '-'} • เฉลี่ย{' '}
          {realSetPoints.length > 0 ? `${averageSetPct.toFixed(1)}%` : '-'}
        </span>
      </div>

      {/* CLEAN SIMPLE BAR CHART ARENA */}
      {barGeom.bars.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center rounded-2xl border border-dashed border-sky-200 bg-slate-50/60 p-6 text-center space-y-2">
          <div className="text-base font-black text-slate-800">
            {stockIndex.totalPrescribedExercises > 0
              ? `พร้อมเริ่มเก็บสถิติ (${stockIndex.totalPrescribedExercises} ท่า • เฉลี่ย 0-100%)`
              : 'ยังไม่มีข้อมูลการฝึกสำหรับผู้ป่วยรายนี้'}
          </div>
          <p className="text-sm text-slate-600 max-w-md">
            เมื่อผู้ป่วยฝึกหน้าตู้ Kiosk กราฟแท่งผลกายภาพจริงแต่ละครั้งจะแสดงที่นี่อัตโนมัติ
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
                : 'w-full overflow-x-auto rounded-2xl border border-slate-200/80 bg-gradient-to-b from-[#FAFDFE] via-white to-[#F8FCFA] p-3.5 sm:p-4 flex flex-col'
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
              <div data-testid="rehab-simple-bar-chart" className="flex-1 min-h-0 flex flex-col gap-3">
                {/* Click-on-Bar Date, Time & Real Rehab Telemetry Banner */}
                {selectedBar ? (
                  <div
                    data-testid="rehab-bar-selected-detail"
                    className="shrink-0 rounded-xl border border-sky-200 bg-sky-50/75 px-3.5 py-2.5 space-y-1.5 animate-view-enter"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm font-black text-slate-900">
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#0F4C81] px-2.5 py-0.5 text-[11px] font-black text-white">
                          {selectedBar.labelShortTh}
                        </span>
                        <span className="inline-flex items-center gap-1 text-[#0F4C81]">
                          <CalendarDays className="h-3.5 w-3.5 shrink-0" />
                          <span>{selectedBar.dateTimeFullTh}</span>
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedBarKey(null)}
                        aria-label="ปิดรายละเอียดแท่งกราฟ"
                        className="inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-white px-2 py-0.5 text-[11px] font-extrabold text-slate-600 hover:bg-sky-100 cursor-pointer"
                      >
                        <X className="h-3 w-3" />
                        <span>ปิด</span>
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="font-black text-slate-800">{selectedBar.exerciseNameTh}</span>
                      <span className="rounded-md bg-emerald-600 px-2 py-0.5 text-[11px] font-black text-white tabular-nums">
                        ทำได้จริง {selectedBar.pctVal.toFixed(1)}%
                      </span>
                      {selectedBar.achievedRomDeg !== null && (
                        <span className="rounded-md bg-white border border-slate-200 px-2 py-0.5 text-[11px] font-extrabold text-slate-800 tabular-nums">
                          ROM {selectedBar.achievedRomDeg.toFixed(0)}° / เป้า {Math.round(selectedBar.targetRomDeg)}°
                        </span>
                      )}
                      {selectedBar.volumeReps > 0 && (
                        <span className="rounded-md bg-white border border-slate-200 px-2 py-0.5 text-[11px] font-extrabold text-slate-700 tabular-nums">
                          {selectedBar.volumeReps} ครั้ง
                        </span>
                      )}
                      {selectedBar.accuracyPct !== null && (
                        <span className="rounded-md bg-white border border-slate-200 px-2 py-0.5 text-[11px] font-extrabold text-sky-800 tabular-nums">
                          แม่นยำ {Math.round(selectedBar.accuracyPct)}%
                        </span>
                      )}
                      {selectedBar.score0To6 !== null && (
                        <span className="rounded-md bg-teal-600 px-2 py-0.5 text-[11px] font-black text-white tabular-nums">
                          ระดับ {selectedBar.score0To6}/6
                        </span>
                      )}
                    </div>
                  </div>
                ) : (
                  <div
                    data-testid="rehab-bar-click-hint"
                    className="shrink-0 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white px-3.5 py-2 text-xs"
                  >
                    <span className="inline-flex items-center gap-1.5 font-bold text-slate-600">
                      <Clock className="h-3.5 w-3.5 text-[#0284C7] shrink-0" />
                      <span>กดที่แท่งกราฟเพื่อดูวัน เวลา และผลกายภาพจริงของครั้งนั้น</span>
                    </span>
                    <span className="shrink-0 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-700">
                      ข้อมูลกายภาพจริง ({realSetPoints.length} ครั้ง)
                    </span>
                  </div>
                )}

                {/* Pure Easy-to-Read Vertical Bar Chart SVG */}
                <svg
                  viewBox={`0 0 ${barGeom.width} ${barGeom.height}`}
                  preserveAspectRatio="xMidYMid meet"
                  className={fillHeight ? 'flex-1 w-full h-full max-h-full select-none' : 'w-full h-auto select-none'}
                  role="img"
                  aria-label="กราฟแท่งแสดงเปอร์เซ็นต์ผลกายภาพจริงในแต่ละครั้ง"
                >
                  <defs>
                    <linearGradient id="rehabBarEmerald" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#10B981" />
                      <stop offset="100%" stopColor="#34D399" stopOpacity="0.82" />
                    </linearGradient>
                    <linearGradient id="rehabBarEmeraldActive" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#047857" />
                      <stop offset="100%" stopColor="#10B981" />
                    </linearGradient>
                    <linearGradient id="rehabBarSky" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#0284C7" />
                      <stop offset="100%" stopColor="#38BDF8" stopOpacity="0.85" />
                    </linearGradient>
                    <linearGradient id="rehabBarSkyActive" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#0F4C81" />
                      <stop offset="100%" stopColor="#0284C7" />
                    </linearGradient>
                    <linearGradient id="rehabBarAmber" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#F59E0B" />
                      <stop offset="100%" stopColor="#FBBF24" stopOpacity="0.85" />
                    </linearGradient>
                    <linearGradient id="rehabBarAmberActive" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#B45309" />
                      <stop offset="100%" stopColor="#F59E0B" />
                    </linearGradient>
                  </defs>

                  {/* Soft Emerald Target Band (80% - 100%) */}
                  <rect
                    x={barGeom.padL}
                    y={barGeom.yForPct(100)}
                    width={barGeom.plotW}
                    height={barGeom.yForPct(80) - barGeom.yForPct(100)}
                    fill="#10B981"
                    fillOpacity="0.06"
                  />

                  {/* Clean Left Percentage Gridlines (0% - 100%) */}
                  {[0, 25, 50, 75, 100].map((pctTick) => {
                    const y = barGeom.yForPct(pctTick);
                    return (
                      <g key={pctTick}>
                        <line
                          x1={barGeom.padL}
                          y1={y}
                          x2={barGeom.width - barGeom.padR}
                          y2={y}
                          stroke={pctTick === 0 ? '#cbd5e1' : '#e2e8f0'}
                          strokeDasharray={pctTick === 0 ? undefined : '4 4'}
                          strokeWidth="1.2"
                        />
                        <text
                          x={barGeom.padL - 10}
                          y={y + 4}
                          textAnchor="end"
                          fill="#475569"
                          fontSize="12"
                          fontWeight="800"
                        >
                          {pctTick}%
                        </text>
                      </g>
                    );
                  })}

                  {/* Unobtrusive 80% Target Reference Line (Label tucked safely top-right) */}
                  <line
                    x1={barGeom.padL}
                    y1={barGeom.yForPct(80)}
                    x2={barGeom.width - barGeom.padR}
                    y2={barGeom.yForPct(80)}
                    stroke="#0284C7"
                    strokeDasharray="6 4"
                    strokeWidth="1.4"
                    opacity="0.7"
                  />
                  <text
                    x={barGeom.width - barGeom.padR}
                    y={barGeom.padT - 14}
                    textAnchor="end"
                    fill="#0369A1"
                    fontSize="11"
                    fontWeight="800"
                  >
                    เส้นประ = เกณฑ์ดีเยี่ยม 80%
                  </text>

                  {/* Clickable Rounded Vertical Bars */}
                  {barGeom.bars.map((bar) => {
                    const isSelected = selectedBar?.key === bar.node.key;
                    const fillId =
                      bar.tone === 'emerald'
                        ? isSelected
                          ? 'url(#rehabBarEmeraldActive)'
                          : 'url(#rehabBarEmerald)'
                        : bar.tone === 'sky'
                          ? isSelected
                            ? 'url(#rehabBarSkyActive)'
                            : 'url(#rehabBarSky)'
                          : isSelected
                            ? 'url(#rehabBarAmberActive)'
                            : 'url(#rehabBarAmber)';
                    const handleToggleBar = () => {
                      setSelectedBarKey((prev) => (prev === bar.node.key ? null : bar.node.key));
                    };

                    return (
                      <g
                        key={bar.node.key}
                        data-testid={`rehab-bar-item-${bar.node.setIndex}`}
                        role="button"
                        tabIndex={0}
                        aria-label={`${bar.node.labelShortTh} ${bar.node.exerciseNameTh} ${bar.node.pctVal.toFixed(0)}% ${bar.node.dateTimeFullTh}`}
                        aria-pressed={isSelected}
                        onClick={handleToggleBar}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            handleToggleBar();
                          }
                        }}
                        className="cursor-pointer outline-none"
                      >
                        <title>
                          {`${bar.node.labelShortTh} • ${bar.node.exerciseNameTh}\n${bar.node.dateTimeFullTh}\nทำได้จริง ${bar.node.pctVal.toFixed(1)}%`}
                        </title>

                        {/* Generous invisible hit area for effortless click/touch */}
                        <rect
                          x={bar.x - 10}
                          y={barGeom.padT - 18}
                          width={bar.w + 20}
                          height={barGeom.plotH + 64}
                          fill="transparent"
                        />

                        {/* Active selection highlight halo */}
                        {isSelected && (
                          <rect
                            x={bar.x - 4}
                            y={bar.y - 4}
                            width={bar.w + 8}
                            height={bar.h + 4}
                            rx="12"
                            fill="none"
                            stroke="#0F4C81"
                            strokeWidth="2.5"
                            strokeDasharray="4 2"
                          />
                        )}

                        {/* Main vertical bar */}
                        <rect
                          x={bar.x}
                          y={bar.y}
                          width={bar.w}
                          height={bar.h}
                          rx="10"
                          fill={fillId}
                        />

                        {/* Percentage value cleanly positioned above the bar */}
                        <text
                          x={bar.cx}
                          y={Math.max(16, bar.y - 9)}
                          textAnchor="middle"
                          fill={isSelected ? '#0F4C81' : '#0F172A'}
                          fontSize="13"
                          fontWeight="900"
                        >
                          {Math.round(bar.node.pctVal)}%
                        </text>

                        {/* Clean X-Axis Label: Session Number + Short Exercise/Date */}
                        <text
                          x={bar.cx}
                          y={bar.baseY + 20}
                          textAnchor="middle"
                          fill={isSelected ? '#0F4C81' : '#1E293B'}
                          fontSize="12"
                          fontWeight="900"
                        >
                          {bar.node.labelShortTh}
                        </text>
                        <text
                          x={bar.cx}
                          y={bar.baseY + 36}
                          textAnchor="middle"
                          fill={isSelected ? '#0284C7' : '#64748B'}
                          fontSize="10.5"
                          fontWeight="700"
                        >
                          {isSelected && bar.node.timeOnlyTh
                            ? bar.node.timeOnlyTh
                            : shortenAxisExerciseLabel(bar.node.exerciseNameTh)}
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
