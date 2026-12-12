// Private message to the owner: the bot is live, with today's kickoffs. Shows it first; sends only with --send.
const { spawnSync } = require('child_process');
const path = require('path');
const { env, tg } = require('./lib/tg');
const cwd = path.join(__dirname, '..', 'worker');
const q = "SELECT league, home, away, kickoff_utc FROM matches WHERE status='pre' AND date(kickoff_utc+10800,'unixepoch')=date('now','+3 hours') ORDER BY kickoff_utc, league";
const rows = JSON.parse(spawnSync(process.execPath, [path.join(cwd, 'node_modules', 'wrangler', 'bin', 'wrangler.js'), 'd1', 'execute', 'football_live', '--remote', '--json', '--command', q], { cwd, encoding: 'utf8' }).stdout)[0].results;
const t = (s) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Dar_es_Salaam', hour: '2-digit', minute: '2-digit' }).format(new Date(s * 1000));
const flag = { 'eng.1': '\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}', 'esp.1': '🇪🇸', 'ita.1': '🇮🇹', 'ger.1': '🇩🇪', 'fra.1': '🇫🇷' };
const text = ['✅ Football Live is LIVE', '', `First line-up check: ${t(rows[0].kickoff_utc - 70 * 60)} (${rows[0].home} v ${rows[0].away})`, '', `Today's kickoffs (Dar es Salaam time):`,
  ...rows.map((m) => `${t(m.kickoff_utc)} ${flag[m.league]} ${m.home} v ${m.away}`), '', 'Commands here: /status, /pause, /resume'].join('\n');
console.log(text);
if (process.argv.includes('--send')) tg('GENERAL', 'sendMessage', { chat_id: env.TG_OWNER_CHAT_ID, text }).then((r) => console.log('\nsent:', r.ok || r.description));
