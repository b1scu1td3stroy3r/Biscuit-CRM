// packages/storage/src/warehouseStore.ts
//
// Shelves, moving stock between them, and counting one shelf. Stock itself only
// ever changes through moveStock (stockStore.ts).

import { db, InventoryItem } from './db';
import { newRecordId } from './contract/ids';
import { randomRef } from './refs';
import { findItem, moveStock } from './stockStore';
import { batchKey, gtin14, Held, heldAt, holdings, loose, movesOf, placeName, StockPart, StockPlace } from './warehouse';

const now = () => new Date().toISOString();

export async function savePlace(p: { site: string; name: string; barcode?: string }, id?: string): Promise<StockPlace> {
  const site = p.site.trim(), name = p.name.trim();
  if (!site || !name) throw new Error('Say which building and which shelf.');
  return db.transaction('rw', db.stockPlaces, async () => {
    const all = await db.stockPlaces.toArray(), was = id ? all.find((x) => x.id === id) : undefined;
    if (id && !was) throw new Error('That shelf no longer exists.');
    const barcode = (p.barcode?.trim() || was?.barcode || randomRef('BIN', 6)).toUpperCase();
    if (!/^[\x20-\x7e]{1,40}$/.test(barcode)) throw new Error('A label can only have plain letters, numbers and symbols, up to 40.');
    if (all.some((x) => x.id !== id && x.site.toLowerCase() === site.toLowerCase() && x.name.toLowerCase() === name.toLowerCase())) throw new Error(`There’s already a ${name} in ${site}.`);
    if (all.some((x) => x.id !== id && x.barcode.toUpperCase() === barcode)) throw new Error('Another shelf already has that label.');
    const row: StockPlace = { ...(was ?? { id: newRecordId() }), site, name, barcode, retired: undefined, updatedAt: now() };
    await db.stockPlaces.put(row);
    return row;
  });
}

/** Takes a shelf out of use. Its past stays readable. */
export async function retirePlace(id: string): Promise<void> {
  const [items, moves] = await Promise.all([db.inventory.toArray(), db.stockMovements.toArray()]);
  const full = items.find((i) => holdings(movesOf(i, moves)).some((h) => h.place === id));
  if (full) throw new Error(`${full.name} is still recorded there. Move it or count it first.`);
  await db.stockPlaces.update(id, { retired: true, updatedAt: now() });
}

async function itemAnd(sku: string) {
  const item = await findItem(sku);
  if (!item) throw new Error('That item no longer exists.');
  const held = holdings(movesOf(item, await db.stockMovements.toArray()));
  return { item, held, spare: loose(item.onHand, held) };
}

/**
 * Moves stock to a shelf, from another one or from what isn't put away. The total
 * doesn't change. Putting away can also say which batch it is.
 */
export async function moveTo(p: { sku: string; from: Pick<Held, 'place' | 'batch'> | 'loose'; to: string; qty: number; batch?: string; expires?: string; by?: string }): Promise<void> {
  if (!Number.isInteger(p.qty) || p.qty < 1) throw new Error('Say how many, as a whole number.');
  await db.transaction('rw', db.inventory, db.stockMovements, db.stockPlaces, async () => {
    const to = await db.stockPlaces.get(p.to);
    if (!to || to.retired) throw new Error('Choose where it’s going.');
    const { item, held, spare } = await itemAnd(p.sku);
    const there = p.from === 'loose' ? spare : heldAt(held, p.from);
    if (p.qty > there) throw new Error(there > 0 ? `There are only ${there} there.` : 'There aren’t any there.');
    if (p.from !== 'loose' && (p.from.place ?? '') === p.to) throw new Error('It’s already there.');
    const batch = p.from === 'loose' ? (p.batch?.trim() ? batchKey(p.batch) : undefined) : p.from.batch;
    if (p.from === 'loose' && item.tracks && !batch) throw new Error(item.tracks === 'serial' ? 'Add its serial number.' : 'Add its batch number.');
    const known = batch ? held.find((h) => h.batch === batch)?.expires : undefined;
    const parts: StockPart[] = [...(p.from === 'loose' ? [] : [{ place: p.from.place, batch, qty: -p.qty }]), { place: p.to, batch, expires: p.expires || known, qty: p.qty }];
    await moveStock({ sku: item.sku, type: 'transfer', onHandDelta: 0, reservedDelta: 0, parts, note: `To ${placeName(to)}`, by: p.by });
  });
}

/** Counts one shelf, or one batch on it. With neither, it counts what isn't put away. The difference goes on or off the total. */
export async function countAt(p: { sku: string; at: Pick<Held, 'place' | 'batch'>; counted: number; reason: string; by?: string }): Promise<number> {
  if (!Number.isInteger(p.counted) || p.counted < 0) throw new Error('Count in whole numbers, from 0.');
  return db.transaction('rw', db.inventory, db.stockMovements, async () => {
    const { item, held, spare } = await itemAnd(p.sku), somewhere = !!(p.at.place || p.at.batch);
    const delta = p.counted - (somewhere ? heldAt(held, p.at) : spare);
    if (!delta) return 0;
    if (item.onHand + delta < item.reserved) throw new Error(`${item.reserved} are reserved for orders, and this would leave ${item.onHand + delta}. Release some first, or count again.`);
    await moveStock({ sku: item.sku, type: 'adjust', onHandDelta: delta, reservedDelta: 0, ...(somewhere ? { parts: [{ place: p.at.place, batch: p.at.batch, qty: delta }] } : {}), note: p.reason, by: p.by });
    return delta;
  });
}

/** Remembers an item's own barcode, so scanning finds it next time. */
export async function setBarcode(id: number, barcode: string): Promise<void> {
  const b = barcode.trim();
  const clash = b && (await db.inventory.toArray()).find((i: InventoryItem) => i.id !== id && i.barcode && (i.barcode === b || (gtin14(b) && gtin14(i.barcode) === gtin14(b))));
  if (clash) throw new Error(`${clash.name} already has that barcode.`);
  await db.inventory.update(id, { barcode: b || undefined, updatedAt: now() });
}
