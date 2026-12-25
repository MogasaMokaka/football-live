-- Add missing indexes for weekly stats / sender log lookups.
-- Undo:
--   DROP INDEX IF EXISTS idx_posted_events_posted_at;
--   DROP INDEX IF EXISTS idx_sent_log_league_id;

CREATE INDEX IF NOT EXISTS idx_posted_events_posted_at ON posted_events(posted_at);
CREATE INDEX IF NOT EXISTS idx_sent_log_league_id ON sent_log(league, id);
