// packages/storage/src/territories.ts
//
// Sales territories: which areas belong to whom, and so who a new lead goes to.
// Pure rules. Areas are matched on what's written in the address, so nothing is
// looked up online. Saved with the business set-up (businessStructure.ts).

import type { Contact, EmployeeProfile, LeaveRequest } from './db';

export interface Territory {
  id: string;
  name: string;
  /** Postcodes, or towns, counties and countries: "WA", "M1", "M1-M9", "SW1A 1", "Cardiff". */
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
  | { kind: 'place'; name: string };

const flat = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[.'’]/g, '').replace(/\s+/g, ' ').trim();

function readArea(raw: string): Area {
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
  if (!code || code.letters !== area.letters) return 0;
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
    const code = postcodeIn(address);
    const parts = address.replace(FULL, ' ').split(/[,\n]/).map(flat).filter(Boolean);
    let best: Territory | undefined, score = 0;
    for (const { t, areas } of read) for (const a of areas) { const f = fit(a, code, parts); if (f > score) { score = f; best = t; } }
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
/**
 * Who a customer goes to. With several people on a territory, it's whoever has
 * the fewest open leads, counting the ones handed out as it goes. Someone on
 * leave today is passed over unless nobody else is there.
 */
export function leadPicker(o: { territories: Territory[]; roster: EmployeeProfile[]; leave: Pick<LeaveRequest, 'employeeId' | 'status' | 'startDate' | 'endDate'>[]; contacts: Pick<Contact, 'accountManager' | 'stage' | 'isDeleted'>[]; today: string }) {
  const find = territoryFinder(o.territories);
  const open = new Map<string, number>();
  const key = (n: string) => n.trim().toLowerCase();
  for (const c of o.contacts) if (c.accountManager && !c.isDeleted && OPEN.includes(c.stage)) open.set(key(c.accountManager), (open.get(key(c.accountManager)) || 0) + 1);
  const away = new Set(o.leave.filter((l) => l.status === 'Approved' && l.startDate <= o.today && l.endDate >= o.today).map((l) => l.employeeId));
  const off = (p: EmployeeProfile) => p.status === 'On Leave' || (p.id != null && away.has(p.id));
  return (c: Partial<Contact>): Given | null => {
    const territory = find(whereIs(c));
    if (!territory) return null;
    const people = territory.people.map((n) => o.roster.find((p) => same(p.name, n) && p.status !== 'Dormant')).filter((p): p is EmployeeProfile => !!p);
    const here = people.filter((p) => !off(p));
    const from = here.length ? here : people;
    if (!from.length) return null;
    const person = from.reduce((a, b) => ((open.get(key(b.name)) || 0) < (open.get(key(a.name)) || 0) ? b : a));
    if (!c.stage || OPEN.includes(c.stage)) open.set(key(person.name), (open.get(key(person.name)) || 0) + 1);
    return { territory, person };
  };
}

/** What a website form says about where someone is. Only questions that ask, or a full postcode in a short answer. */
export function areaFromAnswers(answers: { key: string; label: string; value: string }[]): string {
  const asks = (a: { key: string; label: string }) => a.key === 'postcode' || /\b(post ?code|address|town|city|county|area|location|where are you)\b/i.test(a.label);
  const said = answers.find((a) => !['name', 'email', 'phone', 'company', 'message'].includes(a.key) && asks(a) && a.value.trim())
    ?? answers.find((a) => !['email', 'message'].includes(a.key) && a.value.length <= 200 && [...a.value.matchAll(FULL)].length > 0);
  return said ? said.value.replace(/[ \t]+/g, ' ').trim().slice(0, 200) : '';
}
