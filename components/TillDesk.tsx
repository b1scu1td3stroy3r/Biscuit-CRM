'use client';

// The till: selling over the counter, receipts and refunds, and cashing up.
// Card payments are taken on whatever machine the business already has; this
// only records that they went through.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { liveQuery } from 'dexie';
import { ArrowLeft, Banknote, CreditCard, Mail, Minus, Plus, Printer, X } from 'lucide-react';
import { db, Contact, InventoryItem } from '../packages/storage/src/db';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { COST_KINDS } from '../packages/storage/src/costKinds';
import { CompanyDetails, formatMoney, ukDate } from '../packages/storage/src/invoicing';
import { loadInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { isEmail, mailStatus, mailtoLink, sendMail } from '../packages/storage/src/mailer';
import { cleanRule, PriceRule } from '../packages/storage/src/pricing';
import { available, normaliseSku } from '../packages/storage/src/stock';
import {
  basketTotal, canReturn, cardDays, cardLeft, cashWaiting, changeDue, codeFor, countUp, dayFigures, dayHtml, lateTickets, leftIn, likelyCash, lineTotal, needsFull, NOTES_AND_COINS, p, paidBy, Payment, receiptEmail, receiptHtml, refundedTooMuch, refundFor,
  Sale, savedOn, shelfPrice, Ticket, tidyQty, TillCash, TillLine, tillPrice, TillSession, timeOf,
} from '../packages/storage/src/till';
import { bankCash, closeTill, findReceipt, fixPayment, moveCash, openTill, refundSale, takeSale, tillDevice, tillWaiting } from '../packages/storage/src/tillStore';
import { PURCHASE_VAT_CODES, VAT_CODES, VatCode } from '../packages/storage/src/vat';
import { batchKey, findScan, Held, holdings, movesOf, readScan, Scan } from '../packages/storage/src/warehouse';
import { printHtml } from '../lib/printWindow';
import { ScanBox } from './WarehouseDesk';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
const main = `${btn} bg-amber-500 text-slate-950 hover:bg-amber-400`;
const go = `${btn} bg-emerald-500 text-slate-950 hover:bg-emerald-400`;
const label = 'block space-y-1 text-xs text-slate-300';
const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
const today = () => new Date().toLocaleDateString('sv-SE');
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const gbp = (n: number) => formatMoney(n, 'GBP');
const num = (s: string) => (s.trim() === '' ? undefined : Number(s));
const Err = ({ children }: { children: React.ReactNode }) => (children ? <p role="alert" className="text-sm text-rose-300">{children}</p> : null);

interface Data { items: InventoryItem[]; rules: PriceRule[]; sessions: TillSession[]; tickets: Ticket[]; cash: TillCash[]; contacts: Contact[]; held: Map<string, Held[]>; company: CompanyDetails }
function useTill(): Data | null | 'error' {
  const [d, setD] = useState<Data | null | 'error'>(null);
  useEffect(() => {
    const s = liveQuery(async () => {
      const [items, rules, sessions, tickets, cash, contacts, set] = await Promise.all([db.inventory.toArray(), db.table('priceRules').toArray(), db.tillSessions.toArray(), db.tillTickets.toArray(), db.tillCash.toArray(), db.contacts.toArray(), loadInvoiceSettings()]);
      const tracked = items.filter((i) => i.tracks), moves = tracked.length ? await db.stockMovements.toArray() : [];
      return { items, rules: rules.map(cleanRule).filter((r): r is PriceRule => !!r), sessions, tickets: tickets.sort((a, b) => b.at.localeCompare(a.at)), cash, contacts, company: set.company, held: new Map(tracked.map((i) => [normaliseSku(i.sku), holdings(movesOf(i, moves))])) };
    }).subscribe({ next: setD, error: () => setD('error') });
    return () => s.unsubscribe();
  }, []);
  return d;
}

type Tab = 'sell' | 'receipts' | 'takings';
export default function TillDesk({ by, isDirector }: { by: string; isDirector: boolean }) {
  const d = useTill(), [tab, setTab] = useState<Tab>('sell'), [open, setOpen] = useState<string | null>(null);
  if (d === 'error') return <p role="alert" className="text-sm text-rose-300">This couldn’t be loaded. Reload the page to try again.</p>;
  if (!d) return <p className="text-sm text-slate-400">Loading…</p>;
  const mine = d.sessions.find((s) => !s.closed && s.device === tillDevice()), ticket = d.tickets.find((t) => t.id === open);
  return (
    <section aria-label="Till" className="max-w-6xl space-y-4">
      <div><h1 className="text-xl font-bold">Till</h1><p className="text-xs text-slate-400">Sell over the counter. Stock and your accounts are updated with each sale.</p></div>
      <div className="flex flex-wrap gap-x-4 border-b border-slate-800 text-sm">
        {([['sell', 'Sell'], ['receipts', 'Receipts and refunds'], ['takings', 'Takings and cashing up']] as [Tab, string][]).map(([k, l]) => <button key={k} aria-pressed={tab === k} onClick={() => { setTab(k); setOpen(null); }} className={`-mb-px border-b-2 pb-2 ${tab === k ? 'border-amber-400 font-bold text-white' : 'border-transparent text-slate-400'}`}>{l}</button>)}
      </div>
      {tab === 'sell' && (mine ? <Sell key={mine.id} s={mine} d={d} by={by} /> : <Open d={d} by={by} />)}
      {tab === 'receipts' && (ticket ? <TicketView key={ticket.id} t={ticket} s={mine} d={d} by={by} onBack={() => setOpen(null)} onOpen={setOpen} /> : <Receipts d={d} onOpen={setOpen} />)}
      {tab === 'takings' && <Takings mine={mine} d={d} by={by} isDirector={isDirector} onSell={() => setTab('sell')} />}
    </section>
  );
}

// --------------------------------------------------------------- opening

const NAME = 'biscuit_till_name';
function Open({ d, by }: { d: Data; by: string }) {
  const [till, setTill] = useState(() => { try { return localStorage.getItem(NAME) || 'Till 1'; } catch { return 'Till 1'; } }), [float, setFloat] = useState(''), [from, setFrom] = useState<'' | 'bank' | 'own'>(''), [error, setError] = useState(''), [id] = useState(newRecordId), [busy, setBusy] = useState(false);
  const left = leftIn(till, d.sessions), n = num(float);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try { await openTill({ id, till, float: n ?? 0, from: from || undefined, by }); try { localStorage.setItem(NAME, till.trim()); } catch {} } catch (x) { setError(why(x)); setBusy(false); }
  };
  return (
    <form onSubmit={save} aria-label="Open the till" className={`${card} max-w-md space-y-3`}>
      <h2 className="font-bold">Open the till</h2>
      <label className={label}>Name<input className={input} value={till} onChange={(e) => setTill(e.target.value)} /></label>
      <label className={label}>Cash in it now (£)<input className={input} type="number" min={0} step="0.01" inputMode="decimal" value={float} onChange={(e) => setFloat(e.target.value)} /></label>
      {left !== undefined
        ? <p className="text-xs text-slate-400">It was left with {gbp(left)}.{n !== undefined && p(n) !== p(left) ? <span className="text-amber-300"> That’s {gbp(Math.abs(n - left))} {n < left ? 'less' : 'more'}, which goes in the accounts as a difference.</span> : ''}</p>
        : !!n && <label className={label}>Where did that come from?<select className={input} value={from} onChange={(e) => setFrom(e.target.value as any)}><option value="">Choose…</option><option value="bank">Taken out of the business’s bank account</option><option value="own">My own money</option></select></label>}
      <Err>{error}</Err>
      <button className={main} disabled={busy || float === ''}>Open it</button>
    </form>
  );
}

// --------------------------------------------------------------- selling

interface Basket { id: string; lines: (TillLine & { typed?: boolean })[]; contactId?: number }
const BASKET = 'biscuit_till_basket';
const fresh = (): Basket => ({ id: newRecordId(), lines: [] });
/** What was being rung up, kept in case the page is closed part way. */
const saved = (sessionId: string): Basket => { try { const b = JSON.parse(localStorage.getItem(BASKET) || 'null'); if (b?.sessionId === sessionId && typeof b.id === 'string' && Array.isArray(b.lines)) return b; } catch {} return fresh(); };

/** A scanner types very fast and presses Enter. This catches it wherever the page was last touched, so Enter can't press the last button again. */
function useScanner(onScan: (s: Scan) => void) {
  const f = useRef(onScan); useEffect(() => { f.current = onScan; });
  useEffect(() => {
    let text = '', last = 0;
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement)?.closest?.('input,select,textarea')) return;
      if (e.timeStamp - last > 120) text = '';
      last = e.timeStamp;
      if (e.key === 'Enter' && text.length >= 3) { e.preventDefault(); const t = text; text = ''; f.current(readScan(t)); } else if (e.key.length === 1) text += e.key;
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, []);
}

function Sell({ s, d, by }: { s: TillSession; d: Data; by: string }) {
  const vat = !!d.company.vatNumber?.trim();
  const [b, setB] = useState<Basket>(() => saved(s.id)), [find, setFind] = useState(''), [cat, setCat] = useState(''), [say, setSay] = useState(''), [byHand, setByHand] = useState(false), [paying, setPaying] = useState(false), [done, setDone] = useState<Sale | null>(null);
  useEffect(() => { try { localStorage.setItem(BASKET, JSON.stringify({ ...b, sessionId: s.id })); } catch {} }, [b, s.id]);
  const priced = (lines: Basket['lines'], contactId?: number): Basket['lines'] => lines.map((l) => {
    const i = l.sku && !l.typed ? d.items.find((x) => normaliseSku(x.sku) === normaliseSku(l.sku!)) : undefined;
    const now = i && tillPrice(i, lines.filter((x) => x.sku === l.sku).reduce((t, x) => t + (x.qty || 0), 0), d.rules, today(), vat, contactId);
    if (!now) return l;
    const { why: _, ...rest } = l;
    return { ...rest, ...now, code: codeFor(i, vat) };
  });
  const setLines = (f: (l: Basket['lines']) => Basket['lines']) => setB((was) => ({ ...was, lines: priced(f(was.lines), was.contactId) }));
  const add = (i: InventoryItem, scan?: Scan) => {
    setSay('');
    if (done) setDone(null);
    if (shelfPrice(i, vat) === null) return setSay(`${i.name} has no selling price. Add one in Stock levels, or add it by hand.`);
    const held = (d.held.get(normaliseSku(i.sku)) ?? []).filter((h) => h.batch && h.qty > 0), code = scan?.serial ?? scan?.batch, known = code && held.find((h) => h.batch === batchKey(code)), only = i.tracks === 'batch' && new Set(held.map((h) => h.batch)).size === 1 ? held[0] : undefined, h = known || only || undefined;
    if (h?.expires && h.expires < today()) setSay(`${i.name}: batch ${h.batch} passed its date on ${ukDate(h.expires)}.`);
    if (i.tracks === 'serial' && h && b.lines.some((l) => l.sku === i.sku && l.batch === h.batch)) return setSay(`${h.batch} is already in the basket.`);
    setLines((lines) => {
      const same = i.tracks === 'serial' ? undefined : lines.find((l) => l.sku === i.sku && l.batch === h?.batch);
      return same ? lines.map((l) => (l === same ? { ...l, qty: tidyQty(l.qty + 1) } : l)) : [...lines, { id: newRecordId(), sku: i.sku, name: i.name, qty: 1, usual: 0, each: 0, code: 'standard', batch: h?.batch, expires: h?.expires }];
    });
  };
  const scan = (x: Scan) => { if (paying) return; const hit = findScan(x, d.items, []).item; if (hit) add(hit, x); else setSay(`Nothing in your stock has ${x.text}. Add it by hand, or teach Biscuit the barcode in Warehouse.`); };
  useScanner(scan);

  const sold = useMemo(() => { const since = new Date(Date.now() - 30 * 864e5).toISOString(), m = new Map<string, number>(); for (const t of d.tickets) if (t.kind === 'sale' && t.at > since) for (const l of t.lines) if (l.sku) m.set(l.sku, (m.get(l.sku) ?? 0) + 1); return m; }, [d.tickets]);
  const forSale = useMemo(() => d.items.filter((i) => shelfPrice(i, vat) !== null).sort((a, z) => (sold.get(z.sku) ?? 0) - (sold.get(a.sku) ?? 0) || a.name.localeCompare(z.name)), [d.items, sold, vat]);
  const cats = [...new Set(forSale.map((i) => i.category).filter(Boolean))].sort(), q = find.trim().toLowerCase();
  const shown = forSale.filter((i) => (!cat || i.category === cat) && (!q || `${i.name} ${i.sku}`.toLowerCase().includes(q)));
  const total = basketTotal(b.lines), off = savedOn(b.lines), unsure = vat ? b.lines.filter((l) => l.sku && !d.items.find((i) => i.sku === l.sku)?.vatCode) : [];
  const basket = useRef<HTMLDivElement>(null), [near, setNear] = useState(false);
  useEffect(() => {
    if (done || !basket.current) return;
    const o = new IntersectionObserver(([e]) => setNear(e.isIntersecting && e.intersectionRatio > 0.3), { threshold: [0, 0.3, 0.6] });
    o.observe(basket.current);
    return () => o.disconnect();
  }, [done]);
  const clear = () => { setB(fresh()); setPaying(false); setSay(''); };

  if (done) return <Done t={done} d={d} onNext={() => setDone(null)} />;
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_24rem]">
      <div className="space-y-3">
        <ScanBox auto onScan={scan} hint="Scan or type a barcode or SKU" />
        <div className="flex flex-wrap gap-2">
          <input aria-label="Find something" placeholder="Find something by name" className={`${input} min-w-40 flex-1`} value={find} onChange={(e) => setFind(e.target.value)} />
          {cats.length > 1 && <select aria-label="Category" className={`${input} max-w-48`} value={cat} onChange={(e) => setCat(e.target.value)}><option value="">Everything</option>{cats.map((c) => <option key={c}>{c}</option>)}</select>}
          <button className={quiet} onClick={() => setByHand(true)}><Plus className="h-4 w-4" /> Something else</button>
        </div>
        {say && <p role="status" className="text-sm text-amber-300">{say}</p>}
        {byHand && <ByHand vat={vat} onClose={() => setByHand(false)} onAdd={(l) => { setLines((x) => [...x, l]); setByHand(false); }} />}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
          {shown.slice(0, 60).map((i) => <button key={i.id} onMouseDown={(e) => e.preventDefault()} onClick={() => add(i)} disabled={paying} className="flex min-h-20 flex-col justify-between rounded-xl border border-slate-800 bg-slate-900 p-3 text-left hover:border-amber-500 disabled:opacity-50"><span className="text-sm font-semibold leading-tight">{i.name}</span><span className="mt-1 flex justify-between text-xs"><b>{gbp(shelfPrice(i, vat)!)}</b><span className={available(i) > 0 ? 'text-slate-500' : 'text-amber-300'}>{available(i)} free</span></span></button>)}
        </div>
        {shown.length > 60 && <p className="text-xs text-slate-400">Showing 60 of {shown.length}. Type a name to find the rest.</p>}
        {!forSale.length && <p className="text-sm text-slate-300">Nothing in your stock has a selling price yet. Add prices in Stock levels, or use Something else.</p>}
        {!!forSale.length && !shown.length && <p className="text-sm text-slate-400">Nothing matches.</p>}
      </div>
      {b.lines.length > 0 && !paying && !near && <button className={`${go} fixed inset-x-4 bottom-20 z-20 py-3 md:bottom-4 text-base shadow-lg lg:hidden`} onClick={() => basket.current?.scrollIntoView({ behavior: 'smooth' })}>Basket: {gbp(total)}</button>}
      <div ref={basket} aria-label="Basket" role="region" className={`${card} h-fit scroll-mt-4 space-y-3 lg:sticky lg:top-4`}>
        {!b.lines.length ? <p className="text-sm text-slate-400">Tap something, or scan it, to start.</p> : <ul className="divide-y divide-slate-800">
          {b.lines.map((l) => <BasketLine key={l.id} l={l} d={d} locked={paying} onChange={(x) => setLines((all) => all.map((y) => (y.id === l.id ? { ...y, ...x } : y)))} onGone={() => setLines((all) => all.filter((y) => y.id !== l.id))} />)}
        </ul>}
        {b.lines.length > 0 && <>
          <Customer d={d} id={b.contactId} locked={paying} onPick={(contactId) => setB((was) => ({ ...was, contactId, lines: priced(was.lines, contactId) }))} />
          {off > 0 && <p className="flex justify-between text-xs text-emerald-300"><span>Saved</span><span>{gbp(off)}</span></p>}
          <p className="flex items-baseline justify-between"><span>Total</span><b className="text-2xl" data-testid="total">{gbp(total)}</b></p>
          {unsure.length > 0 && <p className="text-xs text-amber-300">Charging 20% VAT on {unsure.map((l) => l.name).join(', ')}, because no VAT rate has been chosen. Set it in Stock levels.</p>}
          {paying ? <Pay total={total} onBack={() => setPaying(false)} onPaid={async (payments) => {
            const c = d.contacts.find((x) => x.id === b.contactId);
            const sale = await takeSale({ id: b.id, sessionId: s.id, lines: b.lines.map(({ typed: _, ...l }) => l), payments, contactId: b.contactId, customerName: c?.name, by });
            clear(); setDone(sale);
          }} /> : <div className="flex gap-2"><button className={`${go} flex-1 py-3 text-base`} onClick={() => { const bad = b.lines.find((l) => !(l.qty > 0)); if (bad) setSay(`Check how many ${bad.name}.`); else setPaying(true); }}>Pay {gbp(total)}</button><button className={quiet} onClick={clear}>Clear</button></div>}
        </>}
      </div>
    </div>
  );
}

function BasketLine({ l, d, locked, onChange, onGone }: { l: Basket['lines'][number]; d: Data; locked: boolean; onChange: (x: Partial<TillLine>) => void; onGone: () => void }) {
  const [more, setMore] = useState(false), [text, setText] = useState(String(l.qty));
  useEffect(() => { setText((t) => (num(t) === l.qty || (!t && !l.qty) ? t : String(l.qty))); }, [l.qty]);
  const i = l.sku ? d.items.find((x) => x.sku === l.sku) : undefined, held = (l.sku && d.held.get(normaliseSku(l.sku))) || [], serial = i?.tracks === 'serial';
  const batches = [...new Map(held.filter((h) => h.batch && h.qty > 0).map((h) => [h.batch!, h])).values()].sort((a, z) => (a.expires ?? '9').localeCompare(z.expires ?? '9'));
  const short = i ? tidyQty(l.qty - available(i)) : 0, step = (n: number) => { const q = tidyQty(l.qty + n); if (q > 0) onChange({ qty: q }); };
  return (
    <li className="space-y-1.5 py-2 text-sm">
      <div className="flex items-start justify-between gap-2"><button className="min-w-0 text-left" onClick={() => setMore(!more)} aria-expanded={more}><span className="font-semibold">{l.name}</span><span className="block text-xs text-slate-400">{gbp(l.each)} each{l.why ? `, ${l.why}` : ''}{l.off ? `, ${l.off}% off` : ''}</span></button><b>{gbp(lineTotal(l))}</b></div>
      <div className="flex items-center gap-1">
        {!(serial && l.batch) && <><button aria-label={`One less ${l.name}`} disabled={locked || l.qty <= 1} className={`${quiet} px-2`} onClick={() => step(-1)}><Minus className="h-4 w-4" /></button>
          <input aria-label={`How many ${l.name}`} className={`${input} w-16 text-center`} inputMode="decimal" disabled={locked} value={text} onChange={(e) => { setText(e.target.value); const n = num(e.target.value); onChange({ qty: n !== undefined && n > 0 ? tidyQty(n) : 0 }); }} />
          <button aria-label={`One more ${l.name}`} disabled={locked} className={`${quiet} px-2`} onClick={() => step(1)}><Plus className="h-4 w-4" /></button></>}
        <button className="ml-auto text-xs text-slate-400 underline" disabled={locked} onClick={() => setMore(!more)}>{more ? 'Less' : 'Discount'}</button>
        <button aria-label={`Take off ${l.name}`} disabled={locked} className={`${quiet} px-2`} onClick={onGone}><X className="h-4 w-4" /></button>
      </div>
      {i?.tracks && <select aria-label={`${serial ? 'Serial number' : 'Batch'} of ${l.name}`} disabled={locked} className={input} value={l.batch ?? ''} onChange={(e) => { const h = batches.find((x) => x.batch === e.target.value); onChange({ batch: h?.batch, expires: h?.expires, ...(serial && h ? { qty: 1 } : {}) }); }}><option value="">{serial ? 'Which serial number? Not sure' : 'Which batch? Not sure'}</option>{batches.map((h) => <option key={h.batch} value={h.batch}>{h.batch}{h.expires ? `, ${h.expires < today() ? 'out of date since' : 'to'} ${ukDate(h.expires)}` : ''}</option>)}</select>}
      {short > 0 && <p className="text-xs text-amber-300">Biscuit thinks {available(i!) > 0 ? `only ${available(i!)} are free` : 'none are free'}{i!.reserved > 0 ? ` (${i!.reserved} kept for orders)` : ''}. You can still sell {l.qty === 1 ? 'it' : 'them'}.</p>}
      {more && <label className={label}>Percent off<input className={`${input} max-w-24`} type="number" min={0} max={100} disabled={locked} value={l.off ?? ''} onChange={(e) => { const n = num(e.target.value); onChange({ off: n === undefined ? undefined : Math.min(100, Math.max(0, n)) }); }} /></label>}
    </li>
  );
}

function Customer({ d, id, locked, onPick }: { d: Data; id?: number; locked: boolean; onPick: (id?: number) => void }) {
  const [text, setText] = useState(''), c = d.contacts.find((x) => x.id === id), q = text.trim().toLowerCase();
  if (c) return <p className="flex items-center justify-between gap-2 text-xs text-slate-300"><span>For {c.name}{c.company ? `, ${c.company}` : ''}</span><button className="underline" disabled={locked} onClick={() => onPick(undefined)}>Remove</button></p>;
  const hits = q.length > 1 ? d.contacts.filter((x) => `${x.name} ${x.company ?? ''} ${x.email ?? ''} ${x.phone ?? ''}`.toLowerCase().includes(q)).slice(0, 5) : [];
  return <div className="space-y-1"><input aria-label="Customer (optional)" placeholder="Customer (optional), for their prices" disabled={locked} className={input} value={text} onChange={(e) => setText(e.target.value)} />{hits.map((x) => <button key={x.id} className="block w-full rounded-lg bg-slate-800 px-2 py-1.5 text-left text-xs" onClick={() => { onPick(x.id); setText(''); }}>{x.name}{x.company ? `, ${x.company}` : ''}</button>)}</div>;
}

function ByHand({ vat, onAdd, onClose }: { vat: boolean; onAdd: (l: Basket['lines'][number]) => void; onClose: () => void }) {
  const [name, setName] = useState(''), [price, setPrice] = useState(''), [code, setCode] = useState<VatCode | ''>(vat ? '' : 'outside_scope'), n = num(price);
  return (
    <form aria-label="Something else" className={`${card} space-y-2`} onSubmit={(e) => { e.preventDefault(); if (name.trim() && n !== undefined && n >= 0 && code) { const each = Math.round(n * 100) / 100; onAdd({ id: newRecordId(), name: name.trim(), qty: 1, usual: each, each, code, typed: true }); } }}>
      <div className="grid gap-2 sm:grid-cols-3"><label className={label}>What is it<input autoFocus className={input} value={name} onChange={(e) => setName(e.target.value)} /></label><label className={label}>Price{vat ? ' with VAT' : ''} (£)<input className={input} type="number" min={0} step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} /></label>
        {vat && <label className={label}>VAT rate<select className={input} value={code} onChange={(e) => setCode(e.target.value as VatCode)}><option value="">Choose…</option>{VAT_CODES.filter((c) => c.code !== 'overseas').map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}</select></label>}</div>
      <div className="flex gap-2"><button className={main} disabled={!name.trim() || !(n! >= 0) || !code}>Add it</button><button type="button" className={quiet} onClick={onClose}>Cancel</button></div>
    </form>
  );
}

/** Used for sales and, with `back`, for giving money back. */
function Pay({ total, onPaid, onBack, back, cardMost }: { total: number; onPaid: (p: Payment[]) => Promise<void>; onBack?: () => void; back?: boolean; cardMost?: number }) {
  const [paid, setPaid] = useState<Payment[]>([]), [how, setHow] = useState<'' | 'cash' | 'card'>(''), [text, setText] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const due = Math.max(0, (p(total) - p(paid.reduce((t, x) => t + x.amount, 0))) / 100), most = Math.min(due, Math.max(0, cardMost ?? Infinity) - paidBy(paid, 'card')), n = num(text);
  const finish = async (all: Payment[]) => { setBusy(true); setError(''); try { await onPaid(all); } catch (e) { setError(why(e)); setBusy(false); } };
  const take = (x: Payment) => { const all = [...paid, x]; setPaid(all); setHow(''); setText(''); setError(''); if (p(all.reduce((t, y) => t + y.amount, 0)) >= p(total)) void finish(all); };
  const cash = (given: number) => { const g = Math.round(given * 100) / 100; if (!(g > 0)) return setError('Say how much.'); take(back ? { method: 'cash', amount: Math.min(g, due) } : g >= due ? { method: 'cash', amount: due, given: g } : { method: 'cash', amount: g, given: g }); };
  const byCard = () => { const a = Math.round((n ?? most) * 100) / 100; if (!(a > 0) || a > most) return setError(`That has to be up to ${gbp(most)}.`); take({ method: 'card', amount: a }); };
  return (
    <div role="group" aria-label={back ? 'Give it back' : 'Take payment'} className="space-y-3 rounded-xl bg-slate-950 p-3">
      {paid.map((x, i) => <p key={i} className="flex justify-between text-sm text-emerald-300"><span>{x.method === 'cash' ? 'Cash' : 'Card'}</span><span>{gbp(x.amount)}</span></p>)}
      {due > 0 && paid.length > 0 && <p className="flex justify-between text-sm font-bold"><span>{back ? 'Still to give back' : 'Still to pay'}</span><span>{gbp(due)}</span></p>}
      {due <= 0 ? <button className={`${go} w-full`} disabled={busy} onClick={() => finish(paid)}>{busy ? 'Saving…' : paid.length ? 'Try again' : 'Finish, nothing to pay'}</button>
        : !how ? <div className="grid grid-cols-2 gap-2"><button className={`${main} py-4 text-base`} onClick={() => setHow('cash')}><Banknote className="h-5 w-5" /> Cash</button><button className={`${main} py-4 text-base`} disabled={most <= 0} onClick={() => { setHow('card'); setText(''); }}><CreditCard className="h-5 w-5" /> Card</button></div>
        : how === 'cash' ? <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); cash(n ?? due); }}>
            {!back && <div className="flex flex-wrap gap-2">{likelyCash(due).map((x) => <button key={x} type="button" className={`${quiet} py-3 text-sm`} onClick={() => cash(x)}>{x === due ? `Exactly ${gbp(x)}` : gbp(x)}</button>)}</div>}
            <label className={label}>{back ? 'Cash to give back (£)' : 'Or type what they gave you (£)'}<input className={input} type="number" min={0} step="0.01" inputMode="decimal" placeholder={due.toFixed(2)} value={text} onChange={(e) => setText(e.target.value)} /></label>
            {!back && n !== undefined && n > due && <p className="text-sm">Change: <b>{gbp(n - due)}</b></p>}
            <div className="flex gap-2"><button className={`${go} flex-1`}>{back ? 'Given back' : 'Take cash'}</button><button type="button" className={quiet} onClick={() => { setHow(''); setText(''); }}>Back</button></div>
          </form>
        : <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); byCard(); }}>
            <p className="text-sm">{back ? 'Refund' : 'Take'} <b>{gbp(n ?? most)}</b> on your card machine{back ? ', to the card they paid with' : ''}, then say when it’s gone through.</p>
            <label className={label}>Only part of it by card? (£)<input className={input} type="number" min={0} step="0.01" inputMode="decimal" placeholder={most.toFixed(2)} value={text} onChange={(e) => setText(e.target.value)} /></label>
            <div className="flex gap-2"><button className={`${go} flex-1`}>It went through</button><button type="button" className={quiet} onClick={() => { setHow(''); setText(''); }}>{back ? 'Back' : 'It didn’t'}</button></div>
          </form>}
      {!paid.length && !how && onBack && <button className="text-xs text-slate-400 underline" onClick={onBack}>{back ? 'Change what’s coming back' : 'Back to the basket'}</button>}
      {paid.length > 0 && !busy && <button className="text-xs text-slate-400 underline" onClick={() => { setPaid([]); setHow(''); setError(''); }}>Start the payment again</button>}
      <Err>{error}</Err>
    </div>
  );
}

function Done({ t, d, onNext }: { t: Sale; d: Data; onNext: () => void }) {
  const change = changeDue(t.payments);
  return (
    <div className={`${card} max-w-md space-y-4`} role="status" aria-label="Sold">
      <p className="text-sm text-emerald-300">Sold. {gbp(t.total)}, receipt {t.number}.</p>
      {change > 0 && <p>Change <b className="block text-4xl">{gbp(change)}</b></p>}
      <button autoFocus className={`${go} w-full py-3 text-base`} onClick={onNext}>Next customer</button>
      <ReceiptButtons t={t} d={d} />
    </div>
  );
}

// -------------------------------------------------------------- receipts

function ReceiptButtons({ t, d }: { t: Ticket; d: Data }) {
  const known = d.contacts.find((c) => c.id === t.contactId), full = needsFull(t, d.company);
  const [to, setTo] = useState<string | null>(null), [inv, setInv] = useState<{ name: string; address: string } | null>(null), [said, setSaid] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const send = async (e: React.FormEvent) => {
    e.preventDefault(); setError(''); const email = (to ?? '').trim(); if (!isEmail(email)) return setError('Check the email address.');
    setBusy(true); const m = { to: [email], ...receiptEmail(t, d.company) };
    try { if ((await mailStatus()).canSend) { await sendMail(m); setSaid(`Sent to ${email}.`); } else { window.location.href = mailtoLink(m); setSaid('It’s open in your mail app. Press send there.'); } setTo(null); } catch (x) { setError(why(x)); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-2">
      {!d.company.name && <p className="text-xs text-amber-300">Add your business name and address under Invoices, Settings, so they’re on receipts.</p>}
      <div className="flex flex-wrap gap-2"><button className={quiet} onClick={() => printHtml(receiptHtml(t, d.company))}><Printer className="h-4 w-4" /> Print {t.kind === 'refund' ? 'refund' : 'receipt'}</button><button className={quiet} onClick={() => { setTo(to === null ? known?.email ?? '' : null); setSaid(''); }}><Mail className="h-4 w-4" /> Email it</button>
        {t.kind === 'sale' && d.company.vatNumber?.trim() && <button className={quiet} onClick={() => setInv(inv ? null : { name: known?.company || known?.name || '', address: known?.billingAddress || '' })}>Full VAT invoice</button>}</div>
      {full && <p className="text-xs text-amber-300">{full}</p>}
      {to !== null && <form onSubmit={send} className="flex gap-2"><input aria-label="Email address" type="email" autoFocus className={input} value={to} onChange={(e) => setTo(e.target.value)} /><button className={main} disabled={busy}>{busy ? 'Sending…' : 'Send'}</button></form>}
      {inv && <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); printHtml(receiptHtml(t, d.company, inv)); }}><label className={label}>Their name or business<input className={input} value={inv.name} onChange={(e) => setInv({ ...inv, name: e.target.value })} /></label><label className={label}>Their address<textarea rows={2} className={input} value={inv.address} onChange={(e) => setInv({ ...inv, address: e.target.value })} /></label><button className={main} disabled={!inv.name.trim() || !inv.address.trim()}>Print the invoice</button></form>}
      {said && <p role="status" className="text-xs text-emerald-300">{said}</p>}<Err>{error}</Err>
    </div>
  );
}
const howPaid = (t: Ticket) => [paidBy(t.payments, 'cash') > 0 && 'cash', paidBy(t.payments, 'card') > 0 && 'card'].filter(Boolean).join(' and ') || 'nothing to pay';

function Receipts({ d, onOpen }: { d: Data; onOpen: (id: string) => void }) {
  const [say, setSay] = useState(''), [n, setN] = useState(30);
  const find = async (x: Scan) => { const t = await findReceipt(x.text); if (t) onOpen(t.id); else setSay(`There’s no receipt ${x.text} here.`); };
  useScanner(find);
  return (
    <div className="max-w-2xl space-y-3">
      <ScanBox onScan={find} hint="Scan the receipt, or type its number" />
      {say && <p role="status" className="text-sm text-amber-300">{say}</p>}
      {!d.tickets.length && <p className="text-sm text-slate-400">Nothing has been sold yet.</p>}
      <ul className="divide-y divide-slate-800">{d.tickets.slice(0, n).map((t) => <li key={t.id}><button onClick={() => onOpen(t.id)} className="flex w-full items-center justify-between gap-3 py-2.5 text-left text-sm hover:text-amber-300"><span className="min-w-0"><b>{t.number}</b>{t.kind === 'refund' && <span className="text-rose-300"> Refund</span>}<span className="block truncate text-xs text-slate-400">{ukDate(t.day)}, {timeOf(t.at)}, {howPaid(t)}: {t.lines.map((l) => l.name).join(', ')}</span></span><b className={t.kind === 'refund' ? 'text-rose-300' : ''}>{t.kind === 'refund' ? '−' : ''}{gbp(t.total)}</b></button></li>)}</ul>
      {d.tickets.length > n && <button className={quiet} onClick={() => setN(n + 50)}>Show more</button>}
    </div>
  );
}

function TicketView({ t, s, d, by, onBack, onOpen }: { t: Ticket; s?: TillSession; d: Data; by: string; onBack: () => void; onOpen: (id: string) => void }) {
  const [refunding, setRefunding] = useState(false), [error, setError] = useState(''), [split, setSplit] = useState<string | null>(null);
  const backs = d.tickets.filter((x) => x.kind === 'refund' && x.refundOf === t.id), left = t.kind === 'sale' ? canReturn(t, d.tickets) : [], twice = t.kind === 'sale' ? refundedTooMuch(t, d.tickets) : 0, canFix = s && t.sessionId === s.id && t.total > 0, cards = paidBy(t.payments, 'card');
  const fix = async (toCard: number) => { setError(''); try { await fixPayment(t.id, ([{ method: 'cash', amount: (p(t.total) - p(toCard)) / 100 }, { method: 'card', amount: toCard }] as Payment[]).filter((x) => x.amount > 0), t.fixes ?? 0); setSplit(null); } catch (e) { setError(why(e)); } };
  return (
    <div className="max-w-xl space-y-4">
      <button className={quiet} onClick={onBack}><ArrowLeft className="h-4 w-4" /> All receipts</button>
      <article aria-label={t.number} className={`${card} space-y-3 text-sm`}>
        <div className="flex justify-between gap-2"><h2 className="text-lg font-bold">{t.kind === 'refund' ? 'Refund ' : ''}{t.number}</h2><b className="text-lg">{gbp(t.total)}</b></div>
        <p className="text-xs text-slate-400">{ukDate(t.day)}, {timeOf(t.at)}{t.by ? `, by ${t.by}` : ''}{t.customerName ? `, to ${t.customerName}` : ''}. {t.kind === 'refund' ? 'Given back by' : 'Paid by'} {howPaid(t)}{cards > 0 && cards < t.total ? ` (${gbp(cards)} on the card)` : ''}.</p>
        <ul className="divide-y divide-slate-800">{t.lines.map((l, i) => <li key={i} className="flex justify-between gap-2 py-1.5"><span>{l.qty} × {l.name}{'off' in l && l.off ? ` (${l.off}% off)` : ''}{left[i]?.back ? <span className="text-rose-300"> {left[i].back} returned</span> : ''}{'restock' in l && l.sku ? <span className="text-slate-400"> {l.restock ? 'back in stock' : 'not put back in stock'}</span> : ''}</span><span>{gbp(l.total)}</span></li>)}</ul>
        {t.kind === 'refund' && <p className="text-xs text-slate-300">{t.reason}. For <button className="underline" onClick={() => onOpen(t.refundOf)}>{t.saleNumber}</button>.</p>}
        {backs.map((r) => <button key={r.id} className="block text-xs text-rose-300 underline" onClick={() => onOpen(r.id)}>{r.number}: {gbp(r.total)} given back on {ukDate(r.day)}</button>)}
        {twice > 0 && <p role="alert" className="text-xs text-rose-300">{gbp(twice)} more has been given back than was paid. Two people may have refunded this at the same time.</p>}
        <ReceiptButtons t={t} d={d} />
        {canFix && split === null && <p className="text-xs text-slate-400">Wrong way of paying? {cards < t.total && <button className="underline" onClick={() => fix(t.total)}>It was all card</button>} {cards > 0 && <button className="underline" onClick={() => fix(0)}>It was all cash</button>} <button className="underline" onClick={() => setSplit('')}>Some of each</button></p>}
        {split !== null && <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void fix(num(split) ?? 0); }}><label className={label}>How much was by card (£)<input autoFocus className={input} type="number" min={0} max={t.total} step="0.01" value={split} onChange={(e) => setSplit(e.target.value)} /></label><button className={main} disabled={split === ''}>Save</button><button type="button" className={quiet} onClick={() => setSplit(null)}>Cancel</button></form>}
        <Err>{error}</Err>
        {t.kind === 'sale' && left.some((c) => c.left > 0) && (!s ? <p className="text-xs text-slate-400">Open the till to refund this.</p> : !refunding && <button className={main} onClick={() => setRefunding(true)}>Refund</button>)}
      </article>
      {refunding && s && t.kind === 'sale' && <Refund t={t} s={s} d={d} by={by} onClose={() => setRefunding(false)} onDone={onOpen} />}
    </div>
  );
}

function Refund({ t, s, d, by, onClose, onDone }: { t: Sale; s: TillSession; d: Data; by: string; onClose: () => void; onDone: (id: string) => void }) {
  const can = canReturn(t, d.tickets).filter((c) => c.left > 0);
  const [id] = useState(newRecordId), [want, setWant] = useState<Record<string, string>>({}), [bad, setBad] = useState<Record<string, boolean>>({}), [reason, setReason] = useState(''), [paying, setPaying] = useState(false);
  const chosen = can.map((c) => ({ lineId: c.line.id, qty: num(want[c.line.id] ?? '') ?? 0, restock: !bad[c.line.id] }));
  let sum: ReturnType<typeof refundFor> | null = null, problem = '';
  try { sum = refundFor(t, d.tickets, chosen); } catch (e) { problem = why(e); }
  const most = cardLeft(t, d.tickets);
  return (
    <div role="group" aria-label="Refund" className={`${card} space-y-3`}><form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (sum?.total && reason.trim()) setPaying(true); }}>
      <div className="flex items-center justify-between"><h2 className="font-bold">What’s coming back?</h2><button type="button" className="text-xs underline" disabled={paying} onClick={() => setWant(Object.fromEntries(can.map((c) => [c.line.id, String(c.left)])))}>All of it</button></div>
      <ul className="space-y-3">{can.map(({ line, left }) => <li key={line.id} className="flex flex-wrap items-center gap-3 text-sm"><input aria-label={`How many ${line.name}`} disabled={paying} className={`${input} max-w-20`} type="number" min={0} max={left} step="any" placeholder="0" value={want[line.id] ?? ''} onChange={(e) => setWant({ ...want, [line.id]: e.target.value })} /><span className="flex-1">of {left} {line.name}</span>{line.sku && Number(want[line.id]) > 0 && <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" disabled={paying} checked={!bad[line.id]} onChange={(e) => setBad({ ...bad, [line.id]: !e.target.checked })} /> Put back in stock</label>}</li>)}</ul>
      <label className={label}>Why<input list="till-reasons" className={input} disabled={paying} value={reason} onChange={(e) => setReason(e.target.value)} /></label><datalist id="till-reasons">{['Changed their mind', 'Faulty', 'Wrong item', 'Charged wrongly'].map((x) => <option key={x} value={x} />)}</datalist>
      <Err>{problem}</Err>
      {sum && sum.total > 0 && <p className="flex justify-between"><span>To give back</span><b className="text-xl">{gbp(sum.total)}</b></p>}
      {paying && sum ? null : <div className="flex gap-2"><button className={main} disabled={!sum?.total || !reason.trim()}>Give the money back</button><button type="button" className={quiet} onClick={onClose}>Cancel</button></div>}
      </form>
      {paying && sum && <>
        <p className="text-xs text-slate-400">{most > 0 ? `${gbp(Math.min(most, sum.total))} can go back to their card.` : 'They paid cash, so it goes back as cash.'}</p>
        <Pay back total={sum.total} cardMost={most} onBack={() => setPaying(false)} onPaid={async (payments) => { const r = await refundSale({ id, sessionId: s.id, saleId: t.id, want: chosen, payments, reason, by }); onDone(r.id); }} /></>}
    </div>
  );
}

// --------------------------------------------------------------- takings

function Figures({ s, d }: { s: TillSession; d: Data }) {
  const f = dayFigures(s, d.tickets, d.cash), rows: [string, string][] = [['Sales', gbp(f.sales)], ...(f.refunds ? [['Refunds', `−${gbp(f.refunds)}`] as [string, string]] : []), ['By card', gbp(f.card)], ['In cash', gbp(f.cash)], ...(f.off ? [['Discounts given', gbp(f.off)] as [string, string]] : [])];
  return <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-3">{rows.map(([k, v]) => <div key={k}><dt className="text-xs text-slate-400">{k}</dt><dd className="font-bold">{v}</dd></div>)}</dl>;
}

function Takings({ mine, d, by, isDirector, onSell }: { mine?: TillSession; d: Data; by: string; isDirector: boolean; onSell: () => void }) {
  const [act, setAct] = useState<'' | 'in' | 'out' | 'cost' | 'close'>(''), [far, setFar] = useState<string | null>(null), [n, setN] = useState(14);
  const others = d.sessions.filter((s) => !s.closed && s !== mine), past = d.sessions.filter((s) => s.closed).sort((a, b) => b.openedAt.localeCompare(a.openedAt));
  return (
    <div className="max-w-3xl space-y-4">
      {mine ? <div className={`${card} space-y-4`}>
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-bold">{mine.till}, open since {mine.day === today() ? timeOf(mine.openedAt) : ukDate(mine.day)}</h2>{mine.day !== today() && <span className="text-xs text-amber-300">Cash up at the end of each day, so each day’s takings are kept apart.</span>}</div>
        <Figures s={mine} d={d} />
        {!act && <div className="flex flex-wrap gap-2"><button className={main} onClick={() => setAct('close')}>Cash up</button><button className={quiet} onClick={() => setAct('in')}>Put cash in</button><button className={quiet} onClick={() => setAct('out')}>Take cash out to bank</button><button className={quiet} onClick={() => setAct('cost')}>Bought something with it</button></div>}
        {act === 'close' ? <CashUp s={mine} d={d} by={by} onClose={() => setAct('')} /> : act && <CashMove key={act} kind={act} s={mine} vat={!!d.company.vatNumber?.trim()} by={by} onClose={() => setAct('')} />}
      </div> : <p className="text-sm text-slate-300">No till is open on this device. <button className="underline" onClick={onSell}>Open one</button></p>}
      {others.map((s) => <div key={s.id} className={`${card} space-y-3`}><h2 className="font-bold">{s.till}, open on another device since {ukDate(s.day)}{s.openedBy ? `, by ${s.openedBy}` : ''}</h2><Figures s={s} d={d} />
        {isDirector && (far === s.id ? <><p className="text-xs text-amber-300">Only do this if that device is lost or broken. Anything it has sold since it last synced will arrive after the cash was counted.</p><CashUp s={s} d={d} by={by} elsewhere onClose={() => setFar(null)} /></> : <button className="text-xs text-slate-400 underline" onClick={() => setFar(s.id)}>Cash it up from here</button>)}</div>)}
      <Banking d={d} by={by} />
      {past.length > 0 && <div className="space-y-2"><h2 className="font-bold">Past days</h2><ul className="divide-y divide-slate-800">{past.slice(0, n).map((s) => { const c = s.closed!, f = dayFigures(s, d.tickets, d.cash), gap = p(c.counted) - p(c.expected), machine = c.machine === undefined ? 0 : p(c.machine) - p(c.card), late = lateTickets(s, d.tickets); return (
        <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm"><span><b>{ukDate(s.day)}</b>, {s.till}<span className="block text-xs text-slate-400">Took {gbp(f.taken)}: {gbp(f.card)} by card, {gbp(f.cash)} in cash. {gap ? <span className={gap < 0 ? 'text-rose-300' : 'text-amber-300'}>{gbp(Math.abs(gap) / 100)} {gap < 0 ? 'short' : 'over'}.</span> : 'The cash was right.'}{machine ? <span className="text-amber-300"> The card machine said {gbp(c.machine!)}.</span> : ''}{c.note ? ` ${c.note}` : ''}</span>{late > 0 && <span className="block text-xs text-rose-300">{late} {late === 1 ? 'sale or refund' : 'sales or refunds'} arrived after it was cashed up, so the difference isn’t right.</span>}</span><button className={quiet} aria-label={`Print ${ukDate(s.day)}`} onClick={() => printHtml(dayHtml(s, f, d.company))}><Printer className="h-4 w-4" /></button></li>); })}</ul>{past.length > n && <button className={quiet} onClick={() => setN(n + 30)}>Show more</button>}</div>}
    </div>
  );
}

function CashMove({ kind, s, vat, by, onClose }: { kind: 'in' | 'out' | 'cost'; s: TillSession; vat: boolean; by: string; onClose: () => void }) {
  const [id] = useState(newRecordId), [amount, setAmount] = useState(''), [what, setWhat] = useState(''), [from, setFrom] = useState<'bank' | 'own'>('bank'), [account, setAccount] = useState(''), [code, setCode] = useState<VatCode | ''>(vat ? '' : 'outside_scope'), [error, setError] = useState('');
  const save = async (e: React.FormEvent) => { e.preventDefault(); setError(''); if (kind === 'cost' && !code) return setError('Choose the VAT rate on the receipt.'); try { await moveCash({ id, sessionId: s.id, kind, amount: num(amount) ?? 0, what, from, account: account || undefined, code: code || undefined, by }); onClose(); } catch (x) { setError(why(x)); } };
  return (
    <form onSubmit={save} aria-label={kind === 'in' ? 'Put cash in' : kind === 'out' ? 'Take cash out' : 'Bought something'} className="space-y-2 rounded-xl bg-slate-950 p-3">
      <label className={label}>How much (£)<input autoFocus className={input} type="number" min={0} step="0.01" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
      {kind === 'in' && <label className={label}>From<select className={input} value={from} onChange={(e) => setFrom(e.target.value as any)}><option value="bank">The business’s bank account</option><option value="own">My own money</option></select></label>}
      {kind === 'cost' && <><label className={label}>What was bought<input className={input} value={what} onChange={(e) => setWhat(e.target.value)} /></label><label className={label}>Kind of cost<select className={input} value={account} onChange={(e) => setAccount(e.target.value)}><option value="">Choose…</option>{COST_KINDS.map((k) => <option key={k.account} value={k.account}>{k.label}</option>)}</select></label>
        {vat && <label className={label}>VAT on the receipt<select className={input} value={code} onChange={(e) => setCode(e.target.value as VatCode)}><option value="">Choose…</option>{PURCHASE_VAT_CODES.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}</select><span className="block text-slate-500">Keep the receipt. With no VAT receipt, choose Outside the scope of VAT.</span></label>}</>}
      <Err>{error}</Err><div className="flex gap-2"><button className={main}>Save</button><button type="button" className={quiet} onClick={onClose}>Cancel</button></div>
    </form>
  );
}

function CashUp({ s, d, by, elsewhere, onClose }: { s: TillSession; d: Data; by: string; elsewhere?: boolean; onClose: () => void }) {
  const [coins, setCoins] = useState<Record<string, string>>({}), [typed, setTyped] = useState(''), [checked, setChecked] = useState(false), [left, setLeft] = useState(''), [machine, setMachine] = useState(''), [note, setNote] = useState(''), [error, setError] = useState(''), [after, setAfter] = useState(0), [busy, setBusy] = useState(false);
  const any = Object.values(coins).some((x) => x), counted = any ? countUp(Object.fromEntries(Object.entries(coins).map(([k, v]) => [k, num(v)]))) : num(typed), f = dayFigures(s, d.tickets, d.cash), gap = (p(counted ?? 0) - p(f.expected)) / 100, m = num(machine), l = num(left);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setError('');
    // What should be there isn't shown until it's been counted, so the count is honest.
    if (!checked) { if (counted === undefined) return setError('Count the cash first.'); setAfter(f.tickets); setLeft(Math.min(counted, s.float).toFixed(2)); return setChecked(true); }
    setBusy(true); try { await closeTill({ id: s.id, counted: counted!, left: l ?? 0, machine: m, note, by, after, elsewhere }); onClose(); } catch (x) { setError(why(x)); setBusy(false); }
  };
  return (
    <form onSubmit={save} aria-label="Cash up" className="space-y-3 rounded-xl bg-slate-950 p-3">
      {!checked ? <><p className="text-sm">Count what’s in the till. How many of each?</p>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">{NOTES_AND_COINS.map((c) => <label key={c} className={label}>{c >= 1 ? `£${c}` : `${Math.round(c * 100)}p`}<input className={input} type="number" min={0} inputMode="numeric" value={coins[c] ?? ''} onChange={(e) => setCoins({ ...coins, [c]: e.target.value })} /></label>)}</div>
        {any ? <p className="text-sm">That’s <b>{gbp(counted!)}</b></p> : <label className={`${label} max-w-48`}>Or type the total (£)<input className={input} type="number" min={0} step="0.01" value={typed} onChange={(e) => setTyped(e.target.value)} /></label>}
        <Err>{error}</Err><div className="flex gap-2"><button className={main}>Next</button><button type="button" className={quiet} onClick={onClose}>Not now</button></div></>
      : <><p className="text-sm">You counted <b>{gbp(counted!)}</b>. There should be <b>{gbp(f.expected)}</b>. {gap === 0 ? <span className="text-emerald-300">That’s right.</span> : <span className={gap < 0 ? 'text-rose-300' : 'text-amber-300'}>It’s {gbp(Math.abs(gap))} {gap < 0 ? 'short' : 'over'}.</span>} <button type="button" className="text-xs underline" onClick={() => { setChecked(false); setError(''); }}>Count again</button></p>
        <div className="grid gap-2 sm:grid-cols-2"><label className={label}>Leave in for next time (£)<input className={input} type="number" min={0} step="0.01" value={left} onChange={(e) => setLeft(e.target.value)} /><span className="block text-slate-400">{gbp(Math.max(0, counted! - (l ?? 0)))} goes to the bank.</span></label>
          <label className={label}>What the card machine says it took (£, optional)<input className={input} type="number" step="0.01" value={machine} onChange={(e) => setMachine(e.target.value)} />{m !== undefined && p(m) !== p(f.card) && <span className="block text-amber-300">Biscuit has {gbp(f.card)}, {gbp(Math.abs(m - f.card))} {m < f.card ? 'more' : 'less'}. A sale may be down as the wrong way of paying: put it right under Receipts before you cash up.</span>}{m !== undefined && p(m) === p(f.card) && <span className="block text-emerald-300">That matches.</span>}</label></div>
        <label className={label}>Anything to note? (optional)<input className={input} value={note} onChange={(e) => setNote(e.target.value)} /></label>
        <Err>{error}</Err><div className="flex gap-2"><button className={go} disabled={busy}>Cash up</button><button type="button" className={quiet} onClick={onClose}>Not now</button></div></>}
    </form>
  );
}

function Banking({ d, by }: { d: Data; by: string }) {
  const cash = cashWaiting(d.sessions, d.cash), [days, setDays] = useState<ReturnType<typeof cardDays>>([]), [form, setForm] = useState<{ id: string; amount: string; day: string } | null>(null), [error, setError] = useState('');
  useEffect(() => { const s = liveQuery(tillWaiting).subscribe({ next: (w) => setDays(w.days), error: () => {} }); return () => s.unsubscribe(); }, []);
  const cards = days.reduce((t, x) => t + p(x.amount), 0) / 100;
  if (cash <= 0 && !days.length) return null;
  const save = async (e: React.FormEvent) => { e.preventDefault(); setError(''); try { await bankCash({ id: form!.id, amount: num(form!.amount) ?? 0, day: form!.day, by }); setForm(null); } catch (x) { setError(why(x)); } };
  return (
    <div className={`${card} space-y-2 text-sm`}><h2 className="font-bold">On its way to the bank</h2>
      {cash > 0 && <div className="flex flex-wrap items-center justify-between gap-2"><span>{gbp(cash)} in cash to pay in</span>{!form && <button className={quiet} onClick={() => setForm({ id: newRecordId(), amount: cash.toFixed(2), day: today() })}>I’ve paid it in</button>}</div>}
      {form && <form onSubmit={save} aria-label="Paid in" className="flex flex-wrap items-end gap-2"><label className={label}>How much (£)<input className={input} type="number" min={0} step="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></label><label className={label}>When<input className={input} type="date" max={today()} required value={form.day} onChange={(e) => setForm({ ...form, day: e.target.value })} /></label><button className={main}>Save</button><button type="button" className={quiet} onClick={() => setForm(null)}>Cancel</button></form>}
      {days.length > 0 && <p className="text-slate-300">{gbp(cards)} from the card machine, for {days.length} {days.length === 1 ? 'day' : 'days'}. When it reaches your bank statement, Finance’s bank reconciliation works out the card company’s fee.</p>}
      <Err>{error}</Err></div>
  );
}
