'use client';

// Stock, goods in, and the supplier invoice check (three-way match), all on
// the stock engine: every count change is a recorded movement.

import { dayHere, locale, TaxWord, taxWord } from '../packages/storage/src/country';
import { useCosts } from './useCosts';
import React, { useEffect, useMemo, useState } from 'react';
import { tillVat } from '../packages/storage/src/till';
import { liveQuery } from 'dexie';
import { AlertTriangle, ClipboardCheck, History, PackagePlus, Plus, ShieldCheck, X } from 'lucide-react';
import { db, InventoryItem } from '../packages/storage/src/db';
import { POLike, StockMovement, available, canPay, needsReorder, normaliseSku, poLines, suggestedOrderQty, threeWayMatch } from '../packages/storage/src/stock';
import { approveSupplierInvoice, CardPaymentMissing, countStock, findItem, moveStock, receiveGoods, recordSupplierInvoice } from '../packages/storage/src/stockStore';
import { placeName, readScan, StockPart, StockPlace } from '../packages/storage/src/warehouse';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { currentVatBasis } from '../packages/storage/src/invoiceStore';
import { Drafts, draftsOf, OwnInputs, readDrafts, useOwnFields, useWorked, WorkedList } from './OwnFields';
import { LockedDetails } from './LockedDetails';
import { KeptHint, useKept } from './KeptDetails';
import { BoardItems } from './BoardItems';
import { useOpenRecord } from './openRecord';
import { saveOwn } from '../packages/storage/src/ownFieldStore';
import DeliveryChecks from './DeliveryChecks';
import { setDueBy } from '../packages/storage/src/faults';
import type { QualityCheck } from '../packages/storage/src/qualityChecks';
import { nextPONumber } from '../packages/storage/src/purchaseNumbers';
import { home, homeUnit, ukTax } from '../packages/storage/src/homeCurrency';

const btn = 'px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition disabled:opacity-40 disabled:cursor-not-allowed';
const input = 'w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-hidden focus:border-indigo-400';
const gbp = (n: number) => (Number(n) || 0).toLocaleString(locale(), { style: 'currency', currency: home() });
const MOVE_LABEL: Record<string, string> = { goods_in: 'Goods in', reserve: 'Reserved', release: 'Released', dispatch: 'Dispatched', adjust: 'Count adjustment', return: 'Return', opening: 'Opening stock', transfer: 'Moved', used: 'Used to make something', made: 'Made here' };
const TRACKS = { '': 'Just how many there are', batch: 'By batch, with expiry dates', serial: 'By serial number' } as const;

export default function StockControl({ currentUser, openReceivePoId, onDone }: { currentUser: string; openReceivePoId?: string | null; onDone?: () => void }) {
  const [items, setItems] = useState<InventoryItem[] | null>(null);
  const [pos, setPos] = useState<any[]>([]);
  const [checks, setChecks] = useState<QualityCheck[]>([]);
  const [tab, setTab] = useState<'stock' | 'goodsin' | 'checks' | 'invoices'>(openReceivePoId ? 'goodsin' : 'stock');
  const [editing, setEditing] = useState<Partial<InventoryItem> | null>(null);
  const [history, setHistory] = useState<InventoryItem | null>(null);
  const [counting, setCounting] = useState<InventoryItem | null>(null);
  const [receiving, setReceiving] = useState<any | null>(null);
  const [invoicing, setInvoicing] = useState<any | null>(null);
  const [q, setQ] = useState('');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    const a = liveQuery(() => db.inventory.toArray()).subscribe({ next: setItems, error: () => setItems([]) });
    const b = liveQuery(() => db.table('purchaseOrders').toArray()).subscribe({ next: setPos, error: () => {} });
    const c = liveQuery(() => db.qualityChecks.toArray()).subscribe({ next: setChecks, error: () => {} });
    return () => { a.unsubscribe(); b.unsubscribe(); c.unsubscribe(); };
  }, []);
  useEffect(() => {
    if (openReceivePoId && pos.length) {
      const po = pos.find(p => p.id === openReceivePoId);
      if (po) { setTab('goodsin'); setReceiving(po); }
    }
  }, [openReceivePoId, pos]);

  useOpenRecord('stock', (id) => { setTab('stock'); void db.inventory.get(Number(id)).then((i) => i && setEditing(i)); });

  const costs = useCosts();
  const say = (kind: 'ok' | 'error', text: string) => setMsg({ kind, text });
  const low = (items || []).filter(i => needsReorder({ ...i, sku: i.sku, name: i.name }));
  const openPOs = pos.filter(p => ['Approved', 'Sent', 'Part received'].includes(p.status));
  const toCheck = pos.filter(p => (p.status === 'Received' || p.status === 'Part received') && !p.supplierInvoice?.approvedAt);
  const shown = (items || []).filter(i => `${i.sku} ${i.name} ${i.binLocation} ${i.category}`.toLowerCase().includes(q.toLowerCase())).sort((a, b) => a.name.localeCompare(b.name));
  const stockValue = (items || []).reduce((a, i) => a + (Number(i.onHand) || 0) * (Number(i.unitCost) || 0), 0);

  const raisePO = async (i: InventoryItem) => {
    const qty = suggestedOrderQty({ ...i });
    const po = {
      id: newRecordId(),
      poNumber: nextPONumber(pos),
      vendorName: i.preferredVendor || '',
      item: i.name,
      sku: i.sku,
      description: `${qty} × ${i.name} (restock)`,
      quantity: qty,
      // No price rather than £0: someone who can see costs fills it in.
      ...(costs.hidden ? {} : { unitPrice: Number(i.unitCost) || 0, amount: qty * (Number(i.unitCost) || 0) }),
      lines: [{ sku: i.sku, name: i.name, quantity: qty, unitCost: costs.hidden ? undefined : Number(i.unitCost) || 0, receivedQty: 0 }],
      status: 'Draft',
      createdAt: dayHere(),
      recordedAt: new Date().toISOString(),
    };
    await db.table('purchaseOrders').put(po);
    say('ok', `Draft ${po.poNumber} for ${qty} × ${i.name}${po.vendorName ? ` from ${po.vendorName}` : ''}. ${costs.hidden ? `${costs.ask} can add the price and approve it.` : 'Check the supplier and price, then approve it under Purchase Orders.'}`);
  };

  if (!items) return <div className="p-6 text-xs text-slate-400">Loading stock…</div>;

  return (
    <div className="space-y-4">
      {msg && <div role="status" className={`flex justify-between gap-3 p-3 rounded-xl border text-xs ${msg.kind === 'ok' ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200' : 'bg-rose-500/10 border-rose-500/30 text-rose-200'}`}><span>{msg.text}</span><button onClick={() => setMsg(null)} aria-label="Dismiss"><X className="w-3.5 h-3.5" /></button></div>}
      <div className="flex flex-wrap gap-1">
        {([['stock', `Stock (${items.length})`], ['goodsin', `Goods in (${openPOs.length})`], ['checks', `To check (${checks.filter(c => c.status === 'waiting').length})`], ['invoices', `Supplier invoice check (${toCheck.length})`]] as const).filter(([id]) => id !== 'invoices' || !costs.hidden).map(([id, label]) => (
          <button aria-pressed={tab === id} key={id} onClick={() => setTab(id)} className={`${btn} ${tab === id ? 'bg-indigo-600 text-white' : 'bg-slate-900 text-slate-400 border border-slate-800'}`}>{label}</button>
        ))}
      </div>

      {tab === 'stock' && (
        <div className="space-y-3">
          {low.length > 0 && (
            <div className="p-3 rounded-xl bg-amber-500/5 border border-amber-500/30 space-y-1.5">
              <div className="text-xs font-bold text-amber-200 flex items-center gap-1.5"><AlertTriangle className="w-4 h-4" /> {low.length} item{low.length === 1 ? '' : 's'} at or below the reorder point</div>
              {low.slice(0, 8).map(i => (
                <div key={i.id} className="flex items-center justify-between text-[11px] text-slate-300">
                  <span>{i.name} <span className="font-mono text-slate-500">{i.sku}</span> · {available(i)} available, reorder at {i.reorderPoint}</span>
                  <button onClick={() => raisePO(i)} className={`${btn} bg-amber-500 text-slate-950`}>Raise PO for {suggestedOrderQty(i)}</button>
                </div>
              ))}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <input aria-label="Search stock" className={`${input} max-w-xs`} placeholder="Search SKU, name or location" value={q} onChange={e => setQ(e.target.value)} />
            <div className="flex items-center gap-3 text-[11px] text-slate-400">
              <span>Stock value at cost: {costs.hidden ? costs.say : <b className="text-white font-mono">{gbp(stockValue)}</b>}</span>
              <button onClick={() => setEditing({ sku: '', name: '', category: 'General', binLocation: '', reorderPoint: undefined })} className={`${btn} bg-indigo-600 text-white`}><Plus className="w-3.5 h-3.5" /> New item</button>
            </div>
          </div>
          {shown.length === 0 ? (
            <div className="p-10 text-center rounded-xl border border-dashed border-slate-800 text-xs text-slate-400">{items.length ? 'Nothing matches.' : 'No stock items yet. Add one, import a list, or receive a purchase order.'}</div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full text-left text-xs text-slate-300">
                <thead className="bg-slate-950 text-slate-400 uppercase tracking-wider border-b border-slate-800"><tr><th className="py-2.5 px-3">Item</th><th className="py-2.5 px-3">Location</th><th className="py-2.5 px-3 text-right">On hand</th><th className="py-2.5 px-3 text-right">Reserved</th><th className="py-2.5 px-3 text-right">Available</th><th className="py-2.5 px-3 text-right">Reorder at</th><th className="py-2.5 px-3">Status</th><th className="py-2.5 px-3" /></tr></thead>
                <tbody className="divide-y divide-slate-800/60 bg-slate-900/60">
                  {shown.map(i => (
                    <tr key={i.id} className="hover:bg-slate-800/40">
                      <th scope="row" className="py-2 px-3"><div className="font-bold text-white">{i.name}</div><div className="text-[10px] font-mono text-slate-500">{i.sku}{i.preferredVendor ? ` · ${i.preferredVendor}` : ''}</div></th>
                      <td className="py-2 px-3 text-slate-400">{i.binLocation || '—'}</td>
                      <td className="py-2 px-3 text-right font-mono">{i.onHand}</td>
                      <td className="py-2 px-3 text-right font-mono text-slate-400">{i.reserved}</td>
                      <td className="py-2 px-3 text-right font-mono font-bold text-white">{available(i)}</td>
                      <td className="py-2 px-3 text-right font-mono text-slate-400">{i.reorderPoint ?? '—'}</td>
                      <td className="py-2 px-3"><span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${i.status === 'Critical' ? 'bg-rose-500/15 text-rose-300 border-rose-500/30' : i.status === 'Low Stock' ? 'bg-amber-500/15 text-amber-300 border-amber-500/30' : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'}`}>{i.status === 'Critical' ? 'None available' : i.status === 'Low Stock' ? 'Low' : 'OK'}</span></td>
                      <td className="py-2 px-3 text-right whitespace-nowrap space-x-1">
                        <button onClick={() => setHistory(i)} title="History" className={`${btn} bg-slate-800 text-slate-300`}><History className="w-3.5 h-3.5" /></button>
                        <button onClick={() => setCounting(i)} className={`${btn} bg-slate-800 text-slate-300`}>Count</button>
                        <button onClick={() => setEditing(i)} className={`${btn} bg-slate-800 text-slate-300`}>Edit</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'goodsin' && (
        <div className="space-y-2">
          {openPOs.length === 0 ? <div className="p-10 text-center rounded-xl border border-dashed border-slate-800 text-xs text-slate-400">No purchase orders waiting for delivery. Approved orders appear here.</div> : openPOs.map(po => {
            const lines = poLines(po);
            return (
              <div key={po.id} className="p-3 rounded-xl bg-slate-950/60 border border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs"><div className="font-bold text-white"><span className="font-mono text-indigo-300">{po.poNumber}</span> · {po.vendorName || 'No supplier'}</div><div className="text-[11px] text-slate-400">{lines.map(l => `${l.receivedQty}/${l.quantity} ${l.name}`).join(' · ')}</div></div>
                <label className="ml-auto flex items-center gap-1.5 text-[11px] text-slate-400">Promised for<input type="date" aria-label={`Day ${po.poNumber} was promised for`} value={(po as any).dueBy || ''} onChange={e => { void setDueBy(po.id, e.target.value).catch(x => say('error', x instanceof Error ? x.message : String(x))); }} className={`${input} !w-auto ${(po as any).dueBy && (po as any).dueBy < dayHere() ? '!text-rose-300' : ''}`} /></label>
                <button onClick={() => setReceiving(po)} className={`${btn} bg-emerald-600 text-white`}><PackagePlus className="w-3.5 h-3.5" /> Record delivery</button>
              </div>
            );
          })}
        </div>
      )}

      {tab === 'checks' && <DeliveryChecks checks={checks} by={currentUser} onSaved={say} />}

      {tab === 'invoices' && (
        <div className="space-y-2">
          <p className="text-[11px] text-slate-400">A supplier invoice is only passed to Finance for payment when it matches the purchase order (price) and the delivery (quantity). Anything else needs a written reason.</p>
          {toCheck.length === 0 && pos.filter(p => p.supplierInvoice?.approvedAt).length === 0 && <div className="p-10 text-center rounded-xl border border-dashed border-slate-800 text-xs text-slate-400">Nothing to check. Orders appear here once goods have arrived.</div>}
          {toCheck.map(po => {
            const m = po.supplierInvoice?.match;
            return (
              <div key={po.id} className="p-3 rounded-xl bg-slate-950/60 border border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs">
                  <div className="font-bold text-white"><span className="font-mono text-indigo-300">{po.poNumber}</span> · {po.vendorName}</div>
                  {m ? <div className={`text-[11px] ${m.ok ? 'text-emerald-300' : 'text-rose-300'}`}>Invoice {po.supplierInvoice.number}: {m.ok ? 'matches' : m.problems.slice(0, 2).join('; ')}</div> : <div className="text-[11px] text-slate-500">No supplier invoice entered yet</div>}
                </div>
                <button onClick={() => setInvoicing(po)} className={`${btn} ${m ? 'bg-slate-800 text-slate-200' : 'bg-indigo-600 text-white'}`}><ClipboardCheck className="w-3.5 h-3.5" /> {m ? 'Review' : 'Enter invoice'}</button>
              </div>
            );
          })}
          {pos.filter(p => p.supplierInvoice?.approvedAt).slice(0, 10).map(po => (
            <div key={po.id} className="p-2 text-[11px] text-slate-500 flex items-center gap-1.5"><ShieldCheck className="w-3.5 h-3.5 text-emerald-500" /> {po.poNumber} · invoice {po.supplierInvoice.number} approved by {po.supplierInvoice.approvedBy}{po.supplierInvoice.overrideNote ? ` (over a mismatch: ${po.supplierInvoice.overrideNote})` : ''}</div>
          ))}
        </div>
      )}

      {editing && <ItemModal item={editing} onClose={() => setEditing(null)} onSaved={t => { setEditing(null); say('ok', t); }} />}
      {counting && <CountModal item={counting} by={currentUser} onClose={() => setCounting(null)} onSaved={t => { setCounting(null); say('ok', t); }} />}
      {history && <HistoryModal item={history} onClose={() => setHistory(null)} />}
      {receiving && <ReceiveModal po={receiving} items={items} by={currentUser} onClose={() => { setReceiving(null); onDone?.(); }} onSaved={t => { setReceiving(null); say('ok', t); onDone?.(); }} />}
      {invoicing && <InvoiceCheckModal po={invoicing} by={currentUser} onClose={() => setInvoicing(null)} onSaved={t => { setInvoicing(null); say('ok', t); }} />}
    </div>
  );
}

function Modal({ title, children, onClose, wide }: { title: string; children: React.ReactNode; onClose: () => void; wide?: boolean }) {
  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-start justify-center p-4 overflow-y-auto" role="dialog" aria-modal="true" aria-label={title}>
      <div className={`w-full ${wide ? 'max-w-3xl' : 'max-w-md'} mt-10 rounded-2xl bg-slate-900 border border-slate-700 p-5 space-y-3`}>
        <div className="flex items-center justify-between"><h2 className="text-sm font-bold text-white">{title}</h2><button onClick={onClose} aria-label="Close"><X className="w-4 h-4 text-slate-400" /></button></div>
        {children}
      </div>
    </div>
  );
}

export function ItemModal({ item, onClose, onSaved }: { item: Partial<InventoryItem>; onClose: () => void; onSaved: (said: string, sku: string) => void }) {
  const [f, setF] = useState<Partial<InventoryItem> & { opening?: number }>({ ...item });
  const [err, setErr] = useState<string | null>(null);
  const isNew = !item.id, costs = useCosts(), kept = useKept();
  const own = useOwnFields('stock'), [typed, setTyped] = useState<Drafts | null>(null);
  const drafts = typed ?? draftsOf(own ?? [], item.customFields), worked = useWorked('stock', item.id ?? 0);
  const save = async () => {
    const sku = normaliseSku(f.sku || '');
    if (!sku || !f.name?.trim()) return setErr('Add a SKU and a name.');
    const clash = await findItem(sku);
    if (clash && clash.id !== item.id) return setErr(`SKU ${sku} is already used by ${clash.name}.`);
    const fields = { sku, name: f.name.trim(), category: f.category || 'General', binLocation: f.binLocation || '', reorderPoint: f.reorderPoint, reorderQty: f.reorderQty, ...(costs.hidden ? {} : { unitCost: f.unitCost }), unitPrice: f.unitPrice, tillPrice: f.tillPrice, vatCode: f.vatCode || undefined, preferredVendor: f.preferredVendor, checkOnArrival: !!f.checkOnArrival, barcode: f.barcode?.trim() || undefined, tracks: f.tracks || undefined };
    const same = fields.barcode && (await db.inventory.toArray()).find(i => i.id !== item.id && i.barcode === fields.barcode);
    if (same) return setErr(`${same.name} already has that barcode.`);
    let mine: ReturnType<typeof readDrafts>;
    try { mine = readDrafts(own ?? [], drafts); } catch (e: any) { return setErr(e.message); }
    if (isNew) {
      await moveStock({ sku, name: fields.name, location: fields.binLocation, type: 'opening', onHandDelta: Math.max(0, Math.round(Number(f.opening) || 0)), reservedDelta: 0, note: 'Opening stock' });
      const created = await findItem(sku);
      await db.inventory.update(created!.id!, fields);
    } else {
      await db.inventory.update(item.id!, fields);
    }
    if (own?.length) await saveOwn('stock', (await findItem(sku))!.id!, mine);
    onSaved(`${isNew ? 'Added' : 'Saved'} ${fields.name}.`, sku);
  };
  /** `by`: only some people can change it. A new item can still have a price, for one of them to agree. */
  const num = (k: keyof typeof f, label: string, step = '1', by?: string) => (
    <label className="space-y-1 text-[11px] text-slate-400">{label}<input className={input} type="number" min={0} step={step} disabled={!isNew && !!by && !!kept[by] && !kept[by].may} value={(f[k] as any) ?? ''} onChange={e => setF({ ...f, [k]: e.target.value === '' ? undefined : Number(e.target.value) })} />{by && <KeptHint k={kept[by]} isNew={isNew} waiting={!isNew && f[k] != null && !(item as any).kept?.[by]} />}</label>
  );
  return (
    <Modal title={isNew ? 'New stock item' : `Edit ${item.name}`} onClose={onClose}>
      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1 text-[11px] text-slate-400">SKU<input className={`${input} font-mono`} value={f.sku || ''} onChange={e => setF({ ...f, sku: e.target.value })} /></label>
        <label className="space-y-1 text-[11px] text-slate-400">Name<input className={input} value={f.name || ''} onChange={e => setF({ ...f, name: e.target.value })} /></label>
        <label className="space-y-1 text-[11px] text-slate-400">Category<input className={input} value={f.category || ''} onChange={e => setF({ ...f, category: e.target.value })} /></label>
        <label className="space-y-1 text-[11px] text-slate-400">Location<input className={input} placeholder="e.g. Bay 2, Shelf B" value={f.binLocation || ''} onChange={e => setF({ ...f, binLocation: e.target.value })} /></label>
        {num('reorderPoint', 'Reorder when available falls to')}
        {num('reorderQty', 'How many to order')}
        {costs.hidden ? <p className="space-y-1 text-[11px] text-slate-400">Cost price<span className="block text-slate-300">{costs.say}</span></p> : num('unitCost', `Cost price (${homeUnit()})`, '0.01')}
        {num('unitPrice', `Selling price before ${taxWord()} (${homeUnit()})`, '0.01', 'price')}
        {num('tillPrice', `Shop price at the till, ${taxWord()} included (${homeUnit()})`, '0.01', 'till')}
        <label className="space-y-1 text-[11px] text-slate-400 col-span-2">{TaxWord()} when you sell it<select className={input} value={f.vatCode || ''} onChange={e => setF({ ...f, vatCode: (e.target.value || undefined) as InventoryItem['vatCode'] })}><option value="">{ukTax() ? 'Not set: quotes start at Standard 20%' : 'Not set: quotes start at your usual rate'}</option>{tillVat().map(v => <option key={v.code} value={v.code}>{v.label}</option>)}</select></label>
        <label className="space-y-1 text-[11px] text-slate-400 col-span-2">Usual supplier<input className={input} value={f.preferredVendor || ''} onChange={e => setF({ ...f, preferredVendor: e.target.value })} /></label>
        <label className="space-y-1 text-[11px] text-slate-400">Barcode (optional)<input className={`${input} font-mono`} value={f.barcode || ''} onChange={e => setF({ ...f, barcode: e.target.value })} /></label>
        <label className="space-y-1 text-[11px] text-slate-400">Keep track of<select className={input} value={f.tracks || ''} onChange={e => setF({ ...f, tracks: (e.target.value || undefined) as InventoryItem['tracks'] })}>{Object.entries(TRACKS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label className="flex items-center gap-2 text-[11px] text-slate-300 col-span-2"><input type="checkbox" checked={!!f.checkOnArrival} onChange={e => setF({ ...f, checkOnArrival: e.target.checked })} /> Always check deliveries of this before they’re used</label>
        {isNew && num('opening' as any, 'Opening stock (counted now)')}
      </div>
      {!!own?.length && <OwnInputs fields={own} drafts={drafts} onChange={setTyped} />}
      {!isNew && worked.length > 0 && <div className="space-y-1"><WorkedList list={worked} /><p className="text-[10px] text-slate-500">From what’s saved, so save your changes to see these move.</p></div>}
      {!isNew && <LockedDetails on="stock" id={item.id!} />}
      {!isNew && <BoardItems kind="stock" id={item.id!} leaving="Go to it? Anything you’ve typed here and haven’t saved will be lost." />}
      {!isNew && <p className="text-[10px] text-slate-500">To change how many you have, use Count (it records the adjustment and why).</p>}
      {err && <p role="alert" className="text-xs text-rose-300">{err}</p>}
      <div className="flex justify-end gap-2"><button onClick={onClose} className={`${btn} bg-slate-800 text-slate-300`}>Cancel</button><button onClick={save} className={`${btn} bg-indigo-600 text-white`}>Save</button></div>
    </Modal>
  );
}

function CountModal({ item, by, onClose, onSaved }: { item: InventoryItem; by: string; onClose: () => void; onSaved: (t: string) => void }) {
  const [counted, setCounted] = useState<number | ''>(item.onHand);
  const [reason, setReason] = useState('Stock count');
  const [err, setErr] = useState<string | null>(null);
  const diff = counted === '' ? 0 : Number(counted) - item.onHand;
  return (
    <Modal title={`Count ${item.name}`} onClose={onClose}>
      <p className="text-xs text-slate-400">Biscuit CRM thinks there are <b className="text-white">{item.onHand}</b> on hand ({item.reserved} reserved for orders).</p>
      <label className="block space-y-1 text-[11px] text-slate-400">Counted<input className={input} type="number" min={0} step="any" value={counted} onChange={e => setCounted(e.target.value === '' ? '' : Math.max(0, Number(e.target.value)))} /></label>
      <label className="block space-y-1 text-[11px] text-slate-400">Reason<select className={input} value={reason} onChange={e => setReason(e.target.value)}>{['Stock count', 'Damaged', 'Lost or stolen', 'Found', 'Used internally', 'Correction'].map(r => <option key={r}>{r}</option>)}</select></label>
      {diff !== 0 && <p className={`text-xs ${diff < 0 ? 'text-rose-300' : 'text-emerald-300'}`}>Adjustment: {diff > 0 ? '+' : ''}{diff}</p>}
      {err && <p role="alert" className="text-xs text-rose-300">{err}</p>}
      <div className="flex justify-end gap-2"><button onClick={onClose} className={`${btn} bg-slate-800 text-slate-300`}>Cancel</button><button disabled={counted === '' || diff === 0} onClick={async () => { try { await countStock(item.sku, Number(counted), reason, by); onSaved(`${item.name}: adjusted by ${diff > 0 ? '+' : ''}${diff}.`); } catch (e: any) { setErr(e.message); } }} className={`${btn} bg-indigo-600 text-white`}>Record count</button></div>
    </Modal>
  );
}

function HistoryModal({ item, onClose }: { item: InventoryItem; onClose: () => void }) {
  const [moves, setMoves] = useState<StockMovement[] | null>(null);
  useEffect(() => { db.stockMovements.where('sku').equals(normaliseSku(item.sku)).toArray().then(m => setMoves(m.sort((a, b) => b.at.localeCompare(a.at)))); }, [item.sku]);
  return (
    <Modal title={`History: ${item.name}`} onClose={onClose} wide>
      {!moves ? <p className="text-xs text-slate-400">Loading…</p> : moves.length === 0 ? <p className="text-xs text-slate-500">No movements recorded yet.</p> : (
        <div className="max-h-96 overflow-y-auto">
          <table className="w-full text-left text-xs text-slate-300">
            <thead className="text-slate-500 border-b border-slate-800"><tr><th className="py-1.5">When</th><th>What</th><th className="text-right">On hand</th><th className="text-right">Reserved</th><th>Ref</th><th>By</th></tr></thead>
            <tbody className="divide-y divide-slate-800/60">
              {moves.map(m => (
                <tr key={m.id}><td className="py-1.5 text-slate-400">{new Date(m.at).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' })}</td><td>{MOVE_LABEL[m.type] || m.type}{m.note ? <span className="text-slate-500"> · {m.note}</span> : null}</td><td className={`text-right font-mono ${m.onHandDelta < 0 ? 'text-rose-300' : m.onHandDelta > 0 ? 'text-emerald-300' : 'text-slate-600'}`}>{m.onHandDelta ? (m.onHandDelta > 0 ? '+' : '') + m.onHandDelta : '—'}</td><td className="text-right font-mono text-slate-400">{m.reservedDelta ? (m.reservedDelta > 0 ? '+' : '') + m.reservedDelta : '—'}</td><td className="font-mono text-slate-500">{m.ref || ''}</td><td className="text-slate-500">{m.by || ''}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}

function ReceiveModal({ po, items, by, onClose, onSaved }: { po: any; items: InventoryItem[]; by: string; onClose: () => void; onSaved: (t: string) => void }) {
  const lines = poLines(po);
  const [qty, setQty] = useState<number[]>(lines.map(l => Math.max(0, l.quantity - l.receivedQty)));
  const [check, setCheck] = useState<boolean[]>(lines.map(l => !!items.find(i => l.sku && normaliseSku(i.sku) === normaliseSku(l.sku))?.checkOnArrival));
  const [note, setNote] = useState('');
  const [location, setLocation] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [places, setPlaces] = useState<StockPlace[]>([]);
  const [put, setPut] = useState<{ place: string; batch: string; expires: string }[]>(lines.map(() => ({ place: '', batch: '', expires: '' })));
  useEffect(() => { db.stockPlaces.toArray().then(p => setPlaces(p.filter(x => !x.retired).sort((a, b) => placeName(a).localeCompare(placeName(b), undefined, { numeric: true }))), () => {}); }, []);
  const tracks = (i: number) => items.find(x => lines[i].sku && normaliseSku(x.sku) === normaliseSku(lines[i].sku!))?.tracks;
  const change = (i: number, p: Partial<(typeof put)[number]>) => setPut(put.map((x, j) => (j === i ? { ...x, ...p } : x)));
  // Scanning the supplier's own barcode into the batch box fills in the date as well.
  const batchIn = (i: number, v: string) => { const s = readScan(v); change(i, tracks(i) === 'batch' && s.gtin && s.batch ? { batch: s.batch, ...(s.expires ? { expires: s.expires } : {}) } : { batch: v }); };
  const partsFor = (i: number): StockPart[] | undefined => {
    const p = put[i], place = p.place || undefined, expires = p.expires || undefined;
    if (tracks(i) === 'serial') return p.batch.split(/[\n,]+/).map(s => s.trim()).filter(Boolean).map(s => ({ place, batch: readScan(s).serial ?? s, expires, qty: 1 }));
    return place || p.batch.trim() ? [{ place, batch: tracks(i) ? p.batch.trim() || undefined : undefined, expires: tracks(i) ? expires : undefined, qty: qty[i] }] : undefined;
  };
  return (
    <Modal title={`Delivery for ${po.poNumber}`} onClose={onClose} wide>
      <p className="text-xs text-slate-400">From {po.vendorName || 'the supplier'}. Enter what actually arrived: part deliveries are fine.</p>
      <table className="w-full text-left text-xs text-slate-300">
        <thead className="text-slate-500 border-b border-slate-800"><tr><th className="py-1.5">Item</th><th className="text-right">Ordered</th><th className="text-right">Already in</th><th className="text-right w-28">Arrived now</th><th className="text-right w-24">Check first</th></tr></thead>
        <tbody>{lines.map((l, i) => (
          <tr key={i}><th scope="row" className="py-1.5">{l.name}<span className="text-slate-500 font-mono"> {l.sku || ''}</span></th><td className="text-right font-mono">{l.quantity}</td><td className="text-right font-mono text-slate-400">{l.receivedQty}</td><td className="text-right"><input aria-label={`Quantity of ${l.name}`} className={`${input} text-right`} type="number" min={0} value={qty[i]} onChange={e => setQty(qty.map((x, j) => (j === i ? Math.max(0, Math.round(Number(e.target.value) || 0)) : x)))} /></td><td className="text-right"><input type="checkbox" aria-label={`Check ${l.name} before it’s used`} checked={check[i]} onChange={e => setCheck(check.map((x, j) => (j === i ? e.target.checked : x)))} /></td></tr>
        ))}</tbody>
      </table>
      {lines.map((l, i) => qty[i] > 0 && (tracks(i) || places.length > 0) && (
        <fieldset key={i} className="grid gap-2 rounded-lg border border-slate-800 p-2 sm:grid-cols-3"><legend className="px-1 text-[11px] text-slate-300">{l.name}</legend>
          {tracks(i) && <label className="space-y-1 text-[11px] text-slate-400">{tracks(i) === 'serial' ? `${qty[i]} serial numbers, one on each line` : 'Batch number'}{tracks(i) === 'serial' ? <textarea rows={3} className={`${input} font-mono`} value={put[i].batch} onChange={e => change(i, { batch: e.target.value })} /> : <input className={`${input} font-mono`} value={put[i].batch} onChange={e => batchIn(i, e.target.value)} />}</label>}
          {tracks(i) && <label className="space-y-1 text-[11px] text-slate-400">Expires (optional)<input type="date" className={input} value={put[i].expires} onChange={e => change(i, { expires: e.target.value })} /></label>}
          {places.length > 0 && <label className="space-y-1 text-[11px] text-slate-400">Put on<select className={input} value={put[i].place} onChange={e => change(i, { place: e.target.value })}><option value="">Put away later</option>{places.map(p => <option key={p.id} value={p.id}>{placeName(p)}</option>)}</select></label>}
        </fieldset>
      ))}
      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1 text-[11px] text-slate-400">Delivery note number<input className={input} value={note} onChange={e => setNote(e.target.value)} /></label>
        {!places.length && <label className="space-y-1 text-[11px] text-slate-400">Put away at (location)<input className={input} placeholder="Leave blank to keep each item's location" value={location} onChange={e => setLocation(e.target.value)} /></label>}
      </div>
      {err && <p role="alert" className="text-xs text-rose-300">{err}</p>}
      <div className="flex justify-end gap-2">
        <button onClick={onClose} className={`${btn} bg-slate-800 text-slate-300`}>Cancel</button>
        <button onClick={async () => {
          try {
            const r = await receiveGoods(po.id, qty.map((q2, index) => ({ index, qty: q2, check: check[index], parts: q2 > 0 ? partsFor(index) : undefined })), { deliveryNote: note || undefined, location: location || undefined, by });
            await db.newsFeed.add({ title: `Goods in: ${po.poNumber}`, content: `${qty.reduce((a, b) => a + b, 0)} units received from ${po.vendorName}.`, category: 'Goods In', department: 'Operations', actor: by, createdAt: new Date().toISOString() } as any).catch(() => {});
            onSaved(`${po.poNumber}: ${r.status === 'Received' ? 'fully received' : 'part received'}. Stock updated${r.warnings.length ? `. Note: ${r.warnings.join('; ')}` : ''}${qty.some((n, i) => n > 0 && check[i]) ? '. Items to check are held under To check until they pass' : ''}. Orders waiting for the rest have been reserved.`);
          } catch (e: any) { setErr(e.message); }
        }} className={`${btn} bg-emerald-600 text-white`}>Add to stock</button>
      </div>
    </Modal>
  );
}

function InvoiceCheckModal({ po, by, onClose, onSaved }: { po: any; by: string; onClose: () => void; onSaved: (t: string) => void }) {
  const lines = poLines(po);
  const prev = po.supplierInvoice;
  const [number, setNumber] = useState(prev?.number || '');
  const [date, setDate] = useState(prev?.date || dayHere());
  const [inv, setInv] = useState<{ sku?: string; name: string; quantity: number; unitCost: number }[]>(prev?.lines || lines.map(l => ({ sku: l.sku, name: l.name, quantity: l.receivedQty, unitCost: l.unitCost })));
  const [vat, setVat] = useState<number>(prev?.vat ?? Math.round(lines.reduce((a, l) => a + l.receivedQty * l.unitCost, 0) * 0.2 * 100) / 100);
  const [override, setOverride] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const match = useMemo(() => threeWayMatch(po as POLike, { number, lines: inv }), [po, number, inv]);
  const saveAndMaybeApprove = async (approve: boolean) => {
    try {
      await recordSupplierInvoice(po.id, { number: number.trim(), date, lines: inv, vat });
      if (approve) {
        const basis = await currentVatBasis(), ok = (evenSo?: boolean) => approveSupplierInvoice(po.id, by, match.ok ? undefined : override, basis, evenSo);
        const said = await ok().catch((e) => { if (e instanceof CardPaymentMissing && confirm(`${e.message}\n\nOnly press OK if you’re sure it was never paid by card. The whole bill will be added to pay.`)) return ok(true); throw e; });
        onSaved(`Invoice ${number} approved. ${said ?? 'It’s in Finance → Bills to pay, ready to pay.'}`);
      } else onSaved(match.ok ? 'Saved: the invoice matches.' : 'Saved and on hold: it doesn’t match yet.');
    } catch (e: any) { setErr(e.message); }
  };
  return (
    <Modal title={`Supplier invoice for ${po.poNumber}`} onClose={onClose} wide>
      <div className="grid grid-cols-3 gap-2">
        <label className="space-y-1 text-[11px] text-slate-400">Their invoice number<input className={input} value={number} onChange={e => setNumber(e.target.value)} /></label>
        <label className="space-y-1 text-[11px] text-slate-400">Invoice date<input className={input} type="date" value={date} onChange={e => setDate(e.target.value)} /></label>
        <label className="space-y-1 text-[11px] text-slate-400">{TaxWord()} on the invoice ({homeUnit()})<input className={input} type="number" step="0.01" min={0} value={vat} onChange={e => setVat(Number(e.target.value) || 0)} /></label>
      </div>
      <table className="w-full text-left text-xs text-slate-300">
        <thead className="text-slate-500 border-b border-slate-800"><tr><th className="py-1.5">Item</th><th className="text-right">Ordered</th><th className="text-right">Arrived</th><th className="text-right w-24">Invoiced qty</th><th className="text-right">Agreed price</th><th className="text-right w-28">Invoiced price</th><th>Check</th></tr></thead>
        <tbody>{inv.map((l, i) => {
          const ml = match.lines.find(x => x.name === l.name || (x.sku && x.sku === l.sku));
          return (
            <tr key={i} className="align-top">
              <th scope="row" className="py-1.5">{l.name}</th>
              <td className="text-right font-mono">{ml?.ordered ?? '—'}</td>
              <td className="text-right font-mono">{ml?.received ?? '—'}</td>
              <td><input aria-label={`Quantity of ${l.name}`} className={`${input} text-right`} type="number" min={0} value={l.quantity} onChange={e => setInv(inv.map((x, j) => (j === i ? { ...x, quantity: Math.max(0, Number(e.target.value) || 0) } : x)))} /></td>
              <td className="text-right font-mono">{ml ? gbp(ml.orderedCost) : '—'}</td>
              <td><input aria-label={`Unit cost of ${l.name}`} className={`${input} text-right`} type="number" step="0.01" min={0} value={l.unitCost} onChange={e => setInv(inv.map((x, j) => (j === i ? { ...x, unitCost: Math.max(0, Number(e.target.value) || 0) } : x)))} /></td>
              <td className="pl-2">{ml?.problems.length ? <span className="text-[10px] text-rose-300">{ml.problems.join('; ')}</span> : <span className="text-[10px] text-emerald-300">OK</span>}</td>
            </tr>
          );
        })}</tbody>
      </table>
      <div className="text-xs flex flex-wrap gap-4"><span>Invoice net: <b className="font-mono text-white">{gbp(match.invoiceNet)}</b></span><span>Value received: <b className="font-mono text-white">{gbp(match.receivedValue)}</b></span><span>Total with {taxWord()}: <b className="font-mono text-white">{gbp(match.invoiceNet + vat)}</b></span></div>
      {match.ok ? <p className="text-xs text-emerald-300 flex items-center gap-1.5"><ShieldCheck className="w-4 h-4" /> Matches the order and the delivery.</p> : (
        <div className="space-y-1">
          <p className="text-xs text-rose-300">Doesn’t match: {match.problems.join(' ')}</p>
          <label className="block space-y-1 text-[11px] text-slate-400">To pay it anyway, write why (for example, a price rise you agreed by phone)<input className={input} value={override} onChange={e => setOverride(e.target.value)} /></label>
        </div>
      )}
      {err && <p role="alert" className="text-xs text-rose-300">{err}</p>}
      <div className="flex justify-end gap-2">
        <button onClick={onClose} className={`${btn} bg-slate-800 text-slate-300`}>Cancel</button>
        <button onClick={() => saveAndMaybeApprove(false)} className={`${btn} bg-slate-700 text-white`}>Save{match.ok ? '' : ' and hold'}</button>
        <button disabled={!number.trim() || (!match.ok && !override.trim())} onClick={() => saveAndMaybeApprove(true)} className={`${btn} bg-emerald-600 text-white`}>Approve for payment</button>
      </div>
      {canPay(prev) && <p className="text-[10px] text-slate-500">Already approved.</p>}
    </Modal>
  );
}
