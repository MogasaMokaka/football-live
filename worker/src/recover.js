// Finds out whether a message that Telegram never confirmed is in the group. All messages of a group are numbered in one
// row, whoever sends them, so a number nobody has logged is the only place a lost message can be. Only the bot that
// sent a message can see it, so that bot looks at each such number.
import { call } from './telegram.js';

const AHEAD = 3;        // numbers after the newest known one: the lost message may be the newest
const MAX_GAPS = 30;    // more unexplained numbers than this: something else is going on, so no conclusion

// Does this bot see the message? It tries to forward it to the owner's private chat. League bots may not write there, so
// nothing arrives, but Telegram looks for the message first: "Forbidden" means found.
// true, false, null (no clear answer) or 'down' (Telegram does not answer, look again later).
export async function sees(env, who, id) {
  const r = await call(env, who, 'forwardMessage', { chat_id: env.TG_OWNER_CHAT_ID, from_chat_id: env.TG_GROUP_ID, message_id: id, disable_notification: true });
  if (r.ok) { if (r.id) await call(env, who, 'deleteMessage', { chat_id: env.TG_OWNER_CHAT_ID, message_id: r.id }); return true; }
  if (/message to forward not found/i.test(r.error)) return false;
  if (r.code === 403 || /can't be forwarded/i.test(r.error)) return true;
  return r.unknown || r.retry ? 'down' : null;
}

// low: newest number that is certainly older than the lost message. known: logged numbers above it. absent: numbers
// already looked at and empty. At most `budget` numbers are looked at.
// Returns { result: 'absent' | 'found' | 'unclear' | 'more' | 'down', id, absent }.
export async function search(env, who, { low, known, absent = [], budget = 5 }) {
  if (!low) return { result: 'unclear', absent };
  const have = new Set([...known, ...absent]), top = Math.max(low, ...known), gaps = [], found = [];
  for (let id = low + 1; id < top; id++) if (!have.has(id)) gaps.push(id);
  if (gaps.length > MAX_GAPS) return { result: 'unclear', absent };
  const clear = [...absent];
  // The numbers after the newest one can still be given out, so they count only for this look.
  const ahead = Array.from({ length: AHEAD }, (_, i) => top + 1 + i);
  for (const id of [...gaps, ...ahead]) {
    if (budget < (id > top ? top + AHEAD - id + 1 : 1)) return { result: 'more', absent: clear };
    budget--;
    const s = await sees(env, who, id);
    if (s === 'down') return { result: 'down', absent: clear };
    if (s === null) return { result: 'unclear', absent: clear };
    if (s) found.push(id); else if (id < top) clear.push(id);
  }
  return found.length ? { result: found.length === 1 ? 'found' : 'unclear', id: found[0], absent: clear } : { result: 'absent', absent: clear };
}

// The numbers the search needs. from: when the lost message was first tried.
// Every message claimed more than 30 seconds earlier had its number before that (a call takes 25 seconds at most).
const ALL = "league IN ('eng.1','esp.1','ita.1','ger.1','fra.1','general')";
// The start is the newest message before that, up to 90 days back (as long as messages are kept): in a break nothing is posted
// for days, and without a start number the search can only end as "unclear" (26 December 2026).
export const LOW = `SELECT max(id) AS id FROM (SELECT max(telegram_message_id) AS id FROM posted_events WHERE ${ALL} AND sent_at BETWEEN ?1-7776000 AND ?1-30
  UNION ALL SELECT max(message_id) FROM daily_posts WHERE posted_at BETWEEN ?1-7776000 AND ?1-900)`;
export const KNOWN = `SELECT telegram_message_id AS id FROM posted_events WHERE ${ALL} AND sent_at>=?1-60 AND telegram_message_id IS NOT NULL
  UNION SELECT message_id FROM daily_posts WHERE posted_at>=?1-1800 AND message_id IS NOT NULL`;
