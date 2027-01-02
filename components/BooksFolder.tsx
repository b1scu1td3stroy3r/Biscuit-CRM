'use client';

// Keeping the books in a folder only some people can open: making it, moving
// them, and using it once you've been let in (packages/storage/src/sync/moneyFolder.ts).

import { ukTax } from '../packages/storage/src/homeCurrency';
import React, { useEffect, useState } from 'react';
import { loadIdentity } from '../packages/storage/src/identity';
import { beforeMoving, dropKept, lookAtMoney, makeMoneyFolder, moveBooks, stopMove, storeFor, TeamSyncSettings, TeamSyncStatus, unsentBooks, useMoneyFolder as startUsing, whoCanOpen } from '../packages/storage/src/sync/teamSync';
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
  if (p === 'microsoft') return `In SharePoint, find “${name}” in the Biscuit folder and open Manage access. Everyone who can open the site can open it to begin with. Beside the site’s Members, and its Visitors, choose Remove access. Then add only the people who do the accounts. The site’s Owners keep their access.`;
  return `On your ${p === 'webdav' ? 'server' : 'computer or network drive'}, set “${name}” (in Biscuit CRM, then Team) so only the people who do the accounts can open it. To begin with, anyone who can open the team folder can.`;
}

function Who({ id }: { id: string }) {
  const [list, setList] = useState<CanOpen[] | null | undefined>();
  const [again, setAgain] = useState(0);
  useEffect(() => { let on = true; setList(undefined); whoCanOpen(id).then((l) => { if (on) setList(l); }); return () => { on = false; }; }, [id, again]);
  const wide = (list ?? []).filter((w) => w.inherited || w.kind === 'link');
  return (
    <div className="space-y-1">
      {list === undefined ? <p>Asking who can open it…</p> : !list ? <p className="text-amber-200">Biscuit CRM can’t see who can open it, so check in your storage.</p> : <>
        <p>Your storage says these can open it:</p>
        <ul className="list-disc pl-5">{list.map((w) => <li key={`${w.name}${w.kind}`} className="[overflow-wrap:anywhere]">{w.name}{w.inherited && ', because of where the folder is'}</li>)}</ul>
        {wide.length > 0 && <p role="alert" className="text-rose-300">{wide.length === 1 ? 'One of these' : `${wide.length} of these`} may let in people who shouldn’t see the books. Change that first.</p>}
      </>}
      <button type="button" className="underline" onClick={() => setAgain(again + 1)}>Check again</button>
    </div>
  );
}

/** For a director: everyone's books come back. Only while the move isn't finished, or if it never happened. */
function Stop({ label }: { label: string }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const stop = async () => {
    if (!window.confirm('Keep the books in the folder everyone uses?\n\nEveryone who can open that folder will be able to see them again. Then check the rule for two people confirming suppliers’ bank details is still on.')) return;
    setBusy(true); setError('');
    try { await stopMove(); } catch (e) { setError(why(e)); }
    setBusy(false);
  };
  return <div className="space-y-1"><button type="button" disabled={busy} className={quiet} onClick={stop}>{busy ? 'Bringing them back…' : label}</button>{error && <p role="alert" className="text-rose-300">{error}</p>}</div>;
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
        <p>The ledger, bank lines, bills{ukTax() && ', Gift Aid claims'} and suppliers’ bank checks move to a second folder. Everyone else keeps customers, quotes, jobs and invoices, and sees who to ask in place of the figures.</p>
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
        {!moving && ownStorage(settings.provider) && <p className="text-amber-200">The backup you’ve just made has all of the books in it. Unless it’s encrypted, anyone who can open where your backups are kept can read them.</p>}
        {!moving && <p>{howToShare(settings.provider, made.spaceName)}</p>}
        {!ownStorage(settings.provider) && <Who id={made.spaceId} />}
        <label className="flex items-start gap-2 text-slate-200"><input type="checkbox" className="mt-0.5" checked={sure} onChange={(e) => setSure(e.target.checked)} /> Only people who should see the books can open “{made.spaceName}”.</label>
        <button type="button" disabled={!sure || !!doing || (!moving && wrong?.length !== 0)} className={go} onClick={() => act('Starting…', () => moveBooks(loadIdentity()?.name || 'a director', (d) => setDoing(`${d}…`)))}>{moving ? 'Carry on moving the books' : '2. Move the books'}</button>
      </>}
      {doing && <p role="status">{doing} Keep Biscuit CRM open.</p>}
      {moving && !doing && <Stop label="Stop, and leave the books where they were" />}
      {error && <p role="alert" className="text-rose-300">{error}</p>}
    </div>
  );
}

/** For someone who's been let in. Biscuit never picks the folder itself. */
function Join({ settings }: { settings: TeamSyncSettings }) {
  const [spaces, setSpaces] = useState<SpaceInfo[] | null>(null), [picked, setPicked] = useState<{ space: SpaceInfo; madeBy: string } | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), devices = useDevices();
  const act = async (f: () => Promise<void>) => { setBusy(true); setError(''); try { await f(); } catch (e) { setError(why(e)); } setBusy(false); };
  const find = () => act(async () => { const r = await storeFor(settings).listSpaces(); if (!r.ok) throw new Error(r.error.message); setPicked(null); setSpaces(r.value.filter((s) => s.id !== settings.spaceId)); });
  // If they've already been let in, offer it without being asked. It's still theirs to choose.
  useEffect(() => { let on = true; (async () => { const r = await storeFor(settings).listSpaces(), others = r.ok ? r.value.filter((s) => s.id !== settings.spaceId) : []; if (on && others.length) setSpaces((had) => had ?? others); })().catch(() => {}); return () => { on = false; }; }, [settings.spaceId]);
  return (
    <div className="space-y-2">
      {!spaces && <button type="button" disabled={busy} className="underline text-slate-300 hover:text-white" onClick={find}>I’ve been let into it</button>}
      {spaces && !spaces.length && <p>You can’t open any other folders yet. If it was only just shared with you, it can take a few minutes to show. <button type="button" className="underline" onClick={find}>Look again</button></p>}
      {spaces && spaces.length > 0 && !picked && <><p>You can open {spaces.length === 1 ? 'another folder' : 'some other folders'}. If your team keeps its books in one, choose it.</p><ul className="flex flex-wrap gap-2">{spaces.map((s) => <li key={s.id}><button type="button" disabled={busy} className={quiet} onClick={() => act(async () => setPicked({ space: s, ...(await lookAtMoney(s)) }))}>{s.name}</button></li>)}</ul></>}
      {picked && <div className="space-y-2"><p className="text-slate-200">The books in “{picked.space.name}” were put there by <b className="[overflow-wrap:anywhere]">{nameFor(picked.madeBy, devices)}</b>. Is that who you’d expect? If not, stop: what you record would go to them.</p>
        <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} className={go} onClick={() => act(() => startUsing(picked.space))}>{busy ? 'Getting the books…' : 'Yes, use it'}</button><button type="button" disabled={busy} className={quiet} onClick={() => setPicked(null)}>No</button></div></div>}
      {error && <p role="alert" className="text-rose-300">{error}</p>}
    </div>
  );
}

/** Someone who was using Money, and can't open it any more. */
function Lost({ settings }: { settings: TeamSyncSettings }) {
  const [unsent, setUnsent] = useState<string[]>([]);
  useEffect(() => { unsentBooks().then(setUnsent, () => {}); }, [settings.lost?.since]);
  return (
    <div className={box}>
      <p>You can’t open “{settings.money!.spaceName}” any more. Either somebody’s taken you out of it, or it’s been deleted. If that’s wrong, ask them to share it with you again and it all comes back.</p>
      <p>The books are hidden on this computer, and are removed after {unsent.length ? 'about eight days' : 'a day'}, once a colleague’s computer shows the folder’s still there. Backups you’ve already made aren’t changed.</p>
      {unsent.length > 0 && <div role="alert"><p className="text-amber-200">{unsent.length === 1 ? 'This never reached your team' : `These ${unsent.length} never reached your team`}, so tell them:</p><ul className="max-h-40 list-disc overflow-y-auto pl-5">{unsent.map((u, i) => <li key={i} className="[overflow-wrap:anywhere]">{u}</li>)}</ul></div>}
    </div>
  );
}

const MONTH_MS = 30 * 24 * 60 * 60_000;

/** The books were here, and somebody's said they've moved. A note can be false, so this person says what happens to their copy. */
function Kept({ who, director }: { who: string; director: boolean }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const drop = async () => { if (!window.confirm('Take the books off this computer?\n\nOnly do this if you know they’ve really been moved.')) return; setBusy(true); try { await dropKept(); } catch (e) { setError(why(e)); } setBusy(false); };
  return (
    <div className={box}>
      <p><b className="[overflow-wrap:anywhere]">{who || 'Somebody'}</b> has said the books are in a folder of their own now. If you weren’t expecting that, ask them, but not through Biscuit CRM.</p>
      <p>Your copy is hidden, and nothing’s been removed. It goes when you choose the new folder, or say you don’t need it.</p>
      <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} className={quiet} onClick={drop}>Take them off this computer</button>{director && <Stop label="That’s wrong. Bring them back" />}</div>
      {error && <p role="alert" className="text-rose-300">{error}</p>}
    </div>
  );
}

export default function BooksFolder({ settings, status }: { settings: TeamSyncSettings; status: TeamSyncStatus }) {
  const inMoney = useInMoney(), devices = useDevices(), move = status.move, director = loadIdentity()?.role === 'MD';
  if (inMoney && settings.money && settings.lost) return <div className="space-y-2"><InMoneyNote who={inMoney} /><Lost settings={settings} /></div>;
  if (inMoney?.arriving) return <InMoneyNote who={inMoney}>They’re coming from “{settings.money?.spaceName}”. Figures that need them show once they’re all here, which can take a few minutes the first time.</InMoneyNote>;
  if (inMoney) return <div className="space-y-2"><InMoneyNote who={inMoney}>The books are in a folder this computer doesn’t use, so they don’t reach it.</InMoneyNote>{settings.inMoney?.kept && <Kept who={nameFor(move?.by ?? '', devices)} director={director} />}<Join settings={settings} /></div>;
  if (settings.money && move?.state !== 'moving') {
    const others = [...new Set((move?.left ?? []).filter((l) => !l.mine).map((l) => nameFor(l.who, devices) || 'an unnamed computer'))], mine = move?.left.some((l) => l.mine);
    const people = new Set((move?.open ?? []).filter((o) => Date.now() - Date.parse(o.at) < MONTH_MS).map((o) => o.who));
    return (
      <div className={box}>
        <p className="font-semibold text-slate-200">The books are in “{settings.money.spaceName}”</p>
        <p>To let someone in, share that folder with them, then they open Team sync and choose it. To take someone out, stop sharing it with them: the books are hidden on their computer when it next syncs, and removed about a day later. Someone who never goes online again keeps what they had, and so do their backups.</p>
        {people.size < 2 && <p className="text-amber-200">Only one person has opened it in the last 30 days. Let somebody else in as well, or keep your own backups: nobody else’s have the books in them.</p>}
        {(others.length > 0 || mine) && <p className="text-amber-200">Old files in “{settings.spaceName}” can still have some of the books in them. Each computer cleans its own the next few times it syncs. Still to do: {[...(mine ? ['this computer'] : []), ...others].join(', ')}.</p>}
      </div>
    );
  }
  if (move?.doubt) return (
    <div className={box}>
      <p role="alert" className="text-amber-200"><b className="[overflow-wrap:anywhere]">{nameFor(move.by, devices) || 'Somebody'}</b> has said the books are in a folder of their own now, but they’re still in “{settings.spaceName}”.</p>
      <p>Nothing’s been hidden or removed. Until this is settled, nothing about money is shared. If they really have moved, it sorts itself out the next few times whoever moved them syncs. If you weren’t expecting it, {director ? 'ask them, but not through Biscuit CRM.' : 'tell a director.'}</p>
      {director && <Stop label="That’s wrong. Carry on as before" />}
    </div>
  );
  if (move?.state === 'moving') return director ? <Make settings={settings} status={status} moving /> : <p className={box}>The books are being moved to a folder of their own. Nothing about money is shared until that’s done.</p>;
  return director ? <Make settings={settings} status={status} moving={false} /> : null;
}
