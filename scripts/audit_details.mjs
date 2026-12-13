// READ-ONLY. Third part of the audit: why single things went wrong. Uses only the files saved by audit_export.js.
// Usage: node scripts/audit_details.mjs
import fs from 'node:fs';
import path from 'node:path';
process.argv[2] = 'none';
const { missing, posts, matches, hms, plain, log, stat } = await import('./audit_analyze.mjs');
const { parseSummary } = await import('../worker/src/espn.js');
const { tableCode, order, HALF } = await import('../worker/src/format.js');
const IN = path.join(import.meta.dirname, '..', 'data', 'audit'), read = (f) => JSON.parse(fs.readFileSync(path.join(IN, f), 'utf8'));
const head = (s) => console.log(`\n=== ${s}`), nm = (m) => `${m.home_short} v ${m.away_short}`;
const raw = (m) => read(`espn/summary_${m.event_id}.json`), wall = (x) => Math.floor(Date.parse(x) / 1000);

head('NEVER POSTED: had the bot seen the play? (in its "seen" list = seen and left out; not in the list = not in ESPN data while the match was followed)');
for (const x of missing.filter((x) => x.kind)) { const p = parseSummary(raw(x.m)).plays.find((p) => p.d === x.d && x.text.includes(p.people[0]?.name)); console.log(`${x.name} ${x.d} ${x.kind}: ${x.m.state.seen.includes(p?.id) ? 'SEEN, left out' : 'not seen'} | ESPN text now: ${p?.text.slice(0, 150)}`); }

head('SCORERS AND ASSISTS that changed after the first post');
let changed = 0, flick = 0;
for (const m of matches) for (const g of m.state.goals) {
  const key = `${m.event_id}:goal:${g.n}`, all = [posts.find((p) => p.event_key === key), ...posts.filter((p) => p.target === key && p.kind === 'goal_edit')].map((p) => [p.sent_at, plain(log.get(p.event_key).text)]);
  const as = all.map(([, t]) => t.match(/🅰️ (.*)$/)?.[1]), names = all.map(([, t]) => t.split(' / ')[2]?.replace(/ \(.*\)$/, ''));
  const seq = as.filter((x, i) => i && x !== as[i - 1]);
  if (new Set(names).size > 1) console.log(`scorer/minute: ${nm(m)} ${all.map(([t], i) => `${hms(t)} "${names[i]}"`).join(' -> ')}`);
  if (seq.length > 1) { flick++; console.log(`assist: ${nm(m)} ${g.d} ${all.map(([t], i) => `${hms(t)} ${as[i] || '-'}`).join(' -> ')}`); }
  if (all.length > 2) changed++;
}
console.log(`goals edited more than once: ${changed}; assist changed or removed: ${flick}`);

head('BOARD mismatches');
for (const [id, t] of [['401884705', '20:37'], ['401878742', '20:52'], ['401876371', '23:56']]) console.log(id, t, posts.filter((p) => p.event_id === id && p.kind === 'goal' && p.telegram_chat_thread === 'main').map((p) => `${p.event_key.split(':')[2]}: saw ${hms(p.posted_at)} sent ${hms(p.sent_at)}`).join(' ; '), '| board:', posts.filter((p) => p.kind.startsWith('board') && hms(p.posted_at).startsWith(t)).map((p) => `${hms(p.posted_at)} sent ${hms(p.sent_at)}`).join());

head('DUPLICATE LINE (Brest v Troyes 63\')');
for (const p of posts.filter((p) => p.event_id === '401876374' && p.kind === 'moments' && /63'/.test(log.get(p.event_key).text))) console.log(hms(p.sent_at), plain(log.get(p.event_key).text));
for (const c of raw({ event_id: '401876374' }).commentary.filter((c) => /^6[234]'/.test(c.time.displayValue))) console.log(c.play?.id, c.sequence, c.time.displayValue, c.play?.type.text, c.text.slice(0, 160));

head('VAR DECISIONS in ESPN and what we did');
for (const m of matches) for (const p of parseSummary(raw(m)).plays.filter((p) => /VAR|Deleted/.test(p.type) || /VAR/.test(p.text))) {
  const hit = posts.filter((q) => q.event_id === m.event_id && q.telegram_chat_thread === 'live' && /VAR/.test(log.get(q.event_key).text));
  console.log(`${nm(m)} ${p.d} [${p.type}] ${p.text.slice(0, 140)} | posted: ${hit.map((q) => `${hms(q.sent_at)} ${q.kind}`).join(', ') || 'nothing'}`);
}

head('LINE-UPS against ESPN, team codes, half-time score, match header');
let okL = 0, okH = 0, headers = 0; const codes = {};
for (const m of matches) {
  const s = parseSummary(raw(m)), lu = log.get(`${m.event_id}:lineup`).text, wrong = ['home', 'away'].flatMap((t) => s.rosters[t].starters.map((p) => p.name).filter((n) => !lu.includes(n)));
  if (wrong.length) console.log(`line-up ${nm(m)}: ESPN starters not in our message: ${wrong}`); else okL++;
  const ht = plain(log.get(`${m.event_id}:ht`).text), [, h, a] = ht.match(/ (\d+)–(\d+) /); if (s.ht[0] !== +h || s.ht[1] !== +a) console.log(`HT score ${nm(m)}: ${h}-${a}, ESPN ${s.ht}`); else okH++;
  const inHt = (ht.match(/⚽/g) || []).length; if (inHt !== s.ht[0] + s.ht[1]) console.log(`HT goal list ${nm(m)}: ${inHt} goals for ${s.ht}`);
  if (!/<table/.test(log.get(`${m.event_id}:ht`).text)) console.log(`HT without stats: ${nm(m)}`);
  for (const t of ['home', 'away']) codes[tableCode(m, t)] = (codes[tableCode(m, t)] || []).concat(m[`${t}_short`]);
  for (const p of posts.filter((q) => q.event_id === m.event_id && q.kind === 'moments')) { const [, h2, a2] = plain(log.get(p.event_key).text).match(/ (\d+)–(\d+) /), n = [0, 0]; for (const g of m.state.goals) if (posts.find((q) => q.event_key === `${m.event_id}:goal:${g.n}`).posted_at <= p.posted_at && !(g.off && g.offAt <= p.posted_at)) n[g.t === 'home' ? 0 : 1]++; if (+h2 !== n[0] || +a2 !== n[1]) console.log(`header ${nm(m)} ${hms(p.sent_at)}: ${h2}-${a2}, should be ${n}`); else headers++; }
}
console.log(`line-ups right: ${okL}/21, half-time scores right: ${okH}/21, key-moment headers right: ${headers}`);
console.log('codes:', Object.entries(codes).map(([c, n]) => `${c}=${n.join('/')}`).join(' '));

head('LINE-UP CHECK TIMES (worked out from the rules: from 70 min before kick-off, one match per league per minute, each again after 290 s)');
const all = [];
for (const m of matches) { const got = posts.find((p) => p.event_key === `${m.event_id}:lineup`), start = m.kickoff_utc - 4200, off = (got.posted_at - start) % 300, before = got.posted_at - 300 >= start ? got.posted_at - 300 : null; all.push((m.kickoff_utc - got.posted_at) / 60); console.log(`${nm(m)}: ready between ${before ? hms(before) : '?'} and ${hms(got.posted_at)} (${Math.round((m.kickoff_utc - got.posted_at) / 60)} to ${before ? Math.round((m.kickoff_utc - before) / 60) : '?'} min before kick-off)`); }
console.log('minutes before kick-off:', JSON.stringify(stat(all)));

head('FULL-TIME stats corrected later');
for (const m of matches) { const e = posts.filter((p) => p.target === `${m.event_id}:ft`); console.log(`${nm(m)}: ${e.length} edits${e.length ? `, last ${Math.round((e.at(-1).sent_at - m.state.ftAt) / 60)} min after FT` : ''}`); }
head('RESULTS FEED rows against ESPN');
let okR = 0; for (const r of read('results.json')) { const m = matches.find((x) => x.event_id === r.event_id), s = parseSummary(raw(m)), goals = JSON.parse(r.goals), e = s.events.filter((x) => x.goal); const good = r.home_score + r.away_score === e.length && goals.length === e.length && e.every((x) => goals.some((g) => g.scorer === x.people[0].name && g.minute === x.d)) && r.ht_home_score === s.ht[0] && r.ht_away_score === s.ht[1] && r.stats; if (good) okR++; else console.log('differs:', nm(m), JSON.stringify(goals.map((g) => [g.minute, g.scorer])), e.map((x) => [x.d, x.people[0].name]).join(' ')); } console.log(`rows right: ${okR}/21`);

head('SEEN BUT LEFT OUT: about how old was the play when the bot handled it? (from its place in the "seen" list, between two posted plays)');
const full = []; for (const p of posts.filter((p) => p.kind === 'moments')) { const n = log.get(p.event_key).text.split('\n').length - 1; if (n >= 5) full.push(`${hms(p.sent_at)} ${p.league}`); }
console.log(`messages with 5 lines (the limit, more are cut): ${full.length} ${full}`);
for (const x of missing.filter((x) => x.kind)) {
  const m = x.m, plays = parseSummary(raw(m)).plays, p = plays.find((p) => p.d === x.d && x.text.includes(p.people[0]?.name)), i = m.state.seen.indexOf(p?.id); if (i < 0) continue;
  const at = new Map(); for (const q of posts.filter((q) => q.event_id === m.event_id && q.kind === 'moments')) { const k = m.state.seen.indexOf(q.event_key.split(':km:')[1]); if (k >= 0) at.set(k, q); }
  const ks = [...at.keys()].sort((a, b) => a - b), prev = ks.filter((k) => k < i).at(-1), next = ks.find((k) => k > i);
  const a = prev !== undefined ? at.get(prev).posted_at : null, b = next !== undefined ? at.get(next).posted_at : null;
  console.log(`${x.name} ${x.d} ${x.kind}: handled between ${a ? hms(a) : '?'} and ${b ? hms(b) : '?'}, happened ${hms(x.w)}; ${b ? `at most ${b - x.w}s old` : ''}${a && a > x.w ? `, at least ${a - x.w}s` : ''}`);
}
