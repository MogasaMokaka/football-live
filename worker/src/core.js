// One league's minute, and one match's summary. Each is called as its own Worker run.
import { ALL_COMPS, compOf, fixedBot, isShared, LEAGUE_BOTS, LEAGUES, SENDERS, tableBotOf } from './competitions.js';
import { espnDay, fetchBoard, fetchFixtures, fetchSummary, fetchTable, isNationalATeam } from './espn.js';
import { applyBoard, applyLate, applySummary, makeResult, pickSummaries, releaseLive, reserve } from './engine.js';
import { knownCode } from './codes.js';
import { LEAGUE_NAMES, board, hhmm, kickoffDay } from './format.js';
import { isDry, tellOwner } from './telegram.js';
import { alert, commit, enqueue, load, logFails, mapTopic, meter, PAUSED, snapshot } from './store.js';
import { parseTable, pinnedTable, rankOf } from './table.js';

export { LEAGUES, SENDERS };
const FIXTURE_AGE = 6 * 3600;
const BACKOFF = 120; // seconds a league without a live match waits after ESPN blocked it (403)
const BREAK_DAYS = 3; // no matches for this many days ahead means the league is on a break

// Picks the least-busy league bot in the 3-hour window around kickoff, avoiding bots whose own league is playing.
function pickBotFromRows(rows, kickoffUtc, localCounts = new Map()) {
  const load = Object.fromEntries(LEAGUE_BOTS.map((b) => [b, localCounts.get(b) || 0]));
  const ownBusy = {};
  for (const r of rows) {
    if (r.kickoff_utc < kickoffUtc - 5400 || r.kickoff_utc > kickoffUtc + 5400) continue;
    const b = r.bot || fixedBot(r.league);
    if (b && load[b] !== undefined) load[b]++;
    const fb = fixedBot(r.league);
    if (fb) ownBusy[fb] = true;
  }
  return LEAGUE_BOTS.slice().sort((a, b) => ((ownBusy[a] ? 1000 : 0) + load[a]) - ((ownBusy[b] ? 1000 : 0) + load[b]))[0];
}
export async function assignBot(env, kickoffUtc, localCounts = new Map()) {
  const r = await env.DB.prepare("SELECT league, bot, kickoff_utc FROM matches WHERE status IN ('pre','live','ht') AND kickoff_utc BETWEEN ? AND ?").bind(kickoffUtc - 5400, kickoffUtc + 5400).all();
  return pickBotFromRows(r.results, kickoffUtc, localCounts);
}

// ESPN problems are only reported back (out.fail). The clock tells the owner when they last during a live match.
// calls: { summary(id), kick(league), report(matchId) }, each a separate run.
// since: the last good scoreboard of a league with a live match, so goals from a gap can be posted late.
export async function runLeague(rawEnv, league, now, calls, since = 0) {
  const env = meter(rawEnv), comp = compOf(league), myBot = fixedBot(league) || league, shared = isShared(league);
  const out = { state: 'idle', live: 0, espn: null, usage: env.usage };
  try {
    const [active, waiting] = await env.DB.batch([
      env.DB.prepare("SELECT * FROM matches WHERE league=? AND status IN ('pre','live','ht','ft') AND kickoff_utc BETWEEN ? AND ?").bind(league, now - 5 * 3600, now + 75 * 60),
      shared
        ? env.DB.prepare("SELECT DISTINCT p.league FROM posted_events p JOIN matches m ON m.event_id = p.event_id WHERE m.league=? AND p.league IN ('eng.1','esp.1','ita.1','ger.1','fra.1') AND p.status IN ('queued','sending','checking')").bind(league)
        : env.DB.prepare("SELECT league FROM posted_events WHERE league=? AND status IN ('queued','sending','checking') LIMIT 1").bind(myBot),
    ]);
    let problem = null;
    const waitingBots = waiting.results.map((r) => r.league || myBot);
    // Wakes the relevant sender(s). They work on their own, so this never waits for Telegram.
    const kick = async (n, extra = []) => {
      const set = new Set([...extra, ...(env.usage.bots || [])]);
      if (n && !shared) set.add(myBot);
      if (n && shared) for (const b of waitingBots) set.add(b);
      if (env.usage.general) set.add('general');
      env.usage.general = 0; env.usage.bots = [];
      for (const w of set) try { await calls.kick(w); } catch (e) { problem ??= new Error(`sending: ${e.message}`); }
    };
    let queued = waiting.results.length;

    if (!active.results.length) {
      await kick(queued);
      if (problem) await alert(env, league, problem.message, now);
      const { state, wake, rest } = await refreshFixtures(env, league, now);
      out.state = state; out.rest = rest;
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
    if (playing.some((m) => !m.state.rk)) {
      // Table positions before kick-off decide what counts as a big game (and top-flight status for cup upsets).
      const tableKey = comp?.country || league;
      const t = await env.DB.prepare('SELECT rows FROM tables WHERE league=?').bind(tableKey).first();
      const rows = t && JSON.parse(t.rows);
      for (const m of playing) {
        if (comp?.type === 'cup') {
          m.state.rk ??= [0, 0];
          m.state.top ??= rows?.length ? [rows.some((r) => r.id === m.home_id), rows.some((r) => r.id === m.away_id)] : null;
        } else {
          m.state.rk ??= [rankOf(rows, m.home_id), rankOf(rows, m.away_id)];
        }
        for (const side of ['home', 'away']) {
          const row = !knownCode(tableKey, m[`${side}_id`]) && rows?.find((r) => r.id === m[`${side}_id`]);
          if (row) (m.state.codes ??= {})[side] = row.code;
        }
      }
      if (!isDry(env) && comp?.type === 'cup') {
        const unk = [];
        for (const m of playing) for (const side of ['home', 'away']) {
          const id = m[`${side}_id`];
          if (id && !knownCode(tableKey, id) && !LEAGUES.some((l) => knownCode(l, id))) {
            unk.push([`newcode:${id}`, JSON.stringify({ name: m[`${side}_short`] || m[side], code: m[`${side}_code`] || '', league })]);
          }
        }
        if (unk.length) await env.DB.batch(unk.map(([k, v]) => env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING').bind(k, v)));
      }
    }
    // Ensure every active match has an assigned bot (in case it was inserted without one). Never changes an existing bot.
    for (const m of matches) {
      if (!m.bot) {
        m.bot = shared ? await assignBot(env, m.kickoff_utc) : myBot;
        await env.DB.prepare('UPDATE matches SET bot=? WHERE event_id=? AND bot IS NULL').bind(m.bot, m.event_id).run();
      }
    }
    if (playing.length) {
      const first = Math.min(...playing.map((m) => m.kickoff_utc)), fails = [];
      try {
        const board = new Map((await fetchBoard(league, espnDay(first), fails)).map((e) => [e.id, e]));
        out.espn = now; out.board = now;
        for (const m of playing) {
          const ev = board.get(m.event_id);
          if (ev) opsOf.set(m, applyBoard(m, ev, now, since ? now - since : 0, { badges: rawEnv.CLUB_BADGES === 'true', icons: rawEnv.ANIMATED_EMOJI === 'true' }));
        }
      } catch (e) { problem = e; }
      await logFails(env, league, null, fails, now);
    }
    out.scored = [...opsOf.values()].flat().some((o) => o.kind === 'goal' || o.kind === 'goal_off'); // the scores board is edited at once
    out.live = matches.filter((m) => m.status === 'live' || m.status === 'ht').length;
    out.due = playing.filter((m) => m.status === 'pre' && m.kickoff_utc <= now).length; // should be on by now: counts as live for the alerts
    out.clocks = Object.fromEntries(matches.filter((m) => m.status === 'live').map((m) => [m.event_id, m.clock]));
    out.over = playing.filter((m) => m.state.ftAt === now).map((m) => m.event_id);
    out.ended = out.over.length > 0;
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
    let more = 0; const moreBots = [];
    await Promise.all(picks.filter((m) => m.status !== 'done').map(async (m) => {
      try {
        const r = await calls.summary(m.event_id);
        out.espn = now; env.usage.r += r.r; env.usage.w += r.w; env.usage.general += r.general; more += r.queued;
        if (r.bots) moreBots.push(...r.bots);
        if (r.fail) out.noDetails = r.fail;
        if (r.scored) out.scored = true;
      } catch (e) { problem ??= new Error(`summary ${m.event_id}: ${e.message}`); if (isCpu(e)) out.cpu = (out.cpu || 0) + 1; }
    }));
    await kick(more, moreBots);
    const over = matches.filter((m) => m.status === 'off' || (m.state.ftAt && now - m.state.ftAt >= 600));
    if (over.length) {
      const report = await env.DB.prepare("SELECT value FROM settings WHERE key='report:first'").first();
      const ended = report && over.find((m) => m.event_id === report.value);
      if (ended) await calls.report(ended.event_id);
    }
    if (problem) { out.state = 'error'; if (isEspn(problem)) {
      out.fail = problem.message;
      // Never slower while a match is live, due to start or waiting for its full-time message.
      const busy = out.live || out.due || matches.some((m) => m.state.ftWait);
      if (/HTTP 403/.test(out.fail) && !busy) out.wake = Math.min(now + BACKOFF, ...matches.filter((m) => m.status === 'pre').map((m) => m.kickoff_utc));
    } else await alert(env, league, problem.message, now); }
  } catch (e) {
    out.state = 'error';
    if (isEspn(e)) { out.fail = e.message; out.wake = now + 300; if (e.rest !== undefined) out.rest = e.rest; } // only the fixture list gets here: try again in 5 minutes
    else await alert(env, league, e.message, now);
  }
  return out;
}

export const isCpu = (e) => /CPU/i.test(e?.message || '');
const isEspn = (e) => { const yes = e.message.startsWith('ESPN'); if (yes) console.log('no data:', e.message); return yes; };

export async function runSummary(rawEnv, eventId, now) {
  const env = meter(rawEnv);
  const row = await env.DB.prepare('SELECT * FROM matches WHERE event_id=?').bind(eventId).first();
  let queued = 0, scored = false;
  if (!row) return { ...env.usage, queued };
  const fails = [];
  try {
    const m = load(row), before = snapshot(m);
    // A goal waiting for its Live copy gets one short try only.
    const waiting = [...m.state.goals, ...m.state.reds].some((x) => x.h);
    let s;
    try { s = await fetchSummary(m.league, eventId, m.status === 'pre', fails, waiting); } catch (e) {
      // No details: the Live copies of goals and red cards go out without them.
      if (waiting) queued = await commit(env, m, before, releaseLive(m, now, 0, { badges: rawEnv.CLUB_BADGES === 'true', icons: rawEnv.ANIMATED_EMOJI === 'true' }), now);
      throw e;
    }
    const { ops, result } = applySummary(m, s, now, { badges: rawEnv.CLUB_BADGES === 'true', icons: rawEnv.ANIMATED_EMOJI === 'true' });
    scored = ops.some((o) => o.kind === 'goal_off');
    queued = await commit(env, m, before, ops, now);
    if (result) await saveResult(env, m, result, now);
  } catch (e) {
    await logFails(env, row.league, eventId, fails, now);
    if (isEspn(e)) return { ...env.usage, queued, fail: e.message };
    await alert(env, row.league, `summary ${eventId}: ${e.message}`, now);
    return { ...env.usage, queued };
  }
  await logFails(env, row.league, eventId, fails, now);
  return { ...env.usage, queued, scored };
}

// Half an hour and two hours after full-time: looks for late corrections, edits the messages and the results row.
export async function runLate(rawEnv, eventId, now) {
  const env = meter(rawEnv), fails = [];
  const row = await env.DB.prepare("SELECT * FROM matches WHERE event_id=? AND status='done'").bind(eventId).first();
  if (!row) return { usage: env.usage, queued: 0 };
  const m = load(row), before = snapshot(m);
  try {
    const { ops, result } = applyLate(m, await fetchSummary(m.league, eventId, false, fails), now);
    const queued = await commit(env, m, before, ops, now);
    if (result) await saveResult(env, m, result, now);
    return { usage: env.usage, league: m.league, bot: m.bot || fixedBot(m.league) || m.league, queued, general: env.usage.general };
  } finally { await logFails(env, m.league, eventId, fails, now); }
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
// rest: first day with matches again ('none' when the season is over), if nothing is on for the next 3 days.
async function refreshFixtures(env, league, now) {
  const keys = [...[0, 1].map((d) => `fixtures:${league}:${d}`), `rest:${league}`];
  const [saved, next] = await env.DB.batch([
    env.DB.prepare('SELECT key, value FROM settings WHERE key IN (?, ?, ?)').bind(...keys),
    env.DB.prepare("SELECT kickoff_utc AS t FROM matches WHERE league=? AND status='pre' AND kickoff_utc>? ORDER BY kickoff_utc LIMIT 1").bind(league, now),
  ]);
  const of = (k) => saved.results.find((r) => r.key === k)?.value;
  const age = [0, 1].map((d) => Number(of(keys[d]) || 0)), resting = of(keys[2]) || '';
  const day = [0, 1].find((d) => now - age[d] >= FIXTURE_AGE);
  if (day === undefined) return { state: 'idle', rest: resting, wake: Math.min(age[0] + FIXTURE_AGE, age[1] + FIXTURE_AGE, (next.results[0]?.t ?? Infinity) - 75 * 60) };
  let fetched;
  try { fetched = await fetchFixtures(league, espnDay(now + day * 86400)); } catch (e) { e.rest = resting; throw e; }
  const comp = compOf(league), myBot = fixedBot(league) || league, shared = isShared(league);
  const rawList = fetched.list;
  const list = comp?.friendly ? rawList.filter((e) => isNationalATeam(e.home) && isNationalATeam(e.away)) : rawList;
  const nextDay = fetched.next;
  // On a break one look every 6 hours is enough, so tomorrow's list counts as checked too.
  const away = nextDay !== undefined && !list.length && (nextDay === null || nextDay > espnDay(now + BREAK_DAYS * 86400));
  const rest = away ? nextDay || 'none' : '';
  const set = (k, v) => env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value=excluded.value WHERE value IS NOT excluded.value').bind(k, v);
  const toSave = list.filter((e) => e.state !== 'post' || /POSTPONED|CANCEL/.test(e.name));
  // For shared competitions, assign a least-busy bot only to newly seen matches (never change an existing bot).
  const botOf = new Map();
  if (shared && toSave.length) {
    const minK = Math.min(...toSave.map((e) => e.kickoff)) - 5400, maxK = Math.max(...toSave.map((e) => e.kickoff)) + 5400;
    const chunks = [];
    for (let i = 0; i < toSave.length; i += 80) chunks.push(toSave.slice(i, i + 80).map((e) => e.id));
    const batchRes = await env.DB.batch([
      ...chunks.map((ids) => env.DB.prepare(`SELECT event_id, bot FROM matches WHERE event_id IN (${ids.map(() => '?').join(',')})`).bind(...ids)),
      env.DB.prepare("SELECT league, bot, kickoff_utc FROM matches WHERE status IN ('pre','live','ht') AND kickoff_utc BETWEEN ? AND ?").bind(minK, maxK),
    ]);
    const existing = { results: batchRes.slice(0, chunks.length).flatMap((r) => r.results) };
    const win = batchRes.at(-1);
    const have = new Map(existing.results.map((r) => [r.event_id, r.bot]));
    const local = new Map();
    for (const e of toSave) {
      if (have.get(e.id)) { botOf.set(e.id, have.get(e.id)); continue; }
      const b = pickBotFromRows(win.results, e.kickoff, local);
      botOf.set(e.id, b);
      local.set(b, (local.get(b) || 0) + 1);
    }
  }
  const stmts = toSave.map((e) => env.DB.prepare(
    `INSERT INTO matches (event_id, league, home, away, home_code, away_code, home_id, away_id, home_short, away_short, venue, kickoff_utc, status, bot, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT (event_id) DO UPDATE SET kickoff_utc=excluded.kickoff_utc, status=excluded.status, home_short=excluded.home_short, away_short=excluded.away_short, venue=excluded.venue, bot=COALESCE(matches.bot, excluded.bot), updated_at=excluded.updated_at
     WHERE matches.status IN ('pre','off') AND (matches.kickoff_utc IS NOT excluded.kickoff_utc OR matches.status IS NOT excluded.status
       OR matches.home_short IS NOT excluded.home_short OR matches.away_short IS NOT excluded.away_short OR matches.venue IS NOT excluded.venue OR matches.bot IS NULL)`,
  ).bind(e.id, league, e.home, e.away, e.homeCode, e.awayCode, e.homeId, e.awayId, e.homeShort, e.awayShort, e.venue, e.kickoff, e.state === 'post' ? 'off' : 'pre', shared ? botOf.get(e.id) : myBot, now));
  stmts.push(set(keys[day], String(now)));
  if (day === 0) { if (away) stmts.push(set(keys[1], String(now))); if (rest !== resting) stmts.push(set(keys[2], rest)); }
  await env.DB.batch(stmts);
  return { state: 'fixtures', rest: day === 0 ? rest : resting };
}

// Saves a league's table and keeps its pinned message up to date: posted and pinned once, then only edited.
export async function runTable(rawEnv, league, now) {
  const env = meter(rawEnv), key = `table:${league}`, bot = tableBotOf(league), topic = mapTopic(league, bot, 'main');
  const rows = parseTable(await fetchTable(league), league), json = JSON.stringify(rows);
  if (!rows.length) return { usage: env.usage, bot, queued: 0 };
  const [old, post, paused, topicRow] = await env.DB.batch([
    env.DB.prepare('SELECT rows FROM tables WHERE league=?').bind(league),
    env.DB.prepare('SELECT status FROM posted_events WHERE event_key=?').bind(key),
    env.DB.prepare(`SELECT ${PAUSED} AS p`),
    ...(topic.includes(':') ? [env.DB.prepare('SELECT value FROM settings WHERE key=?').bind(`topic:${topic}`)] : [env.DB.prepare("SELECT '1' AS value")]),
  ]);
  const status = post.results[0]?.status, posted = status && !['skipped', 'failed'].includes(status);
  const changed = old.results[0]?.rows !== json;
  const save = changed ? [env.DB.prepare('INSERT INTO tables (league, rows, updated_at) VALUES (?,?,?) ON CONFLICT (league) DO UPDATE SET rows=excluded.rows, updated_at=excluded.updated_at').bind(league, json, now)] : [];
  if (!topicRow?.results?.[0]?.value) {
    if (save.length) await env.DB.batch(save);
    return { usage: env.usage, bot, queued: 0 };
  }
  const text = pinnedTable(league, rows, `${kickoffDay(now)}, ${hhmm(now)}`), base = { topic, text, rich: true };
  let ops = [];
  if (posted) { if (changed) ops = [{ ...base, kind: 'table_edit', action: 'edit', key: `${key}:e${now}`, target: key }]; }
  else if (!paused.results[0].p) {
    save.push(env.DB.prepare("DELETE FROM posted_events WHERE event_key IN (?, ?) AND status IN ('skipped','failed')").bind(key, `${key}:pin`));
    ops = [{ ...base, kind: 'table', action: 'post', key }, { kind: 'pin', action: 'pin', key: `${key}:pin`, target: key, topic, text: '' }];
  }
  const queued = save.length || ops.length ? await enqueue(env, bot, ops, now, save) : 0;
  if (LEAGUES.includes(league)) for (const r of rows.filter((x) => !knownCode(league, x.id))) await newTeam(env, league, r);
  else if (!isDry(env)) {
    const unknown = rows.filter((x) => !knownCode(league, x.id) && !LEAGUES.some((l) => knownCode(l, x.id)));
    if (unknown.length) {
      await env.DB.batch(unknown.map((r) => env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING')
        .bind(`newcode:${r.id}`, JSON.stringify({ name: r.name, code: r.code, league }))));
    }
  }
  return { usage: env.usage, bot, queued };
}

// Tells the owner once about a team that is missing from the code map.
async function newTeam(env, league, r) {
  if (isDry(env)) return;
  const key = `newteam:${r.id}`;
  const first = await env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING RETURNING key').bind(key, r.code).all();
  if (!first.results.length) return;
  const sent = await tellOwner(env, `🆕 New team in ${LEAGUE_NAMES[league]}: ${r.name} (ESPN ID ${r.id})\nIt is not in config/team_codes.json, so tables show it as ${r.code} for now.\nTell me the right code and I will add it.`);
  if (!sent.ok && !sent.unknown) await env.DB.prepare('DELETE FROM settings WHERE key=?').bind(key).run(); // try again next time
}

// The live scores board in General: one message per match day, edited while matches are live.
// clocks: current minute by match ID. before: hash of the text shown now.
export async function runBoard(rawEnv, clocks, before, now) {
  const env = meter(rawEnv), day = espnDay(now), key = `board:${day}`;
  const [all, post, paused] = await env.DB.batch([
    env.DB.prepare('SELECT event_id, league, home, away, home_id, away_id, home_short, away_short, home_score, away_score, status, clock, kickoff_utc, state FROM matches WHERE kickoff_utc BETWEEN ? AND ? ORDER BY kickoff_utc, event_id').bind(now - 86400, now + 86400),
    env.DB.prepare('SELECT status FROM posted_events WHERE event_key=?').bind(key),
    env.DB.prepare(`SELECT ${PAUSED} AS p`),
  ]);
  const games = all.results.filter((g) => espnDay(g.kickoff_utc) === day && ALL_COMPS.includes(g.league));
  const live = games.some((g) => ['live', 'ht'].includes(g.status));
  const status = post.results[0]?.status, posted = status && !['skipped', 'failed'].includes(status);
  if (!games.length || (!posted && (!live || paused.results[0].p))) return { usage: env.usage, live, hash: before, queued: 0 };
  const { text, over } = board(games, clocks, now, { badges: rawEnv.CLUB_BADGES === 'true' });
  if (text === before) return { usage: env.usage, live, over, hash: text, queued: 0 };
  const ops = [posted ? { kind: 'board_edit', action: 'edit', key: `${key}:e${now}`, target: key, text, topic: 'general' } : { kind: 'board', action: 'post', key, text, topic: 'general' }];
  const queued = await enqueue(env, 'general', ops, now, posted ? [] : [env.DB.prepare("DELETE FROM posted_events WHERE event_key=? AND status IN ('skipped','failed')").bind(key)]);
  return { usage: env.usage, live, over, hash: text, queued };
}
