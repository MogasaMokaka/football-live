// Replays finished matches from data/samples through the real Worker code, minute by minute.
// ESPN, the database and Telegram are stand-ins on this PC: nothing leaves the machine.
// Usage: node test/replay.mjs <league> <eventId> [--live-mock] [--quiet]     node test/replay.mjs all
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { runLeague, runSummary } from '../src/core.js';

const DIR = path.join(import.meta.dirname, '..', '..', 'data', 'samples');
const read = (f) => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
const MIGRATION = fs.readFileSync(path.join(import.meta.dirname, '..', 'migrations', '0001_init.sql'), 'utf8');
const SETTINGS = fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'config', 'settings.sql'), 'utf8');

function fakeD1() {
  const db = new DatabaseSync(':memory:');
  db.exec(MIGRATION); db.exec(SETTINGS);
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    exec() { const s = db.prepare(sql); return /^\s*SELECT|RETURNING/i.test(sql) ? { results: s.all(...args) } : (s.run(...args), { results: [] }); },
    async all() { return this.exec(); }, async run() { return this.exec(); }, async first() { return this.exec().results[0] ?? null; },
  });
  return { raw: db, prepare: (s) => stmt(s), async batch(list) { db.exec('BEGIN'); try { const r = list.map((s) => s.exec()); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } } };
}

export async function replay(league, id, { liveMock = false, mutate } = {}) {
  const full = read(`${league}_summary_${id}.json`);
  const boardFile = fs.readdirSync(DIR).find((f) => f.startsWith(`${league}_scoreboard_2`) && read(f).events.some((e) => e.id === id));
  const ev = read(boardFile).events.find((e) => e.id === id);
  const t = (x) => Date.parse(x) / 1000;
  const key = full.keyEvents.map((k) => ({ ...k, at: t(k.wallclock) }));
  const at = (type) => key.find((k) => k.type.text === type)?.at;
  const marks = { ko: at('Kickoff'), ht: at('Halftime'), sh: at('Start 2nd Half'), ft: at('End Regular Time') };
  // ESPN sometimes leaves a timestamp out or gets it wrong, so fall back to the planned times.
  const planned = t(ev.date);
  if (!(Math.abs(marks.ko - planned) < 7200)) marks.ko = planned;
  marks.ht ||= marks.ko + 48 * 60;
  marks.sh ||= marks.ht + 15 * 60;
  let last = marks.ko;
  const commentary = full.commentary.map((c) => ({ c, at: (last = c.play?.wallclock ? t(c.play.wallclock) : last) }));
  const details = ev.competitions[0].details.map((d) => ({ d, from: key.find((k) => k.clock.value === d.clock.value && k.team?.id === d.team.id && (k.participants?.[0]?.athlete.id === d.athletesInvolved?.[0]?.id))?.at ?? marks.ko, to: Infinity }));
  // A goal later overturned shows on the board for a while, then disappears.
  for (const x of commentary.filter((x) => x.c.play?.type?.text === 'Deleted After Review')) {
    const p = x.c.play, comp = ev.competitions[0].competitors.find((c) => c.team.displayName === p.team.displayName);
    details.push({ from: x.at, to: x.at + 100, d: { type: { text: 'Goal' }, clock: { value: p.clock.value, displayValue: x.c.time.displayValue }, team: { id: comp.team.id }, scoringPlay: true, redCard: false, ownGoal: false, penaltyKick: false, shootout: false, athletesInvolved: [{ id: p.participants?.[0]?.athlete?.id ?? 'x', displayName: p.participants?.[0]?.athlete?.displayName }] } });
    x.at += 110;
  }
  let now;
  const clockAt = () => (now >= marks.ft ? 5400 : now >= marks.sh ? Math.min(5400, 2700 + now - marks.sh) : now >= marks.ht ? 2700 : Math.min(2700, now - marks.ko));
  const board = () => {
    const e = structuredClone(ev), c = e.competitions[0];
    const [name, state] = now < marks.ko ? ['STATUS_SCHEDULED', 'pre'] : now >= marks.ft ? ['STATUS_FULL_TIME', 'post'] : now >= marks.ht && now < marks.sh ? ['STATUS_HALFTIME', 'in'] : [now >= marks.sh ? 'STATUS_SECOND_HALF' : 'STATUS_FIRST_HALF', 'in'];
    const clock = state === 'pre' ? 0 : clockAt();
    e.status = { clock, displayClock: `${Math.floor(clock / 60) + (state === 'pre' ? 0 : 1)}'`, type: { name, state } };
    c.details = details.filter((x) => now >= x.from && now < x.to).map((x) => structuredClone(x.d)).sort((a, b) => a.clock.value - b.clock.value);
    for (const team of c.competitors) team.score = String(c.details.filter((d) => d.scoringPlay && d.team.id === team.team.id).length);
    mutate?.(e, now, marks);
    return { events: [e] };
  };
  const summary = () => ({ ...full, keyEvents: key.filter((k) => now >= k.at), commentary: commentary.filter((x) => now >= x.at).map((x) => x.c), rosters: now >= marks.ko - 3600 ? full.rosters : [] });

  const counts = { board: 0, summary: 0, telegram: 0, maxSubrequests: 0 };
  const sentLog = [];
  let sub = 0, msgId = 100;
  globalThis.fetch = async (url, init) => {
    sub++;
    const json = (o) => new Response(JSON.stringify(o));
    if (url.includes('/scoreboard')) { counts.board++; return json(board()); }
    if (url.includes('/summary')) { counts.summary++; return json(summary()); }
    if (url.startsWith('https://api.telegram.org/') && liveMock) {
      counts.telegram++;
      sentLog.push({ method: url.split('/').pop(), ...JSON.parse(init.body) });
      return json(liveMock === 'flaky' && counts.telegram % 5 === 0 ? { ok: false, error_code: 429, description: 'Too Many Requests' } : { ok: true, result: { message_id: ++msgId } });
    }
    throw new Error('blocked fetch');
  };
  const env = { DB: fakeD1(), DRY_RUN: liveMock ? 'false' : 'true', TG_GROUP_ID: 'GROUP', TG_OWNER_CHAT_ID: 'OWNER' };
  const log = console.log, err = console.error; const errors = [];
  console.log = () => {}; console.error = (x) => errors.push(x);
  let idleEspn = 0;
  for (now = Math.floor(marks.ko - 100 * 60); now < marks.ft + 40 * 60; now += 60) {
    sub = 0;
    const b = counts.board + counts.summary;
    const r = await runLeague(env, league, now, async (x) => { counts.maxSubrequests = Math.max(counts.maxSubrequests, sub); sub = 0; await runSummary(env, x, now); });
    counts.maxSubrequests = Math.max(counts.maxSubrequests, sub);
    if (r === 'idle') idleEspn += counts.board + counts.summary - b;
  }
  console.log = log; console.error = err;
  const all = (q) => env.DB.raw.prepare(q).all();
  return { counts, errors, idleEspn, sentLog, full, log: all('SELECT * FROM dry_run_log ORDER BY id'), match: all('SELECT * FROM matches')[0], result: all('SELECT * FROM results')[0], posted: all('SELECT * FROM posted_events') };
}

const [a, b] = import.meta.main ? process.argv.slice(2) : [];
if (a === 'all') {
  let bad = 0;
  for (const f of fs.readdirSync(DIR).filter((x) => /_summary_/.test(x))) {
    const [, l, id] = f.match(/^(\w+\.\d)_summary_(\d+)/);
    const r = await replay(l, id);
    const goals = JSON.parse(r.result?.goals || '[]');
    const posts = r.log.filter((x) => x.action === 'post');
    const n = (k) => r.posted.filter((p) => p.kind === k).length;
    const real = r.full.keyEvents.filter((k) => k.scoringPlay);
    const assists = real.filter((k) => !/Own|Penalty/.test(k.type.text) && k.participants.length > 1).length;
    const deleted = r.full.commentary.filter((c) => c.play?.type?.text === 'Deleted After Review').length;
    const issues = [];
    if (goals.length !== real.length) issues.push(`goals ${goals.length}/${real.length}`);
    if (goals.filter((g) => g.assist).length !== assists) issues.push(`assists ${goals.filter((g) => g.assist).length}/${assists}`);
    if (n('goal') !== real.length + deleted) issues.push(`goal posts ${n('goal')}/${real.length + deleted}`);
    if (n('goal_off') !== deleted) issues.push(`ruled out ${n('goal_off')}/${deleted}`);
    for (const k of ['kickoff', 'halftime', 'fulltime', 'lineup', 'halftime_edit']) if (n(k) !== 1) issues.push(`${k} ${n(k)}`);
    if (n('red') !== r.full.keyEvents.filter((k) => k.type.text === 'Red Card').length) issues.push('reds');
    if (r.match.status !== 'done') issues.push('status ' + r.match.status);
    if (r.errors.length) issues.push(r.errors[0]);
    if (r.idleEspn) issues.push('ESPN called while idle');
    if (new Set(posts.map((p) => p.text)).size !== posts.length) issues.push('repeated text');
    if (issues.length) bad++;
    console.log(f.slice(0, -5), issues.length ? 'PROBLEM ' + issues.join(', ') : 'ok', `| moments ${n('moments')} | summaries ${r.counts.summary} | state ${r.match.state.length} B`);
  }
  console.log(bad ? `${bad} with problems` : 'all ok');
  if (bad) process.exitCode = 1;
} else if (a) {
  const r = await replay(a, b, { liveMock: process.argv.includes('--live-mock') && 'flaky' });
  for (const x of r.log) console.log(`${x.time.slice(11, 16)} [${x.thread}] ${x.action}${x.target ? ' of ' + x.target.split(':').slice(1).join(':') : ''}\n${x.text}\n`);
  for (const x of r.sentLog) console.log(JSON.stringify(x));
  console.log(r.counts, r.errors, 'result:', r.result);
}
