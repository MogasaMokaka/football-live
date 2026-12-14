// The sending queue and the owner commands. Usage: node test/queue.mjs
import assert from 'node:assert/strict';
import { status, webhook } from '../src/control.js';
import { alert, commit } from '../src/store.js';
import { drain, fakeD1, fakeTelegram } from './replay.mjs';

const test = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { console.log('FAIL', name, '\n', e.message); process.exitCode = 1; } };
const quiet = console.error; console.error = () => {};
let now = 1_800_000_000;
function setup(opts) {
  const telegram = fakeTelegram(() => now, opts), count = { sub: 0 };
  globalThis.fetch = async (url, init) => { count.sub++; return new Response(JSON.stringify(telegram.handle(url, JSON.parse(init.body)))); };
  const env = { DB: fakeD1(() => count.sub++), DRY_RUN: 'false', TG_GROUP_ID: 'GROUP', TG_OWNER_CHAT_ID: '42', TG_WEBHOOK_SECRET: 's3cret', TG_TOKEN_GENERAL: 'G' };
  const io = { now: () => now, sleep: async (ms) => { now += ms / 1000; } };
  const add = (ev, ops) => { const m = { event_id: ev, league: 'eng.1', state: {} }; return commit(env, m, JSON.stringify([undefined, undefined, undefined, undefined, {}]), ops, Math.floor(now)); };
  const run = async (f) => { count.sub = 0; const r = await f(); assert.ok(count.sub <= 20, 'subrequests ' + count.sub); return r; };
  const go = (seconds = 30) => drain(env, 'eng.1', io, now + seconds, run);
  return { telegram, env, add, go, rows: (q) => env.DB.raw.prepare(q).all() };
}
const post = (kind, key, text = key, o = {}) => ({ kind, action: 'post', key, text, topic: 'main', ...o });

await test('busy afternoon: goals first, never over 18 a minute, nothing but moments joined', async () => {
  const q = setup();
  for (let m = 1; m <= 5; m++) {
    await q.add(`m${m}`, [post('moments', `m${m}:km:1`, `🎙 m${m} 0–0\n1' a`, { topic: 'live' }), post('lineup', `m${m}:lineup`), post('kickoff', `m${m}:ht`)]);
    await q.add(`m${m}`, [post('moments', `m${m}:km:2`, `🎙 m${m} 1–0\n2' b`, { topic: 'live' }), post('goal', `m${m}:goal:1`), post('red', `m${m}:red:1`)]);
  }
  for (let i = 0; i < 6; i++) { const t = now; await q.go(); await q.go(); now = Math.max(now, t + 60); }
  const calls = q.telegram.calls;
  assert.equal(q.telegram.refused, 0);
  for (const c of calls) assert.ok(calls.filter((x) => x.now <= c.now && c.now - x.now < 59.5).length <= 18);
  for (let i = 1; i < calls.length; i++) assert.ok(calls[i].now - calls[i - 1].now >= 0.99, 'too fast');
  // Main topic goals and red cards, then the Live topic (older moments before their goal), then the rest.
  const MAIN = q.rows("SELECT telegram_message_id AS id FROM posted_events WHERE kind IN ('goal','red') AND telegram_chat_thread='main'").map((r) => r.id);
  const shown = [...q.telegram.shown.keys()];
  assert.deepEqual(shown.slice(0, 10), MAIN.sort((a, b) => a - b));
  const order = calls.map((c) => (/goal|red|🎙/.test(c.text) ? 0 : /ht/.test(c.text) ? 2 : 3));
  assert.deepEqual(order, [...order].sort());
  for (let m = 1; m <= 5; m++) { const live = calls.slice(10).map((c) => c.text).filter((t) => t.includes(`m${m}`)); assert.match(live[0], /🎙/, 'Live: moments first'); }
  assert.deepEqual(calls.filter((c) => c.text.includes('🎙')).map((c) => c.text), [1, 2, 3, 4, 5].map((m) => `🎙 m${m} 1–0\n1' a\n2' b`));
  assert.equal(calls.length, 10 + 10 + 10 + 5 + 5); // goals, reds and kick-offs twice, line-ups and joined moments once
});
await test('Live topic: moments are never joined across a goal, long lists stay split', async () => {
  const q = setup(), km = (i, n = 1, o = {}) => post('moments', `a:km:${i}`, `🎙 a${Array.from({ length: n }, (_, k) => `\n${i}' ${k}`).join('')}`, { topic: 'live', ...o });
  await q.add('a', [km(1)]);
  await q.add('a', [km(2, 1, { prio: 0 }), { ...post('goal', 'a:goal:1@live', 'GOAL'), topic: 'live', solo: 1 }, km(3, 5, { prio: 0 }), km(4, 2, { prio: 0 })]);
  await q.go();
  assert.deepEqual(q.telegram.calls.map((c) => c.text.replace(/\n/g, '/')), ["🎙 a/1' 0/2' 0", 'GOAL', "🎙 a/3' 0/3' 1/3' 2/3' 3/3' 4", "🎙 a/4' 0/4' 1"]);
});
await test('a goal arriving while key moments fill the queue goes out at once', async () => {
  const q = setup();
  for (let m = 1; m <= 16; m++) await q.add(`m${m}`, [post('moments', `m${m}:km`, `🎙 ${m}`, { topic: 'live' })]);
  await q.go();
  assert.equal(q.telegram.calls.length, 12); // six places stay free
  await q.add('g', [post('goal', 'g:goal:1')]); await q.go();
  assert.deepEqual(q.telegram.calls.slice(12).map((c) => c.text), ['g:goal:1', 'g:goal:1']);
});
await test('key moments older than 10 minutes are dropped, an old goal is not', async () => {
  const q = setup();
  await q.add('a', [post('moments', 'a:km', '🎙 old', { topic: 'live' }), post('goal', 'a:goal:1')]);
  now += 660; await q.go();
  assert.deepEqual(q.telegram.calls.map((c) => c.text), ['a:goal:1', 'a:goal:1']);
  assert.equal(q.rows("SELECT status FROM posted_events WHERE event_key='a:km'")[0].status, 'dropped');
});
await test('429: waits as long as Telegram asks, then sends the goal with its newest text', async () => {
  let block = true;
  const q = setup({ refuse: () => (block ? { ok: false, error_code: 429, parameters: { retry_after: 90 } } : null) });
  await q.add('a', [post('goal', 'a:goal:1', 'GOAL')]); await q.go();
  block = false; now += 60; await q.add('a', [{ kind: 'goal_edit', action: 'edit', key: 'a:goal:1:e1', target: 'a:goal:1', text: 'GOAL + assist', topic: 'main' }]);
  await q.go(); assert.equal(q.telegram.calls.length, 0);
  now += 40; await q.go();
  assert.deepEqual(q.telegram.calls.map((c) => [c.method, c.text]), [['sendMessage', 'GOAL + assist'], ['sendMessage', 'GOAL + assist']]);
});
await test('connection lost while sending, message not in the group: sent again once, with the late sign', async () => {
  const q = setup(); await q.add('z', [post('table', 'z')]); await q.go(); now += 60; const real = globalThis.fetch; let n = 0;
  globalThis.fetch = async (u, i) => { if (!u.includes('/botG/') && n++ === 0) throw new Error('reset'); return real(u, i); };
  await q.add('a', [post('goal', 'a:goal:1')]); await q.go(); now += 130; await q.go(); now += 300; await q.go();
  assert.deepEqual([...q.telegram.shown.values()].filter((x) => x.thread).map((x) => x.text), ['z', 'a:goal:1', '⏪ a:goal:1']);
  assert.equal(q.telegram.calls.filter((c) => c.chat_id === '42').length, 0);
});
await test('same error: owner alerted at most once per 30 minutes', async () => {
  const q = setup(); const sent = () => q.telegram.calls.filter((c) => c.chat_id === '42').length;
  for (let i = 0; i < 29; i++) { await alert(q.env, 'eng.1', `ESPN HTTP 503 try ${i}`, Math.floor(now)); now += 60; }
  assert.equal(sent(), 1);
  for (let i = 0; i < 2; i++) await alert(q.env, 'esp.1', 'twice in one second', Math.floor(now));
  assert.equal(sent(), 2);
  await alert(q.env, 'eng.1', 'another problem', Math.floor(now)); assert.equal(sent(), 3);
  now += 120; await alert(q.env, 'eng.1', 'ESPN HTTP 503 try 99', Math.floor(now)); assert.equal(sent(), 4);
});

await test('half-time waits for the key moments of its match, and only those', async () => {
  const q = setup(), km = (ev, i, text) => post('moments', `${ev}:km:${i}`, text, { topic: 'live' });
  await q.add('b', [km('b', 1, "🎙 b 0–0\n30' x")]);
  await q.add('a', [km('a', 1, "🎙 a 0–0\n43' x")]);
  await q.add('a', [km('a', 2, "🎙 a 0–0\n45'+2' y"), post('halftime', 'a:ht', 'HT')]);
  await q.add('a', [km('a', 3, "🎙 a 0–0\n47' z")]);
  await q.go();
  assert.deepEqual(q.telegram.calls.map((c) => c.text), ["🎙 a 0–0\n43' x\n45'+2' y", 'HT', 'HT', "🎙 b 0–0\n30' x", "🎙 a 0–0\n47' z"]);
});
await test('key moments Telegram refuses just before full-time are dropped, not sent after it', async () => {
  let n = 0;
  const q = setup({ refuse: (m, b) => (b.text.includes('🎙') && ++n === 1 ? { ok: false, error_code: 500, description: 'Internal' } : null) });
  await q.add('z', [post('table', 'z')]); await q.go(); now += 60;
  await q.add('a', [post('moments', 'a:km:1', "🎙 a 0–0\n90' x", { topic: 'live' }), post('fulltime', 'a:ft', 'FT')]);
  await q.go(); now += 130; await q.go(); now += 130; await q.go();
  assert.deepEqual([...q.telegram.shown.values()].map((x) => x.text), ['z', 'FT', 'FT']);
});

const update = (o = {}, secret = 's3cret', path = '/telegram') => new Request('https://x.dev' + path, {
  method: 'POST', headers: secret ? { 'x-telegram-bot-api-secret-token': secret } : {}, body: JSON.stringify({ message: { text: '/pause', chat: { id: 42, type: 'private' }, from: { id: 42 }, ...o } }) });
await test('commands: strangers, groups and wrong secrets are ignored', async () => {
  const q = setup(); const hook = (r) => webhook(r, q.env, async () => null, Math.floor(now));
  assert.equal((await hook(update({}, 'wrong'))).status, 404);
  assert.equal((await hook(update({}, null))).status, 404);
  assert.equal((await hook(update({}, 's3cret', '/'))).status, 404);
  assert.equal((await hook(new Request('https://x.dev/telegram'))).status, 404);
  for (const o of [{ chat: { id: 7, type: 'private' }, from: { id: 7 } }, { chat: { id: -1, type: 'supergroup' } }, { from: { id: 7 } }, { text: undefined }]) assert.equal((await hook(update(o))).status, 200);
  assert.equal((await webhook(update({}, ''), { ...q.env, TG_WEBHOOK_SECRET: undefined }, async () => null, 1)).status, 404);
  assert.equal(q.telegram.calls.length, 0);
  assert.equal(q.rows("SELECT * FROM settings WHERE key='paused'").length, 0);
});
await test('/pause, /status, /resume work for the owner; nothing queued survives', async () => {
  const q = setup(); const say = (text) => webhook(update({ text }), q.env, async () => ({ r: 1234, w: 56, espn: { 'eng.1': Math.floor(now) } }), Math.floor(now));
  await q.add('a', [post('goal', 'a:goal:1')]);
  await say('/pause'); await q.add('a', [post('goal', 'a:goal:2')]); await q.go();
  assert.equal(q.telegram.calls.filter((c) => c.chat_id === 'GROUP').length, 0);
  await say('/status'); assert.match(q.telegram.calls.at(-1).text, /PAUSED[\s\S]*1,234/);
  await say('/resume'); await q.go();
  assert.equal(q.telegram.calls.filter((c) => c.chat_id === 'GROUP').length, 0);
  await q.add('a', [post('goal', 'a:goal:3')]); now += 61; await q.go();
  assert.deepEqual(q.telegram.calls.filter((c) => c.chat_id === 'GROUP').map((c) => c.text), ['a:goal:3', 'a:goal:3']);
  assert.match(await status(q.env, null, Math.floor(now)), /^✅ LIVE/);
});
await test('/pause in the middle of a batch stops the next message', async () => {
  const q = setup(); const real = globalThis.fetch; let n = 0;
  globalThis.fetch = async (u, i) => { const r = await real(u, i); if (!u.includes('/botG/') && ++n === 3) await webhook(update(), q.env, async () => null, Math.floor(now)); return r; };
  for (let m = 1; m <= 5; m++) await q.add(`m${m}`, [post('goal', `m${m}:goal:1`)]);
  await q.go();
  assert.equal(q.telegram.calls.filter((c) => c.chat_id === 'GROUP').length, 3);
});
console.error = quiet;
