'use client';

// Ask about the money in plain words (ask.ts). Works in any browser. If the
// browser has its own AI, it helps with wording Biscuit doesn't recognise.

import { useInMoney } from './InMoney';
import { inMoney } from '../packages/storage/src/inMoney';
import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { dayHere, locale } from '../packages/storage/src/country';
import { db } from '../packages/storage/src/db';
import { answer, Answer, AskBill, EXAMPLES, EXAMPLES_WITHOUT_BOOKS, Question, Records, understand } from '../packages/storage/src/ask';
import { isAboutSelling } from '../packages/storage/src/askSales';
import { AiState, aiState, getAi, understandWithAi } from '../packages/storage/src/askAi';
import { BUDGET_KEY, Budgets, NO_BUDGETS } from '../packages/storage/src/budgets';
import { CashPlan, PLAN_KEY, WaitingBill } from '../packages/storage/src/cashFlow';
import { forecast } from '../packages/storage/src/cashForecast';
import { PAYROLL_KEY, readPayroll } from '../packages/storage/src/payroll';
import { home, ukTax } from '../packages/storage/src/homeCurrency';

const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home() });
const GO: Record<NonNullable<Answer['open']>, string> = { invoices: 'Open Invoices', payables: 'Open Bills to pay', reports: 'Open Reports', cash_flow: 'Open Cash coming up', tax_hmrc: 'Open VAT and HMRC', reconciliation: 'Open Bank statement', payroll: 'Open Wages and PAYE' };
const MEANT: Record<Question['topic'], string> = { owed: 'who owes you', late: 'overdue invoices', bills: 'bills to pay', sales: 'sales', costs: 'costs', profit: 'profit', customers: 'your biggest customers', biggest_costs: 'your biggest costs', customer: 'a customer', supplier: 'a supplier', bank: 'the bank balance', cash: 'whether money will run short', vat: 'VAT', hmrc: 'what you owe HMRC' };

async function records(): Promise<Records> {
  const today = dayHere();
  const [invoices, ledger, bills, budgets, saved, pay] = await Promise.all([db.invoices.toArray(), db.journalEntries.toArray(), db.table('financialTransactions').toArray(), db.settings.get(BUDGET_KEY), db.settings.get(PLAN_KEY), db.settings.get(PAYROLL_KEY)]);
  const plan = { items: [], ...((saved?.value as CashPlan) ?? {}) } as CashPlan;
  const quarterly = readPayroll(pay?.value).quarterly, away = inMoney();
  // Anything left here from before is only part of the books, so it isn't used.
  if (away) return { today, invoices, ledger: [], bills: [], flow: null, startMonth: (budgets?.value as Budgets | undefined)?.startMonth ?? NO_BUDGETS.startMonth, booksWith: away.ask };
  return {
    quarterly, today, invoices, ledger, bills: bills as AskBill[], startMonth: (budgets?.value as Budgets | undefined)?.startMonth ?? NO_BUDGETS.startMonth,
    flow: ledger.length || invoices.length ? forecast({ today, invoices, ledger, bills: bills as WaitingBill[], plan, quarterly }) : null,
  };
}

export default function AskBiscuit({ onOpen }: { onOpen: (screen: NonNullable<Answer['open']>) => void }) {
  const [text, setText] = useState('');
  const examples = useInMoney() ? EXAMPLES_WITHOUT_BOOKS : EXAMPLES;
  const [said, setSaid] = useState<{ asked: string; answer?: Answer; meant?: string; selling?: boolean } | null>(null);
  const [busy, setBusy] = useState('');
  const [ai, setAi] = useState<AiState>('none');
  const [problem, setProblem] = useState('');
  const turn = useRef<AbortController | null>(null);
  useEffect(() => { let on = true; aiState().then((s) => on && setAi(s)); return () => { on = false; turn.current?.abort(); }; }, []);

  const ask = async (question: string, using: AiState = ai) => {
    const asked = question.trim();
    if (!asked) return;
    turn.current?.abort();
    const mine = turn.current = new AbortController();
    setText(asked); setSaid(null); setProblem('');
    // "Why are we losing quotes?" isn't about profit, whatever the word "losing" suggests.
    if (isAboutSelling(asked)) return setSaid({ asked, selling: true });
    try {
      const r = await records();
      let q = understand(asked, r), meant: string | undefined;
      if (!q && using === 'ready') {
        if (!mine.signal.aborted) setBusy('Working out what you mean…');
        q = await understandWithAi(asked, r, mine.signal);
        if (q) meant = `I took that as a question about ${MEANT[q.topic]}.`;
      }
      if (!mine.signal.aborted) setSaid({ asked, answer: q ? answer(q, r) : undefined, meant });
    } catch { if (!mine.signal.aborted) setProblem('That couldn’t be worked out. Reload the page and try again.'); } finally { if (!mine.signal.aborted) setBusy(''); }
  };
  const download = async () => {
    const asked = said?.asked ?? '';
    setProblem(''); setBusy('Getting your browser’s AI. This can take a while…');
    try { await getAi((p) => setBusy(`Getting your browser’s AI: ${Math.round(p * 100)}%`)); setAi('ready'); setBusy(''); await ask(asked, 'ready'); }
    catch (e) { setBusy(''); setProblem(`Your browser couldn’t get its AI ready${e instanceof Error && e.message ? `: ${e.message}` : '.'} You can still ask in the ways above.`); }
  };
  const a = said?.answer, most = a ? Math.max(...a.rows.map(([, v]) => Math.abs(v)), 0) : 0;
  return (
    <section aria-label="Ask about your money" className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-slate-100">
      <form onSubmit={(e) => { e.preventDefault(); ask(text); }} className="flex gap-2">
        <label className="min-w-0 flex-1"><span className="mb-1 block text-sm font-bold">Ask about your money</span><input value={text} maxLength={300} onChange={(e) => setText(e.target.value)} placeholder={examples[1]} enterKeyHint="go" className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm" /></label>
        <button disabled={!text.trim() || !!busy} className="self-end rounded-lg bg-amber-500 px-4 py-2.5 text-sm font-bold text-slate-950 disabled:opacity-50">Ask</button>
      </form>
      {!said && !busy && <ul aria-label="Try one of these" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] md:mx-0 md:flex-wrap md:px-0 md:pb-0">{examples.map((x) => <li key={x} className="shrink-0"><button onClick={() => ask(x)} className="rounded-full border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:border-slate-500">{x}</button></li>)}</ul>}
      <div aria-live="polite" className="space-y-3">
        {busy && <p className="text-sm text-slate-400">{busy}</p>}
        {problem && <p role="alert" className="text-sm text-rose-300">{problem}</p>}
        {said?.selling && <p className="text-sm">That’s about your sales, not your money. Ask it under <b>Quotes</b>, in <b>Ask about your sales</b>.</p>}
        {said && !a && !said.selling && (
          <div className="space-y-2 text-sm">
            <p>I can’t answer that one. I can tell you about sales, costs, profit, who owes you, what you owe, {ukTax() && 'VAT, what HMRC is owed, '}your biggest customers and costs, the bank balance, and whether money might run short. Add a customer’s name or a time, such as “last month”.</p>
            {ai === 'needs_download' && <p className="text-xs text-slate-400"><button onClick={download} disabled={!!busy} className="text-amber-300 underline">Let your browser’s AI help with the wording</button>. It’s free and runs on this computer, but the browser has to download several gigabytes first. It only sees your question, never your figures.</p>}
          </div>
        )}
        {a && (
          <div className="space-y-3">
            {said?.meant && <p className="text-xs text-slate-400">{said.meant}</p>}
            <p className="text-base font-semibold">{a.text}</p>
            {a.rows.length > 1 && <ul className="max-w-xl space-y-1.5 text-sm">{a.rows.slice(0, 8).map(([name, n]) => <li key={name} className="relative flex justify-between gap-3 overflow-hidden rounded px-2 py-1"><span aria-hidden className="absolute inset-y-0 left-0 rounded bg-slate-800" style={{ width: `${most ? (Math.abs(n) / most) * 100 : 0}%` }} /><span className="relative min-w-0 truncate">{name}</span><span className="relative tabular-nums">{gbp(n)}</span></li>)}</ul>}
            {a.rows.length > 8 && <p className="text-xs text-slate-400">And {a.rows.length - 8} more.</p>}
            {a.note && <p className="text-xs text-slate-400">{a.note}</p>}
            {a.open && <button onClick={() => onOpen(a.open!)} className="inline-flex items-center gap-1 text-sm font-semibold text-amber-300 underline">{GO[a.open]} <ArrowRight className="h-3.5 w-3.5" /></button>}
          </div>
        )}
      </div>
    </section>
  );
}
