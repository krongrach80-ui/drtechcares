import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Hand,
  Play,
  RotateCcw,
  Sparkles,
  Volume2,
  XCircle,
} from 'lucide-react';
import type { ClinicalLang } from '@drtechcares/clinical-i18n';
import { readStoredKioskVoiceMuted } from '@drtechcares/kiosk-input';
import { speakNaturalKioskStep } from '../utils/kioskNaturalVoice';

export const MINIGAME_INTRO_COUNTDOWN_SECONDS = 3;
export const MINIGAME_INTRO_MUTED_READ_DELAY_MS = 1600;
export const MINIGAME_INTRO_SPEECH_WATCHDOG_MS = 10_000;

export type MinigameIntroPhase = 'explaining' | 'countdown';

export interface MinigameIntroCopy {
  badge: string;
  title: string;
  subtitle: string;
  leftCardTitle: string;
  leftCardDesc: string;
  rightCardTitle: string;
  rightCardDesc: string;
  ruleReminder: string;
  explainingStatus: string;
  countdownLabel: (sec: number) => string;
  startNowBtn: string;
  replayVoiceBtn: string;
  spokenInstruction: string;
}

export function getMinigameIntroCopy(lang: ClinicalLang, questionCount: number): MinigameIntroCopy {
  const safeCount = Math.max(1, Math.round(Number.isFinite(questionCount) ? questionCount : 10));
  if (lang === 'en') {
    return {
      badge: `Next Step • Brain-Training Mini-Game (${safeCount} Questions)`,
      title: 'How to Answer the Mini-Game',
      subtitle: 'Great job completing your physical therapy! Raise one hand to answer each picture card.',
      leftCardTitle: 'Raise Left Hand = NO',
      leftCardDesc: 'Hold your left hand up for 0.8 seconds to answer NO',
      rightCardTitle: 'Raise Right Hand = YES',
      rightCardDesc: 'Hold your right hand up for 0.8 seconds to answer YES',
      ruleReminder: 'Raise only ONE hand at a time (do not raise both hands together), or tap the answer buttons below.',
      explainingStatus: 'Listening to instructions...',
      countdownLabel: (sec) => `Starting mini-game in ${sec}s...`,
      startNowBtn: 'Start Now',
      replayVoiceBtn: 'Replay Voice',
      spokenInstruction:
        'Great job finishing your physical therapy. Next is the brain training mini game. To answer each card, raise your left hand and hold to answer No, or raise your right hand and hold to answer Yes. Please raise only one hand at a time. Get ready, starting in 3 seconds.',
    };
  }
  if (lang === 'cn') {
    return {
      badge: `下一步 • 认知康复小游戏（共 ${safeCount} 题）`,
      title: '小游戏作答方式说明',
      subtitle: '太棒了，您已完成康复动作！请举起单手回答每张图片卡片的问题。',
      leftCardTitle: '举左手 = 否 (NO)',
      leftCardDesc: '举起左手保持 0.8 秒表示「否」',
      rightCardTitle: '举右手 = 是 (YES)',
      rightCardDesc: '举起右手保持 0.8 秒表示「是」',
      ruleReminder: '每次请只举起一只手（切勿同时举起双手），也可直接点击屏幕下方按钮作答。',
      explainingStatus: '正在语音讲解作答方式...',
      countdownLabel: (sec) => `${sec} 秒后自动开始小游戏...`,
      startNowBtn: '立即开始',
      replayVoiceBtn: '重听语音说明',
      spokenInstruction:
        '太棒了，康复动作已完成。接下来是认知康复小游戏。作答方式为：举起左手保持不动表示否，举起右手保持不动表示是。请每次只举一只手，准备好，3 秒后开始。',
    };
  }
  return {
    badge: `ขั้นตอนถัดไป • มินิเกมฝึกสมอง (${safeCount} ข้อ)`,
    title: 'วิธีตอบคำถามก่อนเริ่มมินิเกม',
    subtitle: 'เยี่ยมมากครับ ฝึกกายภาพครบแล้ว! ต่อไปยกมือเพียง 1 ข้างเพื่อตอบคำถามจากภาพ',
    leftCardTitle: 'ยกมือซ้าย = ไม่ใช่ (NO)',
    leftCardDesc: 'ยกมือซ้ายค้างไว้ 0.8 วินาที เพื่อตอบว่า ไม่ใช่',
    rightCardTitle: 'ยกมือขวา = ใช่ (YES)',
    rightCardDesc: 'ยกมือขวาค้างไว้ 0.8 วินาที เพื่อตอบว่า ใช่',
    ruleReminder: 'กรุณายกทีละ 1 ข้าง (ห้ามยก 2 มือพร้อมกัน) หรือแตะปุ่มคำตอบด้านล่างหน้าจอได้ทันที',
    explainingStatus: 'กำลังอธิบายวิธีตอบด้วยเสียง...',
    countdownLabel: (sec) => `กำลังเริ่มมินิเกมในอีก ${sec} วินาที...`,
    startNowBtn: 'เริ่มมินิเกมทันที',
    replayVoiceBtn: 'ฟังคำอธิบายอีกครั้ง',
    spokenInstruction:
      'เยี่ยมมากครับ ฝึกกายภาพครบแล้ว ต่อไปเป็นมินิเกมฝึกสมองครับ วิธีตอบคำถามคือ ยกมือซ้ายค้างไว้เพื่อตอบ ไม่ใช่ หรือยกมือขวาค้างไว้เพื่อตอบ ใช่ ครับ ห้ามยกสองมือพร้อมกันนะครับ เตรียมตัวเริ่มเกมใน 3 วินาทีครับ',
  };
}

export function advanceMinigameIntroCountdown(currentSeconds: number): {
  nextSeconds: number;
  shouldStart: boolean;
} {
  if (currentSeconds <= 1) {
    return { nextSeconds: 0, shouldStart: true };
  }
  return { nextSeconds: currentSeconds - 1, shouldStart: false };
}

function playCountdownBeep(freqHz: number, durationSec = 0.14): void {
  if (typeof window === 'undefined' || readStoredKioskVoiceMuted()) return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freqHz, ctx.currentTime);
    gain.gain.setValueAtTime(0.001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.14, ctx.currentTime + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + durationSec);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + durationSec + 0.02);
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, Math.round((durationSec + 0.1) * 1000));
  } catch {
    // Ignore autoplay / AudioContext errors
  }
}

export interface MinigameTransitionIntroProps {
  lang: ClinicalLang;
  patientName: string;
  questionCount: number;
  countdownSeconds?: number;
  onReadyToStart: () => void;
}

export const MinigameTransitionIntro: React.FC<MinigameTransitionIntroProps> = ({
  lang,
  patientName,
  questionCount,
  countdownSeconds = MINIGAME_INTRO_COUNTDOWN_SECONDS,
  onReadyToStart,
}) => {
  const safeCountdownStart = Math.max(1, Math.round(countdownSeconds));
  const copy = getMinigameIntroCopy(lang, questionCount);

  const [phase, setPhase] = useState<MinigameIntroPhase>('explaining');
  const [secondsLeft, setSecondsLeft] = useState<number>(safeCountdownStart);
  const [replayNonce, setReplayNonce] = useState<number>(0);

  const onReadyRef = useRef(onReadyToStart);
  onReadyRef.current = onReadyToStart;
  const completedRef = useRef(false);
  const stopVoiceRef = useRef<(() => void) | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const triggerStartNow = useCallback(() => {
    if (completedRef.current) return;
    completedRef.current = true;
    stopVoiceRef.current?.();
    stopVoiceRef.current = null;
    playCountdownBeep(980, 0.16);
    onReadyRef.current();
  }, []);

  // Phase 1: Explain how to answer via natural voice (or short read pause if muted), then enter 3-second countdown
  useEffect(() => {
    if (completedRef.current) return;
    setPhase('explaining');
    setSecondsLeft(safeCountdownStart);

    let phaseMoved = false;
    const enterCountdown = () => {
      if (phaseMoved || completedRef.current) return;
      phaseMoved = true;
      setPhase('countdown');
    };

    if (readStoredKioskVoiceMuted()) {
      const readTimer = window.setTimeout(enterCountdown, MINIGAME_INTRO_MUTED_READ_DELAY_MS);
      return () => {
        window.clearTimeout(readTimer);
      };
    }

    const watchdogTimer = window.setTimeout(enterCountdown, MINIGAME_INTRO_SPEECH_WATCHDOG_MS);
    const stopSpeech = speakNaturalKioskStep({
      text: copy.spokenInstruction,
      lang,
      audioRef,
      onEnd: () => {
        window.clearTimeout(watchdogTimer);
        enterCountdown();
      },
    });
    stopVoiceRef.current = stopSpeech;

    return () => {
      window.clearTimeout(watchdogTimer);
      stopSpeech();
      if (stopVoiceRef.current === stopSpeech) {
        stopVoiceRef.current = null;
      }
    };
  }, [copy.spokenInstruction, lang, replayNonce, safeCountdownStart]);

  // Phase 2: 3 -> 2 -> 1 countdown with gentle tone, then launch PhysicalCardGame automatically
  useEffect(() => {
    if (phase !== 'countdown' || completedRef.current) return;

    playCountdownBeep(secondsLeft === 1 ? 880 : 660, 0.13);

    const tickTimer = window.setTimeout(() => {
      const step = advanceMinigameIntroCountdown(secondsLeft);
      if (step.shouldStart) {
        triggerStartNow();
      } else {
        setSecondsLeft(step.nextSeconds);
      }
    }, 1000);

    return () => {
      window.clearTimeout(tickTimer);
    };
  }, [phase, secondsLeft, triggerStartNow]);

  const handleReplayExplanation = () => {
    if (completedRef.current) return;
    stopVoiceRef.current?.();
    stopVoiceRef.current = null;
    setReplayNonce((n) => n + 1);
  };

  return (
    <div
      data-testid="minigame-transition-intro"
      className="flex-1 min-h-0 flex items-center justify-center p-2 sm:p-4"
    >
      <div className="w-full max-w-5xl rounded-3xl border-2 border-sky-200 bg-white/95 shadow-2xl p-5 sm:p-8 flex flex-col gap-5 sm:gap-6 animate-popup-spring">
        {/* Header */}
        <div className="text-center space-y-2">
          <div className="inline-flex items-center gap-2 rounded-full border border-sky-200 bg-sky-50 px-4 py-1.5 text-sm sm:text-base font-extrabold text-[#0F4C81]">
            <Sparkles className="h-4 w-4 text-[#0284C7] shrink-0" />
            <span>{copy.badge}</span>
            {patientName ? <span className="text-slate-500">• {patientName}</span> : null}
          </div>
          <h2 className="text-3xl sm:text-4xl md:text-5xl font-black text-[#071E44] tracking-tight">
            {copy.title}
          </h2>
          <p className="text-base sm:text-xl font-bold text-slate-600 max-w-3xl mx-auto">
            {copy.subtitle}
          </p>
        </div>

        {/* Left = NO / Right = YES Visual Guide Cards (matches PhysicalCardGame layout 1:1) */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-5">
          {/* LEFT HAND = NO */}
          <div
            data-testid="minigame-intro-left-guide"
            className="rounded-3xl border-4 border-rose-300 bg-gradient-to-br from-rose-50 via-white to-rose-50/70 p-5 sm:p-6 flex flex-col items-center text-center gap-3 shadow-md"
          >
            <div className="flex items-center justify-center gap-3">
              <div className="flex h-16 w-16 sm:h-20 sm:w-20 items-center justify-center rounded-2xl bg-rose-100 border-2 border-rose-300 text-rose-600 shadow-inner">
                <Hand className="h-10 w-10 sm:h-12 sm:w-12 -scale-x-100" />
              </div>
              <div className="flex h-14 w-14 sm:h-16 sm:w-16 items-center justify-center rounded-full bg-rose-600 text-white shadow-md">
                <XCircle className="h-9 w-9 sm:h-10 sm:w-10" />
              </div>
            </div>
            <div className="text-2xl sm:text-3xl font-black text-rose-700 leading-tight">
              {copy.leftCardTitle}
            </div>
            <p className="text-base sm:text-lg font-bold text-rose-900/80">
              {copy.leftCardDesc}
            </p>
          </div>

          {/* RIGHT HAND = YES */}
          <div
            data-testid="minigame-intro-right-guide"
            className="rounded-3xl border-4 border-emerald-300 bg-gradient-to-br from-emerald-50 via-white to-teal-50/70 p-5 sm:p-6 flex flex-col items-center text-center gap-3 shadow-md"
          >
            <div className="flex items-center justify-center gap-3">
              <div className="flex h-16 w-16 sm:h-20 sm:w-20 items-center justify-center rounded-2xl bg-emerald-100 border-2 border-emerald-300 text-emerald-700 shadow-inner">
                <Hand className="h-10 w-10 sm:h-12 sm:w-12" />
              </div>
              <div className="flex h-14 w-14 sm:h-16 sm:w-16 items-center justify-center rounded-full bg-emerald-600 text-white shadow-md">
                <CheckCircle2 className="h-9 w-9 sm:h-10 sm:w-10" />
              </div>
            </div>
            <div className="text-2xl sm:text-3xl font-black text-emerald-700 leading-tight">
              {copy.rightCardTitle}
            </div>
            <p className="text-base sm:text-lg font-bold text-emerald-900/80">
              {copy.rightCardDesc}
            </p>
          </div>
        </div>

        {/* One-hand rule reminder */}
        <div className="rounded-2xl border border-sky-200 bg-sky-50/80 px-4 py-3 text-center text-sm sm:text-lg font-extrabold text-[#0F4C81]">
          {copy.ruleReminder}
        </div>

        {/* Countdown / Voice Status + Controls */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-4 rounded-2xl border-2 border-sky-200 bg-gradient-to-r from-[#F0F9FF] via-white to-[#ECFEFF] px-5 py-4">
          <div className="flex items-center gap-4">
            {phase === 'countdown' ? (
              <div
                key={`cd-${secondsLeft}`}
                data-testid="minigame-intro-countdown-number"
                className="flex h-16 w-16 sm:h-20 sm:w-20 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#0F4C81] to-[#0284C7] text-white text-4xl sm:text-5xl font-black shadow-lg ring-4 ring-sky-200 animate-rep-pop"
              >
                {secondsLeft}
              </div>
            ) : (
              <div className="flex h-16 w-16 sm:h-20 sm:w-20 shrink-0 items-center justify-center rounded-2xl bg-sky-100 border-2 border-sky-300 text-[#0284C7] shadow-inner">
                <Volume2 className="h-9 w-9 sm:h-10 sm:w-10 animate-pulse" />
              </div>
            )}
            <div className="text-left">
              <div
                data-testid="minigame-intro-status-text"
                className="text-xl sm:text-2xl font-black text-[#071E44]"
              >
                {phase === 'countdown' ? copy.countdownLabel(secondsLeft) : copy.explainingStatus}
              </div>
              {phase === 'explaining' && (
                <div className="text-sm sm:text-base font-bold text-slate-500">
                  {copy.countdownLabel(safeCountdownStart)}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleReplayExplanation}
              className="inline-flex items-center gap-2 rounded-2xl border-2 border-sky-300 bg-white hover:bg-sky-50 px-4 py-3 text-base sm:text-lg font-extrabold text-[#0F4C81] transition cursor-pointer"
            >
              <RotateCcw className="h-5 w-5" />
              <span>{copy.replayVoiceBtn}</span>
            </button>
            <button
              type="button"
              data-testid="minigame-intro-start-now-btn"
              onClick={triggerStartNow}
              className="btn-azure-primary inline-flex items-center gap-2 rounded-2xl px-6 py-3 text-base sm:text-xl font-black text-white shadow-lg cursor-pointer"
            >
              <Play className="h-5 w-5 fill-current" />
              <span>{copy.startNowBtn}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
