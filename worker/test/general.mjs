// General topic, tables, alerts, breaks, pause corrections and the results feed. Usage: node test/general.mjs [--show]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import { pause, resultsFeed, resume, status } from '../src/control.js';
import { LEAGUES, runBoard, runLeague, runTable } from '../src/core.js';
import { applySummary } from '../src/engine.js';
import { espnDay } from '../src/espn.js';
import { dispatchDaily, healthReport } from '../src/ops.js';
import { commit } from '../src/store.js';
import { isBig, rankOf } from '../src/table.js';
import { watch } from '../src/watch.js';
import { drain, fakeD1, fakeTelegram, replay } from './replay.mjs';

const show = process.argv.includes('--show');
const test = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { console.log('FAIL', name, '\n', e.stack.slice(0, 900)); process.exitCode = 1; } };
const quiet = { log: console.log, error: console.error };
const row = (id, rank) => ({ id, name: 'T' + id, code: 'TTT', rank, p: 10, w: 1, d: 1, l: 1, gd: 0, pts: 1 });
const ranks = (h, a) => (full) => { const c = full.header.competitions[0].competitors, id = (s) => c.find((x) => x.homeAway === s).team.id; return [row('0', 99), row(id('home'), h), row(id('away'), a)].sort((x, y) => x.rank - y.rank); };
const general = (r) => [...r.telegram.shown.values()].filter((x) => !x.thread).map((x) => x.text);
let now = 1_797_080_400; // 12 Dec 2026, 16:00 EAT
function setup({ espn = () => null, refuse } = {}) {
  const telegram = fakeTelegram(() => now, { refuse }), env = { DB: fakeD1(), DRY_RUN: 'false', TG_GROUP_ID: 'GROUP', TG_OWNER_CHAT_ID: '42', TG_TOKEN_GENERAL: 'G', TG_TOKEN_EPL: 'E', RESULTS_TOKEN: 'secret-token' };
  globalThis.fetch = async (url, init) => { if (url.includes('espn')) { const j = espn(url); return j ? new Response(JSON.stringify(j)) : new Response('', { status: 503 }); } return new Response(JSON.stringify(telegram.handle(url, JSON.parse(init.body)))); };
  const io = { now: () => now, sleep: async (ms) => { now += ms / 1000; } };
  const rows = (q) => env.DB.raw.prepare(q).all();
  return { telegram, env, rows, go: (who) => drain(env, who, io, now + 30), exec: (q) => env.DB.raw.exec(q), group: () => telegram.calls.filter((c) => c.chat_id === 'GROUP') };
}

await test('big moments on real matches: right ones, once each, edited after VAR', async () => {
  const sampleDir = new URL('../../data/samples/', import.meta.url);
  if (!fs.existsSync(sampleDir)) return console.log('  (skipped: no data/samples)');
  const all = [];
  for (const f of fs.readdirSync(sampleDir).filter((x) => /_summary_/.test(x))) {
    const [, l, id] = f.match(/^(\w+\.\d)_summary_(\d+)/);
    const r = await replay(l, id, { live: true, table: ranks(9, 12) });
    const g = general(r); all.push(...g);
    assert.equal(r.errors.length, 0, r.errors[0]);
    assert.equal(new Set(r.posted.filter((p) => p.kind === 'big').map((p) => p.event_key)).size, g.length);
    assert.ok(g.every((t) => !/undefined|null|NaN|red card in a big|Leaders/i.test(t)), g.join());
  }
  if (show) console.log(all.join('\n\n'));
  assert.ok(all.length > 5 && all.length < 53, 'moments: ' + all.length);
});
await test('leader drops points, red card in a big game; nothing for quiet matches', async () => {
  const r = await replay('esp.1', '401882785', { live: true, table: ranks(7, 1) }); // Athletic 1-1 Real Madrid, red card
  const g = general(r);
  assert.equal(g.length, 2, g.join('\n'));
  assert.match(g[0], /Red card in a big game! Real Madrid/); assert.match(g[1], /Leaders Real Madrid are held!/);
  if (show) console.log(g.join('\n\n'));
  const v = general(await replay('eng.1', '401879216', { live: true, table: ranks(2, 3) }));
  assert.equal(v.length, 0, v.join('\n')); // the late goals only made it 1-2
});
await test('rules: big game and positions early in the season', () => {
  assert.ok(isBig(6, 2) && isBig(1, 18) && !isBig(7, 2) && !isBig(0, 1));
  assert.equal(rankOf([{ ...row('5', 1), p: 2 }], '5'), 0); assert.equal(rankOf(null, '5'), 0);
});
await test('big moments: at most 6 an hour, places kept for the biggest', async () => {
  const q = setup();
  const add = (n, prio) => commit(q.env, { event_id: `m${n}`, league: 'eng.1', state: {} }, JSON.stringify([undefined, undefined, undefined, undefined, {}]), [{ kind: 'big', action: 'post', key: `m${n}:big`, text: `p${prio}`, topic: 'general', league: 'general', prio, at: 0 }], Math.floor(now));
  for (let i = 0; i < 5; i++) await add(i, 2);
  await q.go('general'); assert.equal(q.group().length, 4);
  await add(10, 1); await add(11, 1); await add(12, 0); await add(13, 0);
  await q.go('general'); now += 5; await q.go('general');
  assert.deepEqual(q.group().map((c) => c.text), ['p2', 'p2', 'p2', 'p2', 'p0', 'p0']);
  now += 3700; await add(14, 2); await q.go('general'); assert.equal(q.group().length, 7);
});
await test('VAR: Live messages that showed the wrong score are corrected, others are left alone', async () => {
  const r = await replay('eng.1', '401879216', { live: true });
  const live = [...r.telegram.shown.values()].map((x) => x.text).filter((t) => t.includes('🎙'));
  const fixed = live.find((t) => /^81' 🧤 António Silva/m.test(t));
  assert.match(fixed, /^<b>🎙 Bournemouth 0–2 Hull<\/b>\n81'/);
  assert.ok(!live.some((t) => t.includes('1–2')));
  // A message posted between the goal and the decision did show it, so its first line is corrected.
  const m = { event_id: 'x', league: 'eng.1', home: 'H', away: 'A', status: 'live', kickoff_utc: 0, home_score: 1, away_score: 0, state: { n: 1, goals: [{ n: 1, t: 'home', id: '5', name: 'P', v: 600, d: "10'", s: [1, 0], at: 0 }], reds: [], seen: [], km: [{ k: 'x:km:1', g: [] }, { k: 'x:km:2', g: [1] }] } };
  const { ops } = applySummary(m, { events: [], plays: [{ id: '9', type: 'Deleted After Review', t: 'home', v: 600, d: "10'", people: [{ name: 'P' }], text: 'GOAL OVERTURNED' }], rosters: {}, stats: {} }, 700);
  assert.deepEqual(ops.filter((o) => o.kind === 'moments_edit').map((o) => [o.target, o.text]), [['x:km:2', '<b>🎙 H 0–0 A</b>']]);
});
await test('VAR correction reaches a Live message that was joined into another one', async () => {
  const q = setup(), m = { event_id: 'a', league: 'eng.1', state: {} }, same = JSON.stringify([undefined, undefined, undefined, undefined, {}]);
  const add = (op) => commit(q.env, m, same, [{ action: 'post', topic: 'live', ...op }], Math.floor(now));
  await add({ kind: 'moments', key: 'k1', text: "H 0–0\n1' a" }); await add({ kind: 'moments', key: 'k2', text: "H 1–0\n2' b" });
  await q.go('eng.1');
  await add({ kind: 'moments_edit', action: 'edit', key: 'k2:e1', target: 'k2', text: 'H 0–0' }); await q.go('eng.1');
  assert.deepEqual([...q.telegram.shown.values()].map((x) => x.text), ["H 0–0\n1' a\n2' b"]);
});
await test('after /resume: corrections to earlier messages are sent, posts from the pause are not', async () => {
  let a, b;
  // Pause after the first VAR goal is posted (81') and before it is ruled out; resume before full-time.
  const r = await replay('eng.1', '401879216', { live: true, onMinute: async (env, n, k, t) => {
    const goals = [...t.shown.values()].filter((x) => x.text.includes('Justin Kluivert') && x.text.includes('GOAL!')).length;
    if (!a && goals === 2) { a = n; await pause(env); t.at = t.calls.length; }
    if (a && !b && n - a >= 4 * 60) { b = n; assert.equal(t.calls.length, t.at); await resume(env, n); }
  } });
  assert.ok(b);
  const texts = [...r.telegram.shown.values()].map((x) => x.text);
  assert.equal(texts.filter((t) => t.startsWith('<s>') && t.includes('Justin Kluivert') && t.includes('Ruled out by VAR')).length, 2);
  assert.ok(!texts.some((t) => t.includes('NO GOAL') && t.includes("81'")), 'a post from the pause came out');
});

const game = (id, l, h, a, ko, st = 'pre', hs = 0, as = 0) => `INSERT INTO matches (event_id, league, home, away, kickoff_utc, status, home_score, away_score, updated_at) VALUES ('${id}','${l}','${h}','${a}',${ko},'${st}',${hs},${as},0);`;
await test('scores board: one message a day, edited only on change, ends as final scores', async () => {
  now = 1_797_080_400; const q = setup();
  q.exec(game('1', 'eng.1', 'Leeds', 'Hull', now) + game('2', 'esp.1', 'Betis', 'Elche & Co', now + 7200) + game('3', 'eng.1', 'Old', 'Day', now - 86000));
  let hash; const step = async (clocks = {}) => { const b = await runBoard(q.env, clocks, hash, Math.floor(now)); hash = b.hash; await q.go('general'); now = Math.ceil(now) + 300; return b; };
  await step(); assert.equal(q.group().length, 0); // nothing live yet
  q.exec("UPDATE matches SET status='live', home_score=1 WHERE event_id='1'");
  await step({ 1: "5'" }); await step({ 1: "5'" }); await step({ 1: "12'" });
  q.exec("UPDATE matches SET status='done' WHERE event_id='1'"); await step();
  q.exec("UPDATE matches SET status='ft' WHERE event_id='2'"); const last = await step();
  assert.ok(last.over); assert.deepEqual(q.group().map((c) => c.method), ['sendMessage', 'editMessageText', 'editMessageText', 'editMessageText']);
  const [one] = [...q.telegram.shown.values()]; assert.equal(q.telegram.shown.size, 1);
  assert.match(q.group()[1].text, /Live scores<\/b>\nSat 12 Dec[\s\S]*Leeds 1–0 Hull \(12'\)[\s\S]*18:00 Betis v Elche &amp; Co/);
  assert.match(one.text, /🏁 Final scores[\s\S]*Leeds 1–0 Hull\n[\s\S]*Betis 0–0 Elche &amp; Co$/); assert.ok(!one.text.includes('Old'));
});
const standings = (pts) => ({ children: [{ standings: { entries: Array.from({ length: 20 }, (_, i) => ({ team: { id: String(i), abbreviation: 'T' + String.fromCharCode(65 + i) + 'X', shortDisplayName: 'Team' + i }, stats: Object.entries({ rank: i + 1, gamesPlayed: 10, wins: 5, ties: 2, losses: 3, pointDifferential: 3 - i, points: pts - i }).map(([name, value]) => ({ name, value })) })) } }] });
await test('pinned table: posted and pinned once, later only edited, survives a pause', async () => {
  now = 1_797_080_400; let pts = 40; const q = setup({ espn: () => standings(pts) });
  const step = async () => { await runTable(q.env, 'eng.1', Math.floor(now)); await q.go('eng.1'); now = Math.ceil(now) + 900; };
  await pause(q.env); await step(); assert.equal(q.group().length, 0); await resume(q.env, Math.floor(now));
  await step(); await step(); pts = 41; await step();
  await pause(q.env); pts = 42; await step(); await resume(q.env, Math.floor(now)); await q.go('eng.1');
  assert.deepEqual(q.group().map((c) => c.method), ['sendRichMessage', 'pinChatMessage', 'editMessageText', 'editMessageText']);
  const id = [...q.telegram.shown].find(([, x]) => x.text.includes('📊'))[0]; assert.ok(q.group().slice(1).every((c) => c.message_id === id));
  assert.equal((q.telegram.shown.get(id).text.match(/<tr>/g) || []).length, 1 + 6 + 1 + 3 + 1 + 20);
});
await test('a team missing from the code map: owner told once', async () => {
  const j = standings(40), known = ['349', '359', '362', '337', '331', '363', '388', '384', '368', '370', '306', '373', '357', '364', '360', '382', '361', '393', '366'];
  j.children[0].standings.entries.forEach((e, i) => { e.team.id = known[i] ?? '376'; if (i === 19) Object.assign(e.team, { shortDisplayName: 'Southampton', abbreviation: 'SOU' }); });
  now += 100; const q = setup({ espn: () => j });
  for (let i = 0; i < 3; i++) { await runTable(q.env, 'eng.1', Math.floor(now)); now += 4000; }
  const told = q.telegram.calls.filter((c) => c.chat_id === '42').map((c) => c.text);
  assert.equal(told.length, 1); assert.match(told[0], /Premier League: Southampton \(ESPN ID 376\)\n.*as SOU/);
});
await test('a goal goes before table and board edits', async () => {
  const q = setup({ espn: () => standings(40) }); now += 100;
  await runTable(q.env, 'eng.1', Math.floor(now));
  await commit(q.env, { event_id: 'a', league: 'eng.1', state: {} }, JSON.stringify([undefined, undefined, undefined, undefined, {}]), [{ kind: 'goal', action: 'post', key: 'a:goal:1', text: 'GOAL', topic: 'main' }], Math.floor(now));
  await q.go('eng.1'); assert.deepEqual(q.group().map((c) => c.text ?? 'x').slice(0, 2), ['GOAL', 'GOAL']);
});

await test('alerts: ESPN failing, stuck league, missing details, error spike; quiet otherwise', () => {
  const w = {}, t = (min) => 1000 + min * 60, go = (min, v, errors = []) => watch(w, v, t(min), errors).map((x) => x[1].slice(0, 25));
  const ok = { state: 'active', live: 2, board: 1 }, bad = { state: 'error', live: 2, fail: 'ESPN HTTP 503' };
  assert.deepEqual(go(0, { 'eng.1': ok }), []);
  for (const i of [1, 2, 2.5]) assert.deepEqual(go(i, { 'eng.1': bad }), []);
  assert.deepEqual(go(3, { 'eng.1': bad }), ['⚠️ Premier League: no goo']);
  for (const i of [3.5, 4, 40]) assert.deepEqual(go(i, { 'eng.1': bad }), []); // told once
  assert.deepEqual(go(41, { 'eng.1': ok }), ['✅ Premier League: ESPN gi']); assert.deepEqual(go(41.5, { 'eng.1': ok }), []);
  assert.deepEqual(go(43, {}), []); assert.deepEqual(go(44.5, {}), ['⚠️ Premier League: no goo']); // runs die without an answer
  assert.deepEqual(go(46, { 'eng.1': { state: 'active', live: 0, board: 1 } }), ['✅ Premier League: ESPN gi']); assert.deepEqual(go(200, {}), []);
  // A match that should have started counts as live; a league that slept starts counting then.
  const due = { state: 'error', live: 0, due: 1, fail: 'ESPN HTTP 403' }, z = { 'ita.1': { live: 0, ok: 5 } };
  assert.equal(watch(z, { 'ita.1': due }, 90_000, []).length, 0); assert.equal(watch(z, { 'ita.1': due }, 90_120, []).length, 1);
  assert.equal(watch({}, {}, 9000, [8500, 8600, 8700, 8800, 8900]).length, 1); assert.equal(watch({}, {}, 9000, [100, 200, 8700, 8800, 8900]).length, 0);
  // No matches on: a missing fixture list matters after an hour, and not at all during a break.
  const f = { state: 'error', live: 0, fail: 'ESPN timeout' }, a = {}, b = { 'eng.1': { live: 0, ok: 0, rest: '20270801' } };
  assert.equal(watch(a, { 'eng.1': f }, 100, []).length, 0); assert.equal(watch(a, { 'eng.1': f }, 3700, []).length, 1);
  watch(b, { 'eng.1': f }, 100, []); assert.equal(watch(b, { 'eng.1': f }, 9999, []).length, 0);
});
await test('break: one look every 6 hours, no alert, shown in /status, ends in time', async () => {
  now = 1_797_080_400; const day = (d) => `${espnDay(now + d * 86400).replace(/(....)(..)(..)/, '$1-$2-$3')}T08:00Z`; let calls = 0, calendar = [day(-3), day(9)];
  const q = setup({ espn: () => { calls++; return { events: [], leagues: [{ calendar }] }; } });
  const run = () => runLeague(q.env, 'eng.1', Math.floor(now), {});
  assert.equal((await run()).state, 'fixtures'); const r = await run();
  assert.equal(r.state, 'idle'); assert.equal(calls, 1); assert.equal(r.rest, espnDay(now + 9 * 86400)); assert.equal(r.wake, now + 6 * 3600);
  assert.match(await status(q.env, null, now), /Premier League: on a break until 21 Dec/);
  await healthReport(q.env, null, now); assert.match(q.telegram.calls.at(-1).text, /Premier League: 0 new \(0 edits, on a break until 21 Dec\)/);
  calendar = [day(-3), day(2)]; now += 6 * 3600; await run(); await run(); assert.equal(calls, 3); assert.equal((await run()).rest, '');
  assert.match(await status(q.env, null, now), /Premier League: none/);
  // ESPN failure while resting still returns rest so no false alert fires even with empty watch memory.
  const qFail = setup({ espn: () => { throw new Error('ESPN HTTP 503'); } });
  qFail.exec("INSERT INTO settings VALUES ('rest:fra.1', '20270102')");
  const rf = await runLeague(qFail.env, 'fra.1', Math.floor(now), {});
  assert.equal(rf.state, 'error'); assert.equal(rf.rest, '20270102');
  const wf = {}; assert.equal(watch(wf, { 'fra.1': rf }, now, []).length, 0);
  assert.equal(watch(wf, { 'fra.1': rf }, now + 7200, []).length, 0);
});

await test('results feed: token needed, valid JSON, pages', async () => {
  const q = setup(), ask = (path, token = 'secret-token', method = 'GET') => resultsFeed(new Request('https://x.dev/results' + path, { method, headers: token ? { 'x-results-token': token } : {} }), q.env);
  for (let i = 0; i < 130; i++) q.env.DB.raw.prepare('INSERT INTO results VALUES (?,?,?,?,?,1,0,1,0,?,?,0)').run(String(1000 + i), i % 2 ? 'eng.1' : 'esp.1', `2026-12-${String(1 + (i % 10)).padStart(2, '0')}T15:00:00.000Z`, 'A "quoted" FC', 'B', i % 3 ? '{"home":{"x":"1"}}' : null, '[{"minute":"5\'"}]');
  for (const t of [null, 'wrong', '']) assert.equal((await ask('?since=2026-12-01', t)).status, 401);
  assert.equal((await resultsFeed(new Request('https://x.dev/results?since=2026-12-01', { headers: { 'x-results-token': '' } }), { ...q.env, RESULTS_TOKEN: undefined })).status, 401);
  assert.equal((await ask('?since=yesterday')).status, 400); assert.equal((await ask('?since=2026-12-01', 'secret-token', 'DELETE')).status, 405);
  const one = await (await ask('?since=2026-12-01')).json(), two = await (await ask(`?since=2026-12-01&after=${encodeURIComponent(one.next)}`)).json();
  assert.equal(one.count, 100); assert.equal(two.count, 30); assert.equal(two.next, null);
  assert.equal(new Set([...one.results, ...two.results].map((x) => x.event_id)).size, 130);
  assert.equal(one.results[0].home, 'A "quoted" FC'); assert.equal(one.results[0].goals[0].minute, "5'");
  assert.equal((await (await ask('?since=2026-12-10')).json()).count, 13);
});

// The real Clock and Sender-side runs together, with two leagues playing at the same time.
registerHooks({ resolve: (s, c, n) => (s === 'cloudflare:workers' ? { url: 'data:text/javascript,export class DurableObject{constructor(c,e){this.ctx=c;this.env=e}};export class WorkerEntrypoint{}', shortCircuit: true } : n(s, c)) });
const { Clock } = await import('../src/index.js');
await test('clock: D1 warning once a day, tables and board are started at the right time', async () => {
  const real = Date.now; now = 1_797_080_400; Date.now = () => now * 1000; console.error = () => {};
  const kv = new Map(), storage = { get: async (k) => kv.get(k), put: async (k, v) => void kv.set(k, structuredClone(v)) };
  const q = setup(), ran = [], u = { r: 0, w: 0 }; let live = 1;
  const SELF = { league: async (l) => (l === 'eng.1' ? { usage: u, state: live ? 'active' : 'idle', live, board: now, clocks: { 1: "9'" }, ended: live && ran.filter((x) => x[0] === 'min').length === 20, wake: live ? undefined : now + 9999 } : { usage: u, state: 'idle', wake: now + 9999 }),
    table: async (l) => { ran.push(['table', l, now]); return { usage: u, queued: 1 }; }, board: async () => { ran.push(['board', '', now]); return { usage: u, live: !!live, hash: 'x', queued: 1 }; } };
  const kicks = []; const c = new Clock({ storage }, { ...q.env, SELF, SENDER: { idFromName: (x) => x, get: (x) => ({ kick: async () => kicks.push(x) }) } });
  const t0 = now;
  for (let i = 0; i < 45; i++) { ran.push(['min']); if (i === 40) live = 0; await c.tick(); now += 60; }
  const at = (k, l) => ran.filter((x) => x[0] === k && (!l || x[1] === l)).map((x) => (x[2] - t0) / 60);
  assert.deepEqual(at('table', 'esp.1'), [1]); assert.equal(at('table', 'eng.1')[0], 0); assert.equal(at('table', 'eng.1').filter((x) => x >= 22).length, 2);
  assert.deepEqual(at('board'), [0, 5, 10, 15, 20, 25, 30, 35, 40]); // the last one, after the final whistle, writes the final scores
  assert.ok(kicks.includes('general'));
  const warned = () => q.telegram.owner.length + q.telegram.calls.filter((x) => x.chat_id === '42').length;
  await c.record(3_400_000, 0); assert.equal(warned(), 0); await c.record(200_000, 0); await c.record(200_000, 0); assert.equal(warned(), 1);
  await c.record(0, 70_000); assert.equal(warned(), 2); now += 86400; await c.record(10, 10); assert.equal(warned(), 2);
  Date.now = real; console.error = quiet.error;
});
await test('clock extras: GitHub started once per quarter, retried, owner told; health report once a day', async () => {
  const real = Date.now; now = 1_797_120_000; now -= now % 86400; Date.now = () => now * 1000; console.error = () => {}; // midnight UTC
  const kv = new Map(), storage = { get: async (k) => kv.get(k), put: async (k, v) => void kv.set(k, structuredClone(v)), delete: async (k) => void kv.delete(k) };
  const q = setup(); let answer = { ok: true }, starts = 0; const health = [], told = () => q.telegram.calls.filter((c) => c.chat_id === '42').length;
  const SELF = { dispatch: async () => { starts++; return answer; }, health: async (u) => { health.push([now % 86400 / 3600, u?.day]); return { ok: health.length > 1, error: 'x', usage: { r: 1, w: 0 } }; } };
  const make = (token) => new Clock({ storage }, { ...q.env, GH_DISPATCH_TOKEN: token, SELF }); let c = make(undefined);
  const run = async (min) => { for (let i = 0; i < min; i++) { await c.extras(now); now += 60; } };
  await run(15); assert.equal(starts, 0); c = make('t');
  await run(30); assert.equal(starts, 2);
  answer = { ok: false, error: 'GitHub answered 503: x' }; await run(15); assert.equal(starts, 5); assert.equal(told(), 1);
  answer = { ok: false, final: true, error: 'GitHub answered 401: Bad credentials' }; await run(15); assert.equal(starts, 6); assert.equal(told(), 2);
  answer = { ok: true }; kv.set('usage', { day: new Date((now - 86400) * 1000).toISOString().slice(0, 10), r: 5, w: 5 });
  await run(24 * 60 - 75); assert.equal(starts, 6 + 91); assert.equal(health.length, 2); assert.equal(health[0][0], 4.5); assert.ok(health[0][1]);
  Date.now = real; console.error = quiet.error;
});
await test('GitHub start: right call, errors explained, token never shown', async () => {
  let seen; const gh = (status, body) => { globalThis.fetch = async (u, i) => { seen = [u, i]; return new Response(body, { status }); }; return dispatchDaily({ GH_DISPATCH_TOKEN: 'secret' }); };
  assert.deepEqual(await gh(200, ''), { ok: true }); assert.match(seen[0], /daily\.yml\/dispatches$/); assert.equal(seen[1].body, '{"ref":"main"}');
  const bad = await gh(401, '{"message":"Bad credentials"}'); assert.ok(bad.final && /401: Bad credentials.*expired/.test(bad.error) && !bad.error.includes('secret'));
  assert.ok(!(await gh(500, 'oops')).final);
});
await test('health report: counts, delay, limits, GitHub runs', async () => {
  const day0 = 1_797_120_000 - (1_797_120_000 % 86400); now = day0 + 86400 + 4.5 * 3600; const q = setup(), base = globalThis.fetch;
  globalThis.fetch = async (u, i) => (u.includes('api.github') ? new Response(JSON.stringify({ total_count: u.includes('success') ? 96 : 1 }), { headers: { 'github-authentication-token-expiration': new Date((now + 10.5 * 86400) * 1000).toISOString().slice(0, 19).replace('T', ' ') + ' UTC' } }) : base(u, i));
  const ko = day0 + 50000, iso = new Date(ko * 1000).toISOString();
  q.exec(game('7', 'eng.1', 'Leeds', 'Hull', ko, 'done', 2, 0) + `UPDATE matches SET state='{"goals":[{"n":1,"d":"9''","w":${ko + 500}},{"n":2,"d":"80''","w":${ko + 900}},{"n":3,"d":"81''","w":${ko + 99000}}],"reds":[]}';`);
  for (const [k, at] of [['7:goal:1', ko + 540], ['7:goal:2', ko + 1020], ['7:goal:3', ko + 1100]]) { q.exec(`INSERT INTO posted_events (event_key, event_id, league, kind, telegram_chat_thread, status, posted_at, sent_at) VALUES ('${k}','7','eng.1','goal','main','sent',0,${at})`); q.exec(`INSERT INTO sent_log (time, league, thread, kind, action, text) VALUES ('${iso}','eng.1','x','goal','post','t')`); }
  q.exec(`INSERT INTO sent_log (time, league, thread, kind, action, text) VALUES ('${iso}','eng.1','x','goal_edit','edit','t'); INSERT INTO daily_posts (post_key, bot, message_id, posted_at) VALUES ('A1','eng.1',5,${ko}),('preview:A1','eng.1',5,${ko})`);
  const r = await healthReport({ ...q.env, GH_DISPATCH_TOKEN: 't' }, { r: 250000, w: 900, cpu: 2, peak: { r: { h: 15, c: 90000 }, w: { h: 15, c: 400 } } }, now);
  const text = q.telegram.calls.at(-1).text; assert.ok(r.ok);
  for (const x of [/Premier League: 4 new \(1 edits/, /General: 0 new/, /Errors: none/, /2 run\(s\) stopped/, /250,000 \(5% of the free limit\)\n• Busiest hour: 18:00 \(90,000\)/, /900 \(under 1% of the free limit\)/, /• Average: 80 s \(2 measured\)\n• Slowest: 2 min 0 s \(Leeds v Hull, 80'\)/, /• OK: 96\n• Failed: 1/, /expires in 10 days/]) assert.match(text, x);
  await healthReport(q.env, null, now); assert.match(q.telegram.calls.at(-1).text, /no data for this day[\s\S]*not available/);
});
assert.equal(LEAGUES.length, 5);
