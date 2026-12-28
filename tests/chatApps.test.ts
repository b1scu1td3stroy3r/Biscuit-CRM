import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../packages/storage/src/db';
import { addChat, asSaid, keepChat, likelyCustomer, LINK_MAX, onlyNew, readPasted, whatsappLink } from '../packages/storage/src/chatApps';
import { inboxItems, pastWith, recordSent } from '../packages/storage/src/customerInbox';
import { conversation } from '../packages/storage/src/emailHelp';
import { marketingFigures } from '../packages/storage/src/marketingFigures';

const world = async () => ({ enquiries: await db.enquiries.toArray(), tickets: await db.customerTickets.toArray(), responses: [], invites: [], portal: [], calls: [], contacts: await db.contacts.toArray() });
const items = async () => inboxItems(await world());
const local = (y: number, m: number, d: number, h: number, min: number) => new Date(y, m - 1, d, h, min).getTime();
const them = (text: string, at = new Date().toISOString()) => ({ at, from: 'them' as const, by: 'Sam', text });
beforeEach(async () => { await Promise.all(db.tables.map((t) => t.clear())); await db.contacts.add({ id: 1, name: 'Ann Lee', company: 'Lee Ltd', email: 'ann@example.com', phone: '07700 900121', stage: 'Lead', createdAt: '', updatedAt: '' } as any); });

describe('reading a pasted chat', () => {
  it('reads all three ways WhatsApp writes them, in order, with long messages whole', () => {
    const c = readPasted('[11:16, 28/12/2026] Ann Lee: Hi, are you free?\n[11:16, 28/12/2026] Ann Lee: Friday: 10am\nor later\n[1:05 pm, 28/12/2026] Sam: Yes')!;
    expect(c.lines.map((l) => [l.who, l.text])).toEqual([['Ann Lee', 'Hi, are you free?'], ['Ann Lee', 'Friday: 10am\nor later'], ['Sam', 'Yes']]);
    expect(Math.floor(Date.parse(c.lines[0].at) / 60000) * 60000).toBe(local(2026, 12, 28, 11, 16)); expect(c.lines[1].at > c.lines[0].at).toBe(true);
    expect(Math.floor(Date.parse(c.lines[2].at) / 60000) * 60000).toBe(local(2026, 12, 28, 13, 5));
    const p = readPasted('28/12/2026, 11:16 - Messages and calls are end-to-end encrypted.\n28/12/2026, 11:17 - Ann: <Media omitted>\n28/12/2026, 11:18 - +44 7700 900121: ok')!;
    expect(p.lines.map((l) => l.text)).toEqual(['[A picture or file. See it in WhatsApp]', 'ok']);
    expect(readPasted('\u200e[28/12/2026, 11:16:02] Ann: hello')!.lines[0].text).toBe('hello');
  });
  it('reads American dates when they can’t be anything else, and drops ones that aren’t real', () => {
    expect(new Date(readPasted('[9:00 AM, 12/28/2026] A: x\n[9:00 AM, 1/2/2027] A: y')!.lines[1].at).getMonth()).toBe(0);
    expect(readPasted('[11:16, 31/02/2026] Ann: x')).toBeNull(); expect(readPasted('[45:99, 01/02/2026] Ann: x')).toBeNull();
  });
  it('is just words otherwise, and says what it couldn’t place', () => {
    expect(readPasted('See you at 11:16, 28/12/2026')).toBeNull(); expect(readPasted('')).toBeNull();
    expect(readPasted('end of a message\n[11:16, 28/12/2026] Ann: x')!.before).toBe('end of a message');
    const t = Date.now(); readPasted(`[${'1'.repeat(50000)}\n`.repeat(3) + '[1:1'.repeat(30000)); expect(Date.now() - t).toBeLessThan(1000);
  });
  it('knows the customer, or asks', () => {
    const c = { name: 'Ann Lee', company: 'Lee Ltd', phone: '07700 900121' };
    expect(likelyCustomer(['Sam', 'Ann Lee'], c)).toBe('Ann Lee'); expect(likelyCustomer(['Sam', '+44 7700 900121'], c)).toBe('+44 7700 900121'); expect(likelyCustomer(['Sam', 'Ann'], c)).toBe('Ann');
    expect(likelyCustomer(['Sam', 'Mum'], c)).toBe(''); expect(likelyCustomer(['Sam', 'Annie'], c, 'Sam')).toBe('Annie'); expect(likelyCustomer(['Ann Lee'], { name: 'x' })).toBe('');
  });
});

describe('keeping one', () => {
  it('puts it in the inbox with its customer, and says when it’s answered', async () => {
    const r = await keepChat({ via: 'whatsapp', name: 'whoever', phone: '+44 7700 900121', by: 'Sam', said: [them('Do you do gates?')] });
    let [i] = await items(); expect([i.contactId, i.name, i.via, i.phone, i.answered, i.about]).toEqual([1, 'Ann Lee', 'whatsapp', '+447700900121', false, 'Do you do gates?']);
    await new Promise((ok) => setTimeout(ok, 3)); await recordSent(i, 'We do.', 'Sam', 'WhatsApp');
    const w = await world(); [i] = inboxItems(w); expect(i.answered).toBe(true); expect(conversation(i, w).map((s) => [s.from, s.text])).toEqual([['them', 'Do you do gates?'], ['us', 'We do.']]);
    expect(pastWith(1, w).map((x) => x.what)).toEqual(['Sam on WhatsApp', 'They wrote on WhatsApp']); expect(await db.contacts.count()).toBe(1); expect(r.contactId).toBe(1);
  });
  it('pasting the same chat again adds only what’s new, and keeps two the same', async () => {
    const a = '[11:16, 26/12/2026] Ann Lee: ok\n[11:16, 26/12/2026] Ann Lee: ok\n[11:20, 26/12/2026] Sam: Great', b = `${a}\n[11:30, 26/12/2026] Ann Lee: See you then`;
    const said = (t: string) => asSaid(readPasted(t)!, 'Ann Lee', 'Sam', 'whatsapp'), k = { via: 'whatsapp' as const, contactId: 1, name: '', by: 'Sam' };
    const r = await keepChat({ ...k, said: said(a) }); expect(r.added).toBe(3); expect((await items())[0].answered).toBe(true);
    expect((await keepChat({ ...k, said: said(b) }))).toMatchObject({ id: r.id, added: 1 }); expect((await items())[0].answered).toBe(false);
    expect(await addChat(r.id, said(b))).toEqual({ added: 0, us: 0 }); expect(await db.enquiries.count()).toBe(1);
    expect(onlyNew([{ at: '2020-01-01T00:00:00Z', from: 'us', by: '', text: ' great ' }], said(a), true)).toHaveLength(2);
  });
  it('one we started isn’t waiting, and isn’t counted as a website enquiry', async () => {
    await keepChat({ via: 'whatsapp', contactId: 1, name: '', by: 'Sam', said: [{ at: new Date().toISOString(), from: 'us', by: 'Sam', to: 'WhatsApp', text: 'Your gate is ready' }] });
    const [i] = await items(); expect([i.answered, i.owner]).toEqual([true, 'Sam']);
    const w = await world(); expect(marketingFigures({ ...w, visits: [], forms: [], campaigns: [], quotes: [], invoices: [] } as any, null, '2026-12-28').enquiries).toBe(0);
  });
  it('adds somebody new only if asked, and keeps strangers apart', async () => {
    const k = { via: 'messenger' as const, by: 'Sam', said: [them('hi')] };
    await keepChat({ ...k, name: 'Bo' }); await keepChat({ ...k, name: 'Cy' }); expect(await db.contacts.count()).toBe(1); expect(await db.enquiries.count()).toBe(2);
    const r = await keepChat({ ...k, name: 'Di', phone: '07700 900555', addLead: true }); expect(await db.contacts.get(r.contactId!)).toMatchObject({ name: 'Di', phone: '+447700900555', stage: 'Lead', leadSource: 'Messenger' });
    await expect(keepChat({ ...k, name: '' })).rejects.toThrow(/who/); await expect(keepChat({ ...k, name: 'x', phone: '12' })).rejects.toThrow(/number/);
  });
  it('warns when a form’s number isn’t the one on the record', async () => {
    await db.enquiries.add({ id: 'e', formId: 'f', formName: 'Contact us', receivedAt: '2026-12-01T10:00:00Z', name: 'Ann', answers: [{ key: 'phone', label: 'Phone', value: '07700 900999' }], marketing: '', contactId: 1, added: false, status: 'new', updatedAt: '' });
    expect(await items()).toMatchObject([{ phone: '+447700900999', unsurePhone: true }]);
  });
});

it('only ever links to WhatsApp, with the words safely in it', () => {
  expect(whatsappLink('07700 900121', 'Hi & bye?#\n<b>')).toBe('https://wa.me/447700900121?text=Hi%20%26%20bye%3F%23%0A%3Cb%3E');
  expect(() => whatsappLink('evil.example', 'x')).toThrow(/number/); expect(() => whatsappLink('07700 900121', 'x'.repeat(LINK_MAX + 1))).toThrow(/Shorten/);
});
