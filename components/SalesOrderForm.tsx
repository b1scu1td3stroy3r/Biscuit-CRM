'use client';

// Raises a sales order for a customer without a quote. It uses their own prices
// and each item's VAT rate, as a quote does.

import React, { useEffect, useMemo, useState } from 'react';
import { Package, Plus, Trash2 } from 'lucide-react';
import { locale, TaxWord, taxWord } from '../packages/storage/src/country';
import { Contact, db, EmployeeProfile } from '../packages/storage/src/db';
import { loadStructure } from '../packages/storage/src/approvals';
import { approversFor } from '../packages/storage/src/businessStructure';
import { loadInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { CompanyDetails, stockVat } from '../packages/storage/src/invoicing';
import { orderProblem, OrderValue, raiseOrder, orderTotals, Raised } from '../packages/storage/src/orderStore';
import { discountBeyondRules, linePrice, reprice } from '../packages/storage/src/pricing';
import { approvalFor, Quote, QuoteLine } from '../packages/storage/src/quoting';
import { stepLabel } from '../packages/storage/src/salesSteps';
import { stepsLeft } from '../packages/storage/src/salesStepStore';
import { VAT_CODES, VatCode, codesFor } from '../packages/storage/src/vat';
import { usePriceBook } from './PriceRules';
import { home, homeUnit } from '../packages/storage/src/homeCurrency';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold disabled:opacity-50';
const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home() });

export default function SalesOrderForm({ contact, by, me, onClose, onRaised }: { contact: Contact; by: string; me: EmployeeProfile | null; onClose: () => void; onRaised: (r: Raised, net: number, route: string) => Promise<void> }) {
  const book = usePriceBook();
  const [company, setCompany] = useState<CompanyDetails | undefined>();
  const [lines, setLines] = useState<QuoteLine[] | null>(null);
  const [route, setRoute] = useState<'Invoice Terms' | 'Immediate Card'>('Invoice Terms');
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => { loadInvoiceSettings().then((s) => setCompany(s.company)).catch((e) => setError(String(e))); }, []);
  const today = new Date().toLocaleDateString('sv-SE'), who = contact.company || contact.name;
  const blank = (): QuoteLine => ({ description: '', quantity: 1, unitPrice: 0, discountPct: 0, vatCode: stockVat(undefined, company, contact) });
  useEffect(() => { if (company && !lines) setLines([blank()]); }, [company]); // eslint-disable-line react-hooks/exhaustive-deps
  const values: OrderValue[] = useMemo(() => (lines ?? []).map((l) => ({ name: l.description, quantity: l.quantity, unitPrice: l.unitPrice, vatCode: l.vatCode })), [lines]);
  if (!book || !lines) return null;
  const set = (i: number, l: QuoteLine) => setLines(lines.map((x, j) => (j === i ? l : x)));
  const pick = (i: number, sku: string) => {
    const item = book.items.find((x) => x.sku === sku);
    // A different item starts at its own price. Keeping the last one's would charge the wrong amount.
    if (item) set(i, reprice({ ...lines[i], sku, description: item.name, unitPrice: Number(item.unitPrice) || 0, priced: item.unitPrice ? '' : undefined, vatCode: stockVat(item, company, contact), unitCost: item.unitCost }, book, contact.id, today));
  };
  const totals = orderTotals(values);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const goods = lines.map((l, i) => ({ id: `line-${i + 1}`, sku: l.sku, name: l.description, quantity: l.quantity, location: book.items.find((x) => x.sku === l.sku)?.binLocation })), o = { lines: values, goods };
    const problem = orderProblem(o);
    if (problem) return setError(problem);
    setBusy(true);
    try {
      // The same limits as a quote, or this would be the way round them.
      const need = approvalFor({ lines, depositPct: 0 } as Quote, (await loadStructure()).rules, discountBeyondRules(lines, book, contact.id, today));
      if (need.rank && !(me && approversFor(need.rank, me, await db.employees.toArray()).selfApproves)) return setError(`This needs someone senior to approve it: ${need.reasons.join('; ')}. Make it a quote, and it’ll go to them.`);
      const left = await stepsLeft(contact.id!, 'Sales');
      if (left.length && !confirm(`These sales steps aren't done for ${who}:\n\n• ${left.map((s) => stepLabel(s.step)).join('\n• ')}\n\nRaise the order anyway? It will be noted in the audit log.`)) return;
      const r = await raiseOrder({ contactId: contact.id, customer: who, paymentRoute: route, ...o }, by);
      await onRaised(r, totals.net, route);
    } catch (x) { setError(x instanceof Error ? x.message : String(x)); } finally { setBusy(false); }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/80 p-4" role="dialog" aria-modal="true" aria-label="New sales order">
      <form onSubmit={submit} className="my-6 w-full max-w-3xl space-y-4 rounded-2xl border border-slate-700 bg-slate-900 p-5">
        <div><h2 className="flex items-center gap-2 text-base font-bold text-white"><Package className="h-5 w-5 text-sky-400" /> New sales order for {who}</h2>
          <p className="mt-0.5 text-xs text-slate-400">What’s in stock is reserved and goes to Operations to pick. Anything short goes on back order.</p></div>
        <fieldset className="flex flex-wrap gap-4 text-sm text-slate-200"><legend className="mb-1 text-xs font-semibold text-slate-300">How they’ll pay</legend>
          {([['Invoice Terms', 'On account, with an invoice'], ['Immediate Card', 'Up front, before it’s sent']] as const).map(([v, t]) => <label key={v} className="flex items-center gap-2"><input type="radio" name="route" checked={route === v} onChange={() => setRoute(v)} /> {t}</label>)}</fieldset>
        <ul className="space-y-3">{lines.map((l, i) => { const p = linePrice(l, book, contact.id, today); return (
          <li key={i} className="grid grid-cols-2 gap-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-400 sm:grid-cols-[2fr_5rem_7rem_9rem_2rem]">
            <label className="col-span-2 sm:col-span-1">Item<select aria-label={`Line ${i + 1} item`} className={input} value={l.sku ?? ''} onChange={(e) => pick(i, e.target.value)}><option value="" disabled>Choose…</option>{[...book.items].sort((a, b) => a.name.localeCompare(b.name)).map((x) => <option key={x.sku} value={x.sku}>{x.name} ({x.availableToSell} available)</option>)}</select></label>
            <label>How many<input aria-label={`Line ${i + 1} quantity`} type="number" min="0" step="any" className={input} value={l.quantity || ''} onChange={(e) => set(i, reprice({ ...l, quantity: Number(e.target.value) }, book, contact.id, today))} /></label>
            <label>Price each ({homeUnit()})<input aria-label={`Line ${i + 1} price`} type="number" min="0" step="any" className={input} value={l.unitPrice} onChange={(e) => set(i, { ...l, unitPrice: Number(e.target.value), priced: undefined })} /></label>
            <label>{TaxWord()}<select aria-label={`Line ${i + 1} ${taxWord()}`} className={input} value={l.vatCode} onChange={(e) => set(i, { ...l, vatCode: e.target.value as VatCode })}>{codesFor(l.vatCode).map((v) => <option key={v.code} value={v.code}>{v.label}</option>)}</select></label>
            {lines.length > 1 && <button type="button" aria-label={`Remove line ${i + 1}`} onClick={() => setLines(lines.filter((_, j) => j !== i))} className="self-end p-2 text-slate-400 hover:text-rose-300"><Trash2 className="h-4 w-4" /></button>}
            {l.priced && p ? <p className="col-span-full">{l.priced}. Usually {gbp(p.usual)}.</p> : l.priced === undefined && p && p.each !== l.unitPrice ? <p className="col-span-full">Price typed in. By your prices it’s {gbp(p.each)}.</p> : null}
          </li>); })}</ul>
        <button type="button" onClick={() => setLines([...lines, blank()])} className={`${btn} bg-slate-800 text-slate-200`}><Plus className="h-4 w-4" /> Add a line</button>
        <p className="text-right text-sm text-slate-300">{gbp(totals.net)} before {taxWord()}, <strong className="text-white">{gbp(totals.total)}</strong> with {taxWord()}</p>
        {!book.items.length && <p className="text-xs text-amber-200">Add some stock items first, in Warehouse.</p>}
        {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
        <div className="flex justify-end gap-2"><button type="button" onClick={onClose} className={`${btn} text-slate-300`}>Cancel</button><button disabled={busy} className={`${btn} bg-emerald-500 text-slate-950`}>Raise order</button></div>
      </form>
    </div>
  );
}
