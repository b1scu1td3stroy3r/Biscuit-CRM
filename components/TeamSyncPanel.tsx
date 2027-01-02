'use client';

// Team sync settings and status, plus the conflict screen. Sync is off until
// someone switches it on, picks a provider and a shared space.

import { ukTax } from '../packages/storage/src/homeCurrency';
import { locale, here, inUK } from '../packages/storage/src/country';
import { CompanyFacts, sayStatus } from '../packages/storage/src/companyFacts';
import BooksFolder from './BooksFolder';
import SettingsAsked from './SettingsAsked';
import { useInMoney } from './InMoney';
import { IN_MONEY_EVENT } from '../packages/storage/src/inMoney';
import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, FolderPlus, Loader2, RefreshCw, Users } from 'lucide-react';
import {
  chooseDetails,
  loadTeamSyncSettings,
  onTeamSyncStatus,
  resolveConflict,
  resolveSharePointSite,
  runTeamSyncNow,
  agreeToShareLedger,
  shareLedgerWithTeam,
  saveTeamSyncSettings,
  storeFor,
  TeamSyncSettings,
  teamSyncStatus,
  TeamSyncStatus,
  ENTITY_LABELS,
  several,
  SYNCED_TABLES,
  leftOutText,
  oldFilesText,
  syncSummary,
  loadTeamSyncDraft,
  saveTeamSyncDraft,
  initialTeamSyncProvider,
} from '../packages/storage/src/sync/teamSync';
import { loadIdentity } from '../packages/storage/src/identity';
import type { SpaceInfo, SyncedRecord } from '../packages/storage/src/sync/types';
import { onlyActivityDiffers, paymentClash } from '../packages/storage/src/sync/invoiceMerge';
import { connectGoogleTeam, googleHasTeamAccess } from '../packages/storage/src/googleSession';
import { googleTeamSyncOn } from '../packages/storage/src/googleTeamSync';
import { CheckStep, LiveCheckReport, NEEDS_SECOND_PERSON, runLiveCheck } from '../packages/storage/src/sync/liveCheck';
import { connectMicrosoftTeam, microsoftHasTeamAccess } from '../packages/storage/src/microsoftSync';
import { type OwnField, spellOwn } from '../packages/storage/src/ownFields';
import { ownFields } from '../packages/storage/src/ownFieldStore';
import { loadLocks, type Locks } from '../packages/storage/src/locks';
import { stripAll } from '../packages/storage/src/costs';
import { chooseFolder, folderAccessSupported, folderState, usableFolder, savedFolder } from '../packages/storage/src/ownStorage';
import { checkWebDavUrl, loadWebDavConfig, savedServer, saveWebDavConfig, SERVER_READY_EVENT } from '../packages/storage/src/sync/webdavStore';
import { currentVatBasis } from '../packages/storage/src/invoiceStore';
import { deviceSigner } from '../packages/storage/src/sync/signing';
import type { SpaceDevice } from '../packages/storage/src/sync/signedFileStore';

import { db } from '../packages/storage/src/db';
import { cleanBoard, cleanValue, Field, showValue } from '../packages/storage/src/workBoards';
import { inSentence, nameFor, useDevices, usePeople } from './deviceNames';

/** Who changed it and when, from the version stamp (time-counter-device). */
function describeVersion(version: string, updatedBy?: string) {
  const ms = Number(version.split('-')[0]);
  const when = Number.isFinite(ms) && ms > 0 ? new Date(ms).toLocaleString(locale()) : 'unknown time';
  // Biscuit leaves out who changed it when it was this device.
  return `${updatedBy || 'You'} · ${when}`;
}

const FIELD_LABELS: Record<string, string> = { lines: 'Items', receipts: 'Deliveries', receivedAt: 'All arrived', assignedTechName: 'With', assignedTo: 'With', history: 'History', description: 'Description', resolutionNotes: 'Resolution', priority: 'Priority', category: 'Category', title: 'Title', payments: 'Payments', reminders: 'Reminders', status: 'Status', dueDate: 'Due date', binLocation: 'Location', name: 'Name', company: 'Company', email: 'Email', phone: 'Phone', stage: 'Stage', dealValue: 'Deal value', internalNotes: 'Notes', billingAddress: 'Billing address', shippingAddress: 'Shipping address', accountManager: 'Account manager', matchedTo: 'Matched to', unitCost: 'Cost price', unitPrice: 'Selling price', finishes: 'What was made', doneAt: 'Finished', crn: 'Company number', companyHouseStatus: 'Company status', companyVerifiedAt: 'Checked', get companyFacts() { return inUK() ? 'Companies House' : 'Company register'; }, creditHold: 'Credit hold', creditHoldReason: 'Reason for hold', upfrontOnly: 'Pays up front', fields: 'Columns', sums: 'Columns that work something out', checks: 'What columns insist on' };

/** A field's value as a person would say it. */
export function describeValue(key: string, value: unknown): string {
  if (key === 'payments' && Array.isArray(value)) {
    return value.length ? value.map((p: any) => `${Number(p.amount).toFixed(2)} on ${new Date(p.date).toLocaleDateString(locale())} (${p.method || 'payment'})`).join(', ') : 'none';
  }
  if (key === 'receipts' && Array.isArray(value)) return value.map((r: any) => `${(r.lines ?? []).map((l: any) => `${l.qty} × ${l.name}`).join(', ')} on ${new Date(r.at).toLocaleDateString(locale())}${r.by ? `, booked in by ${r.by}` : ''}`).join('; ') || 'none booked in';
  if (key === 'lines' && Array.isArray(value) && value.length && value.every((l: any) => typeof l?.receivedQty === 'number')) return value.map((l: any) => `${l.name}: ${l.receivedQty} of ${l.quantity} arrived`).join('; ');
  if (key === 'finishes' && Array.isArray(value)) return value.map((f: any) => `${f.good} by ${f.by || 'someone'}${f.scrap ? `, ${f.scrap} went wrong` : ''}${f.undone ? ' (undone)' : ''}`).join('; ') || 'none yet';
  if (key === 'companyFacts' && value && typeof value === 'object') { const f = value as Partial<CompanyFacts>; return `${f.name || 'A company'}${f.number ? ` (${f.number})` : ''}: ${sayStatus(f.status)}`; }
  if (key === 'companyHouseStatus') return sayStatus(value);
  if (key === 'creditHold' || key === 'upfrontOnly') return value ? 'Yes' : 'No';
  if ((key === 'doneAt' || key === 'companyVerifiedAt' || key === 'receivedAt') && typeof value === 'string' && !Number.isNaN(Date.parse(value))) return new Date(value).toLocaleString(locale());
  if (key === 'matchedTo' && value && typeof value === 'object') return String((value as any).label || 'matched');
  if (key === 'checks' && value && typeof value === 'object') return `${Object.keys(value).length} ${Object.keys(value).length === 1 ? 'column' : 'columns'}`;
  if (Array.isArray(value)) return `${value.length} ${value.length === 1 ? 'entry' : 'entries'}`;
  if (value && typeof value === 'object' && '$ref' in value) return 'a linked record';
  return value && typeof value === 'object' ? JSON.stringify(value) : String(value);
}

/** The columns of the board a clashing item is on, so its values can be shown by name. */
function useBoardFields(record: SyncedRecord): Field[] | null {
  const [fields, setFields] = useState<Field[] | null>(null);
  const id = record.entityType === 'workItem' ? [record.data, ...record.conflicts.map((c) => c.data)].map((x) => x?.boardId).find((x) => typeof x === 'string') as string | undefined : undefined;
  useEffect(() => { if (id) db.workBoards.get(id).then((b) => setFields(cleanBoard(b)?.fields ?? [])).catch(() => {}); }, [id]);
  return fields;
}
function spellOut(fields: Field[], data: Record<string, unknown>): Record<string, unknown> {
  const { values, boardId: _b, id: _i, createdAt: _c, ...rest } = data ?? {};
  const v = values && typeof values === 'object' ? (values as Record<string, unknown>) : {};
  return { ...rest, ...Object.fromEntries(fields.map((f) => [f.name, showValue(f, cleanValue(f, v[f.id]))])) };
}

function ConflictCard({ record, onKeep, busy }: { record: SyncedRecord; onKeep: (version: string, bothPayments?: boolean) => void; busy: boolean }) {
  const devices = useDevices(), people = usePeople();
  const fields = useBoardFields(record);
  const [own, setOwn] = useState<OwnField[]>([]);
  const [locks, setLocks] = useState<Locks>(new Map());
  useEffect(() => { Promise.all([ownFields(), loadLocks()]).then(([f, l]) => { setOwn(f); setLocks(l); }).catch(() => {}); }, []);
  const versions = [{ version: record.version, deleted: record.deleted, data: record.data, updatedBy: record.updatedBy }, ...record.conflicts].map((v) => (fields ? { ...v, data: spellOut(fields, v.data) } : { ...v, data: spellOwn(stripAll(record.entityType, v.data ?? {}, locks), own) }));
  const keys = [...new Set(versions.flatMap((v) => Object.keys(v.data || {})))].filter((k) => !['updatedAt', 'contactId'].includes(k));
  const clash = record.entityType === 'invoice' ? paymentClash(versions) : 'none';
  const differing = keys.filter((k) => new Set(versions.map((v) => JSON.stringify(v.data?.[k] ?? null))).size > 1);
  // A link to another record is an internal ID. Leave it out unless it's the only difference.
  const isLink = (k: string) => versions.some((v) => { const x: any = v.data?.[k]; return !!x && typeof x === 'object' && (x.$ref || x[0]?.$ref); });
  const readable = differing.filter((k) => !isLink(k));
  const shown = readable.length ? readable : differing;
  const pick = (d: Record<string, unknown> | undefined) => d && ([d.number, d.customerName].filter(Boolean).join(', ') || d.name || d.title || d.item || d.poNumber || d.orderNumber || d.reference || d.counterparty || d.vendorName || d.description || d.memo);
  const label = ENTITY_LABELS[record.entityType] || 'Record';
  const title = `${label}: ${String(pick(record.data) || versions.map((v) => pick(v.data)).find(Boolean) || 'untitled')}`;
  return (
    <div className="p-3 rounded-xl bg-slate-950 border border-amber-500/30 space-y-2">
      <p className="text-xs font-bold text-white">{title}</p>
      <div className={`grid gap-2 ${versions.length > 2 ? 'md:grid-cols-3' : 'md:grid-cols-2'}`}>
        {versions.map((v) => (
          <div key={v.version} className="p-2.5 rounded-lg bg-slate-900 border border-slate-800 space-y-1.5">
            <p className="text-[10px] text-slate-400">{describeVersion(v.version, nameFor(v.updatedBy, devices, people))}</p>
            {v.deleted ? (
              <p className="text-xs text-rose-300">Deleted it</p>
            ) : (
              <dl className="text-[11px] space-y-0.5">
                {(shown.length ? shown : ['name']).map((k) => (
                  <div key={k} className="flex gap-2">
                    <dt className="text-slate-500 w-24 shrink-0">{FIELD_LABELS[k] || k}</dt>
                    <dd className="text-slate-100 break-words min-w-0">{v.data?.[k] == null || v.data?.[k] === '' ? <span className="text-slate-600">empty</span> : describeValue(k, v.data[k])}</dd>
                  </div>
                ))}
              </dl>
            )}
            <button onClick={() => onKeep(v.version)} disabled={busy} className="mt-1 px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-[11px] font-bold">
              Keep this version
            </button>
          </div>
        ))}
      </div>
      {clash === 'ask' && (
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-amber-200">
          <span>These could be one payment entered twice. If so, keep one version.</span>
          {onlyActivityDiffers(versions) && (
            <button onClick={() => onKeep(record.version, true)} disabled={busy} className="px-2.5 py-1 rounded-md border border-amber-500/40 hover:bg-amber-500/10 disabled:opacity-50 font-bold">
              They’re different payments: keep both
            </button>
          )}
        </div>
      )}
      {clash === 'too_much' && <p className="text-[11px] text-amber-200">Together these payments come to more than the invoice, so one is probably a repeat. Keep the version that’s right.</p>}
      {clash === 'add' && <p className="text-[11px] text-slate-300">Payments from every version are kept, whichever you choose.</p>}
      <p className="text-[10px] text-slate-500">The other versions stay in the sync history; nothing is lost.</p>
    </div>
  );
}

/** Who writes to a folder or WebDAV space, by device key, so colleagues can check each other's. */
function SpaceDevices({ settings }: { settings: TeamSyncSettings }) {
  const [list, setList] = useState<SpaceDevice[] | null>(null);
  const [mine, setMine] = useState('');
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    deviceSigner().then(k => setMine(k.fp)).catch(() => {});
    const store = storeFor(settings) as any;
    store.devices?.(settings.spaceId).then((r: any) => setList(r.ok ? r.value : [])).catch(() => setList([]));
  }, [open, settings]);
  return (
    <div className="text-[11px]">
      <button onClick={() => setOpen(o => !o)} className="underline text-slate-400 hover:text-white">{open ? 'Hide devices' : 'Devices writing here'}</button>
      {open && (
        <div className="mt-1.5 p-2 rounded-lg bg-slate-950 border border-slate-800 space-y-1">
          <p className="text-slate-500">Every change is signed by the device that made it. Compare keys with a colleague (read them out) if you need to be sure whose device is whose.</p>
          {list === null ? <p className="text-slate-500">Loading…</p> : list.length === 0 ? <p className="text-slate-500">No devices yet: yours appears after its first change.</p> : (
            <ul>
              {list.map(d => (
                <li key={d.deviceId} className="flex justify-between gap-3 font-mono">
                  <span className="text-slate-300">{d.actor || 'Unnamed device'}{d.fp === mine ? ' (this device)' : ''}</span>
                  <span className="text-slate-500">key {d.fp.slice(0, 4)} {d.fp.slice(4, 8)} {d.fp.slice(8, 12)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

const many = (n: number, one: string, more: string) => `${n.toLocaleString(locale())} ${n === 1 ? one : more}`;
/** Before this computer's books go anywhere because of a switch somebody else set. */
function AskToShare({ ask, spaceName, busy, mayStop }: { ask: NonNullable<TeamSyncStatus['ledgerAsk']>; spaceName: string; busy: boolean; mayStop: boolean }) {
  const [doing, setDoing] = useState(false), [error, setError] = useState(''), devices = useDevices(), people = usePeople();
  const act = async (f: () => Promise<void>) => { setDoing(true); setError(''); try { await f(); } catch (e) { setError(e instanceof Error ? e.message : 'That didn’t work. Try again.'); } setDoing(false); };
  const who = nameFor(ask.by, devices, people);
  return (
    <div role="group" aria-label="Share this computer’s accounts?" className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/40 space-y-2 text-amber-100">
      <p className="font-semibold">Share this computer’s accounts?</p>
      <p>Sharing the accounts was switched on in “{spaceName}” by <b className="[overflow-wrap:anywhere]">{who ? inSentence(who) : 'somebody your storage doesn’t name'}</b>. The books on this computer haven’t been sent, and the team’s figures don’t count what’s in them. Bills and money out are shared separately, so your team may have those already. Wages aren’t.</p>
      <p>If you say yes, {ask.entries + ask.lines > 0 && <>{many(ask.entries, 'ledger entry', 'ledger entries')} and {many(ask.lines, 'bank line', 'bank lines')}, and </>}whatever’s added here from now on, go to everyone who can open that folder, whatever their department. You can’t take back what’s gone.</p>
      <p>If you didn’t expect this, ask them first. Anyone who can change files in the folder can switch it on.</p>
      <div className="flex flex-wrap gap-2">
        <button disabled={doing || busy} onClick={() => act(agreeToShareLedger)} className="rounded-lg bg-amber-500 px-3 py-1.5 font-bold text-slate-950 disabled:opacity-50">{doing ? 'Working…' : 'Yes, share them'}</button>
        {mayStop && <button disabled={doing || busy} onClick={() => act(async () => shareLedgerWithTeam(false, (await currentVatBasis()) === 'cash' ? 'Cash Accounting' : 'Standard Accrual', loadIdentity()?.name || 'Someone'))} className="rounded-lg bg-slate-800 px-3 py-1.5 font-bold text-white disabled:opacity-50">No, switch it off for everyone</button>}
      </div>
      {error && <p role="alert" className="text-rose-300">{error}</p>}
    </div>
  );
}

/** Finance or the MD can share the accounts with the space. Everyone else sees whether they're shared. */
function LedgerSwitch({ status, spaceName }: { status: TeamSyncStatus; spaceName: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const who = loadIdentity();
  const mayChange = who?.role === 'MD' || who?.role === 'Finance';
  const on = !!status.ledger?.on, inMoney = useInMoney();
  if (inMoney || status.move) return null; // BooksFolder says where they are
  if (status.ledgerAsk) return <AskToShare ask={status.ledgerAsk} spaceName={spaceName} busy={status.running} mayStop={mayChange} />;
  const change = async () => {
    if (!window.confirm(on
      ? `Stop sharing the accounts in “${spaceName}”?\n\nNew ledger entries and bank lines will stay on the device that makes them, so ${ukTax() ? 'VAT returns and accounts' : 'the accounts'} will be incomplete again. What’s already shared stays shared.`
      : `Share the ledger and bank lines with everyone who can open “${spaceName}”?\n\nThey’ll be able to read your sales, costs, bank transactions and any wages in them, whatever their department. If that’s not right, only invite people who should see the accounts to this space.${ukTax() ? '\n\nThe VAT scheme chosen here will be used on every device.' : ''}\n\nDirectors and Finance are each asked on their own computer before its books are shared.`)) return;
    setBusy(true); setError('');
    try { await shareLedgerWithTeam(!on, (await currentVatBasis()) === 'cash' ? 'Cash Accounting' : 'Standard Accrual', who?.name || 'Someone'); } catch (e) { setError(e instanceof Error ? e.message : 'That didn’t work. Try again.'); }
    setBusy(false);
  };
  return (
    <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 space-y-1">
      <p className="text-slate-200 font-semibold">Accounts: {on ? 'shared with this space' : 'kept on each device'}</p>
      <p>{on
        ? <>Ledger entries and bank lines reach everyone in “{spaceName}”. Switched on by {status.ledger!.by}. Before {ukTax() ? 'a VAT return' : 'you do your accounts'}, make sure everyone who takes payments has synced, and that directors and Finance have each said yes on their own computer.</>
        : `Each device only has the sales and payments recorded on it, so do ${ukTax() ? 'VAT returns and accounts' : 'your accounts'} on one device, or share them.`}</p>
      {mayChange && <button onClick={change} disabled={busy || status.running} className="underline text-slate-300 hover:text-white disabled:opacity-50">{busy ? 'Working…' : on ? 'Stop sharing the accounts' : 'Share the accounts'}</button>}
      {error && <p role="alert" className="text-rose-400">{error}</p>}
    </div>
  );
}

export default function TeamSyncPanel() {
  const [settings, setSettings] = useState<TeamSyncSettings | null>(() => loadTeamSyncSettings());
  const [status, setStatus] = useState<TeamSyncStatus>(teamSyncStatus());
  const [provider, setProviderState] = useState<TeamSyncSettings['provider']>(() => initialTeamSyncProvider(settings, loadTeamSyncDraft(), loadIdentity()?.provider));
  const setProvider = (p: TeamSyncSettings['provider']) => { setProviderState(p); saveTeamSyncDraft({ provider: p }); };
  const [siteUrl, setSiteUrl] = useState('');
  const [siteId, setSiteId] = useState(settings?.siteId || '');
  const [spaces, setSpaces] = useState<SpaceInfo[] | null>(null);
  const [newSpace, setNewSpace] = useState('Sales');
  const [actor, setActorState] = useState(() => settings?.actor || loadTeamSyncDraft().actor || (['local', 'server'].includes(loadIdentity()?.provider || '') ? loadIdentity()?.name || '' : ''));
  const setActor = (a: string) => { setActorState(a); saveTeamSyncDraft({ actor: a }); };
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => onTeamSyncStatus(setStatus), []);
  // Moving the books, or a sync, can change where they're kept.
  useEffect(() => { const look = () => setSettings(loadTeamSyncSettings()); window.addEventListener(IN_MONEY_EVENT, look); return () => window.removeEventListener(IN_MONEY_EVENT, look); }, []);

  // Team sync needs one extra permission, asked for only here (docs/sync-and-access.md).
  const [access, setAccess] = useState<boolean | null>(null);
  const [accessTick, setAccessTick] = useState(0);
  const [folderName, setFolderName] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setAccess(null);
    const check = provider === 'google' ? googleHasTeamAccess()
      : provider === 'microsoft' ? microsoftHasTeamAccess()
      : provider === 'folder' ? folderState('team').then(f => { setFolderName(f.name); return f.allowed; })
      : Promise.resolve(!!loadWebDavConfig());
    check.then(v => live && setAccess(v), () => live && setAccess(false));
    return () => { live = false; };
  }, [provider, accessTick]);
  const [dav, setDav] = useState(() => loadWebDavConfig() || { url: '', username: '', ...savedServer(), password: '' });
  const pickTeamFolder = () => act(async () => {
    const d = await chooseFolder('team');
    setFolderName(d.name);
    setAccessTick(t => t + 1);
    setMessage({ kind: 'ok', text: `Using "${d.name}". Anyone who should share records needs this same folder (for example a shared network drive) picked in their Biscuit CRM. Next: press Find shared spaces, create or use a space, then switch sync on.` });
  });
  const regrantFolder = () => act(async () => {
    const d = await savedFolder('team');
    if (!d) return pickTeamFolder();
    if (!(await usableFolder('team', true))) throw new Error('The browser didn’t give permission. Press the button again and choose Allow.');
    setFolderName(d.name);
    setAccessTick(t => t + 1);
    if (settings?.enabled) runTeamSyncNow();
  });
  const saveDav = () => act(async () => {
    const url = checkWebDavUrl(dav.url);
    if (!dav.username || !dav.password) throw new Error('Enter the username and an app password for the server.');
    saveWebDavConfig({ ...dav, url });
    window.dispatchEvent(new Event(SERVER_READY_EVENT));
    setAccessTick(t => t + 1);
    setMessage({ kind: 'ok', text: 'Server saved. Run a live check to make sure it works.' });
  });

  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setMessage(null);
    try {
      await fn();
    } catch (err) {
      if ((err as any)?.name === 'AbortError') return; // closed the folder picker without choosing
      setMessage({ kind: 'error', text: err instanceof Error ? err.message : 'Something went wrong.' });
    } finally {
      setBusy(false);
    }
  };

  const findSpaces = () =>
    act(async () => {
      let id = siteId;
      if (provider === 'microsoft') {
        const site = await resolveSharePointSite(siteUrl);
        id = site.id;
        setSiteId(site.id);
      }
      const r = await storeFor({ provider, siteId: id }).listSpaces();
      if (!r.ok) throw new Error(r.error.message);
      setSpaces(r.value);
      if (!r.value.length) setMessage({ kind: 'ok', text: provider === 'google'
        ? 'No shared spaces found. If a colleague has just shared one with you, Google can take a few minutes to show it, so try again shortly. Otherwise create one below and share it with your team.'
        : 'No shared spaces yet. Create one below, then share it with your team.' });
    });

  const [checkSteps, setCheckSteps] = useState<CheckStep[] | null>(null);
  const [checkReport, setCheckReport] = useState<LiveCheckReport | null>(null);
  const liveCheck = () =>
    act(async () => {
      setCheckSteps([]);
      setCheckReport(null);
      let id = siteId;
      if (provider === 'microsoft') {
        const site = await resolveSharePointSite(siteUrl);
        id = site.id;
        setSiteId(site.id);
      }
      const report = await runLiveCheck(storeFor({ provider, siteId: id }), { onStep: (st) => setCheckSteps((list) => [...(list || []), st]) });
      setCheckReport(report);
    });

  const createSpace = () =>
    act(async () => {
      const r = await storeFor({ provider, siteId }).createSpace(newSpace.trim());
      if (!r.ok) throw new Error(r.error.message);
      setSpaces((list) => [...(list || []), r.value]);
      setMessage({ kind: 'ok', text: `Created “${r.value.name}”. Share it with your team in ${provider === 'google' ? 'Google Drive (Editor to write, Viewer to read)' : provider === 'microsoft' ? 'SharePoint' : provider === 'folder' ? 'the folder\'s network permissions' : 'your server\'s accounts'}; that sharing decides who sees these records.` });
    });

  const choose = (space: SpaceInfo) => {
    const next: TeamSyncSettings = { enabled: false, provider, siteId: provider === 'microsoft' ? siteId : undefined, spaceId: space.id, spaceName: space.name, actor: actor.trim() || undefined };
    try { saveTeamSyncSettings(next); } catch (e: any) { return setMessage({ kind: 'error', text: e.message }); }
    setSettings(next);
    setMessage({ kind: 'ok', text: `Switch sync on to start. Everything in this browser that team sync covers will then be shared with whoever can open “${space.name}”.` });
  };

  const toggle = (enabled: boolean) => {
    // As they are now, not as they were when this opened: a sync may have changed where the books are.
    const now = loadTeamSyncSettings();
    if (!now) return;
    const next = { ...now, enabled };
    // Saving restarts the timer, which syncs straight away; a second run here would only find nothing left to do.
    saveTeamSyncSettings(next);
    setSettings(next);
    setMessage(null); // “Switch sync on to start” isn't true any more
  };

  const keep = (record: SyncedRecord, version: string, bothPayments?: boolean) =>
    act(async () => {
      await resolveConflict(record.id, version, bothPayments);
      setMessage({ kind: 'ok', text: 'Conflict resolved and shared with the team.' });
    });

  return (
    <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h4 className="text-sm font-bold text-white flex items-center gap-2">
            <Users className="w-4 h-4 text-emerald-400" /> Team sync
            <span className="text-[10px] uppercase tracking-wide px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-300 border border-amber-500/30">Beta</span>
          </h4>
          <p className="text-xs text-slate-400 mt-0.5">Shares records with your team through {googleTeamSyncOn() ? 'a folder in your own Google Drive, SharePoint' : 'your own SharePoint'}, a shared folder or your own server. Who can see and edit is whoever that folder is shared with.</p>
          <p className="text-[11px] text-slate-500 mt-1">Shared: {[...new Set(SYNCED_TABLES.filter((t) => t.entityType !== 'projectCost' && (ukTax() || t.entityType !== 'giftAidClaim')).map((t) => several(ENTITY_LABELS[t.entityType] ?? 'Record')))].join(', ')}. Ledger entries, bank lines and project costs are shared only if you switch that on. Leave shares only the name, dates and decision, never the type or notes. The business name, address, contact, tax and bank details that go on your invoices are shared, and so is the business set-up (approval rules, who can approve leave, quote settings). HR records stay on each person’s own device.</p>
        </div>
        {settings && (
          <label className="flex items-center gap-2 text-xs text-slate-300 shrink-0">
            <input type="checkbox" checked={settings.enabled} onChange={(e) => toggle(e.target.checked)} />
            {settings.enabled ? 'On' : 'Off'}
          </label>
        )}
      </div>

      {message && <p role="status" className={`text-xs ${message.kind === 'ok' ? 'text-emerald-400' : 'text-rose-400'}`}>{message.text}</p>}

      {settings && (
        <div className="text-[11px] text-slate-400 space-y-1">
          <p>
            {settings.provider === 'google' && !googleTeamSyncOn() ? 'Paused. Was set to sync through' : settings.enabled ? 'Syncing through' : 'Off. Will sync through'} <span className="text-slate-200 font-semibold">{settings.spaceName}</span> on {settings.provider === 'google' ? 'Google Drive' : settings.provider === 'microsoft' ? 'SharePoint' : settings.provider === 'folder' ? 'a folder or network drive' : 'your own server'}.{' '}
            <button onClick={() => { if (settings.enabled && !window.confirm(`Stop sharing through “${settings.spaceName}” on this computer?\n\nNothing more is sent or received until you choose a space again. What you have here stays, and so does everything in the space.`)) return; saveTeamSyncSettings(null); setSettings(null); setSpaces(null); if (provider === 'google' && !googleTeamSyncOn()) setProvider('folder'); }} className="underline text-slate-400 hover:text-white">Change</button>
          </p>
          {settings.enabled && <SettingsAsked asks={status.asks ?? []} />}
          {settings.enabled && status.vat && (status.vat.differs ? (
            <p role="alert" className="text-rose-300">This device’s {here().taxNumber ?? 'tax number'} is {status.vat.differs}, but the team’s is {status.vat.number || 'blank'}, set by {status.vat.by}. Correct whichever is wrong in Finance → Invoices → Invoice settings.</p>
          ) : (
            <p>{here().taxNumber ?? 'Tax number'}: {status.vat.number ? `${status.vat.number}, the same for the whole team.` : ukTax() ? 'none, so nobody in the team adds VAT.' : 'none.'} Finance or the MD can change it in Finance → Invoices → Invoice settings.</p>
          ))}
          {settings.enabled && status.details && (status.details.differs.length > 0 ? (
            <div role="alert" className="p-2.5 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-200 space-y-2">
              <p>Some business details here are different from the team’s, last changed by {status.details.by}: {status.details.differs.join(', ')}. Invoices sent from here use this device’s until you choose.</p>
              <div className="flex flex-wrap gap-2">
                <button onClick={() => act(async () => { await chooseDetails('team'); })} disabled={busy} className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-bold">Use the team’s here</button>
                <button onClick={() => act(async () => { await chooseDetails('mine'); })} disabled={busy} className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-bold">Use these for the whole team</button>
              </div>
            </div>
          ) : !status.asks?.some((a) => a.kind === 'businessDetails') && (
            <p>Business name, address and bank details: the same for the whole team, last changed by {status.details.by}.</p>
          ))}
          {settings.enabled && status.lastResult && <LedgerSwitch status={status} spaceName={settings.spaceName} />}
          {settings.enabled && status.lastResult && <BooksFolder settings={settings} status={status} />}
          {(settings.provider === 'folder' || settings.provider === 'webdav') && <SpaceDevices settings={settings} />}
          {settings.provider === 'folder' && access === false && (
            <div className="p-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-200 flex flex-wrap items-center gap-2">
              <span>{folderName ? <>The browser has restarted, so it needs your permission to use <b>{folderName}</b> again.</> : 'Choose the team folder again.'}</span>
              <button onClick={regrantFolder} disabled={busy} className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold">{folderName ? 'Allow access again' : 'Choose folder'}</button>
              {folderName && <button onClick={pickTeamFolder} disabled={busy} className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-bold">Choose a different folder</button>}
            </div>
          )}
          {settings.enabled && !(settings.provider === 'folder' && access === false) && (
            <p className="flex items-center gap-2">
              {status.running ? <Loader2 className="w-3 h-3 animate-spin" /> : status.error ? <AlertTriangle className="w-3 h-3 text-amber-400" /> : <CheckCircle2 className="w-3 h-3 text-emerald-400" />}
              {status.running
                ? (status.progress ? `Getting your team’s changes: ${status.progress.done.toLocaleString(locale())} of ${status.progress.total.toLocaleString(locale())} files. You can keep working. If you close Biscuit CRM, it carries on from about here next time.` : status.slow ? 'Still syncing. If this goes on, check your connection. Your changes are safe on this device.' : 'Syncing…')
                : status.error
                  ? <span className="text-amber-300">{status.error}</span>
                  : status.lastRunAt
                    ? `${syncSummary(status)}${status.lastMended ? ` ${status.lastMended.count === 1 ? 'One of this computer’s files' : `${status.lastMended.count} of this computer’s files`} had been deleted or changed in the shared folder, so Biscuit CRM put back what it said at ${new Date(status.lastMended.at).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })}. If it keeps happening, find out who’s changing them.` : ''}`
                    : 'Waiting for the first sync.'}
              <button onClick={() => runTeamSyncNow()} disabled={status.running} className="inline-flex items-center gap-1 underline disabled:opacity-50"><RefreshCw className="w-3 h-3" /> Sync now</button>
            </p>
          )}
          {settings.enabled && !!status.leftOut && (
            <p role="note" className="flex items-start gap-2 text-amber-300"><AlertTriangle className="w-3 h-3 mt-0.5 shrink-0" /> <span>{leftOutText(status.leftOut)}</span></p>
          )}
          {settings.enabled && !!status.oldFiles?.length && (
            <p className="flex items-start gap-2 text-amber-300"><AlertTriangle className="w-3 h-3 mt-0.5 shrink-0" /> {oldFilesText(status.oldFiles)}</p>
          )}
        </div>
      )}

      {!settings && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-300">
            {googleTeamSyncOn() && <label className="flex items-center gap-1.5"><input type="radio" checked={provider === 'google'} onChange={() => { setProvider('google'); setSpaces(null); }} /> Google Drive</label>}
            <label className="flex items-center gap-1.5"><input type="radio" checked={provider === 'microsoft'} onChange={() => { setProvider('microsoft'); setSpaces(null); }} /> SharePoint</label>
            <label className="flex items-center gap-1.5"><input type="radio" checked={provider === 'folder'} onChange={() => { setProvider('folder'); setSpaces(null); }} /> Folder or network drive</label>
            <label className="flex items-center gap-1.5"><input type="radio" checked={provider === 'webdav'} onChange={() => { setProvider('webdav'); setSpaces(null); }} /> Own server (WebDAV)</label>
          </div>
          {provider === 'microsoft' && (
            <input aria-label="SharePoint site address" value={siteUrl} onChange={(e) => setSiteUrl(e.target.value)} placeholder="SharePoint site, e.g. https://yourcompany.sharepoint.com/sites/Sales" className="w-full px-3 py-1.5 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-200" />
          )}
          {provider === 'folder' && (
            <div className="p-3 rounded-lg border border-slate-700 bg-slate-950 text-[11px] text-slate-300 space-y-1.5">
              <p>Syncs through a folder: on this computer, or a shared network drive (NAS or file server) so colleagues on the same network can share. Who can open the folder is decided by your computer or network, not Biscuit CRM. Chrome and Edge only.</p>
              {!folderAccessSupported() ? <p className="text-amber-300">This browser can&apos;t use folders. Open Biscuit CRM in Chrome or Edge.</p> : (
                <div className="flex flex-wrap items-center gap-2">
                  {folderName && <span className="text-slate-200">Folder: <b>{folderName}</b>{access === false ? ' (needs your permission again)' : ''}</span>}
                  <button onClick={folderName && access === false ? regrantFolder : pickTeamFolder} disabled={busy} className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold">
                    {folderName ? (access === false ? 'Allow access again' : 'Choose a different folder') : 'Choose folder'}
                  </button>
                  {folderName && access === false && <button onClick={pickTeamFolder} disabled={busy} className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-bold">Choose a different folder</button>}
                </div>
              )}
            </div>
          )}
          {provider === 'webdav' && (
            <div className="p-3 rounded-lg border border-slate-700 bg-slate-950 text-[11px] text-slate-300 space-y-1.5">
              <p>Your own server over WebDAV: Nextcloud, ownCloud, Synology, QNAP or a web server. Works with a copy of Biscuit CRM you run yourself that lists your server; see the own-storage guide.</p>
              <input value={dav.url} onChange={(e) => setDav({ ...dav, url: e.target.value })} placeholder="Folder address, e.g. https://cloud.yourcompany.co.uk/remote.php/dav/files/you/" aria-label="WebDAV address" className="w-full px-3 py-1.5 bg-slate-900 border border-slate-800 rounded-lg text-xs text-slate-200" />
              <div className="flex gap-2">
                <input value={dav.username} onChange={(e) => setDav({ ...dav, username: e.target.value })} placeholder="Username" aria-label="WebDAV username" autoComplete="username" className="flex-1 px-3 py-1.5 bg-slate-900 border border-slate-800 rounded-lg text-xs text-slate-200" />
                <input type="password" value={dav.password} onChange={(e) => setDav({ ...dav, password: e.target.value })} placeholder="App password" aria-label="WebDAV app password" autoComplete="current-password" className="flex-1 px-3 py-1.5 bg-slate-900 border border-slate-800 rounded-lg text-xs text-slate-200" />
                <button onClick={saveDav} disabled={busy} className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold">Save</button>
              </div>
              <p className="text-slate-500">Use an app password that can only reach files, not your main password. Biscuit CRM forgets it when this page closes, and asks again next time.</p>
            </div>
          )}
          {access === false && (provider === 'google' || provider === 'microsoft') && (
            <div className="p-3 rounded-lg border border-amber-500/30 bg-amber-500/5 text-[11px] text-amber-100 space-y-1.5" role="note">
              {provider === 'google' ? (
                <>
                  <p>Team sync needs permission to read the files your colleagues&apos; Biscuit CRM writes into the shared folder. Biscuit CRM&apos;s normal permission only covers files it made for you.</p>
                  <p className="text-amber-200/70">On Google Workspace, an admin may need to mark Biscuit CRM as Trusted first: Admin console → Security → Access and data control → API controls → Manage third-party app access.</p>
                  <button onClick={connectGoogleTeam} className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold">Allow team sync</button>
                </>
              ) : (
                <>
                  <p>Team sync uses Sites.Selected: Biscuit CRM can only reach the SharePoint site your admin grants it, and only what you can already open there.</p>
                  <p className="text-amber-200/70">Your Microsoft 365 admin approves Biscuit CRM once and grants it the site. The steps are in the Biscuit CRM guide (Team sync and access).</p>
                  <button onClick={connectMicrosoftTeam} className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold">Allow team sync</button>
                </>
              )}
            </div>
          )}
          <input aria-label="Your name, shown to teammates on your changes" value={actor} onChange={(e) => setActor(e.target.value)} placeholder="Your name, shown to teammates on your changes" className="w-full px-3 py-1.5 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-200" />
          <div className="flex flex-wrap gap-2">
            <button onClick={findSpaces} disabled={busy || access !== true || (provider === 'microsoft' && !siteUrl)} className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-white text-xs font-bold">
              {busy ? 'Working…' : 'Find shared spaces'}
            </button>
            <button onClick={liveCheck} disabled={busy || access !== true || (provider === 'microsoft' && !siteUrl)} title="Tries Biscuit CRM's sync against your real storage in a throwaway folder, then removes it"
              className="px-3 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 disabled:opacity-50 text-slate-200 text-xs font-bold">
              Run a live check
            </button>
          </div>
          {checkSteps && (
            <div className="p-3 rounded-lg bg-slate-950 border border-slate-800 text-[11px] space-y-1" aria-label="Live check results">
              {checkSteps.map((st, i) => (
                <p key={i} className={st.ok ? 'text-emerald-300' : 'text-rose-300'}>{st.ok ? '✓' : '✗'} {st.name}: <span className="text-slate-300">{st.detail}</span> <span className="text-slate-600">({st.ms} ms)</span></p>
              ))}
              {busy && <p className="text-slate-400 flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" /> Running…</p>}
              {checkReport && (
                <>
                  <p className={`font-semibold pt-1 ${checkReport.ok ? 'text-emerald-300' : 'text-rose-300'}`}>
                    {checkReport.ok ? 'Everything one account can check works.' : 'Something failed; details above.'}
                    {checkReport.leftover ? ` Couldn't remove "${checkReport.leftover}"; delete it by hand.` : ''}
                  </p>
                  <p className="text-slate-400 pt-1">Still needs a second person to check:</p>
                  <ul className="list-disc pl-4 text-slate-500">{NEEDS_SECOND_PERSON.map((x) => <li key={x}>{x}</li>)}</ul>
                </>
              )}
            </div>
          )}
          {spaces && (
            <div className="space-y-1.5">
              {spaces.map((sp) => (
                <div key={sp.id} className="flex items-center justify-between p-2 rounded-lg bg-slate-950 border border-slate-800 text-xs">
                  <span className="text-slate-200">{sp.name} <span className="text-slate-500">({sp.access === 'write' ? 'can edit' : 'view only'})</span></span>
                  <button onClick={() => choose(sp)} className="px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold">Use this</button>
                </div>
              ))}
              <p className="text-[11px] text-slate-500">Just been given access? It can take a few minutes to show here. Then press Find shared spaces again.</p>
              <div className="flex items-center gap-2">
                <input aria-label="Name of the new space" value={newSpace} onChange={(e) => setNewSpace(e.target.value)} className="flex-1 px-3 py-1.5 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-200" />
                <button onClick={createSpace} disabled={busy || !newSpace.trim()} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 disabled:opacity-50 text-xs font-bold">
                  <FolderPlus className="w-3.5 h-3.5" /> Create space
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {status.conflicts.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-semibold text-amber-300 flex items-center gap-1.5"><AlertTriangle className="w-3.5 h-3.5" /> {status.conflicts.length} record{status.conflicts.length === 1 ? ' was' : 's were'} changed by two people at once. Choose which version to keep:</p>
          {status.conflicts.map((r) => (
            <ConflictCard key={r.id} record={r} busy={busy} onKeep={(v, both) => keep(r, v, both)} />
          ))}
        </div>
      )}
    </div>
  );
}
