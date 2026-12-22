// Owner commands (/pause, /resume, /status) and the one-time first match report.
import { handleCallback, handleMember } from './commands.js';
import { ALL_COMPS, compLabel, compName, fixedBot, LEAGUE_BOTS, LEAGUES, SENDERS } from './competitions.js';
import { LEAGUE_NAMES } from './format.js';
import { PAUSED } from './store.js';
import { call, isDry, tellOwner } from './telegram.js';

const HM = { hour: '2-digit', minute: '2-digit' }, DAY_HM = { weekday: 'short', ...HM };
const eat = (sec, o = HM) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Dar_es_Salaam', ...o }).format(new Date(sec * 1000));
const dayStart = (now) => Math.floor((now + 10800) / 86400) * 86400 - 10800; // midnight in Dar es Salaam
const n = (x) => Number(x || 0).toLocaleString('en-US');
const marks = LEAGUES.map(() => '?').join(','), allMarks = ALL_COMPS.map(() => '?').join(','), senderMarks = SENDERS.map(() => '?').join(',');

// The text of a skipped edit is kept, because it may still be needed when the pause ends.
const skipQueue = (env) => env.DB.prepare(`UPDATE posted_events SET status='skipped' WHERE league IN (${senderMarks}) AND status='queued'`).bind(...SENDERS);
const setPaused = (env, v) => env.DB.prepare("INSERT INTO settings (key, value) VALUES ('paused', ?) ON CONFLICT (key) DO UPDATE SET value=excluded.value").bind(v);
export const pause = (env) => env.DB.batch([setPaused(env, '1'), skipQueue(env)]);
// Posts from the pause stay skipped. Corrections to messages that were already in the group are sent now
// (of several for one message the sender uses only the last).
const skipped = `league IN (${senderMarks}) AND status='skipped' AND payload IS NOT NULL`;
export const resume = (env, now = Math.floor(Date.now() / 1000)) => env.DB.batch([
  skipQueue(env),
  env.DB.prepare(`UPDATE posted_events SET status='queued', posted_at=? WHERE ${skipped} AND kind LIKE '%\\_edit' ESCAPE '\\'
    AND EXISTS (SELECT 1 FROM posted_events t WHERE t.event_key=posted_events.target AND (t.telegram_message_id IS NOT NULL OR t.status='merged'))`).bind(now, ...SENDERS),
  env.DB.prepare(`UPDATE posted_events SET payload=NULL WHERE ${skipped}`).bind(...SENDERS),
  setPaused(env, '0'),
]);

const usageLines = (u) => ['D1 today (UTC day, counted by the bot):', `• ${n(u?.r)} of 5,000,000 reads`, `• ${n(u?.w)} of 100,000 writes`];
const errorLines = (rows) => (rows.length ? ['Errors:', ...rows.map((e) => `• ${e.league}: ${e.text.slice(0, 150)} (${e.count}×, last at ${eat(e.last_at)})`)] : ['Errors: none']);

export const restText = (d) => d && (d === 'none' ? 'on a break' : `on a break until ${Number(d.slice(6))} ${new Date(`${d.slice(0, 4)}-${d.slice(4, 6)}-01T12:00Z`).toLocaleString('en-GB', { month: 'short' })}`);
export async function status(env, usage, now) {
  const from = dayStart(now);
  const [paused, games, sent, errors, waiting, rests, users] = await env.DB.batch([
    env.DB.prepare(`SELECT ${PAUSED} AS p`),
    env.DB.prepare(`SELECT league, bot, COALESCE(home_short, home) AS home, COALESCE(away_short, away) AS away, home_score, away_score, status, kickoff_utc FROM matches WHERE league IN (${allMarks}) AND status IN ('pre','live','ht') AND kickoff_utc BETWEEN ? AND ? ORDER BY kickoff_utc`).bind(...ALL_COMPS, now - 5 * 3600, now + 36 * 3600),
    env.DB.prepare('SELECT action, count(*) AS c FROM sent_log WHERE time>=? GROUP BY action').bind(new Date(from * 1000).toISOString()),
    env.DB.prepare('SELECT league, text, count, last_at FROM errors WHERE last_at>=? ORDER BY last_at DESC LIMIT 5').bind(from),
    env.DB.prepare(`SELECT count(*) AS c FROM posted_events WHERE league IN (${senderMarks}) AND status='queued'`).bind(...SENDERS),
    env.DB.prepare("SELECT key, value FROM settings WHERE key IN (" + allMarks + ") AND value<>''").bind(...ALL_COMPS.map((l) => `rest:${l}`)),
    env.DB.prepare('SELECT count(*) AS c FROM cmd_users'),
  ]);
  const on = games.results.filter((m) => m.status !== 'pre');
  const next = games.results.find((m) => m.status === 'pre' && m.kickoff_utc > now);
  const count = Object.fromEntries(sent.results.map((r) => [r.action, r.c]));
  const extraComps = ALL_COMPS.filter((l) => !LEAGUES.includes(l));
  const extraLines = extraComps.flatMap((l) => {
    const live = on.filter((m) => m.league === l);
    const up = games.results.filter((m) => m.league === l && m.status === 'pre');
    const label = compLabel(l) || compName(l);
    return [...(live.length ? [`• ${label}: ${live.length} live`] : []), ...(up.length ? [`• ${label}: ${up.length} upcoming`] : [])];
  });
  const botLoad = LEAGUE_BOTS.map((b) => {
    const c = games.results.filter((m) => (m.bot || fixedBot(m.league)) === b).length;
    return `• ${LEAGUE_NAMES[b]}: ${c}`;
  });
  const nextTag = next && !LEAGUES.includes(next.league) ? [`• ${compLabel(next.league) || compName(next.league)}`] : [];
  return [
    isDry(env) ? '🧪 DRY RUN: nothing is sent to the group' : paused.results[0].p ? '⏸ PAUSED: nothing is sent to the group' : '✅ LIVE',
    ...(isDry(env) && paused.results[0].p ? ['⏸ Also paused'] : []),
    '', 'Live matches:',
    ...LEAGUES.flatMap((l) => {
      const games = on.filter((m) => m.league === l).map((m) => `${m.home} ${m.home_score}–${m.away_score} ${m.away}${m.status === 'ht' ? ' (HT)' : ''}`);
      return (games.length ? games : [restText(rests.results.find((r) => r.key === `rest:${l}`)?.value) || 'none']).map((x) => `• ${LEAGUE_NAMES[l]}: ${x}`);
    }),
    ...(extraLines.length ? ['Cups / UEFA / Internationals:', ...extraLines] : [`Cups / UEFA / Internationals: none in next 36h (${extraComps.length} tracked)`]),
    ...(next ? [`Next kickoff: ${next.home} v ${next.away}`, `• 🕒 ${eat(next.kickoff_utc, DAY_HM)}`, ...nextTag] : ['No kickoff in the next 36 hours']),
    'Bot load (matches in 36h):', ...botLoad,
    `Private chat users: ${n(users.results[0]?.c)}`,
    '', 'Sent today:', `• ${n((count.post || 0) + (count.reply || 0))} messages`, `• ${n(count.edit)} edits`, `Waiting: ${waiting.results[0].c}`,
    '', ...(usage?.every ? [`Checking scores every ${usage.every} seconds${usage.every < 60 ? ' (a match is live)' : ''}`] : []), 'Last ESPN fetch:',
    ...LEAGUES.map((l) => `• ${LEAGUE_NAMES[l]}: ${usage?.espn?.[l] ? eat(usage.espn[l], DAY_HM) : 'none yet'}`),
    '', ...usageLines(usage), '', ...errorLines(errors.results),
  ].join('\n');
}

export async function firstReport(env, eventId, usage, now) {
  if (isDry(env)) return;
  const won = await env.DB.prepare("DELETE FROM settings WHERE key='report:first' AND value=? RETURNING key").bind(eventId).all();
  if (!won.results.length) return;
  const [match, kinds, bad, errors] = await env.DB.batch([
    env.DB.prepare('SELECT status, home_score, away_score, COALESCE(home_short, home) AS home, COALESCE(away_short, away) AS away FROM matches WHERE event_id=?').bind(eventId),
    env.DB.prepare("SELECT kind, count(*) AS c FROM posted_events WHERE event_id=? AND status='sent' GROUP BY kind ORDER BY min(id)").bind(eventId),
    env.DB.prepare("SELECT status, count(*) AS c FROM posted_events WHERE event_id=? AND status NOT IN ('sent','merged') GROUP BY status").bind(eventId),
    env.DB.prepare('SELECT league, text, count, last_at FROM errors WHERE last_at>=? ORDER BY last_at DESC LIMIT 8').bind(now - 4 * 3600),
  ]);
  const m = match.results[0];
  const stopped = errors.results.filter((e) => /CPU/i.test(e.text)).reduce((a, e) => a + e.count, 0);
  const r = await tellOwner(env, [
    '📋 First match report', m.status === 'off' ? `${m.home} v ${m.away} was not played.` : `${m.home} ${m.home_score}–${m.away_score} ${m.away}`,
    '', `Sent: ${kinds.results.reduce((a, k) => a + k.c, 0)} (both topics, edits included)`, ...kinds.results.map((k) => `• ${k.kind.replace('_', ' ')}: ${k.c}`),
    ...(bad.results.length ? ['Not sent:', ...bad.results.map((b) => `• ${b.status}: ${b.c}`)] : ['Not sent: none']),
    '', ...errorLines(errors.results),
    '', `CPU: ${stopped ? `${stopped} run(s) stopped at the limit` : 'no run was stopped at the limit'}`, 'The exact maximum can only be read from outside the Worker.',
    ...usageLines(usage),
  ].join('\n'));
  if (!r.ok && r.retry) await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('report:first', ?) ON CONFLICT (key) DO NOTHING").bind(eventId).run();
}

// Compares without stopping early, so response time gives nothing away.
const same = (a, b) => {
  const x = new TextEncoder().encode(a || ''), y = new TextEncoder().encode(b || '');
  let d = x.length ^ y.length;
  for (let i = 0; i < y.length; i++) d |= (x[i] ?? 0) ^ y[i];
  return d === 0 && y.length > 0;
};
// Telegram calls this address for every message the General bot sees.
// Owner commands are strictly owner-only (silently ignored for everyone else). Member commands work in private chats only.
const OWNER_CMDS = new Set(['/pause', '/resume', '/status']);
export async function webhook(req, env, getUsage, now) {
  const no = () => new Response('Not found', { status: 404 });
  if (req.method !== 'POST' || new URL(req.url).pathname !== '/telegram') return no();
  if (!same(req.headers.get('x-telegram-bot-api-secret-token'), env.TG_WEBHOOK_SECRET)) return no();
  const ok = () => new Response('ok'); // always 200 after the secret check, otherwise Telegram keeps repeating the update
  const body = await req.json().catch(() => null);
  const owner = String(env.TG_OWNER_CHAT_ID);

  const cb = body?.callback_query;
  if (cb) {
    if (cb.from?.is_bot || cb.message?.chat?.type !== 'private') return ok();
    const chatId = cb.message.chat.id, messageId = cb.message.message_id ?? null;
    const isOwner = String(chatId) === owner && String(cb.from.id) === owner;
    let answered = false;
    const answer = async (text) => {
      if (answered) return;
      answered = true;
      await call(env, 'general', 'answerCallbackQuery', { callback_query_id: cb.id, ...(text ? { text } : {}) }).catch(() => {});
    };
    const statusFn = async () => status(env, await getUsage(), now);
    try { await handleCallback(env, chatId, messageId, cb.data, { isOwner, now, status: statusFn, answer }); } catch (e) { console.error('callback failed:', e.message); }
    await answer(''); // the spinner always stops, even after an error
    return ok();
  }

  const msg = body?.message;
  if (!msg || msg.chat?.type !== 'private' || msg.from?.is_bot) return ok();
  const chatId = msg.chat.id, isOwner = String(chatId) === owner && String(msg.from?.id) === owner;
  const raw = (msg.text || '').trim();
  // Any non-command text opens the main menu; stickers, photos and other non-text updates are ignored.
  if (!raw) return ok();
  const parts = raw.split(/\s+/), cmd = raw.startsWith('/') ? parts[0].split('@')[0].toLowerCase() : '', arg = raw.startsWith('/') ? parts.slice(1).join(' ') : '';

  if (OWNER_CMDS.has(cmd)) {
    if (!isOwner) return ok(); // silently ignore owner commands from non-owners
    const tell = async (text) => { const r = await tellOwner(env, text); console.log(`${cmd} reply ${r.ok ? 'delivered' : r.error}: ${text}`); };
    try {
      if (cmd === '/pause') {
        await pause(env);
        await tell('⏸ Paused\nNothing more goes to the group.\nI keep following the matches.\nWhat happens in between will be skipped.\nSend /resume to start again.');
      } else if (cmd === '/resume') {
        await resume(env, now);
        for (const l of SENDERS) await env.SENDER?.get(env.SENDER.idFromName(l)).kick(l);
        await tell(isDry(env) ? '▶️ Resumed, but the bot is still in dry run.' : '▶️ Resumed\nNew events will be posted from now on.\nCorrections to earlier messages are sent now.');
      } else if (cmd === '/status') await tell(await status(env, await getUsage(), now));
    } catch (e) {
      console.error('command failed:', e.message);
      await tell(`⚠️ ${cmd} may not have worked: ${e.message}. Please try again.`);
    }
    return ok();
  }

  try { await handleMember(env, chatId, cmd, arg, isOwner, now, async () => status(env, await getUsage(), now)); } catch (e) { console.error('member cmd failed:', e.message); }
  return ok();
}

// Read-only feed of finished matches for another project: GET /results?since=YYYY-MM-DD[&after=cursor]
// with the header X-Results-Token. 100 matches per answer; "next" holds the cursor for the rest.
const PAGE = 100;
export async function resultsFeed(req, env) {
  const no = (status, error) => Response.json({ error }, { status });
  const q = new URL(req.url).searchParams, since = q.get('since') || '', after = q.get('after') || '';
  if (!same(req.headers.get('x-results-token'), env.RESULTS_TOKEN)) return no(401, 'missing or wrong X-Results-Token');
  if (req.method !== 'GET') return no(405, 'only GET');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(since) || Number.isNaN(Date.parse(since))) return no(400, 'since must be YYYY-MM-DD');
  const all = q.get('all') === '1';
  const [date, id] = after ? after.split('|') : [since, ''];
  const list = all ? ALL_COMPS : LEAGUES, ph = all ? allMarks : marks;
  const r = await env.DB.prepare(`SELECT * FROM results WHERE league IN (${ph}) AND date>=? AND (date>? OR event_id>?) ORDER BY date, event_id LIMIT ${PAGE + 1}`).bind(...list, date, date, id || '').all();
  const rows = r.results.slice(0, PAGE), last = rows.at(-1);
  // stats and goals are stored as JSON already, so they are passed on as they are.
  const one = ({ stats, goals, updated_at, ...x }) => `${JSON.stringify({ ...x, competition: compName(x.league), updated_at: new Date(updated_at * 1000).toISOString() }).slice(0, -1)},"stats":${stats || 'null'},"goals":${goals || '[]'}}`;
  const next = r.results.length > PAGE ? `${last.date}|${last.event_id}` : null;
  return new Response(`{"count":${rows.length},"next":${JSON.stringify(next)},"results":[${rows.map(one).join(',')}]}`, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
}
