// packages/storage/src/sync/http.ts
//
// Turns provider HTTP responses into the contract's typed errors
// (docs/architecture.md, section 4), so the engine reacts the same way to
// Google and Microsoft.

import { fail, Result, StorageErrorKind } from '../contract/types';

export async function httpError<T = never>(res: Response, what: string): Promise<Result<T>> {
  const body: any = await res.json().catch(() => ({}));
  const message = body?.error?.message || body?.error_description || res.statusText || 'request failed';
  const retryAfter = Number(res.headers.get('retry-after'));
  const retryAfterMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : undefined;
  let kind: StorageErrorKind;
  if (res.status === 403 && /rate|quota|limit/i.test(JSON.stringify(body))) kind = 'quota';
  else if (res.status === 401 || res.status === 403) kind = 'permission_denied';
  else if (res.status === 404) kind = 'not_found';
  else if (res.status === 409 || res.status === 412) kind = 'conflict';
  else if (res.status === 429 || res.status === 507) kind = 'quota';
  // SharePoint also says "slow down" with a 503, and how long to wait.
  else if (res.status === 503 && retryAfterMs) kind = 'quota';
  else if (res.status >= 500) kind = 'provider_outage';
  else kind = 'invalid';
  return fail(kind, `${what}: ${message} (${res.status})`, {
    retryAfterMs: retryAfterMs ?? (kind === 'quota' || kind === 'provider_outage' ? 5000 : undefined),
  });
}

/** Batch files are named changes_<device>_<number>.json. */
export const batchFileName = (deviceId: string, seq: number) => `changes_${deviceId}_${String(seq).padStart(9, '0')}.json`;
const BATCH_NAME = /^changes_([A-Za-z0-9-]{1,64})_(\d{9})\.json$/;
export function parseBatchFileName(name: string): { deviceId: string; seq: number } | null {
  const m = BATCH_NAME.exec(name);
  return m ? { deviceId: m[1], seq: Number(m[2]) } : null;
}

/** Summaries are named summary_<device>_<up to>_<part>_<parts>.json. */
export const summaryFileName = (s: { deviceId: string; upTo: number; part: number; parts: number }) => `summary_${s.deviceId}_${String(s.upTo).padStart(9, '0')}_${s.part}_${s.parts}.json`;
const SUMMARY_NAME = /^summary_([A-Za-z0-9-]{1,64})_(\d{9})_(\d{1,4})_(\d{1,4})\.json$/;
export function parseSummaryFileName(name: string): { deviceId: string; upTo: number; part: number; parts: number } | null {
  const m = SUMMARY_NAME.exec(name);
  return m && Number(m[2]) > 0 && Number(m[3]) > 0 && Number(m[3]) <= Number(m[4]) ? { deviceId: m[1], upTo: Number(m[2]), part: Number(m[3]), parts: Number(m[4]) } : null;
}

/** Device IDs end up in file names and queries, so only safe characters are allowed. */
export const safeDeviceId = (id: string) => /^[A-Za-z0-9-]{1,64}$/.test(id);

/**
 * The browser's fetch, safe to keep on an object. Calling `this.f(url)` when f is
 * window.fetch itself throws "Illegal invocation", because fetch must be called on window.
 */
export const plainFetch: typeof fetch = (input, init) => fetch(input, init);
