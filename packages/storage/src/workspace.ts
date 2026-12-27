// packages/storage/src/workspace.ts
//
// Whose data is in this browser. Biscuit keeps records in the browser, and
// signing out leaves them there, so the next person to sign in on the same
// computer must not see them, sync them, or have them backed up to their cloud.
//
// Each workspace is its own IndexedDB database plus its own set of settings,
// and has owners: the accounts allowed to open it. components/WorkspaceGate.tsx
// checks the account against this before any other part of the app loads.
//
// Accounts are matched on the ID Google or Microsoft gives them, not the email:
// a Microsoft tenant's admin can set an email field to anyone's address.
// An account on the business's own server is matched on the folder address and
// username that the server itself accepted (proveServerLogin in webdavStore.ts).
//
// This separates people using the same browser. It isn't encryption: someone
// with the same computer login and technical knowledge can read browser storage.

export interface Account {
  provider: 'google' | 'microsoft' | 'server' | 'local';
  /** The provider's permanent account ID. Missing on sign-ins saved before this existed. */
  id?: string;
  /** Email, or the name typed in when there's no cloud account. */
  label: string;
}

export interface Workspace {
  id: string;
  db: string;
  owners: Account[];
  /** The made-up business for looking around (sampleBusiness.ts). Deleted when the person leaves it. */
  sample?: true;
}

interface Registry {
  current: string;
  list: Workspace[];
}

const KEY = 'biscuit_workspaces';
const STASH = 'biscuit_ws_stash_';
const MAIN: Workspace = { id: 'main', db: 'biscuit_crm_db', owners: [] };

/** Belongs to this device or to whoever is signed in now, so it doesn't move with a workspace. */
const NOT_STASHED = new Set([KEY, 'biscuit_identity', 'biscuit_google_connected', 'biscuit_ms_connected', 'biscuit_hmrc_device_id', 'biscuit_bank_holidays', 'biscuit_passcode_tries']);
const movable = (k: string) => !NOT_STASHED.has(k) && !k.startsWith(STASH);
const ls = () => globalThis.localStorage as Storage | undefined;
const keys = (s: Storage) => Array.from({ length: s.length }, (_, i) => s.key(i)!).filter(Boolean);

function read(): Registry {
  try {
    const r = JSON.parse(ls()?.getItem(KEY) || 'null') as Registry | null;
    if (r?.list?.length && r.list.every((w) => w && typeof w.id === 'string' && typeof w.db === 'string' && Array.isArray(w.owners)) && r.list.some((w) => w.id === r.current)) return r;
  } catch {}
  return { current: 'main', list: [{ ...MAIN, owners: [] }] };
}
const write = (r: Registry) => ls()?.setItem(KEY, JSON.stringify(r));

export function currentWorkspace(): Workspace {
  const r = read();
  return r.list.find((w) => w.id === r.current)!;
}

/** The workspace this page was opened with. The database is chosen once, when the page loads. */
const LOADED = currentWorkspace();
export const loadedDatabaseName = () => LOADED.db;

/** False once another tab has moved this browser to someone else's workspace. Nothing may leave this page after that. */
export const workspaceIsCurrent = () => currentWorkspace().id === LOADED.id;

export function sameAccount(owner: Account, a: Account): boolean {
  if (owner.provider !== a.provider) return false;
  if (owner.id && a.id) return owner.id === a.id;
  if (owner.provider === 'server') return false; // always has an ID; never go by what it's called
  return !!a.label && owner.label.trim().toLowerCase() === a.label.trim().toLowerCase();
}

export type Access =
  | { kind: 'open' }
  /** Theirs, but in another workspace: switch and reload. */
  | { kind: 'switch'; to: string }
  /** Nobody's yet, and nothing in it. */
  | { kind: 'claim' }
  /** Records from before owners were recorded. */
  | { kind: 'unknown' }
  /** Someone else's. */
  | { kind: 'other'; owners: Account[]; empty: boolean };

export function accessFor(a: Account, records: number): Access {
  const r = read();
  const here = r.list.find((w) => w.id === r.current)!;
  if (here.owners.some((o) => sameAccount(o, a))) return { kind: 'open' };
  const theirs = r.list.find((w) => w.owners.some((o) => sameAccount(o, a)));
  if (theirs) return { kind: 'switch', to: theirs.id };
  if (here.owners.length) return { kind: 'other', owners: here.owners, empty: records === 0 };
  return records === 0 ? { kind: 'claim' } : { kind: 'unknown' };
}

/** Lets an account open the current workspace, or fills in its ID if only the email was known. */
export function addOwner(a: Account, workspaceId = read().current) {
  const r = read();
  const w = r.list.find((x) => x.id === workspaceId);
  if (!w) return;
  const known = w.owners.find((o) => sameAccount(o, a));
  if (known) {
    if (known.id || !a.id) return;
    known.id = a.id;
  } else w.owners.push({ provider: a.provider, ...(a.id ? { id: a.id } : {}), label: a.label });
  write(r);
}

/**
 * From now on, typing a name doesn't open the current workspace: only its
 * proven accounts do. Does nothing if that would leave it with no owner.
 */
export function dropNameOnlyOwners() {
  const r = read();
  const w = r.list.find((x) => x.id === r.current);
  const proven = w?.owners.filter((o) => o.provider !== 'local') || [];
  if (!w || !proven.length) return;
  w.owners = proven;
  write(r);
}

/** Reads a workspace's settings without opening it. */
export function workspaceSettings(id = read().current): Pick<Storage, 'getItem'> {
  if (id === read().current) return { getItem: (k) => ls()?.getItem(k) ?? null };
  let saved: Record<string, string> = {};
  try { saved = JSON.parse(ls()?.getItem(STASH + id) || '{}'); } catch {}
  return { getItem: (k) => saved[k] ?? null };
}

/** Earlier versions kept the server password with the other settings. Takes it out of every workspace that's put away. */
function removeStashedPasswords() {
  const s = ls();
  if (!s) return;
  for (const k of keys(s).filter((x) => x.startsWith(STASH))) {
    try {
      const saved = JSON.parse(s.getItem(k)!);
      const server = JSON.parse(saved.biscuit_webdav || 'null');
      if (!server || typeof server !== 'object' || !('password' in server)) continue;
      delete server.password;
      s.setItem(k, JSON.stringify({ ...saved, biscuit_webdav: JSON.stringify(server) }));
    } catch {}
  }
}

function restore(id: string) {
  const s = ls();
  const saved = s?.getItem(STASH + id);
  if (!s || !saved) return;
  for (const [k, v] of Object.entries(JSON.parse(saved) as Record<string, string>)) if (movable(k) && s.getItem(k) === null) s.setItem(k, v);
  s.removeItem(STASH + id);
}

/** Puts this workspace's settings back if the browser closed halfway through a switch. */
export function repairWorkspace() {
  try { restore(read().current); } catch {}
  removeStashedPasswords();
}

/**
 * Moves to another workspace. The caller reloads the page. The order matters if
 * the browser closes halfway: settings are saved before they're removed, and
 * removed before anyone else's workspace is opened.
 */
export function switchWorkspace(to: string) {
  const r = read();
  const s = ls();
  if (!s || !r.list.some((w) => w.id === to)) throw new Error('No such workspace.');
  if (r.current === to) return;
  const mine = keys(s).filter(movable);
  s.setItem(STASH + r.current, JSON.stringify(Object.fromEntries(mine.map((k) => [k, s.getItem(k)]))));
  for (const k of mine) s.removeItem(k);
  write({ ...r, current: to });
  restore(to);
  clearTabState();
}

/** A new, empty workspace for this account. The caller reloads the page. */
export function startSeparateWorkspace(a: Account) {
  const r = read();
  const id = Array.from(globalThis.crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, '0')).join('');
  write({ ...r, list: [...r.list, { id, db: `biscuit_crm_db_${id}`, owners: [{ provider: a.provider, ...(a.id ? { id: a.id } : {}), label: a.label }] }] });
  switchWorkspace(id);
}

/** Opens the sample business, making its workspace the first time. The caller reloads the page. */
export function startSampleWorkspace(a: Account) {
  const r = read();
  const made = r.list.find((w) => w.sample);
  if (made) return switchWorkspace(made.id);
  write({ ...r, list: [...r.list, { id: 'sample', db: 'biscuit_crm_db_sample', owners: [a], sample: true }] });
  switchWorkspace('sample');
}

/** Whether this page has the sample business open. */
export const isSample = () => !!LOADED.sample;

/**
 * After the database this page opened has been deleted: forget that workspace's
 * settings and owners too. It goes by the page, not by what's current now:
 * another tab may have done the same a moment ago and moved on, and then what's
 * current is somebody's real business.
 */
export function forgetWorkspace() {
  const r = read();
  const s = ls();
  const gone = LOADED.id, here = r.current === gone;
  if (s && here) for (const k of keys(s).filter(movable)) s.removeItem(k);
  s?.removeItem(STASH + gone);
  const main = gone === 'main' ? { ...MAIN, owners: [] } : r.list.find((w) => w.id === 'main') || { ...MAIN, owners: [] };
  write({ current: here ? 'main' : r.current, list: [main, ...r.list.filter((w) => w.id !== gone && w.id !== 'main')] });
  if (here && gone !== 'main') restore('main');
  clearTabState();
}

function clearTabState() {
  try {
    const t = globalThis.sessionStorage;
    if (t) for (const k of keys(t)) if (k !== LINK) t.removeItem(k);
  } catch {}
}

// ---- one person, two accounts ----

const LINK = 'biscuit_link_request';
const LINK_FOR_MS = 10 * 60 * 1000;

/** Remembers, in this tab only, that an account asked to open the current workspace. An owner must sign in to agree. */
export function requestLink(a: Account) {
  globalThis.sessionStorage?.setItem(LINK, JSON.stringify({ workspace: read().current, account: a, at: Date.now() }));
}

/** The request waiting for this workspace, if it's recent. Reading it uses it up. */
export function takeLinkRequest(now = Date.now()): Account | null {
  try {
    const v = JSON.parse(globalThis.sessionStorage?.getItem(LINK) || 'null');
    globalThis.sessionStorage?.removeItem(LINK);
    if (!v?.account?.label || v.workspace !== read().current || !(now - v.at >= 0 && now - v.at < LINK_FOR_MS)) return null;
    return v.account as Account;
  } catch {
    return null;
  }
}

/** Enough to recognise your own account, not enough to learn someone else's: t…@gmail.com */
export function maskLabel(a: Account): string {
  if (a.provider === 'server') return `${a.label.slice(0, 1)}…${a.label.slice(a.label.lastIndexOf(' ('))}`;
  const [name, domain] = a.label.split('@');
  return domain ? `${name.slice(0, 1)}…@${domain}` : `${name.slice(0, 1)}…`;
}

/** Reloads this tab if another one changes who is signed in or whose data is open. Returns a way to stop. */
export function reloadOnAccountChange(reload: () => void = () => window.location.reload()): () => void {
  const who = (v: string | null) => {
    try { const i = JSON.parse(v || 'null'); return i ? `${i.provider}|${i.email}|${i.provider === 'local' ? i.name : i.provider === 'server' ? i.accountId : ''}` : ''; } catch { return ''; }
  };
  const on = (e: StorageEvent) => {
    if ((e.key === KEY && !workspaceIsCurrent()) || (e.key === 'biscuit_identity' && who(e.oldValue) !== who(e.newValue)) || e.key === null) reload();
  };
  window.addEventListener('storage', on);
  return () => window.removeEventListener('storage', on);
}
