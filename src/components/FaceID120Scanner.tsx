import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  CheckCircle2,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { FaceLandmarker } from '@mediapipe/tasks-vision';
import type { PoseLandmarker } from '@mediapipe/tasks-vision';
import {
  getCachedPoseLandmarker,
  getCachedPrimaryFaceLandmarker,
  getNextMonotonicPoseDetectTs,
  getNextMonotonicVideoDetectTs,
} from '../lib/biometricVisionCache';
import {
  alignFaceTo112,
  evaluateLivenessAndPose,
  extractGeometricAnthropometricRatios,
  selectClinicalCameraDeviceId,
  selectPrimaryFace,
} from '@drtechcares/face-client';
import {
  computeCraniofacialRatios12,
  evaluateFrameQuality,
  type GeometricAnthropometricRatios,
} from '@drtechcares/smart-biometric-core';
import type { AngleEmbeddings5D } from '@drtechcares/api-client';
import {
  useClinicalI18n,
  type ClinicalLang,
} from '@drtechcares/clinical-i18n';
import {
  buildTtsProxyUrl,
  pickSpeechVoice,
  readStoredKioskVoiceMuted,
  sanitizeSpeechText,
  subscribeKioskVoiceMuted,
  writeStoredKioskVoiceMuted,
  cancelAllKioskVoiceSpeech,
  getSeniorVoiceToggleLabel,
  type VoiceCoachLanguage,
} from './VoiceCoachBanner';
import {
  BIOMETRIC_ENGINE_ID,
  buildBiometricProfileFromSamples,
  captureAndExtractOcularIris256,
  captureCanonicalFaceSnapshotWithMetrics,
  captureWideCanonicalFaceFallback,
  computeDistanceInvariantCraniofacialRatios12,
  createCrossDistanceVariantCanvas,
  extractCanonicalFaceDescriptor,
  normalizeVector,
  warmupBiometricEngine,
} from '../lib/biometricEngine';
import {
  APPLE_FACE_ID_SECTOR_COUNT,
  APPLE_FACE_ID_TICKS_PER_SECTOR,
  AppleFaceId360RingTracker,
  analyzeWebcamTrueDepth3D,
  drawAppleTrueDepthMeshOverlay,
  evaluateFaceIdAttention,
  playAppleFaceIdSectorTick,
  playAppleFaceIdUnlockChime,
  type FaceIdAttentionReport,
  type WebcamTrueDepthReport,
} from '../lib/appleFaceIdEngine';
import { AppleFaceIdGlyph } from './AppleFaceIdGlyph';
import {
  RustParallax3DTracker,
  RustRppgHeartbeatMonitor,
  analyzeLiveVideoFaceAntiSpoofWasm,
  initRustBiometricsWasm,
  type CrossDistanceSynthMode,
} from '../lib/rustBiometricsWasm';
import {
  ENROLLMENT_MAX_ZOOM,
  ENROLLMENT_TARGET_FACE_H,
  EnrollmentAutoZoomGate,
  EnrollmentFarRangeSearchScanner,
  computeCircularStageAutoZoomTransform,
  extractPersonHeadBoxFromPose,
  mapEnrollmentRoiLandmarksToFull,
  tryApplyHardwareOpticalZoom,
  type EnrollmentAutoZoomPhase,
  type EnrollmentAutoZoomReport,
  type EnrollmentRawFaceBox,
  type EnrollmentRoiRect,
} from '../lib/enrollmentAutoZoomGate';
import { KioskCameraAutoFocusController } from '../lib/kioskLongRangeVision';

export type Bucket5Key = keyof AngleEmbeddings5D; // 'center' | 'left' | 'right' | 'up' | 'down'
export type AngleSnapshots5D = Record<Bucket5Key, string>;

export interface FaceID120Result {
  masterEmbedding: number[];
  angleEmbeddings: AngleEmbeddings5D;
  exemplarEmbeddings?: number[][];
  biometricEngine?: 'human-faceres-1024d' | 'arcface-onnx' | 'hybrid-512d';
  geometricRatios?: GeometricAnthropometricRatios;
  framesCaptured: number;
  qualityScore: number;
  avatarDataUrl: string;
  compositeSheetDataUrl?: string;
  angleSnapshots?: Partial<AngleSnapshots5D>;
  faceImageUrls?: string[];
}

export interface FaceID120ScannerProps {
  active: boolean;
  patientName?: string;
  hn?: string;
  onComplete: (result: FaceID120Result) => void;
  onReadyStateChange?: (
    ready: boolean,
    triggerFinalize: () => Promise<FaceID120Result | null>,
  ) => void;
  onCancel?: () => void;
}

const TOTAL_TICKS = 120;
const MIN_ENROLL_CENTER_NEURAL_SAMPLES = 5;
const MIN_ENROLL_TOTAL_NEURAL_SAMPLES = 9;
const FACE_ID_RING_SIZE = 284;
const FACE_ID_RING_CENTER = FACE_ID_RING_SIZE / 2;
const STATIC_RADIAL_TICKS = Array.from({ length: TOTAL_TICKS }, (_, idx) => {
  const deg = idx * 3 - 90; // 0 tick at 12 o'clock
  const rad = (deg * Math.PI) / 180;
  return {
    idx,
    cos: Math.cos(rad),
    sin: Math.sin(rad),
    sectorIdx: Math.floor(idx / APPLE_FACE_ID_TICKS_PER_SECTOR) % APPLE_FACE_ID_SECTOR_COUNT,
  };
});

export const ENROLLMENT_SEQUENCE = [
  { step: 1, key: 'center', labelTh: 'หน้าตรง', target: 40, instructionTh: 'ขั้นตอนที่ 1/5: มองตรงหน้ากล้องนิ่งๆ' },
  { step: 2, key: 'left',   labelTh: 'หันซ้าย', target: 20, instructionTh: 'ขั้นตอนที่ 2/5: ค่อยๆ หันหน้าไปทางซ้าย' },
  { step: 3, key: 'right',  labelTh: 'หันขวา', target: 20, instructionTh: 'ขั้นตอนที่ 3/5: ค่อยๆ หันหน้าไปทางขวา' },
  { step: 4, key: 'up',     labelTh: 'เงยหน้า', target: 20, instructionTh: 'ขั้นตอนที่ 4/5: ค่อยๆ เงยหน้าขึ้นเล็กน้อย' },
  { step: 5, key: 'down',   labelTh: 'ก้มหน้า', target: 20, instructionTh: 'ขั้นตอนที่ 5/5: ค่อยๆ ก้มหน้าลงเล็กน้อย' },
] as const;

const BUCKET_TARGETS: Record<Bucket5Key, number> = {
  center: ENROLLMENT_SEQUENCE[0].target,
  left: ENROLLMENT_SEQUENCE[1].target,
  right: ENROLLMENT_SEQUENCE[2].target,
  up: ENROLLMENT_SEQUENCE[3].target,
  down: ENROLLMENT_SEQUENCE[4].target,
};

/**
 * Partition all 120 radial ticks (0..119 clockwise from 12 o'clock) to match the
 * exact 5-angle quotas: 40 interleaved center + 20 up + 20 right + 20 down + 20 left.
 */
const TICK_BUCKET_ASSIGNMENT: Bucket5Key[] = (() => {
  const result = new Array<Bucket5Key>(TOTAL_TICKS);
  const quadBuckets: Exclude<Bucket5Key, 'center'>[] = ['up', 'right', 'down', 'left'];
  for (let q = 0; q < 4; q++) {
    const startIdx = (105 + q * 30) % TOTAL_TICKS; // top=105..14, right=15..44, down=45..74, left=75..104
    const bucket = quadBuckets[q];
    for (let offset = 0; offset < 30; offset++) {
      const idx = (startIdx + offset) % TOTAL_TICKS;
      result[idx] = offset % 3 === 0 ? 'center' : bucket;
    }
  }
  return result;
})();

const BUCKET_TICK_INDICES: Record<Bucket5Key, number[]> = (() => {
  const map: Record<Bucket5Key, number[]> = {
    center: [],
    up: [],
    right: [],
    down: [],
    left: [],
  };
  TICK_BUCKET_ASSIGNMENT.forEach((b, idx) => {
    map[b].push(idx);
  });
  return map;
})();

export interface FaceId120GuidanceItem {
  label: string;
  stepTitle: string;
  turnCue: string;
  holdCue: string;
  voice: string;
}

const FACE_ID_120_GUIDANCE: Record<ClinicalLang, Record<Bucket5Key, FaceId120GuidanceItem>> = {
  th: {
    center: {
      label: 'หน้าตรง',
      stepTitle: 'ขั้นตอนที่ 1/5: มองตรงหน้ากล้องนิ่งๆ',
      turnCue: 'มองตรงเข้าหากล้องให้อยู่ในกรอบวงกลม',
      holdCue: 'กำลังเก็บมิติหน้าตรง กรุณามองตรงนิ่งๆ',
      voice: 'ขั้นตอนที่ 1 กรุณามองตรงเข้าหากล้องนิ่งๆ ครับ',
    },
    left: {
      label: 'หันซ้าย',
      stepTitle: 'ขั้นตอนที่ 2/5: ค่อยๆ หันหน้าไปทางซ้าย',
      turnCue: 'สแกนหน้าตรงครบ 40/40 แล้ว! ขั้นต่อไป: กรุณาหันหน้าไปทางซ้าย',
      holdCue: 'กำลังเก็บมิติใบหน้าด้านซ้าย',
      voice: 'สแกนหน้าตรงครบแล้ว ขั้นตอนที่ 2 กรุณาหันหน้าไปทางซ้ายครับ',
    },
    right: {
      label: 'หันขวา',
      stepTitle: 'ขั้นตอนที่ 3/5: ค่อยๆ หันหน้าไปทางขวา',
      turnCue: 'หันซ้ายครบ 20/20 แล้ว! ขั้นต่อไป: กรุณาหันหน้าไปทางขวา',
      holdCue: 'กำลังเก็บมิติใบหน้าด้านขวา',
      voice: 'หันซ้ายครบแล้ว ขั้นตอนที่ 3 กรุณาหันหน้าไปทางขวาครับ',
    },
    up: {
      label: 'เงยหน้า',
      stepTitle: 'ขั้นตอนที่ 4/5: ค่อยๆ เงยหน้าขึ้นเล็กน้อย',
      turnCue: 'หันขวาครบ 20/20 แล้ว! ขั้นต่อไป: กรุณาเงยหน้าขึ้นเล็กน้อย',
      holdCue: 'กำลังเก็บมิติมุมเงยหน้า',
      voice: 'หันขวาครบแล้ว ขั้นตอนที่ 4 กรุณาเงยหน้าขึ้นเล็กน้อยครับ',
    },
    down: {
      label: 'ก้มหน้า',
      stepTitle: 'ขั้นตอนที่ 5/5: ค่อยๆ ก้มหน้าลงเล็กน้อย',
      turnCue: 'เงยหน้าครบ 20/20 แล้ว! ขั้นสุดท้าย: กรุณาก้มหน้าลงเล็กน้อย',
      holdCue: 'กำลังเก็บมิติมุมก้มหน้า',
      voice: 'เงยหน้าครบแล้ว ขั้นตอนที่ 5 ขั้นสุดท้าย กรุณาก้มหน้าลงเล็กน้อยครับ',
    },
  },
  en: {
    center: {
      label: 'Center',
      stepTitle: 'Step 1/5: Look Straight at the Camera',
      turnCue: 'Please look straight into the circular frame',
      holdCue: 'Hold your face straight for a moment',
      voice: 'Step 1. Please look straight at the camera.',
    },
    left: {
      label: 'Left (<-8°)',
      stepTitle: 'Step 2/5: Turn Your Face Left (<-8°)',
      turnCue: 'Center complete — please turn your head slightly to the left',
      holdCue: 'Capturing left facial angle',
      voice: 'Step 2. Please turn your face slightly to the left.',
    },
    right: {
      label: 'Right (>8°)',
      stepTitle: 'Step 3/5: Turn Your Face Right (>8°)',
      turnCue: 'Left side complete — please turn your head slightly to the right',
      holdCue: 'Capturing right facial angle',
      voice: 'Step 3. Please turn your face slightly to the right.',
    },
    up: {
      label: 'Tilt Up (<-6°)',
      stepTitle: 'Step 4/5: Tilt Your Chin Up (<-6°)',
      turnCue: 'Right side complete — please tilt your head slightly up',
      holdCue: 'Capturing upward facial angle',
      voice: 'Step 4. Please tilt your head slightly up.',
    },
    down: {
      label: 'Tilt Down (>6°)',
      stepTitle: 'Step 5/5: Tilt Your Chin Down (>6°)',
      turnCue: 'Upward angle complete — please tilt your head slightly down',
      holdCue: 'Capturing downward facial angle',
      voice: 'Step 5, final step. Please tilt your head slightly down.',
    },
  },
  cn: {
    center: {
      label: '正视',
      stepTitle: '步骤 1/5：请正视镜头',
      turnCue: '请正视摄像头并保持面部在圆框内',
      holdCue: '请保持正视片刻',
      voice: '第一步，请正视摄像头。',
    },
    left: {
      label: '向左 (<-8°)',
      stepTitle: '步骤 2/5：请向左转头 (<-8°)',
      turnCue: '正视已完成 — 请将头部微微向左转',
      holdCue: '正在采集左侧面部角度',
      voice: '第二步，请将脸微微向左转。',
    },
    right: {
      label: '向右 (>8°)',
      stepTitle: '步骤 3/5：请向右转头 (>8°)',
      turnCue: '左侧已完成 — 请将头部微微向右转',
      holdCue: '正在采集右侧面部角度',
      voice: '第三步，请将脸微微向右转。',
    },
    up: {
      label: '抬头 (<-6°)',
      stepTitle: '步骤 4/5：请微微抬头 (<-6°)',
      turnCue: '右侧已完成 — 请微微抬头',
      holdCue: '正在采集仰视面部角度',
      voice: '第四步，请微微抬头。',
    },
    down: {
      label: '低头 (>6°)',
      stepTitle: '步骤 5/5：请微微低头 (>6°)',
      turnCue: '仰视已完成 — 请微微低头',
      holdCue: '正在采集俯视面部角度',
      voice: '第五步，最后一步，请微微低头。',
    },
  },
};

export function getFaceId120TargetGuidance(
  lang: ClinicalLang,
  bucket: Bucket5Key,
): FaceId120GuidanceItem {
  return (FACE_ID_120_GUIDANCE[lang] ?? FACE_ID_120_GUIDANCE.th)[bucket];
}

const BUCKET_ORDER: Bucket5Key[] = ['center', 'left', 'right', 'up', 'down'];

const FACE_ID_120_UI_COPY: Record<
  ClinicalLang,
  {
    preparingModel: string;
    checkingEdge: string;
    loadingWasm: string;
    readyEdge: string;
    readyWeb: string;
    placeFaceCircle: string;
    detecting3d: string;
    readyStartCue: string;
    noFaceDetectedSub: string;
    computingTitle: string;
    computingSub: string;
    completedVoice: string;
    completedBadge: string;
    qualityLabel: (pct: number) => string;
    completedHeading: (frames: number) => string;
    completedSub: (pct: number) => string;
    framesUnit: string;
    angleFrameUnit: string;
    voiceOnBtn: string;
    voiceOffBtn: string;
    replayBtn: string;
    resetBtn: string;
    pauseCamBtn: string;
    camErrTitle: string;
    camRetryBtn: string;
    waitMoment: string;
  }
> = {
  th: {
    preparingModel: 'กำลังเตรียมโมเดล Deep FaceRes 1024-D & 3D Landmarker...',
    checkingEdge: 'กำลังปลุก Shared Biometric Engine (@vladmandic/human)...',
    loadingWasm: 'กำลังโหลด MediaPipe Face Landmarker & WASM...',
    readyEdge: 'พร้อมสแกนด้วย Shared Deep FaceRes 1024-D',
    readyWeb: 'พร้อมสแกนใบหน้า 3 มิติ (Deep FaceRes 1024-D Real-Time)',
    placeFaceCircle: 'วางใบหน้าให้อยู่ในกรอบวงกลม',
    detecting3d: 'ระบบกำลังตรวจจับตำแหน่งใบหน้า 3 มิติ...',
    readyStartCue: 'เตรียมพร้อม... มองตรงเข้าหากล้องเพื่อเริ่มต้น',
    noFaceDetectedSub: 'ยังไม่พบใบหน้า — ขยับเข้าใกล้กล้องในระยะ 40–60 ซม.',
    computingTitle: 'กำลังประมวลผล 120 เฟรม...',
    computingSub: 'คำนวณ Master + 5 Angle Embeddings',
    completedVoice: 'เก็บภาพใบหน้าสามมิติครบ 120 เฟรมแล้วครับ กรุณากดปุ่มบันทึกบัญชีด้านล่างเพื่อเปิดใช้งานตู้คีออสครับ',
    completedBadge: '120 / 120 เฟรม สมบูรณ์แบบ',
    qualityLabel: (pct) => `คุณภาพแม่แบบ 3D: ${pct}%`,
    completedHeading: (frames) => `เก็บภาพใบหน้า ${frames} เฟรม (3D) ครบแล้ว!`,
    completedSub: (pct) => `เก็บครบ 5 มุมมอง • คุณภาพ ${pct}% • กรุณากดปุ่มบันทึกบัญชีด้านล่างเพื่อเปิดใช้งาน`,
    framesUnit: 'เฟรม',
    angleFrameUnit: 'เฟรม',
    voiceOnBtn: 'เสียงนำทางเปิด',
    voiceOffBtn: 'ปิดเสียง',
    replayBtn: 'พูดซ้ำ',
    resetBtn: 'รีเซ็ต 0/120',
    pauseCamBtn: 'ปิดกล้องชั่วคราว',
    camErrTitle: 'ไม่พบสิทธิ์เข้าถึงกล้อง',
    camRetryBtn: 'ลองเปิดกล้องอีกครั้ง',
    waitMoment: 'กรุณารอสักครู่...',
  },
  en: {
    preparingModel: 'Preparing Deep FaceRes 1024-D & 3D Landmarker...',
    checkingEdge: 'Warming Shared Biometric Engine (@vladmandic/human)...',
    loadingWasm: 'Loading MediaPipe Face Landmarker & WASM...',
    readyEdge: 'Ready with Shared Deep FaceRes 1024-D',
    readyWeb: 'Ready for 3D Multi-Angle Scan (Deep FaceRes 1024-D)',
    placeFaceCircle: 'Position your face inside the circle',
    detecting3d: 'Detecting 3D facial landmarks...',
    readyStartCue: 'Get ready... look straight into the camera to begin',
    noFaceDetectedSub: 'No face detected — move within 40–60 cm of the camera',
    computingTitle: 'Processing 120 frames...',
    computingSub: 'Computing Master + 5 Angle Embeddings',
    completedVoice: '3D multi-angle Face ID capture is complete. You can now save and activate the kiosk.',
    completedBadge: '120 / 120 Frames Complete',
    qualityLabel: (pct) => `3D Template Quality: ${pct}%`,
    completedHeading: (frames) => `Captured ${frames} 3D Face ID frames successfully!`,
    completedSub: (pct) => `All 5 angles saved • Quality ${pct}%`,
    framesUnit: 'frames',
    angleFrameUnit: 'frames',
    voiceOnBtn: 'Voice On',
    voiceOffBtn: 'Muted',
    replayBtn: 'Replay',
    resetBtn: 'Reset 0/120',
    pauseCamBtn: 'Pause Camera',
    camErrTitle: 'Camera access unavailable',
    camRetryBtn: 'Retry Camera',
    waitMoment: 'Please wait a moment...',
  },
  cn: {
    preparingModel: '正在准备 Deep FaceRes 1024-D 3D 人脸模型...',
    checkingEdge: '正在预热共享人脸识别引擎 (@vladmandic/human)...',
    loadingWasm: '正在加载 MediaPipe 人脸模型与 WASM...',
    readyEdge: '已就绪：Shared Deep FaceRes 1024 维',
    readyWeb: '已就绪：3D 多角度人脸扫描 (Deep FaceRes 1024-D)',
    placeFaceCircle: '请将面部置于圆形框内',
    detecting3d: '正在实时检测 3D 面部位置...',
    readyStartCue: '准备开始... 请先正视摄像头',
    noFaceDetectedSub: '未检测到人脸 — 请保持距离镜头 40–60 厘米',
    computingTitle: '正在处理 120 帧数据...',
    computingSub: '正在生成主特征与 5 角度向量模板',
    completedVoice: '3D 多角度人脸采集已完成，现在可以保存并启用自助机了。',
    completedBadge: '120 / 120 帧 采集完成',
    qualityLabel: (pct) => `3D 模板质量：${pct}%`,
    completedHeading: (frames) => `已成功采集 ${frames} 帧 3D 人脸特征！`,
    completedSub: (pct) => `5 个角度全部完成 • 质量 ${pct}%`,
    framesUnit: '帧',
    angleFrameUnit: '帧',
    voiceOnBtn: '语音开启',
    voiceOffBtn: '静音',
    replayBtn: '重播',
    resetBtn: '重置 0/120',
    pauseCamBtn: '暂停摄像头',
    camErrTitle: '无法访问摄像头',
    camRetryBtn: '重新打开摄像头',
    waitMoment: '请稍候...',
  },
};

function toTtsLangAndBcp47(lang: ClinicalLang): { ttsLang: VoiceCoachLanguage; bcp47: string } {
  if (lang === 'en') return { ttsLang: 'en', bcp47: 'en-US' };
  if (lang === 'cn') return { ttsLang: 'zh', bcp47: 'zh-CN' };
  return { ttsLang: 'th', bcp47: 'th-TH' };
}

interface CapturedSample {
  yawDeg: number;
  pitchDeg: number;
  rawYawDeg?: number;
  rawPitchDeg?: number;
  noseBoxRatio?: number;
  sharpness: number;
  bucket: Bucket5Key;
  embedding: number[];
  geometricRatios?: GeometricAnthropometricRatios;
  crossDistanceTag?: CrossDistanceSynthMode;
}

export interface CaptureGateContext {
  inCircleGuide?: boolean;
}

export interface PoseBoundingBoxHint {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function computeNormalizedMirroredHeadPoseDeg(
  landmarks3D: readonly { x: number; y: number; z?: number }[],
  aspectRatio = 1,
  faceBox?: PoseBoundingBoxHint | null,
): { yawDeg: number; pitchDeg: number; rollDeg: number; normYawRatio: number; eyeToNoseRatio: number } {
  if (!landmarks3D || landmarks3D.length < 300) {
    return { yawDeg: 0, pitchDeg: 0, rollDeg: 0, normYawRatio: 0, eyeToNoseRatio: 0.65 };
  }
  const rOuter = landmarks3D[33] ?? landmarks3D[234];
  const rInner = landmarks3D[133] ?? rOuter;
  const lInner = landmarks3D[362] ?? landmarks3D[454];
  const lOuter = landmarks3D[263] ?? lInner;
  const noseTip = landmarks3D[1];
  if (!rOuter || !rInner || !lInner || !lOuter || !noseTip) {
    return { yawDeg: 0, pitchDeg: 0, rollDeg: 0, normYawRatio: 0, eyeToNoseRatio: 0.65 };
  }

  const safeAspect =
    Number.isFinite(aspectRatio) && aspectRatio > 0.25 && aspectRatio < 4 ? aspectRatio : 1;

  const rightEyeX = (rOuter.x + rInner.x) * 0.5;
  const rightEyeY = (rOuter.y + rInner.y) * 0.5;
  const leftEyeX = (lOuter.x + lInner.x) * 0.5;
  const leftEyeY = (lOuter.y + lInner.y) * 0.5;

  const eyeMidX = (leftEyeX + rightEyeX) * 0.5;
  const eyeMidY = (leftEyeY + rightEyeY) * 0.5;
  const eyeDx = (leftEyeX - rightEyeX) * safeAspect;
  const eyeDy = leftEyeY - rightEyeY;
  const rawEyeDist = Math.hypot(eyeDx, eyeDy);
  const isPixelSpace = eyeMidX > 2 || rawEyeDist > 2;
  const eyeDistance = Math.max(isPixelSpace ? 12 : 0.02, rawEyeDist);

  // Preview video uses CSS -scale-x-100 mirror:
  // Turning head toward LEFT side of screen shrinks (1 - noseTip.x) -> raw noseTip.x increases relative to eyeMidX & boxMidX -> negative normYawRatio (< 0)
  const mirroredEyeOffset = (eyeMidX - noseTip.x) * safeAspect;
  const boxMidX = faceBox ? faceBox.x + faceBox.width * 0.5 : eyeMidX;
  const boxHalfW = faceBox
    ? Math.max(isPixelSpace ? 20 : 0.03, faceBox.width * safeAspect * 0.5)
    : eyeDistance;
  const mirroredBoxOffset = (boxMidX - noseTip.x) * safeAspect;
  const normYawRatio = faceBox
    ? 0.65 * (mirroredEyeOffset / eyeDistance) + 0.35 * (mirroredBoxOffset / boxHalfW)
    : mirroredEyeOffset / eyeDistance;
  const yawDeg = Math.max(-55, Math.min(55, Number((normYawRatio * 65).toFixed(1))));

  // Anatomical vertical tilt using eye-to-nose ratio, mouth-to-eye span, and bounding-box vertical ratio
  const mouthRight = landmarks3D[61];
  const mouthLeft = landmarks3D[291];
  const upperLip = landmarks3D[13];
  const lowerLip = landmarks3D[14];
  const mouthCandidates = [mouthRight, mouthLeft, upperLip, lowerLip].filter(
    (pt): pt is { x: number; y: number; z?: number } => Boolean(pt && Number.isFinite(pt.y)),
  );
  const mouthSpanX =
    mouthLeft && mouthRight ? Math.abs(mouthLeft.x - mouthRight.x) : 0;
  const lipOpenSpanY =
    upperLip && lowerLip ? Math.abs(lowerLip.y - upperLip.y) : 0;
  const mouthMidY =
    mouthCandidates.length > 0
      ? mouthCandidates.reduce((acc, pt) => acc + pt.y, 0) / mouthCandidates.length
      : 0;
  const hasGenuineMouth =
    mouthCandidates.length >= 2 &&
    (mouthSpanX > (isPixelSpace ? 4 : 0.005) || lipOpenSpanY > (isPixelSpace ? 2 : 0.002)) &&
    mouthMidY > noseTip.y + (isPixelSpace ? 2 : 0.004) &&
    mouthMidY > eyeMidY + (isPixelSpace ? 10 : 0.02);

  const eyeToNoseRatio = (noseTip.y - eyeMidY) / eyeDistance;
  let rawPitch: number;
  if (faceBox) {
    const boxHalfH = Math.max(isPixelSpace ? 20 : 0.03, faceBox.height * 0.5);
    const boxVerticalRatio = (noseTip.y - (faceBox.y + faceBox.height * 0.52)) / boxHalfH;
    if (hasGenuineMouth) {
      const faceVerticalSpan = Math.max(isPixelSpace ? 15 : 0.015, mouthMidY - eyeMidY);
      const verticalRatio = (noseTip.y - eyeMidY) / faceVerticalSpan;
      rawPitch = (verticalRatio - 0.56) * 55 + (eyeToNoseRatio - 0.62) * 30 + boxVerticalRatio * 45;
    } else {
      rawPitch = (eyeToNoseRatio - 0.62) * 55 + boxVerticalRatio * 45;
    }
  } else if (hasGenuineMouth) {
    const faceVerticalSpan = Math.max(isPixelSpace ? 15 : 0.015, mouthMidY - eyeMidY);
    const verticalRatio = (noseTip.y - eyeMidY) / faceVerticalSpan;
    rawPitch = (verticalRatio - 0.56) * 110;
  } else {
    rawPitch = (eyeToNoseRatio - 0.68) * 85;
  }
  const pitchDeg = Math.max(-50, Math.min(50, Number(rawPitch.toFixed(1))));

  const rollRad = Math.atan2(eyeDy, eyeDx);
  const rollDeg = Math.max(-45, Math.min(45, Number(((rollRad * 180) / Math.PI).toFixed(1))));

  return { yawDeg, pitchDeg, rollDeg, normYawRatio, eyeToNoseRatio };
}

export function getActiveEnrollmentStage(
  counts: Record<Bucket5Key, number>,
): (typeof ENROLLMENT_SEQUENCE)[number] | null {
  return ENROLLMENT_SEQUENCE.find((s) => (counts[s.key] ?? 0) < s.target) ?? null;
}

export function classifyDisplayBucket(yawDeg: number, pitchDeg: number): Bucket5Key {
  if (Math.abs(yawDeg) >= Math.abs(pitchDeg) * 1.15) {
    if (yawDeg <= -11) return 'left';
    if (yawDeg >= 11) return 'right';
  }
  if (pitchDeg <= -8 && Math.abs(yawDeg) <= 16) return 'up';
  if (pitchDeg >= 8 && Math.abs(yawDeg) <= 16) return 'down';
  if (yawDeg <= -11) return 'left';
  if (yawDeg >= 11) return 'right';
  return 'center';
}

/**
 * Computes the peak pose score for capturing a distinct thumbnail per step.
 * Higher score always represents stronger alignment with the step's target head pose.
 */
export function computePeakAngleScoreForStep(
  stepKey: Bucket5Key,
  deltaYaw: number,
  deltaPitch: number,
): number {
  switch (stepKey) {
    case 'center':
      return 100 - Math.hypot(deltaYaw, deltaPitch);
    case 'left':
      return -deltaYaw - Math.abs(deltaPitch) * 0.15;
    case 'right':
      return deltaYaw - Math.abs(deltaPitch) * 0.15;
    case 'up':
      return -deltaPitch - Math.abs(deltaYaw) * 0.15;
    case 'down':
      return deltaPitch - Math.abs(deltaYaw) * 0.15;
  }
}

/**
 * Strict 5-Stage Sequential Gate with ZERO fake or auto-pass fallback:
 * Frames ONLY count when the user physically achieves the current step's required angle relative to Step 1.
 */
export function chooseCaptureBucket(
  deltaYaw: number,
  deltaPitch: number,
  counts: Record<Bucket5Key, number>,
  context?: CaptureGateContext,
): Bucket5Key | null {
  const currentStage = getActiveEnrollmentStage(counts);
  if (!currentStage) return null;

  const inCircleGuide = context?.inCircleGuide ?? true;
  if (!inCircleGuide) return null;

  switch (currentStage.key) {
    case 'center':
      return Math.abs(deltaYaw) <= 8 && Math.abs(deltaPitch) <= 9 ? 'center' : null;
    case 'left':
      return deltaYaw <= -11 ? 'left' : null;
    case 'right':
      return deltaYaw >= 11 ? 'right' : null;
    case 'up':
      return deltaPitch <= -8 && Math.abs(deltaYaw) <= 16 ? 'up' : null;
    case 'down':
      return deltaPitch >= 8 && Math.abs(deltaYaw) <= 16 ? 'down' : null;
  }
}

export function buildWrongDirectionCue(
  targetBucket: Bucket5Key,
  deltaYaw: number,
  deltaPitch: number,
  lang: ClinicalLang,
): string | null {
  if (targetBucket === 'center') {
    if (Math.abs(deltaYaw) <= 8 && Math.abs(deltaPitch) <= 9) return null;
    if (lang === 'en') return 'Look straight into the camera to capture frontal baseline frames.';
    if (lang === 'cn') return '请保持面部正对摄像头静止，采集正面图像。';
    return 'กรุณามองตรงหน้ากล้องนิ่งๆ เพื่อเก็บภาพหน้าตรง';
  }
  if (targetBucket === 'left') {
    if (deltaYaw <= -11) return null;
    const progressDeg = Math.max(0, Math.round(-deltaYaw));
    if (lang === 'en') {
      return `Turn head LEFT clearly (${progressDeg}° / > 11° required)`;
    }
    if (lang === 'cn') {
      return `请明显向屏幕左侧转头 (${progressDeg}° / 需大于 11°)`;
    }
    return deltaYaw > 5
      ? `กำลังหันขวา — กรุณาหันหน้าไปทางซ้ายให้ชัดเจน (ตอนนี้ 0° / ต้องมากกว่า 11°)`
      : `กรุณาหันหน้าไปทางซ้ายให้ชัดเจน (ตอนนี้ ${progressDeg}° / ต้องมากกว่า 11°)`;
  }
  if (targetBucket === 'right') {
    if (deltaYaw >= 11) return null;
    const progressDeg = Math.max(0, Math.round(deltaYaw));
    if (lang === 'en') {
      return `Turn head RIGHT clearly (${progressDeg}° / > 11° required)`;
    }
    if (lang === 'cn') {
      return `请明显向屏幕右侧转头 (${progressDeg}° / 需大于 11°)`;
    }
    return deltaYaw < -5
      ? `กำลังหันซ้าย — กรุณาหันหน้าไปทางขวาให้ชัดเจน (ตอนนี้ 0° / ต้องมากกว่า 11°)`
      : `กรุณาหันหน้าไปทางขวาให้ชัดเจน (ตอนนี้ ${progressDeg}° / ต้องมากกว่า 11°)`;
  }
  if (targetBucket === 'up') {
    if (deltaPitch <= -8 && Math.abs(deltaYaw) <= 16) return null;
    const progressDeg = Math.max(0, Math.round(-deltaPitch));
    if (lang === 'en') {
      return `Tilt chin UP clearly (${progressDeg}° / > 8° required)`;
    }
    if (lang === 'cn') {
      return `请明显向上抬头 (${progressDeg}° / 需大于 8°)`;
    }
    return `กรุณาเงยหน้าขึ้นด้านบนให้ชัดเจน (ตอนนี้ ${progressDeg}° / ต้องมากกว่า 8°)`;
  }
  if (targetBucket === 'down') {
    if (deltaPitch >= 8 && Math.abs(deltaYaw) <= 16) return null;
    const progressDeg = Math.max(0, Math.round(deltaPitch));
    if (lang === 'en') {
      return `Tilt chin DOWN clearly (${progressDeg}° / > 8° required)`;
    }
    if (lang === 'cn') {
      return `请明显向下低头 (${progressDeg}° / 需大于 8°)`;
    }
    return `กรุณาก้มหน้าลงด้านล่างให้ชัดเจน (ตอนนี้ ${progressDeg}° / ต้องมากกว่า 8°)`;
  }
  return null;
}

function findNextMissingBucket(counts: Record<Bucket5Key, number>): Bucket5Key {
  return getActiveEnrollmentStage(counts)?.key ?? 'down';
}

function averageNormalizedEmbeddings(vectors: number[][]): number[] {
  if (vectors.length === 0) return [];
  const dim = vectors[0].length;
  const sum = new Array<number>(dim).fill(0);
  for (const vec of vectors) {
    for (let i = 0; i < dim; i++) {
      sum[i] += vec[i] ?? 0;
    }
  }
  return normalizeVector(sum);
}

function playSuccessChime() {
  try {
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = [880, 1174.66]; // A5 -> D6 clean medical chime
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.11);
      gain.gain.setValueAtTime(0.001, now + i * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.14, now + i * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.11 + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.11);
      osc.stop(now + i * 0.11 + 0.3);
    });
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 900);
  } catch {
    // Ignore audio context blocks in strict kiosk browsers
  }
}

const ANGLE_COMPOSITE_LABELS: Record<Bucket5Key, string> = {
  center: '1. หน้าตรง (Center)',
  left: '2. หันซ้าย (Left)',
  right: '3. หันขวา (Right)',
  up: '4. เงยหน้า (Up)',
  down: '5. ก้มหน้า (Down)',
};

function loadHtmlImageFromDataUrl(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (typeof Image === 'undefined' || !src) {
      resolve(null);
      return;
    }
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

async function buildFiveAngleCompositeDataUrl(
  angleSnapshots: Partial<AngleSnapshots5D>,
  fallbackDataUrl: string,
  meta: { patientName?: string; hn?: string; framesCaptured: number; qualityPct: number },
): Promise<string> {
  if (typeof document === 'undefined') return fallbackDataUrl;
  const srcs = BUCKET_ORDER.map((k) => angleSnapshots[k] || fallbackDataUrl);
  if (!srcs.some(Boolean)) return fallbackDataUrl;

  try {
    const imgs = await Promise.all(srcs.map((s) => loadHtmlImageFromDataUrl(s)));
    const width = 1200;
    const height = 360;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return fallbackDataUrl;

    const bgGrad = ctx.createLinearGradient(0, 0, width, height);
    bgGrad.addColorStop(0, '#F0FDF9');
    bgGrad.addColorStop(1, '#EFF6FF');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);

    ctx.fillStyle = '#0F4C81';
    ctx.fillRect(0, 0, width, 54);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 20px sans-serif';
    ctx.fillText(
      `DRTECHCARES 3D Face ID • ${meta.framesCaptured} Frames • 5 Angles (${meta.qualityPct}%)`,
      24,
      34,
    );
    const identityLabel = [meta.patientName, meta.hn ? `HN: ${meta.hn}` : '']
      .filter(Boolean)
      .join(' • ');
    if (identityLabel) {
      ctx.font = 'bold 16px sans-serif';
      const tw = ctx.measureText(identityLabel).width;
      ctx.fillStyle = '#A7F3D0';
      ctx.fillText(identityLabel, Math.max(660, width - tw - 24), 33);
    }

    const tileSize = 216;
    const gap = 18;
    const startX = 24;
    const tileY = 74;

    BUCKET_ORDER.forEach((key, idx) => {
      const x = startX + idx * (tileSize + gap);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(x - 2, tileY - 2, tileSize + 4, tileSize + 40);
      ctx.strokeStyle = '#10B981';
      ctx.lineWidth = 2;
      ctx.strokeRect(x - 2, tileY - 2, tileSize + 4, tileSize + 40);

      const img = imgs[idx];
      if (img) {
        ctx.drawImage(img, x, tileY, tileSize, tileSize);
      } else {
        ctx.fillStyle = '#E2E8F0';
        ctx.fillRect(x, tileY, tileSize, tileSize);
      }

      ctx.fillStyle = '#0F4C81';
      ctx.font = 'bold 15px sans-serif';
      ctx.fillText(ANGLE_COMPOSITE_LABELS[key], x + 10, tileY + tileSize + 24);
    });

    return canvas.toDataURL('image/jpeg', 0.88);
  } catch {
    return fallbackDataUrl;
  }
}

export default function FaceID120Scanner({
  active,
  patientName,
  hn,
  onComplete,
  onReadyStateChange,
  onCancel,
}: FaceID120ScannerProps) {
  const { lang, setLang } = useClinicalI18n();
  const ui = FACE_ID_120_UI_COPY[lang] ?? FACE_ID_120_UI_COPY.th;
  const langRef = useRef<ClinicalLang>(lang);
  langRef.current = lang;

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const meshCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const workCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const snapshotCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const ringTrackerRef = useRef<AppleFaceId360RingTracker>(new AppleFaceId360RingTracker());
  const streamRef = useRef<MediaStream | null>(null);
  const landmarkerRef = useRef<FaceLandmarker | null>(null);
  const roiLandmarkerRef = useRef<FaceLandmarker | null>(null);
  const rafRef = useRef<number | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const webFallbackTimerRef = useRef<number | null>(null);
  const speakSeqRef = useRef(0);
  const isSpeakingRef = useRef(false);
  const queuedSpeechRef = useRef<{ phrase: string; lang: ClinicalLang } | null>(null);

  const [modelStatus, setModelStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [modelProgressMsg, setModelProgressMsg] = useState(ui.preparingModel);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [voiceEnabled, setVoiceEnabled] = useState<boolean>(() => !readStoredKioskVoiceMuted());
  const [phase, setPhase] = useState<'scanning' | 'computing' | 'completed'>('scanning');
  const [appleSweepPhase, setAppleSweepPhase] = useState<'FRAMING' | 'CIRCLE_SWEEP' | 'COMPLETE'>('FRAMING');
  const [sectorsLit, setSectorsLit] = useState<boolean[]>(() =>
    new Array<boolean>(APPLE_FACE_ID_SECTOR_COUNT).fill(false),
  );
  const [pointerClockDeg, setPointerClockDeg] = useState<number | null>(null);
  const [activeSectorIndex, setActiveSectorIndex] = useState<number | null>(null);
  const [trueDepthReport, setTrueDepthReport] = useState<WebcamTrueDepthReport | null>(null);
  const [attentionReport, setAttentionReport] = useState<FaceIdAttentionReport | null>(null);
  const [flatSpoofWarning, setFlatSpoofWarning] = useState(false);
  const [neuralSamplesCount, setNeuralSamplesCount] = useState(0);
  const autoZoomStageRef = useRef<HTMLDivElement | null>(null);
  const [autoZoomHud, setAutoZoomHud] = useState<{
    phase: EnrollmentAutoZoomPhase;
    zoom: number;
    lockPct: number;
    reasonCode: EnrollmentAutoZoomReport['reasonCode'];
  }>({
    phase: 'SEARCHING',
    zoom: 1,
    lockPct: 0,
    reasonCode: 'NO_FACE',
  });

  const [capturedCount, setCapturedCount] = useState(0);
  const [bucketCounts, setBucketCounts] = useState<Record<Bucket5Key, number>>({
    center: 0,
    left: 0,
    right: 0,
    up: 0,
    down: 0,
  });
  const [livePose, setLivePose] = useState({ yaw: 0, pitch: 0, roll: 0, sharpness: 0, faceDetected: false });
  const [guidanceText, setGuidanceText] = useState(ui.placeFaceCircle);
  const [subCueText, setSubCueText] = useState(ui.detecting3d);
  const [wrongDirCue, setWrongDirCue] = useState<string | null>(null);
  const [transitionBanner, setTransitionBanner] = useState<string | null>(null);
  const [targetBucketHint, setTargetBucketHint] = useState<Bucket5Key>('center');
  const [finalQualityPct, setFinalQualityPct] = useState(0);
  const [retryNonce, setRetryNonce] = useState(0);
  const [completedAngleSnapshots, setCompletedAngleSnapshots] = useState<Partial<AngleSnapshots5D>>({});
  const [stepThumbnails, setStepThumbnails] = useState<Record<Bucket5Key, string | null>>({
    center: null,
    left: null,
    right: null,
    up: null,
    down: null,
  });

  const samplesRef = useRef<CapturedSample[]>([]);
  const bucketCountsRef = useRef<Record<Bucket5Key, number>>({ ...bucketCounts });
  const prevLandmarksRef = useRef<Array<{ x: number; y: number; z?: number }> | null>(null);
  const lastCaptureAtRef = useRef(0);
  const lastVideoTimeRef = useRef(-1);
  const lastSpokenAtRef = useRef(0);
  const lastSpokenCueRef = useRef('');
  const lastGuidedTargetRef = useRef<Bucket5Key | null>(null);
  const stageTransitionLockUntilRef = useRef<number>(0);
  const baselineCenterYawRef = useRef<number>(0);
  const baselineCenterPitchRef = useRef<number>(0);
  const baselineCenterNoseRatioRef = useRef<number>(0);
  const baselineNoseToEyeRatioRef = useRef<number>(0.65);
  const centerPoseSamplesRef = useRef<{
    yawSum: number;
    pitchSum: number;
    noseRatioSum: number;
    eyeToNoseSum: number;
    count: number;
  }>({
    yawSum: 0,
    pitchSum: 0,
    noseRatioSum: 0,
    eyeToNoseSum: 0,
    count: 0,
  });
  const hasSnapshotFrameRef = useRef(false);
  const bestFrontalDataUrlRef = useRef<string>('');
  const bestFrontalScoreRef = useRef<number>(-1);
  const bestFrontalCanonicalCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const bestFrontalCanonicalSharpnessRef = useRef<number>(-1);
  const angleCanvasesRef = useRef<Partial<Record<Bucket5Key, HTMLCanvasElement>>>({});
  const stepThumbnailsRef = useRef<Record<Bucket5Key, string | null>>({
    center: null,
    left: null,
    right: null,
    up: null,
    down: null,
  });
  const bestAngleScoresRef = useRef<Record<Bucket5Key, number>>({
    center: -Infinity,
    left: -Infinity,
    right: -Infinity,
    up: -Infinity,
    down: -Infinity,
  });

  const captureAngleFrameToCanvas = useCallback(
    (
      vid: HTMLVideoElement,
      bucket: Bucket5Key,
      peakScore: number,
      faceBox?: PoseBoundingBoxHint | null,
    ) => {
      if (typeof document === 'undefined' || vid.videoWidth <= 0 || vid.videoHeight <= 0) return;
      const existing = angleCanvasesRef.current[bucket];
      if (existing && peakScore <= bestAngleScoresRef.current[bucket]) return;
      const canvas = existing || document.createElement('canvas');
      canvas.width = 480;
      canvas.height = 480;
      angleCanvasesRef.current[bucket] = canvas;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const vw = vid.videoWidth;
      const vh = vid.videoHeight;
      let sx = Math.max(0, (vw - Math.min(vw, vh)) / 2);
      let sy = Math.max(0, (vh - Math.min(vw, vh)) / 2);
      let sw = Math.min(vw, vh);
      let sh = sw;

      if (faceBox && faceBox.width > 0.04 && faceBox.height > 0.04) {
        const cxPx = (faceBox.x + faceBox.width * 0.5) * vw;
        const cyPx = (faceBox.y + faceBox.height * 0.48) * vh;
        const boxSidePx = Math.max(faceBox.width * vw, faceBox.height * vh) * 1.65;
        const clampedSide = Math.max(120, Math.min(vw, vh, boxSidePx));
        sx = Math.max(0, Math.min(vw - clampedSide, cxPx - clampedSide * 0.5));
        sy = Math.max(0, Math.min(vh - clampedSide, cyPx - clampedSide * 0.5));
        sw = clampedSide;
        sh = clampedSide;
      }

      ctx.save();
      ctx.translate(480, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(vid, sx, sy, sw, sh, 0, 0, 480, 480);
      ctx.restore();
      bestAngleScoresRef.current[bucket] = peakScore;

      // Avoid repeated synchronous JPEG base64 encoding during live 360-degree sweep;
      // encode preview thumbnail immediately only on the first capture for this angle
      // (final sharpest canvases are encoded once cleanly inside buildFinalAngleBundle).
      if (!stepThumbnailsRef.current[bucket]) {
        try {
          const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
          stepThumbnailsRef.current[bucket] = dataUrl;
          setStepThumbnails((prev) =>
            prev[bucket] === dataUrl ? prev : { ...prev, [bucket]: dataUrl },
          );
        } catch {
          // Ignore dataURL failures in headless environments
        }
      }
    },
    [],
  );

  const buildFinalAngleBundle = useCallback(
    async (framesCaptured: number, qualityScore: number, fallbackOverride?: string) => {
      if (!bestFrontalDataUrlRef.current && hasSnapshotFrameRef.current && snapshotCanvasRef.current) {
        try {
          bestFrontalDataUrlRef.current = snapshotCanvasRef.current.toDataURL('image/jpeg', 0.88);
        } catch {
          bestFrontalDataUrlRef.current = '';
        }
      }
      const centerCanvas = angleCanvasesRef.current.center;
      if (!bestFrontalDataUrlRef.current && centerCanvas) {
        try {
          bestFrontalDataUrlRef.current = centerCanvas.toDataURL('image/jpeg', 0.88);
        } catch {
          // ignore
        }
      }
      const primaryFallback = fallbackOverride || bestFrontalDataUrlRef.current || '';
    const angleSnapshots: Partial<AngleSnapshots5D> = {};
    for (const key of BUCKET_ORDER) {
      const canvas = angleCanvasesRef.current[key];
      if (canvas) {
        try {
          angleSnapshots[key] = canvas.toDataURL('image/jpeg', 0.86);
          continue;
        } catch {
          // fallback below
        }
      }
      const capturedUrl = stepThumbnailsRef.current[key];
      if (capturedUrl) {
        angleSnapshots[key] = capturedUrl;
        continue;
      }
      if (primaryFallback) {
        angleSnapshots[key] = primaryFallback;
      }
    }
      const compositeSheetDataUrl = primaryFallback
        ? await buildFiveAngleCompositeDataUrl(angleSnapshots, primaryFallback, {
            patientName,
            hn,
            framesCaptured,
            qualityPct: Math.round(qualityScore * 100),
          })
        : '';
      const avatarDataUrl = angleSnapshots.center || primaryFallback;
      const faceImageUrls = Array.from(
        new Set(
          [
            compositeSheetDataUrl,
            ...BUCKET_ORDER.map((k) => angleSnapshots[k] ?? ''),
          ].filter(Boolean),
        ),
      );
      return {
        avatarDataUrl,
        compositeSheetDataUrl: compositeSheetDataUrl || avatarDataUrl,
        angleSnapshots,
        faceImageUrls,
      };
    },
    [hn, patientName],
  );
  const completedRef = useRef(false);
  const finalizePromiseRef = useRef<Promise<FaceID120Result | null> | null>(null);
  const finalizedResultRef = useRef<FaceID120Result | null>(null);
  const readyNotifiedRef = useRef(false);
  const unmountedRef = useRef(false);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;
  const onReadyStateChangeRef = useRef(onReadyStateChange);
  onReadyStateChangeRef.current = onReadyStateChange;
  const voiceEnabledRef = useRef(voiceEnabled);
  voiceEnabledRef.current = voiceEnabled;

  useEffect(() => {
    return subscribeKioskVoiceMuted((muted) => {
      const enabled = !muted;
      voiceEnabledRef.current = enabled;
      setVoiceEnabled(enabled);
      if (muted) {
        speakSeqRef.current += 1;
        isSpeakingRef.current = false;
        queuedSpeechRef.current = null;
        cancelAllKioskVoiceSpeech(audioRef.current);
      }
    });
  }, []);

  const stopVoicePlayback = useCallback((clearQueue = true) => {
    speakSeqRef.current += 1;
    isSpeakingRef.current = false;
    if (clearQueue) {
      queuedSpeechRef.current = null;
    }
    if (typeof window !== 'undefined') {
      if (webFallbackTimerRef.current !== null) {
        window.clearTimeout(webFallbackTimerRef.current);
        webFallbackTimerRef.current = null;
      }
      if ('speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
      }
    }
    if (audioRef.current) {
      try {
        audioRef.current.pause();
        audioRef.current.src = '';
      } catch {
        // ignore
      }
      audioRef.current = null;
    }
  }, []);

  const playUtterance = useCallback((phrase: string, speakLang: ClinicalLang) => {
    if (!voiceEnabledRef.current || typeof window === 'undefined' || unmountedRef.current) {
      isSpeakingRef.current = false;
      return;
    }
    const trimmed = phrase.trim();
    if (!trimmed) {
      isSpeakingRef.current = false;
      return;
    }

    const seq = ++speakSeqRef.current;
    const { ttsLang, bcp47 } = toTtsLangAndBcp47(speakLang);
    isSpeakingRef.current = true;
    lastSpokenAtRef.current = Date.now();
    lastSpokenCueRef.current = trimmed;

    if (webFallbackTimerRef.current !== null) {
      window.clearTimeout(webFallbackTimerRef.current);
      webFallbackTimerRef.current = null;
    }
    if (audioRef.current) {
      try {
        audioRef.current.pause();
        audioRef.current.src = '';
      } catch {
        // ignore
      }
      audioRef.current = null;
    }
    if ('speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }

    const handleFinished = () => {
      if (seq !== speakSeqRef.current) return;
      if (webFallbackTimerRef.current !== null) {
        window.clearTimeout(webFallbackTimerRef.current);
        webFallbackTimerRef.current = null;
      }
      isSpeakingRef.current = false;
      const queued = queuedSpeechRef.current;
      queuedSpeechRef.current = null;
      if (queued && voiceEnabledRef.current && !unmountedRef.current) {
        playUtterance(queued.phrase, queued.lang);
      }
    };

    let started = false;
    let fallbackUsed = false;

    const triggerWebSpeech = () => {
      if (seq !== speakSeqRef.current || started || fallbackUsed) return;
      fallbackUsed = true;
      if (audioRef.current) {
        try {
          audioRef.current.pause();
          audioRef.current.src = '';
        } catch {
          // ignore
        }
        audioRef.current = null;
      }
      if (!('speechSynthesis' in window)) {
        handleFinished();
        return;
      }
      try {
        const wasSpeaking = window.speechSynthesis.speaking || window.speechSynthesis.pending;
        window.speechSynthesis.cancel();
        const cleanSpeechText = sanitizeSpeechText(trimmed);
        if (!cleanSpeechText) {
          handleFinished();
          return;
        }
        const utter = new SpeechSynthesisUtterance(cleanSpeechText);
        utter.lang = bcp47;
        utter.rate = speakLang === 'en' ? 1.0 : 1.04;
        utter.pitch = 1.02;
        const matched = pickSpeechVoice(window.speechSynthesis.getVoices(), bcp47);
        if (matched) {
          utter.voice = matched;
        }
        utter.onend = handleFinished;
        utter.onerror = handleFinished;
        if (wasSpeaking) {
          webFallbackTimerRef.current = window.setTimeout(() => {
            if (seq === speakSeqRef.current) {
              window.speechSynthesis.speak(utter);
            }
          }, 55);
        } else {
          window.speechSynthesis.speak(utter);
        }
      } catch {
        handleFinished();
      }
    };

    const audio = new Audio(buildTtsProxyUrl(trimmed, ttsLang));
    audio.preload = 'auto';
    audio.playbackRate = speakLang === 'en' ? 1.0 : 1.04;
    audioRef.current = audio;
    audio.onplaying = () => {
      if (seq !== speakSeqRef.current) return;
      started = true;
      if (webFallbackTimerRef.current !== null) {
        window.clearTimeout(webFallbackTimerRef.current);
        webFallbackTimerRef.current = null;
      }
    };
    audio.onended = handleFinished;
    audio.onerror = triggerWebSpeech;

    webFallbackTimerRef.current = window.setTimeout(() => {
      if (!started && seq === speakSeqRef.current) {
        triggerWebSpeech();
      }
    }, 1100);

    try {
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          triggerWebSpeech();
        });
      }
    } catch {
      triggerWebSpeech();
    }
  }, []);

  const speakGuidance = useCallback(
    (phrase: string, options: { force?: boolean; interrupt?: boolean; speakLang?: ClinicalLang } | boolean = false) => {
      if (!voiceEnabledRef.current || typeof window === 'undefined' || unmountedRef.current) {
        return;
      }
      const opts = typeof options === 'boolean' ? { force: options, interrupt: false } : options;
      const force = Boolean(opts.force);
      const interrupt = Boolean(opts.interrupt);
      const speakLang = opts.speakLang ?? langRef.current;
      const cleanPhrase = phrase.trim();
      if (!cleanPhrase) return;

      const now = Date.now();
      if (!force && (cleanPhrase === lastSpokenCueRef.current && now - lastSpokenAtRef.current < 6200)) {
        return;
      }
      if (!force && now - lastSpokenAtRef.current < 3200) {
        return;
      }

      if (interrupt) {
        queuedSpeechRef.current = null;
        playUtterance(cleanPhrase, speakLang);
        return;
      }

      if (isSpeakingRef.current) {
        if (cleanPhrase !== lastSpokenCueRef.current) {
          queuedSpeechRef.current = { phrase: cleanPhrase, lang: speakLang };
        }
        return;
      }

      playUtterance(cleanPhrase, speakLang);
    },
    [playUtterance],
  );

  const stopCameraHardware = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    if (autoZoomStageRef.current) {
      autoZoomStageRef.current.style.transform = 'translate3d(0px, 0px, 0) scale(1)';
    }
    // Shared cached FaceLandmarker stays alive in biometricVisionCache for instant zero-lag re-entry
    landmarkerRef.current = null;
    roiLandmarkerRef.current = null;
  }, []);

  const stopHardware = useCallback(() => {
    stopCameraHardware();
    stopVoicePlayback(true);
  }, [stopCameraHardware, stopVoicePlayback]);

  // Speak immediately in the new language if staff or patient switches TH / EN / 中文 mid-scan
  const prevLangRef = useRef<ClinicalLang>(lang);
  useEffect(() => {
    if (prevLangRef.current === lang) return;
    prevLangRef.current = lang;
    const copy = FACE_ID_120_UI_COPY[lang] ?? FACE_ID_120_UI_COPY.th;
    if (phase === 'completed') {
      const doneFrames = finalizedResultRef.current?.framesCaptured ?? capturedCount;
      const donePct = finalQualityPct;
      setGuidanceText(copy.completedHeading(doneFrames));
      setSubCueText(copy.completedSub(donePct));
      speakGuidance(copy.completedVoice, { force: true, interrupt: true, speakLang: lang });
      return;
    }
    if (phase === 'scanning' && modelStatus === 'ready') {
      const cue = getFaceId120TargetGuidance(lang, targetBucketHint);
      setGuidanceText(`${cue.stepTitle} (${capturedCount}/120)`);
      setSubCueText(
        `${cue.turnCue} (${bucketCountsRef.current[targetBucketHint] ?? 0}/${BUCKET_TARGETS[targetBucketHint]} ${copy.angleFrameUnit})`,
      );
      speakGuidance(cue.voice, { force: true, interrupt: true, speakLang: lang });
    }
  }, [capturedCount, finalQualityPct, lang, modelStatus, phase, speakGuidance, targetBucketHint]);

  const finalizeScan = useCallback(async (): Promise<FaceID120Result | null> => {
    if (finalizedResultRef.current) return finalizedResultRef.current;
    if (finalizePromiseRef.current) return finalizePromiseRef.current;
    if (samplesRef.current.length === 0) return null;

    const currentLang = langRef.current;
    const copy = FACE_ID_120_UI_COPY[currentLang] ?? FACE_ID_120_UI_COPY.th;
    completedRef.current = true;
    setPhase('computing');
    setGuidanceText(copy.computingTitle);
    setSubCueText(copy.computingSub);

    const run = async (): Promise<FaceID120Result | null> => {
      try {
        const samples = [...samplesRef.current];
        if (unmountedRef.current) return null;

        // Rust WASM v10.0 Pillar 28 — Multi-Distance Synthetic Enrollment Augmentation:
        // From the sharpest canonical frontal capture, synthesize accurate Far (~2.8m), Close (~0.55m),
        // and Mid (~1.3m) optical/perspective variants so ANY patient enrolled close OR far
        // automatically carries multi-distance 1024-D neural exemplars in Supabase (zero schema change!).
        const frontalSourceCanvas = bestFrontalCanonicalCanvasRef.current;
        if (frontalSourceCanvas && frontalSourceCanvas.width >= 64 && frontalSourceCanvas.height >= 64) {
          const synthScratch = document.createElement('canvas');
          const baseSharp = Math.max(20, bestFrontalCanonicalSharpnessRef.current);
          const modes: CrossDistanceSynthMode[] = ['far', 'close', 'mid'];
          for (const mode of modes) {
            if (unmountedRef.current) return null;
            try {
              const variant = createCrossDistanceVariantCanvas(
                frontalSourceCanvas,
                mode,
                synthScratch,
              );
              if (!variant) continue;
              const variantDesc = await extractCanonicalFaceDescriptor(variant.canvas);
              if (unmountedRef.current) return null;
              if (variantDesc.embedding && variantDesc.embedding.length >= 128) {
                samples.push({
                  yawDeg: 0,
                  pitchDeg: 0,
                  sharpness: Math.max(15, Math.round(variant.sharpness || baseSharp * 0.85)),
                  bucket: 'center',
                  embedding: variantDesc.embedding,
                  crossDistanceTag: mode,
                });
              }
            } catch {
              // Non-fatal: retain all real multi-angle neural samples cleanly
            }
          }
        }

        const profile = buildBiometricProfileFromSamples(samples, {
          hn,
          fullName: patientName,
        });
        if (!profile) {
          completedRef.current = false;
          finalizePromiseRef.current = null;
          if (!unmountedRef.current) {
            setPhase('scanning');
            setCameraError('ไม่สามารถสร้างโปรไฟล์ใบหน้าจากภาพที่เก็บได้ กรุณาสแกนใหม่อีกครั้ง');
          }
          return null;
        }

        const masterEmbedding = profile.master_embedding;
        const angleEmbeddings = profile.angle_embeddings;
        const exemplarEmbeddings = profile.exemplar_embeddings;

        const strictFrontalRatios = samples
          .filter(
            (s) =>
              s.bucket === 'center' &&
              Math.abs(s.yawDeg) <= 10 &&
              Math.abs(s.pitchDeg) <= 10 &&
              s.geometricRatios,
          )
          .map((s) => s.geometricRatios!);
        const centerRatios =
          strictFrontalRatios.length > 0
            ? strictFrontalRatios
            : samples
                .filter((s) => s.bucket === 'center' && s.geometricRatios)
                .map((s) => s.geometricRatios!);
        const fallbackRatios = samples
          .filter((s) => s.geometricRatios)
          .map((s) => s.geometricRatios!);
        // Strictly prefer true frontal center ratios whenever even 1 center sample exists so
        // foreshortened side/up/down head-turn angles never contaminate Gate-2 craniofacial ratios.
        const ratioPool = centerRatios.length >= 1 ? centerRatios : fallbackRatios;
        const r12Pool = ratioPool
          .map((r) => r.craniofacialRatios12)
          .filter((arr): arr is number[] => Array.isArray(arr) && arr.length === 12);
        const avgCranio12 =
          r12Pool.length > 0
            ? Array.from({ length: 12 }, (_, idx) =>
                Number((r12Pool.reduce((acc, a) => acc + a[idx], 0) / r12Pool.length).toFixed(4)),
              )
            : undefined;
        const centerPatch384 = profile.geometricRatios?.appearancePatch384;
        const centerOcularPatch256 = profile.geometricRatios?.ocularIrisPatch256;
        const centerIrisRatios8 = profile.geometricRatios?.irisOcularRatios8;
        const geometricRatios: GeometricAnthropometricRatios | undefined =
          ratioPool.length > 0 || centerPatch384 || centerOcularPatch256 || centerIrisRatios8
            ? {
                eyeToNoseRatio:
                  ratioPool.length > 0
                    ? Number((ratioPool.reduce((acc, r) => acc + r.eyeToNoseRatio, 0) / ratioPool.length).toFixed(4))
                    : 1,
                faceWidthToUpperHeight:
                  ratioPool.length > 0
                    ? Number((ratioPool.reduce((acc, r) => acc + r.faceWidthToUpperHeight, 0) / ratioPool.length).toFixed(4))
                    : 1,
                mouthToEyeRatio:
                  ratioPool.length > 0
                    ? Number((ratioPool.reduce((acc, r) => acc + r.mouthToEyeRatio, 0) / ratioPool.length).toFixed(4))
                    : 1,
                noseToChinRatio:
                  ratioPool.length > 0
                    ? Number((ratioPool.reduce((acc, r) => acc + r.noseToChinRatio, 0) / ratioPool.length).toFixed(4))
                    : 1,
                ...(centerPatch384 ? { appearancePatch384: centerPatch384 } : {}),
                ...(avgCranio12 ? { craniofacialRatios12: avgCranio12 } : {}),
                ...(centerOcularPatch256 ? { ocularIrisPatch256: centerOcularPatch256 } : {}),
                ...(centerIrisRatios8 ? { irisOcularRatios8: centerIrisRatios8 } : {}),
              }
            : undefined;

        const meanSharpness =
          samples.length > 0
            ? samples.reduce((acc, s) => acc + s.sharpness, 0) / samples.length
            : 60;
        const diversityCount = (Object.keys(bucketCountsRef.current) as Bucket5Key[]).filter(
          (k) => bucketCountsRef.current[k] > 0,
        ).length;
        const qualityScore = Number(
          Math.min(0.99, 0.72 + Math.min(0.18, meanSharpness / 350) + diversityCount * 0.02).toFixed(3),
        );
        const pct = Math.round(qualityScore * 100);
        setFinalQualityPct(pct);

        const visualBundle = await buildFinalAngleBundle(samples.length, qualityScore);
        if (unmountedRef.current) return null;
        setCompletedAngleSnapshots(visualBundle.angleSnapshots);

        const resultPayload: FaceID120Result = {
          masterEmbedding,
          angleEmbeddings,
          exemplarEmbeddings,
          biometricEngine: BIOMETRIC_ENGINE_ID,
          ...(geometricRatios ? { geometricRatios } : {}),
          framesCaptured: samples.length,
          qualityScore,
          avatarDataUrl: visualBundle.avatarDataUrl,
          compositeSheetDataUrl: visualBundle.compositeSheetDataUrl,
          angleSnapshots: visualBundle.angleSnapshots,
          faceImageUrls: visualBundle.faceImageUrls,
        };
        finalizedResultRef.current = resultPayload;

        const doneLang = langRef.current;
        const doneCopy = FACE_ID_120_UI_COPY[doneLang] ?? FACE_ID_120_UI_COPY.th;
        setPhase('completed');
        setAppleSweepPhase('COMPLETE');
        setSectorsLit(new Array<boolean>(APPLE_FACE_ID_SECTOR_COUNT).fill(true));
        setCapturedCount(TOTAL_TICKS);
        setGuidanceText(
          doneLang === 'en'
            ? 'Face ID 3D Setup Complete'
            : doneLang === 'cn'
              ? '3D 面容 ID 采集已完成'
              : 'สแกน Face ID 3 มิติครบ 360° แล้ว!',
        );
        setSubCueText(doneCopy.completedSub(pct));
        playAppleFaceIdUnlockChime(voiceEnabledRef.current);
        speakGuidanceRef.current(
          doneLang === 'en'
            ? '3D Face ID setup is complete. You can now save and activate the kiosk.'
            : doneLang === 'cn'
              ? '3D 面容 ID 采集已完成，现在可以保存并启用自助机了。'
              : 'สแกนใบหน้าแบบ Face ID สามมิติครบ 360 องศาแล้วครับ กรุณากดปุ่มบันทึกบัญชีด้านล่างครับ',
          { force: true, speakLang: doneLang },
        );

        stopCameraHardware();

        if (!unmountedRef.current) {
          onCompleteRef.current(resultPayload);
          onReadyStateChangeRef.current?.(true, async () => resultPayload);
        }
        return resultPayload;
      } catch (err) {
        completedRef.current = false;
        finalizePromiseRef.current = null;
        if (!unmountedRef.current) {
          setPhase('scanning');
          setCameraError(
            err instanceof Error
              ? err.message
              : 'เกิดข้อผิดพลาดในการสร้างข้อมูลใบหน้า กรุณาสแกนใหม่อีกครั้ง',
          );
        }
        return null;
      }
    };

    finalizePromiseRef.current = run();
    return finalizePromiseRef.current;
  }, [buildFinalAngleBundle, hn, patientName, speakGuidance, stopCameraHardware]);

  const resetScannerState = useCallback(() => {
    const copy = FACE_ID_120_UI_COPY[langRef.current] ?? FACE_ID_120_UI_COPY.th;
    samplesRef.current = [];
    const emptyBucket: Record<Bucket5Key, number> = {
      center: 0,
      left: 0,
      right: 0,
      up: 0,
      down: 0,
    };
    bucketCountsRef.current = emptyBucket;
    setBucketCounts(emptyBucket);
    ringTrackerRef.current.reset();
    setAppleSweepPhase('FRAMING');
    setSectorsLit(new Array<boolean>(APPLE_FACE_ID_SECTOR_COUNT).fill(false));
    setPointerClockDeg(null);
    setActiveSectorIndex(null);
    setTrueDepthReport(null);
    setAttentionReport(null);
    setFlatSpoofWarning(false);
    setNeuralSamplesCount(0);
    setAutoZoomHud({ phase: 'SEARCHING', zoom: 1, lockPct: 0, reasonCode: 'NO_FACE' });
    if (autoZoomStageRef.current) {
      autoZoomStageRef.current.style.transform = 'translate3d(0px, 0px, 0) scale(1)';
    }
    setCapturedCount(0);
    setPhase('scanning');
    setGuidanceText(copy.placeFaceCircle);
    setSubCueText(copy.readyStartCue);
    setTargetBucketHint('center');
    setWrongDirCue(null);
    setTransitionBanner(null);
    hasSnapshotFrameRef.current = false;
    lastVideoTimeRef.current = -1;
    bestFrontalDataUrlRef.current = '';
    bestFrontalScoreRef.current = -1;
    bestFrontalCanonicalCanvasRef.current = null;
    bestFrontalCanonicalSharpnessRef.current = -1;
    angleCanvasesRef.current = {};
    bestAngleScoresRef.current = {
      center: -Infinity,
      left: -Infinity,
      right: -Infinity,
      up: -Infinity,
      down: -Infinity,
    };
    const emptyThumbs: Record<Bucket5Key, string | null> = {
      center: null,
      left: null,
      right: null,
      up: null,
      down: null,
    };
    stepThumbnailsRef.current = emptyThumbs;
    setStepThumbnails(emptyThumbs);
    setCompletedAngleSnapshots({});
    completedRef.current = false;
    finalizePromiseRef.current = null;
    finalizedResultRef.current = null;
    readyNotifiedRef.current = false;
    lastGuidedTargetRef.current = null;
    stageTransitionLockUntilRef.current = 0;
    baselineCenterYawRef.current = 0;
    baselineCenterPitchRef.current = 0;
    baselineCenterNoseRatioRef.current = 0;
    baselineNoseToEyeRatioRef.current = 0.65;
    centerPoseSamplesRef.current = { yawSum: 0, pitchSum: 0, noseRatioSum: 0, eyeToNoseSum: 0, count: 0 };
    prevLandmarksRef.current = null;
    onReadyStateChangeRef.current?.(false, finalizeScan);
  }, [finalizeScan]);

    const captureAngleFrameToCanvasRef = useRef(captureAngleFrameToCanvas);
    captureAngleFrameToCanvasRef.current = captureAngleFrameToCanvas;
    const finalizeScanRef = useRef(finalizeScan);
    finalizeScanRef.current = finalizeScan;
    const resetScannerStateRef = useRef(resetScannerState);
    resetScannerStateRef.current = resetScannerState;
    const speakGuidanceRef = useRef(speakGuidance);
    speakGuidanceRef.current = speakGuidance;
    const stopHardwareRef = useRef(stopHardware);
    stopHardwareRef.current = stopHardware;

    useEffect(() => {
    unmountedRef.current = false;
    if (!active) {
      stopHardwareRef.current();
      return;
    }

    let cancelled = false;
    let activeAutoZoomGate: EnrollmentAutoZoomGate | null = null;
    resetScannerStateRef.current();

    const startEngineAndCamera = async () => {
      try {
        const initCopy = FACE_ID_120_UI_COPY[langRef.current] ?? FACE_ID_120_UI_COPY.th;
        setCameraReady(false);
        setModelStatus('loading');
        setCameraError(null);
        setModelProgressMsg(initCopy.checkingEdge);
        // Warm up the Shared Biometric Engine (@vladmandic/human faceres 1024-D) in parallel with camera access
        const humanWarmupPromise = warmupBiometricEngine();

        let storedPreferredCameraId: string | null = null;
        try {
          if (typeof window !== 'undefined') {
            storedPreferredCameraId = window.localStorage.getItem('drtech_preferred_camera_id');
          }
        } catch {
          storedPreferredCameraId = null;
        }
        const preferredDeviceId = await selectClinicalCameraDeviceId(storedPreferredCameraId);
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              deviceId: preferredDeviceId ? { exact: preferredDeviceId } : undefined,
              facingMode: preferredDeviceId ? undefined : 'user',
              width: { ideal: 1920 },
              height: { ideal: 1080 },
            },
            audio: false,
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              deviceId: preferredDeviceId ? { ideal: preferredDeviceId } : undefined,
              facingMode: 'user',
              width: { ideal: 1280 },
              height: { ideal: 720 },
            },
            audio: false,
          });
        }
        try {
          const openedDevId = stream.getVideoTracks()[0]?.getSettings?.()?.deviceId;
          if (openedDevId && !storedPreferredCameraId && typeof window !== 'undefined') {
            window.localStorage.setItem('drtech_preferred_camera_id', openedDevId);
          }
        } catch {
          // Ignore storage errors
        }
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        const video = videoRef.current;
        if (!video) {
          stream.getTracks().forEach((t) => t.stop());
          streamRef.current = null;
          return;
        }
        video.srcObject = stream;
        await video.play();
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          streamRef.current = null;
          return;
        }
        setCameraReady(true);

        const snapCanvas = snapshotCanvasRef.current || document.createElement('canvas');
        snapCanvas.width = 480;
        snapCanvas.height = 480;
        snapshotCanvasRef.current = snapCanvas;

        // Single Shared Deep Neural Face Engine + MediaPipe 478-pt Pose Ring
        const loadCopy = FACE_ID_120_UI_COPY[langRef.current] ?? FACE_ID_120_UI_COPY.th;
        setModelProgressMsg(loadCopy.loadingWasm);

        const [humanReady, landmarker] = await Promise.all([
          humanWarmupPromise,
          getCachedPrimaryFaceLandmarker().catch(() => null),
          initRustBiometricsWasm(),
        ]);
        if (cancelled) return;
        if (!humanReady) {
          throw new Error('Failed to load shared deep face biometric engine (@vladmandic/human)');
        }
        if (!landmarker) {
          throw new Error('Failed to initialize FaceLandmarker');
        }
        landmarkerRef.current = landmarker;
        roiLandmarkerRef.current = null;

        const readyLang = langRef.current;
        const readyCopy = FACE_ID_120_UI_COPY[readyLang] ?? FACE_ID_120_UI_COPY.th;
        setModelProgressMsg(readyCopy.readyWeb);
        setModelStatus('ready');
        setGuidanceText(
          readyLang === 'en'
            ? 'Position your face inside the frame'
            : readyLang === 'cn'
              ? '请将面部置于圆框内'
              : 'วางใบหน้าให้อยู่ในกรอบวงกลม',
        );
        setSubCueText(
          readyLang === 'en'
            ? 'Look straight into the camera to lock 3D depth'
            : readyLang === 'cn'
              ? '请正视摄像头以锁定 3D 面部深度'
              : 'มองตรงเข้ากล้องนิ่งๆ สักครู่ เพื่อล็อกโครงหน้า 3 มิติ',
        );
        lastGuidedTargetRef.current = 'center';
        speakGuidanceRef.current(
          readyLang === 'en'
            ? 'Position your face inside the circle and look straight at the camera.'
            : readyLang === 'cn'
              ? '请将面部置于圆框内并正视摄像头。'
              : 'วางใบหน้าให้อยู่ในกรอบวงกลม แล้วมองตรงเข้าหากล้องนิ่งๆ ครับ',
          { force: true, interrupt: true, speakLang: readyLang },
        );

        const workCanvas = workCanvasRef.current || document.createElement('canvas');
        workCanvas.width = 112;
        workCanvas.height = 112;
        workCanvasRef.current = workCanvas;
        // Pre-warm CPU readback context hint on workCanvas to eliminate GPU flush stalls on getImageData
        workCanvas.getContext('2d', { willReadFrequently: true });
        const detectCanvas = document.createElement('canvas');
        const detectCtx = detectCanvas.getContext('2d', { alpha: false });
        const poseCanvas = document.createElement('canvas');
        poseCanvas.width = 256;
        poseCanvas.height = 144;
        const poseCtx = poseCanvas.getContext('2d', { alpha: false });
        const neuralExtractCanvas = document.createElement('canvas');
        const wideFallbackCanvas = document.createElement('canvas');
        const irisLeftCanvas = document.createElement('canvas');
        const irisRightCanvas = document.createElement('canvas');
        const farSearchScanner = new EnrollmentFarRangeSearchScanner();
        const autoFocusController = new KioskCameraAutoFocusController();
        autoFocusController.configureForStream(stream, performance.now());
        // Lazily acquire PoseLandmarker in the background (0ms startup delay) so distant people
        // 3m-8m+ away are spotted by full-body silhouette and immediately targeted by 8.0x Auto-Zoom.
        let poseLandmarkerLocal: PoseLandmarker | null = null;
        void getCachedPoseLandmarker({ numPoses: 1 })
          .then((handle) => {
            if (!cancelled && handle?.instance) {
              poseLandmarkerLocal = handle.instance;
            }
          })
          .catch(() => {});
        let lastPoseProbeAt = 0;
        let lastPersonHeadHint: EnrollmentRawFaceBox | null = null;
        let lastPersonHintAt = 0;
        let neuralExtractInFlight = false;
        let lastExtractDispatchedAt = 0;
        let lastSharpnessAt = 0;
        let lastSharpnessVal = 68;
        let lastAngleSnapAt = 0;
        let lastTelemetryUiAt = 0;
        let lastHudUiAt = 0;
        let lastNoFaceUiSet = false;
        let lastRustRgbaAt = 0;
        let consecutiveRustScreenSpoof = 0;
        let lastRustScreenSpoof = false;
        let lastOpticalZoomCheckAt = 0;
        let cachedAperturePx = 0;
        let lastStageTransformCss = '';
        let lastDetectDurationMs = 24;
        const rustParallaxTracker = new RustParallax3DTracker(32);
        const rustRppgMonitor = new RustRppgHeartbeatMonitor();
        const enrollmentAutoZoom = new EnrollmentAutoZoomGate();
        activeAutoZoomGate = enrollmentAutoZoom;
        const lastOpticalZoomRef = { current: 1 };
        let lastVisualRafMs = 0;
        let lastDetectedFaceCount = 0;
        let lastAutoZoomReport: EnrollmentAutoZoomReport | null = null;
        let lastZoomHudCommitAt = 0;
        let lastZoomHudKey = '';
        let announcedAutoZoomSatisfied = false;
        let announcedSweepPhase = false;
        let lastRegRoiBox: { x: number; y: number; width: number; height: number } | null = null;
        let lastGuidanceCache = '';
        let lastSubCueCache = '';
        let lastWrongDirCache: string | null = null;

        const isEnrollmentReadyToFinalize = () => {
          const counts = bucketCountsRef.current;
          const coveredTurnedBuckets = (['left', 'right', 'up', 'down'] as const).filter(
            (k) => (counts[k] ?? 0) >= 1,
          ).length;
          return (
            ringTrackerRef.current.isComplete() &&
            (counts.center ?? 0) >= MIN_ENROLL_CENTER_NEURAL_SAMPLES &&
            samplesRef.current.length >= MIN_ENROLL_TOTAL_NEURAL_SAMPLES &&
            (coveredTurnedBuckets >= 3 || samplesRef.current.length >= 13)
          );
        };

        const recordAppleFaceSample = (sample: CapturedSample) => {
          if (cancelled || completedRef.current || unmountedRef.current) return false;
          if (samplesRef.current.length >= TOTAL_TICKS) return false;
          if (sample.bucket === 'center' && centerPoseSamplesRef.current.count < 12) {
            centerPoseSamplesRef.current.yawSum += sample.rawYawDeg ?? sample.yawDeg;
            centerPoseSamplesRef.current.pitchSum += sample.rawPitchDeg ?? sample.pitchDeg;
            if (typeof sample.noseBoxRatio === 'number') {
              centerPoseSamplesRef.current.noseRatioSum += sample.noseBoxRatio;
              centerPoseSamplesRef.current.eyeToNoseSum += sample.noseBoxRatio;
            }
            centerPoseSamplesRef.current.count += 1;
            const c = centerPoseSamplesRef.current.count;
            baselineCenterYawRef.current = centerPoseSamplesRef.current.yawSum / c;
            baselineCenterPitchRef.current = centerPoseSamplesRef.current.pitchSum / c;
            baselineCenterNoseRatioRef.current = centerPoseSamplesRef.current.noseRatioSum / c;
            baselineNoseToEyeRatioRef.current = centerPoseSamplesRef.current.eyeToNoseSum / c;
          }
          samplesRef.current.push(sample);
          bucketCountsRef.current = {
            ...bucketCountsRef.current,
            [sample.bucket]: (bucketCountsRef.current[sample.bucket] ?? 0) + 1,
          };
          setBucketCounts({ ...bucketCountsRef.current });
          setNeuralSamplesCount(samplesRef.current.length);
          if (isEnrollmentReadyToFinalize()) {
            readyNotifiedRef.current = true;
            void finalizeScanRef.current();
          }
          return true;
        };

        let lastDetectWallMs = 0;
        const tickLoop = () => {
          if (cancelled || completedRef.current) {
            enrollmentAutoZoom.dispose();
            return;
          }
          const vid = videoRef.current;
          const lm = landmarkerRef.current;
          if (!vid || !lm || vid.readyState < 2 || vid.videoWidth === 0 || vid.videoHeight === 0) {
            rafRef.current = requestAnimationFrame(tickLoop);
            return;
          }

          const now = performance.now();
          const visualDtMs =
            lastVisualRafMs > 0 ? Math.min(100, Math.max(4, now - lastVisualRafMs)) : 16.67;
          lastVisualRafMs = now;

          // Expire stale Pose-derived distant-person hint after 1.4s without confirmation
          if (lastPersonHeadHint && now - lastPersonHintAt > 1400) {
            lastPersonHeadHint = null;
          }

          // 60FPS Extreme Auto-Zoom Stage Controller (zooms smoothly up to 8.0x + full hardware optical
          // zoom onto ANY detected face or distant person, locking video + 478-pt 3D mesh together)
          lastAutoZoomReport = enrollmentAutoZoom.step({
            hasFace: Boolean(lastRegRoiBox),
            faceBox: lastRegRoiBox,
            personHeadHint: lastRegRoiBox ? null : lastPersonHeadHint,
            faceCount: lastDetectedFaceCount,
            spoofDetected: lastRustScreenSpoof,
            sharpness: lastSharpnessAt > 0 ? lastSharpnessVal : null,
            dtMs: visualDtMs,
            targetFaceH: ENROLLMENT_TARGET_FACE_H,
            maxZoom: ENROLLMENT_MAX_ZOOM,
          });
          const stageEl = autoZoomStageRef.current;
          if (stageEl) {
            if (cachedAperturePx <= 0) {
              cachedAperturePx = stageEl.clientWidth || 236;
            }
            const xf = computeCircularStageAutoZoomTransform({
              videoW: vid.videoWidth,
              videoH: vid.videoHeight,
              apertureSizePx: cachedAperturePx,
              zoom: lastAutoZoomReport.zoomState.zoom,
              panCx: lastAutoZoomReport.zoomState.panCx,
              panCy: lastAutoZoomReport.zoomState.panCy,
              mirrored: true,
            });
            if (xf.cssTransform !== lastStageTransformCss) {
              lastStageTransformCss = xf.cssTransform;
              stageEl.style.transform = xf.cssTransform;
            }
          }
          if (lastAutoZoomReport.zoomState.isZoomActive && now - lastOpticalZoomCheckAt >= 450) {
            lastOpticalZoomCheckAt = now;
            tryApplyHardwareOpticalZoom(
              streamRef.current,
              lastAutoZoomReport.zoomState.zoom,
              lastOpticalZoomRef,
            );
            const focusTarget = lastRegRoiBox ?? lastPersonHeadHint;
            if (focusTarget) {
              autoFocusController.updateForTrackedFace({
                stream: streamRef.current,
                rawFaceCx: focusTarget.x + focusTarget.width * 0.5,
                rawFaceCy: focusTarget.y + focusTarget.height * 0.5,
                desiredZoom: lastAutoZoomReport.zoomState.zoom,
                sharpness: lastSharpnessAt > 0 ? lastSharpnessVal : 20,
                nowMs: now,
              });
            }
          }
          const nextLockPct = Math.round(lastAutoZoomReport.lockProgress01 * 100);
          const nextZoomHudKey = `${lastAutoZoomReport.phase}:${lastAutoZoomReport.displayZoom.toFixed(1)}:${Math.round(nextLockPct / 4)}:${lastAutoZoomReport.reasonCode}`;
          if (
            nextZoomHudKey !== lastZoomHudKey &&
            (now - lastZoomHudCommitAt >= 120 ||
              lastAutoZoomReport.phase === 'SATISFIED_SCANNING' ||
              lastAutoZoomReport.phase === 'SEARCHING')
          ) {
            lastZoomHudKey = nextZoomHudKey;
            lastZoomHudCommitAt = now;
            setAutoZoomHud({
              phase: lastAutoZoomReport.phase,
              zoom: lastAutoZoomReport.displayZoom,
              lockPct: nextLockPct,
              reasonCode: lastAutoZoomReport.reasonCode,
            });
          }

          // Adaptive budgeted landmark detection (~14Hz max on fast GPUs, auto-backs off on slower CPUs
          // based on measured inference latency so the browser ALWAYS keeps >=40% main-thread headroom).
          const adaptiveDetectGapMs = Math.max(
            66,
            Math.min(200, Math.round(lastDetectDurationMs * 1.6)),
          );
          if (
            now - lastDetectWallMs < adaptiveDetectGapMs ||
            (vid.currentTime === lastVideoTimeRef.current && now - lastDetectWallMs < 140)
          ) {
            rafRef.current = requestAnimationFrame(tickLoop);
            return;
          }
          lastVideoTimeRef.current = vid.currentTime;
          lastDetectWallMs = now;

          // 3-Stage Extreme-Range Sensor Detection:
          // Stage 1: Zoomed raw sensor ROI (when locked) or 288px full-frame.
          // Stage 2 (only on miss): PoseLandmarker full-body person finder -> crops head ROI directly!
          // Stage 3 (only on miss): 8-tile 2.0x-4.6x full-sensor telephoto pyramid so tiny distant faces lock fast!
          const rawW = vid.videoWidth || 1280;
          const rawH = vid.videoHeight || 720;
          const activeDetectRoi: EnrollmentRoiRect | null = lastAutoZoomReport?.detectionRoi ?? null;
          const drawRoiToDetectCanvas = (
            roi: EnrollmentRoiRect | null,
            maxLongSide: number,
          ): void => {
            if (!detectCtx) return;
            const sW = roi ? Math.max(32, Math.round(roi.w * rawW)) : rawW;
            const sH = roi ? Math.max(32, Math.round(roi.h * rawH)) : rawH;
            const ls = Math.max(sW, sH);
            const sc = ls > maxLongSide ? maxLongSide / ls : 1;
            const dW = Math.max(120, Math.round(sW * sc));
            const dH = Math.max(90, Math.round(sH * sc));
            if (detectCanvas.width !== dW || detectCanvas.height !== dH) {
              detectCanvas.width = dW;
              detectCanvas.height = dH;
            }
            if (roi) {
              detectCtx.drawImage(
                vid,
                roi.x * rawW,
                roi.y * rawH,
                roi.w * rawW,
                roi.h * rawH,
                0,
                0,
                dW,
                dH,
              );
            } else {
              detectCtx.drawImage(vid, 0, 0, dW, dH);
            }
          };

          const dCtx = detectCtx;
          let usedRoi: EnrollmentRoiRect | null = null;
          let matchedFarTileIdx: number | null = null;
          const roiTargetPx =
            activeDetectRoi && (lastAutoZoomReport?.zoomState.zoom ?? 1) >= 2.0 ? 320 : 288;
          if (dCtx) {
            drawRoiToDetectCanvas(activeDetectRoi, roiTargetPx);
            usedRoi = activeDetectRoi;
          }

          const detectTs = getNextMonotonicVideoDetectTs(now);
          const tDetectStart = performance.now();
          let result;
          try {
            result = lm.detectForVideo(dCtx ? detectCanvas : vid, detectTs);
            // If zoomed ROI momentarily lost the face (sudden step/exit), re-acquire full-frame immediately
            if (usedRoi && (!result?.faceLandmarks || result.faceLandmarks.length === 0) && dCtx) {
              drawRoiToDetectCanvas(null, 288);
              result = lm.detectForVideo(detectCanvas, getNextMonotonicVideoDetectTs(performance.now()));
              usedRoi = null;
            }

            // Stage 2: Distant Person-Finder via PoseLandmarker (spots standing/seated person 3m-8m+ away!)
            if ((!result?.faceLandmarks || result.faceLandmarks.length === 0) && dCtx) {
              if (poseLandmarkerLocal && poseCtx && now - lastPoseProbeAt >= 300) {
                lastPoseProbeAt = now;
                try {
                  poseCtx.drawImage(vid, 0, 0, poseCanvas.width, poseCanvas.height);
                  const poseRes = poseLandmarkerLocal.detectForVideo(
                    poseCanvas,
                    getNextMonotonicPoseDetectTs(performance.now()),
                  );
                  const headBox = extractPersonHeadBoxFromPose(poseRes?.landmarks?.[0]);
                  if (headBox) {
                    lastPersonHeadHint = headBox;
                    lastPersonHintAt = now;
                    const padW = Math.max(0.16, Math.min(0.65, headBox.width * 2.8));
                    const padH = Math.max(0.18, Math.min(0.65, headBox.height * 2.5));
                    const headRoi: EnrollmentRoiRect = {
                      x: Math.max(0, Math.min(1 - padW, headBox.x + headBox.width * 0.5 - padW * 0.5)),
                      y: Math.max(0, Math.min(1 - padH, headBox.y + headBox.height * 0.5 - padH * 0.5)),
                      w: padW,
                      h: padH,
                    };
                    drawRoiToDetectCanvas(headRoi, 320);
                    const headRes = lm.detectForVideo(
                      detectCanvas,
                      getNextMonotonicVideoDetectTs(performance.now()),
                    );
                    if (headRes?.faceLandmarks && headRes.faceLandmarks.length > 0) {
                      result = headRes;
                      usedRoi = headRoi;
                    }
                  }
                } catch {
                  // Non-fatal: continue smoothly to telephoto pyramid tile sweep
                }
              }

              // Stage 3: 8-Tile Multi-Scale Digital Telephoto Pyramid (2.0x -> 4.6x raw sensor crop)
              if (!result?.faceLandmarks || result.faceLandmarks.length === 0) {
                const { tile, tileIndex } = farSearchScanner.nextSearchTileOnMiss();
                drawRoiToDetectCanvas(tile, 320);
                const tileRes = lm.detectForVideo(
                  detectCanvas,
                  getNextMonotonicVideoDetectTs(performance.now()),
                );
                if (tileRes?.faceLandmarks && tileRes.faceLandmarks.length > 0) {
                  result = tileRes;
                  usedRoi = tile;
                  matchedFarTileIdx = tileIndex;
                }
              }
            }
          } catch {
            rafRef.current = requestAnimationFrame(tickLoop);
            return;
          } finally {
            const elapsed = performance.now() - tDetectStart;
            lastDetectDurationMs = lastDetectDurationMs * 0.6 + elapsed * 0.4;
          }

          const rawFaces = (result?.faceLandmarks ?? []).map((face) =>
            mapEnrollmentRoiLandmarksToFull(face, usedRoi),
          );
          const rawBlendshapes = result?.faceBlendshapes?.[0]?.categories ?? null;
          const rawMatrix4x4 = result?.facialTransformationMatrixes?.[0]?.data ?? null;
          const selection = selectPrimaryFace(rawFaces);
          lastDetectedFaceCount =
            rawFaces.length > 1 ? Math.max(1, selection.effectiveFaceCount) : rawFaces.length;
          const activeLang = langRef.current;
          const activeCopy = FACE_ID_120_UI_COPY[activeLang] ?? FACE_ID_120_UI_COPY.th;

          // Clear live 3D TrueDepth mesh canvas when no face is visible (deduplicated React updates)
          const meshCanvas = meshCanvasRef.current;
          if (!selection.primaryFace && rawFaces.length === 0) {
            if (meshCanvas) {
              const mCtx = meshCanvas.getContext('2d');
              mCtx?.clearRect(0, 0, meshCanvas.width, meshCanvas.height);
            }
            lastRegRoiBox = null;
            lastDetectedFaceCount = 0;
            prevLandmarksRef.current = null;
            if (lastPersonHeadHint) {
              // Distant person spotted by PoseLandmarker: display live auto-zoom tracking guidance
              lastNoFaceUiSet = false;
              const zoomStr = `${(lastAutoZoomReport?.displayZoom ?? 1).toFixed(1)}x`;
              const farPersonTitle =
                activeLang === 'en'
                  ? `Distant Person Detected — Max Auto-Zoom (${zoomStr})`
                  : activeLang === 'cn'
                    ? `检测到远处人员 — 正在最大倍率自动变焦 (${zoomStr})`
                    : `พบผู้ใช้งานระยะไกล กำลังซูมเข้าหาใบหน้า (${zoomStr})`;
              const farPersonSub =
                activeLang === 'en'
                  ? 'Stand steady facing the camera while Auto-Zoom locks onto your face...'
                  : activeLang === 'cn'
                    ? '请面向镜头站稳，系统正在全力变焦锁定人脸...'
                    : 'กรุณายืนนิ่งๆ มองมาที่กล้อง ระบบกำลังซูมสุดความสามารถเพื่อจับใบหน้า...';
              if (lastGuidanceCache !== farPersonTitle) {
                lastGuidanceCache = farPersonTitle;
                setGuidanceText(farPersonTitle);
              }
              if (lastSubCueCache !== farPersonSub) {
                lastSubCueCache = farPersonSub;
                setSubCueText(farPersonSub);
              }
              rafRef.current = requestAnimationFrame(tickLoop);
              return;
            }
            if (!lastNoFaceUiSet) {
              lastNoFaceUiSet = true;
              setLivePose((p) => (p.faceDetected ? { ...p, faceDetected: false } : p));
              setPointerClockDeg(null);
              setActiveSectorIndex(null);
              setFlatSpoofWarning(false);
              if (lastGuidanceCache !== activeCopy.placeFaceCircle) {
                lastGuidanceCache = activeCopy.placeFaceCircle;
                setGuidanceText(activeCopy.placeFaceCircle);
              }
              if (lastSubCueCache !== activeCopy.noFaceDetectedSub) {
                lastSubCueCache = activeCopy.noFaceDetectedSub;
                setSubCueText(activeCopy.noFaceDetectedSub);
              }
            }
            rafRef.current = requestAnimationFrame(tickLoop);
            return;
          }
          lastNoFaceUiSet = false;
          lastPersonHeadHint = null;
          farSearchScanner.markFaceFound(matchedFarTileIdx);

          if (selection.primaryBox && selection.primaryCenter) {
            lastRegRoiBox = {
              x: Math.max(0, selection.primaryCenter.x - selection.primaryBox.width / 2),
              y: Math.max(0, selection.primaryCenter.y - selection.primaryBox.height / 2),
              width: selection.primaryBox.width,
              height: selection.primaryBox.height,
            };
          }
          const landmarks3D = selection.primaryFace ?? rawFaces[0];
          const liveness = evaluateLivenessAndPose(
            landmarks3D,
            prevLandmarksRef.current,
            1,
            false,
          );
          prevLandmarksRef.current = [...landmarks3D];

          const aspectRatio =
            vid.videoWidth > 0 && vid.videoHeight > 0 ? vid.videoWidth / vid.videoHeight : 1;
          const depthReport = analyzeWebcamTrueDepth3D(landmarks3D, aspectRatio, rawMatrix4x4);
          const attnReport = evaluateFaceIdAttention(landmarks3D, rawBlendshapes);
          if (now - lastRustRgbaAt >= 700) {
            lastRustRgbaAt = now;
            const rgbaRep = analyzeLiveVideoFaceAntiSpoofWasm(vid, landmarks3D);
            if (rgbaRep?.screenSpoofSuspected) {
              consecutiveRustScreenSpoof += 1;
            } else {
              consecutiveRustScreenSpoof = 0;
            }
            lastRustScreenSpoof = consecutiveRustScreenSpoof >= 2;
            if (rgbaRep && !rgbaRep.screenSpoofSuspected) {
              rustRppgMonitor.pushSample(rgbaRep.rppgGreenSignal, now);
            }
          }

          // Render translucent Apple TrueDepth 3D mesh & depth-dot topology cleanly (reuse cached aperture size)
          if (meshCanvas) {
            const cw = cachedAperturePx || meshCanvas.clientWidth || 236;
            const ch = cw;
            const dpr = 1;
            const tw = Math.round(cw * dpr);
            const th = Math.round(ch * dpr);
            if (meshCanvas.width !== tw || meshCanvas.height !== th) {
              meshCanvas.width = tw;
              meshCanvas.height = th;
            }
            const mCtx = meshCanvas.getContext('2d');
            if (mCtx) {
              mCtx.save();
              mCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
              mCtx.clearRect(0, 0, cw, ch);
              drawAppleTrueDepthMeshOverlay({
                ctx: mCtx,
                width: cw,
                height: ch,
                landmarks3D,
                mirrored: true,
                videoWidth: vid.videoWidth,
                videoHeight: vid.videoHeight,
                tone: depthReport.flatPlaneSuspected
                  ? 'spoof'
                  : ringTrackerRef.current.isComplete()
                    ? 'verified'
                    : !attnReport.eyesOpen
                      ? 'attention'
                      : 'scanning',
                nowMs: now,
                showContourLines: true,
              });
              mCtx.restore();
            }
          }

          const normBox: PoseBoundingBoxHint | null = lastRegRoiBox;
          const normPose = computeNormalizedMirroredHeadPoseDeg(landmarks3D, aspectRatio, normBox);
          const faceCx = selection.primaryCenter?.x ?? landmarks3D[1].x;
          const faceCy = selection.primaryCenter?.y ?? landmarks3D[1].y;
          const inCircleGuide = lastAutoZoomReport
            ? lastAutoZoomReport.inZoomedCircleGuide
            : Math.hypot(faceCx - 0.5, faceCy - 0.48) <= 0.38;

          // Lock natural center baseline during initial FRAMING lock
          if (
            ringTrackerRef.current.getCenterFramesCount() < 8 &&
            inCircleGuide &&
            Math.abs(normPose.normYawRatio) <= 0.16 &&
            Math.abs(normPose.pitchDeg) <= 18
          ) {
            const c = centerPoseSamplesRef.current;
            const n = c.count + 1;
            baselineCenterYawRef.current = (c.yawSum + normPose.yawDeg) / n;
            baselineCenterPitchRef.current = (c.pitchSum + normPose.pitchDeg) / n;
            baselineNoseToEyeRatioRef.current = (c.eyeToNoseSum + normPose.eyeToNoseRatio) / n;
            baselineCenterNoseRatioRef.current = (c.eyeToNoseSum + normPose.eyeToNoseRatio) / n;
          }

          const yawDeg = Math.max(
            -55,
            Math.min(55, Number((normPose.yawDeg - baselineCenterYawRef.current).toFixed(1))),
          );
          const pitchDeg = Math.max(
            -50,
            Math.min(50, Number((normPose.pitchDeg - baselineCenterPitchRef.current).toFixed(1))),
          );
          const rollDeg = normPose.rollDeg;

          // Measure sharpness lazily before scan lock (throttle to 650ms; once scanning, snapBundle updates sharpness)
          if (
            lastSharpnessAt === 0 ||
            (!lastAutoZoomReport?.canStartScan && now - lastSharpnessAt >= 650)
          ) {
            const crop = alignFaceTo112(vid, landmarks3D, workCanvas);
            if (crop) {
              const quality = evaluateFrameQuality(
                crop,
                { yawDeg, pitchDeg, rollDeg },
                52,
                52,
              );
              lastSharpnessVal = Math.max(0.5, Number(quality.sharpness.toFixed(2)));
              lastSharpnessAt = now;
            }
          }
          const currentSharpness = lastSharpnessVal;

          const rustParallax = rustParallaxTracker.pushFrame(
            landmarks3D,
            yawDeg,
            pitchDeg,
            aspectRatio,
          );
          const rustSpoofTriggered = Boolean(
            depthReport.flatPlaneSuspected ||
              (rustParallax?.flatHomographySuspected && depthReport.depthScore01 < 0.35) ||
              lastRustScreenSpoof,
          );

          if (now - lastTelemetryUiAt >= 350) {
            lastTelemetryUiAt = now;
            setLivePose((prev) =>
              prev.faceDetected ? prev : { ...prev, faceDetected: true },
            );
            setTrueDepthReport((prev) =>
              prev &&
              prev.is3DSurfaceVerified === depthReport.is3DSurfaceVerified &&
              prev.flatPlaneSuspected === depthReport.flatPlaneSuspected &&
              Math.abs(prev.estimatedReliefMm - depthReport.estimatedReliefMm) < 1.0
                ? prev
                : depthReport,
            );
            setAttentionReport((prev) =>
              prev && prev.attentionVerified === attnReport.attentionVerified
                ? prev
                : attnReport,
            );
            setFlatSpoofWarning((prev) => (prev === rustSpoofTriggered ? prev : rustSpoofTriggered));
          }

          const displayBucket = classifyDisplayBucket(yawDeg, pitchDeg);

          // Save crispest auto-zoomed frontal snapshot while looking straight (only after Auto-Zoom lock satisfies)
          if (
            (!lastAutoZoomReport || lastAutoZoomReport.canStartScan) &&
            (!hasSnapshotFrameRef.current ||
              (displayBucket === 'center' &&
                Math.abs(yawDeg) <= 8 &&
                Math.abs(pitchDeg) <= 9 &&
                currentSharpness > bestFrontalScoreRef.current))
          ) {
            bestFrontalScoreRef.current = displayBucket === 'center' ? currentSharpness : 0;
            const sctx = snapCanvas.getContext('2d');
            if (sctx && vid.videoWidth > 0 && vid.videoHeight > 0) {
              const vw = vid.videoWidth;
              const vh = vid.videoHeight;
              let side = Math.min(vw, vh);
              let sx = Math.max(0, (vw - side) / 2);
              let sy = Math.max(0, (vh - side) / 2);
              if (lastRegRoiBox && lastRegRoiBox.width > 0.04 && lastRegRoiBox.height > 0.04) {
                const cxPx = (lastRegRoiBox.x + lastRegRoiBox.width * 0.5) * vw;
                const cyPx = (lastRegRoiBox.y + lastRegRoiBox.height * 0.48) * vh;
                const boxSidePx = Math.max(lastRegRoiBox.width * vw, lastRegRoiBox.height * vh) * 1.65;
                side = Math.max(120, Math.min(vw, vh, boxSidePx));
                sx = Math.max(0, Math.min(vw - side, cxPx - side * 0.5));
                sy = Math.max(0, Math.min(vh - side, cyPx - side * 0.5));
              }
              sctx.save();
              sctx.translate(480, 0);
              sctx.scale(-1, 1);
              sctx.drawImage(vid, sx, sy, side, side, 0, 0, 480, 480);
              sctx.restore();
              hasSnapshotFrameRef.current = true;
            }
          }

          // Block flat 2D photo, tilted-screen homography, and LCD/OLED Moire attacks (Rust WASM)
          if (rustSpoofTriggered) {
            const spoofMsg =
              activeLang === 'en'
                ? 'Flat 2D image suspected — please use a real live face'
                : activeLang === 'cn'
                  ? '检测到平面图像 — 请使用真实人脸进行 3D 扫描'
                  : 'ตรวจพบภาพแบน 2 มิติ — กรุณาใช้ใบหน้าจริงหน้ากล้อง';
            if (lastWrongDirCache !== spoofMsg) {
              lastWrongDirCache = spoofMsg;
              setWrongDirCue(spoofMsg);
            }
            rafRef.current = requestAnimationFrame(tickLoop);
            return;
          }

          // Auto-Zoom Satisfaction Gate:
          // Keep auto-zooming & refining focus UNTIL the program is satisfied with magnified face scale,
          // aperture centering, zoom stability, and sharpness — ONLY THEN launch the powerful 360-deg scan!
          if (lastAutoZoomReport && !lastAutoZoomReport.canStartScan) {
            const lockPct = Math.round(lastAutoZoomReport.lockProgress01 * 100);
            const zoomLabel = `${lastAutoZoomReport.displayZoom.toFixed(1)}x`;
            let zoomGuidance = '';
            let zoomSubCue = '';
            if (lastAutoZoomReport.reasonCode === 'MULTI_FACE') {
              zoomGuidance =
                activeLang === 'en'
                  ? 'Multiple faces detected — keep one person in frame'
                  : activeLang === 'cn'
                    ? '检测到多张人脸 — 请仅由一位受检者面向镜头'
                    : 'พบมากกว่า 1 คนในกรอบ — กรุณาให้ผู้ลงทะเบียนอยู่หน้ากล้องคนเดียว';
              zoomSubCue =
                activeLang === 'en'
                  ? 'Auto-Zoom is waiting for a single clear face before scanning'
                  : activeLang === 'cn'
                    ? '自动变焦正在等待单人清晰入框后再启动扫描'
                    : 'ระบบซูมอัตโนมัติกำลังรอให้เหลือใบหน้าผู้ลงทะเบียนคนเดียวก่อนเริ่มสแกน';
            } else if (lastAutoZoomReport.reasonCode === 'BLURRY') {
              zoomGuidance =
                activeLang === 'en'
                  ? `Refining Focus & Lighting (${zoomLabel})`
                  : activeLang === 'cn'
                    ? `正在优化清晰度与光线 (${zoomLabel})`
                    : `กำลังปรับความคมชัดของใบหน้า (${zoomLabel})`;
              zoomSubCue =
                activeLang === 'en'
                  ? `Hold steady in clear lighting — starting scan automatically (${lockPct}%)`
                  : activeLang === 'cn'
                    ? `请保持静止并面向光源，即将自动开始扫描 (${lockPct}%)`
                    : `มองตรงนิ่งๆ ในที่แสงพอเหมาะ ระบบจะเริ่มสแกนอัตโนมัติในสักครู่ (${lockPct}%)`;
            } else if (lastAutoZoomReport.phase === 'LOCKING') {
              zoomGuidance =
                activeLang === 'en'
                  ? `Auto-Zoom Locking Sharp Focus (${lockPct}%)`
                  : activeLang === 'cn'
                    ? `自动变焦锁定清晰度中 (${lockPct}%)`
                    : `ซูมระยะชัดเข้าที่แล้ว กำลังล็อกก่อนเริ่มสแกน (${lockPct}%)`;
              zoomSubCue =
                activeLang === 'en'
                  ? `Hold still for a split second • Zoom ${zoomLabel} • Starting 3D scan...`
                  : activeLang === 'cn'
                    ? `请保持静止片刻 • 变焦 ${zoomLabel} • 即将开始 3D 扫描...`
                    : `กรุณามองตรงนิ่งๆ สักครู่ • ซูม ${zoomLabel} • กำลังเริ่มสแกน 3 มิติ...`;
            } else {
              zoomGuidance =
                activeLang === 'en'
                  ? `Auto-Zooming to Optimal Face Frame (${zoomLabel})`
                  : activeLang === 'cn'
                    ? `正在自动变焦调整最佳人像距离 (${zoomLabel})`
                    : `กำลังซูมอัตโนมัติปรับระยะใบหน้าให้คมชัด (${zoomLabel})`;
              zoomSubCue =
                activeLang === 'en'
                  ? `Hold steady while Auto-Zoom frames your face (${lockPct}%)`
                  : activeLang === 'cn'
                    ? `请正视镜头，系统自动变焦满意后将立即开始强力扫描 (${lockPct}%)`
                    : `มองตรงนิ่งๆ ระบบจะซูมจนได้ระยะที่คมชัดที่สุดแล้วเริ่มสแกนอัตโนมัติ (${lockPct}%)`;
            }
            if (lastWrongDirCache !== null) {
              lastWrongDirCache = null;
              setWrongDirCue(null);
            }
            if (lastGuidanceCache !== zoomGuidance) {
              lastGuidanceCache = zoomGuidance;
              setGuidanceText(zoomGuidance);
            }
            if (lastSubCueCache !== zoomSubCue) {
              lastSubCueCache = zoomSubCue;
              setSubCueText(zoomSubCue);
            }
            rafRef.current = requestAnimationFrame(tickLoop);
            return;
          }

          if (lastAutoZoomReport?.canStartScan && !announcedAutoZoomSatisfied) {
            announcedAutoZoomSatisfied = true;
            playAppleFaceIdSectorTick(0, voiceEnabledRef.current);
          }

          const centerNeuralCount = bucketCountsRef.current.center ?? 0;
          const isHoldingForFrontalAnchor =
            !announcedSweepPhase && centerNeuralCount < MIN_ENROLL_CENTER_NEURAL_SAMPLES;
          // Hold ring tracker in FRAMING until >= 5 genuine frontal 1024-D neural samples are captured
          // so every newly registered patient has a rock-solid frontal centroid, 5 frontal exemplars,
          // and uncorrupted frontal Gate-2 patch + craniofacial signature before starting the 360° roll.
          const sweep = isHoldingForFrontalAnchor
            ? {
                phase: 'FRAMING' as const,
                pointerClockDeg: null,
                activeSectorIndex: null,
                newlyLitSector: false,
                canonicalBucket:
                  inCircleGuide && Math.abs(yawDeg) <= 10 && Math.abs(pitchDeg) <= 11
                    ? ('center' as const)
                    : null,
                sectorsLit: ringTrackerRef.current.getSectorsSnapshot(),
                completedSectorsCount: ringTrackerRef.current.getCompletedSectorsCount(),
                centerFramesCount: centerNeuralCount,
                overallProgress01: Number(
                  Math.min(0.15, (centerNeuralCount / MIN_ENROLL_CENTER_NEURAL_SAMPLES) * 0.15).toFixed(3),
                ),
                equivalentFrames120: Math.min(
                  18,
                  Math.round((centerNeuralCount / MIN_ENROLL_CENTER_NEURAL_SAMPLES) * 18),
                ),
                nextGuidanceBucket: 'center' as const,
                directionPrompt:
                  activeLang === 'en'
                    ? `Look straight into the camera (${centerNeuralCount}/${MIN_ENROLL_CENTER_NEURAL_SAMPLES} frontal vectors)`
                    : activeLang === 'cn'
                      ? `请正视摄像头锁定正面特征 (${centerNeuralCount}/${MIN_ENROLL_CENTER_NEURAL_SAMPLES})`
                      : `มองตรงเข้ากล้องนิ่งๆ เพื่อล็อกโครงหน้า (${centerNeuralCount}/${MIN_ENROLL_CENTER_NEURAL_SAMPLES})`,
              }
            : ringTrackerRef.current.step({
                deltaYawDeg: yawDeg,
                deltaPitchDeg: pitchDeg,
                inCircleGuide,
                lang: activeLang,
              });

          if (sweep.newlyLitSector) {
            setSectorsLit(sweep.sectorsLit);
            playAppleFaceIdSectorTick(sweep.activeSectorIndex ?? 0, voiceEnabledRef.current);
          }

          if (now - lastHudUiAt >= 90 || sweep.newlyLitSector) {
            lastHudUiAt = now;
            setAppleSweepPhase((prev) => (prev === sweep.phase ? prev : sweep.phase));
            setPointerClockDeg((prev) => (prev === sweep.pointerClockDeg ? prev : sweep.pointerClockDeg));
            setActiveSectorIndex((prev) =>
              prev === sweep.activeSectorIndex ? prev : sweep.activeSectorIndex,
            );
            setCapturedCount((prev) =>
              prev === sweep.equivalentFrames120 ? prev : sweep.equivalentFrames120,
            );
            setTargetBucketHint((prev) =>
              prev === sweep.nextGuidanceBucket ? prev : sweep.nextGuidanceBucket,
            );
          }

          // Announce transition into Apple 360-degree head-roll phase once frontal anchor locks
          if (sweep.phase === 'CIRCLE_SWEEP' && !announcedSweepPhase) {
            announcedSweepPhase = true;
            const rollVoice =
              activeLang === 'en'
                ? 'Great! Now move your head slowly in a circle to complete the green ring.'
                : activeLang === 'cn'
                  ? '3D 深度已锁定，请缓慢转动头部画圈，点亮全部绿色光环。'
                  : 'ล็อกโครงหน้าสามมิติแล้ว ค่อยๆ หมุนศีรษะเป็นวงกลมช้าๆ ให้ขีดสีเขียวขึ้นครบวงครับ';
            speakGuidanceRef.current(rollVoice, { force: true, interrupt: true, speakLang: activeLang });
          }

          // If 360-degree ring finished before MIN_ENROLL_CENTER_NEURAL_SAMPLES or total samples,
          // keep accepting crisp frontal/current frames until quota completes.
          const needsMoreCenterAfterRing =
            sweep.phase === 'COMPLETE' &&
            (bucketCountsRef.current.center ?? 0) < MIN_ENROLL_CENTER_NEURAL_SAMPLES;
          const captureBucket: Bucket5Key | null = needsMoreCenterAfterRing
            ? inCircleGuide && Math.abs(yawDeg) <= 11 && Math.abs(pitchDeg) <= 11
              ? 'center'
              : null
            : sweep.canonicalBucket ??
              (sweep.phase === 'COMPLETE' && inCircleGuide ? displayBucket : null);
          const meanEar = (liveness.earLeft + liveness.earRight) * 0.5;
          const minOpenEar = captureBucket === 'down' ? 0.08 : 0.11;

          // Capture distinct peak-pose thumbnail per canonical angle as the user rolls around 360°
          if (captureBucket && meanEar >= minOpenEar) {
            const peakScore = computePeakAngleScoreForStep(captureBucket, yawDeg, pitchDeg);
            const prevBest = bestAngleScoresRef.current[captureBucket];
            const needsInitialOrPeak =
              !angleCanvasesRef.current[captureBucket] ||
              (peakScore > prevBest && (now - lastAngleSnapAt >= 260 || peakScore > prevBest + 3));
            if (needsInitialOrPeak) {
              captureAngleFrameToCanvasRef.current(vid, captureBucket, peakScore, normBox);
              lastAngleSnapAt = now;
            }
          }

          // Extract real 1024-D Deep FaceRes + 3D Craniofacial (+ Ocular Iris on frontal center frames).
          // Accelerate extraction on under-sampled turned angles (left/right/up/down < 2) so every
          // 360-deg head roll captures genuine multi-angle 1024-D vectors for ALL 5 directions.
          const currentBucketCount = captureBucket ? (bucketCountsRef.current[captureBucket] ?? 0) : 0;
          const extractIntervalMs =
            captureBucket && captureBucket !== 'center' && currentBucketCount < 2
              ? 90
              : captureBucket === 'center' && centerNeuralCount < MIN_ENROLL_CENTER_NEURAL_SAMPLES
                ? 200
                : 300;
          if (
            captureBucket &&
            meanEar >= minOpenEar &&
            !neuralExtractInFlight &&
            now - lastExtractDispatchedAt >= extractIntervalMs
          ) {
            const snapBundle = captureCanonicalFaceSnapshotWithMetrics(
              vid,
              lastRegRoiBox,
              neuralExtractCanvas,
              landmarks3D,
            );
            if (snapBundle && snapBundle.sharpness >= 1.1) {
              neuralExtractInFlight = true;
              lastExtractDispatchedAt = now;
              const dispatchedBucket = captureBucket;
              const snapYaw = yawDeg;
              const snapPitch = pitchDeg;
              const snapRawYaw = normPose.yawDeg;
              const snapRawPitch = normPose.pitchDeg;
              const snapEyeToNoseRatio = normPose.eyeToNoseRatio;
              const snapSharpness = Math.max(1, Math.round(snapBundle.sharpness || currentSharpness));
              lastSharpnessVal = snapSharpness;
              const rawSnapGeom = extractGeometricAnthropometricRatios(landmarks3D);
              const snapPatch384 = snapBundle.patch384;
              const snapAspect = (vid.videoWidth || 1280) / (vid.videoHeight || 720);
              const snapRatios12 =
                computeDistanceInvariantCraniofacialRatios12(
                  landmarks3D,
                  snapAspect,
                  snapBundle.faceHeightRatio ?? 0.25,
                ) ?? computeCraniofacialRatios12(landmarks3D, snapAspect);
              // Retain a copy of the sharpest frontal 224x224 canonical crop for Rust WASM v10.0
              // multi-distance ('far' + 'close' + 'mid') exemplar augmentation during finalization.
              if (
                dispatchedBucket === 'center' &&
                Math.abs(snapYaw) <= 10 &&
                Math.abs(snapPitch) <= 11 &&
                (bestFrontalCanonicalCanvasRef.current === null ||
                  snapSharpness > bestFrontalCanonicalSharpnessRef.current)
              ) {
                const cloneCvs =
                  bestFrontalCanonicalCanvasRef.current || document.createElement('canvas');
                if (
                  cloneCvs.width !== snapBundle.canvas.width ||
                  cloneCvs.height !== snapBundle.canvas.height
                ) {
                  cloneCvs.width = snapBundle.canvas.width;
                  cloneCvs.height = snapBundle.canvas.height;
                }
                const cloneCtx = cloneCvs.getContext('2d', { alpha: false });
                if (cloneCtx) {
                  cloneCtx.drawImage(snapBundle.canvas, 0, 0);
                  bestFrontalCanonicalCanvasRef.current = cloneCvs;
                  bestFrontalCanonicalSharpnessRef.current = snapSharpness;
                }
              }
              // Extract dual-iris only on crisp frontal center frames (avoids 2x GPU readbacks per turned frame)
              const snapOcularIris =
                dispatchedBucket === 'center'
                  ? captureAndExtractOcularIris256(
                      vid,
                      landmarks3D,
                      irisLeftCanvas,
                      irisRightCanvas,
                    )
                  : null;
              const snapGeom: GeometricAnthropometricRatios | undefined =
                rawSnapGeom || snapPatch384 || snapRatios12 || snapOcularIris
                  ? {
                      eyeToNoseRatio: rawSnapGeom?.eyeToNoseRatio ?? 1,
                      faceWidthToUpperHeight: rawSnapGeom?.faceWidthToUpperHeight ?? 1,
                      mouthToEyeRatio: rawSnapGeom?.mouthToEyeRatio ?? 1,
                      noseToChinRatio: rawSnapGeom?.noseToChinRatio ?? 1,
                      ...(snapPatch384 ? { appearancePatch384: snapPatch384 } : {}),
                      ...(snapRatios12 ? { craniofacialRatios12: snapRatios12 } : {}),
                      ...(snapOcularIris?.patch256 ? { ocularIrisPatch256: snapOcularIris.patch256 } : {}),
                      ...(snapOcularIris?.ratios8 ? { irisOcularRatios8: snapOcularIris.ratios8 } : {}),
                    }
                  : undefined;

              const snapVideoRef = vid;
              const snapRoiBox = lastRegRoiBox ? { ...lastRegRoiBox } : null;
              const snapLmsCopy = landmarks3D.map((p) => ({ x: p.x, y: p.y, z: p.z }));

              // Yield one macrotask so the current video + mesh frame paints before TF.js WebGL runs
              window.setTimeout(() => {
                if (cancelled || completedRef.current || unmountedRef.current) {
                  neuralExtractInFlight = false;
                  return;
                }
                void extractCanonicalFaceDescriptor(snapBundle.canvas)
                  .then(async (desc) => {
                    if (cancelled || completedRef.current || unmountedRef.current) return;
                    let finalDesc = desc;
                    if (
                      (!finalDesc.embedding || finalDesc.embedding.length < 128) &&
                      snapVideoRef.readyState >= 2 &&
                      snapVideoRef.videoWidth > 0
                    ) {
                      const wideCrop = captureWideCanonicalFaceFallback(
                        snapVideoRef,
                        snapRoiBox,
                        wideFallbackCanvas,
                        snapLmsCopy,
                      );
                      if (wideCrop) {
                        const wideDesc = await extractCanonicalFaceDescriptor(wideCrop);
                        if (wideDesc.embedding && wideDesc.embedding.length >= 128) {
                          finalDesc = wideDesc;
                        }
                      }
                    }
                    if (cancelled || completedRef.current || unmountedRef.current) return;
                    if (!finalDesc.embedding || finalDesc.embedding.length < 128) return;
                    recordAppleFaceSample({
                      yawDeg: snapYaw,
                      pitchDeg: snapPitch,
                      rawYawDeg: snapRawYaw,
                      rawPitchDeg: snapRawPitch,
                      noseBoxRatio: snapEyeToNoseRatio,
                      sharpness: snapSharpness,
                      bucket: dispatchedBucket,
                      embedding: finalDesc.embedding,
                      geometricRatios: snapGeom,
                    });
                  })
                  .catch(() => {})
                  .finally(() => {
                    lastExtractDispatchedAt = performance.now();
                    neuralExtractInFlight = false;
                  });
              }, 0);
            }
          }

          // Finalize immediately once full 360° ring is complete AND frontal + multi-angle vectors are secured
          if (isEnrollmentReadyToFinalize()) {
            readyNotifiedRef.current = true;
            void finalizeScanRef.current();
            return;
          }

          // Clean Apple Face ID guidance copy (deduplicated to avoid unneeded React re-renders)
          if (lastWrongDirCache !== null) {
            lastWrongDirCache = null;
            setWrongDirCue(null);
          }
          let nextGuidance = '';
          let nextSubCue = '';
          if (!inCircleGuide) {
            nextGuidance = activeCopy.placeFaceCircle;
            nextSubCue = activeCopy.noFaceDetectedSub;
          } else if (needsMoreCenterAfterRing) {
            nextGuidance =
              activeLang === 'en'
                ? 'Look straight briefly to finalize accuracy...'
                : activeLang === 'cn'
                  ? '请正视摄像头片刻以完成特征锁定...'
                  : 'มองตรงเข้ากล้องนิ่งๆ 1 วินาที เพื่อยืนยันความแม่นยำ...';
            nextSubCue =
              activeLang === 'en'
                ? `Locking frontal profile (${bucketCountsRef.current.center ?? 0}/${MIN_ENROLL_CENTER_NEURAL_SAMPLES})`
                : activeLang === 'cn'
                  ? `正在锁定正面特征 (${bucketCountsRef.current.center ?? 0}/${MIN_ENROLL_CENTER_NEURAL_SAMPLES})`
                  : `กำลังล็อกภาพหน้าตรง (${bucketCountsRef.current.center ?? 0}/${MIN_ENROLL_CENTER_NEURAL_SAMPLES})`;
          } else if (sweep.phase === 'FRAMING') {
            nextGuidance =
              activeLang === 'en'
                ? 'Locking 3D Facial Depth...'
                : activeLang === 'cn'
                  ? '正在锁定 3D 面部深度...'
                  : 'กำลังล็อกโครงหน้า 3 มิติ...';
            nextSubCue = sweep.directionPrompt;
          } else {
            const pctNow = Math.round(sweep.overallProgress01 * 100);
            nextGuidance =
              activeLang === 'en'
                ? `Move your head slowly in a circle (${pctNow}%)`
                : activeLang === 'cn'
                  ? `缓慢画圈转动头部 (${pctNow}%)`
                  : `ค่อยๆ หมุนศีรษะเป็นวงกลมช้าๆ (${pctNow}%)`;
            nextSubCue = sweep.directionPrompt;
          }
          if (lastGuidanceCache !== nextGuidance) {
            lastGuidanceCache = nextGuidance;
            setGuidanceText(nextGuidance);
          }
          if (lastSubCueCache !== nextSubCue) {
            lastSubCueCache = nextSubCue;
            setSubCueText(nextSubCue);
          }

          rafRef.current = requestAnimationFrame(tickLoop);
        };

        rafRef.current = requestAnimationFrame(tickLoop);
      } catch (err) {
        stopHardwareRef.current();
        if (!cancelled) {
          setModelStatus('error');
          setCameraError(
            err instanceof Error
              ? err.message
              : 'ไม่สามารถเปิดกล้องหรือโหลดโมเดล Face ID ได้ กรุณาอนุญาตการใช้กล้อง',
          );
        }
      }
    };

    void startEngineAndCamera();

    return () => {
      cancelled = true;
      unmountedRef.current = true;
      activeAutoZoomGate?.dispose();
      activeAutoZoomGate = null;
      stopHardwareRef.current();
    };
  }, [active, retryNonce]);

  // Map 120 radial ticks cleanly across the 24 continuous 15° Apple Face ID clock sectors
  const completedSectorsCount = useMemo(
    () => sectorsLit.filter(Boolean).length,
    [sectorsLit],
  );
  const progressPct = Math.round((capturedCount / TOTAL_TICKS) * 100);
  const circumferenceSize = 284;
  const cx = circumferenceSize / 2;
  const cy = circumferenceSize / 2;
  const glyphState =
    phase === 'completed'
      ? 'verified'
      : flatSpoofWarning
        ? 'error'
        : livePose.faceDetected
          ? 'scanning'
          : 'idle';

  return (
    <div
      data-testid="apple-faceid-360-scanner"
      className="rounded-3xl border border-slate-700/80 bg-[#090D16] p-4 sm:p-5 text-white shadow-[0_24px_60px_rgba(2,6,23,0.65)]"
    >
      {/* Apple Face ID Top Bar + Voice & Language Controls */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <AppleFaceIdGlyph state={glyphState} size={28} />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-sm font-black tracking-tight text-white">
                Face ID 3D (Webcam TrueDepth)
              </span>
              <span className="rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-extrabold text-emerald-300">
                360° 478-pt Mesh
              </span>
            </div>
            {patientName && (
              <div className="text-xs font-semibold text-slate-400 truncate">
                {patientName} {hn ? `(${hn})` : ''}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex items-center rounded-lg border border-white/15 bg-white/5 p-0.5 text-[11px] font-bold">
            {(
              [
                { code: 'th', label: 'ไทย' },
                { code: 'en', label: 'EN' },
                { code: 'cn', label: '中文' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.code}
                type="button"
                onClick={() => {
                  setLang(opt.code);
                  const nextCopy = FACE_ID_120_UI_COPY[opt.code];
                  const nextText =
                    phase === 'completed'
                      ? nextCopy.completedVoice
                      : appleSweepPhase === 'CIRCLE_SWEEP'
                        ? opt.code === 'en'
                          ? 'Move your head slowly in a circle to complete the ring.'
                          : opt.code === 'cn'
                            ? '请缓慢转动头部画圈，点亮全部绿色光环。'
                            : 'ค่อยๆ หมุนศีรษะเป็นวงกลมช้าๆ ให้ขีดสีเขียวขึ้นครบวงครับ'
                        : getFaceId120TargetGuidance(opt.code, targetBucketHint).voice;
                  if (opt.code === lang) {
                    speakGuidance(nextText, { force: true, interrupt: true, speakLang: opt.code });
                  }
                }}
                className={`rounded-md px-2 py-0.5 transition cursor-pointer ${
                  lang === opt.code
                    ? 'bg-emerald-500 text-slate-950 font-black'
                    : 'text-slate-300 hover:bg-white/10'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => {
              const phrase =
                phase === 'completed'
                  ? ui.completedVoice
                  : appleSweepPhase === 'CIRCLE_SWEEP'
                    ? lang === 'en'
                      ? 'Move your head slowly in a circle to complete the green ring.'
                      : lang === 'cn'
                        ? '请缓慢转动头部画圈，直至绿色光环全部点亮。'
                        : 'ค่อยๆ หมุนศีรษะเป็นวงกลมช้าๆ ให้ขีดสีเขียวขึ้นครบวงครับ'
                    : getFaceId120TargetGuidance(lang, targetBucketHint).voice;
              if (!voiceEnabled) {
                setVoiceEnabled(true);
                voiceEnabledRef.current = true;
                writeStoredKioskVoiceMuted(false);
              }
              speakGuidance(phrase, { force: true, interrupt: true, speakLang: lang });
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/10 px-2.5 py-1 text-[11px] font-bold text-slate-100 hover:bg-white/15 cursor-pointer"
          >
            <Volume2 className="h-3.5 w-3.5 text-sky-300" />
            {ui.replayBtn}
          </button>
          <button
            type="button"
            onClick={() => {
              const next = !voiceEnabledRef.current;
              voiceEnabledRef.current = next;
              setVoiceEnabled(next);
              writeStoredKioskVoiceMuted(!next);
              if (!next) {
                stopVoicePlayback(true);
                cancelAllKioskVoiceSpeech(audioRef.current);
              }
            }}
            aria-pressed={!voiceEnabled}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-extrabold transition-all cursor-pointer ${
              voiceEnabled
                ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30'
                : 'border-amber-400/50 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30'
            }`}
          >
            {voiceEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            <span>{getSeniorVoiceToggleLabel(lang, !voiceEnabled)}</span>
          </button>
          <button
            type="button"
            onClick={() => setRetryNonce((n) => n + 1)}
            className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/10 px-2.5 py-1 text-[11px] font-bold text-slate-100 hover:bg-white/15 cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5 text-sky-300" />
            <span>เริ่มใหม่</span>
          </button>
        </div>
      </div>

      {/* Authentic iPhone Face ID 360° Radial Tick Ring + Live 3D TrueDepth Webcam Viewfinder */}
      <div className="relative mx-auto flex h-[284px] w-[284px] items-center justify-center">
        <svg
          width={circumferenceSize}
          height={circumferenceSize}
          viewBox={`0 0 ${circumferenceSize} ${circumferenceSize}`}
          className="pointer-events-none absolute inset-0"
          aria-label="iPhone-style 360-degree radial Face ID progress ring"
        >
          {STATIC_RADIAL_TICKS.map(({ idx, cos, sin, sectorIdx }) => {
            const isLit = phase === 'completed' || Boolean(sectorsLit[sectorIdx]);
            const isCurrentBeam =
              !isLit &&
              phase === 'scanning' &&
              activeSectorIndex !== null &&
              Math.min(
                Math.abs(sectorIdx - activeSectorIndex),
                APPLE_FACE_ID_SECTOR_COUNT - Math.abs(sectorIdx - activeSectorIndex),
              ) <= 1;
            const innerR = 122;
            const outerR = isLit ? 139 : isCurrentBeam ? 135 : 131;
            const x1 = FACE_ID_RING_CENTER + innerR * cos;
            const y1 = FACE_ID_RING_CENTER + innerR * sin;
            const x2 = FACE_ID_RING_CENTER + outerR * cos;
            const y2 = FACE_ID_RING_CENTER + outerR * sin;
            const stroke = flatSpoofWarning
              ? '#FF453A'
              : isLit
                ? '#30D158'
                : isCurrentBeam
                  ? '#38BDF8'
                  : 'rgba(255,255,255,0.22)';

            return (
              <line
                key={idx}
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={stroke}
                strokeWidth={isLit ? 3.2 : isCurrentBeam ? 2.6 : 2}
                strokeLinecap="round"
                style={{ transition: 'stroke 160ms ease, stroke-width 160ms ease' }}
              />
            );
          })}

          {/* Smooth Live Head-Tilt Direction Beacon on the Ring Rim */}
          {phase === 'scanning' &&
            appleSweepPhase === 'CIRCLE_SWEEP' &&
            pointerClockDeg !== null &&
            !flatSpoofWarning && (() => {
              const pRad = ((pointerClockDeg - 90) * Math.PI) / 180;
              const bx = cx + 116 * Math.cos(pRad);
              const by = cy + 116 * Math.sin(pRad);
              return (
                <g>
                  <circle cx={bx} cy={by} r="7" fill="rgba(56,189,248,0.32)" />
                  <circle cx={bx} cy={by} r="3.8" fill="#38BDF8" stroke="#FFFFFF" strokeWidth="1.2" />
                </g>
              );
            })()}
        </svg>

        {/* Circular Live Webcam Feed + Real-Time 478-pt TrueDepth 3D Mesh Canvas (Rust WASM Auto-Zoom Stage) */}
        <div
          className={`relative h-[236px] w-[236px] overflow-hidden rounded-full border-2 bg-slate-950 transition-colors duration-200 ${
            flatSpoofWarning
              ? 'border-rose-500 shadow-[0_0_32px_rgba(255,69,58,0.4)]'
              : phase === 'completed'
                ? 'border-emerald-400 shadow-[0_0_40px_rgba(48,209,88,0.45)]'
                : phase === 'scanning' && (autoZoomHud.phase === 'ZOOMING' || autoZoomHud.phase === 'LOCKING')
                  ? 'border-sky-400 shadow-[0_0_36px_rgba(56,189,248,0.48)]'
                  : phase === 'scanning' && autoZoomHud.phase === 'SATISFIED_SCANNING'
                    ? 'border-emerald-400/75 shadow-[0_0_32px_rgba(16,185,129,0.32)]'
                    : 'border-white/20 shadow-[0_0_30px_rgba(56,189,248,0.18)]'
          }`}
        >
          <div
            ref={autoZoomStageRef}
            data-testid="faceid120-auto-zoom-stage"
            className="absolute inset-0 will-change-transform origin-top-left"
            style={{ transform: 'translate3d(0px, 0px, 0) scale(1)' }}
          >
            <video
              ref={videoRef}
              muted
              playsInline
              className="h-full w-full -scale-x-100 object-cover object-center"
            />

            {/* Live 60FPS 3D TrueDepth Topology Mesh & Depth-Dot Matrix */}
            <canvas
              ref={meshCanvasRef}
              className="pointer-events-none absolute inset-0 h-full w-full z-10"
            />
          </div>

          {/* Live Auto-Zoom Magnification Badge inside Circular Aperture */}
          {phase === 'scanning' && cameraReady && autoZoomHud.zoom >= 1.12 && (
            <div
              data-testid="faceid120-circle-zoom-badge"
              className="pointer-events-none absolute top-2.5 left-1/2 -translate-x-1/2 z-20 inline-flex items-center gap-1 rounded-full border border-emerald-400/65 bg-slate-950/90 px-2.5 py-0.5 text-[10px] font-black text-emerald-200 shadow-lg"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
              <span>
                {lang === 'en'
                  ? `Zoom ${autoZoomHud.zoom.toFixed(1)}x`
                  : lang === 'cn'
                    ? `变焦 ${autoZoomHud.zoom.toFixed(1)}x`
                    : `ซูม ${autoZoomHud.zoom.toFixed(1)}x`}
              </span>
            </div>
          )}

          {/* Auto-Zoom Satisfaction Lock Bar while zooming before scan starts */}
          {phase === 'scanning' &&
            cameraReady &&
            (autoZoomHud.phase === 'ZOOMING' || autoZoomHud.phase === 'LOCKING') && (
              <div
                data-testid="faceid120-auto-zoom-lock-bar"
                className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 z-20 w-[162px] rounded-full border border-sky-400/65 bg-slate-950/92 px-2.5 py-1 text-center shadow-lg"
              >
                <div className="text-[10px] font-black text-sky-200 tabular-nums">
                  {lang === 'en'
                    ? `Auto-Zoom ${autoZoomHud.lockPct}%`
                    : lang === 'cn'
                      ? `自动变焦 ${autoZoomHud.lockPct}%`
                      : `ปรับระยะชัด ${autoZoomHud.lockPct}%`}
                </div>
                <div className="mt-0.5 h-1 w-full overflow-hidden rounded-full bg-white/15">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-sky-400 to-emerald-400 transition-all duration-100"
                    style={{ width: `${Math.max(8, Math.min(100, autoZoomHud.lockPct))}%` }}
                  />
                </div>
              </div>
            )}

          {/* Subtle Framing Reticle while aligning */}
          {phase === 'scanning' && appleSweepPhase === 'FRAMING' && (
            <div className="pointer-events-none absolute inset-3 rounded-full border border-dashed border-sky-300/55 z-10" />
          )}

          {/* Model Loading / Camera Error Overlay */}
          {(modelStatus === 'loading' || (!cameraReady && !cameraError)) && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-slate-950/92 p-5 text-center">
              <Loader2 className="mb-2 h-8 w-8 animate-spin text-emerald-400" />
              <div className="text-xs font-extrabold text-white">{modelProgressMsg}</div>
              <div className="mt-1 text-[11px] text-slate-400">{ui.waitMoment}</div>
            </div>
          )}

          {cameraError && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-slate-950/95 p-5 text-center">
              <Camera className="mb-2 h-8 w-8 text-rose-400" />
              <div className="text-xs font-extrabold text-rose-300">{ui.camErrTitle}</div>
              <div className="mt-1 text-[11px] text-slate-300">{cameraError}</div>
              <button
                type="button"
                onClick={() => setRetryNonce((n) => n + 1)}
                className="mt-3 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-black text-slate-950 cursor-pointer"
              >
                {ui.camRetryBtn}
              </button>
            </div>
          )}

          {/* Computing Phase Overlay */}
          {phase === 'computing' && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-slate-950/90 p-4 text-center">
              <Loader2 className="mb-2 h-9 w-9 animate-spin text-emerald-400" />
              <div className="text-sm font-black text-white">กำลังสร้างแม่แบบ Face ID 3 มิติ...</div>
              <div className="mt-1 text-[11px] text-emerald-300">ประมวลผล Neural 1024-D + 3D Depth Mesh</div>
            </div>
          )}

          {/* Iconic Apple Face ID Checkmark Burst on Completion */}
          {phase === 'completed' && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-slate-950/88 p-4 text-center animate-popup-spring">
              <AppleFaceIdGlyph state="verified" size={76} />
              <div className="mt-2.5 text-sm font-black text-emerald-300">
                สแกน Face ID 360° สำเร็จ
              </div>
              <div className="mt-0.5 text-xs font-bold text-slate-300">
                {ui.qualityLabel(finalQualityPct)}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Minimalist Apple Face ID Setup Prompt */}
      <div className="mt-3 text-center space-y-1">
        <h4 className="text-base sm:text-lg font-black tracking-tight text-white">
          {guidanceText}
        </h4>
        <p className="text-xs sm:text-sm font-semibold text-sky-300">
          {subCueText}
        </p>

        <div className="pt-1 flex flex-wrap items-center justify-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/35 bg-emerald-500/15 px-3 py-1 font-extrabold text-emerald-300 tabular-nums">
            <span>วงกลม 360°:</span>
            <span>{completedSectorsCount}/{APPLE_FACE_ID_SECTOR_COUNT}</span>
            <span>({progressPct}%)</span>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3 py-1 font-bold text-slate-300 tabular-nums">
            <span>3D Depth:</span>
            <span className={trueDepthReport?.is3DSurfaceVerified ? 'text-emerald-300 font-black' : 'text-sky-300'}>
              {trueDepthReport ? `${trueDepthReport.estimatedReliefMm} mm` : 'กำลังวัด'}
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3 py-1 font-bold text-slate-300">
            <span>Attention:</span>
            <span className={attentionReport?.attentionVerified ? 'text-emerald-300 font-black' : 'text-amber-300'}>
              {attentionReport?.attentionVerified ? 'มองกล้อง' : 'มองเข้ากล้อง'}
            </span>
          </span>
          <span
            data-testid="faceid120-auto-zoom-pill"
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-extrabold tabular-nums ${
              autoZoomHud.phase === 'SATISFIED_SCANNING'
                ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-300'
                : autoZoomHud.phase === 'ZOOMING' || autoZoomHud.phase === 'LOCKING'
                  ? 'border-sky-400/55 bg-sky-500/15 text-sky-200'
                  : 'border-white/15 bg-white/5 text-slate-300'
            }`}
          >
            <span>Auto-Zoom:</span>
            <span>
              {autoZoomHud.phase === 'SATISFIED_SCANNING'
                ? lang === 'en'
                  ? `Locked ${autoZoomHud.zoom.toFixed(1)}x`
                  : lang === 'cn'
                    ? `已锁定 ${autoZoomHud.zoom.toFixed(1)}x`
                    : `ล็อกคมชัด ${autoZoomHud.zoom.toFixed(1)}x`
                : autoZoomHud.phase === 'ZOOMING' || autoZoomHud.phase === 'LOCKING'
                  ? lang === 'en'
                    ? `${autoZoomHud.zoom.toFixed(1)}x (${autoZoomHud.lockPct}%)`
                    : lang === 'cn'
                      ? `${autoZoomHud.zoom.toFixed(1)}x (${autoZoomHud.lockPct}%)`
                      : `กำลังซูม ${autoZoomHud.zoom.toFixed(1)}x (${autoZoomHud.lockPct}%)`
                  : lang === 'en'
                    ? 'Ready'
                    : lang === 'cn'
                      ? '待机'
                      : 'พร้อมซูม'}
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3 py-1 font-bold text-slate-300 tabular-nums">
            <span>Neural 1024-D:</span>
            <span className="text-emerald-300 font-black">{neuralSamplesCount}</span>
          </span>
        </div>

        {phase === 'scanning' && wrongDirCue && (
          <div
            role="status"
            className="mx-auto mt-2 inline-flex items-center gap-1.5 rounded-full border border-rose-400/50 bg-rose-500/20 px-3.5 py-1 text-xs font-extrabold text-rose-200 animate-toast-in"
          >
            {wrongDirCue}
          </div>
        )}
      </div>

      {/* Subtle 5-Axis Neural Coverage Pills & Thumbnails */}
      <div className="mt-3.5 grid grid-cols-5 gap-1.5 text-center text-[11px]">
        {ENROLLMENT_SEQUENCE.map((stage) => {
          const count = bucketCounts[stage.key] ?? 0;
          const ok = count > 0 || phase === 'completed';
          const thumb = count > 0 ? (stepThumbnails[stage.key] ?? completedAngleSnapshots[stage.key] ?? null) : null;
          const itemLabel =
            lang === 'th' ? stage.labelTh : getFaceId120TargetGuidance(lang, stage.key).label;
          return (
            <div
              key={stage.key}
              className={`rounded-xl border p-1.5 transition-all ${
                ok
                  ? 'border-emerald-400/50 bg-emerald-500/12 text-emerald-200'
                  : 'border-white/10 bg-white/5 text-slate-400'
              }`}
            >
              {thumb && (
                <img
                  src={thumb}
                  alt={itemLabel}
                  className="mx-auto mb-1 h-10 w-10 rounded-lg object-cover border border-emerald-400/50"
                />
              )}
              <div className="flex items-center justify-center gap-1 font-bold truncate">
                {ok ? <Check className="h-3 w-3 text-emerald-400 shrink-0" /> : <Sparkles className="h-2.5 w-2.5 opacity-50 shrink-0" />}
                <span className="truncate">{itemLabel}</span>
              </div>
              <div className="font-mono text-[10px] opacity-80">{count} เฟรม</div>
            </div>
          );
        })}
      </div>

      {onCancel && phase === 'scanning' && (
        <div className="mt-3 flex justify-end">
          <button
            type="button"
            onClick={() => {
              stopHardware();
              onCancel();
            }}
            className="rounded-lg border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-bold text-slate-200 hover:bg-white/15 cursor-pointer"
          >
            {ui.pauseCamBtn}
          </button>
        </div>
      )}
    </div>
  );
}
