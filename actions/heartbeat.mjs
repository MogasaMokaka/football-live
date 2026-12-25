// Backup heartbeat check run by GitHub Actions every 30 min.
// Fails (so GitHub emails the owner) if the Worker's heartbeat is missing or older than 20 minutes,
// or if undelivered alerts are waiting in D1.
import { createD1 } from './d1.mjs';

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

export async function runHeartbeatCheck(db, now = Math.floor(Date.now() / 1000)) {
  const hbRow = await db.first("SELECT value FROM settings WHERE key = ?", ['heartbeat']);
  const undelRow = await db.first('SELECT count(*) AS c FROM undelivered_alerts');
  return checkHeartbeat(hbRow?.value ?? null, Number(undelRow?.c || 0), now);
}

if (import.meta.main) {
  let res;
  try {
    const db = createD1(process.env);
    const now = Math.floor(Date.now() / 1000);
    res = await runHeartbeatCheck(db, now);
    if (res.ok) {
      const hbRow = await db.first("SELECT value FROM settings WHERE key = ?", ['heartbeat']);
      console.log(`OK: heartbeat is ${now - Number(hbRow?.value || now)}s old, 0 undelivered alerts.`);
    }
  } catch (e) {
    console.error('Could not query D1:', e.message);
    process.exit(1);
  }
  if (!res.ok) {
    for (const msg of res.issues) console.error('FAIL:', msg);
    process.exit(1);
  }
}
