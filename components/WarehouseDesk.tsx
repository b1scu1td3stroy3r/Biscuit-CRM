'use client';

// The warehouse: scan something to see where it is, put it away, move or count
// it. Batches, expiry dates and recalls. Shelves, and labels for them.

import React, { useEffect, useRef, useState } from 'react';
import { liveQuery } from 'dexie';
import { Camera, Plus, Printer, ScanLine, X } from 'lucide-react';
import { db, InventoryItem } from '../packages/storage/src/db';
import { addDays, ukDate } from '../packages/storage/src/invoicing';
import { available, StockMovement } from '../packages/storage/src/stock';
import { barcodeSvg, batchKey, code128, expiring, findScan, Held, holdings, lessPicks, loose, movesOf, placeName, readScan, Scan, StockPart, StockPlace, suggest, trace } from '../packages/storage/src/warehouse';
import { Make, wentInto } from '../packages/storage/src/making';
import { countAt, moveTo, retirePlace, savePlace, setBarcode } from '../packages/storage/src/warehouseStore';
import { printHtml } from '../lib/printWindow';
import BarcodeCamera from './BarcodeCamera';
import type { GoodsBack } from '../packages/storage/src/goodsBack';
import { ItemModal } from './StockControl';
import { PickRound, PickShelf, SentBack, Suggested, ToDo } from './WarehouseRounds';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
const main = `${btn} bg-amber-500 text-slate-950 hover:bg-amber-400`;
const go = `${btn} bg-emerald-500 text-slate-950`;
const label = 'block space-y-1 text-xs text-slate-300';
const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
const today = () => new Date().toLocaleDateString('sv-SE');
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const REASONS = ['Stock count', 'Damaged', 'Out of date', 'Lost or stolen', 'Found', 'Used internally', 'Correction'];
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function printLabels(rows: { code: string; big: string; small?: string }[]) {
  printHtml(`<!doctype html><html><head><title>Labels</title><style>@page{margin:10mm}body{font-family:Arial,sans-serif;margin:0;display:grid;grid-template-columns:repeat(2,1fr);gap:6mm}div{border:1px dashed #999;padding:5mm;break-inside:avoid;text-align:center}svg{width:100%;height:18mm}b{display:block;font-size:16pt;margin-bottom:2mm;overflow-wrap:anywhere}span{font-size:9pt}</style></head><body>${rows.map((r) => `<div><b>${esc(r.big)}</b>${barcodeSvg(r.code)}<span>${esc(r.code)}${r.small ? `<br>${esc(r.small)}` : ''}</span></div>`).join('')}</body></html>`);
}

/** A USB or Bluetooth scanner types the number and presses Enter, so this works with one, a camera, or a keyboard. */
export function ScanBox({ onScan, hint, auto }: { onScan: (s: Scan) => void; hint: string; auto?: boolean }) {
  const [text, setText] = useState(''), [camera, setCamera] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  const send = (t: string) => { if (t.trim()) onScan(readScan(t)); setText(''); };
  return (
    <form onSubmit={(e) => { e.preventDefault(); send(text); }} className="flex gap-2">
      <input ref={box} autoFocus={auto} aria-label={hint} placeholder={hint} autoComplete="off" className={input} value={text} onChange={(e) => setText(e.target.value)} />
      <button className={quiet}>Find</button>
      <button type="button" onClick={() => setCamera(true)} className={main}><Camera className="h-4 w-4" /> Camera</button>
      {camera && <BarcodeCamera onClose={() => setCamera(false)} onRead={(t) => { setCamera(false); send(t); }} />}
    </form>
  );
}

export interface Data { items: InventoryItem[]; moves: StockMovement[]; places: StockPlace[]; orders: any[]; pos: any[]; back: GoodsBack[]; jobs: { number?: string; customerName?: string }[]; makes: Make[] }
function useWarehouse(): Data | null | 'error' {
  const [d, setD] = useState<Data | null | 'error'>(null);
  useEffect(() => {
    const s = liveQuery(async () => {
      const [items, moves, places, orders, jobs, makes, pos, back] = await Promise.all([db.inventory.toArray(), db.stockMovements.toArray(), db.stockPlaces.toArray(), db.table('dispatchOrders').toArray(), db.jobs.toArray(), db.makes.toArray(), db.table('purchaseOrders').toArray(), db.goodsBack.toArray()]);
      return { items, moves, orders, jobs, makes, pos, back, places: places.filter((p) => typeof p.name === 'string' && typeof p.site === 'string' && typeof p.barcode === 'string').sort((a, b) => placeName(a).localeCompare(placeName(b), undefined, { numeric: true })) };
    }).subscribe({ next: setD, error: () => setD('error') });
    return () => s.unsubscribe();
  }, []);
  return d;
}
const spot = (h: Pick<Held, 'place' | 'batch'>, d: Data, i: InventoryItem) => [h.place ? placeName(d.places.find((p) => p.id === h.place)) : 'Not on a shelf', h.batch && `${i.tracks === 'serial' ? 'serial' : 'batch'} ${h.batch}`].filter(Boolean).join(' · ');

type Tab = 'scan' | 'todo' | 'round' | 'back' | 'batches' | 'places';
export default function WarehouseDesk({ by }: { by: string }) {
  const d = useWarehouse();
  const [tab, setTab] = useState<Tab>('scan');
  if (d === 'error') return <p role="alert" className="text-sm text-rose-300">The warehouse couldn’t be loaded. Reload the page to try again.</p>;
  if (!d) return <p className="text-sm text-slate-400">Loading the warehouse…</p>;
  const soon = expiring(d.items, d.moves, today(), addDays(today(), 30)).length, waiting = d.back.filter((g) => g.status === 'waiting').length;
  return (
    <section aria-label="Warehouse" className="max-w-4xl space-y-4">
      <div><h1 className="text-xl font-bold">Warehouse</h1><p className="text-xs text-slate-400">Where everything is, and which batch it came from.</p></div>
      <div className="flex flex-wrap gap-x-4 border-b border-slate-800 text-sm">
        {([['scan', 'Find, move and count'], ['todo', 'To do'], ['round', 'Pick a round'], ['back', `Sent back${waiting ? ` (${waiting})` : ''}`], ['batches', `Batches and dates${soon ? ` (${soon})` : ''}`], ['places', 'Shelves']] as [Tab, string][]).map(([k, l]) => <button key={k} aria-pressed={tab === k} onClick={() => setTab(k)} className={`-mb-px border-b-2 px-1 py-2 ${tab === k ? 'border-amber-400 text-white' : 'border-transparent text-slate-400'}`}>{l}</button>)}
      </div>
      {tab === 'scan' && <Find d={d} by={by} onPlaces={() => setTab('places')} />}
      {tab === 'todo' && <ToDo d={d} by={by} />}
      {tab === 'round' && <PickRound d={d} />}
      {tab === 'back' && <SentBack d={d} by={by} />}
      {tab === 'batches' && <Batches d={d} />}
      {tab === 'places' && <Places d={d} />}
    </section>
  );
}

function Find({ d, by, onPlaces }: { d: Data; by: string; onPlaces: () => void }) {
  const [on, setOn] = useState<{ item?: string; place?: string; scan?: Scan } | null>(null);
  const [act, setAct] = useState<{ kind: 'move' | 'count'; from: Held | 'loose' } | null>(null);
  const [to, setTo] = useState('');
  const [said, setSaid] = useState(''), [error, setError] = useState('');
  const answer = useRef<HTMLDivElement>(null);
  // On a phone the answer can be under the menu at the bottom, which looks as if nothing was found.
  useEffect(() => {
    const e = answer.current;
    if (on && e && e.getBoundingClientRect().top > window.innerHeight - 260) e.scrollIntoView({ block: 'center' });
  }, [on]);
  const pick = (s: Scan) => {
    setSaid(''); setError('');
    const hit = findScan(s, d.items, d.places);
    // Halfway through a move, scanning a shelf says where it's going.
    if (act?.kind === 'move' && hit.place) { setTo(hit.place.id); return; }
    setAct(null); setTo('');
    setOn({ item: hit.item?.sku, place: hit.place?.id, scan: s });
  };
  const item = on?.item ? d.items.find((i) => i.sku === on.item) : undefined, place = d.places.find((p) => p.id === on?.place), shelves = d.places.filter((p) => !p.retired);
  const held = item ? holdings(movesOf(item, d.moves)) : [], spare = item ? loose(item.onHand, held) : 0;
  const start = (kind: 'move' | 'count', from: Held | 'loose') => { setAct({ kind, from }); setTo(''); setSaid(''); setError(''); };
  const done = (t: string) => { setAct(null); setSaid(t); };
  return (
    <div className="space-y-4">
      <ScanBox auto onScan={pick} hint="Scan or type a barcode, SKU or shelf" />
      <select aria-label="Or choose an item" value={item?.sku ?? ''} onChange={(e) => pick(readScan(e.target.value))} className={`${input} max-w-sm`}><option value="">Or choose an item…</option>{[...d.items].sort((a, b) => a.name.localeCompare(b.name)).map((i) => <option key={i.id} value={i.sku}>{i.name} ({i.sku})</option>)}</select>
      {said && <p role="status" className="text-sm text-emerald-300">{said}</p>}
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <div ref={answer} className="space-y-4 empty:hidden">
      {on && !item && !place && <Unknown scan={on.scan!} d={d} onDone={(sku, t) => { setOn({ item: sku, scan: on.scan }); setSaid(t); }} />}
      {place && <div className={card}><h2 className="font-bold">{placeName(place)}</h2><ul className="mt-2 divide-y divide-slate-800 text-sm">{d.items.flatMap((i) => holdings(movesOf(i, d.moves)).filter((h) => h.place === place.id).map((h) => <li key={`${i.id}${h.batch}`}><button onClick={() => setOn({ item: i.sku })} className="flex w-full justify-between gap-3 py-2 text-left hover:text-amber-300"><span>{i.name}{h.batch ? <span className="text-xs text-slate-400"> · {h.batch}</span> : ''}</span><b className={h.qty < 0 ? 'text-rose-300' : ''}>{h.qty}</b></button></li>))}</ul></div>}
      {item && <div className={`${card} space-y-3`}>
        <div className="flex flex-wrap items-start justify-between gap-2"><div><h2 className="font-bold">{item.name}</h2><p className="font-mono text-xs text-slate-400">{item.sku}{item.barcode ? ` · ${item.barcode}` : ''}</p></div><p className="text-sm"><b>{item.onHand}</b> in stock, <b>{available(item)}</b> free</p></div>
        {on?.scan?.batch || on?.scan?.serial ? <p className="text-xs text-slate-300">The barcode says {on.scan.serial ? `serial ${on.scan.serial}` : `batch ${on.scan.batch}`}{on.scan.expires ? `, best before or expires ${ukDate(on.scan.expires)}` : ''}.{on.scan.unsure ? ' Check that against the box: it may have run into another number.' : ''}</p> : null}
        <ul className="divide-y divide-slate-800 text-sm">
          {held.map((h) => <li key={`${h.place}${h.batch}`} className="flex flex-wrap items-center gap-2 py-2"><span className="min-w-0 flex-1 basis-48">{spot(h, d, item)}{h.expires && <span className={`block text-xs ${h.expires < today() ? 'text-rose-300' : 'text-slate-400'}`}>{h.expires < today() ? 'Expired' : 'Expires'} {ukDate(h.expires)}</span>}{h.qty < 0 && <span className="block text-xs text-rose-300">More was taken than was recorded here. Count it.</span>}</span><b className={h.qty < 0 ? 'text-rose-300' : ''}>{h.qty}</b>{h.qty > 0 && shelves.length > 0 && <button onClick={() => start('move', h)} className={quiet}>Move</button>}<button onClick={() => start('count', h)} className={quiet}>Count</button></li>)}
          {spare !== 0 && <li className="flex flex-wrap items-center gap-2 py-2"><span className="min-w-0 flex-1 basis-48 text-slate-300">{spare > 0 ? 'Not put away' : `More here than in stock: used without saying which ${item.tracks === 'serial' ? 'serial number' : item.tracks ? 'batch' : 'shelf'}, or put away twice. Count them.`}</span><b className={spare < 0 ? 'text-amber-300' : ''}>{Math.abs(spare)}</b>{spare > 0 && (shelves.length ? <button onClick={() => start('move', 'loose')} className={main}>Put away</button> : <button onClick={onPlaces} className={quiet}>Add a shelf first</button>)}{spare > 0 && <button onClick={() => start('count', { qty: spare })} className={quiet}>Count</button>}</li>}
          {/* Batches and serial numbers are given when it's put away, so those aren't counted straight onto a shelf. */}
          {!held.length && !spare && <li className="flex items-center gap-2 py-2"><span className="flex-1 text-slate-400">None in stock.</span><button onClick={() => start('count', { qty: 0, place: item.tracks || !shelves.some((p) => p.id === item.pickPlace) ? undefined : item.pickPlace })} className={quiet}>Count</button></li>}
        </ul>
        {!act && <PickShelf key={item.id} item={item} places={d.places} />}
        {act?.kind === 'move' && <Move key={JSON.stringify(act.from)} d={d} item={item} from={act.from} most={act.from === 'loose' ? spare : act.from.qty} shelves={shelves} to={to} setTo={setTo} scan={on?.scan} by={by} onScan={(s) => { const hit = findScan(s, d.items, d.places); setError(''); if (hit.place) setTo(hit.place.id); else setError(hit.item ? `That’s ${hit.item.name}, not a shelf.` : `No shelf here has ${s.text}. Choose it from the list, or add it under Shelves.`); }} onClose={() => setAct(null)} onDone={done} />}
        {act?.kind === 'count' && act.from !== 'loose' && <Count key={JSON.stringify(act.from)} item={item} at={act.from} where={act.from.place || act.from.batch ? spot(act.from, d, item) : 'what isn’t on a shelf'} by={by} onClose={() => setAct(null)} onDone={done} />}
      </div>}
      </div>
    </div>
  );
}

function Unknown({ scan, d, onDone }: { scan: Scan; d: Data; onDone: (sku: string, said: string) => void }) {
  const [error, setError] = useState(''), [adding, setAdding] = useState(false);
  // As it's printed, unless it's a long one with a batch in it too.
  const code = scan.gtin && scan.text.length > 14 ? scan.gtin : scan.text;
  return (
    <div className={`${card} space-y-2 text-sm`}><p role="status">That’s <b className="break-all font-mono">{code}</b>, and {d.items.length ? 'none of your items has it yet' : 'you haven’t got any stock items yet'}.</p>
      <button type="button" onClick={() => setAdding(true)} className={main}><Plus className="h-4 w-4" /> Add it as a new item</button>
      {d.items.length > 0 && <label className={label}>Or if it’s one you’ve got, choose it and Biscuit CRM will remember the barcode<select className={input} value="" onChange={async (e) => { const i = d.items.find((x) => String(x.id) === e.target.value); if (!i) return; if (i.barcode && !window.confirm(`${i.name} has the barcode ${i.barcode}. Replace it?`)) return; try { await setBarcode(i.id!, code); onDone(i.sku, 'Barcode saved. Scanning it finds this from now on.'); } catch (x) { setError(why(x)); } }}><option value="">Choose…</option>{[...d.items].sort((a, b) => a.name.localeCompare(b.name)).map((i) => <option key={i.id} value={i.id}>{i.name} ({i.sku})</option>)}</select></label>}
      {error && <p role="alert" className="text-rose-300">{error}</p>}
      {/* The barcode does as the SKU too, for anyone who hasn't got their own. They can change it. */}
      {adding && <ItemModal item={{ sku: code, name: '', category: 'General', barcode: code }} onClose={() => setAdding(false)} onSaved={(t, sku) => { setAdding(false); onDone(sku, `${t} Scanning it finds this from now on.`); }} />}
    </div>
  );
}

function Move({ d, item, from, most, shelves, to, setTo, scan, by, onScan, onClose, onDone }: { d: Data; item: InventoryItem; from: Held | 'loose'; most: number; shelves: StockPlace[]; to: string; setTo: (s: string) => void; scan?: Scan; by: string; onScan: (s: Scan) => void; onClose: () => void; onDone: (t: string) => void }) {
  const serial = item.tracks === 'serial';
  const [qty, setQty] = useState(String(serial ? 1 : most)), [batch, setBatch] = useState((serial ? scan?.serial : scan?.batch) ?? ''), [expires, setExpires] = useState(scan?.expires ?? ''), [error, setError] = useState('');
  const save = async () => { try { await moveTo({ sku: item.sku, from, to, qty: Number(qty), batch, expires: expires || undefined, by }); onDone(`${qty} × ${item.name} is now at ${placeName(shelves.find((s) => s.id === to))}.`); } catch (e) { setError(why(e)); } };
  return (
    <div role="group" aria-label="Move stock" className="space-y-3 border-t border-slate-800 pt-3">
      <ScanBox onScan={onScan} hint="Scan the shelf it’s going to" />
      {from === 'loose' && <Suggested item={item} d={d} batch={batch} onPick={setTo} />}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={label}>How many (up to {most})<input type="number" min="1" max={most} disabled={serial} className={input} value={qty} onChange={(e) => setQty(e.target.value)} /></label>
        <label className={label}>To<select className={input} value={to} onChange={(e) => setTo(e.target.value)}><option value="">Choose…</option>{shelves.filter((s) => from === 'loose' || s.id !== from.place).map((s) => <option key={s.id} value={s.id}>{placeName(s)}</option>)}</select></label>
        {from === 'loose' && item.tracks && <><label className={label}>{serial ? 'Serial number' : 'Batch number'}<input className={input} value={batch} onChange={(e) => setBatch(e.target.value)} /></label><label className={label}>Expires (optional)<input type="date" className={input} value={expires} onChange={(e) => setExpires(e.target.value)} /></label></>}
      </div>
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <div className="flex gap-2"><button onClick={save} className={go}>{from === 'loose' ? 'Put away' : 'Move'}</button><button onClick={onClose} className={quiet}>Cancel</button></div>
    </div>
  );
}

function Count({ item, at, where, by, onClose, onDone }: { item: InventoryItem; at: Held; where: string; by: string; onClose: () => void; onDone: (t: string) => void }) {
  const [n, setN] = useState(''), [reason, setReason] = useState(REASONS[0]), [error, setError] = useState('');
  return (
    <form onSubmit={async (e) => { e.preventDefault(); try { const x = await countAt({ sku: item.sku, at, counted: Number(n), reason, by }); onDone(x ? `${item.name}: ${x > 0 ? '+' : ''}${x}, now ${n} there.` : 'That matches, so nothing changed.'); } catch (x) { setError(why(x)); } }} aria-label="Count" className="space-y-3 border-t border-slate-800 pt-3">
      <p className="text-sm">Counting {where}</p>
      <div className="grid gap-3 sm:grid-cols-2"><label className={label}>How many are there<input type="number" min="0" step="1" required className={input} value={n} onChange={(e) => setN(e.target.value)} /></label><label className={label}>Why, if it’s different<select className={input} value={reason} onChange={(e) => setReason(e.target.value)}>{REASONS.map((r) => <option key={r}>{r}</option>)}</select></label></div>
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <div className="flex gap-2"><button className={go}>Save the count</button><button type="button" onClick={onClose} className={quiet}>Cancel</button></div>
    </form>
  );
}

function Batches({ d }: { d: Data }) {
  const t = today(), [days, setDays] = useState(30), [find, setFind] = useState('');
  const soon = expiring(d.items, d.moves, t, addDays(t, days)), key = batchKey(find);
  const hits = key ? d.items.map((i) => { const own = movesOf(i, d.moves); return { i, steps: trace(own, key), left: holdings(own).filter((h) => h.batch === key) }; }).filter((h) => h.steps.length) : [];
  const who = (ref?: string) => d.orders.find((o) => o.orderNumber === ref)?.customer || d.jobs.find((j) => j.number && j.number === ref)?.customerName;
  const WHAT = { in: 'Came in', out: 'Went out', back: 'Came back', adjusted: 'Count changed' };
  return (
    <div className="space-y-4">
      <div className={`${card} space-y-3`}>
        <h2 className="font-bold">Follow a batch or serial number</h2>
        <ScanBox hint="Scan or type it" onScan={(s) => setFind(s.serial ?? s.batch ?? s.text)} />
        {key && !hits.length && <p className="text-sm text-slate-400">Nothing has {key}.</p>}
        {hits.map(({ i, steps, left }) => {
          const out = [...new Set(steps.filter((s) => s.what === 'out').map((s) => who(s.ref)).filter(Boolean))];
          return (
            <div key={i.id} className="space-y-2 border-t border-slate-800 pt-3 text-sm">
              <p><b>{i.name}</b>, {key}. {left.length ? `Still here: ${left.map((h) => `${h.qty} at ${h.place ? placeName(d.places.find((p) => p.id === h.place)) : 'no shelf'}`).join(', ')}.` : 'None left in stock.'}</p>
              {out.length > 0 && <p className="rounded-lg bg-amber-500/10 p-2 text-amber-200">Who had it: {out.join(', ')}</p>}
              {wentInto(d.makes, i.sku, key).map((w) => <p key={w.number} className="rounded-lg bg-amber-500/10 p-2 text-amber-200">Went into {w.good} × {w.name} ({w.number}). {w.batches.length ? <>Follow {w.batches.map((b) => <button key={b} onClick={() => setFind(b)} className="mr-2 font-bold underline">{b}</button>)} to see who had them.</> : 'They have no batch number, so check everyone who’s had one since.'}</p>)}
              <ul className="divide-y divide-slate-800 text-xs">{steps.map((s, n) => <li key={n} className="flex flex-wrap justify-between gap-2 py-1.5"><span>{WHAT[s.what]}{s.ref ? `, ${s.ref}` : ''}{who(s.ref) ? `, ${who(s.ref)}` : ''}{s.note ? <span className="text-slate-400"> · {s.note}</span> : ''}</span><span className="text-slate-400">{s.qty > 0 ? '+' : ''}{s.qty} on {ukDate(s.at.slice(0, 10))}</span></li>)}</ul>
            </div>
          );
        })}
        <p className="text-xs text-slate-400">Only shows what was recorded. If stock went out without anyone saying which batch, the item says so under Find, move and count.</p>
      </div>
      <div className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-bold">Expired, or about to</h2><select aria-label="How far ahead" value={days} onChange={(e) => setDays(Number(e.target.value))} className={`${input} !w-auto`}><option value={7}>In a week</option><option value={30}>In 30 days</option><option value={90}>In 90 days</option></select></div>
        {soon.length ? <ul className="mt-2 divide-y divide-slate-800 text-sm">{soon.map((e) => <li key={e.sku + e.batch}><button onClick={() => setFind(e.batch)} className="flex w-full flex-wrap justify-between gap-2 py-2 text-left hover:text-amber-300"><span>{e.qty} × {e.name} <span className="text-xs text-slate-400">{e.batch}</span></span><span className={e.expired ? 'text-rose-300' : 'text-amber-300'}>{e.expired ? 'Expired' : 'Expires'} {ukDate(e.expires)}</span></button></li>)}</ul> : <p className="mt-2 text-sm text-slate-400">Nothing with an expiry date in that time.</p>}
      </div>
    </div>
  );
}

function Places({ d }: { d: Data }) {
  const shelves = d.places.filter((p) => !p.retired), sites = [...new Set(shelves.map((p) => p.site))];
  const [site, setSite] = useState(sites[0] ?? ''), [name, setName] = useState(''), [error, setError] = useState('');
  const count = new Map<string, number>();
  for (const i of d.items) for (const h of holdings(movesOf(i, d.moves))) if (h.place) count.set(h.place, (count.get(h.place) ?? 0) + h.qty);
  const labelled = d.items.filter((i) => code128(i.barcode || i.sku));
  return (
    <div className="space-y-4">
      <form onSubmit={async (e) => { e.preventDefault(); try { await savePlace({ site, name }); setName(''); setError(''); } catch (x) { setError(why(x)); } }} aria-label="Add a shelf" className={`${card} grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]`}>
        <label className={label}>Building, van or shop<input list="sites" className={input} placeholder="Main warehouse" value={site} onChange={(e) => setSite(e.target.value)} /></label><datalist id="sites">{sites.map((s) => <option key={s} value={s} />)}</datalist>
        <label className={label}>Shelf or bay<input className={input} placeholder="A1" value={name} onChange={(e) => setName(e.target.value)} /></label>
        <button className={main}>Add shelf</button>
        {error && <p role="alert" className="text-sm text-rose-300 sm:col-span-3">{error}</p>}
      </form>
      {sites.map((s) => { const here = shelves.filter((p) => p.site === s); return (
        <div key={s} className={card}><div className="flex items-center justify-between gap-2"><h2 className="font-bold">{s} <span className="text-xs font-normal text-slate-400">{here.reduce((t, p) => t + (count.get(p.id) ?? 0), 0)} items</span></h2><button onClick={() => printLabels(here.map((p) => ({ code: p.barcode, big: p.name, small: p.site })))} className={quiet}><Printer className="h-4 w-4" /> Print labels</button></div>
          <ul className="mt-2 divide-y divide-slate-800 text-sm">{here.map((p) => <li key={p.id} className="flex items-center justify-between gap-2 py-2"><span>{p.name} <span className="font-mono text-xs text-slate-400">{p.barcode}</span></span><span className="flex items-center gap-2">{count.get(p.id) ?? 0}<button aria-label={`Stop using ${placeName(p)}`} onClick={() => retirePlace(p.id).then(() => setError(''), (x) => setError(why(x)))} className="p-1 text-slate-400 hover:text-rose-300"><X className="h-4 w-4" /></button></span></li>)}</ul>
        </div>
      ); })}
      {!shelves.length && <p className={`${card} text-sm text-slate-400`}>No shelves yet. One is enough to start: a van, a cupboard or a bay. Then print its label and stick it on.</p>}
      {labelled.length > 0 && <button onClick={() => printLabels(labelled.map((i) => ({ code: i.barcode || i.sku, big: i.name, small: i.barcode ? i.sku : undefined })))} className={quiet}><Printer className="h-4 w-4" /> Print a label for every item</button>}
    </div>
  );
}

/** Choosing which batches and shelves an order line is taken from. */
export function PickStock({ sku, need, orderId, lineId, onPicked, onClose }: { sku: string; need: number; orderId: string; lineId: string; onPicked: (parts: StockPart[]) => void; onClose: () => void }) {
  const d = useWarehouse();
  const [got, setGot] = useState<Record<string, string> | null>(null), [error, setError] = useState('');
  const item = d && d !== 'error' ? d.items.find((i) => i.sku === sku) : undefined;
  if (d === 'error' || (d && !item)) return null;
  if (!d || !item) return null;
  const others: StockPart[] = d.orders.filter((o) => o.status !== 'Dispatched' && o.status !== 'Cancelled').flatMap((o) => (o.items || []).filter((l: any) => l.sku === sku && !(o.id === orderId && l.id === lineId)).flatMap((l: any) => l.picks || []));
  const all = holdings(movesOf(item, d.moves)), held = lessPicks(all, others), spare = Math.max(0, loose(item.onHand, all)), t = today();
  const key = (h: Pick<Held, 'place' | 'batch'>) => JSON.stringify([h.place ?? '', h.batch ?? '']);
  const start = () => { const s = suggest(held, spare, need, t, item.tracks, item.pickPlace); return Object.fromEntries([...s.parts.map((p) => [key(p), String(p.qty)]), ['loose', String(s.fromLoose)]]) as Record<string, string>; };
  // Serial numbers start empty: the one in your hand is the one that counts.
  const now = got ?? (item.tracks === 'serial' ? {} : start());
  const total = Object.values(now).reduce((x, v) => x + (Number(v) || 0), 0);
  const set = (k: string, v: string) => { setGot({ ...now, [k]: v }); setError(''); };
  const scan = (s: Scan) => {
    const hit = findScan(s, d.items, d.places), b = s.serial ?? s.batch;
    if (hit.item && hit.item.sku !== sku) { setError(`That’s ${hit.item.name}, not ${item.name}. Put it back.`); return; }
    const h = held.find((x) => (b ?? (hit.item || hit.place ? undefined : batchKey(s.text))) === x.batch && (!hit.place || hit.place.id === x.place)) ?? (hit.place ? held.find((x) => x.place === hit.place!.id) : undefined);
    if (!h) { setError(hit.item ? `That’s the right item.${item.tracks && !b ? ` Now scan or choose its ${item.tracks === 'serial' ? 'serial number' : 'batch'}.` : b ? ` But ${b} isn’t recorded as being in stock.` : ''}` : 'That isn’t this item, or where it’s kept.'); return; }
    if (h.expires && h.expires < t) { setError(`${h.batch} expired on ${ukDate(h.expires)}.`); return; }
    const n = (Number(now[key(h)]) || 0) + 1;
    if (item.tracks === 'serial' && n > 1) { setError(`${h.batch} is already picked.`); return; }
    set(key(h), String(Math.min(h.qty, n)));
  };
  const save = () => {
    const parts = held.flatMap((h) => { const q = Number(now[key(h)]) || 0; return q ? [{ place: h.place, batch: h.batch, expires: h.expires, qty: q }] : []; });
    const over = parts.find((p) => !Number.isInteger(p.qty) || p.qty < 0 || p.qty > held.find((h) => key(h) === key(p))!.qty);
    if (over || (Number(now.loose) || 0) > spare || (Number(now.loose) || 0) < 0) return setError('That’s more than there are in one of those.');
    if (total !== need) return setError(`That’s ${total}. The order needs ${need}.`);
    onPicked(parts);
  };
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/80 p-4" role="dialog" aria-modal="true" aria-label={`Pick ${item.name}`}>
      <div className="mt-8 w-full max-w-lg space-y-3 rounded-2xl border border-slate-700 bg-slate-900 p-5 text-slate-100">
        <div className="flex items-start justify-between"><h2 className="font-bold">Pick {need} × {item.name}</h2><button onClick={onClose} aria-label="Close"><X className="h-5 w-5 text-slate-400" /></button></div>
        <ScanBox auto onScan={scan} hint="Scan to check it’s the right one" />
        <ul className="divide-y divide-slate-800 text-sm">
          {[...held].sort((a, b) => (a.expires ?? '9').localeCompare(b.expires ?? '9')).map((h) => { const gone = !!h.expires && h.expires < t; return <li key={key(h)} className={`flex items-center gap-3 py-2 ${gone ? 'opacity-60' : ''}`}><span className="flex-1">{spot(h, d, item)}<span className={`block text-xs ${gone ? 'text-rose-300' : 'text-slate-400'}`}>{h.qty} there{h.expires ? `, ${gone ? 'expired' : 'expires'} ${ukDate(h.expires)}` : ''}</span></span><input aria-label={`How many from ${spot(h, d, item)}`} type="number" min="0" max={h.qty} disabled={gone} className={`${input} !w-20`} value={now[key(h)] ?? ''} onChange={(e) => set(key(h), e.target.value)} /></li>; })}
          {spare > 0 && <li className="flex items-center gap-3 py-2"><span className="flex-1">Not put away<span className="block text-xs text-slate-400">{spare} there{item.tracks ? ', with no batch or serial recorded' : ''}</span></span><input aria-label="How many that aren’t put away" type="number" min="0" max={spare} className={`${input} !w-20`} value={now.loose ?? ''} onChange={(e) => set('loose', e.target.value)} /></li>}
        </ul>
        {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
        <div className="flex items-center gap-2"><button onClick={save} className={go}><ScanLine className="h-4 w-4" /> Picked {total} of {need}</button><button onClick={onClose} className={quiet}>Cancel</button></div>
      </div>
    </div>
  );
}
