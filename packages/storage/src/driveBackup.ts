// packages/storage/src/driveBackup.ts
//
// Verified backups of the whole local workspace to the customer's own cloud:
// Google Drive or Microsoft OneDrive (Biscuit's app folder).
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
//   - If the person has turned encryption on (backupLock.ts), a readable backup is
//     never written: with no usable key, backing up fails instead.

import { forBackup } from './boardPicStore';
import { API_DONE, API_SETTING } from './apiDesk';
import { WEBHOOK_KEYS } from './webhooks';
import { isSample, loadedCompany, workspaceIsCurrent } from './workspace';
import { backupPrefix, isOurBackup, readBackupName } from './backupNames';
import { migrateLegacyRecords, RECORD_TABLES } from './recordTables';
import { reloadLocalDocs } from './localDocs';
import { db } from './db';
import { inMoney, MONEY_TABLES } from './inMoney';
import { LOCK_BEHIND, LOCK_GROUPS } from './locks';
import { BackupError, isSealed, LOCK_SETTING, openSealed, savedBackupLock, sealBackup } from './backupLock';

export const BACKUP_FORMAT = 'biscuit-backup';
export const BACKUP_FORMAT_VERSION = 1;
export const DEFAULT_BACKUPS_KEPT = 5;
export type BackupProvider = 'google' | 'microsoft' | 'folder' | 'webdav';
export const LAST_VERIFIED_KEY = 'biscuit_last_verified_backup';
const lastVerifiedKey = (p: BackupProvider) => (p === 'google' ? LAST_VERIFIED_KEY : `${LAST_VERIFIED_KEY}_${p}`);

const DRIVE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const GRAPH = 'https://graph.microsoft.com/v1.0';
const MAX_BACKUP_BYTES = 200 * 1024 * 1024;
const MAX_DEPTH = 32;
const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Tables that hold secrets and must never leave the browser in a backup. */
// syncState is this device's sync identity and position; restoring it elsewhere would clash.
// chatRooms holds the keys to private channels, which would open the sealed messages in the same backup.
// The files sent with messages are in the shared space already, and could be hundreds of megabytes. Call
// signals mean nothing later, and chatShared holds the team's key to its relay.
export const EXCLUDED_TABLES = new Set(['cloudBackupConfig', 'syncState', 'chatRooms', 'chatFiles', 'chatSignals', 'chatShared', 'customerMail']);

/** settings rows whose key looks like a credential are left out too. */
const SECRET_SETTING = /credential|secret|token|api_?key|password/i;

/**
 * Settings that only mean something on this device: its signing and backup keys
 * (which can't be exported, so a backup would hold dead copies) and the folders it
 * may open, and the keys to locked details. Left out of backups, and kept through a restore.
 */
export const DEVICE_SETTINGS = new Set(['biscuit_device_signing_key', LOCK_SETTING, 'biscuit_backup_folder', 'biscuit_team_folder', 'biscuit_storage_folder', 'biscuit_statement_folder', 'biscuit_statement_files', WEBHOOK_KEYS, API_SETTING, API_DONE, 'biscuit_mailbox', 'biscuit_chat_bot_keys', 'biscuit_chat_key', 'biscuit_chat_checked', 'biscuit_chat_team', 'biscuit_chat_seen', 'biscuit_chat_tell', LOCK_GROUPS, LOCK_BEHIND]);

/**
 * Business data that still lives in localStorage rather than IndexedDB (see
 * docs/inventory.md). This is an allowlist: tokens, sessions and API keys such
 * as biscuit_crm_mailchimp_key are deliberately absent.
 */
export const BACKED_UP_LOCAL_KEYS = [
  'biscuit_audit_logs',
  'biscuit_app_connectors',
  'biscuit_crm_hmrc_settings',
  'biscuit_crm_inventory',
  'biscuit_crm_mailchimp_list',
  'biscuit_dept_ownership',
] as const;
// Older backups also carry record lists that now have their own tables; restoring moves them in.
const LOCAL_KEY_SET = new Set<string>([...BACKED_UP_LOCAL_KEYS, ...Object.values(RECORD_TABLES)]);

export interface BackupSnapshot {
  format: typeof BACKUP_FORMAT;
  formatVersion: number;
  createdAt: string;
  tables: Record<string, unknown[]>;
  local: Record<string, string>;
}

export interface VerifiedBackup {
  provider?: BackupProvider;
  fileId: string;
  fileName: string;
  sha256: string;
  bytes: number;
  verifiedAt: string;
  /** How many business records it held, to notice when a browser has lost most of them. */
  records?: number;
  encrypted?: boolean;
}

export interface DriveBackupFile {
  id: string;
  name: string;
  createdTime: string;
  sha256?: string;
}

export { BackupError };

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
      rows = rows.filter((r: any) => !SECRET_SETTING.test(String(r?.key ?? '')) && !DEVICE_SETTINGS.has(r?.key));
    }
    if (table.name === 'boardPics') rows = forBackup(rows);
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

// Tables Biscuit fills in by itself. A browser with only these has no business data in it.
const HOUSEKEEPING = new Set(['settings', 'localDocs', 'newsFeed', 'auditLogs', 'templates', 'outbox', 'mutationLog', 'employees', 'quickUses']);

/** Business records in a snapshot. The person's own roster entry doesn't count. */
export function businessRecords(s: BackupSnapshot): number {
  let n = Math.max(0, (s.tables.employees?.length ?? 0) - 1);
  for (const [name, rows] of Object.entries(s.tables)) if (!HOUSEKEEPING.has(name)) n += rows.length;
  return n;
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
    throw new BackupError('invalid_backup', 'This file is not a Biscuit CRM backup.');
  }
  if (typeof p.formatVersion !== 'number' || p.formatVersion > BACKUP_FORMAT_VERSION) {
    throw new BackupError('invalid_backup', 'This backup was made by a newer version of Biscuit CRM.');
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
 * Tables missing from the snapshot are left as they are. So are the books, if
 * the team keeps them where this computer can't open them: a backup from before
 * that would bring them back.
 */
export async function restoreSnapshot(snapshot: BackupSnapshot): Promise<{ tables: number; rows: number; switchedOff: boolean }> {
  const targets = db.tables.filter((t) => snapshot.tables[t.name] !== undefined && !(inMoney() && MONEY_TABLES.includes(t.name)));
  let rows = 0, switchedOff = false;
  await db.transaction('rw', [...new Set([...targets, db.automations, db.automationRuns, db.webhooks, db.webhookSends, db.settings])], async () => {
    for (const table of targets) {
      let data = snapshot.tables[table.name];
      if (table.name === 'settings') {
        const own = (await table.toArray()).filter((r: any) => DEVICE_SETTINGS.has(r?.key));
        data = [...data.filter((r: any) => !DEVICE_SETTINGS.has(r?.key)), ...own];
      }
      await table.clear();
      if (data.length) await table.bulkPut(data as any[]);
      rows += data.length;
    }
    // The backup is behind what has been sent since, so automations would email people again. A person switches them back on.
    const at = new Date().toISOString();
    const rules = (await db.settings.where('key').equals('biscuit_board_rules').toArray()).flatMap((r: any) => (Array.isArray(r.value) ? r.value : []));
    switchedOff = [...(await db.automations.toArray()), ...(await db.webhooks.toArray()), ...rules].some((x: any) => x?.enabled);
    await db.automations.toCollection().modify({ enabled: false, held: [] });
    await db.settings.where('key').equals('biscuit_board_rules').modify((r: any) => { if (Array.isArray(r.value)) r.value = r.value.map((x: any) => (x && typeof x === 'object' ? { ...x, enabled: false, held: [] } : x)); });
    await db.webhooks.toCollection().modify({ enabled: false, stopped: 'Switched off because a backup was restored. Switch it on when you’re ready.' });
    await db.webhookSends.where('status').anyOf('waiting', 'sending', 'held').modify({ status: 'failed', result: 'Not sent: a backup was restored' });
    await db.automationRuns.where('status').anyOf('waiting', 'working', 'review').modify((r) => {
      r.status = 'stopped';
      r.log = [...(r.log || []), { at, text: 'Stopped: a backup was restored' }];
    });
  });
  // Older backups carry these in a separate section from when they lived in
  // localStorage; they now belong in the localDocs table.
  if (!snapshot.tables.localDocs) {
    for (const [key, value] of Object.entries(snapshot.local)) {
      await db.localDocs.put({ key, value, updatedAt: snapshot.createdAt || new Date().toISOString() });
    }
  }
  // Older backups hold some records as JSON blocks; move them into their tables.
  await reloadLocalDocs();
  await migrateLegacyRecords();
  return { tables: targets.length, rows, switchedOff };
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

/** One cloud destination for backups. Each provider stores the checksum its own way. */
export interface BackupTarget {
  provider: BackupProvider;
  label: string;
  upload(fileName: string, body: string, sha256: string): Promise<{ id: string }>;
  download(id: string): Promise<string>;
  /** Backups of the company this page has open, newest first. Never another company's. */
  list(): Promise<DriveBackupFile[]>;
  /** The names of every later company's backups here, to find a company to open on a new computer. */
  companyFiles(): Promise<string[]>;
  /** Move to the provider's bin rather than deleting outright. */
  bin(id: string): Promise<void>;
}

/** Google Drive: the checksum is stored in the file's appProperties. */
export function googleDriveTarget(token: string, folderId: string, f: FetchLike = fetch): BackupTarget {
  const auth = { Authorization: `Bearer ${token}` };
  const company = loadedCompany();
  return {
    provider: 'google',
    label: 'Google Drive',
    async upload(fileName, body, sha256) {
      const boundary = `biscuit-${sha256.slice(0, 16)}`;
      const metadata = JSON.stringify({
        name: fileName,
        parents: [folderId],
        mimeType: 'application/json',
        // Older copies of Biscuit look for biscuitBackup, so another company's mustn't have it.
        appProperties: { ...(company ? { biscuitCompany: company } : { biscuitBackup: '1' }), sha256, formatVersion: String(BACKUP_FORMAT_VERSION) },
      });
      const multipart =
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n` +
        `--${boundary}\r\nContent-Type: application/json\r\n\r\n${body}\r\n--${boundary}--`;
      return driveJson(
        await f(`${DRIVE_UPLOAD}/files?uploadType=multipart&fields=id`, {
          method: 'POST',
          headers: { ...auth, 'Content-Type': `multipart/related; boundary=${boundary}` },
          body: multipart,
        }),
        'Uploading the backup'
      );
    },
    async download(id) {
      const res = await f(`${DRIVE}/files/${encodeURIComponent(id)}?alt=media`, { headers: auth });
      if (!res.ok) throw new BackupError('drive_error', `Reading the backup back from Drive failed (${res.status}).`);
      return res.text();
    },
    async list() {
      const q = `'${escapeDriveQuery(folderId)}' in parents and trashed = false and appProperties has { ${company ? `key='biscuitCompany' and value='${company}'` : `key='biscuitBackup' and value='1'`} }`;
      const url = `${DRIVE}/files?q=${encodeURIComponent(q)}&orderBy=createdTime desc&fields=files(id,name,createdTime,appProperties)&pageSize=100`;
      const data = await driveJson(await f(url, { headers: auth }), 'Listing backups');
      return (data.files || []).map((x: any) => ({ id: x.id, name: x.name, createdTime: x.createdTime, sha256: x.appProperties?.sha256 }));
    },
    async companyFiles() {
      const q = `'${escapeDriveQuery(folderId)}' in parents and trashed = false and name contains 'biscuit_company_'`;
      const names: string[] = [];
      let page = '';
      do {
        const data = await driveJson(await f(`${DRIVE}/files?q=${encodeURIComponent(q)}&fields=nextPageToken,files(name)&pageSize=1000${page && `&pageToken=${encodeURIComponent(page)}`}`, { headers: auth }), 'Looking for your companies');
        for (const x of data.files || []) if (readBackupName(x.name)?.company) names.push(x.name);
        page = data.nextPageToken || '';
      } while (page);
      return names;
    },
    async bin(id) {
      await f(`${DRIVE}/files/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ trashed: true }),
      });
    },
  };
}

/** Encrypted backups say so in their name, so a list can show which are readable without opening them all. */
const ENCRYPTED_NAME = /Z-encrypted(_[0-9a-f]{64})?\.json$/;
export const isEncryptedFile = (f: Pick<DriveBackupFile, 'name'>) => ENCRYPTED_NAME.test(f.name);

const ONEDRIVE_NAME = /^biscuit_(?:company_[0-9a-f]{12}_[a-z0-9-]*_)?backup_.+_([0-9a-f]{64})\.json$/;

/**
 * Microsoft OneDrive, in Biscuit's app folder (Apps/<app name>), the only place
 * the Files.ReadWrite.AppFolder permission reaches. OneDrive has no custom file
 * properties, so the checksum is part of the file name.
 */
export function oneDriveTarget(token: string, f: FetchLike = fetch): BackupTarget {
  const auth = { Authorization: `Bearer ${token}` };
  const company = loadedCompany();
  const all = async () => {
    const files: DriveBackupFile[] = [];
    let url: string | undefined = `${GRAPH}/me/drive/special/approot/children?$select=id,name,createdDateTime,file&$top=200`;
    while (url) {
      const data: any = await driveJson(await f(url, { headers: auth }), 'Listing OneDrive backups');
      for (const x of data.value || []) {
        const m = ONEDRIVE_NAME.exec(x.name || '');
        if (m && x.file) files.push({ id: x.id, name: x.name, createdTime: x.createdDateTime, sha256: m[1] });
      }
      url = data['@odata.nextLink'];
    }
    return files.sort((a, b) => b.createdTime.localeCompare(a.createdTime));
  };
  return {
    provider: 'microsoft',
    label: 'OneDrive',
    async upload(fileName, body, sha256) {
      const name = fileName.replace(/\.json$/, `_${sha256}.json`);
      // Simple upload handles up to 250 MB; backups are capped at 200 MB.
      return driveJson(
        await f(`${GRAPH}/me/drive/special/approot:/${encodeURIComponent(name)}:/content?@microsoft.graph.conflictBehavior=fail`, {
          method: 'PUT',
          headers: { ...auth, 'Content-Type': 'application/json' },
          body,
        }),
        'Uploading the backup to OneDrive'
      );
    },
    async download(id) {
      const res = await f(`${GRAPH}/me/drive/items/${encodeURIComponent(id)}/content`, { headers: auth });
      if (!res.ok) throw new BackupError('drive_error', `Reading the backup back from OneDrive failed (${res.status}).`);
      return res.text();
    },
    list: async () => (await all()).filter((x) => isOurBackup(x.name, company)),
    companyFiles: async () => (await all()).map((x) => x.name).filter((n) => !!readBackupName(n)?.company),
    async bin(id) {
      // Deleted OneDrive items go to the recycle bin.
      await f(`${GRAPH}/me/drive/items/${encodeURIComponent(id)}`, { method: 'DELETE', headers: auth });
    },
  };
}

/** Backups this app has written to the Google Drive folder, newest first. */
export async function listDriveBackups(token: string, folderId: string, f: FetchLike = fetch): Promise<DriveBackupFile[]> {
  return googleDriveTarget(token, folderId, f).list();
}

export function getLastVerifiedBackup(provider: BackupProvider = 'google'): VerifiedBackup | null {
  const read = (key: string): VerifiedBackup | null => {
    try {
      const v = JSON.parse(globalThis.localStorage?.getItem(key) || 'null') as VerifiedBackup | null;
      // OneDrive, folder and own-server backups used to share one record, so check whose it is.
      return v && (v.provider ?? provider) === provider ? v : null;
    } catch {
      return null;
    }
  };
  return read(lastVerifiedKey(provider)) ?? (provider === 'folder' || provider === 'webdav' ? read(lastVerifiedKey('microsoft')) : null);
}

/** The newest verified backup anywhere: Google Drive, OneDrive, a folder or your own server. */
export function newestVerifiedBackup(): VerifiedBackup | null {
  const all = (['google', 'microsoft', 'folder', 'webdav'] as const).map(getLastVerifiedBackup).filter((v): v is VerifiedBackup => !!v);
  return all.sort((a, b) => b.verifiedAt.localeCompare(a.verifiedAt))[0] ?? null;
}

/**
 * What the Backups button says. 'ok' only if a backup made here in the last week has been read back
 * and checked. With no connection it can't look for one to restore, so finding none proves nothing.
 */
export function backupLight(now = Date.now()): 'restore' | 'none' | 'old' | 'ok' {
  if (backupOffers().length) return 'restore';
  const newest = newestVerifiedBackup();
  if (!newest) return 'none';
  return now - Date.parse(newest.verifiedAt) <= BACKUP_OLD_MS ? 'ok' : 'old'; // a date that can't be read counts as old
}
const BACKUP_OLD_MS = 7 * 24 * 60 * 60_000;

/** After choosing a different folder or server: nothing has been backed up there yet. */
export function forgetLastVerified(provider: BackupProvider) {
  if (getLastVerifiedBackup(provider)) for (const p of [provider, 'microsoft'] as const) {
    if (p === provider || !getLastVerifiedBackup('microsoft')) globalThis.localStorage?.removeItem(lastVerifiedKey(p));
  }
  offers.delete(provider);
  lastAutoAttempt[provider] = 0;
}

const DAILY_BACKUPS_KEPT = 14;

/**
 * Which older backups can go: all but the newest few and the last one from each
 * of the past 14 days they were made on. Without the daily ones, an hour of bad
 * backups would push out every good one.
 */
export function backupsToBin(files: DriveBackupFile[], keep: number): DriveBackupFile[] {
  const days = new Set<string>();
  return [...files].sort((a, b) => b.createdTime.localeCompare(a.createdTime)).filter((f, i) => {
    const day = f.createdTime.slice(0, 10);
    const lastOfDay = !days.has(day);
    days.add(day);
    return i >= keep && !(lastOfDay && days.size <= DAILY_BACKUPS_KEPT);
  });
}

/** A backup as it goes to storage or a download: encrypted if that's on. */
async function writeBackupFile(snapshot: BackupSnapshot, lock: Awaited<ReturnType<typeof savedBackupLock>>): Promise<{ name: string; body: string }> {
  const plain = JSON.stringify(snapshot);
  return { name: `${backupPrefix()}${snapshot.createdAt.replace(/[:.]/g, '-')}${lock ? '-encrypted' : ''}.json`, body: lock ? await sealBackup(plain, lock) : plain };
}

/** What's in this browser, as a file to download. It can be restored from the Backups panel. */
export async function backupFile(): Promise<{ name: string; body: string }> {
  const lock = await savedBackupLock();
  return writeBackupFile(await buildSnapshot(), lock);
}

/**
 * Write a full snapshot, read it back, and only then record it as the last
 * verified backup. Older backups beyond `keep` go to the provider's bin, and
 * only after the new one has been verified.
 */
export async function backupTo(
  target: BackupTarget,
  opts: { keep?: number; snapshot?: BackupSnapshot } = {}
): Promise<VerifiedBackup> {
  if (isSample()) throw new BackupError('drive_error', 'This is the sample business, so there’s nothing to back up. Start with your own business first.');
  const keep = Math.max(1, opts.keep ?? DEFAULT_BACKUPS_KEPT);
  // Another tab may have signed someone else in: this page's data must not go to their cloud.
  const stillOurs = () => { if (!workspaceIsCurrent()) throw new BackupError('drive_error', 'Someone else has signed in to Biscuit CRM in this browser. Reload the page.'); };
  stillOurs();
  const lock = await savedBackupLock();
  if (!lock && !getLastVerifiedBackup(target.provider) && (await target.list()).some(isEncryptedFile)) {
    throw new BackupError('locked', `The backups in ${target.label} are encrypted, but this browser isn’t set up for that, so nothing was backed up. Restore one, or turn on encryption here first.`);
  }
  const snapshot = opts.snapshot ?? (await buildSnapshot());
  const { name: fileName, body } = await writeBackupFile(snapshot, lock);
  const sha256 = await sha256Hex(body);

  stillOurs();
  const created = await target.upload(fileName, body, sha256);
  const readBack = await target.download(created.id);
  if ((await sha256Hex(readBack)) !== sha256) {
    throw new BackupError('verification_failed', `The backup read back from ${target.label} did not match what was written. It has not been counted as a backup.`);
  }

  const verified: VerifiedBackup = {
    provider: target.provider,
    fileId: created.id,
    fileName,
    sha256,
    bytes: new TextEncoder().encode(body).length,
    verifiedAt: new Date().toISOString(),
    records: businessRecords(snapshot),
    encrypted: !!lock,
  };
  offers.delete(target.provider);
  globalThis.localStorage?.setItem(lastVerifiedKey(target.provider), JSON.stringify(verified));

  try {
    const existing = await target.list();
    for (const old of backupsToBin(existing.filter((x) => x.id !== created.id), keep - 1)) await target.bin(old.id);
  } catch (err) {
    console.warn('Old backups could not be tidied up:', err);
  }
  return verified;
}

/** Google Drive backup (kept for existing callers). */
export function backupToDrive(
  token: string,
  folderId: string,
  opts: { keep?: number; fetchImpl?: FetchLike; snapshot?: BackupSnapshot } = {}
): Promise<VerifiedBackup> {
  return backupTo(googleDriveTarget(token, folderId, opts.fetchImpl), opts);
}

export interface OpenedBackup {
  snapshot: BackupSnapshot;
  encrypted: boolean;
  /** After restoring: carry on encrypting here with the same passphrase. */
  adopt(): Promise<void>;
}

/** Opens and validates a backup's text. Throws 'locked' if it's encrypted and there's no passphrase, or the wrong one. */
export async function openBackup(name: string, text: string, secret?: string): Promise<OpenedBackup> {
  if (!isSealed(text)) {
    if (isEncryptedFile({ name })) throw new BackupError('verification_failed', 'This file is named as an encrypted backup but isn’t one, so someone may have swapped it. It will not be restored.');
    return { snapshot: parseSnapshot(fromOldExport(text)), encrypted: false, adopt: async () => {} };
  }
  if (!secret) throw new BackupError('locked', 'This backup is encrypted. Enter its passphrase or recovery key.');
  const { plain, adopt } = await openSealed(text, secret);
  return { snapshot: parseSnapshot(plain), encrypted: true, adopt };
}

/** Downloads made before 27 December 2026 had a layout of their own, and held tables a backup leaves out. */
function fromOldExport(text: string): string {
  if (!/^\s*\{\s*"meta"/.test(text.slice(0, 100))) return text;
  let old: any;
  try { old = JSON.parse(text); } catch { return text; }
  if (old?.meta?.app !== 'Biscuit CRM' || !old.data || typeof old.data !== 'object') return text;
  const tables = Object.fromEntries(Object.entries(old.data as Record<string, unknown>).filter(([t]) => !EXCLUDED_TABLES.has(t)));
  if (Array.isArray(tables.settings)) tables.settings = tables.settings.filter((r: any) => !SECRET_SETTING.test(String(r?.key ?? '')));
  return JSON.stringify({ format: BACKUP_FORMAT, formatVersion: BACKUP_FORMAT_VERSION, createdAt: String(old.meta.exportedAt || ''), tables, local: {} });
}

/** Download one backup, check it against its recorded checksum, and validate it. */
export async function fetchBackup(target: BackupTarget, file: DriveBackupFile, secret?: string): Promise<{ file: DriveBackupFile } & OpenedBackup> {
  if (isEncryptedFile(file) && !secret) throw new BackupError('locked', 'This backup is encrypted. Enter its passphrase or recovery key.');
  const text = await target.download(file.id);
  if (!file.sha256 || (await sha256Hex(text)) !== file.sha256) {
    throw new BackupError('verification_failed', 'This backup does not match its recorded checksum, so it will not be restored.');
  }
  return { file, ...(await openBackup(file.name, text, secret)) };
}

/**
 * Moves the readable backups to the bin, once an encrypted one made here has
 * been checked and is still there. Returns how many went and how many wouldn't.
 */
export async function binReadableBackups(target: BackupTarget): Promise<{ moved: number; left: number }> {
  const last = getLastVerifiedBackup(target.provider);
  const files = await target.list();
  if (!last?.encrypted || !files.some((f) => f.id === last.fileId && isEncryptedFile(f))) {
    throw new BackupError('locked', `Make an encrypted backup to ${target.label} first. Biscuit CRM won’t remove the readable ones until there is one.`);
  }
  const readable = files.filter((f) => !isEncryptedFile(f));
  for (const f of readable) await target.bin(f.id);
  const left = (await target.list()).filter((f) => !isEncryptedFile(f)).length;
  return { moved: readable.length - left, left };
}

/** The newest backup, checked and validated. */
export async function fetchLatestFrom(target: BackupTarget, secret?: string): Promise<{ file: DriveBackupFile } & OpenedBackup> {
  const [latest] = await target.list();
  if (!latest) throw new BackupError('not_found', `No Biscuit CRM backups were found in ${target.label}.`);
  return fetchBackup(target, latest, secret);
}

/** After restoring, this browser holds that backup's data, so automatic backups can carry on from it. */
export function markRestored(provider: BackupProvider, file: DriveBackupFile, snapshot: BackupSnapshot) {
  const v: VerifiedBackup = { provider, fileId: file.id, fileName: file.name, sha256: file.sha256 || '', bytes: 0, verifiedAt: file.createdTime, records: businessRecords(snapshot), encrypted: isEncryptedFile(file) };
  offers.delete(provider);
  globalThis.localStorage?.setItem(lastVerifiedKey(provider), JSON.stringify(v));
}

/** A cloud backup this browser's data doesn't come from. Automatic backups wait until the person restores it or backs up themselves. */
export interface BackupOffer {
  provider: BackupProvider;
  label: string;
  file: DriveBackupFile;
}
const offers = new Map<BackupProvider, BackupOffer>();
export const BACKUP_OFFER_EVENT = 'biscuit:backup-found';
export const backupOffers = (): BackupOffer[] => [...offers.values()];

/** A new, cleared or mostly emptied browser: is there a backup it should get its data from? */
export async function findCloudBackup(target: BackupTarget, snapshot?: BackupSnapshot): Promise<BackupOffer | null> {
  const last = getLastVerifiedBackup(target.provider);
  const here = businessRecords(snapshot ?? (await buildSnapshot()));
  const lostMost = (last?.records ?? 0) >= 10 && here < last!.records! / 2;
  if (last && here > 0 && !lostMost) return null;
  const [file] = await target.list();
  if (!file) return null;
  const offer: BackupOffer = { provider: target.provider, label: target.label, file };
  offers.set(target.provider, offer);
  globalThis.dispatchEvent?.(new Event(BACKUP_OFFER_EVENT));
  return offer;
}

export function fetchLatestBackup(token: string, folderId: string, f: FetchLike = fetch) {
  return fetchLatestFrom(googleDriveTarget(token, folderId, f));
}

const AUTO_BACKUP_INTERVAL_MS = 10 * 60 * 1000;
const AUTO_BACKUP_RETRY_MS = 2 * 60 * 1000;
const lastAutoAttempt: Record<BackupProvider, number> = { google: 0, microsoft: 0, folder: 0, webdav: 0 };

/**
 * Back up at most every ten minutes per provider, and wait two minutes after a
 * failed attempt so a broken connection does not trigger an upload on every
 * sync. Skipped when this browser is empty, or the cloud has a backup it hasn't
 * been restored from. Never throws; returns null when skipped or failed.
 */
export async function maybeAutoBackupTo(target: BackupTarget): Promise<VerifiedBackup | null> {
  const last = getLastVerifiedBackup(target.provider);
  if (last && Date.now() - Date.parse(last.verifiedAt) < AUTO_BACKUP_INTERVAL_MS) return null;
  if (Date.now() - lastAutoAttempt[target.provider] < AUTO_BACKUP_RETRY_MS) return null;
  lastAutoAttempt[target.provider] = Date.now();
  try {
    const snapshot = await buildSnapshot();
    // Never let a new or cleared browser's data become the newest backup.
    if ((await findCloudBackup(target, snapshot)) || businessRecords(snapshot) === 0) return null;
    return await backupTo(target, { snapshot });
  } catch (err) {
    console.warn(`Automatic ${target.label} backup failed:`, err);
    return null;
  }
}

export function maybeAutoBackup(token: string, folderId: string): Promise<VerifiedBackup | null> {
  return maybeAutoBackupTo(googleDriveTarget(token, folderId));
}
