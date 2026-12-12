CREATE TABLE matches (
  event_id    TEXT PRIMARY KEY,
  league      TEXT NOT NULL,
  home        TEXT NOT NULL,
  away        TEXT NOT NULL,
  home_code   TEXT,
  away_code   TEXT,
  home_id     TEXT,
  away_id     TEXT,
  kickoff_utc INTEGER NOT NULL,              -- unix seconds
  status      TEXT NOT NULL DEFAULT 'pre',   -- pre, live, ht, ft (wrapping up), done, off (postponed etc.)
  home_score  INTEGER NOT NULL DEFAULT 0,
  away_score  INTEGER NOT NULL DEFAULT 0,
  clock       TEXT,                          -- as of the last saved change, not every minute
  state       TEXT NOT NULL DEFAULT '{}',    -- engine memory: goals, red cards, seen moments, next summary time
  updated_at  INTEGER NOT NULL
);
CREATE INDEX idx_matches_league_status ON matches (league, status, kickoff_utc);
CREATE INDEX idx_matches_kickoff ON matches (kickoff_utc);

-- One row per post or edit. The UNIQUE key is what guarantees no duplicates.
CREATE TABLE posted_events (
  id                   INTEGER PRIMARY KEY,
  event_key            TEXT NOT NULL UNIQUE,
  event_id             TEXT,
  league               TEXT NOT NULL,
  kind                 TEXT NOT NULL,
  telegram_chat_thread TEXT,
  telegram_message_id  INTEGER,
  status               TEXT NOT NULL,        -- dry, sending, sent, retry, failed
  payload              TEXT,                 -- kept only while a resend is needed
  posted_at            INTEGER NOT NULL
);
CREATE INDEX idx_posted_event ON posted_events (event_id);
CREATE INDEX idx_posted_retry ON posted_events (league, status);

CREATE TABLE results (
  event_id      TEXT PRIMARY KEY,
  league        TEXT NOT NULL,
  date          TEXT NOT NULL,               -- kickoff, ISO 8601 UTC
  home          TEXT NOT NULL,
  away          TEXT NOT NULL,
  home_score    INTEGER NOT NULL,
  away_score    INTEGER NOT NULL,
  ht_home_score INTEGER,
  ht_away_score INTEGER,
  stats         TEXT,                        -- JSON
  goals         TEXT,                        -- JSON
  updated_at    INTEGER NOT NULL
);
CREATE INDEX idx_results_league_date ON results (league, date);

CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE dry_run_log (
  id        INTEGER PRIMARY KEY,
  time      TEXT NOT NULL,                   -- ISO 8601 UTC
  league    TEXT NOT NULL,
  thread    TEXT NOT NULL,
  action    TEXT NOT NULL,                   -- post, reply, edit, alert
  event_key TEXT,
  target    TEXT,                            -- event_key of the message being edited or replied to
  text      TEXT NOT NULL
);
CREATE INDEX idx_dry_time ON dry_run_log (time);
