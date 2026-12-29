'use client';

// Loyalty on screen: who's earned a reward in Marketing, where a customer
// stands on their panel, and the scheme in Business set-up. Rules in loyalty.ts.

import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { BadgePercent } from 'lucide-react';
import { locale } from '../packages/storage/src/country';
import { Contact, db } from '../packages/storage/src/db';
import { loadStructure } from '../packages/storage/src/approvals';
import type { CreditNote } from '../packages/storage/src/creditNotes';
import { Invoice, ukDate } from '../packages/storage/src/invoicing';
import { Loyalty, standing, Standing, standings } from '../packages/storage/src/loyalty';
import { giveLoyaltyReward } from '../packages/storage/src/loyaltyStore';
import type { PriceRule } from '../packages/storage/src/pricing';
import { loadPriceBook } from '../packages/storage/src/pricingStore';
import { usedBy } from '../packages/storage/src/promos';
import type { Quote } from '../packages/storage/src/quoting';
import { home, homeUnit } from '../packages/storage/src/homeCurrency';

const field = 'bg-slate-950 border border-slate-700 rounded-md px-2 py-1.5 text-xs text-slate-100';
const btn = 'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50';
const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home(), maximumFractionDigits: n % 1 ? 2 : 0 });
const today = () => new Date().toLocaleDateString('sv-SE');
const nameOf = (c: Contact) => c.company || c.name;

interface Data { invoices: Invoice[]; credits: CreditNote[]; rules: PriceRule[]; quotes: Quote[]; scheme?: Loyalty }
function useLoyalty(): Data | null {
  const [d, setD] = useState<Data | null>(null);
  useEffect(() => {
    const s = liveQuery(async () => {
      const [invoices, credits, book, quotes, set] = await Promise.all([db.invoices.toArray(), db.table('creditNotes').toArray(), loadPriceBook(), db.quotes.toArray(), loadStructure()]);
      return { invoices, credits, rules: book.rules, quotes, scheme: set.loyalty };
    }).subscribe({ next: setD, error: (e) => console.warn('Loyalty couldn’t be read', e) });
    return () => s.unsubscribe();
  }, []);
  return d;
}
function says(r: PriceRule, d: Data): string {
  const u = usedBy(r, d.quotes, today()), q = u.won[0] ?? u.out[0];
  return `${r.code}: ${r.breaks[0]?.amount}% off, ${q ? `${u.won[0] ? 'used on' : 'on'} quote ${q.number}` : r.off ? 'switched off' : r.ends && r.ends < today() ? `ran out ${ukDate(r.ends)}` : `until ${ukDate(r.ends)}`}`;
}
function Bar({ s, l }: { s: Standing; l: Loyalty }) {
  return <div className="h-1.5 overflow-hidden rounded-full bg-slate-800" role="progressbar" aria-label={`${nameOf(s.contact)}, towards the next reward`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.floor((s.towards / l.spend) * 100))}><div className="h-full bg-rose-500" style={{ width: `${Math.min(100, (s.towards / l.spend) * 100)}%` }} /></div>;
}
function Give({ s, by, onSaid }: { s: Standing; by: string; onSaid: (ok: boolean, text: string) => void }) {
  const [busy, setBusy] = useState(false);
  if (!s.due) return null;
  return <button disabled={busy} onClick={async () => {
    setBusy(true);
    try { const r = await giveLoyaltyReward(s.contact.id!, by, today()); onSaid(true, `${nameOf(s.contact)}’s code is ${r.code}. Tell them, and put it on their next quote by ${ukDate(r.ends)}.`); }
    catch (e) { onSaid(false, e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }} className={`${btn} bg-emerald-500 text-slate-950`}>Give reward{s.due > 1 ? ` (${s.due} due)` : ''}</button>;
}

/** Marketing → Loyalty. */
export function LoyaltyTab({ contacts, by, onOpenContact }: { contacts: Contact[]; by: string; onOpenContact?: (c: Contact) => void }) {
  const d = useLoyalty();
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const rows = useMemo(() => (d?.scheme ? standings(contacts, d.invoices, d.credits, d.rules, d.scheme) : []), [contacts, d]);
  if (!d) return <p className="text-xs text-slate-400">Loading…</p>;
  const l = d.scheme, due = rows.reduce((a, r) => a + r.due, 0);
  return (
    <section aria-label="Loyalty" className="space-y-4">
      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 text-xs text-slate-300">
        <h2 className="flex items-center gap-2 text-sm font-bold text-white"><BadgePercent className="h-4 w-4 text-rose-400" /> Loyalty</h2>
        {l ? <p className="mt-1">Every {gbp(l.spend)} a customer pays, before VAT, earns {l.off}% off one quote, for {l.days} days. Invoices from {ukDate(l.since)} count.{due > 0 && <strong className="text-amber-300"> {due} {due === 1 ? 'reward is' : 'rewards are'} due.</strong>}</p>
          : <p className="mt-1">There’s no loyalty scheme yet. A director can start one in Management → Business set-up.</p>}
        {l && <p className="mt-1 text-slate-400">A message telling someone about an offer is marketing, so check they’re happy to have those from you first.</p>}
      </div>
      {said && <p role={said.ok ? 'status' : 'alert'} className={`text-xs ${said.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{said.text}</p>}
      {l && !rows.length && <p className="text-xs text-slate-400">Nobody has paid an invoice since {ukDate(l.since)} yet.</p>}
      {l && rows.length > 0 && <ul className="divide-y divide-slate-800 rounded-xl border border-slate-800 bg-slate-950/60">{rows.slice(0, 200).map((s) => (
        <li key={s.contact.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 p-3 text-xs text-slate-300">
          <div className="min-w-0 flex-1 basis-56 space-y-1.5"><p className="flex justify-between gap-2">{onOpenContact ? <button onClick={() => onOpenContact(s.contact)} className="break-words text-left font-semibold text-slate-100 hover:underline">{nameOf(s.contact)}</button> : <b>{nameOf(s.contact)}</b>}<span className="tabular-nums">{gbp(s.towards)} of {gbp(l.spend)}</span></p><Bar s={s} l={l} />
            {s.rewards.map((r) => <p key={r.id} className="text-[11px] text-slate-400">{says(r, d)}</p>)}</div>
          <Give s={s} by={by} onSaid={(ok, text) => setSaid({ ok, text })} />
        </li>
      ))}</ul>}
      {rows.length > 200 && <p className="text-[11px] text-slate-500">The first 200 of {rows.length}, nearest a reward first.</p>}
    </section>
  );
}

/** On a customer's panel, once there's a scheme and they've paid for something. */
export function CustomerLoyalty({ contact, by }: { contact: Contact; by: string }) {
  const d = useLoyalty();
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => setSaid(null), [contact.id]);
  if (!d?.scheme) return null;
  const s = standing(contact, d.invoices, d.credits, d.rules, d.scheme);
  if (!s.spent && !s.rewards.length) return null;
  return <section aria-label="Loyalty" className="space-y-1.5"><h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Loyalty</h3>
    <p className="text-xs text-slate-200">{gbp(s.towards)} of {gbp(d.scheme.spend)} towards {d.scheme.off}% off</p><Bar s={s} l={d.scheme} />
    {s.rewards.map((r) => <p key={r.id} className="text-[11px] text-slate-400">{says(r, d)}</p>)}
    <Give s={s} by={by} onSaid={(ok, text) => setSaid({ ok, text })} />{said && <p role={said.ok ? 'status' : 'alert'} className={`text-[11px] ${said.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{said.text}</p>}</section>;
}

/** In Management → Business set-up. */
export function LoyaltyForm({ value, onChange }: { value?: Loyalty; onChange: (l: Loyalty | undefined) => void }) {
  const n = (k: 'spend' | 'off' | 'days', name: string, step = '1') => <label className="text-[11px] text-slate-400">{name}<input type="number" min={0} step={step} className={`${field} mt-1 block w-32`} value={Number.isFinite(value![k]) ? value![k] : ''} onChange={(e) => onChange({ ...value!, [k]: e.target.value === '' ? 0 : Number(e.target.value) })} /></label>;
  return (
    <section aria-label="Loyalty scheme" className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
      <label className="flex items-center gap-2 text-xs font-bold text-slate-100"><input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked ? { spend: 500, off: 10, days: 90, since: today() } : undefined)} /> Loyalty: money off for customers who keep buying</label>
      <p className="text-[11px] text-slate-400">Counted from invoices they’ve paid. Biscuit CRM tells you who’s earned a reward in Marketing → Loyalty, and gives them a code of their own that works once.</p>
      {value && <div className="flex flex-wrap items-end gap-3">{n('spend', `Spend, before VAT (${homeUnit()})`, 'any')}{n('off', 'Earns (% off)', 'any')}{n('days', 'Lasts (days)')}
        <label className="text-[11px] text-slate-400">Counting from<input type="date" required className={`${field} mt-1 block`} value={value.since} onChange={(e) => e.target.value && onChange({ ...value, since: e.target.value })} /></label></div>}
    </section>
  );
}
