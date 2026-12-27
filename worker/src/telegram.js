// The only file that talks to Telegram. Group messages are refused unless DRY_RUN is exactly "false".
import { BADGE_FALLBACK, enforceBadgeLimit, isClubBadgesOn, MAX_CLUB_BADGES, stripBadges } from './badges.js';
import OWN_EMOJI from './own_emoji.json' with { type: 'json' };

export { isClubBadgesOn, OWN_EMOJI };
const BOT = { 'eng.1': 'TG_TOKEN_EPL', 'esp.1': 'TG_TOKEN_LALIGA', 'ita.1': 'TG_TOKEN_SERIEA', 'ger.1': 'TG_TOKEN_BUNDESLIGA', 'fra.1': 'TG_TOKEN_LIGUE1', general: 'TG_TOKEN_GENERAL' };
export const isDry = (env) => env.DRY_RUN !== 'false';
export const isAnimatedEmojiOn = (env) => env.ANIMATED_EMOJI === 'true';

// Our own original animated match icons pack (football_live_icons_by_jaqcusgeneralbot).
// Never mixed with another pack's icons in the same message (club badges are the only exception).
export const CUSTOM_EMOJI = {
  '⚽': OWN_EMOJI.icons.goal.id,
  '👟': OWN_EMOJI.icons.assist.id,
  '✅': OWN_EMOJI.icons.pen_scored.id,
  '❌': OWN_EMOJI.icons.pen_missed.id,
  '🚫': OWN_EMOJI.icons.no_goal.id,
  '🟨': OWN_EMOJI.icons.yellow.id,
  '🟥': OWN_EMOJI.icons.red.id,
  '🚩': OWN_EMOJI.icons.offside.id,
  '🔄': OWN_EMOJI.icons.sub.id,
  '🟢': OWN_EMOJI.icons.kickoff.id,
  '⏸': OWN_EMOJI.icons.halftime.id,
  '🏁': OWN_EMOJI.icons.fulltime.id,
  '⏱': OWN_EMOJI.icons.extra_time.id,
  '🏆': OWN_EMOJI.icons.winner.id,
  '🏟': OWN_EMOJI.icons.stadium.id,
  '🖥': OWN_EMOJI.icons.var_decision.id,
};
export const MAX_CUSTOM_EMOJI = 5;
const EMOJI_RE = new RegExp(`(${Object.keys(CUSTOM_EMOJI).join('|')})\uFE0F?`, 'g');
const SKIP_HTML_RE = /(<table\b[^>]*>[\s\S]*?<\/table>|<tg-emoji\b[^>]*>[\s\S]*?<\/tg-emoji>|<[^>]+>)/gi;
const TG_EMOJI_TAG_RE = /<tg-emoji\b[^>]*>([\s\S]*?)<\/tg-emoji>/gi;
const EMOJI_REFUSED_RE = /custom.?emoji|emoji|document_invalid|sticker|can't parse entities|entity|rich_message/i;
const VAR_CANCEL_RE = /\b(cancel|cancelled|canceled|ruled out|no goal|overturned|no penalty|disallowed)\b/i;
const VAR_CHECK_RE = /\bchecking\b/i;

// Wraps at most `max` important emojis in <tg-emoji> tags outside tables, existing tg-emoji tags, and HTML attributes.
// Context rules:
// - ⏱ is animated as extra_time ONLY on EXTRA TIME lines (never on VAR minute lines).
// - 🖥 VAR uses var_check (checking), var_cancelled (red X), or var_decision (green tick).
// - 🟥 uses second_yellow (two cards) when the message contains "(second yellow)".
export function animateEmoji(html, max = MAX_CUSTOM_EMOJI, limit = 4096) {
  if (typeof html !== 'string' || !html) return html;
  const isSecondYellow = /\(second yellow\)/i.test(html);
  const varId = VAR_CHECK_RE.test(html)
    ? OWN_EMOJI.icons.var_check.id
    : VAR_CANCEL_RE.test(html)
      ? OWN_EMOJI.icons.var_cancelled.id
      : OWN_EMOJI.icons.var_decision.id;
  let count = 0, len = html.length;
  return html.split(SKIP_HTML_RE).map((part, i) => {
    if (i % 2 === 1 || count >= max) return part; // HTML tag, table, or existing <tg-emoji>
    return part.replace(EMOJI_RE, (match, base, offset, full) => {
      if (count >= max) return match;
      // Keep ⏱ normal on VAR minute lines (only animate on EXTRA TIME lines)
      if (base === '⏱') {
        const lineStart = full.lastIndexOf('\n', offset) + 1;
        const lineEnd = full.indexOf('\n', offset);
        const line = full.slice(lineStart, lineEnd === -1 ? full.length : lineEnd);
        if (!/EXTRA TIME/i.test(line)) return match;
      }
      let id = CUSTOM_EMOJI[base];
      if (base === '🖥') id = varId;
      else if (base === '🟥' && isSecondYellow) id = OWN_EMOJI.icons.second_yellow.id;
      const wrapped = `<tg-emoji emoji-id="${id}">${base}</tg-emoji>`;
      const grow = wrapped.length - match.length;
      if (len + grow > limit) return match;
      count++;
      len += grow;
      return wrapped;
    });
  }).join('');
}

// Reverts all <tg-emoji> tags to plain output: strips club badges completely (no stray ▫️) and keeps normal emojis.
export function stripAllCustomEmoji(html) {
  if (typeof html !== 'string' || !html.includes('<tg-emoji')) return html;
  return stripBadges(html).replace(TG_EMOJI_TAG_RE, (_, inner) => (inner === BADGE_FALLBACK ? '' : inner));
}

function transformHtml(html, env, limit) {
  let out = html;
  if (!isClubBadgesOn(env)) out = stripBadges(out);
  else out = enforceBadgeLimit(out, MAX_CLUB_BADGES, limit);
  if (isAnimatedEmojiOn(env)) out = animateEmoji(out, MAX_CUSTOM_EMOJI, limit);
  return out;
}

// Applies club badge + animated emoji switches only to message HTML (never button labels, polls, or tables).
function withCustomEmoji(method, body, env) {
  if ((method === 'sendRichMessage' || method === 'editMessageText') && typeof body.rich_message?.html === 'string') {
    const html = transformHtml(body.rich_message.html, env, 30000);
    const plain = stripAllCustomEmoji(body.rich_message.html);
    return {
      changed: html !== plain,
      sendBody: html === body.rich_message.html ? body : { ...body, rich_message: { ...body.rich_message, html } },
      fallbackBody: plain === body.rich_message.html ? body : { ...body, rich_message: { ...body.rich_message, html: plain } },
    };
  }
  if ((method === 'sendMessage' || method === 'editMessageText') && body.parse_mode === 'HTML' && typeof body.text === 'string') {
    const text = transformHtml(body.text, env, 4096);
    const plain = stripAllCustomEmoji(body.text);
    return {
      changed: text !== plain,
      sendBody: text === body.text ? body : { ...body, text },
      fallbackBody: plain === body.text ? body : { ...body, text: plain },
    };
  }
  return { changed: false, sendBody: body, fallbackBody: body };
}

// Error texts from fetch can hold the request URL, and that holds the token.
const safe = (s) => String(s ?? '').replace(/https?:\/\/\S+/g, 'URL').replace(/\d{6,}:[\w-]{20,}/g, '***').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
// The connection was never opened, so nothing can have been posted. Only these codes prove it; Cloudflare's own errors do not.
const NEVER_OPENED = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'UND_ERR_CONNECT_TIMEOUT']);

async function sendOnce(env, who, method, body) {
  const token = env[BOT[who]], began = Date.now();
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 25000);
  const took = () => `after ${Math.round((Date.now() - began) / 1000)} s`;
  let http = null;
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: stop.signal,
    });
    http = r.status;
    const raw = await r.text();
    if (Date.now() - began > 3000) console.log(`slow Telegram call: ${method} took ${Date.now() - began} ms`);
    let j = null;
    try { j = JSON.parse(raw); } catch { /* not JSON: handled below */ }
    if (typeof j?.ok !== 'boolean') {
      if (http === 429) return { ok: false, retry: true, wait: 5, error: `${method}: HTTP 429` };
      return { ok: false, retry: false, unknown: true, error: `${method}: HTTP ${http}, unreadable answer ${took()}: ${safe(raw) || '(empty)'}` };
    }
    if (j.ok) return { ok: true, id: j.result?.message_id ?? null, result: j.result };
    if (/message is not modified/i.test(j.description || '')) return { ok: true, id: null };
    const error = `${method}: ${j.error_code} ${safe(j.description)}`;
    // A server error is no proof that nothing was posted.
    if (j.error_code >= 500 || http >= 500) return { ok: false, retry: false, unknown: true, error: `${error} ${took()}` };
    const retry = j.error_code === 429;
    return { ok: false, retry, wait: j.parameters?.retry_after ?? (retry ? 5 : 0), code: j.error_code, error };
  } catch (e) {
    const code = e.cause?.code || e.code;
    if (!stop.signal.aborted && http === null && NEVER_OPENED.has(code)) return { ok: false, retry: true, offline: true, wait: 0, error: `${method}: no connection (${code})` };
    return { ok: false, retry: false, unknown: true, error: `${method}: ${stop.signal.aborted ? 'timeout' : `connection lost (${safe(code || e.message || e.name)})`}${http ? `, HTTP ${http}` : ''} ${took()}` };
  } finally { clearTimeout(timer); } // an open timer would keep the Sender running for nothing
}

const READ_ONLY_METHODS = new Set(['getCustomEmojiStickers', 'getStickerSet', 'getMe']);

// Checks if Telegram silently dropped custom emoji (e.g. Premium ended), leaving neutral fallback ▫️ in the reply.
function badgesWereDropped(method, sendBody, result) {
  if (!result) return false;
  if ((method === 'sendMessage' || method === 'editMessageText') && typeof sendBody.text === 'string' && sendBody.text.includes(BADGE_FALLBACK)) {
    const kept = (result.entities || []).filter((e) => e.type === 'custom_emoji').length;
    const expected = (sendBody.text.match(new RegExp(`<tg-emoji emoji-id="\\d+">${BADGE_FALLBACK}<\\/tg-emoji>`, 'g')) || []).length;
    return expected > 0 && kept < expected;
  }
  if ((method === 'sendRichMessage' || method === 'editMessageText') && typeof sendBody.rich_message?.html === 'string' && sendBody.rich_message.html.includes(BADGE_FALLBACK)) {
    return !JSON.stringify(result.rich_message || {}).includes('custom_emoji');
  }
  return false;
}

// The answer is one of four kinds:
//   ok: done.   retry: certainly not done, try again (offline: Telegram was not reached at all).
//   unknown: it may or may not have been done (5xx, timeout, unreadable or no answer).   Otherwise: refused for good.
export async function call(env, who, method, body = {}) {
  const toOwner = String(body.chat_id) === String(env.TG_OWNER_CHAT_ID);
  if (isDry(env) && !toOwner && !READ_ONLY_METHODS.has(method)) throw new Error('Telegram call blocked: dry run');
  const { changed, sendBody, fallbackBody } = withCustomEmoji(method, body, env);
  const r = await sendOnce(env, who, method, sendBody);
  // If Telegram explicitly refused custom emoji (4xx, certainly not posted), retry once with no badges and normal emojis.
  if (changed && !r.ok && !r.retry && !r.unknown && EMOJI_REFUSED_RE.test(r.error || '')) {
    return sendOnce(env, who, method, fallbackBody);
  }
  // If Telegram silently dropped custom emoji (e.g. Premium ended), edit that message once to remove ▫️,
  // auto-disable custom emojis in D1 (if available), and send one private alert to the owner.
  if (r.ok && changed && r.id && badgesWereDropped(method, sendBody, r.result)) {
    const clean = { ...fallbackBody, message_id: r.id };
    delete clean.reply_parameters;
    delete clean.message_thread_id;
    await sendOnce(env, who, 'editMessageText', clean).catch(() => {});
    if (env.DB) {
      const now = Math.floor(Date.now() / 1000);
      await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('emoji_auto_off', ?) ON CONFLICT (key) DO UPDATE SET value=excluded.value").bind(String(now)).run().catch(() => {});
    }
    if (env.TG_OWNER_CHAT_ID && env.TG_TOKEN_GENERAL) {
      await sendOnce(env, 'general', 'sendMessage', {
        chat_id: env.TG_OWNER_CHAT_ID,
        text: '⚠️ Telegram dropped custom emojis (Premium may have ended). Badges and animated emojis were turned off automatically; they will be retried tomorrow.',
        link_preview_options: { is_disabled: true },
      }).catch(() => {});
    }
  }
  return r;
}
// Private message to the owner from the General bot. Allowed in dry run, because it never reaches the group.
export const tellOwner = (env, text) => call(env, 'general', 'sendMessage', { chat_id: env.TG_OWNER_CHAT_ID, text: text.slice(0, 4000), link_preview_options: { is_disabled: true } });
