// Sends the secrets from .env to the Worker. Values go through stdin and are never printed.
// Usage: node scripts/put_secrets.js [NAME]
const { spawnSync } = require('child_process');
const path = require('path');
const { ROOT, env } = require('./lib/tg');
const KEYS = ['TG_TOKEN_GENERAL', 'TG_TOKEN_EPL', 'TG_TOKEN_LALIGA', 'TG_TOKEN_SERIEA', 'TG_TOKEN_BUNDESLIGA', 'TG_TOKEN_LIGUE1', 'TG_GROUP_ID', 'TG_OWNER_CHAT_ID', 'TG_WEBHOOK_SECRET', 'RESULTS_TOKEN', 'GH_DISPATCH_TOKEN'].filter((k) => !process.argv[2] || k === process.argv[2]);
const cwd = path.join(ROOT, 'worker');
const bin = path.join(cwd, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
for (const k of KEYS) {
  if (!env[k]) { console.log(k, 'missing in .env'); process.exitCode = 1; continue; }
  const r = spawnSync(process.execPath, [bin, 'secret', 'put', k], { cwd, input: env[k], encoding: 'utf8' });
  console.log(k, r.status === 0 ? 'stored' : 'FAILED: ' + (r.stderr || '').replaceAll(env[k], '***').slice(0, 300));
  if (r.status !== 0) process.exitCode = 1;
}
