# Phase 3 report

Live since 12 December 2026, about 04:20 EAT (DRY_RUN is "false").

## What goes where
- Main and Live topics: kick-off, goals, assist and scorer corrections, red cards, VAR ruled-out goals, half-time, full-time.
- Main only: line-ups, postponed/abandoned notices.
- Live only: key moments.

Each copy has its own row in `posted_events` (the Live copy's key ends in `@live`) and its own message ID, so edits and replies reach both.

## Owner controls
Private chat with the General bot. The webhook checks Telegram's secret header, then answers only the owner's private chat. Everyone else is ignored.
- `/pause`: stops group messages, even between two messages of a batch. Waiting messages are skipped. Matches are still followed.
- `/resume`: new events only. Nothing from the pause is posted. If a goal posted before the pause is corrected during it, that correction is skipped too.
- `/status`: state, live matches, messages sent today, last ESPN fetch, D1 use, errors.

Private error alerts and command replies still arrive while paused. D1 use is counted by the bot itself, so scripts run by hand are not included.

## Sending
- Every message first goes into a queue in D1. Each league has its own sender (a Durable Object alarm) that sends 3 messages per run, then starts a fresh run.
- At most 18 calls per 60 seconds per bot, edits included, about 1.1 seconds apart. Line-ups and HT/FT stats stop at 15, key moments at 12, so places stay free for goals and red cards.
- Order: goals, red cards, VAR; their corrections; kick-off, HT, FT; line-ups; HT/FT stats; key moments.
- Waiting key moments of one match are joined. After 10 minutes they are dropped. Nothing else is dropped for age.
- A correction to a message still waiting is put straight into it.
- 429: the bot stops for as long as Telegram asks, then continues.
- If the connection breaks and it is unclear whether a message arrived, it is not sent again (no duplicates) and the owner is told. This is the one case where a goal could be missing.

## Alerts
Sent privately. The same error at most once per 30 minutes. Stored in the `errors` table.

## Tests
- 53 real matches replayed twice each: once logged, once "sent" to a stand-in Telegram with a 20 per minute limit. Both topics end with the right text, no duplicates, no refusals. About 38 Telegram calls per match.
- 21 further cases: busy minute, 429, rejected message, lost connection, pause and resume mid-match, strangers' commands, corrections in both topics, first match report.
- Real group: posts, rich message, reply and edits in both Premier League topics through the real queue, then deleted.

## CPU on Cloudflare (limit 10 ms)
| Run | Seen |
|---|---|
| League minute, no match | 0-4 ms |
| Sender, 3-4 messages | 2-8 ms |
| /status | 4 ms |

An earlier version that sent 8 messages in one run used 11 ms, which is why the senders were split. Real play with several matches at once has not been measured yet.

## First match report
Sent once, privately, about 10 minutes after Levante v Alavés ends: messages sent, errors, D1 use, and whether any run was stopped at the CPU limit. It cannot give the maximum CPU: a Worker cannot read its own CPU time. To see it, run `npm run tail` in `worker/` during a match, or open the Worker's metrics in the Cloudflare dashboard.

## Reviewing
    node scripts/d1.js "SELECT time, thread, kind, text FROM sent_log ORDER BY id"

Times are UTC (add 3 hours).

## To go back to dry run
Set `DRY_RUN` to "true" in `worker/wrangler.jsonc` and run `npm run deploy` in `worker/`. For a quick stop, use /pause.

## Still open
1. ESPN's real delay during live matches is unknown.
2. Not built yet: General topic posts, live board, tables, GitHub Actions posts.
