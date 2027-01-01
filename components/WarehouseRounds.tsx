'use client';

// Warehouse: what to do today, one picking round for several orders, and what
// customers have sent back. Rules in warehouseRounds.ts and goodsBack.ts.

import React, { useMemo, useState } from 'react';
import { Printer } from 'lucide-react';
import { InventoryItem } from '../packages/storage/src/db';
import { BACK_WHY, bookBack, canComeBack, checkBack, GoodsBack, notBack, REST, waitingForCredit } from '../packages/storage/src/goodsBack';
import { ukDate } from '../packages/storage/src/invoicing';
import { Held, holdings, loose, movesOf, placeName, StockPlace } from '../packages/storage/src/warehouse';
import { cancelledSince, CountedSpot, finishedLines, planRound, Round, runningOut, saveCount, saveRound, setPickShelf, stockMark, topUps, whatToCount, whereToPut } from '../packages/storage/src/warehouseRounds';
import { moveTo } from '../packages/storage/src/warehouseStore';
import { printHtml } from '../lib/printWindow';
import type { Data } from './WarehouseDesk';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
const main = `${btn} bg-amber-500 text-slate-950 hover:bg-amber-400`;
const go = `${btn} bg-emerald-500 text-slate-950`;
const label = 'block space-y-1 text-xs text-slate-300';
const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
const today = () => new Date().toLocaleDateString('sv-SE');
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`;
const shelf = (id: string | undefined, places: StockPlace[]) => (id ? placeName(places.find((p) => p.id === id)) : 'Not on a shelf');
const SHOW = 8;

// ---------------------------------------------------------------- to do

export function ToDo({ d, by }: { d: Data; by: string }) {
  const t = today(), [counting, setCounting] = useState<string | null>(null), [all, setAll] = useState(false), [said, setSaid] = useState(''), [error, setError] = useState('');
  const count = useMemo(() => whatToCount(d.items, d.moves, t), [d, t]), fill = useMemo(() => topUps(d.items, d.moves, d.places, t), [d, t]), out = useMemo(() => runningOut(d.items, d.moves, d.pos, t), [d, t]);
  const act = async (f: () => Promise<string>) => { setSaid(''); setError(''); try { setSaid(await f()); } catch (e) { setError(why(e)); } };
  return <div className="space-y-4">
    {said && <p role="status" className="text-sm text-emerald-300">{said}</p>}
    {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
    <section aria-label="Top up" className={card}><h2 className="font-bold">Top up picking shelves</h2>
      {!fill.length ? <p className="mt-1 text-sm text-slate-400">Nothing to top up. To use this, find an item and choose its picking shelf.</p> : <ul className="mt-2 divide-y divide-slate-800 text-sm">{fill.map((f) => <li key={f.item.id} className="space-y-1 py-2"><p><b>{f.item.name}</b>: {f.have} left at {shelf(f.to, d.places)}</p>{f.moves.map((m, i) => <div key={i} className="flex flex-wrap items-center gap-2 text-xs text-slate-300"><span className="flex-1">Bring {m.qty} from {m.from === 'loose' ? 'what isn’t put away' : [shelf(m.from.place, d.places), m.from.batch].filter(Boolean).join(', ')}</span><button aria-label={`Moved ${m.qty} ${f.item.name}`} onClick={() => act(async () => { await moveTo({ sku: f.item.sku, from: m.from, to: f.to, qty: m.qty, by }); return `${m.qty} × ${f.item.name} moved.`; })} className={quiet}>Done</button></div>)}{f.short > 0 && <p className="text-xs text-amber-300">That’s all there is. It’s {f.short} short of full.</p>}</li>)}</ul>}
    </section>
    <section aria-label="Count next" className={card}><h2 className="font-bold">Count next</h2><p className="text-xs text-slate-400">A few a day saves shutting for a stocktake. What can’t be right comes first, then whatever’s gone longest without.</p>
      {!count.length ? <p className="mt-2 text-sm text-slate-400">Everything’s been counted in the last 90 days.</p> : <ul className="mt-2 divide-y divide-slate-800 text-sm">{(all ? count : count.slice(0, SHOW)).map((c) => <li key={c.item.id} className="py-2">
        <div className="flex flex-wrap items-center gap-2"><span className="min-w-0 flex-1 basis-48"><b>{c.item.name}</b><span className={`block text-xs ${c.urgent ? 'text-rose-300' : 'text-slate-400'}`}>{c.why}</span></span><button aria-expanded={counting === c.item.sku} aria-label={`Count ${c.item.name}`} onClick={() => { setSaid(''); setError(''); setCounting(counting === c.item.sku ? null : c.item.sku); }} className={quiet}>Count</button></div>
        {counting === c.item.sku && <CountItem item={c.item} d={d} by={by} onDone={(x) => { setCounting(null); setSaid(x); }} />}
      </li>)}</ul>}
      {count.length > SHOW && <button onClick={() => setAll(!all)} className={`${quiet} mt-2`}>{all ? 'Show fewer' : `Show all ${count.length}`}</button>}
    </section>
    <section aria-label="Running out" className={card}><h2 className="font-bold">Running out</h2><p className="text-xs text-slate-400">What could be gone before more arrives, from what’s gone out in the last 90 days. It’s a plain average, so it doesn’t know about Christmas or one big order.</p>
      {!out.length ? <p className="mt-2 text-sm text-slate-400">Nothing. An item needs two weeks of history, and to have gone out three times, before Biscuit CRM will say.</p> : <ul className="mt-2 divide-y divide-slate-800 text-sm">{out.map((r) => <li key={r.item.id} className="py-2"><b>{r.item.name}</b>: <span className={r.days <= r.lead ? 'text-rose-300' : 'text-amber-300'}>{r.days < 1 ? 'none to spare' : `about ${days(r.days)} left`}</span><span className="block text-xs text-slate-400">About {r.weekly} go out a week. {r.guessedLead ? `Allowing ${days(r.lead)} for delivery, because there’s no finished order to go by` : `${r.item.preferredVendor} usually takes ${days(r.lead)}`}.{r.onOrder ? ` ${r.onOrder} on order.` : ''} Ordering {r.order} would last about a month after they arrive.</span></li>)}</ul>}
      {out.length > 0 && <p className="mt-2 text-xs text-slate-400">Order from Procurement, under Live Stock Levels.</p>}
    </section>
  </div>;
}

const keyOf = (h: Pick<Held, 'place' | 'batch'>) => JSON.stringify([h.place ?? '', h.batch ?? '']);
function CountItem({ item, d, by, onDone }: { item: InventoryItem; d: Data; by: string; onDone: (t: string) => void }) {
  // As it was when they started. If anything moves before they save, it won't.
  const [start] = useState(() => { const own = movesOf(item, d.moves), held = holdings(own); return { mark: stockMark(own), held, spare: loose(item.onHand, held) }; });
  const [n, setN] = useState<Record<string, string>>({}), [error, setError] = useState('');
  const askLoose = start.spare !== 0 || !start.held.length;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = (k: string) => (n[k]?.trim() ? Number(n[k]) : NaN);
    const spots: CountedSpot[] = [...start.held.map((h) => ({ at: { place: h.place, batch: h.batch }, counted: num(keyOf(h)) })), ...(askLoose ? [{ at: 'loose' as const, counted: num('loose') }] : [])];
    try { const net = await saveCount({ sku: item.sku, spots, mark: start.mark, by }); onDone(net ? `${item.name}: ${net > 0 ? '+' : ''}${net}, now ${item.onHand + net}.` : `${item.name}: the total’s right.`); } catch (x) { setError(why(x)); }
  };
  const box = (k: string, name: string) => <label key={k} className={label}>{name}<input type="number" min="0" step="any" required className={input} value={n[k] ?? ''} onChange={(e) => setN({ ...n, [k]: e.target.value })} /></label>;
  return <form onSubmit={save} aria-label={`Count of ${item.name}`} className="mt-3 space-y-3 border-t border-slate-800 pt-3">
    <p className="text-xs text-slate-400">Count first, then type what you find. Biscuit CRM doesn’t say what it expects, so nobody copies it.</p>
    <div className="grid gap-3 sm:grid-cols-2">{start.held.map((h) => box(keyOf(h), [shelf(h.place, d.places), h.batch && `${item.tracks === 'serial' ? 'serial' : 'batch'} ${h.batch}`].filter(Boolean).join(', ')))}{askLoose && box('loose', start.held.length ? 'Anywhere else' : 'How many there are')}</div>
    {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
    <button className={go}>Save the count</button>
  </form>;
}

/** On an item: which shelf people pick it from. */
export function PickShelf({ item, places }: { item: InventoryItem; places: StockPlace[] }) {
  const [f, setF] = useState<{ place: string; min: string; fill: string } | null>(null), [error, setError] = useState('');
  const shelves = places.filter((p) => !p.retired);
  if (!shelves.length || item.tracks === 'serial') return null;
  const save = async (e: React.FormEvent) => { e.preventDefault(); try { await setPickShelf(item.id!, f!.place ? { place: f!.place, min: Number(f!.min), fill: Number(f!.fill) } : null); setF(null); setError(''); } catch (x) { setError(why(x)); } };
  if (!f) return <p className="flex flex-wrap items-center gap-2 text-xs text-slate-300">{item.pickPlace ? `Picked from ${shelf(item.pickPlace, places)}. Below ${item.pickMin}, fill it to ${item.pickFill}.` : 'No picking shelf.'}<button onClick={() => setF({ place: item.pickPlace ?? '', min: String(item.pickMin ?? ''), fill: String(item.pickFill ?? '') })} className="font-bold underline">{item.pickPlace ? 'Change' : 'Choose one'}</button></p>;
  return <form onSubmit={save} aria-label="Picking shelf" className="grid items-end gap-3 border-t border-slate-800 pt-3 sm:grid-cols-3">
    <label className={label}>Shelf people pick from<select className={input} value={f.place} onChange={(e) => setF({ ...f, place: e.target.value })}><option value="">None</option>{shelves.map((s) => <option key={s.id} value={s.id}>{placeName(s)}</option>)}</select></label>
    {f.place && <><label className={label}>Top up when it’s below<input type="number" min="1" className={input} value={f.min} onChange={(e) => setF({ ...f, min: e.target.value })} /></label><label className={label}>Fill it to<input type="number" min="1" className={input} value={f.fill} onChange={(e) => setF({ ...f, fill: e.target.value })} /></label></>}
    {error && <p role="alert" className="text-sm text-rose-300 sm:col-span-3">{error}</p>}
    <div className="flex gap-2"><button className={go}>Save</button><button type="button" onClick={() => setF(null)} className={quiet}>Cancel</button></div>
  </form>;
}

export function Suggested({ item, d, batch, onPick }: { item: InventoryItem; d: Data; batch: string; onPick: (id: string) => void }) {
  const list = whereToPut(item, d.items, d.moves, d.places, batch);
  return list.length ? <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">Try {list.map((x) => <button key={x.place.id} type="button" onClick={() => onPick(x.place.id)} className={quiet}>{placeName(x.place)}: {x.why}</button>)}</div> : null;
}

// ---------------------------------------------------------------- the round

function printRound(r: Round, places: StockPlace[]) {
  const rows = r.stops.map((s) => `<tr><td style="font-size:18px">&#9744;</td><td><b>${esc(shelf(s.place, places))}</b></td><td>${s.qty} × ${esc(s.name)}<br><small>${esc([s.sku, s.batch].filter(Boolean).join(' · '))}</small></td><td>${s.lines.map((l) => `${l.qty} for ${esc(l.orderNumber)}, ${esc(l.customer)}`).join('<br>')}</td></tr>`).join('');
  printHtml(`<!doctype html><html><head><title>Picking round</title><style>body{font-family:Arial,sans-serif;padding:16px;color:#111}table{width:100%;border-collapse:collapse}td,th{border-bottom:1px solid #ccc;padding:8px;text-align:left;font-size:13px;vertical-align:top}</style></head><body><h1 style="font-size:20px">Picking round</h1><table><tr><th></th><th>Where</th><th>What</th><th>For</th></tr>${rows}</table></body></html>`);
}

export function PickRound({ d }: { d: Data }) {
  const ready = d.orders.filter((o) => (o.status === 'Ready for Picking' || o.status === 'Picked') && Array.isArray(o.items) && o.items.some((l: any) => l.status === 'Reserved')).sort((a, b) => String(a.recordedAt || '').localeCompare(String(b.recordedAt || '')));
  const [chosen, setChosen] = useState<string[]>([]), [round, setRound] = useState<Round | null>(null), [done, setDone] = useState<Set<string>>(new Set()), [saved, setSaved] = useState<Set<string>>(new Set()), [trouble, setTrouble] = useState<string[]>([]), [busy, setBusy] = useState(false);
  const picks = chosen.filter((id) => ready.some((o) => o.id === id));
  const start = () => { setRound(planRound(picks, d.orders, d.items, d.moves, d.places, today())); setDone(new Set()); setSaved(new Set()); setTrouble([]); };
  const got = async (key: string) => {
    setBusy(true);
    const next = new Set(done).add(key), lines = finishedLines(round!, next).filter((l) => !saved.has(`${l.orderId}|${l.lineId}`));
    try { const t = await saveRound(lines); setTrouble((x) => [...x, ...t]); setSaved(new Set([...saved, ...lines.map((l) => `${l.orderId}|${l.lineId}`)])); setDone(next); } catch (e) { setTrouble((x) => [...x, why(e)]); } finally { setBusy(false); }
  };
  if (!round) return <div className="space-y-3">
    <p className="text-xs text-slate-400">Choose several orders and walk round once. Biscuit CRM puts the shelves in order and says how many go to each order.</p>
    {!ready.length ? <p className={`${card} text-sm text-slate-400`}>No orders are ready to pick.</p> : <fieldset className={card}><legend className="sr-only">Orders to pick</legend>
      <label className="flex items-center gap-2 border-b border-slate-800 pb-2 text-sm font-bold"><input type="checkbox" checked={picks.length === ready.length} onChange={(e) => setChosen(e.target.checked ? ready.map((o) => o.id) : [])} /> All {ready.length}</label>
      <ul className="divide-y divide-slate-800">{ready.map((o) => <li key={o.id}><label className="flex items-center gap-2 py-2 text-sm"><input type="checkbox" checked={picks.includes(o.id)} onChange={(e) => setChosen(e.target.checked ? [...picks, o.id] : picks.filter((x) => x !== o.id))} /> <span className="flex-1">{o.orderNumber}, {o.customer}</span><span className="text-xs text-slate-400">{o.items.filter((l: any) => l.status === 'Reserved').length} to pick</span></label></li>)}</ul>
    </fieldset>}
    <button disabled={!picks.length} onClick={start} className={main}>Start a round{picks.length ? ` for ${picks.length}` : ''}</button>
  </div>;
  const left = round.stops.filter((s) => !done.has(s.key)).length, say = [...trouble, ...cancelledSince(round, saved, d.orders)];
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><p role="status" className="text-sm">{!round.stops.length ? 'Nothing on these can be picked in a round.' : left ? `${left} of ${round.stops.length} stops to go` : 'That’s everything. Pack them under Operations and dispatch.'}</p><span className="flex gap-2">{round.stops.length > 0 && <button onClick={() => printRound(round, d.places)} className={quiet}><Printer className="h-4 w-4" /> Print</button>}<button onClick={() => { if (done.size && left && !window.confirm('Leave this round? Lines you’ve finished stay picked. Anything you’ve only part picked needs picking again.')) return; setRound(null); setChosen([]); }} className={quiet}>{left ? 'Leave it' : 'Finish'}</button></span></div>
    {say.length > 0 && <ul role="alert" className="space-y-1 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-sm text-rose-200">{say.map((t, i) => <li key={i}>{t}</li>)}</ul>}
    <ol className="space-y-2">{round.stops.map((s) => { const got1 = done.has(s.key); return <li key={s.key} className={`${card} flex flex-wrap items-center gap-3 text-sm ${got1 ? 'opacity-60' : ''}`}>
      <span className="min-w-0 flex-1 basis-56"><b className="text-amber-300">{shelf(s.place, d.places)}</b><span className={`block text-base font-bold ${got1 ? 'line-through' : ''}`}>{s.qty} × {s.name}</span><span className="block text-xs text-slate-400">{[s.sku, s.batch && `batch ${s.batch}`, s.expires && `expires ${ukDate(s.expires)}`].filter(Boolean).join(' · ')}</span><span className="block text-xs text-slate-300">{s.lines.map((l) => `${l.qty} for ${l.orderNumber}`).join(', ')}</span></span>
      {got1 ? <span className="text-xs text-emerald-300">Got them</span> : <button disabled={busy} aria-label={`Got ${s.qty} ${s.name} from ${shelf(s.place, d.places)}`} onClick={() => got(s.key)} className={go}>Got them</button>}
    </li>; })}</ol>
    {round.left.length > 0 && <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-amber-200"><b>Not on this round:</b><ul>{round.left.map((l, i) => <li key={i}>{l.orderNumber}, {l.name}: {l.why}</li>)}</ul></div>}
  </div>;
}

// ---------------------------------------------------------------- sent back

export function SentBack({ d, by }: { d: Data; by: string }) {
  const sent = d.orders.filter((o) => o.status === 'Dispatched' && Array.isArray(o.items)).sort((a, b) => String(b.dispatchedAt || '').localeCompare(String(a.dispatchedAt || '')));
  const [find, setFind] = useState(''), [f, setF] = useState({ order: '', line: '', qty: '1', why: BACK_WHY[0] as string, note: '' }), [checking, setChecking] = useState<string | null>(null), [said, setSaid] = useState(''), [error, setError] = useState('');
  const hits = sent.filter((o) => `${o.orderNumber} ${o.customer}`.toLowerCase().includes(find.trim().toLowerCase())).slice(0, 50), order = hits.find((o) => o.id === f.order);
  const waiting = d.back.filter((g) => g.status === 'waiting').sort((a, b) => a.arrivedAt.localeCompare(b.arrivedAt)), past = d.back.filter((g) => g.status === 'done').sort((a, b) => String(b.checkedAt).localeCompare(String(a.checkedAt))), owed = waitingForCredit(d.orders);
  const act = async (x: () => Promise<string>) => { setSaid(''); setError(''); try { setSaid(await x()); return true; } catch (e) { setError(why(e)); return false; } };
  const book = async (e: React.FormEvent) => { e.preventDefault(); if (await act(async () => { const g = await bookBack({ orderId: f.order, lineId: f.line, qty: Number(f.qty), why: f.why, note: f.note, by }); return `Written down as ${g.number}. Look them over before they go back on a shelf.`; })) setF({ order: '', line: '', qty: '1', why: BACK_WHY[0], note: '' }); };
  return <div className="space-y-4">
    {said && <p role="status" className="text-sm text-emerald-300">{said}</p>}
    {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
    <form onSubmit={book} aria-label="Something’s come back" className={`${card} grid gap-3 sm:grid-cols-2`}><h2 className="font-bold sm:col-span-2">Something’s come back</h2>
      <label className={label}>Find the order<input className={input} placeholder="Order number or customer" value={find} onChange={(e) => { setFind(e.target.value); setF({ ...f, order: '', line: '' }); }} /></label>
      <label className={label}>Order<select required className={input} value={f.order} onChange={(e) => setF({ ...f, order: e.target.value, line: '' })}><option value="">Choose…</option>{hits.map((o) => <option key={o.id} value={o.id}>{o.orderNumber}, {o.customer}</option>)}</select></label>
      {order && <><label className={label}>What<select required className={input} value={f.line} onChange={(e) => setF({ ...f, line: e.target.value })}><option value="">Choose…</option>{order.items.map((l: any) => { const most = canComeBack(l, order, d.back); return <option key={l.id} value={l.id} disabled={!most}>{l.name} ({most ? `up to ${most}` : 'all back'})</option>; })}</select></label>
        <label className={label}>How many<input type="number" min="1" step="1" required className={input} value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} /></label>
        <label className={label}>Why<select className={input} value={f.why} onChange={(e) => setF({ ...f, why: e.target.value })}>{BACK_WHY.map((w) => <option key={w}>{w}</option>)}</select></label>
        <label className={label}>Note<input className={input} maxLength={300} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
        <div><button className={main}>Write it down</button></div></>}
    </form>
    <section aria-label="Waiting to be checked" className={card}><h2 className="font-bold">Waiting to be checked ({waiting.length})</h2><p className="text-xs text-slate-400">These aren’t in stock yet, so nobody can sell them.</p>
      <ul className="mt-2 divide-y divide-slate-800 text-sm">{waiting.map((g) => <li key={g.id} className="py-2"><div className="flex flex-wrap items-center gap-2"><span className="min-w-0 flex-1 basis-48"><b>{g.qty} × {g.name}</b><span className="block text-xs text-slate-400">{g.number} · {g.customer}, {g.orderNumber} · {g.why}{g.note ? `: ${g.note}` : ''}</span></span><button aria-expanded={checking === g.id} aria-label={`Check ${g.number}`} onClick={() => setChecking(checking === g.id ? null : g.id)} className={quiet}>Check</button><button aria-label={`${g.number} was a mistake`} onClick={() => { if (window.confirm('Take this off the list? Use it only if it was written down by mistake.')) act(async () => { await notBack(g.id); return 'Taken off the list.'; }); }} className={`${btn} text-slate-400 hover:text-rose-300`}>Mistake</button></div>
        {checking === g.id && <CheckForm g={g} d={d} by={by} act={act} onDone={() => setChecking(null)} />}</li>)}</ul>
    </section>
    {owed.length > 0 && <section aria-label="No credit note yet" className="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm text-amber-200"><h2 className="font-bold">Checked, with no credit note</h2><ul className="text-xs">{owed.map(({ order: o, line, qty }) => <li key={`${o.id}${line.id}`}>{qty} × {line.name}, {o.customer}, {o.orderNumber}</li>)}</ul><p className="mt-1 text-xs">If they’re owed money, Finance raises it under Credit control. The warehouse’s check doesn’t refund anybody.</p></section>}
    {past.length > 0 && <section aria-label="Checked" className={card}><h2 className="font-bold">Checked</h2><ul className="mt-2 divide-y divide-slate-800 text-xs text-slate-300">{past.slice(0, 30).map((g) => <li key={g.id} className="py-1.5">{ukDate((g.checkedAt || g.arrivedAt).slice(0, 10))}: {g.qty} × {g.name} from {g.customer}. {g.good} back in stock{g.rest ? `, ${g.qty - (g.good || 0)} ${REST[g.rest].toLowerCase()}` : ''}{g.found ? `. ${g.found}` : ''}</li>)}</ul></section>}
  </div>;
}

function CheckForm({ g, d, by, act, onDone }: { g: GoodsBack; d: Data; by: string; act: (x: () => Promise<string>) => Promise<boolean>; onDone: () => void }) {
  const item = d.items.find((i) => i.sku === g.sku), line = d.orders.find((o) => o.id === g.orderId)?.items?.find((l: any) => l.id === g.lineId), one = line?.picks?.length === 1 ? line.picks[0] : undefined;
  const [f, setF] = useState({ good: '', rest: '', found: '', place: '', batch: one?.batch ?? '' });
  const good = Number(f.good), some = f.good !== '' && good < g.qty;
  const save = async (e: React.FormEvent) => { e.preventDefault(); if (await act(async () => { const r = await checkBack(g.id, { good: f.good === '' ? NaN : good, rest: some ? (f.rest as keyof typeof REST) || undefined : undefined, found: f.found, place: f.place, batch: item?.tracks ? f.batch : undefined, by }); return `${r.good} back in stock. If they’re owed money, ask Finance for a credit note.`; })) onDone(); };
  return <form onSubmit={save} aria-label={`Check of ${g.number}`} className="mt-3 grid gap-3 border-t border-slate-800 pt-3 sm:grid-cols-2">
    <label className={label}>How many can be sold again<input type="number" min="0" max={g.qty} step="1" required className={input} value={f.good} onChange={(e) => setF({ ...f, good: e.target.value })} /></label>
    {some && <label className={label}>What’s happening to the others<select required className={input} value={f.rest} onChange={(e) => setF({ ...f, rest: e.target.value })}><option value="">Choose…</option>{Object.entries(REST).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>}
    {good > 0 && item && d.places.some((p) => !p.retired) && <label className={label}>Shelf (optional)<select className={input} value={f.place} onChange={(e) => setF({ ...f, place: e.target.value })}><option value="">Not on a shelf yet</option>{d.places.filter((p) => !p.retired).map((p) => <option key={p.id} value={p.id}>{placeName(p)}</option>)}</select></label>}
    {good > 0 && item?.tracks && <label className={label}>{item.tracks === 'serial' ? 'Serial number on it' : 'Batch number on them'}<input required className={input} value={f.batch} onChange={(e) => setF({ ...f, batch: e.target.value })} /></label>}
    <label className={label}>What you found<input className={input} maxLength={300} value={f.found} onChange={(e) => setF({ ...f, found: e.target.value })} /></label>
    <div className="flex items-end"><button className={go}>Save the check</button></div>
  </form>;
}
