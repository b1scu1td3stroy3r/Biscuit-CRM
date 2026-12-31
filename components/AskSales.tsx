'use client';

// Quotes → Ask about your sales: plain questions answered from the records
// (askSales.ts). Works in any browser. If the browser has its own AI, it helps
// with wording Biscuit doesn't recognise, and is never shown a figure or a name.

import React, { useEffect, useRef, useState } from 'react';
import { MessageCircleQuestion } from 'lucide-react';
import { Contact, db, EmployeeProfile } from '../packages/storage/src/db';
import { loadStructure } from '../packages/storage/src/approvals';
import { answerSales, SALES_EXAMPLES, SalesAnswer, SalesRecords, SalesTopic, understandSales } from '../packages/storage/src/askSales';
import { AiState, aiState, salesTopicWithAi } from '../packages/storage/src/askAi';
import { BUDGET_KEY, Budgets, NO_BUDGETS } from '../packages/storage/src/budgets';
import { listDeals } from '../packages/storage/src/dealStore';
import { canSee } from '../packages/storage/src/deals';
import { scoreBook } from '../packages/storage/src/ownFieldStore';
import { rank } from '../packages/storage/src/progression';

const MEANT: Record<SalesTopic, string> = { focus: 'what to do first', why: 'why quotes are lost', rivals: 'competitors', people: 'how people are doing', products: 'which products get accepted', sources: 'where customers come from', again: 'who might buy again', stuck: 'what’s holding things up', forecast: 'sales still to come', leads: 'your best leads', open: 'quotes waiting for an answer', rate: 'how many quotes you win', bought: 'what people buy most', lapsed: 'customers who’ve stopped buying' };
const SHOWN = 10;

async function records(me: EmployeeProfile | null, money: boolean, contacts: Contact[]): Promise<SalesRecords> {
  const everyone = !!me && (rank(me.tier) >= 1 || me.department === 'MD');
  const [quotes, invoices, orders, jobs, repeats, calls, deals, setup, budgets, scoring] = await Promise.all([db.quotes.toArray(), db.invoices.toArray(), db.table('dispatchOrders').toArray(), db.jobs.toArray(), db.recurringInvoices.toArray(), db.callLogs.toArray(), listDeals(), loadStructure(), db.settings.get(BUDGET_KEY), scoreBook()]);
  const seen = new Set(contacts.map((c) => c.id!));
  return { scoring, today: new Date().toLocaleDateString('sv-SE'), startMonth: (budgets?.value as Budgets | undefined)?.startMonth ?? NO_BUDGETS.startMonth, quotes, invoices, contacts, orders, jobs, repeats, calls, deals: deals.filter((d) => canSee(d, seen, me?.name ?? '', everyone)), competitors: setup.competitors ?? [], money, me: me?.name ?? '', everyone };
}

export default function AskSales({ me, money, contacts, onOpen }: { me: EmployeeProfile | null; money: boolean; /** The ones this person can see. */ contacts: Contact[]; onOpen?: (c: Contact) => void }) {
  const [text, setText] = useState(''), [said, setSaid] = useState<{ answer?: SalesAnswer; meant?: string } | null>(null);
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState(''), [all, setAll] = useState(false), [ai, setAi] = useState<AiState>('none');
  const turn = useRef<AbortController | null>(null);
  useEffect(() => { let on = true; aiState().then((s) => on && setAi(s)); return () => { on = false; turn.current?.abort(); }; }, []);
  const ask = async (question: string) => {
    const asked = question.trim();
    if (!asked) return;
    turn.current?.abort();
    const mine = turn.current = new AbortController();
    setText(asked); setSaid(null); setProblem(''); setAll(false); setBusy(true);
    try {
      const r = await records(me, money, contacts);
      let q = understandSales(asked, r), meant: string | undefined;
      if (!q && ai === 'ready') { const topic = await salesTopicWithAi(asked, mine.signal); q = topic && understandSales(asked, r, topic); if (q) meant = `I took that as a question about ${MEANT[q.topic]}.`; }
      if (!mine.signal.aborted) setSaid({ answer: q ? answerSales(q, r) : undefined, meant });
    } catch { if (!mine.signal.aborted) setProblem('That couldn’t be worked out. Reload the page and try again.'); } finally { if (!mine.signal.aborted) setBusy(false); }
  };
  const a = said?.answer, most = Math.max(0, ...(a?.rows.map((r) => r.size ?? 0) ?? []));
  return (
    <section aria-label="Ask about your sales" className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-4 text-slate-100">
      <form onSubmit={(e) => { e.preventDefault(); ask(text); }} className="flex gap-2">
        <label className="min-w-0 flex-1"><span className="mb-1 flex items-center gap-2 text-sm font-bold"><MessageCircleQuestion className="h-4 w-4 text-amber-400" /> Ask about your sales</span><input value={text} maxLength={300} onChange={(e) => setText(e.target.value)} placeholder={SALES_EXAMPLES[0]} enterKeyHint="go" className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm" /></label>
        <button disabled={!text.trim() || busy} className="self-end rounded-lg bg-amber-500 px-4 py-2.5 text-sm font-bold text-slate-950 disabled:opacity-50">Ask</button>
      </form>
      {!said && !busy && <ul aria-label="Try one of these" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] md:mx-0 md:flex-wrap md:px-0 md:pb-0">{SALES_EXAMPLES.map((x) => <li key={x} className="shrink-0"><button onClick={() => ask(x)} className="rounded-full border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:border-slate-500">{x}</button></li>)}</ul>}
      <div aria-live="polite" className="space-y-3">
        {busy && <p className="text-sm text-slate-400">Working it out…</p>}
        {problem && <p role="alert" className="text-sm text-rose-300">{problem}</p>}
        {said && !a && <p className="text-sm">I can’t answer that one. I can tell you why quotes are lost and who to, how many you win, how people, products and lead sources compare, what’s waiting or stuck, your best leads, who might buy again, what’s likely to come in, and what to do first. Add a time, such as “last month”, if you like.</p>}
        {a && <div className="space-y-3">
          {said?.meant && <p className="text-xs text-slate-400">{said.meant}</p>}
          <p className="break-words text-base font-semibold">{a.text}</p>
          {a.rows.length > 0 && <ul className="max-w-2xl space-y-1.5 text-sm">{a.rows.slice(0, all ? 200 : SHOWN).map((r, n) => { const c = onOpen && r.contactId != null ? contacts.find((x) => x.id === r.contactId) : undefined; return (
            <li key={n} className="relative flex flex-wrap justify-between gap-x-3 overflow-hidden rounded px-2 py-1">{!!r.size && most > 0 && <span aria-hidden className="absolute inset-y-0 left-0 rounded bg-slate-800" style={{ width: `${(r.size / most) * 100}%` }} />}
              {c ? <button onClick={() => onOpen!(c)} className="relative min-w-0 break-words text-left underline decoration-slate-600 underline-offset-2 hover:decoration-slate-300">{r.name}</button> : <span className="relative min-w-0 break-words">{r.name}</span>}<span className="relative tabular-nums text-slate-300">{r.says}</span></li>); })}</ul>}
          {a.rows.length > SHOWN && !all && <button onClick={() => setAll(true)} className="text-xs text-amber-300 underline">Show {a.rows.length - SHOWN} more</button>}
          {a.note && <p className="max-w-2xl text-xs text-slate-400">{a.note}</p>}
        </div>}
      </div>
    </section>
  );
}
