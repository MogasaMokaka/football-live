// Texts of the daily posts, as Telegram rich HTML. Only reads what it is given: no network, no database.
// One main fact per <li> or <p>, never <br>; brackets only for short extras (see the top of format.js).
import { ALL_COMPS, compLabel, compName, generalName, isCup, LEAGUES } from '../worker/src/competitions.js';
import { badgeScore, withBadgePair } from '../worker/src/badges.js';
import { icon } from '../worker/src/icons.js';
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
// A line of a results list: the same score, with badges and wide gaps when both clubs have a badge.
const resultLine = (g, opts) => badgeScore(g.league, g.homeId, g.awayId, esc(g.homeShort), `<b>${g.homeScore}–${g.awayScore}</b>`, esc(g.awayShort), opts.badges);
const BLANK = '<p>\u200b</p>'; // an empty line between competitions
const NO_FORM = 'no results yet';
// ESPN lists the newest result first; shown here with the newest on the right.
const form = (f) => [...(f || '')].slice(0, 5).reverse().map((x) => ({ W: '🟢', D: '⚪', L: '🔴' })[x] || '').join('') || NO_FORM;

// The best big game: lowest positions together.
export function bigGame(games, tables) {
  return games.filter((g) => !finished(g)).map((g) => ({ g, h: rankOf(tables[g.league], g.homeId), a: rankOf(tables[g.league], g.awayId) }))
    .filter((x) => isBig(x.h, x.a)).sort((x, y) => x.h + x.a - y.h - y.a || x.g.kickoff - y.g.kickoff)[0] || null;
}

const ul = (items) => { const all = items.filter(Boolean); return all.length ? `<ul>${all.map((x) => `<li>${x}</li>`).join('')}</ul>` : ''; };
const ZONE = '<p>Times: Dar es Salaam</p>';
const compTitle = (g) => compLabel(g.league) || LEAGUE_NAMES[g.league] || compName(g.league);
// The topic's own league first, then every other competition in the order of its first match.
const byComp = (games, own) => [...new Set([...games.filter((g) => g.league === own), ...games].map((g) => g.league))].map((slug) => ({ slug, games: games.filter((g) => g.league === slug) }));
const topicTitle = (slug) => LEAGUE_NAMES[slug] || { 'uefa.champions': 'Champions League', 'uefa.europa': 'Europa & Conference', international: 'Internationals' }[slug] || compName(slug);

export function fixtures(league, day, games, last, opts = {}) {
  const list = games.filter((g) => !off(g));
  const meeting = (g) => {
    const e = last[g.id];
    if (!e) return '🔁 No recent meeting found';
    const name = (t) => esc(t.id === g.homeId ? g.homeShort : g.awayShort);
    return `🔁 Last meeting: ${name(e.home)} ${e.home.score}–${e.away.score} ${name(e.away)} (${new Intl.DateTimeFormat('en-GB', { ...DAR, day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(e.date))})`;
  };
  // The competition stands above its first match, as soon as the topic shows more than its own league.
  const mixed = list.some((g) => g.league !== league && compLabel(g.league));
  const head = (g, i) => `${mixed && g.league !== list[i - 1]?.league ? `<h4>${compTitle(g)}</h4>` : ''}<p>${i > 0 ? '\u200b\n' : ''}${withBadgePair(g.league, g.homeId, g.awayId, `<b>${esc(g.homeShort)} vs ${esc(g.awayShort)}</b>`, opts.badges)}</p>`;
  const facts = (g) => [`🕒 ${hhmm(g.kickoff)}`, g.venue && `${icon('stadium', opts.icons)} ${esc(g.venue)}`];
  const formOf = (name, f) => { const x = form(f); return `${esc(name)}${x === NO_FORM ? ':' : ''} ${x}`; };
  const more = (g) => [formOf(g.homeShort, g.homeForm), formOf(g.awayShort, g.awayForm), meeting(g)];
  const title = `<h3>📅 ${topicTitle(league)}</h3><p>${longDay(day)}</p><p>\u200b</p>`, legend = `<p>Last 5 games, newest on the right: 🟢 won ⚪ drew 🔴 lost</p>${ZONE}`;
  if (list.length <= 3) return title + list.map((g, i) => head(g, i) + ul([...facts(g), ...more(g)])).join('<p>\u200b</p>') + legend;
  return `${title}${list.map((g, i) => head(g, i) + ul(facts(g))).join('<p>\u200b</p>')}<details><summary>Form and last meetings</summary>${list.map((g, i) => head(g, i) + ul(more(g))).join('')}</details>${legend}`;
}

const bigLine = ({ g, h, a }) => `<p><b>${esc(g.homeShort)}</b> (${ordinal(h)}) vs <b>${esc(g.awayShort)}</b> (${ordinal(a)})</p>`;
export function overview(day, games, tables) {
  const list = games.filter((g) => !off(g)), big = bigGame(list, tables);
  const lines = ALL_COMPS.map((l) => list.filter((g) => g.league === l)).filter((x) => x.length)
    .map((x) => `<b>${generalName(x[0].league)}</b>: ${n(x.length, 'game')} (${x.length > 1 ? 'first at ' : ''}${hhmm(Math.min(...x.map((g) => g.kickoff)))})`);
  return `<h3>📅 ${longDay(day)}</h3><p>${n(list.length, 'game')} today</p>${ul(lines)}`
    + (big ? `<h4>🔥 Big game</h4>${bigLine(big)}${ul([`🕒 ${hhmm(big.g.kickoff)}`])}` : '') + ZONE;
}

const goals = (g) => g.details.filter((d) => d.goal);
const scoreExtra = (g) => (g.pen ? ` (${g.pen[0]}–${g.pen[1]} pens)` : /FINAL_AET/i.test(g.name || '') ? ' (AET)' : '');
export function nightResults(league, day, games, table, nextRounds = {}, opts = {}) {
  const cupSlugs = [...new Set(games.filter((g) => g.league !== league && isCup(g.league)).map((g) => g.league))];
  const nonCup = games.filter((g) => !cupSlugs.includes(g.league));
  const results = (list) => ul(list.map((g) => (off(g) ? `${esc(g.homeShort)} v ${esc(g.awayShort)}: not played` : resultLine(g, opts) + scoreExtra(g))));
  const scorerList = (list) => {
    const items = list.filter((g) => played(g) && goals(g).length).map((g) => `<p><b>${esc(g.homeShort)} ${g.homeScore}–${g.awayScore} ${esc(g.awayShort)}</b>${scoreExtra(g)}</p>${ul(goals(g).map((d) => `${icon('goal', opts.icons)} ${esc(d.d)} <b>${esc(d.t === 'home' ? g.homeShort : g.awayShort)}</b>: ${esc(scorer({ ...d, name: d.name }, opts)).replace(/&lt;(\/?tg-emoji[^&]*)&gt;/g, '<$1>')}`))}`);
    return items.length ? `<details><summary>Scorers</summary>${items.join('')}</details>` : '';
  };
  const hasLeaguePlayed = nonCup.some((g) => g.league === league && played(g));
  const tableBlock = table?.length && hasLeaguePlayed ? `<h4>📊 Table</h4>${tableHtml(table, league)}` : '';
  const heading = (slug) => (slug === league ? '' : `<h4>${compLabel(slug) || compName(slug)}</h4>`);
  const mainBlock = byComp(nonCup, league).map((x) => `${heading(x.slug)}${results(x.games)}${scorerList(x.games)}${x.slug === league ? tableBlock : ''}`);
  const nextBlock = (slug) => {
    const nr = nextRounds[slug];
    if (!nr?.name) return '';
    const when = nr.detail && `🗓 ${esc(nr.detail)}`, ties = (nr.games || []).map((g) => `${esc(g.homeShort)} vs ${esc(g.awayShort)}`);
    if (!ties.length) return `<p><b>${esc(nr.name)} next</b></p>${ul([when])}`;
    const head = `<p><b>Next: ${esc(nr.name)}</b></p>`;
    return ties.length > 8 ? `${head}${ul([when])}<details><summary>Draw (${ties.length} ties)</summary>${ul(ties)}</details>` : head + ul([when, ...ties]);
  };
  const cupBlocks = cupSlugs.map((slug) => {
    const list = games.filter((g) => g.league === slug);
    return `${heading(slug)}${results(list)}${scorerList(list)}${nextBlock(slug)}`;
  });
  return `<h3>🌙 ${topicTitle(league)} results</h3><p>${shortDay(day)}</p>${[...mainBlock, ...cupBlocks].join(BLANK)}`;
}

// Removes a league table block from night-results HTML if a guard catches one on a cup-only night.
export const stripTable = (html) => String(html || '').replace(/<h4>📊 Table<\/h4>[\s\S]*?(?=(?:<p>\u200b<\/p>)?<h4>|$)/, '');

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

export function dayResults(day, games, opts = {}) {
  const done = games.filter(played), total = done.reduce((a, g) => a + g.homeScore + g.awayScore, 0);
  const line = (g) => (off(g) ? `${esc(g.homeShort)} v ${esc(g.awayShort)}: not played` : `${resultLine(g, opts)}${finished(g) ? scoreExtra(g) : ` (still playing, ${esc(g.display)})`}`);
  const groups = ALL_COMPS.map((l) => games.filter((g) => g.league === l)).filter((x) => x.length)
    .map((x) => `<h4>${generalName(x[0].league)}</h4>${ul(x.map(line))}`).join(BLANK);
  const margin = (g) => Math.abs(g.homeScore - g.awayScore), best = Math.max(0, ...done.map(margin));
  // A one-goal win is not worth a headline. Equal margins: the match with more goals.
  const win = best >= 2 && done.filter((g) => margin(g) === best).sort((a, b) => b.homeScore + b.awayScore - a.homeScore - a.awayScore)[0];
  const by = new Map();
  for (const g of done) for (const d of goals(g)) if (!d.og && d.id) { const k = `${g.id}:${d.id}`; by.set(k, { name: d.name, team: d.t === 'home' ? g.homeShort : g.awayShort, c: (by.get(k)?.c || 0) + 1 }); }
  const most = Math.max(0, ...[...by.values()].map((x) => x.c)), top = most >= 2 ? [...by.values()].filter((x) => x.c === most) : [];
  return `<h3>🌙 Results: ${shortDay(day)}</h3>${ul([n(games.filter((g) => !off(g)).length, 'game'), n(total, 'goal')])}${groups}`
    + (win ? `<p>⭐ <b>Biggest win:</b> ${score(win)}</p>` : '')
    + (top.length ? `<p>⚽ <b>Top ${top.length > 1 ? 'scorers' : 'scorer'} of the day:</b> ${top.map((x) => `${esc(x.name)} (${esc(x.team)})`).join(', ')}, ${most} goals${top.length > 1 ? ' each' : ''}</p>` : '');
}

// leagues: [{ league, table, scorers, assists, next }], extras: [{ league, games }] for cups/UEFA/intl.
export function roundUp(leagues, extras = [], opts = {}) {
  const names = (l) => (l.names.length > 3 ? `${l.names.length} players` : l.names.map(esc).join(', '));
  const more = (x) => (x.games.length > 12 ? `… and ${x.games.length - 12} more` : null);
  const extraBlock = extras.map((x) => `<h4>${generalName(x.league)}</h4>${ul([...x.games.slice(0, 12).map((g) => `${score(g)}${scoreExtra(g)}`), more(x)])}`).join('');
  const next = leagues.flatMap((x) => x.next).sort((p, q) => p.g.kickoff - q.g.kickoff);
  return `<h3>🗓 Weekend round-up</h3>${leagues.map((x) => {
    const [a, b] = x.table, gap = a.pts - b.pts;
    return `<h4>${LEAGUE_NAMES[x.league]}</h4>${ul([`${icon('gold_medal', opts.icons)} ${esc(a.name)}, ${n(a.pts, 'point')} (${gap ? `${gap} ahead of` : 'level with'} ${esc(b.name)})`,
      x.scorers && `${icon('goal', opts.icons)} Most goals: ${names(x.scorers)}, ${x.scorers.value}`, x.assists && `${icon('assist', opts.icons)} Most assists: ${names(x.assists)}, ${x.assists.value}`])}`;
  }).join('')}${extraBlock}` + (next.length ? `<h4>🔥 Next big games</h4>${next.map((x) => bigLine(x) + ul([`🕒 ${kickoffDay(x.g.kickoff)}, ${hhmm(x.g.kickoff)}`])).join('')}${ZONE}` : '');
}

export function pollPayload(big) {
  const { g, h, a } = big;
  const question = `📊 Who wins?\n${g.homeShort} (${ordinal(h)}) vs ${g.awayShort} (${ordinal(a)})\n${generalName(g.league)}`.slice(0, 290);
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
    ? `✅ ${label}\n${pct}% got it right (${total} vote${total === 1 ? '' : 's'})`
    : `✅ ${label} (no votes)`;
  return { text, winIndex, total, pct };
}
