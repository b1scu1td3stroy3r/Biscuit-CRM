import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../packages/storage/src/db';
import { changeHold, saveCompany, savedCompany } from '../packages/storage/src/companyCheck';
import { cleanProfile, CompanyFacts, companyNumber, findCompanies, typedNumber, inTrouble, lookUpCompany, notices, sayStatus, trades } from '../packages/storage/src/companyFacts';
import { describeValue } from '../components/TeamSyncPanel';
import { mergeCustomer } from '../packages/storage/src/sync/customerMerge';
import { POST } from '../app/api/companies-house/route';

const raw = { company_name: 'HARBOUR CAFE LIMITED', company_number: '01234567', company_status: 'active', type: 'ltd', date_of_creation: '2015-03-02', sic_codes: ['56102', '56103', '47110'], registered_office_address: { premises: '12', address_line_1: 'Quay Street', locality: 'Testford', postal_code: 'TE1 1ST' }, accounts: { next_accounts: { due_on: '2027-09-30', overdue: false }, last_accounts: { type: 'micro-entity' } }, confirmation_statement: { next_due: '2027-03-16', overdue: false }, links: { self: '/x', officers: '/y' } };
const facts = (over: object = {}): CompanyFacts => ({ ...cleanProfile(raw)!, ...over });
const T = '2026-12-27', says = (f: CompanyFacts, here?: string) => notices(f, T, here).map((n) => `${n.bad ? '!' : 'i'} ${n.text}`);

describe('reading the register', () => {
  it('keeps what’s shown, and nothing about people', () => {
    expect(cleanProfile({ ...raw, officers: [{ name: 'A PERSON' }], etag: 'x' })).toEqual({ number: '01234567', name: 'HARBOUR CAFE LIMITED', status: 'active', kind: 'ltd', since: '2015-03-02', address: '12 Quay Street\nTestford\nTE1 1ST', sic: ['56102', '56103', '47110'], accountsDue: '2027-09-30', statementDue: '2027-03-16' });
    for (const bad of [null, 'x', {}, { company_name: 'x' }, { company_number: '01234567' }]) expect(cleanProfile(bad)).toBeNull();
    expect(cleanProfile({ ...raw, sic_codes: 'x', previous_company_names: {}, registered_office_address: { premises: 'Unit 4', address_line_1: 'Dock Road' } })).toMatchObject({ address: 'Unit 4, Dock Road' });
  });
  it('knows a company number', () => {
    expect(['1234567', ' 0123 4567', 'sc123456', '#OC301234', 'IP12345R'].map(companyNumber)).toEqual(['01234567', '01234567', 'SC123456', 'OC301234', 'IP12345R']);
    for (const bad of ['', 'abc', '123456789', '../search', '01234567/officers', 'S1234567', null]) expect(companyNumber(bad)).toBeNull();
  });
  it('says its trade once', () => { expect(trades(['56102', '56103', '47110'])).toEqual(['Food and drink service', 'Retail']); expect(trades(['99999', '00000'])).toEqual(['Dormant company']); });
});

describe('what counts as trouble', () => {
  it('is everything that isn’t trading normally, including words Biscuit doesn’t know', () => {
    for (const s of ['liquidation', 'administration', 'receivership', 'voluntary-arrangement', 'insolvency-proceedings', 'dissolved', 'converted-closed', 'removed', 'closed', 'something-new', '', undefined]) expect(inTrouble(s), String(s)).toBe(true);
    for (const s of ['active', 'Active', 'open', 'registered']) expect(inTrouble(s), s).toBe(false);
    expect(sayStatus('something-new')).toBe('Something new');
  });
  it('says nothing about a company with nothing to say', () => expect([says(facts(), 'Harbour Cafe Ltd'), says(facts(), 'The Harbour Café')]).toEqual([[], []]));
  it('puts each thing in words', () => {
    expect(says(cleanProfile({ ...raw, company_status: 'dissolved', date_of_cessation: '2026-11-03' })!)).toEqual(['! Dissolved: it no longer exists, since 3 Nov 2026.']);
    expect(says(cleanProfile({ ...raw, company_status_detail: 'active-proposal-to-strike-off' })!)[0]).toMatch(/^! It’s about to be struck off/);
    expect(says(cleanProfile({ ...raw, accounts: { next_accounts: { due_on: '2026-09-30', overdue: true } }, confirmation_statement: { next_due: '2026-03-16', overdue: true } })!)).toEqual(['! Its accounts are overdue: they were due 30 Sept 2026.', '! Its yearly confirmation statement is overdue: it was due 16 Mar 2026.'].map((s) => s.replace('Sept', new Date('2026-09-30').toLocaleDateString('en-GB', { month: 'short' }))));
    expect(says(cleanProfile({ ...raw, registered_office_is_in_dispute: true, links: { insolvency: '/i' }, date_of_creation: '2026-08-01', accounts: { last_accounts: { type: 'dormant' } } })!)).toEqual(['! Companies House has doubts about its registered address.', 'i It has been through insolvency before.', expect.stringMatching(/less than a year old: set up 1 Aug 2026/), 'i Its last accounts said it wasn’t trading.']);
  });
  it('points out a name that doesn’t match, unless it’s only Ltd or a former name', () => {
    const f = facts({ previous: [{ name: 'QUAYSIDE TEAS LTD', until: '2020-01-05' }] });
    expect(says(f, 'Joe’s Garage')).toEqual([expect.stringMatching(/different/)]); expect(says(f, 'Quayside Teas')).toEqual([expect.stringMatching(/changed its name/)]);
    expect(says(f, 'Harbour Cafe')).toEqual(['i It was called QUAYSIDE TEAS LTD until 5 Jan 2020.']);
  });
});

describe('saving it on the customer', () => {
  beforeEach(async () => { await Promise.all([db.contacts.clear(), db.newsFeed.clear(), db.outbox.clear()]); await db.contacts.add({ id: 1, accountNumber: 'A', name: 'Hannah', company: 'Harbour Café', email: '', stage: 'Lead', billingAddress: '' } as any); });
  const c = async () => (await db.contacts.get(1))!;
  it('fills in what’s empty and never replaces what somebody typed', async () => {
    expect(await saveCompany(1, facts(), 'Sam')).toEqual({ held: false });
    expect(await c()).toMatchObject({ company: 'Harbour Café', crn: '01234567', billingAddress: '12 Quay Street\nTestford\nTE1 1ST', companyHouseStatus: 'active' }); expect((await c()).creditHold).toBeUndefined();
    await db.contacts.update(1, { billingAddress: 'Mine' }); await saveCompany(1, facts({ address: 'Theirs' }), 'Sam'); expect((await c()).billingAddress).toBe('Mine');
    expect(savedCompany(await c())).toMatchObject({ by: 'Sam', address: 'Theirs' }); await db.contacts.update(1, { crn: '99999999' }); expect(savedCompany(await c())).toBeNull();
  });
  it.each(['administration', 'receivership', 'voluntary-arrangement', 'insolvency-proceedings', 'liquidation', 'dissolved'])('puts them on hold if it’s in %s, and says why', async (status) => {
    expect(await saveCompany(1, facts({ status }), 'Sam')).toEqual({ held: true });
    expect(await c()).toMatchObject({ creditHold: true, upfrontOnly: true, creditHoldReason: expect.stringMatching(/^Companies House: /) }); expect(await db.newsFeed.count()).toBe(1);
  });
  it('doesn’t put back a hold somebody lifted, unless things have changed', async () => {
    await saveCompany(1, facts({ status: 'administration' }), 'Sam'); await db.contacts.update(1, { creditHold: false, upfrontOnly: false });
    expect(await saveCompany(1, facts({ status: 'administration' }), 'Sam')).toEqual({ held: false }); expect((await c()).creditHold).toBe(false);
    expect(await saveCompany(1, facts({ status: 'liquidation' }), 'Sam')).toEqual({ held: true });
  });
  it('the reason goes when Finance lifts the hold, so the next one isn’t blamed on Companies House', async () => {
    await saveCompany(1, facts({ status: 'administration' }), 'Sam');
    await db.contacts.update(1, changeHold(false)); expect((await c()).creditHoldReason).toBeUndefined();
    await db.contacts.update(1, changeHold(true)); expect((await c())).toMatchObject({ creditHold: true }); expect((await c()).creditHoldReason).toBeUndefined();
  });
  it('two people’s checks made apart are never mixed together, and read as words', () => {
    const was = { name: 'Hannah', company: 'Harbour Café', phone: '1' }, held = { creditHold: true, creditHoldReason: 'Companies House: In administration' };
    const a = { ...was, crn: '01234567', companyFacts: facts({ status: 'administration' }), ...held };
    expect(mergeCustomer(was, [{ deleted: false, data: a }, { deleted: false, data: { ...was, creditHoldReason: 'Bounced cheque' } }])).toBeNull();
    expect(mergeCustomer(was, [{ deleted: false, data: a }, { deleted: false, data: { ...was, companyFacts: facts() } }])).toBeNull();
    expect(mergeCustomer(was, [{ deleted: false, data: a }, { deleted: false, data: { ...was, phone: '2' } }])).toMatchObject({ ...held, phone: '2' });
    expect(describeValue('companyFacts', a.companyFacts)).toBe('HARBOUR CAFE LIMITED (01234567): In administration');
    expect([describeValue('companyHouseStatus', 'liquidation'), describeValue('creditHold', true)]).toEqual(['In liquidation', 'Yes']);
  });
  it('leaves a reason somebody gave alone, and being struck off is only a warning', async () => {
    await db.contacts.update(1, { creditHold: true, creditHoldReason: 'Bounced cheque' }); await saveCompany(1, facts({ status: 'liquidation' }), 'Sam'); expect((await c()).creditHoldReason).toBe('Bounced cheque');
    await db.contacts.update(1, { creditHold: false, companyFacts: undefined }); await saveCompany(1, facts({ strikeOff: true }), 'Sam'); expect((await c()).creditHold).toBe(false);
    await db.contacts.update(1, { isDeleted: true }); await expect(saveCompany(1, facts(), 'Sam')).rejects.toThrow(/no longer exists/);
  });
});

describe('asking', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
  const go = async (query: string, res: () => Response) => { const urls: string[] = []; vi.stubEnv('COMPANIES_HOUSE_API_KEY', 'k'); vi.stubGlobal('fetch', async (u: any) => { urls.push(String(u)); return res(); }); const r = await POST(new Request(`https://b.example/api/companies-house`, { method: 'POST', body: query, headers: { 'sec-fetch-site': 'same-origin' } })); return { urls, status: r.status, body: await r.json() }; };
  it('the server asks for one company by number, and passes on only what’s shown', async () => {
    const r = await go('number=1234567', () => Response.json({ ...raw, secret: 'x' }));
    expect(r.urls).toEqual(['https://api.company-information.service.gov.uk/company/01234567']); expect(r.body).toEqual({ company: cleanProfile(raw) });
    expect(await go('number=../search', () => Response.json(raw))).toMatchObject({ urls: [], status: 400 }); expect(await go('number=', () => Response.json(raw))).toMatchObject({ urls: [], status: 400 });
    expect((await go('number=01234567', () => new Response('', { status: 404 }))).body.error).toMatch(/no company with that number/); expect((await go('number=01234567', () => new Response('', { status: 429 }))).status).toBe(429); expect((await go('number=01234567', () => Response.json({}))).status).toBe(502);
    expect((await go('q=a%20b', () => Response.json({ items: [] }))).urls).toEqual(['https://api.company-information.service.gov.uk/search/companies?q=a%20b']);
  });
  it('the browser copes with a mess, and says what went wrong', async () => {
    const f = (b: unknown, status = 200) => (async () => Response.json(b, { status })) as any;
    expect(await findCompanies('x', f({ items: [{ title: 'A LTD', company_number: '1', company_status: 'active' }, { title: 'No number' }, null] }))).toEqual([{ number: '00000001', name: 'A LTD', status: 'active', address: '' }]);
    expect(await findCompanies('x', f({ items: 'x' }))).toEqual([]);
    await expect(lookUpCompany('nope', f({}))).rejects.toThrow(/8 characters/); await expect(lookUpCompany('1', f({}))).rejects.toThrow(/couldn’t read/); await expect(lookUpCompany('1', f({ error: 'Busy.' }, 429))).rejects.toThrow('Busy.');
    await expect(lookUpCompany('1', (async () => { throw new TypeError(); }) as any)).rejects.toThrow(/online/);
  });
  it('takes a company number however it’s typed, and falls back to the name', async () => {
    expect(['sc 97664', 'SC097664', '1234567', '01 234 567', 'ni-12345'].map(typedNumber)).toEqual(['SC097664', 'SC097664', '01234567', '01234567', 'NI012345']);
    expect(['Studio 54', '1066', 'SC 12', '123456789', 'BP 200000', ''].map(typedNumber)).toEqual([null, null, null, null, null, null]);
    const asked: string[] = [], reg = (hit: boolean) => (async (_: string, i: RequestInit) => { const q = new URLSearchParams(String(i.body)).get('q')!; asked.push(q); return Response.json({ items: hit && q === 'SC097664' ? [{ title: 'X LTD', company_number: 'SC097664', company_status: 'active' }] : [] }); }) as unknown as typeof fetch;
    expect((await findCompanies('sc 97664', reg(true))).map((c) => c.number)).toEqual(['SC097664']);
    await findCompanies('sc 97664', reg(false));
    expect(asked).toEqual(['SC097664', 'SC097664', 'sc 97664']);
  });
});
