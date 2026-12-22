// Backup heartbeat check run by GitHub Actions every 30 min.
// Fails (so GitHub emails the owner) if the Worker's heartbeat is missing or older than 20 minutes,
// or if undelivered alerts are waiting in D1.
import { spawnSync } from 'node:child_process';
import path from 'node:path';

export const MAX_AGE = 20 * 60; // 20 minutes

export function checkHeartbeat(heartbeatValue, undeliveredCount, now) {
  const issues = [];
  if (!heartbeatValue) issues.push('heartbeat missing from D1 (Worker may never have started)');
  else {
    const age = now - Number(heartbeatValue);
    if (Number.isNaN(age) || age > MAX_AGE) issues.push(`heartbeat is stale (${Math.round(age / 60)} min old, limit 20 min): the Worker may be down`);
  }
  if (undeliveredCount > 0) issues.push(`${undeliveredCount} undelivered private alert(s) waiting in D1`);
  return { ok: issues.length === 0, issues };
}

if (import.meta.main) {
  const worker = path.join(import.meta.dirname, '..', 'worker');
  const q = "SELECT value FROM settings WHERE key='heartbeat'; SELECT count(*) AS c FROM undelivered_alerts";
  const r = spawnSync(process.execPath, [path.join(worker, 'node_modules', 'wrangler', 'bin', 'wrangler.js'), 'd1', 'execute', 'football_live', '--remote', '--yes', '--json', '--command', q], { cwd: worker, encoding: 'utf8', maxBuffer: 1e7 });
  let parsed;
  try { parsed = JSON.parse(r.stdout); } catch {
    console.error('Could not query D1:', (r.stderr || r.stdout || 'no answer').replace(/[0-9a-f]{32}/g, '***').slice(-400));
    process.exit(1);
  }
  const hb = parsed[0]?.results?.[0]?.value ?? null;
  const undel = Number(parsed[1]?.results?.[0]?.c || 0);
  const now = Math.floor(Date.now() / 1000);
  const res = checkHeartbeat(hb, undel, now);
  if (res.ok) {
    console.log(`OK: heartbeat is ${now - Number(hb)}s old, 0 undelivered alerts.`);
  } else {
    for (const msg of res.issues) console.error('FAIL:', msg);
    process.exit(1);
  }
}
