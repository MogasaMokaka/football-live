// Tests for Phases 2, 3, and 4: member private commands, weekly summary, backup alert path & heartbeat.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { checkHeartbeat } from '../../actions/heartbeat.mjs';
import { hashChat } from '../src/commands.js';
import { status, webhook } from '../src/control.js';
import { buildWeeklyText, weeklyReport } from '../src/ops.js';
import { alert, flushUndelivered, safeTellOwner } from '../src/store.js';
import { fakeD1, fakeTelegram } from './replay.mjs';

const test = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { console.log('FAIL', name, '\n', e.stack.slice(0, 1000)); process.exitCode = 1; } };
const SECRET = 's3cret';
const req = (body) => new Request('https://x.dev/telegram', { method: 'POST', headers: { 'x-telegram-bot-api-secret-token': SECRET }, body: JSON.stringify(body) });

await test('member commands: /help visibility, /live, /next, /table, /topscorers cache, callbacks, privacy', async () => {
  const now = 1_800_000_000;
  const tg = fakeTelegram(() => now);
  let espnStatsCalls = 0, espnTableCalls = 0;
  globalThis.fetch = async (u, i) => {
    if (u.includes('/statistics')) {
      espnStatsCalls++;
      return new Response(JSON.stringify({ stats: [
        { name: 'goalsLeaders', leaders: [{ athlete: { displayName: 'Haaland', team: { abbreviation: 'MCI' } }, displayValue: '20' }] },
        { name: 'assistsLeaders', leaders: [{ athlete: { displayName: 'Salah', team: { abbreviation: 'LIV' } }, displayValue: '12' }] },
      ] }));
    }
    if (u.includes('/standings')) {
      espnTableCalls++;
      return new Response(JSON.stringify({ children: [{ standings: { entries: [
        { team: { id: '359', shortDisplayName: 'Arsenal', abbreviation: 'ARS' }, stats: [{ name: 'rank', value: 1 }, { name: 'gamesPlayed', value: 10 }, { name: 'wins', value: 8 }, { name: 'ties', value: 1 }, { name: 'losses', value: 1 }, { name: 'pointDifferential', value: 15 }, { name: 'points', value: 25 }] },
      ] } }] }));
    }
    return new Response(JSON.stringify(tg.handle(u, JSON.parse(i.body))));
  };
  const env = { DB: fakeD1(), DRY_RUN: 'false', TG_GROUP_ID: 'GROUP', TG_OWNER_CHAT_ID: '42', TG_TOKEN_GENERAL: 'G', TG_WEBHOOK_SECRET: SECRET };
  const say = (chatId, text, extra = {}) => webhook(req({ message: { text, chat: { id: chatId, type: 'private' }, from: { id: chatId }, ...extra } }), env, async () => null, now);

  // /help opens the main menu; ⚙️ Status only for the owner; neither writes to D1
  const kb = () => tg.calls.at(-1).reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
  await say(101, '/help');
  assert.match(tg.calls.at(-1).text, /Football Live/);
  assert.ok(kb().includes('lv:all') && !kb().includes('m:st'));
  await say(42, '/help');
  assert.ok(kb().includes('m:st'));
  assert.equal(env.DB.raw.prepare('SELECT count(*) AS c FROM cmd_users').get().c, 0, '/help must not write to cmd_users');

  // Non-owner /pause silently ignored; group & bot ignored
  const before = tg.calls.length;
  await say(101, '/pause');
  await webhook(req({ message: { text: '/live', chat: { id: -999, type: 'supergroup' }, from: { id: 101 } } }), env, async () => null, now);
  await webhook(req({ message: { text: '/live', chat: { id: 102, type: 'private' }, from: { id: 102, is_bot: true } } }), env, async () => null, now);
  assert.equal(tg.calls.length, before);

  // Unknown command and plain text open the menu
  await say(101, '/doesnotexist');
  assert.match(tg.calls.at(-1).text, /Unknown command/);
  await say(101, 'hello there');
  assert.match(tg.calls.at(-1).text, /Football Live/);

  // /live and /next
  env.DB.raw.prepare("INSERT INTO matches (event_id, league, home, away, home_short, away_short, kickoff_utc, status, home_score, away_score, clock, updated_at) VALUES ('1','uefa.champions','Real Madrid','PSG','Real Madrid','PSG',?,'live',2,1,'67''',0)").run(now - 3600);
  env.DB.raw.prepare("INSERT INTO matches (event_id, league, home, away, home_short, away_short, kickoff_utc, status, updated_at) VALUES ('2','eng.fa','Arsenal','Leeds','Arsenal','Leeds',?,'pre',0)").run(now + 7200);
  await say(101, '/live');
  assert.match(tg.calls.at(-1).text, /🏆 Champions League[\s\S]*Real Madrid <b>2–1<\/b> PSG/);
  await say(42, '/live');
  await say(101, '/next');
  assert.match(tg.calls.at(-1).text, /Arsenal vs Leeds.*🏆 FA Cup/);

  // /table buttons + callback + 10-min cache
  await say(101, '/table');
  assert.ok(kb().includes('tb:cat:top5') && kb().includes('tb:cat:uefa'));
  await webhook(req({ callback_query: { id: 'cb1', data: 'table:eng.1', from: { id: 101 }, message: { chat: { id: 101, type: 'private' } } } }), env, async () => null, now);
  assert.equal(espnTableCalls, 1);
  assert.match(tg.calls.at(-1).text, /Premier League table/);
  await say(101, '/table pl');
  assert.equal(espnTableCalls, 1); // served from cache!

  // /topscorers + 10-min cache
  await say(101, '/topscorers pl');
  assert.equal(espnStatsCalls, 1);
  assert.match(tg.calls.at(-1).text, /Haaland/);
  await say(101, '/topscorers epl');
  assert.equal(espnStatsCalls, 1); // served from cache!

  // Privacy: raw chat ID 101 is NOT stored in cmd_users; only its hash
  const users = env.DB.raw.prepare('SELECT chat_hash FROM cmd_users').all();
  assert.equal(users.length, 2); // 101 and 42
  const h101 = await hashChat(101);
  assert.ok(users.some((u) => u.chat_hash === h101));
  assert.ok(!users.some((u) => u.chat_hash === '101'));
  const st = await status(env, null, now);
  assert.match(st, /Private chat users: 2/);
});

await test('member commands: rate limit 10/min with single warning', async () => {
  const now = 1_800_000_000;
  const tg = fakeTelegram(() => now);
  globalThis.fetch = async (u, i) => new Response(JSON.stringify(tg.handle(u, JSON.parse(i.body))));
  const env = { DB: fakeD1(), DRY_RUN: 'false', TG_GROUP_ID: 'GROUP', TG_OWNER_CHAT_ID: '42', TG_TOKEN_GENERAL: 'G', TG_WEBHOOK_SECRET: SECRET };
  const say = (t) => webhook(req({ message: { text: '/live', chat: { id: 555, type: 'private' }, from: { id: 555 } } }), env, async () => null, t);
  for (let i = 0; i < 10; i++) await say(now);
  assert.equal(tg.calls.length, 10);
  await say(now); // 11th -> polite warning
  assert.equal(tg.calls.length, 11);
  assert.match(tg.calls.at(-1).text, /Slow down/);
  await say(now); // 12th -> silently dropped
  assert.equal(tg.calls.length, 11);
  await say(now + 60); // next minute -> allowed again
  assert.equal(tg.calls.length, 12);
});

await test('weekly summary: healthy vs issues verdict, metrics, polls, commands', async () => {
  const now = Math.floor(Date.parse('2026-12-21T04:45:00Z') / 1000); // Monday 07:45 EAT
  const prev = now - 2 * 86400;
  const env = { DB: fakeD1(), DRY_RUN: 'false', TG_GROUP_ID: 'GROUP', TG_OWNER_CHAT_ID: '42', TG_TOKEN_GENERAL: 'G' };
  const iso = new Date(prev * 1000).toISOString();
  env.DB.raw.prepare("INSERT INTO sent_log (time, league, thread, kind, action, text) VALUES (?,'eng.1','main','goal','post','x')").run(iso);
  env.DB.raw.prepare("INSERT INTO matches (event_id, league, bot, home, away, kickoff_utc, status, state, updated_at) VALUES ('1','eng.1','eng.1','A','B',?,'done',?,0)").run(prev, JSON.stringify({ goals: [{ n: 1, d: "10'", w: prev + 600 }] }));
  env.DB.raw.prepare("INSERT INTO posted_events (event_key, event_id, league, kind, telegram_chat_thread, status, posted_at, sent_at) VALUES ('1:goal:1','1','eng.1','goal','main','sent',?,?)").run(prev, prev + 680);
  env.DB.raw.prepare("INSERT INTO daily_usage VALUES (?,?,?,?,?,?,?)").run('2026-12-19', 120000, 18000, 0, 0, 30000, 5000);
  env.DB.raw.prepare("INSERT INTO cmd_users VALUES ('h1', ?, ?, 5)").run(prev, prev);
  env.DB.raw.prepare("INSERT INTO cmd_stats VALUES ('2026-12-19', 5)").run();
  env.DB.raw.prepare("INSERT INTO daily_posts (post_key, bot, message_id, posted_at, text) VALUES ('poll:20261219','general',99,?,?)").run(prev, JSON.stringify({ closed: true, total: 42 }));
  const okText = await buildWeeklyText(env, now);
  assert.match(okText, /✅ All healthy/);
  assert.match(okText, /• Average: 80 s \(1 measured\)\n• Median: 80 s/);
  assert.match(okText, /• Reads: 120,000 .*\n• Writes: 18,000 /);
  assert.match(okText, /• Commands: 5\n• Active users: 1 /);
  assert.match(okText, /• Posted: 1 \(1 closed\)\n• Votes: 42/);

  // Add a CPU stop and alert -> verdict warns
  env.DB.raw.exec("UPDATE daily_usage SET cpu=2 WHERE day='2026-12-19'; INSERT INTO errors VALUES ('eng.1:boom','eng.1','boom',1,1,9999999999,1,1)");
  const badText = await buildWeeklyText(env, now);
  assert.match(badText, /⚠️ Check:\n• 2 CPU stop\(s\)/);
});

await test('backup alert path: failed tellOwner recorded, flushed in one combined message on recovery', async () => {
  const now = 1_800_000_000;
  let down = true;
  const tg = fakeTelegram(() => now);
  globalThis.fetch = async (u, i) => {
    if (down) return new Response('Bad Gateway', { status: 502 });
    return new Response(JSON.stringify(tg.handle(u, JSON.parse(i.body))));
  };
  const env = { DB: fakeD1(), DRY_RUN: 'false', TG_GROUP_ID: 'GROUP', TG_OWNER_CHAT_ID: '42', TG_TOKEN_GENERAL: 'G' };
  const r1 = await safeTellOwner(env, 'alert', 'First failure', now);
  const r2 = await safeTellOwner(env, 'health', 'Health failed', now + 60);
  assert.equal(r1.ok, false);
  assert.equal(r2.ok, false);
  assert.equal(env.DB.raw.prepare('SELECT count(*) AS c FROM undelivered_alerts').get().c, 2);

  // Recovery: flush sends ONE combined message and clears the table
  down = false;
  const flushed = await flushUndelivered(env, now + 120);
  assert.equal(flushed, 2);
  assert.equal(env.DB.raw.prepare('SELECT count(*) AS c FROM undelivered_alerts').get().c, 0);
  const msg = tg.calls.at(-1).text;
  assert.match(msg, /📬 Missed alerts \(2\):[\s\S]*First failure[\s\S]*Health failed/);
});

await test('heartbeat check logic: fresh, stale, missing, undelivered', async () => {
  const now = 1_800_000_000;
  assert.equal(checkHeartbeat(String(now - 60), 0, now).ok, true);
  assert.equal(checkHeartbeat(String(now - 1200), 0, now).ok, true);
  assert.equal(checkHeartbeat(String(now - 1201), 0, now).ok, false);
  assert.equal(checkHeartbeat(null, 0, now).ok, false);
  assert.equal(checkHeartbeat(String(now - 60), 1, now).ok, false);
});

await test('topscorers: 4-category Rich Message navigation, full names, numeric values, legacy callback, empty stats, esc(), not modified, byte limits', async () => {
  const now = 1_800_000_000;
  const tgCalls = [];
  let espnCalls = 0;
  let forceNotModified = false;
  let rejectPlainToRich = false;
  globalThis.fetch = async (u, i) => {
    if (u.includes('/statistics')) {
      espnCalls++;
      if (u.includes('uefa.euroq')) return new Response(JSON.stringify({ stats: [] }));
      return new Response(JSON.stringify({ stats: [
        { name: 'goalsLeaders', leaders: [{ athlete: { displayName: 'O\'Brien <A&B>', team: { displayName: 'Brighton & Hove Albion', abbreviation: 'BHA' } }, displayValue: 'Matches: 15, Goals: 11', value: 11 }] },
        { name: 'assistsLeaders', leaders: [{ athlete: { displayName: 'Saka & Co', team: { displayName: 'Arsenal', abbreviation: 'ARS' } }, displayValue: 'Matches: 14, Assists: 9', value: 9 }] },
      ] }));
    }
    const body = JSON.parse(i.body);
    const method = u.split('/').pop();
    tgCalls.push({ method, body });
    if (method === 'editMessageText' && forceNotModified) {
      return new Response(JSON.stringify({ ok: false, error_code: 400, description: 'Bad Request: message is not modified' }));
    }
    if (method === 'editMessageText' && rejectPlainToRich) {
      return new Response(JSON.stringify({ ok: false, error_code: 400, description: 'Bad Request: message cannot be edited into rich message' }));
    }
    return new Response(JSON.stringify({ ok: true, result: { message_id: body.message_id || 77 } }));
  };
  const env = { DB: fakeD1(), DRY_RUN: 'false', TG_GROUP_ID: 'GROUP', TG_OWNER_CHAT_ID: '42', TG_TOKEN_GENERAL: 'G', TG_WEBHOOK_SECRET: SECRET };
  const say = (text) => webhook(req({ message: { text, chat: { id: 42, type: 'private' }, from: { id: 42 } } }), env, async () => null, now);
  const tap = (data, message_id = 77) => webhook(req({ callback_query: { id: `cb_${data}`, data, from: { id: 42 }, message: { message_id, chat: { id: 42, type: 'private' } } } }), env, async () => null, now);

  // Level 1: /topscorers -> Rich Message with 4 categories, all callback_data <= 64 bytes
  await say('/topscorers');
  const menuCall = tgCalls.at(-1);
  assert.equal(menuCall.method, 'sendRichMessage');
  assert.match(menuCall.body.rich_message.html, /Top scorers &amp; assists/);
  const menuBtns = menuCall.body.reply_markup.inline_keyboard.flat();
  assert.equal(menuBtns.filter((b) => b.callback_data.startsWith('sc:cat:')).length, 4);
  assert.ok(menuBtns.some((b) => b.callback_data === 'm:menu'));
  for (const b of menuBtns) assert.ok(Buffer.byteLength(b.callback_data, 'utf8') < 64);

  // Level 2: tap UEFA category -> edits in place as Rich Message, has 3 comps + Categories button
  await tap('sc:cat:uefa');
  assert.equal(tgCalls.at(-2).method, 'answerCallbackQuery');
  const catCall = tgCalls.at(-1);
  assert.equal(catCall.method, 'editMessageText');
  assert.equal(catCall.body.message_id, 77);
  assert.match(catCall.body.rich_message.html, /UEFA/);
  const catBtns = catCall.body.reply_markup.inline_keyboard.flat();
  assert.ok(catBtns.some((b) => b.callback_data === 'sc:s:uefa.champions'));
  assert.ok(catBtns.some((b) => b.callback_data === 'sc:s:uefa.europa'));
  assert.ok(catBtns.some((b) => b.callback_data === 'sc:s:uefa.europa.conf'));
  assert.ok(catBtns.some((b) => b.callback_data === 'sc:menu' && /Back/.test(b.text)));
  assert.ok(catBtns.some((b) => b.callback_data === 'm:menu' && /Menu/.test(b.text)));

  // Level 3: tap Champions League -> Rich Message bordered compact table + <details> Top assists + full names + numeric values only
  await tap('sc:s:uefa.champions');
  assert.equal(espnCalls, 1);
  const statsCall = tgCalls.at(-1);
  assert.equal(statsCall.method, 'editMessageText');
  const html = statsCall.body.rich_message.html;
  assert.match(html, /<h3>⚽ Champions League leaders<\/h3>/);
  assert.match(html, /<h4>Top scorers<\/h4><table bordered compact><tr><th align="center">#<\/th><th>Player<\/th><th align="center">Team<\/th><th align="center">G<\/th><\/tr>/);
  assert.match(html, /<td>O'Brien &lt;A&amp;B&gt;<\/td><td align="center">Brighton &amp; Hove Albion<\/td><td align="center"><b>11<\/b><\/td>/);
  assert.match(html, /<details><summary>Top assists<\/summary><table bordered compact><tr><th align="center">#<\/th><th>Player<\/th><th align="center">Team<\/th><th align="center">A<\/th><\/tr>/);
  assert.match(html, /<td>Saka &amp; Co<\/td><td align="center">Arsenal<\/td><td align="center"><b>9<\/b><\/td>/);
  assert.ok(!html.includes('Matches:'), 'must not include Matches: text');
  const cacheRow = env.DB.raw.prepare("SELECT key FROM cmd_cache WHERE key='leaders:v2:uefa.champions'").get();
  assert.ok(cacheRow, 'must use leaders:v2: cache key');
  const statsBtns = statsCall.body.reply_markup.inline_keyboard.flat();
  assert.ok(statsBtns.some((b) => b.callback_data === 'sc:cat:uefa' && /Back/.test(b.text)));
  assert.ok(statsBtns.some((b) => b.callback_data === 'm:menu' && /Menu/.test(b.text)));

  // Back to category -> Back to Menu
  await tap('sc:cat:uefa');
  assert.equal(tgCalls.at(-1).method, 'editMessageText');
  assert.match(tgCalls.at(-1).body.rich_message.html, /UEFA/);
  await tap('sc:menu');
  assert.equal(tgCalls.at(-1).method, 'editMessageText');
  assert.match(tgCalls.at(-1).body.rich_message.html, /Choose a category/);

  // Backward compatibility: legacy `scorers:eng.1` button still renders Rich Message with Back + Menu
  await tap('scorers:eng.1', 55);
  const legacyCall = tgCalls.at(-1);
  assert.equal(legacyCall.method, 'editMessageText');
  assert.equal(legacyCall.body.message_id, 55);
  assert.match(legacyCall.body.rich_message.html, /<h3>⚽ Premier League leaders<\/h3>/);
  assert.ok(legacyCall.body.reply_markup.inline_keyboard.flat().some((b) => b.callback_data === 'sc:cat:top5'));

  // Backward compatibility fallback: if Telegram rejects editing an old plain message into a rich message, send a fresh rich message
  rejectPlainToRich = true;
  await tap('scorers:eng.1', 56);
  assert.equal(tgCalls.at(-1).method, 'sendRichMessage');
  assert.match(tgCalls.at(-1).body.rich_message.html, /<h3>⚽ Premier League leaders<\/h3>/);
  rejectPlainToRich = false;

  // Empty ESPN response -> friendly Rich Message + Back & Menu buttons
  await tap('sc:s:uefa.euroq', 77);
  const emptyCall = tgCalls.at(-1);
  assert.match(emptyCall.body.rich_message.html, /<h3>⚽ Euro 2028 Qualifying leaders<\/h3><p>No scorer stats available yet for this competition\.<\/p>/);
  assert.ok(emptyCall.body.reply_markup.inline_keyboard.flat().some((b) => b.callback_data === 'sc:cat:intl'));
  assert.ok(emptyCall.body.reply_markup.inline_keyboard.flat().some((b) => b.callback_data === 'm:menu'));

  // "message is not modified" handled gracefully without throwing
  forceNotModified = true;
  await tap('sc:s:uefa.euroq', 77);
  assert.equal(tgCalls.at(-1).method, 'editMessageText');

  // Verify every competition button callback_data across all 4 categories is well under 64 bytes
  for (const catId of ['top5', 'uefa', 'cups', 'intl']) {
    forceNotModified = false;
    await tap(`sc:cat:${catId}`, 77);
    for (const b of tgCalls.at(-1).body.reply_markup.inline_keyboard.flat()) {
      assert.ok(Buffer.byteLength(b.callback_data, 'utf8') < 64, `callback_data too long: ${b.callback_data}`);
    }
  }
});

// Enforce D1's real 100-bound-parameter limit per SQL statement on a fakeD1 instance.
function limitParams(db, max = 100) {
  const wrap = (stmt) => ({
    ...stmt,
    bind: (...args) => {
      assert.ok(args.length <= max, `D1 100-param limit exceeded: ${args.length} params`);
      return wrap(stmt.bind(...args));
    },
  });
  return { raw: db.raw, prepare: (q) => wrap(db.prepare(q)), batch: (l) => db.batch(l) };
}

await test('Phase 2: healthReport deletes 300 newcode:* rows in one LIKE query and survives cleanup failure', async () => {
  const { healthReport } = await import('../src/ops.js');
  const now = 1_800_000_000;
  const tg = fakeTelegram(() => now);
  globalThis.fetch = async (u, i) => new Response(JSON.stringify(tg.handle(u, JSON.parse(i.body))));
  const rawDb = fakeD1();
  const db = limitParams(rawDb, 100);
  for (let i = 0; i < 300; i++) {
    rawDb.raw.prepare('INSERT INTO settings VALUES (?, ?)').run(`newcode:${1000 + i}`, JSON.stringify({ name: `Club ${i}`, code: `C${String(i).padStart(2, '0')}`, league: 'fra.coupe_de_france' }));
  }
  const env = { DB: db, DRY_RUN: 'false', TG_GROUP_ID: 'GROUP', TG_OWNER_CHAT_ID: 'OWNER', TG_TOKEN_GENERAL: 'G' };
  const res = await healthReport(env, null, now);
  assert.equal(res.ok, true);
  assert.match(tg.owner.at(-1), /New auto team codes \(300\):[\s\S]*and 280 more/);
  assert.equal(rawDb.raw.prepare("SELECT count(*) AS c FROM settings WHERE key LIKE 'newcode:%'").get().c, 0);

  // If the cleanup DELETE throws, healthReport STILL returns ok: true so Clock marks health sent today.
  rawDb.raw.prepare('INSERT INTO settings VALUES (?, ?)').run('newcode:999', JSON.stringify({ name: 'Test FC', code: 'TST', league: 'eng.fa' }));
  const origPrepare = db.prepare.bind(db);
  db.prepare = (q) => (/DELETE FROM settings WHERE key LIKE/.test(q) ? { run: async () => { throw new Error('D1 transient failure'); } } : origPrepare(q));
  const res2 = await healthReport(env, null, now);
  assert.equal(res2.ok, true, 'cleanup failure must never cause repeated health reports');
});

await test('Phase 2: refreshFixtures chunks >100 shared competition fixtures to stay under D1 100-param limit', async () => {
  const { runLeague } = await import('../src/core.js');
  const now = 1_800_000_000;
  const rawDb = fakeD1();
  const db = limitParams(rawDb, 100);
  const events = Array.from({ length: 150 }, (_, i) => ({
    id: String(50000 + i),
    date: new Date((now + 7200 + i * 60) * 1000).toISOString(),
    status: { type: { name: 'STATUS_SCHEDULED', state: 'pre' }, period: 0, clock: 0, displayClock: '' },
    competitions: [{
      competitors: [
        { homeAway: 'home', score: '0', team: { id: String(1000 + i * 2), displayName: `Country A${i}`, shortDisplayName: `A${i}`, abbreviation: `A${i}` } },
        { homeAway: 'away', score: '0', team: { id: String(1001 + i * 2), displayName: `Country B${i}`, shortDisplayName: `B${i}`, abbreviation: `B${i}` } },
      ],
    }],
  }));
  globalThis.fetch = async () => new Response(JSON.stringify({ events, leagues: [{ calendar: [] }] }));
  const env = { DB: db, DRY_RUN: 'true', TG_GROUP_ID: 'GROUP', TG_OWNER_CHAT_ID: 'OWNER', TG_TOKEN_GENERAL: 'G' };
  const out = await runLeague(env, 'fifa.friendly', now, { summary: async () => ({}), kick: async () => {}, report: async () => {} });
  assert.equal(out.state, 'fixtures');
  assert.equal(rawDb.raw.prepare("SELECT count(*) AS c FROM matches WHERE league='fifa.friendly'").get().c, 150);
});

await test('Phase 2: free navigation writes 0 D1 rows & never wakes Clock; blocked spammer writes 0 D1 rows (warm & cold) & usage is batched', async () => {
  registerHooks({ resolve: (s, c, n) => (s === 'cloudflare:workers' ? { url: 'data:text/javascript,export class DurableObject{constructor(c,e){this.ctx=c;this.env=e}};export class WorkerEntrypoint{}', shortCircuit: true } : n(s, c)) });
  const worker = (await import('../src/index.js')).default;
  const { meter } = await import('../src/store.js');
  const realNow = Date.now, now = 1_800_000_000;
  Date.now = () => now * 1000;
  try {
  const tg = fakeTelegram(() => now);
  globalThis.fetch = async (u, i) => new Response(JSON.stringify(tg.handle(u, JSON.parse(i.body))));

  const rawDb = fakeD1();
  const meterable = (inner, exposeRaw = true) => {
    const wrap = (q, st) => {
      const isWrite = /^\s*(INSERT|UPDATE|DELETE)/i.test(q);
      const addMeta = (r) => ({ ...r, meta: { rows_read: isWrite ? 1 : Math.max(1, r.results?.length || 0), rows_written: isWrite ? 1 : 0 } });
      return {
        _q: q, _st: st,
        bind: (...a) => wrap(q, st.bind(...a)),
        all: async () => addMeta(await st.all()),
        run: async () => addMeta(await st.run()),
        first: async () => (await st.all()).results[0] ?? null,
      };
    };
    return {
      ...(exposeRaw ? { raw: inner.raw } : {}),
      prepare: (q) => wrap(q, inner.prepare(q)),
      batch: async (l) => {
        const res = await inner.batch(l.map((x) => x._st));
        return res.map((r, i) => {
          const isWrite = /^\s*(INSERT|UPDATE|DELETE)/i.test(l[i]._q);
          return { ...r, meta: { rows_read: isWrite ? 1 : Math.max(1, r.results?.length || 0), rows_written: isWrite ? 1 : 0 } };
        });
      },
    };
  };
  const db = meterable(rawDb, true);
  let clockRecords = 0;
  const baseEnv = {
    DB: db, DRY_RUN: 'false', TG_GROUP_ID: 'GROUP', TG_OWNER_CHAT_ID: '42', TG_TOKEN_GENERAL: 'G', TG_WEBHOOK_SECRET: SECRET,
    CLOCK: { idFromName: () => 'main', get: () => ({ record: async () => { clockRecords++; }, report: async () => ({ r: 0, w: 0 }) }) },
  };
  const waits = [];
  const ctx = { waitUntil: (p) => waits.push(p) };
  const hit = async (body, envIn = baseEnv) => {
    const res = await worker.fetch(req(body), envIn, ctx);
    await Promise.all(waits.splice(0));
    return res;
  };

  // 1. Free navigation (/start, /menu, /help, plain text, unknown, /table, /topscorers, menu/help/cat taps): 0 D1 writes, 0 Clock wakeups
  for (const text of ['/start', '/menu', '/help', 'hello', '/nope', '/table', '/topscorers']) {
    await hit({ message: { text, chat: { id: 700, type: 'private' }, from: { id: 700 } } });
  }
  for (const data of ['m:menu', 'm:help', 'tb:menu', 'tb:cat:top5', 'sc:menu', 'sc:cat:uefa', 'm:st']) {
    await hit({ callback_query: { id: `nav_${data}`, data, from: { id: 700 }, message: { message_id: 1, chat: { id: 700, type: 'private' } } } });
  }
  assert.equal(clockRecords, 0, 'free navigation must never wake Clock');
  assert.equal(rawDb.raw.prepare('SELECT count(*) AS c FROM cmd_rate').get().c, 0);
  assert.equal(rawDb.raw.prepare('SELECT count(*) AS c FROM cmd_users').get().c, 0);
  assert.equal(rawDb.raw.prepare('SELECT count(*) AS c FROM cmd_stats').get().c, 0);

  // 2. Spammer hitting /live: 10 allowed + 1 warning -> batched usage stats (1 write to cmd_users, 1 to cmd_stats), then 100 spam messages -> 0 D1 writes & 0 Clock wakeups!
  const runMetered = async (body, envIn) => {
    const mEnv = meter(envIn);
    await webhook(req(body), mEnv, async () => null, now);
    return mEnv.usage;
  };
  const liveMsg = { message: { text: '/live', chat: { id: 888, type: 'private' }, from: { id: 888 } } };
  let totalWrites = 0;
  for (let i = 0; i < 11; i++) totalWrites += (await runMetered(liveMsg, baseEnv)).w;
  // 11 cmd_rate writes + 1 cmd_users write + 1 cmd_stats write = 13 writes total (instead of 32!)
  assert.equal(totalWrites, 13, `expected 13 writes for 10 allowed + 1 warning (got ${totalWrites})`);
  assert.equal(rawDb.raw.prepare('SELECT count FROM cmd_stats').get().count, 1);

  // Warm isolate: 50 blocked messages -> 0 D1 reads, 0 D1 writes, 0 Clock wakeups
  let warmR = 0, warmW = 0;
  for (let i = 0; i < 50; i++) {
    const u = await runMetered(liveMsg, baseEnv);
    warmR += u.r; warmW += u.w;
  }
  assert.equal(warmW, 0, 'blocked spammer must cause 0 D1 writes (warm)');
  assert.equal(warmR, 0, 'blocked spammer must cause 0 D1 reads (warm)');

  // Cold isolate simulation: fresh DB object without .raw bypasses WeakMap cache -> 0 D1 writes, 0 Clock wakeups!
  const coldEnv = { ...baseEnv, DB: meterable(rawDb, false) };
  const coldClockBefore = clockRecords;
  const uCold = await runMetered(liveMsg, coldEnv);
  assert.equal(uCold.w, 0, 'blocked spammer must cause 0 D1 writes even on a cold isolate');
  assert.equal(uCold.r, 1, 'cold isolate only does 1 D1 read to verify blocked state');
  await hit(liveMsg, { ...baseEnv, DB: meterable(rawDb, false) });
  assert.equal(clockRecords, coldClockBefore, 'cold-isolate blocked spam must not wake Clock');

  // Next minute: first allowed command rolls up remaining 9 from previous minute + 1 = +10 -> total 11
  const mNext = meter(baseEnv);
  await webhook(req(liveMsg), mNext, async () => null, now + 60);
  assert.equal(rawDb.raw.prepare('SELECT count FROM cmd_stats').get().count, 11);
  } finally { Date.now = realNow; }
});

