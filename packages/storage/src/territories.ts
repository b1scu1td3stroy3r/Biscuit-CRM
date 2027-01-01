// packages/storage/src/territories.ts
//
// Sales territories: which areas belong to whom, and so who a new lead goes to.
// Pure rules. Areas are matched on what's written in the address, so nothing is
// looked up online. Saved with the business set-up (businessStructure.ts).

import { inUK } from './country';
import type { Contact, EmployeeProfile, LeaveRequest } from './db';

export interface Territory {
  id: string;
  name: string;
  /** Postcodes, or towns, counties and countries: "WA", "M1", "M1-M9", "SW1A 1", "Cardiff". Outside the UK: "WA", "Perth", "6000-6199", "M5V". */
  areas: string[];
  /** Names as on the roster. Numbers differ between computers. */
  people: string[];
  /** Gets everyone no other territory covers, and people with no address. */
  rest?: boolean;
}

const MAX = 60, MAX_AREAS = 200;
const text = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');
const words = (v: unknown, n: number, most: number) => [...new Set((Array.isArray(v) ? v : []).map((x) => text(x, n)).filter(Boolean))].slice(0, most);

export function cleanTerritories(raw: unknown): Territory[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: Territory[] = [];
  for (const t of raw) {
    if (!t || typeof t !== 'object' || typeof t.id !== 'string' || !t.id || seen.has(t.id)) continue;
    seen.add(t.id);
    out.push({ id: t.id.slice(0, 80), name: text(t.name, 60), areas: words(t.areas, 60, MAX_AREAS), people: words(t.people, 120, 50), ...(t.rest === true ? { rest: true } : {}) });
  }
  return out.slice(0, MAX);
}

/** "WA1, WA2; Chester" as typed, to a list. */
export const splitAreas = (typed: string) => words(typed.split(/[,;\n]/), 60, MAX_AREAS);

interface Postcode { letters: string; number: number; suffix: string; inward: string }
type Area =
  | { kind: 'postcode'; letters: string; from?: number; to?: number; suffix: string; inward: string }
  | { kind: 'place'; name: string }
  | { kind: 'numbers'; from: number; to: number };

const flat = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[.'’]/g, '').replace(/\s+/g, ' ').trim();

/** Outside the UK an area is a place, a state or a code, and never half a UK postcode: "WA" is Western Australia there. */
function readAbroad(raw: string): Area {
  const range = /^(\d{4,5}) ?(?:-|–|to) ?(\d{4,5})$/i.exec(raw.trim());
  return range && Number(range[1]) <= Number(range[2]) ? { kind: 'numbers', from: Number(range[1]), to: Number(range[2]) } : { kind: 'place', name: flat(raw) };
}
const STREET = /^.+?\s(street|st|road|rd|avenue|ave|av|drive|dr|lane|ln|way|boulevard|blvd|court|ct|crescent|cres|place|pl|terrace|tce|parade|pde|highway|hwy|close|square|sq)\b/;
/** An address without its street, so "Perth" doesn't match "12 Perth Street". The first part is only a town if there's nothing else. */
const beyondStreet = (parts: string[]) => parts.map((p, i) => (i === 0 && parts.length > 1 ? '' : p.replace(STREET, '').trim())).filter(Boolean);
function fitAbroad(area: Area, parts: string[], beyond: string[]): number {
  if (area.kind === 'numbers') return beyond.some((p) => (p.match(/\b\d{4,5}\b/g) ?? []).some((n) => Number(n) >= area.from && Number(n) <= area.to)) ? 3 : 0;
  if (area.kind !== 'place' || !area.name) return 0;
  // A code is smaller than a town, and a town is smaller than a state.
  return parts.includes(area.name) || beyond.some((p) => ` ${p} `.includes(` ${area.name} `)) ? (/\d/.test(area.name) ? 4 : area.name.length <= 3 ? 1 : 2) : 0;
}

function readArea(raw: string): Area {
  if (!inUK()) return readAbroad(raw);
  const s = raw.toUpperCase().replace(/\s+/g, ' ').trim();
  const range = /^([A-Z]{1,2})(\d{1,2}) ?(?:-|–|TO) ?([A-Z]{1,2})?(\d{1,2})$/.exec(s);
  if (range && (!range[3] || range[3] === range[1]) && Number(range[2]) <= Number(range[4])) return { kind: 'postcode', letters: range[1], from: Number(range[2]), to: Number(range[4]), suffix: '', inward: '' };
  const m = /^([A-Z]{1,2})(?:(\d{1,2})([A-Z])?(?: (\d[A-Z]{0,2}))?)?$/.exec(s) ?? /^([A-Z]{1,2})(\d{1,2})([A-Z])?(\d[A-Z]{2})$/.exec(s);
  if (m) return { kind: 'postcode', letters: m[1], from: m[2] ? Number(m[2]) : undefined, to: m[2] ? Number(m[2]) : undefined, suffix: m[3] || '', inward: m[4] || '' };
  return { kind: 'place', name: flat(raw) };
}

const FULL = /\b([A-Z]{1,2})(\d{1,2})([A-Z])? ?(\d[A-Z]{2})\b/gi;
const asPostcode = (m: RegExpMatchArray | RegExpExecArray): Postcode => ({ letters: m[1].toUpperCase(), number: Number(m[2]), suffix: (m[3] || '').toUpperCase(), inward: (m[4] || '').toUpperCase() });

/** The last full postcode in an address, or the first half on its own, such as "WA1". */
function postcodeIn(address: string): Postcode | null {
  const full = [...address.matchAll(FULL)].pop();
  if (full) return asPostcode(full);
  for (const part of address.split(/[,\n]/)) {
    const half = /^([A-Z]{1,2})(\d{1,2})([A-Z])?$/i.exec(part.trim());
    if (half) return asPostcode(half);
  }
  return null;
}

/** How closely an area fits an address: 0 not at all, and more for a smaller area. */
function fit(area: Area, code: Postcode | null, parts: string[]): number {
  if (area.kind === 'place') {
    // Whole parts of the address, so "Bath" doesn't match "12 Bath Road".
    return parts.some((p, i) => p === area.name || (i === parts.length - 1 && p.endsWith(` ${area.name}`))) ? 2 : 0;
  }
  if (area.kind === 'numbers' || !code || code.letters !== area.letters) return 0;
  if (area.from === undefined) return 1;
  if (code.number < area.from || code.number > area.to!) return 0;
  if (area.suffix && area.suffix !== code.suffix) return 0;
  if (area.inward && !code.inward.startsWith(area.inward)) return 0;
  return (area.from === area.to ? 4 : 3) + (area.suffix ? 1 : 0) + (area.inward ? 1 + area.inward.length : 0);
}

/** Set up once, then ask about as many addresses as you like. The smallest matching area wins, then the territory listed first. */
export function territoryFinder(territories: Territory[]) {
  const read = territories.map((t) => ({ t, areas: t.areas.map(readArea) }));
  const rest = territories.find((t) => t.rest);
  return (address: string): Territory | null => {
    if (!address.trim()) return rest ?? null;
    const uk = inUK(), code = uk ? postcodeIn(address) : null;
    const parts = (uk ? address.replace(FULL, ' ') : address).split(/[,\n]/).map(flat).filter(Boolean);
    const beyond = uk ? [] : beyondStreet(parts);
    let best: Territory | undefined, score = 0;
    for (const { t, areas } of read) for (const a of areas) { const f = uk ? fit(a, code, parts) : fitAbroad(a, parts, beyond); if (f > score) { score = f; best = t; } }
    return best ?? rest ?? null;
  };
}

/** Where they are: the delivery address, the invoice address, or what they put on a website form. */
export const whereIs = (c: Partial<Contact>): string => [c.shippingAddress, c.billingAddress, c.leadArea].find((a) => typeof a === 'string' && a.trim()) || '';

export function territoriesProblem(list: Territory[]): string | null {
  const names = list.map((t) => t.name.toLowerCase());
  if (names.some((n) => !n)) return 'Territories: give each one a name.';
  if (new Set(names).size < names.length) return 'Territories: two have the same name.';
  if (list.some((t) => !t.areas.length && !t.rest)) return `Territories: say which areas ${list.find((t) => !t.areas.length && !t.rest)!.name} covers.`;
  if (list.some((t) => !t.people.length)) return `Territories: choose who looks after ${list.find((t) => !t.people.length)!.name}.`;
  if (list.filter((t) => t.rest).length > 1) return 'Territories: only one can take everyone else.';
  const whose = new Map<string, string>();
  for (const t of list) for (const a of t.areas) {
    const key = JSON.stringify(readArea(a));
    if (whose.has(key) && whose.get(key) !== t.name) return `Territories: ${a} is in both ${whose.get(key)} and ${t.name}.`;
    whose.set(key, t.name);
  }
  return null;
}

const OPEN: Contact['stage'][] = ['Prospect', 'Lead', 'Callback', 'Procurement'];
const same = (a?: string, b?: string) => !!a?.trim() && a.trim().toLowerCase() === b?.trim().toLowerCase();

export interface Given { territory: Territory; person: EmployeeProfile }
type Away = Pick<LeaveRequest, 'employeeId' | 'status' | 'startDate' | 'endDate'>;
export interface Team {
  roster: EmployeeProfile[];
  leave: Away[];
  contacts: Pick<Contact, 'accountManager' | 'stage' | 'isDeleted' | 'sharedOut'>[];
  today: string;
  /** Strictly in turn, instead of whoever has the fewest open leads. */
  turns?: boolean;
}
export const isOpenStage = (stage?: Contact['stage']) => !stage || OPEN.includes(stage);
/** Whether someone's off today: on approved leave, marked as on leave, or left. */
export function offToday(leave: Away[], today: string): (p: EmployeeProfile) => boolean {
  const away = new Set(leave.filter((l) => l.status === 'Approved' && l.startDate <= today && l.endDate >= today).map((l) => l.employeeId));
  return (p) => p.status === 'On Leave' || p.status === 'Dormant' || (p.id != null && away.has(p.id));
}

/**
 * Chooses between the people who could have a lead, counting the ones handed
 * out as it goes. Whose turn it is comes from when each person was last given
 * one, so every computer agrees without keeping a list. Someone off today is
 * passed over; `hereOnly` says what happens if they all are.
 */
export function chooser(o: Team) {
  const key = (n: string) => n.trim().toLowerCase();
  const open = new Map<string, number>(), last = new Map<string, number>();
  for (const c of o.contacts) {
    if (c.accountManager && !c.isDeleted && OPEN.includes(c.stage)) open.set(key(c.accountManager), (open.get(key(c.accountManager)) || 0) + 1);
    const at = Date.parse(c.sharedOut?.at ?? '');
    if (typeof c.sharedOut?.to === 'string' && at > (last.get(key(c.sharedOut.to)) ?? 0)) last.set(key(c.sharedOut.to), at);
  }
  const off = offToday(o.leave, o.today);
  const count = (p: EmployeeProfile) => open.get(key(p.name)) || 0, turn = (p: EmployeeProfile) => last.get(key(p.name)) ?? 0;
  return {
    choose(names: string[], hereOnly = false): EmployeeProfile | null {
      const people = names.map((n) => o.roster.find((p) => same(p.name, n) && p.status !== 'Dormant')).filter((p): p is EmployeeProfile => !!p);
      const here = people.filter((p) => !off(p));
      const from = here.length || hereOnly ? here : people;
      if (!from.length) return null;
      return from.reduce((a, b) => ((o.turns ? turn(b) < turn(a) : count(b) < count(a)) ? b : a));
    },
    gave(p: EmployeeProfile, stage: Contact['stage'] | undefined, at: number) {
      if (isOpenStage(stage)) open.set(key(p.name), count(p) + 1);
      last.set(key(p.name), Math.max(at, turn(p)));
    },
  };
}

/**
 * Who a customer goes to by area. With several people on a territory, it's
 * whoever has the fewest open leads, or whose turn it is. Someone off today is
 * passed over unless nobody else is there.
 */
export function leadPicker(o: Team & { territories: Territory[] }) {
  const find = territoryFinder(o.territories), pick = chooser(o);
  let at = Date.now();
  return (c: Partial<Contact>): Given | null => {
    const territory = find(whereIs(c)), person = territory && pick.choose(territory.people);
    if (!territory || !person) return null;
    pick.gave(person, c.stage, at++);
    return { territory, person };
  };
}

/** What a website form says about where someone is. Only questions that ask, or a full postcode in a short answer. */
export function areaFromAnswers(answers: { key: string; label: string; value: string }[]): string {
  const asks = (a: { key: string; label: string }) => a.key === 'postcode' || /\b(post ?code|postal code|zip|state|province|suburb|address|town|city|county|area|location|where are you)\b/i.test(a.label);
  const said = answers.find((a) => !['name', 'email', 'phone', 'company', 'message'].includes(a.key) && asks(a) && a.value.trim())
    ?? answers.find((a) => !['email', 'message'].includes(a.key) && a.value.length <= 200 && [...a.value.matchAll(FULL)].length > 0);
  return said ? said.value.replace(/[ \t]+/g, ' ').trim().slice(0, 200) : '';
}
