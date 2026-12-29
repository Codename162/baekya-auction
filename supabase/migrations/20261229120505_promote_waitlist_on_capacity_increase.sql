-- Re-evaluate queued applications when a host increases the room capacity.
create or replace function public.promote_community_match_waitlist_after_capacity_change()
returns trigger
language plpgsql
security definer
set search_path to 'public','pg_temp'
as $$
begin
  if new.status='recruiting'
     and (new.team_count is distinct from old.team_count or new.team_size is distinct from old.team_size)
     and (new.team_count*new.team_size) > (old.team_count*old.team_size) then
    perform public.promote_community_match_waitlist(new.id);
  end if;
  return new;
end;
$$;
drop trigger if exists trg_promote_community_match_waitlist_after_capacity_change on public.community_match_rooms;
create trigger trg_promote_community_match_waitlist_after_capacity_change
after update of team_count,team_size on public.community_match_rooms
for each row execute function public.promote_community_match_waitlist_after_capacity_change();
