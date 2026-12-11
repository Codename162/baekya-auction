-- Store up to two preferred roles for automated team composition.
-- Existing registrations remain valid and default to flexible role assignment.
alter table public.lol_destruction_registrations
  add column if not exists preferred_positions text[] not null default '{}';

alter table public.lol_destruction_registrations
  add constraint lol_destruction_registrations_preferred_positions_check
  check (
    cardinality(preferred_positions) <= 2
    and preferred_positions <@ array['TOP','JUNGLE','MID','ADC','SUPPORT']::text[]
  );

create index if not exists lol_destruction_registrations_event_positions_idx
  on public.lol_destruction_registrations(event_id)
  using gin (preferred_positions);
