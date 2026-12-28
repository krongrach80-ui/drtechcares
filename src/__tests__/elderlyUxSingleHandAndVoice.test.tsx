import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { POSE_INDEX } from '@drtechcares/pose-engine';
import {
  INITIAL_STANDBY_HAND_HOLD_STATE,
  advanceStandbyHandHold,
  evaluateTwoHandsRaised,
} from '../utils/standbyHandWakeHelpers';
import {
  REHAB_BRIEFING_SKIP_HOLD_MS,
  REHAB_BRIEFING_SKIP_MIN_ELAPSED_MS,
  evaluateBothHandsRaisedForBriefingSkip,
  stepBriefingSkipHoldState,
} from '../utils/rehabExerciseBriefing';
import {
  formatNaturalSpokenText,
  getKioskStepVoiceScript,
  pickNaturalSpeechVoice,
  type KioskVoiceStepId,
} from '../utils/kioskNaturalVoice';
import { assignSingleHandPriorityGestures } from '../lib/touchlessHandActionController';
import {
  MorTechMascot,
  getMascotSafeBottomPx,
  type MorTechMascotMode,
} from '../components/MorTechMascot';
import { KioskBrandIntroOverlay, KioskStandbyView } from '../components/KioskStandbyScreen';

const EMOJI_RE = /[\p{Extended_Pictographic}\u{FE0F}\u{2600}-\u{27BF}\u{23E9}-\u{23FA}]/u;

describe('Elderly UX Overhaul: Single-Hand Support, Natural Voice Guide, Non-Blocking Mascot & Clean Layout', () => {
  it('supports single-hand wake on Standby (left only, right only, or both hands) without breaking 2-hand compatibility', () => {
    const makePose = (lwY: number, leY: number, rwY: number, reY: number) => {
      const lms = Array.from({ length: 17 }, () => ({ x: 0.5, y: 0.5, visibility: 0.95 }));
      lms[11] = { x: 0.62, y: 0.48, visibility: 0.96 };
      lms[12] = { x: 0.38, y: 0.48, visibility: 0.96 };
      lms[13] = { x: 0.68, y: leY, visibility: 0.95 };
      lms[14] = { x: 0.32, y: reY, visibility: 0.95 };
      lms[15] = { x: 0.7, y: lwY, visibility: 0.95 };
      lms[16] = { x: 0.3, y: rwY, visibility: 0.95 };
      return lms;
    };

    const leftOnly = evaluateTwoHandsRaised(makePose(0.25, 0.42, 0.78, 0.64));
    expect(leftOnly.leftRaised).toBe(true);
    expect(leftOnly.rightRaised).toBe(false);
    expect(leftOnly.bothRaised).toBe(false);
    expect(leftOnly.anyRaised).toBe(true);

    const rightOnly = evaluateTwoHandsRaised(makePose(0.78, 0.64, 0.25, 0.42));
    expect(rightOnly.rightRaised).toBe(true);
    expect(rightOnly.anyRaised).toBe(true);

    // Holding ONE hand smoothly reaches 100% and completes standby wake in 3.0s
    let hold = { ...INITIAL_STANDBY_HAND_HOLD_STATE };
    for (let i = 0; i < 15; i += 1) {
      hold = advanceStandbyHandHold(hold, {
        bothRaised: false,
        anyHandRaised: leftOnly.anyRaised,
        dtMs: 200,
      });
    }
    expect(hold.completed).toBe(true);
    expect(hold.progress).toBe(1);
  });

  it('supports single-hand skip of AI rehab voice briefing while preserving Owner Lock & grace window', () => {
    const lms = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 0.95 }));
    lms[POSE_INDEX.LEFT_SHOULDER] = { x: 0.4, y: 0.45, visibility: 0.98 };
    lms[POSE_INDEX.RIGHT_SHOULDER] = { x: 0.6, y: 0.45, visibility: 0.98 };
    lms[POSE_INDEX.LEFT_ELBOW] = { x: 0.36, y: 0.52, visibility: 0.95 };
    lms[POSE_INDEX.RIGHT_ELBOW] = { x: 0.64, y: 0.52, visibility: 0.95 };
    // Right hand raised only (e.g., left-side weakness)
    lms[POSE_INDEX.LEFT_WRIST] = { x: 0.34, y: 0.75, visibility: 0.96 };
    lms[POSE_INDEX.RIGHT_WRIST] = { x: 0.66, y: 0.24, visibility: 0.96 };

    const evalRes = evaluateBothHandsRaisedForBriefingSkip(lms);
    expect(evalRes.bothHandsRaised).toBe(false);
    expect(evalRes.rightRaised).toBe(true);
    expect(evalRes.anyHandRaised).toBe(true);

    let holdMs = 0;
    let triggered = false;
    for (let i = 0; i < 6; i += 1) {
      const step = stepBriefingSkipHoldState({
        holdMs,
        dtMs: 180,
        elapsedSinceBriefingStartMs: REHAB_BRIEFING_SKIP_MIN_ELAPSED_MS + 200 + i * 180,
        bothHandsRaised: evalRes.bothHandsRaised,
        anyHandRaised: evalRes.anyHandRaised,
        ownerBlocked: false,
      });
      holdMs = step.nextHoldMs;
      if (step.triggered) {
        triggered = true;
        expect(step.nextHoldMs).toBe(REHAB_BRIEFING_SKIP_HOLD_MS);
        break;
      }
    }
    expect(triggered).toBe(true);

    // Owner block MUST still reset single-hand skip to 0 immediately
    const blocked = stepBriefingSkipHoldState({
      holdMs: 700,
      dtMs: 180,
      elapsedSinceBriefingStartMs: 2500,
      bothHandsRaised: false,
      anyHandRaised: true,
      ownerBlocked: true,
    });
    expect(blocked.nextHoldMs).toBe(0);
    expect(blocked.triggered).toBe(false);
    expect(blocked.blockedByOwner).toBe(true);
  });

  it('prioritizes single-hand gestures for primary buttons on 2- and 3-action touchless menus', () => {
    const twoActions = assignSingleHandPriorityGestures(['start', 'back'], () => 0.2);
    expect(Object.values(twoActions).sort()).toEqual(['left', 'right']);
    expect(Object.values(twoActions)).not.toContain('both');

    const threeActionsA = assignSingleHandPriorityGestures(['primary', 'secondary', 'tertiary'], () => 0.1);
    expect(['left', 'right']).toContain(threeActionsA.primary);
    expect(['left', 'right']).toContain(threeActionsA.secondary);
    expect(threeActionsA.tertiary).toBe('both');

    const threeActionsB = assignSingleHandPriorityGestures(['primary', 'secondary', 'tertiary'], () => 0.9);
    expect(threeActionsB.primary).not.toBe(threeActionsA.primary);
    expect(['left', 'right']).toContain(threeActionsB.primary);
  });

  it('scores Neural/Online Natural voices highest and keeps all full-step voice scripts natural, emoji-free, and <= 190 chars', () => {
    const fakeVoices = [
      { name: 'Microsoft Pattara - Thai (Thailand)', lang: 'th-TH', localService: true },
      { name: 'Google ภาษาไทย', lang: 'th-TH', localService: false },
      { name: 'Microsoft Premwadee Online (Natural) - Thai (Thailand)', lang: 'th-TH', localService: false },
    ] as unknown as SpeechSynthesisVoice[];

    const picked = pickNaturalSpeechVoice(fakeVoices, 'th-TH');
    expect(picked?.name).toContain('Premwadee Online (Natural)');

    expect(formatNaturalSpokenText('Dr.Tech.Care • ใช้ PIN 4 หลัก / ยกมือ', 'th')).toContain(
      'ด็อกเตอร์เทคแคร์',
    );
    expect(formatNaturalSpokenText('Dr.Tech.Care • ใช้ PIN 4 หลัก / ยกมือ', 'th')).toContain('หรือ');

    const allSteps: KioskVoiceStepId[] = [
      'standby_welcome',
      'face_login_ready',
      'face_login_no_face',
      'face_login_spoof',
      'face_login_pin_modal',
      'face_login_system_error',
      'face_login_staff_called',
      'completed_today_guide',
      'summary_modal_guide',
    ];
    for (const step of allSteps) {
      for (const lang of ['th', 'en', 'cn'] as const) {
        const script = getKioskStepVoiceScript(step, lang, { fullName: 'สมชาย' });
        expect(script.length).toBeGreaterThan(12);
        expect(script.length).toBeLessThanOrEqual(190);
        expect(EMOJI_RE.test(script)).toBe(false);
      }
    }
  });

  it('keeps MorTechMascot strictly non-blocking with safe bottom clearance above Face Login & Rehab buttons', () => {
    expect(getMascotSafeBottomPx('face-login')).toBeGreaterThanOrEqual(160);
    expect(getMascotSafeBottomPx('rehab')).toBeGreaterThanOrEqual(80);
    expect(getMascotSafeBottomPx('standby')).toBe(12);

    for (const mode of ['standby', 'face-login', 'rehab', 'patient-portal'] as MorTechMascotMode[]) {
      const html = renderToStaticMarkup(React.createElement(MorTechMascot, { mode }));
      expect(html).toContain('data-non-blocking="true"');
      expect(html).toContain('pointer-events-none');
      expect(html).toContain('pointer-events-auto');
      expect(EMOJI_RE.test(html)).toBe(false);
    }
  });

  it('removes duplicate register/login buttons on Face Login and trims excess top empty space on Standby & Welcome Splash', () => {
    const loginSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/components/KioskBiometricLoginView.tsx'),
      'utf8',
    );
    // Header utility bar and quick-action register/call-staff cards removed; header retains staff login
    expect(loginSrc).not.toContain('id="kiosk-enroll-new-btn"');
    expect(loginSrc).not.toContain('id="header-open-new-patient-btn"');
    expect(loginSrc).not.toContain('id="header-call-staff-btn"');
    expect(loginSrc).not.toContain('data-testid="kiosk-login-voice-mute-toggle"');
    expect(loginSrc).not.toContain('data-testid="kiosk-enter-standby-btn"');
    expect(loginSrc).not.toContain('data-testid="language-switcher"');
    expect(loginSrc).toContain('id="header-open-staff-login-btn"');
    expect(loginSrc).toContain('id="kiosk-scan-face-btn"');
    expect(loginSrc).toContain('id="kiosk-pin-login-btn"');
    expect(EMOJI_RE.test(loginSrc)).toBe(false);

    const standbyHtml = renderToStaticMarkup(
      React.createElement(KioskStandbyView, { timeText: '10:30', lang: 'th', onWake: () => {} }),
    );
    expect(standbyHtml).toContain('data-testid="kiosk-standby-screen"');
    expect(standbyHtml).toContain('data-testid="standby-top-raise-headline"');
    expect(standbyHtml).toContain('data-testid="standby-two-hands-stage"');
    expect(standbyHtml).toContain('data-testid="kiosk-standby-clock"');
    expect(EMOJI_RE.test(standbyHtml)).toBe(false);

    const introHtml = renderToStaticMarkup(
      React.createElement(KioskBrandIntroOverlay, {
        lang: 'th',
        isExiting: false,
        canSkip: true,
        onSkip: () => {},
      }),
    );
    expect(introHtml).toContain('data-testid="kiosk-brand-intro-overlay"');
    expect(introHtml).toContain('data-testid="kiosk-intro-video"');
    expect(EMOJI_RE.test(introHtml)).toBe(false);
  });
});

