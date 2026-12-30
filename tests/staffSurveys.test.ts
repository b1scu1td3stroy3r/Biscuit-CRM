import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../packages/storage/src/db';
import { EXCLUDED_TABLES } from '../packages/storage/src/driveBackup';
import { newStorageKey } from '../packages/storage/src/edgeWorkerRelay';
import { FormEnv, handleFormRequest } from '../packages/storage/src/formRelay';
import { closeStaffSurvey, deleteStaffSurvey, FEWEST, newStaffSurvey, openResults, publishStaffSurvey, receiveStaff, resultsOf, saveStaffSurvey } from '../packages/storage/src/staffSurveys';
import { handleSurveyRequest, MAX_STAFF } from '../packages/storage/src/surveyRelay';
import { renderSurvey } from '../packages/storage/src/surveys';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';
import { collectEnquiries } from '../packages/storage/src/webFormStore';

const KEY = newStorageKey();
function relay(old = false) {
  const m = new Map<string, string>();
  const env: FormEnv = { SIGNING_SECRET: 's', PULL_TOKEN: 'pull', STORAGE_KEY: KEY, RELAY_KV: {
    get: async (k) => m.get(k) ?? null, delete: async (k) => void m.delete(k), put: async (k, v) => void m.set(k, v),
    bump: async (k) => { const n = Number(m.get(k) || 0) + 1; m.set(k, String(n)); return n; },
    list: async ({ prefix, limit = 1000 }) => { const all = [...m.keys()].filter((k) => k.startsWith(prefix)); return { keys: all.slice(0, limit).map((name) => ({ name })), list_complete: all.length <= limit }; },
  } };
  const call = async (path: string, init: RequestInit = {}) => {
    const r = new Request(`https://relay.test${path}`, init);
    // One from before this doesn't know what `staff` is.
    if (old && init.method === 'PUT') { const { staff: _s, ...rest } = JSON.parse(String(init.body)); return (await handleSurveyRequest(new Request(r.url, { ...init, body: JSON.stringify(rest) }), env))!; }
    return (await handleFormRequest(r, env)) || (await handleSurveyRequest(r, env)) || new Response('Not found', { status: 404 });
  };
  return { m, call, answer: (path: string, body: Record<string, string>) => call(path, { method: 'POST', body: new URLSearchParams(body) }) };
}
let r: ReturnType<typeof relay>;
const via = ((u: string, i: any) => r.call(new URL(u).pathname + new URL(u).search, i)) as unknown as typeof fetch;
const store = new Map<string, string>();
const path = async (id: string) => new URL((await db.staffSurveys.get(id))!.link!).pathname;
const open = async (asked = 8) => { const s = newStaffSurvey('Oak Ltd', asked); await saveStaffSurvey(s); await publishStaffSurvey(s.id, via); return s.id; };
const all = () => db.staffAnswers.toArray(), get = async (id: string) => (await db.staffSurveys.get(id))!;

beforeEach(async () => {
  store.clear();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), length: 0, key: () => null });
  store.set('biscuit_relay_settings', JSON.stringify({ url: 'https://relay.test', pullToken: 'pull', storageKey: KEY }));
  for (const t of db.tables) await t.clear();
  r = relay();
});
afterEach(() => vi.unstubAllGlobals());

describe('asking', () => {
  it('lets everybody answer on one link, and keeps nothing about who or when', async () => {
    const id = await open(), p = await path(id);
    for (let i = 1; i <= 5; i++) expect(await (await r.answer(p, { score: String(i), q_load: 'Too much', q_better: `Say ${i}` })).text()).toContain('Thank you');
    expect(await (await r.call(p)).text()).toContain('How’s work?'); // still open to the next person
    await collectEnquiries(via);
    const got = await all();
    expect(got).toHaveLength(5);
    for (const a of got) expect(Object.keys(a).sort()).toEqual(['answers', 'id', 'score', 'surveyId']);
    expect([await db.surveyResponses.count(), await db.enquiries.count(), await db.contacts.count()]).toEqual([0, 0, 0]);
    // The ID isn't one of Biscuit's own, which start with the time.
    expect(got.every((a) => a.id[14] === '4')).toBe(true);
  });
  it('says so on the page, and never that the answers are theirs', async () => {
    const page = renderSurvey(newStaffSurvey('Oak Ltd', 8));
    expect(page).toContain('doesn’t ask who you are'); expect(page).toContain('won’t be told who sent this'); expect(page).not.toContain('these answers are yours');
    expect(renderSurvey({ ...newStaffSurvey('Oak Ltd', 8), staff: undefined })).toContain('these answers are yours');
  });
  it('won’t start with too few people, twice, or through a relay that’d turn the second person away', async () => {
    const s = newStaffSurvey('Oak Ltd', FEWEST - 1); await saveStaffSurvey(s);
    await expect(publishStaffSurvey(s.id, via)).rejects.toThrow(/at least 5/);
    await saveStaffSurvey({ ...s, asked: 5 });
    r = relay(true);
    await expect(publishStaffSurvey(s.id, via)).rejects.toThrow(/older version/);
    expect([(await get(s.id)).publishedAt, [...r.m.keys()]]).toEqual([undefined, []]);
    r = relay(); await publishStaffSurvey(s.id, via);
    await expect(publishStaffSurvey(s.id, via)).rejects.toThrow(/already/);
    await expect(saveStaffSurvey({ ...s, title: 'Changed' })).rejects.toThrow(/can’t be changed/);
  });
  it('stops at a limit, and with a wrong link', async () => {
    const id = await open(), p = await path(id);
    r.m.set(`sstaff:${id}`, String(MAX_STAFF));
    expect((await r.answer(p, { score: '3' })).status).toBe(409);
    expect((await r.answer(p.slice(0, -1) + (p.endsWith('0') ? '1' : '0'), { score: '3' })).status).toBe(404);
    expect((await r.answer(p, { score: '9' })).status).toBe(400);
  });
});

describe('the results', () => {
  const fill = async (n: number, id: string) => { const p = await path(id); for (let i = 0; i < n; i++) await r.answer(p, { score: String((i % 5) + 1), q_load: i % 2 ? 'Too much' : 'About right', q_better: ['Zebra', 'apples', 'Mugs'][i % 3] }); await collectEnquiries(via); };
  it('stay hidden while it’s open, however many have answered', async () => {
    const id = await open(); await fill(6, id);
    expect(resultsOf(await get(id), await all())).toBe('open');
    await expect(openResults(id)).rejects.toThrow(/aren’t ready/);
  });
  it('stay hidden for good with fewer than five', async () => {
    const id = await open(); await fill(4, id); await closeStaffSurvey(id, via);
    expect(resultsOf(await get(id), await all())).toBe('few');
    await expect(openResults(id)).rejects.toThrow(/aren’t ready/);
  });
  it('add up each question on its own, in an order that says nothing', async () => {
    const id = await open(), p = await path(id); await fill(4, id);
    await r.answer(p, { score: '5', q_load: 'Made up', q_better: '<b>Pay</b>' });
    await closeStaffSurvey(id, via); // collects the last one too
    expect(resultsOf(await get(id), await all())).toEqual({ count: 5, average: 3, spread: [1, 1, 1, 1, 1], questions: [{ label: 'How’s your workload?', choices: [{ label: 'Too much', count: 2 }, { label: 'About right', count: 2 }, { label: 'Too little', count: 0 }] }, { label: 'What one thing would make work better?', said: ['<b>Pay</b>', 'apples', 'Mugs', 'Zebra', 'Zebra'] }] });
    expect(await (await r.call(p)).text()).toContain('finished');
  });
  it('don’t change once they’ve been seen, or a late one would show whose it was', async () => {
    const id = await open(); await fill(5, id); await closeStaffSurvey(id, via); await openResults(id);
    expect(await receiveStaff({ body: JSON.stringify({ staff: id, id: crypto.randomUUID(), score: 1, answers: [] }) })).toBe(true);
    expect(await all()).toHaveLength(5);
  });
  it('go with the survey', async () => {
    const id = await open(); await fill(5, id);
    await expect(deleteStaffSurvey(id)).rejects.toThrow(/Close it first/);
    await closeStaffSurvey(id, via); await deleteStaffSurvey(id);
    expect([await db.staffSurveys.count(), (await all()).length]).toEqual([0, 0]);
  });
});

describe('where answers go', () => {
  it('leaves them for the computer that asked', async () => {
    const id = await open(), p = await path(id); await r.answer(p, { score: '4' });
    const s = await get(id); await db.staffSurveys.clear();
    await collectEnquiries(via); expect((await all()).length).toBe(0);
    await db.staffSurveys.put(s);
    for (const k of [...r.m.keys()]) if (k.startsWith('lease:')) r.m.delete(k); // two minutes later
    await collectEnquiries(via); expect((await all()).length).toBe(1);
  });
  it('are never shared by team sync, and are backed up', () => {
    for (const t of ['staffSurveys', 'staffAnswers']) { expect(SYNCED_TABLES.some((s) => s.table === t)).toBe(false); expect(EXCLUDED_TABLES.has(t)).toBe(false); expect(db.tables.some((x) => x.name === t)).toBe(true); }
  });
  it('takes no notice of anything that isn’t one', async () => {
    const id = await open();
    for (const body of ['nope', '{}', '{"survey":"x"}']) expect(await receiveStaff({ body })).toBeNull();
    for (const o of [{ id: 'x' }, { score: 9 }]) expect(await receiveStaff({ body: JSON.stringify({ staff: id, id: crypto.randomUUID(), score: 3, answers: null, ...o }) })).toBe(true);
    expect(await all()).toHaveLength(0);
  });
});
