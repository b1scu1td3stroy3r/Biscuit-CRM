import { beforeEach, describe, expect, it } from 'vitest';
import { saveStructure } from '../packages/storage/src/approvals';
import { loadBook, needsTwo, storedBook, teamBankState } from '../packages/storage/src/bankVotes';
import { preset, normaliseStructure } from '../packages/storage/src/businessStructure';
import { db } from '../packages/storage/src/db';
import { localDocs } from '../packages/storage/src/localDocs';
import { BANK_KEY, BankDetails, storedBanksAndChecks } from '../packages/storage/src/paymentGuard';
import { makePaymentFile } from '../packages/storage/src/supplierPayments';
import { acceptBankRule, BANK_VOTE, Cast, castBankVote, followBankVotes, setBankRule, votesIn } from '../packages/storage/src/sync/bankVoteSync';
import { newSyncState, SyncEngine } from '../packages/storage/src/sync/engine';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';

const SP = 'fin', KENT = 'Kent Sugar';
const REAL: BankDetails = { sortCode: '200000', accountNumber: '11111111' }, OTHER: BankDetails = { sortCode: '309999', accountNumber: '22222222' };
let cloud: MemoryCloud, clock: number;
/** One browser: its own sync state and saved documents, signed in as somebody. The typed name is deliberately unhelpful. */
class Device {
  engine: SyncEngine; docs: any[] = [];
  constructor(readonly user: string, typed = 'Someone') { this.engine = new SyncEngine(new MemoryLogStore(cloud, user), newSyncState(undefined, typed), () => ++clock); }
  async on<T>(f: () => Promise<T>): Promise<T> {
    await db.localDocs.clear(); await db.localDocs.bulkPut(this.docs);
    for (const k of [BANK_KEY, 'biscuit_crm_supplier_bank_votes', 'biscuit_crm_supplier_bank_checks'] as const) localDocs.setItem(k, this.docs.find((d) => d.key === k)?.value ?? '');
    await db.localDocs.clear(); await db.localDocs.bulkPut(this.docs);
    try { return await f(); } finally { this.docs = await db.localDocs.toArray(); }
  }
  type = (b: BankDetails, who = KENT) => this.on(async () => { const { banks } = await storedBanksAndChecks(); await db.localDocs.put({ key: BANK_KEY, value: JSON.stringify({ ...banks, [who.toLowerCase()]: b }), updatedAt: '' }); });
  sync = () => this.on(async () => { await this.engine.sync(SP); await followBankVotes(this.engine, SP); });
  cast = async (act: Cast['act'], seen: BankDetails, more: Partial<Cast> = {}) => { await this.on(() => castBankVote(this.engine, SP, { supplier: KENT, seen, act, name: this.user, how: act === 'confirmed' ? 'rang' : undefined, number: '01632 960001', ...more })); await this.sync(); };
  state = () => this.on(async () => teamBankState(KENT, (await storedBanksAndChecks()).banks, await storedBook()));
  rule = async (on: boolean, owners: Record<string, string> = {}) => { setBankRule(this.engine, SP, { on, owners, name: this.user }); await this.sync(); };
  two = () => this.on(async () => needsTwo({}, await storedBook()));
  pay = () => this.on(() => makePaymentFile({ ids: ['b1'], format: 'csv', payer: { accountName: 'Oak', sortCode: '401234', accountNumber: '12345678' } }));
}
const settle = async (...d: Device[]) => { for (let i = 0; i < 2; i++) for (const x of d) await x.sync(); };

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  cloud = new MemoryCloud(); cloud.createSpace(SP, 'Finance', { ann: 'write', bob: 'write' }); clock = 1_800_000_000_000;
  await saveStructure({ ...preset('flat'), twoForPayments: true });
  await db.table('financialTransactions').put({ id: 'b1', counterparty: KENT, grossAmount: 50, category: 'Supplier Payable', status: 'Pending', date: '2026-12-27' });
});

describe('two people for supplier bank details', () => {
  it('one enters, another confirms, and only then can either pay', async () => {
    const ann = new Device('ann'), bob = new Device('bob');
    await ann.type(REAL);
    expect((await ann.state()).state).toBe('new');
    await ann.cast('entered', REAL); await settle(bob, ann);
    expect(await ann.state()).toMatchObject({ state: 'waiting', mine: true });
    expect(await bob.state()).toMatchObject({ state: 'waiting', mine: false, enteredBy: 'ann' });
    for (const d of [ann, bob]) await expect(d.pay()).rejects.toThrow(/second person/);
    await expect(ann.cast('confirmed', REAL)).rejects.toThrow(/somebody else/);
    await bob.cast('confirmed', REAL); await settle(ann);
    expect(await ann.state()).toMatchObject({ state: 'ok', enteredBy: 'ann', last: { by: 'bob', how: 'rang', number: '01632 960001' } });
    expect((await ann.pay()).count).toBe(1);
  });

  it('one person with two devices is still one person, on each of them', async () => {
    const one = new Device('ann', 'Ann'), two = new Device('ann', 'Definitely Bob');
    await one.type(REAL); await one.cast('entered', REAL); await settle(two, one);
    // A device that has never written here doesn't know whose it is yet, so it may try. It counts for nothing.
    await two.cast('confirmed', REAL); await settle(one, two);
    for (const d of [one, two]) expect(await d.state()).toMatchObject({ state: 'waiting', mine: true });
    await expect(two.cast('confirmed', REAL)).rejects.toThrow(/somebody else/);
    // Even if the check in the app is skipped, the vote doesn't count anywhere.
    two.engine.put(SP, BANK_VOTE, 'forged', { supplier: KENT, ...REAL, act: 'confirmed', how: 'rang', name: 'Bob', author: 'bob', at: '2026-12-27' });
    await settle(two, one);
    for (const d of [one, two]) { expect((await d.state()).state).toBe('waiting'); await expect(d.pay()).rejects.toThrow(); }
  });

  it('a changed digit starts again, and the old confirmation doesn’t come back with the old number', async () => {
    const ann = new Device('ann'), bob = new Device('bob');
    await ann.type(REAL); await ann.cast('entered', REAL); await settle(bob); await bob.cast('confirmed', REAL); await settle(ann, bob);
    await ann.type(OTHER);
    expect(await ann.state()).toMatchObject({ state: 'changed', last: REAL });
    await expect(ann.pay()).rejects.toThrow(/second person/);
    await ann.cast('entered', OTHER); await settle(bob, ann);
    expect(await bob.state()).toMatchObject({ state: 'waiting', last: REAL });
    await expect(bob.cast('confirmed', OTHER, { how: 'paid' })).rejects.toThrow(/different from the ones confirmed/);
    // Bob rejects it and puts the right ones back: now it's Ann who has to confirm.
    await bob.type(REAL); await bob.cast('entered', REAL); await settle(ann, bob);
    expect([(await ann.state()), (await bob.state())]).toMatchObject([{ state: 'waiting', mine: false }, { state: 'waiting', mine: true }]);
  });

  it('changing a colleague’s vote only makes it yours', async () => {
    const ann = new Device('ann'), bob = new Device('bob');
    await ann.type(REAL); await ann.cast('entered', REAL); await settle(bob); await bob.cast('confirmed', REAL); await settle(ann);
    const his = votesIn(ann.engine, SP).find((v) => v.act === 'confirmed')!;
    // Ann points Bob's confirmation at her own account, and enters it herself.
    ann.engine.put(SP, BANK_VOTE, his.id, { ...his, ...OTHER } as any);
    await ann.type(OTHER); await ann.cast('entered', OTHER).catch(() => {}); await settle(bob, ann);
    for (const d of [ann, bob]) { await d.type(OTHER); expect((await d.state()).state).not.toBe('ok'); await expect(d.pay()).rejects.toThrow(/second person/); }
  });

  it('two people changing it at once stay on hold, and everyone sees the same', async () => {
    const ann = new Device('ann'), bob = new Device('bob');
    await ann.type(REAL); await bob.type(OTHER);
    await ann.on(() => castBankVote(ann.engine, SP, { supplier: KENT, seen: REAL, act: 'entered', name: 'ann' }));
    await bob.on(() => castBankVote(bob.engine, SP, { supplier: KENT, seen: OTHER, act: 'entered', name: 'bob' }));
    await settle(ann, bob);
    const [a, b] = [await ann.on(storedBanksAndChecks), await bob.on(storedBanksAndChecks)];
    expect(a.banks).toEqual(b.banks);
    expect([(await ann.state()).state, (await bob.state()).state]).toEqual(['waiting', 'waiting']);
  });

  it('keeps what someone is typing, until there’s something newer from the team', async () => {
    const ann = new Device('ann'), bob = new Device('bob');
    await ann.type(REAL); await ann.cast('entered', REAL); await settle(bob);
    await bob.type(OTHER); await bob.sync();
    expect((await bob.on(storedBanksAndChecks)).banks['kent sugar']).toEqual(OTHER);
    await expect(bob.cast('confirmed', REAL)).rejects.toThrow(/changed since you opened/);
  });

  it('ignores nonsense, and a supplier called __proto__ is only a name', async () => {
    const ann = new Device('ann'), bob = new Device('bob');
    for (const [i, d] of [{}, { supplier: KENT, act: 'entered' }, { supplier: KENT, ...REAL, act: 'boss' }, { supplier: 7, ...REAL, act: 'confirmed' }].entries()) ann.engine.put(SP, BANK_VOTE, `x${i}`, d as any);
    ann.engine.put(SP, BANK_VOTE, 'p', { supplier: '__proto__', ...REAL, act: 'entered', name: '\u202eBob', at: 'never' });
    await settle(ann, bob);
    const book = await bob.on(async () => storedBook());
    expect(book.votes).toEqual([expect.objectContaining({ supplier: '__proto__', name: 'Bob', at: '', author: 'ann' })]);
    expect(({} as any).sortCode).toBeUndefined();
    expect(loadBook().votes.length).toBe(1);
  });

  it('off is exactly as before, and the choice survives being tidied and shared', async () => {
    expect(normaliseStructure({ twoForPayments: true }).twoForPayments).toBe(true);
    expect(normaliseStructure({ twoForPayments: 'yes' as any }).twoForPayments).toBeUndefined();
    await saveStructure(preset('flat'));
    const ann = new Device('ann'); await ann.type(REAL);
    await expect(ann.pay()).rejects.toThrow('their bank details haven’t been confirmed, so this payment is on hold');
  });
});

describe('whose rule it is', () => {
  beforeEach(() => { cloud.createSpace(SP, 'Finance', { ann: 'write', bob: 'write', cat: 'write' }); return saveStructure(preset('flat')); });

  it('only the person who set it can turn it off, and a stranger’s setting is only a request', async () => {
    const ann = new Device('ann'), bob = new Device('bob'), cat = new Device('cat');
    await ann.rule(true); await settle(bob, cat, ann);
    await bob.type(REAL); await bob.rule(false); await settle(ann, cat, bob);
    for (const d of [ann, bob, cat]) expect(await d.two()).toBe(true);
    await expect(bob.pay()).rejects.toThrow(/second person/);
    expect((await cat.on(storedBook)).claim).toMatchObject({ on: false, author: 'bob' });
    // Cat accepts, on her own computer only. Ann can still change hers.
    await cat.on(acceptBankRule); await cat.sync();
    expect([await cat.two(), await ann.two()]).toEqual([false, true]);
    await ann.rule(false); await settle(bob, ann);
    expect([await ann.two(), await bob.two()]).toEqual([false, false]);
  });

  it('nobody can take it over by editing it, or by setting it at the same moment', async () => {
    const ann = new Device('ann'), bob = new Device('bob');
    await ann.rule(true); await settle(bob);
    setBankRule(ann.engine, SP, { on: true, owners: {}, name: 'ann' }); setBankRule(bob.engine, SP, { on: false, owners: {}, name: 'ann' });
    await settle(ann, bob);
    for (const d of [ann, bob]) expect((await d.on(storedBook)).rule).toMatchObject({ on: true, author: 'ann' });
  });

  it('on a shared folder, one person with two computers is one person, and an unknown computer is nobody', async () => {
    const [k1, k2, k3] = ['a', 'b', 'c'].map((x) => `key:${x.repeat(20)}`);
    cloud.createSpace(SP, 'Finance', { [k1]: 'write', [k2]: 'write', [k3]: 'write' });
    const one = new Device(k1), two = new Device(k2), bob = new Device(k3);
    await one.rule(true); await settle(two, bob);
    await one.type(REAL); await one.cast('entered', REAL); await settle(two, bob);
    expect(await bob.state()).toMatchObject({ state: 'waiting', unowned: true });
    await one.rule(true, { [k1]: 'Ann', [k2]: ' ann ' }); await settle(two, bob, one);
    for (const d of [two, bob]) await d.cast('confirmed', REAL).catch(() => {});
    await settle(one, two, bob);
    for (const d of [one, two, bob]) await expect(d.pay()).rejects.toThrow(/second person/);
    await expect(two.cast('confirmed', REAL)).rejects.toThrow(/somebody else/);
    await one.rule(true, { [k1]: 'Ann', [k2]: 'Ann', [k3]: 'Bob' }); await settle(two, bob, one);
    await bob.cast('confirmed', REAL).catch(() => {}); await settle(one, bob);
    expect((await one.state()).state).toBe('ok');
    expect((await one.pay()).count).toBe(1);
  });

  it('nobody can put a computer down to somebody else but the person whose rule it is', async () => {
    const [k1, k2] = ['a', 'b'].map((x) => `key:${x.repeat(20)}`);
    cloud.createSpace(SP, 'Finance', { [k1]: 'write', [k2]: 'write' });
    const ann = new Device(k1), bob = new Device(k2);
    await ann.rule(true, { [k1]: 'Ann' }); await settle(bob);
    await bob.rule(true, { [k1]: 'Ann', [k2]: 'Bob' }); await settle(ann, bob);
    expect((await ann.on(storedBook)).rule!.owners).toEqual({ [k1]: 'Ann' });
  });
});
