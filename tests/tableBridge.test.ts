import { describe, expect, it } from 'vitest';
import { SyncEngine, newSyncState } from '../packages/storage/src/sync/engine';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';
import { applyRemoteChanges, BridgeMeta, LocalTable, recordLocalChanges, Row, syncableData, TableSpec } from '../packages/storage/src/sync/tableBridge';

class TextTable implements LocalTable {
  rows = new Map<string, Row>();
  async all() {
    return [...this.rows.values()].map((r) => ({ ...r }));
  }
  async add(row: Row) {
    this.rows.set(row.id, { ...row });
    return row.id;
  }
  async update(key: unknown, changes: Row) {
    const r = this.rows.get(key as string);
    if (!r) return;
    const m: Row = { ...r, ...changes };
    for (const [k, v] of Object.entries(changes)) if (v === undefined) delete m[k];
    this.rows.set(key as string, m);
  }
  async remove(key: unknown) {
    this.rows.delete(key as string);
  }
}

class AutoTable extends TextTable {
  private n = 1;
  async add(row: Row) {
    const id = this.n++;
    this.rows.set(String(id), { ...row, id });
    return id;
  }
  async update(key: unknown, changes: Row) {
    return super.update(String(key), changes);
  }
  async remove(key: unknown) {
    return super.remove(String(key));
  }
}

const PO: TableSpec = { entityType: 'purchaseOrder', table: 'purchaseOrders', key: 'text' };
const PROJECT: TableSpec = { entityType: 'project', table: 'projects', key: 'auto' };

function setup() {
  const cloud = new MemoryCloud();
  cloud.createSpace('ops', 'Operations', { priya: 'write', tom: 'write' });
  const clock = { t: 1_700_000_000_000 };
  const dev = (user: string) => ({
    engine: new SyncEngine(new MemoryLogStore(cloud, user), newSyncState(`${user}-pc`, user), () => (clock.t += 1000)),
    po: new TextTable(),
    proj: new AutoTable(),
    meta: { known: {} } as BridgeMeta,
  });
  return { priya: dev('priya'), tom: dev('tom') };
}

async function cycle(d: ReturnType<typeof setup>['priya']) {
  let recorded = 0;
  recorded += await recordLocalChanges(d.engine, d.po, PO, 'ops', d.meta);
  recorded += await recordLocalChanges(d.engine, d.proj, PROJECT, 'ops', d.meta);
  const report = await d.engine.sync();
  const a = await applyRemoteChanges(d.engine, d.po, PO, 'ops', d.meta);
  const b = await applyRemoteChanges(d.engine, d.proj, PROJECT, 'ops', d.meta);
  return { recorded, report, applied: { added: a.added + b.added, updated: a.updated + b.updated, removed: a.removed + b.removed } };
}

describe('general table bridge', () => {
  it('shares text-ID and auto-number tables in one cycle, keeping text IDs and dropping auto numbers', async () => {
    const { priya, tom } = setup();
    await priya.po.add({ id: 'PO-1', vendorName: 'Acme', amount: 120 });
    await priya.proj.add({ title: 'Shop fit-out' });
    const p = await cycle(priya);
    expect(p.recorded).toBe(2);
    const t = await cycle(tom);
    expect(t.applied.added).toBe(2);
    expect(tom.po.rows.get('PO-1')).toMatchObject({ vendorName: 'Acme', amount: 120, synced: true });
    const [proj] = await tom.proj.all();
    expect(proj.title).toBe('Shop fit-out');
    expect(syncableData(PROJECT, proj)).not.toHaveProperty('id');
  });

  it('gives an incoming record a new ID when a different local record already has that ID', async () => {
    const { priya, tom } = setup();
    await priya.po.add({ id: 'PO-1', vendorName: 'Acme' });
    await tom.po.add({ id: 'PO-1', vendorName: 'Bolt Ltd' });
    await cycle(priya);
    await cycle(tom);
    const toms = await tom.po.all();
    expect(toms).toHaveLength(2);
    expect(toms.find((r) => r.vendorName === 'Bolt Ltd')!.id).toBe('PO-1');
    expect(toms.find((r) => r.vendorName === 'Acme')!.id).not.toBe('PO-1');
    // And Tom's own PO-1 still reaches Priya as a separate record.
    await cycle(priya);
    expect((await priya.po.all()).map((r) => r.vendorName).sort()).toEqual(['Acme', 'Bolt Ltd']);
  });

  it('spreads edits and deletions for text-ID tables without changing the local key', async () => {
    const { priya, tom } = setup();
    await priya.po.add({ id: 'PO-7', vendorName: 'Acme', status: 'Draft' });
    await cycle(priya);
    await cycle(tom);
    await tom.po.update('PO-7', { status: 'Sent' });
    await cycle(tom);
    await cycle(priya);
    expect(priya.po.rows.get('PO-7')!.status).toBe('Sent');
    await priya.po.remove('PO-7');
    await cycle(priya);
    const t = await cycle(tom);
    expect(t.applied.removed).toBe(1);
    expect(tom.po.rows.size).toBe(0);
  });

  it('keeps a conflict on a purchase order for a person to settle', async () => {
    const { priya, tom } = setup();
    await priya.po.add({ id: 'PO-9', amount: 100 });
    await cycle(priya);
    await cycle(tom);
    await priya.po.update('PO-9', { amount: 110 });
    await tom.po.update('PO-9', { amount: 120 });
    await cycle(priya);
    await cycle(tom);
    await cycle(priya);
    const conflicts = priya.engine.conflicts();
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].entityType).toBe('purchaseOrder');
  });
});
