'use client';

// Marketing → Courses: selling one. Its price in the editor, and what's been
// sold: confirmations to send, money to give back, and the books.

import React, { useEffect, useState } from 'react';
import { ExternalLink, Mail, RefreshCw } from 'lucide-react';
import { locale, TaxWord } from '../packages/storage/src/country';
import { abroad, bookCourses, checkSales, confirmationFor, courseInStripe, courseMoney, type CourseMoney, courseRefunded, markConfirmed, owed, type SoldCourse, sumOf } from '../packages/storage/src/courseMoney';
import { LIVE_SALES, MAX_DAYS } from '../packages/storage/src/courseSale';
import { Contact } from '../packages/storage/src/db';
import { ticketCode } from '../packages/storage/src/happenings';
import { homeSign, takesCards, ukTax } from '../packages/storage/src/homeCurrency';
import { mailStatus, mailtoLink, sendMail } from '../packages/storage/src/mailer';
import type { OwnCourse } from '../packages/storage/src/memberClient';
import { sellerNow } from '../packages/storage/src/ticketStore';
import { codesFor, usualCode, VAT_CODES, VatCode } from '../packages/storage/src/vat';
import { useInMoney } from './InMoney';
import { useStripeAccount } from './StripeConnection';

const btn = 'px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition disabled:opacity-40 disabled:cursor-not-allowed';
const quiet = `${btn} bg-slate-800 text-slate-200`;
const input = 'w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-hidden focus:border-rose-400';
const label = 'block space-y-1 text-xs text-slate-300';
const card = 'p-4 rounded-xl border border-slate-800 bg-slate-900/60';
const day = (t: string) => new Date(t).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' });
export const TEST_ONLY = 'Test sales only for now. Real payments stay switched off until a lawyer has checked the refund wording, and an accountant the tax. Use Stripe’s test mode, and pay with card number 4242 4242 4242 4242.';

/** Whether it's for sale, and for how much. */
export function PriceEditor({ sale, onChange }: { sale: OwnCourse['sale']; onChange: (s: OwnCourse['sale']) => void }) {
  const [price, setPrice] = useState(sale ? (sale.price / 100).toFixed(2) : ''), [vat, setVat] = useState(false);
  useEffect(() => { sellerNow().then((s) => setVat(!!s.vat)).catch(() => {}); }, []);
  const set = (x: Partial<NonNullable<OwnCourse['sale']>>) => sale && onChange({ ...sale, ...x });
  return (
    <fieldset className="min-w-0 space-y-2 rounded-lg border border-slate-800 p-3"><legend className="px-1 text-xs font-bold text-white">Who can have it</legend>
      <label className="flex items-center gap-2 text-xs text-slate-300"><input type="radio" name="sale" checked={!sale} onChange={() => onChange(undefined)} /> Only people I add</label>
      <label className="flex items-center gap-2 text-xs text-slate-300"><input type="radio" name="sale" disabled={!takesCards()} checked={!!sale} onChange={() => { setPrice(''); onChange({ price: 0, days: null, vatCode: usualCode(), privacyUrl: '' }); }} /> Anyone who buys it, and people I add</label>
      {sale && <>
        {!LIVE_SALES && <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-xs text-amber-100">{TEST_ONLY}</p>}
        <div className="grid gap-2 sm:grid-cols-2">
          <label className={label}>Price ({homeSign()}){vat && `, with ${TaxWord()} in it`}<input inputMode="decimal" className={input} value={price} placeholder="20.00" onChange={(e) => { setPrice(e.target.value); const n = /^\d{1,6}(\.\d{1,2})?$/.test(e.target.value.trim()) ? Math.round(Number(e.target.value) * 100) : 0; set({ price: n }); }} /></label>
          <label className={label}>How long they have it<select className={input} value={sale.days === null ? '' : [30, 90, 365].includes(sale.days) ? sale.days : 'n'} onChange={(e) => set({ days: e.target.value === '' ? null : e.target.value === 'n' ? 60 : Number(e.target.value) })}><option value="">For good</option><option value={30}>30 days</option><option value={90}>90 days</option><option value={365}>A year</option><option value="n">Another number of days</option></select></label>
          {sale.days !== null && ![30, 90, 365].includes(sale.days) && <label className={label}>Days<input type="number" min={1} max={MAX_DAYS} className={input} value={sale.days || ''} onChange={(e) => set({ days: Math.floor(Number(e.target.value)) || 0 })} /></label>}
          {vat && <label className={label}>{TaxWord()}<select className={input} value={ticketCode(sale)} onChange={(e) => set({ vatCode: e.target.value as VatCode })}>{(ukTax() ? VAT_CODES.filter((c) => ['standard', 'reduced', 'zero', 'exempt'].includes(c.code)) : codesFor(ticketCode(sale)).filter((c) => c.code !== 'outside_scope')).map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}</select></label>}
          <label className={label}>Your privacy notice (optional)<input className={input} placeholder="https://" value={sale.privacyUrl} onChange={(e) => set({ privacyUrl: e.target.value.trim() })} /></label>
        </div>
        <p className="text-[11px] text-slate-400">Buyers get all their money back if they ask within 14 days of their confirmation, whatever they’ve read. It’s only sold to adults in your own country.</p>
      </>}
    </fieldset>
  );
}

const WHY = { loose: 'It doesn’t match any order', twice: 'They already had this course', down: 'The course had been taken down' };

/** Everything sold, with what needs doing first. */
export function Sold({ sales, contacts, selling, seesMoney }: { sales: SoldCourse[]; contacts: Contact[]; /** Whether anything's for sale now. */ selling: boolean; seesMoney: boolean }) {
  const [stripe] = useStripeAccount(), inMoney = useInMoney(), [m, setM] = useState<CourseMoney | null>(null), [canSend, setCanSend] = useState(false), [busy, setBusy] = useState(false), [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => { mailStatus().then((x) => setCanSend(x.canSend)).catch(() => {}); }, []);
  useEffect(() => { let on = true; courseMoney(sales).then((x) => { if (on) setM(x); }, () => {}); return () => { on = false; }; }, [sales]);
  if (!sales.length && !selling) return null;
  const act = async (f: () => Promise<string>) => { setBusy(true); setNote(null); try { const text = await f(); if (text) setNote({ ok: true, text }); } catch (e) { setNote({ ok: false, text: e instanceof Error ? e.message : String(e) }); } finally { setBusy(false); } };
  const who = (x: SoldCourse) => { const c = contacts.find((y) => y.id === x.contactId); return c ? c.name || c.company : 'Somebody we have no name for'; };
  const list = [...sales].sort((a, b) => b.at.localeCompare(a.at)), back = list.filter(owed), send = list.filter((x) => x.memberId && x.contactId !== undefined && !x.sent && !x.why && !x.refunded && !x.askedBack), waiting = (m?.sales.length ?? 0) + (m?.backs.length ?? 0);
  const confirmIt = (x: SoldCourse) => act(async () => {
    const mail = await confirmationFor(x.id);
    if (canSend) { try { await sendMail({ to: [mail.to], subject: mail.subject, text: mail.text }); } catch (e) { await mail.undo().catch(() => {}); throw e; } }
    else { window.location.href = mailtoLink({ to: [mail.to], subject: mail.subject, text: mail.text }); if (!confirm(`An email to ${mail.to} has opened in your mail app. Send it, then press OK here.\n\nTheir 14 days to change their mind start when it’s sent, so press Cancel if you didn’t send it.`)) { await mail.undo().catch(() => {}); return ''; } }
    await markConfirmed(x.id);
    return `Confirmation sent to ${mail.to}.`;
  });
  return (
    <section aria-label="Sales" className={`${card} space-y-3 text-xs`}>
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-bold text-white">Sales</h3>{selling || sales.length ? <button disabled={busy || !stripe?.connected} onClick={() => act(async () => { const n = await checkSales(); return n ? `Up to date. Stripe had ${n} ${n === 1 ? 'payment' : 'payments'} your members’ area hadn’t heard about. If that keeps happening, check its webhook in Stripe.` : 'Up to date, and Stripe agrees.'; })} className={quiet}><RefreshCw className="h-3 w-3" /> Check for sales</button> : null}</div>
      {!stripe?.connected && <p className="text-slate-400">Connect Stripe on this computer, in Finance, to check with it here. Sales still arrive without that.</p>}
      {note && <p role={note.ok ? 'status' : 'alert'} className={note.ok ? 'text-emerald-300' : 'text-rose-300'}>{note.text}</p>}
      {back.length > 0 && <div className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3"><h4 className="font-bold text-amber-200">Refund these people</h4><p className="text-slate-300">Biscuit CRM never refunds anyone by itself. Open each payment in Stripe, press Refund, then tick it off here. That closes the course for them. The law gives you 14 days.</p>
        <ul className="space-y-2">{back.map((x) => <li key={x.id} className="flex flex-wrap items-center gap-2"><span className="min-w-0 flex-1 basis-48 text-slate-100 [overflow-wrap:anywhere]"><b>{who(x)}</b>, {sumOf(x)}, {x.title}<span className="block text-slate-400">{x.why ? WHY[x.why] : `Asked for it back on ${day(x.askedBack!)}`}{x.test ? ' · a test' : ''}</span></span><a className={quiet} href={courseInStripe(x)} target="_blank" rel="noopener noreferrer"><ExternalLink className="h-3 w-3" /> Open in Stripe</a><button disabled={busy} className={quiet} aria-label={`I’ve refunded ${who(x)}`} onClick={() => { if (confirm(`Have you refunded ${sumOf(x)} to ${who(x)} in Stripe?\n\n${x.why === 'twice' ? 'They keep the course they already had.' : 'The course closes for them now.'}`)) act(async () => { await courseRefunded(x.id); return 'Ticked off.'; }); }}>I’ve refunded it</button></li>)}</ul></div>}
      {send.length > 0 && <div className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3"><h4 className="font-bold text-amber-200">Confirmations to send</h4><p className="text-slate-300">The law says buyers must get one. It normally goes by itself, if this computer can send email. Until it goes, their 14 days to change their mind don’t start.</p>
        <ul className="space-y-2">{send.map((x) => <li key={x.id} className="flex flex-wrap items-center gap-2"><span className="min-w-0 flex-1 basis-48 text-slate-100 [overflow-wrap:anywhere]"><b>{who(x)}</b>, {x.title}, {day(x.at)}</span><button disabled={busy} onClick={() => confirmIt(x)} className={quiet} aria-label={`Send ${who(x)} their confirmation`}><Mail className="h-3 w-3" /> Send it</button></li>)}</ul></div>}
      {seesMoney && !inMoney && waiting > 0 && <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-800 p-3"><p className="min-w-0 flex-1 basis-60 text-slate-200">{[m!.sales.length && `${m!.sales.length} ${m!.sales.length === 1 ? 'sale isn’t' : 'sales aren’t'} in your books yet`, m!.backs.length && `${m!.backs.length} ${m!.backs.length === 1 ? 'refund isn’t' : 'refunds aren’t'}`].filter(Boolean).join(', and ')}.</p><button disabled={busy} className={quiet} onClick={() => act(async () => { const r = await bookCourses(); return `Done: ${[r.sales && `${r.sales} ${r.sales === 1 ? 'sale' : 'sales'}`, r.backs && `${r.backs} ${r.backs === 1 ? 'refund' : 'refunds'}`].filter(Boolean).join(' and ')} in your books.`; })}>Put {waiting === 1 ? 'it' : 'them'} in the books</button></div>}
      {list.some((x) => x.test) && <p className="text-amber-200">Some of these are test payments. They aren’t real money, and never go in your books.</p>}
      {list.length ? <details><summary className="cursor-pointer text-slate-300">All sales ({list.length})</summary><ul className="mt-2 divide-y divide-slate-800">{list.map((x) => <li key={x.id} className="py-1.5 text-slate-300 [overflow-wrap:anywhere]">{day(x.at)}: {who(x)}, {x.title}, {sumOf(x)}{x.test ? ' (a test)' : ''}{x.refunded ? `. Refunded ${day(x.refunded)}` : ''}{abroad(x) && <span className="block text-amber-200">Their card is from another country ({x.country}). Tax may be due there, so ask your accountant.</span>}</li>)}</ul></details> : <p className="text-slate-400">Nothing sold yet.</p>}
    </section>
  );
}
