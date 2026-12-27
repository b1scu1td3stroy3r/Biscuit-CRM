import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../packages/storage/src/db';
import { newSyncState, SyncEngine } from '../packages/storage/src/sync/engine';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';
import { ENTITY_LABELS, SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';
import { applyRemoteChanges, BridgeMeta, LocalTable, recordLocalChanges, Row } from '../packages/storage/src/sync/tableBridge';
import { addCustomerNote } from '../packages/storage/src/customerNotes';
import { actionProblem, answer, blank, cleanAction, cleanList, fill, findActions, namesIn, needsCustomer, parse, prepare, Question, QuickAction, QuickList, shortcutBefore, STARTERS, startAnswers, unknownNames, Value, Values, withStarters } from '../packages/storage/src/quickActions';
import { countUse, customerFacts, deleteAction, doThen, lastMonths, loadActions, loadLists, myFacts, newAction, newList, saveAction, saveList, usage } from '../packages/storage/src/quickActionStore';
import { draftTemplate, reword } from '../packages/storage/src/quickAi';
import { businessRecords, buildSnapshot } from '../packages/storage/src/driveBackup';
import { mailtoLink } from '../packages/storage/src/mailer';
import { pastedRows } from '../components/QuickActions';

const gbp = (money: number): Value => ({ money, currency: 'GBP' });
const t = (s: string, v: Values = {}) => fill(s, v).text;
const act = (p: Partial<QuickAction>): QuickAction => ({ ...newAction('team'), name: 'Test', shortcut: 'test', text: 'x', ...p });
const q = (p: Partial<Question>): Question => ({ id: 'q', label: 'Quantity', type: 'number', ...p });
const boss = { manages: true, name: 'Mia' }, staff = { manages: false, name: 'Sam' };

beforeEach(async () => { for (const x of db.tables) await x.clear(); });

describe('filling in a template', () => {
  it('puts values in, however the name is written', () => {
    const v = { first_name: 'Sam', deal_value: gbp(2450) };
    expect(t('Hi {{first name}}, {{ firstName }}, {{first_name}}: {{deal value}}', v)).toBe('Hi Sam, Sam, Sam: £2,450.00');
  });
  it('says what is missing instead of guessing', () => {
    const f = fill('Hi {{first name}}, about {{quote number}}', {});
    expect(f).toEqual({ text: 'Hi [first name], about [quote number]', missing: ['first_name', 'quote_number'], stops: [] });
    expect(fill('Hi {{first name | there}}', {})).toEqual({ text: 'Hi there', missing: [], stops: [] });
  });
  it('chooses what to say', () => {
    const s = '{{if deal value > 1000 and not late}}Big{{else if deal value > 100}}Middling{{else}}Small{{end}}';
    expect([t(s, { deal_value: gbp(1000.01) }), t(s, { deal_value: gbp(1000.01), late: true }), t(s, { deal_value: gbp(5) }), t(s)]).toEqual(['Big', 'Middling', 'Small', 'Small']);
    expect(t('{{if stage = "sales"}}yes{{end}}', { stage: 'Sales' })).toBe('yes');
    expect(t('{{if company contains "Ltd"}}yes{{end}}', { company: 'Jones LTD' })).toBe('yes');
  });
  it('leaves no gap where a line was only a condition', () => {
    expect(t('A\n{{if x}}\nB\n{{end}}\nC', { x: true })).toBe('A\nB\nC');
    expect(t('A\n{{if x}}\nB\n{{end}}\nC')).toBe('A\nC');
    expect(t('{{if x}}\n{{if y}}\nB\n{{end}}\n{{end}}\nC', { x: true, y: true })).toBe('B\nC');
    expect(t('A {{if x}}b{{end}} c\nD')).toBe('A  c\nD');
  });
  it('does sums with money, dates and percentages', () => {
    expect(t('{{quantity * price}}', { quantity: 3, price: gbp(19.99) })).toBe('£59.97');
    expect(t('{{total * 20%}} {{total / 4}} {{total / total}}', { total: gbp(80) })).toBe('£16.00 £20.00 1');
    expect(t('{{money(2 + 3 * (4 - 1))}}')).toBe('£11.00');
    expect(t('{{round(10 / 3, 1)}} {{max(2, 7, 5)}} {{-3 + 1}}')).toBe('3.3 7 -2');
    expect(t('{{1.005 * price}}', { price: gbp(1) })).toBe('£1.01');
    expect(t('{{today + 7}}', { today: { day: '2026-12-27' } })).toBe('3 January 2027');
    expect(t('{{days(a, b)}}', { a: { day: '2026-03-28' }, b: { day: '2026-03-30' } })).toBe('2'); // over the clocks changing
    expect(t('{{total}}', { total: { money: 12, currency: 'EUR' } })).toBe('€12.00');
  });
  it('explains what is wrong with one', () => {
    for (const [s, m] of [['{{if x}}a', /no \{\{end}}/], ['a{{end}}', /no \{\{if}}/], ['{{', /partner/], ['{{a +}}', /missing at the end/], ['{{}}', /empty/], ['{{wat(1)}}', /no “wat/], ['{{stop if x}}', /colon/], ['{{else}}', /no \{\{if}}/], ['{{a ; b}}', /can’t read/], ['{{(1}}', /“\)” missing/]] as const) expect(() => parse(s)).toThrow(m);
    expect(() => t('{{1 / 0}}')).toThrow(/divides by nothing/);
    expect(() => t('{{name * 2}}', { name: 'Sam' })).toThrow(/isn’t a number/);
    expect(() => t('{{a + b}}', { a: gbp(1), b: { money: 1, currency: 'EUR' } })).toThrow(/can’t go in one sum/);
  });
  it('can’t reach anything that isn’t a value', () => {
    for (const n of ['constructor', 'proto', '__proto__', 'to string', 'hasOwnProperty']) expect(fill(`{{${n}}}`, {}).missing).toHaveLength(1);
    expect(t('{{row.constructor | none}}', { row: { row: {}, first: 'x' } })).toBe('none');
    expect(() => parse(`{{${'('.repeat(100)}1${')'.repeat(100)}}}`)).toThrow(/brackets/);
  });
  it('doesn’t read what it puts in as a template', () => {
    expect(t('Hi {{first name}}', { first_name: '{{if x}}', x: true })).toBe('Hi {{if x}}');
  });
  it('makes a safe blank from any question', () => {
    expect([blank('Delivery date'), blank('Terms and conditions'), blank('If needed'), blank('Follow-up'), blank('2nd choice')]).toEqual(['{{delivery date}}', '{{terms_and_conditions}}', '{{if_needed}}', '{{follow_up}}', '{{n2nd_choice}}']);
    for (const l of ['Terms and conditions', 'If needed', 'Follow-up', '2nd choice', 'Address line 2', 'What’s said']) expect(unknownNames(act({ text: blank(l), questions: [q({ label: l, type: 'text' })] }))).toEqual([]);
  });
});

describe('questions, lists and rules', () => {
  const zones: QuickList = { id: 'z', name: 'Zones', columns: ['Area', 'Price', 'Days'], rows: [{ id: 'r1', cells: ['Warrington', '£7.50', '1'] }, { id: 'r2', cells: ['Wales', '£12', '3'] }], updatedAt: '' };
  it('uses the row that was picked', () => {
    const a = act({ text: 'Delivery to {{area}} is {{area.price * 2}} and takes {{area.days}} days.', questions: [q({ label: 'Area', type: 'list', listId: 'z' })] });
    expect(actionProblem(a, [zones])).toBeNull();
    expect(prepare(a, {}, { q: 'r2' }, {}, [zones]).text).toBe('Delivery to Wales is £24.00 and takes 3 days.');
    expect(actionProblem({ ...a, text: '{{area.colour}}' }, [zones])).toMatch(/no column called colour/);
  });
  it('checks answers', () => {
    const d = q({ min: 1, max: 20 });
    expect(answer(d, ' 12 ', [])).toBe(12);
    for (const [raw, m] of [['', /needs an answer/], ['lots', /isn’t a number/], ['0', /less than 1/], ['21', /more than 20/]] as const) expect(() => answer(d, raw, [])).toThrow(m);
    expect(() => answer(q({ type: 'date' }), '2026-02-30', [])).toThrow(/isn’t a date/);
    expect(answer(q({ type: 'money' }), '£1,250.50', [])).toEqual(gbp(1250.5));
    expect(answer(q({ optional: true }), '', [])).toBeUndefined();
  });
  it('stops when a rule says so, and gives gaps a hand-typed value', () => {
    const a = act({ text: '{{stop if discount > 20: Ask a manager first}}\n{{first name}}, {{discount}}% off {{deal value}}: {{deal value * (100 - discount)%}}', questions: [q({ id: 'd', label: 'Discount' })] });
    expect(prepare(a, {}, { d: '25' }, {}, []).stops).toEqual(['Ask a manager first']);
    const r = prepare(a, { first_name: 'Sam' }, { d: '10' }, { deal_value: '200' }, []);
    expect([r.text, r.missing, r.stops]).toEqual(['Sam, 10% off £200.00: £180.00', [], []]);
    // A question that isn't answered yet is that question's problem, not a gap to fill in twice.
    const none = prepare(a, {}, { d: '' }, {}, []);
    expect([none.missing, Object.keys(none.wrong)]).toEqual([['first_name', 'deal_value'], ['d']]);
  });
  it('won’t save one that can’t work', () => {
    const p = (x: Partial<QuickAction>) => actionProblem(act(x), []);
    expect(p({ shortcut: 'two words' })).toMatch(/no spaces/);
    expect(p({ text: '{{delivery day}}' })).toMatch(/Nothing fills in/);
    expect(p({ text: 'x', questions: [q({ label: 'First name' })] })).toMatch(/already fills in/);
    expect(p({ questions: [q({ label: 'and' })] })).toMatch(/can’t be the name/);
    expect(p({ text: ' ' })).toMatch(/what it should put in/);
    expect(actionProblem(act({}), [], [act({ name: 'Other' })])).toMatch(/already used by Other/);
  });
  it('comes with ones that all work', () => {
    for (const s of STARTERS) expect([s.shortcut, actionProblem(s, [], STARTERS)]).toEqual([s.shortcut, null]);
    expect(STARTERS.filter(needsCustomer).map((s) => s.shortcut)).toEqual(['followup', 'thanks', 'intro', 'chase', 'sorry']);
  });
});

describe('finding one as you type', () => {
  it('only counts a / that starts a word', () => {
    const at = (s: string) => shortcutBefore(s, s.length);
    expect(at('Hello /fol')).toEqual({ from: 6, word: 'fol' });
    expect(at('/')).toEqual({ from: 0, word: '' });
    expect(at('line\n/x')).toEqual({ from: 5, word: 'x' });
    for (const s of ['27/12', 'and/or', 'https://biscuitcrm', '/a b', 'a/']) expect(at(s)).toBeNull();
  });
  it('puts the exact one first, yours before the team’s, and never a suggestion', () => {
    const all = [act({ id: '1', shortcut: 'thanks', name: 'Team' }), act({ id: '2', shortcut: 'thanks', name: 'Mine', scope: 'mine' }), act({ id: '3', shortcut: 'than', name: 'Short' }), act({ id: '4', shortcut: 'thankful', suggestedBy: 'Sam' }), act({ id: '5', shortcut: 'x', name: 'Say thank you' })];
    expect(findActions(all, 'than').map((a) => a.id)).toEqual(['3', '2', '5']);
  });
});

describe('saving and sharing', () => {
  it('lets managers change the team’s, and others put one forward', async () => {
    await expect(saveAction({ ...STARTERS[0], text: 'Mine now' }, staff)).rejects.toThrow(/Only managers/);
    const a = act({ shortcut: 'refund' });
    await saveAction(a, staff);
    expect((await loadActions()).find((x) => x.id === a.id)!.suggestedBy).toBe('Sam');
    await expect(saveAction({ ...a, text: 'y' }, { manages: false, name: 'Alex' })).rejects.toThrow(/Only managers/);
    await saveAction({ ...a, text: 'better' }, staff);
    await saveAction({ ...a, suggestedBy: undefined }, boss);
    expect((await loadActions()).find((x) => x.id === a.id)!.suggestedBy).toBeUndefined();
  });
  it('keeps a changed starter changed, and a deleted one gone', async () => {
    await saveAction({ ...STARTERS[1], text: 'Ta' }, boss);
    expect((await loadActions()).filter((a) => a.shortcut === 'thanks').map((a) => a.text)).toEqual(['Ta']);
    await deleteAction(STARTERS[1]);
    expect((await loadActions()).some((a) => a.shortcut === 'thanks')).toBe(false);
    await saveAction(act({ shortcut: 'thanks' }), boss); // the word is free again
  });
  it('shares the team’s with a colleague and keeps yours here', async () => {
    const spec = SYNCED_TABLES.find((x) => x.table === 'quickActions')!, cloud = new MemoryCloud();
    expect(['quickActions', 'quickLists', 'quickUses'].every((x) => ENTITY_LABELS[SYNCED_TABLES.find((y) => y.table === x)!.entityType])).toBe(true);
    cloud.createSpace('co', 'Company', { mia: 'write', sam: 'write' });
    const dev = (user: string) => {
      const rows = new Map<string, Row>(), meta: BridgeMeta = { known: {} }, engine = new SyncEngine(new MemoryLogStore(cloud, user), newSyncState(`${user}-pc`, user));
      const table: LocalTable = { all: async () => [...rows.values()].map((r) => ({ ...r })), add: async (r) => void rows.set(r.id, r), update: async (k, c) => void rows.set(String(k), { ...rows.get(String(k)), ...c }), remove: async (k) => void rows.delete(String(k)) };
      return { rows, sync: async () => { await recordLocalChanges(engine, table, spec, 'co', meta); await engine.sync('co'); await applyRemoteChanges(engine, table, spec, 'co', meta); } };
    };
    const mia = dev('mia'), sam = dev('sam');
    mia.rows.set('t', { ...act({ id: 't', shortcut: 'team' }) }); mia.rows.set('m', { ...act({ id: 'm', shortcut: 'mine', scope: 'mine' }) });
    await mia.sync(); await sam.sync();
    expect([...sam.rows.keys()]).toEqual(['t']);
    expect(cleanAction(sam.rows.get('t'))).toMatchObject({ shortcut: 'team', scope: 'team' });
  });
  it('checks what a colleague’s computer sent', () => {
    expect(cleanAction({ id: 'x', shortcut: '<b>', text: 'x' })).toBeNull();
    expect(cleanAction(null)).toBeNull();
    const c = cleanAction({ id: 'x', shortcut: 'ok', text: 'x', questions: [{ id: 'q', label: 'A', type: 'evil' }, 7, { id: 'q', label: 'B', type: 'text', options: 'no' }], then: [{ kind: 'delete' }, { kind: 'task', text: 'T', days: 1e9 }], boxes: 'no' })!;
    expect([c.questions.map((x) => x.label), c.then, c.boxes]).toEqual([['B'], [{ id: '', kind: 'task', text: 'T', days: 365 }], []]);
    expect(withStarters([{ junk: 1 }]).length).toBe(STARTERS.length);
    expect(cleanList({ id: 'l', name: 'L', columns: ['A', 'B'], rows: [{ id: 'r', cells: ['1', 2, 'extra'] }] })!.rows[0].cells).toEqual(['1', '']);
  });
  it('makes a list from cells copied out of a spreadsheet', async () => {
    expect(pastedRows('Area\tPrice\r\nWarrington\t£7.50\r\n"Two\nlines, ""quoted"""\t£1\r\n')).toEqual([['Area', 'Price'], ['Warrington', '£7.50'], ['Two\nlines, "quoted"', '£1']]);
    const l = { ...newList(), name: 'Areas', columns: ['Area', 'area'] };
    await expect(saveList(l)).rejects.toThrow(/same name/);
    await saveList({ ...l, columns: ['Area', 'Price'], rows: [{ id: 'a', cells: ['Wales', ' £2 '] }, { id: 'b', cells: ['', ''] }] });
    expect((await loadLists())[0].rows).toEqual([{ id: 'a', cells: ['Wales', '£2'] }]);
  });
});

describe('customers', () => {
  const add = (p = {}) => db.contacts.add({ name: 'Sam Jones', company: 'Jones Joinery', email: 'sam@example.com', accountNumber: 'ACC-1', stage: 'Sales', dealValue: 2450, ...p } as any) as Promise<number>;
  const inv = (id: string, contactId: number, dueDate: string, price: number, p = {}) => ({ id, number: id, contactId, customerName: 'x', customerEmail: '', termsDays: 30, currency: 'GBP', fxRate: 1, lines: [{ description: 'x', quantity: 1, unitPrice: price, vatCode: 'standard' }], status: 'sent', payments: [], reminders: [], dueDate, createdAt: '', updatedAt: '', ...p }) as any;
  it('knows their details, latest quote and oldest unpaid invoice', async () => {
    const id = await add(), other = await add({ name: 'Other' });
    await db.quotes.bulkAdd([{ id: 'a', number: 'Q-1', contactId: id, status: 'sent', sentAt: '2026-11-01T09:00:00Z', createdAt: '', validUntil: '2026-12-01', depositPct: 0, lines: [] }, { id: 'b', number: 'Q-2', contactId: id, status: 'sent', sentAt: '2026-12-01T09:00:00Z', createdAt: '', validUntil: '2027-01-01', depositPct: 0, lines: [{ description: 'x', quantity: 2, unitPrice: 50, discountPct: 0, vatCode: 'standard' }] }, { id: 'c', number: 'Q-3', contactId: id, status: 'draft', createdAt: '2026-12-20', validUntil: '', depositPct: 0, lines: [] }] as any);
    await db.invoices.bulkAdd([inv('INV-2', id, '2026-12-20', 100), inv('INV-1', id, '2026-12-17', 100, { payments: [{ id: 'p', date: '', amount: 20, amountGBP: 20, method: '' }] }), inv('INV-0', other, '2026-01-01', 9), inv('INV-P', id, '2026-01-01', 10, { status: 'paid' })]);
    const f = await customerFacts(id, true, '2026-12-27');
    expect(f).toMatchObject({ first_name: 'Sam', customer: 'Jones Joinery', deal_value: gbp(2450), quote_number: 'Q-2', quote_total: gbp(120), invoice_number: 'INV-1', invoice_owed: gbp(100), days_overdue: 10 });
    expect(await customerFacts(id, false, '2026-12-27')).not.toHaveProperty('invoice_number');
    const r = prepare(STARTERS.find((s) => s.shortcut === 'chase')!, { ...f, ...(await myFacts({ name: 'Mia Lee' }, '2026-12-27')) }, {}, {}, []);
    expect(r.missing).toEqual([]);
    expect(r.text).toContain('Invoice INV-1 was due on 17 December 2026, and £100.00 is still to pay.');
  });
  it('adds the note and the task', async () => {
    const id = await add();
    expect(await doThen([{ id: '1', kind: 'note', text: 'Followed up.' }, { id: '2', kind: 'task', text: 'Call them', days: 3 }], id, { name: 'Mia', department: 'Sales' }, '2026-12-30')).toEqual(['note added', 'task added for 2 January']);
    expect((await db.contacts.get(id))!.internalNotes).toMatch(/\[NOTE .*]: Followed up\.$/);
    expect(await db.tasks.toArray()).toMatchObject([{ title: 'Call them', dueDate: '2027-01-02', assignee: 'Mia', status: 'Backlog' }]);
  });
  it('never writes over a note someone has just added', async () => {
    const id = await add({ internalNotes: 'Old' });
    await Promise.all(['one', 'two', 'three'].map((n) => addCustomerNote(id, n)));
    const notes = (await db.contacts.get(id))!.internalNotes!;
    for (const n of ['Old', 'one', 'two', 'three']) expect(notes).toContain(n);
    await expect(addCustomerNote(id, '  ')).rejects.toThrow(/Write something/);
    await expect(addCustomerNote(999, 'x')).rejects.toThrow(/isn’t here/);
  });
});

it('an address can’t slip in another recipient', () => {
  const link = mailtoLink({ to: ['x?bcc=spy@example.com', 'sam+a@example.com'], subject: 'Hi & bye', text: 'a?b' });
  expect(link).toBe('mailto:x%3Fbcc%3Dspy@example.com,sam%2Ba@example.com?subject=Hi%20%26%20bye&body=a%3Fb');
  expect(new URL(link).searchParams.has('bcc')).toBe(false);
});

describe('counting', () => {
  it('counts uses by month, with nobody’s name', async () => {
    const [a, b] = STARTERS;
    for (const w of ['uses', 'uses', 'emails', 'rewritten'] as const) await countUse(a, w, '2026-12-27');
    await countUse(a, 'uses', '2026-08-01');
    await countUse({ id: 'm', scope: 'mine' }, 'uses', '2026-12-27');
    const rows = await db.quickUses.toArray();
    expect(rows.every((r) => !JSON.stringify(r).match(/name|Mia|Sam/i))).toBe(true);
    expect(rows.find((r) => r.actionId === 'm')!.mine).toBe(true);
    const u = usage([a, b], rows, lastMonths(3, '2026-12-27'));
    expect(u.map((x) => [x.action.shortcut, x.uses, x.emails, x.rewritten])).toEqual([[a.shortcut, 2, 1, 1], [b.shortcut, 0, 0, 0]]);
    expect(lastMonths(3, '2027-01-31')).toEqual(['2027-01', '2026-12', '2026-11']);
    expect(businessRecords(await buildSnapshot())).toBe(0);
  });
});

describe('the browser’s own AI', () => {
  const ai = (reply: string) => vi.stubGlobal('LanguageModel', { availability: async () => 'available', create: async () => ({ prompt: async () => reply, destroy() {} }) });
  it('drafts one, and asks for what Biscuit can’t know', async () => {
    ai(JSON.stringify({ subject: 'Ready, {{first name}}', text: 'Hi {{ first name }}, collect it on {{collection-day}} from {{my business}}.' }));
    expect(await draftTemplate('ready to collect')).toEqual({ subject: 'Ready, {{first name}}', text: 'Hi {{first name}}, collect it on {{collection_day}} from {{my business}}.', ask: ['collection day'] });
    ai('nonsense');
    await expect(draftTemplate('x')).rejects.toThrow(/didn’t answer/);
    vi.unstubAllGlobals();
  });
  it('won’t take a rewording that changes a figure or loses a blank', async () => {
    ai('Hello {{first name}}, that’s £250.');
    expect(await reword('Hi {{first name}}, it is £250', 'Tidy')).toBe('Hello {{first name}}, that’s £250.');
    await expect(reword('Hi {{first name}}, it is £240', 'Tidy')).rejects.toThrow(/kept your wording/);
    await expect(reword('Hi {{full name}}, it is £250', 'Tidy')).rejects.toThrow(/kept your wording/);
    vi.unstubAllGlobals();
  });
});
