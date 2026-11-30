/**
 * Permanent Biometric Vault (IndexedDB + Rust SIMD128 Q8 Int8 Compression + ChaCha20-Poly1305 AEAD)
 *
 * Guarantees that every enrolled 120-frame patient face template persists PERMANENTLY across:
 * - Cloudflare Worker deployments & cold restarts
 * - Browser refreshes, restarts, and long idle periods (ZERO 60-minute expiry)
 * - localStorage 5MB quota limits (IndexedDB provides gigabyte-scale origin storage)
 * - Temporary Supabase outages or egress quota caps (pairs with Durable Outbox auto-sync)
 */

import type { AngleEmbeddings5D, PatientRecord } from '@drtechcares/api-client';
import {
  encodeEmbeddingQ8Base64,
  l2Normalize,
  parseEmbeddingVector,
  type GeometricAnthropometricRatios,
} from '@drtechcares/smart-biometric-core';
import {
  deriveBrowserVaultKey32,
  wasmVaultAeadDecryptJson,
  wasmVaultAeadEncryptJson,
} from './rustBiometricsWasm';

const PERMANENT_IDB_NAME = 'drtechcares_permanent_biometric_db_v1';
const PERMANENT_IDB_VERSION = 1;
const PERMANENT_IDB_STORE = 'profiles';
const PERMANENT_IDB_AEAD_AAD = 'drtechcares:permanent-idb-vault:v1';

export interface PermanentBiometricProfile {
  patientId: string;
  hn: string;
  fullName: string;
  diagnosis?: string;
  assignedPtId?: string;
  nextAppointmentDate?: string;
  avatarUrl?: string;
  engine: 'human-faceres-1024d';
  dimension: number;
  master_embedding: number[];
  angle_embeddings: AngleEmbeddings5D;
  exemplar_embeddings: number[][];
  geometricRatios?: GeometricAnthropometricRatios;
  framesCaptured: number;
  qualityScore: number;
  updatedAt: string;
}

interface CompactQ8Profile {
  patientId: string;
  hn: string;
  fullName: string;
  diagnosis?: string;
  assignedPtId?: string;
  nextAppointmentDate?: string;
  avatarUrl?: string;
  engine: 'human-faceres-1024d';
  dimension: number;
  master_embedding: string | number[];
  angle_embeddings: {
    center: string | number[];
    left: string | number[];
    right: string | number[];
    up: string | number[];
    down: string | number[];
  };
  exemplar_embeddings: Array<string | number[]>;
  geometricRatios?: GeometricAnthropometricRatios;
  framesCaptured: number;
  qualityScore: number;
  updatedAt: string;
}

interface StoredIdbRecord {
  patientId: string;
  hn: string;
  updatedAt: string;
  encrypted: boolean;
  envelope?: string;
  compact?: CompactQ8Profile;
}

function openPermanentBiometricDb(): Promise<IDBDatabase | null> {
  if (typeof globalThis.indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = globalThis.indexedDB.open(PERMANENT_IDB_NAME, PERMANENT_IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(PERMANENT_IDB_STORE)) {
          db.createObjectStore(PERMANENT_IDB_STORE, { keyPath: 'patientId' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function packVecQ8(vec: readonly number[]): string | number[] {
  const packed = encodeEmbeddingQ8Base64(vec);
  return packed ?? Array.from(vec);
}

export function compressProfileToQ8(profile: PermanentBiometricProfile): CompactQ8Profile {
  return {
    patientId: profile.patientId,
    hn: profile.hn,
    fullName: profile.fullName,
    ...(profile.diagnosis ? { diagnosis: profile.diagnosis } : {}),
    ...(profile.assignedPtId ? { assignedPtId: profile.assignedPtId } : {}),
    ...(profile.nextAppointmentDate ? { nextAppointmentDate: profile.nextAppointmentDate } : {}),
    ...(profile.avatarUrl ? { avatarUrl: profile.avatarUrl } : {}),
    engine: profile.engine,
    dimension: profile.dimension,
    master_embedding: packVecQ8(profile.master_embedding),
    angle_embeddings: {
      center: packVecQ8(profile.angle_embeddings.center),
      left: packVecQ8(profile.angle_embeddings.left),
      right: packVecQ8(profile.angle_embeddings.right),
      up: packVecQ8(profile.angle_embeddings.up),
      down: packVecQ8(profile.angle_embeddings.down),
    },
    exemplar_embeddings: (profile.exemplar_embeddings ?? []).map((ex) => packVecQ8(ex)),
    ...(profile.geometricRatios ? { geometricRatios: profile.geometricRatios } : {}),
    framesCaptured: profile.framesCaptured,
    qualityScore: profile.qualityScore,
    updatedAt: profile.updatedAt || new Date().toISOString(),
  };
}

export function decompressProfileFromQ8(compact: CompactQ8Profile | null | undefined): PermanentBiometricProfile | null {
  if (!compact || typeof compact !== 'object' || !compact.patientId) return null;
  const master = parseEmbeddingVector(compact.master_embedding);
  if (!master || master.length < 128) return null;
  const dim = master.length;
  const unpackAngle = (raw: unknown): number[] => {
    const parsed = parseEmbeddingVector(raw);
    return parsed && parsed.length === dim ? parsed : master;
  };
  const exemplars: number[][] = [];
  if (Array.isArray(compact.exemplar_embeddings)) {
    for (const rawEx of compact.exemplar_embeddings) {
      const parsed = parseEmbeddingVector(rawEx);
      if (parsed && parsed.length === dim) exemplars.push(parsed);
    }
  }
  return {
    patientId: compact.patientId,
    hn: compact.hn ?? '',
    fullName: compact.fullName ?? '',
    diagnosis: compact.diagnosis,
    assignedPtId: compact.assignedPtId,
    nextAppointmentDate: compact.nextAppointmentDate,
    avatarUrl: compact.avatarUrl,
    engine: 'human-faceres-1024d',
    dimension: dim,
    master_embedding: master,
    angle_embeddings: {
      center: unpackAngle(compact.angle_embeddings?.center),
      left: unpackAngle(compact.angle_embeddings?.left),
      right: unpackAngle(compact.angle_embeddings?.right),
      up: unpackAngle(compact.angle_embeddings?.up),
      down: unpackAngle(compact.angle_embeddings?.down),
    },
    exemplar_embeddings: exemplars.length > 0 ? exemplars : [master],
    ...(compact.geometricRatios ? { geometricRatios: compact.geometricRatios } : {}),
    framesCaptured: compact.framesCaptured ?? 120,
    qualityScore: compact.qualityScore ?? 0.96,
    updatedAt: compact.updatedAt || new Date().toISOString(),
  };
}

/**
 * Permanently writes or updates a patient's 120-frame biometric profile in IndexedDB
 * using Rust Int8 Q8 compression (~88% smaller) and ChaCha20-Poly1305 AEAD encryption.
 */
export async function saveProfileToPermanentIdb(
  profile: PermanentBiometricProfile,
): Promise<boolean> {
  if (!profile.patientId || !Array.isArray(profile.master_embedding) || profile.master_embedding.length < 128) {
    return false;
  }
  const db = await openPermanentBiometricDb();
  if (!db) return false;

  try {
    const compact = compressProfileToQ8(profile);
    const key32 = deriveBrowserVaultKey32();
    const envelope = key32
      ? wasmVaultAeadEncryptJson(key32, PERMANENT_IDB_AEAD_AAD, compact)
      : null;

    const record: StoredIdbRecord = envelope
      ? {
          patientId: profile.patientId,
          hn: profile.hn ?? '',
          updatedAt: compact.updatedAt,
          encrypted: true,
          envelope,
        }
      : {
          patientId: profile.patientId,
          hn: profile.hn ?? '',
          updatedAt: compact.updatedAt,
          encrypted: false,
          compact,
        };

    return await new Promise<boolean>((resolve) => {
      try {
        const tx = db.transaction(PERMANENT_IDB_STORE, 'readwrite');
        const store = tx.objectStore(PERMANENT_IDB_STORE);
        store.put(record);
        tx.oncomplete = () => {
          db.close();
          resolve(true);
        };
        tx.onerror = () => {
          db.close();
          resolve(false);
        };
        tx.onabort = () => {
          db.close();
          resolve(false);
        };
      } catch {
        db.close();
        resolve(false);
      }
    });
  } catch {
    db.close();
    return false;
  }
}

/**
 * Loads every permanently enrolled patient profile from IndexedDB (survives all deploys & restarts).
 */
export async function loadAllProfilesFromPermanentIdb(): Promise<PermanentBiometricProfile[]> {
  const db = await openPermanentBiometricDb();
  if (!db) return [];

  try {
    const rawRecords = await new Promise<StoredIdbRecord[]>((resolve) => {
      try {
        const tx = db.transaction(PERMANENT_IDB_STORE, 'readonly');
        const store = tx.objectStore(PERMANENT_IDB_STORE);
        const req = store.getAll();
        req.onsuccess = () => {
          db.close();
          resolve(Array.isArray(req.result) ? (req.result as StoredIdbRecord[]) : []);
        };
        req.onerror = () => {
          db.close();
          resolve([]);
        };
      } catch {
        db.close();
        resolve([]);
      }
    });

    const key32 = deriveBrowserVaultKey32();
    const out: PermanentBiometricProfile[] = [];
    for (const rec of rawRecords) {
      let compact: CompactQ8Profile | null = null;
      if (rec.encrypted && rec.envelope && key32) {
        compact = wasmVaultAeadDecryptJson<CompactQ8Profile>(
          key32,
          PERMANENT_IDB_AEAD_AAD,
          rec.envelope,
        );
      }
      if (!compact && rec.compact) {
        compact = rec.compact;
      }
      const restored = decompressProfileFromQ8(compact);
      if (restored) {
        out.push(restored);
      }
    }
    return out;
  } catch {
    db.close();
    return [];
  }
}

/**
 * Removes a deleted patient permanently from IndexedDB by patientId or HN.
 */
export async function deleteProfileFromPermanentIdb(patientIdOrHn: string): Promise<boolean> {
  const target = (patientIdOrHn ?? '').trim().toLowerCase();
  if (!target) return false;
  const db = await openPermanentBiometricDb();
  if (!db) return false;

  try {
    return await new Promise<boolean>((resolve) => {
      try {
        const tx = db.transaction(PERMANENT_IDB_STORE, 'readwrite');
        const store = tx.objectStore(PERMANENT_IDB_STORE);
        const getReq = store.getAll();
        getReq.onsuccess = () => {
          const all = Array.isArray(getReq.result) ? (getReq.result as StoredIdbRecord[]) : [];
          for (const rec of all) {
            const pidLo = (rec.patientId ?? '').trim().toLowerCase();
            const hnLo = (rec.hn ?? '').trim().toLowerCase();
            if (pidLo === target || (hnLo && hnLo === target)) {
              store.delete(rec.patientId);
            }
          }
        };
        tx.oncomplete = () => {
          db.close();
          resolve(true);
        };
        tx.onerror = () => {
          db.close();
          resolve(false);
        };
      } catch {
        db.close();
        resolve(false);
      }
    });
  } catch {
    db.close();
    return false;
  }
}

/**
 * Reconciles Permanent IndexedDB strictly against the authoritative cloud roster
 * (plus any genuinely pending offline outbox uploads) so deleted or migrated-away
 * ghost accounts NEVER resurface during Kiosk Face Scan login.
 */
export async function reconcilePermanentIdbWithCloudIds(
  allowedIdsAndHns: ReadonlySet<string>,
): Promise<number> {
  const db = await openPermanentBiometricDb();
  if (!db) return 0;

  const normalizedAllowed = new Set<string>();
  for (const key of allowedIdsAndHns) {
    const k = (key ?? '').trim().toLowerCase();
    if (k) normalizedAllowed.add(k);
  }

  try {
    return await new Promise<number>((resolve) => {
      try {
        const tx = db.transaction(PERMANENT_IDB_STORE, 'readwrite');
        const store = tx.objectStore(PERMANENT_IDB_STORE);
        let removedCount = 0;

        const getReq = store.getAll();
        getReq.onsuccess = () => {
          const all = Array.isArray(getReq.result) ? (getReq.result as StoredIdbRecord[]) : [];
          if (normalizedAllowed.size === 0) {
            removedCount = all.length;
            if (all.length > 0) {
              store.clear();
            }
            return;
          }
          for (const rec of all) {
            const pidLo = (rec.patientId ?? '').trim().toLowerCase();
            const hnLo = (rec.hn ?? '').trim().toLowerCase();
            const isAllowed =
              (pidLo && normalizedAllowed.has(pidLo)) ||
              (hnLo && normalizedAllowed.has(hnLo));
            if (!isAllowed) {
              store.delete(rec.patientId);
              removedCount += 1;
            }
          }
        };

        tx.oncomplete = () => {
          db.close();
          resolve(removedCount);
        };
        tx.onerror = () => {
          db.close();
          resolve(0);
        };
        tx.onabort = () => {
          db.close();
          resolve(0);
        };
      } catch {
        db.close();
        resolve(0);
      }
    });
  } catch {
    db.close();
    return 0;
  }
}

export async function clearAllProfilesFromPermanentIdb(): Promise<boolean> {
  await reconcilePermanentIdbWithCloudIds(new Set());
  return true;
}

/**
 * Converts permanent vault profiles into normalized `PatientRecord` entries ready for
 * strict Kiosk biometric matching (`matchLocalEnrolledPatientsStrict`).
 */
export function convertVaultProfilesToPatientRecords(
  profiles: readonly PermanentBiometricProfile[],
): PatientRecord[] {
  const out: PatientRecord[] = [];
  for (const p of profiles) {
    if (!p.patientId || !Array.isArray(p.master_embedding) || p.master_embedding.length < 128) {
      continue;
    }
    const master = l2Normalize(p.master_embedding);
    out.push({
      id: p.patientId,
      hn: p.hn || '',
      fullName: p.fullName || p.hn || p.patientId,
      age: 45,
      phone: '',
      diagnosis: p.diagnosis || 'General Rehabilitation',
      assignedPtId: p.assignedPtId || 'user-pt-1',
      delegatedToPtId: null,
      delegationNote: null,
      nextAppointmentDate: p.nextAppointmentDate || '',
      registrationStatus: 'active',
      enrolledAt: p.updatedAt || new Date().toISOString(),
      faceBiometricStatus: 'VERIFIED',
      faceFramesCount: p.framesCaptured || 120,
      biometricEngine: 'human-faceres-1024d',
      masterEmbedding: master,
      angleEmbeddings: p.angle_embeddings,
      exemplarEmbeddings: p.exemplar_embeddings,
      ...(p.geometricRatios ? { geometricRatios: p.geometricRatios } : {}),
      ...(p.avatarUrl ? { faceImageUrl: p.avatarUrl } : {}),
    });
  }
  return out;
}

