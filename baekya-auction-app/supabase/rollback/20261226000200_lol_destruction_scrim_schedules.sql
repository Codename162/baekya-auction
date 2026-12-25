-- Rollback the additive scrim schedule feature.
do $$
begin
  if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'lol_destruction_scrims') then
    alter publication supabase_realtime drop table public.lol_destruction_scrims;
  end if;
end;
$$;

drop table if exists public.lol_destruction_scrims;
drop function if exists public.validate_lol_destruction_scrim_teams();
