// packages/storage/src/chatServices.ts
// What Messages does in the background, on every screen, while someone's signed in.
// Photos on boards go the same way, so they're sent from here too.

import { db } from './db';
import { cleanShared, collectBots, passCommands, startLink } from './chatBots';
import { startCallHub } from './callHub';
import { sendPics } from './boardPicStore';
import { sendFiles } from './chatFiles';
import { runChatRules } from './chatRules';
import { clearOld } from './chatKeep';
import { loadChat } from './messageStore';
import { automationDevice } from './automationRunner';
import { syncSoon } from './sync/teamSync';
import { isSample, workspaceIsCurrent } from './workspace';

let busy = false;
export async function chatRound(): Promise<void> {
  if (busy || isSample() || !workspaceIsCurrent()) return;
  busy = true;
  try {
    await sendFiles().catch(() => 0);
    await sendPics().catch(() => 0);
    await collectBots().catch(() => 0);
    const looksAfter = (await db.chatShared.toArray()).map(cleanShared).some((b) => b?.kind === 'bot' && b.command && !b.off && b.host === automationDevice());
    if (looksAfter) { const chat = await loadChat(); if (chat) await passCommands(chat.messages, (id) => chat.rooms.find((r) => r.id === id)?.name ?? '').catch(() => 0); }
    if (await runChatRules().catch(() => 0)) syncSoon(200);
    if (await clearOld().catch(() => 0)) syncSoon();
  } finally { busy = false; }
}
export function startChatServices(everyMs = 20_000): () => void {
  const link = startLink(), calls = startCallHub(), first = setTimeout(() => void chatRound(), 6_000), timer = setInterval(() => void chatRound(), everyMs);
  return () => { link(); calls(); clearTimeout(first); clearInterval(timer); };
}
