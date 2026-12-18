// Public member commands in private chat with the General bot.
// Stores zero personal data (only a truncated SHA-256 hash of chat.id for rate limits & user counts).
import { ALL_COMPS, compName, generalName, LEAGUES, TABLE_COMPS } from './competitions.js';
import { fetchTable } from './espn.js';
import { esc, hhmm, kickoffDay, LEAGUE_NAMES, teamName } from './format.js';
import { parseTable, pinnedTable } from './table.js';
import { call } from './telegram.js';

const CACHE_TTL = 600; // 10 minutes
const RATE_LIMIT = 10; // commands per minute per chat

const ALIASES = {
  pl: 'eng.1', epl: 'eng.1', premier: 'eng.1', premierleague: 'eng.1', eng: 'eng.1', 'eng.1': 'eng.1',
  laliga: 'esp.1', liga: 'esp.1', spain: 'esp.1', esp: 'esp.1', 'esp.1': 'esp.1',
  seriea: 'ita.1', italy: 'ita.1', ita: 'ita.1', 'ita.1': 'ita.1',
  bundesliga: 'ger.1', buli: 'ger.1', germany: 'ger.1', ger: 'ger.1', 'ger.1': 'ger.1',
  ligue1: 'fra.1', l1: 'fra.1', france: 'fra.1', fra: 'fra.1', 'fra.1': 'fra.1',
  ucl: 'uefa.champions', cl: 'uefa.champions', champions: 'uefa.champions', 'uefa.champions': 'uefa.champions',
  uel: 'uefa.europa', el: 'uefa.europa', europa: 'uefa.europa', 'uefa.europa': 'uefa.europa',
  uecl: 'uefa.europa.conf', ecl: 'uefa.europa.conf', conf: 'uefa.europa.conf', conference: 'uefa.europa.conf', 'uefa.europa.conf': 'uefa.europa.conf',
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
const sendRich = (env, chat_id, html) => call(env, 'general', 'sendRichMessage', { chat_id, rich_message: { html } });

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
  const key = `leaders:${slug}`;
  const cached = await env.DB.prepare('SELECT value FROM cmd_cache WHERE key=? AND expires_at>?').bind(key, now).first();
  if (cached) return JSON.parse(cached.value);
  const r = await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/statistics`, { signal: AbortSignal.timeout(10000), headers: { accept: 'application/json' } });
  if (!r.ok) throw new Error(`ESPN HTTP ${r.status}`);
  const j = await r.json();
  const stats = j.stats || [];
  const pick = (name) => (stats.find((s) => s.name === name)?.leaders || []).slice(0, 10).map((p, i) => ({
    rank: i + 1, name: p.athlete?.displayName || 'Unknown', team: p.athlete?.team?.abbreviation || p.athlete?.team?.shortDisplayName || '', value: p.displayValue ?? p.value ?? 0,
  }));
  const data = { goals: pick('goalsLeaders'), assists: pick('assistsLeaders'), at: now };
  await env.DB.prepare('INSERT INTO cmd_cache (key, value, expires_at) VALUES (?,?,?) ON CONFLICT (key) DO UPDATE SET value=excluded.value, expires_at=excluded.expires_at').bind(key, JSON.stringify(data), now + CACHE_TTL).run();
  return data;
}

function leadersHtml(slug, data) {
  const tbl = (rows, col) => rows.length
    ? `<table bordered compact><tr><th align="center">#</th><th>Player</th><th align="center">Team</th><th align="center">${col}</th></tr>${rows.map((r) => `<tr><td align="center">${r.rank}</td><td>${esc(r.name)}</td><td align="center">${esc(r.team)}</td><td align="center"><b>${esc(r.value)}</b></td></tr>`).join('')}</table>`
    : '<p>No data available yet.</p>';
  return `<h3>⚽ ${esc(compName(slug))} leaders</h3><h4>Top scorers</h4>${tbl(data.goals, 'G')}<details><summary>Top assists</summary>${tbl(data.assists, 'A')}</details><p>Updated ${kickoffDay(data.at)}, ${hhmm(data.at)} EAT</p>`;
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
    const slug = resolve(arg, LEAGUES);
    if (!slug) {
      await sendText(env, chatId, arg ? `Unknown league "${esc(arg)}". Choose one:` : '⚽ Choose a league:', { reply_markup: buttons(LEAGUES, 'scorers') });
      return;
    }
    const data = await getLeaders(env, slug, now);
    await sendRich(env, chatId, leadersHtml(slug, data));
    return;
  }

  await sendText(env, chatId, 'Unknown command. Send /help to see available commands.');
}
