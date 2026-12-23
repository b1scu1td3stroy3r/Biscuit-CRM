// packages/storage/src/sync/teamSync.ts
//
// Runs team sync in the app: settings, the saved engine state, a background
// run every minute while switched on, and conflict resolution. Off by default
// until it has been tested on real two-person Google Workspace and Microsoft
// 365 accounts (docs/sync-and-access.md).
//
// Contacts are synced first; other tables follow once this has proven itself.

import { db, Contact } from '../db';
import { getGoogleAccessToken } from '../googleSession';
import { getMicrosoftAccessToken } from '../microsoftSync';
import { newRecordId } from '../contract/ids';
import { newSyncState, SyncEngine, SyncState } from './engine';
import { GoogleDriveStore } from './googleDriveStore';
import { SharePointStore } from './sharePointStore';
import type { ChangeLogStore, SpaceInfo, SyncedRecord } from './types';
import type { Result } from '../contract/types';
import { BridgeMeta, ContactSyncResult, LocalContacts, runContactSync } from './contactBridge';

export interface TeamSyncSettings {
  enabled: boolean;
  provider: 'google' | 'microsoft';
  /** SharePoint only: the Graph site ID. */
  siteId?: string;
  /** The space (shared folder) contacts sync through. */
  spaceId: string;
  spaceName: string;
  /** Shown to teammates as who made a change. */
  actor?: string;
}

const SETTINGS_KEY = 'biscuit_team_sync';
const RUN_EVERY_MS = 60_000;

export function loadTeamSyncSettings(): TeamSyncSettings | null {
  try {
    const s = JSON.parse(globalThis.localStorage?.getItem(SETTINGS_KEY) || 'null');
    return s && s.provider && s.spaceId ? s : null;
  } catch {
    return null;
  }
}

export function saveTeamSyncSettings(s: TeamSyncSettings | null) {
  if (s) globalThis.localStorage?.setItem(SETTINGS_KEY, JSON.stringify(s));
  else globalThis.localStorage?.removeItem(SETTINGS_KEY);
  restartTeamSync();
}

export type StoreWithSpaces = ChangeLogStore & { createSpace(name: string): Promise<Result<SpaceInfo>> };

export function storeFor(s: Pick<TeamSyncSettings, 'provider' | 'siteId'>): StoreWithSpaces {
  if (s.provider === 'google') return new GoogleDriveStore(getGoogleAccessToken);
  if (!s.siteId) throw new Error('Choose a SharePoint site first.');
  return new SharePointStore(s.siteId, getMicrosoftAccessToken);
}

/** Turns a SharePoint site address (https://contoso.sharepoint.com/sites/Sales) into its Graph site ID. */
export async function resolveSharePointSite(siteUrl: string, fetchImpl: typeof fetch = fetch): Promise<{ id: string; name: string }> {
  let u: URL;
  try {
    u = new URL(siteUrl.trim());
  } catch {
    throw new Error('Paste the full site address, e.g. https://yourcompany.sharepoint.com/sites/Sales');
  }
  if (u.protocol !== 'https:' || !/\.sharepoint\.com$/i.test(u.hostname)) throw new Error('That is not a SharePoint site address.');
  const path = u.pathname.replace(/\/+$/, '');
  const res = await fetchImpl(`https://graph.microsoft.com/v1.0/sites/${u.hostname}:${path || '/'}?$select=id,displayName`, {
    headers: { Authorization: `Bearer ${await getMicrosoftAccessToken()}` },
  });
  if (res.status === 403) throw new Error('Biscuit does not have access to SharePoint sites yet. An admin needs to grant the Sites permission first.');
  if (!res.ok) throw new Error(`SharePoint could not find that site (${res.status}).`);
  const d = await res.json();
  return { id: d.id, name: d.displayName };
}

// ---- saved state ----

interface Saved {
  engine: SyncState;
  meta: BridgeMeta;
}

const stateKey = (s: TeamSyncSettings) => `team:${s.provider}:${s.siteId || 'drive'}:${s.spaceId}`;

async function loadSaved(s: TeamSyncSettings): Promise<Saved> {
  const row = await db.syncState.get(stateKey(s));
  if (row?.value) return row.value as Saved;
  return { engine: newSyncState(newRecordId(), s.actor), meta: { known: {} } };
}

async function save(s: TeamSyncSettings, saved: Saved) {
  await db.syncState.put({ key: stateKey(s), value: saved, updatedAt: new Date().toISOString() });
}

const dexieContacts: LocalContacts = {
  all: () => db.contacts.toArray(),
  add: (c: Contact) => db.contacts.add(c) as Promise<number>,
  update: async (id, changes) => {
    await db.contacts.update(id, changes);
  },
  remove: async (id) => {
    await db.contacts.delete(id);
  },
};

// ---- status ----

export interface TeamSyncStatus {
  running: boolean;
  lastRunAt: string | null;
  lastResult: { recorded: number; added: number; updated: number; removed: number; pushed: number } | null;
  error: string | null;
  conflicts: SyncedRecord[];
}

let status: TeamSyncStatus = { running: false, lastRunAt: null, lastResult: null, error: null, conflicts: [] };
const listeners = new Set<(s: TeamSyncStatus) => void>();
const emit = (patch: Partial<TeamSyncStatus>) => {
  status = { ...status, ...patch };
  listeners.forEach((l) => l(status));
};
export const teamSyncStatus = () => status;
export function onTeamSyncStatus(l: (s: TeamSyncStatus) => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

// ---- running ----

let queue: Promise<unknown> = Promise.resolve();
/** One run at a time, so two runs never interleave writes to the same state. */
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = queue.then(fn, fn);
  queue = next.catch(() => {});
  return next;
}

export function runTeamSyncNow(): Promise<ContactSyncResult | null> {
  return serial(async () => {
    const s = loadTeamSyncSettings();
    if (!s?.enabled) return null;
    emit({ running: true, error: null });
    try {
      const saved = await loadSaved(s);
      const engine = new SyncEngine(storeFor(s), saved.engine);
      const result = await runContactSync(engine, dexieContacts, s.spaceId, saved.meta);
      await save(s, { engine: engine.exportState(), meta: saved.meta });
      const errors = Object.values(result.report.errors);
      emit({
        running: false,
        lastRunAt: new Date().toISOString(),
        lastResult: { recorded: result.recorded, ...result.applied, pushed: Object.values(result.report.pushed).reduce((a, b) => a + b, 0) },
        error: errors.length ? errors.map((e) => e.message).join(' ') : null,
        conflicts: result.conflicts,
      });
      globalThis.dispatchEvent?.(new Event('biscuit-contacts-changed'));
      return result;
    } catch (err) {
      emit({ running: false, lastRunAt: new Date().toISOString(), error: err instanceof Error ? err.message : 'Sync failed.' });
      return null;
    }
  });
}

/** Keep one version of a conflicted contact, then sync so everyone gets the decision. */
export function resolveConflict(recordId: string, keepVersion: string): Promise<void> {
  return serial(async () => {
    const s = loadTeamSyncSettings();
    if (!s) throw new Error('Team sync is not set up.');
    const saved = await loadSaved(s);
    const engine = new SyncEngine(storeFor(s), saved.engine);
    engine.resolve(recordId, keepVersion);
    await save(s, { engine: engine.exportState(), meta: saved.meta });
  }).then(() => runTeamSyncNow().then(() => undefined));
}

let timer: ReturnType<typeof setInterval> | null = null;

export function startTeamSync() {
  if (timer || typeof window === 'undefined') return;
  const tick = () => {
    if (document.visibilityState === 'visible') runTeamSyncNow();
  };
  timer = setInterval(tick, RUN_EVERY_MS);
  tick();
}

export function stopTeamSync() {
  if (timer) clearInterval(timer);
  timer = null;
}

function restartTeamSync() {
  stopTeamSync();
  if (loadTeamSyncSettings()?.enabled) startTeamSync();
}
