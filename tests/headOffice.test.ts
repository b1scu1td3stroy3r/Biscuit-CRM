// Several companies' totals, side by side.
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../packages/storage/src/db';
import { trialBalance } from '../packages/storage/src/accountantPack';
import { addTotals, buildTotals, CompanyTotals, groupCsv, headOfficeSettings, NOT_CONSOLIDATED, openTotals, sealTotals, setGroupCode, sideBySide } from '../packages/storage/src/groupFile';
import { balanceReport, profitReport } from '../packages/storage/src/reports';
import { sealFile } from '../packages/storage/src/lockedFile';
import { usualDates } from '../components/HeadOffice';

const store = new Map<string, string>();
(globalThis as any).localStorage ??= { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) };
const FROM = '2026-04-01', TO = '2026-11-30';
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T = (n: number, over: Partial<CompanyTotals> = {}): CompanyTotals => ({ id: uuid(n), company: `Co ${n}`, currency: 'GBP', from: FROM, to: TO, madeAt: '2026-12-01T00:00:00Z', problems: 0, rows: [{ account: '1200 Bank', amount: 100 * n }, { account: '4000 Sales', amount: -100 * n }], ...over });
const last = (rows: any[], label: string) => rows.find((r) => r.label === label)?.values;

beforeEach(async () => { for (const t of db.tables) await t.clear(); });

describe('a company’s file', () => {
  it('has account totals and nothing about anyone', async () => {
    await db.settings.put({ key: 'biscuit_invoice_settings', value: { company: { name: 'Acme', sortCode: 'SECRET' } }, updatedAt: '' } as any);
    await db.journalEntries.bulkAdd([
      { entryDate: '2026-03-01', reference: 'SECRET', memo: 'SECRET', debitAccount: '1200 Bank', creditAccount: '4000 Sales', amount: 50 },
      { entryDate: '2026-05-01', reference: 'SECRET', memo: 'SECRET Jo Bloggs', debitAccount: '1200 Bank', creditAccount: '4000 Sales', amount: 20.1 },
      { entryDate: '2026-12-25', reference: 'later', memo: '', debitAccount: '1200 Bank', creditAccount: '4000 Sales', amount: 999 },
      { entryDate: 'nonsense', reference: '', memo: '', debitAccount: '1200 Bank', creditAccount: '4000 Sales', amount: 5 }] as any);
    await expect(buildTotals(FROM, TO)).rejects.toThrow(/code first/);
    const { code, id } = await setGroupCode();
    const t = await buildTotals(FROM, TO);
    expect(t).toMatchObject({ id, company: 'Acme', from: FROM, to: TO, currency: 'GBP', problems: 1, rows: [{ account: '1200 Bank', amount: 70.1 }, { account: '3200 Profit from Earlier Years', amount: -50 }, { account: '4000 Sales', amount: -20.1 }] });
    expect(JSON.stringify(t)).not.toContain('SECRET');
    const file = await sealTotals(t, code);
    expect(file).not.toMatch(/Acme|Sales|70\.1/);
    expect(await openTotals(file, code.toLowerCase().replace(/-/g, ' '))).toEqual(t);
    await setGroupCode(); // a new code, and still the same company
    expect((await headOfficeSettings())!.id).toBe(id);
    await expect(openTotals(file, (await headOfficeSettings())!.code)).rejects.toThrow(/doesn’t open/);
    await expect(setGroupCode('too short')).rejects.toThrow(/20 letters/);
  });
  it('won’t be made with nothing in it, no name, or dates the wrong way round', async () => {
    await setGroupCode();
    await expect(buildTotals(TO, FROM)).rejects.toThrow(/before the end/);
    await expect(buildTotals(FROM, TO)).rejects.toThrow(/name first/);
    await db.settings.put({ key: 'biscuit_invoice_settings', value: { company: { name: 'Acme' } }, updatedAt: '' } as any);
    await expect(buildTotals(FROM, TO)).rejects.toThrow(/nothing in the ledger/);
  });
});

describe('a file from somebody else', () => {
  const CODE = 'ABCD-EFGH-JKMN-PQRS-TVWX';
  const opens = async (over: any) => openTotals(await sealTotals({ ...T(1), ...over }, CODE), CODE);
  it.each([
    ['no company', { id: '../x' }, /which company/], ['bad dates', { to: '2026-02-31' }, /dates/], ['dates backwards', { from: '2027-01-01' }, /dates/],
    ['no currency', { currency: '<b>' }, /currency/], ['no rows', { rows: [] }, /missing/], ['rows not a list', { rows: 'x' }, /missing/],
    ['a figure that’s words', { rows: [{ account: 'x', amount: '5' }] }, /isn’t a number/], ['a huge figure', { rows: [{ account: 'x', amount: 1e300 }] }, /isn’t a number/],
    ['a figure missing', { rows: [{ account: '1200 Bank', amount: 5 }] }, /don’t balance/],
  ])('is refused: %s', async (_n, over, why) => { await expect(opens(over)).rejects.toThrow(why); });
  it('is refused if it’s another kind of Biscuit file, or changed', async () => {
    await expect(openTotals(await sealFile({ format: 'biscuit-accountant', version: 1, kind: 'books' }, T(1), CODE), CODE)).rejects.toThrow(/head office/);
    const f = JSON.parse(await sealTotals(T(1), CODE)); f.data = (f.data[0] === 'A' ? 'B' : 'A') + f.data.slice(1);
    await expect(openTotals(JSON.stringify(f), CODE)).rejects.toThrow(/doesn’t open/);
  });
});

describe('putting them together', () => {
  it('refuses to add up different dates or currencies, and says which', () => {
    expect(() => addTotals([T(1)], T(2, { to: '2026-10-31' }))).toThrow(/Co 2.*2026-10-31.*same dates/);
    expect(() => addTotals([T(1)], T(2, { currency: 'EUR' }))).toThrow(/Co 2.*EUR.*GBP/);
  });
  it('counts a company once: a newer file replaces it, an older one doesn’t', () => {
    const newer = T(1, { madeAt: '2026-12-05T00:00:00Z', to: '2026-12-31' });
    expect(addTotals([T(1)], newer)).toEqual([newer]); // the only one open, so its dates can change
    expect(() => addTotals([newer], T(1))).toThrow(/newer file/);
    expect(addTotals([T(1), T(2)], T(1, { madeAt: '2026-12-09T00:00:00Z' }))).toHaveLength(2);
  });
  it('keeps two accounts apart when companies gave them the same number', () => {
    const a = T(1, { rows: [{ account: '6100 Fuel', amount: 10 }, { account: '1200 Bank', amount: -10 }] }), b = T(2, { rows: [{ account: '6100 Training', amount: 7 }, { account: '1200  bank', amount: -7 }] });
    const { profit, balance } = sideBySide([a, b]);
    expect(profit.filter((r) => r.kind === 'account').map((r) => [r.label, r.values])).toEqual([['Fuel', [10, 0, 10]], ['Training', [0, 7, 7]]]);
    expect(balance.filter((r) => r.kind === 'account' && r.code === '1200')).toHaveLength(1);
  });
  it('gives the same figures as each company’s own reports, to the penny, and they add up', () => {
    let seed = 7; const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    const ACC = ['0010 Van', '1100 Debtors', '1200 Bank', '2100 Creditors', '2200 VAT', '3000 Capital', '4000 Sales', '4100 Other', '5000 Materials', '6100 Fuel', '7050 Wages', '8100 Bad debts', '9999 Suspense', 'No number'];
    for (let round = 0; round < 40; round++) {
      const ledgers = Array.from({ length: 3 }, () => Array.from({ length: 40 }, () => { const d = rnd(ACC.length), c = (d + 1 + rnd(ACC.length - 1)) % ACC.length; return { entryDate: `2026-${String(1 + rnd(12)).padStart(2, '0')}-15`, debitAccount: ACC[d], creditAccount: ACC[c], amount: (1 + rnd(99_999)) / 100 }; }));
      const open = ledgers.map((l, i) => { const t = trialBalance(l, FROM, TO); return T(i + 1, { rows: t.rows.map((r) => ({ account: r.account, amount: (Math.round(r.debit * 100) - Math.round(r.credit * 100)) / 100 })) }); });
      const all = sideBySide(open), col = [{ label: '', from: FROM, to: TO }];
      const near = (a: number[], b: number[]) => a.forEach((x, i) => expect(x).toBeCloseTo(b[i], 2));
      near(last(all.profit, 'Net profit, before tax').slice(0, 3), ledgers.map((l) => last(profitReport(l, col), 'Net profit, before tax')[0]));
      near(last(all.balance, 'Net assets').slice(0, 3), ledgers.map((l) => last(balanceReport(l, col, '2027-01-01'), 'Net assets')[0]));
      near(last(all.balance, 'Net assets'), last(all.balance, 'Total, which matches net assets'));
      for (const r of [...all.profit, ...all.balance]) if (r.values.length) expect(r.values[3]).toBeCloseTo(r.values[0] + r.values[1] + r.values[2], 2);
    }
  });
  it('says it isn’t consolidated, in the download too', () => {
    const csv = groupCsv([T(1), T(2)]);
    expect(csv[1]).toEqual([NOT_CONSOLIDATED]);
    expect(csv[3]).toEqual(['Code', 'Profit and loss', 'Co 1', 'Co 2', 'Simple total']);
    expect(csv.find((r) => r[1] === 'Sales')).toEqual(['4000', 'Sales', '100.00', '200.00', '300.00']);
    expect(sideBySide([])).toEqual({ profit: [], balance: [] });
  });
});

it('offers the year so far to the end of last month', () => {
  expect(usualDates('2026-12-28', 4)).toEqual({ from: '2026-04-01', to: '2026-11-30' });
  expect(usualDates('2026-04-10', 4)).toEqual({ from: '2025-04-01', to: '2026-03-31' });
  expect(usualDates('2027-01-05', 1)).toEqual({ from: '2026-01-01', to: '2026-12-31' });
});
