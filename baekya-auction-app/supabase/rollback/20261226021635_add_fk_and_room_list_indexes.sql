-- Rollback for 20261226021635_add_fk_and_room_list_indexes.sql
-- Drops only the indexes introduced by that migration.
DROP INDEX IF EXISTS public.rooms_created_at_desc_idx;
-- Kept: this partial index existed before the migration and already covers non-NULL FK values.
DROP INDEX IF EXISTS public.tournament_results_match_id_idx;
DROP INDEX IF EXISTS public.tournament_podiums_created_by_idx;
DROP INDEX IF EXISTS public.lol_destruction_scrims_team_b_id_idx;
DROP INDEX IF EXISTS public.lol_destruction_scrims_team_a_id_idx;
DROP INDEX IF EXISTS public.lol_destruction_scrims_created_by_idx;
DROP INDEX IF EXISTS public.lol_destruction_mvp_votes_voter_user_id_idx;
DROP INDEX IF EXISTS public.lol_destruction_mvp_votes_nominee_user_id_idx;
DROP INDEX IF EXISTS public.lol_destruction_matches_winner_team_id_idx;
DROP INDEX IF EXISTS public.lol_destruction_matches_team_b_id_idx;
DROP INDEX IF EXISTS public.lol_destruction_matches_team_a_id_idx;
DROP INDEX IF EXISTS public.lol_destruction_matches_result_reported_team_id_idx;
DROP INDEX IF EXISTS public.lol_destruction_matches_result_reported_by_idx;
DROP INDEX IF EXISTS public.lol_destruction_matches_result_confirmed_by_idx;
DROP INDEX IF EXISTS public.community_match_round_results_recorded_by_idx;
DROP INDEX IF EXISTS public.community_match_round_result_audit_changed_by_idx;
DROP INDEX IF EXISTS public.community_match_results_recorded_by_idx;
DROP INDEX IF EXISTS public.community_match_replays_uploaded_by_idx;
-- Kept: this partial index existed before the migration and already covers non-NULL FK values.
DROP INDEX IF EXISTS public.lol_destruction_teams_captain_user_id_idx;
DROP INDEX IF EXISTS public.lol_destruction_team_members_team_id_idx;
DROP INDEX IF EXISTS public.lol_destruction_team_members_reviewed_by_idx;
DROP INDEX IF EXISTS public.lol_destruction_registrations_verified_by_idx;
DROP INDEX IF EXISTS public.lol_destruction_registrations_late_deposit_updated_by_idx;
DROP INDEX IF EXISTS public.lol_destruction_registrations_entry_fee_updated_by_idx;
DROP INDEX IF EXISTS public.lol_destruction_events_created_by_idx;
DROP INDEX IF EXISTS public.lol_destruction_discord_outbox_event_id_idx;
DROP INDEX IF EXISTS public.lol_destruction_disciplinary_actions_created_by_idx;
DROP INDEX IF EXISTS public.community_match_rooms_host_user_id_idx;
DROP INDEX IF EXISTS public.lol_destruction_participant_history_changed_by_idx;
DROP INDEX IF EXISTS public.lol_destruction_notifications_event_id_idx;
