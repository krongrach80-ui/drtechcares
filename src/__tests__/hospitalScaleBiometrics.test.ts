import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  EdgeRustTopKVectorIndex,
  createCloudRouter,
  initEdgeRustWasmFromBytes,
  isEdgeRustTopKIndexSupported,
} from '@drtechcares/api-client';
import { l2Normalize } from '@drtechcares/smart-biometric-core';
import {
  RustHospitalVectorIndex,
  initRustBiometricsWasmFromBytes,
} from '../lib/rustBiometricsWasm';

function makeRelu6Vec(seed: number, dim = 1024): number[] {
  const out = new Array<number>(dim);
  for (let i = 0; i < dim; i += 1) {
    const x =
      Math.sin((i + 1) * seed * 0.137) +
      0.65 * Math.cos((i + 3) * seed * 0.053) +
      0.35 * Math.sin((i + 7) * seed * 0.211);
    out[i] = x > 0 ? x : 0;
  }
  return l2Normalize(out);
}

function blendRelu6(a: readonly number[], b: readonly number[], wb: number): number[] {
  const wa = 1 - wb;
  const out = new Array<number>(a.length);
  for (let i = 0; i < a.length; i += 1) {
    const v = a[i] * wa + b[i] * wb;
    out[i] = v > 0 ? v : 0;
  }
  return l2Normalize(out);
}

describe('Hospital-Scale 10,000+ Patient Two-Stage Biometric Retrieval (pgvector HNSW 1024-D + Rust v11.0 Pillar 21)', () => {
  beforeAll(async () => {
    const wasmPath = path.resolve(process.cwd(), 'public', 'wasm', 'drtech_face_wasm.wasm');
    const bytes = fs.readFileSync(wasmPath);
    const [browserOk, edgeOk] = await Promise.all([
      initRustBiometricsWasmFromBytes(bytes),
      initEdgeRustWasmFromBytes(bytes),
    ]);
    expect(browserOk).toBe(true);
    expect(edgeOk).toBe(true);
    expect(isEdgeRustTopKIndexSupported()).toBe(true);
  });

  it('scales Rust Pillar 21 EdgeRustTopKVectorIndex & Browser RustHospitalVectorIndex to 10,000 patients with multi-distance deduplication', () => {
    const targetId = 7331;
    const ownerClose = makeRelu6Vec(42.7);
    const farDrift = makeRelu6Vec(991.3);
    const ownerFar = blendRelu6(ownerClose, farDrift, 0.34);
    const ownerMaster = blendRelu6(ownerClose, ownerFar, 0.25);
    const liveFarProbe = blendRelu6(ownerFar, makeRelu6Vec(12.3), 0.06);

    const edgeIdx = new EdgeRustTopKVectorIndex(1024);
    try {
      expect(edgeIdx.isReady()).toBe(true);
      for (let id = 0; id < 10_000; id += 1) {
        if (id === targetId) {
          expect(edgeIdx.add(targetId, ownerMaster)).toBe(true);
          expect(edgeIdx.add(targetId, ownerClose)).toBe(true);
          expect(edgeIdx.add(targetId, ownerFar)).toBe(true);
        } else {
          edgeIdx.add(id, makeRelu6Vec(id * 0.413 + 1.7));
        }
      }
      expect(edgeIdx.size()).toBe(10_002);

      const t0 = performance.now();
      const hits = edgeIdx.searchTopK(liveFarProbe, 12);
      const elapsedMs = performance.now() - t0;

      expect(hits).toHaveLength(12);
      expect(hits[0].externalId).toBe(targetId);
      expect(hits[0].cosine).toBeGreaterThan(0.94);
      expect(hits[0].cosine - hits[1].cosine).toBeGreaterThan(0.15);
      // Verify strict patient deduplication across multi-distance vectors
      expect(new Set(hits.map((h) => h.externalId)).size).toBe(12);
      // Must remain ultra-fast (< 150ms even on slow CI; typically ~1-5ms in WASM SIMD128)
      expect(elapsedMs).toBeLessThan(150);
    } finally {
      edgeIdx.dispose();
    }

    // Browser RustHospitalVectorIndex deduplicates multi-distance string IDs cleanly
    const browserIdx = new RustHospitalVectorIndex(1024);
    try {
      browserIdx.add('pat-target', ownerMaster);
      browserIdx.add('pat-target', ownerClose);
      browserIdx.add('pat-target', ownerFar);
      for (let i = 0; i < 60; i += 1) {
        browserIdx.add(`pat-other-${i}`, makeRelu6Vec(i * 1.93 + 5.1));
      }
      const top5 = browserIdx.searchTopK(liveFarProbe, 5);
      expect(top5).toHaveLength(5);
      expect(top5[0].matchedId).toBe('pat-target');
      expect(top5[0].cosine).toBeGreaterThan(0.94);
      expect(new Set(top5.map((x) => x.matchedId)).size).toBe(5);
    } finally {
      browserIdx.dispose();
    }
  });

  it('executes Stage-1A Supabase pgvector HNSW 1024-D RPC for 10,000-patient verify WITHOUT full-table download and blocks strangers', async () => {
    const ownerClose = makeRelu6Vec(31.4);
    const farShift = makeRelu6Vec(808.1);
    const ownerFar = blendRelu6(ownerClose, farShift, 0.28);
    const ownerMaster = blendRelu6(ownerClose, ownerFar, 0.2);
    const competitor = makeRelu6Vec(55.9);
    const stranger = makeRelu6Vec(123.4);

    let fullPatientsTableDownloaded = false;
    let hnswRpcCalls = 0;

    const customSupabaseFetch: typeof fetch = async (input, _init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

      if (url.includes('/rest/v1/rpc/match_patient_face_1024')) {
        hnswRpcCalls += 1;
        return new Response(
          JSON.stringify([
            {
              patient_id: '11111111-1111-4111-8111-111111111111',
              hn: 'HN-100001',
              full_name: 'นายสมชาย สเกลหมื่น',
              age: 68,
              phone: '0811111111',
              diagnosis: 'Shoulder Rehab',
              assigned_pt_id: 'pt-1',
              next_appointment_date: '2026-12-10',
              registration_status: 'active',
              face_image_url: '',
              biometric_engine: 'human-faceres-1024d',
              master_embedding: ownerMaster,
              angle_embeddings: {
                center: ownerClose,
                left: ownerMaster,
                right: ownerMaster,
                up: ownerMaster,
                down: ownerMaster,
              },
              exemplar_embeddings: [ownerClose, ownerClose, ownerMaster, ownerFar, ownerClose],
              geometric_ratios: null,
              frames_captured: 120,
              quality_score: 0.97,
              updated_at: '2026-12-03T10:00:00Z',
              best_vector_kind: 'exemplar_far',
              ann_cosine: 0.96,
            },
            {
              patient_id: '22222222-2222-4222-8222-222222222222',
              hn: 'HN-100002',
              full_name: 'นางสาวคู่แข่ง สเกลหมื่น',
              age: 62,
              phone: '0822222222',
              diagnosis: 'Knee Rehab',
              assigned_pt_id: 'pt-1',
              next_appointment_date: '2026-12-11',
              registration_status: 'active',
              face_image_url: '',
              biometric_engine: 'human-faceres-1024d',
              master_embedding: competitor,
              angle_embeddings: { center: competitor },
              exemplar_embeddings: [competitor, competitor, competitor],
              geometric_ratios: null,
              frames_captured: 120,
              quality_score: 0.95,
              updated_at: '2026-12-03T10:00:00Z',
              best_vector_kind: 'master',
              ann_cosine: 0.42,
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.includes('/rest/v1/rpc/count_active_biometric_patients_1024')) {
        return new Response(
          JSON.stringify([
            {
              total_active_patients: 10000,
              compatible_1024_count: 10000,
              hnsw_vector_rows: 38500,
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.includes('/rest/v1/patients?') && !url.includes('limit=1')) {
        fullPatientsTableDownloaded = true;
      }

      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const router = createCloudRouter({
      supabaseUrl: 'https://hospital-10k.supabase.co',
      supabaseAnonKey: 'sb_publishable_test_key_1234567890abcdef',
      customSupabaseFetch,
    });

    // 1. /api/biometrics/stats reports 10,000 patients in O(1) without full-table download
    const statsRes = await router(new Request('https://kiosk.local/api/biometrics/stats'));
    expect(statsRes.status).toBe(200);
    const statsJson = (await statsRes.json()) as {
      totalActivePatients: number;
      compatibleTemplatesCount: number;
    };
    expect(statsJson.totalActivePatients).toBe(10000);
    expect(statsJson.compatibleTemplatesCount).toBe(10000);

    // 2. Genuine FAR probe matches patient #1 from 10,000-patient HNSW DB via Stage-1A + Stage-2 Triple-Gate
    const liveFarProbe = blendRelu6(ownerFar, makeRelu6Vec(7.1), 0.04);
    const verifyRes = await router(
      new Request('https://kiosk.local/api/biometric/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          probeVector: liveFarProbe,
          engine: 'human-faceres-1024d',
          livenessEvidence: {
            biologicalVerified: true,
            blinkCount: 1,
            spoofRisk: 0.05,
            nonRigidScore: 0.85,
            faceHeightRatio: 0.12,
            yawDeg: 1,
            pitchDeg: 0,
            engine: 'human-faceres-1024d',
          },
        }),
      }),
    );
    expect(verifyRes.status).toBe(200);
    const verifyJson = (await verifyRes.json()) as {
      matched: boolean;
      patientId: string | null;
      diagnostics?: { totalActivePatients: number; compatibleTemplatesCount: number };
    };
    expect(verifyJson.matched).toBe(true);
    expect(verifyJson.patientId).toBe('11111111-1111-4111-8111-111111111111');
    expect(verifyJson.diagnostics?.totalActivePatients).toBe(10000);
    expect(verifyJson.diagnostics?.compatibleTemplatesCount).toBe(10000);
    expect(hnswRpcCalls).toBeGreaterThanOrEqual(1);
    expect(fullPatientsTableDownloaded).toBe(false);

    // 3. Stranger probe MUST STILL be 100% rejected by Stage-2 Triple-Gate
    const strangerRes = await router(
      new Request('https://kiosk.local/api/biometric/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          probeVector: stranger,
          engine: 'human-faceres-1024d',
          livenessEvidence: {
            biologicalVerified: true,
            blinkCount: 1,
            spoofRisk: 0.05,
            nonRigidScore: 0.85,
            faceHeightRatio: 0.26,
            yawDeg: 0,
            pitchDeg: 0,
            engine: 'human-faceres-1024d',
          },
        }),
      }),
    );
    expect(strangerRes.status).toBe(401);
    const strangerJson = (await strangerRes.json()) as { matched: boolean; reasonCode: string };
    expect(strangerJson.matched).toBe(false);
    expect(strangerJson.reasonCode).toBe('BELOW_THRESHOLD');

    // 4. /api/health reports live scaling telemetry
    const healthRes = await router(new Request('https://kiosk.local/api/health'));
    const healthJson = (await healthRes.json()) as {
      edgeRustWasmVersion: number;
      biometricTopKIndexReady: boolean;
      hnsw1024Available: boolean;
      biometricScalingMode: string;
    };
    expect(healthJson.edgeRustWasmVersion).toBe(1100);
    expect(healthJson.biometricTopKIndexReady).toBe(true);
    expect(healthJson.hnsw1024Available).toBe(true);
    expect(healthJson.biometricScalingMode).toBe('pgvector-hnsw-1024d+rust-topk-q8');
  });

  it('ships complete idempotent SQL migration 014 for 1024-D multi-distance pgvector HNSW index and RPCs', () => {
    const sqlPath = path.resolve(
      process.cwd(),
      'supabase',
      'migrations',
      '014_pgvector_1024d_multidistance_hnsw.sql',
    );
    const sql = fs.readFileSync(sqlPath, 'utf8');
    expect(sql).toContain('CREATE EXTENSION IF NOT EXISTS vector');
    expect(sql).toContain('patient_biometric_vectors');
    expect(sql).toContain('embedding vector(1024) NOT NULL');
    expect(sql).toContain('USING hnsw (embedding vector_cosine_ops)');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.match_patient_face_1024');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.count_active_biometric_patients_1024');
    expect(sql).toContain('trg_sync_patient_biometric_vectors_1024');
    expect(sql).toContain("NOTIFY pgrst, 'reload schema'");
  });
});
