-- Add manual participant fee and late-deposit tracking.
-- Payment processing remains external; admins only record verified status.
alter table public.lol_destruction_registrations
  add column if not exists entry_fee_status text not null default 'unpaid',
  add column if not exists entry_fee_updated_at timestamptz,
  add column if not exists entry_fee_updated_by uuid references auth.users(id) on delete set null,
  add column if not exists late_deposit_status text not null default 'unpaid',
  add column if not exists late_deposit_updated_at timestamptz,
  add column if not exists late_deposit_updated_by uuid references auth.users(id) on delete set null;

alter table public.lol_destruction_registrations
  drop constraint if exists lol_destruction_registrations_entry_fee_status_check;
alter table public.lol_destruction_registrations
  add constraint lol_destruction_registrations_entry_fee_status_check
  check (entry_fee_status in ('unpaid', 'paid', 'waived'));

alter table public.lol_destruction_registrations
  drop constraint if exists lol_destruction_registrations_late_deposit_status_check;
alter table public.lol_destruction_registrations
  add constraint lol_destruction_registrations_late_deposit_status_check
  check (late_deposit_status in ('unpaid', 'paid', 'refunded', 'forfeited', 'waived'));

create index if not exists lol_destruction_registrations_payment_status_idx
  on public.lol_destruction_registrations(event_id, entry_fee_status, late_deposit_status);
