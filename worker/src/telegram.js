// The only file that talks to Telegram. Group messages are refused unless DRY_RUN is exactly "false".
const BOT = { 'eng.1': 'TG_TOKEN_EPL', 'esp.1': 'TG_TOKEN_LALIGA', 'ita.1': 'TG_TOKEN_SERIEA', 'ger.1': 'TG_TOKEN_BUNDESLIGA', 'fra.1': 'TG_TOKEN_LIGUE1', general: 'TG_TOKEN_GENERAL' };
export const isDry = (env) => env.DRY_RUN !== 'false';

export async function call(env, who, method, body) {
  const toOwner = String(body.chat_id) === String(env.TG_OWNER_CHAT_ID);
  if (isDry(env) && !toOwner) throw new Error('Telegram call blocked: dry run');
  const token = env[BOT[who]], began = Date.now();
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 25000);
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: stop.signal,
    });
    const j = await r.json();
    if (Date.now() - began > 3000) console.log(`slow Telegram call: ${method} took ${Date.now() - began} ms`);
    if (j.ok) return { ok: true, id: j.result?.message_id ?? null };
    if (/message is not modified/i.test(j.description || '')) return { ok: true, id: null };
    // Telegram said no, so it was certainly not posted: safe to try again.
    const retry = j.error_code === 429 || j.error_code >= 500;
    return { ok: false, retry, wait: j.parameters?.retry_after ?? (j.error_code === 429 ? 5 : 0), error: `${method}: ${j.error_code} ${j.description}` };
  } catch (e) {
    // Telegram may have posted it, so it is never sent again: no duplicates.
    return { ok: false, retry: false, unknown: true, error: `${method}: ${stop.signal.aborted ? 'timeout' : 'network error'}` };
  } finally { clearTimeout(timer); } // an open timer would keep the Sender running for nothing
}
// Private message to the owner from the General bot. Allowed in dry run, because it never reaches the group.
export const tellOwner = (env, text) => call(env, 'general', 'sendMessage', { chat_id: env.TG_OWNER_CHAT_ID, text: text.slice(0, 4000), link_preview_options: { is_disabled: true } });
