import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PhysicalCardGameSummary } from '@apps/kiosk';
import {
  DrTechCaresApiClient,
  clearPatientCompletedTodayInStorage,
  isPatientCompletedTodayInStorage,
  markPatientCompletedTodayInStorage,
  resolveNextAppointmentDate,
  resolvePrescribedExercisesFromSchedules,
  resolveTodayPatientSchedule,
  type ManagedExerciseRecord,
  type ModpackRecord,
  type PatientRecord,
  type RehabSessionRecord,
  type UserAccount,
} from '@drtechcares/api-client';
import { convertRehabSessionToAssessment } from './lib/clinicalAssessmentStore';
import { computeLongitudinalProgressSummary, type PatientClinicalAssessmentRecord } from './types/clinicalAssessment';
import {
  buildPatientProgressSummaryReport,
  buildUnifiedRehabMinigameSummary,
} from './utils/unifiedRehabMinigameSummary';
import { useClinicalI18n, type ClinicalLang } from '@drtechcares/clinical-i18n';
import {
  buildTtsProxyUrl,
  pickSpeechVoice,
  readStoredKioskVoiceMuted,
  subscribeKioskVoiceMuted,
  writeStoredKioskVoiceLang,
} from './components/VoiceCoachBanner';
import type { StaffAuthIntent } from './StaffLoginModalOrPage';
import type { KioskLoginSuccessPayload } from './components/KioskBiometricLoginView';
import { KioskStandbyScreen } from './components/KioskStandbyScreen';
import {
  preloadKioskBiometricPipeline,
  preloadRehabPosePipeline,
} from './lib/biometricVisionCache';
import { initRustTurboRuntime } from './lib/rustTurboRuntime';
import { ArrowRight, Calendar, CheckCircle2, Gamepad2, Hand, Leaf, RotateCcw, Shuffle, Volume2 } from 'lucide-react';
import {
  RandomHandStartPrompt,
  pickRandomHandSide,
  type HandChallengeSide,
} from './components/RandomHandStartPrompt';
import { DrTechCareMascot } from './components/DrTechCareMascot';
import {
  GameCelebrationBurst,
  GameStarRating,
  GameXpProgressBar,
} from './components/GameJuiceEffects';
import {
  POSE_TEST_PATIENT,
  buildAll15ClinicalExercisePrescriptions,
  mapTodayExercisesToPrescriptions,
  type ExercisePrescriptionOption,
} from './hooks/useKioskSocket';

// Route & Modal Code-Splitting: slashes initial JS parse size so every portal boots instantly
const AdminPortalApp = React.lazy(() =>
  import('@apps/admin').then((m) => ({ default: m.AdminPortalApp })),
);
const PtPortalApp = React.lazy(() =>
  import('@apps/pt').then((m) => ({ default: m.PtPortalApp })),
);
const PatientPersonalPortal = React.lazy(() =>
  import('./PatientPersonalPortal').then((m) => ({ default: m.PatientPersonalPortal })),
);
const StaffLoginModalOrPage = React.lazy(() =>
  import('./StaffLoginModalOrPage').then((m) => ({ default: m.StaffLoginModalOrPage })),
);
const KioskPortalApp = React.lazy(() =>
  import('@apps/kiosk').then((m) => ({ default: m.KioskPortalApp })),
);
const PhysicalCardGame = React.lazy(() =>
  import('@apps/kiosk').then((m) => ({ default: m.PhysicalCardGame })),
);
const SmartRehabKioskUI = React.lazy(() =>
  import('./components/SmartRehabKioskUI').then((m) => ({ default: m.SmartRehabKioskUI })),
);
const KioskBiometricLoginView = React.lazy(() =>
  import('./components/KioskBiometricLoginView').then((m) => ({
    default: m.KioskBiometricLoginView,
  })),
);
const StaffAssistedEnrollmentModal = React.lazy(() =>
  import('./components/StaffAssistedEnrollmentModal').then((m) => ({
    default: m.StaffAssistedEnrollmentModal,
  })),
);
const PatientProgressSummaryModal = React.lazy(() =>
  import('./components/PatientProgressSummaryModal').then((m) => ({
    default: m.PatientProgressSummaryModal,
  })),
);

type AppRoute = '/' | '/login' | '/admin' | '/pt' | '/patient';
type KioskViewMode = 'standby' | 'login' | 'training' | 'rehab' | 'classic';

function resolveRoute(pathname: string): AppRoute {
  if (pathname.startsWith('/admin')) return '/admin';
  if (pathname.startsWith('/pt')) return '/pt';
  if (pathname.startsWith('/patient')) return '/patient';
  if (pathname.startsWith('/login')) return '/login';
  if (pathname.startsWith('/kiosk')) return '/';
  return '/';
}

const KIOSK_LANG_PILLS: readonly {
  code: ClinicalLang;
  label: string;
  ttsLang: 'th' | 'en' | 'zh';
  bcp47: string;
}[] = [
  { code: 'th', label: '1. ไทย', ttsLang: 'th', bcp47: 'th-TH' },
  { code: 'en', label: '2. อังกฤษ (EN)', ttsLang: 'en', bcp47: 'en-US' },
  { code: 'cn', label: '3. จีน (中文)', ttsLang: 'zh', bcp47: 'zh-CN' },
];

export type KioskOverviewStatus = 'completed_today' | 'rest_day' | 'scheduled_today';

export function getKioskOverviewVoiceNarration(
  lang: ClinicalLang,
  params: {
    status: KioskOverviewStatus;
    fullName: string;
    handSide?: HandChallengeSide;
  },
): string {
  const name = params.fullName.trim();
  const side = params.handSide ?? 'right';
  if (params.status === 'completed_today') {
    if (lang === 'en') {
      return `You have already completed today's physical therapy, ${name}. Your results are saved, and you can start another session today anytime.`;
    }
    if (lang === 'cn') {
      return `您今天已完成物理康复训练，${name}。今日记录已保存，您今天随时可以追加课程并再次训练。`;
    }
    return `คุณได้ทำการกายภาพของวันนี้ไปแล้ว คุณ ${name} บันทึกผลรอบนี้เรียบร้อยแล้ว และสามารถเพิ่มคอร์สหรือฝึกรอบถัดไปในวันนี้ได้ทันทีครับ`;
  }
  if (params.status === 'rest_day') {
    if (lang === 'en') {
      return `Today is your rest day, ${name}. There are no physical therapy sessions scheduled for today. Please return on your next appointment.`;
    }
    if (lang === 'cn') {
      return `今天是您的休息日，${name}。今日暂无物理康复训练安排，请于下次预约日再来训练。`;
    }
    return `วันนี้คือวันพักผ่อนของคุณ ${name} ไม่มีรายการนัดทำกายภาพบำบัดวันนี้ กรุณากลับมาฝึกในวันนัดถัดไปครับ`;
  }
  const handTh = side === 'left' ? 'มือซ้าย' : 'มือขวา';
  const handEn = side === 'left' ? 'left hand' : 'right hand';
  const handZh = side === 'left' ? '左手' : '右手';
  if (lang === 'en') {
    return `Your physical therapy program today, ${name}. Please hold your ${handEn} up in front of the camera to start automatically.`;
  }
  if (lang === 'cn') {
    return `您今日的物理康复训练计划，${name}。请在镜头前举起${handZh}并保持，以自动开始康复训练。`;
  }
  return `รายการกายภาพบำบัดวันนี้ของคุณ ${name} กรุณาชู${handTh}ค้างไว้หน้ากล้องเพื่อเริ่มฝึกอัตโนมัติครับ`;
}

const KIOSK_TRAINING_COPY: Record<
  ClinicalLang,
  {
    backToLogin: string;
    replayVoiceBtn: string;
    patientLabel: string;
    smartRehabUiBtn: string;
    telemetryModeLabel: string;
    completedHeaderBadge: string;
    completedDailyLimitBadge: (date: string) => string;
    completedHeading: (name: string) => string;
    completedDescPart1: string;
    completedDescLimit: string;
    completedDescPart2: string;
    completedNextAppt: (date: string) => string;
    doneTodayTag: string;
    restHeaderBadge: string;
    scheduleCheckBadge: (date: string) => string;
    restHeading: (name: string) => string;
    restDesc: (date: string) => string;
    nextApptLabel: (date: string) => string;
    restPracticeBtn: string;
    scheduledHeaderBadge: string;
    scheduledCountBadge: (date: string, count: number) => string;
    scheduledHeading: (name: string) => string;
    scheduledSub: (hn: string, date: string) => string;
    startLeftBadge: string;
    startRightBadge: string;
    startLeftDesc: string;
    startRightDesc: string;
    reshuffleBtn: string;
    holdSecTag: (sec: number) => string;
    setsRepsTag: (sets: number, reps: number) => string;
    doneTag: string;
    finalStepBanner: string;
    step1Badge: string;
    backToOverviewBtn: string;
    skipToMinigameBtn: string;
    minigameHeaderBadge: string;
    backToExercisesBtn: string;
    viewSummaryBtn: string;
    minigameBanner: string;
  }
> = {
  th: {
    backToLogin: '← กลับหน้าสแกนใบหน้า (Kiosk Login)',
    replayVoiceBtn: 'ฟังเสียง',
    patientLabel: 'ผู้ป่วย:',
    smartRehabUiBtn: 'หน้าวิเคราะห์ชีวกลศาสตร์ (Smart Rehab UI)',
    telemetryModeLabel: 'โหมดวิเคราะห์ชีวกลศาสตร์กายภาพบำบัด',
    completedHeaderBadge: 'Completed Round • ทำกายภาพรอบนี้เรียบร้อยแล้ว',
    completedDailyLimitBadge: (date) => `บันทึกผลกายภาพรอบนี้แล้ว • รองรับการฝึกหลายรอบในวันเดียวกัน (${date})`,
    completedHeading: (name) => `ทำกายภาพรอบนี้เรียบร้อยแล้ว ( ${name} )`,
    completedDescPart1: 'บันทึกผลการกายภาพของคุณในรอบนี้แล้ว',
    completedDescLimit: 'สามารถเพิ่มคอร์สใหม่หรือเริ่มฝึกรอบถัดไปในวันนี้ได้ทันที',
    completedDescPart2: 'โดยไม่ต้องรอวันถัดไป',
    completedNextAppt: (date) =>
      date
        ? `กรุณากลับมาฝึกอีกครั้งในวันนัดหมายถัดไป (${date})`
        : 'กรุณากลับมาฝึกอีกครั้งในวันนัดหมายถัดไปตามตารางนัดหมาย',
    doneTodayTag: 'ทำครบแล้ววันนี้',
    restHeaderBadge: 'Rest Day • วันพักผ่อน',
    scheduleCheckBadge: (date) => `ตรวจสอบตารางนัดหมายวันนี้ (${date})`,
    restHeading: (name) => `วันนี้คือวันพักผ่อนของคุณ ( ${name} )`,
    restDesc: (date) =>
      `ระบบตรวจสอบตารางนัดหมายแล้ว วันนี้ (${date}) ไม่มีรายการนัดทำกายภาพบำบัดของคุณ`,
    nextApptLabel: (date) => `นัดถัดไป: ${date || '-'}`,
    restPracticeBtn: 'ฝึกทบทวนเบาๆ ด้วยตัวเอง (ไม่บังคับ)',
    scheduledHeaderBadge: 'Scheduled Today • มีนัดกายภาพวันนี้',
    scheduledCountBadge: (date, count) =>
      `ตรวจสอบตารางนัดหมายวันนี้ (${date}) • มีนัด ${count} รายการ`,
    scheduledHeading: (name) => `รายการกายภาพบำบัดวันนี้ของคุณ ( ${name} )`,
    scheduledSub: (hn, date) => `HN: ${hn} • แผนฝึกกายภาพบำบัดประจำวันที่ ${date}`,
    startLeftBadge: 'เริ่มการกายภาพ: ให้ยก มือซ้าย (Left Hand)',
    startRightBadge: 'เริ่มการกายภาพ: ให้ยก มือขวา (Right Hand)',
    startLeftDesc: 'กรุณาชู มือซ้าย ค้างไว้หน้ากล้องด้านล่างเพื่อเข้าสู่กายภาพอัตโนมัติ',
    startRightDesc: 'กรุณาชู มือขวา ค้างไว้หน้ากล้องด้านล่างเพื่อเข้าสู่กายภาพอัตโนมัติ',
    reshuffleBtn: 'สุ่มใหม่',
    holdSecTag: (sec) => `ค้าง ${sec} วินาที`,
    setsRepsTag: (sets, reps) => `${sets} เซต × ${reps} ครั้ง`,
    doneTag: 'ทำครบแล้ว',
    finalStepBanner:
      'ขั้นตอนสุดท้าย: มินิเกมฝึกสมอง (จะเปิดอัตโนมัติหลังจากทำท่ากายภาพบำบัดครบทุกท่าแล้ว)',
    step1Badge: 'ขั้นตอนที่ 1/2: ฝึกท่ากายภาพบำบัดตามกำหนด',
    backToOverviewBtn: '← กลับหน้ารายการกายภาพวันนี้',
    skipToMinigameBtn: 'ข้ามไปมินิเกม (ขั้นตอนสุดท้าย) →',
    minigameHeaderBadge: 'AI Kiosk Training • ขั้นตอนสุดท้าย (มินิเกม)',
    backToExercisesBtn: '← กลับหน้าท่ากายภาพบำบัด',
    viewSummaryBtn: '← ดูสรุปผลการกายภาพวันนี้',
    minigameBanner:
      'ยอดเยี่ยมมาก! คุณทำท่ากายภาพบำบัดครบตามกำหนดแล้ว — ขั้นตอนสุดท้าย: มินิเกมฝึกสมองและการ์ดกายภาพ',
  },
  en: {
    backToLogin: '← Back to Face Scan (Kiosk Login)',
    replayVoiceBtn: 'Voice',
    patientLabel: 'Patient:',
    smartRehabUiBtn: 'Biomechanics Telemetry (Smart Rehab UI)',
    telemetryModeLabel: 'Biomechanics Physical Therapy Mode',
    completedHeaderBadge: 'Completed Round • Session Finished',
    completedDailyLimitBadge: (date) =>
      `Multiple sessions per day supported • Date: ${date}`,
    completedHeading: (name) => `Physical therapy round completed ( ${name} )`,
    completedDescPart1: 'Your results for this round are saved.',
    completedDescLimit: 'You can add another course or start another round today',
    completedDescPart2: 'without waiting until tomorrow.',
    completedNextAppt: (date) =>
      date
        ? `Please return on your next scheduled appointment (${date})`
        : 'Please return on your next scheduled appointment',
    doneTodayTag: 'Completed Today',
    restHeaderBadge: 'Rest Day • Recovery Day',
    scheduleCheckBadge: (date) => `Checked Today's Schedule (${date})`,
    restHeading: (name) => `Today is your rest day ( ${name} )`,
    restDesc: (date) =>
      `Schedule verified: there are no physical therapy sessions scheduled for today (${date}).`,
    nextApptLabel: (date) => `Next Appointment: ${date || '-'}`,
    restPracticeBtn: 'Light Self-Practice Review (Optional)',
    scheduledHeaderBadge: 'Scheduled Today • Appointment Active',
    scheduledCountBadge: (date, count) =>
      `Today's Schedule (${date}) • ${count} Prescribed`,
    scheduledHeading: (name) => `Your Physical Therapy Program Today ( ${name} )`,
    scheduledSub: (hn, date) => `HN: ${hn} • Physical Therapy Plan for ${date}`,
    startLeftBadge: 'Start Rehab: Raise LEFT HAND',
    startRightBadge: 'Start Rehab: Raise RIGHT HAND',
    startLeftDesc: 'Hold your LEFT HAND up in front of the camera below to start automatically.',
    startRightDesc: 'Hold your RIGHT HAND up in front of the camera below to start automatically.',
    reshuffleBtn: 'Reshuffle',
    holdSecTag: (sec) => `Hold ${sec}s`,
    setsRepsTag: (sets, reps) => `${sets} sets × ${reps} reps`,
    doneTag: 'Completed',
    finalStepBanner:
      'Final Step: Cognitive Memory Mini-Game (opens automatically after completing all exercises)',
    step1Badge: 'Step 1/2: Prescribed Physical Therapy',
    backToOverviewBtn: "← Back to Today's Program",
    skipToMinigameBtn: 'Skip to Mini-Game (Final Step) →',
    minigameHeaderBadge: 'AI Kiosk Training • Final Step (Mini-Game)',
    backToExercisesBtn: '← Back to Exercises',
    viewSummaryBtn: "← View Today's Summary",
    minigameBanner:
      'Great job! All prescribed exercises are complete — Final step: Cognitive Rehab Card Mini-Game.',
  },
  cn: {
    backToLogin: '← 返回人脸识别首页 (Kiosk Login)',
    replayVoiceBtn: '语音播报',
    patientLabel: '患者:',
    smartRehabUiBtn: '生物力学分析界面 (Smart Rehab UI)',
    telemetryModeLabel: '生物力学康复训练模式',
    completedHeaderBadge: '本轮已完成 • 康复训练已保存',
    completedDailyLimitBadge: (date) => `支持同日多次训练与追加课程 • 日期: ${date}`,
    completedHeading: (name) => `本轮物理康复训练已完成 ( ${name} )`,
    completedDescPart1: '您本轮的康复训练记录已保存完毕，',
    completedDescLimit: '今日可随时追加新课程或继续下一轮训练',
    completedDescPart2: '，无需等到明天。',
    completedNextAppt: (date) =>
      date ? `请于下次预约日再来继续训练 (${date})` : '请于下次预约日再来继续训练',
    doneTodayTag: '今日已完成',
    restHeaderBadge: '休息日 • 肌肉恢复日',
    scheduleCheckBadge: (date) => `已核对今日预约安排 (${date})`,
    restHeading: (name) => `今天是您的休息日 ( ${name} )`,
    restDesc: (date) => `系统已核对预约表：今日 (${date}) 暂无物理康复训练安排。`,
    nextApptLabel: (date) => `下次预约: ${date || '-'}`,
    restPracticeBtn: '自主轻量复习训练（非强制）',
    scheduledHeaderBadge: '今日预约 • 有康复训练安排',
    scheduledCountBadge: (date, count) => `核对今日日程 (${date}) • 共 ${count} 项训练`,
    scheduledHeading: (name) => `您今日的物理康复训练计划 ( ${name} )`,
    scheduledSub: (hn, date) => `病历号 HN: ${hn} • ${date} 康复训练计划`,
    startLeftBadge: '开始训练：请举起 左手 (Left Hand)',
    startRightBadge: '开始训练：请举起 右手 (Right Hand)',
    startLeftDesc: '请在下方镜头前举起左手并保持，以自动开始康复训练。',
    startRightDesc: '请在下方镜头前举起右手并保持，以自动开始康复训练。',
    reshuffleBtn: '重新随机',
    holdSecTag: (sec) => `保持 ${sec} 秒`,
    setsRepsTag: (sets, reps) => `${sets} 组 × ${reps} 次`,
    doneTag: '已完成',
    finalStepBanner: '最后一步：认知记忆小游戏（完成全部康复动作后将自动开启）',
    step1Badge: '步骤 1/2：按处方进行物理康复训练',
    backToOverviewBtn: '← 返回今日康复计划',
    skipToMinigameBtn: '跳至小游戏（最后一步）→',
    minigameHeaderBadge: 'AI Kiosk 训练 • 最后一步（小游戏）',
    backToExercisesBtn: '← 返回康复动作训练',
    viewSummaryBtn: '← 查看今日康复总结',
    minigameBanner: '太棒了！您已完成所有规定康复动作 — 最后一步：认知康复卡片小游戏',
  },
};

export function getRetestPostureButtonLabel(lang: ClinicalLang): string {
  return lang === 'th'
    ? 'ทดสอบท่าทางกายภาพอีกครั้ง'
    : lang === 'cn'
      ? '再次测试康复动作'
      : 'Retest Rehab Posture';
}

export function shouldShowCompletedTodayScreen(params: {
  hasCompletedRehabToday: boolean;
  bypassDailyLimit: boolean;
  trainingStage: 'overview' | 'rehab_exercises' | 'minigame';
}): boolean {
  return params.hasCompletedRehabToday && !params.bypassDailyLimit && params.trainingStage === 'overview';
}

export function App() {
  const { lang, setLang } = useClinicalI18n();
  const kc = KIOSK_TRAINING_COPY[lang];

  const overviewAudioRef = useRef<HTMLAudioElement | null>(null);
  const overviewSpeakSeqRef = useRef(0);
  const overviewWebSpeechTimerRef = useRef<number | null>(null);
  const overviewEntryTimerRef = useRef<number | null>(null);
  const lastSpokenOverviewKeyRef = useRef<string | null>(null);
  const overviewPendingAudioRef = useRef<{ text: string; lang: ClinicalLang } | null>(null);

  const stopKioskOverviewSpeech = useCallback(() => {
    overviewSpeakSeqRef.current += 1;
    overviewPendingAudioRef.current = null;
    if (typeof window !== 'undefined') {
      if (overviewEntryTimerRef.current !== null) {
        window.clearTimeout(overviewEntryTimerRef.current);
        overviewEntryTimerRef.current = null;
      }
      if (overviewWebSpeechTimerRef.current !== null) {
        window.clearTimeout(overviewWebSpeechTimerRef.current);
        overviewWebSpeechTimerRef.current = null;
      }
      if ('speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // Ignore synthesis cancel errors
        }
      }
    }
    const audio = overviewAudioRef.current;
    if (audio) {
      try {
        audio.onplay = null;
        audio.onended = null;
        audio.onerror = null;
        audio.pause();
        audio.currentTime = 0;
      } catch {
        // Ignore audio cleanup errors
      }
    }
  }, []);

  const speakWithWebSpeechFallback = useCallback(
    (text: string, targetLang: ClinicalLang, seq: number) => {
      if (typeof window === 'undefined' || overviewSpeakSeqRef.current !== seq) return;
      if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') return;
      const opt = KIOSK_LANG_PILLS.find((p) => p.code === targetLang) ?? KIOSK_LANG_PILLS[0];
      try {
        const synth = window.speechSynthesis;
        const wasBusy = synth.speaking || synth.pending;
        if (wasBusy) {
          synth.cancel();
        }
        const startUtterance = () => {
          if (overviewSpeakSeqRef.current !== seq) return;
          const voices = synth.getVoices();
          const matchedVoice = pickSpeechVoice(voices, opt.bcp47);
          const utterance = new SpeechSynthesisUtterance(text);
          utterance.lang = matchedVoice?.lang || opt.bcp47;
          if (matchedVoice) utterance.voice = matchedVoice;
          utterance.rate = targetLang === 'th' ? 0.96 : targetLang === 'cn' ? 0.98 : 1.0;
          synth.speak(utterance);
        };
        if (wasBusy) {
          overviewWebSpeechTimerRef.current = window.setTimeout(() => {
            overviewWebSpeechTimerRef.current = null;
            startUtterance();
          }, 60);
        } else {
          startUtterance();
        }
      } catch {
        // Ignore browser speech restriction
      }
    },
    [],
  );

  useEffect(() => {
    return subscribeKioskVoiceMuted((muted) => {
      if (muted) {
        stopKioskOverviewSpeech();
      }
    });
  }, [stopKioskOverviewSpeech]);

  const speakKioskOverview = useCallback(
    (spokenText: string, targetLang: ClinicalLang) => {
      const clean = spokenText.trim();
      if (!clean || typeof window === 'undefined' || readStoredKioskVoiceMuted()) return;
      stopKioskOverviewSpeech();
      const seq = overviewSpeakSeqRef.current;
      lastSpokenOverviewKeyRef.current = `${targetLang}:${clean}`;
      const opt = KIOSK_LANG_PILLS.find((p) => p.code === targetLang) ?? KIOSK_LANG_PILLS[0];

      if (typeof Audio !== 'undefined') {
        try {
          let audio = overviewAudioRef.current;
          if (!audio) {
            audio = new Audio();
            audio.preload = 'auto';
            overviewAudioRef.current = audio;
          }
          let fallbackTriggered = false;
          const triggerFallbackOnce = () => {
            if (fallbackTriggered || overviewSpeakSeqRef.current !== seq) return;
            fallbackTriggered = true;
            speakWithWebSpeechFallback(clean, targetLang, seq);
          };
          audio.playbackRate = targetLang === 'th' ? 1.0 : targetLang === 'cn' ? 0.98 : 1.0;
          audio.onplay = () => {
            if (overviewSpeakSeqRef.current === seq) {
              overviewPendingAudioRef.current = null;
            }
          };
          audio.onerror = triggerFallbackOnce;
          audio.src = buildTtsProxyUrl(clean, opt.ttsLang);
          const playPromise = audio.play();
          if (playPromise && typeof playPromise.catch === 'function') {
            playPromise.catch((err: unknown) => {
              if (overviewSpeakSeqRef.current !== seq) return;
              const errName =
                err && typeof err === 'object' && 'name' in err
                  ? String((err as { name: string }).name)
                  : '';
              if (errName === 'AbortError') return;
              if (errName === 'NotAllowedError') {
                overviewPendingAudioRef.current = { text: clean, lang: targetLang };
              }
              triggerFallbackOnce();
            });
          }
          return;
        } catch {
          // Fall through to Web Speech API
        }
      }
      speakWithWebSpeechFallback(clean, targetLang, seq);
    },
    [stopKioskOverviewSpeech, speakWithWebSpeechFallback],
  );

  const handleSelectKioskLang = (nextLang: ClinicalLang, spokenText?: string) => {
    setLang(nextLang);
    writeStoredKioskVoiceLang(nextLang === 'cn' ? 'zh' : nextLang);
    if (spokenText) {
      speakKioskOverview(spokenText, nextLang);
    }
  };

  const renderKioskLangSwitcher = (spokenTextForLang?: (next: ClinicalLang) => string) => (
    <div className="inline-flex items-center gap-1.5 rounded-2xl border-2 border-white/35 bg-white/15 p-1">
      {KIOSK_LANG_PILLS.map((pill) => {
        const active = lang === pill.code;
        return (
          <button
            key={pill.code}
            type="button"
            onClick={() => handleSelectKioskLang(pill.code, spokenTextForLang?.(pill.code))}
            className={`rounded-xl px-3.5 py-1.5 text-sm sm:text-base font-black transition cursor-pointer ${
              active ? 'bg-white text-[#0F4C81] shadow-sm' : 'text-white/95 hover:bg-white/20'
            }`}
          >
            {pill.label}
          </button>
        );
      })}
      {spokenTextForLang && (
        <button
          type="button"
          onClick={() => speakKioskOverview(spokenTextForLang(lang), lang)}
          title={kc.replayVoiceBtn}
          aria-label={kc.replayVoiceBtn}
          className="inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-sm sm:text-base font-black text-white hover:bg-white/25 cursor-pointer"
        >
          <Volume2 className="h-5 w-5" />
          <span className="hidden sm:inline">{kc.replayVoiceBtn}</span>
        </button>
      )}
    </div>
  );
  const [route, setRoute] = useState<AppRoute>(() =>
    typeof window !== 'undefined' ? resolveRoute(window.location.pathname) : '/',
  );
  const [kioskMode, setKioskMode] = useState<KioskViewMode>('standby');
  const [isPoseTestMode, setIsPoseTestMode] = useState(false);
  const [poseTestInitialExerciseCode, setPoseTestInitialExerciseCode] = useState<string | null>(null);
  const [poseTestReturnRoute, setPoseTestReturnRoute] = useState<'/admin' | '/pt'>('/admin');
  const [staffModalIntent, setStaffModalIntent] = useState<StaffAuthIntent | null>(null);
  const [pendingAutoOpenEnroll, setPendingAutoOpenEnroll] = useState(false);
  const [authenticatedPatient, setAuthenticatedPatient] = useState<KioskLoginSuccessPayload | null>(null);
  const [allowRestDayPractice, setAllowRestDayPractice] = useState(false);
  const [bypassDailyLimit, setBypassDailyLimit] = useState(false);
  const [trainingStage, setTrainingStage] = useState<'overview' | 'rehab_exercises' | 'minigame'>('overview');
  const [randomHandSide, setRandomHandSide] = useState<HandChallengeSide>(() => pickRandomHandSide());
  const [completedTodaySession, setCompletedTodaySession] = useState(false);
  const [completedTodayExerciseIds, setCompletedTodayExerciseIds] = useState<string[]>([]);
  const [liveKioskSessions, setLiveKioskSessions] = useState<RehabSessionRecord[]>([]);
  const [showPatientSummaryModal, setShowPatientSummaryModal] = useState(false);

  const rehabPatientProp = useMemo(() => {
    if (!authenticatedPatient) return undefined;
    const p = authenticatedPatient.patient;
    return {
      id: p.id,
      hn: p.hn,
      name: p.fullName,
      max_safe_rom_deg: p.maxSafeRomDeg,
      affected_side: p.affectedSide,
      care_group: p.careGroup,
      motor_assessment_score: p.motorAssessmentScore,
      universalHealthLinkCode: p.universalHealthLinkCode,
    };
  }, [authenticatedPatient]);

  useEffect(() => {
    setAllowRestDayPractice(false);
    setBypassDailyLimit(false);
    setTrainingStage('overview');
    setRandomHandSide(pickRandomHandSide());
    setCompletedTodaySession(false);
    setCompletedTodayExerciseIds([]);
    setLiveKioskSessions(authenticatedPatient?.recentSessions ?? []);
    setShowPatientSummaryModal(false);
  }, [authenticatedPatient?.patient.id]);

  const { kioskUnifiedProgress, kioskPatientSummaryReport } = useMemo(() => {
    if (!authenticatedPatient) {
      return { kioskUnifiedProgress: null, kioskPatientSummaryReport: null };
    }
    const pat = authenticatedPatient.patient;
    const derivedAssessments: PatientClinicalAssessmentRecord[] = [];
    for (const s of liveKioskSessions) {
      if (s.patientId !== pat.id) continue;
      const converted = convertRehabSessionToAssessment(s, pat);
      if (converted) derivedAssessments.push(converted);
    }
    const longitudinalSummary = computeLongitudinalProgressSummary(derivedAssessments, 'ALL');
    const unified = buildUnifiedRehabMinigameSummary({
      patientId: pat.id,
      longitudinalSummary,
      sessions: liveKioskSessions,
    });
    const report = buildPatientProgressSummaryReport({
      patientName: pat.fullName,
      patientHn: pat.hn,
      unifiedSummary: unified,
      assessments: derivedAssessments,
    });
    return { kioskUnifiedProgress: unified, kioskPatientSummaryReport: report };
  }, [authenticatedPatient, liveKioskSessions]);

  const overviewScheduleState = useMemo(() => {
    if (route !== '/' || !authenticatedPatient) {
      return null;
    }
    const todaySchedule = resolveTodayPatientSchedule({
      rehabSchedules: authenticatedPatient.rehabSchedules,
      rehabSessions: liveKioskSessions,
      todayRoutine: authenticatedPatient.todayRoutine,
      nextAppointmentDate: authenticatedPatient.patient.nextAppointmentDate,
      fallbackNextAppointmentDate: authenticatedPatient.patient.nextAppointmentDate,
      serverTodayExercises: authenticatedPatient.todayExercises,
      completedTodayOverride: Boolean(
        !bypassDailyLimit && (completedTodaySession || authenticatedPatient.completedToday),
      ),
    });
    const hasAppointmentToday =
      authenticatedPatient.hasAppointmentToday ?? todaySchedule.hasAppointmentToday;
    const allTodayExercises =
      todaySchedule.todayExercises.length > 0
        ? todaySchedule.todayExercises
        : (authenticatedPatient.todayExercises ?? []);
    const pendingActiveTodayExercises = allTodayExercises.filter((ex) => ex.status !== 'COMPLETED');
    const hasPendingActiveToday = pendingActiveTodayExercises.length > 0;
    // When a brand-new course/round is added on the same day, focus Kiosk on the pending ACTIVE exercises
    const todayExercises = hasPendingActiveToday ? pendingActiveTodayExercises : allTodayExercises;
    const prescribedFromSchedules = resolvePrescribedExercisesFromSchedules(
      authenticatedPatient.rehabSchedules,
    );
    const effectiveKioskExercises =
      todayExercises.length > 0 ? todayExercises : prescribedFromSchedules;
    const hasCompletedRehabToday = hasPendingActiveToday
      ? false
      : Boolean(
          !bypassDailyLimit &&
            (completedTodaySession ||
              authenticatedPatient.completedToday ||
              todaySchedule.completedToday ||
              isPatientCompletedTodayInStorage(authenticatedPatient.patient.id, todaySchedule.todayIso) ||
              isPatientCompletedTodayInStorage(authenticatedPatient.patient.hn, todaySchedule.todayIso)),
        );
    return {
      todaySchedule,
      hasAppointmentToday,
      todayExercises,
      effectiveKioskExercises,
      hasCompletedRehabToday,
    };
  }, [route, authenticatedPatient, liveKioskSessions, completedTodaySession, bypassDailyLimit]);

  const activeOverviewStatus: KioskOverviewStatus | null =
    overviewScheduleState && trainingStage === 'overview'
      ? overviewScheduleState.hasCompletedRehabToday && !bypassDailyLimit
        ? 'completed_today'
        : !overviewScheduleState.hasAppointmentToday && !allowRestDayPractice && !bypassDailyLimit
          ? 'rest_day'
          : 'scheduled_today'
      : null;

  const activeOverviewNarration =
    activeOverviewStatus && authenticatedPatient
      ? getKioskOverviewVoiceNarration(lang, {
          status: activeOverviewStatus,
          fullName: authenticatedPatient.patient.fullName,
          handSide: randomHandSide,
        })
      : '';

  const isOverviewVisible = Boolean(activeOverviewNarration);

  useEffect(() => {
    if (!isOverviewVisible) {
      lastSpokenOverviewKeyRef.current = null;
      stopKioskOverviewSpeech();
    }
  }, [isOverviewVisible, stopKioskOverviewSpeech]);

  useEffect(() => {
    return () => {
      stopKioskOverviewSpeech();
    };
  }, [stopKioskOverviewSpeech]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const unlockOverviewAudio = () => {
      const pending = overviewPendingAudioRef.current;
      if (pending) {
        overviewPendingAudioRef.current = null;
        speakKioskOverview(pending.text, pending.lang);
      }
    };
    window.addEventListener('pointerdown', unlockOverviewAudio, { passive: true });
    window.addEventListener('keydown', unlockOverviewAudio, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlockOverviewAudio);
      window.removeEventListener('keydown', unlockOverviewAudio);
    };
  }, [speakKioskOverview]);

  useEffect(() => {
    if (!activeOverviewNarration || typeof window === 'undefined') {
      return;
    }
    const key = `${lang}:${activeOverviewNarration}`;
    if (lastSpokenOverviewKeyRef.current === key) {
      return;
    }
    if (overviewEntryTimerRef.current !== null) {
      window.clearTimeout(overviewEntryTimerRef.current);
    }
    overviewEntryTimerRef.current = window.setTimeout(() => {
      overviewEntryTimerRef.current = null;
      if (lastSpokenOverviewKeyRef.current !== key) {
        speakKioskOverview(activeOverviewNarration, lang);
      }
    }, 140);
    return () => {
      if (overviewEntryTimerRef.current !== null) {
        window.clearTimeout(overviewEntryTimerRef.current);
        overviewEntryTimerRef.current = null;
      }
    };
  }, [activeOverviewNarration, lang, speakKioskOverview]);

  const apiClient = useMemo(
    () =>
      new DrTechCaresApiClient({
        supabaseUrl: import.meta.env.VITE_SUPABASE_URL,
        supabaseAnonKey: import.meta.env.VITE_SUPABASE_ANON_KEY,
      }),
    [],
  );

  const [currentUser, setCurrentUser] = useState<UserAccount | null>(() => apiClient.getStoredUser());
  const [authChecked, setAuthChecked] = useState(false);
  const [kioskEnrollModalOpen, setKioskEnrollModalOpen] = useState(false);
  const [recentlyEnrolledPatient, setRecentlyEnrolledPatient] = useState<PatientRecord | null>(null);
  const [kioskPtList, setKioskPtList] = useState<UserAccount[]>([]);
  const [kioskExercises, setKioskExercises] = useState<ManagedExerciseRecord[]>([]);
  const [kioskModpacks, setKioskModpacks] = useState<ModpackRecord[]>([]);

  useEffect(() => {
    if ((!kioskEnrollModalOpen || !currentUser) && !isPoseTestMode) return;
    let cancelled = false;
    if (isPoseTestMode && (!kioskEnrollModalOpen || !currentUser)) {
      void apiClient
        .listExercises()
        .then((exercisesList) => {
          if (!cancelled) setKioskExercises(exercisesList);
        })
        .catch(() => {});
      return () => {
        cancelled = true;
      };
    }
    void Promise.all([
      apiClient.listUsers().catch(() => [] as UserAccount[]),
      apiClient.listExercises().catch(() => [] as ManagedExerciseRecord[]),
      apiClient.listModpacks().catch(() => [] as ModpackRecord[]),
    ]).then(([usersList, exercisesList, modpacksList]) => {
      if (cancelled) return;
      const activePts = usersList.filter((u) => u.role === 'pt' && u.active);
      const fallbackPts = usersList.filter((u) => u.role === 'pt');
      setKioskPtList(
        activePts.length > 0
          ? activePts
          : fallbackPts.length > 0
            ? fallbackPts
            : currentUser && currentUser.role === 'pt'
              ? [currentUser]
              : [],
      );
      setKioskExercises(exercisesList);
      setKioskModpacks(modpacksList);
    });
    return () => {
      cancelled = true;
    };
  }, [kioskEnrollModalOpen, isPoseTestMode, currentUser, apiClient]);

  const navigate = (next: AppRoute) => {
    setRoute(next);
    if (typeof window !== 'undefined' && window.location.pathname !== next) {
      window.history.pushState({}, '', next);
    }
  };

  useEffect(() => {
    const onPop = () => setRoute(resolveRoute(window.location.pathname));
    const onAuthExpired = () => {
      setCurrentUser(null);
      setAuthChecked(true);
    };
    window.addEventListener('popstate', onPop);
    window.addEventListener('drtech:auth-expired', onAuthExpired);
    return () => {
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('drtech:auth-expired', onAuthExpired);
    };
  }, []);

  useEffect(() => {
    void initRustTurboRuntime();
    if (route === '/') {
      setAuthChecked(true);
      // Defer heavy WebGL/MediaPipe neural shader warmup until after initial paint settles
      // so Standby screen renders & responds in <100ms instead of blocking the UI thread.
      let idleHandle: number | null = null;
      let timerHandle: number | null = null;
      const triggerWarmup = () => {
        void preloadKioskBiometricPipeline(apiClient);
      };
      if (typeof window !== 'undefined') {
        const ric = (
          window as unknown as {
            requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
          }
        ).requestIdleCallback;
        if (typeof ric === 'function') {
          idleHandle = ric(triggerWarmup, { timeout: 1200 });
        } else {
          timerHandle = window.setTimeout(triggerWarmup, 700);
        }
      }
      // Lightweight Worker + Supabase keep-alive during Standby/Kiosk idle (never opens camera!)
      const keepAliveId =
        typeof window !== 'undefined'
          ? window.setInterval(() => {
              if (typeof document !== 'undefined' && document.hidden) return;
              if (typeof apiClient.checkHealth === 'function') {
                void apiClient.checkHealth().catch(() => {});
              }
            }, 45_000)
          : null;
      return () => {
        if (idleHandle !== null && typeof window !== 'undefined') {
          const cic = (window as unknown as { cancelIdleCallback?: (id: number) => void })
            .cancelIdleCallback;
          cic?.(idleHandle);
        }
        if (timerHandle !== null) {
          window.clearTimeout(timerHandle);
        }
        if (keepAliveId !== null) {
          window.clearInterval(keepAliveId);
        }
      };
    }
    let cancelled = false;
    apiClient.getMe({ forceRefresh: true }).then((u) => {
      if (!cancelled) {
        setCurrentUser(u);
        setAuthChecked(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [route, apiClient]);

  useEffect(() => {
    if (route === '/' && (authenticatedPatient || isPoseTestMode)) {
      void preloadRehabPosePipeline();
    }
  }, [route, authenticatedPatient, isPoseTestMode]);

  const prescribedOptions = useMemo(
    () =>
      overviewScheduleState
        ? mapTodayExercisesToPrescriptions(overviewScheduleState.effectiveKioskExercises)
        : mapTodayExercisesToPrescriptions([]),
    [overviewScheduleState],
  );

  const poseTestPrescriptions = useMemo(
    () => buildAll15ClinicalExercisePrescriptions(kioskExercises),
    [kioskExercises],
  );

  // Locked Kiosk Mode (/) — Exact Kiosk Biometric Login UI by default, transitioning into Rehab / Classic Kiosk
  if (route === '/') {

    const markDailyRehabDone = () => {
      if (!authenticatedPatient || !overviewScheduleState) return;
      const { todaySchedule } = overviewScheduleState;
      markPatientCompletedTodayInStorage(
        [authenticatedPatient.patient.id, authenticatedPatient.patient.hn],
        todaySchedule.todayIso,
      );
      setBypassDailyLimit(false);
      setCompletedTodaySession(true);
      setAuthenticatedPatient((prev) => {
        if (!prev) return prev;
        const updatedSchedules = (prev.rehabSchedules ?? []).map((item) =>
          item.scheduledDate === todaySchedule.todayIso
            ? { ...item, status: 'COMPLETED' as const }
            : item,
        );
        const nextAppt = resolveNextAppointmentDate({
          rehabSchedules: updatedSchedules,
          fallbackNextAppointmentDate: prev.patient.nextAppointmentDate,
          todayIso: todaySchedule.todayIso,
          completedToday: true,
          afterTodayOnly: true,
        });
        return {
          ...prev,
          completedToday: true,
          patient: {
            ...prev.patient,
            nextAppointmentDate: nextAppt,
          },
          rehabSchedules: updatedSchedules,
          todayExercises: (prev.todayExercises ?? []).map((ex) => ({
            ...ex,
            status: 'COMPLETED' as const,
          })),
        };
      });
    };

    const handleExitToLogin = () => {
      setIsPoseTestMode(false);
      setPoseTestInitialExerciseCode(null);
      setAllowRestDayPractice(false);
      setBypassDailyLimit(false);
      setTrainingStage('overview');
      setCompletedTodaySession(false);
      setCompletedTodayExerciseIds([]);
      setAuthenticatedPatient(null);
      setKioskMode('login');
    };

    const handleRetestPosture = () => {
      if (!authenticatedPatient || !overviewScheduleState) return;
      stopKioskOverviewSpeech();
      setBypassDailyLimit(true);
      setAllowRestDayPractice(true);
      setCompletedTodaySession(false);
      setCompletedTodayExerciseIds([]);
      clearPatientCompletedTodayInStorage(
        [authenticatedPatient.patient.id, authenticatedPatient.patient.hn],
        overviewScheduleState.todaySchedule.todayIso,
      );
      setAuthenticatedPatient((prev) =>
        prev
          ? {
              ...prev,
              completedToday: false,
            }
          : prev,
      );
      setTrainingStage('rehab_exercises');
    };

    const handleExerciseCompleted = async (
      ex: ExercisePrescriptionOption,
      metrics?: {
        peakRomDeg?: number;
        completedReps?: number;
        sourceSessionId?: string;
      },
    ) => {
      if (!authenticatedPatient || !overviewScheduleState) return;
      const nextIds = completedTodayExerciseIds.includes(ex.exercise_id)
        ? completedTodayExerciseIds
        : [...completedTodayExerciseIds, ex.exercise_id];
      setCompletedTodayExerciseIds(nextIds);
      const allDoneNow =
        prescribedOptions.length <= 1 || nextIds.length >= prescribedOptions.length;
      if (allDoneNow) {
        markDailyRehabDone();
      }
      const peakRom =
        metrics?.peakRomDeg && metrics.peakRomDeg > 0
          ? Number(metrics.peakRomDeg.toFixed(1))
          : ex.target_rom_deg;
      const completedReps =
        typeof metrics?.completedReps === 'number' && metrics.completedReps > 0
          ? metrics.completedReps
          : ex.target_reps;
      try {
        const savedSession = await apiClient.recordRehabSession({
          patientId: authenticatedPatient.patient.id,
          activityType: 'physio_exercise',
          exerciseId: ex.catalog_exercise_id ?? ex.exercise_id,
          exerciseName: ex.name_th,
          bodySide:
            ex.prescribed_side === 'LEFT'
              ? 'LEFT'
              : ex.prescribed_side === 'RIGHT'
                ? 'RIGHT'
                : 'BOTH',
          completedSets: ex.target_sets ?? 1,
          completedReps,
          accuracyPercent: 100,
          maxRomDeg: peakRom,
          targetReps: ex.target_reps,
          targetRomDeg: ex.target_rom_deg,
          sourceSessionId: metrics?.sourceSessionId,
          painStopTriggered: false,
          aiFeedback: `Completed prescribed ${ex.name_th} (${completedReps} reps)`,
          kinematicsReplay: [],
          scheduledDate: overviewScheduleState.todaySchedule.todayIso,
          markDailyCompleted: allDoneNow,
        });
        if (savedSession?.id) {
          setLiveKioskSessions((prev) => [
            savedSession,
            ...prev.filter((item) => item.id !== savedSession.id),
          ]);
        }
      } catch {
        // Keep Kiosk flow responsive even if offline
        const localFallback: RehabSessionRecord = {
          id: `local-physio-${Date.now()}`,
          patientId: authenticatedPatient.patient.id,
          activityType: 'physio_exercise',
          exerciseId: ex.catalog_exercise_id ?? ex.exercise_id,
          exerciseName: ex.name_th,
          bodySide:
            ex.prescribed_side === 'LEFT'
              ? 'LEFT'
              : ex.prescribed_side === 'RIGHT'
                ? 'RIGHT'
                : 'BOTH',
          completedSets: ex.target_sets ?? 1,
          completedReps,
          accuracyPercent: 100,
          maxRomDeg: peakRom,
          painStopTriggered: false,
          aiFeedback: `Completed prescribed ${ex.name_th} (${completedReps} reps)`,
          kinematicsReplay: [],
          createdAt: new Date().toISOString(),
        };
        setLiveKioskSessions((prev) => [localFallback, ...prev]);
      }
    };

    if (isPoseTestMode) {
      return (
        <div
          key="kiosk-pose-test"
          className="animate-view-enter h-[100dvh] max-h-[100dvh] w-full overflow-hidden bg-gradient-to-br from-[#EAF8F5] via-[#EFF6FF] to-[#F8FAFC] flex flex-col"
        >
          <SmartRehabKioskUI
            isPoseTestMode
            initialExerciseCode={poseTestInitialExerciseCode}
            patient={POSE_TEST_PATIENT}
            ownerBiometrics={null}
            prescribedExercises={poseTestPrescriptions}
            isStaffAuthorized
            onBackToAdminPortal={() => {
              setIsPoseTestMode(false);
              setPoseTestInitialExerciseCode(null);
              setKioskMode('login');
              navigate(poseTestReturnRoute);
            }}
            onOpenStaffPortal={() => {
              setIsPoseTestMode(false);
              navigate(poseTestReturnRoute);
            }}
            onOpenLegacyKiosk={() => setKioskMode('classic')}
          />
        </div>
      );
    }

    if (kioskMode === 'classic') {
      return (
        <div
          key="kiosk-classic"
          className="animate-view-enter min-h-screen bg-gradient-to-br from-[#EAF8F5] via-[#EFF6FF] to-[#F8FAFC] p-4"
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleExitToLogin}
              className="rounded-xl border border-emerald-300 bg-white px-4 py-1.5 text-xs font-bold text-[#0F4C81] shadow-xs hover:bg-emerald-50 cursor-pointer"
            >
              {kc.backToLogin}
            </button>
            <button
              type="button"
              onClick={() => setKioskMode('rehab')}
              className="rounded-xl border border-sky-300 bg-white px-4 py-1.5 text-xs font-bold text-[#0284C7] shadow-xs hover:bg-sky-50 cursor-pointer"
            >
              {kc.smartRehabUiBtn}
            </button>
          </div>
          <KioskPortalApp apiClient={apiClient} />
        </div>
      );
    }

    if (kioskMode === 'training' && authenticatedPatient && overviewScheduleState) {
      const { todaySchedule, hasAppointmentToday, todayExercises, hasCompletedRehabToday } =
        overviewScheduleState;

      const saveTrainingSession = async (summary: PhysicalCardGameSummary) => {
        markDailyRehabDone();
        const accuracy = Math.round((summary.correct / Math.max(1, summary.total)) * 100);
        try {
          const savedSession = await apiClient.recordRehabSession({
            patientId: authenticatedPatient.patient.id,
            activityType: 'minigame',
            exerciseId: 'cognitive-card-game',
            exerciseName: 'มินิเกมฝึกสมอง (การ์ดกายภาพ)',
            completedSets: 1,
            completedReps: summary.total,
            accuracyPercent: accuracy,
            maxRomDeg: 0,
            painStopTriggered: false,
            aiFeedback: `Cognitive Accuracy ${accuracy}% (${summary.correct}/${summary.total})`,
            kinematicsReplay: [],
            minigameScore: summary,
            scheduledDate: todaySchedule.todayIso,
            markDailyCompleted: true,
          });
          if (savedSession?.id) {
            setLiveKioskSessions((prev) => [
              savedSession,
              ...prev.filter((item) => item.id !== savedSession.id),
            ]);
          }
        } catch {
          // Allow patient summary screen to remain responsive even if offline
          const localMg: RehabSessionRecord = {
            id: `local-mg-${Date.now()}`,
            patientId: authenticatedPatient.patient.id,
            activityType: 'minigame',
            exerciseId: 'cognitive-card-game',
            exerciseName: 'มินิเกมฝึกสมอง (การ์ดกายภาพ)',
            completedSets: 1,
            completedReps: summary.total,
            accuracyPercent: accuracy,
            maxRomDeg: 0,
            painStopTriggered: false,
            aiFeedback: `Cognitive Accuracy ${accuracy}% (${summary.correct}/${summary.total})`,
            kinematicsReplay: [],
            minigameScore: summary,
            createdAt: new Date().toISOString(),
          };
          setLiveKioskSessions((prev) => [localMg, ...prev]);
        }
      };

      if (
        shouldShowCompletedTodayScreen({
          hasCompletedRehabToday,
          bypassDailyLimit,
          trainingStage,
        })
      ) {
        return (
          <div
            key="kiosk-completed-today"
            className="animate-view-enter h-[100dvh] max-h-[100dvh] w-full overflow-hidden bg-gradient-to-br from-[#EAF8F5] via-[#EFF6FF] to-[#F8FAFC] flex flex-col"
          >
            <div className="shrink-0 bg-gradient-to-r from-[#0F4C81] via-[#0284C7] to-[#0D9488] px-4 sm:px-6 py-3 text-white flex flex-wrap items-center justify-between gap-3 text-base sm:text-lg shadow-sm border-b border-white/20">
              <div className="flex flex-wrap items-center gap-2.5 font-extrabold">
                <span className="px-3.5 py-1 rounded-full bg-emerald-400/25 border border-emerald-200/40 text-white text-sm sm:text-base">
                  {kc.completedHeaderBadge}
                </span>
                <span className="text-base sm:text-xl">
                  {kc.patientLabel} {authenticatedPatient.patient.fullName} (HN: {authenticatedPatient.patient.hn})
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                {renderKioskLangSwitcher((next) =>
                  getKioskOverviewVoiceNarration(next, {
                    status: 'completed_today',
                    fullName: authenticatedPatient.patient.fullName,
                  }),
                )}
                <button
                  type="button"
                  onClick={handleExitToLogin}
                  className="rounded-2xl border-2 border-white/35 bg-white/15 px-4 py-2 text-base sm:text-lg font-extrabold text-white hover:bg-white/25 cursor-pointer"
                >
                  {kc.backToLogin}
                </button>
              </div>
            </div>
            <div className="flex-1 min-h-0 flex items-center justify-center p-4 sm:p-6 md:p-8 overflow-hidden">
              <div className="relative w-[95vw] max-w-5xl max-h-full overflow-y-auto rounded-[40px] bg-white border-[4px] border-emerald-400 shadow-2xl p-7 sm:p-11 md:p-14 text-center animate-popup-spring">
                <GameCelebrationBurst triggerKey={`done-${todaySchedule.todayIso}`} variant="victory" />
                <div className="flex flex-col items-center justify-center gap-3 mb-5">
                  <DrTechCareMascot pose="celebrating" size="lg" className="scale-110 sm:scale-125" />
                  <GameStarRating earned={3} total={3} size="lg" />
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2.5 mb-4">
                  <span className="inline-block px-5 py-2 rounded-full bg-sky-50 border-2 border-sky-200 text-[#0F4C81] text-base sm:text-xl font-black">
                    {kc.completedDailyLimitBadge(todaySchedule.todayIso)}
                  </span>
                  <span className="game-badge-shimmer relative overflow-hidden inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-gradient-to-r from-amber-50 to-emerald-50 border-2 border-amber-300 text-amber-800 text-base sm:text-xl font-black">
                    ภารกิจสำเร็จครบถ้วน +{Math.max(100, todayExercises.length * 50)} XP
                  </span>
                </div>
                <h1 className="text-3xl sm:text-5xl md:text-6xl font-black text-[#0F4C81] leading-tight">
                  {kc.completedHeading(authenticatedPatient.patient.fullName)}
                </h1>
                <p className="text-xl sm:text-2xl md:text-3xl text-slate-700 mt-4 leading-relaxed font-bold">
                  {kc.completedDescPart1}{' '}
                  <span className="font-black text-[#0284C7]">{kc.completedDescLimit}</span>{' '}
                  {kc.completedDescPart2}
                  <br />
                  <span className="font-extrabold text-emerald-700 inline-block mt-2">
                    {kc.completedNextAppt(todaySchedule.nextAppointmentAfterToday)}
                  </span>
                </p>

                {kioskUnifiedProgress && kioskUnifiedProgress.overall.totalActivities > 0 && (
                  <div
                    data-testid="kiosk-completed-unified-summary"
                    className={`mt-6 rounded-3xl border-[3px] p-5 sm:p-6 text-left space-y-3 ${
                      kioskUnifiedProgress.overall.verdict.tone === 'emerald'
                        ? 'border-emerald-300 bg-emerald-50/85'
                        : kioskUnifiedProgress.overall.verdict.tone === 'amber'
                          ? 'border-amber-300 bg-amber-50/85'
                          : 'border-sky-300 bg-sky-50/85'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center rounded-full px-4 py-1 text-base sm:text-lg font-black text-white ${
                          kioskUnifiedProgress.overall.verdict.tone === 'emerald'
                            ? 'bg-emerald-600'
                            : kioskUnifiedProgress.overall.verdict.tone === 'amber'
                              ? 'bg-amber-600'
                              : 'bg-[#0F4C81]'
                        }`}
                      >
                        {kioskUnifiedProgress.overall.verdict.badgeTh}
                      </span>
                      {kioskUnifiedProgress.overall.combinedScorePct !== null && (
                        <span className="text-base sm:text-xl font-black text-slate-900">
                          คะแนนรวมซิงก์ {kioskUnifiedProgress.overall.combinedScorePct.toFixed(1)}%
                        </span>
                      )}
                    </div>
                    <p className="text-xl sm:text-2xl font-black text-slate-900">
                      {kioskUnifiedProgress.overall.verdict.headlineTh}
                    </p>
                    <p className="text-base sm:text-lg font-bold text-slate-700">
                      {kioskUnifiedProgress.overall.verdict.detailTh}
                    </p>
                    <p className="text-base sm:text-lg font-extrabold text-[#0F4C81]">
                      {kioskUnifiedProgress.overall.verdict.adviceTh}
                    </p>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 pt-1">
                      <div className="rounded-2xl bg-white/95 border-2 border-emerald-200 px-4 py-3 text-base sm:text-lg">
                        <div className="font-black text-[#0F4C81]">
                          กายภาพบำบัด ({kioskUnifiedProgress.rehab.verdict.badgeTh})
                        </div>
                        <div className="font-bold text-slate-800 mt-1">
                          {kioskUnifiedProgress.rehab.totalVisits > 0
                            ? `ระดับ ${kioskUnifiedProgress.rehab.latestScore0To6}/6 • ROM ${kioskUnifiedProgress.rehab.latestRomDeg?.toFixed(1)}° (${kioskUnifiedProgress.rehab.latestTargetPct?.toFixed(0)}%)`
                            : 'รอข้อมูลฝึกกายภาพ'}
                        </div>
                      </div>
                      <div className="rounded-2xl bg-white/95 border-2 border-indigo-200 px-4 py-3 text-base sm:text-lg">
                        <div className="font-black text-indigo-800">
                          มินิเกมฝึกสมอง ({kioskUnifiedProgress.minigame.verdict.badgeTh})
                        </div>
                        <div className="font-bold text-slate-800 mt-1">
                          {kioskUnifiedProgress.minigame.latestSession
                            ? `คะแนน ${kioskUnifiedProgress.minigame.latestSession.correct}/${kioskUnifiedProgress.minigame.latestSession.total} (${kioskUnifiedProgress.minigame.latestSession.accuracyPct}%)`
                            : 'ยังไม่ได้เล่นมินิเกม'}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {todayExercises.length > 0 && (
                  <div className="mt-6 space-y-3 text-left max-h-72 overflow-y-auto pr-1 animate-stagger-children">
                    {todayExercises.map((item, idx) => (
                      <div
                        key={item.id}
                        className="rounded-2xl border-2 border-emerald-200 bg-emerald-50/75 px-5 py-4 flex items-center justify-between gap-3 game-card-surface"
                      >
                        <div className="flex items-center gap-3.5 min-w-0">
                          <span className="shrink-0 w-10 h-10 rounded-full bg-gradient-to-br from-emerald-500 to-teal-600 text-white text-lg font-black flex items-center justify-center shadow-xs">
                            {idx + 1}
                          </span>
                          <div className="min-w-0">
                            <p className="text-lg sm:text-xl font-black text-slate-900 truncate">
                              {lang === 'en' ? item.nameEn : item.nameTh}
                            </p>
                            <p className="text-sm sm:text-base text-slate-500 font-semibold truncate">
                              {lang === 'en' ? item.nameTh : item.nameEn}
                            </p>
                          </div>
                        </div>
                        <span className="shrink-0 inline-flex items-center gap-1.5 rounded-xl bg-white border-2 border-emerald-300 px-4 py-1.5 text-sm sm:text-base font-black text-emerald-700">
                          <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                          <span>{kc.doneTodayTag}</span>
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="mt-8 space-y-4">
                  <button
                    type="button"
                    data-testid="kiosk-start-another-round-today-btn"
                    onClick={handleRetestPosture}
                    className="btn-primary-sheen btn-game-3d-emerald w-full py-6 sm:py-7 px-8 rounded-3xl bg-gradient-to-r from-[#0D9488] via-[#10B981] to-[#0284C7] hover:opacity-95 text-white font-black text-2xl sm:text-3xl cursor-pointer transition inline-flex items-center justify-center gap-3"
                  >
                    <RotateCcw className="h-7 w-7 shrink-0" />
                    <span>
                      {lang === 'en'
                        ? 'Start Another Rehab Round Today'
                        : lang === 'cn'
                          ? '今天继续下一轮康复训练'
                          : 'เริ่มฝึกกายภาพรอบถัดไปในวันนี้ทันที'}
                    </span>
                  </button>
                  {kioskPatientSummaryReport && (
                    <button
                      type="button"
                      data-testid="kiosk-open-progress-summary-btn"
                      onClick={() => setShowPatientSummaryModal(true)}
                      className="btn-tactile w-full py-5 sm:py-6 px-8 rounded-3xl border-[3px] border-emerald-500 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 font-black text-xl sm:text-2xl cursor-pointer transition inline-flex items-center justify-center gap-3"
                    >
                      <Calendar className="h-7 w-7 text-emerald-700" />
                      <span>ดูสรุปผลการฝึกและกราฟเทียบครั้งก่อน</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleExitToLogin}
                    className="btn-tactile w-full py-5 sm:py-6 px-8 rounded-3xl border-[3px] border-slate-300 bg-white hover:bg-slate-50 text-[#0F4C81] font-black text-xl sm:text-2xl cursor-pointer transition"
                  >
                    {kc.backToLogin}
                  </button>
                </div>
              </div>
            </div>

            {kioskPatientSummaryReport && (
              <PatientProgressSummaryModal
                open={showPatientSummaryModal}
                report={kioskPatientSummaryReport}
                onClose={() => setShowPatientSummaryModal(false)}
              />
            )}

            <button
              type="button"
              onClick={handleRetestPosture}
              data-testid="completed-today-retest-btn"
              className="fixed bottom-5 right-5 z-50 inline-flex items-center gap-2 px-5 py-3 rounded-2xl bg-teal-900/90 hover:bg-teal-800 text-emerald-100 border-2 border-emerald-400/50 shadow-xl text-base sm:text-lg font-extrabold transition-all active:scale-95 whitespace-nowrap cursor-pointer"
              title="เริ่มฝึกกายภาพรอบถัดไปในวันนี้"
            >
              <RotateCcw className="w-5 h-5 shrink-0" />
              <span>{getRetestPostureButtonLabel(lang)}</span>
            </button>
          </div>
        );
      }

      if (!hasAppointmentToday && !allowRestDayPractice && !bypassDailyLimit) {
        return (
          <div
            key="kiosk-rest-day"
            className="animate-view-enter h-[100dvh] max-h-[100dvh] w-full overflow-hidden bg-gradient-to-br from-[#EAF8F5] via-[#EFF6FF] to-[#F8FAFC] flex flex-col"
          >
            <div className="shrink-0 bg-gradient-to-r from-[#0F4C81] via-[#0284C7] to-[#0D9488] px-4 sm:px-6 py-3 text-white flex flex-wrap items-center justify-between gap-3 text-base sm:text-lg shadow-sm border-b border-white/20">
              <div className="flex flex-wrap items-center gap-2.5 font-extrabold">
                <span className="px-3.5 py-1 rounded-full bg-white/20 text-white border border-white/30 text-sm sm:text-base">
                  {kc.restHeaderBadge}
                </span>
                <span className="text-base sm:text-xl">
                  {kc.patientLabel} {authenticatedPatient.patient.fullName} (HN: {authenticatedPatient.patient.hn})
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                {renderKioskLangSwitcher((next) =>
                  getKioskOverviewVoiceNarration(next, {
                    status: 'rest_day',
                    fullName: authenticatedPatient.patient.fullName,
                  }),
                )}
                <button
                  type="button"
                  onClick={handleExitToLogin}
                  className="rounded-2xl border-2 border-white/35 bg-white/15 px-4 py-2 text-base sm:text-lg font-extrabold text-white hover:bg-white/25 cursor-pointer"
                >
                  {kc.backToLogin}
                </button>
              </div>
            </div>
            <div className="flex-1 flex items-center justify-center p-4 sm:p-8 md:p-10">
              <div className="w-[95vw] max-w-5xl rounded-[40px] bg-white border-[4px] border-amber-300 shadow-2xl p-8 sm:p-12 md:p-16 text-center animate-popup-spring">
                <div className="flex flex-col items-center justify-center mb-8">
                  <DrTechCareMascot pose="encouraging" size="lg" className="scale-125 sm:scale-150 my-4" />
                </div>
                <span className="inline-flex items-center gap-3 px-7 py-3 rounded-full bg-amber-50 border-[3px] border-amber-300 text-amber-900 text-xl sm:text-2xl md:text-3xl font-black mb-6">
                  <Leaf className="w-7 h-7 sm:w-8 sm:h-8 text-amber-600 shrink-0" />
                  <span>{kc.scheduleCheckBadge(todaySchedule.todayIso)}</span>
                </span>
                <h1 className="text-4xl sm:text-5xl md:text-6xl font-black text-slate-900 leading-tight">
                  {kc.restHeading(authenticatedPatient.patient.fullName)}
                </h1>
                <p className="text-2xl sm:text-3xl font-bold text-slate-600 mt-6 leading-relaxed">
                  {kc.restDesc(todaySchedule.todayIso)}
                  <br />
                  <span className="inline-block mt-4 font-black text-emerald-700 text-2xl sm:text-4xl">
                    {kc.nextApptLabel(todaySchedule.nextAppointmentAfterToday || todaySchedule.nextAppointmentDate)}
                  </span>
                </p>
                <div className="mt-10 flex flex-col gap-5">
                  <button
                    type="button"
                    onClick={handleExitToLogin}
                    className="btn-primary-sheen btn-game-3d-emerald w-full py-7 sm:py-8 px-8 rounded-3xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-black text-2xl sm:text-4xl cursor-pointer shadow-xl"
                  >
                    {kc.backToLogin}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAllowRestDayPractice(true);
                      setTrainingStage('rehab_exercises');
                    }}
                    className="btn-game-3d-white w-full py-6 sm:py-7 px-8 rounded-3xl bg-slate-50 hover:bg-slate-100 border-[3px] border-slate-300 text-slate-800 text-xl sm:text-3xl font-black cursor-pointer"
                  >
                    {kc.restPracticeBtn}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      }

      if (trainingStage === 'overview') {
        return (
          <div
            key="kiosk-overview"
            className="animate-view-enter h-[100dvh] max-h-[100dvh] w-full overflow-hidden bg-gradient-to-br from-[#EAF8F5] via-[#EFF6FF] to-[#F8FAFC] flex flex-col"
          >
            <div className="shrink-0 bg-gradient-to-r from-[#0F4C81] via-[#0284C7] to-[#0D9488] px-4 sm:px-6 py-3 text-white flex flex-wrap items-center justify-between gap-3 text-base sm:text-lg shadow-sm border-b border-white/20">
              <div className="flex flex-wrap items-center gap-2.5 font-extrabold">
                <span className="px-3.5 py-1 rounded-full bg-emerald-400/25 border border-emerald-200/40 text-white text-sm sm:text-base">
                  {kc.scheduledHeaderBadge}
                </span>
                <span className="text-base sm:text-xl">
                  {kc.patientLabel} {authenticatedPatient.patient.fullName} (HN: {authenticatedPatient.patient.hn})
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                {renderKioskLangSwitcher((next) =>
                  getKioskOverviewVoiceNarration(next, {
                    status: 'scheduled_today',
                    fullName: authenticatedPatient.patient.fullName,
                    handSide: randomHandSide,
                  }),
                )}
                <button
                  type="button"
                  onClick={handleExitToLogin}
                  className="rounded-2xl border-2 border-white/35 bg-white/15 px-4 py-2 text-base sm:text-lg font-extrabold text-white hover:bg-white/25 cursor-pointer"
                >
                  {kc.backToLogin}
                </button>
              </div>
            </div>
            <div className="flex-1 min-h-0 flex items-center justify-center p-3 sm:p-5 overflow-hidden">
              <div className="w-[96vw] max-w-7xl h-full max-h-full rounded-[32px] bg-white border-[3px] border-emerald-400 shadow-2xl p-4 sm:p-6 animate-popup-spring flex flex-col lg:grid lg:grid-cols-12 gap-5 overflow-hidden">
                {/* Left Column: Patient Greeting, Progress Summary, XP Bar & Today's Prescribed Exercises */}
                <div className="lg:col-span-6 flex flex-col gap-3.5 min-h-0 overflow-hidden text-left">
                  <div className="shrink-0 flex items-center gap-4">
                    <DrTechCareMascot pose="greeting" size="md" />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 mb-1.5">
                        <span className="game-badge-shimmer relative overflow-hidden inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-gradient-to-r from-emerald-50 to-sky-50 border-2 border-emerald-300 text-emerald-800 text-sm sm:text-base font-black">
                          <Calendar className="w-4 h-4 text-emerald-600" />
                          <span>{kc.scheduledCountBadge(todaySchedule.todayIso, todayExercises.length)}</span>
                        </span>
                        <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-xs sm:text-sm font-black">
                          DAILY REHAB QUEST
                        </span>
                      </div>
                      <h1 className="text-2xl sm:text-3xl md:text-4xl font-black text-[#0F4C81] leading-tight truncate">
                        {kc.scheduledHeading(authenticatedPatient.patient.fullName)}
                      </h1>
                      <p className="text-sm sm:text-base text-slate-500 font-mono font-bold truncate mt-0.5">
                        {kc.scheduledSub(authenticatedPatient.patient.hn, todaySchedule.todayIso)}
                      </p>
                    </div>
                  </div>

                  {kioskUnifiedProgress && kioskUnifiedProgress.overall.totalActivities > 0 && (
                    <div
                      data-testid="kiosk-overview-unified-summary"
                      className={`shrink-0 rounded-2xl border-2 p-3.5 text-left space-y-2 ${
                        kioskUnifiedProgress.overall.verdict.tone === 'emerald'
                          ? 'border-emerald-300 bg-emerald-50/85'
                          : kioskUnifiedProgress.overall.verdict.tone === 'amber'
                            ? 'border-amber-300 bg-amber-50/85'
                            : 'border-sky-300 bg-sky-50/85'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span
                          className={`inline-flex items-center rounded-full px-3.5 py-1 text-sm sm:text-base font-black text-white ${
                            kioskUnifiedProgress.overall.verdict.tone === 'emerald'
                              ? 'bg-emerald-600'
                              : kioskUnifiedProgress.overall.verdict.tone === 'amber'
                                ? 'bg-amber-600'
                                : 'bg-[#0F4C81]'
                          }`}
                        >
                          {kioskUnifiedProgress.overall.verdict.badgeTh}
                        </span>
                        <div className="flex items-center gap-2.5">
                          {kioskUnifiedProgress.overall.combinedScorePct !== null && (
                            <span className="text-sm sm:text-base font-black text-slate-900">
                              คะแนนรวมซิงก์ {kioskUnifiedProgress.overall.combinedScorePct.toFixed(1)}%
                            </span>
                          )}
                          {kioskPatientSummaryReport && (
                            <button
                              type="button"
                              onClick={() => setShowPatientSummaryModal(true)}
                              className="btn-tactile inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 px-3.5 py-1.5 text-sm sm:text-base font-black text-white shadow-xs cursor-pointer"
                            >
                              <Calendar className="h-4 w-4" />
                              <span>กราฟเทียบครั้งก่อน</span>
                            </button>
                          )}
                        </div>
                      </div>
                      <p className="text-lg sm:text-xl font-black text-slate-900 leading-tight">
                        {kioskUnifiedProgress.overall.verdict.headlineTh}
                      </p>
                      <p className="text-sm sm:text-base font-semibold text-slate-700 line-clamp-2">
                        {kioskUnifiedProgress.overall.verdict.detailTh} • {kioskUnifiedProgress.overall.verdict.adviceTh}
                      </p>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="rounded-xl bg-white/95 border border-emerald-200 px-3 py-2 text-sm sm:text-base">
                          <div className="font-black text-[#0F4C81] truncate">
                            กายภาพบำบัด ({kioskUnifiedProgress.rehab.verdict.badgeTh})
                          </div>
                          <div className="font-bold text-slate-800 truncate">
                            {kioskUnifiedProgress.rehab.totalVisits > 0
                              ? `ระดับ ${kioskUnifiedProgress.rehab.latestScore0To6}/6 • ROM ${kioskUnifiedProgress.rehab.latestRomDeg?.toFixed(1)}°`
                              : 'รอข้อมูลฝึกกายภาพ'}
                          </div>
                        </div>
                        <div className="rounded-xl bg-white/95 border border-indigo-200 px-3 py-2 text-sm sm:text-base">
                          <div className="font-black text-indigo-800 truncate">
                            มินิเกมฝึกสมอง ({kioskUnifiedProgress.minigame.verdict.badgeTh})
                          </div>
                          <div className="font-bold text-slate-800 truncate">
                            {kioskUnifiedProgress.minigame.latestSession
                              ? `คะแนน ${kioskUnifiedProgress.minigame.latestSession.correct}/${kioskUnifiedProgress.minigame.latestSession.total} (${kioskUnifiedProgress.minigame.latestSession.accuracyPct}%)`
                              : 'ยังไม่ได้เล่นมินิเกม'}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {todayExercises.length > 0 && (() => {
                    const completedQuestCount = todayExercises.filter(
                      (item) => item.status === 'COMPLETED' || completedTodayExerciseIds.includes(item.id),
                    ).length;
                    const totalQuestXp = todayExercises.reduce(
                      (sum, item) => sum + Math.max(1, item.sets) * Math.max(1, item.reps) * 10,
                      0,
                    );
                    return (
                      <div className="shrink-0 rounded-2xl border-2 border-sky-200/80 bg-gradient-to-r from-sky-50/70 via-white to-emerald-50/70 px-4 py-3 text-left">
                        <GameXpProgressBar
                          value={completedQuestCount}
                          max={todayExercises.length}
                          label="ความคืบหน้าภารกิจฟื้นฟูประจำวัน"
                          badgeText={`${completedQuestCount}/${todayExercises.length} ท่า • รางวัล +${totalQuestXp} XP`}
                          tone="emerald"
                        />
                      </div>
                    );
                  })()}

                  <div className="flex-1 min-h-0 space-y-2.5 text-left overflow-y-auto pr-1 animate-stagger-children">
                    {todayExercises.map((item, idx) => {
                      const isDone = item.status === 'COMPLETED' || completedTodayExerciseIds.includes(item.id);
                      const questXp = Math.max(1, item.sets) * Math.max(1, item.reps) * 10;
                      return (
                        <div
                          key={item.id}
                          className={`rounded-2xl border-2 px-4 py-3.5 flex items-center justify-between gap-3 game-card-surface ${
                            isDone
                              ? 'border-emerald-300 bg-emerald-50/90'
                              : 'border-sky-200 bg-gradient-to-r from-white to-emerald-50/40'
                          }`}
                        >
                          <div className="flex items-center gap-3.5 min-w-0">
                            <span
                              className={`shrink-0 w-9 h-9 rounded-full text-white text-base sm:text-lg font-black flex items-center justify-center shadow-xs ${
                                isDone
                                  ? 'bg-gradient-to-br from-emerald-500 to-teal-600'
                                  : 'bg-gradient-to-br from-[#0F4C81] to-[#0284C7]'
                              }`}
                            >
                              {idx + 1}
                            </span>
                            <div className="min-w-0">
                              <p className="text-base sm:text-xl font-black text-slate-900 truncate">
                                {lang === 'en' ? item.nameEn : item.nameTh}
                              </p>
                              <div className="flex flex-wrap items-center gap-1.5 mt-1">
                                <span className="inline-block px-2.5 py-0.5 rounded-lg bg-teal-50 text-teal-800 border border-teal-200 text-xs sm:text-sm font-bold">
                                  {item.targetJoint}
                                </span>
                                <span className="inline-block px-2.5 py-0.5 rounded-lg bg-white text-slate-700 border border-slate-200 text-xs sm:text-sm font-bold">
                                  {kc.holdSecTag(item.holdSec)}
                                </span>
                                <span className="inline-block px-2.5 py-0.5 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 text-xs sm:text-sm font-black">
                                  +{questXp} XP
                                </span>
                                {isDone && (
                                  <span className="inline-block px-2.5 py-0.5 rounded-lg bg-sky-50 text-sky-700 border border-sky-200 text-xs sm:text-sm font-extrabold">
                                    {kc.doneTag}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                          <span className="shrink-0 rounded-xl bg-white border-2 border-emerald-300 px-3.5 py-1.5 text-sm sm:text-base font-black text-emerald-700 shadow-xs">
                            {kc.setsRepsTag(item.sets, item.reps)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Right Column: Live Hand-Raise Verification Camera & Instant Start Controls */}
                <div className="lg:col-span-6 flex flex-col gap-3 min-h-0 overflow-hidden">
                  <div
                    className={`shrink-0 rounded-2xl border-[3px] px-4 py-3 shadow-sm flex flex-wrap items-center justify-between gap-2.5 text-left transition-colors ${
                      randomHandSide === 'left'
                        ? 'border-orange-400 bg-orange-50 text-orange-950'
                        : 'border-emerald-400 bg-emerald-50 text-emerald-950'
                    }`}
                  >
                    <div className="space-y-1 min-w-0 flex-1">
                      <span
                        className={`inline-flex items-center gap-2 rounded-xl px-4 py-1.5 text-base sm:text-xl font-black text-white shadow ${
                          randomHandSide === 'left' ? 'bg-orange-500' : 'bg-emerald-600'
                        }`}
                      >
                        <Hand className={`w-5 h-5 shrink-0 ${randomHandSide === 'left' ? '-scale-x-100' : ''}`} />
                        <span>
                          {randomHandSide === 'left' ? kc.startLeftBadge : kc.startRightBadge}
                        </span>
                      </span>
                      <p
                        className={`text-sm sm:text-base font-extrabold truncate ${
                          randomHandSide === 'left' ? 'text-orange-900' : 'text-emerald-900'
                        }`}
                      >
                        {randomHandSide === 'left' ? kc.startLeftDesc : kc.startRightDesc}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => setRandomHandSide((prev) => (prev === 'left' ? 'right' : 'left'))}
                      className={`btn-game-3d-white shrink-0 inline-flex items-center gap-1.5 rounded-xl border-2 bg-white px-4 py-2 text-sm sm:text-base font-black cursor-pointer transition-colors ${
                        randomHandSide === 'left'
                          ? 'border-orange-300 text-orange-800 hover:bg-orange-100'
                          : 'border-emerald-300 text-emerald-800 hover:bg-emerald-100'
                      }`}
                    >
                      <Shuffle className="h-4 w-4" />
                      {kc.reshuffleBtn}
                    </button>
                  </div>

                  <RandomHandStartPrompt
                    compact
                    targetSide={randomHandSide}
                    onConfirmStart={() => setTrainingStage('rehab_exercises')}
                  />

                  <div className="shrink-0 flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex-1 min-w-0 rounded-2xl border-2 border-sky-200 bg-sky-50/85 px-4 py-2.5 text-sm sm:text-base font-extrabold text-sky-900 truncate">
                      {kc.finalStepBanner}
                    </div>
                    <button
                      type="button"
                      onClick={handleExitToLogin}
                      className="btn-game-3d-white shrink-0 py-2.5 px-5 rounded-2xl bg-slate-50 hover:bg-slate-100 border-2 border-slate-300 text-slate-800 text-sm sm:text-base font-black cursor-pointer"
                    >
                      {kc.backToLogin}
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {kioskPatientSummaryReport && (
              <PatientProgressSummaryModal
                open={showPatientSummaryModal}
                report={kioskPatientSummaryReport}
                onClose={() => setShowPatientSummaryModal(false)}
              />
            )}
          </div>
        );
      }

      if (trainingStage === 'rehab_exercises') {
        return (
          <div
            key="kiosk-rehab-exercises"
            className="animate-view-enter h-[100dvh] max-h-[100dvh] w-full overflow-hidden bg-gradient-to-br from-[#EAF8F5] via-[#EFF6FF] to-[#F8FAFC] flex flex-col"
          >
            <SmartRehabKioskUI
              patient={rehabPatientProp}
              ownerBiometrics={authenticatedPatient.biometricTemplate ?? null}
              prescribedExercises={prescribedOptions}
              isStaffAuthorized={Boolean(
                currentUser && (currentUser.role === 'super_admin' || currentUser.role === 'pt'),
              )}
              onBackToOverview={() => setTrainingStage('overview')}
              onSkipToMinigame={() => setTrainingStage('minigame')}
              onExerciseCompleted={handleExerciseCompleted}
              onAllExercisesCompleted={() => {
                markDailyRehabDone();
                setTrainingStage('minigame');
              }}
              onEmergencyStop={({ reason }) => {
                void apiClient
                  .createStaffCall(
                    'KIOSK-OPD-01',
                    `${authenticatedPatient.patient.fullName} (${authenticatedPatient.patient.hn}) • ${reason}`,
                    authenticatedPatient.patient.id,
                  )
                  .catch(() => {});
              }}
              onOpenStaffPortal={() => navigate('/login')}
              onOpenLegacyKiosk={() => setKioskMode('classic')}
              onSwitchAccount={handleExitToLogin}
            />
          </div>
        );
      }

      return (
        <div
          key="kiosk-minigame"
          className="animate-view-enter h-[100dvh] max-h-[100dvh] w-full overflow-hidden bg-gradient-to-br from-[#EAF8F5] via-[#EFF6FF] to-[#F8FAFC] flex flex-col"
        >
          <div className="shrink-0 bg-gradient-to-r from-[#0F4C81] via-[#0284C7] to-[#0D9488] px-4 sm:px-6 py-3 text-white flex flex-wrap items-center justify-between gap-3 text-base sm:text-lg shadow-sm border-b border-white/20">
            <div className="flex flex-wrap items-center gap-2.5 font-extrabold">
              <span className="px-3.5 py-1 rounded-full bg-white/20 border border-white/30 text-white text-sm sm:text-base">
                {kc.minigameHeaderBadge}
              </span>
              <span className="text-base sm:text-xl">
                {kc.patientLabel} {authenticatedPatient.patient.fullName} (HN: {authenticatedPatient.patient.hn})
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              {renderKioskLangSwitcher()}
              {!hasCompletedRehabToday ? (
                <button
                  type="button"
                  onClick={() => setTrainingStage('rehab_exercises')}
                  className="rounded-2xl border-2 border-white/35 bg-white/15 px-4 py-2 text-base sm:text-lg font-extrabold text-white hover:bg-white/25 cursor-pointer"
                >
                  {kc.backToExercisesBtn}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setTrainingStage('overview')}
                  className="rounded-2xl border-2 border-white/35 bg-white/15 px-4 py-2 text-base sm:text-lg font-extrabold text-white hover:bg-white/25 cursor-pointer"
                >
                  {kc.viewSummaryBtn}
                </button>
              )}
              <button
                type="button"
                onClick={handleExitToLogin}
                className="rounded-2xl border-2 border-emerald-200/50 bg-emerald-500/35 px-4 py-2 text-base sm:text-lg font-extrabold text-white hover:bg-emerald-500/50 cursor-pointer"
              >
                {kc.backToLogin}
              </button>
            </div>
          </div>
          <div className="flex-1 min-h-0 flex flex-col gap-2 p-2.5 overflow-y-auto overflow-x-hidden">
            <div className="shrink-0 rounded-2xl border-2 border-emerald-200 bg-gradient-to-r from-emerald-50 via-teal-50 to-sky-50 px-4 py-2 text-[#0F4C81] text-base sm:text-lg font-extrabold flex flex-wrap items-center justify-between gap-2 animate-toast-in">
              <span>{kc.minigameBanner}</span>
            </div>
            <PhysicalCardGame
              patientName={`${authenticatedPatient.patient.fullName} (${authenticatedPatient.patient.hn})`}
              patientId={authenticatedPatient.patient.id}
              previousMinigameSessions={liveKioskSessions}
              allowReplay={false}
              onSessionFinished={saveTrainingSession}
              onComplete={() => {
                markDailyRehabDone();
                setShowPatientSummaryModal(true);
                setTrainingStage('overview');
              }}
            />
          </div>
        </div>
      );
    }

    if (kioskMode === 'rehab') {
      return (
        <div
          key="kiosk-rehab"
          className="animate-view-enter relative h-[100dvh] max-h-[100dvh] w-full overflow-hidden flex flex-col bg-gradient-to-br from-[#EAF8F5] via-[#EFF6FF] to-[#F8FAFC]"
        >
          <SmartRehabKioskUI
            patient={rehabPatientProp}
            ownerBiometrics={authenticatedPatient?.biometricTemplate ?? null}
            prescribedExercises={authenticatedPatient ? prescribedOptions : undefined}
            isStaffAuthorized={Boolean(
              currentUser && (currentUser.role === 'super_admin' || currentUser.role === 'pt'),
            )}
            onExerciseCompleted={
              authenticatedPatient && overviewScheduleState ? handleExerciseCompleted : undefined
            }
            onEmergencyStop={({ reason }) => {
              const label = authenticatedPatient
                ? `${authenticatedPatient.patient.fullName} (${authenticatedPatient.patient.hn})`
                : 'โหมดฝึกกายภาพหน้าตู้ Kiosk';
              void apiClient
                .createStaffCall(
                  'KIOSK-OPD-01',
                  `${label} • ${reason}`,
                  authenticatedPatient?.patient.id ?? null,
                )
                .catch(() => {});
            }}
            onOpenStaffPortal={() => navigate('/login')}
            onOpenLegacyKiosk={() => setKioskMode('classic')}
            onSwitchAccount={handleExitToLogin}
          />
        </div>
      );
    }

    if (kioskMode === 'standby') {
      return <KioskStandbyScreen onStart={() => setKioskMode('login')} />;
    }

    return (
      <>
        <KioskBiometricLoginView
          apiClient={apiClient}
          kioskId="kiosk-01"
          staffModalOpen={staffModalIntent !== null || kioskEnrollModalOpen}
          recentlyEnrolledPatient={recentlyEnrolledPatient}
          onRecentlyEnrolledConsumed={() => setRecentlyEnrolledPatient(null)}
          onPatientAuthenticated={(payload) => {
            setAuthenticatedPatient(payload);
            setKioskMode('training');
          }}
          onOpenStaffLogin={() => setStaffModalIntent('general')}
          onOpenStaffRegister={() => {
            setStaffModalIntent('kiosk_patient_registration');
          }}
          onOpenTelemetrySimulator={() => setKioskMode('rehab')}
          onReturnToStandby={() => setKioskMode('standby')}
        />
        {staffModalIntent !== null && (
          <StaffLoginModalOrPage
            apiClient={apiClient}
            asModal
            authIntent={staffModalIntent}
            onReturnToKiosk={() => setStaffModalIntent(null)}
            onSuccess={(user) => {
              const intent = staffModalIntent;
              setStaffModalIntent(null);
              setCurrentUser(user);
              setAuthChecked(true);
              if (intent === 'kiosk_patient_registration' && (user.role === 'pt' || user.role === 'super_admin')) {
                setKioskEnrollModalOpen(true);
              } else if (user.role === 'super_admin') {
                navigate('/admin');
              } else if (user.role === 'pt') {
                navigate('/pt');
              } else {
                navigate('/patient');
              }
            }}
          />
        )}
        {kioskEnrollModalOpen && currentUser && (
          <StaffAssistedEnrollmentModal
            open={kioskEnrollModalOpen}
            apiClient={apiClient}
            currentUser={currentUser}
            ptList={kioskPtList}
            exercises={kioskExercises}
            modpacks={kioskModpacks}
            onClose={() => setKioskEnrollModalOpen(false)}
            onEnrolled={(newPatient) => {
              setRecentlyEnrolledPatient(newPatient);
            }}
          />
        )}
      </>
    );
  }

  if (!authChecked) {
    return (
      <div className="animate-view-enter min-h-screen flex items-center justify-center bg-slate-100 text-sm font-bold text-slate-600">
        กำลังตรวจสอบสิทธิ์การเข้าใช้งาน...
      </div>
    );
  }

  // Require login for /login, /admin, /pt, /patient
  if (!currentUser || route === '/login') {
    return (
      <StaffLoginModalOrPage
        apiClient={apiClient}
        onReturnToKiosk={() => navigate('/')}
        onSuccess={(user) => {
          setCurrentUser(user);
          if (user.role === 'super_admin') navigate('/admin');
          else if (user.role === 'pt') navigate('/pt');
          else navigate('/patient');
        }}
      />
    );
  }

  const handleLogout = async () => {
    try {
      await apiClient.logout();
    } catch {
      // Always clear local session and exit even if backend/network fails
    } finally {
      setCurrentUser(null);
      navigate('/login');
    }
  };

  // Strict Role Routing Guard
  if (route === '/admin') {
    if (currentUser.role !== 'super_admin') {
      return (
        <div className="animate-view-enter min-h-screen flex flex-col items-center justify-center bg-rose-50 p-6 text-center">
          <h1 className="text-3xl font-black text-rose-900">403 Forbidden</h1>
          <p className="mt-2 text-sm text-rose-700">เฉพาะผู้อำนวยการโรงพยาบาล (Super Admin) เท่านั้นที่เข้าถึงหน้านี้ได้</p>
          <button
            onClick={() => navigate(currentUser.role === 'pt' ? '/pt' : '/patient')}
            className="mt-4 rounded-xl bg-gradient-to-r from-[#0F4C81] to-[#0D9488] px-4 py-2 text-xs font-bold text-white shadow-sm"
          >
            กลับพอร์ทัลของคุณ
          </button>
        </div>
      );
    }
    return (
      <AdminPortalApp
        apiClient={apiClient}
        currentUser={currentUser}
        onLogout={handleLogout}
        onReturnToKiosk={() => {
          setIsPoseTestMode(false);
          setKioskMode('standby');
          navigate('/');
        }}
        onOpenPoseTestMode={(exerciseCode) => {
          setPoseTestReturnRoute('/admin');
          setPoseTestInitialExerciseCode(exerciseCode ?? null);
          setAuthenticatedPatient(null);
          setIsPoseTestMode(true);
          setKioskMode('rehab');
          navigate('/');
        }}
        autoOpenEnroll={pendingAutoOpenEnroll}
        onAutoOpenEnrollConsumed={() => setPendingAutoOpenEnroll(false)}
      />
    );
  }

  if (route === '/pt') {
    if (currentUser.role !== 'pt' && currentUser.role !== 'super_admin') {
      return (
        <div className="animate-view-enter min-h-screen flex flex-col items-center justify-center bg-rose-50 p-6 text-center gap-4">
          <h1 className="text-3xl font-black text-rose-900">403 Forbidden</h1>
          <p className="text-sm text-rose-700">ไม่มีสิทธิ์เข้าถึงพอร์ทัลนักกายภาพบำบัด</p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => navigate('/')}
              className="rounded-xl bg-[#0F4C81] px-4 py-2 text-xs font-bold text-white hover:bg-[#0284C7] cursor-pointer"
            >
              กลับหน้าตู้ Kiosk
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="rounded-xl border border-rose-300 bg-white px-4 py-2 text-xs font-bold text-rose-800 hover:bg-rose-100 cursor-pointer"
            >
              ออกจากระบบ
            </button>
          </div>
        </div>
      );
    }
    return (
      <PtPortalApp
        apiClient={apiClient}
        currentUser={currentUser}
        onLogout={handleLogout}
        onReturnToKiosk={() => {
          setIsPoseTestMode(false);
          setKioskMode('standby');
          navigate('/');
        }}
        onOpenPoseTestMode={(exerciseCode) => {
          setPoseTestReturnRoute('/pt');
          setPoseTestInitialExerciseCode(exerciseCode ?? null);
          setAuthenticatedPatient(null);
          setIsPoseTestMode(true);
          setKioskMode('rehab');
          navigate('/');
        }}
        autoOpenEnroll={pendingAutoOpenEnroll}
        onAutoOpenEnrollConsumed={() => setPendingAutoOpenEnroll(false)}
      />
    );
  }

  if (route === '/patient' && currentUser.role !== 'patient') {
    return (
      <div className="animate-view-enter min-h-screen flex flex-col items-center justify-center bg-sky-50 p-6 text-center gap-3">
        <h1 className="text-2xl font-black text-[#0F4C81]">หน้าพอร์ทัลผู้ป่วย (Patient Portal)</h1>
        <p className="text-sm text-slate-600">
          บัญชีปัจจุบันของคุณคือสิทธิ์บุคลากร ({currentUser.role}) กรุณาเข้าใช้งานผ่านพอร์ทัลบุคลากร
        </p>
        <button
          type="button"
          onClick={() => navigate(currentUser.role === 'super_admin' ? '/admin' : '/pt')}
          className="rounded-xl bg-gradient-to-r from-[#0F4C81] to-[#0D9488] px-4 py-2 text-xs font-bold text-white shadow-sm cursor-pointer"
        >
          ไปที่พอร์ทัลของคุณ
        </button>
      </div>
    );
  }

  return (
    <div className="animate-view-enter min-h-screen bg-slate-100">
      <PatientPersonalPortal apiClient={apiClient} currentUser={currentUser} onLogout={handleLogout} />
    </div>
  );
}
export default App;
