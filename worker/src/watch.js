// Decides which private alerts are due. Pure logic: w is the clock's memory, seen holds this minute's runs by league.
// Returns [league, text] pairs. alert() in store.js sends the same text at most once per 30 minutes.
const FAIL = 300, STUCK = 600, FIXTURES = 3600, SPIKE = 5;
export function watch(w, seen, now, errors) {
  const out = [];
  for (const l of new Set([...Object.keys(w), ...Object.keys(seen)])) {
    const v = seen[l], x = (w[l] ??= { live: 0, ok: now });
    if (v) {
      // A run that failed early knows nothing about live matches, so the last known number is kept.
      if (v.state !== 'error' || v.live) x.live = v.live || 0;
      if (v.board || !x.live) x.ok = now;
      if (v.fail) x.fail ??= now; else if (v.state !== 'error') delete x.fail;
      if (v.noDetails) x.details ??= now; else if (v.state === 'active') delete x.details;
      if (v.rest !== undefined) x.rest = v.rest;
    }
    if (x.live) {
      if (x.fail && now - x.fail >= FAIL) out.push([l, 'ESPN has been failing for over 5 minutes while matches are live. I keep trying every minute.']);
      if (now - x.ok >= STUCK) out.push([l, 'No successful ESPN fetch for over 10 minutes while matches are live. This league is stuck.']);
      if (x.details && now - x.details >= STUCK) out.push([l, 'ESPN match details have been failing for over 10 minutes. Scores still work, but assists and key moments may be missing.']);
    } else if (v && x.fail && !x.rest && now - x.fail >= FIXTURES) out.push([l, 'The fixture list could not be loaded for over an hour. Matches may be missed.']);
  }
  // Minutes with a failure, not failures: the bot runs more often while matches are live.
  if (new Set(errors.filter((t) => now - t < 600).map((t) => Math.floor(t / 60))).size >= SPIKE) out.push(['general', 'Error spike: failed runs in 5 or more of the last 10 minutes. See /status for the errors.']);
  return out;
}
