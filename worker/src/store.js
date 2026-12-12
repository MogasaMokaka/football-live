// Database writes and message delivery. Rule: write only when something changed.
import { call, isDry } from './telegram.js';

export const load = (row) => ({ ...row, state: { n: 0, goals: [], reds: [], seen: [], ...JSON.parse(row.state || '{}') } });
// The clock ticks every minute, so on its own it does not count as a change.
export const snapshot = (m) => JSON.stringify([m.status, m.kickoff_utc, m.home_score, m.away_score, m.state]);

// Claims every event key and saves the match in one transaction, then delivers only the keys it won.
export async function commit(env, m, before, ops, now) {
  const stmts = ops.map((o) => env.DB.prepare(
    'INSERT INTO posted_events (event_key, event_id, league, kind, telegram_chat_thread, status, payload, posted_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT (event_key) DO NOTHING RETURNING event_key',
  ).bind(o.key, m.event_id, m.league, o.kind, o.topic, isDry(env) ? 'dry' : 'sending', null, now));
  if (snapshot(m) !== before) {
    stmts.push(env.DB.prepare('UPDATE matches SET status=?, kickoff_utc=?, home_score=?, away_score=?, clock=?, state=?, updated_at=? WHERE event_id=?')
      .bind(m.status, m.kickoff_utc, m.home_score, m.away_score, m.clock, JSON.stringify(m.state), now, m.event_id));
  }
  if (!stmts.length) return;
  const res = await env.DB.batch(stmts);
  const won = ops.filter((_, i) => res[i].results.length);
  if (won.length) await deliver(env, m.league, won, now);
}

async function deliver(env, league, ops, now) {
  const t = await env.DB.prepare('SELECT key, value FROM settings WHERE key IN (?, ?)').bind(`topic:${league}:main`, `topic:${league}:live`).all();
  const thread = Object.fromEntries(t.results.map((r) => [r.key.split(':')[2], Number(r.value)]));
  if (isDry(env)) {
    const time = new Date(now * 1000).toISOString();
    for (const o of ops) console.log(`[DRY ${league} -> ${o.topic}/${thread[o.topic]}] ${o.action}: ${o.text}`);
    await env.DB.batch(ops.map((o) => env.DB.prepare('INSERT INTO dry_run_log (time, league, thread, action, event_key, target, text) VALUES (?,?,?,?,?,?,?)')
      .bind(time, league, `${o.topic} (${thread[o.topic]})`, o.action, o.key, o.target || null, o.text)));
    return;
  }
  for (const o of ops) await send(env, league, o, thread[o.topic]);
}

async function send(env, league, o, thread) {
  const body = { chat_id: env.TG_GROUP_ID, ...(o.rich ? { rich_message: { html: o.text } } : { text: o.text, link_preview_options: { is_disabled: true } }) };
  let method = o.rich ? 'sendRichMessage' : 'sendMessage';
  if (o.target) {
    const orig = await env.DB.prepare('SELECT telegram_message_id AS id, status, payload FROM posted_events WHERE event_key=?').bind(o.target).first();
    if (o.action === 'edit') {
      if (!orig?.id) {
        // The original is still waiting to be resent: correct the waiting text instead.
        if (orig?.status === 'retry') await env.DB.prepare('UPDATE posted_events SET payload=? WHERE event_key=?').bind(JSON.stringify({ ...JSON.parse(orig.payload), text: o.text }), o.target).run();
        await env.DB.prepare("UPDATE posted_events SET status='failed' WHERE event_key=?").bind(o.key).run();
        return;
      }
      method = 'editMessageText';
      body.message_id = orig.id;
    } else if (orig?.id) body.reply_parameters = { message_id: orig.id, allow_sending_without_reply: true };
  }
  if (method !== 'editMessageText') body.message_thread_id = thread;
  const r = await call(env, league, method, body);
  await env.DB.prepare('UPDATE posted_events SET status=?, telegram_message_id=?, payload=? WHERE event_key=?')
    .bind(r.ok ? 'sent' : r.retry ? 'retry' : 'failed', r.id ?? null, r.retry ? JSON.stringify(o) : null, o.key).run();
  if (!r.ok && !r.retry) await alert(env, league, `${o.key}: ${r.error}`, Math.floor(Date.now() / 1000));
}

// Resends only messages Telegram definitely refused (too many requests), and only while still news.
export async function resend(env, league, now) {
  if (isDry(env)) return;
  const q = await env.DB.prepare("SELECT event_key, payload, posted_at FROM posted_events WHERE league=? AND status='retry' LIMIT 5").bind(league).all();
  for (const row of q.results) {
    if (now - row.posted_at > 600) { await env.DB.prepare("UPDATE posted_events SET status='failed', payload=NULL WHERE event_key=?").bind(row.event_key).run(); continue; }
    const o = JSON.parse(row.payload);
    const t = await env.DB.prepare('SELECT value FROM settings WHERE key=?').bind(`topic:${league}:${o.topic}`).first();
    await send(env, league, o, Number(t.value));
  }
}

// Private alert to the owner, at most one per league per hour.
export async function alert(env, league, text, now) {
  const clean = String(text).replace(/\d{6,}:[\w-]{20,}/g, '***').slice(0, 500);
  console.error(`[ALERT ${league}] ${clean}`);
  const key = `alert:${league}:${Math.floor(now / 3600)}`;
  const won = await env.DB.prepare('INSERT INTO posted_events (event_key, league, kind, telegram_chat_thread, status, posted_at) VALUES (?,?,?,?,?,?) ON CONFLICT (event_key) DO NOTHING RETURNING event_key')
    .bind(key, league, 'alert', 'owner', isDry(env) ? 'dry' : 'sent', now).all();
  if (!won.results.length) return;
  if (isDry(env)) {
    await env.DB.prepare('INSERT INTO dry_run_log (time, league, thread, action, event_key, text) VALUES (?,?,?,?,?,?)')
      .bind(new Date(now * 1000).toISOString(), league, 'owner', 'alert', key, clean).run();
    return;
  }
  await call(env, 'general', 'sendMessage', { chat_id: env.TG_OWNER_CHAT_ID, text: `⚠️ Football Live (${league}): ${clean}` });
}
