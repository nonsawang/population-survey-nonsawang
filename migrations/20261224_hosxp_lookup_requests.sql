CREATE TABLE IF NOT EXISTS public.hosxp_lookup_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  query_cid text NOT NULL CHECK (query_cid ~ '^[0-9]{13}$'),
  actor_id uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  actor_username text NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'processing', 'found', 'not_found', 'failed', 'expired')),
  claimed_by uuid,
  claimed_at timestamptz,
  result_data jsonb,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '120 seconds'),
  finished_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_hosxp_lookup_pending
  ON public.hosxp_lookup_requests (state, created_at)
  WHERE state = 'pending';

ALTER TABLE public.hosxp_lookup_requests ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.hosxp_lookup_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.hosxp_lookup_requests TO service_role;

CREATE OR REPLACE FUNCTION public.hosxp_lookup_claim(p_owner uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  r public.hosxp_lookup_requests%ROWTYPE;
BEGIN
  UPDATE public.hosxp_lookup_requests
     SET state = 'expired',
         result_data = NULL,
         claimed_by = NULL,
         claimed_at = NULL
   WHERE expires_at < now()
     AND state IN ('pending', 'processing', 'found');

  UPDATE public.hosxp_lookup_requests
     SET state = 'pending',
         claimed_by = NULL,
         claimed_at = NULL
   WHERE state = 'processing'
     AND claimed_at < (now() - interval '20 seconds')
     AND expires_at >= now();

  SELECT *
    INTO r
    FROM public.hosxp_lookup_requests
   WHERE state = 'pending'
     AND expires_at >= now()
   ORDER BY created_at ASC
   LIMIT 1
   FOR UPDATE SKIP LOCKED;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  UPDATE public.hosxp_lookup_requests
     SET state = 'processing',
         claimed_by = p_owner,
         claimed_at = now()
   WHERE id = r.id;

  RETURN jsonb_build_object(
    'id', r.id,
    'query_cid', r.query_cid
  );
END
$$;

CREATE OR REPLACE FUNCTION public.hosxp_lookup_finish(
  p_id uuid,
  p_owner uuid,
  p_state text,
  p_result jsonb,
  p_error text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF p_state NOT IN ('found', 'not_found', 'failed') THEN
    RAISE EXCEPTION 'INVALID_LOOKUP_STATE';
  END IF;

  UPDATE public.hosxp_lookup_requests
     SET state = p_state,
         result_data = CASE WHEN p_state = 'found' THEN p_result ELSE NULL END,
         error = CASE WHEN p_state = 'failed' THEN left(coalesce(p_error, 'ค้นหาไม่สำเร็จ'), 300) ELSE NULL END,
         finished_at = now(),
         expires_at = now() + interval '180 seconds'
   WHERE id = p_id
     AND claimed_by = p_owner
     AND state = 'processing';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'LOOKUP_STATE_CHANGED';
  END IF;
END
$$;

REVOKE ALL ON FUNCTION public.hosxp_lookup_claim(uuid), public.hosxp_lookup_finish(uuid, uuid, text, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hosxp_lookup_claim(uuid), public.hosxp_lookup_finish(uuid, uuid, text, jsonb, text) TO service_role;

NOTIFY pgrst, 'reload schema';
