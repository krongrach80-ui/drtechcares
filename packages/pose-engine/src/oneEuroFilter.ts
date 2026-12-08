import type { BodySide, PoseLandmark } from './types';
import { RustPoseOneEuroFilterHandle } from './rustPoseWasm';

export const SMOOTHING_ALPHA = 0.35;
export const MAX_DELTA_DEG_PER_FRAME = 28;
export const SPIKE_WINDOW_MS = 150;
export const MISSING_RESET_MS = 500;

// Properly scaled speed-adaptive presets for normalized [0..1] pose & 21-pt hand coordinates
export const CLINICAL_POSE_ONE_EURO_PRESET = { minCutoff: 1.8, beta: 16.0, dCutoff: 1.0 } as const;
export const CLINICAL_HAND_ONE_EURO_PRESET = { minCutoff: 2.2, beta: 20.0, dCutoff: 1.0 } as const;

export function computeDtNormalizedLerpAlpha(dtMs: number, tauMs = 16): number {
  const safeDt = Math.max(1, Math.min(100, Number.isFinite(dtMs) ? dtMs : 16.7));
  const safeTau = Math.max(4, Number.isFinite(tauMs) ? tauMs : 16);
  return Math.max(0.12, Math.min(1, 1 - Math.exp(-safeDt / safeTau)));
}

/**
 * Speed-adaptive display-frame micro-glider for 60FPS canvas skeleton rendering:
 * gently absorbs sub-frame camera/extrapolation sawtooth jitter when joints are calm (`d <= 0.004`),
 * while tracking deliberate limb movement (`d >= 0.016`) nearly 1:1 with zero rubber-band lag.
 */
export function glideRenderPoseLandmarks<T extends PoseLandmark>(
  prev: readonly T[] | null,
  target: readonly T[],
  dtMs: number,
): T[] {
  const safeDt = Math.max(1, Math.min(100, Number.isFinite(dtMs) ? dtMs : 16.7));
  return target.map((tLm, idx) => {
    const pLm = prev?.[idx];
    if (!pLm || (tLm.visibility ?? 1) < 0.05 || (pLm.visibility ?? 1) < 0.05) {
      return { ...tLm };
    }
    const dx = tLm.x - pLm.x;
    const dy = tLm.y - pLm.y;
    const dist2d = Math.hypot(dx, dy);
    if (!Number.isFinite(dist2d) || dist2d > 0.18) {
      return { ...tLm };
    }
    const motionT = Math.max(0, Math.min(1, (dist2d - 0.004) / 0.012));
    const tauMs = 38 - motionT * (38 - 9);
    const alpha = Math.max(0.18, Math.min(0.92, 1 - Math.exp(-safeDt / tauMs)));
    const pz = pLm.z ?? 0;
    const tz = tLm.z ?? pz;
    return {
      ...tLm,
      x: pLm.x + dx * alpha,
      y: pLm.y + dy * alpha,
      z: pz + (tz - pz) * alpha,
    };
  });
}

class LowPassFilter {
  private initialized = false;
  private yPrev = 0;

  filter(value: number, alpha: number): number {
    if (!this.initialized) {
      this.initialized = true;
      this.yPrev = value;
      return value;
    }
    const y = alpha * value + (1 - alpha) * this.yPrev;
    this.yPrev = y;
    return y;
  }

  reset(): void {
    this.initialized = false;
    this.yPrev = 0;
  }
}

class OneEuroScalar {
  private readonly xFilter = new LowPassFilter();
  private readonly dxFilter = new LowPassFilter();
  private lastTimestampMs: number | null = null;
  private prevRaw = 0;

  constructor(
    public readonly minCutoff = 1.15,
    public readonly beta = 0.06,
    private readonly dCutoff = 1.0,
  ) {}

  private alpha(cutoff: number, dtSec: number): number {
    const tau = 1.0 / (2 * Math.PI * cutoff);
    return 1.0 / (1.0 + tau / Math.max(dtSec, 1e-4));
  }

  filter(value: number, timestampMs: number): number {
    if (this.lastTimestampMs === null) {
      this.lastTimestampMs = timestampMs;
      this.prevRaw = value;
      return this.xFilter.filter(value, 1);
    }

    // Guard duplicate / non-monotonic timestamps (prevents dt=0.001s 1000x velocity spike)
    if (timestampMs <= this.lastTimestampMs) {
      return this.xFilter.filter(value, 0);
    }

    const dtSec = Math.max(0.004, (timestampMs - this.lastTimestampMs) / 1000);
    this.lastTimestampMs = timestampMs;

    const dx = (value - this.prevRaw) / dtSec;
    this.prevRaw = value;

    const edx = this.dxFilter.filter(dx, this.alpha(this.dCutoff, dtSec));
    const cutoff = this.minCutoff + this.beta * Math.abs(edx);
    return this.xFilter.filter(value, this.alpha(cutoff, dtSec));
  }

  reset(): void {
    this.xFilter.reset();
    this.dxFilter.reset();
    this.lastTimestampMs = null;
    this.prevRaw = 0;
  }
}

/**
 * 3D/2D Clinical One-Euro Landmark Filter across 33 MediaPipe Pose landmarks.
 * Resets automatically if landmarks disappear for > 500ms.
 */
export class ClinicalOneEuroLandmarkFilter {
  private filters: { x: OneEuroScalar; y: OneEuroScalar; z: OneEuroScalar }[] = [];
  private lastSeenMs: number | null = null;
  private readonly rustBank: RustPoseOneEuroFilterHandle;

  constructor(
    public readonly minCutoff = 1.15,
    public readonly beta = 0.06,
    private readonly dCutoff = 1.0,
  ) {
    this.rustBank = new RustPoseOneEuroFilterHandle(33, minCutoff, beta, dCutoff);
  }

  reset(): void {
    this.rustBank.reset();
    for (const f of this.filters) {
      f.x.reset();
      f.y.reset();
      f.z.reset();
    }
    this.lastSeenMs = null;
  }

  dispose(): void {
    this.rustBank?.dispose();
    this.filters.length = 0;
    this.lastSeenMs = null;
  }

  filterLandmarks(landmarks: readonly PoseLandmark[], timestampMs: number): PoseLandmark[] {
    const wasmFiltered = this.rustBank.filter(landmarks, timestampMs);
    if (wasmFiltered) {
      this.lastSeenMs = timestampMs;
      return wasmFiltered;
    }

    if (this.lastSeenMs !== null && timestampMs - this.lastSeenMs > MISSING_RESET_MS) {
      this.reset();
    }
    this.lastSeenMs = timestampMs;

    while (this.filters.length < landmarks.length) {
      this.filters.push({
        x: new OneEuroScalar(this.minCutoff, this.beta, this.dCutoff),
        y: new OneEuroScalar(this.minCutoff, this.beta, this.dCutoff),
        z: new OneEuroScalar(this.minCutoff, this.beta, this.dCutoff),
      });
    }

    return landmarks.map((lm, i) => {
      const f = this.filters[i];
      const valid =
        Number.isFinite(lm.x) &&
        Number.isFinite(lm.y) &&
        (lm.visibility === undefined || lm.visibility >= 0.05);
      if (!valid) {
        f.x.reset();
        f.y.reset();
        f.z.reset();
        return { ...lm };
      }
      let filteredZ = lm.z;
      if (lm.z !== undefined && Number.isFinite(lm.z)) {
        filteredZ = f.z.filter(lm.z, timestampMs);
      } else {
        f.z.reset();
      }
      return {
        x: f.x.filter(lm.x, timestampMs),
        y: f.y.filter(lm.y, timestampMs),
        z: filteredZ,
        visibility: lm.visibility,
      };
    });
  }
}

/**
 * Dual-hand 21-point MediaPipe Hand One-Euro filter (minCutoff = 1.15, beta = 0.06)
 * eliminating fine-motor tremor spikes while preserving crisp pinch/wrist tracking at 60fps.
 */
export class ClinicalHandOneEuroFilter {
  private readonly sideFilters: Record<BodySide, ClinicalOneEuroLandmarkFilter>;

  constructor(minCutoff = 1.15, beta = 0.06, dCutoff = 1.0) {
    this.sideFilters = {
      left: new ClinicalOneEuroLandmarkFilter(minCutoff, beta, dCutoff),
      right: new ClinicalOneEuroLandmarkFilter(minCutoff, beta, dCutoff),
    };
  }

  reset(side?: BodySide): void {
    if (side) {
      this.sideFilters[side].reset();
      return;
    }
    this.sideFilters.left.reset();
    this.sideFilters.right.reset();
  }

  dispose(): void {
    this.sideFilters.left.dispose();
    this.sideFilters.right.dispose();
  }

  filterHand(side: BodySide, handLandmarks: readonly PoseLandmark[], timestampMs: number): PoseLandmark[] {
    return this.sideFilters[side].filterLandmarks(handLandmarks, timestampMs);
  }
}

interface SideAngleState {
  smoothedAngle: number | null;
  lastUpdateMs: number | null;
  missingSinceMs: number | null;
}

/**
 * Per-side Joint Angle Smoother with EMA (alpha = 0.35) and Spike Clamp
 * (MAX_DELTA_DEG_PER_FRAME = 28° when dt < 150ms).
 * Maintains separate left/right state and clears automatically on exercise switch
 * or landmark absence > 500ms.
 */
export class JointAngleSmoother {
  private exerciseKey = '';
  private readonly sideState: Record<BodySide, SideAngleState> = {
    left: { smoothedAngle: null, lastUpdateMs: null, missingSinceMs: null },
    right: { smoothedAngle: null, lastUpdateMs: null, missingSinceMs: null },
  };

  reset(side?: BodySide): void {
    const sides: BodySide[] = side ? [side] : ['left', 'right'];
    for (const s of sides) {
      this.sideState[s] = { smoothedAngle: null, lastUpdateMs: null, missingSinceMs: null };
    }
  }

  setExercise(exerciseId: string): void {
    if (this.exerciseKey !== exerciseId) {
      this.exerciseKey = exerciseId;
      this.reset();
    }
  }

  /**
   * Updates smoothed angle for a side. If rawAngle is null (occluded/out-of-bounds),
   * holds the last reliable angle (never jumps to 0 or 180) and resets if missing > 500ms.
   */
  update(side: BodySide, rawAngle: number | null, timestampMs: number): {
    smoothed: number | null;
    lastReliable: number | null;
    clampedSpike: boolean;
  } {
    const state = this.sideState[side];

    if (rawAngle === null || !Number.isFinite(rawAngle)) {
      if (state.missingSinceMs === null) {
        state.missingSinceMs = timestampMs;
      } else if (timestampMs - state.missingSinceMs > MISSING_RESET_MS) {
        this.reset(side);
        return { smoothed: null, lastReliable: null, clampedSpike: false };
      }
      return {
        smoothed: null,
        lastReliable: state.smoothedAngle,
        clampedSpike: false,
      };
    }

    state.missingSinceMs = null;

    if (state.smoothedAngle === null || state.lastUpdateMs === null) {
      state.smoothedAngle = rawAngle;
      state.lastUpdateMs = timestampMs;
      return { smoothed: rawAngle, lastReliable: rawAngle, clampedSpike: false };
    }

    const dtMs = Math.max(0, timestampMs - state.lastUpdateMs);
    if (dtMs > MISSING_RESET_MS) {
      state.smoothedAngle = rawAngle;
      state.lastUpdateMs = timestampMs;
      return { smoothed: rawAngle, lastReliable: rawAngle, clampedSpike: false };
    }

    let candidateAngle = rawAngle;
    let clampedSpike = false;

    if (dtMs < SPIKE_WINDOW_MS) {
      const delta = rawAngle - state.smoothedAngle;
      if (Math.abs(delta) > MAX_DELTA_DEG_PER_FRAME) {
        candidateAngle = state.smoothedAngle + Math.sign(delta) * MAX_DELTA_DEG_PER_FRAME;
        clampedSpike = true;
      }
    }

    const nextSmoothed = SMOOTHING_ALPHA * candidateAngle + (1 - SMOOTHING_ALPHA) * state.smoothedAngle;
    state.smoothedAngle = nextSmoothed;
    state.lastUpdateMs = timestampMs;

    return {
      smoothed: Number(nextSmoothed.toFixed(2)),
      lastReliable: Number(nextSmoothed.toFixed(2)),
      clampedSpike,
    };
  }

  getLastReliable(side: BodySide): number | null {
    return this.sideState[side].smoothedAngle;
  }
}

