// READ-ONLY. Compares what the bot posted with ESPN's final data, using the files saved by audit_export.js.
// No network, no database, no Telegram. Usage: node scripts/audit_analyze.mjs [delays|order|missing|check|all]
// a = when it happened (ESPN's wallclock), b = when the bot saw it (posted_events.posted_at), c = when it was sent (sent_at).
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const ROOT = path.join(import.meta.dirname, '..'), IN = path.join(ROOT, 'data', 'audit');
// AUDIT_DIR: another folder with the bot's records, such as a replay (see audit_replay.mjs). ESPN's data stays the same.
const BOT = process.env.AUDIT_DIR ? path.resolve(process.env.AUDIT_DIR) : IN;
const read = (f) => JSON.parse(fs.readFileSync(path.join(f.startsWith('espn/') ? IN : BOT, f), 'utf8'));
// The engine's private functions, from an unchanged copy with one extra export line.
const src = path.join(ROOT, 'worker', 'src'), copy = path.join(IN, 'engine_copy.mjs');
fs.writeFileSync(copy, fs.readFileSync(path.join(src, 'engine.js'), 'utf8').replace(/from '\.\/(\w+\.js)'/g, (_, f) => `from '${pathToFileURL(path.join(src, f)).href}'`) + '\nexport { describe, MOMENTS, isMissedPenalty, isUpgrade };\n');
const E = await import(pathToFileURL(copy).href);
const { parseSummary } = await import(pathToFileURL(path.join(src, 'espn.js')).href);
const { order, HALF } = await import(pathToFileURL(path.join(src, 'format.js')).href);

const what = process.argv[2] || 'all', on = (x) => what === 'all' || what === x;
const hms = (t) => new Date((t + 10800) * 1000).toISOString().slice(11, 19);
const plain = (s) => s.replace(/<tr>.*<\/tr>/g, '').replace(/<[^>]+>/g, '').replace(/\n/g, ' / ');
const unesc = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const posts = read('posted_events.json'), sent = read('sent_log.json'), matches = read('matches.json').map((m) => ({ ...m, state: JSON.parse(m.state) }));
const byKey = new Map(posts.map((p) => [p.event_key, p])), log = new Map(sent.map((r) => [r.event_key, r]));
const stat = (l) => { const s = [...l].sort((x, y) => x - y), q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))]; return s.length ? { n: s.length, median: q(0.5), avg: Math.round(s.reduce((x, y) => x + y, 0) / s.length), p90: q(0.9), worst: s.at(-1), best: s[0] } : { n: 0 }; };
const rows = {}; // type -> [{a,b,c,live,label}]
const push = (type, x) => (rows[type] ??= []).push(x);
const playPost = new Map(); // ESPN play -> when the bot saw it
let marked = 0;             // lines with the "published late" sign
const inversions = [], missing = [], bad = [], unmatched = [], late = [];

for (const m of matches) {
  const raw = read(`espn/summary_${m.event_id}.json`), s = parseSummary(raw), S = m.state, id = m.event_id;
  const name = `${m.home_short} v ${m.away_short}`, wall = (x) => Math.floor(Date.parse(x) / 1000) || null;
  const keyEv = raw.keyEvents, first = (t) => wall(keyEv.find((k) => k.type.text === t)?.wallclock);
  const wOf = new Map((raw.commentary || []).filter((c) => c.play).map((c) => [c.play.id, wall(c.play.wallclock)]));
  for (const k of keyEv) if (!wOf.has(k.id)) wOf.set(k.id, wall(k.wallclock));
  const add = (type, key, a, label) => { const p = byKey.get(key), l = byKey.get(`${key}@live`); if (p) push(type, { a, b: p.posted_at, c: p.sent_at, live: l?.sent_at, label: `${name} ${label || ''}`, m }); return p; };
  add('kickoff', `${id}:ko`, first('Kickoff'), `scheduled ${hms(m.kickoff_utc)}`);
  add('halftime', `${id}:ht`, first('Halftime'));
  add('fulltime', `${id}:ft`, first('End Regular Time'));
  const lu = byKey.get(`${id}:lineup`); if (lu) push('lineup', { a: null, b: lu.posted_at, c: lu.sent_at, label: `${name}: ${Math.round((m.kickoff_utc - lu.sent_at) / 60)} min before kick-off`, before: m.kickoff_utc - lu.posted_at });

  // Every message in the Live topic as a list of events, for order and completeness.
  const stream = [];
  const put = (key, at, w, label) => { const p = byKey.get(`${key}@live`); if (p?.sent_at) stream.push({ flag: /^(<s>)?⏪/.test(log.get(p.event_key)?.text || ''), c: p.sent_at, id: p.telegram_message_id, at, w, label }); };
  put(`${id}:ko`, -1, first('Kickoff'), 'kick-off'); put(`${id}:ht`, HALF, first('Halftime'), 'half-time'); put(`${id}:ft`, 1e6, first('End Regular Time'), 'full-time');

  // --- goals
  const finalGoals = s.events.filter((e) => e.goal);
  const used = new Set();
  for (const g of S.goals) {
    const e = finalGoals.find((x) => !used.has(x) && x.t === g.t && x.people[0]?.id === g.id && Math.abs(x.v - g.v) <= 240); if (e) used.add(e);
    const key = `${id}:goal:${g.n}`, a = g.off ? null : e?.w ?? g.w ?? null;
    if (!byKey.get(key)) { missing.push(`GOAL never posted: ${name} ${g.d} ${g.name}`); continue; }
    if (!g.off) add('goal', key, a, `${g.d} ${g.name}`); else {
      const v = s.plays.find((p) => p.type === 'Deleted After Review' && Math.abs(p.v - g.v) <= 300);
      add('goal later ruled out', key, v ? wOf.get(v.id) : null, `${g.d} ${g.name}`);
      add('VAR ruled out', `${key}:off`, v ? wOf.get(v.id) : null, `${g.d} ${g.name}: ESPN "${v?.text?.slice(0, 90)}"`);
    }
    put(key, order(g), a, `goal ${g.d} ${g.name}`);
    const edits = posts.filter((p) => p.target === key).sort((x, y) => x.id - y.id), withAssist = edits.find((p) => /🅰️/.test(log.get(p.event_key)?.text || ''));
    if (withAssist && a) push('assist edit', { a, b: withAssist.posted_at, c: withAssist.sent_at, label: `${name} ${g.d} ${g.name}`, after: withAssist.sent_at - byKey.get(key).sent_at });
    if (!g.off && e) {
      const lastText = plain(unesc(log.get((edits.filter((p) => p.status === 'sent').at(-1) || { event_key: key }).event_key).text));
      const as = !g.og && !g.pen && e.type !== 'Own Goal' && !/^Penalty/.test(e.type) ? e.people[1]?.name : null;
      if (as && !lastText.includes(`🅰️ ${as}`)) bad.push(`ASSIST: ${name} ${g.d}: ESPN says ${as}, message ends as "${lastText}"`);
      if (!as && /🅰️/.test(lastText)) bad.push(`ASSIST: ${name} ${g.d}: ESPN has none, message ends as "${lastText}"`);
      if (!lastText.includes(e.people[0].name)) bad.push(`SCORER: ${name} ${g.d}: ESPN says ${e.people[0].name}: "${lastText}"`);
      if (!lastText.includes(` ${e.d} `)) bad.push(`MINUTE: ${name}: ESPN says ${e.d}: "${lastText}"`);
      const tag = { 'Own Goal': '(own goal)', 'Penalty - Scored': '(penalty)' }[e.type];
      if (tag && !lastText.includes(tag)) bad.push(`TAG: ${name} ${g.d}: should say ${tag}: "${lastText}"`);
    }
    const firstText = plain(log.get(key)?.text || ''); if (/confirmed/.test(firstText)) bad.push(`(info) scorer unknown at first: ${name} ${g.d} ${g.name}`);
  }
  for (const e of finalGoals) if (!used.has(e)) missing.push(`GOAL in ESPN but not in the bot: ${name} ${e.d} ${e.people[0]?.name}`);
  const line = raw.header.competitions[0].competitors, fs_ = ['home', 'away'].map((t) => Number(line.find((c) => c.homeAway === t).score));
  if (fs_[0] !== m.home_score || fs_[1] !== m.away_score) bad.push(`SCORE: ${name}: bot ${m.home_score}-${m.away_score}, ESPN ${fs_.join('-')}`);

  // --- red cards
  const finalReds = s.events.filter((e) => e.type === 'Red Card');
  for (const r of S.reds) { const e = finalReds.find((x) => x.people[0]?.id === r.id); add('red card', `${id}:red:${r.k}`, e?.w ?? r.w, `${r.d} ${r.name}${r.off ? ' (cancelled)' : ''}`); put(`${id}:red:${r.k}`, order(r), e?.w ?? r.w, `red card ${r.d} ${r.name}`); if (!e && !r.off) bad.push(`RED not in ESPN any more: ${name} ${r.name}`); }
  for (const e of finalReds) if (!S.reds.some((r) => r.id === e.people[0]?.id)) missing.push(`RED never posted: ${name} ${e.d} ${e.people[0]?.name}`);

  // --- key moments: split every sent message into lines and find the ESPN play behind each line
  const worth = s.plays.map((p) => ({ p, text: (E.isMissedPenalty(p) || E.MOMENTS[p.type]) && E.describe(m, p, S), at: order(p), w: wOf.get(p.id) })).filter((x) => x.text);
  const taken = new Map();
  for (const p of posts.filter((x) => x.event_id === id && x.kind === 'moments')) {
    const t = unesc((log.get(p.event_key)?.text || '').replace(/<[^>]+>/g, '')).split('\n').slice(1);
    for (const l of t) {
      const min = l.split(' ')[0], flag = l.includes(' ⏪ '), body = l.slice(min.length + 1).replace('⏪ ', ''), parts = body.startsWith('🔄') ? body.split(/(?=⬆️)/).slice(1).map((x) => ({ icon: '🔄', who: x.replace('⬆️ ', '').split(' ⬇️')[0] })) : [{ icon: [...body][0], who: body.slice([...body][0].length).trim() }];
      for (const part of parts) {
        const score = (x) => ([...x.text][0] === part.icon ? (part.icon === '🔄' ? (x.text.includes(`⬆️ ${part.who} `) ? 2 : 0) : x.text === body ? 3 : x.p.people[0] && body.includes(x.p.people[0].name) ? 2 : part.icon === '🖥' || part.icon === '❌' ? 1 : 0) : 0) - (x.p.d && order({ d: min }) !== x.at && !(min === "46'" && x.at === HALF + 1) ? 0.5 : 0);
        const best = worth.filter((x) => !taken.has(x)).map((x) => [score(x), x]).filter(([n, x]) => n >= 1 && Math.abs(order({ d: min }) - x.at) <= 300).sort((x, y) => y[0] - x[0])[0]?.[1];
        const label = `${min} ${part.icon} ${part.who}`;
        if (flag) marked++;
        if (best) { taken.set(best, p); playPost.set(best.p.id, p.posted_at); const type = best.p.type.startsWith('VAR') || part.icon === '🚫' ? 'moment: VAR' : 'key moment'; push(type, { a: best.w, b: p.posted_at, c: p.sent_at, label: `${name} ${label}` }); if (best.text !== body && parts.length === 1) unmatched.push(`text changed later: ${name} posted "${l}" | ESPN now "${best.p.d} ${best.text}"`); } else unmatched.push(`no ESPN play any more: ${name} ${hms(p.sent_at)} "${min} ${part.icon} ${part.who}"`);
        stream.push({ c: p.sent_at, id: p.telegram_message_id, at: best ? best.at : order({ d: min }), w: best?.w, label, flag });
      }
    }
  }
  const types = { '🧤': 'save', '😮': 'near miss', '🥅': 'woodwork', '🔄': 'sub', '🟨': 'booking', '🚑': 'injury', '🖥': 'VAR', '🚫': 'ruled-out goal', '❌': 'missed penalty' };
  for (const x of worth) if (!taken.has(x)) missing.push({ kind: types[[...x.text][0]], name, d: x.p.d, text: x.text, w: x.w, half: x.at <= HALF ? 1 : 2, m });
  // --- order
  stream.sort((x, y) => x.c - y.c || x.id - y.id);
  let top = null;
  for (const x of stream) {
    if (top && x.w && top.w && x.w < top.w - 1 && x.id !== top.id && !x.flag) inversions.push({ name, x, top, gap: top.w - x.w });
    if (!top || (x.w || 0) > (top.w || 0)) top = x;
    const ht = byKey.get(`${id}:ht@live`), ft = byKey.get(`${id}:ft@live`);
    if (ht && x.at < HALF && x.at >= 0 && x.id > ht.telegram_message_id) late.push(`${name}: ${x.label} after HT`);
    if (ft && x.at < 1e6 && x.id > ft.telegram_message_id) late.push(`${name}: ${x.label} after FT`);
  }
  for (const t of new Set(posts.filter((x) => x.event_id === id).map((x) => x.telegram_chat_thread))) {
    const seen = new Map();
    for (const p of posts.filter((x) => x.event_id === id && x.telegram_chat_thread === t && ['moments', 'goal', 'red', 'halftime', 'fulltime', 'kickoff', 'lineup'].includes(x.kind))) for (const l of (log.get(p.event_key)?.text || '').split('\n').slice(p.kind === 'moments' ? 1 : 0)) { if (p.kind === 'goal' && !/^\d/.test(l)) continue; const k = p.kind + l; if (seen.has(k)) bad.push(`DUPLICATE (${t}): ${name} ${plain(l)}`); seen.set(k, 1); }
  }
  // --- results row and full-time message against ESPN
  const ft = [...posts.filter((p) => p.event_key === `${id}:ft` || p.target === `${id}:ft`)].at(-1), ftText = log.get(ft?.event_key)?.text || '';
  for (const k of ['possessionPct', 'totalShots', 'shotsOnTarget', 'wonCorners', 'foulsCommitted', 'offsides', 'saves', 'yellowCards', 'redCards']) {
    const label = { possessionPct: 'Possession %', totalShots: 'Shots', shotsOnTarget: 'On target', wonCorners: 'Corners', foulsCommitted: 'Fouls', offsides: 'Offsides', saves: 'Saves', yellowCards: 'Yellow cards', redCards: 'Red cards' }[k];
    const hit = new RegExp(`<td align="center">([\\d.]+)</td><td align="center">${label}</td><td align="center">([\\d.]+)</td>`).exec(ftText);
    const want = ['home', 'away'].map((t) => Number(s.stats[t]?.[k]));
    if (!hit) bad.push(`FT STAT missing: ${name} ${label}`); else if (Number(hit[1]) !== want[0] || Number(hit[2]) !== want[1]) bad.push(`FT STAT: ${name} ${label}: message ${hit[1]}-${hit[2]}, ESPN ${want.join('-')}`);
  }
  if (s.ht && !ftText.includes(`Half-time ${s.ht[0]}–${s.ht[1]}`)) bad.push(`HT SCORE in FT message: ${name}, ESPN ${s.ht.join('-')}`);
}

if (on('delays')) {
  console.log('=== DELAYS (seconds)   c-a: happened -> posted | b-a: happened -> bot saw it | c-b: bot saw it -> posted');
  for (const [t, l] of Object.entries(rows)) {
    const k = l.filter((x) => x.a), odd = k.filter((x) => x.c - x.a < 0);
    const good = k.filter((x) => x.c - x.a >= 0);
    console.log(`\n${t}: ${l.length} (${l.length - k.length} without ESPN time, ${odd.length} impossible)`);
    if (good.length) { for (const [n, f] of [['c-a', (x) => x.c - x.a], ['b-a', (x) => x.b - x.a], ['c-b', (x) => x.c - x.b], ['live copy c-b', (x) => x.live - x.b]]) if (n[0] !== 'l' || good.some((x) => x.live)) console.log('  ', n, JSON.stringify(stat(good.map(f).filter((v) => !Number.isNaN(v)))));
      for (const x of [...good].sort((x, y) => y.c - y.a - x.c + x.a).slice(0, 4)) console.log(`   slow: ${x.c - x.a}s  ${hms(x.a)} -> saw ${hms(x.b)} -> posted ${hms(x.c)}  ${x.label}`); }
    for (const x of odd) console.log(`   odd: ${x.c - x.a}s ${hms(x.a)} -> ${hms(x.c)} ${x.label}`);
    if (t === 'lineup') for (const x of l) console.log('  ', hms(x.b), hms(x.c), x.label);
    if (t === 'assist edit') console.log('   after the goal post:', JSON.stringify(stat(l.map((x) => x.after))));
  }
}
if (on('order')) { console.log(`\n=== OUT OF ORDER without a sign: ${inversions.length} (lines marked as published late: ${marked})`); for (const { name, x, top, gap } of inversions) console.log(`${hms(x.c)} ${name}: "${x.label}" (${hms(x.w)}) after "${top.label}" (${hms(top.w)}), ${gap}s`); console.log(`\n=== AFTER HT/FT: ${late.length}\n${late.join('\n')}`); }
if (on('missing')) {
  const text = missing.filter((x) => typeof x === 'string'), obj = missing.filter((x) => x.kind);
  console.log(`\n=== MISSING goals/reds: ${text.length}\n${text.join('\n')}\n\n=== KEY MOMENTS never posted: ${obj.length}`);
  for (const k of new Set(obj.map((x) => x.kind))) { const l = obj.filter((x) => x.kind === k), all = rows['key moment'].length; console.log(`${k}: ${l.length}`); if (!['booking', 'save'].includes(k) || process.argv[3] === 'full') for (const x of l) console.log(`   ${x.name} ${x.d} ${x.text} (${x.w ? hms(x.w) : '?'})`); }
}
if (on('check')) { console.log(`\n=== CHECKS: ${bad.length}\n${bad.join('\n')}\n\n=== LINES THAT DIFFER FROM ESPN NOW: ${unmatched.length}\n${unmatched.join('\n')}`); }
export { playPost, marked, rows, missing, inversions, bad, posts, sent, matches, stat, hms, plain, log, byKey };
