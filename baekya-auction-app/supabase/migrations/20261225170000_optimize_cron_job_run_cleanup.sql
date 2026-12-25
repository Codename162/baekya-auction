-- Speed up the hourly retention job for pg_cron execution history.
-- The cleanup deletes only rows older than two days, so an end_time index
-- avoids scanning the full execution-history table on every hourly run.
CREATE INDEX IF NOT EXISTS job_run_details_end_time_idx
  ON cron.job_run_details (end_time);

ANALYZE cron.job_run_details;
