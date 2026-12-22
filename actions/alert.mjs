// Runs only when a workflow run failed. Tells the owner privately, at most once an hour: GitHub's own list of failed
// runs says which of them already sent an alert, so no database is needed (the database may be the problem).
import { tellOwner } from '../worker/src/telegram.js';

export function shouldAlert(failures, now) {
  let last = -Infinity; // the time of the latest alert, replayed from the start of the list
  for (const t of [...failures].sort((a, b) => a - b)) if (t < now && t - last >= 3600) last = t;
  return now - last >= 3600;
}
if (import.meta.main) {
  const e = process.env, ms = (x) => Date.parse(x) / 1000;
  let times = [];
  try {
    const r = await fetch(`${e.GITHUB_API_URL}/repos/${e.GITHUB_REPOSITORY}/actions/workflows/daily.yml/runs?status=failure&per_page=100`, { headers: { authorization: `Bearer ${e.GITHUB_TOKEN}`, accept: 'application/vnd.github+json' } });
    times = (await r.json()).workflow_runs.filter((x) => String(x.id) !== e.GITHUB_RUN_ID).map((x) => ms(x.run_started_at)).filter((t) => Date.now() / 1000 - t < 86400);
  } catch (x) { console.log('could not read earlier runs:', x.message); }
  if (shouldAlert(times, Date.now() / 1000)) {
    const r = await tellOwner(e, `⚠️ Football Live: a daily posts run on GitHub failed.\nThe next run, in about 15 minutes, tries again.\n${e.GITHUB_SERVER_URL}/${e.GITHUB_REPOSITORY}/actions/runs/${e.GITHUB_RUN_ID}`);
    console.log('owner told:', r.ok || r.error);
  } else console.log('owner was told less than an hour ago');
}
