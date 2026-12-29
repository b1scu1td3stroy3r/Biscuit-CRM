import { useEffect, useState } from 'react';
import { db } from '../packages/storage/src/db';
import { loadTeamSyncSettings, storeFor } from '../packages/storage/src/sync/teamSync';
import type { SpaceDevice } from '../packages/storage/src/sync/signedFileStore';

/**
 * Who made a change. On Google and Microsoft that's an email address, which is
 * the storage's own record. In a folder or on your own server it's the device's
 * key. A name is easier to read but anyone can type one, so it's always shown
 * with the email or the start of the key.
 */
export function nameFor(updatedBy: string | undefined, devices: Pick<SpaceDevice, 'fp' | 'actor'>[], people: { name: string; email?: string }[] = []): string | undefined {
  if (!updatedBy?.startsWith('key:')) {
    const who = updatedBy?.includes('@') ? people.filter((p) => p.email?.trim().toLowerCase() === updatedBy.toLowerCase()) : [];
    return who.length === 1 && who[0].name.trim() ? `${who[0].name.trim()} (${updatedBy})` : updatedBy;
  }
  const fp = updatedBy.slice(4);
  return `${devices.find((d) => d.fp === fp)?.actor || 'A colleague'} (key ${fp.slice(0, 4)} ${fp.slice(4, 8)})`;
}

/** For the middle of a sentence. */
export const inSentence = (who: string) => who.replace(/^A colleague \(/, 'a colleague (');

/** The team list, for putting names to emails. */
export function usePeople(): { name: string; email?: string }[] {
  const [list, setList] = useState<{ name: string; email?: string }[]>([]);
  useEffect(() => { db.employees.toArray().then(setList).catch(() => {}); }, []);
  return list;
}

export function useDevices(): SpaceDevice[] {
  const [list, setList] = useState<SpaceDevice[]>([]);
  useEffect(() => {
    const s = loadTeamSyncSettings();
    if (s?.provider !== 'folder' && s?.provider !== 'webdav') return;
    try {
      (storeFor(s) as any).devices?.(s.spaceId).then((r: any) => { if (r.ok) setList(r.value); }).catch(() => {});
    } catch { /* the server password is needed first */ }
  }, []);
  return list;
}
