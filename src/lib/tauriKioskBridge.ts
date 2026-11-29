/**
 * Optional Tauri 2.0 Desktop Kiosk Bridge (`rust/drtech-kiosk-desktop`).
 * Safely no-ops in standard web browsers (0% UX/UI impact) and unlocks native Rust
 * AES-256-GCM Offline Biometric Vault + hardware fullscreen when running inside Tauri Desktop.
 */

export interface TauriKioskDesktopStatus {
  shell: string;
  vaultAlgorithm: string;
  edgeVisionUrl: string;
  fullscreenSupported: boolean;
}

interface TauriInternals {
  invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T>;
}

function getTauriInternals(): TauriInternals | null {
  if (typeof window === 'undefined') return null;
  const internals = (window as unknown as { __TAURI_INTERNALS__?: TauriInternals })
    .__TAURI_INTERNALS__;
  return internals && typeof internals.invoke === 'function' ? internals : null;
}

export function isRunningInTauriKiosk(): boolean {
  return getTauriInternals() !== null;
}

export async function getTauriKioskStatus(): Promise<TauriKioskDesktopStatus | null> {
  const tauri = getTauriInternals();
  if (!tauri) return null;
  try {
    return await tauri.invoke<TauriKioskDesktopStatus>('kiosk_get_status');
  } catch {
    return null;
  }
}

export async function verifyOfflineFaceInTauriVault(params: {
  passphrase: string;
  clinicId: string;
  probeVector: number[];
  probeSkeletal32d?: number[] | null;
  threshold?: number;
}): Promise<{
  matched: boolean;
  patientId?: string | null;
  hn?: string | null;
  fullName?: string | null;
  similarity: number;
  margin: number;
} | null> {
  const tauri = getTauriInternals();
  if (!tauri) return null;
  try {
    return await tauri.invoke('vault_verify_offline_face', {
      passphrase: params.passphrase,
      clinicId: params.clinicId,
      probeVector: params.probeVector,
      probeSkeletal32d: params.probeSkeletal32d ?? null,
      threshold: params.threshold ?? 0.84,
    });
  } catch {
    return null;
  }
}

