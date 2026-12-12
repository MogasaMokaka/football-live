// Replays two finished matches into the real group, sped up, so the messages can be reviewed.
// It runs the Worker's own code (core, engine, format, store, sender) on this PC with a private in-memory
// database: the live Worker, its database and its queue are never touched.
// Usage: node scripts/replay_show.js          rehearsal: stand-in Telegram, 8 times faster, sends nothing
//        node scripts/replay_show.js --live   really posts in the group
// Every message ID is added to data/replay_log.jsonl at once; scripts/replay_cleanup.js deletes them.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { ROOT, env: secrets, tg } = require('./lib/tg');

const LIVE = process.argv.includes('--live');
const MATCHES = [['esp.1', '401882785', 'Athletic Club v Real Madrid'], ['eng.1', '401879216', 'AFC Bournemouth v Hull City']];
const TICK = 6;                    // real seconds per match minute
const SPEED = LIVE ? 1 : 8;        // only the rehearsal runs faster
const BOTS = ['EPL', 'LALIGA', 'SERIEA', 'BUNDESLIGA', 'LIGUE1'];
const LOG = path.join(ROOT, 'data', 'replay_log.jsonl');
const INTRO = (name) => `🧪 REPLAY TEST — not a live match\n${name}, already played. Sped up: 1 match minute = about ${TICK} seconds.`;

const started = Date.now() / 1000;
const real = { now: () => started + (Date.now() / 1000 - started) * SPEED, sleep: (ms) => new Promise((r) => setTimeout(r, ms / SPEED)) };
const stamp = () => new Date(real.now() * 1000).toISOString().slice(11, 19);

// Read-only look at the live database: never run the show next to a real match.
function liveMatchSoon() {
  const cwd = path.join(ROOT, 'worker');
  const q = "SELECT count(*) AS c FROM matches WHERE status IN ('live','ht','ft') OR (status='pre' AND kickoff_utc BETWEEN unixepoch()-18000 AND unixepoch()+7200)";
  const r = spawnSync(process.execPath, [path.join(cwd, 'node_modules', 'wrangler', 'bin', 'wrangler.js'), 'd1', 'execute', 'football_live', '--remote', '--json', '--command', q], { cwd, encoding: 'utf8' });
  return JSON.parse(r.stdout)[0].results[0].c > 0;
}

(async () => {
  const { runLeague, runSummary } = await import('../worker/src/core.js');
  const { flush } = await import('../worker/src/sender.js');
  const { fakeD1, fakeTelegram, simulate } = await import('../worker/test/replay.mjs');
  if (LIVE && liveMatchSoon()) throw new Error('a real match is on or starts within 2 hours');

  const sims = Object.fromEntries(MATCHES.map(([l, id]) => [l, simulate(l, id)]));
  const stand = fakeTelegram(real.now);
  const notes = [];
  const netFetch = globalThis.fetch;
  const note = (x) => { notes.push(`${stamp()} ${x}`); console.log('NOTE', x); };

  // ESPN is answered from the saved match. Telegram calls go out for real and every new message ID is written down.
  globalThis.fetch = async (url, init) => {
    const league = Object.keys(sims).find((l) => url.includes(`/${l}/`));
    if (url.includes('espn.com')) return new Response(JSON.stringify(url.includes('/summary') ? sims[league].summary() : sims[league].board()));
    const method = url.split('/').pop(), body = JSON.parse(init.body);
    if (String(body.chat_id) !== String(secrets.TG_GROUP_ID)) { note('error alert (not sent): ' + body.text); return new Response('{"ok":true,"result":{"message_id":0}}'); }
    const began = Date.now();
    const res = LIVE ? await netFetch(url, init) : new Response(JSON.stringify(stand.handle(url, body)));
    const j = await res.json();
    if (!j.ok) note(`${method} refused: ${j.error_code} ${j.description}${j.parameters?.retry_after ? `, wait ${j.parameters.retry_after}s` : ''}`);
    if (LIVE && Date.now() - began > 3000) note(`${method} took ${Math.round((Date.now() - began) / 1000)}s`);
    if (j.ok && LIVE && method.startsWith('send')) record(j.result.message_id, body.message_thread_id, url);
    return new Response(JSON.stringify(j));
  };
  // The bot is logged too: only the bot that posted a message can delete it.
  const record = (message_id, thread, url) => fs.appendFileSync(LOG, JSON.stringify({ message_id, thread, bot: BOTS.find((b) => url.includes(`/bot${secrets['TG_TOKEN_' + b]}/`)), time: new Date().toISOString() }) + '\n');

  const show = async ([league, id, name]) => {
    const env = { ...secrets, DB: fakeD1(), DRY_RUN: 'false' };
    const bot = { 'esp.1': 'LALIGA', 'eng.1': 'EPL' }[league];
    const sim = sims[league], { ko, ht, sh, ft } = sim.marks;
    const rows = (q) => env.DB.raw.prepare(q).all();

    for (const { value } of rows(`SELECT value FROM settings WHERE key IN ('topic:${league}:main','topic:${league}:live')`)) {
      const body = { chat_id: env.TG_GROUP_ID, message_thread_id: Number(value), text: INTRO(name) };
      const r = LIVE ? await tg(bot, 'sendMessage', body) : await (await fetch(`https://api.telegram.org/bot${bot}/sendMessage`, { body: JSON.stringify(body) })).json();
      if (!r.ok) throw new Error('intro not sent: ' + r.description);
      await real.sleep(1500);
    }

    // Stands in for the Sender alarm: run, wait as long as asked, run again; a new message wakes it early.
    let running = null, wake = () => {}, again = false;
    const kick = async () => {
      // Match time is days ago; the queue measures age in real time.
      env.DB.raw.prepare("UPDATE posted_events SET posted_at=? WHERE status='queued' AND posted_at<?").run(Math.floor(real.now()), Math.floor(real.now()) - 86400);
      again = true; wake();
      running ??= (async () => {
        while (again) {
          again = false;
          const next = await flush(env, league, real);
          if (next === null) continue;
          if (next > 0) await Promise.race([real.sleep(next * 1000), new Promise((r) => { wake = r; })]);
          again = true;
        }
        running = null;
      })();
    };
    const settled = (sec) => Promise.race([running ?? Promise.resolve(), real.sleep(sec * 1000)]);
    const minute = async (now) => {
      sim.setNow(now);
      const r = await runLeague(env, league, now, {
        kick, report: async () => {},
        // ESPN's details come a little after the goal. Waiting here shows the goal first and the assist as an edit.
        summary: async (x) => { await settled(5); return runSummary(env, x, now); },
      });
      if (r.state === 'error') note(`${league} minute failed`);
    };

    const times = [ko - 6000, ko - 5940, ko - 3600];
    for (let t = ko; t < ht; t += 60) times.push(t);
    times.push(ht, ht + 60, ht + 120);             // the 15-minute break is shortened
    for (let t = sh; t < ft; t += 60) times.push(t);
    times.push(ft, ft + 60, ft + 120, ft + 780);   // the last one is the late check for corrections
    for (const t of times) {
      const until = real.now() + TICK;
      await minute(Math.floor(t));
      await real.sleep(Math.max(0, until - real.now()) * 1000);
    }
    await settled(180);
    const left = rows("SELECT kind, status, count(*) AS c FROM posted_events WHERE status NOT IN ('sent') GROUP BY kind, status");
    return { name, env, match: rows('SELECT home_score, away_score, status FROM matches')[0], left,
      sent: rows('SELECT thread, kind, action, count(*) AS c FROM sent_log GROUP BY thread, kind, action ORDER BY thread, min(id)'), log: rows('SELECT time, thread, kind, action, message_id, text FROM sent_log ORDER BY id') };
  };

  console.log(LIVE ? 'LIVE: posting in the real group' : 'REHEARSAL: nothing is sent');
  const result = await Promise.all(MATCHES.map(show));
  globalThis.fetch = netFetch;
  for (const r of result) {
    console.log(`\n=== ${r.name}: ${r.match.home_score}-${r.match.away_score}, ${r.match.status}`);
    for (const x of r.sent) console.log(`${x.thread.padEnd(10)} ${x.kind.padEnd(14)} ${x.action.padEnd(6)} ${x.c}`);
    console.log('not sent on their own:', r.left.map((x) => `${x.c} ${x.kind} ${x.status}`).join(', ') || 'none');
  }
  fs.writeFileSync(path.join(ROOT, 'data', LIVE ? 'replay_show.txt' : 'replay_rehearsal.txt'), result.flatMap((r) => r.log.map((x) => `${x.time.slice(11, 19)} [${x.thread}] ${x.action} ${x.kind} #${x.message_id}\n${x.text}\n`)).join('\n') + '\nNOTES\n' + notes.join('\n') + '\n');
  console.log(`\nnotes: ${notes.length}\n${notes.join('\n')}\nreal time: ${((Date.now() / 1000 - started) / 60).toFixed(1)} min`);
  if (LIVE) {
    const r = await tg('GENERAL', 'sendMessage', { chat_id: secrets.TG_OWNER_CHAT_ID, text: '🧪 Replay 2 finished — check the topics.' });
    console.log('owner told:', r.ok || r.description);
  }
})().catch((e) => { console.error('STOPPED:', e.message); process.exit(1); });
