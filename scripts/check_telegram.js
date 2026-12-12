// Read-only Telegram checks. Sends nothing. Never prints tokens or the owner's ID.
// getUpdates is called without an offset, so no updates are consumed.
const fs = require('fs');
const path = require('path');
const ENV = path.join(__dirname, '..', '.env');
let text = fs.readFileSync(ENV, 'utf8').replace(/^﻿/, '');
const env = {};
for (const l of text.split(/\r?\n/)) {
  const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}
const mask = (t) => (t ? t.slice(0, 6) + '***' : '(empty)');
const BOTS = ['GENERAL', 'EPL', 'LALIGA', 'SERIEA', 'BUNDESLIGA', 'LIGUE1'];

async function api(token, method, params = {}) {
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/${method}?` + new URLSearchParams(params));
    return await r.json();
  } catch (e) {
    return { ok: false, description: 'network error: ' + (e.cause?.code || e.name) };
  }
}
function setEnv(key, value) {
  const re = new RegExp(`^\\s*${key}\\s*=.*$`, 'm');
  text = re.test(text) ? text.replace(re, `${key}=${value}`) : text.trimEnd() + `\n${key}=${value}\n`;
  fs.writeFileSync(ENV, text);
  env[key] = String(value);
}

(async () => {
  const me = {};
  const seen = new Map();
  for (const b of BOTS) {
    const t = env['TG_TOKEN_' + b];
    if (!t) { console.log(b, 'token EMPTY'); continue; }
    if (seen.has(t)) console.log(`WARNING ${b} has the same token as ${seen.get(t)}`);
    seen.set(t, b);
    const r = await api(t, 'getMe');
    if (r.ok) { me[b] = r.result; console.log(b, mask(t), 'valid @' + r.result.username, `"${r.result.first_name}"`); }
    else console.log(b, mask(t), 'INVALID:', r.description);
  }
  const g = env.TG_TOKEN_GENERAL;
  const wh = await api(g, 'getWebhookInfo');
  console.log('webhook set:', Boolean(wh.result?.url), '| pending updates:', wh.result?.pending_update_count);
  // Telegram does not allow getUpdates while the Worker's webhook is set; the IDs are already in .env then.
  const u = wh.result?.url ? { ok: true, result: [] } : await api(g, 'getUpdates', { limit: 100, allowed_updates: JSON.stringify(['message', 'my_chat_member', 'chat_member']) });
  if (!u.ok) console.log('getUpdates failed:', u.description);
  const groups = new Map(); const starters = new Map();
  for (const x of u.result || []) {
    const m = x.message || x.my_chat_member;
    if (!m) continue;
    console.log('update:', Object.keys(x)[1], '| chat type:', m.chat.type, '| title:', m.chat.title || '-', '| text:', x.message ? JSON.stringify((m.text || '(no text)').slice(0, 20)) : '-', '|', new Date(m.date * 1000).toISOString());
    if (['supergroup', 'group'].includes(m.chat.type)) groups.set(m.chat.id, { title: m.chat.title, type: m.chat.type });
    if (m.migrate_to_chat_id) groups.set(m.migrate_to_chat_id, { title: m.chat.title, type: 'supergroup' });
    if (m.chat.type === 'private' && /^\/start/.test(m.text || '')) starters.set(m.chat.id, true);
  }
  const supers = [...groups].filter(([, v]) => v.type === 'supergroup');
  console.log('supergroups found:', supers.length, '| people who sent /start:', starters.size);
  if (!env.TG_GROUP_ID && supers.length === 1) setEnv('TG_GROUP_ID', supers[0][0]);
  if (!env.TG_OWNER_CHAT_ID && starters.size === 1) setEnv('TG_OWNER_CHAT_ID', [...starters.keys()][0]);
  console.log('TG_GROUP_ID', env.TG_GROUP_ID ? 'set' : 'MISSING', '| TG_OWNER_CHAT_ID', env.TG_OWNER_CHAT_ID ? 'set' : 'MISSING');
  if (!env.TG_GROUP_ID) return;
  const c = await api(g, 'getChat', { chat_id: env.TG_GROUP_ID });
  if (!c.ok) { console.log('getChat failed:', c.description); return; }
  console.log('group:', c.result.title, '| type:', c.result.type, '| is_forum:', c.result.is_forum === true, '| public username:', c.result.username || 'none');
  console.log('member permissions:', JSON.stringify(c.result.permissions));
  for (const b of BOTS) {
    if (!me[b]) continue;
    const r = await api(env['TG_TOKEN_' + b], 'getChatMember', { chat_id: env.TG_GROUP_ID, user_id: me[b].id });
    if (!r.ok) { console.log(b, 'getChatMember failed:', r.description); continue; }
    const missing = ['can_manage_topics', 'can_pin_messages', 'can_delete_messages'].filter((k) => !r.result[k]);
    console.log(b, r.result.status, '| missing:', missing.join(', ') || 'none');
  }
})();
