import type {
  RustFallSafetyReport,
  RustFatigueAsymmetryReport,
  RustMotionSmoothnessReport,
  RustTremorReport,
} from '@drtechcares/pose-engine';

export interface RustClinicalTelemetrySnapshot {
  smoothness: RustMotionSmoothnessReport | null;
  tremor: RustTremorReport | null;
  fatigue: RustFatigueAsymmetryReport | null;
  fallGuard: RustFallSafetyReport | null;
  updatedAtMs: number;
}

export interface RustFallGuardFusionResult {
  nextStartAtMs: number;
  confirmedEmergency: boolean;
  reasonTh: string | null;
}

export interface PassiveClinicalMotionCue {
  kind: 'fatigue' | 'tremor';
  labelTh: string;
}

export const RUST_FALL_GUARD_CONFIRM_MS = 420;
export const RUST_CLINICAL_TREMOR_MIN_RMS_DEG = 1.25;

/**
 * Time-debounced shoulder-normalized clinical fusion for RustFallSafetyGuard.
 * Separates normal sitting/nodding from rapid chair slips or severe postural collapse.
 */
export function evaluateRustFallGuardFusion(params: {
  report: RustFallSafetyReport | null;
  headY: number | null;
  nowMs: number;
  prevStartAtMs: number;
  suppressSafety: boolean;
}): RustFallGuardFusionResult {
  const { report, headY, nowMs, prevStartAtMs, suppressSafety } = params;
  if (suppressSafety || !report || !report.rapidVerticalDropDetected) {
    return { nextStartAtMs: 0, confirmedEmergency: false, reasonTh: null };
  }

  const rapidCollapse =
    (report.torsoDropVelSpansPerSec >= 1.35 || report.headDropVelSpansPerSec >= 1.65) &&
    report.totalDropSpans >= 0.35 &&
    report.fallRisk01 >= 0.58 &&
    (headY === null || headY > 0.48);

  const severeSlump =
    report.totalDropSpans >= 0.62 &&
    report.fallRisk01 >= 0.64 &&
    (headY === null || headY > 0.48);

  if (!rapidCollapse && !severeSlump) {
    return { nextStartAtMs: 0, confirmedEmergency: false, reasonTh: null };
  }

  const startAt = prevStartAtMs > 0 ? prevStartAtMs : nowMs;
  if (nowMs - startAt < RUST_FALL_GUARD_CONFIRM_MS) {
    return { nextStartAtMs: startAt, confirmedEmergency: false, reasonTh: null };
  }

  const peakVel = Math.max(report.torsoDropVelSpansPerSec, report.headDropVelSpansPerSec);
  const riskPct = Math.round(Math.max(0, Math.min(1, report.fallRisk01)) * 100);
  return {
    nextStartAtMs: 0,
    confirmedEmergency: true,
    reasonTh: `RUST_FALL_SAFETY_GUARD: ตรวจพบการทรุดตัวหรือลื่นตกเก้าอี้กะทันหัน (ความเร็ว ${peakVel.toFixed(2)} ช่วงไหล่/วินาที • ระยะทรุด ${report.totalDropSpans.toFixed(2)} ช่วงไหล่ • ความเสี่ยง ${riskPct}%) กรุณานั่งพักและจับราวจับ`,
  };
}

/**
 * Formats a concise Thai physician handover summary from Rust clinical biomechanics metrics.
 * Returns null when no real Rust metrics were captured in the session.
 */
export function formatRustClinicalHandoverNoteTh(
  snapshot: RustClinicalTelemetrySnapshot | null | undefined,
): string | null {
  if (!snapshot) return null;
  const parts: string[] = [];

  if (snapshot.smoothness) {
    parts.push(`ความนิ่ง ${Math.round(snapshot.smoothness.smoothnessScore0To100)}/100`);
  }

  if (snapshot.tremor) {
    if (snapshot.tremor.tremorDetected) {
      parts.push(
        `พบอาการสั่น ${snapshot.tremor.peakTremorHz.toFixed(1)} Hz (RMS ${snapshot.tremor.tremorRms.toFixed(1)}°)`,
      );
    } else {
      parts.push('อาการสั่น ไม่พบ');
    }
  }

  if (snapshot.fatigue) {
    parts.push(`ความล้า ${Math.round(snapshot.fatigue.fatigueDrift0To100)}/100`);
    if (snapshot.fatigue.romDropDeg >= 3) {
      parts.push(`องศาตกท้ายเซต ${snapshot.fatigue.romDropDeg.toFixed(1)}°`);
    }
    if (snapshot.fatigue.asymmetryPct >= 1) {
      parts.push(`ต่างซ้าย-ขวา ${snapshot.fatigue.asymmetryPct.toFixed(1)}%`);
    }
    if (snapshot.fatigue.restRecommended) {
      parts.push('แนะนำพักสั้นๆ ระหว่างเซต');
    }
  }

  if (parts.length === 0) return null;
  return `Rust AI ชีวกลศาสตร์: ${parts.join(' • ')}`;
}

/**
 * Produces a gentle, non-blocking top-left coaching cue only when clinically relevant
 * fatigue or sustained tremor is detected. Never interrupts rep counting or hold timers.
 */
export function resolvePassiveClinicalMotionCueTh(
  snapshot: RustClinicalTelemetrySnapshot | null | undefined,
): PassiveClinicalMotionCue | null {
  if (!snapshot) return null;

  if (snapshot.fatigue && snapshot.fatigue.restRecommended && snapshot.fatigue.fatigueDrift0To100 >= 48) {
    const dropPart =
      snapshot.fatigue.romDropDeg >= 4
        ? ` (องศาตก ${snapshot.fatigue.romDropDeg.toFixed(0)}°)`
        : '';
    return {
      kind: 'fatigue',
      labelTh: `Rust AI: เริ่มพบความล้า${dropPart} พักหายใจสั้นๆ แล้วค่อยฝึกต่อได้ครับ`,
    };
  }

  if (snapshot.tremor && snapshot.tremor.tremorDetected && snapshot.tremor.severity01 >= 0.35) {
    return {
      kind: 'tremor',
      labelTh: `Rust AI: ตรวจพบแขนสั่น ${snapshot.tremor.peakTremorHz.toFixed(1)} Hz — ค่อยๆ ยกนิ่งและผ่อนลมหายใจนะครับ`,
    };
  }

  return null;
}

