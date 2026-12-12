// Pure match logic: no network, no database. Takes a match and fresh ESPN data, changes the match, returns message operations.
import * as F from './format.js';
import { isBig } from './table.js';

const FALLBACK = 110;    // seconds half-time and full-time wait for ESPN's details before they are posted without them
const QUIET_AFTER = 900; // seconds of match time: older events are remembered but not posted (late start, outage)
export const fresh = (s) => ({ n: 0, goals: [], reds: [], seen: [], ...s });
const op = (kind, action, key, text, o = {}) => ({ kind, action, key, text, topic: 'main', ...o });
const count = (S, t) => S.goals.filter((g) => !g.off && g.t === t).length;
const tally = (S) => [count(S, 'home'), count(S, 'away')];

// Re-renders a posted item after a change and returns an edit only if its text really differs.
function editIfChanged(m, item, before, render, key, kind) {
  const after = render(m, item);
  if (item.q || after === before) return [];
  item.e = (item.e || 0) + 1;
  return [op(kind + '_edit', 'edit', `${key}:e${item.e}`, after, { target: key, at: F.order(item) })];
}
const goalKey = (m, g) => `${m.event_id}:goal:${g.n}`;
const redKey = (m, r) => `${m.event_id}:red:${r.k}`;

const byMinute = (a, b) => F.order(a) - F.order(b) || (a.n || 0) - (b.n || 0);

// Half-time and full-time wait for the summary, so the last key moments of the half can go out before them.
function postHalfTime(m, S) {
  delete S.htWait;
  const text = F.halfTime(m, S);
  S.htText = hash(text);
  return op('halftime', 'post', `${m.event_id}:ht`, text, { rich: true, at: F.HALF });
}
function postFullTime(m, S) {
  delete S.ftWait;
  const text = F.fullTime(m, S);
  S.ftText = hash(text);
  return op('fulltime', 'post', `${m.event_id}:ft`, text, { rich: true, at: 1e6 });
}

function ruleOut(m, S, g, why, now) {
  const before = F.goal(m, g);
  g.off = 1; g.why = why; g.offAt = now; g.o = tally(S);
  if (g.q) return [];
  // Live messages that already showed the score with this goal get a corrected header.
  const wrong = (S.km || []).filter((k) => k.g.includes(g.n)).map((k) => {
    const left = S.goals.filter((x) => !x.off && k.g.includes(x.n));
    k.e = (k.e || 0) + 1;
    return op('moments_edit', 'edit', `${k.k}:e${k.e}`, F.momentsHeader(m, ['home', 'away'].map((t) => left.filter((x) => x.t === t).length)), { target: k.k, topic: 'live', at: F.order(g) });
  });
  return [...wrong, op('goal_off', 'reply', `${goalKey(m, g)}:off`, F.goalOff(m, g), { target: goalKey(m, g), at: F.order(g) }), ...editIfChanged(m, g, before, F.goal, goalKey(m, g), 'goal')];
}

// Big moments go to the General topic, at most one per match and type. Each is drawn again whenever the goal or card
// behind it changes, so a new scorer name or a VAR decision becomes an edit.
const IMPORTANCE = { late: 0, hat: 0, comeback: 0, equaliser: 1, red: 2 }; // lower goes first and may use more of the hourly limit
function bigMoments(m, S) {
  const ops = [], kept = (S.big ??= {});
  const key = (type) => `${m.event_id}:big:${type}`, o = (prio) => ({ league: 'general', topic: 'general', prio, at: 2e6 });
  const source = (b) => (b.n ? S.goals.find((g) => g.n === b.n) : b.r ? S.reds.find((r) => r.k === b.r) : { t: b.t, down: b.down });
  const add = (kind, x, prio = IMPORTANCE[kind]) => {
    // After a ruled-out goal, one real one of the same type may still follow.
    const type = kept[kind] && source(kept[kind]).off ? `${kind}2` : kind;
    if (kept[type] || x.q || x.off) return;
    const text = F.big(m, S, kind, x);
    kept[type] = { n: x.n ?? null, r: x.k ?? null, t: x.t, down: x.down, h: hash(text) };
    ops.push(op('big', 'post', key(type), text, o(prio)));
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
  }
  for (const [type, b] of Object.entries(kept)) {
    const text = F.big(m, S, type.replace('2', ''), source(b)), h = hash(text);
    if (h === b.h) continue;
    b.h = h; b.e = (b.e || 0) + 1;
    ops.push(op('big_edit', 'edit', `${key(type)}:e${b.e}`, text, { target: key(type), ...o(1) }));
  }
  return ops;
}

const PHASES = { pre: 0, live: 1, ht: 1, ft: 3 };
export function applyBoard(m, ev, now) {
  const S = m.state;
  const ops = [];
  m.clock = ev.display;
  m.venue = ev.venue || m.venue; m.home_short = ev.homeShort || m.home_short; m.away_short = ev.awayShort || m.away_short;
  if (/POSTPONED|CANCELED|CANCELLED|ABANDONED/.test(ev.name)) {
    const what = /ABANDONED/.test(ev.name) ? 'Abandoned' : /POSTPONED/.test(ev.name) ? 'Postponed' : 'Cancelled';
    m.status = 'off';
    return [op('notice', 'post', `${m.event_id}:off`, F.notice(m, what))];
  }
  const phase = ev.state === 'post' ? 'ft' : ev.state === 'in' ? (/HALFTIME/.test(ev.name) ? 'ht' : 'live') : 'pre';
  if (phase === 'pre') { if (m.status === 'pre') m.kickoff_utc = ev.kickoff; return ops; }
  const first = m.status === 'pre';
  const late = ev.clock > 600;

  if (first && !late && phase === 'live') {
    ops.push(op('kickoff', 'post', `${m.event_id}:ko`, F.kickoff(m), { at: -1 }));
  }
  if (first) S.due = now + 170;

  // --- goals
  const D = ev.details.filter((d) => d.goal);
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
    const before = F.goal(m, g);
    if (d.id && d.id !== g.id) { g.id = d.id; g.name = d.name; delete g.as; delete g.how; delete g.k; S.hot = 3; S.due = now; }
    else if (d.id && d.name) g.name = d.name;
    g.v = d.v; g.d = d.d; g.og = d.og; g.pen = d.pen; delete g.miss;
    ops.push(...editIfChanged(m, g, before, F.goal, goalKey(m, g), 'goal'));
  }
  const score = { home: ev.homeScore, away: ev.awayScore };
  const recentOff = (t, d) => S.goals.some((g) => g.off && g.t === t && now - g.offAt < 200 && (!d || (g.id === d.id && Math.abs(g.v - d.v) <= 240)));
  const oldOff = (d) => S.goals.some((g) => g.off && g.t === d.t && g.id === d.id && Math.abs(g.v - d.v) <= 240);
  const add = (d) => {
    const g = { n: ++S.n, t: d.t, id: d.id, name: d.name, v: d.v, d: d.d, og: d.og, pen: d.pen };
    S.goals.push(g);
    g.s = tally(S);
    if (ev.clock - d.v > QUIET_AFTER) { g.q = 1; return; }
    ops.push(op('goal', 'post', goalKey(m, g), F.goal(m, g), { at: F.order(g) }));
    S.hot = 3; S.due = now;
  };
  for (const d of D.filter((x) => !usedD.has(x)).sort(byMinute)) {
    if (recentOff(d.t, d)) continue;                                  // the board is still catching up with VAR
    if (oldOff(d) && count(S, d.t) >= score[d.t]) continue;
    add(d);
  }
  for (const t of ['home', 'away']) {
    // The score moved before ESPN listed the scorer: post now, fill the name in later.
    while (count(S, t) < score[t] && !recentOff(t)) add({ t, id: null, name: null, v: ev.clock, d: ev.display, og: 0, pen: 0 });
    // The score went down: look for the VAR text first, give up waiting after 3 checks.
    const gone = active.filter((g) => g.t === t && !g.off && !usedG.has(g)).reverse();
    for (const g of gone) {
      if (count(S, t) <= score[t]) break;
      g.miss = (g.miss || 0) + 1; S.hot = 3; S.due = now;
      if (g.miss > 3) ops.push(...ruleOut(m, S, g, 'gone', now));
    }
  }
  m.home_score = ev.homeScore; m.away_score = ev.awayScore;

  // --- red cards
  const R = ev.details.filter((d) => d.red);
  const usedR = new Set();
  for (const d of R.sort(byMinute)) {
    let r = S.reds.find((x) => !usedR.has(x) && x.t === d.t && (d.id ? x.id === d.id || (!x.id && Math.abs(x.v - d.v) <= 120) : Math.abs(x.v - d.v) <= 120));
    if (r) {
      const before = F.red(m, r);
      usedR.add(r); delete r.miss;
      if (d.id) { r.id = d.id; r.name = d.name; }
      r.d = d.d; r.v = d.v;
      ops.push(...editIfChanged(m, r, before, F.red, redKey(m, r), 'red'));
      continue;
    }
    r = { k: d.id || `x${d.v}`, t: d.t, id: d.id, name: d.name, v: d.v, d: d.d, s: ['home', 'away'].map((t) => S.goals.filter((g) => !g.off && g.t === t && F.order(g) <= F.order(d)).length) };
    S.reds.push(r); usedR.add(r);
    if (ev.clock - d.v > QUIET_AFTER) { r.q = 1; continue; }
    ops.push(op('red', 'post', redKey(m, r), F.red(m, r), { at: F.order(r) }));
    S.hot = Math.max(S.hot || 0, 2); S.due = now;
  }
  for (const r of S.reds) {
    if (r.off || usedR.has(r)) continue;
    r.miss = (r.miss || 0) + 1;
    if (r.miss < 2) continue;
    const before = F.red(m, r);
    r.off = 1;
    if (!r.q) ops.push(op('red_off', 'reply', `${redKey(m, r)}:off`, F.redOff(m, r), { target: redKey(m, r), at: F.order(r) }));
    ops.push(...editIfChanged(m, r, before, F.red, redKey(m, r), 'red'));
  }

  // --- half-time and full-time
  if (phase === 'ht') {
    if (!S.ht) { S.htWait = now; S.due = now; S.hot = 3; }
    if (m.status !== 'ft') S.ht = [ev.homeScore, ev.awayScore];
  }
  if (phase === 'ft' && !S.ftAt) {
    S.ftAt = now; S.due = now; S.hot = 3;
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
  const text = F.halfTime(m, S), h = hash(text);
  if (h === S.htText) return [];
  S.htText = h; S.htE = (S.htE || 0) + 1;
  return [op('halftime_edit', 'edit', `${m.event_id}:ht:e${S.htE}`, text, { target: `${m.event_id}:ht`, rich: true, at: F.HALF })];
}
function refreshFullTime(m, S) {
  if (!S.ftText) return [];
  const text = F.fullTime(m, S), h = hash(text);
  if (h === S.ftText) return [];
  S.ftText = h; S.ftE = (S.ftE || 0) + 1;
  return [op('fulltime_edit', 'edit', `${m.event_id}:ft:e${S.ftE}`, text, { target: `${m.event_id}:ft`, rich: true, at: 1e6 })];
}

// Which matches get a summary this minute? Normally one: urgent first, then whoever has waited longest.
// Matches whose half-time or full-time message is waiting for it go first, up to 3 together.
export function pickSummaries(matches, now) {
  const due = [];
  for (const m of matches) {
    const S = m.state;
    if ((S.due || 0) > now) continue;
    if (m.status === 'pre') { if (!S.lu && m.kickoff_utc - now <= 70 * 60) due.push([2, m]); }
    else if (m.status === 'live') due.push([S.hot ? 0 : 3, m]);
    else if (m.status === 'ht') { if (!S.htDone) due.push([1, m]); }
    else if (m.status === 'ft') due.push([1, m]);
  }
  due.sort((a, b) => a[0] - b[0] || (a[1].state.due || 0) - (b[1].state.due || 0));
  const list = due.map((x) => x[1]), waiting = list.filter((m) => m.state.htWait || m.state.ftWait);
  return waiting.length ? waiting.slice(0, 3) : list.slice(0, 1);
}
// Set before the fetch, so a failed or killed summary run cannot repeat every minute.
export function reserve(m, now) {
  const S = m.state;
  if (S.hot) { S.hot--; S.due = now + (S.hot ? 50 : 170); }
  else S.due = now + (m.status === 'pre' ? 290 : 170);
}

const MOMENTS = {
  'Shot On Target': 6, 'Shot Off Target': 5, 'Shot Hit Woodwork': 9, 'Yellow Card': 3, Substitution: 4, 'Start Delay': 2,
  'Deleted After Review': 10, 'VAR - Referee decision cancelled': 8, 'VAR - Referee decision confirmed': 8,
};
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
    const t = p.text.replace(/^VAR Decision:\s*/, '').replace(/\.$/, '');
    if (/^(No )?Goal\b|^Other/i.test(t)) return null;
    if (p.t && /^Penalty\b/i.test(t)) return `🖥 VAR: penalty to ${F.teamName(m, p.t)}`;
    if (p.t && /^No Penalty\b/i.test(t)) return `🖥 VAR: no penalty for ${F.teamName(m, p.t)}`;
    if (p.t && p.people[0] && /^No Red Card\b/i.test(t)) return `🖥 VAR: no red card for ${name}${team}`;
    if (p.t && p.people[0] && isUpgrade(p)) return `🖥 VAR: card upgraded for ${name}${team}`;
    return `🖥 VAR: ${t.charAt(0).toLowerCase() + t.slice(1)}`;
  }
  return null;
}

const upgradeOf = (p, r) => p.t === r.t && Math.abs(p.v - r.v) <= 300 && (!r.name || !p.people[0] || p.people[0].name === r.name);

export function applySummary(m, s, now) {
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
    const before = F.goal(m, g);
    if (e.w) g.w = e.w;
    if (!g.id && e.people[0]) { g.id = e.people[0].id; g.name = e.people[0].name; g.v = e.v; g.d = e.d; g.og = e.type === 'Own Goal' ? 1 : 0; g.pen = /^Penalty/.test(e.type) ? 1 : 0; }
    const as = !g.og && !g.pen ? e.people[1]?.name : null;
    if (as) g.as = as; else delete g.as;
    const how = { 'Goal - Header': 'header', 'Goal - Volley': 'volley', 'Goal - Free-kick': 'free kick' }[e.type];
    if (how) g.how = how; else delete g.how;
    if (!as && !g.og && !g.pen && !g.k) incomplete = true; // look once more in case the assist is late
    g.k = 1;
    ops.push(...editIfChanged(m, g, before, F.goal, goalKey(m, g), 'goal'));
  }
  for (const r of S.reds) {
    const e = !r.off && s.events.find((x) => x.type === 'Red Card' && x.t === r.t && (r.id ? x.people[0]?.id === r.id : Math.abs(x.v - r.v) <= 120));
    if (!e) continue;
    const before = F.red(m, r);
    if (e.w) r.w = e.w;
    if (!r.id && e.people[0]) { r.id = e.people[0].id; r.name = e.people[0].name; }
    if (/^Second yellow card\b/.test(e.text)) r.sy = 1;
    // A VAR upgrade becomes part of the red card message instead of a separate line after it.
    if (s.plays.some((p) => isUpgrade(p) && !S.seen.includes(p.id) && upgradeOf(p, r))) r.var = 1;
    ops.push(...editIfChanged(m, r, before, F.red, redKey(m, r), 'red'));
  }

  // --- key moments
  // Nothing from a half may follow that half's half-time or full-time message, so once that is posted they are over.
  const closing = S.htWait || S.ftWait;
  if (closing || (m.status === 'live' && now - (S.kmAt || 0) >= 160)) {
    const latest = s.plays.reduce((a, p) => Math.max(a, p.v), 0);
    const seen = new Set(S.seen);
    let picked = [];
    for (const p of s.plays) {
      const weight = isMissedPenalty(p) ? 10 : MOMENTS[p.type];
      if (!weight || seen.has(p.id)) continue;
      const over = m.status === 'live' && S.ht && F.order(p) <= F.HALF;
      if (isUpgrade(p) && !over) {
        if (S.reds.some((r) => upgradeOf(p, r))) { S.seen.push(p.id); continue; }
        if (!closing && latest - p.v <= 180) continue; // the red card itself is about to appear: wait for it
      }
      S.seen.push(p.id);
      if (over || latest - p.v > 360 || !describe(m, p, S)) continue;
      const at = F.order(p), sub = p.type === 'Substitution' ? p.t : null;
      const twin = sub && picked.find((x) => x.sub === sub && x.d === p.d);
      if (twin) { const one = twin.text; twin.text = (x) => `${one(x)}, ${describe(x, p, S).split(': ')[1]}`; continue; }
      picked.push({ id: p.id, w: weight, at, i: picked.length, d: p.d, text: (x) => describe(x, p, S), sub });
      if (at === F.HALF + 1) picked.at(-1).d = "46'"; // a change made during the break
    }
    if (picked.length) {
      picked = picked.sort((a, b) => b.w - a.w || b.at - a.at).slice(0, 5).sort((a, b) => a.at - b.at || a.i - b.i);
      S.kmAt = now;
      const key = `${m.event_id}:km:${picked.at(-1).id}`;
      S.km = [...(S.km || []).slice(-5), { k: key, g: S.goals.filter((g) => !g.off).map((g) => g.n) }];
      ops.push(op('moments', 'post', key, F.moments(m, picked, tally(S)), { topic: 'live' }));
    }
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
    S.due = S.hot ? now + 50 : S.ftAt + 12 * 60;  // one last check for late scorer corrections
    if (now - S.ftAt >= 11 * 60) m.status = 'done';
  } else if (S.hot && !incomplete && !S.goals.some((g) => g.miss) && (m.status !== 'ht' || S.htDone)) {
    S.hot = 0; S.due = now + 170;
  }
  ops.push(...bigMoments(m, S));
  return { ops, result };
}

export function makeResult(m, S, stats) {
  return {
    ht: S.ht || [null, null], stats: stats?.home && stats?.away ? JSON.stringify(stats) : null,
    goals: JSON.stringify(S.goals.filter((g) => !g.off).sort(byMinute)
      .map((g) => ({ minute: g.d, team: g.t, scorer: g.name, assist: g.as || null, penalty: !!g.pen, own_goal: !!g.og }))),
  };
}
