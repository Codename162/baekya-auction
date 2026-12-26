-- Expected result: expected_index_count = 32, missing_indexes = 0.
WITH expected(index_name) AS (
  VALUES
    ('lol_destruction_notifications_event_id_idx'),
    ('lol_destruction_participant_history_changed_by_idx'),
    ('community_match_rooms_host_user_id_idx'),
    ('lol_destruction_disciplinary_actions_created_by_idx'),
    ('lol_destruction_discord_outbox_event_id_idx'),
    ('lol_destruction_events_created_by_idx'),
    ('lol_destruction_registrations_entry_fee_updated_by_idx'),
    ('lol_destruction_registrations_late_deposit_updated_by_idx'),
    ('lol_destruction_registrations_verified_by_idx'),
    ('lol_destruction_team_members_reviewed_by_idx'),
    ('lol_destruction_team_members_team_id_idx'),
    ('lol_destruction_teams_captain_user_id_idx'),
    ('players_discord_user_id_idx'),
    ('community_match_replays_uploaded_by_idx'),
    ('community_match_results_recorded_by_idx'),
    ('community_match_round_result_audit_changed_by_idx'),
    ('community_match_round_results_recorded_by_idx'),
    ('lol_destruction_matches_result_confirmed_by_idx'),
    ('lol_destruction_matches_result_reported_by_idx'),
    ('lol_destruction_matches_result_reported_team_id_idx'),
    ('lol_destruction_matches_team_a_id_idx'),
    ('lol_destruction_matches_team_b_id_idx'),
    ('lol_destruction_matches_winner_team_id_idx'),
    ('lol_destruction_mvp_votes_nominee_user_id_idx'),
    ('lol_destruction_mvp_votes_voter_user_id_idx'),
    ('lol_destruction_scrims_created_by_idx'),
    ('lol_destruction_scrims_team_a_id_idx'),
    ('lol_destruction_scrims_team_b_id_idx'),
    ('tournament_podiums_created_by_idx'),
    ('tournament_results_match_id_idx'),
    ('tournament_results_mvp_user_id_idx'),
    ('rooms_created_at_desc_idx')
)
SELECT
  count(*) FILTER (WHERE p.indexname IS NOT NULL) AS present_indexes,
  (SELECT count(*) FROM expected) AS expected_index_count,
  array_agg(e.index_name ORDER BY e.index_name) FILTER (WHERE p.indexname IS NULL) AS missing_indexes
FROM expected e
LEFT JOIN pg_indexes p
  ON p.schemaname = 'public'
 AND p.indexname = e.index_name;
