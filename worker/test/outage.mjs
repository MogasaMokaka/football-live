// A Telegram that fails like the real one on 13 December 2026: 502, timeouts, unreadable answers, lost connections, with
// the message posted or not. Usage: node test/outage.mjs
import assert from 'node:assert/strict';
import { call } from '../src/telegram.js';
import { commit } from '../src/store.js';
import { drain, fakeD1, fakeTelegram, finalTexts, replay } from './replay.mjs';

const test = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { console.log('FAIL', name, '\n', e.message); process.exitCode = 1; } };
console.error = () => {}; const log = console.log;
// The 25 second limit passes at once, so that a timeout can be tested.
const realTimer = globalThis.setTimeout; globalThis.setTimeout = (f, ms, ...a) => realTimer(f, ms === 25000 ? (hang ? 1 : 1e6) : ms, ...a);
let hang = false;
const FAIL = {
  '502 as JSON': async () => new Response('{"ok":false,"error_code":502,"description":"Bad Gateway"}', { status: 502 }),
  '502 as a web page': async () => new Response('<html><h1>502 Bad Gateway</h1></html>', { status: 502 }),
  'unreadable 200': async () => new Response('', { status: 200 }),
  timeout: (u, i) => new Promise((_, no) => { hang = true; i.signal.addEventListener('abort', () => { hang = false; no(new Error('aborted')); }); clearTimeout(0); globalThis.setTimeout(() => {}, 0); }),
  'connection lost': async () => { throw new Error('Network connection lost.'); },
  'never connected': async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); },
};
// The timer of call() starts before its fetch, so the hanging mode must be on before the call.
const arm = (mode) => { hang = mode === 'timeout'; };

let now = 1_800_000_000;
function setup() {
  const t = fakeTelegram(() => now), o = { t, mode: null, arrives: false, down: (m, b) => b.chat_id !== 'OWNER' || m === 'forwardMessage', sub: 0, most: 0 };
  globalThis.fetch = async (u, i) => {
    o.sub++;
    const b = JSON.parse(i.body), m = u.split('/').pop();
    if (!o.mode || !o.down(m, b)) return new Response(JSON.stringify(t.handle(u, b)));
    if (o.arrives && m !== 'forwardMessage') t.handle(u, b);
    return FAIL[o.mode](u, i);
  };
  const env = (o.env = { DB: fakeD1(() => o.sub++), DRY_RUN: 'false', TG_GROUP_ID: 'GROUP', TG_OWNER_CHAT_ID: 'OWNER', TG_TOKEN_GENERAL: 'G', TG_TOKEN_BUNDESLIGA: 'B', TG_TOKEN_EPL: 'E' });
  const io = { now: () => now, sleep: async (ms) => { now += ms / 1000; } };
  o.add = (ops, league = 'ger.1') => commit(env, { event_id: 'a', league, state: {} }, JSON.stringify([undefined, undefined, undefined, undefined, {}]), ops, Math.floor(now));
  o.go = async (s, league = 'ger.1') => { const end = now + s; await drain(env, league, io, end, async (f) => { o.sub = 0; const r = await f(); o.most = Math.max(o.most, o.sub); assert.ok(o.sub <= 25, `subrequests ${o.sub}`); return r; }); now = Math.max(now, end); };
  o.texts = () => [...t.shown.values()].map((x) => x.text);
  o.status = (k) => env.DB.raw.prepare('SELECT status, payload FROM posted_events WHERE event_key=?').get(k);
  o.first = async () => { await o.add([post('table', 'first')]); await o.go(60); };
  return o;
}
const post = (kind, key, text = key, o = {}) => ({ kind, action: 'post', key, text, topic: 'main', solo: 1, ...o });
const edit = (kind, target, n, text) => ({ kind: `${kind}_edit`, action: 'edit', key: `${target}:e${n}`, target, text, topic: 'main', solo: 1 });

await test('answers are told apart: not posted, unknown, refused; the real reason is kept, never the token', async () => {
  const env = { DRY_RUN: 'false', TG_GROUP_ID: 'GROUP', TG_OWNER_CHAT_ID: 'OWNER', TG_TOKEN_GENERAL: '123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' };
  const got = {};
  for (const [mode, f] of Object.entries(FAIL)) { arm(mode); globalThis.fetch = f; got[mode] = await call(env, 'general', 'sendMessage', { chat_id: 'GROUP', text: 'x' }); hang = false; }
  for (const [mode, r] of Object.entries(got)) { assert.equal(!!r.unknown, mode !== 'never connected', mode); assert.equal(!!r.retry, mode === 'never connected', mode); }
  assert.match(got['502 as JSON'].error, /502 Bad Gateway/); assert.match(got['502 as a web page'].error, /HTTP 502, unreadable answer.*Bad Gateway/); assert.match(got.timeout.error, /timeout/);
  assert.match(got['connection lost'].error, /Network connection lost/); assert.match(got['never connected'].error, /ECONNREFUSED/);
  globalThis.fetch = async (u) => { throw new Error(`cannot reach ${u}`); };
  assert.ok(!(await call(env, 'general', 'sendMessage', { chat_id: 'GROUP' })).error.includes('AAAA'));
});

for (const mode of Object.keys(FAIL)) {
  await test(`${mode}, nothing posted, 4 minutes: the goal comes once, in order, with its assist and the late sign, no alert`, async () => {
    const o = setup(); await o.first();
    o.mode = mode; o.slow = 1; arm(mode);
    await o.add([post('goal', 'a:goal:1', 'GOAL')]); await step(o, 60);
    await o.add([edit('goal', 'a:goal:1', 1, 'GOAL + assist')]); await step(o, 60);
    await o.add([post('red', 'a:red:1', 'RED')]); await step(o, 120);
    o.mode = null; hang = false; await o.go(300);
    assert.deepEqual(o.texts().slice(1).sort(), ['⏪ GOAL + assist', '⏪ RED'].sort());
    await o.add([edit('goal', 'a:goal:1', 2, 'GOAL + new assist')]); await o.go(60);
    assert.ok(o.texts().includes('⏪ GOAL + new assist'), 'a later edit keeps the late sign');
    assert.deepEqual(o.t.owner, []);
  });
  if (mode === 'never connected') continue;
  await test(`${mode}, but the message did arrive: never a second copy, later edits reach it`, async () => {
    const o = setup(); await o.first();
    o.mode = mode; o.arrives = true; arm(mode);
    await o.add([post('goal', 'a:goal:1', 'GOAL')]); await step(o, 5);
    o.mode = null; hang = false;
    await o.add([edit('goal', 'a:goal:1', 1, 'GOAL + assist')]); await o.add([post('kickoff', 'x', 'other', { league: 'eng.1' })]); await o.go(5, 'eng.1'); await o.go(400);
    assert.deepEqual(o.texts(), ['first', 'GOAL + assist', 'other']);
    assert.equal(o.status('a:goal:1').status, 'sent'); assert.deepEqual(o.t.owner, []);
  });
}
async function step(o, s) { for (let i = 0; i < s / 5; i++) { hang = o.mode === 'timeout'; await o.go(5); } }

await test('13 December again: 90 minutes of 502 for one bot: one alert, one all-clear, old posts left out and listed', async () => {
  const o = setup(); await o.first(); o.mode = '502 as JSON';
  o.down = (m, b) => b.chat_id !== 'OWNER' || m === 'forwardMessage';
  await o.add([post('red', 'a:red:1', '🟥 RED CARD! Friedl')]); await o.go(840);
  await o.add([post('goal', 'a:goal:3', '<b>⚽ GOAL! Leverkusen</b>\nBremen 0–3')]); await o.go(60);
  for (let i = 0; i < 9; i++) { await o.add([post('moments', `a:km:${i}`, `🎙 a\n8${i}' x`, { topic: 'live' })]); await o.go(120); }
  await o.add([edit('table', 'first', 1, 'new table')]); await o.go(2400);
  await o.add([post('fulltime', 'a:ft', '<h3>🏁 Full-time</h3>', { rich: true })]); await o.go(600);
  assert.equal(o.t.owner.length, 1, JSON.stringify(o.t.owner)); assert.match(o.t.owner[0], /Bundesliga bot cannot post[\s\S]*502 Bad Gateway/);
  o.mode = null; await o.go(400);
  assert.deepEqual(o.texts(), ['new table', '<h3>⏪ 🏁 Full-time</h3>']);
  const rest = o.t.owner.slice(1).join('\n');
  assert.equal(o.t.owner.filter((x) => x.startsWith('✅')).length, 1); assert.ok(o.t.owner.length <= 3, `${o.t.owner.length} alerts`);
  assert.match(rest, /RED CARD! Friedl/); assert.match(rest, /GOAL! Leverkusen \(Bremen 0–3/);
  log('     alerts:', JSON.stringify(o.t.owner));
});
await test('two messages unclear and one number found: nothing sent again, owner told, texts kept', async () => {
  const o = setup(); await o.first();
  o.mode = '502 as JSON'; o.arrives = true; o.down = (m) => m === 'sendMessage'; // edits work, posts do not
  await o.add([post('goal', 'a:goal:1', 'ONE'), post('goal', 'a:goal:1@live', 'ONE', { topic: 'live' })]); await o.go(40);
  o.mode = null; await o.go(600);
  assert.equal(o.texts().filter((x) => x.includes('ONE')).length, 2);
  assert.equal(o.t.owner.length, 1); assert.match(o.t.owner[0], /not sent again[\s\S]*ONE/);
  for (const k of ['a:goal:1', 'a:goal:1@live']) assert.deepEqual([o.status(k).status, JSON.parse(o.status(k).payload).text], ['unknown', 'ONE']);
});
await test('posts fail but edits work: still one alert after 5 minutes, then everything comes', async () => {
  const o = setup(); await o.first(); o.mode = '502 as JSON'; o.down = (m, b) => /^send/.test(m) && b.chat_id !== 'OWNER';
  await o.add([post('goal', 'a:goal:1', 'ONE')]); await o.go(900);
  assert.equal(o.t.owner.length, 1); o.mode = null; await o.go(300);
  assert.deepEqual(o.texts(), ['first', '⏪ ONE']); assert.equal(o.t.owner.length, 2); assert.match(o.t.owner[1], /works again/);
});
await test('an edit Telegram cannot process does not block goals', async () => {
  const o = setup(); await o.first(); o.mode = '502 as JSON'; o.down = (m, b) => b.text === 'bad';
  await o.add([edit('goal', 'first', 1, 'bad')]); await o.go(5);
  await o.add([post('goal', 'a:goal:1', 'ONE')]); await o.go(30);
  assert.ok(o.texts().includes('ONE')); o.mode = null; await o.go(120); assert.deepEqual(o.texts(), ['bad', 'ONE']);
});
await test('corrected score of a Live message: a failed edit is repeated without doubling its lines', async () => {
  const o = setup(); await o.add([post('moments', 'km', "H 1–0\n1' a", { topic: 'live' })]); await o.go(60);
  o.mode = 'connection lost'; await o.add([{ kind: 'moments_edit', action: 'edit', key: 'km:e1', target: 'km', text: 'H 0–0', topic: 'live' }]); await o.go(10);
  o.mode = null; await o.go(200); assert.deepEqual(o.texts(), ["H 0–0\n1' a"]);
});
await test('old unknown messages from before this change are never touched', async () => {
  const o = setup(); await o.first();
  o.env.DB.raw.prepare("INSERT INTO posted_events (event_key, league, kind, status, posted_at, sent_at) VALUES ('old','ger.1','goal','unknown',?,?)").run(Math.floor(now) - 60, Math.floor(now) - 60);
  await o.go(400); assert.deepEqual(o.texts(), ['first']);
});

// Whole matches with every kind of failure at random, half of them after the message was posted.
for (const [l, id] of [['eng.1', '401879213'], ['eng.1', '401879216'], ['esp.1', '401882785'], ['ita.1', '401875023']]) {
  const want = finalTexts((await replay(l, id)).log);
  for (const [name, every, out] of [['every 9th call fails', 9, null], ['25 minutes of failures', 0, [60, 85]]]) {
    await test(`${l} ${id}, ${name}: nothing doubled, nothing missing without an alert`, async () => {
      let n = 0, seed = 7, at = 0; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647, modes = Object.keys(FAIL).filter((m) => m !== 'timeout');
      const r = await replay(l, id, { live: true, onMinute: (env, t, k, tg) => {
        at = (t - k.ko) / 60;
        if (globalThis.fetch.wrapped) return;
        const f = globalThis.fetch;
        globalThis.fetch = async (u, i) => {
          const b = u.includes('telegram') && JSON.parse(i.body);
          const bad = b && !u.includes('/botgeneral/') && at > -70 && (every ? ++n % every === 0 : at >= out[0] && at < out[1]);
          if (!bad) return f(u, i);
          const mode = modes[Math.floor(rnd() * modes.length)];
          if (mode !== 'never connected' && !u.endsWith('forwardMessage') && every && rnd() < 0.5) await f(u, i);
          return FAIL[mode](u, i);
        };
        globalThis.fetch.wrapped = 1;
      } });
      const clean = (s) => s.replaceAll('⏪ ', ''), shown = [...r.telegram.shown.values()];
      const keys = shown.map((x) => x.thread + clean(x.text)); assert.equal(new Set(keys).size, keys.length, 'doubled');
      const lines = shown.filter((x) => x.text.includes('🎙')).flatMap((x) => clean(x.text).split('\n').slice(1)); assert.equal(new Set(lines).size, lines.length, 'moment doubled');
      const missing = [];
      for (const [k, text] of want) {
        if (/:km:/.test(k)) continue;
        const row = r.posted.find((p) => p.event_key === k), m = r.telegram.shown.get(row.telegram_message_id);
        if (row.status === 'sent') assert.equal(clean(m.text), clean(text), k); else missing.push(`${k} ${row.status}`);
      }
      if (missing.length) assert.ok(r.telegram.owner.length, `missing without an alert: ${missing}`);
      assert.ok(!r.posted.some((p) => ['checking', 'queued', 'sending'].includes(p.status)), 'queue not finished');
      assert.ok(r.counts.maxSubrequests <= 45);
      log(`     missing: ${missing.join(', ') || 'none'} | alerts: ${r.telegram.owner.length}`);
    });
  }
}
process.exit(process.exitCode || 0); // open timers
