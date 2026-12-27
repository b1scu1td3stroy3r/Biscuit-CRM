// packages/storage/src/rotaStore.ts
//
// Saves the rota. Team leaders and above write it, for the people they manage
// and themselves. That's checked here, but anyone with the shared folder could
// change a file in it, so it isn't a security boundary.

import { db, EmployeeProfile } from './db';
import { newRecordId } from './contract/ids';
import { rank, scopeOf } from './progression';
import { clashWith, planCopy, Shift, ShiftInput, shiftProblem, weekOf } from './rota';

const now = () => new Date().toISOString();

/** Whose rota someone writes. Nobody's, if they don't manage anyone. */
export function rotaPeople(me: EmployeeProfile, people: EmployeeProfile[]): EmployeeProfile[] {
  if (rank(me.tier) < 1 && me.department !== 'MD') return [];
  const mine = me.department === 'MD' ? people : [...people.filter((p) => p.id === me.id), ...scopeOf(me, people)];
  return [...new Map(mine.filter((p) => p.id != null && p.status !== 'Dormant').map((p) => [p.id, p])).values()];
}
async function writer(me: EmployeeProfile) {
  const people = await db.employees.toArray(), mine = rotaPeople(people.find((p) => p.id === me.id) ?? me, people);
  if (!mine.length) throw new Error('Only team leaders and above can change the rota.');
  return { people, mine: new Map(mine.map((p) => [p.id, p])) };
}

export async function saveShift(me: EmployeeProfile, input: ShiftInput, id?: string): Promise<Shift> {
  const problem = shiftProblem(input);
  if (problem) throw new Error(problem);
  const { mine } = await writer(me);
  return db.transaction('rw', db.shifts, async () => {
    const was = id ? await db.shifts.get(id) : undefined;
    if (id && !was) throw new Error('That shift isn’t there any more.');
    if ((input.employeeId != null && !mine.has(input.employeeId)) || (was?.employeeId != null && !mine.has(was.employeeId))) throw new Error('That person isn’t in your team.');
    const s: Shift = { id: was?.id ?? newRecordId(), date: input.date, start: input.start, end: input.end, breakMinutes: input.breakMinutes, what: input.what?.trim().slice(0, 120) || undefined, employeeId: input.employeeId, employeeName: input.employeeId != null ? mine.get(input.employeeId)!.name : undefined, publishedAt: was?.publishedAt, createdAt: was?.createdAt ?? now(), updatedAt: now() };
    const clash = s.employeeId != null && clashWith(s, await db.shifts.where('employeeId').equals(s.employeeId).toArray());
    if (clash) throw new Error(`${s.employeeName} is already working ${clash.start} to ${clash.end} then.`);
    await db.shifts.put(s);
    return s;
  });
}

export async function deleteShift(me: EmployeeProfile, id: string): Promise<void> {
  const { mine } = await writer(me), s = await db.shifts.get(id);
  if (!s) return;
  if (s.employeeId != null && !mine.has(s.employeeId)) throw new Error('That person isn’t in your team.');
  await db.shifts.delete(id);
}

/** Lets the team see a week. Returns how many shifts were waiting. */
export async function publishWeek(me: EmployeeProfile, day: string): Promise<number> {
  const { mine } = await writer(me), at = now();
  return db.transaction('rw', db.shifts, async () => {
    const waiting = (await db.shifts.where('date').anyOf(weekOf(day)).toArray()).filter((s) => !s.publishedAt && (s.employeeId == null || mine.has(s.employeeId)));
    for (const s of waiting) await db.shifts.update(s.id, { publishedAt: at, updatedAt: at });
    return waiting.length;
  });
}

export async function copyWeek(me: EmployeeProfile, from: string, to: string): Promise<{ added: number; skipped: string[] }> {
  const { people, mine } = await writer(me), leave = await db.leaveRequests.toArray();
  return db.transaction('rw', db.shifts, async () => {
    // Only this person's team is copied, and anyone who's left is mentioned.
    const here = new Set(people.filter((p) => p.status !== 'Dormant').map((p) => p.id));
    const { add, skipped } = planCopy(from, to, await db.shifts.toArray(), people, leave, (s) => s.employeeId == null || mine.has(s.employeeId) || !here.has(s.employeeId)), at = now();
    await db.shifts.bulkAdd(add.map((s): Shift => ({ ...s, id: newRecordId(), employeeName: s.employeeId != null ? mine.get(s.employeeId)?.name : undefined, createdAt: at, updatedAt: at })));
    return { added: add.length, skipped };
  });
}
