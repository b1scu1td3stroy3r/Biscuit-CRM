import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { db } from '../packages/storage/src/db';
import { loadInvoiceSettings, saveInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { broken, cleanContract, contractPrint, describe as say, sealFor, shortPrint } from '../packages/storage/src/contracts';
import { contractPdf } from '../packages/storage/src/contractPdf';
import { attachSigned, lockContract, saveContract, signContract, unlockContract } from '../packages/storage/src/contractStore';
import { handleCustomerRequest, handlePortalRequest } from '../packages/storage/src/portal';
import { connectPortal, copyFor, giveAccess, keepPortal } from '../packages/storage/src/portalClient';
import { KEEP_SIGNED, toPortal } from '../packages/storage/src/portalContracts';
import { contractRef } from '../packages/storage/src/portalKeys';
import { collectReplies, setAside } from '../packages/storage/src/portalReplies';
import { askEmail, AskInput, askProblem, askToSign, confirmSigned, contractFor, previewSigning, withdrawAsk } from '../packages/storage/src/portalSigning';
import { digitsAdd, newSigningCode } from '../packages/storage/src/signingCode';
import { portalObjects, sqlite } from './portalObjects';

const HOST = 'https://portal.test', TOKEN = 'publishing-token-for-tests-0123456789', NOW = Date.parse('2026-12-27T15:00:00Z'), DAY = 86_400_000;
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const OLD_SEAL = '30b24b48c7624bcd31ab9e391ac4dcf4a01ef4f8afd2d9c4fb2d6543dee181df';
let objects: ReturnType<typeof portalObjects>, old = false;
const worker = (r: Request) => handlePortalRequest(r, { PUBLISH_TOKEN: TOKEN }, (c, x) => handleCustomerRequest(x, objects.of(c)));
const via = (async (u: string, i: any) => { const { redirect: _, credentials: __, ...rest } = i, r = await worker(new Request(u, rest)); if (!old || i.method !== 'GET') return r; const { can: ___, ...told } = await r.json(); return new Response(JSON.stringify(told), { status: r.status }); }) as unknown as typeof fetch;
const TEXT = '# Work\n{{us}} looks after the boiler for {{them}}.\n\n# Price\n{{value}}, “each” month.';
const terms = { title: 'Boiler care', side: 'customer' as const, contactId: 1, partyName: 'Pat Marker', text: TEXT, value: 120, per: 'month' as const, start: '2027-01-01', end: '2027-12-31', renewMonths: 12, noticeDays: 30 };
const locked = async (o: object = {}) => lockContract((await saveContract({ ...terms, ...o }, 'Jo')).id, 'Acme Plumbing', 'Jo');
const ask: AskInput = { who: 'Pat Marker', by: '2027-01-10', code: true, witness: false };
const store = new Map<string, string>();
type Page = { html: () => Promise<string>; sign: (o?: Record<string, string>) => Promise<number> };
async function customer(id = 1): Promise<Page> {
  const m = await giveAccess(id, 'Jo', via), link = new URL(m.text.match(/https:\/\/\S+/)![0]).pathname;
  const cookie = ((await worker(new Request(HOST + link, { method: 'POST', headers: { origin: HOST } }))).headers.get('set-cookie') || '').split(';')[0];
  const html = async () => (await worker(new Request(`${HOST}/`, { headers: { cookie } }))).text();
  return { html, sign: async (o = {}) => {
    const form = (await html()).split('<form ').find((f) => f.includes('action="/sign"')) ?? '';
    const body = new URLSearchParams({ ...Object.fromEntries([...form.matchAll(/type="hidden" name="(\w+)" value="([^"]*)"/g)].map((x) => [x[1], x[2]])), say: 'yes', name: 'Pat Marker', agree: 'on', ...o });
    return (await worker(new Request(`${HOST}/sign`, { method: 'POST', headers: { cookie, origin: HOST }, body }))).status;
  } };
}
const publish = () => keepPortal(true, via), collect = () => collectReplies(true, via), replies = () => db.portalReplies.toArray();
/** A slip in the code that still adds up. */
const wrong = (code: string) => { for (let n = 0; n < 1e7; n++) { const s = String(n).padStart(7, '0'); if (s !== code && digitsAdd(s)) return s; } return ''; };

describe.skipIf(!sqlite)('signing in the customer portal', () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW }); store.clear(); objects = portalObjects(); old = false;
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), length: 0, key: () => null });
    for (const t of db.tables) await t.clear();
    await db.contacts.bulkAdd([{ id: 1, syncId: 's1', accountNumber: 'A1', name: 'Pat Marker', email: 'pat@example.com', stage: 'Sales' }, { id: 2, syncId: 's2', accountNumber: 'A2', name: 'Sam Other', email: 'sam@example.com', stage: 'Sales' }] as any);
    const s = await loadInvoiceSettings(); await saveInvoiceSettings({ ...s, company: { name: 'Acme Plumbing', phone: '01925 000000', email: 'office@acme.test' } });
    await connectPortal(HOST, TOKEN, via);
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('goes from asking to a sealed signature that only a person puts on the contract', async () => {
    const page = await customer(), c = await askToSign((await locked()).id, ask, 'Jo', via); await publish();
    const html = await page.html(); for (const s of ['Boiler care', '1. Work', 'Acme Plumbing looks after the boiler for Pat Marker.', '£120.00 a month', '“each” month', '1 January 2027', '31 December 2027', '12 months at a time', '30 days', 'Version 1', 'sign by 10 January 2027', shortPrint(await contractPrint(c))]) expect(html, s).toContain(s);
    expect([html.includes(c.ask!.code!), say(c, { state: 'locked' })]).toEqual([false, 'Waiting for Pat Marker to sign in their portal, by 10 January 2027']);
    vi.setSystemTime(NOW + 3_600_000); expect(await page.sign({ code: c.ask!.code! })).toBe(303); await collect();
    const [r] = await replies(); expect([r.kind, r.name, (await db.contracts.get(c.id))!.theirs]).toEqual(['signed', 'Pat Marker', undefined]);
    expect(await contractFor(r)).toMatchObject({ warn: [] });
    await signContract(c.id, 'ours', 'Jo Acme', PNG, 'Jo', '2026-12-27');
    const done = await confirmSigned(r.id, 'Jo'); expect(done).toMatchObject({ status: 'signed', signedOn: '2026-12-27', ask: undefined, theirs: { name: 'Pat Marker', at: r.at, data: '', portal: { sentTo: 'pat@example.com', code: 'matched', confirmedBy: 'Jo', ref: r.contract!.ref } } });
    expect(await broken(cleanContract(await db.contracts.get(c.id))!)).toEqual([]);
    for (const p of [{ sentTo: 'x@example.com' }, { code: 'none' }, { confirmedBy: 'Al' }, { ref: 'x' }, { access: 'x' }, { confirmedAt: '2026-01-01' }]) expect(await broken({ ...done, theirs: { ...done.theirs!, portal: { ...done.theirs!.portal!, ...p } as any } }), JSON.stringify(p)).toEqual(['theirs']);
    expect(await broken({ ...done, final: `${done.final} ` })).toEqual(['ours', 'theirs']);
    await expect(confirmSigned(r.id, 'Jo')).rejects.toThrow('already dealt with');
    expect((await db.contractLog.where('contractId').equals(c.id).toArray()).map((l) => l.what)).toEqual(expect.arrayContaining(['Asked Pat Marker to sign in their portal by 10 January 2027', 'Pat Marker signed for Pat Marker in the customer portal. Both sides have signed']));
    await publish(); expect(await page.html()).toContain('Signed for Pat Marker by Pat Marker on 27 December 2026');
    expect((await PDFDocument.load(await contractPdf(done))).getPageCount()).toBeGreaterThan(0);
  });
  it('shows every single thing that’s sealed', async () => {
    const c = await askToSign((await locked({ title: 'MARK-title', partyName: 'MARK-party', text: '# MARK-head\nMARK-words {{us}}', value: 7654.32 })).id, ask, 'Jo', via).catch(() => null); expect(c).toBeNull(); // no access yet
    const page = await customer(); const d = await askToSign((await locked({ title: 'MARK-title', partyName: 'MARK-party', text: '# MARK-head\nMARK-words', value: 7654.32, start: '2027-02-03', end: '2027-04-05', renewMonths: 7, noticeDays: 11 })).id, ask, 'Jo', via); await publish();
    const html = await page.html(); for (const s of ['MARK-title', 'MARK-party', 'MARK-head', 'MARK-words', 'Acme Plumbing', '£7,654.32 a month', '3 February 2027', '5 April 2027', '7 months at a time', '11 days', 'Version 1']) expect(html, s).toContain(s);
    // And changing any one of them changes what it's called.
    const base = await contractRef('p', (await toPortal(d, NOW))!); for (const o of [{ title: 'x' }, { version: 2 }, { ourName: 'x' }, { partyName: 'x' }, { final: 'x' }, { value: 1 }, { per: 'year' }, { start: '2027-02-04' }, { end: '2027-04-06' }, { renewMonths: 8 }, { noticeDays: 12 }, { id: 'x' }, { ask: { ...d.ask!, at: 'later' } }]) expect(await contractRef('p', (await toPortal({ ...d, ...o } as any, NOW))!), JSON.stringify(o)).not.toBe(base);
    expect(await contractRef('q', (await toPortal(d, NOW))!)).not.toBe(base);
  });
  it('refuses the wrong code, tells only the business, and lets them try again', async () => {
    const page = await customer(), c = await askToSign((await locked()).id, ask, 'Jo', via); await publish();
    expect(await page.sign({ code: wrong(c.ask!.code!) })).toBe(303); expect(await page.html()).toContain('You signed this on'); await collect();
    const [r] = await replies(); expect(await contractFor(r)).toEqual({ problem: expect.stringContaining('code they typed is wrong') }); await expect(confirmSigned(r.id, 'Jo')).rejects.toThrow('code they typed');
    await setAside(r.id, 'Jo', via); expect(await page.sign({ code: c.ask!.code! })).toBe(303); await collect(); const two = (await replies()).find((x) => x.state === 'new')!; expect(await contractFor(two)).toMatchObject({ warn: [] });
  });
  it('points out another name, and when no code was asked for', async () => {
    const page = await customer(), c = await askToSign((await locked()).id, { ...ask, code: false }, 'Jo', via); await publish(); expect([c.ask!.code, (await page.html()).includes('7-digit')]).toEqual([undefined, false]);
    await page.sign({ name: 'Al Marker' }); await collect(); const [r] = await replies(); expect((await contractFor(r) as any).warn).toEqual(['You asked Pat Marker to sign, and the name typed was Al Marker.', expect.stringContaining('No code')]);
    expect((await confirmSigned(r.id, '')).theirs!.portal).toMatchObject({ code: 'none', confirmedBy: 'Someone' }); expect((await db.contracts.get(c.id))!.status).toBe('locked'); // your side hasn't signed
  });
  it('won’t take a signature to anything but what they saw', async () => {
    const page = await customer(), c = await askToSign((await locked()).id, ask, 'Jo', via); await publish(); await page.sign({ code: c.ask!.code! }); await collect(); const [r] = await replies(), was = (await db.contracts.get(c.id))!;
    const refused = async (what: string) => { expect(await contractFor(r), what).toEqual({ problem: expect.any(String) }); await expect(confirmSigned(r.id, 'Jo'), what).rejects.toThrow(); await db.contracts.put(was); expect(await contractFor(r), `${what}, back`).toMatchObject({ warn: [] }); };
    await unlockContract(c.id, 'Jo'); await refused('unlocked');
    await unlockContract(c.id, 'Jo'); const again = await lockContract(c.id, 'Acme Plumbing', 'Jo'); await askToSign(c.id, ask, 'Jo', via); expect(again.final).toBe(was.final); await refused('locked again with the same words');
    await withdrawAsk(c.id, 'Jo'); await refused('withdrawn'); vi.setSystemTime(NOW + 1000); await withdrawAsk(c.id, 'Jo'); await askToSign(c.id, ask, 'Jo', via); await refused('asked again');
    await db.contracts.put({ ...was, final: `${was.final}!` }); await refused('changed behind its back'); await signContract(c.id, 'theirs', 'Pat', PNG, 'Jo', '2026-12-27'); await refused('signed on screen');
    await db.contracts.delete(c.id); await refused('deleted'); await db.contracts.put({ ...was, contactId: 2 }); await refused('someone else’s');
    await db.contracts.put({ ...was, onlyHere: true }); await refused('made private'); await attachSigned(c.id, { name: 'x', data: PNG, signedOn: '2026-12-27' }, 'Jo', '2026-12-27'); await refused('signed on paper');
    for (const bad of [{ name: '' }, { access: undefined }, { email: undefined }, { contract: { ...r.contract!, ref: 'x' } }, { portalId: 'x' }, { at: '2027-01-11T09:00:00Z' }]) expect(await contractFor({ ...r, ...bad } as any), JSON.stringify(bad)).toEqual({ problem: expect.any(String) });
    // Signed in time counts, even if nobody looks until later.
    vi.setSystemTime(NOW + 40 * DAY); expect(await contractFor(r)).toMatchObject({ warn: [] });
  });
  it('lets your side sign meanwhile', async () => { const page = await customer(), c = await askToSign((await locked()).id, ask, 'Jo', via); await publish(); await page.sign({ code: c.ask!.code! }); await signContract(c.id, 'ours', 'Jo', PNG, 'Jo', '2026-12-27'); await collect(); expect((await confirmSigned((await replies())[0].id, 'Jo')).status).toBe('signed'); });
  it('takes a request for a change, and lets go of it when it’s unlocked', async () => {
    const page = await customer(), c = await askToSign((await locked()).id, ask, 'Jo', via); await publish(); expect(await page.sign({ say: 'no', text: 'Make it <b>£100</b>', agree: '', name: '', code: '' })).toBe(303); await collect();
    const [r] = await replies(); expect(r).toMatchObject({ kind: 'changes', text: 'Make it <b>£100</b>', contract: { title: 'Boiler care' } }); await expect(confirmSigned(r.id, 'Jo')).rejects.toThrow(); expect(await page.html()).toContain('You asked for something to be changed on');
    expect((await unlockContract(c.id, 'Jo')).ask).toBeUndefined(); await publish(); expect(await page.html()).not.toContain('Boiler care');
  });
  it('never puts anything there that nobody picked', async () => {
    const page = await customer(); for (const o of [{}, { side: 'staff', contactId: undefined }, { onlyHere: true }, { side: 'supplier', contactId: undefined }]) await locked({ title: 'SECRET', ...o }); await saveContract({ ...terms, title: 'SECRET' }, 'Jo');
    // Even if the record says it was asked for.
    for (const c of await db.contracts.toArray()) if (c.side !== 'customer' || c.onlyHere || c.status === 'draft') await db.contracts.update(c.id, { contactId: 1, ask: { who: 'x', by: '2027-01-10', at: 'x', askedBy: 'x' } });
    await askToSign((await locked({ title: 'Theirs', contactId: 2, partyName: 'Sam' })).id, ask, 'Jo', via).catch(() => {});
    await publish(); const html = await page.html(); expect([html.includes('SECRET'), html.includes('Theirs'), html.includes('Contracts')]).toEqual([false, false, false]);
  });
  it('says what’s wrong before asking', async () => {
    const c = await locked(), T = '2026-12-27', p = (o: object, a: object = {}) => askProblem({ ...c, ...o } as any, { ...ask, ...a }, T);
    for (const [o, a, s] of [[{ side: 'staff' }, {}, 'one of your customers'], [{ onlyHere: true }, {}, 'kept on this computer'], [{ status: 'draft' }, {}, 'Lock it'], [{ theirs: {} }, {}, 'already signed'], [{}, { witness: true }, 'witness in the room'], [{}, { who: ' ' }, 'who should'], [{}, { who: 'Paweł' }, 'closest letters'], [{}, { by: '2026-12-26' }, 'from today'], [{}, { by: '2027-06-01' }, '90 days'], [{ final: 'x'.repeat(60_001) }, {}, 'too long']] as [object, object, string][]) expect(p(o, a), s).toContain(s);
    expect([p({}), p({ final: 'x'.repeat(60_000) }), p({}, { by: T })]).toEqual([null, null, null]);
    await expect(askToSign(c.id, ask, 'Jo', via)).rejects.toThrow('Give them access first'); await customer(); old = true; await expect(askToSign(c.id, ask, 'Jo', via)).rejects.toThrow('older version'); old = false;
    const hidden = await locked({ text: 'Pay £10\u200b0' }); await expect(askToSign(hidden.id, ask, 'Jo', via)).rejects.toThrow('exactly as it’s written'); await expect(previewSigning(hidden, ask)).rejects.toThrow('exactly'); expect((await db.contracts.get(hidden.id))!.ask).toBeUndefined();
    for (let i = 0; i < 3; i++) await askToSign((await locked()).id, ask, 'Jo', via); await expect(askToSign(c.id, ask, 'Jo', via)).rejects.toThrow('already have 3');
  });
  it('won’t half-fit a page that’s full', async () => {
    await customer(); const big = 'é'.repeat(59_000); await askToSign((await locked({ text: big })).id, ask, 'Jo', via); await askToSign((await locked({ text: big })).id, ask, 'Jo', via);
    const c = await locked({ text: big }); await expect(askToSign(c.id, ask, 'Jo', via)).rejects.toThrow('doesn’t fit'); expect((await db.contracts.get(c.id))!.ask).toBeUndefined(); const copy = await copyFor(1); expect(copy.contracts.map((x) => x.text.length)).toEqual([59_000, 59_000]);
  });
  it('previews what they get, and never emails the code', async () => {
    const page = await customer(), c = await locked(), preview = await previewSigning(c, ask), asked = await askToSign(c.id, ask, 'Jo', via); await publish(); const body = (h: string) => h.slice(h.indexOf('<summary><b>Boiler')).split('</form>')[0].replace(/value="[^"]*"/g, '');
    expect(body(preview)).toBe(body(await page.html())); const m = await askEmail(asked); expect([m.to, m.text.includes(asked.ask!.code!), m.text.includes('/in/'), m.text.includes('never email it')]).toEqual(['pat@example.com', false, false, true]);
  });
  it('lets go 30 days after it’s confirmed, and keeps old seals as they were', async () => {
    const page = await customer(), c = await askToSign((await locked()).id, ask, 'Jo', via); await publish(); await page.sign({ code: c.ask!.code! }); await collect(); const done = await confirmSigned((await replies())[0].id, 'Jo');
    expect([!!(await toPortal(done, NOW + KEEP_SIGNED - 1)), await toPortal(done, NOW + KEEP_SIGNED + 1)]).toEqual([true, null]);
    const asked = await askToSign((await locked()).id, ask, 'Jo', via), out = Date.parse(ask.by); expect([!!(await toPortal(asked, out + KEEP_SIGNED - 1)), await toPortal(asked, out + KEEP_SIGNED + DAY)]).toEqual([true, null]);
    // Worked out before signing in the portal existed.
    expect(await sealFor({ id: 'c', version: 1, title: 'T', ourName: 'U', partyName: 'P', final: 'W', value: 1, per: 'year' } as any, 'ours', { name: 'N', at: '2026-01-01T00:00:00Z', data: 'D' })).toBe(OLD_SEAL);
    for (const bad of [{ portal: {} }, { portal: { ...done.theirs!.portal, code: 'x' } }, { portal: { ...done.theirs!.portal, sentTo: 5 } }]) expect(cleanContract({ ...done, theirs: { ...done.theirs, ...bad } })!.theirs).toBeUndefined();
  });
  it('shows hostile text as text, in every part of a contract', async () => {
    const x = (n: string) => `<img src=x onerror=${n}>"'&`, page = await customer();
    const c = await askToSign((await locked({ title: x('title'), partyName: x('party'), text: `# ${x('head')}\n${x('words')}` })).id, { ...ask, who: x('who') }, 'Jo', via); await signContract(c.id, 'ours', x('ours'), PNG, 'Jo', '2026-12-27'); await publish();
    const html = await page.html(); for (const n of ['title', 'party', 'head', 'words', 'who', 'ours']) expect(html, n).toContain(`&lt;img src=x onerror=${n}&gt;&quot;&#39;&amp;`); expect(html).not.toContain('<img');
  });
  it('makes codes that catch a slip', () => {
    const all = Array.from({ length: 300 }, newSigningCode); expect([all.every((c) => /^\d{7}$/.test(c) && digitsAdd(c)), new Set(all).size > 290]).toEqual([true, true]);
    for (const c of all.slice(0, 20)) for (let i = 0; i < 7; i++) for (let d = 0; d < 10; d++) if (String(d) !== c[i]) expect(digitsAdd(c.slice(0, i) + d + c.slice(i + 1))).toBe(false);
  });
});
