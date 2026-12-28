'use client';

// Sending the books to an accountant, and dealing with what they send back.

import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { Copy, Download, Upload } from 'lucide-react';
import { dayHere } from '../packages/storage/src/country';
import { db } from '../packages/storage/src/db';
import { accountantSettings, addSuggested, answerItem, buildBooks, clearFinished, Item, MAX_FILE, seal, startSharing, takeReply } from '../packages/storage/src/accountantFile';
import { BUDGET_KEY, Budgets, NO_BUDGETS } from '../packages/storage/src/budgets';
import { SITE_URL } from '../lib/site';
import { downloadText } from '../lib/downloadText';
import { EntryLine, STATUS } from './AccountantDesk';

const btn = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold disabled:opacity-50';
const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100';

export default function ShareBooks() {
  const [s, setS] = useState<{ code: string; items: Item[] } | null | undefined>();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => { const q = liveQuery(accountantSettings).subscribe({ next: setS, error: () => setS(null) }); return () => q.unsubscribe(); }, []);
  const run = async (f: () => Promise<string>) => { setMsg(null); setBusy(true); try { setMsg({ ok: true, text: await f() }); } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); } finally { setBusy(false); } };
  const save = () => run(async () => {
    const was = await accountantSettings() ?? await startSharing();
    const startMonth = ((await db.settings.get(BUDGET_KEY))?.value as Budgets | undefined)?.startMonth ?? NO_BUDGETS.startMonth;
    const today = dayHere();
    downloadText(await seal('books', await buildBooks(startMonth), was.code), `books-${today}.biscuit`);
    return `Saved as books-${today}.biscuit. Email that to your accountant, and give them the code another way, such as by phone.`;
  });
  const items = s?.items ?? [], open = items.filter((i) => i.status === 'open'), finished = items.filter((i) => i.status !== 'open');
  if (s === undefined) return null;
  return (
    <section aria-label="Send the books to your accountant" className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/60 p-5 text-slate-100">
      <div className="space-y-1">
        <h3 className="text-base font-bold">Send the books to your accountant</h3>
        <p className="max-w-3xl text-xs text-slate-400">They open one locked file at <b>{SITE_URL.replace(/^https?:\/\//, '')}/accountant</b> with your code. They need no account, can’t change anything here, and can send back questions and suggested entries. The file has your ledger, issued invoices with customer names, and suppliers’ bills. It leaves out contact and bank details, staff records and payroll, though a ledger entry’s description can name someone.</p>
      </div>
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`rounded-lg border p-3 text-xs ${msg.ok ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200' : 'border-rose-500/40 bg-rose-500/10 text-rose-200'}`}>{msg.text}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <button disabled={busy} onClick={save} className={`${btn} bg-purple-600 text-white`}><Download className="h-3.5 w-3.5" /> Save the file</button>
        {s && <label className={`${btn} relative cursor-pointer border border-slate-600`}><Upload className="h-3.5 w-3.5" /> Open their reply<input type="file" accept=".biscuit,.json" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) run(async () => { if (f.size > MAX_FILE) throw new Error('That file is too big to be one of these.'); const n = await takeReply(await f.text()); return n ? `${n} new from your accountant.` : 'Nothing new in that reply.'; }); }} /></label>}
      </div>
      {s && <div className="flex flex-wrap items-center gap-3 text-xs"><span>Code: <code className="select-all font-mono text-sm">{s.code}</code></span><button onClick={() => run(async () => { await navigator.clipboard.writeText(s.code); return 'Code copied. Don’t put it in the same email as the file.'; })} className="inline-flex items-center gap-1 text-slate-300 underline"><Copy className="h-3 w-3" /> Copy</button><button onClick={() => { if (confirm('Make a new code? Replies to files you’ve already sent won’t open here any more.')) run(async () => { await startSharing(); return 'New code made. Files you’ve already sent still open with the old one.'; }); }} className="text-slate-300 underline">New code</button></div>}
      {open.length > 0 && <ul aria-label="From your accountant" className="space-y-3">{open.map((i) => (
        <li key={i.id} className="space-y-3 rounded-xl border border-amber-500/40 p-4 text-sm">
          {i.about && <p className="text-xs text-slate-400">About: {i.about}</p>}
          <p className="whitespace-pre-line">{i.text}</p>
          {i.entry && <EntryLine e={i.entry} />}
          <label className="block space-y-1 text-xs text-slate-300">{i.entry ? 'A note back, if you don’t want it' : 'Your answer'}<textarea rows={2} maxLength={2000} className={input} value={answers[i.id] ?? ''} onChange={(e) => setAnswers({ ...answers, [i.id]: e.target.value })} /></label>
          <div className="flex gap-2">{i.entry ? <>
            <button disabled={busy} onClick={() => run(async () => { await addSuggested(i.id); return 'Added to the ledger.'; })} className={`${btn} bg-emerald-600 text-white`}>Add to the ledger</button>
            <button disabled={busy} onClick={() => run(async () => { await answerItem(i.id, answers[i.id] ?? '', true); return 'Left out.'; })} className={`${btn} border border-slate-600`}>Don’t add it</button>
          </> : <button disabled={busy} onClick={() => run(async () => { await answerItem(i.id, answers[i.id] ?? ''); return 'Answered. It goes with the next file you send.'; })} className={`${btn} bg-emerald-600 text-white`}>Save answer</button>}</div>
        </li>))}</ul>}
      {finished.length > 0 && <details className="text-xs"><summary className="cursor-pointer text-slate-300">Dealt with ({finished.length})</summary><ul className="mt-2 space-y-2">{finished.map((i) => <li key={i.id} className="border-l-2 border-slate-700 pl-3"><b>{STATUS[i.status]}:</b> {i.text}{i.answer ? ` (${i.answer})` : ''}</li>)}</ul><button onClick={() => run(async () => { await clearFinished(); return 'Cleared. Anything added to the ledger stays there.'; })} className="mt-2 text-slate-300 underline">Clear these</button></details>}
    </section>
  );
}
