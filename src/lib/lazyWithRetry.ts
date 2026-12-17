import React from 'react';

const CHUNK_RELOAD_KEY = 'drtech_chunk_reload_ts';
const RELOAD_COOLDOWN_MS = 15000;

export const STALE_CHUNK_ERROR_RE =
  /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|ChunkLoadError|Unable to preload CSS|Cannot read properties of undefined|reading ['"][A-Za-z0-9_]+['"]/i;

let reloadInProgress = false;

export function isStaleChunkReloadInProgress(): boolean {
  return reloadInProgress;
}

export function resetChunkReloadStateForTest(): void {
  reloadInProgress = false;
}

/**
 * Triggers a single cache-busted page reload when an outdated deployment chunk is encountered.
 * Returns true if the reload navigation was initiated (or already active), false if throttled.
 */
export function triggerStaleChunkReload(force = false): boolean {
  if (typeof window === 'undefined') return false;
  if (reloadInProgress && !force) return true;

  if (!force) {
    try {
      const last = Number(window.sessionStorage.getItem(CHUNK_RELOAD_KEY) || '0');
      if (Date.now() - last < RELOAD_COOLDOWN_MS) {
        return false;
      }
      window.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
    } catch {
      // Proceed even when sessionStorage is restricted
    }
  }

  reloadInProgress = true;
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('_r', String(Date.now()));
    window.location.replace(url.toString());
  } catch {
    window.location.reload();
  }
  return true;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface LoadNamedOptions {
  retryDelayMs?: number;
}

/**
 * Loads a named module export with one automatic retry, guarding against `undefined` modules
 * returned when `vite:preloadError` or stale CDN caches interfere with chunk scripts.
 */
export async function loadNamedExport<TKey extends string, TVal>(
  importer: () => Promise<{ [K in TKey]: TVal } | undefined>,
  exportName: TKey,
  options?: LoadNamedOptions,
): Promise<{ default: TVal }> {
  const retryDelayMs = options?.retryDelayMs ?? 250;
  let lastError: unknown;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const mod = await importer();
      if (mod && typeof mod === 'object' && exportName in mod && mod[exportName] !== undefined) {
        return { default: mod[exportName] };
      }
      lastError = new Error(`ChunkLoadError: missing export '${exportName}' after chunk load`);
    } catch (err) {
      lastError = err;
    }

    if (attempt === 0 && retryDelayMs > 0) {
      await sleep(retryDelayMs);
    }
  }

  if (typeof window !== 'undefined' && (isStaleChunkReloadInProgress() || triggerStaleChunkReload())) {
    // Keep Suspense fallback visible while browser navigates to fresh index.html
    return new Promise<never>(() => {});
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError || 'Module load failed'));
}

/**
 * Drop-in resilient replacement for `React.lazy(() => import(...).then(m => ({ default: m.Name })))`.
 * Infers exact component prop types via `TMod[TKey]`.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyNamed<
  TMod extends Record<TKey, React.ComponentType<any>>,
  TKey extends keyof TMod & string,
>(
  importer: () => Promise<TMod>,
  exportName: TKey,
): React.LazyExoticComponent<TMod[TKey]> {
  return React.lazy(() => loadNamedExport<TKey, TMod[TKey]>(importer, exportName));
}
