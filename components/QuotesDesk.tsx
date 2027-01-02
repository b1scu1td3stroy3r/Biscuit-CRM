'use client';

// Sales quotes: build, check against the business's approval rules, send,
// record the customer's answer, and turn an accepted quote into an invoice or
// a sales order. Replaces the old CPQ pop-up, which only showed an alert.

import LongList from './LongList';
import { dayHere, locale, TaxWord, taxWord } from '../packages/storage/src/country';
import { useCosts } from './useCosts';
import React, { useEffect, useMemo, useState } from 'react';
import { ukDate } from '../packages/storage/src/invoicing';
import { CheckCircle2, Copy, FileText, Plus, Printer, Send, ShieldAlert, Trash2, XCircle } from 'lucide-react';
import { Contact, db, EmployeeProfile, InventoryItem } from '../packages/storage/src/db';
import { allowedActions, isExpired, Quote, QuoteLine, quoteTotals, approvalFor } from '../packages/storage/src/quoting';
import { convertToInvoice, convertToOrder, markAccepted, markDeclined, markSent, newQuote, revise, saveDraft, submitQuote } from '../packages/storage/src/quoteStore';
import { BUSINESS_DETAILS_EVENT, hasDetails, InvoiceSettings, loadInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { CompanyDetails, startingVat, stockVat, vatProblem } from '../packages/storage/src/invoicing';
import { loadStructure } from '../packages/storage/src/approvals';
import { BusinessStructure, ORDER_TYPE_LABEL, OrderType, RANK_LABEL } from '../packages/storage/src/businessStructure';
import { VAT_CODES, VatCode, codesFor } from '../packages/storage/src/vat';
import { printHtml } from '../lib/printWindow';
import { quoteHtml } from '../packages/storage/src/quoteHtml';
import { checkCode, codeSaves, tidyCode } from '../packages/storage/src/promos';
import { bundleFigures, bundleLine, discountBeyondRules, linePrice, money as pounds, reprice, saysParts } from '../packages/storage/src/pricing';
import { rank } from '../packages/storage/src/progression';
import BusinessDetails from './BusinessDetails';
import { isSample } from '../packages/storage/src/workspace';
import PriceRules, { usePriceBook } from './PriceRules';
import SalesForecast from './SalesForecast';
import AskSales from './AskSales';
import CustomerHealth from './CustomerHealth';
import { NewLeads } from './LeadSharing';
import { LostReason, WonAndLostPanel } from './Competitors';
import { CustomerSaid } from './CustomerPortal';
import RecordTalk from './RecordTalk';
import { useOpenRecord } from './openRecord';
import { useSyncRefresh } from '../packages/storage/src/useSyncRefresh';
import { home, homeSign, homeUnit } from '../packages/storage/src/homeCurrency';

const STATUS: Record<string, { label: string; cls: string }> = {
  draft: { label: 'Draft', cls: 'text-slate-300 border-slate-600' },
  awaiting_approval: { label: 'Waiting for approval', cls: 'text-amber-300 border-amber-500/40' },
  approved: { label: 'Ready to send', cls: 'text-sky-300 border-sky-500/40' },
  sent: { label: 'Sent', cls: 'text-indigo-300 border-indigo-500/40' },
  accepted: { label: 'Accepted', cls: 'text-emerald-300 border-emerald-500/40' },
  declined: { label: 'Declined', cls: 'text-rose-300 border-rose-500/40' },
  superseded: { label: 'Replaced by a newer version', cls: 'text-slate-500 border-slate-700' },
  converted: { label: 'Done', cls: 'text-emerald-300 border-emerald-500/40' },
  expired: { label: 'Expired', cls: 'text-rose-300 border-rose-500/40' },
};

const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home() });
const input = 'w-full bg-slate-950 border border-slate-800 rounded-lg px-2 py-1.5 text-xs text-slate-100 focus:outline-hidden focus:border-amber-400';
const btn = 'inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold disabled:opacity-40';

export default function QuotesDesk({ money = false, me, contacts, onAddCustomer, startFor, onStarted, simple, onBookJob, onOpenContact }: { /** They can see the business's money, not only its quotes. */ money?: boolean; /** Opens a customer's record. */ onOpenContact?: (c: Contact) => void; /** Books an accepted quote as a job, for people who have the Jobs screen. */ onBookJob?: (quoteId: string) => void; me: EmployeeProfile | null; contacts: Contact[]; /** Opens the customer form, then says who was added. */ onAddCustomer?: (added: (id: number) => void) => void; /** Start a quote for this customer straight away. */ startFor?: number | null; onStarted?: () => void; /** One person working alone: no approval talk. */ simple?: boolean }) {
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [catalog, setCatalog] = useState<InventoryItem[]>([]);
  const [structure, setStructure] = useState<BusinessStructure | null>(null);
  const [editing, setEditing] = useState<Quote | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  useOpenRecord('quote', (id) => { setEditing(null); setViewing(id); });
  const [filter, setFilter] = useState<'open' | 'all'>('open');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [customerId, setCustomerId] = useState<string>('');
  const [pricing, setPricing] = useState(false);
  const book = usePriceBook();
  const today = dayHere();

  const [company, setCompany] = useState<CompanyDetails | undefined>();
  useEffect(() => {
    const read = () => { loadInvoiceSettings().then((s) => setCompany(s.company)).catch(() => {}); };
    read();
    window.addEventListener(BUSINESS_DETAILS_EVENT, read);
    return () => window.removeEventListener(BUSINESS_DETAILS_EVENT, read);
  }, []);

  const [needs, setNeeds] = useState<{ settings: InvoiceSettings; then: (c: CompanyDetails) => void } | null>(null);
  /** Goes ahead once the business's name and address are known, and asks for them if not. */
  const withDetails = async (then: (c: CompanyDetails) => void) => {
    const settings = await loadInvoiceSettings();
    if (hasDetails(settings.company)) return then(settings.company);
    if (!money) return setMsg({ ok: false, text: 'Customers need to see who a quote is from, and your business’s name and address aren’t here yet. Ask whoever runs it to add them.' });
    setMsg(null);
    setNeeds({ settings, then });
  };

  const load = async () => {
    const [q, inv, s] = await Promise.all([db.quotes.toArray(), db.inventory.toArray(), loadStructure()]);
    setQuotes(q.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
    setCatalog(inv);
    setStructure(s);
  };
  useEffect(() => { load(); }, []);
  useSyncRefresh(load);

  const shown = quotes.filter((q) => q.status !== 'superseded' && (filter === 'all' || !['converted', 'declined'].includes(q.status)));
  const view = quotes.find((q) => q.id === viewing) || null;
  const statusOf = (q: Quote) => (isExpired(q, today) ? 'expired' : q.status);
  const run = async (f: () => Promise<any>, ok: string | ((r: any) => string)) => {
    setMsg(null);
    try { const r = await f(); setMsg({ ok: true, text: typeof ok === 'function' ? ok(r) : ok }); await load(); return r; }
    catch (e: any) { setMsg({ ok: false, text: e?.message || 'That didn’t work.' }); }
  };

  const addCustomer = onAddCustomer && (() => onAddCustomer(async (id) => { setMsg(null); setCustomerId(String(id)); await start(await db.contacts.get(id)); }));
  const who = (id?: number) => contacts.find((x) => x.id === id);
  const blankLine = (c = who(editing?.contactId), from = company): QuoteLine => ({ description: '', quantity: 1, unitPrice: 0, discountPct: 0, vatCode: startingVat(from, c) });
  /** Something picked from stock takes the place of a line nobody has filled in. */
  const filled = (l: QuoteLine) => !!l.description.trim() || l.unitPrice > 0;

  const start = async (added?: Contact) => {
    if (!me) return;
    const c = added || contacts.find((x) => String(x.id) === customerId);
    if (!c) return contacts.length || !addCustomer ? setMsg({ ok: false, text: 'Choose a customer first, or add a new one.' }) : addCustomer();
    await withDetails(async (from) => {
      setCompany(from);
      setEditing({ ...(await newQuote(me, { contactId: c.id, name: c.company || c.name, email: c.email || '' })), lines: [blankLine(c, from)] });
      setViewing(null);
    });
  };

  useEffect(() => {
    if (startFor == null || !me) return;
    setCustomerId(String(startFor));
    start(contacts.find((x) => x.id === startFor));
    onStarted?.();
  }, [startFor, me]); // eslint-disable-line react-hooks/exhaustive-deps

  const costs = useCosts();
  /** The price the rules give, for a line whose price nobody has typed. */
  const repriced = (l: QuoteLine): QuoteLine => (book ? reprice(l, book, editing?.contactId, today, codeId) : l);
  /** The code on a quote, if it works today with these lines. */
  const working = (q: Quote): string | undefined => { const c = q.promo && book ? checkCode(q.promo.code, q, book, quotes, today) : null; return c && 'rule' in c ? c.rule.id : undefined; };
  /** Every change to the lines comes through here: a code can start or stop working as the total moves. */
  const changed = (was: Quote, next: Quote): Quote => {
    const now = working(next);
    return book && now !== working(was) ? { ...next, lines: next.lines.map((l) => reprice(l, book, next.contactId, today, now)) } : next;
  };
  const code = useMemo(() => (editing?.promo && book ? checkCode(editing.promo.code, editing, book, quotes, today) : null), [editing, book, quotes]);
  const codeId = code && 'rule' in code ? code.rule.id : undefined;
  const [typedCode, setTypedCode] = useState('');
  useEffect(() => setTypedCode(''), [editing?.id]);
  const setLine = (i: number, patch: Partial<QuoteLine>) => editing && setEditing(changed(editing, { ...editing, lines: editing.lines.map((l, j) => (j === i ? ('quantity' in patch ? repriced({ ...l, ...patch }) : { ...l, ...patch, ...('discountPct' in patch ? { promo: undefined } : {}) }) : l)) }));
  const addBundle = (id: string) => {
    const b = book?.bundles.find((x) => x.id === id);
    if (!editing || !book || !b) return;
    const f = bundleFigures(b, book.items);
    setEditing(changed(editing, { ...editing, lines: [...editing.lines.filter(filled), repriced({ description: b.name, bundle: bundleLine(b, costs.locked ? book.items.map((i) => ({ ...i, unitCost: undefined })) : book.items), quantity: 1, unitPrice: f.price, discountPct: 0, vatCode: startingVat(company, who(editing.contactId)), unitCost: f.cost ?? undefined, priced: '' })] }));
  };
  const addLine = (item?: InventoryItem) => editing && setEditing(changed(editing, { ...editing, lines: [...(item ? editing.lines.filter(filled) : editing.lines), repriced({ description: item?.name || '', sku: item?.sku, quantity: 1, unitPrice: Number(item?.unitPrice || 0), discountPct: 0, vatCode: stockVat(item, company, who(editing.contactId)), unitCost: item?.unitCost != null ? Number(item.unitCost) : undefined, ...(item?.unitPrice ? { priced: '' } : {}) })] }));

  const totals = useMemo(() => (editing ? quoteTotals(editing) : null), [editing]);
  const need = useMemo(() => (editing && structure ? approvalFor(editing, structure.rules, book ? discountBeyondRules(editing.lines, book, editing.contactId, today, codeId) : undefined, costs.hidden) : null), [editing, structure, book, codeId, costs.hidden]);

  /** Under a line: what's in a bundle, where the price came from, and whether a few more would be cheaper. */
  const hint = (l: QuoteLine) => {
    const p = book && editing ? linePrice(l, book, editing.contactId, today, codeId) : null;
    const said = [l.bundle && saysParts(l.bundle), l.priced ? `${l.priced}. Usually ${p ? pounds(p.usual) : ''}`.replace(/ Usually $/, '') : l.priced === undefined && p && p.each !== l.unitPrice ? `Price typed in. By your rules it’s ${pounds(p.each)}` : '', p?.next && l.priced !== undefined && `${p.next.more} more makes them ${pounds(p.next.each)} each`].filter(Boolean).join('. ');
    return said ? <p className="mt-0.5 text-[11px] text-slate-400">{said}{l.priced === undefined && p && p.each !== l.unitPrice ? <> <button type="button" className="underline" onClick={() => editing && setEditing({ ...editing, lines: editing.lines.map((x) => (x === l ? repriced({ ...x, priced: '' }) : x)) })}>Use it</button></> : null}</p> : null;
  };

  const printQuote = (q: Quote, then?: () => void) => withDetails((from) => { printHtml(quoteHtml(q, quoteTotals(q), from, isSample())); then?.(); });

  if (!me) return <p className="text-xs text-slate-400">Loading…</p>;
  // A manager, because a rule's price doesn't need approving again.
  if (pricing) return <PriceRules contacts={contacts} canEdit={me.department === 'MD' || rank(me.tier) >= 2} onBack={() => setPricing(false)} />;

  return (
    <div className="space-y-4">
      {needs && <BusinessDetails settings={needs.settings} why="Customers need to see who a quote is from, so add these first." onClose={() => setNeeds(null)} onSaved={(s) => { const { then } = needs; setNeeds(null); then(s.company); }} />}
      <div className="flex flex-wrap items-end justify-between gap-3 bg-slate-900/60 border border-slate-800 rounded-2xl p-4">
        <div>
          <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2"><FileText className="w-4 h-4 text-amber-400" /> Quotes</h2>
          {!simple && <p className="text-xs text-slate-400">Quotes over your discount or value limit go to {structure?.rules.length ? 'the right approver automatically' : 'nobody: this business has no approval rules'}. Change the rules in Management → Business set-up.</p>}
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-[11px] text-slate-400 w-full sm:w-auto">Customer
            <select aria-label="Customer" value={customerId} onChange={(e) => setCustomerId(e.target.value)} className={`${input} min-w-[220px]`}>
              <option value="">Choose…</option>
              {contacts.map((c) => <option key={c.id} value={c.id}>{c.company || c.name}</option>)}
            </select>
          </label>
          {addCustomer && <button onClick={addCustomer} className={`${btn} border border-slate-700 text-slate-200`}><Plus className="w-3.5 h-3.5" /> New customer</button>}
          {!editing && <button onClick={() => setPricing(true)} className={`${btn} border border-slate-700 text-slate-200`}>Prices and bundles</button>}
          <button onClick={() => start()} className={`${btn} bg-amber-500 text-slate-950`}><Plus className="w-3.5 h-3.5" /> New quote</button>
        </div>
      </div>
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-xs rounded-lg px-3 py-2 border ${msg.ok ? 'text-emerald-200 bg-emerald-500/10 border-emerald-500/20' : 'text-rose-200 bg-rose-500/10 border-rose-500/20'}`}>{msg.text}</p>}

      {editing && totals && (
        <div className="rounded-2xl border border-slate-800 bg-slate-950/70 p-4 space-y-3">
          <div className="flex flex-wrap justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-100">{editing.number || 'New quote'}{editing.version > 1 ? ` · version ${editing.version}` : ''} · {editing.customerName}</h3>
            <div className="flex min-w-0 flex-wrap gap-2 text-[11px] text-slate-400">
              <label>Valid until <input type="date" value={editing.validUntil} onChange={(e) => setEditing({ ...editing, validUntil: e.target.value })} className="bg-slate-950 border border-slate-800 rounded-md px-2 py-1 text-slate-200" /></label>
              <label className="min-w-0 max-w-full">Order type <select value={editing.orderType} onChange={(e) => setEditing({ ...editing, orderType: e.target.value as OrderType })} className="max-w-full bg-slate-950 border border-slate-800 rounded-md px-2 py-1 text-slate-200">
                {(structure?.orders.types || ['on_account']).map((t) => <option key={t} value={t}>{ORDER_TYPE_LABEL[t]}</option>)}</select></label>
              <label>Deposit <input type="number" min={0} max={100} value={editing.depositPct} onChange={(e) => setEditing({ ...editing, depositPct: Number(e.target.value) })} className="w-14 bg-slate-950 border border-slate-800 rounded-md px-1 py-1 text-slate-200" />%</label>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="stack-on-phone w-full text-xs">
              <thead className="text-slate-400"><tr><th className="text-left py-1">Item</th><th className="w-16">Qty</th><th className="w-24">Price {homeSign()}</th><th className="w-20">Disc. %</th><th className="w-28">{TaxWord()}</th>{!costs.hidden && <th className="w-24">Cost {homeSign()}</th>}<th className="w-24 text-right">Net</th><th className="w-8" /></tr></thead>
              <tbody>
                {editing.lines.map((l, i) => (
                  <tr key={i} className="border-t border-slate-800">
                    <td className="py-1 pr-1"><input aria-label={`Line ${i + 1} description`} className={input} value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} />{hint(l)}</td>
                    <td data-label="Quantity" className="px-1"><input aria-label={`Line ${i + 1} quantity`} type="number" min={0} className={input} value={l.quantity} onChange={(e) => setLine(i, { quantity: Number(e.target.value) })} /></td>
                    <td data-label={`Price ${homeUnit()}`} className="px-1"><input aria-label={`Line ${i + 1} price`} type="number" min={0} step="0.01" className={input} value={l.unitPrice} onChange={(e) => setLine(i, { unitPrice: Number(e.target.value), priced: undefined })} /></td>
                    <td data-label="Discount %" className="px-1"><input aria-label={`Line ${i + 1} discount`} type="number" min={0} max={100} className={input} value={l.discountPct} onChange={(e) => setLine(i, { discountPct: Number(e.target.value) })} /></td>
                    <td data-label={TaxWord()} className="px-1"><select aria-label={`Line ${i + 1} ${taxWord()}`} className={input} value={l.vatCode} onChange={(e) => setLine(i, { vatCode: e.target.value as VatCode })}>{codesFor(l.vatCode).map((v) => <option key={v.code} value={v.code}>{v.label}</option>)}</select></td>
                    {!costs.hidden && <td data-label={`Cost ${homeUnit()}`} className="px-1"><input aria-label={`Line ${i + 1} cost`} type="number" min={0} step="0.01" className={input} value={l.unitCost ?? ''} placeholder="optional" onChange={(e) => setLine(i, { unitCost: e.target.value === '' ? undefined : Number(e.target.value) })} /></td>}
                    <td data-label="Net" className="text-right text-slate-200">{gbp(Math.round(l.quantity * l.unitPrice * (1 - l.discountPct / 100) * 100) / 100)}</td>
                    <td><button aria-label={`Remove line ${i + 1}`} onClick={() => setEditing(changed(editing, { ...editing, lines: editing.lines.filter((_, j) => j !== i) }))} className="text-slate-500 hover:text-rose-300"><Trash2 className="w-3.5 h-3.5" /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={() => addLine()} className={`${btn} border border-slate-700 text-slate-200`}><Plus className="w-3.5 h-3.5" /> Add a line</button>
            {!!book?.bundles.some((b) => !b.retired) && (
              <select aria-label="Add a bundle" value="" onChange={(e) => addBundle(e.target.value)} className="bg-slate-950 border border-slate-800 rounded-lg px-2 py-1.5 text-xs text-slate-300">
                <option value="">Add a bundle…</option>
                {book.bundles.filter((b) => !b.retired).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            )}
            {catalog.length > 0 && (
              <select aria-label="Add from stock" value="" onChange={(e) => { const it = catalog.find((c) => c.sku === e.target.value); if (it) addLine(it); }} className="bg-slate-950 border border-slate-800 rounded-lg px-2 py-1.5 text-xs text-slate-300">
                <option value="">Add from stock…</option>
                {catalog.map((c) => <option key={c.sku} value={c.sku}>{c.name}{c.unitPrice ? ` (${homeSign()}${c.unitPrice})` : ''}</option>)}
              </select>
            )}
          </div>
          {(editing.promo || book?.rules.some((r) => r.code && !r.off)) && (
            <div role="group" aria-label="Promo code" className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
              {editing.promo ? <>
                <span className="rounded-md border border-slate-700 px-2 py-1 font-mono">{editing.promo.code}</span>
                {code && 'problem' in code ? <span role="alert" className="text-rose-300">{code.problem}</span>
                  : codeId && book && (codeSaves(editing, book, today, codeId) > 0 ? <span className="text-emerald-300">Takes {pounds(codeSaves(editing, book, today, codeId))} off, before {taxWord()}.</span> : <span className="text-amber-200">It doesn’t make anything on this quote cheaper.</span>)}
                <button type="button" onClick={() => setEditing({ ...editing, promo: undefined, lines: book ? editing.lines.map((l) => reprice(l, book, editing.contactId, today)) : editing.lines })} className="text-slate-400 underline">Take off</button>
              </> : <form className="flex gap-2" onSubmit={(e) => {
                e.preventDefault();
                const c = book && checkCode(typedCode, editing, book, quotes, today), known = book?.rules.find((r) => r.code === tidyCode(typedCode));
                if (!c) return;
                // One that only needs more on the quote can go on now, and starts working when it's reached.
                if ('problem' in c && !(known?.minSpend && 'rule' in checkCode(typedCode, editing, { ...book!, rules: book!.rules.map((r) => (r === known ? { ...r, minSpend: undefined } : r)) }, quotes, today))) return setMsg({ ok: false, text: c.problem });
                setMsg(null); setTypedCode('');
                setEditing(changed(editing, { ...editing, promo: { id: known!.id, code: known!.code! } }));
              }}><input aria-label="Promo code" maxLength={24} placeholder="Promo code" value={typedCode} onChange={(e) => setTypedCode(e.target.value)} className={`${input} !w-36 font-mono`} /><button className={`${btn} border border-slate-700 text-slate-200`}>Use code</button></form>}
            </div>
          )}
          <textarea data-quick-customer={editing.contactId} aria-label="Notes for the customer" rows={2} placeholder="Notes for the customer (optional)" className={input} value={editing.notes || ''} onChange={(e) => setEditing({ ...editing, notes: e.target.value })} />
          <div className="grid md:grid-cols-2 gap-3 items-start">
            {vatProblem(editing.lines, company) && <p role="alert" className="text-xs text-rose-300">{vatProblem(editing.lines, company)}</p>}
            <div hidden={simple && !need?.rank} className={`rounded-xl border p-3 text-xs ${need?.rank ? 'border-amber-500/30 bg-amber-500/5 text-amber-200' : 'border-emerald-500/30 bg-emerald-500/5 text-emerald-200'}`}>
              {need?.rank ? (<><p className="font-semibold flex items-center gap-1"><ShieldAlert className="w-3.5 h-3.5" /> Needs approval from {RANK_LABEL[need.rank as 1 | 2 | 3]}</p><ul className="list-disc ml-5 mt-1">{need.reasons.map((r) => <li key={r}>{r}</li>)}</ul><p className="mt-1 text-amber-300/80">{need.needsCosts ? `It goes to ${costs.ask}, or a manager who can see what things cost.` : 'If that\'s you or above, it\'s approved when you submit.'}</p></>)
                : <p className="flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" /> Within the rules: approved when you submit.</p>}
            </div>
            <dl className="text-xs text-slate-300 grid grid-cols-2 gap-x-4 gap-y-0.5 justify-self-end">
              <dt>List price</dt><dd className="text-right">{gbp(totals.list)}</dd>
              <dt>Discount ({totals.discountPct}%)</dt><dd className="text-right">{totals.discount ? '−' : ''}{gbp(totals.discount)}</dd>
              <dt>Net</dt><dd className="text-right">{gbp(totals.net)}</dd>
              <dt>{TaxWord()}</dt><dd className="text-right">{gbp(totals.vat)}</dd>
              <dt className="font-bold text-slate-100">Total</dt><dd className="text-right font-bold text-slate-100">{gbp(totals.total)}</dd>
              <dt>Margin</dt><dd className="text-right">{costs.hidden ? costs.say : totals.marginPct == null ? 'add costs to see it' : `${totals.marginPct}%`}</dd>
              {totals.deposit > 0 && (<><dt>Deposit</dt><dd className="text-right">{gbp(totals.deposit)}</dd></>)}
            </dl>
          </div>
          <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-800">
            <button onClick={() => run(async () => { const r = await submitQuote(editing, me); setEditing(null); setViewing(r.quote.id); return r; }, (r) => r.quote.status === 'approved' ? `${r.quote.number} is approved and ready to send.` : `${r.quote.number} is waiting for ${r.waitingFor.join(' or ')} to approve it.`)}
              className={`${btn} bg-amber-500 text-slate-950`}><Send className="w-3.5 h-3.5" /> {simple ? 'Finish quote' : 'Submit'}</button>
            <button onClick={() => run(async () => { const q = await saveDraft(editing); setEditing(q); return q; }, (q) => `Saved as ${q.number}.`)} className={`${btn} border border-slate-700 text-slate-200`}>Save draft</button>
            <button onClick={() => setEditing(null)} className={`${btn} text-slate-400`}>Close</button>
          </div>
        </div>
      )}

      {view && !editing && (() => {
        const t = quoteTotals(view); const acts = allowedActions(view, today); const st = STATUS[statusOf(view)];
        return (
          <div className="rounded-2xl border border-slate-800 bg-slate-950/70 p-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-100">{view.number}{view.version > 1 ? ` v${view.version}` : ''} · {view.customerName} · {gbp(t.total)}</h3>
              <span className={`text-[10px] px-2 py-0.5 rounded-full border ${st.cls}`}>{st.label}</span>
            </div>
            {view.promo && <p className="text-[11px] text-slate-400">Code {view.promo.code} used.</p>}
            {view.approval && <p className="text-[11px] text-slate-400">{view.approval.reasons.join('; ')}{view.approval.decidedBy ? ` · ${view.approval.approved ? 'Approved' : 'Sent back'} by ${view.approval.decidedBy}${view.approval.note ? `: “${view.approval.note}”` : ''}` : ''}</p>}
            {view.convertedTo && <p className="text-[11px] text-emerald-300">{view.convertedTo.kind === 'invoice' ? 'Draft invoice made: check and issue it in Invoices.' : view.convertedTo.kind === 'job' ? `Booked as ${view.convertedTo.ref}, in Jobs.` : `Sales order ${view.convertedTo.ref} sent to Operations.`}</p>}
            <LostReason quote={view} onSaved={(text) => { setMsg({ ok: true, text }); load(); }} />
            <RecordTalk key={view.id} kind="quote" id={view.id} />
            <CustomerSaid quote={view} by={me.name} onDone={(text) => { setMsg({ ok: true, text }); load(); }} />
            <div className="flex flex-wrap gap-2">
              {acts.includes('edit') && <button onClick={() => setEditing(view)} className={`${btn} border border-slate-700 text-slate-200`}>Edit</button>}
              {acts.includes('send') && <button onClick={() => printQuote(view, () => { run(() => markSent(view.id), 'Marked as sent. Print to PDF from the window that opened, and email it to the customer.'); })} className={`${btn} bg-sky-500 text-slate-950`}><Send className="w-3.5 h-3.5" /> Send (print / PDF)</button>}
              {acts.includes('accept') && <button onClick={() => run(() => markAccepted(view.id), 'Accepted. Turn it into an invoice, an order or a job.')} className={`${btn} bg-emerald-500 text-slate-950`}><CheckCircle2 className="w-3.5 h-3.5" /> Customer accepted</button>}
              {acts.includes('decline') && <button onClick={() => run(() => markDeclined(view.id), 'Marked as declined. Say why below, if you know.')} className={`${btn} border border-slate-700 text-rose-300`}><XCircle className="w-3.5 h-3.5" /> Customer declined</button>}
              {acts.includes('convert') && <button onClick={() => run(() => convertToInvoice(view.id), 'Draft invoice made. Check and issue it in Invoices.')} className={`${btn} bg-emerald-500 text-slate-950`}>Make invoice</button>}
              {acts.includes('convert') && <button onClick={() => run(() => convertToOrder(view.id, me.name), (r) => `Order ${r.orderNumber} sent to Operations.${r.shortfalls.length ? ` On back order: ${r.shortfalls.map((s: any) => `${s.short} × ${s.name}`).join(', ')}.` : ''}`)} className={`${btn} border border-emerald-500/40 text-emerald-300`}>Make sales order</button>}
              {acts.includes('convert') && onBookJob && <button onClick={() => onBookJob(view.id)} className={`${btn} border border-emerald-500/40 text-emerald-300`}>Book as a job</button>}
              {acts.includes('revise') && <button onClick={() => run(async () => { const v = await revise(view.id, me); setEditing(v); return v; }, (v) => `Version ${v.version} started.`)} className={`${btn} border border-slate-700 text-slate-200`}><Copy className="w-3.5 h-3.5" /> Revise</button>}
              <button onClick={() => printQuote(view)} className={`${btn} text-slate-400`}><Printer className="w-3.5 h-3.5" /> Print</button>
              <button onClick={() => setViewing(null)} className={`${btn} text-slate-400`}>Close</button>
            </div>
          </div>
        );
      })()}

      {!editing && !view && <CustomerHealth contacts={contacts} money={money} by={me?.name || 'Someone'} onOpen={onOpenContact} />}
      {!editing && !view && <AskSales me={me} money={money} contacts={contacts} onOpen={onOpenContact} />}
      {!editing && !view && !simple && onOpenContact && <NewLeads me={me} contacts={contacts} onOpen={onOpenContact} />}
      {!editing && !view && <SalesForecast money={money} />}
      {!editing && !view && !simple && <WonAndLostPanel />}
      <div className="flex items-center gap-2 text-xs">
        {(['open', 'all'] as const).map((f) => <button aria-pressed={filter === f} key={f} onClick={() => setFilter(f)} className={`px-2.5 py-1 rounded-md ${filter === f ? 'bg-slate-800 text-slate-100' : 'text-slate-400'}`}>{f === 'open' ? 'Open' : 'All'}</button>)}
      </div>
      <div className="rounded-xl border border-slate-800 overflow-x-auto">
        <table className="stack-on-phone w-full text-xs">
          <thead className="bg-slate-900 text-slate-400"><tr><th className="text-left px-3 py-2">Quote</th><th className="text-left px-3 py-2">Customer</th><th className="text-right px-3 py-2">Total</th><th className="text-left px-3 py-2">Valid until</th><th className="text-left px-3 py-2">Status</th></tr></thead>
          <tbody>
            {shown.length === 0 && <tr><td colSpan={5} className="px-3 py-4 text-slate-500">No quotes yet. Choose a customer and start one.</td></tr>}
            <LongList items={shown} on={filter} columns={5}>{(some) => some.map((q) => { const st = STATUS[statusOf(q)]; return (
              <tr key={q.id} className="border-t border-slate-800 hover:bg-slate-900/60 cursor-pointer" onClick={() => { setViewing(q.id); setEditing(null); setMsg(null); }}>
                <th scope="row" className="px-3 py-2 text-slate-100"><button className="font-semibold hover:underline">{q.number || '(unsaved)'}{q.version > 1 ? ` v${q.version}` : ''}</button></th>
                <td className="px-3 py-2 text-slate-300">{q.customerName}</td>
                <td data-label="Total" className="px-3 py-2 text-right text-slate-200">{gbp(quoteTotals(q).total)}</td>
                <td data-label="Valid until" className="px-3 py-2 text-slate-400">{ukDate(q.validUntil)}</td>
                <td className="px-3 py-2"><span className={`text-[10px] px-2 py-0.5 rounded-full border ${st.cls}`}>{st.label}</span></td>
              </tr>); })}</LongList>
          </tbody>
        </table>
      </div>
    </div>
  );
}
