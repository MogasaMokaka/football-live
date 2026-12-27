// Explicit icon lookup by event name for Football Live's own animated match icon pack.
// Never uses blind emoji replacement, so form circles (🟢 ⚪ 🔴), table zones, poll results,
// "Goal removed" / "Red card cancelled", private menus, status, and reports always stay normal emojis.
import OWN_EMOJI from './own_emoji.json' with { type: 'json' };

export { OWN_EMOJI };

export const ICON_FALLBACK = {
  goal: '⚽',
  assist: '👟',
  pen_scored: '✅',
  pen_missed: '❌',
  no_goal: '🚫',
  yellow: '🟨',
  second_yellow: '🟥',
  red: '🟥',
  offside: '🚩',
  var_check: '🖥',
  var_decision: '🖥',
  var_cancelled: '🖥',
  sub: '🔄',
  kickoff: '🟢',
  halftime: '⏸',
  fulltime: '🏁',
  extra_time: '⏱',
  winner: '🏆',
  stadium: '🏟️',
};

export const isOwnIconsOn = (env) => env?.ANIMATED_EMOJI === 'true';

// Returns our animated <tg-emoji> tag for a named event icon when `on === true`,
// or the exact normal fallback emoji when `on` is falsy (default OFF).
export function icon(name, on = false) {
  const fallback = ICON_FALLBACK[name];
  if (!fallback) throw new Error(`Unknown icon name: ${name}`);
  if (!on) return fallback;
  const id = OWN_EMOJI.icons?.[name]?.id;
  if (!id) return fallback;
  return `<tg-emoji emoji-id="${id}">${fallback}</tg-emoji>`;
}

const OWN_IDS = new Set(Object.values(OWN_EMOJI.icons || {}).map((x) => String(x.id)));
export const isOwnIconId = (id) => OWN_IDS.has(String(id));
