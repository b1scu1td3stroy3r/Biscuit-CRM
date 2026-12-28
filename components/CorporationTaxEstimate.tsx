'use client';

// What a limited company might put by for Corporation Tax (corporationTax.ts).

import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { dayHere } from '../packages/storage/src/country';
import { db, JournalEntry } from '../packages/storage/src/db';
import { BUDGET_KEY, Budgets, NO_BUDGETS } from '../packages/storage/src/budgets';
import { estimateCorporationTax, isCompany } from '../packages/storage/src/corporationTax';
import { loadInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { ukDate } from '../packages/storage/src/invoicing';

const gbp = (n: number) => n.toLocaleString('en-GB', { style: 'currency', currency: 'GBP' });

export default function CorporationTaxEstimate({ ledger, utr }: { ledger: JournalEntry[]; utr?: string }) {
  const [saved, setSaved] = useState<{ companyNumber?: string; startMonth: number } | null>(null);
  useEffect(() => {
    const s = liveQuery(() => Promise.all([loadInvoiceSettings(), db.settings.get(BUDGET_KEY)])).subscribe({ next: ([i, b]) => setSaved({ companyNumber: i.company.companyNumber, startMonth: (b?.value as Budgets | undefined)?.startMonth ?? NO_BUDGETS.startMonth }), error: () => {} });
    return () => s.unsubscribe();
  }, []);
  const today = dayHere();
  const e = useMemo(() => saved && estimateCorporationTax(ledger, saved.startMonth, today), [ledger, saved, today]);
  if (!saved || !e) return null;
  if (!isCompany({ companyNumber: saved.companyNumber, utr })) return <p className="text-xs text-slate-400">Limited company? Add your company number in Invoices, under your business details, or your Corporation Tax UTR above, to see an estimate of your Corporation Tax. Sole traders and partnerships don’t pay it.</p>;
  const row = (name: string, value: string, strong = false) => <div className={`flex items-center justify-between gap-3 rounded-xl border p-2.5 ${strong ? 'border-amber-500/30 bg-amber-950/20 font-bold text-amber-200' : 'border-slate-800 bg-slate-950'}`}><span>{name}</span><span className="tabular-nums">{value}</span></div>;
  return (
    <section aria-label="Corporation Tax estimate" className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-5 text-xs text-slate-300">
      <div><h4 className="text-sm font-bold text-white">Corporation Tax: a rough estimate</h4><p className="mt-0.5 text-slate-400">On the profit in your ledger since {ukDate(e.from)}, when your year starts. Change the month under Budgets.</p></div>
      <div className="space-y-2">
        {row('Profit so far', gbp(e.profit))}
        {e.addedBack !== 0 && row('Costs that don’t count for tax: depreciation, entertaining', gbp(e.addedBack))}
        {row('Tax to put by so far', gbp(e.tax), true)}
      </div>
      <p className="text-slate-400">19% up to £50,000 of profit, 25% from £250,000, and in between on a sliding scale. Those limits are for a full year, and are lower if you have other companies or a shorter year. This leaves out allowances for equipment and past losses, so the real bill can be less. Don’t file from it: ask your accountant.</p>
    </section>
  );
}
