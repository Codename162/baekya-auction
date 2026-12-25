-- Rollback manual fee and late-deposit tracking columns.
drop index if exists public.lol_destruction_registrations_payment_status_idx;

alter table public.lol_destruction_registrations
  drop constraint if exists lol_destruction_registrations_entry_fee_status_check,
  drop constraint if exists lol_destruction_registrations_late_deposit_status_check,
  drop column if exists entry_fee_status,
  drop column if exists entry_fee_updated_at,
  drop column if exists entry_fee_updated_by,
  drop column if exists late_deposit_status,
  drop column if exists late_deposit_updated_at,
  drop column if exists late_deposit_updated_by;
