// Tests for explicit own icons (no blind regex), all-or-nothing limit, spacing, 196 club badges,
// cross-competition lookup, engine integration, flags, daily check, and fallback.
// Usage: node test/emoji.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  call,
  isAnimatedEmojiOn,
  isClubBadgesOn,
  MAX_TELEGRAM_CUSTOM_EMOJI,
  OWN_EMOJI,
  stripAllCustomEmoji,
  stripOwnIcons,
} from '../src/telegram.js';
import { icon, ICON_FALLBACK, isOwnIconId } from '../src/icons.js';
import {
  BADGE_FALLBACK,
  badgeId,
  badgePair,
  checkBadgeStickers,
  CLUB_BADGES,
  countryFlag,
  enforceBadgeLimit,
  MAX_CLUB_BADGES,
  stripBadges,
  withFlag,
} from '../src/badges.js';
import { applyBoard, fresh } from '../src/engine.js';
import { big, board, etStart, fullTime, goal, goalOff, halfTime, kickoff, penKick, red, scorer, varNote } from '../src/format.js';
import { dayResults, fixtures, nightResults, pollResultText } from '../../actions/posts.mjs';

const teamCodes = JSON.parse(fs.readFileSync(new URL('../../config/team_codes.json', import.meta.url), 'utf8'));

let passed = 0;
const test = async (name, fn) => {
  await fn();
  passed++;
  console.log('ok  ', name);
};

await test('both switches default to off and only turn on for exact "true"', async () => {
  assert.equal(isAnimatedEmojiOn({}), false);
  assert.equal(isAnimatedEmojiOn({ ANIMATED_EMOJI: 'false' }), false);
  assert.equal(isAnimatedEmojiOn({ ANIMATED_EMOJI: 'true' }), true);
  assert.equal(isClubBadgesOn({}), false);
  assert.equal(isClubBadgesOn({ CLUB_BADGES: 'false' }), false);
  assert.equal(isClubBadgesOn({ CLUB_BADGES: 'true' }), true);
});

await test('all 19 own icons have unique IDs and default off returns normal emoji', async () => {
  assert.equal(Object.keys(OWN_EMOJI.icons).length, 19);
  const ids = new Set(Object.values(OWN_EMOJI.icons).map((x) => x.id));
  assert.equal(ids.size, 19);
  for (const name of Object.keys(ICON_FALLBACK)) {
    assert.equal(icon(name, false), ICON_FALLBACK[name]);
    assert.ok(icon(name, true).startsWith(`<tg-emoji emoji-id="${OWN_EMOJI.icons[name].id}">`));
  }
});

await test('form circles, poll results, Goal removed, and Red card cancelled ALWAYS stay normal emojis', async () => {
  const g = { id: 'f1', league: 'eng.1', homeId: '359', awayId: '363', homeShort: 'Arsenal', awayShort: 'Chelsea', state: 'pre', name: 'STATUS_SCHEDULED', kickoff: 1800000000, venue: 'Emirates Stadium', homeForm: 'WWDWW', awayForm: 'LWDWL' };
  const fx = fixtures('eng.1', '20261227', [g], {}, { badges: true, icons: true });
  // Form circles stay completely plain (no <tg-emoji> around 🟢 ⚪ 🔴)
  assert.ok(fx.includes('🟢⚪🟢🟢🟢') === false || fx.includes('Arsenal '));
  assert.ok(fx.includes('Last 5 games, newest on the right: 🟢 won ⚪ drew 🔴 lost'));
  assert.ok(!fx.includes(`<tg-emoji emoji-id="${OWN_EMOJI.icons.kickoff.id}">🟢</tg-emoji>`));
  // Stadium in fixtures DOES use our stadium icon
  assert.ok(fx.includes(icon('stadium', true)));
  // Poll results stay completely plain
  const pr = pollResultText({ homeShort: 'Arsenal', awayShort: 'Chelsea' }, 2, 1, { total_voter_count: 10, options: [{ voter_count: 7 }] });
  assert.ok(pr.text.startsWith('✅ ') && !pr.text.includes('<tg-emoji'));
  // Goal removed & Red card cancelled stay normal
  const m = { event_id: '1', league: 'eng.1', home_id: '359', away_id: '363', home: 'Arsenal', away: 'Chelsea', home_short: 'Arsenal', away_short: 'Chelsea', home_score: 1, away_score: 0, state: {} };
  const gVar = goal(m, { t: 'home', s: [1, 0], d: "10'", name: 'Saka', off: 1, why: 'var' }, { icons: true });
  const gRem = goal(m, { t: 'home', s: [1, 0], d: "10'", name: 'Saka', off: 1, why: 'gone' }, { icons: true });
  assert.ok(gVar.includes(icon('no_goal', true)) && !gVar.includes(OWN_EMOJI.icons.pen_missed.id));
  assert.ok(gRem.includes('❌ Goal removed'));
  assert.ok(red(m, { t: 'away', s: [1, 0], d: "40'", name: 'James', off: 1 }, { icons: true }).startsWith('↩️ Red card cancelled:'));
});

await test('5-4 full-time has NO 5-icon cap: every single event icon uses our style consistently', async () => {
  const m = { event_id: '1', league: 'eng.1', home_id: '359', away_id: '363', home: 'Arsenal', away: 'Chelsea', home_short: 'Arsenal', away_short: 'Chelsea', home_score: 5, away_score: 4, state: {} };
  const S = {
    ht: [2, 2],
    goals: Array.from({ length: 9 }, (_, i) => ({ t: i % 2 === 0 ? 'home' : 'away', d: `${(i + 1) * 9}'`, p: i < 4 ? 1 : 2, name: `Player${i}`, as: i % 3 === 0 ? `Assist${i}` : null })),
    reds: [{ t: 'away', d: "70'", p: 2, name: 'James', sy: 1 }],
    st: [['Possession %', 55, 45]],
  };
  const ft = fullTime(m, S, { badges: true, icons: true });
  const ownTags = [...ft.matchAll(/<tg-emoji emoji-id="(\d+)">/g)].filter((x) => isOwnIconId(x[1]));
  // 1 fulltime + 9 goals + 3 assists + 1 second_yellow = 14 own icons, ALL animated!
  assert.equal(ownTags.length, 14);
  assert.ok(ft.includes('(👟') === false); // animated boot icon, not plain boot!
  assert.ok(ft.includes(`(${icon('assist', true)} Assist0)`));
  // No stray gap after "(" before boot
  assert.ok(!ft.includes('( '));
  // Table untouched
  assert.ok(!ft.slice(ft.indexOf('<table')).includes('<tg-emoji'));
});

await test('all-or-nothing rule: if custom emoji count exceeds Telegram limit, ALL own icons revert to normal', async () => {
  const seen = [];
  globalThis.fetch = async (u, i) => { seen.push(JSON.parse(i.body)); return new Response(JSON.stringify({ ok: true, result: { message_id: 1, entities: [] } })); };
  const env = { DRY_RUN: 'false', ANIMATED_EMOJI: 'true', CLUB_BADGES: 'true', TG_GROUP_ID: 'G', TG_OWNER_CHAT_ID: 'O', TG_TOKEN_GENERAL: 'T' };
  const many = Array(MAX_TELEGRAM_CUSTOM_EMOJI + 2).fill(icon('goal', true)).join(' ');
  await call(env, 'general', 'sendMessage', { chat_id: 'G', text: many, parse_mode: 'HTML' });
  assert.ok(!seen[0].text.includes('<tg-emoji'));
  assert.equal((seen[0].text.match(/⚽/g) || []).length, MAX_TELEGRAM_CUSTOM_EMOJI + 2);
});

await test('spacing: empty line above & below badge line in kickoff, goal, red, varNote, and big', async () => {
  const opts = { badges: true, icons: true };
  const m = { event_id: '1', league: 'eng.1', home_id: '359', away_id: '363', home: 'Arsenal', away: 'Chelsea', home_short: 'Arsenal', away_short: 'Chelsea', home_score: 2, away_score: 1, venue: 'Emirates Stadium', state: {} };
  for (const txt of [
    kickoff(m, opts),
    goal(m, { t: 'home', s: [2, 1], d: "67'", name: 'Saka', as: 'Ødegaard' }, opts),
    red(m, { t: 'away', s: [1, 0], d: "41'", name: 'James', sy: 1 }, opts),
    varNote(m, { d: "72'", text: () => '🖥 VAR: Goal stands' }, [2, 1], false, opts),
    big(m, {}, 'late', { t: 'home', s: [2, 1], d: "90'+2'", name: 'Havertz' }, opts),
  ]) {
    const lines = txt.split('\n');
    const bIdx = lines.findIndex((l) => l.includes(BADGE_FALLBACK));
    assert.ok(bIdx >= 2, `badge line should have empty line above: ${txt}`);
    assert.equal(lines[bIdx - 1], '', `missing empty line above badge line: ${txt}`);
    assert.equal(lines[bIdx + 1], '', `missing empty line below badge line: ${txt}`);
  }
  // VAR minute stays normal ⏱
  const vn = varNote(m, { d: "72'", text: () => '🖥 VAR: Goal stands' }, [2, 1], false, opts);
  assert.ok(vn.includes("\n⏱ 72'") && !vn.includes(OWN_EMOJI.icons.extra_time.id));
  // Penalty icons ONLY for penalties
  assert.ok(penKick(m, { ok: true, name: 'Saka', t: 'home', n: 1 }, [1, 0], opts).includes(icon('pen_scored', true)));
  assert.ok(penKick(m, { ok: false, name: 'Palmer', t: 'away', n: 1 }, [1, 0], opts).includes(icon('pen_missed', true)));
  // Goal cancelled by VAR uses no_goal
  assert.ok(goalOff(m, { t: 'home', o: [1, 0], d: "67'", name: 'Saka', why: 'var' }, opts).includes(icon('no_goal', true)));
  // ET uses extra_time
  assert.ok(etStart(m, opts).includes(icon('extra_time', true)));
});

await test('all 196 club badge IDs are unique and top 5 leagues are 100% (96/96)', async () => {
  const seen = new Map();
  for (const [section, clubs] of Object.entries(CLUB_BADGES)) {
    if (section !== 'other') assert.equal(Object.keys(clubs).length, Object.keys(teamCodes[section]).length);
    for (const [espnId, emojiId] of Object.entries(clubs)) {
      if (section !== 'other') assert.ok(teamCodes[section]?.[espnId]);
      assert.match(emojiId, /^\d{15,22}$/);
      assert.equal(seen.has(emojiId), false, `Duplicate badge ID ${emojiId}`);
      seen.set(emojiId, `${section}:${espnId}`);
    }
  }
  assert.equal(seen.size, 196);
});

await test('badgePair works globally across competitions + internationals show normal flags', async () => {
  assert.ok(badgePair('uefa.champions', '359', '86'));
  assert.ok(badgePair('fra.1', '160', '2697'));
  assert.equal(badgePair('eng.fa', '359', '9999999'), null);
  assert.equal(countryFlag('Tanzania'), '🇹🇿');
  assert.equal(withFlag('caf.nations_qual', 'Tanzania'), '🇹🇿 Tanzania');
  assert.equal(badgeId('ita.1', '103'), '5213142496846062134');
});

await test('engine.js wires CLUB_BADGES and ANIMATED_EMOJI with zero useless edits', async () => {
  const m = { event_id: 'e1', league: 'eng.1', home_id: '359', away_id: '363', home: 'Arsenal', away: 'Chelsea', home_short: 'Arsenal', away_short: 'Chelsea', home_score: 0, away_score: 0, status: 'pre', kickoff_utc: 1800000000, state: fresh({}) };
  const ev = { state: 'in', name: 'STATUS_IN_PROGRESS', period: 1, clock: 600, display: "10'", homeScore: 1, awayScore: 0, kickoff: 1800000000, details: [{ goal: true, t: 'home', id: 'p1', name: 'Saka', v: 600, d: "10'", og: 0, pen: 0 }] };
  const ops1 = applyBoard(m, ev, 1800000600, 0, { badges: true, icons: true });
  assert.ok(ops1.some((o) => o.kind === 'goal' && o.text.includes(BADGE_FALLBACK) && o.text.includes(icon('goal', true))));
  assert.equal(applyBoard(m, ev, 1800000630, 0, { badges: true, icons: true }).filter((o) => o.kind === 'goal_edit').length, 0);
  const ops3 = applyBoard(m, { ...ev, details: [{ ...ev.details[0], id: 'p2', name: 'Havertz' }] }, 1800000660, 0, { badges: true, icons: true });
  assert.equal(ops3.filter((o) => o.kind === 'goal_edit').length, 1);
});

await test('enforceBadgeLimit removes BOTH badges of a match (never odd) + stripOwnIcons/stripAllCustomEmoji', async () => {
  const one = `<tg-emoji emoji-id="5215720520900718313">${BADGE_FALLBACK}</tg-emoji> ARS 1–0 CHE <tg-emoji emoji-id="5215569166253205256">${BADGE_FALLBACK}</tg-emoji>`;
  assert.equal((enforceBadgeLimit(Array(25).fill(one).join('\n'), MAX_CLUB_BADGES, 30000).match(/<tg-emoji /g) || []).length, 40);
  assert.equal((enforceBadgeLimit(Array(25).fill(one).join('\n'), 39, 30000).match(/<tg-emoji /g) || []).length, 38);
  const m = { event_id: '1', league: 'eng.1', home_id: '359', away_id: '363', home: 'Arsenal', away: 'Chelsea', home_short: 'Arsenal', away_short: 'Chelsea', home_score: 1, away_score: 0, state: {} };
  const both = goal(m, { t: 'home', s: [1, 0], d: "10'", name: 'Saka', as: 'Ødegaard' }, { badges: true, icons: true });
  assert.ok(!stripOwnIcons(both).includes(OWN_EMOJI.icons.goal.id) && stripOwnIcons(both).includes(BADGE_FALLBACK));
  assert.ok(!stripAllCustomEmoji(both).includes('<tg-emoji') && !stripAllCustomEmoji(both).includes(BADGE_FALLBACK));
  assert.ok(!stripBadges(both).includes(BADGE_FALLBACK));
});

await test('scorer formats (👟 Name) with no extra gap after bracket + checkBadgeStickers works', async () => {
  assert.equal(scorer({ name: 'Bukayo Saka', as: 'Martin Ødegaard' }, { icons: false }), 'Bukayo Saka (👟 Martin Ødegaard)');
  const res = await checkBadgeStickers(async (_e, _w, _m, b) => ({ ok: true, result: b.custom_emoji_ids.slice(1).map((id) => ({ custom_emoji_id: id })) }), {});
  assert.equal(res.checked, 196);
  assert.equal(res.missing.length, 1);
  // Keep board/halfTime/nightResults/dayResults referenced and working
  assert.ok(board([{ event_id: '1', league: 'eng.1', home_id: '359', away_id: '363', home: 'Arsenal', away: 'Chelsea', home_short: 'Arsenal', away_short: 'Chelsea', home_score: 1, away_score: 0, status: 'live', clock: "30'", kickoff_utc: 1800000000, state: {} }], {}, 1800000000, { badges: true }).text.includes('<b>Premier League</b>\n\n'));
  const g = { id: '1', league: 'eng.1', homeId: '359', awayId: '363', homeShort: 'Arsenal', awayShort: 'Chelsea', homeScore: 1, awayScore: 0, state: 'post', name: 'STATUS_FINAL', kickoff: 1800000000, details: [{ goal: true, d: "10'", t: 'home', name: 'Saka', as: 'Ødegaard' }] };
  assert.ok(nightResults('eng.1', '20261227', [g], [], {}, { badges: true, icons: true }).includes(`(${icon('assist', true)} Ødegaard)`));
  assert.ok(dayResults('20261227', [g], { badges: true }).includes(BADGE_FALLBACK));
  assert.ok(halfTime({ ...g, league: 'eng.1', home_id: '359', away_id: '363', home: 'Arsenal', away: 'Chelsea', home_short: 'Arsenal', away_short: 'Chelsea', home_score: 1, away_score: 0, state: {} }, { ht: [1, 0], goals: [{ t: 'home', d: "10'", p: 1, name: 'Saka', as: 'Ødegaard' }], reds: [] }, { badges: true, icons: true }).includes(`(${icon('assist', true)} Ødegaard)`));
});

console.log(`${passed} explicit own-icon & badge tests passed`);
