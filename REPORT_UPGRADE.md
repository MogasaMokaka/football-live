# Football Live Upgrade Report (Phases 0–7)

Started: Friday 18 December 2026, 11:36 Dar es Salaam time (EAT, UTC+3).
Engineer: agy (Neon). Owner: Jaqcus.

---

## Phase 0: Read-only ESPN probe, deploy windows & plan

### Deploy windows (Dar es Salaam time, UTC+3)
Rule: never deploy while any covered match is live, or within 75 minutes before kickoff.

- **Friday 18 Dec 2026**:
  - Top-5 leagues first kickoff: **20:30 EAT** (Frosinone vs Lazio, Serie A). Last kickoff: 22:45 EAT (Lecce vs Inter).
  - Coupe de France (once enabled) first kickoff: **20:00 EAT** (Nice vs Toulouse, etc.).
  - **Safe window now → 18:45 EAT** (19:15 EAT if before enabling Coupe de France).
- **Saturday 19 Dec 2026**:
  - **Safe window: ~01:30 EAT → 13:45 EAT** (first Coupe de France kickoff 15:00 EAT; first top-5 kickoff 15:30 EAT).
  - Matches run continuously 15:00–01:00 EAT.
- **Sunday 20 Dec 2026**:
  - **Safe window: ~01:30 EAT → 13:15 EAT** (first Serie A kickoff 14:30 EAT).

### Top-5 league winter breaks (2026–27, from ESPN calendars)
ESPN's US Eastern match days; gaps ≥ 5 days shown.

| League | Last match day before break | First match day after break | Days off | Notes |
|---|---|---|---|---|
| **Ligue 1 (`fra.1`)** | 13 Dec 2026 | 2 Jan 2027 | 19 | **Already on break** (`rest:fra.1 = 20270102` in live D1). Also 11 days off 4–14 Jan 2027. Coupe de France R64 runs 18–20 Dec. |
| **Bundesliga (`ger.1`)** | 20 Dec 2026 | 8 Jan 2027 | 18 | Full winter break. |
| **Serie A (`ita.1`)** | 20 Dec 2026 | 2 Jan 2027 | 12 | Supercoppa Italiana final on 22 Dec 2026. |
| **La Liga (`esp.1`)** | 21 Dec 2026 | 2 Jan 2027 | 11 | — |
| **Premier League (`eng.1`)** | 21 Dec 2026 | 26 Dec 2026 | 4 | Festive schedule (26–27, 29–30 Dec, 1–3, 5–7 Jan). 8-day gap 8–15 Jan 2027 (FA Cup 3rd Round weekend). |

### ESPN slugs & data quality

**Critical ESPN format discoveries:**
1. **Calendar type `list` vs `day`**: Top-5 leagues use `calendarType: "day"` (array of ISO date strings). Cups, UEFA, and most international tournaments use `calendarType: "list"` (array of round objects with `entries[].startDate`/`endDate`). `fetchFixtures` in `worker/src/espn.js` currently checks `typeof days[0] === 'string'`, so `list` calendars return `next: undefined` (never triggering break mode). We will handle both `day` and `list` calendars (and use `endDate` / next round `startDate` for break detection where appropriate, while keeping `list` cups checked cleanly when a round is active).
2. **Extra Time (`STATUS_FINAL_AET`)**: Confirmed on `esp.copa_del_rey` `401938068` (Cádiz 2–4 Sporting Gijón) and `ger.dfb_pokal` `401932936`. `keyEvents` include `End Regular Time`, `Start Extra Time`, `Halftime Extra Time`, `Start 2nd Half Extra Time`, `End Extra Time`. `linescores` has 4 entries. Periods 3 and 4 hold ET1/ET2.
3. **Penalty Shootouts (`STATUS_FINAL_PEN`)**: Confirmed on `esp.copa_del_rey` `401938073` (FC Andorra 1(1)–1(3) Tenerife) and `ita.coppa_italia` `401912251` (Napoli 1(4)–1(5) Fiorentina).
   - `competitors[].shootoutScore` holds the shootout tally on both scoreboard and summary header.
   - `summary.shootout` is a top-level array (2 entries, one per team) sitting between `commentary` and `wallclockAvailable`. Each entry has `shots: [{ id, playerId, player, shotNumber, didScore }]`. Sorting all shots by numeric `id` gives the exact kick order!
   - `scoreboard.details` only lists `shootout: true` *scored* penalties (misses are omitted), whereas `summary.shootout` has **every** kick (scored and missed).
   - `keyEvents` has `Start Shootout` and `End Match` (no per-kick entries). `commentary` has `Penalty - Saved` for misses at `120'`. We must skip shootout-period (`p === 5` / `shootout`) plays from ordinary key moments to avoid duplicate posts.
   - `espn.js` `cut()` regex for `commentary` must allow `shootout` as the following key, and add an optional `shootout` section (without failing on inner `"shootout":false` keys inside `keyEvents`).
4. **Two-legged ties / Aggregate**: Confirmed on `uefa.champions` `2026-03-18` (`NEW @ BAR`). `competition.leg` (`{ value: 2, displayValue: '2nd Leg' }`), `competition.series` (`totalCompetitions: 2`, `title`), `competition.notes[0].headline` (`"2nd Leg - Barcelona advance 8-3 on aggregate"`), and `competitors[].aggregateScore` (`8`, `3`).
5. **Super cups & slug names**:
   - `fra.trophee_des_champions` returns HTTP 400; the real slug is **`fra.super_cup`** (French Trophée des Champions).
   - `esp.super_cup` (Spanish Supercopa), `ita.super_cup` (Italian Supercoppa).
6. **UEFA standings**: `uefa.champions`, `uefa.europa`, and `uefa.europa.conf` all return 36 teams in `children[0].standings.entries` with `note.description` (`Qualifies for round of 16`, `Knockout phase playoffs - seeded`, `Knockout phase playoffs - unseeded`, `Eliminated`).
7. **Lower-division cup data**: Early-round `fra.coupe_de_france` (`401934478`, Nov 2026) returned a 42 KB summary with `keyEvents: 0, commentary: 0, rosters: 0`. The engine must handle sparse summaries gracefully (scoreboard goals/cards still work; no false "missing details" alerts if ESPN simply doesn't publish them).
8. **AFC Asian Cup 2027**: All 28 January 2027 fixtures in ESPN currently have status `STATUS_POSTPONED`.

#### Confirmed competitions table

| Category | Competition | ESPN Slug | Cal Type | Standings | Summary Sample (size / ke / cm / starters) | Missing / Notes |
|---|---|---|---|---|---|---|
| **Domestic Cup** | FA Cup | `eng.fa` | list | none | 348 KB / 25 / 95 / 11 | Full data (early rounds may be sparser) |
| **Domestic Cup** | EFL / Carabao Cup | `eng.league_cup` | list | none | 309 KB / 18 / 85 / 11 | Full data |
| **Domestic Cup** | Copa del Rey | `esp.copa_del_rey` | list | none | 449 KB / 39 / 176 / 11 | Full data; AET & PEN verified |
| **Domestic Cup** | Supercopa de España | `esp.super_cup` | list | none | 332 KB / 21 / 21 / 11 | No rich commentary (keyEvents only, 21=21) |
| **Domestic Cup** | Coppa Italia | `ita.coppa_italia` | list | none | 359 KB / 45 / 121 / 11 | Full data; PEN verified |
| **Domestic Cup** | Supercoppa Italiana | `ita.super_cup` | list | none | 292 KB / 15 / 15 / 11 | No rich commentary (keyEvents only) |
| **Domestic Cup** | DFB-Pokal | `ger.dfb_pokal` | list | none | 272 KB / 27 / 27 / 11 | No rich commentary on sample (keyEvents only) |
| **Domestic Cup** | Coupe de France | `fra.coupe_de_france` | list | none | 42 KB / 0 / 0 / 0 (early rd) | Sparse on early/lower-tier ties; later rounds fuller |
| **Domestic Cup** | Trophée des Champions | `fra.super_cup` | day | none | 263 KB / 17 / 17 / 11 | No rich commentary (keyEvents only) |
| **UEFA** | Champions League | `uefa.champions` | list | 36 teams | 440 KB / 42 / 143 / 11 | Full data; 18-match MD8 on 27 Jan 2027 |
| **UEFA** | Europa League | `uefa.europa` | list | 36 teams | 436 KB / 30 / 113 / 11 | Full data; 18-match MD7/8 on 21 & 28 Jan 2027 |
| **UEFA** | Conference League | `uefa.europa.conf` | list | 36 teams | 343 KB / 29 / 124 / 11 | Full data |
| **International** | UEFA Nations League | `uefa.nations` | list | 14 groups | 369 KB / 32 / 122 / 11 | Active 2026–28: QF/PO Mar 2027, Finals Jun 2027 |
| **International** | Euro 2028 Qualifying | `uefa.euroq` | list | 12 groups | — (starts Mar 2027) | Active Mar–Nov 2027 |
| **International** | CONCACAF Nations League | `concacaf.nations.league` | list | 9 groups | 320 KB / 29 / 124 / 11 | Active 2026–27: Finals Mar 2027 |
| **International** | AFC Asian Cup | `afc.asian.cup` | list | 6 groups | — (all 28 Jan 2027 postponed) | Included; currently `STATUS_POSTPONED` |
| **International** | AFCON Qualifiers | `caf.nations_qual` | list | 12 groups | 275 KB / 14 / 14 / 11 | Season 2026–27 (group phase to Mar 2027) |
| **International** | International Friendlies | `fifa.friendly` | day | none | 393 KB / 43 / 118 / 11 | Filter to senior national A teams only |

*Excluded (no fixtures in next 12 months on ESPN or invalid slugs)*:
- `fifa.world` (2026 World Cup finished), `fifa.worldq.*` (finished), `uefa.euro` (2024), `conmebol.america` (2024), `caf.nations` (2025/26), `concacaf.gold` (2025 — 2027 not yet published on ESPN), `fifa.confederations` (2017).
- `fra.trophee_des_champions`, `fifa.worldq.playoff`, `fifa.worldq.interconfederation`, `afc.asian.cup.qual`, `conmebol.uefa.cup_of_champions`, `ofc.nations`, `fifa.arab`, `fifa.finalissima` → HTTP 400.

### Fixtures in the next 30 days (18 Dec 2026 – 17 Jan 2027)

- `eng.1`: 59 matches (19 Dec – 17 Jan)
- `ita.1`: 49 matches (18 Dec – 17 Jan)
- `esp.1`: 40 matches (19 Dec – 17 Jan)
- `ger.1`: 36 matches (18 Dec – 17 Jan)
- `fra.1`: 18 matches (2 Jan – 17 Jan)
- `eng.fa`: 32 matches (8 Jan – 11 Jan, Third Round)
- `fra.coupe_de_france`: 32 matches (18 Dec – 20 Dec, Round of 64)
- `afc.asian.cup`: 28 matches listed (7 Jan – 17 Jan, all `STATUS_POSTPONED`)
- `uefa.europa.conf`: 18 matches (17 Dec, yesterday)
- `esp.copa_del_rey`: 4 matches (17 Dec, yesterday)
- `eng.league_cup`: 3 matches (17 Dec, 12 Jan)
- `ita.coppa_italia`: 2 matches (12–13 Jan)
- `ita.super_cup`: 1 match (22 Dec 2026, Inter vs Lazio)
- `fifa.friendly`: 1 match (27 Dec 2026, Saudi Arabia vs Qatar)
- `esp.super_cup`, `ger.dfb_pokal`, `fra.super_cup`, `uefa.champions`, `uefa.europa`, `uefa.nations`, `uefa.euroq`, `concacaf.nations.league`, `caf.nations_qual`: 0 matches in next 30 days. *(Note: `uefa.champions` MD7 is 19–20 Jan, MD8 18-match night is 27 Jan; `uefa.europa` MD7/8 18-match nights are 21 & 28 Jan; `esp.super_cup` semis start 2 Feb 2027.)*

### Expected load & scaling plan (Free tier limits)
Limits: Workers Free **10 ms CPU / run**, **50 subrequests / run**, **100k requests / day**; D1 Free **5M row reads / day**, **100k row writes / day**; Telegram **~20 msg/min per group** (18/min per bot cap).

- **Architecture**: Each active competition still gets its own `SELF.league(comp)` invocation (10 ms CPU each). Idle competitions report `wake` time and are skipped completely by the `Clock` DO (0 D1 reads/writes).
- **18-match UEFA night**: Split across 5 league bots (~3–4 matches per bot). Even if all 18 matches kick off simultaneously, each bot sends ~3–4 × 1 msg/min peak = well under 18/min per bot. Note: to stay under Telegram's ~20 msg/min *group-wide* heuristic and avoid bursts, `Sender` already spaces calls by 1.1s and caps at 18/min per bot; during an 18-match night, 5 bots × 35 calls/match ≈ 630 Telegram calls over 2 hours (~5.2/min average).
- **D1 writes**: Baseline busiest day (21 matches) = ~15.5k–22k writes (15–22% of 100k). Target: stay under **50,000 writes/day (50%)** on the busiest simulated day (e.g. Boxing Day 2× load = 42 matches, or 32-match cup day). Key check in Phase 1 & 4.
- **No extra cron slots**: Keep the single `Clock` Durable Object alarm + 6 `Sender` DOs (one per bot: `eng.1`, `esp.1`, `ita.1`, `ger.1`, `fra.1`, `general`).

---

## Phase 1: Winter break & busy holiday schedule

### Changes
- [worker/src/core.js](file:///C:/Users/mokaka/football-live/worker/src/core.js): Attached saved `rest` date onto thrown ESPN errors in `refreshFixtures` and forwarded `out.rest` from `runLeague` so a Clock restart during a break + simultaneous ESPN failure cannot trigger a false fixture-list alert.
- [worker/src/control.js](file:///C:/Users/mokaka/football-live/worker/src/control.js): Exported `restText` for reuse.
- [worker/src/ops.js](file:///C:/Users/mokaka/football-live/worker/src/ops.js): `healthReport` now reads `rest:*` from `settings` and displays `(on a break until ...)` next to resting leagues.
- [worker/test/general.mjs](file:///C:/Users/mokaka/football-live/worker/test/general.mjs): Added assertions for health report showing break status and ESPN failures while resting with fresh `watch` state.

### Break mode verification
- Live D1 already records `rest:fra.1 = 20270102` (Ligue 1 on break until 2 Jan 2027).
- `watch.js` suppresses all "stuck"/"failing" and fixture-list alerts while `x.rest` is truthy.
- `actions/daily.mjs` naturally skips leagues on break (`games()` returns `[]` → `null`).
- `/status` and the daily health report both show `on a break until <date>`.
- Leagues exit break mode automatically 3 days before their next match (`BREAK_DAYS = 3`) and wake 75 min before kickoff.

### Double-load Boxing Day replay (42 matches, up to 18 live at once)
Replayed `data/audit` (21 real matches from 12 Dec 2026) duplicated to 42 simultaneous matches:

| Metric | 1× (21 matches) | 2× Boxing Day (42 matches) | Free limit |
|---|---|---|---|
| Checks (ticks) | 1,269 | 1,269 | — |
| Scoreboard fetches | 3,266 | 3,266 | — |
| Summary fetches | 2,334 | 3,740 | — |
| Max subrequests / run | 11 | **15** | 50 |
| SQLite rows changed | 6,631 | **11,543** | — |
| Est. D1 `rows_written` (~3.3× idx) | ~22,000 (22%) | **~38,000 (38%)** | 100,000 (target <50%) |
| Telegram calls | 867 | **1,548** | — |
| Refused (429) | 0 | **0** | 0 |
| Peak calls/min per bot | — | **16** (Bundesliga bot) | 18 cap |
| Owner alerts / errors | 0 / 0 | **0 / 0** | — |

---

## Phase 2: Competitions framework & bot assignment

### Changes
- [worker/src/competitions.js](file:///C:/Users/mokaka/football-live/worker/src/competitions.js): Added central registry of 23 competitions (5 leagues, 9 domestic cups, 3 UEFA, 6 internationals) with slug, name, short label, type, topic group, bot rule, table flag, and stable table owner bot.
- [worker/migrations/0007_competitions.sql](file:///C:/Users/mokaka/football-live/worker/migrations/0007_competitions.sql): Added `matches.bot TEXT` column and `idx_matches_bot_window` index so a match's assigned bot is stored once and never changed.
- [worker/src/espn.js](file:///C:/Users/mokaka/football-live/worker/src/espn.js): Added `calendarType: "list"` support in `fetchFixtures`, parsed `leg`, `agg`, `pen`, `winner`, `round`, `period`, `shootout`, and updated `cut()` for the optional `shootout` section (verified on real AET and PEN summaries). Added `isNationalATeam()` filter for friendlies.
- [worker/src/store.js](file:///C:/Users/mokaka/football-live/worker/src/store.js) & [worker/src/sender.js](file:///C:/Users/mokaka/football-live/worker/src/sender.js): Kept `posted_events.league` and `sent_log.league` as the **bot queue** (so recovery, rate limits, `/pause`, and audits remain strictly per-bot), routed cross-topic messages via `<topicGroup>:<main|live>` in `telegram_chat_thread`, added missing-topic guard so messages never leak into General, and tracked queued bot queues in `usage.bots`.
- [worker/src/core.js](file:///C:/Users/mokaka/football-live/worker/src/core.js) & [worker/src/index.js](file:///C:/Users/mokaka/football-live/worker/src/index.js): Implemented `assignBot()` (least-busy bot in 3-hour window, avoiding bots whose own league is playing, batched for multi-match fixture loads), capped `Clock.tick()` to 12 due competitions per tick (prioritizing live matches and top-5 leagues), restricted tables to `TABLE_COMPS`, and skipped empty/missing-topic tables safely.
- [worker/test/competitions.mjs](file:///C:/Users/mokaka/football-live/worker/test/competitions.mjs): Added unit tests for config, bot assignment, 18-match spread & immutability, topic routing/Sender, and list-type calendars.

### Verification
- `audit_replay.mjs` (21 matches with 23 competitions registered): max subrequests/run **11**, scoreboards 3,374 (+108 over Phase 1 for 18 idle comps), SQLite rows changed 6,781 (+2.2%), Telegram calls 867, 0 refused.
- `cut.mjs` quick path: 53/53 summaries identical, plus real Copa del Rey AET (`401938068`) and PEN (`401938073`) summaries parsed via quick path (`cut ok: true`).

---

## Phases 3, 4 & 5: Domestic cups, UEFA & internationals

### Changes
- [worker/src/format.js](file:///C:/Users/mokaka/football-live/worker/src/format.js): Added competition labels (`compLabel`) on all cup, Europa/Conference, and international message types (leaving top-5 leagues and dedicated Champions League topic uncluttered). Added formatters for `etStart`, `etHalfTime`, `penStart`, `penKick`, `(AET)` and `won X–Y on penalties` in `fullTime`, `(agg X–Y)` on 2nd legs, `(Replay)` tags, `upset` and `shootout` big moments, and `AET` / `Pens` + all-competition grouping in `board()`. `tableCode()` falls back to the country's league known codes for cup ties.
- [worker/src/engine.js](file:///C:/Users/mokaka/football-live/worker/src/engine.js): Handled extra time (`et_start`, `et_ht`, `aet` without triggering false first-half `ht`), penalty shootouts (`pen_start`, one Live-only `pen_kick` per shot sorted by ID with running score, skipping period-5 shootout plays from ordinary key moments), two-legged aggregate/round metadata, and `upset` + `shootout` big moments.
- [worker/src/table.js](file:///C:/Users/mokaka/football-live/worker/src/table.js) & [worker/src/codes.js](file:///C:/Users/mokaka/football-live/worker/src/codes.js): Added 36-team UEFA league-phase pinned table with zone indicators (`🟢 1–8` Round of 16, `🟡 9–24` Playoffs, `🔴 25–36` Eliminated), compact cutoff view (1–8 + 23–26), and expandable `<details>` full table. Cross-league known-code lookup in `leagueCodes()` reuses top-5 codes without collisions.
- [worker/src/core.js](file:///C:/Users/mokaka/football-live/worker/src/core.js): Unknown codes from non-league competitions (lower-division cup teams, UEFA) are queued in `settings` (`newcode:<id>`) for the daily health report digest instead of sending individual alerts.
- [worker/test/cups_uefa.mjs](file:///C:/Users/mokaka/football-live/worker/test/cups_uefa.mjs): Added 7 unit tests covering cup labels, aggregates/replays, ET, real Copa del Rey shootout (`401938073`), cup upsets, real 36-team UCL table, and international friendly A-team filtering.

### 18-match simultaneous UEFA Champions League night replay
Replayed 18 real archived UEFA matches shifted to a single 20:00 UTC kickoff through the real `Clock`, `runLeague`, `runSummary`, `flush`, and shared-bot assignment:

| Metric | Result | Limit |
|---|---|---|
| Bot assignment split | `eng.1:4, esp.1:4, fra.1:3, ger.1:3, ita.1:4` | 5 bots |
| Ticks / scoreboards / summaries | 356 / 318 / 664 | — |
| Max subrequests / run | **33** | 50 |
| SQLite rows changed | **4,149** | — |
| Est. D1 `rows_written` (~3.3×) | **~13,692 (13.7%)** | 100,000 (target <50%) |
| Telegram calls | **685** | — |
| Refused (429) / alerts / errors / bad texts | **0 / 0 / 0 / 0** | 0 |
| Peak calls/min per bot | **10** (Bundesliga bot; others 3–8) | 18 cap |

---

## Phase 6: General topic, daily posts, status & feed

### Changes
- [worker/src/control.js](file:///C:/Users/mokaka/football-live/worker/src/control.js):
  - `/status` now queries all 23 competitions, lists any active/upcoming cups, UEFA, and internationals (or a compact count when none are in the next 36h), tags non-league next kickoffs, and displays `Bot load (36h)` across all 5 league bots.
  - `GET /results` remains backward compatible: defaults to the 5 top leagues only, preserves all existing fields, adds `"competition"` (human-readable name), and accepts `?all=1` to include cups, UEFA, and internationals.
- [worker/src/ops.js](file:///C:/Users/mokaka/football-live/worker/src/ops.js): `healthReport` displays per-bot match counts over the last 24h alongside message counts and `(on a break ...)` status, plus a single daily digest of `newcode:*` auto-generated team codes (cleared after delivery).
- [actions/daily.mjs](file:///C:/Users/mokaka/football-live/actions/daily.mjs) & [actions/posts.mjs](file:///C:/Users/mokaka/football-live/actions/posts.mjs):
  - Morning (`A1`) and night (`A3`) league posts now include each country's domestic cups (labelled), keeping the league table unchanged by cup games.
  - Added `A1`/`A3` for `uefa.champions` (bot `eng.1`), `uefa.europa` + `uefa.europa.conf` (bot `esp.1`, labelled), and `international` (bot `fra.1`, labelled, A-team friendly filter).
  - Morning overview (`A2`), day results (`A4`), and Monday round-up (`A5`) cover all 23 competitions, grouped by competition.
- [scripts/setup_topics.js](file:///C:/Users/mokaka/football-live/scripts/setup_topics.js) & [scripts/set_topic_icons.js](file:///C:/Users/mokaka/football-live/scripts/set_topic_icons.js): Added the 6 new UEFA/international topics, icon assignments, and updated the pinned guide in General.

### Verification
- Previewed `actions/daily.mjs --preview A2 --at 2026-12-18T12:00+03:00 --print`: cleanly listed 12 games today (2 Serie A, 1 Bundesliga, 9 🏆 Coupe de France) + Big game.
- Full `npm test` (including `cut.mjs`, `competitions.mjs`, `cups_uefa.mjs`, `queue.mjs`, `outage.mjs`, `clock.mjs`, `live.mjs`, `general.mjs`, `daily.mjs`, `edge.mjs`, and all 53 match replays): **all ok**.
- `audit_replay.mjs` (21 matches, 23 competitions): 867 Telegram calls, 0 refused, 0 owner alerts, 0 errors, 0 bad texts, max subrequests/run **11**, SQLite rows changed **6,760**.
- `replay_show.js` (rehearsal mode): both matches `done`, `notes: 0`, `not sent on their own: none`.

---

## Phase 7: Go live & verify

- **Deploy time**: Friday 18 December 2026, **12:05 EAT** (09:05 UTC) — 7h 55m before the first kickoff of the day (20:00 EAT Coupe de France; 20:30 EAT Serie A).
- **Worker version**: `c0503701-6f7c-40fc-8325-db9e355a415a` (146.12 KiB / gzip 42.90 KiB, startup 8 ms). No cron slots touched.
- **D1 migration**: `0007_competitions.sql` applied to `football_live` ✅ (3 commands, 6.98 ms).
- **New Telegram topics created** (saved in `config/topics.json`, `config/settings.sql`, and live D1 `settings`):
  - `🏆 Champions League` (1591) + `🎙 Champions League Live` (1592) — icons 🏆 / 🎙
  - `🇪🇺 Europa & Conference` (1593) + `🎙 Europa & Conference Live` (1594) — icons ⭐ / 🎙
  - `🌍 Internationals` (1595) + `🎙 Internationals Live` (1596) — icons 🎖 / 🎙 *(note: `🌍` is not in Telegram's allowed forum topic icon sticker list)*
- **Pinned guide**: Updated in General (message 30) and pinned ✅.
- **Private previews**: All 9 previews sent to owner via General bot (intro, cup goal with label, extra time, AET full-time, shootout kick, shootout final, aggregate goal, UEFA 36-team table, international goal) — all accepted by Telegram Bot API ✅.
- **Live checks**:
  - `node scripts/start_clock.js`: `alreadyRunning: true`, next tick `2026-12-18T09:07:00.000Z`, temporary starter deleted.
  - `/status` webhook: HTTP **200**.
  - `GET /results?since=2026-12-12`: 44 rows (top-5 leagues only), `"competition"` field present; `?all=1`: HTTP 200, 44 rows.
  - First scan tick (12:07 EAT): **21 `fra.coupe_de_france` matches** scheduled and assigned to `fra.1` bot; **0 errors** in D1 `errors`.

### Still untested in real life
- Extra time transitions (`et_start`, `et_ht`, `AET`) and live penalty shootout kicks in a real match (verified on archived Copa del Rey `401938068` and `401938073`).
- Two-legged knockout aggregate scores and `(Replay)` tags in a live match.
- Cup upset and shootout big moments firing in General during a real match.
- UEFA 36-team pinned tables being edited automatically after live FTs (posted & formatted cleanly in tests and Telegram preview).
- Live 18-match simultaneous Champions League / Europa League night (simulated with 18 real archived matches: 0 errors, 0 429s, max 33 subrequests/run, ~13.7k est. D1 writes).
- Live international friendly A-team filtering and international match flow (next fixture: 27 Dec 2026 Saudi Arabia vs Qatar).
