-- Enforce best-of-three (first to two set wins) scores for destruction series.
-- Existing migrations and tournament rows are left untouched.
create or replace function public.enforce_lol_destruction_bo3_score()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  v_score_a integer;
  v_score_b integer;
begin
  if new.result_status in ('pending', 'confirmed') then
    v_score_a := coalesce(new.reported_score_a, new.score_a);
    v_score_b := coalesce(new.reported_score_b, new.score_b);

    if not (
      (v_score_a = 2 and v_score_b in (0, 1))
      or
      (v_score_b = 2 and v_score_a in (0, 1))
    ) then
      raise exception using
        errcode = '23514',
        message = 'invalid_best_of_three_score';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_lol_destruction_bo3_score
  on public.lol_destruction_matches;

create trigger trg_lol_destruction_bo3_score
before insert or update on public.lol_destruction_matches
for each row
execute function public.enforce_lol_destruction_bo3_score();
