// Creates the 10 league topics, tests posting, tests rich messages, posts and pins the guide.
// Safe to repeat: saved IDs in config/topics.json are verified, never recreated.
// Usage: node scripts/setup_topics.js          (dry run, changes nothing)
//        node scripts/setup_topics.js --live topics|posts|rich|guide
const fs = require('fs');
const path = require('path');
const { ROOT, env, sleep, tg } = require('./lib/tg');
const FILE = path.join(ROOT, 'config', 'topics.json');
const LIVE = process.argv.includes('--live');
const step = process.argv.find((a) => ['topics', 'posts', 'rich', 'guide'].includes(a));
const chat_id = env.TG_GROUP_ID;
const ENGLAND = '\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}';
const LEAGUES = [
  ['eng.1', 'EPL', `${ENGLAND} Premier League`, '🎙 Premier League Live'],
  ['esp.1', 'LALIGA', '🇪🇸 La Liga', '🎙 La Liga Live'],
  ['ita.1', 'SERIEA', '🇮🇹 Serie A', '🎙 Serie A Live'],
  ['ger.1', 'BUNDESLIGA', '🇩🇪 Bundesliga', '🎙 Bundesliga Live'],
  ['fra.1', 'LIGUE1', '🇫🇷 Ligue 1', '🎙 Ligue 1 Live'],
  ['uefa.champions', 'EPL', '🏆 Champions League', '🎙 Champions League Live'],
  ['uefa.europa', 'LALIGA', '🇪🇺 Europa & Conference', '🎙 Europa & Conference Live'],
  ['international', 'LIGUE1', '🌍 Internationals', '🎙 Internationals Live'],
];
const GUIDE = `<h2>⚽ Welcome to Football Live</h2>
<p>Live football from Europe's top 5 leagues, domestic cups, UEFA competitions and internationals, free. Only the bots post here.</p>
<h3>📍 General</h3>
<ul>
<li>🌅 <b>Morning</b>: today's games across all competitions and the big one</li>
<li>📊 <b>Poll</b>: "Who wins?" poll ~60 minutes before the day's big game, closed with results at full-time</li>
<li>🔴 <b>Live scores board</b>: one message, updated every 5 minutes (and right after goals)</li>
<li>🔥 <b>Big moments</b>: late goals, hat-tricks, comebacks, cup upsets, shootouts, leaders dropping points</li>
<li>🌙 <b>Night</b>: all the day's results</li>
<li>🗓 <b>Monday</b>: weekend round-up</li>
</ul>
<h3>💬 Private commands</h3>
<p>Open <b>@jaqcusgeneralbot</b> and send <code>/menu</code> (or just say hi). Tap the buttons for live scores with match details, upcoming kickoffs, standings tables and top scorers on demand.</p>
<h3>⚽ League &amp; domestic cup topics ${ENGLAND} 🇪🇸 🇮🇹 🇩🇪 🇫🇷</h3>
<p>Includes domestic cups and super cups (FA Cup, Carabao Cup, Copa del Rey, Coppa Italia, DFB-Pokal, Coupe de France and national super cups), clearly labelled inside each country's topic.</p>
<ul>
<li>📊 <b>Pinned league table</b>, updated after league matches (unchanged by cups)</li>
<li>📅 <b>Morning</b>: fixtures, form and last meetings</li>
<li>📋 <b>Matches</b>: line-ups, goals, red cards, VAR, extra time, penalties, half-time and full-time</li>
<li>🌙 <b>Night</b>: results, scorers and the new table</li>
</ul>
<h3>🏆 UEFA &amp; 🌍 Internationals</h3>
<ul>
<li>🏆 <b>Champions League</b> — pinned 36-team league-phase table with qualification zones, plus knockouts with aggregate scores, extra time and penalties</li>
<li>🇪🇺 <b>Europa &amp; Conference</b> — both competitions labelled, with pinned tables and knockouts</li>
<li>🌍 <b>Internationals</b> — Nations League, Euro &amp; AFCON qualifying, continental tournaments and senior A-team friendlies</li>
</ul>
<h3>🎙 Live topics</h3>
<p>The same goals, plus saves, chances, cards, subs and live penalty shootout kicks.</p>
<blockquote>🔕 <b>Too many alerts?</b> Open a topic, tap its name at the top, then tap Mute. All times are Dar es Salaam time.</blockquote>`;

const cfg = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : { leagues: {}, guide_message_id: null };
const save = () => fs.writeFileSync(FILE, JSON.stringify(cfg, null, 2) + '\n');
const must = (r, what) => { if (!r.ok) throw new Error(`${what}: ${r.description}`); return r.result; };

async function topics() {
  for (const [id, , main, live] of LEAGUES) {
    cfg.leagues[id] ??= {};
    for (const [kind, name] of [['main', main], ['live', live]]) {
      const have = cfg.leagues[id][kind];
      if (have) {
        // There is no "get topic" call. Renaming to the same name changes nothing but proves it exists.
        const r = await tg('GENERAL', 'editForumTopic', { chat_id, message_thread_id: have, name });
        console.log(name, have, r.ok || /NOT_MODIFIED/i.test(r.description) ? 'exists' : 'PROBLEM: ' + r.description);
      } else {
        const t = must(await tg('GENERAL', 'createForumTopic', { chat_id, name }), 'create ' + name);
        cfg.leagues[id][kind] = t.message_thread_id;
        save();
        console.log(name, t.message_thread_id, 'created');
      }
      await sleep(1200);
    }
  }
}
async function posts() {
  const jobs = [['GENERAL', 'General', null]];
  for (const [id, bot, main, live] of LEAGUES) jobs.push([bot, main, cfg.leagues[id].main], [bot, live, cfg.leagues[id].live]);
  for (const [bot, name, thread] of jobs) {
    const m = must(await tg(bot, 'sendMessage', { chat_id, ...(thread && { message_thread_id: thread }), text: '🔧 setup test', disable_notification: true }), 'post in ' + name);
    const d = await tg(bot, 'deleteMessage', { chat_id, message_id: m.message_id });
    console.log(bot, '->', name, '| posted in thread', m.message_thread_id ?? 'General', '| deleted:', d.ok || d.description);
    await sleep(3200);
  }
}
async function rich() {
  const html = (n) => `<h2>🔧 Rich test ${n}</h2><blockquote>This is the box (version ${n})</blockquote><details><summary>Tap to expand</summary>Hidden text, version ${n}</details>`;
  const m = must(await tg('GENERAL', 'sendRichMessage', { chat_id, rich_message: { html: html(1) }, disable_notification: true }), 'send rich');
  console.log('sent, blocks:', m.rich_message?.blocks?.map((b) => b.type).join(', '));
  await sleep(1500);
  const e = await tg('GENERAL', 'editMessageText', { chat_id, message_id: m.message_id, rich_message: { html: html(2) } });
  console.log('edit:', e.ok ? 'ok, new text present: ' + JSON.stringify(e.result.rich_message || {}).includes('version 2') : e.description);
  await sleep(1500);
  const d = await tg('GENERAL', 'deleteMessage', { chat_id, message_id: m.message_id });
  console.log('deleted:', d.ok || d.description);
}
async function guide() {
  if (cfg.guide_message_id) {
    const e = await tg('GENERAL', 'editMessageText', { chat_id, message_id: cfg.guide_message_id, rich_message: { html: GUIDE } });
    console.log('guide already posted, updated:', e.ok || e.description);
  } else {
    const m = must(await tg('GENERAL', 'sendRichMessage', { chat_id, rich_message: { html: GUIDE }, disable_notification: true }), 'post guide');
    cfg.guide_message_id = m.message_id;
    save();
    console.log('guide posted, message', m.message_id);
  }
  const p = await tg('GENERAL', 'pinChatMessage', { chat_id, message_id: cfg.guide_message_id, disable_notification: true });
  console.log('pinned:', p.ok || p.description);
}
(async () => {
  if (!LIVE) {
    for (const [id, , main, live] of LEAGUES) for (const [k, n] of [['main', main], ['live', live]]) console.log(cfg.leagues[id]?.[k] ? 'verify' : 'create', n);
    console.log('\n--- GUIDE ---\n' + GUIDE.replace(/<li>/g, '  • ').replace(/<[^>]+>/g, ''));
    return;
  }
  await { topics, posts, rich, guide }[step]();
})().catch((e) => { console.error('STOPPED:', e.message); process.exit(1); });
