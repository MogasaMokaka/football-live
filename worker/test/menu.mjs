// Private-chat navigation: one menu, one router, every screen edited in place with ⬅️ Back + 🏠 Menu.
import assert from 'node:assert/strict';
import { errorScreen, liveMinute, loadsData, normalize, TAP_LIMIT } from '../src/commands.js';
import { webhook } from '../src/control.js';
import { fakeD1 } from './replay.mjs';
import { styleGuard } from './style_rule.mjs';

const test = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { console.log('FAIL', name, '\n', e.stack.slice(0, 1500)); process.exitCode = 1; } };
const SECRET = 's3cret';
const req = (body) => new Request('https://x.dev/telegram', { method: 'POST', headers: { 'x-telegram-bot-api-secret-token': SECRET }, body: JSON.stringify(body) });
const NOW = Math.floor(Date.parse('2026-12-21T09:00:00Z') / 1000); // Mon 12:00 EAT

// A small Telegram + ESPN fake. mode.edit: 'ok' | 'notmod' | 'old' | '502'. mode.espn: 'ok' | 'down'.
function setup({ owner = false } = {}) {
  const calls = [], mode = { edit: 'ok', espn: 'ok' }, counts = { standings: 0, stats: 0 };
  let nextId = 500;
  globalThis.fetch = async (u, i) => {
    if (u.includes('espn.com')) {
      if (mode.espn === 'down') return new Response('Service Unavailable', { status: 503 });
      if (u.includes('/standings')) {
        counts.standings++;
        const entries = Array.from({ length: 20 }, (_, k) => ({ team: { id: String(300 + k), shortDisplayName: `Team ${k}`, abbreviation: `T${k}` }, stats: [{ name: 'rank', value: k + 1 }, { name: 'gamesPlayed', value: 17 }, { name: 'wins', value: 10 }, { name: 'ties', value: 3 }, { name: 'losses', value: 4 }, { name: 'pointDifferential', value: 10 - k }, { name: 'points', value: 40 - k }] }));
        return new Response(JSON.stringify({ children: [{ standings: { entries } }] }));
      }
      if (u.includes('/statistics')) {
        counts.stats++;
        return new Response(JSON.stringify({ stats: [{ name: 'goalsLeaders', leaders: [{ athlete: { displayName: 'Haaland', team: { displayName: 'Manchester City' } }, value: 18 }] }, { name: 'assistsLeaders', leaders: [] }] }));
      }
    }
    const method = u.split('/').pop(), body = JSON.parse(i.body);
    calls.push({ method, body }); styleGuard(body.text ?? body.rich_message?.html);
    if (method === 'answerCallbackQuery') return new Response(JSON.stringify({ ok: true, result: true }));
    if (method === 'editMessageText') {
      if (mode.edit === 'notmod') return new Response(JSON.stringify({ ok: false, error_code: 400, description: 'Bad Request: message is not modified' }));
      if (mode.edit === 'old') return new Response(JSON.stringify({ ok: false, error_code: 400, description: "Bad Request: message can't be edited" }));
      if (mode.edit === '502') return new Response('Bad Gateway', { status: 502 });
      return new Response(JSON.stringify({ ok: true, result: { message_id: body.message_id } }));
    }
    return new Response(JSON.stringify({ ok: true, result: { message_id: ++nextId } }));
  };
  const env = { DB: fakeD1(), DRY_RUN: 'false', TG_GROUP_ID: 'GROUP', TG_OWNER_CHAT_ID: '42', TG_TOKEN_GENERAL: 'G', TG_WEBHOOK_SECRET: SECRET, GROUP_LINK: 'https://t.me/+abc' };
  const chat = owner ? 42 : 101;
  const usage = async () => ({ r: 1, w: 1 });
  const say = (text, now = NOW) => webhook(req({ message: { text, chat: { id: chat, type: 'private' }, from: { id: chat } } }), env, usage, now);
  const tap = (data, now = NOW, message_id = 77) => webhook(req({ callback_query: { id: `cb${calls.length}`, data, from: { id: chat }, message: { message_id, chat: { id: chat, type: 'private' } } } }), env, usage, now);
  const last = () => calls.filter((c) => c.method !== 'answerCallbackQuery').at(-1);
  const buttons = (c = last()) => c.body.reply_markup.inline_keyboard.flat();
  const datas = (c = last()) => buttons(c).map((b) => b.callback_data).filter(Boolean);
  const html = (c = last()) => c.body.rich_message.html;
  return { calls, mode, counts, env, say, tap, last, buttons, datas, html };
}

function seed(env) {
  const add = (id, league, home, away, ko, status, extra = {}) => env.DB.raw.prepare(`INSERT INTO matches (event_id, league, home, away, home_short, away_short, kickoff_utc, status, home_score, away_score, clock, venue, state, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, league, home, away, home, away, ko, status, extra.hs ?? 0, extra.as ?? 0, extra.clock ?? null, extra.venue ?? null, JSON.stringify(extra.state || {}), extra.upd ?? NOW);
  add('901', 'uefa.champions', 'Real Madrid', 'PSG', NOW - 3600, 'live', { hs: 2, as: 1, clock: "60'", upd: NOW - 300, venue: 'Santiago Bernabéu',
    state: { goals: [{ n: 1, t: 'home', name: 'Vinícius Júnior', d: "12'" }, { n: 2, t: 'away', name: 'Dembélé <x>', d: "30'", pen: true }, { n: 3, t: 'home', name: 'Mbappé', d: "55'" }, { n: 4, t: 'away', name: 'Ruled Out', d: "58'", off: true }],
      reds: [{ k: 'r1', t: 'away', name: 'Marquinhos', d: "50'" }] } });
  add('902', 'uefa.champions', 'Bayern Munich', 'Inter', NOW - 3000, 'ht', { hs: 0, as: 0, clock: "45'" });
  add('903', 'eng.1', 'Arsenal', 'Chelsea', NOW - 2000, 'live', { hs: 1, as: 1, clock: "40'", upd: NOW - 900 });
  add('904', 'eng.1', 'Old Match', 'Done FC', NOW - 9000, 'done', { hs: 3, as: 0 });
  for (let k = 0; k < 12; k++) add(`7${k}`, 'eng.1', `Home ${k}`, `Away ${k}`, NOW + 3600 + k * 600, 'pre'); // today
  for (let k = 0; k < 3; k++) add(`8${k}`, 'esp.1', `Casa ${k}`, `Fuera ${k}`, NOW + 86400 + k * 3600, 'pre'); // tomorrow
  for (let k = 0; k < 4; k++) add(`6${k}`, 'eng.fa', `Cup ${k}`, `Side ${k}`, NOW + 4 * 86400 + k * 3600, 'pre'); // in 4 days
  add('950', 'esp.1', 'Too Far', 'Away', NOW + 9 * 86400, 'pre'); // beyond 7 days
}

await test('main menu: /start, /help, /menu, plain text; owner sees ⚙️ Status; unknown command note', async () => {
  for (const text of ['/start', '/help', '/menu', 'hi there']) {
    const t = setup();
    await t.say(text);
    assert.equal(t.last().method, 'sendRichMessage', text);
    assert.match(t.html(), /Football Live/);
    assert.deepEqual(t.datas(), ['lv:all', 'nx', 'tb:menu', 'sc:menu', 'm:help']);
  }
  const o = setup({ owner: true });
  await o.say('/menu');
  assert.ok(o.datas().includes('m:st'));
  await o.say('/nonsense');
  assert.match(o.html(), /Unknown command/);
  const s = setup();
  const before = s.calls.length;
  await webhook(req({ message: { sticker: {}, chat: { id: 101, type: 'private' }, from: { id: 101 } } }), s.env, async () => null, NOW);
  assert.equal(s.calls.length, before, 'non-text updates are ignored');
});

await test('every screen is reachable, edits in place, has ⬅️ Back + 🏠 Menu, and all callback data < 64 bytes', async () => {
  const t = setup({ owner: true });
  seed(t.env);
  await t.say('/menu');
  const seen = new Set(), queue = ['m:menu'];
  const backOf = new Map();
  while (queue.length) {
    const d = queue.shift();
    if (seen.has(d)) continue;
    seen.add(d);
    const n = t.calls.length;
    await t.tap(d);
    const sent = t.calls.slice(n).filter((c) => c.method !== 'answerCallbackQuery');
    assert.equal(sent.length, 1, `one Telegram call for ${d}`);
    assert.equal(sent[0].method, 'editMessageText', `${d} edits in place`);
    assert.equal(sent[0].body.message_id, 77);
    assert.ok(!/Couldn't load/.test(t.html(sent[0])), `${d} loaded`);
    const b = t.buttons(sent[0]);
    for (const x of b) if (x.callback_data) assert.ok(Buffer.byteLength(x.callback_data) < 64, x.callback_data);
    if (d !== 'm:menu') {
      assert.ok(b.some((x) => x.callback_data === 'm:menu' && x.text === '🏠 Menu'), `${d} has Menu`);
      const back = b.find((x) => x.text === '⬅️ Back');
      assert.ok(back, `${d} has Back`);
      backOf.set(d, back.callback_data);
    }
    for (const x of b) if (x.callback_data && !seen.has(x.callback_data)) queue.push(x.callback_data);
  }
  // Every screen kind was visited.
  for (const p of ['m:help', 'm:st', 'lv:all', 'lv:uefa.champions', 'lv:eng.1', 'lv:m:901:all', 'nx', 'nx:t:all:0', 'nx:t:all:1', 'nx:m:all:0', 'nx:w:all:0', 'nx:w:eng.fa:0', 'tb:menu', 'tb:cat:top5', 'tb:cat:uefa', 'tb:s:eng.1', 'tb:s:uefa.champions', 'sc:menu', 'sc:cat:intl', 'sc:s:uefa.euroq']) assert.ok(seen.has(p), `visited ${p}`);
  // Back goes to the previous screen.
  const expect = { 'lv:m:901:all': 'lv:all', 'lv:m:901:uefa.champions': 'lv:uefa.champions', 'tb:s:eng.1': 'tb:cat:top5', 'tb:s:uefa.europa': 'tb:cat:uefa', 'tb:cat:uefa': 'tb:menu', 'tb:menu': 'm:menu', 'sc:s:eng.1': 'sc:cat:top5', 'sc:cat:cups': 'sc:menu', 'sc:menu': 'm:menu', 'lv:all': 'm:menu', 'nx': 'm:menu', 'm:help': 'm:menu', 'm:st': 'm:menu' };
  for (const [d, b] of Object.entries(expect)) assert.equal(backOf.get(d), b, `Back of ${d}`);
  console.log(`      (${seen.size} screens crawled)`);
});

await test('🔴 Live: grouped by competition, estimated minute, filters, refresh time, match card, empty state', async () => {
  const t = setup();
  seed(t.env);
  await t.say('/live');
  let h = t.html();
  assert.match(h, /<h4>Premier League<\/h4><ul><li>Arsenal <b>1–1<\/b> Chelsea \(45'\+\)<\/li><\/ul><h4>🏆 Champions League<\/h4><ul><li>Real Madrid <b>2–1<\/b> PSG \(65'\)<\/li><li>Bayern Munich <b>0–0<\/b> Inter \(HT\)<\/li><\/ul>/);
  assert.match(h, /Updated Mon 21 Dec, 12:00 EAT/);
  assert.ok(!h.includes('Old Match'));
  assert.ok(t.datas().includes('lv:uefa.champions') && t.datas().includes('lv:eng.1') && t.datas().includes('lv:all'));
  assert.ok(t.datas().includes('lv:m:901:all'));
  // Filter
  await t.tap('lv:eng.1');
  h = t.html();
  assert.match(h, /Arsenal/);
  assert.ok(!h.includes('Real Madrid'));
  assert.ok(t.buttons().some((b) => b.callback_data === 'lv:all' && /All live/.test(b.text)));
  // Refresh a minute later: new time
  await t.tap('lv:eng.1', NOW + 60);
  assert.match(t.html(), /12:01 EAT/);
  // Match card
  await t.tap('lv:m:901:uefa.champions');
  h = t.html();
  assert.match(h, /<h3>Real Madrid 2–1 PSG<\/h3><p>⏱ 65'<\/p>/);
  assert.match(h, /<li>⚽ 12' <b>Real Madrid<\/b>: Vinícius Júnior<\/li>.*<li>⚽ 55' <b>Real Madrid<\/b>: Mbappé<\/li>/);
  assert.match(h, /<li>⚽ 30' <b>PSG<\/b>: Dembélé &lt;x&gt; \(penalty\)<\/li>/);
  assert.ok(!h.includes('Ruled Out'), 'ruled-out goals are hidden');
  assert.match(h, /<li>🟥 50' <b>PSG<\/b>: Marquinhos<\/li>/);
  assert.match(h, /<li>🏆 Champions League<\/li><li>🏟️ Santiago Bernabéu<\/li>/);
  assert.deepEqual(t.datas(), ['lv:m:901:uefa.champions', 'lv:uefa.champions', 'm:menu']);
  assert.ok(t.buttons()[0].text.includes('Refresh'));
  // Unknown match
  await t.tap('lv:m:nope:all');
  assert.match(t.html(), /could not be found/);
  // Empty state
  const e = setup();
  await e.tap('lv:all');
  assert.match(e.html(), /No matches live/);
  assert.ok(e.buttons().some((b) => b.callback_data === 'nx' && /Next/.test(b.text)));
  assert.ok(e.buttons().some((b) => b.callback_data === 'm:menu'));
});

await test('live minute estimate: caps at 45/90/105/120, keeps stoppage text and HT', () => {
  const m = (clock, ago, status = 'live') => liveMinute({ clock, status, updated_at: NOW - ago }, NOW);
  assert.equal(m("10'", 120), "12'");
  assert.equal(m("44'", 300), "45'+");
  assert.equal(m("46'", 0), "46'");
  assert.equal(m("88'", 600), "90'+");
  assert.equal(m("45'+2'", 600), "45'+2'");
  assert.equal(m("100'", 600), "105'+");
  assert.equal(m("40'", 0, 'ht'), 'HT');
  assert.equal(m(null, 0), 'live');
});

await test('📅 Next: today/tomorrow/7 days tabs, paging 10 per page, filter, EAT times', async () => {
  const t = setup();
  seed(t.env);
  await t.say('/next');
  let h = t.html();
  assert.match(h, /📅 Next: Today/);
  assert.match(h, /<h4>Mon 21 Dec<\/h4><p><b>Home 0 vs Away 0<\/b><\/p><ul><li>🕒 13:00<\/li><li>Premier League<\/li>/);
  assert.match(h, /12 kickoffs \(page 1 of 2\)/);
  assert.equal((h.match(/ vs /g) || []).length, 10);
  assert.ok(t.buttons().some((b) => b.text === '• Today'));
  assert.ok(t.datas().includes('nx:t:all:1'));
  assert.ok(!t.datas().some((d) => d.includes(':-1')));
  await t.tap('nx:t:all:1');
  h = t.html();
  assert.equal((h.match(/ vs /g) || []).length, 2);
  assert.match(h, /page 2 of 2/);
  assert.ok(t.datas().includes('nx:t:all:0') && t.buttons().some((b) => b.text === '◀️ Previous'));
  assert.ok(!t.buttons().some((b) => b.text === '▶️ More'));
  await t.tap('nx:m:all:0');
  h = t.html();
  assert.match(h, /Tomorrow/);
  assert.match(h, /Tue 22 Dec[\s\S]*Casa 0 vs Fuera 0/);
  assert.ok(!h.includes('Home 0'));
  await t.tap('nx:w:all:0');
  assert.match(t.html(), /19 kickoffs \(page 1 of 2\)/);
  assert.ok(!t.html().includes('Too Far'));
  await t.tap('nx:w:eng.fa:0');
  h = t.html();
  assert.match(h, /🏆 FA Cup/);
  assert.match(h, /4 kickoffs/);
  assert.ok(!h.includes('Home 0'));
  assert.ok(t.datas().includes('nx:w:all:0'));
  // Past the last page: clamped
  await t.tap('nx:t:all:9');
  assert.match(t.html(), /page 2 of 2/);
  // Nothing today -> plain 📅 Next shows the week
  const e = setup();
  e.env.DB.raw.prepare("INSERT INTO matches (event_id, league, home, away, kickoff_utc, status, updated_at) VALUES ('1','ger.1','A','B',?,'pre',0)").run(NOW + 3 * 86400);
  await e.tap('nx');
  assert.match(e.html(), /Next 7 days/);
  await e.tap('nx:t:all:0');
  assert.match(e.html(), /No kickoffs left today/);
});

await test('📊 Tables and ⚽ Top scorers: categories, rich table, 10-min cache, typed shortcuts, old buttons', async () => {
  const t = setup();
  await t.tap('tb:menu');
  assert.deepEqual(t.datas(), ['tb:cat:top5', 'tb:cat:uefa', 'm:menu', 'm:menu']);
  await t.tap('tb:cat:uefa');
  assert.deepEqual(t.datas().slice(0, 3), ['tb:s:uefa.champions', 'tb:s:uefa.europa', 'tb:s:uefa.europa.conf']);
  await t.tap('tb:s:eng.1');
  assert.match(t.html(), /<h3>📊 Premier League table<\/h3><table bordered compact>/);
  assert.equal(t.counts.standings, 1);
  await t.say('/table pl');
  assert.equal(t.last().method, 'sendRichMessage');
  assert.equal(t.counts.standings, 1, 'cached');
  await t.tap('tb:s:eng.1', NOW + 601);
  assert.equal(t.counts.standings, 2, 'cache expires after 10 minutes');
  await t.say('/table xyz');
  assert.match(t.html(), /Unknown competition "xyz"/);
  // Old buttons
  await t.tap('table:esp.1');
  assert.equal(t.last().method, 'editMessageText');
  assert.match(t.html(), /La Liga table/);
  assert.equal(t.datas().find((d) => d !== 'm:menu'), 'tb:cat:top5');
  await t.tap('scorers:eng.1');
  assert.match(t.html(), /Premier League leaders/);
  assert.equal(normalize('table:eng.1'), 'tb:s:eng.1');
  assert.equal(normalize('scorers:fra.1'), 'sc:s:fra.1');
  await t.say('/topscorers laliga');
  assert.match(t.html(), /La Liga leaders/);
  await t.tap('tb:s:nope');
  assert.match(t.html(), /Unknown competition/);
  // Unknown callback data -> main menu
  await t.tap('zz:what');
  assert.match(t.html(), /Football Live/);
});

await test('ℹ️ Help: short text + group button; ⚙️ Status only for the owner', async () => {
  const t = setup();
  await t.tap('m:help');
  assert.match(t.html(), /Help/);
  assert.ok(!t.html().includes('/pause'));
  assert.ok(t.buttons().some((b) => b.url === 'https://t.me/+abc' && /group/.test(b.text)));
  await t.tap('m:st');
  assert.match(t.html(), /Football Live/, 'members get the menu, not the status');
  const o = setup({ owner: true });
  await o.tap('m:help');
  assert.match(o.html(), /\/pause/);
  await o.tap('m:st');
  assert.match(o.html(), /⚙️ Status/);
  assert.match(o.html(), /Live matches:/);
  assert.ok(o.datas().includes('m:st'));
  delete o.env.GROUP_LINK;
  await o.tap('m:help');
  assert.ok(!o.buttons().some((b) => b.url), 'no link button without GROUP_LINK');
});

await test('edits: not modified is quiet, too old sends a fresh message, 5xx sends nothing more', async () => {
  const t = setup();
  t.mode.edit = 'notmod';
  let n = t.calls.length;
  await t.tap('m:menu');
  assert.deepEqual(t.calls.slice(n).map((c) => c.method), ['answerCallbackQuery', 'editMessageText']);
  t.mode.edit = 'old';
  n = t.calls.length;
  await t.tap('tb:menu');
  assert.deepEqual(t.calls.slice(n).map((c) => c.method), ['answerCallbackQuery', 'editMessageText', 'sendRichMessage']);
  assert.match(t.html(), /📊 Tables/);
  t.mode.edit = '502';
  n = t.calls.length;
  await t.tap('tb:menu');
  assert.deepEqual(t.calls.slice(n).map((c) => c.method), ['answerCallbackQuery', 'editMessageText']);
});

await test('errors: ESPN or D1 down shows ⚠️ Couldn\'t load + 🔁 Try again + 🏠 Menu; retry works', async () => {
  const t = setup();
  t.mode.espn = 'down';
  await t.tap('tb:s:ger.1');
  assert.match(t.html(), /Couldn't load right now/);
  assert.deepEqual(t.buttons().map((b) => [b.text, b.callback_data]), [['🔁 Try again', 'tb:s:ger.1'], ['🏠 Menu', 'm:menu']]);
  await t.tap('sc:s:ger.1');
  assert.match(t.html(), /Couldn't load right now/);
  await t.say('/topscorers pl');
  assert.equal(t.last().method, 'sendRichMessage');
  assert.deepEqual(t.datas(), ['sc:s:eng.1', 'm:menu']);
  t.mode.espn = 'ok';
  await t.tap('tb:s:ger.1');
  assert.match(t.html(), /Bundesliga table/);
  // A stale cached table is better than an error.
  t.mode.espn = 'down';
  await t.tap('tb:s:ger.1', NOW + 3600);
  assert.match(t.html(), /Bundesliga table/);
  // D1 failure
  const d = setup();
  const prep = d.env.DB.prepare.bind(d.env.DB);
  d.env.DB.prepare = (sql) => (/FROM matches/.test(sql) ? { bind: () => ({ all: async () => { throw new Error('D1_ERROR'); }, first: async () => { throw new Error('D1_ERROR'); } }) } : prep(sql));
  for (const x of ['lv:all', 'lv:m:1:all', 'nx', 'nx:m:all:0']) {
    await d.tap(x);
    assert.match(d.html(), /Couldn't load right now/, x);
    assert.equal(d.datas()[0], x);
  }
  assert.deepEqual(errorScreen('lv:all').reply_markup.inline_keyboard, [[{ text: '🔁 Try again', callback_data: 'lv:all' }, { text: '🏠 Menu', callback_data: 'm:menu' }]]);
});

await test('rate limits: 30 data taps/min (navigation free), 10 typed/min, warning once, owner exempt', async () => {
  assert.ok(loadsData('lv:all') && loadsData('nx') && loadsData('tb:s:eng.1') && loadsData('sc:s:eng.1') && loadsData('lv:m:1:all'));
  assert.ok(!loadsData('m:menu') && !loadsData('tb:menu') && !loadsData('sc:cat:top5') && !loadsData('m:help') && !loadsData('tb:cat:uefa'));
  const t = setup();
  const edits = () => t.calls.filter((c) => c.method === 'editMessageText').length;
  // 50 navigation taps: never limited, no rate rows written.
  for (let i = 0; i < 50; i++) await t.tap(i % 2 ? 'm:menu' : 'tb:menu');
  assert.equal(edits(), 50);
  assert.equal(t.env.DB.raw.prepare('SELECT count(*) AS c FROM cmd_rate').get().c, 0);
  // 30 data taps ok, 31st warns with a toast, 32nd is dropped quietly.
  for (let i = 0; i < TAP_LIMIT; i++) await t.tap('lv:all');
  assert.equal(edits(), 80);
  await t.tap('lv:all');
  const toast = t.calls.at(-1);
  assert.equal(toast.method, 'answerCallbackQuery');
  assert.match(toast.body.text, /Slow down/);
  assert.equal(edits(), 80);
  await t.tap('lv:all');
  assert.equal(t.calls.at(-1).method, 'answerCallbackQuery');
  assert.ok(!t.calls.at(-1).body.text);
  assert.equal(edits(), 80);
  // Navigation still works while data taps are limited.
  await t.tap('m:menu');
  assert.equal(edits(), 81);
  // Typed commands have their own 10/min counter.
  for (let i = 0; i < 10; i++) await t.say('/live');
  assert.equal(t.last().method, 'sendRichMessage');
  const sends = () => t.calls.filter((c) => c.method === 'sendRichMessage' || c.method === 'sendMessage').length;
  const s = sends();
  await t.say('/live');
  assert.match(t.calls.at(-1).body.text, /Slow down/);
  await t.say('/live');
  assert.equal(sends(), s + 1);
  // Next minute: allowed again.
  await t.tap('lv:all', NOW + 60);
  assert.equal(edits(), 82);
  // Every callback is answered exactly once.
  const answers = t.calls.filter((c) => c.method === 'answerCallbackQuery').map((c) => c.body.callback_query_id);
  assert.equal(answers.length, new Set(answers).size);
  // Owner is never limited.
  const o = setup({ owner: true });
  for (let i = 0; i < 40; i++) await o.tap('lv:all');
  assert.equal(o.calls.filter((c) => c.method === 'editMessageText').length, 40);
});

await test('📅 Next: week cache from GitHub Actions is merged; known/live matches win; expired or broken rows skipped', async () => {
  const t = setup();
  seed(t.env);
  const put = (slug, rows, exp = NOW + 3600) => t.env.DB.raw.prepare('INSERT INTO cmd_cache (key, value, expires_at) VALUES (?,?,?)').run(`week:${slug}`, typeof rows === 'string' ? rows : JSON.stringify(rows), exp);
  put('eng.1', [['70', NOW + 3600, 'Dup Home', 'Dup Away'], ['903', NOW + 600, 'Arsenal', 'Chelsea'], ['990', NOW + 5 * 86400, 'Leeds', 'Aston Villa'], ['991', NOW - 60, 'Gone', 'Past']]);
  put('ita.super_cup', [['992', NOW + 30 * 3600, 'Inter', 'Lazio']]);
  put('ger.1', [['993', NOW + 2 * 86400, 'Expired', 'Row']], NOW - 1);
  put('fra.1', 'not json');
  await t.tap('nx:w:all:0');
  let h = t.html();
  assert.match(h, /21 kickoffs/); // 19 from the matches table + Leeds v Aston Villa + Inter v Lazio
  assert.ok(!h.includes('Dup Home'), 'a match the Worker knows is taken from the matches table');
  await t.tap('nx:w:all:2');
  h = t.html();
  assert.match(h, /page 3 of 3/);
  assert.match(h, /<b>Leeds vs Aston Villa<\/b><\/p><ul><li>🕒 12:00<\/li><li>Premier League/);
  assert.ok(!h.includes('Expired') && !h.includes('Gone'));
  await t.tap('nx:m:all:0');
  h = t.html();
  assert.match(h, /<b>Inter vs Lazio<\/b><\/p><ul><li>🕒 \d\d:\d\d<\/li><li>🏆 Supercoppa/);
  assert.ok(t.datas().includes('nx:m:ita.super_cup:0'));
  await t.tap('nx:w:all:0');
  assert.ok(!t.html().includes('Arsenal vs Chelsea'), 'a live match is never listed as upcoming');
});

await test('actions/fixtures.mjs parseWeek: only upcoming, short names by team ID, friendlies A-teams only', async () => {
  const { parseWeek } = await import('../../actions/fixtures.mjs');
  const ev = (id, state, home, away, name = 'STATUS_SCHEDULED') => ({ id, date: '2026-12-26T12:30:00Z', fullStatus: { type: { state, name } }, competitors: [{ homeAway: 'away', id: '2', displayName: away }, { homeAway: 'home', id: '1', displayName: home }] });
  const json = { sports: [{ leagues: [{ events: [ev('1', 'pre', 'Manchester City', 'Leeds United'), ev('2', 'in', 'A', 'B'), ev('3', 'pre', 'C', 'D', 'STATUS_POSTPONED')] }] }] };
  assert.deepEqual(parseWeek(json, 'eng.1', new Map([['1', 'Man City']])), [['1', Math.floor(Date.parse('2026-12-26T12:30:00Z') / 1000), 'Man City', 'Leeds United']]);
  const fr = { sports: [{ leagues: [{ events: [ev('5', 'pre', 'Brazil', 'Spain'), ev('6', 'pre', 'Brazil U-20', 'Spain U-20')] }] }] };
  assert.deepEqual(parseWeek(fr, 'fifa.friendly').map((r) => r[0]), ['5']);
  assert.deepEqual(parseWeek({}, 'eng.1'), []);
});
