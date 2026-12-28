'use client';

// A company's totals for head office, and head office's view of them all
// (groupFile.ts). The files head office opens are held in this tab only.

import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { Copy, Download, FolderOpen, X } from 'lucide-react';
import { locale } from '../packages/storage/src/country';
import { db } from '../packages/storage/src/db';
import { BUDGET_KEY, Budgets, NO_BUDGETS, yearStart } from '../packages/storage/src/budgets';
import { downloadCsv } from '../packages/storage/src/csv';
import { addTotals, buildTotals, CompanyTotals, groupCsv, headOfficeSettings, MAX_GROUP_FILE, NOT_CONSOLIDATED, openTotals, sealTotals, setGroupCode, sideBySide } from '../packages/storage/src/groupFile';
import { addDays, ukDate } from '../packages/storage/src/invoicing';
import type { ReportRow } from '../packages/storage/src/reports';
import { downloadText } from '../lib/downloadText';
import { homeUnit } from '../packages/storage/src/homeCurrency';

const btn = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold disabled:opacity-50';
const input = 'rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100';
const money = (n: number) => (n === 0 ? '–' : n.toLocaleString(locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

/** The business's year, up to the end of last month. In its first month, the whole of the year before. */
export function usualDates(today: string, startMonth: number): { from: string; to: string } {
  const to = addDays(`${today.slice(0, 7)}-01`, -1);
  return { from: yearStart(to, startMonth), to };
}

function Side({ title, rows, open }: { title: string; rows: ReportRow[]; open: CompanyTotals[] }) {
  return (
    <div className="relative overflow-x-auto rounded-xl border border-slate-800">
      <table aria-label={title} className="w-full text-left text-xs tabular-nums">
        <thead className="border-b border-slate-800 bg-slate-950 text-slate-400"><tr><th className="p-2.5">{title} ({homeUnit(open[0].currency)})</th>{open.map((c) => <th key={c.id} className="min-w-28 p-2.5 text-right">{c.company}</th>)}<th className="min-w-28 p-2.5 text-right text-slate-200">Simple total</th></tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i} className={r.kind === 'total' ? 'border-y border-slate-700 font-bold' : ''}>{r.kind === 'heading' ? <th colSpan={open.length + 2} className="px-2.5 pb-1 pt-4 text-slate-300">{r.label}</th> : <><td className="p-2.5">{r.label}</td>{r.values.map((v, j) => <td key={j} className={`p-2.5 text-right ${v < 0 ? 'text-rose-300' : ''} ${j === open.length ? 'bg-slate-950/60 font-semibold' : ''}`}>{money(v)}</td>)}</>}</tr>)}</tbody>
      </table>
    </div>
  );
}

export default function HeadOffice() {
  const [s, setS] = useState<{ code: string } | null | undefined>();
  const [typed, setTyped] = useState('');
  const [changing, setChanging] = useState(false);
  const [dates, setDates] = useState({ from: '', to: '' });
  const [open, setOpen] = useState<CompanyTotals[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string }[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { const q = liveQuery(headOfficeSettings).subscribe({ next: setS, error: () => setS(null) }); return () => q.unsubscribe(); }, []);
  useEffect(() => { db.settings.get(BUDGET_KEY).catch(() => null).then((b) => setDates(usualDates(new Date().toISOString().slice(0, 10), (b?.value as Budgets | undefined)?.startMonth ?? NO_BUDGETS.startMonth))); }, []);
  const view = useMemo(() => sideBySide(open), [open]);
  const run = async (f: () => Promise<string>) => { setMsg([]); setBusy(true); try { setMsg([{ ok: true, text: await f() }]); } catch (e) { setMsg([{ ok: false, text: e instanceof Error ? e.message : String(e) }]); } finally { setBusy(false); } };

  const openFiles = async (files: File[]) => {
    setBusy(true); setMsg([]);
    let now = open; const said: { ok: boolean; text: string }[] = [];
    for (const f of files) {
      try {
        if (f.size > MAX_GROUP_FILE) throw new Error('it’s too big to be one of these.');
        const t = await openTotals(await f.text(), s?.code ?? '');
        if (now.some((o) => o.id !== t.id && o.company.toLowerCase() === t.company.toLowerCase())) said.push({ ok: false, text: `Two of these files are from a company called ${t.company}. Check it hasn’t been counted twice.` });
        now = addTotals(now, t);
        if (t.problems) said.push({ ok: false, text: `${t.company}: ${t.problems} ledger ${t.problems === 1 ? 'entry was' : 'entries were'} left out there, with no readable date or an account missing. Their figures may not be complete.` });
      } catch (e) { said.push({ ok: false, text: `${f.name}: ${e instanceof Error ? e.message : String(e)}` }); }
    }
    setOpen(now); setMsg(said); setBusy(false);
  };
  if (s === undefined) return null;
  return (
    <section aria-label="Head office" className="space-y-5 rounded-2xl border border-slate-800 bg-slate-900/60 p-5 text-slate-100">
      <div className="space-y-1">
        <h3 className="text-base font-bold">See several companies together</h3>
        <p className="max-w-3xl text-xs text-slate-400">Each company saves a locked file of its account totals, and head office opens them side by side. One code opens them all. A file has the company’s name, the dates, and each account’s name and total: no customers, suppliers, staff or single entries.</p>
      </div>
      {msg.map((m, i) => <p key={i} role={m.ok ? 'status' : 'alert'} className={`rounded-lg border p-3 text-xs ${m.ok ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200' : 'border-rose-500/40 bg-rose-500/10 text-rose-200'}`}>{m.text}</p>)}
      {!s || changing ? (
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); run(async () => { await setGroupCode(typed); setTyped(''); setChanging(false); return 'Code saved.'; }); }}>
          <label className="block text-sm font-semibold" htmlFor="group-code">The group’s code</label>
          <p className="text-xs text-slate-400">Every company uses the same one. The first makes it, and the others type it in.</p>
          <div className="flex flex-wrap gap-2"><input id="group-code" autoComplete="off" spellCheck={false} placeholder="ABCD-1234-…" value={typed} onChange={(e) => setTyped(e.target.value)} className={`${input} w-72 max-w-full font-mono uppercase`} /><button disabled={busy || !typed.trim()} className={`${btn} bg-purple-600 text-white`}>Use this code</button><button type="button" disabled={busy} onClick={() => run(async () => { await setGroupCode(); setChanging(false); return 'Code made. Type it into each of the other companies.'; })} className={`${btn} border border-slate-600`}>Make a new one</button></div>
        </form>
      ) : <>
        <div className="flex flex-wrap items-center gap-3 text-xs"><span>The group’s code: <code className="select-all font-mono text-sm">{s.code}</code></span><button onClick={() => run(async () => { await navigator.clipboard.writeText(s.code); return 'Code copied. Don’t put it in the same email as a file.'; })} className="inline-flex items-center gap-1 text-slate-300 underline"><Copy className="h-3 w-3" /> Copy</button><button onClick={() => { if (confirm('Use a different code here? Files already made with this one won’t open with the new one.')) setChanging(true); }} className="text-slate-300 underline">Change it</button></div>
        <div className="space-y-2">
          <h4 className="text-sm font-bold">1. This company’s file</h4>
          <div className="flex flex-wrap items-end gap-3">
            <label className="space-y-1 text-xs text-slate-300"><span className="block">From</span><input type="date" className={input} value={dates.from} onChange={(e) => setDates({ ...dates, from: e.target.value })} /></label>
            <label className="space-y-1 text-xs text-slate-300"><span className="block">To</span><input type="date" className={input} value={dates.to} onChange={(e) => setDates({ ...dates, to: e.target.value })} /></label>
            <button disabled={busy} onClick={() => run(async () => { const t = await buildTotals(dates.from, dates.to), name = `totals-${t.company.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'company'}-${t.to}.biscuit`; downloadText(await sealTotals(t, s.code), name); return `Saved as ${name}.${t.problems ? ` ${t.problems} ledger ${t.problems === 1 ? 'entry was' : 'entries were'} left out, with no readable date or an account missing.` : ''}`; })} className={`${btn} bg-purple-600 text-white`}><Download className="h-3.5 w-3.5" /> Save the file</button>
          </div>
          <p className="text-xs text-slate-400">Every company needs the same dates.</p>
        </div>
        <div className="space-y-3">
          <h4 className="text-sm font-bold">2. Put them together</h4>
          <div className="flex flex-wrap items-center gap-3">
            <label className={`${btn} relative cursor-pointer border border-slate-600`}><FolderOpen className="h-3.5 w-3.5" /> {open.length ? 'Open more files' : 'Open the companies’ files'}<input type="file" multiple accept=".biscuit,.json" className="sr-only" onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; if (f.length) openFiles(f); }} /></label>
            {open.length > 0 && <button onClick={() => downloadCsv(groupCsv(open), `companies-${open[0].from}-to-${open[0].to}.csv`)} className={`${btn} bg-purple-600 text-white`}><Download className="h-3.5 w-3.5" /> Download as a spreadsheet</button>}
          </div>
          {open.length > 0 && <>
            <ul className="flex flex-wrap gap-2" aria-label="Files open">{open.map((c) => <li key={c.id} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-2.5 py-1 text-xs">{c.company} <span className="text-slate-400">made {ukDate(c.madeAt.slice(0, 10))}</span><button aria-label={`Close ${c.company}`} onClick={() => setOpen(open.filter((o) => o.id !== c.id))} className="text-slate-400 hover:text-white"><X className="h-3 w-3" /></button></li>)}</ul>
            <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-100"><b>{NOT_CONSOLIDATED}</b> Your accountant needs to take those out for group accounts. From {ukDate(open[0].from)} to {ukDate(open[0].to)}.</p>
            <Side title="Profit and loss" rows={view.profit} open={open} />
            <Side title="Balance sheet" rows={view.balance} open={open} />
          </>}
          <p className="text-xs text-slate-400">Files you open stay in this tab. They aren’t saved or uploaded, and closing the tab forgets them.</p>
        </div>
      </>}
    </section>
  );
}
