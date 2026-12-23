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
import { batchFileName, httpError, plainFetch, safeDeviceId } from './http';
import type { BatchRef, ChangeBatch, ChangeLogStore, SpaceInfo } from './types';

const DRIVE = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const ALL_DRIVES = 'supportsAllDrives=true&includeItemsFromAllDrives=true';

/** Escape a value for a Drive query: backslashes first, then single quotes. */
const q = (v: string) => v.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

export class GoogleDriveStore implements ChangeLogStore {
  /** "space/device/seq" -> Drive file ID, filled by listBatches. */
  private fileIds = new Map<string, string>();

  constructor(private readonly getToken: () => Promise<string>, private readonly f: typeof fetch = plainFetch) {}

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

  async listBatches(spaceId: string): Promise<Result<BatchRef[]>> {
    const refs: BatchRef[] = [];
    let pageToken = '';
    do {
      const res = await this.get(
        `${DRIVE}/files?q=${encodeURIComponent(this.batchQuery(spaceId))}&fields=nextPageToken,files(id,appProperties,lastModifyingUser(emailAddress,permissionId))&pageSize=1000&${ALL_DRIVES}${pageToken ? `&pageToken=${pageToken}` : ''}`
      );
      if (!res.ok) return httpError(res, 'Listing batches');
      const data: any = await res.json();
      for (const x of data.files ?? []) {
        const deviceId = x.appProperties?.deviceId;
        const seq = Number(x.appProperties?.seq);
        if (!safeDeviceId(deviceId ?? '') || !Number.isInteger(seq) || seq < 1) continue;
        const author = x.lastModifyingUser?.emailAddress || x.lastModifyingUser?.permissionId;
        if (!author) continue; // no accountable author, so not trusted
        // Keep the first file ID per key; the engine resolves duplicates by author.
        const key = `${spaceId}/${deviceId}/${seq}#${author}`;
        this.fileIds.set(key, x.id);
        if (!this.fileIds.has(`${spaceId}/${deviceId}/${seq}`)) this.fileIds.set(`${spaceId}/${deviceId}/${seq}`, x.id);
        refs.push({ deviceId, seq, author });
      }
      pageToken = data.nextPageToken ?? '';
    } while (pageToken);
    return ok(refs);
  }

  async readBatch(spaceId: string, { deviceId, seq, author }: BatchRef): Promise<Result<unknown>> {
    const id = this.fileIds.get(`${spaceId}/${deviceId}/${seq}#${author}`) || this.fileIds.get(`${spaceId}/${deviceId}/${seq}`);
    if (!id) return fail('not_found', 'Batch not listed yet.');
    const res = await this.get(`${DRIVE}/files/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`);
    if (!res.ok) return httpError(res, 'Reading a batch');
    try {
      return ok(JSON.parse(await res.text()));
    } catch {
      return ok(null); // the engine rejects it as invalid
    }
  }
}
