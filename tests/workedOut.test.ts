import { describe, expect, it } from 'vitest';
import type { OwnField } from '../packages/storage/src/ownFields';
import { cleanWorked, newWorkedId, sumProblem, toSaved, toTyped, WORKED_ID, workedProblem, worker, WorkedOut, WorkedType } from '../packages/storage/src/workedOut';
import { cleanScoring, LeadScoring, POINTS, scoringProblem } from '../packages/storage/src/leadScoring';
import { scoreLead } from '../packages/storage/src/leadScore';
import { groupFinder, groupProblems } from '../packages/storage/src/customerGroups';
import { scoreFields } from '../packages/storage/src/leadScoring';
import { normaliseStructure, preset, validateStructure } from '../packages/storage/src/businessStructure';

const T = '2026-12-28', NOW = Date.parse(`${T}T12:00:00Z`);
const id = (n: number) => `o${String(n).padStart(10, '0')}`, wid = (n: number) => `w${String(n).padStart(10, '0')}`;
const f = (n: number, label: string, type: OwnField['type'], p: Partial<OwnField> = {}): OwnField => ({ id: id(n), on: 'customer', label, type, ...p });
const OWN = [f(1, 'Width', 'number'), f(2, 'Height', 'number'), f(3, 'Renewal date', 'date'), f(4, 'Size', 'choice', { options: [{ id: id(41), label: 'Small' }, { id: id(42), label: 'Large' }] }), f(5, 'Trade', 'tick'), f(6, 'Notes', 'text'), f(7, 'Fee', 'money')];
const REC: any = { id: 1, name: 'Pat', email: 'p@example.com', stage: 'Lead', dealValue: 1000, createdAt: '2026-12-01T10:00:00Z', customFields: { [id(1)]: 2.5, [id(2)]: 4, [id(3)]: '2027-01-31', [id(4)]: id(42), [id(7)]: 0.1 } };
const w = (text: string, type: WorkedType = 'number', n = 1, others: WorkedOut[] = [], own = OWN): WorkedOut => { const x: WorkedOut = { id: wid(n), on: 'customer', label: `Sum ${n}`, type, sum: '' }; x.sum = toSaved(text, 'customer', { own, worked: [...others, x] }); return x; };
const run = (text: string, type: WorkedType = 'number', rec = REC) => { const x = w(text, type), book = { own: OWN, worked: [x] }; expect(sumProblem(x, book), text).toBeNull(); const a = worker('customer', rec, book, T)(x.id); return 'v' in a ? a.v : a; };
const wrong = (text: string, type: WorkedType = 'number') => { const x = w(text, type); return sumProblem(x, { own: OWN, worked: [x] }); };

describe('working things out', () => {
  it.each<[string, WorkedType, unknown]>([
    ['[Width] * [Height]', 'number', 10], ['[width]×[HEIGHT] ÷ 4', 'number', 2.5], ['2 + 3 * 4', 'number', 14], ['(2 + 3) * 4', 'number', 20], ['10 - 2 - 3', 'number', 5], ['100 / 10 / 5', 'number', 2], ['-2 * -3', 'number', 6], ['5 - -2', 'number', 7],
    ['[Deal value] * 5%', 'money', 50], ['£100 + 20', 'money', 120], ['[Fee] + 0.2', 'number', 0.3], ['1.005 * 100', 'money', 100.5], ['10 / 3', 'money', 3.33],
    ['[Renewal date] - today', 'number', 34], ['today + 30', 'date', '2027-01-27'], ['[Renewal date] - 31', 'date', '2026-12-31'], ['addmonths([Renewal date], 1)', 'date', '2027-02-28'], ['addmonths([Renewal date], -11)', 'date', '2026-02-28'], ['addmonths([Renewal date], 13)', 'date', '2028-02-29'], ['today - [Date added]', 'number', 27],
    ['if([Size] = "large", 200, 120)', 'money', 200], ['if([Size] = “Small”, 200, 120)', 'money', 120], ['if([Trade], "Yes", "No")', 'text', 'No'], ['not [Trade] and [Width] > 2', 'tick', true], ['[Width] >= 2.5 or 1 > 2', 'tick', true], ['0.1 + 0.2 = 0.3', 'tick', true], ['[Size] <> "Small"', 'tick', true], ['[Renewal date] < today', 'tick', false],
    ['round(2.345, 2)', 'number', 2.35], ['round(-2.5)', 'number', -3], ['roundup(2.01)', 'number', 3], ['rounddown(2.99)', 'number', 2], ['roundup(-2.5)', 'number', -2], ['rounddown(-2.5)', 'number', -3], ['roundup(1.1 * 10)', 'number', 11], ['min(3, 1, 2)', 'number', 1], ['max([Width], 9)', 'number', 9],
  ])('%s', (text, type, out) => { expect(run(text, type)).toEqual(out); });

  it('waits for what’s missing, and says which', () => {
    const bare = { ...REC, customFields: {}, dealValue: undefined };
    expect(run('[Width] * [Height]', 'number', bare)).toEqual({ why: 'Waiting for Width' });
    expect(run('[Deal value] * 2', 'number', bare)).toEqual({ why: 'Waiting for Deal value' });
    expect(run('ifempty([Width], 1) + 1', 'number', bare)).toBe(2);
    expect(run('ifempty([Size], "Not said")', 'text', bare)).toBe('Not said');
    expect(run('if([Trade], [Width], 7)', 'number', bare)).toBe(7);
    expect(run('1 / ([Width] - 2.5)')).toEqual({ why: 'It would divide by nought' });
    expect(run('if([Width] > 5, 1, nothing)')).toEqual({ why: 'Nothing to show' });
    expect(run('today + 99999999', 'date')).toEqual({ why: 'That date is too far away' });
    expect(run('999999999999 * 999999999999')).toEqual({ why: 'That number is too big' });
  });

  it('says what’s wrong in words', () => {
    for (const [text, says, type] of [
      ['', /Write a formula/], ['[Widht] * 2', /no field here called Widht/], ['[Width', /closing \]/], ['Width * 2', /doesn’t know “width”.*square brackets/], ['[Width] *', /missing at the end/], ['([Width]', /bracket isn’t closed/], ['[Width])', /bracket too many/], ['* 2', /missing before “\*”/], ['[Width] [Height]', /missing before “the next field”/],
      ['[Size] + 1', /can’t add words/], ['[Renewal date] + [Renewal date]', /can’t add a date/], ['[Renewal date] * 2', /multiply a date/], ['if([Width], 1, 2)', /first part of if needs yes or no, not a number/], ['if([Trade], 1, "x")', /same kind/], ['[Size] = "Huge"', /“Huge” isn’t one of the choices for Size/, 'tick'], ['[Size] > "Small"', /only be compared with = or <>/, 'tick'],
      ['1 < 2 < 3', /two things at a time/, 'tick'], ['round(1, 2, 3)', /1 to 2 things/], ['if(1 = 1, 2)', /needs 3 things/], ['"abc', /closing quote/], ['1 ; 2', /can’t read “; 2”/], ['today', /gives a date, so change what it’s shown as/], ['nothing', /never gives an answer/], ['constructor(1)', /doesn’t know/], ['alert(1)', /doesn’t know/],
    ] as [string, RegExp, WorkedType?][]) expect(wrong(text, type), text).toMatch(says);
    expect(wrong('('.repeat(60) + '1' + ')'.repeat(60))).toMatch(/too many brackets/);
    expect(wrong('1+'.repeat(260) + '1')).toMatch(/Keep it to 500/);
    expect(wrong('-'.repeat(400) + '1')).toBeNull();
  });

  it('keeps going when a field is renamed, and never touches words in quotes', () => {
    const x = w('if([Size] = "Large", "[Width]", "{o0000000001}")', 'text'), book = { own: OWN, worked: [x] };
    expect(x.sum).toBe(`if({${id(4)}} = "Large", "[Width]", "{o0000000001}")`);
    const renamed = { ...book, own: OWN.map((o) => (o.id === id(4) ? { ...o, label: 'Van [size]' } : o)) };
    expect(toTyped(x.sum, 'customer', renamed)).toBe('if([Van size] = "Large", "[Width]", "{o0000000001}")');
    expect(toSaved(toTyped(x.sum, 'customer', renamed), 'customer', renamed)).toBe(x.sum);
    expect(worker('customer', REC, renamed, T)(x.id)).toEqual({ v: '[Width]' });
    expect(sumProblem(x, { ...book, own: OWN.map((o) => (o.id === id(4) ? { ...o, options: [{ id: id(41), label: 'Small' }, { id: id(42), label: 'Big' }] } : o)) })).toMatch(/isn’t one of the choices/);
  });

  it('lets one use another, but not in a circle', () => {
    const a = w('[Width] * [Height]', 'number', 1), b = w('[Sum 1] * 2', 'number', 2, [a]);
    expect(worker('customer', REC, { own: OWN, worked: [a, b] }, T)(b.id)).toEqual({ v: 20 });
    const c = { ...a, sum: `{${b.id}} + 1` };
    expect(workedProblem([c, b], OWN)).toMatch(/round in a circle/);
    expect(worker('customer', REC, { own: OWN, worked: [c, b] }, T)(b.id)).toHaveProperty('why');
  });
  it('works each out once, however tangled a colleague’s set-up is', () => {
    const chain: WorkedOut[] = Array.from({ length: 20 }, (_, i) => ({ id: wid(i + 1), on: 'customer', label: `C${i}`, type: 'number', sum: i ? Array(20).fill(`{${wid(i)}}`).join('*0+') : '1' }));
    const t = performance.now();
    expect(worker('customer', REC, { own: OWN, worked: chain }, T)(wid(20))).toEqual({ v: 1 });
    expect(performance.now() - t).toBeLessThan(500);
  });

  it('gives nothing away from a locked field or a hidden cost', () => {
    const x = w('[Width] * 2'), without = { own: OWN.filter((o) => o.id !== id(1)), worked: [x] };
    expect(worker('customer', REC, without, T)(x.id)).toEqual({ why: 'It uses a field that’s been taken away or locked' });
    const m: WorkedOut = { id: wid(9), on: 'stock', label: 'Margin', type: 'money', sum: '{price} - {cost}' }, book = { own: [], worked: [m] };
    expect(worker('stock', { unitPrice: 10, unitCost: 4 }, book, T)(m.id)).toEqual({ v: 6 });
    expect(worker('stock', { unitPrice: 10 }, book, T)(m.id)).toEqual({ why: 'Waiting for Cost price' });
  });

  it('cleans up what comes from elsewhere, and checks the set-up', () => {
    expect(newWorkedId()).toMatch(WORKED_ID);
    const ok = w('1 + 1');
    expect(cleanWorked([ok, ok, null, 5, { ...ok, id: 'o0000000001' }, { ...ok, id: wid(3), on: 'constructor' }, { ...ok, id: wid(4), type: ['money'] }, { ...ok, id: wid(5), sum: { a: 1 } }])).toEqual([ok, { ...ok, id: wid(5), sum: '' }]);
    expect(cleanWorked('x')).toEqual([]);
    const s = { ...preset('flat'), ownFields: OWN, workedOut: [ok] };
    expect(validateStructure(s)).toEqual([]);
    expect(normaliseStructure(JSON.parse(JSON.stringify(s))).workedOut).toEqual([ok]);
    expect(validateStructure({ ...s, workedOut: [{ ...ok, label: 'width' }] }).join()).toMatch(/two fields are called width/);
    expect(validateStructure({ ...s, workedOut: [{ ...ok, label: '' }] }).join()).toMatch(/give each one a name/);
  });
});

describe('your own scoring', () => {
  const area = w('[Width] * [Height]'), score = (scoring?: LeadScoring, c: object = {}, own: object = {}) => scoreLead({ ...REC, ...c }, { calls: [], quotes: [], invoices: [], ...own, scoring: { own: OWN, worked: [area], scoring } } as any, NOW);
  it('is Biscuit’s until something’s changed', () => {
    const plain = scoreLead(REC, { calls: [], quotes: [], invoices: [] }, NOW);
    expect(score()).toEqual(plain);
    expect(plain.score).toBe(30);
  });
  it('uses your points, start and warm', () => {
    expect(score({ points: { dealValue: 20 } })).toMatchObject({ score: 45, band: 'warm' });
    expect(score({ points: { dealValue: 0 } }).reasons).toEqual([]);
    expect(score({ start: 40 })).toMatchObject({ score: 45, band: 'warm' });
    expect(score({ warm: 30 }).band).toBe('warm');
  });
  it('adds rules about your fields and formulas, and shows why', () => {
    const rules: LeadScoring['rules'] = [{ id: 'a', test: { field: id(4), op: 'choice', is: true, value: id(42) }, points: 15 }, { id: 'b', test: { field: area.id, op: 'least', is: true, value: 11 }, points: 50 }, { id: 'c', add: area.id }, { id: 'd', test: { field: id(6), op: 'filled', is: false }, points: -3 }, { id: 'e', test: { field: id(5), op: 'filled', is: false }, points: 1 }];
    const s = score({ rules });
    expect(s.score).toBe(25 + 5 + 15 + 10 - 3 + 1);
    expect(s.reasons.map((r) => r.text)).toEqual(['Size: Large', 'Sum 1: 10', 'Has a deal value recorded', 'Notes is empty', 'Trade: No']);
  });
  it('can’t make anyone hot, and one huge number can’t swamp the rest', () => {
    expect(score({ rules: [{ id: 'a', test: { field: id(4), op: 'filled', is: true }, points: 100 }] })).toMatchObject({ score: 90, band: 'warm' });
    expect(score({ rules: [{ id: 'a', add: id(1) }] }, { customFields: { [id(1)]: 1e9 } }).reasons[0].points).toBe(50);
    expect(score({ points: { dealValue: -100 } }, { saidYesAt: '2026-12-27T00:00:00Z' })).toMatchObject({ score: 95, band: 'hot' });
  });
  it('ignores a rule about a locked field', () => {
    const book = { own: [], worked: [], scoring: { rules: [{ id: 'a', test: { field: id(4), op: 'filled' as const, is: true }, points: 15 }] } };
    expect(scoreLead(REC, { calls: [], quotes: [], invoices: [], scoring: book }, NOW).score).toBe(30);
    expect(scoringProblem(book.scoring, book)).toMatch(/taken away or locked/);
  });
  it('cleans and checks what it’s given', () => {
    expect(cleanScoring({ start: 25, warm: 35, points: { spoke: POINTS.spoke[0] }, rules: [] })).toBeUndefined();
    expect(cleanScoring({ start: 'x', points: { spoke: 1.5, constructor: 5, rang: 30 }, rules: [null, { id: 'a' }, { id: 'b', test: { field: 'x', op: 'toString', is: true }, points: 1 }] })).toEqual({ points: { rang: 30 } });
    expect(scoringProblem({ start: NaN }, { own: OWN, worked: [] })).toMatch(/starts on/);
    expect(scoringProblem({ rules: [{ id: 'a', add: id(6) }] }, { own: OWN, worked: [] })).toMatch(/Only a number/);
    expect(scoringProblem({ rules: [{ id: 'a', test: { field: id(5), op: 'filled', is: true }, points: 0 }] }, { own: OWN, worked: [] })).toMatch(/not 0/);
  });
  it('works in customer groups, by formula and by score', () => {
    const scoring = { own: OWN, worked: [area], scoring: { start: 60 } }, fields = scoreFields(scoring);
    const g = (rule: any) => ({ name: 'G', match: 'all' as const, rules: [rule] }), find = groupFinder([REC, { ...REC, id: 2, customFields: {} }], { calls: [], quotes: [], invoices: [], invites: [], responses: [], fields, scoring }, NOW);
    const big = g({ kind: 'own', field: area.id, op: 'least', is: true, value: 10 });
    expect(groupProblems(big, fields)).toEqual([]);
    expect(find(big).map((c) => c.id)).toEqual([1]);
    expect(find(g({ kind: 'own', field: area.id, op: 'filled', is: false })).map((c) => c.id)).toEqual([2]);
    expect(find(g({ kind: 'score', band: 'warm' }))).toHaveLength(2);
    expect(groupProblems(big, OWN).join()).toMatch(/taken away or locked/);
  });
});
