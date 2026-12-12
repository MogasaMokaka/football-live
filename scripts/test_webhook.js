// Sends fake updates to the real webhook address, the way Telegram would. Usage: node scripts/test_webhook.js [pause|resume|status]
const { env } = require('./lib/tg');
const URL_ = 'https://football-live.f1-telegram-bot-worker.workers.dev/telegram';
const id = Number(env.TG_OWNER_CHAT_ID);
const send = async (name, text, { from = id, chat = { id, type: 'private' }, secret = env.TG_WEBHOOK_SECRET, method = 'POST' } = {}) => {
  const r = await fetch(URL_, { method, headers: secret ? { 'x-telegram-bot-api-secret-token': secret } : {}, ...(method === 'POST' && { body: JSON.stringify({ message: { text, from: { id: from }, chat } }) }) });
  console.log(name.padEnd(34), r.status);
};
(async () => {
  const only = process.argv[2];
  if (only) return send('owner: ' + only, '/' + only);
  await send('no secret', '/pause', { secret: null });
  await send('wrong secret', '/pause', { secret: 'nope' });
  await send('plain visit', '', { method: 'GET' });
  await send('stranger (right secret)', '/pause', { from: 1, chat: { id: 1, type: 'private' } });
  await send('owner, but in the group', '/pause', { chat: { id: Number(env.TG_GROUP_ID), type: 'supergroup' } });
})();
