import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { loadNamedExport, resetChunkReloadStateForTest } from '../lib/lazyWithRetry';

describe('Resilient Lazy Chunk Loading & Preload Recovery', () => {
  it('resolves named exports cleanly on normal dynamic import', async () => {
    resetChunkReloadStateForTest();
    const DemoComp = () => null;
    const mod = await loadNamedExport(
      async () => ({ KioskBiometricLoginView: DemoComp }),
      'KioskBiometricLoginView',
      { retryDelayMs: 0 },
    );
    expect(mod.default).toBe(DemoComp);
  });

  it('guards against undefined module from swallowed vite:preloadError and succeeds on retry', async () => {
    resetChunkReloadStateForTest();
    const DemoComp = () => null;
    const importer = vi
      .fn<() => Promise<{ KioskBiometricLoginView: typeof DemoComp } | undefined>>()
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ KioskBiometricLoginView: DemoComp });

    const mod = await loadNamedExport(importer, 'KioskBiometricLoginView', { retryDelayMs: 0 });
    expect(importer).toHaveBeenCalledTimes(2);
    expect(mod.default).toBe(DemoComp);
  });

  it('rejects cleanly with explicit error when export stays missing in non-window environment', async () => {
    resetChunkReloadStateForTest();
    const importer = vi.fn().mockResolvedValue(undefined);
    await expect(
      loadNamedExport(importer, 'KioskBiometricLoginView', { retryDelayMs: 0 }),
    ).rejects.toThrow(/missing export 'KioskBiometricLoginView'/i);
    expect(importer).toHaveBeenCalledTimes(2);
  });

  it('does not call preventDefault() on vite:preloadError in src/main.tsx and uses lazyNamed in App/Portal', () => {
    const rootDir = process.cwd();
    const mainSrc = fs.readFileSync(path.join(rootDir, 'src/main.tsx'), 'utf8');
    const preloadSectionIdx = mainSrc.indexOf('vite:preloadError');
    expect(preloadSectionIdx).toBeGreaterThan(-1);
    const preloadHandlerSnippet = mainSrc.slice(preloadSectionIdx, preloadSectionIdx + 120);
    expect(preloadHandlerSnippet).not.toContain('preventDefault');

    const appSrc = fs.readFileSync(path.join(rootDir, 'src/App.tsx'), 'utf8');
    expect(appSrc).toContain("lazyNamed(");
    expect(appSrc).not.toMatch(/React\.lazy\s*\(/);

    const portalSrc = fs.readFileSync(path.join(rootDir, 'src/components/ClinicalStaffPortalShell.tsx'), 'utf8');
    expect(portalSrc).toContain("lazyNamed(");
    expect(portalSrc).not.toMatch(/React\.lazy\s*\(/);
  });
});

