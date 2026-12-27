// Tests for animated custom emojis, 196 club badges, cross-competition lookup, engine integration, flags,
// daily sticker check, and silent Premium-ending auto-disable.
// Usage: node test/emoji.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  animateEmoji,
  call,
  CUSTOM_EMOJI,
  isAnimatedEmojiOn,
  isClubBadgesOn,
  MAX_CUSTOM_EMOJI,
  OWN_EMOJI,
  stripAllCustomEmoji,
} from '../src/telegram.js';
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
import { board, etStart, fullTime, goal, halfTime, kickoff, red, scorer, varNote } from '../src/format.js';
import { dayResults, fixtures, nightResults } from '../../actions/posts.mjs';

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

await test('CUSTOM_EMOJI uses only our own 19-icon pack and never mixes with another pack', async () => {
  assert.equal(Object.keys(OWN_EMOJI.icons).length, 19);
  const ownIds = new Set(Object.values(OWN_EMOJI.icons).map((x) => x.id));
  assert.equal(ownIds.size, 19); // every own icon ID unique
  for (const [emoji, id] of Object.entries(CUSTOM_EMOJI)) {
    assert.ok(ownIds.has(id), `${emoji} (${id}) must come from our own pack`);
  }
  assert.equal(CUSTOM_EMOJI['👟'], OWN_EMOJI.icons.assist.id);
  assert.equal(CUSTOM_EMOJI['🟥'], OWN_EMOJI.icons.red.id);
  assert.equal(CUSTOM_EMOJI['🟨'], OWN_EMOJI.icons.yellow.id);
  assert.equal(CUSTOM_EMOJI['🏟'], OWN_EMOJI.icons.stadium.id);
  assert.ok(!Object.values(CUSTOM_EMOJI).includes('5424750158220893834'));
});

await test('context rules: VAR check/stands/cancelled, second yellow two-card, normal ⏱ on VAR, (👟 Name)', async () => {
  const m = { event_id: '1', league: 'eng.1', home_id: '359', away_id: '363', home: 'Arsenal', away: 'Chelsea', home_short: 'Arsenal', away_short: 'Chelsea', home_score: 1, away_score: 0, state: {} };
  const vStands = animateEmoji(varNote(m, { d: "72'", text: () => '🖥 VAR: Goal stands' }, [1, 0], false));
  const vCancel = animateEmoji(varNote(m, { d: "72'", text: () => '🖥 VAR: No penalty' }, [1, 0], false));
  const vCheck = animateEmoji('<b>🖥 VAR Checking: possible red card</b>\nArsenal 1–0 Chelsea\n⏱ 72\'');
  assert.ok(vStands.includes(OWN_EMOJI.icons.var_decision.id));
  assert.ok(vCancel.includes(OWN_EMOJI.icons.var_cancelled.id));
  assert.ok(vCheck.includes(OWN_EMOJI.icons.var_check.id));
  // ⏱ stays normal on VAR minute lines, animates only on EXTRA TIME lines
  assert.ok(vStands.includes('\n⏱ 72\'') && !vStands.includes(OWN_EMOJI.icons.extra_time.id));
  assert.ok(animateEmoji(etStart(m)).includes(OWN_EMOJI.icons.extra_time.id));
  // Second yellow uses two-card icon with 🟥 fallback
  const sy = animateEmoji(red(m, { t: 'away', s: [1, 0], d: "41'", name: 'James', sy: true }));
  assert.ok(sy.includes(`<tg-emoji emoji-id="${OWN_EMOJI.icons.second_yellow.id}">🟥</tg-emoji>`));
  // (👟 Name) in scorer helper (used by half-time, full-time, and night results)
  assert.equal(scorer({ name: 'Bukayo Saka', as: 'Martin Ødegaard' }), 'Bukayo Saka (👟 Martin Ødegaard)');
});

await test('all 196 club badge IDs are unique and top 5 leagues are 100% (96/96)', async () => {
  const seen = new Map();
  for (const [section, clubs] of Object.entries(CLUB_BADGES)) {
    if (section !== 'other') {
      const total = Object.keys(teamCodes[section]).length;
      const found = Object.keys(clubs).length;
      assert.equal(found, total, `${section} expected ${total}/${total}, got ${found}`);
    }
    for (const [espnId, emojiId] of Object.entries(clubs)) {
      if (section !== 'other') assert.ok(teamCodes[section]?.[espnId], `Unknown top-5 team ${section}:${espnId}`);
      assert.match(emojiId, /^\d{15,22}$/);
      assert.equal(seen.has(emojiId), false, `Duplicate badge ID ${emojiId}: ${seen.get(emojiId)} and ${section}:${espnId}`);
      seen.set(emojiId, `${section}:${espnId}`);
    }
  }
  assert.equal(seen.size, 196);
});

await test('badgePair works across competitions (UEFA & cups) via global ESPN team ID', async () => {
  assert.ok(badgePair('uefa.champions', '359', '86')); // Arsenal vs Real Madrid in UCL
  assert.ok(badgePair('uefa.europa', '1929', '256')); // Benfica vs Celtic in UEL
  assert.ok(badgePair('eng.fa', '359', '371')); // Arsenal vs West Ham in FA Cup
  assert.ok(badgePair('fra.1', '160', '2697')); // PSG vs Le Mans (now found!)
  assert.ok(badgePair('fra.1', '6851', '160')); // Paris FC (now found!) vs PSG
  assert.equal(badgePair('eng.fa', '359', '9999999'), null); // unknown lower-league club
  assert.equal(badgeId('ita.1', '103'), '5213142496846062134'); // AC Milan from SerieA_emoji
});

await test('internationals show normal country flag emojis without Premium', async () => {
  assert.equal(countryFlag('Tanzania'), '🇹🇿');
  assert.equal(withFlag('caf.nations_qual', 'Tanzania'), '🇹🇿 Tanzania');
  assert.equal(withFlag('eng.1', 'Arsenal'), 'Arsenal');
  const m = { event_id: 'i1', league: 'caf.nations_qual', home_id: '9001', away_id: '9002', home: 'Tanzania', away: 'Kenya', home_short: 'Tanzania', away_short: 'Kenya', home_score: 1, away_score: 0, state: {} };
  const gText = goal(m, { t: 'home', s: [1, 0], d: "22'", name: 'Mbwana Samatta' });
  assert.ok(gText.includes('<b>⚽ GOAL! 🇹🇿 Tanzania</b>'));
  assert.ok(gText.includes('🇹🇿 Tanzania <b>1</b>–0 🇰🇪 Kenya'));
});

await test('engine.js wires CLUB_BADGES cleanly with zero useless edits on repeated board checks', async () => {
  const m = { event_id: 'e1', league: 'eng.1', home_id: '359', away_id: '363', home: 'Arsenal', away: 'Chelsea', home_short: 'Arsenal', away_short: 'Chelsea', home_score: 0, away_score: 0, status: 'pre', kickoff_utc: 1800000000, state: fresh({}) };
  const ev = { state: 'in', name: 'STATUS_IN_PROGRESS', period: 1, clock: 600, display: "10'", homeScore: 1, awayScore: 0, kickoff: 1800000000, details: [{ goal: true, t: 'home', id: 'p1', name: 'Saka', v: 600, d: "10'", og: 0, pen: 0 }] };
  const ops1 = applyBoard(m, ev, 1800000600, 0, { badges: true });
  assert.ok(ops1.some((o) => o.kind === 'kickoff' && o.text.includes(BADGE_FALLBACK)));
  assert.ok(ops1.some((o) => o.kind === 'goal' && o.text.includes(BADGE_FALLBACK)));
  // Repeating the exact same scoreboard with badges ON must emit ZERO goal edits
  const ops2 = applyBoard(m, ev, 1800000630, 0, { badges: true });
  assert.equal(ops2.filter((o) => o.kind === 'goal_edit').length, 0);
  // Corrected scorer DOES emit exactly one edit with badges preserved
  const ev2 = { ...ev, details: [{ ...ev.details[0], id: 'p2', name: 'Havertz' }] };
  const ops3 = applyBoard(m, ev2, 1800000660, 0, { badges: true });
  const edits = ops3.filter((o) => o.kind === 'goal_edit');
  assert.equal(edits.length, 1);
  assert.ok(edits[0].text.includes(BADGE_FALLBACK) && edits[0].text.includes('Havertz'));
});

await test('wraps only our own match emojis, never duplicates side by side, max 5 per message', async () => {
  const input = '<b>⚽ GOAL! Arsenal</b>\n👟 Saka\n' + Array(6).fill('⚽ Goal').join('\n');
  const out = animateEmoji(input, MAX_CUSTOM_EMOJI);
  assert.equal((out.match(/<tg-emoji /g) || []).length, 5);
  assert.equal((out.match(/⚽/g) || []).length, 7);
  assert.equal((out.match(/👟/g) || []).length, 1);
  assert.ok(out.includes(`<tg-emoji emoji-id="${CUSTOM_EMOJI['👟']}">👟</tg-emoji>`));
});

await test('separate limits: 5 animated emojis and up to 40 club badges', async () => {
  const match = { event_id: '1', league: 'eng.1', home_id: '359', away_id: '363', home: 'Arsenal', away: 'Chelsea', home_short: 'Arsenal', away_short: 'Chelsea', home_score: 2, away_score: 1, state: {} };
  const gText = goal(match, { t: 'home', s: [1, 0], d: "10'", name: 'Saka' }, { badges: true });
  const seen = [];
  globalThis.fetch = async (u, i) => { seen.push(JSON.parse(i.body)); return new Response(JSON.stringify({ ok: true, result: { message_id: 1, entities: [{ type: 'custom_emoji' }, { type: 'custom_emoji' }, { type: 'custom_emoji' }] } })); };
  const env = { DRY_RUN: 'false', ANIMATED_EMOJI: 'true', CLUB_BADGES: 'true', TG_GROUP_ID: 'G', TG_OWNER_CHAT_ID: 'O', TG_TOKEN_GENERAL: 'T' };
  await call(env, 'general', 'sendMessage', { chat_id: 'G', text: `${gText}\n⚽ ⚽ ⚽ ⚽ ⚽`, parse_mode: 'HTML' });
  assert.equal((seen[0].text.match(new RegExp(`<tg-emoji emoji-id="${CUSTOM_EMOJI['⚽']}">⚽<\\/tg-emoji>`, 'g')) || []).length, 5);
  assert.equal((seen[0].text.match(new RegExp(`>${BADGE_FALLBACK}</tg-emoji>`, 'g')) || []).length, 2);
});

await test('scores board uses short codes with badges; other messages keep full names; tables untouched', async () => {
  const m = { event_id: '1', league: 'eng.1', home_id: '359', away_id: '363', home: 'Arsenal', away: 'Chelsea', home_short: 'Arsenal', away_short: 'Chelsea', home_score: 1, away_score: 0, status: 'live', clock: "30'", kickoff_utc: 1800000000, state: {} };
  assert.ok(board([m], {}, 1800000000, { badges: true }).text.includes(`>${BADGE_FALLBACK}</tg-emoji> ARS 1–0 CHE <tg-emoji`));
  assert.ok(board([m], {}, 1800000000, { badges: false }).text.includes('Arsenal 1–0 Chelsea'));
  assert.ok(kickoff(m, { badges: true }).includes(`>${BADGE_FALLBACK}</tg-emoji> Arsenal vs Chelsea <tg-emoji`));
  assert.ok(red(m, { t: 'away', s: [1, 0], d: "40'", name: 'James' }, { badges: true }).includes(`>${BADGE_FALLBACK}</tg-emoji> Arsenal 1–0 Chelsea <tg-emoji`));
  const S = { ht: [1, 0], goals: [], reds: [], st: [['Possession %', 55, 45]] };
  const ht = halfTime(m, S, { badges: true }), ft = fullTime(m, S, { badges: true });
  assert.ok(!ht.slice(ht.indexOf('<table')).includes('<tg-emoji'));
  assert.ok(!ft.slice(ft.indexOf('<table')).includes('<tg-emoji'));

  const g = { id: '1', league: 'eng.1', homeId: '359', awayId: '363', homeShort: 'Arsenal', awayShort: 'Chelsea', homeScore: 1, awayScore: 0, state: 'post', name: 'STATUS_FINAL', kickoff: 1800000000, details: [] };
  assert.ok(fixtures('eng.1', '20261227', [g], {}, { badges: true }).includes(`>${BADGE_FALLBACK}</tg-emoji> <b>Arsenal vs Chelsea</b> <tg-emoji`));
  assert.ok(nightResults('eng.1', '20261227', [g], [], {}, { badges: true }).includes(`>${BADGE_FALLBACK}</tg-emoji> Arsenal <b>1–0</b> Chelsea <tg-emoji`));
  assert.ok(dayResults('20261227', [g], { badges: true }).includes(`>${BADGE_FALLBACK}</tg-emoji> Arsenal <b>1–0</b> Chelsea <tg-emoji`));
});

await test('enforceBadgeLimit removes BOTH badges of a match (never odd) and leaves zero stray symbols', async () => {
  const one = `<tg-emoji emoji-id="5215720520900718313">${BADGE_FALLBACK}</tg-emoji> ARS 1–0 CHE <tg-emoji emoji-id="5215569166253205256">${BADGE_FALLBACK}</tg-emoji>`;
  assert.equal((enforceBadgeLimit(Array(25).fill(one).join('\n'), MAX_CLUB_BADGES, 30000).match(/<tg-emoji /g) || []).length, 40);
  // Odd max (39) must round down to 38 (19 complete pairs), never 39!
  assert.equal((enforceBadgeLimit(Array(25).fill(one).join('\n'), 39, 30000).match(/<tg-emoji /g) || []).length, 38);
  const m = { event_id: '1', league: 'eng.1', home_id: '359', away_id: '363', home: 'Arsenal', away: 'Chelsea', home_short: 'Arsenal', away_short: 'Chelsea', home_score: 1, away_score: 0, state: {}, venue: 'Emirates Stadium' };
  const stripped = stripBadges(goal(m, { t: 'home', s: [1, 0], d: "10'", name: 'Saka' }, { badges: true }));
  assert.ok(!stripped.includes(BADGE_FALLBACK) && stripped.includes('\nArsenal <b>1</b>–0 Chelsea\n'));
  // Empty line under each league name in board(), and stadium emoji in kickoff()
  const bText = board([{ ...m, status: 'live', clock: "10'", kickoff_utc: 1800000000 }], {}, 1800000000, { badges: true }).text;
  assert.ok(bText.includes('<b>Premier League</b>\n\n'));
  assert.ok(kickoff(m, { badges: true }).includes('\n🏟️ Emirates Stadium'));
});

await test('call() falls back once on 4xx refusal and auto-cleans + alerts on silent Premium drop', async () => {
  // 1) Explicit 4xx refusal
  const seen = [];
  globalThis.fetch = async (u, i) => {
    seen.push({ url: u, body: JSON.parse(i.body) });
    if (seen.length === 1) return new Response(JSON.stringify({ ok: false, error_code: 400, description: 'Bad Request: DOCUMENT_INVALID custom_emoji' }));
    return new Response(JSON.stringify({ ok: true, result: { message_id: 99 } }));
  };
  const m = { event_id: '1', league: 'eng.1', home_id: '359', away_id: '363', home: 'Arsenal', away: 'Chelsea', home_short: 'Arsenal', away_short: 'Chelsea', home_score: 1, away_score: 0, state: {} };
  const text = goal(m, { t: 'home', s: [1, 0], d: "10'", name: 'Saka' }, { badges: true });
  const env = { DRY_RUN: 'false', ANIMATED_EMOJI: 'true', CLUB_BADGES: 'true', TG_GROUP_ID: 'G', TG_OWNER_CHAT_ID: 'O', TG_TOKEN_GENERAL: 'T' };
  const r = await call(env, 'general', 'sendMessage', { chat_id: 'G', text, parse_mode: 'HTML' });
  assert.equal(r.ok, true);
  assert.equal(seen.length, 2);
  assert.equal(stripAllCustomEmoji(seen[0].body.text), seen[1].body.text);

  // 2) Silent drop (ok:true but entities has 0 custom_emoji -> edit once to strip ▫️ + owner alert)
  const dropped = [];
  globalThis.fetch = async (u, i) => {
    const method = u.split('/').pop();
    dropped.push({ method, body: JSON.parse(i.body) });
    return new Response(JSON.stringify({ ok: true, result: { message_id: 55, entities: [] } }));
  };
  const saved = [];
  const env2 = { ...env, DB: { prepare: () => ({ bind: (v) => ({ run: async () => saved.push(v) }) }) } };
  const r2 = await call(env2, 'general', 'sendMessage', { chat_id: 'G', text, parse_mode: 'HTML' });
  assert.equal(r2.ok, true);
  assert.equal(dropped[0].method, 'sendMessage');
  assert.equal(dropped[1].method, 'editMessageText');
  assert.ok(!dropped[1].body.text.includes(BADGE_FALLBACK));
  assert.equal(dropped[2].method, 'sendMessage');
  assert.equal(dropped[2].body.chat_id, 'O');
  assert.equal(saved.length, 1);
});

await test('checkBadgeStickers detects removed IDs', async () => {
  const fakeCall = async (_env, _who, method, body) => {
    assert.equal(method, 'getCustomEmojiStickers');
    const keep = body.custom_emoji_ids.slice(1).map((id) => ({ custom_emoji_id: id }));
    return { ok: true, result: keep };
  };
  const res = await checkBadgeStickers(fakeCall, {});
  assert.equal(res.ok, true);
  assert.equal(res.checked, 196);
  assert.equal(res.missing.length, 1);
});

console.log(`${passed} Part 2 own emoji & badge tests passed`);
