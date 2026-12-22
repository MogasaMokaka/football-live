// One check to run before every PR. Start it with scripts/verify.ps1 (Windows) or scripts/verify.sh.
// Runs the steps below, stops at the first failure and prints a PASS/FAIL table with times.
// --quick runs the syntax check and the tests only. Only a full run ends with the line "verify: PASS".
// Nothing is ever sent or deployed: every secret is removed from the environment (values are never read or printed).
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..'), WORKER = path.join(ROOT, 'worker');
const QUICK = process.argv.slice(2).some((a) => /^--?quick$/i.test(a));
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(TG_|TELEGRAM_|CLOUDFLARE_|GH_|GITHUB_|RESULTS_|GROUP_LINK)/i.test(k)));
Object.assign(env, { DRY_RUN: 'true', WRANGLER_SEND_METRICS: 'false' });
const gitStatus = () => spawnSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' }).stdout;

function node(args, cwd = ROOT, lines = 3) {
  return new Promise((ok, fail) => {
    const p = spawn(process.execPath, args, { cwd, env }); let out = '';
    p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d));
    p.on('error', fail);
    p.on('close', (code) => {
      const text = out.trim().split('\n');
      if (code) { console.log(text.slice(-60).join('\n')); fail(new Error(`${args.join(' ')} exited with code ${code}`)); } else { if (lines) console.log(text.slice(-lines).join('\n')); ok(out); }
    });
  });
}
// Runs jobs with at most `size` at the same time and waits for all of them.
async function pool(jobs, size) {
  const errors = []; let next = 0;
  await Promise.all(Array.from({ length: size }, async () => { while (next < jobs.length) await jobs[next++]().catch((e) => errors.push(e)); }));
  if (errors.length) throw new Error(errors.map((e) => e.message).join('; '));
}

const STEPS = [
  ['syntax', true, async () => {
    const files = spawnSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '*.js', '*.mjs'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim().split('\n');
    await pool(files.map((f) => () => node(['--check', f], ROOT, 0)), 6);
    console.log(`${files.length} files parse`);
  }],
  // The same test files as "npm test" (read from package.json), but side by side. The long replay is split into parts.
  ['tests', true, async () => {
    if (!fs.existsSync(path.join(ROOT, 'data', 'samples'))) throw new Error('data/samples is missing (kept out of git): run this in the main folder, or copy it, or make it with scripts/fetch_samples.js');
    const PARTS = 4, tests = JSON.parse(fs.readFileSync(path.join(WORKER, 'package.json'), 'utf8')).scripts.test.split('&&').map((t) => t.trim().split(/\s+/).slice(1));
    const jobs = tests.flatMap((t) => (t[0].endsWith('replay.mjs') ? Array.from({ length: PARTS }, (_, i) => [...t, `${i + 1}/${PARTS}`]) : [t]));
    jobs.sort((a, b) => /general|replay|edge/.test(b[0]) - /general|replay|edge/.test(a[0])); // long ones first
    await pool(jobs.map((t) => () => node(t, WORKER, 1)), 5);
    console.log(`${tests.length} test files passed`);
  }],
  ['Worker build (no deploy)', false, () => node(['node_modules/wrangler/bin/wrangler.js', 'deploy', '--dry-run'], WORKER)],
  ['daily posts dry run (printed only)', false, async () => {
    // As if it were 08:05 in Dar es Salaam (the morning posts), on the next day with matches (played matches are not listed).
    for (let ahead = 0; ahead < 7; ahead++) {
      const day = new Date(Date.now() + 3 * 3600e3 + ahead * 86400e3).toISOString().slice(0, 10);
      const out = await node(['actions/daily.mjs', '--preview', 'A1,A2', '--at', `${day}T08:05+03:00`, '--print'], ROOT, 1);
      if (!/checked \d+ posts, 0 failed, dry run/.test(out)) throw new Error('the preview did not finish cleanly');
      const made = out.match(/^=== .+/gm);
      if (made) { console.log(`posts built for ${day}: ${made.join(', ').replaceAll('=== ', '')}`); return; }
    }
    console.log('no matches in the next week, so no post was built');
  }],
];

const before = gitStatus(), rows = []; let failed = false;
for (const [name, quick, fn] of STEPS) {
  if (QUICK && !quick) continue;
  if (failed) { rows.push([name, 'not run', 0]); continue; }
  console.log(`\n===== ${name} =====`);
  const t0 = Date.now(); let result = 'PASS';
  try { await fn(); } catch (e) { console.log(`FAILED: ${e.message}`); result = 'FAIL'; failed = true; }
  rows.push([name, result, (Date.now() - t0) / 1000]);
}
const changed = gitStatus() !== before;
rows.push(['git status unchanged', changed ? 'FAIL' : 'PASS', 0]);
if (changed) { failed = true; console.log(gitStatus()); }
console.log('\n| Step | Result | Time |\n|---|---|---|');
for (const [n, r, s] of rows) console.log(`| ${n} | ${r} | ${s.toFixed(0)}s |`);
console.log(`\nverify${QUICK ? ' (quick, not enough for a PR)' : ''}: ${failed ? 'FAIL' : 'PASS'}`);
process.exitCode = failed ? 1 : 0;
