# Audit of the first live matchday: Saturday 12 December 2026

Read-only. Nothing was deployed, sent, edited or deleted, and no data was changed. Written Sunday 13 December, about 06:00. All times are Dar es Salaam.

## 1. Summary

21 matches, 63 goals, 846 Telegram calls (messages, edits and pins), no errors recorded.

- **Nothing important was missed.** All 63 goals, all 3 red cards and the one ruled-out goal were posted, once each, with the right final score, scorer, assist and minute.
- **Goals arrive about 1½ minutes after they happen** (median 93 s, average 94 s). About 1 minute of that is ESPN, about 30 s is our once-a-minute check, and 1 s is sending.
- **The Live topics were often out of order:** 37 cases. 32 have one cause we can fix: the goal is posted before older moments.
- **Key moments are slow:** median 3 min 28 s.
- **General topic, tables and result posts worked.** Three small score delays on the live board.
- **Not measurable:** CPU time per run. See section 6.

Corrections to the examples you gave:
- **"Levante goal at 11', posted at 14'"** was not a goal. It was a near miss (Denis Suárez, 11') in the Live topic. The goal was at 5': it happened 16:06:19 and was posted 16:08:01 (102 s).
- **Kick-off posted 16:02** was 34 s late, not 2 minutes. The match really started at 16:01:27.
- **Line-ups at 15:05:** at 15:00 the bot checked and ESPN did not have them yet. ESPN published between 15:00 and 15:05.

## 2. Delays

How it is measured:
- **a, happened:** ESPN's own time for the play. It equals the real kick-off time plus the match clock.
- **b, seen:** recorded for every message (`posted_at`).
- **c, posted:** recorded (`sent_at`).

### Total, from happening to posted (c − a), in seconds

| Type | Count | Median | Average | Slowest |
|---|---|---|---|---|
| Kick-off | 21 | 53 | 64 | 113 (Nice v Lens) |
| Goal | 63 | 93 | 94 | 327 (Palmer, Man City v Chelsea 78') |
| Assist added | 37 | 126 | 133 | 237 (El Ouazzani, Angers 45'+1') |
| Red card | 3 | 135 | 116 | 148 (Sivera, Levante v Alavés) |
| Ruled-out goal (VAR) | 1 | 174 | 174 | 174 (Laurienté, Lecce v Sassuolo) |
| Half-time | 21 | 78 | 78 | 156 (Liverpool v Leeds) |
| Full-time | 21 | 66 | 61 | 116 (Nice v Lens) |
| Key moment | 441 | 208 | 217 | 516 (substitution, Stuttgart 41') |
| VAR line in key moments | 3 | 308 | 342 | 483 (Alavés penalty) |

- The Live topic copy comes about 1 s after the main one.
- Second slowest goal: 153 s. The Palmer goal was under VAR review: ESPN's text says "Goal awarded" after review. It did not appear on the scoreboard for over 4 minutes.
- For the ruled-out goal, ESPN gives the time of the goal, not of the decision. "NO GOAL!" came 1 minute after our goal message.

### Who causes the delay

The bot looks once a minute, so ESPN's exact publishing time is not known, only the minute in which it appeared. The ESPN column is a statistical estimate from all events together.

| Type | ESPN (average) | Waiting for our next check | Sending |
|---|---|---|---|
| Kick-off | 36 s | about 30 s | 1–2 s |
| Goal | 61 s | about 30 s | 1 s |
| Half-time | 45 s | about 30 s | 1–2 s |
| Full-time | 29 s | about 30 s | 1–2 s |

Key moments: sending takes 1 s. The rest is ESPN plus waiting for the match's turn, which the logs cannot separate. A match is read at most every 3 minutes and normally only one match per league per minute. The busiest league was the slowest: Bundesliga median 237 s, against 198 s in La Liga and Serie A.

### Line-ups

ESPN gives no publishing time, but the bot's check times are known (every 5 minutes from 70 minutes before kick-off).

- Posted 25 to 58 minutes before kick-off, median 52.
- The bot adds 0 to 5 minutes, about 2½ on average. The rest is ESPN.
- Latest: Cagliari v Venezia, 16:35, only 25 minutes before. ESPN did not have them at 16:30.

## 3. Correctness

### Out of order: 37 cases, all in the Live topics

| Cause | Cases |
|---|---|
| Goal or red card goes out first, older moments follow seconds later | 18 |
| Same, but the moments wait another 1–3 minutes because of the "one message per 160 s" rule | 14 |
| ESPN published or changed a line late | 4 |
| Goal held back by VAR (Palmer 78') | 1 |

Both known examples are confirmed:
- Alavés' VAR penalty (90'+6') was posted 18:04:01, after the 90'+12' goal at 18:03:01. ESPN was also late: the line was still missing in our 18:01 check, 5 minutes after the decision.
- 72' before 71' in La Liga Live: ESPN published the 71' booking late.

<details><summary>Full list</summary>

| Match | Posted late | After |
|---|---|---|
| Levante v Alavés | 18' woodwork (3 s apart) | goal 18' |
| | 49' save | goal 51' |
| | 71' booking | 72' substitution |
| | 90'+6' VAR penalty, 90'+10' booking | goal 90'+12' |
| Dortmund v Augsburg | 68' save | goal 69' |
| Cologne v RB Leipzig | 29' booking | goal 36' |
| | 70' save, 71' near miss, 71' two substitutions | goal 72' |
| Paderborn v Elversberg | 40' save | goal 43' |
| Stuttgart v Union Berlin | 34' booking | goal 37' |
| | 61' save, 63' two substitutions | goal 65' |
| | 70' two substitutions, 71' substitution, 73' near miss | goal 75' |
| Villarreal v Rayo | 79' substitution | red card 81' |
| | 87' near miss | goal 90'+1' |
| Málaga v Barcelona | 45'+2' booking | goal 45'+4' |
| | 79' substitution | goal 80' |
| Man City v Chelsea | 72' booking | goal 74' |
| | goal 78' (19 s apart) | 78' booking |
| Gladbach v Frankfurt | 78' booking | goal 79' |
| | 90' near miss (9 s apart) | 90' booking |
| Angers v Strasbourg | 45'+4' booking (5 s apart) | 45'+4' booking |
| | 67' substitution | 68' save |
| Brest v Troyes | 90'+7' VAR penalty, 90'+8' and 90'+10' bookings | goal 90'+10' |
| Le Havre AC v Le Mans | 16' near miss | goal 18' |
| | 68' booking, 68' substitution | goal 70' |
| Nice v Lens | 61' save | goal 64' |

</details>

**After half-time or full-time:** nothing was posted that belonged before it.

### Missing

- Goals: 0. Red cards: 0. Substitutions: 0.
- VAR decisions: 2 not posted, both on purpose. PSG 9' ("Other Decision Cancelled", too vague) and Man City 78' (goal given; the goal itself was posted).
- Key moments: 21 of 465 that ESPN shows now were never posted: 12 near misses, 5 bookings, 3 saves, 1 woodwork.
  - 3 bookings were not in ESPN's data while we followed the match (Levante 90'+14', Villarreal 45', Gladbach 90'+3').
  - 18 were read but left out. At least 5 were fresh enough to post, so ESPN most likely changed the text afterwards. A shot first described as a plain miss only later became "close". We do not store the first version, so this cannot be proven.
  - A few others in busy Bundesliga minutes were probably over our 6-minute age limit (Paderborn 83' and 84', Cologne 59').

### Dropped or merged

None. No message was dropped by the 10-minute rule and none were merged in the queue, because the queue never filled up.

### Duplicates

None. Brest v Troyes 63' shows the same Ajorque save twice, but ESPN lists two separate shots with identical text.

### Wrong data

- Final scores, half-time scores, scorers, minutes, own goals, penalties, line-ups: all 21 matches right. All 278 key-moment headers had the right score. Team names and codes are right.
- Full-time stats: 1 wrong number. Ipswich v Newcastle shows 14 shots for Ipswich; ESPN now says 13, changed after our last check (12 minutes after full-time).
- Half-time stats cannot be checked: ESPN keeps only the final numbers.
- 12 key moments we posted no longer match any ESPN line, because ESPN later changed the player, the type or the line itself. Example: Cagliari 55', posted as a save, now a near miss.
- The results feed for the prediction project: all 21 rows match ESPN.

### Edits

- No edit failed. Every assist that ESPN has is in the final message.
- 4 goals were first posted as "scorer to be confirmed". The name followed 1 minute later each time.
- ESPN changed its mind on assists, and we followed:
  - Levante 5': Mandi, then de la Fuente.
  - Málaga v Barcelona 33': Rodri, then Gerard Martín.
  - Levante v Alavés 56': assist shown, gone for 22 minutes, then back.
- VAR: the Laurienté goal was struck through and got its "NO GOAL!" reply, in both topics.

## 4. General topic and daily posts

**Live board:** posted 16:02, 105 edits, last at 00:56 as "🏁 Final scores" with all 21 results right.
- One gap over 5 minutes: 10 minutes from 16:52. The only live match was at half-time, so nothing had changed.
- 3 of 1,325 scores shown were one goal behind for 5 minutes: Gladbach 20:37, Man City 20:52, Nice 23:56. Most likely cause: ESPN lists the goal a moment before it raises the score, and the board uses the score.

**Big moments:** 5 posted, all correct. Checked against the rules for all 21 matches: none missing, none wrong.

| Time | Moment |
|---|---|
| 17:12 | Hat-trick, Petar Ratkov (Levante) |
| 18:03 | Late equaliser, Alavés 90'+12' |
| 18:06 | Comeback, Alavés from 3–1 down |
| 22:18 | Late equaliser, Man City 84' |
| 00:43 | Late goal, Troyes 90'+10' |

**Results**

| Post | Last full-time seen | Posted | After |
|---|---|---|---|
| Bundesliga | 22:25 | 22:45 | 20 min |
| Premier League | 22:35 | 23:00 | 25 min |
| Serie A | 00:39 | 01:00 | 21 min |
| Ligue 1 | 00:44 | 01:00 | 16 min |
| La Liga | 00:56 | 01:15 | 19 min |
| Day results | 00:56 | 00:30, corrected 01:00 | planned |

- All were started by the Worker's timer. GitHub's own timer fired once all day (23:02) and had nothing to do. Every run succeeded.
- The text of daily posts is not stored, so it could not be compared word for word. The same code run on ESPN's final data gives the right results.
- The morning fixtures and the overview went out at 08:01.

**Pinned tables:** all 5 match ESPN's standings now, every row. Updated about 3 minutes after each full-time. Betis v Racing took 15 minutes; the 3-minute check made no edit, probably because ESPN's table had not changed yet.

**Health report:** not sent yet; it is due at 07:30. It should say:

| | New | Edits |
|---|---|---|
| Premier League | 107 | 25 |
| La Liga | 125 | 56 |
| Serie A | 78 | 22 |
| Bundesliga | 149 | 42 |
| Ligue 1 | 117 | 18 |
| General | 8 | 106 |

Also: no errors, average delay 1 min 35 s over 67, slowest 5 min 27 s (Man City v Chelsea 78').

## 5. Limits and health

| Check | Result |
|---|---|
| Errors | 0 |
| Failed or repeated messages | 0 of 846 |
| Telegram 429 / retry_after | none |
| ESPN failures | no long outage (no alert). Single failures are not recorded |
| Longest wait of a goal in the queue | 4 s (main), 6 s (Live) |
| Longest wait of any message | 10 s (key moments, Cologne) |
| Most calls by one bot in 60 s | 7 (Bundesliga), limit 18 |
| Most calls by all bots in 60 s | 11, from 18:17 |
| D1, last 24 h | 68,213 rows read (1.4% of the limit), 15,478 written (15%). Includes Saturday's setup work and this audit |
| Subrequests | not logged. From the code, well under 50 per run |

**CPU: not measured.** The project's Cloudflare token may not read analytics, and I did not use a broader login to get around that. Indirect signs are good: no run was reported as stopped and no message was left half-sent. To see the numbers, open the Worker's metrics in the Cloudflare dashboard, or add "Account Analytics: Read" to the token. The busiest hours for D1 will be in the 07:30 report.

**Busiest minutes:** 18:09 and 18:17, 9 messages each, with 8 and 9 matches live. At 18:17 there were 2 Bundesliga goals (each in two topics), assists, key moments and the board. Everything went out within seconds.

## 6. Speed-up options

| Option | Expected gain | Worth it? |
|---|---|---|
| Check every 30 s while matches are live | Goals about 15 s faster on average (94 → about 77), up to 30 s in the worst case | **Yes** |
| Check every 20 s | About 20 s faster (94 → about 72), up to 40 s | Later, once CPU is known |
| Check faster than every 10 s | None: ESPN's scoreboard is cached for up to about 10 s | No |
| Send goals without the queue | Under 1 s | No |
| Read 2–3 matches per league per minute for key moments | About 20–40 s in busy leagues, and fewer moments too old to post | **Yes** |
| Check line-ups every 2 minutes | About 1½ minutes on average, 3 at most | **Yes**, cheap |
| Detect goals from the summary instead of the scoreboard | Unknown | Measure first |
| Other ESPN addresses | None found | No |

- **30 s stays free.** Yesterday's 9 live hours would mean about 1,080 checks instead of 540, against free limits of 100,000 Worker requests and 100,000 Durable Object requests a day. Each check is its own run, so CPU per run stays the same. D1 is only written on change.
- **30 s needs care.** Some rules count checks, not seconds. A goal that disappears is called "removed" after 4 checks and a red card "cancelled" after 2. At 30 s these would fire twice as fast and could wrongly remove a goal, so they must become time-based first.
- **Scoreboard or summary first?** The logs cannot say. 16 of 37 assists were in the summary in the same minute the scoreboard showed the goal, so the summary is at least sometimes as fast. The bot should record when each source first shows a goal.
- **Other addresses, tested on finished matches:** `site.web.api` returned the same size data. `sports.core.api` allows 10 minutes of caching, `cdn.espn.com` 3 to 5 minutes. Live matches may behave differently.
- **About 1 minute of ESPN delay remains** whatever we do.

## 7. Ranked fix list

| # | Fix | Importance | Effort | Risk | Expected gain |
|---|---|---|---|---|---|
| 1 | **Right order in the Live topics.** The main topic still gets the goal at once. The Live copy waits a few seconds for that minute's details, so older moments go first. The 160 s rule is skipped after a goal or red card. If ESPN is slow, the goal goes out after 10–15 s anyway | High | Medium | Low–medium | Up to 32 of 37 order mistakes |
| 2 | **Check every 30 s during live matches**, after changing the counting rules to seconds | High | Medium | Medium | Goals, red cards, kick-off, HT and FT about 15 s faster |
| 3 | **Key moments: 2–3 matches per league per minute** | Medium | Small | Low–medium (more CPU runs) | 20–40 s in busy leagues |
| 4 | **Record more:** first sight in scoreboard and summary, ESPN failures, text of daily posts. Let the token read CPU numbers | Medium | Small | Low | Answers the open questions, needed before 20 s |
| 5 | **Line-ups: check every 2 minutes** | Medium | Small | Low | About 1½ minutes |
| 6 | **Board score from our own goal list** | Low | Small | Low | No more 5-minute-old scores |
| 7 | **League results exactly 15 minutes after the last full-time**, not at the next quarter hour | Low | Small | Low | Up to 10 minutes |
| 8 | **Keep a shown assist for a few minutes if ESPN removes it** | Low | Small | Low | Fewer confusing edits |

Not worth fixing: the two identical Ajorque lines, stats ESPN changes more than 12 minutes after full-time, and moments ESPN rewrites later.

Suggested order: 1, 4, 5 and 6 together, then 2 and 3 after one matchday of CPU numbers.

## 8. Today, Sunday 13 December: 19 matches

| Time | Matches |
|---|---|
| 14:30 | Lazio v AS Roma |
| 16:00 | Atlético v Valencia |
| 17:00 | Arsenal v Bournemouth, Brighton v Everton, Sunderland v Nottm Forest, Inter Milan v Torino, Lorient v Lille |
| 17:30 | Mainz v Freiburg |
| 18:15 | Deportivo v Athletic |
| 19:15 | Rennes v Monaco |
| 19:30 | Coventry v Aston Villa, Hoffenheim v Bayern |
| 20:00 | Parma v Fiorentina |
| 20:30 | Real Sociedad v Getafe |
| 21:30 | Bremen v Leverkusen |
| 22:00 | C Palace v Man Utd |
| 22:45 | Napoli v Milan, Lyon v Marseille |
| 23:00 | Real Madrid v Osasuna |

**Latest safe deploy: 12:20.** The bot starts looking for the Lazio v Roma line-ups at 13:20, and 60 minutes before that is 12:20. After that, wait until the last match is over, about 01:15 on Monday.

## How to repeat this audit

    node scripts/audit_export.js 20261212    (saves everything to data/audit/, not tracked by git)
    node scripts/audit_analyze.mjs           (delays, order, missing, correctness)
    node scripts/audit_general.mjs           (General topic, tables, limits)
    node scripts/audit_details.mjs           (causes of single cases)

`data/audit/messages.txt` is the readable list of every message and edit. The last two scripts contain a few match IDs from this day.
