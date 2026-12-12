// Sends the secrets GitHub Actions needs from .env to the repo. Values go through stdin and are never printed.
// Usage: node scripts/put_github_secrets.js
const { spawnSync } = require('child_process');
const { ROOT, env } = require('./lib/tg');
const KEYS = ['TG_TOKEN_GENERAL', 'TG_TOKEN_EPL', 'TG_TOKEN_LALIGA', 'TG_TOKEN_SERIEA', 'TG_TOKEN_BUNDESLIGA', 'TG_TOKEN_LIGUE1', 'TG_GROUP_ID', 'TG_OWNER_CHAT_ID', 'CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'];
for (const k of KEYS) {
  if (!env[k]) { console.log(k, 'missing in .env'); process.exitCode = 1; continue; }
  const r = spawnSync('gh', ['secret', 'set', k], { cwd: ROOT, input: env[k], encoding: 'utf8' });
  console.log(k, r.status === 0 ? 'stored' : 'FAILED: ' + (r.stderr || '').replaceAll(env[k], '***').slice(0, 200));
  if (r.status !== 0) process.exitCode = 1;
}
