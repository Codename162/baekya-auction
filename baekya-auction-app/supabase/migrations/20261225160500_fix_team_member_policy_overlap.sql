-- Remove the legacy ALL policy that used a spaced table name and therefore was not matched by the generic cleanup.
-- Admin write access is already represented by the dedicated INSERT/UPDATE/DELETE policies.
drop policy if exists "admins manage lol destruction team members" on public.lol_destruction_team_members;
