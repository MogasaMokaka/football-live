// Tests for animated custom emojis, club badges, uniqueness, separate switches, limits, and safe fallback.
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
  stripAllCustomEmoji,
} from '../src/telegram.js';
import { BADGE_FALLBACK, badgeId, badgePair, CLUB_BADGES, enforceBadgeLimit, MAX_CLUB_BADGES, stripBadges } from '../src/badges.js';
import { board, fullTime, goal, halfTime, kickoff, red } from '../src/format.js';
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

await test('CUSTOM_EMOJI contains only the 7 verified animated RestrictedEmoji items and NOT red card', async () => {
  assert.deepEqual(Object.keys(CUSTOM_EMOJI).sort(), ['✅', '❌', '⚽', '🏆', '🏁', '🔥', '🥇'].sort());
  assert.equal(CUSTOM_EMOJI['🟥'], undefined);
  assert.ok(!Object.values(CUSTOM_EMOJI).includes('5424750158220893834')); // AC Milan badge must never be red card
});

await test('every club badge ID belongs to exactly one club and every league has >= 80%', async () => {
  const seen = new Map();
  for (const [league, clubs] of Object.entries(CLUB_BADGES)) {
    const total = Object.keys(teamCodes[league]).length;
    const found = Object.keys(clubs).length;
    assert.ok(found / total >= 0.8, `${league} has ${found}/${total} (< 80%)`);
    for (const [espnId, emojiId] of Object.entries(clubs)) {
      assert.ok(teamCodes[league]?.[espnId], `Unknown ESPN team ${league}:${espnId}`);
      assert.match(emojiId, /^\d{15,22}$/);
      assert.equal(seen.has(emojiId), false, `Duplicate badge ID ${emojiId}: ${seen.get(emojiId)} and ${league}:${espnId}`);
      seen.set(emojiId, `${league}:${espnId}`);
    }
  }
  assert.equal(seen.size, 94);
});

await test('badgePair requires BOTH clubs to have a verified badge', async () => {
  assert.ok(badgePair('eng.1', '359', '363')); // Arsenal vs Chelsea
  assert.equal(badgePair('fra.1', '160', '2697'), null); // PSG vs Le Mans (missing)
  assert.equal(badgePair('fra.1', '6851', '160'), null); // Paris FC (missing) vs PSG
  assert.equal(badgeId('ita.1', '103'), '5213142496846062134'); // AC Milan from SerieA_emoji
});

await test('wraps only the 7 animated emojis, never duplicates side by side, max 5 per message', async () => {
  const input = '<b>⚽ GOAL! Arsenal</b>\n🟥 RED CARD!\n' + Array(6).fill('⚽ Goal').join('\n');
  const out = animateEmoji(input, MAX_CUSTOM_EMOJI);
  assert.equal((out.match(/<tg-emoji /g) || []).length, 5);
  assert.equal((out.match(/⚽/g) || []).length, 7); // never duplicated side by side
  assert.ok(out.includes('🟥 RED CARD!')); // red card stays normal
});

await test('badges use neutral fallback ▫️ and are kept separate from the 5 animated emoji budget', async () => {
  const match = { event_id: '1', league: 'eng.1', home_id: '359', away_id: '363', home: 'Arsenal', away: 'Chelsea', home_short: 'Arsenal', away_short: 'Chelsea', home_score: 2, away_score: 1, state: {} };
  const gText = goal(match, { t: 'home', s: [1, 0], d: "10'", name: 'Saka' }, { badges: true });
  assert.ok(gText.includes(`>${BADGE_FALLBACK}</tg-emoji> Arsenal <b>1</b>–0 Chelsea <tg-emoji`));
  assert.ok(!gText.includes('🟥'));

  const seen = [];
  globalThis.fetch = async (u, i) => { seen.push(JSON.parse(i.body)); return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } })); };
  const env = { DRY_RUN: 'false', ANIMATED_EMOJI: 'true', CLUB_BADGES: 'true', TG_GROUP_ID: 'G', TG_OWNER_CHAT_ID: 'O', TG_TOKEN_GENERAL: 'T' };
  await call(env, 'general', 'sendMessage', { chat_id: 'G', text: `${gText}\n⚽ ⚽ ⚽ ⚽ ⚽`, parse_mode: 'HTML' });
  const sent = seen[0].text;
  // 2 badge tags + 5 animated soccer balls = 7 total <tg-emoji> tags
  assert.equal((sent.match(/<tg-emoji emoji-id="5373101763442255191">⚽<\/tg-emoji>/g) || []).length, 5);
  assert.equal((sent.match(new RegExp(`>${BADGE_FALLBACK}</tg-emoji>`, 'g')) || []).length, 2);
});

await test('scores board uses short codes when badges are on; other messages keep full names', async () => {
  const m = { event_id: '1', league: 'eng.1', home_id: '359', away_id: '363', home: 'Arsenal', away: 'Chelsea', home_short: 'Arsenal', away_short: 'Chelsea', home_score: 1, away_score: 0, status: 'live', clock: "30'", kickoff_utc: 1800000000, state: {} };
  assert.ok(board([m], {}, 1800000000, { badges: true }).text.includes(`>${BADGE_FALLBACK}</tg-emoji> ARS 1–0 CHE <tg-emoji`));
  assert.ok(board([m], {}, 1800000000, { badges: false }).text.includes('Arsenal 1–0 Chelsea'));
  assert.ok(kickoff(m, { badges: true }).includes(`>${BADGE_FALLBACK}</tg-emoji> Arsenal vs Chelsea <tg-emoji`));
  assert.ok(red(m, { t: 'away', s: [1, 0], d: "40'", name: 'James' }, { badges: true }).includes(`>${BADGE_FALLBACK}</tg-emoji> Arsenal 1–0 Chelsea <tg-emoji`));
  const S = { ht: [1, 0], goals: [], reds: [], st: [['Possession %', 55, 45]] };
  const ht = halfTime(m, S, { badges: true });
  const ft = fullTime(m, S, { badges: true });
  assert.ok(ht.includes(`>${BADGE_FALLBACK}</tg-emoji> Arsenal 1–0 Chelsea <tg-emoji`));
  assert.ok(ft.includes(`>${BADGE_FALLBACK}</tg-emoji> Arsenal 1–0 Chelsea <tg-emoji`));
  // Tables untouched
  assert.ok(!ht.slice(ht.indexOf('<table')).includes('<tg-emoji'));
  assert.ok(!ft.slice(ft.indexOf('<table')).includes('<tg-emoji'));

  const g = { id: '1', league: 'eng.1', homeId: '359', awayId: '363', homeShort: 'Arsenal', awayShort: 'Chelsea', homeScore: 1, awayScore: 0, state: 'post', name: 'STATUS_FINAL', kickoff: 1800000000, details: [] };
  assert.ok(fixtures('eng.1', '20261227', [g], {}, { badges: true }).includes(`>${BADGE_FALLBACK}</tg-emoji> <b>Arsenal vs Chelsea</b> <tg-emoji`));
  assert.ok(nightResults('eng.1', '20261227', [g], [], {}, { badges: true }).includes(`>${BADGE_FALLBACK}</tg-emoji> Arsenal <b>1–0</b> Chelsea <tg-emoji`));
  assert.ok(dayResults('20261227', [g], { badges: true }).includes(`>${BADGE_FALLBACK}</tg-emoji> Arsenal <b>1–0</b> Chelsea <tg-emoji`));
});

await test('enforceBadgeLimit trims excess badges cleanly without breaking length limits', async () => {
  const one = `<tg-emoji emoji-id="5215720520900718313">${BADGE_FALLBACK}</tg-emoji> ARS 1–0 CHE <tg-emoji emoji-id="5215569166253205256">${BADGE_FALLBACK}</tg-emoji>`;
  const many = Array(25).fill(one).join('\n'); // 50 badges
  const trimmed = enforceBadgeLimit(many, MAX_CLUB_BADGES, 30000);
  assert.equal((trimmed.match(/<tg-emoji /g) || []).length, 40);
  assert.ok(!trimmed.includes('  '));
});

await test('CLUB_BADGES=false strips badge tags cleanly with zero stray symbols', async () => {
  const seen = [];
  globalThis.fetch = async (u, i) => { seen.push(JSON.parse(i.body)); return new Response(JSON.stringify({ ok: true, result: { message_id: 2 } })); };
  const m = { event_id: '1', league: 'eng.1', home_id: '359', away_id: '363', home: 'Arsenal', away: 'Chelsea', home_short: 'Arsenal', away_short: 'Chelsea', home_score: 1, away_score: 0, state: {} };
  const textWithBadges = goal(m, { t: 'home', s: [1, 0], d: "10'", name: 'Saka' }, { badges: true });
  const env = { DRY_RUN: 'false', ANIMATED_EMOJI: 'false', CLUB_BADGES: 'false', TG_GROUP_ID: 'G', TG_OWNER_CHAT_ID: 'O', TG_TOKEN_GENERAL: 'T' };
  await call(env, 'general', 'sendMessage', { chat_id: 'G', text: textWithBadges, parse_mode: 'HTML' });
  assert.ok(!seen[0].text.includes('<tg-emoji'));
  assert.ok(!seen[0].text.includes(BADGE_FALLBACK));
  assert.ok(seen[0].text.includes('\nArsenal <b>1</b>–0 Chelsea\n'));
  assert.equal(stripBadges(textWithBadges), seen[0].text);
});

await test('call() falls back once with NO badges and normal emojis if Telegram refuses custom emoji (400)', async () => {
  const seen = [];
  globalThis.fetch = async (u, i) => {
    seen.push(JSON.parse(i.body));
    if (seen.length === 1) {
      return new Response(JSON.stringify({ ok: false, error_code: 400, description: 'Bad Request: DOCUMENT_INVALID custom_emoji' }));
    }
    return new Response(JSON.stringify({ ok: true, result: { message_id: 99 } }));
  };
  const m = { event_id: '1', league: 'eng.1', home_id: '359', away_id: '363', home: 'Arsenal', away: 'Chelsea', home_short: 'Arsenal', away_short: 'Chelsea', home_score: 1, away_score: 0, state: {} };
  const textWithBadges = goal(m, { t: 'home', s: [1, 0], d: "10'", name: 'Saka' }, { badges: true });
  const env = { DRY_RUN: 'false', ANIMATED_EMOJI: 'true', CLUB_BADGES: 'true', TG_GROUP_ID: 'G', TG_OWNER_CHAT_ID: 'O', TG_TOKEN_GENERAL: 'T' };
  const r = await call(env, 'general', 'sendMessage', { chat_id: 'G', text: textWithBadges, parse_mode: 'HTML' });
  assert.equal(r.ok, true);
  assert.equal(r.id, 99);
  assert.equal(seen.length, 2);
  assert.ok(seen[0].text.includes('<tg-emoji'));
  assert.ok(!seen[1].text.includes('<tg-emoji'));
  assert.ok(!seen[1].text.includes(BADGE_FALLBACK));
  assert.ok(seen[1].text.includes('<b>⚽ GOAL! Arsenal</b>\nArsenal <b>1</b>–0 Chelsea\n'));
  assert.equal(stripAllCustomEmoji(seen[0].text), seen[1].text);
});

await test('call() does NOT retry inside call() on 5xx or 429 (never double-send)', async () => {
  let count = 0;
  globalThis.fetch = async () => { count++; return new Response(JSON.stringify({ ok: false, error_code: 502, description: 'Bad Gateway' }), { status: 502 }); };
  const env = { DRY_RUN: 'false', ANIMATED_EMOJI: 'true', CLUB_BADGES: 'true', TG_GROUP_ID: 'G', TG_OWNER_CHAT_ID: 'O', TG_TOKEN_GENERAL: 'T' };
  const r = await call(env, 'general', 'sendMessage', { chat_id: 'G', text: '<b>⚽ GOAL!</b>', parse_mode: 'HTML' });
  assert.equal(r.ok, false); assert.equal(r.unknown, true); assert.equal(count, 1);

  count = 0;
  globalThis.fetch = async () => { count++; return new Response(JSON.stringify({ ok: false, error_code: 429, description: 'Too Many Requests', parameters: { retry_after: 2 } }), { status: 429 }); };
  const r2 = await call(env, 'general', 'sendMessage', { chat_id: 'G', text: '<b>⚽ GOAL!</b>', parse_mode: 'HTML' });
  assert.equal(r2.ok, false); assert.equal(r2.retry, true); assert.equal(count, 1);
});

console.log(`${passed} animated emoji & club badge tests passed`);
