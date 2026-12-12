-- posted_events becomes the sending queue.
-- status: queued, sending, sent, merged (joined into another message), dropped (key moment too old),
--         skipped (paused), unknown (Telegram never answered), failed, dry
ALTER TABLE posted_events ADD COLUMN prio INTEGER NOT NULL DEFAULT 9;
ALTER TABLE posted_events ADD COLUMN target TEXT;      -- event_key of the message being edited or replied to
ALTER TABLE posted_events ADD COLUMN sent_at INTEGER;  -- time of the latest attempt, used for the speed limit
CREATE INDEX idx_posted_sent ON posted_events (league, sent_at);

CREATE TABLE sent_log (
  id         INTEGER PRIMARY KEY,
  time       TEXT NOT NULL,          -- ISO 8601 UTC
  league     TEXT NOT NULL,
  thread     TEXT NOT NULL,
  kind       TEXT NOT NULL,
  action     TEXT NOT NULL,          -- post, reply, edit
  event_key  TEXT,
  text       TEXT NOT NULL,
  message_id INTEGER
);
CREATE INDEX idx_sent_time ON sent_log (time);

-- One row per distinct error; the owner is told about each at most once per 30 minutes.
CREATE TABLE errors (
  key        TEXT PRIMARY KEY,
  league     TEXT NOT NULL,
  text       TEXT NOT NULL,
  count      INTEGER NOT NULL DEFAULT 1,
  first_at   INTEGER NOT NULL,
  last_at    INTEGER NOT NULL,
  alerted_at INTEGER NOT NULL,
  alerted_count INTEGER NOT NULL DEFAULT 1   -- value of count when the owner was last told
);
CREATE INDEX idx_errors_last ON errors (last_at);
