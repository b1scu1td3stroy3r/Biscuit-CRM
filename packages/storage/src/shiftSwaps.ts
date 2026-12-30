// packages/storage/src/shiftSwaps.ts
//
// Swapping shifts. Somebody offers a shift, a colleague says they'll do it, with
// one of their own in return if they like, and whoever writes the rota agrees.
// Nothing on the rota changes until then.
//
// The request remembers what both shifts said. If either has changed since, it
// can't be agreed: they'd be agreeing to something else.

import { newRecordId } from './contract/ids';
import { db, EmployeeProfile, LeaveRequest } from './db';
import { clashWith, Shift, shiftWarnings, startsAt } from './rota';
import { rotaPeople } from './rotaStore';

export type SwapState = 'asked' | 'taken' | 'agreed' | 'declined' | 'withdrawn';
type Said = Pick<Shift, 'date' | 'start' | 'end'>;
export interface ShiftSwap {
  id: string;
  shiftId: string;
  shift: Said;
  fromId: number;
  fromName: string;
  /** Asked for by name. Anybody can say yes if it's empty. */
  toId?: number;
  why?: string;
  state: SwapState;
  takenById?: number;
  takenByName?: string;
  /** The shift given in return. */
  forShiftId?: string;
  forShift?: Said;
  decidedBy?: string;
  note?: string;
  createdAt: string;
  updatedAt: string;
}

const iso = (t: number) => new Date(t).toISOString();
const said = (s: Shift): Said => ({ date: s.date, start: s.start, end: s.end });
const same = (s: Shift | undefined, was: Said | undefined) => !!s && !!was && s.date === was.date && s.start === was.start && s.end === was.end;
export const waiting = (s: ShiftSwap) => s.state === 'asked' || s.state === 'taken';
const GONE = 'That shift has changed since. Ask again.';

/** Still worth showing: waiting, for a shift that hasn't started and is as it was. */
export const live = (s: ShiftSwap, shifts: Shift[], now = Date.now()) => { const x = shifts.find((o) => o.id === s.shiftId); return waiting(s) && same(x, s.shift) && x!.employeeId === s.fromId && startsAt(x!) > now; };
/** The rota as it would be. */
export const swapped = (s: ShiftSwap, shifts: Shift[]): Shift[] => shifts.map((x) => (x.id === s.shiftId ? { ...x, employeeId: s.takenById, employeeName: s.takenByName } : s.forShiftId && x.id === s.forShiftId ? { ...x, employeeId: s.fromId, employeeName: s.fromName } : x));
/** What to look at before agreeing. */
export function swapWarnings(s: ShiftSwap, shifts: Shift[], people: EmployeeProfile[], leave: LeaveRequest[]): string[] {
  const after = swapped(s, shifts), of = (id?: string) => { const x = after.find((o) => o.id === id); return x ? shiftWarnings(x, after, people.find((o) => o.id === x.employeeId), leave).map((w) => (w.startsWith(x.employeeName ?? '\0') ? w : `${x.employeeName}: ${w}`)) : []; };
  return [...new Set([...of(s.shiftId), ...of(s.forShiftId)])];
}
/** Whoever writes both people's rota. Not for a swap of their own, unless nobody else could. */
export function mayDecide(me: EmployeeProfile, s: ShiftSwap, people: EmployeeProfile[]): boolean {
  const both = (p: EmployeeProfile) => { const ids = rotaPeople(p, people).map((x) => x.id); return ids.includes(s.fromId) && s.takenById != null && ids.includes(s.takenById); };
  const party = (p: EmployeeProfile) => p.id === s.fromId || p.id === s.takenById;
  return s.state === 'taken' && both(me) && (!party(me) || !people.some((p) => p.status !== 'Dormant' && !party(p) && both(p)));
}

export async function offerShift(me: EmployeeProfile, shiftId: string, o: { toId?: number; why?: string }, now = Date.now()): Promise<ShiftSwap> {
  return db.transaction('rw', db.shifts, db.shiftSwaps, async () => {
    const s = await db.shifts.get(shiftId);
    if (!s || s.employeeId !== me.id) throw new Error('That isn’t your shift.');
    if (!s.publishedAt) throw new Error('That shift hasn’t been published yet.');
    if (startsAt(s) <= now) throw new Error('That shift has already started.');
    if (o.toId === me.id) throw new Error('Choose somebody else.');
    if ((await db.shiftSwaps.where('shiftId').equals(shiftId).toArray()).some((x) => waiting(x) && same(s, x.shift) && x.fromId === me.id)) throw new Error('You’ve already asked about that shift.');
    const row: ShiftSwap = { id: newRecordId(), shiftId, shift: said(s), fromId: me.id!, fromName: me.name, ...(o.toId != null ? { toId: o.toId } : {}), why: o.why?.trim().slice(0, 200) || undefined, state: 'asked', createdAt: iso(now), updatedAt: iso(now) };
    await db.shiftSwaps.add(row);
    return row;
  });
}
async function change(id: string, now: number, from: SwapState[], f: (s: ShiftSwap) => Promise<Partial<ShiftSwap>>): Promise<ShiftSwap> {
  return db.transaction('rw', db.shifts, db.shiftSwaps, db.employees, async () => {
    const s = await db.shiftSwaps.get(id);
    if (!s) throw new Error('That isn’t here any more.');
    if (!from.includes(s.state)) throw new Error('Somebody has already dealt with that.');
    const next = { ...s, ...(await f(s)), updatedAt: iso(now) };
    await db.shiftSwaps.put(next);
    return next;
  });
}
export const takeShift = (me: EmployeeProfile, id: string, forShiftId?: string, now = Date.now()) => change(id, now, ['asked'], async (s) => {
  if (s.fromId === me.id) throw new Error('That’s your own shift.');
  if (s.toId != null && s.toId !== me.id) throw new Error('They asked somebody else.');
  const shifts = await db.shifts.toArray(), back = forShiftId ? shifts.find((x) => x.id === forShiftId) : undefined;
  if (!live(s, shifts, now)) throw new Error(GONE);
  if (forShiftId && (!back || back.employeeId !== me.id || !back.publishedAt || startsAt(back) <= now)) throw new Error('Offer a shift of your own that hasn’t started.');
  const next: Partial<ShiftSwap> = { state: 'taken', takenById: me.id, takenByName: me.name, forShiftId: back?.id, forShift: back && said(back) };
  clash({ ...s, ...next }, shifts);
  return next;
});
function clash(s: ShiftSwap, shifts: Shift[]) {
  const after = swapped(s, shifts);
  for (const id of [s.shiftId, s.forShiftId]) { const x = after.find((o) => o.id === id), c = x && clashWith(x, after); if (c) throw new Error(`${x!.employeeName} is already working ${c.start} to ${c.end} then.`); }
}
/** Changing your mind, for either of them, until it's agreed. */
export const backOut = (me: EmployeeProfile, id: string, now = Date.now()) => change(id, now, ['asked', 'taken'], async (s) => {
  if (s.fromId === me.id) return { state: 'withdrawn' };
  if (s.state === 'taken' && s.takenById === me.id) return { state: 'asked', takenById: undefined, takenByName: undefined, forShiftId: undefined, forShift: undefined };
  throw new Error('That isn’t yours to change.');
});
export const decideSwap = (me: EmployeeProfile, id: string, yes: boolean, note = '', now = Date.now()) => change(id, now, ['taken'], async (s) => {
  const people = await db.employees.toArray();
  if (!mayDecide(people.find((p) => p.id === me.id) ?? me, s, people)) throw new Error('Somebody who writes both people’s rota has to decide.');
  if (!yes) return { state: 'declined', decidedBy: me.name, note: note.trim().slice(0, 200) || undefined };
  const shifts = await db.shifts.toArray(), back = shifts.find((x) => x.id === s.forShiftId);
  if (!live(s, shifts, now) || (s.forShiftId && (!same(back, s.forShift) || back!.employeeId !== s.takenById || startsAt(back!) <= now))) throw new Error('One of those shifts has changed since they agreed. Turn this down, and ask them to do it again.');
  clash(s, shifts);
  await db.shifts.update(s.shiftId, { employeeId: s.takenById, employeeName: s.takenByName, updatedAt: iso(now) });
  if (s.forShiftId) await db.shifts.update(s.forShiftId, { employeeId: s.fromId, employeeName: s.fromName, updatedAt: iso(now) });
  return { state: 'agreed', decidedBy: me.name, note: note.trim().slice(0, 200) || undefined };
});
