// Saves matches and fills the sending queue. Rule: write only when something changed.
import { isDry, tellOwner } from './telegram.js';

export const load = (row) => ({ ...row, state: { n: 0, goals: [], reds: [], seen: [], ...JSON.parse(row.state || '{}') } });
// The clock ticks every minute, so on its own it does not count as a change.
export const snapshot = (m) => JSON.stringify([m.status, m.kickoff_utc, m.home_score, m.away_score, m.state]);

// Counts the D1 rows each run uses, because a Worker cannot read its own D1 usage.
export function meter(env) {
  const usage = { r: 0, w: 0 };
  const add = (x) => { usage.r += x.meta?.rows_read || 0; usage.w += x.meta?.rows_written || 0; return x; };
  const wrap = (s) => ({ raw: s, bind: (...a) => wrap(s.bind(...a)), all: async () => add(await s.all()), run: async () => add(await s.run()), first: async () => add(await s.all()).results[0] ?? null });
  return { ...env, usage, DB: { prepare: (q) => wrap(env.DB.prepare(q)), batch: async (l) => (await env.DB.batch(l.map((x) => x.raw))).map(add) } };
}

// Lower number = sent first.
export const PRIO = { goal: 0, goal_off: 0, red: 0, red_off: 0, goal_edit: 1, red_edit: 1, kickoff: 2, halftime: 2, fulltime: 2, notice: 2, lineup: 3, halftime_edit: 4, fulltime_edit: 4, moments: 5 };
const MIRRORED = new Set(['kickoff', 'goal', 'goal_edit', 'goal_off', 'red', 'red_edit', 'red_off', 'halftime', 'halftime_edit', 'fulltime', 'fulltime_edit']);
// Big events go to both topics. Each copy has its own key and message ID, so edits and replies reach both.
export const withMirrors = (ops) => ops.flatMap((o) => (MIRRORED.has(o.kind)
  ? [o, { ...o, topic: 'live', key: `${o.key}@live`, target: o.target && `${o.target}@live` }] : [o]));

export const PAUSED = "EXISTS (SELECT 1 FROM settings WHERE key='paused' AND value='1')";

// Claims every event key and saves the match in one transaction. Returns how many messages are now waiting.
export async function commit(env, m, before, baseOps, now) {
  const ops = withMirrors(baseOps), dry = isDry(env);
  // Key moments waiting when a half ends move up to the same priority, so they go out just before HT or FT.
  const ends = ops.some((o) => o.kind === 'halftime' || o.kind === 'fulltime');
  const prio = (o) => (ends && o.kind === 'moments' ? PRIO.halftime : PRIO[o.kind] ?? 9);
  const stmts = ops.map((o) => env.DB.prepare(
    `INSERT INTO posted_events (event_key, event_id, league, kind, telegram_chat_thread, status, payload, posted_at, prio, target)
     VALUES (?,?,?,?,?, ${dry ? "'dry'" : `CASE WHEN ${PAUSED} THEN 'skipped' ELSE 'queued' END`}, ?,?,?,?) ON CONFLICT (event_key) DO NOTHING RETURNING event_key`,
  ).bind(o.key, m.event_id, m.league, o.kind, o.topic, dry ? null : JSON.stringify({ action: o.action, text: o.text, rich: !!o.rich }), now, prio(o), o.target || null));
  if (snapshot(m) !== before) {
    stmts.push(env.DB.prepare('UPDATE matches SET status=?, kickoff_utc=?, home_score=?, away_score=?, clock=?, state=?, updated_at=? WHERE event_id=?')
      .bind(m.status, m.kickoff_utc, m.home_score, m.away_score, m.clock, JSON.stringify(m.state), now, m.event_id));
  }
  if (ends && !dry) stmts.push(env.DB.prepare("UPDATE posted_events SET prio=? WHERE event_id=? AND kind='moments' AND status='queued'").bind(PRIO.halftime, m.event_id));
  if (!stmts.length) return 0;
  const res = await env.DB.batch(stmts);
  const won = ops.filter((_, i) => res[i].results.length);
  if (dry && won.length) await logDry(env, m.league, won, now);
  return dry ? 0 : won.length;
}

export async function threads(env, league) {
  const t = await env.DB.prepare('SELECT key, value FROM settings WHERE key IN (?, ?)').bind(`topic:${league}:main`, `topic:${league}:live`).all();
  return Object.fromEntries(t.results.map((r) => [r.key.split(':')[2], Number(r.value)]));
}
async function logDry(env, league, ops, now) {
  const thread = await threads(env, league), time = new Date(now * 1000).toISOString();
  for (const o of ops) console.log(`[DRY ${league} -> ${o.topic}/${thread[o.topic]}] ${o.action}: ${o.text}`);
  await env.DB.batch(ops.map((o) => env.DB.prepare('INSERT INTO dry_run_log (time, league, thread, action, event_key, target, text) VALUES (?,?,?,?,?,?,?)')
    .bind(time, league, `${o.topic} (${thread[o.topic]})`, o.action, o.key, o.target || null, o.text)));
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
  await tellOwner(env, `⚠️ Football Live (${league}): ${clean}${count > 1 ? `\nSeen ${count} times in total.` : ''}`);
}
