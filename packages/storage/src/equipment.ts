// packages/storage/src/equipment.ts
//
// Equipment that needs looking after: a customer's boiler, or your own van or
// saw. What was done to it is kept in its own table, and when it's next due is
// worked out from that, so two people adding to its history don't clash.

import { db } from './db';
import { newRecordId } from './contract/ids';
import { addDays } from './invoicing';
import { occurrence } from './recurring';

export interface Equipment {
  id: string;
  name: string;
  /** Whose it is. Empty for your own. */
  contactId?: number;
  customerName?: string;
  serial?: string;
  /** The address, or where it's kept. */
  location?: string;
  /** Months between services. Empty if it isn't serviced on a schedule. */
  everyMonths?: number;
  /** The first service, before anything has been recorded. */
  firstDue?: string;
  warrantyUntil?: string;
  notes?: string;
  retired?: boolean;
  createdAt: string;
  updatedAt: string;
}
export type WorkKind = 'service' | 'repair';
export interface EquipmentLog { id: string; equipmentId: string; on: string; kind: WorkKind; note: string; by?: string; /** The job it was done on. */ jobId?: string; addedAt: string }

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const historyOf = (e: Pick<Equipment, 'id'>, log: EquipmentLog[]) => log.filter((l) => l.equipmentId === e.id).sort((a, b) => b.on.localeCompare(a.on) || b.addedAt.localeCompare(a.addedAt));

/** When it's next due: so many months after its last service. Repairs don't count as one. */
export function nextService(e: Equipment, log: EquipmentLog[]): string | null {
  if (e.retired || !e.everyMonths) return null;
  const last = historyOf(e, log).find((l) => l.kind === 'service');
  return last ? occurrence({ start: last.on, every: e.everyMonths, unit: 'month' }, 1) : e.firstDue || null;
}

export type Due = 'overdue' | 'soon' | 'later' | 'none';
export function dueState(next: string | null, today: string): Due {
  return !next ? 'none' : next < today ? 'overdue' : next <= addDays(today, 30) ? 'soon' : 'later';
}

export function equipmentProblem(e: Pick<Equipment, 'name' | 'everyMonths' | 'firstDue' | 'warrantyUntil'>): string | null {
  if (!e.name.trim()) return 'Say what it is.';
  if (e.everyMonths != null && (!Number.isInteger(e.everyMonths) || e.everyMonths < 1 || e.everyMonths > 120)) return 'Say how many months between services, from 1 to 120.';
  if (e.everyMonths && !DATE.test(e.firstDue || '')) return 'Choose when its first service is due.';
  if (e.warrantyUntil && !DATE.test(e.warrantyUntil)) return 'Check the warranty date.';
  return null;
}

export async function saveEquipment(e: Omit<Equipment, 'id' | 'createdAt' | 'updatedAt'>, id?: string): Promise<Equipment> {
  const problem = equipmentProblem(e);
  if (problem) throw new Error(problem);
  return db.transaction('rw', db.equipment, async () => {
    const was = id ? await db.equipment.get(id) : undefined;
    if (id && !was) throw new Error('That equipment no longer exists.');
    const at = new Date().toISOString();
    const row: Equipment = { ...(was ?? { id: newRecordId(), createdAt: at }), ...e, name: e.name.trim(), updatedAt: at };
    await db.equipment.put(row);
    return row;
  });
}

/** Adds to its history. Work done on a job has the job's ID, so it's only there once. */
export async function logWork(p: Omit<EquipmentLog, 'id' | 'addedAt'>, today: string): Promise<void> {
  if (!DATE.test(p.on) || p.on > today) throw new Error('Choose a day that isn’t in the future.');
  if (!p.note.trim()) throw new Error('Say what was done.');
  await db.equipmentLog.put({ ...p, note: p.note.trim(), id: p.jobId ? `job-${p.jobId}` : newRecordId(), addedAt: new Date().toISOString() });
}
