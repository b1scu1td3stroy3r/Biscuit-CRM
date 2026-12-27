'use client';

// Everyone's messages as this person can see them, kept up to date. One copy is
// shared by every screen that shows some, so they're only opened once.

import { useEffect, useState, useSyncExternalStore } from 'react';
import { liveQuery } from 'dexie';
import { Chat, loadRecords, openChat, readRaw, Rows, startSeen } from '../packages/storage/src/messageStore';
import type { LinkKind } from '../packages/storage/src/messages';

let chat: Chat | null = null, turn = 0;
let sub: { unsubscribe: () => void } | null = null;
const listeners = new Set<() => void>();

function listen(l: () => void) {
  listeners.add(l);
  if (!sub) {
    startSeen().catch(() => {});
    sub = liveQuery(readRaw).subscribe({
      next: async (raw) => {
        const mine = ++turn;
        const next = await openChat(raw).catch((e) => { console.warn('Messages couldn’t be opened:', e); return null; });
        if (mine !== turn) return; // something newer has arrived
        chat = next;
        listeners.forEach((x) => x());
      },
      error: (e) => console.warn('Messages couldn’t be read:', e),
    });
  }
  return () => {
    listeners.delete(l);
    if (!listeners.size) { sub?.unsubscribe(); sub = null; turn++; chat = null; }
  };
}
export const useChat = (): Chat | null => useSyncExternalStore(listen, () => chat, () => null);

/** The records messages can link to, for the kinds this person's screens show. */
export function useRecordRows(kinds: LinkKind[]): Rows {
  const [rows, setRows] = useState<Rows>({});
  const key = kinds.join();
  useEffect(() => {
    const s = liveQuery(() => loadRecords(key ? (key.split(',') as LinkKind[]) : [])).subscribe({ next: setRows, error: () => {} });
    return () => s.unsubscribe();
  }, [key]);
  return rows;
}
