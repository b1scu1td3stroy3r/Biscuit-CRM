// What a company outside the UK is shown, and that a UK one still gets what it had.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setCountry, Where } from '../packages/storage/src/country';
import { helpHere } from '../packages/storage/src/countryHelp';
import { setHome } from '../packages/storage/src/homeCurrency';
import { leadSources } from '../components/MarketingDesk';
import { COMPLIANCE_KINDS, OFFBOARDING_TEMPLATE, ONBOARDING_TEMPLATE } from '../packages/storage/src/peopleOps';
import { startersHere } from '../packages/storage/src/starterCourses';
import { APPS } from '../packages/storage/src/boardApps';
import { splitAreas, territoriesProblem, territoryFinder } from '../packages/storage/src/territories';
import { detailProblems } from '../packages/storage/src/website';
import { leftOutText } from '../packages/storage/src/sync/teamSync';
import { claimProblems } from '../packages/storage/src/expenses';

const MONEY: Partial<Record<Where, string>> = { GB: 'GBP', CA: 'CAD', AU: 'AUD', NZ: 'NZD', US: 'USD', IE: 'EUR' };
const be = (w: Where) => { setHome(MONEY[w] ?? 'EUR'); setCountry(w); };
beforeEach(() => vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} }));
afterEach(() => { be('GB'); vi.unstubAllGlobals(); });
const ABROAD: Where[] = ['CA', 'AU', 'NZ', 'US', 'IE', 'XX'];
const UK_WORDS = /HMRC|Companies House|TPS|BACS|Gift Aid|MHRA|DBS|P45|\bICO\b|Acas|\bHSE\b|\bUK\b|\bVAT\b|Report Fraud|0300|\b159\b/;

describe('lists that change with the country', () => {
  const said = () => JSON.stringify([leadSources(), ONBOARDING_TEMPLATE, OFFBOARDING_TEMPLATE, COMPLIANCE_KINDS, startersHere().map((c) => c.id), APPS.find((a) => a.id === 'safety'), helpHere()]);
  it.each(ABROAD)('%s is told nothing that only holds in the UK', (w) => {
    be(w); expect(said().match(UK_WORDS)).toBeNull(); expect(startersHere().map((c) => c.id)).toEqual(['first-week', 'biscuit']);
    // Only the right country's number, so nobody rings another one's.
    expect(helpHere().danger).toBe(({ CA: '911', AU: '000', NZ: '111' } as Record<string, string>)[w]);
  });
  it('the UK keeps all of its own', () => {
    for (const x of ['Companies House', 'P45', 'DBS check', 'Reported to HSE', 'Right-to-work', '0300 123 2040', '159', 'auto-enrolment', 'TPS', 'the ICO']) expect(said()).toContain(x);
    expect(startersHere()).toHaveLength(6);
  });
  it('every address is a secure one', () => { for (const w of ['GB', 'CA', 'AU', 'NZ'] as Where[]) { be(w); const h = helpHere(); for (const u of [...h.report, ...(h.messages ?? []), h.privacy, h.calls]) if (u.url) expect(u.url).toMatch(/^https:\/\//); } });
});

describe('sales areas abroad', () => {
  const t = (name: string, areas: string) => ({ id: name, name, areas: splitAreas(areas), people: ['Ann'] });
  const where = (...list: ReturnType<typeof t>[]) => { const f = territoryFinder(list); return (a: string) => f(a)?.name ?? null; };
  it('Australia: a state, a town and a run of postcodes, the smallest first', () => {
    be('AU'); const f = where(t('state', 'WA'), t('town', 'Perth'), t('north', '6020-6030'), t('one', '6000'));
    expect(['1 Hay St, Broome WA 6725', '1 Hay St, Perth WA 6008', '1 Beach Rd, Sorrento WA 6020', '1 Hay St, Perth WA 6000', '12 Perth Street, Sydney NSW 2000', 'Unit 3, 12 Perth St, Sydney NSW 2000', '5 King St Perth WA 6008'].map(f)).toEqual(['state', 'town', 'north', 'one', null, null, 'town']);
  });
  it('Canada and New Zealand', () => {
    be('CA'); const c = where(t('on', 'ON'), t('core', 'M5V'), t('nl', 'St. John’s'));
    expect(['1 King St W, Ottawa, ON K1A 0B1', '1 King St W, Toronto, ON M5V 2T6', '2 Water St, St John’s NL A1C 1A1', '2 Water St, Halifax NS B3H 1A1'].map(c)).toEqual(['on', 'core', 'nl', null]);
    be('NZ'); expect(where(t('a', 'Auckland'))('1 Queen Street, Auckland 1010')).toBe('a');
  });
  it('the same area twice is still noticed', () => { be('AU'); expect(territoriesProblem([t('a', 'WA'), t('b', 'wa')])).toContain('both'); });
  it('the UK’s are as they were', () => { const f = where(t('a', 'WA'), t('b', 'WA1')); expect([f('1 Rd, Widnes, WA8 1AA'), f('1 Rd, Warrington, WA1 1AA'), f('1 Hay St, Perth WA 6000')]).toEqual(['a', 'b', null]); });
});

describe('a website and a claim', () => {
  const d = { name: 'Acme Inc', legal: 'company', owner: '', companyNumber: '1234567-8', place: 'Ontario', office: '1 King St', address: '1 King St', email: 'a@example.com', phone: '', vat: '', charity: '', addressOk: true } as any;
  it('a company number only has to look British in the UK', () => {
    be('CA'); expect(detailProblems(d)).toEqual([]); expect(detailProblems({ ...d, companyNumber: '' })).toHaveLength(1);
    be('GB'); expect(detailProblems(d).join()).toContain('8 characters');
  });
  it('a receipt’s tax can be more than 20% abroad', () => {
    const claim = { id: 'c', lines: [{ id: 'l', kind: 'receipt', date: '2026-12-01', description: 'Hotel', type: 'travel', gross: 125, vat: 25, receipt: 'x' }] } as any, about = () => claimProblems(claim, '2026-12-20').join();
    be('XX'); expect(about()).not.toContain('Check the receipt'); be('GB'); expect(about()).toContain('20% VAT');
  });
});

describe('change files that can’t be trusted', () => {
  it('are counted, with whose they claim to be', () => {
    expect(leftOutText({ count: 1, names: ['Priya'] })).toMatch(/^A change file in the team folder can’t be trusted, so nothing in it was used. It says it’s from Priya’s computer. It may not/);
    expect(leftOutText({ count: 2, names: [] })).toMatch(/^2 change files .* in them was used. They may not/);
  });
});
