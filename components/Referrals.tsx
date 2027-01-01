'use client';

// Referrals on screen: who sent a customer on their panel, the list in
// Marketing, and the reward in Business set-up. Rules in referrals.ts.

import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { Gift } from 'lucide-react';
import { locale, taxWord } from '../packages/storage/src/country';
import { Contact, db } from '../packages/storage/src/db';
import { loadStructure } from '../packages/storage/src/approvals';
import type { CreditNote } from '../packages/storage/src/creditNotes';
import type { Invoice } from '../packages/storage/src/invoicing';
import { given, Referred, ReferralReward, referrals, saysReward, tidy } from '../packages/storage/src/referrals';
import { giveReward, setReferrer, undoReward } from '../packages/storage/src/referralStore';
import { home, homeUnit } from '../packages/storage/src/homeCurrency';

const field = 'bg-slate-950 border border-slate-700 rounded-md px-2 py-1.5 text-xs text-slate-100';
const btn = 'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50';
const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home() });
const nameOf = (c: Contact) => c.company || c.name;
const day = (iso?: string) => (iso ? new Date(iso).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** On a customer's panel. */
export function ReferredBy({ contact: opened, onChanged }: { contact: Contact; onChanged: () => void }) {
  const [people, setPeople] = useState<Contact[] | null>(null);
  const [editing, setEditing] = useState(false);
  const [pick, setPick] = useState('');
  const [name, setName] = useState('');
  const [said, setSaid] = useState('');
  useEffect(() => { const s = liveQuery(() => db.contacts.toArray()).subscribe({ next: setPeople, error: () => {} }); return () => s.unsubscribe(); }, []);
  useEffect(() => { setEditing(false); setSaid(''); }, [opened.id]);
  if (!people) return null;
  const contact = people.find((c) => c.id === opened.id) ?? opened;
  const from = people.find((c) => c.id === contact.referredById && !c.isDeleted);
  const who = from ? nameOf(from) : tidy(contact.referredBy);
  const open = () => { setPick(from ? String(from.id) : who ? 'other' : ''); setName(from ? '' : who); setSaid(''); setEditing(true); };
  const save = async (to: { id?: number; name?: string }) => {
    try { await setReferrer(contact.id!, to); setEditing(false); onChanged(); } catch (e) { setSaid(why(e)); }
  };
  return (
    <section aria-label="Referred by">
      <h3 className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-1">Sent by</h3>
      {!editing ? (
        <p className="flex items-center gap-2 text-xs text-slate-200"><span className="min-w-0 break-words">{who || 'Nobody recorded'}</span>
          {!given(contact) && <button onClick={open} className="text-indigo-300 underline">{who ? 'Change' : 'Add who sent them'}</button>}</p>
      ) : (
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); save(pick === 'other' ? { name } : { id: Number(pick) }); }}>
          <select aria-label="Who sent them" value={pick} onChange={(e) => setPick(e.target.value)} className={`${field} w-full`}>
            <option value="" disabled>Choose…</option>
            <option value="other">Someone who isn’t a customer</option>
            {people.filter((c) => !c.isDeleted && c.id !== contact.id).sort((a, b) => nameOf(a).localeCompare(nameOf(b))).map((c) => <option key={c.id} value={c.id}>{nameOf(c)}</option>)}
          </select>
          {pick === 'other' && <input aria-label="Their name" maxLength={120} placeholder="A partner, supplier or friend" value={name} onChange={(e) => setName(e.target.value)} className={`${field} w-full`} />}
          <div className="flex gap-2"><button disabled={!pick || (pick === 'other' && !tidy(name))} className={`${btn} bg-amber-500 text-slate-950`}>Save</button>
            {who && <button type="button" onClick={() => save({})} className={`${btn} text-rose-300`}>Take off</button>}
            <button type="button" onClick={() => setEditing(false)} className={`${btn} text-slate-400`}>Cancel</button></div>
        </form>
      )}
      {said && <p role="alert" className="mt-1 text-[11px] text-rose-300">{said}</p>}
    </section>
  );
}

/** Marketing → Referrals. */
export function ReferralsPanel({ contacts, by, onOpenContact, onChanged }: { contacts: Contact[]; by: string; onOpenContact?: (c: Contact) => void; onChanged: () => void }) {
  const [data, setData] = useState<{ invoices: Invoice[]; credits: CreditNote[]; reward?: ReferralReward } | null>(null);
  const [giving, setGiving] = useState<{ id: number; amount: string; note: string } | null>(null);
  const [said, setSaid] = useState('');
  useEffect(() => {
    const s = liveQuery(async () => {
      const [invoices, credits, set] = await Promise.all([db.invoices.toArray(), db.table('creditNotes').toArray(), loadStructure()]);
      return { invoices, credits, reward: set.referralReward };
    }).subscribe({ next: setData, error: () => setSaid('Referrals couldn’t be read. Reload the page to try again.') });
    return () => s.unsubscribe();
  }, []);
  const rows = useMemo(() => (data ? referrals(contacts, data.invoices, data.credits, data.reward) : []), [contacts, data]);
  if (!data) return <p className="text-xs text-slate-400">{said || 'Loading referrals…'}</p>;
  const run = async (f: () => Promise<void>) => { setSaid(''); try { await f(); setGiving(null); onChanged(); } catch (e) { setSaid(why(e)); } };
  const total = rows.reduce((a, r) => a + r.sales, 0), due = rows.reduce((a, r) => a + r.due, 0), count = rows.reduce((a, r) => a + r.people.length, 0);
  const state = (p: Referred) => (p.state === 'given' ? given(p.contact)!.amount > 0 ? `${gbp(p.reward)} given ${day(given(p.contact)!.at)} by ${given(p.contact)!.by}` : `No reward, noted ${day(given(p.contact)!.at)} by ${given(p.contact)!.by}`
    : p.state === 'due' ? `${gbp(p.reward)} due: they paid ${p.invoice} on ${day(p.paidOn)}` : p.state === 'waiting' ? 'Reward due once they’ve paid an invoice' : '');
  return (
    <section aria-label="Referrals" className="space-y-4">
      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 text-xs text-slate-300">
        <h2 className="flex items-center gap-2 text-sm font-bold text-white"><Gift className="h-4 w-4 text-rose-400" /> Referrals</h2>
        <p className="mt-1">{count ? <>{count} {count === 1 ? 'customer was' : 'customers were'} sent to you, worth <strong className="text-white">{gbp(total)}</strong> invoiced before {taxWord()}.{due > 0 && <> <strong className="text-amber-300">{gbp(due)}</strong> in rewards is due.</>}</> : 'Nobody’s down as having sent you a customer yet. Open a customer and choose Add who sent them.'}</p>
        <p className="mt-1 text-slate-400">{data.reward ? <>Reward: {saysReward(data.reward)}, once the new customer has paid an invoice in full.</> : 'No reward is set.'} A director can change it in Management → Business set-up.</p>
      </div>
      {said && <p role="alert" className="text-xs text-rose-300">{said}</p>}
      {rows.map((r) => { const c = contacts.find((x) => x.id === r.contactId); return (
        <article key={r.key} className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-300">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="font-bold text-slate-100">{c && onOpenContact ? <button onClick={() => onOpenContact(c)} className="hover:underline">{r.name}</button> : r.name}</h3>
            <span>{r.people.length} sent · {gbp(r.sales)}{r.due > 0 && <span className="text-amber-300"> · {gbp(r.due)} due</span>}{r.given > 0 && <span className="text-emerald-300"> · {gbp(r.given)} given</span>}</span>
          </div>
          <ul className="mt-2 divide-y divide-slate-800">
            {r.people.map((p) => { const id = p.contact.id!; return (
              <li key={id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2">
                <span className="min-w-0 flex-1 basis-48 break-words">{onOpenContact ? <button onClick={() => onOpenContact(p.contact)} className="font-semibold text-slate-100 hover:underline">{nameOf(p.contact)}</button> : nameOf(p.contact)} · {gbp(p.sales)}<span className="block text-[11px] text-slate-400">{state(p)}{p.state === 'given' && given(p.contact)!.note ? `. ${given(p.contact)!.note}` : ''}</span></span>
                {p.state === 'due' && giving?.id !== id && <button onClick={() => { setSaid(''); setGiving({ id, amount: String(p.reward), note: '' }); }} className={`${btn} bg-emerald-500 text-slate-950`}>Reward given…</button>}
                {p.state === 'given' && <button onClick={() => { if (confirm(`Take the note of this reward off ${nameOf(p.contact)}? It doesn’t get any money back.`)) run(() => undoReward(id, by)); }} className={`${btn} text-slate-400`}>Undo</button>}
                {giving?.id === id && (
                  <form className="flex w-full flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); run(() => giveReward(id, giving.amount.trim() ? Number(giving.amount) : NaN, by, giving.note)); }}>
                    <label className="text-[11px] text-slate-400">Worth ({homeUnit()}), or 0 for none<input type="number" min={0} step="0.01" value={giving.amount} onChange={(e) => setGiving({ ...giving, amount: e.target.value })} className={`${field} mt-1 block w-28`} /></label>
                    <label className="flex-1 text-[11px] text-slate-400">How (optional)<input maxLength={120} placeholder="Gift card, bank transfer, money off" value={giving.note} onChange={(e) => setGiving({ ...giving, note: e.target.value })} className={`${field} mt-1 block w-full`} /></label>
                    <button className={`${btn} bg-emerald-500 text-slate-950`}>Save</button><button type="button" onClick={() => setGiving(null)} className={`${btn} text-slate-400`}>Cancel</button>
                  </form>
                )}
              </li>
            ); })}
          </ul>
        </article>
      ); })}
      {count > 0 && <p className="text-[11px] text-slate-500">This is a note that you’ve given a reward. It doesn’t move money or go in your accounts, so record what it cost in Finance too.</p>}
    </section>
  );
}

/** In Management → Business set-up. */
export function ReferralForm({ value, onChange }: { value?: ReferralReward; onChange: (r: ReferralReward | undefined) => void }) {
  return (
    <section aria-label="Referral reward" className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-2">
      <h3 className="text-xs font-bold text-slate-100">Reward for sending a customer</h3>
      <p className="text-[11px] text-slate-400">Due once the new customer has paid an invoice in full. Biscuit CRM tells you who’s owed one in Marketing → Referrals.</p>
      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
        <select aria-label="Kind of reward" className={field} value={value?.kind ?? 'none'} onChange={(e) => onChange(e.target.value === 'none' ? undefined : { kind: e.target.value as ReferralReward['kind'], value: value?.value || (e.target.value === 'amount' ? 25 : 5) })}>
          <option value="none">No reward</option><option value="amount">A set amount ({homeUnit()})</option><option value="percent">A share of their first paid invoice (%)</option>
        </select>
        {value && <input aria-label={value.kind === 'amount' ? `Reward (${homeUnit()})` : 'Reward as a percentage'} type="number" min={0} step="0.01" className={`${field} w-28`} value={value.value} onChange={(e) => onChange({ ...value, value: Number(e.target.value) })} />}
      </div>
    </section>
  );
}
