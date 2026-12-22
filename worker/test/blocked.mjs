// ESPN blocks us (HTTP 403): the second try, waiting, alerts and the goals of a gap. Usage: node test/blocked.mjs
import assert from 'node:assert/strict';
import { runLeague } from '../src/core.js';
import { applyBoard } from '../src/engine.js';
import { fetchBoard, fetchSummary } from '../src/espn.js';
import { fakeD1, orderProblems, replay } from './replay.mjs';
const test = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { console.log('FAIL', name, '\n', e.stack.slice(0, 1200)); process.exitCode = 1; } };
// The waits before a second try are recorded, not waited for.
const waits = [], timer = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...a) => { if (ms >= 1000 && ms <= 3000) { waits.push(ms); return timer(fn, 0, ...a); } return timer(fn, ms, ...a); };
const MAIN = 'https://site.api.espn.com/', SPARE = 'https://site.web.api.espn.com/';
const answers = (...list) => { const urls = []; globalThis.fetch = async (u) => { urls.push(u); const x = list[Math.min(urls.length, list.length) - 1]; return typeof x === 'number' ? new Response('', { status: x }) : new Response(JSON.stringify(x)); }; return urls; };

await test('403: a short random wait, then the same request at the second address', async () => {
  waits.length = 0; const fails = [], urls = answers(403, { events: [] });
  assert.deepEqual(await fetchBoard('eng.1', '20261226', fails), []);
  assert.ok(urls[0].startsWith(MAIN) && urls[1].startsWith(SPARE)); assert.equal(urls[0].slice(MAIN.length), urls[1].slice(SPARE.length));
  assert.deepEqual(fails, ['ESPN HTTP 403']); assert.equal(waits.length, 1);
  for (let i = 0; i < 20; i++) { answers(403, { events: [] }); await fetchBoard('eng.1', '20261226'); }
  assert.ok(new Set(waits).size > 10 && waits.every((w) => w >= 1000 && w <= 3000));
});
await test('both addresses blocked: two tries, no more; other errors do not wait', async () => {
  waits.length = 0; let fails = [], urls = answers(403);
  await assert.rejects(fetchBoard('eng.1', '20261226', fails), /^Error: ESPN HTTP 403/); assert.equal(urls.length, 2);
  assert.deepEqual(fails, ['ESPN HTTP 403', 'ESPN HTTP 403 (second address)']);
  waits.length = 0; urls = answers(503, { events: [] }); await fetchBoard('eng.1', '20261226'); assert.equal(urls.length, 2); assert.equal(waits.length, 0);
});
await test('a quick read tries twice only after a 403', async () => {
  let urls = answers(503); await assert.rejects(fetchSummary('eng.1', '1', false, [], true)); assert.equal(urls.length, 1);
  urls = answers(403); await assert.rejects(fetchSummary('eng.1', '1', false, [], true)); assert.equal(urls.length, 2);
});
await test('blocked: only leagues without a live match wait longer, and never past a kick-off', async () => {
  const now = 1_797_190_000, run = async (status, kickoff, state = {}) => {
    const env = { DB: fakeD1(), DRY_RUN: 'true' }; answers(403);
    env.DB.raw.prepare("INSERT INTO matches (event_id, league, home, away, kickoff_utc, status, bot, state, updated_at) VALUES ('1','eng.1','A','B',?,?,'eng.1',?,0)").run(kickoff, status, JSON.stringify(state));
    const log = console.log; console.log = () => {}; try { return await runLeague(env, 'eng.1', now, { kick() {}, summary: async () => { throw new Error('ESPN HTTP 403'); } }); } finally { console.log = log; }
  };
  for (const s of ['live', 'ht']) { const r = await run(s, now - 3000); assert.equal(r.fail.slice(0, 13), 'ESPN HTTP 403'); assert.equal(r.live, 1); assert.equal(r.wake, undefined); }
  let r = await run('pre', now - 60); assert.equal(r.due, 1); assert.equal(r.wake, undefined);   // should have started
  r = await run('ft', now - 7000, { ftAt: now - 30, ftWait: now - 30 }); assert.equal(r.wake, undefined); // the full-time message still waits
  r = await run('pre', now + 280); assert.equal(r.wake, now + 120);
  r = await run('pre', now + 50); assert.equal(r.wake, now + 50);
  r = await run('ft', now - 7000, { ftAt: now - 300 }); assert.equal(r.wake, now + 120);
});

// Real matches with ESPN blocked for a while: every goal once, in order, with ⏪ in both topics if it fell into the gap.
const goalsOf = (r, live) => r.sent.filter((x) => x.kind === 'goal' && x.event_key.endsWith('@live') === live);
for (const [name, from, to] of [['25 minutes of the second half', (k) => k.sh + 300, (k) => k.sh + 1800], ['all of the second half', (k) => k.sh + 60, (k) => k.ft + 120], ['kick-off and the first half', (k) => k.ko - 60, (k) => k.ht + 200]]) {
  await test(`gap over ${name}: missed goals once, in order, late; one alert and one recovery`, async () => {
    let lost = 0;
    for (const id of ['401879213', '401879216']) {
      const normal = await replay('eng.1', id, { live: true });
      const r = await replay('eng.1', id, { live: true, blocked: (now, k) => now >= from(k) && now < to(k) });
      const a = from(r.marks), b = to(r.marks), when = new Map(r.full.keyEvents.filter((k) => k.scoringPlay).map((k) => [k.clock.displayValue, Date.parse(k.wallclock) / 1000]));
      for (const live of [false, true]) {
        const all = goalsOf(r, live), keys = all.map((x) => x.event_key);
        assert.equal(new Set(keys).size, keys.length); assert.deepEqual(keys.map((k) => Number(/:goal:(\d+)/.exec(k)[1])), all.map((_, i) => i + 1));
        // Goals that VAR took away are posted too, as always; every one that stood must be there exactly once.
        const off = new Set(r.sent.filter((x) => x.kind === 'goal_off').map((x) => x.event_key.replace(':off', ''))), got = all.filter((x) => !off.has(x.event_key));
        assert.equal(got.length, when.size, `${got.length} goals posted`);
        for (const x of got) {
          const at = when.get(/\n(\S+) [^\n]*$/.exec(x.text.replace(/\n🅰️.*/, ''))[1]), missed = at >= a && at < b - 60;
          if (missed) { lost++; assert.match(x.text, /^⏪ <b>⚽ GOAL!/); } else if (!live && at < a - 60) assert.doesNotMatch(x.text, /⏪/);
          // Later edits (assists) keep the sign.
          if (missed) assert.match(r.telegram.shown.get(x.message_id).text, /^⏪ <b>⚽/);
        }
      }
      assert.equal(r.result.home_score, normal.result.home_score); assert.equal(r.result.away_score, normal.result.away_score); assert.equal(r.result.goals, normal.result.goals);
      assert.deepEqual(r.alerts.map((x) => x.once), ['nodata', 'recovery']);
      const start = Math.max(a, r.marks.ko); assert.ok(r.alerts[0].now - start <= 240, `told after ${r.alerts[0].now - start} s`); assert.ok(r.alerts[1].now - b <= 60);
      assert.equal(r.sent.filter((x) => x.kind === 'fulltime').length, 2);
      const topic = r.telegram.shown.get(goalsOf(r, true)[0].message_id).thread; assert.deepEqual(orderProblems([...r.telegram.shown.values()].filter((x) => x.thread === topic)), []);
    }
    assert.ok(lost > 0, 'the gap held no goal: the test proves nothing');
  });
}
await test('a short hiccup marks nothing late; a goal from the last minute of a gap is not late; a very old one is', () => {
  const T = 1_800_000_000, make = () => ({ event_id: 'm', league: 'eng.1', home: 'H', away: 'A', status: 'live', kickoff_utc: T - 4000, home_score: 0, away_score: 0, state: { n: 0, goals: [], reds: [], seen: [] } });
  const goal = (v) => ({ goal: true, red: false, t: 'home', id: '9', name: 'Nine', v, d: `${Math.ceil(v / 60)}'`, og: 0, pen: 0 }), ev = (v) => ({ name: 'STATUS_SECOND_HALF', state: 'in', clock: 4000, display: "67'", homeScore: 1, awayScore: 0, details: [goal(v)] });
  const first = (v, gap) => applyBoard(make(), ev(v), T, gap).find((o) => o.kind === 'goal');
  assert.doesNotMatch(first(3900, 90).text, /⏪/); assert.doesNotMatch(first(3970, 600).text, /⏪/); assert.match(first(3800, 600).text, /^⏪ /);
  assert.match(first(1500, 2600).text, /^⏪ /); assert.equal(first(1500, 0), undefined); // no gap known (late start): still quiet
});
