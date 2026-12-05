import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DrTechCaresApiClient, PatientBiometricIndexEntry } from '@drtechcares/api-client';
import {
  CANONICAL_HUMAN_FACE_BASELINE_512,
  FACE_EMBEDDING_DIM,
  assertZeroGhostLocalCache,
  l2Normalize,
  purgeLegacyBiometricCache,
} from '@drtechcares/smart-biometric-core';
import {
  BIOMETRIC_ENGINE_ID,
  BIOMETRIC_VAULT_AEAD_STORAGE_KEY,
  BIOMETRIC_VAULT_STORAGE_KEY,
  buildBiometricProfileFromSamples,
  cosineSimilarityNormalized,
  evaluateLiveMatch1toN,
  loadEnrolledPatientsWithBiometrics,
  normalizeVector,
  readLocalBiometricVault,
  removeProfileFromLocalBiometricVault,
  saveProfileToLocalBiometricVault,
  type EnrolledBiometricCandidate,
} from '../lib/biometricEngine';
import { identifyPatient1toN } from '../lib/faceMatcher';
import { verifyOwnerFace1to1, type OwnerBiometricTemplate } from '../lib/ownerBiometricLock';
import {
  OWNER_GUARD_MAX_JS_ARM_SHIELD_MS,
  createInitialAccountOwnerGuardState,
  evaluateDetectedFacesAgainstOwner,
  evaluateJsArmShieldFallback,
  stepAccountOwnerGuardState,
} from '../hooks/useAccountOwnerFaceGuard';
import {
  getNextMonotonicHandDetectTs,
  getNextMonotonicPoseDetectTs,
  getNextMonotonicRehabFaceDetectTs,
  getNextMonotonicVideoDetectTs,
  invalidateVisionCache,
  resetBiometricVisionCacheForTests,
} from '../lib/biometricVisionCache';
import {
  RustHospitalVectorIndex,
  deriveBrowserVaultKey32,
  initRustBiometricsWasmFromBytes,
  wasmAnalyzeRppgHeartbeat,
  wasmBatchMatch1ToN,
  wasmFuseQualityWeightedTemplate,
  wasmVaultAeadEncryptJson,
} from '../lib/rustBiometricsWasm';
import { RustBiometricWorkerClient } from '../lib/rustBiometricWorkerClient';
import { playAppleFaceIdSectorTick, playAppleFaceIdUnlockChime } from '../lib/appleFaceIdEngine';

const UNICODE_EMOJI_RE = /[\p{Extended_Pictographic}\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

function makeUnitVec(seed: number, dim = 1024): number[] {
  const out = new Array<number>(dim);
  for (let i = 0; i < dim; i += 1) {
    out[i] = Math.sin((i + 1) * (seed * 1.13 + 0.19)) + 0.45 * Math.cos((i + 5) * (seed + 0.37));
  }
  return normalizeVector(out);
}

function makeHybrid512Vec(seed: number, legacyV1 = false): number[] {
  const out = new Array<number>(FACE_EMBEDDING_DIM);
  let s = seed >>> 0;
  for (let i = 0; i < FACE_EMBEDDING_DIM; i += 1) {
    s = (s * 1664525 + 1013904223 + i * 31) >>> 0;
    const wave = ((s % 2000) / 1000 - 1) * (legacyV1 ? (i >= 256 ? 0.01 : 0.35) : 0.45);
    out[i] = CANONICAL_HUMAN_FACE_BASELINE_512[i] * (legacyV1 ? (i >= 256 ? 0.65 : 0.5) : 0.48) + wave;
  }
  return l2Normalize(out);
}

function makePatch384(seed: number): number[] {
  const vals = new Array<number>(384);
  for (let i = 0; i < 384; i += 1) {
    vals[i] = Math.sin((i + 1) * seed * 0.17) + 0.5 * Math.cos((i + 3) * seed * 0.29);
  }
  const mean = vals.reduce((acc, v) => acc + v, 0) / vals.length;
  const std = Math.sqrt(vals.reduce((acc, v) => acc + (v - mean) ** 2, 0) / vals.length) || 1;
  return vals.map((v) => Number(((v - mean) / std).toFixed(4)));
}

function makeCandidate1024(
  patientId: string,
  hn: string,
  fullName: string,
  vec: number[],
): EnrolledBiometricCandidate {
  const angle = {
    center: vec,
    left: vec,
    right: vec,
    up: vec,
    down: vec,
  };
  return {
    patientId,
    hn,
    fullName,
    diagnosis: 'Elderly Rehab',
    assignedPtId: 'pt-01',
    nextAppointmentDate: '2026-12-10',
    framesCaptured: 120,
    qualityScore: 0.96,
    biometricEngine: BIOMETRIC_ENGINE_ID,
    dimension: vec.length,
    master_embedding: vec,
    angle_embeddings: angle,
    exemplar_embeddings: [vec],
    sourceEntry: {
      patientId,
      hn,
      fullName,
      diagnosis: 'Elderly Rehab',
      assignedPtId: 'pt-01',
      nextAppointmentDate: '2026-12-10',
      framesCaptured: 120,
      qualityScore: 0.96,
      masterEmbedding: vec,
      angleEmbeddings: angle,
      exemplarEmbeddings: [vec],
      biometricEngine: BIOMETRIC_ENGINE_ID,
    } as PatientBiometricIndexEntry,
  };
}

function createFakeIndexedDb(initialRecords: Array<{ patientId: string; hn: string; updatedAt: string; encrypted: boolean; compact: unknown }>) {
  const storeMap = new Map<string, unknown>();
  for (const r of initialRecords) {
    storeMap.set(r.patientId, r);
  }
  const mockIdb = {
    open: () => {
      const req: Record<string, unknown> = {
        result: {
          objectStoreNames: { contains: () => true },
          createObjectStore: () => ({}),
          close: () => {},
          transaction: (_storeName: string, _mode: string) => {
            const tx: Record<string, unknown> = {
              oncomplete: null,
              onerror: null,
              onabort: null,
              objectStore: () => ({
                getAll: () => {
                  const getReq: Record<string, unknown> = {
                    result: Array.from(storeMap.values()),
                    onsuccess: null,
                    onerror: null,
                  };
                  queueMicrotask(() => {
                    if (typeof getReq.onsuccess === 'function') {
                      (getReq.onsuccess as () => void)();
                    }
                    queueMicrotask(() => {
                      if (typeof tx.oncomplete === 'function') {
                        (tx.oncomplete as () => void)();
                      }
                    });
                  });
                  return getReq;
                },
                put: (rec: { patientId: string }) => {
                  storeMap.set(rec.patientId, rec);
                  queueMicrotask(() => {
                    if (typeof tx.oncomplete === 'function') {
                      (tx.oncomplete as () => void)();
                    }
                  });
                },
                delete: (key: string) => {
                  storeMap.delete(key);
                },
                clear: () => {
                  storeMap.clear();
                },
              }),
            };
            return tx;
          },
        },
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      queueMicrotask(() => {
        if (typeof req.onsuccess === 'function') {
          (req.onsuccess as () => void)();
        }
      });
      return req;
    },
  };
  return { mockIdb, storeMap };
}

describe('Biometrics Full-Project Audit Regression Fixes', () => {
  const originalLsDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalIdbDesc = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  const storageMap = new Map<string, string>();
  let failKeyOnSet: string | null = null;

  beforeEach(() => {
    storageMap.clear();
    failKeyOnSet = null;
    resetBiometricVisionCacheForTests();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => storageMap.get(key) ?? null,
        setItem: (key: string, val: string) => {
          if (failKeyOnSet && key === failKeyOnSet) {
            const err = new Error('QuotaExceededError');
            err.name = 'QuotaExceededError';
            throw err;
          }
          storageMap.set(key, val);
        },
        removeItem: (key: string) => {
          storageMap.delete(key);
        },
        clear: () => {
          storageMap.clear();
        },
        key: (idx: number) => Array.from(storageMap.keys())[idx] ?? null,
        get length() {
          return storageMap.size;
        },
      },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalLsDesc) {
      Object.defineProperty(globalThis, 'localStorage', originalLsDesc);
    } else {
      delete (globalThis as Record<string, unknown>).localStorage;
    }
    if (originalIdbDesc) {
      Object.defineProperty(globalThis, 'indexedDB', originalIdbDesc);
    } else {
      delete (globalThis as Record<string, unknown>).indexedDB;
    }
  });

  it('[P0-4 & P1-4] hardens JS arm-shield against unverified PIN/clear-impostor bypass, enforces 7000ms cap, and scores per-face 384-D patchZncc', () => {
    const ownerVec = makeUnitVec(11, 1024);
    const strangerVec = makeUnitVec(999, 1024);
    const ownerPatch = makePatch384(11);
    const strangerPatch = makePatch384(999);

    const impostorEval = evaluateDetectedFacesAgainstOwner({
      faces: [
        {
          embedding: strangerVec,
          embeddingDim: 1024,
          score: 0.94,
          box: { x: 0.3, y: 0.2, width: 0.26, height: 0.34 },
          appearancePatch384: strangerPatch,
        },
      ],
      ownerEmbeddings: [ownerVec],
      ownerAppearancePatch384: ownerPatch,
      probeAppearancePatch384: strangerPatch,
    });
    expect(impostorEval.isClearImpostor).toBe(true);
    expect(impostorEval.matchedOwner).toBe(false);

    // 1. Fresh unverified PIN session (hasVerifiedNeuralOwner = false): raising arm >= 25 deg MUST NOT shield!
    const pinStartRes = evaluateJsArmShieldFallback({
      prevIdentityStatus: 'VERIFIED_OWNER',
      hasVerifiedNeuralOwner: false,
      evaluation: { ...impostorEval, isClearImpostor: false, faceCount: 0, hasEvaluatedEmbedding: false },
      armsNearOrAboveFace: true,
      activeRomDeg: 65,
      posePersonCount: 1,
      nowMs: 1000,
      shieldStartedAtMs: null,
    });
    expect(pinStartRes.active).toBe(false);

    // 2. Previously neural-verified owner swapped out for a clear impostor holding arm up: MUST NOT shield!
    const clearImpostorShield = evaluateJsArmShieldFallback({
      prevIdentityStatus: 'VERIFIED_OWNER',
      hasVerifiedNeuralOwner: true,
      evaluation: impostorEval,
      armsNearOrAboveFace: true,
      activeRomDeg: 110,
      posePersonCount: 1,
      nowMs: 2000,
      shieldStartedAtMs: null,
    });
    expect(clearImpostorShield.active).toBe(false);

    // Clear impostor locks out to UNAUTHORIZED_PERSON cleanly in 2 checks
    let guard = createInitialAccountOwnerGuardState(1000);
    guard = stepAccountOwnerGuardState(guard, { ...impostorEval, nowMs: 1450 });
    guard = stepAccountOwnerGuardState(guard, { ...impostorEval, nowMs: 1900 });
    expect(guard.identityStatus).toBe('UNAUTHORIZED_PERSON');
    expect(guard.canExercise).toBe(false);

    // 3. Previously neural-verified owner raising arm overhead with occluded face IS shielded up to 7000ms, then expires!
    const occludedEval = {
      matchedOwner: false,
      keepAliveMatched: false,
      isClearImpostor: false,
      bestSimilarity: 0,
      trackedRawBox: null,
      faceCount: 0,
      hasEvaluatedEmbedding: false,
    };
    const shieldStart = evaluateJsArmShieldFallback({
      prevIdentityStatus: 'VERIFIED_OWNER',
      hasVerifiedNeuralOwner: true,
      evaluation: occludedEval,
      armsNearOrAboveFace: true,
      activeRomDeg: 140,
      posePersonCount: 1,
      nowMs: 10_000,
      shieldStartedAtMs: null,
    });
    expect(shieldStart.active).toBe(true);
    expect(shieldStart.nextShieldStartedAtMs).toBe(10_000);

    const shieldAt6s = evaluateJsArmShieldFallback({
      prevIdentityStatus: 'VERIFIED_OWNER',
      hasVerifiedNeuralOwner: true,
      evaluation: occludedEval,
      armsNearOrAboveFace: true,
      activeRomDeg: 145,
      posePersonCount: 1,
      nowMs: 10_000 + 6000,
      shieldStartedAtMs: shieldStart.nextShieldStartedAtMs,
    });
    expect(shieldAt6s.active).toBe(true);

    const shieldPastCap = evaluateJsArmShieldFallback({
      prevIdentityStatus: 'VERIFIED_OWNER',
      hasVerifiedNeuralOwner: true,
      evaluation: occludedEval,
      armsNearOrAboveFace: true,
      activeRomDeg: 145,
      posePersonCount: 1,
      nowMs: 10_000 + OWNER_GUARD_MAX_JS_ARM_SHIELD_MS + 100,
      shieldStartedAtMs: shieldStart.nextShieldStartedAtMs,
    });
    expect(shieldPastCap.active).toBe(false);

    // 4. Multi-face frame scores each face against its OWN appearancePatch384 (bystander patch cannot block owner)
    const multiFaceEval = evaluateDetectedFacesAgainstOwner({
      faces: [
        {
          embedding: strangerVec,
          embeddingDim: 1024,
          score: 0.95,
          box: { x: 0.1, y: 0.15, width: 0.3, height: 0.38 },
          appearancePatch384: strangerPatch,
        },
        {
          embedding: ownerVec,
          embeddingDim: 1024,
          score: 0.92,
          box: { x: 0.55, y: 0.2, width: 0.22, height: 0.28 },
          appearancePatch384: ownerPatch,
        },
      ],
      ownerEmbeddings: [ownerVec],
      ownerAppearancePatch384: ownerPatch,
      probeAppearancePatch384: strangerPatch,
    });
    expect(multiFaceEval.matchedOwner).toBe(true);
    expect(multiFaceEval.faceCount).toBe(2);
    expect(multiFaceEval.patchZncc).toBeGreaterThan(0.95);

    // 5. Source wiring checks: multi-face maxDetected: 4 and patch384 passed in both Stage 1 & Stage 2
    const root = process.cwd();
    const engineSrc = fs.readFileSync(path.join(root, 'src', 'lib', 'biometricEngine.ts'), 'utf8');
    const guardSrc = fs.readFileSync(path.join(root, 'src', 'hooks', 'useAccountOwnerFaceGuard.ts'), 'utf8');
    expect(engineSrc).toContain('maxDetected: 4');
    expect((guardSrc.match(/ownerAppearancePatch384:/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect((guardSrc.match(/probeAppearancePatch384:/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });

  it('[P0-6 & P1-6] gives fresh cloud embeddings precedence over stale local vault, reconciles IDB ghosts, cleans drtech_patients, and drops stale AEAD on quota error', async () => {
    const staleLocalVec = makeUnitVec(101, 1024);
    const freshCloudVec = makeUnitVec(202, 1024);
    const ghostVec = makeUnitVec(303, 1024);

    const staleLocalProfile = buildBiometricProfileFromSamples(
      [{ bucket: 'center', sharpness: 120, yawDeg: 0, pitchDeg: 0, embedding: staleLocalVec }],
      { patientId: 'pat-reenroll', hn: 'HN-RE-1', fullName: 'Reenrolled Patient' },
    )!;
    const ghostProfile = buildBiometricProfileFromSamples(
      [{ bucket: 'center', sharpness: 120, yawDeg: 0, pitchDeg: 0, embedding: ghostVec }],
      { patientId: 'pat-ghost-idb', hn: 'HN-GHOST-1', fullName: 'Deleted Elsewhere' },
    )!;

    // Seed stale local vault + drtech_patients + IndexedDB (including deleted-elsewhere ghost with NO tombstone)
    saveProfileToLocalBiometricVault(staleLocalProfile);
    const { mockIdb, storeMap } = createFakeIndexedDb([
      {
        patientId: 'pat-reenroll',
        hn: 'HN-RE-1',
        updatedAt: '2026-11-01T00:00:00.000Z',
        encrypted: false,
        compact: staleLocalProfile,
      },
      {
        patientId: 'pat-ghost-idb',
        hn: 'HN-GHOST-1',
        updatedAt: '2026-11-01T00:00:00.000Z',
        encrypted: false,
        compact: ghostProfile,
      },
    ]);
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: mockIdb });

    const freshCloudEntry = makeCandidate1024(
      'pat-reenroll',
      'HN-RE-1',
      'Reenrolled Patient',
      freshCloudVec,
    ).sourceEntry;

    const mockApiClient = {
      getBiometricIndexWithRoster: vi.fn(async () => ({
        index: [freshCloudEntry],
        activePatients: [{ id: 'pat-reenroll', hn: 'HN-RE-1', fullName: 'Reenrolled Patient' }],
        deletedIds: [],
      })),
      getBiometricIndex: vi.fn(async () => [freshCloudEntry]),
      getSupabaseClient: vi.fn(() => null),
    } as unknown as DrTechCaresApiClient;

    const loaded = await loadEnrolledPatientsWithBiometrics(mockApiClient);

    // 1. Deleted-elsewhere ghost MUST be reconciled out of IDB and NEVER resurrected!
    expect(loaded.compatibleCandidates.map((c) => c.patientId)).toEqual(['pat-reenroll']);
    expect(storeMap.has('pat-ghost-idb')).toBe(false);
    expect(storeMap.has('pat-reenroll')).toBe(true);

    // 2. Fresh cloud embedding MUST take precedence over stale local IndexedDB/localStorage embedding!
    const resolved = loaded.compatibleCandidates[0]!;
    expect(cosineSimilarityNormalized(resolved.master_embedding, freshCloudVec)).toBeGreaterThan(0.999);
    expect(cosineSimilarityNormalized(resolved.master_embedding, staleLocalVec)).toBeLessThan(0.5);

    // 3. removeProfileFromLocalBiometricVault removes deleted patient from drtech_patients too
    storageMap.set(
      'drtech_patients',
      JSON.stringify([
        { id: 'pat-reenroll', hn: 'HN-RE-1', fullName: 'Reenrolled Patient' },
        { id: 'pat-keep', hn: 'HN-KEEP-1', fullName: 'Keep Patient' },
      ]),
    );
    removeProfileFromLocalBiometricVault('pat-reenroll');
    expect(readLocalBiometricVault()).toHaveLength(0);
    const remainingMirror = JSON.parse(storageMap.get('drtech_patients') ?? '[]') as Array<{ id: string }>;
    expect(remainingMirror.map((r) => r.id)).toEqual(['pat-keep']);

    // 4. Stale AEAD envelope is immediately removed when AEAD write throws QuotaExceededError
    storageMap.set(BIOMETRIC_VAULT_AEAD_STORAGE_KEY, 'drtech-aead-v1:stale:envelope');
    failKeyOnSet = BIOMETRIC_VAULT_AEAD_STORAGE_KEY;
    const freshProfile = buildBiometricProfileFromSamples(
      [{ bucket: 'center', sharpness: 120, yawDeg: 0, pitchDeg: 0, embedding: freshCloudVec }],
      { patientId: 'pat-fresh-quota', hn: 'HN-Q1', fullName: 'Fresh Quota Patient' },
    )!;
    saveProfileToLocalBiometricVault(freshProfile);
    expect(storageMap.has(BIOMETRIC_VAULT_AEAD_STORAGE_KEY)).toBe(false);
    expect(readLocalBiometricVault().map((p) => p.patientId)).toEqual(['pat-fresh-quota']);
  });

  it('[P1-6] exempts drtech_biometric_vault_aead_v1 in purgeLegacyBiometricCache and assertZeroGhostLocalCache', () => {
    storageMap.set(BIOMETRIC_VAULT_STORAGE_KEY, '[]');
    storageMap.set(BIOMETRIC_VAULT_AEAD_STORAGE_KEY, 'drtech-aead-v1:abc:def');
    storageMap.set('drtech_face_templates', '[]');
    storageMap.set('legacy_biometric_cache_old', 'stale');

    const purged = purgeLegacyBiometricCache();
    expect(purged).toEqual(['legacy_biometric_cache_old']);
    expect(storageMap.has(BIOMETRIC_VAULT_AEAD_STORAGE_KEY)).toBe(true);
    expect(storageMap.has(BIOMETRIC_VAULT_STORAGE_KEY)).toBe(true);
    expect(assertZeroGhostLocalCache().clean).toBe(true);
  });

  it('[P1-7] isolates 512-D vs 1024-D pools, uses livePoseZone in faceMatcher, and separates distinct patients sharing fullName in both matchers', () => {
    const owner1024 = makeUnitVec(41, 1024);
    const owner1024Left = normalizeVector(
      owner1024.map((v, i) => v * 0.96 + makeUnitVec(42, 1024)[i] * 0.04),
    );
    const legacy512Vec = makeHybrid512Vec(555, false);

    const cand1024: PatientBiometricIndexEntry = {
      ...makeCandidate1024('pat-1024-a', 'HN-1024-A', 'Somchai SameName', owner1024).sourceEntry,
      angleEmbeddings: {
        center: owner1024,
        left: owner1024Left,
        right: owner1024,
        up: owner1024,
        down: owner1024,
      },
    };
    const candLegacy512: PatientBiometricIndexEntry = {
      ...cand1024,
      patientId: 'pat-legacy-512',
      hn: 'HN-512-LEGACY',
      fullName: 'Legacy 512 User',
      biometricEngine: 'hybrid-512d',
      masterEmbedding: legacy512Vec,
      angleEmbeddings: {
        center: legacy512Vec,
        left: legacy512Vec,
        right: legacy512Vec,
        up: legacy512Vec,
        down: legacy512Vec,
      },
      exemplarEmbeddings: [legacy512Vec],
    };

    // 1. 1024-D probe against ONLY a 512-D candidate returns NO_CANDIDATES (512-D never enters humanPool!)
    const only512Res = identifyPatient1toN(owner1024, [candLegacy512], {
      engine: 'human-faceres-1024d',
      yawDeg: 0,
      pitchDeg: 0,
    });
    expect(only512Res.matched).toBe(false);
    expect(only512Res.reason).toBe('NO_CANDIDATES');

    // 2. 1024-D angled probe matches cand1024 cleanly and ignores incompatible 512-D candidate
    const angledRes = identifyPatient1toN(owner1024Left, [cand1024, candLegacy512], {
      engine: 'human-faceres-1024d',
      yawDeg: -16,
      pitchDeg: 0,
    });
    expect(angledRes.matched).toBe(true);
    expect(angledRes.bestCandidate?.patientId).toBe('pat-1024-a');
    expect(angledRes.margin).toBe(1);
    expect(angledRes.runnerUpSimilarity).toBe(0);

    // 3. Name-collision separation in evaluateLiveMatch1toN (biometricEngine.ts):
    //    Two distinct patients with identical fullName but different patientId & HN MUST be distinct runners!
    const closeTwinVec = normalizeVector(
      owner1024.map((v, i) => v * 0.96 + makeUnitVec(77, 1024)[i] * 0.28),
    );
    const twinA = makeCandidate1024('pat-same-name-1', 'HN-SN-01', 'Somchai SameName', owner1024);
    const twinB = makeCandidate1024('pat-same-name-2', 'HN-SN-02', 'Somchai SameName', closeTwinVec);
    const midProbe = normalizeVector(owner1024.map((v, i) => v * 0.52 + closeTwinVec[i] * 0.48));

    const bioNameCollision = evaluateLiveMatch1toN(midProbe, [twinA, twinB]);
    expect(bioNameCollision.matched).toBe(false);
    expect(bioNameCollision.topCandidate).toBeNull();
    expect(bioNameCollision.reason).toBe('AMBIGUOUS_CLOSE_CANDIDATES');

    // Same HN duplicate records in evaluateLiveMatch1toN still deduplicate properly
    const sameHnDup = makeCandidate1024('pat-same-name-2', 'HN-SN-01', 'Somchai SameName', closeTwinVec);
    const sameHnRes = evaluateLiveMatch1toN(midProbe, [twinA, sameHnDup]);
    expect(sameHnRes.matched).toBe(true);
  });

  it('[P2-10] selects matching-dimension 512-D hybridV2/legacyV1 fallback probe in verifyOwnerFace1to1 before length rejection', () => {
    const primary1024 = makeUnitVec(500, 1024);
    const v2Owner = makeHybrid512Vec(12345, false);
    const v2Impostor = makeHybrid512Vec(99991, false);
    const v2Template: OwnerBiometricTemplate = {
      patientId: 'pat-v2-fallback',
      hn: 'HN-V2-FB',
      fullName: 'Fallback V2 Owner',
      biometricEngine: 'hybrid-512d',
      masterEmbedding: v2Owner,
      angleEmbeddings: {
        center: v2Owner,
        left: v2Owner,
        right: v2Owner,
        up: v2Owner,
        down: v2Owner,
      },
    };

    // 1024-D primary probe + 512-D hybridV2ProbeVector MUST match 512-D V2 owner
    const v2Match = verifyOwnerFace1to1({
      probeVector: primary1024,
      hybridV2ProbeVector: v2Owner,
      probeEngine: 'human-faceres-1024d',
      ownerTemplate: v2Template,
    });
    expect(v2Match.hasTemplate).toBe(true);
    expect(v2Match.matched).toBe(true);

    const v2Reject = verifyOwnerFace1to1({
      probeVector: primary1024,
      hybridV2ProbeVector: v2Impostor,
      probeEngine: 'human-faceres-1024d',
      ownerTemplate: v2Template,
    });
    expect(v2Reject.hasTemplate).toBe(true);
    expect(v2Reject.matched).toBe(false);

    // 1024-D primary probe + 512-D legacyV1ProbeVector MUST match 512-D Legacy V1 owner
    const v1Owner = makeHybrid512Vec(54321, true);
    const v1Impostor = makeHybrid512Vec(88881, true);
    const v1Template: OwnerBiometricTemplate = {
      patientId: 'pat-v1-fallback',
      hn: 'HN-V1-FB',
      fullName: 'Fallback V1 Owner',
      masterEmbedding: v1Owner,
      angleEmbeddings: {
        center: v1Owner,
        left: v1Owner,
        right: v1Owner,
        up: v1Owner,
        down: v1Owner,
      },
    };
    expect(
      verifyOwnerFace1to1({
        probeVector: primary1024,
        legacyV1ProbeVector: v1Owner,
        probeEngine: 'human-faceres-1024d',
        ownerTemplate: v1Template,
      }).matched,
    ).toBe(true);
    expect(
      verifyOwnerFace1to1({
        probeVector: primary1024,
        legacyV1ProbeVector: v1Impostor,
        probeEngine: 'human-faceres-1024d',
        ownerTemplate: v1Template,
      }).matched,
    ).toBe(false);
  });

  it('[P1-8, P2-11, P2-12] normalizes rPPG epoch timestamps in f64, validates WASM batch dims, aligns TopK idsPtr, fails closed AEAD without CSPRNG, and bounds vision timestamps & worker calls', async () => {
    const wasmPath = path.resolve(process.cwd(), 'public', 'wasm', 'drtech_face_wasm.wasm');
    const bytes = fs.readFileSync(wasmPath);
    const ok = await initRustBiometricsWasmFromBytes(bytes);
    expect(ok).toBe(true);

    // 1. rPPG with real Date.now() epoch timestamps (~1.77e12 ms) detects 72 BPM pulse accurately
    const epochBaseMs = 1_775_400_000_000;
    const epochSamples = Array.from({ length: 80 }, (_, i) => {
      const dtMs = i * 45 + (i % 3 === 0 ? 4 : -2);
      const tSec = dtMs * 0.001;
      return {
        timestampMs: epochBaseMs + dtMs,
        greenSignal: 0.02 + 0.002 * tSec + 0.015 * Math.sin(2 * Math.PI * 1.2 * tSec),
      };
    });
    const rppgReport = wasmAnalyzeRppgHeartbeat(epochSamples);
    expect(rppgReport).not.toBeNull();
    expect(Math.abs(rppgReport!.peakBpm - 72)).toBeLessThan(3);
    expect(rppgReport!.livePulseVerified).toBe(true);

    // 2. Dimension validation before .set() returns null instead of throwing RangeError
    const probe8 = [1, 0, 0, 0, 0, 0, 0, 0];
    expect(wasmBatchMatch1ToN(probe8, [probe8, [1, 0, 0]])).toBeNull();
    expect(wasmFuseQualityWeightedTemplate([probe8, [1, 0, 0]])).toBeNull();

    // 3. 4-byte aligned alloc_f32 idsPtr in RustHospitalVectorIndex.searchTopK
    const idx = new RustHospitalVectorIndex(1024);
    try {
      const vA = makeUnitVec(1, 1024);
      const vB = makeUnitVec(2, 1024);
      expect(idx.add('pat-a', vA)).toBe(true);
      expect(idx.add('pat-b', vB)).toBe(true);
      const topK = idx.searchTopK(vA, 2);
      expect(topK.length).toBeGreaterThanOrEqual(1);
      expect(topK[0]?.matchedId).toBe('pat-a');
    } finally {
      idx.dispose();
    }

    // 4. AEAD fails closed (returns null) when crypto.getRandomValues is unavailable
    const key32 = deriveBrowserVaultKey32('audit-test-key')!;
    const origCryptoDesc = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
    Object.defineProperty(globalThis, 'crypto', { configurable: true, value: undefined });
    try {
      expect(wasmVaultAeadEncryptJson(key32, 'aad', { secret: true })).toBeNull();
    } finally {
      if (origCryptoDesc) {
        Object.defineProperty(globalThis, 'crypto', origCryptoDesc);
      } else {
        delete (globalThis as Record<string, unknown>).crypto;
      }
    }

    // 5. Monotonic timestamp helpers advance by +16 on NaN/Infinity instead of jumping to Date.now()
    expect(getNextMonotonicVideoDetectTs(100)).toBe(100);
    expect(getNextMonotonicVideoDetectTs(Number.NaN)).toBe(116);
    expect(getNextMonotonicPoseDetectTs(200)).toBe(200);
    expect(getNextMonotonicPoseDetectTs(Number.POSITIVE_INFINITY)).toBe(216);
    expect(getNextMonotonicHandDetectTs(300)).toBe(300);
    expect(getNextMonotonicHandDetectTs(Number.NaN)).toBe(316);
    expect(getNextMonotonicRehabFaceDetectTs(400)).toBe(400);
    expect(getNextMonotonicRehabFaceDetectTs(Number.NaN)).toBe(416);
    expect(() => invalidateVisionCache()).not.toThrow();

    // 6. RustBiometricWorkerClient handles timeout and onmessageerror cleanly without hanging
    const fakeWorkerClient = new RustBiometricWorkerClient(60);
    const resFallback = await fakeWorkerClient.analyzeRppgOffThread(epochSamples);
    expect(resFallback?.livePulseVerified).toBe(true);
    fakeWorkerClient.dispose();

    // 6b. Real mock Worker verifying timeout + onmessageerror rejection without hanging
    const origWindowDesc = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const origWorkerDesc = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
    let latestWorkerInstance: {
      onmessage: ((ev: MessageEvent) => void) | null;
      onmessageerror: (() => void) | null;
      onerror: (() => void) | null;
      postMessage: (msg: unknown) => void;
      terminate: () => void;
    } | null = null;
    class MockHangingWorker {
      onmessage: ((ev: MessageEvent) => void) | null = null;
      onmessageerror: (() => void) | null = null;
      onerror: (() => void) | null = null;
      postMessage = vi.fn();
      terminate = vi.fn();
      constructor() {
        latestWorkerInstance = this;
      }
    }
    Object.defineProperty(globalThis, 'window', { configurable: true, value: globalThis });
    Object.defineProperty(globalThis, 'Worker', { configurable: true, value: MockHangingWorker });
    try {
      const timeoutClient = new RustBiometricWorkerClient(60);
      // Silent worker hang -> times out cleanly after ~60ms and falls back to main-thread WASM
      const timedOutFallback = await timeoutClient.analyzeRppgOffThread(epochSamples);
      expect(timedOutFallback?.livePulseVerified).toBe(true);
      expect(latestWorkerInstance).not.toBeNull();

      // Trigger onmessageerror while a call is pending -> resolves immediately via fallback without hanging
      const errCallPromise = timeoutClient.warmup();
      latestWorkerInstance!.onmessageerror?.();
      expect(await errCallPromise).toBe(false);
      timeoutClient.dispose();
    } finally {
      if (origWindowDesc) Object.defineProperty(globalThis, 'window', origWindowDesc);
      else delete (globalThis as Record<string, unknown>).window;
      if (origWorkerDesc) Object.defineProperty(globalThis, 'Worker', origWorkerDesc);
      else delete (globalThis as Record<string, unknown>).Worker;
    }

    // 7. playAppleFaceIdUnlockChime reuses sharedTickAudioCtx instead of creating a fresh AudioContext per call
    let audioCtxConstructCount = 0;
    class MockAudioContext {
      state = 'running';
      currentTime = 0;
      destination = {};
      constructor() {
        audioCtxConstructCount += 1;
      }
      resume = vi.fn(async () => {});
      close = vi.fn(async () => {});
      createOscillator = vi.fn(() => ({
        type: 'sine',
        frequency: { setValueAtTime: vi.fn() },
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      }));
      createGain = vi.fn(() => ({
        gain: {
          setValueAtTime: vi.fn(),
          exponentialRampToValueAtTime: vi.fn(),
        },
        connect: vi.fn(),
      }));
    }
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { AudioContext: MockAudioContext },
    });
    try {
      playAppleFaceIdSectorTick(0, true);
      playAppleFaceIdUnlockChime(true);
      playAppleFaceIdUnlockChime(true);
      expect(audioCtxConstructCount).toBe(1);
    } finally {
      if (origWindowDesc) Object.defineProperty(globalThis, 'window', origWindowDesc);
      else delete (globalThis as Record<string, unknown>).window;
    }

    // 8. Source contract verification for arcfaceOnnxEngine, biometricVisionCache, and rustTurboRuntime
    const root = process.cwd();
    const arcSrc = fs.readFileSync(path.join(root, 'src', 'lib', 'arcfaceOnnxEngine.ts'), 'utf8');
    expect(arcSrc).toContain('loadPromise = null');
    expect(arcSrc).toContain('runQueue');
    expect(arcSrc).toContain('dispose?.()');
    expect(arcSrc).toContain('numThreads = Math.min(2');

    const cacheSrc = fs.readFileSync(path.join(root, 'src', 'lib', 'biometricVisionCache.ts'), 'utf8');
    expect(cacheSrc).toContain('export function invalidateVisionCache');
    expect(cacheSrc).toContain('instance?.close()');
    expect(cacheSrc).toContain('lastCachedVideoDetectTs + 16');
    expect(cacheSrc).toContain('${confKey}');

    const turboSrc = fs.readFileSync(path.join(root, 'src', 'lib', 'rustTurboRuntime.ts'), 'utf8');
    expect(turboSrc).toContain('options?.warmWorker === true');
    expect(turboSrc).toContain('bootPromise = null');
  });

  it('keeps zero Unicode emojis across all audited biometric modules', () => {
    const root = process.cwd();
    const files = [
      'src/lib/biometricEngine.ts',
      'src/lib/biometricVisionCache.ts',
      'src/lib/faceMatcher.ts',
      'src/lib/ownerBiometricLock.ts',
      'src/lib/arcfaceOnnxEngine.ts',
      'src/lib/rustBiometricsWasm.ts',
      'src/lib/rustTurboRuntime.ts',
      'src/lib/rustBiometricWorkerClient.ts',
      'src/lib/appleFaceIdEngine.ts',
      'src/workers/rustBiometricWorker.ts',
      'src/hooks/useAccountOwnerFaceGuard.ts',
      'packages/smart-biometric-core/src/cache.ts',
      'src/__tests__/biometricsAuditFixes.test.ts',
    ];
    for (const rel of files) {
      const content = fs.readFileSync(path.join(root, rel), 'utf8');
      expect(UNICODE_EMOJI_RE.test(content), `Found Unicode emoji in ${rel}`).toBe(false);
    }
  });
});
