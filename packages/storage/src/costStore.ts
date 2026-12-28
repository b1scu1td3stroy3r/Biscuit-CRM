// packages/storage/src/costStore.ts
//
// Keeps what things cost to a group of people (costs.ts says where costs are).
// For someone in the group they stay on the records, with a mark saying which
// version they came from, so an edit made here can be told from a colleague's.
// Everyone else's records have them taken off.

import { db } from './db';
import { newRecordId } from './contract/ids';
import { COSTS, costsOn, fillFromStock, knowsCosts, withCosts, withoutCosts } from './costs';
import { COST, loadLocks, Locks, valueId } from './locks';
import { byId, groupList, ownerName } from './lockStore';
import { chatKey, TEAM_KEY } from './messageStore';
import { normaliseSku } from './stock';
import type { SyncEngine } from './sync/engine';
import { groupFor, Groups, stamp, stampAt, writeCopy } from './sync/lockedDetails';
import type { Team } from './sync/privateChannels';
import { fingerprint, outgoingData, RefIndex, Row, TableSpec } from './sync/tableBridge';
import { findRef } from './workBoardStore';

/** Whether this computer is in the group costs are kept to. True if they aren't locked at all. */
export async function seesCosts(): Promise<boolean> {
  const lock = (await loadLocks()).get(COST);
  return !lock || !!groupFor(byId(await groupList()), lock);
}
/** Who to ask about costs, and their entry on the team list if this computer knows it. */
export async function costKeeper(): Promise<{ name: string; id?: number } | null> {
  const lock = (await loadLocks()).get(COST);
  if (!lock) return null;
  const people = await db.employees.toArray(), team = (await db.settings.get(TEAM_KEY))?.value as Team | undefined;
  const c = team?.computers.find((x) => x.account === lock.owner), p = people.find((x) => lock.owner.includes('@') && x.email?.trim().toLowerCase() === lock.owner) ?? (c && findRef(people, c.person));
  return { name: p?.name ?? ownerName(lock, people), id: p?.id };
}

knowsCosts({ seesCosts, costKeeper });

const markOf = (sheet: string) => (sheet ? fingerprint({ sheet }) : '-');
// Orders first: a delivery can change what an item costs, and the rest are filled in from items.
const ORDER = ['purchaseOrder', 'stockItem', ...Object.keys(COSTS).filter((t) => t !== 'purchaseOrder' && t !== 'stockItem')];
/** Only what changed, so nothing else someone is typing is put back. */
const changesIn = (was: Row, next: Row): Row => { const out: Row = {}; for (const k of new Set([...Object.keys(was), ...Object.keys(next)])) if (was[k] !== next[k]) out[k] = next[k]; return out; };

/** Costs aren't locked any more. `clear` takes them off, for people who'll be sent them again by whoever unlocked them. */
export async function unmarkCosts(clear: boolean): Promise<void> {
  for (const type of ORDER) {
    const t = db.table(COSTS[type].table);
    await db.transaction('rw', t, async () => {
      for (const row of await t.toArray()) {
        const patch = changesIn(row, { ...(clear ? withoutCosts(type, row) : row), costN: undefined, costH: undefined });
        if (Object.keys(patch).length) await t.update(row.id, patch);
      }
    });
  }
}

/** Specs from before and after a lock is first heard of. */
export interface Before { before: TableSpec[]; after: TableSpec[]; ix?: RefIndex }
/** Keeps the costs on this computer's records in step with the group's, or takes them off for someone who isn't in it. */
export async function followCosts(locks: Locks, groups: Groups, fp: string, hashes?: Before): Promise<void> {
  const lock = locks.get(COST);
  if (!lock) return;
  const sees = !!groupFor(groups, lock) && !!fp, stock = new Map<string, number>(), arrived = new Map<string, { at: number; cost: number }>();
  if (sees) for (const i of await db.inventory.toArray()) if (Number(i.unitCost) > 0) stock.set(normaliseSku(i.sku || ''), Number(i.unitCost));
  // Read once: only a sync writes these, and looking each one up is slow with thousands of records.
  const held = new Map((await db.lockedValues.where('detail').equals(COST).toArray()).map((v) => [v.rec, v]));
  for (const type of ORDER) {
    const t = db.table(COSTS[type].table), before = hashes?.before.find((s) => s.entityType === type), after = hashes?.after.find((s) => s.entityType === type);
    await db.transaction('rw', t, db.lockedValues, async () => {
      for (const row of await t.toArray()) {
        const patch: Row = {};
        // The record itself hasn't changed. Without a new fingerprint every computer would send it again.
        if (before && after && row.syncHash && fingerprint(outgoingData(before, row, hashes!.ix)) === row.syncHash) {
          const h = fingerprint(outgoingData(after, row, hashes!.ix));
          if (h !== row.syncHash) patch.syncHash = h;
        }
        if (sees) Object.assign(patch, await keep(type, row));
        else Object.assign(patch, changesIn(row, { ...withoutCosts(type, row), ...('costN' in row ? { costN: undefined } : {}), ...('costH' in row ? { costH: undefined } : {}) }));
        if (Object.keys(patch).length) await t.update(row.id, patch);
      }
    });
  }

  /** What to change on one record, for someone in the group. Notes its new costs if they were changed here. */
  async function keep(type: string, row: Row): Promise<Row> {
    if (row.isDeleted) return {};
    const rec: string = row.syncId ?? newRecordId(), had = held.get(rec);
    let now: Row = row, patch: Row = {};
    // Booked in by someone who couldn't see what the order said it cost.
    const came = type === 'stockItem' ? arrived.get(normaliseSku(row.sku || '')) : undefined;
    if (came && (had ? came.at > stampAt(had.n) : row.unitCost == null)) now = { ...now, unitCost: came.cost };
    now = fillFromStock(type, now, (sku) => (sku ? stock.get(normaliseSku(sku)) : undefined));
    const sheet = costsOn(type, now), mark = markOf(sheet), edited = row.costH != null && row.costH !== mark;
    if (had && !edited && row.costN !== had.n) {
      now = withCosts(type, row, had.v);
      patch = { ...changesIn(row, now), costN: had.n, costH: markOf(costsOn(type, now)) };
    } else if (edited || (!had && sheet)) {
      const n = stamp(fp, had ? [had.n] : []), next = { id: valueId(COST, rec), rec, detail: COST, v: sheet || null, n, b: had?.n ?? '', by: fp, cid: lock!.cid };
      await db.lockedValues.put(next);
      held.set(rec, next);
      patch = { ...changesIn(row, now), costN: n, costH: mark, ...(row.syncId ? {} : { syncId: rec }) };
    }
    if (type === 'stockItem' && Number(now.unitCost) > 0) stock.set(normaliseSku(row.sku || ''), Number(now.unitCost));
    if (type === 'purchaseOrder') for (const r of Array.isArray(now.receipts) ? now.receipts : []) if (r?.costLater) for (const l of r.lines ?? []) {
      const at = Date.parse(r.at) || 0, sku = normaliseSku(l.sku || ''), cost = Number((now.lines ?? []).find((x: any) => normaliseSku(x.sku || '') === sku)?.unitCost);
      if (sku && cost > 0 && at > (arrived.get(sku)?.at ?? 0)) arrived.set(sku, { at, cost });
    }
    return patch;
  }
}

/** Costs by record, for putting on records as they arrive. Undefined for someone who can't see them. */
export async function costsByRecord(locks: Locks, groups: Groups): Promise<Map<string, unknown> | undefined> {
  return groupFor(groups, locks.get(COST)) ? new Map((await db.lockedValues.where('detail').equals(COST).toArray()).map((v) => [v.rec, v.v] as const)) : undefined;
}

/** Before each sync: what's been locked here since the last one, so it goes in the same file as the records it belongs to. */
export async function sendLocked(engine: SyncEngine, spaceId: string): Promise<void> {
  const locks = await loadLocks();
  if (!locks.size) return;
  const groups = byId(await groupList()), key = await chatKey().catch(() => null);
  await followCosts(locks, groups, key?.fp ?? '');
  if (!key || !engine.get(`chatkey-${key.fp}`)) return;
  for (const v of await db.lockedValues.toArray()) {
    const lock = locks.get(v.detail), g = groupFor(groups, lock);
    if (v.by !== key.fp || v.sent === v.n || !g || v.cid !== lock!.cid || engine.get(v.rec)?.deleted) continue;
    await writeCopy(engine, spaceId, g, key, v);
    await db.lockedValues.update(v.id, { sent: v.n });
  }
}
