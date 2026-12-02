drop policy if exists "members reapply rejected room access requests" on public.room_access_requests;
drop policy if exists "room admins review access requests" on public.room_access_requests;

create policy "members and admins update room access requests"
on public.room_access_requests
for update
to authenticated
using (
  public.is_room_admin(room_id)
  or (
    user_id = (select auth.uid())
    and status = 'rejected'
  )
)
with check (
  public.is_room_admin(room_id)
  or (
    user_id = (select auth.uid())
    and status = 'pending'
    and reviewed_at is null
    and reviewed_by is null
  )
);

drop policy if exists "admins manage tournaments" on public.tournaments;

create policy "admins insert tournaments"
on public.tournaments
for insert
to authenticated
with check (
  exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role = 'admin'
  )
);

create policy "admins update tournaments"
on public.tournaments
for update
to authenticated
using (
  exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role = 'admin'
  )
)
with check (
  exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role = 'admin'
  )
);

create policy "admins delete tournaments"
on public.tournaments
for delete
to authenticated
using (
  exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role = 'admin'
  )
);
