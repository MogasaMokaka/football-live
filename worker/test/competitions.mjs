// Tests for Phase 2: competitions config, shared bot assignment, topic routing, and list calendars.
import assert from 'node:assert/strict';
import { ALL_COMPS, COMP, fixedBot, isShared, LEAGUE_BOTS, LEAGUES, TABLE_COMPS, tableBotOf, topicGroup } from '../src/competitions.js';
import { assignBot, runLeague, runTable } from '../src/core.js';
import { fetchFixtures } from '../src/espn.js';
import { commit, mapTopic, meter, threads } from '../src/store.js';
import { flush } from '../src/sender.js';
import { fakeD1, fakeTelegram } from './replay.mjs';

const test = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { console.log('FAIL', name, '\n', e.stack.slice(0, 900)); process.exitCode = 1; } };

await test('competitions config: valid slugs, types, bots, topics', async () => {
  assert.equal(LEAGUES.length, 5);
  assert.ok(ALL_COMPS.length >= 23);
  assert.equal(fixedBot('eng.fa'), 'eng.1');
  assert.equal(topicGroup('eng.fa'), 'eng.1');
  assert.equal(isShared('uefa.champions'), true);
  assert.equal(topicGroup('uefa.champions'), 'uefa.champions');
  assert.equal(topicGroup('uefa.europa'), 'uefa.europa');
  assert.equal(topicGroup('uefa.europa.conf'), 'uefa.europa');
  assert.equal(topicGroup('fifa.friendly'), 'international');
  assert.ok(LEAGUE_BOTS.includes(tableBotOf('uefa.champions')));
  assert.ok(TABLE_COMPS.includes('uefa.champions') && TABLE_COMPS.includes('uefa.europa') && TABLE_COMPS.includes('uefa.europa.conf'));
  assert.ok(!TABLE_COMPS.includes('eng.fa'));
});

await test('assignBot: picks least-busy bot and avoids own-league matches', async () => {
  const env = { DB: fakeD1() };
  const ko = 1_800_000_000;
  // eng.1 and esp.1 have their own league playing in the window; ita.1 has 2 shared matches; ger.1 has 1; fra.1 has 0.
  const ins = env.DB.raw.prepare("INSERT INTO matches (event_id, league, home, away, kickoff_utc, status, bot, updated_at) VALUES (?,?,?,?,?,?,?,0)");
  ins.run('1', 'eng.1', 'A', 'B', ko, 'pre', 'eng.1');
  ins.run('2', 'esp.1', 'A', 'B', ko + 1800, 'pre', 'esp.1');
  ins.run('3', 'uefa.champions', 'A', 'B', ko, 'pre', 'ita.1');
  ins.run('4', 'uefa.champions', 'A', 'B', ko - 1800, 'pre', 'ita.1');
  ins.run('5', 'uefa.champions', 'A', 'B', ko, 'pre', 'ger.1');
  assert.equal(await assignBot(env, ko), 'fra.1');
  // Even if fra.1 has 10 shared matches, it beats eng.1/esp.1 whose own league is playing.
  for (let i = 0; i < 10; i++) ins.run(`s${i}`, 'uefa.champions', 'A', 'B', ko, 'pre', 'fra.1');
  assert.equal(await assignBot(env, ko), 'ger.1');
});

await test('shared 18-match UEFA batch spreads evenly and bot never changes', async () => {
  const ko = 1_800_000_000, now = ko - 10 * 3600;
  const events = Array.from({ length: 18 }, (_, i) => ({
    id: String(9000 + i), date: new Date(ko * 1000).toISOString(),
    status: { clock: 0, displayClock: '', type: { name: 'STATUS_SCHEDULED', state: 'pre' } },
    competitions: [{ competitors: [
      { homeAway: 'home', score: '0', team: { id: String(i * 2 + 1), displayName: `Home ${i}`, shortDisplayName: `H${i}`, abbreviation: `H${i}` } },
      { homeAway: 'away', score: '0', team: { id: String(i * 2 + 2), displayName: `Away ${i}`, shortDisplayName: `A${i}`, abbreviation: `A${i}` } },
    ] }],
  }));
  globalThis.fetch = async () => new Response(JSON.stringify({ events, leagues: [{}] }));
  const env = { DB: fakeD1(), DRY_RUN: 'true' };
  await runLeague(env, 'uefa.champions', now, { kick: async () => {} });
  const rows = env.DB.raw.prepare('SELECT event_id, bot FROM matches ORDER BY event_id').all();
  assert.equal(rows.length, 18);
  const counts = {};
  for (const r of rows) counts[r.bot] = (counts[r.bot] || 0) + 1;
  assert.deepEqual(Object.values(counts).sort((a, b) => a - b), [3, 3, 4, 4, 4]);
  const firstBot = new Map(rows.map((r) => [r.event_id, r.bot]));
  // Refresh again after shifting kickoffs slightly: bots must NEVER change.
  events[0].date = new Date((ko + 300) * 1000).toISOString();
  await runLeague(env, 'uefa.champions', now + 7 * 3600, { kick: async () => {} });
  const rows2 = env.DB.raw.prepare('SELECT event_id, bot FROM matches ORDER BY event_id').all();
  for (const r of rows2) assert.equal(r.bot, firstBot.get(r.event_id));
});

await test('topic routing & Sender: shared UEFA bot posts to UCL topic with own token', async () => {
  assert.equal(mapTopic('eng.fa', 'eng.1', 'main'), 'main');
  assert.equal(mapTopic('uefa.champions', 'ger.1', 'main'), 'uefa.champions:main');
  assert.equal(mapTopic('uefa.europa.conf', 'ita.1', 'live'), 'uefa.europa:live');
  assert.equal(mapTopic('fifa.friendly', 'fra.1', 'main'), 'international:main');

  const now = 1_800_000_000;
  const tg = fakeTelegram(() => now);
  globalThis.fetch = async (u, i) => new Response(JSON.stringify(tg.handle(u, JSON.parse(i.body))));
  const db = fakeD1();
  const env = meter({
    DB: db, DRY_RUN: 'false', TG_GROUP_ID: 'GROUP', TG_OWNER_CHAT_ID: 'OWNER',
    TG_TOKEN_GENERAL: 'GEN', TG_TOKEN_BUNDESLIGA: 'BUN',
  });
  db.raw.exec("INSERT OR REPLACE INTO settings VALUES ('topic:uefa.champions:main','50'),('topic:uefa.champions:live','51')");
  db.raw.prepare("INSERT INTO matches (event_id, league, home, away, kickoff_utc, status, bot, updated_at) VALUES ('77','uefa.champions','A','B',?,'live','ger.1',0)").run(now);
  const m = { event_id: '77', league: 'uefa.champions', bot: 'ger.1', status: 'live', kickoff_utc: now, home_score: 1, away_score: 0, clock: "10'", state: {} };
  await commit(env, m, '', [{ kind: 'goal', action: 'post', key: '77:goal:1', text: 'GOAL!', topic: 'main' }], now);
  assert.ok(env.usage.bots.includes('ger.1'));
  const th = await threads(env, 'ger.1');
  assert.equal(th['uefa.champions:main'], 50);
  await flush(env, 'ger.1', { now: () => now, sleep: async () => {} });
  const calls = tg.calls.filter((c) => c.method === 'sendMessage');
  assert.equal(calls.length, 2);
  assert.ok(calls.every((c) => c.bot === 'BUN'));
  assert.deepEqual(calls.map((c) => c.message_thread_id).sort((a, b) => a - b), [50, 51]);
});

await test('list-type ESPN calendar: break mode outside rounds, active inside', async () => {
  const cal = [{ entries: [{ startDate: '2027-01-03T08:00Z', endDate: '2027-01-15T07:59Z' }, { startDate: '2027-02-08T08:00Z', endDate: '2027-03-02T07:59Z' }] }];
  globalThis.fetch = async () => new Response(JSON.stringify({ events: [], leagues: [{ calendar: cal }] }));
  assert.equal((await fetchFixtures('eng.fa', '20261220')).next, '20270103');
  assert.equal((await fetchFixtures('eng.fa', '20270105')).next, undefined);
  assert.equal((await fetchFixtures('eng.fa', '20270120')).next, '20270208');
  assert.equal((await fetchFixtures('eng.fa', '20270401')).next, null);
});
