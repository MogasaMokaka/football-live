// Saves matches and fills the sending queue. Rule: write only when something changed.
import { fixedBot, topicGroup } from './competitions.js';
import { hhmm, LATE } from './format.js';
import { isDry, tellOwner } from './telegram.js';

export const load = (row) => ({ ...row, state: { n: 0, goals: [], reds: [], seen: [], ...JSON.parse(row.state || '{}') } });
// The clock ticks every minute, so on its own it does not count as a change.
export const snapshot = (m) => JSON.stringify([m.status, m.kickoff_utc, m.home_score, m.away_score, m.state]);

// Counts the D1 rows each run uses, because a Worker cannot read its own D1 usage.
export function meter(env) {
  const usage = { r: 0, w: 0, general: 0, bots: [] }; // general: messages queued for the General bot; bots: sender queues to wake
  const add = (x) => { usage.r += x.meta?.rows_read || 0; usage.w += x.meta?.rows_written || 0; return x; };
  const wrap = (s) => ({ raw: s, bind: (...a) => wrap(s.bind(...a)), all: async () => add(await s.all()), run: async () => add(await s.run()), first: async () => add(await s.all()).results[0] ?? null });
  return { ...env, usage, DB: { raw: env.DB?.raw || env.DB, prepare: (q) => wrap(env.DB.prepare(q)), batch: async (l) => (await env.DB.batch(l.map((x) => x.raw))).map(add) } };
}

// Lower number = sent first.
export const PRIO = { goal: 0, goal_off: 0, red: 0, red_off: 0, var: 0, pen_kick: 1, pen_start: 1, goal_edit: 1, red_edit: 1, kickoff: 2, halftime: 2, fulltime: 2, et_start: 2, et_ht: 2, notice: 2, lineup: 3, halftime_edit: 4, fulltime_edit: 4, moments: 5,
  moments_edit: 4, big_edit: 1, board: 3, board_edit: 4, table: 4, table_edit: 4, pin: 4 };
const MIRRORED = new Set(['kickoff', 'goal', 'goal_edit', 'goal_off', 'red', 'red_edit', 'red_off', 'halftime', 'halftime_edit', 'fulltime', 'fulltime_edit', 'et_start', 'et_ht', 'pen_start']);
export const isLiveTopic = (t) => t === 'live' || String(t || '').endsWith(':live');
export const mapTopic = (comp, bot, topic) => {
  if (!topic || topic === 'general' || topic.includes(':')) return topic;
  const grp = topicGroup(comp);
  return grp === bot ? topic : `${grp}:${topic}`;
};
// Big events go to both topics. Each copy has its own key and message ID, so edits and replies reach both.
// solo: this copy only (the engine sends the Live copy of a goal or red card itself). mark: the Live copy carries the "late" sign.
export const withMirrors = (ops) => ops.flatMap((o) => (MIRRORED.has(o.kind) && !o.solo
  ? [o, { ...o, text: (o.mark && o.action === 'edit' ? LATE : '') + o.text, topic: o.topic === 'main' ? 'live' : o.topic.replace(/:main$/, ':live'), key: `${o.key}@live`, target: o.target && `${o.target}@live` }] : [o]));

export const PAUSED = "EXISTS (SELECT 1 FROM settings WHERE key='paused' AND value='1')";

// Claims one event key and puts its message in the queue (or marks it skipped while paused).
const queueOne = (env, league, eventId, o, now, prio = o.prio) => env.DB.prepare(
  `INSERT INTO posted_events (event_key, event_id, league, kind, telegram_chat_thread, status, payload, posted_at, prio, target)
   VALUES (?,?,?,?,?, ${isDry(env) ? "'dry'" : `CASE WHEN ${PAUSED} THEN 'skipped' ELSE 'queued' END`}, ?,?,?,?) ON CONFLICT (event_key) DO NOTHING RETURNING event_key`,
).bind(o.key, eventId, league, o.kind, o.topic, isDry(env) ? null : JSON.stringify({ action: o.action, text: o.text, rich: !!o.rich, late: o.late }), now, prio ?? PRIO[o.kind] ?? 9, o.target || null);
// Messages that belong to no single match: the scores board and the pinned tables.
export async function enqueue(env, league, ops, now, extra = []) {
  const res = await env.DB.batch([...extra, ...ops.map((o) => queueOne(env, league, null, o, now))]);
  const won = ops.filter((_, i) => res[extra.length + i].results.length);
  if (isDry(env) && won.length) await logDry(env, league, won, now);
  return won.length;
}

// Claims every event key and saves the match in one transaction. Returns how many messages are now waiting.
export async function commit(env, m, before, baseOps, now) {
  const bot = m.bot || fixedBot(m.league) || m.league;
  const ops = withMirrors(baseOps).map((o) => (o.league ? o : { ...o, topic: mapTopic(m.league, bot, o.topic) })), dry = isDry(env);
  // Key moments waiting when a half ends move up to the same priority, so they go out just before HT or FT.
  const ends = ops.some((o) => o.kind === 'halftime' || o.kind === 'fulltime' || o.kind === 'et_ht');
  // The same before a goal, red card or VAR decision in the Live topic: they get its priority and go first.
  const urgent = ops.some((o) => isLiveTopic(o.topic) && o.action === 'post' && (o.prio ?? PRIO[o.kind]) === 0), up = urgent ? 0 : PRIO.halftime;
  const prio = (o) => (ends && o.kind === 'moments' ? o.prio ?? PRIO.halftime : o.prio);
  const stmts = ops.map((o) => queueOne(env, o.league || bot, m.event_id, o, now, prio(o)));
  for (const x of m.notes || []) stmts.push(noteRow(env, m.league, { event_id: m.event_id, ...x }));
  m.notes = [];
  if (snapshot(m) !== before) {
    stmts.push(env.DB.prepare('UPDATE matches SET status=?, kickoff_utc=?, home_score=?, away_score=?, clock=?, state=?, updated_at=? WHERE event_id=?')
      .bind(m.status, m.kickoff_utc, m.home_score, m.away_score, m.clock, JSON.stringify(m.state), now, m.event_id));
  }
  if ((ends || urgent) && !dry) stmts.push(env.DB.prepare("UPDATE posted_events SET prio=? WHERE event_id=? AND kind='moments' AND status='queued' AND prio>?").bind(up, m.event_id, up));
  if (!stmts.length) return 0;
  const res = await env.DB.batch(stmts);
  const won = ops.filter((_, i) => res[i].results.length);
  if (dry && won.length) await logDry(env, bot, won, now);
  if (dry) return 0;
  const general = won.filter((o) => o.league).length;
  if (env.usage) {
    env.usage.general += general;
    env.usage.bots ??= [];
    for (const o of won) { const b = o.league || bot; if (!env.usage.bots.includes(b)) env.usage.bots.push(b); }
  }
  return won.length - general;
}

// One line in espn_log, kept for audits.
const noteRow = (env, league, x) => env.DB.prepare('INSERT INTO espn_log (at, league, event_id, source, text, minute, player, clock, wall) VALUES (?,?,?,?,?,?,?,?,?)')
  .bind(x.at, league, x.event_id ?? null, x.source, x.text, x.minute ?? null, x.player ?? null, x.clock ?? null, x.wall ?? null);
export async function logFails(env, league, eventId, fails, now) {
  if (!fails.length) return;
  try { await env.DB.batch(fails.map((text) => noteRow(env, league, { at: now, event_id: eventId, source: 'fail', text: text.slice(0, 200) }))); } catch (e) { console.error('not logged:', e.message); }
}

export async function threads(env, league) {
  const t = await env.DB.prepare("SELECT key, value FROM settings WHERE key LIKE 'topic:%'").all();
  const out = {};
  for (const r of t.results) {
    const rest = r.key.slice(6), [grp, kind] = rest.split(':'), id = Number(r.value);
    if (grp === league && kind) out[kind] = id;
    if (rest) out[rest] = id;
  }
  return out;
}
async function logDry(env, league, ops, now) {
  const thread = await threads(env, league), time = new Date(now * 1000).toISOString();
  for (const o of ops) console.log(`[DRY ${league} -> ${o.topic}/${thread[o.topic]}] ${o.action}: ${o.text}`);
  await env.DB.batch(ops.map((o) => env.DB.prepare('INSERT INTO dry_run_log (time, league, thread, action, event_key, target, text) VALUES (?,?,?,?,?,?,?)')
    .bind(time, league, `${o.topic} (${thread[o.topic]})`, o.action, o.key, o.target || null, o.text)));
}

// Records an error without telling anyone.
export async function logError(env, league, text, now) {
  const clean = String(text).slice(0, 500);
  console.error(`[${league}] ${clean}`);
  await env.DB.prepare(`INSERT INTO errors (key, league, text, first_at, last_at, alerted_at) VALUES (?1,?2,?3,?4,?4,?4)
    ON CONFLICT (key) DO UPDATE SET count=count+1, text=?3, last_at=?4`).bind(`log:${league}:${clean.replace(/\d+/g, '#').slice(0, 200)}`, league, clean, now).run();
}
// Records an error and tells the owner privately, at most once per 30 minutes for the same error.
export async function alert(env, league, text, now) {
  const clean = String(text).replace(/\d{6,}:[\w-]{20,}/g, '***').slice(0, 500);
  console.error(`[ALERT ${league}] ${clean}`);
  const key = `${league}:${clean.replace(/\d+/g, '#').slice(0, 200)}`; // numbers differ between repeats of the same error
  const row = await env.DB.prepare(`INSERT INTO errors (key, league, text, first_at, last_at, alerted_at) VALUES (?1,?2,?3,?4,?4,?4)
    ON CONFLICT (key) DO UPDATE SET count=count+1, text=?3, last_at=?4, alerted_count=CASE WHEN ?4-alerted_at>=1800 THEN count+1 ELSE alerted_count END,
      alerted_at=CASE WHEN ?4-alerted_at>=1800 THEN ?4 ELSE alerted_at END RETURNING alerted_count, count`).bind(key, league, clean, now).all();
  const { alerted_count, count } = row.results[0];
  if (alerted_count !== count) return;
  if (isDry(env)) {
    await env.DB.prepare('INSERT INTO dry_run_log (time, league, thread, action, event_key, text) VALUES (?,?,?,?,?,?)').bind(new Date(now * 1000).toISOString(), league, 'owner', 'alert', key, clean).run();
    return;
  }
  await safeTellOwner(env, 'alert', `⚠️ Football Live (${league}): ${clean}${count > 1 ? `\nSeen ${count} times in total.` : ''}`, now);
}

// One private message each time, without the 30-minute limit: the caller makes sure it is due only once.
export async function tellOnce(env, league, kind, text, now) {
  if (isDry(env)) {
    await env.DB.prepare('INSERT INTO dry_run_log (time, league, thread, action, event_key, text) VALUES (?,?,?,?,?,?)').bind(new Date(now * 1000).toISOString(), league, 'owner', 'alert', kind, text).run();
    return;
  }
  if (kind === 'nodata') await logError(env, league, text, now);
  await safeTellOwner(env, kind, text, now);
}

// Records a private alert/report that could not be delivered via Telegram, so GitHub Actions fails and emails the owner.
export async function recordUndelivered(env, kind, text, now) {
  if (isDry(env)) return;
  try {
    await env.DB.prepare('INSERT INTO undelivered_alerts (at, kind, text) VALUES (?,?,?)').bind(now, kind, String(text).slice(0, 1500)).run();
  } catch (e) { console.error('undelivered log failed:', e.message); }
}

// Sends any previously undelivered alerts in one combined message when Telegram is reachable again.
export async function flushUndelivered(env, now = Math.floor(Date.now() / 1000)) {
  if (isDry(env)) return 0;
  let rows;
  try { rows = (await env.DB.prepare('SELECT id, at, text FROM undelivered_alerts ORDER BY id LIMIT 20').all()).results; } catch { return 0; }
  if (!rows.length) return 0;
  const body = `📬 Missed alerts (${rows.length}):\n` + rows.map((r) => `• [${hhmm(r.at)}] ${r.text.trim().replace(/\n+• /g, '\n– ').replace(/\n{2,}/g, '\n').slice(0, 180)}`).join('\n');
  const res = await tellOwner(env, body.slice(0, 4000));
  if (!res.ok) return 0;
  await env.DB.prepare(`DELETE FROM undelivered_alerts WHERE id IN (${rows.map(() => '?').join(',')})`).bind(...rows.map((r) => r.id)).run();
  return rows.length;
}

// Sends a private message to the owner; records it as undelivered on failure, or flushes missed alerts on success.
export async function safeTellOwner(env, kind, text, now = Math.floor(Date.now() / 1000)) {
  const r = await tellOwner(env, text);
  if (r.ok) await flushUndelivered(env, now);
  else if (!isDry(env)) await recordUndelivered(env, kind, text, now);
  return r;
}
