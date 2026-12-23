import { describe, it, expect } from 'vitest';
import {
  Campaign, buildRecipients, campaignCode, campaignResult, fillMerge, marketingBlock, newCampaign, renderCampaignEmail, segmentContacts,
  unknownMergeFields, unsubscribeTag, unsubscribeUrl, verifyUnsubscribe,
} from '../packages/storage/src/marketing';
import { handleRelayRequest, newStorageKey, openEvent, RelayKV } from '../packages/storage/src/edgeWorkerRelay';
import { issue, newDraft, recordPayment } from '../packages/storage/src/invoicing';
import { dailyLimit } from '../packages/storage/src/campaignSender';

const people = [
  { id: 1, name: 'Ann Opt', email: 'ann@gmail.com', stage: 'Lead', marketingConsent: 'opted_in' as const },
  { id: 2, name: 'Bob Personal', email: 'bob@hotmail.co.uk', stage: 'Lead' },
  { id: 3, name: 'Cat Business', email: 'cat@acme.co.uk', stage: 'Lead' },
  { id: 4, name: 'Dan Out', email: 'dan@acme.co.uk', stage: 'Lead', marketingConsent: 'opted_out' as const },
  { id: 5, name: 'Eve Suppressed', email: 'EVE@acme.co.uk', stage: 'Sales', marketingConsent: 'opted_in' as const },
  { id: 6, name: 'Ann Again', email: 'Ann@Gmail.com ', stage: 'Lead', marketingConsent: 'opted_in' as const },
  { id: 7, name: 'Fay Customer', email: 'fay@shop.com', stage: 'Sales', marketingConsent: 'soft_opt_in' as const },
];
const sup = [{ id: 'eve@acme.co.uk', reason: 'unsubscribed' as const, at: '2026-01-01' }];

describe('consent rules', () => {
  it('personal addresses need consent; business ones only with the B2B option', () => {
    const s = new Set<string>();
    expect(marketingBlock(people[1], s, true)).toBe('Personal address without consent');
    expect(marketingBlock(people[2], s, false)).toBe('No consent recorded');
    expect(marketingBlock(people[2], s, true)).toBeNull();
    expect(marketingBlock(people[3], s, true)).toBe('Unsubscribed');
    expect(marketingBlock(people[6], s, false)).toBeNull();
  });
  it('segments, honours the unsubscribe list and drops duplicate addresses', () => {
    const r = segmentContacts(people, { stages: [], leadSources: [], includeBusinessUnknown: true }, sup);
    expect(r.included.map(p => p.id)).toEqual([1, 3, 7]);
    const why = Object.fromEntries(r.excluded.map(e => [e.contact.id, e.reason]));
    expect(why).toMatchObject({ 2: 'Personal address without consent', 4: 'Unsubscribed', 5: 'Unsubscribed', 6: 'Duplicate address' });
    expect(segmentContacts(people, { stages: ['Sales'], leadSources: [], includeBusinessUnknown: false }, sup).included.map(p => p.id)).toEqual([7]);
  });
});

describe('merge and render', () => {
  it('fills fields with fallbacks and flags unknown ones', () => {
    expect(fillMerge('Hi {{firstName|there}}, {{ company }}', { firstName: '', company: 'Acme' })).toBe('Hi there, Acme');
    expect(unknownMergeFields('{{firstName}} {{favouriteColour}} {{company|x}}')).toEqual(['favouriteColour']);
  });
  it('adds the legal footer and escapes HTML', () => {
    const e = renderCampaignEmail({ subject: 'Hello {{firstName}}\nX', body: 'Hi <b>{{firstName}}</b>\n\nSee https://example.com.' }, { name: 'Ann Opt', email: 'a@b.co' }, { senderName: 'Terry', businessName: 'Biscuit Ltd', businessAddress: 'Warrington', unsubscribeUrl: 'https://relay.example/u?c=1' });
    expect(e.subject).toBe('Hello Ann X');
    expect(e.text).toContain('Biscuit Ltd, Warrington');
    expect(e.text).toContain('unsubscribe here: https://relay.example/u?c=1');
    expect(e.html).toContain('&lt;b&gt;Ann&lt;/b&gt;');
    expect(e.html).toContain('<a href="https://example.com">');
    const noRelay = renderCampaignEmail({ subject: 's', body: 'b' }, { name: 'A', email: 'a@b.co' }, { senderName: 'T', businessName: 'B', unsubscribeMailto: 'mailto:me@biz.co.uk?subject=Unsubscribe' });
    expect(noRelay.text).toContain('reply with "unsubscribe"');
    expect(noRelay.text).toContain('me@biz.co.uk');
  });
  it('makes codes', () => {
    expect(campaignCode('Spring sale 2026!')).toBe('SPRINGSALE');
  });
});

describe('unsubscribe links', () => {
  const c = newCampaign();
  it('signs and verifies, and rejects tampering', async () => {
    const url = await unsubscribeUrl('https://relay.example/', c, 'Ann@Gmail.com');
    const q = new URL(url).searchParams;
    expect(q.get('e')).toBe('ann@gmail.com');
    expect(await verifyUnsubscribe(q.toString(), [c])).toEqual({ email: 'ann@gmail.com', campaignId: c.id });
    q.set('e', 'someone@else.com');
    expect(await verifyUnsubscribe(q.toString(), [c])).toBeNull();
    expect(await verifyUnsubscribe('c=nope&e=a@b.co&t=00', [c])).toBeNull();
  });
  it('relay shows a confirm page on GET and records on POST, once', async () => {
    const store = new Map<string, string>();
    const kv: RelayKV = { async get(k) { return store.get(k) ?? null; }, async put(k, v) { store.set(k, v); }, async delete(k) { store.delete(k); }, async list({ prefix }) { return { keys: [...store.keys()].filter(k => k.startsWith(prefix)).sort().map(name => ({ name })), list_complete: true }; } };
    const env = { RELAY_KV: kv, SIGNING_SECRET: 's', PULL_TOKEN: 'p', STORAGE_KEY: newStorageKey() };
    const url = await unsubscribeUrl('https://relay.example', c, 'ann@gmail.com');
    const get = await handleRelayRequest(new Request(url), env);
    expect(get.status).toBe(200);
    expect(await get.text()).toContain('<form method="post">');
    expect([...store.keys()].filter(k => k.startsWith('ev:'))).toHaveLength(0);
    await handleRelayRequest(new Request(url, { method: 'POST', body: 'List-Unsubscribe=One-Click' }), env);
    await handleRelayRequest(new Request(url, { method: 'POST' }), env);
    const evs = [...store.entries()].filter(([k]) => k.startsWith('ev:'));
    expect(evs).toHaveLength(1);
    const ev = await openEvent(env.STORAGE_KEY, JSON.parse(evs[0][1]));
    expect(ev.source).toBe('unsubscribe');
    expect(await verifyUnsubscribe(ev.body, [c])).toEqual({ email: 'ann@gmail.com', campaignId: c.id });
    const bad = await handleRelayRequest(new Request('https://relay.example/u?c=x&e=<script>&t=1'), env);
    expect(bad.status).toBe(400);
    expect(await bad.text()).not.toContain('<script>');
  });
  it('tags are deterministic per campaign and address', async () => {
    expect(await unsubscribeTag(c, 'A@B.CO')).toBe(await unsubscribeTag(c, 'a@b.co'));
    expect(await unsubscribeTag(newCampaign(), 'a@b.co')).not.toBe(await unsubscribeTag(c, 'a@b.co'));
  });
});

describe('results', () => {
  it('traces campaign → lead → paid invoice', () => {
    const c: Campaign = { ...newCampaign(), code: 'SPRING', cost: 100, recipients: [{ email: 'a@b.co', name: 'A', status: 'sent' }, { email: 'c@d.co', name: 'C', status: 'failed' }] };
    const contacts = [
      { id: 1, syncId: 's1', name: 'Lead One', email: 'one@x.co', leadSource: 'SPRING', leadCampaignId: c.id },
      { id: 2, name: 'Lead Two', email: 'two@x.co', leadSource: 'SPRING' },
      { id: 3, name: 'Other', email: 'three@x.co', leadSource: 'Website' },
    ];
    const inv1 = recordPayment(issue({ ...newDraft({ customerName: 'L1', customerEmail: 'one@x.co', contactId: 99, contactSyncId: 's1', lines: [{ description: 'x', quantity: 1, unitPrice: 1000, vatCode: 'standard' }] }) }, [], '2026-12-01'), { date: '2026-12-02', amount: 600, amountGBP: 600, method: 'x' });
    const inv2 = issue({ ...newDraft({ customerName: 'O', customerEmail: 'three@x.co', contactId: 3, lines: [{ description: 'x', quantity: 1, unitPrice: 50, vatCode: 'standard' }] }) }, [inv1], '2026-12-01');
    const r = campaignResult(c, contacts, [inv1, inv2]);
    expect(r).toMatchObject({ sent: 1, failed: 1, leads: 2, customers: 1, invoicedGBP: 1200, paidGBP: 600, cost: 100, returnPerPound: 6 });
  });
  it('rebuilding recipients never resends to people already sent to', () => {
    const c: Campaign = { ...newCampaign(), recipients: [{ email: 'a@b.co', name: 'A', status: 'sent' }] };
    const list = buildRecipients(c, [{ id: 1, name: 'A', email: 'A@b.co' }, { id: 2, name: 'B', email: 'b@b.co' }]);
    expect(list.map(r => `${r.email}:${r.status}`)).toEqual(['a@b.co:sent', 'b@b.co:queued']);
  });
  it('daily limits stay under the providers', () => {
    expect(dailyLimit('google', 'me@gmail.com')).toBe(400);
    expect(dailyLimit('google', 'me@biz.co.uk')).toBe(1500);
    expect(dailyLimit(null)).toBe(0);
  });
});
