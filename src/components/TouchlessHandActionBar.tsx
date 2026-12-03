import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  HandLandmarker,
  NormalizedLandmark,
  PoseLandmarker,
} from '@mediapipe/tasks-vision';
import { selectClinicalCameraDeviceId } from '@drtechcares/face-client';
import type { ClinicalLang } from '@drtechcares/clinical-i18n';
import { Camera, RefreshCw } from 'lucide-react';
import {
  getCachedHandLandmarker,
  getCachedPoseLandmarker,
  getNextMonotonicHandDetectTs,
  getNextMonotonicPoseDetectTs,
  type VisionDelegate,
} from '../lib/biometricVisionCache';
import { playGameSfx } from '../lib/gameUiSfx';
import {
  ALL_TOUCHLESS_HAND_GESTURES,
  TOUCHLESS_ACTION_HOLD_MS,
  TouchlessHandActionTracker,
  getTouchlessGestureCopy,
  resolveDetectedHandGesture,
  type DetectedHandGestureState,
  type TouchlessHandGesture,
} from '../lib/touchlessHandActionController';

const INFERENCE_CANVAS_W = 256;
const HAND_DETECT_INTERVAL_MS = 55;
const POSE_FALLBACK_INTERVAL_MS = 95;

export interface TouchlessHandActionSessionHandle {
  enabled: boolean;
  activeLayerKey: string;
  cameraReady: boolean;
  detectorReady: boolean;
  cameraUnavailable: boolean;
  detectedGesture: DetectedHandGestureState;
  waitingForHandLower: boolean;
  stream: MediaStream | null;
  registerProgressBar: (
    layerKey: string,
    gesture: TouchlessHandGesture,
    el: HTMLSpanElement | null,
  ) => void;
  registerProgressLabel: (
    layerKey: string,
    gesture: TouchlessHandGesture,
    el: HTMLSpanElement | null,
  ) => void;
}

export interface UseTouchlessHandActionSessionOptions {
  enabled: boolean;
  activeLayerKey: string;
  allowedGestures: readonly TouchlessHandGesture[];
  onTriggerGesture: (gesture: TouchlessHandGesture) => void;
  holdMs?: number;
}

/**
 * Single-stream, zero-lag 60FPS touchless hand-raise session shared seamlessly across
 * Screen 1 (Completed Today) and Screen 2 (Progress Summary Modal):
 * - Opens ONE lightweight 640x360 camera stream and keeps cached singleton Hand/Pose detectors warm.
 * - Runs HandLandmarker on a tiny 256x144 canvas at ~18Hz outside RAF (PoseLandmarker only runs
 *   as a distant-user fallback when 0 hands are visible).
 * - Animates button progress fills & percentage labels at silky 60FPS via direct DOM transforms
 *   (ZERO React setState per frame).
 */
export function useTouchlessHandActionSession({
  enabled,
  activeLayerKey,
  allowedGestures,
  onTriggerGesture,
  holdMs = TOUCHLESS_ACTION_HOLD_MS,
}: UseTouchlessHandActionSessionOptions): TouchlessHandActionSessionHandle {
  const [cameraReady, setCameraReady] = useState(false);
  const [detectorReady, setDetectorReady] = useState(false);
  const [cameraUnavailable, setCameraUnavailable] = useState(false);
  const [detectedGesture, setDetectedGesture] = useState<DetectedHandGestureState>('none');
  const [waitingForHandLower, setWaitingForHandLower] = useState(false);
  const [stream, setStream] = useState<MediaStream | null>(null);

  const activeLayerKeyRef = useRef(activeLayerKey);
  const allowedGesturesRef = useRef<readonly TouchlessHandGesture[]>(allowedGestures);
  const onTriggerRef = useRef(onTriggerGesture);
  const trackerRef = useRef<TouchlessHandActionTracker | null>(null);

  activeLayerKeyRef.current = activeLayerKey;
  allowedGesturesRef.current = allowedGestures;
  onTriggerRef.current = onTriggerGesture;

  // Direct DOM element registries keyed by `${layerKey}:${gesture}` for 0-re-render 60FPS progress fills
  const barElementsRef = useRef<Map<string, HTMLSpanElement>>(new Map());
  const labelElementsRef = useRef<Map<string, HTMLSpanElement>>(new Map());

  const resetAllDomProgress = useCallback(() => {
    barElementsRef.current.forEach((el) => {
      el.style.transform = 'scaleX(0)';
    });
    labelElementsRef.current.forEach((el) => {
      el.textContent = '';
    });
  }, []);

  const registerProgressBar = useCallback(
    (layerKey: string, gesture: TouchlessHandGesture, el: HTMLSpanElement | null) => {
      const key = `${layerKey}:${gesture}`;
      if (el) {
        barElementsRef.current.set(key, el);
        el.style.transform = 'scaleX(0)';
      } else {
        barElementsRef.current.delete(key);
      }
    },
    [],
  );

  const registerProgressLabel = useCallback(
    (layerKey: string, gesture: TouchlessHandGesture, el: HTMLSpanElement | null) => {
      const key = `${layerKey}:${gesture}`;
      if (el) {
        labelElementsRef.current.set(key, el);
      } else {
        labelElementsRef.current.delete(key);
      }
    },
    [],
  );

  // Whenever switching between Screen 1 and Screen 2, reset hold state and require brief hand lower
  // so the raised hand that opened/closed the modal never accidentally triggers the next screen.
  const prevLayerRef = useRef(activeLayerKey);
  useEffect(() => {
    if (prevLayerRef.current !== activeLayerKey) {
      prevLayerRef.current = activeLayerKey;
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      trackerRef.current?.reset(now, true);
      resetAllDomProgress();
      setDetectedGesture('none');
      setWaitingForHandLower(true);
    }
  }, [activeLayerKey, resetAllDomProgress]);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') {
      setCameraReady(false);
      setDetectorReady(false);
      setCameraUnavailable(false);
      setDetectedGesture('none');
      setWaitingForHandLower(false);
      setStream(null);
      resetAllDomProgress();
      return;
    }

    let active = true;
    let localStream: MediaStream | null = null;
    let hiddenVideo: HTMLVideoElement | null = null;
    let offscreenCanvas: HTMLCanvasElement | null = null;
    let rafId = 0;
    let handLandmarker: HandLandmarker | null = null;
    let handDelegate: VisionDelegate = 'CPU';
    let poseLandmarker: PoseLandmarker | null = null;
    let poseDelegate: VisionDelegate = 'CPU';
    let inferInFlight = false;
    let lastHandInferAt = 0;
    let lastPoseInferAt = 0;
    let lastVideoTime = -1;
    let lastRafAt = 0;
    let latestDetected: DetectedHandGestureState = 'none';
    let lastUiDetected: DetectedHandGestureState = 'none';
    let lastUiWaiting = false;

    const tracker = new TouchlessHandActionTracker({ holdMs });
    trackerRef.current = tracker;
    // Brief initial neutral-hand guard so a hand raised at the end of a rehab exercise doesn't auto-fire
    tracker.reset(performance.now(), true);
    lastUiWaiting = true;
    setWaitingForHandLower(true);

    const cleanup = () => {
      active = false;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (localStream) {
        localStream.getTracks().forEach((track) => track.stop());
        localStream = null;
      }
      if (hiddenVideo) {
        try {
          hiddenVideo.pause();
          hiddenVideo.srcObject = null;
        } catch {
          // Ignore video teardown errors
        }
        hiddenVideo = null;
      }
      handLandmarker = null;
      poseLandmarker = null;
      trackerRef.current = null;
      resetAllDomProgress();
    };

    const startSession = async () => {
      try {
        if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
          if (active) setCameraUnavailable(true);
          return;
        }

        const warmHandPromise = getCachedHandLandmarker({ numHands: 2, minConfidence: 0.35 });
        const warmPosePromise = getCachedPoseLandmarker({ numPoses: 1 });

        let preferredCameraId: string | undefined;
        try {
          preferredCameraId =
            window.localStorage.getItem('drtech_preferred_camera_id') || undefined;
        } catch {
          preferredCameraId = undefined;
        }
        const deviceId = await selectClinicalCameraDeviceId(preferredCameraId).catch(
          () => preferredCameraId ?? null,
        );
        if (!active) return;

        const constraintsChain: MediaTrackConstraints[] = deviceId
          ? [
              {
                deviceId: { ideal: deviceId },
                width: { ideal: 640 },
                height: { ideal: 360 },
                frameRate: { ideal: 30 },
              },
              { deviceId: { ideal: deviceId } },
              { width: { ideal: 640 }, height: { ideal: 360 }, facingMode: 'user' },
            ]
          : [
              {
                width: { ideal: 640 },
                height: { ideal: 360 },
                frameRate: { ideal: 30 },
                facingMode: 'user',
              },
              { facingMode: 'user' },
            ];

        for (const vc of constraintsChain) {
          try {
            localStream = await navigator.mediaDevices.getUserMedia({ video: vc, audio: false });
            break;
          } catch {
            // Try next fallback constraint
          }
        }
        if (!localStream) {
          localStream = await navigator.mediaDevices
            .getUserMedia({ video: true, audio: false })
            .catch(() => null);
        }
        if (!active) {
          cleanup();
          return;
        }
        if (!localStream) {
          setCameraUnavailable(true);
          return;
        }

        hiddenVideo = document.createElement('video');
        hiddenVideo.muted = true;
        hiddenVideo.playsInline = true;
        hiddenVideo.autoplay = true;
        hiddenVideo.srcObject = localStream;
        await hiddenVideo.play().catch(() => undefined);
        if (!active) {
          cleanup();
          return;
        }

        setStream(localStream);
        setCameraReady(true);
        setCameraUnavailable(false);

        const [handRes, poseRes] = await Promise.allSettled([warmHandPromise, warmPosePromise]);
        if (!active) {
          cleanup();
          return;
        }
        if (handRes.status === 'fulfilled') {
          handLandmarker = handRes.value.instance;
          handDelegate = handRes.value.delegate;
        }
        if (poseRes.status === 'fulfilled') {
          poseLandmarker = poseRes.value.instance;
          poseDelegate = poseRes.value.delegate;
        }
        if (!handLandmarker && !poseLandmarker) {
          setCameraUnavailable(true);
          return;
        }
        setDetectorReady(true);

        const getDownscaledCanvas = (v: HTMLVideoElement): HTMLVideoElement | HTMLCanvasElement => {
          if (!offscreenCanvas) {
            offscreenCanvas = document.createElement('canvas');
          }
          const rawW = v.videoWidth || 640;
          const rawH = v.videoHeight || 360;
          const offW = INFERENCE_CANVAS_W;
          const offH = Math.max(120, Math.round((offW * rawH) / Math.max(1, rawW)));
          if (offscreenCanvas.width !== offW || offscreenCanvas.height !== offH) {
            offscreenCanvas.width = offW;
            offscreenCanvas.height = offH;
          }
          const ctx = offscreenCanvas.getContext('2d', { alpha: false });
          if (ctx) {
            ctx.drawImage(v, 0, 0, offW, offH);
            return offscreenCanvas;
          }
          return v;
        };

        const runAsyncGestureInference = (v: HTMLVideoElement, nowMs: number) => {
          if (!active || inferInFlight || v.readyState < 2 || v.videoWidth <= 0) return;
          inferInFlight = true;
          lastHandInferAt = nowMs;
          lastVideoTime = v.currentTime;
          const downscaled = getDownscaledCanvas(v);

          window.setTimeout(() => {
            try {
              if (!active) return;
              let hands: NormalizedLandmark[][] = [];
              let pose: NormalizedLandmark[] | null = null;

              if (handLandmarker) {
                try {
                  const handTs = getNextMonotonicHandDetectTs(performance.now());
                  const src = handDelegate === 'GPU' && downscaled ? downscaled : downscaled;
                  hands = handLandmarker.detectForVideo(src, handTs).landmarks ?? [];
                } catch {
                  hands = [];
                }
              }

              // Zero-lag optimization: only run PoseLandmarker when HandLandmarker sees < 2 hands
              // (handles distant seated users > 1.8m or second arm rising off-angle without 2x model cost).
              if (
                poseLandmarker &&
                hands.length < 2 &&
                nowMs - lastPoseInferAt >= POSE_FALLBACK_INTERVAL_MS
              ) {
                lastPoseInferAt = nowMs;
                try {
                  const poseTs = getNextMonotonicPoseDetectTs(performance.now());
                  const poseSrc = poseDelegate === 'GPU' ? downscaled : downscaled;
                  const pRes = poseLandmarker.detectForVideo(poseSrc, poseTs);
                  pose = pRes.landmarks?.[0] ?? null;
                } catch {
                  pose = null;
                }
              }

              const classified = resolveDetectedHandGesture(hands, pose);
              latestDetected = classified.gesture;
            } finally {
              inferInFlight = false;
            }
          }, 0);
        };

        const loop = (frameNow: number) => {
          if (!active) return;
          const dtMs = lastRafAt > 0 ? Math.min(100, Math.max(1, frameNow - lastRafAt)) : 16;
          lastRafAt = frameNow;

          // Dispatch lightweight non-blocking gesture inference at ~18Hz
          if (
            hiddenVideo &&
            hiddenVideo.readyState >= 2 &&
            !inferInFlight &&
            frameNow - lastHandInferAt >= HAND_DETECT_INTERVAL_MS &&
            (hiddenVideo.currentTime !== lastVideoTime || frameNow - lastHandInferAt >= 120)
          ) {
            runAsyncGestureInference(hiddenVideo, frameNow);
          }

          // Advance 60FPS pure state machine & paint DOM progress bars with zero React re-renders
          const stepRes = tracker.step({
            detectedGesture: latestDetected,
            allowedGestures: allowedGesturesRef.current,
            nowMs: frameNow,
            dtMs,
          });

          const currentLayer = activeLayerKeyRef.current;
          for (const g of ALL_TOUCHLESS_HAND_GESTURES) {
            const pct = stepRes.progress[g];
            const barEl = barElementsRef.current.get(`${currentLayer}:${g}`);
            if (barEl) {
              barEl.style.transform = `scaleX(${pct.toFixed(4)})`;
            }
            const labelEl = labelElementsRef.current.get(`${currentLayer}:${g}`);
            if (labelEl) {
              const rounded = Math.round(pct * 100);
              labelEl.textContent = rounded >= 5 ? `${rounded}%` : '';
            }
          }

          // Only update React UI state when discrete badge state actually changes
          if (stepRes.activeGesture !== lastUiDetected) {
            lastUiDetected = stepRes.activeGesture;
            setDetectedGesture(stepRes.activeGesture);
          }
          if (stepRes.waitingForHandLower !== lastUiWaiting) {
            lastUiWaiting = stepRes.waitingForHandLower;
            setWaitingForHandLower(stepRes.waitingForHandLower);
          }

          if (stepRes.triggeredGesture) {
            playGameSfx('unlock');
            onTriggerRef.current(stepRes.triggeredGesture);
          }

          if (active) {
            rafId = requestAnimationFrame(loop);
          }
        };

        rafId = requestAnimationFrame(loop);
      } catch {
        if (active) setCameraUnavailable(true);
      }
    };

    void startSession();
    return cleanup;
  }, [enabled, holdMs, resetAllDomProgress]);

  return useMemo(
    () => ({
      enabled,
      activeLayerKey,
      cameraReady,
      detectorReady,
      cameraUnavailable,
      detectedGesture,
      waitingForHandLower,
      stream,
      registerProgressBar,
      registerProgressLabel,
    }),
    [
      enabled,
      activeLayerKey,
      cameraReady,
      detectorReady,
      cameraUnavailable,
      detectedGesture,
      waitingForHandLower,
      stream,
      registerProgressBar,
      registerProgressLabel,
    ],
  );
}

/** Crisp inline SVG Hand Icon (Zero Unicode emojis, mirrored accurately for left/right/both). */
export function HandGestureIcon({
  gesture,
  className = 'h-5 w-5',
}: {
  gesture: TouchlessHandGesture;
  className?: string;
}) {
  const singleHandPath = (
    <path
      d="M11 3.5a1 1 0 0 1 2 0V10h1V4.5a1 1 0 1 1 2 0V11h1V6.5a1 1 0 1 1 2 0v6.8a5.7 5.7 0 0 1-5.7 5.7h-1.6a5.5 5.5 0 0 1-4.8-2.8L4.7 12.6a1.1 1.1 0 0 1 1.7-1.4L8 12.7V5.5a1 1 0 1 1 2 0V10h1V3.5Z"
      fill="currentColor"
    />
  );

  if (gesture === 'both') {
    return (
      <span className="inline-flex items-center gap-0.5 shrink-0" aria-hidden="true">
        <svg viewBox="0 0 24 24" className={`${className} -scale-x-100`}>
          {singleHandPath}
        </svg>
        <svg viewBox="0 0 24 24" className={className}>
          {singleHandPath}
        </svg>
      </span>
    );
  }

  return (
    <svg
      viewBox="0 0 24 24"
      className={`${className} shrink-0 ${gesture === 'left' ? '-scale-x-100' : ''}`}
      aria-hidden="true"
    >
      {singleHandPath}
    </svg>
  );
}

/**
 * Compact live camera preview + gesture status strip placed cleanly above the touchless buttons.
 * Shares the already-open MediaStream from `session.stream` with zero camera restart lag.
 */
export function TouchlessHandStatusBanner({
  session,
  lang = 'th',
  compact = false,
  onReshuffle,
  testId = 'touchless-hand-status-banner',
}: {
  session: TouchlessHandActionSessionHandle;
  lang?: ClinicalLang;
  compact?: boolean;
  onReshuffle?: () => void;
  testId?: string;
}) {
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const v = previewVideoRef.current;
    if (!v || !session.stream) return;
    if (v.srcObject !== session.stream) {
      v.srcObject = session.stream;
    }
    void v.play().catch(() => undefined);
  }, [session.stream]);

  const statusText = (() => {
    if (session.cameraUnavailable) {
      return lang === 'en'
        ? 'Camera unavailable — tap any button directly'
        : lang === 'cn'
          ? '摄像头不可用 — 可直接点击按钮'
          : 'กล้องไม่พร้อมใช้งาน — สามารถแตะปุ่มด้านล่างได้ทันที';
    }
    if (!session.cameraReady || !session.detectorReady) {
      return lang === 'en'
        ? 'Preparing hand-raise sensor...'
        : lang === 'cn'
          ? '正在启动举手识别...'
          : 'กำลังเตรียมกล้องตรวจจับการยกมือ...';
    }
    if (session.waitingForHandLower) {
      return lang === 'en'
        ? 'Lower hands briefly to pick next action'
        : lang === 'cn'
          ? '请先放下双手再选择下一项'
          : 'ลดมือลงสักครู่ แล้วค่อยยกมือเลือกคำสั่ง';
    }
    if (session.detectedGesture !== 'none') {
      return getTouchlessGestureCopy(session.detectedGesture, lang).detectedPrompt;
    }
    return lang === 'en'
      ? 'Touchless mode: raise the assigned hand shown on any button (0.9s)'
      : lang === 'cn'
        ? '免触控模式：举起按钮上显示的对应手势保持 0.9 秒'
        : 'ควบคุมแบบไร้สัมผัส: ยกมือตามป้ายบนปุ่มค้างไว้ ~1 วินาทีเพื่อเลือกอัตโนมัติ';
  })();

  const bannerTone =
    session.detectedGesture === 'left'
      ? 'border-sky-300 bg-sky-50/95 text-sky-950'
      : session.detectedGesture === 'right'
        ? 'border-emerald-300 bg-emerald-50/95 text-emerald-950'
        : session.detectedGesture === 'both'
          ? 'border-amber-300 bg-amber-50/95 text-amber-950'
          : 'border-teal-200/90 bg-gradient-to-r from-teal-50/90 via-sky-50/90 to-emerald-50/90 text-slate-800';

  return (
    <div
      data-testid={testId}
      className={`flex items-center justify-between gap-3 rounded-2xl border-2 transition-colors ${
        compact ? 'px-3 py-2' : 'px-4 py-2.5'
      } ${bannerTone}`}
    >
      <div className="flex items-center gap-3 min-w-0">
        <div
          className={`relative shrink-0 overflow-hidden rounded-xl border-2 border-white shadow-sm bg-slate-900 ${
            compact ? 'h-10 w-16' : 'h-12 w-20'
          }`}
        >
          {session.stream && !session.cameraUnavailable ? (
            <video
              ref={previewVideoRef}
              muted
              playsInline
              autoPlay
              className="h-full w-full object-cover -scale-x-100"
            />
          ) : (
            <div className="h-full w-full flex items-center justify-center text-slate-400">
              <Camera className="h-4 w-4" />
            </div>
          )}
          <span
            className={`absolute top-1 left-1 h-2 w-2 rounded-full ${
              session.detectorReady
                ? 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)]'
                : 'bg-amber-400 animate-pulse'
            }`}
          />
        </div>
        <div className="min-w-0 text-left">
          <div className="flex items-center gap-1.5 text-xs sm:text-sm font-black tracking-tight">
            {session.detectedGesture !== 'none' && (
              <HandGestureIcon gesture={session.detectedGesture} className="h-4 w-4 shrink-0" />
            )}
            <span className="truncate">{statusText}</span>
          </div>
          {!compact && session.detectorReady && (
            <p className="text-[11px] sm:text-xs font-semibold text-slate-600 truncate">
              ระบบสุ่มท่ายกมือใหม่ให้ทุกปุ่มโดยอัตโนมัติ (ซ้าย / ขวา / สองมือ)
            </p>
          )}
        </div>
      </div>

      {onReshuffle && (
        <button
          type="button"
          onClick={onReshuffle}
          title="สุ่มท่ายกมือใหม่"
          className="shrink-0 inline-flex items-center gap-1 rounded-xl border border-slate-300/80 bg-white/85 hover:bg-white px-2.5 py-1.5 text-xs font-extrabold text-slate-700 cursor-pointer transition-colors"
        >
          <RefreshCw className="h-3.5 w-3.5 text-teal-600" />
          <span className="hidden sm:inline">สุ่มท่ามือ</span>
        </button>
      )}
    </div>
  );
}

/**
 * Reusable pill showing the randomized assigned hand gesture + 60FPS live percentage text
 * (percentage updates directly via DOM ref with zero React re-renders).
 */
export function TouchlessGestureBadge({
  gesture,
  layerKey,
  session,
  lang = 'th',
  onDark = false,
  compact = false,
}: {
  gesture: TouchlessHandGesture;
  layerKey: string;
  session: TouchlessHandActionSessionHandle;
  lang?: ClinicalLang;
  onDark?: boolean;
  compact?: boolean;
}) {
  const copy = getTouchlessGestureCopy(gesture, lang);
  const isActive =
    session.activeLayerKey === layerKey &&
    !session.waitingForHandLower &&
    session.detectedGesture === gesture;

  const setLabelRef = useCallback(
    (el: HTMLSpanElement | null) => {
      session.registerProgressLabel(layerKey, gesture, el);
    },
    [session, layerKey, gesture],
  );

  return (
    <span
      data-testid={`hand-gesture-badge-${gesture}`}
      data-gesture={gesture}
      className={`inline-flex items-center gap-1.5 rounded-xl border font-black shrink-0 transition-transform ${
        compact ? 'px-2.5 py-1 text-xs sm:text-sm' : 'px-3 py-1.5 text-sm sm:text-base'
      } ${onDark ? copy.badgeOnDarkClass : copy.badgeClass} ${
        isActive ? 'scale-105 shadow-sm' : ''
      }`}
    >
      <HandGestureIcon gesture={gesture} className={compact ? 'h-4 w-4' : 'h-5 w-5'} />
      <span>{copy.shortLabel}</span>
      <span ref={setLabelRef} className="tabular-nums font-black empty:hidden" />
    </span>
  );
}

/**
 * GPU-only 60FPS background progress fill bar placed inside any `relative overflow-hidden` button.
 */
export function TouchlessGestureProgressFill({
  gesture,
  layerKey,
  session,
  onDark = false,
}: {
  gesture: TouchlessHandGesture;
  layerKey: string;
  session: TouchlessHandActionSessionHandle;
  onDark?: boolean;
}) {
  const copy = getTouchlessGestureCopy(gesture, langFallback());
  const setBarRef = useCallback(
    (el: HTMLSpanElement | null) => {
      session.registerProgressBar(layerKey, gesture, el);
    },
    [session, layerKey, gesture],
  );

  return (
    <span
      ref={setBarRef}
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 origin-left will-change-transform ${
        onDark ? 'bg-white/30' : copy.fillBarClass
      }`}
      style={{ transform: 'scaleX(0)' }}
    />
  );
}

function langFallback(): ClinicalLang {
  return 'th';
}

