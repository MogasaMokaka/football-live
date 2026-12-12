// End-to-end check of the real queue: a goal-style message in both Premier League topics, then a correction and a
// reply, then everything is deleted again. Usage: node scripts/test_queue_live.js
// With --load: 8 messages in one run instead, to measure CPU with wrangler tail.
const { spawnSync } = require('child_process');
const path = require('path');
const { env, sleep, tg } = require('./lib/tg');
const cwd = path.join(__dirname, '..', 'worker');
const sql = (q) => JSON.parse(spawnSync(process.execPath, [path.join(cwd, 'node_modules', 'wrangler', 'bin', 'wrangler.js'), 'd1', 'execute', 'football_live', '--remote', '--yes', '--json', '--command', q], { cwd, encoding: 'utf8' }).stdout).at(-1).results;
const add = (key, kind, topic, prio, target, p) => `INSERT INTO posted_events (event_key,event_id,league,kind,telegram_chat_thread,status,payload,posted_at,prio,target) VALUES ('test:${key}','test','eng.1','${kind}','${topic}','queued','${JSON.stringify(p)}',unixepoch(),${prio},${target ? `'test:${target}'` : 'NULL'})`;
const wait = async () => { for (let i = 0; i < 30; i++) { await sleep(6000); if (!sql("SELECT 1 FROM posted_events WHERE event_id='test' AND status IN ('queued','sending')").length) return; } throw new Error('queue not emptied in 3 minutes'); };
(async () => {
  try {
    if (process.argv.includes('--load')) {
      sql(Array.from({ length: 8 }, (_, i) => add('load' + i, 'goal', i % 2 ? 'live' : 'main', 0, null, { action: 'post', text: `🔧 load test ${i + 1} of 8`, rich: false })).join(';'));
      await wait();
      return;
    }
    sql([add('g', 'goal', 'main', 0, null, { action: 'post', text: '🔧 queue test', rich: false }), add('g@live', 'goal', 'live', 0, null, { action: 'post', text: '🔧 queue test', rich: false }),
      add('ft', 'fulltime', 'main', 2, null, { action: 'post', text: '<h3>🔧 rich queue test</h3>', rich: true })].join(';'));
    await wait();
    sql(['', '@live'].flatMap((s) => [add('g:off' + s, 'goal_off', s ? 'live' : 'main', 0, 'g' + s, { action: 'reply', text: '🔧 reply test', rich: false }), add('g:e1' + s, 'goal_edit', s ? 'live' : 'main', 1, 'g' + s, { action: 'edit', text: '🔧 queue test, edited', rich: false })]).join(';'));
    await wait();
  } finally {
    for (const r of sql("SELECT event_key, telegram_chat_thread AS t, status, telegram_message_id AS id FROM posted_events WHERE event_id='test' ORDER BY id")) console.log(r.event_key, r.t, r.status, r.id);
    for (const r of sql("SELECT DISTINCT telegram_message_id AS id FROM posted_events WHERE event_id='test' AND telegram_message_id IS NOT NULL")) console.log('deleted', r.id, (await tg('EPL', 'deleteMessage', { chat_id: env.TG_GROUP_ID, message_id: r.id })).ok);
    sql("DELETE FROM posted_events WHERE event_id='test'; DELETE FROM sent_log WHERE event_key LIKE 'test:%'");
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
