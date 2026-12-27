// Every message text, as HTML: ordinary messages use Telegram's HTML parse mode, rich ones its rich HTML. Escape every name.
// A match shows ESPN's short team names; the full names stay in m.home and m.away.
// Layout (approved 22 December 2026): one main fact per line, the most important one first, because a phone notification shows
// only the start. Brackets hold short extras of that fact (aggregate, penalties, "own goal"). A score is one fact. Never join
// facts with " | ", " · " or " — ", and never separate them with <br> in a rich message. test/style.mjs checks every type.
import { knownCode, newCode } from './codes.js';
import { ALL_COMPS, compLabel, compName, compOf, generalName } from './competitions.js';
import { badgePair, withBadgePair, withFlag } from './badges.js';
import { icon } from './icons.js';
export const LEAGUE_NAMES = { 'eng.1': 'Premier League', 'esp.1': 'La Liga', 'ita.1': 'Serie A', 'ger.1': 'Bundesliga', 'fra.1': 'Ligue 1' };
const MAX_PLAIN = 900; // above this, team names become short codes
export const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const DAR = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Dar_es_Salaam', hour: '2-digit', minute: '2-digit' });
export const LATE = '⏪ '; // ESPN published it late: it is older than what was already shown
const labelOf = (m) => compLabel(m.league);
const compLine = (m) => { const l = labelOf(m); return l ? `\n${esc(l)}` : ''; }; // cups, UEFA and internationals: the last line
const displayComp = (m) => labelOf(m) || compName(m.league);
const aggText = (m) => (m.state?.leg === 2 && m.state?.agg ? ` (agg ${m.state.agg[0]}–${m.state.agg[1]})` : '');
const replayText = (m) => (m.state?.round && /replay/i.test(m.state.round) ? ' (Replay)' : '');
// Puts the late sign on a finished text: after the heading tag of a rich message, on every line of key moments, else in front.
export function markLate(text, kind) {
  if (kind === 'moments') return text.split('\n').map((l, i) => (i && !isLabel(l) && !/^\S+ ⏪ /.test(l) ? l.replace(' ', ` ${LATE}`) : l)).join('\n');
  return text.replace(/^(<h3>)?(?:⏪ )?/, `$1${LATE}`);
}
export const teamName = (m, t) => m[`${t}_short`] || m[t];
const teamLabel = (m, t) => esc(withFlag(m.league, teamName(m, t)));
// The same match with short codes as names, for messages that get too long.
const coded = (m) => ({ ...m, home_short: tableCode(m, 'home'), away_short: tableCode(m, 'away') });
const title = (m, h = m.home_score, a = m.away_score) => `${teamLabel(m, 'home')} ${h}–${a} ${teamLabel(m, 'away')}`;
// Position in the match, for sorting. ESPN's own clock stops at 45 and 90 in stoppage time, so the shown minute counts:
// 45'+2' = 4502, 46' = 4600. Something from the half-time break (second period, still at 45') comes after all first-half stoppage time.
export const HALF = 4598;
export function order(x) {
  const k = /^(\d+)'?(?:\+(\d+))?/.exec(x.d || '');
  const at = k ? k[1] * 100 + Math.min(Number(k[2] || 0), 90) : Math.ceil((x.v || 0) / 60) * 100;
  return x.p >= 2 && at <= HALF ? HALF + 1 : at;
}

export function scorer(g, opts = {}) {
  if (!g.name) return 'scorer to be confirmed';
  const extra = [g.og ? 'own goal' : g.pen ? 'penalty' : g.how, g.as && `${icon('assist', opts.icons)} ${g.as}`].filter(Boolean);
  return g.name + (extra.length ? ` (${extra.join(', ')})` : '');
}
const gap = (m, opts) => (opts.badges && badgePair(m.league, m.home_id, m.away_id, opts.disabledBadges) ? '\n' : '');
export const kickoff = (m, opts = {}) => `${icon('kickoff', opts.icons)} KICK-OFF:${gap(m, opts) ? `\n\n${withBadgePair(m.league, m.home_id, m.away_id, `${teamLabel(m, 'home')} vs ${teamLabel(m, 'away')}`, opts.badges, opts.disabledBadges)}\n` : ` ${teamLabel(m, 'home')} vs ${teamLabel(m, 'away')}`}${aggText(m)}${replayText(m)}${m.venue ? `\n${icon('stadium', opts.icons)} ${esc(m.venue)}` : ''}${compLine(m)}`;
export function goal(m, g, opts = {}) {
  const [h, a] = g.s.map((x, i) => (g.t === ['home', 'away'][i] ? `<b>${x}</b>` : x));
  const sp = gap(m, opts);
  const text = `<b>${icon('goal', opts.icons)} GOAL! ${teamLabel(m, g.t)}</b>\n${sp}${withBadgePair(m.league, m.home_id, m.away_id, title(m, h, a), opts.badges, opts.disabledBadges)}${aggText(m)}${sp}\n${g.d} ${esc(scorer({ ...g, as: null }, opts))}${g.as ? `\n${icon('assist', opts.icons)} ${esc(g.as)}` : ''}${compLine(m)}`;
  return g.off ? `<s>${text}</s>\n${g.why === 'var' ? icon('no_goal', opts.icons) : '❌'} ${g.why === 'var' ? 'Ruled out by VAR' : 'Goal removed'}` : text;
}
export const goalOff = (m, g, opts = {}) => `${g.why === 'var' ? icon('no_goal', opts.icons) : '🚫'} ${g.why === 'var' ? 'NO GOAL!' : 'Score corrected:'} ${title(m, g.o[0], g.o[1])}\n${g.d} ${g.name ? `${esc(g.name)}'s goal` : 'The goal'} ${g.why === 'var' ? 'is ruled out after a VAR review' : 'has been removed'}${compLine(m)}`;
export const red = (m, r, opts = {}) => {
  const sp = gap(m, opts);
  const lead = r.off ? '↩️ Red card cancelled:' : `${r.sy ? icon('second_yellow', opts.icons) : icon('red', opts.icons)} RED CARD!`;
  return `${lead} ${teamLabel(m, r.t)}\n${sp}${withBadgePair(m.league, m.home_id, m.away_id, title(m, r.s[0], r.s[1]), opts.badges, opts.disabledBadges)}${sp}\n${r.d} ${esc(r.name || 'Player to be confirmed')}${r.sy && !r.off ? ' (second yellow)' : ''}${r.var && !r.off ? `\n${icon('var_decision', opts.icons)} Upgraded to red after a VAR review` : ''}${compLine(m)}`;
};
export const redOff = (m, r) => `↩️ ${r.d} ${esc(r.name || 'The player')}'s red card has been cancelled\n${title(m)}${compLine(m)}`;
export const etStart = (m, opts = {}) => `${icon('extra_time', opts.icons)} EXTRA TIME: ${title(m)}${aggText(m)}${compLine(m)}`;
export const etHalfTime = (m) => `⏸ Extra time HT: ${title(m)}${aggText(m)}${compLine(m)}`;
export const penStart = (m) => `🎯 PENALTY SHOOTOUT: ${title(m)}${aggText(m)}${compLine(m)}`;
export const penKick = (m, k, score, opts = {}) => `🎯 ${k.ok ? `${icon('pen_scored', opts.icons)} SCORED` : `${icon('pen_missed', opts.icons)} MISSED`}: ${esc(k.name || 'Player')} (${esc(teamName(m, k.t))})\nPenalties: ${esc(teamName(m, 'home'))} <b>${score[0]}–${score[1]}</b> ${esc(teamName(m, 'away'))}${k.n ? `\nKick ${k.n}${k.n > 5 ? ' (sudden death)' : ''}` : ''}${compLine(m)}`;

const num = (x) => (x == null ? null : Number(x));
export function compactStats(stats) {
  if (!stats.home || !stats.away || stats.home.possessionPct == null) return null;
  const row = (label, key) => (stats.home[key] == null || stats.away[key] == null ? null : [label, num(stats.home[key]), num(stats.away[key])]);
  return [row('Possession %', 'possessionPct'), row('Shots', 'totalShots'), row('On target', 'shotsOnTarget'), row('Corners', 'wonCorners'),
    row('Fouls', 'foulsCommitted'), row('Offsides', 'offsides'), row('Saves', 'saves'), row('Yellow cards', 'yellowCards'), row('Red cards', 'redCards')].filter(Boolean);
}
// Table headers are 3-character codes, so both columns have the same width on a phone. A team that is not in the code
// map uses the code from its league table, saved in the match before kick-off.
export function tableCode(m, t) {
  const country = compOf(m.league)?.country;
  const of = (x) => knownCode(m.league, m[`${x}_id`]) || (country && knownCode(country, m[`${x}_id`])) || m.state?.codes?.[x], other = t === 'home' ? 'away' : 'home';
  return of(t) || newCode(m[`${t}_code`], teamName(m, t), new Set([of(other) || (t === 'away' && tableCode(m, 'home'))]));
}
const table = (m, rows) => `<table bordered compact><tr><th align="center">${esc(tableCode(m, 'home'))}</th><th></th><th align="center">${esc(tableCode(m, 'away'))}</th></tr>${rows.map(([l, x, y]) => `<tr><td align="center">${x}</td><td align="center">${l}</td><td align="center">${y}</td></tr>`).join('')}</table>`;
const goalLine = (m, g, opts = {}) => [order(g), `<li>${icon('goal', opts.icons)} ${esc(g.d)} <b>${esc(teamName(m, g.t))}</b>: ${esc(scorer(g, opts)).replace(/&lt;(\/?tg-emoji[^&]*)&gt;/g, '<$1>')}</li>`];
const redLine = (m, r, opts = {}) => [order(r), `<li>${r.sy ? icon('second_yellow', opts.icons) : icon('red', opts.icons)} ${esc(r.d)} <b>${esc(teamName(m, r.t))}</b>: ${esc(r.name || 'Unknown')}</li>`];
// facts: finished lines that go first; lines: goals and cards, put in match order.
const list = (lines, facts = []) => { const all = [...facts.map((f) => `<li>${f}</li>`), ...lines.sort((a, b) => a[0] - b[0]).map((x) => x[1])]; return all.length ? `<ul>${all.join('')}</ul>` : ''; };
export function halfTime(m, S, opts = {}) {
  const goals = S.goals.filter((g) => !g.off && order(g) <= HALF).map((g) => goalLine(m, g, opts));
  return `<h3>${icon('halftime', opts.icons)} Half-time: ${withBadgePair(m.league, m.home_id, m.away_id, title(m, ...S.ht), opts.badges, opts.disabledBadges)}${aggText(m)}</h3><p>${displayComp(m)}${replayText(m)}</p>${list(goals)}${S.hst ? table(m, S.hst) : ''}`;
}
export function fullTime(m, S, opts = {}) {
  const items = [...S.goals.filter((g) => !g.off).map((g) => goalLine(m, g, opts)), ...S.reds.filter((r) => !r.off).map((r) => redLine(m, r, opts))];
  const hasPen = !!(S.pen && S.pen[0] !== S.pen[1]);
  const aet = S.aet || (S.et && !hasPen && !S.pen) ? ' (AET)' : '', facts = [];
  if (hasPen) facts.push(`🎯 <b>${esc(teamName(m, S.pen[0] > S.pen[1] ? 'home' : 'away'))}</b> won ${Math.max(...S.pen)}–${Math.min(...S.pen)} on penalties`);
  if ((S.et || S.aet) && S.ft90) facts.push(`After 90 minutes: ${S.ft90[0]}–${S.ft90[1]}`);
  if (S.ht) facts.push(`Half-time: ${S.ht[0]}–${S.ht[1]}`);
  let s = `<h3>${icon('fulltime', opts.icons)} Full-time${aet}: ${withBadgePair(m.league, m.home_id, m.away_id, title(m), opts.badges, opts.disabledBadges)}${aggText(m)}</h3><p>${displayComp(m)}${replayText(m)}</p>${list(items, facts)}`;
  if (S.st) {
    s += table(m, S.st.slice(0, 4));
    if (S.st.length > 4) s += `<details><summary>More stats</summary>${table(m, S.st.slice(4))}</details>`;
  }
  return s;
}
const LINE = (pos) => (pos === 'G' ? 0 : /^(CD|LB|RB|D|SW|LWB|RWB)/.test(pos) ? 1 : /^(CM|DM|AM|LM|RM|M)/.test(pos) ? 2 : 3);
export function lineups(m, rosters) {
  const block = (t) => {
    const r = rosters[t];
    const groups = [[], [], [], []];
    for (const p of r.starters) groups[LINE(p.pos)].push(p.name);
    return `<h4>${esc(teamName(m, t))}${r.formation ? ` (${esc(r.formation)})` : ''}</h4><ul>${['🧤 <b>Goalkeeper</b>', '🛡 <b>Defence</b>', '⚙️ <b>Midfield</b>', '🎯 <b>Attack</b>'].map((e, i) => (groups[i].length ? `<li>${e}: ${esc(groups[i].join(', '))}</li>` : '')).join('')}</ul>`
      + (r.subs.length ? `<details><summary>Substitutes</summary>${esc(r.subs.map((p) => p.name).join(', '))}</details>` : '');
  };
  return `<h3>📋 Line-ups: ${esc(teamName(m, 'home'))} v ${esc(teamName(m, 'away'))}</h3><ul><li>${displayComp(m)}${replayText(m)}</li><li>🕒 ${DAR.format(new Date(m.kickoff_utc * 1000))} EAT</li></ul>${block('home')}${block('away')}`;
}
export const notice = (m, what) => `⚠️ ${what}: ${esc(teamName(m, 'home'))} v ${esc(teamName(m, 'away'))}${compLine(m)}`;
// The first line of a key-moments message. A cup or UEFA match has its competition on the second line.
export const momentsHeader = (m, score) => `<b>🎙 ${title(m, ...score)}${aggText(m)}</b>`;
const LABELS = new Set(ALL_COMPS.map(compLabel).filter(Boolean).map(esc)), isLabel = (line) => LABELS.has(line);
// A VAR decision for the main topic. x.text gives "🖥 VAR: ...".
const varIconKey = (txt) => (/\bchecking\b/i.test(txt) ? 'var_check' : /\b(cancel|cancelled|canceled|ruled out|no goal|overturned|no penalty|no red card|disallowed)\b/i.test(txt) ? 'var_cancelled' : 'var_decision');
export const varNote = (m, x, score, late, opts = {}) => {
  const raw = x.text(m), sp = gap(m, opts);
  const body = esc(raw).replace(/^🖥/, icon(varIconKey(raw), opts.icons));
  return `${late ? LATE : ''}<b>${body}</b>\n${sp}${withBadgePair(m.league, m.home_id, m.away_id, title(m, ...score), opts.badges, opts.disabledBadges)}${aggText(m)}${sp}\n⏱ ${x.d}${compLine(m)}`;
};
// One bold header per message, then one line per moment (several substitutions at once: a line each). Each moment's text is a
// function of the match, so it can use short codes.
export function moments(m, list, score) {
  const make = (x) => [momentsHeader(x, score) + compLine(x), ...list.flatMap((k) => [k.text(x)].flat().map((t) => `${k.d} ${k.late ? LATE : ''}${esc(t)}`))].join('\n');
  const full = make(m);
  return full.length > MAX_PLAIN ? make(coded(m)) : full;
}
// The moments of a message without its header and competition line.
export const momentLines = (text) => text.split('\n').slice(1).filter((l) => !isLabel(l));
// How many moments a message holds: the substitutions of one team in one minute count once, as they always did.
export const countMoments = (text) => new Set(momentLines(text).map((l, i) => /^\S+ (?:⏪ )?🔄 [^:]+:/.exec(l)?.[0] ?? i)).size;
// Joins two waiting messages of one match under the newer header.
export const joinMoments = (a, b) => { const l = b.split('\n'), top = isLabel(l[1]) ? 2 : 1; return [...l.slice(0, top), ...momentLines(a), ...l.slice(top)].join('\n'); };
// Messages from before 22 December 2026 have the competition inside the header: it moves to its own line.
export function newHeader(text, header) {
  const [first, ...rest] = text.split('\n'), old = /^<b>🎙 (.+?) \| /.exec(first)?.[1];
  return [header, ...(old && isLabel(old) && !isLabel(rest[0]) ? [old] : []), ...rest].join('\n');
}

// Big moments for the General topic. x is the goal or red card behind it, S the engine's memory of the match.
export function big(m, S, type, x, opts = {}) {
  const name = (t) => esc(teamName(m, t)), league = generalName(m.league), sp = gap(m, opts);
  const matchLine = (h = m.home_score, a = m.away_score) => `${sp}${withBadgePair(m.league, m.home_id, m.away_id, title(m, h, a), opts.badges, opts.disabledBadges)}${sp}`;
  if (type === 'upset') {
    const other = x.t === 'home' ? 'away' : 'home';
    const pen = S.pen && S.pen[0] !== S.pen[1] ? ` (${Math.max(...S.pen)}–${Math.min(...S.pen)} on pens)` : '';
    return `<b>${icon('fire', opts.icons)} Cup upset! ${name(x.t)} knock out ${name(other)}!</b>\n${sp}Full-time: ${withBadgePair(m.league, m.home_id, m.away_id, title(m), opts.badges, opts.disabledBadges)}${aggText(m)}${pen}${sp}\n${league}`;
  }
  if (type === 'shootout') {
    const hi = Math.max(...S.pen), lo = Math.min(...S.pen);
    return `<b>${icon('fire', opts.icons)} Shootout drama! ${name(x.t)} win ${hi}–${lo} on penalties!</b>\n${matchLine()}\n${league}`;
  }
  if (type === 'leader' || type === 'comeback') {
    const score = [m.home_score, m.away_score], diff = x.t === 'home' ? score[0] - score[1] : score[1] - score[0];
    const what = type === 'leader' ? (diff < 0 ? `Leaders ${name(x.t)} lose!` : `Leaders ${name(x.t)} are held!`)
      : `Comeback! ${name(x.t)} ${diff > 0 ? 'win' : 'draw'} from ${x.down[0]}–${x.down[1]} down`;
    return `<b>${icon('fire', opts.icons)} ${what}</b>\n${sp}Full-time: ${withBadgePair(m.league, m.home_id, m.away_id, title(m), opts.badges, opts.disabledBadges)}${sp}\n${league}`;
  }
  const s = x.s, bold = s.map((n, i) => (x.t === ['home', 'away'][i] && type !== 'red' ? `<b>${n}</b>` : n));
  const head = { late: `Late goal! ${name(x.t)} go ahead`, equaliser: `Late equaliser for ${name(x.t)}!`, hat: `Hat-trick! ${esc(x.name || '')}`, red: `Red card in a big game! ${name(x.t)} down to ten` }[type];
  const text = `<b>${icon('fire', opts.icons)} ${head}</b>\n${matchLine(...bold)}\n${x.d} ${type === 'red' ? `${icon('red', opts.icons)} ${esc(x.name || 'Player to be confirmed')}` : `${icon('goal', opts.icons)} ${esc(scorer({ ...x, as: null }, opts))}`}\n${league}`;
  return x.off ? `<s>${text}</s>\n${type === 'red' ? '↩️' : x.why === 'var' ? icon('no_goal', opts.icons) : '❌'} ${type === 'red' ? 'Red card cancelled' : x.why === 'var' ? 'Ruled out by VAR' : 'Goal removed'}` : text;
}

// The live scores board. games: rows of matches, clocks: current minute by match ID.
const DAY = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', weekday: 'short', day: 'numeric', month: 'short' });
export const kickoffDay = (sec) => DAY.format(new Date(sec * 1000)).replace(',', '');
export const hhmm = (sec) => DAR.format(new Date(sec * 1000));
export function board(games, clocks, now, opts = {}) {
  const over = games.every((g) => ['ft', 'done', 'off'].includes(g.status));
  const useCodes = (g) => opts.badges && !!badgePair(g.league, g.home_id, g.away_id, opts.disabledBadges);
  const label = (g, h, a) => {
    const inner = useCodes(g) ? `${esc(tableCode(g, 'home'))} ${h}–${a} ${esc(tableCode(g, 'away'))}` : title(g, h, a);
    return withBadgePair(g.league, g.home_id, g.away_id, inner, opts.badges, opts.disabledBadges);
  };
  const line = (g) => {
    if (g.status === 'pre') return `${hhmm(g.kickoff_utc)} ${esc(teamName(g, 'home'))} v ${esc(teamName(g, 'away'))}`;
    if (g.status === 'off') return `${esc(teamName(g, 'home'))} v ${esc(teamName(g, 'away'))}: not played`;
    const st = typeof g.state === 'string' ? JSON.parse(g.state || '{}') : (g.state || {});
    const fin = st.pen && st.pen[0] !== st.pen[1] ? ` (${st.pen[0]}–${st.pen[1]} pens)` : st.aet ? ' (AET)' : over ? '' : ' (FT)';
    const state = g.status === 'ht' ? ' (HT)' : g.status === 'live' ? ` (${clocks[g.event_id] || g.clock || 'live'})` : fin;
    return `${label(g, g.home_score, g.away_score)}${state}`;
  };
  return { over, text: [`<b>${over ? '🏁 Final scores' : '🔴 Live scores'}</b>\n${kickoffDay(now)}`,
    ...ALL_COMPS.filter((l) => games.some((g) => g.league === l)).map((l) => `\n<b>${generalName(l)}</b>\n\n${games.filter((g) => g.league === l).map(line).join('\n')}`)].join('\n') };
}
