# Phase 1 report

Checked 12 December 2026 (Dar es Salaam time). No Telegram messages were sent and no Cloudflare resources were created.

## Tools and logins
Node 26.15.0, npm 11.21.3, git 2.56.1, gh 2.106.1, Python 3.12.10. Nothing needed installing. GitHub and Cloudflare are both logged in.

## Telegram

| Bot | Token | Username |
|---|---|---|
| General | valid | @jaqcusgeneralbot |
| Premier League | valid | @jaqcuseplbot |
| La Liga | valid | @jaqcuslaligabot |
| Serie A | valid | @jaqcusserieabot |
| Bundesliga | valid | @jaqcusbundesbot |
| Ligue 1 | valid | @jaqcusligue1bot |

Group: "Football Live Score". It is a supergroup with Topics on. The group ID and owner chat ID are saved in `.env`. No webhook is set.

| Check | Result |
|---|---|
| All 6 bots are admins | Yes |
| Pin messages, delete messages | Yes, all 6 |
| Manage topics | **Missing on all 6** |
| Members can't send messages | **No. Members can currently send messages and media, change group info, invite people and pin** |

### Rich messages
Official docs: latest version is Bot API 10.5 (22 November 2026). Rich messages arrived in 10.1.
- `sendRichMessage` accepts `message_thread_id`, so it works in topics, and `reply_parameters`.
- `editMessageText` accepts `rich_message`, so rich posts can be edited.
- Supported: headings, tables, lists, collapsible `<details>`, quotes, expandable quotes.
- Limits: 32,768 characters, 500 blocks, 20 table columns. Plain messages: 4,096 characters.
- Rate limits: about 1 message per second in a chat and 20 messages per minute in a group.

This comes from the docs; no rich message has been sent yet.

## ESPN
Sample: 53 finished matches (England 10, Spain 12, Italy 11, Germany 10, France 10), 5-11 December.

### a) keyEvents types
Substitution 489, Yellow Card 204, Start Delay 183, End Delay 182, Goal 109, Kickoff 53, Halftime 53, Start 2nd Half 53, End Regular Time 53, Goal - Header 29, Penalty - Scored 13, Red Card 10, Own Goal 8, Goal - Volley 7, Penalty - Saved 3, Goal - Free-kick 1.

| Looked for | Result |
|---|---|
| Goal disallowed | Not in keyEvents. In commentary as `Deleted After Review` (6 seen) |
| VAR | Commentary only: `VAR - Referee decision cancelled` (21) and `confirmed` (1). Some goal and delay texts also mention VAR |
| Penalty saved | Yes, `Penalty - Saved` (3) |
| Penalty missed (off target) | None in this sample, so the type name is unknown |
| Red card | Yes (10) |
| Second yellow | No separate type. `Red Card` with text "Second yellow card to ..." (4 of the 10) |
| Own goal | Yes (8). `team` is the side that benefits |
| Woodwork | Commentary only: `Shot Hit Woodwork` (21) |

`VAR - Referee decision cancelled` is misleading: it also covers goals and penalties that were given. The text must be read.

### b) commentary types
Foul 2390, Shot Off Target 620, Corner Awarded 575, Substitution 489, Shot Blocked 440, Shot On Target 349, Yellow Card 204, Offside 188, Goal 109, Start Delay 78, End Delay 73, Handball 59, Kickoff 35, Halftime 31, Goal - Header 29, Shot Hit Woodwork 21, VAR - Referee decision cancelled 21, End Regular Time 20, Start 2nd Half 20, Penalty - Scored 13, Red Card 10, Own Goal 8, Goal - Volley 7, Pass 6, Deleted After Review 6, Ball touch 5, Dispossessed 3, Penalty - Saved 3, Interception 2, Aerial 1, Clear 1, VAR - Referee decision confirmed 1, Take On 1, Goal - Free-kick 1, Retired 1. Some lines have no type (added time, lineups announced, half start/end).

### c) Assists
167 goals: 112 name the assister in the text ("Assisted by ..."), 13 were penalties, 8 own goals, and 34 name no assister. In every case the text agrees with ESPN's structured `participants` list, so the assister can be read from there.

### d) Rosters
All 106 team sheets had 11 starters, a formation and substitutes. This is after full time; the probe will show when lineups appear before kickoff.

### e) Team abbreviations
Present for all 96 teams, but not unique across leagues (BRE is both Brentford and Brest). They are not always 3 letters (LYON, NICE, LILL).

### f) Sizes
- Scoreboard: 45-81 KB on days with 4-7 matches.
- Summary: 372-464 KB, average 411 KB.

### Standings
Works for all 5 leagues: 20, 20, 20, 18 and 18 teams, with points, wins, draws, losses, goals and rank.

### Date ranges
`dates=20261204-20261210` returns HTTP 400. Single days work.

## CPU
Biggest samples on the owner's PC, decode + parse + simple diff, 20 runs, repeated 3 times:

| | First run | Average | Slowest |
|---|---|---|---|
| Scoreboard, 81 KB | 2.5-3.0 ms | 0.7-0.8 ms | 3.0 ms |
| Summary, 464 KB | 4.9-5.6 ms | 3.3-4.6 ms | 6.2 ms |

One scoreboard fits in 10 ms easily. One summary fits, with limited room. Two summaries in one run, or five scoreboards plus a summary, could go over. These are PC timings; Cloudflare's servers may be slower, so the real figure must be measured there in Phase 2. Waiting for the network does not count as CPU time.

**For the split:** each league gets its own run, with at most one summary per run. When several matches are live, take turns. With 5 live matches in a league, one summary a minute means each match is refreshed every 5 minutes, less often when goals, HT or FT need the slot.

## Today's fixtures (12 December, Dar es Salaam time)

| Time | League | Match | Event ID |
|---|---|---|---|
| 16:00 | La Liga | Levante v Alavés | 401882771 |
| 17:00 | Serie A | Cagliari v Venezia | 401874820 |
| 17:30 | Bundesliga | Borussia Dortmund v FC Augsburg | 401884709 |
| 17:30 | Bundesliga | FC Cologne v RB Leipzig | 401884703 |
| 17:30 | Bundesliga | SC Paderborn 07 v SV Elversberg | 401884701 |
| 17:30 | Bundesliga | VfB Stuttgart v 1. FC Union Berlin | 401884708 |
| 18:00 | Premier League | Fulham v Brentford | 401879206 |
| 18:00 | Premier League | Ipswich Town v Newcastle United | 401878744 |
| 18:00 | Premier League | Liverpool v Leeds United | 401878743 |
| 18:15 | La Liga | Villarreal v Rayo Vallecano | 401882767 |
| 19:15 | Ligue 1 | Paris Saint-Germain v Paris FC | 401876370 |
| 20:00 | Serie A | Lecce v Sassuolo | 401874982 |
| 20:30 | Premier League | Manchester City v Chelsea | 401878742 |
| 20:30 | La Liga | Málaga v Barcelona | 401882770 |
| 20:30 | Bundesliga | Borussia Mönchengladbach v Eintracht Frankfurt | 401884705 |
| 22:45 | Ligue 1 | Angers v Strasbourg | 401876376 |
| 22:45 | Ligue 1 | Brest v Troyes | 401876374 |
| 22:45 | Ligue 1 | Le Havre AC v Le Mans | 401876373 |
| 22:45 | Ligue 1 | Nice v Lens | 401876371 |
| 22:45 | Serie A | Como v Bologna | 401874821 |
| 23:00 | La Liga | Real Betis v Racing Santander | 401882775 |

## Live probe
Start about 14:45 to catch the lineups. Keep the PC awake.

    node scripts/live_probe.js esp.1 401882771 210

It stops about 10 minutes after full time. The script has been syntax-checked but not run.

## Problems / decisions needed
1. **Two group settings need the owner.** Turn on "Manage Topics" for the bots (the General bot needs it to create topics), and turn off all member permissions so only bots post.
2. **VAR ruled-out goals need the summary.** The scoreboard can show the score going down, but the explanation is only in the summary commentary. Plan: a score drop triggers a summary fetch.
3. **Key moments every 2-3 minutes is not always possible** at one summary per run. Suggested: accept up to 5 minutes on busy afternoons, as the plan already allows.
4. **How to split leagues into separate runs.** The free plan has 5 cron triggers for the whole account, so any already used by other projects count. Suggested: one cron that calls one run per league. Cloudflare's limits pages do not clearly say each such run gets its own 10 ms, so test this first in Phase 2.
5. **Telegram's 20 messages a minute per group** could be reached when many matches are live. It is not clear whether this is counted per bot or across all 6. Goals should go first and key moments should be combined.
6. **Delay is unknown** until the probe runs on a live match.
