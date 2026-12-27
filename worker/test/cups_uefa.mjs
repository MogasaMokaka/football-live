// Tests for Phases 3, 4, and 5: domestic cups (labels, ET, penalties, aggregate, replays, upsets), UEFA 36-team table, internationals.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { resultsFeed, status } from '../src/control.js';
import { applyBoard, applySummary, fresh, pickSummaries, reserve } from '../src/engine.js';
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
  assert.match(ko, /^🟢 KICK-OFF: Arsenal vs Leeds\n(🏟️ .*\n)?🏆 FA Cup$/);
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

await test('Phase 1: straight-to-penalties cup has no ET, no AET, no After 90 minutes', async () => {
  const m = baseMatch({ league: 'eng.league_cup' }), now = 1_800_000_000;
  applyBoard(m, baseEv({ name: 'STATUS_FIRST_HALF', state: 'in', period: 1 }), now);
  applyBoard(m, baseEv({ name: 'STATUS_SECOND_HALF', state: 'in', period: 2, clock: 5400, display: "90'", homeScore: 1, awayScore: 1 }), now + 6000);
  const opsEnd = applyBoard(m, baseEv({ name: 'STATUS_END_OF_REGULATION', state: 'in', period: 2, clock: 5400, display: '90\'', homeScore: 1, awayScore: 1 }), now + 6100);
  assert.ok(!opsEnd.some((o) => o.kind === 'et_start' || o.kind === 'et_ht'));
  assert.ok(!m.state.et);
  const opsPen = applyBoard(m, baseEv({ name: 'STATUS_SHOOTOUT', state: 'in', period: 5, clock: 5400, display: 'PEN', homeScore: 1, awayScore: 1 }), now + 6300);
  assert.ok(opsPen.some((o) => o.kind === 'pen_start'));
  assert.ok(!opsPen.some((o) => o.kind === 'et_start' || o.kind === 'et_ht'));
  assert.ok(!m.state.et, 'period 5 must not set S.et');
  applyBoard(m, baseEv({ name: 'STATUS_FINAL_PEN', state: 'post', period: 5, clock: 5400, display: 'FT-Pens', homeScore: 1, awayScore: 1, pen: [4, 3] }), now + 6800);
  assert.ok(!m.state.et && !m.state.aet);
  const { ops: ftOps } = applySummary(m, { events: [], plays: [], rosters: {}, stats: { home: { possessionPct: 50 }, away: { possessionPct: 50 } }, shootout: [], pen: [4, 3], statusName: 'STATUS_FINAL_PEN' }, now + 6810);
  const ft = ftOps.find((o) => o.kind === 'fulltime');
  assert.ok(ft, 'full-time posted');
  assert.ok(!ft.text.includes('(AET)'), 'no AET on straight-to-pens');
  assert.ok(!ft.text.includes('After 90 minutes'), 'no After 90 minutes on straight-to-pens');
  assert.match(ft.text, /Arsenal<\/b> won 4–3 on penalties/);
  assert.ok(ftOps.some((o) => o.kind === 'big' && /Shootout drama! Arsenal win 4–3 on penalties/.test(o.text)));
});

await test('Phase 1: ET + penalties tie keeps ET info and missed ET does not record 120-min score as ft90', async () => {
  // ET + pens watched normally
  const m = baseMatch({ league: 'eng.fa' }), now = 1_800_000_000;
  applyBoard(m, baseEv({ name: 'STATUS_FIRST_HALF', state: 'in', period: 1 }), now);
  applyBoard(m, baseEv({ name: 'STATUS_FIRST_HALF_EXTRA_TIME', state: 'in', period: 3, clock: 5400, display: "90'", homeScore: 1, awayScore: 1 }), now + 6500);
  assert.deepEqual(m.state.ft90, [1, 1]);
  applyBoard(m, baseEv({ name: 'STATUS_HALFTIME_ET', state: 'in', period: 3, clock: 6300, display: 'ET HT', homeScore: 2, awayScore: 2 }), now + 7500);
  applyBoard(m, baseEv({ name: 'STATUS_SHOOTOUT', state: 'in', period: 5, clock: 7200, display: 'PEN', homeScore: 2, awayScore: 2 }), now + 8500);
  applyBoard(m, baseEv({ name: 'STATUS_FINAL_PEN', state: 'post', period: 5, clock: 7200, display: 'FT-Pens', homeScore: 2, awayScore: 2, pen: [5, 4] }), now + 9000);
  const { ops } = applySummary(m, { events: [], plays: [], rosters: {}, stats: { home: { possessionPct: 50 }, away: { possessionPct: 50 } }, shootout: [], pen: [5, 4], statusName: 'STATUS_FINAL_PEN' }, now + 9010);
  const ft = ops.find((o) => o.kind === 'fulltime');
  assert.ok(ft && !ft.text.includes('(AET)') && ft.text.includes('won 5–4 on penalties') && ft.text.includes('After 90 minutes: 1–1'));

  // Missed ET (first seen in period 4 with 2-1 score): must NOT record [2, 1] as ft90
  const m2 = baseMatch({ league: 'eng.fa', status: 'live', home_score: 1, away_score: 1 });
  applyBoard(m2, baseEv({ name: 'STATUS_SECOND_HALF_EXTRA_TIME', state: 'in', period: 4, clock: 6900, display: "115'", homeScore: 2, awayScore: 1 }), now + 8200);
  assert.equal(m2.state.et, 1);
  assert.equal(m2.state.ft90, undefined, 'must not record 120-min score as ft90 when ET was missed');
  applyBoard(m2, baseEv({ name: 'STATUS_FINAL_AET', state: 'post', period: 4, clock: 7200, display: 'AET', homeScore: 2, awayScore: 1 }), now + 8800);
  assert.equal(m2.state.ft90, undefined);
  const { ops: ops2 } = applySummary(m2, { events: [], plays: [], rosters: {}, stats: {}, shootout: [], ft90: [1, 1], statusName: 'STATUS_FINAL_AET' }, now + 8810);
  assert.match(ops2.find((o) => o.kind === 'fulltime').text, /After 90 minutes: 1–1/);
});

await test('Phase 1: finished STATUS_FINAL_PEN match polled for 1 hour stays cool, no extra summaries, no late pen_start', async () => {
  // First seen directly as STATUS_FINAL_PEN (shootout missed), with 1-1 goals already known
  const now = 1_800_000_000;
  const details = [
    { goal: true, red: false, t: 'home', id: 'p1', name: 'Saka', v: 1200, d: "20'", og: 0, pen: 0 },
    { goal: true, red: false, t: 'away', id: 'p2', name: 'Summerville', v: 3600, d: "60'", og: 0, pen: 0 },
  ];
  const events = [
    { goal: true, type: 'Goal', t: 'home', v: 1200, d: "20'", people: [{ id: 'p1', name: 'Saka' }, { id: 'a1', name: 'Odegaard' }], text: '' },
    { goal: true, type: 'Goal', t: 'away', v: 3600, d: "60'", people: [{ id: 'p2', name: 'Summerville' }, { id: 'a2', name: 'Piroe' }], text: '' },
  ];
  const m = baseMatch({
    league: 'eng.league_cup', kickoff_utc: now - 7500, status: 'live', home_score: 1, away_score: 1,
    state: fresh({ n: 2, goals: [{ n: 1, t: 'home', id: 'p1', name: 'Saka', v: 1200, d: "20'", og: 0, pen: 0, s: [1, 0], k: now - 5000, as: 'Odegaard' }, { n: 2, t: 'away', id: 'p2', name: 'Summerville', v: 3600, d: "60'", og: 0, pen: 0, s: [1, 1], k: now - 2000, as: 'Piroe' }] }),
  });
  const ops0 = applyBoard(m, baseEv({ name: 'STATUS_FINAL_PEN', state: 'post', period: 5, clock: 5400, display: 'FT-Pens', homeScore: 1, awayScore: 1, pen: [4, 3], details }), now);
  assert.ok(!ops0.some((o) => o.kind === 'pen_start'), 'never post PENALTY SHOOTOUT after FT');
  assert.equal(m.status, 'ft');
  let summaries = 0, latePosts = [];
  for (let s = 30; s <= 3600; s += 30) {
    const t = now + s;
    if (m.status === 'done') continue;
    const bOps = applyBoard(m, baseEv({ name: 'STATUS_FINAL_PEN', state: 'post', period: 5, clock: 5400, display: 'FT-Pens', homeScore: 1, awayScore: 1, pen: [4, 3], details }), t);
    latePosts.push(...bOps.filter((o) => o.action === 'post'));
    if (pickSummaries([m], t).length) {
      summaries++;
      reserve(m, t);
      const { ops } = applySummary(m, { events, plays: [], rosters: {}, stats: { home: { possessionPct: 55 }, away: { possessionPct: 45 } }, shootout: [], pen: [4, 3], statusName: 'STATUS_FINAL_PEN' }, t);
      latePosts.push(...ops.filter((o) => o.action === 'post' && o.kind !== 'fulltime' && o.kind !== 'big'));
    }
  }
  assert.equal(m.status, 'done', 'match transitions to done');
  assert.equal(summaries, 2, `only FT summary + 12-min final check (got ${summaries})`);
  assert.deepEqual(latePosts, [], 'no late pen_start or stray posts over 1 hour');
});

await test('Phase 1: lagging shootout kick list never produces "won 3–3 on penalties"', async () => {
  const now = 1_800_000_000;
  const kicks6 = [
    { id: '1', t: 'home', name: 'A1', n: 1, ok: true }, { id: '2', t: 'away', name: 'B1', n: 1, ok: true },
    { id: '3', t: 'home', name: 'A2', n: 2, ok: true }, { id: '4', t: 'away', name: 'B2', n: 2, ok: true },
    { id: '5', t: 'home', name: 'A3', n: 3, ok: true }, { id: '6', t: 'away', name: 'B3', n: 3, ok: true },
  ];
  // Authoritative pen is [4, 3] on board & summary while shootout list lags at 3-3
  const m = baseMatch({ league: 'eng.fa', kickoff_utc: now - 9000, status: 'live', home_score: 1, away_score: 1, state: fresh({ penStart: 1 }) });
  applyBoard(m, baseEv({ name: 'STATUS_FINAL_PEN', state: 'post', period: 5, homeScore: 1, awayScore: 1, pen: [4, 3] }), now);
  const { ops } = applySummary(m, { events: [], plays: [], rosters: {}, stats: {}, shootout: kicks6, pen: [4, 3], statusName: 'STATUS_FINAL_PEN' }, now + 10);
  assert.deepEqual(m.state.pen, [4, 3]);
  const ft = ops.find((o) => o.kind === 'fulltime');
  assert.match(ft.text, /won 4–3 on penalties/);
  assert.ok(!ft.text.includes('3–3'));
  assert.match(ops.find((o) => o.kind === 'big').text, /win 4–3 on penalties/);

  // Even if authoritative s.pen is null on summary, existing board S.pen [4, 3] must not be overwritten by lagging [3, 3]
  const m2 = baseMatch({ league: 'eng.fa', kickoff_utc: now - 9000, status: 'live', home_score: 1, away_score: 1, state: fresh({ penStart: 1 }) });
  applyBoard(m2, baseEv({ name: 'STATUS_FINAL_PEN', state: 'post', period: 5, homeScore: 1, awayScore: 1, pen: [4, 3] }), now);
  const { ops: ops2 } = applySummary(m2, { events: [], plays: [], rosters: {}, stats: {}, shootout: kicks6, pen: null, statusName: 'STATUS_FINAL_PEN' }, now + 10);
  assert.deepEqual(m2.state.pen, [4, 3]);
  assert.match(ops2.find((o) => o.kind === 'fulltime').text, /won 4–3 on penalties/);

  // If neither board nor summary has non-tied pen yet (only tied 3-3 kicks), never print "won 3–3 on penalties", then edit once 4-3 arrives
  const m3 = baseMatch({ league: 'eng.fa', kickoff_utc: now - 9000, status: 'live', home_score: 1, away_score: 1, state: fresh({ penStart: 1 }) });
  applyBoard(m3, baseEv({ name: 'STATUS_FINAL_PEN', state: 'post', period: 5, homeScore: 1, awayScore: 1, pen: null }), now);
  const { ops: ops3a } = applySummary(m3, { events: [], plays: [], rosters: {}, stats: {}, shootout: kicks6, pen: null, statusName: 'STATUS_FINAL_PEN' }, now + 10);
  assert.ok(!ops3a.find((o) => o.kind === 'fulltime').text.includes('on penalties'));
  assert.ok(!ops3a.some((o) => o.kind === 'big'));
  const { ops: ops3b } = applySummary(m3, { events: [], plays: [], rosters: {}, stats: {}, shootout: [...kicks6, { id: '7', t: 'home', name: 'A4', n: 4, ok: true }], pen: [4, 3], statusName: 'STATUS_FINAL_PEN' }, now + 40);
  assert.match(ops3b.find((o) => o.kind === 'fulltime_edit').text, /won 4–3 on penalties/);
  assert.match(ops3b.find((o) => o.kind === 'big').text, /win 4–3 on penalties/);
});

await test('Phase 1: two-legged cup tie upsets (no knockout after leg 1; leg 2 uses aggregate and penalties)', async () => {
  const now = 1_800_006_000;
  // Leg 1: lower-tier Leeds (away, top=false) beats Arsenal (home, top=true) 0-2 -> NO knockout claim
  const leg1 = baseMatch({ league: 'eng.league_cup', status: 'live', home_score: 0, away_score: 2, state: fresh({ top: [true, false], ht: [0, 1] }) });
  applyBoard(leg1, baseEv({ state: 'post', name: 'STATUS_FULL_TIME', homeScore: 0, awayScore: 2, leg: 1 }), now);
  const { ops: o1 } = applySummary(leg1, { events: [], plays: [], rosters: {}, stats: {}, shootout: [] }, now + 10);
  assert.ok(!o1.some((o) => o.kind === 'big' && /Cup upset|knock out/.test(o.text)), 'no knockout claim after leg 1');

  // Leg 2: lower-tier Leeds (home, top=false) wins 1-0 on the night, but loses 1-3 on aggregate -> NO upset
  const leg2LoseAgg = baseMatch({ league: 'eng.league_cup', status: 'live', home_score: 1, away_score: 0, state: fresh({ top: [false, true], ht: [0, 0] }), home: 'Leeds United', home_short: 'Leeds', away: 'Arsenal', away_short: 'Arsenal' });
  applyBoard(leg2LoseAgg, baseEv({ state: 'post', name: 'STATUS_FULL_TIME', homeShort: 'Leeds', awayShort: 'Arsenal', homeScore: 1, awayScore: 0, leg: 2, agg: [1, 3] }), now);
  const { ops: o2 } = applySummary(leg2LoseAgg, { events: [], plays: [], rosters: {}, stats: {}, shootout: [] }, now + 10);
  assert.ok(!o2.some((o) => o.kind === 'big' && /Cup upset/.test(o.text)), 'no upset when losing on aggregate');

  // Leg 2: lower-tier Leeds (home, top=false) loses 0-1 on the night, but wins 2-1 on aggregate -> UPSET!
  const leg2WinAgg = baseMatch({ league: 'eng.league_cup', status: 'live', home_score: 0, away_score: 1, state: fresh({ top: [false, true], ht: [0, 0] }), home: 'Leeds United', home_short: 'Leeds', away: 'Arsenal', away_short: 'Arsenal' });
  applyBoard(leg2WinAgg, baseEv({ state: 'post', name: 'STATUS_FULL_TIME', homeShort: 'Leeds', awayShort: 'Arsenal', homeScore: 0, awayScore: 1, leg: 2, agg: [2, 1] }), now);
  const { ops: o3 } = applySummary(leg2WinAgg, { events: [], plays: [], rosters: {}, stats: {}, shootout: [] }, now + 10);
  const u3 = o3.find((o) => o.kind === 'big' && /Cup upset/.test(o.text));
  assert.ok(u3 && u3.text.includes('Leeds knock out Arsenal') && u3.text.includes('(agg 2–1)'));

  // Leg 2: aggregate tied 2-2, lower-tier Leeds wins 4-3 on penalties -> UPSET!
  const leg2Pen = baseMatch({ league: 'eng.league_cup', status: 'live', home_score: 0, away_score: 1, state: fresh({ top: [false, true], ht: [0, 0], penStart: 1 }), home: 'Leeds United', home_short: 'Leeds', away: 'Arsenal', away_short: 'Arsenal' });
  applyBoard(leg2Pen, baseEv({ state: 'post', name: 'STATUS_FINAL_PEN', period: 5, homeShort: 'Leeds', awayShort: 'Arsenal', homeScore: 0, awayScore: 1, leg: 2, agg: [2, 2], pen: [4, 3] }), now);
  const { ops: o4 } = applySummary(leg2Pen, { events: [], plays: [], rosters: {}, stats: {}, shootout: [], pen: [4, 3] }, now + 10);
  const u4 = o4.find((o) => o.kind === 'big' && /Cup upset/.test(o.text));
  assert.ok(u4 && u4.text.includes('Leeds knock out Arsenal') && u4.text.includes('(4–3 on pens)'));
});

