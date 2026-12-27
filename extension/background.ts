// Runs the typing part only on websites someone has said yes to, and hands it
// the quick actions when they type a shortcut there.

import { chromeApi as chrome, read } from './shared';

async function follow() {
  const { origins = [] } = await chrome.permissions.getAll();
  const matches = origins.filter((o: string) => o !== 'https://*/*');
  await chrome.scripting.unregisterContentScripts({ ids: ['type'] }).catch(() => {});
  if (matches.length) await chrome.scripting.registerContentScripts([{ id: 'type', js: ['content.js'], matches, allFrames: true, runAt: 'document_idle' }]);
}
let turn: Promise<void> = Promise.resolve();
const again = () => { turn = turn.then(follow).catch(() => {}); };
chrome.runtime.onInstalled.addListener(again);
chrome.runtime.onStartup.addListener(again);
chrome.permissions.onAdded.addListener(async (p: { origins?: string[] }) => {
  again();
  await turn;
  // The page that's open now works without a reload.
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (tab?.id && p.origins?.length) chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] }).catch(() => {});
});
chrome.permissions.onRemoved.addListener(again);
chrome.runtime.onMessage.addListener((m: { type?: string }, from: { id?: string }, reply: (x: unknown) => void) => {
  if (from.id !== chrome.runtime.id || m?.type !== 'read') return;
  read().then(reply, () => reply(null));
  return true;
});
