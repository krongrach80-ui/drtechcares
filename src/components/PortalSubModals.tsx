import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { FaceLandmarker } from '@mediapipe/tasks-vision';
import {
  getCachedPrimaryFaceLandmarker,
  getNextMonotonicVideoDetectTs,
} from '../lib/biometricVisionCache';
import { useClinicalI18n, type ClinicalLang } from '@drtechcares/clinical-i18n';
import {
  DEFAULT_MINIGAME_QUESTION_COUNT,
  MAHIDOL_MOTOR_SCALE,
  MAX_MINIGAME_QUESTION_COUNT,
  MIN_MINIGAME_QUESTION_COUNT,
  clampMinigameQuestionCount,
  clearPatientCompletedTodayInStorage,
  resolveNextAppointmentDate,
  sanitizeAccidentalDefaultKneePrefix,
  type AffectedSide,
  type DrTechCaresApiClient,
  type ManagedExerciseRecord,
  type MedicalNoteRecord,
  type ModpackRecord,
  type PatientBiometricIndexEntry,
  type PatientRecord,
  type RehabScheduleItem,
  type RehabSessionHistoryEntry,
  type RehabSessionRecord,
  type ElderlyCareGroup,
  type UniversalEhrPackage,
  type UserAccount,
} from '@drtechcares/api-client';
import {
  CLINICAL_EXERCISES,
  formatEffectiveExerciseCode,
  mergeDuplicateSideExercises,
  normalizeSideValue,
  parseExerciseCodeAndSide,
  resolveDefaultSideForExercise,
  resolveSideAdjustedExerciseCopy,
  sortExercisesElderlyUpperFirst,
  type ExerciseSideCode,
} from '@drtechcares/pose-engine';
import {
  BILATERAL_INHERENT_EXERCISE_CODES,
  ExerciseSidePills,
  GlobalQuickSideSelector,
  getSideBadgeMeta,
} from './ExerciseSideSelector';
import {
  alignFaceTo112,
  BiologicalLivenessTracker,
  captureDownscaledContextFrame,
  evaluateLivenessAndPose,
  inspectBiometricFrame3D,
  selectClinicalCameraDeviceId,
  selectPrimaryFace,
  type BiologicalLivenessReport,
} from '@drtechcares/face-client';
import {
  computeBoundingBoxFromLandmarks,
  subscribeBiometricIndex,
} from '../lib/faceMatcher';
import {
  computeCraniofacialRatios12,
  computeGeometricAnthropometricRatios,
  type GeometricAnthropometricRatios,
} from '@drtechcares/smart-biometric-core';
import {
  BIOMETRIC_ENGINE_ID,
  BIOMETRIC_FINAL_SCORE_THRESHOLD,
  BIOMETRIC_MATCH_THRESHOLD,
  BIOMETRIC_REQUIRED_STREAK,
  LiveIdentityStreakTracker,
  captureCanonicalFaceSnapshot,
  evaluateLiveMatch1toN,
  extractCanonicalFaceDescriptor,
  extractFacePatchSignature384,
  fetchLiveBiometricsFromSupabase,
  warmupBiometricEngine,
  type EnrolledBiometricCandidate,
} from '../lib/biometricEngine';
import {
  analyzeWebcamTrueDepth3D,
  drawAppleTrueDepthMeshOverlay,
  evaluateFaceIdAttention,
  playAppleFaceIdUnlockChime,
} from '../lib/appleFaceIdEngine';
import { AppleFaceIdGlyph } from './AppleFaceIdGlyph';
import {
  Activity,
  CalendarDays,
  Camera,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Dumbbell,
  FileText,
  KeyRound,
  Link2,
  QrCode,
  ScanFace,
  Trash2,
  TrendingUp,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';

const SUBMODAL_TEXT: Record<
  ClinicalLang,
  {
    welcomeTitle: string;
    welcomeSubtitle: string;
    matchedOk: string;
    checkInTodayBtn: string;
    enrollNewPatientBtn: string;
    scanningFaceBtn: string;
    startFaceMatchBtn: string;
    resetPwdTitle: string;
    newPwdLabel: string;
    cancelBtn: string;
    savingBtn: string;
    saveNewPwdBtn: string;
    agePrefix: string;
    ageUnit: string;
    sendFaceScanBtn: string;
    profileTab: string;
    historyTab: string;
    editProfileHeading: string;
    saveProfileBtn: string;
    delegateHeading: string;
    updatePtBtn: string;
    notesHeading: string;
    emptyNotes: string;
    addNoteBtn: string;
    reportHeading: string;
    saveReportBtn: string;
    statSessions: string;
    sessionUnit: string;
    statAccuracy: string;
    statMaxRom: string;
    emptyHistory: string;
    recordSessionBtn: string;
    schedCreateTitle: string;
    schedDayTitle: string;
    patientLabel: string;
    emptyDayMsg: string;
    addTodayApptBtn: string;
    selectPatientLabel: string;
    selectPtLabel: string;
    exerciseLabel: string;
    modpackLabel: string;
    startDateLabel: string;
    daysLabel: string;
    setsRepsLabel: string;
    saveScheduleBtn: string;
    statusActive: string;
    statusRest: string;
    statusCompleted: string;
    statusMissed: string;
    deleteBtn: string;
  }
> = {
  th: {
    welcomeTitle: 'ต้อนรับ & สแกนใบหน้าคนไข้ (Welcome Verification)',
    welcomeSubtitle: 'ตรวจสอบอัตลักษณ์ 3D Multi-Angle 512 มิติ อัตโนมัติแบบเรียลไทม์',
    matchedOk: 'ยืนยันตัวตนสำเร็จ',
    checkInTodayBtn: 'เช็คอินเข้าฝึกวันนี้ & เปิดตารางฝึก',
    enrollNewPatientBtn: 'ลงทะเบียนคนไข้ใหม่',
    scanningFaceBtn: 'กำลังตรวจสอบ 512 มิติ...',
    startFaceMatchBtn: 'เริ่มสแกนจับคู่ใบหน้า',
    resetPwdTitle: 'รีเซ็ตรหัสผ่าน',
    newPwdLabel: 'รหัสผ่านใหม่ (อย่างน้อย 6 ตัวอักษร)',
    cancelBtn: 'ยกเลิก',
    savingBtn: 'กำลังบันทึก...',
    saveNewPwdBtn: 'บันทึกรหัสผ่านใหม่',
    agePrefix: 'อายุ',
    ageUnit: 'ปี',
    sendFaceScanBtn: 'ส่งตัวสแกนหน้า',
    profileTab: 'โปรไฟล์ & เวชระเบียน',
    historyTab: 'ประวัติการฝึก & ROM',
    editProfileHeading: 'แก้ไขข้อมูลพื้นฐานคนไข้',
    saveProfileBtn: 'บันทึกโปรไฟล์คนไข้',
    delegateHeading: 'ส่งต่อเคสให้ PT ผู้รับผิดชอบ (Delegation)',
    updatePtBtn: 'อัปเดต PT ผู้รับผิดชอบ',
    notesHeading: 'บันทึกเวชระเบียนถาวร (Append-Only Notes)',
    emptyNotes: 'ยังไม่มีบันทึกเวชระเบียน',
    addNoteBtn: '+ บันทึก Note',
    reportHeading: 'ออกใบสรุปผลการรักษา (Treatment Report)',
    saveReportBtn: 'บันทึกใบสรุปผลการรักษา',
    statSessions: 'จำนวนครั้งที่ฝึก',
    sessionUnit: 'ครั้ง',
    statAccuracy: 'ความแม่นยำเฉลี่ย',
    statMaxRom: 'ROM สูงสุด',
    emptyHistory: 'ยังไม่มีประวัติการฝึกของคนไข้รายนี้',
    recordSessionBtn: '+ บันทึกผลเซสชันการฝึกวันนี้',
    schedCreateTitle: 'สร้างตารางฝึกใหม่ (Rehab Schedule)',
    schedDayTitle: 'รายละเอียดตารางฝึกวันที่',
    patientLabel: 'คนไข้:',
    emptyDayMsg: 'ยังไม่มีรายการฝึกที่กำหนดเฉพาะสำหรับวันที่',
    addTodayApptBtn: 'เพิ่มนัดหมายฝึกวันนี้',
    selectPatientLabel: 'คนไข้ *',
    selectPtLabel: 'นักกายภาพผู้รับผิดชอบ (PT)',
    exerciseLabel: 'ท่ากายภาพบำบัด',
    modpackLabel: 'ชุดมินิเกม Modpack',
    startDateLabel: 'วันที่เริ่มฝึก',
    daysLabel: 'จำนวนวัน',
    setsRepsLabel: 'เซต×ครั้ง',
    saveScheduleBtn: 'บันทึกตารางฝึก',
    statusActive: 'กำลังรักษา',
    statusRest: 'พักการฝึก',
    statusCompleted: 'สำเร็จครบ',
    statusMissed: 'ขาดการฝึก',
    deleteBtn: 'ลบ',
  },
  en: {
    welcomeTitle: 'Welcome & Patient Face Verification',
    welcomeSubtitle: 'Realtime 3D Multi-Angle 512-D biometric verification',
    matchedOk: 'Identity Verified',
    checkInTodayBtn: "Check In Today's Session & Open Schedule",
    enrollNewPatientBtn: 'Enroll New Patient',
    scanningFaceBtn: 'Verifying 512-D Face...',
    startFaceMatchBtn: 'Capture & Verify Face',
    resetPwdTitle: 'Reset Password',
    newPwdLabel: 'New Password (min 6 characters)',
    cancelBtn: 'Cancel',
    savingBtn: 'Saving...',
    saveNewPwdBtn: 'Save New Password',
    agePrefix: 'Age',
    ageUnit: 'yrs',
    sendFaceScanBtn: 'Send to Face Scan',
    profileTab: 'Profile & Medical Records',
    historyTab: 'Training History & ROM',
    editProfileHeading: 'Edit Patient Demographics',
    saveProfileBtn: 'Save Patient Profile',
    delegateHeading: 'Delegate Case to Physiotherapist (PT)',
    updatePtBtn: 'Update Responsible PT',
    notesHeading: 'Append-Only Clinical Notes',
    emptyNotes: 'No clinical notes recorded yet',
    addNoteBtn: '+ Append Note',
    reportHeading: 'Issue Treatment Report',
    saveReportBtn: 'Save Treatment Report',
    statSessions: 'Sessions Completed',
    sessionUnit: 'sessions',
    statAccuracy: 'Average Accuracy',
    statMaxRom: 'Max ROM',
    emptyHistory: 'No training history found for this patient',
    recordSessionBtn: "+ Log Today's Training Session",
    schedCreateTitle: 'Create Rehab Schedule',
    schedDayTitle: 'Schedule Details for',
    patientLabel: 'Patient:',
    emptyDayMsg: 'No specific rehab items scheduled for',
    addTodayApptBtn: 'Add Appointment for This Day',
    selectPatientLabel: 'Patient *',
    selectPtLabel: 'Responsible Physiotherapist (PT)',
    exerciseLabel: 'Rehab Exercise',
    modpackLabel: 'Cognitive Modpack',
    startDateLabel: 'Start Date',
    daysLabel: 'Days',
    setsRepsLabel: 'Sets×Reps',
    saveScheduleBtn: 'Save Rehab Schedule',
    statusActive: 'Active',
    statusRest: 'Rest',
    statusCompleted: 'Completed',
    statusMissed: 'Missed',
    deleteBtn: 'Delete',
  },
  cn: {
    welcomeTitle: '患者欢迎迎宾与人脸核验 (Welcome Verification)',
    welcomeSubtitle: '实时 3D 多角度 512 维面部生物识别验证',
    matchedOk: '身份核验成功',
    checkInTodayBtn: '今日签到并打开康复日程',
    enrollNewPatientBtn: '注册新患者',
    scanningFaceBtn: '正在比对 512 维特征...',
    startFaceMatchBtn: '开始人脸抓拍核验',
    resetPwdTitle: '重置账号密码',
    newPwdLabel: '新密码（至少 6 位字符）',
    cancelBtn: '取消',
    savingBtn: '保存中...',
    saveNewPwdBtn: '保存新密码',
    agePrefix: '年龄',
    ageUnit: '岁',
    sendFaceScanBtn: '前往人脸建档',
    profileTab: '档案与病历记录',
    historyTab: '康复记录与 ROM 角度',
    editProfileHeading: '编辑患者基本信息',
    saveProfileBtn: '保存患者档案',
    delegateHeading: '指派/转交责任康复师 (Delegation)',
    updatePtBtn: '更新责任康复师',
    notesHeading: '不可篡改临床病程记录 (Append-Only Notes)',
    emptyNotes: '暂无临床病历记录',
    addNoteBtn: '+ 添加记录',
    reportHeading: '出具康复治疗总结报告',
    saveReportBtn: '保存康复总结报告',
    statSessions: '累计训练次数',
    sessionUnit: '次',
    statAccuracy: '平均动作准确度',
    statMaxRom: '最大关节活动度',
    emptyHistory: '该患者暂无康复训练记录',
    recordSessionBtn: '+ 录入今日训练记录',
    schedCreateTitle: '新建康复训练日程 (Rehab Schedule)',
    schedDayTitle: '训练日程详情',
    patientLabel: '患者：',
    emptyDayMsg: '该日期暂无指定康复项目：',
    addTodayApptBtn: '添加当日康复预约',
    selectPatientLabel: '患者 *',
    selectPtLabel: '责任物理治疗师 (PT)',
    exerciseLabel: '康复动作',
    modpackLabel: '认知训练题库包',
    startDateLabel: '开始日期',
    daysLabel: '训练天数',
    setsRepsLabel: '组数×次数',
    saveScheduleBtn: '保存康复日程',
    statusActive: '训练中',
    statusRest: '休息',
    statusCompleted: '已完成',
    statusMissed: '缺席',
    deleteBtn: '删除',
  },
};

export function WelcomeFaceScanModal({
  open,
  apiClient,
  onClose,
  onOpenNewEnrollment,
  onCheckInSuccess,
}: {
  open: boolean;
  apiClient: DrTechCaresApiClient;
  onClose: () => void;
  onOpenNewEnrollment: () => void;
  onCheckInSuccess: (patientId: string, label: string) => void;
}) {
  const { lang } = useClinicalI18n();
  const sm = SUBMODAL_TEXT[lang];
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const welcomeMeshCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const biometricCandidatesRef = useRef<EnrolledBiometricCandidate[]>([]);
  const streakTrackerRef = useRef(new LiveIdentityStreakTracker(BIOMETRIC_REQUIRED_STREAK));
  const bioLivenessRef = useRef(new BiologicalLivenessTracker());
  const bioReportRef = useRef<BiologicalLivenessReport | null>(null);
  const confirmedLockRef = useRef(false);

  const [cameraError, setCameraError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [checkingIn, setCheckingIn] = useState(false);
  const [checkInErr, setCheckInErr] = useState<string | null>(null);
  const [autoScanCount, setAutoScanCount] = useState(0);
  const [lastRawCosine, setLastRawCosine] = useState(0);
  const [bioStatus, setBioStatus] = useState<BiologicalLivenessReport | null>(null);
  const [spoofDetectedNow, setSpoofDetectedNow] = useState(false);
  const [hudBox, setHudBox] = useState<{ xPct: number; yPct: number; wPct: number; hPct: number } | null>(null);
  const [liveMatchHud, setLiveMatchHud] = useState<{
    candidate: PatientBiometricIndexEntry;
    confidencePercent: number;
    streak: number;
    confirmed: boolean;
  } | null>(null);
  const [matchResult, setMatchResult] = useState<{
    matched: boolean;
    confidencePercent: number;
    reason?: string;
    patient?: { id: string; hn: string; fullName: string; nextAppointmentDate: string } | null;
  } | null>(null);
  const latestDetectedLandmarksRef = useRef<Array<{ x: number; y: number; z?: number }> | null>(null);
  const latestDetectedBoxRef = useRef<{ x: number; y: number; width: number; height: number } | undefined>(
    undefined,
  );

  useEffect(() => {
    if (!open) return;
    let mounted = true;
    const syncVault = () => {
      void fetchLiveBiometricsFromSupabase(apiClient)
        .then((res) => {
          if (mounted) biometricCandidatesRef.current = res.compatibleCandidates;
        })
        .catch(() => {});
    };
    syncVault();
    const unsub = subscribeBiometricIndex(apiClient, () => {
      syncVault();
    });
    return () => {
      mounted = false;
      unsub();
    };
  }, [open, apiClient]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    let stream: MediaStream | null = null;
    let landmarker: FaceLandmarker | null = null;
    let rafId = 0;
    let prevLandmarks: Array<{ x: number; y: number; z?: number }> | null = null;
    let lastEmbedAt = 0;
    let embedInFlight = false;
    let scanMatched = false;
    let lastProcessedVideoTime = -1;
    let lastFaceDetectWallMs = 0;
    let lastLivenessCropAt = 0;
    let lastHudSyncAt = 0;
    let cachedPortalCrop: ImageData | null = null;
    let cachedPortalContextFrame: ImageData | null = null;
    const detectCanvas = document.createElement('canvas');
    const alignCanvas = document.createElement('canvas');
    const roiCanvas = document.createElement('canvas');
    const contextCanvas = document.createElement('canvas');
    const neuralSnapCanvas = document.createElement('canvas');
    latestDetectedLandmarksRef.current = null;
    latestDetectedBoxRef.current = undefined;

    void warmupBiometricEngine();
    bioLivenessRef.current.reset();
    bioReportRef.current = null;
    setBioStatus(null);
    setSpoofDetectedNow(false);
    confirmedLockRef.current = false;
    streakTrackerRef.current = new LiveIdentityStreakTracker(BIOMETRIC_REQUIRED_STREAK);
    streakTrackerRef.current.reset();
    setMatchResult(null);
    setCheckingIn(false);
    setCheckInErr(null);
    setCameraError(null);
    setHudBox(null);
    setLiveMatchHud(null);
    setAutoScanCount(0);
    setLastRawCosine(0);

    async function startLiveVerification() {
      try {
        const deviceId = await selectClinicalCameraDeviceId();
        const videoConstraintsChain: MediaTrackConstraints[] = deviceId
          ? [
              { deviceId: { ideal: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } },
              { deviceId: { ideal: deviceId } },
              { width: { ideal: 1280 }, height: { ideal: 720 } },
            ]
          : [
              { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
              { width: { ideal: 960 }, height: { ideal: 540 } },
            ];
        let openedStream: MediaStream | null = null;
        let lastCamErr: unknown = null;
        for (const vc of videoConstraintsChain) {
          try {
            openedStream = await navigator.mediaDevices.getUserMedia({ video: vc, audio: false });
            break;
          } catch (camErr) {
            lastCamErr = camErr;
          }
        }
        if (!openedStream) {
          try {
            openedStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
          } catch (camErr) {
            throw lastCamErr ?? camErr;
          }
        }
        stream = openedStream;
        if (!active || !videoRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          stream = null;
          return;
        }
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        if (!active) return;

        const cachedLandmarker = await getCachedPrimaryFaceLandmarker();
        if (!active) {
          stream?.getTracks().forEach((t) => t.stop());
          stream = null;
          return;
        }
        landmarker = cachedLandmarker;

        const loop = () => {
          if (!active || scanMatched || !videoRef.current || !landmarker) return;
          try {
            if (videoRef.current.readyState >= 2) {
              const now = performance.now();
              const currentVideoTime = videoRef.current.currentTime;
              // Cap FaceLandmarker inference to ~20Hz (48ms) and skip unchanged video frames for smooth 60FPS preview
              if (now - lastFaceDetectWallMs < 48) {
                return;
              }
              if (currentVideoTime === lastProcessedVideoTime && now - lastFaceDetectWallMs < 120) {
                return;
              }
              lastProcessedVideoTime = currentVideoTime;
              lastFaceDetectWallMs = now;
              const rawVw = videoRef.current.videoWidth || 1280;
              const rawVh = videoRef.current.videoHeight || 720;
              const detectScale = Math.min(1, 320 / Math.max(1, rawVw, rawVh));
              const detectW = Math.max(64, Math.round(rawVw * detectScale));
              const detectH = Math.max(64, Math.round(rawVh * detectScale));
              if (detectCanvas.width !== detectW || detectCanvas.height !== detectH) {
                detectCanvas.width = detectW;
                detectCanvas.height = detectH;
              }
              const detectCtx = detectCanvas.getContext('2d', { alpha: false });
              if (detectCtx) {
                detectCtx.drawImage(videoRef.current, 0, 0, detectW, detectH);
              }
              const detectTs = getNextMonotonicVideoDetectTs(now);
              const res = landmarker.detectForVideo(detectCtx ? detectCanvas : videoRef.current, detectTs);
              const selection = selectPrimaryFace(res.faceLandmarks ?? []);
              const faceCount = selection.effectiveFaceCount;
              const lms = selection.primaryFace ? [...selection.primaryFace] : [];

              if (faceCount !== 1 || lms.length < 300) {
                if (welcomeMeshCanvasRef.current) {
                  const clearCtx = welcomeMeshCanvasRef.current.getContext('2d');
                  clearCtx?.clearRect(0, 0, welcomeMeshCanvasRef.current.width, welcomeMeshCanvasRef.current.height);
                }
                latestDetectedLandmarksRef.current = null;
                latestDetectedBoxRef.current = undefined;
                setHudBox(null);
                if (!confirmedLockRef.current) {
                  setLiveMatchHud(null);
                  setAutoScanCount(0);
                  streakTrackerRef.current.reset();
                  bioLivenessRef.current.reset();
                  bioReportRef.current = null;
                  setBioStatus(null);
                  setSpoofDetectedNow(false);
                }
                prevLandmarks = null;
              } else {
                const rawBox = computeBoundingBoxFromLandmarks(lms);
                latestDetectedLandmarksRef.current = lms;
                latestDetectedBoxRef.current = rawBox ?? undefined;
                const depthInfo = analyzeWebcamTrueDepth3D(
                  lms,
                  rawVw / Math.max(1, rawVh),
                  res.facialTransformationMatrixes?.[0]?.data ?? null,
                );
                const attnInfo = evaluateFaceIdAttention(lms, res.faceBlendshapes?.[0]?.categories);
                if (welcomeMeshCanvasRef.current && videoRef.current) {
                  const mc = welcomeMeshCanvasRef.current;
                  const cw = mc.clientWidth || 240;
                  const ch = mc.clientHeight || 240;
                  const dpr = 1;
                  if (mc.width !== Math.round(cw * dpr) || mc.height !== Math.round(ch * dpr)) {
                    mc.width = Math.round(cw * dpr);
                    mc.height = Math.round(ch * dpr);
                  }
                  const mCtx = mc.getContext('2d');
                  if (mCtx) {
                    mCtx.save();
                    mCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
                    mCtx.clearRect(0, 0, cw, ch);
                    drawAppleTrueDepthMeshOverlay({
                      ctx: mCtx,
                      width: cw,
                      height: ch,
                      landmarks3D: lms,
                      mirrored: true,
                      videoWidth: rawVw,
                      videoHeight: rawVh,
                      tone: depthInfo.flatPlaneSuspected
                        ? 'spoof'
                        : confirmedLockRef.current
                          ? 'verified'
                          : !attnInfo.attentionVerified
                            ? 'attention'
                            : 'scanning',
                      nowMs: now,
                      showContourLines: true,
                    });
                    mCtx.restore();
                  }
                }
                const shouldSyncHud = now - lastHudSyncAt >= 110;
                if (rawBox && shouldSyncHud) {
                  const vidEl = videoRef.current;
                  const cw = vidEl.clientWidth || 640;
                  const ch = vidEl.clientHeight || 480;
                  const vw = rawVw || cw;
                  const vh = rawVh || ch;
                  const scale = Math.max(cw / vw, ch / vh);
                  const renderedW = vw * scale;
                  const renderedH = vh * scale;
                  const offsetX = (renderedW - cw) * 0.5;
                  const offsetY = (renderedH - ch) * 0.5;
                  const mirroredLeft = (1 - rawBox.x - rawBox.width) * renderedW - offsetX;
                  const topPx = rawBox.y * renderedH - offsetY;
                  const wPx = rawBox.width * renderedW;
                  const hPx = rawBox.height * renderedH;
                  setHudBox({
                    xPct: Math.max(1, Math.min(95, (mirroredLeft / cw) * 100)),
                    yPct: Math.max(1, Math.min(95, (topPx / ch) * 100)),
                    wPct: Math.max(8, Math.min(98, (wPx / cw) * 100)),
                    hPct: Math.max(8, Math.min(98, (hPx / ch) * 100)),
                  });
                }
                const liveness = evaluateLivenessAndPose(lms, prevLandmarks, faceCount, false);
                // Throttle expensive CPU pixel alignment + context readback to ~5.5Hz (180ms)
                if (now - lastLivenessCropAt >= 180 || !cachedPortalCrop) {
                  lastLivenessCropAt = now;
                  cachedPortalCrop = alignFaceTo112(videoRef.current, lms, alignCanvas, roiCanvas);
                  cachedPortalContextFrame = captureDownscaledContextFrame(videoRef.current, contextCanvas, 160);
                }
                const crop = cachedPortalCrop;
                const contextFrame = cachedPortalContextFrame;
                const bio = bioLivenessRef.current.update({
                  landmarks3D: lms,
                  blendshapes: res.faceBlendshapes?.[0]?.categories,
                  earLeft: liveness.earLeft,
                  earRight: liveness.earRight,
                  yawDeg: liveness.yawDeg,
                  pitchDeg: liveness.pitchDeg,
                  frameWidth: rawVw,
                  frameHeight: rawVh,
                  faceCrop: crop,
                  contextFrame,
                  faceBox: rawBox,
                  timestampMs: now,
                });
                bioReportRef.current = bio;
                if (shouldSyncHud) {
                  lastHudSyncAt = now;
                  setBioStatus(bio);
                  inspectBiometricFrame3D({
                    landmarks3D: lms,
                    prevLandmarks3D: prevLandmarks,
                    faceCount,
                    image: crop,
                    contextImage: contextFrame,
                    faceBox: rawBox,
                    biologicalVerified: bio.biologicalVerified,
                    allowLongRange: true,
                    metrics: {
                      allowLongRange: true,
                      biologicalVerified: bio.biologicalVerified,
                      planarRigidSpoof: bio.planarSpoofDetected,
                      moireOrBezelDetected: bio.screenSpoofDetected,
                    },
                  });
                }
                const isSpoofFrame = bio.spoofDetected && !bio.biologicalVerified;
                if (shouldSyncHud || isSpoofFrame) {
                  setSpoofDetectedNow(isSpoofFrame);
                }
                prevLandmarks = lms;

                if (isSpoofFrame) {
                  streakTrackerRef.current.reset();
                  setAutoScanCount(0);
                  setLastRawCosine(0);
                  setLiveMatchHud(null);
                } else if (!confirmedLockRef.current && !embedInFlight && now - lastEmbedAt >= 240) {
                  lastEmbedAt = now;
                  const snap = captureCanonicalFaceSnapshot(
                    videoRef.current,
                    rawBox,
                    neuralSnapCanvas,
                    lms,
                  );
                  if (snap) {
                    embedInFlight = true;
                    const snapLms = lms.map((p) => ({ x: p.x, y: p.y, z: p.z }));
                    const snapFaceH = rawBox?.height ?? bio.faceScale;
                    const snapBio = { ...bio };
                    const snapAspect = rawVw / Math.max(1, rawVh);
                    window.setTimeout(() => {
                      void (async () => {
                        try {
                          const extracted = await extractCanonicalFaceDescriptor(snap);
                          if (!active || confirmedLockRef.current) {
                            return;
                          }
                          const vector = extracted?.embedding;
                          if (!vector) {
                            return;
                          }
                          const rawGeom = computeGeometricAnthropometricRatios(snapLms);
                          const patch384 = extractFacePatchSignature384(snap);
                          const ratios12 = computeCraniofacialRatios12(snapLms, snapAspect);
                          const probeRatios: GeometricAnthropometricRatios | undefined =
                            rawGeom || patch384 || ratios12
                              ? {
                                  eyeToNoseRatio: rawGeom?.eyeToNoseRatio ?? 1,
                                  faceWidthToUpperHeight: rawGeom?.faceWidthToUpperHeight ?? 1,
                                  mouthToEyeRatio: rawGeom?.mouthToEyeRatio ?? 1,
                                  noseToChinRatio: rawGeom?.noseToChinRatio ?? 1,
                                  ...(patch384 ? { appearancePatch384: patch384 } : {}),
                                  ...(ratios12 ? { craniofacialRatios12: ratios12 } : {}),
                                }
                              : undefined;
                          const livenessEvidence = {
                            biologicalVerified: snapBio.biologicalVerified,
                            blinkCount: snapBio.blinkCount,
                            spoofRisk: snapBio.spoofScore,
                            nonRigidScore: snapBio.nonRigidScore,
                            rppgScore: snapBio.rppgScore,
                            faceHeightRatio: snapFaceH,
                            engine: BIOMETRIC_ENGINE_ID,
                            forceRefresh: true,
                            ...(probeRatios ? { geometricRatios: probeRatios } : {}),
                          };

                          if (!confirmedLockRef.current && biometricCandidatesRef.current.length > 0) {
                            const evalRes = evaluateLiveMatch1toN(
                              vector,
                              biometricCandidatesRef.current,
                              [],
                              undefined,
                              undefined,
                              probeRatios,
                            );
                            const streakRes = streakTrackerRef.current.step(evalRes, {
                              spoofDetected: false,
                              biologicalVerified: snapBio.biologicalVerified,
                            });
                            setAutoScanCount(streakRes.streak);
                            setLastRawCosine(evalRes.topSimilarity);

                            const isHudMatch = Boolean(
                              streakRes.confirmed &&
                                streakRes.candidate &&
                                evalRes.topSimilarity >= BIOMETRIC_MATCH_THRESHOLD &&
                                streakRes.streak >= BIOMETRIC_REQUIRED_STREAK,
                            );
                            setLiveMatchHud(
                              isHudMatch && streakRes.candidate
                                ? {
                                    candidate: streakRes.candidate.sourceEntry,
                                    confidencePercent: streakRes.confidencePercent,
                                    streak: streakRes.streak,
                                    confirmed: streakRes.confirmed,
                                  }
                                : null,
                            );

                            if (
                              streakRes.confirmed &&
                              streakRes.candidate &&
                              snapBio.biologicalVerified &&
                              !confirmedLockRef.current
                            ) {
                              confirmedLockRef.current = true;
                              const matchedConf = Math.round(streakRes.confidencePercent);
                              const localCand = streakRes.candidate;
                              let matchedNow = false;
                              let serverNetworkFailed = false;
                              let serverRejected = false;
                              try {
                                const verified = await apiClient.verifyFaceLogin(vector, livenessEvidence);
                                if (!active) {
                                  return;
                                }
                                if (
                                  verified.error === 'NO_ENROLLED_BIOMETRICS' ||
                                  verified.error === 'SPOOF_DETECTED' ||
                                  verified.error === 'AMBIGUOUS_CLOSE_CANDIDATES'
                                ) {
                                  serverRejected = true;
                                } else if (
                                  verified.matched &&
                                  verified.patient &&
                                  verified.confidencePercent >= Math.round(BIOMETRIC_MATCH_THRESHOLD * 100)
                                ) {
                                  matchedNow = true;
                                  scanMatched = true;
                                  playAppleFaceIdUnlockChime(true);
                                  setMatchResult({
                                    matched: true,
                                    confidencePercent: verified.confidencePercent,
                                    patient: verified.patient,
                                  });
                                  return;
                                } else {
                                  serverRejected = true;
                                }
                              } catch {
                                serverNetworkFailed = true;
                                if (!active) {
                                  return;
                                }
                              } finally {
                                if (!matchedNow) {
                                  confirmedLockRef.current = false;
                                }
                              }

                              if (
                                !matchedNow &&
                                serverNetworkFailed &&
                                !serverRejected &&
                                localCand &&
                                evalRes.topSimilarity >= BIOMETRIC_MATCH_THRESHOLD &&
                                evalRes.topFinalScore >= BIOMETRIC_FINAL_SCORE_THRESHOLD &&
                                streakRes.streak >= BIOMETRIC_REQUIRED_STREAK
                              ) {
                                confirmedLockRef.current = true;
                                scanMatched = true;
                                setMatchResult({
                                  matched: true,
                                  confidencePercent: matchedConf,
                                  patient: {
                                    id: localCand.patientId,
                                    hn: localCand.hn,
                                    fullName: localCand.fullName,
                                    nextAppointmentDate: localCand.nextAppointmentDate,
                                  },
                                });
                                return;
                              }

                              streakTrackerRef.current.reset();
                              setAutoScanCount(0);
                              setLastRawCosine(0);
                              setLiveMatchHud(null);
                              setMatchResult({
                                matched: false,
                                confidencePercent: Math.round(evalRes.confidencePercent),
                                reason: 'กำลังตรวจสอบใบหน้า...',
                              });
                              void fetchLiveBiometricsFromSupabase(apiClient)
                                .then((loaded) => {
                                  if (active) biometricCandidatesRef.current = loaded.compatibleCandidates;
                                })
                                .catch(() => {});
                            }
                          }
                        } catch {
                          confirmedLockRef.current = false;
                        } finally {
                          embedInFlight = false;
                        }
                      })();
                    }, 0);
                  }
                }
              }
            }
          } catch {
            confirmedLockRef.current = false;
          } finally {
            if (active && !scanMatched) {
              rafId = requestAnimationFrame(loop);
            }
          }
        };

        rafId = requestAnimationFrame(loop);
      } catch (err) {
        if (active) {
          setCameraError(err instanceof Error ? err.message : 'ไม่สามารถเข้าถึงกล้องได้');
        }
      }
    }

    void startLiveVerification();
    return () => {
      active = false;
      cancelAnimationFrame(rafId);
      landmarker = null;
      stream?.getTracks().forEach((tr) => tr.stop());
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
    };
  }, [open, apiClient]);

  if (!open) return null;

  const handleScanFrame = async () => {
    const bioNow = bioReportRef.current;
    if (!bioNow?.biologicalVerified || bioNow.spoofDetected) {
      setMatchResult({
        matched: false,
        confidencePercent: 0,
        reason: bioNow?.spoofDetected
          ? 'ตรวจพบภาพถ่ายหรือหน้าจอมือถือ — ระบบปฏิเสธการสแกนด้วยรูปภาพ'
          : 'กรุณากะพริบตา 1 ครั้ง หน้ากล้องเพื่อยืนยันสิ่งมีชีวิตก่อนกดสแกน',
      });
      return;
    }
    setScanning(true);
    setMatchResult(null);
    confirmedLockRef.current = false;
    streakTrackerRef.current.reset();
    try {
      let probeVector: number[] | null = null;
      let manualRatios: GeometricAnthropometricRatios | undefined;
      if (videoRef.current && videoRef.current.readyState >= 2) {
        const snap = captureCanonicalFaceSnapshot(
          videoRef.current,
          latestDetectedBoxRef.current ?? null,
          null,
          latestDetectedLandmarksRef.current,
        );
        const extracted = snap ? await extractCanonicalFaceDescriptor(snap) : null;
        probeVector = extracted?.embedding ?? null;
        const lmsNow = latestDetectedLandmarksRef.current;
        const rawGeom = lmsNow ? computeGeometricAnthropometricRatios(lmsNow) : null;
        const patch384 = snap ? extractFacePatchSignature384(snap) : null;
        const ratios12 = lmsNow
          ? computeCraniofacialRatios12(
              lmsNow,
              (videoRef.current.videoWidth || 1280) / (videoRef.current.videoHeight || 720),
            )
          : null;
        if (rawGeom || patch384 || ratios12) {
          manualRatios = {
            eyeToNoseRatio: rawGeom?.eyeToNoseRatio ?? 1,
            faceWidthToUpperHeight: rawGeom?.faceWidthToUpperHeight ?? 1,
            mouthToEyeRatio: rawGeom?.mouthToEyeRatio ?? 1,
            noseToChinRatio: rawGeom?.noseToChinRatio ?? 1,
            ...(patch384 ? { appearancePatch384: patch384 } : {}),
            ...(ratios12 ? { craniofacialRatios12: ratios12 } : {}),
          };
        }
      }
      if (!probeVector) {
        setMatchResult({
          matched: false,
          confidencePercent: 0,
          reason: 'ไม่พบสัญญาณใบหน้าจริงจากกล้อง กรุณามองกล้องและกะพริบตา',
        });
        return;
      }
      const localEval = evaluateLiveMatch1toN(
        probeVector,
        biometricCandidatesRef.current,
        [],
        undefined,
        undefined,
        manualRatios,
      );
      try {
        const verified = await apiClient.verifyFaceLogin(probeVector, {
          biologicalVerified: bioNow.biologicalVerified,
          blinkCount: bioNow.blinkCount,
          spoofRisk: bioNow.spoofScore,
          nonRigidScore: bioNow.nonRigidScore,
          rppgScore: bioNow.rppgScore,
          engine: BIOMETRIC_ENGINE_ID,
          ...(manualRatios ? { geometricRatios: manualRatios } : {}),
        });
        const manualMatched = Boolean(
          verified.matched &&
            verified.patient &&
            verified.confidencePercent >= Math.round(BIOMETRIC_MATCH_THRESHOLD * 100),
        );
        if (manualMatched) {
          confirmedLockRef.current = true;
        }
        setMatchResult({
          matched: manualMatched,
          confidencePercent: verified.confidencePercent,
          reason: verified.failureReasons?.[0],
          patient: verified.patient,
        });
      } catch {
        // Offline fallback only when local strict triple-gate passed
        if (localEval.matched && localEval.topCandidate) {
          confirmedLockRef.current = true;
          setMatchResult({
            matched: true,
            confidencePercent: localEval.confidencePercent,
            patient: {
              id: localEval.topCandidate.patientId,
              hn: localEval.topCandidate.hn,
              fullName: localEval.topCandidate.fullName,
              nextAppointmentDate: localEval.topCandidate.nextAppointmentDate,
            },
          });
          return;
        }
        throw new Error('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ยืนยันใบหน้าได้');
      }
    } catch (err) {
      setMatchResult({
        matched: false,
        confidencePercent: 0,
        reason: err instanceof Error ? err.message : 'สแกนใบหน้าไม่สำเร็จ',
      });
    } finally {
      setScanning(false);
    }
  };

  const welcomeProgressRatio = matchResult?.matched
    ? 1
    : Math.max(0, Math.min(1, autoScanCount / BIOMETRIC_REQUIRED_STREAK));
  const welcomeGlyphState = matchResult?.matched
    ? 'verified'
    : spoofDetectedNow
      ? 'error'
      : hudBox
        ? 'scanning'
        : 'idle';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#090D16]/70 p-4 backdrop-blur-md animate-backdrop-fade">
      <div className="w-full max-w-lg rounded-3xl bg-white p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-4 text-xs animate-popup-spring">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <AppleFaceIdGlyph state={welcomeGlyphState} size={28} />
            <div className="min-w-0">
              <h3 className="text-base font-black text-slate-900 truncate">{sm.welcomeTitle}</h3>
              <p className="text-[11px] text-slate-500 truncate">
                Face ID 3D (Webcam TrueDepth) • 478-pt 3D Mesh + Attention + Neural 1024-D
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="rounded-xl p-1 text-slate-400 hover:bg-slate-100 shrink-0 cursor-pointer">
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Apple iPhone Face ID Dark-Glass Circular TrueDepth Viewfinder */}
        <div className="relative flex flex-col items-center justify-center overflow-hidden rounded-3xl bg-[#090D16] py-5 px-4 border border-slate-800 shadow-inner space-y-3">
          <div className="relative flex h-[256px] w-[256px] items-center justify-center">
            <svg
              width="256"
              height="256"
              viewBox="0 0 256 256"
              className="pointer-events-none absolute inset-0"
              aria-label="Apple-style Face ID verification radial ring"
            >
              {Array.from({ length: 60 }).map((_, idx) => {
                const rad = ((idx * 6 - 90) * Math.PI) / 180;
                const filled = idx < Math.round(welcomeProgressRatio * 60);
                const innerR = 110;
                const outerR = filled ? 124 : 119;
                const stroke = spoofDetectedNow
                  ? '#FF453A'
                  : filled
                    ? '#30D158'
                    : hudBox
                      ? 'rgba(56,189,248,0.45)'
                      : 'rgba(255,255,255,0.22)';
                return (
                  <line
                    key={idx}
                    x1={128 + innerR * Math.cos(rad)}
                    y1={128 + innerR * Math.sin(rad)}
                    x2={128 + outerR * Math.cos(rad)}
                    y2={128 + outerR * Math.sin(rad)}
                    stroke={stroke}
                    strokeWidth={filled ? 3 : 2}
                    strokeLinecap="round"
                  />
                );
              })}
            </svg>

            <div
              className={`relative h-[212px] w-[212px] overflow-hidden rounded-full border-2 bg-slate-950 ${
                spoofDetectedNow
                  ? 'border-rose-500 shadow-[0_0_28px_rgba(255,69,58,0.45)]'
                  : matchResult?.matched
                    ? 'border-emerald-400 shadow-[0_0_32px_rgba(48,209,88,0.5)]'
                    : 'border-white/20'
              }`}
            >
              <video ref={videoRef} playsInline muted className="h-full w-full object-cover -scale-x-100" />
              <canvas
                ref={welcomeMeshCanvasRef}
                className="pointer-events-none absolute inset-0 h-full w-full z-10"
              />

              {matchResult?.matched && (
                <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-slate-950/85 animate-popup-spring">
                  <AppleFaceIdGlyph state="verified" size={68} />
                  <div className="mt-2 text-xs font-black text-emerald-300">ยืนยันตัวตนสำเร็จ</div>
                </div>
              )}

              {cameraError && (
                <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-slate-950/95 p-5 text-center text-white">
                  <Camera className="h-8 w-8 mb-2 text-rose-400" />
                  <p className="font-bold text-xs">{cameraError}</p>
                </div>
              )}
            </div>
          </div>

          {/* Live Dynamic Island Status Pill */}
          <div className="w-full max-w-sm rounded-2xl border border-white/15 bg-white/8 px-3.5 py-2 text-center backdrop-blur-sm">
            {spoofDetectedNow ? (
              <div className="text-xs font-black text-rose-300">
                ตรวจพบภาพถ่ายหรือหน้าจอมือถือ — กรุณาใช้ใบหน้าจริงและกะพริบตา
              </div>
            ) : matchResult?.matched && matchResult.patient ? (
              <div className="text-xs font-black text-emerald-300">
                ยืนยันเจ้าของบัญชี: {matchResult.patient.fullName} ({matchResult.confidencePercent}%)
              </div>
            ) : !hudBox ? (
              <div className="text-xs font-bold text-slate-300">
                วางใบหน้าให้อยู่ในกรอบวงกลมเพื่อยืนยันตัวตนแบบ Face ID
              </div>
            ) : !bioStatus?.biologicalVerified ? (
              <div className="text-xs font-extrabold text-sky-300">
                กำลังตรวจจับโครงหน้า 3 มิติ — กรุณามองกล้องหรือกะพริบตาเบาๆ
              </div>
            ) : liveMatchHud?.confirmed && liveMatchHud?.candidate ? (
              <div className="text-xs font-black text-emerald-300">
                พบผู้ป่วย: {liveMatchHud.candidate.fullName} ({liveMatchHud.confidencePercent.toFixed(1)}%)
              </div>
            ) : lastRawCosine >= BIOMETRIC_MATCH_THRESHOLD && autoScanCount > 0 ? (
              <div className="text-xs font-extrabold text-emerald-300">
                กำลังปลดล็อก Face ID... ({autoScanCount}/{BIOMETRIC_REQUIRED_STREAK})
              </div>
            ) : (
              <div className="text-xs font-extrabold text-sky-300">
                กำลังตรวจสอบเอกลักษณ์ใบหน้า 3 มิติ (1024-D)...
              </div>
            )}
          </div>
        </div>

        {matchResult && (
          <div
            className={`rounded-2xl border p-4 space-y-2 animate-toast-in ${
              matchResult.matched && matchResult.patient
                ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
                : 'border-amber-200 bg-amber-50 text-amber-950'
            }`}
          >
            {matchResult.matched && matchResult.patient ? (
              <>
                <div className="flex items-center justify-between font-extrabold">
                  <span className="inline-flex items-center gap-1.5 text-emerald-700">
                    <CheckCircle2 className="h-4 w-4 shrink-0" /> {sm.matchedOk} ({matchResult.confidencePercent}%)
                  </span>
                  <span className="font-mono text-sky-700">{matchResult.patient.hn}</span>
                </div>
                <div className="text-sm font-black">{matchResult.patient.fullName}</div>
                {checkInErr && (
                  <div className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] font-bold text-rose-700">
                    {checkInErr}
                  </div>
                )}
                <button
                  type="button"
                  disabled={checkingIn}
                  onClick={async () => {
                    if (checkingIn) return;
                    const pid = matchResult.patient!.id;
                    const pname = matchResult.patient!.fullName;
                    setCheckingIn(true);
                    setCheckInErr(null);
                    try {
                      await apiClient.quickCheckInPatient(pid, 'เช็คอินผ่านต้อนรับ & สแกนหน้า');
                      onCheckInSuccess(pid, pname);
                      onClose();
                    } catch (err) {
                      setCheckInErr(
                        err instanceof Error ? err.message : 'เช็คอินไม่สำเร็จ กรุณาลองใหม่อีกครั้ง',
                      );
                    } finally {
                      setCheckingIn(false);
                    }
                  }}
                  className="btn-azure-primary w-full whitespace-nowrap h-10 px-4 inline-flex items-center justify-center rounded-xl font-extrabold text-white disabled:opacity-50 cursor-pointer"
                >
                  {checkingIn ? sm.savingBtn : sm.checkInTodayBtn}
                </button>
              </>
            ) : (
              <div className="flex items-center justify-between gap-2">
                <span>
                  ยังไม่พบบัญชีที่ตรงกับใบหน้านี้ ({matchResult.confidencePercent}%) — {matchResult.reason || 'กรุณาลงทะเบียนใหม่'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenNewEnrollment();
                  }}
                  className="btn-azure-sky shrink-0 rounded-xl px-3 py-1.5 font-bold text-white cursor-pointer"
                >
                  + ลงทะเบียนใหม่
                </button>
              </div>
            )}
          </div>
        )}

        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenNewEnrollment();
            }}
            className="btn-azure-white whitespace-nowrap h-10 px-4 inline-flex items-center justify-center gap-1.5 rounded-xl font-bold cursor-pointer"
          >
            <UserPlus className="h-4 w-4 text-[#0284C7] shrink-0" />
            {sm.enrollNewPatientBtn}
          </button>
          <button
            type="button"
            disabled={scanning}
            onClick={() => void handleScanFrame()}
            className="btn-azure-primary btn-azure-glow whitespace-nowrap h-10 px-5 inline-flex items-center justify-center gap-1.5 rounded-xl font-extrabold text-white disabled:opacity-50 cursor-pointer"
          >
            <ScanFace className="h-4 w-4 shrink-0" />
            {scanning ? sm.scanningFaceBtn : sm.startFaceMatchBtn}
          </button>
        </div>
      </div>
    </div>
  );
}

export function ResetPasswordModal({
  user,
  apiClient,
  onClose,
  onSuccess,
}: {
  user: UserAccount | null;
  apiClient: DrTechCaresApiClient;
  onClose: () => void;
  onSuccess: (msg: string) => void;
}) {
  const { lang } = useClinicalI18n();
  const sm = SUBMODAL_TEXT[lang];
  const isPatientUser = user?.role === 'patient';
  const minPasswordLength = isPatientUser ? 4 : 6;
  const [newPassword, setNewPassword] = useState(isPatientUser ? '1234' : 'Staff@2026');
  const [saving, setSaving] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  useEffect(() => {
    setNewPassword(user?.role === 'patient' ? '1234' : 'Staff@2026');
    setErrMsg(null);
    setSaving(false);
  }, [user?.id, user?.role]);

  if (!user) return null;
  const displayUsername = user.username.replace(/^@+/, '');

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F4C81]/35 p-4 backdrop-blur-sm animate-backdrop-fade">
      <div className="w-full max-w-sm rounded-3xl bg-white p-6 shadow-2xl border border-slate-200 space-y-4 text-xs animate-popup-spring">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 min-w-0">
            <KeyRound className="h-4 w-4 text-sky-600 shrink-0" />
            <h3 className="text-sm font-black text-slate-900 truncate">
              {sm.resetPwdTitle} @{displayUsername}
            </h3>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700 shrink-0">
            <X className="h-4 w-4" />
          </button>
        </div>
        {errMsg && <div className="rounded-xl bg-rose-50 px-3 py-2 text-rose-700 font-semibold animate-toast-in animate-gentle-shake">{errMsg}</div>}
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (newPassword.trim().length < minPasswordLength) {
              setErrMsg(
                isPatientUser
                  ? 'กรุณากรอกรหัสผ่านหรือ PIN อย่างน้อย 4 ตัวอักษร'
                  : 'กรุณากรอกรหัสผ่านอย่างน้อย 6 ตัวอักษร',
              );
              return;
            }
            setSaving(true);
            setErrMsg(null);
            try {
              await apiClient.resetUserPassword(user.id, newPassword.trim());
              onSuccess(`รีเซ็ตรหัสผ่าน/PIN ของ @${displayUsername} เรียบร้อยแล้ว`);
              onClose();
            } catch (err) {
              setErrMsg(err instanceof Error ? err.message : 'รีเซ็ตรหัสผ่านไม่สำเร็จ');
            } finally {
              setSaving(false);
            }
          }}
          className="space-y-3"
        >
          <div>
            <label className="block font-bold text-slate-600 mb-1">{sm.newPwdLabel}</label>
            <input
              required
              minLength={minPasswordLength}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2.5 font-mono text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="whitespace-nowrap h-10 px-4 inline-flex items-center justify-center rounded-xl border border-slate-200 font-bold"
            >
              {sm.cancelBtn}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="whitespace-nowrap h-10 px-4 inline-flex items-center justify-center rounded-xl bg-sky-600 font-extrabold text-white hover:bg-sky-500 disabled:opacity-50"
            >
              {saving ? sm.savingBtn : sm.saveNewPwdBtn}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function getTodayLocalIso(): string {
  const now = new Date();
  return formatIsoYmd(now.getFullYear(), now.getMonth(), now.getDate());
}

export function PatientProfileAndHistoryModal({
  patient,
  initialTab = 'profile',
  apiClient,
  currentUser,
  ptUsers,
  sessions,
  onClose,
  onRefresh,
  onOpenFaceScan,
  onOpenLinkEhr,
  onFlash,
}: {
  patient: PatientRecord | null;
  initialTab?: 'profile' | 'history';
  apiClient: DrTechCaresApiClient;
  currentUser: UserAccount;
  ptUsers: UserAccount[];
  sessions: RehabSessionRecord[];
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onOpenFaceScan: (patient: PatientRecord) => void;
  onOpenLinkEhr?: (patient: PatientRecord) => void;
  onFlash: (kind: 'success' | 'error', msg: string) => void;
}) {
  const { lang } = useClinicalI18n();
  const sm = SUBMODAL_TEXT[lang];
  const [modalTab, setModalTab] = useState<'profile' | 'history'>(initialTab);
  const [fullName, setFullName] = useState('');
  const [age, setAge] = useState(45);
  const [gender, setGender] = useState('ชาย');
  const [phone, setPhone] = useState('');
  const [diagnosis, setDiagnosis] = useState('');
  const [careGroup, setCareGroup] = useState<ElderlyCareGroup>('ELDERLY_GENERAL');
  const [affectedSide, setAffectedSide] = useState<AffectedSide>('NONE');
  const [motorAssessmentScore, setMotorAssessmentScore] = useState<number>(3);
  const [adlDressingScore, setAdlDressingScore] = useState<number>(3);
  const [maxSafeRomDeg, setMaxSafeRomDeg] = useState<number>(150);
  const [sessionHistory, setSessionHistory] = useState<RehabSessionHistoryEntry[]>([]);
  const [assignedPtId, setAssignedPtId] = useState('');
  const [delegatePtId, setDelegatePtId] = useState('');
  const [delegateDate, setDelegateDate] = useState(() => getTodayLocalIso());
  const [delegateNote, setDelegateNote] = useState('');
  const [notes, setNotes] = useState<MedicalNoteRecord[]>([]);
  const [newNote, setNewNote] = useState('');
  const [reportSummary, setReportSummary] = useState('');
  const [reportRec, setReportRec] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setModalTab(initialTab);
  }, [initialTab, patient?.id]);

  useEffect(() => {
    if (!patient) {
      setNotes([]);
      setSessionHistory([]);
      return;
    }
    let cancelled = false;
    setFullName(patient.fullName);
    setAge(patient.age);
    setGender(patient.gender || 'ชาย');
    setPhone(patient.phone || '');
    setDiagnosis(patient.diagnosis || '');
    setCareGroup(patient.careGroup ?? 'ELDERLY_GENERAL');
    setAffectedSide(patient.affectedSide ?? 'NONE');
    setMotorAssessmentScore(patient.motorAssessmentScore ?? 3);
    setAdlDressingScore(patient.adlDressingScore ?? 3);
    setMaxSafeRomDeg(patient.maxSafeRomDeg ?? 150);
    setAssignedPtId(patient.assignedPtId || '');
    setDelegatePtId(patient.delegatedToPtId || patient.assignedPtId || '');
    setDelegateDate(patient.delegationDate || getTodayLocalIso());
    setDelegateNote(patient.delegationNote || '');
    apiClient
      .listMedicalNotes(patient.id)
      .then((n) => {
        if (!cancelled) setNotes(n);
      })
      .catch(() => {
        if (!cancelled) setNotes([]);
      });
    apiClient
      .listRehabSessionHistory(patient.id)
      .then((h) => {
        if (!cancelled) setSessionHistory(h);
      })
      .catch(() => {
        if (!cancelled) setSessionHistory(patient.rehabSessionHistory ?? []);
      });
    return () => {
      cancelled = true;
    };
  }, [patient?.id, apiClient]);

  const patientSessions = useMemo(
    () => (patient ? sessions.filter((s) => s.patientId === patient.id) : []),
    [sessions, patient?.id],
  );
  const ptNameMap = useMemo(() => new Map(ptUsers.map((p) => [p.id, p.fullName])), [ptUsers]);
  const historyTrend = useMemo(() => {
    const timeline = [...sessionHistory].sort(
      (a, b) => new Date(a.sessionDate).getTime() - new Date(b.sessionDate).getTime(),
    );
    const byExercise = new Map<string, RehabSessionHistoryEntry[]>();
    for (const row of timeline) {
      const list = byExercise.get(row.exerciseCode) ?? [];
      list.push(row);
      byExercise.set(row.exerciseCode, list);
    }
    const comparisons = Array.from(byExercise.entries()).map(([code, list]) => {
      const first = list[0];
      const latest = list[list.length - 1];
      const base = first.baselineRomDeg || first.achievedMaxRomDeg;
      const delta = Number((latest.achievedMaxRomDeg - base).toFixed(1));
      return { code, name: latest.exerciseName || code, first, latest, base, delta, count: list.length };
    });
    const chartPts = timeline.slice(-10);
    return { comparisons, chartPts };
  }, [sessionHistory]);

  if (!patient) return null;

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F4C81]/45 p-2 sm:p-4 md:p-6 backdrop-blur-sm animate-backdrop-fade"
    >
      <div className="w-[96vw] max-w-[1280px] max-h-[94dvh] overflow-y-auto rounded-[32px] bg-white p-5 sm:p-7 md:p-8 shadow-2xl border-2 border-sky-200/90 space-y-6 text-base sm:text-lg animate-popup-spring">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-slate-100 pb-5">
          <div className="flex items-center gap-4 min-w-0 flex-1">
            {patient.faceImageUrl ? (
              <img
                src={patient.faceImageUrl}
                alt={patient.fullName}
                className="h-16 w-16 sm:h-20 sm:w-20 rounded-2xl object-cover border-2 border-emerald-200 shrink-0 shadow-xs"
              />
            ) : (
              <div className="flex h-16 w-16 sm:h-20 sm:w-20 shrink-0 items-center justify-center rounded-2xl bg-emerald-50 border-2 border-emerald-200 text-emerald-700 font-black text-2xl sm:text-3xl">
                {patient.fullName.slice(0, 1)}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                <span className="whitespace-nowrap rounded-xl bg-sky-100 px-3.5 py-1 font-mono text-base sm:text-lg font-extrabold text-sky-800 shrink-0">
                  {patient.hn}
                </span>
                <h3 className="text-2xl sm:text-3xl font-black text-slate-900 leading-snug break-words">
                  {patient.fullName}
                </h3>
              </div>
              <p className="text-base sm:text-lg font-semibold text-slate-600 mt-1.5">
                {sm.agePrefix} {patient.age} {sm.ageUnit} ({patient.gender || 'ชาย'}) • PT:{' '}
                {ptNameMap.get(patient.delegatedToPtId || patient.assignedPtId) || 'กภ. ประจำคลินิก'}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {onOpenLinkEhr && (
              <button
                type="button"
                onClick={() => onOpenLinkEhr(patient)}
                className="whitespace-nowrap h-11 sm:h-12 px-4 sm:px-5 inline-flex items-center justify-center gap-2 rounded-2xl border-2 border-indigo-200 bg-indigo-50 text-sm sm:text-base font-extrabold text-indigo-700 hover:bg-indigo-100 cursor-pointer transition-colors"
              >
                <Link2 className="h-4 w-4 sm:h-5 sm:w-5 shrink-0" />
                <span>เชื่อมโยง/ส่งต่อประวัติการรักษา (Link EHR)</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenFaceScan(patient);
              }}
              className="whitespace-nowrap h-11 sm:h-12 px-4 sm:px-5 inline-flex items-center justify-center rounded-2xl border-2 border-emerald-200 bg-emerald-50 text-sm sm:text-base font-extrabold text-emerald-700 hover:bg-emerald-100 cursor-pointer transition-colors"
            >
              {sm.sendFaceScanBtn}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="ปิดหน้าต่าง"
              className="inline-flex h-11 w-11 sm:h-12 sm:w-12 items-center justify-center rounded-2xl border-2 border-slate-200 bg-slate-50 text-slate-500 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 transition-colors cursor-pointer"
            >
              <X className="h-6 w-6 stroke-[2.5]" />
            </button>
          </div>
        </div>

        {/* 5-Angle Face ID Reference Strip */}
        {(patient.angleImageUrls || (patient.faceImageUrls && patient.faceImageUrls.length > 0)) && (
          <div className="rounded-3xl border-2 border-emerald-200 bg-emerald-50/50 p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <span className="text-base sm:text-lg font-extrabold text-emerald-950">
                ภาพถ่ายใบหน้า Face ID 5 มุมมอง ({patient.faceFramesCount ?? 0} เฟรม)
              </span>
              <span className="text-sm sm:text-base font-bold text-emerald-700">
                {
                  (
                    patient.angleImageUrls
                      ? Object.values(patient.angleImageUrls).filter(Boolean).length
                      : patient.faceImageUrls?.length ?? 0
                  )
                }{' '}
                รูปที่จัดเก็บในระบบ
              </span>
            </div>
            {patient.angleImageUrls ? (
              <div className="grid grid-cols-5 gap-2.5 sm:gap-3.5">
                {(
                  [
                    ['center', 'หน้าตรง'],
                    ['left', 'หันซ้าย'],
                    ['right', 'หันขวา'],
                    ['up', 'เงยหน้า'],
                    ['down', 'ก้มหน้า'],
                  ] as const
                ).map(([key, label]) => {
                  const src = patient.angleImageUrls?.[key];
                  return (
                    <div
                      key={key}
                      className="rounded-2xl border-2 border-emerald-200 bg-white overflow-hidden flex flex-col items-center card-hover-lift animate-card-enter"
                    >
                      {src ? (
                        <a href={src} target="_blank" rel="noreferrer" className="w-full block">
                          <img
                            src={src}
                            alt={label}
                            className="h-24 sm:h-28 w-full object-cover"
                          />
                        </a>
                      ) : (
                        <div className="h-24 sm:h-28 w-full bg-slate-100 flex items-center justify-center text-sm text-slate-400">
                          -
                        </div>
                      )}
                      <span className="py-2 text-sm sm:text-base font-extrabold text-slate-800">{label}</span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="flex flex-wrap gap-3">
                {patient.faceImageUrls?.map((url, idx) => (
                  <a
                    key={`${url}-${idx}`}
                    href={url}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-2xl border-2 border-emerald-200 bg-white overflow-hidden block"
                  >
                    <img
                      src={url}
                      alt={`Face angle ${idx + 1}`}
                      className="h-24 w-28 object-cover"
                    />
                  </a>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Modal Sub-tabs */}
        <div className="inline-flex rounded-2xl border-2 border-slate-200 bg-slate-50 p-1.5 font-extrabold">
          <button
            type="button"
            onClick={() => setModalTab('profile')}
            className={`whitespace-nowrap h-11 sm:h-12 px-5 sm:px-6 inline-flex items-center justify-center gap-2 rounded-xl text-base sm:text-lg transition-all cursor-pointer ${
              modalTab === 'profile' ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            <FileText className="h-5 w-5 shrink-0" /> {sm.profileTab}
          </button>
          <button
            type="button"
            onClick={() => setModalTab('history')}
            className={`whitespace-nowrap h-11 sm:h-12 px-5 sm:px-6 inline-flex items-center justify-center gap-2 rounded-xl text-base sm:text-lg transition-all cursor-pointer ${
              modalTab === 'history' ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            <Activity className="h-5 w-5 shrink-0" /> {sm.historyTab} ({patientSessions.length})
          </button>
        </div>

        <div key={modalTab} className="animate-view-enter space-y-6">
        {modalTab === 'profile' ? (
          <>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setSaving(true);
                try {
                  await apiClient.updatePatient(patient.id, {
                    fullName: fullName.trim(),
                    age: Number(age),
                    gender,
                    phone: phone.trim(),
                    diagnosis: diagnosis.trim(),
                    careGroup,
                    affectedSide,
                    motorAssessmentScore,
                    adlDressingScore,
                    maxSafeRomDeg,
                    assignedPtId: currentUser.role === 'super_admin' ? assignedPtId : undefined,
                  });
                  onFlash('success', `อัปเดตประวัติคนไข้ ${fullName} เรียบร้อยแล้ว`);
                  await onRefresh();
                } catch (err) {
                  onFlash('error', err instanceof Error ? err.message : 'อัปเดตประวัติไม่สำเร็จ');
                } finally {
                  setSaving(false);
                }
              }}
              className="rounded-3xl border-2 border-slate-200 bg-slate-50/60 p-5 sm:p-6 space-y-4"
            >
              <div className="text-lg sm:text-xl font-black text-slate-900">{sm.editProfileHeading}</div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="ชื่อ-นามสกุล"
                  className="rounded-xl border-2 border-slate-200 bg-white px-4 py-3 text-base sm:text-lg font-semibold sm:col-span-2"
                />
                <div className="flex gap-2">
                  <input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={120}
                    value={age}
                    onKeyDown={(e) => {
                      if (['e', 'E', '+', '-', '.'].includes(e.key)) e.preventDefault();
                    }}
                    onChange={(e) => {
                      const digits = e.target.value.replace(/\D/g, '').slice(0, 3);
                      setAge(digits ? Math.min(120, Number(digits)) : 0);
                    }}
                    className="w-24 rounded-xl border-2 border-slate-200 bg-white px-3 py-3 text-center text-base sm:text-lg font-bold"
                  />
                  <select
                    value={gender}
                    onChange={(e) => setGender(e.target.value)}
                    className="flex-1 rounded-xl border-2 border-slate-200 bg-white px-3 py-3 text-base sm:text-lg font-semibold"
                  >
                    <option value="ชาย">ชาย</option>
                    <option value="หญิง">หญิง</option>
                    <option value="อื่นๆ">อื่นๆ</option>
                  </select>
                </div>
                <input
                  type="tel"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={10}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                  placeholder="เบอร์โทร"
                  className="rounded-xl border-2 border-slate-200 bg-white px-4 py-3 text-base sm:text-lg font-semibold"
                />
                <input
                  value={diagnosis}
                  onChange={(e) => setDiagnosis(e.target.value)}
                  placeholder="การวินิจฉัยโรค"
                  className="rounded-xl border-2 border-slate-200 bg-white px-4 py-3 text-base sm:text-lg font-semibold sm:col-span-2"
                />
              </div>

              {/* Elderly Rehabilitation Profile & 0-6 Motor Scale */}
              <div className="rounded-2xl border-2 border-emerald-200 bg-emerald-50/40 p-4 sm:p-5 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-base sm:text-lg font-black text-emerald-950">
                    ข้อมูลกายภาพผู้สูงอายุ &amp; ประเมินกำลังกล้ามเนื้อ (ระดับ 0–6)
                  </span>
                  <span className="rounded-xl bg-white border border-emerald-200 px-3 py-1 font-mono text-sm font-bold text-indigo-700">
                    Universal EHR: {patient.universalHealthLinkCode || `DTC-EHR-${patient.hn}`}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <select
                    value={careGroup}
                    onChange={(e) => setCareGroup(e.target.value as ElderlyCareGroup)}
                    className="rounded-xl border-2 border-emerald-200 bg-white px-3.5 py-3 text-base font-bold"
                  >
                    <option value="ELDERLY_GENERAL">ผู้สูงอายุทั่วไป (สธ.)</option>
                    <option value="ORTHOPEDIC">ผู้สูงอายุข้อเสื่อม/ไหล่ติด (Ortho)</option>
                    <option value="NEURO">ฟื้นฟูระบบประสาทและทรงตัว</option>
                    <option value="MOBILITY_RECOVERY">ผู้สูงอายุพักฟื้นกล้ามเนื้ออ่อนแรง</option>
                    <option value="CLOSE_CARE">ผู้สูงอายุพักฟื้นดูแลใกล้ชิด</option>
                  </select>
                  <select
                    value={affectedSide}
                    onChange={(e) => setAffectedSide(e.target.value as AffectedSide)}
                    className="rounded-xl border-2 border-emerald-200 bg-white px-3.5 py-3 text-base font-bold"
                  >
                    <option value="LEFT">อ่อนแรง: แขนซ้าย (LEFT)</option>
                    <option value="RIGHT">อ่อนแรง: แขนขวา (RIGHT)</option>
                    <option value="BOTH">อ่อนแรง: ทั้ง 2 ข้าง (BOTH)</option>
                    <option value="NONE">ปกติ/สมดุล (NONE)</option>
                  </select>
                  <input
                    type="number"
                    min={30}
                    max={180}
                    value={maxSafeRomDeg}
                    onChange={(e) => setMaxSafeRomDeg(Math.max(30, Math.min(180, Number(e.target.value) || 30)))}
                    placeholder="Safe ROM (°)"
                    title="Safe Max ROM (องศาปลอดภัยสูงสุด)"
                    className="rounded-xl border-2 border-emerald-200 bg-white px-3.5 py-3 font-mono text-base font-bold text-emerald-800"
                  />
                  <select
                    value={adlDressingScore}
                    onChange={(e) => setAdlDressingScore(Number(e.target.value))}
                    className="rounded-xl border-2 border-emerald-200 bg-white px-3.5 py-3 text-base font-bold"
                  >
                    {[0, 1, 2, 3, 4, 5].map((sc) => (
                      <option key={sc} value={sc}>
                        ADL ใส่เสื้อ: {sc}/5
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-7 gap-2">
                  {MAHIDOL_MOTOR_SCALE.map((lvl) => (
                    <button
                      key={lvl.score}
                      type="button"
                      onClick={() => {
                        setMotorAssessmentScore(lvl.score);
                        setMaxSafeRomDeg(lvl.recommendedMaxRomDeg);
                      }}
                      className={`rounded-xl border-2 py-2.5 text-center text-lg sm:text-xl font-black transition cursor-pointer ${
                        motorAssessmentScore === lvl.score
                          ? 'border-emerald-600 bg-emerald-600 text-white'
                          : 'border-emerald-200 bg-white text-slate-700 hover:bg-emerald-100'
                      }`}
                    >
                      {lvl.score}
                    </button>
                  ))}
                </div>
                <div className="text-base text-emerald-950 font-semibold leading-relaxed">
                  {MAHIDOL_MOTOR_SCALE[motorAssessmentScore]?.titleTh}: {MAHIDOL_MOTOR_SCALE[motorAssessmentScore]?.descTh}
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                {currentUser.role === 'super_admin' && (
                  <select
                    value={assignedPtId}
                    onChange={(e) => setAssignedPtId(e.target.value)}
                    className="rounded-xl border-2 border-slate-200 bg-white px-4 py-3 text-base font-bold"
                  >
                    {ptUsers.map((pt) => (
                      <option key={pt.id} value={pt.id}>
                        PT: {pt.fullName}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="submit"
                  disabled={saving}
                  className="whitespace-nowrap h-12 sm:h-13 px-6 inline-flex items-center justify-center rounded-2xl bg-emerald-600 text-base sm:text-lg font-extrabold text-white hover:bg-emerald-500 disabled:opacity-50 cursor-pointer"
                >
                  {saving ? sm.savingBtn : sm.saveProfileBtn}
                </button>
              </div>
            </form>

            {/* Delegation */}
            <div className="rounded-3xl border-2 border-slate-200 bg-slate-50/80 p-5 sm:p-6 space-y-3.5">
              <div className="text-lg sm:text-xl font-black text-slate-800">{sm.delegateHeading}</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <select
                  value={delegatePtId}
                  onChange={(e) => setDelegatePtId(e.target.value)}
                  className="rounded-xl border-2 border-slate-200 bg-white px-4 py-3 text-base font-semibold"
                >
                  <option value="">-- Primary PT --</option>
                  {ptUsers.map((pt) => (
                    <option key={pt.id} value={pt.id}>
                      {pt.fullName}
                    </option>
                  ))}
                </select>
                <input
                  type="date"
                  value={delegateDate}
                  onChange={(e) => setDelegateDate(e.target.value)}
                  className="rounded-xl border-2 border-slate-200 bg-white px-4 py-3 font-mono text-base font-semibold"
                />
                <input
                  value={delegateNote}
                  onChange={(e) => setDelegateNote(e.target.value)}
                  placeholder="หมายเหตุการฝากเคส..."
                  className="rounded-xl border-2 border-slate-200 bg-white px-4 py-3 text-base"
                />
                <button
                  type="button"
                  disabled={saving}
                  onClick={async () => {
                    if (saving) return;
                    setSaving(true);
                    try {
                      await apiClient.delegatePatientCase(
                        patient.id,
                        delegatePtId || null,
                        delegateNote || undefined,
                        delegatePtId ? delegateDate : undefined,
                      );
                      onFlash('success', 'อัปเดตการฝากเคส PT เรียบร้อยแล้ว');
                      await onRefresh();
                    } catch (err) {
                      onFlash(
                        'error',
                        err instanceof Error ? err.message : 'อัปเดตการฝากเคส PT ไม่สำเร็จ',
                      );
                    } finally {
                      setSaving(false);
                    }
                  }}
                  className="whitespace-nowrap h-12 sm:h-13 px-5 inline-flex items-center justify-center rounded-2xl bg-blue-600 text-base sm:text-lg font-extrabold text-white hover:bg-blue-500 disabled:opacity-50 cursor-pointer"
                >
                  {saving ? sm.savingBtn : sm.updatePtBtn}
                </button>
              </div>
            </div>

            {/* Append-Only Medical Notes */}
            <div className="space-y-3">
              <div className="text-lg sm:text-xl font-black text-slate-900">{sm.notesHeading}</div>
              <div className="max-h-56 overflow-y-auto space-y-2.5 rounded-2xl border-2 border-slate-200 p-4 bg-slate-50/40">
                {notes.map((n) => (
                  <div key={n.id} className="rounded-xl border border-slate-200 bg-white p-4 space-y-1.5">
                    <div className="flex justify-between text-sm text-slate-500">
                      <span className="font-extrabold text-emerald-700">{n.authorName}</span>
                      <span>
                        {new Date(n.createdAt).toLocaleString(lang === 'cn' ? 'zh-CN' : lang === 'en' ? 'en-US' : 'th-TH')}
                      </span>
                    </div>
                    <p className="whitespace-pre-line text-base sm:text-lg text-slate-800">{n.content}</p>
                  </div>
                ))}
                {notes.length === 0 && <p className="text-center text-base text-slate-400 py-4">{sm.emptyNotes}</p>}
              </div>

              <div className="flex gap-3">
                <input
                  value={newNote}
                  onChange={(e) => setNewNote(e.target.value)}
                  placeholder={lang === 'cn' ? '输入临床症状记录...' : lang === 'en' ? 'Enter clinical note...' : 'พิมพ์บันทึกอาการเพิ่มเติม...'}
                  className="flex-1 rounded-xl border-2 border-slate-200 px-4 py-3 text-base sm:text-lg"
                />
                <button
                  type="button"
                  disabled={saving}
                  onClick={async () => {
                    if (!newNote.trim() || saving) return;
                    setSaving(true);
                    try {
                      const created = await apiClient.appendMedicalNote(patient.id, newNote.trim());
                      setNotes((prev) => [created, ...prev]);
                      setNewNote('');
                    } catch (err) {
                      onFlash(
                        'error',
                        err instanceof Error ? err.message : 'บันทึกอาการเพิ่มเติมไม่สำเร็จ',
                      );
                    } finally {
                      setSaving(false);
                    }
                  }}
                  className="whitespace-nowrap h-12 sm:h-13 px-6 inline-flex items-center justify-center rounded-2xl bg-emerald-600 text-base sm:text-lg font-extrabold text-white disabled:opacity-50 cursor-pointer"
                >
                  {saving ? sm.savingBtn : sm.addNoteBtn}
                </button>
              </div>
            </div>

            {/* Treatment Report */}
            <div className="border-t-2 border-slate-100 pt-4 space-y-3">
              <div className="text-lg sm:text-xl font-black text-slate-900">{sm.reportHeading}</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  value={reportSummary}
                  onChange={(e) => setReportSummary(e.target.value)}
                  placeholder={lang === 'cn' ? '康复总结...' : lang === 'en' ? 'Rehab summary...' : 'สรุปผลการฟื้นฟู...'}
                  className="rounded-xl border-2 border-slate-200 px-4 py-3 text-base sm:text-lg"
                />
                <input
                  value={reportRec}
                  onChange={(e) => setReportRec(e.target.value)}
                  placeholder={lang === 'cn' ? '后续建议...' : lang === 'en' ? 'Recommendations...' : 'คำแนะนำต่อเนื่อง...'}
                  className="rounded-xl border-2 border-slate-200 px-4 py-3 text-base sm:text-lg"
                />
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  if (!reportSummary.trim() || saving) return;
                  setSaving(true);
                  try {
                    await apiClient.createTreatmentReport({
                      patientId: patient.id,
                      summary: reportSummary.trim(),
                      aiRecommendation: reportRec.trim() || 'ฝึกต่อเนื่องตามนัดหมาย',
                      scoreSummary: `บันทึกโดย ${currentUser.fullName}`,
                    });
                    setReportSummary('');
                    setReportRec('');
                    onFlash('success', 'ออกใบสรุปผลการรักษาเรียบร้อยแล้ว');
                  } catch (err) {
                    onFlash(
                      'error',
                      err instanceof Error ? err.message : 'ออกใบสรุปผลการรักษาไม่สำเร็จ',
                    );
                  } finally {
                    setSaving(false);
                  }
                }}
                className="whitespace-nowrap h-12 sm:h-13 px-6 inline-flex items-center justify-center rounded-2xl bg-gradient-to-r from-[#0F4C81] to-[#0D9488] text-base sm:text-lg font-extrabold text-white shadow-xs disabled:opacity-50 cursor-pointer"
              >
                {saving ? sm.savingBtn : sm.saveReportBtn}
              </button>
            </div>
          </>
        ) : (
          <div className="space-y-5">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5 text-center">
              <div className="rounded-2xl border-2 border-slate-200 bg-slate-50 p-4 sm:p-5">
                <div className="text-sm sm:text-base font-bold text-slate-500">{sm.statSessions}</div>
                <div className="mt-1 text-2xl sm:text-3xl md:text-4xl font-black text-slate-900">
                  {Math.max(patientSessions.length, sessionHistory.length)} {sm.sessionUnit}
                </div>
              </div>
              <div className="rounded-2xl border-2 border-emerald-200 bg-emerald-50/50 p-4 sm:p-5">
                <div className="text-sm sm:text-base font-bold text-emerald-800">Mahidol Motor Score</div>
                <div className="mt-1 text-2xl sm:text-3xl md:text-4xl font-black text-emerald-700">
                  {patient.motorAssessmentScore ?? 3} / 6
                </div>
              </div>
              <div className="rounded-2xl border-2 border-sky-200 bg-sky-50/50 p-4 sm:p-5">
                <div className="text-sm sm:text-base font-bold text-sky-800">{sm.statMaxRom}</div>
                <div className="mt-1 text-2xl sm:text-3xl md:text-4xl font-black text-sky-700">
                  {Math.max(
                    patientSessions.reduce((max, s) => Math.max(max, s.maxRomDeg), 0),
                    sessionHistory.reduce((max, h) => Math.max(max, h.achievedMaxRomDeg), 0),
                  )}
                  °
                </div>
              </div>
              <div className="rounded-2xl border-2 border-indigo-200 bg-indigo-50/60 p-4 sm:p-5">
                <div className="text-sm sm:text-base font-bold text-indigo-700">Safe ROM Limit</div>
                <div className="mt-1 text-2xl sm:text-3xl md:text-4xl font-black text-indigo-800">
                  {patient.maxSafeRomDeg ?? 150}°
                </div>
              </div>
            </div>

            {/* Historical ROM Progress Comparison & Inline SVG Trend Chart */}
            {(() => {
              const { comparisons, chartPts } = historyTrend;
              return (
                <div className="rounded-3xl border-2 border-emerald-200 bg-emerald-50/35 p-4 sm:p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="inline-flex items-center gap-2 text-lg sm:text-xl font-black text-emerald-950">
                      <TrendingUp className="h-6 w-6 text-emerald-600 shrink-0" />
                      เปรียบเทียบพัฒนาการองศาการเคลื่อนไหว (ROM Progress vs Baseline)
                    </span>
                    {onOpenLinkEhr && (
                      <button
                        type="button"
                        onClick={() => onOpenLinkEhr(patient)}
                        className="inline-flex items-center gap-2 rounded-xl border-2 border-indigo-200 bg-white px-4 py-2 text-sm sm:text-base font-extrabold text-indigo-700 hover:bg-indigo-50 cursor-pointer"
                      >
                        <Link2 className="h-4 w-4 sm:h-5 sm:w-5" />
                        <span>เชื่อมโยง/ส่งต่อประวัติการรักษา (Link EHR)</span>
                      </button>
                    )}
                  </div>

                  {comparisons.length > 0 ? (
                    <div className="space-y-3">
                      {comparisons.map((cmp) => (
                        <div
                          key={cmp.code}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-emerald-200 bg-white px-4 sm:px-5 py-3.5 sm:py-4 shadow-2xs"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="text-lg sm:text-xl font-black text-slate-900 leading-snug break-words">
                              {cmp.name}{' '}
                              <span className="font-mono text-sm font-bold text-slate-500">({cmp.code})</span>
                            </div>
                            <div className="mt-1.5 text-base sm:text-lg font-semibold text-slate-700">
                              ครั้งที่ 1: <span className="font-mono font-extrabold text-slate-900">{cmp.base.toFixed(1)}°</span> →{' '}
                              ครั้งล่าสุด ({cmp.count}):{' '}
                              <span className="font-mono font-black text-sky-700">
                                {cmp.latest.achievedMaxRomDeg.toFixed(1)}°
                              </span>{' '}
                              • PT: {cmp.latest.recordedByPtName || 'กภ. ประจำคลินิก'}
                            </div>
                          </div>
                          <span
                            className={`rounded-full px-4 py-1.5 font-mono text-base sm:text-lg font-black shrink-0 ${
                              cmp.delta >= 0
                                ? 'bg-emerald-100 text-emerald-800 border-2 border-emerald-300'
                                : 'bg-amber-100 text-amber-800 border-2 border-amber-300'
                            }`}
                          >
                            {cmp.delta >= 0 ? `+${cmp.delta.toFixed(1)}° ↑` : `${cmp.delta.toFixed(1)}° ↓`}
                          </span>
                        </div>
                      ))}

                      {chartPts.length >= 2 && (
                        <div className="rounded-2xl border-2 border-slate-200 bg-white p-4 sm:p-5">
                          <div className="text-base sm:text-lg font-extrabold text-slate-600 mb-2">
                            ROM Trend (Latest {chartPts.length} sessions)
                          </div>
                          <svg viewBox="0 0 600 124" className="w-full h-28 sm:h-36">
                            {(() => {
                              const pts = chartPts.map((pt, idx) => {
                                const x = chartPts.length === 1 ? 300 : 28 + (idx * 544) / (chartPts.length - 1);
                                const norm = Math.max(0, Math.min(180, pt.achievedMaxRomDeg)) / 180;
                                const y = 104 - norm * 78;
                                return { x, y, val: pt.achievedMaxRomDeg };
                              });
                              const d = pts
                                .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
                                .join(' ');
                              return (
                                <>
                                  <path d={d} fill="none" stroke="#059669" strokeWidth="4" strokeLinecap="round" />
                                  {pts.map((p, i) => (
                                    <g key={i}>
                                      <circle cx={p.x} cy={p.y} r="6" fill="#0284C7" />
                                      <text x={p.x} y={Math.max(18, p.y - 11)} textAnchor="middle" fontSize="14" fill="#0F4C81" fontWeight="bold">
                                        {Math.round(p.val)}°
                                      </text>
                                    </g>
                                  ))}
                                </>
                              );
                            })()}
                          </svg>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="rounded-2xl border-2 border-dashed border-emerald-200 bg-white/70 p-5 text-center text-base text-slate-500">
                      ยังไม่มีประวัติเปรียบเทียบ ROM (เริ่มสะสมข้อมูลอัตโนมัติเมื่อฝึกหรือบันทึกผลกายภาพ)
                    </div>
                  )}
                </div>
              );
            })()}

            <div className="max-h-96 overflow-y-auto space-y-3">
              {sessionHistory.map((h) => (
                <div key={h.id} className="rounded-2xl border-2 border-slate-200 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="text-lg sm:text-xl font-black text-slate-900 break-words">
                      {h.exerciseName || h.exerciseCode}{' '}
                      <span className="ml-1.5 rounded-lg bg-sky-50 border border-sky-200 px-2.5 py-0.5 font-mono text-sm font-bold text-sky-700">
                        {h.facilityName}
                      </span>
                    </div>
                    <div className="mt-1.5 text-base sm:text-lg font-medium text-slate-600">
                      Max ROM <span className="font-extrabold text-slate-900">{h.achievedMaxRomDeg.toFixed(1)}°</span> (Baseline {h.baselineRomDeg.toFixed(1)}° • Δ{' '}
                      {h.romDeltaDeg >= 0 ? `+${h.romDeltaDeg.toFixed(1)}°` : `${h.romDeltaDeg.toFixed(1)}°`}) •{' '}
                      {h.validReps} reps • Motor {h.motorScoreAtSession ?? patient.motorAssessmentScore ?? 3}/6 •{' '}
                      PT: {h.recordedByPtName || 'กภ. ประจำคลินิก'}
                    </div>
                  </div>
                  <span className="text-base sm:text-lg font-bold text-slate-500 whitespace-nowrap">
                    {new Date(h.sessionDate).toLocaleDateString(lang === 'cn' ? 'zh-CN' : lang === 'en' ? 'en-US' : 'th-TH')}
                  </span>
                </div>
              ))}
              {sessionHistory.length === 0 &&
                patientSessions.map((s) => (
                  <div key={s.id} className="rounded-2xl border-2 border-slate-200 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-lg sm:text-xl font-black text-slate-900">{s.exerciseName}</div>
                      <div className="mt-1 text-base sm:text-lg text-slate-600">
                        {s.completedSets} × {s.completedReps} • {s.accuracyPercent}% • Max ROM {s.maxRomDeg}°
                      </div>
                    </div>
                    <span className="text-base sm:text-lg font-bold text-slate-500 whitespace-nowrap">
                      {new Date(s.createdAt).toLocaleDateString(lang === 'cn' ? 'zh-CN' : lang === 'en' ? 'en-US' : 'th-TH')}
                    </span>
                  </div>
                ))}
              {sessionHistory.length === 0 && patientSessions.length === 0 && (
                <div className="rounded-2xl border-2 border-dashed border-slate-200 py-10 text-center text-base sm:text-lg text-slate-400">
                  {sm.emptyHistory}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={async () => {
                const baseRom =
                  sessionHistory[sessionHistory.length - 1]?.baselineRomDeg ?? 35;
                const nextRom = Math.min(patient.maxSafeRomDeg ?? 150, Math.max(baseRom + 18, 95));
                await apiClient.recordRehabSession({
                  patientId: patient.id,
                  activityType: 'physio_exercise',
                  exerciseId:
                    patient.affectedSide === 'LEFT'
                      ? 'ELDERLY_SH_FLEX_LEFT'
                      : patient.affectedSide === 'BOTH'
                        ? 'ELDERLY_SH_FLEX_BOTH'
                        : 'ELDERLY_SH_FLEX_RIGHT',
                  exerciseName: `[ผู้สูงอายุ] ยกแขน${
                    patient.affectedSide === 'LEFT'
                      ? 'ซ้าย'
                      : patient.affectedSide === 'BOTH'
                        ? 'ทั้งสองข้าง'
                        : 'ขวา'
                  }ไปด้านหน้า`,
                  jointName: 'shoulder',
                  bodySide: patient.affectedSide ?? 'RIGHT',
                  completedSets: 3,
                  completedReps: 10,
                  accuracyPercent: 95,
                  maxRomDeg: nextRom,
                  motorScoreAtSession: patient.motorAssessmentScore ?? 3,
                  recordedByPtName: currentUser.fullName,
                  painStopTriggered: false,
                  aiFeedback: `บันทึกการฝึกโดย ${currentUser.fullName}`,
                  kinematicsReplay: [],
                });
                const updatedHist = await apiClient.listRehabSessionHistory(patient.id).catch(() => []);
                setSessionHistory(updatedHist);
                onFlash('success', 'บันทึกผลการฝึกกายภาพใหม่พร้อมคำนวณ Δ ROM เรียบร้อย');
                await onRefresh();
              }}
              className="w-full whitespace-nowrap h-14 px-6 inline-flex items-center justify-center rounded-2xl bg-emerald-600 text-lg sm:text-xl font-black text-white hover:bg-emerald-500 cursor-pointer transition-colors"
            >
              {sm.recordSessionBtn}
            </button>
          </div>
        )}
        </div>
      </div>
    </div>
  );
}

/** Deterministic lightweight QR SVG matrix generator for Universal EHR Link Codes */
const UniversalEhrQrSvg = React.memo(function UniversalEhrQrSvg({ value }: { value: string }) {
  const size = 21;
  const cells: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));
  const markFinder = (ox: number, oy: number) => {
    for (let y = 0; y < 7; y += 1) {
      for (let x = 0; x < 7; x += 1) {
        const border = x === 0 || x === 6 || y === 0 || y === 6;
        const inner = x >= 2 && x <= 4 && y >= 2 && y <= 4;
        cells[oy + y][ox + x] = border || inner;
      }
    }
  };
  markFinder(0, 0);
  markFinder(size - 7, 0);
  markFinder(0, size - 7);

  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const inFinder =
        (x < 8 && y < 8) || (x >= size - 8 && y < 8) || (x < 8 && y >= size - 8);
      if (inFinder) continue;
      hash ^= (x + 1) * 31 + (y + 7) * 17;
      hash = Math.imul(hash, 16777619);
      cells[y][x] = (hash & 1) === 1;
    }
  }

  return (
    <svg viewBox={`0 0 ${size} ${size}`} className="h-28 w-28 rounded-xl border border-slate-200 bg-white p-1.5">
      {cells.flatMap((row, y) =>
        row.map((on, x) =>
          on ? <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill="#0F4C81" /> : null,
        ),
      )}
    </svg>
  );
});

export function UniversalEhrLinkModal({
  patient,
  apiClient,
  onClose,
  onLinked,
  onFlash,
}: {
  patient: PatientRecord | null;
  apiClient: DrTechCaresApiClient;
  onClose: () => void;
  onLinked: () => Promise<void>;
  onFlash: (kind: 'success' | 'error', msg: string) => void;
}) {
  const [exportBundle, setExportBundle] = useState<UniversalEhrPackage | null>(null);
  const [lookupInput, setLookupInput] = useState('');
  const [lookupPreview, setLookupPreview] = useState<UniversalEhrPackage | null>(null);
  const [rawJsonInput, setRawJsonInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setLookupInput('');
    setLookupPreview(null);
    setRawJsonInput('');
    setErrorMsg(null);
    if (!patient) {
      setExportBundle(null);
      return;
    }
    let cancelled = false;
    const code = patient.universalHealthLinkCode || patient.hn;
    apiClient
      .lookupUniversalEhr(code)
      .then((pkg) => {
        if (!cancelled) setExportBundle(pkg);
      })
      .catch(() => {
        if (!cancelled) setExportBundle(null);
      });
    return () => {
      cancelled = true;
    };
  }, [patient?.id, patient?.universalHealthLinkCode, patient?.hn, apiClient]);

  if (!patient) return null;

  const linkCode = patient.universalHealthLinkCode || `DTC-EHR-${patient.hn}`;

  const handleDownloadJson = () => {
    const pkg: UniversalEhrPackage = exportBundle ?? {
      version: '1.0',
      exportedAt: new Date().toISOString(),
      universalHealthLinkCode: linkCode,
      facilityName: 'Dr.Tech.Care Clinic',
      patientProfile: {
        hn: patient.hn,
        fullName: patient.fullName,
        age: patient.age,
        gender: patient.gender,
        diagnosis: patient.diagnosis,
        careGroup: patient.careGroup,
        affectedSide: patient.affectedSide,
        motorAssessmentScore: patient.motorAssessmentScore,
        adlDressingScore: patient.adlDressingScore,
        maxSafeRomDeg: patient.maxSafeRomDeg,
      },
      sessionHistory: patient.rehabSessionHistory ?? [],
    };
    const jsonStr = JSON.stringify(pkg, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `drtechcares-ehr-${patient.hn}-${linkCode}.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    onFlash('success', `ส่งออกไฟล์ Universal EHR JSON (${linkCode}) แล้ว`);
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[#0F4C81]/40 p-4 backdrop-blur-sm animate-backdrop-fade">
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl border border-indigo-200 space-y-5 text-xs animate-popup-spring">
        <div className="flex items-start justify-between border-b border-slate-100 pb-3">
          <div>
            <h3 className="flex items-center gap-2 text-base font-black text-[#0F4C81]">
              <Link2 className="h-5 w-5 text-indigo-600" />
              <span>เชื่อมโยงและส่งต่อประวัติการรักษาข้ามสถานพยาบาล (Universal EHR Link)</span>
            </h3>
            <p className="text-slate-500 mt-0.5">
              {patient.fullName} (HN: {patient.hn}) • รหัสกลาง:{' '}
              <span className="font-mono font-black text-indigo-700">{linkCode}</span>
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded-xl p-1 text-slate-400 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Export / QR Section */}
        <div className="rounded-2xl border border-indigo-200 bg-indigo-50/40 p-4 flex flex-col sm:flex-row items-center gap-4">
          <div className="shrink-0 flex flex-col items-center gap-1">
            <UniversalEhrQrSvg value={JSON.stringify({ code: linkCode, hn: patient.hn, rom: patient.maxSafeRomDeg ?? 150 })} />
            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-indigo-800">
              <QrCode className="h-3 w-3" /> Universal EHR QR
            </span>
          </div>
          <div className="flex-1 space-y-2.5 min-w-0">
            <div className="font-extrabold text-slate-900">
              1. ส่งออกประวัติเพื่อส่งต่อโรงพยาบาล / คลินิกอื่น (Export EHR Package)
            </div>
            <p className="text-[11px] text-slate-600">
              ประกอบด้วยค่า Baseline/Delta ROM, คะแนนกำลังกล้ามเนื้อ Mahidol ({patient.motorAssessmentScore ?? 3}/6), Safe Max ROM ({patient.maxSafeRomDeg ?? 150}°) และประวัติฝึกทั้งหมด {exportBundle?.sessionHistory.length ?? patient.rehabSessionHistory?.length ?? 0} ครั้ง
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(linkCode);
                    onFlash('success', `คัดลอกรหัส EHR ${linkCode} แล้ว`);
                  } catch {
                    onFlash('error', 'ไม่สามารถคัดลอกได้');
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-white px-3 py-1.5 font-bold text-indigo-700 hover:bg-indigo-50 cursor-pointer"
              >
                <Copy className="h-3.5 w-3.5" />
                <span>คัดลอกรหัสเชื่อมโยง</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadJson}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-1.5 font-extrabold text-white hover:bg-indigo-500 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                <span>ส่งออก JSON Data Package</span>
              </button>
            </div>
          </div>
        </div>

        {/* Lookup & Import Section */}
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-3">
          <div className="font-extrabold text-emerald-950">
            2. ดึง/นำเข้าประวัติเดิมจากสถานพยาบาลอื่น (Import by Universal Link Code or JSON)
          </div>

          <div className="flex gap-2">
            <input
              value={lookupInput}
              onChange={(e) => setLookupInput(e.target.value)}
              placeholder="กรอก Universal Health Link Code (เช่น DTC-EHR-...) หรือ HN เดิม"
              className="flex-1 rounded-xl border border-emerald-200 bg-white px-3 py-2 font-mono font-bold text-slate-800"
            />
            <button
              type="button"
              disabled={!lookupInput.trim() || busy}
              onClick={async () => {
                setBusy(true);
                setErrorMsg(null);
                try {
                  const found = await apiClient.lookupUniversalEhr(lookupInput);
                  if (!found) {
                    setLookupPreview(null);
                    setErrorMsg(`ไม่พบประวัติ Universal EHR สำหรับรหัส "${lookupInput.trim()}"`);
                  } else {
                    setLookupPreview(found);
                  }
                } catch (err) {
                  setErrorMsg(err instanceof Error ? err.message : 'ค้นหาไม่สำเร็จ');
                } finally {
                  setBusy(false);
                }
              }}
              className="rounded-xl bg-sky-600 px-4 py-2 font-extrabold text-white hover:bg-sky-500 disabled:opacity-50 cursor-pointer"
            >
              ค้นหารหัส EHR
            </button>
          </div>

          <textarea
            rows={3}
            value={rawJsonInput}
            onChange={(e) => setRawJsonInput(e.target.value)}
            placeholder="หรือวาง JSON EHR Package ที่ได้รับจากสถานพยาบาลต้นทาง..."
            className="w-full rounded-xl border border-emerald-200 bg-white p-2.5 font-mono text-[11px] text-slate-700"
          />

          {lookupPreview && (
            <div className="rounded-xl border border-emerald-300 bg-white p-3 text-[11px] space-y-1 animate-toast-in">
              <div className="font-black text-emerald-900">
                พบข้อมูลจาก: {lookupPreview.facilityName} • คนไข้ {lookupPreview.patientProfile.fullName} ({lookupPreview.patientProfile.hn})
              </div>
              <div className="text-slate-600">
                Mahidol Score: {lookupPreview.patientProfile.motorAssessmentScore ?? 3}/6 •{' '}
                Safe ROM: {lookupPreview.patientProfile.maxSafeRomDeg ?? 150}° •{' '}
                จำนวนประวัติฝึก: {lookupPreview.sessionHistory.length} รายการ
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 font-bold text-rose-700 animate-toast-in animate-gentle-shake">
              {errorMsg}
            </div>
          )}

          <button
            type="button"
            disabled={busy || (!lookupPreview && !rawJsonInput.trim())}
            onClick={async () => {
              setBusy(true);
              setErrorMsg(null);
              try {
                let parsedPkg: UniversalEhrPackage | undefined;
                if (rawJsonInput.trim()) {
                  let rawParsed: unknown;
                  try {
                    rawParsed = JSON.parse(rawJsonInput.trim());
                  } catch {
                    setErrorMsg('รูปแบบ JSON ของ Universal EHR Package ไม่ถูกต้อง');
                    setBusy(false);
                    return;
                  }
                  if (
                    !rawParsed ||
                    typeof rawParsed !== 'object' ||
                    Array.isArray(rawParsed) ||
                    !(
                      'patientProfile' in rawParsed ||
                      'sessionHistory' in rawParsed ||
                      'universalHealthLinkCode' in rawParsed
                    )
                  ) {
                    setErrorMsg('ข้อมูล JSON ไม่ใช่รูปแบบ Universal EHR Package ที่รองรับ');
                    setBusy(false);
                    return;
                  }
                  parsedPkg = rawParsed as UniversalEhrPackage;
                } else if (lookupPreview) {
                  parsedPkg = lookupPreview;
                }
                if (!parsedPkg) {
                  setErrorMsg('กรุณาค้นหารหัส EHR หรือวางข้อมูล JSON ก่อนนำเข้า');
                  setBusy(false);
                  return;
                }
                const res = await apiClient.linkExternalEhrRecord(patient.id, {
                  linkCode: parsedPkg.universalHealthLinkCode,
                  ehrPackage: parsedPkg,
                });
                onFlash(
                  'success',
                  `เชื่อมโยงประวัติการรักษาสำเร็จ (นำเข้า ${res.importedCount} รายการเข้าสู่เวชระเบียนของ ${patient.fullName})`,
                );
                await onLinked();
                onClose();
              } catch (err) {
                setErrorMsg(err instanceof Error ? err.message : 'นำเข้าข้อมูล JSON ไม่ถูกต้อง');
              } finally {
                setBusy(false);
              }
            }}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 py-2.5 font-extrabold text-white hover:bg-emerald-500 disabled:opacity-50 cursor-pointer"
          >
            <Upload className="h-4 w-4" />
            <span>{busy ? 'กำลังนำเข้าและผสานประวัติ...' : 'นำเข้าและเชื่อมโยงประวัติเข้าเวชระเบียนนี้ (Merge EHR)'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

const MONTH_LABELS: Record<ClinicalLang, readonly string[]> = {
  th: [
    'มกราคม',
    'กุมภาพันธ์',
    'มีนาคม',
    'เมษายน',
    'พฤษภาคม',
    'มิถุนายน',
    'กรกฎาคม',
    'สิงหาคม',
    'กันยายน',
    'ตุลาคม',
    'พฤศจิกายน',
    'ธันวาคม',
  ],
  en: [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ],
  cn: ['一月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '十二月'],
};

const CALENDAR_DOW_HEADERS: Record<ClinicalLang, readonly string[]> = {
  th: ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'],
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  cn: ['日', '一', '二', '三', '四', '五', '六'],
};

const WEEKDAY_TOGGLE_OPTIONS: ReadonlyArray<{
  dayIndex: number;
  label: Record<ClinicalLang, string>;
  short: Record<ClinicalLang, string>;
}> = [
  { dayIndex: 1, label: { th: 'จันทร์', en: 'Monday', cn: '周一' }, short: { th: 'จ.', en: 'Mon', cn: '一' } },
  { dayIndex: 2, label: { th: 'อังคาร', en: 'Tuesday', cn: '周二' }, short: { th: 'อ.', en: 'Tue', cn: '二' } },
  { dayIndex: 3, label: { th: 'พุธ', en: 'Wednesday', cn: '周三' }, short: { th: 'พ.', en: 'Wed', cn: '三' } },
  { dayIndex: 4, label: { th: 'พฤหัสบดี', en: 'Thursday', cn: '周四' }, short: { th: 'พฤ.', en: 'Thu', cn: '四' } },
  { dayIndex: 5, label: { th: 'ศุกร์', en: 'Friday', cn: '周五' }, short: { th: 'ศ.', en: 'Fri', cn: '五' } },
  { dayIndex: 6, label: { th: 'เสาร์', en: 'Saturday', cn: '周六' }, short: { th: 'ส.', en: 'Sat', cn: '六' } },
  { dayIndex: 0, label: { th: 'อาทิตย์', en: 'Sunday', cn: '周日' }, short: { th: 'อา.', en: 'Sun', cn: '日' } },
];

const WEEKDAY_PRESETS: ReadonlyArray<{
  id: string;
  label: Record<ClinicalLang, string>;
  days: number[];
}> = [
  { id: 'mwf', label: { th: 'จ. / พ. / ศ.', en: 'Mon / Wed / Fri', cn: '一 / 三 / 五' }, days: [1, 3, 5] },
  { id: 'tts', label: { th: 'อ. / พฤ. / ส.', en: 'Tue / Thu / Sat', cn: '二 / 四 / 六' }, days: [2, 4, 6] },
  { id: 'weekdays', label: { th: 'จันทร์–ศุกร์', en: 'Mon–Fri', cn: '工作日' }, days: [1, 2, 3, 4, 5] },
  { id: 'weekend', label: { th: 'เสาร์–อาทิตย์', en: 'Sat–Sun', cn: '周末' }, days: [6, 0] },
  { id: 'daily', label: { th: 'ทุกวัน (7 วัน)', en: 'Every Day', cn: '每天' }, days: [1, 2, 3, 4, 5, 6, 0] },
];

const EXERCISE_FILTER_TABS: ReadonlyArray<{
  id: 'all' | 'upper_limb' | 'neck_trunk';
  label: Record<ClinicalLang, string>;
}> = [
  { id: 'all', label: { th: 'ทั้งหมด', en: 'All Postures', cn: '全部动作' } },
  { id: 'upper_limb', label: { th: 'แขน ไหล่ ศอก และมือ', en: 'Upper Limb (Elderly)', cn: '上肢与肩肘手' } },
  { id: 'neck_trunk', label: { th: 'คอและบ่า (สธ.)', en: 'Neck & Shoulders (MOPH)', cn: '颈部与肩胛' } },
];

/** Parses YYYY-MM-DD cleanly in local calendar coordinates without UTC drift. */
function parseIsoYmd(iso: string | null | undefined): { year: number; month: number; day: number } {
  if (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const [y, m, d] = iso.split('-').map(Number);
    return { year: y, month: m - 1, day: d };
  }
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth(), day: now.getDate() };
}

/** Formats local year, 0-based month, and day as YYYY-MM-DD. */
function formatIsoYmd(year: number, month: number, day: number): string {
  const dt = new Date(year, month, day);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

/** Builds Sunday-aligned calendar cells for a single month (null for leading padding). */
function getMonthCalendarCells(year: number, month: number): (number | null)[] {
  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: (number | null)[] = [];
  for (let i = 0; i < firstDay; i += 1) cells.push(null);
  for (let d = 1; d <= daysInMonth; d += 1) cells.push(d);
  return cells;
}

/** Computes sorted unique YYYY-MM-DD dates matching the chosen weekdays across N months. */
function computeWeeklyDatesForMonths(opts: {
  startYear: number;
  startMonth: number;
  monthSpan: number;
  weekdays: number[];
  minDateIso?: string | null;
}): string[] {
  const weekdaySet = new Set(opts.weekdays);
  if (weekdaySet.size === 0) return [];
  const results: string[] = [];
  for (let mOffset = 0; mOffset < Math.max(1, opts.monthSpan); mOffset += 1) {
    const target = new Date(opts.startYear, opts.startMonth + mOffset, 1);
    const y = target.getFullYear();
    const m = target.getMonth();
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    for (let d = 1; d <= daysInMonth; d += 1) {
      const dow = new Date(y, m, d).getDay();
      if (!weekdaySet.has(dow)) continue;
      const iso = formatIsoYmd(y, m, d);
      if (opts.minDateIso && iso < opts.minDateIso) continue;
      results.push(iso);
    }
  }
  return results;
}

const MINIGAME_QUESTION_PRESETS = [3, 5, 10, 15, 20] as const;

function isMinigameScheduleRecord(item: Pick<RehabScheduleItem, 'exerciseId' | 'exerciseCode' | 'effectiveCode' | 'modpackId'>): boolean {
  const code = (item.effectiveCode || item.exerciseId || item.exerciseCode || '').trim().toLowerCase();
  if (!code) return Boolean(item.modpackId);
  return code.includes('minigame') || code.includes('cognitive-card-game') || /\bcard\b/.test(code);
}

/** Returns the next active scheduled date from the schedule table, advancing past completed today items. */
function computeNextAppointmentDate(schedules: readonly RehabScheduleItem[], todayIso: string): string {
  return resolveNextAppointmentDate({ rehabSchedules: schedules, todayIso });
}

export function ScheduleCreatorAndDayModal({
  mode,
  selectedDateIso,
  patient,
  patients,
  ptUsers,
  exercises,
  modpacks,
  apiClient,
  onClose,
  onSaved,
}: {
  mode: 'create' | 'day_detail' | null;
  selectedDateIso: string | null;
  patient: PatientRecord | null;
  patients: PatientRecord[];
  ptUsers: UserAccount[];
  exercises: ManagedExerciseRecord[];
  modpacks: ModpackRecord[];
  apiClient: DrTechCaresApiClient;
  onClose: () => void;
  onSaved: (msg: string) => Promise<void>;
}) {
  const { lang } = useClinicalI18n();
  const sm = SUBMODAL_TEXT[lang];
  const todayIso = useMemo(() => {
    const now = new Date();
    return formatIsoYmd(now.getFullYear(), now.getMonth(), now.getDate());
  }, []);

  const [targetPatientId, setTargetPatientId] = useState(patient?.id || patients[0]?.id || '');
  const [ptId, setPtId] = useState(patient?.assignedPtId || ptUsers[0]?.id || '');
  const [exerciseCategoryFilter, setExerciseCategoryFilter] = useState<
    'all' | 'upper_limb' | 'neck_trunk'
  >('all');
  const [selectedSideByBaseCode, setSelectedSideByBaseCode] = useState<Record<string, ExerciseSideCode>>({});
  const [globalQuickSide, setGlobalQuickSide] = useState<ExerciseSideCode>(
    () => normalizeSideValue(patient?.affectedSide) ?? 'RIGHT',
  );
  const [modpackId, setModpackId] = useState(modpacks[0]?.id || '');
  const [minigameQuestionCount, setMinigameQuestionCount] = useState<number>(DEFAULT_MINIGAME_QUESTION_COUNT);
  const [minigameOnlyMode, setMinigameOnlyMode] = useState<boolean>(false);
  const [sets, setSets] = useState(3);
  const [reps, setReps] = useState(10);
  const [notes, setNotes] = useState('ตารางฝึกตามโปรแกรมคลินิก');

  const [dateSelectMode, setDateSelectMode] = useState<'daily' | 'weekly'>('daily');
  const [viewMonthDate, setViewMonthDate] = useState<{ year: number; month: number }>(() => {
    const p = parseIsoYmd(selectedDateIso || todayIso);
    return { year: p.year, month: p.month };
  });
  const [manualDates, setManualDates] = useState<string[]>(() => [selectedDateIso || todayIso]);
  const [selectedWeekdays, setSelectedWeekdays] = useState<number[]>(() => {
    const p = parseIsoYmd(selectedDateIso || todayIso);
    return [new Date(p.year, p.month, p.day).getDay()];
  });
  const [monthSpan, setMonthSpan] = useState<number>(1);
  const [startFromAnchorOnly, setStartFromAnchorOnly] = useState<boolean>(false);
  const [weeklyExcludedDates, setWeeklyExcludedDates] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [scheduleErrMsg, setScheduleErrMsg] = useState<string | null>(null);

  const activePatient = patients.find((p) => p.id === targetPatientId) || patient;

  useEffect(() => {
    if (!mode) return;
    setScheduleErrMsg(null);
    const anchorIso = selectedDateIso || todayIso;
    const parsed = parseIsoYmd(anchorIso);
    const initialPatientId = patient?.id || patients[0]?.id || '';
    setTargetPatientId(initialPatientId);
    setViewMonthDate({ year: parsed.year, month: parsed.month });
    setManualDates([anchorIso]);
    setSelectedWeekdays([new Date(parsed.year, parsed.month, parsed.day).getDay()]);
    setMonthSpan(1);
    setStartFromAnchorOnly(false);
    setWeeklyExcludedDates([]);
  }, [patient?.id, selectedDateIso, mode, todayIso]);

  useEffect(() => {
    if (!mode) return;
    const anchorIso = selectedDateIso || todayIso;
    const hydratedPatient = patients.find((p) => p.id === targetPatientId) || patient;
    setPtId(hydratedPatient?.assignedPtId || ptUsers[0]?.id || '');
    const defaultPatientSide = normalizeSideValue(hydratedPatient?.affectedSide) ?? 'RIGHT';
    setGlobalQuickSide(defaultPatientSide);
    const sanitizedSchedules = sanitizeAccidentalDefaultKneePrefix(hydratedPatient?.rehabSchedules ?? []);
    const nextSideMap: Record<string, ExerciseSideCode> = {};
    let existingActiveModpackId: string | null = null;
    let existingActiveQuestionCount: number | null = null;
    let hasActiveMinigameOnlyItem = false;
    for (const item of sanitizedSchedules) {
      // Only pre-select pending ACTIVE items so adding a new round on the same day starts clean
      if (item.scheduledDate !== anchorIso || item.status !== 'ACTIVE') continue;
      if (item.modpackId && !existingActiveModpackId) {
        existingActiveModpackId = item.modpackId;
      }
      if (
        typeof item.minigameQuestionCount === 'number' &&
        Number.isFinite(item.minigameQuestionCount) &&
        existingActiveQuestionCount === null
      ) {
        existingActiveQuestionCount = clampMinigameQuestionCount(item.minigameQuestionCount);
      }
      if (isMinigameScheduleRecord(item)) {
        hasActiveMinigameOnlyItem = true;
        continue;
      }
      const rawCode = item.exerciseCode || item.effectiveCode || item.exerciseId;
      if (!rawCode) continue;
      const parsedCode = parseExerciseCodeAndSide(rawCode, item.side);
      nextSideMap[parsedCode.baseCode] = parsedCode.side;
    }
    setSelectedSideByBaseCode(nextSideMap);
    setModpackId(existingActiveModpackId ?? (modpacks[0]?.id || ''));
    setMinigameQuestionCount(existingActiveQuestionCount ?? DEFAULT_MINIGAME_QUESTION_COUNT);
    setMinigameOnlyMode(hasActiveMinigameOnlyItem && Object.keys(nextSideMap).length === 0);
  }, [mode, targetPatientId, activePatient, selectedDateIso, todayIso]);
  const existingScheduleDatesSet = useMemo(() => {
    const map = new Map<string, RehabScheduleItem[]>();
    for (const item of activePatient?.rehabSchedules ?? []) {
      const list = map.get(item.scheduledDate) ?? [];
      list.push(item);
      map.set(item.scheduledDate, list);
    }
    return map;
  }, [activePatient]);

  const dayItems = useMemo(() => {
    if (mode !== 'day_detail' || !activePatient || !selectedDateIso) return [];
    return existingScheduleDatesSet.get(selectedDateIso) ?? [];
  }, [mode, activePatient, selectedDateIso, existingScheduleDatesSet]);

  const unifiedExercises = useMemo(() => {
    const source =
      exercises.length > 0
        ? exercises
        : CLINICAL_EXERCISES.map((ex) => ({ ...ex, createdBy: 'system' }));
    return mergeDuplicateSideExercises(sortExercisesElderlyUpperFirst(source));
  }, [exercises]);

  const filteredExercises = useMemo(() => {
    if (exerciseCategoryFilter === 'all') return unifiedExercises;
    return unifiedExercises.filter((ex) => ex.category === exerciseCategoryFilter);
  }, [unifiedExercises, exerciseCategoryFilter]);

  const selectedEntries = useMemo(
    () => Object.entries(selectedSideByBaseCode) as [string, ExerciseSideCode][],
    [selectedSideByBaseCode],
  );

  const computedWeeklyBaseDates = useMemo(() => {
    const minIso = startFromAnchorOnly ? selectedDateIso || todayIso : null;
    return computeWeeklyDatesForMonths({
      startYear: viewMonthDate.year,
      startMonth: viewMonthDate.month,
      monthSpan,
      weekdays: selectedWeekdays,
      minDateIso: minIso,
    });
  }, [viewMonthDate, monthSpan, selectedWeekdays, startFromAnchorOnly, selectedDateIso, todayIso]);

  const finalSelectedDates = useMemo(() => {
    if (dateSelectMode === 'daily') {
      return [...manualDates].sort();
    }
    const excluded = new Set(weeklyExcludedDates);
    return computedWeeklyBaseDates.filter((d) => !excluded.has(d));
  }, [dateSelectMode, manualDates, computedWeeklyBaseDates, weeklyExcludedDates]);

  const finalSelectedDateSet = useMemo(() => new Set(finalSelectedDates), [finalSelectedDates]);
  const monthCells = useMemo(
    () => getMonthCalendarCells(viewMonthDate.year, viewMonthDate.month),
    [viewMonthDate.year, viewMonthDate.month],
  );

  if (!mode) return null;

  const anchorIso = selectedDateIso || todayIso;

  const toggleExercise = (ex: ManagedExerciseRecord) => {
    const parsed = parseExerciseCodeAndSide(ex.code || ex.id);
    const baseCode = parsed.baseCode;
    setMinigameOnlyMode(false);
    setSelectedSideByBaseCode((prev) => {
      if (prev[baseCode]) {
        const next = { ...prev };
        delete next[baseCode];
        return next;
      }
      const defaultSide = BILATERAL_INHERENT_EXERCISE_CODES.has(baseCode)
        ? 'BOTH'
        : resolveDefaultSideForExercise(ex, activePatient?.affectedSide ?? globalQuickSide);
      return {
        ...prev,
        [baseCode]: BILATERAL_INHERENT_EXERCISE_CODES.has(baseCode) ? 'BOTH' : globalQuickSide || defaultSide,
      };
    });
  };

  const setCardSide = (baseCode: string, side: ExerciseSideCode) => {
    setSelectedSideByBaseCode((prev) => ({
      ...prev,
      [baseCode]: side,
    }));
  };

  const applyGlobalSideToSelected = (side: ExerciseSideCode) => {
    setGlobalQuickSide(side);
    setSelectedSideByBaseCode((prev) => {
      const next: Record<string, ExerciseSideCode> = {};
      for (const [code] of Object.entries(prev)) {
        next[code] =
          side !== 'BOTH' && BILATERAL_INHERENT_EXERCISE_CODES.has(code)
            ? 'BOTH'
            : side;
      }
      return next;
    });
  };

  const toggleManualDate = (iso: string) => {
    setManualDates((prev) => (prev.includes(iso) ? prev.filter((d) => d !== iso) : [...prev, iso].sort()));
  };

  const toggleWeeklyException = (iso: string) => {
    const p = parseIsoYmd(iso);
    const dow = new Date(p.year, p.month, p.day).getDay();
    if (!selectedWeekdays.includes(dow)) return;
    setWeeklyExcludedDates((prev) => (prev.includes(iso) ? prev.filter((d) => d !== iso) : [...prev, iso]));
  };

  const toggleWeekday = (dow: number) => {
    setWeeklyExcludedDates([]);
    setSelectedWeekdays((prev) => (prev.includes(dow) ? prev.filter((d) => d !== dow) : [...prev, dow]));
  };

  const shiftViewMonth = (delta: number) => {
    setViewMonthDate((prev) => {
      const next = new Date(prev.year, prev.month + delta, 1);
      return { year: next.getFullYear(), month: next.getMonth() };
    });
  };

  const selectThisWeekInDaily = () => {
    const p = parseIsoYmd(anchorIso);
    const base = new Date(p.year, p.month, p.day);
    const dow = base.getDay();
    const sunday = new Date(base.getFullYear(), base.getMonth(), base.getDate() - dow);
    const weekDates: string[] = [];
    for (let i = 0; i < 7; i += 1) {
      const d = new Date(sunday.getFullYear(), sunday.getMonth(), sunday.getDate() + i);
      weekDates.push(formatIsoYmd(d.getFullYear(), d.getMonth(), d.getDate()));
    }
    setManualDates((prev) => Array.from(new Set([...prev, ...weekDates])).sort());
  };

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    const canSaveMinigameOnly = minigameOnlyMode && Boolean(modpackId);
    if (!activePatient || (selectedEntries.length === 0 && !canSaveMinigameOnly) || finalSelectedDates.length === 0) return;
    setSaving(true);
    setScheduleErrMsg(null);
    try {
      const finalSelectedDateSet = new Set(finalSelectedDates);
      const generated: RehabScheduleItem[] = [];
      const baseTs = Date.now();
      let seq = 0;
      const safeMinigameCount = modpackId ? clampMinigameQuestionCount(minigameQuestionCount) : undefined;

      for (const dateIso of finalSelectedDates) {
        if (selectedEntries.length > 0) {
          for (const [baseCode, side] of selectedEntries) {
            seq += 1;
            const effectiveCode = formatEffectiveExerciseCode(baseCode, side);
            generated.push({
              id: `sched-${baseTs}-${seq}`,
              patientId: activePatient.id,
              ptId: ptId || activePatient.assignedPtId,
              exerciseId: effectiveCode,
              exerciseCode: baseCode,
              side,
              effectiveCode,
              modpackId: modpackId || undefined,
              ...(safeMinigameCount !== undefined ? { minigameQuestionCount: safeMinigameCount } : {}),
              scheduledDate: dateIso,
              sets,
              reps,
              status: 'ACTIVE',
              notes,
            });
          }
        } else if (canSaveMinigameOnly) {
          seq += 1;
          const qCount = safeMinigameCount ?? DEFAULT_MINIGAME_QUESTION_COUNT;
          generated.push({
            id: `sched-${baseTs}-${seq}`,
            patientId: activePatient.id,
            ptId: ptId || activePatient.assignedPtId,
            exerciseId: 'cognitive-card-game',
            modpackId,
            minigameQuestionCount: qCount,
            scheduledDate: dateIso,
            sets: 1,
            reps: qCount,
            status: 'ACTIVE',
            notes,
          });
        }
      }

      // Preserve all previously COMPLETED rounds on selected dates so patients can do
      // multiple courses on the same day without losing earlier completed rounds or waiting until tomorrow.
      const keptExisting = sanitizeAccidentalDefaultKneePrefix(activePatient.rehabSchedules ?? []).filter(
        (item) => !finalSelectedDateSet.has(item.scheduledDate) || item.status === 'COMPLETED',
      );
      const merged = [...keptExisting, ...generated].sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate));
      const includesToday = finalSelectedDateSet.has(todayIso);
      const nextAppt =
        resolveNextAppointmentDate({
          rehabSchedules: merged,
          todayIso,
          completedToday: false,
        }) ||
        finalSelectedDates[0] ||
        '';

      await apiClient.updatePatient(activePatient.id, {
        nextAppointmentDate: nextAppt,
        rehabSchedules: merged,
      });

      if (includesToday) {
        clearPatientCompletedTodayInStorage([activePatient.id, activePatient.hn], todayIso);
      }

      const completedTodayCount = keptExisting.filter(
        (item) => item.scheduledDate === todayIso && item.status === 'COMPLETED',
      ).length;
      const minigameSummarySuffix =
        safeMinigameCount !== undefined ? ` • มินิเกม ${safeMinigameCount} ข้อ` : '';
      await onSaved(
        selectedEntries.length === 0 && canSaveMinigameOnly
          ? `บันทึกคอร์สมินิเกม ${safeMinigameCount ?? DEFAULT_MINIGAME_QUESTION_COUNT} ข้อ จำนวน ${finalSelectedDates.length} วัน ให้ ${activePatient.fullName} แล้ว`
          : includesToday && completedTodayCount > 0
            ? `เพิ่มคอร์สรอบใหม่วันนี้ ${selectedEntries.length} ท่า${minigameSummarySuffix} ให้ ${activePatient.fullName} แล้ว — สามารถเข้าฝึกที่ตู้ Kiosk ต่อได้ทันที`
            : `บันทึกตารางกายภาพ ${selectedEntries.length} ท่า จำนวน ${finalSelectedDates.length} วัน (${generated.length} รายการ${minigameSummarySuffix}) ให้ ${activePatient.fullName} แล้ว`,
      );
      onClose();
    } catch (err) {
      setScheduleErrMsg(err instanceof Error ? err.message : 'ไม่สามารถบันทึกตารางฝึกได้ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F4C81]/45 p-2 sm:p-4 md:p-6 backdrop-blur-sm animate-backdrop-fade"
    >
      <div className="w-[96vw] max-w-[1280px] max-h-[94dvh] overflow-y-auto rounded-[32px] bg-white p-5 sm:p-7 md:p-8 shadow-2xl border-2 border-sky-200/90 space-y-6 text-base sm:text-lg animate-popup-spring">
        {/* Modal Header */}
        <div className="flex items-center justify-between gap-3 border-b-2 border-slate-100 pb-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600 border-2 border-emerald-200">
              <CalendarDays className="h-6 w-6" />
            </div>
            <div className="min-w-0">
              <h3 className="text-2xl sm:text-3xl font-black text-slate-900 leading-snug break-words">
                {mode === 'day_detail'
                  ? `${sm.schedDayTitle} ${selectedDateIso}`
                  : sm.schedCreateTitle}
              </h3>
              <p className="text-base sm:text-lg font-semibold text-slate-600 mt-0.5">
                เลือกท่ากายภาพบำบัด และกำหนดวันฝึกแบบรายวันหรือรายสัปดาห์ต่อเดือน
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="ปิดหน้าต่าง"
            className="inline-flex h-11 w-11 sm:h-12 sm:w-12 shrink-0 items-center justify-center rounded-2xl border-2 border-slate-200 bg-slate-50 text-slate-500 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 cursor-pointer transition-colors"
          >
            <X className="h-6 w-6 stroke-[2.5]" />
          </button>
        </div>

        {/* Section A: Existing Scheduled Items on Clicked Date */}
        {mode === 'day_detail' && activePatient && selectedDateIso && (
          <div className="rounded-3xl border-2 border-slate-200 bg-slate-50/70 p-4 sm:p-5 space-y-3.5 animate-toast-in">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="text-base sm:text-lg font-black text-slate-900">
                รายการที่กำหนดไว้ในวันที่ <span className="text-emerald-700 font-mono">{selectedDateIso}</span> •{' '}
                {activePatient.fullName} ({activePatient.hn})
              </div>
              {dayItems.length > 1 && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={async () => {
                    if (saving) return;
                    setSaving(true);
                    setScheduleErrMsg(null);
                    try {
                      const nextList = (activePatient.rehabSchedules ?? []).filter(
                        (s) => s.scheduledDate !== selectedDateIso,
                      );
                      await apiClient.updatePatient(activePatient.id, {
                        nextAppointmentDate: computeNextAppointmentDate(nextList, todayIso),
                        rehabSchedules: nextList,
                      });
                      await onSaved(`ลบรายการฝึกทั้งหมดของวันที่ ${selectedDateIso} แล้ว`);
                    } catch (err) {
                      setScheduleErrMsg(
                        err instanceof Error ? err.message : 'ลบรายการฝึกทั้งหมดของวันนี้ไม่สำเร็จ',
                      );
                    } finally {
                      setSaving(false);
                    }
                  }}
                  className="whitespace-nowrap rounded-xl border-2 border-rose-200 bg-rose-50 px-3.5 py-1.5 text-sm sm:text-base font-extrabold text-rose-700 hover:bg-rose-100 cursor-pointer disabled:opacity-50"
                >
                  <Trash2 className="inline h-4 w-4 mr-1" /> ลบทั้งหมดของวันนี้ ({dayItems.length})
                </button>
              )}
            </div>

            {dayItems.length === 0 ? (
              <div className="rounded-2xl border-2 border-dashed border-slate-300 bg-white px-5 py-4 text-base sm:text-lg text-slate-600 font-semibold">
                {sm.emptyDayMsg} {selectedDateIso} — สามารถเลือกท่ากายภาพและวันฝึกด้านล่างได้ทันที
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
                {dayItems.map((item) => {
                  const isMinigameOnlyItem = isMinigameScheduleRecord(item);
                  const parsedItem = !isMinigameOnlyItem
                    ? parseExerciseCodeAndSide(
                        item.exerciseCode || item.effectiveCode || item.exerciseId,
                        item.side,
                      )
                    : null;
                  const ex = parsedItem
                    ? unifiedExercises.find(
                        (e) =>
                          parseExerciseCodeAndSide(e.code || e.id).baseCode ===
                          parsedItem.baseCode,
                      )
                    : undefined;
                  const mp = modpacks.find((m) => m.id === item.modpackId);
                  const adjustedCopy = ex && parsedItem
                    ? resolveSideAdjustedExerciseCopy(ex, parsedItem.side)
                    : null;
                  const sideMeta = parsedItem ? getSideBadgeMeta(parsedItem.side) : null;
                  const mgQuestions =
                    typeof item.minigameQuestionCount === 'number' && Number.isFinite(item.minigameQuestionCount)
                      ? clampMinigameQuestionCount(item.minigameQuestionCount)
                      : isMinigameOnlyItem
                        ? clampMinigameQuestionCount(item.reps)
                        : null;
                  return (
                    <div
                      key={item.id}
                      className="rounded-2xl border-2 border-slate-200 bg-white p-4 space-y-3 shadow-xs card-hover-lift animate-card-enter"
                    >
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="min-w-0 flex-1">
                          <div className="text-lg font-black text-slate-900 flex flex-wrap items-center gap-2">
                            <span className="break-words">
                              {isMinigameOnlyItem
                                ? `มินิเกมฝึกสมอง${mp ? ` • ${mp.name}` : ''}`
                                : adjustedCopy
                                  ? (lang === 'en' ? adjustedCopy.nameEn : adjustedCopy.nameTh)
                                  : ex
                                    ? ex.name[lang] || ex.name.th
                                    : 'Rehab Course'}
                              {!isMinigameOnlyItem && mp ? ` • ${mp.name}` : ''}
                            </span>
                            {isMinigameOnlyItem ? (
                              <span className="shrink-0 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-0.5 text-sm font-extrabold text-indigo-700">
                                {mgQuestions ?? DEFAULT_MINIGAME_QUESTION_COUNT} ข้อ
                              </span>
                            ) : sideMeta ? (
                              <span
                                className={`shrink-0 rounded-full border px-3 py-0.5 text-sm font-extrabold ${sideMeta.badgeClass}`}
                              >
                                {sideMeta.shortLabel[lang]}
                              </span>
                            ) : null}
                          </div>
                          <div className="mt-1 text-base text-slate-600 font-semibold">
                            {isMinigameOnlyItem
                              ? `มินิเกม ${mgQuestions ?? DEFAULT_MINIGAME_QUESTION_COUNT} ข้อ`
                              : `${item.sets} × ${item.reps}${mgQuestions !== null ? ` • มินิเกม ${mgQuestions} ข้อ` : ''}`}
                            {item.notes ? ` • ${item.notes}` : ''}
                          </div>
                        </div>
                        <span className="whitespace-nowrap rounded-full bg-slate-100 px-3 py-1 text-sm font-black text-slate-700">
                          {item.status}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {(
                          [
                            { status: 'ACTIVE', label: sm.statusActive, cls: 'bg-emerald-600 text-white' },
                            { status: 'REST', label: sm.statusRest, cls: 'bg-amber-500 text-white' },
                            { status: 'COMPLETED', label: sm.statusCompleted, cls: 'bg-blue-600 text-white' },
                            { status: 'MISSED', label: sm.statusMissed, cls: 'bg-rose-600 text-white' },
                          ] as const
                        ).map((btn) => (
                          <button
                            key={btn.status}
                            type="button"
                            disabled={saving}
                            onClick={async () => {
                              setSaving(true);
                              setScheduleErrMsg(null);
                              try {
                                const nextList = (activePatient.rehabSchedules ?? []).map((s) =>
                                  s.id === item.id ? { ...s, status: btn.status } : s,
                                );
                                await apiClient.updatePatient(activePatient.id, {
                                  nextAppointmentDate: resolveNextAppointmentDate({
                                    rehabSchedules: nextList,
                                    todayIso,
                                    completedToday: btn.status === 'ACTIVE' ? false : undefined,
                                  }),
                                  rehabSchedules: nextList,
                                });
                                if (btn.status === 'ACTIVE' && selectedDateIso === todayIso) {
                                  clearPatientCompletedTodayInStorage(
                                    [activePatient.id, activePatient.hn],
                                    todayIso,
                                  );
                                }
                                await onSaved(`เปลี่ยนสถานะวันที่ ${selectedDateIso} เป็น ${btn.label}`);
                              } catch (err) {
                                setScheduleErrMsg(err instanceof Error ? err.message : 'เปลี่ยนสถานะไม่สำเร็จ');
                              } finally {
                                setSaving(false);
                              }
                            }}
                            className={`whitespace-nowrap rounded-xl px-3 py-1.5 text-sm font-extrabold cursor-pointer disabled:opacity-50 ${btn.cls}`}
                          >
                            {btn.label}
                          </button>
                        ))}
                        <button
                          type="button"
                          disabled={saving}
                          onClick={async () => {
                            setSaving(true);
                            setScheduleErrMsg(null);
                            try {
                              const nextList = (activePatient.rehabSchedules ?? []).filter((s) => s.id !== item.id);
                              await apiClient.updatePatient(activePatient.id, {
                                nextAppointmentDate: computeNextAppointmentDate(nextList, todayIso),
                                rehabSchedules: nextList,
                              });
                              await onSaved(`ลบนัดหมายวันที่ ${selectedDateIso} แล้ว`);
                            } catch (err) {
                              setScheduleErrMsg(err instanceof Error ? err.message : 'ลบนัดหมายไม่สำเร็จ');
                            } finally {
                              setSaving(false);
                            }
                          }}
                          className="whitespace-nowrap rounded-xl border-2 border-rose-200 bg-rose-50 px-3 py-1.5 text-sm font-extrabold text-rose-700 cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 className="inline h-4 w-4 mr-1" /> {sm.deleteBtn}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {scheduleErrMsg && (
          <div className="rounded-2xl border-2 border-rose-200 bg-rose-50 px-4 py-3 text-base font-extrabold text-rose-700 animate-toast-in">
            {scheduleErrMsg}
          </div>
        )}

        {/* Section B & C: Posture Selector + Dual-Mode Date Builder */}
        <form onSubmit={handleSaveSchedule} className="space-y-6">
          {(() => {
            const completedOnAnchor = (activePatient?.rehabSchedules ?? []).filter(
              (item) => item.scheduledDate === anchorIso && item.status === 'COMPLETED',
            ).length;
            if (completedOnAnchor === 0) return null;
            return (
              <div
                data-testid="same-day-multi-course-banner"
                className="rounded-2xl border-2 border-emerald-300 bg-emerald-50/90 px-5 py-3.5 text-base font-bold text-emerald-900 flex flex-wrap items-center justify-between gap-2.5 animate-toast-in"
              >
                <span>
                  วันที่ {anchorIso} ทำกายภาพครบแล้ว {completedOnAnchor} รายการ — สามารถเลือกท่าเพื่อเพิ่มคอร์สรอบใหม่ในวันเดียวกันได้ทันที (ทำได้หลายครั้งต่อวัน ไม่ต้องรอวันถัดไป)
                </span>
                <span className="rounded-full bg-emerald-600 px-3.5 py-1 text-sm font-black text-white whitespace-nowrap">
                  รองรับหลายรอบ/วัน
                </span>
              </div>
            );
          })()}
          {/* Patient & PT Selection */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-base sm:text-lg font-extrabold text-slate-700 mb-1.5">{sm.selectPatientLabel}</label>
              <select
                value={targetPatientId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setTargetPatientId(nextId);
                  const nextP = patients.find((p) => p.id === nextId);
                  if (nextP) {
                    setGlobalQuickSide(normalizeSideValue(nextP.affectedSide) ?? 'RIGHT');
                  }
                }}
                className="w-full rounded-2xl border-2 border-slate-200 bg-slate-50 px-4 py-3 text-base sm:text-lg font-bold text-slate-900"
              >
                {patients.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.fullName} ({p.hn})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-base sm:text-lg font-extrabold text-slate-700 mb-1.5">{sm.selectPtLabel}</label>
              <select
                value={ptId}
                onChange={(e) => setPtId(e.target.value)}
                className="w-full rounded-2xl border-2 border-slate-200 bg-slate-50 px-4 py-3 text-base sm:text-lg font-bold text-slate-900"
              >
                {ptUsers.length === 0 ? (
                  <option value="">คลินิก / ตามผู้สั่งการ</option>
                ) : (
                  ptUsers.map((pt) => (
                    <option key={pt.id} value={pt.id}>
                      {pt.fullName}
                    </option>
                  ))
                )}
              </select>
            </div>
          </div>

          {/* 1. เลือกท่าทางในการกายภาพได้ (15 Unified Master Cards + Segmented Side Selector) */}
          <div className="rounded-3xl border-2 border-slate-200 bg-white p-4 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-600 text-base font-black text-white">
                  1
                </span>
                <span className="text-lg sm:text-xl font-black text-slate-900 flex items-center gap-2">
                  <Dumbbell className="h-5 w-5 sm:h-6 sm:w-6 text-emerald-600" />
                  เลือกท่าทางในการกายภาพบำบัด (15 ท่าหลัก — เลือกข้างในแต่ละการ์ด)
                </span>
                <span className="rounded-full bg-emerald-50 border-2 border-emerald-200 px-3.5 py-1 text-sm sm:text-base font-extrabold text-emerald-700">
                  เลือกแล้ว {selectedEntries.length} ท่า
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedSideByBaseCode((prev) => {
                      const next = { ...prev };
                      for (const ex of filteredExercises) {
                        const baseCode = parseExerciseCodeAndSide(ex.code || ex.id).baseCode;
                        if (!next[baseCode]) {
                          next[baseCode] = BILATERAL_INHERENT_EXERCISE_CODES.has(baseCode)
                            ? 'BOTH'
                            : globalQuickSide ||
                              resolveDefaultSideForExercise(ex, activePatient?.affectedSide);
                        }
                      }
                      return next;
                    });
                  }}
                  className="rounded-xl border-2 border-slate-200 bg-slate-50 px-4 py-2 text-sm sm:text-base font-extrabold text-slate-700 hover:bg-emerald-50 hover:text-emerald-700 cursor-pointer"
                >
                  เลือกทั้งหมดในหมวดนี้
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedSideByBaseCode({})}
                  className="rounded-xl border-2 border-slate-200 bg-white px-4 py-2 text-sm sm:text-base font-extrabold text-slate-600 hover:bg-rose-50 hover:text-rose-700 cursor-pointer"
                >
                  ล้างท่า
                </button>
              </div>
            </div>

            <GlobalQuickSideSelector
              value={globalQuickSide}
              selectedCount={selectedEntries.length}
              onSelectGlobal={applyGlobalSideToSelected}
              lang={lang}
            />

            {selectedEntries.length > 0 && (
              <div className="rounded-2xl border-2 border-emerald-200 bg-emerald-50/70 p-3 flex flex-wrap gap-2 animate-toast-in">
                {selectedEntries.map(([baseCode, side]) => {
                  const found = unifiedExercises.find(
                    (ex) => parseExerciseCodeAndSide(ex.code || ex.id).baseCode === baseCode,
                  );
                  const sideMeta = getSideBadgeMeta(side);
                  return (
                    <button
                      key={baseCode}
                      type="button"
                      onClick={() =>
                        setSelectedSideByBaseCode((prev) => {
                          const next = { ...prev };
                          delete next[baseCode];
                          return next;
                        })
                      }
                      className="inline-flex items-center gap-1.5 rounded-full bg-white border-2 border-emerald-300 px-3.5 py-1 text-sm sm:text-base font-extrabold text-emerald-900 hover:bg-rose-50 hover:border-rose-300 cursor-pointer animate-card-enter"
                    >
                      <span>{found ? found.name[lang] || found.name.th : baseCode}</span>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-xs sm:text-sm font-extrabold ${sideMeta.badgeClass}`}
                      >
                        {sideMeta.shortLabel[lang]}
                      </span>
                      <span aria-hidden="true">×</span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Category Filter Tabs */}
            <div className="flex flex-wrap gap-2">
              {EXERCISE_FILTER_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setExerciseCategoryFilter(tab.id)}
                  className={`rounded-xl px-4 py-2 text-sm sm:text-base font-extrabold transition cursor-pointer ${
                    exerciseCategoryFilter === tab.id
                      ? 'bg-gradient-to-r from-[#0F4C81] to-[#0284C7] text-white shadow-xs'
                      : 'bg-sky-50 text-[#0F4C81] hover:bg-sky-100'
                  }`}
                >
                  {tab.label[lang]}
                </button>
              ))}
            </div>

            {/* Interactive Unified Posture Grid with Per-Card Segmented Side Pills */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 max-h-[420px] overflow-y-auto pr-1">
              {filteredExercises.map((ex) => {
                const baseCode = parseExerciseCodeAndSide(ex.code || ex.id).baseCode;
                const assignedSide = selectedSideByBaseCode[baseCode] ?? null;
                const checked = assignedSide !== null;
                const effectiveDisplay = assignedSide
                  ? formatEffectiveExerciseCode(baseCode, assignedSide)
                  : baseCode;
                const displayCopy = assignedSide
                  ? resolveSideAdjustedExerciseCopy(ex, assignedSide)
                  : null;
                return (
                  <div
                    key={baseCode}
                    role="button"
                    tabIndex={0}
                    onClick={() => toggleExercise(ex)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggleExercise(ex);
                      }
                    }}
                    className={`rounded-2xl border-2 p-4 text-left transition-all duration-200 cursor-pointer flex items-start gap-3 card-hover-lift ${
                      checked
                        ? 'border-emerald-500 bg-emerald-50/70 ring-1 ring-emerald-500/40 shadow-xs'
                        : 'border-slate-200 bg-white hover:border-emerald-300 hover:bg-slate-50/60'
                    }`}
                  >
                    <span
                      className={`mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border-2 ${
                        checked
                          ? 'border-emerald-600 bg-emerald-600 text-white'
                          : 'border-slate-300 bg-white text-transparent'
                      }`}
                    >
                      <Check className="h-4 w-4 stroke-[3]" />
                    </span>
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-lg font-black text-slate-900 leading-snug break-words">
                          {displayCopy
                            ? (lang === 'en' ? displayCopy.nameEn : displayCopy.nameTh)
                            : ex.name[lang] || ex.name.th}
                        </span>
                        <span className="shrink-0 rounded-lg bg-slate-100 px-2.5 py-0.5 font-mono text-xs sm:text-sm font-bold text-slate-600">
                          {effectiveDisplay}
                        </span>
                      </div>
                      <p className="text-base text-slate-600 leading-snug">
                        {ex.instruction[lang] || ex.instruction.th}
                      </p>
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <ExerciseSidePills
                          value={assignedSide}
                          onSelect={(side) => setCardSide(baseCode, side)}
                          lang={lang}
                          compact
                        />
                        <div className="text-sm sm:text-base font-extrabold text-emerald-700">
                          เป้า {ex.detection.targetMinDeg}°–{ex.detection.targetMaxDeg}° • {ex.detection.defaultSets}×{ex.detection.defaultReps}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {selectedEntries.length === 0 && !(minigameOnlyMode && Boolean(modpackId)) && (
              <div className="rounded-2xl bg-amber-50 border-2 border-amber-200 px-4 py-3 text-base font-extrabold text-amber-900">
                กรุณาเลือกท่ากายภาพบำบัดอย่างน้อย 1 ท่า หรือเลือกคอร์สมินิเกมด้านล่าง
              </div>
            )}

            {/* Sets, Reps, Modpack, Notes */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5 pt-2 border-t-2 border-slate-100">
              <div>
                <label className="block text-base font-extrabold text-slate-700 mb-1.5">จำนวนเซต (Sets)</label>
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={10}
                  value={sets}
                  onKeyDown={(e) => {
                    if (['e', 'E', '+', '-', '.'].includes(e.key)) e.preventDefault();
                  }}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/\D/g, '').slice(0, 2);
                    setSets(digits ? Math.min(10, Math.max(1, Number(digits))) : 1);
                  }}
                  className="w-full rounded-xl border-2 border-slate-200 px-3 py-2.5 text-center text-lg font-black"
                />
              </div>
              <div>
                <label className="block text-base font-extrabold text-slate-700 mb-1.5">จำนวนครั้ง (Reps)</label>
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={30}
                  value={reps}
                  onKeyDown={(e) => {
                    if (['e', 'E', '+', '-', '.'].includes(e.key)) e.preventDefault();
                  }}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/\D/g, '').slice(0, 2);
                    setReps(digits ? Math.min(30, Math.max(1, Number(digits))) : 1);
                  }}
                  className="w-full rounded-xl border-2 border-slate-200 px-3 py-2.5 text-center text-lg font-black"
                />
              </div>
              <div className="col-span-2">
                <label className="block text-base font-extrabold text-slate-700 mb-1.5">{sm.modpackLabel} (เสริม)</label>
                <select
                  value={modpackId}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setModpackId(nextVal);
                    if (!nextVal) {
                      setMinigameOnlyMode(false);
                    }
                  }}
                  className="w-full rounded-xl border-2 border-slate-200 px-4 py-2.5 text-base sm:text-lg font-bold"
                >
                  <option value="">ไม่ระบุ (ฝึกเฉพาะท่ากายภาพ AI)</option>
                  {modpacks.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {Boolean(modpackId) && (
              <div
                data-testid="schedule-minigame-config-box"
                className="rounded-2xl border-2 border-indigo-200 bg-indigo-50/70 p-4 sm:p-5 space-y-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="schedule-minigame-question-count"
                    className="text-base sm:text-lg font-black text-indigo-950"
                  >
                    จำนวนข้อมินิเกมที่คนไข้ต้องทำ (ซิงค์เข้าตู้ Kiosk)
                  </label>
                  <span className="rounded-full bg-indigo-600 px-3.5 py-1 text-base font-black text-white">
                    {clampMinigameQuestionCount(minigameQuestionCount)} ข้อ
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    {MINIGAME_QUESTION_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        data-testid={`schedule-minigame-preset-${preset}`}
                        onClick={() => setMinigameQuestionCount(preset)}
                        className={`rounded-xl border-2 px-4 py-2 text-base font-extrabold transition cursor-pointer ${
                          minigameQuestionCount === preset
                            ? 'border-indigo-600 bg-indigo-600 text-white shadow-xs'
                            : 'border-indigo-200 bg-white text-indigo-800 hover:bg-indigo-100'
                        }`}
                      >
                        {preset} ข้อ
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2 ml-auto">
                    <span className="text-base font-extrabold text-indigo-900">กำหนดเอง:</span>
                    <input
                      id="schedule-minigame-question-count"
                      data-testid="schedule-minigame-question-count-input"
                      type="number"
                      inputMode="numeric"
                      min={MIN_MINIGAME_QUESTION_COUNT}
                      max={MAX_MINIGAME_QUESTION_COUNT}
                      value={minigameQuestionCount}
                      onKeyDown={(e) => {
                        if (['e', 'E', '+', '-', '.'].includes(e.key)) e.preventDefault();
                      }}
                      onChange={(e) => {
                        const digits = e.target.value.replace(/\D/g, '').slice(0, 2);
                        setMinigameQuestionCount(
                          digits ? clampMinigameQuestionCount(Number(digits)) : MIN_MINIGAME_QUESTION_COUNT,
                        );
                      }}
                      className="w-24 rounded-xl border-2 border-indigo-300 bg-white px-3 py-2 text-center text-lg font-black text-indigo-950"
                    />
                    <span className="text-base font-extrabold text-indigo-900">ข้อ</span>
                  </div>
                </div>
                <label className="flex items-center gap-2.5 pt-1 text-base font-extrabold text-indigo-950 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    data-testid="schedule-minigame-only-checkbox"
                    checked={minigameOnlyMode}
                    onChange={(e) => {
                      const nextChecked = e.target.checked;
                      setMinigameOnlyMode(nextChecked);
                      if (nextChecked) {
                        setSelectedSideByBaseCode({});
                      }
                    }}
                    className="h-5 w-5 rounded border-indigo-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <span>จัดเฉพาะคอร์สมินิเกม (ไม่ต้องเลือกท่ากายภาพบำบัด)</span>
                </label>
              </div>
            )}

            <input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="หมายเหตุการฝึก (เช่น ฝึกช่วงเช้า ระวังปวดไหล่)"
              className="w-full rounded-2xl border-2 border-slate-200 px-4 py-3 text-base sm:text-lg font-semibold"
            />
          </div>

          {/* 2. เลือกวันกายภาพได้ 2 แบบ: 2.1 รายวัน (ตารางวัน) / 2.2 รายสัปดาห์ต่อเดือน (จันทร์-อาทิตย์) */}
          <div className="rounded-3xl border-2 border-slate-200 bg-white p-4 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-600 text-base font-black text-white">
                  2
                </span>
                <span className="text-lg sm:text-xl font-black text-slate-900">
                  เลือกวันจัดกายภาพบำบัด (เลือกได้ 2 รูปแบบ)
                </span>
              </div>
              <span className="rounded-full bg-blue-50 border-2 border-blue-200 px-4 py-1 text-sm sm:text-base font-extrabold text-blue-700">
                เลือกไว้ทั้งหมด {finalSelectedDates.length} วัน
              </span>
            </div>

            {/* Dual Mode Switcher */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <button
                type="button"
                onClick={() => setDateSelectMode('daily')}
                className={`rounded-2xl border-2 p-4 text-left transition cursor-pointer ${
                  dateSelectMode === 'daily'
                    ? 'border-emerald-600 bg-emerald-50/80 shadow-xs'
                    : 'border-slate-200 bg-slate-50/50 hover:border-emerald-300'
                }`}
              >
                <div className="font-black text-slate-900 text-lg sm:text-xl">
                  2.1 เลือกวันแบบรายวัน (ตารางปฏิทิน)
                </div>
                <div className="mt-1 text-base font-semibold text-slate-600">
                  กดจิ้มเลือกวันจากในตารางปฏิทินเป็นวันๆ ไป
                </div>
              </button>

              <button
                type="button"
                onClick={() => setDateSelectMode('weekly')}
                className={`rounded-2xl border-2 p-4 text-left transition cursor-pointer ${
                  dateSelectMode === 'weekly'
                    ? 'border-blue-600 bg-blue-50/80 shadow-xs'
                    : 'border-slate-200 bg-slate-50/50 hover:border-blue-300'
                }`}
              >
                <div className="font-black text-slate-900 text-lg sm:text-xl">
                  2.2 เลือกวันเป็นรายสัปดาห์ ต่อเดือน (จันทร์–อาทิตย์)
                </div>
                <div className="mt-1 text-base font-semibold text-slate-600">
                  เลือกว่าใน 1 สัปดาห์ต้องการกายภาพวันไหนบ้าง แล้วสร้างให้ทั้งเดือนอัตโนมัติ
                </div>
              </button>
            </div>

            {/* Weekly Mode Controls (2.2: จันทร์ - อาทิตย์ ต่อเดือน) */}
            {dateSelectMode === 'weekly' && (
              <div className="rounded-2xl border-2 border-blue-200 bg-blue-50/40 p-4 sm:p-5 space-y-4 animate-popup-spring">
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <span className="text-base sm:text-lg font-black text-slate-800">
                    เลือกวันใน 1 สัปดาห์ที่ต้องการทำกายภาพ (จันทร์ – อาทิตย์):
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {WEEKDAY_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => {
                          setWeeklyExcludedDates([]);
                          setSelectedWeekdays(preset.days);
                        }}
                        className="rounded-xl border-2 border-blue-200 bg-white px-3.5 py-1.5 text-sm sm:text-base font-extrabold text-blue-700 hover:bg-blue-600 hover:text-white cursor-pointer transition"
                      >
                        {preset.label[lang]}
                      </button>
                    ))}
                  </div>
                </div>

                {/* 7 Weekday Toggle Buttons (Mon -> Sun) */}
                <div className="grid grid-cols-4 sm:grid-cols-7 gap-2.5">
                  {WEEKDAY_TOGGLE_OPTIONS.map((w) => {
                    const active = selectedWeekdays.includes(w.dayIndex);
                    return (
                      <button
                        key={w.dayIndex}
                        type="button"
                        onClick={() => toggleWeekday(w.dayIndex)}
                        className={`calendar-day-tile animate-card-enter rounded-2xl border-2 py-3 px-2 text-center font-black cursor-pointer ${
                          active
                            ? 'border-blue-600 bg-blue-600 text-white shadow-sm'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-blue-300'
                        }`}
                      >
                        <div className="text-base sm:text-lg">{w.label[lang]}</div>
                        <div className={`text-sm mt-0.5 font-bold ${active ? 'text-blue-100' : 'text-slate-400'}`}>
                          {active ? 'ฝึก' : 'พัก'}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Month Span & Anchor Option */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="text-base font-extrabold text-slate-700">ช่วงระยะเวลา (ต่อเดือน):</span>
                    {[1, 2, 3].map((span) => (
                      <button
                        key={span}
                        type="button"
                        onClick={() => {
                          setWeeklyExcludedDates([]);
                          setMonthSpan(span);
                        }}
                        className={`rounded-xl px-4 py-2 text-base font-extrabold cursor-pointer border-2 ${
                          monthSpan === span
                            ? 'border-[#0284C7] bg-gradient-to-r from-[#0F4C81] to-[#0284C7] text-white'
                            : 'border-sky-200 bg-white text-[#0F4C81] hover:bg-sky-50'
                        }`}
                      >
                        {span} เดือน
                      </button>
                    ))}
                  </div>

                  <label className="inline-flex items-center gap-2.5 text-base font-bold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={startFromAnchorOnly}
                      onChange={(e) => {
                        setWeeklyExcludedDates([]);
                        setStartFromAnchorOnly(e.target.checked);
                      }}
                      className="h-5 w-5 accent-blue-600 rounded"
                    />
                    <span>เริ่มนับตั้งแต่วันที่ {anchorIso} เป็นต้นไป</span>
                  </label>
                </div>
              </div>
            )}

            {/* Shared Interactive Monthly Calendar Grid (used in both 2.1 Daily Picker & 2.2 Weekly Month Preview) */}
            <div className="rounded-2xl border-2 border-slate-200 bg-slate-50/50 p-4 sm:p-5 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => shiftViewMonth(-1)}
                    className="rounded-xl border-2 border-slate-200 bg-white p-2.5 hover:bg-slate-100 cursor-pointer"
                  >
                    <ChevronLeft className="h-5 w-5" />
                  </button>
                  <span
                    key={`picker-title-${viewMonthDate.year}-${viewMonthDate.month}`}
                    className="text-xl sm:text-2xl font-black text-slate-900 min-w-[200px] text-center animate-toast-in"
                  >
                    {lang === 'th'
                      ? `${MONTH_LABELS.th[viewMonthDate.month]} ${viewMonthDate.year + 543}`
                      : `${MONTH_LABELS[lang][viewMonthDate.month]} ${viewMonthDate.year}`}
                  </span>
                  <button
                    type="button"
                    onClick={() => shiftViewMonth(1)}
                    className="rounded-xl border-2 border-slate-200 bg-white p-2.5 hover:bg-slate-100 cursor-pointer"
                  >
                    <ChevronRight className="h-5 w-5" />
                  </button>
                </div>

                {dateSelectMode === 'daily' ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setManualDates([anchorIso])}
                      className="rounded-xl border-2 border-slate-200 bg-white px-3.5 py-2 text-sm sm:text-base font-extrabold text-slate-700 hover:bg-emerald-50 hover:text-emerald-700 cursor-pointer"
                    >
                      เฉพาะวันที่ {anchorIso}
                    </button>
                    <button
                      type="button"
                      onClick={selectThisWeekInDaily}
                      className="rounded-xl border-2 border-slate-200 bg-white px-3.5 py-2 text-sm sm:text-base font-extrabold text-slate-700 hover:bg-emerald-50 hover:text-emerald-700 cursor-pointer"
                    >
                      เลือกทั้งสัปดาห์นี้
                    </button>
                    <button
                      type="button"
                      onClick={() => setManualDates([])}
                      className="rounded-xl border-2 border-rose-200 bg-rose-50 px-3.5 py-2 text-sm sm:text-base font-extrabold text-rose-700 hover:bg-rose-100 cursor-pointer"
                    >
                      ล้างวันที่เลือก
                    </button>
                  </div>
                ) : (
                  <span className="text-base font-bold text-blue-700">
                    คลิกวันที่ในปฏิทินด้านล่างเพื่อยกเว้น/เปิดคืนเฉพาะวันได้ ({monthSpan} เดือน)
                  </span>
                )}
              </div>

              <div className="grid grid-cols-7 gap-2 text-center text-base sm:text-lg font-extrabold text-slate-600">
                {CALENDAR_DOW_HEADERS[lang].map((dLabel) => (
                  <div key={dLabel} className="py-1.5">
                    {dLabel}
                  </div>
                ))}
              </div>

              <div
                key={`picker-grid-${viewMonthDate.year}-${viewMonthDate.month}-${dateSelectMode}`}
                className="grid grid-cols-7 gap-2 animate-calendar-month"
              >
                {monthCells.map((dayNum, idx) => {
                  if (dayNum === null) {
                    return <div key={`blank-${idx}`} className="h-16 sm:h-18 rounded-2xl bg-slate-100/60" />;
                  }
                  const cellIso = formatIsoYmd(viewMonthDate.year, viewMonthDate.month, dayNum);
                  const isSelected = finalSelectedDateSet.has(cellIso);
                  const existingCount = existingScheduleDatesSet.get(cellIso)?.length ?? 0;
                  const isAnchor = cellIso === anchorIso;
                  const dow = new Date(viewMonthDate.year, viewMonthDate.month, dayNum).getDay();
                  const isWeeklyPatternMatch = dateSelectMode === 'weekly' && selectedWeekdays.includes(dow);
                  const isExcluded = isWeeklyPatternMatch && weeklyExcludedDates.includes(cellIso);

                  return (
                    <button
                      key={cellIso}
                      type="button"
                      style={{ animationDelay: `${Math.min(idx, 35) * 12}ms` }}
                      onClick={() => {
                        if (dateSelectMode === 'daily') toggleManualDate(cellIso);
                        else toggleWeeklyException(cellIso);
                      }}
                      className={`calendar-day-tile animate-card-enter h-16 sm:h-18 rounded-2xl border-2 px-1.5 py-1.5 flex flex-col items-center justify-between cursor-pointer ${
                        isSelected
                          ? dateSelectMode === 'daily'
                            ? 'border-emerald-600 bg-emerald-600 text-white shadow-sm'
                            : 'border-blue-600 bg-blue-600 text-white shadow-sm'
                          : isExcluded
                            ? 'border-amber-300 bg-amber-50 text-amber-700 line-through'
                            : isAnchor
                              ? 'border-emerald-400 bg-emerald-50 text-slate-900'
                              : 'border-slate-200 bg-white text-slate-800 hover:border-emerald-300'
                      }`}
                    >
                      <span className="text-lg sm:text-xl font-black leading-none">{dayNum}</span>
                      <span className={`text-xs sm:text-sm font-extrabold leading-none ${isSelected ? 'text-white/95' : 'text-emerald-700'}`}>
                        {isSelected ? 'เลือก' : existingCount > 0 ? `${existingCount} ท่าเดิม` : ''}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Selected Dates Chips Summary */}
              {finalSelectedDates.length > 0 && (
                <div className="pt-1.5 flex flex-wrap items-center gap-2 max-h-28 overflow-y-auto">
                  <span className="text-base font-extrabold text-slate-700 mr-1">วันที่เลือก:</span>
                  {finalSelectedDates.map((iso) => (
                    <span
                      key={iso}
                      className="inline-flex items-center gap-1.5 rounded-full bg-white border-2 border-slate-200 px-3 py-1 font-mono text-sm sm:text-base font-bold text-slate-800 animate-card-enter"
                    >
                      {iso}
                      <button
                        type="button"
                        onClick={() => {
                          if (dateSelectMode === 'daily') toggleManualDate(iso);
                          else toggleWeeklyException(iso);
                        }}
                        className="text-slate-400 hover:text-rose-600 cursor-pointer"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Summary Bar & Submit */}
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-gradient-to-r from-[#0F4C81] via-[#0284C7] to-[#0D9488] px-5 sm:px-6 py-4 text-white shadow-md">
            <div className="space-y-1">
              <div className="font-black text-lg sm:text-xl">
                {selectedEntries.length === 0 && minigameOnlyMode && Boolean(modpackId) ? (
                  <>
                    สรุป: คอร์สมินิเกม {clampMinigameQuestionCount(minigameQuestionCount)} ข้อ × {finalSelectedDates.length} วัน ={' '}
                    <span className="text-emerald-200">{finalSelectedDates.length} รายการ</span>
                  </>
                ) : (
                  <>
                    สรุป: {selectedEntries.length} ท่ากายภาพ × {finalSelectedDates.length} วัน ={' '}
                    <span className="text-emerald-200">{selectedEntries.length * finalSelectedDates.length} รายการ</span>
                  </>
                )}
              </div>
              <div className="text-base text-sky-100 font-semibold">
                {selectedEntries.length > 0 ? `เซต × ครั้ง: ${sets} × ${reps} • ` : ''}
                {Boolean(modpackId) ? `มินิเกม: ${clampMinigameQuestionCount(minigameQuestionCount)} ข้อ • ` : ''}
                โหมด: {dateSelectMode === 'daily' ? 'รายวัน (จากตารางวัน)' : `รายสัปดาห์ (${monthSpan} เดือน)`}
              </div>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={onClose}
                className="whitespace-nowrap h-13 sm:h-14 px-6 inline-flex items-center justify-center rounded-2xl border-2 border-white/25 bg-white/12 text-lg font-extrabold text-white hover:bg-white/22 cursor-pointer"
              >
                {sm.cancelBtn}
              </button>
              <button
                type="submit"
                disabled={
                  saving ||
                  finalSelectedDates.length === 0 ||
                  (selectedEntries.length === 0 && !(minigameOnlyMode && Boolean(modpackId)))
                }
                className="whitespace-nowrap h-13 sm:h-14 px-7 inline-flex items-center justify-center rounded-2xl bg-emerald-400 text-lg sm:text-xl font-black text-slate-950 hover:bg-emerald-300 disabled:opacity-40 cursor-pointer shadow-sm"
              >
                {saving ? sm.savingBtn : sm.saveScheduleBtn}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
