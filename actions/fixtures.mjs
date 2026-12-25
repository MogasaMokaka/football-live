// Fills the "next 7 days" fixture cache for the General bot's 📅 Next screen (cmd_cache keys week:<slug>).
// The Worker itself only stores today's and tomorrow's fixtures, and reading a whole week for 23 competitions in one
// button tap would break the Worker's 10 ms CPU limit. So GitHub Actions does it, at most once an hour:
// one ESPN call per competition (the scoreboard header accepts a date range), 23 calls in all.
// Usage: node actions/fixtures.mjs [--force] [--print]   (--print: show what would be stored, write nothing)
import { ALL_COMPS, compOf } from '../worker/src/competitions.js';
import { espnDay, isNationalATeam } from '../worker/src/espn.js';
import { createD1 } from './d1.mjs';

const HOUR = 3600, KEEP = 3 * HOUR; // rows stay usable 3 hours, so one or two failed runs change nothing
const PRINT = process.argv.includes('--print'), FORCE = process.argv.includes('--force');

// Turns one scoreboard-header answer into compact rows: [event id, kickoff, home, away]. Only matches still to be played.
export function parseWeek(json, slug, shortOf = new Map()) {
  const events = json?.sports?.[0]?.leagues?.[0]?.events || [];
  const friendly = !!compOf(slug)?.friendly;
  const name = (c) => shortOf.get(String(c.id)) || c.shortDisplayName || c.displayName || c.name || '?';
  const out = [];
  for (const e of events) {
    const state = e.fullStatus?.type?.state || e.status;
    if (state !== 'pre' || /POSTPONED|CANCEL/i.test(e.fullStatus?.type?.name || '')) continue;
    const home = (e.competitors || []).find((c) => c.homeAway === 'home'), away = (e.competitors || []).find((c) => c.homeAway === 'away');
    if (!home || !away) continue;
    if (friendly && !(isNationalATeam(home.displayName) && isNationalATeam(away.displayName))) continue;
    out.push([String(e.id), Math.floor(Date.parse(e.date) / 1000), name(home), name(away)]);
  }
  return out.sort((a, b) => a[1] - b[1]);
}

export async function refreshWeekFixtures(db, { now = Math.floor(Date.now() / 1000), print = false, force = false, fetchImpl = globalThis.fetch } = {}) {
  if (!force && !print) {
    const row = await db.first("SELECT min(expires_at) AS e, count(*) AS c FROM cmd_cache WHERE key LIKE ?", ['week:%']);
    if (row?.c >= ALL_COMPS.length && row.e - KEEP > now - HOUR) {
      return { skipped: true, total: 0, comps: 0, failed: 0 };
    }
  }
  // Short team names the Worker already knows, by ESPN team ID (the header only has full names).
  const teams = await db.all('SELECT home_id AS id, home_short AS s FROM matches WHERE home_short IS NOT NULL AND home_id IS NOT NULL UNION SELECT away_id, away_short FROM matches WHERE away_short IS NOT NULL AND away_id IS NOT NULL');
  const shortOf = new Map(teams.map((t) => [String(t.id), t.s]));
  const range = `${espnDay(now)}-${espnDay(now + 7 * 86400)}`;
  const writes = [];
  let failed = 0, total = 0;
  for (const slug of ALL_COMPS) {
    try {
      const r = await fetchImpl(`https://site.web.api.espn.com/apis/v2/scoreboard/header?sport=soccer&league=${slug}&dates=${range}`, { signal: AbortSignal.timeout(15000), headers: { accept: 'application/json' } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const rows = parseWeek(await r.json(), slug, shortOf);
      total += rows.length;
      if (print) console.log(slug, rows.length, rows.slice(0, 2).map((x) => `${x[2]} v ${x[3]} ${new Date(x[1] * 1000).toISOString()}`).join('; '));
      writes.push({ key: `week:${slug}`, value: JSON.stringify(rows), expiresAt: now + KEEP });
    } catch (e) {
      failed++;
      console.log(`${slug}: ${e.message}`); // the old rows stay until they expire
    }
  }
  if (!print) {
    for (const w of writes) {
      await db.query(
        'INSERT INTO cmd_cache (key, value, expires_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at',
        [w.key, w.value, w.expiresAt],
      );
    }
  }
  return { skipped: false, total, comps: writes.length, failed };
}

async function main() {
  const db = createD1(process.env);
  const res = await refreshWeekFixtures(db, { print: PRINT, force: FORCE });
  if (res.skipped) { console.log('week fixtures are fresh, nothing to do'); return; }
  console.log(`week fixtures: ${res.total} matches in ${res.comps} competitions${res.failed ? `, ${res.failed} failed` : ''}${PRINT ? ' (print only, nothing written)' : ''}`);
  if (res.failed === ALL_COMPS.length) process.exit(1);
}
if (process.argv[1]?.endsWith('fixtures.mjs')) await main();
