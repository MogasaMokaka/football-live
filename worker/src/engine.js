// Pure match logic: no network, no database. Takes a match and fresh ESPN data, changes the match, returns message operations.
import * as F from './format.js';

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
  return [op(kind + '_edit', 'edit', `${key}:e${item.e}`, after, { target: key })];
}
const goalKey = (m, g) => `${m.event_id}:goal:${g.n}`;
const redKey = (m, r) => `${m.event_id}:red:${r.k}`;

function ruleOut(m, S, g, why, now) {
  const before = F.goal(m, g);
  g.off = 1; g.why = why; g.offAt = now; g.o = tally(S);
  if (g.q) return [];
  return [op('goal_off', 'reply', `${goalKey(m, g)}:off`, F.goalOff(m, g), { target: goalKey(m, g) }), ...editIfChanged(m, g, before, F.goal, goalKey(m, g), 'goal')];
}

const PHASES = { pre: 0, live: 1, ht: 1, ft: 3 };
export function applyBoard(m, ev, now) {
  const S = m.state;
  const ops = [];
  m.clock = ev.display;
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
    ops.push(op('kickoff', 'post', `${m.event_id}:ko`, F.kickoff({ ...m, home_score: 0, away_score: 0 })));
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
    ops.push(op('goal', 'post', goalKey(m, g), F.goal(m, g)));
    S.hot = 3; S.due = now;
  };
  for (const d of D.filter((x) => !usedD.has(x)).sort((a, b) => a.v - b.v)) {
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
  for (const d of R) {
    let r = S.reds.find((x) => !usedR.has(x) && x.t === d.t && (d.id ? x.id === d.id || (!x.id && Math.abs(x.v - d.v) <= 120) : Math.abs(x.v - d.v) <= 120));
    if (r) {
      const before = F.red(m, r);
      usedR.add(r); delete r.miss;
      if (d.id) { r.id = d.id; r.name = d.name; }
      r.d = d.d; r.v = d.v;
      ops.push(...editIfChanged(m, r, before, F.red, redKey(m, r), 'red'));
      continue;
    }
    r = { k: d.id || `x${d.v}`, t: d.t, id: d.id, name: d.name, v: d.v, d: d.d, s: [ev.homeScore, ev.awayScore] };
    S.reds.push(r); usedR.add(r);
    if (ev.clock - d.v > QUIET_AFTER) { r.q = 1; continue; }
    ops.push(op('red', 'post', redKey(m, r), F.red(m, r)));
    S.hot = Math.max(S.hot || 0, 2); S.due = now;
  }
  for (const r of S.reds) {
    if (r.off || usedR.has(r)) continue;
    r.miss = (r.miss || 0) + 1;
    if (r.miss < 2) continue;
    const before = F.red(m, r);
    r.off = 1;
    if (!r.q) ops.push(op('red_off', 'reply', `${redKey(m, r)}:off`, F.redOff(m, r), { target: redKey(m, r) }));
    ops.push(...editIfChanged(m, r, before, F.red, redKey(m, r), 'red'));
  }

  // --- half-time and full-time
  if (phase === 'ht' && !S.ht) {
    S.ht = [ev.homeScore, ev.awayScore];
    ops.push(op('halftime', 'post', `${m.event_id}:ht`, F.halfTime(m, ...S.ht)));
    S.due = now; S.hot = 3;
  }
  if (phase === 'ft' && !S.ftAt) {
    S.ftAt = now; S.due = now; S.hot = 3;
    if (now - m.kickoff_utc < 4 * 3600) {
      const text = F.fullTime(m, S);
      S.ftText = hash(text);
      ops.push(op('fulltime', 'post', `${m.event_id}:ft`, text, { rich: true }));
    }
  }
  if (PHASES[phase] >= PHASES[m.status]) m.status = phase;
  if (m.status === 'ft' && now - S.ftAt > 60) ops.push(...refreshFullTime(m, S));
  return ops;
}

const hash = (s) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h; };
function refreshFullTime(m, S) {
  if (!S.ftText) return [];
  const text = F.fullTime(m, S), h = hash(text);
  if (h === S.ftText) return [];
  S.ftText = h; S.ftE = (S.ftE || 0) + 1;
  return [op('fulltime_edit', 'edit', `${m.event_id}:ft:e${S.ftE}`, text, { target: `${m.event_id}:ft`, rich: true })];
}

// Which match gets this minute's single summary? Urgent first, then whoever has waited longest.
export function pickSummary(matches, now) {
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
  return due[0]?.[1] || null;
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
const isMissedPenalty = (p) => /^Penalty/.test(p.type) && !/Scored/.test(p.type);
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
    case 'Shot Hit Woodwork': return `🪵 ${name}${team} hits the ${/\bbar\b/.test(p.text) ? 'bar' : 'post'}`;
    case 'Yellow Card': return `🟨 ${name}${team} is booked`;
    case 'Substitution': return p.people[1] && p.t ? `🔁 ${F.teamName(m, p.t)}: ${name} on, ${p.people[1].name} off` : null;
    case 'Start Delay': return /\binjury\b/.test(p.text) && p.people[0] ? `🚑 ${name}${team} is down injured` : null;
    case 'Deleted After Review': return S.goals.some((g) => g.name === p.people[0]?.name && Math.abs(g.v - p.v) <= 300) ? null : `🚫 ${name}'s goal${team} is ruled out after a VAR review`;
  }
  if (p.type.startsWith('VAR')) {
    // The type name is unreliable ("cancelled" also covers goals given), so only the text counts.
    const t = p.text.replace(/^VAR Decision:\s*/, '').replace(/\.$/, '');
    return /^(No )?Goal\b|^Other/i.test(t) ? null : `🖥 VAR: ${t.charAt(0).toLowerCase() + t.slice(1)}`;
  }
  return null;
}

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
    if (!r.id && e.people[0]) { r.id = e.people[0].id; r.name = e.people[0].name; }
    if (/^Second yellow card\b/.test(e.text)) r.sy = 1;
    ops.push(...editIfChanged(m, r, before, F.red, redKey(m, r), 'red'));
  }

  // --- key moments
  // After the final whistle only the first look counts; later ones would be old news.
  const momentsDue = m.status === 'ft' ? now - S.ftAt < 120 : ['live', 'ht'].includes(m.status) && now - (S.kmAt || 0) >= 160;
  if (momentsDue) {
    const latest = s.plays.reduce((a, p) => Math.max(a, p.v), 0);
    const seen = new Set(S.seen);
    let picked = [];
    for (const p of s.plays) {
      const weight = isMissedPenalty(p) ? 10 : MOMENTS[p.type];
      if (!weight || seen.has(p.id)) continue;
      S.seen.push(p.id);
      const text = latest - p.v <= 360 ? describe(m, p, S) : null;
      if (!text) continue;
      const before = (t) => S.goals.filter((g) => !g.off && g.t === t && g.v <= p.v).length;
      const twin = p.type === 'Substitution' && picked.find((x) => x.sub && x.sub === p.t && x.d === p.d);
      if (twin) { twin.text += `; ${text.split(': ')[1]}`; continue; }
      picked.push({ id: p.id, w: weight, v: p.v, i: picked.length, d: p.d, text, s: [before('home'), before('away')], sub: p.type === 'Substitution' ? p.t : null });
    }
    if (picked.length) {
      picked = picked.sort((a, b) => b.w - a.w || b.v - a.v).slice(0, 5).sort((a, b) => a.v - b.v || a.i - b.i);
      S.kmAt = now;
      ops.push(op('moments', 'post', `${m.event_id}:km:${picked.at(-1).id}`, F.moments(m, picked), { topic: 'live' }));
    }
  }

  // --- half-time and full-time stats
  const st = F.compactStats(s.stats);
  if (m.status === 'ht' && st && !S.htDone) {
    S.htDone = 1;
    ops.push(op('halftime_edit', 'edit', `${m.event_id}:ht:e1`, F.halfTime(m, ...S.ht, st), { target: `${m.event_id}:ht` }));
  }
  if (m.status === 'ft') {
    if (s.ht) S.ht = s.ht;
    if (st) S.st = st;
    ops.push(...refreshFullTime(m, S));
    result = makeResult(m, S, s.stats);
    if (st && !incomplete) S.hot = 0;
    S.due = S.hot ? now + 50 : S.ftAt + 12 * 60;  // one last check for late scorer corrections
    if (now - S.ftAt >= 11 * 60) m.status = 'done';
  } else if (S.hot && !incomplete && !S.goals.some((g) => g.miss) && (m.status !== 'ht' || S.htDone)) {
    S.hot = 0; S.due = now + 170;
  }
  return { ops, result };
}

export function makeResult(m, S, stats) {
  return {
    ht: S.ht || [null, null], stats: stats?.home && stats?.away ? JSON.stringify(stats) : null,
    goals: JSON.stringify(S.goals.filter((g) => !g.off).sort((a, b) => a.v - b.v || a.n - b.n)
      .map((g) => ({ minute: g.d, team: g.t, scorer: g.name, assist: g.as || null, penalty: !!g.pen, own_goal: !!g.og }))),
  };
}
