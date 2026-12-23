import { describe, expect, it } from 'vitest';
import type { Contact } from '../packages/storage/src/db';
import { SyncEngine, newSyncState } from '../packages/storage/src/sync/engine';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';
import { BridgeMeta, fingerprint, LocalContacts, runContactSync, syncableData } from '../packages/storage/src/sync/contactBridge';

class FakeTable implements LocalContacts {
  rows = new Map<number, Contact>();
  private next = 1;
  async all() {
    return [...this.rows.values()].map((c) => ({ ...c }));
  }
  async add(c: Contact) {
    const id = this.next++;
    this.rows.set(id, { ...c, id });
    return id;
  }
  async update(id: number, changes: Partial<Contact>) {
    const row = this.rows.get(id);
    if (!row) return;
    const merged: any = { ...row, ...changes };
    for (const [k, v] of Object.entries(changes)) if (v === undefined) delete merged[k];
    this.rows.set(id, merged);
  }
  async remove(id: number) {
    this.rows.delete(id);
  }
  byName(name: string) {
    return [...this.rows.values()].find((c) => c.name === name);
  }
}

function device(cloud: MemoryCloud, user: string, clock: { t: number }) {
  return {
    engine: new SyncEngine(new MemoryLogStore(cloud, user), newSyncState(`${user}-laptop`, user), () => (clock.t += 1000)),
    table: new FakeTable(),
    meta: { known: {} } as BridgeMeta,
  };
}

const contact = (over: Partial<Contact> = {}): Contact => ({ accountNumber: 'ACC-1', name: 'Jo Bloggs', email: 'jo@example.com', phone: '07700900123', stage: 'Lead', ...over }) as Contact;

function setup() {
  const cloud = new MemoryCloud();
  cloud.createSpace('sales', 'Sales', { priya: 'write', tom: 'write', ana: 'read' });
  const clock = { t: 1_700_000_000_000 };
  return { cloud, priya: device(cloud, 'priya', clock), tom: device(cloud, 'tom', clock), ana: device(cloud, 'ana', clock) };
}

const run = (d: ReturnType<typeof device>) => runContactSync(d.engine, d.table, 'sales', d.meta);

describe('contact sync bridge', () => {
  it('keeps device-only fields out of what is shared', () => {
    const data = syncableData(contact({ id: 7, synced: false, syncHash: 'x', syncId: 'y', ownerId: 3, internalNotes: 'n' } as any));
    expect(data).toEqual({ accountNumber: 'ACC-1', name: 'Jo Bloggs', email: 'jo@example.com', phone: '07700900123', stage: 'Lead', internalNotes: 'n' });
    expect(fingerprint({ a: 1, b: [1, { c: 2 }] })).toBe(fingerprint({ b: [1, { c: 2 }], a: 1 }));
  });

  it('shares a new contact and an edit between two people', async () => {
    const { priya, tom } = setup();
    await priya.table.add(contact());
    const first = await run(priya);
    expect(first.recorded).toBe(1);
    expect(first.report.pushed.sales).toBe(1);

    const t1 = await run(tom);
    expect(t1.applied.added).toBe(1);
    const tomsJo = tom.table.byName('Jo Bloggs')!;
    expect(tomsJo).toMatchObject({ email: 'jo@example.com', synced: true });
    expect(tomsJo.syncId).toBe(priya.table.byName('Jo Bloggs')!.syncId);

    await tom.table.update(tomsJo.id!, { stage: 'Sales', dealValue: 5000 });
    await run(tom);
    const p2 = await run(priya);
    expect(p2.applied.updated).toBe(1);
    expect(priya.table.byName('Jo Bloggs')).toMatchObject({ stage: 'Sales', dealValue: 5000 });

    // Nothing changed: nothing is recorded or applied.
    const quiet = await run(priya);
    expect(quiet.recorded).toBe(0);
    expect(quiet.applied).toEqual({ added: 0, updated: 0, removed: 0 });
  });

  it('spreads deletions, soft and hard', async () => {
    const { priya, tom } = setup();
    await priya.table.add(contact());
    await priya.table.add(contact({ accountNumber: 'ACC-2', name: 'Sam Smith', email: 'sam@example.com' }));
    await run(priya);
    await run(tom);
    expect(tom.table.rows.size).toBe(2);

    await priya.table.update(priya.table.byName('Jo Bloggs')!.id!, { isDeleted: true });
    await priya.table.remove(priya.table.byName('Sam Smith')!.id!);
    await run(priya);
    const t = await run(tom);
    expect(t.applied.removed).toBe(2);
    expect(tom.table.rows.size).toBe(0);
  });

  it('does not treat contacts not yet downloaded as deleted', async () => {
    const { priya, tom } = setup();
    await priya.table.add(contact());
    await run(priya);
    // Tom's first run downloads Jo; nothing should be removed.
    const t = await run(tom);
    expect(t.recorded).toBe(0);
    await run(priya);
    expect(priya.table.rows.size).toBe(1);
  });

  it('keeps both versions when two people edit at once, and resolving settles it everywhere', async () => {
    const { priya, tom } = setup();
    await priya.table.add(contact());
    await run(priya);
    await run(tom);

    await priya.table.update(priya.table.byName('Jo Bloggs')!.id!, { phone: '07700900111' });
    await tom.table.update(tom.table.byName('Jo Bloggs')!.id!, { phone: '07700900222' });
    await run(priya);
    const t = await run(tom);
    const p = await run(priya);
    expect(t.conflicts).toHaveLength(1);
    expect(p.conflicts).toHaveLength(1);
    const c = p.conflicts[0];
    const phones = [c.data.phone, ...c.conflicts.map((x) => x.data.phone)].sort();
    expect(phones).toEqual(['07700900111', '07700900222']);
    // Both devices show the same winner while it is unresolved.
    expect(priya.table.byName('Jo Bloggs')!.phone).toBe(tom.table.byName('Jo Bloggs')!.phone);

    const keep = [c, ...c.conflicts].find((v) => v.data.phone === '07700900111')!.version;
    priya.engine.resolve(c.id, keep);
    const after = await run(priya);
    expect(after.conflicts).toHaveLength(0);
    const t2 = await run(tom);
    expect(t2.conflicts).toHaveLength(0);
    expect(tom.table.byName('Jo Bloggs')!.phone).toBe('07700900111');
    expect(priya.table.byName('Jo Bloggs')!.phone).toBe('07700900111');
  });

  it('never overwrites a local edit made during a sync', async () => {
    const { priya, tom } = setup();
    await priya.table.add(contact());
    await run(priya);
    await run(tom);
    await tom.table.update(tom.table.byName('Jo Bloggs')!.id!, { stage: 'Sales' });
    await run(tom);

    // Priya edits after her last fingerprint but before the incoming change is applied.
    const id = priya.table.byName('Jo Bloggs')!.id!;
    const engineSync = priya.engine.sync.bind(priya.engine);
    priya.engine.sync = async () => {
      await priya.table.update(id, { email: 'jo@new.example.com' });
      return engineSync();
    };
    await run(priya);
    expect(priya.table.byName('Jo Bloggs')!.email).toBe('jo@new.example.com');
  });

  it('lets read-only members receive but not send', async () => {
    const { priya, ana } = setup();
    await priya.table.add(contact());
    await run(priya);
    await run(ana);
    expect(ana.table.byName('Jo Bloggs')).toBeTruthy();
    await ana.table.update(ana.table.byName('Jo Bloggs')!.id!, { stage: 'Winback' });
    const a = await run(ana);
    expect(a.report.errors.sales?.kind).toBe('permission_denied');
    await run(priya);
    expect(priya.table.byName('Jo Bloggs')!.stage).toBe('Lead');
  });
});
