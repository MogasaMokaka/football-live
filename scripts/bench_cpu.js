// Times JSON.parse plus a simple diff on saved samples, 20 runs each.
const fs = require('fs');
const path = require('path');
const DIR = path.join(__dirname, '..', 'data', 'samples');
const size = (f) => fs.statSync(path.join(DIR, f)).size;
const biggest = (re) => fs.readdirSync(DIR).filter((f) => re.test(f)).sort((a, b) => size(b) - size(a))[0];
const sb = (j) => Object.fromEntries(j.events.map((e) => { const c = e.competitions[0]; return [e.id, [e.status.type.name, ...c.competitors.map((t) => t.score), (c.details || []).map((d) => d.type.id + d.clock.value + (d.athletesInvolved?.[0]?.id || '')).join()].join('|')]; }));
const sm = (j) => Object.fromEntries([...(j.keyEvents || []).map((k) => ['k' + k.id, k.text]), ...(j.commentary || []).map((c) => ['c' + c.sequence, c.text])]);
const diff = (a, b) => Object.keys(b).filter((k) => a[k] !== b[k]);
for (const [name, re, f] of [['scoreboard', /scoreboard_2/, sb], ['summary', /_summary_/, sm]]) {
  const file = biggest(re), buf = fs.readFileSync(path.join(DIR, file));
  const prev = {}; const t = [];
  for (let i = 0; i < 20; i++) {
    const s = process.hrtime.bigint();
    diff(prev, f(JSON.parse(new TextDecoder().decode(buf))));
    t.push(Number(process.hrtime.bigint() - s) / 1e6);
  }
  const sorted = [...t].sort((a, b) => a - b);
  console.log(name, file, (buf.length / 1024).toFixed(0) + ' KB', `first ${t[0].toFixed(2)} ms | avg ${(t.reduce((a, b) => a + b) / 20).toFixed(2)} | median ${sorted[10].toFixed(2)} | max ${sorted[19].toFixed(2)}`);
}
