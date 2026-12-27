// The approved message style: one main fact per line, for every message type (messages.mjs). Usage: node test/style.mjs
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as F from '../src/format.js';
import { build } from './messages.mjs';
import { styleProblems } from './style_rule.mjs';

// The rule itself: the old style must fail, the approved look must pass.
for (const old of ['🟢 KICK-OFF | Athletic vs Real Madrid · San Mamés', '🟥 RED CARD! Chelsea 0–2 Aston Villa | 64\' Alysson (Aston Villa)', '<p>🕒 23:00<br>📍 San Siro</p>', '<ul><li>🕒 23:00 📍 San Siro</li></ul>',
  '<p>Half-time 1–0, full-time 2–1</p>', '✅ Draw — 41% got it right', '• Serie A: Roma 1–0 Lazio; Milan 0–0 Inter', '<li>🥇 Arsenal (37 points)</li>', '<p>Arsenal vs Leeds (📍 Emirates)</p>']) assert.ok(styleProblems(old).length, `should fail: ${old}`);
const approved = '<h4>Premier League</h4><ul><li>🥇 Arsenal, 37 points (6 ahead of Man City)</li><li>⚽ Most goals: Erling Haaland, 15</li><li>👟 Most assists: Florian Wirtz, Declan Rice, 6</li></ul>'
  + '<h4>🏆 Supercoppa</h4><p><b>Inter Milan vs Lazio</b></p><ul><li>🕒 23:00</li><li>🏟️ San Siro</li><li>Inter Milan 🟢⚪🔴⚪🟢</li><li>Lazio 🟢🟢⚪🟢🟢</li><li>🔁 Last meeting: Lazio 0–2 Inter Milan (13 May 2026)</li></ul>';
assert.deepEqual(styleProblems(approved), []);
const all = await build(pathToFileURL(path.join(import.meta.dirname, '..', '..')).href);
let bad = 0;
for (const { name, text } of all) {
  const p = [...styleProblems(text), ...(/undefined|NaN|\[object|\bnull\b/.test(text) ? ['an empty value in the text'] : [])];
  for (const x of p) { bad++; console.log(`FAIL ${name}: ${x}`); }
}
assert.ok(all.length >= 45, `only ${all.length} message types were built`);
// The approved look, word for word, from the daily posts' own code.
const fx = all.find((x) => x.name === 'Daily fixtures (3 or fewer)').text;
<<<<<<< HEAD
assert.match(fx, /<h4>🏆 Supercoppa<\/h4><p><b>Inter Milan vs Lazio<\/b><\/p><ul><li>🕒 23:00<\/li><li>📍 San Siro<\/li><li>Inter Milan 🟢⚪🔴⚪🟢<\/li><li>Lazio 🟢🟢⚪🟢🟢<\/li><li>🔁 Last meeting: Lazio 0–2 Inter Milan \(13 May 2026\)<\/li><\/ul>/);
assert.match(all.find((x) => x.name === 'Weekend round-up').text, /<h4>Premier League<\/h4><ul><li>🥇 Arsenal, 37 points \(6 ahead of Man City\)<\/li><li>⚽ Most goals: Erling Haaland, 15<\/li><li>👟 Most assists: Florian Wirtz, Declan Rice, 6<\/li><\/ul>/);
=======
assert.match(fx, /<h4>🏆 Supercoppa<\/h4><p><b>Inter Milan vs Lazio<\/b><\/p><ul><li>🕒 23:00<\/li><li>🏟️ San Siro<\/li><li>Inter Milan 🟢⚪🔴⚪🟢<\/li><li>Lazio 🟢🟢⚪🟢🟢<\/li><li>🔁 Last meeting: Lazio 0–2 Inter Milan \(13 May 2026\)<\/li><\/ul>/);
assert.match(all.find((x) => x.name === 'Weekend round-up').text, /<h4>Premier League<\/h4><ul><li>🥇 Arsenal, 37 points \(6 ahead of Man City\)<\/li><li>⚽ Most goals: Erling Haaland, 15<\/li><li>🅰️ Most assists: Florian Wirtz, Declan Rice, 6<\/li><\/ul>/);
>>>>>>> animated-emoji
// Merging, late signs and score corrections keep the header on line 1 and the competition on line 2, also for messages from before the change.
const cup = { league: 'eng.fa', home_short: 'Arsenal', away_short: 'Leeds', state: {} }, k = (d, t) => ({ d, text: () => t });
const a = F.moments(cup, [k("10'", '🧤 A')], [0, 0]), b = F.moments(cup, [k("12'", ['🔄 Leeds: ⬆️ X ⬇️ Y', '🔄 Leeds: ⬆️ V ⬇️ W'])], [1, 0]);
assert.equal(F.joinMoments(a, b), "<b>🎙 Arsenal 1–0 Leeds</b>\n🏆 FA Cup\n10' 🧤 A\n12' 🔄 Leeds: ⬆️ X ⬇️ Y\n12' 🔄 Leeds: ⬆️ V ⬇️ W");
assert.equal(F.countMoments(b), 1);
assert.equal(F.markLate(b, 'moments').split('\n').slice(0, 3).join('\n'), "<b>🎙 Arsenal 1–0 Leeds</b>\n🏆 FA Cup\n12' ⏪ 🔄 Leeds: ⬆️ X ⬇️ Y");
assert.equal(F.newHeader("<b>🎙 🏆 FA Cup | Arsenal 1–0 Leeds</b>\n10' 🧤 A", F.momentsHeader(cup, [0, 0])), "<b>🎙 Arsenal 0–0 Leeds</b>\n🏆 FA Cup\n10' 🧤 A");
assert.equal(F.newHeader(b, F.momentsHeader(cup, [0, 0])).split('\n').slice(0, 2).join('\n'), '<b>🎙 Arsenal 0–0 Leeds</b>\n🏆 FA Cup');
if (bad) process.exitCode = 1; else console.log(`ok   message style: ${all.length} message types, one main fact per line`);
