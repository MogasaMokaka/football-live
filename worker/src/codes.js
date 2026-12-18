// 3-character team codes for table columns. Order: config/team_codes.json, then ESPN's own code if it makes sense,
// then letters of the name. A team that is not in the file is reported to the owner once (see runTable in core.js).
import MAP from '../../config/team_codes.json' with { type: 'json' };

const plain = (s) => String(s || '').normalize('NFD').replace(/[^\p{L}\p{N} ]/gu, '').toUpperCase();
export const knownCode = (league, id) => MAP[league]?.[id]?.code;
// ESPN's code looks right if it starts like a word of the name and its letters follow in the same order ("MCF" for Málaga does not).
const looksRight = (code, name) => /^[A-Z][A-Z0-9]{2}$/.test(code) && plain(name).split(' ').some((w) => w[0] === code[0]) && new RegExp([...code].join('.*')).test(plain(name));
export function newCode(abbreviation, name, taken) {
  const letters = plain(name).replace(/[^A-Z]/g, '').padEnd(3, 'X');
  // The first 3 letters, or if another team has them, the first 2 and a later letter.
  const options = [...(looksRight(abbreviation || '', name) ? [abbreviation] : []), letters.slice(0, 3), ...[...letters.slice(3), ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((c) => letters.slice(0, 2) + c)];
  return options.find((c) => !taken.has(c));
}
// Codes for a whole league: { id: code }. teams: [{ id, abbreviation, name }]
export function leagueCodes(league, teams) {
  const out = {}, taken = new Set();
  for (const t of teams) { const c = knownCode(league, t.id); if (c && !taken.has(c)) { out[t.id] = c; taken.add(c); } }
  for (const t of teams) if (!out[t.id]) {
    const any = Object.values(MAP).map((m) => m[t.id]?.code).find((c) => c && !taken.has(c));
    if (any) { out[t.id] = any; taken.add(any); }
  }
  for (const t of teams) if (!out[t.id]) { out[t.id] = newCode(t.abbreviation, t.name, taken); taken.add(out[t.id]); }
  return out;
}
