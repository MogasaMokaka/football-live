// Every message text. Plain messages are sent without a parse mode; rich ones are Telegram rich HTML.
export const LEAGUE_NAMES = { 'eng.1': 'Premier League', 'esp.1': 'La Liga', 'ita.1': 'Serie A', 'ger.1': 'Bundesliga', 'fra.1': 'Ligue 1' };
const MAX_PLAIN = 900; // above this, team names become short codes
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const DAR = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Dar_es_Salaam', hour: '2-digit', minute: '2-digit' });
export const teamName = (m, t) => (t === 'home' ? m.home : m.away);
const title = (m, h = m.home_score, a = m.away_score, short = false) =>
  `${short ? m.home_code || m.home : m.home} ${h}–${a} ${short ? m.away_code || m.away : m.away}`;

export function scorer(g) {
  if (!g.name) return 'scorer to be confirmed';
  const tag = g.og ? ' (own goal)' : g.pen ? ' (penalty)' : g.how ? ` (${g.how})` : '';
  return g.name + tag + (g.as ? `, assist: ${g.as}` : '');
}
export const kickoff = (m) => `🟢 Kick-off: ${title(m)} | ${m.clock || "1'"}`;
export function goal(m, g) {
  const score = title(m, g.s[0], g.s[1]);
  if (g.off) return `🚫 ${g.why === 'var' ? 'Ruled out by VAR' : 'Goal removed'}: ${title(m, g.o[0], g.o[1])} | ${g.d} ${g.name || 'Goal'} (${teamName(m, g.t)})`;
  return `⚽ GOAL! ${score} | ${g.d} ${scorer(g)}`;
}
export const goalOff = (m, g) => (g.why === 'var'
  ? `🚫 NO GOAL! ${title(m, g.o[0], g.o[1])} | ${g.d} ${g.name ? `${g.name}'s goal` : 'The goal'} is ruled out after a VAR review`
  : `🚫 Score corrected: ${title(m, g.o[0], g.o[1])} | ${g.d} ${g.name ? `${g.name}'s goal` : 'The goal'} has been removed`);
export function red(m, r) {
  const who = `${r.name || 'Player to be confirmed'} (${teamName(m, r.t)})`;
  if (r.off) return `↩️ Red card cancelled: ${title(m, r.s[0], r.s[1])} | ${r.d} ${who}`;
  return `🟥 RED CARD! ${title(m, r.s[0], r.s[1])} | ${r.d} ${who}${r.sy ? ', second yellow' : ''}`;
}
export const redOff = (m, r) => `↩️ ${title(m)} | ${r.d} ${r.name || 'The player'}'s red card has been cancelled`;

const num = (x) => (x == null ? null : Number(x));
export function compactStats(stats) {
  if (!stats.home || !stats.away || stats.home.possessionPct == null) return null;
  const row = (label, key) => (stats.home[key] == null || stats.away[key] == null ? null : [label, num(stats.home[key]), num(stats.away[key])]);
  return [row('Possession %', 'possessionPct'), row('Shots', 'totalShots'), row('On target', 'shotsOnTarget'), row('Corners', 'wonCorners'),
    row('Fouls', 'foulsCommitted'), row('Offsides', 'offsides'), row('Saves', 'saves'), row('Yellow cards', 'yellowCards'), row('Red cards', 'redCards')].filter(Boolean);
}
export function halfTime(m, h, a, st) {
  const line = `⏸ Half-time: ${title(m, h, a)} | HT`;
  if (!st) return line;
  return line + st.slice(0, 3).map(([l, x, y]) => `\n${l.replace(' %', '')}: ${x}${l.includes('%') ? '%' : ''} – ${y}${l.includes('%') ? '%' : ''}`).join('');
}
export function fullTime(m, S) {
  const goals = S.goals.filter((g) => !g.off).sort((a, b) => a.v - b.v || a.n - b.n);
  const reds = S.reds.filter((r) => !r.off);
  let s = `<h3>🏁 Full-time: ${esc(title(m))}</h3><p>${LEAGUE_NAMES[m.league]} | FT${S.ht ? ` | Half-time ${S.ht[0]}–${S.ht[1]}` : ''}</p>`;
  const items = [...goals.map((g) => `<li>⚽ ${esc(g.d)} <b>${esc(teamName(m, g.t))}</b>: ${esc(scorer(g))}</li>`),
    ...reds.map((r) => `<li>🟥 ${esc(r.d)} <b>${esc(teamName(m, r.t))}</b>: ${esc(r.name || 'Unknown')}</li>`)];
  if (items.length) s += `<ul>${items.join('')}</ul>`;
  if (S.st) {
    const rows = (list) => `<table bordered compact><tr><th>${esc(m.home_code || m.home)}</th><th></th><th>${esc(m.away_code || m.away)}</th></tr>${list.map(([l, x, y]) => `<tr><td align="center">${x}</td><td align="center">${l}</td><td align="center">${y}</td></tr>`).join('')}</table>`;
    s += rows(S.st.slice(0, 4));
    if (S.st.length > 4) s += `<details><summary>More stats</summary>${rows(S.st.slice(4))}</details>`;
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
  return `<h3>📋 Line-ups: ${esc(m.home)} v ${esc(m.away)}</h3><p>${LEAGUE_NAMES[m.league]} | Kick-off ${DAR.format(new Date(m.kickoff_utc * 1000))} EAT</p>${block('home')}${block('away')}`;
}
export const notice = (m, what) => `⚠️ ${m.home} v ${m.away} | ${what}`;
export function moments(m, list) {
  const make = (short) => list.map((x) => `🎙 ${title(m, x.s[0], x.s[1], short)} | ${x.d} ${x.text}`).join('\n');
  const full = make(false);
  return full.length > MAX_PLAIN ? make(true) : full;
}
