# Phase 3.6 report: message improvements

Deployed 12 December 2026, 05:54 EAT. Live mode stayed on.

## Messages
- **Order at HT and FT.** The message waits for that minute's ESPN details, sends the half's last key moments, then HT or FT. If ESPN fails, it is posted after about 2 minutes without stats and the stats are added by edit. Key moments found after that are dropped, never posted late. Up to 3 matches per league get their details in the same minute.
- **VAR and red cards.** The red card still goes out at once. A VAR upgrade is added to it ("Upgraded to red after a VAR review") and is no longer a separate line. Events are sorted by displayed minute, stoppage time included.
- **Key moments.** One bold match header, then one line per moment starting with the minute. Waiting messages are joined under the newest score.
- **Names.** ESPN's short names everywhere in messages. `results` keeps the full names for the prediction project.
- **Goals.** Ordinary message: team, score with the scoring side bold, minute and scorer. The assist line and the (header) tag arrive by edit.
- **VAR ruled out.** Original struck through with "❌ Ruled out by VAR", plus the "🚫 NO GOAL!" reply, in both topics.
- **Kick-off** shows the venue, no minute. **Half-time** is a rich message with goals and a small table. **Full-time** lists goals and red cards together in minute order.
- **Icons.** 🥅 woodwork, 🔄 substitution with ⬆️ in and ⬇️ out. Half-time changes show 46'.

Yellow cards are only counted in the FT stats. They are not listed on the card.

## Topic icons
⚽️ and 🎙 are both on Telegram's allowed list and are set on all 10 topics (`scripts/set_topic_icons.js`).

## D1 reads while idle
| | Reads per minute |
|---|---|
| Before | about 75 |
| After | 0 (measured 05:57-06:03 EAT) |

Cause: every minute each of the 5 leagues read 15 rows (matches 8, settings 6, queue 1) even with nothing on. Now a league reports when it is next needed, 75 minutes before its next kick-off or at its 6-hourly fixture check. The Clock object remembers this and does not run the league before then. After changing the database by hand, run `node scripts/start_clock.js` to make it look again.

## Tests
- 53 matches replayed twice, now also checked for order, names, stats and HTML.
- New cases: ESPN failing at HT and FT, moments before HT, refused moments before FT, VAR merge, goal format, idle leagues, several matches at half-time together.
- All formats accepted by the real Telegram (tested in the owner's chat, then deleted).

In the replays, the half-time table shows the final stats, because ESPN's saved files hold only those. In a live match it shows the stats at half-time.

## Cleanup
All 65 replay messages were deleted, and a check of every message ID up to 165 found none left. The guide (30) is still there. The only other IDs are 2-17 and 31: topic creation and other items from before the replay.

## Still open
- CPU with several matches live at once has not been measured.
- Not built yet: General topic posts, live board, tables, GitHub Actions posts.

## Added later the same morning
- Table headers are 3-letter codes (`tableCode` in format.js): ESPN's abbreviation, or the first 3 letters of the short name if ESPN's is not exactly 3 letters (LILL becomes LIL, B04 becomes LEV). Deployed 06:3x EAT.
- A second replay with the new formats was posted and fully deleted (64 messages).
- Known issue, left on purpose: see CLAUDE.md.
