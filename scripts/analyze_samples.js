// Summarises data/samples/. Read-only, offline.
const fs = require('fs');
const path = require('path');
const DIR = path.join(__dirname, '..', 'data', 'samples');
const read = (f) => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
const files = fs.readdirSync(DIR);
const inc = (m, k) => m.set(k, (m.get(k) || 0) + 1);
const show = (m) => [...m].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} (${v})`).join(', ');
const kb = (f) => fs.statSync(path.join(DIR, f)).size / 1024;
const range = (a) => `${Math.min(...a).toFixed(0)}-${Math.max(...a).toFixed(0)} KB, avg ${(a.reduce((x, y) => x + y, 0) / a.length).toFixed(0)}`;

console.log('== Fixtures today/tomorrow (Dar es Salaam time)');
const dar = (d, o) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Dar_es_Salaam', ...o }).format(new Date(d));
const today = dar(Date.now(), { dateStyle: 'short' });
const events = new Map();
for (const f of files.filter((f) => /scoreboard_2/.test(f))) for (const e of read(f).events) events.set(e.id, { ...e, league: f.slice(0, 5) });
for (const e of [...events.values()].filter((e) => dar(e.date, { dateStyle: 'short' }) === today).sort((a, b) => a.date.localeCompare(b.date)))
  console.log(dar(e.date, { timeStyle: 'short' }), e.league, e.id, e.name, e.status.type.name);

const key = new Map(), com = new Map(), untyped = new Map(), board = new Map(), forms = new Map();
const perLeague = {}, odd = [], special = [];
const abbr = new Map();
let noAbbr = 0;
for (const f of files.filter((f) => /_summary_/.test(f))) {
  const j = read(f), l = f.slice(0, 5);
  const p = (perLeague[l] ??= { matches: 0, goals: 0, textAssist: 0, participantAssist: 0, og: 0, pen: 0, noAssist: 0, startersOk: 0, formation: 0, subs: 0, usedSubs: 0, sides: 0 });
  p.matches++;
  for (const k of j.keyEvents || []) {
    inc(key, k.type.text);
    if (/\bVAR\b|[Dd]isallow|OVERTURN/.test(k.type.text + ' ' + (k.text || ''))) special.push(`${f} KEY [${k.type.text}] ${k.clock?.displayValue} ${k.text}`);
    if (k.scoringPlay && !k.shootout) {
      p.goals++;
      const own = /own goal/i.test(k.type.text), pen = /penalty/i.test(k.type.text);
      const named = /assisted by/i.test(k.text || '');
      if (own) p.og++; else if (pen) p.pen++; else if (named) p.textAssist++; else p.noAssist++;
      if (!own && k.participants?.length > 1) p.participantAssist++;
      if (!own && named !== (k.participants?.length > 1)) odd.push(`${f} ${k.type.text}: ${k.text} participants=${k.participants?.length}`);
    }
  }
  for (const c of j.commentary || []) {
    if (c.play?.type?.text) inc(com, c.play.type.text);
    else inc(untyped, (c.text || '').replace(/[^\s.]*\d[^\s.]*/g, '#').split(/[.(]/)[0].slice(0, 45));
    if (/\bVAR\b|[Dd]isallow|OVERTURN/.test(c.text || '')) special.push(`${f} COMMENTARY [${c.play?.type?.text || 'no type'}] ${c.time?.displayValue} ${c.text}`);
  }
  for (const r of j.rosters || []) {
    p.sides++;
    if ((r.roster || []).filter((x) => x.starter).length === 11) p.startersOk++;
    if (r.formation) { p.formation++; inc(forms, r.formation); }
    if ((r.roster || []).some((x) => !x.starter)) p.subs++;
    if ((r.roster || []).some((x) => x.subbedIn)) p.usedSubs++;
  }
  for (const c of j.header.competitions[0].competitors) {
    if (!c.team.abbreviation) noAbbr++;
    const k2 = l + ' ' + c.team.abbreviation;
    if (!abbr.has(k2)) abbr.set(k2, new Set());
    abbr.get(k2).add(c.team.displayName);
  }
}
for (const e of events.values()) for (const d of e.competitions[0].details || []) inc(board, d.type.text + (d.redCard ? ' [redCard]' : '') + (d.ownGoal ? ' [ownGoal]' : '') + (d.penaltyKick ? ' [penaltyKick]' : ''));
console.log('\n== a) keyEvents types\n' + show(key));
console.log('\n== b) commentary types\n' + show(com));
console.log('\nuntyped commentary (top 40)\n' + show(new Map([...untyped].sort((a, b) => b[1] - a[1]).slice(0, 40))));
console.log('\nscoreboard detail types\n' + show(board));
console.log('\n== VAR / disallowed mentions: ' + special.length + '\n' + special.join('\n'));
console.log('\n== c/d) goals, assists, rosters per league'); console.table(perLeague);
console.log('assist text and participants disagree:', odd.length, '\n' + odd.slice(0, 10).join('\n'));
console.log('formations:', show(forms));
console.log('\n== e) abbreviations: ' + abbr.size + ', missing ' + noAbbr);
console.log([...abbr].map(([k, v]) => `${k}=${[...v].join('|')}`).join('; '));
console.log('\n== f) sizes');
console.log('summary', range(files.filter((f) => /_summary_/.test(f)).map(kb)));
for (const f of files.filter((f) => /scoreboard_2/.test(f))) { const n = read(f).events.length; if (n >= 4) console.log(f, n + ' matches', kb(f).toFixed(0) + ' KB'); }
console.log('\n== standings');
for (const f of files.filter((f) => /standings/.test(f))) {
  const j = read(f), t = j.children?.[0]?.standings?.entries || [];
  const s = (e, n) => e.stats.find((x) => x.name === n)?.displayValue;
  const top = [...t].sort((a, b) => s(a, 'rank') - s(b, 'rank'))[0];
  console.log(f, t.length + ' teams; leader', top?.team.displayName, 'P' + s(top, 'gamesPlayed'), s(top, 'points') + ' pts; stats:', top?.stats.map((x) => x.name).join(','));
}
