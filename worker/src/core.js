// One league's minute, and one match's summary. Each is called as its own Worker run.
import { espnDay, fetchBoard, fetchSummary } from './espn.js';
import { applyBoard, applySummary, makeResult, pickSummary, reserve } from './engine.js';
import { alert, commit, load, resend, snapshot } from './store.js';

export const LEAGUES = ['eng.1', 'esp.1', 'ita.1', 'ger.1', 'fra.1'];
const FIXTURE_AGE = 6 * 3600;

export async function runLeague(env, league, now, callSummary) {
  try {
    const [active, fx] = await env.DB.batch([
      env.DB.prepare("SELECT * FROM matches WHERE league=? AND status IN ('pre','live','ht','ft') AND kickoff_utc BETWEEN ? AND ?").bind(league, now - 5 * 3600, now + 75 * 60),
      env.DB.prepare('SELECT key, value FROM settings WHERE key IN (?, ?)').bind(`fixtures:${league}:0`, `fixtures:${league}:1`),
    ]);
    await resend(env, league, now);
    if (!active.results.length) return await refreshFixtures(env, league, fx.results, now);

    const matches = active.results.map(load);
    const before = new Map(matches.map((m) => [m, snapshot(m)]));
    const opsOf = new Map();
    // Before kickoff only the line-ups matter, so the board starts 5 minutes before the first match.
    const playing = matches.filter((m) => m.status !== 'pre' || m.kickoff_utc - now <= 300);
    if (playing.length) {
      const first = Math.min(...playing.map((m) => m.kickoff_utc));
      const board = new Map((await fetchBoard(league, espnDay(first))).map((e) => [e.id, e]));
      for (const m of playing) {
        const ev = board.get(m.event_id);
        if (ev) opsOf.set(m, applyBoard(m, ev, now));
      }
    }
    const pick = pickSummary(matches, now);
    if (pick) reserve(pick, now);
    // Alerts go out and everything is saved before the heavy summary starts.
    for (const m of matches) {
      let result = null;
      if (m.status === 'ft' && now - m.state.ftAt > 25 * 60) { m.status = 'done'; result = makeResult(m, m.state, null); }
      await commit(env, m, before.get(m), opsOf.get(m) || [], now);
      if (result) await saveResult(env, m, result, now);
    }
    if (pick && pick.status !== 'done') await callSummary(pick.event_id);
    return 'live';
  } catch (e) {
    await alert(env, league, e.message, now);
    return 'error';
  }
}

export async function runSummary(env, eventId, now) {
  const row = await env.DB.prepare('SELECT * FROM matches WHERE event_id=?').bind(eventId).first();
  if (!row) return;
  try {
    const m = load(row), before = snapshot(m);
    const { ops, result } = applySummary(m, await fetchSummary(m.league, eventId, m.status === 'pre'), now);
    await commit(env, m, before, ops, now);
    if (result) await saveResult(env, m, result, now);
  } catch (e) { await alert(env, row.league, `summary ${eventId}: ${e.message}`, now); }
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
async function refreshFixtures(env, league, saved, now) {
  const age = Object.fromEntries(saved.map((r) => [r.key, Number(r.value)]));
  const day = [0, 1].find((d) => now - (age[`fixtures:${league}:${d}`] || 0) >= FIXTURE_AGE);
  if (day === undefined) return 'idle';
  const list = await fetchBoard(league, espnDay(now + day * 86400));
  const stmts = list.filter((e) => e.state !== 'post' || /POSTPONED|CANCEL/.test(e.name)).map((e) => env.DB.prepare(
    `INSERT INTO matches (event_id, league, home, away, home_code, away_code, home_id, away_id, kickoff_utc, status, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT (event_id) DO UPDATE SET kickoff_utc=excluded.kickoff_utc, status=excluded.status, updated_at=excluded.updated_at
     WHERE matches.status IN ('pre','off') AND (matches.kickoff_utc IS NOT excluded.kickoff_utc OR matches.status IS NOT excluded.status)`,
  ).bind(e.id, league, e.home, e.away, e.homeCode, e.awayCode, e.homeId, e.awayId, e.kickoff, e.state === 'post' ? 'off' : 'pre', now));
  stmts.push(env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value=excluded.value').bind(`fixtures:${league}:${day}`, String(now)));
  await env.DB.batch(stmts);
  return 'fixtures';
}
