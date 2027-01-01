// Runs every 15 minutes on GitHub Actions. Posts whatever is due and not posted yet, so a late run simply catches up.
// Dry run (DRY_RUN is anything but "false"): the General bot sends the posts privately to the owner instead.
// Try by hand: node actions/daily.mjs --preview A1,A2 --at 2026-12-12T08:05+03:00 [--print]
import { ALL_COMPS, COMPETITIONS, compName, compOf, isCup, LEAGUES, TABLE_COMPS } from '../worker/src/competitions.js';
import { espnDay, isNationalATeam, parseBoard } from '../worker/src/espn.js';
import { KNOWN, LOW, search } from '../worker/src/recover.js';
import { parseTable } from '../worker/src/table.js';
import { call, stripAllCustomEmoji, tellOwner } from '../worker/src/telegram.js';
import { chunk, createD1, inPlaceholders } from './d1.mjs';
import { bigGame, checkCupNightPost, dayResults, finished, fixtures, nightResults, overview, pollPayload, pollResultText, roundUp, stripTable } from './posts.mjs';

const env = process.env, dry = env.DRY_RUN !== 'false';
const arg = (k) => { const i = process.argv.indexOf(k); return i < 0 ? null : process.argv[i + 1]; };
const only = arg('--preview')?.split(','), print = process.argv.includes('--print');
const now = arg('--at') ? Math.floor(Date.parse(arg('--at')) / 1000) : Math.floor(Date.now() / 1000);
const FIRST_DAY = env.START_DAY || '00000000'; // nothing from before this match day is ever posted

// --- time. A match day is ESPN's (US Eastern) day; it changes at 07:00 or 08:00 in Dar es Salaam.
const shiftDay = (ymd, delta) => { const d = new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8) + delta)); return d.toISOString().slice(0, 10).replace(/-/g, ''); };
const dar = new Date((now + 3 * 3600) * 1000), hour = dar.getUTCHours() + dar.getUTCMinutes() / 60;
const eatDate = dar.toISOString().slice(0, 10).replace(/-/g, '');
const today = espnDay(now), yesterday = shiftDay(today, -1);

// --- data
const API = 'https://site.api.espn.com/apis';
const memo = new Map();
const json = (url) => memo.get(url) ?? memo.set(url, (async () => {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(API + url, { signal: AbortSignal.timeout(30000) });
      if (r.ok) return await r.json();
      throw new Error(`ESPN HTTP ${r.status}`);
    } catch (e) { if (i === 2) throw new Error(`${e.message} (${url.split('?')[0]})`); await new Promise((ok) => setTimeout(ok, 3000)); }
  }
})()).get(url);
const games = async (league, day) => {
  const raw = await json(`/site/v2/sports/soccer/${league}/scoreboard?dates=${day}`).catch(() => ({ events: [] }));
  const forms = new Map((raw.events || []).map((e) => [e.id, Object.fromEntries(e.competitions[0].competitors.map((c) => [c.homeAway, c.form]))]));
  let list = parseBoard(raw).map((g) => ({ ...g, league, homeShort: g.homeShort || g.home, awayShort: g.awayShort || g.away, homeForm: forms.get(g.id)?.home, awayForm: forms.get(g.id)?.away }));
  if (compOf(league)?.friendly) list = list.filter((g) => isNationalATeam(g.home) && isNationalATeam(g.away));
  return list;
};
const groupGames = async (slugs, day) => (await Promise.all(slugs.map((s) => games(s, day)))).flat().sort((a, b) => a.kickoff - b.kickoff || (a.id > b.id ? 1 : -1));
const all = async (day) => groupGames(ALL_COMPS, day);
const safeTable = async (league) => (TABLE_COMPS.includes(league) ? json(`/v2/sports/soccer/${league}/standings`).then((j) => parseTable(j, league)).catch(() => []) : []);
const tables = async (list) => Object.fromEntries(await Promise.all([...new Set(list.map((g) => g.league).filter((l) => TABLE_COMPS.includes(l)))].map(async (l) => [l, await safeTable(l)])));
async function lastMeeting(g) {
  const s = (await json(`/site/v2/sports/soccer/${g.league}/summary?event=${g.id}`)).seasonseries?.find((x) => x.type === 'head-to-head');
  const e = (s?.events || []).filter((x) => x.statusType?.completed && x.id !== g.id && !/friendl/i.test(x.competitionName || '')).sort((a, b) => Date.parse(b.date) - Date.parse(a.date))[0];
  if (!e) return null;
  const side = (w) => { const c = e.competitors.find((x) => x.homeAway === w); return { id: c.team.id, score: c.score }; };
  return { date: e.date, home: side('home'), away: side('away') };
}

// --- database, through Cloudflare D1 REST API (bound parameters)
const db = createD1(env);

// --- what can be due now
async function ftTimes(list) {
  if (!list.length) return {};
  const rows = [];
  for (const part of chunk(list.map((g) => String(g.id)), 90)) {
    rows.push(...await db.all(`SELECT event_id, json_extract(state, '$.ftAt') AS t FROM matches WHERE event_id IN (${inPlaceholders(part)})`, part));
  }
  return Object.fromEntries(rows.map((r) => [r.event_id, r.t]));
}
// All finished, and the last one at least 15 minutes ago. Without a known full-time, 2 hours 15 after kick-off counts.
async function settled(list) {
  if (!list.length || !list.every(finished)) return false;
  const ft = await ftTimes(list);
  return Math.max(...list.map((g) => (ft[g.id] || g.kickoff + 8100) + 900)) <= now;
}
const roundName = (s) => String(s || '').replace(/\bRd of (\d+)\b/i, 'Round of $1').trim();
const slugify = (s) => roundName(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const dayNum = (iso) => (iso ? String(iso).slice(0, 10).replace(/-/g, '') : '');
const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
function detailStartDay(detail, startIso, endIso) {
  const m = /^([A-Za-z]{3,9})\s+(\d{1,2})/.exec(String(detail || '').trim());
  if (!m) return dayNum(startIso);
  const mon = MONTHS[m[1].slice(0, 3).toLowerCase()], d = Number(m[2]);
  if (mon == null || !d) return dayNum(startIso);
  const s = Date.parse(startIso || '') || Date.now(), e = Date.parse(endIso || '') || s;
  const years = [...new Set([new Date(s).getUTCFullYear(), new Date(e).getUTCFullYear()])];
  const pick = years.map((y) => Date.UTC(y, mon, d)).find((t) => t >= s - 7 * 86400e3 && t <= e + 7 * 86400e3) ?? Date.UTC(years[0], mon, d);
  return new Date(pick).toISOString().slice(0, 10).replace(/-/g, '');
}
async function nextRoundFor(slug, day, playedGames) {
  const raw = await json(`/site/v2/sports/soccer/${slug}/scoreboard?dates=${day}`).catch(() => null);
  const entries = raw?.leagues?.[0]?.calendar?.[0]?.entries;
  if (!Array.isArray(entries) || !entries.length) return null;
  const playedSlug = slugify(playedGames.find((g) => g.seasonSlug)?.seasonSlug || '');
  let idx = playedSlug ? entries.findIndex((e) => slugify(e.label) === playedSlug) : -1;
  if (idx < 0) idx = entries.findIndex((e) => day >= dayNum(e.startDate) && day <= dayNum(e.endDate));
  if (idx < 0 || idx + 1 >= entries.length) return null;
  const next = entries[idx + 1], name = roundName(next.label), detail = next.detail || null;
  const targetSlug = slugify(name);
  const candidates = [...new Set([detailStartDay(detail, next.startDate, next.endDate), dayNum(next.startDate)].filter(Boolean))];
  let nextGames = [];
  for (const d of candidates) {
    const found = await games(slug, d).catch(() => []);
    nextGames = found.filter((g) => (!g.seasonSlug || slugify(g.seasonSlug) === targetSlug) && !/POSTPONED|CANCEL/.test(g.name));
    if (nextGames.length) break;
  }
  return { name, detail, games: nextGames };
}
const hasLeaguePlayed = (list, league) => !!league && list.some((g) => g.league === league && g.state === 'post' && !/POSTPONED|CANCEL/.test(g.name));
const anyPlayed = (list) => list.some((g) => g.state !== 'pre' && !/POSTPONED|CANCEL/.test(g.name));
const started = (list) => list.every((g) => g.kickoff <= now);

const TOPIC_GROUPS = [
  ...LEAGUES.map((l) => ({ key: l, bot: l, topic: `topic:${l}:main`, table: l, slugs: [l, ...COMPETITIONS.filter((c) => c.country === l).map((c) => c.slug)] })),
  { key: 'uefa.champions', bot: 'eng.1', topic: 'topic:uefa.champions:main', table: 'uefa.champions', slugs: ['uefa.champions'] },
  { key: 'uefa.europa', bot: 'esp.1', topic: 'topic:uefa.europa:main', table: null, slugs: ['uefa.europa', 'uefa.europa.conf'] },
  { key: 'international', bot: 'fra.1', topic: 'topic:international:main', table: null, slugs: COMPETITIONS.filter((c) => c.type === 'international').map((c) => c.slug) },
];
const posts = [];
const add = (type, key, bot, topic, make) => { if (!only || only.includes(type)) posts.push({ type, key, bot, topic, make }); };
for (const tg of TOPIC_GROUPS) add('A1', `A1:${tg.key}:${today}`, tg.bot, tg.topic, async () => {
  if (hour < 8) return null;
  if (!toOwner && !known.topics[tg.topic]) return null;
  const list = (await groupGames(tg.slugs, today)).filter((g) => !finished(g));
  if (!list.length || started(list)) return null;
  const last = Object.fromEntries(await Promise.all(list.slice(0, 12).map(async (g) => [g.id, await lastMeeting(g).catch(() => null)])));
  return fixtures(tg.key, today, list, last, { badges: env.CLUB_BADGES === 'true', icons: env.ANIMATED_EMOJI === 'true' });
});
add('A2', `A2:${today}`, 'general', null, async () => {
  if (hour < 8) return null;
  const list = (await all(today)).filter((g) => !finished(g));
  return !list.length || started(list) ? null : overview(today, list, await tables(list));
});
for (const day of hour < 14 ? [yesterday, today] : [today]) {
  for (const tg of TOPIC_GROUPS) add('A3', `A3:${tg.key}:${day}`, tg.bot, tg.topic, async () => {
    if (!toOwner && !known.topics[tg.topic]) return null;
    const list = await groupGames(tg.slugs, day);
    if (!anyPlayed(list) || !await settled(list)) return null;
    const table = hasLeaguePlayed(list, tg.table) ? await safeTable(tg.table) : null;
    const cups = [...new Set(list.filter((g) => isCup(g.league) && g.state === 'post' && !/POSTPONED|CANCEL/.test(g.name)).map((g) => g.league))];
    const nextRounds = {};
    for (const slug of cups) {
      const nr = await nextRoundFor(slug, day, list.filter((g) => g.league === slug)).catch(() => null);
      if (nr) nextRounds[slug] = nr;
    }
    const html = nightResults(tg.key, day, list, table, nextRounds, { badges: env.CLUB_BADGES === 'true', icons: env.ANIMATED_EMOJI === 'true' });
    return { html, cupCheck: cups.length ? { league: tg.key, games: list, cups } : null };
  });
  // 00:30 belongs to the match day before, which lasts until 07:00 (EDT) or 08:00 (EST) in EAT.
  const late = day === yesterday || (hour >= 0.5 && eatDate !== today);
  add('A4', `A4:${day}`, 'general', null, async () => {
    const list = await all(day);
    return anyPlayed(list) && (late || await settled(list)) ? { html: dayResults(day, list, { badges: env.CLUB_BADGES === 'true', icons: env.ANIMATED_EMOJI === 'true' }), open: !list.every(finished) } : null;
  });
}
if (dar.getUTCDay() === 1 && hour >= 9 || only?.includes('A5')) add('A5', `A5:${today}`, 'general', null, async () => {
  const weekend = [3, 2, 1].map((d) => espnDay(now - d * 86400)), out = [];
  for (const l of LEAGUES) {
    const list = (await Promise.all(weekend.map((d) => games(l, d)))).flat();
    if (!anyPlayed(list)) continue;
    const t = await safeTable(l), stats = (await json(`/site/v2/sports/soccer/${l}/statistics`)).stats || [];
    if (!t.length) continue;
    const best = (name) => { const x = stats.find((s) => s.name === name)?.leaders || [], top = x[0]?.value; return top ? { value: top, names: x.filter((p) => p.value === top).map((p) => p.athlete.displayName) } : null; };
    // The next round: the first match day after today and the three days that follow it.
    const days = ((await json(`/site/v2/sports/soccer/${l}/scoreboard?dates=${today}`)).leagues[0].calendar || []).filter((d) => typeof d === 'string').map((d) => d.slice(0, 10).replace(/-/g, '')).sort().filter((d) => d > today);
    const round = days.filter((d) => (Date.parse(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`) - Date.parse(`${days[0].slice(0, 4)}-${days[0].slice(4, 6)}-${days[0].slice(6)}`)) <= 3 * 86400e3);
    const big = bigGame((await Promise.all(round.map((d) => games(l, d)))).flat(), { [l]: t });
    out.push({ league: l, table: t, scorers: best('goalsLeaders'), assists: best('assistsLeaders'), next: big ? [big] : [] });
  }
  const extras = [];
  for (const c of COMPETITIONS.filter((x) => x.type !== 'league')) {
    const list = (await Promise.all(weekend.map((d) => games(c.slug, d)))).flat().filter((g) => g.state === 'post' && !/POSTPONED|CANCEL/.test(g.name));
    if (list.length) extras.push({ league: c.slug, games: list });
  }
  return out.length || extras.length ? roundUp(out, extras) : null;
});
add('POLL', `poll:${today}`, 'general', null, async () => {
  const list = (await all(today)).filter((g) => !finished(g));
  const big = bigGame(list, await tables(list));
  if (!big) return null;
  if (!only && (big.g.kickoff - now > 75 * 60 || big.g.kickoff <= now)) return null;
  return { poll: pollPayload(big), meta: { event_id: big.g.id, league: big.g.league, day: today, homeShort: big.g.homeShort, awayShort: big.g.awayShort, kickoff: big.g.kickoff, closed: false } };
});

// --- run
let failed = 0;
const problem = (p, e) => { failed++; console.error(`${p.key}: ${e.message}`); };
const bodyOf = (html) => ({ rich_message: { html } });
const prefix = only || dry ? 'preview:' : '';
const wanted = posts.filter((p) => p.key.slice(-8) >= FIRST_DAY || only);
let known = { done: new Set(), open: new Map(), paused: false, topics: {} };
if (!only && wanted.length) {
  const wantedKeys = wanted.flatMap((p) => [p.key, `${p.key}:open`]).map((k) => `${prefix}${k}`);
  const rows = [];
  for (const part of chunk(wantedKeys, 90)) {
    rows.push(...await db.all(`SELECT post_key, message_id FROM daily_posts WHERE post_key IN (${inPlaceholders(part)})`, part));
  }
  const set = await db.all("SELECT key, value FROM settings WHERE key = 'paused' OR key LIKE 'topic:%:main'");
  known = { done: new Set(rows.map((r) => r.post_key)), open: new Map(rows.map((r) => [r.post_key, r.message_id])), paused: set.some((s) => s.key === 'paused' && s.value === '1'), topics: Object.fromEntries(set.map((s) => [s.key, Number(s.value)])) };
}
if (known.paused) { console.log('paused: nothing is posted, the next run after /resume catches up'); process.exit(0); }

// Posts from an earlier run that Telegram never confirmed (claimed, with a text, but without a message ID). The bot looks for
// them in the group: not there = made and sent again below, there = saved, unclear = left alone (message ID 0).
async function settle() {
  if (!wanted.length) return;
  const open = [];
  for (const part of chunk(wanted.map((p) => p.key), 90)) {
    open.push(...await db.all(`SELECT post_key, bot, posted_at, text FROM daily_posts WHERE message_id IS NULL AND text IS NOT NULL AND posted_at < ? AND post_key IN (${inPlaceholders(part)})`, [now - 120, ...part]));
  }
  for (const x of open) {
    const p = { key: x.post_key };
    try {
      const low = await db.all(LOW, [x.posted_at]);
      const ids = await db.all(KNOWN, [x.posted_at]);
      const others = await db.all(
        "SELECT 1 FROM posted_events WHERE league = ? AND status = 'checking' UNION ALL SELECT 1 FROM daily_posts WHERE bot = ? AND message_id IS NULL AND post_key <> ? AND posted_at > ?",
        [x.bot, x.bot, x.post_key, x.posted_at - 900],
      );
      const r = await search(env, x.bot, { low: low[0]?.id, known: ids.map((i) => i.id), budget: 99 });
      if (r.result === 'absent') { await db.query('DELETE FROM daily_posts WHERE post_key = ?', [x.post_key]); known.done.delete(x.post_key); console.log(`${x.post_key}: did not arrive, sending it again`); }
      else if (r.result === 'found' && !others.length) {
        await db.query('UPDATE daily_posts SET message_id = ? WHERE post_key = ?', [Number(r.id), x.post_key]);
        if (/still playing/.test(x.text)) {
          await db.query('INSERT INTO daily_posts (post_key, bot, message_id, posted_at) VALUES (?, ?, NULL, ?) ON CONFLICT (post_key) DO NOTHING', [`${x.post_key}:open`, x.bot, now]);
        } else { await db.query('DELETE FROM daily_posts WHERE post_key = ?', [`${x.post_key}:open`]); known.done.delete(`${x.post_key}:open`); }
        console.log(`${x.post_key}: had arrived after all`);
      } else if (r.result === 'down') throw new Error('Telegram does not answer, so it is unknown whether this post arrived; the next run looks again');
      else { await db.query('UPDATE daily_posts SET message_id = 0 WHERE post_key = ?', [x.post_key]); throw new Error('it cannot be found out whether this post arrived, so it is not sent again'); }
    } catch (e) { problem(p, e); }
  }
}

const toOwner = !!prefix;
// Takes an unfinished post out of the chat. true: it is gone. false: Telegram refuses for good. No clear answer: the next run tries again.
async function takeDown(id) {
  const r = await call(env, 'general', 'deleteMessage', { chat_id: toOwner ? env.TG_OWNER_CHAT_ID : env.TG_GROUP_ID, message_id: id });
  if (r.ok || /message to delete not found/i.test(r.error || '')) return true;
  if (r.retry || r.unknown) throw new Error(`${r.error} (the unfinished post could not be replaced yet: the next run tries again)`);
  console.error(`the unfinished post cannot be deleted, so it is edited without badges: ${r.error}`);
  return false;
}
async function send(p, html, label, silent = false) {
  const body = { chat_id: toOwner ? env.TG_OWNER_CHAT_ID : env.TG_GROUP_ID, ...bodyOf(html), ...(silent ? { disable_notification: true } : {}) };
  if (!toOwner && p.topic) { body.message_thread_id = known.topics[p.topic]; if (!body.message_thread_id) throw new Error('topic ID missing'); }
  for (let i = 0; ; i++) {
    const r = await call(env, toOwner ? 'general' : p.bot, 'sendRichMessage', body);
    if (r.retry && r.wait <= 60 && i < 2) { await new Promise((ok) => setTimeout(ok, (r.wait || 5) * 1000)); continue; }
    if (r.ok) console.log(`${label}: sent${toOwner ? ' privately' : ''}`);
    return r;
  }
}

// The text is kept for audits. The post is out already, so a problem here must not count as a failed post; returns true on save.
async function keepText(key, html) {
  try { await db.query('UPDATE daily_posts SET text = ? WHERE post_key = ?', [html, key]); return true; }
  catch (e) { console.error(`${key}: text not saved: ${e.message}`); return false; }
}
if (!prefix) await settle();
for (const p of wanted) {
  const key = prefix + p.key;
  // An ":open" row: the post went out while a match was still on. It stays until the final version is in the chat.
  const unfinished = p.type === 'A4' && known.done.has(`${key}:open`);
  try {
    let made = null;
    if (known.done.has(key)) {
      // Day results posted at 00:30 while a match was still on: corrected once, when everything is over.
      const id = known.open.get(key);
      if (!unfinished || !id) continue;
      made = await p.make();
      if (!made || made.open) continue;
      // Telegram accepts an edit of this post but turns every badge into a plain emoji (tested 1 January 2027). New messages keep
      // them, so a post with badges is deleted and its final version is sent below as a new, silent message.
      if (!made.html.includes('<tg-emoji') || !await takeDown(id)) {
        const r = await call(env, 'general', 'editMessageText', { chat_id: toOwner ? env.TG_OWNER_CHAT_ID : env.TG_GROUP_ID, message_id: id, ...bodyOf(stripAllCustomEmoji(made.html)) });
        if (!r.ok) throw new Error(r.error);
        await db.query('DELETE FROM daily_posts WHERE post_key = ?', [`${key}:open`]);
        await keepText(key, made.html);
        console.log(`${key}: completed`);
        continue;
      }
      await db.query('DELETE FROM daily_posts WHERE post_key = ?', [key]);
      console.log(`${key}: unfinished post deleted, the final one follows`);
    }
    made ??= await p.make();
    if (!made) continue;
    if (made.poll) {
      const metaJson = JSON.stringify(made.meta);
      if (print) { console.log(`\n=== ${p.key}\n${JSON.stringify(made.poll, null, 2)}`); continue; }
      const chat_id = toOwner ? env.TG_OWNER_CHAT_ID : env.TG_GROUP_ID;
      if (only) { const r = await call(env, 'general', 'sendPoll', { chat_id, ...made.poll }); if (!r.ok) throw new Error(r.error); console.log(`${p.key}: poll sent privately`); continue; }
      const won = await db.all('INSERT INTO daily_posts (post_key, bot, posted_at) VALUES (?, ?, ?) ON CONFLICT (post_key) DO NOTHING RETURNING post_key', [key, 'general', now]);
      if (!won.length) continue;
      const r = await call(env, 'general', 'sendPoll', { chat_id, ...made.poll });
      if (r.ok) { await db.query('UPDATE daily_posts SET message_id = ? WHERE post_key = ?', [Number(r.id) || null, key]); await keepText(key, metaJson); console.log(`${key}: poll sent`); }
      else { if (r.unknown) await keepText(key, metaJson); else await db.query('DELETE FROM daily_posts WHERE post_key = ?', [key]); throw new Error(r.error); }
      continue;
    }
    let html = made.html || made;
    let cupGuard = null;
    if (made.cupCheck) {
      cupGuard = checkCupNightPost(made.cupCheck.league, made.cupCheck.games, html);
      if (!cupGuard.ok) {
        const hasLeague = made.cupCheck.games.some((g) => g.league === made.cupCheck.league && g.state === 'post' && !/POSTPONED|CANCEL/.test(g.name));
        if (!hasLeague) html = stripTable(html);
        const msg = `⚠️ Cup night-post guard (${p.key}):\n${cupGuard.issues.map((x) => `• ${x}`).join('\n')}`;
        console.warn(msg);
        if (!print) await tellOwner(env, msg).catch(() => {});
      }
    }
    if (print) { console.log(`\n=== ${p.key}\n${html}`); continue; }
    if (only) { const r = await send(p, html, p.key); if (!r.ok) throw new Error(r.error); continue; }
    // Claimed before sending: whatever happens next, this post can never appear twice.
    const won = await db.all('INSERT INTO daily_posts (post_key, bot, posted_at) VALUES (?, ?, ?) ON CONFLICT (post_key) DO NOTHING RETURNING post_key', [key, p.bot, now]);
    if (!won.length) continue;
    const r = await send(p, html, key, unfinished);
    if (r.ok) {
      await db.query('UPDATE daily_posts SET message_id = ? WHERE post_key = ?', [Number(r.id) || null, key]);
      if (made.open) {
        await db.query('INSERT INTO daily_posts (post_key, bot, posted_at) VALUES (?, ?, ?) ON CONFLICT (post_key) DO NOTHING', [`${key}:open`, p.bot, now]);
      } else if (unfinished) await db.query('DELETE FROM daily_posts WHERE post_key = ?', [`${key}:open`]);
      await keepText(key, html);
      // First real night post per domestic cup: send the owner a private copy with verification status once.
      if (!toOwner && made.cupCheck?.cups?.length) {
        for (const cupSlug of made.cupCheck.cups) {
          const vk = `cup_verified:${cupSlug}`;
          try {
            const seen = await db.all('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING RETURNING key', [vk, key]);
            if (!seen.length) continue;
            const head = cupGuard?.ok
              ? `<p><b>✅ First ${compName(cupSlug)} night post in the new format</b></p>`
              : `<p><b>⚠️ First ${compName(cupSlug)} night post</b></p><ul>${cupGuard.issues.map((x) => `<li>${x}</li>`).join('')}</ul>`;
            await call(env, 'general', 'sendRichMessage', { chat_id: env.TG_OWNER_CHAT_ID, rich_message: { html: `${head}${html}` } });
          } catch (e) { console.error(`${vk}: ${e.message}`); }
        }
      }
    }
    else {
      // A clear refusal was certainly not posted, so the next run may try again. No clear answer: the next run looks for it first.
      if (r.unknown) await keepText(key, html); else await db.query('DELETE FROM daily_posts WHERE post_key = ?', [key]);
      throw new Error(r.error + (r.unknown ? ' (it may have arrived: the next run looks for it first)' : ''));
    }
  } catch (e) { problem(p, e); }
}
// Close finished big-game polls and reply with the result.
if (!only && !print) {
  try {
    const openPolls = await db.all("SELECT post_key, message_id, text FROM daily_posts WHERE post_key LIKE ? AND message_id IS NOT NULL AND text LIKE '%\"closed\":false%'", [`${prefix}poll:%`]);
    for (const row of openPolls) {
      const meta = JSON.parse(row.text);
      const list = await games(meta.league, meta.day);
      const g = list.find((x) => x.id === meta.event_id);
      if (!g || !finished(g)) continue;
      const chat_id = toOwner ? env.TG_OWNER_CHAT_ID : env.TG_GROUP_ID;
      const stopped = await call(env, 'general', 'stopPoll', { chat_id, message_id: row.message_id });
      const alreadyClosed = !stopped.ok && /poll has already been closed/i.test(stopped.error || '');
      if (!stopped.ok && !alreadyClosed) throw new Error(`stopPoll ${row.post_key}: ${stopped.error}`);
      if (alreadyClosed && !stopped.result) {
        const saved = await keepText(row.post_key, JSON.stringify({ ...meta, closed: true }));
        if (!saved) throw new Error(`keepText ${row.post_key}: failed to persist already-closed poll state`);
        console.log(`${row.post_key}: already closed, state synced without duplicate reply`);
        continue;
      }
      const offGame = /POSTPONED|CANCEL|ABANDONED/.test(g.name || '');
      const res = offGame ? { text: '⚠️ Match not played\nThe poll is closed.', winIndex: null, total: Number(stopped.result?.total_voter_count || 0), pct: null } : pollResultText(meta, g.homeScore, g.awayScore, stopped.result);
      const sent = await call(env, 'general', 'sendMessage', { chat_id, text: res.text, reply_parameters: { message_id: row.message_id, allow_sending_without_reply: true } });
      if (!sent.ok) throw new Error(`sendMessage ${row.post_key}: ${sent.error}`);
      const saved = await keepText(row.post_key, JSON.stringify({ ...meta, closed: true, total: res.total, winIndex: res.winIndex, pct: res.pct }));
      if (!saved) throw new Error(`keepText ${row.post_key}: failed to mark poll closed after reply`);
      console.log(`${row.post_key}: closed (${res.text})`);
    }
  } catch (e) { problem({ key: 'poll:close' }, e); }
}
// Backup alert path: fail the workflow if the General bot left undelivered alerts in D1 (GitHub then emails the owner).
if (!only && !print) {
  try {
    const missed = await db.all('SELECT id, at, kind, text FROM undelivered_alerts ORDER BY id DESC LIMIT 10');
    if (missed.length) {
      failed++;
      console.error(`UNDELIVERED ALERTS (${missed.length}): the General bot could not reach the owner via Telegram:`);
      for (const m of missed) console.error(`  - [${new Date(m.at * 1000).toISOString()}] (${m.kind}) ${m.text.slice(0, 200)}`);
    }
  } catch (e) { problem({ key: 'undelivered' }, e); }
}
console.log(`checked ${wanted.length} posts, ${failed} failed, ${dry ? 'dry run' : 'live'}`);
process.exitCode = failed ? 1 : 0;
