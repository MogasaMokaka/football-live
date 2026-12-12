// Deletes every message the replay show posted (data/replay_log.jsonl). Safe to repeat.
// Usage: node scripts/replay_cleanup.js          only counts them
//        node scripts/replay_cleanup.js --live   deletes them
const fs = require('fs');
const path = require('path');
const { ROOT, env, sleep, tg } = require('./lib/tg');
const LOG = path.join(ROOT, 'data', 'replay_log.jsonl');
(async () => {
  if (!fs.existsSync(LOG)) return console.log('no replay log: nothing to delete');
  const rows = fs.readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const perTopic = {};
  for (const r of rows) perTopic[r.thread] = (perTopic[r.thread] || 0) + 1;
  console.log(`${rows.length} replay messages, by topic ID:`, perTopic);
  if (!process.argv.includes('--live')) return console.log('nothing deleted; add --live to delete them');
  const left = [];
  for (let i = 0; i < rows.length; i += 100) {
    const part = rows.slice(i, i + 100);
    const r = await tg('GENERAL', 'deleteMessages', { chat_id: env.TG_GROUP_ID, message_ids: part.map((x) => x.message_id) });
    console.log(`deleted up to ${part.length}:`, r.ok || r.description);
    if (!r.ok) left.push(...part);
    await sleep(1500);
  }
  if (left.length) fs.writeFileSync(LOG, left.map((x) => JSON.stringify(x)).join('\n') + '\n');
  else fs.renameSync(LOG, LOG.replace('.jsonl', `_deleted_${Date.now()}.jsonl`));
  console.log(left.length ? `${left.length} left in the log, run again` : 'all done');
})();
