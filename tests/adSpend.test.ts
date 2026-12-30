import { beforeEach, describe, expect, it, vi } from 'vitest';
import { adFigures, type AdFile, type AdLink, adMoney, type AdRecords, type AdSpend, adText, goodPlace, readAds } from '../packages/storage/src/adSpend';
import { addAds, adProblem, matchAd, removeAds } from '../packages/storage/src/adSpendStore';
import { db } from '../packages/storage/src/db';
import { folderOf } from '../packages/storage/src/sync/folders';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';

const GOOGLE = `Campaign report
"1 December 2026 - 3 December 2026"
Campaign status,Campaign,Day,Currency code,Cost,Clicks,Impr.
Enabled,Boilers,2026-12-01,GBP,"1,010.50",20,"1,000"
Enabled,Boilers,2026-12-02,GBP,5.00,2,90
Paused,"Bathrooms, big",2026-12-02,GBP,7.25,3,80
Enabled,Boilers,2026-12-03,GBP,--,0,0
Total: Campaigns, --, --,GBP,"1,022.75",25,"1,170"
Total: Account, --, --,GBP,"1,099.00",30,"1,300"`;
const META = `"Campaign name","Campaign delivery","Reporting starts","Reporting ends","Amount spent (GBP)","Impressions","Link clicks","Clicks (all)"
"","","2026-12-01","2026-12-31","30.5","500","8","20"
"Boilers","active","2026-12-01","2026-12-31","20.25","300","5","11"
"Boilers","active","2026-12-01","2026-12-31","10.25","200","3","9"`;
const CSV = (rows: string) => `Campaign,Day,Cost\n${rows}`;
beforeEach(async () => { const m = new Map<string, string>(); vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }); for (const t of db.tables) await t.clear(); });
const total = async () => (await db.adSpend.toArray()).reduce((a, x) => a + x.spend, 0);

describe('reading a file', () => {
  it('reads Google’s, with its title, dates and totals', () => {
    const f = readAds(GOOGLE);
    expect([f.source, f.currency, f.daily, f.from, f.to, f.spend, f.said]).toEqual(['google', 'GBP', true, '2026-12-01', '2026-12-03', 102275, 102275]);
    expect(f.campaigns.map((c) => [c.name, c.total])).toEqual([['Boilers', [101550, 22, 1090]], ['Bathrooms, big', [725, 3, 80]]]);
  });
  it('reads Google’s Excel file, which is in UTF-16 with tabs, and one with no days', () => {
    const t = 'Campaign report\nDecember 1, 2026 - December 31, 2026\nCampaign\tCurrency code\tCost\tClicks\nCafé £\tGBP\t12.34\t5\n', b = new Uint8Array(2 + t.length * 2);
    b.set([0xff, 0xfe]);
    for (let i = 0; i < t.length; i++) { b[2 + i * 2] = t.charCodeAt(i) & 255; b[3 + i * 2] = t.charCodeAt(i) >> 8; }
    const f = readAds(adText(b));
    expect([f.source, f.daily, f.from, f.to, f.campaigns[0].name, f.spend]).toEqual(['google', false, '2026-12-01', '2026-12-31', 'Café £', 1234]);
  });
  it('reads Meta’s, adding up each advert in a campaign, and not its total', () => {
    const f = readAds(META);
    expect([f.source, f.currency, f.daily, f.from, f.to, f.spend, f.said]).toEqual(['meta', 'GBP', false, '2026-12-01', '2026-12-31', 3050, 3050]);
    expect(f.campaigns).toHaveLength(1);
    expect(f.campaigns[0].total).toEqual([3050, 8, 500]); // clicks on the link, not on anything
  });
  it('takes Meta’s one-day periods as days, and leaves out a campaign’s own total', () => {
    const f = readAds('Campaign name,Reporting starts,Reporting ends,Amount spent (GBP)\nA,2026-12-01,2026-12-01,1\nA,2026-12-02,2026-12-02,2');
    expect([f.daily, [...f.campaigns[0].days.keys()]]).toEqual([true, ['2026-12-01', '2026-12-02']]);
    const g = readAds('Campaign name,Day,Reporting starts,Reporting ends,Amount spent (GBP)\nA,,2026-12-01,2026-12-31,3\nA,2026-12-01,2026-12-01,2026-12-31,1\nA,2026-12-02,2026-12-01,2026-12-31,2');
    expect(g.spend).toBe(300);
    expect(() => readAds('Campaign name,Day,Amount spent (GBP)\nA,,9\nA,2026-12-01,1')).toThrow('no day against it');
  });
  it('asks for the dates when the file doesn’t say', () => {
    const f = readAds('Campaign,Spend\nA,5');
    expect([f.source, f.from, f.to]).toEqual(['other', '', '']);
    expect(adProblem(f, 'GBP')).toBe('Say which dates the file covers.');
    expect(adProblem({ ...f, from: '2026-12-02', to: '2026-12-01' }, 'GBP')).toContain('after the last');
    expect(adProblem({ ...f, from: '2026-12-01', to: '2026-12-01' }, 'GBP')).toBeNull();
  });
  it('never guesses at a date', () => {
    expect([...readAds(CSV('A,25/12/2026,1\nA,03/12/2026,1')).campaigns[0].days.keys()]).toEqual(['2026-12-25', '2026-12-03']);
    expect([...readAds(CSV('A,12/25/2026,1\nA,12/03/2026,1')).campaigns[0].days.keys()]).toEqual(['2026-12-25', '2026-12-03']);
    expect(() => readAds(CSV('A,03/04/2026,1\nA,05/06/2026,1'))).toThrow('day first or month first');
    expect(() => readAds(CSV('A,25/12/2026,1\nA,12/25/2026,1'))).toThrow('both ways');
    expect(() => readAds(CSV('A,soon,1'))).toThrow('“soon” isn’t a date');
  });
  it('never guesses at an amount', () => {
    for (const [t, p] of [['1,234.56', 123456], ['£12', 1200], ['GBP 3.10', 310], ['--', 0], ['', 0], ['0.005', 1], ['1000000', 100000000]] as const) expect([t, adMoney(t)]).toEqual([t, p]);
    for (const t of ['1.234,56', '12,5', '-4', '1,23.00', 'x', '1e5', '1 2.3.4']) expect([t, adMoney(t)]).toEqual([t, null]);
    expect(() => readAds(CSV('A,2026-12-01,"12,50"'))).toThrow('isn’t an amount');
  });
  it('says what’s wrong with a file it can’t use', () => {
    for (const t of ['', 'x', 'Name,Cost\nA,1', 'Campaign,Clicks\nA,1', '<html>']) expect(() => readAds(t)).toThrow('can’t find a campaign');
    expect(() => readAds('Campaign,Cost\nTotal,5')).toThrow('no campaigns');
    expect(() => readAds('Campaign,Currency code,Cost\nA,GBP,1\nB,USD,1')).toThrow('more than one currency');
    expect(() => readAds(`Campaign,Cost\n${Array.from({ length: 501 }, (_, i) => `c${i},1`).join('\n')}`)).toThrow('500');
    expect(adProblem(readAds(META.replace('(GBP)', '(USD)')), 'GBP')).toContain('doesn’t convert');
    // A campaign's name can be anything.
    expect(readAds('Campaign,Cost\n__proto__,1\nconstructor,2\n"=1+1",3').campaigns.map((c) => [c.name, c.total[0]])).toEqual([['__proto__', 100], ['constructor', 200], ['=1+1', 300]]);
  });
});

describe('adding one', () => {
  const add = (t: string, o: Partial<AdFile> = {}, s?: 'google' | 'meta') => { const f = { ...readAds(t), ...o }; return addAds(f, s ?? f.source); };
  it('doesn’t count the same file twice, and takes the newer figure for a day', async () => {
    await add(GOOGLE); await add(GOOGLE);
    expect([await total(), await db.adSpend.count()]).toEqual([102275, 2]);
    await add(GOOGLE.replace('5.00,2,90', '6.00,2,90').replace(/^.*2026-12-01.*\n/m, ''));
    expect(await total()).toBe(102375); // the 1st is still there
  });
  it('won’t save another currency, or one with no dates', async () => {
    await expect(add(META.replace('(GBP)', '(USD)'))).rejects.toThrow('doesn’t convert');
    await expect(add('Campaign,Cost\nA,1')).rejects.toThrow('which dates');
    expect(await db.adSpend.count()).toBe(0);
  });
  it('keeps a record for each month', async () => {
    await add(CSV('A,2026-11-30,1\nA,2026-12-01,2\nA,2026-12-31,4'), {}, 'google');
    expect((await db.adSpend.toArray()).map((x) => [x.from, x.to, x.spend]).sort()).toEqual([['2026-11-01', '2026-11-30', 100], ['2026-12-01', '2026-12-31', 600]]);
    await add(CSV('A,2026-12-02,8'), {}, 'google');
    expect(await total()).toBe(1500);
  });
  it('keeps Google and Meta apart, even with the same campaign name', async () => {
    await add(GOOGLE); await add(META);
    expect(await total()).toBe(102275 + 3050);
  });
  it('replaces days with a total that covers them, and a total with days that cover it', async () => {
    await add('Campaign,Cost\nA,50', { from: '2026-12-05', to: '2026-12-10' }, 'google');
    await add(CSV('A,2026-12-01,1\nA,2026-12-31,1'), {}, 'google');
    expect(await total()).toBe(5000 + 200); // the days miss the total, so both count
    await add(CSV('A,2026-12-01,1\nA,2026-12-06,2\nA,2026-12-31,1'), {}, 'google');
    expect(await total()).toBe(400);
    await add('Campaign,Cost\nA,9', { from: '2026-12-05', to: '2026-12-10' }, 'google');
    expect(await total()).toBe(1100); // the 6th went, and the 1st and 31st stayed
    await add('Campaign,Cost\nA,30', { from: '2026-12-01', to: '2026-12-31' }, 'google');
    expect([await total(), await db.adSpend.count()]).toEqual([3000, 1]);
  });
  it('refuses a total that only partly overlaps, and changes nothing', async () => {
    await add('Campaign,Cost\nA,50\nB,1', { from: '2026-12-01', to: '2026-12-20' }, 'google');
    await expect(add('Campaign,Cost\nB,1\nA,50', { from: '2026-12-10', to: '2026-12-31' }, 'google')).rejects.toThrow('only partly overlaps');
    await expect(add(CSV('A,2026-12-20,1\nA,2026-12-21,1'), {}, 'google')).rejects.toThrow('only partly overlaps');
    expect(await total()).toBe(5100);
    await add('Campaign,Cost\nA,2', { from: '2026-12-21', to: '2026-12-31' }, 'google');
    expect(await total()).toBe(5300);
  });
  it('can be taken out, and keeps which leads were whose', async () => {
    await add(GOOGLE); await add(META);
    await matchAd('google', 'Boilers', 'link:boilers'); await matchAd('google', 'Boilers', 'lead:Radio');
    await removeAds('google', '2026-12-01', '2026-12-31');
    expect(await total()).toBe(3050);
    expect((await db.adLinks.toArray()).map((l) => l.to)).toEqual(['lead:Radio']);
    for (const bad of ['link:', 'link:A B', 'x', 'site:google.com', 'javascript:1']) { expect(goodPlace(bad)).toBe(false); await expect(matchAd('google', 'A', bad)).rejects.toThrow('Choose'); }
  });
  it('is shared with the team, under the same ID on every computer', async () => {
    for (const t of ['adSpend', 'adLink']) { expect(SYNCED_TABLES.find((s) => s.entityType === t)).toMatchObject({ key: 'text', matchBy: 'id' }); expect(folderOf(t)).toBe('everyone'); }
    await add(GOOGLE);
    const first = (await db.adSpend.toArray()).map((x) => x.id).sort();
    await db.adSpend.clear(); await add(GOOGLE);
    expect((await db.adSpend.toArray()).map((x) => x.id).sort()).toEqual(first);
  });
});

describe('what came back', () => {
  const TODAY = '2026-12-30';
  const spent = (campaign: string, days: Record<string, number>, o: Partial<AdSpend> = {}): AdSpend => ({ id: campaign, source: 'google', campaign, currency: 'GBP', from: '2026-12-01', to: '2026-12-31', days: Object.fromEntries(Object.entries(days).map(([d, p]) => [d, [p, 1, 10]])), spend: Object.values(days).reduce((a, b) => a + b, 0), clicks: 0, shown: 0, updatedAt: '', ...o });
  const person = (id: number, o = {}) => ({ id, syncId: `s${id}`, name: `P${id}`, createdAt: '2026-12-10T09:00:00Z', ...o }) as any;
  const came = (contactId: number, from: string, o = {}) => ({ id: `e${contactId}${from}`, contactId, from, added: true, status: 'new', receivedAt: '2026-12-10T09:00:00Z', ...o }) as any;
  const paid = (id: number, net: number, o = {}) => ({ id: `i${id}${net}`, contactId: id, contactSyncId: `s${id}`, status: 'sent', lines: [{ description: '', quantity: 1, unitPrice: net, vatCode: 'standard' }], payments: [{ amount: net * 1.2, amountGBP: net * 1.2, method: 'bank' }], ...o }) as any;
  const run = (o: Partial<AdRecords>, days: number | null = 30) => adFigures({ spend: [], links: [], contacts: [], enquiries: [], invoices: [], currency: 'GBP', ...o }, days, TODAY);
  const link = (campaign: string, to: string): AdLink => ({ id: campaign, source: 'google', campaign, to, updatedAt: '' });

  it('follows a campaign to money, without VAT on either side', () => {
    const f = run({ spend: [spent('Spring Boilers', { '2026-12-05': 5000 })], contacts: [person(1), person(2)], enquiries: [came(1, 'link:spring-boilers'), came(2, 'link:spring-boilers')], invoices: [paid(1, 200)] });
    expect(f.rows).toMatchObject([{ to: 'link:spring-boilers', spend: 5000, leads: 2, bought: 1, paid: 20000, campaigns: [{ auto: true }] }]);
    expect([f.spend, f.matched, f.leads, f.bought, f.paid]).toEqual([5000, 5000, 2, 1, 20000]);
  });
  it('counts only money that came in, on invoices that stand', () => {
    const base = { spend: [spent('A', { '2026-12-05': 100 })], contacts: [person(1)], enquiries: [came(1, 'link:a')] };
    expect(run({ ...base, invoices: [paid(1, 10, { status: 'void' }), paid(1, 11, { status: 'draft' })] }).rows[0]).toMatchObject({ bought: 0, paid: 0 });
    expect(run({ ...base, invoices: [paid(1, 100, { payments: [{ amount: 60, amountGBP: 60, method: 'bank' }] })] }).rows[0]).toMatchObject({ bought: 1, paid: 5000 });
  });
  it('doesn’t count spam, existing customers, deleted ones or the same person twice', () => {
    const f = run({ spend: [spent('A', { '2026-12-05': 100 })], contacts: [person(1), person(2), person(3, { isDeleted: true }), person(4)], enquiries: [came(1, 'link:a'), came(1, 'link:a', { id: 'again' }), came(2, 'link:a', { added: false }), came(3, 'link:a'), came(4, 'link:a', { status: 'spam' }), came(4, 'link:b')] });
    expect(f.rows[0].leads).toBe(1);
  });
  it('counts leads from the first day it cost anything', () => {
    const f = run({ spend: [spent('A', { '2026-12-01': 0, '2026-12-11': 100 })], contacts: [person(1), person(2)], enquiries: [came(1, 'link:a'), came(2, 'link:a', { receivedAt: '2026-12-11T00:00:00Z' })] }, null);
    expect(f.rows[0].leads).toBe(1);
  });
  it('puts campaigns that share leads together, so nobody’s counted twice', () => {
    const f = run({ spend: [spent('A', { '2026-12-05': 100 }), spent('B', { '2026-12-06': 200 }), spent('C', { '2026-12-06': 50 })], links: [link('A', 'lead:Radio'), link('B', 'lead:Radio'), link('C', 'link:c')], contacts: [person(1, { leadSource: 'Radio' })], enquiries: [came(1, 'link:c')], invoices: [paid(1, 10)] });
    expect(f.rows.map((r) => [r.campaigns.map((c) => c.name), r.spend, r.leads])).toEqual([[['A', 'B'], 300, 1], [['C'], 50, 1]]);
    // One person came both ways: once in the total.
    expect([f.leads, f.paid]).toEqual([1, 1000]);
  });
  it('says nothing about a campaign nobody’s matched, and lets somebody say no', () => {
    const spend = [spent('A', { '2026-12-05': 100 })], rest = { contacts: [person(1)], enquiries: [came(1, 'link:a')] };
    expect(run({ spend, ...rest, enquiries: [] })).toMatchObject({ matched: 0, rows: [{ to: null, leads: 0 }] });
    expect(run({ spend, ...rest, links: [link('A', '')] })).toMatchObject({ matched: 0, spend: 100, leads: 0, rows: [{ to: null }] });
    expect(run({ spend, ...rest, links: [link('A', 'constructor')] }).rows[0].to).toBeNull();
  });
  it('keeps to the period, and says what it can’t share out', () => {
    const spend = [spent('A', { '2026-11-30': 7, '2026-12-01': 100, '2026-12-30': 1, '2026-12-31': 50 }), { ...spent('T', {}, { from: '2026-11-01', to: '2026-12-05' }), days: undefined, spend: 900 }, { ...spent('U', {}, { from: '2026-12-01', to: '2026-12-05' }), days: undefined, spend: 30 }, spent('Dollars', { '2026-12-05': 999 }, { currency: 'USD' })];
    const f = run({ spend });
    expect([f.spend, f.leftOut, f.rows.map((r) => r.key)]).toEqual([131, 900, ['google|A', 'google|U']]);
    expect([run({ spend }, null).spend, run({ spend }, null).leftOut]).toEqual([1088, 0]);
  });
  it('offers the links and lead sources there are, and not websites', () => {
    expect(run({ contacts: [person(1, { leadSource: ' Radio ' }), person(2, { leadSource: '' }), person(3, { leadSource: 'Gone', isDeleted: true })], enquiries: [came(1, 'link:van'), came(2, 'site:google.com'), came(2, 'direct')], links: [link('A', 'link:old')] }).places).toEqual(['lead:Radio', 'link:old', 'link:van']);
  });
});
