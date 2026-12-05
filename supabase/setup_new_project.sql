-- ============================================================================
-- Dr.Tech.Care All-In-One Supabase Database Setup (Project: hfgrblckbrdxtehftluh)
-- Paste this ENTIRE file into Supabase SQL Editor and click RUN once.
-- 100% Idempotent (safe to re-run).
-- ============================================================================

-- >>> BEGIN supabase/schema.sql <<<
-- Dr.Tech.Care Complete Production Schema (Supabase / PostgreSQL + pgvector + RLS)
-- Safe to re-run (idempotent)

CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Staff & Portal Users
CREATE TABLE IF NOT EXISTS public.staff_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username text UNIQUE NOT NULL,
  password_hash text NOT NULL,
  full_name text NOT NULL,
  phone text NOT NULL DEFAULT '',
  specialty text,
  license_no text,
  license_number text,
  patient_id uuid,
  role text NOT NULL CHECK (role IN ('super_admin', 'director', 'admin', 'pt', 'patient')),
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUSPENDED')),
  active boolean NOT NULL DEFAULT true,
  force_logged_out_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.staff_users ADD COLUMN IF NOT EXISTS phone text NOT NULL DEFAULT '';
ALTER TABLE public.staff_users ADD COLUMN IF NOT EXISTS specialty text;
ALTER TABLE public.staff_users ADD COLUMN IF NOT EXISTS license_no text;
ALTER TABLE public.staff_users ADD COLUMN IF NOT EXISTS license_number text;
ALTER TABLE public.staff_users ADD COLUMN IF NOT EXISTS patient_id uuid;
ALTER TABLE public.staff_users ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'ACTIVE';
ALTER TABLE public.staff_users ADD COLUMN IF NOT EXISTS force_logged_out_at timestamptz;
ALTER TABLE public.staff_users DROP CONSTRAINT IF EXISTS staff_users_role_check;
ALTER TABLE public.staff_users ADD CONSTRAINT staff_users_role_check
  CHECK (role IN ('super_admin', 'director', 'admin', 'pt', 'patient'));

-- 2. Patients
CREATE TABLE IF NOT EXISTS public.patients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hn text UNIQUE NOT NULL,
  full_name text NOT NULL,
  age int NOT NULL CHECK (age >= 0 AND age <= 130),
  gender text NOT NULL DEFAULT 'ชาย',
  phone text NOT NULL DEFAULT '',
  diagnosis text NOT NULL DEFAULT '',
  registration_status text NOT NULL DEFAULT 'active' CHECK (registration_status IN ('active', 'archived')),
  assigned_pt_id uuid REFERENCES public.staff_users(id) ON DELETE SET NULL,
  delegated_to_pt_id uuid REFERENCES public.staff_users(id) ON DELETE SET NULL,
  delegation_note text,
  next_appointment_date text,
  face_biometric_status text NOT NULL DEFAULT 'PENDING' CHECK (face_biometric_status IN ('PENDING', 'VERIFIED')),
  face_embedding jsonb,
  face_image_url text,
  history jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.patients ADD COLUMN IF NOT EXISTS gender text NOT NULL DEFAULT 'ชาย';
ALTER TABLE public.patients ADD COLUMN IF NOT EXISTS phone text NOT NULL DEFAULT '';
ALTER TABLE public.patients ADD COLUMN IF NOT EXISTS delegated_to_pt_id uuid REFERENCES public.staff_users(id) ON DELETE SET NULL;
ALTER TABLE public.patients ADD COLUMN IF NOT EXISTS delegation_note text;
ALTER TABLE public.patients ADD COLUMN IF NOT EXISTS next_appointment_date text;
ALTER TABLE public.patients ADD COLUMN IF NOT EXISTS face_biometric_status text NOT NULL DEFAULT 'PENDING';
ALTER TABLE public.patients ADD COLUMN IF NOT EXISTS face_embedding jsonb;
ALTER TABLE public.patients ADD COLUMN IF NOT EXISTS face_image_url text;
ALTER TABLE public.patients ADD COLUMN IF NOT EXISTS history jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_patients_hn ON public.patients (hn);
CREATE INDEX IF NOT EXISTS idx_patients_assigned_pt ON public.patients (assigned_pt_id);

-- 3. Multi-Angle 10-Shot Face Enrollments
CREATE TABLE IF NOT EXISTS public.face_enrollments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  shot_count int NOT NULL CHECK (shot_count = 10),
  liveness_verified boolean NOT NULL DEFAULT true,
  enrolled_by uuid REFERENCES public.staff_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 4. Face Templates (512-D pgvector + HNSW)
CREATE TABLE IF NOT EXISTS public.face_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  pose text NOT NULL CHECK (pose IN ('frontal_centroid', 'overall_centroid', 'front', 'left', 'right', 'nod')),
  embedding vector(512) NOT NULL,
  quality_score real NOT NULL DEFAULT 1.0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_face_templates_patient_pose ON public.face_templates (patient_id, pose);
CREATE INDEX IF NOT EXISTS idx_face_templates_embedding_hnsw
  ON public.face_templates USING hnsw (embedding vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);

-- 5. Exercises
CREATE TABLE IF NOT EXISTS public.exercises (
  id text PRIMARY KEY,
  code text UNIQUE NOT NULL,
  category text NOT NULL,
  name_th text NOT NULL DEFAULT '',
  body_side text NOT NULL DEFAULT 'RIGHT' CHECK (body_side IN ('LEFT', 'RIGHT', 'BOTH')),
  instructions_th text NOT NULL DEFAULT '',
  target_rom_deg real NOT NULL DEFAULT 135,
  hold_sec real NOT NULL DEFAULT 2,
  name_i18n jsonb NOT NULL DEFAULT '{}'::jsonb,
  instruction_i18n jsonb NOT NULL DEFAULT '{}'::jsonb,
  detection_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.exercises ADD COLUMN IF NOT EXISTS name_th text NOT NULL DEFAULT '';
ALTER TABLE public.exercises ADD COLUMN IF NOT EXISTS body_side text NOT NULL DEFAULT 'RIGHT';
ALTER TABLE public.exercises ADD COLUMN IF NOT EXISTS instructions_th text NOT NULL DEFAULT '';
ALTER TABLE public.exercises ADD COLUMN IF NOT EXISTS target_rom_deg real NOT NULL DEFAULT 135;
ALTER TABLE public.exercises ADD COLUMN IF NOT EXISTS hold_sec real NOT NULL DEFAULT 2;

-- 6. Modpacks
CREATE TABLE IF NOT EXISTS public.modpacks (
  id text PRIMARY KEY,
  name text NOT NULL,
  category text NOT NULL DEFAULT 'general',
  card_count int NOT NULL DEFAULT 10,
  tags text[] NOT NULL DEFAULT ARRAY[]::text[],
  categories jsonb NOT NULL DEFAULT '[]'::jsonb,
  questions jsonb NOT NULL DEFAULT '[]'::jsonb,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.modpacks ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'general';
ALTER TABLE public.modpacks ADD COLUMN IF NOT EXISTS card_count int NOT NULL DEFAULT 10;
ALTER TABLE public.modpacks ADD COLUMN IF NOT EXISTS tags text[] NOT NULL DEFAULT ARRAY[]::text[];

-- 7. Patient Courses & Detailed Rehab Schedules
CREATE TABLE IF NOT EXISTS public.patient_courses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  title text NOT NULL,
  weekly_schedule jsonb NOT NULL DEFAULT '[]'::jsonb,
  cognitive_modpack_id text REFERENCES public.modpacks(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.rehab_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  pt_id uuid REFERENCES public.staff_users(id) ON DELETE SET NULL,
  exercise_id text REFERENCES public.exercises(id) ON DELETE SET NULL,
  modpack_id text REFERENCES public.modpacks(id) ON DELETE SET NULL,
  scheduled_date date NOT NULL,
  sets int NOT NULL DEFAULT 2,
  reps int NOT NULL DEFAULT 8,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REST', 'COMPLETED', 'MISSED')),
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rehab_schedules_patient_date ON public.rehab_schedules (patient_id, scheduled_date);

-- 8. Rehab Sessions
CREATE TABLE IF NOT EXISTS public.rehab_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  exercise_id text NOT NULL,
  completed_sets int NOT NULL DEFAULT 0,
  completed_reps int NOT NULL DEFAULT 0,
  accuracy_percent real NOT NULL DEFAULT 100,
  max_rom_deg real NOT NULL DEFAULT 0,
  pain_stop_triggered boolean NOT NULL DEFAULT false,
  kinematics_replay jsonb NOT NULL DEFAULT '[]'::jsonb,
  minigame_score jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 9. Staff Calls & Emergency Alerts
CREATE TABLE IF NOT EXISTS public.staff_calls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kiosk_id text NOT NULL,
  patient_id uuid REFERENCES public.patients(id) ON DELETE SET NULL,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged', 'resolved')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.emergency_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kiosk_id text NOT NULL,
  patient_id uuid REFERENCES public.patients(id) ON DELETE SET NULL,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'ACKNOWLEDGED', 'RESOLVED')),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 10. Audit Logs
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type text NOT NULL,
  actor_role text NOT NULL,
  actor_id text NOT NULL,
  actor_name text NOT NULL DEFAULT '',
  action text,
  target text,
  details jsonb DEFAULT '{}'::jsonb,
  ip_address text NOT NULL DEFAULT 'unknown',
  device_id text NOT NULL DEFAULT 'unknown',
  target_id text,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS actor_name text NOT NULL DEFAULT '';
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS action text;
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS target text;
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS details jsonb DEFAULT '{}'::jsonb;
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS ip_address text NOT NULL DEFAULT 'unknown';
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS device_id text NOT NULL DEFAULT 'unknown';
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON public.audit_logs (created_at DESC);

-- 11. Medical Notes & Treatment Reports
CREATE TABLE IF NOT EXISTS public.medical_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  author_id text NOT NULL,
  author_name text NOT NULL,
  content text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.treatment_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  pt_id text NOT NULL,
  pt_name text NOT NULL,
  summary text NOT NULL,
  ai_recommendation text NOT NULL DEFAULT '',
  score_summary text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 12. Bans, Sessions, System Settings & Kiosk Devices
CREATE TABLE IF NOT EXISTS public.banned_targets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target_type text NOT NULL CHECK (target_type IN ('ip', 'device')),
  value text NOT NULL,
  reason text NOT NULL DEFAULT '',
  banned_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.banned_entities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type text NOT NULL CHECK (entity_type IN ('ip', 'device', 'user')),
  value text NOT NULL,
  reason text NOT NULL DEFAULT '',
  banned_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.active_sessions (
  token text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.staff_users(id) ON DELETE CASCADE,
  role text NOT NULL,
  ip_address text NOT NULL DEFAULT 'unknown',
  device_id text NOT NULL DEFAULT 'unknown',
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS public.system_settings (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  key text,
  value jsonb,
  ai_face_scan_enabled boolean NOT NULL DEFAULT true,
  ai_face_threshold real NOT NULL DEFAULT 0.925,
  ai_pose_detection_enabled boolean NOT NULL DEFAULT false,
  kiosk_auto_reset_sec int NOT NULL DEFAULT 6,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.system_settings ADD COLUMN IF NOT EXISTS key text;
ALTER TABLE public.system_settings ADD COLUMN IF NOT EXISTS value jsonb;
ALTER TABLE public.system_settings ADD COLUMN IF NOT EXISTS updated_by uuid;

INSERT INTO public.system_settings (id, key, value, ai_face_scan_enabled, ai_face_threshold, ai_pose_detection_enabled, kiosk_auto_reset_sec)
VALUES (1, 'ai_pose_detection_unlocked', 'false'::jsonb, true, 0.925, false, 6)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.kiosks (
  kiosk_id text PRIMARY KEY,
  location text NOT NULL DEFAULT '',
  online boolean NOT NULL DEFAULT true,
  current_state text NOT NULL DEFAULT 'STANDBY',
  pairing_token text,
  last_heartbeat_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.kiosks ADD COLUMN IF NOT EXISTS pairing_token text;

CREATE TABLE IF NOT EXISTS public.kiosk_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kiosk_code text UNIQUE NOT NULL,
  location text NOT NULL DEFAULT '',
  online_status boolean NOT NULL DEFAULT true,
  pairing_token text,
  last_heartbeat timestamptz NOT NULL DEFAULT now()
);

-- Seed Default Accounts, Modpacks, Kiosks (Idempotent)
INSERT INTO public.staff_users (id, username, password_hash, full_name, phone, specialty, license_no, license_number, role, status, active)
VALUES
  ('00000000-0000-4000-8000-000000000001', 'admin', 'pbkdf2:dceb3f63b5ff16065454e730ac190076:405a025959bb0a88efc4ee2b0d7f1cc91f8c274e286980cb053b1409d17626aa', 'นพ.สมชาย ผู้อำนวยการโรงพยาบาล (Super Admin)', '02-000-0001', 'Hospital Director', 'MD-10001', 'MD-10001', 'super_admin', 'ACTIVE', true),
  ('00000000-0000-4000-8000-000000000002', 'pt_somchai', 'pbkdf2:61d9355274f9c2334e628def69572f75:f9129631c2636dd24bccf0efbb017453d4c36b0a0d787c7c4a6886a7c0c91820', 'กภ.สมชาย ใจดี (PT)', '081-111-2233', 'Orthopedic & Shoulder Rehab', 'PT-44012', 'PT-44012', 'pt', 'ACTIVE', true),
  ('00000000-0000-4000-8000-000000000003', 'pt_waranya', 'pbkdf2:864c6fb40a97587a6f5bcf2c59440d91:3209e7c3aca7ae8b21fd98e3dd36e4c3acb9c9f549beaa99dfe2e2c1243da077', 'กภ.วรัญญา สุขสันต์ (PT)', '089-222-3344', 'Neuro & Cognitive Rehab', 'PT-44089', 'PT-44089', 'pt', 'ACTIVE', true)
ON CONFLICT (username) DO NOTHING;

INSERT INTO public.modpacks (id, name, category, card_count, categories, questions, active)
VALUES
  ('modpack-core-99', 'Clinical Cognitive Core (99 Cards)', 'cognitive', 99, '["food_fruit","objects","animals","counting","safety_routine","color_shape_time","position"]'::jsonb, '[]'::jsonb, true),
  ('modpack-memory-safety', 'Fall Prevention & Daily Safety Pack', 'safety', 42, '["safety_routine","counting","position"]'::jsonb, '[]'::jsonb, true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.kiosks (kiosk_id, location, online, current_state, pairing_token)
VALUES ('KIOSK-OPD-01', 'OPD Rehab Zone A', true, 'STANDBY', 'KPAIR-OPD01')
ON CONFLICT (kiosk_id) DO NOTHING;

-- RLS Policies
ALTER TABLE public.staff_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.patients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.face_enrollments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.face_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exercises ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.modpacks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.patient_courses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rehab_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rehab_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_calls ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.emergency_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.medical_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.treatment_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.banned_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.banned_entities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.active_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.system_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kiosks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kiosk_devices ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS staff_all_staff_users ON public.staff_users;
CREATE POLICY staff_all_staff_users ON public.staff_users FOR ALL USING (auth.role() IN ('service_role', 'authenticated'));
DROP POLICY IF EXISTS staff_all_patients ON public.patients;
CREATE POLICY staff_all_patients ON public.patients FOR ALL USING (auth.role() IN ('service_role', 'authenticated'));
DROP POLICY IF EXISTS staff_all_face_enrollments ON public.face_enrollments;
CREATE POLICY staff_all_face_enrollments ON public.face_enrollments FOR ALL USING (auth.role() IN ('service_role', 'authenticated'));
DROP POLICY IF EXISTS staff_all_face_templates ON public.face_templates;
CREATE POLICY staff_all_face_templates ON public.face_templates FOR ALL USING (auth.role() IN ('service_role', 'authenticated'));
DROP POLICY IF EXISTS staff_all_courses ON public.patient_courses;
CREATE POLICY staff_all_courses ON public.patient_courses FOR ALL USING (auth.role() IN ('service_role', 'authenticated'));
DROP POLICY IF EXISTS staff_all_rehab_schedules ON public.rehab_schedules;
CREATE POLICY staff_all_rehab_schedules ON public.rehab_schedules FOR ALL USING (auth.role() IN ('service_role', 'authenticated'));
DROP POLICY IF EXISTS staff_all_sessions ON public.rehab_sessions;
CREATE POLICY staff_all_sessions ON public.rehab_sessions FOR ALL USING (auth.role() IN ('service_role', 'authenticated'));
DROP POLICY IF EXISTS staff_all_calls ON public.staff_calls;
CREATE POLICY staff_all_calls ON public.staff_calls FOR ALL USING (auth.role() IN ('service_role', 'authenticated'));
DROP POLICY IF EXISTS staff_all_emergency_alerts ON public.emergency_alerts;
CREATE POLICY staff_all_emergency_alerts ON public.emergency_alerts FOR ALL USING (auth.role() IN ('service_role', 'authenticated'));
DROP POLICY IF EXISTS staff_all_audit_logs ON public.audit_logs;
CREATE POLICY staff_all_audit_logs ON public.audit_logs FOR ALL USING (auth.role() IN ('service_role', 'authenticated'));
DROP POLICY IF EXISTS staff_all_medical_notes ON public.medical_notes;
CREATE POLICY staff_all_medical_notes ON public.medical_notes FOR ALL USING (auth.role() IN ('service_role', 'authenticated'));
DROP POLICY IF EXISTS staff_all_treatment_reports ON public.treatment_reports;
CREATE POLICY staff_all_treatment_reports ON public.treatment_reports FOR ALL USING (auth.role() IN ('service_role', 'authenticated'));
DROP POLICY IF EXISTS staff_all_banned_targets ON public.banned_targets;
CREATE POLICY staff_all_banned_targets ON public.banned_targets FOR ALL USING (auth.role() IN ('service_role', 'authenticated'));
DROP POLICY IF EXISTS staff_all_banned_entities ON public.banned_entities;
CREATE POLICY staff_all_banned_entities ON public.banned_entities FOR ALL USING (auth.role() IN ('service_role', 'authenticated'));
DROP POLICY IF EXISTS staff_all_active_sessions ON public.active_sessions;
CREATE POLICY staff_all_active_sessions ON public.active_sessions FOR ALL USING (auth.role() IN ('service_role', 'authenticated'));
DROP POLICY IF EXISTS staff_all_system_settings ON public.system_settings;
CREATE POLICY staff_all_system_settings ON public.system_settings FOR ALL USING (auth.role() IN ('service_role', 'authenticated'));
DROP POLICY IF EXISTS staff_all_kiosks ON public.kiosks;
CREATE POLICY staff_all_kiosks ON public.kiosks FOR ALL USING (auth.role() IN ('service_role', 'authenticated'));
DROP POLICY IF EXISTS staff_all_kiosk_devices ON public.kiosk_devices;
CREATE POLICY staff_all_kiosk_devices ON public.kiosk_devices FOR ALL USING (auth.role() IN ('service_role', 'authenticated'));
DROP POLICY IF EXISTS public_read_exercises ON public.exercises;
CREATE POLICY public_read_exercises ON public.exercises FOR SELECT USING (true);
DROP POLICY IF EXISTS public_read_modpacks ON public.modpacks;
CREATE POLICY public_read_modpacks ON public.modpacks FOR SELECT USING (true);
DROP POLICY IF EXISTS staff_read_calls_realtime ON public.staff_calls;
CREATE POLICY staff_read_calls_realtime ON public.staff_calls FOR SELECT USING (true);

CREATE OR REPLACE FUNCTION public.match_patient_face(
  query_embedding vector(512),
  match_count int DEFAULT 5
)
RETURNS TABLE (
  patient_id uuid,
  full_name text,
  pose text,
  embedding float4[],
  raw_cosine float8
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    ft.patient_id,
    p.full_name,
    ft.pose,
    ft.embedding::float4[] AS embedding,
    (1 - (ft.embedding <=> query_embedding))::float8 AS raw_cosine
  FROM public.face_templates ft
  INNER JOIN public.patients p ON p.id = ft.patient_id
  WHERE p.registration_status = 'active'
    AND ft.pose IN ('frontal_centroid', 'front')
  ORDER BY ft.embedding <=> query_embedding ASC
  LIMIT GREATEST(1, LEAST(match_count, 20));
$$;
-- <<< END supabase/schema.sql <<<

-- >>> BEGIN supabase/migrations/003_fix_staff_auth_rls.sql <<<
-- ============================================================
-- Migration 003: Fix Staff Auth, Sessions & Supabase RLS Policies
-- File: supabase/migrations/003_fix_staff_auth_rls.sql
-- ============================================================

-- 1. Ensure extension & schema columns exist cleanly on public.staff_users
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

ALTER TABLE IF EXISTS public.staff_users
  ADD COLUMN IF NOT EXISTS phone text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS specialty text,
  ADD COLUMN IF NOT EXISTS license_no text,
  ADD COLUMN IF NOT EXISTS license_number text,
  ADD COLUMN IF NOT EXISTS patient_id uuid,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS force_logged_out_at timestamptz;

ALTER TABLE IF EXISTS public.staff_users DROP CONSTRAINT IF EXISTS staff_users_role_check;
ALTER TABLE IF EXISTS public.staff_users ADD CONSTRAINT staff_users_role_check
  CHECK (role IN ('super_admin', 'director', 'admin', 'pt', 'patient', 'ADMIN', 'PT', 'PATIENT'));

-- 2. Ensure public.rehab_schedules exists for scheduling & calendar queries
CREATE TABLE IF NOT EXISTS public.rehab_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  pt_id uuid REFERENCES public.staff_users(id) ON DELETE SET NULL,
  exercise_id text REFERENCES public.exercises(id) ON DELETE SET NULL,
  modpack_id text REFERENCES public.modpacks(id) ON DELETE SET NULL,
  scheduled_date date NOT NULL,
  sets int NOT NULL DEFAULT 2,
  reps int NOT NULL DEFAULT 8,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REST', 'COMPLETED', 'MISSED')),
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_rehab_schedules_patient_date ON public.rehab_schedules (patient_id, scheduled_date);

-- 3. Ensure active_sessions exists and allows edge/worker + clinical portal reads/writes
CREATE TABLE IF NOT EXISTS public.active_sessions (
  token text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.staff_users(id) ON DELETE CASCADE,
  role text NOT NULL,
  ip_address text NOT NULL DEFAULT 'unknown',
  device_id text NOT NULL DEFAULT 'unknown',
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked boolean NOT NULL DEFAULT false
);

-- 4. Update RLS Policies across all core clinical tables so Worker Service Role
--    and Klinik Frontend / Edge clients are never blocked by missing JWT claims
DO $$
DECLARE
  tbl text;
  policy_name text;
  tbl_list text[] := ARRAY[
    'staff_users',
    'patients',
    'exercises',
    'modpacks',
    'patient_courses',
    'rehab_schedules',
    'rehab_sessions',
    'staff_calls',
    'audit_logs',
    'active_sessions',
    'system_settings',
    'kiosks',
    'patient_biometrics',
    'face_enrollments',
    'face_templates',
    'medical_notes',
    'treatment_reports',
    'banned_targets'
  ];
BEGIN
  FOREACH tbl IN ARRAY tbl_list
  LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
      policy_name := 'clinical_full_access_' || tbl;
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', policy_name, tbl);
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'staff_all_' || tbl, tbl);
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR ALL TO anon, authenticated, service_role USING (true) WITH CHECK (true)',
        policy_name,
        tbl
      );
    END IF;
  END LOOP;
END $$;
-- <<< END supabase/migrations/003_fix_staff_auth_rls.sql <<<

-- >>> BEGIN supabase/migrations/004_elderly_clinical_ehr.sql <<<
-- ============================================================
-- Migration 004: Elderly Clinical Rehab, Mahidol 0-6 Scale & Cross-Clinic EHR
-- File: supabase/migrations/004_elderly_clinical_ehr.sql
-- ============================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Extend public.patients with Elderly & ADL Rehabilitation clinical fields
ALTER TABLE IF EXISTS public.patients
  ADD COLUMN IF NOT EXISTS care_group text NOT NULL DEFAULT 'ELDERLY_GENERAL',
  ADD COLUMN IF NOT EXISTS affected_side text NOT NULL DEFAULT 'NONE',
  ADD COLUMN IF NOT EXISTS motor_assessment_score smallint NOT NULL DEFAULT 3,
  ADD COLUMN IF NOT EXISTS adl_dressing_score smallint NOT NULL DEFAULT 3,
  ADD COLUMN IF NOT EXISTS max_safe_rom_deg numeric NOT NULL DEFAULT 150,
  ADD COLUMN IF NOT EXISTS universal_health_link_code text;

ALTER TABLE IF EXISTS public.patients DROP CONSTRAINT IF EXISTS patients_care_group_check;
ALTER TABLE IF EXISTS public.patients ADD CONSTRAINT patients_care_group_check
  CHECK (care_group IN ('MOBILITY_RECOVERY', 'CLOSE_CARE', 'ELDERLY_GENERAL', 'ORTHOPEDIC', 'NEURO'));

ALTER TABLE IF EXISTS public.patients DROP CONSTRAINT IF EXISTS patients_affected_side_check;
ALTER TABLE IF EXISTS public.patients ADD CONSTRAINT patients_affected_side_check
  CHECK (affected_side IN ('LEFT', 'RIGHT', 'BOTH', 'NONE'));

ALTER TABLE IF EXISTS public.patients DROP CONSTRAINT IF EXISTS patients_motor_assessment_score_check;
ALTER TABLE IF EXISTS public.patients ADD CONSTRAINT patients_motor_assessment_score_check
  CHECK (motor_assessment_score BETWEEN 0 AND 6);

ALTER TABLE IF EXISTS public.patients DROP CONSTRAINT IF EXISTS patients_adl_dressing_score_check;
ALTER TABLE IF EXISTS public.patients ADD CONSTRAINT patients_adl_dressing_score_check
  CHECK (adl_dressing_score BETWEEN 0 AND 5);

CREATE UNIQUE INDEX IF NOT EXISTS idx_patients_universal_health_link_code
  ON public.patients (universal_health_link_code)
  WHERE universal_health_link_code IS NOT NULL;

-- Backfill universal_health_link_code deterministically for existing patients lacking one
UPDATE public.patients
SET universal_health_link_code = 'DTC-EHR-' || UPPER(SUBSTRING(REPLACE(id::text, '-', ''), 1, 8))
WHERE universal_health_link_code IS NULL;

-- 2. Longitudinal ROM & Mahidol Motor Assessment history table (Cross-Clinic compatible)
CREATE TABLE IF NOT EXISTS public.rehab_session_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  hn text NOT NULL DEFAULT '',
  session_date timestamptz NOT NULL DEFAULT now(),
  exercise_code text NOT NULL,
  exercise_name text NOT NULL DEFAULT '',
  joint_name text NOT NULL DEFAULT 'upper_limb',
  body_side text NOT NULL DEFAULT 'BOTH',
  baseline_rom_deg numeric NOT NULL DEFAULT 0,
  achieved_max_rom_deg numeric NOT NULL DEFAULT 0,
  rom_delta_deg numeric NOT NULL DEFAULT 0,
  motor_score_at_session smallint CHECK (motor_score_at_session BETWEEN 0 AND 6),
  valid_reps integer NOT NULL DEFAULT 0,
  compensations_count integer NOT NULL DEFAULT 0,
  facility_name text NOT NULL DEFAULT 'Dr.Tech.Care Clinic',
  recorded_by_pt_id text,
  recorded_by_pt_name text,
  clinical_notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rehab_session_history_patient_date
  ON public.rehab_session_history (patient_id, session_date DESC);

CREATE INDEX IF NOT EXISTS idx_rehab_session_history_exercise_code
  ON public.rehab_session_history (exercise_code);

-- 3. Emergency Fall / Balance Halt Alerts table (used by Elderly Safety Guard & Edge Vision)
CREATE TABLE IF NOT EXISTS public.emergency_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kiosk_id text NOT NULL DEFAULT 'KIOSK-OPD-01',
  patient_id uuid REFERENCES public.patients(id) ON DELETE SET NULL,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'ACKNOWLEDGED', 'RESOLVED')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_emergency_alerts_status_created
  ON public.emergency_alerts (status, created_at DESC);

-- 4. Enable RLS with permissive clinic service policies matching Migration 003
DO $$
DECLARE
  tbl text;
  policy_name text;
  tbl_list text[] := ARRAY['rehab_session_history', 'emergency_alerts'];
BEGIN
  FOREACH tbl IN ARRAY tbl_list
  LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
      policy_name := 'drtechcares_service_all_' || tbl;
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', policy_name, tbl);
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR ALL TO public USING (true) WITH CHECK (true)',
        policy_name,
        tbl
      );
    END IF;
  END LOOP;
END $$;
-- <<< END supabase/migrations/004_elderly_clinical_ehr.sql <<<

-- >>> BEGIN supabase/migrations/005_permanent_biometric_vault.sql <<<
-- ============================================================================
-- Migration 005: Permanent Cloud Biometric Vault & Live Kiosk RLS Policies
-- Guarantees permanent cross-day/cross-device face template storage on
-- public.patients and public.patient_biometrics with PostgREST schema reload.
-- ============================================================================

-- 1. Guarantee public.patients exists and has all permanent biometric columns
CREATE TABLE IF NOT EXISTS public.patients (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hn TEXT UNIQUE,
    full_name TEXT NOT NULL DEFAULT '',
    age INTEGER NOT NULL DEFAULT 0,
    phone TEXT NOT NULL DEFAULT '',
    diagnosis TEXT NOT NULL DEFAULT '',
    registration_status TEXT DEFAULT 'active',
    face_embedding JSONB,
    biometric_data JSONB,
    biometric_updated_at TIMESTAMPTZ,
    face_biometric_status TEXT DEFAULT 'pending',
    face_frames_count INTEGER DEFAULT 0,
    face_image_url TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.patients
    ADD COLUMN IF NOT EXISTS face_embedding JSONB,
    ADD COLUMN IF NOT EXISTS biometric_data JSONB,
    ADD COLUMN IF NOT EXISTS biometric_updated_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS face_biometric_status TEXT DEFAULT 'pending',
    ADD COLUMN IF NOT EXISTS face_frames_count INTEGER DEFAULT 0,
    ADD COLUMN IF NOT EXISTS face_image_url TEXT;

CREATE INDEX IF NOT EXISTS idx_patients_biometric_status
    ON public.patients (face_biometric_status)
    WHERE biometric_data IS NOT NULL OR face_embedding IS NOT NULL;

-- 2. Guarantee public.patient_biometrics exists and has all 15-exemplar / 5-angle columns
CREATE TABLE IF NOT EXISTS public.patient_biometrics (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    patient_id UUID NOT NULL UNIQUE REFERENCES public.patients(id) ON DELETE CASCADE,
    hn TEXT,
    master_embedding JSONB NOT NULL DEFAULT '[]'::jsonb,
    angle_embeddings JSONB NOT NULL DEFAULT '{}'::jsonb,
    exemplar_embeddings JSONB NOT NULL DEFAULT '[]'::jsonb,
    embedding_dim INTEGER NOT NULL DEFAULT 1024,
    frame_count INTEGER NOT NULL DEFAULT 0,
    frames_captured INTEGER NOT NULL DEFAULT 0,
    model_version TEXT NOT NULL DEFAULT 'human-faceres-1024d',
    biometric_engine TEXT NOT NULL DEFAULT 'human-faceres-1024d',
    quality_score NUMERIC DEFAULT 0,
    avatar_url TEXT,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.patient_biometrics
    ADD COLUMN IF NOT EXISTS hn TEXT,
    ADD COLUMN IF NOT EXISTS master_embedding JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS angle_embeddings JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS exemplar_embeddings JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS embedding_dim INTEGER NOT NULL DEFAULT 1024,
    ADD COLUMN IF NOT EXISTS frame_count INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS frames_captured INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS model_version TEXT NOT NULL DEFAULT 'human-faceres-1024d',
    ADD COLUMN IF NOT EXISTS biometric_engine TEXT NOT NULL DEFAULT 'human-faceres-1024d',
    ADD COLUMN IF NOT EXISTS quality_score NUMERIC DEFAULT 0,
    ADD COLUMN IF NOT EXISTS avatar_url TEXT,
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

CREATE UNIQUE INDEX IF NOT EXISTS idx_patient_biometrics_patient_id_unique
    ON public.patient_biometrics (patient_id);

CREATE INDEX IF NOT EXISTS idx_patient_biometrics_hn
    ON public.patient_biometrics (hn);

-- 3. Enable RLS with explicit Kiosk/Admin policies for anon + authenticated + service_role
ALTER TABLE public.patients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.patient_biometrics ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS allow_all_patients_kiosk_and_admin ON public.patients;
CREATE POLICY allow_all_patients_kiosk_and_admin
    ON public.patients
    FOR ALL
    TO anon, authenticated, service_role
    USING (true)
    WITH CHECK (true);

DROP POLICY IF EXISTS allow_all_biometrics_kiosk_and_admin ON public.patient_biometrics;
CREATE POLICY allow_all_biometrics_kiosk_and_admin
    ON public.patient_biometrics
    FOR ALL
    TO anon, authenticated, service_role
    USING (true)
    WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.patients TO anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.patient_biometrics TO anon, authenticated, service_role;

-- 4. Enable Realtime replication cleanly (idempotent)
DO $$
BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.patients;
EXCEPTION
    WHEN duplicate_object THEN NULL;
    WHEN undefined_object THEN NULL;
    WHEN OTHERS THEN NULL;
END $$;

DO $$
BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.patient_biometrics;
EXCEPTION
    WHEN duplicate_object THEN NULL;
    WHEN undefined_object THEN NULL;
    WHEN OTHERS THEN NULL;
END $$;

-- 5. Force PostgREST to reload schema cache immediately
NOTIFY pgrst, 'reload schema';
-- <<< END supabase/migrations/005_permanent_biometric_vault.sql <<<

-- >>> BEGIN supabase/migrations/007_unified_15_master_exercises.sql <<<
-- ============================================================================
-- Migration 007: Unified 15 Canonical Master Rehabilitation Exercises
-- Collapses split _L / _R cards into 15 Unified Master Cards (`ELDERLY_*`, `MOPH_*`)
-- where side (`LEFT` | `RIGHT` | `BOTH`) is chosen dynamically per patient schedule.
-- ============================================================================

-- 1. Purge deprecated, split-side (_L / _R), and legacy ex-01..ex-40 rows
DELETE FROM public.exercises
WHERE category IN ('lower_limb', 'balance')
   OR id ~ '^ex-[0-9]{2}$'
   OR code IN (
     'BAL_STAND_R', 'BAL_STAND_L', 'KNEE_EXT_R', 'KNEE_EXT_L',
     'HIP_FLEX_R', 'HIP_FLEX_L', 'HEEL_RAISE_R', 'HEEL_RAISE_L', 'SIT_TO_STAND',
     'SH_PEND_R', 'SH_PEND_L', 'SH_WALL_SLIDE_R', 'SH_WALL_SLIDE_L',
     'SH_FLEX_R', 'SH_FLEX_L', 'SH_ABD_R', 'SH_ABD_L', 'ELB_FLEX_R', 'ELB_FLEX_L',
     'SH_SCAP_R', 'SH_SCAP_L', 'SH_OVH_R', 'SH_OVH_L', 'NECK_TILT_R', 'NECK_TILT_L',
     'TRUNK_SIT_STRETCH', 'MOPH_BILATERAL_ARM_RAISE',
     'ELDERLY_SH_FLEX_R', 'ELDERLY_SH_FLEX_L',
     'ELDERLY_SH_ABD_R', 'ELDERLY_SH_ABD_L',
     'ELDERLY_CROSS_BODY_R', 'ELDERLY_CROSS_BODY_L',
     'ELDERLY_SH_ROT_R', 'ELDERLY_SH_ROT_L',
     'ELDERLY_SCAP_PROTRACT_R', 'ELDERLY_SCAP_PROTRACT_L',
     'ELDERLY_ELB_FLEX_EXT_R', 'ELDERLY_ELB_FLEX_EXT_L',
     'ELDERLY_HAND_TO_HEAD_R', 'ELDERLY_HAND_TO_HEAD_L',
     'ELDERLY_FOREARM_TURN_R', 'ELDERLY_FOREARM_TURN_L',
     'ELDERLY_WRIST_FINGER_R', 'ELDERLY_WRIST_FINGER_L',
     'ELDERLY_THUMB_PINCH_R', 'ELDERLY_THUMB_PINCH_L',
     'MOPH_NECK_TILT_R', 'MOPH_NECK_TILT_L',
     'MOPH_NECK_TURN_BILATERAL'
   );

-- 2. Upsert the 15 Unified Master Exercises
INSERT INTO public.exercises (id, code, category, name_th, instructions_th, name_i18n, instruction_i18n, detection_config, active)
VALUES
  ('ELDERLY_SH_FLEX', 'ELDERLY_SH_FLEX', 'upper_limb',
   '[ผู้สูงอายุ] ยกแขนไปด้านหน้า (ฝึกเอื้อม/สอดแขนเสื้อ)',
   'ยกแขนตรงไปด้านหน้าเท่าที่ไหว (ไม่ฝืน) เพื่อฝึกเอื้อมหยิบของหรือสอดแขนเสื้อ ค้างไว้ 3 วินาที',
   '{"th":"[ผู้สูงอายุ] ยกแขนไปด้านหน้า (ฝึกเอื้อม/สอดแขนเสื้อ)","en":"Elderly Care: Shoulder Forward Flexion","cn":"老年康复训练：肩前屈上举（伸手/穿衣袖）"}'::jsonb,
   '{"th":"ยกแขนตรงไปด้านหน้าเท่าที่ไหว (ไม่ฝืน) เพื่อฝึกเอื้อมหยิบของหรือสอดแขนเสื้อ ค้างไว้ 3 วินาที","en":"Raise arm smoothly forward within safe pain-free range for reaching/sleeving and hold 3s","cn":"舒适范围内缓慢向前抬起手臂练习取物与穿衣，保持3秒"}'::jsonb,
   '{"mode":"angle_rep_hold","jointGroup":"shoulder","side":"right","targetMinDeg":90,"targetMaxDeg":165,"targetRomDeg":125,"startRestMaxDeg":30,"holdSec":3,"defaultSets":2,"defaultReps":6,"expectedPlane":"flexion"}'::jsonb,
   true),
  ('ELDERLY_SH_ABD', 'ELDERLY_SH_ABD', 'upper_limb',
   '[ผู้สูงอายุ] กางแขนด้านข้าง (ฝึกกางแขนสวมเสื้อ)',
   'กางแขนออกด้านข้างช้าๆ โดยไม่ยักไหล่ช่วย ค้างไว้ 3 วินาที แล้วลดลง',
   '{"th":"[ผู้สูงอายุ] กางแขนด้านข้าง (ฝึกกางแขนสวมเสื้อ)","en":"Elderly Care: Shoulder Abduction","cn":"老年康复训练：肩外展上举（穿衣训练）"}'::jsonb,
   '{"th":"กางแขนออกด้านข้างช้าๆ โดยไม่ยักไหล่ช่วย ค้างไว้ 3 วินาที แล้วลดลง","en":"Abduct arm outward gently without hiking shoulder, hold 3s, then lower calmly","cn":"缓慢向体侧外展手臂，保持肩膀放松不耸肩，维持3秒后放下"}'::jsonb,
   '{"mode":"angle_rep_hold","jointGroup":"shoulder","side":"right","targetMinDeg":85,"targetMaxDeg":160,"targetRomDeg":115,"startRestMaxDeg":30,"holdSec":3,"defaultSets":2,"defaultReps":6,"expectedPlane":"abduction"}'::jsonb,
   true),
  ('ELDERLY_CROSS_BODY', 'ELDERLY_CROSS_BODY', 'upper_limb',
   '[ผู้สูงอายุ] เอื้อมมือแตะไหล่ฝั่งตรงข้าม (ฝึกดึงแขนเสื้อ/ใส่เสื้อคลุม)',
   'ยกมืออ้อมหน้าอกไปแตะหัวไหล่ฝั่งตรงข้ามช้าๆ ค้างไว้ 3 วินาทีแล้วคลายออก',
   '{"th":"[ผู้สูงอายุ] เอื้อมมือแตะไหล่ฝั่งตรงข้าม (ฝึกดึงแขนเสื้อ/ใส่เสื้อคลุม)","en":"Elderly Care: Cross-Body Shoulder Reach","cn":"老年康复训练：横越胸前触碰对侧肩"}'::jsonb,
   '{"th":"ยกมืออ้อมหน้าอกไปแตะหัวไหล่ฝั่งตรงข้ามช้าๆ ค้างไว้ 3 วินาทีแล้วคลายออก","en":"Bring hand smoothly across chest to touch opposite shoulder, hold 3s, then release","cn":"缓慢横越胸前轻触对侧肩膀，保持3秒后放松收回"}'::jsonb,
   '{"mode":"angle_rep_hold","jointGroup":"shoulder","side":"right","targetMinDeg":75,"targetMaxDeg":145,"targetRomDeg":110,"startRestMaxDeg":25,"holdSec":3,"defaultSets":2,"defaultReps":6,"expectedPlane":"cross_body"}'::jsonb,
   true),
  ('ELDERLY_SH_ROT', 'ELDERLY_SH_ROT', 'upper_limb',
   '[ผู้สูงอายุ] หมุนข้อไหล่เข้า-ออก (อ้อมใส่เสื้อ/ติดกระดุม)',
   'แนบข้อศอกชิดลำตัว หมุนปลายแขนออกด้านข้างช้าๆ ค้างไว้ 3 วินาที',
   '{"th":"[ผู้สูงอายุ] หมุนข้อไหล่เข้า-ออก (อ้อมใส่เสื้อ/ติดกระดุม)","en":"Elderly Care: Shoulder External/Internal Rotation","cn":"老年康复训练：肩关节内外旋（穿衣与扣纽扣）"}'::jsonb,
   '{"th":"แนบข้อศอกชิดลำตัว หมุนปลายแขนออกด้านข้างช้าๆ ค้างไว้ 3 วินาที","en":"Keep elbow tucked by waist and rotate forearm outward gently, hold 3s","cn":"肘部贴紧腰侧，缓慢向外旋转前臂并保持3秒"}'::jsonb,
   '{"mode":"angle_rep_hold","jointGroup":"shoulder","side":"right","targetMinDeg":45,"targetMaxDeg":80,"targetRomDeg":65,"startRestMaxDeg":15,"holdSec":3,"defaultSets":2,"defaultReps":6,"expectedPlane":"rotation"}'::jsonb,
   true),
  ('ELDERLY_SCAP_PROTRACT', 'ELDERLY_SCAP_PROTRACT', 'upper_limb',
   '[ผู้สูงอายุ] เหยียดแขนดันไปด้านหน้าระดับอก (ป้องกันข้อไหล่หลุด)',
   'เหยียดแขนระดับอกแล้วดันสะบักไปด้านหน้าเบาๆ ค้างไว้ 3 วินาที',
   '{"th":"[ผู้สูงอายุ] เหยียดแขนดันไปด้านหน้าระดับอก (ป้องกันข้อไหล่หลุด)","en":"Elderly Care: Scapular Protraction Forward Punch","cn":"老年康复训练：胸前伸直前推（预防肩关节半脱位）"}'::jsonb,
   '{"th":"เหยียดแขนระดับอกแล้วดันสะบักไปด้านหน้าเบาๆ ค้างไว้ 3 วินาที","en":"Extend arm forward at chest level and push shoulder blade smoothly forward, hold 3s","cn":"手臂平胸伸直并轻柔前推肩胛骨，维持3秒以稳定肩臼"}'::jsonb,
   '{"mode":"angle_rep_hold","jointGroup":"shoulder","side":"right","targetMinDeg":75,"targetMaxDeg":120,"targetRomDeg":95,"startRestMaxDeg":25,"holdSec":3,"defaultSets":2,"defaultReps":6,"requireStraightElbow":true,"minElbowDeg":135,"expectedPlane":"scap_protract"}'::jsonb,
   true),
  ('ELDERLY_ELB_FLEX_EXT', 'ELDERLY_ELB_FLEX_EXT', 'upper_limb',
   '[ผู้สูงอายุ] งอ-เหยียดข้อศอก (ดึงแขนเสื้อ/ป้อนอาหาร)',
   'งอข้อศอกพับมือเข้าหาไหล่/ปากช้าๆ ค้างไว้ 2 วินาที แล้วเหยียดตรง',
   '{"th":"[ผู้สูงอายุ] งอ-เหยียดข้อศอก (ดึงแขนเสื้อ/ป้อนอาหาร)","en":"Elderly Care: Elbow Flexion & Extension","cn":"老年康复训练：肘关节屈伸（拉袖/进食训练）"}'::jsonb,
   '{"th":"งอข้อศอกพับมือเข้าหาไหล่/ปากช้าๆ ค้างไว้ 2 วินาที แล้วเหยียดตรง","en":"Flex elbow smoothly toward shoulder/mouth, hold 2s, then fully extend arm straight","cn":"缓慢屈曲手肘靠近肩部保持2秒，再充分伸直缓解痉挛"}'::jsonb,
   '{"mode":"angle_rep_hold","jointGroup":"elbow","side":"right","targetMinDeg":95,"targetMaxDeg":145,"targetRomDeg":125,"startRestMaxDeg":40,"holdSec":2,"defaultSets":2,"defaultReps":8}'::jsonb,
   true),
  ('ELDERLY_HAND_TO_HEAD', 'ELDERLY_HAND_TO_HEAD', 'upper_limb',
   '[ผู้สูงอายุ] ยกมือแตะศีรษะ (ฝึกสวมเสื้อทางศีรษะ/หวีผม)',
   'ยกมือขึ้นแตะศีรษะช้าๆ โดยไม่ก้มคอหาแขน ค้างไว้ 3 วินาที',
   '{"th":"[ผู้สูงอายุ] ยกมือแตะศีรษะ (ฝึกสวมเสื้อทางศีรษะ/หวีผม)","en":"Elderly Care: Hand-to-Head Grooming Reach","cn":"老年康复训练：上举触头顶（梳头/穿套头衣）"}'::jsonb,
   '{"th":"ยกมือขึ้นแตะศีรษะช้าๆ โดยไม่ก้มคอหาแขน ค้างไว้ 3 วินาที","en":"Lift hand gently to touch head without bending neck forward, hold 3s","cn":"缓慢举手轻触头顶，颈部保持正直不前倾，维持3秒"}'::jsonb,
   '{"mode":"angle_rep_hold","jointGroup":"shoulder","side":"right","targetMinDeg":100,"targetMaxDeg":150,"targetRomDeg":130,"startRestMaxDeg":35,"holdSec":3,"defaultSets":2,"defaultReps":6,"expectedPlane":"hand_to_head"}'::jsonb,
   true),
  ('ELDERLY_FOREARM_TURN', 'ELDERLY_FOREARM_TURN', 'upper_limb',
   '[ผู้สูงอายุ] พลิกหงาย-คว่ำฝ่ามือ (ฝึกถือช้อน/บิดลูกบิดประตู)',
   'ตั้งศอกข้างลำตัว พลิกหงายฝ่ามือขึ้นค้างไว้ 2.5 วินาที แล้วพลิกคว่ำลง',
   '{"th":"[ผู้สูงอายุ] พลิกหงาย-คว่ำฝ่ามือ (ฝึกถือช้อน/บิดลูกบิดประตู)","en":"Elderly Care: Forearm Supination & Pronation","cn":"老年康复训练：前臂旋前旋后（握勺/转门把手）"}'::jsonb,
   '{"th":"ตั้งศอกข้างลำตัว พลิกหงายฝ่ามือขึ้นค้างไว้ 2.5 วินาที แล้วพลิกคว่ำลง","en":"Tuck elbow at waist, rotate palm face up cleanly for 2.5s, then turn palm face down","cn":"肘贴腰侧，掌心向上翻转保持2.5秒后再缓慢向下翻转"}'::jsonb,
   '{"mode":"wrist_finger","jointGroup":"wrist","side":"right","targetMinDeg":60,"targetMaxDeg":90,"targetRomDeg":80,"startRestMaxDeg":18,"holdSec":2.5,"defaultSets":2,"defaultReps":8,"expectedPlane":"forearm_turn"}'::jsonb,
   true),
  ('ELDERLY_WRIST_FINGER', 'ELDERLY_WRIST_FINGER', 'upper_limb',
   '[ผู้สูงอายุ] กระดกข้อมือ & กาง-กำนิ้วมือ (ลดเกร็งนิ้วมือ)',
   'กระดกข้อมือขึ้นพร้อมกางนิ้วมือทั้ง 5 นิ้วให้สุด ค้างไว้ 2.5 วินาที แล้วกำมือเบาๆ',
   '{"th":"[ผู้สูงอายุ] กระดกข้อมือ & กาง-กำนิ้วมือ (ลดเกร็งนิ้วมือ)","en":"Elderly Care: Wrist Extension & Finger Open/Close","cn":"老年康复训练：腕背伸与五指张合减痉"}'::jsonb,
   '{"th":"กระดกข้อมือขึ้นพร้อมกางนิ้วมือทั้ง 5 นิ้วให้สุด ค้างไว้ 2.5 วินาที แล้วกำมือเบาๆ","en":"Extend wrist upward spreading all 5 fingers wide for 2.5s, then softly make a fist","cn":"腕部上抬背伸同时用力张开五指保持2.5秒，再轻柔握拳"}'::jsonb,
   '{"mode":"wrist_finger","jointGroup":"wrist","side":"right","targetMinDeg":50,"targetMaxDeg":85,"targetRomDeg":70,"startRestMaxDeg":15,"holdSec":2.5,"defaultSets":2,"defaultReps":8,"expectedPlane":"wrist_finger"}'::jsonb,
   true),
  ('ELDERLY_THUMB_PINCH', 'ELDERLY_THUMB_PINCH', 'upper_limb',
   '[ผู้สูงอายุ] จีบนิ้วโป้งแตะปลายนิ้วมือ (ฝึกติดกระดุมเสื้อ/รูดซิป)',
   'แตะปลายนิ้วโป้งเข้ากับปลายนิ้วชี้-กลาง-นาง-ก้อยเรียงตามลำดับแล้วกางออก',
   '{"th":"[ผู้สูงอายุ] จีบนิ้วโป้งแตะปลายนิ้วมือ (ฝึกติดกระดุมเสื้อ/รูดซิป)","en":"Elderly Care: Thumb-to-Finger Fine Pinch","cn":"老年康复训练：拇指对指精细抓捏（系纽扣/拉链）"}'::jsonb,
   '{"th":"แตะปลายนิ้วโป้งเข้ากับปลายนิ้วชี้-กลาง-นาง-ก้อยเรียงตามลำดับแล้วกางออก","en":"Touch thumb tip sequentially to index-middle-ring-pinky fingertips then open cleanly","cn":"拇指尖依次对捏食指、中指、无名指与小指尖后再张开"}'::jsonb,
   '{"mode":"wrist_finger","jointGroup":"wrist","side":"right","targetMinDeg":45,"targetMaxDeg":75,"targetRomDeg":60,"startRestMaxDeg":14,"holdSec":2,"defaultSets":2,"defaultReps":8,"expectedPlane":"thumb_pinch"}'::jsonb,
   true),
  ('ELDERLY_CLASPED_ARM_RAISE', 'ELDERLY_CLASPED_ARM_RAISE', 'upper_limb',
   '[สธ. ผู้สูงอายุ] ประสานมือชูขึ้นเหนือศีรษะ (ยืดเหยียดแขนและไหล่สองข้าง)',
   'ประสานมือใช้แขนข้างปกติช่วยพยุงแขนข้างที่อ่อนแรงชูขึ้นช้าๆ ค้างไว้ 3 วินาที',
   '{"th":"[สธ. ผู้สูงอายุ] ประสานมือชูขึ้นเหนือศีรษะ (ยืดเหยียดแขนและไหล่สองข้าง)","en":"MOPH Elderly: Bilateral Clasped Overhead Arm Raise","cn":"老年康复训练：双手交叉上举过头"}'::jsonb,
   '{"th":"ประสานมือใช้แขนข้างปกติช่วยพยุงแขนข้างที่อ่อนแรงชูขึ้นช้าๆ ค้างไว้ 3 วินาที","en":"Clasp fingers together and gently assist the weaker arm upward overhead, hold 3s","cn":"双手十指交叉，健侧辅助患侧缓慢高举过头顶保持3秒"}'::jsonb,
   '{"mode":"bilateral_raise","jointGroup":"shoulder","side":"both","targetMinDeg":100,"targetMaxDeg":160,"targetRomDeg":135,"startRestMaxDeg":35,"holdSec":3,"defaultSets":2,"defaultReps":6,"expectedPlane":"bilateral"}'::jsonb,
   true),
  ('ELDERLY_CLASPED_FORWARD_PUSH', 'ELDERLY_CLASPED_FORWARD_PUSH', 'upper_limb',
   '[ผู้สูงอายุ] ประสานมือดันเหยียดแขนไปด้านหน้า (ลดเกร็งพับศอก)',
   'ประสานมือระดับอกแล้วดันเหยียดข้อศอกออกไปด้านหน้าตรงๆ ค้างไว้ 3 วินาที',
   '{"th":"[ผู้สูงอายุ] ประสานมือดันเหยียดแขนไปด้านหน้า (ลดเกร็งพับศอก)","en":"Elderly Care: Bilateral Clasped Forward Elbow Push","cn":"老年康复训练：双手交叉向前伸肘推展（缓解屈肘痉挛）"}'::jsonb,
   '{"th":"ประสานมือระดับอกแล้วดันเหยียดข้อศอกออกไปด้านหน้าตรงๆ ค้างไว้ 3 วินาที","en":"Clasp hands at chest height and extend elbows straight forward, hold 3s","cn":"双手胸前交叉握紧，向前伸直双肘推展保持3秒"}'::jsonb,
   '{"mode":"bilateral_raise","jointGroup":"elbow","side":"both","targetMinDeg":110,"targetMaxDeg":165,"targetRomDeg":145,"startRestMaxDeg":95,"holdSec":3,"defaultSets":2,"defaultReps":6,"expectedPlane":"bilateral_push"}'::jsonb,
   true),
  ('MOPH_NECK_TILT', 'MOPH_NECK_TILT', 'neck_trunk',
   '[สธ. ผู้สูงอายุ] ยืดกล้ามเนื้อคอและบ่า เอียงคอช้าๆ',
   'ค่อยๆ เอียงศีรษะไปด้านข้างช้าๆ เพื่อคลายกล้ามเนื้อบ่าและป้องกันคอตก ค้างไว้ 3 วินาที',
   '{"th":"[สธ. ผู้สูงอายุ] ยืดกล้ามเนื้อคอและบ่า เอียงคอช้าๆ","en":"MOPH Elderly: Gentle Lateral Neck Stretch","cn":"卫生部老年保健：颈肩缓慢侧倾拉伸"}'::jsonb,
   '{"th":"ค่อยๆ เอียงศีรษะไปด้านข้างช้าๆ เพื่อคลายกล้ามเนื้อบ่าและป้องกันคอตก ค้างไว้ 3 วินาที","en":"Tilt head smoothly toward shoulder to relax neck & trapezius muscles, hold 3s","cn":"头部缓慢侧倾放松颈肩肌群，保持3秒"}'::jsonb,
   '{"mode":"neck_tilt","jointGroup":"neck","side":"both","targetMinDeg":25,"targetMaxDeg":45,"targetRomDeg":35,"startRestMaxDeg":8,"holdSec":3,"defaultSets":2,"defaultReps":5}'::jsonb,
   true),
  ('MOPH_NECK_TURN', 'MOPH_NECK_TURN', 'neck_trunk',
   '[สธ. ผู้สูงอายุ] หันศีรษะมองซ้าย-ขวาช้าๆ (กระตุ้นการรับรู้ภาพด้านที่อ่อนแรง)',
   'หันศีรษะมองด้านข้างช้าๆ ค้าง 2 วินาที เพื่อบริหารคอและลดภาวะละเลยครึ่งซีก',
   '{"th":"[สธ. ผู้สูงอายุ] หันศีรษะมองซ้าย-ขวาช้าๆ (กระตุ้นการรับรู้ภาพด้านที่อ่อนแรง)","en":"MOPH Elderly: Neck Rotation Visual Scanning","cn":"老年康复训练：缓慢转头视野扫描训练"}'::jsonb,
   '{"th":"หันศีรษะมองด้านข้างช้าๆ ค้าง 2 วินาที เพื่อบริหารคอและลดภาวะละเลยครึ่งซีก","en":"Turn head smoothly sideways holding 2s to improve cervical ROM and visual scanning","cn":"头部缓慢向侧方转动保持2秒，改善偏侧视野注意与颈椎活动"}'::jsonb,
   '{"mode":"neck_tilt","jointGroup":"neck","side":"both","targetMinDeg":35,"targetMaxDeg":65,"targetRomDeg":50,"startRestMaxDeg":12,"holdSec":2,"defaultSets":2,"defaultReps":6,"expectedPlane":"neck_turn"}'::jsonb,
   true),
  ('MOPH_SHOULDER_SHRUG_ROLL', 'MOPH_SHOULDER_SHRUG_ROLL', 'neck_trunk',
   '[สธ. ผู้สูงอายุ] ท่ายักไหล่และหมุนหัวไหล่ผ่อนคลายบ่า',
   'ยกหัวไหล่ขึ้นช้าๆ ค้าง 2 วินาที แล้วหมุนไหล่ลงผ่อนคลาย',
   '{"th":"[สธ. ผู้สูงอายุ] ท่ายักไหล่และหมุนหัวไหล่ผ่อนคลายบ่า","en":"MOPH Elderly: Shoulder Shrug & Scapular Roll","cn":"卫生部老年保健：耸肩与绕肩放松训练"}'::jsonb,
   '{"th":"ยกหัวไหล่ขึ้นช้าๆ ค้าง 2 วินาที แล้วหมุนไหล่ลงผ่อนคลาย","en":"Shrug shoulders gently up for 2s then roll back down smoothly to relax upper trapezius","cn":"双肩缓慢上耸保持2秒，再向后下沉环绕放松肩颈"}'::jsonb,
   '{"mode":"shrug_roll","jointGroup":"shoulder","side":"both","targetMinDeg":30,"targetMaxDeg":60,"targetRomDeg":45,"startRestMaxDeg":12,"holdSec":2,"defaultSets":2,"defaultReps":8,"expectedPlane":"shrug_roll"}'::jsonb,
   true)
ON CONFLICT (id) DO UPDATE SET
  code = EXCLUDED.code,
  category = EXCLUDED.category,
  name_th = EXCLUDED.name_th,
  instructions_th = EXCLUDED.instructions_th,
  name_i18n = EXCLUDED.name_i18n,
  instruction_i18n = EXCLUDED.instruction_i18n,
  detection_config = EXCLUDED.detection_config,
  active = true;

NOTIFY pgrst, 'reload schema';
-- <<< END supabase/migrations/007_unified_15_master_exercises.sql <<<

-- >>> BEGIN supabase/migrations/008_patient_clinical_assessments.sql <<<
-- ============================================================
-- Migration 008: Individual Patient Clinical Assessments (0-6 Scale)
-- Longitudinal ROM Comparison & Cross-Facility Record Linking
-- File: supabase/migrations/008_patient_clinical_assessments.sql
-- ============================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS public.patient_clinical_assessments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id text NOT NULL,
  patient_hn text NOT NULL DEFAULT '',
  universal_link_code text NOT NULL DEFAULT '',
  visit_number integer NOT NULL DEFAULT 1,
  assessed_at timestamptz NOT NULL DEFAULT now(),
  facility_name text NOT NULL DEFAULT 'ศูนย์กายภาพบำบัด Dr.Tech.Care สาขาหลัก',
  assessor_staff_id text NOT NULL DEFAULT '',
  assessor_staff_name text NOT NULL DEFAULT '',
  exercise_code text NOT NULL,
  exercise_name_th text NOT NULL DEFAULT '',
  target_side text NOT NULL DEFAULT 'RIGHT' CHECK (target_side IN ('LEFT', 'RIGHT', 'BOTH')),
  initial_score_0_to_6 integer NOT NULL CHECK (initial_score_0_to_6 >= 0 AND initial_score_0_to_6 <= 6),
  measured_rom_deg numeric(5,1) NOT NULL DEFAULT 0,
  target_rom_deg numeric(5,1) NOT NULL DEFAULT 120.0,
  pain_vas_0_to_10 integer CHECK (pain_vas_0_to_10 IS NULL OR (pain_vas_0_to_10 >= 0 AND pain_vas_0_to_10 <= 10)),
  chief_complaint text NOT NULL DEFAULT '',
  clinical_handover_note text NOT NULL DEFAULT '',
  next_session_goal text NOT NULL DEFAULT '',
  source_channel text NOT NULL DEFAULT 'STAFF_MANUAL_ASSESSMENT'
    CHECK (source_channel IN ('STAFF_MANUAL_ASSESSMENT', 'KIOSK_SESSION_AUTO_SYNC')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_patient_clinical_assessments_patient_id
  ON public.patient_clinical_assessments (patient_id);

CREATE INDEX IF NOT EXISTS idx_patient_clinical_assessments_patient_hn
  ON public.patient_clinical_assessments (patient_hn);

CREATE INDEX IF NOT EXISTS idx_patient_clinical_assessments_universal_link_code
  ON public.patient_clinical_assessments (universal_link_code);

CREATE INDEX IF NOT EXISTS idx_patient_clinical_assessments_patient_assessed_at
  ON public.patient_clinical_assessments (patient_id, assessed_at DESC);

ALTER TABLE public.patient_clinical_assessments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS drtechcares_service_all_patient_clinical_assessments ON public.patient_clinical_assessments;
CREATE POLICY drtechcares_service_all_patient_clinical_assessments
  ON public.patient_clinical_assessments
  FOR ALL
  TO public
  USING (true)
  WITH CHECK (true);
-- <<< END supabase/migrations/008_patient_clinical_assessments.sql <<<

-- >>> BEGIN supabase/migrations/010_patients_rls_policies_and_staff_user_backfill.sql <<<
-- ============================================================================
-- Migration 010: Ensure Patients Read/Write RLS Policies & Mirror PATIENT Users
-- 1. Guarantees public.patients allows SELECT, INSERT, and UPDATE for the
--    application API/anon/authenticated/service_role roles so Admin Portal,
--    Kiosk, and Worker API never receive empty rows due to missing Auth JWT.
-- 2. Backfills any active role = 'patient' accounts from public.staff_users
--    into public.patients when missing (matching by id, normalized HN, or name).
-- Safe, idempotent, zero destructive operations, zero Unicode emojis.
-- ============================================================================

-- 1. Enable RLS and grant explicit SELECT, INSERT, UPDATE permissions on public.patients
ALTER TABLE IF EXISTS public.patients ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS staff_all_patients ON public.patients;
DROP POLICY IF EXISTS allow_all_patients_kiosk_and_admin ON public.patients;
DROP POLICY IF EXISTS patients_api_select_policy ON public.patients;
DROP POLICY IF EXISTS patients_api_insert_policy ON public.patients;
DROP POLICY IF EXISTS patients_api_update_policy ON public.patients;

CREATE POLICY patients_api_select_policy
  ON public.patients
  FOR SELECT
  TO anon, authenticated, service_role
  USING (true);

CREATE POLICY patients_api_insert_policy
  ON public.patients
  FOR INSERT
  TO anon, authenticated, service_role
  WITH CHECK (true);

CREATE POLICY patients_api_update_policy
  ON public.patients
  FOR UPDATE
  TO anon, authenticated, service_role
  USING (true)
  WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE ON public.patients TO anon, authenticated, service_role;

-- 2. Backfill any active PATIENT accounts from public.staff_users missing in public.patients
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'staff_users'
  ) AND EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'patients'
  ) THEN
    INSERT INTO public.patients (
      id,
      hn,
      full_name,
      age,
      phone,
      diagnosis,
      registration_status,
      face_biometric_status,
      face_frames_count,
      gender,
      care_group,
      affected_side,
      motor_assessment_score,
      adl_dressing_score,
      history,
      created_at,
      updated_at
    )
    SELECT
      COALESCE(su.patient_id, su.id) AS id,
      CASE
        WHEN LOWER(REGEXP_REPLACE(COALESCE(su.username, ''), '^@+', '')) ~ '^hn[-_[:space:]]*[a-z0-9]+$'
          THEN 'HN-' || UPPER(REGEXP_REPLACE(LOWER(REGEXP_REPLACE(su.username, '^@+', '')), '^hn[-_[:space:]]*', ''))
        ELSE UPPER(REGEXP_REPLACE(COALESCE(NULLIF(BTRIM(su.username), ''), 'HN-' || SUBSTRING(REPLACE(su.id::text, '-', ''), 1, 6)), '^@+', ''))
      END AS hn,
      COALESCE(NULLIF(BTRIM(su.full_name), ''), UPPER(COALESCE(su.username, 'PATIENT'))) AS full_name,
      0 AS age,
      COALESCE(su.phone, '') AS phone,
      'รอประเมินอาการทางกายภาพบำบัด' AS diagnosis,
      'active' AS registration_status,
      'PENDING' AS face_biometric_status,
      0 AS face_frames_count,
      'ชาย' AS gender,
      'ELDERLY_GENERAL' AS care_group,
      'NONE' AS affected_side,
      3 AS motor_assessment_score,
      3 AS adl_dressing_score,
      jsonb_build_object(
        'gender', 'ชาย',
        'careGroup', 'ELDERLY_GENERAL',
        'affectedSide', 'NONE',
        'motorAssessmentScore', 3,
        'adlDressingScore', 3,
        'faceBiometricStatus', 'PENDING',
        'faceFramesCount', 0,
        'rehabSchedules', '[]'::jsonb,
        'mirroredFromStaffUsers', true
      ) AS history,
      COALESCE(su.created_at, now()) AS created_at,
      now() AS updated_at
    FROM public.staff_users su
    WHERE LOWER(COALESCE(su.role, '')) = 'patient'
      AND COALESCE(su.active, true) = true
      AND NOT EXISTS (
        SELECT 1
        FROM public.patients p
        WHERE p.id = COALESCE(su.patient_id, su.id)
          OR LOWER(REGEXP_REPLACE(COALESCE(p.hn, ''), '[^a-zA-Z0-9]', '', 'g')) =
             LOWER(REGEXP_REPLACE(COALESCE(su.username, ''), '[^a-zA-Z0-9]', '', 'g'))
          OR (
            NULLIF(BTRIM(COALESCE(su.full_name, '')), '') IS NOT NULL
            AND LOWER(BTRIM(COALESCE(p.full_name, ''))) = LOWER(BTRIM(su.full_name))
          )
      )
    ON CONFLICT DO NOTHING;
  END IF;
END $$;

-- 3. Force PostgREST to reload schema and RLS policy cache immediately
NOTIFY pgrst, 'reload schema';
-- <<< END supabase/migrations/010_patients_rls_policies_and_staff_user_backfill.sql <<<

-- >>> BEGIN supabase/migrations/011_staff_users_avatar_bio_sync.sql <<<
-- ============================================================================
-- Migration 011: Cross-Device Staff Profile Avatar & Bio Synchronization
-- Adds avatar_url, bio, and updated_at columns to public.staff_users so staff
-- profile photos (Supabase Storage public URLs) and bios sync across devices.
-- ============================================================================

ALTER TABLE IF EXISTS public.staff_users
  ADD COLUMN IF NOT EXISTS avatar_url text,
  ADD COLUMN IF NOT EXISTS bio text,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_staff_users_username_lower
  ON public.staff_users (lower(username));
-- <<< END supabase/migrations/011_staff_users_avatar_bio_sync.sql <<<

-- >>> BEGIN supabase/migrations/012_course_auto_clinical_assessments.sql <<<
-- ============================================================
-- Migration 012: Support COURSE_AUTO_CALCULATED Assessments
-- Adds COURSE_AUTO_CALCULATED to source_channel CHECK constraint
-- and adds source_session_id for idempotent course sync deduplication.
-- File: supabase/migrations/012_course_auto_clinical_assessments.sql
-- ============================================================

ALTER TABLE public.patient_clinical_assessments
  DROP CONSTRAINT IF EXISTS patient_clinical_assessments_source_channel_check;

ALTER TABLE public.patient_clinical_assessments
  ADD CONSTRAINT patient_clinical_assessments_source_channel_check
  CHECK (
    source_channel IN (
      'STAFF_MANUAL_ASSESSMENT',
      'KIOSK_SESSION_AUTO_SYNC',
      'COURSE_AUTO_CALCULATED'
    )
  );

ALTER TABLE public.patient_clinical_assessments
  ADD COLUMN IF NOT EXISTS source_session_id text;

CREATE INDEX IF NOT EXISTS idx_patient_clinical_assessments_source_session
  ON public.patient_clinical_assessments (patient_id, source_session_id)
  WHERE source_session_id IS NOT NULL;
-- <<< END supabase/migrations/012_course_auto_clinical_assessments.sql <<<

-- >>> BEGIN supabase/migrations/013_permanent_biometric_post_deploy_sync.sql <<<
-- ============================================================================
-- Migration 013: Permanent Biometric Post-Deploy Sync & Schema Completeness
-- Ensures every column written by the Cloudflare Worker exists on both
-- public.patient_biometrics and public.patients, backfills any existing
-- patients whose 1024-D vectors were stored only in patients.history JSONB,
-- refreshes permissive Kiosk/Admin RLS policies, and reloads PostgREST schema.
-- Safe to run multiple times (100% idempotent).
-- ============================================================================

-- 1. Guarantee ALL columns on public.patient_biometrics so cold-start Workers never hit 42703/PGRST204
ALTER TABLE IF EXISTS public.patient_biometrics
  ADD COLUMN IF NOT EXISTS hn TEXT,
  ADD COLUMN IF NOT EXISTS master_embedding JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS angle_embeddings JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS exemplar_embeddings JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS geometric_ratios JSONB,
  ADD COLUMN IF NOT EXISTS embedding_dim INTEGER NOT NULL DEFAULT 1024,
  ADD COLUMN IF NOT EXISTS frame_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS frames_captured INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS model_version TEXT NOT NULL DEFAULT 'human-faceres-1024d',
  ADD COLUMN IF NOT EXISTS biometric_engine TEXT NOT NULL DEFAULT 'human-faceres-1024d',
  ADD COLUMN IF NOT EXISTS quality_score DOUBLE PRECISION NOT NULL DEFAULT 0.96,
  ADD COLUMN IF NOT EXISTS avatar_url TEXT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE UNIQUE INDEX IF NOT EXISTS idx_patient_biometrics_patient_id_unique
  ON public.patient_biometrics (patient_id);

CREATE INDEX IF NOT EXISTS idx_patient_biometrics_hn
  ON public.patient_biometrics (hn);

-- 2. Guarantee ALL dual-write biometric & profile columns on public.patients
ALTER TABLE IF EXISTS public.patients
  ADD COLUMN IF NOT EXISTS master_embedding JSONB,
  ADD COLUMN IF NOT EXISTS angle_embeddings JSONB,
  ADD COLUMN IF NOT EXISTS face_embedding JSONB,
  ADD COLUMN IF NOT EXISTS biometric_data JSONB,
  ADD COLUMN IF NOT EXISTS biometric_updated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS face_biometric_status TEXT DEFAULT 'PENDING',
  ADD COLUMN IF NOT EXISTS face_frames_count INTEGER DEFAULT 0,
  ADD COLUMN IF NOT EXISTS face_image_url TEXT,
  ADD COLUMN IF NOT EXISTS history JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

-- 3. Backfill missing public.patient_biometrics rows from public.patients.history or top-level vectors
INSERT INTO public.patient_biometrics (
  patient_id,
  hn,
  master_embedding,
  angle_embeddings,
  exemplar_embeddings,
  geometric_ratios,
  embedding_dim,
  frame_count,
  frames_captured,
  model_version,
  biometric_engine,
  quality_score,
  avatar_url,
  updated_at
)
SELECT
  p.id AS patient_id,
  COALESCE(NULLIF(TRIM(p.hn), ''), p.id::text) AS hn,
  COALESCE(
    CASE WHEN jsonb_typeof(p.master_embedding) = 'array' AND jsonb_array_length(p.master_embedding) >= 128 THEN p.master_embedding END,
    CASE WHEN jsonb_typeof(p.history -> 'masterEmbedding') = 'array' AND jsonb_array_length(p.history -> 'masterEmbedding') >= 128 THEN p.history -> 'masterEmbedding' END,
    CASE WHEN jsonb_typeof(p.biometric_data -> 'master_embedding') = 'array' AND jsonb_array_length(p.biometric_data -> 'master_embedding') >= 128 THEN p.biometric_data -> 'master_embedding' END
  ) AS master_embedding,
  COALESCE(
    CASE WHEN jsonb_typeof(p.angle_embeddings) = 'object' THEN p.angle_embeddings END,
    CASE WHEN jsonb_typeof(p.history -> 'angleEmbeddings') = 'object' THEN p.history -> 'angleEmbeddings' END,
    CASE WHEN jsonb_typeof(p.biometric_data -> 'angle_embeddings') = 'object' THEN p.biometric_data -> 'angle_embeddings' END,
    '{}'::jsonb
  ) AS angle_embeddings,
  COALESCE(
    CASE WHEN jsonb_typeof(p.history -> 'exemplarEmbeddings') = 'array' THEN p.history -> 'exemplarEmbeddings' END,
    CASE WHEN jsonb_typeof(p.biometric_data -> 'exemplar_embeddings') = 'array' THEN p.biometric_data -> 'exemplar_embeddings' END,
    '[]'::jsonb
  ) AS exemplar_embeddings,
  COALESCE(
    CASE WHEN jsonb_typeof(p.history -> 'geometricRatios') = 'object' THEN p.history -> 'geometricRatios' END,
    CASE WHEN jsonb_typeof(p.biometric_data -> 'geometric_ratios') = 'object' THEN p.biometric_data -> 'geometric_ratios' END
  ) AS geometric_ratios,
  jsonb_array_length(
    COALESCE(
      CASE WHEN jsonb_typeof(p.master_embedding) = 'array' AND jsonb_array_length(p.master_embedding) >= 128 THEN p.master_embedding END,
      CASE WHEN jsonb_typeof(p.history -> 'masterEmbedding') = 'array' AND jsonb_array_length(p.history -> 'masterEmbedding') >= 128 THEN p.history -> 'masterEmbedding' END,
      CASE WHEN jsonb_typeof(p.biometric_data -> 'master_embedding') = 'array' AND jsonb_array_length(p.biometric_data -> 'master_embedding') >= 128 THEN p.biometric_data -> 'master_embedding' END
    )
  ) AS embedding_dim,
  GREATEST(COALESCE(p.face_frames_count, 0), 120) AS frame_count,
  GREATEST(COALESCE(p.face_frames_count, 0), 120) AS frames_captured,
  COALESCE(NULLIF(p.history ->> 'biometricEngine', ''), 'human-faceres-1024d') AS model_version,
  COALESCE(NULLIF(p.history ->> 'biometricEngine', ''), 'human-faceres-1024d') AS biometric_engine,
  0.96 AS quality_score,
  COALESCE(NULLIF(p.face_image_url, ''), NULLIF(p.history ->> 'faceImageUrl', '')) AS avatar_url,
  COALESCE(p.biometric_updated_at, p.updated_at, NOW()) AS updated_at
FROM public.patients p
WHERE COALESCE(LOWER(p.registration_status), 'active') IN ('', 'active')
  AND (
    (jsonb_typeof(p.master_embedding) = 'array' AND jsonb_array_length(p.master_embedding) >= 128)
    OR (jsonb_typeof(p.history -> 'masterEmbedding') = 'array' AND jsonb_array_length(p.history -> 'masterEmbedding') >= 128)
    OR (jsonb_typeof(p.biometric_data -> 'master_embedding') = 'array' AND jsonb_array_length(p.biometric_data -> 'master_embedding') >= 128)
  )
ON CONFLICT (patient_id) DO UPDATE SET
  embedding_dim = GREATEST(
    COALESCE(public.patient_biometrics.embedding_dim, 0),
    CASE
      WHEN jsonb_typeof(public.patient_biometrics.master_embedding) = 'array'
      THEN jsonb_array_length(public.patient_biometrics.master_embedding)
      ELSE EXCLUDED.embedding_dim
    END
  ),
  geometric_ratios = COALESCE(public.patient_biometrics.geometric_ratios, EXCLUDED.geometric_ratios),
  exemplar_embeddings = CASE
    WHEN jsonb_typeof(public.patient_biometrics.exemplar_embeddings) = 'array'
      AND jsonb_array_length(public.patient_biometrics.exemplar_embeddings) > 0
    THEN public.patient_biometrics.exemplar_embeddings
    ELSE EXCLUDED.exemplar_embeddings
  END,
  updated_at = NOW();

-- 4. Repair embedding_dim on any pre-existing patient_biometrics rows that had dim = 0
UPDATE public.patient_biometrics
SET
  embedding_dim = jsonb_array_length(master_embedding),
  biometric_engine = CASE
    WHEN jsonb_array_length(master_embedding) >= 768 THEN 'human-faceres-1024d'
    ELSE COALESCE(NULLIF(biometric_engine, ''), 'hybrid-512d')
  END,
  model_version = CASE
    WHEN jsonb_array_length(master_embedding) >= 768 THEN 'human-faceres-1024d'
    ELSE COALESCE(NULLIF(model_version, ''), 'hybrid-512d')
  END
WHERE jsonb_typeof(master_embedding) = 'array'
  AND jsonb_array_length(master_embedding) >= 128
  AND COALESCE(embedding_dim, 0) < 128;

-- 5. Keep public.patients.face_biometric_status synchronized as VERIFIED wherever real vectors exist
UPDATE public.patients p
SET
  face_biometric_status = 'VERIFIED',
  face_frames_count = GREATEST(COALESCE(p.face_frames_count, 0), 120)
WHERE COALESCE(UPPER(p.face_biometric_status), 'PENDING') <> 'VERIFIED'
  AND (
    EXISTS (
      SELECT 1 FROM public.patient_biometrics pb
      WHERE pb.patient_id = p.id
        AND jsonb_typeof(pb.master_embedding) = 'array'
        AND jsonb_array_length(pb.master_embedding) >= 128
    )
    OR (jsonb_typeof(p.history -> 'masterEmbedding') = 'array' AND jsonb_array_length(p.history -> 'masterEmbedding') >= 128)
  );

-- 6. Guarantee Kiosk/Admin RLS policies and table grants
ALTER TABLE public.patients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.patient_biometrics ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS allow_all_patients_kiosk_and_admin ON public.patients;
CREATE POLICY allow_all_patients_kiosk_and_admin
  ON public.patients
  FOR ALL
  TO anon, authenticated, service_role
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS allow_all_biometrics_kiosk_and_admin ON public.patient_biometrics;
CREATE POLICY allow_all_biometrics_kiosk_and_admin
  ON public.patient_biometrics
  FOR ALL
  TO anon, authenticated, service_role
  USING (true)
  WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.patients TO anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.patient_biometrics TO anon, authenticated, service_role;

-- 7. Immediately refresh PostgREST schema cache
NOTIFY pgrst, 'reload schema';
-- <<< END supabase/migrations/013_permanent_biometric_post_deploy_sync.sql <<<

-- >>> BEGIN supabase/migrations/009_backfill_patient_biometrics_and_profile_from_history.sql <<<
ALTER TABLE IF EXISTS public.patients
  ADD COLUMN IF NOT EXISTS face_biometric_status TEXT DEFAULT 'PENDING',
  ADD COLUMN IF NOT EXISTS face_frames_count INTEGER DEFAULT 0,
  ADD COLUMN IF NOT EXISTS face_image_url TEXT,
  ADD COLUMN IF NOT EXISTS master_embedding JSONB,
  ADD COLUMN IF NOT EXISTS angle_embeddings JSONB,
  ADD COLUMN IF NOT EXISTS face_embedding JSONB,
  ADD COLUMN IF NOT EXISTS biometric_data JSONB,
  ADD COLUMN IF NOT EXISTS biometric_updated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS gender TEXT,
  ADD COLUMN IF NOT EXISTS care_group TEXT,
  ADD COLUMN IF NOT EXISTS affected_side TEXT,
  ADD COLUMN IF NOT EXISTS motor_assessment_score NUMERIC,
  ADD COLUMN IF NOT EXISTS adl_dressing_score NUMERIC;

WITH parsed AS (
  SELECT
    p.id,
    (
      jsonb_typeof(p.history -> 'masterEmbedding') = 'array'
      AND jsonb_array_length(p.history -> 'masterEmbedding') > 0
    ) AS has_hist_master,
    (
      jsonb_typeof(p.history -> 'angleEmbeddings') = 'object'
      AND (p.history -> 'angleEmbeddings') <> '{}'::jsonb
    ) AS has_hist_angles,
    (
      CASE
        WHEN (p.history ->> 'faceFramesCount') ~ '^\d+$'
          THEN (p.history ->> 'faceFramesCount')::int
        ELSE 0
      END
    ) AS hist_frames,
    UPPER(BTRIM(COALESCE(p.history ->> 'faceBiometricStatus', ''))) AS hist_status,
    NULLIF(BTRIM(COALESCE(p.history ->> 'faceImageUrl', '')), '') AS hist_face_image_url,
    NULLIF(BTRIM(COALESCE(p.history ->> 'gender', '')), '') AS hist_gender,
    CASE
      WHEN UPPER(BTRIM(COALESCE(p.history ->> 'careGroup', '')))
        IN ('MOBILITY_RECOVERY', 'CLOSE_CARE', 'ELDERLY_GENERAL', 'ORTHOPEDIC', 'NEURO')
      THEN UPPER(BTRIM(p.history ->> 'careGroup'))
      ELSE NULL
    END AS hist_care_group,
    CASE
      WHEN UPPER(BTRIM(COALESCE(p.history ->> 'affectedSide', '')))
        IN ('LEFT', 'RIGHT', 'BOTH', 'NONE')
      THEN UPPER(BTRIM(p.history ->> 'affectedSide'))
      ELSE NULL
    END AS hist_affected_side,
    CASE
      WHEN (p.history ->> 'motorAssessmentScore') ~ '^\d+(\.\d+)?$'
        AND (p.history ->> 'motorAssessmentScore')::numeric BETWEEN 0 AND 6
      THEN (p.history ->> 'motorAssessmentScore')::numeric
      ELSE NULL
    END AS hist_motor_score,
    CASE
      WHEN (p.history ->> 'adlDressingScore') ~ '^\d+(\.\d+)?$'
        AND (p.history ->> 'adlDressingScore')::numeric BETWEEN 0 AND 5
      THEN (p.history ->> 'adlDressingScore')::numeric
      ELSE NULL
    END AS hist_adl_score,
    COALESCE(
      NULLIF(BTRIM(COALESCE(p.history ->> 'biometricEngine', '')), ''),
      CASE
        WHEN jsonb_typeof(p.history -> 'masterEmbedding') = 'array'
          AND jsonb_array_length(p.history -> 'masterEmbedding') >= 768
          THEN 'human-faceres-1024d'
        WHEN jsonb_typeof(p.history -> 'masterEmbedding') = 'array'
          AND jsonb_array_length(p.history -> 'masterEmbedding') > 0
          THEN 'hybrid-512d'
        ELSE NULL
      END
    ) AS hist_engine
  FROM public.patients p
  WHERE p.history IS NOT NULL
    AND jsonb_typeof(p.history) = 'object'
)
UPDATE public.patients p
SET
  face_biometric_status = CASE
    WHEN parsed.hist_status = 'VERIFIED'
      OR (parsed.hist_frames > 0 AND parsed.has_hist_master)
      OR parsed.has_hist_master
      THEN 'VERIFIED'
    ELSE p.face_biometric_status
  END,
  face_frames_count = COALESCE(
    NULLIF(p.face_frames_count, 0),
    NULLIF(parsed.hist_frames, 0),
    CASE WHEN parsed.has_hist_master OR parsed.hist_status = 'VERIFIED' THEN 120 ELSE 0 END,
    0
  ),
  face_image_url = COALESCE(
    NULLIF(BTRIM(COALESCE(p.face_image_url, '')), ''),
    parsed.hist_face_image_url
  ),
  master_embedding = CASE
    WHEN (p.master_embedding IS NULL OR p.master_embedding IN ('[]'::jsonb, 'null'::jsonb))
      AND parsed.has_hist_master
      THEN p.history -> 'masterEmbedding'
    ELSE p.master_embedding
  END,
  angle_embeddings = CASE
    WHEN (p.angle_embeddings IS NULL OR p.angle_embeddings IN ('{}'::jsonb, 'null'::jsonb))
      AND parsed.has_hist_angles
      THEN p.history -> 'angleEmbeddings'
    ELSE p.angle_embeddings
  END,
  biometric_data = CASE
    WHEN (p.biometric_data IS NULL OR p.biometric_data IN ('{}'::jsonb, 'null'::jsonb))
      AND (parsed.has_hist_master OR parsed.has_hist_angles)
      THEN jsonb_strip_nulls(
        jsonb_build_object(
          'engine', parsed.hist_engine,
          'dimension', CASE
            WHEN parsed.has_hist_master THEN jsonb_array_length(p.history -> 'masterEmbedding')
            ELSE NULL
          END,
          'master_embedding', CASE
            WHEN parsed.has_hist_master THEN p.history -> 'masterEmbedding'
            ELSE NULL
          END,
          'angle_embeddings', CASE
            WHEN parsed.has_hist_angles THEN p.history -> 'angleEmbeddings'
            ELSE NULL
          END,
          'exemplar_embeddings', CASE
            WHEN jsonb_typeof(p.history -> 'exemplarEmbeddings') = 'array'
              THEN p.history -> 'exemplarEmbeddings'
            ELSE '[]'::jsonb
          END,
          'geometric_ratios', CASE
            WHEN jsonb_typeof(p.history -> 'geometricRatios') = 'object'
              THEN p.history -> 'geometricRatios'
            ELSE NULL
          END,
          'frames_captured', COALESCE(
            NULLIF(p.face_frames_count, 0),
            NULLIF(parsed.hist_frames, 0),
            120
          ),
          'updated_at', COALESCE(p.biometric_updated_at, p.updated_at, now())
        )
      )
    ELSE p.biometric_data
  END,
  face_embedding = CASE
    WHEN (p.face_embedding IS NULL OR p.face_embedding IN ('{}'::jsonb, 'null'::jsonb))
      AND (parsed.has_hist_master OR parsed.has_hist_angles)
      THEN jsonb_strip_nulls(
        jsonb_build_object(
          'engine', parsed.hist_engine,
          'dimension', CASE
            WHEN parsed.has_hist_master THEN jsonb_array_length(p.history -> 'masterEmbedding')
            ELSE NULL
          END,
          'master_embedding', CASE
            WHEN parsed.has_hist_master THEN p.history -> 'masterEmbedding'
            ELSE NULL
          END,
          'angle_embeddings', CASE
            WHEN parsed.has_hist_angles THEN p.history -> 'angleEmbeddings'
            ELSE NULL
          END,
          'exemplar_embeddings', CASE
            WHEN jsonb_typeof(p.history -> 'exemplarEmbeddings') = 'array'
              THEN p.history -> 'exemplarEmbeddings'
            ELSE '[]'::jsonb
          END,
          'geometric_ratios', CASE
            WHEN jsonb_typeof(p.history -> 'geometricRatios') = 'object'
              THEN p.history -> 'geometricRatios'
            ELSE NULL
          END
        )
      )
    ELSE p.face_embedding
  END,
  biometric_updated_at = CASE
    WHEN parsed.has_hist_master
      OR parsed.has_hist_angles
      OR parsed.hist_status = 'VERIFIED'
      OR UPPER(COALESCE(p.face_biometric_status, '')) = 'VERIFIED'
      THEN COALESCE(p.biometric_updated_at, p.updated_at, now())
    ELSE p.biometric_updated_at
  END,
  gender = COALESCE(NULLIF(BTRIM(COALESCE(p.gender, '')), ''), parsed.hist_gender),
  care_group = COALESCE(NULLIF(BTRIM(COALESCE(p.care_group, '')), ''), parsed.hist_care_group),
  affected_side = COALESCE(NULLIF(BTRIM(COALESCE(p.affected_side, '')), ''), parsed.hist_affected_side),
  motor_assessment_score = COALESCE(p.motor_assessment_score, parsed.hist_motor_score),
  adl_dressing_score = COALESCE(p.adl_dressing_score, parsed.hist_adl_score),
  updated_at = COALESCE(p.updated_at, now())
FROM parsed
WHERE p.id = parsed.id
  AND (
    (
      UPPER(COALESCE(p.face_biometric_status, '')) <> 'VERIFIED'
      AND (
        parsed.hist_status = 'VERIFIED'
        OR (parsed.hist_frames > 0 AND parsed.has_hist_master)
        OR parsed.has_hist_master
      )
    )
    OR (COALESCE(p.face_frames_count, 0) = 0 AND (parsed.hist_frames > 0 OR parsed.has_hist_master))
    OR (NULLIF(BTRIM(COALESCE(p.face_image_url, '')), '') IS NULL AND parsed.hist_face_image_url IS NOT NULL)
    OR ((p.master_embedding IS NULL OR p.master_embedding IN ('[]'::jsonb, 'null'::jsonb)) AND parsed.has_hist_master)
    OR ((p.angle_embeddings IS NULL OR p.angle_embeddings IN ('{}'::jsonb, 'null'::jsonb)) AND parsed.has_hist_angles)
    OR ((p.biometric_data IS NULL OR p.biometric_data IN ('{}'::jsonb, 'null'::jsonb)) AND (parsed.has_hist_master OR parsed.has_hist_angles))
    OR ((p.face_embedding IS NULL OR p.face_embedding IN ('{}'::jsonb, 'null'::jsonb)) AND (parsed.has_hist_master OR parsed.has_hist_angles))
    OR (p.biometric_updated_at IS NULL AND (parsed.has_hist_master OR parsed.has_hist_angles OR parsed.hist_status = 'VERIFIED'))
    OR (NULLIF(BTRIM(COALESCE(p.gender, '')), '') IS NULL AND parsed.hist_gender IS NOT NULL)
    OR (NULLIF(BTRIM(COALESCE(p.care_group, '')), '') IS NULL AND parsed.hist_care_group IS NOT NULL)
    OR (NULLIF(BTRIM(COALESCE(p.affected_side, '')), '') IS NULL AND parsed.hist_affected_side IS NOT NULL)
    OR (p.motor_assessment_score IS NULL AND parsed.hist_motor_score IS NOT NULL)
    OR (p.adl_dressing_score IS NULL AND parsed.hist_adl_score IS NOT NULL)
  );
-- <<< END supabase/migrations/009_backfill_patient_biometrics_and_profile_from_history.sql <<<

-- >>> BEGIN supabase/migrations/014_pgvector_1024d_multidistance_hnsw.sql <<<
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS public.patient_biometric_vectors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id UUID NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  vector_kind TEXT NOT NULL,
  embedding vector(1024) NOT NULL,
  quality_score DOUBLE PRECISION NOT NULL DEFAULT 0.96,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_patient_biometric_vectors_patient_kind UNIQUE (patient_id, vector_kind)
);

CREATE INDEX IF NOT EXISTS idx_patient_biometric_vectors_patient_id
  ON public.patient_biometric_vectors (patient_id);

CREATE INDEX IF NOT EXISTS idx_patient_biometric_vectors_hnsw_1024
  ON public.patient_biometric_vectors
  USING hnsw (embedding vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);

CREATE OR REPLACE FUNCTION public.jsonb_array_to_vector_1024(arr jsonb)
RETURNS vector(1024)
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_arr float4[];
BEGIN
  IF arr IS NULL OR jsonb_typeof(arr) <> 'array' OR jsonb_array_length(arr) <> 1024 THEN
    RETURN NULL;
  END IF;
  SELECT ARRAY(
    SELECT (elem)::float4
    FROM jsonb_array_elements_text(arr) WITH ORDINALITY AS t(elem, ord)
    ORDER BY ord
  ) INTO v_arr;
  IF v_arr IS NULL OR array_length(v_arr, 1) <> 1024 THEN
    RETURN NULL;
  END IF;
  RETURN v_arr::vector(1024);
EXCEPTION
  WHEN OTHERS THEN
    RETURN NULL;
END;
$$;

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

CREATE OR REPLACE FUNCTION public.trg_fn_sync_patient_biometric_vectors_1024()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.sync_patient_biometric_vectors_1024(
    NEW.patient_id,
    NEW.master_embedding,
    NEW.angle_embeddings,
    NEW.exemplar_embeddings,
    NEW.quality_score
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_patient_biometric_vectors_1024 ON public.patient_biometrics;
CREATE TRIGGER trg_sync_patient_biometric_vectors_1024
  AFTER INSERT OR UPDATE OF master_embedding, angle_embeddings, exemplar_embeddings
  ON public.patient_biometrics
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_sync_patient_biometric_vectors_1024();

CREATE OR REPLACE FUNCTION public.trg_fn_delete_patient_biometric_vectors_1024()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  DELETE FROM public.patient_biometric_vectors
  WHERE patient_id = OLD.patient_id;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_delete_patient_biometric_vectors_1024 ON public.patient_biometrics;
CREATE TRIGGER trg_delete_patient_biometric_vectors_1024
  AFTER DELETE
  ON public.patient_biometrics
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_delete_patient_biometric_vectors_1024();

DO $$
DECLARE
  rec record;
BEGIN
  FOR rec IN
    SELECT
      pb.patient_id,
      pb.master_embedding,
      pb.angle_embeddings,
      pb.exemplar_embeddings,
      pb.quality_score
    FROM public.patient_biometrics pb
    INNER JOIN public.patients p ON p.id = pb.patient_id
    WHERE COALESCE(LOWER(p.registration_status), 'active') IN ('', 'active')
      AND jsonb_typeof(pb.master_embedding) = 'array'
      AND jsonb_array_length(pb.master_embedding) = 1024
  LOOP
    PERFORM public.sync_patient_biometric_vectors_1024(
      rec.patient_id,
      rec.master_embedding,
      rec.angle_embeddings,
      rec.exemplar_embeddings,
      rec.quality_score
    );
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.match_patient_face_1024(
  query_embedding vector(1024),
  match_count int DEFAULT 12,
  excluded_ids uuid[] DEFAULT ARRAY[]::uuid[]
)
RETURNS TABLE (
  patient_id uuid,
  hn text,
  full_name text,
  age integer,
  phone text,
  diagnosis text,
  assigned_pt_id text,
  next_appointment_date text,
  registration_status text,
  face_image_url text,
  biometric_engine text,
  master_embedding jsonb,
  angle_embeddings jsonb,
  exemplar_embeddings jsonb,
  geometric_ratios jsonb,
  frames_captured integer,
  quality_score double precision,
  updated_at timestamptz,
  best_vector_kind text,
  ann_cosine double precision
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_limit int := GREATEST(1, LEAST(COALESCE(match_count, 12), 32));
  v_raw_scan int := LEAST(v_limit * 5, 96);
BEGIN
  PERFORM set_config('hnsw.ef_search', '64', true);

  RETURN QUERY
  WITH hnsw_raw AS (
    SELECT
      pbv.patient_id,
      pbv.vector_kind,
      (pbv.embedding <=> query_embedding)::double precision AS cos_dist
    FROM public.patient_biometric_vectors pbv
    ORDER BY pbv.embedding <=> query_embedding ASC
    LIMIT v_raw_scan
  ),
  ranked_distinct AS (
    SELECT DISTINCT ON (hr.patient_id)
      hr.patient_id,
      hr.vector_kind AS best_vector_kind,
      GREATEST(0.0, LEAST(1.0, 1.0 - hr.cos_dist)) AS ann_cosine,
      hr.cos_dist
    FROM hnsw_raw hr
    ORDER BY hr.patient_id, hr.cos_dist ASC
  )
  SELECT
    p.id AS patient_id,
    COALESCE(p.hn, pb.hn, '')::text AS hn,
    COALESCE(p.full_name, '')::text AS full_name,
    COALESCE(p.age, 0)::integer AS age,
    COALESCE(p.phone, '')::text AS phone,
    COALESCE(p.diagnosis, '')::text AS diagnosis,
    COALESCE(p.assigned_pt_id::text, '')::text AS assigned_pt_id,
    COALESCE(p.next_appointment_date::text, '')::text AS next_appointment_date,
    COALESCE(p.registration_status, 'active')::text AS registration_status,
    COALESCE(p.face_image_url, pb.avatar_url, '')::text AS face_image_url,
    COALESCE(pb.biometric_engine, pb.model_version, 'human-faceres-1024d')::text AS biometric_engine,
    pb.master_embedding,
    pb.angle_embeddings,
    pb.exemplar_embeddings,
    pb.geometric_ratios,
    COALESCE(pb.frames_captured, pb.frame_count, p.face_frames_count, 120)::integer AS frames_captured,
    COALESCE(pb.quality_score, 0.96)::double precision AS quality_score,
    COALESCE(pb.updated_at, p.updated_at, NOW()) AS updated_at,
    rd.best_vector_kind::text AS best_vector_kind,
    rd.ann_cosine
  FROM ranked_distinct rd
  INNER JOIN public.patients p ON p.id = rd.patient_id
  INNER JOIN public.patient_biometrics pb ON pb.patient_id = p.id
  WHERE COALESCE(LOWER(p.registration_status), 'active') IN ('', 'active')
    AND (excluded_ids IS NULL OR NOT (p.id = ANY(excluded_ids)))
  ORDER BY rd.cos_dist ASC
  LIMIT v_limit;
END;
$$;

CREATE OR REPLACE FUNCTION public.count_active_biometric_patients_1024()
RETURNS TABLE (
  total_active_patients bigint,
  compatible_1024_count bigint,
  hnsw_vector_rows bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    (
      SELECT COUNT(*)
      FROM public.patients p
      WHERE COALESCE(LOWER(p.registration_status), 'active') IN ('', 'active')
    )::bigint AS total_active_patients,
    (
      SELECT COUNT(DISTINCT pbv.patient_id)
      FROM public.patient_biometric_vectors pbv
      INNER JOIN public.patients p ON p.id = pbv.patient_id
      WHERE COALESCE(LOWER(p.registration_status), 'active') IN ('', 'active')
    )::bigint AS compatible_1024_count,
    (
      SELECT COUNT(*)
      FROM public.patient_biometric_vectors
    )::bigint AS hnsw_vector_rows;
$$;

ALTER TABLE public.patient_biometric_vectors ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS allow_all_patient_biometric_vectors_kiosk_and_admin ON public.patient_biometric_vectors;
CREATE POLICY allow_all_patient_biometric_vectors_kiosk_and_admin
  ON public.patient_biometric_vectors
  FOR ALL
  TO anon, authenticated, service_role
  USING (true)
  WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.patient_biometric_vectors TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.match_patient_face_1024(vector(1024), int, uuid[]) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.count_active_biometric_patients_1024() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sync_patient_biometric_vectors_1024(uuid, jsonb, jsonb, jsonb, double precision) TO anon, authenticated, service_role;
-- <<< END supabase/migrations/014_pgvector_1024d_multidistance_hnsw.sql <<<

-- Ensure full grants across all public tables for anon, authenticated, service_role
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated, service_role;
NOTIFY pgrst, 'reload schema';
