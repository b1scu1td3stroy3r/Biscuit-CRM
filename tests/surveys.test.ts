import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../packages/storage/src/db';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { newStorageKey } from '../packages/storage/src/edgeWorkerRelay';
import { FormEnv, handleFormRequest } from '../packages/storage/src/formRelay';
import { handleSurveyRequest, MAX_SURVEYS } from '../packages/storage/src/surveyRelay';
import { cleanSurvey, inviteRef, LINK_DAYS, openRef, renderSurvey } from '../packages/storage/src/surveys';
import { inviteCustomer, needsCall, newSurvey, publishSurvey, receiveSurvey, surveyResult, takeDownSurvey, whoToAsk } from '../packages/storage/src/surveyStore';
import { collectEnquiries } from '../packages/storage/src/webFormStore';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';

const KEY = newStorageKey(), DAY = 86_400_000;
function relay() {
  const m = new Map<string, string>();
  const env: FormEnv = { SIGNING_SECRET: 's', PULL_TOKEN: 'pull', STORAGE_KEY: KEY, RELAY_KV: {
    get: async (k) => m.get(k) ?? null, delete: async (k) => void m.delete(k), put: async (k, v) => void m.set(k, v),
    bump: async (k) => { const n = Number(m.get(k) || 0) + 1; m.set(k, String(n)); return n; },
    list: async ({ prefix, limit = 1000 }) => { const all = [...m.keys()].filter((k) => k.startsWith(prefix)); return { keys: all.slice(0, limit).map((name) => ({ name })), list_complete: all.length <= limit }; },
  } };
  const call = async (path: string, init: RequestInit = {}, now = Date.now()) => { const r = new Request(`https://relay.test${path}`, init); return (await handleFormRequest(r, env)) || (await handleSurveyRequest(r, env, now)) || new Response('{}', { status: 404 }); };
  const answer = (path: string, body: Record<string, string>, now?: number) => call(path, { method: 'POST', body: new URLSearchParams(body) }, now);
  return { m, call, answer, waiting: () => [...m.keys()].filter((k) => k.startsWith('fm:')).length };
}
let r: ReturnType<typeof relay>;
const via = ((u: string, i: any) => r.call(new URL(u).pathname, i)) as unknown as typeof fetch;
const store = new Map<string, string>();
const live = () => publishSurvey(newSurvey('Oak & Ember'), via);
const pathIn = (text: string) => new URL(text.match(/https:\/\/\S+/)![0]).pathname;

beforeEach(async () => {
  store.clear();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), length: 0, key: () => null });
  store.set('biscuit_relay_settings', JSON.stringify({ url: 'https://relay.test', pullToken: 'pull', storageKey: KEY }));
  for (const t of db.tables) await t.clear();
  await db.contacts.bulkAdd([{ id: 5, name: 'Pat $& Jones', company: 'Cafe', email: 'pat@example.com' }, { id: 6, name: 'Al', email: 'al@example.com', marketingConsent: 'opted_out' }, { id: 7, name: 'No email', email: '' }] as any);
  r = relay();
});
afterEach(() => vi.unstubAllGlobals());

describe('a survey, start to finish', () => {
  it('asks, takes the first answers once, and puts them with the customer', async () => {
    const s = await live();
    const mail = await inviteCustomer(s.id, 5, 'JOB-1', 'Jo');
    expect([mail.to, mail.text.startsWith('Hello Pat,'), mail.text.includes('{'), mail.text.endsWith('Oak & Ember')]).toEqual(['pat@example.com', true, false, true]);
    const path = pathIn(mail.text);
    expect(path).not.toMatch(/pat|jones|job|@/i);
    // A scanner opening the link isn't an answer.
    for (let i = 0; i < 3; i++) expect((await r.call(path)).status).toBe(200);
    expect(r.waiting()).toBe(0);
    const bad = await r.answer(path, { score: '9', q_better: 'Kept <b>this</b>' });
    expect([bad.status, (await bad.text()).includes('Kept &lt;b&gt;this')]).toEqual([400, true]);
    expect((await r.answer(path, { score: '2', q_better: 'Late', q_extra: 'x' })).status).toBe(200);
    expect((await r.answer(path, { score: '5' })).status).toBe(200);
    expect([r.waiting(), await (await r.call(path)).text()]).toEqual([1, expect.stringContaining('already filled this in')]);
    expect([...r.m.entries()].filter(([k]) => k.startsWith('fm:')).join()).not.toContain('Late'); // encrypted
    await collectEnquiries(via);
    const [got] = await db.surveyResponses.toArray();
    const [invite] = await db.surveyInvites.toArray();
    expect(got).toMatchObject({ id: invite.id, score: 2, answers: [{ key: 'better', label: 'What could we have done better?', value: 'Late' }] });
    expect([needsCall(got), r.waiting(), await db.enquiries.count(), await db.contacts.count()]).toEqual([true, 0, 0, 3]);
    expect(surveyResult(s.id, [invite], [got])).toEqual({ asked: 1, replied: 1, average: 2 });
  });
  it('stops when it’s taken down', async () => {
    const s = await live(), path = pathIn((await inviteCustomer(s.id, 5, undefined)).text);
    await takeDownSurvey(s.id, via);
    expect(await (await r.answer(path, { score: '4' })).text()).toContain('finished');
    expect(r.waiting()).toBe(0);
    await db.contacts.add({ id: 8, name: 'Bo', email: 'bo@example.com' } as any);
    await expect(inviteCustomer(s.id, 8, undefined)).rejects.toThrow(/live first/);
  });
});

describe('links', () => {
  it('only work if Biscuit made them, for that survey, and in time', async () => {
    const s = await live(), other = await live(), id = newRecordId(), ref = await inviteRef(KEY, s.id, id);
    expect(await openRef(KEY, s.id, ref, Date.now())).toBe(id);
    for (const [survey, x, now] of [[other.id, ref, Date.now()], [s.id, `${newRecordId()}.${ref.split('.')[1]}`, Date.now()], [s.id, id, Date.now()], [s.id, '', Date.now()], [s.id, ref, Date.now() + (LINK_DAYS + 1) * DAY]] as const) {
      expect(await openRef(KEY, survey, x, now)).toBeNull();
      expect((await r.answer(`/s/${survey}/${x}`, { score: '5' }, now)).status).toBe(404);
    }
    expect(r.waiting()).toBe(0);
  });
});

describe('publishing', () => {
  it('needs the pull token, a real survey and room', async () => {
    const id = newRecordId(), put = (x: string, body: unknown, token = 'pull') => r.call(`/surveys/${x}`, { method: 'PUT', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
    const good = newSurvey('Oak');
    expect([(await put(id, good, 'no')).status, (await put('x', good)).status, (await put(id, {})).status]).toEqual([401, 404, 400]);
    for (let i = 0; i < MAX_SURVEYS; i++) expect((await put(newRecordId(), good)).status).toBe(200);
    expect((await put(id, good)).status).toBe(409);
  });
  it('says what’s wrong, including an older relay and an email with no link', async () => {
    await expect(publishSurvey({ ...newSurvey('Oak'), message: 'Hi' }, via)).rejects.toThrow(/\{link\}/);
    await expect(publishSurvey(newSurvey(''), via)).rejects.toThrow(/business name/);
    await expect(publishSurvey(newSurvey('Oak'), (async () => new Response('{"error":"Not found."}', { status: 404 })) as any)).rejects.toThrow(/without surveys/);
    expect(await db.surveys.count()).toBe(0);
  });
  it('can’t be made to run anything', () => {
    const x = '"><script>alert(1)</script>';
    const { survey } = cleanSurvey({ ...newSurvey(x), title: x, intro: x, question: x, low: x, high: x, thanks: x, privacyUrl: `https://x/${x}`, colour: 'red;}</style>', questions: [{ key: 'a', label: x, type: 'choice', options: [x, 'b'] }, { key: 'b', label: x, type: 'long' }] });
    expect(renderSurvey(survey, { values: { q_b: x } })).not.toContain('<script');
    expect(survey.colour).toBe('#1f2937');
  });
});

describe('who to ask', () => {
  const now = Date.parse('2026-12-27'), job = (p: object) => ({ id: 'j', number: 'JOB-1', title: 'Shelves', status: 'done', finishedOn: '2026-12-20', contactId: 5, ...p }) as any;
  const base = async () => ({ contacts: await db.contacts.toArray(), jobs: [job({})], orders: [] as any[], invites: [] as any[], suppressions: [] as any[] });
  it('is anyone with recent work, once, unless they’d rather not', async () => {
    const d = await base(), ask = (p: object) => whoToAsk({ ...d, ...p }, now).map((x) => x.about);
    expect(ask({})).toEqual(['JOB-1']);
    expect(ask({ orders: [{ orderNumber: 'ORD-1', contactId: 5, status: 'Dispatched', dispatchedAt: '2026-12-22T09:00:00Z' }] })).toEqual(['ORD-1']); // one email, about the latest
    for (const jobs of [[job({ status: 'started' })], [job({ finishedOn: '2026-11-01' })], [job({ contactId: 6 })], [job({ contactId: 7 })]]) expect(ask({ jobs })).toEqual([]);
    expect(ask({ suppressions: [{ id: 'pat@example.com' }] })).toEqual([]);
    expect(ask({ invites: [{ contactId: 5, about: 'x', sentAt: '2026-12-10' }] })).toEqual([]);
    expect(ask({ invites: [{ contactId: 5, about: 'JOB-1', sentAt: '2026-01-01' }] })).toEqual([]);
    expect(ask({ invites: [{ contactId: 5, about: 'x', sentAt: '2026-11-01' }] })).toEqual(['JOB-1']);
  });
  it('can’t be asked twice by pressing twice, and can again if the email didn’t go', async () => {
    const s = await live(), [a, b] = await Promise.allSettled([inviteCustomer(s.id, 5, 'JOB-1'), inviteCustomer(s.id, 5, 'JOB-1')]);
    expect([a.status, b.status].sort()).toEqual(['fulfilled', 'rejected']);
    await expect(inviteCustomer(s.id, 6, undefined)).rejects.toThrow(/not to be emailed/);
    // Either press can win: what matters is that only one does.
    await ((a.status === 'fulfilled' ? a : b) as PromiseFulfilledResult<Awaited<ReturnType<typeof inviteCustomer>>>).value.forget();
    await inviteCustomer(s.id, 5, 'JOB-1');
  });
});

describe('what comes back', () => {
  it('is checked again, and the first reply stands', async () => {
    const survey = newRecordId(), invite = newRecordId(), get = (o: object) => receiveSurvey({ receivedAt: 'x', body: JSON.stringify({ survey, invite, score: 4, answers: [], ...o }) });
    for (const bad of [{ score: 6 }, { score: '4; drop' }, { invite: '__proto__' }, { survey: null }]) expect(await get(bad)).toBeNull();
    expect(await receiveSurvey({ receivedAt: '', body: 'no' })).toBeNull();
    const r1 = await get({ answers: [null, { key: '__proto__', label: 'x', value: 'y' }, { key: 'a', label: 'Why?', value: `Fine${String.fromCharCode(0x202e)}` }] });
    expect(r1!.answers).toEqual([{ key: 'a', label: 'Why?', value: 'Fine' }]);
    expect((await get({ score: 1 }))!.score).toBe(4);
  });
  it('is shared with the team', () => { for (const t of ['surveys', 'surveyInvites', 'surveyResponses']) expect(SYNCED_TABLES.some((s) => s.table === t)).toBe(true); });
});
