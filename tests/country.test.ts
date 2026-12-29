// A company somewhere other than the UK. Where it is gets read once, as the page
// loads, so each test loads everything afresh.
import Dexie from 'dexie';
import { IDBFactory } from 'fake-indexeddb';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';

const shared = vi.hoisted(() => ({ store: null as any }));
vi.mock('../packages/storage/src/sync/googleDriveStore', () => ({ GoogleDriveStore: class { constructor() { return shared.store; } } }));

const saved = new Map<string, string>();
const page = async () => { vi.resetModules(); const { db } = await import('../packages/storage/src/db'); await db.open(); return db; };
const MONEY: Record<string, string> = { GB: 'GBP', IE: 'EUR', US: 'USD', CA: 'CAD', AU: 'AUD', NZ: 'NZD' };
/** A browser that has never been used, for a company here. No country is a company that hasn't said. */
const fresh = async (where?: string, currency = MONEY[where ?? 'GB'] ?? 'GBP') => {
  saved.clear(); if (currency !== 'GBP') saved.set('biscuit_home_currency', currency); if (where) saved.set('biscuit_home_country', where);
  vi.stubGlobal('indexedDB', Dexie.dependencies.indexedDB = new IDBFactory() as any);
  return page();
};
beforeEach(() => { vi.stubGlobal('localStorage', { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v), removeItem: (k: string) => void saved.delete(k) }); });
const C = () => import('../packages/storage/src/country');
const store = () => import('../packages/storage/src/homeCurrencyStore');

describe('where a company is', () => {
  it('is the UK in pounds, or somewhere else, if it hasn’t said', async () => {
    await fresh(); expect([(await C()).country(), (await C()).chosenCountry()]).toEqual(['GB', null]);
    await fresh(undefined, 'USD'); expect([(await C()).country(), (await C()).locale()]).toEqual(['XX', 'en-GB']);
    await fresh('ZZ', 'EUR'); expect((await C()).country()).toBe('XX');
  });
  it('decides the tax, not the currency', async () => {
    for (const [where, currency, uk] of [['GB', 'GBP', true], [undefined, 'GBP', true], ['GB', 'USD', false], ['US', 'USD', false], ['US', 'GBP', false], ['XX', 'GBP', false], ['IE', 'EUR', false]] as const) {
      await fresh(where, currency);
      const { ukTax } = await import('../packages/storage/src/homeCurrency'), { VAT_CODES, rateFor } = await import('../packages/storage/src/vat');
      expect([where, currency, ukTax(), rateFor('standard'), VAT_CODES.length]).toEqual([where, currency, uk, uk ? 20 : 0, uk ? 6 : 2]);
    }
  });
});

describe('dates', () => {
  it.each([['GB', '2026-04-03', ''], ['IE', '2026-04-03', ''], ['AU', '2026-04-03', ''], ['NZ', '2026-04-03', ''], [undefined, '2026-04-03', ''], ['US', '2026-03-04', '2026-12-25'], ['CA', '2026-03-04', '2026-12-25']])('in files and boxes are read as %s writes them', async (where, day, monthFirst) => {
    await fresh(where as string | undefined);
    const { toIsoDate } = await import('../packages/storage/src/dates'), { ukDate } = await import('../packages/storage/src/importRecords');
    const { isoDate } = await import('../packages/storage/src/accountingImport'), { readOwn } = await import('../packages/storage/src/ownFields');
    const { parseBankCsv } = await import('../packages/storage/src/bankMatch'), { readPasted } = await import('../packages/storage/src/chatApps');
    expect([toIsoDate('03/04/2026'), ukDate('03/04/2026'), isoDate('03/04/2026'), readOwn({ type: 'date' } as any, '03/04/2026'), parseBankCsv('Date,Description,Amount\n03/04/2026,Rent,-5.00')[0].date]).toEqual(Array(5).fill(day));
    expect(toIsoDate('12/25/2026')).toBe(monthFirst); // refused, not turned round
    expect([toIsoDate('2026-04-03'), toIsoDate('20260403'), toIsoDate('3 Apr 2026'), toIsoDate('Apr 3, 2026'), toIsoDate('April 3rd, 2026')]).toEqual(Array(5).fill('2026-04-03'));
    const at = new Date(readPasted('[11:16, 03/04/2026] Ann: hi')!.lines[0].at);
    expect([at.getMonth() + 1, at.getDate()]).toEqual([Number(day.slice(5, 7)), Number(day.slice(8))]);
    expect(new Date(readPasted('[11:16, 03/04/2026] Ann: hi\n[11:17, 25/04/2026] Ann: yo')!.lines[0].at).getMonth()).toBe(3); // a file that can only be day first
  });
  it('and amounts are written the same way', async () => {
    for (const [where, date, amount] of [['GB', '4 March 2026', '£1,234.50'], ['US', 'March 4, 2026', '$1,234.50'], ['CA', 'March 4, 2026', '$1,234.50'], ['AU', '4 March 2026', '$1,234.50'], ['NZ', '4 March 2026', '$1,234.50'], ['IE', '4 March 2026', '€1,234.50']]) {
      await fresh(where);
      const { formatMoney, ukDate } = await import('../packages/storage/src/invoicing');
      expect([where, ukDate('2026-03-04'), formatMoney(1234.5, MONEY[where])]).toEqual([where, date, amount]);
    }
  });
});

describe('phone numbers', () => {
  it.each([
    ['GB', '07700 900123', '+447700900123'], ['GB', '0044 20 7946 0000', '+442079460000'], ['GB', '+39 06 1234 5678', '+390612345678'],
    ['IE', '087 123 4567', '+353871234567'], ['IE', '+353 (0)1 234 5678', '+35312345678'],
    ['US', '(212) 555-0123', '+12125550123'], ['US', '1-212-555-0123', '+12125550123'], ['US', '011 44 20 7946 0000', '+442079460000'], ['US', '+44 7700 900123', '+447700900123'], ['US', '212-555-0123 x45', '+12125550123'],
    ['CA', '416.555.0123', '+14165550123'],
    ['AU', '0412 345 678', '+61412345678'], ['AU', '(02) 5550 1234', '+61255501234'], ['AU', '0011 44 20 7946 0000', '+442079460000'], ['AU', '61 412 345 678', '+61412345678'],
    ['NZ', '021 123 456', '+6421123456'], ['NZ', '64 21 123 456', '+6421123456'], ['NZ', '09 555 1234', '+6495551234'],
  ])('in %s, %s is %s', async (where, typed, e164) => {
    await fresh(where);
    const { toE164 } = await import('../packages/storage/src/telephony');
    expect(toE164(typed)).toBe(e164);
  });
  it.each([['GB', '+44 1632 960300', '01632 960300'], ['US', '+1 212 555 0123', '(212) 555-0123'], ['US', '1 212 555 0123', '212.555.0123'], ['AU', '+61 412 345 678', '0412 345 678'], ['NZ', '0064 21 123 456', '021 123 456'], ['IE', '+353 87 123 4567', '087 123 4567']])('in %s, %s and %s are one customer', async (where, a, b) => {
    await fresh(where);
    const { plainPhone } = await import('../packages/storage/src/customerChecks');
    expect(plainPhone(a)).toBe(plainPhone(b));
  });
});

describe('an invoice', () => {
  const bank = { name: 'Co', sortCode: '12-34-56', accountNumber: '12345678', iban: 'IE00TEST' };
  it('a UK sort code gets its dashes, however it was typed', async () => {
    await fresh('GB');
    const { localAccount } = await import('../packages/storage/src/invoicing');
    for (const typed of ['123456', '12 34 56', '12-34-56']) expect(localAccount({ sortCode: typed, accountNumber: '12345678' })).toBe('Sort code 12-34-56   Account 12345678');
    expect(localAccount({ sortCode: '12345', accountNumber: '12345678' })).toBe('Sort code 12345   Account 12345678');
  });
  it.each([['GB', 'Sort code 12-34-56   Account 12345678', 595], ['US', 'Routing number 12-34-56   Account 12345678', 612], ['CA', 'Institution and transit numbers 12-34-56   Account 12345678', 612], ['AU', 'BSB 12-34-56   Account 12345678', 595], ['NZ', 'Account 12345678', 595], ['IE', '', 595]])('in %s has the right bank details and paper', async (where, words, width) => {
    await fresh(where);
    const { localAccount, newDraft } = await import('../packages/storage/src/invoicing'), { invoicePdf } = await import('../packages/storage/src/invoicePdf');
    expect(localAccount(bank)).toBe(words);
    const { PDFDocument } = await import('pdf-lib');
    const inv = newDraft({ customerName: 'A', currency: MONEY[where], lines: [{ description: 'x', quantity: 1, unitPrice: 5, vatCode: 'exempt' }] } as any);
    expect(Math.floor((await PDFDocument.load(await invoicePdf(inv, bank as any))).getPage(0).getWidth())).toBe(width);
  });
});

describe('public holidays', () => {
  const dates = async (c: any, y: number) => Object.fromEntries((await import('../packages/storage/src/publicHolidays')).publicHolidays(c, y).map((h) => [h.name, h.date.slice(5)]));
  it('are right for 2026', async () => {
    expect(Object.values(await dates('US', 2026))).toEqual(['01-01', '01-19', '02-16', '05-25', '06-19', '07-03', '09-07', '10-12', '11-11', '11-26', '12-25']);
    expect(Object.values(await dates('IE', 2026))).toEqual(['01-01', '02-02', '03-17', '04-06', '05-04', '06-01', '08-03', '10-26', '12-25', '12-26']);
    expect(Object.values(await dates('CA', 2026))).toEqual(['01-01', '04-03', '07-01', '09-07', '12-25']);
    expect(Object.values(await dates('AU', 2026))).toEqual(['01-01', '01-26', '04-03', '04-06', '04-25', '12-25', '12-28']);
    expect(Object.values(await dates('NZ', 2026))).toEqual(['01-01', '01-02', '02-06', '04-03', '04-06', '04-27', '06-01', '07-10', '10-26', '12-25', '12-28']);
  });
  it('move off a weekend without landing on another', async () => {
    expect(await dates('NZ', 2022)).toMatchObject({ 'New Year’s Day': '01-03', 'Day after New Year’s Day': '01-04', 'Christmas Day': '12-27', 'Boxing Day': '12-26' });
    expect(await dates('AU', 2021)).toMatchObject({ 'Christmas Day': '12-27', 'Boxing Day': '12-28' });
    expect((await import('../packages/storage/src/publicHolidays')).publicHolidays('US', 2028)[0]).toEqual({ name: 'New Year’s Day', date: '2027-12-31' });
    expect((await dates('IE', 2030))['St Brigid’s Day']).toBe('02-01'); // when it's a Friday
  });
  it('Matariki is always a Friday', async () => { for (let y = 2022; y <= 2038; y++) expect(new Date(`${y}-${(await dates('NZ', y)).Matariki}T00:00:00Z`).getUTCDay()).toBe(5); });
  it('count for leave, less any a business works, with its own days, and never ask gov.uk', async () => {
    await fresh('US'); const f = vi.fn(); vi.stubGlobal('fetch', f);
    const { loadBankHolidays } = await import('../packages/storage/src/leaveSettings'), y = new Date().getFullYear();
    const { dates: d } = await loadBankHolidays({ region: 'england-and-wales', holidaysWorked: ['Veterans Day'], closedOn: [`${y}-11-27`] });
    expect([d.has((await import('../packages/storage/src/publicHolidays')).publicHolidays('US', y).find((h) => h.name === 'Thanksgiving Day')!.date), [...d].some((x) => x.startsWith(`${y}-11-1`)), d.has(`${y}-11-27`)]).toEqual([true, false, true]);
    expect(f).not.toHaveBeenCalled();
  });
});

describe('choosing it', () => {
  it('is kept with the records, and can’t change the tax or old dates once there are amounts', async () => {
    const db = await fresh(); const { chooseCountry } = await store();
    await chooseCountry('AU', 'AUD');
    expect([saved.get('biscuit_home_country'), saved.get('biscuit_home_currency'), ((await db.settings.get('biscuit_home_country')) as any).value]).toEqual(['AU', 'AUD', { country: 'AU' }]);
    await db.journalEntries.add({ amount: 1 } as any);
    for (const w of ['GB', 'US', 'CA'] as const) await expect(chooseCountry(w, 'AUD')).rejects.toThrow(/already has amounts/);
    await expect(chooseCountry('NZ', 'NZD')).rejects.toThrow(/currency can’t change/);
    expect(saved.get('biscuit_home_country')).toBe('AU');
    await chooseCountry('NZ', 'AUD');
    expect(saved.get('biscuit_home_country')).toBe('NZ');
  });
  it('follows a restored backup, and one from before there was a choice', async () => {
    let db = await fresh();
    await db.settings.bulkPut([{ key: 'biscuit_home_currency', value: { currency: 'USD' }, updatedAt: '' }, { key: 'biscuit_home_country', value: { country: 'US' }, updatedAt: '' }] as any);
    expect(await (await store()).settleHome()).toBe(true);
    db = await page();
    expect([(await C()).country(), await (await store()).settleHome()]).toEqual(['US', false]);
    await db.settings.clear(); await db.journalEntries.add({ amount: 1 } as any);
    expect(await (await store()).settleHome()).toBe(true);
    await page();
    expect([(await C()).country(), await (await store()).settleHome()]).toEqual(['GB', false]);
  });
});

describe('a team', () => {
  let cloud: MemoryCloud;
  const as = (u: string) => { shared.store = new MemoryLogStore(cloud, u); saved.set('biscuit_team_sync', JSON.stringify({ enabled: true, provider: 'google', spaceId: 'co', spaceName: 'Company', actor: 'x' })); };
  const sync = async () => { const t = await import('../packages/storage/src/sync/teamSync'); await t.runTeamSyncNow(); return t.teamSyncStatus().error; };
  const customer = (name: string, dealValue = 0) => ({ name, email: `${name}@example.com`, accountNumber: name, stage: 'Lead', dealValue }) as any;
  beforeEach(() => { cloud = new MemoryCloud(); cloud.createSpace('co', 'Company', { ann: 'write', bob: 'write' }); });
  it('a colleague joining takes the space’s country too', async () => {
    let db = await fresh('US'); as('ann'); await db.contacts.add(customer('Theirs', 5));
    expect(await sync()).toBeNull();
    db = await fresh(); as('bob');
    expect(await sync()).toBeNull();
    expect([(await C()).country(), saved.get('biscuit_home_country'), (await db.contacts.toArray()).length]).toEqual(['US', 'US', 1]);
  });
  it('the same currency isn’t enough: tax and dates have to agree', async () => {
    let db = await fresh('US', 'GBP'); as('ann'); await db.contacts.add(customer('Theirs', 5));
    expect(await sync()).toBeNull();
    db = await fresh('GB'); as('bob'); await db.contacts.add(customer('Ours', 5));
    expect(await sync()).toMatch(/for a company in the United States, and this company is in the United Kingdom/);
    expect((await db.contacts.toArray()).map((c) => c.name)).toEqual(['Ours']);
  });
});

/**
 * Written straight in, a British date or amount is wrong for an American company.
 * If this fails for something you've added, use locale() from country.ts. If the
 * answer is read back by the code, or it's only ever about the UK, add it here.
 */
const BRITISH = new Set(['HmrcVatPanel.tsx', 'PayrollPanel.tsx', 'CisPanel.tsx', 'IncomeTaxPanel.tsx', 'CorporationTaxEstimate.tsx', 'cis.ts', 'incomeTax.ts', 'payroll.ts', 'savedCards.ts', 'subscriptions.ts', 'portalHtml.ts', 'apiRelay.ts', 'happenings.ts', 'GuidePage.tsx', 'rota.ts', 'booking.ts', 'SocialPosts.tsx', 'country.ts']);
it('no other screen writes dates or numbers the British way itself', () => {
  const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : [join(d, e.name)]));
  const bad = [...files('components'), ...files('packages/storage/src')].filter((f) => /\.tsx?$/.test(f) && !BRITISH.has(f.split(/[\\/]/).pop()!)).flatMap((f) => readFileSync(f, 'utf8').split('\n').flatMap((l, i) => (/(?:String|Format|Names)\('en-GB'/.test(l) ? [`${f}:${i + 1}`] : [])));
  expect(bad).toEqual([]);
});
