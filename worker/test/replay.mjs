// Replays finished matches from data/samples through the real Worker code, minute by minute.
// ESPN, the database and Telegram are stand-ins on this PC: nothing leaves the machine.
// Usage: node test/replay.mjs <league> <eventId> [--live-mock] [--quiet]     node test/replay.mjs all [part/parts]
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { runLeague, runSummary } from '../src/core.js';
import { flush } from '../src/sender.js';
import { firstReport } from '../src/control.js';
import { momentLines, order } from '../src/format.js';
import { styleGuard } from './style_rule.mjs';
import { watch } from '../src/watch.js';

const DIR = path.join(import.meta.dirname, '..', '..', 'data', 'samples');
const read = (f) => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
const MIGRATION = fs.readdirSync(path.join(import.meta.dirname, '..', 'migrations')).sort().map((f) => fs.readFileSync(path.join(import.meta.dirname, '..', 'migrations', f), 'utf8')).join('\n');
const SETTINGS = fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'config', 'settings.sql'), 'utf8');

export function fakeD1(onCall = () => {}) {
  const db = new DatabaseSync(':memory:');
  db.exec(MIGRATION); db.exec(SETTINGS);
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    exec() { const s = db.prepare(sql); return /^\s*SELECT|RETURNING/i.test(sql) ? { results: s.all(...args) } : (s.run(...args), { results: [] }); },
    async all() { onCall(); return this.exec(); }, async run() { onCall(); return this.exec(); }, async first() { onCall(); return this.exec().results[0] ?? null; },
  });
  return { raw: db, prepare: (s) => stmt(s), async batch(list) { onCall(); db.exec('BEGIN'); try { const r = list.map((s) => s.exec()); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } } };
}

// A stand-in Telegram that keeps the messages, and refuses more than 20 calls a minute per bot like the real one.
export function fakeTelegram(clock, { refuse = () => null } = {}) {
  const t = { shown: new Map(), calls: [], refused: 0, owner: [], id: 100 };
  t.handle = (url, body) => {
    const method = url.split('/').pop(), bot = url.split('/bot')[1].split('/')[0], now = clock();
    if (body.chat_id === 'OWNER' && method !== 'forwardMessage') { t.owner.push(body.text); styleGuard(body.text); return { ok: true, result: { message_id: 1 } }; }
    if (method === 'forwardMessage') { // the existence check: a bot sees only its own messages
      const bad = refuse(method, body, t), m = t.shown.get(body.message_id);
      return bad || (m && (m.bot === undefined || m.bot === bot) ? { ok: false, error_code: 403, description: "Forbidden: bot can't initiate conversation with a user" } : { ok: false, error_code: 400, description: 'Bad Request: message to forward not found' });
    }
    const bad = refuse(method, body, t) || (t.calls.filter((c) => c.bot === bot && now - c.now < 60).length >= 20 ? { ok: false, error_code: 429, description: 'Too Many Requests', parameters: { retry_after: 30 } } : null);
    if (bad) { t.refused++; return bad; }
    if (method === 'answerCallbackQuery') { t.calls.push({ bot, now, method, ...body }); return { ok: true, result: true }; }
    if (method === 'pinChatMessage') { t.calls.push({ bot, now, method, ...body }); return t.shown.has(body.message_id) ? { ok: true, result: true } : { ok: false, error_code: 400, description: 'Bad Request: message to pin not found' }; }
    const text = body.text ?? body.rich_message.html; styleGuard(text);
    t.calls.push({ bot, now, method, text, ...body });
    if (method === 'editMessageText') {
      if (!t.shown.has(body.message_id)) return { ok: false, error_code: 400, description: 'Bad Request: message to edit not found' };
      if (t.shown.get(body.message_id).text === text) return { ok: false, error_code: 400, description: 'Bad Request: message is not modified' };
      t.shown.get(body.message_id).text = text;
      return { ok: true, result: { message_id: body.message_id } };
    }
    t.shown.set(++t.id, { bot, thread: body.message_thread_id, text, reply: body.reply_parameters?.message_id });
    return { ok: true, result: { message_id: t.id } };
  };
  return t;
}

// What ESPN would have shown for a finished match at any moment. Also used by scripts/replay_show.js.
export function simulate(league, id, { mutate } = {}) {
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
  let now = 0;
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
  return { full, marks, setNow: (x) => { now = x; }, board, summary };
}

// blocked(now, marks): true while ESPN answers 403 on both addresses.
export async function replay(league, id, { live = false, mutate, refuse, onMinute, report, table, blocked = () => false } = {}) {
  const { full, marks, setNow, board, summary } = simulate(league, id, { mutate });
  const counts = { board: 0, summary: 0, maxSubrequests: 0 };
  let sub = 0, t2 = 0;
  // Each run has its own subrequest count, like separate Worker runs.
  const run = async (fn) => { const outer = sub; sub = 0; const r = await fn(); counts.maxSubrequests = Math.max(counts.maxSubrequests, sub); sub = outer + 1; return r; };
  const telegram = fakeTelegram(() => t2, { refuse });
  globalThis.fetch = async (url, init) => {
    sub++;
    const json = (o) => new Response(JSON.stringify(o));
    if (url.includes('espn.com') && blocked(t2, marks)) return new Response('', { status: 403 });
    if (url.includes('/scoreboard')) { counts.board++; return json(board()); }
    if (url.includes('/summary')) { counts.summary++; return json(summary()); }
    if (url.startsWith('https://api.telegram.org/') && live) return json(telegram.handle(url, JSON.parse(init.body)));
    throw new Error('blocked fetch');
  };
  const env = { DB: fakeD1(() => sub++), DRY_RUN: live ? 'false' : 'true', TG_GROUP_ID: 'GROUP', TG_OWNER_CHAT_ID: 'OWNER', TG_TOKEN_GENERAL: 'general', TG_TOKEN_EPL: 'league', TG_TOKEN_LALIGA: 'league', TG_TOKEN_SERIEA: 'league', TG_TOKEN_BUNDESLIGA: 'league', TG_TOKEN_LIGUE1: 'league' };
  if (table) env.DB.raw.prepare('INSERT INTO tables VALUES (?,?,0)').run(league, JSON.stringify(table(full)));
  if (report) env.DB.raw.prepare("INSERT INTO settings VALUES ('report:first', ?)").run(id);
  const log = console.log, err = console.error; const errors = [];
  console.log = () => {}; console.error = (x) => errors.push(x);
  let idleEspn = 0; const memory = {}, alerts = []; // memory: what the Clock keeps for the alerts and for gaps
  // Like the Clock: every 30 seconds while the match is live, every minute otherwise.
  for (let now = Math.floor(marks.ko - 100 * 60), step = 60; now < marks.ft + 40 * 60; now += step) {
    setNow(now); t2 = now;
    const b = counts.board + counts.summary;
    await onMinute?.(env, now, marks, telegram);
    const io = { now: () => t2, sleep: async (ms) => { t2 += ms / 1000; } };
    const r = await run(() => runLeague(env, league, now, {
      summary: (x) => run(() => runSummary(env, x, now)),
      kick: (l) => run(() => drain(env, l, io, now + step - 1, run)),
      report: (x) => run(() => firstReport(env, x, { r: 1, w: 1 }, now)),
    }, memory[league]?.live ? memory[league].ok : 0));
    alerts.push(...watch(memory, { [league]: r }, now, []).map(([, text, once]) => ({ now, text, once })));
    step = r.live ? 30 : 60;
    if (r.state === 'idle') idleEspn += counts.board + counts.summary - b;
  }
  console.log = log; console.error = err;
  const all = (q) => env.DB.raw.prepare(q).all();
  const sent = all('SELECT * FROM sent_log ORDER BY id'), log2 = all('SELECT * FROM dry_run_log ORDER BY id');
  for (const x of [...sent, ...log2]) styleGuard(x.text);
  return { alerts, marks, counts, errors, idleEspn, telegram, full, env, log: all('SELECT * FROM dry_run_log ORDER BY id'), match: all('SELECT * FROM matches')[0], result: all('SELECT * FROM results')[0], sent, posted: all('SELECT * FROM posted_events') };
}

// Acts like the Sender alarm: run again after the wait it asks for, until the given time.
export async function drain(env, league, io, until, run = (f) => f()) {
  for (let i = 0; i < 100; i++) {
    const next = await run(() => flush(env, league, io));
    if (next === null || io.now() + next > until) return;
    await io.sleep(next * 1000);
  }
  throw new Error('sender never stops');
}
// What a member finally sees for each posted key: the last text written to it.
export function finalTexts(rows) {
  const shown = new Map();
  for (const x of rows) if (x.action !== 'edit') shown.set(x.event_key, x.text); else shown.set(x.target ?? x.event_key.replace(/:e\d+(?=@live$|$)/, ''), x.text);
  return shown;
}

// Looks at one topic's messages in the order they arrived and lists anything out of place.
export function orderProblems(messages) {
  const bad = []; let ht = false, ft = false;
  for (const { text } of messages) {
    if (text.includes('⏸ Half-time')) ht = true;
    if (text.includes('🏁 Full-time')) ft = true;
    if (!text.includes('🎙')) continue;
    const mins = momentLines(text).map((l) => order({ d: l }));
    if (!mins.length || text.split('🎙').length !== 2) bad.push('key moments without one header');
    if (ft) bad.push('key moments after full-time');
    if (ht && mins.some((x) => x <= 4598)) bad.push('first-half moments after half-time');
    if (!ht && mins.some((x) => x > 4598)) bad.push('second-half moments before half-time');
    if (mins.some((x, i) => x < mins[i - 1])) bad.push('key moments not in minute order');
  }
  return [...new Set(bad)];
}

const [a, b] = import.meta.main ? process.argv.slice(2) : [];
if (a === 'all') {
  if (!fs.existsSync(DIR)) { console.log('(skipped: no data/samples)'); process.exit(0); }
  let bad = 0, most = 0, calls = 0;
  const [part, parts] = b ? b.split('/').map(Number) : [1, 1]; // "2/4" = the second of four parts, so parts can run side by side
  const files = fs.readdirSync(DIR).filter((x) => /_summary_/.test(x)).filter((_, i) => i % parts === part - 1);
  if (!files.length) throw new Error('no matches to replay');
  for (const f of files) {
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
    // Big events are posted twice: main topic and live topic.
    if (n('goal') !== 2 * (real.length + deleted)) issues.push(`goal posts ${n('goal')}/${2 * (real.length + deleted)}`);
    if (n('goal_off') !== 2 * deleted) issues.push(`ruled out ${n('goal_off')}/${2 * deleted}`);
    for (const k of ['kickoff', 'halftime', 'fulltime']) if (n(k) !== 2) issues.push(`${k} ${n(k)}`);
    if (n('lineup') !== 1) issues.push(`lineup ${n('lineup')}`);
    if (n('red') !== 2 * r.full.keyEvents.filter((k) => k.type.text === 'Red Card').length) issues.push('reds');
    if (r.match.status !== 'done') issues.push('status ' + r.match.status);
    if (r.errors.length) issues.push(r.errors[0]);
    if (r.idleEspn) issues.push('ESPN called while idle');
    if (new Set(posts.map((p) => p.thread + p.text)).size !== posts.length) issues.push('repeated text');

    // The same match again, really "sending" to the stand-in Telegram.
    const v = await replay(l, id, { live: true });
    const want = finalTexts(r.log), got = new Map();
    for (const p of v.posted) if (p.status === 'sent' && !p.kind.endsWith('_edit')) got.set(p.event_key, v.telegram.shown.get(p.telegram_message_id));
    for (const [k, text] of want) {
      if (/:km:/.test(k)) continue; // key moments may be joined
      if (got.get(k)?.text !== text) issues.push(`group shows wrong text for ${k}`);
      if (k.endsWith('@live')) {
        if (got.get(k)?.thread === got.get(k.slice(0, -5))?.thread) issues.push(`${k} in the wrong topic`);
      }
    }
    for (const [k, m] of got) if (/:off/.test(k) && m.reply !== v.posted.find((p) => p.event_key === k.replace(':off', ''))?.telegram_message_id) issues.push(`${k} does not answer its goal`);
    const lines = (list) => list.filter((x) => x.includes('🎙')).flatMap((x) => x.split('\n').slice(1)).sort().join('\n');
    const inLive = [...v.telegram.shown.values()].filter((x) => x.thread && x.thread !== got.get(`${id}:lineup`)?.thread);
    issues.push(...orderProblems(inLive), ...orderProblems(r.log.filter((x) => x.thread.startsWith('live') && x.action === 'post')));
    const teams = r.match, shownAll = [...v.telegram.shown.values()].map((x) => x.text).join('\n');
    for (const t of ['home', 'away']) if (teams[t] !== teams[`${t}_short`] && !teams[`${t}_short`].includes(teams[t]) && shownAll.replaceAll(teams.venue, '').includes(teams[t])) issues.push(`full name ${teams[t]} shown`);
    if (r.result.home !== teams.home || /undefined|null|NaN/.test(shownAll)) issues.push('bad name or value');
    if (![...got.values()].filter((x) => x.text.includes('⏸ Half-time')).every((x) => x.text.includes('Possession'))) issues.push('half-time without stats');
    const heads = [...shownAll.matchAll(/<table[^>]*><tr><th[^>]*>(.*?)<\/th><th><\/th><th[^>]*>(.*?)<\/th>/g)];
    if (!heads.length || heads.some((h) => !/^[A-Z][A-Z0-9]{2}$/.test(h[1]) || !/^[A-Z][A-Z0-9]{2}$/.test(h[2]) || h[1] === h[2])) issues.push('table headers are not two different 3-character codes');
    // Only tags Telegram knows, and no loose & or <.
    if (/<(?!\/?(?:b|s|h3|h4|p|ul|li|table|tr|th|td|details|summary|blockquote|br)\b)|&(?!amp;|lt;|gt;)/.test(shownAll)) issues.push('text not escaped');
    if (lines(r.log.map((x) => x.text)) !== lines([...v.telegram.shown.values()].map((x) => x.text))) issues.push('key moments lost or repeated');
    if (v.telegram.refused) issues.push(`${v.telegram.refused} refused for speed`);
    if (v.errors.length) issues.push(v.errors[0]);
    if (v.counts.maxSubrequests > 45) issues.push('subrequests ' + v.counts.maxSubrequests);
    most = Math.max(most, v.counts.maxSubrequests); calls += v.telegram.calls.length;

    if (issues.length) bad++;
    console.log(f.slice(0, -5), issues.length ? 'PROBLEM ' + [...new Set(issues)].slice(0, 5).join(', ') : 'ok', `| Telegram calls ${v.telegram.calls.length}`);
  }
  console.log(`Telegram calls per match: ${Math.round(calls / files.length)} on average. Most subrequests in one run: ${most}`);
  console.log(bad ? `${bad} with problems` : 'all ok');
  if (bad) process.exitCode = 1;
} else if (a) {
  const r = await replay(a, b, { live: process.argv.includes('--live-mock') });
  for (const x of r.log) console.log(`${x.time.slice(11, 16)} [${x.thread}] ${x.action}${x.target ? ' of ' + x.target.split(':').slice(1).join(':') : ''}\n${x.text}\n`);
  for (const x of r.sent) console.log(`${x.time.slice(11, 19)} [${x.thread}] ${x.kind} #${x.message_id}\n${x.text}\n`);
  console.log(r.counts, r.errors, 'result:', r.result);
}
