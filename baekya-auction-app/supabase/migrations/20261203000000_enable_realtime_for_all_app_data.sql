do $$
declare
  table_name text;
  realtime_tables text[] := array[
    'rooms','teams','players','bids','auction_history','profiles',
    'community_announcements','event_announcements','tournament_results',
    'tournament_matches','spectator_events','spectator_predictions',
    'spectator_point_awards','room_access_requests','room_backups',
    'room_audit_logs','tournament_applications','tournaments',
    'auction_settings_history'
  ];
begin
  foreach table_name in array realtime_tables loop
    if to_regclass(format('public.%I', table_name)) is not null
       and not exists (
         select 1 from pg_publication_tables
         where pubname = 'supabase_realtime'
           and schemaname = 'public'
           and tablename = table_name
       ) then
      execute format('alter publication supabase_realtime add table public.%I', table_name);
    end if;
  end loop;
end
$$;