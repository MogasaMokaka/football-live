// Texts of the daily posts, as Telegram rich HTML. Only reads what it is given: no network, no database.
import { ALL_COMPS, compLabel, compName, generalName, isCup, LEAGUES } from '../worker/src/competitions.js';
import { LEAGUE_NAMES, esc, hhmm, kickoffDay, scorer } from '../worker/src/format.js';
import { isBig, rankOf, tableHtml } from '../worker/src/table.js';

const DAR = { timeZone: 'Africa/Dar_es_Salaam' };
const longDay = (day) => new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(`${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}T12:00`));
const shortDay = (day) => kickoffDay(Date.parse(`${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}T17:00Z`) / 1000);
const n = (x, word) => `${x} ${word}${x === 1 ? '' : 's'}`;
const off = (g) => /POSTPONED|CANCEL|ABANDONED/.test(g.name);
export const finished = (g) => g.state === 'post' || off(g);
const played = (g) => g.state === 'post' && !off(g);
const ordinal = (x) => x + (x % 100 > 10 && x % 100 < 14 ? 'th' : { 1: 'st', 2: 'nd', 3: 'rd' }[x % 10] || 'th');
const score = (g) => `${esc(g.homeShort)} <b>${g.homeScore}–${g.awayScore}</b> ${esc(g.awayShort)}`;
// ESPN lists the newest result first; shown here with the newest on the right.
const form = (f) => [...(f || '')].slice(0, 5).reverse().map((x) => ({ W: '🟢', D: '⚪', L: '🔴' })[x] || '').join('') || 'no results yet';

// The best big game: lowest positions together.
export function bigGame(games, tables) {
  return games.filter((g) => !finished(g)).map((g) => ({ g, h: rankOf(tables[g.league], g.homeId), a: rankOf(tables[g.league], g.awayId) }))
    .filter((x) => isBig(x.h, x.a)).sort((x, y) => x.h + x.a - y.h - y.a || x.g.kickoff - y.g.kickoff)[0] || null;
}

const compTag = (g, baseLeague) => (g.league !== baseLeague && compLabel(g.league) ? `${compLabel(g.league)} · ` : '');
const topicTitle = (slug) => LEAGUE_NAMES[slug] || { 'uefa.champions': 'Champions League', 'uefa.europa': 'Europa & Conference', international: 'Internationals' }[slug] || compName(slug);

export function fixtures(league, day, games, last) {
  const list = games.filter((g) => !off(g));
  const meeting = (g) => {
    const e = last[g.id];
    if (!e) return 'No recent meeting found';
    const name = (t) => esc(t.id === g.homeId ? g.homeShort : g.awayShort);
    return `Last meeting: ${name(e.home)} ${e.home.score}–${e.away.score} ${name(e.away)}, ${new Intl.DateTimeFormat('en-GB', { ...DAR, day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(e.date))}`;
  };
  const head = (g) => `<b>${hhmm(g.kickoff)} · ${compTag(g, league)}${esc(g.homeShort)} vs ${esc(g.awayShort)}</b>`;
  const venue = (g) => (g.venue ? `<br>📍 ${esc(g.venue)}` : '');
  const more = (g) => `${esc(g.homeShort)} ${form(g.homeForm)}<br>${esc(g.awayShort)} ${form(g.awayForm)}<br>${meeting(g)}`;
  const title = `<h3>📅 ${topicTitle(league)} · ${longDay(day)}</h3>`, note = '<p>Last 5: 🟢 won ⚪ drew 🔴 lost, newest on the right. Times: Dar es Salaam.</p>';
  if (list.length <= 3) return title + list.map((g) => `<p>${head(g)}${venue(g)}<br>${more(g)}</p>`).join('') + note;
  return `${title}${list.map((g) => `<p>${head(g)}${venue(g)}</p>`).join('')}<details><summary>Form and last meetings</summary>${list.map((g) => `<p><b>${compTag(g, league)}${esc(g.homeShort)} vs ${esc(g.awayShort)}</b><br>${more(g)}</p>`).join('')}${note}</details>`;
}

export function overview(day, games, tables) {
  const list = games.filter((g) => !off(g)), big = bigGame(list, tables);
  const lines = ALL_COMPS.map((l) => list.filter((g) => g.league === l)).filter((x) => x.length)
    .map((x) => `<li><b>${generalName(x[0].league)}</b>: ${n(x.length, 'game')}, ${x.length > 1 ? 'first at' : 'at'} ${hhmm(Math.min(...x.map((g) => g.kickoff)))}</li>`);
  return `<h3>📅 ${longDay(day)} · ${n(list.length, 'game')} today</h3><ul>${lines.join('')}</ul>`
    + (big ? `<p>🔥 <b>Big game:</b> ${esc(big.g.homeShort)} (${ordinal(big.h)}) vs ${esc(big.g.awayShort)} (${ordinal(big.a)}), ${hhmm(big.g.kickoff)}</p>` : '') + '<p>Times: Dar es Salaam.</p>';
}

const goals = (g) => g.details.filter((d) => d.goal);
const scoreExtra = (g) => (g.pen ? ` (${g.pen[0]}–${g.pen[1]} pens)` : /FINAL_AET/i.test(g.name || '') ? ' (AET)' : '');
export function nightResults(league, day, games, table, nextRounds = {}) {
  const cupSlugs = [...new Set(games.filter((g) => g.league !== league && isCup(g.league)).map((g) => g.league))];
  const nonCup = games.filter((g) => !cupSlugs.includes(g.league));
  const line = (g, tag = true) => `<li>${tag ? compTag(g, league) : ''}${off(g) ? `${esc(g.homeShort)} v ${esc(g.awayShort)}: not played` : score(g) + scoreExtra(g)}</li>`;
  const scorerList = (list, tag = true) => {
    const items = list.filter((g) => played(g) && goals(g).length).map((g) => `<p><b>${tag ? compTag(g, league) : ''}${esc(g.homeShort)} ${g.homeScore}–${g.awayScore} ${esc(g.awayShort)}${scoreExtra(g)}</b><br>${goals(g).map((d) => `⚽ ${esc(d.d)} ${esc(scorer({ ...d, name: d.name }))} (${esc(d.t === 'home' ? g.homeShort : g.awayShort)})`).join('<br>')}</p>`);
    return items.length ? `<details><summary>Scorers</summary>${items.join('')}</details>` : '';
  };
  const hasLeaguePlayed = nonCup.some((g) => g.league === league && played(g));
  const tableBlock = table?.length && hasLeaguePlayed ? `<h4>📊 Table</h4>${tableHtml(table, league)}` : '';
  const mainBlock = nonCup.length ? `<ul>${nonCup.map((g) => line(g, true)).join('')}</ul>${scorerList(nonCup, true)}${tableBlock}` : '';
  const nextBlock = (slug) => {
    const nr = nextRounds[slug];
    if (!nr?.name) return '';
    const when = nr.detail ? ` (${esc(nr.detail)})` : '';
    if (nr.games?.length) {
      const ties = nr.games.map((g) => `<li>${esc(g.homeShort)} vs ${esc(g.awayShort)}</li>`).join('');
      return nr.games.length > 8
        ? `<p><b>Next: ${esc(nr.name)}${when}</b></p><details><summary>Draw (${nr.games.length} ties)</summary><ul>${ties}</ul></details>`
        : `<p><b>Next: ${esc(nr.name)}${when}</b></p><ul>${ties}</ul>`;
    }
    return `<p><b>${esc(nr.name)} next</b>${when}</p>`;
  };
  const cupBlocks = cupSlugs.map((slug) => {
    const list = games.filter((g) => g.league === slug);
    return `<h4>${compLabel(slug) || compName(slug)}</h4><ul>${list.map((g) => line(g, false)).join('')}</ul>${scorerList(list, false)}${nextBlock(slug)}`;
  }).join('');
  return `<h3>🌙 ${topicTitle(league)} results · ${shortDay(day)}</h3>${mainBlock}${cupBlocks}`;
}

// Removes a league table block from night-results HTML if a guard catches one on a cup-only night.
export const stripTable = (html) => String(html || '').replace(/<h4>📊 Table<\/h4>[\s\S]*?(?=<h4>|$)/, '');

// Built-in guard for night-results posts containing domestic cup games.
export function checkCupNightPost(league, games, html) {
  const cups = [...new Set(games.filter((g) => g.league !== league && isCup(g.league)).map((g) => g.league))];
  if (!cups.length) return { ok: true, cups: [], issues: [] };
  const issues = [];
  const hasLeaguePlayed = games.some((g) => g.league === league && played(g));
  if (!hasLeaguePlayed && /<h4>📊 Table<\/h4>|Full table/i.test(html)) {
    issues.push('cup-only night included a league table');
  }
  for (const slug of cups) {
    const label = compLabel(slug) || compName(slug);
    const header = `<h4>${label}</h4>`;
    const at = html.indexOf(header);
    if (at < 0 || !label.includes('🏆')) {
      issues.push(`${compName(slug)} section missing 🏆 label`);
      continue;
    }
    const nextH4 = html.indexOf('<h4>', at + header.length);
    const section = nextH4 < 0 ? html.slice(at) : html.slice(at, nextH4);
    if (!/<b>Next:|next<\/b>/i.test(section)) {
      issues.push(`${compName(slug)} section missing next-round line`);
    }
  }
  return { ok: issues.length === 0, cups, issues };
}

export function dayResults(day, games) {
  const done = games.filter(played), total = done.reduce((a, g) => a + g.homeScore + g.awayScore, 0);
  const line = (g) => (off(g) ? `${esc(g.homeShort)} v ${esc(g.awayShort)}: not played` : `${score(g)}${finished(g) ? scoreExtra(g) : ` (still playing, ${esc(g.display)})`}`);
  const groups = ALL_COMPS.map((l) => games.filter((g) => g.league === l)).filter((x) => x.length)
    .map((x) => `<p><b>${generalName(x[0].league)}</b><br>${x.map(line).join('<br>')}</p>`);
  const margin = (g) => Math.abs(g.homeScore - g.awayScore), best = Math.max(0, ...done.map(margin));
  // A one-goal win is not worth a headline. Equal margins: the match with more goals.
  const win = best >= 2 && done.filter((g) => margin(g) === best).sort((a, b) => b.homeScore + b.awayScore - a.homeScore - a.awayScore)[0];
  const by = new Map();
  for (const g of done) for (const d of goals(g)) if (!d.og && d.id) { const k = `${g.id}:${d.id}`; by.set(k, { name: d.name, team: d.t === 'home' ? g.homeShort : g.awayShort, c: (by.get(k)?.c || 0) + 1 }); }
  const most = Math.max(0, ...[...by.values()].map((x) => x.c)), top = most >= 2 ? [...by.values()].filter((x) => x.c === most) : [];
  return `<h3>🌙 ${shortDay(day)} · ${n(games.filter((g) => !off(g)).length, 'game')}, ${n(total, 'goal')}</h3>${groups.join('')}`
    + (win ? `<p>⭐ <b>Biggest win:</b> ${score(win)}</p>` : '')
    + (top.length ? `<p>⚽ <b>Top ${top.length > 1 ? 'scorers' : 'scorer'} of the day:</b> ${top.map((x) => `${esc(x.name)} (${esc(x.team)})`).join(', ')}, ${most} goals${top.length > 1 ? ' each' : ''}</p>` : '');
}

// leagues: [{ league, table, scorers, assists, next }], extras: [{ league, games }] for cups/UEFA/intl.
export function roundUp(leagues, extras = []) {
  const names = (l) => (l.names.length > 3 ? `${l.names.length} players` : l.names.map(esc).join(', '));
  const extraBlock = extras.length ? extras.map((x) => `<p><b>${generalName(x.league)}</b><br>${x.games.slice(0, 12).map((g) => `${score(g)}${scoreExtra(g)}`).join('<br>')}${x.games.length > 12 ? `<br>… and ${x.games.length - 12} more` : ''}</p>`).join('') : '';
  return `<h3>🗓 Weekend round-up</h3>${leagues.map((x) => {
    const [a, b] = x.table, gap = a.pts - b.pts;
    return `<p><b>${LEAGUE_NAMES[x.league]}</b><br>🥇 ${esc(a.name)}, ${n(a.pts, 'point')} (${gap ? `${gap} ahead of ${esc(b.name)}` : `level with ${esc(b.name)}`})`
      + (x.scorers ? `<br>⚽ Most goals: ${names(x.scorers)}, ${x.scorers.value}` : '') + (x.assists ? `<br>🅰️ Most assists: ${names(x.assists)}, ${x.assists.value}` : '') + '</p>';
  }).join('')}${extraBlock}` + (leagues.some((x) => x.next.length) ? `<h4>🔥 Next big games</h4><ul>${leagues.flatMap((x) => x.next).sort((p, q) => p.g.kickoff - q.g.kickoff)
    .map(({ g, h, a }) => `<li>${kickoffDay(g.kickoff)}, ${hhmm(g.kickoff)}: <b>${esc(g.homeShort)}</b> (${ordinal(h)}) vs <b>${esc(g.awayShort)}</b> (${ordinal(a)})</li>`).join('')}</ul><p>Times: Dar es Salaam.</p>` : '');
}

export function pollPayload(big) {
  const { g, h, a } = big;
  const question = `📊 Who wins? ${g.homeShort} (${ordinal(h)}) vs ${g.awayShort} (${ordinal(a)}) · ${generalName(g.league)}`.slice(0, 290);
  return {
    question,
    options: [{ text: `${g.homeShort} win`.slice(0, 100) }, { text: 'Draw' }, { text: `${g.awayShort} win`.slice(0, 100) }],
    is_anonymous: true,
  };
}
export function pollResultText(meta, homeScore, awayScore, poll) {
  const winIndex = homeScore > awayScore ? 0 : awayScore > homeScore ? 2 : 1;
  const label = winIndex === 0 ? `${meta.homeShort} win` : winIndex === 2 ? `${meta.awayShort} win` : 'Draw';
  const total = Number(poll?.total_voter_count || 0);
  const votes = Number(poll?.options?.[winIndex]?.voter_count || 0);
  const pct = total > 0 ? Math.round((100 * votes) / total) : null;
  const text = pct !== null
    ? `✅ ${label} — ${pct}% got it right (${total} vote${total === 1 ? '' : 's'})`
    : `✅ ${label} (no votes)`;
  return { text, winIndex, total, pct };
}
