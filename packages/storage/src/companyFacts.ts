// packages/storage/src/companyFacts.ts
//
// What Companies House says about a company, and what's worth knowing before
// you give it credit. Facts from the register only: no scores and no guesses.

import { locale } from './country';

export interface CompanyFacts {
  number: string;
  name: string;
  /** Companies House's own word, such as active or liquidation. */
  status: string;
  strikeOff?: boolean;
  kind?: string;
  since?: string;
  ended?: string;
  address?: string;
  sic?: string[];
  accountsDue?: string;
  accountsOverdue?: boolean;
  dormant?: boolean;
  statementDue?: string;
  statementOverdue?: boolean;
  insolvency?: boolean;
  charges?: boolean;
  /** The registered office was replaced because the company couldn't show it was theirs, or post comes back. */
  addressDoubt?: boolean;
  previous?: { name: string; until: string }[];
}

const text = (v: unknown, max = 200) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const day = (v: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? String(v) : undefined);
const obj = (v: unknown): Record<string, any> => (v && typeof v === 'object' ? (v as Record<string, any>) : {});

/** Eight characters, as Companies House writes them. 1234567 is 01234567. Null if it can't be one. */
export function companyNumber(v: unknown): string | null {
  const n = String(v ?? '').replace(/[\s#]/g, '').toUpperCase();
  if (/^\d{1,8}$/.test(n)) return n.padStart(8, '0');
  return /^[A-Z]{2}\d{6}$/.test(n) || /^[A-Z]{2}\d{5}[A-Z]$/.test(n) || /^R\d{7}$/.test(n) ? n : null;
}

/** Keeps only what Biscuit shows. Nothing about directors or owners: those are people. */
export function cleanProfile(raw: unknown): CompanyFacts | null {
  const p = obj(raw), number = companyNumber(p.company_number), name = text(p.company_name);
  if (!number || !name) return null;
  const a = obj(p.registered_office_address), next = obj(obj(p.accounts).next_accounts), st = obj(p.confirmation_statement), links = obj(p.links);
  const address = [text(a.care_of) && `c/o ${text(a.care_of)}`, a.po_box ? `PO Box ${text(a.po_box)}` : '', [text(a.premises), text(a.address_line_1)].filter(Boolean).join(/^\d+[a-z]?$/i.test(text(a.premises)) ? ' ' : ', '), text(a.address_line_2), text(a.locality), text(a.region), text(a.postal_code), text(a.country)].filter(Boolean).join('\n');
  const f: CompanyFacts = {
    number, name, status: text(p.company_status, 60) || 'unknown', strikeOff: /strike-off/.test(text(p.company_status_detail)), kind: text(p.type, 80), since: day(p.date_of_creation), ended: day(p.date_of_cessation), address,
    sic: (Array.isArray(p.sic_codes) ? p.sic_codes : []).map(String).filter((s) => /^\d{4,5}$/.test(s)).slice(0, 4),
    accountsDue: day(next.due_on ?? obj(p.accounts).next_due), accountsOverdue: (next.overdue ?? obj(p.accounts).overdue) === true, dormant: obj(obj(p.accounts).last_accounts).type === 'dormant',
    statementDue: day(st.next_due), statementOverdue: st.overdue === true,
    insolvency: !!links.insolvency || p.has_insolvency_history === true, charges: !!links.charges || p.has_charges === true,
    addressDoubt: p.registered_office_is_in_dispute === true || p.undeliverable_registered_office_address === true,
    previous: (Array.isArray(p.previous_company_names) ? p.previous_company_names : []).map((x: any) => ({ name: text(x?.name), until: day(x?.ceased_on) || '' })).filter((x: any) => x.name && x.until).slice(0, 5),
  };
  return Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined && v !== '' && v !== false && !(Array.isArray(v) && !v.length))) as unknown as CompanyFacts;
}

const FINE = ['active', 'open', 'registered'];
const SAY: Record<string, string> = {
  active: 'Active', open: 'Open', registered: 'Registered', dissolved: 'Dissolved: it no longer exists', liquidation: 'In liquidation', receivership: 'In receivership', administration: 'In administration', 'voluntary-arrangement': 'In a voluntary arrangement with the people it owes', 'insolvency-proceedings': 'In insolvency proceedings', 'converted-closed': 'Converted or closed', removed: 'Removed from the register', closed: 'Closed',
};
export const sayStatus = (status: unknown) => { const s = String(status || '').toLowerCase(); return SAY[s] || (s ? s.charAt(0).toUpperCase() + s.slice(1).replace(/-/g, ' ') : 'Not known'); };
/** Not trading normally. A word Biscuit doesn't know counts, so a new kind of trouble is never shown as fine. */
export const inTrouble = (status: unknown) => !FINE.includes(String(status || '').toLowerCase());

const say = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const plain = (s: unknown) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, 'and').replace(/\b(limited|ltd|plc|llp|the|co|company)\b/g, '').replace(/[^a-z0-9]/g, '');

export interface Notice { bad: boolean; text: string }
/** What to know before giving them credit, worst first. */
export function notices(f: CompanyFacts, today: string, calledHere?: string): Notice[] {
  const out: Notice[] = [], add = (bad: boolean, t: string) => out.push({ bad, text: t });
  if (inTrouble(f.status)) add(true, `${sayStatus(f.status)}${f.ended ? `, since ${say(f.ended)}` : ''}.`);
  if (f.strikeOff) add(true, 'It’s about to be struck off the register, by its directors or by Companies House. After that it can’t pay you.');
  if (f.accountsOverdue) add(true, `Its accounts are overdue${f.accountsDue ? `: they were due ${say(f.accountsDue)}` : ''}.`);
  if (f.statementOverdue) add(true, `Its yearly confirmation statement is overdue${f.statementDue ? `: it was due ${say(f.statementDue)}` : ''}.`);
  if (f.addressDoubt) add(true, 'Companies House has doubts about its registered address.');
  if (f.insolvency && !inTrouble(f.status)) add(false, 'It has been through insolvency before.');
  if (f.since && !f.ended && Date.parse(today) - Date.parse(f.since) < 365 * 86_400_000) add(false, `It’s less than a year old: set up ${say(f.since)}.`);
  if (f.dormant) add(false, 'Its last accounts said it wasn’t trading.');
  const old = (f.previous || []).at(0);
  if (calledHere && plain(calledHere) && plain(calledHere) !== plain(f.name)) add(false, (f.previous || []).some((p) => plain(p.name) === plain(calledHere)) ? `It’s changed its name. You have it as ${calledHere}.` : `You call it ${calledHere}, which is different. It may be a trading name, or the wrong company.`);
  else if (old) add(false, `It was called ${old.name} until ${say(old.until)}.`);
  return out;
}

/** The two figures at the start of a code say which trade it's in. */
const TRADES: Record<string, string> = Object.fromEntries('01 Farming and hunting|02 Forestry|03 Fishing|05 Coal mining|06 Oil and gas extraction|07 Metal ore mining|08 Quarrying|09 Mining support|10 Food manufacturing|11 Drinks manufacturing|12 Tobacco|13 Textiles|14 Clothing manufacturing|15 Leather goods|16 Wood products|17 Paper products|18 Printing|19 Fuel refining|20 Chemicals|21 Pharmaceuticals|22 Rubber and plastics|23 Glass, ceramics and cement|24 Basic metals|25 Metal products|26 Electronics manufacturing|27 Electrical equipment|28 Machinery manufacturing|29 Vehicle manufacturing|30 Other transport equipment|31 Furniture making|32 Other manufacturing|33 Machinery repair and installation|35 Electricity and gas supply|36 Water supply|37 Sewerage|38 Waste and recycling|39 Waste clean-up|41 Building construction|42 Civil engineering|43 Specialist building trades|45 Vehicle sales and repair|46 Wholesale|47 Retail|49 Road, rail and pipeline transport|50 Water transport|51 Air transport|52 Warehousing and transport support|53 Post and couriers|55 Hotels and accommodation|56 Food and drink service|58 Publishing|59 Film, TV and music|60 Broadcasting|61 Telecoms|62 Software and IT services|63 Information services|64 Financial services|65 Insurance and pensions|66 Financial support services|68 Property|69 Legal and accounting|70 Head offices and management consultancy|71 Architecture and engineering|72 Scientific research|73 Advertising and market research|74 Other professional services|75 Vets|77 Rental and leasing|78 Recruitment|79 Travel agents|80 Security|81 Cleaning, facilities and landscaping|82 Office and business support|84 Public administration|85 Education|86 Healthcare|87 Residential care|88 Social work|90 Arts and entertainment|91 Libraries and museums|92 Gambling|93 Sport and leisure|94 Membership organisations|95 Computer and household repairs|96 Other personal services|97 Household employers|98 Households’ own production|99 Dormant or overseas'.split('|').map((s) => [s.slice(0, 2), s.slice(3)]));
export const trades = (sic: string[] | undefined) => [...new Set((sic || []).map((c) => (c === '99999' ? 'Dormant company' : TRADES[c.slice(0, 2)])).filter(Boolean))];

/** In the body, not the address: a search can be someone's name, and the host's logs keep addresses. */
export const askWith = (query: string): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: query });

export interface CompanyFound { number: string; name: string; status: string; address: string }
async function ask(query: string, fetchImpl: typeof fetch): Promise<any> {
  let res: Response;
  try { res = await fetchImpl('/api/companies-house', askWith(query)); } catch { throw new Error('Companies House couldn’t be reached. Check you’re online, then try again.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || 'Companies House couldn’t be reached. Try again shortly.');
  return data;
}
/** A company number typed with a gap or without its noughts, such as sc 97664, the way the register writes it. Null if it isn't one. */
export function typedNumber(q: string): string | null {
  const [, letters = '', digits] = /^(SC|NI|OC|SO|NC|LP|SL|NL|FC|SF|NF|IP|SP|RS|CE|CS)?(\d+)$/.exec(q.toUpperCase().replace(/[\s-]/g, '')) ?? [];
  if (!digits || digits.length > 8 - letters.length || digits.length < (letters ? 4 : 6)) return null;
  return letters + digits.padStart(8 - letters.length, '0');
}
export async function findCompanies(name: string, fetchImpl: typeof fetch = fetch): Promise<CompanyFound[]> {
  const number = typedNumber(name), byNumber = number ? (await search(number, fetchImpl)).filter((c) => c.number === number) : [];
  return byNumber.length ? byNumber : search(name, fetchImpl);
}
async function search(name: string, fetchImpl: typeof fetch): Promise<CompanyFound[]> {
  const items = (await ask(`q=${encodeURIComponent(name.trim().slice(0, 160))}`, fetchImpl))?.items;
  return (Array.isArray(items) ? items : []).map((i: any) => ({ number: companyNumber(i?.company_number) || '', name: text(i?.title), status: text(i?.company_status, 60), address: text(i?.address_snippet, 300) })).filter((i) => i.number && i.name);
}
export async function lookUpCompany(number: string, fetchImpl: typeof fetch = fetch): Promise<CompanyFacts> {
  const n = companyNumber(number);
  if (!n) throw new Error('That isn’t a company number. They have 8 characters, such as 01234567 or SC123456.');
  const f = (await ask(`number=${n}`, fetchImpl))?.company;
  if (!f?.number || !f?.name || !f?.status) throw new Error('Companies House sent something Biscuit CRM couldn’t read. Try again shortly.');
  return f;
}
