// Replays a whole audited match day through the real Clock, league, summary and sender code: all matches at the same time,
// with stand-ins for ESPN, the database and Telegram. Nothing leaves this PC.
// Each goal, play and line-up appears when the live logs say ESPN published it (see below), so old and new code can be compared.
// Usage: node scripts/audit_replay.mjs <worker/src folder> <output folder> [seconds ESPN needs for a key moment]
//        AUDIT_DIR=<output folder> node scripts/audit_analyze.mjs
import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
const [src, out, lagArg = '75'] = process.argv.slice(2), LAG = Number(lagArg);
process.argv[2] = 'none'; delete process.env.AUDIT_DIR;
const { posts, matches, playPost, stat } = await import('./audit_analyze.mjs');
const { fakeD1, fakeTelegram } = await import('../worker/test/replay.mjs');
registerHooks({ resolve: (s, c, n) => (s === 'cloudflare:workers' ? { url: 'data:text/javascript,export class DurableObject{constructor(c,e){this.ctx=c;this.env=e}};export class WorkerEntrypoint{}', shortCircuit: true } : n(s, c)) });
const code = (f) => import(pathToFileURL(path.resolve(src, f)).href);
const core = await code('core.js'), { flush } = await code('sender.js'), { Clock } = await code('index.js');
const IN = path.join(import.meta.dirname, '..', 'data', 'audit'), read = (f) => JSON.parse(fs.readFileSync(path.join(IN, f), 'utf8'));
const sec = (x) => Math.floor(Date.parse(x) / 1000) || null, post = (k) => posts.find((p) => p.event_key === k);
// Seen by the bot at b, not yet at the check a minute earlier: published in between, but not before it happened.
// The exact second is unknown, so the events are spread evenly over that time (a fixed spread: every replay is the same).
let turn = 0;
const between = (b, w) => { const low = Math.max(b - 60, w); turn = (turn + 0.618034) % 1; return Math.floor(b - turn * (b - low)); };

const sims = new Map(), boards = {};
for (const l of core.LEAGUES) boards[l] = read(`espn/board_${l}.json`);
for (const m of matches) {
  const id = m.event_id, full = read(`espn/summary_${id}.json`), ev = boards[m.league].events.find((e) => e.id === id);
  const mark = (type, key) => between(post(`${id}:${key}`).posted_at, sec(full.keyEvents.find((k) => k.type.text === type).wallclock));
  const t = { ko: mark('Kickoff', 'ko'), ht: mark('Halftime', 'ht'), ft: mark('End Regular Time', 'ft') };
  t.sh = sec(full.keyEvents.find((k) => k.type.text === 'Start 2nd Half').wallclock) + 30;
  const pub = new Map(), assist = new Map(), details = [];
  for (const d of ev.competitions[0].details.filter((d) => d.scoringPlay || d.redCard)) {
    const who = d.athletesInvolved?.[0]?.id, k = full.keyEvents.find((k) => k.clock.value === d.clock.value && k.participants?.[0]?.athlete.id === who && (k.scoringPlay || k.type.text === 'Red Card'));
    const mine = d.scoringPlay ? m.state.goals.filter((g) => !g.off && g.id === who).sort((a, b) => Math.abs(a.v - d.clock.value) - Math.abs(b.v - d.clock.value) || Math.abs(sec(k.wallclock) - a.w) - Math.abs(sec(k.wallclock) - b.w))[0] : m.state.reds.find((r) => r.id === who);
    const key = d.scoringPlay ? `${id}:goal:${mine.n}` : `${id}:red:${mine.k}`, at = between(post(key).posted_at, sec(k.wallclock));
    details.push({ d, from: at, to: Infinity }); pub.set(k.id, at);
    const ae = posts.filter((p) => p.target === key).sort((a, b) => a.id - b.id)[0]; // the first edit brought the assist
    if (k.participants?.length > 1) assist.set(k.id, ae && ae.posted_at > post(key).posted_at ? between(ae.posted_at, at) : at);
  }
  // Read by the bot at r with a newer play in it, but without this one: published after r.
  const reads = posts.filter((p) => p.event_id === id && p.kind === 'moments').map((p) => p.posted_at);
  const wallOf = new Map(full.commentary.filter((c) => c.play).map((c) => [c.play.id, sec(c.play.wallclock)]));
  let last = t.ko;
  const commentary = full.commentary.map((c) => {
    const p = c.play; if (!p) return { c, at: last };
    const w = last = wallOf.get(p.id) ?? last, b = playPost.get(p.id);
    if (p.type.text === 'Deleted After Review') {
      const g = m.state.goals.find((g) => g.off), from = between(post(`${id}:goal:${g.n}`).posted_at, w), to = g.offAt - 30, comp = ev.competitions[0].competitors.find((x) => x.team.displayName === p.team.displayName);
      details.push({ from, to, d: { type: { text: 'Goal' }, clock: p.clock, team: { id: comp.team.id }, scoringPlay: true, redCard: false, ownGoal: false, penaltyKick: false, shootout: false, athletesInvolved: [{ id: g.id, displayName: g.name }] } });
      return { c, at: to };
    }
    if (pub.has(p.id)) return { c, at: pub.get(p.id) };
    const low = b ? Math.max(0, ...reads.filter((r) => r < b && [...playPost].some(([q, at]) => at === r && wallOf.has(q) && wallOf.get(q) > w))) : 0;
    return { c, at: b ? Math.min(b, Math.max(w + LAG, low + 15)) : w + LAG };
  });
  const lu = post(`${id}:lineup`).posted_at - Math.floor(300 * (turn = (turn + 0.618034) % 1));
  sims.set(id, { m, full, ev, t, details, commentary, pub, assist, lu, stats: 0 });
}
let now = 0;
const boardOf = (s) => {
  const e = structuredClone(s.ev), c = e.competitions[0], { t } = s;
  const [name, state] = now < t.ko ? ['STATUS_SCHEDULED', 'pre'] : now >= t.ft ? ['STATUS_FULL_TIME', 'post'] : now >= t.ht && now < t.sh ? ['STATUS_HALFTIME', 'in'] : [now >= t.sh ? 'STATUS_SECOND_HALF' : 'STATUS_FIRST_HALF', 'in'];
  const clock = state === 'pre' ? 0 : now >= t.sh ? Math.min(5400, 2700 + now - t.sh) : Math.min(2700, now - t.ko);
  e.status = { clock, displayClock: `${Math.floor(clock / 60) + 1}'`, type: { name, state } };
  c.details = s.details.filter((x) => now >= x.from && now < x.to).map((x) => x.d).sort((a, b) => a.clock.value - b.clock.value);
  for (const x of c.competitors) x.score = String(c.details.filter((d) => d.scoringPlay && d.team.id === x.team.id).length);
  return e;
};
const summaryOf = (s) => {
  const events = s.full.keyEvents.filter((k) => now >= (s.pub.get(k.id) ?? sec(k.wallclock) + LAG)).map((k) => (now < (s.assist.get(k.id) ?? 0) ? { ...k, participants: k.participants.slice(0, 1) } : k));
  const o = { ...s.full, keyEvents: events, commentary: s.commentary.filter((x) => now >= x.at).map((x) => x.c), rosters: now >= s.lu ? s.full.rosters : [] };
  const score = boardOf(s).competitions[0].competitors;
  o.header = { ...o.header, competitions: [{ ...o.header.competitions[0], competitors: o.header.competitions[0].competitors.map((x) => ({ ...x, score: score.find((y) => y.team.id === x.team.id).score })) }] };
  // The real case from the audit: Ipswich had 14 shots until about 20 minutes after full-time, then 13.
  if (s.m.event_id === '401878744' && now < s.t.ft + 1200) { o.boxscore = structuredClone(o.boxscore); o.boxscore.teams.find((x) => x.homeAway === 'home').statistics.find((x) => x.name === 'totalShots').displayValue = '14'; }
  return o;
};

const calls = { board: 0, summary: 0, perRun: 0 }; let reads = 0;
// Every run counts its own subrequests, also when leagues run at the same time.
const own = new AsyncLocalStorage(), count = () => { const c = own.getStore(); if (c) c.n++; };
const run = async (f) => { count(); const c = { n: 0 }; try { return await own.run(c, f); } finally { calls.perRun = Math.max(calls.perRun, c.n); } };
let sendClock = 0;
const telegram = fakeTelegram(() => sendClock), standings = Object.fromEntries(core.LEAGUES.map((l) => [l, JSON.stringify(read(`espn/standings_${l}.json`))]));
globalThis.fetch = async (url, init) => {
  count();
  const league = url.match(/soccer\/([^/]+)/)?.[1];
  if (url.includes('/standings')) return new Response(standings[league] || '{"standings":{"entries":[]}}');
  if (url.includes('/scoreboard')) { calls.board++; return new Response(JSON.stringify(boards[league] && url.endsWith('20261212') ? { leagues: boards[league].leagues, events: boards[league].events.map((e) => boardOf(sims.get(e.id))) } : { events: [] })); }
  if (url.includes('/summary')) { calls.summary++; return new Response(JSON.stringify(summaryOf(sims.get(url.split('event=')[1])))); }
  if (url.startsWith('https://api.telegram.org/')) return new Response(JSON.stringify(telegram.handle(url, JSON.parse(init.body))));
  throw new Error('blocked: ' + url);
};
const env = { DB: fakeD1(() => { count(); reads++; }), DRY_RUN: 'false', TG_GROUP_ID: 'GROUP', TG_OWNER_CHAT_ID: 'OWNER', TG_TOKEN_GENERAL: 'G', TG_TOKEN_EPL: 'E', TG_TOKEN_LALIGA: 'L', TG_TOKEN_SERIEA: 'S', TG_TOKEN_BUNDESLIGA: 'B', TG_TOKEN_LIGUE1: 'F' };
for (const m of matches) env.DB.raw.prepare("INSERT INTO matches (event_id, league, home, away, home_code, away_code, home_id, away_id, home_short, away_short, venue, kickoff_utc, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,0)")
  .run(m.event_id, m.league, m.home, m.away, m.home_code, m.away_code, m.home_id, m.away_id, m.home_short, m.away_short, m.venue, m.kickoff_utc);
// Each sender works on its own time line, like the real ones, and goes on at the next check if it has to wait.
const wait = new Map(), clocks = new Map();
let nextCheck = 0;
async function drain(who) {
  let t = Math.max(now, clocks.get(who) || 0);
  const io = { now: () => (sendClock = t), sleep: async (ms) => { t += ms / 1000; sendClock = t; } };
  wait.delete(who);
  for (;;) { const next = await run(() => flush(env, who, io)); if (next === null) break; if (t + next >= nextCheck) { wait.set(who, t + next); break; } t += next; }
  clocks.set(who, t);
}
const kick = (who) => drain(who);
const SELF = {
  summary: (id) => run(() => core.runSummary(env, id, now)), table: (l) => run(() => core.runTable(env, l, now)), board: (c, b) => run(() => core.runBoard(env, c, b, now)),
  league: (l) => run(() => core.runLeague(env, l, now, { summary: SELF.summary, kick, report: async () => {} })), late: (id) => run(() => core.runLate(env, id, now)), health: async () => ({ ok: true }),
};
const kv = new Map(); let alarm = null;
const storage = { get: async (k) => structuredClone(kv.get(k)), put: async (k, v) => void kv.set(k, structuredClone(v)), delete: async (k) => void kv.delete(k), getAlarm: async () => alarm, setAlarm: async (t) => { alarm = t; } };
const clock = new Clock({ storage }, { ...env, SELF, SENDER: { idFromName: (x) => x, get: (x) => ({ kick: () => kick(x) }) } });
const real = { now: Date.now, log: console.log, error: console.error }, errors = [];
Date.now = () => now * 1000; console.log = () => {}; console.error = (...x) => errors.push(x.join(' '));
now = matches[0].kickoff_utc - 80 * 60;
const end = Math.max(...matches.map((m) => m.state.ftAt)) + 130 * 60; let ticks = 0;
await clock.start();
while (alarm / 1000 < end) { now = alarm / 1000; ticks++; nextCheck = now + 30; for (const [who, t] of [...wait]) if (t <= now + 30) await drain(who); await clock.alarm(); if (alarm / 1000 <= now) throw new Error('clock stopped'); }
Date.now = real.now; console.log = real.log; console.error = real.error;

fs.mkdirSync(out, { recursive: true });
const all = (q) => env.DB.raw.prepare(q).all(), save = (f, x) => fs.writeFileSync(path.join(out, f), JSON.stringify(x));
for (const t of ['posted_events', 'sent_log', 'matches', 'results', 'settings', 'errors', 'espn_log']) save(`${t}.json`, all(`SELECT * FROM ${t}${t === 'matches' ? ' ORDER BY kickoff_utc' : ''}`));
const texts = [...telegram.shown.values()].map((x) => x.text);
const D = (t) => new Date(Date.parse(t) + 108e5).toISOString().slice(0, 19).replace('T', ' ');
fs.writeFileSync(path.join(out, 'messages.txt'), all('SELECT * FROM sent_log ORDER BY time, id').map((r) => `${D(r.time)} | ${r.league} | ${r.thread} | ${r.kind} (${r.action}) | ${r.event_key}\n${r.text}\n`).join('\n'));
console.log(`checks ${ticks}, scoreboards ${calls.board}, summaries ${calls.summary}, most subrequests in one run ${calls.perRun}, D1 calls ${reads}, rows changed ${env.DB.raw.prepare('SELECT total_changes() AS c').get().c}`);
console.log(`Telegram calls ${telegram.calls.length}, refused for speed ${telegram.refused}, owner alerts ${telegram.owner.length}, errors ${errors.length} ${errors.slice(0, 3)}`);
console.log('bad values in texts:', texts.filter((x) => /undefined|NaN|null/.test(x)).length, '| statuses:', JSON.stringify(all('SELECT status, count(*) AS c FROM posted_events GROUP BY status').map((r) => `${r.status} ${r.c}`)));
const edits = all("SELECT sent_at FROM posted_events WHERE kind LIKE 'board%' ORDER BY sent_at").map((r) => r.sent_at), gaps = edits.slice(1).map((x, i) => x - edits[i]);
console.log('scores board: edits', edits.length, 'shortest gap', Math.min(...gaps)); 
const ips = all("SELECT stats FROM results WHERE event_id='401878744'")[0]; console.log('Ipswich shots in the results row:', JSON.parse(ips.stats).home.totalShots, '| full-time message says 13:', texts.some((x) => x.includes('Full-time: Ipswich') && />13<\/td><td align="center">Shots/.test(x)));
console.log('line-ups, minutes before kick-off:', JSON.stringify(stat(matches.map((m) => Math.round((m.kickoff_utc - all(`SELECT sent_at FROM posted_events WHERE event_key='${m.event_id}:lineup'`)[0].sent_at) / 6) / 10))));
