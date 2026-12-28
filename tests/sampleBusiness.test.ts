import { beforeEach, describe, expect, it, vi } from 'vitest';

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k), key: (i: number) => [...m.keys()][i] ?? null, get length() { return m.size; }, clear: () => m.clear() };
};
/** Loads Biscuit fresh, as a page load does: which database is open is decided once. */
const open = async () => {
  vi.resetModules();
  return {
    ws: await import('../packages/storage/src/workspace'), db: (await import('../packages/storage/src/db')).db, id: await import('../packages/storage/src/identity'),
    sample: await import('../packages/storage/src/sampleBusiness'), inv: await import('../packages/storage/src/invoicing'), vat: await import('../packages/storage/src/vat'),
    backup: await import('../packages/storage/src/driveBackup'), team: await import('../packages/storage/src/sync/teamSync'),
  };
};
const owner = { provider: 'local' as const, label: 'Sample owner' };

beforeEach(() => { vi.stubGlobal('localStorage', memory()); vi.stubGlobal('sessionStorage', memory()); });

describe('the sample business', () => {
  it('has its own database, never touches real records, and goes without a trace', async () => {
    let b = await open();
    const real = b.db.name;
    await b.db.contacts.add({ name: 'Real customer', email: 'real@example.com' } as any);
    localStorage.setItem('biscuit_crm_company_name', 'My real firm');
    b.ws.addOwner({ provider: 'google', id: 'g1', label: 'me@example.com' });
    b.ws.startSampleWorkspace(owner);
    b.id.saveIdentity(b.id.localIdentity('Sample owner', 'MD', true));

    b = await open();
    expect(b.ws.isSample()).toBe(true);
    expect(b.db.name).not.toBe(real);
    expect(localStorage.getItem('biscuit_crm_company_name')).toBeNull();
    await b.sample.seedSampleBusiness('2026-12-26');
    expect(await b.db.contacts.count()).toBe(6);
    await b.sample.seedSampleBusiness('2026-12-26'); // opening it again adds nothing
    expect(await (await import('../packages/storage/src/booksWaiting')).booksWaiting()).toMatchObject({ waiting: [], left: [] });
    expect(await b.db.contacts.count()).toBe(6);

    await expect(b.backup.backupTo({} as any)).rejects.toThrow('sample business');
    localStorage.setItem('biscuit_team_sync', JSON.stringify({ enabled: true, provider: 'folder', spaceId: 'co', spaceName: 'Company' }));
    expect(await b.team.runTeamSyncNow()).toBeNull();

    const sampleDb = b.db.name;
    await b.db.delete();
    b.ws.forgetWorkspace();
    b = await open();
    expect([b.db.name, b.ws.isSample()]).toEqual([real, false]);
    expect((await b.db.contacts.toArray()).map((c) => c.name)).toEqual(['Real customer']);
    expect(localStorage.getItem('biscuit_crm_company_name')).toBe('My real firm');
    expect(localStorage.getItem('biscuit_team_sync')).toBeNull();
    expect((await indexedDB.databases()).map((d) => d.name)).not.toContain(sampleDb);
    await b.db.delete();
  });

  it('adds up, covers each kind of invoice, and reaches nobody real', async () => {
    let b = await open();
    b.ws.startSampleWorkspace(owner);
    b.id.saveIdentity(b.id.localIdentity('Sample owner', 'MD', true));
    b = await open();
    await b.sample.seedSampleBusiness('2026-12-26');
    const [invoices, ledger, contacts, quotes] = await Promise.all([b.db.invoices.toArray(), b.db.journalEntries.toArray(), b.db.contacts.toArray(), b.db.quotes.toArray()]);
    expect(invoices.map((i) => b.inv.displayStatus(i, '2026-12-26')).sort()).toEqual(['draft', 'overdue', 'paid', 'part_paid', 'sent']);
    expect(quotes.map((q) => q.status).sort()).toEqual(['accepted', 'sent']);
    const owed = invoices.filter((i) => i.status !== 'draft').reduce((a, i) => a + b.inv.invoiceTotals(i).balance, 0);
    const debtors = ledger.reduce((a, e) => a + (e.debitAccount === b.vat.ACCOUNTS.debtors ? e.amount : 0) - (e.creditAccount === b.vat.ACCOUNTS.debtors ? e.amount : 0), 0);
    expect(debtors).toBeCloseTo(owed, 2);
    for (const c of contacts) {
      expect(c.email).toMatch(/@example\.com$/);
      expect(c.phone).toMatch(/^(01632 960|07700 900)\d{3}$/); // Ofcom's numbers for drama
    }
    // One left half-made when the browser closed starts again.
    await b.db.settings.delete('biscuit_sample_ready');
    await b.sample.seedSampleBusiness('2026-12-26');
    expect(await b.db.contacts.count()).toBe(6);
    await b.db.delete();
  });
});
