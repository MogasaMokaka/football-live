// The only file that talks to Telegram. It refuses to do anything unless DRY_RUN is exactly "false".
const BOT = { 'eng.1': 'TG_TOKEN_EPL', 'esp.1': 'TG_TOKEN_LALIGA', 'ita.1': 'TG_TOKEN_SERIEA', 'ger.1': 'TG_TOKEN_BUNDESLIGA', 'fra.1': 'TG_TOKEN_LIGUE1', general: 'TG_TOKEN_GENERAL' };
export const isDry = (env) => env.DRY_RUN !== 'false';

export async function call(env, who, method, body) {
  if (isDry(env)) throw new Error('Telegram call blocked: dry run');
  const token = env[BOT[who]];
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000),
    });
    const j = await r.json();
    if (j.ok) return { ok: true, id: j.result?.message_id ?? null };
    return { ok: false, retry: j.error_code === 429, error: `${method}: ${j.error_code} ${j.description}` };
  } catch (e) {
    // Telegram may have received it, so it is not resent: a missing post is better than a duplicate.
    return { ok: false, retry: false, error: `${method}: ${e.name === 'TimeoutError' ? 'timeout' : 'network error'}` };
  }
}
