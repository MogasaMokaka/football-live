// READ-ONLY. Saves one match day for an audit: the bot's own records (D1) and ESPN's final data.
// Sends nothing and changes nothing. Usage: node scripts/audit_export.js 20261212
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const day = process.argv[2];
if (!/^\d{8}$/.test(day || '')) { console.error('Usage: node scripts/audit_export.js YYYYMMDD (US Eastern match day)'); process.exit(1); }
const cwd = path.join(__dirname, '..', 'worker'), OUT = path.join(__dirname, '..', 'data', 'audit');
fs.mkdirSync(path.join(OUT, 'espn'), { recursive: true });
const save = (f, x) => fs.writeFileSync(path.join(OUT, f), typeof x === 'string' ? x : JSON.stringify(x, null, 1));
// A match day runs from 07:00 to 14:00 the next day in Dar es Salaam, so late results and morning posts are in it.
const from = Date.UTC(+day.slice(0, 4), +day.slice(4, 6) - 1, +day.slice(6), 4) / 1000, to = from + 31 * 3600;
const iso = (t) => new Date(t * 1000).toISOString();
const TABLES = {
  sent_log: `SELECT * FROM sent_log WHERE time>='${iso(from)}' AND time<'${iso(to)}' ORDER BY id`,
  posted_events: `SELECT * FROM posted_events WHERE posted_at>=${from} AND posted_at<${to} ORDER BY id`,
  errors: 'SELECT * FROM errors ORDER BY last_at',
  daily_posts: 'SELECT * FROM daily_posts ORDER BY posted_at',
  matches: `SELECT * FROM matches WHERE kickoff_utc>=${from} AND kickoff_utc<${to} ORDER BY kickoff_utc`,
  results: `SELECT * FROM results WHERE date>='${iso(from)}' AND date<'${iso(to)}' ORDER BY date`,
  tables: 'SELECT * FROM tables', settings: 'SELECT * FROM settings', dry_run_log: 'SELECT * FROM dry_run_log ORDER BY id',
};
const db = {};
for (const [name, q] of Object.entries(TABLES)) {
  if (!/^SELECT /.test(q)) throw new Error('read-only script');
  const r = spawnSync(process.execPath, [path.join(cwd, 'node_modules', 'wrangler', 'bin', 'wrangler.js'), 'd1', 'execute', 'football_live', '--remote', '--yes', '--json', '--command', q], { cwd, encoding: 'utf8', maxBuffer: 1e9 });
  try { db[name] = JSON.parse(r.stdout)[0].results; } catch { throw new Error(`${name}: ${(r.stderr || r.stdout).slice(-300)}`); }
  save(`${name}.json`, db[name]);
  console.log(`${name}: ${db[name].length} rows`);
}
// Readable list of every message and edit, in Dar es Salaam time.
const dar = (t) => new Date(Date.parse(t) + 3 * 3600e3).toISOString().slice(0, 19).replace('T', ' ');
save('messages.txt', db.sent_log.map((r) => `${dar(r.time)} | ${r.league} | ${r.thread} | ${r.kind} (${r.action}) | msg ${r.message_id} | ${r.event_key}\n${r.text}\n`).join('\n'));
(async () => {
  const API = 'https://site.api.espn.com/apis', get = async (u) => { const r = await fetch(API + u); if (!r.ok) throw new Error('ESPN HTTP ' + r.status); return r.json(); };
  for (const l of ['eng.1', 'esp.1', 'ita.1', 'ger.1', 'fra.1']) {
    const board = await get(`/site/v2/sports/soccer/${l}/scoreboard?dates=${day}`);
    save(`espn/board_${l}.json`, board);
    save(`espn/standings_${l}.json`, await get(`/v2/sports/soccer/${l}/standings`));
    for (const e of board.events) save(`espn/summary_${e.id}.json`, await get(`/site/v2/sports/soccer/${l}/summary?event=${e.id}`));
    console.log(`ESPN ${l}: ${board.events.length} matches`);
  }
})();
