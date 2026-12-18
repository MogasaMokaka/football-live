// Every message text, as HTML: ordinary messages use Telegram's HTML parse mode, rich ones its rich HTML. Escape every name.
// A match shows ESPN's short team names; the full names stay in m.home and m.away.
import { knownCode, newCode } from './codes.js';
import { ALL_COMPS, compLabel, compName, compOf, generalName } from './competitions.js';
export const LEAGUE_NAMES = { 'eng.1': 'Premier League', 'esp.1': 'La Liga', 'ita.1': 'Serie A', 'ger.1': 'Bundesliga', 'fra.1': 'Ligue 1' };
const MAX_PLAIN = 900; // above this, team names become short codes
export const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const DAR = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Dar_es_Salaam', hour: '2-digit', minute: '2-digit' });
export const LATE = '⏪ '; // ESPN published it late: it is older than what was already shown
const labelOf = (m) => compLabel(m.league);
const prefix = (m) => { const l = labelOf(m); return l ? `${l} | ` : ''; };
const displayComp = (m) => labelOf(m) || compName(m.league);
const aggText = (m) => (m.state?.leg === 2 && m.state?.agg ? ` (agg ${m.state.agg[0]}–${m.state.agg[1]})` : '');
const replayText = (m) => (m.state?.round && /replay/i.test(m.state.round) ? ' (Replay)' : '');
// Puts the late sign on a finished text: after the heading tag of a rich message, on every line of key moments, else in front.
export function markLate(text, kind) {
  if (kind === 'moments') return text.split('\n').map((l, i) => (i && !/^\S+ ⏪ /.test(l) ? l.replace(' ', ` ${LATE}`) : l)).join('\n');
  return text.replace(/^(<h3>)?(?:⏪ )?/, `$1${LATE}`);
}
export const teamName = (m, t) => m[`${t}_short`] || m[t];
// The same match with short codes as names, for messages that get too long.
const coded = (m) => ({ ...m, home_short: tableCode(m, 'home'), away_short: tableCode(m, 'away') });
const title = (m, h = m.home_score, a = m.away_score) => `${esc(teamName(m, 'home'))} ${h}–${a} ${esc(teamName(m, 'away'))}`;
// Position in the match, for sorting. ESPN's own clock stops at 45 and 90 in stoppage time, so the shown minute counts:
// 45'+2' = 4502, 46' = 4600. Something from the half-time break (second period, still at 45') comes after all first-half stoppage time.
export const HALF = 4598;
export function order(x) {
  const k = /^(\d+)'?(?:\+(\d+))?/.exec(x.d || '');
  const at = k ? k[1] * 100 + Math.min(Number(k[2] || 0), 90) : Math.ceil((x.v || 0) / 60) * 100;
  return x.p >= 2 && at <= HALF ? HALF + 1 : at;
}

export function scorer(g) {
  if (!g.name) return 'scorer to be confirmed';
  const tag = g.og ? ' (own goal)' : g.pen ? ' (penalty)' : g.how ? ` (${g.how})` : '';
  return g.name + tag + (g.as ? `, assist: ${g.as}` : '');
}
export const kickoff = (m) => `🟢 KICK-OFF | ${prefix(m)}${esc(teamName(m, 'home'))} vs ${esc(teamName(m, 'away'))}${aggText(m)}${replayText(m)}${m.venue ? ` · ${esc(m.venue)}` : ''}`;
export function goal(m, g) {
  const [h, a] = g.s.map((x, i) => (g.t === ['home', 'away'][i] ? `<b>${x}</b>` : x));
  const text = `<b>⚽ GOAL! ${esc(teamName(m, g.t))}</b>\n${prefix(m)}${title(m, h, a)}${aggText(m)}\n${g.d} ${esc(scorer({ ...g, as: null }))}${g.as ? `\n🅰️ ${esc(g.as)}` : ''}`;
  return g.off ? `<s>${text}</s>\n❌ ${g.why === 'var' ? 'Ruled out by VAR' : 'Goal removed'}` : text;
}
export const goalOff = (m, g) => (g.why === 'var'
  ? `🚫 NO GOAL! ${prefix(m)}${title(m, g.o[0], g.o[1])} | ${g.d} ${g.name ? `${esc(g.name)}'s goal` : 'The goal'} is ruled out after a VAR review`
  : `🚫 Score corrected: ${prefix(m)}${title(m, g.o[0], g.o[1])} | ${g.d} ${g.name ? `${esc(g.name)}'s goal` : 'The goal'} has been removed`);
export function red(m, r) {
  const who = `${esc(r.name || 'Player to be confirmed')} (${esc(teamName(m, r.t))})`;
  if (r.off) return `↩️ Red card cancelled: ${prefix(m)}${title(m, r.s[0], r.s[1])} | ${r.d} ${who}`;
  return `🟥 RED CARD! ${prefix(m)}${title(m, r.s[0], r.s[1])} | ${r.d} ${who}${r.sy ? ', second yellow' : ''}${r.var ? '\n🖥 Upgraded to red after a VAR review' : ''}`;
}
export const redOff = (m, r) => `↩️ ${prefix(m)}${title(m)} | ${r.d} ${esc(r.name || 'The player')}'s red card has been cancelled`;
export const etStart = (m) => `⏱ EXTRA TIME | ${prefix(m)}${title(m)}${aggText(m)}`;
export const etHalfTime = (m) => `⏸ Extra time HT | ${prefix(m)}${title(m)}${aggText(m)}`;
export const penStart = (m) => `🎯 PENALTY SHOOTOUT | ${prefix(m)}${title(m)}${aggText(m)}`;
export const penKick = (m, k, score) => {
  const meta = [k.n ? `Kick ${k.n}` : null, k.n > 5 ? 'sudden death' : null].filter(Boolean).join(' · ');
  return `🎯 ${prefix(m)}${esc(k.name || 'Player')} (${esc(teamName(m, k.t))})${meta ? ` · ${meta}` : ''} — ${k.ok ? '✅ SCORED' : '❌ MISSED'}\nPenalties: ${esc(teamName(m, 'home'))} <b>${score[0]}–${score[1]}</b> ${esc(teamName(m, 'away'))}`;
};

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
const table = (m, list) => `<table bordered compact><tr><th align="center">${esc(tableCode(m, 'home'))}</th><th></th><th align="center">${esc(tableCode(m, 'away'))}</th></tr>${list.map(([l, x, y]) => `<tr><td align="center">${x}</td><td align="center">${l}</td><td align="center">${y}</td></tr>`).join('')}</table>`;
const goalLine = (m, g) => [order(g), `<li>⚽ ${esc(g.d)} <b>${esc(teamName(m, g.t))}</b>: ${esc(scorer(g))}</li>`];
const redLine = (m, r) => [order(r), `<li>🟥 ${esc(r.d)} <b>${esc(teamName(m, r.t))}</b>: ${esc(r.name || 'Unknown')}</li>`];
const inOrder = (lines) => (lines.length ? `<ul>${lines.sort((a, b) => a[0] - b[0]).map((x) => x[1]).join('')}</ul>` : '');
export function halfTime(m, S) {
  const goals = S.goals.filter((g) => !g.off && order(g) <= HALF).map((g) => goalLine(m, g));
  return `<h3>⏸ Half-time: ${title(m, ...S.ht)}</h3><p>${displayComp(m)}${aggText(m)}${replayText(m)}</p>${inOrder(goals)}${S.hst ? table(m, S.hst) : ''}`;
}
export function fullTime(m, S) {
  const items = [...S.goals.filter((g) => !g.off).map((g) => goalLine(m, g)), ...S.reds.filter((r) => !r.off).map((r) => redLine(m, r))];
  const aet = S.aet || (S.et && !S.pen) ? ' (AET)' : '';
  let penLine = '';
  if (S.pen && (S.pen[0] || S.pen[1])) {
    const hw = S.pen[0] >= S.pen[1], w = hw ? teamName(m, 'home') : teamName(m, 'away'), hi = Math.max(...S.pen), lo = Math.min(...S.pen);
    penLine = `<p>🎯 <b>${esc(w)}</b> won ${hi}–${lo} on penalties</p>`;
  }
  const after90 = (S.et || S.aet) && S.ft90 ? ` | ${S.ft90[0]}–${S.ft90[1]} after 90'` : '';
  let s = `<h3>🏁 Full-time${aet}: ${title(m)}</h3><p>${displayComp(m)}${S.ht ? ` | Half-time ${S.ht[0]}–${S.ht[1]}` : ''}${after90}${aggText(m)}${replayText(m)}</p>${penLine}${inOrder(items)}`;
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
    return `<h4>${esc(teamName(m, t))}${r.formation ? ` (${esc(r.formation)})` : ''}</h4><blockquote>${['🧤', '🛡', '⚙️', '🎯'].map((e, i) => (groups[i].length ? `${e} ${esc(groups[i].join(', '))}` : '')).filter(Boolean).join('<br>')}</blockquote>`
      + (r.subs.length ? `<details><summary>Substitutes</summary>${esc(r.subs.map((p) => p.name).join(', '))}</details>` : '');
  };
  return `<h3>📋 Line-ups: ${esc(teamName(m, 'home'))} v ${esc(teamName(m, 'away'))}</h3><p>${displayComp(m)}${replayText(m)} | Kick-off ${DAR.format(new Date(m.kickoff_utc * 1000))} EAT</p>${block('home')}${block('away')}`;
}
export const notice = (m, what) => `⚠️ ${prefix(m)}${esc(teamName(m, 'home'))} v ${esc(teamName(m, 'away'))} | ${what}`;
export const momentsHeader = (m, score) => `<b>🎙 ${prefix(m)}${title(m, ...score)}${aggText(m)}</b>`;
// A VAR decision for the main topic. x.text gives "🖥 VAR: ...".
export const varNote = (m, x, score, late) => `${late ? LATE : ''}<b>${prefix(m)}${esc(x.text(m))}</b>\n${title(m, ...score)}${aggText(m)} | ${x.d}`;
// One bold header per message, then one line per moment. Each moment's text is a function of the match, so it can use short codes.
export function moments(m, list, score) {
  const make = (x) => [momentsHeader(x, score), ...list.map((k) => `${k.d} ${k.late ? LATE : ''}${esc(k.text(x))}`)].join('\n');
  const full = make(m);
  return full.length > MAX_PLAIN ? make(coded(m)) : full;
}
// Joins two waiting messages of one match under the newer header.
export const joinMoments = (a, b) => b.replace('\n', a.slice(a.indexOf('\n')).replace(/\$/g, '$$$$') + '\n');
export const newHeader = (text, header) => [header, ...text.split('\n').slice(1)].join('\n');

// Big moments for the General topic. x is the goal or red card behind it, S the engine's memory of the match.
export function big(m, S, type, x) {
  const name = (t) => esc(teamName(m, t)), league = generalName(m.league);
  if (type === 'upset') {
    const other = x.t === 'home' ? 'away' : 'home';
    const pen = S.pen ? ` (${Math.max(...S.pen)}–${Math.min(...S.pen)} on pens)` : '';
    return `<b>🔥 Cup upset! ${name(x.t)} knock out ${name(other)}!</b>\nFull-time: ${title(m)}${pen}\n${league}`;
  }
  if (type === 'shootout') {
    const hi = Math.max(...S.pen), lo = Math.min(...S.pen);
    return `<b>🔥 Shootout drama! ${name(x.t)} win ${hi}–${lo} on penalties!</b>\n${title(m)}\n${league}`;
  }
  if (type === 'leader' || type === 'comeback') {
    const score = [m.home_score, m.away_score], diff = x.t === 'home' ? score[0] - score[1] : score[1] - score[0];
    const what = type === 'leader' ? (diff < 0 ? `Leaders ${name(x.t)} lose!` : `Leaders ${name(x.t)} are held!`)
      : `Comeback! ${name(x.t)} ${diff > 0 ? 'win' : 'draw'} from ${x.down[0]}–${x.down[1]} down`;
    return `<b>🔥 ${what}</b>\nFull-time: ${title(m)}\n${league}`;
  }
  const s = x.s, bold = s.map((n, i) => (x.t === ['home', 'away'][i] && type !== 'red' ? `<b>${n}</b>` : n));
  const head = { late: `Late goal! ${name(x.t)} go ahead`, equaliser: `Late equaliser for ${name(x.t)}!`, hat: `Hat-trick! ${esc(x.name || '')}`, red: `Red card in a big game! ${name(x.t)} down to ten` }[type];
  const text = `<b>🔥 ${head}</b>\n${title(m, ...bold)}\n${x.d} ${type === 'red' ? `🟥 ${esc(x.name || 'Player to be confirmed')}` : `⚽ ${esc(scorer({ ...x, as: null }))}`} | ${league}`;
  return x.off ? `<s>${text}</s>\n❌ ${type === 'red' ? 'Red card cancelled' : x.why === 'var' ? 'Ruled out by VAR' : 'Goal removed'}` : text;
}

// The live scores board. games: rows of matches, clocks: current minute by match ID.
const DAY = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', weekday: 'short', day: 'numeric', month: 'short' });
export const kickoffDay = (sec) => DAY.format(new Date(sec * 1000)).replace(',', '');
export const hhmm = (sec) => DAR.format(new Date(sec * 1000));
export function board(games, clocks, now) {
  const over = games.every((g) => ['ft', 'done', 'off'].includes(g.status));
  const line = (g) => {
    if (g.status === 'pre') return `${hhmm(g.kickoff_utc)} ${esc(teamName(g, 'home'))} v ${esc(teamName(g, 'away'))}`;
    if (g.status === 'off') return `${esc(teamName(g, 'home'))} v ${esc(teamName(g, 'away'))} · not played`;
    const st = typeof g.state === 'string' ? JSON.parse(g.state || '{}') : (g.state || {});
    const fin = st.pen ? ` · Pens (${st.pen[0]}–${st.pen[1]})` : st.aet ? ' · AET' : over ? '' : ' · FT';
    const state = g.status === 'ht' ? ' · HT' : g.status === 'live' ? ` · ${clocks[g.event_id] || g.clock || 'live'}` : fin;
    return `${title(g)}${state}`;
  };
  return { over, text: [`<b>${over ? '🏁 Final scores' : '🔴 Live scores'} · ${kickoffDay(now)}</b>`,
    ...ALL_COMPS.filter((l) => games.some((g) => g.league === l)).map((l) => `\n<b>${generalName(l)}</b>\n${games.filter((g) => g.league === l).map(line).join('\n')}`)].join('\n') };
}
