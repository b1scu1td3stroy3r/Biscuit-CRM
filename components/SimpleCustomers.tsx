'use client';

// Customers as one searchable list, with what each owes. Opening one shows the
// same details panel as the pipeline board.

import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { Phone, Plus, Search } from 'lucide-react';
import { dayHere, locale } from '../packages/storage/src/country';
import { byScore } from '../packages/storage/src/leadScore';
import { Contact, db } from '../packages/storage/src/db';
import type { Invoice } from '../packages/storage/src/invoicing';
import { LeadBadge, useLeadScores } from './LeadScore';
import LongList from './LongList';
import { useGroups } from './useGroups';
import { CustomerFilter, customerRows } from '../packages/storage/src/simpleView';
import { home } from '../packages/storage/src/homeCurrency';

const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home() });
const FILTERS: [CustomerFilter, string][] = [['all', 'Everyone'], ['customers', 'Customers'], ['leads', 'Not bought yet'], ['owing', 'Owes you money']];

interface Props {
  contacts: Contact[];
  onAdd: () => void;
  onOpen: (c: Contact) => void;
  onQuote: (c: Contact) => void;
  onInvoice: (c: Contact) => void;
}

export default function SimpleCustomers({ contacts, onAdd, onOpen, onQuote, onInvoice }: Props) {
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<CustomerFilter>('all');
  useEffect(() => {
    const sub = liveQuery(() => db.invoices.toArray()).subscribe({ next: setInvoices, error: () => {} });
    return () => sub.unsubscribe();
  }, []);
  const scores = useLeadScores(contacts);
  const groups = useGroups(contacts), [groupId, setGroupId] = useState('');
  const group = groups?.groups.find((g) => g.id === groupId);
  const rows = useMemo(() => {
    const list = customerRows(group ? groups!.find(group) : contacts, invoices, dayHere(), search, filter);
    return filter === 'leads' ? list.sort((a, b) => byScore(scores)(a.contact, b.contact)) : list;
  }, [contacts, invoices, search, filter, scores, groups, group]);
  const act = 'rounded-lg border border-slate-700 px-3 py-2 text-sm font-semibold text-slate-200 hover:bg-slate-800';
  return (
    <section aria-label="Customers" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold">Customers</h2>
        <button onClick={onAdd} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-bold text-slate-950 hover:bg-emerald-400"><Plus className="h-4 w-4" /> Add a customer</button>
      </div>
      {contacts.length > 0 && (
        <div className="flex flex-col gap-3 md:flex-row md:items-center">
          <label className="relative block flex-1"><Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, email or phone" aria-label="Search customers" className="w-full rounded-lg border border-slate-700 bg-slate-950 py-2 pl-9 pr-3 text-sm" />
          </label>
          <div className="flex flex-wrap gap-1" role="group" aria-label="Show">
            {FILTERS.map(([id, label]) => <button key={id} aria-pressed={filter === id} onClick={() => setFilter(id)} className={`rounded-lg px-3 py-2 text-sm ${filter === id ? 'bg-slate-700 font-semibold text-white' : 'text-slate-300 hover:bg-slate-800'}`}>{label}</button>)}
            {!!groups?.groups.length && <select aria-label="Group" value={group ? groupId : ''} onChange={(e) => setGroupId(e.target.value)} className="max-w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-300"><option value="">Any group</option>{groups.groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>}
          </div>
        </div>
      )}
      {rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-700 p-8 text-center text-sm text-slate-400">{contacts.length ? 'Nobody matches that.' : 'No customers yet. Add your first, or import them all from More.'}</p>
      ) : (
        <LongList items={rows} on={`${filter}|${groupId}|${search}`}>{(some) => (
        <ul className="divide-y divide-slate-800 rounded-xl border border-slate-800 bg-slate-900/40">
          {some.map((r) => (
            <li key={r.contact.id} className="flex flex-col gap-3 p-4 md:flex-row md:items-center">
              <button onClick={() => onOpen(r.contact)} className="min-w-0 flex-1 text-left">
                <span className="block truncate text-sm font-bold text-slate-100 hover:text-amber-300">{r.name}</span>
                <span className="block truncate text-xs text-slate-400">{[r.person, r.contact.email, r.lead ? 'Not bought yet' : ''].filter(Boolean).join(' · ')}</span>
              </button>
              <LeadBadge score={scores.get(r.contact.id!)} className="self-start md:self-auto" />
              {r.owed > 0 && <span className={`text-sm font-semibold ${r.overdue ? 'text-rose-300' : 'text-slate-200'}`}>{gbp(r.owed)} {r.overdue ? 'overdue' : 'owed'}</span>}
              <span className="flex gap-2">
                {r.contact.phone && <a href={`tel:${r.contact.phone.replace(/[^0-9+]/g, '')}`} aria-label={`Call ${r.name}`} className={`${act} inline-flex items-center`}><Phone className="h-4 w-4" /></a>}
                <button onClick={() => onQuote(r.contact)} aria-label={`Quote for ${r.name}`} className={act}>Quote</button>
                <button onClick={() => onInvoice(r.contact)} aria-label={`Invoice ${r.name}`} className={act}>Invoice</button>
              </span>
            </li>
          ))}
        </ul>
        )}</LongList>
      )}
    </section>
  );
}
