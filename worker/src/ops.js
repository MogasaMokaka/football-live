// Running the bot itself: starting the daily posts on GitHub, and the private morning health report.
import { restText } from './control.js';
import { fixedBot, LEAGUES } from './competitions.js';
import { LEAGUE_NAMES, kickoffDay } from './format.js';
import { meter, safeTellOwner } from './store.js';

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
    const extra = [`${n(s?.edits)} edits`, ...(mc ? [`${mc} match${mc === 1 ? '' : 'es'}`] : []), ...(br ? [br] : [])];
    return `• ${LEAGUE_NAMES[l] || 'General'}: ${n((s?.posts || 0) + (d?.posts || 0))} new (${extra.join(', ')})`;
  });
  // Delay: from the time ESPN gives the goal or red card to our message. Impossible values are ESPN's own mistakes.
  const at = new Map(posts.results.map((p) => [p.key, p.at])), delays = [];
  for (const g of games.results) {
    for (const x of JSON.parse(g.goals || '[]')) if (x.w) delays.push([at.get(`${g.event_id}:goal:${x.n}`) - x.w, `${g.home} v ${g.away}, ${x.d}`]);
    for (const x of JSON.parse(g.reds || '[]')) if (x.w) delays.push([at.get(`${g.event_id}:red:${x.k}`) - x.w, `${g.home} v ${g.away}, ${x.d}`]);
  }
  const good = delays.filter(([s]) => s >= 0 && s < 1800).sort((a, b) => b[0] - a[0]);
  const delay = good.length ? [`• Average: ${span(good.reduce((a, [s]) => a + s, 0) / good.length)} (${good.length} measured)`, `• Slowest: ${span(good[0][0])} (${good[0][1]})`] : ['• nothing to measure'];
  let runs = ['• not available without GH_DISPATCH_TOKEN'], expiry = [];
  if (env.GH_DISPATCH_TOKEN) {
    const count = async (status) => { const r = await github(env, `/runs?per_page=1&status=${status}&created=${encodeURIComponent(`${iso(from)}..${iso(to - 1)}`)}`); return { total: r.status === 200 ? JSON.parse(r.text).total_count : null, expires: r.expires }; };
    const [ok, bad] = [await count('success'), await count('failure')];
    runs = ok.total === null || bad.total === null ? ['• GitHub could not be read'] : [`• OK: ${n(ok.total)}`, `• Failed: ${n(bad.total)}`];
    const days = ok.expires ? Math.floor((Date.parse(ok.expires.replace(' UTC', 'Z').replace(' ', 'T')) / 1000 - now) / 86400) : 999;
    if (days <= 14) expiry = [`🔑 The GitHub token expires in ${days} days`, 'Please make a new one.'];
  }
  const codeItems = newCodes.results.map((r) => { try { const v = JSON.parse(r.value); return `• ${v.name}: ${v.code} (${v.league})`; } catch { return null; } }).filter(Boolean);
  const codeBlock = codeItems.length ? ['', `🆕 New auto team codes (${codeItems.length}):`, ...codeItems.slice(0, 20), ...(codeItems.length > 20 ? [`• and ${codeItems.length - 20} more`] : [])] : [];
  const u = usage || {}, peak = (k) => (u.peak?.[k] ? [`• Busiest hour: ${hour(u.peak[k].h)} (${n(u.peak[k].c)})`] : []);
  const r = await safeTellOwner(env, 'health', [
    '🩺 Health report', kickoffDay(from + 43200), '(03:00 to 03:00, Dar es Salaam)', '',
    'Messages:', ...lines, '',
    ...(errors.results.length ? ['⚠️ Errors:', ...errors.results.map((e) => `• ${e.league}: ${e.text.slice(0, 140)} (${e.count}×)`)] : ['✅ Errors: none']),
    usage ? `${u.cpu ? '⚠️' : '✅'} CPU limit: ${u.cpu ? `${u.cpu} run(s) stopped` : 'no run stopped'}` : 'CPU limit: no data for this day',
    ...(u.cut ? [`⚠️ Sending: ${u.cut} run(s) cut off for an unknown reason`] : []),
    '', ...(usage ? [`D1 reads: ${n(u.r)} (${share(u.r, 5e6)} of the free limit)`, ...peak('r'), `D1 writes: ${n(u.w)} (${share(u.w, 1e5)} of the free limit)`, ...peak('w')] : ['D1: no data for this day']),
    '', 'Delay of goals and red cards:', ...delay,
    '', 'GitHub runs:', ...runs, ...expiry, ...codeBlock,
  ].join('\n'), now);
  if ((r.ok || r.unknown) && newCodes.results.length) {
    try { await env.DB.prepare("DELETE FROM settings WHERE key LIKE 'newcode:%'").run(); } catch (e) { console.error('newcode cleanup failed:', e.message); }
  }
  try { await pruneOldRows(env, now); } catch (e) { console.error('retention prune failed:', e.message); }
  return { ok: r.ok || !!r.unknown, error: r.error, usage: env.usage };
}

// Deletes stale audit/delivery logs without ever touching results, pinned tables, or in-flight/unknown rows.
export async function pruneOldRows(env, now = Math.floor(Date.now() / 1000)) {
  const cut30 = now - 30 * 86400, cut90 = now - 90 * 86400;
  const iso90 = new Date(cut90 * 1000).toISOString();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM espn_log WHERE at < ?').bind(cut30),
    env.DB.prepare('DELETE FROM sent_log WHERE time < ?').bind(iso90),
    env.DB.prepare("DELETE FROM posted_events WHERE posted_at < ? AND event_key NOT LIKE 'table:%' AND status IN ('sent','merged','skipped','dropped','failed','dry')").bind(cut90),
  ]);
}

// Weekly private summary: sent Monday ~07:45 EAT covering the previous 7 full UTC days.
export async function buildWeeklyText(env, now) {
  const to = Math.floor(now / 86400) * 86400, from = to - 7 * 86400, iso = (t) => new Date(t * 1000).toISOString();
  const fromDay = iso(from).slice(0, 10), toDay = iso(to).slice(0, 10);
  const [sent, daily, sends, errors, games, posts, usageRows, usersAll, usersWeek, cmdWeek, polls] = await env.DB.batch([
    env.DB.prepare("SELECT league, sum(action IN ('post','reply')) AS posts, sum(action='edit') AS edits FROM sent_log WHERE time>=? AND time<? GROUP BY league").bind(iso(from), iso(to)),
    env.DB.prepare("SELECT bot AS league, count(*) AS posts FROM daily_posts WHERE posted_at>=? AND posted_at<? AND message_id IS NOT NULL AND post_key NOT LIKE 'preview:%' GROUP BY bot").bind(from, to),
    env.DB.prepare("SELECT sum(late=1 AND status='sent') AS rec, sum(status='failed') AS fail, sum(status='unknown') AS unk FROM posted_events WHERE posted_at>=? AND posted_at<?").bind(from, to),
    env.DB.prepare("SELECT league, text, count FROM errors WHERE key NOT LIKE 'log:%' AND last_at>=? AND first_at<? ORDER BY last_at DESC LIMIT 8").bind(from, to),
    env.DB.prepare("SELECT event_id, league, bot, COALESCE(home_short, home) AS home, COALESCE(away_short, away) AS away, json_extract(state, '$.goals') AS goals FROM matches WHERE kickoff_utc>=? AND kickoff_utc<?").bind(from, to),
    env.DB.prepare("SELECT p.event_key AS key, p.sent_at AS at FROM matches m JOIN posted_events p ON p.event_id=m.event_id WHERE m.kickoff_utc>=? AND m.kickoff_utc<? AND p.kind='goal' AND (p.telegram_chat_thread='main' OR p.telegram_chat_thread LIKE '%:main') AND p.status='sent'").bind(from, to),
    env.DB.prepare('SELECT day, reads, writes, cpu, cut, peak_r, peak_w FROM daily_usage WHERE day>=? AND day<? ORDER BY day').bind(fromDay, toDay),
    env.DB.prepare('SELECT count(*) AS c FROM cmd_users'),
    env.DB.prepare('SELECT count(*) AS c FROM cmd_users WHERE last_at>=?').bind(from),
    env.DB.prepare('SELECT sum(count) AS c FROM cmd_stats WHERE day>=? AND day<?').bind(fromDay, toDay),
    env.DB.prepare("SELECT post_key, text FROM daily_posts WHERE post_key LIKE 'poll:%' AND posted_at>=? AND posted_at<?").bind(from, to),
  ]);

  const botLines = [...LEAGUES, 'general'].map((l) => {
    const s = sent.results.find((x) => x.league === l), d = daily.results.find((x) => x.league === l);
    const mc = l === 'general' ? 0 : games.results.filter((g) => (g.bot || fixedBot(g.league)) === l).length;
    return `• ${LEAGUE_NAMES[l] || 'General'}: ${n((s?.posts || 0) + (d?.posts || 0))} new (${n(s?.edits)} edits${mc ? `, ${mc} match${mc === 1 ? '' : 'es'}` : ''})`;
  });

  const at = new Map(posts.results.map((p) => [p.key, p.at])), delays = [];
  for (const g of games.results) {
    for (const x of JSON.parse(g.goals || '[]')) if (x.w) delays.push([at.get(`${g.event_id}:goal:${x.n}`) - x.w, `${g.home} v ${g.away}, ${x.d}`]);
  }
  const good = delays.filter(([s]) => s >= 0 && s < 1800).sort((a, b) => a[0] - b[0]);
  const avg = good.length ? good.reduce((a, [s]) => a + s, 0) / good.length : null;
  const med = good.length ? good[Math.floor(good.length / 2)][0] : null;
  const slow = good.length ? good.at(-1) : null;
  const delayLines = good.length ? [`• Average: ${span(avg)} (${good.length} measured)`, `• Median: ${span(med)}`, `• Slowest: ${span(slow[0])} (${slow[1]})`] : ['• nothing to measure'];

  const st = sends.results[0] || {};
  const rec = Number(st.rec || 0), fail = Number(st.fail || 0), unk = Number(st.unk || 0);
  const uRows = usageRows.results;
  const maxR = uRows.reduce((a, x) => (x.reads > (a?.reads || 0) ? x : a), null);
  const maxW = uRows.reduce((a, x) => (x.writes > (a?.writes || 0) ? x : a), null);
  const cpu = uRows.reduce((a, x) => a + (x.cpu || 0), 0);
  const cut = uRows.reduce((a, x) => a + (x.cut || 0), 0);

  let ghLines = ['• not available without GH_DISPATCH_TOKEN'], ghFail = 0;
  if (env.GH_DISPATCH_TOKEN) {
    const count = async (status) => { const r = await github(env, `/runs?per_page=1&status=${status}&created=${encodeURIComponent(`${iso(from)}..${iso(to - 1)}`)}`); return r.status === 200 ? JSON.parse(r.text).total_count : null; };
    const [okC, badC] = [await count('success'), await count('failure')];
    ghFail = badC || 0;
    ghLines = okC === null || badC === null ? ['• GitHub could not be read'] : [`• OK: ${n(okC)}`, `• Failed: ${n(badC)}`];
  }

  let pollVotes = 0, pollClosed = 0;
  for (const p of polls.results) {
    try { const m = JSON.parse(p.text || '{}'); if (m.closed) pollClosed++; pollVotes += Number(m.total || 0); } catch { /* ignore */ }
  }
  const pollLines = polls.results.length ? [`• Posted: ${polls.results.length} (${pollClosed} closed)`, `• Votes: ${n(pollVotes)}`] : ['• none'];

  const issues = [];
  if (cpu) issues.push(`${cpu} CPU stop(s)`);
  if (cut) issues.push(`${cut} cut-off send(s)`);
  if (fail) issues.push(`${fail} failed send(s)`);
  if (unk) issues.push(`${unk} unknown send(s)`);
  if (errors.results.length) issues.push(`${errors.results.length} alert type(s)`);
  if (ghFail) issues.push(`${ghFail} failed GitHub run(s)`);
  if (maxW && maxW.writes >= 50000) issues.push(`D1 writes hit ${share(maxW.writes, 1e5)}`);
  const verdict = issues.length ? ['⚠️ Check:', ...issues.map((x) => `• ${x}`)] : ['✅ All healthy'];

  return [
    '📊 Weekly summary', `${kickoffDay(from + 43200)} – ${kickoffDay(to - 43200)}`,
    ...verdict, '',
    'Messages and match load:', ...botLines, '',
    'Goal delay:', ...delayLines, '',
    'Delivery:', `• Recovered late: ${n(rec)}`, `• Failed: ${n(fail)}`, `• Unknown: ${n(unk)}`, '',
    ...(errors.results.length ? ['Alerts fired:', ...errors.results.map((e) => `• ${e.league}: ${e.count}×`)] : ['Alerts fired: none']), '',
    'CPU limit:', `• Runs stopped: ${cpu}`, `• Sender runs cut off: ${cut}`, '',
    ...(uRows.length ? ['D1 busiest day:', `• Reads: ${n(maxR.reads)} (${share(maxR.reads, 5e6)}, ${maxR.day.slice(5)})`, `• Writes: ${n(maxW.writes)} (${share(maxW.writes, 1e5)}, ${maxW.day.slice(5)})`] : ['D1 busiest day: no daily snapshots yet']), '',
    'GitHub runs:', ...ghLines, '',
    'Private commands:', `• Commands: ${n(cmdWeek.results[0]?.c)}`, `• Active users: ${n(usersWeek.results[0]?.c)} (${n(usersAll.results[0]?.c)} in total)`, '',
    'Polls:', ...pollLines,
  ].join('\n');
}

export async function weeklyReport(rawEnv, now) {
  const env = meter(rawEnv);
  const text = await buildWeeklyText(env, now);
  const r = await safeTellOwner(env, 'weekly', text, now);
  return { ok: r.ok || !!r.unknown, error: r.error, usage: env.usage };
}
