create table if not exists public.community_match_replays (
  id uuid primary key default gen_random_uuid(),
  match_room_id uuid not null references public.community_match_rooms(id) on delete cascade,
  uploaded_by uuid not null references auth.users(id) on delete cascade,
  replay_type text not null check (replay_type in ('rofl','video','youtube')),
  title text not null check (char_length(trim(title)) between 1 and 100),
  storage_path text,
  external_url text,
  original_filename text,
  mime_type text,
  file_size bigint check (file_size is null or file_size between 0 and 209715200),
  created_at timestamptz not null default now(),
  constraint community_match_replays_source_check check (
    (replay_type='youtube' and external_url is not null and external_url ~* '^https?://(www\.)?(youtube\.com|youtu\.be)/' and storage_path is null)
    or (replay_type in ('rofl','video') and storage_path is not null and external_url is null)
  )
);

create index if not exists community_match_replays_room_created_idx
  on public.community_match_replays(match_room_id,created_at desc);

alter table public.community_match_replays enable row level security;
revoke all on public.community_match_replays from anon,authenticated;
grant select,insert,delete on public.community_match_replays to authenticated;

drop policy if exists "match participants can view replays" on public.community_match_replays;
create policy "match participants can view replays"
on public.community_match_replays for select to authenticated
using (
  exists (
    select 1 from public.community_match_rooms r
    left join public.community_match_members m on m.match_room_id=r.id and m.user_id=auth.uid()
    where r.id=community_match_replays.match_room_id
      and (r.host_user_id=auth.uid() or m.status='approved'
        or exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='admin'))
  )
);

drop policy if exists "approved match participants can add replays" on public.community_match_replays;
create policy "approved match participants can add replays"
on public.community_match_replays for insert to authenticated
with check (
  uploaded_by=auth.uid()
  and exists (
    select 1 from public.community_match_rooms r
    left join public.community_match_members m on m.match_room_id=r.id and m.user_id=auth.uid()
    where r.id=community_match_replays.match_room_id and r.status='started'
      and (r.host_user_id=auth.uid() or m.status='approved'
        or exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='admin'))
  )
);

drop policy if exists "owners and managers can delete replays" on public.community_match_replays;
create policy "owners and managers can delete replays"
on public.community_match_replays for delete to authenticated
using (
  uploaded_by=auth.uid()
  or exists (
    select 1 from public.community_match_rooms r
    where r.id=community_match_replays.match_room_id and (
      r.host_user_id=auth.uid()
      or exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='admin')
    )
  )
);

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values (
  'community-match-replays',
  'community-match-replays',
  false,
  209715200,
  array['application/octet-stream','video/mp4','video/webm','video/quicktime']
)
on conflict (id) do update set
  public=false,
  file_size_limit=excluded.file_size_limit,
  allowed_mime_types=excluded.allowed_mime_types;

drop policy if exists "match participants can read replay objects" on storage.objects;
create policy "match participants can read replay objects"
on storage.objects for select to authenticated
using (
  bucket_id='community-match-replays'
  and exists (
    select 1 from public.community_match_rooms r
    left join public.community_match_members m on m.match_room_id=r.id and m.user_id=auth.uid()
    where r.id=(storage.foldername(name))[1]::uuid
      and (r.host_user_id=auth.uid() or m.status='approved'
        or exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='admin'))
  )
);

drop policy if exists "approved match participants can upload replay objects" on storage.objects;
create policy "approved match participants can upload replay objects"
on storage.objects for insert to authenticated
with check (
  bucket_id='community-match-replays'
  and (storage.foldername(name))[2]=auth.uid()::text
  and exists (
    select 1 from public.community_match_rooms r
    left join public.community_match_members m on m.match_room_id=r.id and m.user_id=auth.uid()
    where r.id=(storage.foldername(name))[1]::uuid and r.status='started'
      and (r.host_user_id=auth.uid() or m.status='approved'
        or exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='admin'))
  )
);

drop policy if exists "owners and managers can delete replay objects" on storage.objects;
create policy "owners and managers can delete replay objects"
on storage.objects for delete to authenticated
using (
  bucket_id='community-match-replays'
  and (
    (storage.foldername(name))[2]=auth.uid()::text
    or exists (
      select 1 from public.community_match_rooms r
      where r.id=(storage.foldername(name))[1]::uuid and (
        r.host_user_id=auth.uid()
        or exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='admin')
      )
    )
  )
);

notify pgrst,'reload schema';
