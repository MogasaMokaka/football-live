// Awkward situations, run through the real code with ESPN faked. Usage: node test/edge.mjs
import assert from 'node:assert/strict';
import { leagueCodes, newCode } from '../src/codes.js';
import { tableCode } from '../src/format.js';
import { pickSummaries } from '../src/engine.js';
import { runLeague } from '../src/core.js';
import { fakeD1, finalTexts, orderProblems, replay } from './replay.mjs';
const dry = (r, k) => r.log.filter((x) => !x.event_key.endsWith('@live') && r.posted.find((p) => p.event_key === x.event_key)?.kind === k);
const live = (r, k) => r.log.filter((x) => x.event_key.endsWith('@live') && r.posted.find((p) => p.event_key === x.event_key)?.kind === k);
const scoring = (e) => e.competitions[0].details.filter((d) => d.scoringPlay);
const ID = ['eng.1', '401879213']; // Chelsea 3, first goal 17' Caicedo, assist Neto
const test = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { console.log('FAIL', name, '\n', e.message); process.exitCode = 1; } };
const base = await replay(...ID);
const goals = dry(base, 'goal').length;

await test('score moves before the scorer is listed: one post, name added by edit', async () => {
  const start = {};
  const r = await replay(...ID, { mutate: (e, now) => { const c = e.competitions[0]; c.details = c.details.filter((d) => { if (!d.scoringPlay) return true; const k = d.clock.value; start[k] ??= now; return now - start[k] >= 180; }); } });
  assert.equal(dry(r, 'goal').length, goals);
  assert.ok(dry(r, 'goal_edit').length >= 1);
  assert.equal(r.result.goals.includes('null,"assist":null,"penalty":false'), JSON.parse(base.result.goals).some((g) => !g.scorer));
  assert.deepEqual(JSON.parse(r.result.goals).map((g) => g.scorer), JSON.parse(base.result.goals).map((g) => g.scorer));
});
await test('scorer first reported wrongly: edited, not reposted', async () => {
  let first;
  const r = await replay(...ID, { mutate: (e, now) => { const d = scoring(e)[0]; if (d) { first ??= now; if (now - first < 240) d.athletesInvolved = [{ id: '999', displayName: 'Wrong Player' }]; } } });
  assert.equal(dry(r, 'goal').length, goals);
  assert.match(dry(r, 'goal')[0].text, /Wrong Player/);
  assert.ok(!dry(r, 'goal_edit').filter((x) => x.target.endsWith(':goal:1')).at(-1).text.includes('Wrong'));
  assert.ok(!r.result.goals.includes('Wrong'));
});
await test('score drops for one minute and returns: nothing posted about it', async () => {
  let first;
  const r = await replay(...ID, { mutate: (e, now) => { const c = e.competitions[0], d = scoring(e)[0]; if (d) { first ??= now; if (now - first === 300) { c.details = c.details.filter((x) => x !== d); const t = c.competitors.find((x) => x.team.id === d.team.id); t.score = String(t.score - 1); } } } });
  assert.equal(dry(r, 'goal').length, goals);
  assert.equal(dry(r, 'goal_off').length, 0);
});
await test('board stuck on "scheduled" mid-match: no second kick-off or goals', async () => {
  const r = await replay(...ID, { mutate: (e, now, k) => { if (now > k.ko + 1800 && now < k.ko + 1980) { e.status.type = { name: 'STATUS_SCHEDULED', state: 'pre' }; e.competitions[0].details = []; for (const t of e.competitions[0].competitors) t.score = '0'; } } });
  assert.equal(dry(r, 'goal').length, goals); assert.equal(dry(r, 'kickoff').length, 1);
});
await test('red card taken back: reply and edit', async () => {
  const id = ['esp.1', '401882785'];
  const r = await replay(...id, { mutate: (e, now, k) => { if (now > k.ko + 45 * 60) { const c = e.competitions[0]; c.details = c.details.filter((d) => !d.redCard); } } });
  assert.equal(dry(r, 'red').length, 1); assert.equal(dry(r, 'red_off').length, 1);
  assert.match(dry(r, 'red_edit').at(-1).text, /cancelled/);
});
await test('postponed match: one notice, then silence', async () => {
  const r = await replay(...ID, { mutate: (e, now, k) => { if (now > k.ko - 240) e.status.type = { name: 'STATUS_POSTPONED', state: 'post' }; } });
  assert.equal(dry(r, 'notice').length, 1); assert.equal(dry(r, 'goal').length, 0); assert.equal(dry(r, 'fulltime').length, 0);
});
await test('no key moments long after full time', async () => {
  for (const r of [base, await replay('esp.1', '401882785')]) {
    const end = Date.parse(dry(r, 'fulltime')[0].time);
    assert.ok(dry(r, 'moments').every((x) => Date.parse(x.time) - end <= 120000));
  }
});
await test('corrections reach both topics: changed scorer, red card taken back, VAR', async () => {
  let first;
  const wrong = await replay(...ID, { mutate: (e, now) => { const d = scoring(e)[0]; if (d) { first ??= now; if (now - first < 240) d.athletesInvolved = [{ id: '999', displayName: 'Wrong Player' }]; } } });
  const red = await replay('esp.1', '401882785', { mutate: (e, now, k) => { if (now > k.ko + 45 * 60) { const c = e.competitions[0]; c.details = c.details.filter((d) => !d.redCard); } } });
  const vAR = await replay('eng.1', '401879216');
  const same = (r) => { const end = finalTexts(r.log); for (const k of r.posted.filter((p) => ['goal', 'red'].includes(p.kind) && !p.event_key.endsWith('@live')).map((p) => p.event_key)) assert.equal(end.get(`${k}@live`)?.replace('⏪ ', ''), end.get(k), k); };
  for (const r of [wrong, red, vAR]) {
    same(r); // the Live copy is sent a moment later, so it may start with the assist, but both end the same
    for (const k of ['kickoff', 'goal_off', 'red_off', 'halftime', 'halftime_edit', 'fulltime', 'fulltime_edit']) {
      assert.deepEqual(live(r, k).map((x) => [x.text, x.action, x.target]), dry(r, k).map((x) => [x.text, x.action, x.target && x.target + '@live']), k);
    }
  }
  assert.equal(live(vAR, 'goal_off').length, 2); assert.ok(live(red, 'red_off').length === 1);
  assert.ok([...finalTexts(wrong.log).values()].every((t) => !t.includes('Wrong')));
});
await test('Telegram refuses every 5th call: nothing lost, nothing doubled, final texts right', async () => {
  let i = 0;
  const r = await replay(...ID, { live: true, refuse: () => (++i % 5 === 0 ? { ok: false, error_code: 429, parameters: { retry_after: 7 } } : null) });
  const want = finalTexts(base.log);
  for (const [k, text] of want) if (!/:km:/.test(k)) assert.equal(r.telegram.shown.get(r.posted.find((p) => p.event_key === k).telegram_message_id)?.text, text, k);
  const posts = r.telegram.calls.filter((c) => c.method !== 'editMessageText').map((c) => c.message_thread_id + c.text);
  assert.equal(new Set(posts).size, posts.length);
});
await test('one message Telegram always rejects does not block the others', async () => {
  const r = await replay(...ID, { live: true, refuse: (m, b) => (b.text?.includes('🟢') ? { ok: false, error_code: 500, description: 'Internal' } : null) });
  assert.equal(r.posted.filter((p) => p.kind === 'goal' && p.status === 'sent').length, goals * 2);
  assert.ok(r.telegram.owner.length <= 4 && r.telegram.owner.length >= 1, JSON.stringify(r.telegram.owner));
});
await test('pause from 20 to 70 minutes: events skipped, never sent late, no doubles; play resumes normally', async () => {
  const { pause, resume } = await import('../src/control.js');
  let a, b, atPause, atResume;
  const id = ['eng.1', '401879216']; // goals 29', 67'; VAR 81', 87'
  const r = await replay(...id, { live: true, onMinute: async (env, now, k, t) => {
    if (!a && now > k.ko + 20 * 60) { a = now; await pause(env); atPause = t.calls.length; }
    if (!b && now > k.sh + 24 * 60) { b = now; atResume = t.calls.length; await resume(env); }
  } });
  assert.equal(atPause, atResume);
  const texts = r.telegram.calls.map((c) => c.text);
  assert.ok(!texts.some((t) => /^29' |^67' |⏸ Half-time:/m.test(t) && !t.includes('🏁')), 'something from the pause came out');
  assert.equal(r.posted.filter((p) => p.kind === 'goal' && p.status === 'sent').length, 4);
  assert.equal(r.posted.filter((p) => p.kind === 'goal_off' && p.status === 'sent').length, 4);
  assert.match(texts.at(-1), /0–2 Hull/);
  assert.equal(JSON.parse(r.result.goals).length, 2);
});
await test('first match report: once, privately, after full time', async () => {
  const r = await replay(...ID, { live: true, report: true });
  const reports = r.telegram.owner.filter((x) => x.startsWith('📋'));
  assert.equal(reports.length, 1); assert.match(reports[0], /Chelsea 3–0 Liverpool[\s\S]*Errors: none/);
});

const liveShown = (r) => { const t = r.telegram.shown.get(r.posted.find((p) => p.kind === 'kickoff' && p.event_key.endsWith('@live')).telegram_message_id).thread; return [...r.telegram.shown.values()].filter((x) => x.thread === t); };
await test('ESPN details missing at half-time and full-time: posted after 2 minutes anyway, nothing from the half after it', async () => {
  const id = ['eng.1', '401879216'];
  let k; const real = globalThis.Response;
  for (const which of ['ht', 'ft']) {
    let now, broken = 0;
    const p = replay(...id, { live: true, onMinute: (env, n, marks) => {
      now = n; k = marks;
      if (n - marks.ko < -5000) { const f = globalThis.fetch; if (!f.wrapped) { globalThis.fetch = async (u, i) => { if (u.includes('/summary') && now >= k[which] - 60 && now < k[which] + 240) { broken++; return new real('', { status: 503 }); } return f(u, i); }; globalThis.fetch.wrapped = 1; } }
    } });
    const r = await p;
    assert.ok(broken > 0);
    const kind = which === 'ht' ? 'halftime' : 'fulltime', row = r.sent.find((x) => x.kind === kind);
    const late = Date.parse(row.time) / 1000 - k[which];
    assert.ok(late >= 100 && late <= 200, `${kind} after ${late} s`);
    assert.equal(r.sent.filter((x) => x.kind === kind).length, 2);
    assert.ok(!row.text.includes('Possession'));
    assert.ok(r.telegram.shown.get(row.message_id).text.includes('Possession'), 'stats added by edit');
    assert.deepEqual(orderProblems(liveShown(r)), []);
  }
});
await test('VAR card upgrade is part of the red card message, not a separate later line', async () => {
  const r = await replay('esp.1', '401882785', { live: true });
  const red = liveShown(r).filter((x) => x.text.includes('RED CARD'));
  assert.equal(red.length, 1);
  assert.match(red[0].text, /^🟥 RED CARD! Real Madrid\n33' Aurélien Tchouaméni\nAthletic 0–0 Real Madrid\n🖥 Upgraded to red after a VAR review/);
  assert.ok(!liveShown(r).some((x) => /card upgraded/.test(x.text)));
});
await test('goal message: team, bold score, scorer, assist line added by edit', async () => {
  const r = await replay('esp.1', '401882785');
  const first = "<b>⚽ GOAL! Athletic</b>\nAthletic <b>1</b>–0 Real Madrid\n51' Aymeric Laporte";
  assert.equal(dry(r, 'goal')[0].text, first);
  assert.equal(dry(r, 'goal_edit')[0].text, first + ' (header)\n🅰️ Álex Berenguer');
  assert.equal(dry(r, 'kickoff')[0].text, '🟢 KICK-OFF: Athletic vs Real Madrid\n🏟️ San Mamés');
});
await test('idle league: says when it is next needed, and is needed again in time for the line-ups', async () => {
  const env = { DB: fakeD1(), DRY_RUN: 'true', TG_GROUP_ID: 'GROUP', TG_OWNER_CHAT_ID: 'OWNER' };
  const now = 1_800_000_000, ko = now + 5 * 3600;
  env.DB.raw.prepare("INSERT INTO matches (event_id, league, home, away, kickoff_utc, updated_at) VALUES ('1','eng.1','A','B',?,0)").run(ko);
  for (const d of [0, 1]) env.DB.raw.prepare('INSERT INTO settings VALUES (?,?)').run(`fixtures:eng.1:${d}`, String(now - 60));
  const none = async () => { throw new Error('no calls expected'); };
  globalThis.fetch = none;
  const r = await runLeague(env, 'eng.1', now, { summary: none, kick: none, report: none });
  assert.equal(r.state, 'idle'); assert.equal(r.wake, ko - 75 * 60);
  env.DB.raw.prepare('DELETE FROM matches').run();
  assert.equal((await runLeague(env, 'eng.1', now, {})).wake, now - 60 + 6 * 3600);
  env.DB.raw.prepare("INSERT INTO posted_events (event_key, league, kind, status, posted_at) VALUES ('x','eng.1','goal','queued',?)").run(now);
  assert.equal((await runLeague(env, 'eng.1', now, { kick: async () => {} })).wake, undefined);
});
await test('several matches at half-time in one minute: up to 3 get their details at once, before anything else', async () => {
  const m = (id, status, state) => ({ event_id: id, status, state });
  const list = [m('goal', 'live', { hot: 3, due: 5 }), m('a', 'ht', { htWait: 9, due: 9 }), m('b', 'ft', { ftWait: 9, due: 9 }), m('c', 'ht', { htWait: 9, due: 9 }), m('d', 'ht', { htWait: 9, due: 9 })];
  assert.equal(pickSummaries(list, 10).length, 3);
  assert.ok(pickSummaries(list, 10).every((x) => x.event_id !== 'goal'));
  assert.deepEqual(pickSummaries(list.slice(0, 1), 10).map((x) => x.event_id), ['goal']);
});
await test('team codes: the map holds 96 teams, 3 characters, unique in their league', async () => {
  const map = (await import('../../config/team_codes.json', { with: { type: 'json' } })).default;
  assert.deepEqual(Object.values(map).map((l) => Object.keys(l).length), [20, 20, 20, 18, 18]);
  for (const l of Object.values(map)) { const c = Object.values(l).map((x) => x.code); assert.equal(new Set(c).size, c.length); assert.ok(c.every((x) => /^[A-Z][A-Z0-9]{2}$/.test(x))); }
  const code = (league, home_id, o = {}) => tableCode({ league, home_id, home_code: 'ZZZ', home: 'X', away: 'Other', ...o }, 'home');
  assert.deepEqual([code('eng.1', '382'), code('esp.1', '99'), code('ger.1', '131'), code('fra.1', '176')], ['MCI', 'MLG', 'B04', 'MAR']);
  // A new team: ESPN's code if it fits the name, else the first letters, never a code that is taken.
  assert.equal(newCode('SOU', 'Southampton', new Set()), 'SOU'); assert.equal(newCode('MCF', 'Málaga', new Set()), 'MAL');
  assert.equal(newCode('MCF', 'Málaga', new Set(['MAL'])), 'MAA'); assert.equal(newCode('SOUT', 'Southampton', new Set(['SOU'])), 'SOT'); assert.equal(newCode(null, '1. FC Ö', new Set()), 'FCO');
  assert.deepEqual(Object.values(leagueCodes('eng.1', [{ id: '9', abbreviation: 'LIV', name: 'Livingston' }, { id: '364', abbreviation: 'LIV', name: 'Liverpool' }])).sort(), ['LII', 'LIV']);
  const two = { league: 'eng.1', home: 'Same Town', away: 'Same Town B', state: {} };
  assert.notEqual(tableCode(two, 'home'), tableCode(two, 'away')); assert.equal(code('eng.1', '9', { state: { codes: { home: 'ABC' } } }), 'ABC');
});
