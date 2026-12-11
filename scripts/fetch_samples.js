// Downloads raw ESPN JSON to data/samples/ (gitignored). Read-only.
// Usage: node scripts/fetch_samples.js [summaries per league, default 6]
const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, '..', 'data', 'samples');
fs.mkdirSync(OUT, { recursive: true });
const LEAGUES = ['eng.1', 'esp.1', 'ita.1', 'ger.1', 'fra.1'];
const N = Number(process.argv[2] || 6);
const SITE = 'https://site.api.espn.com/apis/site/v2/sports/soccer';
const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, '');

async function save(url, name) {
  const t = Date.now();
  const r = await fetch(url);
  const body = await r.text();
  if (!r.ok) { console.log('FAILED', r.status, url); return null; }
  fs.writeFileSync(path.join(OUT, name), body);
  console.log(name, (Buffer.byteLength(body) / 1024).toFixed(0) + ' KB', Date.now() - t + ' ms');
  return JSON.parse(body);
}
(async () => {
  // ESPN rejects date ranges (dates=A-B gives HTTP 400), so fetch one day at a time.
  // Days are ESPN days, so also fetch tomorrow and de-duplicate by event ID.
  const day = (n) => ymd(new Date(Date.now() + n * 864e5));
  for (const l of LEAGUES) {
    await save(`${SITE}/${l}/scoreboard`, `${l}_scoreboard_default.json`);
    await save(`https://site.api.espn.com/apis/v2/sports/soccer/${l}/standings`, `${l}_standings.json`);
    const events = new Map();
    const load = async (n) => {
      const j = await save(`${SITE}/${l}/scoreboard?dates=${day(n)}`, `${l}_scoreboard_${day(n)}.json`);
      for (const e of j?.events || []) events.set(e.id, e);
    };
    for (let n = -7; n <= 1; n++) await load(n);
    const finished = () => [...events.values()].filter((e) => e.status.type.completed).sort((a, b) => a.date.localeCompare(b.date));
    for (let n = -8; finished().length < 3 && n >= -28; n--) await load(n);
    console.log(l, 'finished matches found:', finished().length);
    for (const e of finished().slice(-N)) await save(`${SITE}/${l}/summary?event=${e.id}`, `${l}_summary_${e.id}.json`);
  }
})();
