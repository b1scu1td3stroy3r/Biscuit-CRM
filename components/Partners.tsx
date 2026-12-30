'use client';

// Marketing → Partners: people paid a share of what the customers they send go
// on to pay (partners.ts), and who sent a customer, on their panel.

import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { ChevronLeft, ChevronRight, Copy, Handshake, Plus } from 'lucide-react';
import { isDirector, monthEnd, nextMonth } from '../packages/storage/src/commission';
import { dayHere, locale } from '../packages/storage/src/country';
import { Contact, db, EmployeeProfile } from '../packages/storage/src/db';
import { home } from '../packages/storage/src/homeCurrency';
import { loadInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { ukDate } from '../packages/storage/src/invoicing';
import { agreePartner, markPaid, Partner, PartnerBooks, partnerLink, partnerMonth, PartnerMonth, savePartner, setPartner, setPartnerStopped, statementText, undoPartner } from '../packages/storage/src/partners';
import type { WebForm } from '../packages/storage/src/webForms';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-rose-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`, main = `${btn} bg-rose-600 text-white hover:bg-rose-500`;
const label = 'block space-y-1 text-xs text-slate-300';
const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home() });
const named = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString(locale(), { month: 'long', year: 'numeric', timeZone: 'UTC' });
const said = (e: unknown) => (e instanceof Error ? e.message : 'That couldn’t be saved. Try again.');
type Act = (f: () => Promise<unknown>, ok: string) => Promise<boolean>;

/** On a customer's panel. Nothing until there's a partner. */
export function PartnerOf({ contact, onChanged }: { contact: Contact; onChanged: () => void }) {
  const [d, setD] = useState<{ all: Partner[]; c?: Contact } | null>(null), [f, setF] = useState<{ id: string; on: string } | null>(null), [bad, setBad] = useState('');
  useEffect(() => { setF(null); setBad(''); const s = liveQuery(async () => ({ all: await db.partners.toArray(), c: await db.contacts.get(contact.id!) })).subscribe({ next: setD, error: () => {} }); return () => s.unsubscribe(); }, [contact.id]);
  if (!d?.all.length) return null;
  const now = d.all.find((p) => p.id === d.c?.partnerId);
  const save = async (id: string | undefined, on: string) => { setBad(''); try { await setPartner(contact.id!, id, on); setF(null); onChanged(); } catch (e) { setBad(said(e)); } };
  return (
    <section aria-label="Partner"><h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">Partner</h3>
      {!f ? <p className="flex flex-wrap items-center gap-2 text-xs text-slate-200"><span className="[overflow-wrap:anywhere]">{now ? `${now.name}, since ${ukDate(d.c?.partnerOn)}` : 'None'}</span><button className="text-indigo-300 underline" onClick={() => setF({ id: now?.id ?? '', on: d.c?.partnerOn ?? dayHere() })}>{now ? 'Change' : 'Add the partner who sent them'}</button></p>
        : <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void save(f.id || undefined, f.on); }}><label className={label}>Who sent them<select className={input} value={f.id} onChange={(e) => setF({ ...f, id: e.target.value })}><option value="">Nobody</option>{d.all.filter((p) => !p.stopped || p.id === now?.id).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>{f.id && <label className={label}>From<input type="date" max={dayHere()} className={input} value={f.on} onChange={(e) => setF({ ...f, on: e.target.value })} /><span className="block text-slate-400">What they pay from this day counts.</span></label>}<div className="flex gap-2"><button className={main}>Save</button><button type="button" className={quiet} onClick={() => setF(null)}>Cancel</button></div></form>}
      {bad && <p role="alert" className="mt-1 text-xs text-rose-300">{bad}</p>}
    </section>
  );
}

export default function Partners({ me }: { me: Pick<EmployeeProfile, 'id'> }) {
  const [d, setD] = useState<(PartnerBooks & { partners: Partner[]; forms: WebForm[]; who?: EmployeeProfile; business: string }) | null>(null), [month, setMonth] = useState(() => nextMonth(dayHere().slice(0, 7), -1)), [form, setForm] = useState<Partner | 'new' | null>(null), [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    const s = liveQuery(async () => { const [partners, contacts, invoices, credits, pay, forms, who, set] = await Promise.all([db.partners.toArray(), db.contacts.toArray(), db.invoices.toArray(), db.table('creditNotes').toArray(), db.partnerPay.toArray(), db.webForms.toArray(), me.id != null ? db.employees.get(me.id) : undefined, loadInvoiceSettings()]); return { partners, contacts, invoices, credits, pay, forms, who, business: set.company.name || 'Your business' }; }).subscribe({ next: setD, error: () => setMsg({ ok: false, text: 'Partners couldn’t be opened. Reload the page to try again.' }) });
    return () => s.unsubscribe();
  }, [me.id]);
  const rows = useMemo(() => (d ? d.partners.map((p) => partnerMonth(p, month, d)).sort((a, b) => Number(!!a.partner.stopped) - Number(!!b.partner.stopped) || a.partner.name.localeCompare(b.partner.name)) : []), [d, month]);
  if (!d) return <p role={msg ? 'alert' : undefined} className="text-sm text-slate-400">{msg?.text ?? 'Loading…'}</p>;
  const act: Act = async (f, ok) => { setMsg(null); try { await f(); setMsg({ ok: true, text: ok }); return true; } catch (e) { setMsg({ ok: false, text: said(e) }); return false; } };
  const boss = isDirector(d.who), over = monthEnd(month) < dayHere();
  return (
    <section aria-label="Partners" className="space-y-4 text-slate-100">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl"><h2 className="flex items-center gap-2 text-sm font-bold"><Handshake className="h-4 w-4 text-rose-400" /> Partners</h2><p className="mt-1 text-xs text-slate-300">People you pay a share of what the customers they send go on to pay you, before tax. For a one-off thank-you to a customer, use Referrals.</p></div>
        {!form && <button className={main} onClick={() => { setMsg(null); setForm('new'); }}><Plus className="h-4 w-4" /> Add a partner</button>}
      </div>
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-sm ${msg.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{msg.text}</p>}
      {form && <Form key={form === 'new' ? 'new' : form.id} x={form === 'new' ? undefined : form} act={act} onClose={() => setForm(null)} />}
      {!rows.length ? !form && <p className={`${card} text-sm text-slate-400`}>No partners yet.</p> : <>
        <div className="flex flex-wrap items-center gap-2"><button className={quiet} aria-label="Month before" onClick={() => setMonth(nextMonth(month, -1))}><ChevronLeft className="h-4 w-4" /></button><h3 className="min-w-32 text-center text-sm font-bold">{named(month)}</h3><button className={quiet} aria-label="Month after" disabled={month >= dayHere().slice(0, 7)} onClick={() => setMonth(nextMonth(month))}><ChevronRight className="h-4 w-4" /></button></div>
        <ul className="space-y-3">{rows.map((r) => <Row key={r.partner.id} r={r} month={month} over={over} boss={boss} me={d.who} business={d.business} forms={d.forms.filter((x) => x.url)} act={act} onEdit={() => { setMsg(null); setForm(r.partner); }} onMonth={setMonth} />)}</ul>
      </>}
      <p className="max-w-3xl text-xs text-slate-400">Nothing here pays anybody or goes in your books. When a partner sends you their invoice, put it in Finance as a bill. Partners have to make it plain they’re paid for recommending you, and can’t email people for you who haven’t agreed to it.</p>
    </section>
  );
}

function Row({ r, month, over, boss, me, business, forms, act, onEdit, onMonth }: { r: PartnerMonth; month: string; over: boolean; boss: boolean; me?: EmployeeProfile; business: string; forms: WebForm[]; act: Act; onEdit: () => void; onMonth: (m: string) => void }) {
  const x = r.partner, s = r.agreed, [links, setLinks] = useState(false), [paid, setPaid] = useState(dayHere);
  const copy = (text: string, ok: string) => act(() => navigator.clipboard.writeText(text), ok);
  return (
    <li><article aria-label={x.name} className={`${card} space-y-3`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0"><h4 className="text-sm font-bold [overflow-wrap:anywhere]">{x.name}{x.stopped && <span className="font-normal text-slate-400"> (stopped)</span>}</h4><p className="text-xs text-slate-400">{x.rate}% {x.months ? `for ${x.months} months from when each customer came` : 'for as long as they’re a customer'}. {r.customers} {r.customers === 1 ? 'customer' : 'customers'} so far.</p>{x.terms && <p className="mt-1 whitespace-pre-line text-xs text-slate-300 [overflow-wrap:anywhere]">{x.terms}</p>}</div>
        <p className="text-right text-xs text-slate-400"><b className="block text-lg tabular-nums text-slate-100">{gbp(r.due)}</b>{s ? (s.paidOn ? `paid ${ukDate(s.paidOn)}` : `agreed by ${s.agreedBy}`) : over ? 'to agree' : 'so far this month'}</p>
      </div>
      {(r.lines.length > 0 || r.carriedIn !== 0) && <details><summary className="cursor-pointer text-xs font-bold text-slate-300">{gbp(r.sales)} paid by their customers, before tax</summary><ul className="mt-2 divide-y divide-slate-800 text-xs">{r.lines.map((l) => <li key={l.invoiceId} className="flex justify-between gap-3 py-1.5"><span className="[overflow-wrap:anywhere]">{l.number} · {l.customer}</span><span className="tabular-nums">{gbp(l.value)}</span></li>)}{r.carriedIn !== 0 && <li className="flex justify-between gap-3 py-1.5"><span>Carried from last time</span><span className="tabular-nums">{gbp(r.carriedIn)}</span></li>}</ul></details>}
      {r.carriedOut < 0 && <p className="text-xs text-amber-300">Refunds came to more than they earned, so {gbp(-r.carriedOut)} comes off next time.</p>}
      {r.first && <p className="text-xs text-amber-300">{named(r.first)} hasn’t been agreed yet. <button className="underline" onClick={() => onMonth(r.first!)}>Go to it</button></p>}
      <div className="flex flex-wrap items-end gap-2">
        {!s && over && boss && !r.first && (r.lines.length > 0 || r.carriedIn !== 0) && <button className={main} onClick={() => act(() => agreePartner(me!, x.id, month, dayHere()), `Agreed: ${gbp(r.due)} for ${x.name}.`)}>Agree {gbp(r.due)}</button>}
        {s && <button className={quiet} onClick={() => copy(statementText(s, business, gbp, named(month)), 'Copied. It says how much, and never which customers.')}><Copy className="h-3.5 w-3.5" /> Copy their statement</button>}
        {s && !s.paidOn && boss && <>{s.due > 0 && <><label className={label}>Paid on<input type="date" max={dayHere()} className={input} value={paid} onChange={(e) => setPaid(e.target.value)} /></label><button className={quiet} onClick={() => act(() => markPaid(s.id, paid), 'Marked as paid.')}>They’ve been paid</button></>}<button className={quiet} onClick={() => act(() => undoPartner(s.id), 'Undone.')}>Undo</button></>}
        {!x.stopped && <button className={quiet} aria-expanded={links} onClick={() => setLinks(!links)}>Their links</button>}
        <button className={quiet} aria-label={`Change ${x.name}`} onClick={onEdit}>Change</button>
        <button className={quiet} onClick={() => act(() => setPartnerStopped(x.id, !x.stopped), x.stopped ? 'Started again.' : 'Stopped. Their link won’t bring them anybody new. What their customers pay still counts.')}>{x.stopped ? 'Start again' : 'Stop'}</button>
      </div>
      {links && <div className="space-y-2 rounded-lg border border-slate-800 p-3 text-xs">{forms.length ? <><p className="text-slate-300">Anybody new who fills in a form through one of these is theirs. Somebody you already know never changes.</p><ul className="space-y-2">{forms.map((f) => <li key={f.id} className="flex flex-wrap items-center justify-between gap-2"><span className="min-w-0 flex-1 basis-60"><b>{f.name}</b><span className="block break-all font-mono text-[11px] text-slate-400">{partnerLink(f.url!, x)}</span></span><button className={quiet} aria-label={`Copy the link to ${f.name} for ${x.name}`} onClick={() => copy(partnerLink(f.url!, x), 'Copied.')}>Copy</button></li>)}</ul></> : <p className="text-slate-300">Put a website form live first, and their link to it will be here. Until then, choose them on a customer’s panel.</p>}</div>}
    </article></li>
  );
}

function Form({ x, act, onClose }: { x?: Partner; act: Act; onClose: () => void }) {
  const [f, setF] = useState({ name: x?.name ?? '', email: x?.email ?? '', rate: x ? String(x.rate) : '10', months: x?.months ? String(x.months) : '', terms: x?.terms ?? '' });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const save = async (e: React.FormEvent) => { e.preventDefault(); if (await act(() => savePartner({ name: f.name, email: f.email, rate: Number(f.rate || NaN), months: f.months.trim() ? Number(f.months) : undefined, terms: f.terms }, x?.id), 'Saved.')) onClose(); };
  return (
    <form onSubmit={save} aria-label={x ? 'Change the partner' : 'New partner'} className={`${card} grid items-start gap-3 sm:grid-cols-2`}>
      <label className={label}>Who they are<input className={input} maxLength={120} value={f.name} onChange={set('name')} />{!x && <span className="block text-slate-400">Part of it goes in their link, which anybody can see.</span>}</label>
      <label className={label}>Email (optional)<input type="email" className={input} maxLength={200} value={f.email} onChange={set('email')} /></label>
      <label className={label}>Their share, % of what customers pay<input type="number" min="0" max="100" step="any" className={input} value={f.rate} onChange={set('rate')} />{x && <span className="block text-slate-400">A new share counts from the next month you agree.</span>}</label>
      <label className={label}>For how many months<input type="number" min="1" max="120" step="1" className={input} value={f.months} onChange={set('months')} /><span className="block text-slate-400">From when each customer came. Empty means always.</span></label>
      <label className={`${label} sm:col-span-2`}>What you agreed (optional)<textarea rows={2} maxLength={1000} className={input} value={f.terms} onChange={set('terms')} /></label>
      <div className="flex gap-2 sm:col-span-2"><button className={main}>Save</button><button type="button" className={quiet} onClick={onClose}>Cancel</button></div>
    </form>
  );
}
