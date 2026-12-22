// Tests for Phases 3, 4, and 5: domestic cups (labels, ET, penalties, aggregate, replays, upsets), UEFA 36-team table, internationals.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { resultsFeed, status } from '../src/control.js';
import { applyBoard, applySummary, fresh } from '../src/engine.js';
import { isNationalATeam, parseBoard, readSummary } from '../src/espn.js';
import * as F from '../src/format.js';
import { healthReport } from '../src/ops.js';
import { parseTable, pinnedTable } from '../src/table.js';
import { fakeD1, fakeTelegram } from './replay.mjs';

const UP = path.join(import.meta.dirname, '..', '..', 'data', 'samples_upgrade');
const hasUp = fs.existsSync(UP);
const test = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { console.log('FAIL', name, '\n', e.stack.slice(0, 900)); process.exitCode = 1; } };

const baseMatch = (o = {}) => ({
  event_id: '100', league: 'eng.fa', home: 'Arsenal', away: 'Leeds United',
  home_short: 'Arsenal', away_short: 'Leeds', home_code: 'ARS', away_code: 'LEE',
  home_id: '359', away_id: '357', venue: 'Emirates Stadium',
  kickoff_utc: 1_800_000_000, status: 'pre', home_score: 0, away_score: 0, clock: '', state: fresh({}), ...o,
});
const baseEv = (o = {}) => ({
  id: '100', kickoff: 1_800_000_000, name: 'STATUS_FIRST_HALF', state: 'in', period: 1,
  clock: 60, display: "1'", home: 'Arsenal', away: 'Leeds United', homeShort: 'Arsenal', awayShort: 'Leeds',
  homeCode: 'ARS', awayCode: 'LEE', homeId: '359', awayId: '357', venue: 'Emirates Stadium',
  homeScore: 0, awayScore: 0, details: [], leg: null, agg: null, pen: null, winner: null, round: null, ...o,
});

await test('cup labels appear on all message types, and NOT on top-5 leagues', async () => {
  const m = baseMatch({ league: 'eng.fa' });
  const ko = F.kickoff(m);
  assert.match(ko, /^🟢 KICK-OFF: Arsenal vs Leeds\n(📍 .*\n)?🏆 FA Cup$/);
  const g = F.goal(m, { n: 1, t: 'home', name: 'Saka', d: "12'", s: [1, 0] });
  assert.match(g, /\nArsenal <b>1<\/b>–0 Leeds\n12' Saka\n🏆 FA Cup$/);
  const r = F.red(m, { k: '1', t: 'away', name: 'Ampadu', d: "40'", s: [1, 0] });
  assert.match(r, /\n🏆 FA Cup$/);
  const ht = F.halfTime(m, { goals: [], ht: [1, 0] });
  assert.match(ht, /🏆 FA Cup/);
  const ft = F.fullTime(m, { goals: [], reds: [], ht: [1, 0] });
  assert.match(ft, /🏆 FA Cup/);
  const lu = F.lineups(m, { home: { starters: [{ name: 'Raya', pos: 'G' }], subs: [] }, away: { starters: [{ name: 'Meslier', pos: 'G' }], subs: [] } });
  assert.match(lu, /🏆 FA Cup/);
  // Top-5 league unchanged
  const ml = baseMatch({ league: 'eng.1' });
  assert.ok(!F.kickoff(ml).includes('🏆'));
  assert.ok(F.kickoff(ml).startsWith('🟢 KICK-OFF: Arsenal vs Leeds'));
  // Europa vs Conference labels
  assert.match(F.kickoff(baseMatch({ league: 'uefa.europa' })), /🇪🇺 Europa League/);
  assert.match(F.kickoff(baseMatch({ league: 'uefa.europa.conf' })), /🇪🇺 Conference League/);
  // Champions League has no extra prefix (dedicated topic)
  assert.ok(!F.kickoff(baseMatch({ league: 'uefa.champions' })).includes('🇪🇺'));
});

await test('two-legged aggregate and replay tags', async () => {
  const m = baseMatch({ league: 'uefa.champions', state: fresh({ leg: 2, agg: [3, 2] }) });
  assert.match(F.kickoff(m), /\(agg 3–2\)/);
  assert.match(F.goal(m, { n: 1, t: 'home', name: 'Saka', d: "60'", s: [2, 1] }), /\(agg 3–2\)/);
  assert.match(F.fullTime(m, m.state), /\(agg 3–2\)/);
  const mr = baseMatch({ league: 'eng.fa', state: fresh({ round: 'Third Round Replay' }) });
  assert.match(F.kickoff(mr), /\(Replay\)/);
  assert.match(F.fullTime(mr, mr.state), /\(Replay\)/);
});

await test('extra time: ET start, ET HT, FT (AET) and no false HT', async () => {
  const m = baseMatch({ league: 'esp.copa_del_rey' }), now = 1_800_000_000;
  applyBoard(m, baseEv({ name: 'STATUS_FIRST_HALF', state: 'in', period: 1 }), now);
  applyBoard(m, baseEv({ name: 'STATUS_HALFTIME', state: 'in', period: 1, clock: 2700, display: 'HT' }), now + 2800);
  assert.equal(m.status, 'ht');
  const opsEt = applyBoard(m, baseEv({ name: 'STATUS_FIRST_HALF_EXTRA_TIME', state: 'in', period: 3, clock: 5400, display: "91'", homeScore: 1, awayScore: 1 }), now + 6600);
  assert.equal(m.status, 'live');
  assert.ok(opsEt.some((o) => o.kind === 'et_start' && o.text.includes('⏱ EXTRA TIME')));
  const opsEtHt = applyBoard(m, baseEv({ name: 'STATUS_HALFTIME_ET', state: 'in', period: 3, clock: 6300, display: 'ET HT', homeScore: 2, awayScore: 1 }), now + 7600);
  assert.equal(m.status, 'live'); // NOT first-half 'ht'
  assert.ok(opsEtHt.some((o) => o.kind === 'et_ht' && o.text.includes('Extra time HT')));
  applyBoard(m, baseEv({ name: 'STATUS_FINAL_AET', state: 'post', period: 4, clock: 7200, display: 'AET', homeScore: 2, awayScore: 1 }), now + 8800);
  const { ops: ftOps } = applySummary(m, { events: [], plays: [], rosters: {}, stats: {}, shootout: [], statusName: 'STATUS_FINAL_AET' }, now + 8810);
  const ft = ftOps.find((o) => o.kind === 'fulltime');
  assert.ok(ft && ft.text.includes('Full-time (AET)') && ft.text.includes('<li>After 90 minutes: 1–1</li>'));
  if (hasUp) {
    const sAet = readSummary(fs.readFileSync(path.join(UP, 'esp.copa_del_rey_summary_401938068.json'), 'utf8'), false);
    assert.deepEqual(sAet.ft90, [1, 1]);
  }
});

await test('penalty shootout on real Copa del Rey 401938073: 7 Live kicks + FT won on pens + big moment', async () => {
  if (!hasUp) return console.log('  (skipped: no samples_upgrade)');
  const raw = fs.readFileSync(path.join(UP, 'esp.copa_del_rey_summary_401938073.json'), 'utf8');
  const sb = parseBoard(JSON.parse(fs.readFileSync(path.join(UP, 'esp.copa_del_rey_scoreboard_20261217.json'), 'utf8'))).find((e) => e.id === '401938073');
  const s = readSummary(raw, false);
  assert.equal(s.shootout.length, 7);
  const m = baseMatch({
    event_id: '401938073', league: 'esp.copa_del_rey',
    home: sb.home, away: sb.away, home_short: sb.homeShort, away_short: sb.awayShort,
    home_id: sb.homeId, away_id: sb.awayId, kickoff_utc: sb.kickoff,
    status: 'live', home_score: 1, away_score: 1, state: fresh({ goals: [], reds: [], seen: [], ht: [1, 0], et: 1 }),
  });
  const now = sb.kickoff + 10000;
  // Enter shootout with first 3 kicks
  const opsStart = applyBoard(m, { ...sb, state: 'in', name: 'STATUS_SHOOTOUT', period: 5, clock: 7200, display: 'PEN' }, now);
  assert.ok(opsStart.some((o) => o.kind === 'pen_start'));
  const { ops: k1 } = applySummary(m, { ...s, shootout: s.shootout.slice(0, 3) }, now + 10);
  const kicks1 = k1.filter((o) => o.kind === 'pen_kick');
  assert.equal(kicks1.length, 3);
  assert.ok(kicks1.every((o) => o.topic === 'live' && o.solo === 1));
  // Remaining 4 kicks + full time
  applyBoard(m, { ...sb, state: 'post', name: 'STATUS_FINAL_PEN', period: 5 }, now + 300);
  const { ops: k2 } = applySummary(m, s, now + 310);
  const kicks2 = k2.filter((o) => o.kind === 'pen_kick');
  assert.equal(kicks2.length, 4);
  assert.match(kicks2.at(-1).text, /Penalties: .*<b>1–3<\/b>/);
  assert.match(kicks1[0].text, /^🎯 ❌ MISSED: .*\nPenalties: .*\nKick 1\n🏆 Copa del Rey$/);
  assert.ok(!kicks1[0].text.includes('sudden death'));
  assert.match(F.penKick(m, { t: 'home', name: 'Player', n: 5, ok: true }, [5, 4]), /\nKick 5\n/);
  assert.match(F.penKick(m, { t: 'home', name: 'Player', n: 6, ok: false }, [5, 5]), /❌ MISSED: [\s\S]*\nKick 6 \(sudden death\)\n/);
  const ft = k2.find((o) => o.kind === 'fulltime');
  assert.ok(ft && ft.text.includes('won 3–1 on penalties'));
  const big = k2.find((o) => o.kind === 'big' && o.text.includes('Shootout drama'));
  assert.ok(big);
  // No period-5 penalty-saved key moments duplicated
  assert.ok(!k1.concat(k2).some((o) => o.kind === 'moments' && o.text.includes('Penalty saved')));
});

await test('cup upset big moment: lower-division beats top-flight only', async () => {
  const m = baseMatch({ league: 'eng.fa', home_score: 0, away_score: 1, status: 'live', state: fresh({ top: [true, false], ht: [0, 0] }) });
  const now = 1_800_006_000;
  applyBoard(m, baseEv({ state: 'post', name: 'STATUS_FULL_TIME', homeScore: 0, awayScore: 1, clock: 5400 }), now);
  const { ops } = applySummary(m, { events: [], plays: [], rosters: {}, stats: {}, shootout: [] }, now + 10);
  assert.ok(ops.some((o) => o.kind === 'big' && o.text.includes('Cup upset! Leeds knock out Arsenal')));
  // Top-flight wins: NO upset
  const m2 = baseMatch({ league: 'eng.fa', home_score: 2, away_score: 0, status: 'live', state: fresh({ top: [true, false], ht: [1, 0] }) });
  applyBoard(m2, baseEv({ state: 'post', name: 'STATUS_FULL_TIME', homeScore: 2, awayScore: 0, clock: 5400 }), now);
  const { ops: ops2 } = applySummary(m2, { events: [], plays: [], rosters: {}, stats: {}, shootout: [] }, now + 10);
  assert.ok(!ops2.some((o) => o.kind === 'big' && o.text.includes('Cup upset')));
});

await test('UEFA 36-team pinned table with zones and expandable full table', async () => {
  if (!hasUp) return console.log('  (skipped: no samples_upgrade)');
  const raw = JSON.parse(fs.readFileSync(path.join(UP, 'uefa_night', 'uefa.champions_standings.json'), 'utf8'));
  const rows = parseTable(raw, 'uefa.champions');
  assert.equal(rows.length, 36);
  assert.equal(new Set(rows.map((r) => r.code)).size, 36);
  assert.ok(rows.every((r) => /^[A-Z][A-Z0-9]{2}$/.test(r.code)));
  const html = pinnedTable('uefa.champions', rows, 'Fri 18 Dec, 12:00');
  assert.match(html, /Champions League table/);
  assert.match(html, /🟢 1–8: Round of 16/);
  assert.match(html, /🟡 9–24: Playoffs/);
  assert.match(html, /🔴 25–36: Eliminated/);
  assert.match(html, /Full table \(36 teams\)/);
  assert.ok(html.length < 32768);
});

await test('international friendly A-team filter', async () => {
  for (const ok of ['Brazil', 'England', 'Saudi Arabia', 'Qatar', 'United States', 'South Korea', 'Ivory Coast']) {
    assert.equal(isNationalATeam(ok), true, ok);
  }
  for (const bad of ['Brazil U20', 'England U-21', 'USA WNT', 'Spain Women', 'France B', 'Germany Under-19', 'Mexico Olympic', 'England XI']) {
    assert.equal(isNationalATeam(bad), false, bad);
  }
});

await test('Phase 6: /results default vs ?all=1, competition field, /status bot load, healthReport newcode digest', async () => {
  const now = 1_800_000_000;
  const tg = fakeTelegram(() => now);
  globalThis.fetch = async (u, i) => new Response(JSON.stringify(tg.handle(u, JSON.parse(i.body))));
  const env = { DB: fakeD1(), DRY_RUN: 'false', TG_GROUP_ID: 'GROUP', TG_OWNER_CHAT_ID: 'OWNER', TG_TOKEN_GENERAL: 'G', RESULTS_TOKEN: 'tok' };
  env.DB.raw.prepare("INSERT INTO results VALUES ('1','eng.1','2026-12-18T15:00:00.000Z','Arsenal','Chelsea',2,1,1,0,NULL,'[]',0)").run();
  env.DB.raw.prepare("INSERT INTO results VALUES ('2','eng.fa','2026-12-18T15:00:00.000Z','Arsenal','Leeds',3,0,1,0,NULL,'[]',0)").run();
  env.DB.raw.prepare("INSERT INTO results VALUES ('3','uefa.champions','2026-12-18T20:00:00.000Z','Real Madrid','PSG',1,1,0,0,NULL,'[]',0)").run();
  const ask = (q) => resultsFeed(new Request('https://x.dev/results' + q, { headers: { 'x-results-token': 'tok' } }), env).then((r) => r.json());
  const def = await ask('?since=2026-12-01');
  assert.equal(def.count, 1);
  assert.equal(def.results[0].league, 'eng.1');
  assert.equal(def.results[0].competition, 'Premier League');
  const all = await ask('?since=2026-12-01&all=1');
  assert.equal(all.count, 3);
  assert.deepEqual(all.results.map((r) => r.competition), ['Premier League', 'FA Cup', 'Champions League']);

  env.DB.raw.prepare("INSERT INTO matches (event_id, league, home, away, kickoff_utc, status, bot, updated_at) VALUES ('9','eng.fa','Arsenal','Leeds',?,'pre','eng.1',0)").run(now + 3600);
  env.DB.raw.prepare("INSERT INTO matches (event_id, league, home, away, kickoff_utc, status, bot, updated_at) VALUES ('10','uefa.champions','Real','PSG',?,'pre','ger.1',0)").run(now + 7200);
  const st = await status(env, null, now);
  assert.match(st, /🏆 FA Cup: 1 upcoming/);
  assert.match(st, /Champions League: 1 upcoming/);
  assert.match(st, /Bot load \(matches in 36h\):\n• Premier League: 1\n[\s\S]*• Bundesliga: 1/);

  env.DB.raw.exec(`INSERT INTO settings VALUES ('newcode:999', '{"name":"Wrexham","code":"WRX","league":"eng.fa"}')`);
  await healthReport(env, null, now);
  assert.match(tg.owner.at(-1), /New auto team codes \(1\):\n• Wrexham: WRX \(eng\.fa\)/);
  assert.equal(env.DB.raw.prepare("SELECT count(*) AS c FROM settings WHERE key LIKE 'newcode:%'").get().c, 0);

  // General board & big moments name every competition (including Champions League with trophy).
  const ucl = baseMatch({ league: 'uefa.champions', status: 'live', home_score: 2, away_score: 1, clock: "88'" });
  const bd = F.board([ucl, baseMatch({ league: 'eng.fa', status: 'pre', kickoff_utc: now + 3600 })], {}, now);
  assert.match(bd.text, /<b>🏆 Champions League<\/b>/);
  assert.match(bd.text, /<b>🏆 FA Cup<\/b>/);
  assert.match(F.big(ucl, ucl.state, 'late', { t: 'home', name: 'Saka', d: "88'", s: [2, 1] }), /🏆 Champions League/);
  assert.match(F.big(ucl, { ...ucl.state, pen: [4, 3] }, 'shootout', { t: 'home' }), /🏆 Champions League/);
});
