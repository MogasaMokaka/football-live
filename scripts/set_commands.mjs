// Sets only the General bot's command menus (members: all private chats; owner: plus owner commands).
// Does not touch the webhook. Usage: node scripts/set_commands.mjs [--live]   (without --live it only prints them)
import { createRequire } from 'node:module';
import { MEMBER_COMMANDS } from '../worker/src/commands.js';

export { MEMBER_COMMANDS };
export const OWNER_COMMANDS = [
  { command: 'status', description: 'What the bot is doing' },
  { command: 'pause', description: 'Stop all group messages now' },
  { command: 'resume', description: 'Start again' },
];

if (process.argv[1]?.endsWith('set_commands.mjs')) {
  const { env, tg } = createRequire(import.meta.url)('./lib/tg.js');
  if (!process.argv.includes('--live')) {
    console.log('members:', MEMBER_COMMANDS.map((c) => `/${c.command}`).join(' '));
    console.log('owner:  ', [...MEMBER_COMMANDS, ...OWNER_COMMANDS].map((c) => `/${c.command}`).join(' '));
  } else {
    const a = await tg('GENERAL', 'setMyCommands', { scope: { type: 'all_private_chats' }, commands: MEMBER_COMMANDS });
    console.log('member command menu:', a.ok || a.description);
    const b = await tg('GENERAL', 'setMyCommands', { scope: { type: 'chat', chat_id: env.TG_OWNER_CHAT_ID }, commands: [...MEMBER_COMMANDS, ...OWNER_COMMANDS] });
    console.log('owner command menu:', b.ok || b.description);
    const g = await tg('GENERAL', 'getMyCommands', { scope: { type: 'all_private_chats' } });
    console.log('now set for members:', g.ok ? g.result.map((c) => `/${c.command}`).join(' ') : g.description);
  }
}
