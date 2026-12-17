import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PhysicalCardGameSummary } from '@apps/kiosk';
import {
  DrTechCaresApiClient,
  clearPatientCompletedTodayInStorage,
  isPatientCompletedTodayInStorage,
  markPatientCompletedTodayInStorage,
  resolveNextAppointmentDate,
  resolvePrescribedExercisesFromSchedules,
  resolvePrescribedMinigameQuestionCount,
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
import { summarizeCompletedRepRomMetrics } from './utils/rehabRepRomMetrics';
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
import { initRustTurboRuntime } from './lib/rustTurboRuntime';
import { ArrowRight, Calendar, CheckCircle2, Gamepad2, Leaf, RotateCcw, Volume2 } from 'lucide-react';
import { type HandChallengeSide } from './components/RandomHandStartPrompt';
import {
  KioskOverviewTouchlessStart,
  pickRandomOverviewStartHand,
} from './components/KioskOverviewTouchlessStart';
import {
  TouchlessGestureBadge,
  TouchlessGestureProgressFill,
  TouchlessOwnerBiometricsContext,
} from './components/TouchlessHandActionBar';
import { getTouchlessGestureCopy } from './lib/touchlessHandActionController';
import type { OwnerBiometricTemplate } from './lib/ownerBiometricLock';
import { DrTechCareMascot } from './components/DrTechCareMascot';
import { DrTechCareLogo } from './components/DrTechCareLogo';
import {
  ArcadeAmbientBackdrop,
  ArcadePlayerHudBadge,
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
const KioskCompletedTodayScreen = React.lazy(() =>
  import('./components/KioskCompletedTodayScreen').then((m) => ({
    default: m.KioskCompletedTodayScreen,
  })),
);

type AppRoute = '/' | '/login' | '/admin' | '/pt' | '/patient';
export type KioskViewMode = 'standby' | 'login' | 'training' | 'rehab' | 'classic';

/**
 * Post-completion exit target after finishing physical therapy and mini-game.
 * Always returns to the Standby Screen so the patient standing in front of the
 * kiosk is not immediately re-scanned by Face Login.
 */
export function resolvePostCompletionKioskMode(): KioskViewMode {
  return 'standby';
}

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
  if (params.status === 'completed_today') {
    if (lang === 'en') {
      return `You have already completed today's physical therapy, ${name}. Raise 1 hand or tap below to practice more or view your summary.`;
    }
    if (lang === 'cn') {
      return `您今天已完成物理康复训练，${name}。记录已保存，可举起单手或点击下方继续训练、查看报告或返回。`;
    }
    return `คุณได้ทำการกายภาพของวันนี้ไปแล้ว คุณ ${name} บันทึกผลให้แล้ว สามารถยกมือข้างเดียวหรือกดปุ่มด้านล่างเพื่อฝึกเพิ่มหรือดูสรุปผลครับ`;
  }
  if (params.status === 'rest_day') {
    if (lang === 'en') {
      return `Today is your rest day, ${name}. No therapy is scheduled today. Return on your next appointment, or tap below to practice anytime.`;
    }
    if (lang === 'cn') {
      return `今天是您的休息日，${name}。今日暂无康复安排，请于下次预约日再来，也可点击下方自由练习。`;
    }
    return `วันนี้คือวันพักผ่อนของคุณ ${name} ไม่มีรายการนัดกายภาพวันนี้ กรุณากลับมาวันนัดถัดไป หรือกดปุ่มด้านล่างเพื่อฝึกเพิ่มครับ`;
  }
  if (params.handSide) {
    const handTh = params.handSide === 'left' ? 'มือซ้าย' : 'มือขวา';
    const handEn = params.handSide === 'left' ? 'left hand' : 'right hand';
    const handZh = params.handSide === 'left' ? '左手' : '右手';
    if (lang === 'en') {
      return `Your physical therapy program today, ${name}. Raise your ${handEn} or any comfortable single hand, or tap below to start.`;
    }
    if (lang === 'cn') {
      return `您今日的物理康复训练计划，${name}。请举起${handZh}或任意一只手保持，或点击下方开始训练。`;
    }
    return `รายการกายภาพบำบัดวันนี้ของคุณ ${name} ยก${handTh}หรือมือข้างที่ถนัดข้างเดียวค้างไว้ หรือกดปุ่มด้านล่างเพื่อเริ่มฝึกครับ`;
  }
  if (lang === 'en') {
    return `Your physical therapy program today, ${name}. Tap the Start Physical Therapy button below when you are ready.`;
  }
  if (lang === 'cn') {
    return `您今日的物理康复训练计划，${name}。准备好后请点击下方开始物理康复训练按钮。`;
  }
  return `รายการกายภาพบำบัดวันนี้ของคุณ ${name} กดปุ่มเริ่มการกายภาพบำบัดด้านล่างเพื่อเริ่มฝึกได้เลยครับ`;
}

const KIOSK_TRAINING_COPY: Record<
  ClinicalLang,
  {
    backToLogin: string;
    backToStandby: string;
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
    startRehabBtn: string;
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
    backToStandby: '← กลับหน้าพักจอ (Standby)',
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
    startRehabBtn: 'เริ่มการกายภาพบำบัด',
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
    backToStandby: '← Return to Standby Screen',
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
    startRehabBtn: 'Start Physical Therapy',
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
    backToStandby: '← 返回待机屏 (Standby)',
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
    startRehabBtn: '开始物理康复训练',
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

/**
 * Returns the frozen exercise list captured when entering `rehab_exercises` so mid-session
 * `liveKioskSessions` updates never shrink or re-expand `prescribedExercises` passed to
 * `SmartRehabKioskUI` before the 2200ms auto-advance to Minigame completes.
 */
export function resolveFrozenRehabSessionExercises(params: {
  trainingStage: 'overview' | 'rehab_exercises' | 'minigame';
  frozenExercises: ExercisePrescriptionOption[] | null;
  livePrescribedExercises: ExercisePrescriptionOption[];
}): ExercisePrescriptionOption[] {
  if (
    params.trainingStage === 'rehab_exercises' &&
    params.frozenExercises &&
    params.frozenExercises.length > 0
  ) {
    return params.frozenExercises;
  }
  return params.livePrescribedExercises;
}

export function isRehabSessionCompleteForFrozenList(params: {
  nextCompletedExerciseIds: readonly string[];
  frozenSessionExercises: readonly Pick<ExercisePrescriptionOption, 'exercise_id'>[];
}): boolean {
  if (params.frozenSessionExercises.length === 0) return true;
  const completedSet = new Set(params.nextCompletedExerciseIds);
  const completedFrozenCount = params.frozenSessionExercises.filter((ex) =>
    completedSet.has(ex.exercise_id),
  ).length;
  return completedFrozenCount >= params.frozenSessionExercises.length;
}

export function resolveRetestTargetStage(isMinigameOnlyToday: boolean): 'rehab_exercises' | 'minigame' {
  return isMinigameOnlyToday ? 'minigame' : 'rehab_exercises';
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
  const [completedTodaySession, setCompletedTodaySession] = useState(false);
  const [completedTodayExerciseIds, setCompletedTodayExerciseIds] = useState<string[]>([]);
  const completedTodayExerciseIdsRef = useRef<string[]>([]);
  completedTodayExerciseIdsRef.current = completedTodayExerciseIds;
  const [frozenRehabExercises, setFrozenRehabExercises] = useState<ExercisePrescriptionOption[] | null>(null);
  const frozenRehabExercisesRef = useRef<ExercisePrescriptionOption[] | null>(null);
  frozenRehabExercisesRef.current = frozenRehabExercises;
  const [liveKioskSessions, setLiveKioskSessions] = useState<RehabSessionRecord[]>([]);
  const [showPatientSummaryModal, setShowPatientSummaryModal] = useState(false);
  const [overviewStartHandSide, setOverviewStartHandSide] = useState<HandChallengeSide>(() =>
    pickRandomOverviewStartHand(),
  );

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

  const touchlessOwnerBiometrics = useMemo<OwnerBiometricTemplate | null>(() => {
    if (!authenticatedPatient) return null;
    if (authenticatedPatient.biometricTemplate) {
      return authenticatedPatient.biometricTemplate;
    }
    return {
      patientId: authenticatedPatient.patient.id,
      hn: authenticatedPatient.patient.hn,
      fullName: authenticatedPatient.patient.fullName,
      masterEmbedding: [],
    };
  }, [authenticatedPatient]);

  useEffect(() => {
    setAllowRestDayPractice(false);
    setBypassDailyLimit(false);
    setTrainingStage('overview');
    setCompletedTodaySession(false);
    completedTodayExerciseIdsRef.current = [];
    setCompletedTodayExerciseIds([]);
    frozenRehabExercisesRef.current = null;
    setFrozenRehabExercises(null);
    setLiveKioskSessions(authenticatedPatient?.recentSessions ?? []);
    setShowPatientSummaryModal(false);
    setOverviewStartHandSide(pickRandomOverviewStartHand());
  }, [authenticatedPatient?.patient.id]);

  useEffect(() => {
    if (trainingStage === 'overview') {
      setOverviewStartHandSide(pickRandomOverviewStartHand());
    }
    if (trainingStage !== 'rehab_exercises' && frozenRehabExercisesRef.current !== null) {
      frozenRehabExercisesRef.current = null;
      setFrozenRehabExercises(null);
    }
  }, [trainingStage]);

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
    const hasExplicitSchedules = (authenticatedPatient.rehabSchedules?.length ?? 0) > 0;
    const hasAppointmentToday = hasExplicitSchedules
      ? todaySchedule.hasAppointmentToday
      : Boolean(todaySchedule.hasAppointmentToday || authenticatedPatient.hasAppointmentToday);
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
    const prescribedMinigameQuestionCount = resolvePrescribedMinigameQuestionCount({
      todayExercises,
      rehabSchedules: authenticatedPatient.rehabSchedules,
      todayRoutine: authenticatedPatient.todayRoutine,
      todayIso: todaySchedule.todayIso,
    });
    const isMinigameOnlyToday =
      todayExercises.length > 0 && todayExercises.every((ex) => ex.activityType === 'minigame');
    return {
      todaySchedule,
      hasAppointmentToday,
      todayExercises,
      effectiveKioskExercises,
      hasCompletedRehabToday,
      prescribedMinigameQuestionCount,
      isMinigameOnlyToday,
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
          handSide: activeOverviewStatus === 'scheduled_today' ? overviewStartHandSide : undefined,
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
        void import('./lib/biometricVisionCache')
          .then((mod) => mod.preloadKioskBiometricPipeline(apiClient))
          .catch(() => {});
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
      void import('./lib/biometricVisionCache')
        .then((mod) => mod.preloadRehabPosePipeline())
        .catch(() => {});
    }
  }, [route, authenticatedPatient, isPoseTestMode]);

  const prescribedOptions = useMemo(
    () =>
      overviewScheduleState
        ? mapTodayExercisesToPrescriptions(overviewScheduleState.effectiveKioskExercises)
        : mapTodayExercisesToPrescriptions([]),
    [overviewScheduleState],
  );

  const activeRehabSessionExercises = useMemo(
    () =>
      resolveFrozenRehabSessionExercises({
        trainingStage,
        frozenExercises: frozenRehabExercises,
        livePrescribedExercises: prescribedOptions,
      }),
    [trainingStage, frozenRehabExercises, prescribedOptions],
  );

  useEffect(() => {
    if (trainingStage === 'rehab_exercises' && frozenRehabExercisesRef.current === null && prescribedOptions.length > 0) {
      const snapshot = prescribedOptions.map((item) => ({ ...item }));
      frozenRehabExercisesRef.current = snapshot;
      setFrozenRehabExercises(snapshot);
    }
  }, [trainingStage, prescribedOptions]);

  const enterRehabExercisesStage = useCallback(
    (sourceOptions?: ExercisePrescriptionOption[]) => {
      const base = sourceOptions ?? prescribedOptions;
      const snapshot = base.map((item) => ({ ...item }));
      frozenRehabExercisesRef.current = snapshot;
      setFrozenRehabExercises(snapshot);
      setTrainingStage('rehab_exercises');
    },
    [prescribedOptions],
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
      frozenRehabExercisesRef.current = null;
      setFrozenRehabExercises(null);
      setTrainingStage('overview');
      setCompletedTodaySession(false);
      completedTodayExerciseIdsRef.current = [];
      setCompletedTodayExerciseIds([]);
      setAuthenticatedPatient(null);
      setKioskMode('login');
    };

    const handleExitToStandby = () => {
      stopKioskOverviewSpeech();
      setIsPoseTestMode(false);
      setPoseTestInitialExerciseCode(null);
      setAllowRestDayPractice(false);
      setBypassDailyLimit(false);
      setShowPatientSummaryModal(false);
      frozenRehabExercisesRef.current = null;
      setFrozenRehabExercises(null);
      setTrainingStage('overview');
      setCompletedTodaySession(false);
      completedTodayExerciseIdsRef.current = [];
      setCompletedTodayExerciseIds([]);
      setAuthenticatedPatient(null);
      setKioskMode(resolvePostCompletionKioskMode());
    };

    const handleRetestPosture = () => {
      if (!authenticatedPatient || !overviewScheduleState) return;
      stopKioskOverviewSpeech();
      setBypassDailyLimit(true);
      setAllowRestDayPractice(true);
      setCompletedTodaySession(false);
      completedTodayExerciseIdsRef.current = [];
      setCompletedTodayExerciseIds([]);
      frozenRehabExercisesRef.current = null;
      setFrozenRehabExercises(null);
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
      const nextStage = resolveRetestTargetStage(overviewScheduleState.isMinigameOnlyToday);
      if (nextStage === 'minigame') {
        setTrainingStage('minigame');
      } else {
        enterRehabExercisesStage(prescribedOptions);
      }
    };

    const handleExerciseCompleted = async (
      ex: ExercisePrescriptionOption,
      metrics?: {
        peakRomDeg?: number;
        avgRomDeg?: number;
        repAnglesDeg?: number[];
        accuracyPercent?: number;
        detailedScoreOutOf10?: number;
        completedReps?: number;
        sourceSessionId?: string;
      },
    ) => {
      if (!authenticatedPatient || !overviewScheduleState) return;
      const sessionExercises = resolveFrozenRehabSessionExercises({
        trainingStage,
        frozenExercises: frozenRehabExercisesRef.current,
        livePrescribedExercises: prescribedOptions,
      });
      const prevIds = completedTodayExerciseIdsRef.current;
      const nextIds = prevIds.includes(ex.exercise_id)
        ? prevIds
        : [...prevIds, ex.exercise_id];
      completedTodayExerciseIdsRef.current = nextIds;
      setCompletedTodayExerciseIds(nextIds);
      const allDoneNow = isRehabSessionCompleteForFrozenList({
        nextCompletedExerciseIds: nextIds,
        frozenSessionExercises: sessionExercises,
      });
      if (allDoneNow) {
        markDailyRehabDone();
      }
      const repAngles = Array.isArray(metrics?.repAnglesDeg)
        ? metrics!.repAnglesDeg.filter((v) => typeof v === 'number' && Number.isFinite(v) && v > 0)
        : [];
      const repSummary = summarizeCompletedRepRomMetrics({
        repAnglesDeg: repAngles,
        targetRomDeg: ex.target_rom_deg,
        targetReps: ex.target_reps,
      });
      // Use real per-rep averaged ROM (e.g. Rep1 160 + Rep2 180 -> 170.0 deg) instead of fake 180 deg fallback
      const recordedRomDeg =
        repSummary.completedReps > 0
          ? repSummary.avgRomDeg
          : typeof metrics?.avgRomDeg === 'number' && metrics.avgRomDeg > 0
            ? Number(metrics.avgRomDeg.toFixed(1))
            : typeof metrics?.peakRomDeg === 'number' && metrics.peakRomDeg > 0
              ? Number(metrics.peakRomDeg.toFixed(1))
              : 0;
      const completedReps =
        repSummary.completedReps > 0
          ? Math.max(repSummary.completedReps, metrics?.completedReps ?? 0)
          : typeof metrics?.completedReps === 'number' && metrics.completedReps > 0
            ? metrics.completedReps
            : ex.target_reps;
      const realAccuracyPct =
        repSummary.completedReps > 0
          ? repSummary.accuracyPercent
          : typeof metrics?.accuracyPercent === 'number' && Number.isFinite(metrics.accuracyPercent)
            ? Math.round(Math.max(0, Math.min(100, metrics.accuracyPercent)))
            : recordedRomDeg > 0 && ex.target_rom_deg > 0
              ? Math.round(Math.max(0, Math.min(100, (recordedRomDeg / ex.target_rom_deg) * 100)))
              : 0;
      const realReplay = repSummary.kinematicsReplay;
      const realFeedback =
        repSummary.repBreakdownTextTh ||
        `ฝึกท่า ${ex.name_th} (${completedReps} ครั้ง • องศาเฉลี่ย ${recordedRomDeg.toFixed(1)}° / เป้า ${ex.target_rom_deg}° • ความแม่นยำ ${realAccuracyPct}%)`;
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
          accuracyPercent: realAccuracyPct,
          maxRomDeg: recordedRomDeg,
          targetReps: ex.target_reps,
          targetRomDeg: ex.target_rom_deg,
          sourceSessionId: metrics?.sourceSessionId,
          painStopTriggered: false,
          aiFeedback: realFeedback,
          kinematicsReplay: realReplay,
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
          accuracyPercent: realAccuracyPct,
          maxRomDeg: recordedRomDeg,
          painStopTriggered: false,
          aiFeedback: realFeedback,
          kinematicsReplay: realReplay,
          createdAt: new Date().toISOString(),
        };
        setLiveKioskSessions((prev) => [localFallback, ...prev]);
      }
    };

    if (isPoseTestMode) {
      return (
        <div
          key="kiosk-pose-test"
          className="arcade-arena-bg animate-view-enter h-[100dvh] max-h-[100dvh] w-full overflow-hidden flex flex-col"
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
          className="arcade-arena-bg animate-view-enter min-h-screen p-4"
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleExitToLogin}
              className="btn-arcade-glass rounded-xl px-4 py-2 text-xs font-extrabold cursor-pointer"
            >
              {kc.backToLogin}
            </button>
            <button
              type="button"
              onClick={() => setKioskMode('rehab')}
              className="btn-arcade-cyan rounded-xl px-4 py-2 text-xs font-black cursor-pointer"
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

      const withOwnerLock = (node: React.ReactNode) => (
        <TouchlessOwnerBiometricsContext.Provider value={touchlessOwnerBiometrics}>
          {node}
        </TouchlessOwnerBiometricsContext.Provider>
      );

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
        return withOwnerLock(
          <KioskCompletedTodayScreen
            lang={lang}
            completedHeaderBadge={kc.completedHeaderBadge}
            patientLabel={kc.patientLabel}
            patientFullName={authenticatedPatient.patient.fullName}
            patientHn={authenticatedPatient.patient.hn}
            backToStandbyLabel={kc.backToStandby}
            completedDailyLimitBadge={kc.completedDailyLimitBadge(todaySchedule.todayIso)}
            completedHeading={kc.completedHeading(authenticatedPatient.patient.fullName)}
            completedDescPart1={kc.completedDescPart1}
            completedDescLimit={kc.completedDescLimit}
            completedDescPart2={kc.completedDescPart2}
            completedNextAppt={kc.completedNextAppt(todaySchedule.nextAppointmentAfterToday)}
            doneTodayTag={kc.doneTodayTag}
            retestButtonLabel={getRetestPostureButtonLabel(lang)}
            todayIso={todaySchedule.todayIso}
            todayExercises={todayExercises}
            kioskUnifiedProgress={kioskUnifiedProgress}
            kioskPatientSummaryReport={kioskPatientSummaryReport}
            showPatientSummaryModal={showPatientSummaryModal}
            onOpenSummaryModal={() => setShowPatientSummaryModal(true)}
            onCloseSummaryModal={() => setShowPatientSummaryModal(false)}
            onStartAnotherRound={handleRetestPosture}
            onExitToStandby={handleExitToStandby}
            renderLangSwitcher={() =>
              renderKioskLangSwitcher((next) =>
                getKioskOverviewVoiceNarration(next, {
                  status: 'completed_today',
                  fullName: authenticatedPatient.patient.fullName,
                }),
              )
            }
          />,
        );
      }

      if (!hasAppointmentToday && !allowRestDayPractice && !bypassDailyLimit) {
        return (
          <div
            key="kiosk-rest-day"
            className="arcade-arena-bg animate-view-enter relative h-[100dvh] max-h-[100dvh] w-full overflow-hidden flex flex-col text-white"
          >
            <ArcadeAmbientBackdrop intensity="vibrant" />
            <div className="relative z-20 shrink-0 bg-[#071430]/90 backdrop-blur-xl px-4 sm:px-6 py-3 text-white flex flex-wrap items-center justify-between gap-3 text-base sm:text-lg shadow-lg border-b border-cyan-400/35">
              <div className="arcade-energy-rail absolute inset-x-0 top-0 h-1" aria-hidden="true" />
              <div className="flex flex-wrap items-center gap-2.5 font-extrabold">
                <DrTechCareLogo variant="icon" className="h-9 w-9 rounded-xl bg-cyan-500/20 p-0.5 ring-2 ring-cyan-300/60 shadow-sm" />
                <span className="px-3.5 py-1 rounded-full bg-amber-500/25 text-amber-200 border border-amber-400/50 text-sm sm:text-base font-black">
                  {kc.restHeaderBadge}
                </span>
                <span className="font-display text-base sm:text-xl text-white">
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
                  className="btn-arcade-glass rounded-2xl px-4 py-2 text-base sm:text-lg font-extrabold cursor-pointer"
                >
                  {kc.backToLogin}
                </button>
              </div>
            </div>
            <div className="relative z-10 flex-1 flex items-start sm:items-center justify-center p-3 sm:p-6 md:p-8 overflow-y-auto">
              <div className="arcade-glass-panel relative overflow-hidden w-[96vw] max-w-5xl rounded-[36px] border-[3px] border-amber-400/75 p-6 sm:p-10 md:p-12 text-center animate-popup-spring">
                <div className="arcade-energy-rail absolute inset-x-0 top-0 h-1.5" aria-hidden="true" />
                <div className="flex flex-col items-center justify-center mb-8">
                  <DrTechCareMascot pose="encouraging" size="lg" className="scale-125 sm:scale-150 my-4 drop-shadow-[0_14px_30px_rgba(251,191,36,0.4)]" />
                </div>
                <span className="inline-flex items-center gap-3 px-7 py-3 rounded-full bg-amber-500/20 border-2 border-amber-400/65 text-amber-200 text-xl sm:text-2xl md:text-3xl font-black mb-6 shadow-[0_0_24px_rgba(245,158,11,0.3)]">
                  <Leaf className="w-7 h-7 sm:w-8 sm:h-8 text-amber-300 shrink-0" />
                  <span>{kc.scheduleCheckBadge(todaySchedule.todayIso)}</span>
                </span>
                <h1 className="font-display arcade-title-glow text-4xl sm:text-5xl md:text-6xl font-black text-white leading-tight">
                  {kc.restHeading(authenticatedPatient.patient.fullName)}
                </h1>
                <p className="text-2xl sm:text-3xl font-bold text-cyan-100/90 mt-6 leading-relaxed">
                  {kc.restDesc(todaySchedule.todayIso)}
                  <br />
                  <span className="inline-block mt-4 rounded-2xl border border-emerald-400/50 bg-emerald-500/20 px-5 py-2 font-black text-emerald-200 text-2xl sm:text-4xl">
                    {kc.nextApptLabel(todaySchedule.nextAppointmentAfterToday || todaySchedule.nextAppointmentDate)}
                  </span>
                </p>
                <div className="mt-10 flex flex-col gap-5">
                  <button
                    type="button"
                    onClick={handleExitToLogin}
                    className="btn-arcade-emerald btn-primary-sheen btn-game-3d-emerald w-full py-7 sm:py-8 px-8 rounded-3xl font-display font-black text-2xl sm:text-4xl cursor-pointer"
                  >
                    {kc.backToLogin}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAllowRestDayPractice(true);
                      enterRehabExercisesStage(prescribedOptions);
                    }}
                    className="btn-arcade-glass btn-game-3d-white w-full py-6 sm:py-7 px-8 rounded-3xl font-display text-xl sm:text-3xl font-black cursor-pointer"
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
        const totalActivitiesCount = kioskUnifiedProgress?.overall.totalActivities ?? 0;
        const playerLevel = Math.max(1, 1 + Math.floor(totalActivitiesCount / 3));
        const playerXp = totalActivitiesCount * 120 + todayExercises.length * 50;
        return withOwnerLock(
          <div
            key="kiosk-overview"
            className="arcade-arena-bg animate-view-enter relative h-[100dvh] max-h-[100dvh] w-full overflow-hidden flex flex-col text-white"
          >
            <ArcadeAmbientBackdrop intensity="vibrant" />
            <div className="relative z-20 shrink-0 bg-[#071430]/90 backdrop-blur-xl px-4 sm:px-6 py-3 text-white flex flex-wrap items-center justify-between gap-3 text-base sm:text-lg shadow-lg border-b border-cyan-400/35">
              <div className="arcade-energy-rail absolute inset-x-0 top-0 h-1" aria-hidden="true" />
              <div className="flex flex-wrap items-center gap-2.5 font-extrabold">
                <DrTechCareLogo variant="icon" className="h-9 w-9 rounded-xl bg-cyan-500/20 p-0.5 ring-2 ring-cyan-300/60 shadow-sm" />
                <span className="px-3.5 py-1 rounded-full bg-emerald-500/25 border border-emerald-300/55 text-emerald-200 text-sm sm:text-base font-black">
                  {kc.scheduledHeaderBadge}
                </span>
                <span className="font-display text-base sm:text-xl text-white">
                  {kc.patientLabel} {authenticatedPatient.patient.fullName} (HN: {authenticatedPatient.patient.hn})
                </span>
                <ArcadePlayerHudBadge level={playerLevel} xp={playerXp} compact />
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                {renderKioskLangSwitcher((next) =>
                  getKioskOverviewVoiceNarration(next, {
                    status: 'scheduled_today',
                    fullName: authenticatedPatient.patient.fullName,
                    handSide: overviewStartHandSide,
                  }),
                )}
                <button
                  type="button"
                  onClick={handleExitToLogin}
                  className="btn-arcade-glass rounded-2xl px-4 py-2 text-base sm:text-lg font-extrabold cursor-pointer"
                >
                  {kc.backToLogin}
                </button>
              </div>
            </div>
            <div className="relative z-10 flex-1 min-h-0 flex items-start justify-center p-2.5 sm:p-4 overflow-hidden">
              <div
                data-testid="kiosk-overview-program-card"
                className="arcade-glass-panel relative w-[96vw] max-w-5xl h-full max-h-full rounded-[32px] border-[3px] border-emerald-400/65 p-4 sm:p-7 animate-popup-spring flex flex-col gap-4 overflow-hidden text-left"
              >
                <div className="arcade-energy-rail absolute inset-x-0 top-0 h-1.5" aria-hidden="true" />
                {/* Patient Greeting & Daily Quest Header */}
                <div className="shrink-0 flex flex-col sm:flex-row sm:items-center gap-4">
                  <DrTechCareMascot pose="greeting" size="lg" className="drop-shadow-[0_12px_26px_rgba(34,211,238,0.4)]" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 mb-2">
                      <span className="game-badge-shimmer relative overflow-hidden inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-gradient-to-r from-emerald-500/25 to-cyan-500/25 border-2 border-emerald-400/60 text-emerald-100 text-base sm:text-lg font-black">
                        <Calendar className="w-5 h-5 text-emerald-300" />
                        <span>{kc.scheduledCountBadge(todaySchedule.todayIso, todayExercises.length)}</span>
                      </span>
                      <span className="inline-flex items-center gap-1 px-4 py-1.5 rounded-full bg-amber-500/20 border border-amber-300/60 text-amber-200 text-sm sm:text-base font-black tracking-wide">
                        DAILY REHAB QUEST
                      </span>
                    </div>
                    <h1 className="font-display arcade-title-glow text-3xl sm:text-4xl md:text-5xl font-black text-white leading-snug">
                      {kc.scheduledHeading(authenticatedPatient.patient.fullName)}
                    </h1>
                    <p className="text-lg sm:text-xl text-cyan-200/90 font-mono font-bold mt-1">
                      {kc.scheduledSub(authenticatedPatient.patient.hn, todaySchedule.todayIso)}
                    </p>
                  </div>
                </div>

                {kioskUnifiedProgress && kioskUnifiedProgress.overall.totalActivities > 0 && (
                  <div
                    data-testid="kiosk-overview-unified-summary"
                    className={`shrink-0 rounded-2xl border-2 p-4 text-left space-y-2 ${
                      kioskUnifiedProgress.overall.verdict.tone === 'emerald'
                        ? 'border-emerald-400/55 bg-emerald-950/55'
                        : kioskUnifiedProgress.overall.verdict.tone === 'amber'
                          ? 'border-amber-400/55 bg-amber-950/55'
                          : 'border-cyan-400/55 bg-cyan-950/55'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center rounded-full px-3.5 py-1 text-sm sm:text-base font-black text-slate-950 ${
                          kioskUnifiedProgress.overall.verdict.tone === 'emerald'
                            ? 'bg-emerald-400'
                            : kioskUnifiedProgress.overall.verdict.tone === 'amber'
                              ? 'bg-amber-400'
                              : 'bg-cyan-400'
                        }`}
                      >
                        {kioskUnifiedProgress.overall.verdict.badgeTh}
                      </span>
                      <div className="flex items-center gap-2.5">
                        {kioskUnifiedProgress.overall.combinedScorePct !== null && (
                          <span className="text-sm sm:text-base font-black text-white">
                            คะแนนรวมซิงก์ {kioskUnifiedProgress.overall.combinedScorePct.toFixed(1)}%
                          </span>
                        )}
                        {kioskPatientSummaryReport && (
                          <button
                            type="button"
                            onClick={() => setShowPatientSummaryModal(true)}
                            className="btn-arcade-cyan btn-tactile inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-sm sm:text-base font-black cursor-pointer"
                          >
                            <Calendar className="h-4 w-4" />
                            <span>กราฟเทียบครั้งก่อน</span>
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="font-display text-lg sm:text-xl font-black text-white leading-tight">
                      {kioskUnifiedProgress.overall.verdict.headlineTh}
                    </p>
                    <p className="text-sm sm:text-base font-semibold text-cyan-100/90 line-clamp-2">
                      {kioskUnifiedProgress.overall.verdict.detailTh} • {kioskUnifiedProgress.overall.verdict.adviceTh}
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="rounded-xl bg-slate-950/60 border border-emerald-400/35 px-3.5 py-2.5 text-sm sm:text-base">
                        <div className="font-black text-emerald-300 truncate">
                          กายภาพบำบัด ({kioskUnifiedProgress.rehab.verdict.badgeTh})
                        </div>
                        <div className="font-bold text-white truncate">
                          {kioskUnifiedProgress.rehab.totalVisits > 0
                            ? `ระดับ ${kioskUnifiedProgress.rehab.latestScore0To6}/6 • ROM ${kioskUnifiedProgress.rehab.latestRomDeg?.toFixed(1)}°`
                            : 'รอข้อมูลฝึกกายภาพ'}
                        </div>
                      </div>
                      <div className="rounded-xl bg-slate-950/60 border border-violet-400/35 px-3.5 py-2.5 text-sm sm:text-base">
                        <div className="font-black text-violet-300 truncate">
                          มินิเกมฝึกสมอง ({kioskUnifiedProgress.minigame.verdict.badgeTh})
                        </div>
                        <div className="font-bold text-white truncate">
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
                    <div className="shrink-0 rounded-2xl border border-cyan-400/40 bg-slate-950/65 px-5 py-3.5 text-left">
                      <GameXpProgressBar
                        value={completedQuestCount}
                        max={todayExercises.length}
                        label="ความคืบหน้าภารกิจฟื้นฟูประจำวัน"
                        badgeText={`${completedQuestCount}/${todayExercises.length} ท่า • รางวัล +${totalQuestXp} XP`}
                        tone="emerald"
                        surface="dark"
                      />
                    </div>
                  );
                })()}

                {/* Full-Width Collectible Holographic Quest List */}
                <div className="flex-1 min-h-0 space-y-3.5 text-left overflow-y-auto pr-1 animate-stagger-children">
                  {todayExercises.map((item, idx) => {
                    const isDone = item.status === 'COMPLETED' || completedTodayExerciseIds.includes(item.id);
                    const questXp = Math.max(1, item.sets) * Math.max(1, item.reps) * 10;
                    return (
                      <div
                        key={item.id}
                        className={`arcade-holo-card game-card-surface rounded-2xl px-5 py-4 sm:px-6 sm:py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 ${
                          isDone ? 'border-emerald-400/75' : 'border-cyan-400/40'
                        }`}
                      >
                        <div className="flex items-start sm:items-center gap-4 min-w-0 flex-1">
                          <span
                            className={`shrink-0 w-11 h-11 sm:w-12 sm:h-12 rounded-2xl text-slate-950 text-lg sm:text-2xl font-black flex items-center justify-center shadow-[0_0_16px_rgba(34,211,238,0.45)] ${
                              isDone
                                ? 'bg-gradient-to-br from-emerald-300 to-teal-400'
                                : 'bg-gradient-to-br from-cyan-300 via-sky-400 to-emerald-300'
                            }`}
                          >
                            {idx + 1}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="font-display text-lg sm:text-2xl font-black text-white leading-snug">
                              {lang === 'en' ? item.nameEn : item.nameTh}
                            </p>
                            <div className="flex flex-wrap items-center gap-2 mt-1.5">
                              <span className="inline-block px-3 py-1 rounded-lg bg-cyan-500/20 text-cyan-200 border border-cyan-400/40 text-sm sm:text-base font-bold">
                                {item.targetJoint}
                              </span>
                              <span className="inline-block px-3 py-1 rounded-lg bg-slate-900/80 text-slate-200 border border-slate-600/60 text-sm sm:text-base font-bold">
                                {kc.holdSecTag(item.holdSec)}
                              </span>
                              <span className="inline-block px-3 py-1 rounded-lg bg-amber-500/20 text-amber-200 border border-amber-400/50 text-sm sm:text-base font-black">
                                +{questXp} XP
                              </span>
                              {isDone && (
                                <span className="inline-block px-3 py-1 rounded-lg bg-emerald-500/25 text-emerald-200 border border-emerald-400/55 text-sm sm:text-base font-extrabold">
                                  {kc.doneTag}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                        <span className="shrink-0 self-start sm:self-center rounded-2xl bg-emerald-500/20 border-2 border-emerald-400/60 px-4 sm:px-5 py-2 sm:py-2.5 text-base sm:text-xl font-black text-emerald-200 shadow-[0_0_18px_-6px_rgba(52,211,153,0.5)]">
                          {item.activityType === 'minigame'
                            ? `${item.minigameQuestionCount ?? overviewScheduleState.prescribedMinigameQuestionCount} ข้อ`
                            : kc.setsRepsTag(item.sets, item.reps)}
                        </span>
                      </div>
                    );
                  })}
                </div>

                {/* Primary Touchless Randomized Left/Right Hand-Raise Start Action & Secondary Footer */}
                <div className="shrink-0 pt-3 border-t border-cyan-400/25 space-y-3">
                  <KioskOverviewTouchlessStart
                    lang={lang}
                    targetSide={overviewStartHandSide}
                    paused={showPatientSummaryModal}
                    onStartRehab={() => {
                      stopKioskOverviewSpeech();
                      if (overviewScheduleState.isMinigameOnlyToday) {
                        setTrainingStage('minigame');
                      } else {
                        enterRehabExercisesStage(prescribedOptions);
                      }
                    }}
                    onReshuffleSide={() =>
                      setOverviewStartHandSide((prev) => (prev === 'left' ? 'right' : 'left'))
                    }
                    renderStartButton={({ session, layerKey, targetSide, highlighted, copy }) => (
                      <button
                        type="button"
                        data-testid="kiosk-overview-start-rehab-btn"
                        data-hand-gesture={targetSide}
                        onClick={() => {
                          stopKioskOverviewSpeech();
                          if (overviewScheduleState.isMinigameOnlyToday) {
                            setTrainingStage('minigame');
                          } else {
                            enterRehabExercisesStage(prescribedOptions);
                          }
                        }}
                        className={`relative overflow-hidden btn-game-3d-emerald btn-primary-sheen w-full py-5 sm:py-6 px-6 sm:px-8 rounded-3xl font-display text-xl sm:text-2xl md:text-3xl font-black cursor-pointer transition-all ${
                          targetSide === 'left' ? 'btn-arcade-cyan' : 'btn-arcade-emerald'
                        } ${highlighted ? getTouchlessGestureCopy(targetSide, lang).activeRingClass : ''}`}
                      >
                        <TouchlessGestureProgressFill
                          gesture={targetSide}
                          layerKey={layerKey}
                          session={session}
                          onDark
                        />
                        <span className="relative z-10 flex flex-wrap items-center justify-between gap-3 w-full">
                          <span className="inline-flex items-center gap-3 min-w-0 text-left">
                            <span>{copy.buttonLabel}</span>
                            <ArrowRight className="w-7 h-7 sm:w-8 sm:h-8 shrink-0" />
                          </span>
                          <TouchlessGestureBadge
                            gesture={targetSide}
                            layerKey={layerKey}
                            session={session}
                            lang={lang}
                            onDark
                          />
                        </span>
                      </button>
                    )}
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex-1 min-w-0 rounded-2xl border border-violet-400/45 bg-violet-950/50 px-4 py-2.5 text-sm sm:text-base font-extrabold text-violet-100">
                      {kc.finalStepBanner} ({overviewScheduleState.prescribedMinigameQuestionCount} ข้อ)
                    </div>
                    <button
                      type="button"
                      onClick={handleExitToLogin}
                      className="btn-arcade-glass btn-game-3d-white shrink-0 py-2.5 px-5 rounded-2xl text-sm sm:text-base font-black cursor-pointer"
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
                enableHandGestures
                lang={lang}
              />
            )}
          </div>,
        );
      }

      if (trainingStage === 'rehab_exercises') {
        return (
          <div
            key="kiosk-rehab-exercises"
            className="arcade-arena-bg animate-view-enter h-[100dvh] max-h-[100dvh] w-full overflow-hidden flex flex-col"
          >
            <SmartRehabKioskUI
              patient={rehabPatientProp}
              ownerBiometrics={authenticatedPatient.biometricTemplate ?? null}
              prescribedExercises={activeRehabSessionExercises}
              isStaffAuthorized={Boolean(
                currentUser && (currentUser.role === 'super_admin' || currentUser.role === 'pt'),
              )}
              onBackToOverview={() => {
                frozenRehabExercisesRef.current = null;
                setFrozenRehabExercises(null);
                setTrainingStage('overview');
              }}
              onSkipToMinigame={() => {
                frozenRehabExercisesRef.current = null;
                setFrozenRehabExercises(null);
                setTrainingStage('minigame');
              }}
              onExerciseCompleted={handleExerciseCompleted}
              onAllExercisesCompleted={() => {
                markDailyRehabDone();
                frozenRehabExercisesRef.current = null;
                setFrozenRehabExercises(null);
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

      return withOwnerLock(
        <div
          key="kiosk-minigame"
          className="arcade-arena-bg animate-view-enter relative h-[100dvh] max-h-[100dvh] w-full overflow-hidden flex flex-col text-white"
        >
          <ArcadeAmbientBackdrop intensity="subtle" />
          <div className="relative z-20 shrink-0 bg-[#071430]/92 backdrop-blur-xl px-4 sm:px-6 py-3 text-white flex flex-wrap items-center justify-between gap-3 text-base sm:text-lg shadow-lg border-b border-violet-400/40">
            <div className="arcade-energy-rail absolute inset-x-0 top-0 h-1" aria-hidden="true" />
            <div className="flex flex-wrap items-center gap-2.5 font-extrabold">
              <DrTechCareLogo variant="icon" className="h-9 w-9 rounded-xl bg-violet-500/25 p-0.5 ring-2 ring-violet-300/60 shadow-sm" />
              <span className="px-3.5 py-1 rounded-full bg-violet-500/30 border border-violet-300/60 text-violet-100 text-sm sm:text-base font-black">
                {kc.minigameHeaderBadge}
              </span>
              <span className="font-display text-base sm:text-xl text-white">
                {kc.patientLabel} {authenticatedPatient.patient.fullName} (HN: {authenticatedPatient.patient.hn})
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              {renderKioskLangSwitcher()}
              {!hasCompletedRehabToday && !overviewScheduleState.isMinigameOnlyToday ? (
                <button
                  type="button"
                  onClick={() => enterRehabExercisesStage(prescribedOptions)}
                  className="btn-arcade-glass rounded-2xl px-4 py-2 text-base sm:text-lg font-extrabold cursor-pointer"
                >
                  {kc.backToExercisesBtn}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setTrainingStage('overview')}
                  className="btn-arcade-glass rounded-2xl px-4 py-2 text-base sm:text-lg font-extrabold cursor-pointer"
                >
                  {kc.viewSummaryBtn}
                </button>
              )}
              <button
                type="button"
                onClick={handleExitToLogin}
                className="btn-arcade-emerald rounded-2xl px-4 py-2 text-base sm:text-lg font-black cursor-pointer"
              >
                {kc.backToLogin}
              </button>
            </div>
          </div>
          <div className="relative z-10 flex-1 min-h-0 flex flex-col gap-2 p-2.5 overflow-y-auto overflow-x-hidden">
            <div className="shrink-0 rounded-2xl border border-violet-400/50 bg-gradient-to-r from-[#171c4a]/90 via-[#0e2654]/90 to-[#09324b]/90 px-4 py-2 text-cyan-100 text-base sm:text-lg font-extrabold flex flex-wrap items-center justify-between gap-2 shadow-md animate-toast-in">
              <span>{kc.minigameBanner}</span>
              <span
                data-testid="kiosk-minigame-question-count-badge"
                className="rounded-full bg-gradient-to-r from-violet-500 to-cyan-500 px-3.5 py-0.5 text-sm sm:text-base font-black text-white shadow-sm whitespace-nowrap"
              >
                {overviewScheduleState.prescribedMinigameQuestionCount} ข้อ
              </span>
            </div>
            <PhysicalCardGame
              patientName={`${authenticatedPatient.patient.fullName} (${authenticatedPatient.patient.hn})`}
              patientId={authenticatedPatient.patient.id}
              previousMinigameSessions={liveKioskSessions}
              questionCount={overviewScheduleState.prescribedMinigameQuestionCount}
              allowReplay={false}
              onSessionFinished={saveTrainingSession}
              onComplete={() => {
                markDailyRehabDone();
                setShowPatientSummaryModal(true);
                setTrainingStage('overview');
              }}
            />
          </div>
        </div>,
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
