CREATE TABLE IF NOT EXISTS public.dental_screenings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id text NOT NULL,
  screen_date date NOT NULL DEFAULT current_date,
  dental_care_type_id integer NOT NULL DEFAULT 5,
  service_place_type_id integer NOT NULL DEFAULT 1,
  school_type_id integer,
  school_class_type_id integer,
  dentition_mode text NOT NULL DEFAULT 'permanent' CHECK (dentition_mode IN ('deciduous', 'mixed', 'permanent')),
  teeth_map jsonb NOT NULL DEFAULT '{}'::jsonb,
  gum_sextants jsonb NOT NULL DEFAULT '{"1":0,"2":0,"3":0,"4":0,"5":0,"6":0}'::jsonb,
  summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  dtmain_codes jsonb NOT NULL DEFAULT '[]'::jsonb,
  icd10_codes text[] NOT NULL DEFAULT '{}'::text[],
  pp_special_codes text[] NOT NULL DEFAULT '{}'::text[],
  care_text text,
  treatment_plan text,
  overall_status text NOT NULL DEFAULT 'ปกติ',
  hosxp_sync_status text NOT NULL DEFAULT 'draft' CHECK (hosxp_sync_status IN ('draft', 'approved', 'synced', 'failed')),
  hosxp_vn text,
  hosxp_synced_at timestamptz,
  hosxp_error text,
  recorded_by text,
  recorded_role text,
  approved_by text,
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (person_id, screen_date)
);

CREATE INDEX IF NOT EXISTS dental_screenings_date_idx
  ON public.dental_screenings (screen_date DESC);

CREATE INDEX IF NOT EXISTS dental_screenings_sync_idx
  ON public.dental_screenings (hosxp_sync_status, screen_date DESC);

CREATE INDEX IF NOT EXISTS dental_screenings_person_idx
  ON public.dental_screenings (person_id, screen_date DESC);

ALTER TABLE public.dental_screenings ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.dental_screenings FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.dental_screenings TO service_role;

NOTIFY pgrst, 'reload schema';
