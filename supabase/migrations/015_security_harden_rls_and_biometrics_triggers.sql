-- ============================================================================
-- Migration 015: Security Hardening (RLS on Auth/Admin Tables) & Biometric
-- HNSW Vector Cleanup Triggers
--
-- 1. Updates `public.sync_patient_biometric_vectors_1024` so nullified slots
--    (`master`, `center`, `exemplar_far`, `exemplar_close`) delete stale rows
--    from `public.patient_biometric_vectors` instead of leaving ghosts behind.
-- 2. Adds an `AFTER DELETE` trigger on `public.patient_biometrics` that purges
--    matching rows in `public.patient_biometric_vectors` immediately.
-- 3. Restricts sensitive auth/admin tables (`staff_users`, `active_sessions`,
--    `audit_logs`, `banned_targets`, `system_settings`) via RLS to
--    `service_role` only.
--    NOTE: Browser/Kiosk fallback tables (`patients`, `patient_biometrics`,
--    `patient_biometric_vectors`, `exercises`, `modpacks`, `staff_calls`,
--    `patient_courses`, `rehab_sessions`, `rehab_schedules`, `medical_notes`,
--    `treatment_reports`, `patient_clinical_assessments`) intentionally keep
--    their existing policies here so live Kiosk and browser fallback flows
--    remain operational until all traffic routes exclusively through Worker
--    service_role credentials.
--
-- Safe to run multiple times (100% idempotent).
-- ============================================================================

-- 1. Update multi-distance vector sync helper to prune stale null slots
CREATE OR REPLACE FUNCTION public.sync_patient_biometric_vectors_1024(
  p_patient_id uuid,
  p_master jsonb,
  p_angles jsonb,
  p_exemplars jsonb,
  p_quality double precision DEFAULT 0.96
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_master vector(1024);
  v_center vector(1024);
  v_ex_far vector(1024);
  v_ex_close vector(1024);
  v_qual double precision := COALESCE(p_quality, 0.96);
BEGIN
  IF p_patient_id IS NULL THEN
    RETURN;
  END IF;

  IF to_regclass('public.patient_biometric_vectors') IS NULL THEN
    RETURN;
  END IF;

  v_master := public.jsonb_array_to_vector_1024(p_master);
  v_center := CASE
    WHEN p_angles IS NOT NULL AND jsonb_typeof(p_angles) = 'object'
    THEN public.jsonb_array_to_vector_1024(p_angles -> 'center')
    ELSE NULL
  END;
  v_ex_far := CASE
    WHEN p_exemplars IS NOT NULL AND jsonb_typeof(p_exemplars) = 'array' AND jsonb_array_length(p_exemplars) > 3
    THEN public.jsonb_array_to_vector_1024(p_exemplars -> 3)
    ELSE NULL
  END;
  v_ex_close := CASE
    WHEN p_exemplars IS NOT NULL AND jsonb_typeof(p_exemplars) = 'array' AND jsonb_array_length(p_exemplars) > 4
    THEN public.jsonb_array_to_vector_1024(p_exemplars -> 4)
    ELSE NULL
  END;

  IF v_master IS NOT NULL THEN
    INSERT INTO public.patient_biometric_vectors (patient_id, vector_kind, embedding, quality_score, updated_at)
    VALUES (p_patient_id, 'master', v_master, v_qual, NOW())
    ON CONFLICT (patient_id, vector_kind) DO UPDATE SET
      embedding = EXCLUDED.embedding,
      quality_score = EXCLUDED.quality_score,
      updated_at = NOW();
  ELSE
    DELETE FROM public.patient_biometric_vectors
    WHERE patient_id = p_patient_id AND vector_kind = 'master';
  END IF;

  IF v_center IS NOT NULL THEN
    INSERT INTO public.patient_biometric_vectors (patient_id, vector_kind, embedding, quality_score, updated_at)
    VALUES (p_patient_id, 'center', v_center, v_qual, NOW())
    ON CONFLICT (patient_id, vector_kind) DO UPDATE SET
      embedding = EXCLUDED.embedding,
      quality_score = EXCLUDED.quality_score,
      updated_at = NOW();
  ELSE
    DELETE FROM public.patient_biometric_vectors
    WHERE patient_id = p_patient_id AND vector_kind = 'center';
  END IF;

  IF v_ex_far IS NOT NULL THEN
    INSERT INTO public.patient_biometric_vectors (patient_id, vector_kind, embedding, quality_score, updated_at)
    VALUES (p_patient_id, 'exemplar_far', v_ex_far, v_qual, NOW())
    ON CONFLICT (patient_id, vector_kind) DO UPDATE SET
      embedding = EXCLUDED.embedding,
      quality_score = EXCLUDED.quality_score,
      updated_at = NOW();
  ELSE
    DELETE FROM public.patient_biometric_vectors
    WHERE patient_id = p_patient_id AND vector_kind = 'exemplar_far';
  END IF;

  IF v_ex_close IS NOT NULL THEN
    INSERT INTO public.patient_biometric_vectors (patient_id, vector_kind, embedding, quality_score, updated_at)
    VALUES (p_patient_id, 'exemplar_close', v_ex_close, v_qual, NOW())
    ON CONFLICT (patient_id, vector_kind) DO UPDATE SET
      embedding = EXCLUDED.embedding,
      quality_score = EXCLUDED.quality_score,
      updated_at = NOW();
  ELSE
    DELETE FROM public.patient_biometric_vectors
    WHERE patient_id = p_patient_id AND vector_kind = 'exemplar_close';
  END IF;
END;
$$;

-- 2. Add AFTER DELETE trigger on public.patient_biometrics to purge HNSW vector rows
CREATE OR REPLACE FUNCTION public.trg_fn_delete_patient_biometric_vectors_1024()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF to_regclass('public.patient_biometric_vectors') IS NOT NULL THEN
    DELETE FROM public.patient_biometric_vectors
    WHERE patient_id = OLD.patient_id;
  END IF;
  RETURN OLD;
END;
$$;

DO $$
BEGIN
  IF to_regclass('public.patient_biometrics') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_delete_patient_biometric_vectors_1024 ON public.patient_biometrics;
    CREATE TRIGGER trg_delete_patient_biometric_vectors_1024
      AFTER DELETE
      ON public.patient_biometrics
      FOR EACH ROW
      EXECUTE FUNCTION public.trg_fn_delete_patient_biometric_vectors_1024();
  END IF;
END $$;

-- 3. Remove any pre-existing orphan HNSW rows whose parent patient_biometrics row was already deleted
DO $$
BEGIN
  IF to_regclass('public.patient_biometric_vectors') IS NOT NULL
     AND to_regclass('public.patient_biometrics') IS NOT NULL THEN
    DELETE FROM public.patient_biometric_vectors pbv
    WHERE NOT EXISTS (
      SELECT 1
      FROM public.patient_biometrics pb
      WHERE pb.patient_id = pbv.patient_id
    );
  END IF;
END $$;

-- 4. Harden RLS on sensitive Auth & Admin tables: restrict exclusively to service_role.
--    Browser fallback clinical tables (patients, patient_biometrics, patient_biometric_vectors,
--    exercises, modpacks, staff_calls, patient_courses, rehab_sessions) are intentionally NOT
--    locked here so Kiosk and browser fallback flows keep working seamlessly.
DO $$
DECLARE
  tbl text;
  hardened_tables text[] := ARRAY[
    'staff_users',
    'active_sessions',
    'audit_logs',
    'banned_targets',
    'system_settings'
  ];
BEGIN
  FOREACH tbl IN ARRAY hardened_tables
  LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'clinical_full_access_' || tbl, tbl);
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'staff_all_' || tbl, tbl);
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'drtechcares_service_all_' || tbl, tbl);
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'service_role_only_' || tbl, tbl);
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR ALL TO service_role USING (true) WITH CHECK (true)',
        'service_role_only_' || tbl,
        tbl
      );
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', tbl);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO service_role', tbl);
    END IF;
  END LOOP;
END $$;

-- 5. Reload PostgREST schema and RLS policy cache
NOTIFY pgrst, 'reload schema';
