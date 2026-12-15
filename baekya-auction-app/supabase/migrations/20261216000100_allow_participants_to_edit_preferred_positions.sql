create or replace function public.update_lol_destruction_preferred_positions(
  p_registration_id uuid,
  p_positions text[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_event_id uuid;
  v_event_status text;
  v_verification_status text;
begin
  if v_user_id is null then
    raise exception 'not_authenticated';
  end if;

  if p_positions is null
     or cardinality(p_positions) < 1
     or cardinality(p_positions) > 2
     or not (p_positions <@ array['TOP','JUNGLE','MID','ADC','SUPPORT']::text[])
     or cardinality(p_positions) <> (select count(distinct item) from unnest(p_positions) as item)
  then
    raise exception 'invalid_positions';
  end if;

  select r.event_id, e.status, r.verification_status
    into v_event_id, v_event_status, v_verification_status
  from public.lol_destruction_registrations r
  join public.lol_destruction_events e on e.id = r.event_id
  where r.id = p_registration_id
    and r.user_id = v_user_id;

  if not found then
    raise exception 'registration_not_found';
  end if;

  if v_event_status <> 'recruiting'
     or v_verification_status not in ('pending','approved')
     or exists (
       select 1 from public.lol_destruction_teams t
       where t.event_id = v_event_id
     )
     or exists (
       select 1 from public.lol_destruction_matches m
       where m.event_id = v_event_id
     )
  then
    raise exception 'position_edit_closed';
  end if;

  update public.lol_destruction_registrations
  set preferred_positions = p_positions,
      updated_at = now()
  where id = p_registration_id
    and user_id = v_user_id;

  return jsonb_build_object('ok', true, 'preferred_positions', p_positions);
end;
$$;

revoke all on function public.update_lol_destruction_preferred_positions(uuid, text[]) from public, anon;
grant execute on function public.update_lol_destruction_preferred_positions(uuid, text[]) to authenticated;
