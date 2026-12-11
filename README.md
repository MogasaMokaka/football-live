# Football Live

A free Telegram live-football bot for the Premier League, La Liga, Serie A, Bundesliga and Ligue 1.

- Live match updates: Cloudflare Worker (free plan) with a D1 database
- Daily and weekly posts: GitHub Actions
- Match data: ESPN public JSON

Status: in development (Phase 1, setup and read-only checks, is done).

Secrets live in a local `.env` file that is never committed.
