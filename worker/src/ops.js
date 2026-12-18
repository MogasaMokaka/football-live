// Running the bot itself: starting the daily posts on GitHub, and the private morning health report.
import { restText } from './control.js';
import { fixedBot, LEAGUES } from './competitions.js';
import { LEAGUE_NAMES, kickoffDay } from './format.js';
import { meter } from './store.js';
import { tellOwner } from './telegram.js';

const REPO = 'https://api.github.com/repos/MogasaMokaka/football-live/actions/workflows/daily.yml';
async function github(env, path, init = {}) {
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 15000);
  try {
    const r = await fetch(REPO + path, { ...init, signal: stop.signal, headers: { authorization: `Bearer ${env.GH_DISPATCH_TOKEN}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'football-live-worker' } });
    return { status: r.status, text: await r.text(), expires: r.headers.get('github-authentication-token-expiration') };
  } catch { return { status: 0, text: stop.signal.aborted ? 'timeout' : 'network error' }; } finally { clearTimeout(timer); }
}
// Starts the workflow. A second start never posts twice: every post is claimed in daily_posts first.
export async function dispatchDaily(env) {
  const r = await github(env, '/dispatches', { method: 'POST', body: JSON.stringify({ ref: 'main' }) });
  if (r.status >= 200 && r.status < 300) return { ok: true };
  let why = r.text; try { why = JSON.parse(r.text).message || why; } catch { /* not JSON */ }
  // A refused token or a missing workflow does not get better by trying again.
  return { ok: false, final: [401, 404, 422].includes(r.status), error: `GitHub answered ${r.status || 'nothing'}: ${String(why).slice(0, 150)}${r.status === 401 ? ' (GH_DISPATCH_TOKEN has expired or is wrong)' : ''}` };
}

const n = (x) => Number(x || 0).toLocaleString('en-US');
const share = (x, max) => { const p = (100 * (x || 0)) / max; return p > 0 && p < 1 ? 'under 1%' : `${Math.round(p)}%`; };
const span = (s) => (s < 90 ? `${Math.round(s)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`);
const hour = (h) => `${String((h + 3) % 24).padStart(2, '0')}:00`;

// Yesterday in UTC days, which is 03:00 to 03:00 in Dar es Salaam: the same day D1 counts, with all late matches in it.
// usage: the clock's counts for that day, or null.
export async function healthReport(rawEnv, usage, now) {
  const env = meter(rawEnv), to = Math.floor(now / 86400) * 86400, from = to - 86400, iso = (t) => new Date(t * 1000).toISOString();
  const [sent, daily, errors, games, posts, rests, newCodes] = await env.DB.batch([
    env.DB.prepare("SELECT league, sum(action IN ('post','reply')) AS posts, sum(action='edit') AS edits FROM sent_log WHERE time>=? AND time<? GROUP BY league").bind(iso(from), iso(to)),
    env.DB.prepare("SELECT bot AS league, count(*) AS posts FROM daily_posts WHERE posted_at>=? AND posted_at<? AND message_id IS NOT NULL AND post_key NOT LIKE 'preview:%' GROUP BY bot").bind(from, to),
    env.DB.prepare('SELECT league, text, count FROM errors WHERE last_at>=? AND first_at<? ORDER BY last_at DESC LIMIT 6').bind(from, to),
    env.DB.prepare("SELECT event_id, league, bot, COALESCE(home_short, home) AS home, COALESCE(away_short, away) AS away, json_extract(state, '$.goals') AS goals, json_extract(state, '$.reds') AS reds FROM matches WHERE kickoff_utc>=? AND kickoff_utc<?").bind(from, to),
    env.DB.prepare("SELECT p.event_key AS key, p.sent_at AS at FROM matches m JOIN posted_events p ON p.event_id=m.event_id WHERE m.kickoff_utc>=? AND m.kickoff_utc<? AND p.kind IN ('goal','red') AND (p.telegram_chat_thread='main' OR p.telegram_chat_thread LIKE '%:main') AND p.status='sent'").bind(from, to),
    env.DB.prepare("SELECT key, value FROM settings WHERE key LIKE 'rest:%' AND value<>''"),
    env.DB.prepare("SELECT key, value FROM settings WHERE key LIKE 'newcode:%'"),
  ]);
  const restOf = (l) => restText(rests.results.find((r) => r.key === `rest:${l}`)?.value);
  const lines = [...LEAGUES, 'general'].map((l) => {
    const s = sent.results.find((x) => x.league === l), d = daily.results.find((x) => x.league === l), br = restOf(l);
    const mc = l === 'general' ? 0 : games.results.filter((g) => (g.bot || fixedBot(g.league)) === l).length;
    const extra = [...(mc ? [`${mc} match${mc === 1 ? '' : 'es'}`] : []), ...(br ? [br] : [])];
    return `• ${LEAGUE_NAMES[l] || 'General'}: ${n((s?.posts || 0) + (d?.posts || 0))} new, ${n(s?.edits)} edits${extra.length ? ` (${extra.join(', ')})` : ''}`;
  });
  // Delay: from the time ESPN gives the goal or red card to our message. Impossible values are ESPN's own mistakes.
  const at = new Map(posts.results.map((p) => [p.key, p.at])), delays = [];
  for (const g of games.results) {
    for (const x of JSON.parse(g.goals || '[]')) if (x.w) delays.push([at.get(`${g.event_id}:goal:${x.n}`) - x.w, `${g.home} v ${g.away}, ${x.d}`]);
    for (const x of JSON.parse(g.reds || '[]')) if (x.w) delays.push([at.get(`${g.event_id}:red:${x.k}`) - x.w, `${g.home} v ${g.away}, ${x.d}`]);
  }
  const good = delays.filter(([s]) => s >= 0 && s < 1800).sort((a, b) => b[0] - a[0]);
  const delay = good.length ? `average ${span(good.reduce((a, [s]) => a + s, 0) / good.length)} over ${good.length}, slowest ${span(good[0][0])} (${good[0][1]})` : 'nothing to measure';
  let runs = 'not available without GH_DISPATCH_TOKEN', expiry = [];
  if (env.GH_DISPATCH_TOKEN) {
    const count = async (status) => { const r = await github(env, `/runs?per_page=1&status=${status}&created=${encodeURIComponent(`${iso(from)}..${iso(to - 1)}`)}`); return { total: r.status === 200 ? JSON.parse(r.text).total_count : null, expires: r.expires }; };
    const [ok, bad] = [await count('success'), await count('failure')];
    runs = ok.total === null || bad.total === null ? 'GitHub could not be read' : `${n(ok.total)} OK, ${n(bad.total)} failed`;
    const days = ok.expires ? Math.floor((Date.parse(ok.expires.replace(' UTC', 'Z').replace(' ', 'T')) / 1000 - now) / 86400) : 999;
    if (days <= 14) expiry = [`🔑 The GitHub token expires in ${days} days. Please make a new one.`];
  }
  const codeItems = newCodes.results.map((r) => { try { const v = JSON.parse(r.value); return `${v.name} → ${v.code} (${v.league})`; } catch { return null; } }).filter(Boolean);
  const codeBlock = codeItems.length ? ['', `🆕 New auto team codes (${codeItems.length}): ${codeItems.slice(0, 20).join(', ')}${codeItems.length > 20 ? `, +${codeItems.length - 20} more` : ''}`] : [];
  const u = usage || {}, peak = (k) => (u.peak?.[k] ? `, busiest hour ${hour(u.peak[k].h)} with ${n(u.peak[k].c)}` : '');
  const r = await tellOwner(env, [
    `🩺 Health report · ${kickoffDay(from + 43200)}`, '(03:00 to 03:00, Dar es Salaam)', '',
    'Messages:', ...lines, '',
    ...(errors.results.length ? ['⚠️ Errors:', ...errors.results.map((e) => `• ${e.league} ×${e.count}: ${e.text.slice(0, 140)}`)] : ['✅ Errors: none']),
    usage ? `${u.cpu || u.cut ? '⚠️' : '✅'} CPU limit: ${u.cpu ? `${u.cpu} run(s) stopped` : 'no run stopped'}${u.cut ? `, ${u.cut} sending run(s) cut off for an unknown reason` : ''}` : 'CPU limit: no data for this day',
    usage ? `D1 reads: ${n(u.r)} (${share(u.r, 5e6)} of the free limit)${peak('r')}` : 'D1: no data for this day',
    ...(usage ? [`D1 writes: ${n(u.w)} (${share(u.w, 1e5)})${peak('w')}`] : []),
    `Delay of goals and red cards: ${delay}`,
    `GitHub runs: ${runs}`, ...expiry, ...codeBlock,
  ].join('\n'));
  if ((r.ok || r.unknown) && newCodes.results.length) {
    await env.DB.prepare(`DELETE FROM settings WHERE key IN (${newCodes.results.map(() => '?').join(',')})`).bind(...newCodes.results.map((x) => x.key)).run();
  }
  return { ok: r.ok || !!r.unknown, error: r.error, usage: env.usage };
}
