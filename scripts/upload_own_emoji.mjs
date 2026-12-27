// Creates or updates Football Live's own custom emoji pack via the General bot.
// Never prints tokens or URLs. Saves custom_emoji_id map into worker/src/own_emoji.json.
//
// Usage:
//   node scripts/upload_own_emoji.mjs                  # create pack (or sync missing icons)
//   node scripts/upload_own_emoji.mjs --replace goal   # replace one icon without breaking others
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const ASSETS = path.join(ROOT, 'assets', 'own_emoji');
const OUT_JSON = path.join(ROOT, 'worker', 'src', 'own_emoji.json');

const envText = fs.readFileSync(path.join(ROOT, '.env'), 'utf8');
const env = {};
for (const line of envText.split(/\r?\n/)) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
  if (m) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
}
const token = env.TG_TOKEN_GENERAL;
const ownerId = Number(env.TG_OWNER_CHAT_ID);

export const OWN_EMOJI_DEFS = [
  ['goal', '⚽'],
  ['assist', '👟'],
  ['pen_scored', '✅'],
  ['pen_missed', '❌'],
  ['no_goal', '🚫'],
  ['yellow', '🟨'],
  ['second_yellow', '🟨'],
  ['red', '🟥'],
  ['offside', '🚩'],
  ['var_check', '🖥'],
  ['var_decision', '🖥'],
  ['var_cancelled', '🖥'],
  ['sub', '🔄'],
  ['kickoff', '🟢'],
  ['halftime', '⏸'],
  ['fulltime', '🏁'],
  ['extra_time', '⏱'],
  ['winner', '🏆'],
  ['stadium', '🏟'],
];

async function tgJson(method, body) {
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return r.json();
}

async function tgForm(method, form) {
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', body: form });
  return r.json();
}

async function uploadStickerFile(name) {
  const filePath = path.join(ASSETS, `${name}.webm`);
  const buf = fs.readFileSync(filePath);
  const form = new FormData();
  form.append('user_id', String(ownerId));
  form.append('sticker_format', 'video');
  form.append('sticker', new Blob([buf], { type: 'video/webm' }), `${name}.webm`);
  const res = await tgForm('uploadStickerFile', form);
  if (!res.ok) throw new Error(`uploadStickerFile(${name}): ${res.error_code} ${res.description}`);
  return res.result.file_id;
}

const me = await tgJson('getMe', {});
if (!me.ok) throw new Error(`getMe failed: ${me.error_code}`);
const packName = `football_live_icons_by_${me.result.username}`;
const packTitle = 'Football Live Match Icons';

const existing = fs.existsSync(OUT_JSON) ? JSON.parse(fs.readFileSync(OUT_JSON, 'utf8')) : { pack: packName, icons: {} };
existing.pack = packName;

const replaceIdx = process.argv.indexOf('--replace');
const replaceKey = replaceIdx >= 0 ? process.argv[replaceIdx + 1] : null;

const setInfo = await tgJson('getStickerSet', { name: packName });

if (replaceKey) {
  const def = OWN_EMOJI_DEFS.find(([k]) => k === replaceKey);
  if (!def) throw new Error(`Unknown icon key: ${replaceKey}`);
  const [name, emoji] = def;
  const oldId = existing.icons[name]?.id;
  const fileId = await uploadStickerFile(name);
  const oldSticker = setInfo.ok ? setInfo.result.stickers.find((s) => s.custom_emoji_id === oldId) : null;
  if (oldSticker) {
    const rep = await tgJson('replaceStickerInSet', {
      user_id: ownerId,
      name: packName,
      old_sticker: oldSticker.file_id,
      sticker: { sticker: fileId, format: 'video', emoji_list: [emoji] },
    });
    if (!rep.ok) throw new Error(`replaceStickerInSet(${name}): ${rep.error_code} ${rep.description}`);
  } else {
    const add = await tgJson('addStickerToSet', {
      user_id: ownerId,
      name: packName,
      sticker: { sticker: fileId, format: 'video', emoji_list: [emoji] },
    });
    if (!add.ok) throw new Error(`addStickerToSet(${name}): ${add.error_code} ${add.description}`);
  }
  const updated = await tgJson('getStickerSet', { name: packName });
  const newest = updated.result.stickers.at(-1);
  if (oldSticker) {
    const idx = setInfo.result.stickers.findIndex((s) => s.custom_emoji_id === oldId);
    existing.icons[name] = { emoji, id: updated.result.stickers[idx].custom_emoji_id };
  } else {
    existing.icons[name] = { emoji, id: newest.custom_emoji_id };
  }
  fs.writeFileSync(OUT_JSON, JSON.stringify(existing, null, 2) + '\n');
  console.log(`Replaced ${name}: ${existing.icons[name].id}`);
  process.exit(0);
}

if (!setInfo.ok) {
  console.log(`Creating new custom emoji pack: ${packName}`);
  const [firstName, firstEmoji] = OWN_EMOJI_DEFS[0];
  const firstFile = await uploadStickerFile(firstName);
  const created = await tgJson('createNewStickerSet', {
    user_id: ownerId,
    name: packName,
    title: packTitle,
    stickers: [{ sticker: firstFile, format: 'video', emoji_list: [firstEmoji] }],
    sticker_type: 'custom_emoji',
  });
  if (!created.ok) throw new Error(`createNewStickerSet: ${created.error_code} ${created.description}`);
  console.log(`Created ${packName}!`);
  const afterFirst = await tgJson('getStickerSet', { name: packName });
  existing.icons[firstName] = { emoji: firstEmoji, id: afterFirst.result.stickers[0].custom_emoji_id };
}

const current = await tgJson('getStickerSet', { name: packName });
const knownIds = new Set(Object.values(existing.icons).map((x) => x.id));
for (const [name, emoji] of OWN_EMOJI_DEFS) {
  if (existing.icons[name]?.id && current.result.stickers.some((s) => s.custom_emoji_id === existing.icons[name].id)) {
    continue;
  }
  const fileId = await uploadStickerFile(name);
  const add = await tgJson('addStickerToSet', {
    user_id: ownerId,
    name: packName,
    sticker: { sticker: fileId, format: 'video', emoji_list: [emoji] },
  });
  if (!add.ok) throw new Error(`addStickerToSet(${name}): ${add.error_code} ${add.description}`);
  const refreshed = await tgJson('getStickerSet', { name: packName });
  const added = refreshed.result.stickers.find((s) => !knownIds.has(s.custom_emoji_id));
  if (added) {
    existing.icons[name] = { emoji, id: added.custom_emoji_id };
    knownIds.add(added.custom_emoji_id);
    console.log(`Added ${name.padEnd(14)} -> ${added.custom_emoji_id}`);
  }
}

fs.writeFileSync(OUT_JSON, JSON.stringify(existing, null, 2) + '\n');
console.log(`Saved ${Object.keys(existing.icons).length}/${OWN_EMOJI_DEFS.length} icons to worker/src/own_emoji.json`);
