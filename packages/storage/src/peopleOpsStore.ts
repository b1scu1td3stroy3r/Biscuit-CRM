// packages/storage/src/peopleOpsStore.ts
// Saving starter/leaver checklists and compliance records, and the roster
// changes that go with them.

import { db, EmployeeProfile } from './db';
import { newRecordId } from './contract/ids';
import { buildChecklist, ChecklistKind, completeChecklist, ComplianceRecord, PeopleChecklist, toggleItem } from './peopleOps';

const now = () => new Date().toISOString();

export async function startChecklist(kind: ChecklistKind, emp: EmployeeProfile, date: string): Promise<PeopleChecklist> {
  if (emp.id == null) throw new Error('Save the person first.');
  const open = await db.peopleChecklists.where('employeeId').equals(emp.id).filter(c => c.kind === kind && c.status === 'open').first();
  if (open) return open;
  const c = buildChecklist(kind, { id: emp.id, name: emp.name }, date, newRecordId());
  await db.peopleChecklists.put(c);
  // Leaving: flag their customers and deals for handover straight away.
  if (kind === 'offboarding') await db.employees.update(emp.id, { handoverActive: true } as any);
  return c;
}

export async function tickItem(id: string, key: string, by: string) {
  const c = await db.peopleChecklists.get(id);
  if (!c) throw new Error('Checklist not found.');
  await db.peopleChecklists.put(toggleItem(c, key, by));
}

export async function setItemNote(id: string, key: string, note: string) {
  const c = await db.peopleChecklists.get(id);
  if (!c) return;
  await db.peopleChecklists.put({ ...c, updatedAt: now(), items: c.items.map(i => (i.key === key ? { ...i, note } : i)) });
}

/** Finish a checklist. Finishing offboarding makes the account dormant (records kept). */
export async function finishChecklist(id: string) {
  const c = await db.peopleChecklists.get(id);
  if (!c) throw new Error('Checklist not found.');
  const done = completeChecklist(c);
  await db.peopleChecklists.put(done);
  if (done.kind === 'offboarding') await db.employees.update(done.employeeId, { status: 'Dormant', handoverActive: true } as any);
}

export async function cancelChecklist(id: string) {
  const c = await db.peopleChecklists.get(id);
  if (!c || c.status !== 'open') return;
  await db.peopleChecklists.put({ ...c, status: 'cancelled', updatedAt: now() });
  if (c.kind === 'offboarding') await db.employees.update(c.employeeId, { handoverActive: false } as any);
}

export async function saveCompliance(r: Omit<ComplianceRecord, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }) {
  if (!r.title.trim()) throw new Error('Give it a name, for example "First aid at work".');
  if (r.expiresOn && r.completedOn && r.expiresOn < r.completedOn) throw new Error('The expiry date is before the date it was done.');
  const t = now();
  const prev = r.id ? await db.complianceRecords.get(r.id) : undefined;
  await db.complianceRecords.put({ ...r, id: r.id || newRecordId(), title: r.title.trim(), createdAt: prev?.createdAt || t, updatedAt: t } as ComplianceRecord);
}

export async function deleteCompliance(id: string) {
  await db.complianceRecords.delete(id);
}
