import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../packages/storage/src/db';
import { newStorageKey, pullRelayEvents, RelayEvent } from '../packages/storage/src/edgeWorkerRelay';
import { newBooking } from '../packages/storage/src/booking';
import { handleBookingRequest } from '../packages/storage/src/bookingRelay';
import { FormEnv, handleFormRequest } from '../packages/storage/src/formRelay';
import { campaignResult, renderCampaignEmail } from '../packages/storage/src/marketing';
import { marketingFigures } from '../packages/storage/src/marketingFigures';
import { cleanFrom, MOST_A_DAY, tagOf } from '../packages/storage/src/visits';
import { newWebForm, receive } from '../packages/storage/src/webFormStore';

const KEY = newStorageKey(), PULL = { Authorization: 'Bearer pull' }, SEEN = { 'sec-fetch-dest': 'document' };
function relay() {
  let ms = Date.parse('2026-12-29T10:00:00Z');
  const m = new Map<string, { v: string; until: number }>(), live = (k: string) => { const x = m.get(k); return x && x.until > ms ? x : undefined; };
  const env: FormEnv = { SIGNING_SECRET: 's', PULL_TOKEN: 'pull', STORAGE_KEY: KEY, RELAY_KV: {
    get: async (k) => live(k)?.v ?? null, delete: async (k) => void m.delete(k),
    put: async (k, v, o) => void m.set(k, { v, until: ms + (o?.expirationTtl ?? 1e10) * 1000 }),
    bump: async (k, ttl) => { const x = live(k), n = Number(x?.v || 0) + 1; m.set(k, { v: String(n), until: x?.until ?? ms + ttl * 1000 }); return n; },
    list: async ({ prefix, limit = 1000 }) => { const all = [...m.keys()].filter((k) => k.startsWith(prefix) && live(k)).sort(); return { keys: all.slice(0, limit).map((name) => ({ name })), list_complete: all.length <= limit }; },
  } };
  const call = async (path: string, init: RequestInit = {}) => { const r = new Request(`https://relay.test${path}`, init); return (await handleBookingRequest(r, env, ms)) || (await handleFormRequest(r, env, Math.floor(ms / 1000)))!; };
  const visits = async () => (await (await call('/visits', { headers: PULL })).json()).visits;
  const publish = async (o: object = {}) => { const f = { ...newWebForm('Oak'), ...o }; expect((await call(`/forms/${f.id}`, { method: 'PUT', headers: PULL, body: JSON.stringify(f) })).status).toBe(200); return f.id; };
  const pull = async () => { const got: RelayEvent[] = []; await pullRelayEvents({ url: 'https://relay.test', pullToken: 'pull', storageKey: KEY }, async (e) => void got.push(e), ((u: string, i: RequestInit) => call(new URL(u).pathname + new URL(u).search, i)) as any, 'submissions'); return got; };
  return { call, visits, publish, pull, m, wait: (n: number) => { ms += n * 1000; } };
}
const hidden = (html: string, name: string) => html.match(new RegExp(`name="${name}" value="([^"]*)"`))![1];

describe('counting openings on the relay', () => {
  it('counts each place, and keeps nothing about who it was', async () => {
    const r = relay(), id = await r.publish();
    const go = (q: string, h: Record<string, string> = {}) => r.call(`/f/${id}${q}`, { headers: { ...SEEN, 'cf-connecting-ip': '203.0.113.9', ...h } });
    await go(''); await go('?from=Spring 26!'); await go('?utm_campaign=SPRING-26'); await go('', { referer: 'https://www.google.com/search?q=private+words' });
    expect(await r.visits()).toEqual([{ form: id, day: '2026-12-29', from: { direct: 1, 'link:spring-26': 2, 'site:google.com': 1 } }]);
    const kept = [...r.m].filter(([k]) => k.startsWith('seen:')).map(([k, v]) => k + v.v).join();
    expect(kept).not.toMatch(/203\.0|private/);
    expect((await go('')).headers.get('set-cookie')).toBeNull();
    expect((await r.call('/visits')).status).toBe(401);
  });

  it('leaves out programs, previews and pages fetched ahead of time', async () => {
    const r = relay(), id = await r.publish();
    await r.call(`/f/${id}`); await r.call(`/f/${id}`, { method: 'HEAD', headers: SEEN }); await r.call(`/f/${id}`, { headers: { ...SEEN, 'sec-purpose': 'prefetch;prerender' } }); await r.call(`/f/${id}?away=1`, { headers: SEEN });
    expect(await r.visits()).toEqual([]);
  });

  it('can’t be filled up, and a page still opens if counting fails', async () => {
    const r = relay(), id = await r.publish();
    for (let i = 0; i < 40; i++) await r.call(`/f/${id}?from=t${i}`, { headers: SEEN });
    const [v] = await r.visits();
    expect(Object.keys(v.from)).toHaveLength(31);
    expect(v.from.other).toBe(10);
    r.m.set(`seen:2026-12-29:${id}`, { v: JSON.stringify({ direct: MOST_A_DAY }), until: Infinity });
    await r.call(`/f/${id}`, { headers: SEEN });
    expect((await r.visits())[0].from.direct).toBe(MOST_A_DAY);
    r.m.set(`seen:2026-12-29:${id}`, { v: 'broken', until: Infinity });
    expect((await r.call(`/f/${id}`, { headers: SEEN })).status).toBe(200);
  });

  it('won’t take a made-up place', () => {
    for (const x of ['link:<b>', 'site:a b', '__proto__', 'link:', 5, null, `link:${'a'.repeat(60)}`]) expect(cleanFrom(x)).toBe('');
    expect([tagOf(' SPRING 26! '), tagOf('--x--'), tagOf('ann@example.com')]).toEqual(['spring-26', 'x', 'ann-example.com']);
  });
});

describe('from a link to a lead', () => {
  beforeEach(async () => { for (const t of db.tables) await t.clear(); });
  const answers = 'q_name=Ann&q_email=ann@example.com&q_message=Hi';

  it('a campaign’s link puts the lead on that campaign', async () => {
    const r = relay(), id = await r.publish();
    await db.webForms.put({ ...newWebForm('Oak'), id });
    await db.campaigns.put({ id: 'c1', code: 'SPRING26', name: 'Spring' } as any);
    const page = await (await r.call(`/f/${id}?from=spring26`, { headers: SEEN })).text();
    r.wait(5);
    await r.call(`/f/${id}?from=spring26`, { method: 'POST', body: `${answers}&token=${encodeURIComponent(hidden(page, 'token'))}&from=${encodeURIComponent(hidden(page, 'from'))}` });
    const [e] = await r.pull();
    expect((await receive(e))!.from).toBe('link:spring26');
    expect((await db.contacts.toArray())[0]).toMatchObject({ leadSource: 'SPRING26', leadCampaignId: 'c1' });
  });

  it('a link nobody knows leaves the form’s own source, and nonsense is dropped', async () => {
    const f = { ...newWebForm('Oak'), source: 'Event' }; await db.webForms.put(f);
    const body = (from: unknown, name: string) => ({ id: `0000000000001-${crypto.randomUUID()}`, receivedAt: '2026-12-29T10:00:00Z', body: JSON.stringify({ form: f.id, marketing: '', from, answers: [{ key: 'name', label: 'n', value: name }, { key: 'email', label: 'e', value: `${name}@example.com` }] }) });
    expect((await receive(body('link:van', 'a')))!.from).toBe('link:van');
    expect((await receive(body('<script>', 'b')))!.from).toBeUndefined();
    expect((await db.contacts.toArray()).map((c) => c.leadSource)).toEqual(['Event', 'Event']);
  });

  it('counts a booking once, however many times they look at, and remembers where they came from', async () => {
    const r = relay(), id = await r.publish({ booking: { ...newBooking(), where: 'Here', noticeHours: 0 } });
    const list = await (await r.call(`/b/${id}?from=van`, { headers: SEEN })).text();
    const links = [...list.matchAll(/href="(\/b\/[^"]*at=[^"]*)"/g)].map((x) => x[1].replace(/&amp;/g, '&'));
    expect(links.length).toBeGreaterThan(3);
    const page = await (await r.call(links[3], { headers: SEEN })).text();
    await r.call(page.match(/href="(\/b\/[^"]*)">Choose a different/)![1], { headers: SEEN });
    r.wait(5);
    expect((await r.call(links[3], { method: 'POST', body: `${answers}&token=${encodeURIComponent(hidden(page, 'token'))}&from=x` })).status).toBe(303);
    expect((await r.visits())[0].from).toEqual({ 'link:van': 1 });
    expect(JSON.parse((await r.pull())[0].body).from).toBe('link:van');
  });
});

describe('campaign emails', () => {
  const id = '019b0000-0000-7000-8000-000000000001', who = { name: 'Ann', email: 'ann@example.com' }, ctx = { senderName: 'T', businessName: 'Oak' };
  const mail = (body: string, code?: string) => renderCampaignEmail({ subject: 's', body, code }, who, ctx);
  it('say which campaign on links to your own pages, and nothing about who it went to', () => {
    const e = mail(`Book: https://r.workers.dev/b/${id}. Or https://r.workers.dev/f/${id}?embed=1 or https://example.com/f/other`, 'SPRING26');
    expect(e.text).toContain(`/b/${id}?from=spring26. Or`);
    expect(e.html).toContain(`href="https://r.workers.dev/b/${id}?from=spring26"`);
    expect(e.text.match(/from=/g)).toHaveLength(1);
    expect(e.text).not.toContain('ann');
    expect(mail(`https://r.workers.dev/f/${id}`).text).not.toContain('from=');
  });
});

describe('the figures', () => {
  const day = '2026-12-29', F = 'f1';
  const contact = (id: number, p: any = {}): any => ({ id, name: `c${id}`, email: '', stage: 'Lead', leadSource: 'Website', createdAt: '2026-12-20T10:00:00Z', ...p });
  const enq = (contactId: number, from?: string, p: any = {}): any => ({ id: `e${contactId}${from}`, formId: F, formName: 'Contact', receivedAt: '2026-12-20T10:00:00Z', name: 'x', answers: [], marketing: '', contactId, added: true, status: 'new', from, ...p });
  const inv = (contactId: number, paid: number, p: any = {}): any => ({ id: `i${contactId}`, contactId, status: 'paid', lines: [], payments: [{ amount: paid, amountGBP: paid, method: 'Bank' }], fxRate: 1, ...p });
  const base = { visits: [], enquiries: [], forms: [], contacts: [], quotes: [], invoices: [], campaigns: [] };

  it('follows people from the link to the money', () => {
    const f = marketingFigures({ ...base, visits: [{ form: F, day: '2026-12-20', from: { 'link:van': 40, direct: 10 } }], enquiries: [enq(1, 'link:van'), enq(2, 'link:van'), enq(3, 'chat'), enq(4, 'link:van', { status: 'spam' }), enq(5, 'direct', { added: false })], contacts: [1, 2, 3, 5].map((i) => contact(i)), quotes: [{ contactId: 2, status: 'sent', sentAt: 'x' }] as any, invoices: [inv(1, 120), inv(5, 999)] }, 30, day);
    expect(f.places[0]).toMatchObject({ name: 'Link: van', opened: 40, enquiries: 2, leads: 2, quoted: 2, bought: 1, paid: 120 });
    expect(f.places.find((p) => p.from === 'chat')).toMatchObject({ opened: null, enquiries: 1 });
    // Already a customer: an enquiry, not a new lead, and their money isn't the page's doing.
    expect(f.places.find((p) => p.from === 'direct')).toMatchObject({ enquiries: 1, leads: 0, paid: 0 });
    expect([f.opened, f.enquiries, f.rate]).toEqual([50, 4, 6]); // the chat wasn't an opening, so it's not in the rate
  });

  it('gives no percentage from a handful, or when more wrote than were counted', () => {
    const v = (n: number) => [{ form: F, day, from: { direct: n } }];
    expect(marketingFigures({ ...base, visits: v(29), enquiries: [enq(1, 'direct')] }, 30, day).rate).toBeNull();
    expect(marketingFigures({ ...base, visits: v(30), enquiries: Array.from({ length: 31 }, (_, i) => enq(i, 'direct')) }, 30, day).rate).toBeNull();
  });

  it('keeps to the period, and compares only with days it was counting', () => {
    const r = { ...base, visits: [{ form: F, day: '2026-11-29', from: { direct: 5 } }, { form: F, day: '2026-11-30', from: { direct: 7 } }], enquiries: [enq(1, 'direct', { receivedAt: '2026-11-29T10:00:00Z' })], contacts: [contact(1, { createdAt: '2026-11-29T10:00:00Z' }), contact(2), contact(3, { createdAt: undefined })] };
    const f = marketingFigures(r, 30, day);
    expect([f.opened, f.enquiries, f.before, f.sources[0].leads, f.undated]).toEqual([7, 0, { opened: null, enquiries: 1 }, 1, 1]);
    expect(marketingFigures({ ...r, visits: [...r.visits, { form: F, day: '2026-10-31', from: { direct: 1 } }] }, 30, day).before!.opened).toBe(6);
    expect(marketingFigures(r, null, day)).toMatchObject({ opened: 12, enquiries: 1, before: null, undated: 0 });
  });

  it('doesn’t count a credit note as money in', () => {
    const credited = inv(1, 100, { payments: [{ amount: 30, amountGBP: 30, method: 'Bank' }, { amount: 70, amountGBP: 70, method: 'Credit note' }], source: 'S' });
    expect(marketingFigures({ ...base, contacts: [contact(1)], invoices: [credited] }, 30, day).sources[0].paid).toBe(30);
    expect(campaignResult({ id: 'c', code: 'S', recipients: [] } as any, [], [credited]).paidGBP).toBe(30);
  });

  it('counts an invoice once when it matches a customer both ways', () => {
    expect(marketingFigures({ ...base, contacts: [contact(1, { syncId: 's' })], invoices: [inv(1, 50, { contactSyncId: 's' })] }, 30, day).sources[0]).toMatchObject({ bought: 1, paid: 50 });
  });
});
