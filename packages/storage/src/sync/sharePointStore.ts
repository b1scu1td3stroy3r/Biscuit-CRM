// packages/storage/src/sync/sharePointStore.ts
//
// ChangeLogStore over a SharePoint site through Microsoft Graph. NOT YET
// VERIFIED AGAINST A LIVE TENANT: see docs/sync-and-access.md. Its permission is
// Sites.Selected, asked for when team sync is switched on.
//
// - A space is a folder inside a "Biscuit" folder in the site's default
//   document library. SharePoint permissions on each folder decide who sees
//   it: Graph only lists folders the user can open.
// - Each batch is a new file in the space folder, written with
//   conflictBehavior=fail, so SharePoint itself refuses to overwrite.
// - The author is Graph's lastModifiedBy, not anything in the file.

import { fail, ok, Result } from '../contract/types';
import { batchFileName, httpError, parseBatchFileName, plainFetch, safeDeviceId, parseSummaryFileName, summaryFileName } from './http';
import { BatchRef, ChangeBatch, ChangeLogStore, FILE_ID, SpaceFiles, SpaceInfo, Summary, SummaryRef } from './types';

const GRAPH = 'https://graph.microsoft.com/v1.0';

export class SharePointStore implements ChangeLogStore, SpaceFiles {
  private fileIds = new Map<string, string>();

  constructor(
    private readonly siteId: string,
    private readonly getToken: () => Promise<string>,
    private readonly f: typeof fetch = plainFetch,
    private readonly rootFolder = 'Biscuit'
  ) {}

  private drive() {
    return `${GRAPH}/sites/${encodeURIComponent(this.siteId)}/drive`;
  }

  private async get(url: string): Promise<Response> {
    return this.f(url, { headers: { Authorization: `Bearer ${await this.getToken()}` } });
  }

  /** Follow @odata.nextLink pages. */
  private async children(url: string, what: string): Promise<Result<any[]>> {
    const items: any[] = [];
    let next: string | undefined = url;
    while (next) {
      const res = await this.get(next);
      if (!res.ok) return httpError(res, what);
      const data: any = await res.json();
      items.push(...(data.value ?? []));
      next = data['@odata.nextLink'];
    }
    return ok(items);
  }

  async listSpaces(): Promise<Result<SpaceInfo[]>> {
    const r = await this.children(
      `${this.drive()}/root:/${encodeURIComponent(this.rootFolder)}:/children?$select=id,name,folder&$top=200`,
      'Listing spaces'
    );
    if (!r.ok) return r.error.kind === 'not_found' ? ok([]) : r;
    // Graph does not report write access on a folder, so it is assumed and a
    // refused write comes back as permission_denied.
    return ok(r.value.filter((x) => x.folder).map((x) => ({ id: x.id, name: x.name, access: 'write' as const })));
  }

  async getSpace(spaceId: string): Promise<Result<SpaceInfo>> {
    const res = await this.get(`${this.drive()}/items/${encodeURIComponent(spaceId)}?$select=id,name`);
    // Graph answers 403 for a folder this user was removed from. To them it is simply gone.
    if (res.status === 403) return fail('not_found', 'You do not have access to this space.');
    if (!res.ok) return httpError(res, 'Opening the space');
    const x: any = await res.json();
    return ok({ id: x.id, name: x.name, access: 'write' });
  }

  /** Moves a space to the site's recycle bin. Used to clean up after the live check. */
  async removeSpace(spaceId: string): Promise<Result<void>> {
    const res = await this.f(`${this.drive()}/items/${encodeURIComponent(spaceId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${await this.getToken()}` },
    });
    if (!res.ok && res.status !== 404) return httpError(res, 'Removing a space');
    return ok(undefined);
  }

  /** Creates a space: a folder under the site's Biscuit folder. SharePoint permissions on it are the access control. */
  async createSpace(name: string): Promise<Result<SpaceInfo>> {
    const headers = { Authorization: `Bearer ${await this.getToken()}`, 'Content-Type': 'application/json' };
    const root = await this.f(`${this.drive()}/root/children`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: this.rootFolder, folder: {}, '@microsoft.graph.conflictBehavior': 'fail' }),
    });
    if (!root.ok && root.status !== 409) return httpError(root, 'Creating the Biscuit folder');
    const res = await this.f(`${this.drive()}/root:/${encodeURIComponent(this.rootFolder)}:/children`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name, folder: {}, '@microsoft.graph.conflictBehavior': 'fail' }),
    });
    if (!res.ok) return httpError(res, 'Creating a space');
    const item: any = await res.json();
    return ok({ id: item.id, name: item.name, access: 'write' });
  }

  async appendBatch(spaceId: string, batch: ChangeBatch): Promise<Result<BatchRef>> {
    if (!safeDeviceId(batch.deviceId)) return fail('invalid', 'Unsafe device ID.');
    const name = batchFileName(batch.deviceId, batch.seq);
    const res = await this.f(
      `${this.drive()}/items/${encodeURIComponent(spaceId)}:/${encodeURIComponent(name)}:/content?@microsoft.graph.conflictBehavior=fail`,
      {
        method: 'PUT',
        headers: { Authorization: `Bearer ${await this.getToken()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(batch),
      }
    );
    if (!res.ok) return httpError(res, 'Writing a batch');
    const item: any = await res.json();
    this.fileIds.set(`${spaceId}/${batch.deviceId}/${batch.seq}`, item.id);
    const u = item.lastModifiedBy?.user;
    return ok({ deviceId: batch.deviceId, seq: batch.seq, author: u?.email || u?.id || 'unknown' });
  }

  // In a folder of their own, so they don't slow down listing the changes.
  async listSummaries(spaceId: string): Promise<Result<SummaryRef[]>> {
    const r = await this.children(`${this.drive()}/items/${encodeURIComponent(spaceId)}:/summaries:/children?$select=id,name,file,lastModifiedBy&$top=999`, 'Listing summaries');
    if (!r.ok) return r.error.kind === 'not_found' ? ok([]) : r; // nobody has written one yet
    const refs: SummaryRef[] = [];
    for (const x of r.value) {
      const parsed = x.file ? parseSummaryFileName(x.name ?? '') : null, author = x.lastModifiedBy?.user?.email || x.lastModifiedBy?.user?.id;
      if (!parsed || !author) continue;
      this.fileIds.set(`${spaceId}/${x.name}`, x.id);
      refs.push({ ...parsed, author });
    }
    return ok(refs);
  }
  async readSummary(spaceId: string, ref: SummaryRef): Promise<Result<unknown>> {
    const id = this.fileIds.get(`${spaceId}/${summaryFileName(ref)}`);
    if (!id) return fail('not_found', 'Summary not listed yet.');
    const res = await this.get(`${this.drive()}/items/${encodeURIComponent(id)}/content`);
    return res.ok ? ok(await res.json().catch(() => null)) : httpError(res, 'Reading a summary');
  }
  async writeSummary(spaceId: string, s: Summary): Promise<Result<void>> {
    if (!safeDeviceId(s.deviceId)) return fail('invalid', 'Unsafe device ID.');
    const res = await this.f(`${this.drive()}/items/${encodeURIComponent(spaceId)}:/summaries/${encodeURIComponent(summaryFileName(s))}:/content?@microsoft.graph.conflictBehavior=fail`, {
      method: 'PUT', headers: { Authorization: `Bearer ${await this.getToken()}`, 'Content-Type': 'application/json' }, body: JSON.stringify(s),
    });
    return res.ok ? ok(undefined) : httpError(res, 'Writing a summary');
  }

  // The same for files.
  private fileAt(spaceId: string, id: string) { return `${this.drive()}/items/${encodeURIComponent(spaceId)}:/files/${id}.bin:`; }

  async putFile(spaceId: string, id: string, body: string): Promise<Result<void>> {
    if (!FILE_ID.test(id)) return fail('invalid', 'Unsafe file ID.');
    const res = await this.f(`${this.fileAt(spaceId, id)}/content?@microsoft.graph.conflictBehavior=fail`, { method: 'PUT', headers: { Authorization: `Bearer ${await this.getToken()}`, 'Content-Type': 'application/octet-stream' }, body });
    return res.ok || res.status === 409 ? ok(undefined) : httpError(res, 'Sending a file');
  }
  async getFile(spaceId: string, id: string): Promise<Result<string>> {
    if (!FILE_ID.test(id)) return fail('invalid', 'Unsafe file ID.');
    const res = await this.get(`${this.fileAt(spaceId, id)}/content`);
    return res.ok ? ok(await res.text()) : httpError(res, 'Getting a file');
  }
  async dropFile(spaceId: string, id: string): Promise<Result<void>> {
    if (!FILE_ID.test(id)) return fail('invalid', 'Unsafe file ID.');
    const res = await this.f(this.fileAt(spaceId, id).replace(/:$/, ''), { method: 'DELETE', headers: { Authorization: `Bearer ${await this.getToken()}` } });
    return res.ok || res.status === 404 ? ok(undefined) : httpError(res, 'Deleting a file');
  }

  async listBatches(spaceId: string): Promise<Result<BatchRef[]>> {
    const r = await this.children(
      `${this.drive()}/items/${encodeURIComponent(spaceId)}/children?$select=id,name,file,lastModifiedBy&$top=999`,
      'Listing batches'
    );
    if (!r.ok) return r;
    const refs: BatchRef[] = [];
    for (const x of r.value) {
      const parsed = x.file ? parseBatchFileName(x.name ?? '') : null;
      const u = x.lastModifiedBy?.user;
      const author = u?.email || u?.id;
      if (!parsed || !author) continue;
      this.fileIds.set(`${spaceId}/${parsed.deviceId}/${parsed.seq}`, x.id);
      refs.push({ ...parsed, author });
    }
    return ok(refs);
  }

  async readBatch(spaceId: string, { deviceId, seq }: BatchRef): Promise<Result<unknown>> {
    const id = this.fileIds.get(`${spaceId}/${deviceId}/${seq}`);
    if (!id) return fail('not_found', 'Batch not listed yet.');
    const res = await this.get(`${this.drive()}/items/${encodeURIComponent(id)}/content`);
    if (!res.ok) return httpError(res, 'Reading a batch');
    try {
      return ok(JSON.parse(await res.text()));
    } catch {
      return ok(null);
    }
  }
}
