import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  getMinigameSummaryCloseCopy,
  pickRandomMinigameSummaryCloseSide,
} from '../../apps/kiosk/src/PhysicalCardGame';

const EMOJI_RE = /[\p{Extended_Pictographic}\u{FE0F}\u{2600}-\u{27BF}\u{23E9}-\u{23FA}]/u;
const SHADOW_BLUR_POS_RE = /\.shadowBlur\s*=\s*[1-9]/;

describe('Minigame Summary Touchless Randomized Left/Right Arm-Raise Close', () => {
  it('randomly picks left or right side symmetrically and exposes Thai/EN/CN copy without emojis', () => {
    expect(pickRandomMinigameSummaryCloseSide(() => 0.12)).toBe('left');
    expect(pickRandomMinigameSummaryCloseSide(() => 0.499)).toBe('left');
    expect(pickRandomMinigameSummaryCloseSide(() => 0.5)).toBe('right');
    expect(pickRandomMinigameSummaryCloseSide(() => 0.91)).toBe('right');

    const leftTh = getMinigameSummaryCloseCopy('left', 'th');
    expect(leftTh.sideLabel).toBe('แขนซ้าย');
    expect(leftTh.buttonLabel).toContain('แขนซ้าย');
    expect(leftTh.buttonLabel).toContain('ปิดหน้าต่าง');
    expect(leftTh.wrongArmWarning).toContain('แขนซ้าย');
    expect(leftTh.bothArmsWarning).toContain('แขนซ้าย');

    const rightTh = getMinigameSummaryCloseCopy('right', 'th');
    expect(rightTh.sideLabel).toBe('แขนขวา');
    expect(rightTh.buttonLabel).toContain('แขนขวา');
    expect(rightTh.buttonLabel).toContain('ปิดหน้าต่าง');
    expect(rightTh.wrongArmWarning).toContain('แขนขวา');
    expect(rightTh.bothArmsWarning).toContain('แขนขวา');

    for (const lang of ['th', 'en', 'cn'] as const) {
      for (const side of ['left', 'right'] as const) {
        const serialized = JSON.stringify(getMinigameSummaryCloseCopy(side, lang));
        expect(EMOJI_RE.test(serialized)).toBe(false);
      }
    }
  });

  it('wires randomized Left/Right touchless close UI exclusively in PhysicalCardGame summary screen with zero emojis', () => {
    const physicalCardPath = path.resolve(
      process.cwd(),
      'apps',
      'kiosk',
      'src',
      'PhysicalCardGame.tsx',
    );
    const src = fs.readFileSync(physicalCardPath, 'utf8');

    expect(src).toContain('minigame-summary-touchless-close');
    expect(src).toContain('minigame_summary_close');
    expect(src).toContain('pickRandomMinigameSummaryCloseSide');
    expect(src).toContain('TouchlessHandStatusBanner');
    expect(src).toContain('TouchlessGestureProgressFill');
    expect(src).toContain('TouchlessGestureBadge');
    expect(src).toContain('minigame-summary-wrong-hand-banner');

    expect(EMOJI_RE.test(src)).toBe(false);
    expect(SHADOW_BLUR_POS_RE.test(src)).toBe(false);
  });
});

