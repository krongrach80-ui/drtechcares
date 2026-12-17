import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  FaceLandmarker,
  HandLandmarker,
  NormalizedLandmark,
  PoseLandmarker,
} from '@mediapipe/tasks-vision';
import {
  computeEyeRollAngleDeg,
  evaluateLivenessAndPose,
  extractGeometricAnthropometricRatios,
  selectClinicalCameraDeviceId,
} from '@drtechcares/face-client';
import type { ClinicalLang } from '@drtechcares/clinical-i18n';
import { Camera, RefreshCw } from 'lucide-react';
import {
  getCachedHandLandmarker,
  getCachedPoseLandmarker,
  getCachedPrimaryFaceLandmarker,
  getNextMonotonicHandDetectTs,
  getNextMonotonicPoseDetectTs,
  getNextMonotonicVideoDetectTs,
} from '../lib/biometricVisionCache';
import {
  BIOMETRIC_ENGINE_ID,
  captureCanonicalFaceSnapshot,
  extractCanonicalFaceDescriptor,
} from '../lib/biometricEngine';
import { computeBoundingBoxFromLandmarks } from '../lib/faceMatcher';
import {
  CONFIRM_OWNER_ANCHOR_HOLD_MS,
  computeObjectCoverLayout,
  computeOwnerFaceBoxMetrics,
  isPoseSkeletonLinkedToOwnerFace,
  selectOwnerAnchoredFace,
  smoothOwnerFaceBoxMetrics,
  verifyOwnerFace1to1,
  type OwnerBiometricTemplate,
  type OwnerBoundHandEvaluation,
  type OwnerFaceBoxMetrics,
  type OwnerLockStatus,
} from '../lib/ownerBiometricLock';
import { playGameSfx } from '../lib/gameUiSfx';
import {
  ALL_TOUCHLESS_HAND_GESTURES,
  TOUCHLESS_ACTION_HOLD_MS,
  TouchlessHandActionTracker,
  formatTouchlessOwnerGuardText,
  getTouchlessGestureCopy,
  resolveDetectedHandGesture,
  resolveOwnerGatedTouchlessGesture,
  type DetectedHandGestureState,
  type TouchlessHandGesture,
} from '../lib/touchlessHandActionController';

const INFERENCE_CANVAS_W = 256;
const OWNER_LOCK_INFERENCE_CANVAS_W = 384;
const PREVIEW_CANVAS_W = 160;
const PREVIEW_CANVAS_H = 96;
const HAND_DETECT_INTERVAL_MS = 55;
const POSE_FALLBACK_INTERVAL_MS = 95;

export const TouchlessOwnerBiometricsContext = createContext<OwnerBiometricTemplate | null>(null);

export function useTouchlessOwnerBiometrics(): OwnerBiometricTemplate | null {
  return useContext(TouchlessOwnerBiometricsContext);
}

export interface TouchlessHandActionSessionHandle {
  enabled: boolean;
  activeLayerKey: string;
  cameraReady: boolean;
  detectorReady: boolean;
  cameraUnavailable: boolean;
  detectedGesture: DetectedHandGestureState;
  waitingForHandLower: boolean;
  stream: MediaStream | null;
  ownerLockEnabled: boolean;
  ownerVerified: boolean;
  ownerVerifying: boolean;
  ownerName: string | null;
  ownerGuardStatus: OwnerLockStatus | null;
  ownerGuardBlocked: boolean;
  ownerGuardText: string | null;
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
  registerPreviewCanvas: (el: HTMLCanvasElement | null) => void;
}

export interface UseTouchlessHandActionSessionOptions {
  enabled: boolean;
  activeLayerKey: string;
  allowedGestures: readonly TouchlessHandGesture[];
  onTriggerGesture: (gesture: TouchlessHandGesture) => void;
  holdMs?: number;
  ownerBiometrics?: OwnerBiometricTemplate | null;
  /**
   * When true and there is a single allowed gesture on the screen, raising EITHER
   * left hand, right hand, or both hands smoothly advances & triggers that action
   * (still strictly gated by Account Owner 1:1 Face + Intruder-Hand Lock).
   */
  acceptAnyHandForSingleAction?: boolean;
}

/**
 * Single-stream, zero-lag 60FPS touchless hand-raise session shared seamlessly across
 * Screen 1 (Completed Today) and Screen 2 (Progress Summary Modal), plus Overview Start & Minigame Summary:
 * - Opens ONE lightweight 640x360 camera stream and keeps cached singleton Face/Hand/Pose detectors warm.
 * - When owner biometrics are present via props or `TouchlessOwnerBiometricsContext`, enforces
 *   real-time 1:1 Face ID verification + anatomical wingspan locking (`evaluateOwnerBoundKinematicHands`)
 *   so only the verified account owner can raise hands and fill button progress bars.
 * - Animates button progress fills & percentage labels at silky 60FPS via direct DOM transforms
 *   (ZERO React setState per frame).
 */
export function useTouchlessHandActionSession({
  enabled,
  activeLayerKey,
  allowedGestures,
  onTriggerGesture,
  holdMs = TOUCHLESS_ACTION_HOLD_MS,
  ownerBiometrics,
  acceptAnyHandForSingleAction = false,
}: UseTouchlessHandActionSessionOptions): TouchlessHandActionSessionHandle {
  const contextOwnerBiometrics = useTouchlessOwnerBiometrics();
  const effectiveOwnerBiometrics =
    ownerBiometrics !== undefined ? ownerBiometrics : contextOwnerBiometrics;
  const ownerLockEnabled = Boolean(effectiveOwnerBiometrics);
  const ownerName = effectiveOwnerBiometrics?.fullName ?? null;
  const ownerTemplatePatientId = effectiveOwnerBiometrics?.patientId ?? null;
  const ownerTemplateMasterLen = effectiveOwnerBiometrics?.masterEmbedding.length ?? 0;

  const [cameraReady, setCameraReady] = useState(false);
  const [detectorReady, setDetectorReady] = useState(false);
  const [cameraUnavailable, setCameraUnavailable] = useState(false);
  const [detectedGesture, setDetectedGesture] = useState<DetectedHandGestureState>('none');
  const [waitingForHandLower, setWaitingForHandLower] = useState(false);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [ownerVerified, setOwnerVerified] = useState(false);
  const [ownerVerifying, setOwnerVerifying] = useState(false);
  const [ownerGuardStatus, setOwnerGuardStatus] = useState<OwnerLockStatus | null>(null);
  const [ownerGuardBlocked, setOwnerGuardBlocked] = useState(false);
  const [ownerGuardText, setOwnerGuardText] = useState<string | null>(null);

  const activeLayerKeyRef = useRef(activeLayerKey);
  const allowedGesturesRef = useRef<readonly TouchlessHandGesture[]>(allowedGestures);
  const acceptAnyHandRef = useRef<boolean>(acceptAnyHandForSingleAction);
  const onTriggerRef = useRef(onTriggerGesture);
  const ownerBiometricsRef = useRef<OwnerBiometricTemplate | null>(effectiveOwnerBiometrics);
  const trackerRef = useRef<TouchlessHandActionTracker | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);

  activeLayerKeyRef.current = activeLayerKey;
  allowedGesturesRef.current = allowedGestures;
  acceptAnyHandRef.current = acceptAnyHandForSingleAction;
  onTriggerRef.current = onTriggerGesture;
  ownerBiometricsRef.current = effectiveOwnerBiometrics;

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

  const registerPreviewCanvas = useCallback((el: HTMLCanvasElement | null) => {
    previewCanvasRef.current = el;
  }, []);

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
      setOwnerVerified(false);
      setOwnerVerifying(false);
      setOwnerGuardStatus(null);
      setOwnerGuardBlocked(false);
      setOwnerGuardText(null);
      resetAllDomProgress();
      return;
    }

    const activeTemplate = ownerBiometricsRef.current;
    const ownerLockActive = Boolean(activeTemplate);
    const hasOwnerEmbedding = (activeTemplate?.masterEmbedding.length ?? 0) > 0;

    let active = true;
    let localStream: MediaStream | null = null;
    let hiddenVideo: HTMLVideoElement | null = null;
    let offscreenCanvas: HTMLCanvasElement | null = null;
    let snapCanvas: HTMLCanvasElement | null = null;
    let rafId = 0;
    let faceLandmarker: FaceLandmarker | null = null;
    let handLandmarker: HandLandmarker | null = null;
    let poseLandmarker: PoseLandmarker | null = null;
    let inferInFlight = false;
    let lastHandInferAt = 0;
    let lastPoseInferAt = 0;
    let lastVideoTime = -1;
    let lastRafAt = 0;
    let latestDetected: DetectedHandGestureState = 'none';
    let lastUiDetected: DetectedHandGestureState = 'none';
    let lastUiWaiting = false;

    let ownerRawFaceBox: { x: number; y: number; width: number; height: number } | null = null;
    let ownerLastSeenAt = 0;
    let faceCycle = 0;
    let embedInFlight = false;
    let cachedOwnerVerified = false;
    let hasCompletedFirstVerify = !hasOwnerEmbedding;
    let cachedFaceCount = 0;
    let cachedFaceBox: OwnerFaceBoxMetrics | null = null;
    let cachedExtraFaceBoxes: OwnerFaceBoxMetrics[] = [];
    let smoothedFaceBox: OwnerFaceBoxMetrics | null = null;
    let cachedPose: NormalizedLandmark[] | null = null;
    let cachedPoseCount = 0;
    let cachedPoseAt = 0;
    let cachedHandEval: OwnerBoundHandEvaluation | null = null;

    let latestOwnerVerified = false;
    let latestOwnerVerifying = ownerLockActive && hasOwnerEmbedding;
    let latestOwnerStatus: OwnerLockStatus | null = ownerLockActive ? 'NO_OWNER_FACE' : null;
    let latestOwnerBlocked = ownerLockActive;
    let latestOwnerAlertText: string | null =
      ownerLockActive && activeTemplate
        ? formatTouchlessOwnerGuardText(
            'NO_OWNER_FACE',
            hasOwnerEmbedding,
            activeTemplate.fullName,
            'th',
          )
        : null;

    let lastUiOwnerVerified = latestOwnerVerified;
    let lastUiOwnerVerifying = latestOwnerVerifying;
    let lastUiOwnerStatus: OwnerLockStatus | null = latestOwnerStatus;
    let lastUiOwnerBlocked = latestOwnerBlocked;
    let lastUiOwnerText: string | null = latestOwnerAlertText;

    setOwnerVerified(latestOwnerVerified);
    setOwnerVerifying(latestOwnerVerifying);
    setOwnerGuardStatus(latestOwnerStatus);
    setOwnerGuardBlocked(latestOwnerBlocked);
    setOwnerGuardText(latestOwnerAlertText);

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
      if (previewCanvasRef.current) {
        const pCtx = previewCanvasRef.current.getContext('2d');
        pCtx?.clearRect(0, 0, previewCanvasRef.current.width, previewCanvasRef.current.height);
      }
      faceLandmarker = null;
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

        const warmFacePromise = ownerLockActive
          ? getCachedPrimaryFaceLandmarker().catch(() => null)
          : Promise.resolve<FaceLandmarker | null>(null);
        const warmHandPromise = getCachedHandLandmarker({
          numHands: ownerLockActive ? 4 : 2,
          minConfidence: ownerLockActive ? 0.48 : 0.35,
        });
        const warmPosePromise = getCachedPoseLandmarker({
          numPoses: ownerLockActive ? 3 : 1,
        });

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

        const [faceRes, handRes, poseRes] = await Promise.allSettled([
          warmFacePromise,
          warmHandPromise,
          warmPosePromise,
        ]);
        if (!active) {
          cleanup();
          return;
        }
        if (faceRes.status === 'fulfilled') {
          faceLandmarker = faceRes.value;
        }
        if (handRes.status === 'fulfilled') {
          handLandmarker = handRes.value.instance;
        }
        if (poseRes.status === 'fulfilled') {
          poseLandmarker = poseRes.value.instance;
        }
        if ((ownerLockActive && hasOwnerEmbedding && !faceLandmarker) || (!handLandmarker && !poseLandmarker)) {
          cleanup();
          setStream(null);
          setCameraReady(false);
          setCameraUnavailable(true);
          return;
        }
        setDetectorReady(true);

        const getDownscaledCanvas = (
          v: HTMLVideoElement,
          targetW: number,
        ): HTMLVideoElement | HTMLCanvasElement => {
          if (!offscreenCanvas) {
            offscreenCanvas = document.createElement('canvas');
          }
          const rawW = v.videoWidth || 640;
          const rawH = v.videoHeight || 360;
          const offW = targetW;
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
          const vw = v.videoWidth || 640;
          const vh = v.videoHeight || 360;
          const downscaled = getDownscaledCanvas(
            v,
            ownerLockActive ? OWNER_LOCK_INFERENCE_CANVAS_W : INFERENCE_CANVAS_W,
          );

          window.setTimeout(() => {
            try {
              if (!active) return;
              let hands: NormalizedLandmark[][] = [];
              let pose: NormalizedLandmark[] | null = null;
              let poseCount = 0;

              if (ownerLockActive && activeTemplate && faceLandmarker) {
                faceCycle += 1;
                try {
                  const faceTs = getNextMonotonicVideoDetectTs(performance.now());
                  const fRes = faceLandmarker.detectForVideo(downscaled, faceTs);
                  const rawFaces = fRes.faceLandmarks ?? [];
                  const anchored = selectOwnerAnchoredFace(rawFaces, ownerRawFaceBox, null);
                  cachedFaceCount = anchored.effectiveFaceCount;

                  if (
                    ownerRawFaceBox &&
                    ownerLastSeenAt > 0 &&
                    nowMs - ownerLastSeenAt >= CONFIRM_OWNER_ANCHOR_HOLD_MS
                  ) {
                    ownerRawFaceBox = null;
                  }

                  if (!anchored.primaryFace || anchored.effectiveFaceCount === 0) {
                    cachedFaceBox = null;
                    cachedExtraFaceBoxes = [];
                    cachedOwnerVerified = false;
                    if (activeTemplate.masterEmbedding.length > 0) {
                      hasCompletedFirstVerify = false;
                    }
                    if (
                      ownerLastSeenAt === 0 ||
                      nowMs - ownerLastSeenAt >= CONFIRM_OWNER_ANCHOR_HOLD_MS
                    ) {
                      ownerRawFaceBox = null;
                    }
                  } else {
                    ownerLastSeenAt = nowMs;
                    const liveRawBox = computeBoundingBoxFromLandmarks(anchored.primaryFace);
                    if (
                      anchored.effectiveFaceCount === 1 &&
                      (cachedOwnerVerified || !ownerRawFaceBox)
                    ) {
                      ownerRawFaceBox = liveRawBox;
                    }
                    cachedFaceBox = computeOwnerFaceBoxMetrics(
                      anchored.primaryFace,
                      vw,
                      vh,
                      PREVIEW_CANVAS_W,
                      PREVIEW_CANVAS_H,
                    );
                    cachedExtraFaceBoxes = anchored.extraFaces
                      .map((lm) =>
                        computeOwnerFaceBoxMetrics(lm, vw, vh, PREVIEW_CANVAS_W, PREVIEW_CANVAS_H),
                      )
                      .filter((b): b is OwnerFaceBoxMetrics => b !== null);

                    if (anchored.effectiveFaceCount > 1) {
                      cachedOwnerVerified = false;
                    } else if (activeTemplate.masterEmbedding.length === 0) {
                      cachedOwnerVerified = true;
                      hasCompletedFirstVerify = true;
                    } else if (
                      !embedInFlight &&
                      (faceCycle === 1 || faceCycle % 5 === 0 || !cachedOwnerVerified)
                    ) {
                      if (!snapCanvas) {
                        snapCanvas = document.createElement('canvas');
                      }
                      const captured = captureCanonicalFaceSnapshot(
                        v,
                        liveRawBox,
                        snapCanvas,
                        anchored.primaryFace,
                      );
                      if (captured) {
                        const snapLm = anchored.primaryFace.map((p) => ({
                          x: p.x,
                          y: p.y,
                          z: p.z,
                        }));
                        const snapEffCount = anchored.effectiveFaceCount;
                        const snapW = vw;
                        const snapH = vh;
                        const snapTemplate = activeTemplate;
                        embedInFlight = true;
                        void extractCanonicalFaceDescriptor(captured)
                          .then((extracted) => {
                            if (!active || !extracted.embedding) {
                              return;
                            }
                            const livePose = evaluateLivenessAndPose(snapLm, null, snapEffCount);
                            const rollDeg = computeEyeRollAngleDeg(snapLm, snapW, snapH);
                            const probeRatios = extractGeometricAnthropometricRatios(snapLm);
                            const ownerCheck = verifyOwnerFace1to1({
                              probeVector: extracted.embedding,
                              probeEngine: BIOMETRIC_ENGINE_ID,
                              yawDeg: -livePose.yawDeg,
                              pitchDeg: livePose.pitchDeg,
                              rollDeg,
                              probeRatios,
                              ownerTemplate: snapTemplate,
                            });
                            hasCompletedFirstVerify = true;
                            if (ownerCheck.hasTemplate) {
                              cachedOwnerVerified = ownerCheck.matched;
                            }
                          })
                          .catch(() => {
                            // Retry cleanly on the next scheduled cycle
                          })
                          .finally(() => {
                            embedInFlight = false;
                          });
                      }
                    }
                  }
                } catch {
                  // Keep inference loop resilient across transient MediaPipe face errors
                }
              }

              if (handLandmarker) {
                try {
                  const handTs = getNextMonotonicHandDetectTs(performance.now());
                  hands = handLandmarker.detectForVideo(downscaled, handTs).landmarks ?? [];
                } catch {
                  hands = [];
                }
              }

              if (ownerLockActive) {
                if (poseLandmarker && nowMs - lastPoseInferAt >= POSE_FALLBACK_INTERVAL_MS) {
                  lastPoseInferAt = nowMs;
                  try {
                    const poseTs = getNextMonotonicPoseDetectTs(performance.now());
                    const pRes = poseLandmarker.detectForVideo(downscaled, poseTs);
                    const allPoses = pRes.landmarks ?? [];
                    cachedPoseCount = allPoses.length;
                    let selectedPose = allPoses[0] ?? null;
                    if (allPoses.length > 0 && cachedFaceBox) {
                      const poseLayout = computeObjectCoverLayout(
                        vw,
                        vh,
                        PREVIEW_CANVAS_W,
                        PREVIEW_CANVAS_H,
                      );
                      selectedPose =
                        allPoses.find((p) =>
                          isPoseSkeletonLinkedToOwnerFace(p, cachedFaceBox, poseLayout),
                        ) ??
                        allPoses[0] ??
                        null;
                    }
                    cachedPose = selectedPose;
                    cachedPoseAt = nowMs;
                  } catch {
                    cachedPose = null;
                    cachedPoseCount = 0;
                  }
                }
                if (nowMs - cachedPoseAt > 350) {
                  cachedPose = null;
                  cachedPoseCount = 0;
                }
                pose = cachedPose;
                poseCount = cachedPoseCount;
              } else if (
                poseLandmarker &&
                hands.length < 2 &&
                nowMs - lastPoseInferAt >= POSE_FALLBACK_INTERVAL_MS
              ) {
                lastPoseInferAt = nowMs;
                try {
                  const poseTs = getNextMonotonicPoseDetectTs(performance.now());
                  const pRes = poseLandmarker.detectForVideo(downscaled, poseTs);
                  pose = pRes.landmarks?.[0] ?? null;
                } catch {
                  pose = null;
                }
              }

              if (ownerLockActive && activeTemplate) {
                const gated = resolveOwnerGatedTouchlessGesture({
                  ownerFaceVerified: cachedOwnerVerified,
                  hasCompletedFirstVerify,
                  ownerFaceBox: cachedFaceBox,
                  faceCount: cachedFaceCount,
                  ownerName: activeTemplate.fullName,
                  hands,
                  pose,
                  poseCount,
                  videoW: vw,
                  videoH: vh,
                  canvasW: PREVIEW_CANVAS_W,
                  canvasH: PREVIEW_CANVAS_H,
                  lang: 'th',
                });
                latestDetected = gated.gesture;
                latestOwnerVerified = cachedOwnerVerified && !gated.blocked;
                latestOwnerVerifying = gated.verifying;
                latestOwnerStatus = gated.status;
                latestOwnerBlocked = gated.blocked;
                latestOwnerAlertText = gated.alertText;
                cachedHandEval = gated.handEval;
              } else {
                const classified = resolveDetectedHandGesture(hands, pose);
                latestDetected = classified.gesture;
              }
            } finally {
              inferInFlight = false;
            }
          }, 0);
        };

        const loop = (frameNow: number) => {
          if (!active) return;
          const dtMs = lastRafAt > 0 ? Math.min(100, Math.max(1, frameNow - lastRafAt)) : 16;
          lastRafAt = frameNow;

          // Dispatch lightweight non-blocking inference at ~18Hz
          if (
            hiddenVideo &&
            hiddenVideo.readyState >= 2 &&
            !inferInFlight &&
            frameNow - lastHandInferAt >= HAND_DETECT_INTERVAL_MS &&
            (hiddenVideo.currentTime !== lastVideoTime || frameNow - lastHandInferAt >= 120)
          ) {
            runAsyncGestureInference(hiddenVideo, frameNow);
          }

          if (ownerLockActive && previewCanvasRef.current) {
            const pCanvas = previewCanvasRef.current;
            if (pCanvas.width !== PREVIEW_CANVAS_W || pCanvas.height !== PREVIEW_CANVAS_H) {
              pCanvas.width = PREVIEW_CANVAS_W;
              pCanvas.height = PREVIEW_CANVAS_H;
            }
            const pCtx = pCanvas.getContext('2d');
            if (pCtx) {
              pCtx.clearRect(0, 0, PREVIEW_CANVAS_W, PREVIEW_CANVAS_H);
              smoothedFaceBox = smoothOwnerFaceBoxMetrics(smoothedFaceBox, cachedFaceBox, dtMs);

              const drawFaceColor = latestOwnerBlocked
                ? latestOwnerVerifying
                  ? '#F59E0B'
                  : '#F43F5E'
                : '#10B981';

              if (smoothedFaceBox) {
                const fx = smoothedFaceBox.xMin * PREVIEW_CANVAS_W;
                const fy = smoothedFaceBox.yMin * PREVIEW_CANVAS_H;
                const fw = Math.max(4, smoothedFaceBox.width * PREVIEW_CANVAS_W);
                const fh = Math.max(4, smoothedFaceBox.height * PREVIEW_CANVAS_H);
                pCtx.save();
                pCtx.strokeStyle = drawFaceColor;
                pCtx.lineWidth = 2;
                pCtx.strokeRect(fx, fy, fw, fh);
                pCtx.restore();
              }

              for (const extra of cachedExtraFaceBoxes) {
                pCtx.save();
                pCtx.strokeStyle = '#F43F5E';
                pCtx.lineWidth = 2;
                pCtx.strokeRect(
                  extra.xMin * PREVIEW_CANVAS_W,
                  extra.yMin * PREVIEW_CANVAS_H,
                  Math.max(4, extra.width * PREVIEW_CANVAS_W),
                  Math.max(4, extra.height * PREVIEW_CANVAS_H),
                );
                pCtx.restore();
              }

              if (!latestOwnerBlocked && smoothedFaceBox && cachedHandEval) {
                const cx = smoothedFaceBox.centerX * PREVIEW_CANVAS_W;
                const cy = smoothedFaceBox.centerY * PREVIEW_CANVAS_H;
                for (const palm of [
                  cachedHandEval.boundLeftPalm,
                  cachedHandEval.boundRightPalm,
                ]) {
                  if (!palm) continue;
                  const px = palm.screenNormX * PREVIEW_CANVAS_W;
                  const py = palm.screenNormY * PREVIEW_CANVAS_H;
                  pCtx.save();
                  pCtx.strokeStyle = '#10B981';
                  pCtx.lineWidth = 1.5;
                  pCtx.setLineDash([3, 3]);
                  pCtx.beginPath();
                  pCtx.moveTo(cx, cy);
                  pCtx.lineTo(px, py);
                  pCtx.stroke();
                  pCtx.setLineDash([]);
                  pCtx.fillStyle = '#10B981';
                  pCtx.beginPath();
                  pCtx.arc(px, py, 3.5, 0, Math.PI * 2);
                  pCtx.fill();
                  pCtx.restore();
                }
              }

              if (cachedHandEval?.intruderPalms.length) {
                for (const ip of cachedHandEval.intruderPalms) {
                  const ix = ip.screenNormX * PREVIEW_CANVAS_W;
                  const iy = ip.screenNormY * PREVIEW_CANVAS_H;
                  pCtx.save();
                  pCtx.strokeStyle = '#F43F5E';
                  pCtx.lineWidth = 2;
                  pCtx.beginPath();
                  pCtx.moveTo(ix - 4, iy - 4);
                  pCtx.lineTo(ix + 4, iy + 4);
                  pCtx.moveTo(ix + 4, iy - 4);
                  pCtx.lineTo(ix - 4, iy + 4);
                  pCtx.stroke();
                  pCtx.restore();
                }
              }
            }
          }

          let stepRes;
          if (ownerLockActive && latestOwnerBlocked) {
            // Immediately wipe loading bars on any owner-guard block (do not coast through glitchGraceMs)
            tracker.reset(frameNow, false);
            resetAllDomProgress();
            stepRes = {
              activeGesture: 'none' as DetectedHandGestureState,
              progress: { left: 0, right: 0, both: 0 },
              triggeredGesture: null,
              waitingForHandLower: false,
            };
          } else {
            // Single-hand elderly support: when a screen has 1 action and opts into single-hand mode,
            // raising ANY owner-bound hand (left, right, or both) smoothly fills that single button.
            const effectiveDetected: DetectedHandGestureState =
              acceptAnyHandRef.current &&
              allowedGesturesRef.current.length === 1 &&
              latestDetected !== 'none'
                ? allowedGesturesRef.current[0]
                : latestDetected;

            // Advance 60FPS pure state machine & paint DOM progress bars with zero React re-renders
            stepRes = tracker.step({
              detectedGesture: effectiveDetected,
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
          }

          // Only update React UI state when discrete badge or owner-guard state actually changes
          if (stepRes.activeGesture !== lastUiDetected) {
            lastUiDetected = stepRes.activeGesture;
            setDetectedGesture(stepRes.activeGesture);
          }
          if (stepRes.waitingForHandLower !== lastUiWaiting) {
            lastUiWaiting = stepRes.waitingForHandLower;
            setWaitingForHandLower(stepRes.waitingForHandLower);
          }
          if (ownerLockActive) {
            if (latestOwnerVerified !== lastUiOwnerVerified) {
              lastUiOwnerVerified = latestOwnerVerified;
              setOwnerVerified(latestOwnerVerified);
            }
            if (latestOwnerVerifying !== lastUiOwnerVerifying) {
              lastUiOwnerVerifying = latestOwnerVerifying;
              setOwnerVerifying(latestOwnerVerifying);
            }
            if (latestOwnerStatus !== lastUiOwnerStatus) {
              lastUiOwnerStatus = latestOwnerStatus;
              setOwnerGuardStatus(latestOwnerStatus);
            }
            if (latestOwnerBlocked !== lastUiOwnerBlocked) {
              lastUiOwnerBlocked = latestOwnerBlocked;
              setOwnerGuardBlocked(latestOwnerBlocked);
            }
            if (latestOwnerAlertText !== lastUiOwnerText) {
              lastUiOwnerText = latestOwnerAlertText;
              setOwnerGuardText(latestOwnerAlertText);
            }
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
        const wasActive = active;
        cleanup();
        if (wasActive) {
          setStream(null);
          setCameraReady(false);
          setCameraUnavailable(true);
        }
      }
    };

    void startSession();
    return cleanup;
  }, [
    enabled,
    holdMs,
    ownerLockEnabled,
    ownerTemplatePatientId,
    ownerTemplateMasterLen,
    resetAllDomProgress,
  ]);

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
      ownerLockEnabled,
      ownerVerified,
      ownerVerifying,
      ownerName,
      ownerGuardStatus,
      ownerGuardBlocked,
      ownerGuardText,
      registerProgressBar,
      registerProgressLabel,
      registerPreviewCanvas,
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
      ownerLockEnabled,
      ownerVerified,
      ownerVerifying,
      ownerName,
      ownerGuardStatus,
      ownerGuardBlocked,
      ownerGuardText,
      registerProgressBar,
      registerProgressLabel,
      registerPreviewCanvas,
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
  surface = 'arcade',
  onReshuffle,
  testId = 'touchless-hand-status-banner',
}: {
  session: TouchlessHandActionSessionHandle;
  lang?: ClinicalLang;
  compact?: boolean;
  surface?: 'arcade' | 'light';
  onReshuffle?: () => void;
  testId?: string;
}) {
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const setPreviewCanvasRef = useCallback(
    (el: HTMLCanvasElement | null) => {
      session.registerPreviewCanvas(el);
    },
    [session],
  );

  useEffect(() => {
    const v = previewVideoRef.current;
    if (!v) return;
    if (!session.stream) {
      v.srcObject = null;
      return;
    }
    if (v.srcObject !== session.stream) {
      v.srcObject = session.stream;
    }
    void v.play().catch(() => undefined);
    return () => {
      v.srcObject = null;
    };
  }, [session.stream]);

  const localizedGuardText = session.ownerGuardBlocked
    ? formatTouchlessOwnerGuardText(
        session.ownerGuardStatus,
        session.ownerVerifying,
        session.ownerName,
        lang,
      ) ?? session.ownerGuardText
    : null;

  const isHardOwnerDanger =
    session.ownerGuardBlocked &&
    !session.ownerVerifying &&
    (session.ownerGuardStatus === 'IMPOSTOR_FACE' ||
      session.ownerGuardStatus === 'MULTI_PERSON' ||
      session.ownerGuardStatus === 'INTRUDER_HAND');

  const verifiedBadgeLabel =
    session.ownerLockEnabled &&
    session.ownerVerified &&
    !session.ownerGuardBlocked &&
    session.ownerName
      ? lang === 'en'
        ? `Owner verified: ${session.ownerName}`
        : lang === 'cn'
          ? `已验证本人: ${session.ownerName}`
          : `ยืนยันเจ้าของบัญชี: ${session.ownerName}`
      : null;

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
    if (session.ownerGuardBlocked && localizedGuardText) {
      return localizedGuardText;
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
      ? 'Touchless mode: raise 1 hand (or follow button badge) for ~1s, or tap directly'
      : lang === 'cn'
        ? '免触控模式：举起单手（或按按钮提示手势）保持约 1 秒，也可直接点击'
        : 'ควบคุมไร้สัมผัส: ยกมือ 1 ข้างตามป้ายบนปุ่มค้างไว้ ~1 วินาที หรือแตะปุ่มได้เลยครับ';
  })();

  const isArcade = surface === 'arcade';
  const bannerTone = isHardOwnerDanger
    ? isArcade
      ? 'border-rose-400/80 bg-rose-950/85 text-rose-100 shadow-[0_0_24px_-6px_rgba(244,63,94,0.6)]'
      : 'border-rose-400 bg-rose-50/95 text-rose-900'
    : session.ownerGuardBlocked
      ? isArcade
        ? 'border-amber-400/75 bg-amber-950/80 text-amber-100 shadow-[0_0_20px_-6px_rgba(245,158,11,0.5)]'
        : 'border-amber-300 bg-amber-50/95 text-amber-950'
      : session.detectedGesture === 'left'
        ? isArcade
          ? 'border-cyan-400/80 bg-cyan-950/80 text-cyan-50 shadow-[0_0_24px_-6px_rgba(34,211,238,0.55)]'
          : 'border-sky-300 bg-sky-50/95 text-sky-950'
        : session.detectedGesture === 'right'
          ? isArcade
            ? 'border-emerald-400/80 bg-emerald-950/80 text-emerald-50 shadow-[0_0_24px_-6px_rgba(52,211,153,0.55)]'
            : 'border-emerald-300 bg-emerald-50/95 text-emerald-950'
          : session.detectedGesture === 'both'
            ? isArcade
              ? 'border-amber-400/80 bg-amber-950/80 text-amber-50 shadow-[0_0_24px_-6px_rgba(251,191,36,0.55)]'
              : 'border-amber-300 bg-amber-50/95 text-amber-950'
            : isArcade
              ? 'border-cyan-400/45 bg-gradient-to-r from-[#0d2047]/92 via-[#09274a]/92 to-[#082c42]/92 text-cyan-50 shadow-[0_12px_32px_-14px_rgba(6,182,212,0.45)]'
              : 'border-teal-200/90 bg-gradient-to-r from-teal-50/90 via-sky-50/90 to-emerald-50/90 text-slate-800';

  return (
    <div
      data-testid={testId}
      data-owner-guard-status={
        session.ownerGuardBlocked ? (session.ownerGuardStatus ?? 'LOCKED') : undefined
      }
      className={`flex items-center justify-between gap-3 rounded-2xl border-2 backdrop-blur-md transition-colors ${
        compact ? 'px-3.5 py-2' : 'px-4 py-3'
      } ${bannerTone}`}
    >
      <div className="flex items-center gap-3 min-w-0 flex-1">
        <div
          className={`relative shrink-0 overflow-hidden rounded-xl border-2 shadow-sm bg-slate-950 ${
            isArcade ? 'border-cyan-300/70 shadow-[0_0_12px_rgba(34,211,238,0.35)]' : 'border-white'
          } ${compact ? 'h-10 w-16' : 'h-12 w-20'}`}
        >
          {session.stream && !session.cameraUnavailable ? (
            <>
              <video
                ref={previewVideoRef}
                muted
                playsInline
                autoPlay
                className="h-full w-full object-cover -scale-x-100"
              />
              {session.ownerLockEnabled && (
                <canvas
                  ref={setPreviewCanvasRef}
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 h-full w-full"
                />
              )}
            </>
          ) : (
            <div className="h-full w-full flex items-center justify-center text-cyan-300/70">
              <Camera className="h-4 w-4" />
            </div>
          )}
          <span
            className={`absolute top-1 left-1 h-2.5 w-2.5 rounded-full ${
              !session.detectorReady
                ? 'bg-amber-400 animate-pulse'
                : session.ownerGuardBlocked
                  ? isHardOwnerDanger
                    ? 'bg-rose-500 animate-pulse'
                    : 'bg-amber-400 animate-pulse'
                  : 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.95)]'
            }`}
          />
        </div>
        <div className="min-w-0 flex-1 text-left">
          <div className="flex flex-wrap items-center gap-2 text-base sm:text-lg font-black tracking-tight font-display">
            {!session.ownerGuardBlocked && session.detectedGesture !== 'none' && (
              <HandGestureIcon gesture={session.detectedGesture} className="h-5 w-5 shrink-0 text-cyan-300" />
            )}
            <span className="leading-snug">{statusText}</span>
            {verifiedBadgeLabel && (
              <span
                data-testid="touchless-owner-verified-badge"
                className={`inline-flex items-center rounded-full border px-3 py-0.5 text-xs sm:text-sm font-extrabold whitespace-nowrap ${
                  isArcade
                    ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200'
                    : 'border-emerald-300 bg-emerald-100/90 text-emerald-900'
                }`}
              >
                {verifiedBadgeLabel}
              </span>
            )}
          </div>
          {!compact && session.detectorReady && !session.ownerGuardBlocked && (
            <p
              className={`text-sm sm:text-base font-bold leading-snug mt-0.5 ${
                isArcade ? 'text-cyan-200/85' : 'text-slate-600'
              }`}
            >
              รองรับการใช้มือเดียว (ซ้ายหรือขวา) หรือแตะปุ่มบนหน้าจอได้ทันทีครับ
            </p>
          )}
        </div>
      </div>

      {onReshuffle && (
        <button
          type="button"
          onClick={onReshuffle}
          title="สุ่มท่ายกมือใหม่"
          className={`shrink-0 inline-flex items-center gap-1.5 rounded-xl border-2 px-3.5 py-2 text-sm sm:text-base font-extrabold cursor-pointer transition-all ${
            isArcade
              ? 'btn-arcade-glass text-cyan-100'
              : 'border-slate-300/80 bg-white/90 hover:bg-white text-slate-700'
          }`}
        >
          <RefreshCw className={`h-4 w-4 ${isArcade ? 'text-cyan-300' : 'text-teal-600'}`} />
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
    !session.ownerGuardBlocked &&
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
      className={`inline-flex items-center gap-1.5 rounded-xl border-2 font-black shrink-0 transition-transform ${
        compact ? 'px-3 py-1.5 text-sm sm:text-base' : 'px-3.5 py-1.5 text-base sm:text-lg'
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

