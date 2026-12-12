// One league's minute, and one match's summary. Each is called as its own Worker run.
import { espnDay, fetchBoard, fetchSummary } from './espn.js';
import { applyBoard, applySummary, makeResult, pickSummaries, reserve } from './engine.js';
import { alert, commit, load, meter, snapshot } from './store.js';

export const LEAGUES = ['eng.1', 'esp.1', 'ita.1', 'ger.1', 'fra.1'];
const FIXTURE_AGE = 6 * 3600;

// calls: { summary(id), kick(league), report(matchId) }, each a separate run.
export async function runLeague(rawEnv, league, now, calls) {
  const env = meter(rawEnv);
  const out = { state: 'idle', live: 0, espn: null, usage: env.usage };
  try {
    const [active, waiting] = await env.DB.batch([
      env.DB.prepare("SELECT * FROM matches WHERE league=? AND status IN ('pre','live','ht','ft') AND kickoff_utc BETWEEN ? AND ?").bind(league, now - 5 * 3600, now + 75 * 60),
      env.DB.prepare("SELECT 1 FROM posted_events WHERE league=? AND status IN ('queued','sending') LIMIT 1").bind(league),
    ]);
    let problem = null;
    // Wakes the league's sender. It works on its own, so this never waits for Telegram.
    const kick = async (n) => { if (n) try { await calls.kick(league); } catch (e) { problem ??= new Error(`sending: ${e.message}`); } };
    let queued = waiting.results.length;

    if (!active.results.length) {
      await kick(queued);
      if (problem) await alert(env, league, problem.message, now);
      const { state, wake } = await refreshFixtures(env, league, now);
      out.state = state;
      if (state === 'fixtures') out.espn = now;
      else if (!queued) out.wake = wake; // nothing to do until then, so the clock skips this league
      return out;
    }
    out.state = 'active';
    const matches = active.results.map(load);
    const before = new Map(matches.map((m) => [m, snapshot(m)]));
    const opsOf = new Map();
    // Before kickoff only the line-ups matter, so the board starts 5 minutes before the first match.
    const playing = matches.filter((m) => m.status !== 'pre' || m.kickoff_utc - now <= 300);
    if (playing.length) {
      const first = Math.min(...playing.map((m) => m.kickoff_utc));
      try {
        const board = new Map((await fetchBoard(league, espnDay(first))).map((e) => [e.id, e]));
        out.espn = now;
        for (const m of playing) {
          const ev = board.get(m.event_id);
          if (ev) opsOf.set(m, applyBoard(m, ev, now));
        }
      } catch (e) { problem = e; }
    }
    out.live = matches.filter((m) => m.status === 'live' || m.status === 'ht').length;
    const picks = problem ? [] : pickSummaries(matches, now);
    for (const m of picks) reserve(m, now);
    // Everything is saved and the urgent messages are sent before the heavy summary starts.
    for (const m of matches) {
      let result = null;
      if (m.status === 'ft' && now - m.state.ftAt > 25 * 60) { m.status = 'done'; result = makeResult(m, m.state, null); }
      queued += await commit(env, m, before.get(m), opsOf.get(m) || [], now);
      if (result) await saveResult(env, m, result, now);
    }
    await kick(queued);
    let more = 0;
    await Promise.all(picks.filter((m) => m.status !== 'done').map(async (m) => {
      try {
        const r = await calls.summary(m.event_id);
        out.espn = now; env.usage.r += r.r; env.usage.w += r.w; more += r.queued;
      } catch (e) { problem ??= new Error(`summary ${m.event_id}: ${e.message}`); }
    }));
    await kick(more);
    const over = matches.filter((m) => m.status === 'off' || (m.state.ftAt && now - m.state.ftAt >= 600));
    if (over.length) {
      const report = await env.DB.prepare("SELECT value FROM settings WHERE key='report:first'").first();
      const ended = report && over.find((m) => m.event_id === report.value);
      if (ended) await calls.report(ended.event_id);
    }
    if (problem) { out.state = 'error'; await alert(env, league, problem.message, now); }
  } catch (e) {
    out.state = 'error';
    await alert(env, league, e.message, now);
  }
  return out;
}

export async function runSummary(rawEnv, eventId, now) {
  const env = meter(rawEnv);
  const row = await env.DB.prepare('SELECT * FROM matches WHERE event_id=?').bind(eventId).first();
  let queued = 0;
  if (!row) return { ...env.usage, queued };
  try {
    const m = load(row), before = snapshot(m);
    const { ops, result } = applySummary(m, await fetchSummary(m.league, eventId, m.status === 'pre'), now);
    queued = await commit(env, m, before, ops, now);
    if (result) await saveResult(env, m, result, now);
  } catch (e) { await alert(env, row.league, `summary ${eventId}: ${e.message}`, now); }
  return { ...env.usage, queued };
}

async function saveResult(env, m, r, now) {
  await env.DB.prepare(`INSERT INTO results (event_id, league, date, home, away, home_score, away_score, ht_home_score, ht_away_score, stats, goals, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT (event_id) DO UPDATE SET home_score=excluded.home_score, away_score=excluded.away_score,
    ht_home_score=excluded.ht_home_score, ht_away_score=excluded.ht_away_score, stats=COALESCE(excluded.stats, stats), goals=excluded.goals, updated_at=excluded.updated_at
    WHERE home_score IS NOT excluded.home_score OR away_score IS NOT excluded.away_score OR ht_home_score IS NOT excluded.ht_home_score OR ht_away_score IS NOT excluded.ht_away_score
    OR stats IS NOT COALESCE(excluded.stats, stats) OR goals IS NOT excluded.goals`)
    .bind(m.event_id, m.league, new Date(m.kickoff_utc * 1000).toISOString(), m.home, m.away, m.home_score, m.away_score, ...r.ht, r.stats, r.goals, now).run();
}

// Fixture lists for today and tomorrow, each refreshed every 6 hours and only while the league is idle.
// When both are fresh, returns when the league next needs a run: shortly before its next match, or for the next refresh.
async function refreshFixtures(env, league, now) {
  const keys = [0, 1].map((d) => `fixtures:${league}:${d}`);
  const [saved, next] = await env.DB.batch([
    env.DB.prepare('SELECT key, value FROM settings WHERE key IN (?, ?)').bind(...keys),
    env.DB.prepare("SELECT kickoff_utc AS t FROM matches WHERE league=? AND status='pre' AND kickoff_utc>? ORDER BY kickoff_utc LIMIT 1").bind(league, now),
  ]);
  const age = keys.map((k) => Number(saved.results.find((r) => r.key === k)?.value || 0));
  const day = [0, 1].find((d) => now - age[d] >= FIXTURE_AGE);
  if (day === undefined) return { state: 'idle', wake: Math.min(age[0] + FIXTURE_AGE, age[1] + FIXTURE_AGE, (next.results[0]?.t ?? Infinity) - 75 * 60) };
  const list = await fetchBoard(league, espnDay(now + day * 86400));
  const stmts = list.filter((e) => e.state !== 'post' || /POSTPONED|CANCEL/.test(e.name)).map((e) => env.DB.prepare(
    `INSERT INTO matches (event_id, league, home, away, home_code, away_code, home_id, away_id, home_short, away_short, venue, kickoff_utc, status, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT (event_id) DO UPDATE SET kickoff_utc=excluded.kickoff_utc, status=excluded.status, home_short=excluded.home_short, away_short=excluded.away_short, venue=excluded.venue, updated_at=excluded.updated_at
     WHERE matches.status IN ('pre','off') AND (matches.kickoff_utc IS NOT excluded.kickoff_utc OR matches.status IS NOT excluded.status
       OR matches.home_short IS NOT excluded.home_short OR matches.away_short IS NOT excluded.away_short OR matches.venue IS NOT excluded.venue)`,
  ).bind(e.id, league, e.home, e.away, e.homeCode, e.awayCode, e.homeId, e.awayId, e.homeShort, e.awayShort, e.venue, e.kickoff, e.state === 'post' ? 'off' : 'pre', now));
  stmts.push(env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value=excluded.value').bind(`fixtures:${league}:${day}`, String(now)));
  await env.DB.batch(stmts);
  return { state: 'fixtures' };
}
