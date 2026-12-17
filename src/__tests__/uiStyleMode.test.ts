import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_UI_STYLE_MODE,
  UI_STYLE_STORAGE_KEY,
  applyUiStyleModeToDocument,
  initUiStyleMode,
  normalizeUiStyleMode,
  readStoredUiStyleMode,
  setUiStyleMode,
  toggleUiStyleMode,
} from '../lib/uiStyleMode';
import { UiStyleModeToggle, getUiStyleToggleCopy } from '../components/UiStyleModeToggle';

const EMOJI_RE = /[\p{Extended_Pictographic}\u{FE0F}\u{2600}-\u{27BF}\u{23E9}-\u{23FA}]/u;

function createMockStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    setItem: (key: string, val: string) => {
      map.set(key, val);
    },
    dump: () => Object.fromEntries(map.entries()),
  };
}

function createMockDoc() {
  return {
    documentElement: {
      dataset: {} as Record<string, string | undefined>,
    },
  } as unknown as Document;
}

describe('8-Bit Pixel UX/UI Mode & Modern Live Toggle (Original Fonts Preserved)', () => {
  it('defaults to 8bit mode, persists toggles to storage, and syncs html[data-ui-style]', () => {
    expect(DEFAULT_UI_STYLE_MODE).toBe('8bit');
    expect(normalizeUiStyleMode('modern')).toBe('modern');
    expect(normalizeUiStyleMode('8bit')).toBe('8bit');
    expect(normalizeUiStyleMode('unknown')).toBe('8bit');

    const storage = createMockStorage();
    const doc = createMockDoc();

    expect(readStoredUiStyleMode(storage)).toBe('8bit');
    expect(initUiStyleMode(doc, storage)).toBe('8bit');
    expect(doc.documentElement.dataset.uiStyle).toBe('8bit');

    const toggledToModern = toggleUiStyleMode('8bit', { doc, storage, win: null });
    expect(toggledToModern).toBe('modern');
    expect(storage.getItem(UI_STYLE_STORAGE_KEY)).toBe('modern');
    expect(doc.documentElement.dataset.uiStyle).toBe('modern');
    expect(readStoredUiStyleMode(storage)).toBe('modern');

    const toggledBack = setUiStyleMode('8bit', { doc, storage, win: null });
    expect(toggledBack).toBe('8bit');
    expect(storage.getItem(UI_STYLE_STORAGE_KEY)).toBe('8bit');
    expect(doc.documentElement.dataset.uiStyle).toBe('8bit');

    applyUiStyleModeToDocument('modern', doc);
    expect(doc.documentElement.dataset.uiStyle).toBe('modern');
  });

  it('renders UiStyleModeToggle cleanly in TH/EN/CN with zero Unicode emojis', () => {
    for (const lang of ['th', 'en', 'cn'] as const) {
      const html = renderToStaticMarkup(React.createElement(UiStyleModeToggle, { lang }));
      expect(html).toContain('data-testid="ui-style-mode-toggle"');
      expect(html).toContain('data-ui-style-active="8bit"');
      expect(html).toContain(getUiStyleToggleCopy(lang, '8bit').label);
      expect(EMOJI_RE.test(html)).toBe(false);

      const modernCopy = getUiStyleToggleCopy(lang, 'modern');
      expect(modernCopy.label.length).toBeGreaterThan(2);
      expect(EMOJI_RE.test(modernCopy.label + modernCopy.title + modernCopy.badge)).toBe(false);
    }
  });

  it('defines White-Sky-Navy 8-Bit UX/UI CSS rules without overriding original font-family and with zero emojis', () => {
    const root = process.cwd();
    const css = fs.readFileSync(path.resolve(root, 'src', 'index.css'), 'utf8');
    const htmlBoot = fs.readFileSync(path.resolve(root, 'index.html'), 'utf8');

    expect(htmlBoot).toContain('data-ui-style="8bit"');
    expect(css).toContain('html[data-ui-style="8bit"] body.clinical-mist-bg');
    expect(css).toContain('html[data-ui-style="8bit"] .pixel-stage-surface');
    expect(css).toContain('html[data-ui-style="8bit"] .btn-azure-primary');
    expect(css).toContain('html[data-ui-style="8bit"] .btn-azure-white');
    expect(css).toContain('html[data-ui-style="8bit"] .azure-header-shimmer');
    expect(css).toContain('html[data-ui-style="8bit"] .azure-status-scan');
    expect(css).toContain('html[data-ui-style="8bit"] .drtech-click-spark');

    const startIdx = css.indexOf('html[data-ui-style="8bit"]');
    const endIdx = css.indexOf('@media (prefers-reduced-motion: reduce)', startIdx);
    expect(startIdx).toBeGreaterThan(-1);
    expect(endIdx).toBeGreaterThan(startIdx);
    const eightBitBlock = css.slice(startIdx, endIdx);
    // Original crisp Thai/Latin typography MUST stay preserved
    expect(eightBitBlock).not.toContain('font-family');

    for (const rel of [
      'src/lib/uiStyleMode.ts',
      'src/components/UiStyleModeToggle.tsx',
      'src/__tests__/uiStyleMode.test.ts',
    ]) {
      const content = fs.readFileSync(path.resolve(root, rel), 'utf8');
      expect(EMOJI_RE.test(content), `Unexpected Unicode emoji in ${rel}`).toBe(false);
    }
  });
});

