-- Migration 0008: member commands (privacy-safe hashed IDs, stats, cache, rate limit), daily usage history, undelivered backup alerts.

CREATE TABLE cmd_users (
  chat_hash TEXT PRIMARY KEY,
  first_at  INTEGER NOT NULL,
  last_at   INTEGER NOT NULL,
  count     INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE cmd_stats (
  day   TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE cmd_cache (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE cmd_rate (
  chat_hash TEXT PRIMARY KEY,
  win       INTEGER NOT NULL,
  count     INTEGER NOT NULL DEFAULT 1,
  warned    INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE daily_usage (
  day    TEXT PRIMARY KEY,
  reads  INTEGER NOT NULL DEFAULT 0,
  writes INTEGER NOT NULL DEFAULT 0,
  cpu    INTEGER NOT NULL DEFAULT 0,
  cut    INTEGER NOT NULL DEFAULT 0,
  peak_r INTEGER NOT NULL DEFAULT 0,
  peak_w INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE undelivered_alerts (
  id   INTEGER PRIMARY KEY AUTOINCREMENT,
  at   INTEGER NOT NULL,
  kind TEXT NOT NULL,
  text TEXT NOT NULL
);
