revoke all on function public.create_auction_room(text, integer, integer, integer, text, text) from public, anon;
grant execute on function public.create_auction_room(text, integer, integer, integer, text, text) to authenticated;

revoke all on function public.save_my_game_profiles(jsonb) from public, anon;
grant execute on function public.save_my_game_profiles(jsonb) to authenticated;

drop policy if exists "users update own profile" on public.profiles;

create index if not exists tournament_applications_reviewed_by_idx
  on public.tournament_applications (reviewed_by);

create index if not exists tournament_applications_user_id_idx
  on public.tournament_applications (user_id);

create index if not exists tournaments_created_by_idx
  on public.tournaments (created_by);
