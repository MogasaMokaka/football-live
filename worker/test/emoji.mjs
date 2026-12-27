// Tests for custom animated emoji wrapping, limits, switch default off, and safe fallback.
// Usage: node test/emoji.mjs
import assert from 'node:assert/strict';
import { animateEmoji, call, CUSTOM_EMOJI, isAnimatedEmojiOn, MAX_CUSTOM_EMOJI } from '../src/telegram.js';

let passed = 0;
const test = async (name, fn) => {
  await fn();
  passed++;
  console.log('ok  ', name);
};

await test('switch defaults to off and only turns on for exact "true"', async () => {
  assert.equal(isAnimatedEmojiOn({}), false);
  assert.equal(isAnimatedEmojiOn({ ANIMATED_EMOJI: 'false' }), false);
  assert.equal(isAnimatedEmojiOn({ ANIMATED_EMOJI: '1' }), false);
  assert.equal(isAnimatedEmojiOn({ ANIMATED_EMOJI: 'true' }), true);
});

await test('wraps only the allowed emojis and keeps fallback text inside <tg-emoji>', async () => {
  const input = '<b>⚽ GOAL! Arsenal</b>\nArsenal <b>1</b>–0 Chelsea\n45\' Saka\n🟡 ⏱ 🔥';
  const out = animateEmoji(input);
  assert.ok(out.includes(`<tg-emoji emoji-id="${CUSTOM_EMOJI['⚽']}">⚽</tg-emoji>`));
  // Non-listed emojis stay untouched
  assert.ok(out.includes('🟡'));
  assert.ok(out.includes('⏱'));
  assert.ok(out.includes('🔥'));
  assert.ok(!out.includes('<tg-emoji emoji-id="5420315771991497307">'));
  // Line breaks and tags preserved
  assert.equal(out.split('\n').length, input.split('\n').length);
});

await test('respects max 5 animated emojis per message', async () => {
  const input = Array(8).fill('⚽ Goal').join('\n');
  const out = animateEmoji(input, MAX_CUSTOM_EMOJI);
  const count = (out.match(/<tg-emoji /g) || []).length;
  assert.equal(count, 5);
  assert.equal((out.match(/⚽/g) || []).length, 8);
});

await test('handles optional variation selector FE0F without leaving stray FE0F', async () => {
  const out = animateEmoji('⚽\uFE0F Goal');
  assert.equal(out, `<tg-emoji emoji-id="${CUSTOM_EMOJI['⚽']}">⚽</tg-emoji> Goal`);
});

await test('never modifies tables, existing <tg-emoji>, or HTML tag attributes', async () => {
  const html = '<h3>🏁 Full-time</h3><table bordered><tr><td>⚽</td></tr></table><p>🏆 Winner <tg-emoji emoji-id="123">✅</tg-emoji></p>';
  const out = animateEmoji(html);
  assert.ok(out.startsWith(`<h3><tg-emoji emoji-id="${CUSTOM_EMOJI['🏁']}">🏁</tg-emoji> Full-time</h3>`));
  assert.ok(out.includes('<table bordered><tr><td>⚽</td></tr></table>'));
  assert.ok(out.includes(`<tg-emoji emoji-id="${CUSTOM_EMOJI['🏆']}">🏆</tg-emoji> Winner`));
  assert.ok(out.includes('<tg-emoji emoji-id="123">✅</tg-emoji>'));
  // Idempotent
  assert.equal(animateEmoji(out), out);
});

await test('respects length limit so ordinary messages never exceed 4096 chars', async () => {
  const pad = 'a'.repeat(4070);
  const input = `⚽ ${pad}`;
  const out = animateEmoji(input, MAX_CUSTOM_EMOJI, 4096);
  assert.equal(out, input);
});

await test('call() leaves messages untouched when switch is off', async () => {
  const seen = [];
  globalThis.fetch = async (u, i) => {
    seen.push({ url: u, body: JSON.parse(i.body) });
    return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }));
  };
  const env = { DRY_RUN: 'false', TG_GROUP_ID: 'G', TG_OWNER_CHAT_ID: 'O', TG_TOKEN_GENERAL: 'T' };
  const r = await call(env, 'general', 'sendMessage', { chat_id: 'G', text: '<b>⚽ GOAL!</b>', parse_mode: 'HTML' });
  assert.equal(r.ok, true);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].body.text, '<b>⚽ GOAL!</b>');
});

await test('call() animates sendMessage, editMessageText, and sendRichMessage, never buttons or polls', async () => {
  const seen = [];
  globalThis.fetch = async (u, i) => {
    seen.push({ method: u.split('/').pop(), body: JSON.parse(i.body) });
    return new Response(JSON.stringify({ ok: true, result: { message_id: 2 } }));
  };
  const env = { DRY_RUN: 'false', ANIMATED_EMOJI: 'true', TG_GROUP_ID: 'G', TG_OWNER_CHAT_ID: 'O', TG_TOKEN_GENERAL: 'T' };

  await call(env, 'general', 'sendMessage', {
    chat_id: 'G',
    text: '<b>⚽ GOAL!</b>',
    parse_mode: 'HTML',
    reply_markup: { inline_keyboard: [[{ text: '⚽ Live', callback_data: 'lv:all' }]] },
  });
  await call(env, 'general', 'editMessageText', {
    chat_id: 'G',
    message_id: 2,
    text: '<s><b>⚽ GOAL!</b></s>\n❌ Ruled out by VAR',
    parse_mode: 'HTML',
  });
  await call(env, 'general', 'sendRichMessage', {
    chat_id: 'G',
    rich_message: { html: '<h3>🏁 Full-time</h3><table bordered><tr><td>🏆</td></tr></table>' },
  });
  await call(env, 'general', 'sendPoll', {
    chat_id: 'G',
    question: '🏆 Who wins?',
    options: [{ text: '⚽ Team A' }, { text: 'Team B' }],
  });

  assert.ok(seen[0].body.text.includes('<tg-emoji'));
  assert.equal(seen[0].body.reply_markup.inline_keyboard[0][0].text, '⚽ Live');
  assert.ok(seen[1].body.text.includes(`<tg-emoji emoji-id="${CUSTOM_EMOJI['❌']}">❌</tg-emoji>`));
  assert.ok(seen[2].body.rich_message.html.includes(`<tg-emoji emoji-id="${CUSTOM_EMOJI['🏁']}">🏁</tg-emoji>`));
  assert.ok(seen[2].body.rich_message.html.includes('<table bordered><tr><td>🏆</td></tr></table>'));
  assert.equal(seen[3].body.question, '🏆 Who wins?');
  assert.equal(seen[3].body.options[0].text, '⚽ Team A');
});

await test('call() falls back once with normal emojis if Telegram refuses custom emoji (400)', async () => {
  const seen = [];
  globalThis.fetch = async (u, i) => {
    seen.push(JSON.parse(i.body));
    if (seen.length === 1) {
      return new Response(JSON.stringify({ ok: false, error_code: 400, description: 'Bad Request: DOCUMENT_INVALID custom_emoji' }));
    }
    return new Response(JSON.stringify({ ok: true, result: { message_id: 99 } }));
  };
  const env = { DRY_RUN: 'false', ANIMATED_EMOJI: 'true', TG_GROUP_ID: 'G', TG_OWNER_CHAT_ID: 'O', TG_TOKEN_GENERAL: 'T' };
  const r = await call(env, 'general', 'sendMessage', { chat_id: 'G', text: '<b>⚽ GOAL!</b>', parse_mode: 'HTML' });
  assert.equal(r.ok, true);
  assert.equal(r.id, 99);
  assert.equal(seen.length, 2);
  assert.ok(seen[0].text.includes('<tg-emoji'));
  assert.equal(seen[1].text, '<b>⚽ GOAL!</b>');
});

await test('call() does NOT retry inside call() on 5xx/timeout/429 (never double-send)', async () => {
  let count = 0;
  globalThis.fetch = async () => {
    count++;
    return new Response(JSON.stringify({ ok: false, error_code: 502, description: 'Bad Gateway' }), { status: 502 });
  };
  const env = { DRY_RUN: 'false', ANIMATED_EMOJI: 'true', TG_GROUP_ID: 'G', TG_OWNER_CHAT_ID: 'O', TG_TOKEN_GENERAL: 'T' };
  const r = await call(env, 'general', 'sendMessage', { chat_id: 'G', text: '<b>⚽ GOAL!</b>', parse_mode: 'HTML' });
  assert.equal(r.ok, false);
  assert.equal(r.unknown, true);
  assert.equal(count, 1);

  count = 0;
  globalThis.fetch = async () => {
    count++;
    return new Response(JSON.stringify({ ok: false, error_code: 429, description: 'Too Many Requests', parameters: { retry_after: 2 } }), { status: 429 });
  };
  const r2 = await call(env, 'general', 'sendMessage', { chat_id: 'G', text: '<b>⚽ GOAL!</b>', parse_mode: 'HTML' });
  assert.equal(r2.ok, false);
  assert.equal(r2.retry, true);
  assert.equal(count, 1);
});

console.log(`${passed} animated emoji tests passed`);
