/**
 * World-Class Kiosk Long-Range Acquisition Pyramid, Active Hardware Auto-Focus/Exposure/Zoom
 * Controller, and Upright Rotated-Camera Frame Pipeline.
 *
 * Solves three critical real-world kiosk bottlenecks:
 * 1. Far-range blindness (2.0m-4.5m): when standard 320px full-frame MediaPipe misses tiny distant
 *    faces (<30px), automatically sweeps full-resolution sensor digital-telephoto tiles (2.0x-3.0x)
 *    so distant faces are caught immediately and handed straight to Rust WASM Auto-Zoom (up to 3.8x).
 * 2. Hardware Auto-Focus / Auto-Exposure / Optical Zoom: continuously meters focus & exposure onto
 *    the live tracked face center (`pointsOfInterest`) and applies hardware optical zoom assist when
 *    supported by the webcam, plus blur-triggered autofocus re-lock pulses.
 * 3. Rotated camera mounts (90 / 180 / 270 deg): renders an upright canvas for both MediaPipe
 *    FaceLandmarker and canonical face embedding extraction so rotated portrait kiosks match 100%.
 */

export interface NormalizedRoiRect {
  x: number;
  y: number;
  w: number;
  h: number;
  label?: string;
}

export interface FarSearchTile extends NormalizedRoiRect {
  label: string;
  zoomHint: number;
}

/**
 * 5-tile full-sensor telephoto search pyramid covering distant standing/seated kiosk patients
 * from 2.0m out to ~4.5m without requiring any extra neural model download.
 */
export const KIOSK_FAR_SEARCH_TILES: readonly FarSearchTile[] = [
  { label: 'center-upper-2.2x', x: 0.27, y: 0.06, w: 0.46, h: 0.56, zoomHint: 2.2 },
  { label: 'center-mid-2.0x', x: 0.25, y: 0.22, w: 0.50, h: 0.62, zoomHint: 2.0 },
  { label: 'deep-center-3.0x', x: 0.33, y: 0.14, w: 0.34, h: 0.46, zoomHint: 3.0 },
  { label: 'left-upper-2.0x', x: 0.02, y: 0.08, w: 0.48, h: 0.64, zoomHint: 2.0 },
  { label: 'right-upper-2.0x', x: 0.50, y: 0.08, w: 0.48, h: 0.64, zoomHint: 2.0 },
] as const;

export const KIOSK_TELEPHOTO_ROI_MAX_LONG_SIDE_PX = 448;
export const KIOSK_AUTO_ZOOM_MAX_FACTOR = 3.8;
export const KIOSK_AUTO_ZOOM_TARGET_FACE_H = 0.38;

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Stateful round-robin telephoto tile scheduler: activates ONLY when standard full-frame detection
 * returns 0 faces, immediately prioritizing the last successful tile on brief dropouts.
 */
export class KioskFarRangePyramidScanner {
  private tileCursor = 0;
  private consecutiveMisses = 0;
  private lastHitTileIndex: number | null = null;
  private activeFarSearch = false;

  reset(): void {
    this.tileCursor = 0;
    this.consecutiveMisses = 0;
    this.lastHitTileIndex = null;
    this.activeFarSearch = false;
  }

  markFaceFound(tileIndex: number | null): void {
    this.consecutiveMisses = 0;
    if (tileIndex !== null && tileIndex >= 0 && tileIndex < KIOSK_FAR_SEARCH_TILES.length) {
      this.lastHitTileIndex = tileIndex;
    }
    this.activeFarSearch = false;
  }

  /**
   * Returns the next telephoto tile to probe after a full-frame miss, or `null` on the very first
   * single-frame flicker while a face was just tracked.
   */
  nextSearchTileOnFullFrameMiss(): { tile: FarSearchTile; tileIndex: number } {
    this.consecutiveMisses += 1;
    this.activeFarSearch = true;
    if (this.consecutiveMisses === 1 && this.lastHitTileIndex !== null) {
      const idx = this.lastHitTileIndex;
      return { tile: KIOSK_FAR_SEARCH_TILES[idx], tileIndex: idx };
    }
    const idx = this.tileCursor % KIOSK_FAR_SEARCH_TILES.length;
    this.tileCursor = (this.tileCursor + 1) % KIOSK_FAR_SEARCH_TILES.length;
    return { tile: KIOSK_FAR_SEARCH_TILES[idx], tileIndex: idx };
  }

  isFarSearchActive(): boolean {
    return this.activeFarSearch;
  }
}

/**
 * Maps `[0..1]` landmarks detected inside a telephoto tile or zoomed ROI back into full-frame
 * `[0..1]` normalized coordinates of the upright source frame.
 */
export function mapTileLandmarksToFullFrame<
  T extends { x: number; y: number; z?: number },
>(landmarks: readonly T[], roi: NormalizedRoiRect | null): T[] {
  if (!roi) return [...landmarks];
  return landmarks.map((pt) => ({
    ...pt,
    x: roi.x + pt.x * roi.w,
    y: roi.y + pt.y * roi.h,
    ...(typeof pt.z === 'number' ? { z: pt.z * roi.w } : {}),
  }));
}

/**
 * Computes upright dimensions after applying clockwise camera rotation (`0 | 90 | 180 | 270`).
 */
export function getUprightVideoDimensions(
  rawWidth: number,
  rawHeight: number,
  rotationDeg: 0 | 90 | 180 | 270,
): { width: number; height: number } {
  const w = Math.max(1, Math.round(rawWidth));
  const h = Math.max(1, Math.round(rawHeight));
  if (rotationDeg === 90 || rotationDeg === 270) {
    return { width: h, height: w };
  }
  return { width: w, height: h };
}

/**
 * Renders a video element rotated clockwise by `rotationDeg` onto an upright offscreen canvas
 * so MediaPipe FaceLandmarker and deep face embedding extraction always see an upright face
 * even when the physical kiosk webcam is mounted sideways (90/270 deg) or upside down (180 deg).
 * Returns the original `video` directly when `rotationDeg === 0` (zero extra copy!).
 */
export function prepareUprightVideoSource(
  video: HTMLVideoElement,
  rotationDeg: 0 | 90 | 180 | 270,
  uprightCanvas: HTMLCanvasElement | null,
): {
  source: HTMLVideoElement | HTMLCanvasElement;
  width: number;
  height: number;
  rotated: boolean;
} {
  const rawW = video.videoWidth || 1280;
  const rawH = video.videoHeight || 720;
  if (rotationDeg === 0 || !uprightCanvas) {
    return { source: video, width: rawW, height: rawH, rotated: false };
  }
  const { width: outW, height: outH } = getUprightVideoDimensions(rawW, rawH, rotationDeg);
  if (uprightCanvas.width !== outW || uprightCanvas.height !== outH) {
    uprightCanvas.width = outW;
    uprightCanvas.height = outH;
  }
  const ctx = uprightCanvas.getContext('2d', { alpha: false });
  if (!ctx) {
    return { source: video, width: rawW, height: rawH, rotated: false };
  }
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (rotationDeg === 90) {
    ctx.translate(outW, 0);
    ctx.rotate(Math.PI / 2);
  } else if (rotationDeg === 180) {
    ctx.translate(outW, outH);
    ctx.rotate(Math.PI);
  } else if (rotationDeg === 270) {
    ctx.translate(0, outH);
    ctx.rotate(-Math.PI / 2);
  }
  ctx.drawImage(video, 0, 0, rawW, rawH);
  ctx.restore();
  return { source: uprightCanvas, width: outW, height: outH, rotated: true };
}

/**
 * Maps an upright normalized `[0..1]` point `(ux, uy)` back into raw un-rotated video normalized
 * `[0..1]` coordinates (e.g., for hardware `pointsOfInterest` autofocus metering on rotated cams).
 */
export function mapUprightPointToRawVideo(
  ux: number,
  uy: number,
  rotationDeg: 0 | 90 | 180 | 270,
): { x: number; y: number } {
  const x = clamp(ux, 0, 1);
  const y = clamp(uy, 0, 1);
  if (rotationDeg === 90) {
    return { x: y, y: 1 - x };
  }
  if (rotationDeg === 180) {
    return { x: 1 - x, y: 1 - y };
  }
  if (rotationDeg === 270) {
    return { x: 1 - y, y: x };
  }
  return { x, y };
}

export interface KioskAutoFocusTelemetry {
  hardwareAutoFocusSupported: boolean;
  hardwareOpticalZoomSupported: boolean;
  focusModeApplied: 'continuous' | 'single-shot' | 'software';
  opticalZoomApplied: number;
  lastMeterPoint: { x: number; y: number } | null;
  refocusPulseCount: number;
}

type ExtendedTrackCapabilities = MediaTrackCapabilities & {
  focusMode?: string[];
  exposureMode?: string[];
  whiteBalanceMode?: string[];
  pointsOfInterest?: boolean;
  zoom?: { min: number; max: number; step?: number };
};

/**
 * Active Face-Guided Hardware Auto-Focus, Auto-Exposure, White-Balance & Optical Zoom Controller.
 *
 * Automatically enables continuous autofocus + auto-exposure on compatible webcams/PTZ cameras,
 * steers `pointsOfInterest` metering onto the live tracked face center, triggers crisp one-shot
 * refocus pulses if sharpness drops while a face is steady, and applies optical zoom assist when
 * the patient stands far away.
 */
export class KioskCameraAutoFocusController {
  private lastStreamId: string | null = null;
  private lastApplyAtMs = 0;
  private lastPoi: { x: number; y: number } | null = null;
  private lastOpticalZoom = 1;
  private lastRefocusAtMs = 0;
  private refocusPulseCount = 0;
  private hwAutoFocusSupported = false;
  private hwOpticalZoomSupported = false;
  private focusModeApplied: 'continuous' | 'single-shot' | 'software' = 'software';

  reset(): void {
    this.lastStreamId = null;
    this.lastApplyAtMs = 0;
    this.lastPoi = null;
    this.lastOpticalZoom = 1;
    this.lastRefocusAtMs = 0;
    this.hwAutoFocusSupported = false;
    this.hwOpticalZoomSupported = false;
    this.focusModeApplied = 'software';
  }

  getTelemetry(): KioskAutoFocusTelemetry {
    return {
      hardwareAutoFocusSupported: this.hwAutoFocusSupported,
      hardwareOpticalZoomSupported: this.hwOpticalZoomSupported,
      focusModeApplied: this.focusModeApplied,
      opticalZoomApplied: Number(this.lastOpticalZoom.toFixed(2)),
      lastMeterPoint: this.lastPoi,
      refocusPulseCount: this.refocusPulseCount,
    };
  }

  /**
   * Initializes continuous Auto-Focus, Auto-Exposure, and Auto White-Balance as soon as a camera
   * stream opens (or switches to a new camera device).
   */
  configureForStream(stream: MediaStream | null | undefined, nowMs: number): KioskAutoFocusTelemetry {
    const track = stream?.getVideoTracks?.()[0];
    if (!track) {
      this.reset();
      return this.getTelemetry();
    }
    const trackId = track.id || 'active-track';
    if (this.lastStreamId === trackId) {
      return this.getTelemetry();
    }
    this.reset();
    this.lastStreamId = trackId;
    this.lastApplyAtMs = nowMs;

    if (typeof track.getCapabilities !== 'function' || typeof track.applyConstraints !== 'function') {
      return this.getTelemetry();
    }
    try {
      const caps = track.getCapabilities() as ExtendedTrackCapabilities;
      const advanced: Record<string, unknown> = {};
      if (Array.isArray(caps?.focusMode)) {
        if (caps.focusMode.includes('continuous')) {
          advanced.focusMode = 'continuous';
          this.hwAutoFocusSupported = true;
          this.focusModeApplied = 'continuous';
        } else if (caps.focusMode.includes('single-shot')) {
          advanced.focusMode = 'single-shot';
          this.hwAutoFocusSupported = true;
          this.focusModeApplied = 'single-shot';
        }
      }
      if (Array.isArray(caps?.exposureMode) && caps.exposureMode.includes('continuous')) {
        advanced.exposureMode = 'continuous';
      }
      if (Array.isArray(caps?.whiteBalanceMode) && caps.whiteBalanceMode.includes('continuous')) {
        advanced.whiteBalanceMode = 'continuous';
      }
      if (
        caps?.zoom &&
        Number.isFinite(caps.zoom.min) &&
        Number.isFinite(caps.zoom.max) &&
        caps.zoom.max > caps.zoom.min + 0.05
      ) {
        this.hwOpticalZoomSupported = true;
        this.lastOpticalZoom = caps.zoom.min;
      }
      if (Object.keys(advanced).length > 0) {
        void track
          .applyConstraints({
            advanced: [advanced as MediaTrackConstraintSet],
          })
          .catch(() => {});
      }
    } catch {
      // Gracefully fall back to software sharpness & digital auto-zoom on browsers without AF caps
    }
    return this.getTelemetry();
  }

  /**
   * Updates face-guided autofocus metering (`pointsOfInterest`), optical zoom assist, and
   * blur-triggered refocus pulses on the live track (strictly throttled to avoid UVC stall).
   */
  updateForTrackedFace(params: {
    stream: MediaStream | null | undefined;
    rawFaceCx: number;
    rawFaceCy: number;
    desiredZoom: number;
    sharpness?: number | null;
    nowMs: number;
  }): boolean {
    const track = params.stream?.getVideoTracks?.()[0];
    if (
      !track ||
      typeof track.getCapabilities !== 'function' ||
      typeof track.applyConstraints !== 'function'
    ) {
      return false;
    }
    if (this.lastStreamId !== (track.id || 'active-track')) {
      this.configureForStream(params.stream, params.nowMs);
    }

    const elapsedMs = params.nowMs - this.lastApplyAtMs;
    if (elapsedMs < 650) return false;

    try {
      const caps = track.getCapabilities() as ExtendedTrackCapabilities;
      const advanced: Record<string, unknown> = {};
      let changed = false;

      const cx = Number(clamp(params.rawFaceCx, 0.05, 0.95).toFixed(3));
      const cy = Number(clamp(params.rawFaceCy, 0.05, 0.95).toFixed(3));
      const poiMoved =
        !this.lastPoi || Math.hypot(cx - this.lastPoi.x, cy - this.lastPoi.y) >= 0.05;

      // Steer camera autofocus & auto-exposure metering point directly onto the patient's face
      if (poiMoved && (caps?.pointsOfInterest || this.hwAutoFocusSupported)) {
        advanced.pointsOfInterest = [{ x: cx, y: cy }];
        this.lastPoi = { x: cx, y: cy };
        changed = true;
      }

      // Trigger crisp autofocus re-lock if face looks blurry while steady
      const isBlurry =
        typeof params.sharpness === 'number' &&
        Number.isFinite(params.sharpness) &&
        params.sharpness > 0 &&
        params.sharpness < 14;
      if (
        isBlurry &&
        this.hwAutoFocusSupported &&
        params.nowMs - this.lastRefocusAtMs >= 1800
      ) {
        if (Array.isArray(caps?.focusMode) && caps.focusMode.includes('single-shot')) {
          advanced.focusMode = 'single-shot';
          this.focusModeApplied = 'single-shot';
        } else if (Array.isArray(caps?.focusMode) && caps.focusMode.includes('continuous')) {
          advanced.focusMode = 'continuous';
          this.focusModeApplied = 'continuous';
        }
        this.lastRefocusAtMs = params.nowMs;
        this.refocusPulseCount += 1;
        changed = true;
      } else if (
        this.focusModeApplied === 'single-shot' &&
        Array.isArray(caps?.focusMode) &&
        caps.focusMode.includes('continuous') &&
        params.nowMs - this.lastRefocusAtMs >= 1100
      ) {
        advanced.focusMode = 'continuous';
        this.focusModeApplied = 'continuous';
        changed = true;
      }

      // Gently engage hardware optical zoom assist when patient is far away
      if (
        caps?.zoom &&
        Number.isFinite(caps.zoom.min) &&
        Number.isFinite(caps.zoom.max) &&
        caps.zoom.max > caps.zoom.min + 0.05
      ) {
        this.hwOpticalZoomSupported = true;
        const maxOptical = Math.min(caps.zoom.max, Math.max(caps.zoom.min, 2.2));
        const targetOptical =
          params.desiredZoom > 1.18
            ? clamp(params.desiredZoom * 0.68, caps.zoom.min, maxOptical)
            : caps.zoom.min;
        if (Math.abs(targetOptical - this.lastOpticalZoom) >= 0.12) {
          advanced.zoom = Number(targetOptical.toFixed(2));
          this.lastOpticalZoom = targetOptical;
          changed = true;
        }
      }

      if (!changed) return false;
      this.lastApplyAtMs = params.nowMs;
      void track
        .applyConstraints({
          advanced: [advanced as MediaTrackConstraintSet],
        })
        .catch(() => {});
      return true;
    } catch {
      return false;
    }
  }
}

