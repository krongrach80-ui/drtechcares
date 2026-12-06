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
  /** Optional distant person head box from PoseLandmarker when full-frame FaceLandmarker has not locked yet */
  personHeadHint?: EnrollmentRawFaceBox | null;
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
export const ENROLLMENT_MAX_ZOOM = 8.0;
export const ENROLLMENT_MIN_SATISFIED_FACE_H = 0.26;
export const ENROLLMENT_FAR_FLOOR_FACE_H = 0.20;
export const ENROLLMENT_EXTREME_FAR_FLOOR_FACE_H = 0.12;
export const ENROLLMENT_LOCK_SETTLE_MS = 260;
export const ENROLLMENT_LOST_FACE_RELOCK_MS = 1600;
export const ENROLLMENT_MAX_ZOOM_VELOCITY_PER_SEC = 1.25;
export const ENROLLMENT_MIN_SATISFIED_SHARPNESS = 4.0;
export const ENROLLMENT_INDOOR_ADAPTIVE_SHARPNESS = 0.8;
export const ENROLLMENT_SOFT_SHARPNESS_ADAPT_MS = 1050;
export const ENROLLMENT_MAX_CONVERGENCE_MS = 1650;

export interface EnrollmentTelephotoTile extends EnrollmentRoiRect {
  label: string;
  zoomHint: number;
}

/**
 * 8-tile multi-scale full-sensor digital telephoto search pyramid (2.0x -> 4.6x)
 * so FaceID120Scanner immediately detects distant patients anywhere in the room (2m-8m+)
 * and hands the tiny face coordinates straight to Extreme 8.0x Auto-Zoom.
 */
export const ENROLLMENT_TELEPHOTO_SEARCH_TILES: readonly EnrollmentTelephotoTile[] = [
  { label: 'center-upper-2.2x', x: 0.27, y: 0.06, w: 0.46, h: 0.56, zoomHint: 2.2 },
  { label: 'deep-center-3.2x', x: 0.34, y: 0.12, w: 0.32, h: 0.42, zoomHint: 3.2 },
  { label: 'ultra-center-4.6x', x: 0.39, y: 0.16, w: 0.22, h: 0.30, zoomHint: 4.6 },
  { label: 'left-upper-2.2x', x: 0.02, y: 0.08, w: 0.46, h: 0.60, zoomHint: 2.2 },
  { label: 'right-upper-2.2x', x: 0.52, y: 0.08, w: 0.46, h: 0.60, zoomHint: 2.2 },
  { label: 'deep-left-3.4x', x: 0.08, y: 0.12, w: 0.30, h: 0.42, zoomHint: 3.4 },
  { label: 'deep-right-3.4x', x: 0.62, y: 0.12, w: 0.30, h: 0.42, zoomHint: 3.4 },
  { label: 'center-mid-2.0x', x: 0.25, y: 0.24, w: 0.50, h: 0.62, zoomHint: 2.0 },
] as const;

/**
 * Stateful round-robin telephoto tile scanner used ONLY when full-frame detection returns 0 faces.
 */
export class EnrollmentFarRangeSearchScanner {
  private tileCursor = 0;
  private consecutiveMisses = 0;
  private lastHitTileIndex: number | null = null;
  private searching = false;

  reset(): void {
    this.tileCursor = 0;
    this.consecutiveMisses = 0;
    this.lastHitTileIndex = null;
    this.searching = false;
  }

  markFaceFound(tileIndex: number | null): void {
    this.consecutiveMisses = 0;
    if (
      tileIndex !== null &&
      tileIndex >= 0 &&
      tileIndex < ENROLLMENT_TELEPHOTO_SEARCH_TILES.length
    ) {
      this.lastHitTileIndex = tileIndex;
    }
    this.searching = false;
  }

  nextSearchTileOnMiss(): { tile: EnrollmentTelephotoTile; tileIndex: number } {
    this.consecutiveMisses += 1;
    this.searching = true;
    if (this.consecutiveMisses === 1 && this.lastHitTileIndex !== null) {
      const idx = this.lastHitTileIndex;
      return { tile: ENROLLMENT_TELEPHOTO_SEARCH_TILES[idx], tileIndex: idx };
    }
    const idx = this.tileCursor % ENROLLMENT_TELEPHOTO_SEARCH_TILES.length;
    this.tileCursor = (this.tileCursor + 1) % ENROLLMENT_TELEPHOTO_SEARCH_TILES.length;
    return { tile: ENROLLMENT_TELEPHOTO_SEARCH_TILES[idx], tileIndex: idx };
  }

  isSearching(): boolean {
    return this.searching;
  }
}

/**
 * Extracts a normalized head bounding box from MediaPipe 33-point PoseLandmarker output
 * so a standing/seated person spotted 4m-8m+ away immediately triggers Auto-Zoom onto their head.
 */
export function extractPersonHeadBoxFromPose(
  poseLandmarks: readonly { x: number; y: number; visibility?: number }[] | null | undefined,
): EnrollmentRawFaceBox | null {
  if (!poseLandmarks || poseLandmarks.length < 13) return null;
  const nose = poseLandmarks[0];
  const lEye = poseLandmarks[2];
  const rEye = poseLandmarks[5];
  const lEar = poseLandmarks[7];
  const rEar = poseLandmarks[8];
  const lShoulder = poseLandmarks[11];
  const rShoulder = poseLandmarks[12];
  const isVis = (pt?: { x: number; y: number; visibility?: number }) =>
    Boolean(
      pt &&
        Number.isFinite(pt.x) &&
        Number.isFinite(pt.y) &&
        pt.x >= 0.01 &&
        pt.x <= 0.99 &&
        pt.y >= 0.01 &&
        pt.y <= 0.99 &&
        (pt.visibility ?? 1) >= 0.25,
    );
  const headAnchors = [nose, lEye, rEye, lEar, rEar].filter(isVis) as Array<{
    x: number;
    y: number;
    visibility?: number;
  }>;
  if (headAnchors.length === 0) return null;

  const cx = headAnchors.reduce((acc, p) => acc + p.x, 0) / headAnchors.length;
  const cy = headAnchors.reduce((acc, p) => acc + p.y, 0) / headAnchors.length;
  const earSpan =
    isVis(lEar) && isVis(rEar) ? Math.hypot(rEar!.x - lEar!.x, rEar!.y - lEar!.y) : 0;
  const eyeSpan =
    isVis(lEye) && isVis(rEye) ? Math.hypot(rEye!.x - lEye!.x, rEye!.y - lEye!.y) : 0;
  const shoulderSpan =
    isVis(lShoulder) && isVis(rShoulder)
      ? Math.hypot(rShoulder!.x - lShoulder!.x, rShoulder!.y - lShoulder!.y)
      : 0;
  // Estimate true anatomical face height (~1.45x ear span or ~0.55x shoulder width)
  const estFaceH = clamp(
    Math.max(earSpan * 1.45, eyeSpan * 2.5, shoulderSpan * 0.55, 0.045),
    0.03,
    0.55,
  );
  const estFaceW = clamp(estFaceH * 0.78, 0.024, 0.45);
  return {
    x: clamp(cx - estFaceW * 0.5, 0, 1 - estFaceW),
    y: clamp(cy - estFaceH * 0.48, 0, 1 - estFaceH),
    width: estFaceW,
    height: estFaceH,
  };
}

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
  const adaptiveMargin = zoomState.roiW < 0.25 ? Math.max(marginScale, 1.32) : marginScale;
  const w = clamp(zoomState.roiW * adaptiveMargin, 0.12, 1);
  const h = clamp(zoomState.roiH * adaptiveMargin, 0.12, 1);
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
    // Engage full hardware optical/UVC zoom capability on distant faces (up to device zoomCap.max)
    // so optical resolution maximizes before digital zoom scales further.
    const ratio = desiredZoom > 2.4 ? 0.9 : 0.78;
    const targetOptical = clamp(desiredZoom * ratio, zoomCap.min, zoomCap.max);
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
  private extremeZoom = 1;
  private extremePanCx = 0.5;
  private extremePanCy = 0.5;
  private extremeFarEngaged = false;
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
    this.extremeZoom = 1;
    this.extremePanCx = 0.5;
    this.extremePanCy = 0.5;
    this.extremeFarEngaged = false;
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
    const maxZoom = clamp(input.maxZoom ?? ENROLLMENT_MAX_ZOOM, 1.5, 8.0);
    const box = input.faceBox ?? null;
    const hasValidFace = Boolean(
      input.hasFace &&
        box &&
        Number.isFinite(box.width) &&
        Number.isFinite(box.height) &&
        box.width > 0.008 &&
        box.height > 0.01,
    );
    const hintBox = !hasValidFace ? (input.personHeadHint ?? null) : null;
    const hasPersonHint = Boolean(
      hintBox &&
        Number.isFinite(hintBox.width) &&
        Number.isFinite(hintBox.height) &&
        hintBox.width > 0.008 &&
        hintBox.height > 0.01,
    );
    const activeTargetBox = hasValidFace ? box : hasPersonHint ? hintBox : null;
    const hasZoomTarget = hasValidFace || hasPersonHint;
    const faceCount = input.faceCount ?? (hasValidFace ? 1 : 0);
    const spoofDetected = Boolean(input.spoofDetected);

    const faceCx =
      hasZoomTarget && activeTargetBox
        ? clamp(activeTargetBox.x + activeTargetBox.width * 0.5, 0.02, 0.98)
        : 0.5;
    const faceCy =
      hasZoomTarget && activeTargetBox
        ? clamp(activeTargetBox.y + activeTargetBox.height * 0.5, 0.02, 0.98)
        : 0.5;
    const rawW = hasZoomTarget && activeTargetBox ? clamp(activeTargetBox.width, 0.008, 1) : 0;
    const rawH = hasZoomTarget && activeTargetBox ? clamp(activeTargetBox.height, 0.01, 1) : 0;

    // Once actively scanning with a visible face, damp zoom oscillations smoothly while allowing
    // responsive micro-panning during 360-degree head turns (when face leaves, use real wall dtMs).
    const stepDtMs = this.satisfied && hasValidFace ? Math.min(dtMs, 22) : dtMs;
    const rawState = this.controller.step({
      hasFace: hasZoomTarget,
      faceCx,
      faceCy,
      faceW: rawW,
      faceH: rawH,
      dtMs: stepDtMs,
      targetFaceH,
      maxZoom: Math.min(maxZoom, 4.0),
    });

    // Extreme Max-Capability Auto-Zoom extension (up to 8.0x):
    // Rust WASM Pillar 23 clamps at 4.0x / fh >= 0.055; for very distant people (2.5m-8m+)
    // smoothly drive magnification all the way to full `maxZoom` (8.0x) so any detected person
    // fills the circular viewfinder crisply regardless of distance.
    let desiredExtremeZoom = rawState.zoom;
    let desiredExtremeCx = rawState.panCx;
    let desiredExtremeCy = rawState.panCy;
    if (hasZoomTarget) {
      if (!this.extremeFarEngaged) {
        if (rawH < 0.275 || rawW < 0.165) {
          this.extremeFarEngaged = true;
        }
      } else if (rawH > 0.35 && rawW > 0.22) {
        this.extremeFarEngaged = false;
      }
      if (this.extremeFarEngaged) {
        const neededZoom = Math.max(
          targetFaceH / Math.max(rawH, 0.018),
          (targetFaceH * 0.66) / Math.max(rawW, 0.014),
        );
        desiredExtremeZoom = clamp(Math.max(rawState.zoom, neededZoom), 1, maxZoom);
        desiredExtremeCx = clamp(faceCx, 0.03, 0.97);
        desiredExtremeCy = clamp(faceCy - rawH * 0.04, 0.04, 0.96);
      } else {
        desiredExtremeZoom = 1;
        desiredExtremeCx = 0.5;
        desiredExtremeCy = 0.5;
      }
    } else if (this.missingMs >= 850) {
      this.extremeFarEngaged = false;
      desiredExtremeZoom = 1;
      desiredExtremeCx = 0.5;
      desiredExtremeCy = 0.5;
    } else {
      desiredExtremeZoom = this.extremeZoom;
      desiredExtremeCx = this.extremePanCx;
      desiredExtremeCy = this.extremePanCy;
    }

    const extDtSec = clamp(stepDtMs, 4, 250) * 0.001;
    const extAlphaZ = 1 - Math.exp(-extDtSec * (desiredExtremeZoom > this.extremeZoom ? 6.2 : 3.8));
    const extAlphaP = 1 - Math.exp(-extDtSec * (hasZoomTarget ? 8.5 : 3.5));
    this.extremeZoom = clamp(
      this.extremeZoom + (desiredExtremeZoom - this.extremeZoom) * extAlphaZ,
      1,
      maxZoom,
    );
    if (Math.abs(this.extremeZoom - 1) < 0.008 && desiredExtremeZoom <= 1.01) {
      this.extremeZoom = 1;
    }
    this.extremePanCx = clamp(
      this.extremePanCx + (desiredExtremeCx - this.extremePanCx) * extAlphaP,
      0,
      1,
    );
    this.extremePanCy = clamp(
      this.extremePanCy + (desiredExtremeCy - this.extremePanCy) * extAlphaP,
      0,
      1,
    );

    const needsExtremeOverride =
      this.extremeZoom > rawState.zoom + 0.04 ||
      (this.extremeFarEngaged && desiredExtremeZoom > 3.6);
    let effectiveState: RustFaceAutoZoomState = needsExtremeOverride
      ? (() => {
          const z = this.extremeZoom;
          const roiW = 1 / z;
          const roiH = 1 / z;
          const clampedCx = clamp(this.extremePanCx, roiW * 0.5, 1 - roiW * 0.5);
          const clampedCy = clamp(this.extremePanCy, roiH * 0.5, 1 - roiH * 0.5);
          return {
            zoom: Number(z.toFixed(3)),
            panCx: Number(clampedCx.toFixed(4)),
            panCy: Number(clampedCy.toFixed(4)),
            roiX: Number(clamp(clampedCx - roiW * 0.5, 0, 1 - roiW).toFixed(4)),
            roiY: Number(clamp(clampedCy - roiH * 0.5, 0, 1 - roiH).toFixed(4)),
            roiW: Number(roiW.toFixed(4)),
            roiH: Number(roiH.toFixed(4)),
            isZoomActive: z >= 1.12,
            farDistanceMode: true,
            acceleratedByRustWasm: rawState.acceleratedByRustWasm,
          };
        })()
      : rawState;
    if (!needsExtremeOverride) {
      this.extremeZoom = rawState.zoom;
      this.extremePanCx = rawState.panCx;
      this.extremePanCy = rawState.panCy;
    }

    // While actively scanning, keep zoom from pumping downward during brief side-profile turns
    if (this.satisfied && hasValidFace && effectiveState.zoom < this.lockedZoomFloor * 0.92) {
      const heldZoom = clamp(
        this.prevZoom + (Math.max(effectiveState.zoom, this.lockedZoomFloor * 0.92) - this.prevZoom) * 0.25,
        1,
        maxZoom,
      );
      const roiW = 1 / heldZoom;
      const roiH = 1 / heldZoom;
      const clampedCx = clamp(effectiveState.panCx, roiW * 0.5, 1 - roiW * 0.5);
      const clampedCy = clamp(effectiveState.panCy, roiH * 0.5, 1 - roiH * 0.5);
      effectiveState = {
        ...effectiveState,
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
      if (hasPersonHint) {
        // Distant person spotted by PoseLandmarker: actively zoom onto their head immediately
        // so the telephoto ROI pulls their face close enough for 478-pt FaceLandmarker lock,
        // while keeping `canStartScan: false` until genuine facial landmarks arrive.
        this.missingMs = 0;
        const hintProg = Number(
          clamp((effectiveFaceH / ENROLLMENT_MIN_SATISFIED_FACE_H) * 0.45, 0.08, 0.48).toFixed(2),
        );
        return {
          phase: this.satisfied ? 'SATISFIED_SCANNING' : 'ZOOMING',
          zoomState: effectiveState,
          isSatisfied: this.satisfied,
          canStartScan: false,
          lockProgress01: this.satisfied ? 1 : hintProg,
          effectiveFaceH: Number(effectiveFaceH.toFixed(3)),
          effectiveFaceW: Number(effectiveFaceW.toFixed(3)),
          inZoomedCircleGuide: false,
          detectionRoi,
          displayZoom,
          reasonCode: 'ZOOMING_IN',
        };
      }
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
    const atMaxZoom = effectiveState.zoom >= maxZoom - 0.18;
    const minActiveFaceH = atMaxZoom ? ENROLLMENT_EXTREME_FAR_FLOOR_FACE_H : ENROLLMENT_FAR_FLOOR_FACE_H;
    if (inZoomedCircleGuide && effectiveFaceH >= minActiveFaceH) {
      this.singleFaceHoldMs = Math.min(ENROLLMENT_MAX_CONVERGENCE_MS + 500, this.singleFaceHoldMs + dtMs);
    } else {
      this.singleFaceHoldMs = Math.max(0, this.singleFaceHoldMs - dtMs * 0.5);
    }

    // Evaluate satisfaction criteria:
    // 1. Face magnified to optimal clinical size inside circular aperture (or maxed out on extreme distance)
    const sizeSatisfied =
      effectiveFaceH >= ENROLLMENT_MIN_SATISFIED_FACE_H ||
      (atMaxZoom && effectiveFaceH >= ENROLLMENT_EXTREME_FAR_FLOOR_FACE_H);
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

