# Football Live

Free Telegram live-football bot. The owner plans, Claude codes.

## Working rules
- Every change is dry-run tested before it goes live.
- Never print, log or commit any token. Mask them: first 6 chars + `***`. Telegram URLs contain the token, so never log a request URL either.
- If something else is found broken, fix it, then list every change in plain words in the final summary.
- The repo is PUBLIC: `.env`, `.dev.vars` and `data/` must never be tracked. Check `git status` before each push.
- 100% FREE, no paid plans, ever.

## Plan

### Telegram
- Supergroup with Topics on. 6 bots, all admins: General, Premier League, La Liga, Serie A, Bundesliga, Ligue 1. Only bots post; members are read-only.
- Topics (created in a later phase by the General bot):
  - Per league, a main topic: kickoff, goals, red cards, HT, FT, lineups, tables.
  - Per league, a "🎙 <League> Live" topic: key moments every 2-3 min, up to 5 min when busy.
  - General: daily overview, big moments, live board edited every 5 min, day results, weekend round-up, rare notices.
- Bot error alerts go privately to the owner, not the group.

### Data
- ESPN public JSON: `site.api.espn.com/apis/site/v2/sports/soccer/{league}/scoreboard` and `/summary?event=ID`.
- Leagues: eng.1, esp.1, ita.1, ger.1, fra.1.
- Backups: football-data.org free (delayed results/tables), TheSportsDB free (badges, optional).

### Live engine
- Cloudflare Worker, one run per league every 30 s while it has a live match, every 60 s otherwise. The timer is a Durable Object alarm, not a cron: the account's 5 free cron slots belong to other projects (do not touch them).
- Light scoreboard at every check for score, goals, red cards, KO/HT/FT.
- The heavy summary (~430 KB) is fetched only when needed: lineups ~1h before KO, after a goal (assist text), at HT/FT, and about once a minute for key moments (up to 3 matches per league per minute).
- Non-live posts (morning fixtures, nightly results, round summaries, top scorers) run on GitHub Actions (public repo).

### Database: Cloudflare D1
- Save only on change; indexes on match/event IDs.
- Tables: matches, posted_events (with Telegram message IDs), results (also read by the owner's separate prediction-model project), settings (topic IDs, pinned IDs).

### Messages
- Always name the match. Every event shows its minute, except kick-off and half-time.
- Team names are ESPN's `shortDisplayName` everywhere (matches.home_short/away_short); short codes only if a message gets too long. Table headers are the exception: always 3-character codes, also in future tables. Codes come from `config/team_codes.json` (by ESPN team ID); rules and fallback are in `worker/src/codes.js`. New teams each season: the owner is told once, then add them to the map. `results` keeps the full names.
- Telegram rich messages for lineups, HT, FT and daily posts. Goal alerts are ordinary messages so the notification shows everything: "⚽ GOAL! <team>", score with the scoring side bold, minute and scorer, then "🅰️ <assist>" by edit.
- Key moments: one bold match header per message, then one line per moment starting with the minute. Icons: 🧤 save, 😮 near miss, 🥅 woodwork, 🔄 sub (⬆️ in ⬇️ out), 🟨 booking, 🚑 injury.
- VAR ruled-out goal = reply "🚫 NO GOAL!" + original edited to strikethrough and "❌ Ruled out by VAR". Scorer corrections = edit.
- Live topic order: older key moments, then the goal / red card, then newer ones. Anything older than what Live already shows carries ⏪.
- VAR decisions (penalty, no penalty, no red card, goal stands) go to the main topic too (kind `var`), with goal priority.
- Nothing from a half is posted after that half's HT/FT message.
- No duplicate posts ever. No prediction picks in this group.

### Free limits
- Workers Free: 10 ms CPU per run, 50 subrequests per run, 5 cron triggers per account.
- D1 Free: 5M row reads/day, 100k row writes/day.

## Facts learned in Phase 1 (details in REPORT_PHASE1.md)
- ESPN rejects date ranges (`dates=A-B` gives HTTP 400). Use one `dates=YYYYMMDD` per call; the day is US Eastern. The default board can still show yesterday.
- Ruled-out goals appear ONLY in summary `commentary` as type `Deleted After Review`, never in `keyEvents` or scoreboard `details`.
- The type `VAR - Referee decision cancelled` does not mean a goal was cancelled (it also covers goals and penalties given). Always read the text.
- A second yellow is type `Red Card` with text starting "Second yellow card to".
- For own goals, `team` is the side that benefits; the text names the player's own club.
- Commentary `play.id` is not unique: a foul and its free kick share one. `sequence` is unique within a response.
- Abbreviations repeat across leagues (BRE = Brentford and Brest). Use team IDs as keys.
- Names inside ESPN text differ from `displayName` (Malaga/Málaga, Hamburger SV/Hamburg SV). Build names from `displayName`.
- ESPN's scoreboard is cached for up to about 10 s, so checking faster than that gains nothing.
- ESPN itself needs about 1 minute for goals and nearly 2 for key moments.
- Parse at most one summary per Worker run; give each league its own run.
- Telegram allows about 20 messages per minute in one group.

## Telegram rules
- Bots cannot see other bots' messages, not even as admins.
- Only the bot that sent a message can edit, delete, reply to or check it. The General bot cannot do this for league bots.
- Never trust the "OK" of a bulk delete (`deleteMessages`): it silently skips messages the bot cannot see. Delete one by one and verify each message with its own bot. `scripts/replay_cleanup.js` does this.

## How the Worker is built (details in REPORT_PHASE2.md)
- `worker/src`: index.js (clock and self-calls), core.js (one league minute, one summary), engine.js (match logic, no I/O), format.js (all message texts), espn.js, store.js (D1, fills the queue), sender.js (sends the queue: limits, priority, merging), control.js (webhook, owner commands, first match report), telegram.js (group messages blocked unless DRY_RUN is exactly "false").
- League and summary runs are separate self-calls through the `SELF` service binding; each gets its own 10 ms CPU (tested).
- Deploy with `npm run deploy` in `worker/`. It runs all tests first. Never deploy past a failed test.
- Every post and edit claims a UNIQUE `event_key` in posted_events before it is sent. Never bypass this.
- `scripts/start_clock.js` starts the clock if it stops. `scripts/d1.js "SQL"` queries the live database. `scripts/tail_stats.js` shows CPU from a saved tail.
- Sending: one Sender Durable Object per league, 3 messages per run because each costs about 1.3 ms of CPU. Never send in the league or summary run.
- Big events are mirrored to the Live topic with `@live` keys (store.js `withMirrors`). Edits and replies must always go through this.
- `/pause` marks messages as skipped; they must never come out later.
- The General bot has a webhook, so getUpdates does not work. `scripts/setup_webhook.js` sets it again; `scripts/test_webhook.js` tests it.
- `scripts/replay_show.js` replays finished matches into the group with the Worker's own code and an in-memory database (rehearsal unless `--live`). `scripts/replay_cleanup.js --live` deletes what it posted (IDs in `data/replay_log.jsonl`). Run neither during matches.
- `scripts/test_queue_live.js` posts real test messages in the group and deletes them. Do not run it during matches.
- ESPN goal clocks are capped at 45'/90' in stoppage time, so sort with `order()` in format.js, which uses the displayed minute. Half-time subs are shown as 45' with period 2; we show 46'.
- The Live copy of a goal or red card is held (`item.h` in the match state) until that check's summary is read (`release` in engine.js). If ESPN fails it goes out at once (`releaseLive`). `S.last` is the newest thing Live shows; it decides about ⏪.
- Never write rules that count checks, only seconds: the time between checks changes (30 s / 60 s).
- Late corrections: the Clock keeps `mon.late` (30 min and 2 h after full-time) and calls `runLate`: edits and the results row only, never new posts. By hand: `node scripts/start_clock.js <event ID>`.
- Table `espn_log`: first sight of each goal per source, and failed ESPN requests. `daily_posts.text` keeps the texts of daily posts.
- Audits: `scripts/audit_export.js`, `audit_analyze.mjs`, `audit_general.mjs`, `audit_details.mjs`. `audit_replay.mjs <src folder> <output folder> 105` replays an exported day through the code. Run it after changes to engine, sender or Clock.
- HT and FT wait for that minute's summary (`htWait`/`ftWait`), so the half's last key moments go first. If ESPN fails, they are posted after about 2 minutes without stats, and the stats are added by edit. Up to 3 such summaries run at once per league.
- A VAR card upgrade is written into the red card message (edit), never posted after it.
- All ordinary messages use parse_mode HTML, so every name must go through `esc()`.
- Idle leagues are not run: the Clock object keeps a `wake` time per league. After changing matches or fixture settings by hand, run `scripts/start_clock.js`, which clears it.

## When Telegram fails (since 14 December 2026; `sender.js`, `recover.js`, tests in `worker/test/outage.mjs`)
- On 13 December Telegram answered only the Bundesliga bot with 502 for 1.5 hours. One bot can fail while the others work.
- `call()` has four answers: ok, retry (certainly not posted: 429 or never connected), unknown (5xx, timeout, unreadable or lost answer), refused. A 5xx is never proof that nothing was posted.
- After a failure that bot's whole queue waits 15 s, 30 s, 60 s, then every minute. Before going on, the bot rewrites its newest message unchanged as a test. Edits are always repeated.
- An unknown post gets status `checking` and keeps its text. After 2 minutes the bot looks for it: group message numbers have no gaps, so an unexplained number is the only place it can be. Not there = sent again with ⏪ (column `late` keeps the sign in later edits). Unclear = status `unknown`, never sent again, owner told.
- Match posts older than 30 minutes and key moments older than 10 are left out and listed in a private alert.
- One alert after 5 minutes of failures, one when the bot works again. Reasons are in `errors` with keys `log:...`. Memory is in `settings`: `down:`, `hold:`, `check:` + league.
- Daily posts do the same: a `daily_posts` row with a text but no message ID is looked for by the next run. Message ID 0 = unclear.
- The bot finds its own messages by forwarding to the owner's chat, which fails with 403 for league bots. If the owner ever starts a league bot, such a check would briefly deliver a copy there (it is deleted at once).

## Known issues
- None open.

## General topic, tables, alerts and daily posts (details in REPORT_PHASE4_6.md)
- Daily posts run on GitHub Actions (`.github/workflows/daily.yml`, `actions/`), every 15 minutes: whatever is due and not in `daily_posts` is posted. Never send without claiming the key there first. They share format.js, espn.js, table.js and telegram.js with the Worker, so changes there affect both.
- Repo variables: `DAILY_POSTS` (on/off switch), `DRY_RUN` ("false" = group, anything else = private previews), `START_DAY` (nothing older is posted). `node actions/daily.mjs --preview A1,A2 --at 2026-12-12T08:05+03:00 --print` shows posts without sending.
- A match day is ESPN's US Eastern day: it changes at 07:00 or 08:00 Dar es Salaam time.
- The Worker has a sixth queue, `general`, for the General bot (big moments, scores board). Other queues are the league bots'.
- Pinned table: key `table:<league>` in posted_events, posted once ever and then edited. Scores board: key `board:<day>`, one message per match day, edited every 5 min and right after a goal (30 s apart at least).
- The Clock object keeps everything it remembers under `mon`; alert rules are pure logic in `watch.js`. ESPN errors are never alerted directly, only through those rules.
- While paused, skipped edits keep their text: `/resume` sends those whose message is already in the group. New posts from the pause stay skipped.
- `worker/src/ops.js`: the Clock starts the daily-posts workflow every 15 minutes through the GitHub API (needs the Worker secret `GH_DISPATCH_TOKEN`; without it nothing is started and GitHub's own cron is the only timer), and sends the owner a private health report at 07:30. Both run in the Clock's `extras()`, outside the match minute.
- The guide text is in `scripts/setup_topics.js`; `node scripts/setup_topics.js guide --live` edits the pinned message.
- `GET /results` is a read-only feed for the owner's prediction project (header `X-Results-Token`). Do not change its field names without asking.

## Progress
- Phase 1 (setup + read-only checks): DONE 2026-12-12.
- Phase 2 (topics, D1, live Worker): DONE 2026-12-12.
- Phase 3 (go live): DONE 2026-12-12. LIVE, DRY_RUN is "false". Mirrored topics, owner commands, sending queue, private alerts. Details in REPORT_PHASE3.md.
- Phase 3.6 (message improvements, idle reads): DONE 2026-12-12. Details in REPORT_PHASE3_6.md.
- Phases 4-6 (daily posts, General topic, pinned tables, alerts, break mode, results feed): DONE and live 2026-12-12. Details in REPORT_PHASE4_6.md.
- Audit of the first matchday: DONE 2026-12-13. REPORT_AUDIT_2026-12-12.md.
- Fix round after the audit (Live order, 30 s checks, faster moments, late corrections, records): DONE and live 2026-12-13, 06:23. REPORT_FIX_2026-12-13.md.
- Sending recovery (retry, message-number check, one alert per outage): DONE and live 2026-12-14.
- NEXT: audit 13 December: confirm the 30 s checks in a real match (`posted_at` and `espn_log.at` on half minutes) and that `daily_posts.text` is filled; neither was seen live yet. Check CPU and `espn_log` after a busy matchday; then decide about 20 s checks and about taking goals from the summary.
