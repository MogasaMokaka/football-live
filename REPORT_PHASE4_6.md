# Phases 4, 5 and 6

Live since 12 December 2026: Worker 07:50 EAT, daily posts 08:01 EAT.

## Daily posts (GitHub Actions, every 15 minutes)
| Post | Where | Due |
|---|---|---|
| Fixtures: time, venue, last 5, last meeting | League main topics | from 08:00 |
| Overview and big game | General | from 08:00 |
| Results, scorers, table | League main topics | 15 min after the league's last full-time |
| Day results | General | 15 min after the last full-time of all leagues, 00:30 at the latest |
| Weekend round-up | General | Monday from 09:00 |

- Only on days with matches. A late run catches up: morning posts until the last kick-off, results until 14:00 the next day.
- Day results posted while a match is still on say so, and are corrected once by edit.
- Each post is claimed in the D1 table `daily_posts` before it is sent, so it cannot appear twice.
- Nothing is posted while the bot is paused.
- Last meeting ignores friendlies. GitHub may start runs a few minutes late.
- If a run fails, the General bot tells the owner, at most once an hour.
- GitHub stops schedules in public repos after 60 days without activity. Each run re-enables the workflow to prevent that. This is a known method, not something we could test.

Switches (repo variables): `DAILY_POSTS` on/off, `DRY_RUN`, `START_DAY`.

## General topic (Worker)
- **Big moments:** goal from 80' that puts a team ahead or level, hat-trick, red card in a big game, leader losing or drawing, comeback from 2 or more down. One per match and type, at most 6 an hour; the last places are kept for the most important. A goal ruled out later is struck through.
- **Big game:** both teams in the top 6, or the leader is playing. Only once the leader has played 3 matches.
- **Scores board:** one message per match day, edited every 5 minutes while matches are live, then "Final scores".

## Pinned tables
One per league main topic, posted and pinned once, then edited: before each match day and 3 and 15 minutes after each full-time, only if something changed.

All of these go through the same queue and limit (18 per minute per bot). Goals go first.

## Private alerts (same alert at most once per 30 minutes)
- D1 reads or writes over 70% of the free daily limit (once a day each, counted by the bot)
- ESPN failing for 5 minutes during live matches
- No successful fetch for 10 minutes during live matches
- Match details failing for 10 minutes during live matches
- 5 or more failed runs in 10 minutes
- Fixture list failing for over an hour (not during a break)

Single ESPN errors no longer alert.

## Breaks
A league with nothing in the next 3 days is looked at once every 6 hours and raises no alerts. `/status` shows until when. Posts skip it because it has no matches.

## Results feed for the prediction project
    GET https://football-live.f1-telegram-bot-worker.workers.dev/results?since=2026-12-12
    Header: X-Results-Token: <RESULTS_TOKEN from .env>

- `since` is a UTC date and is required. Answers hold up to 100 matches, oldest first.
- `next` is null, or a cursor: repeat the call with `&after=<next>` (URL-encoded) for the next page.
- 401: token missing or wrong. 400: bad date.

Example answer:

    {"count":1,"next":null,"results":[{"event_id":"401879216","league":"eng.1","date":"2026-12-05T15:00:00.000Z",
      "home":"AFC Bournemouth","away":"Hull City","home_score":0,"away_score":2,"ht_home_score":0,"ht_away_score":1,
      "updated_at":"2026-12-05T17:05:00.000Z",
      "stats":{"home":{"possessionPct":"72.8"},"away":{"possessionPct":"27.2"}},
      "goals":[{"minute":"29'","team":"away","scorer":"Lucas Gourna-Douath","assist":null,"penalty":false,"own_goal":false}]}]}

- Full team names. `stats` can be null. Leagues: eng.1, esp.1, ita.1, ger.1, fra.1.
- A result can still change for about 12 minutes after full-time (`updated_at`), so fetch the last day again.
- The feed starts with matches from 12 December 2026. Use the token only on a server, never in a public page or repo.

## Fixed along the way
- After `/resume`, corrections to messages from before the pause are now sent.
- When a goal is ruled out, Live messages that showed the wrong score are corrected. No longer a known issue.

## Not proven yet
The scores board, big moments and result posts have passed tests and replays, but have not run during real matches.

## Team codes (added 12 December 2026, deployed 08:15 EAT)
Tables use fixed codes from `config/team_codes.json` for all 96 teams. A team that is not in the file gets ESPN's code if it fits the name and is free in its league, otherwise letters of its name, and the owner is told once. "MCF" was ESPN's code for Málaga (Málaga Club de Fútbol); it is now MLG. Marseille is MAR and Lyon is LYO.

## Health report and timer (12 December 2026, deployed 08:26 EAT)
- **Health report:** private, 07:30 every day, about the day before from 03:00 to 03:00 (the day D1 counts): messages per bot, errors, CPU-limit stops, D1 use and busiest hour, delay of goals and red cards, GitHub runs.
- The delay is measured from the time ESPN gives the event to our first message. CPU stops are counted from the error text; a sending run that was cut off is listed separately, because its reason is not visible to the bot.
- **Timer:** the Worker starts the daily posts every 15 minutes with the secret `GH_DISPATCH_TOKEN` (stored 08:38 EAT; first runs started by the Worker at 08:39 and 08:45). Three tries, then a private alert. GitHub's cron stays as the backup.
