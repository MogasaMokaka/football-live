// League tables: reading ESPN's standings and showing them. Used by the Worker and by GitHub Actions.
import { leagueCodes } from './codes.js';
import { compName, compOf } from './competitions.js';
import { esc } from './format.js';

export function parseTable(json, league) {
  const entries = (json.children?.[0]?.standings ?? json.standings)?.entries || [];
  if (!entries.length) return [];
  const codes = leagueCodes(league, entries.map(({ team: t }) => ({ id: t.id, abbreviation: t.abbreviation, name: t.shortDisplayName })));
  return entries.map((e) => {
    const s = Object.fromEntries(e.stats.map((x) => [x.name, x.value ?? 0]));
    return { id: e.team.id, name: e.team.shortDisplayName, code: codes[e.team.id], rank: s.rank, p: s.gamesPlayed, w: s.wins, d: s.ties, l: s.losses, gd: s.pointDifferential, pts: s.points };
  }).sort((a, b) => a.rank - b.rank);
}

// Positions only mean something once a few rounds have been played.
export const rankOf = (rows, id) => (rows?.[0]?.p >= 3 && rows.find((r) => r.id === id)?.rank) || 0;
// A big game: both teams in the top 6, or the leader is playing.
export const isBig = (h, a) => !!h && !!a && (Math.max(h, a) <= 6 || Math.min(h, a) === 1);

const sign = (n) => (n > 0 ? `+${n}` : String(n));
const cells = (list, tag = 'td') => `<tr>${list.map((x) => `<${tag} align="center">${x}</${tag}>`).join('')}</tr>`;
const uefaZone = (rank) => (rank <= 8 ? '🟢' : rank <= 24 ? '🟡' : '🔴');
export function tableHtml(rows, league) {
  const short = (r) => [r.rank, `<b>${esc(r.code)}</b>`, r.p, sign(r.gd), `<b>${r.pts}</b>`];
  const full = (r) => [r.rank, `<b>${esc(r.code)}</b>`, r.p, r.w, r.d, r.l, sign(r.gd), `<b>${r.pts}</b>`];
  if (compOf(league)?.uefaTable && rows.length > 24) {
    const zShort = (r) => [`${uefaZone(r.rank)}${r.rank}`, `<b>${esc(r.code)}</b>`, r.p, sign(r.gd), `<b>${r.pts}</b>`];
    const zFull = (r) => [`${uefaZone(r.rank)}${r.rank}`, `<b>${esc(r.code)}</b>`, r.p, r.w, r.d, r.l, sign(r.gd), `<b>${r.pts}</b>`];
    const top8 = rows.slice(0, 8).map((r) => cells(zShort(r))).join('');
    const cut = rows.slice(22, 26).map((r) => cells(zShort(r))).join('');
    return `<table bordered compact>${cells(['#', 'Team', 'P', 'GD', 'Pts'], 'th')}${top8}${cells(['…', '…', '…', '…', '…'])}${cut}</table>`
      + '<ul><li>🟢 1–8: Round of 16</li><li>🟡 9–24: Playoffs</li><li>🔴 25–36: Eliminated</li></ul>'
      + `<details><summary>Full table (${rows.length} teams)</summary><table bordered compact>${cells(['#', 'Team', 'P', 'W', 'D', 'L', 'GD', 'Pts'], 'th')}${rows.map((r) => cells(zFull(r))).join('')}</table></details>`;
  }
  return `<table bordered compact>${cells(['#', 'Team', 'P', 'GD', 'Pts'], 'th')}${rows.slice(0, 6).map((r) => cells(short(r))).join('')}${cells(['…', '…', '…', '…', '…'])}${rows.slice(-3).map((r) => cells(short(r))).join('')}</table>`
    + `<details><summary>Full table</summary><table bordered compact>${cells(['#', 'Team', 'P', 'W', 'D', 'L', 'GD', 'Pts'], 'th')}${rows.map((r) => cells(full(r))).join('')}</table></details>`;
}
export const pinnedTable = (league, rows, when) => `<h3>📊 ${compName(league)} table</h3>${tableHtml(rows, league)}<p>Updated ${when} EAT</p>`;
