import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Brain,
  Calendar,
  Check,
  CheckCircle2,
  Printer,
  Sparkles,
  Star,
  TrendingUp,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { ClinicalLang } from '@drtechcares/clinical-i18n';
import { DrTechCareMascot } from './DrTechCareMascot';
import {
  buildTtsProxyUrl,
  pickSpeechVoice,
  sanitizeSpeechText,
} from './VoiceCoachBanner';
import {
  TouchlessGestureBadge,
  TouchlessGestureProgressFill,
  TouchlessHandStatusBanner,
  useTouchlessHandActionSession,
  type TouchlessHandActionSessionHandle,
} from './TouchlessHandActionBar';
import {
  assignSingleHandPriorityGestures,
  getTouchlessGestureCopy,
  type TouchlessHandGesture,
} from '../lib/touchlessHandActionController';
import { readStoredKioskVoiceMuted } from '@drtechcares/kiosk-input';
import type {
  PatientProgressSummaryReport,
  ProgressVerdictTone,
} from '../utils/unifiedRehabMinigameSummary';

export type SummaryModalHandActionId = 'read_aloud' | 'print_summary' | 'close_modal';

export interface SummaryModalHandActionBridge {
  readAloud: () => void;
  printSummary: () => void;
  closeModal: () => void;
}

export interface PatientProgressSummaryModalProps {
  open?: boolean;
  variant?: 'modal' | 'embedded';
  report: PatientProgressSummaryReport;
  onClose?: () => void;
  closeLabelTh?: string;
  /** Enable touchless randomized hand-raise triggers for all modal buttons (used on Kiosk). */
  enableHandGestures?: boolean;
  /** Optional already-warm hand-action session shared from Kiosk Completed Screen for 0ms camera handoff. */
  externalHandSession?: TouchlessHandActionSessionHandle | null;
  /** Layer key matching `externalHandSession.activeLayerKey` (default `'summary_modal'`). */
  handLayerKey?: string;
  /** Optional externally randomized gesture map for the modal's buttons. */
  handGestureAssignments?: Partial<Record<SummaryModalHandActionId, TouchlessHandGesture>>;
  /** Optional callback to reshuffle externally owned gesture assignments. */
  onReshuffleHandGestures?: () => void;
  /** Optional ref populated with live action callbacks so a shared parent session can invoke them directly. */
  actionBridgeRef?: React.MutableRefObject<SummaryModalHandActionBridge | null>;
  lang?: ClinicalLang;
}

interface HeroToneTheme {
  bannerClass: string;
  pillClass: string;
  ringTrack: string;
  ringStroke: string;
  ringTextClass: string;
  ringBadgeBg: string;
}

function resolveHeroToneTheme(tone: ProgressVerdictTone): HeroToneTheme {
  switch (tone) {
    case 'amber':
      return {
        bannerClass:
          'border-amber-200/90 bg-gradient-to-r from-[#FFF8E6] via-[#FFFBEB] to-[#FEF3C7]/75',
        pillClass: 'bg-amber-600 text-white',
        ringTrack: '#FDE68A',
        ringStroke: '#D97706',
        ringTextClass: 'text-amber-800',
        ringBadgeBg: 'bg-amber-600',
      };
    case 'sky':
      return {
        bannerClass:
          'border-sky-200/90 bg-gradient-to-r from-[#E8F6FE] via-[#F0F9FF] to-[#E6F8F5]',
        pillClass: 'bg-[#0F4C81] text-white',
        ringTrack: '#BAE6FD',
        ringStroke: '#0284C7',
        ringTextClass: 'text-[#0F4C81]',
        ringBadgeBg: 'bg-[#0F4C81]',
      };
    case 'indigo':
      return {
        bannerClass:
          'border-indigo-200/90 bg-gradient-to-r from-[#EEF2FF] via-[#F5F3FF] to-[#ECFEFF]',
        pillClass: 'bg-indigo-600 text-white',
        ringTrack: '#C7D2FE',
        ringStroke: '#4F46E5',
        ringTextClass: 'text-indigo-800',
        ringBadgeBg: 'bg-indigo-600',
      };
    default:
      return {
        bannerClass:
          'border-emerald-200/90 bg-gradient-to-r from-[#E4F9EE] via-[#EDFCF4] to-[#E6F8F0]',
        pillClass: 'bg-[#1D7F62] text-white',
        ringTrack: '#C6EFE0',
        ringStroke: '#1D8465',
        ringTextClass: 'text-[#156C52]',
        ringBadgeBg: 'bg-[#1D8465]',
      };
  }
}

function formatScoreOutOf10Display(score: number): string {
  return Number.isInteger(score) ? `${score}` : score.toFixed(1);
}

function resolveScoreTierLabel(score: number | null): string {
  if (score === null) return 'รอข้อมูลการฝึก';
  if (score >= 8) return 'ทำได้ดีมาก';
  if (score >= 6) return 'อยู่ในเกณฑ์ดี';
  return 'พัฒนาต่อได้อีก';
}

function resolveHeroHeadline(report: PatientProgressSummaryReport): string {
  if (report.overallProgressPct >= 85 && report.weeklyGoalMet) {
    return 'เยี่ยมมาก! ฝึกครบตามเป้าแล้ว';
  }
  if (report.overallVerdict.code === 'IMPROVED' && report.weeklyGoalMet) {
    return 'เยี่ยมมาก! ฝึกครบตามเป้าแล้ว';
  }
  if (report.overallVerdict.code === 'IMPROVED') {
    return 'เยี่ยมมาก! พัฒนาการดีขึ้นชัดเจน';
  }
  if (report.overallVerdict.code === 'STABLE' && report.weeklyGoalMet) {
    return 'ทำได้ดีมาก! ฝึกครบตามเป้าแล้ว';
  }
  return report.overallVerdict.headlineTh;
}

function resolveHeroSubBadge(report: PatientProgressSummaryReport): string {
  if (report.overallVerdict.code === 'IMPROVED') {
    return 'พัฒนาการดีขึ้นกว่าครั้งก่อน';
  }
  return report.overallVerdict.badgeTh;
}

export function PatientProgressSummaryModal({
  open = true,
  variant = 'modal',
  report,
  onClose,
  closeLabelTh = 'ปิดหน้าต่าง',
  enableHandGestures = false,
  externalHandSession = null,
  handLayerKey = 'summary_modal',
  handGestureAssignments,
  onReshuffleHandGestures,
  actionBridgeRef,
  lang = 'th',
}: PatientProgressSummaryModalProps) {
  const uid = useId().replace(/:/g, '');
  const [isSpeaking, setIsSpeaking] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const playbackTokenRef = useRef(0);

  const availableActionIds = useMemo<SummaryModalHandActionId[]>(
    () => (onClose ? ['close_modal', 'read_aloud', 'print_summary'] : ['read_aloud', 'print_summary']),
    [onClose],
  );
  const [internalGestures, setInternalGestures] = useState<
    Partial<Record<SummaryModalHandActionId, TouchlessHandGesture>>
  >(() => assignSingleHandPriorityGestures(availableActionIds));

  // Freshly randomize single-hand priority button gestures every time the modal opens
  const prevOpenRef = useRef(open);
  useEffect(() => {
    if (open && !prevOpenRef.current && enableHandGestures && !handGestureAssignments) {
      setInternalGestures(assignSingleHandPriorityGestures(availableActionIds));
    }
    prevOpenRef.current = open;
  }, [open, enableHandGestures, handGestureAssignments, availableActionIds]);

  const effectiveGestures = handGestureAssignments ?? internalGestures;
  const activeHandGesturesEnabled = Boolean(enableHandGestures && variant === 'modal' && open);
  const allowedModalGestures = useMemo<TouchlessHandGesture[]>(() => {
    const out: TouchlessHandGesture[] = [];
    for (const id of availableActionIds) {
      const g = effectiveGestures[id];
      if (g && !out.includes(g)) out.push(g);
    }
    return out;
  }, [availableActionIds, effectiveGestures]);

  const stopVoice = useCallback(() => {
    playbackTokenRef.current += 1;
    if (audioRef.current) {
      try {
        audioRef.current.onended = null;
        audioRef.current.onerror = null;
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      } catch {
        // Ignore audio reset errors
      }
      audioRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore unavailable speechSynthesis
      }
    }
    setIsSpeaking(false);
  }, []);

  useEffect(() => {
    return () => {
      stopVoice();
    };
  }, [stopVoice]);

  const handleToggleReadAloud = useCallback(() => {
    if (isSpeaking) {
      stopVoice();
      return;
    }
    const cleanText = sanitizeSpeechText(report.voiceSummaryTh);
    if (!cleanText || typeof window === 'undefined') return;
    stopVoice();
    const token = playbackTokenRef.current;
    setIsSpeaking(true);

    let fallbackTriggered = false;
    const fallbackWebSpeech = () => {
      if (fallbackTriggered || playbackTokenRef.current !== token) return;
      fallbackTriggered = true;
      if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
        if (playbackTokenRef.current === token) {
          setIsSpeaking(false);
        }
        return;
      }
      try {
        const synth = window.speechSynthesis;
        const utter = new SpeechSynthesisUtterance(cleanText);
        utter.lang = 'th-TH';
        const matched = pickSpeechVoice(synth.getVoices(), 'th-TH');
        if (matched) utter.voice = matched;
        utter.rate = 0.90;
        utter.pitch = 1.0;
        utter.onend = () => {
          if (playbackTokenRef.current === token) setIsSpeaking(false);
        };
        utter.onerror = () => {
          if (playbackTokenRef.current === token) setIsSpeaking(false);
        };
        synth.speak(utter);
      } catch {
        if (playbackTokenRef.current === token) setIsSpeaking(false);
      }
    };

    if (typeof Audio !== 'undefined') {
      try {
        const audio = new Audio(buildTtsProxyUrl(cleanText, 'th'));
        audio.playbackRate = 0.93;
        const pitchAudio = audio as HTMLAudioElement & {
          preservesPitch?: boolean;
          webkitPreservesPitch?: boolean;
        };
        if ('preservesPitch' in pitchAudio) pitchAudio.preservesPitch = true;
        if ('webkitPreservesPitch' in pitchAudio) pitchAudio.webkitPreservesPitch = true;
        audioRef.current = audio;
        audio.onended = () => {
          if (playbackTokenRef.current === token) setIsSpeaking(false);
        };
        audio.onerror = () => {
          if (playbackTokenRef.current !== token) return;
          fallbackWebSpeech();
        };
        const p = audio.play();
        if (p && typeof p.catch === 'function') {
          p.catch((err: unknown) => {
            if (playbackTokenRef.current !== token) return;
            const errName =
              err && typeof err === 'object' && 'name' in err
                ? String((err as { name: string }).name)
                : '';
            if (errName === 'AbortError') return;
            fallbackWebSpeech();
          });
        }
        return;
      } catch {
        // Fall through to Web Speech API
      }
    }
    fallbackWebSpeech();
  }, [isSpeaking, report.voiceSummaryTh, stopVoice]);

  const handlePrint = useCallback(() => {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  }, []);

  const handleCloseModal = useCallback(() => {
    stopVoice();
    onClose?.();
  }, [onClose, stopVoice]);

  // Expose live modal actions to shared parent hand-action controller (zero camera restart lag!)
  useEffect(() => {
    if (!actionBridgeRef) return;
    if (!open) {
      actionBridgeRef.current = null;
      return;
    }
    actionBridgeRef.current = {
      readAloud: handleToggleReadAloud,
      printSummary: handlePrint,
      closeModal: handleCloseModal,
    };
    return () => {
      actionBridgeRef.current = null;
    };
  }, [actionBridgeRef, open, handleToggleReadAloud, handlePrint, handleCloseModal]);

  const handleStandaloneTrigger = useCallback(
    (gesture: TouchlessHandGesture) => {
      if (effectiveGestures.close_modal === gesture && onClose) {
        handleCloseModal();
      } else if (effectiveGestures.print_summary === gesture) {
        handlePrint();
      } else if (effectiveGestures.read_aloud === gesture) {
        handleToggleReadAloud();
      }
    },
    [effectiveGestures, handleCloseModal, handlePrint, handleToggleReadAloud, onClose],
  );

  // Only start an internal camera session when touchless mode is enabled WITHOUT an already-warm parent session
  const internalHandSession = useTouchlessHandActionSession({
    enabled: Boolean(activeHandGesturesEnabled && !externalHandSession),
    activeLayerKey: handLayerKey,
    allowedGestures: allowedModalGestures,
    onTriggerGesture: handleStandaloneTrigger,
  });

  const activeHandSession = activeHandGesturesEnabled
    ? (externalHandSession ?? internalHandSession)
    : null;

  // Automatically read progress summary aloud gently when opened on the Kiosk (for seniors who cannot read)
  const autoReadFiredRef = useRef(false);
  useEffect(() => {
    if (!open || variant !== 'modal') {
      autoReadFiredRef.current = false;
      return;
    }
    if (!enableHandGestures || autoReadFiredRef.current || readStoredKioskVoiceMuted()) {
      return;
    }
    autoReadFiredRef.current = true;
    const timer = window.setTimeout(() => {
      if (!readStoredKioskVoiceMuted()) {
        handleToggleReadAloud();
      }
    }, 320);
    return () => {
      window.clearTimeout(timer);
    };
  }, [enableHandGestures, handleToggleReadAloud, open, variant]);

  const handleReshuffleModalGestures = useCallback(() => {
    if (onReshuffleHandGestures) {
      onReshuffleHandGestures();
    } else {
      setInternalGestures(assignSingleHandPriorityGestures(availableActionIds));
    }
  }, [availableActionIds, onReshuffleHandGestures]);

  const readAloudGesture = effectiveGestures.read_aloud;
  const printGesture = effectiveGestures.print_summary;
  const closeGesture = effectiveGestures.close_modal;

  const isGestureHighlighted = (gesture: TouchlessHandGesture | undefined): boolean =>
    Boolean(
      gesture &&
        activeHandSession &&
        activeHandSession.activeLayerKey === handLayerKey &&
        !activeHandSession.waitingForHandLower &&
        activeHandSession.detectedGesture === gesture,
    );

  if (variant === 'modal' && !open) return null;

  // Build grouped comparison bar chart data (Previous vs Latest for every exercise + optional Minigame)
  const hasRomBars = report.exerciseBars.length > 0;
  const maxBarRom = hasRomBars
    ? Math.max(
        180,
        Math.ceil(
          Math.max(
            ...report.exerciseBars.map((b) =>
              Math.max(b.currentRomDeg, b.previousRomDeg ?? 0, b.targetRomDeg),
            ),
            120,
          ) / 30,
        ) * 30,
      )
    : 180;

  const chartGroups: Array<{
    key: string;
    label: string;
    prevRatio: number | null;
    currRatio: number;
    prevLabel: string | null;
    currLabel: string;
    subCaption: string;
    captionTone: 'emerald' | 'violet' | 'amber';
    isMinigame: boolean;
  }> = report.exerciseBars.map((bar) => {
    const friendlyLabel = bar.shortLabelTh.startsWith('ท่า')
      ? bar.shortLabelTh
      : `ท่า${bar.shortLabelTh}`;
    let subCaption = `${bar.achievedPct.toFixed(0)}% เป้า`;
    let captionTone: 'emerald' | 'violet' | 'amber' = bar.achievedPct >= 80 ? 'emerald' : 'amber';
    if (bar.deltaDeg !== null) {
      if (bar.deltaDeg > 0) {
        subCaption = `+${bar.deltaDeg.toFixed(1)}° ดีขึ้น!`;
        captionTone = 'emerald';
      } else if (bar.deltaDeg < 0) {
        subCaption = `${bar.deltaDeg.toFixed(1)}° สู้ต่อนะ`;
        captionTone = 'amber';
      } else {
        subCaption = bar.achievedPct >= 95 ? 'ทำได้เต็มที่!' : 'คงระดับได้ดี';
        captionTone = 'emerald';
      }
    } else if (bar.achievedPct >= 95) {
      subCaption = 'ทำได้เต็มที่!';
      captionTone = 'emerald';
    }

    return {
      key: bar.exerciseCode,
      label: friendlyLabel,
      prevRatio:
        bar.previousRomDeg !== null ? Math.max(0, Math.min(1, bar.previousRomDeg / maxBarRom)) : null,
      currRatio: Math.max(0.05, Math.min(1, bar.currentRomDeg / maxBarRom)),
      prevLabel: bar.previousRomDeg !== null ? `${bar.previousRomDeg.toFixed(0)}°` : null,
      currLabel: `${bar.currentRomDeg.toFixed(0)}°`,
      subCaption,
      captionTone,
      isMinigame: false,
    };
  });

  if (report.minigameComparison.played && report.minigameComparison.currentAccuracyPct !== null) {
    const prevAcc = report.minigameComparison.previousAccuracyPct;
    const currAcc = report.minigameComparison.currentAccuracyPct;
    const deltaAcc = report.minigameComparison.deltaAccuracyPct;
    let mgSubCaption = `${report.minigameComparison.currentCorrect}/${report.minigameComparison.currentTotal} ข้อ`;
    let mgTone: 'emerald' | 'violet' | 'amber' = currAcc >= 75 ? 'violet' : 'amber';
    if (deltaAcc !== null) {
      if (deltaAcc > 0) {
        mgSubCaption = `+${deltaAcc}% เก่งขึ้นมาก!`;
        mgTone = 'violet';
      } else if (deltaAcc === 0) {
        mgSubCaption = currAcc >= 90 ? 'ทำได้ยอดเยี่ยม!' : 'เท่าเดิม';
        mgTone = 'violet';
      } else {
        mgSubCaption = `${deltaAcc}% ฝึกเพิ่มอีกนิด`;
        mgTone = 'amber';
      }
    } else if (currAcc >= 90) {
      mgSubCaption = 'ตอบถูกเกือบครบ!';
      mgTone = 'violet';
    }

    chartGroups.push({
      key: 'MINIGAME_COGNITIVE',
      label: 'เกมฝึกสมอง',
      prevRatio: prevAcc !== null ? Math.max(0, Math.min(1, prevAcc / 100)) : null,
      currRatio: Math.max(0.06, Math.min(1, currAcc / 100)),
      prevLabel: prevAcc !== null ? `${prevAcc}%` : null,
      currLabel: `${currAcc}%`,
      subCaption: mgSubCaption,
      captionTone: mgTone,
      isMinigame: true,
    });
  }

  const svgW = Math.max(660, chartGroups.length * 195 + 110);
  const svgH = 290;
  const padL = 62;
  const padR = 28;
  const padT = 44;
  const padB = 64;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;
  const groupW = chartGroups.length > 0 ? plotW / chartGroups.length : plotW;
  const barW = Math.min(62, Math.max(36, groupW * 0.28));
  const barGap = 14;

  const displayScoreOutOf10 =
    typeof report.avgScoreOutOf10 === 'number' && Number.isFinite(report.avgScoreOutOf10)
      ? Math.max(0, Math.min(10, report.avgScoreOutOf10))
      : report.avgScore0To6 !== null
        ? Math.max(0, Math.min(10, Math.round((report.avgScore0To6 / 6) * 100) / 10))
        : null;

  const peakRomDeg =
    report.exerciseBars.length > 0
      ? Math.max(
          ...report.exerciseBars.map((b) =>
            typeof b.maxRepRomDeg === 'number' && Number.isFinite(b.maxRepRomDeg)
              ? Math.max(b.currentRomDeg, b.maxRepRomDeg)
              : b.currentRomDeg,
          ),
        )
      : report.avgRomDeg;

  const repDetailedBars = report.exerciseBars.filter(
    (b) => Array.isArray(b.repAnglesDeg) && b.repAnglesDeg.length > 0,
  );
  const avgAcrossRepBarsDeg =
    repDetailedBars.length > 0
      ? Math.round(
          (repDetailedBars.reduce((sum, b) => sum + b.currentRomDeg, 0) / repDetailedBars.length) * 10,
        ) / 10
      : null;

  const romTrendShortText =
    report.avgRomDeltaDeg !== null
      ? report.avgRomDeltaDeg >= 1
        ? `เพิ่มขึ้น +${report.avgRomDeltaDeg.toFixed(1)}° เทียบครั้งก่อน`
        : report.avgRomDeltaDeg <= -1
          ? `ลดลง ${Math.abs(report.avgRomDeltaDeg).toFixed(1)}° เทียบครั้งก่อน`
          : 'เท่าเดิมเทียบครั้งก่อน'
      : peakRomDeg !== null
        ? 'บันทึกฐานครั้งแรก'
        : 'รอข้อมูลวัดองศา ROM';

  const minigameDeltaText = (() => {
    const mg = report.minigameComparison;
    if (!mg.played || mg.currentAccuracyPct === null) return null;
    if (mg.deltaAccuracyPct !== null) {
      if (mg.deltaAccuracyPct > 0) return `ดีขึ้น +${mg.deltaAccuracyPct}%`;
      if (mg.deltaAccuracyPct < 0) return `ลดลง ${Math.abs(mg.deltaAccuracyPct)}%`;
      return 'เท่าเดิม';
    }
    return `${mg.currentAccuracyPct}%`;
  })();

  const heroTheme = resolveHeroToneTheme(report.overallVerdict.tone);
  const clampedPct = Math.max(0, Math.min(100, Math.round(report.overallProgressPct)));
  const ringRadius = 46;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringDashOffset = ringCircumference * (1 - clampedPct / 100);
  const heroHeadline = resolveHeroHeadline(report);
  const heroSubBadge = resolveHeroSubBadge(report);
  const scoreTierLabel = resolveScoreTierLabel(displayScoreOutOf10);

  const cardBody = (
    <div
      data-testid="patient-progress-summary-card"
      data-printable-clinical-report="true"
      className="arcade-light-deck relative w-full max-w-4xl lg:max-w-[920px] max-h-[93dvh] flex flex-col rounded-[32px] border-[3px] border-[#6EE7B7] bg-white shadow-[0_24px_72px_-12px_rgba(11,37,69,0.28)] overflow-hidden text-left animate-popup-spring print:max-h-none print:max-w-none print:rounded-none print:border-0 print:shadow-none print:overflow-visible"
    >
      <div className="arcade-energy-rail h-1.5 w-full shrink-0 print:hidden" aria-hidden="true" />
      {/* 1. Deep Royal Navy & Light Green Header Banner + Read Aloud Summary Button */}
      <div className="arcade-navy-panel shrink-0 px-5 sm:px-8 pt-5 pb-4 sm:pt-6 sm:pb-5 border-b-2 border-[#6EE7B7]/60 text-white flex items-start justify-between gap-3 sm:gap-4 print:bg-emerald-50 print:text-slate-900 print:border-emerald-200">
        <div className="flex items-start gap-3.5 sm:gap-4 min-w-0">
          <div className="h-12 w-12 sm:h-14 sm:w-14 rounded-2xl bg-[#6EE7B7]/20 border-2 border-[#86EFAC]/80 text-[#A7F3D0] flex items-center justify-center shrink-0 shadow-sm print:bg-emerald-100 print:text-emerald-800 print:border-emerald-300">
            <Calendar className="h-6 w-6 sm:h-7 sm:w-7" />
          </div>
          <div className="space-y-1 min-w-0">
            <h2 className="font-display text-xl sm:text-2xl md:text-[28px] font-black text-white leading-tight print:text-slate-900">
              สรุปผลการฝึกของคุณ (Progress Summary)
            </h2>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm sm:text-base font-bold text-[#D1FAE5] print:text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <Calendar className="h-4 w-4 text-[#86EFAC] shrink-0 print:text-emerald-700" />
                <span>{report.periodRangeTh}</span>
              </span>
              {report.patientName && (
                <>
                  <span className="text-[#6EE7B7]/70">•</span>
                  <span className="font-extrabold text-white print:text-slate-800">
                    {report.patientName}
                    {report.patientHn ? ` (${report.patientHn})` : ''}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 print:hidden">
          <button
            type="button"
            data-testid="summary-read-aloud-btn"
            data-hand-gesture={activeHandSession && readAloudGesture ? readAloudGesture : undefined}
            onClick={handleToggleReadAloud}
            title={isSpeaking ? 'หยุดเสียงอ่านสรุป' : 'ฟังเสียงสรุปผลการฝึก'}
            className={`relative overflow-hidden inline-flex items-center gap-2 rounded-2xl px-4 sm:px-5 py-2.5 text-sm sm:text-base font-black cursor-pointer transition-all ${
              isSpeaking ? 'btn-arcade-emerald' : 'btn-arcade-navy-glass'
            } ${
              isGestureHighlighted(readAloudGesture) && readAloudGesture
                ? getTouchlessGestureCopy(readAloudGesture, lang).activeRingClass
                : ''
            }`}
          >
            {activeHandSession && readAloudGesture && (
              <TouchlessGestureProgressFill
                gesture={readAloudGesture}
                layerKey={handLayerKey}
                session={activeHandSession}
                onDark={!isSpeaking}
              />
            )}
            <span className="relative z-10 inline-flex items-center gap-2">
              {isSpeaking ? <VolumeX className="h-5 w-5 shrink-0" /> : <Volume2 className="h-5 w-5 shrink-0 text-[#86EFAC]" />}
              <span>{isSpeaking ? 'หยุดฟัง' : 'ฟังเสียงสรุป'}</span>
              {activeHandSession && readAloudGesture && (
                <TouchlessGestureBadge
                  gesture={readAloudGesture}
                  layerKey={handLayerKey}
                  session={activeHandSession}
                  lang={lang}
                  onDark={!isSpeaking}
                  compact
                />
              )}
            </span>
          </button>
          {variant === 'modal' && onClose && (
            <button
              type="button"
              onClick={handleCloseModal}
              aria-label="ปิดหน้าต่างสรุปผล"
              className="rounded-2xl p-2 bg-white/10 border border-[#86EFAC]/50 text-[#ECFDF5] hover:bg-rose-600 hover:text-white cursor-pointer transition-colors"
            >
              <X className="h-6 w-6" />
            </button>
          )}
        </div>
      </div>

      {/* Scrollable Body Content */}
      <div className="flex-1 min-h-0 overflow-y-auto print:overflow-visible px-5 sm:px-8 py-5 sm:py-6 space-y-5 bg-gradient-to-b from-white via-slate-50/40 to-white">
        {/* 2. Hero Progress Ring + Verdict Headline + Nong MorTech Mascot */}
        <div
          data-testid="summary-modal-verdict-banner"
          className={`rounded-3xl border-2 px-5 sm:px-7 py-4 sm:py-5 flex flex-col sm:flex-row items-center justify-between gap-4 sm:gap-6 shadow-2xs ${heroTheme.bannerClass}`}
        >
          <div className="flex items-center gap-4 sm:gap-6 min-w-0 w-full sm:w-auto">
            {/* Circular Progress Ring */}
            <div
              className="relative h-24 w-24 sm:h-28 sm:w-28 shrink-0 flex items-center justify-center"
              aria-label={`ความคืบหน้าภาพรวม ${clampedPct}%`}
            >
              <svg viewBox="0 0 112 112" className="h-full w-full -rotate-90" aria-hidden="true">
                <circle
                  cx="56"
                  cy="56"
                  r={ringRadius}
                  fill="#FFFFFF"
                  fillOpacity="0.65"
                  stroke={heroTheme.ringTrack}
                  strokeWidth="10"
                />
                <circle
                  cx="56"
                  cy="56"
                  r={ringRadius}
                  fill="none"
                  stroke={heroTheme.ringStroke}
                  strokeWidth="10"
                  strokeLinecap="round"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringDashOffset}
                />
              </svg>
              <span
                data-testid="summary-overall-progress-pct"
                className={`absolute text-2xl sm:text-[28px] font-black tabular-nums ${heroTheme.ringTextClass}`}
              >
                {clampedPct}%
              </span>
              <span
                className={`absolute -bottom-0.5 right-0.5 h-8 w-8 rounded-full ${heroTheme.ringBadgeBg} text-white border-[3px] border-[#E8FAF1] flex items-center justify-center shadow-xs`}
                aria-hidden="true"
              >
                <Check className="h-4 w-4 stroke-[3.5]" />
              </span>
            </div>

            {/* Center Verdict Headline & Badge */}
            <div className="space-y-2 min-w-0 flex-1">
              <p className="text-xl sm:text-2xl md:text-[30px] font-black text-slate-900 leading-tight">
                {heroHeadline}
              </p>
              <span
                className={`inline-flex items-center rounded-full px-4 py-1.5 text-sm sm:text-base font-extrabold shadow-2xs ${heroTheme.pillClass}`}
              >
                {heroSubBadge}
              </span>
            </div>
          </div>

          {/* Right: Nong MorTech Mascot */}
          <div className="shrink-0 hidden sm:flex items-center justify-center -my-2">
            <DrTechCareMascot
              pose={report.overallVerdict.code === 'TRY_HARDER' ? 'encouraging' : 'celebrating'}
              isSpeaking={isSpeaking}
              size="md"
            />
          </div>
        </div>

        {/* 3. 2x2 Friendly Metric Summary Cards */}
        <div
          data-testid="summary-metric-cards-grid"
          className="grid grid-cols-1 sm:grid-cols-2 gap-4"
        >
          {/* Card 1: Weekly Sessions Completed */}
          <div className="rounded-3xl border-2 border-slate-200/80 bg-white p-5 shadow-2xs flex flex-col justify-between gap-2.5">
            <div className="flex items-center gap-3">
              <span className="h-10 w-10 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                <CheckCircle2 className="h-5 w-5" />
              </span>
              <span className="text-base sm:text-lg font-extrabold text-slate-700">ฝึกไปแล้ว</span>
            </div>
            <div className="space-y-1.5">
              <div className="text-3xl sm:text-4xl font-black text-slate-900 tabular-nums leading-tight">
                {report.weeklySessionCount} ครั้ง
              </div>
              <span
                className={`inline-flex items-center rounded-full px-3.5 py-1 text-xs sm:text-sm font-extrabold ${
                  report.weeklyGoalMet
                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                    : 'bg-amber-50 text-amber-800 border border-amber-200'
                }`}
              >
                {report.weeklyGoalMet
                  ? 'ครบตามเป้าสัปดาห์นี้'
                  : `เป้าหมาย ${report.weeklyGoalCount} ครั้ง / สัปดาห์`}
              </span>
            </div>
          </div>

          {/* Card 2: Averaged Training Score (Strictly Out of 10) */}
          <div className="rounded-3xl border-2 border-slate-200/80 bg-white p-5 shadow-2xs flex flex-col justify-between gap-2.5">
            <div className="flex items-center gap-3">
              <span className="h-10 w-10 rounded-full bg-sky-100 text-sky-700 flex items-center justify-center shrink-0">
                <Star className="h-5 w-5" />
              </span>
              <span className="text-base sm:text-lg font-extrabold text-slate-700">คะแนนการฝึก</span>
            </div>
            <div className="space-y-1">
              <div
                data-testid="summary-avg-score-out-of-10"
                className="text-3xl sm:text-4xl font-black text-[#146C53] tabular-nums leading-tight"
              >
                {displayScoreOutOf10 !== null
                  ? `${formatScoreOutOf10Display(displayScoreOutOf10)} / 10 คะแนน`
                  : '-'}
              </div>
              <div className="flex flex-wrap items-center gap-x-2 text-sm sm:text-base font-bold text-slate-600">
                <span className="text-slate-800">{scoreTierLabel}</span>
                {report.scoredActivityCount > 0 && (
                  <span className="text-xs sm:text-sm text-slate-500">
                    (เฉลี่ยจาก {report.scoredActivityCount} ครั้ง)
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Card 3: Highest Arm ROM Angle */}
          <div className="rounded-3xl border-2 border-slate-200/80 bg-white p-5 shadow-2xs flex flex-col justify-between gap-2.5">
            <div className="flex items-center gap-3">
              <span className="h-10 w-10 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                <TrendingUp className="h-5 w-5" />
              </span>
              <span className="text-base sm:text-lg font-extrabold text-slate-700">ยกแขนได้สูงสุด</span>
            </div>
            <div className="space-y-1">
              <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                <span className="text-3xl sm:text-4xl font-black text-[#146C53] tabular-nums leading-tight">
                  {peakRomDeg !== null ? `${peakRomDeg.toFixed(1)}°` : '-'}
                </span>
                <span className="text-sm sm:text-base font-bold text-slate-600">
                  {romTrendShortText}
                </span>
              </div>
              {avgAcrossRepBarsDeg !== null && (
                <div
                  data-testid="summary-per-rep-avg-rom-sublabel"
                  className="text-xs sm:text-sm font-extrabold text-teal-700"
                >
                  เฉลี่ยรายครั้งที่ทำได้จริง {avgAcrossRepBarsDeg.toFixed(1)}°
                </div>
              )}
            </div>
          </div>

          {/* Card 4: Brain Minigame Performance */}
          <div className="rounded-3xl border-2 border-[#A7F3D0] bg-white p-5 shadow-2xs flex flex-col justify-between gap-2.5">
            <div className="flex items-center gap-3">
              <span className="h-10 w-10 rounded-full bg-[#ECFDF5] border border-[#6EE7B7] text-[#0F3460] flex items-center justify-center shrink-0">
                <Brain className="h-5 w-5" />
              </span>
              <span className="text-base sm:text-lg font-extrabold text-[#0B2545]">เกมฝึกสมอง</span>
            </div>
            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
              {report.minigameComparison.played &&
              report.minigameComparison.currentCorrect !== null &&
              report.minigameComparison.currentTotal !== null ? (
                <>
                  <span className="text-3xl sm:text-4xl font-black text-[#0B2545] tabular-nums leading-tight">
                    {report.minigameComparison.currentCorrect} / {report.minigameComparison.currentTotal} ข้อ
                  </span>
                  {minigameDeltaText && (
                    <span className="text-base sm:text-lg font-black text-[#047857]">
                      {minigameDeltaText}
                    </span>
                  )}
                </>
              ) : (
                <span className="text-lg sm:text-xl font-bold text-slate-500">
                  ยังไม่ได้เล่นเกมในรอบนี้
                </span>
              )}
            </div>
          </div>
        </div>

        {/* 4. Side-by-Side Comparison Bar Chart Card */}
        {chartGroups.length > 0 && (
          <div
            data-testid="summary-comparison-bar-chart"
            className="rounded-3xl border-2 border-slate-200/80 bg-white p-5 sm:p-6 shadow-2xs space-y-4"
          >
            <div className="flex flex-wrap items-center justify-center gap-6 text-sm sm:text-base font-extrabold text-slate-700">
              <span className="inline-flex items-center gap-2">
                <span className="h-4 w-4 rounded-md bg-slate-400/80 inline-block" />
                <span>ครั้งก่อนหน้า</span>
              </span>
              <span className="inline-flex items-center gap-2">
                <span className="h-4 w-4 rounded-md bg-emerald-600 inline-block" />
                <span>ครั้งนี้ (กายภาพ)</span>
              </span>
              {report.minigameComparison.played && (
                <span className="inline-flex items-center gap-2">
                  <span className="h-4 w-4 rounded-md bg-indigo-600 inline-block" />
                  <span>ครั้งนี้ (มินิเกม %)</span>
                </span>
              )}
            </div>

            <div className="w-full overflow-x-auto">
              <svg
                viewBox={`0 0 ${svgW} ${svgH}`}
                className="w-full h-auto min-w-[460px]"
                role="img"
                aria-label="กราฟแท่งเปรียบเทียบองศากายภาพและคะแนนเกมฝึกสมองระหว่างครั้งก่อนหน้ากับครั้งนี้"
              >
                <defs>
                  <linearGradient id={`prev-grad-${uid}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#B4BECA" />
                    <stop offset="100%" stopColor="#94A3B8" />
                  </linearGradient>
                  <linearGradient id={`physio-grad-${uid}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#34D399" />
                    <stop offset="100%" stopColor="#10B981" />
                  </linearGradient>
                  <linearGradient id={`minigame-grad-${uid}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#6366F1" />
                    <stop offset="100%" stopColor="#4338CA" />
                  </linearGradient>
                </defs>

                {[0, 0.5, 1].map((frac) => {
                  const yVal = padT + plotH * (1 - frac);
                  const degLabel = Math.round(maxBarRom * frac);
                  return (
                    <g key={frac}>
                      <line
                        x1={padL}
                        y1={yVal}
                        x2={svgW - padR}
                        y2={yVal}
                        stroke={frac === 0 ? '#CBD5E1' : '#E2E8F0'}
                        strokeDasharray={frac === 0 ? undefined : '4 5'}
                        strokeWidth="1.5"
                      />
                      <text
                        x={padL - 10}
                        y={yVal + 5}
                        textAnchor="end"
                        fill="#64748B"
                        fontSize="14"
                        fontWeight="700"
                      >
                        {hasRomBars ? `${degLabel}°` : `${Math.round(frac * 100)}%`}
                      </text>
                    </g>
                  );
                })}

                {chartGroups.map((g, idx) => {
                  const cx = padL + groupW * idx + groupW / 2;
                  const currH = Math.max(12, g.currRatio * plotH);
                  const currY = padT + plotH - currH;
                  const hasPrev = g.prevRatio !== null;
                  const prevH = hasPrev ? Math.max(12, (g.prevRatio as number) * plotH) : 0;
                  const prevY = padT + plotH - prevH;

                  const prevX = cx - barW - barGap / 2;
                  const currX = hasPrev ? cx + barGap / 2 : cx - barW / 2;
                  const currFill = g.isMinigame
                    ? `url(#minigame-grad-${uid})`
                    : `url(#physio-grad-${uid})`;
                  const captionColor =
                    g.captionTone === 'violet'
                      ? '#5B21B6'
                      : g.captionTone === 'amber'
                        ? '#B45309'
                        : '#047857';

                  return (
                    <g key={g.key} data-testid={`summary-bar-${g.key}`}>
                      {hasPrev && (
                        <>
                          <rect
                            x={prevX}
                            y={prevY}
                            width={barW}
                            height={prevH}
                            rx="10"
                            fill={`url(#prev-grad-${uid})`}
                          />
                          <text
                            x={prevX + barW / 2}
                            y={Math.max(16, prevY - 24)}
                            textAnchor="middle"
                            fill="#64748B"
                            fontSize="12.5"
                            fontWeight="700"
                          >
                            ครั้งก่อน
                          </text>
                          <text
                            x={prevX + barW / 2}
                            y={Math.max(32, prevY - 8)}
                            textAnchor="middle"
                            fill="#475569"
                            fontSize="14"
                            fontWeight="800"
                          >
                            {g.prevLabel}
                          </text>
                        </>
                      )}

                      <rect
                        x={currX}
                        y={currY}
                        width={barW}
                        height={currH}
                        rx="10"
                        fill={currFill}
                      />
                      <text
                        x={currX + barW / 2}
                        y={Math.max(22, currY - 10)}
                        textAnchor="middle"
                        fill={g.isMinigame ? '#3730A3' : '#047857'}
                        fontSize="15"
                        fontWeight="900"
                      >
                        {g.currLabel}
                      </text>

                      <text
                        x={cx}
                        y={padT + plotH + 26}
                        textAnchor="middle"
                        fill="#0F172A"
                        fontSize="16"
                        fontWeight="900"
                      >
                        {g.label}
                      </text>
                      <text
                        x={cx}
                        y={padT + plotH + 48}
                        textAnchor="middle"
                        fill={captionColor}
                        fontSize="14"
                        fontWeight="800"
                      >
                        {g.subCaption}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>

            {repDetailedBars.length > 0 && (
              <div
                data-testid="summary-per-rep-rom-breakdown"
                className="rounded-2xl border border-emerald-200/80 bg-emerald-50/55 px-4 py-3.5 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm font-black text-emerald-900">
                  <span>รายละเอียดองศาจริงรายครั้ง (คำนวณคะแนนเฉลี่ยจากแต่ละครั้งที่ทำได้)</span>
                  <span className="text-emerald-700">ซิงก์จากกล้องกายภาพจริง</span>
                </div>
                <div className="space-y-2">
                  {repDetailedBars.map((bar) => (
                    <div
                      key={`rep-detail-${bar.exerciseCode}`}
                      className="rounded-xl bg-white/95 border border-emerald-100 px-3.5 py-2.5 flex flex-col gap-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-black text-slate-900">
                          {bar.shortLabelTh.startsWith('ท่า') ? bar.shortLabelTh : `ท่า${bar.shortLabelTh}`}
                        </span>
                        <span className="text-xs sm:text-sm font-black text-emerald-700 tabular-nums">
                          เฉลี่ย {bar.currentRomDeg.toFixed(1)}° / เป้า {Math.round(bar.targetRomDeg)}°
                          {typeof bar.detailedScoreOutOf10 === 'number'
                            ? ` • ${bar.detailedScoreOutOf10.toFixed(1)} / 10 คะแนน`
                            : ''}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {(bar.repAnglesDeg ?? []).map((deg, rIdx) => (
                          <span
                            key={`${bar.exerciseCode}-rep-${rIdx + 1}`}
                            className="inline-flex items-center rounded-lg border border-teal-200 bg-teal-50/80 px-2.5 py-0.5 text-xs font-extrabold text-teal-900 tabular-nums"
                          >
                            ครั้งที่ {rIdx + 1}: {deg.toFixed(1)}°
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* 5. Personalized Advice Banner (Clinician & Nong MorTech) */}
        <div className="rounded-3xl border-2 border-emerald-200/80 bg-gradient-to-r from-[#E4F8EF] via-[#ECFDF5] to-[#E5F7F5] px-5 sm:px-6 py-4 sm:py-5 space-y-2">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-base sm:text-lg font-black text-[#0F4C5C]">
              <Sparkles className="h-5 w-5 text-emerald-700 shrink-0" />
              <span>คำแนะนำจากนักกายภาพและน้องหมอเทค</span>
            </div>
            <Brain className="h-6 w-6 text-teal-600/80 shrink-0" />
          </div>
          <p
            data-testid="summary-modal-recommendation"
            className="text-sm sm:text-base md:text-lg font-semibold text-slate-800 leading-relaxed"
          >
            {report.recommendationTh}
          </p>
        </div>
      </div>

      {/* 6. Full-Width 2-Column Touchless Hand-Raise / Tactile Footer Buttons */}
      <div className="shrink-0 px-5 sm:px-8 py-4 sm:py-5 border-t-2 border-[#A7F3D0] bg-[#F4FCF8] space-y-3 print:hidden">
        {activeHandSession && (
          <TouchlessHandStatusBanner
            session={activeHandSession}
            lang={lang}
            compact
            onReshuffle={handleReshuffleModalGestures}
            testId="summary-modal-hand-status-banner"
          />
        )}
        <div className={`grid gap-3 sm:gap-4 ${onClose ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
          <button
            type="button"
            data-testid="summary-modal-print-btn"
            data-hand-gesture={activeHandSession && printGesture ? printGesture : undefined}
            onClick={handlePrint}
            className={`relative overflow-hidden btn-arcade-glass btn-tactile w-full inline-flex flex-wrap items-center justify-center gap-2.5 rounded-2xl px-5 py-3.5 text-base sm:text-lg font-extrabold cursor-pointer transition-all ${
              isGestureHighlighted(printGesture) && printGesture
                ? getTouchlessGestureCopy(printGesture, lang).activeRingClass
                : ''
            }`}
          >
            {activeHandSession && printGesture && (
              <TouchlessGestureProgressFill
                gesture={printGesture}
                layerKey={handLayerKey}
                session={activeHandSession}
                onDark={false}
              />
            )}
            <span className="relative z-10 inline-flex flex-wrap items-center justify-center gap-2.5">
              <Printer className="h-5 w-5 text-[#0F3460] shrink-0" />
              <span>พิมพ์ใบสรุป</span>
              {activeHandSession && printGesture && (
                <TouchlessGestureBadge
                  gesture={printGesture}
                  layerKey={handLayerKey}
                  session={activeHandSession}
                  lang={lang}
                  onDark={false}
                  compact
                />
              )}
            </span>
          </button>
          {onClose && (
            <button
              type="button"
              data-testid="summary-modal-close-btn"
              data-hand-gesture={activeHandSession && closeGesture ? closeGesture : undefined}
              onClick={handleCloseModal}
              className={`relative overflow-hidden btn-arcade-emerald btn-tactile w-full inline-flex flex-wrap items-center justify-center gap-2.5 rounded-2xl px-6 py-3.5 text-base sm:text-lg font-black font-display cursor-pointer transition-all ${
                isGestureHighlighted(closeGesture) && closeGesture
                  ? getTouchlessGestureCopy(closeGesture, lang).activeRingClass
                  : ''
              }`}
            >
              {activeHandSession && closeGesture && (
                <TouchlessGestureProgressFill
                  gesture={closeGesture}
                  layerKey={handLayerKey}
                  session={activeHandSession}
                  onDark={false}
                />
              )}
              <span className="relative z-10 inline-flex flex-wrap items-center justify-center gap-2.5">
                <span>{closeLabelTh}</span>
                {activeHandSession && closeGesture && (
                  <TouchlessGestureBadge
                    gesture={closeGesture}
                    layerKey={handLayerKey}
                    session={activeHandSession}
                    lang={lang}
                    onDark={false}
                    compact
                  />
                )}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );

  if (variant === 'embedded') {
    return cardBody;
  }

  return (
    <div
      data-testid="patient-progress-summary-modal"
      role="dialog"
      aria-modal="true"
      aria-label="สรุปผลการฝึกของคุณ"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#040a1d]/80 p-3 sm:p-6 md:p-8 backdrop-blur-md print:static print:inset-auto print:bg-white print:p-0 print:block"
      onClick={(e) => {
        if (e.target === e.currentTarget && onClose) {
          stopVoice();
          onClose();
        }
      }}
    >
      {cardBody}
    </div>
  );
}
