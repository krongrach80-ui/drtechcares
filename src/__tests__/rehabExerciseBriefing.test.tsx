import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { POSE_INDEX } from '@drtechcares/pose-engine';
import {
  REHAB_BRIEFING_SKIP_HOLD_MS,
  REHAB_BRIEFING_SKIP_MIN_ELAPSED_MS,
  REHAB_POST_SPEECH_COOLDOWN_SEC,
  buildRehabExerciseBriefing,
  cleanSpokenExerciseName,
  computeRehabBriefingWatchdogMs,
  evaluateBothHandsRaisedForBriefingSkip,
  isRehabExerciseLockedByBriefing,
  stepBriefingSkipHoldState,
} from '../utils/rehabExerciseBriefing';
import {
  POSE_TEST_PATIENT,
  buildAll15ClinicalExercisePrescriptions,
} from '../hooks/useKioskSocket';
import { SmartRehabKioskUI } from '../components/SmartRehabKioskUI';

const EMOJI_RE = /[\p{Extended_Pictographic}\u{FE0F}\u{2600}-\u{27BF}\u{23E9}-\u{23FA}]/u;

describe('Physical Therapy Sequential Voice Briefing & 3-Second Cooldown Gate', () => {
  it('builds strictly Name + Side + How-To briefings for all 15 clinical exercises across sides and languages with polite masculine Thai', () => {
    const all15 = buildAll15ClinicalExercisePrescriptions();
    expect(all15.length).toBe(15);

    for (const rx of all15) {
      for (const side of ['LEFT', 'RIGHT', 'BOTH'] as const) {
        const th = buildRehabExerciseBriefing(rx, side, 'th');
        expect(th.exerciseName.length).toBeGreaterThan(3);
        expect(th.exerciseName).not.toContain('[');
        expect(th.sideLabel.length).toBeGreaterThan(2);
        expect(th.howTo.endsWith('ครับ')).toBe(true);
        expect(th.spokenText).toContain(th.exerciseName);
        expect(th.spokenText).toContain(th.sideLabel);
        expect(th.spokenText).toContain(th.howTo);
        expect(th.spokenText).not.toContain('นะคะ');
        expect(th.spokenText).not.toContain('ค่ะ');
        expect(EMOJI_RE.test(th.spokenText)).toBe(false);

        const en = buildRehabExerciseBriefing(rx, side, 'en');
        expect(en.spokenText).toContain('Follow Nong MorTech.');
        expect(en.spokenText).toContain(en.exerciseName);
        expect(en.spokenText).toContain(en.sideLabel);
        expect(en.spokenText).toContain(en.howTo);
        expect(EMOJI_RE.test(en.spokenText)).toBe(false);

        const zh = buildRehabExerciseBriefing(rx, side, 'zh');
        expect(zh.spokenText).toContain('请跟着小水獭医生一起做');
        expect(zh.spokenText).toContain(zh.exerciseName);
        expect(zh.spokenText).toContain(zh.sideLabel);
        expect(zh.spokenText).toContain(zh.howTo);
        expect(EMOJI_RE.test(zh.spokenText)).toBe(false);
      }
    }

    // Verify lower-body & trunk pose-specific narration as well
    const kneeLift = buildRehabExerciseBriefing(
      {
        exercise_id: 'ex-knee-r',
        base_code: 'MOPH_KNEE_LIFT',
        name_th: 'ยกเข่าสูง',
        name_en: 'Knee Lift',
        target_joint: 'right_knee',
        prescribed_side: 'RIGHT',
        hold_sec: 2,
      },
      'RIGHT',
      'th',
    );
    expect(kneeLift.spokenText).toContain('ทำตามน้องหมอเทคนะครับ');
    expect(kneeLift.spokenText).toContain('ขาขวา');
    expect(kneeLift.spokenText).toContain('ค้างไว้ 2 วินาที');

    const trunkReach = buildRehabExerciseBriefing(
      {
        exercise_id: 'ex-trunk',
        base_code: 'MOPH_TRUNK_REACH',
        name_th: 'เอื้อมตัวไปด้านหน้า',
        name_en: 'Trunk Reach',
        target_joint: 'spine',
        prescribed_side: 'BOTH',
        hold_sec: 1.5,
      },
      'BOTH',
      'th',
    );
    expect(trunkReach.spokenText).toContain('ลำตัว');
    expect(trunkReach.spokenText).toContain('ค้างไว้ 1.5 วินาที');

    expect(
      cleanSpokenExerciseName('[ผู้สูงอายุ] ยกแขนไปด้านหน้า (ฝึกเอื้อมหยิบของ/สวมเสื้อ) — ข้างขวา', 'th'),
    ).toBe('ยกแขนไปด้านหน้า');
    expect(
      cleanSpokenExerciseName('[ผู้สูงอายุ] ยกแขนไปด้านหน้า (ฝึกเอื้อมหยิบของ/สวมเสื้อ) — ข้างขวา (R)', 'th'),
    ).toBe('ยกแขนไปด้านหน้า');
    expect(
      cleanSpokenExerciseName('[ผู้สูงอายุ] กระดกข้อมือ & กาง-กำนิ้วมือ (บริหารข้อมือและนิ้วมือ)', 'th'),
    ).toBe('กระดกข้อมือและกาง-กำนิ้วมือ');
  });

  it('strictly locks exercise execution during briefing speech and 3-second countdown, unlocking only on READY', () => {
    expect(REHAB_POST_SPEECH_COOLDOWN_SEC).toBe(3);
    expect(isRehabExerciseLockedByBriefing('SPEAKING_BRIEFING')).toBe(true);
    expect(isRehabExerciseLockedByBriefing('COUNTDOWN')).toBe(true);
    expect(isRehabExerciseLockedByBriefing('READY')).toBe(false);

    const shortWatchdog = computeRehabBriefingWatchdogMs('ท่ายกแขน');
    const longWatchdog = computeRehabBriefingWatchdogMs('ก'.repeat(250));
    expect(shortWatchdog).toBeGreaterThanOrEqual(8500);
    expect(longWatchdog).toBeLessThanOrEqual(20000);
  });

  it('renders the initial briefing gate overlay in SmartRehabKioskUI and removes all other TTS speech from rehab', () => {
    const all15 = buildAll15ClinicalExercisePrescriptions();
    const html = renderToStaticMarkup(
      <SmartRehabKioskUI
        isPoseTestMode
        patient={POSE_TEST_PATIENT}
        ownerBiometrics={null}
        prescribedExercises={all15}
        initialExerciseCode="ELDERLY_SH_FLEX"
        isStaffAuthorized
      />,
    );

    expect(html).toContain('data-testid="rehab-briefing-gate-overlay"');
    expect(html).toContain('fixed inset-0 z-50');
    expect(html).toContain('data-testid="rehab-briefing-mascot-stage"');
    expect(html).toContain('data-testid="animated-rehab-coach-model"');
    expect(html).toContain('data-testid="rehab-briefing-voice-arcs"');
    expect(html).toContain('data-testid="rehab-briefing-skip-two-hands-bar"');
    expect(html).toContain('data-testid="rehab-briefing-skip-btn"');
    expect(html).toContain('data-testid="rehab-briefing-skip-progress-fill"');
    // Text walls removed from the briefing popup — pure 3D mascot demonstration + voice
    expect(html).not.toContain('data-testid="rehab-briefing-exercise-name"');
    expect(html).not.toContain('data-testid="rehab-briefing-side-pill"');
    expect(html).not.toContain('data-testid="rehab-briefing-howto-text"');
    expect(html).not.toContain('กำลังแนะนำท่ากายภาพ');
    expect(html).not.toContain('หรือฟังจนจบ');
    expect(EMOJI_RE.test(html)).toBe(false);

    const root = process.cwd();
    const rehabSrc = fs.readFileSync(
      path.join(root, 'src/components/SmartRehabKioskUI.tsx'),
      'utf8',
    );
    const briefingSrc = fs.readFileSync(
      path.join(root, 'src/utils/rehabExerciseBriefing.ts'),
      'utf8',
    );

    // Ensure all other TTS speech engines are removed from SmartRehabKioskUI
    expect(rehabSrc).not.toContain('<VoiceCoachBanner');
    expect(rehabSrc).not.toContain('new SpeechSynthesisUtterance(');
    expect(rehabSrc).toContain('playRehabBriefingSpeech(');
    expect(rehabSrc).toContain('resetSharedCoachClockEpoch()');
    expect(rehabSrc).toContain('REHAB_POST_SPEECH_COOLDOWN_SEC');
    expect(rehabSrc).toContain('prepGateLockedNow');
    expect(rehabSrc).toContain('rehab-briefing-unmute-btn');
    expect(rehabSrc).toContain('hideEmbeddedChrome');
    expect(html).not.toContain('ตารางตรวจสอบเช็คลิสต์');
    expect(html).not.toContain('kiosk-voice-mute-toggle');

    // Zero Unicode emojis across modified/added files
    expect(EMOJI_RE.test(rehabSrc)).toBe(false);
    expect(EMOJI_RE.test(briefingSrc)).toBe(false);
  });

  it('allows skipping AI exercise voice briefing by holding BOTH hands raised, with grace window and owner lock', () => {
    const makePose = (opts: { leftWristY: number; rightWristY: number; leftVis?: number; rightVis?: number }) => {
      const lms = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 0.95 }));
      lms[POSE_INDEX.LEFT_SHOULDER] = { x: 0.4, y: 0.45, visibility: 0.98 };
      lms[POSE_INDEX.RIGHT_SHOULDER] = { x: 0.6, y: 0.45, visibility: 0.98 };
      lms[POSE_INDEX.LEFT_ELBOW] = { x: 0.36, y: 0.52, visibility: 0.95 };
      lms[POSE_INDEX.RIGHT_ELBOW] = { x: 0.64, y: 0.52, visibility: 0.95 };
      lms[POSE_INDEX.LEFT_WRIST] = { x: 0.34, y: opts.leftWristY, visibility: opts.leftVis ?? 0.96 };
      lms[POSE_INDEX.RIGHT_WRIST] = { x: 0.66, y: opts.rightWristY, visibility: opts.rightVis ?? 0.96 };
      return lms;
    };

    // Both hands resting low -> false
    const restEval = evaluateBothHandsRaisedForBriefingSkip(makePose({ leftWristY: 0.72, rightWristY: 0.72 }));
    expect(restEval.bothHandsRaised).toBe(false);

    // Only one hand raised -> false
    const leftOnlyEval = evaluateBothHandsRaisedForBriefingSkip(makePose({ leftWristY: 0.25, rightWristY: 0.72 }));
    expect(leftOnlyEval.leftRaised).toBe(true);
    expect(leftOnlyEval.rightRaised).toBe(false);
    expect(leftOnlyEval.bothHandsRaised).toBe(false);

    // Both hands raised clearly -> true
    const bothRaisedEval = evaluateBothHandsRaisedForBriefingSkip(makePose({ leftWristY: 0.24, rightWristY: 0.26 }));
    expect(bothRaisedEval.bothHandsRaised).toBe(true);

    // Low wrist visibility -> false
    const lowVisEval = evaluateBothHandsRaisedForBriefingSkip(
      makePose({ leftWristY: 0.24, rightWristY: 0.24, rightVis: 0.12 }),
    );
    expect(lowVisEval.bothHandsRaised).toBe(false);

    // Initial grace window prevents false-skip right after previous exercise
    const tooEarly = stepBriefingSkipHoldState({
      holdMs: 0,
      dtMs: 200,
      elapsedSinceBriefingStartMs: REHAB_BRIEFING_SKIP_MIN_ELAPSED_MS - 50,
      bothHandsRaised: true,
      ownerBlocked: false,
    });
    expect(tooEarly.progressPct).toBe(0);
    expect(tooEarly.triggered).toBe(false);

    // Smooth hold progression -> triggers cleanly at REHAB_BRIEFING_SKIP_HOLD_MS
    let holdMs = 0;
    let triggered = false;
    for (let i = 0; i < 6; i++) {
      const step = stepBriefingSkipHoldState({
        holdMs,
        dtMs: 180,
        elapsedSinceBriefingStartMs: REHAB_BRIEFING_SKIP_MIN_ELAPSED_MS + 300 + i * 180,
        bothHandsRaised: true,
        ownerBlocked: false,
      });
      holdMs = step.nextHoldMs;
      if (step.triggered) {
        triggered = true;
        expect(step.progressPct).toBe(100);
        expect(step.nextHoldMs).toBe(REHAB_BRIEFING_SKIP_HOLD_MS);
        break;
      }
    }
    expect(triggered).toBe(true);

    // Owner guard / multi-person lock immediately resets progress and blocks skip
    const blocked = stepBriefingSkipHoldState({
      holdMs: 600,
      dtMs: 180,
      elapsedSinceBriefingStartMs: 2000,
      bothHandsRaised: true,
      ownerBlocked: true,
    });
    expect(blocked.nextHoldMs).toBe(0);
    expect(blocked.progressPct).toBe(0);
    expect(blocked.triggered).toBe(false);
    expect(blocked.blockedByOwner).toBe(true);

    // Lowering hands smoothly decays hold progress without triggering
    const decayed = stepBriefingSkipHoldState({
      holdMs: 500,
      dtMs: 100,
      elapsedSinceBriefingStartMs: 2000,
      bothHandsRaised: false,
      ownerBlocked: false,
    });
    expect(decayed.nextHoldMs).toBeLessThan(500);
    expect(decayed.triggered).toBe(false);
  });
});

