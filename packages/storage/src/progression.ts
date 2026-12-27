// packages/storage/src/progression.ts
// Levels and XP. Pure rules only: no database here, so they can be tested and
// shared by every screen.
//
// Ladders (agreed December 2026):
//   Staff                               10 levels
//   Team leaders and assistant managers  5 levels
//   Managers                             5 levels
//   Directors                            5 levels
//
// XP comes from real work (deal won, invoice paid, task done, ticket resolved),
// finished training, and awards from someone above you. Posting on the ticker,
// reacting, or adding a sticky note earns nothing.

export type Tier = 'Staff' | 'Team Leader' | 'Assistant Manager' | 'Manager' | 'Director';
export const TIERS: Tier[] = ['Staff', 'Team Leader', 'Assistant Manager', 'Manager', 'Director'];

export type LadderKey = 'staff' | 'supervisor' | 'manager' | 'director';

export interface Ladder {
  key: LadderKey;
  name: string;
  /** XP needed to reach each level; thresholds[0] is level 1 (0 XP). */
  thresholds: number[];
  titles: string[];
}

export const LADDERS: Record<LadderKey, Ladder> = {
  staff: {
    key: 'staff', name: 'Staff',
    thresholds: [0, 100, 250, 450, 700, 1000, 1350, 1750, 2200, 2700],
    titles: ['Starter', 'Finding your feet', 'Contributor', 'Reliable', 'Skilled', 'Proficient', 'Advanced', 'Expert', 'Senior', 'Master'],
  },
  supervisor: {
    key: 'supervisor', name: 'Team leaders and assistant managers',
    thresholds: [0, 300, 750, 1350, 2100],
    titles: ['New lead', 'Developing lead', 'Established lead', 'Senior lead', 'Lead mentor'],
  },
  manager: {
    key: 'manager', name: 'Managers',
    thresholds: [0, 400, 1000, 1800, 2800],
    titles: ['New manager', 'Developing manager', 'Established manager', 'Senior manager', 'Distinguished manager'],
  },
  director: {
    key: 'director', name: 'Directors',
    thresholds: [0, 500, 1250, 2250, 3500],
    titles: ['New director', 'Developing director', 'Established director', 'Senior director', 'Distinguished director'],
  },
};

export function normaliseTier(t: string | undefined | null): Tier {
  const s = (t || '').trim().toLowerCase();
  if (s === 'director' || s === 'managing director' || s === 'md') return 'Director';
  if (s === 'manager' || s === 'department head') return 'Manager';
  if (s === 'assistant manager' || s === 'deputy manager') return 'Assistant Manager';
  if (s === 'team leader' || s === 'team lead' || s === 'supervisor') return 'Team Leader';
  return 'Staff';
}

/** Can be chosen as someone's manager: by position, or by clearance for a roster set up before positions. */
export const canHaveReports = (e: { tier?: string; clearanceLevel?: number }) => normaliseTier(e.tier) !== 'Staff' || (e.clearanceLevel || 1) >= 2;

export function ladderFor(tier: Tier | string): Ladder {
  switch (normaliseTier(tier)) {
    case 'Director': return LADDERS.director;
    case 'Manager': return LADDERS.manager;
    case 'Team Leader':
    case 'Assistant Manager': return LADDERS.supervisor;
    default: return LADDERS.staff;
  }
}

/** Seniority used for scoping and award limits. Higher sees and awards more. */
export function rank(tier: Tier | string): number {
  return { Staff: 0, 'Team Leader': 1, 'Assistant Manager': 1, Manager: 2, Director: 3 }[normaliseTier(tier)];
}

export function isManagement(tier: Tier | string): boolean {
  return rank(tier) >= 1;
}

export interface Progress {
  ladder: Ladder;
  level: number;
  maxLevel: number;
  title: string;
  xp: number;
  /** XP where this level started and where the next begins (equal at the top). */
  levelStart: number;
  nextAt: number;
  /** 0-100 through the current level; 100 at the top. */
  percent: number;
  atTop: boolean;
}

export function progressFor(tier: Tier | string, xp: number): Progress {
  const ladder = ladderFor(tier);
  const x = Math.max(0, Math.floor(Number(xp) || 0));
  let i = 0;
  while (i + 1 < ladder.thresholds.length && x >= ladder.thresholds[i + 1]) i++;
  const atTop = i === ladder.thresholds.length - 1;
  const levelStart = ladder.thresholds[i];
  const nextAt = atTop ? levelStart : ladder.thresholds[i + 1];
  const percent = atTop ? 100 : Math.round(((x - levelStart) / (nextAt - levelStart)) * 100);
  return { ladder, level: i + 1, maxLevel: ladder.thresholds.length, title: ladder.titles[i], xp: x, levelStart, nextAt, percent, atTop };
}

// ---- The ticker ----

export interface TickerItem {
  id?: number;
  category: string;
  department: string;
  teamOf?: number;
  pinnedUntil?: string;
  createdAt: string;
}

export const TICKER_DAYS = 14;

/** What one person sees on the ticker: company-wide, their department, their team; pinned first, then newest. */
export function tickerFor<T extends TickerItem>(items: T[], me: Person | null, people: Person[], now = new Date()): T[] {
  const cutoff = new Date(now.getTime() - TICKER_DAYS * 86400000).toISOString();
  const nowIso = now.toISOString();
  const myManagers = new Set<number>();
  if (me) {
    let cur: Person | undefined = me;
    const guard = new Set<number>();
    while (cur?.primaryManagerId != null && !guard.has(cur.primaryManagerId)) {
      guard.add(cur.primaryManagerId); myManagers.add(cur.primaryManagerId);
      cur = people.find((p) => p.id === cur!.primaryManagerId);
    }
    (me.matrixManagerIds || []).forEach((m) => myManagers.add(m));
  }
  const seesAll = !!me && rank(me.tier) >= 3;
  // Managers also see announcements made to teams below them.
  const below = new Set(me ? scopeOf(me, people).map((p) => p.id) : []);
  const visible = items.filter((i) => {
    const pinned = !!i.pinnedUntil && i.pinnedUntil >= nowIso;
    if (!pinned && i.createdAt < cutoff) return false;
    if (seesAll) return true;
    if (i.teamOf != null) return !!me && (i.teamOf === me.id || myManagers.has(i.teamOf) || below.has(i.teamOf));
    return i.department === 'Company-Wide' || (!!me && i.department === me.department);
  });
  const isPinned = (i: T) => !!i.pinnedUntil && i.pinnedUntil >= nowIso;
  return visible.sort((a, b) => (Number(isPinned(b)) - Number(isPinned(a))) || b.createdAt.localeCompare(a.createdAt));
}

export type AnnouncementAudience = 'company' | 'department' | 'team';

/** Team leaders and assistant managers can announce to their team; managers also to their department; directors to everyone. */
export function audiencesFor(tier: Tier | string): AnnouncementAudience[] {
  const r = rank(tier);
  if (r >= 3) return ['company', 'department', 'team'];
  if (r === 2) return ['department', 'team'];
  if (r === 1) return ['team'];
  return [];
}

// ---- Where XP comes from ----

export type XpSource = 'deal_won' | 'invoice_paid' | 'task_done' | 'ticket_resolved' | 'order_dispatched' | 'training' | 'manager_award';
export type WorkSource = Exclude<XpSource, 'training' | 'manager_award'>;

export const XP_RULES: Record<WorkSource, { xp: number; label: string }> = {
  deal_won: { xp: 100, label: 'Deal won' },
  invoice_paid: { xp: 40, label: 'Invoice paid in full' },
  task_done: { xp: 15, label: 'Task completed' },
  ticket_resolved: { xp: 15, label: 'Ticket resolved' },
  order_dispatched: { xp: 15, label: 'Order dispatched' },
};

/** Most XP one award can give, by the giver's tier. */
export function awardLimit(giverTier: Tier | string): number {
  return [0, 50, 100, 200][rank(giverTier)];
}

export interface Person {
  id?: number;
  name: string;
  tier: Tier | string;
  department: string;
  primaryManagerId?: number;
  matrixManagerIds?: number[];
}

/** Everyone who reports to `managerId`, directly or further down. */
export function reportsOf<T extends Person>(managerId: number, people: T[]): T[] {
  const out: T[] = [];
  const seen = new Set<number>([managerId]);
  let frontier = [managerId];
  while (frontier.length) {
    const next: number[] = [];
    for (const p of people) {
      if (p.id == null || seen.has(p.id)) continue;
      const managers = [p.primaryManagerId, ...(p.matrixManagerIds || [])];
      if (managers.some((m) => m != null && frontier.includes(m))) {
        seen.add(p.id); out.push(p); next.push(p.id);
      }
    }
    frontier = next;
  }
  return out;
}

/**
 * Who a person manages in Biscuit:
 * - team leaders and assistant managers: the people who report to them
 * - managers: their department, plus anyone who reports to them
 * - directors: everyone
 * Never themselves.
 */
export function scopeOf<T extends Person>(me: T, people: T[]): T[] {
  const r = rank(me.tier);
  if (r <= 0) return [];
  const others = people.filter((p) => p.id !== me.id);
  if (r >= 3) return others;
  const reports = reportsOf(me.id!, people);
  if (r === 1) return reports;
  const ids = new Set(reports.map((p) => p.id));
  return others.filter((p) => ids.has(p.id) || (p.department === me.department && rank(p.tier) < r));
}

export function canAward(giver: Person, receiver: Person, amount: number, people: Person[]): { ok: true } | { ok: false; reason: string } {
  if (giver.id != null && giver.id === receiver.id) return { ok: false, reason: "You can't award XP to yourself." };
  if (!isManagement(giver.tier)) return { ok: false, reason: 'Only team leaders and above can award XP.' };
  if (!(amount > 0) || !Number.isInteger(amount)) return { ok: false, reason: 'Award a whole number of XP.' };
  const limit = awardLimit(giver.tier);
  if (amount > limit) return { ok: false, reason: `You can award up to ${limit} XP at a time.` };
  if (!scopeOf(giver, people).some((p) => p.id === receiver.id)) return { ok: false, reason: `${receiver.name} isn't in your team.` };
  return { ok: true };
}

/** What a tier change does to XP: a promotion starts the new ladder at zero, lifetime XP is kept separately. */
export function onTierChange(oldTier: Tier | string, newTier: Tier | string, xp: number): { xp: number; promoted: boolean } {
  if (ladderFor(oldTier).key === ladderFor(newTier).key) return { xp, promoted: false };
  return { xp: 0, promoted: rank(newTier) > rank(oldTier) };
}
