-- Posts made by GitHub Actions. The UNIQUE key is claimed before sending, so nothing is posted twice.
CREATE TABLE daily_posts (
  post_key   TEXT PRIMARY KEY,
  bot        TEXT NOT NULL,
  message_id INTEGER,               -- empty while sending, or when it is unknown whether Telegram got it
  posted_at  INTEGER NOT NULL
);
-- The latest league tables, as JSON rows. Used for the pinned table and to know who leads.
CREATE TABLE tables (
  league     TEXT PRIMARY KEY,
  rows       TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_sent_key ON sent_log (event_key);
