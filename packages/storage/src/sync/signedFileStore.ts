// packages/storage/src/sync/signedFileStore.ts
//
// Team sync over plain files (a folder or network drive, a WebDAV server),
// with signatures standing in for the authorship Google Drive and SharePoint
// record themselves.
//
// In each space:
//   keys/<device>.json       the device's public key, written once, never overwritten
//   <device>.<seq>.json      a change file, signed by that device's key
//   rejected/…               files that failed the check, moved aside
//
// Rules:
// - A device's first published key is its key for good (files are never
//   overwritten). The sync engine also pins each device to the first key it
//   sees, so a replaced key file can't take over a device a colleague knows.
// - A change file is listed only if its signature matches its device's key.
//   Forged, edited or unsigned files are never listed or applied.
// - What's signed includes the space it was written for, so a genuine change
//   copied into another space is refused. Files from before 27 December 2026
//   don't say, so they're accepted until LEGACY_SPACELESS_UNTIL, but not after a
//   device's first one that does, and the device that wrote them replaces them
//   (engine.ts, mend). (Older versions of Biscuit ignore the extra field.)
// - A forged file planted under a device's next number, to block it, is moved
//   to rejected/ when that device comes to write the real one.

import { fail, ok, Result } from '../contract/types';
import { BatchRef, ChangeBatch, ChangeLogStore, FILE_ID, SpaceFiles, SpaceInfo } from './types';
import { deviceSigner, KeyFile, makeKeyFile, openSigned, readKeyFile, signPayload, Signer } from './signing';

/** The few file operations a backend must offer. Paths use / and are relative to the storage root. */
export interface FileBackend {
  /** Folder and file names directly inside a folder, or null if it doesn't exist. `version` changes when a file does. */
  list(path: string): Promise<{ name: string; folder: boolean; version?: string }[] | null>;
  read(path: string): Promise<string>;
  /** Writes a new file; returns false, and changes nothing, if one already exists. */
  writeNew(path: string, body: string): Promise<boolean>;
  /** Moves a file to another name (used to set aside rejected files). */
  move(from: string, to: string): Promise<void>;
  mkdirs(path: string): Promise<void>;
  removeFolder(path: string): Promise<void>;
  removeFile(path: string): Promise<void>;
  /** Turns a thrown error into a sync result. */
  fail(e: unknown, what: string): Result<never>;
}

const BATCH = /^([A-Za-z0-9_-]{1,64})\.(\d{1,9})\.json$/;
const KEY = /^([A-Za-z0-9_-]{1,64})\.json$/;
export const safeSpaceName = (s: string) => /^[A-Za-z0-9 _.,()'&-]{1,80}$/.test(s) && !s.startsWith('.');
const safeDevice = (s: string) => /^[A-Za-z0-9_-]{1,64}$/.test(s);
const author = (k: Pick<KeyFile, 'fp'>) => `key:${k.fp}`;

/** Runs a job for every item, a few at a time: one by one is slow over a network. */
export async function eachAtOnce<T>(items: readonly T[], job: (item: T) => Promise<void>, atOnce = 6): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(atOnce, items.length) }, async () => {
    while (next < items.length) await job(items[next++]);
  }));
}

/** 'here': signed for this space. 'unsaid': signed before files named their space. */
type Checked = { ok: true; batch: ChangeBatch; space: 'here' | 'unsaid'; why?: undefined } | { ok: false; why: string };
// Some servers and drives ignore capitals, so "Sales" and "sales" can be one folder.
const sameSpace = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * What each file turned out to be. A store lasts for one sync, so whoever makes
 * them keeps this between syncs, or every file is downloaded again every minute.
 */
export type CheckedFiles = Map<string, 'here' | 'unsaid' | 'no'>;
/** Held at once while they wait to be used. Any more are downloaded again. */
const MOST_FRESH = 2_000;
/**
 * Files from before 27 December 2026 don't name their space, so a colleague who can
 * write to two spaces could copy one across. Each computer replaces its own the next
 * time it syncs (engine.ts, mend). From this date any that are left aren't read: the
 * engine passes over them, so the files after them still arrive, and says whose they are.
 */
export const LEGACY_SPACELESS_UNTIL = Date.parse('2027-03-27T00:00:00Z');

export interface SpaceDevice { deviceId: string; fp: string; actor?: string; createdAt: string }

/** A change file that doesn't match the computer it says it's from: changed by somebody, forged, or not finished copying. */
export interface Doubted { deviceId: string; by?: string }
const doubtedIn = new Map<string, Doubted[]>();
/** The ones found the last time a space was listed, for the Team sync screen. */
export const doubtedFiles = (spaceId: string): Doubted[] => doubtedIn.get(spaceId) ?? [];

export class SignedFileStore implements ChangeLogStore, SpaceFiles {
  private readonly keys = new Map<string, Map<string, KeyFile>>(); // space → device → key
  private readonly verified: CheckedFiles; // space/name@version, by whose key → result
  private readonly fresh = new Map<string, { fp: string; c: Checked }>(); // just downloaded to check, so they needn't be again to use
  private readonly saysFrom = new Map<string, Map<string, number>>(); // space → device → its first file that names the space
  private readonly signer: Signer;
  private readonly actor?: string;
  private readonly now: number;

  constructor(private readonly fs: FileBackend, opts: { signer?: Signer; actor?: string; checked?: CheckedFiles; now?: number } = {}) {
    this.verified = opts.checked ?? new Map();
    this.signer = opts.signer ?? deviceSigner;
    this.actor = opts.actor;
    this.now = opts.now ?? Date.now();
  }

  private team = 'Biscuit/Team';
  private dir(space: string) { return `${this.team}/${space}`; }

  async listSpaces(): Promise<Result<SpaceInfo[]>> {
    try {
      const items = (await this.fs.list(this.team)) || [];
      return ok(items.filter(i => i.folder && safeSpaceName(i.name)).map(i => ({ id: i.name, name: i.name, access: 'write' as const })).sort((a, b) => a.name.localeCompare(b.name)));
    } catch (e) { return this.fs.fail(e, 'Listing spaces'); }
  }

  async createSpace(name: string): Promise<Result<SpaceInfo>> {
    const clean = name.trim();
    if (!safeSpaceName(clean)) return fail('invalid', 'Use letters, numbers and spaces for the space name.');
    try { await this.fs.mkdirs(`${this.dir(clean)}/keys`); return ok({ id: clean, name: clean, access: 'write' }); }
    catch (e) { return this.fs.fail(e, 'Creating a space'); }
  }

  async removeSpace(spaceId: string): Promise<Result<void>> {
    if (!safeSpaceName(spaceId)) return fail('invalid', 'Unknown space.');
    try { await this.fs.removeFolder(this.dir(spaceId)); this.keys.delete(spaceId); return ok(undefined); }
    catch (e) { return this.fs.fail(e, 'Removing a space'); }
  }

  /** Every device's published key in a space (first valid one wins), for showing who writes there. */
  private async loadKeys(spaceId: string): Promise<Map<string, KeyFile>> {
    const known = this.keys.get(spaceId) ?? new Map<string, KeyFile>();
    this.keys.set(spaceId, known);
    const items = (await this.fs.list(`${this.dir(spaceId)}/keys`)) || [];
    await eachAtOnce(items, async (i) => {
      const m = !i.folder ? KEY.exec(i.name) : null;
      if (!m || known.has(m[1])) return;
      const k = await readKeyFile(await this.fs.read(`${this.dir(spaceId)}/keys/${i.name}`), m[1]);
      if (k && !known.has(m[1])) known.set(m[1], k);
    });
    return known;
  }

  async devices(spaceId: string): Promise<Result<SpaceDevice[]>> {
    if (!safeSpaceName(spaceId)) return fail('not_found', 'Unknown space.');
    try { return ok([...(await this.loadKeys(spaceId)).values()].map(k => ({ deviceId: k.deviceId, fp: k.fp, actor: k.actor, createdAt: k.createdAt }))); }
    catch (e) { return this.fs.fail(e, 'Listing devices'); }
  }

  private async check(spaceId: string, text: string, key: KeyFile, deviceId: string, seq: number): Promise<Checked> {
    const unsigned: Checked = { ok: false, why: "isn't signed by its device's key" };
    const payload = await openSigned(text, key);
    if (!payload) return unsigned;
    try {
      const { space, ...batch } = JSON.parse(payload) as ChangeBatch & { space?: unknown };
      if (batch.deviceId !== deviceId || batch.seq !== seq) return unsigned;
      if (space === undefined) return { ok: true, batch, space: 'unsaid' }; // whether it's too old is decided when it's used, as what's found here is remembered
      if (typeof space !== 'string' || !sameSpace(space, spaceId)) return { ok: false, why: 'was written for a different space' };
      return { ok: true, batch, space: 'here' };
    } catch { return unsigned; }
  }

  /** A device that has started naming the space never goes back, so a later file that doesn't is an old one copied in. */
  private tooLate(spaceId: string, deviceId: string, seq: number, space: 'here' | 'unsaid'): boolean {
    return space === 'unsaid' && seq > (this.saysFrom.get(spaceId)?.get(deviceId) ?? Infinity);
  }

  /** Too old to be read, however sound its signature. */
  private expired(space: 'here' | 'unsaid'): boolean { return space === 'unsaid' && this.now >= LEGACY_SPACELESS_UNTIL; }

  async listBatches(spaceId: string, opts?: { old?: boolean }): Promise<Result<BatchRef[]>> {
    if (!safeSpaceName(spaceId)) return fail('not_found', 'Unknown space.');
    try {
      const items = await this.fs.list(this.dir(spaceId));
      if (!items) return fail('not_found', 'That space no longer exists.');
      const keys = await this.loadKeys(spaceId);
      const files: { deviceId: string; seq: number; space: 'here' | 'unsaid'; author: string; by?: string }[] = [], doubted: Doubted[] = [];
      await eachAtOnce(items, async (i) => {
        const m = !i.folder ? BATCH.exec(i.name) : null;
        if (!m || Number(m[2]) < 1) return;
        const key = keys.get(m[1]);
        if (!key) return; // no published key: unsigned or from an unknown device
        const cacheKey = `${spaceId}/${i.name}@${i.version ?? ''} ${key.fp}`;
        let result = i.version ? this.verified.get(cacheKey) : undefined;
        if (result === undefined) {
          const c = await this.check(spaceId, await this.fs.read(`${this.dir(spaceId)}/${i.name}`), key, m[1], Number(m[2]));
          result = c.ok ? c.space : 'no';
          if (i.version) this.verified.set(cacheKey, result);
          if (c.ok && this.fresh.size < MOST_FRESH) this.fresh.set(`${spaceId}/${i.name}`, { fp: key.fp, c });
          if (!c.ok) console.warn(`Biscuit: ${spaceId}/${i.name} ${c.why}, so it was ignored.`);
        }
        if (result === 'no') doubted.push({ deviceId: m[1], by: key.actor });
        else files.push({ deviceId: m[1], seq: Number(m[2]), space: result, author: author(key), by: key.actor });
      });
      doubtedIn.set(spaceId, doubted);
      const from = new Map<string, number>();
      for (const x of files) if (x.space === 'here') from.set(x.deviceId, Math.min(x.seq, from.get(x.deviceId) ?? Infinity));
      this.saysFrom.set(spaceId, from);
      const refs: BatchRef[] = files
        .filter((x) => !this.tooLate(spaceId, x.deviceId, x.seq, x.space) && (opts?.old || !this.expired(x.space)))
        .map(({ deviceId, seq, author, space, by }) => ({ deviceId, seq, author, ...(space === 'unsaid' ? { old: { expired: this.expired(space), ...(by ? { by } : {}) } } : {}) }));
      return ok(refs);
    } catch (e) { return this.fs.fail(e, 'Listing change files'); }
  }

  async readBatch(spaceId: string, ref: BatchRef): Promise<Result<unknown>> {
    try {
      const key = this.keys.get(spaceId)?.get(ref.deviceId) ?? (await this.loadKeys(spaceId)).get(ref.deviceId);
      const name = `${ref.deviceId}.${ref.seq}.json`, held = this.fresh.get(`${spaceId}/${name}`);
      this.fresh.delete(`${spaceId}/${name}`);
      const c = key && ref.author === author(key) ? held?.fp === key.fp ? held.c : await this.check(spaceId, await this.fs.read(`${this.dir(spaceId)}/${name}`), key, ref.deviceId, ref.seq) : null;
      // Too old, unless it's this device's own, which it reads before replacing it.
      // Changed since it was listed: try again on the next sync rather than skip it.
      if (!c?.ok || (this.expired(c.space) && key?.fp !== (await this.signer()).fp) || this.tooLate(spaceId, ref.deviceId, ref.seq, c.space)) return fail('provider_outage', 'A change file changed while it was being read.', { retryAfterMs: 5000 });
      return ok(c.batch);
    } catch (e) { return this.fs.fail(e, 'Reading a change file'); }
  }

  readonly rewritesAll = true;
  async dropBatch(spaceId: string, { deviceId, seq }: BatchRef): Promise<Result<void>> {
    if (!safeSpaceName(spaceId) || !safeDevice(deviceId) || !Number.isInteger(seq) || seq < 1) return fail('invalid', 'Unsafe space, device ID or number.');
    try { await this.fs.removeFile(`${this.dir(spaceId)}/${deviceId}.${seq}.json`); return ok(undefined); }
    catch (e) { const r = this.fs.fail(e, 'Deleting an old file'); return !r.ok && r.error.kind === 'not_found' ? ok(undefined) : r; }
  }

  private fileAt(spaceId: string, id: string) { return `${this.dir(spaceId)}/files/${id}.bin`; }
  async putFile(spaceId: string, id: string, body: string): Promise<Result<void>> {
    if (!safeSpaceName(spaceId) || !FILE_ID.test(id)) return fail('invalid', 'Unsafe space or file ID.');
    try {
      if (!(await this.fs.list(this.dir(spaceId)))) return fail('not_found', 'That space no longer exists.');
      await this.fs.mkdirs(`${this.dir(spaceId)}/files`);
      await this.fs.writeNew(this.fileAt(spaceId, id), body); // false if it's there already, which is as good
      return ok(undefined);
    } catch (e) { return this.fs.fail(e, 'Sending a file'); }
  }
  async getFile(spaceId: string, id: string): Promise<Result<string>> {
    if (!safeSpaceName(spaceId) || !FILE_ID.test(id)) return fail('invalid', 'Unsafe space or file ID.');
    try { return ok(await this.fs.read(this.fileAt(spaceId, id))); } catch (e) { return this.fs.fail(e, 'Getting a file'); }
  }
  async dropFile(spaceId: string, id: string): Promise<Result<void>> {
    if (!safeSpaceName(spaceId) || !FILE_ID.test(id)) return fail('invalid', 'Unsafe space or file ID.');
    try { await this.fs.removeFile(this.fileAt(spaceId, id)); return ok(undefined); }
    catch (e) { const r = this.fs.fail(e, 'Deleting a file'); return !r.ok && r.error.kind === 'not_found' ? ok(undefined) : r; }
  }

  /** These folders are listed directly, with no search index to wait for, so the list is enough. */
  async getSpace(spaceId: string): Promise<Result<SpaceInfo>> {
    const all = await this.listSpaces();
    if (!all.ok) return all as Result<never>;
    const space = all.value.find((x) => x.id === spaceId);
    return space ? ok(space) : fail('not_found', 'This shared space is no longer there.');
  }

  async appendBatch(spaceId: string, batch: ChangeBatch): Promise<Result<BatchRef>> {
    if (!safeSpaceName(spaceId) || !safeDevice(batch.deviceId) || !Number.isInteger(batch.seq) || batch.seq < 1) return fail('invalid', 'Unsafe space, device ID or number.');
    const dir = this.dir(spaceId);
    try {
      // Never make a missing space. A network drive that isn't connected can leave an
      // empty folder in its place, and changes "sent" there would reach nobody.
      if (!(await this.fs.list(dir))) return fail('not_found', 'That space no longer exists.');
      // Publish this device's key the first time it writes here.
      const me = await this.signer();
      let mine = (await this.loadKeys(spaceId)).get(batch.deviceId);
      if (!mine) {
        await this.fs.mkdirs(`${dir}/keys`);
        await this.fs.writeNew(`${dir}/keys/${batch.deviceId}.json`, JSON.stringify(await makeKeyFile(batch.deviceId, this.signer, this.actor)));
        this.keys.get(spaceId)?.delete(batch.deviceId);
        mine = (await this.loadKeys(spaceId)).get(batch.deviceId);
      }
      if (!mine || mine.fp !== me.fp) return fail('conflict', 'Another device has already published a key under this device ID. Turn team sync off and on again to start a new device.');

      const name = `${batch.deviceId}.${batch.seq}.json`;
      const body = await signPayload(JSON.stringify({ ...batch, space: spaceId }), this.signer);
      if (await this.fs.writeNew(`${dir}/${name}`, body)) return ok({ deviceId: batch.deviceId, seq: batch.seq, author: author(mine) });

      // A file is already there. Ours (from before a crash) is a genuine conflict;
      // anything else is a forgery planted to block this number, so set it aside.
      // Colleagues decide the same way, from the whole list, so read that first.
      const listed = await this.listBatches(spaceId);
      if (!listed.ok) return listed as Result<never>;
      const existing = await this.check(spaceId, await this.fs.read(`${dir}/${name}`), mine, batch.deviceId, batch.seq);
      // One of ours from before files named their space gives way only to the engine putting it right (mend), never to a new change.
      if (existing.ok && !(existing.space === 'unsaid' && batch.mends) && !this.tooLate(spaceId, batch.deviceId, batch.seq, existing.space)) return fail('conflict', 'A batch with this number already exists.');
      await this.fs.mkdirs(`${dir}/rejected`);
      await this.fs.move(`${dir}/${name}`, `${dir}/rejected/${name}.${Date.now()}`);
      if (!(await this.fs.writeNew(`${dir}/${name}`, body))) return fail('conflict', 'A batch with this number already exists.');
      return ok({ deviceId: batch.deviceId, seq: batch.seq, author: author(mine) });
    } catch (e) { return this.fs.fail(e, 'Writing a change file'); }
  }
}
