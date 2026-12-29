-- Trigger-only SECURITY DEFINER functions must never be callable through PostgREST.
revoke all on function public.write_community_match_audit_log() from public,anon,authenticated;
revoke all on function public.promote_community_match_waitlist_after_vacancy() from public,anon,authenticated;
revoke all on function public.promote_community_match_waitlist_after_capacity_change() from public,anon,authenticated;
revoke all on function public.notify_community_match_application_status() from public,anon,authenticated;
