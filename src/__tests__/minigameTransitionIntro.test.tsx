import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  MINIGAME_INTRO_COUNTDOWN_SECONDS,
  MinigameTransitionIntro,
  advanceMinigameIntroCountdown,
  getMinigameIntroCopy,
} from '../components/MinigameTransitionIntro';

const EMOJI_RE = /[\p{Extended_Pictographic}\u{FE0F}\u{2600}-\u{27BF}\u{23E9}-\u{23FA}]/u;

describe('MinigameTransitionIntro (Post-Rehab Explanation & 3-Second Countdown)', () => {
  it('uses a 3-second default countdown and steps cleanly 3 -> 2 -> 1 -> start', () => {
    expect(MINIGAME_INTRO_COUNTDOWN_SECONDS).toBe(3);
    expect(advanceMinigameIntroCountdown(3)).toEqual({ nextSeconds: 2, shouldStart: false });
    expect(advanceMinigameIntroCountdown(2)).toEqual({ nextSeconds: 1, shouldStart: false });
    expect(advanceMinigameIntroCountdown(1)).toEqual({ nextSeconds: 0, shouldStart: true });
  });

  it('matches PhysicalCardGame Left=NO and Right=YES hand controls across TH, EN, and CN', () => {
    const th = getMinigameIntroCopy('th', 10);
    expect(th.leftCardTitle).toContain('ยกมือซ้าย');
    expect(th.leftCardTitle).toContain('ไม่ใช่');
    expect(th.rightCardTitle).toContain('ยกมือขวา');
    expect(th.rightCardTitle).toContain('ใช่');
    expect(th.countdownLabel(3)).toContain('3');
    expect(th.spokenInstruction).toContain('3 วินาที');

    const en = getMinigameIntroCopy('en', 8);
    expect(en.leftCardTitle).toContain('Left Hand = NO');
    expect(en.rightCardTitle).toContain('Right Hand = YES');
    expect(en.badge).toContain('8');

    const cn = getMinigameIntroCopy('cn', 5);
    expect(cn.leftCardTitle).toContain('举左手 = 否');
    expect(cn.rightCardTitle).toContain('举右手 = 是');
    expect(cn.badge).toContain('5');
  });

  it('renders both Left/Right visual guide cards, countdown status, and Start Now button', () => {
    const html = renderToStaticMarkup(
      <MinigameTransitionIntro
        lang="th"
        patientName="นายอรุณี ศรีสมบูรณ์ (HN-198914)"
        questionCount={10}
        onReadyToStart={() => {}}
      />,
    );
    expect(html).toContain('data-testid="minigame-transition-intro"');
    expect(html).toContain('data-testid="minigame-intro-left-guide"');
    expect(html).toContain('data-testid="minigame-intro-right-guide"');
    expect(html).toContain('data-testid="minigame-intro-start-now-btn"');
    expect(html).toContain('ยกมือซ้าย = ไม่ใช่ (NO)');
    expect(html).toContain('ยกมือขวา = ใช่ (YES)');
    expect(html).toContain('เริ่มมินิเกมในอีก 3 วินาที');
  });

  it('wires MinigameTransitionIntro in App.tsx after rehab exercises and contains zero Unicode emojis', () => {
    const rootDir = process.cwd();
    const introSrc = fs.readFileSync(
      path.join(rootDir, 'src', 'components', 'MinigameTransitionIntro.tsx'),
      'utf8',
    );
    const appSrc = fs.readFileSync(path.join(rootDir, 'src', 'App.tsx'), 'utf8');

    expect(EMOJI_RE.test(introSrc)).toBe(false);
    expect(appSrc).toContain('MinigameTransitionIntro');
    expect(appSrc).toContain('setShowMinigamePrepIntro(true)');
    expect(appSrc).toContain('showMinigamePrepIntro ? (');
  });
});
