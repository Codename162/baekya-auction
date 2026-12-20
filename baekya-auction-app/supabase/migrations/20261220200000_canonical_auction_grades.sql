-- One database-owned definition for supported auction grades and defaults.
CREATE TABLE IF NOT EXISTS public.auction_grade_definitions (
  grade text PRIMARY KEY,
  display_order smallint NOT NULL UNIQUE,
  default_start_price integer NOT NULL CHECK (default_start_price BETWEEN 1 AND 100),
  team_balance_default_score integer NOT NULL CHECK (team_balance_default_score BETWEEN 0 AND 100),
  is_active boolean NOT NULL DEFAULT true
);

INSERT INTO public.auction_grade_definitions
  (grade, display_order, default_start_price, team_balance_default_score, is_active)
VALUES
  ('GOD', 1, 10, 100, true),
  ('S',   2,  8, 100, true),
  ('A',   3,  6,  80, true),
  ('B',   4,  4,  60, true),
  ('C',   5,  3,  40, true),
  ('D',   6,  1,  20, true)
ON CONFLICT (grade) DO UPDATE
SET display_order = EXCLUDED.display_order,
    default_start_price = EXCLUDED.default_start_price,
    team_balance_default_score = EXCLUDED.team_balance_default_score,
    is_active = EXCLUDED.is_active;

ALTER TABLE public.auction_grade_definitions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.auction_grade_definitions FROM anon, authenticated;
GRANT SELECT ON public.auction_grade_definitions TO authenticated;
CREATE POLICY "active auction grades readable by authenticated"
ON public.auction_grade_definitions
FOR SELECT TO authenticated
USING (is_active);

CREATE OR REPLACE FUNCTION public.auction_grade_keys()
RETURNS text[]
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT ARRAY['GOD','S','A','B','C','D']::text[];
$function$;

CREATE OR REPLACE FUNCTION public.is_supported_auction_grade(p_grade text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
STRICT
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT p_grade = ANY (public.auction_grade_keys());
$function$;

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_grade_check;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_grade_check
  CHECK (public.is_supported_auction_grade(grade));

ALTER TABLE public.players
  DROP CONSTRAINT IF EXISTS players_grade_check;
ALTER TABLE public.players
  ADD CONSTRAINT players_grade_check
  CHECK (public.is_supported_auction_grade(grade));

CREATE OR REPLACE FUNCTION public.auction_grade_start_price(p_grade_prices jsonb, p_grade text)
RETURNS integer
LANGUAGE sql
STABLE
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE
    WHEN (p_grade_prices ->> p_grade) IS NULL THEN d.default_start_price
    WHEN (p_grade_prices ->> p_grade) ~ '^[0-9]{1,3}$' THEN (p_grade_prices ->> p_grade)::integer
    ELSE NULL
  END
  FROM public.auction_grade_definitions d
  WHERE d.grade = p_grade AND d.is_active;
$function$;

CREATE OR REPLACE FUNCTION public.update_auction_balance_settings(p_room_id uuid, p_team_budgets jsonb, p_grade_prices jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  r public.rooms%rowtype; t public.teams%rowtype; item jsonb; new_budget integer;
  old_budgets jsonb := '{}'::jsonb; new_budgets jsonb := '{}'::jsonb; old_prices jsonb;
  g text; v integer; spent integer; v_team_count integer;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_room_admin(p_room_id) THEN
    RAISE EXCEPTION '관리자 권한이 필요합니다.';
  END IF;
  SELECT * INTO r FROM public.rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '경매 방을 찾을 수 없습니다.'; END IF;
  IF r.room_type <> 'auction' THEN
    RAISE EXCEPTION '경매 설정은 선수 경매방에서만 변경할 수 있습니다.';
  END IF;
  IF r.status <> 'setup' THEN
    RAISE EXCEPTION '경매 시작 후에는 예산/시작가 설정을 변경할 수 없습니다. 기록 보호를 위해 경매 시작 전에 변경해 주세요.';
  END IF;
  SELECT count(*) INTO v_team_count FROM public.teams WHERE room_id = p_room_id;
  IF v_team_count < 2 OR jsonb_typeof(p_team_budgets) <> 'array'
     OR jsonb_array_length(p_team_budgets) <> v_team_count THEN
    RAISE EXCEPTION '현재 방의 모든 팀 예산을 입력해 주세요.';
  END IF;
  IF jsonb_typeof(p_grade_prices) <> 'object' THEN
    RAISE EXCEPTION '등급별 시작가 형식이 올바르지 않습니다.';
  END IF;

  FOREACH g IN ARRAY public.auction_grade_keys() LOOP
    IF NOT (p_grade_prices ? g) THEN RAISE EXCEPTION '%급 시작가가 없습니다.', g; END IF;
    BEGIN v := (p_grade_prices->>g)::integer;
    EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION '%급 시작가는 정수여야 합니다.', g; END;
    IF v < 1 OR v > 100 THEN RAISE EXCEPTION '%급 시작가는 1~100P로 설정해 주세요.', g; END IF;
  END LOOP;

  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_grade_prices) AS k
    WHERE NOT public.is_supported_auction_grade(k)
  ) THEN
    RAISE EXCEPTION 'GOD/S/A/B/C/D 등급만 설정할 수 있습니다.';
  END IF;

  FOR item IN SELECT value FROM jsonb_array_elements(p_team_budgets) LOOP
    IF NOT (item ? 'team_id') OR NOT (item ? 'budget') THEN
      RAISE EXCEPTION '팀 예산 항목이 올바르지 않습니다.';
    END IF;
    BEGIN new_budget := (item->>'budget')::integer;
    EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION '팀 예산은 정수여야 합니다.'; END;
    IF new_budget < 0 OR new_budget > 500 THEN
      RAISE EXCEPTION '팀 예산은 0~500P 범위로 설정해 주세요.';
    END IF;
    BEGIN
      SELECT * INTO t FROM public.teams
      WHERE id = (item->>'team_id')::uuid AND room_id = p_room_id FOR UPDATE;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION '팀 ID 형식이 올바르지 않습니다.';
    END;
    IF NOT FOUND THEN RAISE EXCEPTION '해당 경매 방의 팀이 아닙니다.'; END IF;
    SELECT coalesce(sum(sold_price), 0) INTO spent
    FROM public.players
    WHERE room_id = p_room_id AND team_id = t.id AND status = 'sold' AND NOT is_captain;
    IF new_budget < spent THEN
      RAISE EXCEPTION '% 예산은 이미 사용한 %P보다 적을 수 없습니다.', t.name, spent;
    END IF;
    old_budgets := old_budgets || jsonb_build_object(t.id::text, t.budget);
    new_budgets := new_budgets || jsonb_build_object(t.id::text, new_budget);
  END LOOP;

  IF (SELECT count(*) FROM jsonb_object_keys(new_budgets)) <> v_team_count THEN
    RAISE EXCEPTION '각 팀 예산은 중복 없이 한 번씩 입력해야 합니다.';
  END IF;

  old_prices := r.grade_prices;
  FOR item IN SELECT value FROM jsonb_array_elements(p_team_budgets) LOOP
    UPDATE public.teams SET budget = (item->>'budget')::integer
    WHERE id = (item->>'team_id')::uuid AND room_id = p_room_id;
  END LOOP;
  UPDATE public.rooms SET grade_prices = p_grade_prices WHERE id = p_room_id;

  IF old_budgets <> new_budgets THEN
    INSERT INTO public.auction_settings_history(room_id, changed_by, setting_type, before_value, after_value)
    VALUES (p_room_id, auth.uid(), 'team_budget', old_budgets, new_budgets);
  END IF;
  IF old_prices IS DISTINCT FROM p_grade_prices THEN
    INSERT INTO public.auction_settings_history(room_id, changed_by, setting_type, before_value, after_value)
    VALUES (p_room_id, auth.uid(), 'grade_prices', old_prices, p_grade_prices);
  END IF;
  RETURN '팀별 예산과 등급별 시작가 설정을 저장했습니다.';
END;
$function$;
