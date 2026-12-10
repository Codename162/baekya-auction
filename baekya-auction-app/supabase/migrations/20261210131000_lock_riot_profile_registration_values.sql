-- Participant tier and ranked-game counts must be written only by the
-- authenticated server-side Riot sync function. Existing records remain readable.
drop policy if exists "users apply to lol destruction" on public.lol_destruction_registrations;
drop policy if exists "users edit own pending lol destruction application" on public.lol_destruction_registrations;
