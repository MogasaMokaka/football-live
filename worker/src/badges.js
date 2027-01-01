// Verified club badge custom emoji IDs mapped strictly by global ESPN team ID (never by team name).
// All 196 IDs were visually verified against their rendered sticker image before adding.
// Also includes normal country flag emojis for international matches (works without Premium).
import CLUB_BADGES from './club_badges.json' with { type: 'json' };
import { isIntl } from './competitions.js';

export { CLUB_BADGES };
export const BADGE_FALLBACK = '▫️'; // Neutral fallback tested accepted by Telegram (avoids misleading AC Milan 🟥)
export const MAX_CLUB_BADGES = 40; // Separate from the 5 animated emojis limit
export const isClubBadgesOn = (env) => env?.CLUB_BADGES === 'true';

// An en space: wider than a normal space, and Telegram never collapses it in rich messages.
export const GAP = '\u2002';
const BADGE_RE = new RegExp(`[ ${GAP}]?<tg-emoji emoji-id="\\d+">${BADGE_FALLBACK}<\\/tg-emoji>[ ${GAP}]?`, 'g');
const withoutBadge = (m) => (/^[ \u2002]/.test(m) && /[ \u2002]$/.test(m) ? ' ' : '');
// Global index: ESPN uses the same team ID across domestic leagues, cups, and UEFA competitions.
const BY_ESPN_ID = new Map();
for (const section of Object.values(CLUB_BADGES)) {
  for (const [espnId, emojiId] of Object.entries(section)) {
    BY_ESPN_ID.set(String(espnId), emojiId);
  }
}
const ALL_BADGE_IDS = new Set(BY_ESPN_ID.values());

// Returns the badge custom emoji ID for a single club in ANY competition, or null if not verified or disabled.
export const badgeId = (leagueOrId, maybeTeamId, disabledIds = null) => {
  const id = maybeTeamId === undefined ? leagueOrId : maybeTeamId;
  if (id == null) return null;
  const emojiId = BY_ESPN_ID.get(String(id)) || null;
  if (!emojiId) return null;
  if (disabledIds && disabledIds.has(emojiId)) return null;
  return emojiId;
};

// Returns [homeBadgeId, awayBadgeId] ONLY when BOTH clubs in the match have a verified, active badge.
export function badgePair(league, homeId, awayId, disabledIds = null) {
  const h = badgeId(homeId, undefined, disabledIds);
  const a = badgeId(awayId, undefined, disabledIds);
  return h && a ? [h, a] : null;
}

export const badgeTag = (id) => `<tg-emoji emoji-id="${id}">${BADGE_FALLBACK}</tg-emoji>`;

// Formats a match with badges only when both clubs have one: "<homeBadge> <inner> <awayBadge>".
export function withBadgePair(league, homeId, awayId, inner, on = false, disabledIds = null) {
  if (!on) return inner;
  const pair = badgePair(league, homeId, awayId, disabledIds);
  if (!pair) return inner;
  return `${badgeTag(pair[0])} ${inner} ${badgeTag(pair[1])}`;
}

// A result line with clear gaps between badge, team, score, team and badge: "<badge>  COV  1–3  BRE  <badge>".
// Without badges (off, or a club has none) it is the normal "COV 1–3 BRE".
export function badgeScore(league, homeId, awayId, home, score, away, on = false, disabledIds = null) {
  const pair = on ? badgePair(league, homeId, awayId, disabledIds) : null;
  return pair ? [badgeTag(pair[0]), home, score, away, badgeTag(pair[1])].join(GAP) : `${home} ${score} ${away}`;
}

// Removes all club badge <tg-emoji> tags and any single adjacent space they added, leaving zero stray symbols.
export function stripBadges(html) {
  if (typeof html !== 'string' || !html.includes(BADGE_FALLBACK)) return html;
  return html.replace(BADGE_RE, withoutBadge);
}

export const isBadgeEmojiId = (id) => ALL_BADGE_IDS.has(String(id));
export const allBadgeIds = () => [...ALL_BADGE_IDS];

// Trims club badge tags beyond `max` or when total length would exceed `limit`.
// Always keeps badges in PAIRS (never removes only one badge of a match).
export function enforceBadgeLimit(html, max = MAX_CLUB_BADGES, limit = 4096) {
  if (typeof html !== 'string' || !html.includes(BADGE_FALLBACK)) return html;
  const maxEven = Math.max(0, max - (max % 2));
  const re = new RegExp(`<tg-emoji emoji-id="(\\d+)">${BADGE_FALLBACK}<\\/tg-emoji>`, 'g');
  const matches = [...html.matchAll(re)];
  if (matches.length <= maxEven && html.length <= limit) return html;
  // Determine how many whole pairs (2 badges each) fit within both maxEven and limit.
  const pairCount = Math.floor(matches.length / 2);
  let keepPairs = Math.min(pairCount, maxEven / 2);
  const buildWithPairs = (pairs) => { let i = 0; return html.replace(BADGE_RE, (m) => (i++ < pairs * 2 ? m : withoutBadge(m))); };
  let result = buildWithPairs(keepPairs);
  while (keepPairs > 0 && result.length > limit) {
    keepPairs--;
    result = buildWithPairs(keepPairs);
  }
  return result;
}

// Normal country flag emojis for international matches (work without Telegram Premium).
export const COUNTRY_FLAGS = {
  albania: '🇦🇱', algeria: '🇩🇿', andorra: '🇦🇩', angola: '🇦🇴', argentina: '🇦🇷', armenia: '🇦🇲',
  australia: '🇦🇺', austria: '🇦🇹', azerbaijan: '🇦🇿', bahrain: '🇧🇭', belgium: '🇧🇪', benin: '🇧🇯',
  bolivia: '🇧🇴', bosnia: '🇧🇦', 'bosnia and herzegovina': '🇧🇦', botswana: '🇧🇼', brazil: '🇧🇷',
  bulgaria: '🇧🇬', 'burkina faso': '🇧🇫', burundi: '🇧🇮', cameroon: '🇨🇲', canada: '🇨🇦',
  'cape verde': '🇨🇻', chile: '🇨🇱', china: '🇨🇳', colombia: '🇨🇴', comoros: '🇰🇲', congo: '🇨🇬',
  'costa rica': '🇨🇷', croatia: '🇭🇷', cyprus: '🇨🇾', czechia: '🇨🇿', 'czech republic': '🇨🇿',
  denmark: '🇩🇰', 'dr congo': '🇨🇩', ecuador: '🇪🇨', egypt: '🇪🇬', 'el salvador': '🇸🇻',
  england: '🏴󠁧󠁢󠁥󠁮󠁧󠁿', 'equatorial guinea': '🇬🇶', estonia: '🇪🇪', ethiopia: '🇪🇹', 'faroe islands': '🇫🇴',
  finland: '🇫🇮', france: '🇫🇷', gabon: '🇬🇦', gambia: '🇬🇲', georgia: '🇬🇪', germany: '🇩🇪',
  ghana: '🇬🇭', gibraltar: '🇬🇮', greece: '🇬🇷', guatemala: '🇬🇹', guinea: '🇬🇳', 'guinea-bissau': '🇬🇼',
  haiti: '🇭🇹', honduras: '🇭🇳', hungary: '🇭🇺', iceland: '🇮🇸', india: '🇮🇳', indonesia: '🇮🇩',
  iran: '🇮🇷', iraq: '🇮🇶', ireland: '🇮🇪', 'republic of ireland': '🇮🇪', israel: '🇮🇱', italy: '🇮🇹',
  'ivory coast': '🇨🇮', "côte d'ivoire": '🇨🇮', jamaica: '🇯🇲', japan: '🇯🇵', jordan: '🇯🇴',
  kazakhstan: '🇰🇿', kenya: '🇰🇪', kosovo: '🇽🇰', kuwait: '🇰🇼', kyrgyzstan: '🇰🇬', latvia: '🇱🇻',
  lebanon: '🇱🇧', lesotho: '🇱🇸', liberia: '🇱🇷', libya: '🇱🇾', liechtenstein: '🇱🇮', lithuania: '🇱🇹',
  luxembourg: '🇱🇺', madagascar: '🇲🇬', malawi: '🇲🇼', malaysia: '🇲🇾', mali: '🇲🇱', malta: '🇲🇹',
  mauritania: '🇲🇷', mexico: '🇲🇽', moldova: '🇲🇩', montenegro: '🇲🇪', morocco: '🇲🇦', mozambique: '🇲🇿',
  namibia: '🇳🇦', netherlands: '🇳🇱', 'new zealand': '🇳🇿', niger: '🇳🇪', nigeria: '🇳🇬',
  'north korea': '🇰🇵', 'north macedonia': '🇲🇰', 'northern ireland': '🇬🇧', norway: '🇳🇴', oman: '🇴🇲',
  palestine: '🇵🇸', panama: '🇵🇦', paraguay: '🇵🇾', peru: '🇵🇪', poland: '🇵🇱', portugal: '🇵🇹',
  qatar: '🇶🇦', romania: '🇷🇴', russia: '🇷🇺', rwanda: '🇷🇼', 'san marino': '🇸🇲', 'saudi arabia': '🇸🇦',
  scotland: '🏴󠁧󠁢󠁳󠁣󠁴󠁿', senegal: '🇸🇳', serbia: '🇷🇸', 'sierra leone': '🇸🇱', slovakia: '🇸🇰',
  slovenia: '🇸🇮', 'south africa': '🇿🇦', 'south korea': '🇰🇷', spain: '🇪🇸', sudan: '🇸🇩',
  sweden: '🇸🇪', switzerland: '🇨🇭', syria: '🇸🇾', tanzania: '🇹🇿', thailand: '🇹🇭', togo: '🇹🇬',
  tunisia: '🇹🇳', turkey: '🇹🇷', türkiye: '🇹🇷', uganda: '🇺🇬', ukraine: '🇺🇦',
  'united arab emirates': '🇦🇪', 'united states': '🇺🇸', usa: '🇺🇸', uruguay: '🇺🇾', uzbekistan: 'UZ',
  venezuela: '🇻🇪', vietnam: '🇻🇳', wales: '🏴󠁧󠁢󠁷󠁬󠁳󠁿', zambia: '🇿🇲', zimbabwe: '🇿🇼',
};
COUNTRY_FLAGS.uzbekistan = '🇺🇿';

export function countryFlag(name) {
  if (!name) return '';
  return COUNTRY_FLAGS[String(name).trim().toLowerCase()] || '';
}

export function withFlag(league, name) {
  if (!isIntl(league)) return name;
  const flag = countryFlag(name);
  return flag ? `${flag} ${name}` : name;
}

// Daily verification that every configured badge ID still exists on Telegram.
// Returns { ok, missing: string[], checked: number }. Checks in batches of 200 (Telegram's API limit).
export async function checkBadgeStickers(callFn, env) {
  const ids = allBadgeIds();
  const found = new Set();
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const r = await callFn(env, 'general', 'getCustomEmojiStickers', { custom_emoji_ids: chunk });
    if (!r.ok) return { ok: false, error: r.error, missing: [], checked: 0 };
    for (const s of r.result || []) if (s.custom_emoji_id) found.add(String(s.custom_emoji_id));
  }
  const missing = ids.filter((id) => !found.has(id));
  return { ok: true, missing, checked: ids.length };
}
