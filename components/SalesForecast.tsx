'use client';

// Quotes → Sales forecast: what's agreed, what's likely and the most it could
// be, for this month and the next two (salesForecast.ts).

import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { TrendingUp } from 'lucide-react';
import { dayHere, locale, taxWord } from '../packages/storage/src/country';
import { db } from '../packages/storage/src/db';
import { ENOUGH, ForecastItem, ForecastRecords, salesForecast, withoutMoney } from '../packages/storage/src/salesForecast';
import { home } from '../packages/storage/src/homeCurrency';

const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home(), maximumFractionDigits: 0 });
const name = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString(locale(), { month: 'long', year: 'numeric', timeZone: 'UTC' });
const pct = (n: number) => `${Math.round(n * 100)}%`;
const SURE: Record<ForecastItem['sure'], string> = { agreed: 'Agreed', yes: 'Said yes', quote: 'Waiting for an answer' };

export default function SalesForecast({ money }: { /** They can see the business's money, not only its quotes. */ money: boolean }) {
  const [data, setData] = useState<ForecastRecords | null>(null);
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState(false);
  useEffect(() => {
    if (!open) return;
    const sub = liveQuery(async () => {
      const [quotes, invoices, contacts, orders, jobs, repeats] = await Promise.all([db.quotes.toArray(), db.invoices.toArray(), db.contacts.toArray(), db.table('dispatchOrders').toArray(), db.jobs.toArray(), db.recurringInvoices.toArray()]);
      return { quotes, invoices, contacts, orders, jobs, repeats };
    }).subscribe({ next: setData, error: () => setProblem(true) });
    return () => sub.unsubscribe();
  }, [open]);
  const f = useMemo(() => data && (money ? salesForecast : withoutMoney)(data, dayHere()), [data, money]);
  const top = f ? Math.max(1, f.usual || 0, ...f.months.map(m => m.invoiced + m.most)) : 1;

  return (
    <section aria-label="Sales forecast" className="rounded-2xl border border-slate-800 bg-slate-900/60">
      <h3><button aria-expanded={open} onClick={() => setOpen(o => !o)} className="flex w-full items-center gap-2 p-4 text-left text-sm font-bold text-slate-100"><TrendingUp className="h-4 w-4 text-amber-400" /> Sales forecast <span className="ml-auto text-xs font-normal text-slate-400">{open ? 'Hide' : 'Show'}</span></button></h3>
      {open && problem && <p role="alert" className="px-4 pb-4 text-xs text-rose-300">The forecast couldn’t be worked out. Reload the page to try again.</p>}
      {open && !problem && !f && <p className="px-4 pb-4 text-xs text-slate-400">Adding it up…</p>}
      {open && f && (
        <div className="space-y-4 px-4 pb-4">
          <p className="max-w-3xl text-xs text-slate-400">{money ? `Sales still to come, before ${taxWord()}, from what’s recorded in Biscuit CRM.` : `Quotes and people who’ve said they’ll order, before ${taxWord()}. Jobs, orders and invoices aren’t in it, because your sign-in doesn’t include the business’s money.`} {f.rate
            ? <>Over the last year {f.rate.accepted} of your {f.rate.answered} answered quotes were accepted ({pct(f.rate.accepted / f.rate.answered)}), so open quotes are counted at that. With that many answers, the true figure could be anywhere from {pct(f.rate.low)} to {pct(f.rate.high)}.</>
            : <>{f.answered === 0 ? 'None of your quotes has' : `Only ${f.answered} of your quotes ${f.answered === 1 ? 'has' : 'have'}`} been answered in the last year. Once {ENOUGH} have, Biscuit CRM can say how many of the open ones are likely to come off.</>}</p>
          <div className="grid gap-3 lg:grid-cols-3">
            {f.months.map(m => (
              <article key={m.month} className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
                <h4 className="text-sm font-bold text-white">{name(m.month)}</h4>
                {/* Decoration: every figure is written out below it. */}
                <div aria-hidden="true" className="relative h-2.5 overflow-hidden rounded-full bg-slate-800">
                  <span className="absolute inset-y-0 left-0 bg-sky-900" style={{ width: `${((m.invoiced + m.most) / top) * 100}%` }} />
                  <span className="absolute inset-y-0 left-0 bg-sky-600" style={{ width: `${((m.invoiced + (m.likely ?? m.agreed)) / top) * 100}%` }} />
                  <span className="absolute inset-y-0 left-0 bg-emerald-500" style={{ width: `${((m.invoiced + m.agreed) / top) * 100}%` }} />
                  <span className="absolute inset-y-0 left-0 bg-slate-500" style={{ width: `${(m.invoiced / top) * 100}%` }} />
                </div>
                <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-xs text-slate-300">
                  {m.invoiced > 0 && <><dt><span aria-hidden="true" className="mr-1.5 inline-block h-2 w-2 rounded-full bg-slate-500" />Already invoiced</dt><dd className="text-right tabular-nums">{gbp(m.invoiced)}</dd></>}
                  <dt><span aria-hidden="true" className="mr-1.5 inline-block h-2 w-2 rounded-full bg-emerald-500" />Agreed</dt><dd className="text-right tabular-nums">{gbp(m.agreed)}</dd>
                  <dt className="font-bold text-white"><span aria-hidden="true" className="mr-1.5 inline-block h-2 w-2 rounded-full bg-sky-600" />Likely</dt><dd className="text-right font-bold tabular-nums text-white">{m.likely === null ? 'Can’t say yet' : gbp(m.likely)}</dd>
                  <dt><span aria-hidden="true" className="mr-1.5 inline-block h-2 w-2 rounded-full bg-sky-900" />At most</dt><dd className="text-right tabular-nums">{gbp(m.most)}</dd>
                </dl>
                {m.items.length > 0 && <details className="text-xs"><summary className="cursor-pointer text-slate-400">What’s in it ({m.items.length})</summary><ul className="mt-2 space-y-1.5">{m.items.slice(0, 50).map((i, n) => <li key={n} className="flex gap-2 text-slate-300"><span className="min-w-0 flex-1 break-words">{i.who}<span className="block text-[11px] text-slate-500">{i.what} · {SURE[i.sure]}</span></span><span className="tabular-nums">{gbp(i.amount)}</span></li>)}</ul></details>}
              </article>
            ))}
          </div>
          <ul className="space-y-1 text-xs text-slate-400">
            {f.usual !== null && <li>You’ve invoiced {gbp(f.usual)} a month on average over the last three months.</li>}
            <li>{f.days === null ? 'Open quotes are put in the month they run out, until enough have been accepted to show how long your customers take.' : `Open quotes are put ${f.days === 0 ? 'on the day they’re sent' : `${f.days} ${f.days === 1 ? 'day' : 'days'} after they’re sent`}, which is how long a yes usually takes.`}</li>
            {f.later > 0 && <li>Another {gbp(f.later)} is expected after {name(f.months[2].month)}, if it comes off.</li>}
            {f.uncounted.count > 0 && <li>Not counted: {f.uncounted.count} {f.uncounted.count === 1 ? 'lead' : 'leads'} worth {gbp(f.uncounted.value)} with no quote yet.</li>}
            <li>It can’t know about sales nobody has quoted for, or one big customer changing their mind.</li>
          </ul>
        </div>
      )}
    </section>
  );
}
