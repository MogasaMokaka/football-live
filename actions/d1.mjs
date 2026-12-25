// Minimal Cloudflare D1 REST API client with bound parameters (zero npm dependencies).
// Avoids spawning wrangler and eliminates string-built SQL, shell length limits, and empty IN () bugs.
export const DEFAULT_DATABASE_ID = '38cb1860-145b-4c8a-b441-6f5bd7e42b89';

export function maskSecret(text, token = '') {
  let out = String(text ?? '');
  if (token && token.length >= 6) out = out.replaceAll(token, token.slice(0, 6) + '***');
  out = out.replace(/Bearer\s+\S+/gi, 'Bearer ***');
  out = out.replace(/[0-9a-f]{32,}/gi, '***');
  return out;
}

export function inPlaceholders(values) {
  if (!Array.isArray(values) || values.length === 0) {
    throw new Error('inPlaceholders called with empty array');
  }
  return values.map(() => '?').join(',');
}

export function chunk(arr, size = 90) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

const defaultSleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

export function createD1(env = process.env, { fetchImpl = globalThis.fetch, sleepImpl = defaultSleep, maxRetries = 3, timeoutMs = 20000 } = {}) {
  const accountId = env?.CLOUDFLARE_ACCOUNT_ID;
  const token = env?.CLOUDFLARE_API_TOKEN;
  const databaseId = env?.D1_DATABASE_ID || DEFAULT_DATABASE_ID;
  const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${databaseId}/query`;

  async function query(sql, params = []) {
    if (!accountId || !token) {
      throw new Error('D1 REST API requires CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN');
    }
    const body = JSON.stringify({ sql, params });
    let lastErr;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const res = await fetchImpl(url, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body,
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (res.status === 429 || res.status >= 500) {
          const txt = await res.text().catch(() => '');
          lastErr = new Error(`D1 HTTP ${res.status}: ${maskSecret(txt, token).slice(0, 240)}`);
          if (attempt < maxRetries) {
            const ra = Number(res.headers?.get?.('retry-after'));
            const waitMs = Number.isFinite(ra) && ra > 0 ? Math.min(ra, 10) * 1000 : 1000 * 2 ** attempt;
            await sleepImpl(waitMs);
            continue;
          }
          throw lastErr;
        }
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.success) {
          const errs = Array.isArray(json?.errors) ? json.errors.map((e) => e.message || e.code).join('; ') : `HTTP ${res.status}`;
          throw new Error(`D1 query failed: ${maskSecret(errs, token).slice(0, 300)}`);
        }
        const first = Array.isArray(json.result) ? json.result[0] : json.result;
        if (first && first.success === false) {
          throw new Error(`D1 statement failed: ${maskSecret(first.error || 'unknown error', token).slice(0, 300)}`);
        }
        return {
          results: Array.isArray(first?.results) ? first.results : [],
          meta: first?.meta || {},
          success: true,
        };
      } catch (e) {
        const msg = maskSecret(e?.message || e, token);
        lastErr = e instanceof Error && e.message.startsWith('D1 ') ? e : new Error(`D1 request error: ${msg.slice(0, 240)}`);
        if (/D1 (query|statement) failed/.test(lastErr.message) || attempt >= maxRetries) throw lastErr;
        await sleepImpl(1000 * 2 ** attempt);
      }
    }
    throw lastErr || new Error('D1 request failed');
  }

  return {
    query,
    async all(sql, params = []) { return (await query(sql, params)).results; },
    async first(sql, params = []) { return (await query(sql, params)).results[0] ?? null; },
  };
}
