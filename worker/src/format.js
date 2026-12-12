// Every message text, as HTML: ordinary messages use Telegram's HTML parse mode, rich ones its rich HTML. Escape every name.
// A match shows ESPN's short team names; the full names stay in m.home and m.away.
export const LEAGUE_NAMES = { 'eng.1': 'Premier League', 'esp.1': 'La Liga', 'ita.1': 'Serie A', 'ger.1': 'Bundesliga', 'fra.1': 'Ligue 1' };
const MAX_PLAIN = 900; // above this, team names become short codes
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const DAR = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Dar_es_Salaam', hour: '2-digit', minute: '2-digit' });
export const teamName = (m, t) => m[`${t}_short`] || m[t];
// The same match with short codes as names, for messages that get too long.
const coded = (m) => ({ ...m, home_short: m.home_code || m.home_short, away_short: m.away_code || m.away_short });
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
export const kickoff = (m) => `🟢 KICK-OFF | ${esc(teamName(m, 'home'))} vs ${esc(teamName(m, 'away'))}${m.venue ? ` · ${esc(m.venue)}` : ''}`;
export function goal(m, g) {
  const [h, a] = g.s.map((x, i) => (g.t === ['home', 'away'][i] ? `<b>${x}</b>` : x));
  const text = `<b>⚽ GOAL! ${esc(teamName(m, g.t))}</b>\n${title(m, h, a)}\n${g.d} ${esc(scorer({ ...g, as: null }))}${g.as ? `\n🅰️ ${esc(g.as)}` : ''}`;
  return g.off ? `<s>${text}</s>\n❌ ${g.why === 'var' ? 'Ruled out by VAR' : 'Goal removed'}` : text;
}
export const goalOff = (m, g) => (g.why === 'var'
  ? `🚫 NO GOAL! ${title(m, g.o[0], g.o[1])} | ${g.d} ${g.name ? `${esc(g.name)}'s goal` : 'The goal'} is ruled out after a VAR review`
  : `🚫 Score corrected: ${title(m, g.o[0], g.o[1])} | ${g.d} ${g.name ? `${esc(g.name)}'s goal` : 'The goal'} has been removed`);
export function red(m, r) {
  const who = `${esc(r.name || 'Player to be confirmed')} (${esc(teamName(m, r.t))})`;
  if (r.off) return `↩️ Red card cancelled: ${title(m, r.s[0], r.s[1])} | ${r.d} ${who}`;
  return `🟥 RED CARD! ${title(m, r.s[0], r.s[1])} | ${r.d} ${who}${r.sy ? ', second yellow' : ''}${r.var ? '\n🖥 Upgraded to red after a VAR review' : ''}`;
}
export const redOff = (m, r) => `↩️ ${title(m)} | ${r.d} ${esc(r.name || 'The player')}'s red card has been cancelled`;

const num = (x) => (x == null ? null : Number(x));
export function compactStats(stats) {
  if (!stats.home || !stats.away || stats.home.possessionPct == null) return null;
  const row = (label, key) => (stats.home[key] == null || stats.away[key] == null ? null : [label, num(stats.home[key]), num(stats.away[key])]);
  return [row('Possession %', 'possessionPct'), row('Shots', 'totalShots'), row('On target', 'shotsOnTarget'), row('Corners', 'wonCorners'),
    row('Fouls', 'foulsCommitted'), row('Offsides', 'offsides'), row('Saves', 'saves'), row('Yellow cards', 'yellowCards'), row('Red cards', 'redCards')].filter(Boolean);
}
// Table headers are 3-letter codes, so both columns have the same width on a phone.
export function tableCode(m, t) {
  const code = m[`${t}_code`] || '';
  return /^\p{L}{3}$/u.test(code) ? code.toUpperCase() : teamName(m, t).replace(/[^\p{L}]/gu, '').slice(0, 3).toUpperCase();
}
const table = (m, list) => `<table bordered compact><tr><th align="center">${esc(tableCode(m, 'home'))}</th><th></th><th align="center">${esc(tableCode(m, 'away'))}</th></tr>${list.map(([l, x, y]) => `<tr><td align="center">${x}</td><td align="center">${l}</td><td align="center">${y}</td></tr>`).join('')}</table>`;
const goalLine = (m, g) => [order(g), `<li>⚽ ${esc(g.d)} <b>${esc(teamName(m, g.t))}</b>: ${esc(scorer(g))}</li>`];
const redLine = (m, r) => [order(r), `<li>🟥 ${esc(r.d)} <b>${esc(teamName(m, r.t))}</b>: ${esc(r.name || 'Unknown')}</li>`];
const inOrder = (lines) => (lines.length ? `<ul>${lines.sort((a, b) => a[0] - b[0]).map((x) => x[1]).join('')}</ul>` : '');
export function halfTime(m, S) {
  const goals = S.goals.filter((g) => !g.off && order(g) <= HALF).map((g) => goalLine(m, g));
  return `<h3>⏸ Half-time: ${title(m, ...S.ht)}</h3><p>${LEAGUE_NAMES[m.league]}</p>${inOrder(goals)}${S.hst ? table(m, S.hst) : ''}`;
}
export function fullTime(m, S) {
  const items = [...S.goals.filter((g) => !g.off).map((g) => goalLine(m, g)), ...S.reds.filter((r) => !r.off).map((r) => redLine(m, r))];
  let s = `<h3>🏁 Full-time: ${title(m)}</h3><p>${LEAGUE_NAMES[m.league]}${S.ht ? ` | Half-time ${S.ht[0]}–${S.ht[1]}` : ''}</p>${inOrder(items)}`;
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
  return `<h3>📋 Line-ups: ${esc(teamName(m, 'home'))} v ${esc(teamName(m, 'away'))}</h3><p>${LEAGUE_NAMES[m.league]} | Kick-off ${DAR.format(new Date(m.kickoff_utc * 1000))} EAT</p>${block('home')}${block('away')}`;
}
export const notice = (m, what) => `⚠️ ${esc(teamName(m, 'home'))} v ${esc(teamName(m, 'away'))} | ${what}`;
// One bold header per message, then one line per moment. Each moment's text is a function of the match, so it can use short codes.
export function moments(m, list, score) {
  const make = (x) => [`<b>🎙 ${title(x, ...score)}</b>`, ...list.map((k) => `${k.d} ${esc(k.text(x))}`)].join('\n');
  const full = make(m);
  return full.length > MAX_PLAIN ? make(coded(m)) : full;
}
// Joins two waiting messages of one match under the newer header.
export const joinMoments = (a, b) => b.replace('\n', a.slice(a.indexOf('\n')).replace(/\$/g, '$$$$') + '\n');
