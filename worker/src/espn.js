// Fetches ESPN JSON and reduces it to the few fields the engine uses.
// The second address is ESPN's own too, on other servers. It gives the same data (compared on 22 December 2026: boards,
// tables and summaries), so the second try goes there: when one address blocks us, the other may not.
const MAIN = 'https://site.api.espn.com', SPARE = 'https://site.web.api.espn.com';
const BASE = `${MAIN}/apis/site/v2/sports/soccer`;
const pause = () => new Promise((r) => setTimeout(r, 1000 + Math.random() * 2000)); // random, so the leagues do not all come back at once

// fails: every failed try is added here, also when the second try works. quick: one short try, and a second only after a
// 403, which ESPN answers at once. Worst case 12 + 12 s, or a fast 403 + 3 + 12 s: always done before the next check (30 s).
async function getText(url, fails = [], quick = false) {
  let last, blocked = false;
  for (let i = 0; i < 2; i++) {
    if (i && quick && !blocked) break;
    if (blocked) await pause();
    try {
      const r = await fetch(i ? url.replace(MAIN, SPARE) : url, { signal: AbortSignal.timeout(quick ? (i ? 5000 : 9000) : 12000), headers: { accept: 'application/json' } });
      if (r.ok) return await r.text();
      last = new Error('ESPN HTTP ' + r.status);
      blocked = r.status === 403;
      await r.body?.cancel();
    } catch (e) { last = new Error('ESPN ' + (e.name === 'TimeoutError' ? 'timeout' : e.message)); }
    if (i) last.message += ' (second address)';
    fails.push(last.message);
  }
  throw last;
}

const ET = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
// ESPN groups matches by US Eastern day.
export const espnDay = (sec) => ET.format(new Date(sec * 1000)).replace(/-/g, '');

const side = (comp) => {
  const home = comp.competitors.find((c) => c.homeAway === 'home');
  const away = comp.competitors.find((c) => c.homeAway === 'away');
  return { home, away };
};

export function parseBoard(json) {
  return (json.events || []).map((e) => {
    const c = e.competitions[0];
    const { home, away } = side(c);
    const of = (id) => (id === home.team.id ? 'home' : 'away');
    const details = (c.details || []).filter((d) => !d.shootout && (d.scoringPlay || d.redCard)).map((d) => ({
      goal: !!d.scoringPlay, red: !!d.redCard, t: of(d.team?.id),
      id: d.athletesInvolved?.[0]?.id ?? null, name: d.athletesInvolved?.[0]?.displayName ?? null,
      v: d.clock?.value ?? 0, d: d.clock?.displayValue || '', og: d.ownGoal ? 1 : 0, pen: d.penaltyKick ? 1 : 0,
    }));
    const agg = home.aggregateScore != null && away.aggregateScore != null ? [Number(home.aggregateScore), Number(away.aggregateScore)] : null;
    const pen = home.shootoutScore != null && away.shootoutScore != null ? [Number(home.shootoutScore), Number(away.shootoutScore)] : null;
    return {
      id: e.id, kickoff: Math.floor(Date.parse(e.date) / 1000),
      name: e.status.type.name, state: e.status.type.state, period: e.status.period ?? 0,
      clock: e.status.clock || 0, display: e.status.displayClock || '',
      home: home.team.displayName, away: away.team.displayName, venue: c.venue?.fullName || null,
      homeShort: home.team.shortDisplayName || null, awayShort: away.team.shortDisplayName || null,
      homeCode: home.team.abbreviation, awayCode: away.team.abbreviation, homeId: home.team.id, awayId: away.team.id,
      homeScore: Number(home.score) || 0, awayScore: Number(away.score) || 0, details,
      leg: c.leg?.value || null, agg, pen,
      winner: home.winner ? 'home' : away.winner ? 'away' : null,
      round: c.series?.title || c.notes?.[0]?.headline || null,
      seasonSlug: e.season?.slug || null,
    };
  });
}

export function parseSummary(json) {
  const c = json.header.competitions[0];
  const { home, away } = side(c);
  const byName = (n) => (n === home.team.displayName ? 'home' : n === away.team.displayName ? 'away' : null);
  const who = (p) => (p?.participants || []).map((x) => ({ id: x.athlete?.id, name: x.athlete?.displayName })).filter((x) => x.name);
  const events = (json.keyEvents || []).filter((k) => k.scoringPlay || k.type?.text === 'Red Card').filter((k) => !k.shootout).map((k) => ({
    goal: !!k.scoringPlay, type: k.type.text, t: k.team?.id === home.team.id ? 'home' : 'away',
    v: k.clock?.value ?? 0, d: k.clock?.displayValue || '', people: who(k), text: k.text || '',
    w: Math.floor(Date.parse(k.wallclock) / 1000) || null, // real time, used to measure our delay
  }));
  const plays = [];
  const seen = new Set();
  for (const x of json.commentary || []) {
    // Two lines can share one play ID (a foul and its free kick), so keep the first only.
    if (!x.play?.id || seen.has(x.play.id)) continue;
    seen.add(x.play.id);
    plays.push({
      id: x.play.id, type: x.play.type?.text || '', t: byName(x.play.team?.displayName),
      v: x.play.clock?.value ?? x.time?.value ?? 0, d: x.time?.displayValue || '', w: Math.floor(Date.parse(x.play.wallclock) / 1000) || null, p: x.play.period?.number ?? 0, people: who(x.play), text: x.text || '',
    });
  }
  const rosters = {};
  for (const r of json.rosters || []) {
    const list = (r.roster || []).map((p) => ({ starter: !!p.starter, name: p.athlete?.displayName, pos: p.position?.abbreviation || '', no: p.jersey || '' })).filter((p) => p.name);
    rosters[r.homeAway] = { formation: r.formation || '', starters: list.filter((p) => p.starter), subs: list.filter((p) => !p.starter) };
  }
  const stats = {};
  for (const b of json.boxscore?.teams || []) if (b.homeAway) stats[b.homeAway] = Object.fromEntries((b.statistics || []).map((s) => [s.name, s.displayValue]));
  const shootout = (json.shootout || []).flatMap((s) => (s.shots || []).map((sh) => ({
    id: String(sh.id), t: s.id === home.team.id ? 'home' : 'away',
    pid: sh.playerId || null, name: sh.player || null, n: sh.shotNumber || 0, ok: !!sh.didScore,
  }))).sort((a, b) => (Number(a.id) - Number(b.id)) || (a.n - b.n));
  const penScore = [home, away].map((t) => t.shootoutScore);
  const ls = [home, away].map((t) => (t.linescores || []).map((x) => x?.displayValue));
  const ft90 = ls.every((a) => a.length >= 3 && /^\d+$/.test(a[0] ?? '') && /^\d+$/.test(a[1] ?? ''))
    ? ls.map((a) => Number(a[0]) + Number(a[1])) : null;
  const ht = [home, away].map((t) => t.linescores?.[0]?.displayValue);
  const score = [home, away].map((t) => t.score);
  return {
    events, plays, rosters, stats, shootout, ft90,
    pen: penScore.every((x) => x != null) ? penScore.map(Number) : null,
    statusName: c.status?.type?.name || '',
    ht: ht.every((x) => /^\d+$/.test(x ?? '')) ? ht.map(Number) : null,
    score: score.every((x) => /^\d+$/.test(x ?? '')) ? score.map(Number) : null,
  };
}

// Most of the ~410 KB summary is odds, news, videos and links. Parsing only the needed sections saves most of the CPU.
// Quotes inside JSON strings are always escaped, so ,"key": can only be a real key.
// ESPN shuffles the middle sections, so each one lists every section that has been seen to follow it.
const SECTIONS = {
  boxscore: ['{"boxscore":', /,"(?:format|gameInfo)":/g],
  rosters: [',"rosters":[', /,"(?:news|article|videos|header)":/g],
  header: [',"header":{"id":', /,"(?:article|videos|news|seasonseries|keyEvents)":|(?<=\}),"wallclockAvailable":/g], // the header also has an inner wallclockAvailable
  keyEvents: [',"keyEvents":[', /,"commentary":/g],
  commentary: [',"commentary":[', /,"(?:shootout|wallclockAvailable|meta|standings)":/g],
  shootout: [',"shootout":[', /,"(?:wallclockAvailable|meta|standings)":/g],
};
export function cut(text, wanted) {
  const out = {};
  for (const key of wanted) {
    const [mark, next] = SECTIONS[key];
    const at = text.indexOf(mark);
    if (at < 0) {
      // shootout appears as a boolean inside keyEvents items, so absence of the top-level array is normal.
      if (key === 'shootout') continue;
      // Before kickoff some sections do not exist yet. Present under another shape means the layout changed.
      if (key === 'header' || text.includes(`"${key}":`)) return null;
      continue;
    }
    const from = at + `,"${key}":`.length;
    next.lastIndex = from;
    const end = next.exec(text);
    if (!end) return null;
    try { out[key] = JSON.parse(text.slice(from, end.index)); } catch { return null; }
  }
  return out;
}
export function readSummary(text, withRosters) {
  const wanted = ['boxscore', 'header', 'keyEvents', 'commentary', 'shootout', ...(withRosters ? ['rosters'] : [])];
  try { const part = cut(text, wanted); if (part) return parseSummary(part); } catch { /* fall through to the full parse */ }
  console.log('summary layout changed: using the full parse');
  return parseSummary(JSON.parse(text));
}

// The fixture list, plus the next day with matches from the season calendar (null: none left, undefined: no calendar or inside a round).
export async function fetchFixtures(league, day) {
  const json = JSON.parse(await getText(`${BASE}/${league}/scoreboard?dates=${day}`));
  const days = json.leagues?.[0]?.calendar;
  let next;
  if (Array.isArray(days) && days.length > 0) {
    if (typeof days[0] === 'string') {
      next = days.map((d) => d.slice(0, 10).replace(/-/g, '')).sort().find((d) => d >= day) ?? null;
    } else if (Array.isArray(days[0]?.entries)) {
      const entries = days.flatMap((d) => d.entries || []).filter((e) => e.startDate).map((e) => ({
        start: e.startDate.slice(0, 10).replace(/-/g, ''),
        end: (e.endDate || e.startDate).slice(0, 10).replace(/-/g, ''),
      }));
      if (entries.length && !entries.some((e) => day >= e.start && day <= e.end)) {
        next = entries.map((e) => e.start).filter((s) => s > day).sort()[0] ?? null;
      }
    }
  }
  return { list: parseBoard(json), next };
}
// Filters out youth, women's, B, reserve, Olympic, or select sides from international friendlies.
export const isNationalATeam = (name) => !/\b(U-?\d{2}|Under-\d+|Women|WNT|Olympic|XI|B|II|All[- ]Stars|Select|Legends|Reserves|Amateur|Futsal|Beach)\b/i.test(String(name || ''));
export const fetchTable = async (league) => JSON.parse(await getText(`${MAIN}/apis/v2/sports/soccer/${league}/standings`));
export const fetchBoard = async (league, day, fails) => parseBoard(JSON.parse(await getText(`${BASE}/${league}/scoreboard?dates=${day}`, fails)));
export const fetchSummary = async (league, id, withRosters, fails, quick) => readSummary(await getText(`${BASE}/${league}/summary?event=${id}`, fails, quick), withRosters);
