-- For audits: when ESPN first showed each goal (and in which source), and every failed ESPN request.
CREATE TABLE espn_log (
  id       INTEGER PRIMARY KEY,
  at       INTEGER NOT NULL,        -- when the bot saw it
  league   TEXT NOT NULL,
  event_id TEXT,
  source   TEXT NOT NULL,           -- scoreboard, details (the summary), fail
  text     TEXT NOT NULL,           -- goal, score 1-0, or the error
  minute   TEXT,                    -- minute of the goal
  player   TEXT,
  clock    TEXT,                    -- ESPN's match clock when the bot saw it
  wall     INTEGER                  -- when it happened, from ESPN
);
CREATE INDEX idx_espn_log_at ON espn_log (at);
-- The text of each daily post.
ALTER TABLE daily_posts ADD COLUMN text TEXT;
