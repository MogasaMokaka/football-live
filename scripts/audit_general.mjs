// READ-ONLY. Second half of the audit: General topic, tables, daily posts, limits, and the estimate of ESPN's own delay.
// Uses only the files saved by audit_export.js. Usage: node scripts/audit_general.mjs
import fs from 'node:fs';
import path from 'node:path';
process.argv[2] = 'none'; // audit_analyze prints nothing, only its numbers are used
const A = await import('./audit_analyze.mjs');
const { rows, missing, inversions, posts, matches, stat, hms, plain, log } = A;
const { parseTable, isBig } = await import('../worker/src/table.js');
const { parseBoard } = await import('../worker/src/espn.js');
const { order } = await import('../worker/src/format.js');
const { dayResults, nightResults } = await import('../actions/posts.mjs');
const IN = path.join(import.meta.dirname, '..', 'data', 'audit'), read = (f) => JSON.parse(fs.readFileSync(path.join(IN, f), 'utf8'));
const LEAGUES = ['eng.1', 'esp.1', 'ita.1', 'ger.1', 'fra.1'], daily = read('daily_posts.json');
const head = (s) => console.log(`\n=== ${s}`);

head('ESPN DELAY, estimated. The bot looks once a minute, so ESPN published between (b-a-60) and (b-a) seconds after the event');
// Standard estimate for such intervals (Turnbull): no assumption about the shape.
function espn(list) {
  const iv = list.map((x) => [Math.max(0, x.b - x.a - 60), x.b - x.a]).filter(([, y]) => y >= 0), N = 400, p = Array(N).fill(1 / N);
  for (let k = 0; k < 400; k++) { const q = Array(N).fill(0); for (const [lo, hi] of iv) { let s = 0; for (let i = lo + 1; i <= hi && i < N; i++) s += p[i]; if (s) for (let i = lo + 1; i <= hi && i < N; i++) q[i] += p[i] / s / iv.length; } p.splice(0, N, ...q); }
  const at = (f) => { let s = 0; for (let i = 0; i < N; i++) { s += p[i]; if (s >= f) return i; } };
  return { n: iv.length, median: at(0.5), mean: Math.round(p.reduce((s, v, i) => s + v * i, 0)), p90: at(0.9), p };
}
// What the total would be with another checking interval, from the same estimate.
for (const t of ['kickoff', 'goal', 'halftime', 'fulltime']) { const e = espn(rows[t].filter((x) => x.a)), all = stat(rows[t].filter((x) => x.a).map((x) => x.c - x.a)); console.log(t, `measured total: median ${all.median}, avg ${all.avg} | ESPN itself: median ${e.median}, mean ${e.mean}, p90 ${e.p90} | expected avg total at 60/30/20 s: ${[60, 30, 20].map((s) => e.mean + s / 2 + 1).join('/')}`); }
const edits = rows['assist edit'].map((x) => x.after); console.log('assists that came with the first summary (within 10 s of the goal):', edits.filter((x) => x <= 10).length, 'of', edits.length);

head('KEY MOMENTS: what the wait is made of');
const gaps = []; for (const m of matches) { const t = [...new Set(posts.filter((p) => p.event_id === m.event_id && p.kind === 'moments').map((p) => p.posted_at))]; for (let i = 1; i < t.length; i++) gaps.push(t[i] - t[i - 1]); }
console.log('time between key-moment messages of one match:', JSON.stringify(stat(gaps)));
for (const l of LEAGUES) console.log(l, 'key moment delay', JSON.stringify(stat(rows['key moment'].filter((x) => matches.find((m) => x.label.startsWith(`${m.home_short} v ${m.away_short}`)).league === l).map((x) => x.c - x.a))));

head('OUT OF ORDER, by cause');
const cause = { 'same minute as the goal/red card (its Live copy went out seconds before the moments)': [], 'moments held back by the 160 s rule after a goal/red card': [], 'between two key-moment messages (ESPN listed it late, or changed it)': [], other: [] };
for (const v of inversions) { const k = /^(goal|red)/.test(v.top.label) ? (v.x.c - v.top.c <= 50 ? 0 : 1) : /^goal/.test(v.x.label) ? 3 : 2; Object.values(cause)[k].push(`${v.name}: ${v.x.label.slice(0, 40)}`); }
for (const [k, l] of Object.entries(cause)) console.log(l.length, k, l.length < 8 ? l : '');

head('MISSING KEY MOMENTS, why');
for (const x of missing.filter((x) => x.kind)) {
  const after = posts.filter((p) => p.event_id === x.m.event_id && p.kind === 'moments' && p.posted_at > x.w + 20).sort((a, b) => a.posted_at - b.posted_at)[0], lines = after ? log.get(after.event_key).text.split('\n').length - 1 : 0;
  console.log(`${x.name} ${x.d} ${x.kind}: next message ${after ? `${hms(after.posted_at)}, ${after.posted_at - x.w}s later, ${lines} lines` : 'none'} | ${x.text.slice(0, 70)}`);
}

head('BIG MOMENTS that the rules should have given');
const posted = new Set(posts.filter((p) => p.kind === 'big').map((p) => p.event_key));
for (const m of matches) {
  const gs = m.state.goals.filter((g) => !g.off).sort((a, b) => order(a) - order(b) || a.n - b.n), want = new Set(), n = { home: 0, away: 0 }, per = {}, down = {};
  for (const g of gs) { n[g.t]++; const o = g.t === 'home' ? 'away' : 'home'; if (order(g) >= 8000 && n[g.t] === n[o]) want.add('equaliser'); if (order(g) >= 8000 && n[g.t] === n[o] + 1) want.add('late'); if (!g.og && (per[g.id] = (per[g.id] || 0) + 1) === 3) want.add('hat'); if (n[g.t] - n[o] >= 2) down[o] = 1; }
  for (const t of ['home', 'away']) { const o = t === 'home' ? 'away' : 'home', d = m[`${t}_score`] - m[`${o}_score`]; if (down[t] && d >= 0) want.add('comeback'); if (m.state.rk?.[t === 'home' ? 0 : 1] === 1 && d <= 0) want.add('leader'); }
  if (isBig(...(m.state.rk || [])) && m.state.reds.length) want.add('red');
  const got = new Set([...posted].filter((k) => k.startsWith(m.event_id)).map((k) => k.split(':')[2]));
  if (want.size || got.size || isBig(...(m.state.rk || []))) console.log(`${m.home_short} v ${m.away_short} (positions ${m.state.rk}): should be [${[...want]}], posted [${[...got]}]${[...want].every((x) => got.has(x)) && got.size === want.size ? ' OK' : '  <-- DIFFERENT'}`);
}

head('SCORES BOARD');
const b = posts.filter((p) => p.kind.startsWith('board')), t0 = Math.min(...matches.map((m) => byWall(m, 'Kickoff'))), t1 = Math.max(...matches.map((m) => m.state.ftAt));
function byWall(m, t) { return Math.floor(Date.parse(read(`espn/summary_${m.event_id}.json`).keyEvents.find((k) => k.type.text === t).wallclock) / 1000); }
console.log(`${b.length - 1} edits, first ${hms(b[0].sent_at)}, last ${hms(b.at(-1).sent_at)}; live from ${hms(t0)} to ${hms(t1)}; "${plain(log.get(b.at(-1).event_key).text).slice(0, 60)}"`);
const liveAt = (t) => matches.some((m) => byWall(m, 'Kickoff') <= t && t <= m.state.ftAt);
const bg = b.slice(1).map((x, i) => [x.sent_at - b[i].sent_at, b[i].sent_at]); console.log('gap between edits:', JSON.stringify(stat(bg.map((x) => x[0]))), 'over 5 min 30 s:', bg.filter(([g, t]) => g > 330 && liveAt(t)).map(([g, t]) => `${g}s at ${hms(t)}`).join(', ') || 'none');
let behind = 0, checks = 0; for (const x of b) { const txt = plain(log.get(x.event_key).text); for (const m of matches) { const h = txt.match(new RegExp(`${m.home_short} (\\d+)–(\\d+) ${m.away_short}`)); if (!h) continue; checks++; const now = [0, 0]; for (const g of m.state.goals) if (posts.find((p) => p.event_key === `${m.event_id}:goal:${g.n}`)?.posted_at <= x.posted_at && !(g.off && g.offAt <= x.posted_at)) now[g.t === 'home' ? 0 : 1]++; if (+h[1] !== now[0] || +h[2] !== now[1]) { behind++; console.log(`  ${hms(x.sent_at)} board says ${h[0]}, bot knew ${now}`); } } } console.log(`scores on the board that differ from what the bot knew: ${behind} of ${checks}`);
console.log(plain(log.get(b.at(-1).event_key).text));

head('RESULTS POSTS');
const games = Object.fromEntries(LEAGUES.map((l) => [l, parseBoard(read(`espn/board_${l}.json`)).map((g) => ({ ...g, league: l }))]));
for (const l of LEAGUES) { const ms = matches.filter((m) => m.league === l), ft = Math.max(...ms.map((m) => m.state.ftAt)), p = daily.find((x) => x.post_key.startsWith(`A3:${l}`)); console.log(`${l}: last FT seen ${hms(ft)}, results posted ${hms(p.posted_at)}, ${Math.round((p.posted_at - ft) / 60)} min later (${ms.length} matches)`); }
const a4 = daily.find((x) => x.post_key.startsWith('A4')); console.log(`day results posted ${hms(a4.posted_at)}, last FT of the day ${hms(t1)}, open row left: ${daily.some((x) => /:open$/.test(x.post_key))}`);
console.log('what they say now, from ESPN:'); console.log(plain(dayResults('20261212', Object.values(games).flat().sort((x, y) => x.kickoff - y.kickoff)).replace(/<\/p>|<br>|<\/h3>/g, '\n')));

head('PINNED TABLES against ESPN standings now');
for (const l of LEAGUES) {
  const rows = parseTable(read(`espn/standings_${l}.json`), l), last = [...posts.filter((p) => p.league === l && /^table:/.test(p.event_key) && p.kind !== 'pin')].at(-1), txt = log.get(last.event_key).text;
  const full = [...txt.split('Full table')[1].matchAll(/<tr>(.*?)<\/tr>/g)].slice(1).map((r) => [...r[1].matchAll(/<td align="center">(?:<b>)?(.*?)(?:<\/b>)?<\/td>/g)].map((x) => x[1]).join(' '));
  const want = rows.map((r) => [r.rank, r.code, r.p, r.w, r.d, r.l, r.gd > 0 ? `+${r.gd}` : r.gd, r.pts].join(' '));
  const diff = want.filter((x, i) => x !== full[i]);
  console.log(`${l}: last edit ${hms(last.sent_at)}, ${diff.length ? `${diff.length} rows differ: ${diff.slice(0, 4)} | shown ${want.map((x, i) => (x !== full[i] ? full[i] : 0)).filter(Boolean).slice(0, 4)}` : `all ${want.length} rows match`}`);
  for (const m of matches.filter((x) => x.league === l)) { const e = posts.filter((p) => p.league === l && p.kind === 'table_edit' && p.sent_at > m.state.ftAt)[0]; console.log(`   ${m.home_short} v ${m.away_short}: FT ${hms(m.state.ftAt)}, next table edit ${e ? `${hms(e.sent_at)} (+${Math.round((e.sent_at - m.state.ftAt) / 60)} min)` : 'NONE'}`); }
}

head('LIMITS');
const done = posts.filter((p) => p.sent_at), perMin = {}, bot = {};
for (const p of done) { const k = Math.floor(p.sent_at / 60); (perMin[k] ??= []).push(p); (bot[p.league] ??= {})[p.action || 0] = 1; }
for (const l of [...LEAGUES, 'general']) { const mine = done.filter((p) => p.league === l), w = mine.map((p) => mine.filter((q) => q.sent_at >= p.sent_at && q.sent_at < p.sent_at + 60).length); console.log(`${l}: ${mine.length} Telegram calls, most in any 60 s: ${Math.max(...w)}`); }
const all60 = done.map((p) => [done.filter((q) => q.sent_at >= p.sent_at && q.sent_at < p.sent_at + 60).length, p.sent_at]).sort((x, y) => y[0] - x[0])[0]; console.log(`all bots together, most in 60 s: ${all60[0]} from ${hms(all60[1])}`);
const busy = Object.entries(perMin).sort((x, y) => y[1].length - x[1].length).slice(0, 5); for (const [k, l] of busy) { const c = {}; for (const p of l) c[`${p.league} ${p.kind}`] = (c[`${p.league} ${p.kind}`] || 0) + 1; console.log(`${hms(k * 60)}: ${l.length} messages, ${matches.filter((m) => byWall(m, 'Kickoff') <= k * 60 && k * 60 <= m.state.ftAt).length} matches live:`, JSON.stringify(c)); }
for (const k of new Set(done.map((p) => p.kind))) { const l = done.filter((p) => p.kind === k), s = stat(l.map((p) => p.sent_at - p.posted_at)); console.log(`queue wait ${k}: median ${s.median}s, worst ${s.worst}s (${l.find((p) => p.sent_at - p.posted_at === s.worst).event_key})`); }
console.log('statuses:', JSON.stringify(posts.reduce((a, p) => ({ ...a, [p.status]: (a[p.status] || 0) + 1 }), {})), '| hold rows (429):', read('settings.json').filter((x) => x.key.startsWith('hold')).length, '| errors:', read('errors.json').length);
const ticks = new Set(posts.filter((p) => !/moments|table/.test(p.kind)).map((p) => p.posted_at % 60)); console.log('seconds past the minute at which the bot saw things:', [...ticks].sort((x, y) => x - y).join(','));

head('HEALTH REPORT: the delay line it will calculate');
const ws = []; for (const m of matches) for (const [k, l] of [['goal', m.state.goals], ['red', m.state.reds]]) for (const g of l) if (g.w) ws.push([posts.find((p) => p.event_key === `${m.event_id}:${k}:${k === 'goal' ? g.n : g.k}`).sent_at - g.w, `${m.home_short} v ${m.away_short} ${g.d}`]);
const ok = ws.filter(([s]) => s >= 0 && s < 1800).sort((x, y) => y[0] - x[0]); console.log(`average ${Math.round(ok.reduce((s, x) => s + x[0], 0) / ok.length)}s over ${ok.length}, slowest ${ok[0]}; left out: ${ws.filter(([s]) => s < 0 || s >= 1800).join(' ; ')}`);
for (const l of [...LEAGUES, 'general']) { const r = [...log.values()].filter((x) => x.league === l && x.time >= '2026-12-12' && x.time < '2026-12-13'); console.log(`${l}: ${r.filter((x) => x.action !== 'edit' && x.action !== 'pin').length + daily.filter((d) => d.bot === l && d.posted_at < Date.UTC(2026, 11, 13) / 1000).length} new, ${r.filter((x) => x.action === 'edit').length} edits`); }
