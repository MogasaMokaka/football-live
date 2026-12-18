// Points the General bot at the Worker and gives the owner a command menu. Safe to repeat.
// The webhook secret is created once, kept in .env and stored in the Worker. It is never printed.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { ROOT, env, tg } = require('./lib/tg');
const URL_ = 'https://football-live.f1-telegram-bot-worker.workers.dev/telegram';
(async () => {
  if (!env.TG_WEBHOOK_SECRET) {
    env.TG_WEBHOOK_SECRET = crypto.randomBytes(32).toString('hex');
    const file = path.join(ROOT, '.env');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').trimEnd() + `\nTG_WEBHOOK_SECRET=${env.TG_WEBHOOK_SECRET}\n`);
  }
  const cwd = path.join(ROOT, 'worker');
  const p = spawnSync(process.execPath, [path.join(cwd, 'node_modules', 'wrangler', 'bin', 'wrangler.js'), 'secret', 'put', 'TG_WEBHOOK_SECRET'], { cwd, input: env.TG_WEBHOOK_SECRET, encoding: 'utf8' });
  console.log('secret stored in the Worker:', p.status === 0);
  if (p.status !== 0) process.exit(1);
  const w = await tg('GENERAL', 'setWebhook', { url: URL_, secret_token: env.TG_WEBHOOK_SECRET, allowed_updates: ['message', 'callback_query'], drop_pending_updates: true });
  console.log('webhook set:', w.ok || w.description);
  const member = [
    { command: 'live', description: 'All live matches right now' },
    { command: 'next', description: 'Next 10 upcoming kickoffs' },
    { command: 'table', description: 'League or UEFA standings table' },
    { command: 'topscorers', description: 'Top 10 scorers and assists' },
    { command: 'help', description: 'Show available commands' },
  ];
  const cm = await tg('GENERAL', 'setMyCommands', { scope: { type: 'all_private_chats' }, commands: member });
  console.log('member command menu:', cm.ok || cm.description);
  const c = await tg('GENERAL', 'setMyCommands', { scope: { type: 'chat', chat_id: env.TG_OWNER_CHAT_ID }, commands: [...member, { command: 'status', description: 'What the bot is doing' }, { command: 'pause', description: 'Stop all group messages now' }, { command: 'resume', description: 'Start again' }] });
  console.log('owner command menu:', c.ok || c.description);
  const i = await tg('GENERAL', 'getWebhookInfo', {});
  console.log('pending:', i.result.pending_update_count, '| last error:', i.result.last_error_message || 'none');
})();
