import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newCalc, newQuiz } from '../components/ResultEditor';
import { db } from '../packages/storage/src/db';
import { newStorageKey } from '../packages/storage/src/edgeWorkerRelay';
import { resultFor } from '../packages/storage/src/formResult';
import { FormEnv, handleFormRequest } from '../packages/storage/src/formRelay';
import { handleFunnelRequest } from '../packages/storage/src/funnelRelay';
import { savePartner, setPartnerStopped } from '../packages/storage/src/partners';
import { checkAnswers, cleanForm, renderForm, WebForm } from '../packages/storage/src/webForms';
import { collectEnquiries, newWebForm, publishForm } from '../packages/storage/src/webFormStore';
import { newRecordId } from '../packages/storage/src/contract/ids';

const KEY = newStorageKey();
let time = 1_800_000_000, old = false;
const m = new Map<string, string>();
const env: FormEnv = { SIGNING_SECRET: 's', PULL_TOKEN: 'pull', STORAGE_KEY: KEY, RELAY_KV: {
  get: async (k) => m.get(k) ?? null, delete: async (k) => void m.delete(k), put: async (k, v) => void m.set(k, v),
  bump: async (k) => { const n = Number(m.get(k) || 0) + 1; m.set(k, String(n)); return n; },
  list: async ({ prefix, limit = 1000 }) => { const all = [...m.keys()].filter((k) => k.startsWith(prefix)); return { keys: all.slice(0, limit).map((name) => ({ name })), list_complete: all.length <= limit }; },
} };
const call = async (path: string, init: RequestInit = {}) => {
  // One from before this drops what it doesn't know.
  if (old && init.method === 'PUT') { const { result: _r, ...rest } = JSON.parse(String(init.body)); init = { ...init, body: JSON.stringify(rest) }; }
  const r = new Request(`https://relay.test${path}`, init);
  return (await handleFunnelRequest(r, env, time)) || (await handleFormRequest(r, env, time)) || new Response('', { status: 404 });
};
const via = ((u: string, i: any) => call(new URL(u).pathname, i)) as unknown as typeof fetch;
/** Opens the page, answers it, and gives back what they see. */
async function send(path: string, a: Record<string, string>) {
  const page = await (await call(path)).text(), token = page.match(/name="token" value="([^"]+)"/)![1], from = page.match(/name="from" value="([^"]*)"/)?.[1] ?? '';
  time += 5;
  const res = await call(path.split('?')[0], { method: 'POST', headers: { 'cf-connecting-ip': `192.0.2.${(time / 5) % 250 | 0}` }, body: new URLSearchParams({ q_name: 'Pat', q_email: 'pat@example.com', ...Object.fromEntries(Object.entries(a).map(([k, v]) => [`q_${k}`, v])), token, from }) });
  return { status: res.status, text: await res.text(), page };
}
const store = new Map<string, string>();
beforeEach(async () => {
  store.clear(); m.clear(); old = false;
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), length: 0, key: () => null });
  store.set('biscuit_relay_settings', JSON.stringify({ url: 'https://relay.test', pullToken: 'pull', storageKey: KEY }));
  for (const t of db.tables) await t.clear();
});
afterEach(() => vi.unstubAllGlobals());
const told = (f: WebForm, a: Record<string, string>) => { const { form } = cleanForm(f), asked = form.fields.filter((x) => x.type === 'choice' || x.type === 'number'); return resultFor(form, checkAnswers({ fields: asked }, (k) => a[k] ?? null).answers); };

describe('a quiz', () => {
  const q = newQuiz('Oak Ltd'), [age, last] = q.fields;
  it('gives the highest result they’ve the points for', () => {
    const say = (a: number, b: number) => told(q, { [age.key]: age.options![a], [last.key]: last.options![b] })!.title;
    expect([say(0, 0), say(0, 1), say(1, 1), say(2, 2)]).toEqual(['It sounds fine', 'It sounds fine', 'It’s worth a look', 'It’s worth a look']);
    expect(told({ ...q, result: { ...q.result!, bands: [{ from: 5, title: 'A', text: '' }, { from: 9, title: 'B', text: '' }] } as any }, {})!.title).toBe('A');
  });
  it('shows the result, keeps it with the lead, and never shows the points', async () => {
    const f = await publishForm(q, via), got = await send(`/f/${f.id}`, { [age.key]: 'Over 10 years', [last.key]: 'Longer ago' });
    expect(got.text).toContain('<h1>It’s worth a look</h1>'); expect(got.text).toContain('We’ve got your details');
    expect(got.page).not.toMatch(/points|worth a look/);
    await collectEnquiries(via);
    expect((await db.enquiries.toArray())[0].answers.at(-1)).toEqual({ key: 'result', label: 'Their result', value: 'It’s worth a look' });
  });
  it('escapes what’s written in it', async () => {
    const f = await publishForm({ ...q, result: { ...q.result!, bands: [{ from: 0, title: '<b>Hi</b>', text: '<script>x</script>' }, { from: 99, title: 'B', text: '' }] } as any }, via);
    const { text } = await send(`/f/${f.id}`, { [age.key]: age.options![0], [last.key]: last.options![0] });
    expect(text).toContain('<h1>&lt;b&gt;Hi'); expect(text).not.toContain('<script>x');
  });
});

describe('a calculator', () => {
  const c = newCalc('Oak Ltd'), [size, finish] = c.fields, with_ = (o: object) => ({ ...c, result: { ...c.result!, give: undefined, ...o } }) as WebForm;
  const price = (o: object, n: string, f = 'Standard') => told(with_(o), { [size.key]: n, [finish.key]: f })!.title;
  it('adds up, then takes percentages off or puts them on', () => {
    expect([price({}, '10'), price({}, '10', 'Better'), price({}, '2,5'), price({ adds: { [finish.key]: [0, 50] } }, '10', 'Better'), price({ pct: { [finish.key]: [-10, 0] } }, '10')]).toEqual(['£500', '£600', '£200', '£660', '£450']);
  });
  it('has a lowest price, a range and no pennies', () => {
    expect([price({ least: 300 }, '1'), price({ give: 10 }, '10'), price({ give: 10, least: 480 }, '10'), price({ base: 0.4 }, '0')]).toEqual(['£300', '£450 to £550', '£480 to £550', '£0']);
    expect(told({ ...c, result: { ...c.result!, currency: 'EUR', locale: 'de-DE' } as any }, { [size.key]: '1000' })!.title).toContain('€');
  });
  it('wants a number, in a box phones open a number pad for', () => {
    const ask = (v: string) => checkAnswers({ fields: [size] }, () => v).errors[size.key];
    expect(['12', '12.5', '0', '999999'].map(ask)).toEqual([undefined, undefined, undefined, undefined]);
    for (const bad of ['-1', '1e9', 'ten', '1.234', '1000000', '12 m']) expect(ask(bad)).toMatch(/number/);
    expect(renderForm(c)).toContain('type="text" inputmode="decimal"');
  });
  it('is worked out by the relay, whatever a visitor sends', async () => {
    const f = await publishForm(c, via), got = await send(`/f/${f.id}`, { [size.key]: '10', [finish.key]: 'Standard', result: '£1' });
    expect(got.text).toContain('<h1>£450 to £550</h1>'); expect(got.text).toContain('not a quote');
    await collectEnquiries(via);
    expect((await db.enquiries.toArray())[0].answers.filter((a) => a.key === 'result')).toEqual([{ key: 'result', label: 'The estimate they were shown', value: '£450 to £550' }]);
    expect((await send(`/f/${f.id}`, { [size.key]: 'lots', [finish.key]: 'Standard' })).status).toBe(400);
  });
});

describe('putting one live', () => {
  const why = (f: object) => cleanForm({ ...newQuiz('Oak Ltd'), ...f }).problems.join(' ');
  it('says what’s missing', () => {
    const q = newQuiz('Oak'), c = newCalc('Oak');
    expect([cleanForm(q).problems, cleanForm(c).problems]).toEqual([[], []]);
    expect(why({ result: { ...q.result, points: {} } })).toMatch(/same result/);
    expect(cleanForm({ ...q, result: { ...q.result, bands: [{ from: 0, title: 'A', text: '' }] } }).problems.join()).toMatch(/two results/);
    expect(cleanForm({ ...q, result: { ...q.result, bands: [{ from: 1, title: 'A', text: '' }, { from: 1, title: 'B', text: '' }] } }).problems.join()).toMatch(/same points/);
    for (const [o, m] of [[{ note: '' }, /VAT/], [{ each: {}, pct: {} }, /same figure/], [{ base: NaN }, /starting price/], [{ give: 60 }, /50%/], [{ pct: { [c.fields[1].key]: [0, -101] } }, /100%/]] as const) expect(cleanForm({ ...c, result: { ...c.result, ...o } }).problems.join()).toMatch(m);
    expect(cleanForm({ ...q, fields: [...q.fields, { key: 'result', label: 'Mine', type: 'text', required: false }] }).problems.join()).toMatch(/same code/);
    expect(cleanForm({ ...q, chat: true }).problems.join()).toMatch(/live chat/);
    expect(cleanForm({ ...q, result: { kind: 'other' } }).problems.join()).toMatch(/quiz or a calculator/);
  });
  it('drops prices for questions that have gone', () => {
    const c = newCalc('Oak'), { form } = cleanForm({ ...c, fields: c.fields.slice(1) });
    expect(form.result).toMatchObject({ each: {} });
    expect(Object.keys(cleanForm({ ...newWebForm('Oak') }).form)).not.toContain('result');
  });
  it('stops at a relay that would never say the result', async () => {
    old = true;
    await expect(publishForm(newQuiz('Oak Ltd'), via)).rejects.toThrow(/older version/);
    expect([...m.keys()]).toEqual([]);
  });
  it('shows the result in a funnel, then carries on', async () => {
    const f = await publishForm(newQuiz('Oak Ltd'), via), id = newRecordId();
    m.set(`funnel:${id}`, JSON.stringify({ steps: [{ kind: 'form', key: 'aaaaaaaa', formId: f.id }, { kind: 'page', key: 'bbbbbbbb', title: 'Next', text: 'More', button: '' }], business: 'Oak', colour: '#1f2937' }));
    const got = await send(`/go/${id}`, { [f.fields[0].key]: 'Under 5 years', [f.fields[1].key]: 'In the last year' });
    expect([got.status, got.text.includes('It sounds fine'), /href="[^"]*bbbbbbbb[^"]*">Carry on/.test(got.text)]).toEqual([200, true, true]);
  });
});

describe('a partner’s link', () => {
  const fill = async (path: string, a: Record<string, string>) => { await send(path, { message: 'Hi', ...a }); await collectEnquiries(via); };
  it('makes a new lead theirs, but never somebody you know', async () => {
    const p = await savePartner({ name: 'Jo’s Kitchens', rate: 10 }), f = await publishForm(newWebForm('Oak Ltd'), via);
    expect(p.code).toBe('jo-s-kitchens');
    await fill(`/f/${f.id}?from=p-${p.code}`, {});
    expect((await db.contacts.toArray())[0]).toMatchObject({ partnerId: p.id, leadSource: 'Partner', partnerOn: new Date(time * 1000).toISOString().slice(0, 10) });
    await db.contacts.toCollection().modify((c: any) => { delete c.partnerId; delete c.partnerOn; });
    await fill(`/f/${f.id}?from=p-${p.code}`, {});
    expect([await db.contacts.count(), (await db.contacts.toArray())[0].partnerId]).toEqual([1, undefined]);
  });
  it('does nothing once they’ve stopped, or if it’s made up', async () => {
    const p = await savePartner({ name: 'Jo', rate: 10 }), f = await publishForm(newWebForm('Oak Ltd'), via);
    await setPartnerStopped(p.id, true);
    await fill(`/f/${f.id}?from=p-jo`, {}); await fill(`/f/${f.id}?from=p-nobody`, { email: 'al@example.com' });
    expect((await db.contacts.toArray()).map((c) => [c.partnerId, c.leadSource])).toEqual([[undefined, 'Website'], [undefined, 'Website']]);
  });
});
