// Measures how quickly ESPN publishes live events. Sends nothing anywhere.
// Usage: node scripts/live_probe.js <league> <eventId> [minutes=210]
// Polls the scoreboard every 60 s and the summary every 180 s; log goes to data/probe/.
const fs = require('fs');
const path = require('path');
const [league, eventId, mins = '210'] = process.argv.slice(2);
const minutes = Number(mins);
if (!/^[a-z]+\.\d$/.test(league || '') || !/^\d+$/.test(eventId || '') || !(minutes > 0)) {
  console.error('Usage: node scripts/live_probe.js <league> <eventId> [minutes=210]');
  process.exit(1);
}
const BASE = `https://site.api.espn.com/apis/site/v2/sports/soccer/${league}`;
const OUT = path.join(__dirname, '..', 'data', 'probe');
fs.mkdirSync(OUT, { recursive: true });
const FILE = path.join(OUT, `${league}_${eventId}_${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl`);
const seen = new Map();
const lags = { scoreboard: [], keyEvent: [], commentary: [] };
let clock = '?', state = 'pre', boardDate = null;
const primed = new Set();

function log(o) {
  const row = { at: new Date().toISOString(), matchClock: clock, ...o };
  fs.appendFileSync(FILE, JSON.stringify(row) + '\n');
  console.log(row.at.slice(11, 19), `[${clock}]`, o.kind, o.eventClock || '', o.type || '', (o.text || '').slice(0, 110), o.lagSec != null ? `(+${o.lagSec}s)` : '');
}
async function get(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(20000), headers: { 'cache-control': 'no-cache' } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
// New item, changed text, or an item ESPN removed (how a ruled-out goal may appear).
function track(source, items) {
  const first = !primed.has(source);
  const now = new Set(items.map((i) => i.id));
  for (const i of items) {
    const old = seen.get(i.id);
    if (old === undefined) {
      const lagSec = i.wallclock ? Math.round((Date.now() - Date.parse(i.wallclock)) / 1000) : null;
      if (!first && lagSec != null) lags[source].push(lagSec);
      log({ kind: 'new ' + source, backlog: first, ...i, lagSec });
    } else if (old.text !== i.text || old.type !== i.type) log({ kind: 'CHANGED ' + source, ...i, before: old.text });
    seen.set(i.id, { source, text: i.text, type: i.type });
  }
  for (const [id, v] of seen) if (v.source === source && !now.has(id)) { log({ kind: 'REMOVED ' + source, id, type: v.type, text: v.text }); seen.delete(id); }
  primed.add(source);
}
let lastBoard = '';
async function scoreboard() {
  // Ask for the match's own day, so the event stays on the board after midnight.
  const j = await get(`${BASE}/scoreboard${boardDate ? '?dates=' + boardDate : ''}`);
  const e = j.events.find((x) => x.id === eventId);
  if (!e) { log({ kind: 'warning', text: 'event not on the scoreboard' }); return; }
  clock = e.status.displayClock; state = e.status.type.state;
  const c = e.competitions[0];
  const line = `${e.status.type.name} ${c.competitors.map((t) => `${t.team.displayName} ${t.score}`).join(' - ')}`;
  if (line !== lastBoard) { log({ kind: 'SCORE/STATUS', text: line }); lastBoard = line; }
  track('scoreboard', (c.details || []).map((d) => ({ id: `s${d.type.id}-${d.clock.value}-${d.athletesInvolved?.[0]?.id || ''}`, type: d.type.text, eventClock: d.clock.displayValue, text: d.athletesInvolved?.map((a) => a.displayName).join(', ') || '' })));
}
let hadRosters = false;
async function summary() {
  const j = await get(`${BASE}/summary?event=${eventId}`);
  if (!boardDate) {
    const d = j.header?.competitions?.[0]?.date;
    if (d) boardDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(d)).replace(/-/g, '');
  }
  const ready = (j.rosters || []).filter((r) => (r.roster || []).filter((p) => p.starter).length === 11).length === 2;
  if (ready && !hadRosters) { hadRosters = true; log({ kind: 'LINEUPS AVAILABLE', text: j.rosters.map((r) => `${r.team.displayName} ${r.formation || 'no formation'}`).join(' | ') }); }
  track('keyEvent', (j.keyEvents || []).map((k) => ({ id: 'k' + k.id, type: k.type?.text, eventClock: k.clock?.displayValue, text: k.text || '', wallclock: k.wallclock })));
  // Two commentary lines can share one play ID (a foul and the free kick it gives), so number them.
  const uses = {};
  const cid = (c) => (c.play?.id ? `c${c.play.id}-${(uses[c.play.id] = (uses[c.play.id] || 0) + 1)}` : `seq${c.sequence}`);
  track('commentary', (j.commentary || []).map((c) => ({ id: cid(c), type: c.play?.type?.text || 'no type', eventClock: c.time?.displayValue, text: c.text || '', wallclock: c.play?.wallclock })));
}
async function safe(name, fn) { try { await fn(); } catch (e) { log({ kind: 'error', text: `${name}: ${e.message}` }); } }
function finish(why) {
  for (const [k, a] of Object.entries(lags)) if (a.length) { a.sort((x, y) => x - y); console.log(`${k}: ${a.length} timed items, delay median ${a[a.length >> 1]}s, max ${a.at(-1)}s`); }
  console.log(`${why} Log: ${FILE}`);
  process.exit(0);
}
process.on('SIGINT', () => finish('Stopped.'));
(async () => {
  const end = Date.now() + minutes * 60000;
  console.log(`Probing ${league} ${eventId} for up to ${minutes} min. Log: ${FILE}`);
  let postSince = 0;
  for (let tick = 0; Date.now() < end; tick++) {
    const start = Date.now();
    if (tick % 3 === 0) await safe('summary', summary);
    await safe('scoreboard', scoreboard);
    if (state === 'post') { postSince ||= Date.now(); if (Date.now() - postSince > 10 * 60000) finish('Match over.'); }
    await new Promise((r) => setTimeout(r, Math.max(0, 60000 - (Date.now() - start))));
  }
  finish('Time is up.');
})();
