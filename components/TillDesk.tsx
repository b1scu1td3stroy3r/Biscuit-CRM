'use client';

// The till: scan or pick, take cash or card, print or email a receipt, give
// refunds, and count up at the end of the day. Rules in packages/storage/src/till.ts.

import { useInMoney } from './InMoney';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { liveQuery } from 'dexie';
import { Mail, Minus, Plus, Printer, X } from 'lucide-react';
import { locale, TaxWord, taxWord } from '../packages/storage/src/country';
import { Contact, db, InventoryItem } from '../packages/storage/src/db';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { InvoiceSettings, loadInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { ukDate } from '../packages/storage/src/invoicing';
import { isEmail, mailStatus, mailtoLink, sendMail } from '../packages/storage/src/mailer';
import type { PriceRule } from '../packages/storage/src/pricing';
import { checkMay } from '../packages/storage/src/keptStore';
import { basketTotal, cardLeft, CASH_KINDS, CashKind, CHANGED, changeOf, expectedCash, FLOAT_FROM, FloatFrom, gbp, giveBack, leftToReturn, lineProblem, lineTotal, PaidBy, receiptEmail, receiptHtml, refundFor, report, settle, SIMPLE_LIMIT, stockNote, tillVat, TillLine, tillPrice, TillSale, TillShift, vatInside } from '../packages/storage/src/till';
import { COST_KINDS } from '../packages/storage/src/costKinds';
import { closeTill, fixPaid, leftIn, moveCash, notInBooks, openTill, refund, refundedTwice, sell, takeOver, thisDevice } from '../packages/storage/src/tillStore';
import { PURCHASE_VAT_CODES, rateFor, VAT_CODES, VatCode, chargesTax, splitNet, taxLabel } from '../packages/storage/src/vat';
import { batchKey, findScan, Held, holdings, movesOf, readScan, Scan } from '../packages/storage/src/warehouse';
import { printHtml } from '../lib/printWindow';
import { ScanBox } from './WarehouseDesk';
import { homeSign, homeUnit, ukTax } from '../packages/storage/src/homeCurrency';

const box = 'rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const input = `w-full ${box}`;
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
const go = `${btn} bg-emerald-500 text-slate-950 hover:bg-emerald-400`;
const label = 'block space-y-1 text-xs text-slate-300';
const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
const today = () => new Date().toLocaleDateString('sv-SE');
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const num = (s: string) => (s.trim() === '' ? NaN : Number(s));
const NAME = 'biscuit_till_name', FULL = 'biscuit_till_full', BASKET = 'biscuit_till_basket';
const stored = (k: string) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
const store = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } };

interface Data { items: InventoryItem[]; rules: PriceRule[]; contacts: Contact[]; shifts: TillShift[]; settings: InvoiceSettings; /** Batches and serial numbers in stock, by code. */ held: Map<string, Held[]> }
function useTill(): Data | null | 'error' {
  const [d, setD] = useState<Data | null | 'error'>(null);
  useEffect(() => {
    const s = liveQuery(async () => {
      const [items, rules, contacts, shifts, settings] = await Promise.all([db.inventory.toArray(), db.priceRules.toArray(), db.contacts.toArray(), db.tillShifts.toArray(), loadInvoiceSettings()]);
      const held = new Map<string, Held[]>();
      for (const i of items.filter((x) => x.tracks)) { const code = db.stockMovements.where('sku').equals(i.sku); held.set(i.sku, holdings(movesOf(i, await (i.syncId ? code.or('itemSyncId').equals(i.syncId) : code).toArray())).filter((h) => h.batch && h.qty > 0)); }
      return { held, items: items.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })), rules, contacts, shifts, settings };
    }).subscribe({ next: setD, error: () => setD('error') });
    return () => s.unsubscribe();
  }, []);
  return d;
}
/** Sales for a till's day. */
function useSales(shiftId?: string): TillSale[] {
  const [d, setD] = useState<TillSale[]>([]);
  useEffect(() => { if (!shiftId) return setD([]); const s = liveQuery(() => db.tillSales.where('shiftId').equals(shiftId).toArray()).subscribe({ next: (r) => setD(r.sort((a, b) => b.at.localeCompare(a.at))), error: () => {} }); return () => s.unsubscribe(); }, [shiftId]);
  return d;
}

type Tab = 'sell' | 'back' | 'cash' | 'days';
export default function TillDesk({ by, seesDays }: { by: string; seesDays: boolean }) {
  const d = useTill(), [tab, setTab] = useState<Tab>('sell'), [full, setFull] = useState(() => stored(FULL) !== 'off');
  const mine = d && d !== 'error' ? d.shifts.find((s) => !s.closed && s.device === thisDevice()) : undefined;
  const sales = useSales(mine?.id);
  if (d === 'error') return <p role="alert" className="text-sm text-rose-300">The till couldn’t be loaded. Reload the page to try again.</p>;
  if (!d) return <p className="text-sm text-slate-400">Loading the till…</p>;
  const tabs: [Tab, string][] = [['sell', 'Sell'], ['back', 'Receipts and refunds'], ['cash', 'Cash and closing'], ...(seesDays ? [['days', 'Past days'] as [Tab, string]] : [])];
  return (
    <section aria-label="Till" className={`space-y-4 ${mine && full ? 'fixed inset-0 z-40 overflow-y-auto bg-slate-950 p-4' : ''}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2"><h1 className="text-xl font-bold">{mine ? mine.till : 'Till'}</h1>{mine && <div className="flex flex-wrap items-center gap-3"><p className="text-xs text-slate-400">Opened {mine.day === today() ? `at ${clock(mine.openedAt)}` : `on ${ukDate(mine.day)}`} by {mine.openedBy || 'someone'}</p><button className={quiet} onClick={() => { store(FULL, full ? 'off' : 'on'); setFull(!full); }}>{full ? 'Back to Biscuit CRM’s menus' : 'Fill the screen'}</button></div>}</div>
      {mine && mine.day < today() && <p role="alert" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-200">This till hasn’t been closed since {ukDate(mine.day)}, so its sales aren’t in your books yet. Count up under Cash and closing.</p>}
      <div className="flex flex-wrap gap-4 border-b border-slate-800 text-sm">{tabs.map(([k, l]) => <button key={k} aria-pressed={tab === k} onClick={() => setTab(k)} className={`-mb-px border-b-2 px-1 py-2 ${tab === k ? 'border-amber-400 text-white' : 'border-transparent text-slate-400'}`}>{l}</button>)}</div>
      {tab === 'days' && seesDays ? <Days d={d} /> : !mine ? <OpenIt d={d} by={by} /> : tab === 'back' ? <Back d={d} shift={mine} by={by} /> : tab === 'cash' ? <Cash shift={mine} sales={sales} by={by} onClosed={() => setTab('sell')} d={d} /> : <Sell key={mine.id} d={d} shift={mine} by={by} />}
    </section>
  );
}
const clock = (at: string) => new Date(at).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });

// ---------------------------------------------------------------- opening

function OpenIt({ d, by }: { d: Data; by: string }) {
  const [till, setTill] = useState(() => stored(NAME) || 'Till 1'), [float, setFloat] = useState(''), [from, setFrom] = useState<FloatFrom | ''>(''), [left, setLeft] = useState(0), [error, setError] = useState('');
  useEffect(() => { let on = true; leftIn(till).then((n) => on && setLeft(n)).catch(() => {}); return () => { on = false; }; }, [till, d.shifts]);
  const n = num(float), others = d.shifts.filter((s) => !s.closed);
  return (
    <div className="max-w-md space-y-4">
      <form className={`${card} space-y-3`} onSubmit={async (e) => { e.preventDefault(); setError(''); try { await openTill({ till, float: n, from: from || undefined, by }); store(NAME, till.trim()); } catch (x) { setError(why(x)); } }}>
        <h2 className="font-bold">Open a till</h2>
        <label className={label}>Which till<input required maxLength={40} className={input} value={till} onChange={(e) => setTill(e.target.value)} /></label>
        <label className={label}>Cash in it now ({homeUnit()})<input required type="number" min="0" step="0.01" className={input} value={float} onChange={(e) => setFloat(e.target.value)} />{left > 0 && <span className="block text-slate-400">{gbp(left)} was left in it last time.</span>}</label>
        {n > left && <label className={label}>Where did the {left > 0 ? `extra ${gbp(n - left)}` : 'money'} come from?<select required className={input} value={from} onChange={(e) => setFrom(e.target.value as FloatFrom)}><option value="">Choose…</option>{(Object.keys(FLOAT_FROM) as FloatFrom[]).map((k) => <option key={k} value={k}>{FLOAT_FROM[k]}</option>)}</select></label>}
        {n < left && <p className="text-xs text-amber-200">That’s {gbp(left - n)} less than was left in it. It’ll be recorded as missing.</p>}
        {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
        <button className={go}>Open the till</button>
      </form>
      {others.length > 0 && <div className={`${card} space-y-2 text-sm`}><h2 className="font-bold">Open on other computers</h2>{others.map((s) => <div key={s.id} className="flex flex-wrap items-center justify-between gap-2"><span>{s.till}<span className="block text-xs text-slate-400">Since {ukDate(s.day)}, by {s.openedBy}</span></span><button className={quiet} onClick={async () => { if (!window.confirm(`Only do this if the computer ${s.till} was on can’t be used any more. Sales it hasn’t shared yet would be left out of your books. Carry on with ${s.till} here?`)) return; try { await takeOver(s.id); } catch (x) { setError(why(x)); } }}>Move it here…</button></div>)}</div>}
    </div>
  );
}

// ---------------------------------------------------------------- selling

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

interface Row extends TillLine { /** Someone typed the price. */ fixed?: boolean }
function Sell({ d, shift, by }: { d: Data; shift: TillShift; by: string }) {
  const registered = chargesTax(d.settings.company);
  const [rows, setRows] = useState<Row[]>(() => { try { const b = JSON.parse(stored(BASKET)); return b.shift === shift.id && Array.isArray(b.rows) ? b.rows : []; } catch { return []; } });
  const [saleId, setSaleId] = useState(newRecordId), [who, setWho] = useState(''), [asking, setAsking] = useState<InventoryItem | null>(null), [other, setOther] = useState(false), [paying, setPaying] = useState(false), [done, setDone] = useState<TillSale | null>(null), [error, setError] = useState(''), [find, setFind] = useState('');
  useEffect(() => store(BASKET, JSON.stringify({ shift: shift.id, rows })), [rows, shift.id]);
  const customer = d.contacts.find((c) => String(c.id) === who);
  // Prices follow the rules as the basket changes: three for two starts at three.
  const lines = useMemo(() => rows.map((r): Row & { hint?: string } => {
    const item = r.sku && !r.fixed ? d.items.find((i) => i.sku === r.sku) : undefined, p = item && tillPrice(item, rows.filter((x) => x.sku === r.sku && !x.fixed).reduce((t, x) => t + (Number(x.quantity) || 0), 0), d.rules, today(), registered, customer?.id);
    if (!p) return r;
    const { usual: _u, why: _w, ...rest } = r;
    return { ...rest, each: p.each, code: registered ? item!.vatCode! : 'outside_scope', ...(p.each < p.usual ? { usual: p.usual, why: p.why } : {}), ...(p.next ? { hint: `${p.next.more} more makes them ${gbp(p.next.each)} each` } : {}) };
  }), [rows, d.items, d.rules, registered, customer?.id]);
  const total = basketTotal(lines), vat = registered ? vatInside(lines).reduce((t, v) => t + v.vat, 0) : 0, problem = lines.map((l) => lineProblem(l, registered)).find(Boolean);
  const change = (id: string, to: Partial<Row>) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...to } : r)));
  const add = (i: InventoryItem, scanned?: Scan) => {
    setError(''); setDone(null);
    if (!tillPrice(i, 1, [], today(), registered)) return setAsking(i);
    const held = d.held.get(i.sku) ?? [], code = scanned?.serial ?? scanned?.batch, batches = [...new Set(held.map((h) => h.batch))];
    // One that's scanned, or the only batch there is. Otherwise it's asked for in the basket.
    const h = code ? held.find((x) => x.batch === batchKey(code)) : i.tracks === 'batch' && batches.length === 1 ? held[0] : undefined;
    if (i.tracks === 'serial' && h && rows.some((r) => r.sku === i.sku && r.batch === h.batch)) return setError(`${h.batch} is already in the basket.`);
    setRows((rs) => { const had = i.tracks === 'serial' ? undefined : rs.find((r) => r.sku === i.sku && !r.fixed && r.batch === h?.batch); return had ? rs.map((r) => (r === had ? { ...r, quantity: Math.round((r.quantity + 1) * 1000) / 1000 } : r)) : [...rs, { id: newRecordId(), sku: i.sku, name: i.name, quantity: 1, each: 0, code: 'outside_scope', ...(h ? { batch: h.batch, expires: h.expires } : {}) }]; });
  };
  const scan = (s: Scan) => { if (paying) return setError('Finish this payment first, or press Back to add more.'); const hit = findScan(s, d.items, []); if (hit.item) return add(hit.item, s); setDone(null); setError(`Nothing in stock has ${s.text}. Look for it by name, or add it as something else.`); };
  useScanner(scan);
  const q = find.trim().toLowerCase(), shown = d.items.filter((i) => (q ? `${i.name} ${i.sku} ${i.category}`.toLowerCase().includes(q) : i.tillPrice != null)).slice(0, 60);
  // On a phone the basket is under everything that's for sale.
  const basket = useRef<HTMLDivElement>(null), [near, setNear] = useState(false);
  useEffect(() => { const o = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { threshold: 0.3 }); if (basket.current) o.observe(basket.current); return () => o.disconnect(); }, []);
  const finish = async (cardPaid: number, given: number) => {
    const s = await sell({ id: saleId, shiftId: shift.id, lines: lines.map(({ hint: _h, fixed: _f, ...l }) => l), card: cardPaid, given, by, ...(customer ? { contactId: customer.id, customerName: customer.company || customer.name } : {}) });
    setRows([]); setSaleId(newRecordId()); setWho(''); setPaying(false); setDone(s);
  };
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[1fr_24rem]">
      <div className="min-w-0 space-y-3">
        <ScanBox auto onScan={scan} hint="Scan a barcode, or type its number" />
        {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
        {asking && <SetPrice item={asking} registered={registered} onClose={() => setAsking(null)} onDone={(i) => { setAsking(null); add(i); }} />}
        <div className="flex gap-2"><input aria-label="Look for something by name" placeholder="Or look for it by name" className={input} value={find} onChange={(e) => setFind(e.target.value)} /><button className={`${quiet} shrink-0`} onClick={() => setOther(true)}>Something else</button></div>
        {other && <Other registered={registered} onClose={() => setOther(false)} onAdd={(l) => { setOther(false); setDone(null); setRows((r) => [...r, l]); }} />}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">{shown.map((i) => { const p = tillPrice(i, 1, d.rules, today(), registered, customer?.id); return <button key={i.id} onClick={() => add(i)} className="min-h-16 rounded-xl border border-slate-800 bg-slate-900/60 p-2.5 text-left hover:border-amber-400"><span className="line-clamp-2 text-sm font-semibold">{i.name}</span><span className="text-xs text-slate-400">{p ? gbp(p.each) : 'No price yet'}</span></button>; })}</div>
        {!shown.length && <p className="text-sm text-slate-400">{q ? 'Nothing by that name.' : 'Things with a shop price show here. Set one on a stock item, or look for it by name.'}</p>}
      </div>
      {rows.length > 0 && !paying && !near && <button className={`${go} fixed inset-x-4 bottom-20 z-20 py-3 text-sm shadow-lg md:bottom-4 lg:hidden`} onClick={() => basket.current?.scrollIntoView({ behavior: 'smooth' })}>Basket: {gbp(total)}</button>}
      <div ref={basket} role="region" aria-label="Basket" className={`${card} scroll-mt-4 space-y-3 lg:sticky lg:top-4`}>
        {done ? <Done sale={done} d={d} onNext={() => setDone(null)} /> : <>
          <h2 className="font-bold">Basket</h2>
          {!lines.length && <p className="text-sm text-slate-400">Nothing in it yet.</p>}
          <ul className="divide-y divide-slate-800">{lines.map((l) => { const item = d.items.find((i) => i.sku === l.sku), note = item && stockNote(item, l.quantity); return <Line key={l.id} l={l} note={note} tracks={item?.tracks} held={item ? d.held.get(item.sku) ?? [] : []} onChange={(to) => change(l.id, to)} onRemove={() => setRows((r) => r.filter((x) => x.id !== l.id))} />; })}</ul>
          {lines.length > 0 && <>
            <label className={label}>Customer (optional)<select className={input} value={who} onChange={(e) => setWho(e.target.value)}><option value="">No one in particular</option>{[...d.contacts].sort((a, b) => (a.company || a.name).localeCompare(b.company || b.name)).map((c) => <option key={c.id} value={c.id}>{c.company || c.name}</option>)}</select></label>
            <p className="flex items-baseline justify-between"><span className="text-sm text-slate-300">To pay{registered && <span className="block text-xs text-slate-400">includes {gbp(vat)} {taxWord()}</span>}</span><b className="text-2xl">{gbp(total)}</b></p>
            {problem && <p role="alert" className="text-sm text-rose-300">{problem}</p>}
            {paying ? <Pay total={total} onBack={() => setPaying(false)} onPaid={finish} /> : <div className="flex gap-2"><button disabled={!!problem} className={`${go} flex-1 py-3 text-sm`} onClick={() => setPaying(true)}>Take payment</button><button className={quiet} onClick={() => { if (window.confirm('Empty the basket?')) setRows([]); }}>Clear</button></div>}
          </>}
        </>}
      </div>
    </div>
  );
}

function Line({ l, note, tracks, held, onChange, onRemove }: { l: Row & { hint?: string }; note?: string | null; tracks?: InventoryItem['tracks']; held: Held[]; onChange: (to: Partial<Row>) => void; onRemove: () => void }) {
  const [editing, setEditing] = useState(false), [price, setPrice] = useState('');
  const batches = [...new Map(held.map((h) => [h.batch!, h])).values()].sort((a, z) => (a.expires ?? '9').localeCompare(z.expires ?? '9'));
  const step = (n: number) => { const q = Math.round((l.quantity + n) * 1000) / 1000; if (q > 0) onChange({ quantity: q }); else onRemove(); };
  return (
    <li className="space-y-1 py-2 text-sm">
      <div className="flex items-start justify-between gap-2"><span className="min-w-0 break-words font-semibold">{l.name}</span><b>{gbp(lineTotal(l))}</b></div>
      <div className="flex flex-wrap items-center gap-1.5">
        {!(tracks === 'serial' && l.batch) && <><button aria-label={`One fewer ${l.name}`} className={`${quiet} px-2`} onClick={() => step(-1)}><Minus className="h-3.5 w-3.5" /></button>
        <input aria-label={`How many ${l.name}`} type="number" min="0.001" step="any" className={`${box} w-20 text-center`} value={Number.isFinite(l.quantity) ? l.quantity : ''} onChange={(e) => onChange({ quantity: num(e.target.value) })} />
        <button aria-label={`One more ${l.name}`} className={`${quiet} px-2`} onClick={() => step(1)}><Plus className="h-3.5 w-3.5" /></button></>}
        <button className="ml-1 text-xs text-slate-300 underline" onClick={() => { setPrice(l.each.toFixed(2)); setEditing(true); }}>{gbp(l.each)} each</button>
        <button aria-label={`Take ${l.name} out`} className="ml-auto rounded-lg p-1.5 text-slate-400 hover:bg-slate-800" onClick={onRemove}><X className="h-4 w-4" /></button>
      </div>
      {tracks && <select aria-label={`${tracks === 'serial' ? 'Serial number' : 'Batch'} of ${l.name}`} className={input} value={l.batch ?? ''} onChange={(e) => { const h = batches.find((x) => x.batch === e.target.value); onChange({ batch: h?.batch, expires: h?.expires, ...(h && tracks === 'serial' ? { quantity: 1 } : {}) }); }}><option value="">{tracks === 'serial' ? 'Which serial number? Not sure' : 'Which batch? Not sure'}</option>{batches.map((h) => <option key={h.batch} value={h.batch}>{h.batch}{h.expires ? `, ${h.expires < today() ? 'out of date since' : 'to'} ${ukDate(h.expires)}` : ''}</option>)}</select>}
      {l.expires && l.expires < today() && <p role="alert" className="text-xs text-rose-300">This passed its date on {ukDate(l.expires)}.</p>}
      {editing && <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); const n = num(price); if (!(n >= 0)) return; const usual = l.usual ?? l.each; onChange({ each: Math.round(n * 100) / 100, fixed: true, code: l.code, ...(l.sku ? { usual, why: CHANGED } : {}) }); setEditing(false); }}><input autoFocus aria-label={`New price for ${l.name}`} type="number" min="0" step="0.01" className={input} value={price} onChange={(e) => setPrice(e.target.value)} /><button className={quiet}>Change price</button></form>}
      {l.why && <p className="text-xs text-emerald-300">{l.why}, usually {gbp(l.usual!)}{l.fixed && <button className="ml-2 text-slate-300 underline" onClick={() => onChange({ fixed: undefined })}>Put it back</button>}</p>}
      {l.hint && <p className="text-xs text-slate-400">{l.hint}</p>}
      {note && <p className="text-xs text-amber-200">{note}</p>}
    </li>
  );
}

function VatPick({ value, onChange }: { value: VatCode | ''; onChange: (v: VatCode) => void }) {
  return <label className={label}>{TaxWord()}<select required className={input} value={value} onChange={(e) => onChange(e.target.value as VatCode)}><option value="">Choose…</option>{tillVat().map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}</select></label>;
}
function SetPrice({ item, registered, onClose, onDone }: { item: InventoryItem; registered: boolean; onClose: () => void; onDone: (i: InventoryItem) => void }) {
  const [error, setError] = useState(''), [price, setPrice] = useState(item.tillPrice != null ? String(item.tillPrice) : ''), [code, setCode] = useState<VatCode | ''>(item.vatCode ?? '');
  const from = item.unitPrice != null && (!registered || code) ? (registered ? splitNet(item.unitPrice, code as VatCode).gross : item.unitPrice) : null;
  return (
    <form aria-label="Set a shop price" className={`${card} space-y-3`} onSubmit={async (e) => { e.preventDefault(); const n = price.trim() === '' && from != null ? undefined : Math.round(num(price) * 100) / 100; if (n !== undefined && !(n >= 0)) return; if (n !== undefined) try { await checkMay('till'); } catch (x) { return setError(x instanceof Error ? x.message : String(x)); } const to = { ...(n !== undefined ? { tillPrice: n } : {}), ...(registered && code ? { vatCode: code } : {}), updatedAt: new Date().toISOString() }; await db.inventory.update(item.id!, to); onDone({ ...item, ...to }); }}>
      <p className="text-sm font-bold">{item.name} needs {registered && !item.vatCode ? `a ${taxWord()} rate` : 'a price'} before it can be sold here. You’ll only do this once.</p>
      <div className="grid gap-3 sm:grid-cols-2">{registered && <VatPick value={code} onChange={setCode} />}<label className={label}>Shop price ({homeUnit()}){registered ? `, ${taxWord()} included` : ''}<input required={from == null} type="number" min="0" step="0.01" placeholder={from != null ? from.toFixed(2) : ''} className={input} value={price} onChange={(e) => setPrice(e.target.value)} />{from != null && <span className="block text-slate-400">Leave it empty to use {gbp(from)}, from its selling price.</span>}</label></div>
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <div className="flex gap-2"><button className={go}>Save and add it</button><button type="button" className={quiet} onClick={onClose}>Cancel</button></div>
    </form>
  );
}
function Other({ registered, onClose, onAdd }: { registered: boolean; onClose: () => void; onAdd: (l: Row) => void }) {
  const [f, setF] = useState({ name: '', price: '', code: '' as VatCode | '' });
  return (
    <form aria-label="Something else" className={`${card} space-y-3`} onSubmit={(e) => { e.preventDefault(); const each = Math.round(num(f.price) * 100) / 100; if (!f.name.trim() || !(each >= 0)) return; onAdd({ id: newRecordId(), name: f.name.trim().slice(0, 200), quantity: 1, each, code: registered ? (f.code as VatCode) : 'outside_scope', fixed: true }); }}>
      <div className="grid gap-3 sm:grid-cols-3"><label className={label}>What is it<input autoFocus required className={input} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label><label className={label}>Price ({homeUnit()}){registered ? `, ${taxWord()} included` : ''}<input required type="number" min="0" step="0.01" className={input} value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></label>{registered && <VatPick value={f.code} onChange={(code) => setF({ ...f, code })} />}</div>
      <div className="flex gap-2"><button className={go}>Add it</button><button type="button" className={quiet} onClick={onClose}>Cancel</button></div>
    </form>
  );
}

function Pay({ total, onBack, onPaid }: { total: number; onBack: () => void; onPaid: (card: number, given: number) => Promise<void> }) {
  const [how, setHow] = useState<PaidBy | 'both'>(), [given, setGiven] = useState(''), [onCard, setOnCard] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const cardPaid = how === 'card' ? total : how === 'both' ? num(onCard) || 0 : 0, due = Math.round((total - cardPaid) * 100) / 100, cash = how === 'card' ? 0 : given.trim() === '' ? due : num(given), s = settle(total, cardPaid, cash);
  const notes = [...new Set([5, 10, 20, 50].map((n) => Math.ceil(due / n) * n))].filter((n) => n > due).slice(0, 3);
  const pay = async () => { setBusy(true); setError(''); try { await onPaid(cardPaid, cash); } catch (e) { setError(why(e)); setBusy(false); } };
  return (
    <div role="group" aria-label="Payment" className="space-y-3 border-t border-slate-800 pt-3">
      <div className="grid grid-cols-3 gap-2">{([['cash', 'Cash'], ['card', 'Card'], ['both', 'Some of each']] as const).map(([k, l]) => <button key={k} aria-pressed={how === k} className={`${how === k ? `${btn} bg-amber-500 text-slate-950` : quiet} py-3`} onClick={() => { setHow(k); setGiven(''); setOnCard(''); }}>{l}</button>)}</div>
      {how === 'both' && <label className={label}>On card ({homeUnit()})<input autoFocus type="number" min="0" step="0.01" className={input} value={onCard} onChange={(e) => setOnCard(e.target.value)} /></label>}
      {(how === 'card' || (how === 'both' && cardPaid > 0)) && <p className="text-sm text-slate-200">Take <b>{gbp(cardPaid)}</b> on your card machine. Press Paid once it says it’s approved.</p>}
      {(how === 'cash' || how === 'both') && <><label className={label}>Cash they gave you ({homeUnit()})<input type="number" min="0" step="0.01" placeholder={due.toFixed(2)} className={input} value={given} onChange={(e) => setGiven(e.target.value)} /></label><div className="flex flex-wrap gap-2"><button className={quiet} onClick={() => setGiven('')}>Exact</button>{notes.map((n) => <button key={n} className={quiet} onClick={() => setGiven(String(n))}>{homeSign()}{n}</button>)}</div></>}
      {how && ('problem' in s ? <p role="status" className="text-sm text-amber-200">{s.problem}</p> : s.change > 0 && <p role="status" className="text-lg font-bold text-emerald-300">Change: {gbp(s.change)}</p>)}
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <div className="flex gap-2"><button disabled={!how || 'problem' in s || busy} className={`${go} flex-1 py-3 text-sm`} onClick={pay}>Paid</button><button disabled={busy} className={quiet} onClick={onBack}>Back</button></div>
    </div>
  );
}

function Done({ sale, d, onNext }: { sale: TillSale; d: Data; onNext: () => void }) {
  const next = useRef<HTMLButtonElement>(null), change = changeOf(sale);
  useEffect(() => next.current?.focus(), []);
  return <div className="space-y-3"><p role="status" className="text-lg font-bold text-emerald-300">Paid: {gbp(sale.total)}</p>{change > 0 && <p className="text-2xl font-bold">Give {gbp(change)} change</p>}<Receipt sale={sale} d={d} /><button ref={next} className={`${go} w-full py-3 text-sm`} onClick={onNext}>Next customer</button></div>;
}

function Receipt({ sale, d, original }: { sale: TillSale; d: Data; original?: TillSale }) {
  const c = d.settings.company, known = d.contacts.find((x) => x.id === sale.contactId);
  const [to, setTo] = useState(known?.email ?? ''), [open, setOpen] = useState<'email' | 'vat' | null>(null), [who, setWho] = useState(known ? [known.company || known.name, known.billingAddress].filter(Boolean).join('\n') : ''), [said, setSaid] = useState(''), [error, setError] = useState('');
  const email = async () => { setError(''); try { const m = { to: [to.trim()], ...receiptEmail(sale, { name: c.name || 'us', address: c.address, vatNumber: c.vatNumber }, original) }; if (!isEmail(to.trim())) throw new Error('Check the email address.'); if ((await mailStatus()).canSend) { await sendMail(m); setSaid(`Sent to ${to.trim()}.`); } else { window.location.href = mailtoLink(m); setSaid('It’s opened in your mail app. Send it from there.'); } setOpen(null); } catch (e) { setError(why(e)); } };
  return (
    <div className="space-y-2">
      <p className="text-xs text-slate-400">{sale.refundOf ? 'Refund' : 'Receipt'} {sale.number}</p>
      <div className="flex flex-wrap gap-2"><button className={quiet} onClick={() => printHtml(receiptHtml(sale, c, original))}><Printer className="h-3.5 w-3.5" /> Print</button><button aria-expanded={open === 'email'} className={quiet} onClick={() => setOpen(open === 'email' ? null : 'email')}><Mail className="h-3.5 w-3.5" /> Email</button>{!!c.vatNumber?.trim() && !sale.refundOf && <button aria-expanded={open === 'vat'} className={quiet} onClick={() => setOpen(open === 'vat' ? null : 'vat')}>Full VAT invoice</button>}</div>
      {ukTax() && sale.total > SIMPLE_LIMIT && !!c.vatNumber?.trim() && <p className="text-xs text-amber-200">It’s over {homeSign()}250, so if they’re claiming the VAT back they need a full VAT invoice.</p>}
      {open === 'email' && <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); email(); }}><input autoFocus required type="email" aria-label="Their email address" placeholder="Their email address" className={input} value={to} onChange={(e) => setTo(e.target.value)} /><button className={go}>Send</button></form>}
      {open === 'vat' && <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); printHtml(receiptHtml(sale, c, original, who.trim())); }}><label className={label}>Their name and address<textarea required rows={3} className={input} value={who} onChange={(e) => setWho(e.target.value)} /></label><button className={go}>Print it</button></form>}
      {said && <p role="status" className="text-xs text-emerald-300">{said}</p>}{error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
    </div>
  );
}

// ---------------------------------------------------------------- refunds

/** Two computers that couldn't reach each other both gave the money back. */
function Twice({ sales }: { sales: TillSale[] }) {
  const [list, setList] = useState<Awaited<ReturnType<typeof refundedTwice>>>([]), of = sales.map((s) => s.id).join();
  useEffect(() => { const x = liveQuery(() => refundedTwice(sales)).subscribe({ next: setList, error: () => {} }); return () => x.unsubscribe(); }, [of]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!list.length) return null;
  return <div role="alert" className="space-y-1 rounded-lg border border-rose-500/40 p-3 text-xs text-rose-200">{list.map(({ sale, extra }) => <p key={sale.id}><b>{sale.number} was refunded twice.</b> {gbp(extra)} more was given back than they paid. It happens when two computers refund the same receipt while one is offline. If the money only went back once, tell whoever does your books, and count the stock.</p>)}</div>;
}
function Back({ d, shift, by }: { d: Data; shift: TillShift; by: string }) {
  const [find, setFind] = useState(''), [list, setList] = useState<TillSale[]>([]), [on, setOn] = useState<string | null>(null);
  const q = find.trim().toUpperCase().replace(/\s+/g, '');
  useEffect(() => {
    const s = liveQuery(() => (q ? db.tillSales.filter((x) => x.number.includes(q) || x.lines.some((l) => l.name.toUpperCase().replace(/\s+/g, '').includes(q)) || !!x.customerName?.toUpperCase().replace(/\s+/g, '').includes(q)).toArray() : db.tillSales.orderBy('day').reverse().limit(200).toArray())).subscribe({ next: (r) => setList(r.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 30)), error: () => {} });
    return () => s.unsubscribe();
  }, [q]);
  return (
    <div className="max-w-3xl space-y-3">
      <input aria-label="Find a receipt" placeholder="Receipt number, what they bought, or a customer" className={input} value={find} onChange={(e) => setFind(e.target.value)} />
      <Twice sales={list} />
      {!list.length && <p className="text-sm text-slate-400">No receipts{q ? ' like that' : ' yet'}.</p>}
      <ul className="space-y-2">{list.map((s) => <li key={s.id} className={card}><button aria-expanded={on === s.id} className="flex w-full items-start justify-between gap-3 text-left text-sm" onClick={() => setOn(on === s.id ? null : s.id)}><span className="min-w-0"><b>{s.number}</b>{s.refundOf && <span className="text-amber-300"> refund</span>}<span className="block text-xs text-slate-400">{ukDate(s.day)} {clock(s.at)}, {s.by}. {s.lines.map((l) => `${l.quantity} × ${l.name}`).join(', ')}</span></span><b>{gbp(s.total)}</b></button>{on === s.id && <One key={s.id} s={s} d={d} shift={shift} by={by} />}</li>)}</ul>
    </div>
  );
}
function One({ s, d, shift, by }: { s: TillSale; d: Data; shift: TillShift; by: string }) {
  const [rel, setRel] = useState<TillSale[]>([]), [qty, setQty] = useState<Record<string, string>>({}), [damaged, setDamaged] = useState<Record<string, boolean>>({}), [how, setHow] = useState<PaidBy>(s.paid.some((p) => p.how === 'card') ? 'card' : 'cash'), [reason, setReason] = useState(''), [id, setId] = useState(newRecordId), [busy, setBusy] = useState(false), [error, setError] = useState(''), [made, setMade] = useState<TillSale | null>(null);
  useEffect(() => { const x = liveQuery(async () => [...(await db.tillSales.where('refundOf').equals(s.id).toArray()), ...(s.refundOf ? [await db.tillSales.get(s.refundOf)].filter((v): v is TillSale => !!v) : [])]).subscribe({ next: setRel, error: () => {} }); return () => x.unsubscribe(); }, [s.id, s.refundOf]);
  const original = rel.find((x) => x.id === s.refundOf), left = leftToReturn(s, rel), back = s.lines.map((l) => ({ lineId: l.id, quantity: num(qty[l.id] ?? '') || 0, restock: !damaged[l.id] })), r = refundFor(s, rel, back), any = back.some((b) => b.quantity > 0), toCard = cardLeft(s, rel), paid = 'problem' in r ? [] : giveBack(r.total, toCard > 0 ? how : 'cash', toCard), part = (h: PaidBy) => -(paid.find((p) => p.how === h)?.amount ?? 0);
  return (
    <div className="mt-3 space-y-3 border-t border-slate-800 pt-3 text-sm">
      <Receipt sale={s} d={d} original={original} />
      <HowPaid s={s} shift={shift} by={by} />
      {s.refundOf ? <p className="text-xs text-slate-400">{s.reason}</p> : [...left.values()].every((n) => n <= 0) ? <p className="text-slate-400">All of this has been refunded.</p> : <form aria-label="Refund" className="space-y-3" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError(''); try { setMade(await refund({ id, shiftId: shift.id, saleId: s.id, back: back.filter((b) => b.quantity > 0), how: toCard > 0 ? how : 'cash', reason, by })); setId(newRecordId()); setQty({}); setReason(''); } catch (x) { setError(why(x)); } finally { setBusy(false); } }}>
        <p className="font-semibold">Refund</p>
        {s.lines.filter((l) => left.get(l.id)! > 0).map((l) => <div key={l.id} className="flex flex-wrap items-center gap-2"><span className="min-w-0 flex-1 basis-40">{l.name} <span className="text-slate-400">({left.get(l.id)} at {gbp(l.each)})</span></span><input aria-label={`How many ${l.name} are coming back`} type="number" min="0" max={left.get(l.id)} step="any" placeholder="0" className={`${box} w-20`} value={qty[l.id] ?? ''} onChange={(e) => setQty({ ...qty, [l.id]: e.target.value })} />{l.sku && <label className="flex items-center gap-1.5 text-xs text-slate-300"><input type="checkbox" checked={!!damaged[l.id]} onChange={(e) => setDamaged({ ...damaged, [l.id]: e.target.checked })} /> Can’t be sold again</label>}</div>)}
        {any && <><div className="grid gap-3 sm:grid-cols-2"><label className={label}>Why<input required maxLength={200} className={input} value={reason} onChange={(e) => setReason(e.target.value)} /></label><label className={label}>Give it back by<select className={input} value={toCard > 0 ? how : 'cash'} onChange={(e) => setHow(e.target.value as PaidBy)}><option value="cash">Cash</option>{toCard > 0 && <option value="card">Card</option>}</select>{toCard <= 0 && s.total > 0 && <span className="block text-slate-400">Nothing is left to go back to a card.</span>}</label></div>
          {'problem' in r ? <p className="text-rose-300">{r.problem}</p> : <p>{part('card') > 0 && <>Refund <b>{gbp(part('card'))}</b> on your card machine first, to the card they paid with. </>}{part('cash') > 0 && <>Give them <b>{gbp(part('cash'))}</b> in cash.</>}</p>}
          <button disabled={busy || 'problem' in r} className={go}>Record the refund</button></>}
        {error && <p role="alert" className="text-rose-300">{error}</p>}
      </form>}
      {made && <div role="status" className="space-y-2 text-emerald-300"><p>Refunded {gbp(-made.total)}.</p><Receipt sale={made} d={d} original={s} /></div>}
    </div>
  );
}

/** Rung up the wrong way: until the till's closed, it can be put right. */
function HowPaid({ s, shift, by }: { s: TillSale; shift: TillShift; by: string }) {
  const [part, setPart] = useState<string | null>(null), [error, setError] = useState(''), onCard = Math.abs(s.paid.find((p) => p.how === 'card')?.amount ?? 0), size = Math.abs(s.total);
  const fix = async (card: number) => { setError(''); try { await fixPaid(s.id, card, by); setPart(null); } catch (e) { setError(why(e)); } };
  return (
    <div className="space-y-2 text-xs text-slate-400">
      <p>{s.refundOf ? 'Given back' : 'Paid'} {onCard === 0 ? 'in cash' : onCard === size ? 'by card' : `${gbp(onCard)} by card and ${gbp(size - onCard)} in cash`}.{s.shiftId === shift.id && size > 0 && part === null && <> Not right? {onCard < size && <button className="underline" onClick={() => fix(size)}>It was all card</button>} {onCard > 0 && <button className="underline" onClick={() => fix(0)}>It was all cash</button>} <button className="underline" onClick={() => setPart('')}>Some of each</button></>}</p>
      {part !== null && <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void fix(num(part)); }}><label className={label}>How much was by card ({homeUnit()})<input autoFocus required type="number" min="0" max={size} step="0.01" className={input} value={part} onChange={(e) => setPart(e.target.value)} /></label><button className={go}>Save</button><button type="button" className={quiet} onClick={() => setPart(null)}>Cancel</button></form>}
      {error && <p role="alert" className="text-rose-300">{error}</p>}
    </div>
  );
}

// ---------------------------------------------------------------- cash and closing

function Cash({ shift, sales, by, onClosed, d }: { shift: TillShift; sales: TillSale[]; by: string; onClosed: () => void; d: Data }) {
  const inMoney = useInMoney();
  const [m, setM] = useState({ kind: 'to_bank' as CashKind, amount: '', note: '', account: '', code: '' as VatCode | '' }), [counted, setCounted] = useState(''), [banked, setBanked] = useState(''), [note, setNote] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const r = report(sales), should = expectedCash(shift, sales), n = num(counted), diff = Number.isFinite(n) ? Math.round((n - should) * 100) / 100 : null;
  const basket = (() => { try { const b = JSON.parse(stored(BASKET)); return b.shift === shift.id && b.rows.length > 0; } catch { return false; } })();
  return (
    <div className="grid max-w-4xl items-start gap-4 md:grid-cols-2">
      <form aria-label="Cash in or out" className={`${card} space-y-3`} onSubmit={async (e) => { e.preventDefault(); setError(''); try { await moveCash(shift.id, { ...m, account: m.account || undefined, code: m.code || undefined, amount: num(m.amount), by }); setM({ ...m, amount: '', note: '', account: '', code: '' }); } catch (x) { setError(why(x)); } }}>
        <h2 className="font-bold">Cash in or out</h2>
        <label className={label}>What for<select className={input} value={m.kind} onChange={(e) => setM({ ...m, kind: e.target.value as CashKind })}>{(Object.keys(CASH_KINDS) as CashKind[]).map((k) => <option key={k} value={k}>{CASH_KINDS[k]}</option>)}</select></label>
        <label className={label}>How much ({homeUnit()})<input required type="number" min="0.01" step="0.01" className={input} value={m.amount} onChange={(e) => setM({ ...m, amount: e.target.value })} /></label>
        <label className={label}>{m.kind === 'spent' ? 'What was it' : 'Note (optional)'}<input required={m.kind === 'spent'} maxLength={200} className={input} value={m.note} onChange={(e) => setM({ ...m, note: e.target.value })} /></label>
        {m.kind === 'spent' && <label className={label}>Kind of cost<select required className={input} value={m.account} onChange={(e) => setM({ ...m, account: e.target.value })}><option value="">Choose…</option>{COST_KINDS.map((k) => <option key={k.account} value={k.account}>{k.label}</option>)}</select></label>}
        {m.kind === 'spent' && chargesTax(d.settings.company) && <label className={label}>{TaxWord()} on the receipt<select required className={input} value={m.code} onChange={(e) => setM({ ...m, code: e.target.value as VatCode })}><option value="">Choose…</option>{PURCHASE_VAT_CODES.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}</select><span className="block text-slate-400">Keep the receipt. If it isn’t a VAT receipt, choose Outside the scope of VAT.</span></label>}
        <button className={quiet}>Record it</button>
        {shift.cash.length > 0 && <ul className="space-y-1 text-xs text-slate-300">{shift.cash.map((c) => <li key={c.id} className="flex justify-between gap-2"><span>{clock(c.at)} {CASH_KINDS[c.kind]}{c.note && `: ${c.note}`}</span><b>{c.kind === 'from_bank' ? '+' : '−'}{gbp(c.amount)}</b></li>)}</ul>}
      </form>
      <form aria-label="Close the till" className={`${card} space-y-3`} onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError(''); try { await closeTill(shift.id, { counted: n, banked: banked.trim() === '' ? 0 : num(banked), note, by }); onClosed(); } catch (x) { setError(why(x)); } finally { setBusy(false); } }}>
        <h2 className="font-bold">Count up and close</h2>
        <p className="text-sm text-slate-300">{r.sales} sale{r.sales === 1 ? '' : 's'}{r.refunds > 0 && `, ${r.refunds} refund${r.refunds === 1 ? '' : 's'}`}. Your card machine should say <b>{gbp(r.card)}</b>.</p>
        <Twice sales={sales} />
        <label className={label}>Cash in the drawer ({homeUnit()})<input required type="number" min="0" step="0.01" className={input} value={counted} onChange={(e) => setCounted(e.target.value)} /></label>
        {diff !== null && <p role="status" className={`text-sm font-semibold ${diff ? 'text-amber-200' : 'text-emerald-300'}`}>{diff ? `${gbp(Math.abs(diff))} ${diff < 0 ? 'short' : 'over'}. There should be ${gbp(should)}.` : 'It matches.'}</p>}
        {diff !== null && diff !== 0 && <label className={label}>What happened, if you know<input required className={input} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Don’t know" /></label>}
        <label className={label}>Taking out for the bank ({homeUnit()})<input type="number" min="0" step="0.01" max={Number.isFinite(n) ? n : undefined} placeholder="0.00" className={input} value={banked} onChange={(e) => setBanked(e.target.value)} />{Number.isFinite(n) && <span className="block text-slate-400">Leaves {gbp(n - (num(banked) || 0))} for next time.</span>}</label>
        {basket && <p className="text-xs text-amber-200">There’s still something in the basket. Closing empties it.</p>}
        <button disabled={busy} className={go}>Close the till</button>
        <p className="text-xs text-slate-400">{inMoney ? `The books are in Money, so ${inMoney.ask} can put the day’s sales in them.` : `This puts the day’s sales and ${taxWord()} in your books.`} It can’t be opened again.</p>
      </form>
      {error && <p role="alert" className="text-sm text-rose-300 md:col-span-2">{error}</p>}
    </div>
  );
}

function Days({ d }: { d: Data }) {
  const [on, setOn] = useState<string | null>(null), list = d.shifts.filter((s) => s.closed).sort((a, b) => b.closed!.at.localeCompare(a.closed!.at)).slice(0, 200);
  if (!list.length) return <p className="text-sm text-slate-400">Each till’s day shows here once it’s closed.</p>;
  return <ul className="max-w-3xl space-y-2">{list.map((s) => { const c = s.closed!, diff = Math.round((c.counted - c.expected) * 100) / 100; return <li key={s.id} className={card}><button aria-expanded={on === s.id} className="flex w-full items-start justify-between gap-3 text-left text-sm" onClick={() => setOn(on === s.id ? null : s.id)}><span><b>{s.till}</b>, {ukDate(c.day)}<span className="block text-xs text-slate-400">Closed at {clock(c.at)} by {c.by}</span></span><span className={diff ? 'text-amber-200' : 'text-emerald-300'}>{diff ? `${gbp(Math.abs(diff))} ${diff < 0 ? 'short' : 'over'}` : 'Matched'}</span></button>{on === s.id && <Day s={s} name={d.settings.company.name} />}</li>; })}</ul>;
}
function Day({ s, name }: { s: TillShift; name: string }) {
  const sales = useSales(s.id), r = report(sales), c = s.closed!, box = useRef<HTMLDivElement>(null);
  const row = (a: string, b: string) => <li key={a} className="flex justify-between gap-3"><span className="text-slate-300">{a}</span><b>{b}</b></li>;
  const cash = s.cash.map((m) => row(`${CASH_KINDS[m.kind]}${m.note ? `: ${m.note}` : ''}`, `${m.kind === 'from_bank' ? '' : '−'}${gbp(m.amount)}`));
  const print = () => printHtml(`<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><title>Till report</title><style>@page{margin:4mm}body{font:12px/1.5 Arial,sans-serif;width:72mm;max-width:100%;margin:0 auto}ul{list-style:none;margin:6px 0;padding:0;border-top:1px dashed #000}li{display:flex;justify-content:space-between;gap:6px}button{display:none}p{margin:4px 0}</style></head><body>${box.current?.innerHTML ?? ''}</body></html>`);
  return (
    <div className="mt-3 space-y-3 border-t border-slate-800 pt-3 text-sm"><div ref={box} className="space-y-3">
      <p className="text-xs text-slate-400">{name && `${name}. `}{s.till}, {ukDate(c.day)}. Receipts {sales.length ? `${sales[sales.length - 1].number} to ${sales[0].number}` : 'none'}.</p>
      <ul className="space-y-1">{row('Sales', String(r.sales))}{row(`Refunds (${r.refunds})`, gbp(r.refunded ? -r.refunded : 0))}{row('Takings', gbp(r.takings))}{row('By card', gbp(r.card))}{row('In cash', gbp(r.cash))}{r.off > 0 && row('Money off', gbp(r.off))}</ul>
      {r.vat.some((v) => v.code !== 'outside_scope') && <ul className="space-y-1">{r.vat.map((v) => row(`${taxLabel(v.code)}, on ${gbp(Math.round((v.gross - v.vat) * 100) / 100)}`, `${TaxWord()} ${gbp(v.vat)}`))}</ul>}
      <ul className="space-y-1">{row('Cash at the start', gbp(s.float))}{cash}{row('Should have been there', gbp(c.expected))}{row('Counted', gbp(c.counted))}{row('For the bank', gbp(c.banked))}{row('Left in the till', gbp(c.left))}</ul>
      {c.note && <p className="text-amber-200">{c.note}</p>}
      {r.changed.length > 0 && <ul className="space-y-1">{r.changed.map((l) => row(`Price changed: ${l.quantity} × ${l.name}`, `${gbp(l.usual ?? l.each)} to ${gbp(l.each)}`))}</ul>}
      {r.top.length > 0 && <ul className="space-y-1">{r.top.map((t) => row(`${t.quantity} × ${t.name}`, gbp(t.total)))}</ul>}
    </div><button className={quiet} onClick={print}><Printer className="h-3.5 w-3.5" /> Print</button></div>
  );
}

/** On the VAT return: takings that aren't in it yet. */
export function OpenTills({ to }: { to: string }) {
  const [open, setOpen] = useState<TillShift[]>([]);
  useEffect(() => { const s = liveQuery(() => notInBooks(to)).subscribe({ next: setOpen, error: () => {} }); return () => s.unsubscribe(); }, [to]);
  if (!open.length) return null;
  return <p className="text-[11px] text-amber-400">{open.map((s) => s.till).join(', ')} {open.length === 1 ? 'hasn’t' : 'haven’t'} been closed, so {open.length === 1 ? 'its' : 'their'} sales aren’t in these figures. Close {open.length === 1 ? 'it' : 'them'} before you send this.</p>;
}
