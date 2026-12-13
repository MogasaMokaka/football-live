# Fixes after the audit of 12 December

Deployed Sunday 13 December 2026, 06:23 Dar es Salaam time, 8 hours before the first kick-off. DRY_RUN stayed "false".

## Result: yesterday replayed with the old and the new code

The whole match day (21 matches, up to 9 at once) was replayed on the PC through the real Clock, league, summary and sender code (`scripts/audit_replay.mjs`). Each event appears when the live logs say ESPN published it. The old code was replayed too, to check that the replay is realistic.

| | Really happened | Old code, replayed | New code, replayed |
|---|---|---|---|
| Out of order in Live, without a sign | 37 | 37 | **0** (9 lines marked ⏪) |
| Goals: median / average | 93 / 94 s | 92 / 91 s | **70 / 74 s** |
| Key moments: median / average | 208 / 217 s | 198 / 208 s | **139 / 145 s** |
| Half-time, median | 78 s | 76 s | **67 s** |
| Full-time, median | 66 s | 65 s | **44 s** |
| Key moments never posted | 21 of 465 | – | **2** |
| Posted after HT/FT | 0 | – | 0 |
| Goals or red cards missing | 0 | – | 0 |
| Shortest time between board edits | about 5 min | 297 s | 28 s (right after goals) |

What the replay cannot know:
- The exact second ESPN published something. Only the minute is known, so events are spread evenly over it.
- ESPN's delay for key moments is set to 105 s, which brings the old code close to the real figures.
- Text that ESPN rewrote later appears in its final form. The "2 never posted" is therefore too good; expect a few more.
- Line-ups: the replay uses a random time inside the known 5 minutes, so it shows no reliable change. By calculation the wait for our next check drops from 2½ to 1 minute on average.

## What changed

**1. Order in the Live topics**
- The main topic gets a goal or red card at once, as before.
- The Live copy waits for the details read at that same check, normally 1–2 seconds. Older moments go out first, then the goal, then newer moments. It may therefore already show the assist.
- If ESPN gives no details, the Live copy goes out anyway after one short try (9 seconds at most).
- VAR decisions are sent with goal priority and no longer wait for the next key-moment message. A penalty decision comes before the penalty goal.
- VAR decisions now also go to the **main topic**: penalty given, no penalty, no red card, goal stands. Exception: a penalty decision is left out there if its goal is already posted.
- Lines are sorted by match minute including stoppage time, then by ESPN's time.
- Anything older than what Live already shows gets a ⏪ after the minute, or in front of a goal.

**2. Faster checks**
- Every 30 seconds for a league with a live match, every 60 seconds otherwise.
- Rules that counted checks now count seconds: a goal missing from the board is removed after 170 s, a red card after 55 s. The same goes for repeat looks for assists, the gap between key-moment messages (85 s, was 160 s) and the error-spike alert.

**3. Key moments**
- Up to 3 matches per league are read each minute, each in its own run.
- More than 5 lines become a second message. Nothing is cut.
- A shot that ESPN first calls a plain miss and later a near miss is now posted. Before, it was lost.
- Plays up to 15 minutes old are still posted (was 6), with ⏪ if late.

**4. Line-ups:** checked every 2 minutes from 75 minutes before kick-off.

**5. Scores board:** also edited right after a goal, at most once per 30 seconds. It counts a goal as soon as ESPN lists it, even if ESPN's score is still the old one.

**6. Late corrections:** every match is checked again 30 minutes and 2 hours after full-time. Changes edit the full-time message in both topics and the results row. If ESPN fails, it tries 3 more times. Yesterday's Ipswich message and row were corrected this way at 06:25 (14 shots → 13).

**7. Records:**
- New table `espn_log`: when the scoreboard and the details first showed each goal, with ESPN's clock, and every failed ESPN request, even if the second try worked.
- The text of daily posts is kept in `daily_posts.text`.

**Also changed**
- With a full queue, older Live moments could have gone out before a goal in the main topic. Found by a test before going live; the main topic now always goes first.
- "Goal stands" is never posted before the goal itself.
- `/status` shows how often scores are checked.
- `start_clock.js` can re-check finished matches: `node scripts/start_clock.js <event ID>`.
- Key-moment scores: a message before a goal shows the score before that goal.

## Free limits

| | Yesterday | Today, estimated | Free limit a day |
|---|---|---|---|
| D1 rows read | about 68,000 | about 115,000 (2.3%) | 5,000,000 |
| D1 rows written | about 15,500 | about 22,000 (22%) | 100,000 |
| Checks on a match day | 745 (replay) | 1,269 (replay) | far below 100,000 requests |
| Most subrequests in one run | 10 | 11 | 50 |
| Telegram calls | 783 (replay) | 867 (replay), none refused | 18 a minute per bot |

The estimates scale yesterday's real use, which included setup work, by the replay's increase.

CPU: each match details run and league check is still its own run, so the 10 ms limit applies to each one separately. Checking more often does not make a run heavier.

## Tests

- All existing tests, plus 13 new ones in `worker/test/live.mjs`.
- 53 match replays, each done twice: all correct.
- Tests changed on purpose: Live copies may start with the assist, older Live moments go before their goal, and the replays use 30-second checks.

## Checked live

- 06:24: `/status` answers. CPU 4 ms.
- 06:25: late check 7 ms, sending 6 ms, league checks 0–2 ms.

Not checked yet, left for the audit of 13 December:
- The 30-second checks in a real match. In `espn_log` and `posted_events` (`posted_at`), times should fall on both the full and the half minute. The owner looks at `/status` during Lazio v Roma (14:30): it should say "Checking scores every 30 seconds".
- The saved text of the daily posts (`daily_posts.text`), first due at 08:00.
- CPU with several live matches.

## Known limits

- About 1 minute of ESPN's own delay stays.
- A moment ESPN publishes after our half-time or full-time message is not posted. These messages are now faster, so this can happen slightly more often.
