// Tests for Phase 3 & 4 fixes: recovery budget, HT parsing, empty standings, retention pruning, unknown pin drop, DST math, shared idle sleep.
import assert from 'node:assert/strict';
import { fakeD1 } from './replay.mjs';
import { LOW, search } from '../src/recover.js';
import { parseSummary } from '../src/espn.js';
import { parseTable } from '../src/table.js';
import { pruneOldRows } from '../src/ops.js';
import { runLeague } from '../src/core.js';

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`ok   ${name}`);
}

await test('recover.search returns more instead of unclear when budget runs out after finding a gap', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    const body = JSON.parse(opts.body);
    // gap 11 exists (403 = forbidden = found), gap 12 absent (400 not found)
    if (body.message_id === 11) return new Response(JSON.stringify({ ok: false, error_code: 403, description: 'Forbidden' }));
    return new Response(JSON.stringify({ ok: false, error_code: 400, description: 'Bad Request: message to forward not found' }));
  };
  try {
    const env = { DRY_RUN: 'false', TG_TOKEN_EPL: 'tok123', TG_OWNER_CHAT_ID: '1', TG_GROUP_ID: '-1' };
    // low=10, known=[14] -> gaps=[11, 12, 13], ahead=[15, 16, 17]. With budget=4, cannot finish ahead after checking gaps.
    const r = await search(env, 'eng.1', { low: 10, known: [14], absent: [], budget: 4 });
    assert.equal(r.result, 'more');
  } finally {
    globalThis.fetch = origFetch;
  }
});

await test('recover.LOW finds a start number after a break of more than 3 days (26 December 2026)', async () => {
  const db = fakeD1(), t = 1798261223;
  db.raw.exec(`INSERT INTO daily_posts (post_key, bot, message_id, posted_at) VALUES ('A3:ita.1:20261222', 'ita.1', 3861, ${t - 79 * 3600}), ('A1:eng.1:20261226', 'eng.1', NULL, ${t})`);
  const low = async () => (await db.prepare(LOW).bind(t).first()).id;
  assert.equal(await low(), 3861);
  // A newer message still wins; one of the last seconds does not count, its number may come after the lost message.
  db.raw.exec(`INSERT INTO posted_events (event_key, league, kind, status, telegram_message_id, posted_at, sent_at) VALUES ('a', 'eng.1', 'goal', 'sent', 3870, ${t - 600}, ${t - 600}), ('b', 'eng.1', 'goal', 'sent', 3880, ${t - 5}, ${t - 5})`);
  assert.equal(await low(), 3870);
});

await test('espn.parseSummary treats empty string and dash HT scores as null', () => {
  const make = (h, a) => ({
    header: {
      competitions: [{
        status: { type: { name: 'STATUS_FULL_TIME' } },
        competitors: [
          { homeAway: 'home', team: { id: '1', displayName: 'A', shortDisplayName: 'A' }, score: '2', linescores: [{ displayValue: h }] },
          { homeAway: 'away', team: { id: '2', displayName: 'B', shortDisplayName: 'B' }, score: '1', linescores: [{ displayValue: a }] },
        ],
      }],
    },
    boxscore: { teams: [] },
    keyEvents: [],
    commentary: [],
  });
  assert.equal(parseSummary(make('', '1')).ht, null);
  assert.equal(parseSummary(make('-', '1')).ht, null);
  assert.deepEqual(parseSummary(make('1', '0')).ht, [1, 0]);
});

await test('table.parseTable returns [] for empty off-season standings', () => {
  assert.deepEqual(parseTable({}, 'eng.1'), []);
  assert.deepEqual(parseTable({ children: [{ standings: {} }] }, 'eng.1'), []);
});

await test('ops.pruneOldRows deletes stale logs but keeps results, pinned tables, and unknown/queued rows', async () => {
  const env = { DB: fakeD1() };
  const now = 1_800_000_000;
  const old = now - 100 * 86400;
  const oldIso = new Date(old * 1000).toISOString();
  const newIso = new Date((now - 10 * 86400) * 1000).toISOString();
  env.DB.raw.exec(`
    INSERT INTO espn_log (at, league, event_id, source, text) VALUES (${now - 40 * 86400}, 'eng.1', '1', 'fail', 'old'), (${now - 5 * 86400}, 'eng.1', '2', 'fail', 'new');
    INSERT INTO sent_log (time, league, thread, kind, action, event_key, text, message_id) VALUES ('${oldIso}', 'eng.1', 'main', 'goal', 'post', 'k1', 't', 1), ('${newIso}', 'eng.1', 'main', 'goal', 'post', 'k2', 't', 2);
    INSERT INTO posted_events (event_key, event_id, league, kind, telegram_chat_thread, status, posted_at) VALUES
      ('old:sent', '1', 'eng.1', 'goal', 'main', 'sent', ${old}),
      ('table:eng.1', '0', 'eng.1', 'table', 'main', 'sent', ${old}),
      ('old:unknown', '2', 'eng.1', 'goal', 'main', 'unknown', ${old}),
      ('new:sent', '3', 'eng.1', 'goal', 'main', 'sent', ${now - 10 * 86400});
    INSERT INTO results (event_id, league, date, home, away, home_score, away_score, updated_at) VALUES ('1', 'eng.1', '${oldIso}', 'A', 'B', 1, 0, '${oldIso}');
  `);
  await pruneOldRows(env, now);
  assert.equal(env.DB.raw.prepare('SELECT count(*) AS c FROM espn_log').get().c, 1);
  assert.equal(env.DB.raw.prepare('SELECT count(*) AS c FROM sent_log').get().c, 1);
  const keys = env.DB.raw.prepare('SELECT event_key FROM posted_events ORDER BY event_key').all().map((r) => r.event_key);
  assert.deepEqual(keys, ['new:sent', 'old:unknown', 'table:eng.1']);
  assert.equal(env.DB.raw.prepare('SELECT count(*) AS c FROM results').get().c, 1);
});

await test('core.runLeague lets idle shared competition sleep even when unrelated league bot has queued row', async () => {
  const env = { DB: fakeD1() };
  const now = 1_800_000_000;
  env.DB.raw.exec(`
    INSERT INTO matches (event_id, league, home, away, kickoff_utc, status, updated_at) VALUES ('999', 'eng.1', 'A', 'B', ${now - 3600}, 'live', ${now});
    INSERT INTO posted_events (event_key, event_id, league, kind, telegram_chat_thread, status, posted_at) VALUES ('999:goal', '999', 'eng.1', 'goal', 'main', 'queued', ${now});
    INSERT INTO settings (key, value) VALUES ('fixtures:uefa.champions:0', '${now}'), ('fixtures:uefa.champions:1', '${now}');
  `);
  const res = await runLeague(env, 'uefa.champions', now, { kick: async () => {}, summary: async () => {}, report: async () => {} });
  assert.ok(res.wake > now, `expected shared comp to sleep, got wake=${res.wake}`);
});

await test('US DST math: spring-forward preserves Sunday and EDT 07:xx EAT is not late', () => {
  const shiftDay = (ymd, delta) => { const d = new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8) + delta)); return d.toISOString().slice(0, 10).replace(/-/g, ''); };
  const espn = (t) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(t * 1000)).replace(/-/g, '');
  // 2027-03-15 07:15 EAT = 2027-03-15 04:15 UTC = 2027-03-15 00:15 EDT (day after spring-forward)
  const springNext = Date.parse('2027-03-15T04:15:00Z') / 1000;
  const dar = new Date((springNext + 3 * 3600) * 1000);
  const hour = dar.getUTCHours() + dar.getUTCMinutes() / 60;
  const eatDate = dar.toISOString().slice(0, 10).replace(/-/g, '');
  const today = espn(springNext);
  const yesterday = shiftDay(today, -1);
  assert.equal(today, '20270315');
  assert.equal(yesterday, '20270314');
  assert.equal(hour >= 0.5 && eatDate !== today, false);
});

console.log(`maintenance tests: ${passed} passed`);
