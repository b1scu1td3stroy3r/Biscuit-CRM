// packages/storage/src/itRegister.ts
//
// What the business's IT is made of: kit, software and who can get into it,
// backups made outside Biscuit CRM, changes to systems, and security incidents.
//
// Biscuit CRM can't reach any of these systems. It keeps the list, and says
// what's been left: a leaver who still has a laptop, a backup nobody has
// checked, a renewal about to go through. Passwords never belong in here.
//
// Everything but incidents is shared by team sync. Incidents stay on the
// computer they're written on, because a note about a break-in could name
// people and say how it was done.

import { country } from './country';
import { newRecordId } from './contract/ids';
import { db } from './db';
import { addDays, daysBetween } from './invoicing';

interface Kept { id: string; name: string; notes?: string; createdAt: string; updatedAt: string; by?: string }

export const DEVICE_TYPES = ['Laptop', 'Desktop', 'Phone', 'Tablet', 'Printer', 'Server or NAS', 'Network', 'Other'] as const;
export const DEVICE_STATES = { use: 'In use', spare: 'Spare', repair: 'Being repaired', gone: 'Sold, recycled or lost' } as const;
export interface Device extends Kept {
  kind: 'device';
  type: (typeof DEVICE_TYPES)[number];
  state: keyof typeof DEVICE_STATES;
  serial?: string;
  holderId?: number;
  boughtOn?: string;
  warrantyUntil?: string;
  /** When its maker stops sending security updates. */
  updatesEnd?: string;
  /** When somebody last looked that its updates were installed. */
  updatesChecked?: string;
  encrypted?: 'yes' | 'no';
}
export interface Software extends Kept {
  kind: 'software';
  supplier?: string;
  /** How many people it's paid for. Empty when that isn't limited. */
  seats?: number;
  /** Everyone who can get into it. */
  peopleIds: number[];
  cost?: number;
  every?: 'month' | 'year';
  renewsOn?: string;
  /** Days before the renewal by which it has to be cancelled. */
  noticeDays?: number;
  ended?: boolean;
}
export interface BackupRun { id: string; on: string; what: 'ran' | 'restored'; ok: boolean; note?: string; by?: string }
export interface OtherBackup extends Kept { kind: 'backup'; where?: string; everyDays: number; runs: BackupRun[]; stopped?: boolean }
export const CHANGE_STATES = { asked: 'Waiting for a yes', agreed: 'Agreed', refused: 'Turned down', done: 'Done', undone: 'Undone' } as const;
export interface Change extends Kept { kind: 'change'; why: string; undo: string; plannedOn?: string; state: keyof typeof CHANGE_STATES; decidedBy?: string; decidedAt?: string; result?: string }
export type ItItem = Device | Software | OtherBackup | Change;

export interface Incident extends Kept {
  /** When somebody first knew, as an ISO time: the clock for reporting starts here. */
  foundAt: string;
  what: string;
  personalData: 'yes' | 'no' | 'unsure';
  /** What was decided about telling the regulator. */
  report: 'undecided' | 'reported' | 'not_needed';
  reportWhy?: string;
  state: 'open' | 'closed';
  steps: { id: string; at: string; text: string; by?: string }[];
}

/** Hours the UK's ICO, and regulators under the GDPR, give from knowing about a breach. */
export const REPORT_HOURS = 72;
export const UPDATES_CHECK_DAYS = 60;
export const RESTORE_TEST_DAYS = 180;
const SOON = 30, UPDATES_SOON = 90, KEEP_RUNS = 30;

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const dateOk = (d?: string) => !d || (/^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d);

export function itemProblem(i: ItItem): string | null {
  if (!i.name.trim()) return 'Give it a name.';
  if (i.kind === 'device') {
    if (![i.boughtOn, i.warrantyUntil, i.updatesEnd, i.updatesChecked].every(dateOk)) return 'One of the dates isn’t right.';
    if (i.holderId != null && i.state !== 'use') return 'Only kit that’s in use can be with somebody. Take it back from them first.';
  }
  if (i.kind === 'software') {
    if (!dateOk(i.renewsOn)) return 'The renewal date isn’t right.';
    if (i.seats != null && !(Number.isInteger(i.seats) && i.seats > 0)) return 'How many people it’s for has to be a whole number.';
    if (i.cost != null && !(Number.isFinite(i.cost) && i.cost >= 0)) return 'The cost has to be a number.';
    if (i.noticeDays != null && !(Number.isInteger(i.noticeDays) && i.noticeDays >= 0 && i.noticeDays <= 730)) return 'Notice has to be a whole number of days.';
  }
  if (i.kind === 'backup' && !(Number.isInteger(i.everyDays) && i.everyDays >= 1 && i.everyDays <= 366)) return 'Say how often it should run, from every day to once a year.';
  if (i.kind === 'change') {
    if (!i.why.trim()) return 'Say why it’s needed.';
    if (!i.undo.trim()) return 'Say how you’d undo it if it goes wrong.';
    if (!dateOk(i.plannedOn)) return 'The date isn’t right.';
  }
  return null;
}

export async function saveItem<T extends ItItem>(i: T, by?: string, now = new Date().toISOString()): Promise<T> {
  const problem = itemProblem(i);
  if (problem) throw new Error(problem);
  const row = { ...i, id: i.id || newRecordId(), name: i.name.trim(), createdAt: i.createdAt || now, updatedAt: now, by: i.by || by };
  if (row.kind === 'software') row.peopleIds = [...new Set(row.peopleIds)];
  await db.itItems.put(row);
  return row;
}

/** Reads it afresh first, so a button can't put back what a colleague has just changed. */
async function change<K extends ItItem['kind']>(id: string, kind: K, f: (i: Extract<ItItem, { kind: K }>) => Extract<ItItem, { kind: K }>): Promise<void> {
  await db.transaction('rw', db.itItems, async () => {
    const i = await db.itItems.get(id);
    if (!i || i.kind !== kind) throw new Error('That isn’t here any more.');
    await db.itItems.put({ ...f(i as Extract<ItItem, { kind: K }>), updatedAt: new Date().toISOString() });
  });
}

// ---------------------------------------------------------------- people

export interface Has { devices: Device[]; software: Software[] }
export function whatTheyHave(items: ItItem[], personId: number): Has {
  return {
    devices: items.filter((i): i is Device => i.kind === 'device' && i.state === 'use' && i.holderId === personId),
    software: items.filter((i): i is Software => i.kind === 'software' && !i.ended && i.peopleIds.includes(personId)),
  };
}
export const hasAnything = (h: Has) => h.devices.length + h.software.length > 0;

interface Person { id?: number; name: string; status: string; handoverActive?: boolean }
/** On their way out, or gone. Starting a leaver's checklist sets handoverActive. */
export const isLeaving = (p: Person) => p.status === 'Dormant' || p.handoverActive === true;

export async function giveBack(id: string): Promise<void> {
  await change(id, 'device', (d) => {
    // Team sync keeps a link to somebody who isn't on this computer. Giving it back ends that one too.
    const { syncRefs, ...rest } = d as Device & { syncRefs?: Record<string, unknown> };
    const kept = Object.fromEntries(Object.entries(syncRefs ?? {}).filter(([f]) => f !== 'holderId'));
    return { ...rest, ...(Object.keys(kept).length ? { syncRefs: kept } : {}), holderId: undefined, state: 'spare' };
  });
}
/** Takes somebody off a system's list. It doesn't lock them out: that's done in the system itself. */
export async function removeAccess(id: string, personId: number): Promise<void> {
  await change(id, 'software', (s) => ({ ...s, peopleIds: s.peopleIds.filter((x) => x !== personId) }));
}
/** Puts a starter on the list for whatever a colleague uses. Kit isn't copied. Returns the names of what was added. */
export async function sameAccessAs(fromId: number, toId: number): Promise<string[]> {
  if (fromId === toId) throw new Error('Choose somebody else to copy from.');
  return db.transaction('rw', db.itItems, async () => {
    const add = whatTheyHave(await db.itItems.toArray(), fromId).software.filter((s) => !s.peopleIds.includes(toId)), now = new Date().toISOString();
    await db.itItems.bulkPut(add.map((s) => ({ ...s, peopleIds: [...s.peopleIds, toId], updatedAt: now })));
    return add.map((s) => s.name);
  });
}

// ---------------------------------------------------------------- software

export const yearlyCost = (items: ItItem[]): number => Math.round(items.reduce((t, i) => t + (i.kind === 'software' && !i.ended && i.cost ? i.cost * (i.every === 'year' ? 1 : 12) : 0), 0) * 100) / 100;
/** The last day to cancel before it renews. */
export const decideBy = (s: Pick<Software, 'renewsOn' | 'noticeDays'>): string | null => (s.renewsOn ? addDays(s.renewsOn, -(s.noticeDays ?? 0)) : null);

// ---------------------------------------------------------------- backups

export const lastRun = (b: OtherBackup, what: BackupRun['what'], ok?: boolean): BackupRun | undefined => b.runs.filter((r) => r.what === what && (ok === undefined || r.ok === ok)).sort((x, y) => y.on.localeCompare(x.on))[0];
export async function recordRun(id: string, r: Omit<BackupRun, 'id'>, today: string): Promise<void> {
  if (!r.on || !dateOk(r.on)) throw new Error('Choose the day.');
  if (r.on > today) throw new Error('That day hasn’t happened yet.');
  await change(id, 'backup', (b) => {
    const all = [...b.runs, { ...r, note: r.note?.trim() || undefined, id: newRecordId() }].sort((x, y) => y.on.localeCompare(x.on));
    // Kept separately, so a year of nightly runs can't push out the one time it was restored.
    return { ...b, runs: (['ran', 'restored'] as const).flatMap((w) => all.filter((x) => x.what === w).slice(0, KEEP_RUNS)) };
  });
}

// ---------------------------------------------------------------- changes

/** Whoever asked can't also say yes, unless they work alone. */
export const mayDecide = (c: Pick<Change, 'by' | 'state'>, me: string, people: number) => c.state === 'asked' && (c.by !== me || people <= 1);
export async function decide(id: string, yes: boolean, me: string, people: number): Promise<void> {
  await change(id, 'change', (c) => {
    if (c.state !== 'asked') throw new Error('Somebody has already answered this.');
    if (!mayDecide(c, me, people)) throw new Error('Somebody other than the person who asked has to agree to it.');
    return { ...c, state: yes ? 'agreed' : 'refused', decidedBy: me, decidedAt: new Date().toISOString() };
  });
}
export async function finishChange(id: string, worked: boolean, result: string): Promise<void> {
  await change(id, 'change', (c) => {
    if (c.state !== 'agreed') throw new Error('It has to be agreed first.');
    return { ...c, state: worked ? 'done' : 'undone', result: result.trim() || undefined };
  });
}

// ---------------------------------------------------------------- incidents

export async function saveIncident(i: Omit<Incident, 'id' | 'createdAt' | 'updatedAt'> & Partial<Kept>, by?: string, now = new Date().toISOString()): Promise<Incident> {
  if (!i.name.trim()) throw new Error('Say what happened, in a few words.');
  if (Number.isNaN(Date.parse(i.foundAt))) throw new Error('Say when you found out.');
  if (Date.parse(i.foundAt) > Date.parse(now) + 60_000) throw new Error('That time hasn’t happened yet.');
  if (i.report === 'not_needed' && i.personalData !== 'no' && !i.reportWhy?.trim()) throw new Error('Write down why it doesn’t need reporting. You could be asked.');
  if (i.state === 'closed' && i.personalData === 'unsure') throw new Error('Decide whether anyone’s personal details were involved before you close it.');
  if (i.state === 'closed' && i.personalData === 'yes' && i.report === 'undecided') throw new Error('Decide whether it needs reporting before you close it.');
  const row: Incident = { ...i, id: i.id || newRecordId(), name: i.name.trim(), createdAt: i.createdAt || now, updatedAt: now, by: i.by || by };
  await db.securityIncidents.put(row);
  return row;
}
export async function addStep(id: string, text: string, by?: string, now = new Date().toISOString()): Promise<void> {
  if (!text.trim()) throw new Error('Write what was done.');
  await db.transaction('rw', db.securityIncidents, async () => {
    const i = await db.securityIncidents.get(id);
    if (!i) throw new Error('That isn’t here any more.');
    await db.securityIncidents.put({ ...i, steps: [...i.steps, { id: newRecordId(), at: now, text: text.trim(), by }], updatedAt: now });
  });
}
/** Whole hours left to report it, below zero once it's late. Null when there's nothing left to decide. */
export function hoursToReport(i: Pick<Incident, 'foundAt' | 'personalData' | 'report'>, now = Date.now()): number | null {
  return i.personalData === 'no' || i.report !== 'undecided' ? null : Math.floor((Date.parse(i.foundAt) + REPORT_HOURS * 3_600_000 - now) / 3_600_000);
}
export const reportAdvice = (): string => (country() === 'GB'
  ? 'If people’s personal details were lost, seen or changed, UK law gives you 72 hours from finding out to tell the ICO, unless it’s unlikely to harm anyone. If it’s likely to harm them badly, you have to tell them too. The ICO’s website has a self-assessment. This isn’t legal advice.'
  : 'If people’s personal details were lost, seen or changed, you may have to tell a regulator, and them. Many countries give you 72 hours or less, so check the rules where you are. The clock here counts 72 hours. This isn’t legal advice.');

// ---------------------------------------------------------------- what needs doing

export type Where = 'devices' | 'software' | 'people' | 'backups' | 'changes' | 'incidents';
export interface Todo { id: string; urgent: boolean; text: string; where: Where; personId?: number }

export function whatNeedsDoing(items: ItItem[], incidents: Incident[], people: Person[], today: string, now = Date.now()): Todo[] {
  const out: Todo[] = [];
  const add = (id: string, urgent: boolean, where: Where, text: string, personId?: number) => out.push({ id, urgent, where, text, personId });
  for (const i of incidents) {
    if (i.state === 'closed') continue;
    const h = hoursToReport(i, now);
    if (h === null) add(`${i.id}:open`, false, 'incidents', `${i.name}: still open`);
    else add(`${i.id}:report`, true, 'incidents', h < 0 ? `${i.name}: the 72 hours to report it have passed. Decide now` : `${i.name}: decide whether to report it, ${h < 1 ? 'less than an hour' : plural(h, 'hour')} left`);
  }
  for (const p of people) {
    if (p.id == null || !isLeaving(p)) continue;
    const h = whatTheyHave(items, p.id);
    if (!hasAnything(h)) continue;
    const list = [h.devices.length && plural(h.devices.length, 'device'), h.software.length && `access to ${plural(h.software.length, 'system')}`].filter(Boolean).join(' and ');
    add(`person:${p.id}`, p.status === 'Dormant', 'people', `${p.name} ${p.status === 'Dormant' ? 'has left and still has' : 'is leaving and has'} ${list}`, p.id);
  }
  for (const i of items) {
    if (i.kind === 'device' && i.state !== 'gone') {
      if (i.updatesEnd) { const d = daysBetween(today, i.updatesEnd); if (d < 0) add(`${i.id}:end`, true, 'devices', `${i.name} no longer gets security updates`); else if (d <= UPDATES_SOON) add(`${i.id}:end`, false, 'devices', `${i.name} stops getting security updates in ${plural(d, 'day')}`); }
      if (i.updatesChecked && daysBetween(i.updatesChecked, today) > UPDATES_CHECK_DAYS && !(i.updatesEnd && i.updatesEnd < today)) add(`${i.id}:check`, false, 'devices', `${i.name}: nobody has checked its updates for ${plural(daysBetween(i.updatesChecked, today), 'day')}`);
      if (i.encrypted === 'no' && i.state === 'use' && ['Laptop', 'Phone', 'Tablet'].includes(i.type)) add(`${i.id}:enc`, false, 'devices', `${i.name} isn’t encrypted, so whoever finds it could read what’s on it`);
      if (i.warrantyUntil) { const d = daysBetween(today, i.warrantyUntil); if (d >= 0 && d <= SOON) add(`${i.id}:war`, false, 'devices', `${i.name}: the warranty ends in ${plural(d, 'day')}`); }
    }
    if (i.kind === 'software' && !i.ended) {
      const by = decideBy(i);
      if (by && i.renewsOn! < today) add(`${i.id}:renew`, false, 'software', `${i.name}: its renewal date has passed. Put in the next one`);
      else if (by) { const d = daysBetween(today, by); if (d < 0) add(`${i.id}:renew`, false, 'software', `${i.name} renews in ${plural(daysBetween(today, i.renewsOn!), 'day')}, and it’s too late to cancel in time`); else if (d <= SOON) add(`${i.id}:renew`, d <= 7, 'software', `${i.name}: ${plural(d, 'day')} left to decide before it renews`); }
      if (i.seats && i.peopleIds.length > i.seats) add(`${i.id}:seats`, false, 'software', `${i.name}: ${i.peopleIds.length} people use it and it’s paid for ${i.seats}`);
    }
    if (i.kind === 'backup' && !i.stopped) {
      const last = lastRun(i, 'ran'), good = lastRun(i, 'ran', true), tested = lastRun(i, 'restored', true), tried = lastRun(i, 'restored');
      if (last && !last.ok) add(`${i.id}:ran`, true, 'backups', `${i.name}: the last backup failed`);
      else if (!good) add(`${i.id}:ran`, true, 'backups', `${i.name}: no backup recorded yet`);
      else if (daysBetween(good.on, today) > i.everyDays) add(`${i.id}:ran`, true, 'backups', `${i.name}: ${plural(daysBetween(good.on, today), 'day')} since the last good backup, and it should be every ${i.everyDays === 1 ? 'day' : plural(i.everyDays, 'day')}`);
      if (tried && !tried.ok) add(`${i.id}:test`, true, 'backups', `${i.name}: the last try at restoring it failed`);
      else if (good && (!tested || daysBetween(tested.on, today) > RESTORE_TEST_DAYS)) add(`${i.id}:test`, false, 'backups', `${i.name}: ${tested ? 'not tested for six months' : 'never tested'}. Restore something from it to be sure`);
    }
    if (i.kind === 'change') {
      if (i.state === 'asked') add(`${i.id}:ask`, false, 'changes', `${i.name}: waiting for somebody to agree`);
      if (i.state === 'agreed' && i.plannedOn && i.plannedOn < today) add(`${i.id}:late`, false, 'changes', `${i.name}: its day has passed. Say how it went`);
    }
  }
  return out.sort((a, b) => Number(b.urgent) - Number(a.urgent));
}
