// Day results posted while a match is still on, and how they are finished. Runs the real actions/daily.mjs against a stand-in
// ESPN, Telegram and D1. Nothing leaves this computer. Usage: node test/finish.mjs
import assert from 'node:assert/strict';
import { fakeD1 } from './replay.mjs';

const realFetch = globalThis.fetch, KEY = 'A4:20261230', OPEN = `${KEY}:open`;
const team = (homeAway, id, name, score) => ({ homeAway, score: String(score), team: { id, displayName: name, shortDisplayName: name, abbreviation: name.slice(0, 3).toUpperCase() } });
const event = (over, badges) => ({
  id: '900', date: '2026-12-30T20:15Z', season: { slug: 'regular-season' },
  status: { clock: over ? 5400 : 4500, displayClock: over ? "90'" : "75'", period: 2, type: over ? { name: 'STATUS_FULL_TIME', state: 'post', completed: true } : { name: 'STATUS_SECOND_HALF', state: 'in', completed: false } },
  competitions: [{ competitors: [team('home', badges ? '359' : '999991', 'Arsenal', over ? 2 : 1), team('away', badges ? '363' : '999992', 'Chelsea', 1)], details: [] }],
});
const db = fakeD1();
let run = 0;
// tg: answers by method; a missing one is "ok". Returns the Telegram calls of this run.
async function daily({ at, over, badges = true, tg = {} }) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url), body = init.body ? JSON.parse(init.body) : null, json = (x, status = 200) => new Response(JSON.stringify(x), { status });
    if (u.includes('/d1/database/')) {
      const q = db.raw.prepare(body.sql), rows = /^\s*SELECT\b|\bRETURNING\b/i.test(body.sql);
      const results = rows ? q.all(...(body.params || [])) : (q.run(...(body.params || [])), []);
      return json({ success: true, result: [{ success: true, results, meta: {} }] });
    }
    if (u.startsWith('https://api.telegram.org/')) {
      const method = u.split('/').at(-1); calls.push({ method, ...body });
      const answer = typeof tg[method] === 'function' ? tg[method](body) : tg[method];
      if (answer) return json(answer, answer.error_code || 200);
      if (method === 'deleteMessage') return json({ ok: true, result: true });
      return json({ ok: true, result: { message_id: method === 'editMessageText' ? body.message_id : 100 + run, rich_message: { html: body.rich_message?.html.replaceAll('<tg-emoji', '"custom_emoji"') } } });
    }
    assert.ok(u.includes('espn.com'), 'only ESPN, Telegram and D1 may be called');
    return json(u.includes('/eng.1/scoreboard?dates=20261230') ? { events: [event(over, badges)] } : { events: [] });
  };
  Object.assign(process.env, { DRY_RUN: 'false', ANIMATED_EMOJI: 'true', CLUB_BADGES: 'true', START_DAY: '20261230', TG_GROUP_ID: '-1', TG_OWNER_CHAT_ID: '1', TG_TOKEN_GENERAL: 't', CLOUDFLARE_API_TOKEN: 'x', CLOUDFLARE_ACCOUNT_ID: 'a' });
  process.argv = [process.argv[0], 'daily.mjs', '--at', at];
  const log = console.log, error = console.error; console.log = console.error = () => {};
  try { await import(`../../actions/daily.mjs?run=${++run}`); } finally { console.log = log; console.error = error; globalThis.fetch = realFetch; }
  const failed = process.exitCode === 1; process.exitCode = 0;
  return { calls: calls.filter((c) => c.chat_id === '-1'), failed };
}
const row = (k) => db.raw.prepare('SELECT message_id, text FROM daily_posts WHERE post_key = ?').get(k);
const start = async (badges = true) => {
  // The league's own night post is out already; its number is where a search for a lost message starts.
  db.raw.exec("DELETE FROM daily_posts; INSERT INTO daily_posts (post_key, bot, message_id, posted_at) VALUES ('A3:eng.1:20261230', 'eng.1', 60, 1798600000)");
  const r = await daily({ at: '2026-12-31T00:30+03:00', over: false, badges });
  assert.deepEqual(r.calls.map((c) => c.method), ['sendRichMessage']);
  assert.ok(r.calls[0].rich_message.html.includes('still playing') && !r.calls[0].disable_notification && row(OPEN));
  return row(KEY).message_id;
};
const END = { at: '2026-12-31T01:30+03:00', over: true }, NEXT = { at: '2026-12-31T01:45+03:00', over: true };
const final = (c) => { assert.equal(c.method, 'sendRichMessage'); assert.equal(c.disable_notification, true); assert.ok(c.rich_message.html.includes('<tg-emoji') && c.rich_message.html.includes('2–1') && !c.rich_message.html.includes('still playing')); };
const quiet = async () => assert.deepEqual((await daily(NEXT)).calls, []);
const test = async (name, fn) => { await fn(); console.log(`ok   ${name}`); };

await test('match still on: nothing is touched', async () => {
  await start();
  assert.deepEqual((await daily({ at: '2026-12-31T00:45+03:00', over: false })).calls, []);
});
await test('all over: the unfinished post is deleted, the final one is new, silent and has badges; then quiet', async () => {
  const id = await start(), { calls, failed } = await daily(END);
  assert.deepEqual([calls.length, calls[0].method, calls[0].message_id, failed], [2, 'deleteMessage', id, false]);
  final(calls[1]);
  assert.ok(row(KEY).message_id !== id && row(KEY).text.includes('2–1') && !row(OPEN));
  await quiet();
});
await test('already deleted (a run that stopped halfway): the final post still goes out once', async () => {
  await start();
  const { calls } = await daily({ ...END, tg: { deleteMessage: { ok: false, error_code: 400, description: 'Bad Request: message to delete not found' } } });
  assert.equal(calls.length, 2); final(calls[1]); await quiet();
});
await test('no clear answer to the delete: nothing is sent, the next run finishes it', async () => {
  const id = await start();
  for (const error_code of [502, 429]) {
    const r = await daily({ ...END, tg: { deleteMessage: { ok: false, error_code, description: 'x' } } });
    assert.ok(r.failed && r.calls.every((c) => c.method === 'deleteMessage') && row(OPEN) && row(KEY).message_id === id);
  }
  const { calls } = await daily(NEXT); assert.equal(calls.length, 2); final(calls[1]);
});
await test('delete refused for good: the right scores by edit, without badges', async () => {
  const id = await start();
  const { calls, failed } = await daily({ ...END, tg: { deleteMessage: { ok: false, error_code: 400, description: "Bad Request: message can't be deleted" } } });
  assert.deepEqual(calls.map((c) => c.method), ['deleteMessage', 'editMessageText']);
  assert.ok(!failed && calls[1].message_id === id && calls[1].rich_message.html.includes('2–1') && !/tg-emoji|▫️/.test(calls[1].rich_message.html) && !row(OPEN));
  await quiet();
});
await test('deleted but the final post is refused: the next run sends it, still silent', async () => {
  await start();
  const r = await daily({ ...END, tg: { sendRichMessage: { ok: false, error_code: 403, description: 'Forbidden' } } });
  assert.ok(r.failed && !row(KEY) && row(OPEN));
  const { calls } = await daily(NEXT); assert.equal(calls.length, 1); final(calls[0]); assert.ok(!row(OPEN));
});
await test('deleted, no clear answer to the final post: looked for first, then sent or kept, never twice', async () => {
  for (const arrived of [false, true]) {
    await start();
    await daily({ ...END, tg: { sendRichMessage: { ok: false, error_code: 502, description: 'Bad Gateway' } } });
    assert.ok(row(KEY).message_id === null && row(OPEN));
    const forwardMessage = (b) => (arrived && b.message_id === 62 ? null : { ok: false, error_code: 400, description: 'Bad Request: message to forward not found' });
    const { calls } = await daily({ ...NEXT, tg: { forwardMessage } });
    if (arrived) assert.ok(!calls.length && row(KEY).message_id === 62); else { assert.equal(calls.length, 1); final(calls[0]); }
    assert.ok(!row(OPEN)); await quiet();
  }
});
await test('a post without badges is edited as before', async () => {
  const id = await start(false), { calls } = await daily({ ...END, badges: false });
  assert.deepEqual(calls.map((c) => [c.method, c.message_id]), [['editMessageText', id]]);
  assert.ok(!row(OPEN));
});
console.log('day results finish tests: all passed');
