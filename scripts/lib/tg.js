// Shared helpers: read .env, mask secrets, call Telegram without ever logging a URL.
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const env = {};
for (const l of fs.readFileSync(path.join(ROOT, '.env'), 'utf8').replace(/^﻿/, '').split(/\r?\n/)) {
  const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function tg(bot, method, body, tries = 3) {
  let j;
  try {
    const r = await fetch(`https://api.telegram.org/bot${env['TG_TOKEN_' + bot]}/${method}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    j = await r.json();
  } catch (e) { return { ok: false, network: true, description: 'network error: ' + (e.cause?.code || e.name) }; }
  if (j.error_code === 429 && tries > 1) {
    console.log(`  rate limited, waiting ${j.parameters.retry_after}s`);
    await sleep((j.parameters.retry_after + 1) * 1000);
    return tg(bot, method, body, tries - 1);
  }
  return j;
}
module.exports = { ROOT, env, sleep, tg };
