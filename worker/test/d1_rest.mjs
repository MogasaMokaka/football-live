// Tests for actions/d1.mjs and the D1 REST API migrations in actions/daily.mjs, actions/fixtures.mjs, actions/heartbeat.mjs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fakeD1 } from './replay.mjs';
import { chunk, createD1, inPlaceholders, maskSecret } from '../../actions/d1.mjs';
import { refreshWeekFixtures } from '../../actions/fixtures.mjs';
import { runHeartbeatCheck } from '../../actions/heartbeat.mjs';

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`ok   ${name}`);
}

// Wrap fakeD1 (node:sqlite) behind a Cloudflare D1 REST API fetch mock.
function makeD1Fetch(rawDb, calls = []) {
  return async (url, opts) => {
    const body = JSON.parse(opts.body);
    calls.push({ url, auth: opts.headers.Authorization, sql: body.sql, params: body.params });
    const stmt = rawDb.prepare(body.sql);
    const isSelect = /^\s*(SELECT|WITH|PRAGMA)\b/i.test(body.sql) || /\bRETURNING\b/i.test(body.sql);
    const results = isSelect ? stmt.all(...(body.params || [])) : [];
    const info = isSelect ? { changes: 0 } : stmt.run(...(body.params || []));
    return new Response(JSON.stringify({ success: true, result: [{ success: true, results, meta: { changes: info.changes } }] }), { status: 200 });
  };
}

await test('maskSecret hides token, Bearer headers, and long hex strings', () => {
  const secret = 'cf_secret_token_value_12345';
  assert.equal(maskSecret(`err ${secret}`, secret), 'err cf_sec***');
  assert.equal(maskSecret('Bearer abc.def.ghi', ''), 'Bearer ***');
  assert.equal(maskSecret('acct 38cb1860145b4c8ab4416f5bd7e42b89', ''), 'acct ***');
});

await test('inPlaceholders rejects empty arrays and chunk splits safely', () => {
  assert.throws(() => inPlaceholders([]), /empty array/);
  assert.equal(inPlaceholders(['a', 'b', 'c']), '?,?,?');
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
});

await test('createD1 sends bound params, retries 429/502, fails fast on 400, masks errors', async () => {
  const env = { CLOUDFLARE_ACCOUNT_ID: 'acct123', CLOUDFLARE_API_TOKEN: 'secret_tok_999999', D1_DATABASE_ID: 'db123' };
  const sleeps = [];
  let n = 0;
  const db = createD1(env, {
    sleepImpl: async (ms) => { sleeps.push(ms); },
    fetchImpl: async (url, opts) => {
      n++;
      assert.ok(url.endsWith('/accounts/acct123/d1/database/db123/query'));
      assert.equal(opts.headers.Authorization, 'Bearer secret_tok_999999');
      if (n === 1) return new Response('rate limit', { status: 429, headers: { 'retry-after': '2' } });
      if (n === 2) return new Response('bad gw', { status: 502 });
      const body = JSON.parse(opts.body);
      assert.deepEqual(body.params, ["O'Neill", 42]);
      return new Response(JSON.stringify({ success: true, result: [{ success: true, results: [{ ok: 1 }], meta: {} }] }), { status: 200 });
    },
  });
  const rows = await db.all('SELECT ? AS name, ? AS num', ["O'Neill", 42]);
  assert.deepEqual(rows, [{ ok: 1 }]);
  assert.deepEqual(sleeps, [2000, 2000]);

  const badDb = createD1(env, {
    sleepImpl: async () => { throw new Error('should not retry 400'); },
    fetchImpl: async () => new Response(JSON.stringify({ success: false, errors: [{ message: 'bad sql with secret_tok_999999' }] }), { status: 400 }),
  });
  await assert.rejects(() => badDb.query('SELECT *'), (err) => {
    assert.ok(err.message.includes('D1 query failed'));
    assert.ok(!err.message.includes('secret_tok_999999'));
    assert.ok(err.message.includes('secret***'));
    return true;
  });

  const missing = createD1({});
  await assert.rejects(() => missing.query('SELECT 1'), /CLOUDFLARE_ACCOUNT_ID/);
});

await test('runHeartbeatCheck works through D1 REST API client', async () => {
  const sqlite = fakeD1();
  const db = createD1(
    { CLOUDFLARE_ACCOUNT_ID: 'a', CLOUDFLARE_API_TOKEN: 'tok12345' },
    { fetchImpl: makeD1Fetch(sqlite.raw) },
  );
  const now = 1_800_000_000;
  sqlite.raw.exec(`INSERT INTO settings (key, value) VALUES ('heartbeat', '${now - 60}')`);
  assert.deepEqual(await runHeartbeatCheck(db, now), { ok: true, issues: [] });

  sqlite.raw.exec(`UPDATE settings SET value = '${now - 1500}' WHERE key = 'heartbeat'`);
  sqlite.raw.exec(`INSERT INTO undelivered_alerts (at, kind, text) VALUES (${now}, 'test', 'msg')`);
  const bad = await runHeartbeatCheck(db, now);
  assert.equal(bad.ok, false);
  assert.equal(bad.issues.length, 2);
});

await test('refreshWeekFixtures writes bound params safely and skips when fresh', async () => {
  const sqlite = fakeD1();
  const calls = [];
  const db = createD1(
    { CLOUDFLARE_ACCOUNT_ID: 'a', CLOUDFLARE_API_TOKEN: 'tok12345' },
    { fetchImpl: makeD1Fetch(sqlite.raw, calls) },
  );
  const now = 1_800_000_000;
  sqlite.raw.exec("INSERT INTO matches (event_id, league, home, away, home_id, home_short, kickoff_utc, status, updated_at) VALUES ('1', 'eng.1', 'Newell''s', 'B', '99', 'Newell''s OB', 1800003600, 'pre', 1800000000)");
  const fakeFetch = async () => new Response(JSON.stringify({
    sports: [{
      leagues: [{
        events: [{
          id: 'e1',
          date: new Date((now + 7200) * 1000).toISOString(),
          fullStatus: { type: { state: 'pre', name: 'STATUS_SCHEDULED' } },
          competitors: [
            { homeAway: 'home', id: '99', displayName: "Newell's Old Boys" },
            { homeAway: 'away', id: '100', displayName: "Queen's Park" },
          ],
        }],
      }],
    }],
  }), { status: 200 });

  const res = await refreshWeekFixtures(db, { now, fetchImpl: fakeFetch });
  assert.equal(res.skipped, false);
  assert.equal(res.failed, 0);
  const stored = sqlite.raw.prepare("SELECT value FROM cmd_cache WHERE key = 'week:eng.1'").get();
  assert.ok(stored);
  const parsed = JSON.parse(stored.value);
  assert.equal(parsed[0][2], "Newell's OB");
  assert.equal(parsed[0][3], "Queen's Park");

  // Running again inside 1 hour should skip ESPN completely.
  const skipped = await refreshWeekFixtures(db, { now: now + 60, fetchImpl: async () => { throw new Error('should not fetch'); } });
  assert.equal(skipped.skipped, true);
});

await test('actions/*.mjs contain no wrangler or spawnSync calls', () => {
  const dir = path.join(import.meta.dirname, '..', '..', 'actions');
  for (const name of ['daily.mjs', 'fixtures.mjs', 'heartbeat.mjs']) {
    const src = fs.readFileSync(path.join(dir, name), 'utf8');
    assert.ok(!/\bwrangler\b/i.test(src), `${name} still references wrangler`);
    assert.ok(!/\bspawnSync\b/.test(src), `${name} still references spawnSync`);
  }
});

console.log(`d1_rest tests: ${passed} passed`);
