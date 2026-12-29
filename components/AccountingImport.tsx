'use client';

// Move from Xero or QuickBooks in one go: drop in the CSV exports from the
// current subscription, check what Biscuit found, and import. Nothing is
// connected to either service, so the subscription can be cancelled after.

import React, { useState } from 'react';
import { monthFirst } from '../packages/storage/src/country';
import { useOwnFields } from './OwnFields';
import { CheckCircle2, FileUp, Info, X } from 'lucide-react';
import {
  ImportKind, ImportSource, detect, mapBalances, mapContacts, mapInvoices, mapItems, toTable, withOwnFields, Table, biscuitAccount, OPENING_ACCOUNT,
} from '../packages/storage/src/accountingImport';
import { hasOpeningBalances, saveContacts, saveInvoices, saveItems, saveOpeningBalances } from '../packages/storage/src/accountingImportStore';
import { formatMoney, invoiceTotals } from '../packages/storage/src/invoicing';
import { home } from '../packages/storage/src/homeCurrency';

const KIND_LABEL: Record<ImportKind, string> = { contacts: 'Customers', invoices: 'Sales invoices', items: 'Products and stock', balances: 'Opening balances', unknown: 'Not recognised' };
const SOURCE_LABEL: Record<ImportSource, string> = { xero: 'Xero', quickbooks: 'QuickBooks', spreadsheet: 'a spreadsheet' };
const btn = 'px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition disabled:opacity-40';

interface Loaded {
  id: string;
  file: string;
  table: Table;
  kind: ImportKind;
  source: ImportSource;
  done?: string;
  error?: string;
}

function preview(l: Loaded, preferUS: boolean) {
  if (l.kind === 'contacts') {
    const list = mapContacts(l.table, l.source);
    return { count: list.length, problems: [] as string[], sample: list.slice(0, 3).map(c => `${c.company || c.name}${c.email ? ` · ${c.email}` : ''}`) };
  }
  if (l.kind === 'invoices') {
    const { invoices, problems } = mapInvoices(l.table, l.source, { preferUS });
    const open = invoices.filter(i => i.status !== 'paid');
    const owed = open.reduce((a, i) => a + invoiceTotals(i).balance, 0);
    return { count: invoices.length, problems, sample: [`${open.length} still unpaid, ${formatMoney(owed, home())} owed`, ...invoices.slice(0, 2).map(i => `${i.number} · ${i.customerName} · ${formatMoney(invoiceTotals(i).gross, i.currency)} · ${i.status === 'paid' ? 'paid' : 'unpaid'}`)] };
  }
  if (l.kind === 'items') {
    const list = mapItems(l.table, l.source);
    return { count: list.length, problems: [], sample: list.slice(0, 3).map(i => `${i.sku} · ${i.name}${i.stocked ? ` · ${i.onHand} in stock` : ' · not stocked'}`) };
  }
  if (l.kind === 'balances') {
    const { balances, problems } = mapBalances(l.table, l.source);
    return { count: balances.length, problems, sample: balances.slice(0, 4).map(b => `${b.account}${biscuitAccount(b.account) !== b.account ? ` → ${biscuitAccount(b.account)}` : ''}: ${b.amount > 0 ? 'Dr' : 'Cr'} ${formatMoney(Math.abs(b.amount), home())}`) };
  }
  return { count: 0, problems: ['Biscuit CRM didn’t recognise this file. Check it’s one of the exports listed above, saved as CSV.'], sample: [] };
}

export default function AccountingImport({ onImported }: { onImported: () => void }) {
  const own = useOwnFields('customer') ?? [];
  const [files, setFiles] = useState<Loaded[]>([]);
  const [preferUS, setPreferUS] = useState(monthFirst);
  const [openingDate, setOpeningDate] = useState(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`; });
  const [busy, setBusy] = useState(false);
  const [showHow, setShowHow] = useState(false);

  const add = async (list: FileList | null) => {
    if (!list) return;
    const loaded: Loaded[] = [];
    for (const f of Array.from(list)) {
      if (!/\.csv$/i.test(f.name)) { loaded.push({ id: crypto.randomUUID(), file: f.name, table: { headers: [], rows: [] }, kind: 'unknown', source: 'spreadsheet', error: 'Save it as CSV first (in Excel: File → Save As → CSV).' }); continue; }
      const table = toTable(await f.text());
      const d = detect(table);
      loaded.push({ id: crypto.randomUUID(), file: f.name, table, ...d });
    }
    setFiles(prev => [...prev, ...loaded]);
  };

  const importOne = async (l: Loaded): Promise<string> => {
    const from = SOURCE_LABEL[l.source];
    if (l.kind === 'contacts') { const o = withOwnFields(l.table, l.source, own, preferUS), r = await saveContacts(o.list, from); return `${r.added} customers added${r.skipped ? `, ${r.skipped} already here` : ''}.${o.found.length ? ` Filled in ${o.found.join(', ')}${o.bad ? `, except ${o.bad} that didn’t fit and ${o.bad === 1 ? 'was' : 'were'} left empty` : ''}.` : ''}`; }
    if (l.kind === 'invoices') { const r = await saveInvoices(mapInvoices(l.table, l.source, { preferUS }).invoices, from); return `${r.added} invoices added${r.skipped ? `, ${r.skipped} already here` : ''}${r.newCustomers ? `, ${r.newCustomers} new customers created` : ''}.`; }
    if (l.kind === 'items') { const r = await saveItems(mapItems(l.table, l.source), from); return `${r.added} products added${r.skipped ? `, ${r.skipped} already here` : ''}.`; }
    if (l.kind === 'balances') {
      const replace = (await hasOpeningBalances()) && confirm('Opening balances are already in the ledger. Replace them with this file?');
      const n = await saveOpeningBalances(mapBalances(l.table, l.source).balances, openingDate, replace);
      return `${n} opening balances posted on ${openingDate}.`;
    }
    throw new Error('Not recognised.');
  };

  const importAll = async () => {
    setBusy(true);
    // Customers first, so invoices link to them; then stock; then balances.
    const order: ImportKind[] = ['contacts', 'items', 'invoices', 'balances'];
    const queue = [...files].filter(f => !f.done && f.kind !== 'unknown').sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
    for (const f of queue) {
      try {
        const done = await importOne(f);
        setFiles(prev => prev.map(x => (x.id === f.id ? { ...x, done, error: undefined } : x)));
      } catch (e: any) {
        setFiles(prev => prev.map(x => (x.id === f.id ? { ...x, error: e.message } : x)));
      }
    }
    setBusy(false);
    onImported();
  };

  const ready = files.filter(f => !f.done && f.kind !== 'unknown');

  return (
    <section className="mb-6 p-5 rounded-2xl border border-indigo-500/30 bg-indigo-500/5 space-y-4" aria-label="Move from Xero or QuickBooks">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-white">Moving from Xero or QuickBooks?</h2>
          <p className="text-xs text-slate-400 mt-1">Export your customers, invoices, products and trial balance as CSV files, drop them all here, check what Biscuit CRM found, then import. Once your data is here, you won’t need that subscription.</p>
        </div>
        <button onClick={() => setShowHow(!showHow)} className={`${btn} bg-slate-800 text-slate-200`}><Info className="w-3.5 h-3.5" /> Where to find the exports</button>
      </div>

      {showHow && (
        <div className="grid md:grid-cols-2 gap-3 text-[11px] text-slate-300">
          <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800 space-y-1">
            <div className="font-bold text-white">Xero</div>
            <div><b>Customers:</b> Contacts → Customers → Export.</div>
            <div><b>Invoices:</b> Sales → Invoices → All → Export (CSV).</div>
            <div><b>Products:</b> Products and services → Export.</div>
            <div><b>Opening balances:</b> Accounting → Reports → Trial Balance on your switch-over date → Export → CSV (or Excel, then save as CSV).</div>
          </div>
          <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800 space-y-1">
            <div className="font-bold text-white">QuickBooks</div>
            <div><b>Customers:</b> Reports → Customer Contact List → Export to Excel, save as CSV.</div>
            <div><b>Invoices:</b> Reports → Invoice List (add the Due date and Open balance columns) → Export.</div>
            <div><b>Products:</b> Reports → Product/Service List (with Qty on hand) → Export.</div>
            <div><b>Opening balances:</b> Reports → Trial Balance on your switch-over date (or Account List with balances) → Export.</div>
            <div className="text-slate-500">Leave the report title rows in: Biscuit CRM skips them.</div>
          </div>
        </div>
      )}

      <label className="block p-6 rounded-xl border border-dashed border-indigo-500/40 text-center cursor-pointer hover:bg-indigo-500/5">
        <FileUp className="w-6 h-6 mx-auto text-indigo-300" />
        <span className="block text-xs text-slate-300 mt-2">Choose CSV files (you can pick several at once)</span>
        <input type="file" accept=".csv,text/csv" multiple className="hidden" onChange={e => { add(e.target.files); e.target.value = ''; }} />
      </label>

      {files.length > 0 && (
        <div className="space-y-2">
          {files.map(f => {
            const p = f.error && !f.table.headers.length ? { count: 0, problems: [], sample: [] } : preview(f, preferUS);
            return (
              <div key={f.id} className={`p-3 rounded-xl border text-xs ${f.done ? 'border-emerald-500/30 bg-emerald-500/5' : f.kind === 'unknown' || f.error ? 'border-rose-500/30 bg-rose-500/5' : 'border-slate-800 bg-slate-950/60'}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-bold text-white">{f.file}</span>
                    <span className="text-slate-400"> · {f.kind === 'unknown' ? 'not recognised' : `${KIND_LABEL[f.kind]} from ${SOURCE_LABEL[f.source]} · ${p.count} found`}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {f.done ? <span className="text-emerald-300 inline-flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" /> {f.done}</span> : <button onClick={() => setFiles(list => list.filter(x => x.id !== f.id))} aria-label="Remove" className="text-slate-500 hover:text-white"><X className="w-3.5 h-3.5" /></button>}
                  </div>
                </div>
                {!f.done && p.sample.length > 0 && <ul className="mt-1.5 text-[11px] text-slate-400 list-disc pl-4">{p.sample.map(s => <li key={s}>{s}</li>)}</ul>}
                {[...(f.error ? [f.error] : []), ...p.problems].map(x => <p key={x} className="mt-1 text-[11px] text-amber-300">{x}</p>)}
              </div>
            );
          })}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap gap-4 text-[11px] text-slate-300">
              <label className="flex items-center gap-1.5"><input type="checkbox" checked={preferUS} onChange={e => setPreferUS(e.target.checked)} /> Dates are US style (month first)</label>
              {files.some(f => f.kind === 'balances' && !f.done) && (
                <label className="flex items-center gap-1.5">Opening balances dated <input type="date" value={openingDate} onChange={e => setOpeningDate(e.target.value)} className="bg-slate-950 border border-slate-800 rounded px-1.5 py-0.5" /></label>
              )}
            </div>
            <button disabled={busy || !ready.length} onClick={importAll} className={`${btn} bg-indigo-600 hover:bg-indigo-500 text-white`}>{busy ? 'Importing…' : `Import ${ready.length} file${ready.length === 1 ? '' : 's'}`}</button>
          </div>
          <p className="text-[10px] text-slate-500">Anything already in Biscuit CRM (same email, invoice number or SKU) is skipped, so importing twice is safe. Imported invoices keep their numbers and aren’t posted to the ledger again: their sales are already in your opening balances. Debtors, creditors, bank and VAT balances map onto Biscuit CRM’s own accounts; any difference goes to {OPENING_ACCOUNT}.</p>
        </div>
      )}
    </section>
  );
}
