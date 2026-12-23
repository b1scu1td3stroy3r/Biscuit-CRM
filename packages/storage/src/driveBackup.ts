// packages/storage/src/driveBackup.ts
//
// Verified backups of the whole local workspace to the customer's own Google
// Drive.
//
// This is a stopgap until the provider-neutral sync described in
// docs/architecture.md exists. It does not sync anything between devices; it
// makes sure that clearing a browser no longer destroys a business's records.
//
// Rules (from docs/architecture.md, section 6):
//   - A backup only counts once it has been written AND read back from Drive
//     with a matching SHA-256. Nothing claims "backed up" before that.
//   - Secrets (tokens, API keys, S3 credentials) are never put in a backup.
//   - A backup read back from Drive is untrusted input and is validated before
//     anything is restored from it.

import { db } from './db';

export const BACKUP_FORMAT = 'biscuit-backup';
export const BACKUP_FORMAT_VERSION = 1;
export const BACKUP_FILE_PREFIX = 'biscuit_backup_';
export const DEFAULT_BACKUPS_KEPT = 5;
export const LAST_VERIFIED_KEY = 'biscuit_last_verified_backup';

const DRIVE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const MAX_BACKUP_BYTES = 200 * 1024 * 1024;
const MAX_DEPTH = 32;
const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Tables that hold secrets and must never leave the browser in a backup. */
export const EXCLUDED_TABLES = new Set(['cloudBackupConfig']);

/** settings rows whose key looks like a credential are left out too. */
const SECRET_SETTING = /credential|secret|token|api_?key|password/i;

/**
 * Business data that still lives in localStorage rather than IndexedDB (see
 * docs/inventory.md). This is an allowlist: tokens, sessions and API keys such
 * as biscuit_crm_mailchimp_key are deliberately absent.
 */
export const BACKED_UP_LOCAL_KEYS = [
  'biscuit_audit_logs',
  'biscuit_app_connectors',
  'biscuit_crm_credit_notes',
  'biscuit_crm_daily_shipping_costs',
  'biscuit_crm_dispatch_orders',
  'biscuit_crm_financial_transactions',
  'biscuit_crm_hmrc_settings',
  'biscuit_crm_inventory',
  'biscuit_crm_mailchimp_list',
  'biscuit_crm_procurement_pos',
  'biscuit_crm_procurement_quotes',
  'biscuit_crm_procurement_vendors',
  'biscuit_dept_ownership',
] as const;
const LOCAL_KEY_SET = new Set<string>(BACKED_UP_LOCAL_KEYS);

export interface BackupSnapshot {
  format: typeof BACKUP_FORMAT;
  formatVersion: number;
  createdAt: string;
  tables: Record<string, unknown[]>;
  local: Record<string, string>;
}

export interface VerifiedBackup {
  fileId: string;
  fileName: string;
  sha256: string;
  bytes: number;
  verifiedAt: string;
}

export interface DriveBackupFile {
  id: string;
  name: string;
  createdTime: string;
  sha256?: string;
}

export class BackupError extends Error {
  constructor(
    public readonly kind: 'verification_failed' | 'invalid_backup' | 'drive_error' | 'not_found',
    message: string
  ) {
    super(message);
    this.name = 'BackupError';
  }
}

type FetchLike = typeof fetch;

export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** Read every table (minus secrets) and the allowlisted localStorage keys. */
export async function buildSnapshot(): Promise<BackupSnapshot> {
  const tables: Record<string, unknown[]> = {};
  for (const table of db.tables) {
    if (EXCLUDED_TABLES.has(table.name)) continue;
    let rows = await table.toArray();
    if (table.name === 'settings') {
      rows = rows.filter((r: any) => !SECRET_SETTING.test(String(r?.key ?? '')));
    }
    tables[table.name] = rows;
  }

  const local: Record<string, string> = {};
  for (const key of BACKED_UP_LOCAL_KEYS) {
    const value = globalThis.localStorage?.getItem(key);
    if (value !== null && value !== undefined) local[key] = value;
  }

  return {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    createdAt: new Date().toISOString(),
    tables,
    local,
  };
}

function checkNoDangerousKeys(value: unknown, path: string, depth = 0): void {
  if (depth > MAX_DEPTH) {
    throw new BackupError('invalid_backup', `Backup is nested too deeply at ${path}.`);
  }
  if (Array.isArray(value)) {
    value.forEach((v, i) => checkNoDangerousKeys(v, `${path}[${i}]`, depth + 1));
    return;
  }
  if (value && typeof value === 'object') {
    for (const key of Object.keys(value)) {
      if (DANGEROUS_KEYS.has(key)) {
        throw new BackupError('invalid_backup', `Backup contains a forbidden key "${key}" at ${path}.`);
      }
      checkNoDangerousKeys((value as Record<string, unknown>)[key], `${path}.${key}`, depth + 1);
    }
  }
}

/**
 * Parse and validate a backup. Treats the text as untrusted: unknown tables,
 * excluded tables, unknown localStorage keys, non-object rows and prototype
 * keys are all rejected rather than silently dropped.
 */
export function parseSnapshot(text: string, knownTables?: Set<string>): BackupSnapshot {
  if (text.length > MAX_BACKUP_BYTES) {
    throw new BackupError('invalid_backup', 'Backup is larger than the 200 MB limit.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new BackupError('invalid_backup', 'Backup is not valid JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new BackupError('invalid_backup', 'Backup is not an object.');
  }
  const p = parsed as Record<string, unknown>;
  if (p.format !== BACKUP_FORMAT) {
    throw new BackupError('invalid_backup', 'This file is not a Biscuit backup.');
  }
  if (typeof p.formatVersion !== 'number' || p.formatVersion > BACKUP_FORMAT_VERSION) {
    throw new BackupError('invalid_backup', 'This backup was made by a newer version of Biscuit.');
  }
  if (!p.tables || typeof p.tables !== 'object' || Array.isArray(p.tables)) {
    throw new BackupError('invalid_backup', 'Backup has no tables.');
  }
  checkNoDangerousKeys(p.tables, 'tables');

  const allowed = knownTables ?? new Set(db.tables.map((t) => t.name));
  const tables: Record<string, unknown[]> = {};
  for (const [name, rows] of Object.entries(p.tables as Record<string, unknown>)) {
    if (EXCLUDED_TABLES.has(name) || !allowed.has(name)) {
      throw new BackupError('invalid_backup', `Backup contains an unexpected table "${name}".`);
    }
    if (!Array.isArray(rows) || rows.some((r) => !r || typeof r !== 'object' || Array.isArray(r))) {
      throw new BackupError('invalid_backup', `Table "${name}" is not a list of records.`);
    }
    tables[name] = rows;
  }

  const local: Record<string, string> = {};
  if (p.local !== undefined) {
    if (!p.local || typeof p.local !== 'object' || Array.isArray(p.local)) {
      throw new BackupError('invalid_backup', 'Backup has a malformed local section.');
    }
    for (const [key, value] of Object.entries(p.local as Record<string, unknown>)) {
      if (!LOCAL_KEY_SET.has(key) || typeof value !== 'string') {
        throw new BackupError('invalid_backup', `Backup contains an unexpected setting "${key}".`);
      }
      local[key] = value;
    }
  }

  return {
    format: BACKUP_FORMAT,
    formatVersion: p.formatVersion,
    createdAt: typeof p.createdAt === 'string' ? p.createdAt : '',
    tables,
    local,
  };
}

/**
 * Replace local data with a snapshot. All IndexedDB tables are swapped in one
 * transaction, so a failure part-way leaves the original data untouched.
 * Tables missing from the snapshot are left as they are.
 */
export async function restoreSnapshot(snapshot: BackupSnapshot): Promise<{ tables: number; rows: number }> {
  const targets = db.tables.filter((t) => snapshot.tables[t.name] !== undefined);
  let rows = 0;
  await db.transaction('rw', targets, async () => {
    for (const table of targets) {
      const data = snapshot.tables[table.name];
      await table.clear();
      if (data.length) await table.bulkPut(data as any[]);
      rows += data.length;
    }
  });
  for (const [key, value] of Object.entries(snapshot.local)) {
    globalThis.localStorage?.setItem(key, value);
  }
  return { tables: targets.length, rows };
}

/** Escape a value for a Drive search query: backslashes first, then single quotes. */
export function escapeDriveQuery(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function driveJson(res: Response, what: string) {
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new BackupError('drive_error', `${what} failed (${res.status}): ${body?.error?.message || res.statusText}`);
  }
  return res.json();
}

async function downloadText(token: string, fileId: string, f: FetchLike): Promise<string> {
  const res = await f(`${DRIVE}/files/${encodeURIComponent(fileId)}?alt=media`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new BackupError('drive_error', `Reading the backup back from Drive failed (${res.status}).`);
  return res.text();
}

/** Backups this app has written to the folder, newest first. */
export async function listDriveBackups(token: string, folderId: string, f: FetchLike = fetch): Promise<DriveBackupFile[]> {
  const q = `'${escapeDriveQuery(folderId)}' in parents and trashed = false and appProperties has { key='biscuitBackup' and value='1' }`;
  const url = `${DRIVE}/files?q=${encodeURIComponent(q)}&orderBy=createdTime desc&fields=files(id,name,createdTime,appProperties)&pageSize=100`;
  const data = await driveJson(await f(url, { headers: { Authorization: `Bearer ${token}` } }), 'Listing backups');
  return (data.files || []).map((x: any) => ({
    id: x.id,
    name: x.name,
    createdTime: x.createdTime,
    sha256: x.appProperties?.sha256,
  }));
}

export function getLastVerifiedBackup(): VerifiedBackup | null {
  try {
    const raw = globalThis.localStorage?.getItem(LAST_VERIFIED_KEY);
    return raw ? (JSON.parse(raw) as VerifiedBackup) : null;
  } catch {
    return null;
  }
}

/**
 * Write a full snapshot to Drive, read it back, and only then record it as the
 * last verified backup. Older backups beyond `keep` are moved to Drive's bin
 * (not deleted), and only after the new one has been verified.
 */
export async function backupToDrive(
  token: string,
  folderId: string,
  opts: { keep?: number; fetchImpl?: FetchLike; snapshot?: BackupSnapshot } = {}
): Promise<VerifiedBackup> {
  const f = opts.fetchImpl ?? fetch;
  const keep = Math.max(1, opts.keep ?? DEFAULT_BACKUPS_KEPT);
  const snapshot = opts.snapshot ?? (await buildSnapshot());
  const body = JSON.stringify(snapshot);
  const sha256 = await sha256Hex(body);
  const fileName = `${BACKUP_FILE_PREFIX}${snapshot.createdAt.replace(/[:.]/g, '-')}.json`;

  const boundary = `biscuit-${sha256.slice(0, 16)}`;
  const metadata = JSON.stringify({
    name: fileName,
    parents: [folderId],
    mimeType: 'application/json',
    appProperties: { biscuitBackup: '1', sha256, formatVersion: String(BACKUP_FORMAT_VERSION) },
  });
  const multipart =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n` +
    `--${boundary}\r\nContent-Type: application/json\r\n\r\n${body}\r\n--${boundary}--`;

  const created = await driveJson(
    await f(`${DRIVE_UPLOAD}/files?uploadType=multipart&fields=id`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': `multipart/related; boundary=${boundary}` },
      body: multipart,
    }),
    'Uploading the backup'
  );

  const readBack = await downloadText(token, created.id, f);
  if ((await sha256Hex(readBack)) !== sha256) {
    throw new BackupError('verification_failed', 'The backup read back from Drive did not match what was written. It has not been counted as a backup.');
  }

  const verified: VerifiedBackup = {
    fileId: created.id,
    fileName,
    sha256,
    bytes: new TextEncoder().encode(body).length,
    verifiedAt: new Date().toISOString(),
  };
  globalThis.localStorage?.setItem(LAST_VERIFIED_KEY, JSON.stringify(verified));

  // Prune only after verification, and only files this app created.
  try {
    const existing = await listDriveBackups(token, folderId, f);
    for (const old of existing.filter((x) => x.id !== created.id).slice(keep - 1)) {
      await f(`${DRIVE}/files/${encodeURIComponent(old.id)}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ trashed: true }),
      });
    }
  } catch (err) {
    console.warn('Old backups could not be tidied up:', err);
  }

  return verified;
}

/** Download the newest backup, check it against its recorded hash, and validate it. */
export async function fetchLatestBackup(
  token: string,
  folderId: string,
  f: FetchLike = fetch
): Promise<{ file: DriveBackupFile; snapshot: BackupSnapshot }> {
  const [latest] = await listDriveBackups(token, folderId, f);
  if (!latest) throw new BackupError('not_found', 'No Biscuit backups were found in your Drive folder.');
  const text = await downloadText(token, latest.id, f);
  if (!latest.sha256 || (await sha256Hex(text)) !== latest.sha256) {
    throw new BackupError('verification_failed', 'The newest backup does not match its recorded checksum, so it will not be restored.');
  }
  return { file: latest, snapshot: parseSnapshot(text) };
}

const AUTO_BACKUP_INTERVAL_MS = 10 * 60 * 1000;
const AUTO_BACKUP_RETRY_MS = 2 * 60 * 1000;
let lastAutoAttempt = 0;

/**
 * Back up at most every ten minutes, and wait two minutes after a failed
 * attempt so a broken connection does not trigger an upload on every sync.
 * Never throws; returns null when skipped or failed.
 */
export async function maybeAutoBackup(token: string, folderId: string): Promise<VerifiedBackup | null> {
  const last = getLastVerifiedBackup();
  if (last && Date.now() - Date.parse(last.verifiedAt) < AUTO_BACKUP_INTERVAL_MS) return null;
  if (Date.now() - lastAutoAttempt < AUTO_BACKUP_RETRY_MS) return null;
  lastAutoAttempt = Date.now();
  try {
    return await backupToDrive(token, folderId);
  } catch (err) {
    console.warn('Automatic Drive backup failed:', err);
    return null;
  }
}
