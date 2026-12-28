'use client';

// Ordering in the customer portal, on Biscuit's side: what's on the list, who
// can order, and an order waiting for someone to say yes or no.

import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { AlertTriangle, ShoppingCart } from 'lucide-react';
import { locale, taxWord } from '../packages/storage/src/country';
import { Contact, db, EmployeeProfile, InventoryItem } from '../packages/storage/src/db';
import { loadInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import type { CompanyDetails } from '../packages/storage/src/invoicing';
import { mailStatus, mailtoLink, sendMail } from '../packages/storage/src/mailer';
import { orderReference } from '../packages/storage/src/portalOrder';
import { confirmOrder, declineOrder, lookAt, LookedAt, orderEmail, OrderRequest, PriceChoice, setOffered, setOrdering } from '../packages/storage/src/portalOrderStore';
import { isOffered, offerProblem } from '../packages/storage/src/portalShop';
import { home } from '../packages/storage/src/homeCurrency';

const btn = 'px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition disabled:opacity-40 disabled:cursor-not-allowed';
const input = 'w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-hidden focus:border-amber-400';
const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home(), maximumFractionDigits: 4 });
const when = (at: string) => new Date(at).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const said = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function useOrderRequests(): OrderRequest[] {
  const [rows, setRows] = useState<OrderRequest[]>([]);
  useEffect(() => { const s = liveQuery(() => db.portalOrders.where('state').equals('new').toArray()).subscribe({ next: (r) => setRows(r.sort((a, b) => a.at.localeCompare(b.at))), error: () => setRows([]) }); return () => s.unsubscribe(); }, []);
  return rows;
}

/** Tells the customer, once it's been dealt with. Returns what to say about it. */
async function tell(id: string): Promise<string> {
  const m = await orderEmail(id);
  if (!m) return 'They have no email address on their record, so ring them.';
  if (!(await mailStatus()).canSend) { window.location.href = mailtoLink({ ...m, to: [m.to] }); return `An email to ${m.to} has opened in your mail app. Press send there.`; }
  try { await sendMail({ to: [m.to], subject: m.subject, text: m.text }); return `Emailed ${m.to}.`; } catch (e) { return `The email to ${m.to} didn’t go: ${said(e)} Ring them instead.`; }
}

export function PortalOrderCard({ request: r, by, me }: { request: OrderRequest; by: string; me?: EmployeeProfile }) {
  const [seen, setSeen] = useState<LookedAt | { problem: string } | null>(null);
  const [price, setPrice] = useState<PriceChoice | ''>(''), [route, setRoute] = useState<'Invoice Terms' | 'Immediate Card'>('Invoice Terms');
  const [email, setEmail] = useState(true), [no, setNo] = useState(false), [why, setWhy] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => { const s = liveQuery(() => lookAt(r)).subscribe({ next: setSeen, error: () => setSeen({ problem: 'This couldn’t be checked. Reload the page to try again.' }) }); return () => s.unsubscribe(); }, [r]);
  const act = async (f: () => Promise<string>) => { setBusy(true); setError(''); try { alert(await f()); } catch (e) { setError(said(e)); } finally { setBusy(false); } };
  if (!seen) return <p className="text-xs text-slate-400">Checking the order…</p>;
  const ok = 'problem' in seen ? null : seen, name = ok ? ok.contact.company || ok.contact.name : 'A customer';
  const use: PriceChoice = ok?.differs ? price || 'today' : 'today', t = ok?.[use];
  const confirmIt = () => act(async () => {
    const done = await confirmOrder(r.id, { price: use, route, total: t!.total }, me, by), told = email ? await tell(r.id) : 'They haven’t been emailed.';
    return `Order ${done.orderNumber} is with Operations to pick.${done.shortfalls.length ? `\n\nOn back order:\n${done.shortfalls.map((s) => `• ${s.name}: ${s.short}`).join('\n')}` : ''}\n\n${told}`;
  });
  return (
    <article aria-label={`Order from ${name}`} className="space-y-3 rounded-lg border border-emerald-500/40 bg-emerald-500/5 p-3 text-xs text-slate-200">
      <p className="flex gap-1.5"><ShoppingCart className="h-4 w-4 shrink-0 text-emerald-300" /><span className="min-w-0 break-words"><b>{name} would like to order.</b> Sent {when(r.at)}, reference {orderReference(r.id)}{r.po ? `, their order number ${r.po}` : ''}. Nothing’s agreed until you confirm it.</span></p>
      {ok && ok.warn.map((w) => <p key={w} role="alert" className="flex gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-amber-100"><AlertTriangle className="h-4 w-4 shrink-0" /> {w}</p>)}
      <div className="overflow-x-auto"><table className="w-full text-left">
        <thead className="text-slate-400"><tr><th className="py-1 pr-2 font-semibold">Item</th><th className="py-1 pr-2 text-right font-semibold">Qty</th><th className="py-1 pr-2 text-right font-semibold">They were shown</th>{ok && <th className="py-1 text-right font-semibold">Today</th>}</tr></thead>
        <tbody className="divide-y divide-slate-800">{ok ? ok.lines.map((l) => <tr key={l.sku}><td className="py-1.5 pr-2 break-words">{l.name}{l.was && <span className="block text-amber-200">They were shown “{l.was}”</span>}{l.short > 0 && <span className="block text-amber-200">{l.short} would go on back order</span>}</td><td className="py-1.5 pr-2 text-right">{l.qty}</td><td className="py-1.5 pr-2 text-right">{gbp(l.shown)}</td><td className={`py-1.5 text-right ${l.shown !== l.today ? 'font-bold text-amber-200' : ''}`}>{gbp(l.today)}</td></tr>)
          : r.lines.map((l) => <tr key={l.id}><td className="py-1.5 pr-2 break-words">{l.name}</td><td className="py-1.5 pr-2 text-right">{l.qty}</td><td className="py-1.5 pr-2 text-right">{gbp(l.each)}</td></tr>)}</tbody>
      </table></div>
      {r.note && <div className="space-y-1 rounded-lg border border-slate-700 bg-slate-950/60 p-2.5"><p className="font-semibold text-slate-300">Their note</p><p className="whitespace-pre-wrap break-words">{r.note}</p><p className="text-slate-400">If it asks you to send it somewhere else, or to change their details, ring them on a number you already have. Don’t use one from the note.</p></div>}
      {ok && (
        <>
          <p className="whitespace-pre-wrap text-slate-300"><span className="font-semibold">Going to:</span> {ok.contact.shippingAddress}</p>
          {ok.differs && <fieldset className="space-y-1"><legend className="font-semibold text-amber-100">What it costs has changed since they saw it. Which will you charge?</legend>
            {([['today', 'Today’s price'], ['shown', 'What they were shown']] as const).map(([k, label]) => <label key={k} className="flex items-center gap-2"><input type="radio" name={`price-${r.id}`} checked={use === k} onChange={() => setPrice(k)} /> {label}: {gbp(ok[k].total)} with {taxWord()}</label>)}{use === 'today' && ok.today.total > ok.shown.total && <p className="text-amber-200">That’s more than they were shown, so they haven’t agreed to it. Ring them first.</p>}</fieldset>}
          <p><b className="text-white">{gbp(t!.total)}</b> with {taxWord()}, {gbp(t!.net)} before. {!ok.differs && Math.abs(r.shown.total - t!.total) < 0.005 && 'That’s what they were shown.'}</p>
          <fieldset className="flex flex-wrap gap-x-4 gap-y-1"><legend className="mb-1 font-semibold text-slate-300">How they’ll pay</legend>
            {([['Invoice Terms', 'On account, with an invoice'], ['Immediate Card', 'Up front, before it’s sent']] as const).map(([v, label]) => <label key={v} className="flex items-center gap-2"><input type="radio" name={`route-${r.id}`} checked={route === v} onChange={() => setRoute(v)} /> {label}</label>)}</fieldset>
          {ok.hold && <p className="text-amber-200">They’re on credit hold, so it can’t go on account: {ok.hold}. They haven’t been told this.</p>}
        </>
      )}
      {!ok && <p className="text-amber-200">{(seen as { problem: string }).problem}</p>}
      <label className="flex items-center gap-2"><input type="checkbox" checked={email} onChange={(e) => setEmail(e.target.checked)} /> Email them to say so</label>
      {error && <p role="alert" className="text-rose-300">{error}</p>}
      {no ? (
        <form onSubmit={(e) => { e.preventDefault(); act(async () => { await declineOrder(r.id, why, by); return `Turned down. They’ll see why on their page.\n\n${email ? await tell(r.id) : 'They haven’t been emailed.'}`; }); }} className="space-y-2">
          <label className="block space-y-1 text-slate-300">Why? They’ll see this.<textarea required rows={2} maxLength={1000} className={input} value={why} onChange={(e) => setWhy(e.target.value)} /></label>
          <div className="flex gap-1.5"><button disabled={busy || !why.trim()} className={`${btn} bg-rose-600 text-white`}>Say no</button><button type="button" onClick={() => setNo(false)} className={`${btn} text-slate-300`}>Back</button></div>
        </form>
      ) : <div className="flex flex-wrap gap-1.5">{ok && <button disabled={busy || (!!ok.hold && route === 'Invoice Terms')} onClick={confirmIt} className={`${btn} bg-emerald-500 text-slate-950`}>Confirm the order</button>}<button disabled={busy} onClick={() => setNo(true)} className={`${btn} bg-slate-800 text-slate-200`}>Say no…</button></div>}
    </article>
  );
}

/** On one customer: whether they can order. */
export function OrderingSwitch({ contact, by }: { contact: Contact; by?: string }) {
  const [now, setNow] = useState<Contact>(contact), [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => { const s = liveQuery(() => db.contacts.get(contact.id!)).subscribe({ next: (c) => c && setNow(c), error: () => {} }); return () => s.unsubscribe(); }, [contact.id]);
  const on = !!now.ordering, name = now.company || now.name;
  const change = async () => {
    if (!on && !confirm(`Does ${name} buy as a business?\n\nPress OK only if they do. A sole trader buying for their business counts. Someone buying for home doesn’t, and can’t order here yet.\n\nThey’ll see the items on your list at their own prices, and orders go to:\n\n${now.shippingAddress || 'No delivery address yet'}`)) return;
    setBusy(true); setError('');
    try { await setOrdering(contact.id!, !on, by || 'Someone', true); } catch (e) { setError(said(e)); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-1 border-t border-slate-800 pt-2">
      <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-slate-300">{on ? `Can order from your list. Switched on by ${now.ordering!.by}.` : 'Can’t order here.'}</span>
        <button disabled={busy} onClick={change} className={`${btn} bg-slate-800 text-slate-200`}><ShoppingCart className="h-3 w-3" /> {on ? 'Stop them ordering' : 'Let them order'}</button></div>
      {on && !String(now.shippingAddress || '').trim() && <p className="text-amber-200">They have no delivery address, so they can’t see the list. Add one.</p>}
      {error && <p role="alert" className="text-rose-300">{error}</p>}
    </div>
  );
}

/** Which stock items are on the list. The same list for everyone who can order, at each one's own prices. */
export function OfferList() {
  const [items, setItems] = useState<InventoryItem[] | null>(null), [company, setCompany] = useState<CompanyDetails | undefined>(), [q, setQ] = useState(''), [error, setError] = useState('');
  useEffect(() => { const s = liveQuery(() => Promise.all([db.inventory.toArray(), loadInvoiceSettings()])).subscribe({ next: ([i, set]) => { setItems(i.sort((a, b) => a.name.localeCompare(b.name))); setCompany(set.company); }, error: () => setItems([]) }); return () => s.unsubscribe(); }, []);
  if (!items) return null;
  const on = items.filter(isOffered), stuck = on.filter((i) => offerProblem(i, company)), f = q.trim().toLowerCase(), shown = (f ? items.filter((i) => `${i.name} ${i.sku}`.toLowerCase().includes(f)) : items).slice(0, 100);
  return (
    <details className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
      <summary className="cursor-pointer text-sm font-bold text-white">What customers can order ({on.length})</summary>
      <div className="mt-3 space-y-3 text-xs">
        <p className="max-w-2xl text-slate-400">Tick what goes on the list. Only customers you’ve let order see it, at their own prices. They see “In stock”, “Only a few left” or “Not in stock”, never how many you have. “A few” is at or below the item’s reorder point.</p>
        {stuck.length > 0 && <p role="alert" className="text-amber-200">Customers can’t see {stuck.map((i) => i.name).join(', ')} until that’s put right.</p>}
        {error && <p role="alert" className="text-rose-300">{error}</p>}
        {items.length ? <input aria-label="Find an item" placeholder="Find an item" className={`${input} max-w-sm`} value={q} onChange={(e) => setQ(e.target.value)} /> : <p className="text-slate-400">Add some stock items first, in Procurement → Live Stock Levels.</p>}
        <ul className="max-h-80 divide-y divide-slate-800 overflow-y-auto">{shown.map((i) => { const problem = offerProblem(i, company), is = isOffered(i); return (
          <li key={i.id}><label className={`flex items-start gap-2 py-1.5 ${problem && !is ? 'text-slate-500' : 'text-slate-200'}`}><input type="checkbox" className="mt-0.5" checked={is} disabled={!!problem && !is} onChange={() => { setError(''); setOffered(i.id!, !is).catch((e) => setError(said(e))); }} /><span className="min-w-0 break-words">{i.name}{i.unitPrice! > 0 && `, usually ${gbp(i.unitPrice!)}`}{problem && <span className={`block ${is ? 'text-amber-200' : ''}`}>{problem} Edit it in Procurement → Live Stock Levels.</span>}</span></label></li>); })}</ul>
        {items.length > shown.length && !f && <p className="text-slate-500">Showing the first 100. Search for the rest.</p>}
      </div>
    </details>
  );
}
