import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  REHAB_POST_SPEECH_COOLDOWN_SEC,
  buildRehabExerciseBriefing,
  cleanSpokenExerciseName,
  computeRehabBriefingWatchdogMs,
  isRehabExerciseLockedByBriefing,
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
        expect(en.spokenText).toContain('Exercise:');
        expect(en.spokenText).toContain(en.sideLabel);
        expect(en.spokenText).toContain(en.howTo);
        expect(EMOJI_RE.test(en.spokenText)).toBe(false);

        const zh = buildRehabExerciseBriefing(rx, side, 'zh');
        expect(zh.spokenText).toContain('动作：');
        expect(zh.spokenText).toContain(zh.sideLabel);
        expect(zh.spokenText).toContain(zh.howTo);
        expect(EMOJI_RE.test(zh.spokenText)).toBe(false);
      }
    }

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
    expect(html).toContain('max-w-5xl');
    expect(html).toContain('data-testid="rehab-briefing-exercise-name"');
    expect(html).toContain('data-testid="rehab-briefing-side-pill"');
    expect(html).toContain('data-testid="rehab-briefing-howto-text"');
    expect(html).toContain('ยกแขนไปด้านหน้า');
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
    expect(rehabSrc).toContain('REHAB_POST_SPEECH_COOLDOWN_SEC');
    expect(rehabSrc).toContain('prepGateLockedNow');
    expect(rehabSrc).toContain('rehab-briefing-replay-btn');
    expect(rehabSrc).toContain('ปิดเสียงอยู่ (กดเปิด)');

    // Zero Unicode emojis across modified/added files
    expect(EMOJI_RE.test(rehabSrc)).toBe(false);
    expect(EMOJI_RE.test(briefingSrc)).toBe(false);
  });
});

