import { beforeEach, describe, expect, it } from 'vitest';
import { MAX_APP_FILE, openApp } from '../packages/storage/src/appFile';
import { APPS } from '../packages/storage/src/boardApps';
import { cleanRules, newRule, RULES_KEY, saveRule } from '../packages/storage/src/boardRules';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { showTile } from '../packages/storage/src/ownApps';
import { addAppFile, loadApps, saveApp, saveAppFile, saveFront } from '../packages/storage/src/ownAppStore';
import { saveTeamForm } from '../packages/storage/src/teamFormStore';
import { addItem, loadWorkBoards, makeApp, refTo, saveWorkBoard } from '../packages/storage/src/workBoardStore';

const mia = { id: 1, name: 'Mia Marsh', department: 'MD', tier: 'Director', status: 'Active' } as unknown as EmployeeProfile;
const sam = { id: 2, name: 'Sam Sutton', department: 'Sales', tier: 'Staff', status: 'Active' } as unknown as EmployeeProfile;
const open = (x: unknown) => openApp(typeof x === 'string' ? x : JSON.stringify(x), newRecordId);
const as = { name: 'Copy', icon: 'truck' as const, scope: 'company' };
const rules = async () => cleanRules((await db.settings.get(RULES_KEY))?.value);
const wipe = async () => { for (const t of db.tables) await t.clear(); await db.employees.bulkAdd([{ ...mia }, { ...sam }]); };
beforeEach(wipe);

/** Two linked boards with everything a board can have. */
async function full() {
  const people = await saveWorkBoard(mia, { name: 'Elsewhere', scope: 'company', fields: [{ id: 'e1', name: 'x', type: 'text' }] });
  const vans = await saveWorkBoard(mia, { name: 'Vans', about: 'i1 and i2', scope: 'company', fields: [{ id: 'cost', name: 'Cost', type: 'money' }, { id: 'pic', name: 'Photos', type: 'photo' }, { id: 'job', name: 'Job', type: 'job' }] });
  const checks = await saveWorkBoard(mia, { name: 'Checks', scope: 'company', fields: [
    { id: 'st', name: 'Result', type: 'status', options: [{ id: 'o1', label: 'Waiting', tone: 'grey' }, { id: 'o2', label: 'Pass', tone: 'green', done: true }, { id: 'o3', label: 'Fail', tone: 'red' }] },
    { id: 'van', name: 'Van', type: 'item', boardId: vans.id }, { id: 'el', name: 'Other', type: 'item', boardId: people.id }, { id: 'due', name: 'Due', type: 'date', deadline: true }, { id: 'who', name: 'Who', type: 'person' }, { id: 'amt', name: 'Amount', type: 'money' }],
    checks: { due: { must: true, when: { field: 'st', is: 'o3' } } }, sums: [{ id: 'dbl', name: 'Double', kind: 'two', op: 'add', a: 'amt', b: 'amt' } as any] });
  await saveWorkBoard(mia, { name: 'Vans', about: 'i1 and i2', scope: 'company', fields: [{ id: 'cost', name: 'Cost', type: 'money' }, { id: 'pic', name: 'Photos', type: 'photo' }, { id: 'job', name: 'Job', type: 'job' }], sums: [{ id: 'tot', name: 'Spent', kind: 'linked', board: checks.id, link: 'van', what: 'total', of: 'amt' } as any] }, vans.id);
  const app = await saveApp(mia, { name: 'Fleet', about: 'Our vans', icon: 'truck', scope: 'company', boards: [{ id: checks.id }, { id: vans.id }] });
  await saveFront(mia, app.id, [{ id: 't1', figure: { boardId: checks.id, what: 'late' } }, { id: 't2', chart: { boardId: checks.id, by: 'st' } }]);
  const van = await addItem(mia, vans.id, 'SECRET VAN', { cost: 12345 });
  await addItem(mia, checks.id, 'SECRET CHECK', { van: { id: van.id, name: van.name }, who: await refTo('person', 2) });
  await saveTeamForm(mia, { id: 'form1', boardId: checks.id, name: 'Van check', scope: 'company', questions: [{ field: 'van', must: true }, { field: 'amt', when: { field: 'st', is: 'o3' } }, { field: 'st' }].reverse() as any, steps: [{ id: 's1', who: { kind: 'person', person: await refTo('person', 2) } }], updatedAt: '', updatedBy: '' });
  await saveRule({ ...newRule(checks.id, { kind: 'becomes', field: 'st', option: 'o3' }, [{ id: 'th1', kind: 'tell', text: 'Failed', who: { staff: await refTo('person', 2) } } as any, { id: 'th2', kind: 'add', boardId: vans.id, name: 'Fix {{name}}' } as any]), enabled: true } as any);
  return { app, vans, checks };
}

describe('saving one', () => {
  it('holds the design, and nothing on the boards, nobody’s name and none of this computer’s IDs', async () => {
    const { app, vans, checks } = await full(), f = await saveAppFile(mia, app.id);
    for (const no of ['SECRET', '12345', 'Mia', 'Sam', 'Elsewhere', app.id, vans.id, checks.id, 'form1', 'createdBy', 'updatedBy', '"scope"', '"o3"', '"st"']) expect(f.text, no).not.toContain(no);
    for (const yes of ['Vans', 'Checks', 'Van check', 'Failed', 'Our vans', 'i1 and i2']) expect(f.text).toContain(yes);
    expect(f.name).toBe('Fleet.biscuit-app.json');
    expect(f.left.join('|')).toMatch(/Checks: Other.*manager.*somebody by name/);
  });
  it('what points at a board outside the app is left out, and said', async () => {
    const { app, vans, checks } = await full(), only = async (id: string) => { await saveApp(mia, { name: 'Fleet', icon: 'truck', scope: 'company', boards: [{ id }] }, app.id); return saveAppFile(mia, app.id); };
    const v = await only(vans.id);
    expect(v.left).toEqual(['Vans: Spent, because it uses a board that isn’t in this app']);
    expect(v.text).not.toContain(checks.id);
    const c = await only(checks.id);
    expect(c.text).not.toContain(vans.id);
    expect(c.left.join('|')).toMatch(/Checks: Van.*adds to a board/);
  });
  it('takes someone who could change it', async () => {
    const { app } = await full();
    await expect(saveAppFile(sam, app.id)).rejects.toThrow(/manages people/);
    await expect(saveAppFile(mia, 'nope')).rejects.toThrow(/no longer/);
  });
  it('every ready-made app survives going out and coming back', async () => {
    for (const a of APPS) {
      await wipe();
      const r = await makeApp(mia, a, 'company', { money: true }), f = await saveAppFile(mia, r.app.id), x = open(f.text);
      expect([a.name, f.left, x.left]).toEqual([a.name, [], []]);
      const app = (await loadApps(mia))[0], was = (await loadWorkBoards(mia)), now = app.boards.map((id) => was.find((b) => b.board.id === id)!.board);
      expect(x.boards.map((b) => [b.name, b.fields.map((y) => [y.name, y.type, y.options?.map((o) => o.label)])])).toEqual(now.map((b) => [b.name, b.fields.filter((y) => !y.calc).map((y) => [y.name, y.type, y.options?.map((o) => o.label)])]));
      expect(x.app.front.length).toBe(app.front.length);
    }
  });
});

describe('opening one', () => {
  it('makes it all again, apart from the first, with its automations off', async () => {
    const { app } = await full(), f = await saveAppFile(mia, app.id), ids = new Set([...(await db.workBoards.toArray()).map((b) => b.id), 'st', 'van', 'cost', 'form1']);
    const a = await addAppFile(mia, f.text, as), all = await loadWorkBoards(mia), [checks, vans] = a.boards.map((id) => all.find((b) => b.board.id === id)!.board);
    expect([checks.name, vans.name, a.name, a.icon, a.about]).toEqual(['Checks 2', 'Vans 2', 'Copy', 'truck', 'Our vans']);
    for (const x of [...a.boards, ...checks.fields.map((y) => y.id)]) expect(ids.has(x)).toBe(false);
    const by = (b: typeof checks, n: string) => b.fields.find((y) => y.name === n)!;
    expect(by(checks, 'Van').boardId).toBe(vans.id);
    expect(vans.fields.filter((y) => !y.calc).map((y) => y.type)).toEqual(['money', 'photo', 'job']); // one of these columns has the ID “job”
    expect(checks.checks![by(checks, 'Due').id]).toMatchObject({ must: true, when: { field: by(checks, 'Result').id, is: by(checks, 'Result').options![2].id } });
    expect([by(vans, 'Spent').broken, by(checks, 'Double').broken, by(vans, 'Photos').type]).toEqual([undefined, undefined, 'photo']);
    expect(all.filter((b) => a.boards.includes(b.board.id)).map((b) => b.items.length)).toEqual([0, 0]);
    for (const t of a.front) expect(showTile(t, all, '2026-01-01')).toBeTruthy();
    expect(a.front).toHaveLength(2);
    const forms = (await db.teamForms.toArray()).filter((x) => x.boardId === checks.id);
    expect([forms.length, forms[0].steps[0].who, forms[0].createdById]).toEqual([1, { kind: 'manager' }, 1]);
    const r = (await rules()).filter((x) => x.boardId === checks.id);
    expect([r.length, r[0].enabled, (r[0].then[0] as any).who, (r[0].then[1] as any).boardId]).toEqual([1, false, { person: by(checks, 'Who').id }, vans.id]);
    expect(vans.about).toBe('i1 and i2'); // words that look like IDs are left
  });
  it('the same file can be opened twice, and neither touches the other', async () => {
    const { app } = await full(), f = await saveAppFile(mia, app.id), one = await addAppFile(mia, f.text, as), two = await addAppFile(mia, f.text, as);
    const all = [...one.boards, ...two.boards, ...one.front.map((t) => t.id), ...two.front.map((t) => t.id)];
    expect(new Set(all).size).toBe(all.length);
    expect(all.filter((x) => /^i\d+$/.test(x))).toEqual([]);
    expect([await db.workBoards.count(), await db.teamForms.count(), (await rules()).length]).toEqual([7, 3, 3]);
  });
  it('for yourself it has no forms, and for others it takes someone who manages people', async () => {
    const { app } = await full(), f = await saveAppFile(mia, app.id), before = [await db.teamForms.count(), await db.workBoards.count(), (await rules()).length];
    await expect(addAppFile(sam, f.text, as)).rejects.toThrow(/manages people/);
    await expect(addAppFile(sam, f.text, { ...as, scope: 'personal:1' })).rejects.toThrow(/group/);
    await expect(addAppFile(mia, f.text, { ...as, name: ' ' })).rejects.toThrow(/name/);
    expect([await db.teamForms.count(), await db.workBoards.count(), (await rules()).length]).toEqual(before);
    await addAppFile(sam, f.text, { ...as, scope: 'personal:2' });
    expect(await db.teamForms.count()).toBe(before[0]);
  });
  it('says so if it isn’t one', () => {
    for (const bad of ['', 'hello', '[]', 'null', '5', '{}', { format: 'biscuit-app' }, { format: 'other', version: 1, app: {}, boards: [] }]) expect(() => open(bad)).toThrow(/isn’t an app/);
    expect(() => open({ format: 'biscuit-app', version: 2, app: {}, boards: [] })).toThrow(/newer version/);
    expect(() => open({ format: 'biscuit-app', version: 1, app: {}, boards: [] })).toThrow(/no boards/);
    expect(() => open(' '.repeat(MAX_APP_FILE + 1))).toThrow(/too big/);
  });
  it('nothing odd in one gets through', async () => {
    const own = await saveWorkBoard(mia, { name: 'Payroll', scope: 'company', fields: [{ id: 'pay', name: 'Pay', type: 'money' }] });
    const b = (id: string, more = {}) => ({ id, name: `B${id}`, fields: [{ id: `${id}1`, name: 'A', type: 'text' }], ...more });
    const file = (more = {}) => ({ format: 'biscuit-app', version: 1, app: { name: 'X', icon: 'nope', scope: 'personal:9', createdById: 7, front: [{ id: 'i80', evil: { deep: 1 } }, { id: 'i81', figure: { boardId: own.id, what: 'all' } }], boards: [own.id, 'i1'] }, boards: [b('i1')], ...more });
    const text = JSON.stringify(file({
      boards: [b('i1', { scope: 'HR', createdById: 9, app: 'Z', items: [{ name: 'x' }], fields: [
        { id: 'i11', name: 'A', type: 'text', boardId: own.id }, { id: 'i12', name: 'Peek', type: 'item', boardId: own.id }, { id: '__proto__', name: 'P', type: 'text' }, { id: 'pay', name: 'Q', type: 'text' }, { id: 'i13', name: 'New', type: 'hologram' }],
        sums: [{ id: 'i14', name: 'Steal', kind: 'linked', board: own.id, link: 'pay', what: 'total', of: 'pay' }], checks: { i11: { once: true, junk: { big: 1 } } } }), b(own.id), null, 7],
      forms: [{ id: 'i20', boardId: own.id, name: 'Into payroll', questions: [{ field: 'pay' }], steps: [] }, { id: 'i21', boardId: 'i1', name: 'Fine', questions: [{ field: 'i11' }], steps: [{ id: 'i22', who: { kind: 'person', person: { id: 'someone', name: 'Someone' } } }] }],
      rules: [{ boardId: own.id, when: { kind: 'added' }, then: [{ kind: 'tell', text: 'x', who: { person: '' } }] }, { boardId: 'i1', when: { kind: 'added' }, enabled: true, deviceId: 'd', then: [{ kind: 'add', boardId: own.id, name: 'x' }] }, { boardId: 'i1', when: { kind: 'constructor' }, then: [] }, { boardId: 'i1', enabled: true, when: { kind: 'every', unit: 'week', on: 1, name: 'Weekly', extra: 1 }, then: [] }, null, { boardId: 'i1' }],
    })).replace('"name":"A"', '"__proto__":{"polluted":1},"name":"A"');
    const x = open(text), [c] = x.boards;
    expect(x.boards).toHaveLength(1);
    expect([c.fields.map((f) => f.name), c.sums, c.scope, (c as any).items, (c as any).createdById]).toEqual([['A'], undefined, 'company', undefined, undefined]);
    expect(({} as any).polluted).toBeUndefined();
    expect(c.checks).toEqual({ [c.fields[0].id]: { once: true } });
    expect(x.app.front).toEqual([]);
    expect(x.app.icon).toBe('boxes');
    expect(x.forms.map((f) => [f.name, f.steps[0].who])).toEqual([['Fine', { kind: 'manager' }]]);
    expect(x.rules.every((r) => !r.enabled && r.boardId === c.id && !JSON.stringify(r).includes('extra'))).toBe(true);
    expect(JSON.stringify(x)).not.toContain(own.id);
    expect(x.left.join('|')).toMatch(/Peek/);
    await addAppFile(mia, text, as);
    expect((await db.workBoards.get(own.id))!.name).toBe('Payroll');
  });
  it('a form that depends on a tick box works, and one that can’t work is left out', () => {
    const q = (is: string, order = [0, 1]) => { const all = [{ field: 'i2' }, { field: 'i3', when: { field: 'i2', is } }]; return order.map((n) => all[n]); };
    const x = open({ format: 'biscuit-app', version: 1, app: { name: 'X' }, boards: [{ id: 'i1', name: 'B', fields: [{ id: 'i2', name: 'Hurt', type: 'tick' }, { id: 'i3', name: 'How', type: 'text' }] }], forms: [{ id: 'i4', boardId: 'i1', name: 'Good', questions: q('yes'), steps: [] }, { id: 'i5', boardId: 'i1', name: 'Bad', questions: q('yes', [1, 0]), steps: [] }] });
    expect(x.forms.map((f) => [f.name, f.questions[1].when!.is])).toEqual([['Good', 'yes']]);
    expect(x.left).toEqual(['The form Bad']);
  });
  it('one that’s damaged is refused whole', () => {
    const file = (boards: unknown[]) => ({ format: 'biscuit-app', version: 1, app: { name: 'X' }, boards });
    const b = { id: 'i1', name: 'B', fields: [{ id: 'i2', name: 'A', type: 'text' }] };
    expect(() => open(file([b, b]))).toThrow(/mixed up/);
    expect(() => open(file([{ ...b, fields: [{ id: 'i2', name: 'S', type: 'status', options: [] }] }]))).toThrow(/damaged/);
  });
});
