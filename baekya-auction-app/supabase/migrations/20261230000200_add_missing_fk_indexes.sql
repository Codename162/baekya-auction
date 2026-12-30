-- Cover foreign-key columns identified by Supabase performance advisors.
-- Keep existing indexes; add only the four missing FK access paths.
CREATE INDEX IF NOT EXISTS community_match_audit_logs_actor_id_fk_idx
  ON public.community_match_audit_logs (actor_id);

CREATE INDEX IF NOT EXISTS community_match_round_results_mvp_user_id_fk_idx
  ON public.community_match_round_results (mvp_user_id);

CREATE INDEX IF NOT EXISTS community_match_waitlist_user_id_fk_idx
  ON public.community_match_waitlist (user_id);

CREATE INDEX IF NOT EXISTS site_page_views_user_id_fk_idx
  ON public.site_page_views (user_id);
