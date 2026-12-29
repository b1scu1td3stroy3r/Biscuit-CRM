// packages/storage/src/chatRules.ts
//
// Automations for Messages: when something happens in the business, at a set
// time, or when someone says something, post a message or add a task. Like the
// ones on boards, each runs on the computer that switched it on, while Biscuit
// is open there.
//
// Everything they make has an ID worked out from what set it off, so doing the
// same thing again, after a crash or in a second tab, changes nothing. They
// never react to bots or to each other, so they can't go round in circles.

import { locale } from './country';
import { BoardTask, db, EmployeeProfile, InventoryItem } from './db';
import { automationDevice } from './automationRunner';
import { newRecordId } from './contract/ids';
import type { Job } from './jobs';
import { DECISION, isBot, LinkKind, Message, Reaction, RecordLink } from './messages';
import { Chat, linkTo, loadChat, sayAs } from './messageStore';
import { cleanShared, SharedRule } from './chatBots';
import { loadTeamSyncSettings, teamSyncStatus } from './sync/teamSync';
import { needsReorder } from './stock';
import { happened, Happenings } from './webhooks';
import { findRef } from './workBoardStore';
import type { Ref } from './workBoards';
import { workspaceIsCurrent } from './workspace';
import { home } from './homeCurrency';

export const CHAT_RULES = 'biscuit_chat_rules';
/** More at once than this is an import, not a day's work, so it's one message, not a flood. */
export const FLOOD = 10;
/** A set time that Biscuit was closed for still counts for this long. */
export const LATE_MS = 12 * 3_600_000;

export const HAPPENS = [
  { id: 'customer.added', label: 'A customer or lead is added', say: 'New customer: {{name}}' },
  { id: 'quote.sent', label: 'A quote is sent', say: 'Quote {{number}} has gone to {{customer}}' },
  { id: 'quote.accepted', label: 'A quote is accepted', say: '{{customer}} accepted quote {{number}} 🎉' },
  { id: 'invoice.issued', label: 'An invoice is issued', say: 'Invoice {{number}} issued to {{customer}}' },
  { id: 'invoice.paid', label: 'An invoice is paid in full', say: '{{customer}} paid invoice {{number}}' },
  { id: 'invoice.overdue', label: 'An invoice goes overdue', say: 'Invoice {{number}} for {{customer}} is overdue' },
  { id: 'ticket.opened', label: 'A customer ticket is opened', say: 'New ticket {{number}} from {{customer}}' },
  { id: 'ticket.resolved', label: 'A customer ticket is resolved', say: 'Ticket {{number}} for {{customer}} is sorted' },
  { id: 'job.booked', label: 'A job is booked', say: '{{name}} booked for {{customer}} on {{date}}' },
  { id: 'job.finished', label: 'A job is finished', say: '{{name}} for {{customer}} is finished' },
  { id: 'stock.low', label: 'Something runs low in stock', say: '{{name}} is running low: {{left}} left' },
] as const;
export type HappenId = (typeof HAPPENS)[number]['id'];
export const WORDS: Record<HappenId, string[]> = Object.fromEntries(HAPPENS.map((h) => [h.id, [...new Set([...h.say.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).concat(h.id.startsWith('quote') || h.id.startsWith('invoice') ? ['total'] : []))]])) as any;

export type RuleWhen =
  | { kind: 'happens'; event: HappenId }
  | { kind: 'says'; room: string; words: string }
  | { kind: 'decided'; room: string }
  /** `on` is the weekday, Sunday 0, or the day of the month. */
  | { kind: 'time'; unit: 'day' | 'weekday' | 'week' | 'month'; on: number; at: string };
export type RuleThen = { kind: 'post'; room: string; text: string } | { kind: 'task'; title: string; who: Ref | null; dueIn: number };
export interface ChatRule {
  /** Shared, so whichever of the team's computers is open runs it. One that uses a private channel stays on one computer. */
  team?: boolean; by?: Ref;
  /** When a stand-in first noticed something the first computer hasn't done yet. */
  noticed?: Record<string, number>;
  id: string; when: RuleWhen; then: RuleThen; enabled: boolean; deviceId?: string; since?: string; seen: string[]; log: { at: string; text: string; bad?: boolean }[]; createdAt: string }

const text = (v: unknown, n: number) => typeof v === 'string' && v.length <= n;
export function cleanRule(v: any): ChatRule | null {
  const w = v?.when, t = v?.then;
  if (typeof v?.id !== 'string' || !w || !t) return null;
  const when = w.kind === 'happens' ? HAPPENS.some((h) => h.id === w.event) : w.kind === 'says' ? text(w.room, 300) && text(w.words, 200) : w.kind === 'decided' ? text(w.room, 300) : w.kind === 'time' ? ['day', 'weekday', 'week', 'month'].includes(w.unit) && Number.isInteger(w.on) && /^([01]\d|2[0-3]):[0-5]\d$/.test(w.at) : false;
  const then = t.kind === 'post' ? text(t.room, 300) && text(t.text, 2000) : t.kind === 'task' ? text(t.title, 200) && Number.isInteger(t.dueIn) : false;
  return when && then ? { ...v, enabled: v.enabled === true, seen: Array.isArray(v.seen) ? v.seen : [], log: Array.isArray(v.log) ? v.log : [] } : null;
}
export function ruleProblem(r: Pick<ChatRule, 'when' | 'then'>, rooms: { id: string; closed?: boolean; removed?: boolean; outside?: unknown }[]): string | null {
  const gone = (id: string) => !rooms.some((x) => x.id === id && !x.closed && !x.removed);
  if (r.when.kind === 'says' && !r.when.words.trim()) return 'Say which word or words to look for.';
  if ((r.when.kind === 'says' || r.when.kind === 'decided') && gone(r.when.room)) return 'Choose a channel to watch.';
  if (r.when.kind === 'time' && r.when.unit === 'month' && (r.when.on < 1 || r.when.on > 31)) return 'Choose a day of the month.';
  if (r.then.kind === 'post') { if (!r.then.text.trim()) return 'Say what to post.'; if (gone(r.then.room)) return 'Choose a channel to post in.'; if (rooms.some((x) => x.id === (r.then as any).room && x.outside)) return 'Automations can’t write to customers or suppliers. Choose one of your team’s channels.'; }
  if (r.then.kind === 'task') { if (!r.then.title.trim()) return 'Say what the task is.'; if (r.then.dueIn < 0 || r.then.dueIn > 365) return 'Tasks can be due in up to a year.'; }
  return null;
}

// ---------------------------------------------------------------- what's happened

export interface World extends Happenings { jobs: Job[]; stock: InventoryItem[] }
export interface Hit { key: string; fill: Record<string, string>; link?: { kind: LinkKind; id: number | string }; by?: string; replyTo?: string; links?: RecordLink[] }
const uk = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' });

/** Everything that counts as this event right now. What's new is worked out from what's been seen. */
export function hits(event: HappenId, w: World, today: string): Hit[] {
  if (event === 'job.booked' || event === 'job.finished') return w.jobs.filter((j) => (event === 'job.booked' ? j.status !== 'cancelled' : j.status === 'done')).map((j) => ({ key: event === 'job.booked' ? j.id : `${j.id}:${j.finishedOn ?? ''}`, fill: { name: j.title, customer: j.customerName, number: j.number, date: uk(j.date) }, link: { kind: 'job', id: j.id } }));
  // Leaves the list when it's topped up, so running low again counts again.
  if (event === 'stock.low') return w.stock.filter((s) => s.reorderPoint && needsReorder(s as any)).map((s) => ({ key: s.sku, fill: { name: s.name, left: String(Math.max(0, (s.onHand || 0) - (s.reserved || 0))) } }));
  const kind: LinkKind = event.startsWith('customer') ? 'customer' : event.startsWith('quote') ? 'quote' : event.startsWith('invoice') ? 'invoice' : 'ticket';
  return happened([event], w, today, false).map((h) => {
    const d = h.data as Record<string, any>, id = h.key.slice(event.length + 1);
    return { key: id, fill: { number: String(d.number ?? ''), customer: String(d.customer_name ?? ''), name: String(d.company || d.name || ''), total: typeof d.total === 'number' ? new Intl.NumberFormat(locale(), { style: 'currency', currency: d.currency || home() }).format(d.total) : '' }, link: { kind, id: kind === 'customer' ? Number(id) : kind === 'ticket' ? d.ticket_id : id } };
  });
}
const fold = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
/** Whole words or phrases, separated by commas: "refund, money back". "Refunded" isn't "refund". */
export function says(message: string, words: string): boolean {
  const t = ` ${fold(message).replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
  return words.split(',').map((w) => fold(w).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()).some((w) => w && t.includes(` ${w} `));
}
/** The last time this was due, by this computer's clock. */
export function lastDue(w: Extract<RuleWhen, { kind: 'time' }>, now: Date): Date {
  const [h, m] = w.at.split(':').map(Number);
  for (let back = 0; back < 70; back++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back, h, m);
    if (d > now) continue;
    const end = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(), wd = d.getDay();
    // The 31st means the last day, in a month without one.
    if (w.unit === 'day' || (w.unit === 'weekday' && wd > 0 && wd < 6) || (w.unit === 'week' && wd === w.on) || (w.unit === 'month' && d.getDate() === Math.min(w.on, end))) return d;
  }
  return new Date(0);
}
export const fillIn = (t: string, f: Record<string, string>) => t.replace(/\{\{(\w+)\}\}/g, (_, k) => (Object.hasOwn(f, k) ? f[k] : ''));

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const nth = (n: number) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
export function sayWhen(w: RuleWhen, room: (id: string) => string): string {
  if (w.kind === 'happens') return `When ${HAPPENS.find((h) => h.id === w.event)!.label.replace(/^./, (c) => c.toLowerCase())}`;
  if (w.kind === 'says') return `When someone says “${w.words}” in ${room(w.room)}`;
  if (w.kind === 'decided') return `When something’s marked as decided in ${room(w.room)}`;
  return `At ${w.at} ${w.unit === 'day' ? 'every day' : w.unit === 'weekday' ? 'Monday to Friday' : w.unit === 'week' ? `every ${DAYS[w.on]}` : `on the ${nth(w.on)} of each month`}`;
}
export const sayThen = (t: RuleThen, room: (id: string) => string) => (t.kind === 'post' ? `post in ${room(t.room)}: “${t.text}”` : `add a task for ${t.who?.name ?? 'whoever set this up'}: “${t.title}”`);

// ---------------------------------------------------------------- running

const own = async () => { const v = (await db.settings.get(CHAT_RULES))?.value; return (Array.isArray(v) ? v : []).map(cleanRule).filter((r): r is ChatRule => !!r); };
const shared = async () => (await db.chatShared.toArray()).map(cleanShared).filter((x): x is SharedRule => x?.kind === 'rule');
/** Shared ones come from the team, with what this computer remembers about each. */
async function read(): Promise<ChatRule[]> {
  const [mine, all] = await Promise.all([own(), shared()]);
  const team = all.flatMap((s) => {
    const was = mine.find((r) => r.id === s.id), same = !!was && was.since === s.since;
    return cleanRule({ id: s.id, when: s.when, then: s.then, enabled: s.enabled, since: s.since, deviceId: s.host, by: s.by, createdAt: s.at, team: true, seen: same ? was!.seen : undefined, noticed: same ? was!.noticed : undefined, log: was?.log }) ?? [];
  });
  return [...mine.filter((r) => !r.team), ...team].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}
/** Changes what this computer remembers. */
const patch = (id: string, p: (r: ChatRule) => ChatRule) => db.transaction('rw', db.settings, db.chatShared, async () => {
  const r = (await read()).find((x) => x.id === id);
  if (!r) return;
  const next = p(r), mine = await own();
  if (r.team && next.enabled !== r.enabled) await db.chatShared.update(id, { enabled: next.enabled } as any);
  await db.settings.put({ key: CHAT_RULES, value: [...mine.filter((x) => x.id !== id), next], updatedAt: new Date().toISOString() } as any);
});
/** Whether this computer is the one that switched it on. */
export const rulesHere = (r: ChatRule) => r.enabled && r.deviceId === automationDevice();
export const loadRules = read;
const roomsOf = (r: Pick<ChatRule, 'when' | 'then'>) => [r.when.kind === 'says' || r.when.kind === 'decided' ? r.when.room : '', r.then.kind === 'post' ? r.then.room : ''].filter(Boolean);
/** A private channel's name and words mustn't be put where the whole team could read them. */
export const isPrivateRule = async (r: Pick<ChatRule, 'when' | 'then'>) => (await db.chatRooms.bulkGet(roomsOf(r))).some(Boolean);

/** Saved switched off, so it's looked at before it does anything. */
export async function saveChatRule(r: Pick<ChatRule, 'when' | 'then'> & { id?: string }, by: Ref = { id: '', name: 'Someone' }): Promise<string> {
  const id = r.id ?? newRecordId(), at = new Date().toISOString(), secret = await isPrivateRule(r);
  await db.transaction('rw', db.settings, db.chatShared, async () => {
    const was = (await read()).find((x) => x.id === id), next: ChatRule = { id, when: r.when, then: r.then, enabled: false, seen: [], log: was?.log ?? [], createdAt: was?.createdAt ?? at, by, ...(secret ? {} : { team: true }) };
    if (secret) await db.chatShared.delete(id); else await db.chatShared.put({ ...(await db.chatShared.get(id)), id, kind: 'rule', when: r.when, then: r.then, enabled: false, since: undefined, host: undefined, by, at: next.createdAt } as any);
    await db.settings.put({ key: CHAT_RULES, value: [...(await own()).filter((x) => x.id !== id), next], updatedAt: at } as any);
  });
  return id;
}
export const removeChatRule = (id: string) => db.transaction('rw', db.settings, db.chatShared, async () => { await db.chatShared.delete(id); await db.settings.put({ key: CHAT_RULES, value: (await own()).filter((r) => r.id !== id), updatedAt: new Date().toISOString() } as any); });

async function world(): Promise<World> {
  const [contacts, quotes, invoices, tickets, jobs, stock] = await Promise.all([db.contacts.toArray(), db.quotes.toArray(), db.invoices.toArray(), db.customerTickets.toArray(), db.jobs.toArray(), db.inventory.toArray()]);
  return { contacts, quotes, invoices, tickets, jobs, stock };
}
const today = (now: Date) => now.toLocaleDateString('sv-SE');

/** Only what happens from now on counts. */
export async function switchChatRule(id: string, on: boolean, rooms: Chat['rooms'], now = new Date()): Promise<void> {
  const r = (await read()).find((x) => x.id === id);
  if (!r) throw new Error('That automation no longer exists.');
  if (!on) return patch(id, (x) => ({ ...x, enabled: false }));
  const wrong = ruleProblem(r, rooms);
  if (wrong) throw new Error(wrong);
  const seen = r.when.kind === 'happens' ? hits(r.when.event, await world(), today(now)).map((h) => h.key) : [];
  const since = now.toISOString(), host = automationDevice();
  if (r.team) await db.chatShared.update(id, { enabled: true, since, host } as any);
  await patch(id, (x) => ({ ...x, enabled: true, deviceId: host, since, seen, noticed: undefined }));
}

function found(r: ChatRule, chat: Pick<Chat, 'messages' | 'reactions'>, w: World, now: Date): { fresh: Hit[]; seen: string[] } {
  const had = new Set(r.seen);
  if (r.when.kind === 'happens') { const all = hits(r.when.event, w, today(now)); return { fresh: all.filter((h) => !had.has(h.key)), seen: all.map((h) => h.key) }; }
  if (r.when.kind === 'time') {
    const due = lastDue(r.when, now), key = due.toISOString();
    if (key <= (r.since ?? '') || had.has(key)) return { fresh: [], seen: r.seen };
    return { fresh: now.getTime() - due.getTime() < LATE_MS ? [{ key, fill: { date: uk(today(due)) } }] : [], seen: [key] };
  }
  const { room } = r.when, about = (m: Message, key: string, who: string): Hit => ({ key, fill: { message: m.text.slice(0, 500), who }, replyTo: m.replyTo ?? m.id, links: m.links, by: m.by.id });
  let all: Hit[];
  if (r.when.kind === 'says') { const words = r.when.words; all = chat.messages.filter((m) => m.room === room && !isBot(m.by) && m.at > r.since! && says(m.text, words)).map((m) => about(m, m.id, m.by.name)); }
  else {
    const by = new Map(chat.messages.filter((m) => m.room === room && !isBot(m.by) && m.at > r.since!).map((m) => [m.id, m]));
    all = [...new Map(chat.reactions.filter((x: Reaction) => x.kind === DECISION && x.room === room && by.has(x.messageId)).map((x) => [x.messageId, about(by.get(x.messageId)!, x.messageId, x.by.name)])).values()];
  }
  return { fresh: all.filter((h) => !had.has(h.key)), seen: [...r.seen, ...all.filter((h) => !had.has(h.key)).map((h) => h.key)].slice(-1000) };
}
/** Short, and the same every time for the same thing. */
async function idFor(r: ChatRule, key: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${r.id}|${r.since}|${key}`)));
  return `auto-${Array.from(d.slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('')}`;
}
const TEAMS = ['sales', 'operations', 'procurement', 'customer services', 'finance', 'hr', 'marketing', 'it'];

/** What it did, or null if another computer had already done it. */
async function act(r: ChatRule, h: Hit, chat: Chat, now: Date): Promise<string | null> {
  // Stock can run low again after being topped up, so the day counts too.
  const id = await idFor(r, r.when.kind === 'happens' && r.when.event === 'stock.low' ? `${h.key}|${today(now)}` : h.key), fill = h.fill;
  if (r.then.kind === 'post') {
    const links = h.link ? [await linkTo(h.link.kind, h.link.id).catch(() => null)].filter((l): l is RecordLink => !!l) : h.links;
    // An answer to something said there goes underneath it.
    const under = r.when.kind !== 'happens' && r.when.kind !== 'time' && r.when.room === r.then.room ? h.replyTo : undefined;
    const said = fillIn(r.then.text, fill);
    if (!(await sayAs({ id: 'biscuit', name: 'Biscuit CRM' }, r.then.room, said, id, { links, replyTo: under }))) return null;
    return `Posted “${said.slice(0, 80)}”`;
  }
  const who: EmployeeProfile = [r.then.who, r.by].map((x) => x && findRef(chat.people.filter((p) => p.status !== 'Dormant'), x)).find(Boolean) || chat.me, team = who.department?.toLowerCase();
  const title = fillIn(r.then.title, fill).trim().slice(0, 200) || 'From an automation', due = new Date(Date.parse(today(now)) + r.then.dueIn * 86_400_000).toISOString().slice(0, 10);
  const task: BoardTask = { id, projectId: TEAMS.includes(team) ? team : 'operations', title, assignee: who.name, status: 'Backlog', startDate: today(now), dueDate: due, priority: 'Medium', progress: 0, dependencies: [], durationDays: 1 };
  if (await db.tasks.get(id)) return null;
  await db.tasks.add({ ...task, syncId: id } as BoardTask).catch((e) => { if (e?.name !== 'ConstraintError') throw e; });
  return `Added a task for ${who.name}: “${title.slice(0, 80)}”`;
}

/** Another computer gives the first one this long, and a little more so that two of them don't go at once. */
const STAND_IN_MS = 180_000;
const spread = (device: string) => [...device].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 300, 0) * 1000;
const caughtUp = () => { const s = loadTeamSyncSettings(), t = teamSyncStatus(); return !s?.enabled || (!!t.lastRunAt && !t.error); };

let busy = false, stoodIn = 0;
/** One pass over every automation. Returns how many things were done. */
export async function runChatRules(now = new Date(), ready: () => boolean = caughtUp): Promise<number> {
  if (busy || !workspaceIsCurrent()) return 0;
  busy = true;
  let done = 0;
  try {
    // Once a minute is plenty for ones another computer looks after.
    const others = Math.abs(now.getTime() - stoodIn) >= 60_000 && ready();
    if (others) stoodIn = now.getTime();
    const rules = (await read()).filter((r) => r.enabled && (rulesHere(r) || (others && r.team)));
    if (!rules.length) return 0;
    const chat = await loadChat();
    if (!chat) return 0;
    const w = await world();
    for (const r of rules) {
      const first = rulesHere(r), log = (text: string, bad = false) => (x: ChatRule): ChatRule => ({ ...x, log: [{ at: now.toISOString(), text, ...(bad ? { bad } : {}) }, ...x.log].slice(0, 30) });
      const wrong = ruleProblem(r, chat.rooms);
      if (wrong) { if (first) await patch(r.id, (x) => ({ ...log(`Switched off: ${wrong}`, true)(x), enabled: false })); continue; }
      const keep = (f: (x: ChatRule) => ChatRule) => patch(r.id, (x) => (x.since === r.since ? f(x) : x));
      let { fresh, seen } = found(r, chat, w, now);
      if (!first) {
        // The first time here, what's already happened is the first computer's to do.
        if (!r.noticed) { await keep((x) => ({ ...x, seen, noticed: {} })); continue; }
        // An import could be counted differently on each computer, so that's left to the first one too.
        if (fresh.length > FLOOD) { await keep((x) => ({ ...x, seen, noticed: {} })); continue; }
        const at = now.getTime(), noticed = Object.fromEntries(fresh.map((h) => [h.key, r.noticed![h.key] ?? at])), wait = STAND_IN_MS + spread(automationDevice());
        const due = fresh.filter((h) => at - noticed[h.key] >= wait), later = new Set(fresh.filter((h) => !due.includes(h)).map((h) => h.key));
        fresh = due; seen = seen.filter((k) => !later.has(k));
        const left = Object.fromEntries(Object.entries(noticed).filter(([k]) => later.has(k)));
        if (JSON.stringify(left) !== JSON.stringify(r.noticed)) await keep((x) => ({ ...x, noticed: left, ...(fresh.length ? {} : { seen }) }));
        // A set time has one key, so it can't be ticked off until it's done.
        if (r.when.kind === 'time' && later.size) continue;
      }
      if (!fresh.length) { if (first && (seen.length !== r.seen.length || r.when.kind === 'time')) await keep((x) => ({ ...x, seen })); continue; }
      try {
        let said = '';
        if (fresh.length > FLOOD) {
          said = `${fresh.length} at once, so it only said so`;
          if (r.then.kind === 'post') await sayAs({ id: 'biscuit', name: 'Biscuit CRM' }, r.then.room, `${sayWhen(r.when, () => 'here')}: ${fresh.length} at once, so they’re not listed one by one.`, await idFor(r, fresh.map((f) => f.key).sort().join()));
          done++;
        } else {
          const all: string[] = [];
          for (const h of fresh) { const did = await act(r, h, chat, now); if (did) { all.push(did); done++; } }
          said = all.join('. ');
        }
        // Only once it's done: a crash before this does it again, to no effect.
        await keep((x) => (said ? log(`${said.slice(0, 400)}${first ? '' : ', as the first computer was closed'}`)({ ...x, seen }) : { ...x, seen }));
      } catch (e: any) { if (first) await patch(r.id, (x) => ({ ...log(`Switched off: ${String(e?.message || e).slice(0, 200)}`, true)(x), enabled: false })); }
    }
  } finally { busy = false; }
  return done;
}
