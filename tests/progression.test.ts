import { describe, it, expect, beforeEach } from 'vitest';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { LADDERS, audiencesFor, canAward, canHaveReports, ladderFor, onTierChange, progressFor, scopeOf, tickerFor, normaliseTier } from '../packages/storage/src/progression';
import { awardXp, changeTier, managerAward, postAnnouncement, postWin, recordWork } from '../packages/storage/src/progressionStore';
import { addMonths, grade, matchesAudience, missingAssignments, stateOf, validateModule, TrainingModule } from '../packages/storage/src/training';
import { complete, saveModule } from '../packages/storage/src/trainingStore';

const emp = (p: Partial<EmployeeProfile>): EmployeeProfile => ({ name: 'X', role: 'r', department: 'Sales', tier: 'Staff', status: 'Active', xp: 0, level: 1, dealsClosed: 0, handoverActive: false, ...p } as EmployeeProfile);

// A small company: director → sales manager → team leader → two staff; an ops assistant manager with one report.
const people: EmployeeProfile[] = [
  emp({ id: 1, name: 'Dee', tier: 'Director', department: 'MD' }),
  emp({ id: 2, name: 'Mo', tier: 'Manager', department: 'Sales', primaryManagerId: 1 }),
  emp({ id: 3, name: 'Tia', tier: 'Team Leader', department: 'Sales', primaryManagerId: 2 }),
  emp({ id: 4, name: 'Sam', department: 'Sales', primaryManagerId: 3 }),
  emp({ id: 5, name: 'Ali', department: 'Sales', primaryManagerId: 3 }),
  emp({ id: 6, name: 'Ash', tier: 'Assistant Manager', department: 'Operations', primaryManagerId: 1 }),
  emp({ id: 7, name: 'Pat', department: 'Operations', primaryManagerId: 6 }),
  emp({ id: 8, name: 'Kim', department: 'Sales' }), // in Sales, no manager set
];

describe('ladders', () => {
  it('staff 10 levels, team leaders and assistant managers 5, managers 5, directors 5', () => {
    expect(ladderFor('Staff').thresholds).toHaveLength(10);
    expect(ladderFor('Team Leader')).toBe(LADDERS.supervisor);
    expect(ladderFor('Assistant Manager')).toBe(LADDERS.supervisor);
    expect(ladderFor('Manager').thresholds).toHaveLength(5);
    expect(ladderFor('Director')).toBe(LADDERS.director);
    expect(LADDERS.director.thresholds).toHaveLength(5);
    for (const l of Object.values(LADDERS)) expect(l.titles).toHaveLength(l.thresholds.length);
  });
  it('works out level, title and progress', () => {
    expect(progressFor('Staff', 0)).toMatchObject({ level: 1, title: 'Starter', percent: 0 });
    expect(progressFor('Staff', 175)).toMatchObject({ level: 2, levelStart: 100, nextAt: 250, percent: 50 });
    expect(progressFor('Staff', 99999)).toMatchObject({ level: 10, atTop: true, percent: 100 });
    expect(progressFor('Manager', 1000)).toMatchObject({ level: 3, maxLevel: 5 });
    expect(progressFor('Staff', -5).level).toBe(1);
  });
  it('reads common job tier names', () => {
    expect(normaliseTier('team lead')).toBe('Team Leader');
    expect(normaliseTier('Deputy Manager')).toBe('Assistant Manager');
    expect(normaliseTier('Managing Director')).toBe('Director');
    expect(normaliseTier(undefined)).toBe('Staff');
  });
  it('a promotion to a new ladder starts at zero; same ladder keeps XP', () => {
    expect(onTierChange('Staff', 'Team Leader', 900)).toEqual({ xp: 0, promoted: true });
    expect(onTierChange('Team Leader', 'Assistant Manager', 400)).toEqual({ xp: 400, promoted: false });
    expect(onTierChange('Manager', 'Staff', 400)).toEqual({ xp: 0, promoted: false });
  });
});

describe('who manages whom', () => {
  const names = (xs: EmployeeProfile[]) => xs.map((p) => p.name).sort();
  it('team leaders and assistant managers see their reports', () => {
    expect(names(scopeOf(people[2], people))).toEqual(['Ali', 'Sam']);
    expect(names(scopeOf(people[5], people))).toEqual(['Pat']);
  });
  it('managers see their department and everyone below them', () => {
    expect(names(scopeOf(people[1], people))).toEqual(['Ali', 'Kim', 'Sam', 'Tia']);
  });
  it('directors see everyone; staff see nobody', () => {
    expect(scopeOf(people[0], people)).toHaveLength(7);
    expect(scopeOf(people[3], people)).toHaveLength(0);
  });
  it('survives a loop in the reporting lines', () => {
    const loop = [emp({ id: 1, tier: 'Team Leader', primaryManagerId: 2 }), emp({ id: 2, tier: 'Team Leader', primaryManagerId: 1 })];
    expect(scopeOf(loop[0], loop).map((p) => p.id)).toEqual([2]);
  });
  it('award rules: in scope, within limit, never yourself', () => {
    expect(canAward(people[2], people[3], 50, people).ok).toBe(true);
    expect(canAward(people[2], people[3], 51, people)).toMatchObject({ ok: false });
    expect(canAward(people[2], people[6], 10, people)).toMatchObject({ ok: false }); // other team
    expect(canAward(people[3], people[4], 10, people)).toMatchObject({ ok: false }); // staff
    expect(canAward(people[0], people[0], 10, people)).toMatchObject({ ok: false }); // self
    expect(canAward(people[0], people[6], 200, people).ok).toBe(true);
  });
});

describe('ticker', () => {
  const now = new Date('2026-12-23T12:00:00Z');
  const items = [
    { id: 1, category: 'Win', department: 'Company-Wide', createdAt: '2026-12-22T10:00:00Z' },
    { id: 2, category: 'Announcement', department: 'Operations', createdAt: '2026-12-22T11:00:00Z' },
    { id: 3, category: 'Announcement', department: 'Sales', teamOf: 3, createdAt: '2026-12-22T12:00:00Z' },
    { id: 4, category: 'Win', department: 'Company-Wide', createdAt: '2026-11-01T10:00:00Z' }, // too old
    { id: 5, category: 'Announcement', department: 'Company-Wide', createdAt: '2026-11-01T10:00:00Z', pinnedUntil: '2027-01-01T00:00:00Z' },
  ];
  it('shows company, own department and own team; pinned first', () => {
    expect(tickerFor(items, people[3], people, now).map((i) => i.id)).toEqual([5, 3, 1]);
    expect(tickerFor(items, people[6], people, now).map((i) => i.id)).toEqual([5, 2, 1]);
    expect(tickerFor(items, people[1], people, now).map((i) => i.id)).toEqual([5, 3, 1]); // manager of the team leader
    expect(tickerFor(items, people[0], people, now).map((i) => i.id)).toEqual([5, 3, 2, 1]);
  });
  it('who can announce where', () => {
    expect(audiencesFor('Staff')).toEqual([]);
    expect(audiencesFor('Team Leader')).toEqual(['team']);
    expect(audiencesFor('Manager')).toEqual(['department', 'team']);
    expect(audiencesFor('Director')).toContain('company');
  });
});

describe('saving XP', () => {
  beforeEach(async () => {
    await Promise.all([db.employees.clear(), db.xpEvents.clear(), db.newsFeed.clear(), db.trainingModules.clear(), db.trainingAssignments.clear(), db.complianceRecords.clear()]);
    await db.employees.bulkPut(people.map((p) => ({ ...p })));
  });
  it('pays once per item and posts level-ups to the ticker', async () => {
    expect(await recordWork(4, 'deal_won', 'contact-9', 'Acme')).toMatchObject({ levelledUp: true, level: 2 });
    expect(await recordWork(4, 'deal_won', 'contact-9', 'Acme')).toBeNull();
    expect((await db.employees.get(4))!).toMatchObject({ xp: 100, level: 2, lifetimeXp: 100 });
    const news = await db.newsFeed.toArray();
    expect(news.map((n) => n.category)).toEqual(['Level Up']);
    expect(news[0].title).toContain('Sam reached level 2');
  });

  it('announces a deal once, however often it is moved back and won again', async () => {
    await db.newsFeed.clear();
    await postWin('Deal won: Acme', 'x', 'Sam', 'Company-Wide', 4, 'contact-77');
    await postWin('Deal won: Acme', 'x', 'Dee', 'Company-Wide', 1, 'contact-77');
    await postWin('Deal won: Other', 'x', 'Dee', 'Company-Wide', 1, 'contact-78');
    expect((await db.newsFeed.toArray()).filter((n) => n.category === 'Win').map((n) => n.title)).toEqual(['Deal won: Acme', 'Deal won: Other']);
  });
  it('manager awards check scope and need a reason', async () => {
    await expect(managerAward(people[2], 7, 20, 'Great job')).rejects.toThrow(/team/);
    await expect(managerAward(people[2], 4, 20, ' ')).rejects.toThrow(/what/);
    expect(await managerAward(people[2], 4, 20, 'Covered the late shift')).toMatchObject({ event: { amount: 20, awardedBy: 'Tia' } });
  });
  it('a promotion resets the ladder, keeps lifetime XP and goes on the ticker', async () => {
    await awardXp({ employeeId: 4, amount: 500, source: 'manager_award', reason: 'x', key: 'k1' });
    await changeTier(4, 'Team Leader', 'Mo');
    expect((await db.employees.get(4))!).toMatchObject({ tier: 'Team Leader', xp: 0, level: 1, lifetimeXp: 500 });
    expect((await db.newsFeed.toArray()).some((n) => n.category === 'Promotion')).toBe(true);
  });
  it('announcements respect the author\'s reach', async () => {
    await expect(postAnnouncement(people[2], { title: 'All hands', audience: 'company' })).rejects.toThrow(/can't/);
    const a = await postAnnouncement(people[2], { title: 'Huddle at 9', audience: 'team', pinDays: 3 });
    expect(a).toMatchObject({ teamOf: 3, department: 'Sales' });
    expect(a.pinnedUntil).toBeTruthy();
  });
});

describe('training', () => {
  const mod = (p: Partial<TrainingModule> = {}): TrainingModule => ({ id: 'm1', title: 'Fire safety', summary: '', body: 'Know your exits.', xp: 50, audience: { everyone: true }, status: 'published', createdBy: 'Mo', createdAt: '', updatedAt: '', ...p });
  it('validates modules', () => {
    expect(validateModule({ title: '', body: '' })).toHaveLength(2);
    expect(validateModule({ title: 'x', body: 'y', link: 'http://x', xp: 500 })).toHaveLength(2);
    expect(validateModule({ title: 'x', link: 'https://course.example', quiz: [{ q: 'Q', options: ['a', ''], answer: 1 }] }).join(' ')).toMatch(/two answers/);
  });
  it('grades quizzes against the pass mark', () => {
    const m = mod({ quiz: [{ q: 'a', options: ['1', '2'], answer: 0 }, { q: 'b', options: ['1', '2'], answer: 1 }], passMark: 100 });
    expect(grade(m, [0, 1])).toEqual({ score: 100, passed: true });
    expect(grade(m, [0, 0])).toEqual({ score: 50, passed: false });
  });
  it('audiences and states', () => {
    expect(matchesAudience(mod({ audience: { departments: ['Operations'] } }), people[6])).toBe(true);
    expect(matchesAudience(mod({ audience: { tiers: ['Manager'] } }), people[3])).toBe(false);
    expect(missingAssignments(mod({ status: 'draft' }), people, [])).toHaveLength(0);
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    const base = { id: 'a', moduleId: 'm1', employeeId: 4, employeeName: 'Sam', assignedBy: 'x', assignedAt: '', cycle: 0 };
    expect(stateOf({ ...base, status: 'assigned', dueOn: '2026-12-01' }, '2026-12-23')).toBe('overdue');
    expect(stateOf({ ...base, status: 'completed', expiresOn: '2027-01-10' }, '2026-12-23')).toBe('expiring');
    expect(stateOf({ ...base, status: 'completed', expiresOn: '2026-12-01' }, '2026-12-23')).toBe('expired');
  });
  it('publishing assigns it; completing pays XP once per cycle and records compliance', async () => {
    await Promise.all([db.employees.clear(), db.xpEvents.clear(), db.newsFeed.clear(), db.trainingModules.clear(), db.trainingAssignments.clear(), db.complianceRecords.clear()]);
    await db.employees.bulkPut(people.map((p) => ({ ...p })));
    const m = await saveModule({ title: 'Fire safety', summary: '', body: 'Exits.', xp: 50, renewMonths: 12, audience: { departments: ['Operations'] }, status: 'published', createdBy: 'Mo', quiz: [{ q: 'Exit?', options: ['Door', 'Window'], answer: 0 }] });
    const rows = await db.trainingAssignments.toArray();
    expect(rows.map((r) => r.employeeName).sort()).toEqual(['Ash', 'Pat']);
    const pat = rows.find((r) => r.employeeName === 'Pat')!;
    expect(await complete(pat.id, [1])).toMatchObject({ passed: false });
    expect((await db.employees.get(7))!.xp).toBe(0);
    expect(await complete(pat.id, [0])).toMatchObject({ passed: true, score: 100 });
    expect((await db.employees.get(7))!.xp).toBe(50);
    const after = await db.trainingAssignments.get(pat.id);
    expect(after!.expiresOn).toBe(addMonths(after!.completedOn!, 12));
    const comp = await db.complianceRecords.toArray();
    expect(comp[0]).toMatchObject({ kind: 'training', title: 'Fire safety', employeeId: 7 });
    expect(m.id).toBeTruthy();
  });
});

it('a team leader can be someone’s manager without a clearance level as well', () => {
  expect(canHaveReports(emp({ tier: 'Team Leader', clearanceLevel: 1 }))).toBe(true);
  expect(canHaveReports(emp({ tier: 'Staff', clearanceLevel: 1 }))).toBe(false);
  expect(canHaveReports(emp({ tier: 'Staff', clearanceLevel: 2 }))).toBe(true);
  expect(canHaveReports({})).toBe(false);
});
