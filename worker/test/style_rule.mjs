// The approved message style (22 December 2026): one main fact per line. styleProblems() reads one message and lists what breaks
// the rule. The stand-in Telegram in replay.mjs and menu.mjs passes every message through styleGuard(), so all tests check it;
// style.mjs tests the rule and every message type.

const plain = (s) => s.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim();
// What a reader sees as separate lines. A table row is one line and may hold several numbers.
export function lines(text) {
  const rich = /<(h[1-6]|p|ul|li|table)\b/.test(text);
  if (!rich) return text.split('\n').map(plain).filter(Boolean);
  return text.replace(/<table[\s\S]*?<\/table>/g, '\n').split(/<\/?(?:h[1-6]|p|ul|ol|li|details|summary|blockquote)\b[^>]*>|\n/).map(plain).filter(Boolean);
}
const FACT = /🕒|🏟️|📍|👟|🅰️|🔁|🥇|🏆|🇪🇺|⏱|🟥|🟢 KICK-OFF|🗓|🏁/gu; // signs that each start a fact of their own
const EXTRA = /\(([^()]*)\)/g;
export function styleProblems(text) {
  const bad = [];
  if (/<br\s*\/?>/i.test(text)) bad.push('<br> between facts: use <li> or <p>');
  for (const line of lines(text)) {
    const say = (what) => bad.push(`${what}: "${line.slice(0, 140)}"`);
    if (/ \| | · | — /.test(line)) say('facts joined on one line');
    if (/^Error|^• \S+: .*(×|HTTP|failed)/.test(line)) continue; // reasons of technical errors are quoted as they come
    const outside = line.replace(EXTRA, '');
    if ((outside.match(FACT) || []).length > 1) say('two facts with their own sign on one line');
    if ((outside.match(/(?<![\d–])\d{1,2}–\d{1,2}(?![\d–])/g) || []).length > 1) say('two scores on one line');
    if (/; /.test(outside)) say('facts joined with ";"');
    if (line.startsWith('• Slowest:')) continue; // the owner's report: the match only explains the number
    for (const [, x] of line.matchAll(EXTRA)) if (/🕒|🏟️|📍|⚽|👟|🅰️|🟥|\bpoints\b(?!.*\b(ahead|behind)\b)|\bvs?\b/.test(x)) say('a main fact in brackets');
  }
  return bad;
}
const found = new Map();
export function styleGuard(text) {
  if (typeof text === 'string') for (const p of styleProblems(text)) if (found.size < 20) found.set(p, text);
}
process.on('exit', () => {
  if (!found.size) return;
  for (const p of found.keys()) console.log(`FAIL message style: ${p}`);
  process.exitCode = 1;
});
