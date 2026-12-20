-- Shared database-backed rate limits for manual Discord notification APIs.
CREATE TABLE IF NOT EXISTS public.discord_api_rate_limits (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint text NOT NULL CHECK (endpoint IN ('discord-notify', 'discord-team-results')),
  window_started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  request_count integer NOT NULL DEFAULT 0 CHECK (request_count >= 0),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, endpoint)
);

ALTER TABLE public.discord_api_rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.discord_api_rate_limits FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.consume_discord_api_rate_limit(p_endpoint text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_limit integer;
  v_count integer;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION '로그인이 필요합니다.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = v_user_id AND role = 'admin'
  ) THEN
    RAISE EXCEPTION '관리자 권한이 필요합니다.';
  END IF;

  v_limit := CASE p_endpoint
    WHEN 'discord-notify' THEN 5
    WHEN 'discord-team-results' THEN 3
    ELSE NULL
  END;
  IF v_limit IS NULL THEN
    RAISE EXCEPTION '허용되지 않은 알림 API입니다.';
  END IF;

  INSERT INTO public.discord_api_rate_limits AS current_limit (
    user_id, endpoint, window_started_at, request_count, updated_at
  )
  VALUES (v_user_id, p_endpoint, clock_timestamp(), 1, clock_timestamp())
  ON CONFLICT (user_id, endpoint) DO UPDATE
  SET window_started_at = CASE
        WHEN current_limit.window_started_at <= clock_timestamp() - interval '1 minute'
          THEN clock_timestamp()
        ELSE current_limit.window_started_at
      END,
      request_count = CASE
        WHEN current_limit.window_started_at <= clock_timestamp() - interval '1 minute'
          THEN 1
        ELSE current_limit.request_count + 1
      END,
      updated_at = clock_timestamp()
  RETURNING request_count INTO v_count;

  RETURN v_count <= v_limit;
END;
$function$;

REVOKE ALL ON FUNCTION public.consume_discord_api_rate_limit(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.consume_discord_api_rate_limit(text) TO authenticated;
