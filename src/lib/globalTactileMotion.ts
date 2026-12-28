import { playGameSfx } from './gameUiSfx';

export const RIPPLE_LAYER_ID = 'drtech-motion-ripple-layer';
export const SPARK_LAYER_ID = 'drtech-motion-spark-layer';
export const MAX_ACTIVE_RIPPLES = 8;
export const MAX_ACTIVE_SPARK_BURSTS = 6;
export const MAGNETIC_MAX_SHIFT_X = 3.2;
export const MAGNETIC_MAX_SHIFT_Y = 2.6;
export const TILT_3D_MAX_DEG_X = 5.5;
export const TILT_3D_MAX_DEG_Y = 7.5;
export const TACTILE_INTERACTIVE_SELECTOR =
  'button:not(:disabled), [role="button"]:not([aria-disabled="true"]), a[href], .btn-tactile:not(:disabled), .calendar-day-tile:not(:disabled)';
export const TACTILE_TILT_SELECTOR = `${TACTILE_INTERACTIVE_SELECTOR}, .azure-tilt-3d`;

const RIPPLE_FALLBACK_MS = 580;
const SPARK_FALLBACK_MS = 600;
const DARK_CLASS_RE =
  /\b(bg-gradient-|btn-azure-primary|btn-azure-sky|btn-azure-navy|btn-azure-glass|bg-emerald-[5-9]|bg-teal-[5-9]|bg-sky-[5-9]|bg-cyan-[6-9]|bg-blue-[6-9]|bg-indigo-[5-9]|bg-red-[5-9]|bg-rose-[5-9]|bg-slate-[7-9]|bg-\[#0F4C81\]|bg-\[#0B2545\]|bg-\[#0B3A66\]|bg-\[#072047\]|text-white)\b/;

const SPARK_ANGLES_DEG = [12, 57, 102, 147, 192, 237, 282, 327] as const;

const installedDocs = new WeakMap<Document, () => void>();

export interface MagneticOffsetResult {
  mxPercent: number;
  myPercent: number;
  tx: number;
  ty: number;
}

interface PartialElementLike {
  nodeType?: number;
  tagName?: string;
  parentElement?: PartialElementLike | null;
  closest?: (selector: string) => PartialElementLike | null;
  disabled?: boolean;
  hasAttribute?: (name: string) => boolean;
  getAttribute?: (name: string) => string | null;
  setAttribute?: (name: string, value: string) => void;
  removeAttribute?: (name: string) => void;
  dataset?: Record<string, string | undefined>;
  className?: string;
  style?: CSSStyleDeclaration & Record<string, unknown>;
  getBoundingClientRect?: () => { left: number; top: number; width: number; height: number };
}

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return Math.max(0, Math.min(1, value));
}

function setCssVar(el: HTMLElement, name: string, value: string): void {
  const style = (el as unknown as PartialElementLike).style;
  if (!style) return;
  if (typeof style.setProperty === 'function') {
    style.setProperty(name, value);
  } else {
    style[name] = value;
  }
}

function removeCssVar(el: HTMLElement, name: string): void {
  const style = (el as unknown as PartialElementLike).style;
  if (!style) return;
  if (typeof style.removeProperty === 'function') {
    style.removeProperty(name);
  } else {
    delete style[name];
  }
}

/**
 * Pure 60FPS magnetic pointer math: maps pointer position inside a button's rect
 * into cursor-spotlight percentages (0-100%) and gentle GPU translation offsets (px).
 */
export function computeMagneticOffsets(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
): MagneticOffsetResult {
  if (
    !Number.isFinite(clientX) ||
    !Number.isFinite(clientY) ||
    !Number.isFinite(rect.width) ||
    !Number.isFinite(rect.height) ||
    rect.width <= 0 ||
    rect.height <= 0
  ) {
    return { mxPercent: 50, myPercent: 50, tx: 0, ty: 0 };
  }

  const nx = clampUnit((clientX - rect.left) / rect.width);
  const ny = clampUnit((clientY - rect.top) / rect.height);
  const tx = Number(((nx - 0.5) * 2 * MAGNETIC_MAX_SHIFT_X).toFixed(2));
  const ty = Number(((ny - 0.5) * 2 * MAGNETIC_MAX_SHIFT_Y).toFixed(2));

  return {
    mxPercent: Number((nx * 100).toFixed(2)),
    myPercent: Number((ny * 100).toFixed(2)),
    tx,
    ty,
  };
}

/**
 * Pure 60FPS 3D perspective tilt math: computes gentle rotateX / rotateY degrees
 * so cards and buttons subtly angle toward the pointer like VisionOS glass panes.
 */
export function compute3DTiltAngles(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
): { rx: number; ry: number } {
  if (
    !Number.isFinite(clientX) ||
    !Number.isFinite(clientY) ||
    !Number.isFinite(rect.width) ||
    !Number.isFinite(rect.height) ||
    rect.width <= 0 ||
    rect.height <= 0
  ) {
    return { rx: 0, ry: 0 };
  }

  const nx = clampUnit((clientX - rect.left) / rect.width);
  const ny = clampUnit((clientY - rect.top) / rect.height);
  // Subtle attenuation on very wide cards so large hero panels feel poised & luxurious
  const scaleFactor = rect.width > 420 ? 0.45 : 1;
  const rx = Number((((0.5 - ny) * 2 * TILT_3D_MAX_DEG_X) * scaleFactor).toFixed(2));
  const ry = Number((((nx - 0.5) * 2 * TILT_3D_MAX_DEG_Y) * scaleFactor).toFixed(2));
  return { rx, ry };
}

function asElementLike(target: EventTarget | null): PartialElementLike | null {
  if (!target || typeof target !== 'object') return null;
  const candidate = target as PartialElementLike;
  if (candidate.nodeType === 3) {
    return candidate.parentElement ?? null;
  }
  return typeof candidate.closest === 'function' ? candidate : null;
}

/**
 * Resolves the nearest enabled interactive control eligible for click/tap tactile ripples,
 * respecting `[data-no-ripple="true"]` opt-out zones and disabled controls.
 */
export function findTactileTarget(target: EventTarget | null): HTMLElement | null {
  const el = asElementLike(target);
  if (!el || typeof el.closest !== 'function') return null;

  if (el.closest('[data-no-ripple="true"]')) {
    return null;
  }

  const interactive = el.closest(TACTILE_INTERACTIVE_SELECTOR);
  if (!interactive) return null;

  const isDisabled =
    Boolean(interactive.disabled) ||
    Boolean(interactive.hasAttribute?.('disabled')) ||
    interactive.getAttribute?.('aria-disabled') === 'true' ||
    interactive.dataset?.noRipple === 'true' ||
    interactive.getAttribute?.('data-no-ripple') === 'true';

  if (isDisabled) return null;
  return interactive as unknown as HTMLElement;
}

/**
 * Chooses a high-contrast ripple tint (white sheen on dark/gradient buttons, soft medical-sky tint on light surfaces).
 */
export function resolveRippleTint(el: HTMLElement, view?: Window | null): string {
  const className = typeof el.className === 'string' ? el.className : '';
  if (DARK_CLASS_RE.test(className)) {
    return 'rgba(255, 255, 255, 0.42)';
  }

  const win = view ?? (typeof window !== 'undefined' ? window : null);
  if (win && typeof win.getComputedStyle === 'function') {
    try {
      const style = win.getComputedStyle(el);
      if (style.backgroundImage && style.backgroundImage !== 'none' && style.backgroundImage.includes('gradient')) {
        return 'rgba(255, 255, 255, 0.42)';
      }
      const rgbMatch = style.backgroundColor?.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?/i);
      if (rgbMatch) {
        const r = Number(rgbMatch[1]);
        const g = Number(rgbMatch[2]);
        const b = Number(rgbMatch[3]);
        const alpha = rgbMatch[4] !== undefined ? Number(rgbMatch[4]) : 1;
        if (alpha > 0.25) {
          const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
          if (luminance < 0.62) {
            return 'rgba(255, 255, 255, 0.42)';
          }
        }
      }
    } catch {
      // Fallback safely to clinical sky tint
    }
  }

  return 'rgba(14, 165, 233, 0.24)';
}

function getOrCreateRippleLayer(doc: Document): HTMLElement | null {
  if (!doc.body) return null;
  const existing = doc.getElementById(RIPPLE_LAYER_ID);
  if (existing) return existing;

  const layer = doc.createElement('div');
  layer.id = RIPPLE_LAYER_ID;
  layer.setAttribute('aria-hidden', 'true');
  doc.body.appendChild(layer);
  return layer;
}

/**
 * Spawns a GPU-composited ripple inside `#drtech-motion-ripple-layer` (outside React-owned DOM trees).
 */
export function spawnTactileRipple(
  el: HTMLElement,
  clientX: number,
  clientY: number,
  doc?: Document,
): boolean {
  const targetDoc = doc ?? (typeof document !== 'undefined' ? document : null);
  if (!targetDoc || typeof el.getBoundingClientRect !== 'function') return false;

  const rect = el.getBoundingClientRect();
  if (!Number.isFinite(rect.width) || !Number.isFinite(rect.height) || rect.width < 8 || rect.height < 8) {
    return false;
  }

  const layer = getOrCreateRippleLayer(targetDoc);
  if (!layer) return false;

  while (layer.children.length >= MAX_ACTIVE_RIPPLES && layer.firstElementChild) {
    layer.firstElementChild.remove();
  }

  const win = targetDoc.defaultView ?? (typeof window !== 'undefined' ? window : null);
  let borderRadius = '12px';
  if (win && typeof win.getComputedStyle === 'function') {
    try {
      borderRadius = win.getComputedStyle(el).borderRadius || '12px';
    } catch {
      borderRadius = '12px';
    }
  }

  const clip = targetDoc.createElement('span');
  clip.className = 'drtech-ripple-clip';
  clip.style.left = `${rect.left}px`;
  clip.style.top = `${rect.top}px`;
  clip.style.width = `${rect.width}px`;
  clip.style.height = `${rect.height}px`;
  clip.style.borderRadius = borderRadius;

  const localX = Math.max(0, Math.min(rect.width, (Number.isFinite(clientX) ? clientX : rect.left + rect.width / 2) - rect.left));
  const localY = Math.max(0, Math.min(rect.height, (Number.isFinite(clientY) ? clientY : rect.top + rect.height / 2) - rect.top));
  const diameter = Math.max(24, Math.ceil(Math.max(rect.width, rect.height) * 2.3));

  const wave = targetDoc.createElement('span');
  wave.className = 'drtech-click-ripple';
  wave.style.left = `${localX}px`;
  wave.style.top = `${localY}px`;
  wave.style.width = `${diameter}px`;
  wave.style.height = `${diameter}px`;
  wave.style.background = resolveRippleTint(el, win);

  clip.appendChild(wave);
  layer.appendChild(clip);

  let removed = false;
  let timerId: ReturnType<typeof setTimeout> | null = null;
  const cleanupClip = () => {
    if (removed) return;
    removed = true;
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
    clip.remove();
  };

  if (typeof wave.addEventListener === 'function') {
    wave.addEventListener('animationend', cleanupClip, { once: true });
  }
  timerId = setTimeout(cleanupClip, RIPPLE_FALLBACK_MS);

  return true;
}

function getOrCreateSparkLayer(doc: Document): HTMLElement | null {
  if (!doc.body) return null;
  const existing = doc.getElementById(SPARK_LAYER_ID);
  if (existing) return existing;

  const layer = doc.createElement('div');
  layer.id = SPARK_LAYER_ID;
  layer.setAttribute('aria-hidden', 'true');
  doc.body.appendChild(layer);
  return layer;
}

/**
 * Spawns a crisp 6-particle 60FPS GPU sky-blue/white crystal spark burst around click/tap points
 * inside `#drtech-motion-spark-layer` (outside React-owned DOM trees).
 */
export function spawnClickSparkles(
  el: HTMLElement,
  clientX: number,
  clientY: number,
  doc?: Document,
): boolean {
  const targetDoc = doc ?? (typeof document !== 'undefined' ? document : null);
  if (!targetDoc || typeof el.getBoundingClientRect !== 'function') return false;

  const rect = el.getBoundingClientRect();
  if (!Number.isFinite(rect.width) || !Number.isFinite(rect.height) || rect.width < 8 || rect.height < 8) {
    return false;
  }

  const layer = getOrCreateSparkLayer(targetDoc);
  if (!layer) return false;

  while (layer.children.length >= MAX_ACTIVE_SPARK_BURSTS && layer.firstElementChild) {
    layer.firstElementChild.remove();
  }

  const win = targetDoc.defaultView ?? (typeof window !== 'undefined' ? window : null);
  const isDarkSurface = resolveRippleTint(el, win) === 'rgba(255, 255, 255, 0.42)';
  const originX = Number.isFinite(clientX) ? clientX : rect.left + rect.width / 2;
  const originY = Number.isFinite(clientY) ? clientY : rect.top + rect.height / 2;

  const burst = targetDoc.createElement('span');
  burst.className = 'drtech-spark-burst';
  burst.style.left = `${originX}px`;
  burst.style.top = `${originY}px`;

  const palette = isDarkSurface
    ? ['#ffffff', '#a7f3d0', '#38bdf8', '#6ee7b7']
    : ['#0284c7', '#34d399', '#0f4c81', '#38bdf8'];

  // Expanding holographic click shockwave ring
  const shockRing = targetDoc.createElement('span');
  shockRing.className = 'drtech-click-shockring';
  shockRing.style.borderColor = isDarkSurface
    ? 'rgba(224, 242, 254, 0.85)'
    : 'rgba(14, 165, 233, 0.72)';
  burst.appendChild(shockRing);

  SPARK_ANGLES_DEG.forEach((deg, idx) => {
    const rad = (deg * Math.PI) / 180;
    const dist = idx % 2 === 0 ? 38 : 25;
    const dx = Number((Math.cos(rad) * dist).toFixed(1));
    const dy = Number((Math.sin(rad) * dist).toFixed(1));
    const spark = targetDoc.createElement('span');
    spark.className =
      idx % 2 === 0 ? 'drtech-click-spark drtech-click-spark-ray' : 'drtech-click-spark drtech-click-spark-diamond';
    setCssVar(spark, '--spark-x', `${dx}px`);
    setCssVar(spark, '--spark-y', `${dy}px`);
    setCssVar(spark, '--spark-rot', `${deg}deg`);
    spark.style.background = palette[idx % palette.length];
    burst.appendChild(spark);
  });

  layer.appendChild(burst);

  let removed = false;
  let timerId: ReturnType<typeof setTimeout> | null = null;
  const cleanupBurst = () => {
    if (removed) return;
    removed = true;
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
    burst.remove();
  };

  if (typeof shockRing.addEventListener === 'function') {
    shockRing.addEventListener('animationend', cleanupBurst, { once: true });
  }
  timerId = setTimeout(cleanupBurst, SPARK_FALLBACK_MS);

  return true;
}

interface MagneticSpringState {
  el: HTMLElement;
  curX: number;
  curY: number;
  curRx: number;
  curRy: number;
  targetX: number;
  targetY: number;
  targetRx: number;
  targetRy: number;
  mxPercent: number;
  myPercent: number;
  active: boolean;
}

function findTiltEligibleTarget(target: EventTarget | null): HTMLElement | null {
  const el = asElementLike(target);
  if (!el || typeof el.closest !== 'function') return null;
  if (el.closest('[data-no-lift="true"]')) return null;

  const interactive = findTactileTarget(target);
  if (interactive && isLiftEligible(interactive)) {
    return interactive;
  }

  const tiltCard = el.closest('.azure-tilt-3d');
  if (!tiltCard) return null;
  return tiltCard as unknown as HTMLElement;
}

function isLiftEligible(el: HTMLElement | null): el is HTMLElement {
  if (!el) return false;
  const like = el as unknown as PartialElementLike;
  if (like.getAttribute?.('data-no-lift') === 'true') return false;
  if (like.closest?.('[data-no-lift="true"]')) return false;
  return true;
}

/**
 * Installs a single delegated pointer + keyboard tactile ripple, crystal sparkle, and
 * 60FPS requestAnimationFrame magnetic/3D-tilt/spotlight spring controller on `doc` (idempotent per document).
 */
export function installGlobalTactileMotion(doc?: Document): () => void {
  const targetDoc = doc ?? (typeof document !== 'undefined' ? document : null);
  if (!targetDoc) {
    return () => {};
  }

  const existingCleanup = installedDocs.get(targetDoc);
  if (existingCleanup) {
    return existingCleanup;
  }

  const win = targetDoc.defaultView ?? (typeof window !== 'undefined' ? window : null);
  const springStates = new Map<HTMLElement, MagneticSpringState>();
  let hoveredEl: HTMLElement | null = null;
  let hoveredRect: { left: number; top: number; width: number; height: number } | null = null;
  let hoveredRectTs = 0;
  let rafId: number | null = null;
  let lastFrameMs = 0;

  const applySpringVars = (state: MagneticSpringState) => {
    setCssVar(state.el, '--btn-mx', `${state.mxPercent}%`);
    setCssVar(state.el, '--btn-my', `${state.myPercent}%`);
    setCssVar(state.el, '--btn-tx', `${state.curX.toFixed(2)}px`);
    setCssVar(state.el, '--btn-ty', `${state.curY.toFixed(2)}px`);
    setCssVar(state.el, '--btn-rx', `${state.curRx.toFixed(2)}deg`);
    setCssVar(state.el, '--btn-ry', `${state.curRy.toFixed(2)}deg`);
  };

  const clearSpringVars = (el: HTMLElement) => {
    removeCssVar(el, '--btn-tx');
    removeCssVar(el, '--btn-ty');
    removeCssVar(el, '--btn-rx');
    removeCssVar(el, '--btn-ry');
    removeCssVar(el, '--btn-mx');
    removeCssVar(el, '--btn-my');
    (el as unknown as PartialElementLike).removeAttribute?.('data-btn-hovered');
  };

  const stepMotionFrame = (now: number) => {
    rafId = null;
    const dtSec = lastFrameMs > 0 ? Math.min(0.05, Math.max(0.004, (now - lastFrameMs) / 1000)) : 1 / 60;
    lastFrameMs = now;
    // Frame-rate-independent exponential spring damping (locked silk at 60Hz, 120Hz, 144Hz+)
    const lerpFactor = 1 - Math.exp(-dtSec * 16);

    for (const [el, state] of springStates.entries()) {
      state.curX += (state.targetX - state.curX) * lerpFactor;
      state.curY += (state.targetY - state.curY) * lerpFactor;
      state.curRx += (state.targetRx - state.curRx) * lerpFactor;
      state.curRy += (state.targetRy - state.curRy) * lerpFactor;

      const settled =
        !state.active &&
        Math.abs(state.curX) < 0.04 &&
        Math.abs(state.curY) < 0.04 &&
        Math.abs(state.curRx) < 0.05 &&
        Math.abs(state.curRy) < 0.05;

      if (settled) {
        clearSpringVars(el);
        springStates.delete(el);
      } else {
        applySpringVars(state);
      }
    }

    if (springStates.size > 0 && win && typeof win.requestAnimationFrame === 'function') {
      rafId = win.requestAnimationFrame(stepMotionFrame);
    } else {
      lastFrameMs = 0;
    }
  };

  const ensureLoopRunning = () => {
    if (rafId !== null) return;
    if (win && typeof win.requestAnimationFrame === 'function') {
      lastFrameMs = 0;
      rafId = win.requestAnimationFrame(stepMotionFrame);
    } else {
      // Fallback when rAF is unavailable (e.g., headless Node tests)
      for (const state of springStates.values()) {
        state.curX = state.targetX;
        state.curY = state.targetY;
        state.curRx = state.targetRx;
        state.curRy = state.targetRy;
        applySpringVars(state);
      }
    }
  };

  const releaseHoveredEl = (el: HTMLElement | null) => {
    if (!el) return;
    const state = springStates.get(el);
    if (state) {
      state.active = false;
      state.targetX = 0;
      state.targetY = 0;
      state.targetRx = 0;
      state.targetRy = 0;
      (el as unknown as PartialElementLike).removeAttribute?.('data-btn-hovered');
      ensureLoopRunning();
    }
  };

  const handlePointerMove = (evt: Event) => {
    const pointerEvt = evt as PointerEvent;
    if (pointerEvt.pointerType === 'touch') return;
    const interactive = findTiltEligibleTarget(evt.target);

    if (hoveredEl && hoveredEl !== interactive) {
      releaseHoveredEl(hoveredEl);
      hoveredRect = null;
    }
    const elementChanged = hoveredEl !== interactive;
    hoveredEl = interactive;

    if (!interactive || typeof interactive.getBoundingClientRect !== 'function') {
      hoveredRect = null;
      return;
    }

    const nowMs = Date.now();
    if (elementChanged || !hoveredRect || nowMs - hoveredRectTs > 200) {
      hoveredRect = interactive.getBoundingClientRect();
      hoveredRectTs = nowMs;
    }
    const rect = hoveredRect;
    const offsets = computeMagneticOffsets(pointerEvt.clientX, pointerEvt.clientY, rect);
    const tilt = compute3DTiltAngles(pointerEvt.clientX, pointerEvt.clientY, rect);
    let state = springStates.get(interactive);
    if (!state) {
      state = {
        el: interactive,
        curX: 0,
        curY: 0,
        curRx: 0,
        curRy: 0,
        targetX: offsets.tx,
        targetY: offsets.ty,
        targetRx: tilt.rx,
        targetRy: tilt.ry,
        mxPercent: offsets.mxPercent,
        myPercent: offsets.myPercent,
        active: true,
      };
      springStates.set(interactive, state);
    } else {
      state.active = true;
      state.targetX = offsets.tx;
      state.targetY = offsets.ty;
      state.targetRx = tilt.rx;
      state.targetRy = tilt.ry;
      state.mxPercent = offsets.mxPercent;
      state.myPercent = offsets.myPercent;
    }
    (interactive as unknown as PartialElementLike).setAttribute?.('data-btn-hovered', 'true');
    ensureLoopRunning();
  };

  const handlePointerLeaveDoc = () => {
    if (hoveredEl) {
      releaseHoveredEl(hoveredEl);
      hoveredEl = null;
    }
  };

  const handlePointerDown = (evt: Event) => {
    const pointerEvt = evt as PointerEvent;
    if (typeof pointerEvt.button === 'number' && pointerEvt.button > 0) return;
    const interactive = findTactileTarget(evt.target);
    if (!interactive) return;
    spawnTactileRipple(interactive, pointerEvt.clientX, pointerEvt.clientY, targetDoc);
    spawnClickSparkles(interactive, pointerEvt.clientX, pointerEvt.clientY, targetDoc);
    if (interactive.getAttribute?.('data-no-sfx') !== 'true') {
      playGameSfx('tap');
    }
  };

  const handleKeyDown = (evt: Event) => {
    const keyEvt = evt as KeyboardEvent;
    if (keyEvt.repeat || (keyEvt.key !== 'Enter' && keyEvt.key !== ' ')) return;
    const rawTarget = asElementLike(evt.target);
    if (rawTarget?.tagName === 'INPUT' || rawTarget?.tagName === 'TEXTAREA' || rawTarget?.tagName === 'SELECT') {
      return;
    }
    const interactive = findTactileTarget(evt.target);
    if (!interactive) return;
    const rect = interactive.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    spawnTactileRipple(interactive, centerX, centerY, targetDoc);
    spawnClickSparkles(interactive, centerX, centerY, targetDoc);
    if (interactive.getAttribute?.('data-no-sfx') !== 'true') {
      playGameSfx('tap');
    }
  };

  targetDoc.addEventListener('pointermove', handlePointerMove, { passive: true });
  targetDoc.addEventListener('pointercancel', handlePointerLeaveDoc, { passive: true });
  targetDoc.addEventListener('pointerdown', handlePointerDown, { passive: true });
  targetDoc.addEventListener('keydown', handleKeyDown, { passive: true });
  win?.addEventListener?.('blur', handlePointerLeaveDoc);

  const dispose = () => {
    targetDoc.removeEventListener('pointermove', handlePointerMove);
    targetDoc.removeEventListener('pointercancel', handlePointerLeaveDoc);
    targetDoc.removeEventListener('pointerdown', handlePointerDown);
    targetDoc.removeEventListener('keydown', handleKeyDown);
    win?.removeEventListener?.('blur', handlePointerLeaveDoc);
    if (rafId !== null && win && typeof win.cancelAnimationFrame === 'function') {
      win.cancelAnimationFrame(rafId);
      rafId = null;
    }
    for (const el of springStates.keys()) {
      clearSpringVars(el);
    }
    springStates.clear();
    hoveredEl = null;
    targetDoc.getElementById(RIPPLE_LAYER_ID)?.remove();
    targetDoc.getElementById(SPARK_LAYER_ID)?.remove();
    installedDocs.delete(targetDoc);
  };

  installedDocs.set(targetDoc, dispose);
  return dispose;
}

