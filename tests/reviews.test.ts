import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../packages/storage/src/db';
import { addReview, askForReview, needsReply, newPlace, placeProblems, placeResult, reviewLink, savePlace, saveReply, whoToAskForReview, wordingWarnings } from '../packages/storage/src/reviews';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';

const URL_ = 'https://g.page/r/abc/review';
const store = new Map<string, string>();
const place = async (o = {}) => { const p = { ...newPlace(), url: URL_, ...o }; await savePlace(p); return p; };
beforeEach(async () => {
  store.clear();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), length: 0, key: () => null });
  for (const t of db.tables) await t.clear();
  await db.contacts.bulkAdd([{ id: 5, name: '{link} Jones', company: 'Cafe', email: 'pat@example.com' }, { id: 6, name: 'Al', email: 'al@example.com', marketingConsent: 'opted_out' }, { id: 7, name: 'Bo $& Lee', email: 'bo@example.com' }, { id: 8, name: 'Gone', email: 'gone@example.com', isDeleted: true }] as any);
});
afterEach(() => vi.unstubAllGlobals());

describe('asking', () => {
  it('fills in the email, and a name can’t become a link', async () => {
    const p = await place();
    const bo = await askForReview(p.id, 7, 'JOB-1', 'Oak $& Ember', 'Jo');
    expect([bo.to, bo.text.startsWith('Hello Bo,'), bo.text.endsWith('Oak $& Ember'), bo.text.split(URL_).length]).toEqual(['bo@example.com', true, true, 2]);
    const pat = await askForReview(p.id, 5, undefined, 'Oak');
    expect([pat.text.startsWith('Hello {link},'), pat.text.split(URL_).length]).toEqual([true, 2]);
  });
  it('asks once however often it’s pressed, and again only if the email didn’t go', async () => {
    const p = await place(), got = await Promise.allSettled([askForReview(p.id, 7, 'JOB-1', 'Oak'), askForReview(p.id, 7, 'JOB-1', 'Oak')]);
    expect(got.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
    await (got.find((x) => x.status === 'fulfilled') as PromiseFulfilledResult<Awaited<ReturnType<typeof askForReview>>>).value.forget();
    expect(await db.reviewAsks.count()).toBe(0);
    await askForReview(p.id, 7, 'JOB-1', 'Oak');
    // Another review page is still the same person being asked.
    await expect(askForReview((await place({ name: 'Trustpilot' })).id, 7, 'JOB-2', 'Oak')).rejects.toThrow(/last 90 days/);
  });
  it('leaves out anyone who’d rather not, has gone, or can’t be told who’s asking', async () => {
    const p = await place();
    await db.marketingSuppressions.put({ id: 'bo@example.com', reason: 'manual', at: '2026-01-01' });
    await expect(askForReview(p.id, 6, undefined, 'Oak')).rejects.toThrow(/not to be emailed/);
    await expect(askForReview(p.id, 7, undefined, 'Oak')).rejects.toThrow(/not to be emailed/);
    await expect(askForReview(p.id, 8, undefined, 'Oak')).rejects.toThrow(/isn’t here/);
    await expect(askForReview(p.id, 5, undefined, ' ')).rejects.toThrow(/business name/);
    expect(await db.reviewAsks.count()).toBe(0);
  });
  it('won’t send a link that arrived bad from a colleague', async () => {
    const p = { ...newPlace(), url: 'javascript:alert(1)' };
    await db.reviewPlaces.put(p);
    await expect(askForReview(p.id, 7, undefined, 'Oak')).rejects.toThrow(/Finish setting up/);
  });
});

describe('who to ask', () => {
  const now = Date.parse('2026-12-30'), job = (p: object) => ({ id: 'j', number: 'JOB-1', title: 'Shelves', status: 'done', finishedOn: '2026-12-20', contactId: 7, ...p }) as any;
  it('goes by the work, with 90 days between', async () => {
    const d = { contacts: await db.contacts.toArray(), jobs: [job({})], orders: [], suppressions: [], asks: [] as any[] };
    const ask = (p: object) => whoToAskForReview({ ...d, ...p }, now).map((x) => x.about);
    expect(ask({})).toEqual(['JOB-1']);
    expect(ask({ asks: [{ contactId: 7, about: 'x', sentAt: '2026-11-01' }] })).toEqual([]);
    expect(ask({ asks: [{ contactId: 7, about: 'x', sentAt: '2026-09-01' }] })).toEqual(['JOB-1']);
    expect(ask({ jobs: [job({ finishedOn: '2026-11-01' })] })).toEqual([]);
  });
  it('asks somebody unhappy just the same as somebody happy', async () => {
    const p = await place(), base = { contacts: await db.contacts.toArray(), jobs: [job({}), job({ number: 'JOB-2', contactId: 5 })], orders: [], suppressions: [], asks: [] };
    const invites = [{ id: 'a', contactId: 7 }, { id: 'b', contactId: 5 }], responses = [{ id: 'a', score: 1 }, { id: 'b', score: 5 }];
    // Even handed the scores, it takes no notice of them.
    expect(whoToAskForReview({ ...base, invites, responses } as any, now).map((x) => x.about).sort()).toEqual(['JOB-1', 'JOB-2']);
    await db.surveyInvites.put({ id: 'a', surveyId: 's', contactId: 7, customerName: 'Bo', sentAt: new Date().toISOString() });
    await db.surveyResponses.put({ id: 'a', surveyId: 's', score: 1, answers: [], receivedAt: 'x', updatedAt: 'x' });
    expect((await askForReview(p.id, 7, 'JOB-1', 'Oak')).to).toBe('bo@example.com');
  });
});

describe('the review page', () => {
  it('needs a real https link and an email with it in', () => {
    for (const bad of ['', 'g.page/x', 'http://g.page/x', 'javascript:alert(1)', 'https://a:b@g.page/x', 'https://localhost']) expect(reviewLink(bad)).toBeNull();
    expect(placeProblems({ ...newPlace(), url: URL_ })).toEqual([]);
    expect(placeProblems({ ...newPlace(), name: '', subject: '', message: 'Hi' })).toHaveLength(4);
  });
  it('warns about paying for reviews and asking only for good ones, and not about the email it starts with', () => {
    const w = (message: string) => wordingWarnings({ subject: '', message }).length;
    expect(wordingWarnings(newPlace())).toEqual([]);
    for (const x of ['Get 10% off', 'a £5 voucher', 'entered in a prize draw', 'Leave a 5-star review', 'a five star rating', 'If you’re happy, review us', 'if you were pleased', 'a glowing review']) expect([x, w(x)]).toEqual([x, 1]);
    for (const x of ['Leave an honest review', 'Thanks for the great job you gave us', 'Feel free to reply']) expect([x, w(x)]).toEqual([x, 0]);
  });
});

describe('what’s been said', () => {
  it('is checked, counted, and off the list once answered', async () => {
    const p = await place(), add = (o: object) => addReview({ placeId: p.id, stars: 4, who: ' Bo ', text: ' Good ', on: '2026-12-29', ...o });
    for (const bad of [{ stars: 0 }, { stars: 6 }, { stars: 4.5 }, { on: '' }, { on: '2026-13-45' }]) await expect(add(bad)).rejects.toThrow();
    const a = await add({}); await add({ stars: 1, who: '' });
    expect(a).toMatchObject({ who: 'Bo', text: 'Good' });
    expect(placeResult(p.id, [], await db.publicReviews.toArray())).toEqual({ asked: 0, added: 2, average: 2.5, toReply: 2 });
    await saveReply(a.id, 'Thanks', false);
    expect(needsReply((await db.publicReviews.get(a.id))!)).toBe(true);
    await saveReply(a.id, 'Thanks', true);
    expect(needsReply((await db.publicReviews.get(a.id))!)).toBe(false);
  });
  it('is shared with the team', () => { for (const t of ['reviewPlaces', 'reviewAsks', 'publicReviews']) expect(SYNCED_TABLES.some((s) => s.table === t)).toBe(true); });
});
