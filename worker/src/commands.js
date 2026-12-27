// Public member commands in private chat with the General bot: one menu, one router, every screen edited in place.
// Stores zero personal data (only a truncated SHA-256 hash of chat.id for rate limits & user counts).
//
// Callback data (always < 64 bytes):
//   m:menu  m:help  m:st (owner)                     main menu, help, status
//   lv:<f>  lv:m:<eventId>:<f>                       live list (f = all or a competition) and match card
//   nx  nx:<tab>:<f>:<page>                          next kickoffs (tab t = today, m = tomorrow, w = next 7 days)
//   tb:menu  tb:cat:<id>  tb:s:<slug>                tables
//   sc:menu  sc:cat:<id>  sc:s:<slug>                top scorers
//   table:<slug>  scorers:<slug>                     old buttons, still working
import { ALL_COMPS, compName, generalName, TABLE_COMPS } from './competitions.js';
import { fetchTable } from './espn.js';
import { esc, hhmm, order, teamName } from './format.js';
import { parseTable, pinnedTable } from './table.js';
import { call } from './telegram.js';

const CACHE_TTL = 600; // 10 minutes
export const RATE_LIMIT = 10; // typed commands per minute per chat
export const TAP_LIMIT = 30; // button taps that load data (ESPN or D1) per minute per chat
const PAGE = 10; // kickoffs per page in 📅 Next

export const SCORER_CATEGORIES = [
  { id: 'top5', label: '⚽ Top 5 Leagues', slugs: ['eng.1', 'esp.1', 'ita.1', 'ger.1', 'fra.1'] },
  { id: 'uefa', label: '🇪🇺 UEFA', slugs: ['uefa.champions', 'uefa.europa', 'uefa.europa.conf'] },
  { id: 'cups', label: '🏆 Domestic Cups', slugs: ['eng.fa', 'eng.league_cup', 'esp.copa_del_rey', 'ita.coppa_italia', 'ger.dfb_pokal', 'fra.coupe_de_france'] },
  { id: 'intl', label: '🌍 Internationals', slugs: ['uefa.nations', 'uefa.euroq', 'concacaf.nations.league', 'caf.nations_qual', 'afc.asian.cup'] },
];
export const SCORER_COMPS = SCORER_CATEGORIES.flatMap((c) => c.slugs);
export const TABLE_CATEGORIES = [
  { id: 'top5', label: '⚽ Top 5 Leagues', slugs: TABLE_COMPS.filter((s) => !s.startsWith('uefa.')) },
  { id: 'uefa', label: '🇪🇺 UEFA', slugs: TABLE_COMPS.filter((s) => s.startsWith('uefa.')) },
];
const catOf = (cats, slug) => cats.find((c) => c.slugs.includes(slug)) || null;
const catById = (cats, id) => cats.find((c) => c.id === id) || null;

const ALIASES = {
  pl: 'eng.1', epl: 'eng.1', premier: 'eng.1', premierleague: 'eng.1', eng: 'eng.1', 'eng.1': 'eng.1',
  laliga: 'esp.1', liga: 'esp.1', spain: 'esp.1', esp: 'esp.1', 'esp.1': 'esp.1',
  seriea: 'ita.1', italy: 'ita.1', ita: 'ita.1', 'ita.1': 'ita.1',
  bundesliga: 'ger.1', buli: 'ger.1', germany: 'ger.1', ger: 'ger.1', 'ger.1': 'ger.1',
  ligue1: 'fra.1', l1: 'fra.1', france: 'fra.1', fra: 'fra.1', 'fra.1': 'fra.1',
  ucl: 'uefa.champions', cl: 'uefa.champions', champions: 'uefa.champions', 'uefa.champions': 'uefa.champions',
  uel: 'uefa.europa', el: 'uefa.europa', europa: 'uefa.europa', 'uefa.europa': 'uefa.europa',
  uecl: 'uefa.europa.conf', ecl: 'uefa.europa.conf', conf: 'uefa.europa.conf', conference: 'uefa.europa.conf', 'uefa.europa.conf': 'uefa.europa.conf',
  facup: 'eng.fa', fa: 'eng.fa', 'eng.fa': 'eng.fa',
  carabao: 'eng.league_cup', eflcup: 'eng.league_cup', leaguecup: 'eng.league_cup', 'eng.league_cup': 'eng.league_cup',
  copadelrey: 'esp.copa_del_rey', cdr: 'esp.copa_del_rey', 'esp.copa_del_rey': 'esp.copa_del_rey',
  coppaitalia: 'ita.coppa_italia', 'ita.coppa_italia': 'ita.coppa_italia',
  dfbpokal: 'ger.dfb_pokal', dfb: 'ger.dfb_pokal', 'ger.dfb_pokal': 'ger.dfb_pokal',
  coupedefrance: 'fra.coupe_de_france', cdf: 'fra.coupe_de_france', 'fra.coupe_de_france': 'fra.coupe_de_france',
  nationsleague: 'uefa.nations', unl: 'uefa.nations', 'uefa.nations': 'uefa.nations',
  euroq: 'uefa.euroq', euroqualifying: 'uefa.euroq', 'uefa.euroq': 'uefa.euroq',
  concacaf: 'concacaf.nations.league', cnl: 'concacaf.nations.league', 'concacaf.nations.league': 'concacaf.nations.league',
  afcon: 'caf.nations_qual', afconq: 'caf.nations_qual', 'caf.nations_qual': 'caf.nations_qual',
  asiancup: 'afc.asian.cup', afc: 'afc.asian.cup', 'afc.asian.cup': 'afc.asian.cup',
};
const resolve = (raw, allowed) => {
  const key = String(raw || '').toLowerCase().replace(/[\s_-]+/g, '');
  const slug = ALIASES[key] || ALIASES[String(raw || '').toLowerCase().trim()];
  return slug && allowed.includes(slug) ? slug : null;
};

export async function hashChat(chatId) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(chatId)));
  return [...new Uint8Array(buf)].slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('');
}

const BLOCKED = new WeakMap(); // underlying DB -> Map<rateKey, win>
const dbKey = (env) => env.DB?.raw || env.DB;

// One counter per chat for typed commands and one (key "<hash>:b") for data-loading taps. Still only hashes.
// Once blocked in a minute window, returns 'drop' with 0 D1 writes (and 0 reads on a warm isolate).
async function checkRate(env, key, limit, now) {
  const win = Math.floor(now / 60), db = dbKey(env);
  if (db && BLOCKED.get(db)?.get(key) === win) return { status: 'drop', firstInWin: false, prevCount: 0 };
  const cur = await env.DB.prepare('SELECT win, count, warned FROM cmd_rate WHERE chat_hash=?').bind(key).first();
  if (cur && cur.win === win && cur.count > limit && cur.warned) {
    if (db) {
      let m = BLOCKED.get(db);
      if (!m) { m = new Map(); BLOCKED.set(db, m); }
      if (m.size > 500) m.clear();
      m.set(key, win);
    }
    return { status: 'drop', firstInWin: false, prevCount: 0 };
  }
  const prevCount = cur && cur.win !== win ? Math.min(cur.count || 0, limit) : 0;
  const row = await env.DB.prepare(`INSERT INTO cmd_rate (chat_hash, win, count, warned) VALUES (?, ?, 1, 0)
    ON CONFLICT (chat_hash) DO UPDATE SET
      count = CASE WHEN cmd_rate.win = excluded.win THEN cmd_rate.count + 1 ELSE 1 END,
      warned = CASE WHEN cmd_rate.win = excluded.win THEN (CASE WHEN cmd_rate.count >= ? THEN 1 ELSE cmd_rate.warned END) ELSE 0 END,
      win = excluded.win
    RETURNING count, warned`).bind(key, win, limit).first();
  if (!row || row.count <= limit) return { status: 'ok', firstInWin: !row || row.count === 1, prevCount };
  if (db) {
    let m = BLOCKED.get(db);
    if (!m) { m = new Map(); BLOCKED.set(db, m); }
    if (m.size > 500) m.clear();
    m.set(key, win);
  }
  return { status: row.count === limit + 1 ? 'warn' : 'drop', firstInWin: false, prevCount: 0 };
}

// Batched per-minute usage stats: at most 1 cmd_users write/min per user and 1 cmd_stats write/min per bucket.
async function recordUsage(env, hash, now, delta = 1) {
  const day = new Date(now * 1000).toISOString().slice(0, 10);
  const minStart = Math.floor(now / 60) * 60;
  await env.DB.batch([
    env.DB.prepare('INSERT INTO cmd_users (chat_hash, first_at, last_at, count) VALUES (?, ?, ?, ?) ON CONFLICT (chat_hash) DO UPDATE SET last_at=excluded.last_at, count=count+excluded.count WHERE last_at<?')
      .bind(hash, now, now, delta, minStart),
    env.DB.prepare('INSERT INTO cmd_stats (day, count) VALUES (?, ?) ON CONFLICT (day) DO UPDATE SET count=count+excluded.count')
      .bind(day, delta),
  ]);
}
async function recordOwnerUsage(env, hash, now) {
  const minStart = Math.floor(now / 60) * 60;
  const cur = await env.DB.prepare('SELECT last_at FROM cmd_users WHERE chat_hash=?').bind(hash).first();
  if (!cur || cur.last_at < minStart) await recordUsage(env, hash, now, 1);
}

const sendText = (env, chat_id, text, extra = {}) => call(env, 'general', 'sendMessage', { chat_id, text: text.slice(0, 4000), parse_mode: 'HTML', link_preview_options: { is_disabled: true }, ...extra });
const sendRich = (env, chat_id, html, extra = {}) => call(env, 'general', 'sendRichMessage', { chat_id, rich_message: { html }, ...extra });
const editRich = (env, chat_id, message_id, html, extra = {}) => call(env, 'general', 'editMessageText', { chat_id, message_id, rich_message: { html }, ...extra });
// Edits the tapped message in place. "Not modified" already counts as ok in call(). A message that can no longer be
// edited (too old, deleted, or an old plain message) gets a fresh message instead. A 5xx/timeout is left alone:
// the edit may have worked, and a second copy would be worse.
export async function showRich(env, chat_id, message_id, html, reply_markup) {
  if (!message_id) return sendRich(env, chat_id, html, { reply_markup });
  const r = await editRich(env, chat_id, message_id, html, { reply_markup });
  if (!r.ok && !r.retry && !r.unknown) return sendRich(env, chat_id, html, { reply_markup });
  return r;
}

const EAT_DAY = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Dar_es_Salaam', weekday: 'short', day: 'numeric', month: 'short' });
const eatDay = (sec) => EAT_DAY.format(new Date(sec * 1000)).replace(',', '');
const dayStart = (now) => Math.floor((now + 10800) / 86400) * 86400 - 10800; // midnight in Dar es Salaam
const updated = (sec) => `<p><i>Updated ${eatDay(sec)}, ${hhmm(sec)} EAT</i></p>`;

// ---------- buttons ----------
const btn = (text, callback_data) => ({ text, callback_data });
const MENU = btn('🏠 Menu', 'm:menu');
const pairs = (list) => { const rows = []; for (let i = 0; i < list.length; i += 2) rows.push(list.slice(i, i + 2)); return rows; };
// Every screen but the main menu ends with ⬅️ Back + 🏠 Menu.
const nav = (back) => [back ? [btn('⬅️ Back', back), MENU] : [MENU]];
const screen = (html, rows, back = 'm:menu') => ({ html, reply_markup: { inline_keyboard: [...rows, ...nav(back)] } });

// ---------- data (each of these is a "real data load") ----------
class LoadError extends Error {}
const load = async (fn) => { try { return await fn(); } catch (e) { throw new LoadError(e.message); } };

async function getTable(env, slug, now) {
  const cached = await env.DB.prepare('SELECT rows, updated_at FROM tables WHERE league=?').bind(slug).first();
  if (cached && now - cached.updated_at < CACHE_TTL) return { rows: JSON.parse(cached.rows), at: cached.updated_at };
  let rows = [];
  try { rows = parseTable(await fetchTable(slug), slug); } catch (e) { if (!cached) throw e; } // stale beats nothing
  if (rows.length) {
    await env.DB.prepare('INSERT INTO tables (league, rows, updated_at) VALUES (?,?,?) ON CONFLICT (league) DO UPDATE SET rows=excluded.rows, updated_at=excluded.updated_at').bind(slug, JSON.stringify(rows), now).run();
    return { rows, at: now };
  }
  return cached ? { rows: JSON.parse(cached.rows), at: cached.updated_at } : null;
}

async function getLeaders(env, slug, now) {
  const key = `leaders:v2:${slug}`;
  const cached = await env.DB.prepare('SELECT value FROM cmd_cache WHERE key=? AND expires_at>?').bind(key, now).first();
  if (cached) return JSON.parse(cached.value);
  const r = await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/statistics`, { signal: AbortSignal.timeout(10000), headers: { accept: 'application/json' } });
  if (!r.ok) throw new Error(`ESPN HTTP ${r.status}`);
  const j = await r.json();
  const stats = j.stats || [];
  const pick = (name) => (stats.find((s) => s.name === name)?.leaders || []).slice(0, 10).map((p, i) => ({
    rank: i + 1,
    name: p.athlete?.displayName || 'Unknown',
    team: p.athlete?.team?.displayName || p.athlete?.team?.name || p.athlete?.team?.abbreviation || '',
    value: p.value ?? 0,
  }));
  const data = { goals: pick('goalsLeaders'), assists: pick('assistsLeaders'), at: now };
  await env.DB.prepare('INSERT INTO cmd_cache (key, value, expires_at) VALUES (?,?,?) ON CONFLICT (key) DO UPDATE SET value=excluded.value, expires_at=excluded.expires_at').bind(key, JSON.stringify(data), now + CACHE_TTL).run();
  return data;
}

const liveRows = (env, now) => env.DB.prepare("SELECT event_id, league, home, away, home_short, away_short, home_score, away_score, status, clock, updated_at FROM matches WHERE status IN ('live','ht') AND kickoff_utc>? ORDER BY kickoff_utc, event_id").bind(now - 5 * 3600).all().then((r) => r.results);

// matches.clock is only saved when the match row changes, so add the time since then (never past 45/90/105/120).
export function liveMinute(m, now) {
  if (m.status === 'ht') return 'HT';
  const k = /^(\d+)'?(\+\d+'?)?$/.exec(m.clock || '');
  if (!k) return m.clock || 'live';
  if (k[2]) return m.clock; // already in stoppage time
  const base = Number(k[1]), est = base + (m.updated_at && now > m.updated_at ? Math.floor((now - m.updated_at) / 60) : 0);
  const cap = base <= 45 ? 45 : base <= 90 ? 90 : base <= 105 ? 105 : 120;
  return est > cap ? `${cap}'+` : `${est}'`;
}

// ---------- screens ----------
function menuScreen(isOwner, note = '') {
  const rows = [
    [btn('🔴 Live', 'lv:all'), btn('📅 Next', 'nx')],
    [btn('📊 Tables', 'tb:menu'), btn('⚽ Top scorers', 'sc:menu')],
    isOwner ? [btn('ℹ️ Help', 'm:help'), btn('⚙️ Status', 'm:st')] : [btn('ℹ️ Help', 'm:help')],
  ];
  return { html: `${note ? `<p>${note}</p>` : ''}<h3>⚽ Football Live</h3><p>Live scores, fixtures, tables and top scorers. Choose:</p>`, reply_markup: { inline_keyboard: rows } };
}

function helpScreen(env, isOwner) {
  const owner = isOwner ? '<h4>Owner</h4><ul><li>/status: bot status and load</li><li>/pause: stop group messages</li><li>/resume: resume group messages</li></ul>' : '';
  const html = '<h3>ℹ️ Help</h3><ul><li>Tap the buttons to move around</li><li>Every screen has ⬅️ Back and 🏠 Menu</li><li>Goals, cards and line-ups are posted live in the group</li><li>Times are Dar es Salaam (EAT)</li></ul>'
    + '<h4>Shortcuts</h4><ul><li>/menu</li><li>/live</li><li>/next</li><li>/table <code>pl</code></li><li>/topscorers <code>laliga</code></li></ul>' + owner;
  return screen(html, env.GROUP_LINK ? [[{ text: '👥 Open the group', url: env.GROUP_LINK }]] : []);
}

async function liveScreen(env, filter, now) {
  const all = await load(() => liveRows(env, now));
  const comps = ALL_COMPS.filter((l) => all.some((m) => m.league === l));
  const f = comps.includes(filter) ? filter : 'all';
  const shown = f === 'all' ? all : all.filter((m) => m.league === f);
  if (!shown.length) {
    return screen(`<h3>🔴 Live</h3><p>No matches live right now.</p>${updated(now)}`, [[btn('📅 Next', 'nx')]]);
  }
  const blocks = comps.filter((l) => f === 'all' || l === f).map((l) => `<h4>${esc(generalName(l))}</h4><ul>${shown.filter((m) => m.league === l)
    .map((m) => `<li>${esc(teamName(m, 'home'))} <b>${m.home_score}–${m.away_score}</b> ${esc(teamName(m, 'away'))} (${esc(liveMinute(m, now))})</li>`).join('')}</ul>`);
  const ordered = comps.flatMap((l) => shown.filter((m) => m.league === l));
  const matchRows = ordered.slice(0, 30).map((m) => [btn(`${teamName(m, 'home')} ${m.home_score}–${m.away_score} ${teamName(m, 'away')} (${liveMinute(m, now)})`, `lv:m:${m.event_id}:${f}`)]);
  const filters = comps.length > 1 ? pairs([...(f === 'all' ? [] : [btn('🔴 All live', 'lv:all')]), ...comps.filter((l) => l !== f).map((l) => btn(generalName(l), `lv:${l}`))]) : [];
  return screen(`<h3>🔴 Live</h3>${blocks.join('')}<p>Tap a match for details.</p>${updated(now)}`,
    [...matchRows, ...filters, [btn('🔄 Refresh', `lv:${f}`)]]);
}

async function matchScreen(env, id, filter, now) {
  const m = await load(() => env.DB.prepare('SELECT event_id, league, home, away, home_short, away_short, home_score, away_score, status, clock, venue, kickoff_utc, state, updated_at FROM matches WHERE event_id=?').bind(id).first());
  const back = `lv:${filter || 'all'}`;
  if (!m) return screen('<h3>🔴 Match</h3><p>This match could not be found.</p>', [], back);
  let S = {};
  try { S = JSON.parse(m.state || '{}'); } catch { /* keep empty */ }
  const when = { live: `⏱ ${liveMinute(m, now)}`, ht: '⏸ Half-time', ft: '🏁 Full-time', done: '🏁 Full-time', off: '❌ Postponed / cancelled', pre: `🕒 Kick-off ${eatDay(m.kickoff_utc)}, ${hhmm(m.kickoff_utc)} EAT` }[m.status] || esc(m.status);
  const tag = (g) => (g.og ? ' (own goal)' : g.pen ? ' (penalty)' : '');
  const item = (icon, x, extra) => [order(x), `${icon} ${esc(x.d || '')} <b>${esc(teamName(m, x.t))}</b>: ${esc(x.name || 'TBC')}${extra}`];
  const events = [...(S.goals || []).filter((g) => !g.off).map((g) => item('⚽', g, tag(g))), ...(S.reds || []).filter((r) => !r.off).map((r) => item('🟥', r, r.sy ? ' (second yellow)' : ''))].sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  const li = (list) => (list.length ? `<ul>${list.map((x) => `<li>${x}</li>`).join('')}</ul>` : '');
  const html = `<h3>${esc(teamName(m, 'home'))} ${m.home_score}–${m.away_score} ${esc(teamName(m, 'away'))}</h3>`
    + `<p>${when}</p>${li(events)}${li([`🏆 ${esc(compName(m.league))}`, ...(m.venue ? [`🏟️ ${esc(m.venue)}`] : [])])}${updated(now)}`;
  return screen(html, [[btn('🔄 Refresh', `lv:m:${m.event_id}:${filter || 'all'}`)]], back);
}

const TABS = { t: 'Today', m: 'Tomorrow', w: 'Next 7 days' };
const WEEK_KEYS = ALL_COMPS.map((l) => `week:${l}`);
// Kickoffs from now to 7 days ahead: the Worker's own matches (today and tomorrow, always current) plus the
// week cache that GitHub Actions fills hourly (actions/fixtures.mjs). A match the Worker knows is never taken
// from the cache, so a game that is already live or finished never shows up as upcoming.
async function upcoming(env, now) {
  const end = now + 7 * 86400, marks = ALL_COMPS.map(() => '?').join(',');
  const [known, week] = await env.DB.batch([
    env.DB.prepare(`SELECT event_id, league, home, away, home_short, away_short, kickoff_utc, status FROM matches WHERE kickoff_utc>=? AND kickoff_utc<? AND league IN (${marks}) ORDER BY kickoff_utc, event_id LIMIT 600`).bind(now - 6 * 3600, end, ...ALL_COMPS),
    env.DB.prepare(`SELECT key, value FROM cmd_cache WHERE key IN (${marks}) AND expires_at>?`).bind(...WEEK_KEYS, now),
  ]);
  const seen = new Set(known.results.map((m) => String(m.event_id)));
  const rows = known.results.filter((m) => m.status === 'pre' && m.kickoff_utc >= now);
  for (const w of week.results) {
    let list = [];
    try { list = JSON.parse(w.value); } catch { /* a broken row is skipped */ }
    const league = w.key.slice(5);
    for (const [id, ko, home, away] of list) if (!seen.has(String(id)) && ko >= now && ko < end) { seen.add(String(id)); rows.push({ event_id: String(id), league, home, away, kickoff_utc: ko }); }
  }
  return rows.sort((a, b) => a.kickoff_utc - b.kickoff_utc || String(a.event_id).localeCompare(String(b.event_id)));
}

async function nextScreen(env, tab, filter, page, now) {
  const ds = dayStart(now);
  const range = { t: [now, ds + 86400], m: [Math.max(now, ds + 86400), ds + 2 * 86400], w: [now, now + 7 * 86400] };
  const all = await load(() => upcoming(env, now));
  const inTab = (t) => all.filter((m) => m.kickoff_utc >= range[t][0] && m.kickoff_utc < range[t][1]);
  if (!tab) tab = inTab('t').length ? 't' : 'w'; // plain 📅 Next: today, or the week if nothing is left today
  const rows = inTab(tab);
  const comps = ALL_COMPS.filter((l) => rows.some((m) => m.league === l));
  const f = comps.includes(filter) ? filter : 'all';
  const list = f === 'all' ? rows : rows.filter((m) => m.league === f);
  const pages = Math.max(1, Math.ceil(list.length / PAGE)), p = Math.min(Math.max(0, page | 0), pages - 1);
  const part = list.slice(p * PAGE, p * PAGE + PAGE);
  const days = [...new Set(part.map((m) => eatDay(m.kickoff_utc)))];
  const body = part.length
    ? days.map((d) => `<h4>${d}</h4>${part.filter((m) => eatDay(m.kickoff_utc) === d).map((m) => `<p><b>${esc(teamName(m, 'home'))} vs ${esc(teamName(m, 'away'))}</b></p><ul><li>🕒 ${hhmm(m.kickoff_utc)}</li>${f === 'all' ? `<li>${esc(generalName(m.league))}</li>` : ''}</ul>`).join('')}`).join('')
    : `<p>No kickoffs ${tab === 't' ? 'left today' : tab === 'm' ? 'tomorrow' : 'in the next 7 days'}${f === 'all' ? '' : ` in ${esc(compName(f))}`}.</p>`;
  const html = `<h3>📅 Next: ${TABS[tab]}</h3>${f === 'all' ? '' : `<p>${esc(generalName(f))}</p>`}${body}`
    + `${list.length ? `<p><i>${list.length} kickoff${list.length === 1 ? '' : 's'}${pages > 1 ? ` (page ${p + 1} of ${pages})` : ''}</i></p>` : ''}<p><i>Times: Dar es Salaam (EAT)</i></p>`;
  const tabs = Object.entries(TABS).map(([k, label]) => btn(k === tab ? `• ${label}` : label, `nx:${k}:${f}:0`));
  const paging = [...(p > 0 ? [btn('◀️ Previous', `nx:${tab}:${f}:${p - 1}`)] : []), ...(p < pages - 1 ? [btn('▶️ More', `nx:${tab}:${f}:${p + 1}`)] : [])];
  const filters = comps.length > 1 || f !== 'all' ? pairs([...(f === 'all' ? [] : [btn('📅 All competitions', `nx:${tab}:all:0`)]), ...comps.filter((l) => l !== f).map((l) => btn(generalName(l), `nx:${tab}:${l}:0`))]) : [];
  return screen(html, [tabs, ...(paging.length ? [paging] : []), ...filters]);
}

function tableMenuScreen(note = '') {
  return screen(`${note ? `<p>${note}</p>` : ''}<h3>📊 Tables</h3><p>Choose a category:</p>`, [TABLE_CATEGORIES.map((c) => btn(c.label, `tb:cat:${c.id}`))]);
}
function tableCategoryScreen(id) {
  const cat = catById(TABLE_CATEGORIES, id);
  if (!cat) return tableMenuScreen();
  return screen(`<h3>📊 ${esc(cat.label)}</h3><p>Choose a competition:</p>`, pairs(cat.slugs.map((s) => btn(generalName(s), `tb:s:${s}`))), 'tb:menu');
}
async function tableScreen(env, slug, now) {
  const back = `tb:cat:${catOf(TABLE_CATEGORIES, slug)?.id || 'top5'}`;
  const t = await load(() => getTable(env, slug, now));
  if (!t) return screen(`<h3>📊 ${esc(compName(slug))}</h3><p>No table available right now.</p>`, [], back);
  return screen(pinnedTable(slug, t.rows, `${eatDay(t.at)}, ${hhmm(t.at)}`), [], back);
}

function leadersHtml(slug, data) {
  const header = `<h3>⚽ ${esc(compName(slug))} leaders</h3>`;
  if (!data.goals.length && !data.assists.length) {
    return `${header}<p>No scorer stats available yet for this competition.</p>`;
  }
  const tbl = (rows, col) => (rows.length
    ? `<table bordered compact><tr><th align="center">#</th><th>Player</th><th align="center">Team</th><th align="center">${col}</th></tr>${rows.map((r) => `<tr><td align="center">${r.rank}</td><td>${esc(r.name)}</td><td align="center">${esc(r.team)}</td><td align="center"><b>${esc(r.value)}</b></td></tr>`).join('')}</table>`
    : '<p>No data available yet.</p>');
  return `${header}<h4>Top scorers</h4>${tbl(data.goals, 'G')}<details><summary>Top assists</summary>${tbl(data.assists, 'A')}</details><p>Updated ${eatDay(data.at)}, ${hhmm(data.at)} EAT</p>`;
}
function scorerMenuScreen(note = '') {
  return screen(`${note ? `<p>${note}</p>` : ''}<h3>⚽ Top scorers &amp; assists</h3><p>Choose a category:</p>`, pairs(SCORER_CATEGORIES.map((c) => btn(c.label, `sc:cat:${c.id}`))));
}
function scorerCategoryScreen(id) {
  const cat = catById(SCORER_CATEGORIES, id);
  if (!cat) return scorerMenuScreen();
  return screen(`<h3>${esc(cat.label)}</h3><p>Choose a competition:</p>`, pairs(cat.slugs.map((s) => btn(generalName(s), `sc:s:${s}`))), 'sc:menu');
}
async function scorerScreen(env, slug, now) {
  const data = await load(() => getLeaders(env, slug, now));
  return screen(leadersHtml(slug, data), [], `sc:cat:${catOf(SCORER_CATEGORIES, slug)?.id || 'top5'}`);
}

function statusScreen(text) {
  // "• " lines become one list, every other line its own paragraph.
  const html = String(text).split('\n').filter((l) => l.trim()).map((l) => (l.startsWith('• ') ? `<ul><li>${esc(l.slice(2))}</li></ul>` : `<p>${esc(l)}</p>`)).join('').replaceAll('</ul><ul>', '');
  return screen(`<h3>⚙️ Status</h3>${html}`, [[btn('🔄 Refresh', 'm:st')]]);
}

export const errorScreen = (retry) => ({ html: '<h3>⚠️ Couldn\'t load right now</h3><p>The data source did not answer. Please try again in a moment.</p>', reply_markup: { inline_keyboard: [[btn('🔁 Try again', retry), MENU]] } });

// ---------- router ----------
// Old buttons keep working: table:<slug> and scorers:<slug>.
export function normalize(data) {
  const d = String(data || '');
  if (d.startsWith('table:')) return `tb:s:${d.slice(6)}`;
  if (d.startsWith('scorers:')) return `sc:s:${d.slice(8)}`;
  return d;
}
// Screens that read ESPN or D1. Only these count towards the tap limit.
export const loadsData = (d) => d === 'm:st' || d === 'nx' || /^(lv:|nx:|tb:s:|sc:s:)/.test(d);

export async function render(env, data, { isOwner, now, status, note = '' }) {
  const d = normalize(data);
  const [a, b, c, e] = d.split(':');
  if (d === 'm:help') return helpScreen(env, isOwner);
  if (d === 'm:st') return isOwner && status ? statusScreen(await load(status)) : menuScreen(isOwner);
  if (a === 'lv' && b === 'm' && c) return matchScreen(env, c, e, now);
  if (a === 'lv') return liveScreen(env, b || 'all', now);
  if (a === 'nx') return nextScreen(env, TABS[b] ? b : null, c || 'all', Number(e) || 0, now);
  if (d === 'tb:menu') return tableMenuScreen(note);
  if (a === 'tb' && b === 'cat') return tableCategoryScreen(c);
  if (a === 'tb' && b === 's') {
    const slug = d.slice(5);
    return TABLE_COMPS.includes(slug) ? tableScreen(env, slug, now) : tableMenuScreen(`Unknown competition "${esc(slug)}".`);
  }
  if (d === 'sc:menu') return scorerMenuScreen(note);
  if (a === 'sc' && b === 'cat') return scorerCategoryScreen(c);
  if (a === 'sc' && b === 's') {
    const slug = d.slice(5);
    return SCORER_COMPS.includes(slug) ? scorerScreen(env, slug, now) : scorerMenuScreen(`Unknown competition "${esc(slug)}".`);
  }
  return menuScreen(isOwner, note);
}
const safeRender = (env, data, opts) => render(env, data, opts).catch((e) => {
  console.error('screen failed:', normalize(data), e.message);
  return errorScreen(normalize(data));
});

// A button tap. answer(text) answers the callback query (once): with a short notice when the chat is going too fast.
export async function handleCallback(env, chatId, messageId, data, { isOwner, now, status, answer = async () => {} }) {
  const d = normalize(data);
  if (loadsData(d) && (d !== 'm:st' || isOwner)) {
    const hash = await hashChat(chatId);
    if (!isOwner) {
      const rate = await checkRate(env, `${hash}:b`, TAP_LIMIT, now);
      if (rate.status !== 'ok') { await answer(rate.status === 'warn' ? `⏳ Slow down a bit: up to ${TAP_LIMIT} taps per minute.` : ''); return; }
      if (rate.firstInWin) await recordUsage(env, hash, now, 1 + Math.max(0, rate.prevCount - 1));
    } else {
      await recordOwnerUsage(env, hash, now);
    }
  }
  await answer('');
  const view = await safeRender(env, d, { isOwner, now, status });
  await showRich(env, chatId, messageId, view.html, view.reply_markup);
}

export const MEMBER_COMMANDS = [
  { command: 'menu', description: 'Open the main menu' },
  { command: 'live', description: 'All live matches right now' },
  { command: 'next', description: 'Upcoming kickoffs' },
  { command: 'table', description: 'League or UEFA standings table' },
  { command: 'topscorers', description: 'Top 10 scorers and assists' },
  { command: 'help', description: 'How to use the bot' },
];

// A typed command (or any other text) in private chat: always a new message showing the same screen a button would.
export function commandRoute(cmd, arg) {
  if (cmd === '/live') { const s = resolve(arg, ALL_COMPS); return { data: s ? `lv:${s}` : 'lv:all' }; }
  if (cmd === '/next') { const s = resolve(arg, ALL_COMPS); return { data: s ? `nx:w:${s}:0` : 'nx' }; }
  if (cmd === '/table') {
    const s = resolve(arg, TABLE_COMPS);
    return s ? { data: `tb:s:${s}` } : { data: 'tb:menu', note: arg ? `Unknown competition "${esc(arg)}". Choose one:` : '' };
  }
  if (cmd === '/topscorers') {
    const s = resolve(arg, SCORER_COMPS);
    return s ? { data: `sc:s:${s}` } : { data: 'sc:menu', note: arg ? `Unknown competition "${esc(arg)}".` : '' };
  }
  if (!cmd || ['/start', '/help', '/menu'].includes(cmd) || !cmd.startsWith('/')) return { data: 'm:menu' };
  return { data: 'm:menu', note: 'Unknown command. Choose from the menu:' };
}

export async function handleMember(env, chatId, cmd, arg, isOwner, now, status) {
  const { data, note } = commandRoute(cmd, arg);
  if (loadsData(data)) {
    const hash = await hashChat(chatId);
    if (!isOwner) {
      const rate = await checkRate(env, hash, RATE_LIMIT, now);
      if (rate.status === 'drop') return;
      if (rate.status === 'warn') { await sendText(env, chatId, `⏳ Slow down a bit: up to ${RATE_LIMIT} commands per minute.`); return; }
      if (rate.firstInWin) await recordUsage(env, hash, now, 1 + Math.max(0, rate.prevCount - 1));
    } else {
      await recordOwnerUsage(env, hash, now);
    }
  }
  const view = await safeRender(env, data, { isOwner, now, status, note });
  await sendRich(env, chatId, view.html, { reply_markup: view.reply_markup });
}
