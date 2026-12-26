import { useEffect, useState } from 'react';
import { loadTeamSyncSettings, storeFor } from '../packages/storage/src/sync/teamSync';
import type { SpaceDevice } from '../packages/storage/src/sync/signedFileStore';

/**
 * In a folder or on your own server, a change is known by its device's key.
 * Shows the name that device gave itself, with the start of the key, because
 * only the key is proof (Devices writing here compares them).
 */
export function nameFor(updatedBy: string | undefined, devices: Pick<SpaceDevice, 'fp' | 'actor'>[]): string | undefined {
  if (!updatedBy?.startsWith('key:')) return updatedBy;
  const fp = updatedBy.slice(4);
  return `${devices.find((d) => d.fp === fp)?.actor || 'A colleague'} (key ${fp.slice(0, 4)} ${fp.slice(4, 8)})`;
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
