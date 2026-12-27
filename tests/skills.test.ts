import { beforeEach, describe, expect, it } from 'vitest';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { canTeamDo, cleanSkill, Held, removeSkill, saveSkill, skillsOf, StaffSkill } from '../packages/storage/src/skills';
import { ENTITY_LABELS, SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';
import { planWorkload } from '../packages/storage/src/workload';

const person = (id: number, name: string, p: any = {}): EmployeeProfile => ({ id, name, role: 'IC', department: 'Sales', tier: 'Staff', status: 'Active', xp: 0, level: 1, dealsClosed: 0, handoverActive: false, ...p });
const boss = person(1, 'Mia', { department: 'MD', tier: 'Director' }), lead = person(2, 'Lee', { tier: 'Team Leader', primaryManagerId: 1 }), sam = person(3, 'Sam', { primaryManagerId: 2 }), ola = person(4, 'Ola', { department: 'Finance' });
const s = (name: string, p: Partial<StaffSkill> = {}): StaffSkill => ({ id: name + (p.updatedAt ?? ''), employeeId: 3, name, updatedAt: '2026-01-01', ...p });
// Monday to Friday, 8 hours a day: 40 free hours each by Friday.
const plan = (people: EmployeeProfile[]) => planWorkload(people, [], [], { workDays: [1, 2, 3, 4, 5], hoursPerDay: 8, bankHolidays: new Set() }, '2026-01-05', 1), by = '2026-01-09';
const h = (...names: string[]): Held[] => names.map((n) => ({ key: n.toLowerCase(), name: n, from: 'skill' }));

beforeEach(async () => { for (const t of db.tables) await t.clear(); await db.employees.bulkAdd([boss, lead, sam, ola].map((p) => ({ ...p }))); });

describe('skills', () => {
  it('counts training passed in Biscuit, and the newest of two copies', () => {
    const mod = [{ id: 'm', title: 'First Aid' }] as any, t = (p: any) => ({ id: 't', moduleId: 'm', employeeId: 3, status: 'completed', completedOn: '2026-01-01', ...p });
    expect(skillsOf(3, [s('Gas Safe', { until: '2026-05-01' }), s('gas  safe', { until: '2027-05-01', updatedAt: '2026-02-01' }), s('Other', { employeeId: 9 })], [t({ expiresOn: '2026-12-01' })], mod).map((x) => [x.key, x.until, x.from])).toEqual([['first aid', '2026-12-01', 'training'], ['gas safe', '2027-05-01', 'skill']]);
    // Set but never passed doesn't count. Set again for renewal does, until the old pass runs out.
    expect(skillsOf(3, [], [t({ completedOn: undefined, status: 'assigned' })], mod)).toEqual([]);
    expect(skillsOf(3, [], [t({ status: 'assigned', expiresOn: '2026-12-01' })], mod)).toHaveLength(1);
    expect(skillsOf(undefined, [s('x')])).toEqual([]);
  });
  it('odd ones from a colleague’s computer are left out, not taken as never running out', () => {
    for (const bad of [null, 'x', s(' '), s('a', { until: 'soon' }), s('a', { until: '2026-02-31' }), s('a', { until: 5 as any }), s('a', { employeeId: 'x' as any })]) expect(cleanSkill(bad)).toBeNull();
    expect(cleanSkill(s(' Gas   Safe ', { until: '' }))).toMatchObject({ name: 'Gas Safe', until: undefined });
  });
  it('only their manager can set them, and saving again changes the date', async () => {
    await saveSkill(lead, 3, 'Gas Safe'); await saveSkill(boss, 3, ' gas safe', '2027-01-01'); await saveSkill(lead, 2, 'Forklift');
    expect((await db.staffSkills.toArray()).map((x) => [x.employeeId, x.name, x.until]).sort()).toEqual([[2, 'Forklift', undefined], [3, 'gas safe', '2027-01-01']]);
    await saveSkill(boss, 4, 'FORKLIFT'); expect((await db.staffSkills.where('employeeId').equals(4).first())!.name).toBe('Forklift'); await removeSkill(boss, 4, 'forklift');
    for (const [me, id] of [[sam, 3], [sam, 4], [lead, 4], [{ ...sam, tier: 'Director' as const }, 4]] as const) await expect(saveSkill(me, id, 'X')).rejects.toThrow(/manager/);
    await expect(saveSkill(lead, 3, '  ')).rejects.toThrow(/Write/); await expect(saveSkill(lead, 3, 'X', '2026-02-31')).rejects.toThrow(/date/);
    await expect(removeSkill(sam, 3, 'gas safe')).rejects.toThrow(/manager/);
    await removeSkill(lead, 3, 'GAS SAFE'); expect(await db.staffSkills.count()).toBe(1);
  });
  it('is shared, with the person kept right on every computer', () => {
    const spec = SYNCED_TABLES.find((x) => x.table === 'staffSkills')!;
    expect([spec.refs!.employeeId.entityType, ENTITY_LABELS[spec.entityType], spec.isPrivate]).toEqual(['employee', 'Skill', undefined]);
  });
});

describe('can we take this on, with skills', () => {
  it('only counts people who can do it for the whole job', () => {
    const rows = plan([sam, ola]), held = (id?: number) => (id === 3 ? [{ ...h('Gas')[0], until: '2026-01-08' }] : id === 4 ? [{ ...h('Gas')[0], until: by }] : []);
    const f = canTeamDo(rows, [{ hours: 41, skill: 'gas' }], by, held);
    expect([f.enough, f.short, f.needs[0].lapsing, f.needs[0].people]).toEqual([false, { skills: ['gas'], hours: 41, free: 40 }, ['Sam'], [{ name: 'Ola', free: 40 }]]);
    expect(canTeamDo(rows, [{ hours: 40, skill: 'gas' }], by, held).enough).toBe(true);
    expect(canTeamDo(rows, [{ hours: 80 }], by, held).enough).toBe(true);
    expect(canTeamDo(rows, [{ hours: 1, skill: 'Nobody' }], by, held)).toMatchObject({ enough: false, short: { skills: ['Nobody'], free: 0 } });
  });
  it('doesn’t count one person twice', () => {
    const rows = plan([sam, ola]), both = (id?: number) => (id === 3 ? h('Gas', 'Tiling') : []);
    expect(canTeamDo(rows, [{ hours: 30, skill: 'Gas' }, { hours: 30, skill: 'Tiling' }], by, both)).toMatchObject({ enough: false, short: { skills: ['Gas', 'Tiling'], hours: 60, free: 40 } });
    expect(canTeamDo(rows, [{ hours: 20, skill: 'Gas' }, { hours: 20, skill: 'Tiling' }, { hours: 40 }], by, both).enough).toBe(true);
    expect(canTeamDo(rows, [{ hours: 20, skill: 'Gas' }, { hours: 61 }], by, both).enough).toBe(false);
    // The same skill on two lines is one need.
    expect(canTeamDo(rows, [{ hours: 30, skill: 'Gas' }, { hours: 30, skill: 'gas' }], by, both)).toMatchObject({ needs: [{ hours: 60 }], enough: false });
  });
  it('agrees with trying every way of sharing the work out', () => {
    // Whole days, small numbers: a brute-force search is the answer to check against.
    let seed = 7; const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    const kinds = ['A', 'B', 'C'];
    for (let run = 0; run < 150; run++) {
      const people = [person(11, 'x'), person(12, 'y'), person(13, 'z')], got = new Map(people.map((p) => [p.id, h(...kinds.filter(() => rnd(2)))]));
      const rows = planWorkload(people, [], [], { workDays: [1, 2, 3, 4], hoursPerDay: 1, bankHolidays: new Set() }, '2026-01-05', 1);
      const needs = kinds.map((skill) => ({ skill, hours: rnd(7) }));
      const jobs = needs.flatMap((n) => Array(n.hours).fill(n.skill.toLowerCase()) as string[]);
      const place = (i: number, left: number[]): boolean => i === jobs.length || people.some((p, k) => left[k] > 0 && got.get(p.id)!.some((x) => x.key === jobs[i]) && place(i + 1, left.map((l, q) => (q === k ? l - 1 : l))));
      if (jobs.length > 12) continue;
      expect(canTeamDo(rows, needs, by, (id) => got.get(id)!).enough).toBe(place(0, [4, 4, 4]));
    }
  });
});
