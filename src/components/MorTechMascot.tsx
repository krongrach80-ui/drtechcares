import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { Calendar, Hand, HeartPulse, MessageCircle, Sparkles, X } from 'lucide-react';
import { DoctorOtterLiveRig } from './DoctorOtterLiveRig';

export type MorTechMascotMode = 'standby' | 'face-login' | 'rehab' | 'patient-portal';
export type MorTechMascotLang = 'th' | 'en' | 'cn';
export type MorTechMascotPhase = 'walking' | 'waving';
export type MorTechMascotIconKind = 'hand' | 'sparkles' | 'heart-pulse' | 'calendar';

export interface MorTechMascotMessage {
  id: string;
  text: string;
  icon: MorTechMascotIconKind;
}

export interface MorTechMascotProps {
  /** Active screen context that drives Nong MorTech's speech bubble copy and patrol bounds. */
  mode: MorTechMascotMode;
  /** Optional display language matching Dr.Tech.Care clinical i18n (defaults to Thai). */
  lang?: MorTechMascotLang;
  /** Optional override text (e.g., live clinical encouragement) shown inside the speech bubble. */
  customMessage?: string | null;
  /** Hide companion smoothly when blocking modals or full-screen intros are active. */
  hidden?: boolean;
  /** Whether the speech bubble starts expanded (defaults to true). */
  defaultSpeechVisible?: boolean;
  /** Positioning mode: patrols along bottom edge or docks cleanly at bottom-right. */
  anchor?: 'patrol' | 'bottom-right';
  /** Optional extra Tailwind classes appended to the fixed companion container. */
  className?: string;
}

export interface MascotPatrolBounds {
  minX: number;
  midX: number;
  maxX: number;
  travelDistance: number;
  walkDurationSec: number;
  canPatrol: boolean;
}

export const MOR_TECH_MASCOT_WIDTH_PX = 92;
export const MOR_TECH_MASCOT_HEIGHT_PX = 96;
export const MOR_TECH_OTTER_3D_WAVING_SRC = '/mascot/otter-3d-waving.png';
export const MOR_TECH_OTTER_3D_WALKING_SRC = '/mascot/otter-3d-walking.png';
export const MOR_TECH_OTTER_WALK_SHEET_SRC = '/mascot/otter-walk-sheet.png';
export const MOR_TECH_WALK_FRAME_COUNT = 16;
export const MOR_TECH_WALK_CYCLE_FPS = 24;
export const MOR_TECH_OTTER_3D_TALKING_SRC = '/mascot/otter-3d-talking.png';
export const MOR_TECH_OTTER_3D_WAI_SRC = '/mascot/otter-3d-wai.png';
export const MOR_TECH_OTTER_3D_CHEER_SRC = '/mascot/otter-3d-cheer.png';
export const MOR_TECH_OTTER_3D_HEART_SRC = '/mascot/otter-3d-heart.png';

/** Computes the exact sprite-strip frame index (0..frameCount-1) for frame-by-frame walking playback. */
export function computeWalkCycleFrameIndex(
  timeSec: number,
  fps = MOR_TECH_WALK_CYCLE_FPS,
  frameCount = MOR_TECH_WALK_FRAME_COUNT,
): number {
  const safeT = Number.isFinite(timeSec) && timeSec >= 0 ? timeSec : 0;
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : MOR_TECH_WALK_CYCLE_FPS;
  const safeCount = Math.max(1, Math.floor(frameCount));
  return Math.floor(safeT * safeFps) % safeCount;
}

export type MorTechIdlePose = 'waving' | 'wai' | 'cheer' | 'heart';

const IDLE_POSE_BY_MODE: Record<MorTechMascotMode, MorTechIdlePose> = {
  standby: 'waving',
  'face-login': 'wai',
  rehab: 'cheer',
  'patient-portal': 'heart',
};

/** Selects the dedicated context-matched idle pose for each screen without shuffling randomly. */
export function getIdlePoseForMascotMode(mode: MorTechMascotMode): MorTechIdlePose {
  return IDLE_POSE_BY_MODE[mode];
}

const IDLE_POSE_SRC: Record<MorTechIdlePose, string> = {
  waving: MOR_TECH_OTTER_3D_WAVING_SRC,
  wai: MOR_TECH_OTTER_3D_WAI_SRC,
  cheer: MOR_TECH_OTTER_3D_CHEER_SRC,
  heart: MOR_TECH_OTTER_3D_HEART_SRC,
};

export const MOR_TECH_MASCOT_MESSAGES: Record<MorTechMascotMode, readonly MorTechMascotMessage[]> = {
  standby: [
    {
      id: 'standby-wake-1',
      text: 'สวัสดีครับ ยินดีต้อนรับสู่ หมอเทค ยกมือ 1 ข้าง หรือ 2 ข้างค้างไว้ 3 วินาที เพื่อเริ่มใช้งานได้เลยครับ',
      icon: 'hand',
    },
    {
      id: 'standby-wake-2',
      text: 'พร้อมฟื้นฟูร่างกายวันนี้หรือยังครับ ยกมือข้างที่ถนัด 1 ข้าง หรือ 2 ข้างหน้ากล้องเพื่อปลุกตู้ได้เลยครับ',
      icon: 'sparkles',
    },
  ],
  'face-login': [
    {
      id: 'face-login-1',
      text: 'มองตรงมาที่กล้องนะครับ ระบบกำลังยืนยันตัวตนให้คุณอยู่ครับ',
      icon: 'sparkles',
    },
    {
      id: 'face-login-2',
      text: 'หันหน้าตรงเข้าหากล้องสักครู่นะครับ น้องหมอเทคกำลังพาเข้าสู่หน้าฝึกครับ',
      icon: 'heart-pulse',
    },
  ],
  rehab: [
    {
      id: 'rehab-1',
      text: 'ทำได้ดีมากครับ ค่อยๆ ขยับตามหุ่นสาธิตนะครับ',
      icon: 'heart-pulse',
    },
    {
      id: 'rehab-2',
      text: 'เก่งมากครับ ขยับช้าๆ สบายๆ ไม่ต้องรีบนะครับ น้องหมอเทคเอาใจช่วยอยู่ครับ',
      icon: 'sparkles',
    },
  ],
  'patient-portal': [
    {
      id: 'portal-1',
      text: 'เช็กผลความก้าวหน้าการฟื้นฟูและดูวันนัดหมายครั้งถัดไปได้ที่หน้านี้นะครับ',
      icon: 'calendar',
    },
    {
      id: 'portal-2',
      text: 'ฝึกอย่างสม่ำเสมอทุกวัน แข็งแรงขึ้นแน่นอนครับ น้องหมอเทคคอยดูแลอยู่นะครับ',
      icon: 'heart-pulse',
    },
  ],
};

const LOCALIZED_MASCOT_MESSAGES: Record<
  Exclude<MorTechMascotLang, 'th'>,
  Record<MorTechMascotMode, readonly MorTechMascotMessage[]>
> = {
  en: {
    standby: [
      {
        id: 'standby-en-1',
        text: 'Hello! Welcome to MorTech. Raise 1 hand or both hands for 3 seconds to start touch-free.',
        icon: 'hand',
      },
      {
        id: 'standby-en-2',
        text: 'Ready for today? Hold either hand or both hands up in front of the camera to wake the kiosk.',
        icon: 'sparkles',
      },
    ],
    'face-login': [
      {
        id: 'face-login-en-1',
        text: 'Please look straight at the camera. Verifying your profile now.',
        icon: 'sparkles',
      },
      {
        id: 'face-login-en-2',
        text: 'Hold steady for a moment. Taking you to your rehab plan shortly.',
        icon: 'heart-pulse',
      },
    ],
    rehab: [
      {
        id: 'rehab-en-1',
        text: 'Great job! Follow the demo model slowly and comfortably.',
        icon: 'heart-pulse',
      },
      {
        id: 'rehab-en-2',
        text: 'You are doing wonderfully. Move at your own safe pace.',
        icon: 'sparkles',
      },
    ],
    'patient-portal': [
      {
        id: 'portal-en-1',
        text: 'Check your recovery progress and next hospital appointment here.',
        icon: 'calendar',
      },
      {
        id: 'portal-en-2',
        text: 'Steady daily practice builds strength. Keep up the great work.',
        icon: 'heart-pulse',
      },
    ],
  },
  cn: {
    standby: [
      {
        id: 'standby-cn-1',
        text: '您好，欢迎来到 MorTech。举起单手或双手保持 3 秒即可免接触启动。',
        icon: 'hand',
      },
      {
        id: 'standby-cn-2',
        text: '准备好今天的康复训练了吗？面向镜头举起任意一只手或双手即可唤醒设备。',
        icon: 'sparkles',
      },
    ],
    'face-login': [
      {
        id: 'face-login-cn-1',
        text: '请直视摄像头，系统正在为您确认身份。',
        icon: 'sparkles',
      },
      {
        id: 'face-login-cn-2',
        text: '请保持片刻，马上带您进入康复训练界面。',
        icon: 'heart-pulse',
      },
    ],
    rehab: [
      {
        id: 'rehab-cn-1',
        text: '做得很好！请跟着示范模型慢慢活动。',
        icon: 'heart-pulse',
      },
      {
        id: 'rehab-cn-2',
        text: '非常棒，请按照舒适安全的节奏慢慢练习。',
        icon: 'sparkles',
      },
    ],
    'patient-portal': [
      {
        id: 'portal-cn-1',
        text: '您可以在这里查看康复进展与下次预约时间。',
        icon: 'calendar',
      },
      {
        id: 'portal-cn-2',
        text: '坚持每日训练会越来越强壮，MorTech 一直陪伴您。',
        icon: 'heart-pulse',
      },
    ],
  },
};

export function getMorTechMascotMessages(
  mode: MorTechMascotMode,
  lang: MorTechMascotLang = 'th',
): readonly MorTechMascotMessage[] {
  if (lang === 'en' || lang === 'cn') {
    return LOCALIZED_MASCOT_MESSAGES[lang][mode];
  }
  return MOR_TECH_MASCOT_MESSAGES[mode];
}

/**
 * Returns the vertical bottom clearance (in px) for each screen mode so Nong MorTech
 * and its speech bubble ALWAYS float clear of bottom interactive buttons and bars.
 */
export function getMascotSafeBottomPx(mode: MorTechMascotMode): number {
  switch (mode) {
    case 'face-login':
      return 184;
    case 'rehab':
      return 92;
    case 'patient-portal':
      return 16;
    case 'standby':
    default:
      return 12;
  }
}

/**
 * Calculates non-intrusive horizontal patrol bounds within the current viewport so
 * Nong MorTech stays clear of side edges, emergency controls, and never introduces scrollbars.
 */
export function computeMascotPatrolBounds(
  viewportWidth: number,
  mode: MorTechMascotMode,
  mascotWidthPx = MOR_TECH_MASCOT_WIDTH_PX,
): MascotPatrolBounds {
  const safeViewport = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 1024;
  // Reserve extra right-edge safety buffer on rehab & face-login so emergency/settings buttons stay unobstructed.
  const leftMargin = safeViewport < 520 ? 10 : 18;
  const rightReserve =
    mode === 'rehab'
      ? Math.min(180, Math.round(safeViewport * 0.22))
      : mode === 'face-login'
        ? Math.min(140, Math.round(safeViewport * 0.16))
        : safeViewport < 520
          ? 12
          : 22;

  const minX = leftMargin;
  const rawMaxX = safeViewport - mascotWidthPx - rightReserve;
  const maxX = Math.max(minX, Math.round(rawMaxX));
  const midX = Math.round((minX + maxX) / 2);
  const travelDistance = Math.max(0, maxX - minX);
  const canPatrol = travelDistance >= 48;
  // Gentle elderly-friendly stroll speed (~62 px/s), bounded to 2.6s..10s per leg
  const walkDurationSec = canPatrol
    ? Number(Math.max(2.6, Math.min(10, travelDistance / 62)).toFixed(2))
    : 0;

  return {
    minX,
    midX,
    maxX,
    travelDistance,
    walkDurationSec,
    canPatrol,
  };
}

export interface MascotSpeechBubbleLayout {
  bubbleWidthPx: number;
  relativeLeftPx: number;
  tailLeftPx: number;
}

/**
 * Computes mathematically bounded horizontal placement for the speech bubble relative
 * to the mascot's `x` position so `[targetX + relativeLeftPx, targetX + relativeLeftPx + bubbleWidthPx]`
 * always remains strictly inside `[12, viewportWidth - 12]` at every screen width (zero scrollbar).
 */
export function computeSpeechBubbleLayout(
  mascotX: number,
  viewportWidth: number,
  mascotWidthPx = MOR_TECH_MASCOT_WIDTH_PX,
): MascotSpeechBubbleLayout {
  const safeViewport = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 1024;
  const edgePad = 12;
  const bubbleWidthPx = Math.max(210, Math.min(352, Math.round(safeViewport - edgePad * 2)));
  const otterCenterX = mascotX + mascotWidthPx * 0.5;
  const idealLeftX = otterCenterX - bubbleWidthPx * 0.5;
  const maxAllowedLeftX = Math.max(edgePad, safeViewport - bubbleWidthPx - edgePad);
  const clampedBubbleLeftX = Math.round(Math.max(edgePad, Math.min(maxAllowedLeftX, idealLeftX)));
  const relativeLeftPx = Math.round(clampedBubbleLeftX - mascotX);
  const tailLeftPx = Math.round(
    Math.max(22, Math.min(bubbleWidthPx - 22, otterCenterX - clampedBubbleLeftX)),
  );
  return {
    bubbleWidthPx,
    relativeLeftPx,
    tailLeftPx,
  };
}

function MascotBubbleIcon({ kind }: { kind: MorTechMascotIconKind }) {
  switch (kind) {
    case 'hand':
      return <Hand className="h-5 w-5 text-emerald-700 shrink-0" aria-hidden="true" />;
    case 'heart-pulse':
      return <HeartPulse className="h-5 w-5 text-emerald-700 shrink-0" aria-hidden="true" />;
    case 'calendar':
      return <Calendar className="h-5 w-5 text-emerald-700 shrink-0" aria-hidden="true" />;
    case 'sparkles':
    default:
      return <Sparkles className="h-5 w-5 text-emerald-700 shrink-0" aria-hidden="true" />;
  }
}

interface MorTechSeaOtterSvgProps {
  phase: MorTechMascotPhase;
  idlePose?: MorTechIdlePose;
}

/**
 * True frame-by-frame 16-cell bipedal walk-cycle sprite player (`otter-walk-sheet.png`).
 * Steps smoothly at 24 FPS inside a `1600%`-wide strip clamped via `overflow-hidden`,
 * enhanced with 60 FPS stride lean/cushion and trailing mint-cream paw-step dust puffs
 * with zero React re-renders per frame.
 */
export const OtterFrameByFrameWalker = memo(function OtterFrameByFrameWalker() {
  const leanRef = useRef<HTMLDivElement | null>(null);
  const stripRef = useRef<HTMLImageElement | null>(null);
  const puffARef = useRef<SVGEllipseElement | null>(null);
  const puffBRef = useRef<SVGEllipseElement | null>(null);
  const puffCRef = useRef<SVGEllipseElement | null>(null);

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      typeof window.requestAnimationFrame !== 'function'
    ) {
      return;
    }

    let rafId = 0;
    let lastFrame = -1;
    const startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const stepPct = 100 / MOR_TECH_WALK_FRAME_COUNT;
    const cycleDurationSec = MOR_TECH_WALK_FRAME_COUNT / MOR_TECH_WALK_CYCLE_FPS;

    const tick = (nowMs: number) => {
      if (typeof document !== 'undefined' && document.hidden) {
        rafId = window.requestAnimationFrame(tick);
        return;
      }
      const elapsedSec = (nowMs - startMs) / 1000;
      const frameIdx = computeWalkCycleFrameIndex(elapsedSec);
      if (frameIdx !== lastFrame && stripRef.current) {
        lastFrame = frameIdx;
        stripRef.current.style.transform = `translate3d(-${(frameIdx * stepPct).toFixed(4)}%, 0, 0)`;
      }

      // 60 FPS stride momentum lean & dual-step vertical cushion + trailing paw dust puffs
      const strideRad = (elapsedSec / cycleDurationSec) * Math.PI * 2;
      if (leanRef.current) {
        const leanDeg = 1.9 + Math.sin(strideRad) * 0.85;
        const stepWave = Math.sin(strideRad * 2);
        const liftPct = -Math.max(0, stepWave) * 1.45;
        const squashX = 1 - stepWave * 0.018;
        const squashY = 1 + stepWave * 0.022;
        leanRef.current.style.transform = `translate3d(0, ${liftPct.toFixed(2)}%, 0) rotate(${leanDeg.toFixed(2)}deg) scale(${squashX.toFixed(4)}, ${squashY.toFixed(4)})`;
      }

      const updatePuff = (el: SVGEllipseElement | null, phaseOffset: number, baseCx: number) => {
        if (!el) return;
        const p = ((elapsedSec / (cycleDurationSec * 0.5) + phaseOffset) % 1 + 1) % 1;
        const op = p < 0.78 ? Math.sin((p / 0.78) * Math.PI) * 0.58 : 0;
        const cx = baseCx - p * 18;
        const cy = 24 - p * 9;
        const rx = 5 + p * 6.5;
        const ry = 3 + p * 3.8;
        el.setAttribute('cx', cx.toFixed(1));
        el.setAttribute('cy', cy.toFixed(1));
        el.setAttribute('rx', rx.toFixed(1));
        el.setAttribute('ry', ry.toFixed(1));
        el.style.opacity = op.toFixed(3);
      };

      updatePuff(puffARef.current, 0.0, 38);
      updatePuff(puffBRef.current, 0.34, 34);
      updatePuff(puffCRef.current, 0.67, 41);

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <div
      data-testid="mortech-walk-frame-viewport"
      className="relative h-full aspect-[273/280] overflow-visible pointer-events-none select-none"
      style={{
        filter:
          'drop-shadow(0 10px 14px rgba(15, 76, 129, 0.30)) drop-shadow(0 2px 5px rgba(16, 185, 129, 0.22))',
      }}
    >
      {/* Delicate Mint-White Paw-Step Dust Puffs Trail */}
      <svg
        data-testid="mortech-walk-step-puffs"
        viewBox="0 0 120 36"
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-0.5 -left-4 h-6 w-20 overflow-visible select-none"
      >
        <ellipse ref={puffARef} cx="36" cy="22" rx="6" ry="3.5" fill="#D1FAE5" style={{ opacity: 0.45 }} />
        <ellipse ref={puffBRef} cx="26" cy="18" rx="8" ry="4.5" fill="#ECFEFF" style={{ opacity: 0.32 }} />
        <ellipse ref={puffCRef} cx="18" cy="15" rx="9" ry="5" fill="#A7F3D0" style={{ opacity: 0.22 }} />
      </svg>

      <div
        ref={leanRef}
        className="relative h-full w-full overflow-hidden pointer-events-none select-none"
        style={{ transformOrigin: '50% 92%', willChange: 'transform' }}
      >
        <img
          ref={stripRef}
          data-testid="mortech-walk-sprite-sheet"
          data-walk-frames={MOR_TECH_WALK_FRAME_COUNT}
          data-walk-fps={MOR_TECH_WALK_CYCLE_FPS}
          src={MOR_TECH_OTTER_WALK_SHEET_SRC}
          alt="น้องหมอเทคนากทะเลเดินทีละเฟรม"
          draggable={false}
          className="pointer-events-none block h-full select-none"
          style={{
            width: `${MOR_TECH_WALK_FRAME_COUNT * 100}%`,
            maxWidth: 'none',
            objectFit: 'fill',
            transform: 'translate3d(0%, 0, 0)',
            willChange: 'transform',
          }}
        />
      </div>
    </div>
  );
});

/**
 * High-detail 3D Pixar-style "Nong MorTech" sea otter companion (`waving`, `wai`, `cheer`, `heart`, & `walking`)
 * featuring true 16-frame bipedal walking playback, smooth walk-to-idle crossfade transitions,
 * and organic multi-beat spring motion curves.
 */
const MorTechSeaOtterSvg = memo(function MorTechSeaOtterSvg({
  phase,
  idlePose = 'waving',
}: MorTechSeaOtterSvgProps) {
  const isWalking = phase === 'walking';
  const isWaving = phase === 'waving';
  const useLiveRig = isWaving && idlePose === 'waving';
  const activeSrc = isWalking ? MOR_TECH_OTTER_3D_WALKING_SRC : IDLE_POSE_SRC[idlePose];

  const poseMotion =
    isWaving && idlePose === 'wai'
      ? {
          y: [0, -1.2, 3.8, 2.6, -0.8, 0],
          rotateX: [0, -2.5, 10.5, 7.5, -1, 0],
          rotateY: [-4, 4, 2, -4, 4, -4],
          rotateZ: [-1.2, 1.5, 2.8, 1.2, -1.8, -1.2],
          scaleX: [1, 0.99, 1.028, 1.015, 0.995, 1],
          scaleY: [1, 1.01, 0.978, 0.99, 1.005, 1],
        }
      : isWaving && idlePose === 'cheer'
        ? {
            y: [0, 2.2, -10.5, -2.5, -8.5, 1.5, 0],
            rotateX: [0, 3, -5, -1, -4, 2, 0],
            rotateY: [-9, 6, 11, -7, 9, -8, -9],
            rotateZ: [0, -2.5, 5.2, -4.5, 4.2, -2.0, 0],
            scaleX: [1, 1.045, 0.95, 1.03, 0.96, 1.035, 1],
            scaleY: [1, 0.955, 1.06, 0.97, 1.045, 0.968, 1],
          }
        : isWaving && idlePose === 'heart'
          ? {
              y: [0, -4.8, -2.0, -5.2, 0],
              rotateX: [0, -3.2, -1.0, -3.5, 0],
              rotateY: [-10, 8, -4, 11, -10],
              rotateZ: [-3.5, 2.8, -1.2, 4.0, -3.5],
              scaleX: [1, 1.042, 1.012, 1.048, 1],
              scaleY: [1, 1.042, 1.012, 1.048, 1],
            }
          : isWaving
            ? {
                y: [0, -4.5, -1.5, -4, 0],
                rotateX: [0, -2, 1, -2, 0],
                rotateZ: [-3.2, 4.2, -2, 3.8, -3.2],
                rotateY: [-10, 10, -6, 9, -10],
                scaleX: [1, 1.032, 1.01, 1.03, 1],
                scaleY: [1, 1.032, 1.01, 1.03, 1],
              }
            : { y: 0, rotateX: 0, rotateZ: 0, rotateY: 0, scaleX: 1, scaleY: 1 };

  const poseDurationSec = isWalking
    ? 0.67
    : idlePose === 'cheer'
      ? 1.45
      : idlePose === 'wai'
        ? 1.95
        : idlePose === 'heart'
          ? 1.68
          : 1.65;

  const activeVisualKey = isWalking
    ? 'walking'
    : useLiveRig
      ? 'live-rig'
      : `pose-${idlePose}`;

  return (
    <div
      role="img"
      aria-label="น้องหมอเทค นากทะเล 3 มิติผู้ช่วยกายภาพบำบัด"
      data-testid="mortech-otter-svg"
      data-render-style="3d"
      data-idle-pose={idlePose}
      className="relative flex items-end justify-center overflow-visible select-none"
      style={{
        width: MOR_TECH_MASCOT_WIDTH_PX,
        height: MOR_TECH_MASCOT_HEIGHT_PX,
        perspective: 560,
      }}
    >
      {/* Dynamic 3D Floor Contact Shadow */}
      <motion.div
        aria-hidden="true"
        className="pointer-events-none absolute bottom-0 left-1/2 -translate-x-1/2 h-3 w-14 rounded-full blur-[2px]"
        style={{ background: 'rgba(15, 76, 129, 0.28)', willChange: 'transform, opacity' }}
        animate={
          isWalking || (isWaving && idlePose === 'cheer')
            ? { scaleX: [1, 0.82, 1.03, 0.85, 1], opacity: [0.35, 0.21, 0.36, 0.23, 0.35] }
            : { scaleX: [1, 0.92, 1], opacity: [0.31, 0.23, 0.31] }
        }
        transition={
          isWalking || isWaving
            ? { duration: poseDurationSec, repeat: Infinity, ease: 'easeInOut' }
            : { duration: 0.25 }
        }
      />

      {/* Smooth Walk-to-Idle Crossfade Stage (Zero Pop Transition) */}
      <AnimatePresence mode="popLayout" initial={false}>
        {isWalking ? (
          <motion.div
            key={activeVisualKey}
            initial={{ opacity: 0, scaleX: 0.96, scaleY: 1.03 }}
            animate={{ opacity: 1, scaleX: 1, scaleY: 1 }}
            exit={{ opacity: 0, scaleX: 1.03, scaleY: 0.96 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className="relative flex h-full w-full items-end justify-center pointer-events-none"
            style={{ transformOrigin: '50% 92%', willChange: 'transform, opacity' }}
          >
            <OtterFrameByFrameWalker />
          </motion.div>
        ) : useLiveRig ? (
          <motion.div
            key={activeVisualKey}
            initial={{ opacity: 0, scaleX: 1.045, scaleY: 0.94, y: 2 }}
            animate={{ opacity: 1, scaleX: 1, scaleY: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="relative h-full w-full pointer-events-none"
            style={{
              transformOrigin: '50% 92%',
              willChange: 'transform, opacity',
              filter:
                'drop-shadow(0 10px 14px rgba(15, 76, 129, 0.30)) drop-shadow(0 2px 5px rgba(16, 185, 129, 0.22))',
            }}
          >
            <DoctorOtterLiveRig speaking={false} energetic={false} />
          </motion.div>
        ) : (
          <motion.div
            key={activeVisualKey}
            initial={{ opacity: 0, scaleX: 1.045, scaleY: 0.94, y: 2 }}
            animate={{ opacity: 1, scaleX: 1, scaleY: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="relative h-full w-full pointer-events-none"
            style={{ transformOrigin: '50% 92%', willChange: 'transform, opacity' }}
          >
            <motion.div
              className="relative h-full w-full pointer-events-none"
              style={{
                transformOrigin: '50% 88%',
                willChange: 'transform',
              }}
              animate={poseMotion}
              transition={
                isWaving
                  ? { duration: poseDurationSec, repeat: Infinity, ease: [0.42, 0, 0.24, 1] }
                  : { duration: 0.25 }
              }
            >
              <img
                src={activeSrc}
                alt=""
                draggable={false}
                className="pointer-events-none h-full w-full select-none object-contain"
                style={{
                  filter:
                    'drop-shadow(0 10px 14px rgba(15, 76, 129, 0.30)) drop-shadow(0 2px 5px rgba(16, 185, 129, 0.22))',
                }}
              />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
});

/**
 * Interactive Companion Mascot ("Nong MorTech" Sea Otter Rehab Assistant) for Dr.Tech.Care.
 * Patrols horizontally along the bottom edge with smooth Framer Motion transforms, flips direction
 * cleanly via `scaleX`, pauses periodically to wave hello, and renders a high-contrast elderly-friendly
 * context-aware speech bubble with a collapse/restore button. Zero Unicode emojis.
 */
export const MorTechMascot = memo(function MorTechMascot({
  mode,
  lang = 'th',
  customMessage = null,
  hidden = false,
  defaultSpeechVisible = true,
  anchor,
  className = '',
}: MorTechMascotProps) {
  const isBottomRightDocked = anchor === 'bottom-right' || (anchor === undefined && mode === 'standby');
  const messages = useMemo(() => getMorTechMascotMessages(mode, lang), [mode, lang]);

  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1024,
  );
  const [speechVisible, setSpeechVisible] = useState<boolean>(defaultSpeechVisible);
  const [messageIdx, setMessageIdx] = useState<number>(0);

  const bounds = useMemo(
    () => computeMascotPatrolBounds(viewportWidth, mode, MOR_TECH_MASCOT_WIDTH_PX),
    [viewportWidth, mode],
  );

  const [phase, setPhase] = useState<MorTechMascotPhase>('waving');
  const idlePose = getIdlePoseForMascotMode(mode);
  const [facing, setFacing] = useState<1 | -1>(1);
  const [targetX, setTargetX] = useState<number>(() => bounds.minX);
  const [moveDurationSec, setMoveDurationSec] = useState<number>(0);

  const patrolTimerRef = useRef<number | null>(null);
  const currentXRef = useRef<number>(bounds.minX);
  const waypointIdxRef = useRef<number>(0);

  useEffect(() => {
    setMessageIdx(0);
  }, [mode, lang]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleResize = () => {
      setViewportWidth(window.innerWidth);
    };
    window.addEventListener('resize', handleResize, { passive: true });
    return () => {
      window.removeEventListener('resize', handleResize);
    };
  }, []);

  // Clamp position immediately whenever viewport or mode bounds shrink
  useEffect(() => {
    const clamped = Math.max(bounds.minX, Math.min(bounds.maxX, currentXRef.current));
    if (clamped !== currentXRef.current) {
      currentXRef.current = clamped;
      setTargetX(clamped);
      setMoveDurationSec(0.35);
    }
  }, [bounds.minX, bounds.maxX]);

  // Low-frequency patrol state machine across [left, center, right, center] waypoints:
  // alternates smooth strolling with friendly wave pauses; fires React state updates only
  // once every 3–7s so MediaPipe / Face Landmarker inference stays at peak FPS.
  useEffect(() => {
    if (hidden || typeof window === 'undefined') {
      return;
    }

    const clearPatrolTimer = () => {
      if (patrolTimerRef.current !== null) {
        window.clearTimeout(patrolTimerRef.current);
        patrolTimerRef.current = null;
      }
    };

    if (isBottomRightDocked) {
      clearPatrolTimer();
      setPhase('waving');
      setFacing(1);
      setMoveDurationSec(0);
      return;
    }

    if (!bounds.canPatrol) {
      clearPatrolTimer();
      currentXRef.current = bounds.minX;
      setTargetX(bounds.minX);
      setMoveDurationSec(0);
      setFacing(1);
      setPhase('waving');
      return;
    }

    let cancelled = false;
    const waypoints =
      bounds.travelDistance >= 220
        ? [bounds.minX, bounds.midX, bounds.maxX, bounds.midX]
        : [bounds.minX, bounds.maxX];

    const scheduleWaveThenWalk = (pauseMs: number) => {
      clearPatrolTimer();
      setPhase('waving');
      patrolTimerRef.current = window.setTimeout(() => {
        if (cancelled) return;
        const nextIdx = (waypointIdxRef.current + 1) % waypoints.length;
        const nextX = waypoints[nextIdx];
        waypointIdxRef.current = nextIdx;

        const nextFacing: 1 | -1 = nextX >= currentXRef.current ? 1 : -1;
        const dist = Math.abs(nextX - currentXRef.current);
        const legSec = Number(Math.max(2.2, Math.min(6.8, dist / 76)).toFixed(2));

        currentXRef.current = nextX;
        setFacing(nextFacing);
        setMoveDurationSec(legSec);
        setTargetX(nextX);
        setPhase('walking');

        patrolTimerRef.current = window.setTimeout(() => {
          if (cancelled) return;
          scheduleWaveThenWalk(2200);
        }, Math.round(legSec * 1000) + 120);
      }, pauseMs);
    };

    waypointIdxRef.current = 0;
    currentXRef.current = bounds.minX;
    setTargetX(bounds.minX);
    setMoveDurationSec(0);
    // Short 1s welcome wave before strolling across the bottom edge so walking starts immediately
    scheduleWaveThenWalk(1000);

    return () => {
      cancelled = true;
      clearPatrolTimer();
    };
  }, [bounds.canPatrol, bounds.maxX, bounds.midX, bounds.minX, bounds.travelDistance, hidden, isBottomRightDocked]);

  // Gently auto-hide the speech bubble after 8 seconds on screens with interactive controls
  // so it never lingers over content, while keeping the otter avatar tappable to re-open anytime.
  useEffect(() => {
    if (hidden || !speechVisible || customMessage || typeof window === 'undefined') {
      return;
    }
    const autoCollapseMs = mode === 'face-login' ? 6500 : 9500;
    const id = window.setTimeout(() => {
      setSpeechVisible(false);
    }, autoCollapseMs);
    return () => {
      window.clearTimeout(id);
    };
  }, [customMessage, hidden, messageIdx, mode, speechVisible]);

  // Gently rotate helpful tips every 12 seconds when speech bubble is visible
  useEffect(() => {
    if (hidden || !speechVisible || customMessage || messages.length <= 1 || typeof window === 'undefined') {
      return;
    }
    const id = window.setInterval(() => {
      setMessageIdx((prev) => (prev + 1) % messages.length);
    }, 12_000);
    return () => {
      window.clearInterval(id);
    };
  }, [customMessage, hidden, messages.length, speechVisible]);

  const handleTapMascot = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      setPhase('waving');
      if (!speechVisible) {
        setSpeechVisible(true);
      } else if (messages.length > 1) {
        setMessageIdx((prev) => (prev + 1) % messages.length);
      }
    },
    [messages.length, speechVisible],
  );

  const handleCloseSpeech = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    setSpeechVisible(false);
  }, []);

  if (hidden) {
    return null;
  }

  const activeMessage = messages[messageIdx % messages.length] ?? messages[0];
  const displayText = customMessage && customMessage.trim().length > 0 ? customMessage.trim() : activeMessage.text;
  const bubbleLayout = computeSpeechBubbleLayout(targetX, viewportWidth, MOR_TECH_MASCOT_WIDTH_PX);
  const legDuration = moveDurationSec;
  const safeBottomPx = getMascotSafeBottomPx(mode);

  return (
    <MotionConfig reducedMotion="never">
      <motion.div
        data-testid="mortech-mascot-companion"
        data-mode={mode}
        data-anchor={isBottomRightDocked ? 'bottom-right' : 'patrol'}
        data-phase={phase}
        data-facing={facing === 1 ? 'right' : 'left'}
        data-non-blocking="true"
        initial={false}
        animate={isBottomRightDocked ? undefined : { x: targetX }}
        transition={{
          x: {
            duration: legDuration,
            ease: [0.35, 0.05, 0.65, 0.95],
          },
        }}
        style={{
          width: MOR_TECH_MASCOT_WIDTH_PX,
          bottom: safeBottomPx,
          willChange: 'transform',
        }}
        className={
          isBottomRightDocked
            ? `fixed bottom-3 right-4 sm:right-6 z-40 pointer-events-none select-none flex flex-col items-end ${className}`
            : `fixed bottom-3 left-0 z-40 pointer-events-none select-none ${className}`
        }
      >
        {/* Context-Aware High-Contrast Speech Bubble (Pointer-Events-None body so buttons behind NEVER get blocked) */}
        <AnimatePresence initial={false}>
          {speechVisible && (
            <motion.div
              key={`${mode}-${activeMessage.id}`}
              data-testid="mortech-mascot-speech-bubble"
              initial={
                isBottomRightDocked
                  ? { opacity: 0, y: 8, scale: 0.94 }
                  : { opacity: 0, y: 8, scale: 0.94, x: bubbleLayout.relativeLeftPx }
              }
              animate={
                isBottomRightDocked
                  ? { opacity: 1, y: 0, scale: 1 }
                  : { opacity: 1, y: 0, scale: 1, x: bubbleLayout.relativeLeftPx }
              }
              exit={
                isBottomRightDocked
                  ? { opacity: 0, y: 6, scale: 0.94 }
                  : { opacity: 0, y: 6, scale: 0.94, x: bubbleLayout.relativeLeftPx }
              }
              transition={
                isBottomRightDocked
                  ? {
                      opacity: { duration: 0.2, ease: 'easeOut' },
                      y: { duration: 0.22, ease: 'easeOut' },
                      scale: { duration: 0.22, ease: 'easeOut' },
                    }
                  : {
                      opacity: { duration: 0.2, ease: 'easeOut' },
                      y: { duration: 0.22, ease: 'easeOut' },
                      scale: { duration: 0.22, ease: 'easeOut' },
                      x: { duration: legDuration, ease: [0.35, 0.05, 0.65, 0.95] },
                    }
              }
              style={
                isBottomRightDocked
                  ? { width: 'min(352px, calc(100vw - 24px))', willChange: 'transform' }
                  : { width: bubbleLayout.bubbleWidthPx, willChange: 'transform' }
              }
              className={
                isBottomRightDocked
                  ? 'pointer-events-none absolute bottom-full right-0 mb-2 rounded-2xl border-2 border-emerald-400 bg-white/95 px-4 py-3 text-slate-900 shadow-[0_12px_28px_rgba(15,76,129,0.2)] backdrop-blur-md origin-bottom-right'
                  : 'pointer-events-none absolute bottom-full left-0 mb-2 rounded-2xl border-2 border-emerald-400 bg-white/95 px-4 py-3 text-slate-900 shadow-[0_12px_28px_rgba(15,76,129,0.2)] backdrop-blur-md origin-bottom'
              }
            >
              <div className="flex items-start gap-2.5">
                <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50">
                  <MascotBubbleIcon kind={activeMessage.icon} />
                </div>

                <div className="min-w-0 flex-1 pr-1">
                  <p className="text-xs font-extrabold tracking-wide text-emerald-700">
                    น้องหมอเทค
                  </p>
                  <p
                    data-testid="mortech-mascot-speech-text"
                    className="mt-0.5 text-lg sm:text-xl font-extrabold leading-snug text-slate-900"
                  >
                    {displayText}
                  </p>
                </div>

                <button
                  type="button"
                  data-testid="mortech-mascot-close-bubble"
                  onClick={handleCloseSpeech}
                  aria-label="ซ่อนข้อความน้องหมอเทค"
                  title="ซ่อนข้อความ"
                  className="pointer-events-auto flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50/70 text-emerald-800 hover:bg-emerald-100 hover:text-emerald-950 transition-colors cursor-pointer"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>

              {/* Speech Bubble Pointer Tail tracking Nong MorTech's head */}
              {isBottomRightDocked ? (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -bottom-2 right-9 h-3.5 w-3.5 rotate-45 border-b-2 border-r-2 border-emerald-400 bg-white"
                />
              ) : (
                <motion.div
                  aria-hidden="true"
                  initial={false}
                  animate={{ x: bubbleLayout.tailLeftPx - 7 }}
                  transition={{ x: { duration: legDuration, ease: [0.35, 0.05, 0.65, 0.95] } }}
                  className="pointer-events-none absolute -bottom-2 left-0 h-3.5 w-3.5 rotate-45 border-b-2 border-r-2 border-emerald-400 bg-white"
                />
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Interactive Sea Otter Button (Only the avatar itself captures taps, never empty area) */}
        <button
          type="button"
          data-testid="mortech-mascot-avatar-btn"
          onClick={handleTapMascot}
          aria-label={
            speechVisible
              ? 'น้องหมอเทค กดเพื่อเปลี่ยนคำแนะนำ'
              : 'น้องหมอเทค กดเพื่อเปิดกล่องข้อความคำแนะนำ'
          }
          title={speechVisible ? 'แตะเพื่อดูคำแนะนำถัดไป' : 'แตะเพื่อเปิดข้อความจากน้องหมอเทค'}
          className="pointer-events-auto group relative flex items-center justify-center rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 cursor-pointer"
        >
          {/* Subtle restore indicator pill when speech bubble is minimized */}
          {!speechVisible && (
            <span
              data-testid="mortech-mascot-minimized-pill"
              className="animate-float-gentle absolute -top-1 -right-1 z-10 flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-gradient-to-br from-[#34D399] via-[#0EA5E9] to-[#0F4C81] text-white shadow-md shadow-emerald-400/35 transition-transform group-hover:scale-115"
            >
              <MessageCircle className="h-4 w-4" aria-hidden="true" />
            </span>
          )}

          <motion.div
            animate={{ scaleX: facing }}
            transition={{ duration: 0.22, ease: 'easeOut' }}
            style={{ willChange: 'transform' }}
            className="transition-transform group-hover:scale-105 group-active:scale-95"
          >
            <MorTechSeaOtterSvg phase={phase} idlePose={idlePose} />
          </motion.div>
        </button>
      </motion.div>
    </MotionConfig>
  );
});

export default MorTechMascot;
