// Pure match logic: no network, no database. Takes a match and fresh ESPN data, changes the match, returns message operations.
import { isCup } from './competitions.js';
import * as F from './format.js';
import { isBig } from './table.js';

const FALLBACK = 110;    // seconds half-time and full-time wait for ESPN's details before they are posted without them
const GAP = 120;         // without good data for this long, goals and red cards found afterwards are marked late
const QUIET_AFTER = 900; // seconds of match time: older events are remembered but not posted (late start, outage)
// All rules count seconds, never checks, because the time between two checks changes (30 s live, 60 s otherwise).
const HOT = 170;         // after a goal, red card, half-time or full-time the details are read at every check for this long
const GONE = 170;        // a goal missing from the board for this long without a VAR text is removed
const RED_GONE = 55;     // the same for a red card
const READ_EVERY = 55;   // routine reading of one live match
const MOMENTS_GAP = 85;  // at least this long between two ordinary key-moment messages of one match
const HELD = 20;         // a Live copy that never got its details goes out at the next check
const LINES = 5;         // lines per key-moment message; more lines make a second message
const hot = (S, now) => (S.hot || 0) > now;
export const fresh = (s) => ({ n: 0, goals: [], reds: [], seen: [], ...s });
const op = (kind, action, key, text, o = {}) => ({ kind, action, key, text, topic: 'main', ...o });
const count = (S, t) => S.goals.filter((g) => !g.off && g.t === t).length;
const tally = (S) => [count(S, 'home'), count(S, 'away')];

// Active formatting options for the current engine call (guarantees old vs new comparisons always match).
let _fmt = {};
const renderGoal = (m, g) => F.goal(m, g, _fmt);
const renderRed = (m, r) => F.red(m, r, _fmt);
function withFmt(opts, fn) {
  const prev = _fmt;
  _fmt = opts || {};
  try { return fn(); } finally { _fmt = prev; }
}

// Re-renders a posted item after a change and returns an edit only if its text really differs.
function editIfChanged(m, item, before, render, key, kind) {
  const after = render(m, item);
  if (item.q || after === before) return [];
  item.e = (item.e || 0) + 1;
  return [op(kind + '_edit', 'edit', `${key}:e${item.e}`, after, { target: key, at: F.order(item), mark: item.lt, solo: item.h && 1 })];
}
const goalKey = (m, g) => `${m.event_id}:goal:${g.n}`;
const redKey = (m, r) => `${m.event_id}:red:${r.k}`;

// --- the Live topic's order. Goals and red cards go to the main topic at once. Their Live copy is held (item.h) until
// this check's summary has been read, so older key moments can go out first. S.last is the newest thing shown in Live.
const position = (a, b) => a.at - b.at || (a.w && b.w ? a.w - b.w : 0) || (a.i || 0) - (b.i || 0);
const isLate = (S, x) => !!S.last && (x.at < S.last.at || (x.at === S.last.at && !!x.w && !!S.last.w && x.w < S.last.w));
const shown = (S, x) => { if (!S.last || position(x, S.last) > 0) S.last = { at: x.at, ...(x.w && { w: x.w }) }; };
const heldItems = (S) => [...S.goals.filter((g) => g.h).map((item) => ({ kind: 'goal', item })), ...S.reds.filter((r) => r.h).map((item) => ({ kind: 'red', item }))]
  .map((x) => ({ ...x, at: F.order(x.item), w: x.item.w, i: 1e9 }));
function release(m, S, x) {
  const { kind, item } = x;
  delete item.h;
  if (item.gl || isLate(S, x)) item.lt = 1;
  shown(S, x);
  const text = kind === 'goal' ? renderGoal(m, item) : renderRed(m, item), key = kind === 'goal' ? goalKey(m, item) : redKey(m, item);
  return op(kind, 'post', `${key}@live`, (item.lt ? F.LATE : '') + text, { topic: 'live', solo: 1, at: x.at });
}
// Without details (ESPN failed): the Live copies go out as they are.
export const releaseLive = (m, now, age = 0, opts = {}) => withFmt(opts, () => heldItems(m.state).filter((x) => now - x.item.h >= age).sort(position).map((x) => release(m, m.state, x)));

// Notes for later audits, saved by commit(): when ESPN first showed a goal, in which source.
function note(m, S, now, source, key, x) {
  const k = source[0] + key;
  if ((S.fs ??= []).includes(k)) return;
  S.fs.push(k);
  (m.notes ??= []).push({ at: now, source, clock: m.clock || null, ...x });
}

const byMinute = (a, b) => F.order(a) - F.order(b) || (a.n || 0) - (b.n || 0);

// Half-time and full-time wait for the summary, so the last key moments of the half can go out before them.
function postHalfTime(m, S) {
  delete S.htWait;
  const text = F.halfTime(m, S, _fmt);
  S.htText = hash(text);
  return op('halftime', 'post', `${m.event_id}:ht`, text, { rich: true, at: F.HALF });
}
function postFullTime(m, S) {
  delete S.ftWait;
  const text = F.fullTime(m, S, _fmt);
  S.ftText = hash(text);
  return op('fulltime', 'post', `${m.event_id}:ft`, text, { rich: true, at: 1e6 });
}

function ruleOut(m, S, g, why, now) {
  const before = renderGoal(m, g);
  g.off = 1; g.why = why; g.offAt = now; g.o = tally(S);
  m.home_score = Math.min(m.home_score, g.o[0]); m.away_score = Math.min(m.away_score, g.o[1]);
  if (g.q) return [];
  // Live messages that already showed the score with this goal get a corrected header.
  const wrong = (S.km || []).filter((k) => k.g.includes(g.n)).map((k) => {
    const left = S.goals.filter((x) => !x.off && k.g.includes(x.n));
    k.e = (k.e || 0) + 1;
    return op('moments_edit', 'edit', `${k.k}:e${k.e}`, F.momentsHeader(m, ['home', 'away'].map((t) => left.filter((x) => x.t === t).length)), { target: k.k, topic: 'live', at: F.order(g) });
  });
  return [...wrong, op('goal_off', 'reply', `${goalKey(m, g)}:off`, F.goalOff(m, g, _fmt), { target: goalKey(m, g), at: F.order(g) }), ...editIfChanged(m, g, before, renderGoal, goalKey(m, g), 'goal')];
}

// Big moments go to the General topic, at most one per match and type. Each is drawn again whenever the goal or card
// behind it changes, so a new scorer name or a VAR decision becomes an edit.
const IMPORTANCE = { late: 0, hat: 0, comeback: 0, upset: 0, shootout: 0, equaliser: 1, red: 2 }; // lower goes first and may use more of the hourly limit
function bigMoments(m, S) {
  const ops = [], kept = (S.big ??= {});
  const key = (type) => `${m.event_id}:big:${type}`, o = (prio) => ({ league: 'general', topic: 'general', prio, at: 2e6 });
  const source = (b) => (b.n ? S.goals.find((g) => g.n === b.n) : b.r ? S.reds.find((r) => r.k === b.r) : { t: b.t, down: b.down });
  const add = (kind, x, prio = IMPORTANCE[kind]) => {
    // After a ruled-out goal, one real one of the same type may still follow.
    const type = kept[kind] && source(kept[kind]).off ? `${kind}2` : kind;
    if (kept[type] || x.q || x.off) return;
    const text = F.big(m, S, kind, x, _fmt);
    kept[type] = { n: x.n ?? null, r: x.k ?? null, t: x.t, down: x.down, h: hash(text) };
    ops.push(op('big', 'post', key(type), (x.gl ? F.LATE : '') + text, { ...o(prio), ...(x.gl && { late: 1 }) }));
  };
  for (const g of [...S.goals].sort(byMinute)) {
    const [my, their] = g.t === 'home' ? g.s : [g.s[1], g.s[0]];
    if (F.order(g) >= 8000 && my === their) add('equaliser', g);
    if (F.order(g) >= 8000 && my === their + 1) add('late', g);
    if (g.id && !g.og && !g.off && S.goals.filter((x) => x.id === g.id && !x.og && !x.off && byMinute(x, g) <= 0).length === 3) add('hat', g);
  }
  if (isBig(...(S.rk || []))) for (const r of S.reds) add('red', r);
  if (m.status === 'ft' && S.ftText) {
    const score = { home: m.home_score, away: m.away_score }, other = { home: 'away', away: 'home' };
    for (const [i, t] of ['home', 'away'].entries()) {
      const diff = score[t] - score[other[t]];
      if (S.rk?.[i] === 1 && diff <= 0) add('leader', { t }, diff < 0 ? 1 : 2);
      const now = { home: 0, away: 0 };
      let down = null;
      for (const g of S.goals.filter((x) => !x.off).sort(byMinute)) { now[g.t]++; if (now[other[t]] - now[t] >= 2) down = [now.home, now.away]; }
      if (down && diff >= 0) add('comeback', { t, down });
    }
    if (S.pen && S.pen[0] !== S.pen[1]) {
      add('shootout', { t: S.pen[0] > S.pen[1] ? 'home' : 'away' });
    }
    if (isCup(m.league) && Array.isArray(S.top) && S.leg !== 1) {
      let win = null;
      if (S.pen && S.pen[0] !== S.pen[1]) win = S.pen[0] > S.pen[1] ? 'home' : 'away';
      else if (S.leg === 2) {
        if (S.agg && S.agg[0] !== S.agg[1]) win = S.agg[0] > S.agg[1] ? 'home' : 'away';
        else if (S.winner) win = S.winner;
      } else if (m.home_score !== m.away_score) {
        win = m.home_score > m.away_score ? 'home' : 'away';
      }
      if (win === 'home' && !S.top[0] && S.top[1]) add('upset', { t: 'home' });
      else if (win === 'away' && !S.top[1] && S.top[0]) add('upset', { t: 'away' });
    }
  }
  for (const [type, b] of Object.entries(kept)) {
    const text = F.big(m, S, type.replace('2', ''), source(b), _fmt), h = hash(text);
    if (h === b.h) continue;
    b.h = h; b.e = (b.e || 0) + 1;
    ops.push(op('big_edit', 'edit', `${key(type)}:e${b.e}`, text, { target: key(type), ...o(1) }));
  }
  return ops;
}

const PHASES = { pre: 0, live: 1, ht: 1, ft: 3 };
// gap: seconds since the last good board of a match that was already being followed (0: unknown). What happened in a gap
// is posted once, in order and with the late sign, however old it is.
export function applyBoard(m, ev, now, gap = 0, opts = {}) {
  return withFmt(opts, () => _applyBoard(m, ev, now, gap));
}
function _applyBoard(m, ev, now, gap = 0) {
  const S = m.state, missed = gap >= GAP, quietAfter = QUIET_AFTER + (missed ? gap : 0);
  const ops = [];
  m.clock = ev.display;
  m.venue = ev.venue || m.venue; m.home_short = ev.homeShort || m.home_short; m.away_short = ev.awayShort || m.away_short;
  if (/POSTPONED|CANCELED|CANCELLED|ABANDONED/.test(ev.name)) {
    const what = /ABANDONED/.test(ev.name) ? 'Abandoned' : /POSTPONED/.test(ev.name) ? 'Postponed' : 'Cancelled';
    m.status = 'off';
    return [op('notice', 'post', `${m.event_id}:off`, F.notice(m, what))];
  }
  if (ev.leg) S.leg = ev.leg;
  if (ev.agg) S.agg = ev.agg;
  if (ev.round) S.round = ev.round;
  if (ev.pen) S.pen = ev.pen;
  if (ev.winner) S.winner = ev.winner;
  const liveIn = ev.state === 'in';
  const isPen = liveIn && (/SHOOTOUT/i.test(ev.name) || ev.period === 5);
  const isEtHt = liveIn && (/HALFTIME.*(ET|EXTRA)|EXTRA.*HALFTIME/i.test(ev.name) || (/HALFTIME/i.test(ev.name) && (ev.period === 3 || ev.period === 4)));
  const isEndReg = liveIn && /END_OF_REGULATION/i.test(ev.name);
  const isEt = liveIn && !isEtHt && !isPen && !isEndReg && (/EXTRA_TIME|OVERTIME/i.test(ev.name) || ev.period === 3 || ev.period === 4);
  const phase = ev.state === 'post' ? 'ft' : liveIn ? (/HALFTIME/.test(ev.name) && !isEtHt ? 'ht' : 'live') : 'pre';
  if (phase === 'pre') { if (m.status === 'pre') m.kickoff_utc = ev.kickoff; return ops; }
  const first = m.status === 'pre';
  const late = ev.clock > 600;

  if (first && !late && phase === 'live') {
    ops.push(op('kickoff', 'post', `${m.event_id}:ko`, F.kickoff(m, _fmt), { at: -1 }));
  }
  if (isEndReg) S.ft90 ??= [ev.homeScore, ev.awayScore];
  if ((isEt || isEtHt) && !S.et) {
    S.et = 1;
    // Only capture the 90-minute score from the board if we caught the start of extra time before any ET goals.
    const atEtStart = isEt && ev.period === 3 && (ev.clock || 0) <= 5460 && !ev.details.some((d) => d.goal && F.order(d) > 9090);
    if (atEtStart) S.ft90 ??= [ev.homeScore, ev.awayScore];
  }
  if (isEt && !S.etStart && (ev.period === 3 || /FIRST_HALF_EXTRA|EXTRA_TIME/i.test(ev.name))) {
    S.etStart = 1;
    ops.push(op('et_start', 'post', `${m.event_id}:et`, F.etStart(m, _fmt), { at: 9090 }));
  }
  if (isEtHt && !S.etHt) {
    S.etHt = 1;
    ops.push(op('et_ht', 'post', `${m.event_id}:etht`, F.etHalfTime(m), { at: 10590 }));
  }
  if (isPen) {
    if (!S.penStart) { S.penStart = 1; ops.push(op('pen_start', 'post', `${m.event_id}:penstart`, F.penStart(m), { at: 12090 })); }
    S.hot = now + HOT; S.due = now;
  }
  if (first) S.due = now + 85;
  ops.push(...releaseLive(m, now, HELD));

  // Seen for the first time after a gap: late, unless it happened just now. The clock stands still in stoppage time and at the breaks.
  const isMissed = (d) => missed && !(phase === 'live' && ev.clock - d.v < 60 && !/\+/.test(d.d));
  const lateOp = (x) => (x.gl ? { late: 1 } : {}), lateSign = (x) => (x.gl ? F.LATE : '');

  // --- goals
  const D = ev.details.filter((d) => d.goal);
  if (ev.homeScore + ev.awayScore) note(m, S, now, 'scoreboard', `${ev.homeScore}-${ev.awayScore}`, { text: `score ${ev.homeScore}-${ev.awayScore}` });
  for (const d of D) note(m, S, now, 'scoreboard', `${d.t}${d.id}:${d.v}`, { minute: d.d, player: d.name, text: 'goal' });
  const active = S.goals.filter((g) => !g.off);
  const usedD = new Set(), usedG = new Set();
  const tests = [
    (d, g) => d.id === g.id && d.v === g.v && d.d === g.d,
    (d, g) => d.id !== null && d.id === g.id && Math.abs(d.v - g.v) <= 240,
    (d, g) => !g.id,
    (d, g) => Math.abs(d.v - g.v) <= 120,
  ];
  for (const test of tests) for (const d of D) {
    if (usedD.has(d)) continue;
    const g = active.find((x) => !usedG.has(x) && x.t === d.t && test(d, x));
    if (!g) continue;
    usedD.add(d); usedG.add(g);
    const before = renderGoal(m, g);
    if (d.id && d.id !== g.id) { g.id = d.id; g.name = d.name; delete g.as; delete g.how; delete g.k; S.hot = now + HOT; S.due = now; }
    else if (d.id && d.name) g.name = d.name;
    g.v = d.v; g.d = d.d; g.og = d.og; g.pen = d.pen; delete g.miss;
    ops.push(...editIfChanged(m, g, before, renderGoal, goalKey(m, g), 'goal'));
  }
  const score = { home: ev.homeScore, away: ev.awayScore };
  const recentOff = (t, d) => S.goals.some((g) => g.off && g.t === t && now - g.offAt < 200 && (!d || (g.id === d.id && Math.abs(g.v - d.v) <= 240)));
  const oldOff = (d) => S.goals.some((g) => g.off && g.t === d.t && g.id === d.id && Math.abs(g.v - d.v) <= 240);
  const add = (d) => {
    const g = { n: ++S.n, t: d.t, id: d.id, name: d.name, v: d.v, d: d.d, og: d.og, pen: d.pen, at: now };
    S.goals.push(g);
    g.s = tally(S);
    if (ev.clock - d.v > quietAfter) { g.q = 1; return; }
    if (isMissed(d)) g.gl = 1;
    g.h = now;
    ops.push(op('goal', 'post', goalKey(m, g), lateSign(g) + renderGoal(m, g), { at: F.order(g), solo: 1, ...lateOp(g) }));
    S.hot = now + HOT; S.due = now;
  };
  for (const d of D.filter((x) => !usedD.has(x)).sort(byMinute)) {
    if (recentOff(d.t, d)) continue;                                  // the board is still catching up with VAR
    if (oldOff(d) && count(S, d.t) >= score[d.t]) continue;
    add(d);
  }
  for (const t of ['home', 'away']) {
    // The score moved before ESPN listed the scorer: post now, fill the name in later.
    while (count(S, t) < score[t] && !recentOff(t)) add({ t, id: null, name: null, v: ev.clock, d: ev.display, og: 0, pen: 0 });
    // The score went down: look for the VAR text first, give up waiting after 3 minutes.
    const gone = active.filter((g) => g.t === t && !g.off && !usedG.has(g)).reverse();
    for (const g of gone) {
      if (count(S, t) <= score[t]) break;
      g.miss ??= now; S.hot = now + HOT; S.due = now;
      if (now - g.miss >= GONE) ops.push(...ruleOut(m, S, g, 'gone', now));
    }
  }
  // ESPN sometimes lists a goal before it raises the score, and lowers the score after we already took a goal off.
  const real = tally(S), settling = (t) => S.goals.some((g) => g.t === t && !g.off && !g.miss && now - (g.at || 0) < 120);
  const [hs, as] = ['home', 'away'].map((t, i) => (recentOff(t) ? Math.min(score[t], real[i]) : settling(t) ? Math.max(score[t], real[i]) : score[t]));
  m.home_score = hs; m.away_score = as;

  // --- red cards
  const R = ev.details.filter((d) => d.red);
  const usedR = new Set();
  for (const d of R.sort(byMinute)) {
    let r = S.reds.find((x) => !usedR.has(x) && x.t === d.t && (d.id ? x.id === d.id || (!x.id && Math.abs(x.v - d.v) <= 120) : Math.abs(x.v - d.v) <= 120));
    if (r) {
      const before = renderRed(m, r);
      usedR.add(r); delete r.miss;
      if (d.id) { r.id = d.id; r.name = d.name; }
      r.d = d.d; r.v = d.v;
      ops.push(...editIfChanged(m, r, before, renderRed, redKey(m, r), 'red'));
      continue;
    }
    r = { k: d.id || `x${d.v}`, t: d.t, id: d.id, name: d.name, v: d.v, d: d.d, s: ['home', 'away'].map((t) => S.goals.filter((g) => !g.off && g.t === t && F.order(g) <= F.order(d)).length) };
    S.reds.push(r); usedR.add(r);
    if (ev.clock - d.v > quietAfter) { r.q = 1; continue; }
    if (isMissed(d)) r.gl = 1;
    r.h = now;
    ops.push(op('red', 'post', redKey(m, r), lateSign(r) + renderRed(m, r), { at: F.order(r), solo: 1, ...lateOp(r) }));
    S.hot = now + HOT; S.due = now;
  }
  for (const r of S.reds) {
    if (r.off || usedR.has(r)) continue;
    r.miss ??= now;
    if (now - r.miss < RED_GONE) continue;
    const before = renderRed(m, r);
    r.off = 1;
    if (!r.q) ops.push(op('red_off', 'reply', `${redKey(m, r)}:off`, F.redOff(m, r), { target: redKey(m, r), at: F.order(r) }));
    ops.push(...editIfChanged(m, r, before, renderRed, redKey(m, r), 'red'));
  }

  // --- half-time and full-time
  if (phase === 'ht') {
    if (!S.ht) { S.htWait = now; S.due = now; S.hot = now + HOT; }
    if (m.status !== 'ft') S.ht = [ev.homeScore, ev.awayScore];
  }
  if (phase === 'ft' && !S.ftAt) {
    if (/FINAL_AET/i.test(ev.name)) { S.aet = 1; S.et = 1; }
    if (/FINAL_PEN/i.test(ev.name) && ev.pen) S.pen = ev.pen;
    S.ftAt = now; S.due = now; S.hot = now + HOT;
    if (now - m.kickoff_utc < 4 * 3600) S.ftWait = now;
  }
  if (S.htWait && now - S.htWait >= FALLBACK) ops.push(postHalfTime(m, S));
  if (S.ftWait && now - S.ftWait >= FALLBACK) ops.push(postFullTime(m, S));
  if (PHASES[phase] >= PHASES[m.status]) m.status = phase;
  if (m.status === 'ft' && now - S.ftAt > 60) ops.push(...refreshFullTime(m, S));
  else if (m.status === 'ht') ops.push(...refreshHalfTime(m, S));
  ops.push(...bigMoments(m, S));
  return ops.sort((a, b) => a.at - b.at);
}

const hash = (s) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h; };
function refreshHalfTime(m, S) {
  if (!S.htText) return [];
  const text = F.halfTime(m, S, _fmt), h = hash(text);
  if (h === S.htText) return [];
  S.htText = h; S.htE = (S.htE || 0) + 1;
  return [op('halftime_edit', 'edit', `${m.event_id}:ht:e${S.htE}`, text, { target: `${m.event_id}:ht`, rich: true, at: F.HALF })];
}
function refreshFullTime(m, S) {
  if (!S.ftText) return [];
  const text = F.fullTime(m, S, _fmt), h = hash(text);
  if (h === S.ftText) return [];
  S.ftText = h; S.ftE = (S.ftE || 0) + 1;
  return [op('fulltime_edit', 'edit', `${m.event_id}:ft:e${S.ftE}`, text, { target: `${m.event_id}:ft`, rich: true, at: 1e6 })];
}

// Which matches get a summary at this check? Up to 3, each in its own run: half-time and full-time messages that wait
// for it first, then goals and red cards, then line-ups, then whoever has waited longest.
// Routine reading for key moments: up to 3 matches a minute.
export function pickSummaries(matches, now) {
  const due = [];
  for (const m of matches) {
    const S = m.state;
    if ((S.due || 0) > now) continue;
    if (m.status === 'pre') { if (!S.lu && m.kickoff_utc - now <= 75 * 60) due.push([3, m]); }
    else if (S.htWait || S.ftWait) due.push([0, m]);
    else if (m.status === 'live') due.push([hot(S, now) ? 1 : 4, m]);
    else if (m.status === 'ht') { if (!S.htDone || hot(S, now)) due.push([2, m]); }
    else if (m.status === 'ft') due.push([2, m]);
  }
  due.sort((a, b) => a[0] - b[0] || (a[1].state.due || 0) - (b[1].state.due || 0));
  let routine = 3 - matches.filter((m) => now - (m.state.rd || 0) < 50).length;
  return due.filter(([p]) => p < 4 || routine-- > 0).map((x) => x[1]).slice(0, 3);
}
// Set before the fetch, so a failed or killed summary run cannot repeat every minute.
export function reserve(m, now) {
  const S = m.state;
  if (hot(S, now)) { S.due = now + 25; return; }
  if (m.status === 'live') S.rd = now;
  S.due = now + (m.status === 'pre' ? 110 : m.status === 'live' ? READ_EVERY : HOT);
}

const MOMENTS = {
  'Shot On Target': 6, 'Shot Off Target': 5, 'Shot Hit Woodwork': 9, 'Yellow Card': 3, Substitution: 4, 'Start Delay': 2,
  'Deleted After Review': 10, 'VAR - Referee decision cancelled': 8, 'VAR - Referee decision confirmed': 8,
};
// These never wait for the next ordinary message.
const isUrgent = (p) => isMissedPenalty(p) || p.type.startsWith('VAR') || p.type === 'Deleted After Review';
const isUpgrade = (p) => /^VAR Decision: Card upgraded/i.test(p.text);
const isMissedPenalty = (p) => /^Penalty/.test(p.type) && !/Scored/.test(p.type);
// ESPN's text, rewritten with our team names. Team names are added at the end, so call it with the match to show.
function describe(m, p, S) {
  const name = p.people[0]?.name || 'A player';
  const team = p.t ? ` (${F.teamName(m, p.t)})` : '';
  const shot = p.text.match(/(header|(?:right|left) footed shot)( from (?:(?! is | misses | hits |\.).)+)?/);
  const effort = shot ? shot[1].replace('right footed', 'right-footed').replace('left footed', 'left-footed') + (shot[2] || '') : 'effort';
  const keeper = p.text.match(/ by ([^.(]+) \(/)?.[1];
  if (isMissedPenalty(p)) return `❌ ${/Saved/.test(p.type) ? 'Penalty saved!' : 'Penalty missed!'} ${name}${team}${/Saved/.test(p.type) && keeper ? ` is denied by ${keeper}` : ''}`;
  switch (p.type) {
    case 'Shot On Target': return `🧤 ${name}${team}: ${effort}, saved${keeper ? ` by ${keeper}` : ''}`;
    case 'Shot Off Target': return /\bclose\b/.test(p.text.replace(/very close range/, '')) ? `😮 ${name}${team}: ${effort}, just wide` : null;
    case 'Shot Hit Woodwork': return `🥅 ${name}${team} hits the ${/\bbar\b/.test(p.text) ? 'bar' : 'post'}`;
    case 'Yellow Card': return `🟨 ${name}${team} is booked`;
    case 'Substitution': return p.people[1] && p.t ? `🔄 ${F.teamName(m, p.t)}: ⬆️ ${name} ⬇️ ${p.people[1].name}` : null;
    case 'Start Delay': return /\binjury\b/.test(p.text) && p.people[0] ? `🚑 ${name}${team} is down injured` : null;
    case 'Deleted After Review': return S.goals.some((g) => g.name === p.people[0]?.name && Math.abs(g.v - p.v) <= 300) ? null : `🚫 ${name}'s goal${team} is ruled out after a VAR review`;
  }
  if (p.type.startsWith('VAR')) {
    // The type name is unreliable ("cancelled" also covers goals given), so only the text counts.
    if (/^VAR Checking\b/i.test(p.text)) return null; // a check that is still going on is no decision; ESPN rewrites the line later
    const t = p.text.replace(/^VAR Decision:\s*/, '').replace(/\.$/, '');
    if (/^Goal\b/i.test(t)) { const by = p.people[0]?.name || /\(([^)]+)\)$/.exec(t)?.[1]; // Never before the goal itself has been posted.
      return by && S.goals.some((g) => !g.off && g.name === by && Math.abs(g.v - p.v) <= 300) ? `🖥 VAR: ${by}'s goal stands` : null; }
    if (/^No Goal\b|^Other/i.test(t)) return null;
    if (p.t && /^Penalty\b/i.test(t)) return `🖥 VAR: penalty to ${F.teamName(m, p.t)}`;
    if (p.t && /^No Penalty\b/i.test(t)) return `🖥 VAR: no penalty for ${F.teamName(m, p.t)}`;
    if (p.t && p.people[0] && /^No Red Card\b/i.test(t)) return `🖥 VAR: no red card for ${name}${team}`;
    if (p.t && p.people[0] && isUpgrade(p)) return `🖥 VAR: card upgraded for ${name}${team}`;
    return `🖥 VAR: ${t.charAt(0).toLowerCase() + t.slice(1)}`;
  }
  return null;
}

const upgradeOf = (p, r) => p.t === r.t && Math.abs(p.v - r.v) <= 300 && (!r.name || !p.people[0] || p.people[0].name === r.name);

export function applySummary(m, s, now, opts = {}) {
  return withFmt(opts, () => _applySummary(m, s, now));
}
function _applySummary(m, s, now) {
  const S = m.state;
  const ops = [];
  let result = null;

  if (!S.lu) {
    const ready = ['home', 'away'].every((t) => s.rosters[t]?.starters.length === 11);
    if (ready && m.status === 'pre') ops.push(op('lineup', 'post', `${m.event_id}:lineup`, F.lineups(m, s.rosters), { rich: true }));
    if (ready || m.status !== 'pre') S.lu = 1;
  }

  // --- goals: assist, missing scorer, ruled out
  const overturned = s.plays.filter((p) => p.type === 'Deleted After Review' || /\bGOAL OVERTURNED\b|\b[Gg]oal [Dd]isallowed\b/.test(p.text));
  let incomplete = false;
  for (const g of S.goals) {
    if (g.off) continue;
    const same = s.events.filter((e) => e.goal && e.t === g.t);
    const e = same.find((x) => x.v === g.v && x.d === g.d && (!g.id || x.people[0]?.id === g.id))
      || same.find((x) => x.people[0]?.id === g.id && Math.abs(x.v - g.v) <= 240)
      || (!g.id && same.find((x) => Math.abs(x.v - g.v) <= 120 && !S.goals.some((o) => o !== g && !o.off && o.id === x.people[0]?.id && o.v === x.v)));
    if (!e) {
      const hit = overturned.find((p) => (g.name ? p.people[0]?.name === g.name || p.text.includes(g.name) : p.t === g.t) && Math.abs(p.v - g.v) <= 300);
      if (hit) ops.push(...ruleOut(m, S, g, 'var', now)); else incomplete = true;
      continue;
    }
    const before = renderGoal(m, g);
    if (e.w) g.w = e.w;
    if (!g.id && e.people[0]) { g.id = e.people[0].id; g.name = e.people[0].name; g.v = e.v; g.d = e.d; g.og = e.type === 'Own Goal' ? 1 : 0; g.pen = /^Penalty/.test(e.type) ? 1 : 0; }
    const as = !g.og && !g.pen ? e.people[1]?.name : null;
    if (as) g.as = as; else delete g.as;
    const how = { 'Goal - Header': 'header', 'Goal - Volley': 'volley', 'Goal - Free-kick': 'free kick' }[e.type];
    if (how) g.how = how; else delete g.how;
    g.k ??= now;
    if (!as && !g.og && !g.pen && now - g.k < 55) incomplete = true; // keep looking for a minute in case the assist is late
    ops.push(...editIfChanged(m, g, before, renderGoal, goalKey(m, g), 'goal'));
  }
  for (const r of S.reds) {
    const e = !r.off && s.events.find((x) => x.type === 'Red Card' && x.t === r.t && (r.id ? x.people[0]?.id === r.id : Math.abs(x.v - r.v) <= 120));
    if (!e) continue;
    const before = renderRed(m, r);
    if (e.w) r.w = e.w;
    if (!r.id && e.people[0]) { r.id = e.people[0].id; r.name = e.people[0].name; }
    if (/^Second yellow card\b/.test(e.text)) r.sy = 1;
    // A VAR upgrade becomes part of the red card message instead of a separate line after it.
    if (s.plays.some((p) => isUpgrade(p) && !S.seen.includes(p.id) && upgradeOf(p, r))) r.var = 1;
    ops.push(...editIfChanged(m, r, before, renderRed, redKey(m, r), 'red'));
  }

  // --- key moments and the held Live copies, in match order
  // Nothing from a half may follow that half's half-time or full-time message, so once that is posted they are over.
  const closing = S.htWait || S.ftWait, held = heldItems(S);
  for (const e of s.events) if (e.goal) note(m, S, now, 'details', `${e.t}${e.people[0]?.id}:${e.v}`, { minute: e.d, player: e.people[0]?.name, wall: e.w, text: 'goal' });
  let lines = [];
  if (closing || m.status === 'live') {
    const latest = s.plays.reduce((a, p) => Math.max(a, p.v), 0);
    const seen = new Set(S.seen);
    // The details can show a goal before the scoreboard does. Later moments wait for that goal, at most 90 seconds.
    const missing = s.events.filter((e) => e.goal && !S.goals.some((g) => g.t === e.t && Math.abs(g.v - e.v) <= 240)).map((e) => ({ at: F.order(e), w: e.w })).sort(position)[0];
    if (missing) S.ug ??= now; else delete S.ug;
    const wait = missing && !closing && now - S.ug < 90 ? missing : null;
    for (const [i, p] of s.plays.entries()) {
      if (!(isMissedPenalty(p) || MOMENTS[p.type]) || seen.has(p.id) || p.p >= 5) continue;
      // A play that is not worth a line is looked at again every time, because ESPN often rewrites it later.
      if ((m.status === 'live' && S.ht && F.order(p) <= F.HALF) || latest - p.v > QUIET_AFTER) continue;
      if (isUpgrade(p)) {
        if (S.reds.some((r) => upgradeOf(p, r))) { S.seen.push(p.id); continue; }
        if (!closing && latest - p.v <= 180) continue; // the red card itself is about to appear: wait for it
      }
      if (!describe(m, p, S)) continue;
      const x = { ids: [p.id], at: F.order(p), w: p.w, i, d: p.d, sub: p.type === 'Substitution' ? p.t : null, urgent: isUrgent(p), p, text: (y) => describe(y, p, S) };
      if (x.at === F.HALF + 1) x.d = "46'"; // a change made during the break
      if (wait && position(x, wait) > 0) continue;
      const twin = x.sub && lines.find((y) => y.sub === x.sub && y.d === x.d);
      if (twin) { const one = twin.text; twin.text = (y) => [one(y), describe(y, p, S)].flat(); twin.ids.push(p.id); continue; }
      lines.push(x);
    }
    if (!closing && !held.length && !lines.some((x) => x.urgent) && now - (S.kmAt || 0) < MOMENTS_GAP) lines = [];
  }
  if (lines.length) S.kmAt = now;
  const first = held.length || lines.some((x) => x.urgent) ? { prio: 0 } : {}; // sent like a goal, in this order
  const live = [];
  let part = [];
  const send = () => {
    for (; part.length; part = part.slice(LINES)) {
      const some = part.slice(0, LINES), goals = S.goals.filter((g) => !g.off && !g.h), key = `${m.event_id}:km:${some.at(-1).ids.at(-1)}`;
      S.km = [...(S.km || []).slice(-9), { k: key, g: goals.map((g) => g.n) }];
      live.push(op('moments', 'post', key, F.moments(m, some, ['home', 'away'].map((t) => goals.filter((g) => g.t === t).length)), { topic: 'live', at: some[0].at, ...first }));
    }
  };
  for (const x of [...lines, ...held].sort(position)) {
    if (x.item) { send(); live.push(release(m, S, x)); continue; }
    S.seen.push(...x.ids);
    x.late = isLate(S, x); shown(S, x);
    part.push(x);
    if (!x.p.type.startsWith('VAR')) continue;
    // VAR decisions also go to the main topic, unless the penalty goal they led to is already there.
    const after = (y) => !y.q && F.order(y) >= x.at;
    if (/penalty/i.test(x.p.text) && S.goals.some((g) => g.pen && after(g))) continue;
    ops.push(op('var', 'post', `${m.event_id}:var:${x.ids[0]}`, F.varNote(m, x, tally(S), [...S.goals, ...S.reds].some((y) => after(y) && F.order(y) > x.at), _fmt), { at: x.at }));
  }
  send();
  ops.unshift(...live);

  // --- penalty shootout kicks (one message per kick in Live only, with running score)
  if (s.pen) S.pen = s.pen;
  if (s.ft90) S.ft90 = s.ft90;
  if (/FINAL_AET/i.test(s.statusName || '')) { S.aet = 1; S.et = 1; }
  if (s.shootout?.length) {
    S.kicks ??= [];
    if (!S.penStart && m.status !== 'ft') {
      S.penStart = 1;
      ops.push(op('pen_start', 'post', `${m.event_id}:penstart`, F.penStart(m), { at: 12090 }));
    }
    let ph = 0, pa = 0;
    for (const [idx, k] of s.shootout.entries()) {
      if (k.ok) { if (k.t === 'home') ph++; else pa++; }
      if (S.kicks.includes(k.id)) continue;
      S.kicks.push(k.id);
      if (m.status !== 'ft' || S.ftWait) {
        ops.push(op('pen_kick', 'post', `${m.event_id}:pen:${k.id}`, F.penKick(m, k, [ph, pa], _fmt), { topic: 'live', solo: 1, at: 12100 + idx }));
      }
    }
    if (!s.pen && (!S.pen || ph + pa > S.pen[0] + S.pen[1])) S.pen = [ph, pa];
  }

  // --- half-time and full-time stats
  const st = F.compactStats(s.stats);
  if (m.status === 'ht' && st && !S.htDone) { S.htDone = 1; S.hst = st.slice(0, 3); }
  if (S.htWait) ops.push(postHalfTime(m, S));
  else if (m.status !== 'ft') ops.push(...refreshHalfTime(m, S));
  if (m.status === 'ft') {
    if (s.ht) S.ht = s.ht;
    if (st) S.st = st;
    ops.push(...(S.ftWait ? [postFullTime(m, S)] : refreshFullTime(m, S)));
    result = makeResult(m, S, s.stats);
    if (st && !incomplete) S.hot = 0;
    S.due = hot(S, now) ? now + 25 : S.ftAt + 12 * 60;  // one last check for late scorer corrections
    if (now - S.ftAt >= 11 * 60) m.status = 'done';
  } else if (hot(S, now) && !incomplete && !S.goals.some((g) => g.miss) && (m.status !== 'ht' || S.htDone)) {
    S.hot = 0; S.due = now + READ_EVERY;
  }
  ops.push(...bigMoments(m, S));
  return { ops, result };
}

// Half an hour and two hours after full-time ESPN may have corrected something. Only edits and results, no new posts.
export function applyLate(m, s, now) {
  if (s.score) [m.home_score, m.away_score] = s.score;
  m.status = 'ft';
  const { ops, result } = applySummary(m, s, now);
  m.status = 'done';
  return { ops: ops.filter((o) => o.action !== 'post'), result };
}

export function makeResult(m, S, stats) {
  return {
    ht: S.ht || [null, null], stats: stats?.home && stats?.away ? JSON.stringify(stats) : null,
    goals: JSON.stringify(S.goals.filter((g) => !g.off).sort(byMinute)
      .map((g) => ({ minute: g.d, team: g.t, scorer: g.name, assist: g.as || null, penalty: !!g.pen, own_goal: !!g.og }))),
  };
}
