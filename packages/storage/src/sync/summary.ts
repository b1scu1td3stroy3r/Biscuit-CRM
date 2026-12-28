// packages/storage/src/sync/summary.ts
//
// Someone joining a team that's been busy for a year would have to read every
// change file ever written. Each device now and then sums up its own files, so
// a newcomer reads one summary for each colleague, then only what came after.
//
// A device only ever sums up what it wrote itself, and the storage says whose
// file it is. If one device summed up everyone's, a newcomer would have only its
// word for who said what, and bank details and private channels rely on that.
//
// A summary leaves out what a device's own later change replaced. It keeps note
// of colleagues' versions those changes were built on, so a newcomer ends up with
// the same records and the same clashes as someone who read every file.

import type { BatchRef, RecordChange, Summary, SummaryRef } from './types';

/** Files a device writes before it's worth summing them up, or a quarter as many again as last time if that's more. */
export const SUMMARISE_AFTER = 100;
/** Files read for one summary, so catching up on a long history doesn't hold everything else up. */
export const FILES_A_TIME = 500;
const CHANGES_A_PART = 1_000;
/** Google Drive refuses more than 5 MB in one go. */
const BYTES_A_PART = 3_000_000;
export const MOST_PARTS = 1_000;

export const summaryDue = (written: number, summarised: number): boolean => written - summarised >= Math.max(SUMMARISE_AFTER, Math.floor(summarised / 4));

/** A device's changes, oldest first, without the ones its own later changes replaced. */
export function sumUp(deviceId: string, changes: Iterable<RecordChange>): RecordChange[] {
  const mine = `-${deviceId}`;
  const kept = new Map<string, RecordChange[]>();
  const done = new Set<string>();
  for (const c of changes) {
    if (done.has(c.mutationId)) continue;
    done.add(c.mutationId);
    // A note about what's been replaced, from a file that was put back. It replaces itself too, so it's kept whole.
    if (c.resolves?.includes(c.version)) { kept.set(c.id, [...(kept.get(c.id) ?? []), c]); continue; }
    const builtOn = new Set([c.baseVersion, ...(c.resolves ?? [])].filter((v): v is string => !!v));
    const before = kept.get(c.id) ?? [];
    const replaced = before.filter((b) => builtOn.has(b.version));
    const colleagues = new Set([...builtOn].filter((v) => !v.endsWith(mine)));
    for (const r of replaced) for (const v of [r.baseVersion, ...(r.resolves ?? [])]) if (v && !v.endsWith(mine)) colleagues.add(v);
    if (c.baseVersion) colleagues.delete(c.baseVersion);
    const { resolves: _, ...rest } = c;
    kept.set(c.id, [...before.filter((b) => !builtOn.has(b.version)), colleagues.size ? { ...rest, resolves: [...colleagues].sort() } : rest]);
  }
  return [...kept.values()].flat().sort((a, b) => a.version.localeCompare(b.version));
}

export function inParts(deviceId: string, upTo: number, changes: RecordChange[]): Summary[] {
  const parts: RecordChange[][] = [[]];
  const size = new TextEncoder();
  let bytes = 0;
  for (const c of changes) {
    const n = size.encode(JSON.stringify(c)).length + 1;
    if (parts.at(-1)!.length && (parts.at(-1)!.length >= CHANGES_A_PART || bytes + n > BYTES_A_PART)) { parts.push([]); bytes = 0; }
    parts.at(-1)!.push(c);
    bytes += n;
  }
  return parts.map((p, i) => ({ format: 'biscuit-summary', formatVersion: 1, deviceId, upTo, part: i + 1, parts: parts.length, changes: p }));
}

/**
 * The newest summary of a device's files that can be trusted: every part is
 * there, and each file it stands for was listed too, from the same account and
 * no other. Null means read the files instead, which is always safe.
 */
export function usable(deviceId: string, summaries: SummaryRef[], files: BatchRef[], knownAuthor?: string): SummaryRef[] | null {
  const authors = new Map<number, Set<string>>();
  for (const f of files) if (f.deviceId === deviceId) authors.set(f.seq, (authors.get(f.seq) ?? new Set()).add(f.author));
  const sets = new Map<string, SummaryRef[]>();
  for (const s of summaries) {
    if (s.deviceId !== deviceId || s.parts > MOST_PARTS || (knownAuthor && s.author !== knownAuthor)) continue;
    const key = JSON.stringify([s.upTo, s.parts, s.author]);
    const set = sets.get(key) ?? [];
    if (!set.some((x) => x.part === s.part)) sets.set(key, [...set, s]);
  }
  const best = [...sets.values()].filter((set) => set.length === set[0].parts).sort((a, b) => b[0].upTo - a[0].upTo);
  for (const set of best) {
    let all = true;
    for (let n = 1; n <= set[0].upTo && all; n++) { const by = authors.get(n); all = by?.size === 1 && by.has(set[0].author); }
    if (all) return set.sort((a, b) => a.part - b.part);
  }
  return null;
}
