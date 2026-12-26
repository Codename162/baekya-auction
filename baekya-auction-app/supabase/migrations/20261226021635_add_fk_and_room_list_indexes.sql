-- Add indexes for uncovered foreign-key columns and the room list's
-- unfiltered created_at DESC ordering. All target tables are currently small.
-- This does not alter data, constraints, RLS policies, or existing indexes.
CREATE INDEX IF NOT EXISTS lol_destruction_notifications_event_id_idx
  ON public.lol_destruction_notifications (event_id);

CREATE INDEX IF NOT EXISTS lol_destruction_participant_history_changed_by_idx
  ON public.lol_destruction_participant_history (changed_by);

CREATE INDEX IF NOT EXISTS community_match_rooms_host_user_id_idx
  ON public.community_match_rooms (host_user_id);

CREATE INDEX IF NOT EXISTS lol_destruction_disciplinary_actions_created_by_idx
  ON public.lol_destruction_disciplinary_actions (created_by);

CREATE INDEX IF NOT EXISTS lol_destruction_discord_outbox_event_id_idx
  ON public.lol_destruction_discord_outbox (event_id);

CREATE INDEX IF NOT EXISTS lol_destruction_events_created_by_idx
  ON public.lol_destruction_events (created_by);

CREATE INDEX IF NOT EXISTS lol_destruction_registrations_entry_fee_updated_by_idx
  ON public.lol_destruction_registrations (entry_fee_updated_by);

CREATE INDEX IF NOT EXISTS lol_destruction_registrations_late_deposit_updated_by_idx
  ON public.lol_destruction_registrations (late_deposit_updated_by);

CREATE INDEX IF NOT EXISTS lol_destruction_registrations_verified_by_idx
  ON public.lol_destruction_registrations (verified_by);

CREATE INDEX IF NOT EXISTS lol_destruction_team_members_reviewed_by_idx
  ON public.lol_destruction_team_members (reviewed_by);

CREATE INDEX IF NOT EXISTS lol_destruction_team_members_team_id_idx
  ON public.lol_destruction_team_members (team_id);

CREATE INDEX IF NOT EXISTS lol_destruction_teams_captain_user_id_idx
  ON public.lol_destruction_teams (captain_user_id);

CREATE INDEX IF NOT EXISTS players_discord_user_id_idx
  ON public.players (discord_user_id);

CREATE INDEX IF NOT EXISTS community_match_replays_uploaded_by_idx
  ON public.community_match_replays (uploaded_by);

CREATE INDEX IF NOT EXISTS community_match_results_recorded_by_idx
  ON public.community_match_results (recorded_by);

CREATE INDEX IF NOT EXISTS community_match_round_result_audit_changed_by_idx
  ON public.community_match_round_result_audit (changed_by);

CREATE INDEX IF NOT EXISTS community_match_round_results_recorded_by_idx
  ON public.community_match_round_results (recorded_by);

CREATE INDEX IF NOT EXISTS lol_destruction_matches_result_confirmed_by_idx
  ON public.lol_destruction_matches (result_confirmed_by);

CREATE INDEX IF NOT EXISTS lol_destruction_matches_result_reported_by_idx
  ON public.lol_destruction_matches (result_reported_by);

CREATE INDEX IF NOT EXISTS lol_destruction_matches_result_reported_team_id_idx
  ON public.lol_destruction_matches (result_reported_team_id);

CREATE INDEX IF NOT EXISTS lol_destruction_matches_team_a_id_idx
  ON public.lol_destruction_matches (team_a_id);

CREATE INDEX IF NOT EXISTS lol_destruction_matches_team_b_id_idx
  ON public.lol_destruction_matches (team_b_id);

CREATE INDEX IF NOT EXISTS lol_destruction_matches_winner_team_id_idx
  ON public.lol_destruction_matches (winner_team_id);

CREATE INDEX IF NOT EXISTS lol_destruction_mvp_votes_nominee_user_id_idx
  ON public.lol_destruction_mvp_votes (nominee_user_id);

CREATE INDEX IF NOT EXISTS lol_destruction_mvp_votes_voter_user_id_idx
  ON public.lol_destruction_mvp_votes (voter_user_id);

CREATE INDEX IF NOT EXISTS lol_destruction_scrims_created_by_idx
  ON public.lol_destruction_scrims (created_by);

CREATE INDEX IF NOT EXISTS lol_destruction_scrims_team_a_id_idx
  ON public.lol_destruction_scrims (team_a_id);

CREATE INDEX IF NOT EXISTS lol_destruction_scrims_team_b_id_idx
  ON public.lol_destruction_scrims (team_b_id);

CREATE INDEX IF NOT EXISTS tournament_podiums_created_by_idx
  ON public.tournament_podiums (created_by);

CREATE INDEX IF NOT EXISTS tournament_results_match_id_idx
  ON public.tournament_results (match_id);

CREATE INDEX IF NOT EXISTS tournament_results_mvp_user_id_idx
  ON public.tournament_results (mvp_user_id);

CREATE INDEX IF NOT EXISTS rooms_created_at_desc_idx
  ON public.rooms (created_at DESC);
