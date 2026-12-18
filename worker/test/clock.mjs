// The real Clock with stand-in storage: a sleeping league costs nothing and wakes on time. Usage: node test/clock.mjs
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
registerHooks({ resolve: (s, c, n) => s === 'cloudflare:workers' ? { url: 'data:text/javascript,export class DurableObject{constructor(c,e){this.ctx=c;this.env=e}};export class WorkerEntrypoint{}', shortCircuit: true } : n(s, c) });
const { Clock } = await import('../src/index.js');
const kv = new Map(), storage = { get: async k => kv.get(k), put: async (k, v) => void kv.set(k, structuredClone(v)), delete: async k => kv.delete(k) };
let t = 1_800_000_000_000; Date.now = () => t; const ran = [];
const wakeAt = t / 1000 + 600;
const c = new Clock({ storage }, { SELF: { league: async l => { ran.push([l, (t - 1_800_000_000_000) / 60000]); if (l === 'ita.1' && ran.filter((x) => x[0] === 'ita.1').length <= 3) throw new Error('x'); return { usage: { r: 1, w: 0 }, wake: t / 1000 < wakeAt ? wakeAt : undefined }; } }, DB: { prepare: () => ({ bind: () => ({ all: async () => ({ results: [{ alerted_count: 1, count: 2 }], meta: {} }) }) }) } });
console.error = () => {};
for (let i = 0; i < 13; i++) { await c.tick(); t += 60000; }
const at = (l) => ran.filter((x) => x[0] === l).map((x) => x[1]);
assert.deepEqual(at('eng.1'), [0, 10, 11, 12]);
assert.deepEqual(at('ita.1'), [0, 1, 2, 3, 10, 11, 12]); // a failed run is repeated every minute until it works
console.log('ok   idle leagues are not run until their wake time');
