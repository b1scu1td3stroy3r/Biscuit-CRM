// packages/storage/src/sync/googleDriveStore.ts
//
// ChangeLogStore over Google Drive. Checked between two real personal accounts
// (December 2026), but NOT YET ON A LIVE WORKSPACE OR SHARED DRIVE:
// see the open questions in docs/sync-and-access.md before relying on it.
//
// - A space is a Drive folder marked with appProperties { biscuitSpace: '1' },
//   in My Drive or a shared drive. Drive's sharing decides who sees it; the
//   folder's canAddChildren capability says whether this user may write.
// - Each batch is a new file in the space folder, tagged with appProperties
//   { biscuitBatch, deviceId, seq }.
// - Drive allows duplicate names, so "never overwrite" is emulated: the adapter
//   checks for an existing file with the same device and number first. Only
//   one device writes its own numbers, so there is no race in normal use.
// - The author is Drive's lastModifyingUser, not anything in the file.

import { fail, ok, Result } from '../contract/types';
import { batchFileName, httpError, plainFetch, safeDeviceId, parseSummaryFileName, summaryFileName } from './http';
import { BatchRef, CanOpen, ChangeBatch, ChangeLogStore, FILE_ID, SpaceFiles, SpaceInfo, Summary, SummaryRef } from './types';
import { listingOf, look, type Listing, type Listings, type Seen } from './whatsNew';

const DRIVE = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const ALL_DRIVES = 'supportsAllDrives=true&includeItemsFromAllDrives=true';

/** How far back to look each time, in case Drive was slow to list something. */
export const LOOK_BACK_MS = 10 * 60_000;
const sha256 = async (b: ArrayBuffer) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map((x) => x.toString(16).padStart(2, '0')).join('');

/** Escape a value for a Drive query: backslashes first, then single quotes. */
const q = (v: string) => v.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

export class GoogleDriveStore implements ChangeLogStore, SpaceFiles {
  /** "space/device/seq" -> Drive file ID, filled by listBatches. */
  private fileIds = new Map<string, string>();

  /** Drive file ID -> what Drive says its contents add up to. */
  private sums = new Map<string, string>();

  /** `kept`: what's remembered between syncs. One for each account (teamSync.ts, storeFor). */
  constructor(private readonly getToken: () => Promise<string>, private readonly f: typeof fetch = plainFetch, private readonly kept: Listings = new Map()) {}

  private async get(url: string): Promise<Response> {
    return this.f(url, { headers: { Authorization: `Bearer ${await this.getToken()}` } });
  }

  async listSpaces(): Promise<Result<SpaceInfo[]>> {
    const query = "mimeType = 'application/vnd.google-apps.folder' and trashed = false and appProperties has { key='biscuitSpace' and value='1' }";
    const spaces: SpaceInfo[] = [];
    let pageToken = '';
    do {
      const res = await this.get(
        `${DRIVE}/files?q=${encodeURIComponent(query)}&fields=nextPageToken,files(id,name,capabilities(canAddChildren))&pageSize=100&${ALL_DRIVES}${pageToken ? `&pageToken=${pageToken}` : ''}`
      );
      if (!res.ok) return httpError(res, 'Listing spaces');
      const data: any = await res.json();
      for (const x of data.files ?? []) spaces.push({ id: x.id, name: x.name, access: x.capabilities?.canAddChildren ? 'write' : 'read' });
      pageToken = data.nextPageToken ?? '';
    } while (pageToken);
    return ok(spaces);
  }

  async getSpace(spaceId: string): Promise<Result<SpaceInfo>> {
    const res = await this.get(`${DRIVE}/files/${encodeURIComponent(spaceId)}?fields=id,name,trashed,capabilities(canAddChildren)&supportsAllDrives=true`);
    if (!res.ok) return httpError(res, 'Opening the space');
    const x: any = await res.json();
    if (x.trashed) return fail('not_found', 'The shared folder is in the bin.');
    return ok({ id: x.id, name: x.name, access: x.capabilities?.canAddChildren ? 'write' : 'read' });
  }

  /**
   * Creates a space: a Drive folder Biscuit recognises. Share it in Drive with
   * the people who should see it (Editor to write, Viewer to read); Drive's
   * sharing is the access control. Put it in a shared drive for a team.
   */
  async createSpace(name: string, parentId?: string): Promise<Result<SpaceInfo>> {
    const res = await this.f(`${DRIVE}/files?fields=id,name&supportsAllDrives=true`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await this.getToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        mimeType: 'application/vnd.google-apps.folder',
        appProperties: { biscuitSpace: '1' },
        ...(parentId ? { parents: [parentId] } : {}),
      }),
    });
    if (!res.ok) return httpError(res, 'Creating a space');
    const f: any = await res.json();
    return ok({ id: f.id, name: f.name, access: 'write' });
  }

  /** Moves a space to the bin (recoverable for 30 days). Used to clean up after the live check. */
  async removeSpace(spaceId: string): Promise<Result<void>> {
    const res = await this.f(`${DRIVE}/files/${encodeURIComponent(spaceId)}?supportsAllDrives=true`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${await this.getToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ trashed: true }),
    });
    if (!res.ok) return httpError(res, 'Removing a space');
    return ok(undefined);
  }

  private batchQuery(spaceId: string, extra = '') {
    return `'${q(spaceId)}' in parents and trashed = false and appProperties has { key='biscuitBatch' and value='1' }${extra}`;
  }

  async appendBatch(spaceId: string, batch: ChangeBatch): Promise<Result<BatchRef>> {
    if (!safeDeviceId(batch.deviceId)) return fail('invalid', 'Unsafe device ID.');
    const token = await this.getToken();

    const existing = await this.get(
      `${DRIVE}/files?q=${encodeURIComponent(this.batchQuery(spaceId, ` and appProperties has { key='deviceId' and value='${q(batch.deviceId)}' } and appProperties has { key='seq' and value='${batch.seq}' }`))}&fields=files(id)&${ALL_DRIVES}`
    );
    if (!existing.ok) return httpError(existing, 'Checking for an existing batch');
    if (((await existing.json()) as any).files?.length) return fail('conflict', 'A batch with this number already exists.');

    const boundary = `biscuit-${batch.deviceId}-${batch.seq}`;
    const metadata = JSON.stringify({
      name: batchFileName(batch.deviceId, batch.seq),
      parents: [spaceId],
      mimeType: 'application/json',
      appProperties: { biscuitBatch: '1', deviceId: batch.deviceId, seq: String(batch.seq) },
    });
    const body =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n` +
      `--${boundary}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(batch)}\r\n--${boundary}--`;
    const res = await this.f(`${UPLOAD}/files?uploadType=multipart&supportsAllDrives=true&fields=id,lastModifyingUser(emailAddress,permissionId)`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    });
    if (!res.ok) return httpError(res, 'Writing a batch');
    const created: any = await res.json();
    this.fileIds.set(`${spaceId}/${batch.deviceId}/${batch.seq}`, created.id);
    const author = created.lastModifyingUser?.emailAddress || created.lastModifyingUser?.permissionId || 'unknown';
    return ok({ deviceId: batch.deviceId, seq: batch.seq, author });
  }

  /** For good if Drive allows it, as it does for your own files. Otherwise into the bin. */
  private async drop(id: string | undefined, what: string): Promise<Result<void>> {
    if (!id) return fail('not_found', 'Not listed yet.');
    const at = `${DRIVE}/files/${encodeURIComponent(id)}?supportsAllDrives=true`, auth = { Authorization: `Bearer ${await this.getToken()}` };
    let res = await this.f(at, { method: 'DELETE', headers: auth });
    if (res.status === 403) res = await this.f(at, { method: 'PATCH', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) });
    return res.ok || res.status === 404 ? ok(undefined) : httpError(res, what);
  }
  async dropBatch(spaceId: string, { deviceId, seq, author }: BatchRef): Promise<Result<void>> {
    const key = `${spaceId}/${deviceId}/${seq}`, id = this.fileIds.get(`${key}#${author}`), r = await this.drop(id, 'Deleting an old file');
    if (r.ok) { this.fileIds.delete(`${key}#${author}`); this.fileIds.delete(key); this.at(spaceId).wholeAt = 0; }
    return r;
  }
  async dropSummary(spaceId: string, ref: SummaryRef): Promise<Result<void>> { return this.drop(this.fileIds.get(`${spaceId}/${summaryFileName(ref)}#${ref.author}`), 'Deleting an old summary'); }

  /** Null if Drive won't say. */
  async whoCanOpen(spaceId: string): Promise<CanOpen[] | null> {
    const res = await this.get(`${DRIVE}/files/${encodeURIComponent(spaceId)}/permissions?fields=nextPageToken,permissions(type,emailAddress,displayName,domain,deleted,permissionDetails(inherited))&pageSize=100&supportsAllDrives=true`);
    if (!res.ok) return null;
    const data: any = await res.json().catch(() => null);
    if (!Array.isArray(data?.permissions) || data.nextPageToken) return null; // part of a list would look like all of it
    return data.permissions.filter((p: any) => !p.deleted).map((p: any): CanOpen => ({
      name: String(p.type === 'anyone' ? 'Anyone with the link' : p.emailAddress || p.displayName || p.domain || 'Someone').slice(0, 120),
      kind: p.type === 'user' ? 'person' : p.type === 'anyone' ? 'link' : 'group', inherited: !!p.permissionDetails?.some((d: any) => d.inherited),
    }));
  }

  async listSummaries(spaceId: string): Promise<Result<SummaryRef[]>> {
    const refs: SummaryRef[] = [];
    let pageToken = '';
    do {
      const query = `'${q(spaceId)}' in parents and trashed = false and appProperties has { key='biscuitSummary' and value='1' }`;
      const res = await this.get(`${DRIVE}/files?q=${encodeURIComponent(query)}&fields=nextPageToken,files(id,name,lastModifyingUser(emailAddress,permissionId))&pageSize=1000&${ALL_DRIVES}${pageToken ? `&pageToken=${pageToken}` : ''}`);
      if (!res.ok) return httpError(res, 'Listing summaries');
      const data: any = await res.json();
      for (const x of data.files ?? []) {
        const parsed = parseSummaryFileName(x.name ?? ''), author = x.lastModifyingUser?.emailAddress || x.lastModifyingUser?.permissionId;
        if (!parsed || !author) continue;
        this.fileIds.set(`${spaceId}/${x.name}#${author}`, x.id);
        refs.push({ ...parsed, author });
      }
      pageToken = data.nextPageToken ?? '';
    } while (pageToken);
    return ok(refs);
  }

  async readSummary(spaceId: string, ref: SummaryRef): Promise<Result<unknown>> {
    const id = this.fileIds.get(`${spaceId}/${summaryFileName(ref)}#${ref.author}`);
    if (!id) return fail('not_found', 'Summary not listed yet.');
    const res = await this.get(`${DRIVE}/files/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`);
    return res.ok ? ok(await res.json().catch(() => null)) : httpError(res, 'Reading a summary');
  }

  /** Drive allows two files with one name, so the caller lists first. Only this device writes its own. */
  async writeSummary(spaceId: string, s: Summary): Promise<Result<void>> {
    if (!safeDeviceId(s.deviceId)) return fail('invalid', 'Unsafe device ID.');
    const boundary = `biscuit-summary-${s.deviceId}-${s.upTo}-${s.part}`;
    const metadata = JSON.stringify({ name: summaryFileName(s), parents: [spaceId], mimeType: 'application/json', appProperties: { biscuitSummary: '1' } });
    const res = await this.f(`${UPLOAD}/files?uploadType=multipart&supportsAllDrives=true&fields=id`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await this.getToken()}`, 'Content-Type': `multipart/related; boundary=${boundary}` },
      body: `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(s)}\r\n--${boundary}--`,
    });
    return res.ok ? ok(undefined) : httpError(res, 'Writing a summary');
  }

  private async fileId(spaceId: string, id: string): Promise<Result<string | null>> {
    const known = this.fileIds.get(`file/${id}`);
    if (known) return ok(known);
    const res = await this.get(`${DRIVE}/files?q=${encodeURIComponent(`'${q(spaceId)}' in parents and trashed = false and appProperties has { key='biscuitFile' and value='${q(id)}' }`)}&fields=files(id)&${ALL_DRIVES}`);
    if (!res.ok) return httpError(res, 'Finding a file');
    const found = ((await res.json()) as any).files?.[0]?.id;
    if (found) this.fileIds.set(`file/${id}`, found);
    return ok(found ?? null);
  }

  async putFile(spaceId: string, id: string, body: string): Promise<Result<void>> {
    if (!FILE_ID.test(id)) return fail('invalid', 'Unsafe file ID.');
    const had = await this.fileId(spaceId, id);
    if (!had.ok) return had as Result<never>;
    if (had.value) return ok(undefined);
    // In two steps, because Drive refuses more than 5 MB in one.
    const start = await this.f(`${UPLOAD}/files?uploadType=resumable&supportsAllDrives=true&fields=id`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await this.getToken()}`, 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify({ name: `file-${id}.bin`, parents: [spaceId], mimeType: 'application/octet-stream', appProperties: { biscuitFile: id } }),
    });
    if (!start.ok) return httpError(start, 'Sending a file');
    const to = start.headers.get('location') ?? '';
    if (!to.startsWith('https://www.googleapis.com/')) return fail('provider_outage', 'Google Drive didn’t say where to send the file.');
    const res = await this.f(to, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body });
    if (!res.ok) return httpError(res, 'Sending a file');
    this.fileIds.set(`file/${id}`, ((await res.json()) as any).id);
    return ok(undefined);
  }

  async getFile(spaceId: string, id: string): Promise<Result<string>> {
    if (!FILE_ID.test(id)) return fail('invalid', 'Unsafe file ID.');
    const at = await this.fileId(spaceId, id);
    if (!at.ok) return at as Result<never>;
    if (!at.value) return fail('not_found', 'That file isn’t there.');
    const res = await this.get(`${DRIVE}/files/${encodeURIComponent(at.value)}?alt=media&supportsAllDrives=true`);
    return res.ok ? ok(await res.text()) : httpError(res, 'Getting a file');
  }

  async dropFile(spaceId: string, id: string): Promise<Result<void>> {
    if (!FILE_ID.test(id)) return fail('invalid', 'Unsafe file ID.');
    const at = await this.fileId(spaceId, id);
    if (!at.ok) return at as Result<never>;
    if (!at.value) return ok(undefined);
    const res = await this.f(`${DRIVE}/files/${encodeURIComponent(at.value)}?supportsAllDrives=true`, { method: 'PATCH', headers: { Authorization: `Bearer ${await this.getToken()}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) });
    if (!res.ok && res.status !== 404) return httpError(res, 'Deleting a file');
    this.fileIds.delete(`file/${id}`);
    return ok(undefined);
  }

  private at(spaceId: string): Listing { return listingOf(this.kept, spaceId); }
  /** Whether the storage is being asked only for what's new here, for the live check. */
  shortcut(spaceId: string): boolean { return this.at(spaceId).proven; }

  /** Change files in a space, by Drive file ID. `extra` narrows it down. */
  private async batches(spaceId: string, extra = ''): Promise<Result<{ files: Map<string, Seen>; newest: string }>> {
    const files = new Map<string, Seen>();
    let pageToken = '', newest = '';
    do {
      const res = await this.get(
        `${DRIVE}/files?q=${encodeURIComponent(this.batchQuery(spaceId, extra))}&fields=nextPageToken,files(id,appProperties,modifiedTime,sha256Checksum,lastModifyingUser(emailAddress,permissionId))&pageSize=1000&${ALL_DRIVES}${pageToken ? `&pageToken=${pageToken}` : ''}`
      );
      if (!res.ok) return httpError(res, 'Listing batches');
      const data: any = await res.json();
      for (const x of data.files ?? []) {
        if (typeof x.modifiedTime === 'string' && x.modifiedTime > newest) newest = x.modifiedTime;
        const deviceId = x.appProperties?.deviceId;
        const seq = Number(x.appProperties?.seq);
        if (!safeDeviceId(deviceId ?? '') || !Number.isInteger(seq) || seq < 1) continue;
        const author = x.lastModifyingUser?.emailAddress || x.lastModifyingUser?.permissionId;
        if (!author) continue; // no accountable author, so not trusted
        files.set(x.id, { deviceId, seq, author, ...(x.sha256Checksum ? { sum: x.sha256Checksum } : {}) });
      }
      pageToken = data.nextPageToken ?? '';
    } while (pageToken);
    return ok({ files, newest });
  }

  /**
   * Google has a feed of changes, but it covers the person's whole Drive, their
   * own files included. This asks about the one folder instead: what's changed
   * since a little before the newest file seen. Drive can take a while to list a
   * new file, and anyone can put a date in the future on one, hence the two limits.
   */
  private from(newest: string): string {
    const at = Math.min(Date.parse(newest) || 0, Date.now());
    return at > 0 ? new Date(at - LOOK_BACK_MS).toISOString() : '';
  }

  async listBatches(spaceId: string, opts?: { whole?: boolean }): Promise<Result<BatchRef[]>> {
    const listed = await look(this.at(spaceId), {
      begin: async () => ok(''),
      all: async () => { const r = await this.batches(spaceId); return r.ok ? ok({ files: r.value.files, mark: this.from(r.value.newest) }) : (r as Result<never>); },
      since: async (mark) => {
        const r = await this.batches(spaceId, ` and modifiedTime > '${mark}'`);
        if (!r.ok) return r as Result<never>;
        const next = this.from(r.value.newest);
        return ok({ changed: [...r.value.files], mark: next > mark ? next : mark });
      },
    }, opts);
    if (!listed.ok) return listed as Result<never>;
    const refs: BatchRef[] = [];
    this.sums.clear();
    for (const [id, { deviceId, seq, author, sum }] of listed.value) {
      const key = `${spaceId}/${deviceId}/${seq}`;
      // The engine resolves duplicates by author.
      this.fileIds.set(`${key}#${author}`, id);
      if (!this.fileIds.has(key)) this.fileIds.set(key, id);
      if (sum) this.sums.set(id, sum);
      refs.push({ deviceId, seq, author });
    }
    return ok(refs);
  }

  async readBatch(spaceId: string, { deviceId, seq, author }: BatchRef): Promise<Result<unknown>> {
    const id = this.fileIds.get(`${spaceId}/${deviceId}/${seq}#${author}`) || this.fileIds.get(`${spaceId}/${deviceId}/${seq}`);
    if (!id) return fail('not_found', 'Batch not listed yet.');
    const res = await this.get(`${DRIVE}/files/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`);
    if (!res.ok) {
      if (res.status === 404) this.at(spaceId).wholeAt = 0; // it's been deleted since, so don't rely on what's remembered
      return httpError(res, 'Reading a batch');
    }
    const body = await res.arrayBuffer(), sum = this.sums.get(id);
    // The list says who wrote it, so what's in it has to be what was listed. Otherwise
    // someone could change a colleague's file and have it believed as the colleague's.
    if (sum && (await sha256(body)) !== sum.toLowerCase()) {
      this.at(spaceId).wholeAt = 0;
      return fail('provider_outage', 'A change file changed while it was being read.', { retryAfterMs: 5000 });
    }
    try {
      return ok(JSON.parse(new TextDecoder().decode(body)));
    } catch {
      return ok(null); // the engine rejects it as invalid
    }
  }
}
