// Decides which private alerts are due. Pure logic: w is the clock's memory, seen holds this minute's runs by league.
// Returns [league, text] pairs. alert() in store.js sends the same text at most once per 30 minutes. A third value (nodata,
// recovery) means: due exactly once, send it now. x.ok is the last good scoreboard, x.told the start of a gap the owner knows about.
import { compName } from './competitions.js';
import { hhmm } from './format.js';
const NO_DATA = 180, STUCK = 600, FIXTURES = 3600, SPIKE = 5;
export function watch(w, seen, now, errors) {
  const out = [];
  for (const l of new Set([...Object.keys(w), ...Object.keys(seen)])) {
    const v = seen[l], x = (w[l] ??= { live: 0, ok: now });
    if (v) {
      // A run that failed early knows nothing about live matches, so the last known number is kept.
      const was = x.live;
      if (v.state !== 'error' || v.live || v.due) x.live = (v.live || 0) + (v.due || 0);
      if (v.board || !x.live) x.ok = now; else if (!was) x.ok = Math.max(x.ok, now - 60); // a league that slept: count from its first match
      if (x.told && (v.board || v.state === 'fixtures')) {
        out.push([l, `✅ ${compName(l)}: ESPN gives good data again.\nThere was none from ${hhmm(x.told)} to ${hhmm(now)}.\nGoals from that time are posted with ⏪.`, 'recovery']);
        delete x.told;
      }
      if (v.fail) x.fail ??= now; else if (v.state !== 'error') delete x.fail;
      if (v.noDetails) x.details ??= now; else if (v.state === 'active') delete x.details;
      if (v.rest !== undefined) x.rest = v.rest;
    }
    if (x.live) {
      if (!x.told && now - x.ok >= NO_DATA) {
        x.told = x.ok;
        out.push([l, `⚠️ ${compName(l)}: no good data from ESPN since ${hhmm(x.ok)} while matches are live.\nI keep trying and tell you when it works again.`, 'nodata']);
      }
      if (x.details && now - x.details >= STUCK) out.push([l, 'ESPN match details have been failing for over 10 minutes.\nScores still work, but assists and key moments may be missing.']);
    } else if (v && x.fail && !x.rest && now - x.fail >= FIXTURES) out.push([l, 'The fixture list could not be loaded for over an hour.\nMatches may be missed.']);
  }
  // Minutes with a failure, not failures: the bot runs more often while matches are live.
  if (new Set(errors.filter((t) => now - t < 600).map((t) => Math.floor(t / 60))).size >= SPIKE) out.push(['general', 'Error spike: failed runs in 5 or more of the last 10 minutes.\nSee /status for the errors.']);
  return out;
}
