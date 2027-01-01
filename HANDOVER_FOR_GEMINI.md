# Football Live — Handover Summary

A plain-words overview of this project for a new planner. Full technical details live in [AGENTS.md](AGENTS.md) (the project guide) and the `REPORT_*.md` files.

## What It Does
Football Live is a **100% free** Telegram live-football bot for a read-only supergroup with Topics enabled. It tracks **23 competitions** using ESPN's public JSON endpoints:
- **Top 5 domestic leagues:** Premier League, La Liga, Serie A, Bundesliga, Ligue 1.
- **9 domestic cups & super cups:** FA Cup, Carabao Cup, Copa del Rey, Supercopa de España, Coppa Italia, Supercoppa Italiana, DFB-Pokal, Coupe de France, Trophée des Champions (each posted inside its country's league topics with a `🏆` label).
- **3 UEFA competitions:** Champions League, Europa League, Conference League.
- **6 international competitions:** UEFA Nations League, Euro 2028 Qualifying, CONCACAF Nations League, AFCON Qualifying, AFC Asian Cup, and International Friendlies (senior men's A teams only).

Members read live updates in the group and can also message the General bot privately: `/menu` (or `/start`, `/help`, any text) opens a button menu — 🔴 Live (tap a match for its card), 📅 Next (Today / Tomorrow / Next 7 days, paged), 📊 Tables, ⚽ Top scorers, ℹ️ Help — where every tap edits the same message and every screen has ⬅️ Back + 🏠 Menu. Typed `/live`, `/next`, `/table pl`, `/topscorers laliga` still work. Only the bots post in the group; there are no prediction picks in the group.

## How It's Built
- **Cloudflare Worker (`worker/src/`):** Live engine driven by a Durable Object alarm (not a cron trigger — the account's 5 free cron slots belong to other projects). Checks live competitions every 30 s and idle ones every 60 s. Scoreboards are fetched on every check; heavy match summaries (~430 KB) are fetched only when needed (lineups ~1 h before kickoff, after goals for assists, at HT/FT, and ~once a minute for key moments).
  - Sending uses one `Sender` Durable Object per bot (3 messages/run) with priority queues (goals before edits), rate limits, retry/recovery on Telegram outages, and message-number checks for uncertain sends.
- **Cloudflare D1 (`football_live`):** Stores matches, `posted_events` (UNIQUE `event_key` claimed before every send/edit to prevent duplicates), `results` (also read via `GET /results` by the owner's separate prediction project), `tables`, `daily_posts`, `sent_log`, `espn_log`, `settings` (topic IDs, pause state, outage memory, `cup_verified:<slug>` flags), and `undelivered_alerts`.
- **GitHub Actions (`.github/workflows/`):**
  - `daily.yml` (`actions/daily.mjs`, `actions/posts.mjs`, `actions/fixtures.mjs`): Runs every 15 min for non-live posts — morning fixtures (A1), daily overview (A2), nightly results (A3), general day results (A4), Monday weekend round-up (A5), and daily "Who wins?" polls — and, at most hourly, refreshes the 7-day fixture cache for the private 📅 Next screen. Shares `format.js`, `espn.js`, `table.js`, and `telegram.js` with the Worker.
  - `heartbeat.yml`: Backup alert path if the Worker goes stale or leaves `undelivered_alerts` in D1.
- **The 6 Bots & Topics:** No new bots are ever added. There are 5 league bots (Premier League, La Liga, Serie A, Bundesliga, Ligue 1) + 1 General bot (`@jaqcusgeneralbot`, which also owns the webhook and private-chat commands).
  - Each top-5 league has a main topic (KO, goals, red cards, VAR, ET, pens, HT, FT, lineups, pinned table, plus its domestic cups) and a `🎙 <League> Live` topic (key moments and live penalty kicks).
  - Dedicated topics for `🏆 Champions League` (+ Live), `🇪🇺 Europa & Conference` (+ Live), and `🌍 Internationals` (+ Live). Shared competitions assign each new match to the least-busy league bot in the ±90 min window around kickoff; the assignment is stored in `matches.bot` and never changes.
  - `General` holds the daily overview, big moments, live scores board (edited every 5 min and after goals), day results, Monday round-up, and rare notices.
  - **Telegram rule:** Bots cannot see other bots' messages. Only the bot that sent a message can edit, delete, or verify it.
- **ESPN Data:** Public JSON (`scoreboard` and `summary`). Match days use US Eastern time (rolling over at 07:00 or 08:00 Dar es Salaam time). All user-facing times are Dar es Salaam (EAT).

## Key Rules (from `AGENTS.md`)
- **Free only:** No paid plans, ever. Respect Workers Free (10 ms CPU/run, 50 subrequests/run), D1 Free (5M reads/day, 100k writes/day), and Telegram (~20 msgs/min/group).
- **Public repo & secrets:** Never print, log, or commit any token (mask as first 6 chars + `***`). Never log Telegram request URLs. `.env`, `.dev.vars`, and `data/` must never be tracked — always check `git status` before pushing.
- **Test before deploy:** Every change is dry-run tested before going live. `npm run deploy` in `worker/` runs all tests first — never deploy past a failed test, and never deploy while a match is live or within 75 min of a kickoff.
- **No duplicates & HTML safety:** Every post/edit claims a unique `event_key` first. Group messages are blocked unless `DRY_RUN` is exactly `"false"`. All names go through `esc()`.
- **Fix & report:** If something else is found broken, fix it and list every change in plain words.

## What's Live Right Now (25 Dec 2026)
- **FROZEN from 1 Jan 2027 until the March 2027 review. Emergency fixes only. F1: pre-season check around 15 Feb 2027, before testing on 24 Feb.**
- Live Worker (`DRY_RUN="false"`, version `ff4a1642-8119-4956-aabe-7b2742956ece`, deployed 25 Dec 2026) covering all 23 competitions, mirrored topics, recovery/outage handling, break mode, `GET /results` feed, daily polls, public private-chat commands, Monday private weekly summary, backup heartbeat alerts, and PR #4/#5 fixes (live penalties/ET/upsets, health report D1 limit, rate-limit write safety, retention pruning, DST/recovery/table guards).
- D1 migration `0009_indexes_retention.sql` applied on `football_live` (`idx_posted_events_posted_at`, `idx_sent_log_league_id`).
- GitHub Actions (`actions/daily.mjs`, `actions/fixtures.mjs`, `actions/heartbeat.mjs`) now call the Cloudflare D1 REST API directly with bound parameters via `actions/d1.mjs` (PR #6, no `wrangler` or `npm ci` at runtime).
- **Earlier fix (19 Dec 2026, commits `8fa4368` & `af47b5f`, Worker `b240d041`):**
  - Domestic cup results in league night posts (`A3`) now appear in their own `🏆 <Cup>` section with scorers and the next round (or draw/pairings if ESPN has them), and **no league table** is shown on cup-only nights (on mixed nights, the league table stays above the cup section).
  - The 3 earlier wrong posts (`A3:eng.1:20261217` #1606, `A3:esp.1:20261217` #1607, `A3:fra.1:20261218` #1995) were edited in place by their own bots and logged in `sent_log`.
  - A built-in guard strips any stray table on cup-only nights and alerts the owner privately if a check fails. The first real night post for each of the 9 domestic cups sends the owner a one-time private verification copy via the General bot (`cup_verified:<slug>` in `settings`).

- **Private chat menu (21 Dec 2026):** one router in `worker/src/commands.js` (callback data `m:`, `lv:`, `nx:`, `tb:`, `sc:`; old `table:`/`scorers:` buttons still work), in-place edits with quiet "not modified" handling and a fresh message when a message is too old, "⚠️ Couldn't load right now" + 🔁 Try again on ESPN/D1 failures, 30 data-loading taps/min and 10 typed commands/min per chat. The 7-day fixture list comes from `actions/fixtures.mjs` (GitHub Actions, hourly, into `cmd_cache` `week:<slug>`). Tests: `worker/test/menu.mjs`.

## Known Issues & Open Checks
- **Sparse early-round cup summaries:** Early-round/lower-division domestic cup matches (e.g., Coupe de France R64) can have empty ESPN `keyEvents`, `commentary`, and `rosters`; scoreboard score/goals still work.
- **AFC Asian Cup 2027:** All 28 January fixtures currently carry `STATUS_POSTPONED` in ESPN.
- **Not yet seen in a live match:** Extra time, penalty shootouts, two-legged aggregates, cup upsets, UEFA 36-team pinned tables auto-updating on live FTs, and an 18-match simultaneous UCL night (all dry-run tested on archived ESPN data).
- **Pending audit items:** Confirm 30 s live checks on half-minutes and `daily_posts.text` on a real matchday, then review CPU and `espn_log` after a busy slate.

## How the Owner Works With the Agent
- **Owner plans; agent diagnoses, implements, tests, deploys, commits, and pushes.**
- For bugs, start with a **read-only diagnosis** before making changes.
- Dry-run test against real ESPN data (never touching the live group until ready) and verify zero live matches / ≥75 min before kickoff before deploying.
- Keep final summaries **short and in plain words**, listing every change made and anything else found and fixed.
- Useful scripts: `scripts/d1.js "SQL"`, `scripts/start_clock.js`, `scripts/setup_webhook.js`, `scripts/replay_show.js`, `node actions/daily.mjs --preview A3 --at <ISO> --print`.

## Freeze notice (2026-12-25)

All audit fixes done on 2026-12-25.

- Merged PRs: #4 (`6474e2f`), #5 (`24f6f2c`).
- Pending manual Cloudflare step (no `CLOUDFLARE_API_TOKEN` in remote VM): apply `worker/migrations/0009_indexes_retention.sql` and run `cd worker && npm run deploy` inside a safe window (now until 26 Dec 14:15 EAT, or 27 Dec 01:30–15:45 EAT, or 28 Dec 00:30 – 29 Dec 21:15 EAT).
- Deferred follow-up: replacing `wrangler d1 execute --command` in `actions/` with Cloudflare D1 REST API + bound params.

## Freeze notice (2027-01-01)

FROZEN from 1 Jan 2027 until the March 2027 review. Emergency fixes only. F1: pre-season check around 15 Feb 2027, before testing on 24 Feb.
