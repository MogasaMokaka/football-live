// Explicit icon lookup by event name using Telegram's own animated custom emojis.
// Every ID was checked via getStickerSet + visual inspection at 100 px and 20 px on dark and light backgrounds.
// Events without a matching animated emoji keep their normal emoji.
// Form circles, table zones, poll results, "Goal removed", menus, and reports never call icon() and stay normal.

export const EVENT_ICONS = {
  goal: { emoji: '⚽', id: '5373101763442255191', pack: 'RestrictedEmoji', animated: true },
  assist: { emoji: '👟', id: '5226753003393955211', pack: 'futbol_icon', animated: true }, // sticker #018 boot
  pen_scored: { emoji: '✅', id: '5427009714745517609', pack: 'RestrictedEmoji', animated: true },
  pen_missed: { emoji: '❌', id: '5465665476971471368', pack: 'RestrictedEmoji', animated: true },
  no_goal: { emoji: '🚫', id: '5240241223632954241', pack: 'NewsEmoji', animated: true },
  fire: { emoji: '🔥', id: '5420315771991497307', pack: 'RestrictedEmoji', animated: true },
  fulltime: { emoji: '🏁', id: '5411520005386806155', pack: 'RestrictedEmoji', animated: true },
  winner: { emoji: '🏆', id: '5409008750893734809', pack: 'RestrictedEmoji', animated: true },
  gold_medal: { emoji: '🥇', id: '5280735858926822987', pack: 'RestrictedEmoji', animated: true },
  kickoff: { emoji: '🟢', id: '5416081784641168838', pack: 'NewsEmoji', animated: true },
  halftime: { emoji: '⏸', id: '5359543311897998264', pack: 'NewsEmoji', animated: true },
  sub: { emoji: '🔄', id: '5264727218734524899', pack: 'RestrictedEmoji', animated: true },
  offside: { emoji: '🚩', id: '5411175424455613715', pack: 'RestrictedEmoji', animated: true },
  injury: { emoji: '🚑', id: '5445188473063480079', pack: 'RestrictedEmoji', animated: true },
  near_miss: { emoji: '😮', id: '5370824412868122831', pack: 'RestrictedEmoji', animated: true },
  // Normal emojis (no matching animated version, or animated version did not look like the normal emoji):
  yellow: { emoji: '🟨', id: null, pack: null, animated: false },
  red: { emoji: '🟥', id: null, pack: null, animated: false },
  second_yellow: { emoji: '🟨🟥', id: null, pack: null, animated: false },
  stadium: { emoji: '🏟️', id: null, pack: null, animated: false },
  extra_time: { emoji: '⏱', id: null, pack: null, animated: false },
  var_check: { emoji: '🖥', id: null, pack: null, animated: false },
  var_decision: { emoji: '🖥', id: null, pack: null, animated: false, combo: ['🖥', 'pen_scored'] },
  var_cancelled: { emoji: '🖥', id: null, pack: null, animated: false, combo: ['🖥', 'pen_missed'] },
  rewind: { emoji: '⏪', id: null, pack: null, animated: false },
  save: { emoji: '🧤', id: null, pack: null, animated: false },
  woodwork: { emoji: '🥅', id: null, pack: null, animated: false },
};

export const ICON_FALLBACK = Object.fromEntries(Object.entries(EVENT_ICONS).map(([k, v]) => [k, v.emoji]));
export const isAnimatedEmojiOn = (env) => env?.ANIMATED_EMOJI === 'true';

const EVENT_ICON_IDS = new Set(Object.values(EVENT_ICONS).filter((x) => x.id).map((x) => String(x.id)));
export const isEventIconId = (id) => EVENT_ICON_IDS.has(String(id));

// Returns the animated <tg-emoji> tag (or combo) when `on === true`, or the normal fallback emoji when `on` is falsy.
export function icon(name, on = false) {
  const def = EVENT_ICONS[name];
  if (!def) throw new Error(`Unknown icon name: ${name}`);
  if (!on) return def.emoji;
  if (def.combo) return def.combo.map((part) => (EVENT_ICONS[part] ? icon(part, true) : part)).join(' ');
  if (!def.id) return def.emoji;
  return `<tg-emoji emoji-id="${def.id}">${def.emoji}</tg-emoji>`;
}
