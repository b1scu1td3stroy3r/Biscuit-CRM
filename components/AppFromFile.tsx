'use client';

// Opening an app somebody else saved as a file (appFile.ts). It's read and shown
// first, and nothing's made until they say so.

import React, { useState } from 'react';
import { isLocked } from '../packages/storage/src/privateApps';
import { FileUp } from 'lucide-react';
import { MAX_APP_FILE, openApp, Opened } from '../packages/storage/src/appFile';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { EmployeeProfile } from '../packages/storage/src/db';
import { addAppFile } from '../packages/storage/src/ownAppStore';
import { AppIcon, justMe } from '../packages/storage/src/ownApps';
import { FIELD_LABEL } from '../packages/storage/src/workBoards';
import { appScopes, IconPicker, WhoFor } from './OwnApps';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
const label = 'block space-y-1 text-xs text-slate-300';
const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface AppText { text: string; app: Opened }
/** The button that chooses the file. */
export function OpenAppFile({ onOpen }: { onOpen: (a: AppText) => void }) {
  const [error, setError] = useState('');
  const read = async (f?: File) => {
    if (!f) return;
    setError('');
    try { if (f.size > MAX_APP_FILE * 2) throw new Error('That file is too big to be an app.'); const text = await f.text(); onOpen({ text, app: openApp(text, newRecordId) }); } catch (e) { setError(why(e)); }
  };
  return (
    <div className="space-y-2">
      <label className={`${quiet} cursor-pointer focus-within:ring-2 focus-within:ring-amber-400`}><FileUp className="h-4 w-4" /> Open an app from a file<input type="file" accept=".json,application/json" className="sr-only" aria-label="Open an app from a file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; read(f); }} /></label>
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
    </div>
  );
}

export function AppFromFile({ me, people, scopes, from, onClose }: { me: EmployeeProfile; people: EmployeeProfile[]; scopes: string[]; from: AppText; onClose: (id?: string) => void }) {
  const { app, boards, forms, rules, left } = from.app, groups = appScopes(me, scopes);
  const [name, setName] = useState(app.name), [icon, setIcon] = useState<AppIcon>(app.icon), [scope, setScope] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const mine = !!scope && justMe({ scope });
  const make = async (e: React.FormEvent) => {
    e.preventDefault(); setError('');
    if (!scope) return setError('Choose who it’s for.');
    setBusy(true);
    try { onClose((await addAppFile(me, from.text, { name, icon, scope })).id); } catch (err) { setError(why(err)); setBusy(false); }
  };
  return (
    <form onSubmit={make} aria-label="App from a file" className="max-w-3xl space-y-4 text-slate-100">
      <div><h2 className="text-lg font-bold">App from a file</h2><p className="text-xs text-slate-400">Nothing’s been added yet. Check what’s in it, then make the app. It starts with nothing on its boards.</p></div>
      <div className={`${card} grid gap-3 sm:grid-cols-2`}>
        <label className={label}>Name<input className={input} maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <WhoFor me={me} people={people} groups={groups} scope={scope} choose onChange={setScope} />
        <div className="sm:col-span-2"><IconPicker value={icon} onChange={setIcon} /></div>
      </div>
      <div className={`${card} space-y-3 text-sm`}>
        <h3 className="font-bold">What’s in it</h3>
        {app.about && <p className="break-words text-xs text-slate-300">{app.about}</p>}
        <ul className="space-y-2">{boards.map((b) => <li key={b.id} className="rounded-xl border border-slate-800 bg-slate-950/50 p-3"><b className="break-words">{b.name}</b><span className="block break-words text-xs text-slate-400">{[...b.fields.map((f) => `${f.name} (${FIELD_LABEL[f.type].replace(/ \(.*/, "").toLowerCase()})`), ...(b.sums ?? []).map((s) => `${s.name} (worked out)`)].join(', ') || 'Just a name for each item'}</span></li>)}</ul>
        {forms.length > 0 && <p className="break-words text-xs text-slate-300"><b>Forms:</b> {forms.map((f) => f.name).join(', ')}.{mine ? ' These won’t be added, because an app that’s just for you can’t have forms.' : isLocked(scope) ? ' These won’t be added, because a private app can’t have forms yet.' : ''}</p>}
        {rules.length > 0 && <p className="text-xs text-slate-300"><b>Automations:</b> {rules.length}, switched off. Look at each one before you switch it on.</p>}
        {left.length > 0 && <div className="text-xs text-amber-200"><p className="font-bold">Left out</p><ul className="list-disc pl-5">{left.map((l) => <li key={l} className="break-words">{l}</li>)}</ul></div>}
      </div>
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <div className="flex gap-2"><button disabled={busy} className={`${btn} bg-emerald-500 text-slate-950`}>Make the app</button><button type="button" onClick={() => onClose()} className={quiet}>Cancel</button></div>
    </form>
  );
}
