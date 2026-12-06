/**
 * Enrollment Auto-Zoom Satisfaction Gate (Rust WASM Pillar 23 Powered)
 *
 * Smoothly auto-zooms (optical hardware zoom when available + 60FPS Rust WASM digital pan/zoom
 * up to 3.2x + 2-Stage full-resolution sensor ROI) onto the registering patient's face until
 * framing, magnification, stability, and clarity satisfy clinical enrollment standards, and ONLY
 * THEN unlocks the 360-degree 120-frame Face ID 3D capture pipeline.
 */

import {
  RustFaceAutoZoomController,
  type RustFaceAutoZoomState,
} from './rustBiometricsWasm';

export type EnrollmentAutoZoomPhase =
  | 'SEARCHING'
  | 'ZOOMING'
  | 'LOCKING'
  | 'SATISFIED_SCANNING';

export interface EnrollmentRawFaceBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface EnrollmentRoiRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface EnrollmentAutoZoomStepInput {
  hasFace: boolean;
  faceBox?: EnrollmentRawFaceBox | null;
  faceCount?: number;
  spoofDetected?: boolean;
  sharpness?: number | null;
  dtMs: number;
  targetFaceH?: number;
  maxZoom?: number;
}

export interface EnrollmentAutoZoomReport {
  phase: EnrollmentAutoZoomPhase;
  zoomState: RustFaceAutoZoomState;
  isSatisfied: boolean;
  canStartScan: boolean;
  lockProgress01: number;
  effectiveFaceH: number;
  effectiveFaceW: number;
  inZoomedCircleGuide: boolean;
  detectionRoi: EnrollmentRoiRect | null;
  displayZoom: number;
  reasonCode:
    | 'NO_FACE'
    | 'MULTI_FACE'
    | 'SPOOF_BLOCKED'
    | 'ZOOMING_IN'
    | 'CENTERING'
    | 'BLURRY'
    | 'SETTLING'
    | 'SATISFIED';
}

export interface CircularStageZoomTransform {
  tx: number;
  ty: number;
  scale: number;
  cssTransform: string;
}

export const ENROLLMENT_TARGET_FACE_H = 0.44;
export const ENROLLMENT_MAX_ZOOM = 3.2;
export const ENROLLMENT_MIN_SATISFIED_FACE_H = 0.26;
export const ENROLLMENT_FAR_FLOOR_FACE_H = 0.20;
export const ENROLLMENT_LOCK_SETTLE_MS = 260;
export const ENROLLMENT_LOST_FACE_RELOCK_MS = 1600;
export const ENROLLMENT_MAX_ZOOM_VELOCITY_PER_SEC = 0.95;
export const ENROLLMENT_MIN_SATISFIED_SHARPNESS = 4.0;
export const ENROLLMENT_INDOOR_ADAPTIVE_SHARPNESS = 0.8;
export const ENROLLMENT_SOFT_SHARPNESS_ADAPT_MS = 1050;
export const ENROLLMENT_MAX_CONVERGENCE_MS = 1650;

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Computes GPU `translate3d + scale` CSS transform for the circular Face ID viewfinder wrapper
 * (`origin-top-left`, containing mirrored `object-cover` video + 3D TrueDepth mesh canvas).
 */
export function computeCircularStageAutoZoomTransform(params: {
  videoW: number;
  videoH: number;
  apertureSizePx: number;
  zoom: number;
  panCx: number;
  panCy: number;
  mirrored?: boolean;
}): CircularStageZoomTransform {
  const {
    videoW,
    videoH,
    apertureSizePx,
    zoom,
    panCx,
    panCy,
    mirrored = true,
  } = params;
  if (
    !Number.isFinite(zoom) ||
    zoom <= 1.005 ||
    apertureSizePx <= 0 ||
    videoW <= 0 ||
    videoH <= 0
  ) {
    return {
      tx: 0,
      ty: 0,
      scale: 1,
      cssTransform: 'translate3d(0px, 0px, 0) scale(1)',
    };
  }
  const coverScale = Math.max(apertureSizePx / videoW, apertureSizePx / videoH);
  const renderW = videoW * coverScale;
  const renderH = videoH * coverScale;
  const ox = (renderW - apertureSizePx) * 0.5;
  const oy = (renderH - apertureSizePx) * 0.5;
  const visCx = (mirrored ? 1 - panCx : panCx) * renderW - ox;
  const visCy = panCy * renderH - oy;
  const tx = Math.max(
    apertureSizePx * (1 - zoom),
    Math.min(0, apertureSizePx * 0.5 - visCx * zoom),
  );
  const ty = Math.max(
    apertureSizePx * (1 - zoom),
    Math.min(0, apertureSizePx * 0.5 - visCy * zoom),
  );
  return {
    tx,
    ty,
    scale: zoom,
    cssTransform: `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${zoom.toFixed(4)})`,
  };
}

/**
 * Computes the active full-resolution sensor ROI (`[0..1]`) for 2-Stage MediaPipe detection.
 * Uses a generous margin (`1.18x`) so 360-degree head turns (left/right/up/down) never clip.
 */
export function computeEnrollmentDetectionRoi(
  zoomState: Pick<RustFaceAutoZoomState, 'isZoomActive' | 'panCx' | 'panCy' | 'roiW' | 'roiH'>,
  marginScale = 1.18,
): EnrollmentRoiRect | null {
  if (!zoomState.isZoomActive || zoomState.roiW >= 0.95 || zoomState.roiH >= 0.95) {
    return null;
  }
  const w = clamp(zoomState.roiW * marginScale, 0.24, 1);
  const h = clamp(zoomState.roiH * marginScale, 0.24, 1);
  const x = clamp(zoomState.panCx - w * 0.5, 0, 1 - w);
  const y = clamp(zoomState.panCy - h * 0.5, 0, 1 - h);
  return { x, y, w, h };
}

/**
 * Maps normalized `[0..1]` landmarks detected inside a zoomed sensor ROI back into full-frame
 * normalized `[0..1]` video coordinates.
 */
export function mapEnrollmentRoiLandmarksToFull<
  T extends { x: number; y: number; z?: number },
>(landmarks: readonly T[], roi: EnrollmentRoiRect | null): T[] {
  if (!roi) return [...landmarks];
  return landmarks.map((pt) => ({
    ...pt,
    x: roi.x + pt.x * roi.w,
    y: roi.y + pt.y * roi.h,
    ...(typeof pt.z === 'number' ? { z: pt.z * roi.w } : {}),
  }));
}

const cachedOpticalZoomCaps = new WeakMap<
  object,
  { min: number; max: number } | null
>();

/**
 * Best-effort hardware optical/UVC zoom helper: when a USB/PTZ clinical webcam exposes
 * `MediaTrackCapabilities.zoom`, gently nudges hardware zoom toward `desiredZoom` (clamped safely)
 * so the physical sensor captures higher optical resolution before digital scaling.
 * Capabilities are cached per MediaStreamTrack so Windows UVC drivers are never queried at 60Hz.
 */
export function tryApplyHardwareOpticalZoom(
  stream: MediaStream | null | undefined,
  desiredZoom: number,
  lastAppliedRef: { current: number },
): boolean {
  if (!stream || !Number.isFinite(desiredZoom)) return false;
  const track = stream.getVideoTracks?.()[0];
  if (!track || typeof track.getCapabilities !== 'function' || typeof track.applyConstraints !== 'function') {
    return false;
  }
  try {
    let zoomCap = cachedOpticalZoomCaps.get(track);
    if (zoomCap === undefined) {
      const caps = track.getCapabilities() as MediaTrackCapabilities & {
        zoom?: { min: number; max: number; step?: number };
      };
      if (
        caps?.zoom &&
        Number.isFinite(caps.zoom.min) &&
        Number.isFinite(caps.zoom.max) &&
        caps.zoom.max > caps.zoom.min + 0.05
      ) {
        zoomCap = { min: caps.zoom.min, max: caps.zoom.max };
      } else {
        zoomCap = null;
      }
      cachedOpticalZoomCaps.set(track, zoomCap);
    }
    if (!zoomCap) return false;
    // Use moderate optical assist (capped at 1.8x or device max) so digital pan can still center off-axis faces
    const maxOptical = Math.min(zoomCap.max, Math.max(zoomCap.min, 1.8));
    const targetOptical = clamp(desiredZoom * 0.72, zoomCap.min, maxOptical);
    if (Math.abs(targetOptical - lastAppliedRef.current) < 0.08) {
      return false;
    }
    lastAppliedRef.current = targetOptical;
    void track
      .applyConstraints({
        advanced: [{ zoom: targetOptical } as MediaTrackConstraintSet],
      })
      .catch(() => {});
    return true;
  } catch {
    return false;
  }
}

/**
 * Stateful Rust WASM Auto-Zoom Acquisition & Satisfaction Gate for Face ID 3D Enrollment.
 *
 * Lifecycle:
 * 1. `SEARCHING`: waiting for a clear single face.
 * 2. `ZOOMING`: Rust WASM `RustFaceAutoZoomController` smoothly magnifies & centers the distant face.
 * 3. `LOCKING`: magnification, centering, stability & clarity all meet clinical thresholds ->
 *    holds steady for `380ms` (`lockProgress01: 0 -> 1`).
 * 4. `SATISFIED_SCANNING`: gate unlocks powerful 360-degree Face ID 3D enrollment! Keeps zoom
 *    steadily locked with gentle micro-panning throughout head turns; only re-arms if face leaves
 *    for > 1.6s or `reset()` is called.
 */
export class EnrollmentAutoZoomGate {
  private readonly controller = new RustFaceAutoZoomController();
  private satisfied = false;
  private satisfiedMs = 0;
  private singleFaceHoldMs = 0;
  private missingMs = 0;
  private prevZoom = 1;
  private smoothedZoomVelocity = 0;
  private lockedZoomFloor = 1;
  private lastState: RustFaceAutoZoomState = {
    zoom: 1,
    panCx: 0.5,
    panCy: 0.5,
    roiX: 0,
    roiY: 0,
    roiW: 1,
    roiH: 1,
    isZoomActive: false,
    farDistanceMode: false,
    acceleratedByRustWasm: false,
  };

  reset(): void {
    this.controller.reset();
    this.satisfied = false;
    this.satisfiedMs = 0;
    this.singleFaceHoldMs = 0;
    this.missingMs = 0;
    this.prevZoom = 1;
    this.smoothedZoomVelocity = 0;
    this.lockedZoomFloor = 1;
    this.lastState = {
      zoom: 1,
      panCx: 0.5,
      panCy: 0.5,
      roiX: 0,
      roiY: 0,
      roiW: 1,
      roiH: 1,
      isZoomActive: false,
      farDistanceMode: false,
      acceleratedByRustWasm: false,
    };
  }

  dispose(): void {
    this.controller.dispose();
  }

  isSatisfied(): boolean {
    return this.satisfied;
  }

  getLastZoomState(): RustFaceAutoZoomState {
    return this.lastState;
  }

  step(input: EnrollmentAutoZoomStepInput): EnrollmentAutoZoomReport {
    const dtMs = clamp(input.dtMs, 4, 250);
    const dtSec = dtMs * 0.001;
    const targetFaceH = clamp(input.targetFaceH ?? ENROLLMENT_TARGET_FACE_H, 0.30, 0.54);
    const maxZoom = clamp(input.maxZoom ?? ENROLLMENT_MAX_ZOOM, 1.5, 3.8);
    const box = input.faceBox ?? null;
    const hasValidFace = Boolean(
      input.hasFace &&
        box &&
        Number.isFinite(box.width) &&
        Number.isFinite(box.height) &&
        box.width > 0.015 &&
        box.height > 0.02,
    );
    const faceCount = input.faceCount ?? (hasValidFace ? 1 : 0);
    const spoofDetected = Boolean(input.spoofDetected);

    const faceCx = hasValidFace && box ? clamp(box.x + box.width * 0.5, 0.02, 0.98) : 0.5;
    const faceCy = hasValidFace && box ? clamp(box.y + box.height * 0.5, 0.02, 0.98) : 0.5;
    const rawW = hasValidFace && box ? clamp(box.width, 0.02, 1) : 0;
    const rawH = hasValidFace && box ? clamp(box.height, 0.02, 1) : 0;

    // Once actively scanning with a visible face, damp zoom oscillations smoothly while allowing
    // responsive micro-panning during 360-degree head turns (when face leaves, use real wall dtMs).
    const stepDtMs = this.satisfied && hasValidFace ? Math.min(dtMs, 22) : dtMs;
    const rawState = this.controller.step({
      hasFace: hasValidFace,
      faceCx,
      faceCy,
      faceW: rawW,
      faceH: rawH,
      dtMs: stepDtMs,
      targetFaceH,
      maxZoom,
    });

    // While actively scanning, keep zoom from pumping downward during brief side-profile turns
    let effectiveState = rawState;
    if (this.satisfied && hasValidFace && rawState.zoom < this.lockedZoomFloor * 0.92) {
      const heldZoom = clamp(
        this.prevZoom + (Math.max(rawState.zoom, this.lockedZoomFloor * 0.92) - this.prevZoom) * 0.25,
        1,
        maxZoom,
      );
      const roiW = 1 / heldZoom;
      const roiH = 1 / heldZoom;
      const clampedCx = clamp(rawState.panCx, roiW * 0.5, 1 - roiW * 0.5);
      const clampedCy = clamp(rawState.panCy, roiH * 0.5, 1 - roiH * 0.5);
      effectiveState = {
        ...rawState,
        zoom: Number(heldZoom.toFixed(3)),
        panCx: Number(clampedCx.toFixed(4)),
        panCy: Number(clampedCy.toFixed(4)),
        roiX: Number(clamp(clampedCx - roiW * 0.5, 0, 1 - roiW).toFixed(4)),
        roiY: Number(clamp(clampedCy - roiH * 0.5, 0, 1 - roiH).toFixed(4)),
        roiW: Number(roiW.toFixed(4)),
        roiH: Number(roiH.toFixed(4)),
        isZoomActive: heldZoom >= 1.12,
      };
    }

    const rawZoomVelocity = Math.abs(effectiveState.zoom - this.prevZoom) / Math.max(0.016, dtSec);
    // Smooth zoom velocity with EMA so uneven/laggy rAF intervals cannot falsely spike velocity > threshold
    this.smoothedZoomVelocity = this.smoothedZoomVelocity * 0.65 + rawZoomVelocity * 0.35;
    const zoomVelocity = Math.min(rawZoomVelocity, this.smoothedZoomVelocity);
    this.prevZoom = effectiveState.zoom;
    this.lastState = effectiveState;

    const effectiveFaceH = rawH * effectiveState.zoom;
    const effectiveFaceW = rawW * effectiveState.zoom;
    const normPanDx = (faceCx - effectiveState.panCx) / Math.max(0.15, effectiveState.roiW);
    const normPanDy = (faceCy - effectiveState.panCy) / Math.max(0.15, effectiveState.roiH);
    const radialOffsetInAperture = Math.hypot(normPanDx, normPanDy);
    const inZoomedCircleGuide = hasValidFace && radialOffsetInAperture <= 0.38;
    const detectionRoi = computeEnrollmentDetectionRoi(effectiveState, 1.18);
    const displayZoom =
      effectiveState.zoom >= 1.12 ? Number(effectiveState.zoom.toFixed(1)) : 1;

    if (!hasValidFace) {
      this.missingMs += dtMs;
      this.satisfiedMs = Math.max(0, this.satisfiedMs - dtMs * 1.5);
      this.singleFaceHoldMs = Math.max(0, this.singleFaceHoldMs - dtMs * 1.5);
      if (this.satisfied && this.missingMs >= ENROLLMENT_LOST_FACE_RELOCK_MS) {
        this.satisfied = false;
        this.lockedZoomFloor = 1;
      }
      return {
        phase: this.satisfied ? 'SATISFIED_SCANNING' : 'SEARCHING',
        zoomState: effectiveState,
        isSatisfied: this.satisfied,
        canStartScan: this.satisfied,
        lockProgress01: this.satisfied ? 1 : 0,
        effectiveFaceH: 0,
        effectiveFaceW: 0,
        inZoomedCircleGuide: false,
        detectionRoi,
        displayZoom,
        reasonCode: 'NO_FACE',
      };
    }

    this.missingMs = 0;

    // Already locked & scanning: stay smoothly locked for crisp 360-degree capture
    if (this.satisfied) {
      return {
        phase: 'SATISFIED_SCANNING',
        zoomState: effectiveState,
        isSatisfied: true,
        canStartScan: true,
        lockProgress01: 1,
        effectiveFaceH: Number(effectiveFaceH.toFixed(3)),
        effectiveFaceW: Number(effectiveFaceW.toFixed(3)),
        inZoomedCircleGuide,
        detectionRoi,
        displayZoom,
        reasonCode: spoofDetected ? 'SPOOF_BLOCKED' : 'SATISFIED',
      };
    }

    if (spoofDetected) {
      this.satisfiedMs = 0;
      this.singleFaceHoldMs = 0;
      return {
        phase: 'ZOOMING',
        zoomState: effectiveState,
        isSatisfied: false,
        canStartScan: false,
        lockProgress01: 0,
        effectiveFaceH: Number(effectiveFaceH.toFixed(3)),
        effectiveFaceW: Number(effectiveFaceW.toFixed(3)),
        inZoomedCircleGuide,
        detectionRoi,
        displayZoom,
        reasonCode: 'SPOOF_BLOCKED',
      };
    }

    if (faceCount > 1) {
      this.satisfiedMs = Math.max(0, this.satisfiedMs - dtMs);
      this.singleFaceHoldMs = Math.max(0, this.singleFaceHoldMs - dtMs);
      return {
        phase: 'ZOOMING',
        zoomState: effectiveState,
        isSatisfied: false,
        canStartScan: false,
        lockProgress01: Number(clamp(this.satisfiedMs / ENROLLMENT_LOCK_SETTLE_MS, 0, 0.99).toFixed(2)),
        effectiveFaceH: Number(effectiveFaceH.toFixed(3)),
        effectiveFaceW: Number(effectiveFaceW.toFixed(3)),
        inZoomedCircleGuide,
        detectionRoi,
        displayZoom,
        reasonCode: 'MULTI_FACE',
      };
    }

    // Track continuous clear single-face framing so softly-lit indoor 720p webcams
    // (whose 112x112 Laplacian variance often reads 1.5..3.8) never deadlock at 74% forever.
    if (inZoomedCircleGuide && effectiveFaceH >= ENROLLMENT_FAR_FLOOR_FACE_H) {
      this.singleFaceHoldMs = Math.min(ENROLLMENT_MAX_CONVERGENCE_MS + 500, this.singleFaceHoldMs + dtMs);
    } else {
      this.singleFaceHoldMs = Math.max(0, this.singleFaceHoldMs - dtMs * 0.5);
    }

    // Evaluate satisfaction criteria:
    // 1. Face magnified to optimal clinical size inside circular aperture (or maxed out on extreme distance)
    const atMaxZoom = effectiveState.zoom >= maxZoom - 0.16;
    const sizeSatisfied =
      effectiveFaceH >= ENROLLMENT_MIN_SATISFIED_FACE_H ||
      (atMaxZoom && effectiveFaceH >= ENROLLMENT_FAR_FLOOR_FACE_H);
    // 2. Zoom sweep has converged smoothly (not still ramping rapidly)
    const zoomSettled =
      zoomVelocity <= ENROLLMENT_MAX_ZOOM_VELOCITY_PER_SEC ||
      this.singleFaceHoldMs >= ENROLLMENT_MAX_CONVERGENCE_MS;
    // 3. Face centered cleanly inside the zoomed circular ring
    const centeredInAperture = radialOffsetInAperture <= 0.34;
    // 4. Crisp sharpness: require >= 4.0 initially, adapting gracefully to >= 0.8 after 1.05s of steady
    //    single-face indoor webcam framing (still blocks covered/completely black lenses < 0.8).
    const activeSharpnessFloor =
      this.singleFaceHoldMs >= ENROLLMENT_SOFT_SHARPNESS_ADAPT_MS
        ? ENROLLMENT_INDOOR_ADAPTIVE_SHARPNESS
        : ENROLLMENT_MIN_SATISFIED_SHARPNESS;
    const sharpnessOk =
      input.sharpness === null ||
      input.sharpness === undefined ||
      !Number.isFinite(input.sharpness) ||
      input.sharpness >= activeSharpnessFloor;

    let reasonCode: EnrollmentAutoZoomReport['reasonCode'] = 'SETTLING';
    if (!sizeSatisfied || !zoomSettled) {
      reasonCode = 'ZOOMING_IN';
    } else if (!centeredInAperture) {
      reasonCode = 'CENTERING';
    } else if (!sharpnessOk) {
      reasonCode = 'BLURRY';
    }

    if (sizeSatisfied && zoomSettled && centeredInAperture && sharpnessOk) {
      this.satisfiedMs = Math.min(ENROLLMENT_LOCK_SETTLE_MS, this.satisfiedMs + dtMs);
      if (this.satisfiedMs >= ENROLLMENT_LOCK_SETTLE_MS) {
        this.satisfied = true;
        this.lockedZoomFloor = effectiveState.zoom;
        return {
          phase: 'SATISFIED_SCANNING',
          zoomState: effectiveState,
          isSatisfied: true,
          canStartScan: true,
          lockProgress01: 1,
          effectiveFaceH: Number(effectiveFaceH.toFixed(3)),
          effectiveFaceW: Number(effectiveFaceW.toFixed(3)),
          inZoomedCircleGuide,
          detectionRoi,
          displayZoom,
          reasonCode: 'SATISFIED',
        };
      }
      const lockFrac = clamp(this.satisfiedMs / ENROLLMENT_LOCK_SETTLE_MS, 0, 0.99);
      return {
        phase: 'LOCKING',
        zoomState: effectiveState,
        isSatisfied: false,
        canStartScan: false,
        lockProgress01: Number(clamp(0.75 + lockFrac * 0.24, 0.75, 0.99).toFixed(2)),
        effectiveFaceH: Number(effectiveFaceH.toFixed(3)),
        effectiveFaceW: Number(effectiveFaceW.toFixed(3)),
        inZoomedCircleGuide,
        detectionRoi,
        displayZoom,
        reasonCode: 'SETTLING',
      };
    }

    // Gently decay settle timer if still zooming/centering, while showing steady convergence progress
    this.satisfiedMs = Math.max(0, this.satisfiedMs - dtMs * 0.5);
    const sizeProg = clamp(effectiveFaceH / ENROLLMENT_MIN_SATISFIED_FACE_H, 0, 1);
    const centerProg = clamp(1 - Math.max(0, radialOffsetInAperture - 0.14) / 0.35, 0, 1);
    const holdBoost = clamp(this.singleFaceHoldMs / ENROLLMENT_SOFT_SHARPNESS_ADAPT_MS, 0, 1) * 0.14;
    const zoomConvergenceProg = Number(
      clamp(sizeProg * 0.52 + centerProg * 0.22 + holdBoost, 0.05, 0.88).toFixed(2),
    );
    return {
      phase: 'ZOOMING',
      zoomState: effectiveState,
      isSatisfied: false,
      canStartScan: false,
      lockProgress01: zoomConvergenceProg,
      effectiveFaceH: Number(effectiveFaceH.toFixed(3)),
      effectiveFaceW: Number(effectiveFaceW.toFixed(3)),
      inZoomedCircleGuide,
      detectionRoi,
      displayZoom,
      reasonCode,
    };
  }
}

