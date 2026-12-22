// Texts of the daily posts and the failure alert rule. Usage: node test/daily.mjs
import assert from 'node:assert/strict';
import { shouldAlert } from '../../actions/alert.mjs';
import { bigGame, checkCupNightPost, dayResults, fixtures, nightResults, overview, pollPayload, pollResultText, roundUp, stripTable } from '../../actions/posts.mjs';
const goal = (d, id, name, t = 'home', o = {}) => ({ goal: true, d, id, name, t, og: 0, pen: 0, ...o });
let n = 0;
const g = (homeShort, awayShort, homeScore, awayScore, o = {}) => ({ id: String(++n), league: 'eng.1', homeId: homeShort, awayId: awayShort, homeShort, awayShort, homeScore, awayScore, name: 'STATUS_FULL_TIME', state: 'post', kickoff: 1797087600, details: [], display: "90'", homeForm: 'WDLLL', awayForm: '', venue: 'A & B', ...o });
const row = (id, rank, pts = 50 - rank) => ({ id, name: id, code: id.slice(0, 3).toUpperCase(), rank, p: 10, w: 1, d: 1, l: 1, gd: 0, pts });
const table = ['Aaa', 'Bbb', 'Ccc', 'Ddd', 'Eee', 'Fff', 'Ggg', 'Hhh', 'Iii', 'Jjj'].map((x, i) => row(x, i + 1));
const pre = { state: 'pre', name: 'STATUS_SCHEDULED' };
const ok = (t) => { assert.ok(!/undefined|NaN|null|&(?!amp;|lt;|gt;)/.test(t), t); return t; };

const today = [g('Ggg', 'Aaa', 0, 0, pre), g('Bbb', 'Ccc', 0, 0, pre), g('Hhh', 'Iii', 0, 0, { ...pre, league: 'esp.1' }), g('Aaa', 'Bbb', 0, 0, { state: 'post', name: 'STATUS_POSTPONED' })];
assert.equal(bigGame(today, { 'eng.1': table }).g.homeShort, 'Bbb'); // 2nd v 3rd beats 7th v 1st
assert.equal(bigGame([today[2]], { 'esp.1': table }), null);
assert.equal(bigGame(today, { 'eng.1': table.map((r) => ({ ...r, p: 1 })) }), null);
assert.match(ok(overview('20261212', today, { 'eng.1': table })), /<h3>📅 Saturday 12 December<\/h3><p>3 games today<\/p>.*Premier League<\/b>: 2 games \(first at 18:00\)<\/li>.*La Liga<\/b>: 1 game \(18:00\)<\/li>.*<b>Bbb<\/b> \(2nd\) vs <b>Ccc<\/b> \(3rd\)<\/p><ul><li>🕒 18:00<\/li>/);
const last = { [today[0].id]: { date: '2026-04-18T11:30:00Z', home: { id: 'Aaa', score: '0' }, away: { id: 'Ggg', score: '2' } } };
assert.match(ok(fixtures('eng.1', '20261212', today.slice(0, 1), last)), /<li>Ggg 🔴🔴🔴⚪🟢<\/li><li>Aaa: no results yet<\/li><li>🔁 Last meeting: Aaa 0–2 Ggg \(18 Apr 2026\)<\/li><\/ul><p>Last 5 games.*<\/p><p>Times: Dar es Salaam<\/p>$/);
assert.ok(!fixtures('eng.1', '20261212', today.slice(0, 2), {}).includes('<details>')); assert.ok(fixtures('eng.1', '20261212', [today[0], today[0], today[0], today[0]], {}).includes('<details>'));

const day = [g('Aaa', 'Bbb', 4, 0, { details: [goal("1'", 'p1', 'A & B'), goal("2'", 'p1', 'A & B'), goal("3'", 'p1', 'A & B'), goal("4'", 'x', 'Own', 'home', { og: 1 })] }), g('Ccc', 'Ddd', 5, 1), g('Eee', 'Fff', 0, 0, { league: 'ita.1', name: 'STATUS_POSTPONED' })];
assert.match(ok(dayResults('20261212', day)), /Results: Sat 12 Dec<\/h3><ul><li>2 games<\/li><li>10 goals<\/li><\/ul>.*Eee v Fff: not played.*Biggest win:<\/b> Ccc <b>5–1<\/b> Ddd.*Top scorer of the day:<\/b> A &amp; B \(Aaa\), 3 goals/);
assert.ok(!/Biggest|Top scorer/.test(dayResults('20261212', [g('Aaa', 'Bbb', 1, 0, { details: [goal("1'", 'p', 'P')] })])));
assert.match(dayResults('20261212', [g('Aaa', 'Bbb', 1, 0, { state: 'in', name: 'STATUS_SECOND_HALF', display: "67'" })]), /still playing, 67'/);
assert.match(ok(nightResults('eng.1', '20261212', day.slice(0, 2), table)), /Aaa <b>4–0<\/b> Bbb.*<li>⚽ 4' <b>Aaa<\/b>: Own \(own goal\)<\/li>.*Full table/);

// Cup-only night: no league table even if passed, own cup section with label, next round name.
const cdfGame = g('Nice', 'Toulouse', 2, 1, { league: 'fra.coupe_de_france', details: [goal("12'", 'p2', 'Evann Guessand')] });
const cupOnly = ok(nightResults('fra.1', '20261218', [cdfGame], table, { 'fra.coupe_de_france': { name: 'Round of 32', detail: 'Jan 9-Feb 2', games: [] } }));
assert.match(cupOnly, /<h4>🏆 Coupe de France<\/h4><ul><li>Nice <b>2–1<\/b> Toulouse<\/li><\/ul>/);
assert.match(cupOnly, /Round of 32 next<\/b><\/p><ul><li>🗓 Jan 9-Feb 2<\/li>/);
assert.ok(!/Table|Full table/.test(cupOnly), cupOnly);

// Cup-only night with next-round pairings.
const carabao = g('Arsenal', 'Crystal Palace', 2, 0, { league: 'eng.league_cup' });
const cupDraw = ok(nightResults('eng.1', '20261215', [carabao], table, { 'eng.league_cup': { name: 'Semifinals', detail: 'Jan 12-Feb 2', games: [{ homeShort: 'Everton', awayShort: 'Man City' }, { homeShort: 'Liverpool', awayShort: 'Crystal Palace' }] } }));
assert.match(cupDraw, /<h4>🏆 Carabao Cup<\/h4>.*Next: Semifinals<\/b><\/p><ul><li>🗓 Jan 12-Feb 2<\/li><li>Everton vs Man City<\/li><li>Liverpool vs Crystal Palace<\/li>/);
assert.ok(!/Table|Full table/.test(cupDraw), cupDraw);

// Mixed night: league table appears BEFORE cup section, never under cup results.
const mixed = ok(nightResults('fra.1', '20261218', [g('PSG', 'Lyon', 3, 1, { league: 'fra.1' }), cdfGame], table, { 'fra.coupe_de_france': { name: 'Round of 32', detail: 'Jan 9-Feb 2', games: [] } }));
assert.ok(mixed.indexOf('<h4>📊 Table</h4>') < mixed.indexOf('<h4>🏆 Coupe de France</h4>'), mixed);
assert.ok(mixed.indexOf('<h4>🏆 Coupe de France</h4>') < mixed.indexOf('Round of 32 next'), mixed);

// Postponed league game + played cup game: no league table.
const postpMix = ok(nightResults('fra.1', '20261218', [g('PSG', 'Lyon', 0, 0, { league: 'fra.1', name: 'STATUS_POSTPONED' }), cdfGame], table, {}));
assert.ok(!/Table|Full table/.test(postpMix), postpMix);

// Guard checks for cup night posts.
assert.equal(checkCupNightPost('fra.1', [cdfGame], cupOnly).ok, true);
assert.equal(checkCupNightPost('eng.1', [carabao], cupDraw).ok, true);
assert.equal(checkCupNightPost('fra.1', [g('PSG', 'Lyon', 3, 1, { league: 'fra.1' }), cdfGame], mixed).ok, true);
const badTable = `<h3>🌙 Ligue 1 results · Fri 18 Dec</h3><h4>📊 Table</h4><table><tr><td>PSG</td></tr></table><h4>🏆 Coupe de France</h4><ul><li>Nice <b>3–1</b> Toulouse</li></ul>`;
const badCheck = checkCupNightPost('fra.1', [cdfGame], badTable);
assert.equal(badCheck.ok, false);
assert.ok(badCheck.issues.some((x) => /league table/.test(x)));
assert.ok(badCheck.issues.some((x) => /next-round/.test(x)));
assert.ok(!/Table/.test(stripTable(badTable)));

assert.match(ok(roundUp([{ league: 'eng.1', table, scorers: { value: 9, names: ['X'] }, assists: null, next: [bigGame(today, { 'eng.1': table })] }])), /Aaa, 49 points \(1 ahead of Bbb\).*Most goals: X, 9.*Next big games/);

const at = (...m) => m.map((x) => x * 60);
assert.ok(shouldAlert([], 0)); assert.ok(!shouldAlert(at(0), 900)); assert.ok(!shouldAlert(at(0, 15, 30), 45 * 60)); assert.ok(shouldAlert(at(0, 15, 30, 45), 60 * 60)); assert.ok(!shouldAlert(at(0, 15, 30, 45, 60), 75 * 60));

const pp = pollPayload(bigGame(today, { 'eng.1': table }));
assert.match(pp.question, /Who wins\?\nBbb \(2nd\) vs Ccc \(3rd\)/);
assert.deepEqual(pp.options.map((o) => o.text), ['Bbb win', 'Draw', 'Ccc win']);
assert.equal(pp.is_anonymous, true);
assert.equal(pollResultText({ homeShort: 'Bbb', awayShort: 'Ccc' }, 1, 1, { total_voter_count: 100, options: [{ voter_count: 30 }, { voter_count: 41 }, { voter_count: 29 }] }).text, '✅ Draw\n41% got it right (100 votes)');
assert.equal(pollResultText({ homeShort: 'Bbb', awayShort: 'Ccc' }, 2, 0, { total_voter_count: 0, options: [] }).text, '✅ Bbb win (no votes)');
console.log('ok   daily posts, polls and failure alert');
