-- Optimize auth.uid() evaluation for community match replay RLS policies.
-- The predicates are unchanged; wrapping auth.uid() in a scalar SELECT lets
-- PostgreSQL evaluate it once per statement (InitPlan) instead of per row.

begin;

drop policy if exists "approved match participants can add replays"
  on public.community_match_replays;
create policy "approved match participants can add replays"
  on public.community_match_replays
  for insert
  to authenticated
  with check (
    uploaded_by = (select auth.uid())
    and exists (
      select 1
      from public.community_match_rooms r
      left join public.community_match_members m
        on m.match_room_id = r.id
       and m.user_id = (select auth.uid())
      where r.id = community_match_replays.match_room_id
        and r.status = any (array['started'::text, 'finished'::text])
        and (
          r.host_user_id = (select auth.uid())
          or m.status = 'approved'::text
          or exists (
            select 1
            from public.profiles p
            where p.id = (select auth.uid())
              and p.role = 'admin'::text
          )
        )
    )
  );

drop policy if exists "match participants can view replays"
  on public.community_match_replays;
create policy "match participants can view replays"
  on public.community_match_replays
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.community_match_rooms r
      left join public.community_match_members m
        on m.match_room_id = r.id
       and m.user_id = (select auth.uid())
      where r.id = community_match_replays.match_room_id
        and (
          r.host_user_id = (select auth.uid())
          or m.status = 'approved'::text
          or exists (
            select 1
            from public.profiles p
            where p.id = (select auth.uid())
              and p.role = 'admin'::text
          )
        )
    )
  );

drop policy if exists "owners and managers can delete replays"
  on public.community_match_replays;
create policy "owners and managers can delete replays"
  on public.community_match_replays
  for delete
  to authenticated
  using (
    uploaded_by = (select auth.uid())
    or exists (
      select 1
      from public.community_match_rooms r
      where r.id = community_match_replays.match_room_id
        and (
          r.host_user_id = (select auth.uid())
          or exists (
            select 1
            from public.profiles p
            where p.id = (select auth.uid())
              and p.role = 'admin'::text
          )
        )
    )
  );

commit;
