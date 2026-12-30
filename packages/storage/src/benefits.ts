// packages/storage/src/benefits.ts
//
// What staff get besides their pay: what's offered, which everyone can read,
// and who has it and what it costs, which they can't.
//
// Whether somebody has health cover or a loan is their business. So
// `benefitsHeld` must never be added to SYNCED_TABLES (tests/peopleTools.test.ts
// checks). It stays on this computer and in its backups.

import { newRecordId } from './contract/ids';
import { db } from './db';

export interface Benefit { id: string; name: string; what: string; /** Who can have it. */ who?: string; /** How to ask for it. */ how?: string; link?: string; stopped?: boolean; createdAt: string; updatedAt: string }
export interface Held { id: string; benefitId: string; employeeId: number; employeeName: string; since: string; until?: string; /** A month, to the business. */ cost?: number; /** A month, from their pay. */ theirs?: number; updatedAt: string }
const p = (n: unknown) => Math.round((Number(n) || 0) * 100), now = () => new Date().toISOString();
const isDay = (d: unknown): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d));
/** Only a web address is ever a link, whatever a shared record says. */
export const safeLink = (s?: string) => { try { const u = new URL(s ?? ''); return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : undefined; } catch { return undefined; } };

export async function saveBenefit(b: Pick<Benefit, 'name' | 'what' | 'who' | 'how' | 'link'>, id?: string): Promise<Benefit> {
  if (!b.name.trim()) throw new Error('Give it a name.');
  if (!b.what.trim()) throw new Error('Say what it is.');
  if (b.link?.trim() && !safeLink(b.link.trim())) throw new Error('The link has to start with https://.');
  return db.transaction('rw', db.benefits, async () => {
    const was = id ? await db.benefits.get(id) : undefined;
    if (id && !was) throw new Error('That isn’t here any more.');
    const t = (s?: string) => s?.trim() || undefined, row: Benefit = { ...(was ?? { id: newRecordId(), createdAt: now() }), name: b.name.trim(), what: b.what.trim(), who: t(b.who), how: t(b.how), link: b.link?.trim() ? safeLink(b.link.trim()) : undefined, updatedAt: now() };
    await db.benefits.put(row);
    return row;
  });
}
export const setStopped = (id: string, stopped: boolean) => db.benefits.update(id, { stopped: stopped || undefined, updatedAt: now() });
export async function deleteBenefit(id: string): Promise<void> {
  await db.transaction('rw', db.benefits, db.benefitsHeld, async () => {
    if (await db.benefitsHeld.where('benefitId').equals(id).count()) throw new Error('People have had this one. Stop offering it instead, so the record stays.');
    await db.benefits.delete(id);
  });
}
export const has = (h: Held, today: string) => h.since <= today && (!h.until || h.until >= today);
export async function giveBenefit(h: Omit<Held, 'id' | 'updatedAt'>): Promise<void> {
  if (!isDay(h.since)) throw new Error('Say when it starts.');
  for (const n of [h.cost, h.theirs]) if (n !== undefined && !(Number.isFinite(n) && n >= 0)) throw new Error('The costs have to be numbers, or empty.');
  await db.transaction('rw', db.benefitsHeld, async () => {
    if ((await db.benefitsHeld.where('benefitId').equals(h.benefitId).toArray()).some((x) => x.employeeId === h.employeeId && (!x.until || x.until >= h.since))) throw new Error(`${h.employeeName} already has that.`);
    await db.benefitsHeld.add({ ...h, id: newRecordId(), updatedAt: now() });
  });
}
export async function endBenefit(id: string, until: string): Promise<void> {
  const h = await db.benefitsHeld.get(id);
  if (!h) throw new Error('That isn’t here any more.');
  if (!isDay(until) || until < h.since) throw new Error('It can’t end before it started.');
  await db.benefitsHeld.update(id, { until, updatedAt: now() });
}
export interface BenefitSums { people: number; cost: number; missing: number }
export function benefitSums(held: Held[], today: string): BenefitSums {
  const on = held.filter((h) => has(h, today));
  return { people: new Set(on.map((h) => h.employeeId)).size, cost: on.reduce((t, h) => t + p(h.cost), 0) / 100, missing: on.filter((h) => h.cost === undefined).length };
}
/** People who've left and still have something that costs money. */
export const leftWith = (held: Held[], people: { id?: number; status: string }[], today: string) => held.filter((h) => has(h, today) && !h.until && !people.some((x) => x.id === h.employeeId && x.status !== 'Dormant'));
