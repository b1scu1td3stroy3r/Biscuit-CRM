// packages/storage/src/spaces.ts
//
// Rooms, vans and kit that people share, and who has them when. Times are what
// the clock on the wall says, as with the rota.
//
// Two people can't book the same thing at once on one computer. Apart, they can,
// so once they've synced, whoever booked second is told and has to find another.

import { newRecordId } from './contract/ids';
import { db, EmployeeProfile } from './db';
import { Equipment, EquipmentLog, nextService } from './equipment';
import { addDays, daysBetween } from './invoicing';
import { rank } from './progression';

export type SpaceKind = 'room' | 'vehicle' | 'kit';
export const SPACE_KINDS: Record<SpaceKind, string> = { room: 'Room', vehicle: 'Vehicle', kit: 'Kit' };
export interface Space {
  id: string;
  name: string;
  kind: SpaceKind;
  /** How many people fit. */
  seats?: number;
  where?: string;
  notes?: string;
  /** Its entry under Equipment, if it's looked after there. */
  equipmentId?: string;
  /** A manager has to say yes. */
  ask?: boolean;
  stopped?: boolean;
  createdAt: string;
  updatedAt: string;
}
export interface SpaceBooking {
  id: string;
  spaceId: string;
  spaceName: string;
  byId: number;
  byName: string;
  what: string;
  people?: number;
  /** 'YYYY-MM-DDTHH:mm'. */
  from: string;
  to: string;
  state: 'booked' | 'asked' | 'declined' | 'cancelled';
  decidedBy?: string;
  note?: string;
  /** The same for each week of one that repeats. */
  series?: string;
  createdAt: string;
  updatedAt: string;
}
export const MAX_WEEKS = 26, MAX_DAYS = 31;
const now = () => new Date().toISOString();
const isTime = (t: unknown): t is string => typeof t === 'string' && /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/.test(t) && !Number.isNaN(Date.parse(`${t}Z`)) && new Date(`${t}Z`).toISOString().slice(0, 10) === t.slice(0, 10);
export const holds = (b: SpaceBooking) => b.state === 'booked' || b.state === 'asked';
/** One can start as another ends. */
export const overlap = (a: Pick<SpaceBooking, 'from' | 'to'>, b: Pick<SpaceBooking, 'from' | 'to'>) => a.from < b.to && b.from < a.to;
export const maySetUp = (me: Pick<EmployeeProfile, 'tier'>) => rank(me.tier) >= 1;

export function spaceProblem(s: Pick<Space, 'name' | 'seats'>): string | null {
  if (!s.name.trim()) return 'Say what it is.';
  if (s.seats !== undefined && !(Number.isInteger(s.seats) && s.seats >= 1 && s.seats <= 10_000)) return 'Say how many people fit, or leave it empty.';
  return null;
}
export async function saveSpace(me: EmployeeProfile, s: Pick<Space, 'name' | 'kind' | 'seats' | 'where' | 'notes' | 'equipmentId' | 'ask'>, id?: string): Promise<Space> {
  if (!maySetUp(me)) throw new Error('Only a team leader or above can change what can be booked.');
  const no = spaceProblem(s);
  if (no) throw new Error(no);
  return db.transaction('rw', db.spaces, async () => {
    const was = id ? await db.spaces.get(id) : undefined;
    if (id && !was) throw new Error('That isn’t here any more.');
    if ((await db.spaces.toArray()).some((x) => x.id !== id && !x.stopped && x.name.trim().toLowerCase() === s.name.trim().toLowerCase())) throw new Error('There’s already one called that.');
    const row: Space = { ...(was ?? { id: newRecordId(), createdAt: now() }), name: s.name.trim().slice(0, 80), kind: s.kind, seats: s.seats, where: s.where?.trim().slice(0, 120) || undefined, notes: s.notes?.trim().slice(0, 500) || undefined, equipmentId: s.equipmentId || undefined, ask: s.ask || undefined, updatedAt: now() };
    await db.spaces.put(row);
    return row;
  });
}
export async function stopSpace(me: EmployeeProfile, id: string, stopped: boolean): Promise<void> {
  if (!maySetUp(me)) throw new Error('Only a team leader or above can change what can be booked.');
  await db.spaces.update(id, { stopped: stopped || undefined, updatedAt: now() });
}

export interface BookInput { spaceId: string; from: string; to: string; what: string; people?: number; /** How many weeks running. 1 is just the once. */ weeks?: number; /** Book the weeks that are free, and leave out the rest. */ skip?: boolean }
export function bookProblem(b: BookInput, space: Space | undefined, at: string): string | null {
  if (!space || space.stopped) return 'That can’t be booked any more.';
  if (!b.what.trim()) return 'Say what it’s for.';
  if (!isTime(b.from) || !isTime(b.to)) return 'Choose when it starts and ends.';
  if (b.to <= b.from) return 'It has to end after it starts.';
  if (b.to <= at) return 'That time has gone.';
  if (daysBetween(b.from.slice(0, 10), b.to.slice(0, 10)) > MAX_DAYS) return `Book up to ${MAX_DAYS} days at a time.`;
  if (daysBetween(at.slice(0, 10), b.from.slice(0, 10)) > 366) return 'Book up to a year ahead.';
  if (b.people !== undefined && !(Number.isInteger(b.people) && b.people >= 1)) return 'Say how many people, or leave it empty.';
  if (space.seats && b.people && b.people > space.seats) return `${space.name} is for up to ${space.seats} people.`;
  const weeks = b.weeks ?? 1;
  if (!Number.isInteger(weeks) || weeks < 1 || weeks > MAX_WEEKS) return `Repeat it for up to ${MAX_WEEKS} weeks.`;
  if (weeks > 1 && Date.parse(`${b.to}Z`) - Date.parse(`${b.from}Z`) > 7 * 86_400_000) return 'One that’s longer than a week can’t repeat every week.';
  return null;
}
const later = (t: string, weeks: number) => `${addDays(t.slice(0, 10), weeks * 7)}${t.slice(10)}`;
/** Books it, every week if asked. `clash` is the weeks somebody already has it, and then nothing's booked unless they said to skip those. */
export async function bookSpace(me: EmployeeProfile, b: BookInput, at: string): Promise<{ booked: SpaceBooking[]; clash: SpaceBooking[] }> {
  return db.transaction('rw', db.spaces, db.spaceBookings, db.employees, db.equipment, async () => {
    const space = await db.spaces.get(b.spaceId), no = bookProblem(b, space, at);
    if (no) throw new Error(no);
    if (space!.equipmentId && (await db.equipment.get(space!.equipmentId))?.retired) throw new Error(`${space!.name} has been retired, under Equipment.`);
    const others = (await db.spaceBookings.where('spaceId').equals(b.spaceId).toArray()).filter(holds), clash: SpaceBooking[] = [], rows: SpaceBooking[] = [], weeks = b.weeks ?? 1, series = weeks > 1 ? newRecordId() : undefined;
    for (let i = 0; i < weeks; i++) {
      const when = { from: later(b.from, i), to: later(b.to, i) }, had = others.find((o) => overlap(o, when));
      if (had) { clash.push(had); continue; }
      rows.push({ id: newRecordId(), spaceId: space!.id, spaceName: space!.name, byId: me.id!, byName: me.name, what: b.what.trim().slice(0, 120), ...(b.people ? { people: b.people } : {}), ...when, state: space!.ask && !(await decides(me)) ? 'asked' : 'booked', ...(series ? { series } : {}), createdAt: now(), updatedAt: now() });
    }
    if (clash.length && !b.skip) return { booked: [], clash };
    await db.spaceBookings.bulkAdd(rows);
    return { booked: rows, clash };
  });
}
const decides = async (me: EmployeeProfile) => rank((await db.employees.get(me.id!))?.tier ?? me.tier) >= 2;
export const mayAnswer = (me: Pick<EmployeeProfile, 'id' | 'tier'>, b: SpaceBooking) => b.state === 'asked' && rank(me.tier) >= 2 && b.byId !== me.id;
export async function answerBooking(me: EmployeeProfile, id: string, yes: boolean, note = ''): Promise<void> {
  await db.transaction('rw', db.spaceBookings, async () => {
    const b = await db.spaceBookings.get(id);
    if (!b || b.state !== 'asked') throw new Error('Somebody has already dealt with that.');
    if (!mayAnswer(me, b)) throw new Error('A manager has to answer that.');
    if (yes && (await db.spaceBookings.where('spaceId').equals(b.spaceId).toArray()).some((o) => o.id !== b.id && o.state === 'booked' && overlap(o, b))) throw new Error('Somebody else has it then. Say no to this one, or cancel theirs first.');
    await db.spaceBookings.put({ ...b, state: yes ? 'booked' : 'declined', decidedBy: me.name, note: note.trim().slice(0, 200) || undefined, updatedAt: now() });
  });
}
export const mayCancel = (me: Pick<EmployeeProfile, 'id' | 'tier'>, b: SpaceBooking) => b.byId === me.id || rank(me.tier) >= 2;
/** Gives it back. `rest` does every later one that repeats with it. One that's finished stays as it was. */
export async function cancelBooking(me: EmployeeProfile, id: string, at: string, rest = false): Promise<number> {
  return db.transaction('rw', db.spaceBookings, async () => {
    const b = await db.spaceBookings.get(id);
    if (!b || !holds(b)) throw new Error('That’s already been cancelled.');
    if (!mayCancel(me, b)) throw new Error('Only whoever booked it, or a manager, can cancel it.');
    if (b.to <= at) throw new Error('That’s already finished.');
    const all = rest && b.series ? (await db.spaceBookings.toArray()).filter((o) => o.series === b.series && holds(o) && o.from >= b.from) : [b];
    await db.spaceBookings.bulkPut(all.map((o) => ({ ...o, state: 'cancelled' as const, decidedBy: me.name, updatedAt: now() })));
    return all.length;
  });
}

const first = (a: SpaceBooking, b: SpaceBooking) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
/** Bookings that lost out to one made earlier, on another computer. Every computer works out the same one. */
export function doubleBooked(all: SpaceBooking[], at: string): { mine: SpaceBooking; theirs: SpaceBooking }[] {
  const on = all.filter((b) => holds(b) && b.to > at).sort(first), kept: SpaceBooking[] = [], out: { mine: SpaceBooking; theirs: SpaceBooking }[] = [];
  for (const b of on) { const had = kept.find((k) => k.spaceId === b.spaceId && overlap(k, b)); if (had) out.push({ mine: b, theirs: had }); else kept.push(b); }
  return out.sort((a, b) => a.mine.from.localeCompare(b.mine.from));
}
/** What nobody has for the whole of a time, and is big enough. */
export function freeSpaces(spaces: Space[], all: SpaceBooking[], from: string, to: string, people?: number): Space[] {
  return spaces.filter((s) => !s.stopped && !(people && s.seats && s.seats < people) && !all.some((b) => b.spaceId === s.id && holds(b) && overlap(b, { from, to }))).sort((a, b) => (a.seats ?? 1e9) - (b.seats ?? 1e9) || a.name.localeCompare(b.name));
}
export const onDay = (all: SpaceBooking[], spaceId: string, day: string) => all.filter((b) => b.spaceId === spaceId && holds(b) && b.from < `${addDays(day, 1)}T00:00` && b.to > `${day}T00:00`).sort((a, b) => a.from.localeCompare(b.from));
/** Whether it's fit to use, going by Equipment. */
export function careOf(s: Space, equipment: Equipment[], log: EquipmentLog[], today: string): string | null {
  const e = s.equipmentId ? equipment.find((x) => x.id === s.equipmentId) : undefined;
  if (!e) return null;
  if (e.retired) return 'It’s been retired, under Equipment.';
  const due = nextService(e, log);
  return due && due < today ? 'Its service is overdue.' : null;
}
