// Summarises a saved `wrangler tail --format json` file: CPU per run. Usage: node scripts/tail_stats.js <file>
const s = require('fs').readFileSync(process.argv[2], 'utf8');
let depth = 0, start = 0, str = false, esc = false; const runs = [];
for (let i = 0; i < s.length; i++) {
  const c = s[i];
  if (str) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') str = false; continue; }
  if (c === '"') str = true; else if (c === '{') { if (depth++ === 0) start = i; } else if (c === '}' && --depth === 0) runs.push(JSON.parse(s.slice(start, i + 1)));
}
for (const r of runs.filter((x) => x.eventTimestamp)) console.log(new Date(r.eventTimestamp).toISOString().slice(11, 19), `${r.entrypoint || ''} ${r.event?.rpcMethod || (r.event?.request ? 'webhook' : 'alarm')}`.padEnd(16), r.outcome, `cpu ${r.cpuTime} ms, wall ${r.wallTime} ms`, r.exceptions?.length ? JSON.stringify(r.exceptions) : '', (r.logs || []).map((l) => l.message.join(' ').slice(0, 160)).join(' // '));
