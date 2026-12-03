import type { RehabSessionRecord } from '@drtechcares/api-client';
import {
  CLINICAL_EXERCISES,
  parseExerciseCodeAndSide,
  wasmComputeSingleRepRom,
  wasmScoreRepAnglesBatch,
} from '@drtechcares/pose-engine';
import type { MahidolScore0To6 } from '../types/clinicalAssessment';

export interface CompletedRepRomSummary {
  repAnglesDeg: number[];
  completedReps: number;
  targetReps: number;
  avgRomDeg: number;
  maxRomDeg: number;
  minRomDeg: number;
  targetRomDeg: number;
  romAchievementPct: number;
  detailedScoreOutOf10: number;
  accuracyPercent: number;
  mahidolScore0To6: MahidolScore0To6;
  kinematicsReplay: { tMs: number; angleDeg: number }[];
  repBreakdownTextTh: string;
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

function round1(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.round(v * 10) / 10;
}

/**
 * Resolves the true full anatomical/clinical target ROM for an exercise (e.g. 180 deg for
 * full overhead shoulder flexion/abduction, 90 deg for shoulder rotation, 45 deg for neck tilt).
 */
export function resolveExerciseFullTargetRomDeg(
  exerciseCodeOrId?: string | null,
  explicitTargetRomDeg?: number | null,
): number {
  if (
    typeof explicitTargetRomDeg === 'number' &&
    Number.isFinite(explicitTargetRomDeg) &&
    explicitTargetRomDeg >= 10
  ) {
    return round1(clamp(explicitTargetRomDeg, 10, 220));
  }
  const clean = String(exerciseCodeOrId ?? '').trim();
  if (clean) {
    const parsed = parseExerciseCodeAndSide(clean);
    const upperRaw = clean.toUpperCase();
    const upperBase = parsed.baseCode.toUpperCase();
    const catalog = CLINICAL_EXERCISES.find(
      (ex) =>
        ex.code.toUpperCase() === upperBase ||
        ex.id.toUpperCase() === upperRaw ||
        ex.id.toUpperCase() === upperBase ||
        ex.code.toUpperCase() === upperRaw,
    );
    if (catalog) {
      const fullTarget =
        catalog.detection.targetRomDeg ??
        catalog.detection.targetMaxDeg ??
        catalog.detection.targetMinDeg;
      if (typeof fullTarget === 'number' && Number.isFinite(fullTarget) && fullTarget >= 10) {
        return round1(clamp(fullTarget, 10, 220));
      }
    }
  }
  return 180;
}

/**
 * Computes the true achieved angle (deg) for ONE counted repetition from the smoothed ROM
 * samples captured during that rep's hold window.
 *
 * - Trims single-frame MediaPipe noise spikes when >= 6 samples exist, then averages the top 30%
 *   steady-hold plateau so holding at 160 deg accurately records 160.0 deg (never falsely jumping
 *   to 180 deg from a 1-frame glitch).
 */
export function computeSingleRepAchievedRomDeg(
  holdSamplesDeg: readonly number[],
  fallbackRomDeg?: number | null,
): number {
  const wasmVal = wasmComputeSingleRepRom(
    holdSamplesDeg,
    typeof fallbackRomDeg === 'number' && Number.isFinite(fallbackRomDeg) ? fallbackRomDeg : 0,
  );
  if (wasmVal !== null) {
    return round1(clamp(wasmVal, 0, 180));
  }

  const clean = holdSamplesDeg
    .filter((v) => typeof v === 'number' && Number.isFinite(v) && v > 0)
    .map((v) => clamp(v, 0, 180))
    .sort((a, b) => a - b);

  if (clean.length === 0) {
    if (typeof fallbackRomDeg === 'number' && Number.isFinite(fallbackRomDeg) && fallbackRomDeg > 0) {
      return round1(clamp(fallbackRomDeg, 0, 180));
    }
    return 0;
  }

  if (clean.length === 1) {
    return round1(clean[0]);
  }

  if (clean.length < 6) {
    const startIdx = Math.floor(clean.length * 0.4);
    const slice = clean.slice(startIdx);
    const mean = slice.reduce((acc, v) => acc + v, 0) / slice.length;
    return round1(clamp(mean, 0, 180));
  }

  // Drop the single highest frame to reject 1-frame landmark spikes, then average the top 30% steady-hold plateau
  const trimmed = clean.slice(0, clean.length - 1);
  const plateauCount = Math.max(2, Math.ceil(trimmed.length * 0.3));
  const plateau = trimmed.slice(trimmed.length - plateauCount);
  const mean = plateau.reduce((acc, v) => acc + v, 0) / plateau.length;
  return round1(clamp(mean, 0, 180));
}

export function mapDetailedScoreOutOf10ToMahidol0To6(scoreOutOf10: number): MahidolScore0To6 {
  if (!Number.isFinite(scoreOutOf10) || scoreOutOf10 <= 0.5) return 0;
  if (scoreOutOf10 >= 9.5) return 6;
  if (scoreOutOf10 >= 8.0) return 5;
  if (scoreOutOf10 >= 6.5) return 4;
  if (scoreOutOf10 >= 4.5) return 3;
  if (scoreOutOf10 >= 2.5) return 2;
  return 1;
}

/**
 * Computes exact per-rep average ROM, peak/min ROM, detailed 0.0-10.0 score, real accuracy %,
 * 0-6 Mahidol level, replay array, and Thai per-rep breakdown text.
 *
 * Example: Rep 1 = 160 deg, Rep 2 = 180 deg (target 180 deg, 2/2 reps)
 * -> avgRomDeg = 170.0 deg, maxRomDeg = 180.0 deg, romAchievementPct = 94.4%, detailedScoreOutOf10 = 9.4
 */
export function summarizeCompletedRepRomMetrics(params: {
  repAnglesDeg: readonly number[];
  targetRomDeg: number;
  targetReps: number;
}): CompletedRepRomSummary {
  const safeTargetRomDeg =
    Number.isFinite(params.targetRomDeg) && params.targetRomDeg >= 10
      ? round1(clamp(params.targetRomDeg, 10, 220))
      : 180;
  const safeTargetReps = Math.max(
    1,
    Math.round(Number.isFinite(params.targetReps) && params.targetReps > 0 ? params.targetReps : 1),
  );
  const repAnglesDeg = params.repAnglesDeg
    .filter((v) => typeof v === 'number' && Number.isFinite(v) && v > 0)
    .map((v) => round1(clamp(v, 0, 220)));

  const completedReps = repAnglesDeg.length;
  if (completedReps === 0) {
    return {
      repAnglesDeg: [],
      completedReps: 0,
      targetReps: safeTargetReps,
      avgRomDeg: 0,
      maxRomDeg: 0,
      minRomDeg: 0,
      targetRomDeg: safeTargetRomDeg,
      romAchievementPct: 0,
      detailedScoreOutOf10: 0,
      accuracyPercent: 0,
      mahidolScore0To6: 0,
      kinematicsReplay: [],
      repBreakdownTextTh: '',
    };
  }

  const wasmScored = wasmScoreRepAnglesBatch(repAnglesDeg, safeTargetRomDeg, safeTargetReps);
  let avgRomDeg: number;
  let maxRomDeg: number;
  let minRomDeg: number;
  let romAchievementPct: number;
  let detailedScoreOutOf10: number;
  let accuracyPercent: number;
  let mahidolScore0To6: MahidolScore0To6;

  if (wasmScored) {
    avgRomDeg = wasmScored.avgRomDeg;
    maxRomDeg = wasmScored.maxRomDeg;
    minRomDeg = wasmScored.minRomDeg;
    romAchievementPct = wasmScored.romAchievementPct;
    detailedScoreOutOf10 = wasmScored.detailedScoreOutOf10;
    accuracyPercent = wasmScored.accuracyPercent;
    mahidolScore0To6 = clamp(wasmScored.mahidolScore0To6, 0, 6) as MahidolScore0To6;
  } else {
    const sumDeg = repAnglesDeg.reduce((acc, v) => acc + v, 0);
    avgRomDeg = round1(sumDeg / completedReps);
    maxRomDeg = round1(Math.max(...repAnglesDeg));
    minRomDeg = round1(Math.min(...repAnglesDeg));
    const romRatio = clamp(avgRomDeg / safeTargetRomDeg, 0, 1);
    romAchievementPct = round1(clamp((avgRomDeg / safeTargetRomDeg) * 100, 0, 100));
    const repRatio = clamp(completedReps / safeTargetReps, 0, 1);

    detailedScoreOutOf10 =
      repRatio >= 1
        ? round1(romRatio * 10)
        : round1((romRatio * 0.8 + repRatio * 0.2) * 10);
    accuracyPercent = Math.round(clamp(detailedScoreOutOf10 * 10, 0, 100));
    mahidolScore0To6 = mapDetailedScoreOutOf10ToMahidol0To6(detailedScoreOutOf10);
  }

  const kinematicsReplay = repAnglesDeg.map((angleDeg, idx) => ({
    tMs: (idx + 1) * 1000,
    angleDeg,
  }));

  const repPairs = repAnglesDeg.map((deg, idx) => `ครั้งที่ ${idx + 1} = ${deg.toFixed(1)}°`).join(', ');
  const repBreakdownTextTh = `องศาแต่ละครั้ง: ${repPairs} • เฉลี่ย ${avgRomDeg.toFixed(1)}° / เป้า ${Math.round(safeTargetRomDeg)}° (${romAchievementPct.toFixed(1)}%) • คะแนน ${detailedScoreOutOf10.toFixed(1)}/10`;

  return {
    repAnglesDeg,
    completedReps,
    targetReps: safeTargetReps,
    avgRomDeg,
    maxRomDeg,
    minRomDeg,
    targetRomDeg: safeTargetRomDeg,
    romAchievementPct,
    detailedScoreOutOf10,
    accuracyPercent,
    mahidolScore0To6,
    kinematicsReplay,
    repBreakdownTextTh,
  };
}

/**
 * Extracts per-rep achieved angles from a persisted `RehabSessionRecord` (preferring structured
 * `kinematicsReplay` entries, with regex fallback on Thai breakdown text inside `aiFeedback`).
 */
export function extractRepAnglesFromSession(
  session: Pick<RehabSessionRecord, 'kinematicsReplay' | 'aiFeedback' | 'completedReps'>,
): number[] {
  if (Array.isArray(session.kinematicsReplay) && session.kinematicsReplay.length > 0) {
    const valid = session.kinematicsReplay
      .map((pt) => (typeof pt?.angleDeg === 'number' && Number.isFinite(pt.angleDeg) ? pt.angleDeg : 0))
      .filter((deg) => deg > 0 && deg <= 220)
      .map((deg) => round1(deg));
    if (valid.length > 0) {
      return valid;
    }
  }
  return parseRepAnglesFromBreakdownText(session.aiFeedback);
}

/**
 * Parses `ครั้งที่ 1 = 160.0°, ครั้งที่ 2 = 180.0°` from saved feedback/handover text.
 */
export function parseRepAnglesFromBreakdownText(text?: string | null): number[] {
  if (!text) return [];
  const matches = Array.from(text.matchAll(/ครั้งที่\s*\d+\s*=\s*(\d+(?:\.\d+)?)\s*°/g));
  const parsed: number[] = [];
  for (const m of matches) {
    const num = Number(m[1]);
    if (Number.isFinite(num) && num > 0 && num <= 220) {
      parsed.push(round1(num));
    }
  }
  return parsed;
}

