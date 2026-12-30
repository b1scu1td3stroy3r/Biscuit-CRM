import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { addAfter, BOX, checkDue, cleanSteps, deleteProcess, drawProcess, goesBack, newSteps, processFacts, processProblems, removeStep, saveProcess, Step, stillRight, wrapWords } from '../packages/storage/src/processes';

const s = (id: string, next: string[] | Record<string, string>, o: Partial<Step> = {}): Step => ({ id, kind: Array.isArray(next) ? (next.length ? 'do' : 'end') : 'choice', text: id, who: 'Sales', next: Array.isArray(next) ? next.map((to) => ({ to })) : Object.entries(next).map(([when, to]) => ({ when, to })), ...o });
/** Take it, is it right? No: mend it and look again. Yes: send. */
const loop = [s('take', ['check'], { minutes: 10 }), s('check', { Yes: 'send', No: 'mend' }, { who: 'Stores', minutes: 5 }), s('mend', ['check'], { who: 'Workshop', minutes: 60, waitHours: 2 }), s('send', ['end'], { who: 'stores', minutes: 15, waitHours: 24 }), s('end', [], { who: '' })];

describe('what’s wrong with one', () => {
  it('finds nothing wrong with a good one, going back included', () => { expect(processProblems('Order', loop)).toEqual([]); });
  it('says exactly what', () => {
    const bad = (x: Step[]) => processProblems('Order', x).join(' ');
    expect(processProblems(' ', [])).toEqual(['Give it a name.', 'Add at least two steps.']);
    expect(bad([s('a', ['b']), s('b', ['a'])])).toMatch(/Nothing finishes it/);
    expect(bad([s('a', ['b']), s('b', []), s('c', ['b'])])).toBe('Nothing leads to “c”.');
    expect(bad([s('a', ['b']), s('b', [], { kind: 'do' }), s('c', [])])).toMatch(/“b” goes nowhere.*Nothing leads to “c”/);
    expect(bad([s('a', { Yes: 'b' }), s('b', [])])).toMatch(/two ways/);
    expect(bad([s('a', { Yes: 'b', '': 'b' }), s('b', [])])).toMatch(/an answer for each/);
    expect(bad([s('a', { yes: 'b', Yes: 'b' }), s('b', [])])).toMatch(/same answer twice/);
    expect(bad([s('a', ['b'], { text: '', who: '' }), s('b', [])])).toBe('Step 1 doesn’t say what happens. Step 1 doesn’t say who does it.');
    expect(bad([s('a', { x: 'b', y: 'e' }), s('b', ['c']), s('c', ['b']), s('e', [])])).toBe('“b” never gets to an end. “c” never gets to an end.');
  });
});

describe('how long it takes', () => {
  it('is the quickest and slowest way, once round', () => {
    expect(processFacts(loop)).toEqual({ quickest: 10 + 5 + 15 + 1440, slowest: 10 + 5 + 15 + 1440, waiting: 1440, blank: 0, handovers: 1, back: true });
    const fork = [s('a', { Yes: 'b', No: 'e' }, { minutes: 5 }), s('b', ['e'], { who: 'Ops', waitHours: 1 }), s('e', [])];
    expect(processFacts(fork)).toEqual({ quickest: 5, slowest: 65, waiting: 60, blank: 1, handovers: 1, back: false });
    expect(processFacts([])).toMatchObject({ slowest: 0 });
  });
  it('knows which ways go back', () => { expect([...goesBack(loop)]).toEqual(['mend:0']); expect([...goesBack([s('a', ['a'])])]).toEqual(['a:0']); });
});

describe('the drawing', () => {
  const hit = (d: ReturnType<typeof drawProcess>) => { const out: string[] = []; for (const l of d.lines) for (let i = 1; i < l.points.length; i++) { const [[x1, y1], [x2, y2]] = [l.points[i - 1], l.points[i]]; for (const b of d.boxes) if (Math.max(x1, x2) > b.x + 1 && Math.min(x1, x2) < b.x + BOX.w - 1 && Math.max(y1, y2) > b.y + 1 && Math.min(y1, y2) < b.y + BOX.h - 1) out.push(`${l.from}>${l.to} over ${b.step.id}`); } return out; };
  it('has a row for each, in order, with nothing on top of anything', () => {
    const d = drawProcess(loop);
    expect(d.lanes.map((l) => l.who)).toEqual(['Sales', 'Stores', 'Workshop']);
    expect(d.boxes.map((b) => [b.n, b.step.id])).toEqual([[1, 'take'], [2, 'check'], [3, 'mend'], [4, 'send'], [5, 'end']]);
    expect(d.lines.filter((l) => l.back).map((l) => l.from)).toEqual(['mend']);
    expect(hit(d)).toEqual([]);
  });
  it('never runs a line through a box, however tangled', () => {
    let seed = 7; const r = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    for (let t = 0; t < 300; t++) {
      const n = 3 + r(12), ids = [...Array(n)].map((_, i) => `s${i}`), steps = ids.map((id, i) => (i === n - 1 ? s(id, []) : r(3) ? s(id, [ids[r(n)]], { who: `W${r(4)}` }) : s(id, { a: ids[r(n)], b: ids[r(n)], c: ids[i + 1] }, { who: `W${r(4)}` })));
      const d = drawProcess(steps), at = new Set(d.boxes.map((b) => `${b.x},${b.y}`));
      expect(at.size).toBe(n); expect(hit(d)).toEqual([]);
      for (const l of d.lines) for (const [x, y] of l.points) expect(x >= 0 && y >= 0 && x <= d.w && y <= d.h).toBe(true);
      expect(processFacts(steps).slowest).toBeGreaterThanOrEqual(0); processProblems('x', steps);
    }
  });
  it('fits the words in', () => { expect(wrapWords('Ring the customer to say it’s ready', 12, 2)).toEqual(['Ring the', 'customer to…']); expect(wrapWords('x'.repeat(30), 12, 3).map((l) => l.length)).toEqual([12, 12, 6]); expect(wrapWords('', 9, 2)).toEqual([]); });
});

describe('changing the steps', () => {
  it('joins up a new one, and what’s left after taking one out', () => {
    const [a, b] = newSteps(), r = addAfter([a, b], a.id), m = r.steps[1];
    expect([r.steps[0].next[0].to, m.next[0].to, r.added]).toEqual([m.id, b.id, m.id]);
    expect(removeStep(r.steps, m.id)).toEqual([a, b]);
    expect(addAfter([a, b], b.id).steps).toHaveLength(2);
    // Taking out what goes back to a step never makes it point at itself.
    expect(removeStep([s('a', ['b']), s('b', ['a'])], 'b')[0].next).toEqual([]);
  });
  it('keeps only what belongs', () => {
    expect(cleanSteps([s('a', { Yes: 'b', No: 'gone' }, { minutes: -5, waitHours: NaN, text: '  Two   words ' }), { ...s('b', []), next: [{ to: 'a' }] }])).toEqual([{ id: 'a', kind: 'choice', text: 'Two words', who: 'Sales', next: [{ to: 'b', when: 'Yes' }] }, { id: 'b', kind: 'end', text: 'b', who: 'Sales', next: [] }]);
  });
});

describe('keeping them', () => {
  const p = (id: number, tier: string) => ({ id, name: `P${id}`, tier, department: 'Sales' }) as unknown as EmployeeProfile, lead = p(1, 'Team Leader'), ann = p(2, 'Staff'), bob = p(3, 'Staff');
  beforeEach(async () => { await db.processes.clear(); await db.employees.clear(); await db.employees.bulkAdd([lead, ann, bob]); });
  it('is for team leaders and whoever looks after it, and never writes over somebody', async () => {
    const x = await saveProcess(lead, { name: 'Order', steps: loop, ownerId: 2 });
    await expect(saveProcess(ann, { name: 'Mine', steps: loop })).rejects.toThrow(/team leader/);
    await expect(saveProcess(bob, { name: 'Order', steps: loop }, x.id, x.updatedAt)).rejects.toThrow(/looks after/);
    const y = await saveProcess(ann, { name: 'Order 2', steps: loop, ownerId: 2 }, x.id, x.updatedAt);
    await expect(saveProcess(lead, { name: 'Order 3', steps: loop }, x.id, x.updatedAt)).rejects.toThrow('P2 changed this since');
    expect(y.updatedAt > x.updatedAt).toBe(true);
    await expect(deleteProcess(bob, x.id)).rejects.toThrow(); await deleteProcess(ann, x.id);
    await expect(saveProcess(lead, { name: 'Order', steps: loop }, x.id, y.updatedAt)).rejects.toThrow(/deleted/);
  });
  it('says when to check it again', async () => {
    expect([checkDue({ everyMonths: 1, createdAt: '2026-01-31T10:00:00Z' }), checkDue({ everyMonths: 12, createdAt: '2020-01-01T', checkedOn: '2026-12-30' }), checkDue({ createdAt: '2026-01-31T' })]).toEqual(['2026-02-28', '2027-12-30', null]);
    const x = await saveProcess(lead, { name: 'Order', steps: loop, everyMonths: 6 });
    await expect(stillRight(ann, x.id, '2026-12-30')).rejects.toThrow(); await stillRight(lead, x.id, '2026-12-30');
    expect(await db.processes.get(x.id)).toMatchObject({ checkedOn: '2026-12-30', checkedBy: 'P1' });
    await expect(saveProcess(lead, { name: 'x', steps: loop, everyMonths: 0 })).rejects.toThrow(/months/);
  });
});
