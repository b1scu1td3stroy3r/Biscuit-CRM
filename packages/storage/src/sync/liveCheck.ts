// packages/storage/src/sync/liveCheck.ts
//
// Runs the storage contract against the real Google Drive or SharePoint with
// the signed-in person's own account, in a throwaway space that is removed
// afterwards. It proves the permission, the never-overwrite rule, author
// metadata and round-tripping, and gives rough timings. What one account
// can't prove (sharing enforced between two people, forged files, removed
// access) is listed in NEEDS_SECOND_PERSON.

import type { Result } from '../contract/types';
import type { ChangeBatch, ChangeLogStore, SpaceInfo } from './types';

export type LiveCheckStore = ChangeLogStore & {
  createSpace(name: string): Promise<Result<SpaceInfo>>;
  removeSpace(spaceId: string): Promise<Result<void>>;
  /** Google and Microsoft: whether it's asking only for what's new (whatsNew.ts). */
  shortcut?(spaceId: string): boolean;
};

export interface CheckStep {
  name: string;
  ok: boolean;
  detail: string;
  ms: number;
}

export interface LiveCheckReport {
  ok: boolean;
  steps: CheckStep[];
  /** Left behind if clean-up failed, so the person can remove it by hand. */
  leftover?: string;
}

export const NEEDS_SECOND_PERSON = [
  'Sharing is enforced: a colleague without access to a space never receives its records.',
  'View-only colleagues can read but their writes are refused.',
  "Edits arrive on a colleague's device and merge, including two people editing the same record at once.",
  'A colleague who can write to the folder cannot pass off a file as yours.',
  'Removing someone from the folder stops their syncing.',
];

const DEVICE = 'livecheck';

function batch(seq: number, n = 1): ChangeBatch {
  return {
    format: 'biscuit-changes', formatVersion: 1, deviceId: DEVICE, seq, createdAt: new Date().toISOString(),
    changes: Array.from({ length: n }, (_, i) => ({
      mutationId: `live-${seq}-${i}`, entityType: 'liveCheck', id: `live-${seq}-${i}`, op: 'put' as const, baseVersion: null,
      version: `${Date.now().toString(36)}-${seq}-${i}`, data: { note: 'Biscuit live check: safe to delete', seq, i },
    })),
  };
}

export async function runLiveCheck(store: LiveCheckStore, opts: { batches?: number; waitMs?: number; now?: () => number; onStep?: (s: CheckStep) => void } = {}): Promise<LiveCheckReport> {
  const now = opts.now ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
  const steps: CheckStep[] = [];
  const step = async (name: string, fn: () => Promise<string>): Promise<boolean> => {
    const t = now();
    let s: CheckStep;
    try { s = { name, ok: true, detail: await fn(), ms: Math.round(now() - t) }; }
    catch (e: any) { s = { name, ok: false, detail: e?.message || String(e), ms: Math.round(now() - t) }; }
    steps.push(s);
    opts.onStep?.(s);
    return s.ok;
  };
  const must = <T,>(r: Result<T>): T => { if (!r.ok) throw new Error(r.error.message); return r.value; };

  // No colons: Windows file shares don't allow them in folder names.
  const name = `Biscuit live check ${new Date().toISOString().slice(0, 16).replace('T', ' ').replace(':', '')}`;
  let space: SpaceInfo | null = null;
  let author = '';
  const count = Math.max(1, opts.batches ?? 10);

  const go = await step('Biscuit CRM has permission to use your storage', async () => {
    const spaces = must(await store.listSpaces());
    return `Can list spaces (${spaces.length} found).`;
  })
  && await step('Create a throwaway space', async () => {
    space = must(await store.createSpace(name));
    return `Created "${space.name}".`;
  })
  && await step('Write a change file', async () => {
    const ref = must(await store.appendBatch(space!.id, batch(1)));
    author = ref.author;
    if (!author || author === 'unknown') throw new Error('The provider did not record who wrote the file, so changes could not be attributed.');
    return `Written; the provider records the author as ${author}.`;
  })
  && await step('Refuse to overwrite an existing file', async () => {
    const again = await store.appendBatch(space!.id, batch(1));
    if (again.ok) throw new Error('A second file with the same number was accepted. Changes could be overwritten.');
    if (again.error.kind !== 'conflict') throw new Error(`Refused, but for the wrong reason: ${again.error.message}`);
    return 'Refused, as it should be.';
  })
  && await step('List and read back', async () => {
    const refs = must(await store.listBatches(space!.id));
    const mine = refs.find(r => r.deviceId === DEVICE && r.seq === 1);
    if (!mine) throw new Error('The file just written is not listed yet.');
    if (mine.author !== author) throw new Error(`Listed with a different author (${mine.author}).`);
    const body: any = must(await store.readBatch(space!.id, mine));
    if (body?.format !== 'biscuit-changes' || body?.changes?.[0]?.data?.seq !== 1) throw new Error('What came back is not what was written.');
    return 'Listed with the same author and read back unchanged.';
  })
  && await step(`Speed: write ${count} more files, then list`, async () => {
    const t0 = now();
    for (let i = 2; i <= count + 1; i++) must(await store.appendBatch(space!.id, batch(i, 5)));
    const writeMs = now() - t0;
    const t1 = now();
    const refs = must(await store.listBatches(space!.id, { whole: true }));
    const listMs = now() - t1;
    if (refs.length < count + 1) throw new Error(`Only ${refs.length} of ${count + 1} files listed.`);
    return `About ${Math.round(writeMs / count)} ms per write; listing ${refs.length} files took ${Math.round(listMs)} ms.`;
  });

  // Says which it is, and never fails: either way, nothing's missed.
  if (go && store.shortcut) await step('Ask only for what’s new', async () => {
    // The storage can be a few seconds behind.
    for (let i = 0; i < 6 && !store.shortcut!(space!.id); i++) {
      if (i) await new Promise((r) => setTimeout(r, opts.waitMs ?? 5000));
      must(await store.listBatches(space!.id, { whole: true }));
    }
    if (!store.shortcut!(space!.id)) return 'Not here, so Biscuit CRM will read the whole list each time. That’s slower with a lot of people, but nothing is missed.';
    must(await store.appendBatch(space!.id, batch(count + 2)));
    const t = now();
    const got = must(await store.listBatches(space!.id)).length;
    return `Works: ${Math.round(now() - t)} ms, and it ${got === count + 2 ? 'had the file just written' : 'was a moment behind with the file just written'}.`;
  });

  let leftover: string | undefined;
  if (space) {
    const s: SpaceInfo = space;
    const cleaned = await step('Clean up', async () => {
      must(await store.removeSpace(s.id));
      return `Moved "${s.name}" to the bin.`;
    });
    if (!cleaned) leftover = s.name;
  }
  return { ok: go && !leftover, steps, leftover };
}
