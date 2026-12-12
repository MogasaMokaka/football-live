# Phase 2 report

12 December 2026. DRY_RUN is on: the Worker sends nothing to Telegram.

## Telegram
- All 6 bots have Manage Topics, Pin and Delete. All member permissions are off.
- 10 topics created by the General bot; a second run only verified them. Thread IDs (also in `config/topics.json` and the D1 `settings` table):

| League | Main | Live |
|---|---|---|
| Premier League | 8 | 9 |
| La Liga | 10 | 11 |
| Serie A | 12 | 13 |
| Bundesliga | 14 | 15 |
| Ligue 1 | 16 | 17 |

- Each league bot posted and deleted a test in its 2 topics, and the General bot did the same in General.
- Rich message (heading, box, expandable section): sent, edited and deleted successfully.
- The guide is posted and pinned in General (message 30).

## D1 database `football_live`
Tables: matches, posted_events, results, settings, dry_run_log. Columns added to the requested ones:
- matches: team IDs, and `state` (the engine's memory of goals, red cards and moments already handled).
- posted_events: `status` and `payload`, used to resend a message Telegram refused.
- results: `updated_at`.

`clock` is saved only together with another change, not every minute.

Usage on setup day, tests included (read at about 03:45): 1,787 rows read of 5 million, 426 written of 100,000.

## How it runs
1. A clock ticks once a minute and starts 5 league runs.
2. Each league run checks D1. If no match is live or within 75 minutes, it stops without calling ESPN.
3. Otherwise it reads the scoreboard (from 5 minutes before kickoff), sends any alerts and saves.
4. Then it starts at most one summary, in another separate run. Order: goal and red card follow-ups, HT/FT, line-ups, key moments.

Exception to "no ESPN calls when idle": each league refreshes today's and tomorrow's fixtures every 6 hours.

### The clock is not a cron
The account's 5 free cron slots are already used by other projects, so Cloudflare refused a sixth. A Durable Object alarm (free plan) re-arms itself every minute instead. It cannot overlap itself. If it ever stops: `node scripts/start_clock.js` (safe to repeat).

### Separate runs, tested
The Worker calls itself through a service binding. Cloudflare's docs do not say whether each call gets its own CPU limit, so it was tested with a temporary Worker, since deleted:
- one run needing about 50 ms was stopped at exactly 10 ms;
- straight after, 8 self-calls of about 5 ms each (about 40 ms together) all succeeded.

A service binding was chosen over self-fetch because it needs no public URL.

## CPU on Cloudflare

| Run | Typical | Highest seen |
|---|---|---|
| Idle league | 0-2 ms | 2 ms |
| League with a match (scoreboard) | 1-2 ms | 3 ms |
| Summary | 3-4 ms | 15 ms (once, completed) |

Measured with two matches finished the night before, not during live play. Boards with 4-5 matches have not been measured on Cloudflare yet. Cloudflare let the single 15 ms run finish, but it could stop one like it. Alerts are sent and saved before the summary starts, so only the extra detail would be late.

## Tests
`npm test` in `worker/`:
- 53 real matches replayed minute by minute: every goal, assist, red card and VAR ruled-out goal correct, no duplicates.
- 8 awkward cases: late scorer, corrected scorer, score flicker, board glitch, cancelled red card, postponed match, late key moments, and simulated live sending with Telegram refusing every fifth message.

The replays use finished-match data, so ESPN's real delay and any odd live behaviour are still unknown.

## Reviewing the logged messages
    node scripts/d1.js "SELECT time, league, thread, action, text FROM dry_run_log ORDER BY id"

Times are UTC (add 3 hours). Rich messages show their formatting tags.

## Problems / decisions needed
1. Review today's logged messages before DRY_RUN is turned off.
2. Goals appear only in each league's main topic, not repeated in the Live topic.
3. If sending fails without a clear answer from Telegram, the message is not resent: a missed post is preferred to a duplicate. The owner gets an alert.
4. Telegram's limit of about 20 messages a minute per group has not been tested with real traffic.
5. Not built yet: everything in General except the guide (fixtures, live board, big moments, results), league tables, and the GitHub Actions posts.
