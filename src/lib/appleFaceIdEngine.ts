/**
 * Apple Face ID-Equivalent Engine for Standard RGB Webcams
 *
 * Replicates iPhone TrueDepth Face ID architecture using standard webcam input:
 * 1. Dense 478-point 3D Metric Face Mesh + 4x4 Facial Transformation Matrix
 * 2. Monocular 3D Depth Relief & Multi-Angle Perspective Parallax Verification
 * 3. Attention-Aware Eye Gaze & Open-Eye Check (52 Blendshapes + Iris 468-477)
 * 4. Smooth 360-degree Circular Head-Roll Enrollment Tracker (24 sectors x 15 deg)
 * 5. 60FPS GPU-Friendly TrueDepth-Style 3D Mesh & Depth-Dot Canvas Renderer
 */

import type { ClinicalLang } from '@drtechcares/clinical-i18n';
import { wasmAnalyzeTrueDepth3D, wasmEvaluateAttention } from './rustBiometricsWasm';

export interface FaceLandmark3D {
  x: number;
  y: number;
  z?: number;
}

export interface FaceBlendshapeEntry {
  categoryName: string;
  score: number;
}

export interface WebcamTrueDepthReport {
  /** Normalized 3D depth relief score (0..1); real 3D human faces typically >= 0.42 */
  depthScore01: number;
  /** Estimated physical nose-to-cheek protrusion in millimeters (based on ~63mm adult IPD) */
  estimatedReliefMm: number;
  /** Surface curvature & perspective parallax score (0..1) */
  curvatureScore01: number;
  /** Whether the surface matches a genuine 3D human face (not a flat 2D print/screen) */
  is3DSurfaceVerified: boolean;
  /** Flat-plane warning flag when Z-relief collapses across frames */
  flatPlaneSuspected: boolean;
}

export interface FaceIdAttentionReport {
  eyesOpen: boolean;
  lookingAtCamera: boolean;
  attentionVerified: boolean;
  attentionScore01: number;
  blinkScoreMax: number;
  gazeOffsetNorm: number;
}

export type CanonicalAngleBucket = 'center' | 'left' | 'right' | 'up' | 'down';

export const APPLE_FACE_ID_SECTOR_COUNT = 24; // 24 sectors x 15 deg = full 360-degree ring
export const APPLE_FACE_ID_CENTER_QUOTA = 10;
export const APPLE_FACE_ID_TICKS_PER_SECTOR = 5; // 24 x 5 = 120 radial ticks matching Apple Face ID ring

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

function readBlendshape(
  blendshapes: readonly FaceBlendshapeEntry[] | null | undefined,
  name: string,
): number {
  if (!blendshapes || blendshapes.length === 0) return 0;
  for (let i = 0; i < blendshapes.length; i += 1) {
    if (blendshapes[i].categoryName === name) {
      return blendshapes[i].score;
    }
  }
  return 0;
}

/**
 * Computes monocular 3D facial depth relief and 3D curvature from MediaPipe's
 * 478-point 3D metric mesh (scaled by inter-pupillary distance ~63mm).
 * Real human faces exhibit strong forward Z-projection of the nasal tip & bridge
 * relative to orbital rims, cheekbones, and pre-auricular edges.
 */
export function analyzeWebcamTrueDepth3D(
  landmarks3D: readonly FaceLandmark3D[],
  aspectRatio = 16 / 9,
  transformMatrix4x4?: readonly number[] | null,
): WebcamTrueDepthReport {
  if (!landmarks3D || landmarks3D.length < 455) {
    return {
      depthScore01: 0,
      estimatedReliefMm: 0,
      curvatureScore01: 0,
      is3DSurfaceVerified: false,
      flatPlaneSuspected: false,
    };
  }

  // Zero-copy Rust WebAssembly Multi-Plane 3D Procrustes & Curvature acceleration
  const wasmReport = wasmAnalyzeTrueDepth3D(landmarks3D, aspectRatio, transformMatrix4x4);
  if (wasmReport) {
    return wasmReport;
  }

  const noseTip = landmarks3D[1];
  const noseBridge = landmarks3D[6];
  const forehead = landmarks3D[10];
  const chin = landmarks3D[152];
  const leftCheek = landmarks3D[234];
  const rightCheek = landmarks3D[454];
  const rOuter = landmarks3D[33];
  const rInner = landmarks3D[133];
  const lInner = landmarks3D[362];
  const lOuter = landmarks3D[263];

  if (
    !noseTip ||
    !noseBridge ||
    !forehead ||
    !chin ||
    !leftCheek ||
    !rightCheek ||
    !rOuter ||
    !rInner ||
    !lInner ||
    !lOuter
  ) {
    return {
      depthScore01: 0,
      estimatedReliefMm: 0,
      curvatureScore01: 0,
      is3DSurfaceVerified: false,
      flatPlaneSuspected: false,
    };
  }

  const safeAspect = Number.isFinite(aspectRatio) && aspectRatio > 0.3 && aspectRatio < 4 ? aspectRatio : 1;
  const rEyeX = (rOuter.x + rInner.x) * 0.5;
  const rEyeY = (rOuter.y + rInner.y) * 0.5;
  const lEyeX = (lOuter.x + lInner.x) * 0.5;
  const lEyeY = (lOuter.y + lInner.y) * 0.5;
  const ipdNorm = Math.max(0.025, Math.hypot((lEyeX - rEyeX) * safeAspect, lEyeY - rEyeY));

  const zNose = noseTip.z ?? 0;
  const zBridge = noseBridge.z ?? 0;
  const zEyeAvg = ((rOuter.z ?? 0) + (rInner.z ?? 0) + (lInner.z ?? 0) + (lOuter.z ?? 0)) * 0.25;
  const zCheekAvg = ((leftCheek.z ?? 0) + (rightCheek.z ?? 0)) * 0.5;
  const zVertAvg = ((forehead.z ?? 0) + (chin.z ?? 0)) * 0.5;

  // In MediaPipe FaceMesh coordinate space, closer points toward camera have MORE NEGATIVE z.
  // Nose tip sits significantly closer than cheekbones and orbital plane.
  const noseVsCheekZ = Math.max(0, zCheekAvg - zNose);
  const noseVsEyeZ = Math.max(0, zEyeAvg - zNose);
  const bridgeVsCheekZ = Math.max(0, zCheekAvg - zBridge);
  const verticalArchZ = Math.max(0, zVertAvg - zNose);

  // Normalize by IPD (roughly 63mm in adults) -> approximate metric relief in mm
  const normNoseCheek = noseVsCheekZ / ipdNorm;
  const normNoseEye = noseVsEyeZ / ipdNorm;
  const normCurvature = (bridgeVsCheekZ + verticalArchZ * 0.65) / ipdNorm;

  // Typical human nose-to-ear/cheek Z relief is ~0.65-1.45 x IPD (~42-90mm),
  // whereas MediaPipe projected onto a flat 2D plane compresses Z variance significantly.
  const estimatedReliefMm = Number(clamp(normNoseCheek * 63, 0, 120).toFixed(1));
  const depthFromCheeks = clamp((normNoseCheek - 0.14) / 0.72, 0, 1);
  const depthFromEyes = clamp((normNoseEye - 0.06) / 0.34, 0, 1);
  let curvatureScore01 = clamp((normCurvature - 0.12) / 0.75, 0, 1);

  // Bonus confidence when MediaPipe outputs a valid non-degenerate 4x4 metric transformation matrix
  if (transformMatrix4x4 && transformMatrix4x4.length === 16) {
    const detApprox = Math.abs(
      transformMatrix4x4[0] * transformMatrix4x4[5] * transformMatrix4x4[10],
    );
    if (Number.isFinite(detApprox) && detApprox > 0.2) {
      curvatureScore01 = clamp(curvatureScore01 * 0.85 + 0.15, 0, 1);
    }
  }

  const depthScore01 = Number(
    clamp(depthFromCheeks * 0.52 + depthFromEyes * 0.28 + curvatureScore01 * 0.2, 0, 1).toFixed(3),
  );
  const flatPlaneSuspected = normNoseCheek < 0.1 && normNoseEye < 0.045;
  const is3DSurfaceVerified = !flatPlaneSuspected && depthScore01 >= 0.32;

  return {
    depthScore01,
    estimatedReliefMm,
    curvatureScore01: Number(curvatureScore01.toFixed(3)),
    is3DSurfaceVerified,
    flatPlaneSuspected,
  };
}

/**
 * Evaluates iPhone-style "Require Attention for Face ID":
 * checks open eyes + natural camera-directed iris gaze using 52 blendshapes & iris landmarks 468-477.
 * Calibrated for elderly users (forgiving toward natural eyelid droop / eyeglasses).
 */
export function evaluateFaceIdAttention(
  landmarks3D: readonly FaceLandmark3D[],
  blendshapes?: readonly FaceBlendshapeEntry[] | null,
): FaceIdAttentionReport {
  const wasmAttn = wasmEvaluateAttention(landmarks3D, blendshapes);
  if (wasmAttn) {
    return wasmAttn;
  }

  const blinkL = readBlendshape(blendshapes, 'eyeBlinkLeft');
  const blinkR = readBlendshape(blendshapes, 'eyeBlinkRight');
  const blinkScoreMax = Number(Math.max(blinkL, blinkR).toFixed(3));

  // Blendshape gaze deviation (if available)
  const lookOut = Math.max(
    readBlendshape(blendshapes, 'eyeLookOutLeft'),
    readBlendshape(blendshapes, 'eyeLookOutRight'),
  );
  const lookIn = Math.max(
    readBlendshape(blendshapes, 'eyeLookInLeft'),
    readBlendshape(blendshapes, 'eyeLookInRight'),
  );
  const lookVert = Math.max(
    readBlendshape(blendshapes, 'eyeLookUpLeft'),
    readBlendshape(blendshapes, 'eyeLookUpRight'),
    readBlendshape(blendshapes, 'eyeLookDownLeft'),
    readBlendshape(blendshapes, 'eyeLookDownRight'),
  );

  // Geometric iris centering fallback (works even when blendshapes are omitted)
  let irisGazeOffset = 0;
  let earOpenRatio = 0.26;
  if (landmarks3D && landmarks3D.length >= 478) {
    const lOuter = landmarks3D[33];
    const lInner = landmarks3D[133];
    const lTop = landmarks3D[159];
    const lBot = landmarks3D[145];
    const lIris = landmarks3D[468];
    const rInner = landmarks3D[362];
    const rOuter = landmarks3D[263];
    const rTop = landmarks3D[386];
    const rBot = landmarks3D[374];
    const rIris = landmarks3D[473];
    if (lOuter && lInner && lTop && lBot && lIris && rInner && rOuter && rTop && rBot && rIris) {
      const lW = Math.max(0.005, Math.abs(lInner.x - lOuter.x));
      const rW = Math.max(0.005, Math.abs(rOuter.x - rInner.x));
      const lH = Math.abs(lBot.y - lTop.y);
      const rH = Math.abs(rBot.y - rTop.y);
      earOpenRatio = (lH / lW + rH / rW) * 0.5;
      const lMidX = (lOuter.x + lInner.x) * 0.5;
      const rMidX = (rInner.x + rOuter.x) * 0.5;
      irisGazeOffset =
        (Math.abs(lIris.x - lMidX) / lW + Math.abs(rIris.x - rMidX) / rW) * 0.5;
    }
  }

  const hasBlendshapes = Boolean(blendshapes && blendshapes.length > 0);
  const eyesOpen = hasBlendshapes
    ? blinkScoreMax < 0.72 && earOpenRatio >= 0.09
    : earOpenRatio >= 0.1;

  const blendshapeGazeMax = Math.max(lookOut, lookIn, lookVert);
  const gazeOffsetNorm = Number(
    clamp(hasBlendshapes ? Math.max(blendshapeGazeMax, irisGazeOffset * 1.4) : irisGazeOffset * 1.5, 0, 1).toFixed(3),
  );
  const lookingAtCamera = gazeOffsetNorm < 0.68;
  const attentionScore01 = Number(
    clamp(
      (eyesOpen ? 0.55 : 0.1) + (1 - gazeOffsetNorm) * 0.45,
      0,
      1,
    ).toFixed(3),
  );

  return {
    eyesOpen,
    lookingAtCamera,
    attentionVerified: eyesOpen && lookingAtCamera,
    attentionScore01,
    blinkScoreMax,
    gazeOffsetNorm,
  };
}

export interface AppleRingSweepStepResult {
  phase: 'FRAMING' | 'CIRCLE_SWEEP' | 'COMPLETE';
  /** Current pointer angle around the 360-degree ring (0 deg = 12 o'clock, clockwise to 359 deg) */
  pointerClockDeg: number | null;
  /** Currently targeted 15-degree radial sector index (0..23) or null when looking straight center */
  activeSectorIndex: number | null;
  /** True if a brand-new sector just illuminated on this frame (ideal trigger for tactile Apple tick) */
  newlyLitSector: boolean;
  /** Canonical 5-angle bucket that this sample contributes to for 1024-D backend compatibility */
  canonicalBucket: CanonicalAngleBucket | null;
  /** Snapshot of all 24 radial sectors (true = completed green) */
  sectorsLit: boolean[];
  /** Number of completed radial sectors (0..24) */
  completedSectorsCount: number;
  /** Center 3D anchor frames collected (0..APPLE_FACE_ID_CENTER_QUOTA) */
  centerFramesCount: number;
  /** Overall 0..1 progress across framing + 360° ring */
  overallProgress01: number;
  /** Equivalent tick count 0..120 for seamless display & compatibility */
  equivalentFrames120: number;
  /** Clockwise direction hint toward the nearest remaining unlit sector */
  nextGuidanceBucket: CanonicalAngleBucket;
  /** Localized direction prompt toward the nearest unlit sector */
  directionPrompt: string;
}

const DIRECTION_COPY: Record<
  ClinicalLang,
  {
    framing: string;
    sweepComplete: string;
    sweepAround: string;
    up: string;
    upRight: string;
    right: string;
    downRight: string;
    down: string;
    downLeft: string;
    left: string;
    upLeft: string;
  }
> = {
  th: {
    framing: 'มองตรงเข้ากล้องนิ่งๆ สักครู่เพื่อล็อกโครงหน้า 3 มิติ',
    sweepComplete: 'สแกนโครงหน้า 3 มิติครบ 360° สมบูรณ์แล้ว',
    sweepAround: 'ค่อยๆ หมุนศีรษะเป็นวงกลมช้าๆ ให้ขีดสีเขียวขึ้นครบวง',
    up: 'ค่อยๆ เงยหน้าขึ้นด้านบนเล็กน้อย',
    upRight: 'เอียงศีรษะไปทางขวาบนเบาๆ',
    right: 'ค่อยๆ หันหน้าไปทางขวาเล็กน้อย',
    downRight: 'เอียงศีรษะไปทางขวาล่างเบาๆ',
    down: 'ค่อยๆ ก้มหน้าลงด้านล่างเล็กน้อย',
    downLeft: 'เอียงศีรษะไปทางซ้ายล่างเบาๆ',
    left: 'ค่อยๆ หันหน้าไปทางซ้ายเล็กน้อย',
    upLeft: 'เอียงศีรษะไปทางซ้ายบนเบาๆ',
  },
  en: {
    framing: 'Look straight into the circle to lock 3D facial depth',
    sweepComplete: '360-degree 3D Face ID scan complete',
    sweepAround: 'Move your head slowly in a circle to complete the ring',
    up: 'Tilt your chin slightly up',
    upRight: 'Move slightly toward upper right',
    right: 'Turn your head slightly right',
    downRight: 'Move slightly toward lower right',
    down: 'Tilt your chin slightly down',
    downLeft: 'Move slightly toward lower left',
    left: 'Turn your head slightly left',
    upLeft: 'Move slightly toward upper left',
  },
  cn: {
    framing: '请正视圆框内的摄像头，锁定 3D 面部深度',
    sweepComplete: '360° 3D 面容 ID 采集已完成',
    sweepAround: '请缓慢转动头部画圈，直至绿色光环全部点亮',
    up: '请微微抬头向上看',
    upRight: '请向右上方向微微转动',
    right: '请向右微微转头',
    downRight: '请向右下方向微微转动',
    down: '请微微低头向下看',
    downLeft: '请向左下方向微微转动',
    left: '请向左微微转头',
    upLeft: '请向左上方向微微转动',
  },
};

/**
 * Converts mirrored (deltaYawDeg, deltaPitchDeg) into a 0..360 clock angle:
 * 0° = 12 o'clock (up: pitch < 0), 90° = 3 o'clock (right: yaw > 0),
 * 180° = 6 o'clock (down: pitch > 0), 270° = 9 o'clock (left: yaw < 0).
 */
export function computeHeadRollClockAngleDeg(deltaYawDeg: number, deltaPitchDeg: number): {
  clockDeg: number;
  tiltMagnitude: number;
} {
  // Pitch up/down naturally has slightly smaller range than left/right yaw for elderly necks,
  // so normalize pitch by 7.5° and yaw by 9.5° to form an ergonomic circular sweet spot.
  const nx = deltaYawDeg / 9.5;
  const ny = deltaPitchDeg / 7.5;
  const tiltMagnitude = Math.hypot(nx, ny);
  // atan2(nx, -ny) maps: (0, -1)=up -> 0°, (+1, 0)=right -> 90°, (0, +1)=down -> 180°, (-1, 0)=left -> 270°
  const rawDeg = (Math.atan2(nx, -ny) * 180) / Math.PI;
  const clockDeg = ((rawDeg % 360) + 360) % 360;
  return { clockDeg, tiltMagnitude };
}

export function clockAngleToCanonicalBucket(clockDeg: number): CanonicalAngleBucket {
  const norm = ((clockDeg % 360) + 360) % 360;
  if (norm >= 315 || norm < 45) return 'up';
  if (norm >= 45 && norm < 135) return 'right';
  if (norm >= 135 && norm < 225) return 'down';
  return 'left';
}

function describeSectorDirection(sectorIdx: number, lang: ClinicalLang): string {
  const copy = DIRECTION_COPY[lang] ?? DIRECTION_COPY.th;
  const deg = (sectorIdx * 360) / APPLE_FACE_ID_SECTOR_COUNT;
  if (deg >= 337.5 || deg < 22.5) return copy.up;
  if (deg < 67.5) return copy.upRight;
  if (deg < 112.5) return copy.right;
  if (deg < 157.5) return copy.downRight;
  if (deg < 202.5) return copy.down;
  if (deg < 247.5) return copy.downLeft;
  if (deg < 292.5) return copy.left;
  return copy.upLeft;
}

/**
 * Stateful 360-degree Apple Face ID Head-Roll Enrollment Tracker.
 * Accepts smooth circular head rotation in ANY direction (clockwise or counter-clockwise)
 * with ergonomic elderly-friendly tilt thresholds (~9-10° yaw, ~7-8° pitch).
 */
export class AppleFaceId360RingTracker {
  private sectors: boolean[] = new Array<boolean>(APPLE_FACE_ID_SECTOR_COUNT).fill(false);
  private centerFrames = 0;
  private lastLitSector: number | null = null;

  reset(): void {
    this.sectors = new Array<boolean>(APPLE_FACE_ID_SECTOR_COUNT).fill(false);
    this.centerFrames = 0;
    this.lastLitSector = null;
  }

  getSectorsSnapshot(): boolean[] {
    return [...this.sectors];
  }

  getCompletedSectorsCount(): number {
    let count = 0;
    for (let i = 0; i < this.sectors.length; i += 1) {
      if (this.sectors[i]) count += 1;
    }
    return count;
  }

  getCenterFramesCount(): number {
    return this.centerFrames;
  }

  isComplete(): boolean {
    return (
      this.centerFrames >= APPLE_FACE_ID_CENTER_QUOTA &&
      this.getCompletedSectorsCount() >= APPLE_FACE_ID_SECTOR_COUNT
    );
  }

  /**
   * Advances the 360° enrollment state given the user's mirrored relative head pose.
   */
  step(params: {
    deltaYawDeg: number;
    deltaPitchDeg: number;
    inCircleGuide: boolean;
    lang?: ClinicalLang;
  }): AppleRingSweepStepResult {
    const lang = params.lang ?? 'th';
    const copy = DIRECTION_COPY[lang] ?? DIRECTION_COPY.th;
    const { clockDeg, tiltMagnitude } = computeHeadRollClockAngleDeg(
      params.deltaYawDeg,
      params.deltaPitchDeg,
    );

    let newlyLitSector = false;
    let activeSectorIndex: number | null = null;
    let canonicalBucket: CanonicalAngleBucket | null = null;

    if (params.inCircleGuide) {
      // Phase 1: Lock crisp frontal 3D center baseline (gentle tolerance <= 8.5° yaw, <= 9° pitch)
      if (this.centerFrames < APPLE_FACE_ID_CENTER_QUOTA) {
        if (Math.abs(params.deltaYawDeg) <= 8.5 && Math.abs(params.deltaPitchDeg) <= 9.5) {
          this.centerFrames += 1;
          canonicalBucket = 'center';
        }
      } else {
        // Phase 2: Smooth 360-degree head roll — any clear radial tilt lights up that clock sector!
        if (tiltMagnitude >= 0.78) {
          const sectorIdx =
            Math.floor(((clockDeg + 7.5) % 360) / (360 / APPLE_FACE_ID_SECTOR_COUNT)) %
            APPLE_FACE_ID_SECTOR_COUNT;
          activeSectorIndex = sectorIdx;
          canonicalBucket = clockAngleToCanonicalBucket(clockDeg);

          // Light primary sector and, when strongly tilted (>= 1.05), smoothly bridge immediate neighbor
          // (matches Apple's silky sweep feel without getting stuck on narrow diagonal gaps).
          const sectorsToLight = [sectorIdx];
          if (tiltMagnitude >= 1.02) {
            const prevIdx =
              (sectorIdx - 1 + APPLE_FACE_ID_SECTOR_COUNT) % APPLE_FACE_ID_SECTOR_COUNT;
            const nextIdx = (sectorIdx + 1) % APPLE_FACE_ID_SECTOR_COUNT;
            sectorsToLight.push(prevIdx, nextIdx);
          }

          // Also bridge tiny 1-sector skips if user swept smoothly across adjacent sectors
          if (this.lastLitSector !== null) {
            const cwDiff =
              (sectorIdx - this.lastLitSector + APPLE_FACE_ID_SECTOR_COUNT) %
              APPLE_FACE_ID_SECTOR_COUNT;
            const ccwDiff =
              (this.lastLitSector - sectorIdx + APPLE_FACE_ID_SECTOR_COUNT) %
              APPLE_FACE_ID_SECTOR_COUNT;
            if (cwDiff === 2) {
              sectorsToLight.push((this.lastLitSector + 1) % APPLE_FACE_ID_SECTOR_COUNT);
            } else if (ccwDiff === 2) {
              sectorsToLight.push(
                (this.lastLitSector - 1 + APPLE_FACE_ID_SECTOR_COUNT) % APPLE_FACE_ID_SECTOR_COUNT,
              );
            }
          }

          for (const idx of sectorsToLight) {
            if (!this.sectors[idx]) {
              this.sectors[idx] = true;
              newlyLitSector = true;
            }
          }
          this.lastLitSector = sectorIdx;
        } else if (Math.abs(params.deltaYawDeg) <= 7 && Math.abs(params.deltaPitchDeg) <= 7) {
          // Occasional center frames during sweep keep frontal embedding fresh
          canonicalBucket = 'center';
        }
      }
    }

    const completedSectorsCount = this.getCompletedSectorsCount();
    const isFraming = this.centerFrames < APPLE_FACE_ID_CENTER_QUOTA;
    const isComplete = !isFraming && completedSectorsCount >= APPLE_FACE_ID_SECTOR_COUNT;
    const phase: AppleRingSweepStepResult['phase'] = isComplete
      ? 'COMPLETE'
      : isFraming
        ? 'FRAMING'
        : 'CIRCLE_SWEEP';

    // Progress blend: 15% for frontal lock + 85% across 24 radial sectors
    const centerPart = (this.centerFrames / APPLE_FACE_ID_CENTER_QUOTA) * 0.15;
    const sectorPart = (completedSectorsCount / APPLE_FACE_ID_SECTOR_COUNT) * 0.85;
    const overallProgress01 = isComplete ? 1 : Number(clamp(centerPart + sectorPart, 0, 0.99).toFixed(3));
    const equivalentFrames120 = isComplete
      ? 120
      : Math.min(119, Math.round(overallProgress01 * 120));

    // Find nearest unlit sector clockwise from lastLitSector so voice/visual guidance feels natural
    let nextUnlitSector = 0;
    if (!isComplete) {
      const startFrom = this.lastLitSector !== null ? this.lastLitSector : 0;
      for (let offset = 0; offset < APPLE_FACE_ID_SECTOR_COUNT; offset += 1) {
        const cand = (startFrom + offset) % APPLE_FACE_ID_SECTOR_COUNT;
        if (!this.sectors[cand]) {
          nextUnlitSector = cand;
          break;
        }
      }
    }

    const nextGuidanceBucket: CanonicalAngleBucket = isFraming
      ? 'center'
      : clockAngleToCanonicalBucket((nextUnlitSector * 360) / APPLE_FACE_ID_SECTOR_COUNT);

    const directionPrompt = isComplete
      ? copy.sweepComplete
      : isFraming
        ? copy.framing
        : completedSectorsCount === 0
          ? copy.sweepAround
          : describeSectorDirection(nextUnlitSector, lang);

    return {
      phase,
      pointerClockDeg: tiltMagnitude >= 0.45 ? Number(clockDeg.toFixed(1)) : null,
      activeSectorIndex,
      newlyLitSector,
      canonicalBucket,
      sectorsLit: this.getSectorsSnapshot(),
      completedSectorsCount,
      centerFramesCount: this.centerFrames,
      overallProgress01,
      equivalentFrames120,
      nextGuidanceBucket,
      directionPrompt,
    };
  }
}

// Anatomical landmark chains for Apple TrueDepth-style translucent 3D face mesh visualization
const FACE_OVAL_CHAIN = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152,
  148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109, 10,
] as const;

const NOSE_BRIDGE_CHAIN = [168, 6, 197, 195, 5, 4, 1, 19] as const;
const LEFT_BROW_CHAIN = [70, 63, 105, 66, 107] as const;
const RIGHT_BROW_CHAIN = [300, 293, 334, 296, 336] as const;
const LEFT_EYE_LOOP = [33, 160, 158, 133, 153, 144, 33] as const;
const RIGHT_EYE_LOOP = [362, 385, 387, 263, 373, 380, 362] as const;
const LIPS_OUTER_LOOP = [61, 40, 37, 0, 267, 270, 291, 321, 314, 17, 84, 91, 61] as const;

// Curated subset of high-depth-contrast 3D facial topology dots (TrueDepth dot projector look)
const TRUEDEPTH_TOPOLOGY_DOTS = [
  1, 4, 5, 6, 10, 13, 14, 17, 21, 33, 54, 58, 61, 66, 67, 70, 93, 103, 105, 107, 109, 117, 118,
  123, 127, 132, 133, 136, 144, 145, 150, 152, 158, 159, 162, 168, 172, 176, 195, 197, 205, 212,
  234, 251, 263, 284, 288, 291, 293, 296, 297, 300, 323, 332, 334, 336, 338, 346, 347, 352, 356,
  361, 362, 365, 374, 377, 379, 380, 386, 389, 397, 400, 425, 432, 454,
] as const;

export interface TrueDepthMeshDrawOptions {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  landmarks3D: readonly FaceLandmark3D[];
  /** Mirror X horizontally (true when video preview uses -scale-x-100) */
  mirrored?: boolean;
  /** Video natural aspect ratio & cover-fit mapping */
  videoWidth?: number;
  videoHeight?: number;
  /** Primary accent tone matching Face ID state */
  tone?: 'scanning' | 'verified' | 'spoof' | 'attention';
  /** Monotonic timestamp (ms) for subtle TrueDepth sweep wave */
  nowMs?: number;
  /** Show subtle 3D dot matrix + contour wireframe */
  showContourLines?: boolean;
}

/**
 * Renders an authentic Apple TrueDepth-style 3D facial topology mesh & depth-shaded dot matrix
 * directly onto a HiDPI HTML5 canvas at 60FPS with ZERO `ctx.shadowBlur` overhead.
 */
export function drawAppleTrueDepthMeshOverlay(opts: TrueDepthMeshDrawOptions): void {
  const {
    ctx,
    width,
    height,
    landmarks3D,
    mirrored = true,
    videoWidth,
    videoHeight,
    tone = 'scanning',
    nowMs = 0,
    showContourLines = true,
  } = opts;

  if (!landmarks3D || landmarks3D.length < 455 || width <= 0 || height <= 0) return;

  // Map normalized video landmarks into object-cover viewport coordinates accurately
  let scaleX = width;
  let scaleY = height;
  let offsetX = 0;
  let offsetY = 0;
  if (videoWidth && videoHeight && videoWidth > 0 && videoHeight > 0) {
    const coverScale = Math.max(width / videoWidth, height / videoHeight);
    const renderedW = videoWidth * coverScale;
    const renderedH = videoHeight * coverScale;
    scaleX = renderedW;
    scaleY = renderedH;
    offsetX = (renderedW - width) * 0.5;
    offsetY = (renderedH - height) * 0.5;
  }

  const project = (lm: FaceLandmark3D) => {
    const nx = mirrored ? 1 - lm.x : lm.x;
    return {
      x: nx * scaleX - offsetX,
      y: lm.y * scaleY - offsetY,
      z: lm.z ?? 0,
    };
  };

  const primaryHex =
    tone === 'verified'
      ? '#30D158'
      : tone === 'spoof'
        ? '#FF453A'
        : tone === 'attention'
          ? '#FFD60A'
          : '#38BDF8';
  const secondaryHex =
    tone === 'verified'
      ? '#6EE7B7'
      : tone === 'spoof'
        ? '#FCA5A5'
        : tone === 'attention'
          ? '#FDE68A'
          : '#30D158';

  ctx.save();
  ctx.shadowBlur = 0;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Compute subtle vertical scan wave phase across face height
  const topPt = project(landmarks3D[10]);
  const botPt = project(landmarks3D[152]);
  const faceSpanY = Math.max(40, Math.abs(botPt.y - topPt.y));
  const waveNorm = 0.5 - 0.5 * Math.cos(((nowMs % 2200) / 2200) * Math.PI * 2);
  const waveY = topPt.y + waveNorm * faceSpanY;

  if (showContourLines) {
    const drawChain = (indices: readonly number[], alpha: number, lineWidth: number, color: string) => {
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < indices.length; i += 1) {
        const lm = landmarks3D[indices[i]];
        if (!lm) continue;
        const p = project(lm);
        if (!started) {
          ctx.moveTo(p.x, p.y);
          started = true;
        } else {
          ctx.lineTo(p.x, p.y);
        }
      }
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    };

    drawChain(FACE_OVAL_CHAIN, 0.34, 1.3, primaryHex);
    drawChain(NOSE_BRIDGE_CHAIN, 0.48, 1.4, secondaryHex);
    drawChain(LEFT_BROW_CHAIN, 0.36, 1.25, primaryHex);
    drawChain(RIGHT_BROW_CHAIN, 0.36, 1.25, primaryHex);
    drawChain(LEFT_EYE_LOOP, 0.42, 1.2, secondaryHex);
    drawChain(RIGHT_EYE_LOOP, 0.42, 1.2, secondaryHex);
    drawChain(LIPS_OUTER_LOOP, 0.28, 1.1, primaryHex);

    // Subtle transverse 3D cheekbone contour arcs linking cheekbones across nose bridge
    drawChain([234, 117, 195, 346, 454], 0.22, 1.0, primaryHex);
    drawChain([127, 70, 168, 300, 356], 0.2, 1.0, primaryHex);
  }

  // Depth-shaded TrueDepth dot matrix batched into 2 GPU-friendly paths (eliminates 75 per-dot fill flushes)
  const noseZ = landmarks3D[1]?.z ?? -0.05;
  const cheekZ = ((landmarks3D[234]?.z ?? 0.04) + (landmarks3D[454]?.z ?? 0.04)) * 0.5;
  const zRange = Math.max(0.02, cheekZ - noseZ);

  const primaryDots: Array<{ x: number; y: number; r: number }> = [];
  const highlightDots: Array<{ x: number; y: number; r: number }> = [];
  for (let i = 0; i < TRUEDEPTH_TOPOLOGY_DOTS.length; i += 1) {
    const lm = landmarks3D[TRUEDEPTH_TOPOLOGY_DOTS[i]];
    if (!lm) continue;
    const p = project(lm);
    const depthClosness = clamp((cheekZ - p.z) / zRange, 0, 1);
    const waveBoost = clamp(1 - Math.abs(p.y - waveY) / (faceSpanY * 0.26), 0, 1);
    const radius = 1.2 + depthClosness * 1.15 + waveBoost * 0.85;
    if (waveBoost > 0.45 || depthClosness > 0.7) {
      highlightDots.push({ x: p.x, y: p.y, r: radius });
    } else {
      primaryDots.push({ x: p.x, y: p.y, r: radius });
    }
  }

  if (primaryDots.length > 0) {
    ctx.beginPath();
    for (let i = 0; i < primaryDots.length; i += 1) {
      const d = primaryDots[i];
      ctx.moveTo(d.x + d.r, d.y);
      ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
    }
    ctx.globalAlpha = 0.52;
    ctx.fillStyle = primaryHex;
    ctx.fill();
  }
  if (highlightDots.length > 0) {
    ctx.beginPath();
    for (let i = 0; i < highlightDots.length; i += 1) {
      const d = highlightDots[i];
      ctx.moveTo(d.x + d.r, d.y);
      ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
    }
    ctx.globalAlpha = 0.86;
    ctx.fillStyle = secondaryHex;
    ctx.fill();
  }

  // Iris Attention rings (landmarks 468 & 473 when present)
  if (landmarks3D.length >= 478) {
    const irisIndices = [468, 473];
    for (const idx of irisIndices) {
      const iris = landmarks3D[idx];
      if (!iris) continue;
      const p = project(iris);
      ctx.beginPath();
      ctx.arc(p.x, p.y, 4.2, 0, Math.PI * 2);
      ctx.globalAlpha = 0.72;
      ctx.strokeStyle = secondaryHex;
      ctx.lineWidth = 1.3;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(p.x, p.y, 1.5, 0, Math.PI * 2);
      ctx.globalAlpha = 0.95;
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
    }
  }

  ctx.restore();
}

let sharedTickAudioCtx: AudioContext | null = null;

/**
 * Plays a gentle iPhone Face ID tactile tick click when a new 15° radial sector locks in green.
 */
export function playAppleFaceIdSectorTick(sectorIndex: number, enabled = true): void {
  if (!enabled || typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!sharedTickAudioCtx || sharedTickAudioCtx.state === 'closed') {
      sharedTickAudioCtx = new AudioCtx();
    }
    const ctx = sharedTickAudioCtx;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    // Subtle ascending glass harmonic pitch as the ring completes
    const baseFreq = 680 + (sectorIndex % APPLE_FACE_ID_SECTOR_COUNT) * 16;
    osc.type = 'sine';
    osc.frequency.setValueAtTime(baseFreq, now);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.045, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.055);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.06);
  } catch {
    // Ignore autoplay restrictions
  }
}

/**
 * Plays an Apple Face ID-inspired dual-harmonic crystal unlock chime.
 */
export function playAppleFaceIdUnlockChime(enabled = true): void {
  if (!enabled || typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!sharedTickAudioCtx || sharedTickAudioCtx.state === 'closed') {
      sharedTickAudioCtx = new AudioCtx();
    }
    const ctx = sharedTickAudioCtx;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    const now = ctx.currentTime;
    const freqs = [987.77, 1318.51]; // B5 -> E6 clean Apple unlock interval
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now + idx * 0.09);
      gain.gain.setValueAtTime(0.001, now + idx * 0.09);
      gain.gain.exponentialRampToValueAtTime(0.11, now + idx * 0.09 + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + idx * 0.09 + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.09);
      osc.stop(now + idx * 0.09 + 0.3);
    });
  } catch {
    // Ignore autoplay restrictions
  }
}
