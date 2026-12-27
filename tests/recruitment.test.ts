import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../packages/storage/src/db';
import { handleRelayRequest, newStorageKey } from '../packages/storage/src/edgeWorkerRelay';
import { FormEnv, handleFormRequest } from '../packages/storage/src/formRelay';
import { advert, advertProblem, Applicant, deleteOn, everythingAbout, inOrder, letter, LETTERS, Letter, newVacancy, riskyWords, score, Vacancy } from '../packages/storage/src/recruitment';
import { addApplicant, addInterview, addNote, closeVacancy, deleteApplicant, deleteVacancy, hire, publishVacancy, saveScores, saveVacancy, setHold, setKeepUntil, setStage, tidyRecruitment } from '../packages/storage/src/recruitmentStore';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';
import { collectEnquiries, newWebForm, publishForm } from '../packages/storage/src/webFormStore';
import { cleanForm, renderForm } from '../packages/storage/src/webForms';

const KEY = newStorageKey(), T0 = 1_800_000_000;
let time = T0, stored = new Map<string, { v: string; until: number }>();
const live = (k: string) => { const x = stored.get(k); return x && x.until > time ? x : undefined; };
const env: FormEnv = { SIGNING_SECRET: 's', PULL_TOKEN: 'pull', STORAGE_KEY: KEY, RELAY_KV: {
  get: async (k) => live(k)?.v ?? null, delete: async (k) => void stored.delete(k), put: async (k, v, o) => void stored.set(k, { v, until: time + (o?.expirationTtl ?? 1e12) }),
  bump: async (k, ttl) => { const x = live(k), n = Number(x?.v || 0) + 1; stored.set(k, { v: String(n), until: x?.until ?? time + ttl }); return n; },
  list: async ({ prefix, limit = 1000 }) => ({ keys: [...stored.keys()].filter((k) => k.startsWith(prefix) && live(k)).sort().slice(0, limit).map((name) => ({ name })), list_complete: true }),
} };
const relay = (async (u: any, init?: any) => { const r = new Request(String(u), init); return (await handleFormRequest(r, env, time)) || handleRelayRequest(r, env, time); }) as typeof fetch;
const apply = async (id: string, extra: object = {}) => {
  const token = (await (await relay(`https://relay.test/f/${id}`)).text()).match(/name="token" value="([^"]+)"/)![1];
  time += 5;
  return relay(`https://relay.test/f/${id}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'cf-connecting-ip': `192.0.2.${time % 200}` }, body: new URLSearchParams({ q_name: 'Pat <b>Jones</b>', q_email: 'pat@example.com', q_application: 'Ten years of kitchens', q_message: 'Hello', token, ...extra } as any) });
};
const waiting = () => [...stored.keys()].filter((k) => k.startsWith('fm:') && live(k)).length;
const vac = (p: Partial<Vacancy> = {}): Vacancy => ({ ...newVacancy('Oak Ltd', '2026-01-01T00:00:00Z'), title: 'Fitter', about: 'Fit kitchens.', criteria: [{ id: 'a', label: 'Skill' }, { id: 'b', label: 'Care' }], ...p });
const app = (p: Partial<Applicant> = {}): Applicant => ({ id: 'x', vacancyId: 'v', name: 'Pat Jones', email: 'pat@example.com', phone: '', answers: [], receivedAt: '2026-01-10T00:00:00Z', stage: 'new', stageAt: '2026-01-10T00:00:00Z', interviews: [], scores: {}, notes: [], updatedAt: '', ...p });

beforeEach(async () => {
  const kv = new Map<string, string>([['biscuit_relay', '']]);
  vi.stubGlobal('localStorage', { getItem: (k: string) => kv.get(k) ?? null, setItem: (k: string, v: string) => void kv.set(k, v), removeItem: (k: string) => void kv.delete(k) });
  const { saveRelaySettings } = await import('../packages/storage/src/relayClient');
  saveRelaySettings({ url: 'https://relay.test', pullToken: 'pull', storageKey: KEY });
  time = T0; stored = new Map();
  for (const t of db.tables) await t.clear();
});
afterEach(() => vi.unstubAllGlobals());

describe('applying on the web', () => {
  it('an application becomes an applicant, once, and never a customer', async () => {
    const v = await saveVacancy(vac()); await publishVacancy(v.id, '2026-06-01', relay);
    expect((await db.vacancies.get(v.id))!.url).toBe(`https://relay.test/f/${v.id}`);
    await apply(v.id); expect(waiting()).toBe(1);
    await collectEnquiries(relay); await collectEnquiries(relay);
    expect(await db.applicants.toArray()).toMatchObject([{ vacancyId: v.id, name: 'Pat <b>Jones</b>', email: 'pat@example.com', stage: 'new' }]);
    expect([await db.contacts.count(), await db.enquiries.count(), waiting()]).toEqual([0, 0, 0]);
  });
  it('is left for the computer with the vacancy, and other enquiries still arrive', async () => {
    const v = await saveVacancy(vac()); await publishVacancy(v.id, '2026-06-01', relay);
    const f = await publishForm(newWebForm('Oak Ltd'), relay);
    await apply(v.id); await apply(f.id);
    await db.vacancies.clear(); // a colleague's computer
    await collectEnquiries(relay);
    expect([await db.contacts.count(), await db.applicants.count(), waiting()]).toEqual([1, 0, 1]);
    await db.vacancies.put(v); time += 200; await collectEnquiries(relay);
    expect([await db.contacts.count(), await db.applicants.count(), waiting()]).toEqual([1, 1, 0]);
  });
  it('the page says how long it’s kept, escapes everything, and comes down when it’s closed', async () => {
    const v = vac({ about: '<script>x</script>', pay: '£15 an hour', closes: '2026-06-30' }), page = renderForm(cleanForm(advert(v)).form);
    expect(page).toContain('up to 11 months after a decision'); expect(page).toContain('Pay: £15 an hour'); expect(page).not.toContain('<script>x');
    await saveVacancy(v); await publishVacancy(v.id, '2026-06-30', relay); await tidyRecruitment('2026-06-30', relay);
    expect((await db.vacancies.get(v.id))!.status).toBe('open'); // the last day still counts
    await tidyRecruitment('2026-07-01', relay);
    expect([(await db.vacancies.get(v.id))!.status, (await relay(`https://relay.test/f/${v.id}`)).status]).toEqual(['closed', 404]);
    await expect(publishVacancy(v.id, '2026-07-01', relay)).rejects.toThrow(/closed/);
  });
  it('a long description isn’t cut off, whatever else is on the page', () => {
    const about = 'x'.repeat(1200); expect(cleanForm(advert(vac({ about, keepMonths: 24 }))).form.intro).toContain('then delete them.');
    expect(advertProblem(vac({ about: ' ' }), '2026-01-01')).toMatch(/Describe/); expect(advertProblem(vac({ business: '' }), '2026-01-01')).toMatch(/business name/); expect(advertProblem(vac({ closes: '2025-01-01' }), '2026-01-01')).toMatch(/passed/);
  });
  it('if the relay can’t be reached, it stays open rather than pretending', async () => {
    const v = await saveVacancy(vac({ closes: '2026-06-01' })); await publishVacancy(v.id, '2026-05-01', relay);
    const down = (async () => { throw new Error('offline'); }) as any;
    await expect(closeVacancy(v.id, down)).rejects.toThrow(/reach/); await tidyRecruitment('2026-07-01', down);
    expect((await db.vacancies.get(v.id))!.status).toBe('open');
  });
});

describe('keeping and deleting', () => {
  it('goes when its time is up, and not before', () => {
    const v = vac();
    expect(deleteOn(app({ stage: 'no', stageAt: '2026-01-31T10:00:00Z' }), v)).toBe('2026-12-31');
    expect(deleteOn(app({ stage: 'no', stageAt: '2026-03-31T10:00:00Z' }), v)).toBe('2027-02-28');
    expect(deleteOn(app(), { ...v, status: 'closed', closedAt: '2026-02-01T00:00:00Z' })).toBe('2027-01-01');
    expect(deleteOn(app(), v)).toBe('2028-01-10'); // nobody ever decided
    expect(deleteOn(app({ stage: 'no', keepUntil: '2028-01-01' }), v)).toBe('2028-01-01');
    expect(deleteOn(app({ stage: 'no', keepUntil: '2026-02-01' }), v)).toBe('2026-12-10'); // never sooner than the page said it might be needed
    expect(deleteOn(app({ stage: 'no', hold: true }), v)).toBeNull();
    expect(deleteOn(app({ stage: 'no' }), undefined)).toBe('2026-12-10');
  });
  it('deletes by itself, keeping only a number', async () => {
    const v = await saveVacancy(vac()), a = await addApplicant(v.id, { name: 'Pat', email: '', phone: '', about: 'CV' }), h = await addApplicant(v.id, { name: 'Sam', email: '', phone: '', about: '' });
    await expect(setStage(a.id, 'no', 'Mia')).rejects.toThrow(/why/);
    for (const x of [a, h]) { await setStage(x.id, 'no', 'Mia', 'Less experience'); await db.applicants.update(x.id, { stageAt: '2025-01-01T00:00:00Z' }); }
    await setHold(h.id, true, 'Mia');
    expect(await tidyRecruitment('2026-01-01')).toBe(1);
    expect([(await db.applicants.toArray()).map((x) => x.name), (await db.vacancies.get(v.id))!.deleted]).toEqual([['Sam'], 1]);
    await expect(deleteApplicant(h.id)).rejects.toThrow(/claim/); await expect(deleteVacancy(v.id)).rejects.toThrow(/applications/);
    await setHold(h.id, false, 'Mia'); await tidyRecruitment('2026-01-01'); await deleteVacancy(v.id);
    expect(await db.vacancies.count()).toBe(0);
  });
  it('is never in team sync', () => { for (const t of ['vacancies', 'applicants']) expect(SYNCED_TABLES.some((s) => s.table === t)).toBe(false); });
});

describe('choosing and hiring', () => {
  it('scores are averaged once everything has been scored', () => {
    const v = vac();
    expect(score(app(), v)).toBeNull(); expect(score(app({ scores: { Mia: { a: 3 } } }), v)).toBeNull();
    expect(score(app({ scores: { Mia: { a: 3, b: 2 }, Sam: { a: 2, b: 1, old: 3 } } }), v)).toEqual({ got: 4, outOf: 6, by: 2 });
    const order = inOrder([app({ id: 'low', scores: { M: { a: 0, b: 0 } } }), app({ id: 'none' }), app({ id: 'no', stage: 'no' }), app({ id: 'top', scores: { M: { a: 3, b: 3 } } }), app({ id: 'met', stage: 'interview' })], v);
    expect(order.map((x) => x.id)).toEqual(['met', 'top', 'low', 'none', 'no']);
  });
  it('goes from interview to a starter checklist, once, without sharing the application', async () => {
    const v = await saveVacancy(vac()), a = await addApplicant(v.id, { name: 'Pat Jones', email: 'Pat@Example.com', phone: '07', about: 'Private things' });
    await expect(setStage(a.id, 'hired', 'Mia')).rejects.toThrow(/Hire/);
    await expect(saveScores(a.id, 'Mia', { a: 4 })).rejects.toThrow(/0 to 3/);
    await addInterview(a.id, { date: '2026-06-01', time: '10:00', where: 'Shop', who: 'Mia' }, 'Mia');
    expect((await db.applicants.get(a.id))!.stage).toBe('interview');
    await setStage(a.id, 'offer', 'Mia');
    const r = await Promise.allSettled([1, 2].map(() => hire(a.id, { role: 'Fitter', department: 'Operations', start: '2026-07-01' }, 'Mia')));
    expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
    const [e] = await db.employees.toArray();
    expect(e).toMatchObject({ name: 'Pat Jones', department: 'Operations', status: 'Active' }); expect(JSON.stringify(e)).not.toContain('Private');
    expect(await db.peopleChecklists.toArray()).toMatchObject([{ employeeId: e.id, kind: 'onboarding', date: '2026-07-01' }]);
    const b = await addApplicant(v.id, { name: 'Again', email: 'pat@example.com', phone: '', about: '' });
    await expect(hire(b.id, { role: 'Fitter', department: 'Operations', start: '2026-07-01' }, 'Mia')).rejects.toThrow(/already has that email/);
    await expect(setStage(a.id, 'no', 'Mia', 'x')).rejects.toThrow(/hired/);
  });
  it('nudges away from what can’t be asked, without crying wolf', () => {
    for (const t of ['Do you have any health problems?', 'How old are you?', 'Are you married?', 'What’s your nationality?', 'Do you have children?']) expect(riskyWords(t).length, t).toBeGreaterThan(0);
    for (const t of ['Do you have a driving licence?', 'Can you start at 7am?', 'Do you have a health and safety card?', 'Have you worked with children before?', 'Manage a team of five', 'Do you have the right to work in the UK?']) expect(riskyWords(t), t).toEqual([]);
  });
  it('letters use their name and the interview, and leave gaps showing', () => {
    const v = vac(), a = app({ interviews: [{ id: 'i', date: '2026-06-01', time: '10:00', where: 'The shop', who: 'Mia' }] });
    expect(letter('interview', a, v, 'Mia').text).toMatch(/Hello Pat,[^]*at 10:00\nWhere: The shop[^]*Mia\nOak Ltd$/);
    expect(letter('interview', app(), v, 'Mia').text).toContain('When: …');
    for (const k of Object.keys(LETTERS) as Letter[]) expect(letter(k, a, v, '').subject).toBe('Fitter at Oak Ltd');
  });
  it('gives someone everything held about them', async () => {
    const v = await saveVacancy(vac()), a = await addApplicant(v.id, { name: 'Pat', email: 'p@x.uk', phone: '07', about: 'My CV' });
    await addNote(a.id, 'Mia', 'Good chat'); await saveScores(a.id, 'Mia', { a: 2, b: 3 }); await setKeepUntil(a.id, '2028-01-01', 'Mia');
    const t = everythingAbout((await db.applicants.get(a.id))!, v);
    for (const x of ['p@x.uk', 'My CV', 'Good chat', 'Skill 2 of 3', 'agreed to be kept']) expect(t).toContain(x);
  });
});
