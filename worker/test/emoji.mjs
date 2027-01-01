// Tests for Telegram animated event icons, explicit icons.js lookup, combos, spacing, 196 club badges,
// cross-competition lookup, engine integration, flags, daily check, and fallback.
// Usage: node test/emoji.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  call,
  EVENT_ICONS,
  isAnimatedEmojiOn,
  isClubBadgesOn,
  MAX_TELEGRAM_CUSTOM_EMOJI,
  stripAllCustomEmoji,
  stripEventIcons,
} from '../src/telegram.js';
import { icon, ICON_FALLBACK, isEventIconId } from '../src/icons.js';
import {
  BADGE_FALLBACK,
  badgeId,
  badgePair,
  checkBadgeStickers,
  CLUB_BADGES,
  countryFlag,
  enforceBadgeLimit,
  GAP,
  MAX_CLUB_BADGES,
  stripBadges,
  withFlag,
} from '../src/badges.js';
import { applyBoard, fresh } from '../src/engine.js';
import { big, board, etStart, fullTime, goal, goalOff, halfTime, kickoff, penKick, red, scorer, varNote } from '../src/format.js';
import { dayResults, fixtures, nightResults, pollResultText, roundUp, stripTable } from '../../actions/posts.mjs';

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

await test('EVENT_ICONS has unique animated IDs, combos match spec, default off returns exact normal emojis', async () => {
  const seen = new Set();
  for (const [name, def] of Object.entries(EVENT_ICONS)) {
    assert.equal(icon(name, false), ICON_FALLBACK[name]);
    if (def.animated) {
      assert.match(def.id, /^\d{15,22}$/);
      assert.equal(seen.has(def.id), false, `Duplicate ID ${def.id} for ${name}`);
      seen.add(def.id);
      assert.equal(icon(name, true), `<tg-emoji emoji-id="${def.id}">${def.emoji}</tg-emoji>`);
    }
  }
  assert.equal(seen.size, 15);
  assert.equal(icon('second_yellow', true), '🟨🟥');
  assert.equal(icon('var_decision', true), `🖥 ${icon('pen_scored', true)}`);
  assert.equal(icon('var_cancelled', true), `🖥 ${icon('pen_missed', true)}`);
  assert.equal(icon('var_check', true), '🖥');
  assert.equal(icon('stadium', true), '🏟️');
  assert.equal(icon('extra_time', true), '⏱');
  assert.equal(icon('red', true), '🟥');
  assert.equal(icon('yellow', true), '🟨');
});

await test('form circles, poll results, Goal removed, and cancelled red card ALWAYS stay normal', async () => {
  const g = { id: 'f1', league: 'eng.1', homeId: '359', awayId: '363', homeShort: 'Arsenal', awayShort: 'Chelsea', state: 'pre', name: 'STATUS_SCHEDULED', kickoff: 1800000000, venue: 'Emirates Stadium', homeForm: 'WWDWW', awayForm: 'LWDWL' };
  const fx = fixtures('eng.1', '20261227', [g], {}, { badges: true, icons: true });
  assert.ok(fx.includes('Last 5 games, newest on the right: 🟢 won ⚪ drew 🔴 lost'));
  assert.ok(!fx.includes(EVENT_ICONS.kickoff.id));
  const pr = pollResultText({ homeShort: 'Arsenal', awayShort: 'Chelsea' }, 2, 1, { total_voter_count: 10, options: [{ voter_count: 7 }] });
  assert.ok(pr.text.startsWith('✅ ') && !pr.text.includes('<tg-emoji'));
  const m = { event_id: '1', league: 'eng.1', home_id: '359', away_id: '363', home: 'Arsenal', away: 'Chelsea', home_short: 'Arsenal', away_short: 'Chelsea', home_score: 1, away_score: 0, state: {} };
  const gVar = goal(m, { t: 'home', s: [1, 0], d: "10'", name: 'Saka', off: 1, why: 'var' }, { icons: true });
  const gRem = goal(m, { t: 'home', s: [1, 0], d: "10'", name: 'Saka', off: 1, why: 'gone' }, { icons: true });
  assert.ok(gVar.includes(icon('no_goal', true)) && !gVar.includes(EVENT_ICONS.pen_missed.id));
  assert.ok(gRem.includes('❌ Goal removed'));
  assert.ok(red(m, { t: 'away', s: [1, 0], d: "40'", name: 'James', off: 1 }, { icons: true }).startsWith('↩️ Red card cancelled:'));
  const bigRedOff = big(m, {}, 'red', { t: 'away', s: [1, 0], d: "40'", name: 'James', off: 1, why: 'var' }, { icons: true });
  assert.ok(bigRedOff.includes('↩️ Red card cancelled') && !bigRedOff.includes(EVENT_ICONS.no_goal.id));
});

await test('5-4 full-time has NO 5-icon cap and keeps consistent style on every line', async () => {
  const m = { event_id: '1', league: 'eng.1', home_id: '359', away_id: '363', home: 'Arsenal', away: 'Chelsea', home_short: 'Arsenal', away_short: 'Chelsea', home_score: 5, away_score: 4, state: {} };
  const S = {
    ht: [2, 2],
    goals: Array.from({ length: 9 }, (_, i) => ({ t: i % 2 === 0 ? 'home' : 'away', d: `${(i + 1) * 9}'`, p: i < 4 ? 1 : 2, name: `Player${i}`, as: i % 3 === 0 ? `Assist${i}` : null })),
    reds: [{ t: 'away', d: "70'", p: 2, name: 'James', sy: 1 }],
    st: [['Possession %', 55, 45]],
  };
  const ft = fullTime(m, S, { badges: true, icons: true });
  const evTags = [...ft.matchAll(/<tg-emoji emoji-id="(\d+)">/g)].filter((x) => isEventIconId(x[1]));
  // 1 fulltime + 9 goals + 3 assists = 13 animated event icons (second_yellow is 🟨🟥 normal)
  assert.equal(evTags.length, 13);
  assert.ok(ft.includes(`(${icon('assist', true)} Assist0)`));
  assert.ok(ft.includes('🟨🟥 70\''));
  assert.ok(!ft.slice(ft.indexOf('<table')).includes('<tg-emoji'));
});

await test('all-or-nothing rule: if custom emoji count exceeds Telegram limit, ALL event icons revert to normal', async () => {
  const seen = [];
  globalThis.fetch = async (u, i) => { seen.push(JSON.parse(i.body)); return new Response(JSON.stringify({ ok: true, result: { message_id: 1, entities: [] } })); };
  const env = { DRY_RUN: 'false', ANIMATED_EMOJI: 'true', CLUB_BADGES: 'true', TG_GROUP_ID: 'G', TG_OWNER_CHAT_ID: 'O', TG_TOKEN_GENERAL: 'T' };
  await call(env, 'general', 'sendMessage', { chat_id: 'G', text: Array(MAX_TELEGRAM_CUSTOM_EMOJI + 2).fill(icon('goal', true)).join(' '), parse_mode: 'HTML' });
  assert.ok(!seen[0].text.includes('<tg-emoji'));
  assert.equal((seen[0].text.match(/⚽/g) || []).length, MAX_TELEGRAM_CUSTOM_EMOJI + 2);
});

await test('spacing: empty line above & below badge line + VAR/big/penalty/roundUp checks', async () => {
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
    assert.ok(bIdx >= 2 && lines[bIdx - 1] === '' && lines[bIdx + 1] === '');
  }
  assert.ok(varNote(m, { d: "72'", text: () => '🖥 VAR: Goal stands' }, [2, 1], false, opts).includes(icon('var_decision', true)));
  assert.ok(varNote(m, { d: "72'", text: () => '🖥 VAR: Goal cancelled' }, [2, 1], false, opts).includes(icon('var_cancelled', true)));
  assert.ok(penKick(m, { ok: true, name: 'Saka', t: 'home', n: 1 }, [1, 0], opts).includes(icon('pen_scored', true)));
  assert.ok(penKick(m, { ok: false, name: 'Palmer', t: 'away', n: 1 }, [1, 0], opts).includes(icon('pen_missed', true)));
  assert.ok(goalOff(m, { t: 'home', o: [1, 0], d: "67'", name: 'Saka', why: 'var' }, opts).includes(icon('no_goal', true)));
  assert.ok(etStart(m, opts).startsWith('⏱ EXTRA TIME:'));
  const ru = roundUp([{ league: 'eng.1', table: [{ name: 'Arsenal', pts: 40 }, { name: 'Man City', pts: 35 }], scorers: { value: 15, names: ['Haaland'] }, assists: { value: 7, names: ['Saka'] }, next: [] }], [], opts);
  assert.ok(ru.includes(icon('gold_medal', true)) && ru.includes(icon('goal', true)) && ru.includes(icon('assist', true)));
});

await test('all 196 club badge IDs unique, top 5 = 100%, cross-comp lookup + intl flags', async () => {
  const seen = new Map();
  for (const [section, clubs] of Object.entries(CLUB_BADGES)) {
    if (section !== 'other') assert.equal(Object.keys(clubs).length, Object.keys(teamCodes[section]).length);
    for (const [espnId, emojiId] of Object.entries(clubs)) {
      if (section !== 'other') assert.ok(teamCodes[section]?.[espnId]);
      assert.match(emojiId, /^\d{15,22}$/);
      assert.equal(seen.has(emojiId), false);
      seen.set(emojiId, `${section}:${espnId}`);
    }
  }
  assert.equal(seen.size, 196);
  assert.ok(badgePair('uefa.champions', '359', '86'));
  assert.equal(countryFlag('Tanzania'), '🇹🇿');
  assert.equal(withFlag('caf.nations_qual', 'Tanzania'), '🇹🇿 Tanzania');
  assert.equal(badgeId('ita.1', '103'), '5213142496846062134');
});

await test('engine.js + enforceBadgeLimit paired trim + strip helpers + checkBadgeStickers', async () => {
  const m = { event_id: 'e1', league: 'eng.1', home_id: '359', away_id: '363', home: 'Arsenal', away: 'Chelsea', home_short: 'Arsenal', away_short: 'Chelsea', home_score: 0, away_score: 0, status: 'pre', kickoff_utc: 1800000000, state: fresh({}) };
  const ev = { state: 'in', name: 'STATUS_IN_PROGRESS', period: 1, clock: 600, display: "10'", homeScore: 1, awayScore: 0, kickoff: 1800000000, details: [{ goal: true, t: 'home', id: 'p1', name: 'Saka', v: 600, d: "10'", og: 0, pen: 0 }] };
  assert.ok(applyBoard(m, ev, 1800000600, 0, { badges: true, icons: true }).some((o) => o.kind === 'goal' && o.text.includes(BADGE_FALLBACK) && o.text.includes(icon('goal', true))));
  assert.equal(applyBoard(m, ev, 1800000630, 0, { badges: true, icons: true }).filter((o) => o.kind === 'goal_edit').length, 0);
  const one = `<tg-emoji emoji-id="5215720520900718313">${BADGE_FALLBACK}</tg-emoji> ARS 1–0 CHE <tg-emoji emoji-id="5215569166253205256">${BADGE_FALLBACK}</tg-emoji>`;
  assert.equal((enforceBadgeLimit(Array(25).fill(one).join('\n'), MAX_CLUB_BADGES, 30000).match(/<tg-emoji /g) || []).length, 40);
  assert.equal((enforceBadgeLimit(Array(25).fill(one).join('\n'), 39, 30000).match(/<tg-emoji /g) || []).length, 38);
  const both = goal(m, { t: 'home', s: [1, 0], d: "10'", name: 'Saka', as: 'Ødegaard' }, { badges: true, icons: true });
  assert.ok(!stripEventIcons(both).includes(EVENT_ICONS.goal.id) && stripEventIcons(both).includes(BADGE_FALLBACK));
  assert.ok(!stripAllCustomEmoji(both).includes('<tg-emoji') && !stripBadges(both).includes(BADGE_FALLBACK));
  assert.equal(scorer({ name: 'Saka', as: 'Ødegaard' }, { icons: false }), 'Saka (👟 Ødegaard)');
  const res = await checkBadgeStickers(async (_e, _w, _m, b) => ({ ok: true, result: b.custom_emoji_ids.slice(1).map((id) => ({ custom_emoji_id: id })) }), {});
  assert.equal(res.checked, 196);
  assert.equal(res.missing.length, 1);
  assert.ok(board([{ ...m, status: 'live', clock: "30'", state: {} }], {}, 1800000000, { badges: true }).text.includes('<b>Premier League</b>\n\n'));
  const g = { id: '1', league: 'eng.1', homeId: '359', awayId: '363', homeShort: 'Arsenal', awayShort: 'Chelsea', homeScore: 1, awayScore: 0, state: 'post', name: 'STATUS_FINAL', kickoff: 1800000000, details: [{ goal: true, d: "10'", t: 'home', name: 'Saka', as: 'Ødegaard' }] };
  assert.ok(nightResults('eng.1', '20261227', [g], [], {}, { badges: true, icons: true }).includes(`(${icon('assist', true)} Ødegaard)`));
  assert.ok(dayResults('20261227', [g], { badges: true }).includes(BADGE_FALLBACK));
  assert.ok(halfTime({ ...m, state: {} }, { ht: [1, 0], goals: [{ t: 'home', d: "10'", p: 1, name: 'Saka', as: 'Ødegaard' }], reds: [] }, { badges: true, icons: true }).includes(`(${icon('assist', true)} Ødegaard)`));
});

await test('custom emojis refused or dropped: the fallback is unchanged and the reason is logged without secrets', async () => {
  const env = { DRY_RUN: 'false', ANIMATED_EMOJI: 'true', CLUB_BADGES: 'true', TG_GROUP_ID: 'G', TG_TOKEN_GENERAL: '1234567:SECRETSECRETSECRETSECRET' };
  const body = { chat_id: 'G', message_id: 5, rich_message: { html: `<p><tg-emoji emoji-id="${badgeId('359')}">${BADGE_FALLBACK}</tg-emoji> Arsenal</p>` } };
  const logs = [], error = console.error, realFetch = globalThis.fetch;
  console.error = (x) => logs.push(x);
  try {
    for (const first of [{ ok: false, error_code: 400, description: 'Bad Request: DOCUMENT_INVALID' }, { ok: true, result: { message_id: 5, rich_message: { blocks: [{ type: 'paragraph', text: ['🇬🇧', ' Arsenal'] }] } } }]) {
      const seen = [];
      globalThis.fetch = async (_u, i) => { seen.push(JSON.parse(i.body)); return new Response(JSON.stringify(seen.length === 1 ? first : { ok: true, result: { message_id: 5 } })); };
      assert.equal((await call(env, 'general', 'editMessageText', body)).ok, true);
      assert.deepEqual(seen.map((x) => x.rich_message.html.includes('<tg-emoji')), [true, false]);
    }
    // An answer without the content is no proof of a loss: the badges stay and nothing more is sent.
    let calls = 0;
    globalThis.fetch = async () => { calls++; return new Response(JSON.stringify({ ok: true, result: { message_id: 5 } })); };
    await call(env, 'general', 'editMessageText', body);
    await call(env, 'general', 'editMessageText', { chat_id: 'G', message_id: 5, parse_mode: 'HTML', text: body.rich_message.html.replace(/<\/?p>/g, '') });
    assert.equal(calls, 2);
  } finally { console.error = error; globalThis.fetch = realFetch; }
  assert.equal(logs.length, 2);
  assert.ok(logs[0].includes('DOCUMENT_INVALID') && logs[1].includes('editMessageText') && !logs.join().includes('SECRET'));
});

await test('score lists: wide gaps around badge, code and score, one match per line, blank line between competitions', async () => {
  const [ARS, CHE] = ['359', '363'].map((id) => `<tg-emoji emoji-id="${badgeId(id)}">${BADGE_FALLBACK}</tg-emoji>`);
  const row = { league: 'eng.1', home_id: '359', away_id: '363', home: 'Arsenal', away: 'Chelsea', home_short: 'Arsenal', away_short: 'Chelsea', home_score: 2, away_score: 1, status: 'live', clock: "30'", state: {} };
  const games = [{ ...row, event_id: '1' }, { ...row, event_id: '2' }, { ...row, event_id: '3', league: 'eng.fa' }];
  const wide = `${ARS}${GAP}ARS${GAP}2–1${GAP}CHE${GAP}${CHE}`;
  const text = board(games, {}, 1800000000, { badges: true }).text;
  assert.ok(text.includes(`\n\n${wide} (30')\n${wide} (30')\n\n<b>`));
  assert.ok(!text.includes('  '));
  // Fallback and trimming leave no badge and no stray gap at either end of a line.
  for (const plain of [stripBadges(text), stripAllCustomEmoji(text), enforceBadgeLimit(text, 0)]) {
    assert.ok(!plain.includes(BADGE_FALLBACK) && plain.includes(`\nARS${GAP}2–1${GAP}CHE (30')\n`));
  }
  const trimmed = enforceBadgeLimit(text, 2).split('\n').filter((l) => l.includes('ARS'));
  assert.deepEqual(trimmed.map((l) => l.split('<tg-emoji').length - 1), [2, 0, 0]);
  // No verified badge (or badges off): names and normal spaces as before.
  assert.ok(board([{ ...games[0], home_id: '999999' }], {}, 1800000000, { badges: true }).text.includes("Arsenal 2–1 Chelsea (30')"));
  assert.ok(!board(games, {}, 1800000000, {}).text.includes(GAP));
  const g = { id: '1', league: 'eng.1', homeId: '359', awayId: '363', homeShort: 'Arsenal', awayShort: 'Chelsea', homeScore: 2, awayScore: 1, state: 'post', name: 'STATUS_FINAL', kickoff: 1800000000, details: [] };
  const cup = { ...g, id: '2', league: 'eng.fa' }, item = `<li>${ARS}${GAP}Arsenal${GAP}<b>2–1</b>${GAP}Chelsea${GAP}${CHE}</li>`;
  for (const html of [dayResults('20261227', [g, cup], { badges: true }), nightResults('eng.1', '20261227', [g, cup], null, {}, { badges: true })]) {
    assert.equal(html.split(item).length - 1, 2);
    assert.equal(html.split('<p>\u200b</p><h4>').length - 1, 1);
  }
  assert.ok(stripTable(`<h4>📊 Table</h4>rows<p>\u200b</p><h4>Cup</h4>`) === '<p>\u200b</p><h4>Cup</h4>');
});

console.log(`${passed} Telegram animated icon & badge tests passed`);
