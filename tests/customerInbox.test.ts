import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../packages/storage/src/db';
import { addTheirs, AnsweredAlready, giveItem, InboxItem, inboxItems, pastWith, recordSent, saidSoFar, sendReply } from '../packages/storage/src/customerInbox';
import { moveTicket, openTicket } from '../packages/storage/src/customerTickets';

const world = async () => ({ enquiries: await db.enquiries.toArray(), tickets: await db.customerTickets.toArray(), responses: await db.surveyResponses.toArray(), invites: await db.surveyInvites.toArray(), portal: await db.portalReplies.toArray(), contacts: await db.contacts.toArray(), calls: await db.callLogs.toArray() });
const all = async () => inboxItems(await world());
const one = async (key: string): Promise<InboxItem> => (await all()).find((i) => i.key === key)!;
const ann = { name: 'Ann Lee', company: 'Lee Ltd', email: 'ann@example.com', phone: '', stage: 'Lead', createdAt: '', updatedAt: '' };
const ask = (over: object = {}, email = 'ann@example.com') => db.enquiries.add({ id: 'e1', formId: 'f', formName: 'Contact us', receivedAt: '2026-12-01T10:00:00Z', name: 'Ann Lee', answers: [{ key: 'email', label: 'Email', value: email }, { key: 'message', label: 'Message', value: 'Do you do gates?' }], marketing: '', contactId: 1, added: false, status: 'new', updatedAt: '2026-12-01T10:00:00Z', ...over } as any);
const tick = () => new Promise((r) => setTimeout(r, 3));

beforeEach(async () => { await Promise.all(db.tables.map((t) => t.clear())); await db.contacts.add({ id: 1, ...ann } as any); });

describe('what’s in the inbox', () => {
  it('has every kind once, longest wait first, and nothing that’s finished', async () => {
    await ask(); await ask({ id: 'done', status: 'done' }); await ask({ id: 'spam', status: 'spam' });
    await ask({ id: 'chat', receivedAt: '2026-11-01T10:00:00Z', chat: [{ id: '0', from: 'them', name: 'Ann', text: 'hello', at: '' }] });
    await ask({ id: 'meet', receivedAt: '2026-11-02T10:00:00Z', booking: { start: '2026-12-09T10:00:00Z', end: '2026-12-09T10:30:00Z', where: '', link: '' } });
    const t = await openTicket({ contactId: 1, customerName: 'Ann', type: 'General', priority: 'Normal', description: 'Broken hinge' }, 'Sam');
    const u = await openTicket({ contactId: 1, customerName: 'Ann', type: 'General', priority: 'Normal', description: 'Old' }, 'Sam'); await moveTicket(u.id, 'Resolved', 'Sam', 'fixed');
    await db.surveyInvites.bulkAdd([{ id: 'low', surveyId: 's', contactId: 1, customerName: 'Lee Ltd', sentAt: '' }]);
    await db.surveyResponses.bulkAdd([{ id: 'low', surveyId: 's', score: 1, answers: [], receivedAt: '2026-10-01T10:00:00Z', updatedAt: '' }, { id: 'ok', surveyId: 's', score: 5, answers: [], receivedAt: '2026-10-01T10:00:00Z', updatedAt: '' }]);
    await db.portalReplies.bulkAdd([{ id: 'p', kind: 'yes', contactId: 1, at: '2026-10-05T10:00:00Z', quote: { ref: 'r', number: 'Q-1', version: 1, total: 5 }, state: 'new', updatedAt: '' }, { id: 'p2', kind: 'no', contactId: 1, at: '2026-10-05T10:00:00Z', state: 'done', updatedAt: '' }]);
    expect((await all()).map((i) => [i.key, i.kind, i.about])).toEqual([
      ['survey:low', 'survey', 'Scored you 1 out of 5'], ['portal:p', 'portal', 'Said yes to Q-1'], ['enquiry:chat', 'chat', 'Do you do gates?'], ['enquiry:meet', 'meeting', 'Do you do gates?'], ['enquiry:e1', 'enquiry', 'Do you do gates?'], [`ticket:${t.id}`, 'ticket', 'Broken hinge'],
    ]);
  });

  it('warns when the address typed isn’t the customer’s, and a ticket only ever uses the one on record', async () => {
    await ask({}, 'someone@else.example'); await openTicket({ contactId: 1, customerName: 'Ann', type: 'General', priority: 'Normal', description: 'x' }, 'S');
    const [e, t] = await all();
    expect([e.to, e.unsure, t.to, t.unsure]).toEqual(['someone@else.example', true, 'ann@example.com', undefined]);
    await db.enquiries.clear(); await ask({}, ' ANN@example.com'); expect((await one('enquiry:e1')).unsure).toBe(false);
    await db.enquiries.clear(); await ask({}, 'not an address'); expect((await one('enquiry:e1')).to).toBeUndefined();
    await db.contacts.update(1, { isDeleted: true }); expect((await all()).find((i) => i.kind === 'ticket')!.to).toBeUndefined();
  });

  it('copes with records that came through team sync in a mess', async () => {
    await ask({ answers: null, said: 'x', chat: {} }); await db.customerTickets.add({ id: 't', customerName: 'A', status: 'New', openedAt: '2026-12-01T10:00:00Z', description: 'd', history: null, waits: 'x' } as any);
    expect(await all()).toHaveLength(2); expect(pastWith(1, await world())).toHaveLength(1);
  });
});

describe('replying', () => {
  const m = { subject: 'Gates', text: 'Yes we do' };
  it('sends one email, keeps what was said, and moves it out of To answer until they write back', async () => {
    await ask(); const send = vi.fn(async (_: any) => ({ provider: 'google' as const }));
    await sendReply(await one('enquiry:e1'), m, 'Sam', 0, send as any);
    expect(send.mock.calls.map((c) => c[0])).toEqual([{ to: ['ann@example.com'], subject: 'Gates', text: 'Yes we do' }]);
    let i = await one('enquiry:e1'); expect([i.answered, i.owner]).toEqual([true, 'Sam']);
    expect((await db.enquiries.get('e1'))!.said).toMatchObject([{ from: 'us', by: 'Sam', to: 'ann@example.com', text: 'Yes we do' }]);
    await tick(); await addTheirs(i, 'How much?', 'Kim'); i = await one('enquiry:e1'); expect([i.answered, i.owner]).toEqual([false, 'Sam']);
    await tick(); await sendReply(i, m, 'Kim', 1, send as any); expect((await one('enquiry:e1')).answered).toBe(true);
  });

  it('works for a ticket, and starts its clock again when they write back', async () => {
    const t = await openTicket({ contactId: 1, customerName: 'Ann', type: 'General', priority: 'Normal', description: 'x' }, 'Sam'), key = `ticket:${t.id}`; await tick();
    await sendReply(await one(key), m, 'Sam', 0, (async () => ({})) as any);
    const saved = (await db.customerTickets.get(t.id))!; expect([saved.status, !!saved.repliedAt, saved.history.at(-1)!.text, (await one(key)).answered]).toEqual(['Ongoing', true, 'Replied to the customer: Yes we do', true]);
    await db.customerTickets.update(t.id, { waits: [{ from: new Date().toISOString() }] }); await tick();
    await addTheirs(await one(key), 'Still broken', 'Sam');
    expect((await db.customerTickets.get(t.id))!.waits![0].to).toBeTruthy(); expect((await one(key)).answered).toBe(false);
    await tick(); await recordSent(await one(key), 'Coming today', 'Sam'); expect((await one(key)).answered).toBe(true);
    await moveTicket(t.id, 'Resolved', 'Sam', 'ok'); await tick(); await moveTicket(t.id, 'Ongoing', 'Sam'); expect((await one(key)).answered).toBe(false);
  });

  it('stops you sending a second answer to someone a colleague has just answered', async () => {
    await ask(); const i = await one('enquiry:e1'), seen = await saidSoFar(i), send = vi.fn(async () => ({}));
    await recordSent(i, 'Kim got there first', 'Kim');
    await expect(sendReply(i, m, 'Sam', seen, send as any)).rejects.toThrow(AnsweredAlready); expect(send).not.toHaveBeenCalled();
    await sendReply(i, m, 'Sam', await saidSoFar(i), send as any); expect(send).toHaveBeenCalledTimes(1);
  });

  it('keeps nothing if it wasn’t sent, and says so plainly if it was but couldn’t be kept', async () => {
    await ask(); const i = await one('enquiry:e1');
    await expect(sendReply(i, m, 'Sam', 0, (async () => { throw new Error('Outlook would not send it'); }) as any)).rejects.toThrow(/would not send/);
    expect((await one('enquiry:e1')).answered).toBe(false);
    await expect(sendReply(i, m, 'Sam', 0, (async () => { await db.enquiries.clear(); return {}; }) as any)).rejects.toThrow(/Don’t send it again/);
    await expect(sendReply({ ...i, to: undefined }, m, 'Sam', 0)).rejects.toThrow(/no email address/);
    await expect(sendReply({ ...i, kind: 'survey' }, m, 'Sam', 0)).rejects.toThrow(/no email address/);
  });

  it('a chat we had the last word in is answered, until they write back', async () => {
    const line = (from: string) => ({ id: from, from, name: '', text: 'x', at: '' });
    await ask({ chat: [line('us'), line('them')] }); expect((await one('enquiry:e1')).answered).toBe(false);
    await db.enquiries.update('e1', { chat: [line('them'), line('us')] as any }); expect((await one('enquiry:e1')).answered).toBe(true);
    await addTheirs(await one('enquiry:e1'), 'One more thing', 'Sam'); expect((await one('enquiry:e1')).answered).toBe(false);
  });

  it('a meeting they cancel after you’ve answered comes back', async () => {
    const booking = { start: '2027-01-09T10:00:00Z', end: '2027-01-09T10:30:00Z', where: '', link: '' }; await ask({ booking });
    await recordSent(await one('enquiry:e1'), 'See you then', 'Sam'); await tick();
    await db.enquiries.update('e1', { booking: { ...booking, cancelledAt: new Date().toISOString() } });
    const i = await one('enquiry:e1'); expect([i.answered, i.about]).toEqual([false, 'Cancelled their meeting']);
  });
});

it('gives anything to someone, and takes it back', async () => {
  await ask(); await db.surveyResponses.add({ id: 'r', surveyId: 's', score: 1, answers: [], receivedAt: '2026-10-01T10:00:00Z', updatedAt: '' }); await db.portalReplies.add({ id: 'p', kind: 'ask', email: 'a@b.co', at: '2026-10-05T10:00:00Z', state: 'new', updatedAt: '' });
  const t = await openTicket({ customerName: 'Ann', type: 'General', priority: 'Normal', description: 'x' }, 'Sam');
  for (const i of await all()) await giveItem(i, 'Kim', 'Sam');
  expect((await all()).map((i) => i.owner)).toEqual(['Kim', 'Kim', 'Kim', 'Kim']);
  await giveItem(await one('enquiry:e1'), '', 'Sam'); expect((await one('enquiry:e1')).owner).toBeUndefined();
  expect((await db.customerTickets.get(t.id))!.history.at(-1)!.text).toBe('Given to Kim');
});

it('shows what’s happened with one customer, and nobody else’s', async () => {
  await ask({ said: [{ at: '2026-12-02T10:00:00Z', from: 'us', by: 'Sam', text: 'Yes' }] }); await ask({ id: 'other', contactId: 2 }); await ask({ id: 'junk', status: 'spam' });
  await db.callLogs.bulkAdd([{ contactId: 1, contactName: '', phoneNumber: '', callerName: 'Kim', direction: 'Outbound', durationSeconds: 5, outcome: 'Spoke with DM', notes: 'Wants two', timestamp: '2026-12-03T10:00:00Z' }, { contactId: 2, contactName: '', phoneNumber: '', callerName: 'Kim', direction: 'Outbound', durationSeconds: 5, outcome: 'Spoke with DM', notes: '', timestamp: '2026-12-03T10:00:00Z' }]);
  await db.surveyInvites.add({ id: 'r', surveyId: 's', contactId: 1, customerName: '', sentAt: '' }); await db.surveyResponses.add({ id: 'r', surveyId: 's', score: 4, answers: [{ key: 'a', label: '', value: 'Tidy' }], receivedAt: '2026-12-04T10:00:00Z', updatedAt: '' });
  expect(pastWith(1, await world()).map((x) => `${x.what}: ${x.text}`)).toEqual(['Survey, 4 out of 5: Tidy', 'Kim rang, spoke: Wants two', 'Sam replied: Yes', 'Enquiry: Do you do gates?']);
  expect(pastWith(1, await world(), 'enquiry:e1')).toHaveLength(2);
});
