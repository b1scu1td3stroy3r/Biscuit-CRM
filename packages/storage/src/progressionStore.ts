// packages/storage/src/progressionStore.ts
// Saves XP awards, level-ups, promotions and announcements. Rules live in progression.ts.

import { db, EmployeeProfile, NewsItem, XpEvent } from './db';
import {
  AnnouncementAudience, WorkSource, XP_RULES, XpSource, audiencesFor, canAward, normaliseTier, onTierChange, progressFor, Tier,
} from './progression';

const now = () => new Date().toISOString();

export interface AwardResult { event: XpEvent; levelledUp: boolean; level: number; title: string }

/**
 * Gives XP once per `key`. Returns null if that key has already paid out, or the person doesn't exist.
 * A level-up goes on the ticker.
 */
export async function awardXp(input: { employeeId: number; amount: number; source: XpSource; reason: string; key: string; awardedBy?: string }): Promise<AwardResult | null> {
  const amount = Math.floor(input.amount);
  if (!(amount > 0)) return null;
  const result = await saveAward(input, amount);
  // Lets the header and hub update straight away.
  if (result && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('biscuit:xp', { detail: { employeeId: input.employeeId } }));
  return result;
}

function saveAward(input: { employeeId: number; source: XpSource; reason: string; key: string; awardedBy?: string }, amount: number): Promise<AwardResult | null> {
  return db.transaction('rw', db.employees, db.xpEvents, db.newsFeed, async () => {
    if (await db.xpEvents.where('key').equals(input.key).count()) return null;
    const emp = await db.employees.get(input.employeeId);
    if (!emp) return null;
    const before = progressFor(emp.tier, emp.xp || 0);
    const xp = (emp.xp || 0) + amount;
    const after = progressFor(emp.tier, xp);
    await db.employees.update(emp.id!, { xp, level: after.level, lifetimeXp: (emp.lifetimeXp ?? emp.xp ?? 0) + amount });
    const event: XpEvent = { key: input.key, employeeId: emp.id!, employeeName: emp.name, amount, source: input.source, reason: input.reason, awardedBy: input.awardedBy, createdAt: now() };
    event.id = await db.xpEvents.add(event);
    const levelledUp = after.level > before.level;
    if (levelledUp) {
      await db.newsFeed.add({
        title: `${emp.name} reached level ${after.level}: ${after.title}`,
        content: `${after.ladder.name} ladder, level ${after.level} of ${after.maxLevel}.`,
        category: 'Level Up', department: 'Company-Wide', actor: 'Biscuit', subjectId: emp.id, createdAt: now(), reactions: {},
      });
    }
    return { event, levelledUp, level: after.level, title: after.title };
  });
}

/** XP for real work, paid once per item (the key names the thing done, e.g. the invoice number). */
export function recordWork(employeeId: number | undefined, source: WorkSource, itemKey: string, what: string) {
  if (employeeId == null) return Promise.resolve(null);
  const rule = XP_RULES[source];
  return awardXp({ employeeId, amount: rule.xp, source, reason: `${rule.label}: ${what}`, key: `${source}:${itemKey}` });
}

/** An award from someone above you, with a reason. */
export async function managerAward(giver: EmployeeProfile, receiverId: number, amount: number, reason: string) {
  const people = await db.employees.toArray();
  const receiver = people.find((p) => p.id === receiverId);
  if (!receiver) throw new Error('That person is no longer on the roster.');
  const ok = canAward(giver, receiver, amount, people);
  if (!ok.ok) throw new Error((ok as { reason: string }).reason);
  if (!reason.trim()) throw new Error('Say what the award is for.');
  return awardXp({
    employeeId: receiverId, amount, source: 'manager_award', reason: reason.trim(), awardedBy: giver.name,
    key: `manager_award:${giver.id}:${receiverId}:${Date.now()}`,
  });
}

/** Changes someone's tier. Moving to a different ladder starts it at zero; a promotion goes on the ticker. */
export async function changeTier(employeeId: number, newTier: Tier, by: string) {
  const emp = await db.employees.get(employeeId);
  if (!emp) throw new Error('That person is no longer on the roster.');
  const oldTier = normaliseTier(emp.tier);
  if (oldTier === newTier) return emp;
  const { xp, promoted } = onTierChange(oldTier, newTier, emp.xp || 0);
  const lifetimeXp = emp.lifetimeXp ?? emp.xp ?? 0;
  await db.employees.update(employeeId, { tier: newTier, xp, level: progressFor(newTier, xp).level, lifetimeXp });
  if (promoted) {
    await db.newsFeed.add({
      title: `Congratulations ${emp.name}: promoted to ${newTier}`, content: `Announced by ${by}.`,
      category: 'Promotion', department: 'Company-Wide', actor: by, subjectId: emp.id, createdAt: now(), reactions: {},
    });
  }
  return { ...emp, tier: newTier, xp, lifetimeXp };
}

export async function postAnnouncement(author: EmployeeProfile, a: { title: string; content?: string; audience: AnnouncementAudience; pinDays?: number }) {
  if (!audiencesFor(author.tier).includes(a.audience)) throw new Error(`As ${normaliseTier(author.tier)} you can't announce to ${a.audience === 'company' ? 'the whole company' : `your ${a.audience}`}.`);
  const title = a.title.trim();
  if (!title) throw new Error('Give the announcement a headline.');
  const item: NewsItem = {
    title, content: (a.content || '').trim(), category: 'Announcement', actor: author.name, createdAt: now(), reactions: {},
    department: a.audience === 'company' ? 'Company-Wide' : author.department,
    teamOf: a.audience === 'team' ? author.id : undefined,
    pinnedUntil: a.pinDays ? new Date(Date.now() + a.pinDays * 86400000).toISOString() : undefined,
  };
  item.id = await db.newsFeed.add(item);
  return item;
}

/**
 * A win for the ticker, once per deal (`ref` names it). Moving a deal back and
 * winning it again isn't a second win, just as it doesn't earn XP twice.
 */
export async function postWin(title: string, content: string, actor: string, department: string, subjectId?: number, ref?: string) {
  if (ref && ((await db.xpEvents.where('key').equals(`deal_won:${ref}`).count()) || (await db.newsFeed.filter((n) => n.category === 'Win' && n.ref === ref).count()))) return undefined;
  return db.newsFeed.add({ title, content, category: 'Win', department: department as NewsItem['department'], actor, subjectId, ref, createdAt: now(), reactions: {} });
}

export async function react(itemId: number, emoji: string) {
  const item = await db.newsFeed.get(itemId);
  if (!item) return;
  await db.newsFeed.update(itemId, { reactions: { ...(item.reactions || {}), [emoji]: ((item.reactions || {})[emoji] || 0) + 1 } });
}

export async function xpHistory(employeeId: number, limit = 50) {
  const rows = await db.xpEvents.where('employeeId').equals(employeeId).toArray();
  return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
}
