// Public member commands in private chat with the General bot.
// Stores zero personal data (only a truncated SHA-256 hash of chat.id for rate limits & user counts).
import { ALL_COMPS, compName, generalName, TABLE_COMPS } from './competitions.js';
import { fetchTable } from './espn.js';
import { esc, hhmm, kickoffDay, LEAGUE_NAMES, teamName } from './format.js';
import { parseTable, pinnedTable } from './table.js';
import { call } from './telegram.js';

const CACHE_TTL = 600; // 10 minutes
const RATE_LIMIT = 10; // commands per minute per chat

export const SCORER_CATEGORIES = [
  { id: 'top5', label: '⚽ Top 5 Leagues', slugs: ['eng.1', 'esp.1', 'ita.1', 'ger.1', 'fra.1'] },
  { id: 'uefa', label: '🇪🇺 UEFA', slugs: ['uefa.champions', 'uefa.europa', 'uefa.europa.conf'] },
  { id: 'cups', label: '🏆 Domestic Cups', slugs: ['eng.fa', 'eng.league_cup', 'esp.copa_del_rey', 'ita.coppa_italia', 'ger.dfb_pokal', 'fra.coupe_de_france'] },
  { id: 'intl', label: '🌍 Internationals', slugs: ['uefa.nations', 'uefa.euroq', 'concacaf.nations.league', 'caf.nations_qual', 'afc.asian.cup'] },
];
export const SCORER_COMPS = SCORER_CATEGORIES.flatMap((c) => c.slugs);
const categoryOfSlug = (slug) => SCORER_CATEGORIES.find((c) => c.slugs.includes(slug)) || null;
const categoryOfId = (id) => SCORER_CATEGORIES.find((c) => c.id === id) || null;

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

async function checkRate(env, hash, now) {
  const win = Math.floor(now / 60);
  const row = await env.DB.prepare(`INSERT INTO cmd_rate (chat_hash, win, count, warned) VALUES (?, ?, 1, 0)
    ON CONFLICT (chat_hash) DO UPDATE SET
      count = CASE WHEN cmd_rate.win = excluded.win THEN cmd_rate.count + 1 ELSE 1 END,
      warned = CASE WHEN cmd_rate.win = excluded.win THEN cmd_rate.warned ELSE 0 END,
      win = excluded.win
    RETURNING count, warned`).bind(hash, win).first();
  if (!row || row.count <= RATE_LIMIT) return 'ok';
  if (!row.warned) {
    await env.DB.prepare('UPDATE cmd_rate SET warned=1 WHERE chat_hash=?').bind(hash).run();
    return 'warn';
  }
  return 'drop';
}

async function recordUsage(env, hash, now) {
  const day = new Date(now * 1000).toISOString().slice(0, 10);
  await env.DB.batch([
    env.DB.prepare('INSERT INTO cmd_users (chat_hash, first_at, last_at, count) VALUES (?, ?, ?, 1) ON CONFLICT (chat_hash) DO UPDATE SET last_at=excluded.last_at, count=count+1').bind(hash, now, now),
    env.DB.prepare('INSERT INTO cmd_stats (day, count) VALUES (?, 1) ON CONFLICT (day) DO UPDATE SET count=count+1').bind(day),
  ]);
}

const sendText = (env, chat_id, text, extra = {}) => call(env, 'general', 'sendMessage', { chat_id, text: text.slice(0, 4000), parse_mode: 'HTML', link_preview_options: { is_disabled: true }, ...extra });
const sendRich = (env, chat_id, html, extra = {}) => call(env, 'general', 'sendRichMessage', { chat_id, rich_message: { html }, ...extra });
const editRich = (env, chat_id, message_id, html, extra = {}) => call(env, 'general', 'editMessageText', { chat_id, message_id, rich_message: { html }, ...extra });
async function showRich(env, chat_id, message_id, html, reply_markup) {
  if (!message_id) return sendRich(env, chat_id, html, { reply_markup });
  const r = await editRich(env, chat_id, message_id, html, { reply_markup });
  // If an older plain message cannot be edited into a rich message, send a fresh rich message instead.
  if (!r.ok && !r.retry && !r.unknown) return sendRich(env, chat_id, html, { reply_markup });
  return r;
}

const EAT_DAY = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Dar_es_Salaam', weekday: 'short', day: 'numeric', month: 'short' });
const eatWhen = (sec) => `${EAT_DAY.format(new Date(sec * 1000)).replace(',', '')}, ${hhmm(sec)}`;

function buttons(slugs, prefix) {
  const rows = [];
  for (let i = 0; i < slugs.length; i += 2) {
    rows.push(slugs.slice(i, i + 2).map((s) => ({ text: generalName(s), callback_data: `${prefix}:${s}` })));
  }
  return { inline_keyboard: rows };
}

async function getTable(env, slug, now) {
  const cached = await env.DB.prepare('SELECT rows, updated_at FROM tables WHERE league=?').bind(slug).first();
  if (cached && now - cached.updated_at < CACHE_TTL) return { rows: JSON.parse(cached.rows), at: cached.updated_at };
  const raw = await fetchTable(slug);
  const rows = parseTable(raw, slug);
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

function leadersHtml(slug, data) {
  const header = `<h3>⚽ ${esc(compName(slug))} leaders</h3>`;
  if (!data.goals.length && !data.assists.length) {
    return `${header}<p>No scorer stats available yet for this competition.</p>`;
  }
  const tbl = (rows, col) => (rows.length
    ? `<table bordered compact><tr><th align="center">#</th><th>Player</th><th align="center">Team</th><th align="center">${col}</th></tr>${rows.map((r) => `<tr><td align="center">${r.rank}</td><td>${esc(r.name)}</td><td align="center">${esc(r.team)}</td><td align="center"><b>${esc(r.value)}</b></td></tr>`).join('')}</table>`
    : '<p>No data available yet.</p>');
  return `${header}<h4>Top scorers</h4>${tbl(data.goals, 'G')}<details><summary>Top assists</summary>${tbl(data.assists, 'A')}</details><p>Updated ${kickoffDay(data.at)}, ${hhmm(data.at)} EAT</p>`;
}

function scorerMenuView(note = '') {
  const rows = [];
  for (let i = 0; i < SCORER_CATEGORIES.length; i += 2) {
    rows.push(SCORER_CATEGORIES.slice(i, i + 2).map((c) => ({ text: c.label, callback_data: `sc:cat:${c.id}` })));
  }
  return {
    html: `${note ? `<p>${note}</p>` : ''}<h3>⚽ Top scorers &amp; assists</h3><p>Choose a category:</p>`,
    reply_markup: { inline_keyboard: rows },
  };
}

function scorerCategoryView(catId) {
  const cat = categoryOfId(catId);
  if (!cat) return scorerMenuView();
  const rows = [];
  for (let i = 0; i < cat.slugs.length; i += 2) {
    rows.push(cat.slugs.slice(i, i + 2).map((s) => ({ text: generalName(s), callback_data: `sc:s:${s}` })));
  }
  rows.push([{ text: '⬅️ Categories', callback_data: 'sc:menu' }]);
  return {
    html: `<h3>${esc(cat.label)}</h3><p>Choose a competition:</p>`,
    reply_markup: { inline_keyboard: rows },
  };
}

function scorerStatsView(slug, data) {
  const cat = categoryOfSlug(slug);
  const nav = cat
    ? [[{ text: '⬅️ Back', callback_data: `sc:cat:${cat.id}` }, { text: '🏠 Menu', callback_data: 'sc:menu' }]]
    : [[{ text: '🏠 Menu', callback_data: 'sc:menu' }]];
  return { html: leadersHtml(slug, data), reply_markup: { inline_keyboard: nav } };
}

export async function handleScorerCallback(env, chatId, messageId, rawData, isOwner, now) {
  const dataStr = String(rawData || '');
  if (!(dataStr === 'sc:menu' || dataStr.startsWith('sc:cat:') || dataStr.startsWith('sc:s:') || dataStr.startsWith('scorers:'))) {
    return false;
  }

  const hash = await hashChat(chatId);
  if (!isOwner) {
    const rate = await checkRate(env, hash, now);
    if (rate === 'drop') return true;
    if (rate === 'warn') { await sendText(env, chatId, '⏳ Slow down a bit — you can send up to 10 commands per minute.'); return true; }
  }
  await recordUsage(env, hash, now);

  let view;
  if (dataStr === 'sc:menu') {
    view = scorerMenuView();
  } else if (dataStr.startsWith('sc:cat:')) {
    view = scorerCategoryView(dataStr.slice('sc:cat:'.length));
  } else {
    const slug = dataStr.startsWith('sc:s:') ? dataStr.slice('sc:s:'.length) : dataStr.slice('scorers:'.length);
    if (!SCORER_COMPS.includes(slug)) {
      view = scorerMenuView(`Unknown competition "${esc(slug)}".`);
    } else {
      const leaders = await getLeaders(env, slug, now);
      view = scorerStatsView(slug, leaders);
    }
  }

  await showRich(env, chatId, messageId, view.html, view.reply_markup);
  return true;
}

export const MEMBER_COMMANDS = [
  { command: 'live', description: 'All live matches right now' },
  { command: 'next', description: 'Next 10 upcoming kickoffs' },
  { command: 'table', description: 'League or UEFA standings table' },
  { command: 'topscorers', description: 'Top 10 scorers and assists' },
  { command: 'help', description: 'Show available commands' },
];

export async function handleMember(env, chatId, cmd, arg, isOwner, now) {
  const hash = await hashChat(chatId);
  if (!isOwner) {
    const rate = await checkRate(env, hash, now);
    if (rate === 'drop') return;
    if (rate === 'warn') { await sendText(env, chatId, '⏳ Slow down a bit — you can send up to 10 commands per minute.'); return; }
  }
  await recordUsage(env, hash, now);

  if (cmd === '/start' || cmd === '/help') {
    const lines = [
      '<b>⚽ Football Live</b>',
      'Ask me for live scores, upcoming fixtures, tables and top scorers:',
      '',
      '/live — all live matches right now',
      '/next — next 10 kickoffs (Dar es Salaam time)',
      '/table [league] — standings (e.g. <code>/table pl</code>, <code>/table ucl</code>)',
      '/topscorers [league] — top 10 scorers &amp; assists (e.g. <code>/topscorers laliga</code>)',
      '/help — show this menu',
    ];
    if (isOwner) lines.push('', '<b>Owner commands:</b>', '/status — bot status &amp; load', '/pause — stop group messages', '/resume — resume group messages');
    await sendText(env, chatId, lines.join('\n'));
    return;
  }

  if (cmd === '/live') {
    const r = await env.DB.prepare("SELECT league, home, away, home_short, away_short, home_score, away_score, status, clock FROM matches WHERE status IN ('live','ht') AND kickoff_utc>? ORDER BY kickoff_utc, event_id").bind(now - 5 * 3600).all();
    if (!r.results.length) { await sendText(env, chatId, 'No matches are live right now. Try /next for upcoming kickoffs.'); return; }
    const blocks = ALL_COMPS.filter((l) => r.results.some((m) => m.league === l)).map((l) => {
      const list = r.results.filter((m) => m.league === l).map((m) => `${esc(teamName(m, 'home'))} <b>${m.home_score}–${m.away_score}</b> ${esc(teamName(m, 'away'))} · ${m.status === 'ht' ? 'HT' : esc(m.clock || 'live')}`);
      return `<b>${esc(generalName(l))}</b>\n${list.join('\n')}`;
    });
    await sendText(env, chatId, `<b>🔴 Live now</b>\n\n${blocks.join('\n\n')}`);
    return;
  }

  if (cmd === '/next') {
    const r = await env.DB.prepare("SELECT league, home, away, home_short, away_short, kickoff_utc FROM matches WHERE status='pre' AND kickoff_utc>? ORDER BY kickoff_utc, event_id LIMIT 10").bind(now).all();
    if (!r.results.length) { await sendText(env, chatId, 'No upcoming matches scheduled right now.'); return; }
    const lines = r.results.map((m) => `• ${eatWhen(m.kickoff_utc)} — <b>${esc(teamName(m, 'home'))} vs ${esc(teamName(m, 'away'))}</b> (${esc(generalName(m.league))})`);
    await sendText(env, chatId, `<b>📅 Next ${r.results.length} kickoffs</b>\n\n${lines.join('\n')}\n\n<i>Times: Dar es Salaam (EAT)</i>`);
    return;
  }

  if (cmd === '/table') {
    const slug = resolve(arg, TABLE_COMPS);
    if (!slug) {
      await sendText(env, chatId, arg ? `Unknown competition "${esc(arg)}". Choose one:` : '📊 Choose a competition:', { reply_markup: buttons(TABLE_COMPS, 'table') });
      return;
    }
    const t = await getTable(env, slug, now);
    if (!t) { await sendText(env, chatId, `No table available for ${esc(compName(slug))} right now.`); return; }
    await sendRich(env, chatId, pinnedTable(slug, t.rows, `${kickoffDay(t.at)}, ${hhmm(t.at)}`));
    return;
  }

  if (cmd === '/topscorers') {
    const slug = resolve(arg, SCORER_COMPS);
    if (!slug) {
      const view = scorerMenuView(arg ? `Unknown competition "${esc(arg)}".` : '');
      await sendRich(env, chatId, view.html, { reply_markup: view.reply_markup });
      return;
    }
    const data = await getLeaders(env, slug, now);
    const view = scorerStatsView(slug, data);
    await sendRich(env, chatId, view.html, { reply_markup: view.reply_markup });
    return;
  }

  await sendText(env, chatId, 'Unknown command. Send /help to see available commands.');
}
