"use client";

// Operations: pick → pack → dispatch, on the stock engine. Reserving happens
// when the sales order is raised; dispatch takes the stock off the shelf
// (on-hand and reserved both go down) and records the courier and cost once.

import MoneyIcon from './MoneyIcon';
import { dayHere } from '../packages/storage/src/country';
import type { WorkSource } from '../packages/storage/src/progression';
import { printHtml } from "../lib/printWindow";
import React, { useEffect, useState } from "react";
import { liveQuery } from "dexie";
import { MessagesSquare, Wrench, Truck, Box, CheckSquare, Square, MapPin, ArrowRight, CheckCircle2, X, Printer, AlertTriangle, Ban } from "lucide-react";
import { db } from "../packages/storage/src/db";
import { addRecord } from "../packages/storage/src/recordTables";
import { OrderLine, packProblems } from "../packages/storage/src/stock";
import { PickStock } from './WarehouseDesk';
import { holdings, movesOf, placeName, StockPart, StockPlace } from '../packages/storage/src/warehouse';
import { RecordTalkWindow } from './RecordTalk';
import { useOpenRecord } from './openRecord';
import { cancelOrder, dispatchOrder, findItem } from "../packages/storage/src/stockStore";
import { homeSign, homeUnit } from '../packages/storage/src/homeCurrency';

export type OrderItem = OrderLine;

export interface DispatchOrder {
  id: string;
  orderNumber: string;
  customer: string;
  destination: string;
  carrier?: string;
  trackingCode?: string;
  status: "Ready for Picking" | "Picked" | "Packaged" | "Dispatched" | "Cancelled";
  /** Their own order number. */
  customerPo?: string;
  shippingCost?: number;
  recordedAt?: string;
  dispatchedAt?: string;
  items: OrderItem[];
}

const CARRIERS = ["Royal Mail", "DPD", "Evri", "DHL", "UPS", "Parcelforce", "Own van", "Collected"];

function escapeHtml(s: string) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Where a line was picked from, for the screen and the packing slip. */
const from = (i: OrderItem, places: StockPlace[]) => (i.picks?.length ? i.picks.map(p => `${p.qty} from ${[p.place && placeName(places.find(x => x.id === p.place)), p.batch].filter(Boolean).join(", ")}`).join("; ") : i.location || "");

function printPackingSlip(o: DispatchOrder, places: StockPlace[]) {
  const rows = o.items.map(i => `<tr><td>${escapeHtml(String(i.quantity))}</td><td>${escapeHtml(i.name)}</td><td>${escapeHtml(i.sku || "")}</td><td>${escapeHtml(from(i, places))}</td></tr>`).join("");
  printHtml(`<!doctype html><html><head><title>Packing slip ${escapeHtml(o.orderNumber)}</title><style>body{font-family:Arial,sans-serif;padding:24px;color:#111}table{width:100%;border-collapse:collapse;margin-top:16px}td,th{border-bottom:1px solid #ddd;padding:6px;text-align:left;font-size:13px}.label{border:2px dashed #333;padding:16px;margin-top:32px;font-size:16px;white-space:pre-line;max-width:360px}</style></head><body><h2>Packing slip ${escapeHtml(o.orderNumber)}</h2><div>${escapeHtml(o.customer)}</div>${o.customerPo ? `<div>Your order number: ${escapeHtml(o.customerPo)}</div>` : ""}<table><thead><tr><th>Qty</th><th>Item</th><th>SKU</th><th>Location</th></tr></thead><tbody>${rows}</tbody></table><div class="label"><b>${escapeHtml(o.customer)}</b>\n${escapeHtml(o.destination || "")}</div></body></html>`);
}

export default function OperationsDesk({ onWork, onDispatchOrder }: { onWork?: (source: WorkSource, itemKey: string, what: string) => void; onDispatchOrder?: (orderId: string) => void }) {
  const [orders, setOrders] = useState<DispatchOrder[] | null>(null);
  const [filter, setFilter] = useState<"open" | "dispatched" | "all">("open");
  const [active, setActive] = useState<DispatchOrder | null>(null);
  const [talk, setTalk] = useState<{ id: string; name: string } | null>(null);
  useOpenRecord('order', (id) => { setFilter('all'); void db.table('dispatchOrders').get(id).then((o: any) => o && setTalk({ id, name: o.orderNumber })); });
  const [address, setAddress] = useState("");
  const [carrier, setCarrier] = useState("Royal Mail");
  const [tracking, setTracking] = useState("");
  const [cost, setCost] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const sub = liveQuery(() => db.table("dispatchOrders").toArray()).subscribe({
      next: rows => setOrders((rows as DispatchOrder[]).map(o => ({ ...o, items: Array.isArray(o.items) ? o.items : [] })).sort((a, b) => String(b.recordedAt || "").localeCompare(String(a.recordedAt || "")))),
      error: () => setOrders([]),
    });
    return () => sub.unsubscribe();
  }, []);

  const [picking, setPicking] = useState<{ order: DispatchOrder; line: OrderItem } | null>(null);
  const [places, setPlaces] = useState<StockPlace[]>([]);
  useEffect(() => { const s = liveQuery(() => db.stockPlaces.toArray()).subscribe({ next: setPlaces, error: () => {} }); return () => s.unsubscribe(); }, []);

  const save = (o: DispatchOrder) => db.table("dispatchOrders").put(o);

  const togglePick = async (o: DispatchOrder, line: OrderItem) => {
    if (line.status === "Backordered") return;
    // Anything kept by shelf, batch or serial number asks which ones first.
    if (line.status !== "Picked" && line.sku && line.reservedQty) {
      const item = await findItem(line.sku);
      if (item && (item.tracks || holdings(movesOf(item, await db.stockMovements.toArray())).length)) return setPicking({ order: o, line: { ...line, sku: item.sku } });
    }
    await setPicked(o, line);
  };
  const setPicked = async (o: DispatchOrder, line: OrderItem, picks?: StockPart[]) => {
    const items = o.items.map(i => (i.id === line.id ? { ...i, picks, status: i.status === "Picked" ? ("Reserved" as const) : ("Picked" as const) } : i));
    await save({ ...o, items, status: items.every(i => i.status === "Picked") ? "Picked" : "Ready for Picking" });
  };

  const pack = async (o: DispatchOrder) => {
    const problems = packProblems(o.items);
    if (problems.length) return alert(`Can't pack ${o.orderNumber} yet:\n\n• ${problems.join("\n• ")}`);
    await save({ ...o, status: "Packaged", items: o.items.map(i => ({ ...i, status: "Packaged" as const })) });
  };

  const openDispatch = (o: DispatchOrder) => {
    setActive(o);
    setAddress(o.destination || "");
    setCarrier(o.carrier || "Royal Mail");
    setTracking(o.trackingCode || "");
    setCost(o.shippingCost != null ? String(o.shippingCost) : "");
    setError(null);
  };

  const confirmDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!active) return;
    const c = cost === "" ? 0 : parseFloat(cost);
    if (Number.isNaN(c) || c < 0) return setError("Enter the shipping cost (0 if none).");
    if (!address.trim() && carrier !== "Collected") return setError("Add the delivery address.");
    try {
      const done = await dispatchOrder(active.id);
      await save({ ...done, destination: address.trim(), carrier, trackingCode: tracking.trim(), shippingCost: c });
      if (c > 0) {
        await addRecord("shippingCosts", { orderNumber: active.orderNumber, customer: active.customer, carrier, amount: c, timestamp: new Date().toISOString() });
        window.dispatchEvent(new Event("shipping_fee_updated"));
      }
      onWork?.('order_dispatched', active.orderNumber, `Order ${active.orderNumber}`);
      onDispatchOrder?.(active.orderNumber);
      setActive(null);
    } catch (err: any) {
      setError(err.message);
    }
  };

  const cancel = async (o: DispatchOrder) => {
    const got = o.items.filter((i) => i.status === "Picked" || i.status === "Packaged");
    if (!confirm(`Cancel ${o.orderNumber}? Its reserved stock can be sold to somebody else.${got.length ? `\n\nThese have already been picked, so put them back:\n• ${got.map((i) => `${i.quantity} × ${i.name}`).join("\n• ")}` : ""}`)) return;
    try {
      await cancelOrder(o.id);
    } catch (err: any) {
      alert(err.message);
    }
  };

  if (!orders) return <div className="p-6 text-xs text-slate-400">Loading orders…</div>;
  const open = orders.filter(o => o.status !== "Dispatched" && o.status !== "Cancelled");
  const today = dayHere();
  const shown = filter === "open" ? open : filter === "dispatched" ? orders.filter(o => o.status === "Dispatched") : orders;
  const backordered = open.filter(o => o.items.some(i => i.status === "Backordered")).length;

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-2xl space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-800 pb-5">
        <div className="flex items-center gap-3">
          <span className="p-2.5 rounded-xl bg-purple-500/10 text-purple-400 border border-purple-500/20"><Wrench className="w-5 h-5" /></span>
          <div>
            <h2 className="text-xl font-bold text-white tracking-wide">Operations & dispatch</h2>
            <p className="text-xs text-slate-400 mt-0.5">Pick each line, pack, then dispatch. Dispatch takes the stock out of the count.</p>
          </div>
        </div>
        <div className="flex gap-1">
          {(["open", "dispatched", "all"] as const).map(f => (
            <button aria-pressed={filter === f} key={f} onClick={() => setFilter(f)} className={`px-3 py-1.5 rounded-lg text-[11px] font-bold ${filter === f ? "bg-purple-600 text-white" : "bg-slate-950 text-slate-400 border border-slate-800"}`}>{f === "open" ? `Open (${open.length})` : f === "dispatched" ? "Dispatched" : "All"}</button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          ["To pick", open.filter(o => o.status === "Ready for Picking").length, Box],
          ["Packed, ready to go", open.filter(o => o.status === "Packaged").length, Truck],
          ["Waiting for stock", backordered, AlertTriangle],
          ["Dispatched today", orders.filter(o => o.status === "Dispatched" && (o.dispatchedAt || "").startsWith(today)).length, CheckCircle2],
        ].map(([k, v, Icon]: any) => (
          <div key={k} className="bg-slate-950/70 border border-slate-800 p-4 rounded-xl"><div className="text-slate-400 text-xs flex items-center justify-between"><span>{k}</span><Icon className="w-4 h-4" /></div><div className="text-2xl font-black text-white">{v}</div></div>
        ))}
      </div>

      {talk && <RecordTalkWindow key={talk.id} kind="order" id={talk.id} name={talk.name} onClose={() => setTalk(null)} />}
      {shown.length === 0 ? (
        <div className="p-10 text-center rounded-xl border border-dashed border-slate-800 text-xs text-slate-400">{filter === "open" ? "No orders to fulfil. Sales orders appear here when they're raised." : "Nothing here yet."}</div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-800">
          <table className="w-full text-left text-xs text-slate-300">
            <thead className="bg-slate-950 text-slate-400 uppercase tracking-wider border-b border-slate-800">
              <tr><th className="py-3 px-4">Order</th><th className="py-3 px-4">Customer</th><th className="py-3 px-4">Lines</th><th className="py-3 px-4">Courier</th><th className="py-3 px-4">Status</th><th className="py-3 px-4 text-right">Next step</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 bg-slate-900/60">
              {shown.map(o => (
                <tr key={o.id} className="hover:bg-slate-800/40 align-top">
                  <th scope="row" className="py-3 px-4 font-mono font-bold text-purple-300">{o.orderNumber}<button onClick={() => setTalk({ id: o.id, name: o.orderNumber })} aria-label={`Messages about ${o.orderNumber}`} title="Messages about this" className="ml-1.5 rounded-sm p-1 align-middle text-slate-400 hover:bg-slate-800 hover:text-amber-300"><MessagesSquare className="h-3.5 w-3.5" /></button>{o.customerPo && <span className="block font-sans text-[11px] font-normal text-slate-400">Their number: {o.customerPo}</span>}</th>
                  <td className="py-3 px-4"><div className="font-bold text-white">{o.customer}</div>{o.destination && <div className="text-[11px] text-slate-400 flex gap-1 mt-0.5"><MapPin className="w-3.5 h-3.5 text-rose-400 shrink-0" />{o.destination}</div>}</td>
                  <td className="py-3 px-4">
                    <div className="space-y-1.5">
                      {o.items.map(i => (
                        <div key={i.id} className={`p-2 rounded-lg border text-[11px] ${i.status === "Backordered" ? "border-rose-500/30 bg-rose-500/5" : i.status === "Picked" || i.status === "Packaged" ? "border-emerald-500/30 bg-emerald-950/20" : i.status === "Dispatched" ? "border-slate-800 opacity-60" : "border-amber-500/30 bg-slate-950"}`}>
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-200">{i.quantity} × {i.name}{i.sku ? <span className="text-slate-500 font-mono"> {i.sku}</span> : null}</span>
                            {o.status === "Ready for Picking" || o.status === "Picked" ? (
                              i.status === "Backordered" ? (
                                <span className="text-[10px] text-rose-300">{i.quantity - (i.reservedQty || 0)} waiting for stock</span>
                              ) : (
                                <button aria-pressed={i.status === "Picked"} onClick={() => togglePick(o, i)} className={`flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold ${i.status === "Picked" ? "bg-emerald-500/20 text-emerald-300" : "bg-amber-500/10 text-amber-300"}`}>{i.status === "Picked" ? <><CheckSquare className="w-3 h-3" /> Picked</> : <><Square className="w-3 h-3" /> Pick</>}</button>
                              )
                            ) : <span className="text-[10px] text-slate-400">{i.status}</span>}
                          </div>
                          {from(i, places) && <div className="text-[10px] text-amber-400/90 font-mono mt-1 flex items-center gap-1"><Box className="w-3 h-3 shrink-0" /> {from(i, places)}</div>}
                        </div>
                      ))}
                    </div>
                  </td>
                  <td className="py-3 px-4">{o.carrier ? <><div className="font-semibold text-slate-200">{o.carrier}</div>{o.trackingCode && <div className="text-[10px] font-mono text-teal-400">{o.trackingCode}</div>}{o.shippingCost != null && <div className="text-[10px] text-slate-400">{homeSign()}{o.shippingCost.toFixed(2)}</div>}</> : <span className="text-[10px] text-slate-500">Set at dispatch</span>}</td>
                  <td className="py-3 px-4"><span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${o.status === "Dispatched" ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/30" : o.status === "Cancelled" ? "bg-slate-800 text-slate-400 border-slate-700" : o.status === "Packaged" ? "bg-sky-500/20 text-sky-300 border-sky-500/30" : "bg-amber-500/20 text-amber-300 border-amber-500/30"}`}>{o.status === "Packaged" ? "Packed" : o.status}</span></td>
                  <td className="py-3 px-4 text-right whitespace-nowrap space-x-1.5">
                    {o.status !== "Cancelled" && <button onClick={() => printPackingSlip(o, places)} title="Print packing slip and address label" className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700"><Printer className="w-3.5 h-3.5" /></button>}
                    {(o.status === "Ready for Picking" || o.status === "Picked") && <button onClick={() => pack(o)} className="px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white font-bold text-[11px] inline-flex items-center gap-1">Pack <ArrowRight className="w-3 h-3" /></button>}
                    {o.status === "Packaged" && <button onClick={() => openDispatch(o)} className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] inline-flex items-center gap-1">Dispatch <CheckCircle2 className="w-3 h-3" /></button>}
                    {o.status !== "Dispatched" && o.status !== "Cancelled" && <button onClick={() => cancel(o)} title="Cancel order" className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-900/50 text-slate-400"><Ban className="w-3.5 h-3.5" /></button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {picking && <PickStock sku={picking.line.sku!} need={picking.line.reservedQty!} orderId={picking.order.id} lineId={picking.line.id} onClose={() => setPicking(null)} onPicked={async parts => { const p = picking; setPicking(null); await setPicked(p.order, p.line, parts); }} />}

      {active && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Dispatch">
          <form onSubmit={confirmDispatch} className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-lg p-6 space-y-4">
            <div className="flex items-start justify-between border-b border-slate-800 pb-3">
              <div><h3 className="text-lg font-bold text-white flex items-center gap-2"><Truck className="w-5 h-5 text-purple-400" /> Dispatch {active.orderNumber}</h3><p className="text-xs text-slate-400">{active.customer}</p></div>
              <button type="button" onClick={() => setActive(null)} aria-label="Close" className="text-slate-400 hover:text-white"><X className="w-5 h-5" /></button>
            </div>
            <label className="block text-xs text-slate-300 space-y-1">Delivery address<textarea value={address} onChange={e => setAddress(e.target.value)} rows={2} className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-slate-100" /></label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-xs text-slate-300 space-y-1">Courier<select value={carrier} onChange={e => setCarrier(e.target.value)} className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-slate-100">{CARRIERS.map(c => <option key={c}>{c}</option>)}</select></label>
              <label className="block text-xs text-slate-300 space-y-1">Tracking number<input value={tracking} onChange={e => setTracking(e.target.value)} className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-slate-100 font-mono" /></label>
            </div>
            <label className="block text-xs text-slate-300 space-y-1">Shipping cost ({homeUnit()})
              <div className="relative"><MoneyIcon className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" /><input type="number" step="0.01" min="0" value={cost} onChange={e => setCost(e.target.value)} placeholder="0.00" className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-8 pr-3 py-2 text-xs text-slate-100 font-mono" /></div>
              <span className="block text-[10px] text-slate-500">Recorded once, as a cost against this order.</span>
            </label>
            {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
              <button type="button" onClick={() => setActive(null)} className="px-4 py-2 rounded-xl text-xs text-slate-400">Cancel</button>
              <button className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-500 inline-flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4" /> Dispatch and take out of stock</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
