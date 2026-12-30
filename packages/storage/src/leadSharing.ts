// packages/storage/src/leadSharing.ts
//
// Who a new lead goes to by what they asked about or what it's worth, how soon
// someone should reply, and passing a lead on when nobody has. Territories
// (territories.ts) decide by area; these rules are looked at first. Rules only,
// saved with the business set-up. Saving and moving is in leadSharingStore.ts.

import type { CallLog, Contact, EmployeeProfile } from './db';
import type { Quote } from './quoting';
import type { Enquiry } from './webFormStore';
import { chooser, isOpenStage, offToday, Team, Territory, territoryFinder, whereIs } from './territories';
import { afterMinutes, startingTargets, TicketTargets } from './ticketTargets';

export interface LeadRule {
  id: string;
  name: string;
  /** Any of these in what they asked about. */
  words: string[];
  /** Worth this much or more, before VAT. */
  over?: number;
  /** Names as on the roster. */
  people: string[];
  /** Also anyone with this skill (skills.ts). */
  skill?: string;
}
export interface LeadSharing {
  rules: LeadRule[];
  /** Who gets anyone no rule or territory covers. */
  others: string[];
  /** Strictly in turn, instead of whoever has the fewest open leads. */
  turns?: true;
  /** Working hours until someone should have replied, for leads from when it was set. */
  reply?: { hours: number; since: string };
  /** The one computer that passes leads on, so two can't do it at once. */
  cover?: { device: string; by: string; /** Late ones too, not only people who are off. */ late?: true };
}

const MAX = 40;
const text = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');
const words = (v: unknown, n: number, most: number) => [...new Set((Array.isArray(v) ? v : []).map((x) => text(x, n)).filter(Boolean))].slice(0, most);
export const splitWords = (typed: string) => words(typed.split(/[,;\n]/), 60, 50);
const good = (n: unknown, max: number): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0 && n <= max;

export const NO_SHARING: LeadSharing = { rules: [], others: [] };
/** Undefined if there's nothing in it. */
export function cleanSharing(raw: any): LeadSharing | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const seen = new Set<string>(), rules: LeadRule[] = [];
  for (const r of Array.isArray(raw.rules) ? raw.rules : []) {
    if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !r.id || seen.has(r.id)) continue;
    seen.add(r.id);
    const skill = text(r.skill, 80);
    rules.push({ id: r.id.slice(0, 80), name: text(r.name, 60), words: words(r.words, 60, 50), people: words(r.people, 120, 50), ...(good(r.over, 1e9) ? { over: r.over } : {}), ...(skill ? { skill } : {}) });
  }
  const others = words(raw.others, 120, 50), k = raw.cover;
  const reply = good(raw.reply?.hours, 2000) && Number.isFinite(Date.parse(raw.reply.since)) ? { hours: raw.reply.hours, since: String(raw.reply.since) } : undefined;
  const cover = k && typeof k.device === 'string' && k.device ? { device: k.device.slice(0, 80), by: text(k.by, 120), ...(k.late === true ? { late: true as const } : {}) } : undefined;
  if (!rules.length && !others.length && raw.turns !== true && !reply && !cover) return undefined;
  return { rules: rules.slice(0, MAX), others, ...(raw.turns === true ? { turns: true } : {}), ...(reply ? { reply } : {}), ...(cover ? { cover } : {}) };
}

export function sharingProblem(s: LeadSharing): string | null {
  const names = s.rules.map((r) => r.name.trim().toLowerCase());
  if (names.some((n) => !n)) return 'Lead rules: give each one a name.';
  if (new Set(names).size < names.length) return 'Lead rules: two have the same name.';
  const empty = s.rules.find((r) => !r.words.length && !r.over), nobody = s.rules.find((r) => !r.people.length && !r.skill);
  if (empty) return `Lead rules: say which leads ${empty.name.trim()} is for.`;
  if (nobody) return `Lead rules: choose who gets ${nobody.name.trim()}.`;
  if (s.reply && !good(s.reply.hours, 2000)) return 'New leads need a number of hours to reply in, above 0 and up to 2,000.';
  if (s.cover?.late && !s.reply) return 'Set how soon leads should have a reply before passing late ones on.';
  return null;
}

const plain = (s: string) => ` ${s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
/** "boiler" fits "new boilers", but "heat" doesn't fit "wheat". */
const mentions = (said: string, word: string) => plain(word).trim() !== '' && said.includes(plain(word).trimEnd());
/** Whether a rule is for this lead. Both parts have to fit, if it has both. */
export const fits = (r: LeadRule, c: Pick<Partial<Contact>, 'dealValue'>, asked: string) =>
  (r.words.length > 0 || !!r.over) && (!r.words.length || r.words.some((w) => mentions(plain(asked), w))) && (!r.over || Number(c.dealValue) >= r.over);

/** What they asked about, leaving out who they are. */
export const askedAbout = (e: Pick<Enquiry, 'answers' | 'formName'>): string => [e.formName, ...(Array.isArray(e.answers) ? e.answers : []).filter((a) => !['name', 'email', 'phone', 'company', 'postcode'].includes(a.key)).map((a) => a.value)].join('\n');

export interface Shared { person: EmployeeProfile; why: string; at: string }
export interface LeadTeam extends Team { sharing: LeadSharing; territories: Territory[]; /** Names of whoever has a skill today. */ skilled: (skill: string) => string[] }
/**
 * Who a new lead goes to: the first rule that fits with somebody in, then
 * whoever covers the area, then whoever gets the rest. If some of a rule's
 * people also cover the lead's area, it's one of them.
 */
export function leadSharer(o: LeadTeam, now = Date.now()) {
  const pick = chooser({ ...o, turns: o.sharing.turns }), area = territoryFinder(o.territories);
  const low = (n: string) => n.trim().toLowerCase();
  let at = now;
  return (c: Partial<Contact>, asked = '', not: string[] = []): Shared | null => {
    const skip = new Set(not.map(low)), left = (names: string[]) => names.filter((n) => !skip.has(low(n)));
    const patch = area(whereIs(c)), local = new Set((patch?.people ?? []).map(low));
    const groups = [
      ...o.sharing.rules.filter((r) => fits(r, c, asked)).flatMap((r) => {
        const all = left([...new Set([...r.people, ...(r.skill ? o.skilled(r.skill) : [])])]);
        return [{ names: all.filter((n) => local.has(low(n))), why: r.name.trim() }, { names: all, why: r.name.trim() }];
      }),
      ...(patch ? [{ names: left(patch.people), why: patch.name }] : []),
      { names: left(o.sharing.others), why: 'Everyone else' },
    ];
    const give = (hereOnly: boolean) => { for (const g of groups) { const person = pick.choose(g.names, hereOnly); if (person) return { person, why: g.why }; } return null; };
    // Passing one on to somebody who's also off would help nobody.
    const got = give(true) ?? (not.length ? null : give(false));
    if (!got) return null;
    pick.gave(got.person, c.stage, at);
    return { ...got, at: new Date(at++).toISOString() };
  };
}

// --------------------------------------------------------------- replying

export interface ReplyRecords { calls: CallLog[]; enquiries: Enquiry[]; quotes: Quote[] }
const MIN = 60_000;
const NOTE = /\[EMAIL (\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})\]/g;
const lines = <T,>(v: T[] | undefined): T[] => (Array.isArray(v) ? v.filter(Boolean) : []);
const ms = (s: unknown) => (typeof s === 'string' ? Date.parse(s) : NaN);

/** Customers whose enquiry somebody has marked as dealt with. Nobody's waiting, but there's no saying when they had a reply. */
const dealtWith = (all: Enquiry[]) => { const open = new Set(all.filter((e) => e.status === 'new').map((e) => e.contactId)); return new Set(all.flatMap((e) => (e.status === 'done' && e.contactId != null && !open.has(e.contactId) ? [e.contactId] : []))); };

/** When somebody first rang, emailed, answered or sent a quote. Automated emails don't count. */
export function firstReplies(r: ReplyRecords): (c: Contact) => number | null {
  const by = new Map<number, number[]>();
  const add = (id: number | undefined, at: unknown) => { const t = ms(at); if (id != null && Number.isFinite(t)) { const had = by.get(id); if (had) had.push(t); else by.set(id, [t]); } };
  for (const k of r.calls) if (k.outcome !== 'Wrong Number' && (k.direction === 'Outbound' || k.outcome === 'Spoke with DM')) add(k.contactId, k.timestamp);
  for (const e of r.enquiries) for (const s of [...lines(e.said), ...lines(e.chat).filter((l) => !l.auto)]) if (s.from === 'us') add(e.contactId, s.at);
  for (const q of r.quotes) add(q.contactId, q.sentAt);
  return (c) => {
    // Notes are stamped to the minute, so allow for one written straight away.
    const from = ms(c.createdAt) - MIN;
    const all = [...(by.get(c.id!) ?? []), ...[...String(c.internalNotes || '').matchAll(NOTE)].map((m) => Date.parse(`${m[1]}T${m[2]}:00Z`))].filter((t) => t >= from);
    return all.length ? Math.max(ms(c.createdAt), Math.min(...all)) : null;
  };
}

/** The hours customers' tickets are answered in, or Monday to Friday, nine to five. */
export const leadHours = (t?: TicketTargets): TicketTargets => t ?? startingTargets(new Date(0).toISOString());

export interface Waiting { contact: Contact; due: number; late: boolean; /** Since this person was given it, which is later if it's been passed on. */ lateHere: boolean }
export interface Replies { waiting: Waiting[]; people: { name: string; met: number; of: number; /** The middle time to a first reply, in minutes. */ middle: number | null }[] }
const middle = (n: number[]) => { const s = [...n].sort((a, b) => a - b), h = s.length >> 1; return s.length ? (s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2) : null; };

/** New leads with no reply yet, and how the last so many days' have gone. Only leads Biscuit gave to someone, and enquiries nobody has. */
export function replies(contacts: Contact[], r: ReplyRecords, reply: NonNullable<LeadSharing['reply']>, hours: TicketTargets, holidays: Set<string>, now = Date.now(), days = 30): Replies {
  const first = firstReplies(r), settled = dealtWith(r.enquiries), asked = new Set(r.enquiries.flatMap((e) => (e.added && e.contactId != null ? [e.contactId] : []))), waiting: Waiting[] = [], each = new Map<string, { met: number; of: number; took: number[] }>();
  for (const c of contacts) {
    const came = ms(c.createdAt), given = ms(c.sharedOut?.at);
    if (c.isDeleted || (!c.sharedOut && !asked.has(c.id!)) || !Number.isFinite(came) || came < ms(reply.since)) continue;
    const due = afterMinutes(came, reply.hours * 60, hours, holidays), done = first(c);
    if (done === null && settled.has(c.id!)) continue;
    if (done === null && isOpenStage(c.stage)) waiting.push({ contact: c, due, late: now > due, lateHere: now > afterMinutes(Math.max(came, given || 0), reply.hours * 60, hours, holidays) });
    if (came < now - days * 1440 * MIN || (done === null && now <= due)) continue;
    // Moved on by hand without a word written down: nobody can say how long it took.
    if (done === null && !isOpenStage(c.stage)) continue;
    const name = c.accountManager?.trim() || 'Nobody', had = each.get(name) ?? { met: 0, of: 0, took: [] };
    had.of++;
    if (done !== null) { if (done <= due) had.met++; had.took.push((done - came) / MIN); }
    each.set(name, had);
  }
  return { waiting: waiting.sort((a, b) => a.due - b.due), people: [...each].map(([name, e]) => ({ name, met: e.met, of: e.of, middle: middle(e.took) })).sort((a, b) => a.name.localeCompare(b.name)) };
}

export interface Pass { id: number; name: string; from: string; to: EmployeeProfile; reason: 'off' | 'late'; why: string; at: string; had: string[] }
/**
 * Leads to hand to somebody else: nobody has replied, and whoever has it is off
 * today, or has run out of time. Only ones Biscuit gave out, and never back to
 * someone who's had it, so a lead can't go round in circles.
 */
export function toPassOn(o: LeadTeam & ReplyRecords & { contacts: Contact[]; hours: TicketTargets; holidays: Set<string> }, now = Date.now()): Pass[] {
  const share = leadSharer(o, now), off = offToday(o.leave, o.today), first = firstReplies(o), settled = dealtWith(o.enquiries);
  const { reply, cover } = o.sharing, asked = new Map<number, string>(), out: Pass[] = [];
  for (const e of o.enquiries) if (e.contactId != null) asked.set(e.contactId, `${asked.get(e.contactId) ?? ''}\n${askedAbout(e)}`);
  const low = (s?: string) => (s || '').trim().toLowerCase();
  for (const c of [...o.contacts].sort((a, b) => ms(a.createdAt) - ms(b.createdAt))) {
    const s = c.sharedOut;
    // If a person has since chosen who has it, leave it with them.
    if (c.id == null || c.isDeleted || !s || !isOpenStage(c.stage) || low(s.to) !== low(c.accountManager) || settled.has(c.id) || first(c) !== null) continue;
    // Imported ones have no date added, so there's no saying whether anyone has been in touch.
    if (!Number.isFinite(ms(c.createdAt))) continue;
    const has = o.roster.find((p) => low(p.name) === low(s.to));
    const since = Math.max(ms(c.createdAt), ms(s.at) || 0);
    const reason = !has || off(has) ? 'off' : cover?.late && reply && ms(c.createdAt) >= ms(reply.since) && now > afterMinutes(since, reply.hours * 60, o.hours, o.holidays) ? 'late' : null;
    if (!reason) continue;
    const had = [...new Set([...lines(s.had), s.to])], next = share(c, asked.get(c.id), had);
    if (next) out.push({ id: c.id, name: c.company || c.name, from: s.to, to: next.person, reason, why: next.why, at: next.at, had });
  }
  return out;
}
