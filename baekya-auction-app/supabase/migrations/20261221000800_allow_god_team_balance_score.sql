-- Preserve the existing GOD TeamBalance default (120) by expanding the
-- skill_score constraint to the UI/RPC's supported 0..150 range.
-- Existing stored values are retained; the old constraint is replaced safely.

ALTER TABLE public.players
  DROP CONSTRAINT IF EXISTS players_skill_score_check;

ALTER TABLE public.players
  ADD CONSTRAINT players_skill_score_check
  CHECK (skill_score >= 0 AND skill_score <= 150);
