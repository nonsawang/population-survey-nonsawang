BEGIN;

CREATE TABLE IF NOT EXISTS public.remote_card_stations (
  id text PRIMARY KEY CHECK (id ~ '^[a-zA-Z0-9_-]{1,64}$'),
  label text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  reader_name text,
  reader_ready boolean NOT NULL DEFAULT false,
  last_seen timestamptz NOT NULL DEFAULT now(),
  latest_seq bigint NOT NULL DEFAULT 0,
  latest_card jsonb,
  latest_card_at timestamptz,
  latest_card_expires_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.remote_card_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  station_id text NOT NULL REFERENCES public.remote_card_stations(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES public.app_users(id),
  actor_username text,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'reading', 'ready', 'failed', 'consumed')),
  owner uuid,
  card_data jsonb,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '90 seconds')
);

CREATE INDEX IF NOT EXISTS remote_card_requests_pending_idx
  ON public.remote_card_requests (station_id, created_at)
  WHERE state = 'pending';

CREATE INDEX IF NOT EXISTS remote_card_requests_expires_idx
  ON public.remote_card_requests (expires_at);

ALTER TABLE public.remote_card_stations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.remote_card_requests ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.remote_card_stations, public.remote_card_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.remote_card_stations, public.remote_card_requests TO service_role;

CREATE OR REPLACE FUNCTION public.remote_card_station_heartbeat(
  p_station_id text,
  p_label text,
  p_reader_name text,
  p_reader_ready boolean
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF p_station_id IS NULL OR p_station_id !~ '^[a-zA-Z0-9_-]{1,64}$' THEN
    RAISE EXCEPTION 'INVALID_STATION_ID';
  END IF;

  INSERT INTO public.remote_card_stations (id, label, enabled, reader_name, reader_ready, last_seen)
  VALUES (
    p_station_id,
    COALESCE(NULLIF(btrim(p_label), ''), p_station_id),
    true,
    NULLIF(btrim(COALESCE(p_reader_name, '')), ''),
    COALESCE(p_reader_ready, false),
    now()
  )
  ON CONFLICT (id) DO UPDATE SET
    label = COALESCE(NULLIF(btrim(EXCLUDED.label), ''), public.remote_card_stations.label),
    reader_name = EXCLUDED.reader_name,
    reader_ready = EXCLUDED.reader_ready,
    last_seen = now(),
    latest_card = CASE
      WHEN public.remote_card_stations.latest_card_expires_at IS NOT NULL
        AND public.remote_card_stations.latest_card_expires_at <= now()
      THEN NULL
      ELSE public.remote_card_stations.latest_card
    END,
    latest_card_expires_at = CASE
      WHEN public.remote_card_stations.latest_card_expires_at IS NOT NULL
        AND public.remote_card_stations.latest_card_expires_at <= now()
      THEN NULL
      ELSE public.remote_card_stations.latest_card_expires_at
    END;

  UPDATE public.remote_card_requests
  SET
    state = 'failed',
    card_data = NULL,
    error_message = COALESCE(error_message, 'ผลอ่านบัตรหมดอายุแล้ว'),
    completed_at = COALESCE(completed_at, now())
  WHERE state IN ('pending', 'reading', 'ready')
    AND expires_at <= now();

  DELETE FROM public.remote_card_requests
  WHERE expires_at <= now() - interval '10 minutes';
END $$;

CREATE OR REPLACE FUNCTION public.remote_card_claim(
  p_station_id text,
  p_owner uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  r public.remote_card_requests;
BEGIN
  IF p_owner IS NULL THEN
    RAISE EXCEPTION 'OWNER_REQUIRED';
  END IF;
  IF p_station_id IS NULL OR p_station_id !~ '^[a-zA-Z0-9_-]{1,64}$' THEN
    RAISE EXCEPTION 'INVALID_STATION_ID';
  END IF;

  UPDATE public.remote_card_requests
  SET
    state = 'failed',
    card_data = NULL,
    error_message = COALESCE(error_message, 'คำขออ่านบัตรหมดเวลา กรุณากดลองใหม่อีกครั้ง'),
    completed_at = COALESCE(completed_at, now())
  WHERE station_id = p_station_id
    AND state IN ('pending', 'reading', 'ready')
    AND expires_at <= now();

  UPDATE public.remote_card_requests
  SET state = 'reading', owner = p_owner
  WHERE id = (
    SELECT id
    FROM public.remote_card_requests
    WHERE station_id = p_station_id
      AND state = 'pending'
      AND expires_at > now()
    ORDER BY created_at ASC
    FOR UPDATE SKIP LOCKED
    LIMIT 1
  )
  RETURNING * INTO r;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object('id', r.id, 'station_id', r.station_id);
END $$;

CREATE OR REPLACE FUNCTION public.remote_card_finish(
  p_id uuid,
  p_owner uuid,
  p_card_data jsonb,
  p_error text,
  p_ttl_seconds integer DEFAULT 90
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  r public.remote_card_requests;
  v_ttl integer := LEAST(120, GREATEST(60, COALESCE(p_ttl_seconds, 90)));
BEGIN
  SELECT * INTO r
  FROM public.remote_card_requests
  WHERE id = p_id
  FOR UPDATE;

  IF NOT FOUND OR r.owner IS DISTINCT FROM p_owner OR r.state <> 'reading' THEN
    RAISE EXCEPTION 'REQUEST_STATE_CHANGED';
  END IF;

  IF p_card_data IS NOT NULL
     AND jsonb_typeof(p_card_data) = 'object'
     AND COALESCE(p_card_data->>'cid', '') ~ '^[0-9]{13}$'
     AND (p_error IS NULL OR btrim(p_error) = '') THEN
    UPDATE public.remote_card_requests
    SET
      state = 'ready',
      card_data = p_card_data,
      error_message = NULL,
      completed_at = now(),
      expires_at = now() + make_interval(secs => v_ttl)
    WHERE id = p_id;
  ELSE
    UPDATE public.remote_card_requests
    SET
      state = 'failed',
      card_data = NULL,
      error_message = COALESCE(NULLIF(btrim(p_error), ''), 'อ่านบัตรไม่สำเร็จ กรุณาตรวจบัตรและลองใหม่'),
      completed_at = now(),
      expires_at = now() + interval '60 seconds'
    WHERE id = p_id;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.remote_card_push_latest(
  p_station_id text,
  p_label text,
  p_reader_name text,
  p_card_data jsonb,
  p_ttl_seconds integer DEFAULT 90
) RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_ttl integer := LEAST(120, GREATEST(60, COALESCE(p_ttl_seconds, 90)));
  v_seq bigint;
BEGIN
  IF p_station_id IS NULL OR p_station_id !~ '^[a-zA-Z0-9_-]{1,64}$' THEN
    RAISE EXCEPTION 'INVALID_STATION_ID';
  END IF;

  IF p_card_data IS NULL THEN
    INSERT INTO public.remote_card_stations (
      id, label, enabled, reader_name, reader_ready, last_seen,
      latest_card, latest_card_at, latest_card_expires_at
    )
    VALUES (
      p_station_id,
      COALESCE(NULLIF(btrim(p_label), ''), p_station_id),
      true,
      NULLIF(btrim(COALESCE(p_reader_name, '')), ''),
      true,
      now(),
      NULL, NULL, NULL
    )
    ON CONFLICT (id) DO UPDATE SET
      label = COALESCE(NULLIF(btrim(EXCLUDED.label), ''), public.remote_card_stations.label),
      reader_name = EXCLUDED.reader_name,
      last_seen = now(),
      latest_card = NULL,
      latest_card_expires_at = NULL
    RETURNING latest_seq INTO v_seq;
    RETURN v_seq;
  END IF;

  IF jsonb_typeof(p_card_data) <> 'object' OR COALESCE(p_card_data->>'cid', '') !~ '^[0-9]{13}$' THEN
    RAISE EXCEPTION 'INVALID_CARD_DATA';
  END IF;

  INSERT INTO public.remote_card_stations (
    id, label, enabled, reader_name, reader_ready, last_seen,
    latest_seq, latest_card, latest_card_at, latest_card_expires_at
  )
  VALUES (
    p_station_id,
    COALESCE(NULLIF(btrim(p_label), ''), p_station_id),
    true,
    NULLIF(btrim(COALESCE(p_reader_name, '')), ''),
    true,
    now(),
    1,
    p_card_data,
    now(),
    now() + make_interval(secs => v_ttl)
  )
  ON CONFLICT (id) DO UPDATE SET
    label = COALESCE(NULLIF(btrim(EXCLUDED.label), ''), public.remote_card_stations.label),
    reader_name = EXCLUDED.reader_name,
    reader_ready = true,
    last_seen = now(),
    latest_seq = public.remote_card_stations.latest_seq + 1,
    latest_card = p_card_data,
    latest_card_at = now(),
    latest_card_expires_at = now() + make_interval(secs => v_ttl)
  RETURNING latest_seq INTO v_seq;

  RETURN v_seq;
END $$;

REVOKE ALL ON FUNCTION
  public.remote_card_station_heartbeat(text, text, text, boolean),
  public.remote_card_claim(text, uuid),
  public.remote_card_finish(uuid, uuid, jsonb, text, integer),
  public.remote_card_push_latest(text, text, text, jsonb, integer)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  public.remote_card_station_heartbeat(text, text, text, boolean),
  public.remote_card_claim(text, uuid),
  public.remote_card_finish(uuid, uuid, jsonb, text, integer),
  public.remote_card_push_latest(text, text, text, jsonb, integer)
TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
