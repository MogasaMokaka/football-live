// Starts the Worker's clock. Safe to repeat: a running clock is left alone.
// With IDs of finished matches it also looks at them once more for late corrections: node scripts/start_clock.js 401878744
// The Worker has no public URL, so a tiny temporary Worker makes the call and is then deleted.
const { spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const bin = path.join(__dirname, '..', 'worker', 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-starter-'));
const recheck = process.argv.slice(2).filter((x) => /^\d+$/.test(x));
const key = crypto.randomBytes(16).toString('hex');
fs.writeFileSync(path.join(dir, 'index.js'), `export default { async fetch(r, env) { return new URL(r.url).pathname === '/${key}' ? Response.json(await env.MAIN.startClock(${JSON.stringify(recheck)})) : new Response('no', { status: 404 }); } };`);
fs.writeFileSync(path.join(dir, 'wrangler.jsonc'), JSON.stringify({ name: 'football-live-starter', main: 'index.js', compatibility_date: '2026-12-01', workers_dev: true, services: [{ binding: 'MAIN', service: 'football-live', entrypoint: 'Runner' }] }));
const wr = (...a) => spawnSync(process.execPath, [bin, ...a], { cwd: dir, encoding: 'utf8', env: { ...process.env, WRANGLER_HIDE_BANNER: 'true' } });
(async () => {
  try {
    const d = wr('deploy');
    const url = d.stdout.match(/https:\/\/\S+workers\.dev/)?.[0];
    if (!url) throw new Error('starter did not deploy: ' + (d.stderr || d.stdout).slice(0, 500));
    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, 3000));
      const r = await fetch(`${url}/${key}`).catch(() => null);
      if (r?.ok) { console.log('clock:', await r.text()); return; }
      console.log('waiting for the starter', r?.status ?? '');
    }
    throw new Error('starter never answered');
  } finally {
    console.log('temporary starter deleted:', wr('delete', '--force').status === 0);
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
