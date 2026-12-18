-- Support for multiple competitions and per-match assigned bot (never changed once assigned).
ALTER TABLE matches ADD COLUMN bot TEXT;
CREATE INDEX idx_matches_bot_window ON matches (status, kickoff_utc);
