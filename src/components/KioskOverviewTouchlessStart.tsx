import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import type { ClinicalLang } from '@drtechcares/clinical-i18n';
import type { HandChallengeSide } from './RandomHandStartPrompt';
import {
  TouchlessHandStatusBanner,
  useTouchlessHandActionSession,
  type TouchlessHandActionSessionHandle,
} from './TouchlessHandActionBar';
import type { TouchlessHandGesture } from '../lib/touchlessHandActionController';

export const OVERVIEW_START_LAYER_KEY = 'overview_start';

export interface OverviewHandStartCopy {
  sideLabel: string;
  headline: string;
  buttonLabel: string;
  wrongHandWarning: string;
  bothHandsWarning: string;
  reshuffleLabel: string;
}

function getCryptoUnit(): number {
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
    const buf = new Uint32Array(1);
    globalThis.crypto.getRandomValues(buf);
    return buf[0] / 4294967296;
  }
  return Math.random();
}

/**
 * Randomly selects either `'left'` or `'right'` for the touchless start-rehab challenge.
 */
export function pickRandomOverviewStartHand(rng: () => number = getCryptoUnit): HandChallengeSide {
  const raw = rng();
  const unit = Number.isFinite(raw) ? raw : 0.5;
  return unit < 0.5 ? 'left' : 'right';
}

export function getOverviewHandStartCopy(
  side: HandChallengeSide,
  lang: ClinicalLang = 'th',
): OverviewHandStartCopy {
  const isLeft = side === 'left';
  if (lang === 'en') {
    const sideLabel = isLeft ? 'Left Hand' : 'Right Hand';
    const oppositeLabel = isLeft ? 'right hand' : 'left hand';
    return {
      sideLabel,
      headline: `Raise your ${sideLabel} to start physical therapy`,
      buttonLabel: `Hold ${sideLabel} Up or Tap to Start Physical Therapy`,
      wrongHandWarning: `Detected ${oppositeLabel} — please raise your ${sideLabel.toLowerCase()} instead`,
      bothHandsWarning: `Please raise only your ${sideLabel.toLowerCase()} (one hand)`,
      reshuffleLabel: 'Randomize Side',
    };
  }
  if (lang === 'cn') {
    const sideLabel = isLeft ? '左手' : '右手';
    const oppositeLabel = isLeft ? '右手' : '左手';
    return {
      sideLabel,
      headline: `请举起${sideLabel}保持以开始物理康复训练`,
      buttonLabel: `举起${sideLabel}保持 或 点击开始物理康复训练`,
      wrongHandWarning: `检测到${oppositeLabel} — 请改举${sideLabel}`,
      bothHandsWarning: `请仅举起${sideLabel}单手`,
      reshuffleLabel: '重新随机左右手',
    };
  }
  const sideLabel = isLeft ? 'มือซ้าย' : 'มือขวา';
  const oppositeLabel = isLeft ? 'มือขวา' : 'มือซ้าย';
  return {
    sideLabel,
    headline: `ยก${sideLabel}ค้างไว้เพื่อเริ่มการกายภาพบำบัด`,
    buttonLabel: `ยก${sideLabel}ค้างไว้ หรือ กดเริ่มการกายภาพบำบัด`,
    wrongHandWarning: `ตรวจพบ${oppositeLabel} — กรุณายก${sideLabel}แทนครับ`,
    bothHandsWarning: `กรุณายกเฉพาะ${sideLabel}ข้างเดียวครับ`,
    reshuffleLabel: 'สุ่มซ้าย/ขวาใหม่',
  };
}

export interface KioskOverviewTouchlessStartRenderContext {
  session: TouchlessHandActionSessionHandle;
  layerKey: string;
  targetSide: HandChallengeSide;
  highlighted: boolean;
  wrongSideDetected: boolean;
  copy: OverviewHandStartCopy;
}

export interface KioskOverviewTouchlessStartProps {
  lang: ClinicalLang;
  targetSide: HandChallengeSide;
  /** Pause hidden camera when an overlapping modal (e.g., PatientProgressSummaryModal) owns the camera. */
  paused?: boolean;
  onStartRehab: () => void;
  onReshuffleSide: () => void;
  renderStartButton: (ctx: KioskOverviewTouchlessStartRenderContext) => React.ReactNode;
}

/**
 * Zero-scroll touchless randomized Left/Right hand-raise starter for the Kiosk daily rehab
 * overview screen (`รายการกายภาพบำบัดวันนี้ของคุณ`). Uses the shared 60FPS single-stream
 * Hand + Pose detector without occupying vertical space with a second camera preview.
 */
export function KioskOverviewTouchlessStart({
  lang,
  targetSide,
  paused = false,
  onStartRehab,
  onReshuffleSide,
  renderStartButton,
}: KioskOverviewTouchlessStartProps) {
  const onStartRef = useRef(onStartRehab);
  onStartRef.current = onStartRehab;
  const triggeredRef = useRef(false);

  useEffect(() => {
    triggeredRef.current = false;
  }, [targetSide, paused]);

  const allowedGestures = useMemo<TouchlessHandGesture[]>(() => [targetSide], [targetSide]);

  const handleTriggerGesture = useCallback(
    (gesture: TouchlessHandGesture) => {
      if (gesture !== targetSide || triggeredRef.current) return;
      triggeredRef.current = true;
      onStartRef.current();
    },
    [targetSide],
  );

  const session = useTouchlessHandActionSession({
    enabled: !paused,
    activeLayerKey: OVERVIEW_START_LAYER_KEY,
    allowedGestures,
    onTriggerGesture: handleTriggerGesture,
  });

  const copy = useMemo(() => getOverviewHandStartCopy(targetSide, lang), [targetSide, lang]);
  const oppositeSide: HandChallengeSide = targetSide === 'left' ? 'right' : 'left';
  const highlighted = Boolean(
    !paused && !session.waitingForHandLower && session.detectedGesture === targetSide,
  );
  const wrongSideDetected = Boolean(
    !paused && !session.waitingForHandLower && session.detectedGesture === oppositeSide,
  );
  const bothHandsDetected = Boolean(
    !paused && !session.waitingForHandLower && session.detectedGesture === 'both',
  );

  return (
    <div data-testid="kiosk-overview-touchless-start-zone" className="space-y-2.5">
      <TouchlessHandStatusBanner
        session={session}
        lang={lang}
        compact
        onReshuffle={onReshuffleSide}
        testId="kiosk-overview-hand-status-banner"
      />

      {(wrongSideDetected || bothHandsDetected) && (
        <div
          role="status"
          data-testid="kiosk-overview-wrong-hand-banner"
          className="rounded-2xl border-2 border-amber-300 bg-amber-50 px-4 py-2 text-center text-sm sm:text-base font-black text-amber-900 animate-toast-in"
        >
          {bothHandsDetected ? copy.bothHandsWarning : copy.wrongHandWarning}
        </div>
      )}

      {renderStartButton({
        session,
        layerKey: OVERVIEW_START_LAYER_KEY,
        targetSide,
        highlighted,
        wrongSideDetected,
        copy,
      })}
    </div>
  );
}

