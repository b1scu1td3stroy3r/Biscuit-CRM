// packages/storage/src/faults.ts
//
// When something goes wrong: what it was, what was done there and then, why it
// happened, what will stop it happening again, and whether that worked. A fault
// isn't closed until somebody has looked again and found it hasn't come back.
//
// Also which suppliers send things late or faulty, from the deliveries themselves.

import { newRecordId } from './contract/ids';
import { db } from './db';
import type { GoodsBack } from './goodsBack';
import { addDays, daysBetween } from './invoicing';
import type { QualityCheck } from './qualityChecks';
import { randomRef } from './refs';
import { normaliseSku, POLike, poLines } from './stock';

export const FROM = { delivery: 'A supplier’s delivery', back: 'Something sent back', complaint: 'A complaint', making: 'Something we made', job: 'A job', other: 'Something else' } as const;
export type FaultFrom = keyof typeof FROM;
export const STATES = { open: 'Finding out why', fixing: 'Being put right', watching: 'Fixed, waiting to be checked', closed: 'Closed' } as const;
/** Days between the fix and looking whether it worked, unless they choose a day. */
export const LOOK_AGAIN = 30;

export interface FaultLook { id: string; on: string; worked: boolean; note?: string; by: string }
export interface Fault {
  id: string;
  number: string;
  what: string;
  serious: boolean;
  from: FaultFrom;
  /** The record it came from, so it's only raised once. */
  sourceId?: string;
  /** What it was about, in words: an order, a job or a customer. */
  about?: string;
  sku?: string;
  item?: string;
  vendor?: string;
  qty?: number;
  /** What it cost, roughly, before VAT. */
  cost?: number;
  foundOn: string;
  /** What was done there and then. */
  doneNow?: string;
  why?: string;
  fix?: string;
  ownerId?: number;
  fixBy?: string;
  fixedOn?: string;
  fixedBy?: string;
  lookOn?: string;
  looks: FaultLook[];
  state: keyof typeof STATES;
  by: string;
  createdAt: string;
  updatedAt: string;
}
export type NewFault = Pick<Fault, 'what' | 'serious' | 'from' | 'foundOn'> & Partial<Pick<Fault, 'sourceId' | 'about' | 'sku' | 'item' | 'vendor' | 'qty' | 'cost' | 'doneNow'>>;

const isDay = (d: unknown): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d;
const now = () => new Date().toISOString();
const clean = (s?: string) => s?.trim() || undefined;

function problem(f: NewFault, today: string): string | null {
  if (!f.what.trim()) return 'Say what went wrong.';
  if (!isDay(f.foundOn) || f.foundOn > today) return 'Say which day it was found. It can’t be in the future.';
  if (f.qty != null && !(Number.isFinite(f.qty) && f.qty > 0)) return 'How many has to be more than 0, or leave it empty.';
  if (f.cost != null && !(Number.isFinite(f.cost) && f.cost >= 0)) return 'The cost has to be a number, or leave it empty.';
  return null;
}
const tidy = (f: NewFault): NewFault => ({ ...f, what: f.what.trim(), about: clean(f.about), sku: f.sku ? normaliseSku(f.sku) : undefined, item: clean(f.item), vendor: clean(f.vendor), doneNow: clean(f.doneNow) });

export async function raiseFault(f: NewFault, by: string, today: string): Promise<Fault> {
  const no = problem(f, today);
  if (no) throw new Error(no);
  return db.transaction('rw', db.faults, async () => {
    if (f.sourceId) { const had = await db.faults.filter((x) => x.sourceId === f.sourceId).first(); if (had) throw new Error(`That’s already written down, as ${had.number}.`); }
    const row: Fault = { ...tidy(f), id: newRecordId(), number: randomRef('FAULT', 6), looks: [], state: 'open', by, createdAt: now(), updatedAt: now() };
    await db.faults.add(row);
    return row;
  });
}

/** Reads it afresh, so one person's step can't undo another's. */
async function step(id: string, from: Fault['state'][], f: (x: Fault) => Partial<Fault>): Promise<Fault> {
  return db.transaction('rw', db.faults, async () => {
    const x = await db.faults.get(id);
    if (!x) throw new Error('That isn’t here any more.');
    if (!from.includes(x.state)) throw new Error(`Somebody has moved this on. It’s now: ${STATES[x.state].toLowerCase()}.`);
    const row = { ...x, ...f(x), updatedAt: now() };
    await db.faults.put(row);
    return row;
  });
}
export const changeFault = async (id: string, f: NewFault, today: string) => {
  const no = problem(f, today);
  if (no) throw new Error(no);
  // Where it came from stays, or it could be raised again.
  return step(id, ['open', 'fixing', 'watching'], (x) => ({ ...tidy(f), sourceId: x.sourceId }));
};

export async function planFix(id: string, p: { why: string; fix: string; ownerId?: number; fixBy: string }): Promise<Fault> {
  if (!p.why.trim()) throw new Error('Say why it happened. If it’s only “somebody made a mistake”, ask what made that easy to do.');
  if (!p.fix.trim()) throw new Error('Say what will stop it happening again.');
  if (p.ownerId == null) throw new Error('Choose who’s putting it right.');
  if (!isDay(p.fixBy)) throw new Error('Say when it’ll be done by.');
  return step(id, ['open', 'fixing'], () => ({ why: p.why.trim(), fix: p.fix.trim(), ownerId: p.ownerId, fixBy: p.fixBy, state: 'fixing' }));
}
export async function fixDone(id: string, p: { on: string; lookOn?: string; by: string }, today: string): Promise<Fault> {
  if (!isDay(p.on) || p.on > today) throw new Error('Say which day it was done.');
  const lookOn = p.lookOn || addDays(p.on, LOOK_AGAIN);
  if (!isDay(lookOn) || lookOn <= p.on) throw new Error('Look again on a later day, once there’s been time for it to come back.');
  return step(id, ['fixing'], () => ({ fixedOn: p.on, fixedBy: p.by, lookOn, state: 'watching' }));
}
/** Whoever fixed it can't also say it worked, unless they work alone. */
export const mayLook = (f: Pick<Fault, 'state' | 'fixedBy'>, me: string, people: number) => f.state === 'watching' && (f.fixedBy !== me || people <= 1);
export async function lookAgain(id: string, p: { worked: boolean; note?: string; by: string; people: number }, today: string): Promise<Fault> {
  if (!p.worked && !p.note?.trim()) throw new Error('Say what you found.');
  return step(id, ['watching'], (x) => {
    if (!mayLook(x, p.by, p.people)) throw new Error('Somebody other than the person who fixed it has to check it worked.');
    if (p.worked && x.lookOn && today < x.lookOn) throw new Error('It’s too soon to say. Check on the day you chose, or say it’s come back.');
    const looks = [...x.looks, { id: newRecordId(), on: today, worked: p.worked, note: clean(p.note), by: p.by }];
    // It came back, so the reason wasn't the right one, or not the only one.
    return p.worked ? { looks, state: 'closed' } : { looks, state: 'open', fixedOn: undefined, fixedBy: undefined, lookOn: undefined, fixBy: undefined };
  });
}

// ---------------------------------------------------------------- what's due, and what keeps happening

export type Due = 'late' | 'look' | 'soon' | 'none';
export function dueState(f: Pick<Fault, 'state' | 'fixBy' | 'lookOn' | 'foundOn' | 'serious'>, today: string): { due: Due; text: string } {
  const d = (n: number) => `${n} day${n === 1 ? '' : 's'}`;
  if (f.state === 'open') { const n = daysBetween(f.foundOn, today); return n >= (f.serious ? 2 : 14) ? { due: 'late', text: `${d(n)} with no plan` } : { due: 'none', text: 'Needs a plan' }; }
  if (f.state === 'fixing' && f.fixBy) { const n = daysBetween(today, f.fixBy); return n < 0 ? { due: 'late', text: `${d(-n)} late` } : n <= 7 ? { due: 'soon', text: n ? `Due in ${d(n)}` : 'Due today' } : { due: 'none', text: `Due in ${d(n)}` }; }
  if (f.state === 'watching' && f.lookOn) { const n = daysBetween(today, f.lookOn); return n <= 0 ? { due: 'look', text: 'Check whether it worked' } : { due: 'none', text: `Check in ${d(n)}` }; }
  return { due: 'none', text: '' };
}
export const needsDoing = (all: Fault[], today: string) => all.filter((f) => f.state !== 'closed' && ['late', 'look'].includes(dueState(f, today).due)).length;

/** Others in the last year about the same item, or from the same supplier. */
export function others(f: Fault, all: Fault[], today: string): { item: Fault[]; vendor: Fault[] } {
  const near = all.filter((x) => x.id !== f.id && daysBetween(x.foundOn, today) <= 365);
  return { item: f.sku ? near.filter((x) => x.sku === f.sku) : [], vendor: f.vendor ? near.filter((x) => x.vendor?.toLowerCase() === f.vendor!.toLowerCase()) : [] };
}
export function keepsHappening(all: Fault[], today: string, least = 2): { name: string; count: number; cost: number }[] {
  const by = new Map<string, { name: string; count: number; cost: number }>();
  for (const f of all) {
    if (daysBetween(f.foundOn, today) > 365 || !(f.item || f.sku)) continue;
    const k = f.sku ?? f.item!.toLowerCase(), r = by.get(k) ?? { name: f.item || f.sku!, count: 0, cost: 0 };
    r.count++; r.cost = Math.round((r.cost + (f.cost || 0)) * 100) / 100; by.set(k, r);
  }
  return [...by.values()].filter((r) => r.count >= least).sort((a, b) => b.count - a.count || b.cost - a.cost);
}

interface Complaint { id: string; ticketNumber: string; customerName: string; type: string; description: string; openedAt: string }
/** Things already in Biscuit CRM that look like faults nobody has written down, from the last 60 days. */
export function notWrittenDown(d: { faults: Fault[]; checks: QualityCheck[]; back: GoodsBack[]; tickets: Complaint[] }, today: string): NewFault[] {
  const had = new Set(d.faults.map((f) => f.sourceId)), recent = (iso?: string) => !!iso && daysBetween(iso.slice(0, 10), today) <= 60;
  const out: NewFault[] = [
    ...d.checks.filter((c) => c.status === 'done' && c.failed && recent(c.decidedAt)).map((c): NewFault => ({ from: 'delivery', sourceId: `check:${c.id}`, what: `${c.failed} of ${c.quantity} × ${c.name} failed: ${c.reason || 'no reason given'}`, serious: false, foundOn: c.decidedAt!.slice(0, 10), sku: c.sku, item: c.name, vendor: c.vendorName || undefined, qty: c.failed, about: c.poNumber, doneNow: c.outcome === 'return' ? 'Going back to the supplier' : 'Written off' })),
    // Changing your mind isn't a fault.
    ...d.back.filter((g) => ['Faulty', 'Damaged on the way', 'Wrong item sent', 'Too many sent'].includes(g.why) && recent(g.arrivedAt)).map((g): NewFault => ({ from: 'back', sourceId: `back:${g.id}`, what: `${g.qty} × ${g.name} sent back: ${g.why.toLowerCase()}`, serious: false, foundOn: g.arrivedAt.slice(0, 10), sku: g.sku, item: g.name, qty: g.qty, about: `${g.orderNumber}, ${g.customer}` })),
    ...d.tickets.filter((t) => (t.type === 'Complaint' || t.type === 'Damaged Item') && recent(t.openedAt)).map((t): NewFault => ({ from: 'complaint', sourceId: `ticket:${t.id}`, what: t.description.trim().split('\n')[0].slice(0, 200) || t.type, serious: false, foundOn: t.openedAt.slice(0, 10), about: `${t.ticketNumber}, ${t.customerName}` })),
  ];
  return out.filter((f) => !had.has(f.sourceId)).sort((a, b) => b.foundOn.localeCompare(a.foundOn));
}

// ---------------------------------------------------------------- suppliers

type PO = POLike & { id: string; poNumber: string; vendorName?: string; status: string; /** The day the supplier said it would all be here. */ dueBy?: string; receivedAt?: string };
export async function setDueBy(poId: string, day: string): Promise<void> {
  if (day && !isDay(day)) throw new Error('Choose a day.');
  const pos = db.table('purchaseOrders');
  await db.transaction('rw', pos, async () => { const po = await pos.get(poId); if (!po) throw new Error('That order isn’t here any more.'); await pos.put({ ...po, dueBy: day || undefined }); });
}
/** Whether an order came when it was promised. Null when there was no promise, or it isn't due yet. */
export function onTime(po: PO, today: string): boolean | null {
  if (!po.dueBy || ['Cancelled', 'Draft'].includes(po.status)) return null;
  if (po.status === 'Received') return po.receivedAt ? po.receivedAt.slice(0, 10) <= po.dueBy : null;
  return po.dueBy < today ? false : null;
}
export interface SupplierRecord { vendor: string; promised: number; late: number; checked: number; failed: number; faults: number }
/** The figures behind each supplier, not a mark out of ten: with a handful of orders, a score would look surer than it is. */
export function supplierRecords(pos: PO[], checks: QualityCheck[], faults: Fault[], today: string): SupplierRecord[] {
  const by = new Map<string, SupplierRecord>(), at = (v?: string) => { const name = v?.trim(); if (!name) return null; const k = name.toLowerCase(), r = by.get(k) ?? { vendor: name, promised: 0, late: 0, checked: 0, failed: 0, faults: 0 }; by.set(k, r); return r; };
  const year = (d?: string) => !!d && daysBetween(d.slice(0, 10), today) <= 365;
  for (const p of pos) { const t = onTime(p, today); if (t === null || !year(p.dueBy) || !poLines(p).length) continue; const r = at(p.vendorName); if (r) { r.promised++; if (!t) r.late++; } }
  for (const c of checks) if (c.status === 'done' && year(c.decidedAt)) { const r = at(c.vendorName); if (r) { r.checked += c.quantity; r.failed += c.failed ?? 0; } }
  for (const f of faults) if (year(f.foundOn)) { const r = at(f.vendor); if (r) r.faults++; }
  const bad = (r: SupplierRecord) => (r.promised ? r.late / r.promised : 0) + (r.checked ? r.failed / r.checked : 0);
  return [...by.values()].filter((r) => r.promised || r.checked || r.faults).sort((a, b) => bad(b) - bad(a) || b.faults - a.faults || a.vendor.localeCompare(b.vendor));
}
