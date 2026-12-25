-- Rollback: remove BO3 result enforcement.
drop trigger if exists trg_lol_destruction_bo3_score
  on public.lol_destruction_matches;

drop function if exists public.enforce_lol_destruction_bo3_score();
