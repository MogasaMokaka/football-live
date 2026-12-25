// Builds every message type the bots can send, from real matches (real_matches.json: public results of December 2026 and one
// Champions League night of March 2026). root = file URL of a copy of this repo, so an older version can be built for comparison.
// Returns [{ name, where, text, rich }]. Nothing is sent: Telegram and ESPN are stand-ins.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fakeD1 } from './replay.mjs';

const M = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'real_matches.json'), 'utf8'));
const byId = (id) => structuredClone(M.find((m) => m.event_id === id));
export async function build(root) {
  const load = (f) => import(`${root}/${f}`);
  const [F, T, P, O, W, C, G] = await Promise.all(['worker/src/format.js', 'worker/src/table.js', 'actions/posts.mjs', 'worker/src/ops.js', 'worker/src/watch.js', 'worker/src/control.js', 'worker/src/engine.js'].map(load));
  const out = [], add = (name, where, text) => out.push({ name, where, text, rich: /<(h[1-6]|p|ul)\b/.test(text) });
  // A match as it was when the score was s.
  const at = (m, s, state = {}) => ({ ...m, home_score: s[0], away_score: s[1], state: { round: m.state.round, leg: m.state.leg, ...state } });
  const chelsea = byId('401879202'), lyon = byId('401937584'), paris = byId('401937599'), levante = byId('401882771'), real = byId('401882768'), bilbao = byId('401882765'),
    leipzig = byId('401884699'), cadiz = byId('401938068'), barca = M.at(-1), roma = byId('401875007'), villa = byId('401879208');
  const g = (m, n) => m.state.goals.find((x) => x.n === n), goal1 = g(chelsea, 1);

  // Match messages
  add('Kick-off', 'match', F.kickoff(at(chelsea, [0, 0])));
  add('Kick-off (cup)', 'match', F.kickoff(at(lyon, [0, 0])));
  add('Kick-off (second leg)', 'match', F.kickoff(at(barca, [0, 0], { leg: 2, agg: [1, 1] })));
  add('Goal', 'match', F.goal(at(chelsea, goal1.s), { ...goal1, as: undefined }));
  add('Goal (assist added)', 'match', F.goal(at(chelsea, goal1.s), goal1));
  const pen = barca.state.goals.find((x) => x.pen), cupGoal = g(lyon, 1);
  add('Goal (penalty, aggregate)', 'match', F.goal(at(barca, pen.s, { leg: 2, agg: [pen.s[0] + 1, pen.s[1] + 1] }), pen));
  add('Goal (cup)', 'match', F.goal(at(lyon, cupGoal.s), cupGoal));
  const off = chelsea.state.goals.find((x) => x.off && x.name);
  add('Goal removed (VAR reply)', 'match', F.goalOff(chelsea, off));
  add('Goal removed (original edited)', 'match', F.goal(at(chelsea, off.o), off));
  add('Goal removed (score corrected)', 'match', F.goalOff(chelsea, { ...off, why: 'gone' }));
  const redOf = (m, f) => m.state.reds.find(f), sy = redOf(chelsea, (r) => r.sy), up = redOf(real, (r) => r.var) , gone = redOf(chelsea, (r) => r.off);
  add('Red card', 'match', F.red(at(chelsea, gone.s), { ...gone, off: 0 }));
  add('Red card (second yellow)', 'match', F.red(at(chelsea, sy.s), sy));
  add('Red card (upgraded by VAR)', 'match', F.red(at(real, up.s), up));
  add('Red card cancelled (original edited)', 'match', F.red(chelsea, gone));
  add('Red card cancelled (reply)', 'match', F.redOff(chelsea, gone));
  add('VAR decision', 'match', F.varNote(chelsea, { text: () => '🖥 VAR: no red card for Alysson (Aston Villa)', d: "64'" }, [0, 2]));
  add('Half-time', 'match', F.halfTime(chelsea, chelsea.state));
  add('Half-time (cup)', 'match', F.halfTime(at(lyon, lyon.state.ht), lyon.state));
  add('Full-time', 'match', F.fullTime(chelsea, chelsea.state));
  add('Full-time (penalties)', 'match', F.fullTime(lyon, lyon.state));
  add('Full-time (extra time)', 'match', F.fullTime(cadiz, cadiz.state));
  add('Full-time (aggregate)', 'match', F.fullTime(barca, barca.state));
  add('Extra time starts', 'match', F.etStart(at(cadiz, [1, 1])));
  add('Extra time half-time', 'match', F.etHalfTime(at(cadiz, [2, 3])));
  add('Penalty shootout starts', 'match', F.penStart(at(lyon, [2, 2])));
  add('Penalty kick scored', 'live topic', F.penKick(at(lyon, [2, 2]), { t: 'home', name: 'Felix Bacher', n: 4, ok: true }, [4, 1]));
  add('Penalty kick missed', 'live topic', F.penKick(at(lyon, [2, 2]), { t: 'away', name: 'Enzo Tacafred', n: 3, ok: false }, [3, 1]));
  add('Penalty kick (sudden death)', 'live topic', F.penKick(at(lyon, [2, 2]), { t: 'home', name: 'Felix Bacher', n: 6, ok: true }, [6, 5]));
  const p = (name, pos) => ({ name, pos });
  const side = (gk, d, mid, f, subs, formation) => ({ formation, starters: [p(gk, 'G'), ...d.map((x) => p(x, 'CD')), ...mid.map((x) => p(x, 'CM')), ...f.map((x) => p(x, 'F'))], subs: subs.map((name) => ({ name })) });
  const xi = { // as posted on 21 December 2026
    home: side('Unai Simón', ['Aymeric Laporte', 'Dani Vivian', 'Yuri Berchiche', 'Hugo Rincón'], ['Oihan Sancet', 'Beñat Gerenabarrena', 'Iñigo Ruiz de Galarreta', 'Nico Williams', 'Robert Navarro'], ['Iñaki Williams'], ['Mikel Jauregizar', 'Álex Padilla', 'Johaneko Louis Jean', 'Álex Berenguer', 'Beñat Prados', 'Christian Imga', 'Maroan Sannadi', 'Nico Serrano', 'Jesús Areso', 'Alejandro Rego', 'Peio Canales', 'Aitor Paredes'], '4-2-3-1'),
    away: side('Álvaro Valles', ['Natan', 'Marc Bartra', 'Junior Firpo', 'Héctor Bellerín'], ['Isco', 'Marc Roca', 'Nelson Deossa'], ['Cucho Hernández', 'Abde Ezzalzouli', 'Aitor Ruibal'], ['Manu González', 'Diego Conde', 'Ángel Ortiz', 'Diego Llorente', 'Troy Parrott', 'Facundo Bernal', 'Rodrigo Riquelme', 'Iker Losada', 'Álvaro Fidalgo', 'José Morante', 'Fran García'], '4-3-3'),
  };
  add('Line-ups', 'match', F.lineups(at(bilbao, [0, 0]), xi));
  add('Notice (postponed)', 'match', F.notice(paris, 'Postponed'));
  const subs = [['Cole Palmer', 'Danny Welbeck'], ['João Pedro', 'Estêvão']].map(([i, o]) => `🔄 Chelsea: ⬆️ ${i} ⬇️ ${o}`);
  const newStyle = Array.isArray(subs) && !/ \| /.test(F.kickoff(chelsea));
  const mom = [{ d: "46'", text: () => (newStyle ? subs : `${subs[0]}, ${subs[1].split(': ')[1]}`) }, { d: "52'", text: () => '🧤 Emiliano Martínez (Aston Villa) saves from Cole Palmer' }, { d: "55'", text: () => '🟨 Moisés Caicedo (Chelsea)' }];
  add('Key moments', 'live topic', F.moments(at(chelsea, [0, 2]), mom, [0, 2]));
  add('Key moments (cup, one late)', 'live topic', F.moments(at(lyon, [2, 1]), [{ d: "61'", late: 1, text: () => '🧤 Rémy Descamps (Nancy) saves from Corentin Tolisso' }, { d: "63'", text: () => '😮 Endrick (Lyon): header, just wide' }], [2, 1]));

  // General topic
  const lateGoal = byId('401876374'), lg = lateGoal.state.goals.at(-1);
  add('Big moment: late goal', 'general', F.big(at(lateGoal, lg.s), {}, 'late', lg));
  const eq = g(lyon, 4) || lyon.state.goals.at(-1);
  add('Big moment: equaliser', 'general', F.big(at(lyon, eq.s), {}, 'equaliser', eq));
  const hat = levante.state.goals.filter((x) => levante.state.goals.filter((y) => y.id === x.id && !y.og).length >= 3).at(-1) || levante.state.goals.at(-1);
  add('Big moment: hat-trick', 'general', F.big(at(levante, hat.s), {}, 'hat', hat));
  add('Big moment: comeback', 'general', F.big(levante, levante.state, 'comeback', { t: 'home', down: [1, 3] }));
  add('Big moment: leaders dropping points', 'general', F.big(villa, villa.state, 'leader', { t: 'home' }));
  const rb = leipzig.state.reds[0]; add('Big moment: red card', 'general', F.big(at(leipzig, rb.s), {}, 'red', rb));
  add('Big moment: cup upset', 'general', F.big(paris, paris.state, 'upset', { t: 'away' }));
  add('Big moment: shootout', 'general', F.big(lyon, lyon.state, 'shootout', { t: 'home' }));
  add('Big moment: ruled out', 'general', F.big(at(lateGoal, lg.s), {}, 'late', { ...lg, off: 1, why: 'var' }));
  const ko = chelsea.kickoff_utc, live = { ...at(chelsea, [0, 2]), status: 'live' };
  add('Scores board (live)', 'general', F.board([live, { ...at(bilbao, [1, 0]), status: 'ht' }, { ...lyon, status: 'done' }, { ...at(roma, [0, 0]), status: 'pre', kickoff_utc: ko + 7200 }, { ...paris, status: 'off' }], { [chelsea.event_id]: "67'" }, ko + 4000).text);
  add('Scores board (final)', 'general', F.board([{ ...chelsea, status: 'done' }, { ...bilbao, status: 'done' }, { ...lyon, status: 'done' }, { ...cadiz, status: 'done' }], {}, ko + 9000).text);

  // Daily posts
  const day = (m, o = {}) => ({ id: m.event_id, league: m.league, homeId: m.home_id, awayId: m.away_id, homeShort: m.home_short, awayShort: m.away_short, homeScore: m.home_score, awayScore: m.away_score, name: m.state.pen ? 'STATUS_FINAL_PEN' : m.state.et ? 'STATUS_FINAL_AET' : 'STATUS_FULL_TIME', state: 'post', kickoff: m.kickoff_utc, venue: m.venue, display: "90'",
    details: m.state.goals.filter((x) => !x.off).map((x) => ({ goal: true, ...x })), pen: m.state.pen ?? null, homeForm: 'WDLDW', awayForm: 'WWDWW', ...o });
  const pre = { state: 'pre', name: 'STATUS_SCHEDULED', details: [], homeScore: 0, awayScore: 0 };
  const inter = { ...day(roma, pre), id: 'sc', league: 'ita.super_cup', homeId: '110', awayId: '112', homeShort: 'Inter Milan', awayShort: 'Lazio', venue: 'San Siro', kickoff: Date.parse('2026-12-22T23:00:00+03:00') / 1000 };
  const last = { sc: { date: '2026-05-13T19:00:00Z', home: { id: '112', score: '0' }, away: { id: '110', score: '2' } } };
  add('Daily fixtures (3 or fewer)', 'daily', P.fixtures('ita.1', '20261222', [inter], last));
  const fra = [lyon, paris, byId('401937572')].map((m) => day(m, pre));
  add('Daily fixtures (more than 3)', 'daily', P.fixtures('fra.1', '20261220', [day(lateGoal, { ...pre, venue: null, homeForm: '' }), ...fra], {}));
  const rows = [['Arsenal', 37], ['Man City', 31], ['Aston Villa', 30], ['Chelsea', 29], ['Liverpool', 28], ['Newcastle', 27], ['Brighton', 26], ['Everton', 25]].map(([name, pts], i) => ({ id: name === 'Chelsea' ? '363' : name === 'Aston Villa' ? '362' : String(9000 + i), name, code: name.slice(0, 3).toUpperCase(), rank: i + 1, p: 17, w: 9, d: 4, l: 4, gd: 12 - i, pts }));
  // Real standings for the tables; the short list above only decides the big game and the round-up.
  const DATA = path.join(import.meta.dirname, '..', '..', 'data'), eplFile = path.join(DATA, 'samples', 'eng.1_standings.json');
  const eplJson = fs.existsSync(eplFile)
    ? JSON.parse(fs.readFileSync(eplFile, 'utf8'))
    : { children: [{ standings: { entries: rows.map((r) => ({ team: { id: r.id, shortDisplayName: r.name, abbreviation: r.code }, stats: [{ name: 'rank', value: r.rank }, { name: 'gamesPlayed', value: r.p }, { name: 'wins', value: r.w }, { name: 'ties', value: r.d }, { name: 'losses', value: r.l }, { name: 'pointDifferential', value: r.gd }, { name: 'points', value: r.pts }] })) } }] };
  const epl = T.parseTable(eplJson, 'eng.1');
  const uclFile = path.join(DATA, 'samples_upgrade', 'uefa_night', 'uefa.champions_standings.json');
  const ucl = fs.existsSync(uclFile) ? T.parseTable(JSON.parse(fs.readFileSync(uclFile, 'utf8')), 'uefa.champions') : Array.from({ length: 36 }, (_, i) => ({ ...rows[i % 8], id: String(i), rank: i + 1 }));
  const tables = { 'eng.1': rows }, preview = day(chelsea, pre), big = P.bigGame([preview], tables);
  add('Morning overview', 'daily', P.overview('20261221', [preview, day(bilbao, pre), day(roma, pre), day(byId('401874982'), pre)], tables));
  add('Night results (league)', 'daily', P.nightResults('eng.1', '20261221', [day(chelsea)], epl));
  add('Night results (cup)', 'daily', P.nightResults('fra.1', '20261220', [day(lyon), day(paris), day(byId('401937572'), { name: 'STATUS_POSTPONED' })], null, { 'fra.coupe_de_france': { name: 'Round of 32', detail: 'Jan 9-Feb 2', games: [] } }));
  add('Night results (next round drawn)', 'daily', P.nightResults('esp.1', '20261217', [day(cadiz)], null, { 'esp.copa_del_rey': { name: 'Round of 16', detail: 'Jan 12-14', games: [day(bilbao), day(levante)] } }));
  add('Day results', 'daily', P.dayResults('20261221', [day(chelsea), day(bilbao), day(lyon), day(levante), day(real, { state: 'in', name: 'STATUS_SECOND_HALF', display: "67'" }), day(roma, { name: 'STATUS_POSTPONED' })]));
  add('Weekend round-up', 'daily', P.roundUp([{ league: 'eng.1', table: rows, scorers: { value: 15, names: ['Erling Haaland'] }, assists: { value: 6, names: ['Florian Wirtz', 'Declan Rice'] }, next: [big] }], [{ league: 'fra.coupe_de_france', games: [day(lyon), day(paris)] }]));
  const poll = P.pollPayload(big);
  add('Poll question', 'daily', poll.question);
  const votes = { total_voter_count: 100, options: [{ voter_count: 30 }, { voter_count: 29 }, { voter_count: 41 }] };
  add('Poll result', 'daily', P.pollResultText({ homeShort: 'Chelsea', awayShort: 'Aston Villa' }, 0, 2, votes).text);
  add('Pinned table', 'match', T.pinnedTable('eng.1', epl, '01:10'));
  add('Pinned table (Champions League)', 'match', T.pinnedTable('uefa.champions', ucl, '01:10'));
  if (fs.existsSync(new URL(`${root}/scripts/lib/guide.js`))) add('Pinned guide', 'general', createRequire(import.meta.url)(new URL(`${root}/scripts/lib/guide.js`).pathname.replace(/^\/(?=[A-Za-z]:)/, '')));
  else { // before 22 December 2026 the guide was a constant inside the script
    const s = fs.readFileSync(new URL(`${root}/scripts/setup_topics.js`), 'utf8');
    add('Pinned guide', 'general', new Function(`${/^const ENGLAND = .*$/m.exec(s)[0]}\nreturn ${/const GUIDE = (`[\s\S]*?`);/.exec(s)[1]};`)());
  }

  // Private: menu screens, status, reports and alerts
  const now = ko + 4000, DB = fakeD1(), sent = [], realFetch = globalThis.fetch;
  const row = (m, status, s, extra = {}) => DB.raw.prepare('INSERT INTO matches (event_id, league, home, away, home_short, away_short, kickoff_utc, status, home_score, away_score, clock, venue, state, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(m.event_id, m.league, m.home, m.away, m.home_short, m.away_short, extra.ko ?? m.kickoff_utc, status, s[0], s[1], extra.clock ?? null, m.venue, JSON.stringify(m.state), now);
  row(chelsea, 'live', [0, 2], { clock: "67'" }); row(bilbao, 'ht', [1, 0]); row(paris, 'pre', [0, 0], { ko: now + 7200 }); row(roma, 'pre', [0, 0], { ko: now + 9000 });
  DB.raw.prepare('INSERT INTO errors (key, league, text, count, first_at, last_at, alerted_at) VALUES (?,?,?,?,?,?,?)').run('esp.1:x', 'esp.1', 'ESPN HTTP 403', 3, now - 900, now - 600, now);
  DB.raw.prepare("INSERT INTO daily_usage (day, reads, writes, cpu, cut, peak_r, peak_w) VALUES ('2026-12-20',120000,18000,0,0,30000,5000)").run();
  const standings = eplJson;
  const leader = (n, team, value) => ({ athlete: { displayName: n, team: { displayName: team } }, value });
  const env = { DB, DRY_RUN: 'false', TG_GROUP_ID: 'GROUP', TG_OWNER_CHAT_ID: '42', TG_TOKEN_GENERAL: 'G', TG_WEBHOOK_SECRET: 'x', GROUP_LINK: 'https://t.me/+abc' };
  const logs = [console.log, console.error]; console.log = console.error = () => {};
  let down = false;
  globalThis.fetch = async (u, i) => {
    u = String(u); const json = (o) => new Response(JSON.stringify(o));
    if (u.includes('espn.com') && down) return new Response('', { status: 503 });
    if (u.includes('/standings')) return json(standings);
    if (u.includes('/statistics')) return json({ stats: [{ name: 'goalsLeaders', leaders: [leader('Erling Haaland', 'Manchester City', 15)] }, { name: 'assistsLeaders', leaders: [leader('Florian Wirtz', 'Liverpool', 6), leader('Declan Rice', 'Arsenal', 6)] }] });
    if (u.includes('api.github.com')) return json({ total_count: 96, workflow_runs: [] });
    const b = i?.body ? JSON.parse(i.body) : {}; sent.push(b.text ?? b.rich_message?.html); return json({ ok: true, result: { message_id: 9 } });
  };
  try {
    const usage = async () => ({ r: 120000, w: 4000 });
    const post = (body) => C.webhook(new Request('https://x/telegram', { method: 'POST', headers: { 'x-telegram-bot-api-secret-token': 'x' }, body: JSON.stringify(body) }), env, usage, now);
    const tap = async (data) => { sent.length = 0; await post({ callback_query: { id: 'c', data, from: { id: 42 }, message: { message_id: 7, chat: { id: 42, type: 'private' } } } }); return sent.filter(Boolean).at(-1); };
    const say = async (text) => { sent.length = 0; await post({ message: { text, chat: { id: 42, type: 'private' }, from: { id: 42 } } }); return sent.filter(Boolean).at(-1); };
    for (const [name, data] of [['Menu: main', 'm:menu'], ['Menu: help', 'm:help'], ['Menu: live', 'lv:all'], ['Menu: match card', `lv:m:${chelsea.event_id}:all`], ['Menu: next', 'nx:t:all:0'], ['Menu: next (one competition)', 'nx:t:ita.1:0'], ['Menu: tables', 'tb:menu'], ['Menu: one table', 'tb:s:eng.1'], ['Menu: top scorers', 'sc:menu'], ['Menu: one scorers list', 'sc:s:eng.1'], ['Menu: status', 'm:st']]) add(name, 'private', await tap(data) || `(no answer for ${data})`);
    down = true; add('Menu: could not load', 'private', await tap('tb:s:esp.1')); down = false;
    add('Owner /pause', 'private', await say('/pause')); add('Owner /resume', 'private', await say('/resume'));
    sent.length = 0; await O.healthReport(env, { r: 250000, w: 900, peak: { r: { h: 15, c: 90000 }, w: { h: 15, c: 300 } } }, now + 86400); add('Health report', 'private', sent.filter(Boolean).at(-1));
    add('Weekly summary', 'private', await O.buildWeeklyText(env, now + 86400));
  } finally { globalThis.fetch = realFetch; [console.log, console.error] = logs; }
  const w = {}, board = { board: true, live: 1, due: 0, state: 'active' };
  W.watch(w, { 'esp.1': board }, 1000, []);
  const alert = (t, v) => W.watch(w, { 'esp.1': v }, t, [])[0]?.[1];
  add('Alert: no data from ESPN', 'private', alert(1200, { ...board, board: false }) || ''); add('Alert: ESPN works again', 'private', alert(1300, board) || '');
  return out;
}
