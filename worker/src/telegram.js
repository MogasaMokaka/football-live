// The only file that talks to Telegram. Group messages are refused unless DRY_RUN is exactly "false".
const BOT = { 'eng.1': 'TG_TOKEN_EPL', 'esp.1': 'TG_TOKEN_LALIGA', 'ita.1': 'TG_TOKEN_SERIEA', 'ger.1': 'TG_TOKEN_BUNDESLIGA', 'fra.1': 'TG_TOKEN_LIGUE1', general: 'TG_TOKEN_GENERAL' };
export const isDry = (env) => env.DRY_RUN !== 'false';

// Error texts from fetch can hold the request URL, and that holds the token.
const safe = (s) => String(s ?? '').replace(/https?:\/\/\S+/g, 'URL').replace(/\d{6,}:[\w-]{20,}/g, '***').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
// The connection was never opened, so nothing can have been posted. Only these codes prove it; Cloudflare's own errors do not.
const NEVER_OPENED = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'UND_ERR_CONNECT_TIMEOUT']);

// The answer is one of four kinds:
//   ok: done.   retry: certainly not done, try again (offline: Telegram was not reached at all).
//   unknown: it may or may not have been done (5xx, timeout, unreadable or no answer).   Otherwise: refused for good.
export async function call(env, who, method, body) {
  const toOwner = String(body.chat_id) === String(env.TG_OWNER_CHAT_ID);
  if (isDry(env) && !toOwner) throw new Error('Telegram call blocked: dry run');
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
// Private message to the owner from the General bot. Allowed in dry run, because it never reaches the group.
export const tellOwner = (env, text) => call(env, 'general', 'sendMessage', { chat_id: env.TG_OWNER_CHAT_ID, text: text.slice(0, 4000), link_preview_options: { is_disabled: true } });
