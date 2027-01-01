# Football Live

Free Telegram live-football bot. The owner plans, Claude codes.

## AI agent rules

- Read this file first. Before changing code, read the files you will change and their tests, and say in one line what you found.
- Run `scripts/verify.ps1` (Windows) or `scripts/verify.sh` before every PR and paste its PASS/FAIL table, with the line `verify: PASS`, in the PR and in the final report. A PR without a full PASS is not ready. `-Quick` runs lint and tests only and is not enough for a PR.
- Full verify runs: a syntax check, every Worker test (`npm test`, side by side), a Worker build without deploying and a printed preview of the daily posts. It stops at the first failure and sends nothing.
- Never claim a check passed that you did not run.
- Never print, log or commit secrets. Dry-run before anything goes live.
- If you find something else broken, fix it and list every change in plain words.
- The tests need `data/samples`, which is kept out of git: work in the main folder, or copy it into your worktree.

## Working rules
- Every change is dry-run tested before it goes live.
- Never print, log or commit any token. Mask them: first 6 chars + `***`. Telegram URLs contain the token, so never log a request URL either.
- If something else is found broken, fix it, then list every change in plain words in the final summary.
- The repo is PUBLIC: `.env`, `.dev.vars` and `data/` must never be tracked. Check `git status` before each push.
- 100% FREE, no paid plans, ever.

## Plan

### Telegram
- Supergroup with Topics on. 6 bots, all admins: General, Premier League, La Liga, Serie A, Bundesliga, Ligue 1. Only bots post; members are read-only.
- Topics (created by the General bot, IDs in `config/topics.json` and D1 `settings`):
  - Per top-5 league, a main topic: kickoff, goals, red cards, VAR, ET, penalties, HT, FT, lineups, tables — plus that country's domestic cups & super cups (labelled, e.g. `🏆 FA Cup`).
  - Per top-5 league, a "🎙 <League> Live" topic: key moments every 2-3 min, up to 5 min when busy, plus live penalty shootout kicks.
  - UEFA: `🏆 Champions League` (1591) + `🎙 Champions League Live` (1592); `🇪🇺 Europa & Conference` (1593) + `🎙 Europa & Conference Live` (1594) (Europa vs Conference labelled).
  - Internationals: `🌍 Internationals` (1595) + `🎙 Internationals Live` (1596) (only active competitions with fixtures in the next 12 months; friendlies filtered to senior national A teams).
  - General: daily overview, big moments, live board edited every 5 min (and after goals), day results, Monday round-up, rare notices.
- Bot error alerts go privately to the owner, not the group.

### Data
- ESPN public JSON: `site.api.espn.com/apis/site/v2/sports/soccer/{league}/scoreboard` and `/summary?event=ID`.
- Competitions (23 total, defined in `worker/src/competitions.js`):
  - Top 5 leagues: `eng.1`, `esp.1`, `ita.1`, `ger.1`, `fra.1`.
  - Domestic cups (in each country's league topics, handled by that country's league bot): `eng.fa`, `eng.league_cup`, `esp.copa_del_rey`, `esp.super_cup`, `ita.coppa_italia`, `ita.super_cup`, `ger.dfb_pokal`, `fra.coupe_de_france`, `fra.super_cup` (Trophée des Champions).
  - UEFA (shared bots): `uefa.champions`, `uefa.europa`, `uefa.europa.conf`. Stable pinned table owners: UCL → `eng.1`, UEL → `esp.1`, UECL → `ita.1`.
  - Internationals (shared bots): `uefa.nations`, `uefa.euroq`, `concacaf.nations.league`, `caf.nations_qual`, `afc.asian.cup`, `fifa.friendly` (senior A teams only).
- **Bot assignment rule**: NO NEW BOTS (always the existing 6). Domestic cups use their country's league bot. Shared competitions (UEFA & internationals) assign each newly seen match to the least-busy league bot in the ±90 min (3-hour) window around kickoff, avoiding bots whose own league is playing then. Stored in `matches.bot` (migration `0007_competitions.sql`) and **never changed**. `posted_events.league` and `sent_log.league` always store the **bot queue**; cross-topic routing uses `<topicGroup>:<main|live>` in `telegram_chat_thread`.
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
- Layout (approved by the owner 22 December 2026): one main fact per line, the most important first, because a phone notification shows only the start. Brackets hold short extras only (points gap, last meeting date, league position, penalties or AET, aggregate, own goal, penalty, second yellow). Never join facts with " | ", " · " or " — ", never use `<br>` in a rich message: a heading, then one `<li>` or `<p>` per fact. A score stays on one line, tables stay tables, long lists stay in "Show more" blocks.
- The rule is code: `worker/test/style_rule.mjs`. Every message any test sends goes through it, and `worker/test/style.mjs` builds all 74 message types from real matches (`messages.mjs`, `real_matches.json`). A new message type goes into `messages.mjs` too.
- Code that reads message texts: the first line of a key-moments message is its header and a cup or UEFA match has its competition alone on line 2 (`joinMoments`, `newHeader`, `markLate`, `countMoments`); `checkCupNightPost` and `stripTable` look for the exact headings `<h4>📊 Table</h4>` and `<h4>🏆 cup</h4>`; daily.mjs looks for "still playing"; sender.js treats a text that starts with `<h3>` as rich.
- Day results posted while a match is still on are finished by deleting that post and sending the final one as a new silent message. Never edit it: Telegram accepts the General bot's edit of a rich group post but turns every badge into a plain 🇬🇧 (tested 1 January 2027). The `:open` row in `daily_posts` stays until the final post is out. Custom emojis are never switched off: each message tries its badges.
- Score lists with club badges (General scores board, day and night results) are built by `badgeScore()` in `worker/src/badges.js`: an en space (`GAP`) between badge, team, score, team and badge, because Telegram collapses double normal spaces in rich messages. One match per line, a blank line between competitions.
- Always name the match. Every event shows its minute, except kick-off and half-time.
- Team names are ESPN's `shortDisplayName` everywhere (matches.home_short/away_short); short codes only if a message gets too long. Table headers are the exception: always 3-character codes, also in future tables. Codes come from `config/team_codes.json` (by ESPN team ID); rules and fallback are in `worker/src/codes.js`. New teams each season: the owner is told once, then add them to the map. `results` keeps the full names.
- Telegram rich messages for lineups, HT, FT and daily posts. Goal alerts are ordinary messages so the notification shows everything: "⚽ GOAL! <team>", score with the scoring side bold, minute and scorer, then "🅰️ <assist>" by edit.
- Key moments: one bold match header per message, then one line per moment starting with the minute. Icons: 🧤 save, 😮 near miss, 🥅 woodwork, 🔄 sub (⬆️ in ⬇️ out), 🟨 booking, 🚑 injury.
- VAR ruled-out goal = reply "🚫 NO GOAL!" + original edited to strikethrough and "❌ Ruled out by VAR". Scorer corrections = edit.
- Live topic order: older key moments, then the goal / red card, then newer ones. Anything older than what Live already shows carries ⏪.
- A line "VAR Checking: ..." is no decision and is not posted; ESPN rewrites the same line (same ID) when the decision is made.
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
- `worker/src`: competitions.js (23-competition config, bot/topic rules), index.js (clock: all live comps every tick, non-live due comps rotated FIFO up to 12 total/tick, 1-min D1 heartbeat, daily usage rollover, Monday weekly summary, self-calls), core.js (one competition check, one summary, shared bot assignment), engine.js (match logic incl. ET/penalties/aggregate/upsets, no I/O), format.js (all message texts), espn.js (supports `day` and `list` calendars + `shootout` + `ft90`), store.js (D1, fills the per-bot queue with cross-topic routing, backup `undelivered_alerts` queue), sender.js (sends the queue per bot: limits, priority, merging), control.js (webhook for owner + member commands + `callback_query`, first match report, `/results`), commands.js (private-chat menu: one router, every screen edited in place, 10-min cache, rate limits, hashed-ID privacy; see "Private chat menu" below), ops.js (GitHub dispatch, daily health report, Monday weekly summary), table.js (league + 36-team UEFA tables), telegram.js (group messages blocked unless DRY_RUN is exactly "false").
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

## When ESPN blocks us (HTTP 403; since 22 December 2026; tests in `worker/test/blocked.mjs`)
- Blocks came in bursts of up to 9 minutes (13 to 21 December), for several leagues at once. In a burst most checks fail, some work.
- `getText()` in espn.js: the second try goes to `site.web.api.espn.com`, ESPN's own second address with the same data; after a 403 it first waits 1 to 3 random seconds. In `espn_log` a failure there ends with "(second address)", so it can be seen whether both are blocked together.
- The 30 s checks of live matches never slow down. Only a league with no match live, due to start or waiting for its full-time message waits 2 minutes after a 403 (`BACKOFF` in core.js), never past a kick-off.
- `watch.js`: 3 minutes without a good scoreboard while a match is live (or should have started) = one private alert, and one when it works again.
- The Clock gives each run the time of the last good scoreboard. After a gap of 2 minutes or more, goals and red cards found for the first time are posted once, in order and with ⏪, however old. Without a known gap (late start) those older than 15 match minutes stay silent as before.
- Good checks are not logged (that would cost a D1 write every 30 s), so audits infer them from the missing failures.

## Known issues
- Early-round/lower-division domestic cup matches (e.g. Coupe de France early rounds) may have sparse ESPN summaries (`keyEvents: 0, commentary: 0, rosters: 0`); scoreboard score/goals still work.
- All 28 AFC Asian Cup 2027 January fixtures currently carry `STATUS_POSTPONED` in ESPN.
- Untested in a live match yet: extra time, penalty shootouts, two-legged aggregate, cup upsets, UEFA 36-team pinned tables auto-updating on live FTs, and 18-match simultaneous UCL night (all dry-run tested on archived ESPN data).

## General topic, tables, alerts and daily posts (details in REPORT_PHASE4_6.md)
- Daily posts run on GitHub Actions (`.github/workflows/daily.yml`, `actions/`), every 15 minutes: whatever is due and not in `daily_posts` is posted. Never send without claiming the key there first. They share format.js, espn.js, table.js and telegram.js with the Worker, so changes there affect both.
- Repo variables: `DAILY_POSTS` (on/off switch), `DRY_RUN` ("false" = group, anything else = private previews), `START_DAY` (nothing older is posted), `ANIMATED_EMOJI` (`"true"` enables Telegram animated match icons + `futbol_icon` #018 assist boot; anything else uses normal emojis), `CLUB_BADGES` (`"true"` enables verified club badges mapped by global ESPN team ID when both clubs have one; anything else omits badges). `node actions/daily.mjs --preview A1,A2 --at 2026-12-12T08:05+03:00 --print` shows posts without sending.
- Worker switches: `ANIMATED_EMOJI` and `CLUB_BADGES` are also set under `vars` in `worker/wrangler.jsonc` so deploys never wipe them. To turn either off: set it to `"false"` in `worker/wrangler.jsonc` (and redeploy `worker/`) and set the matching GitHub repo variable to `"false"`. Both default to off in code when unset.
- A match day is ESPN's US Eastern day: it changes at 07:00 or 08:00 Dar es Salaam time.
- The Worker has a sixth queue, `general`, for the General bot (big moments, scores board). Other queues are the league bots'.
- Pinned table: key `table:<league>` in posted_events, posted once ever and then edited. Scores board: key `board:<day>`, one message per match day, edited every 5 min and right after a goal (30 s apart at least).
- The Clock object keeps everything it remembers under `mon`; alert rules are pure logic in `watch.js`. ESPN errors are never alerted directly, only through those rules.
- While paused, skipped edits keep their text: `/resume` sends those whose message is already in the group. New posts from the pause stay skipped.
- `worker/src/ops.js`: the Clock starts the daily-posts workflow every 15 minutes through the GitHub API (needs the Worker secret `GH_DISPATCH_TOKEN`; without it nothing is started and GitHub's own cron is the only timer), and sends the owner a private health report at 07:30. Both run in the Clock's `extras()`, outside the match minute.
- The guide text is in `scripts/lib/guide.js`; `node scripts/setup_topics.js guide --live` edits the pinned message.
- `GET /results` is a read-only feed for the owner's prediction project (header `X-Results-Token`). Default returns only the 5 top leagues (backward compatible). Each row also includes `"competition"` (human-readable name). Pass `?all=1` to include cups, UEFA, and internationals. Do not change existing field names without asking.

## Private chat menu (since 21 December 2026; `worker/src/commands.js`, tests in `worker/test/menu.mjs`)
- `/start`, `/help`, `/menu` and any plain text open the main menu: 🔴 Live · 📅 Next · 📊 Tables · ⚽ Top scorers · ℹ️ Help (+ ⚙️ Status for the owner). Typed `/live`, `/next`, `/table pl`, `/topscorers laliga` open the same screens as a new message.
- Every button tap edits the same message in place. Every screen but the main menu has ⬅️ Back (to the screen it came from) + 🏠 Menu. One router: `render()`; callback data `m:menu|help|st`, `lv:<f>`, `lv:m:<event>:<f>`, `nx`, `nx:<t|m|w>:<f>:<page>`, `tb:menu|cat:<id>|s:<slug>`, `sc:menu|cat:<id>|s:<slug>`; old `table:<slug>` and `scorers:<slug>` still work (`normalize()`). Keep all callback data under 64 bytes.
- Edits: "not modified" is ignored (call() returns ok); a message that cannot be edited (too old, deleted, plain → rich) gets a fresh message; a 5xx/timeout gets nothing more (it may have worked).
- Live minute: `matches.clock` is only saved when the row changes, so `liveMinute()` adds the minutes since `updated_at`, capped at 45'+/90'+/105'+/120'+.
- 📅 Next reads the matches table (today and tomorrow only) plus `cmd_cache` keys `week:<slug>`, filled at most hourly by `actions/fixtures.mjs` (step in `daily.yml`, ESPN scoreboard *header* endpoint, which accepts a date range: 23 calls). A match the matches table knows always wins. 10 per page; tabs Today / Tomorrow / Next 7 days are EAT days.
- Rate limits: typed commands 10/min per chat (key = chat hash); button taps 30/min (key = `<hash>:b`), counted only for screens that read ESPN or D1 (`loadsData()`); menus, categories and help are free. Owner exempt. Over the limit: one notice (typed: message, tap: toast), then silence for that minute.
- Errors: if ESPN or D1 fails, the screen shows "⚠️ Couldn't load right now" with 🔁 Try again (same callback) + 🏠 Menu. A stale cached table is shown rather than an error.
- ℹ️ Help's "Open the group" button uses the Worker secret `GROUP_LINK` (invite link; also in `.env`, never in the repo). Command menus: `node scripts/set_commands.mjs --live` (only setMyCommands; `setup_webhook.js` uses the same list).

## Progress
- Phase 1 (setup + read-only checks): DONE 2026-12-12.
- Phase 2 (topics, D1, live Worker): DONE 2026-12-12.
- Phase 3 (go live): DONE 2026-12-12. LIVE, DRY_RUN is "false". Mirrored topics, owner commands, sending queue, private alerts. Details in REPORT_PHASE3.md.
- Phase 3.6 (message improvements, idle reads): DONE 2026-12-12. Details in REPORT_PHASE3_6.md.
- Phases 4-6 (daily posts, General topic, pinned tables, alerts, break mode, results feed): DONE and live 2026-12-12. Details in REPORT_PHASE4_6.md.
- Audit of the first matchday: DONE 2026-12-13. REPORT_AUDIT_2026-12-12.md.
- Fix round after the audit (Live order, 30 s checks, faster moments, late corrections, records): DONE and live 2026-12-13, 06:23. REPORT_FIX_2026-12-13.md.
- Sending recovery (retry, message-number check, one alert per outage): DONE and live 2026-12-14.
- Multi-competition upgrade (Phases 0–7: break mode + 2× Boxing Day test, 23-competition framework & shared bot assignment, domestic cups with ET/penalties/aggregate/replays/upsets, UEFA with 36-team tables, internationals, General/status/health/feed, 6 new topics): DONE and live 2026-12-18 (see `REPORT_UPGRADE.md`).
- Extras (Phases 1–4: daily "Who wins?" big-game polls, public private-chat commands on `@jaqcusgeneralbot` with 10-min cache & rate limit, Monday weekly private summary, backup alert path via `undelivered_alerts` + 1-min heartbeat + `.github/workflows/heartbeat.yml`): DONE and live 2026-12-18 (see `REPORT_EXTRAS.md`).
- Private chat menu (one navigation system, Live with match cards, Next with tabs/paging/7-day cache, Tables/Top scorers categories, Help, owner Status, tap/command rate limits, error screens, /menu): DONE 2026-12-21.
- NEXT: audit 13 December: confirm the 30 s checks in a real match (`posted_at` and `espn_log.at` on half minutes) and that `daily_posts.text` is filled; neither was seen live yet. Check CPU and `espn_log` after a busy matchday; then decide about 20 s checks and about taking goals from the summary.
