// Sends one league's queue with that league's bot, a few messages per run. The Sender alarm in index.js calls it
// again after the number of seconds it returns, so every run has its own limits.
import { call } from './telegram.js';
import { joinMoments, newHeader } from './format.js';
import { alert, PAUSED, threads } from './store.js';

const CAP = [18, 18, 18, 15, 15, 12];  // messages per 60 s by priority; the last slots are kept free for goals and red cards
const GAP_MS = 1100;                   // about one message per second in a chat
const MOMENT_LIFE = 600;               // key moments older than this are dropped
const MAX_PER_RUN = 3;                 // about 1.3 ms of CPU each (measured), so a run stays well under 10 ms
const MAX_TEXT = 3800;
const MAX_LINES = 5, BACKLOG = 60;     // waiting moments are joined up to 5 lines, or freely once they have waited a minute
const BIG_PER_HOUR = [6, 5, 4];        // big moments in General, by importance: the last places are for the biggest

// Returns the seconds to wait before the next run, or null when there is nothing left to send.
// io.now() gives seconds, io.sleep(ms) waits. Tests replace both.
export async function flush(env, league, io) {
  const start = Math.floor(io.now());
  const [q, recent, hold, bigs] = await env.DB.batch([
    // Goals, red cards and VAR decisions: the main topic first, then the Live topic in its own order.
    env.DB.prepare(`SELECT q.event_key AS key, q.event_id, q.kind, q.telegram_chat_thread AS topic, q.payload, q.prio, q.target, q.posted_at, q.status, q.sent_at,
        t.telegram_message_id AS target_id, t.status AS target_status, t.target AS joined_to
      FROM posted_events q LEFT JOIN posted_events t ON t.event_key = q.target
      WHERE q.league=? AND q.status IN ('queued','sending') ORDER BY q.prio, (q.prio=0 AND q.telegram_chat_thread='live'), q.id LIMIT 80`).bind(league),
    env.DB.prepare('SELECT sent_at FROM posted_events WHERE league=? AND sent_at>?').bind(league, start - 60),
    env.DB.prepare('SELECT value FROM settings WHERE key=?').bind(`hold:${league}`),
    ...(league === 'general' ? [env.DB.prepare("SELECT count(*) AS c FROM posted_events WHERE league='general' AND sent_at>? AND kind='big'").bind(start - 3600)] : []),
  ]);
  const mark = (keys, status) => env.DB.prepare(`UPDATE posted_events SET status=?, payload=NULL WHERE event_key IN (${keys.map(() => '?').join(',')}) AND status IN ('queued','sending')`).bind(status, ...keys);
  const gone = {};
  const drop = (x, status) => { (gone[status] ??= []).push(x.key); x.gone = true; };

  // A run that died between sending and saving: we cannot know if it arrived, so it is not repeated.
  const lost = q.results.filter((x) => x.status === 'sending' && start - x.sent_at > 120);
  for (const x of lost) drop(x, 'unknown');

  let items = q.results.filter((x) => x.status === 'queued').map((x) => ({ ...x, ...JSON.parse(x.payload) }));
  const byKey = new Map(items.map((x) => [x.key, x]));
  // Corrections to a message still in the queue go straight into it; of several edits only the last one is sent.
  const lastEdit = new Map();
  // A corrected score changes only the first line of a Live message, which may meanwhile hold other messages too.
  for (const x of items.filter((i) => i.kind === 'moments_edit')) {
    if (x.target_status === 'merged' && x.joined_to) {
      const t = await env.DB.prepare('SELECT telegram_message_id AS id, status FROM posted_events WHERE event_key=?').bind(x.joined_to).first();
      x.target = x.joined_to; x.target_id = t?.id; x.target_status = t?.status;
    }
    if (x.target_status === 'sending') continue;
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
      if (waiting) { waiting.text = x.text; drop(x, 'merged'); continue; }
      if (x.target_status === 'sending') continue;
      if (!x.target_id) { drop(x, 'skipped'); continue; }
      if (lastEdit.has(x.target)) drop(lastEdit.get(x.target), 'merged');
      lastEdit.set(x.target, x);
    } else if (!waiting && !x.target_id && [null, 'skipped', 'dry', 'failed'].includes(x.target_status)) drop(x, 'skipped'); // "no goal" makes no sense if the goal was never posted
  }
  // Key moments: drop old ones, then join what is left into one message per match.
  const perMatch = new Map(), joins = []; // a joined message remembers where its text went
  const lines = (x) => x.text.split('\n').length - 1;
  for (const x of items) {
    if (x.gone) continue;
    // Nothing is joined across a goal or red card of the same match: the order would be lost.
    if (x.topic === 'live' && x.action !== 'edit' && x.kind !== 'moments') perMatch.delete(x.event_id);
    if (x.kind !== 'moments') continue;
    if (start - x.posted_at > MOMENT_LIFE) { drop(x, 'dropped'); continue; }
    const first = perMatch.get(x.event_id);
    // A different priority means half-time or full-time stands between them.
    if (first && first.prio === x.prio && first.text.length + x.text.length < MAX_TEXT && (lines(first) + lines(x) <= MAX_LINES || start - first.posted_at > BACKLOG)) { first.text = joinMoments(first.text, x.text); drop(x, 'merged'); joins.push(env.DB.prepare('UPDATE posted_events SET target=? WHERE event_key=?').bind(first.key, x.key)); } else perMatch.set(x.event_id, x);
  }
  // Merged rows disappear from the queue, so the text they were merged into must be saved in the same step.
  const changed = items.filter((x) => !x.gone && x.kind !== 'moments_edit' && x.text !== JSON.parse(x.payload).text);
  items = items.filter((x) => !x.gone && !(x.action === 'edit' && x.target_status === 'sending'));
  const payload = (x) => JSON.stringify({ action: x.action, text: x.text, rich: x.rich });
  const tidy = [...Object.entries(gone).map(([s, keys]) => mark(keys, s)), ...joins,
    ...changed.map((x) => env.DB.prepare("UPDATE posted_events SET payload=? WHERE event_key=? AND status='queued'").bind(payload(x), x.key))];
  if (tidy.length) await env.DB.batch(tidy);
  if (lost.length) await alert(env, league, `${lost.length} message(s) were cut off while sending and not repeated: ${lost.map((x) => x.key).join(', ')}`, start);

  const stuck = q.results.some((x) => x.status === 'sending' && !x.gone);
  if (!items.length) return stuck ? 60 : null;
  const until = Number(hold.results[0]?.value || 0);
  if (until > start) return until - start;
  const thread = await threads(env, league);
  const times = recent.results.map((r) => r.sent_at);
  let last = Math.max(0, ...times) * 1000;
  const sentIds = new Map();
  const problems = [];
  let save = [];   // the previous message's result, written together with the next claim
  let sent = 0, refused = 0, next = stuck ? 60 : null;

  for (const x of items) {
    // Sorted by priority, so everything after this has the same limit or a lower one.
    const busy = times.filter((t) => io.now() - t < 60).sort((a, b) => a - b), cap = CAP[Math.min(x.prio, 5)];
    if (busy.length >= cap) { next = Math.max(1, busy[busy.length - cap] + 60.1 - io.now()); break; }
    if (sent >= MAX_PER_RUN) { next = 0; break; }
    const targetId = x.target_id || sentIds.get(x.target);
    if (x.action === 'pin' && !targetId) { next = 60; continue; } // its message has not gone out yet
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

    const body = { chat_id: env.TG_GROUP_ID, ...(x.rich ? { rich_message: { html: x.text } } : { text: x.text, parse_mode: 'HTML', link_preview_options: { is_disabled: true } }) };
    let method = x.rich ? 'sendRichMessage' : 'sendMessage';
    if (x.action === 'edit') { method = 'editMessageText'; body.message_id = targetId; } else if (x.action === 'pin') {
      method = 'pinChatMessage';
      for (const k of ['text', 'parse_mode', 'link_preview_options']) delete body[k];
      body.message_id = targetId; body.disable_notification = true;
    } else {
      body.message_thread_id = thread[x.topic];
      if (targetId) body.reply_parameters = { message_id: targetId, allow_sending_without_reply: true };
    }
    const r = await call(env, league, method, body);
    sent++; last = io.now() * 1000; times.push(claimedAt);
    if (r.ok) {
      const id = x.action === 'edit' || x.action === 'pin' ? targetId : r.id;
      if (id) sentIds.set(x.key, id);
      save.push(
        env.DB.prepare("UPDATE posted_events SET status='sent', telegram_message_id=?, payload=NULL WHERE event_key=?").bind(id ?? null, x.key),
        env.DB.prepare('INSERT INTO sent_log (time, league, thread, kind, action, event_key, text, message_id) VALUES (?,?,?,?,?,?,?,?)')
          .bind(new Date(claimedAt * 1000).toISOString(), league, `${x.topic} (${thread[x.topic]})`, x.kind, x.action, x.key, x.text, id ?? null),
      );
    } else if (r.retry && !r.wait && x.kind === 'moments' && x.prio === 2) {
      save.push(mark([x.key], 'dropped')); // a later try would come after the half-time or full-time message
    } else if (r.retry) {
      // Back in the queue, unless paused meanwhile. A 429 also stops this bot for as long as Telegram asks.
      save.push(env.DB.prepare(`UPDATE posted_events SET status=CASE WHEN ${PAUSED} THEN 'skipped' ELSE 'queued' END WHERE event_key=?`).bind(x.key));
      if (r.wait) save.push(env.DB.prepare('INSERT INTO settings (key, value) VALUES (?,?) ON CONFLICT (key) DO UPDATE SET value=excluded.value').bind(`hold:${league}`, String(Math.ceil(io.now()) + r.wait + 1)));
      if (r.wait > 60 || !r.wait) problems.push(`Telegram refused a ${x.kind} message, it will be tried again: ${r.error}`);
      next = r.wait ? r.wait + 1 : 60;
      if (r.wait || ++refused >= 3) break;   // a single bad message must not block the ones behind it
    } else {
      save.push(mark([x.key], r.unknown ? 'unknown' : 'failed'));
      problems.push(`${x.kind} not delivered: ${r.error}`);
    }
  }
  if (save.length) await env.DB.batch(save);
  for (const p of problems.slice(0, 3)) await alert(env, league, p, Math.floor(io.now()));
  return next;
}
