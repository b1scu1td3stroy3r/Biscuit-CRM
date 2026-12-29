// packages/storage/src/companyFinder.ts
//
// Finds companies to sell to, by trade and place, from the public register at
// Companies House. Facts about companies only: no directors, and nothing scraped
// from anywhere else. The register has no phone numbers, emails or websites.
// Rules only; companyFinderStore.ts adds the ones you choose.

import { askWith, companyNumber } from './companyFacts';
import type { Contact } from './db';

export const PAGE = 100, MOST_FOUND = 1000, MOST_TRADES = 10;
export interface Finder { sic: string[]; place: string; /** Set up on or after, and on or before. */ from?: string; to?: string; start: number }
export interface Find { number: string; name: string; address: string; town: string; postcode: string; since?: string; sic: string[] }

const text = (v: unknown, max = 200) => (typeof v === 'string' ? v.replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim().slice(0, max) : '');
const realDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;

export function finderProblem(f: Finder): string | null {
  if (!f.sic.length) return 'Choose at least one trade.';
  if (f.sic.length > MOST_TRADES) return `Choose up to ${MOST_TRADES} trades at a time.`;
  if (f.place && !/^[\p{L}\d][\p{L}\d '’.,&-]{1,79}$/u.test(f.place)) return 'For the place, give a town, a county or the start of a postcode.';
  if (f.from && f.to && f.from > f.to) return 'Those dates are the wrong way round.';
  return null;
}
/** What the browser asks Biscuit's server for. */
export const finderParams = (f: Finder) => new URLSearchParams({ find: '1', sic: f.sic.join(','), place: f.place, ...(f.from ? { from: f.from } : {}), ...(f.to ? { to: f.to } : {}), start: String(f.start) }).toString();
/** On the server: anything could have been sent. */
export function readFinder(p: URLSearchParams): Finder | { problem: string } {
  const sic = [...new Set((p.get('sic') || '').split(',').filter(Boolean))], from = p.get('from') || undefined, to = p.get('to') || undefined, start = Number(p.get('start') || 0);
  if (sic.some((s) => !/^\d{5}$/.test(s)) || [from, to].some((d) => d !== undefined && !realDay(d)) || !Number.isInteger(start) || start < 0 || start >= MOST_FOUND || start % PAGE) return { problem: 'That search isn’t one Biscuit CRM can do.' };
  const f: Finder = { sic, place: text(p.get('place'), 81), from, to, start }, problem = finderProblem(f);
  return problem ? { problem } : f;
}
/** What Biscuit's server asks Companies House for. Only companies trading normally. */
export const finderQuery = (f: Finder) => new URLSearchParams({ sic_codes: f.sic.join(','), company_status: 'active', ...(f.place ? { location: f.place } : {}), ...(f.from ? { incorporated_from: f.from } : {}), ...(f.to ? { incorporated_to: f.to } : {}), size: String(PAGE), start_index: String(f.start) }).toString();

/** Keeps only what's shown, whatever came back. */
export function cleanFinds(raw: any): { found: Find[]; total: number } {
  const seen = new Set<string>(), found: Find[] = [];
  for (const x of Array.isArray(raw?.items) ? raw.items : []) {
    const number = companyNumber(x?.company_number), name = text(x?.company_name), a = x?.registered_office_address && typeof x.registered_office_address === 'object' ? x.registered_office_address : {};
    if (!number || !name || seen.has(number) || (x.company_status && x.company_status !== 'active')) continue;
    seen.add(number);
    const town = text(a.locality, 80), postcode = text(a.postal_code, 12).toUpperCase();
    found.push({ number, name, town, postcode, address: [...new Set([text(a.address_line_1), text(a.address_line_2), town, text(a.region, 80), postcode, text(a.country, 60)].filter(Boolean))].join('\n'), ...(realDay(x.date_of_creation) ? { since: x.date_of_creation } : {}), sic: (Array.isArray(x.sic_codes) ? x.sic_codes : []).map(String).filter((s: string) => /^\d{5}$/.test(s)).slice(0, 4) });
  }
  const total = Number(raw?.hits);
  return { found, total: Number.isFinite(total) && total >= 0 ? Math.max(Math.floor(total), found.length) : found.length };
}

export async function findByTrade(f: Finder, fetchImpl: typeof fetch = fetch): Promise<{ found: Find[]; total: number }> {
  const wrong = finderProblem(f);
  if (wrong) throw new Error(wrong);
  let res: Response;
  try { res = await fetchImpl('/api/companies-house', askWith(finderParams(f))); } catch { throw new Error('Companies House couldn’t be reached. Check you’re online, then try again.'); }
  const data = await res.json().catch(() => null);
  if (!res.ok || !Array.isArray(data?.found)) throw new Error(data?.error || 'Companies House couldn’t be reached. Try again shortly.');
  return data;
}

// -------------------------------------------------------- choosing a trade

/** What people call a trade, where the register's words are different. */
const CALLED: [words: string, codes: string][] = [
  ['plumber heating engineer gas boiler', '43220'], ['electrician sparky sparks', '43210'], ['builder brickie bricklayer extension house building housebuilder', '41202 41201 43999'], ['plasterer', '43310'], ['joiner carpenter chippy kitchen fitter', '43320'], ['tiler flooring carpet fitter', '43330'], ['painter decorator', '43341'], ['glazier window fitter double glazing', '43342'], ['roofer', '43910'], ['scaffolder', '43991'], ['groundworks', '43120'], ['fencing fence', '43290'], ['demolition', '43110'], ['drains drainage unblocking', '37000'], ['handyman odd jobs', '43390 43999'],
  ['locksmith', '25720 80200 96090'], ['key cutting', '96090'], ['burglar alarm cctv', '80200'],
  ['garage mechanic mot car repair bodyshop valeting car wash', '45200'], ['car dealer', '45111 45112'], ['tyres car parts', '45310 45320'],
  ['cafe coffee shop tea room', '56102'], ['restaurant', '56101 56102'], ['takeaway chip shop chippy fish and chips food van', '56103'], ['caterer', '56210'], ['pub bar', '56302'], ['hotel guest house bed and breakfast', '55100'], ['holiday let cottage', '55209'], ['butcher', '47220'], ['baker bakery', '47240 10710'], ['greengrocer', '47210'], ['florist', '47760'], ['convenience store corner shop supermarket', '47110'], ['online shop ecommerce', '47910'], ['chemist pharmacy', '47730'], ['optician', '47782'], ['jeweller', '47770'], ['bike shop sports shop', '47640'],
  ['hairdresser barber salon beautician nails', '96020'], ['gym fitness', '93130'], ['spa massage', '96040'], ['tattoo tattooist piercing', '96090'], ['dog groomer grooming dog walker pet sitter kennels cattery', '96090'], ['undertaker funeral director', '96030'], ['laundry dry cleaner launderette', '96010'],
  ['accountant bookkeeper', '69201 69202'], ['solicitor lawyer', '69102'], ['estate agent letting agent', '68310'], ['landlord property company', '68209'], ['property management', '68320'], ['architect', '71111'], ['surveyor quantity surveyor', '74902'], ['engineer', '71122 71129'], ['recruitment agency', '78109 78200'], ['marketing agency advertising', '73110'], ['designer graphic design interior design', '74100'], ['event organiser exhibition', '82301'], ['photographer', '74201 74209'], ['printer signs', '18129'], ['consultant', '70229'], ['insurance broker', '66220'], ['travel agent', '79110'],
  ['software developer app web development web design website designer', '62012'], ['it support', '62020 62090'], ['computer repair', '95110'],
  ['cleaner cleaning', '81210 81229'], ['window cleaner', '81221'], ['gardener landscaper tree surgeon', '81300'], ['pest control', '81291'], ['security guard', '80100'], ['skip hire waste', '38110'],
  ['haulage lorry freight', '49410'], ['courier delivery', '53202'], ['removals man and van man with a van', '49420'], ['taxi', '49320'], ['warehouse storage', '52103'], ['plant hire tool hire', '77320'],
  ['nursery childminder', '88910 85100'], ['school', '85200 85310'], ['driving school', '85530'], ['tutor training', '85590'], ['dentist', '86230'], ['doctor gp', '86210'], ['vet', '75000'], ['care home', '87100 87300'], ['home care carer', '88100'], ['farm farmer', '01500 01110 01410'], ['brewery', '11050'], ['furniture maker', '31090'], ['metal fabrication welding', '25110 25620'],
];
/**
 * The register matches whole addresses, and hardly any company is registered at any one
 * postcode, so a full one is widened to the area around it: WA1 1AA to WA1.
 */
export function widerPlace(place: string): { place: string; from?: string } {
  const p = place.replace(/\s+/g, ' ').trim(), m = /^([A-Z]{1,2}\d[A-Z\d]?) ?\d[A-Z]{2}$/i.exec(p);
  return m ? { place: m[1].toUpperCase(), from: p.toUpperCase() } : { place: p };
}
const flat = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const stem = (w: string) => (w.length > 3 ? w.replace(/(ies|es|s)$/, (e) => (e === 'ies' ? 'y' : '')) : w);
/** Trades matching what's typed: everyday words first, then the register's own, or a code. */
export function searchTrades(typed: string, list: [string, string][], most = 12): [string, string][] {
  const q = flat(typed);
  if (q.length < 2) return [];
  if (/^\d+$/.test(q)) return list.filter(([c]) => c.startsWith(q)).slice(0, most);
  const by = new Map(list), find = (words: string[]) => { const hits = (s: string) => { const there = flat(s).split(' '); return words.every((w) => there.some((t) => t.startsWith(w))); }; return [...CALLED.filter(([w]) => hits(w)).flatMap(([, c]) => c.split(' ')), ...list.filter(([, says]) => hits(says)).map(([c]) => c)]; };
  const words = q.split(' ').map(stem).filter(Boolean), exact = find(words);
  // Scaffolding, a scaffolder and scaffold are all one trade.
  const codes = exact.length ? exact : find(words.map((w) => (w.length > 6 ? w.replace(/(ing|er)$/, '') : w)));
  return [...new Set(codes)].filter((c) => by.has(c)).slice(0, most).map((c) => [c, by.get(c)!]);
}
export const everydayCodes = () => CALLED.flatMap(([, c]) => c.split(' '));

// ------------------------------------------------------------ yours already

const plain = (s: unknown) => flat(String(s ?? '').replace(/&/g, ' and ')).replace(/\b(limited|ltd|plc|llp|the|co|company)\b/g, '').replace(/ /g, '');
/** Whether a company is a customer already: by its number, or by its name when a customer has no number. */
export function knownCompanies(contacts: Contact[]): (f: Pick<Find, 'number' | 'name'>) => Contact | undefined {
  const numbers = new Map<string, Contact>(), names = new Map<string, Contact>();
  for (const c of contacts) {
    if (c.isDeleted) continue;
    const n = companyNumber(c.crn);
    if (n && String(c.crn).trim()) numbers.set(n, c); else { const p = plain(c.company || c.name); if (p) names.set(p, c); }
  }
  return (f) => numbers.get(f.number) ?? names.get(plain(f.name));
}
