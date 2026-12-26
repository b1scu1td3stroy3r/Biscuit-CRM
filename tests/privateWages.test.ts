import { describe, expect, it } from 'vitest';
import { newSyncState, SyncEngine } from '../packages/storage/src/sync/engine';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';
import { applyRemoteChanges, BridgeMeta, LocalTable, recordLocalChanges, Row, shareMissing, TableSpec, withdrawPrivate } from '../packages/storage/src/sync/tableBridge';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';

const NOW = SYNCED_TABLES.find((t) => t.table === 'financialTransactions')!;
const BEFORE: TableSpec = { ...NOW, isPrivate: undefined };
const wage = { id: 'TX-W', category: 'Payroll', counterparty: 'Jo Bell', grossAmount: 2400 };
const bill = { id: 'TX-B', category: 'Supplier Payable', counterparty: 'Mill', grossAmount: 60 };

class Table implements LocalTable {
  rows = new Map<string, Row>();
  async all() { return [...this.rows.values()].map((r) => ({ ...r })); }
  async add(row: Row) { this.rows.set(row.id, { ...row }); }
  async update(key: any, c: Row) { const m: Row = { ...this.rows.get(key), ...c }; for (const k of Object.keys(c)) if (c[k] === undefined) delete m[k]; this.rows.set(key, m); }
  async remove(key: any) { this.rows.delete(key); }
}
function team() {
  const cloud = new MemoryCloud();
  cloud.createSpace('co', 'Company', { fin: 'write', md: 'write', sales: 'write', later: 'write' });
  const dev = (user: string, seesPay = false) => {
    const d = { t: new Table(), meta: { known: {} } as BridgeMeta, engine: new SyncEngine(new MemoryLogStore(cloud, user), newSyncState(`${user}-pc`, user)) };
    return { ...d, ids: () => [...d.t.rows.keys()].sort(), sync: async (spec = NOW) => {
      await withdrawPrivate(d.engine, d.t, spec, 'co', d.meta, seesPay);
      await recordLocalChanges(d.engine, d.t, spec, 'co', d.meta);
      await d.engine.sync('co');
      if (await shareMissing(d.engine, d.t, spec, 'co', d.meta)) await d.engine.push();
      await applyRemoteChanges(d.engine, d.t, spec, 'co', d.meta);
    } };
  };
  const sent = () => [...cloud.spaces.get('co')!.files.values()].map((f) => f.body).join('');
  return { fin: dev('fin', true), md: dev('md', true), sales: dev('sales'), later: dev('later'), sent };
}

describe('wages and team sync', () => {
  it('never leave the device; other transactions still do', async () => {
    const { fin, sales, sent } = team();
    await fin.t.add(wage); await fin.t.add(bill);
    for (let i = 0; i < 2; i++) { await fin.sync(); await sales.sync(); }
    expect(sales.ids()).toEqual(['TX-B']);
    expect(fin.ids()).toEqual(['TX-B', 'TX-W']);
    expect(sent()).not.toContain('Jo Bell');
  });
  it('already shared: taken back from other departments, kept where they were recorded and by Finance or the MD', async () => {
    const { fin, md, sales, later } = team();
    await fin.t.add(wage); await fin.t.add(bill);
    for (const d of [fin, md, sales]) await d.sync(BEFORE);
    expect(sales.ids()).toEqual(['TX-B', 'TX-W']);
    for (let i = 0; i < 3; i++) for (const d of [fin, md, sales, later]) await d.sync();
    expect(sales.ids()).toEqual(['TX-B']);
    expect(later.ids()).toEqual(['TX-B']);
    expect(fin.t.rows.get('TX-W')).toEqual(wage);
    expect(md.ids()).toEqual(['TX-B', 'TX-W']);
    expect(fin.engine.conflicts()).toEqual([]);
  });
  it('the recorder updating first doesn’t take them from the MD, and an old version’s wages aren’t accepted', async () => {
    const { fin, md, sales } = team();
    await fin.t.add(wage);
    for (const d of [fin, md, sales]) await d.sync(BEFORE);
    await fin.sync(); await md.sync(); await sales.sync();
    expect([fin, md, sales].map((d) => d.ids())).toEqual([['TX-W'], ['TX-W'], []]);
    await sales.t.add({ ...wage, id: 'TX-OLD' }); await sales.sync(BEFORE); await md.sync();
    expect(md.ids()).toEqual(['TX-W']);
  });
});
