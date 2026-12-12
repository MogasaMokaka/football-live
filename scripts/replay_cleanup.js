// Deletes every message the replay show posted (data/replay_log.jsonl) and proves that each one is gone.
// A bot cannot see messages posted by another bot, not even as an admin: for those, deleteMessages says "ok" and
// skips them, and any check says "not found". So every message is deleted AND checked by the bot that posted it.
// Usage: node scripts/replay_cleanup.js                 only counts them and checks which still exist
//        node scripts/replay_cleanup.js --live [--max N] deletes them (the first N only)
//        node scripts/replay_cleanup.js --search FROM TO  lists messages of any bot in that ID range, deletes nothing
const fs = require('fs');
const path = require('path');
const { ROOT, env, sleep, tg } = require('./lib/tg');
const { leagues } = require('../config/topics.json');
const LOG = path.join(ROOT, 'data', 'replay_log.jsonl');
const NAMES = { 'eng.1': 'EPL', 'esp.1': 'LALIGA', 'ita.1': 'SERIEA', 'ger.1': 'BUNDESLIGA', 'fra.1': 'LIGUE1' };
const BOT_OF = Object.fromEntries(Object.entries(leagues).flatMap(([l, t]) => [[t.main, NAMES[l]], [t.live, NAMES[l]]]));
const arg = (name, n = 1) => { const i = process.argv.indexOf(name); return i < 0 ? null : Number(process.argv[i + n]); };

// Connection problems and Telegram server errors are tried again; anything else is an answer.
async function ask(bot, method, body) {
  let r;
  for (let i = 0; i < 6; i++) {
    r = await tg(bot, method, body);
    if (r.ok || !(r.network || r.error_code === 429 || r.error_code >= 500)) return r;
    await sleep(2000 * (i + 1));
  }
  return r;
}
// Does the message exist? Tries to forward it to the owner's private chat. League bots may not write there, so nothing
// arrives, but Telegram looks for the message first: "Forbidden" means found. Returns true, false or null (unknown).
async function exists(bot, message_id) {
  const r = await ask(bot, 'forwardMessage', { chat_id: env.TG_OWNER_CHAT_ID, from_chat_id: env.TG_GROUP_ID, message_id, disable_notification: true });
  if (r.ok) { await ask(bot, 'deleteMessage', { chat_id: env.TG_OWNER_CHAT_ID, message_id: r.result.message_id }); return true; }
  if (/message to forward not found/i.test(r.description)) return false;
  if (r.error_code === 403 || /can't be forwarded/i.test(r.description)) return true;
  console.log(`  ${message_id}: unclear answer: ${r.description}`);
  return null;
}

async function search(from, to) {
  for (const bot of ['GENERAL', ...Object.values(NAMES)]) {
    const found = [], unknown = [];
    for (let id = from; id <= to; id++) { const e = await exists(bot, id); if (e) found.push(id); else if (e === null) unknown.push(id); await sleep(60); }
    console.log(`${bot.padEnd(10)} sees: ${found.join(', ') || 'none'}${unknown.length ? ` | could not check: ${unknown.join(', ')}` : ''}`);
  }
}

(async () => {
  if (process.argv.includes('--search')) return search(arg('--search'), arg('--search', 2));
  if (!fs.existsSync(LOG)) return console.log('no replay log: nothing to delete');
  const all = fs.readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((r) => ({ ...r, bot: r.bot || BOT_OF[r.thread] }));
  const live = process.argv.includes('--live'), rows = all.slice(0, arg('--max') ?? all.length);
  const topics = {}, left = all.slice(rows.length);
  for (const r of rows) {
    const t = (topics[`topic ${r.thread} (${r.bot})`] ??= { logged: 0, existed: 0, deleted: 0, 'already gone': 0, 'still there or unknown': 0 });
    t.logged++;
    const was = await exists(r.bot, r.message_id);
    if (was) t.existed++;
    let now = was;
    for (let i = 0; live && now !== false && i < 3; i++) {
      const d = await ask(r.bot, 'deleteMessage', { chat_id: env.TG_GROUP_ID, message_id: r.message_id });
      if (!d.ok) console.log(`  ${r.message_id}: ${d.description}`);
      await sleep(250);
      now = await exists(r.bot, r.message_id);
    }
    // Only a message that was there and is proven gone counts as deleted.
    if (now === false) t[was === false ? 'already gone' : 'deleted']++; else { t['still there or unknown']++; left.push(r); }
    await sleep(100);
  }
  console.table(topics);
  if (!live) return console.log('nothing deleted; add --live to delete them');
  if (left.length) fs.writeFileSync(LOG, left.map((x) => JSON.stringify(x)).join('\n') + '\n');
  else fs.renameSync(LOG, LOG.replace('.jsonl', `_deleted_${Date.now()}.jsonl`));
  console.log(left.length ? `${left.length} left in the log, run again` : 'all done: every logged message is proven gone');
})();
