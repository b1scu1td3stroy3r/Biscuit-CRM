'use client';

// Keeping the books in a folder only some people can open: making it, moving
// them, and using it once you've been let in (packages/storage/src/sync/moneyFolder.ts).

import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { savedBackupLock } from '../packages/storage/src/backupLock';
import { loadIdentity } from '../packages/storage/src/identity';
import { beforeMoving, booksNeverMoved, carryOnInto, clearFalseMove, dropBooks, lookAtMoney, makeMoneyFolder, moveBooks, storeFor, TeamSyncSettings, TeamSyncStatus, useMoneyFolder as startUsing, useTeamsBooks as backToTeams, whoCanOpen } from '../packages/storage/src/sync/teamSync';
import type { CanOpen, SpaceInfo } from '../packages/storage/src/sync/types';
import { nameFor, useDevices } from './deviceNames';
import { InMoneyNote, useInMoney } from './InMoney';

const box = 'space-y-2 rounded-lg border border-slate-800 bg-slate-950 p-2.5';
const go = 'rounded-lg bg-amber-500 px-3 py-1.5 font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-50';
const quiet = 'rounded-lg bg-slate-800 px-3 py-1.5 font-bold text-white hover:bg-slate-700 disabled:opacity-50';
const input = 'w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100';
const why = (e: unknown) => (e instanceof Error && /^(failed to fetch|networkerror|load failed)/i.test(e.message) ? 'Biscuit couldn’t reach your storage. Check the connection, then try again. Nothing’s lost.' : e instanceof Error ? e.message : 'That didn’t work. Try again.');
const ownStorage = (p: TeamSyncSettings['provider']) => p === 'folder' || p === 'webdav';

/** What's being done. Kept here, not in the panel, which changes as the move goes on and can be closed. */
let job = { doing: '', error: '' };
const watching = new Set<() => void>();
const say = (next: Partial<typeof job>) => { job = { ...job, ...next }; watching.forEach((f) => f()); };
const useJob = () => useSyncExternalStore((f) => { watching.add(f); return () => { watching.delete(f); }; }, () => job, () => job);
async function act(first: string, f: () => Promise<unknown>) {
  if (job.doing) return;
  say({ doing: first, error: '' });
  try { await f(); say({ doing: '' }); } catch (e) { say({ doing: '', error: why(e) }); }
}

/** What to do in the storage so only the right people can open it. A new folder isn't private everywhere. */
function howToShare(p: TeamSyncSettings['provider'], name: string): string {
  if (p === 'google') return `In Google Drive, share “${name}” with the people who do the accounts, as Editors, and nobody else. Don’t put it inside the folder everyone uses.`;
  if (p === 'microsoft') return `In SharePoint, find “${name}” in the Biscuit folder and open Manage access. Everyone who can open the site can open it to begin with, so stop it taking its access from the site, then add only the people who do the accounts.`;
  return `On your ${p === 'webdav' ? 'server' : 'computer or network drive'}, set “${name}” (in Biscuit, then Team) so only the people who do the accounts can open it. To begin with, anyone who can open the team folder can.`;
}

function Who({ id }: { id: string }) {
  const [list, setList] = useState<CanOpen[] | null | undefined>();
  const [again, setAgain] = useState(0);
  useEffect(() => { let on = true; setList(undefined); whoCanOpen(id).then((l) => { if (on) setList(l); }); return () => { on = false; }; }, [id, again]);
  const wide = (list ?? []).filter((w) => w.inherited || w.kind === 'link');
  return (
    <div className="space-y-1">
      {list === undefined ? <p>Asking who can open it…</p> : !list ? <p className="text-amber-200">Biscuit can’t see who can open it, so check in your storage.</p> : <>
        <p>Your storage says these can open it:</p>
        <ul className="list-disc pl-5">{list.map((w) => <li key={`${w.name}${w.kind}`} className="[overflow-wrap:anywhere]">{w.name}{w.inherited && ', because of where the folder is'}</li>)}</ul>
        {wide.length > 0 && <p role="alert" className="text-rose-300">{wide.length === 1 ? 'One of these' : `${wide.length} of these`} may let in people who shouldn’t see the books. Change that first.</p>}
      </>}
      <button type="button" className="underline" onClick={() => setAgain(again + 1)}>Check again</button>
    </div>
  );
}

function Make({ settings, status, moving }: { settings: TeamSyncSettings; status: TeamSyncStatus; moving: boolean }) {
  const devices = useDevices(), [open, setOpen] = useState(moving || !!settings.making), [name, setName] = useState('Money'), [wrong, setWrong] = useState<string[] | null>(null);
  const [sure, setSure] = useState(false);
  const [readable, setReadable] = useState(false);
  useEffect(() => { savedBackupLock().then((l) => setReadable(!l), () => setReadable(true)); }, []);
  const made = settings.money ?? settings.making;
  const check = () => beforeMoving().then(setWrong, (e) => setWrong([why(e)]));
  useEffect(() => { if (open && !moving) check(); }, [open, moving, status.lastRunAt]); // things put right elsewhere show here by themselves
  if (!open) return <button type="button" className="underline text-slate-300 hover:text-white" onClick={() => setOpen(true)}>Keep the books in a folder only some people can open</button>;
  return (
    <div className={box}>
      <p className="font-semibold text-slate-200">Keep the books in a folder of their own <span className="ml-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] text-amber-300">Experimental</span></p>
      {!moving && <>
        <p>The ledger, bank lines, bills, Gift Aid claims and suppliers’ bank checks move to a second folder. Everyone else keeps customers, quotes, jobs and invoices, and sees who to ask in place of the figures.</p>
        <p className="text-amber-200">It’s new, and hasn’t been used by a real business yet. Try it with a made-up team first.</p>
        {wrong === null ? <p>Checking…</p> : wrong.length > 0 ? <div role="alert"><p className="text-amber-200">Before you can move them:</p><ul className="list-disc pl-5">{wrong.map((w) => <li key={w}>{w}</li>)}</ul></div> : <p className="text-emerald-300">Everything’s ready.</p>}
        {ownStorage(settings.provider) && readable && <p className="text-amber-200">Your backups have all the books in them too. If you keep them on your {settings.provider === 'webdav' ? 'server' : 'network drive'}, make sure only the people who do the accounts can open the Backups folder in Biscuit, or encrypt them first (Backups).</p>}
      </>}
      {moving && <p role="alert" className="text-amber-200">{status.move?.byMe ? 'You' : nameFor(status.move?.by, devices) || 'Somebody'} started moving the books, and it hasn’t finished. Nothing’s lost, but nobody can share anything about money until it does.{!made && !status.move?.byMe && ' It’s best if they carry on from their own computer. If they can’t, you can finish it here.'}</p>}
      {moving && !made && <Join settings={settings} find="Choose the folder they were going to" use={carryOnInto} />}
      {moving && !made && <p>Or make a new one. If there’s a half-filled folder, delete it once the move’s done.</p>}
      {!made && (
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); act('Making the folder…', () => makeMoneyFolder(name)); }}>
          <label className="min-w-0 flex-1 basis-40">What to call the folder<input required maxLength={60} className={input} value={name} onChange={(e) => setName(e.target.value)} /></label>
          <button disabled={(!moving && !!wrong?.length) || !name.trim()} className={go}>{moving ? 'Make a new folder' : '1. Make the folder'}</button>
        </form>
      )}
      {made && <>
        {(!moving || !settings.money) && <p>{howToShare(settings.provider, made.spaceName)}</p>}
        {!ownStorage(settings.provider) && <Who id={made.spaceId} />}
        <label className="flex items-start gap-2 text-slate-200"><input type="checkbox" className="mt-0.5" checked={sure} onChange={(e) => setSure(e.target.checked)} /> Only people who should see the books can open “{made.spaceName}”.</label>
        <button type="button" disabled={!sure || (!moving && wrong?.length !== 0)} className={go} onClick={() => act('Starting…', () => moveBooks(loadIdentity()?.name || 'a director', (d) => say({ doing: `${d}…` })))}>{moving ? 'Carry on moving the books' : '2. Move the books'}</button>
      </>}
    </div>
  );
}

/** For someone who's been let in. Biscuit never picks the folder itself. */
function Join({ settings, find: ask = 'I’ve been let into it', use = startUsing }: { settings: TeamSyncSettings; find?: string; use?: (s: SpaceInfo) => Promise<unknown> }) {
  const [spaces, setSpaces] = useState<SpaceInfo[] | null>(null), [picked, setPicked] = useState<{ space: SpaceInfo; madeBy: string } | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), devices = useDevices();
  const act = async (f: () => Promise<unknown>) => { setBusy(true); setError(''); try { await f(); } catch (e) { setError(why(e)); } setBusy(false); };
  const find = () => act(async () => { const r = await storeFor(settings).listSpaces(); if (!r.ok) throw new Error(r.error.message); setPicked(null); setSpaces(r.value.filter((s) => s.id !== settings.spaceId)); });
  return (
    <div className="space-y-2">
      {!spaces && <button type="button" disabled={busy} className="underline text-slate-300 hover:text-white" onClick={find}>{ask}</button>}
      {spaces && !spaces.length && <p>You can’t open any other folders yet. If it was only just shared with you, it can take a few minutes to show. <button type="button" className="underline" onClick={find}>Look again</button></p>}
      {spaces && spaces.length > 0 && !picked && <><p>Which one has the books?</p><ul className="flex flex-wrap gap-2">{spaces.map((s) => <li key={s.id}><button type="button" disabled={busy} className={quiet} onClick={() => act(async () => setPicked({ space: s, ...(await lookAtMoney(s)) }))}>{s.name}</button></li>)}</ul></>}
      {picked && <div className="space-y-2"><p className="text-slate-200">The books in “{picked.space.name}” were put there by <b className="[overflow-wrap:anywhere]">{nameFor(picked.madeBy, devices)}</b>. Is that who you’d expect? If not, stop: what you record would go to them.</p>
        <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} className={go} onClick={() => act(() => use(picked.space))}>{busy ? 'Getting the books…' : 'Yes, use it'}</button><button type="button" disabled={busy} className={quiet} onClick={() => setPicked(null)}>No</button></div></div>}
      {error && <p role="alert" className="text-rose-300">{error}</p>}
    </div>
  );
}

/** A director whose copy is out of sight until they've said what happened. */
function Kept({ settings, who }: { settings: TeamSyncSettings; who: string }) {
  const everyones = settings.spaceName;
  return (
    <div className={box}>
      <p role="alert" className="text-amber-200"><b className="[overflow-wrap:anywhere]">{who}</b> has moved the books out of “{everyones}”. Your copy is still on this computer, but it’s hidden and no longer kept up to date. What would you like to do?</p>
      <p>If you do the accounts, ask them to share the new folder with you, then:</p>
      <Join settings={settings} />
      <p>If you don’t need the books here:</p>
      <button type="button" className={quiet} onClick={() => { if (window.confirm('Take the books off this computer?\n\nOnly do this if you know they’re safe in the new folder. Backups you’ve made aren’t changed.')) act('Taking them off this computer…', dropBooks); }}>Take them off this computer</button>
      <p>If {who} had no business doing that, or says they didn’t:</p>
      <button type="button" className={quiet} onClick={() => { if (window.confirm(`Put the books back in “${everyones}”?\n\nEveryone who can open it will be able to see them. Ask ${who} first: if they really were moved, this undoes it. Afterwards, check whether two people still have to confirm bank details.`)) act('Putting the books back…', booksNeverMoved); }}>Put them back for everyone</button>
    </div>
  );
}

function Doing({ what }: { what: string }) {
  const at = useRef<HTMLDivElement>(null);
  // The button that was pressed has gone, so somebody using a keyboard or a screen reader would be nowhere.
  useEffect(() => { if (document.activeElement === document.body) at.current?.focus(); }, []);
  return <div ref={at} tabIndex={-1} className={`${box} outline-none`}><p role="status" className="text-slate-200">{what} You can close this window, but keep Biscuit open.</p></div>;
}

export default function BooksFolder({ settings, status }: { settings: TeamSyncSettings; status: TeamSyncStatus }) {
  const inMoney = useInMoney(), devices = useDevices(), move = status.move, director = loadIdentity()?.role === 'MD', { doing, error } = useJob();
  const named = (who: string) => nameFor(who, devices) || 'Somebody your storage doesn’t name';
  if (doing) return <Doing what={doing} />;
  return <div className="space-y-2">{error && !(settings.money && move?.state === 'moved') && <p role="alert" className="text-rose-300">{error}</p>}{body()}</div>;

  function body() {
  if (settings.inMoney?.kept) return <Kept settings={settings} who={named(settings.inMoney.kept)} />;
  if (inMoney && status.booksBack) return <div className="space-y-2"><InMoneyNote who={inMoney}>{named(status.booksBack.who)} says the books are back in “{settings.spaceName}”. Check with them before you use them: what you record would be seen by everyone who can open it.</InMoneyNote><button type="button" className={quiet} onClick={() => act('Getting the books…', backToTeams)}>Use the books in “{settings.spaceName}”</button></div>;
  if (status.falseMove) return (
    <div className={box}>
      <p role="alert" className="text-rose-300"><b className="[overflow-wrap:anywhere]">{named(status.falseMove.who)}</b> has told Biscuit the books were moved to another folder, but they’re all still here. So Biscuit has ignored it, and nothing’s changed. {director ? 'Ask them about it.' : 'Tell a director.'}</p>
      {director && <button type="button" className={quiet} onClick={() => act('Clearing it…', clearFalseMove)}>Clear this</button>}
    </div>
  );
  if (inMoney) return <div className="space-y-2"><InMoneyNote who={inMoney}>The books are in a folder this computer doesn’t use, so they don’t reach it.</InMoneyNote><Join settings={settings} /></div>;
  if (settings.money && move?.state !== 'moving') {
    const others = [...new Set((move?.left ?? []).filter((l) => !l.mine).map((l) => nameFor(l.who, devices) || 'an unnamed computer'))], mine = move?.left.some((l) => l.mine);
    return (
      <div className={box}>
        <p className="font-semibold text-slate-200">The books are in “{settings.money.spaceName}”</p>
        <p>To let someone in, share that folder with them. Then they open Team sync here and press “I’ve been let into it”.</p>
        {(others.length > 0 || mine) && <p className="text-amber-200">Old files in “{settings.spaceName}” can still have some of the books in them. Each computer cleans its own the next few times it syncs. Still to do: {[...(mine ? ['this computer'] : []), ...others].join(', ')}.</p>}
      </div>
    );
  }
  if (move?.state === 'moving') return director ? <Make settings={settings} status={status} moving /> : <p className={box}>The books are being moved to a folder of their own. Nothing about money is shared until that’s done.</p>;
  return director ? <Make settings={settings} status={status} moving={false} /> : null;
  }
}
