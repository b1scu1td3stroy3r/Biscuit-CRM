'use client';

// Keeping the books in a folder only some people can open: making it, moving
// them, and using it once you've been let in (packages/storage/src/sync/moneyFolder.ts).

import React, { useEffect, useState } from 'react';
import { loadIdentity } from '../packages/storage/src/identity';
import { beforeMoving, bringBooksBack, clearMove, lookAtMoney, makeMoneyFolder, moveBooks, storeFor, TeamSyncSettings, TeamSyncStatus, useMoneyFolder as startUsing, whoCanOpen } from '../packages/storage/src/sync/teamSync';
import type { CanOpen, SpaceInfo } from '../packages/storage/src/sync/types';
import { nameFor, useDevices } from './deviceNames';
import { InMoneyNote, useInMoney } from './InMoney';

const box = 'space-y-2 rounded-lg border border-slate-800 bg-slate-950 p-2.5';
const go = 'rounded-lg bg-amber-500 px-3 py-1.5 font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-50';
const quiet = 'rounded-lg bg-slate-800 px-3 py-1.5 font-bold text-white hover:bg-slate-700 disabled:opacity-50';
const input = 'w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100';
const why = (e: unknown) => (e instanceof Error ? e.message : 'That didn’t work. Try again.');
const ownStorage = (p: TeamSyncSettings['provider']) => p === 'folder' || p === 'webdav';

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
  const [open, setOpen] = useState(moving || !!settings.making), [name, setName] = useState('Money'), [wrong, setWrong] = useState<string[] | null>(null);
  const [sure, setSure] = useState(false), [doing, setDoing] = useState(''), [error, setError] = useState('');
  const made = settings.money ?? settings.making;
  const check = () => beforeMoving().then(setWrong, (e) => setWrong([why(e)]));
  useEffect(() => { if (open && !moving) check(); }, [open, moving, status.lastRunAt]); // things put right elsewhere show here by themselves
  const act = async (first: string, f: () => Promise<unknown>) => { setDoing(first); setError(''); try { await f(); } catch (e) { setError(why(e)); } setDoing(''); };
  if (!open) return <button type="button" className="underline text-slate-300 hover:text-white" onClick={() => setOpen(true)}>Keep the books in a folder only some people can open</button>;
  return (
    <div className={box}>
      <p className="font-semibold text-slate-200">Keep the books in a folder of their own <span className="ml-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] text-amber-300">Experimental</span></p>
      {!moving && <>
        <p>The ledger, bank lines, bills, Gift Aid claims and suppliers’ bank checks move to a second folder. Everyone else keeps customers, quotes, jobs and invoices, and sees who to ask in place of the figures.</p>
        <p className="text-amber-200">It’s new, and hasn’t been used by a real business yet. Try it with a made-up team first.</p>
        {wrong === null ? <p>Checking…</p> : wrong.length > 0 ? <div role="alert"><p className="text-amber-200">Before you can move them:</p><ul className="list-disc pl-5">{wrong.map((w) => <li key={w}>{w}</li>)}</ul></div> : <p className="text-emerald-300">Everything’s ready.</p>}
      </>}
      {moving && !doing && <p role="alert" className="text-amber-200">The move started and didn’t finish. Nothing’s lost, but nobody can share anything about money until it does.{!made && ' Whoever started it can carry on from their computer.'}</p>}
      {!moving && !made && (
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); act('Making the folder…', () => makeMoneyFolder(name)); }}>
          <label className="min-w-0 flex-1 basis-40">What to call the folder<input required maxLength={60} className={input} value={name} onChange={(e) => setName(e.target.value)} /></label>
          <button disabled={!!doing || !!wrong?.length || !name.trim()} className={go}>1. Make the folder</button>
        </form>
      )}
      {made && <>
        {!moving && <p>{howToShare(settings.provider, made.spaceName)}</p>}
        {!ownStorage(settings.provider) && <Who id={made.spaceId} />}
        <label className="flex items-start gap-2 text-slate-200"><input type="checkbox" className="mt-0.5" checked={sure} onChange={(e) => setSure(e.target.checked)} /> Only people who should see the books can open “{made.spaceName}”.</label>
        <button type="button" disabled={!sure || !!doing || (!moving && wrong?.length !== 0)} className={go} onClick={() => act('Starting…', () => moveBooks(loadIdentity()?.name || 'a director', (d) => setDoing(`${d}…`)))}>{moving ? 'Carry on moving the books' : '2. Move the books'}</button>
      </>}
      {doing && <p role="status">{doing} Keep Biscuit open.</p>}
      {error && <p role="alert" className="text-rose-300">{error}</p>}
    </div>
  );
}

/** For someone who's been let in. Biscuit never picks the folder itself. */
function Join({ settings }: { settings: TeamSyncSettings }) {
  const [spaces, setSpaces] = useState<SpaceInfo[] | null>(null), [picked, setPicked] = useState<{ space: SpaceInfo; madeBy: string } | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), devices = useDevices();
  const act = async (f: () => Promise<void>) => { setBusy(true); setError(''); try { await f(); } catch (e) { setError(why(e)); } setBusy(false); };
  const find = () => act(async () => { const r = await storeFor(settings).listSpaces(); if (!r.ok) throw new Error(r.error.message); setPicked(null); setSpaces(r.value.filter((s) => s.id !== settings.spaceId)); });
  return (
    <div className="space-y-2">
      {!spaces && <button type="button" disabled={busy} className="underline text-slate-300 hover:text-white" onClick={find}>I’ve been let into it</button>}
      {spaces && !spaces.length && <p>You can’t open any other folders yet. If it was only just shared with you, it can take a few minutes to show. <button type="button" className="underline" onClick={find}>Look again</button></p>}
      {spaces && spaces.length > 0 && !picked && <><p>Which one has the books?</p><ul className="flex flex-wrap gap-2">{spaces.map((s) => <li key={s.id}><button type="button" disabled={busy} className={quiet} onClick={() => act(async () => setPicked({ space: s, ...(await lookAtMoney(s)) }))}>{s.name}</button></li>)}</ul></>}
      {picked && <div className="space-y-2"><p className="text-slate-200">The books in “{picked.space.name}” were put there by <b className="[overflow-wrap:anywhere]">{nameFor(picked.madeBy, devices)}</b>. Is that who you’d expect? If not, stop: what you record would go to them.</p>
        <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} className={go} onClick={() => act(() => startUsing(picked.space))}>{busy ? 'Getting the books…' : 'Yes, use it'}</button><button type="button" disabled={busy} className={quiet} onClick={() => setPicked(null)}>No</button></div></div>}
      {error && <p role="alert" className="text-rose-300">{error}</p>}
    </div>
  );
}

/** One button that puts something right, and what went wrong if it didn't. */
function Fix({ label, busyLabel, run }: { label: string; busyLabel: string; run: () => Promise<void> }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  return <><button type="button" disabled={busy} className={quiet} onClick={async () => { setBusy(true); setError(''); try { await run(); } catch (e) { setError(why(e)); } setBusy(false); }}>{busy ? busyLabel : label}</button>{error && <p role="alert" className="text-rose-300">{error}</p>}</>;
}

/** Something says the books have moved, and they haven't. */
function Doubt({ by, joined, space, director }: { by: string; joined: boolean; space: string; director: boolean }) {
  const who = <b className="[overflow-wrap:anywhere]">{by || 'Somebody your storage doesn’t name'}</b>;
  return (
    <div className={box} role="alert">
      {joined ? <p className="text-amber-200">A note in “{space}” from {who} says the team’s books have moved, but some are still there. Until that’s sorted out, nothing about money comes to this computer or goes from it.</p>
        : <p className="text-amber-200">A note in “{space}” says the books have moved to a folder of their own. They haven’t, so Biscuit has taken no notice, and your books are as they were. The note came from {who}.</p>}
      {director ? <><p>Ask them about it. If they didn’t do it, their account may not be safe, so stop sharing the folder with them until it is.</p><Fix label="Clear the note" busyLabel="Clearing it…" run={clearMove} /></> : <p>Tell a director, who can clear it.</p>}
    </div>
  );
}

export default function BooksFolder({ settings, status }: { settings: TeamSyncSettings; status: TeamSyncStatus }) {
  const inMoney = useInMoney(), devices = useDevices(), move = status.move, director = loadIdentity()?.role === 'MD';
  if (inMoney) return (
    <div className="space-y-2">
      <InMoneyNote who={inMoney}>The books are in a folder this computer doesn’t use, so they don’t reach it.</InMoneyNote><Join settings={settings} />
      {status.putAway && director && <div className={box}><p className="text-amber-200">The team’s accounts are still in “{settings.spaceName}”, so they may never have moved. If nobody in your team moved them, you can have them back here.</p><Fix label="They haven’t moved. Bring them back" busyLabel="Bringing them back…" run={bringBooksBack} /></div>}
    </div>
  );
  if (settings.money && move === null && !status.error && !status.running) return <Make settings={settings} status={status} moving />; // somebody called it off part way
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
  if (move?.state === 'moving') return director ? (
    <div className="space-y-2">
      <Make settings={settings} status={status} moving />
      {!settings.money && <div className={box}><p><b className="[overflow-wrap:anywhere]">{nameFor(move.by, devices) || 'Somebody'}</b> started this. If they didn’t mean to, or never did, call it off. The books are still where they were.</p><Fix label="Call it off" busyLabel="Calling it off…" run={clearMove} /></div>}
    </div>
  ) : <p className={box}>The books are being moved to a folder of their own. Nothing about money is shared until that’s done.</p>;
  const doubt = status.moveDoubt && <Doubt by={nameFor(status.moveDoubt.by, devices)} joined={status.moveDoubt.joined} space={settings.spaceName} director={director} />;
  return doubt || director ? <div className="space-y-2">{doubt}{director && <Make settings={settings} status={status} moving={false} />}</div> : null;
}
