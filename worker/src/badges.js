// Verified club badge custom emoji IDs mapped strictly by ESPN team ID (never by team name).
// All IDs were visually verified against their rendered sticker image before adding.
import CLUB_BADGES from './club_badges.json' with { type: 'json' };

export { CLUB_BADGES };
export const BADGE_FALLBACK = '▫️'; // Neutral fallback tested accepted by Telegram (avoids misleading AC Milan 🟥)
export const MAX_CLUB_BADGES = 40; // Separate from the 5 animated emojis limit
export const isClubBadgesOn = (env) => env?.CLUB_BADGES === 'true';

const BADGE_RE = new RegExp(` ?<tg-emoji emoji-id="\\d+">${BADGE_FALLBACK}<\\/tg-emoji> ?`, 'g');
const ALL_BADGE_IDS = new Set(Object.values(CLUB_BADGES).flatMap((league) => Object.values(league)));

// Returns the badge custom emoji ID for a single club, or null if not verified.
export const badgeId = (league, teamId) => {
  if (!league || teamId == null) return null;
  return CLUB_BADGES[league]?.[String(teamId)] || null;
};

// Returns [homeBadgeId, awayBadgeId] ONLY when BOTH clubs in the match have a verified badge.
export function badgePair(league, homeId, awayId) {
  const h = badgeId(league, homeId);
  const a = badgeId(league, awayId);
  return h && a ? [h, a] : null;
}

export const badgeTag = (id) => `<tg-emoji emoji-id="${id}">${BADGE_FALLBACK}</tg-emoji>`;

// Formats a match with badges only when both clubs have one: "<homeBadge> <left> <right> <awayBadge>".
export function withBadgePair(league, homeId, awayId, inner, on = false) {
  if (!on) return inner;
  const pair = badgePair(league, homeId, awayId);
  if (!pair) return inner;
  return `${badgeTag(pair[0])} ${inner} ${badgeTag(pair[1])}`;
}

// Removes all club badge <tg-emoji> tags and any single adjacent space they added, leaving zero stray symbols.
export function stripBadges(html) {
  if (typeof html !== 'string' || !html.includes(BADGE_FALLBACK)) return html;
  return html.replace(BADGE_RE, (m) => (m.startsWith(' ') && m.endsWith(' ') ? ' ' : ''));
}

// Returns true if the given custom emoji ID is a known verified club badge ID.
export const isBadgeEmojiId = (id) => ALL_BADGE_IDS.has(String(id));

// Trims club badge tags beyond `max` or when total length would exceed `limit`.
export function enforceBadgeLimit(html, max = MAX_CLUB_BADGES, limit = 4096) {
  if (typeof html !== 'string' || !html.includes(BADGE_FALLBACK)) return html;
  const re = new RegExp(`<tg-emoji emoji-id="(\\d+)">${BADGE_FALLBACK}<\\/tg-emoji>`, 'g');
  let count = 0;
  let result = html;
  if ((html.match(re) || []).length <= max && html.length <= limit) return html;
  // Remove excess badges cleanly from the end inward if over limit.
  const out = [];
  let last = 0, len = 0;
  for (const m of html.matchAll(re)) {
    const chunk = html.slice(last, m.index);
    const keep = count < max && (len + chunk.length + m[0].length <= limit);
    if (keep) {
      out.push(chunk, m[0]);
      count++;
      len += chunk.length + m[0].length;
    } else {
      // Drop the badge tag and one space around it cleanly.
      const trimmed = chunk.endsWith(' ') && html[m.index + m[0].length] !== ' ' ? chunk.slice(0, -1) : chunk;
      out.push(trimmed);
      len += trimmed.length;
    }
    last = m.index + m[0].length;
  }
  out.push(html.slice(last));
  result = out.join('');
  return result.replace(/ {2,}/g, ' ');
}
