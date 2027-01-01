'use client';

// Making things: recipes, what's being made, what to order or make next, and
// when it could be ready.

import { locale, holidayWord } from '../packages/storage/src/country';
import { useCosts } from './useCosts';
import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { ArrowLeft, Plus, Printer, X } from 'lucide-react';
import { db, InventoryItem } from '../packages/storage/src/db';
import { addDays, ukDate } from '../packages/storage/src/invoicing';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { nextPONumber } from '../packages/storage/src/purchaseNumbers';
import { ourBankHolidays } from '../packages/storage/src/leaveSettings';
import { available, normaliseSku, OrderLine, StockMovement } from '../packages/storage/src/stock';
import { holdings, lessPicks, loose, movesOf, placeName, StockPart, StockPlace, suggest } from '../packages/storage/src/warehouse';
import {
  canDate, Cost, couldMake, expectedCost, isOpen, leftToMake, live, madeSoFar, Make, MakeStep, minutesFor, minutesOn, Part, realCost, Recipe, recipeFor, shortages, Station, stillNeeds, tidy, timetable, usualUse,
} from '../packages/storage/src/making';
import { cancelMake, draftOrders, holdParts, planMake, recordMade, retireRecipe, retireStation, saveRecipe, saveStation, stopMake, tickStep, undoMade } from '../packages/storage/src/makingStore';
import { printHtml } from '../lib/printWindow';
import { home, homeUnit } from '../packages/storage/src/homeCurrency';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
const main = `${btn} bg-amber-500 text-slate-950 hover:bg-amber-400`;
const go = `${btn} bg-emerald-500 text-slate-950`;
const label = 'block space-y-1 text-xs text-slate-300';
const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
const today = () => new Date().toLocaleDateString('sv-SE');
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home() });
const long = (m: number) => (m < 60 ? `${Math.round(m)} min` : `${Math.floor(m / 60)} hr${Math.floor(m / 60) === 1 ? '' : 's'}${Math.round(m % 60) ? ` ${Math.round(m % 60)} min` : ''}`);
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const amount = (qty: number, unit?: string) => `${qty}${unit ? ` ${unit}` : ''}`;
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const STATUS = { planned: 'Planned', started: 'Being made', done: 'Finished', cancelled: 'Cancelled' };
const TONE = { planned: 'text-slate-300', started: 'text-amber-300', done: 'text-emerald-300', cancelled: 'text-slate-500' };
const num = (s: string) => (s.trim() === '' ? undefined : Number(s));

interface Data { items: InventoryItem[]; moves: StockMovement[]; places: StockPlace[]; orders: any[]; pos: any[]; recipes: Recipe[]; makes: Make[]; stations: Station[]; closed: Set<string> }
function useMaking(): Data | null | 'error' {
  const [d, setD] = useState<Omit<Data, 'closed'> | null | 'error'>(null), [closed, setClosed] = useState<Set<string>>(new Set());
  useEffect(() => {
    const s = liveQuery(async () => {
      const [items, moves, places, orders, pos, recipes, makes, stations] = await Promise.all([db.inventory.toArray(), db.stockMovements.toArray(), db.stockPlaces.toArray(), db.table('dispatchOrders').toArray(), db.table('purchaseOrders').toArray(), db.recipes.toArray(), db.makes.toArray(), db.stations.toArray()]);
      return { items: items.sort((a, b) => a.name.localeCompare(b.name)), moves, places, orders, pos, recipes: recipes.sort((a, b) => a.name.localeCompare(b.name)), makes, stations: stations.sort((a, b) => a.name.localeCompare(b.name)) };
    }).subscribe({ next: setD, error: () => setD('error') });
    ourBankHolidays().then(setClosed).catch(() => {});
    return () => s.unsubscribe();
  }, []);
  return useMemo(() => (d && d !== 'error' ? { ...d, closed } : d), [d, closed]) as Data | null | 'error';
}

type Tab = 'makes' | 'recipes' | 'short' | 'when';
export default function MakingDesk({ by, seesCosts: may }: { by: string; seesCosts: boolean }) {
  const hidden = useCosts().hidden, seesCosts = may && !hidden;
  const d = useMaking();
  const [tab, setTab] = useState<Tab>('makes');
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState<Recipe | null>(null);
  const [planning, setPlanning] = useState<{ recipeId?: string; quantity?: number; forOrder?: string } | null>(null);
  if (d === 'error') return <p role="alert" className="text-sm text-rose-300">This couldn’t be loaded. Reload the page to try again.</p>;
  if (!d) return <p className="text-sm text-slate-400">Loading…</p>;
  const make = d.makes.find((m) => m.id === open);
  if (editing) return <RecipeForm start={editing} d={d} hidden={hidden} seesCosts={seesCosts} onClose={() => setEditing(null)} />;
  if (make) return <MakeView key={make.id} m={make} d={d} by={by} seesCosts={seesCosts} onBack={() => setOpen(null)} />;
  const short = shortages(d), inUse = d.recipes.filter((r) => !r.retired);
  const plan = (p: typeof planning) => { setPlanning(p ?? {}); setTab('makes'); };
  return (
    <section aria-label="Making" className="max-w-4xl space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><h1 className="text-xl font-bold">Making</h1><p className="text-xs text-slate-400">What goes into the things you make, what’s being made, and what’s short.</p></div>
        {inUse.length > 0 && !planning && <button className={main} onClick={() => plan({})}><Plus className="h-4 w-4" /> Make something</button>}
      </div>
      <div className="flex flex-wrap gap-x-4 border-b border-slate-800 text-sm">
        {([['makes', 'Being made'], ['recipes', 'Recipes'], ['short', `What’s short${short.length ? ` (${short.length})` : ''}`], ['when', 'Timetable']] as [Tab, string][]).map(([k, l]) => <button key={k} aria-pressed={tab === k} onClick={() => setTab(k)} className={`-mb-px border-b-2 pb-2 ${tab === k ? 'border-amber-400 font-bold text-white' : 'border-transparent text-slate-400'}`}>{l}</button>)}
      </div>
      {tab === 'makes' && planning && <PlanForm key={JSON.stringify(planning)} start={planning} d={d} by={by} seesCosts={seesCosts} onClose={(id) => { setPlanning(null); if (id) setOpen(id); }} />}
      {tab === 'makes' && <Makes d={d} onOpen={setOpen} onRecipe={() => { setTab('recipes'); setEditing(blank()); }} />}
      {tab === 'recipes' && <Recipes d={d} seesCosts={seesCosts} onEdit={setEditing} onMake={(id) => plan({ recipeId: id })} />}
      {tab === 'short' && <Shorts d={d} short={short} onMake={plan} />}
      {tab === 'when' && <When d={d} onOpen={setOpen} />}
    </section>
  );
}
const blank = (): Recipe => ({ id: newRecordId(), sku: '', name: '', makes: 1, parts: [], steps: [], updatedAt: '' });

// ------------------------------------------------------------- being made

function Makes({ d, onOpen, onRecipe }: { d: Data; onOpen: (id: string) => void; onRecipe: () => void }) {
  const [old, setOld] = useState(false);
  const { ready } = useMemo(() => timetable(d.makes, d.stations, today(), d.closed), [d]);
  if (!d.recipes.length) return <div className={`${card} space-y-3`}><h2 className="font-bold">Start with a recipe</h2><p className="text-sm text-slate-300">Say what goes into something you make. Biscuit CRM then keeps the parts for it, takes them off stock when it’s made, and works out what it cost.</p><button className={main} onClick={onRecipe}>Write a recipe</button></div>;
  const open = d.makes.filter(isOpen).sort((a, b) => (a.due ?? '9').localeCompare(b.due ?? '9') || a.createdAt.localeCompare(b.createdAt)), closed = d.makes.filter((m) => !isOpen(m)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const row = (m: Make) => {
    const s = madeSoFar(m), short = isOpen(m) && m.status === 'started' ? stillNeeds(m).filter((p) => p.short > 0) : [], late = isOpen(m) && m.due && (m.due < today() || (canDate(m, d.stations) && (ready.get(m.id) ?? '9') > m.due));
    return <li key={m.id}><button onClick={() => onOpen(m.id)} className="flex w-full flex-wrap items-baseline justify-between gap-2 py-3 text-left hover:text-amber-300"><span><b>{m.quantity} × {m.name}</b> <span className="text-xs text-slate-400">{m.number}{m.forOrder ? ` · for ${m.forOrder}` : ''}</span>{short.length > 0 && <span className="block text-xs text-rose-300">Short of {short.map((p) => p.name).join(', ')}</span>}</span><span className="text-xs"><span className={TONE[m.status]}>{STATUS[m.status]}</span>{s.good > 0 && m.status !== 'done' ? `, ${s.good} made` : ''}{isOpen(m) && m.due ? <span className={late ? 'text-rose-300' : 'text-slate-400'}> · due {ukDate(m.due)}{late ? ', looks late' : ''}</span> : ''}</span></button></li>;
  };
  return (
    <div className={card}>
      {open.length ? <ul className="divide-y divide-slate-800 text-sm">{open.map(row)}</ul> : <p className="text-sm text-slate-400">Nothing’s being made.</p>}
      {closed.length > 0 && <button className="mt-3 text-xs text-slate-400 underline" onClick={() => setOld(!old)}>{old ? 'Hide' : 'Show'} finished and cancelled ({closed.length})</button>}
      {old && <ul className="mt-2 divide-y divide-slate-800 text-sm">{closed.slice(0, 100).map(row)}</ul>}
    </div>
  );
}

function CostLine({ c, what }: { c: Cost; what: string }) {
  return <p className="text-sm text-slate-300"><b className="text-white">{gbp(c.each)} each</b> {what}. Parts {gbp(c.parts)}, work {gbp(c.work)}, other {gbp(c.other)}.{c.missing.length > 0 && <span className="text-amber-300"> It’s more than that: there’s no cost on {c.missing.join(', ')}.</span>}</p>;
}

function PlanForm({ start, d, by, seesCosts, onClose }: { start: { recipeId?: string; quantity?: number; forOrder?: string }; d: Data; by: string; seesCosts: boolean; onClose: (id?: string) => void }) {
  const inUse = d.recipes.filter((r) => !r.retired);
  const [f, setF] = useState({ recipeId: start.recipeId ?? inUse[0]?.id ?? '', quantity: String(start.quantity ?? ''), due: '', note: '' }), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const r = inUse.find((x) => x.id === f.recipeId), qty = Number(f.quantity) || 0, can = r && couldMake(r, d.items);
  const save = async () => { setBusy(true); try { onClose((await planMake({ recipeId: f.recipeId, quantity: qty, due: f.due, note: f.note, forOrder: start.forOrder, by })).id); } catch (e) { setError(why(e)); setBusy(false); } };
  return (
    <form className={`${card} space-y-3`} aria-label="Make something" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <h2 className="font-bold">Make something{start.forOrder ? ` for ${start.forOrder}` : ''}</h2>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className={label}>What<select className={input} value={f.recipeId} onChange={(e) => setF({ ...f, recipeId: e.target.value })}>{inUse.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
        <label className={label}>How many<input className={input} type="number" min="0" step="any" value={f.quantity} onChange={(e) => setF({ ...f, quantity: e.target.value })} /></label>
        <label className={label}>Needed by (optional)<input className={input} type="date" value={f.due} onChange={(e) => setF({ ...f, due: e.target.value })} /></label>
      </div>
      <label className={label}>Note (optional)<input className={input} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
      {r && r.parts.length > 0 && <p className="text-sm text-slate-300">You have the parts for {can!.many}.{can!.many < qty && can!.runsOut ? ` ${can!.runsOut} runs out first.` : ''}</p>}
      {r && qty > 0 && seesCosts && <CostLine c={expectedCost(r, qty, d.items, d.recipes)} what="at today’s prices" />}
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <div className="flex gap-2"><button className={main} disabled={busy || !r || !(qty > 0)}>Plan it</button><button type="button" className={quiet} onClick={() => onClose()}>Cancel</button></div>
    </form>
  );
}

function printSheet(m: Make, d: Data) {
  const where = (sku: string) => { const i = d.items.find((x) => normaliseSku(x.sku) === normaliseSku(sku)); if (!i) return ''; const at = holdings(movesOf(i, d.moves)).filter((h) => h.place && h.qty > 0).map((h) => `${placeName(d.places.find((p) => p.id === h.place))}${h.batch ? ` (${h.batch})` : ''}`); return at.length ? at.join('; ') : i.binLocation || ''; };
  printHtml(`<!doctype html><html><head><title>${esc(m.number)}</title><style>@page{margin:14mm}body{font-family:Arial,sans-serif;font-size:11pt}table{width:100%;border-collapse:collapse;margin:4mm 0}td,th{border:1px solid #999;padding:2mm;text-align:left;vertical-align:top}.b{width:8mm}</style></head><body><h1>${esc(`${leftToMake(m)} × ${m.name}`)}</h1><p>${esc(m.number)}${m.due ? ` · needed by ${ukDate(m.due)}` : ''}${m.forOrder ? ` · for ${esc(m.forOrder)}` : ''}${m.note ? `<br>${esc(m.note)}` : ''}</p>${m.parts.length ? `<h2>Parts</h2><table><tr><th class="b"></th><th>Part</th><th>How many</th><th>Where</th></tr>${stillNeeds(m).filter((p) => p.need > 0).map((p) => `<tr><td></td><td>${esc(p.name)}<br><small>${esc(p.sku)}</small></td><td>${esc(amount(p.need, p.unit))}</td><td>${esc(where(p.sku))}</td></tr>`).join('')}</table>` : ''}${m.steps.length ? `<h2>Steps</h2><table><tr><th class="b"></th><th>What to do</th><th>Where</th></tr>${m.steps.map((s, n) => `<tr><td></td><td>${n + 1}. ${esc(s.text)}</td><td>${esc(d.stations.find((x) => x.id === s.station)?.name ?? '')}</td></tr>`).join('')}</table>` : ''}<p>Made: ________ Went wrong: ________ Time: ________ Name: ________________</p></body></html>`);
}

function MakeView({ m, d, by, seesCosts, onBack }: { m: Make; d: Data; by: string; seesCosts: boolean; onBack: () => void }) {
  const [error, setError] = useState(''), [said, setSaid] = useState(''), [making, setMaking] = useState(false), [ask, setAsk] = useState<'cancel' | 'stop' | 'undo' | null>(null), [busy, setBusy] = useState(false);
  const run = async (f: () => Promise<unknown>, ok = '') => { setError(''); setSaid(''); setBusy(true); try { await f(); setSaid(ok); } catch (e) { setError(why(e)); } setBusy(false); setAsk(null); };
  const parts = stillNeeds(m), s = madeSoFar(m), left = leftToMake(m), short = parts.filter((p) => p.short > 0), done = live(m), when = isOpen(m) ? timetable(d.makes, d.stations, today(), d.closed).ready.get(m.id) : undefined;
  const reallyShort = short.some((p) => { const i = d.items.find((x) => normaliseSku(x.sku) === normaliseSku(p.sku)); return !i || available(i) < p.short; });
  const timed = canDate(m, d.stations), many = isOpen(m) ? left : m.quantity;
  return (
    <section aria-label={m.number} className="max-w-3xl space-y-4">
      <button className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-white" onClick={onBack}><ArrowLeft className="h-3.5 w-3.5" /> All of them</button>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><h1 className="text-xl font-bold">{m.quantity} × {m.name}</h1><p className="text-xs text-slate-400">{m.number} · <span className={TONE[m.status]}>{STATUS[m.status]}</span>{m.due ? ` · needed by ${ukDate(m.due)}` : ''}{m.forOrder ? ` · planned for ${m.forOrder}` : ''}{m.outside ? ` · made by ${m.outside.vendor}` : ''}</p>{m.note && <p className="mt-1 text-sm text-slate-300">{m.note}</p>}</div>
        <div className="flex flex-wrap gap-2">
          {isOpen(m) && <button className={quiet} onClick={() => printSheet(m, d)}><Printer className="h-4 w-4" /> Print</button>}
          {m.status === 'planned' && <button className={main} disabled={busy} onClick={() => run(() => holdParts(m.id, by))}>{m.outside ? 'Send it to them' : 'Start'}</button>}
          {m.status === 'started' && !making && <button className={go} onClick={() => { setMaking(true); setSaid(''); }}>{m.outside ? 'Some came back' : 'Record some made'}</button>}
        </div>
      </div>
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      {said && <p role="status" className="text-sm text-emerald-300">{said}</p>}
      {(s.good > 0 || s.scrap > 0) && <p className="text-sm">{s.good} made{s.scrap ? `, ${s.scrap} went wrong` : ''}{isOpen(m) ? `, ${left} to go` : ''}.</p>}
      {timed && <p className={`text-sm ${m.due && (when ?? '9') > m.due ? 'text-rose-300' : 'text-slate-300'}`}>{when ? `Could be ${m.outside ? 'back' : 'ready'} by ${ukDate(when)}, ${m.outside ? `at ${m.outside.days} days` : 'if the parts are here'}.` : 'It won’t fit in the hours you have. Check the Timetable.'}</p>}
      {making && m.status === 'started' && <MadeForm m={m} d={d} by={by} onClose={(t) => { setMaking(false); if (t) setSaid(t); }} />}
      {isOpen(m) && m.parts.length > 0 && <div className={card}>
        <h2 className="font-bold">Parts{done.length ? ' for the rest' : ''}</h2>
        <ul className="mt-2 divide-y divide-slate-800 text-sm">{parts.filter((p) => p.need > 0 || p.held > 0).map((p) => { const i = d.items.find((x) => normaliseSku(x.sku) === normaliseSku(p.sku)); return <li key={p.sku} className="flex flex-wrap justify-between gap-2 py-2"><span>{amount(p.need, p.unit)} × {p.name}</span><span className={`text-xs ${p.short > 0 ? (!i || available(i) < p.short ? 'text-rose-300' : 'text-slate-400') : 'text-emerald-300'}`}>{m.status === 'planned' ? (i && available(i) >= p.short ? `${amount(tidy(available(i)), p.unit)} free` : `only ${amount(i ? tidy(available(i)) : 0, p.unit)} free`) : p.short > 0 ? (i && available(i) >= p.short ? `${amount(p.short, p.unit)} on the shelf, not kept yet` : `${amount(tidy(p.short - (i ? available(i) : 0)), p.unit)} short`) : 'kept for this'}</span></li>; })}</ul>
        {m.status === 'started' && short.length > 0 && <div className="mt-3 flex flex-wrap items-center gap-3"><button className={quiet} disabled={busy} onClick={() => run(() => holdParts(m.id, by))}>{reallyShort ? 'Look for them again' : 'Keep them for this'}</button>{reallyShort && <span className="text-xs text-slate-400">What’s short says what to order.</span>}</div>}
        {m.status === 'planned' && <p className="mt-2 text-xs text-slate-400">Starting keeps what’s free for this, so no order or job can take it.</p>}
      </div>}
      {m.steps.length > 0 && m.status !== 'cancelled' && <div className={card}>
        <h2 className="font-bold">Steps</h2>
        <ol className="mt-2 divide-y divide-slate-800">{m.steps.map((x, n) => <li key={x.id}><label className="flex items-start gap-3 py-3 text-sm"><input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-emerald-500" disabled={m.status !== 'started'} checked={!!x.doneAt} onChange={(e) => run(() => tickStep(m.id, x.id, e.target.checked, by))} /><span className="min-w-0"><span className={x.doneAt ? 'text-slate-400 line-through' : ''}>{n + 1}. {x.text}</span><span className="block text-xs text-slate-400">{[d.stations.find((y) => y.id === x.station)?.name, minutesFor([x], many) ? long(minutesFor([x], many)) : '', x.doneAt ? `done ${ukDate(x.doneAt.slice(0, 10))}${x.doneBy ? ` by ${x.doneBy}` : ''}` : ''].filter(Boolean).join(' · ')}</span></span></label></li>)}</ol>
      </div>}
      {done.length > 0 && <div className={`${card} space-y-3`}>
        <h2 className="font-bold">What was made</h2>
        <ul className="divide-y divide-slate-800 text-sm">{done.map((f) => <li key={f.at} className="py-2"><p>{f.good} on {ukDate(f.at.slice(0, 10))}{f.by ? ` by ${f.by}` : ''}{f.minutes ? `, ${long(f.minutes)}` : ''}{f.parts?.some((p) => p.batch) ? `, ${f.parts.flatMap((p) => p.batch ?? []).slice(0, 12).join(', ')}` : ''}</p>{f.scrap > 0 && <p className="text-xs text-rose-300">{f.scrap} went wrong: {f.why}</p>}<p className="text-xs text-slate-400">Used {f.used.map((u) => `${u.qty} × ${u.name}${u.parts?.some((p) => p.batch) ? ` (${u.parts.flatMap((p) => p.batch ?? []).join(', ')})` : ''}`).join(', ') || 'nothing from stock'}</p></li>)}</ul>
        {seesCosts && <div className="space-y-1 border-t border-slate-800 pt-3"><CostLine c={realCost(m)} what="is what it really cost" />{s.good > 0 && <p className="text-xs text-slate-400">At today’s prices, the recipe says {gbp(expectedCost(m, s.good, d.items, d.recipes, [normaliseSku(m.sku)]).each)}.</p>}</div>}
      </div>}
      {ask ? <div className={`${card} space-y-3 text-sm`}><p>{ask === 'cancel' ? 'Cancel this? Parts kept for it go back on the shelf.' : ask === 'stop' ? `Finish with ${s.good} instead of ${m.quantity}? Parts still kept for it go back on the shelf.` : 'Take back the last lot recorded? The parts go back into stock and the finished ones come off.'}</p><div className="flex gap-2"><button className={main} disabled={busy} onClick={() => run(() => (ask === 'cancel' ? cancelMake(m.id, by) : ask === 'stop' ? stopMake(m.id, by) : undoMade(m.id, by)))}>Yes</button><button className={quiet} onClick={() => setAsk(null)}>No</button></div></div>
        : <div className="flex flex-wrap gap-2">
          {isOpen(m) && !done.length && <button className={quiet} onClick={() => setAsk('cancel')}>Cancel it</button>}
          {m.status === 'started' && done.length > 0 && <button className={quiet} onClick={() => setAsk('stop')}>That’s all of them</button>}
          {done.length > 0 && m.status !== 'cancelled' && <button className={quiet} onClick={() => setAsk('undo')}>Undo the last lot</button>}
        </div>}
    </section>
  );
}

/** Some of a part from one batch or shelf. */
interface Take { key: string; text: string; qty: string; place?: string; batch?: string; expired: boolean }
interface UseRow { sku: string; name: string; unit?: string; qty: string; /** Set once someone types, so changing how many were made leaves it alone. */ set?: boolean; takes?: Take[] }

function MadeForm({ m, d, by, onClose }: { m: Make; d: Data; by: string; onClose: (said?: string) => void }) {
  const [after] = useState(m.finishes.length), item = d.items.find((i) => normaliseSku(i.sku) === normaliseSku(m.sku));
  const takesFor = (sku: string, need: number): Take[] | undefined => {
    const i = d.items.find((x) => normaliseSku(x.sku) === normaliseSku(sku));
    if (!i?.tracks) return undefined;
    const picks = d.orders.filter((o) => o.status !== 'Dispatched' && o.status !== 'Cancelled').flatMap((o) => (Array.isArray(o.items) ? o.items : []) as OrderLine[]).filter((l) => l.sku && normaliseSku(l.sku) === normaliseSku(sku)).flatMap((l) => l.picks ?? []);
    const all = holdings(movesOf(i, d.moves)), held = lessPicks(all, picks).filter((h) => h.batch), s = suggest(held, loose(i.onHand, all), need, today(), i.tracks);
    return held.map((h) => ({ key: `${h.place ?? ''}|${h.batch}`, place: h.place, batch: h.batch, expired: !!h.expires && h.expires < today(), text: `${h.batch}${h.place ? `, ${placeName(d.places.find((p) => p.id === h.place))}` : ''} (${h.qty} there${h.expires ? `, ${h.expires < today() ? 'expired' : 'expires'} ${ukDate(h.expires)}` : ''})`, qty: String(s.parts.find((p) => p.batch === h.batch && p.place === h.place)?.qty ?? '') }));
  };
  const rowsFor = (n: number, old: UseRow[] = []): UseRow[] => [...usualUse(m, n).map((u) => { const was = old.find((o) => o.sku === u.sku); return was?.set ? was : { sku: u.sku, name: u.name, unit: u.unit, qty: String(u.qty), takes: takesFor(u.sku, u.qty) }; }), ...old.filter((o) => !m.parts.some((p) => p.sku === o.sku && p.qty > 0))];
  const [good, setGood] = useState(String(leftToMake(m))), [scrap, setScrap] = useState(''), [bad, setBad] = useState(''), [minutes, setMinutes] = useState(''), [rows, setRows] = useState<UseRow[]>(() => rowsFor(leftToMake(m)));
  const [batch, setBatch] = useState(''), [expires, setExpires] = useState(''), [serials, setSerials] = useState(''), [place, setPlace] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const count = (g: string, s: string) => setRows(rowsFor((Number(g) || 0) + (Number(s) || 0), rows));
  const put = (n: number, p: Partial<UseRow>) => setRows(rows.map((r, i) => (i === n ? { ...r, set: true, ...p } : r)));
  const save = async () => {
    setBusy(true); setError('');
    try {
      const g = Number(good) || 0, at = place || undefined;
      const parts: StockPart[] | undefined = !g ? undefined : item?.tracks === 'serial' ? serials.split(/[\s,;]+/).filter(Boolean).map((b) => ({ batch: b, place: at, qty: 1 })) : item?.tracks === 'batch' ? [{ batch, expires: expires || undefined, place: at, qty: g }] : at ? [{ place: at, qty: g }] : undefined;
      const next = await recordMade(m.id, { after, good: g, scrap: Number(scrap) || 0, why: bad, minutes: Number(minutes) || 0, by, parts,
        used: rows.map((r) => ({ sku: r.sku, qty: Number(r.qty) || 0, parts: r.takes?.filter((t) => Number(t.qty) > 0).map((t) => ({ place: t.place, batch: t.batch, qty: Number(t.qty) })) })) });
      onClose(next.status === 'done' ? 'All made, and in stock.' : `Recorded. ${leftToMake(next)} to go.`);
    } catch (e) { setError(why(e)); setBusy(false); }
  };
  const shelves = d.places.filter((p) => !p.retired), spare = d.items.filter((i) => normaliseSku(i.sku) !== normaliseSku(m.sku) && !rows.some((r) => normaliseSku(r.sku) === normaliseSku(i.sku)));
  return (
    <form aria-label="Record some made" className={`${card} space-y-4`} onSubmit={(e) => { e.preventDefault(); save(); }}>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className={label}>Good ones<input className={input} type="number" min="0" step="any" value={good} onChange={(e) => { setGood(e.target.value); count(e.target.value, scrap); }} /></label>
        <label className={label}>Went wrong<input className={input} type="number" min="0" step="any" value={scrap} onChange={(e) => { setScrap(e.target.value); count(good, e.target.value); }} /></label>
        {!m.outside && <label className={label}>Minutes it took<input className={input} type="number" min="0" step="any" value={minutes} placeholder={minutesFor(m.steps, Number(good) || 0) ? `About ${minutesFor(m.steps, Number(good) || 0)}` : ''} onChange={(e) => setMinutes(e.target.value)} /></label>}
      </div>
      {Number(scrap) > 0 && <label className={label}>What went wrong<input className={input} value={bad} onChange={(e) => setBad(e.target.value)} /></label>}
      <fieldset className="space-y-2"><legend className="text-xs font-bold text-slate-300">What was used</legend>
        {rows.map((r, n) => <div key={r.sku} className="space-y-1.5">
          <label className="flex items-center justify-between gap-3 text-sm"><span>{r.name}{r.unit ? `, ${r.unit}` : ''}</span><input aria-label={`${r.name} used`} className={`${input} !w-28`} type="number" min="0" step="any" value={r.qty} onChange={(e) => put(n, { qty: e.target.value, takes: takesFor(r.sku, Number(e.target.value) || 0) })} /></label>
          {r.takes?.map((t) => <label key={t.key} className="flex items-center justify-between gap-3 pl-4 text-xs text-slate-400"><span className={t.expired ? 'text-rose-300' : ''}>{t.text}</span><input aria-label={`From ${t.batch}`} disabled={t.expired} className={`${input} !w-24`} type="number" min="0" step="any" value={t.qty} onChange={(e) => put(n, { takes: r.takes!.map((x) => (x.key === t.key ? { ...x, qty: e.target.value } : x)) })} /></label>)}
          {r.takes && tidy(r.takes.reduce((a, t) => a + (Number(t.qty) || 0), 0)) < (Number(r.qty) || 0) && <p className="pl-4 text-xs text-amber-300">{tidy((Number(r.qty) || 0) - r.takes.reduce((a, t) => a + (Number(t.qty) || 0), 0))} with no batch number. A recall wouldn’t find those.</p>}
        </div>)}
        {spare.length > 0 && <select aria-label="Something else was used" className={`${input} max-w-xs`} value="" onChange={(e) => { const i = d.items.find((x) => x.sku === e.target.value); if (i) setRows([...rows, { sku: normaliseSku(i.sku), name: i.name, qty: '1', set: true, takes: takesFor(i.sku, 1) }]); }}><option value="">Something else was used…</option>{spare.map((i) => <option key={i.id} value={i.sku}>{i.name}</option>)}</select>}
      </fieldset>
      {(item?.tracks || shelves.length > 0) && Number(good) > 0 && <div className="grid gap-3 sm:grid-cols-3">
        {item?.tracks === 'batch' && <><label className={label}>Batch number for these<input className={input} value={batch} onChange={(e) => setBatch(e.target.value)} /></label><label className={label}>Expires (optional)<input className={input} type="date" value={expires} onChange={(e) => setExpires(e.target.value)} /></label></>}
        {item?.tracks === 'serial' && <label className={`${label} sm:col-span-2`}>Serial numbers, one on each line<textarea className={input} rows={3} value={serials} onChange={(e) => setSerials(e.target.value)} /></label>}
        {shelves.length > 0 && <label className={label}>Where they’re going<select className={input} value={place} onChange={(e) => setPlace(e.target.value)}><option value="">Not put away yet</option>{shelves.map((p) => <option key={p.id} value={p.id}>{placeName(p)}</option>)}</select></label>}
      </div>}
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <div className="flex gap-2"><button className={go} disabled={busy}>Save</button><button type="button" className={quiet} onClick={() => onClose()}>Cancel</button></div>
    </form>
  );
}

// ---------------------------------------------------------------- recipes

function Recipes({ d, seesCosts, onEdit, onMake }: { d: Data; seesCosts: boolean; onEdit: (r: Recipe) => void; onMake: (id: string) => void }) {
  const [error, setError] = useState(''), old = d.recipes.filter((r) => r.retired);
  const retire = (id: string, v: boolean) => retireRecipe(id, v).then(() => setError(''), (e) => setError(why(e)));
  return (
    <div className="space-y-4">
      <button className={d.recipes.length ? quiet : main} onClick={() => onEdit(blank())}><Plus className="h-4 w-4" /> New recipe</button>
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      {d.recipes.filter((r) => !r.retired).map((r) => { const c = couldMake(r, d.items), i = d.items.find((x) => normaliseSku(x.sku) === normaliseSku(r.sku)), cost = expectedCost(r, r.makes, d.items, d.recipes); return (
        <article key={r.id} aria-label={r.name} className={`${card} space-y-2`}>
          <div className="flex flex-wrap items-start justify-between gap-2"><div><h2 className="font-bold">{r.name}</h2><p className="text-xs text-slate-400">{r.makes > 1 ? `Makes ${r.makes} at a time. ` : ''}{r.outside ? `Made by ${r.outside.vendor}. ` : ''}{r.parts.length ? `You have the parts for ${c.many}.` : ''}</p></div><div className="flex gap-2"><button className={main} onClick={() => onMake(r.id)}>Make some</button><button className={quiet} onClick={() => onEdit(r)}>Change</button><button className={quiet} onClick={() => retire(r.id, true)}>Stop using</button></div></div>
          <p className="text-sm text-slate-300">{r.parts.map((p) => `${amount(p.qty, p.unit)} × ${p.name}`).join(', ')}</p>
          {seesCosts && <CostLine c={cost} what="at today’s prices" />}
          {seesCosts && i?.unitPrice ? <p className={`text-xs ${i.unitPrice <= cost.each ? 'text-rose-300' : 'text-slate-400'}`}>Sells for {gbp(i.unitPrice)}, so {i.unitPrice > cost.each ? `${gbp(i.unitPrice - cost.each)} is left on each one` : 'you lose money on each one'}.</p> : null}
        </article>
      ); })}
      {!d.recipes.length && <p className="text-sm text-slate-400">No recipes yet.</p>}
      {old.length > 0 && <div className={card}><h2 className="text-sm font-bold text-slate-400">Not in use</h2><ul className="mt-2 divide-y divide-slate-800 text-sm">{old.map((r) => <li key={r.id} className="flex justify-between gap-2 py-2"><span>{r.name}</span><button className="text-xs underline" onClick={() => retire(r.id, false)}>Use it again</button></li>)}</ul></div>}
    </div>
  );
}

type PartRow = { sku: string; qty: string; unit: string; waste: string };
type StepRow = { id: string; text: string; station: string; setup: string; each: string };
function RecipeForm({ start, d, seesCosts, hidden, onClose }: { hidden: boolean; start: Recipe; d: Data; seesCosts: boolean; onClose: () => void }) {
  const str = (n?: number) => (n == null ? '' : String(n));
  const [sku, setSku] = useState(start.sku), [makes, setMakes] = useState(String(start.makes)), [rate, setRate] = useState(str(start.rate)), [other, setOther] = useState(str(start.other)), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [parts, setParts] = useState<PartRow[]>(start.parts.length ? start.parts.map((p) => ({ sku: p.sku, qty: String(p.qty), unit: p.unit ?? '', waste: str(p.waste) })) : [{ sku: '', qty: '1', unit: '', waste: '' }]);
  const [steps, setSteps] = useState<StepRow[]>(start.steps.map((s) => ({ id: s.id, text: s.text, station: s.station ?? '', setup: str(s.setup), each: str(s.each) })));
  const [out, setOut] = useState(start.outside ? { vendor: start.outside.vendor, costEach: hidden ? '0' : String(start.outside.costEach), days: String(start.outside.days) } : null);
  const name = (s: string) => d.items.find((i) => normaliseSku(i.sku) === normaliseSku(s))?.name ?? s, stations = d.stations.filter((s) => !s.retired);
  const recipe: Recipe = { ...start, sku, name: name(sku), makes: Number(makes), parts: parts.filter((p) => p.sku).map((p): Part => ({ sku: p.sku, name: name(p.sku), qty: Number(p.qty), unit: p.unit || undefined, waste: num(p.waste) })), steps: steps.map((s): MakeStep => ({ id: s.id, text: s.text, station: s.station || undefined, setup: num(s.setup), each: num(s.each) })), rate: num(rate), other: num(other), outside: out ? { vendor: out.vendor, costEach: Number(out.costEach), days: Number(out.days) } : undefined };
  const save = async () => { setBusy(true); try { await saveRecipe(recipe); onClose(); } catch (e) { setError(why(e)); setBusy(false); } };
  const setPart = (n: number, p: Partial<PartRow>) => setParts(parts.map((x, i) => (i === n ? { ...x, ...p } : x))), setStep = (n: number, p: Partial<StepRow>) => setSteps(steps.map((x, i) => (i === n ? { ...x, ...p } : x)));
  const cost = recipe.makes > 0 && recipe.parts.every((p) => p.qty > 0) ? expectedCost(recipe, recipe.makes, d.items, d.recipes, [normaliseSku(sku)]) : null;
  return (
    <form aria-label="Recipe" className="max-w-3xl space-y-4" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <button type="button" className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-white" onClick={onClose}><ArrowLeft className="h-3.5 w-3.5" /> Back without saving</button>
      <h1 className="text-xl font-bold">{start.sku ? `How ${start.name} is made` : 'New recipe'}</h1>
      {!d.items.length && <p className="text-sm text-amber-300">Add what you make, and its parts, to your stock first. They’re under Suppliers and purchase orders, in Live Stock Levels.</p>}
      <div className="grid gap-3 sm:grid-cols-3">
        <label className={`${label} sm:col-span-2`}>What it makes<select className={input} value={sku} onChange={(e) => setSku(e.target.value)}><option value="">Choose from your stock…</option>{d.items.map((i) => <option key={i.id} value={normaliseSku(i.sku)}>{i.name}</option>)}</select></label>
        <label className={label}>How many at a time<input className={input} type="number" min="0" step="any" value={makes} onChange={(e) => setMakes(e.target.value)} /></label>
      </div>
      <fieldset className={`${card} space-y-3`}><legend className="sr-only">What goes in</legend><h2 className="font-bold">What goes in{Number(makes) > 1 ? ` to make ${makes}` : ''}</h2>
        {parts.map((p, n) => <div key={n} className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[1fr_5rem_5rem_5rem_auto]">
          <label className={`${label} col-span-2 sm:col-span-1`}>Part {n + 1}<select className={input} value={p.sku} onChange={(e) => setPart(n, { sku: e.target.value })}><option value="">Choose…</option>{d.items.filter((i) => normaliseSku(i.sku) !== normaliseSku(sku)).map((i) => <option key={i.id} value={normaliseSku(i.sku)}>{i.name}{recipeFor(d.recipes, i.sku) ? ' (you make it)' : ''}</option>)}</select></label>
          <label className={label}>Quantity<input className={input} type="number" min="0" step="any" value={p.qty} onChange={(e) => setPart(n, { qty: e.target.value })} /></label>
          <label className={label}>Unit<input className={input} placeholder="each" value={p.unit} onChange={(e) => setPart(n, { unit: e.target.value })} /></label>
          <label className={label}>Waste %<input className={input} type="number" min="0" step="any" value={p.waste} onChange={(e) => setPart(n, { waste: e.target.value })} /></label>
          <button type="button" aria-label={`Take out part ${n + 1}`} className={quiet} onClick={() => setParts(parts.filter((_, i) => i !== n))}><X className="h-4 w-4" /></button>
        </div>)}
        <button type="button" className={quiet} onClick={() => setParts([...parts, { sku: '', qty: '1', unit: '', waste: '' }])}><Plus className="h-4 w-4" /> Add a part</button>
        <p className="text-xs text-slate-400">Leave Unit empty for things you count. For things you measure, such as kg or metres, keep your stock in the same unit.</p>
      </fieldset>
      <fieldset className={`${card} space-y-3`}><legend className="sr-only">Steps</legend><h2 className="font-bold">Steps (optional)</h2>
        {steps.map((s, n) => <div key={s.id} className="space-y-2 border-t border-slate-800 pt-3 first:border-0 first:pt-0"><div className="flex items-end gap-2"><label className={`${label} grow`}>Step {n + 1}<textarea rows={2} className={input} value={s.text} onChange={(e) => setStep(n, { text: e.target.value })} /></label><button type="button" aria-label={`Take out step ${n + 1}`} className={quiet} onClick={() => setSteps(steps.filter((_, i) => i !== n))}><X className="h-4 w-4" /></button></div>
          <div className="grid gap-2 sm:grid-cols-3">{stations.length > 0 && <label className={label}>Where<select className={input} value={s.station} onChange={(e) => setStep(n, { station: e.target.value })}><option value="">Anywhere</option>{stations.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>}<label className={label}>Minutes to set up<input className={input} type="number" min="0" step="any" value={s.setup} onChange={(e) => setStep(n, { setup: e.target.value })} /></label><label className={label}>Minutes for each one<input className={input} type="number" min="0" step="any" value={s.each} onChange={(e) => setStep(n, { each: e.target.value })} /></label></div></div>)}
        <button type="button" className={quiet} onClick={() => setSteps([...steps, { id: newRecordId(), text: '', station: '', setup: '', each: '' }])}><Plus className="h-4 w-4" /> Add a step</button>
      </fieldset>
      <fieldset className={`${card} space-y-3`}><legend className="sr-only">Costs</legend><h2 className="font-bold">Who makes it{seesCosts ? ', and what else it costs' : ''}</h2>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!out} onChange={(e) => setOut(e.target.checked ? { vendor: '', costEach: hidden ? '0' : '', days: '' } : null)} /> Another business makes it for us</label>
        {out && <div className="grid gap-3 sm:grid-cols-3"><label className={label}>Who<input className={input} value={out.vendor} onChange={(e) => setOut({ ...out, vendor: e.target.value })} /></label>{!hidden && <label className={label}>What they charge for each ({homeUnit()})<input className={input} type="number" min="0" step="any" value={out.costEach} onChange={(e) => setOut({ ...out, costEach: e.target.value })} /></label>}<label className={label}>Days it takes<input className={input} type="number" min="0" value={out.days} onChange={(e) => setOut({ ...out, days: e.target.value })} /></label></div>}
        {seesCosts && <div className="grid gap-3 sm:grid-cols-2">{!out && <label className={label}>What an hour’s work costs you ({homeUnit()})<input className={input} type="number" min="0" step="any" value={rate} onChange={(e) => setRate(e.target.value)} /></label>}<label className={label}>Anything else, each time ({homeUnit()}): power, packaging<input className={input} type="number" min="0" step="any" value={other} onChange={(e) => setOther(e.target.value)} /></label></div>}
        {seesCosts && cost && sku && <CostLine c={cost} what="at today’s prices" />}
      </fieldset>
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <div className="flex gap-2"><button className={main} disabled={busy}>Save recipe</button><button type="button" className={quiet} onClick={onClose}>Cancel</button></div>
      {start.sku && <p className="text-xs text-slate-400">Changes are for the next ones you plan. What’s already planned keeps the recipe it had.</p>}
    </form>
  );
}

// ------------------------------------------------------------ what's short

function Shorts({ d, short, onMake }: { d: Data; short: ReturnType<typeof shortages>; onMake: (p: { recipeId?: string; quantity?: number; forOrder?: string }) => void }) {
  const [off, setOff] = useState<Set<string>>(new Set()), [said, setSaid] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const make = short.filter((s) => s.recipe), buy = short.filter((s) => !s.recipe), chosen = buy.filter((s) => !off.has(s.sku));
  const order = async () => { setBusy(true); setError(''); try { const n = await draftOrders(chosen, nextPONumber); setSaid(`Drafted ${n.join(', ')}. Check suppliers and prices, then approve ${n.length === 1 ? 'it' : 'them'} under Suppliers and purchase orders.`); } catch (e) { setError(why(e)); } setBusy(false); };
  const line = (s: (typeof short)[number]) => <><b>{s.name}</b><span className="block text-xs text-slate-400">{amount(s.short, s.unit)} short, for {s.why.join(', ')}{s.due ? ` · needed by ${ukDate(s.due)}` : ''}{s.coming ? ` · ${s.coming} already coming` : ''}</span></>;
  return (
    <div className="space-y-4">
      {said && <p role="status" className="text-sm text-emerald-300">{said}</p>}
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      {!short.length && <p className="text-sm text-slate-400">Nothing’s short for what’s being made or waiting to go out.</p>}
      {make.length > 0 && <div className={card}><h2 className="font-bold">Make these</h2><ul className="mt-2 divide-y divide-slate-800 text-sm">{make.map((s) => <li key={s.sku} className="flex flex-wrap items-center justify-between gap-2 py-2"><span>{line(s)}</span><button className={quiet} onClick={() => onMake({ recipeId: s.recipe!.id, quantity: s.qty, forOrder: s.why.length === 1 && d.orders.some((o) => o.orderNumber === s.why[0]) ? s.why[0] : undefined })}>Make {s.qty}</button></li>)}</ul></div>}
      {buy.length > 0 && <div className={`${card} space-y-3`}><h2 className="font-bold">Order these</h2><ul className="divide-y divide-slate-800 text-sm">{buy.map((s) => <li key={s.sku}><label className="flex items-center gap-3 py-2"><input type="checkbox" className="h-4 w-4 shrink-0" checked={!off.has(s.sku)} onChange={() => { const n = new Set(off); if (!n.delete(s.sku)) n.add(s.sku); setOff(n); }} /><span className="grow">{line(s)}</span><span className="text-right text-xs">{amount(s.qty, s.unit)}<span className="block text-slate-400">{s.vendor || 'No supplier yet'}</span></span></label></li>)}</ul><button className={main} disabled={busy || !chosen.length} onClick={order}>Draft the purchase orders</button></div>}
      {short.length > 0 && <p className="text-xs text-slate-400">Counts what’s free on the shelf, on order (drafts too) and already being made. Your reorder points aren’t part of this: they’re under stock levels.</p>}
    </div>
  );
}

// --------------------------------------------------------------- timetable

function When({ d, onOpen }: { d: Data; onOpen: (id: string) => void }) {
  const [edit, setEdit] = useState<{ id?: string; name: string; hours: string; days: number[] } | null>(null), [error, setError] = useState('');
  const t = today(), { ready, booked } = useMemo(() => timetable(d.makes, d.stations, t, d.closed), [d, t]), days = Array.from({ length: 14 }, (_, n) => addDays(t, n)), stations = d.stations.filter((s) => !s.retired);
  const save = () => saveStation({ name: edit!.name, hours: Number(edit!.hours), days: edit!.days }, edit!.id).then(() => { setEdit(null); setError(''); }, (e) => setError(why(e)));
  const undated = d.makes.filter((m) => isOpen(m) && !canDate(m, stations)).length;
  const open = d.makes.filter((m) => canDate(m, stations)).sort((a, b) => (ready.get(a.id) ?? '9').localeCompare(ready.get(b.id) ?? '9'));
  return (
    <div className="space-y-4">
      {!stations.length && !edit && <p className="text-sm text-slate-300">Add the places where work is done, such as a bench, an oven or a machine, and the hours each has. Say in a recipe which steps use them, and Biscuit CRM works out when things could be ready.</p>}
      {stations.map((s) => <div key={s.id} className={card}>
        <div className="flex flex-wrap items-baseline justify-between gap-2"><h2 className="font-bold">{s.name} <span className="text-xs font-normal text-slate-400">{s.hours} hours, {s.days.map((x) => DAYS[x - 1]).join(', ')}</span></h2><span className="flex gap-3 text-xs"><button className="underline" onClick={() => setEdit({ id: s.id, name: s.name, hours: String(s.hours), days: s.days })}>Change</button><button className="underline" onClick={() => retireStation(s.id)}>Remove</button></span></div>
        <ul aria-label={`${s.name}, next two weeks`} className="mt-3 grid grid-cols-7 gap-1 text-center text-[11px]">{days.map((x) => { const cap = minutesOn(s, x, d.closed), used = booked.get(s.id)?.get(x) ?? 0; return <li key={x} title={`${ukDate(x)}: ${cap ? `${long(used)} of ${long(cap)}` : 'closed'}`} className="relative overflow-hidden rounded bg-slate-950 py-1.5"><span aria-hidden className="absolute inset-x-0 bottom-0 bg-amber-500/40" style={{ height: `${cap ? (used / cap) * 100 : 0}%` }} /><span className="relative block text-slate-400">{DAYS[(new Date(x).getUTCDay() + 6) % 7]} {Number(x.slice(8))}</span><span className="relative block">{cap ? (used ? long(used) : 'free') : 'closed'}</span></li>; })}</ul>
      </div>)}
      {edit ? <form aria-label="Place work is done" className={`${card} space-y-3`} onSubmit={(e) => { e.preventDefault(); save(); }}>
        <div className="grid gap-3 sm:grid-cols-2"><label className={label}>Name<input className={input} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label><label className={label}>Hours a day<input className={input} type="number" min="0" max="24" step="any" value={edit.hours} onChange={(e) => setEdit({ ...edit, hours: e.target.value })} /></label></div>
        <div className="flex flex-wrap gap-3 text-sm">{DAYS.map((x, n) => <label key={x} className="flex items-center gap-1.5"><input type="checkbox" checked={edit.days.includes(n + 1)} onChange={(e) => setEdit({ ...edit, days: e.target.checked ? [...edit.days, n + 1] : edit.days.filter((y) => y !== n + 1) })} /> {x}</label>)}</div>
        {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
        <div className="flex gap-2"><button className={main}>Save</button><button type="button" className={quiet} onClick={() => { setEdit(null); setError(''); }}>Cancel</button></div>
      </form> : <button className={stations.length ? quiet : main} onClick={() => setEdit({ name: '', hours: '8', days: [1, 2, 3, 4, 5] })}><Plus className="h-4 w-4" /> Add a place</button>}
      {open.length > 0 && <div className={card}><h2 className="font-bold">When things could be ready</h2><ul className="mt-2 divide-y divide-slate-800 text-sm">{open.map((m) => { const r = ready.get(m.id); return <li key={m.id}><button onClick={() => onOpen(m.id)} className="flex w-full flex-wrap justify-between gap-2 py-2 text-left hover:text-amber-300"><span>{m.quantity} × {m.name} <span className="text-xs text-slate-400">{m.number}</span></span><span className={m.due && (r ?? '9') > m.due ? 'text-rose-300' : 'text-slate-300'}>{r ? ukDate(r) : 'Won’t fit'}{m.due ? `, needed by ${ukDate(m.due)}` : ''}</span></button></li>; })}</ul></div>}
      {undated > 0 && stations.length > 0 && <p className="text-sm text-slate-400">{undated === 1 ? 'One thing has' : `${undated} things have`} no date, because no step left to do has both a place and a time.</p>}
      {stations.length > 0 && <p className="text-xs text-slate-400">Soonest needed goes first, one step after another, leaving out {holidayWord()}s. It assumes the parts are here and someone’s free to do the work.</p>}
    </div>
  );
}
