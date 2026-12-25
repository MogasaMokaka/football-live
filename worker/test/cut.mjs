// The quick parse must give exactly the same result as the full parse, and be faster. Usage: node test/cut.mjs
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import fs from 'node:fs';
import { cut, parseSummary, readSummary } from '../src/espn.js';
const dir = new URL('../../data/samples/', import.meta.url);
if (!fs.existsSync(dir)) { console.log('(skipped: no data/samples)'); process.exit(0); }
const texts = fs.readdirSync(dir).filter((f) => /_summary_/.test(f)).map((f) => fs.readFileSync(new URL(f, dir), 'utf8'));
let quick = 0;
for (const t of texts) {
  const full = parseSummary(JSON.parse(t));
  if (cut(t, ['boxscore', 'header', 'keyEvents', 'commentary', 'rosters'])) quick++;
  assert.ok(isDeepStrictEqual(readSummary(t, true), full), 'with rosters');
  assert.ok(isDeepStrictEqual(readSummary(t, false), { ...full, rosters: {} }), 'without rosters');
}
console.log(`identical on ${texts.length} summaries, quick path used on ${quick}`);
// Unknown layouts must still work through the full parse.
const j = JSON.parse(texts[0]);
const log = console.log; let warned = 0; console.log = () => warned++;
const moved = JSON.stringify({ commentary: j.commentary, extra: 1, header: j.header, unknown: { a: [1] }, keyEvents: j.keyEvents, rosters: j.rosters, boxscore: j.boxscore });
assert.ok(isDeepStrictEqual(readSummary(moved, true), parseSummary(j)), 'moved');
assert.ok(isDeepStrictEqual(readSummary(JSON.stringify(j, null, 1), true), parseSummary(j)), 'spaced');
console.log = log; console.log('unknown layouts ok, full parse used', warned, 'times');
const ways = { full: (t) => parseSummary(JSON.parse(t)), quick: (t) => readSummary(t, false), 'quick + rosters': (t) => readSummary(t, true) };
const buf = texts.map((t) => Buffer.from(t)), time = {};
for (let round = 0; round < 5; round++) for (const [n, f] of Object.entries(ways)) for (const x of buf) {
  const t = new TextDecoder().decode(x), s = performance.now(); f(t); (time[n] ??= []).push(performance.now() - s);
}
for (const [n, a] of Object.entries(time)) console.log(n.padEnd(16), (a.reduce((x, y) => x + y) / a.length).toFixed(2), 'ms average');
