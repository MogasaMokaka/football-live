# Football Live Extras Report (Phases 1–4)

Completed: Friday 18 December 2026 (Dar es Salaam time, EAT, UTC+3).
Deploy window: 12:30 → 18:45 EAT (first kickoff tonight: 20:00 EAT Coupe de France; 20:30 EAT Serie A).

---

## Phase 1: "Who wins?" polls

### Permission check (read-only group)
- Inspected group permissions via `getChat`: `can_send_messages: false`, `can_send_polls: false`, `can_react_to_messages: false`.
- Per Telegram's API (`messages.sendVote` / TDLib), `can_send_messages` and `can_send_polls` restrict *sending/creating* messages and polls; they do **not** block legitimate group members from voting in an already-open native poll (only closed polls, subscriber-only restrictions, or country restrictions block `sendVote`).
- Tested `sendPoll`, `stopPoll`, `deleteMessage`, and `deleteForumTopic` in a temporary scratch topic via the General bot: all succeeded (`sendPoll` returned `message_id` and `poll.id`; `stopPoll` returned `total_voter_count` and per-option `voter_count`).
- *Note*: Because we do not have a separate non-admin human Telegram account to click a vote ourselves, please confirm with one quick tap from a non-admin account on tonight's first real poll (~19:30 EAT, `Frosinone (6th) vs Lazio (1st) · Serie A`).

### Implementation
- [worker/src/telegram.js](file:///C:/Users/mokaka/football-live/worker/src/telegram.js): `call()` now also returns `result: j.result` so `stopPoll` exposes `total_voter_count` and `options`.
- [actions/posts.mjs](file:///C:/Users/mokaka/football-live/actions/posts.mjs): Added `pollPayload(big)` (`Home win` / `Draw` / `Away win`, `is_anonymous: true`) and `pollResultText(meta, homeScore, awayScore, poll)` (e.g. `✅ Draw — 41% got it right (100 votes)` or `✅ Bbb win (no votes)`).
- [actions/daily.mjs](file:///C:/Users/mokaka/football-live/actions/daily.mjs):
  - Posts **one** poll per day in General (`poll:<day>` in `daily_posts`, claimed before sending) ~60 minutes before kickoff (45–75 min window) for the day's big game (same `bigGame()` rule as the morning overview). No poll on days without a big game.
  - At full-time, calls `stopPoll`, replies to the poll message with the result, and saves `closed: true`, `total`, `winIndex`, and `pct` into `daily_posts.text` (for the weekly summary). Postponed/cancelled matches close with `⚠️ Match not played — poll closed.`.

---

## Phase 2: Member commands (private chat with `@jaqcusgeneralbot`)

- **D1 migration**: [worker/migrations/0008_extras.sql](file:///C:/Users/mokaka/football-live/worker/migrations/0008_extras.sql) adds `cmd_users` (stores only a truncated SHA-256 hash of `chat.id` — zero personal data), `cmd_stats` (daily totals), `cmd_cache` (10-min TTL), and `cmd_rate` (per-chat sliding minute).
- [worker/src/commands.js](file:///C:/Users/mokaka/football-live/worker/src/commands.js):
  - `/start`, `/help` — welcome message and command list (owner commands `/status`, `/pause`, `/resume` shown **only** to the owner).
  - `/live` — all currently live/HT matches from D1, grouped by competition (`generalName`).
  - `/next` — next 10 upcoming kickoffs from D1 in Dar es Salaam time (EAT).
  - `/table [league]` — standings from D1 `tables` (10-min cache, fetched from ESPN on miss/stale) rendered as a rich message. Supports aliases (`pl`/`epl`, `laliga`, `seriea`, `bundesliga`, `ligue1`, `ucl`, `uel`, `uecl`) and inline keyboard buttons when no/unknown argument is given.
  - `/topscorers [league]` — top 10 scorers + expandable top 10 assists from ESPN `statistics`, cached 10 min in `cmd_cache`. Inline buttons when no/unknown argument is given.
  - **Abuse protection**: 10 commands/min per chat (11th gets one polite slow-down warning, 12th+ silently dropped until next minute); ignores group chats, other bots, and plain non-command text; unknown `/cmd` replies politely.
- [worker/src/control.js](file:///C:/Users/mokaka/football-live/worker/src/control.js): Updated `webhook()` to handle both `message` and `callback_query`, keeping `/pause`, `/resume`, `/status` strictly owner-only (silently ignored for everyone else). Added `Private chat users: N` to `/status`.
- [scripts/setup_webhook.js](file:///C:/Users/mokaka/football-live/scripts/setup_webhook.js): Updated webhook `allowed_updates` to `['message', 'callback_query']` and configured `setMyCommands` for `all_private_chats` (5 member commands) and owner's private chat (member + 3 owner commands).

---

## Phase 3: Weekly private summary

- [worker/src/ops.js](file:///C:/Users/mokaka/football-live/worker/src/ops.js): Added `buildWeeklyText()` and `weeklyReport()` covering the previous 7 full UTC days:
  - Messages & edits per bot, plus per-bot match load.
  - Goal delay: average, median, and slowest.
  - Delivery: recovered late sends, failed, unknown.
  - Alerts fired.
  - CPU-limit stops & cut-off sender runs.
  - D1 peak reads/day and writes/day (from `daily_usage`, saved automatically by `Clock.record()` on UTC midnight rollover).
  - GitHub workflow runs OK / failed.
  - Private command count & active/total users.
  - Poll participation (posted, closed, total votes).
  - 1-line verdict: `✅ All healthy` or `⚠️ Check: ...`.
- [worker/src/index.js](file:///C:/Users/mokaka/football-live/worker/src/index.js): Added `Runner.weekly()` and scheduled it in `Clock.extras()` every Monday ~07:45 EAT (`04:45–09:00 UTC`).
- Example weekly summary preview sent privately to the owner (`#134`).

---

## Phase 4: Backup alert path & heartbeat

- [worker/src/store.js](file:///C:/Users/mokaka/football-live/worker/src/store.js): Added `recordUndelivered()`, `flushUndelivered()`, and `safeTellOwner()`. When a private alert/report fails to reach the owner, it is saved to `undelivered_alerts`. When delivery succeeds again (or on the 15-min `Clock.extras()` check), all missed alerts are combined into one `📬 Missed alerts (N):` message and cleared.
- [worker/src/sender.js](file:///C:/Users/mokaka/football-live/worker/src/sender.js) & [worker/src/ops.js](file:///C:/Users/mokaka/football-live/worker/src/ops.js): Routed private outage/recovery/unclear alerts and daily/weekly reports through `safeTellOwner()`.
- [worker/src/index.js](file:///C:/Users/mokaka/football-live/worker/src/index.js): Writes `heartbeat` (`unixepoch`) to `settings` once per minute inside `Clock.alarm()` (even when idle).
- [actions/daily.mjs](file:///C:/Users/mokaka/football-live/actions/daily.mjs): Fails the workflow run (triggering a GitHub email) if `undelivered_alerts` contains any rows.
- [actions/heartbeat.mjs](file:///C:/Users/mokaka/football-live/actions/heartbeat.mjs) & [.github/workflows/heartbeat.yml](file:///C:/Users/mokaka/football-live/.github/workflows/heartbeat.yml): Independent GitHub Actions workflow running every 30 minutes (`*/30 * * * *`) + `workflow_dispatch`. Fails if the heartbeat is missing or older than **20 minutes**, or if undelivered alerts are waiting in D1. Includes 60-day schedule keep-alive.

---

## Verification & load impact

- [worker/test/extras.mjs](file:///C:/Users/mokaka/football-live/worker/test/extras.mjs): Added 5 test suites covering member commands (`/help` visibility, `/live`, `/next`, `/table`, `/topscorers` + 10-min cache, callbacks, privacy hash), 10/min rate limiting, weekly summary metrics & verdict, failed-delivery recording + combined flush on recovery, and heartbeat freshness/staleness checks.
- [worker/test/daily.mjs](file:///C:/Users/mokaka/football-live/worker/test/daily.mjs): Added tests for `pollPayload` and `pollResultText`.
- `audit_replay.mjs` (21 matches, 23 comps): max subrequests/run **11** (limit 50), 0 errors, 0 refused, 0 bad texts; SQLite rows changed **7,511** (+745 for the once-per-minute heartbeat across 12.5h → ~+2,880 D1 `rows_written`/day = **+2.9%** of the 100k free limit).
- Pinned guide updated in General (message `30`) with polls and `@jaqcusgeneralbot` instructions.

---

## Live deployment & checks
- **Deployed**: Friday 18 December 2026, **12:41 EAT** (09:41 UTC) — 6h 04m before the 18:45 EAT cutoff.
- **Worker version**: `f4f3236a-b458-45f4-b664-bdfd0888be10` (167.54 KiB / gzip 48.12 KiB, startup 6 ms).
- **D1 migration**: `0008_extras.sql` applied cleanly (7 commands, 2.33 ms).
- **Webhook & menus**: `allowed_updates: ['message', 'callback_query']`, member menu set for `all_private_chats`, owner menu set for owner's private chat.
- **Full `npm test`**: all unit tests + 53 match replays passed (`all ok`).
