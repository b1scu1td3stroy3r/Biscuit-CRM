'use client';

// Marketing → Results: from a page being opened to money in the bank
// (marketingFigures.ts). Openings are counted on the business's own relay
// (visits.ts) and fetched when this is opened. They aren't kept here.

import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { RefreshCw } from 'lucide-react';
import { locale } from '../packages/storage/src/country';
import { dayAt } from '../packages/storage/src/booking';
import { Contact, db } from '../packages/storage/src/db';
import { formatMoney, Invoice } from '../packages/storage/src/invoicing';
import { Campaign, campaignResult } from '../packages/storage/src/marketing';
import { ENOUGH_OPENINGS, marketingFigures } from '../packages/storage/src/marketingFigures';
import type { Quote } from '../packages/storage/src/quoting';
import { loadRelaySettings } from '../packages/storage/src/relayClient';
import type { Visits } from '../packages/storage/src/visits';
import { Enquiry, loadVisits } from '../packages/storage/src/webFormStore';
import type { WebForm } from '../packages/storage/src/webForms';
import { home, homeSign } from '../packages/storage/src/homeCurrency';

const gbp = (n: number) => formatMoney(n, home());
const PERIODS: [number | null, string][] = [[30, '30 days'], [90, '90 days'], [null, 'All time']];

function Table({ label, heads, rows }: { label: string; heads: string[]; rows: { key: string; cells: React.ReactNode[] }[] }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-800">
      <table aria-label={label} className="stack-on-phone w-full text-left text-xs text-slate-300">
        <thead className="bg-slate-950 text-slate-400 border-b border-slate-800"><tr>{heads.map((h, i) => <th key={h} className={`py-2.5 px-3 ${i ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-slate-800/60 bg-slate-900/60">
          {rows.map(r => <tr key={r.key}>{r.cells.map((c, i) => <td key={i} data-label={i ? heads[i] : undefined} className={`py-2 px-3 ${i ? 'text-right tabular-nums' : 'font-semibold text-white break-words'}`}>{c}</td>)}</tr>)}
        </tbody>
      </table>
    </div>
  );
}

function Card({ title, value, note }: { title: string; value: string; note?: string }) {
  return <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4"><p className="text-xs text-slate-400">{title}</p><p className="mt-1 text-2xl font-bold tabular-nums text-white">{value}</p>{note && <p className="mt-1 text-[11px] text-slate-400">{note}</p>}</div>;
}

export default function MarketingResults({ campaigns, contacts, invoices }: { campaigns: Campaign[]; contacts: Contact[]; invoices: Invoice[] }) {
  const [days, setDays] = useState<number | null>(30);
  const [visits, setVisits] = useState<Visits[]>([]);
  const [state, setState] = useState<{ busy: boolean; problem: string }>({ busy: false, problem: '' });
  const [rest, setRest] = useState<{ enquiries: Enquiry[]; forms: WebForm[]; quotes: Quote[] } | null>(null);
  const relay = !!loadRelaySettings();

  const fetchVisits = async () => {
    if (!loadRelaySettings()) return;
    setState({ busy: true, problem: '' });
    try { setVisits(await loadVisits()); setState({ busy: false, problem: '' }); } catch (e: any) { setState({ busy: false, problem: e.message }); }
  };
  useEffect(() => { fetchVisits(); }, []);
  useEffect(() => {
    const sub = liveQuery(async () => {
      const [enquiries, forms, quotes] = await Promise.all([db.enquiries.toArray(), db.webForms.toArray(), db.quotes.toArray()]);
      return { enquiries, forms, quotes };
    }).subscribe({ next: setRest, error: () => setState({ busy: false, problem: 'Your enquiries couldn’t be read. Reload the page to try again.' }) });
    return () => sub.unsubscribe();
  }, []);

  const f = useMemo(() => rest && marketingFigures({ ...rest, visits, contacts, invoices, campaigns }, days, dayAt(Date.now(), 'Europe/London')), [rest, visits, contacts, invoices, campaigns, days]);
  const sent = useMemo(() => campaigns.map(c => ({ c, r: campaignResult(c, contacts as any, invoices) })), [campaigns, contacts, invoices]);
  if (!f) return <p className="text-xs text-slate-400">{state.problem || 'Adding it up…'}</p>;

  const counting = relay && !state.problem;
  const leads = f.sources.reduce((a, s) => ({ leads: a.leads + s.leads, bought: a.bought + s.bought, paid: a.paid + s.paid }), { leads: 0, bought: 0, paid: 0 });
  const versus = (n: number | null | undefined) => (n === null || n === undefined ? undefined : `${n} in the ${days} days before`);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label="Period" className="flex gap-1">{PERIODS.map(([n, label]) => <button key={label} aria-pressed={days === n} onClick={() => setDays(n)} className={`rounded-lg px-3 py-1.5 text-xs font-bold ${days === n ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-slate-200'}`}>{label}</button>)}</div>
        {relay && <button disabled={state.busy} onClick={fetchVisits} className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-[11px] font-bold text-slate-200 disabled:opacity-40"><RefreshCw className={`h-3 w-3 ${state.busy ? 'animate-spin' : ''}`} /> Update</button>}
      </div>
      {state.problem && <p role="alert" className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-200">{state.problem}</p>}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card title="Pages opened" value={counting ? f.opened.toLocaleString(locale()) : '–'} note={!relay ? 'Connect your relay under Website forms to count these' : !counting ? undefined : f.since ? versus(f.before?.opened) || `Counted since ${new Date(f.since).toLocaleDateString(locale(), { day: 'numeric', month: 'long' })}` : 'Nothing counted yet'} />
        <Card title="Enquiries" value={f.enquiries.toLocaleString(locale())} note={!counting ? versus(f.before?.enquiries) : f.rate !== null ? `${f.rate}% of openings` : f.opened ? `A percentage appears after ${ENOUGH_OPENINGS} openings` : versus(f.before?.enquiries)} />
        <Card title="New leads, from anywhere" value={leads.leads.toLocaleString(locale())} note={`${leads.bought} ${leads.bought === 1 ? 'has' : 'have'} bought so far`} />
        <Card title="Paid by those leads" value={gbp(leads.paid)} note="So far, including VAT" />
      </div>

      <section className="space-y-2" aria-label="Where enquiries came from">
        <h3 className="text-xs font-bold text-white">Where website enquiries came from</h3>
        {f.places.length === 0 ? <p className="text-xs text-slate-500">Nothing in this period.</p> : (
          <Table label="Where website enquiries came from" heads={['From', 'Opened', 'Enquiries', 'New leads', 'Quoted or bought', 'Bought', 'Paid']}
            rows={f.places.map(p => ({ key: p.from, cells: [p.name, p.opened === null || !counting ? '–' : p.opened, p.enquiries, p.leads, p.quoted, p.bought, gbp(p.paid)] }))} />
        )}
        <p className="text-[11px] text-slate-500">Openings, not people: someone who comes back counts twice. Browsers and apps often hide where a visitor came from, and those show as “Straight to the page”. For adverts and posts, use <b>Link for an advert or post</b> on the form, and links to your forms in campaign emails say which campaign by themselves.</p>
      </section>

      {f.forms.length > 0 && <section className="space-y-2" aria-label="By form"><h3 className="text-xs font-bold text-white">By form</h3>
        <Table label="By form" heads={['Form', 'Opened', 'Enquiries']} rows={f.forms.map(x => ({ key: x.id, cells: [x.name, counting ? x.opened : '–', x.enquiries] }))} /></section>}

      <section className="space-y-2" aria-label="By lead source">
        <h3 className="text-xs font-bold text-white">Every new lead, by source</h3>
        {f.sources.length === 0 ? <p className="text-xs text-slate-500">No leads were added in this period.</p> : (
          <Table label="By lead source" heads={['Source', 'Leads', 'Quoted or bought', 'Bought', 'Paid']} rows={f.sources.map(s => ({ key: s.source, cells: [s.source, s.leads, s.quoted, s.leads ? `${s.bought} (${Math.round((s.bought / s.leads) * 100)}%)` : 0, gbp(s.paid)] }))} />
        )}
        <p className="text-[11px] text-slate-500">Leads are followed from when they were added, so a recent period will still grow.{f.undated > 0 && ` ${f.undated} ${f.undated === 1 ? 'customer has' : 'customers have'} no date and only ${f.undated === 1 ? 'shows' : 'show'} under All time.`}</p>
      </section>

      <section className="space-y-2" aria-label="By campaign">
        <h3 className="text-xs font-bold text-white">By campaign, all time</h3>
        {sent.length === 0 ? <p className="text-xs text-slate-500">No campaigns yet.</p> : (
          <Table label="By campaign" heads={['Campaign', 'Emailed', 'Leads', 'Customers', 'Invoiced', 'Paid', 'Cost', `Return per ${homeSign()}1`]}
            rows={sent.map(({ c, r }) => ({ key: c.id, cells: [<>{c.name || 'Untitled'} <span className="font-mono text-[10px] font-normal text-slate-500">{c.code}</span></>, r.sent, r.leads, r.customers, gbp(r.invoicedGBP), gbp(r.paidGBP), r.cost ? gbp(r.cost) : '–', r.returnPerPound != null ? gbp(r.returnPerPound) : '–'] }))} />
        )}
        <p className="text-[11px] text-slate-500">A lead counts for a campaign when its source is the campaign’s code. An enquiry through a campaign’s link sets that by itself, or choose it under Audience. Biscuit CRM doesn’t track who opens an email.</p>
      </section>
    </div>
  );
}
