import { useCallback, useEffect, useState } from 'react';

export type UiStyleMode = '8bit' | 'modern';

export const UI_STYLE_STORAGE_KEY = 'drtechcares.ui_style_mode';
export const UI_STYLE_CHANGE_EVENT = 'drtech:ui-style-change';
export const DEFAULT_UI_STYLE_MODE: UiStyleMode = '8bit';

export function normalizeUiStyleMode(raw: unknown): UiStyleMode {
  return raw === 'modern' ? 'modern' : '8bit';
}

export function readStoredUiStyleMode(storage?: Pick<Storage, 'getItem'> | null): UiStyleMode {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    const saved = store?.getItem(UI_STYLE_STORAGE_KEY);
    if (saved === '8bit' || saved === 'modern') {
      return saved;
    }
  } catch {
    // Ignore restricted storage environments (SSR / privacy mode)
  }
  return DEFAULT_UI_STYLE_MODE;
}

export function applyUiStyleModeToDocument(mode: UiStyleMode, doc?: Document | null): void {
  const targetDoc = doc ?? (typeof document !== 'undefined' ? document : null);
  if (!targetDoc?.documentElement) return;
  targetDoc.documentElement.dataset.uiStyle = mode;
}

export function initUiStyleMode(
  doc?: Document | null,
  storage?: Pick<Storage, 'getItem'> | null,
): UiStyleMode {
  const mode = readStoredUiStyleMode(storage);
  applyUiStyleModeToDocument(mode, doc);
  return mode;
}

export function setUiStyleMode(
  nextMode: UiStyleMode,
  opts?: { doc?: Document | null; storage?: Pick<Storage, 'setItem'> | null; win?: Window | null },
): UiStyleMode {
  const mode = normalizeUiStyleMode(nextMode);
  try {
    const store = opts?.storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    store?.setItem(UI_STYLE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage write errors
  }

  applyUiStyleModeToDocument(mode, opts?.doc);

  const targetWin = opts?.win ?? (typeof window !== 'undefined' ? window : null);
  if (targetWin && typeof targetWin.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
    targetWin.dispatchEvent(new CustomEvent<UiStyleMode>(UI_STYLE_CHANGE_EVENT, { detail: mode }));
  }

  return mode;
}

export function toggleUiStyleMode(
  current: UiStyleMode,
  opts?: { doc?: Document | null; storage?: Pick<Storage, 'setItem'> | null; win?: Window | null },
): UiStyleMode {
  return setUiStyleMode(current === '8bit' ? 'modern' : '8bit', opts);
}

/**
 * Shared reactive hook keeping 8-Bit <-> Modern UI mode synced across all headers & modals.
 */
export function useUiStyleMode(): {
  uiStyle: UiStyleMode;
  is8Bit: boolean;
  setStyle: (mode: UiStyleMode) => void;
  toggleStyle: () => void;
} {
  const [uiStyle, setUiStyle] = useState<UiStyleMode>(() => {
    if (typeof document !== 'undefined') {
      const fromDom = document.documentElement?.dataset?.uiStyle;
      if (fromDom === '8bit' || fromDom === 'modern') {
        return fromDom;
      }
    }
    return readStoredUiStyleMode();
  });

  useEffect(() => {
    const initial = initUiStyleMode();
    setUiStyle(initial);

    if (typeof window === 'undefined') return undefined;

    const handleCustomEvent = (evt: Event) => {
      const detail = (evt as CustomEvent<UiStyleMode>).detail;
      if (detail === '8bit' || detail === 'modern') {
        setUiStyle(detail);
      }
    };

    const handleStorage = (evt: StorageEvent) => {
      if (evt.key === UI_STYLE_STORAGE_KEY) {
        const next = normalizeUiStyleMode(evt.newValue);
        applyUiStyleModeToDocument(next);
        setUiStyle(next);
      }
    };

    window.addEventListener(UI_STYLE_CHANGE_EVENT, handleCustomEvent);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(UI_STYLE_CHANGE_EVENT, handleCustomEvent);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  const setStyle = useCallback((mode: UiStyleMode) => {
    const applied = setUiStyleMode(mode);
    setUiStyle(applied);
  }, []);

  const toggleStyle = useCallback(() => {
    setUiStyle((prev) => toggleUiStyleMode(prev));
  }, []);

  return {
    uiStyle,
    is8Bit: uiStyle === '8bit',
    setStyle,
    toggleStyle,
  };
}

