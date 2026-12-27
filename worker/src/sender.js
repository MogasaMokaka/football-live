// Sends one league's queue with that league's bot, a few messages per run. The Sender alarm in index.js calls it
// again after the number of seconds it returns, so every run has its own limits.
// When Telegram fails (see call() in telegram.js for the kinds of answers):
// - the bot's queue waits 15 s, 30 s, 60 s, then a minute each time, and keeps its order;
// - edits are simply tried again: doing one twice changes nothing;
// - a post that may have arrived becomes "checking". Two minutes later the bot looks for it in the group (recover.js) and
//   sends it again, with the late sign, only if it is certainly not there.
import { call } from './telegram.js';
import { countMoments, hhmm, joinMoments, LEAGUE_NAMES, markLate, newHeader } from './format.js';
import { KNOWN, LOW, search } from './recover.js';
import { alert, isLiveTopic, logError, PAUSED, safeTellOwner, threads } from './store.js';

const CAP = [18, 18, 18, 15, 15, 12];  // messages per 60 s by priority; the last slots are kept free for goals and red cards
const GAP_MS = 1100;                   // about one message per second in a chat
const MOMENT_LIFE = 600;               // key moments older than this are dropped
const MAX_PER_RUN = 3;                 // about 1.3 ms of CPU each (measured), so a run stays well under 10 ms
const MAX_TEXT = 3800;
const MAX_LINES = 5, BACKLOG = 60;     // waiting moments are joined up to 5 lines, or freely once they have waited a minute
const RETRY = [15, 30, 60];            // seconds to wait after the 1st, 2nd, 3rd and every later failure in a row
const OUTAGE = 300;                    // the owner is told once when a bot has failed for this long
const CHECK_AFTER = 120;               // a message without a clear answer is looked for after this time
const LATE_LIFE = 1800, LATE_AFTER = 120; // match posts older than this are left out; after an outage, older than this they get the late sign
const MATCH_POSTS = new Set(['kickoff', 'goal', 'goal_off', 'red', 'red_off', 'var', 'halftime', 'fulltime', 'lineup', 'et_start', 'et_ht', 'pen_start', 'pen_kick']);
const EDIT_LIFE = 86400;
const BIG_PER_HOUR = [6, 5, 4];        // big moments in General, by importance: the last places are for the biggest

const botName = (league) => `The ${LEAGUE_NAMES[league] || 'General'} bot`;
// One line about a message, for the owner. Strips <tg-emoji> badge fallbacks so ▫️ never appears in private reports.
const label = (x) => {
  const [first, ...more] = x.text.replace(/ ?<tg-emoji\b[^>]*>▫️<\/tg-emoji> ?/g, ' ').split('\n').slice(0, 3).filter((l) => !l.startsWith('🏟️') && !l.startsWith('📍')), text = /<h3>(.*?)<\/h3>/.exec(x.text.replace(/ ?<tg-emoji\b[^>]*>▫️<\/tg-emoji> ?/g, ' '))?.[1] || first + (more.length ? ` (${more.join(', ').replace(/[()]/g, '')})` : '');
  return text.replace(/<[^>]+>|⏪ /g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/ {2,}/g, ' ').trim();
};
// The main and the Live copy of one event are one line; key moments are only counted.
const listed = (left) => { const km = left.filter((x) => x === 'km').length; return [...new Set(left.filter((x) => x !== 'km')), ...(km ? [`${km} key-moment message(s)`] : [])].map((x) => `\n• ${x}`).join(''); };

// Returns the seconds to wait before the next run, or null when there is nothing left to send.
// io.now() gives seconds, io.sleep(ms) waits. Tests replace both.
export async function flush(env, league, io) {
  const start = Math.floor(io.now());
  const [q, recent, memory, bigs] = await env.DB.batch([
    // Goals, red cards and VAR decisions: the main topic first, then the Live topic in its own order.
    env.DB.prepare(`SELECT q.event_key AS key, q.event_id, q.kind, q.telegram_chat_thread AS topic, q.payload, q.prio, q.target, q.posted_at, q.status, q.sent_at,
        t.telegram_message_id AS target_id, t.status AS target_status, t.target AS joined_to, t.late AS target_late,
        q.kind='moments' AND EXISTS (SELECT 1 FROM posted_events f WHERE f.event_id=q.event_id AND f.kind IN ('halftime','fulltime') AND f.id>q.id) AS half_over
      FROM posted_events q LEFT JOIN posted_events t ON t.event_key = q.target
      WHERE q.league=? AND q.status IN ('queued','sending','checking') ORDER BY q.prio, (q.prio=0 AND (q.telegram_chat_thread='live' OR q.telegram_chat_thread LIKE '%:live')), q.id LIMIT 80`).bind(league),
    env.DB.prepare('SELECT sent_at FROM posted_events WHERE league=? AND sent_at>?').bind(league, start - 60),
    env.DB.prepare('SELECT key, value FROM settings WHERE key IN (?,?,?)').bind(`hold:${league}`, `down:${league}`, `check:${league}`),
    ...(league === 'general' ? [env.DB.prepare("SELECT count(*) AS c FROM posted_events WHERE league='general' AND sent_at>? AND kind='big'").bind(start - 3600)] : []),
  ]);
  const mark = (keys, status) => {
    const out = [];
    for (let i = 0; i < keys.length; i += 80) {
      const part = keys.slice(i, i + 80);
      out.push(env.DB.prepare(`UPDATE posted_events SET status=?, payload=NULL WHERE event_key IN (${part.map(() => '?').join(',')}) AND status IN ('queued','sending')`).bind(status, ...part));
    }
    return out;
  };
  const gone = {};
  const drop = (x, status) => { (gone[status] ??= []).push(x.key); x.gone = true; };

  const put = (key, value) => env.DB.prepare('INSERT INTO settings (key, value) VALUES (?,?) ON CONFLICT (key) DO UPDATE SET value=excluded.value').bind(`${key}:${league}`, typeof value === 'string' ? value : JSON.stringify(value));
  const forget = (...keys) => env.DB.prepare(`DELETE FROM settings WHERE key IN (${keys.map(() => '?').join(',')})`).bind(...keys.map((k) => `${k}:${league}`));
  const kept = Object.fromEntries(memory.results.map((x) => [x.key.split(':')[0], x.value]));
  // down: since, last, n (failures in a row), ok (answers again, but nothing was posted yet), told, left (messages left out)
  let down = kept.down ? JSON.parse(kept.down) : null, save = [];
  if (!q.results.length && !down) return null;
  const until = Number(kept.hold || 0);
  if (until > start) return until - start;

  // Of a corrected score only the header is kept: the rest of that message is read again at each try.
  const body = (x) => JSON.stringify({ action: x.action, text: x.kind === 'moments_edit' ? x.text.split('\n')[0] : x.text, rich: x.rich, late: x.late, from: x.from, next: x.next });
  const again = (x) => env.DB.prepare(`UPDATE posted_events SET status=CASE WHEN ${PAUSED} THEN 'skipped' ELSE 'queued' END, payload=? WHERE event_key=?`).bind(body(x), x.key);
  const check = (x) => env.DB.prepare("UPDATE posted_events SET status='checking', payload=? WHERE event_key=?").bind(body(x), x.key);
  // Telegram does not work for this bot: everything waits. One alert per outage, however many messages it touches.
  const failed = async (error) => {
    const now = Math.floor(io.now()), wait = RETRY[Math.min(down?.n || 0, RETRY.length - 1)];
    if (down?.ok && now - down.last > 600) down = { left: down.left }; // a new problem, not the old one
    down = { since: start, left: [], ...down, n: (down?.n || 0) + 1, last: now, error };
    delete down.ok;
    await env.DB.batch([...save, put('down', down), put('hold', String(now + wait))]);
    save = [];
    await logError(env, league, error, now);
    if (!down.told && now - down.since >= OUTAGE) {
      const r = await safeTellOwner(env, 'outage', `⚠️ ${botName(league)} cannot post in the group since ${hhmm(down.since)}. It keeps trying every minute and you get a message when it works again.\n${error}`, now);
      if (r.ok) await put('down', { ...down, told: 1 }).run();
    }
    return wait;
  };
  const leftOut = async (left) => {
    if (!left.length) return;
    if (down) { down.left.push(...left); await put('down', down).run(); } else await safeTellOwner(env, 'outage', `⚠️ ${botName(league)}: left out because they were too old after a sending problem:${listed(left)}`, start);
  };
  const recovered = async () => {
    const d = down; down = null;
    await env.DB.batch([...save, forget('down', 'hold')]); save = [];
    const long = d.told || d.last - d.since >= OUTAGE, left = d.left.length ? `\nLeft out because they were too old:${listed(d.left)}` : '';
    if (long) await safeTellOwner(env, 'recovery', `✅ ${botName(league)} works again. It could not post from ${hhmm(d.since)} to ${hhmm(d.last)}.${left}`, start);
    else if (d.left.length) await safeTellOwner(env, 'recovery', `⚠️ ${botName(league)} had a short sending problem.${left}`, start);
  };

  // Is the bot working again? It writes its newest message once more, unchanged, which nobody can see.
  if (down && !down.ok) {
    const x = await env.DB.prepare("SELECT text, message_id FROM sent_log WHERE league=? AND action<>'pin' AND message_id IS NOT NULL ORDER BY id DESC LIMIT 1").bind(league).first();
    const r = x && await call(env, league, 'editMessageText', { chat_id: env.TG_GROUP_ID, message_id: x.message_id, ...(x.text.startsWith('<h3>') ? { rich_message: { html: x.text } } : { text: x.text, parse_mode: 'HTML', link_preview_options: { is_disabled: true } }) });
    if (r && (r.unknown || r.offline)) return failed(r.error);
    if (r?.retry) { await put('hold', String(Math.ceil(io.now()) + r.wait + 1)).run(); return r.wait + 1; }
    down.ok = 1;
    await put('down', down).run();
  }

  // A run that died between sending and saving: we cannot know if it arrived, so it is looked for like any unclear answer.
  const all = q.results.map((x) => ({ ...x, ...JSON.parse(x.payload || '{}') })), lost = all.filter((x) => x.status === 'sending' && start - x.sent_at > 120);
  for (const x of lost) { x.from ??= x.sent_at; x.status = x.action === 'edit' || x.action === 'pin' ? 'queued' : 'checking'; }
  if (lost.length) {
    await env.DB.batch(lost.map((x) => (x.status === 'queued' ? again(x) : check(x))));
    await logError(env, league, `${lost.length} message(s) were cut off while sending: ${lost.map((x) => x.key).join(', ')}`, start);
  }

  // Messages without a clear answer: are they in the group? Goals and red cards that can go out now go first.
  const pending = all.filter((x) => x.status === 'checking'), memo = kept.check ? JSON.parse(kept.check) : {};
  const checkAt = pending.length ? Math.max(Math.min(...pending.map((x) => x.sent_at)) + CHECK_AFTER, memo.at || 0) : null;
  const urgent = all.some((x) => x.status === 'queued' && x.prio <= 1 && !(x.next > start) && x.target_status !== 'checking');
  if (checkAt !== null && checkAt <= start && !urgent) {
    const due = pending.filter((x) => x.sent_at + CHECK_AFTER <= start), from = Math.min(...due.map((x) => x.from ?? x.sent_at));
    const [low, known, daily] = await env.DB.batch([env.DB.prepare(LOW).bind(from), env.DB.prepare(KNOWN).bind(from),
      env.DB.prepare('SELECT 1 FROM daily_posts WHERE bot=? AND message_id IS NULL AND posted_at>?').bind(league, from - 900)]);
    const r = await search(env, league, { low: low.results[0]?.id, known: known.results.map((x) => x.id), absent: memo.absent, budget: 4 });
    if (r.result === 'down') { save.push(put('check', { absent: r.absent })); return failed('the group could not be checked for missing messages'); }
    if (r.result === 'more') { await put('check', { absent: r.absent }).run(); return 0; }
    // A daily post by the same bot is on its way: it may be the one that was found.
    if (r.result !== 'absent' && daily.results.length && start - from < LATE_LIFE) { await put('check', { absent: r.absent, at: start + 60 }).run(); return 60; }
    const steps = [forget('check')], left = [];
    if (r.result === 'absent') {
      for (const x of due) {
        const life = x.kind === 'moments' ? MOMENT_LIFE : MATCH_POSTS.has(x.kind) ? LATE_LIFE : Infinity;
        if (start - x.posted_at > life || x.half_over) { steps.push(env.DB.prepare("UPDATE posted_events SET status='dropped' WHERE event_key=?").bind(x.key)); left.push(x.kind === 'moments' ? 'km' : label(x)); continue; }
        x.late = life < Infinity || x.kind === 'big' ? 1 : undefined;
        steps.push(again(x));
      }
    } else if (r.result === 'found' && pending.length === 1) {
      const [x] = pending;
      steps.push(env.DB.prepare("UPDATE posted_events SET status='sent', telegram_message_id=?, payload=NULL WHERE event_key=?").bind(r.id, x.key),
        env.DB.prepare('INSERT INTO sent_log (time, league, thread, kind, action, event_key, text, message_id) VALUES (?,?,?,?,?,?,?,?)').bind(new Date(x.sent_at * 1000).toISOString(), league, x.topic, x.kind, x.action, x.key, x.text, r.id));
    } else {
      for (const x of pending) steps.push(env.DB.prepare("UPDATE posted_events SET status='unknown' WHERE event_key=?").bind(x.key));
    }
    await env.DB.batch(steps);
    // Only moments left out of a problem that is already over are not worth a message.
    if (down || left.some((x) => x !== 'km')) await leftOut(left);
    if (r.result !== 'absent' && !(r.result === 'found' && pending.length === 1)) {
      await logError(env, league, `unclear whether ${pending.length} message(s) arrived: ${pending.map((x) => x.key).join(', ')}`, start);
      await safeTellOwner(env, 'unclear', `⚠️ ${botName(league)}: Telegram did not say whether these arrived and it cannot be found out, so they are not sent again. Please look in the group:${listed(pending.map((x) => (x.kind === 'moments' ? 'km' : label(x))))}`, start);
    }
    return 0; // the rest in a fresh run
  }

  const left = [];
  let items = all.filter((x) => x.status === 'queued');
  // After an outage, what waited gets the late sign and what waited too long is left out.
  for (const x of items) {
    if (x.action === 'edit') { if (x.target_late && x.kind !== 'moments_edit') x.text = markLate(x.text, x.kind); if (start - x.posted_at > EDIT_LIFE) drop(x, 'failed'); continue; }
    if (MATCH_POSTS.has(x.kind) && start - x.posted_at > LATE_LIFE) { drop(x, 'dropped'); left.push(label(x)); continue; }
    if (down && (MATCH_POSTS.has(x.kind) || x.kind === 'moments') && start - x.posted_at > LATE_AFTER) x.late = 1;
    if (x.late) x.text = markLate(x.text, x.kind);
  }
  items = items.filter((x) => !x.gone);
  const held = (x) => ['sending', 'checking'].includes(x.target_status) && !byKey.has(x.target); // its message is not settled yet
  const byKey = new Map(items.map((x) => [x.key, x]));
  // Corrections to a message still in the queue go straight into it; of several edits only the last one is sent.
  const lastEdit = new Map();
  // A corrected score changes only the first line of a Live message, which may meanwhile hold other messages too.
  for (const x of items.filter((i) => i.kind === 'moments_edit')) {
    if (x.target_status === 'merged' && x.joined_to) {
      const t = await env.DB.prepare('SELECT telegram_message_id AS id, status FROM posted_events WHERE event_key=?').bind(x.joined_to).first();
      x.target = x.joined_to; x.target_id = t?.id; x.target_status = t?.status;
    }
    if (held(x)) continue;
    const waiting = byKey.get(x.target);
    if (waiting) { x.text = newHeader(waiting.text, x.text); continue; }
    const shown = x.target_id && await env.DB.prepare('SELECT text FROM sent_log WHERE event_key=? ORDER BY id DESC LIMIT 1').bind(x.target).first();
    if (shown) x.text = newHeader(shown.text, x.text); else drop(x, 'skipped');
  }
  if (bigs) {
    let used = bigs.results[0].c;
    for (const x of items.filter((i) => i.kind === 'big')) if (start - x.posted_at > 900 || used >= BIG_PER_HOUR[x.prio]) drop(x, 'dropped'); else used++;
  }
  for (const x of items) {
    if (!x.target || x.gone) continue;
    const waiting = byKey.get(x.target);
    if (x.action === 'edit') {
      if (waiting) { waiting.text = waiting.late ? markLate(x.text, waiting.kind) : x.text; drop(x, 'merged'); continue; }
      if (held(x)) continue;
      if (!x.target_id) { drop(x, 'skipped'); continue; }
      if (lastEdit.has(x.target)) drop(lastEdit.get(x.target), 'merged');
      lastEdit.set(x.target, x);
    } else if (!waiting && !x.target_id && [null, 'skipped', 'dry', 'failed', 'dropped'].includes(x.target_status)) drop(x, 'skipped'); // "no goal" makes no sense if the goal was never posted
  }
  // Key moments: drop old ones, then join what is left into one message per match.
  const perMatch = new Map(), joins = []; // a joined message remembers where its text went
  const lines = (x) => countMoments(x.text);
  for (const x of items) {
    if (x.gone) continue;
    // Nothing is joined across a goal or red card of the same match: the order would be lost.
    if (isLiveTopic(x.topic) && x.action !== 'edit' && x.kind !== 'moments') perMatch.delete(x.event_id);
    if (x.kind !== 'moments') continue;
    if (start - x.posted_at > MOMENT_LIFE) { drop(x, 'dropped'); if (down) left.push('km'); continue; }
    const first = perMatch.get(x.event_id);
    // A different priority means half-time or full-time stands between them.
    if (first && first.prio === x.prio && first.text.length + x.text.length < MAX_TEXT && (lines(first) + lines(x) <= MAX_LINES || start - first.posted_at > BACKLOG)) { first.text = joinMoments(first.text, x.text); drop(x, 'merged'); joins.push(env.DB.prepare('UPDATE posted_events SET target=? WHERE event_key=?').bind(first.key, x.key)); } else perMatch.set(x.event_id, x);
  }
  // Merged rows disappear from the queue, so the text they were merged into must be saved in the same step.
  const changed = items.filter((x) => !x.gone && x.kind !== 'moments_edit' && x.text !== JSON.parse(x.payload).text);
  const later = items.filter((x) => !x.gone && x.next > start); // edits that failed a moment ago let the others go first
  items = items.filter((x) => !x.gone && !(x.target && held(x)) && !(x.next > start));
  const tidy = [...Object.entries(gone).flatMap(([s, keys]) => mark(keys, s)), ...joins,
    ...changed.map((x) => env.DB.prepare("UPDATE posted_events SET payload=? WHERE event_key=? AND status='queued'").bind(body(x), x.key))];
  if (tidy.length) await env.DB.batch(tidy);
  if (left.length) await leftOut(left);

  // When something has to happen even if nothing more is sent now.
  const stuck = all.some((x) => x.status === 'sending');
  const soon = [stuck ? 60 : null, checkAt === null ? null : Math.max(1, checkAt - start), ...later.map((x) => x.next - start)].filter((x) => x !== null);
  const wake = (n) => { const w = [n, ...soon].filter((x) => x !== null); return w.length ? Math.min(...w) : null; };
  if (!items.length) {
    if (down && !pending.length && !later.length) await recovered();
    return wake(null);
  }
  const thread = await threads(env, league);
  const times = recent.results.map((r) => r.sent_at);
  let last = Math.max(0, ...times) * 1000;
  const sentIds = new Map();
  const problems = [];
  // save: the previous message's result, written together with the next claim
  let sent = 0, next = null, broken = null;

  for (const x of items) {
    // Sorted by priority, so everything after this has the same limit or a lower one.
    const busy = times.filter((t) => io.now() - t < 60).sort((a, b) => a - b), cap = CAP[Math.min(x.prio, 5)];
    if (busy.length >= cap) { next = Math.max(1, busy[busy.length - cap] + 60.1 - io.now()); break; }
    if (sent >= MAX_PER_RUN) { next = 0; break; }
    const targetId = x.target_id || sentIds.get(x.target);
    if (x.action === 'pin' && !targetId) {
      if (x.target_status === 'unknown' || x.target_status === 'dropped') { save.push(...mark([x.key], 'skipped')); continue; }
      next = 60; continue; // its message has not gone out yet
    }
    const wait = last + GAP_MS - io.now() * 1000;
    if (wait > 0) await io.sleep(Math.min(wait, GAP_MS));

    // The claim checks the pause switch in the same step, so /pause works between two messages.
    const claimedAt = Math.ceil(io.now());
    const claim = env.DB.prepare(`UPDATE posted_events SET status='sending', sent_at=? WHERE event_key=? AND status='queued' AND NOT ${PAUSED} RETURNING event_key`).bind(claimedAt, x.key);
    const t0 = io.now();
    const res = await env.DB.batch([...save, claim]);
    if (io.now() - t0 > 3) console.log(`slow database step: ${Math.round(io.now() - t0)} s`);
    save = [];
    if (!res.at(-1).results.length) { next = null; break; } // paused

    const msg = { chat_id: env.TG_GROUP_ID, ...(x.rich ? { rich_message: { html: x.text } } : { text: x.text, parse_mode: 'HTML', link_preview_options: { is_disabled: true } }) };
    let method = x.rich ? 'sendRichMessage' : 'sendMessage';
    if (x.action === 'edit') { method = 'editMessageText'; msg.message_id = targetId; } else if (x.action === 'pin') {
      method = 'pinChatMessage';
      for (const k of ['text', 'parse_mode', 'link_preview_options']) delete msg[k];
      msg.message_id = targetId; msg.disable_notification = true;
    } else {
      if (x.topic.includes(':') && !thread[x.topic]) { save.push(...mark([x.key], 'failed')); problems.push(`${x.kind} not delivered: topic ${x.topic} ID missing`); continue; }
      msg.message_thread_id = thread[x.topic];
      if (targetId) msg.reply_parameters = { message_id: targetId, allow_sending_without_reply: true };
    }
    const r = await call(env, league, method, msg);
    sent++; last = io.now() * 1000; times.push(claimedAt);
    if (r.ok) {
      const id = x.action === 'edit' || x.action === 'pin' ? targetId : r.id;
      if (id) sentIds.set(x.key, id);
      save.push(
        env.DB.prepare("UPDATE posted_events SET status='sent', telegram_message_id=?, payload=NULL, late=? WHERE event_key=?").bind(id ?? null, x.late ? 1 : 0, x.key),
        env.DB.prepare('INSERT INTO sent_log (time, league, thread, kind, action, event_key, text, message_id) VALUES (?,?,?,?,?,?,?,?)')
          .bind(new Date(claimedAt * 1000).toISOString(), league, `${x.topic} (${thread[x.topic]})`, x.kind, x.action, x.key, x.text, id ?? null),
      );
      if (down) await recovered();
    } else if (r.offline) {
      save.push(again(x)); // certainly not posted: back to its place in the queue
      broken = `${x.kind}: ${r.error}`;
      break;
    } else if (r.unknown) {
      x.from ??= claimedAt;
      // An edit that failed steps back for a minute, so that one bad message cannot block the ones behind it.
      if (x.action === 'edit' || x.action === 'pin') { x.next = Math.floor(io.now()) + 60; save.push(again(x)); } else save.push(check(x));
      broken = `${x.kind}: ${r.error}`;
      break;
    } else if (r.retry) {
      // Too many messages (429): certainly not posted. The bot waits as long as Telegram asks.
      save.push(again(x), put('hold', String(Math.ceil(io.now()) + r.wait + 1)));
      if (r.wait > 60) problems.push(`Telegram refused a ${x.kind} message, it will be tried again: ${r.error}`);
      next = r.wait + 1;
      break;
    } else {
      save.push(...mark([x.key], 'failed'));
      problems.push(`${x.kind} not delivered: ${r.error}`);
    }
  }
  if (!broken && save.length) await env.DB.batch(save);
  for (const p of problems.slice(0, 3)) await alert(env, league, p, Math.floor(io.now()));
  if (broken) return failed(broken);
  return wake(next);
}
