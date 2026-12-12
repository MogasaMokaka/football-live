// Owner commands (/pause, /resume, /status) and the one-time first match report.
import { LEAGUES } from './core.js';
import { LEAGUE_NAMES } from './format.js';
import { PAUSED } from './store.js';
import { isDry, tellOwner } from './telegram.js';

const HM = { hour: '2-digit', minute: '2-digit' }, DAY_HM = { weekday: 'short', ...HM };
const eat = (sec, o = HM) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Dar_es_Salaam', ...o }).format(new Date(sec * 1000));
const dayStart = (now) => Math.floor((now + 10800) / 86400) * 86400 - 10800; // midnight in Dar es Salaam
const n = (x) => Number(x || 0).toLocaleString('en-US');
const marks = LEAGUES.map(() => '?').join(',');

const skipQueue = (env) => env.DB.prepare(`UPDATE posted_events SET status='skipped', payload=NULL WHERE league IN (${marks}) AND status='queued'`).bind(...LEAGUES);
const setPaused = (env, v) => env.DB.prepare("INSERT INTO settings (key, value) VALUES ('paused', ?) ON CONFLICT (key) DO UPDATE SET value=excluded.value").bind(v);
export const pause = (env) => env.DB.batch([setPaused(env, '1'), skipQueue(env)]);
// Anything still waiting is skipped before the switch is released, so nothing old comes out.
export const resume = (env) => env.DB.batch([skipQueue(env), setPaused(env, '0')]);

const usageLine = (u) => `D1 today (UTC day, counted by the bot): ${n(u?.r)} of 5,000,000 reads, ${n(u?.w)} of 100,000 writes`;
const errorLines = (rows) => (rows.length ? ['Errors:', ...rows.map((e) => `• ${eat(e.last_at)} ${e.league} ×${e.count}: ${e.text.slice(0, 150)}`)] : ['Errors: none']);

export async function status(env, usage, now) {
  const from = dayStart(now);
  const [paused, games, sent, errors, waiting] = await env.DB.batch([
    env.DB.prepare(`SELECT ${PAUSED} AS p`),
    env.DB.prepare(`SELECT league, COALESCE(home_short, home) AS home, COALESCE(away_short, away) AS away, home_score, away_score, status, kickoff_utc FROM matches WHERE league IN (${marks}) AND status IN ('pre','live','ht') AND kickoff_utc BETWEEN ? AND ? ORDER BY kickoff_utc`).bind(...LEAGUES, now - 5 * 3600, now + 36 * 3600),
    env.DB.prepare('SELECT action, count(*) AS c FROM sent_log WHERE time>=? GROUP BY action').bind(new Date(from * 1000).toISOString()),
    env.DB.prepare('SELECT league, text, count, last_at FROM errors WHERE last_at>=? ORDER BY last_at DESC LIMIT 5').bind(from),
    env.DB.prepare(`SELECT count(*) AS c FROM posted_events WHERE league IN (${marks}) AND status='queued'`).bind(...LEAGUES),
  ]);
  const on = games.results.filter((m) => m.status !== 'pre');
  const next = games.results.find((m) => m.status === 'pre' && m.kickoff_utc > now);
  const count = Object.fromEntries(sent.results.map((r) => [r.action, r.c]));
  return [
    isDry(env) ? '🧪 DRY RUN: nothing is sent to the group' : paused.results[0].p ? '⏸ PAUSED: nothing is sent to the group' : '✅ LIVE',
    ...(isDry(env) && paused.results[0].p ? ['⏸ Also paused'] : []),
    '', 'Live matches:',
    ...LEAGUES.map((l) => `• ${LEAGUE_NAMES[l]}: ${on.filter((m) => m.league === l).map((m) => `${m.home} ${m.home_score}–${m.away_score} ${m.away}${m.status === 'ht' ? ' (HT)' : ''}`).join('; ') || 'none'}`),
    next ? `Next kickoff: ${next.home} v ${next.away}, ${eat(next.kickoff_utc, DAY_HM)}` : 'No kickoff in the next 36 hours',
    '', `Sent today: ${n((count.post || 0) + (count.reply || 0))} messages and ${n(count.edit)} edits. Waiting: ${waiting.results[0].c}`,
    '', 'Last ESPN fetch:',
    ...LEAGUES.map((l) => `• ${LEAGUE_NAMES[l]}: ${usage?.espn?.[l] ? eat(usage.espn[l], DAY_HM) : 'none yet'}`),
    '', usageLine(usage), '', ...errorLines(errors.results),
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
    bad.results.length ? `Not sent: ${bad.results.map((b) => `${b.c} ${b.status}`).join(', ')}` : 'Not sent: none',
    '', ...errorLines(errors.results),
    '', `CPU: ${stopped ? `${stopped} run(s) stopped at the limit` : 'no run was stopped at the limit'}. The exact maximum can only be read from outside the Worker.`,
    usageLine(usage),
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
// Telegram calls this address for every message the General bot sees. Only the owner's private chat is ever answered.
export async function webhook(req, env, getUsage, now) {
  const no = () => new Response('Not found', { status: 404 });
  if (req.method !== 'POST' || new URL(req.url).pathname !== '/telegram') return no();
  if (!same(req.headers.get('x-telegram-bot-api-secret-token'), env.TG_WEBHOOK_SECRET)) return no();
  const ok = () => new Response('ok'); // always 200 after the secret check, otherwise Telegram keeps repeating the update
  const msg = (await req.json().catch(() => null))?.message;
  const owner = String(env.TG_OWNER_CHAT_ID);
  if (!msg || msg.chat?.type !== 'private' || String(msg.chat.id) !== owner || String(msg.from?.id) !== owner) return ok();
  const tell = async (text) => { const r = await tellOwner(env, text); console.log(`${cmd} reply ${r.ok ? 'delivered' : r.error}: ${text}`); };
  const cmd = (msg.text || '').trim().split(/[\s@]/)[0].toLowerCase();
  try {
    if (cmd === '/pause') {
      await pause(env);
      await tell('⏸ Paused. Nothing more goes to the group. I keep following the matches.\nSend /resume to start again. What happens in between will be skipped.');
    } else if (cmd === '/resume') {
      await resume(env);
      await tell(isDry(env) ? '▶️ Resumed, but the bot is still in dry run.' : '▶️ Resumed. New events will be posted from now on.');
    } else if (cmd === '/status') await tell(await status(env, await getUsage(), now));
    else if (cmd.startsWith('/')) await tell('Commands:\n/status: what the bot is doing\n/pause: stop all group messages now\n/resume: start again');
  } catch (e) {
    console.error('command failed:', e.message);
    await tell(`⚠️ ${cmd} may not have worked: ${e.message}. Please try again.`);
  }
  return ok();
}
