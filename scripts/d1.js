// Runs SQL on the live database and prints rows. Usage: node scripts/d1.js "SELECT ..."
const { spawnSync } = require('child_process');
const path = require('path');
const cwd = path.join(__dirname, '..', 'worker');
const r = spawnSync(process.execPath, [path.join(cwd, 'node_modules', 'wrangler', 'bin', 'wrangler.js'), 'd1', 'execute', 'football_live', '--remote', '--yes', '--json', '--command', process.argv[2]], { cwd, encoding: 'utf8', maxBuffer: 1e8 });
try { for (const q of JSON.parse(r.stdout)) console.log(q.results.map((x) => Object.values(x).join(' | ')).join('\n') || `(no rows, ${q.meta.changes} changed)`); } catch { console.log(r.stdout, r.stderr); process.exit(1); }
