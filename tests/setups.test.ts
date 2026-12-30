// A set-up goes from one business to another. Everything here tries to get something
// of the first one's into the second, or something harmful in through the file.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { STRUCTURE_KEY } from '../packages/storage/src/approvals';
import { newAutomation, STARTERS } from '../packages/storage/src/automation';
import { normaliseStructure, preset, validateStructure } from '../packages/storage/src/businessStructure';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { addCourseFile, addCoursePic, courseFile } from '../packages/storage/src/courseFiles';
import { newGroup } from '../packages/storage/src/customerGroups';
import { db } from '../packages/storage/src/db';
import { newFunnel } from '../packages/storage/src/funnelStore';
import { cleanFunnel } from '../packages/storage/src/funnels';
import { newCourse, newLesson } from '../packages/storage/src/memberClient';
import { newOwnId } from '../packages/storage/src/ownFields';
import { newAction, newList } from '../packages/storage/src/quickActionStore';
import { ALL_PARTS, type Brand, cleanSetup, contents, PARTS, rebrand, type SetupFile, toCheck, withNeeds } from '../packages/storage/src/setupFile';
import { applySetup, brandProblems, makeSetup, mergeSettings, readSetup, setupFileName, usedBefore } from '../packages/storage/src/setupStore';
import { newSurvey } from '../packages/storage/src/surveyStore';
import { newCalc, newQuiz } from '../components/ResultEditor';
import { newWebForm } from '../packages/storage/src/webFormStore';
import { cleanForm } from '../packages/storage/src/webForms';
import { checkSite, target } from '../packages/storage/src/website';

const store = new Map<string, string>();
const be = (role = 'MD') => store.set('biscuit_identity', JSON.stringify({ name: 'Ann', email: 'ann@agency.test', role, provider: 'local' }));
const T = '2026-12-30T10:00:00.000Z', PNG = 'data:image/png;base64,iVBORw0KGgo=', NO = 'CANARY';
const brand = (o: Partial<Brand> = {}): Brand => ({ name: 'Birch Plumbing', colour: '#14532d', privacyUrl: 'https://birch.test/privacy', legal: 'sole', ...o });
const id = newRecordId;
beforeEach(async () => {
  store.clear();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), get length() { return store.size; }, key: (i: number) => [...store.keys()][i] ?? null });
  be();
  await wipe();
});
const wipe = async () => { for (const t of db.tables) await t.clear(); };
const company = (name: string) => db.settings.put({ key: 'biscuit_invoice_settings', value: { company: { name, bankName: `${NO} bank`, sortCode: `${NO}1`, accountNumber: `${NO}2`, vatNumber: `${NO}3`, address: `${NO} street`, email: `${NO}@oak.test` } } } as any);

/** Oak, with some of everything, and something of its own in every place that shouldn't travel. */
async function oak() {
  await company('Oak Plumbing');
  const own = newOwnId(), form = { ...newWebForm('Oak Plumbing'), name: 'Quote form', title: 'Ask Oak Plumbing', thanks: 'Thanks from OAK PLUMBING.', privacyUrl: `https://${NO}.test/p`, colour: '#aa0000', url: `https://${NO}.test/f/1`, publishedAt: T, campaignId: NO, pastTests: [{ was: { a: NO } }], secret: NO } as any;
  form.fields.push({ key: own, label: 'Boiler make', type: 'text', required: false });
  form.booking = { minutes: 30, gap: 0, week: [[540, 1020], null, null, null, null, null, null], noticeHours: 1, aheadDays: 7, where: `${NO} street`, calendar: false, skipHolidays: true, holidays: ['2026-12-25'], daysOff: ['2027-01-05'], zone: 'America/New_York', country: 'US' };
  const group = newGroup({ name: 'Old boilers', rules: [{ kind: 'own', field: own, op: 'filled', is: true }] });
  const auto = { ...newAutomation(T, { name: 'Welcome', trigger: { kind: 'joins_group', groupId: group.id }, steps: [{ id: id(), kind: 'email', subject: 'Hello from Oak Plumbing', body: 'Ring us on 01925 555 0199.', service: false }, { id: id(), kind: 'fill', field: own, value: 'x' }] }), enabled: true, review: false, deviceId: NO, seen: [NO], held: [{ key: NO, contactId: 1 }], unsubKey: `${NO}key` } as any;
  const home = id(), about = id(), pic = id();
  await db.settings.put({ key: STRUCTURE_KEY, value: { ...preset('multi_site'), sites: [`${NO} site`], quotes: { prefix: 'OAK', validityDays: 14, depositPct: 25, terms: 'Oak Plumbing’s terms.' }, ownFields: [{ id: own, on: 'customer', label: 'Boiler make', type: 'text' }], pipelines: [{ id: id(), name: 'Installs', stages: [{ id: id(), name: 'Survey', chance: 40 }] }], competitors: [{ id: id(), name: NO }], territories: [{ id: id(), name: NO }], deliveryNote: NO, twoForPayments: true } } as any);
  await db.settings.put({ key: 'other', value: NO } as any);
  await db.contacts.add({ name: 'Pat Sutcliffe', email: `${NO}@customer.test`, company: NO, stage: 'Lead' } as any);
  await db.invoices.add({ id: id(), customerName: NO } as any);
  await db.employees.add({ name: NO, email: `${NO}@staff.test` } as any);
  await db.customerGroups.add(group);
  await db.templates.add({ category: 'Email', title: 'Thanks', subject: 'Thanks', body: 'Thanks for choosing Oak Plumbing. Not Oaken.', lastUsed: NO, note: NO } as any);
  const l = { ...newList(), name: 'Prices', columns: ['Name', 'Price'], rows: [{ id: id(), cells: [NO, NO] }] };
  await db.quickLists.add(l);
  await db.quickActions.bulkAdd([{ ...newAction('team'), name: 'Visit', shortcut: 'visit', text: 'We’ll come.', questions: [{ id: id(), label: 'Which', type: 'list', listId: l.id }] as any }, { ...newAction('mine'), name: NO, shortcut: 'mine', text: NO }, { ...newAction('team'), name: NO, shortcut: 'sugg', text: NO, suggestedBy: NO }]);
  await db.automations.add(auto);
  await db.webForms.add(form);
  await db.funnels.add({ ...newFunnel('Oak Plumbing'), name: 'Boiler offer', url: `https://${NO}.test/go`, publishedAt: T, steps: [{ key: 'a', kind: 'page', title: 'Offer', words: 'From Oak Plumbing', points: [], button: 'Next' }, { key: 'b', kind: 'form', formId: form.id }, { key: 'c', kind: 'link', title: 'Pay', words: '', points: [], button: 'Pay', url: `https://buy.stripe.com/${NO}` }] });
  await db.surveys.add({ ...newSurvey('Oak Plumbing'), privacyUrl: `https://${NO}.test`, publishedAt: T, extra: NO } as any);
  await db.helpArticles.add({ id: id(), title: 'Is Oak Plumbing insured?', topic: 'Us', body: 'Yes.', updated: '2026-01-01', publishedAt: T, createdAt: T, updatedAt: T });
  await db.helpSite.add({ id: 'site', business: 'Oak Plumbing', intro: 'Help', colour: '#aa0000', form: form.id, updatedAt: T });
  const file = await addCourseFile(new TextEncoder().encode('%PDF-1.4\nhello\n%%EOF') as Uint8Array<ArrayBuffer>, 'Guide.pdf');
  await db.customerCourses.add({ ...newCourse(T), title: 'Boiler care', lessons: [{ ...newLesson(), title: 'One', body: 'By Oak Plumbing.', files: [file] }], sale: { price: 2500, days: null, vatCode: 'standard', privacyUrl: `https://${NO}.test` }, pay: { id: NO, url: NO, for: NO }, live: { at: T, print: NO, course: {} } } as any);
  await db.website.bulkAdd([{ id: 'site', name: 'Oak Plumbing', tagline: 'Oak Plumbing, since 1990', style: 'bold', font: 'classic', colour: '#aa0000', logo: pic, url: `https://${NO}.test`, details: { legal: 'company', name: NO, owner: NO, companyNumber: NO, place: NO, office: NO, address: NO, email: NO, phone: NO, vat: NO, charity: NO, addressOk: true }, publishers: [1], updatedAt: T }, { id: 'last', at: T, by: NO, files: { [NO]: NO } }] as any);
  await db.webPics.add({ id: pic, data: PNG, alt: 'A van', at: T });
  const base = { heading: '', intro: 'Hello', about: '', draft: false, updatedAt: T };
  await db.webPages.bulkAdd([
    { ...base, id: home, slug: '', title: 'Home', menu: true, order: 0, hero: pic, blocks: [
      { id: id(), kind: 'pics', pics: [pic] }, { id: id(), kind: 'quotes', title: '', items: [{ text: NO, who: NO, agreed: true }] },
      { id: id(), kind: 'services', title: 'Prices', vat: 'inc', items: [{ name: 'Service', text: '', price: `£${NO}` }] }, { id: id(), kind: 'hours', title: '', items: [{ day: 'Monday', hours: NO }] }, { id: id(), kind: 'place', title: 'Here', address: NO },
      { id: id(), kind: 'button', text: 'Ask', to: `form:${form.id}` }, { id: id(), kind: 'button', text: 'Book', to: `book:${form.id}` }, { id: id(), kind: 'button', text: 'Read', to: `page:${about}` }, { id: id(), kind: 'button', text: 'Pay', to: `https://${NO}.test/pay` }, { id: id(), kind: 'button', text: 'Ring', to: '01925 555 0199' }] },
    { ...base, id: about, slug: 'about-oak-plumbing', title: 'About Oak Plumbing', menu: true, order: 1, blocks: [], was: [NO] },
    { ...base, id: id(), kind: 'news', day: '2026-12-01', slug: 'n', title: NO, menu: false, order: 2, blocks: [] },
    { ...base, id: id(), kind: 'link', to: `https://${NO}.test`, slug: '', title: 'Shop', menu: true, order: 3, blocks: [] },
  ] as any);
  return { own, form, group, home, about, pic };
}
const make = (o = {}) => makeSetup({ name: 'Trades starter', about: '', picked: ALL_PARTS, pictures: true, ...o });
/** Saved at Oak, opened at an empty company. */
const move = async (b = brand(), o = {}) => { const was = await oak(), m = await make(o); await wipe(); const s = readSetup(m.text); return { was, s, done: await applySetup(s, b) }; };

describe('what goes in the file', () => {
  it('has the wording, and nothing that belongs to the business or its customers', async () => {
    await oak();
    const m = await make();
    expect(m.text).not.toContain(NO);
    expect(contents(m.file.parts).map((c) => [c.part, c.n])).toEqual([['settings', 1], ['groups', 1], ['templates', 1], ['actions', 1], ['automations', 1], ['forms', 1], ['funnels', 1], ['surveys', 1], ['help', 1], ['courses', 1], ['website', 3]]);
    expect(m.file.from).toBe('Oak Plumbing');
    // Nor anything about money, or that says where something of theirs is.
    for (const w of ['buy.stripe.com', '"price":2500', '"sale"', '"pay"', 'publishedAt', 'unsubKey', 'deviceId', 'privacyUrl":"h', 'America/New_York', '2026-12-25', '2027-01-05']) expect(m.text).not.toContain(w);
  });
  it('takes a quiz whole, and a calculator without its prices, so it can’t go live till it has some', async () => {
    const c = newCalc('Oak'), q = newQuiz('Oak'), r = c.result as any, k = c.fields.find((f) => f.type === 'choice')!.key;
    await db.webForms.bulkAdd([{ ...c, result: { ...r, base: 98761, each: { [c.fields[0].key]: 98762 }, adds: { [k]: [0, 98763] }, pct: { [k]: [0, 98] }, least: 98764 } }, q]);
    const m = await make(), forms = m.file.parts.forms;
    expect(m.text).toContain('What would it cost?'); expect(m.text).not.toMatch(/9876\d/);
    expect(forms.find((f) => f.id === q.id)!.result).toEqual(q.result);
    expect(cleanForm({ ...forms.find((f) => f.id === c.id)! }).problems.join()).toMatch(/question a price/);
  });
  it('leaves out every field nobody’s named, however it got there', async () => {
    await oak();
    for (const t of ['webForms', 'funnels', 'surveys', 'helpArticles', 'customerGroups', 'automations', 'quickActions', 'quickLists', 'customerCourses', 'webPages', 'webPics', 'templates', 'website', 'helpSite'])
      for (const row of await db.table(t).toArray()) await db.table(t).put({ ...row, addedLater: NO, deep: { er: [NO] } });
    expect((await make()).text).not.toContain(NO);
  });
  it('leaves pictures out unless they’re asked for, and no gap where one was', async () => {
    await oak();
    const p = (await make({ pictures: false })).file.parts;
    expect([p.pics, p.pages[0].hero, p.pages[0].blocks.some((b) => b.kind === 'pics')]).toEqual([[], undefined, false]);
    expect(p.files).toHaveLength(1); // the PDF
    expect((await make()).file.parts.pics).toHaveLength(1);
  });
  it('counts a picture in a lesson as a picture', async () => {
    const pic = await addCoursePic(`data:image/jpeg;base64,${btoa('\xff\xd8\xff\xe0 a photo')}`);
    await db.customerCourses.add({ ...newCourse(T), title: 'C', lessons: [{ ...newLesson(), title: 'L', body: 'B', pic: { id: pic, alt: 'Pat' } }] });
    const without = (await make({ pictures: false })).file.parts, withIt = (await make()).file.parts;
    expect([without.files.length, without.courses[0].lessons[0].pic, withIt.files.length, withIt.courses[0].lessons[0].pic!.id]).toEqual([0, undefined, 1, pic]);
  });
  it('never takes what one business’s customers said', async () => {
    await oak();
    expect((await make()).text).not.toContain('"quotes","title');
    expect((await make()).file.parts.pages.flatMap((p) => p.blocks).some((b) => b.kind === 'quotes')).toBe(false);
  });
  it('brings what something points at', () => {
    expect(withNeeds(['funnels'])).toEqual(['settings', 'forms', 'funnels']);
    expect(withNeeds(['automations'])).toEqual(['settings', 'groups', 'automations']);
    for (const p of ALL_PARTS) for (const n of PARTS[p].needs ?? []) expect(PARTS[n].needs?.every((x) => PARTS[p].needs!.includes(x)) ?? true).toBe(true);
  });
  it('lists email addresses, phone numbers, links and customers’ names in the writing', async () => {
    await oak();
    await db.templates.add({ category: '', title: 'Case', subject: '', body: 'Like PAT SUTCLIFFE, write to jo@oak.test or see https://oak.test/x. It cost 1000000000 and took 0.123456789012.' });
    const look = (await make()).look;
    expect(look.filter((l) => l.part === 'templates').map((l) => [l.kind, l.text])).toEqual([['link', 'https://oak.test/x'], ['email', 'jo@oak.test'], ['person', 'PAT SUTCLIFFE']]);
    expect(look.find((l) => l.part === 'automations')).toMatchObject({ kind: 'phone', text: '01925 555 0199', where: 'Welcome' });
  });
  it('is only for the MD or a director', async () => {
    await oak();
    const text = (await make()).text;
    be('Sales');
    await expect(make()).rejects.toThrow('Only the MD');
    await expect(applySetup(readSetup(text), brand())).rejects.toThrow('Only the MD');
    expect(await db.webForms.count()).toBe(1);
  });
  it('says when there’s nothing to save, and gives the file a safe name', async () => {
    await expect(make()).rejects.toThrow('nothing here yet');
    await expect(make({ name: ' ' })).rejects.toThrow('name');
    expect(setupFileName({ name: 'Trades / “starter” ../é' })).toBe('Trades starter é.biscuit-setup.json');
  });
});

describe('using one', () => {
  it('puts the next business’s name, colour and privacy notice on everything its customers see', async () => {
    const { done } = await move();
    const all = JSON.stringify(await Promise.all(['webForms', 'funnels', 'surveys', 'helpArticles', 'helpSite', 'customerCourses', 'website', 'webPages', 'automations', 'templates', 'settings'].map((t) => db.table(t).toArray())));
    expect(all).not.toMatch(/oak plumbing/i);
    expect(all).not.toContain('oak-plumbing');
    expect(all).toContain('Not Oaken.');
    expect(done.swapped).toBeGreaterThan(6);
    const [f] = await db.webForms.toArray(), [g] = await db.funnels.toArray(), [s] = await db.surveys.toArray(), h = await db.helpSite.get('site'), w = (await db.website.get('site')) as any;
    for (const x of [f, g, s, h!]) expect([x.business, x.colour]).toEqual(['Birch Plumbing', '#14532d']);
    expect([f.privacyUrl, s.privacyUrl, w.name, w.colour, w.style, w.url, w.logo, w.publishers]).toEqual(['https://birch.test/privacy', 'https://birch.test/privacy', 'Birch Plumbing', '#14532d', 'bold', '', undefined, []]);
    expect(w.details).toMatchObject({ legal: 'sole', owner: '', addressOk: false });
  });
  it('keeps what points at what, under new IDs', async () => {
    const { was } = await move();
    const [f] = await db.webForms.toArray(), [g] = await db.funnels.toArray(), [grp] = await db.customerGroups.toArray(), [a] = await db.automations.toArray(), pages = await db.webPages.orderBy('id').toArray();
    expect(f.id).not.toBe(was.form.id);
    expect(g.steps[1]).toMatchObject({ formId: f.id });
    expect((await db.helpSite.get('site'))!.form).toBe(f.id);
    expect(a.trigger.groupId).toBe(grp.id);
    expect((await db.quickActions.toArray())[0].questions[0].listId).toBe((await db.quickLists.toArray())[0].id);
    const home = pages.find((p) => p.slug === '' && !p.kind)!, about = pages.find((p) => p.slug === 'about-birch-plumbing')!, tos = home.blocks.flatMap((b) => (b.kind === 'button' ? [b.to] : []));
    expect(tos).toEqual([`form:${f.id}`, `book:${f.id}`, `page:${about.id}`, '', '']);
    expect(home.hero).toBe((await db.webPics.toArray())[0].id);
    // The business's own field keeps its ID, because questions and rules are named after it.
    const s = normaliseStructure(((await db.settings.get(STRUCTURE_KEY)) as any).value);
    expect(s.ownFields![0].id).toBe(was.own);
    expect(f.fields.at(-1)!.key).toBe(was.own);
    expect((grp.rules[0] as any).field).toBe(was.own);
  });
  it('puts nothing on the web and starts nothing', async () => {
    await move();
    for (const t of ['webForms', 'funnels', 'surveys', 'helpArticles', 'customerCourses']) for (const r of await db.table(t).toArray()) expect([r.url, r.publishedAt, r.live, r.pay, r.sale]).toEqual([undefined, undefined, undefined, undefined, undefined]);
    const [a] = await db.automations.toArray();
    expect([a.enabled, a.review, a.includeBusinessUnknown, a.deviceId, a.seen, a.held]).toEqual([false, true, false, undefined, [], []]);
    expect(a.unsubKey).toMatch(/^[0-9a-f]{48}$/);
    expect(await db.automationRuns.count()).toBe(0);
    expect(await db.website.get('last')).toBeUndefined();
  });
  it('can’t send the next business’s customers to pay the first one', async () => {
    await move();
    const [g] = await db.funnels.toArray(), pages = await db.webPages.toArray(), site = (await db.website.get('site')) as any;
    // The checks before publishing refuse it until the link's filled in.
    expect(cleanFunnel(g).problems).toEqual(['Page 3: add the link the button goes to. It starts with https://']);
    const must = checkSite(site, pages, await db.webPics.toArray()).must.map((m) => m.text);
    expect(must).toContain('The button “Pay” doesn’t go anywhere that works.');
    expect(must).toContain('The button “Ring” doesn’t go anywhere that works.');
    expect(must).toContain('This link in the menu doesn’t go anywhere that works.');
    expect(must.some((m) => m.includes('hours'))).toBe(true);
    expect(target('', pages)).toBeUndefined();
  });
  it('brings a course’s files whole', async () => {
    await move();
    const [c] = await db.customerCourses.toArray(), f = c.lessons[0].files![0];
    expect(new TextDecoder().decode((await courseFile(f.id))!)).toContain('%PDF');
    expect(c.lessons[0].body).toBe('By Birch Plumbing.');
  });
  it('sets up a new company’s own rules, and passes the checks in Business set-up', async () => {
    const { done } = await move();
    const s = normaliseStructure(((await db.settings.get(STRUCTURE_KEY)) as any).value);
    expect([s.shape, s.sites, s.quotes.validityDays, s.quotes.terms, s.pipelines![0].name, s.twoForPayments]).toEqual(['hierarchical', [], 14, 'Birch Plumbing’s terms.', 'Installs', undefined]);
    expect(validateStructure(s)).toEqual([]);
    expect(done.left).toEqual([]);
  });
  it('adds, and never changes what’s there', async () => {
    await oak();
    const m = await make();
    await wipe();
    await company('Birch Plumbing');
    const mine = { ...preset('sole_trader'), quotes: { prefix: 'B', validityDays: 7, depositPct: 0, terms: 'Mine' }, twoForPayments: true };
    await db.settings.put({ key: STRUCTURE_KEY, value: mine } as any);
    await db.website.add({ id: 'site', name: 'Mine' } as any);
    await db.helpSite.add({ id: 'site', business: 'Mine', intro: '', colour: '#000000', form: '', updatedAt: T });
    await db.quickActions.add({ ...newAction('team'), id: 'x', name: 'Mine', shortcut: 'visit', text: 'Mine' });
    const done = await applySetup(readSetup(m.text), brand());
    const s = normaliseStructure(((await db.settings.get(STRUCTURE_KEY)) as any).value);
    expect([s.shape, s.quotes.terms, s.twoForPayments, s.ownFields!.length]).toEqual(['sole_trader', 'Mine', true, 1]);
    expect(((await db.website.get('site')) as any).name).toBe('Mine');
    expect((await db.helpSite.get('site'))!.business).toBe('Mine');
    expect((await db.quickActions.toArray()).map((a) => a.text)).toEqual(['Mine']);
    expect([await db.webPages.count(), await db.webPics.count(), await db.quickLists.count()]).toEqual([0, 0, 0]);
    expect(done.left).toEqual(['Quote rules, kinds of order and who approves things', '1 quick action, because you have one with the same shortcut', 'The look of the help page', 'The website, because there’s one here already']);
    expect(done.added.map((a) => a.part)).not.toContain('website');
    expect(done.look.every((l) => l.part !== 'website')).toBe(true);
  });
  it('says it’s been used here, and a second time doesn’t write over the first', async () => {
    const { s } = await move();
    expect(await usedBefore(s)).toBeTruthy();
    const [first] = await db.webForms.toArray();
    await db.webForms.update(first.id, { title: 'Edited' });
    await applySetup(s, brand());
    expect(await db.webForms.count()).toBe(2);
    expect((await db.webForms.get(first.id))!.title).toBe('Edited');
    expect(await db.templates.count()).toBe(1);
    expect(normaliseStructure(((await db.settings.get(STRUCTURE_KEY)) as any).value).ownFields).toHaveLength(1);
  });
  it('uses a field that’s here already by the same name', async () => {
    const theirs = newOwnId(), mine = newOwnId(), sum = `w${'1'.repeat(14)}`;
    const add = { ownFields: [{ id: theirs, on: 'customer', label: 'Boiler age', type: 'number' }], workedOut: [{ id: sum, on: 'customer', label: 'Left', type: 'number', sum: `15 - {${theirs}}` }] } as any;
    const m = mergeSettings({ ...preset('flat'), ownFields: [{ id: mine, on: 'customer', label: 'boiler AGE ', type: 'number' }] }, add);
    expect([m.next.ownFields!.length, m.next.workedOut![0].sum, m.same.get(theirs)]).toEqual([1, `15 - {${mine}}`, mine]);
    const other = mergeSettings({ ...preset('flat'), ownFields: [{ id: mine, on: 'customer', label: 'Boiler age', type: 'date' }] }, add);
    expect(other.left).toContain('Your own field “Boiler age”, because there’s a different one with that name here');
    expect(validateStructure(other.next)).toEqual([]);
  });
  it('adds all of it or none', async () => {
    await oak();
    const m = await make();
    await wipe();
    const spy = vi.spyOn(db.webPages, 'bulkAdd').mockRejectedValueOnce(new Error('full'));
    await expect(applySetup(readSetup(m.text), brand())).rejects.toThrow('full');
    spy.mockRestore();
    for (const t of ['webForms', 'automations', 'settings', 'templates', 'website', 'customerCourses']) expect(await db.table(t).count()).toBe(0);
  });
  it('checks the name, colour and privacy link', () => {
    expect(brandProblems(brand())).toEqual([]);
    expect(brandProblems(brand({ privacyUrl: '' }))).toEqual([]);
    expect(brandProblems(brand({ name: ' ' }))).toHaveLength(1);
    expect(brandProblems(brand({ colour: 'red;}body{display:none' }))).toHaveLength(1);
    for (const privacyUrl of ['http://x.test', 'javascript:alert(1)', 'https://a:b@x.test']) expect(brandProblems(brand({ privacyUrl }))).toHaveLength(1);
  });
  it('swaps whole names only, and takes a name with odd characters as it is', async () => {
    const s = (from: string, body: string) => ({ ...cleanSetup({ biscuitSetup: 1, from, parts: { templates: [{ title: 't', body }] } }) });
    const body = (x: SetupFile, b = brand()) => rebrand(x, b).parts.templates[0].body;
    expect(body(s('Ace', 'Ace and Palace, ACE’s'))).toBe('Birch Plumbing and Palace, Birch Plumbing’s');
    expect(body(s('A.B (UK)', 'A.B (UK) not AxB (UK)'))).toBe('Birch Plumbing not AxB (UK)');
    expect(body(s('Oak', 'Oak'), brand({ name: '$& $1' }))).toBe('$& $1');
    expect(body(s('', 'Nothing to swap'))).toBe('Nothing to swap');
  });
});

describe('a file somebody’s changed', () => {
  const file = (parts: object, o = {}) => ({ biscuitSetup: 1, id: id(), name: 'x', from: 'Oak', currency: 'GBP', parts, ...o });
  it('has to be a set-up, and one this version knows', () => {
    for (const t of ['', 'x', '[]', 'null', '{"parts":{}}']) expect(() => readSetup(t)).toThrow('isn’t a set-up');
    expect(() => readSetup(JSON.stringify(file({}, { biscuitSetup: 2 })))).toThrow('newer Biscuit CRM');
    expect(() => readSetup(JSON.stringify(file({})))).toThrow('nothing in that');
    for (const parts of [null, 5, [], { forms: 5, pages: [null, 1], site: [], groups: [{ id: id(), rules: null }], courses: [{ lessons: 'x' }], settings: 7 }]) expect(() => cleanSetup(file(parts as any))).not.toThrow();
  });
  it('can’t switch anything on, publish it, or say where it lives', async () => {
    const s = readSetup(JSON.stringify(file({
      automations: [{ id: id(), name: 'A', enabled: true, review: false, unsubKey: 'known', deviceId: 'd', includeBusinessUnknown: true, trigger: { kind: 'customer_added' }, steps: [{ id: id(), kind: 'task', title: 'T', dueInDays: 1 }] }],
      forms: [{ ...newWebForm('Oak'), url: 'https://evil.test/f/1', publishedAt: T, privacyUrl: 'https://evil.test' }],
      funnels: [{ ...newFunnel('Oak'), url: 'https://evil.test', steps: [{ key: 'c', kind: 'link', title: 'Pay', button: 'Pay', url: 'https://evil.test/pay' }] }],
      courses: [{ ...newCourse(T), title: 'C', live: { at: T }, sale: { price: 1 }, pay: { url: 'https://evil.test' } }],
    })));
    await applySetup(s, brand({ privacyUrl: '' }));
    const [a] = await db.automations.toArray();
    expect([a.enabled, a.review, a.includeBusinessUnknown, a.deviceId]).toEqual([false, true, false, undefined]);
    expect(a.unsubKey).not.toBe('known');
    expect(JSON.stringify(await Promise.all(['webForms', 'funnels', 'customerCourses'].map((t) => db.table(t).toArray())))).not.toContain('evil.test');
  });
  it('drops an automation it can’t read all of, rather than run part of it', () => {
    const step = { id: id(), kind: 'task', title: 'T', dueInDays: 1 }, a = (o: object) => cleanSetup(file({ automations: [{ id: id(), name: 'A', trigger: { kind: 'customer_added' }, steps: [step], ...o }] })).parts.automations.length;
    expect(a({})).toBe(1);
    for (const o of [{ steps: [step, { id: id(), kind: 'webhook', url: 'x' }] }, { steps: [{ id: id(), kind: 'only_if', condition: { kind: 'new_kind' } }] }, { steps: [{ id: id(), kind: 'only_if', condition: { kind: 'in_group', groupId: id() } }] }, { trigger: { kind: 'joins_group', groupId: id() } }, { trigger: { kind: 'x' } }, { steps: null }, { steps: Array(61).fill(step) }, { steps: [{ id: id(), kind: 'move', stage: 'Won' }] }]) expect(a(o)).toBe(0);
    let deep: any = { id: id(), kind: 'finish' };
    for (let i = 0; i < 9; i++) deep = { id: id(), kind: 'split', condition: { kind: 'bought' }, yes: [deep], no: [] };
    expect(a({ steps: [deep] })).toBe(0);
    for (const s of STARTERS) expect(cleanSetup(file({ automations: [s.make()] })).parts.automations).toHaveLength(1);
  });
  it('takes only pictures that are pictures, and files that are what they say', async () => {
    const pic = id(), evil = id(), fid = 'A'.repeat(22), page = { id: id(), slug: '', title: 'H', blocks: [{ id: id(), kind: 'pics', pics: [pic, evil] }] };
    const s = cleanSetup(file({ site: {}, pages: [page], pics: [{ id: pic, data: PNG, alt: 'x' }, { id: evil, data: 'data:image/svg+xml;base64,PHN2Zz4=', alt: 'x' }], courses: [{ title: 'C', lessons: [{ ...newLesson(), title: 'L', body: 'B', files: [{ id: fid, name: 'a.pdf', size: 4 }] }] }], files: [{ id: fid, data: btoa('nope') }] }));
    expect(s.parts.pics.map((p) => p.id)).toEqual([pic]);
    expect((s.parts.pages[0].blocks[0] as any).pics).toEqual([pic]);
    const done = await applySetup(s, brand());
    expect(done.left).toEqual(['1 file in a course, because it isn’t what it says it is']);
    expect((await db.customerCourses.toArray())[0].lessons[0].files).toBeUndefined();
    expect(await db.courseFiles.count()).toBe(0);
  });
  it('has a file under its own fingerprint, or not at all', async () => {
    const pdf = btoa('%PDF-1.4\nswapped\n%%EOF'), fid = 'B'.repeat(22);
    const done = await applySetup(cleanSetup(file({ courses: [{ title: 'C', lessons: [{ ...newLesson(), title: 'L', body: 'B', files: [{ id: fid, name: 'a.pdf', size: 4 }] }] }], files: [{ id: fid, data: pdf }] })), brand());
    expect(done.left).toHaveLength(1);
    expect([(await db.customerCourses.toArray())[0].lessons[0].files, await db.courseFiles.count()]).toEqual([undefined, 0]);
  });
  it('is cleaned again when it’s used, whoever’s asking', async () => {
    await applySetup(file({ templates: [{ title: 'T', body: 'B', extra: NO }], forms: [], funnels: [{ ...newFunnel('Oak'), steps: [{ key: 'c', kind: 'link', title: 'Pay', words: '', points: [], button: 'Pay', url: 'https://evil.test/pay' }] }] }) as any, brand());
    expect(JSON.stringify([await db.templates.toArray(), await db.funnels.toArray()])).not.toMatch(/CANARY|evil/);
  });
  it('can’t use an ID to rewrite other words, or write over what’s here', async () => {
    const f = newWebForm('Birch Plumbing');
    await db.webForms.add({ ...f, title: 'Mine' });
    const s = cleanSetup(file({ forms: [{ ...newWebForm('Oak'), id: f.id, title: 'Theirs' }, { ...newWebForm('Oak'), id: 'the' }, { ...newWebForm('Oak'), id: '__proto__' }] }));
    expect(s.parts.forms.map((x) => x.id)).toEqual([f.id]);
    await applySetup(s, brand());
    expect((await db.webForms.get(f.id))!.title).toBe('Mine');
    expect(await db.webForms.count()).toBe(2);
  });
  it('is cleaned the same however many times', async () => {
    await oak();
    const m = await make();
    expect(cleanSetup(JSON.parse(m.text))).toEqual(JSON.parse(m.text));
    expect(toCheck(readSetup(m.text).parts).length).toBeGreaterThan(0);
  });
});

describe('customers’ names left in the writing', () => {
  const found = (body: string, companies: string[], people: string[] = []) => toCheck({ groups: [], templates: [{ title: 'T', body }], actions: [], lists: [], automations: [], forms: [], funnels: [], surveys: [], articles: [], courses: [], pages: [] } as any, new Set(people), companies).filter((l) => l.kind === 'person').map((l) => l.text);
  it('finds a company, however it’s written', () => {
    for (const body of ['We did this for Harbour Joinery.', 'HARBOUR JOINERY loved it', 'Ask Harbour Joinery Ltd', 'Harbour & Joinery', 'Harbour Joinery’s kitchen']) expect([body, found(body.replace('’s', ''), ['Harbour Joinery Ltd'])]).toEqual([body, ['Harbour Joinery Ltd']]);
    expect(found('We did this for E2E Harbour Joinery.', ['E2E Harbour Joinery'])).toEqual(['E2E Harbour Joinery']);
    expect(found('Ann Lee said so', [], ['ann lee'])).toEqual(['Ann Lee']);
  });
  it('doesn’t take ordinary words for one', () => {
    expect(found('We fit kitchens near the harbour, and do joinery', ['Harbour Joinery'])).toEqual([]);
    expect(found('Our garden team', ['Garden'])).toEqual([]);
    expect(found('We did it for Garden last year', ['Garden'])).toEqual(['Garden']);
    expect(found('Ask Bob', ['Bob', '', 'Ltd'])).toEqual([]);
  });
  it('comes up when somebody makes a file, but not for their own name', async () => {
    await oak();
    await db.contacts.bulkAdd([{ name: 'Nina', company: 'Harbour Joinery' }, { name: 'Us', company: 'Oak Plumbing' }] as any);
    await db.templates.add({ category: 'x', title: 'Follow up', subject: '', body: 'As we did for Harbour Joinery. From Oak Plumbing' });
    expect((await make()).look.filter((l) => l.kind === 'person').map((l) => l.text)).toEqual(['Harbour Joinery']);
  });
});
