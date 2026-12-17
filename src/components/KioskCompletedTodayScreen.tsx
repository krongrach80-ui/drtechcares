import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, CheckCircle2, RotateCcw } from 'lucide-react';
import type { ClinicalLang } from '@drtechcares/clinical-i18n';
import { DrTechCareMascot } from './DrTechCareMascot';
import { DrTechCareLogo } from './DrTechCareLogo';
import { GameCelebrationBurst, GameStarRating } from './GameJuiceEffects';
import {
  PatientProgressSummaryModal,
  type SummaryModalHandActionBridge,
  type SummaryModalHandActionId,
} from './PatientProgressSummaryModal';
import {
  TouchlessGestureBadge,
  TouchlessGestureProgressFill,
  TouchlessHandStatusBanner,
  useTouchlessHandActionSession,
} from './TouchlessHandActionBar';
import {
  assignSingleHandPriorityGestures,
  getTouchlessGestureCopy,
  type TouchlessHandGesture,
} from '../lib/touchlessHandActionController';
import type {
  PatientProgressSummaryReport,
  UnifiedRehabMinigameSummary,
} from '../utils/unifiedRehabMinigameSummary';

export type CompletedScreenHandActionId =
  | 'start_next_round'
  | 'open_summary'
  | 'back_to_standby';

export interface CompletedTodayExerciseRow {
  id: string;
  nameTh: string;
  nameEn: string;
}

export interface KioskCompletedTodayScreenProps {
  lang: ClinicalLang;
  completedHeaderBadge: string;
  patientLabel: string;
  patientFullName: string;
  patientHn: string;
  backToStandbyLabel: string;
  completedDailyLimitBadge: string;
  completedHeading: string;
  completedDescPart1: string;
  completedDescLimit: string;
  completedDescPart2: string;
  completedNextAppt: string;
  doneTodayTag: string;
  retestButtonLabel: string;
  todayIso: string;
  todayExercises: readonly CompletedTodayExerciseRow[];
  kioskUnifiedProgress: UnifiedRehabMinigameSummary | null;
  kioskPatientSummaryReport: PatientProgressSummaryReport | null;
  showPatientSummaryModal: boolean;
  onOpenSummaryModal: () => void;
  onCloseSummaryModal: () => void;
  onStartAnotherRound: () => void;
  onExitToStandby: () => void;
  renderLangSwitcher: () => React.ReactNode;
  /** Optional deterministic gesture overrides (primarily for unit tests). */
  initialCompletedGestures?: Partial<Record<CompletedScreenHandActionId, TouchlessHandGesture>>;
  initialSummaryGestures?: Partial<Record<SummaryModalHandActionId, TouchlessHandGesture>>;
}

const COMPLETED_LAYER_KEY = 'completed_today';
const SUMMARY_LAYER_KEY = 'summary_modal';

export function KioskCompletedTodayScreen({
  lang,
  completedHeaderBadge,
  patientLabel,
  patientFullName,
  patientHn,
  backToStandbyLabel,
  completedDailyLimitBadge,
  completedHeading,
  completedDescPart1,
  completedDescLimit,
  completedDescPart2,
  completedNextAppt,
  doneTodayTag,
  retestButtonLabel,
  todayIso,
  todayExercises,
  kioskUnifiedProgress,
  kioskPatientSummaryReport,
  showPatientSummaryModal,
  onOpenSummaryModal,
  onCloseSummaryModal,
  onStartAnotherRound,
  onExitToStandby,
  renderLangSwitcher,
  initialCompletedGestures,
  initialSummaryGestures,
}: KioskCompletedTodayScreenProps) {
  const hasSummaryReport = Boolean(kioskPatientSummaryReport);
  const completedActionIds = useMemo<CompletedScreenHandActionId[]>(
    () =>
      hasSummaryReport
        ? ['start_next_round', 'open_summary', 'back_to_standby']
        : ['start_next_round', 'back_to_standby'],
    [hasSummaryReport],
  );
  const summaryActionIds = useMemo<SummaryModalHandActionId[]>(
    () => ['close_modal', 'read_aloud', 'print_summary'],
    [],
  );

  const [completedGestures, setCompletedGestures] = useState<
    Partial<Record<CompletedScreenHandActionId, TouchlessHandGesture>>
  >(() => initialCompletedGestures ?? assignSingleHandPriorityGestures(completedActionIds));

  const [summaryGestures, setSummaryGestures] = useState<
    Partial<Record<SummaryModalHandActionId, TouchlessHandGesture>>
  >(() => initialSummaryGestures ?? assignSingleHandPriorityGestures(summaryActionIds));

  // Ensure every available button on Screen 1 always has a unique single-hand priority gesture
  useEffect(() => {
    if (initialCompletedGestures) return;
    setCompletedGestures((prev) => {
      const allPresent = completedActionIds.every((id) => Boolean(prev[id]));
      return allPresent ? prev : assignSingleHandPriorityGestures(completedActionIds);
    });
  }, [completedActionIds, initialCompletedGestures]);

  // Freshly randomize all buttons on the Progress Summary modal every time it opens
  const prevSummaryOpenRef = useRef(showPatientSummaryModal);
  useEffect(() => {
    if (showPatientSummaryModal && !prevSummaryOpenRef.current && !initialSummaryGestures) {
      setSummaryGestures(assignSingleHandPriorityGestures(summaryActionIds));
    }
    prevSummaryOpenRef.current = showPatientSummaryModal;
  }, [showPatientSummaryModal, summaryActionIds, initialSummaryGestures]);

  const summaryActionBridgeRef = useRef<SummaryModalHandActionBridge | null>(null);
  const isSummaryLayerActive = Boolean(showPatientSummaryModal && kioskPatientSummaryReport);
  const activeLayerKey = isSummaryLayerActive ? SUMMARY_LAYER_KEY : COMPLETED_LAYER_KEY;

  const allowedGestures = useMemo<TouchlessHandGesture[]>(() => {
    const out: TouchlessHandGesture[] = [];
    if (isSummaryLayerActive) {
      for (const id of summaryActionIds) {
        const g = summaryGestures[id];
        if (g && !out.includes(g)) out.push(g);
      }
    } else {
      for (const id of completedActionIds) {
        const g = completedGestures[id];
        if (g && !out.includes(g)) out.push(g);
      }
    }
    return out;
  }, [
    isSummaryLayerActive,
    summaryActionIds,
    summaryGestures,
    completedActionIds,
    completedGestures,
  ]);

  const handleTriggerGesture = useCallback(
    (gesture: TouchlessHandGesture) => {
      if (isSummaryLayerActive) {
        if (summaryGestures.close_modal === gesture) {
          if (summaryActionBridgeRef.current) {
            summaryActionBridgeRef.current.closeModal();
          } else {
            onCloseSummaryModal();
          }
        } else if (summaryGestures.read_aloud === gesture) {
          summaryActionBridgeRef.current?.readAloud();
        } else if (summaryGestures.print_summary === gesture) {
          summaryActionBridgeRef.current?.printSummary();
        }
        return;
      }

      if (completedGestures.start_next_round === gesture) {
        onStartAnotherRound();
      } else if (completedGestures.open_summary === gesture && hasSummaryReport) {
        onOpenSummaryModal();
      } else if (completedGestures.back_to_standby === gesture) {
        onExitToStandby();
      }
    },
    [
      isSummaryLayerActive,
      summaryGestures,
      completedGestures,
      hasSummaryReport,
      onCloseSummaryModal,
      onStartAnotherRound,
      onOpenSummaryModal,
      onExitToStandby,
    ],
  );

  // Single continuous camera + cached Hand/Pose detector shared seamlessly across BOTH Screen 1 & Screen 2
  const handSession = useTouchlessHandActionSession({
    enabled: true,
    activeLayerKey,
    allowedGestures,
    onTriggerGesture: handleTriggerGesture,
  });

  const handleReshuffleCompleted = useCallback(() => {
    setCompletedGestures(assignSingleHandPriorityGestures(completedActionIds));
  }, [completedActionIds]);

  const handleReshuffleSummary = useCallback(() => {
    setSummaryGestures(assignSingleHandPriorityGestures(summaryActionIds));
  }, [summaryActionIds]);

  const startNextGesture = completedGestures.start_next_round;
  const openSummaryGesture = completedGestures.open_summary;
  const backStandbyGesture = completedGestures.back_to_standby;

  const isCompletedGestureHighlighted = (gesture: TouchlessHandGesture | undefined): boolean =>
    Boolean(
      gesture &&
        !isSummaryLayerActive &&
        !handSession.waitingForHandLower &&
        handSession.detectedGesture === gesture,
    );

  return (
    <div
      key="kiosk-completed-today"
      className="animate-view-enter h-[100dvh] max-h-[100dvh] w-full overflow-hidden bg-gradient-to-br from-white via-[#F0F9FF] to-[#E0F2FE] flex flex-col"
    >
      <div className="azure-header-shimmer shrink-0 bg-gradient-to-r from-[#071E44] via-[#0F4C81] to-[#0284C7] px-4 sm:px-6 py-3 text-white flex flex-wrap items-center justify-between gap-3 text-base sm:text-lg shadow-md border-b border-sky-200/35">
        <div className="flex flex-wrap items-center gap-2.5 font-extrabold">
          <DrTechCareLogo variant="icon" className="h-9 w-9 rounded-xl bg-white/15 p-0.5 ring-1 ring-white/40 shadow-xs" />
          <span className="px-3.5 py-1 rounded-full bg-sky-300/25 border border-sky-200/50 text-white text-sm sm:text-base">
            {completedHeaderBadge}
          </span>
          <span className="text-base sm:text-xl">
            {patientLabel} {patientFullName} (HN: {patientHn})
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {renderLangSwitcher()}
          <button
            type="button"
            onClick={onExitToStandby}
            className="btn-azure-glass rounded-2xl px-4 py-2 text-base sm:text-lg font-extrabold text-white cursor-pointer"
          >
            {backToStandbyLabel}
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 flex items-start sm:items-center justify-center p-3 sm:p-5 md:p-6 overflow-hidden">
        <div className="relative w-[96vw] max-w-5xl max-h-full overflow-y-auto rounded-[36px] bg-white border-[4px] border-sky-300 shadow-[0_24px_60px_-18px_rgba(11,37,69,0.22)] p-5 sm:p-8 md:p-10 text-center animate-popup-spring">
          <GameCelebrationBurst triggerKey={`done-${todayIso}`} variant="victory" />
          <div className="flex flex-col items-center justify-center gap-3 mb-4">
            <DrTechCareMascot pose="celebrating" size="lg" className="scale-110 sm:scale-125" />
            <GameStarRating earned={3} total={3} size="lg" />
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5 mb-4">
            <span className="inline-block px-5 py-2 rounded-full bg-sky-50 border-2 border-sky-200 text-[#0F4C81] text-base sm:text-xl font-black">
              {completedDailyLimitBadge}
            </span>
            <span className="game-badge-shimmer relative overflow-hidden inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-gradient-to-r from-[#0B2545] to-[#0284C7] border-2 border-sky-300 text-white text-base sm:text-xl font-black shadow-sm">
              ภารกิจสำเร็จครบถ้วน +{Math.max(100, todayExercises.length * 50)} XP
            </span>
          </div>
          <h1 className="text-3xl sm:text-5xl md:text-6xl font-black text-[#0B2545] leading-tight">
            {completedHeading}
          </h1>
          <p className="text-xl sm:text-2xl md:text-3xl text-slate-700 mt-4 leading-relaxed font-bold">
            {completedDescPart1}{' '}
            <span className="font-black text-[#0284C7]">{completedDescLimit}</span>{' '}
            {completedDescPart2}
            <br />
            <span className="font-extrabold text-[#0F4C81] inline-block mt-2">
              {completedNextAppt}
            </span>
          </p>

          {kioskUnifiedProgress && kioskUnifiedProgress.overall.totalActivities > 0 && (
            <div
              data-testid="kiosk-completed-unified-summary"
              className={`mt-6 rounded-3xl border-[3px] p-5 sm:p-6 text-left space-y-3 ${
                kioskUnifiedProgress.overall.verdict.tone === 'amber'
                  ? 'border-sky-300 bg-sky-50/90'
                  : 'border-sky-200 bg-gradient-to-br from-sky-50/90 to-white'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span
                  className={`inline-flex items-center rounded-full px-4 py-1 text-base sm:text-lg font-black text-white ${
                    kioskUnifiedProgress.overall.verdict.tone === 'emerald'
                      ? 'bg-[#0284C7]'
                      : kioskUnifiedProgress.overall.verdict.tone === 'amber'
                        ? 'bg-[#0F4C81]'
                        : 'bg-[#0B2545]'
                  }`}
                >
                  {kioskUnifiedProgress.overall.verdict.badgeTh}
                </span>
                {kioskUnifiedProgress.overall.combinedScorePct !== null && (
                  <span className="text-base sm:text-xl font-black text-[#0B2545]">
                    คะแนนรวมซิงก์ {kioskUnifiedProgress.overall.combinedScorePct.toFixed(1)}%
                  </span>
                )}
              </div>
              <p className="text-xl sm:text-2xl font-black text-[#0B2545]">
                {kioskUnifiedProgress.overall.verdict.headlineTh}
              </p>
              <p className="text-base sm:text-lg font-bold text-slate-700">
                {kioskUnifiedProgress.overall.verdict.detailTh}
              </p>
              <p className="text-base sm:text-lg font-extrabold text-[#0284C7]">
                {kioskUnifiedProgress.overall.verdict.adviceTh}
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 pt-1">
                <div className="rounded-2xl bg-white/95 border-2 border-sky-200 px-4 py-3 text-base sm:text-lg">
                  <div className="font-black text-[#0F4C81]">
                    กายภาพบำบัด ({kioskUnifiedProgress.rehab.verdict.badgeTh})
                  </div>
                  <div className="font-bold text-slate-800 mt-1">
                    {kioskUnifiedProgress.rehab.totalVisits > 0
                      ? `ระดับ ${kioskUnifiedProgress.rehab.latestScore0To6}/6 • ROM ${kioskUnifiedProgress.rehab.latestRomDeg?.toFixed(1)}° (${kioskUnifiedProgress.rehab.latestTargetPct?.toFixed(0)}%)`
                      : 'รอข้อมูลฝึกกายภาพ'}
                  </div>
                </div>
                <div className="rounded-2xl bg-white/95 border-2 border-blue-200 px-4 py-3 text-base sm:text-lg">
                  <div className="font-black text-[#0B3A66]">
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
            <div className="mt-6 space-y-3 text-left max-h-64 overflow-y-auto pr-1 animate-stagger-children">
              {todayExercises.map((item, idx) => (
                <div
                  key={item.id}
                  className="rounded-2xl border-2 border-sky-200 bg-gradient-to-r from-sky-50/85 to-white px-5 py-4 flex items-center justify-between gap-3 game-card-surface"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <span className="shrink-0 w-10 h-10 rounded-full bg-gradient-to-br from-[#0B2545] to-[#0284C7] text-white text-lg font-black flex items-center justify-center shadow-xs">
                      {idx + 1}
                    </span>
                    <div className="min-w-0">
                      <p className="text-lg sm:text-xl font-black text-[#0B2545] truncate">
                        {lang === 'en' ? item.nameEn : item.nameTh}
                      </p>
                      <p className="text-sm sm:text-base text-slate-500 font-semibold truncate">
                        {lang === 'en' ? item.nameTh : item.nameEn}
                      </p>
                    </div>
                  </div>
                  <span className="shrink-0 inline-flex items-center gap-1.5 rounded-xl bg-white border-2 border-sky-300 px-4 py-1.5 text-sm sm:text-base font-black text-[#0284C7]">
                    <CheckCircle2 className="h-5 w-5 text-[#0EA5E9]" />
                    <span>{doneTodayTag}</span>
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* Touchless Hand-Raise Control Zone: every action receives a freshly randomized hand gesture */}
          <div className="mt-6 space-y-3.5">
            <TouchlessHandStatusBanner
              session={handSession}
              lang={lang}
              onReshuffle={handleReshuffleCompleted}
              testId="completed-screen-hand-status-banner"
            />

            <button
              type="button"
              data-testid="kiosk-start-another-round-today-btn"
              data-hand-gesture={startNextGesture}
              onClick={onStartAnotherRound}
              className={`btn-azure-primary btn-azure-glow w-full py-5 sm:py-6 px-6 sm:px-8 rounded-3xl text-white font-black text-xl sm:text-2xl cursor-pointer ${
                isCompletedGestureHighlighted(startNextGesture) && startNextGesture
                  ? getTouchlessGestureCopy(startNextGesture, lang).activeRingClass
                  : ''
              }`}
            >
              {startNextGesture && (
                <TouchlessGestureProgressFill
                  gesture={startNextGesture}
                  layerKey={COMPLETED_LAYER_KEY}
                  session={handSession}
                  onDark
                />
              )}
              <span className="relative z-10 flex flex-wrap items-center justify-between gap-3 w-full">
                <span className="inline-flex items-center gap-3 min-w-0">
                  <RotateCcw className="h-7 w-7 shrink-0" />
                  <span className="text-left">
                    {lang === 'en'
                      ? 'Start Another Rehab Round Today'
                      : lang === 'cn'
                        ? '今天继续下一轮康复训练'
                        : 'เริ่มฝึกกายภาพรอบถัดไปในวันนี้ทันที'}
                  </span>
                </span>
                {startNextGesture && (
                  <TouchlessGestureBadge
                    gesture={startNextGesture}
                    layerKey={COMPLETED_LAYER_KEY}
                    session={handSession}
                    lang={lang}
                    onDark
                  />
                )}
              </span>
            </button>

            {kioskPatientSummaryReport && (
              <button
                type="button"
                data-testid="kiosk-open-progress-summary-btn"
                data-hand-gesture={openSummaryGesture}
                onClick={onOpenSummaryModal}
                className={`btn-azure-soft w-full py-5 sm:py-6 px-6 sm:px-8 rounded-3xl font-black text-xl sm:text-2xl cursor-pointer ${
                  isCompletedGestureHighlighted(openSummaryGesture) && openSummaryGesture
                    ? getTouchlessGestureCopy(openSummaryGesture, lang).activeRingClass
                    : ''
                }`}
              >
                {openSummaryGesture && (
                  <TouchlessGestureProgressFill
                    gesture={openSummaryGesture}
                    layerKey={COMPLETED_LAYER_KEY}
                    session={handSession}
                  />
                )}
                <span className="relative z-10 flex flex-wrap items-center justify-between gap-3 w-full">
                  <span className="inline-flex items-center gap-3 min-w-0">
                    <Calendar className="h-7 w-7 text-[#0284C7] shrink-0" />
                    <span className="text-left">ดูสรุปผลการฝึกและกราฟเทียบครั้งก่อน</span>
                  </span>
                  {openSummaryGesture && (
                    <TouchlessGestureBadge
                      gesture={openSummaryGesture}
                      layerKey={COMPLETED_LAYER_KEY}
                      session={handSession}
                      lang={lang}
                    />
                  )}
                </span>
              </button>
            )}

            <button
              type="button"
              data-testid="kiosk-completed-back-to-standby-btn"
              data-hand-gesture={backStandbyGesture}
              onClick={onExitToStandby}
              className={`btn-azure-white w-full py-5 sm:py-6 px-6 sm:px-8 rounded-3xl font-black text-xl sm:text-2xl cursor-pointer ${
                isCompletedGestureHighlighted(backStandbyGesture) && backStandbyGesture
                  ? getTouchlessGestureCopy(backStandbyGesture, lang).activeRingClass
                  : ''
              }`}
            >
              {backStandbyGesture && (
                <TouchlessGestureProgressFill
                  gesture={backStandbyGesture}
                  layerKey={COMPLETED_LAYER_KEY}
                  session={handSession}
                />
              )}
              <span className="relative z-10 flex flex-wrap items-center justify-between gap-3 w-full">
                <span className="text-left">{backToStandbyLabel}</span>
                {backStandbyGesture && (
                  <TouchlessGestureBadge
                    gesture={backStandbyGesture}
                    layerKey={COMPLETED_LAYER_KEY}
                    session={handSession}
                    lang={lang}
                  />
                )}
              </span>
            </button>
          </div>
        </div>
      </div>

      {kioskPatientSummaryReport && (
        <PatientProgressSummaryModal
          open={showPatientSummaryModal}
          report={kioskPatientSummaryReport}
          onClose={onCloseSummaryModal}
          enableHandGestures
          externalHandSession={handSession}
          handLayerKey={SUMMARY_LAYER_KEY}
          handGestureAssignments={summaryGestures}
          onReshuffleHandGestures={handleReshuffleSummary}
          actionBridgeRef={summaryActionBridgeRef}
          lang={lang}
        />
      )}

      <button
        type="button"
        onClick={onStartAnotherRound}
        data-testid="completed-today-retest-btn"
        className="btn-azure-navy fixed bottom-5 right-5 z-40 inline-flex items-center gap-2 px-5 py-3 rounded-2xl text-white shadow-xl text-base sm:text-lg font-extrabold whitespace-nowrap cursor-pointer"
        title="เริ่มฝึกกายภาพรอบถัดไปในวันนี้"
      >
        <RotateCcw className="w-5 h-5 shrink-0 text-sky-300" />
        <span>{retestButtonLabel}</span>
      </button>
    </div>
  );
}

