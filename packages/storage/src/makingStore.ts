// packages/storage/src/makingStore.ts
//
// Saves what's being made (making.ts). Parts leave stock and the finished thing
// goes in together or not at all, through the same movements as everything else.

import { costsHidden } from './costs';
import { db } from './db';
import { newRecordId } from './contract/ids';
import { invoiceSeries } from './invoiceStore';
import { alreadyMade, Finish, isOpen, leftToMake, live, Make, realCost, Recipe, recipeProblem, Station, stillNeeds, tidy, usualUse } from './making';
import { available, normaliseSku } from './stock';
import { fillBackorders, findItem, moveStock } from './stockStore';
import { batchKey, holdings, movesOf, StockPart } from './warehouse';

const now = () => new Date().toISOString();
const today = () => new Date().toLocaleDateString('sv-SE');
const tables = () => [db.makes, db.inventory, db.stockMovements, db.table('dispatchOrders')];

export async function saveRecipe(r: Recipe): Promise<Recipe> {
  return db.transaction('rw', db.recipes, db.inventory, async () => {
    const [items, recipes] = [await db.inventory.toArray(), await db.recipes.toArray()];
    const nice: Recipe = { ...r, sku: normaliseSku(r.sku), name: items.find((i) => normaliseSku(i.sku) === normaliseSku(r.sku))?.name ?? r.name,
      parts: r.parts.map((p) => ({ ...p, sku: normaliseSku(p.sku), unit: p.unit?.trim() || undefined, waste: p.waste || undefined })), steps: r.steps.map((s) => ({ ...s, text: s.text.trim(), station: s.station || undefined })), updatedAt: now() };
    const problem = recipeProblem(nice, items, recipes) ?? (alreadyMade(nice, recipes) ? `There’s already a recipe for ${nice.name}. Change that one, or stop using it first.` : null);
    if (problem) throw new Error(problem);
    await db.recipes.put(nice);
    return nice;
  });
}
export const retireRecipe = (id: string, retired = true) => db.transaction('rw', db.recipes, async () => {
  const r = await db.recipes.get(id);
  if (!r) throw new Error('That recipe no longer exists.');
  if (!retired && alreadyMade(r, await db.recipes.toArray())) throw new Error(`There’s already another recipe for ${r.name}.`);
  await db.recipes.put({ ...r, retired: retired || undefined, updatedAt: now() });
});

export async function saveStation(s: Pick<Station, 'name' | 'hours' | 'days'>, id?: string): Promise<Station> {
  if (!s.name.trim()) throw new Error('Give it a name.');
  if (!(s.hours > 0 && s.hours <= 24)) throw new Error('Say how many hours a day it can work, up to 24.');
  if (!s.days.length) throw new Error('Choose the days it works.');
  const next: Station = { id: id ?? newRecordId(), name: s.name.trim(), hours: s.hours, days: [...s.days].sort(), updatedAt: now() };
  await db.stations.put(next);
  return next;
}
export const retireStation = async (id: string) => { await db.stations.update(id, { retired: true, updatedAt: now() }); };

/** The next number for this year. With team sync on, each device has its own run. */
export function nextMakeNumber(existing: { number: string }[], year = new Date().getFullYear()): string {
  const start = `${invoiceSeries('MO')}-${year}-`;
  const max = existing.reduce((m, x) => { const n = String(x.number).startsWith(start) ? String(x.number).slice(start.length) : ''; return /^\d+$/.test(n) ? Math.max(m, Number(n)) : m; }, 0);
  return `${start}${String(max + 1).padStart(4, '0')}`;
}

export async function planMake(p: { recipeId: string; quantity: number; due?: string; forOrder?: string; note?: string; by?: string }): Promise<Make> {
  return db.transaction('rw', db.makes, db.recipes, db.inventory, async () => {
    const r = await db.recipes.get(p.recipeId);
    if (!r || r.retired) throw new Error('That recipe isn’t in use any more.');
    const quantity = tidy(p.quantity), item = await findItem(r.sku);
    if (!(quantity > 0)) throw new Error('Say how many to make.');
    if (!item) throw new Error(`${r.name} isn’t in your stock any more.`);
    if (item.tracks === 'serial' && !Number.isInteger(quantity)) throw new Error('Things with serial numbers are made in whole numbers.');
    const m: Make = { id: newRecordId(), number: nextMakeNumber(await db.makes.toArray()), sku: r.sku, name: r.name, quantity, makes: r.makes, parts: r.parts.map((x) => ({ ...x, held: 0 })), steps: r.steps, rate: r.rate, other: r.other, outside: r.outside,
      status: 'planned', due: p.due || undefined, forOrder: p.forOrder, note: p.note?.trim() || undefined, finishes: [], createdAt: now(), by: p.by, updatedAt: now() };
    await db.makes.put(m);
    return m;
  });
}

const get = async (id: string): Promise<Make> => { const m = await db.makes.get(id); if (!m) throw new Error('That no longer exists.'); return m; };

/** Starts it, or looks again for parts that were short. Keeps what's free for it, so no order or job can take it. */
export async function holdParts(id: string, by?: string): Promise<Make> {
  return db.transaction('rw', tables(), async () => {
    const m = await get(id);
    if (!isOpen(m)) throw new Error('This has already been finished or cancelled.');
    const parts = [];
    for (const p of stillNeeds(m)) {
      const item = await findItem(p.sku), take = item ? Math.min(p.short, tidy(available(item))) : 0;
      if (take > 0) await moveStock({ sku: p.sku, type: 'reserve', onHandDelta: 0, reservedDelta: take, ref: m.number, note: `Kept for ${m.name}`, by });
      const { need: _n, short: _s, ...part } = p;
      parts.push({ ...part, held: tidy(p.held + take) });
    }
    const next: Make = { ...m, parts, status: 'started', startedOn: m.startedOn ?? today(), updatedAt: now() };
    await db.makes.put(next);
    return next;
  });
}

const letGo = async (m: Make, note: string, by?: string) => {
  for (const p of m.parts) if (p.held > 0) await moveStock({ sku: p.sku, type: 'release', onHandDelta: 0, reservedDelta: -p.held, ref: m.number, note, by });
  const skus = m.parts.filter((p) => p.held > 0).map((p) => p.sku);
  for (const s of skus) await fillBackorders(s, by);
  return m.parts.map((p) => ({ ...p, held: 0 }));
};

export async function cancelMake(id: string, by?: string): Promise<void> {
  await db.transaction('rw', tables(), async () => {
    const m = await get(id);
    if (!isOpen(m)) throw new Error('This has already been finished or cancelled.');
    if (live(m).length) throw new Error('Some have been made. Choose “That’s all of them” instead.');
    await db.makes.put({ ...m, parts: await letGo(m, 'Cancelled', by), status: 'cancelled', updatedAt: now() });
  });
}

/** Stops with fewer than planned. */
export async function stopMake(id: string, by?: string): Promise<void> {
  await db.transaction('rw', tables(), async () => {
    const m = await get(id);
    if (m.status !== 'started' || !live(m).length) throw new Error('Nothing has been made yet. Cancel it instead.');
    await db.makes.put({ ...m, parts: await letGo(m, 'Finished with some left over', by), status: 'done', doneAt: now(), updatedAt: now() });
  });
}

export async function tickStep(id: string, stepId: string, done: boolean, by?: string): Promise<void> {
  await db.transaction('rw', db.makes, async () => {
    const m = await get(id);
    if (m.status !== 'started') throw new Error('Start it first.');
    await db.makes.put({ ...m, steps: m.steps.map((s) => (s.id === stepId ? { ...s, doneAt: done ? now() : undefined, doneBy: done ? by : undefined } : s)), updatedAt: now() });
  });
}

export interface Done {
  /** How many had been recorded when the form was opened, so pressing twice, or two windows, can't record it twice. */
  after: number;
  good: number; scrap: number; why?: string; minutes: number;
  used: { sku: string; qty: number; /** Which batches and shelves. */ parts?: StockPart[] }[];
  /** Batches or serial numbers made, and where they went. */
  parts?: StockPart[];
  by?: string;
}

/** Records some made. Parts come off stock, the finished ones go on, and customers waiting get theirs. */
export async function recordMade(id: string, d: Done): Promise<Make> {
  return db.transaction('rw', tables(), async () => {
    const m = await get(id);
    if (m.status !== 'started') throw new Error(m.status === 'planned' ? 'Start it first.' : 'This has already been finished or cancelled.');
    if (m.finishes.length !== d.after) throw new Error('Someone else has just recorded some of these. Check what’s left, then try again.');
    const good = tidy(d.good), scrap = tidy(d.scrap), n = m.finishes.length;
    if (!(good >= 0) || !(scrap >= 0) || !(good + scrap > 0)) throw new Error('Say how many were made.');
    if (scrap && !d.why?.trim()) throw new Error('Say what went wrong with the others.');
    if (!(d.minutes >= 0)) throw new Error('Check the time it took.');
    const item = await findItem(m.sku);
    if (!item) throw new Error(`${m.name} isn’t in your stock any more.`);
    const given = d.parts?.filter((p) => p.qty), named = tidy((given ?? []).filter((p) => p.batch?.trim()).reduce((t, p) => t + p.qty, 0));
    if (item.tracks && good && named !== good) throw new Error(item.tracks === 'serial' ? `Add ${good} serial numbers.` : 'Give this batch a number.');

    const uses = new Map<string, Done['used'][number]>();
    for (const u of d.used) {
      const sku = normaliseSku(u.sku);
      if (!(u.qty >= 0)) throw new Error('Check how much of each part was used.');
      if (sku === normaliseSku(m.sku)) throw new Error(`${m.name} can’t be made out of itself.`);
      if (uses.has(sku)) throw new Error('The same part is there twice.');
      if (u.qty > 0) uses.set(sku, { ...u, sku, qty: tidy(u.qty) });
    }
    if (!uses.size && usualUse(m, good + scrap).some((p) => p.qty > 0)) throw new Error('Say what was used.');
    const moves = await db.stockMovements.toArray(), used: Finish['used'] = [];
    let parts = m.parts;
    for (const u of uses.values()) {
      const it = await findItem(u.sku), kept = parts.find((p) => normaliseSku(p.sku) === u.sku)?.held ?? 0, held = Math.min(kept, u.qty);
      if (!it) throw new Error(`${u.sku} isn’t in your stock.`);
      if (tidy(u.qty - held) > tidy(available(it))) throw new Error(`There ${kept + available(it) === 1 ? 'is' : 'are'} only ${tidy(kept + available(it))} of ${it.name} you can use, not ${u.qty}. Correct the stock count, or what was used.`);
      const own = u.parts?.filter((p) => p.qty > 0), old = own?.find((p) => p.batch && holdings(movesOf(it, moves)).some((h) => h.batch === batchKey(p.batch!) && h.expires && h.expires < today()));
      if (old) throw new Error(`Batch ${old.batch} of ${it.name} has expired.`);
      // The same movement if two people record this apart, so parts can't come off twice.
      await moveStock({ id: `make-${m.id}-${n}-${u.sku}`, sku: u.sku, type: 'used', onHandDelta: -u.qty, reservedDelta: -held, parts: own?.length ? own.map((p) => ({ ...p, qty: -p.qty })) : undefined, ref: m.number, note: `Used to make ${m.name}`, by: d.by });
      parts = parts.some((p) => normaliseSku(p.sku) === u.sku) ? parts.map((p) => (normaliseSku(p.sku) === u.sku ? { ...p, held: tidy(p.held - held) } : p)) : [...parts, { sku: u.sku, name: it.name, qty: 0, held: 0 }];
      used.push({ sku: u.sku, name: it.name, qty: u.qty, held, cost: it.unitCost, parts: own?.length ? own : undefined });
    }
    if (good) await moveStock({ id: `make-${m.id}-${n}-made`, sku: m.sku, type: 'made', onHandDelta: good, reservedDelta: 0, parts: given?.length ? given : undefined, ref: m.number, note: scrap ? `${scrap} more went wrong: ${d.why!.trim()}` : undefined, by: d.by });
    let next: Make = { ...m, parts, finishes: [...m.finishes, { at: now(), by: d.by, good, scrap, why: scrap ? d.why!.trim() : undefined, minutes: d.minutes, used, parts: given?.length ? given : undefined }], updatedAt: now() };
    const cost = realCost(next);
    // Only when it's all there: half a cost is worse than the old one.
    if (good && cost.each > 0 && !cost.missing.length) {
      next.finishes[n] = { ...next.finishes[n], was: item.unitCost, cost: cost.each };
      await db.inventory.update(item.id!, { unitCost: cost.each });
    }
    if (leftToMake(next) <= 0) next = { ...next, parts: await letGo(next, 'Finished with some left over', d.by), status: 'done', doneAt: now() };
    await db.makes.put(next);
    if (good) await fillBackorders(m.sku, d.by);
    return next;
  });
}

/** Takes back the last lot recorded, if the finished ones are still free. */
export async function undoMade(id: string, by?: string): Promise<Make> {
  return db.transaction('rw', tables(), async () => {
    const m = await get(id), n = m.finishes.map((f) => !f.undone).lastIndexOf(true), f = m.finishes[n];
    if (!f || m.status === 'cancelled') throw new Error('There’s nothing to undo.');
    const item = await findItem(m.sku);
    if (f.good) {
      if (!item || tidy(available(item)) < f.good) throw new Error(`Some of these have been sold, used or kept for an order. ${item && available(item) ? `Only ${tidy(available(item))} are free.` : 'None are free.'}`);
      await moveStock({ id: `make-${m.id}-${n}-unmade`, sku: m.sku, type: 'adjust', onHandDelta: -f.good, reservedDelta: 0, parts: f.parts?.map((p) => ({ ...p, qty: -p.qty })), ref: m.number, note: 'Recorded by mistake', by });
      if (f.cost != null && item.unitCost === f.cost) await db.inventory.update(item.id!, { unitCost: f.was });
    }
    let parts = m.parts;
    for (const u of f.used) {
      await moveStock({ id: `make-${m.id}-${n}-back-${u.sku}`, sku: u.sku, type: 'return', onHandDelta: u.qty, reservedDelta: u.held, parts: u.parts, ref: m.number, note: 'Recorded by mistake', by });
      parts = parts.map((p) => (normaliseSku(p.sku) === u.sku ? { ...p, held: tidy(p.held + u.held) } : p));
    }
    const next: Make = { ...m, parts, finishes: m.finishes.map((x, i) => (i === n ? { ...x, undone: true } : x)), status: 'started', doneAt: undefined, updatedAt: now() };
    await db.makes.put(next);
    return next;
  });
}

/** One draft order per supplier for what's short. Approving and sending them is the same as any other. */
export async function draftOrders(rows: { sku: string; name: string; qty: number; vendor?: string; unitCost?: number }[], numbers: (existing: any[]) => string): Promise<string[]> {
  const hidden = await costsHidden();
  return db.transaction('rw', db.table('purchaseOrders'), async () => {
    const by = new Map<string, typeof rows>(), out: string[] = [];
    for (const r of rows) by.set(r.vendor || '', [...(by.get(r.vendor || '') ?? []), r]);
    for (const [vendorName, ls] of by) {
      const poNumber = numbers(await db.table('purchaseOrders').toArray()), lines = ls.map((l) => ({ sku: l.sku, name: l.name, quantity: l.qty, unitCost: hidden ? undefined : Number(l.unitCost) || 0, receivedQty: 0 }));
      const amount = Math.round(lines.reduce((t, l) => t + l.quantity * l.unitCost, 0) * 100) / 100, one = lines.length === 1 ? lines[0] : undefined;
      await db.table('purchaseOrders').put({ id: newRecordId(), poNumber, vendorName, item: one?.name ?? `${lines.length} parts`, sku: one?.sku, description: lines.map((l) => `${l.quantity} × ${l.name}`).join(', '), quantity: one?.quantity ?? 1, ...(hidden ? {} : { unitPrice: one?.unitCost ?? amount, amount }), lines, status: 'Draft', createdAt: today(), recordedAt: now() });
      out.push(poNumber);
    }
    return out;
  });
}
