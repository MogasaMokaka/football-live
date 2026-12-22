// Live topic order, 30-second checks, late corrections and records. Usage: node test/live.mjs
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { applyBoard, applyLate, applySummary, pickSummaries, reserve } from '../src/engine.js';
import { runLate } from '../src/core.js';
import { fakeD1, replay } from './replay.mjs';
const test = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { console.log('FAIL', name, '\n', e.stack.slice(0, 900)); process.exitCode = 1; } };
const T = 1_800_000_000;
const match = (state = {}, o = {}) => ({ event_id: 'm', league: 'eng.1', home: 'Home', away: 'Away', status: 'live', kickoff_utc: T - 4000, home_score: 0, away_score: 0, clock: '', state: { n: 0, goals: [], reds: [], seen: [], ...state }, ...o });
const ev = (h, a, details = [], clock = 4000) => ({ name: 'STATUS_SECOND_HALF', state: 'in', clock, display: '66\'', kickoff: T, homeScore: h, awayScore: a, details });
const goal = (min, id, name, o = {}) => ({ goal: true, red: false, t: 'home', id, name, v: min * 60, d: `${min}'`, og: 0, pen: 0, ...o });
const play = (id, min, type, name, text, o = {}) => ({ id: String(id), type, t: 'home', v: min * 60, d: `${min}'`, w: T - 4000 + min * 60, p: 2, people: [{ id: name, name }], text, ...o });
const booking = (id, min, name = 'B' + id) => play(id, min, 'Yellow Card', name, 'x');
const sum = (plays = [], events = []) => ({ plays, events, rosters: {}, stats: {}, ht: null, score: null });
const scored = (g, o = {}) => ({ goal: true, type: 'Goal', t: g.t, v: g.v, d: g.d, w: T - 4000 + g.v, people: [{ id: g.id, name: g.name }], text: '', ...o });
const inLive = (ops) => ops.filter((o) => o.topic === 'live').map((o) => o.text.replace(/<[^>]+>/g, '').split('\n'));

await test('goal: main topic at once, Live gets older moments, the goal, then newer moments', () => {
  const m = match({ kmAt: T - 5 }), g = goal(64, '9', 'Nine');
  const main = applyBoard(m, ev(1, 0, [g]), T);
  assert.deepEqual(main.map((o) => [o.kind, o.topic, !!o.solo]), [['goal', 'main', true]]);
  const { ops } = applySummary(m, sum([booking(1, 61), booking(3, 65), booking(2, 63)], [scored(g)]), T);
  const live = inLive(ops);
  assert.deepEqual(live.map((x) => x[0]), ['🎙 Home 0–0 Away', '⚽ GOAL! Home', '🎙 Home 1–0 Away']);
  assert.deepEqual(live[0].slice(1).map((l) => l.split(' ')[0]), ["61'", "63'"]); assert.match(live[2][1], /^65'/);
  assert.ok(ops.filter((o) => o.kind === 'moments').every((o) => o.prio === 0));
  assert.deepEqual(applySummary(m, sum([booking(1, 61), booking(3, 65), booking(2, 63)], [scored(g)]), T + 100).ops, []);
});
await test('penalty goal: the VAR line goes out right before it; main topic does not get it afterwards', () => {
  const m = match(), g = goal(66, '9', 'Nine', { pen: 1 });
  applyBoard(m, ev(1, 0, [g]), T);
  const { ops } = applySummary(m, sum([play(5, 64, 'VAR - Referee decision cancelled', 'X', 'VAR Decision: Penalty Home.')], [scored(g, { type: 'Penalty - Scored' })]), T);
  assert.match(inLive(ops)[0][1], /^64' 🖥 VAR: penalty to Home$/); assert.match(inLive(ops)[1][0], /GOAL/);
  assert.equal(ops.filter((o) => o.kind === 'var').length, 0);
});
await test('VAR decision on its own: main topic and Live at once, no waiting for the next message', () => {
  const m = match({ kmAt: T - 10 }), v = play(5, 64, 'VAR - Referee decision cancelled', 'X', 'VAR Decision: No Penalty Home.');
  const { ops } = applySummary(m, sum([booking(1, 63), v]), T);
  const main = ops.find((o) => o.kind === 'var');
  assert.equal(main.text, "<b>🖥 VAR: no penalty for Home</b>\nHome 0–0 Away\n⏱ 64'"); assert.equal(main.topic, 'main');
  assert.equal(inLive(ops)[0].length, 3);
});
await test('a VAR check that is still going on is not posted; its decision is, when ESPN rewrites the line', () => {
  const m = match({ kmAt: T - 10 }), line = (text) => play(5, 64, 'VAR - Referee decision cancelled', 'X', text);
  assert.equal(applySummary(m, sum([line('VAR Checking: Red Card X (Home).')]), T).ops.filter((o) => /VAR/.test(o.text)).length, 0);
  assert.match(applySummary(m, sum([line('VAR Decision: No Red Card X (Home).')]), T + 60).ops.find((o) => o.kind === 'var').text, /^<b>🖥 VAR: no red card for X/);
});
await test('"goal stands" never comes before the goal', () => {
  const m = match(), v = play(5, 64, 'VAR - Referee decision cancelled', 'Nine', 'VAR Decision: Goal Home 1-0 Away (Nine).', { people: [] });
  assert.deepEqual(applySummary(m, sum([v]), T).ops, []);
  const g = goal(64, '9', 'Nine'); applyBoard(m, ev(1, 0, [g]), T + 30);
  const { ops } = applySummary(m, sum([v], [scored(g)]), T + 30);
  assert.match(ops.find((o) => o.kind === 'var').text, /Nine's goal stands/);
});
await test('published late: marked with ⏪, for lines and for goals', () => {
  const m = match(); applySummary(m, sum([booking(1, 70)]), T);
  const late = applySummary(m, sum([booking(1, 70), booking(2, 66), booking(3, 71)]), T + 100).ops;
  assert.deepEqual(inLive(late)[0].slice(1).map((l) => l.slice(0, 5)), ["66' ⏪", "71' 🟨".slice(0, 5)]);
  const g = goal(65, '9', 'Nine'); applyBoard(m, ev(1, 0, [g]), T + 130);
  const { ops } = applySummary(m, sum([], [scored(g, { people: [{ id: '9', name: 'Nine' }, { id: '8', name: 'Eight' }] })]), T + 130);
  assert.match(inLive(ops)[0][0], /^⏪ ⚽ GOAL/); assert.ok(!ops.find((o) => o.kind === 'goal_edit').text.includes('⏪'));
});
await test('moments after a goal the board does not show yet wait for it, at most 90 seconds', () => {
  const m = match(), g = goal(64, '9', 'Nine'), s = sum([booking(1, 62), booking(2, 65)], [scored(g)]);
  assert.equal(inLive(applySummary(m, s, T).ops)[0].length, 2);
  assert.equal(applySummary(m, s, T + 88).ops.length, 0);
  assert.match(inLive(applySummary(m, s, T + 95).ops)[0][1], /^65'/);
});
await test('more than 5 lines: a second message, nothing cut; a shot rewritten as a near miss is still posted', () => {
  const m = match(), miss = play(50, 64, 'Shot Off Target', 'S', 'Attempt missed. S right footed shot misses to the right.');
  const { ops } = applySummary(m, sum([...Array.from({ length: 7 }, (_, i) => booking(i + 1, 60)), miss]), T);
  assert.deepEqual(inLive(ops).map((x) => x.length - 1), [5, 2]); assert.equal(new Set(ops.map((o) => o.key)).size, 2);
  const again = applySummary(m, sum([{ ...miss, text: 'Attempt missed. S right footed shot is close, but misses to the right.' }]), T + 100).ops;
  assert.match(inLive(again)[0][1], /😮 S/);
});
await test('cancel rules count seconds, not checks', () => {
  const g = goal(60, '9', 'Nine'), m = match(); applyBoard(m, ev(1, 0, [g]), T); applySummary(m, sum([], [scored(g)]), T);
  const kinds = []; let at;
  for (let s = 30; s <= 240; s += 30) { const k = applyBoard(m, ev(0, 0), T + s).map((o) => o.kind); if (k.includes('goal_off')) at ??= s; kinds.push(...k); }
  assert.equal(at, 210); assert.equal(kinds.filter((k) => k === 'goal_off').length, 1); // missing since 30 s
  const r = match(), red = { red: true, goal: false, t: 'home', id: '4', name: 'R', v: 3600, d: "60'" }; applyBoard(r, ev(0, 0, [red]), T);
  assert.equal(applyBoard(r, ev(0, 0), T + 30).filter((o) => o.kind === 'red_off').length, 0); assert.equal(applyBoard(r, ev(0, 0), T + 60).filter((o) => o.kind === 'red_off').length, 0);
  assert.equal(applyBoard(r, ev(0, 0), T + 90).filter((o) => o.kind === 'red_off').length, 1);
});
await test('scores board is never behind: a listed goal counts before ESPN raises the score', () => {
  const m = match(); applyBoard(m, ev(0, 0, [goal(60, '9', 'Nine')]), T); assert.equal(m.home_score, 1);
  applyBoard(m, ev(0, 0, []), T + 300); assert.equal(m.home_score, 0);
});
await test('summaries: 3 live matches a minute for 5 matches, line-ups every 2 minutes from 75 minutes before', () => {
  const live = [1, 2, 3, 4, 5].map((i) => match({}, { event_id: 'm' + i })), n = Object.fromEntries(live.map((m) => [m.event_id, 0]));
  for (let s = 0; s < 600; s += 30) for (const m of pickSummaries(live, T + s)) { reserve(m, T + s); n[m.event_id]++; }
  const total = Object.values(n).reduce((a, b) => a + b); assert.ok(total <= 30 && total >= 28, 'reads ' + total); assert.ok(Math.min(...Object.values(n)) >= 5);
  const pre = match({}, { status: 'pre', kickoff_utc: T + 80 * 60 }), at = [];
  for (let s = 0; s < 1200; s += 60) for (const m of pickSummaries([pre], T + s)) { reserve(m, T + s); at.push(80 - s / 60); }
  assert.deepEqual(at.slice(0, 4), [75, 73, 71, 69]);
});
await test('ESPN details down when a goal is scored: both topics still get it at that check', async () => {
  let t0; const real = globalThis.Response;
  const r = await replay('eng.1', '401879213', { live: true, onMinute: (env, n, k) => { t0 = n; const f = globalThis.fetch; if (!f.wrapped) { globalThis.fetch = async (u, i) => (u.includes('/summary') && t0 > k.ko && t0 < k.ko + 1800 ? new real('', { status: 503 }) : f(u, i)); globalThis.fetch.wrapped = 1; } } });
  const g = r.posted.filter((p) => p.kind === 'goal' && p.event_key.includes(':goal:1'));
  assert.equal(g.length, 2); assert.equal(g[0].posted_at, g[1].posted_at); assert.ok(g.every((p) => p.status === 'sent'));
  const log = r.env.DB.raw.prepare('SELECT source, text, count(*) AS c FROM espn_log GROUP BY source, text').all();
  assert.ok(log.some((x) => x.source === 'fail' && /503/.test(x.text)));
  assert.equal(log.find((x) => x.source === 'scoreboard' && x.text === 'goal').c, 3); assert.equal(log.find((x) => x.source === 'details' && x.text === 'goal').c, 3);
});
await test('late check: changed stats edit the full-time message in both topics and the results row, nothing else', async () => {
  const r = await replay('eng.1', '401879213', { live: true }), env = r.env, rows = (q) => env.DB.raw.prepare(q).all();
  const full = structuredClone(r.full); const shots = full.boxscore.teams.find((x) => x.homeAway === 'home').statistics.find((x) => x.name === 'totalShots');
  const before = rows('SELECT * FROM posted_events').length, now = rows('SELECT state FROM matches').map((x) => JSON.parse(x.state).ftAt)[0] + 1800;
  globalThis.fetch = async () => new Response(JSON.stringify(full));
  assert.equal((await runLate(env, '401879213', now)).queued, 0);
  shots.displayValue = '77';
  assert.equal((await runLate(env, '401879213', now + 5400)).queued, 2);
  const added = rows('SELECT * FROM posted_events').slice(before); assert.deepEqual(added.map((p) => p.kind), ['fulltime_edit', 'fulltime_edit']);
  assert.match(added[0].payload, />77</); assert.equal(JSON.parse(rows('SELECT stats FROM results')[0].stats).home.totalShots, '77'); assert.equal(rows('SELECT status FROM matches')[0].status, 'done');
  globalThis.fetch = async () => new Response('', { status: 503 }); await assert.rejects(runLate(env, '401879213', now), /ESPN/);
});

registerHooks({ resolve: (s, c, n) => (s === 'cloudflare:workers' ? { url: 'data:text/javascript,export class DurableObject{constructor(c,e){this.ctx=c;this.env=e}};export class WorkerEntrypoint{}', shortCircuit: true } : n(s, c)) });
const { Clock } = await import('../src/index.js');
await test('clock: 30 s while a match is live (that league only), 60 s otherwise; board after a goal; late checks', async () => {
  const realNow = Date.now, t0 = T - (T % 60); let t = t0; Date.now = () => t * 1000;
  const kv = new Map(), runs = [], lates = [], boards = [], u = { r: 0, w: 0 }; let alarm = null, goalAt = 0, failLate = 1;
  const storage = { get: async (k) => structuredClone(kv.get(k)), put: async (k, v) => void kv.set(k, structuredClone(v)), delete: async (k) => void kv.delete(k), getAlarm: async () => alarm, setAlarm: async (x) => { alarm = x; } };
  const SELF = { league: async (l) => { if (!['eng.1', 'esp.1'].includes(l)) return { usage: u, state: 'idle', wake: t + 99999 }; runs.push([l, t - t0]); const live = l === 'eng.1' && t - t0 >= 120 && t - t0 < 600; return { usage: u, state: 'active', live: live ? 1 : 0, board: t, scored: live && t - t0 === goalAt, over: l === 'eng.1' && t - t0 === 600 ? ['77'] : [] }; },
    table: async () => ({ usage: u }), board: async () => { boards.push(t - t0); return { usage: u, live: t - t0 < 600, hash: 'x' }; }, late: async (id) => { lates.push([id, (t - t0 - 600) / 60]); if (failLate-- > 0) throw new Error('ESPN HTTP 503'); return { usage: u, queued: 0 }; } };
  const c = new Clock({ storage }, { DRY_RUN: 'true', SELF, DB: fakeD1() }); goalAt = 270;
  await c.start(); t = alarm / 1000; const first = t - t0;
  const m0 = kv.get('mon'); m0.wake = Object.fromEntries((await import('../src/competitions.js')).ALL_COMPS.filter((l) => !['eng.1', 'esp.1'].includes(l)).map((l) => [l, t + 99999])); kv.set('mon', m0);
  while (t - t0 < 9000) { await c.alarm(); t = alarm / 1000; }
  const at = (l) => runs.filter((x) => x[0] === l).map((x) => x[1]);
  assert.deepEqual(at('eng.1').slice(0, 5), [first, 120, 150, 180, 210]); assert.deepEqual(at('eng.1').filter((x) => x >= 570 && x < 800), [570, 600, 660, 720, 780]);
  assert.deepEqual(at('esp.1').slice(0, 4), [60, 120, 180, 240]);
  assert.ok(boards.includes(270) && boards.every((x, i) => !i || x - boards[i - 1] >= 30));
  assert.equal((await c.report()).every, 60);
  assert.deepEqual(lates, [['77', 30], ['77', 40], ['77', 120]]); // the first try failed and was repeated
  Date.now = realNow;
});
assert.equal(typeof applyLate, 'function');
