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
export const MOR_TECH_OTTER_3D_TALKING_SRC = '/mascot/otter-3d-talking.png';
export const MOR_TECH_OTTER_3D_WAI_SRC = '/mascot/otter-3d-wai.png';
export const MOR_TECH_OTTER_3D_CHEER_SRC = '/mascot/otter-3d-cheer.png';
export const MOR_TECH_OTTER_3D_HEART_SRC = '/mascot/otter-3d-heart.png';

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
      text: 'สวัสดีครับ ยินดีต้อนรับสู่ หมอเทค ชูมือ 2 ข้างค้างไว้ 3 วินาที เพื่อเริ่มใช้งานได้เลยครับ',
      icon: 'hand',
    },
    {
      id: 'standby-wake-2',
      text: 'พร้อมฟื้นฟูร่างกายวันนี้หรือยังครับ ยกมือทั้ง 2 ข้างหน้ากล้องเพื่อปลุกตู้ได้เลยครับ',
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
        text: 'Hello! Welcome to MorTech. Raise both hands for 3 seconds to start touch-free.',
        icon: 'hand',
      },
      {
        id: 'standby-en-2',
        text: 'Ready for today? Hold both hands up in front of the camera to wake the kiosk.',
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
        text: '您好，欢迎来到 MorTech。请举起双手保持 3 秒即可免接触启动。',
        icon: 'hand',
      },
      {
        id: 'standby-cn-2',
        text: '准备好今天的康复训练了吗？面向镜头举起双手即可唤醒设备。',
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
 * High-detail 3D Pixar-style "Nong MorTech" sea otter companion (`waving`, `wai`, `cheer`, `heart`, & `walking`)
 * driven by GPU-composited perspective, 3D turn (`rotateY`), stride/cheer bounce, and contact shadow.
 */
const MorTechSeaOtterSvg = memo(function MorTechSeaOtterSvg({
  phase,
  idlePose = 'waving',
}: MorTechSeaOtterSvgProps) {
  const isWalking = phase === 'walking';
  const isWaving = phase === 'waving';
  const useLiveRig = isWaving && idlePose === 'waving';
  const activeSrc = isWalking ? MOR_TECH_OTTER_3D_WALKING_SRC : IDLE_POSE_SRC[idlePose];

  const poseMotion = isWalking
    ? {
        y: [0, -7, 0, -5, 0],
        rotateZ: [-4, 5, -4],
        rotateY: [-10, 10, -10],
        rotateX: [0, 0, 0],
        scaleX: [1.03, 0.96, 1.03],
        scaleY: [0.97, 1.04, 0.97],
      }
    : isWaving && idlePose === 'wai'
      ? {
          y: [0, 3, -2, 0],
          rotateX: [0, 10, 0],
          rotateY: [-6, 6, -6],
          rotateZ: [-2, 2, -2],
          scaleX: [1, 1.02, 1],
          scaleY: [1, 0.98, 1],
        }
      : isWaving && idlePose === 'cheer'
        ? {
            y: [0, -11, 0, -8, 0],
            rotateX: [0, -4, 0],
            rotateY: [-12, 12, -12],
            rotateZ: [-5, 5, -4, 4, 0],
            scaleX: [1.04, 0.95, 1.03, 0.97, 1],
            scaleY: [0.96, 1.06, 0.97, 1.04, 1],
          }
        : isWaving && idlePose === 'heart'
          ? {
              y: [0, -5, 0],
              rotateX: [0, -3, 0],
              rotateY: [-14, 14, -14],
              rotateZ: [-4, 4, -4],
              scaleX: [1, 1.04, 1],
              scaleY: [1, 1.04, 1],
            }
          : isWaving
            ? {
                y: [0, -4, 0],
                rotateX: [0, 0, 0],
                rotateZ: [-3, 4, -3],
                rotateY: [-12, 12, -12],
                scaleX: [1, 1.04, 1],
                scaleY: [1, 1.04, 1],
              }
            : { y: 0, rotateX: 0, rotateZ: 0, rotateY: 0, scaleX: 1, scaleY: 1 };

  const poseDurationSec = isWalking
    ? 0.56
    : idlePose === 'cheer'
      ? 1.15
      : idlePose === 'wai'
        ? 1.6
        : idlePose === 'heart'
          ? 1.45
          : 1.5;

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
            ? { scaleX: [1, 0.78, 1, 0.84, 1], opacity: [0.34, 0.18, 0.34, 0.22, 0.34] }
            : { scaleX: [1, 0.92, 1], opacity: [0.3, 0.22, 0.3] }
        }
        transition={
          isWalking || isWaving
            ? { duration: poseDurationSec, repeat: Infinity, ease: 'easeInOut' }
            : { duration: 0.25 }
        }
      />

      {/* 3D Perspective / Hierarchical Skeletal Sea Otter Character */}
      {useLiveRig ? (
        <div
          className="relative h-full w-full pointer-events-none"
          style={{
            filter:
              'drop-shadow(0 10px 14px rgba(15, 76, 129, 0.30)) drop-shadow(0 2px 5px rgba(16, 185, 129, 0.22))',
          }}
        >
          <DoctorOtterLiveRig speaking={false} energetic={false} />
        </div>
      ) : (
        <motion.div
          className="relative h-full w-full pointer-events-none"
          style={{
            transformStyle: 'preserve-3d',
            transformOrigin: '50% 88%',
            willChange: 'transform',
          }}
          animate={poseMotion}
          transition={
            isWalking || isWaving
              ? { duration: poseDurationSec, repeat: Infinity, ease: 'easeInOut' }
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
      )}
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
  className = '',
}: MorTechMascotProps) {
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
  }, [bounds.canPatrol, bounds.maxX, bounds.midX, bounds.minX, bounds.travelDistance, hidden]);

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

  return (
    <MotionConfig reducedMotion="never">
      <motion.div
        data-testid="mortech-mascot-companion"
        data-mode={mode}
        data-phase={phase}
        data-facing={facing === 1 ? 'right' : 'left'}
        initial={false}
        animate={{ x: targetX }}
        transition={{
          x: {
            duration: legDuration,
            ease: 'linear',
          },
        }}
        style={{ width: MOR_TECH_MASCOT_WIDTH_PX, willChange: 'transform' }}
        onClick={(e) => e.stopPropagation()}
        className={`fixed bottom-3 left-0 z-40 pointer-events-auto select-none ${className}`}
      >
        {/* Context-Aware High-Contrast Speech Bubble (Always Upright, Convex-Clamped Inside Viewport) */}
        <AnimatePresence initial={false}>
          {speechVisible && (
            <motion.div
              key={`${mode}-${activeMessage.id}`}
              data-testid="mortech-mascot-speech-bubble"
              initial={{ opacity: 0, y: 8, scale: 0.94, x: bubbleLayout.relativeLeftPx }}
              animate={{ opacity: 1, y: 0, scale: 1, x: bubbleLayout.relativeLeftPx }}
              exit={{ opacity: 0, y: 6, scale: 0.94, x: bubbleLayout.relativeLeftPx }}
              transition={{
                opacity: { duration: 0.2, ease: 'easeOut' },
                y: { duration: 0.22, ease: 'easeOut' },
                scale: { duration: 0.22, ease: 'easeOut' },
                x: { duration: legDuration, ease: 'linear' },
              }}
              style={{ width: bubbleLayout.bubbleWidthPx, willChange: 'transform' }}
              className="absolute bottom-full left-0 mb-2 rounded-2xl border-2 border-emerald-400 bg-white/98 px-4 py-3 text-slate-900 shadow-[0_12px_28px_rgba(15,76,129,0.2)] backdrop-blur-md origin-bottom"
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
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50/70 text-emerald-800 hover:bg-emerald-100 hover:text-emerald-950 transition-colors cursor-pointer"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>

              {/* Speech Bubble Pointer Tail tracking Nong MorTech's head */}
              <motion.div
                aria-hidden="true"
                initial={false}
                animate={{ x: bubbleLayout.tailLeftPx - 7 }}
                transition={{ x: { duration: legDuration, ease: 'linear' } }}
                className="absolute -bottom-2 left-0 h-3.5 w-3.5 rotate-45 border-b-2 border-r-2 border-emerald-400 bg-white"
              />
            </motion.div>
          )}
        </AnimatePresence>

        {/* Interactive Sea Otter Button (Flips smoothly via scaleX on facing change) */}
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
          className="group relative flex items-center justify-center rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 cursor-pointer"
        >
          {/* Subtle restore indicator pill when speech bubble is minimized */}
          {!speechVisible && (
            <span
              data-testid="mortech-mascot-minimized-pill"
              className="absolute -top-1 -right-1 z-10 flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-emerald-500 text-white shadow-md transition-transform group-hover:scale-110"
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
