// Single source of truth for all covered competitions: leagues, domestic cups, UEFA, and internationals.
// Shared by the Worker, GitHub Actions (daily posts), and scripts.

export const COMPETITIONS = [
  // Top 5 domestic leagues (existing topics, each handled by its own bot)
  { slug: 'eng.1', name: 'Premier League', label: null, type: 'league', topic: 'eng.1', bot: 'eng.1', table: true, tableBot: 'eng.1' },
  { slug: 'esp.1', name: 'La Liga', label: null, type: 'league', topic: 'esp.1', bot: 'esp.1', table: true, tableBot: 'esp.1' },
  { slug: 'ita.1', name: 'Serie A', label: null, type: 'league', topic: 'ita.1', bot: 'ita.1', table: true, tableBot: 'ita.1' },
  { slug: 'ger.1', name: 'Bundesliga', label: null, type: 'league', topic: 'ger.1', bot: 'ger.1', table: true, tableBot: 'ger.1' },
  { slug: 'fra.1', name: 'Ligue 1', label: null, type: 'league', topic: 'fra.1', bot: 'fra.1', table: true, tableBot: 'fra.1' },

  // Domestic cups (posted in their country's league topics, handled by that country's league bot)
  { slug: 'eng.fa', name: 'FA Cup', label: '🏆 FA Cup', type: 'cup', topic: 'eng.1', bot: 'eng.1', country: 'eng.1' },
  { slug: 'eng.league_cup', name: 'Carabao Cup', label: '🏆 Carabao Cup', type: 'cup', topic: 'eng.1', bot: 'eng.1', country: 'eng.1' },
  { slug: 'esp.copa_del_rey', name: 'Copa del Rey', label: '🏆 Copa del Rey', type: 'cup', topic: 'esp.1', bot: 'esp.1', country: 'esp.1' },
  { slug: 'esp.super_cup', name: 'Supercopa de España', label: '🏆 Supercopa', type: 'cup', topic: 'esp.1', bot: 'esp.1', country: 'esp.1' },
  { slug: 'ita.coppa_italia', name: 'Coppa Italia', label: '🏆 Coppa Italia', type: 'cup', topic: 'ita.1', bot: 'ita.1', country: 'ita.1' },
  { slug: 'ita.super_cup', name: 'Supercoppa Italiana', label: '🏆 Supercoppa', type: 'cup', topic: 'ita.1', bot: 'ita.1', country: 'ita.1' },
  { slug: 'ger.dfb_pokal', name: 'DFB-Pokal', label: '🏆 DFB-Pokal', type: 'cup', topic: 'ger.1', bot: 'ger.1', country: 'ger.1' },
  { slug: 'fra.coupe_de_france', name: 'Coupe de France', label: '🏆 Coupe de France', type: 'cup', topic: 'fra.1', bot: 'fra.1', country: 'fra.1' },
  { slug: 'fra.super_cup', name: 'Trophée des Champions', label: '🏆 Trophée des Champions', type: 'cup', topic: 'fra.1', bot: 'fra.1', country: 'fra.1' },

  // UEFA club competitions (new dedicated topics, shared league bots; stable owner bot per pinned table)
  { slug: 'uefa.champions', name: 'Champions League', label: null, type: 'uefa', topic: 'uefa.champions', bot: 'shared', table: true, tableBot: 'eng.1', uefaTable: true },
  { slug: 'uefa.europa', name: 'Europa League', label: '🇪🇺 Europa League', type: 'uefa', topic: 'uefa.europa', bot: 'shared', table: true, tableBot: 'esp.1', uefaTable: true },
  { slug: 'uefa.europa.conf', name: 'Conference League', label: '🇪🇺 Conference League', type: 'uefa', topic: 'uefa.europa', bot: 'shared', table: true, tableBot: 'ita.1', uefaTable: true },

  // Internationals (only competitions with 2026–27 / next-12-month fixtures found in Phase 0; shared league bots)
  { slug: 'uefa.nations', name: 'UEFA Nations League', label: '🌍 Nations League', type: 'international', topic: 'international', bot: 'shared' },
  { slug: 'uefa.euroq', name: 'Euro 2028 Qualifying', label: '🌍 Euro Qualifying', type: 'international', topic: 'international', bot: 'shared' },
  { slug: 'concacaf.nations.league', name: 'CONCACAF Nations League', label: '🌍 CONCACAF NL', type: 'international', topic: 'international', bot: 'shared' },
  { slug: 'caf.nations_qual', name: 'AFCON Qualifying', label: '🌍 AFCON Qualifying', type: 'international', topic: 'international', bot: 'shared' },
  { slug: 'afc.asian.cup', name: 'AFC Asian Cup', label: '🌍 Asian Cup', type: 'international', topic: 'international', bot: 'shared' },
  { slug: 'fifa.friendly', name: 'International Friendly', label: '🌍 Friendly', type: 'international', topic: 'international', bot: 'shared', friendly: true },
];

export const COMP = Object.fromEntries(COMPETITIONS.map((c) => [c.slug, c]));
export const LEAGUES = COMPETITIONS.filter((c) => c.type === 'league').map((c) => c.slug);
export const LEAGUE_BOTS = [...LEAGUES];
export const SENDERS = [...LEAGUE_BOTS, 'general'];
export const ALL_COMPS = COMPETITIONS.map((c) => c.slug);
export const TABLE_COMPS = COMPETITIONS.filter((c) => c.table).map((c) => c.slug);

export const compOf = (slug) => COMP[slug] || null;
export const compName = (slug) => COMP[slug]?.name || slug;
export const compLabel = (slug) => COMP[slug]?.label || null;
export const generalName = (slug) => COMP[slug]?.label || (slug === 'uefa.champions' ? '🏆 Champions League' : compName(slug));
export const compType = (slug) => COMP[slug]?.type || 'league';
export const isCup = (slug) => COMP[slug]?.type === 'cup';
export const isUefa = (slug) => COMP[slug]?.type === 'uefa';
export const isIntl = (slug) => COMP[slug]?.type === 'international';
export const isShared = (slug) => COMP[slug]?.bot === 'shared';
export const fixedBot = (slug) => (COMP[slug]?.bot && COMP[slug].bot !== 'shared' ? COMP[slug].bot : null);
export const topicGroup = (slug) => COMP[slug]?.topic || slug;
export const tableBotOf = (slug) => COMP[slug]?.tableBot || fixedBot(slug) || slug;
