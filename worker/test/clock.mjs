// The real Clock with stand-in storage: a sleeping league costs nothing and wakes on time. Usage: node test/clock.mjs
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
registerHooks({ resolve: (s, c, n) => s === 'cloudflare:workers' ? { url: 'data:text/javascript,export class DurableObject{constructor(c,e){this.ctx=c;this.env=e}};export class WorkerEntrypoint{}', shortCircuit: true } : n(s, c) });
const { ALL_COMPS } = await import('../src/competitions.js');
const { Clock } = await import('../src/index.js');
const makeStorage = (init = {}) => {
  const kv = new Map(Object.entries(init));
  return { get: async (k) => structuredClone(kv.get(k)), put: async (k, v) => void kv.set(k, structuredClone(v)), delete: async (k) => void kv.delete(k) };
};
const noopDb = { prepare: () => ({ bind: () => ({ all: async () => ({ results: [{ alerted_count: 1, count: 2 }], meta: {} }) }) }) };
console.error = () => {};

{
  let t = 1_800_000_000_000; Date.now = () => t; const ran = [];
  const wakeAt = t / 1000 + 600;
  // Put non-top-5 competitions asleep so this test isolates the 5-league retry & wake behavior.
  const wake = Object.fromEntries(ALL_COMPS.slice(5).map((l) => [l, 9_999_999_999]));
  const c = new Clock({ storage: makeStorage({ mon: { wake, tables: {} } }) }, { SELF: { league: async (l) => { ran.push([l, (t - 1_800_000_000_000) / 60000]); if (l === 'ita.1' && ran.filter((x) => x[0] === 'ita.1').length <= 3) throw new Error('x'); return { usage: { r: 1, w: 0 }, wake: t / 1000 < wakeAt ? wakeAt : undefined }; } }, DB: noopDb });
  for (let i = 0; i < 13; i++) { await c.tick(); t += 60000; }
  const at = (l) => ran.filter((x) => x[0] === l).map((x) => x[1]);
  assert.deepEqual(at('eng.1'), [0, 10, 11, 12]);
  assert.deepEqual(at('ita.1'), [0, 1, 2, 3, 10, 11, 12]); // a failed run is repeated every minute until it works
  console.log('ok   idle leagues are not run until their wake time');
}

{
  // 20 competitions due at once (3 asleep): cap 12/tick, rotates fairly oldest-waiting first, never skipped.
  let t = 1_800_100_000_000; Date.now = () => t;
  const active20 = ALL_COMPS.slice(0, 20);
  const wake = Object.fromEntries(ALL_COMPS.slice(20).map((l) => [l, 9_999_999_999]));
  const perTick = [];
  const c = new Clock({ storage: makeStorage({ mon: { wake, tables: {} } }) }, { SELF: { league: async (l) => { perTick.at(-1).push(l); return { usage: { r: 0, w: 0 }, state: 'idle' }; } }, DB: noopDb });
  for (let i = 0; i < 5; i++) { perTick.push([]); await c.tick(); t += 60000; }
  assert.equal(perTick[0].length, 12);
  assert.equal(perTick[1].length, 12);
  // Every deferred competition from tick 0 must run on tick 1 (the very next tick).
  const deferred = active20.filter((l) => !perTick[0].includes(l));
  assert.equal(deferred.length, 8);
  assert.ok(deferred.every((l) => perTick[1].includes(l)), 'all deferred competitions run on the next tick');
  // Across 5 ticks (60 slots / 20 comps = 3 each), every single one runs exactly 3 times (max - min <= 0).
  const counts = Object.fromEntries(active20.map((l) => [l, 0]));
  for (const l of perTick.flat()) counts[l]++;
  assert.deepEqual(Object.values(counts), Array(20).fill(3), 'fair round-robin across 20 competitions');
  console.log('ok   20 competitions due at once: 12/tick, deferred run next tick, fair rotation');
}

{
  // 14 competitions live at once + 6 idle due: ALL 14 live competitions run on every tick.
  let t = 1_800_200_000_000; Date.now = () => t;
  const live14 = ALL_COMPS.slice(0, 14);
  const wake = Object.fromEntries(ALL_COMPS.slice(20).map((l) => [l, 9_999_999_999]));
  const on = Object.fromEntries(live14.map((l) => [l, 1]));
  const perTick = [];
  const c = new Clock({ storage: makeStorage({ mon: { wake, on, tables: {} } }) }, { SELF: { league: async (l) => { perTick.at(-1).push(l); return { usage: { r: 0, w: 0 }, state: 'active', live: on[l] ? 1 : 0 }; } }, DB: noopDb });
  for (let i = 0; i < 3; i++) { perTick.push([]); await c.tick(); t += 60000; }
  for (let i = 0; i < 3; i++) {
    assert.equal(perTick[i].length, 14);
    assert.ok(live14.every((l) => perTick[i].includes(l)), `tick ${i}: all 14 live competitions included`);
  }
  console.log('ok   14 live competitions at once: all 14 included on every tick');
}
