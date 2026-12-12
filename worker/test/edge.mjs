// Awkward situations, run through the real code with ESPN faked. Usage: node test/edge.mjs
import assert from 'node:assert/strict';
import { replay } from './replay.mjs';
const dry = (r, k) => r.log.filter((x) => r.posted.find((p) => p.event_key === x.event_key)?.kind === k);
const scoring = (e) => e.competitions[0].details.filter((d) => d.scoringPlay);
const ID = ['eng.1', '401879213']; // Chelsea 3, first goal 17' Caicedo, assist Neto
const test = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { console.log('FAIL', name, '\n', e.message); process.exitCode = 1; } };
const base = await replay(...ID);
const goals = dry(base, 'goal').length;

await test('score moves before the scorer is listed: one post, name added by edit', async () => {
  const start = {};
  const r = await replay(...ID, { mutate: (e, now) => { const c = e.competitions[0]; c.details = c.details.filter((d) => { if (!d.scoringPlay) return true; const k = d.clock.value; start[k] ??= now; return now - start[k] >= 180; }); } });
  assert.equal(dry(r, 'goal').length, goals);
  assert.ok(dry(r, 'goal_edit').length >= 1);
  assert.equal(r.result.goals.includes('null,"assist":null,"penalty":false'), JSON.parse(base.result.goals).some((g) => !g.scorer));
  assert.deepEqual(JSON.parse(r.result.goals).map((g) => g.scorer), JSON.parse(base.result.goals).map((g) => g.scorer));
});
await test('scorer first reported wrongly: edited, not reposted', async () => {
  let first;
  const r = await replay(...ID, { mutate: (e, now) => { const d = scoring(e)[0]; if (d) { first ??= now; if (now - first < 240) d.athletesInvolved = [{ id: '999', displayName: 'Wrong Player' }]; } } });
  assert.equal(dry(r, 'goal').length, goals);
  assert.match(dry(r, 'goal')[0].text, /Wrong Player/);
  assert.ok(!dry(r, 'goal_edit').filter((x) => x.target.endsWith(':goal:1')).at(-1).text.includes('Wrong'));
  assert.ok(!r.result.goals.includes('Wrong'));
});
await test('score drops for one minute and returns: nothing posted about it', async () => {
  let first;
  const r = await replay(...ID, { mutate: (e, now) => { const c = e.competitions[0], d = scoring(e)[0]; if (d) { first ??= now; if (now - first === 300) { c.details = c.details.filter((x) => x !== d); const t = c.competitors.find((x) => x.team.id === d.team.id); t.score = String(t.score - 1); } } } });
  assert.equal(dry(r, 'goal').length, goals);
  assert.equal(dry(r, 'goal_off').length, 0);
});
await test('board stuck on "scheduled" mid-match: no second kick-off or goals', async () => {
  const r = await replay(...ID, { mutate: (e, now, k) => { if (now > k.ko + 1800 && now < k.ko + 1980) { e.status.type = { name: 'STATUS_SCHEDULED', state: 'pre' }; e.competitions[0].details = []; for (const t of e.competitions[0].competitors) t.score = '0'; } } });
  assert.equal(dry(r, 'goal').length, goals); assert.equal(dry(r, 'kickoff').length, 1);
});
await test('red card taken back: reply and edit', async () => {
  const id = ['esp.1', '401882785'];
  const r = await replay(...id, { mutate: (e, now, k) => { if (now > k.ko + 45 * 60) { const c = e.competitions[0]; c.details = c.details.filter((d) => !d.redCard); } } });
  assert.equal(dry(r, 'red').length, 1); assert.equal(dry(r, 'red_off').length, 1);
  assert.match(dry(r, 'red_edit').at(-1).text, /cancelled/);
});
await test('postponed match: one notice, then silence', async () => {
  const r = await replay(...ID, { mutate: (e, now, k) => { if (now > k.ko - 240) e.status.type = { name: 'STATUS_POSTPONED', state: 'post' }; } });
  assert.equal(dry(r, 'notice').length, 1); assert.equal(dry(r, 'goal').length, 0); assert.equal(dry(r, 'fulltime').length, 0);
});
await test('no key moments long after full time', async () => {
  for (const r of [base, await replay('esp.1', '401882785')]) {
    const end = Date.parse(dry(r, 'fulltime')[0].time);
    assert.ok(dry(r, 'moments').every((x) => Date.parse(x.time) - end <= 120000));
  }
});
await test('live sending with Telegram refusing every 5th message: no duplicates, all posts arrive, edits hit real messages', async () => {
  const r = await replay(...ID, { liveMock: 'flaky' });
  assert.equal(r.log.length, 0);
  const kinds = ['kickoff', 'goal', 'halftime', 'fulltime', 'lineup', 'moments', 'red'];
  for (const k of kinds) assert.equal(r.posted.filter((p) => p.kind === k && p.status === 'sent').length, dry(base, k).length, k);
  assert.ok(r.sentLog.filter((x) => x.method === 'editMessageText').every((x) => x.message_id > 100));
  assert.ok(r.sentLog.filter((x) => x.method !== 'editMessageText').every((x) => [8, 9].includes(x.message_thread_id)));
  const ids = r.posted.filter((p) => p.telegram_message_id && !p.kind.endsWith('_edit')).map((p) => p.telegram_message_id);
  assert.equal(new Set(ids).size, ids.length);
});
