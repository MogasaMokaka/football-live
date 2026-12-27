// Gives every main topic the ⚽️ icon and every Live topic the 🎙 icon, then removes any "topic edited" lines it left (none on 2026-12-12).
// Usage: node scripts/set_topic_icons.js
const { env, tg, sleep } = require('./lib/tg');
const { leagues } = require('../config/topics.json');
(async () => {
  const chat_id = env.TG_GROUP_ID, quiet = { chat_id, disable_notification: true };
  const icons = (await tg('GENERAL', 'getForumTopicIconStickers', {})).result;
  const id = (e) => icons.find((s) => s.emoji.replace(/️/g, '') === e)?.custom_emoji_id;
  // A message before and after marks the ID range the service lines fall into. Only these few seconds are cleaned.
  const probe = async () => (await tg('GENERAL', 'sendMessage', { ...quiet, message_thread_id: leagues['eng.1'].live, text: '🔧' })).result.message_id;
  const from = await probe();
  const mainEmoji = { 'uefa.champions': '🏆', 'uefa.europa': '⭐', international: '🎖' };
  for (const [league, t] of Object.entries(leagues)) for (const [kind, emoji] of [['main', mainEmoji[league] || '⚽'], ['live', '🎙']]) {
    if (t[kind]) {
      console.log(league, kind, emoji, 'exists (skipped icon change)');
      continue;
    }
    const icon = id(emoji);
    const r = icon ? await tg('GENERAL', 'editForumTopic', { chat_id, message_thread_id: t[kind], icon_custom_emoji_id: icon }) : { description: 'icon not allowed' };
    console.log(league, kind, emoji, r.ok || r.description);
    await sleep(1200);
  }
  const to = await probe();
  for (let m = from; m <= to; m++) { const r = await tg('GENERAL', 'deleteMessage', { chat_id, message_id: m }); console.log('removed', m, r.ok || r.description); await sleep(300); }
})();
