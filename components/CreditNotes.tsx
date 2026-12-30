'use client';

// Credit notes in Finance → Credit Control: raise one (with goods coming back,
// if any), see what has to be paid back to customers, and print a copy.

import { InMoneyNote, useInMoney } from './InMoney';
import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { Download, FileText, Mail, Printer, Undo2, X } from 'lucide-react';
import { dayHere, TaxWord, taxWord } from '../packages/storage/src/country';
import { Contact, db } from '../packages/storage/src/db';
import { belongsTo, creditVatCode, formatMoney, formatUnitPrice, Invoice, ukDate } from '../packages/storage/src/invoicing';
import { creditEffect, CreditNote, KnownRefund, creditNoteEmail, creditProblem, creditNoteHtml, creditPart, creditForReturns, raiseCreditNote, Refund, REFUND_CATEGORY, returnable } from '../packages/storage/src/creditNotes';
import { settleSupplierBill } from '../packages/storage/src/bankMatchStore';
import { loadInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { VAT_CODES, VatBasis, VatCode, codesFor } from '../packages/storage/src/vat';
import { creditNoteFileName, creditNotePdf } from '../packages/storage/src/documentPdf';
import { downloadPdf, sendDocument } from '../packages/storage/src/sendDocument';
import { printHtml } from '../lib/printWindow';
import { home, homeUnit } from '../packages/storage/src/homeCurrency';

const input = 'w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white focus:outline-hidden focus:border-purple-400';
const btn = 'px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition disabled:opacity-40 disabled:cursor-not-allowed';
const REASONS = ['Returned goods', 'Goodwill / Damaged packaging', 'Pricing / Tariff dispute', 'Service disruption SLA credit', 'Cancelled'];
const gbp = (n: number) => formatMoney(n, home());

export function CreditNoteModal({ contact, invoices, refunds, by, onClose, onIssued }: { contact: Contact; invoices: Invoice[]; refunds: KnownRefund[]; by: string; onClose: () => void; onIssued: (note: CreditNote, changed: Invoice[]) => Promise<void> | void }) {
  const [orders, setOrders] = useState<any[]>([]);
  useEffect(() => { db.table('dispatchOrders').toArray().then(setOrders); }, []);
  const lines = useMemo(() => returnable(contact.id, orders), [contact.id, orders]);
  const mine = invoices.filter((i) => belongsTo(i, contact as any) && i.status !== 'void' && i.status !== 'draft').sort((a, b) => (b.issueDate || '').localeCompare(a.issueDate || ''));
  const [amount, setAmount] = useState('');
  const [code, setCode] = useState<VatCode | ''>(creditVatCode(contact, invoices) ?? '');
  const [reason, setReason] = useState(REASONS[1]);
  const [back, setBack] = useState<Record<string, number>>({});
  const [damaged, setDamaged] = useState<Record<string, boolean>>({});
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const key = (l: { orderId: string; lineId: string }) => `${l.orderId}|${l.lineId}`;
  const returned = reason === REASONS[0] ? lines.filter((l) => back[key(l)] > 0).map((l) => ({ ...l, qty: back[key(l)] })) : [];
  const parts = returned.length ? creditForReturns(returned) : Number(amount) > 0 && code ? [creditPart(Number(amount), code)] : [];
  const gross = Math.round(parts.reduce((a, x) => a + x.net + x.vat, 0) * 100) / 100;
  const effect = creditEffect(contact as any, invoices, refunds, gross);
  const problem = creditProblem(effect);
  const suggested = mine.find((i) => returned.some((r) => r.invoiceId === i.id))?.number || mine[0]?.number || '';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!parts.length) return setErr(Number(amount) > 0 ? `Choose the ${taxWord()} rate that was on the sale.` : 'Enter an amount, or say what came back.');
    setBusy(true);
    setErr('');
    try {
      const { note, changed } = await raiseCreditNote({ contact, parts, reason, by, invoiceNumber: invoiceNumber || suggested || undefined, returned: returned.map(({ orderId, lineId, sku, name, qty }) => ({ orderId, lineId, sku, name, qty, restock: !damaged[`${orderId}|${lineId}`] })) });
      await onIssued(note, changed);
    } catch (x) {
      setErr(x instanceof Error ? x.message : String(x));
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-start justify-center p-4 overflow-y-auto" role="dialog" aria-modal="true" aria-label="Issue credit note">
      <form onSubmit={submit} className="mt-10 bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-lg shadow-2xl p-6 space-y-4">
        <div className="flex items-start justify-between border-b border-slate-800 pb-3">
          <div>
            <h3 className="text-base font-bold text-white flex items-center gap-2"><FileText className="w-5 h-5 text-amber-400" /> Issue credit note</h3>
            <p className="text-xs text-slate-400 mt-0.5">{contact.company || contact.name} · {contact.accountNumber}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="text-slate-400 hover:text-white p-1"><X className="w-5 h-5" /></button>
        </div>

        <label className="block text-xs font-semibold text-slate-300 space-y-1">Reason
          <select value={reason} onChange={(e) => setReason(e.target.value)} className={input}>{REASONS.map((r) => <option key={r}>{r}</option>)}</select>
        </label>

        {reason === REASONS[0] && (
          <div className="space-y-2">
            <p className="text-xs font-semibold text-slate-300">What came back</p>
            {lines.length === 0 ? <p className="text-[11px] text-slate-400">No dispatched orders for this customer in Biscuit CRM. Enter the amount below, and use Count in Procurement if stock has come back.</p> : (
              <ul className="space-y-1.5 max-h-56 overflow-y-auto">
                {lines.map((l) => (
                  <li key={key(l)} className="p-2 rounded-lg bg-slate-950 border border-slate-800 text-[11px] text-slate-300 flex flex-wrap items-center gap-2">
                    <span className="flex-1 min-w-[160px]"><b className="text-slate-100">{l.name}</b><span className="block text-slate-500">{l.orderNumber} · {l.max} sent · {formatUnitPrice(l.unitPrice, home())} each</span></span>
                    <input type="number" min={0} max={l.max} step={1} value={back[key(l)] ?? ''} placeholder="0" aria-label={`${l.name} returned`} onChange={(e) => setBack({ ...back, [key(l)]: Math.min(l.max, Math.max(0, Math.round(Number(e.target.value) || 0))) })} className="w-20 bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-right text-white" />
                    {!!l.checked && <span className="w-full text-amber-200">The warehouse has checked {l.checked} of these back in, so {l.checked === 1 ? 'it' : 'they'} won’t go into stock again.</span>}
                    {l.sku && back[key(l)] > (l.checked ?? 0) && <label className="flex items-center gap-1"><input type="checkbox" checked={!damaged[key(l)]} onChange={(e) => setDamaged({ ...damaged, [key(l)]: !e.target.checked })} /> Put back in stock</label>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {!returned.length && (
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-semibold text-slate-300 space-y-1">Amount before {taxWord()} ({homeUnit()})
              <input type="number" step="0.01" min="0.01" placeholder="e.g. 150.00" value={amount} onChange={(e) => setAmount(e.target.value)} className={`${input} font-mono font-bold`} />
            </label>
            <label className="block text-xs font-semibold text-slate-300 space-y-1">{TaxWord()} rate on the sale
              <select value={code} onChange={(e) => setCode(e.target.value as VatCode)} className={input}>
                <option value="">Choose…</option>
                {codesFor(code).map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
              </select>
            </label>
          </div>
        )}

        {mine.length > 0 && (
          <label className="block text-xs font-semibold text-slate-300 space-y-1">For invoice
            <select value={invoiceNumber || suggested} onChange={(e) => setInvoiceNumber(e.target.value)} className={input}>{mine.map((i) => <option key={i.id}>{i.number}</option>)}</select>
          </label>
        )}

        {gross > 0 && (
          <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-300 space-y-1" role="status">
            <p>Credit with {taxWord()}: <b className="text-white font-mono">{gbp(gross)}</b></p>
            {effect.applied > 0 && <p>{gbp(effect.applied)} comes off what they owe.</p>}
            {effect.refund > 0 && !problem && <p className="text-amber-300">{gbp(effect.refund)} has to be paid back to them. It will wait under Refunds to pay.</p>}
            {problem && <p className="text-rose-300">{problem}</p>}
          </div>
        )}
        {err && <p role="alert" className="text-xs text-rose-300">{err}</p>}
        <div className="flex justify-end gap-3">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-400 hover:text-white">Cancel</button>
          <button disabled={busy || !!problem} className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs disabled:opacity-40">Issue credit note</button>
        </div>
      </form>
    </div>
  );
}

export function CreditNotesPanel({ notes, contacts, vatBasis }: { notes: CreditNote[]; contacts: Contact[]; vatBasis: VatBasis }) {
  const [refunds, setRefunds] = useState<Refund[]>([]), inMoney = useInMoney();
  const [msg, setMsg] = useState('');
  const [sending, setSending] = useState('');
  const [noteMsg, setNoteMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    const s = liveQuery(() => db.table('financialTransactions').where('status').equals('Pending').toArray()).subscribe({ next: (r) => setRefunds(r.filter((x: any) => x.category === REFUND_CATEGORY)), error: () => {} });
    return () => s.unsubscribe();
  }, []);
  if (!notes.length && !refunds.length) return null;

  const paid = async (r: Refund) => {
    if (!confirm(`Have you paid ${r.counterparty} ${gbp(r.grossAmount)}? Biscuit CRM records it but doesn’t send money.`)) return;
    try {
      const at = new Date().toISOString();
      await settleSupplierBill(r.id, dayHere(at), vatBasis, { timestamp: at });
      setMsg(`Refund to ${r.counterparty} recorded.`);
    } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
  };
  const print = async (n: CreditNote) => {
    const { company } = await loadInvoiceSettings();
    printHtml(creditNoteHtml(n, company, contacts.find((c) => c.id === n.contactId)?.billingAddress));
  };

  const makePdf = async (n: CreditNote) => {
    const { company } = await loadInvoiceSettings();
    const contact = contacts.find((c) => c.id === n.contactId);
    return { company, contact, pdf: await creditNotePdf(n, company, contact?.billingAddress), filename: creditNoteFileName(n, company) };
  };
  const save = async (n: CreditNote) => { const d = await makePdf(n); downloadPdf(d.pdf, d.filename); };
  const email = async (n: CreditNote) => {
    setSending(n.id);
    setNoteMsg(null);
    try {
      const d = await makePdf(n);
      const r = await sendDocument({ to: d.contact?.email, ...creditNoteEmail(n, d.company), pdf: d.pdf, filename: d.filename });
      if (r.sent) await db.table('creditNotes').update(n.id, { emailedAt: new Date().toISOString() });
      setNoteMsg({ ok: true, text: r.message });
    } catch (e) { setNoteMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); }
    setSending('');
  };

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <section className="p-4 rounded-xl border border-slate-800 bg-slate-900/60 space-y-2">
        <h4 className="text-sm font-bold text-white flex items-center gap-2"><Undo2 className="w-4 h-4 text-amber-400" /> Refunds to pay{!inMoney && ` (${refunds.length})`}</h4>
        {msg && <p role="status" className="text-[11px] text-emerald-300">{msg}</p>}
        {inMoney ? <InMoneyNote who={inMoney}>They pay refunds, and can see which are still waiting. Each credit note says how much is due back.</InMoneyNote> : refunds.length === 0 ? <p className="text-xs text-slate-400">Nobody is waiting for money back.</p> : (
          <ul className="space-y-1.5">{refunds.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 text-xs text-slate-300">
              <span><b className="text-white">{r.counterparty}</b> · {gbp(r.grossAmount)}<span className="block text-[11px] text-slate-500 font-mono">{r.reference}</span></span>
              <button onClick={() => paid(r)} className={`${btn} bg-emerald-600 hover:bg-emerald-500 text-white`}>Mark as paid</button>
            </li>
          ))}</ul>
        )}
        {!inMoney && <p className="text-[11px] text-slate-500">Importing the bank statement also matches them.</p>}
      </section>
      <section className="p-4 rounded-xl border border-slate-800 bg-slate-900/60 space-y-2">
        <h4 className="text-sm font-bold text-white flex items-center gap-2"><FileText className="w-4 h-4 text-amber-400" /> Credit notes ({notes.length})</h4>
        {noteMsg && <p role={noteMsg.ok ? 'status' : 'alert'} className={`text-[11px] ${noteMsg.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{noteMsg.text}</p>}
        <ul className="space-y-1.5 max-h-64 overflow-y-auto">{notes.map((n) => (
          <li key={n.id} className="flex items-center justify-between gap-3 text-xs text-slate-300">
            <span><b className="text-white">{n.customerName}</b> · {n.grossAmount != null ? gbp(n.grossAmount) : `${gbp(n.amount)} before ${taxWord()}`}<span className="block text-[11px] text-slate-500"><span className="font-mono">{n.creditNoteNumber}</span> · {ukDate(n.issuedAt.slice(0, 10))} · {n.reason}{n.emailedAt ? ` · emailed ${ukDate(n.emailedAt.slice(0, 10))}` : ''}</span></span>
            {n.parts && (
              <span className="flex flex-wrap justify-end gap-1.5">
                <button onClick={() => email(n)} disabled={!!sending} className={`${btn} bg-slate-800 hover:bg-slate-700 text-slate-200`}><Mail className="w-3.5 h-3.5" /> {sending === n.id ? 'Sending…' : 'Email'}</button>
                <button onClick={() => save(n)} className={`${btn} bg-slate-800 hover:bg-slate-700 text-slate-200`}><Download className="w-3.5 h-3.5" /> PDF</button>
                <button onClick={() => print(n)} className={`${btn} bg-slate-800 hover:bg-slate-700 text-slate-200`}><Printer className="w-3.5 h-3.5" /> Print</button>
              </span>
            )}
          </li>
        ))}</ul>
      </section>
    </div>
  );
}
