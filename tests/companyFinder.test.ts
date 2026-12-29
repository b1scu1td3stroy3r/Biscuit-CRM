import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '../app/api/companies-house/route';
import { widerPlace, cleanFinds, everydayCodes, finderParams, finderQuery, findByTrade, knownCompanies, readFinder, searchTrades } from '../packages/storage/src/companyFinder';
import { addProspects } from '../packages/storage/src/companyFinderStore';
import { SIC } from '../packages/storage/src/sicCodes';
import { db } from '../packages/storage/src/db';
import { replies } from '../packages/storage/src/leadSharing';
import { startingTargets } from '../packages/storage/src/ticketTargets';

const item = (n: number, p: object = {}) => ({ company_name: `FIRM ${n} LTD`, company_number: String(n), company_status: 'active', date_of_creation: '2015-03-04', registered_office_address: { address_line_1: '1 High St', locality: 'Warrington', postal_code: 'wa1 1aa', country: 'England' }, sic_codes: ['43220'], ...p });
const find = (n: number, name = `FIRM ${n} LTD`) => ({ ...cleanFinds({ items: [item(n)] }).found[0], name });
const req = (q: string) => new Request(`https://b.example/api/companies-house`, { method: 'POST', body: q, headers: { 'sec-fetch-site': 'same-origin' } });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('choosing a trade', () => {
  it('has the whole list, without companies that don’t trade', () => { expect(SIC).toHaveLength(729); expect(SIC.every(([c, s]) => /^\d{5}$/.test(c) && s.length > 3)).toBe(true); expect(SIC.some(([c]) => c === '99999')).toBe(false); });
  it('every everyday word leads to a real code', () => { const real = new Set(SIC.map(([c]) => c)); expect(everydayCodes().filter((c) => !real.has(c))).toEqual([]); });
  it.each([['plumber', '43220'], ['Plumbers', '43220'], ['café', '56102'], ['cafes', '56102'], ['hairdress', '96020'], ['accountants', '69201'], ['electrician', '43210'], ['roofing', '43910'], ['window cleaner', '81221'], ['bakery', '47240'], ['432', '43210'], ['scaffolding', '43991'], ['dental', '86230'], ['nurseries', '88910']])('%s', (typed, code) => { expect(searchTrades(typed, SIC).map(([c]) => c)).toContain(code); });
  it('says nothing for nothing, and never too many', () => { expect(searchTrades('p', SIC)).toEqual([]); expect(searchTrades('zzz', SIC)).toEqual([]); expect(searchTrades('retail', SIC)).toHaveLength(12); });
});

describe('asking the register', () => {
  const read = (q: string) => readFinder(new URLSearchParams(q));
  it('goes there and back', () => {
    const f = { sic: ['43220', '43210'], place: 'St. Helens', from: '2020-01-01', to: undefined, start: 100 };
    expect(read(finderParams(f))).toEqual(f);
    expect(Object.fromEntries(new URLSearchParams(finderQuery(f)))).toEqual({ sic_codes: '43220,43210', company_status: 'active', location: 'St. Helens', incorporated_from: '2020-01-01', size: '100', start_index: '100' });
  });
  it('refuses anything else', () => {
    for (const q of ['', 'sic=1', 'sic=43220&start=5', 'sic=43220&start=1000', 'sic=43220&start=-100', 'sic=43220&from=2020-02-31', 'sic=43220&from=2021-01-01&to=2020-01-01', 'sic=43220&place=%26size%3D5000%26x%3D%3C', `sic=43220&place=${'a'.repeat(90)}`, `sic=${SIC.slice(0, 11).map(([c]) => c)}`]) expect(read(q), q).toHaveProperty('problem');
    // Joined to another setting, it stays part of the place.
    expect(finderQuery(read('sic=43220&place=Bath%26size') as any)).toContain('location=Bath%26size&');
  });
  it('keeps only what’s shown, and only companies that are trading', () => {
    const r = cleanFinds({ hits: '250', items: [item(1), item(1), item(2, { company_status: 'liquidation' }), item(3, { company_name: '' }), null, item(4, { registered_office_address: null, sic_codes: 'x', date_of_creation: 5, officers: ['Pat'] })] });
    expect(r.total).toBe(250);
    expect(r.found).toEqual([{ number: '00000001', name: 'FIRM 1 LTD', town: 'Warrington', postcode: 'WA1 1AA', address: '1 High St\nWarrington\nWA1 1AA\nEngland', since: '2015-03-04', sic: ['43220'] }, { number: '00000004', name: 'FIRM 4 LTD', town: '', postcode: '', address: '', sic: [] }]);
    expect(cleanFinds('x')).toEqual({ found: [], total: 0 });
  });
  it('the server asks for what it checked, and says none rather than failing', async () => {
    vi.stubEnv('COMPANIES_HOUSE_API_KEY', 'k');
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (u: string) => { urls.push(u); return urls.length === 1 ? Response.json({ hits: 1, items: [item(7)] }) : new Response('{}', { status: urls.length === 2 ? 404 : 429 }); });
    const q = 'find=1&sic=43220&place=Warrington&start=0';
    expect((await (await POST(req(q))).json()).found[0].number).toBe('00000007');
    expect(urls[0]).toBe('https://api.company-information.service.gov.uk/advanced-search/companies?sic_codes=43220&company_status=active&location=Warrington&size=100&start_index=0');
    expect(await (await POST(req(q))).json()).toEqual({ found: [], total: 0 });
    expect((await POST(req(q))).status).toBe(429);
    expect((await POST(req('find=1&sic=drop'))).status).toBe(400);
    expect(urls).toHaveLength(3);
  });
  it('says what went wrong', async () => {
    const f = { sic: ['43220'], place: '', start: 0 };
    await expect(findByTrade(f, (async () => { throw new Error('x'); }) as any)).rejects.toThrow(/online/);
    await expect(findByTrade(f, (async () => Response.json({ error: 'Busy.' }, { status: 429 })) as any)).rejects.toThrow('Busy.');
    await expect(findByTrade({ ...f, sic: [] })).rejects.toThrow(/at least one trade/);
  });
});

describe('adding them', () => {
  beforeEach(async () => { await Promise.all([db.contacts.clear(), db.outbox.clear(), db.settings.clear(), db.employees.clear()]); });
  it('knows who’s a customer already', () => {
    const k = knownCompanies([{ id: 1, company: 'Other', crn: '1' }, { id: 2, company: 'The Firm & Sons Limited', crn: '' }, { id: 3, company: 'Firm 9 Ltd', crn: '', isDeleted: true }, { id: 4, company: 'Firm 5', crn: '00000006' }] as any);
    expect(k(find(1))?.id).toBe(1);
    expect(k(find(2, 'FIRM AND SONS LTD'))?.id).toBe(2);
    expect(k(find(9))).toBeUndefined();
    expect(k(find(5))).toBeUndefined(); // same name, but a different company
  });
  it('makes prospects, once each, that nobody’s waiting to hear from', async () => {
    await db.contacts.add({ accountNumber: 'A', name: 'x', company: 'Firm 1', email: '', stage: 'Sales' } as any);
    const r = await addProspects([find(1), find(2), find(2), find(3)], { id: 5, name: 'Ann' }, false);
    expect(r).toMatchObject({ added: 2, already: 2 });
    expect((await addProspects([find(2)], { name: 'Ann' }, false)).added).toBe(0);
    const c = (await db.contacts.get(r.ids[0]))!;
    expect(c).toMatchObject({ company: 'FIRM 2 LTD', crn: '00000002', stage: 'Prospect', leadSource: 'Companies House', marketingConsent: 'unknown', email: '', phone: '', accountManager: 'Ann', ownerId: 5 });
    expect(c.companyFacts).toBeUndefined();
    expect(await db.outbox.count()).toBe(2);
    const at = new Date(Date.now() - 864e5).toISOString();
    expect(replies(await db.contacts.toArray(), { calls: [], enquiries: [], quotes: [] }, { hours: 1, since: at } as any, startingTargets(at), new Set()).waiting).toEqual([]);
  });
});

it('knows trades the way people say them', () => {
  for (const [said, code] of [['man and van', '49420'], ['chippy', '43320'], ['chippy', '56103'], ['dog groomer', '96090'], ['dog grooming', '96090'], ['sparky', '43210'], ['web design', '62012'], ['locksmith', '25720'], ['tattoo', '96090'], ['tree surgeon', '81300'], ['fencing', '43290']]) expect(searchTrades(said, SIC).map(([c]) => c), said).toContain(code);
});
it('looks around a full postcode, not only at it', () => {
  expect(widerPlace(' wa1  1aa ')).toEqual({ place: 'WA1', from: 'WA1 1AA' }); expect(widerPlace('SW1A1AA').place).toBe('SW1A'); expect(widerPlace('WA1')).toEqual({ place: 'WA1' }); expect(widerPlace('St  Helens')).toEqual({ place: 'St Helens' });
});
