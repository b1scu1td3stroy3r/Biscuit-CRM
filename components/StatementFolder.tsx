'use client';

// Picks up bank statements saved in a chosen folder (statementFolder.ts).
// Looks when a money screen opens, when Biscuit comes back into view, and every
// minute while one is open. The bank screen shows it in full; others only
// speak up when there's something to say.

import { needsBooks } from './InMoney';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { liveQuery } from 'dexie';
import { FolderOpen } from 'lucide-react';
import { locale } from '../packages/storage/src/country';
import { db } from '../packages/storage/src/db';
import { ukDate } from '../packages/storage/src/invoicing';
import { acceptStatement, chooseStatementFolder, Files, forgetStatementFolder, Look, lookInFolder, mayRead, Picked, readFiles, skipStatement, STATEMENT_FILES, statementFolder, Waiting } from '../packages/storage/src/statementFolder';
import { folderAccessSupported } from '../packages/storage/src/sync/folderStore';
import { home } from '../packages/storage/src/homeCurrency';

const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home() });
const btn = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const say = (p: Picked) => `${p.name}: ${p.added ? `${p.added} new ${p.added === 1 ? 'line' : 'lines'}, ${p.matched} matched` : 'nothing new'}`;
type State = { at: 'none' } | { at: 'ask' | 'on' | 'gone'; name: string };

function StatementFolder({ full, onOpen, onPicked }: { full?: boolean; onOpen?: () => void; onPicked?: () => void }) {
  const [state, setState] = useState<State | null>(null);
  const [look, setLook] = useState<Look>({ picked: [], waiting: [], unread: [] });
  const [news, setNews] = useState<Picked[]>([]);
  const [saved, setSaved] = useState<Files>(readFiles(null));
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const looking = useRef(false), told = useRef(onPicked);
  useEffect(() => { told.current = onPicked; }, [onPicked]);
  useEffect(() => { const s = liveQuery(() => db.settings.get(STATEMENT_FILES)).subscribe({ next: (r) => setSaved(readFiles(r?.value)), error: () => {} }); return () => s.unsubscribe(); }, []);

  const go = useCallback(async (ask = false) => {
    if (looking.current) return;
    looking.current = true;
    try {
      const dir = await statementFolder();
      if (!dir) return setState({ at: 'none' });
      if (!(await mayRead(dir, ask))) return setState({ at: 'ask', name: dir.name });
      // One tab at a time, or both would match the same lines.
      const work = () => lookInFolder(dir);
      const l = navigator.locks ? await navigator.locks.request('biscuit-statements', { ifAvailable: true }, (lock) => (lock ? work() : null)) : await work();
      setState({ at: 'on', name: dir.name });
      if (!l) return;
      setLook(l);
      const fresh = l.picked.filter((p) => p.added);
      if (fresh.length) { setNews((n) => [...fresh, ...n].slice(0, 5)); told.current?.(); }
    } catch (e: any) {
      const dir = await statementFolder();
      if (e?.name === 'NotFoundError' && dir) setState({ at: 'gone', name: dir.name });
      else setProblem(e?.message || 'The folder couldn’t be read.');
    } finally { looking.current = false; }
  }, []);
  useEffect(() => {
    if (!folderAccessSupported()) return;
    go();
    const seen = () => { if (document.visibilityState === 'visible') go(); };
    const t = setInterval(seen, 60_000);
    window.addEventListener('focus', seen);
    return () => { clearInterval(t); window.removeEventListener('focus', seen); };
  }, [go]);

  const act = async (f: () => Promise<unknown>) => { setBusy(true); setProblem(''); try { await f(); await go(); } catch (e: any) { if (e?.name !== 'AbortError') setProblem(e?.message || 'Something went wrong.'); } finally { setBusy(false); } };
  const accept = (w: Waiting) => act(async () => { const p = await acceptStatement(w); if (p.added) { setNews((n) => [p, ...n].slice(0, 5)); told.current?.(); } });

  if (!folderAccessSupported()) return full ? <p className="text-xs text-slate-400">In Chrome or Edge on a computer, Biscuit CRM can pick up statements from a folder for you.</p> : null;
  if (!state) return null;
  const { waiting, unread } = look;
  if (!full) {
    if (!news.length && !waiting.length && state.at !== 'ask') return null;
    return (
      <div role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs text-emerald-100">
        <p className="text-sm font-bold">Bank statements</p>
        {news.map((p) => <p key={p.name + p.at} className="mt-1">{say(p)}</p>)}
        {waiting.length > 0 && <p className="mt-1">{waiting.length === 1 ? `${waiting[0].name} is waiting for you to check it.` : `${waiting.length} files are waiting for you to check them.`}</p>}
        {state.at === 'ask' && <p className="mt-1">Your browser needs you to allow the folder “{state.name}” again. <button onClick={() => go(true)} className="font-semibold text-amber-300 underline">Allow it</button></p>}
        {onOpen && <button onClick={onOpen} className="mt-2 font-semibold text-amber-300 underline">Open the bank statement</button>}
      </div>
    );
  }
  const unseen = unread.filter((n) => !(n in saved.seen));
  return (
    <section aria-label="Statement folder" className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900 p-5 text-xs text-slate-300">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl space-y-1">
          <h3 className="flex items-center gap-2 text-sm font-bold text-white"><FolderOpen className="h-4 w-4 text-emerald-400" /> Pick up statements from a folder</h3>
          {state.at === 'none' && <p className="text-slate-400">Choose a folder once. Save your bank’s CSV or OFX files there, and Biscuit CRM brings them in whenever you open Money or Finance. It only reads the folder, and nothing is uploaded. Make a folder just for this, such as “Bank statements”: browsers won’t let you choose Downloads itself.</p>}
          {state.at === 'on' && <p className="text-slate-400">Watching <b className="text-slate-200">{state.name}</b> while Money or Finance is open. {saved.picked[0] ? `The last one was ${saved.picked[0].name}, on ${ukDate(saved.picked[0].at.slice(0, 10))}.` : 'Save a statement there to try it.'}</p>}
          {state.at === 'ask' && <p className="text-amber-200">Your browser needs you to allow <b>{state.name}</b> again. If it offers “Allow on every visit”, choose that and it won’t keep asking.</p>}
          {state.at === 'gone' && <p className="text-amber-200"><b>{state.name}</b> has been moved, renamed or deleted. Choose it again.</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {state.at === 'ask' && <button disabled={busy} onClick={() => go(true)} className={`${btn} bg-emerald-600 text-white`}>Allow it</button>}
          {state.at === 'on' && <button disabled={busy} onClick={() => act(async () => {})} className={`${btn} border border-slate-700`}>Look now</button>}
          <button disabled={busy} onClick={() => act(chooseStatementFolder)} className={`${btn} ${state.at === 'none' || state.at === 'gone' ? 'bg-emerald-600 text-white' : 'border border-slate-700'}`}>{state.at === 'none' ? 'Choose a folder' : 'Change folder'}</button>
          {state.at !== 'none' && <button disabled={busy} onClick={() => act(async () => { await forgetStatementFolder(); setLook({ picked: [], waiting: [], unread: [] }); })} className={`${btn} text-slate-300 underline`}>Stop</button>}
        </div>
      </div>
      {problem && <p role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-rose-300">{problem}</p>}
      {news.length > 0 && <ul role="status" className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-emerald-200">{news.map((p) => <li key={p.name + p.at}>{say(p)}</li>)}</ul>}
      {state.at === 'on' && waiting.map((w) => {
        const dates = w.lines.map((l) => l.date).sort();
        return (
          <div key={w.name} className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3">
            <p className="font-bold text-amber-100">{w.why === 'again' ? `Do you already have what’s in ${w.name}?` : `Is ${w.name} a bank statement?`}</p>
            <p className="text-amber-100/90">{w.why === 'again' ? 'Most of its payments match ones already here by day and amount, but are worded differently. It may be the same statement in another format. Bringing it in would add them twice.' : 'Biscuit CRM hasn’t seen a file set out like this. Say yes and it’ll bring in others like it without asking.'}</p>
            <p>{w.lines.length} {w.lines.length === 1 ? 'payment' : 'payments'}, {ukDate(dates[0])} to {ukDate(dates[dates.length - 1])}. The first few:</p>
            <ul className="space-y-0.5 tabular-nums">{w.lines.slice(0, 4).map((l, i) => <li key={i} className="flex justify-between gap-3"><span className="min-w-0 truncate">{ukDate(l.date)} · {l.description}</span><span>{l.type === 'CREDIT' ? '+' : '−'}{gbp(l.amount)}</span></li>)}</ul>
            <div className="flex flex-wrap gap-2">
              {w.why === 'again'
                ? <><button disabled={busy} onClick={() => act(() => skipStatement(w))} className={`${btn} bg-emerald-600 text-white`}>I have these: skip it</button><button disabled={busy} onClick={() => accept(w)} className={`${btn} border border-slate-600`}>They’re different: bring it in</button></>
                : <><button disabled={busy} onClick={() => accept(w)} className={`${btn} bg-emerald-600 text-white`}>Yes, bring it in</button><button disabled={busy} onClick={() => act(() => skipStatement(w))} className={`${btn} border border-slate-600`}>No, leave it</button></>}
            </div>
          </div>
        );
      })}
      {state.at === 'on' && unseen.length > 0 && <p className="text-slate-400">Biscuit CRM found no payments in {unseen.slice(0, 3).join(', ')}{unseen.length > 3 ? ` and ${unseen.length - 3} more` : ''}.</p>}
    </section>
  );
}

export default needsBooks(StatementFolder, null);
