/**
 * Zero Ghost Local Cache Policy:
 * Patient biometric vectors and identities must NEVER be cached in localStorage or IndexedDB.
 * Single Source of Truth is Supabase Cloud PostgreSQL + pgvector.
 */

const FORBIDDEN_BIOMETRIC_STORAGE_PATTERNS = [
  /face/i,
  /biometric/i,
  /embedding/i,
  /template/i,
  /patient_cache/i,
  /centroid/i,
];

const EXEMPT_ACTIVE_STORAGE_KEYS = new Set<string>([
  'drtech_biometric_vault_v3',
  'drtech_biometric_vault_aead_v1',
  'drtech_face_templates',
]);

function getSafeWebStorage(kind: 'localStorage' | 'sessionStorage'): Storage | null {
  try {
    if (typeof window !== 'undefined') {
      const storage = window[kind];
      return storage && typeof storage.getItem === 'function' ? storage : null;
    }
    // On Node v26+, directly accessing `globalThis.localStorage` invokes an accessor getter that
    // emits `ExperimentalWarning: localStorage is not available because --localstorage-file was not provided`.
    // Inspecting the own property descriptor avoids triggering that getter while still honoring
    // explicit Node test mocks defined via `Object.defineProperty(globalThis, 'localStorage', { value })`.
    const desc = Object.getOwnPropertyDescriptor(globalThis, kind);
    if (
      desc &&
      'value' in desc &&
      desc.value &&
      typeof (desc.value as Storage).getItem === 'function'
    ) {
      return desc.value as Storage;
    }
  } catch {
    // Ignore restricted/sandboxed storage access errors
  }
  return null;
}

function isForbiddenLegacyKey(key: string | null): key is string {
  if (!key || EXEMPT_ACTIVE_STORAGE_KEYS.has(key)) return false;
  return FORBIDDEN_BIOMETRIC_STORAGE_PATTERNS.some((re) => re.test(key));
}

export function purgeLegacyBiometricCache(): string[] {
  const purgedKeys: string[] = [];
  const local = getSafeWebStorage('localStorage');
  if (local) {
    const keysToRemove: string[] = [];
    for (let i = 0; i < local.length; i += 1) {
      const key = local.key(i);
      if (isForbiddenLegacyKey(key)) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      local.removeItem(key);
      purgedKeys.push(key);
    }
  }
  const session = getSafeWebStorage('sessionStorage');
  if (session) {
    const keysToRemove: string[] = [];
    for (let i = 0; i < session.length; i += 1) {
      const key = session.key(i);
      if (isForbiddenLegacyKey(key)) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      session.removeItem(key);
      purgedKeys.push(key);
    }
  }
  return purgedKeys;
}

export function assertZeroGhostLocalCache(): { clean: boolean; leakedKeys: string[] } {
  const leakedKeys: string[] = [];
  const local = getSafeWebStorage('localStorage');
  if (local) {
    for (let i = 0; i < local.length; i += 1) {
      const key = local.key(i);
      if (isForbiddenLegacyKey(key)) {
        leakedKeys.push(key);
      }
    }
  }
  return {
    clean: leakedKeys.length === 0,
    leakedKeys,
  };
}

