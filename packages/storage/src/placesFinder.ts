// packages/storage/src/placesFinder.ts
//
// Finds businesses where they really are, from OpenStreetMap: shops, offices and
// workshops, sole traders included, often with a phone number and website. People
// add them by hand, so it's never complete. Places come from postcodes.io.
// Rules only; app/api/places/route.ts asks, and companyFinderStore.ts adds them.

import { safeLink } from './workBoards';
import { toE164 } from './telephony';
import type { Contact } from './db';

export interface Spot { label: string; lat: number; lon: number }
export interface Place { id: string; name: string; kind: string; address: string; postcode: string; phone: string; email: string; website: string; chain: boolean }
export const MILES = [1, 2, 5, 10] as const, MOST_PLACES = 300, MOST_KINDS = 6;

type Tag = [key: string, values: string];
/** What a business does: its name on screen, other words for it, and how the map marks it. */
const K = (label: string, words: string, ...tags: Tag[]) => ({ id: label.toLowerCase().replace(/[^a-z]+/g, '-').replace(/^-|-$/g, ''), label, words, tags });
export const KINDS = [
  K('Plumbers and heating', 'plumber gas boiler engineer', ['craft', 'plumber|hvac'], ['shop', 'heating_system|bathroom_furnishing']), K('Electricians', 'electrical', ['craft', 'electrician'], ['shop', 'electrical|lighting']),
  K('Builders', 'building construction', ['craft', 'builder|bricklayer|stonemason|stonecutter'], ['office', 'construction_company'], ['shop', 'trade']), K('Joiners and carpenters', 'joinery wood kitchen fitter', ['craft', 'carpenter|joiner|cabinet_maker'], ['shop', 'kitchen|doors']),
  K('Painters and decorators', 'decorating', ['craft', 'painter|plasterer'], ['shop', 'paint']), K('Roofers and scaffolders', 'roofing scaffolding', ['craft', 'roofer|scaffolder']), K('Glaziers and windows', 'double glazing', ['craft', 'glaziery|window_construction'], ['shop', 'glaziery|window_blind']), K('Flooring and tiles', 'carpet tiler', ['craft', 'floorer|tiler'], ['shop', 'flooring|carpet|tiles']),
  K('Metalwork', 'welding fabrication blacksmith', ['craft', 'metal_construction|blacksmith|welder']), K('Gardeners and landscapers', 'landscaping garden centre', ['craft', 'gardener'], ['shop', 'garden_centre']), K('Cleaners', 'cleaning laundry launderette', ['craft', 'cleaning'], ['shop', 'laundry|dry_cleaning'], ['office', 'cleaning']), K('Locksmiths', 'keys', ['craft', 'locksmith|key_cutter'], ['shop', 'locksmith']),
  K('Garages', 'mechanic mot car repair tyres bodyshop', ['shop', 'car_repair|tyres|car_parts|motorcycle_repair'], ['amenity', 'vehicle_inspection']), K('Car dealers', 'cars showroom', ['shop', 'car|motorcycle|caravan']),
  K('Cafés', 'coffee tea room', ['amenity', 'cafe'], ['shop', 'coffee|tea']), K('Restaurants', 'food', ['amenity', 'restaurant']), K('Takeaways', 'fast food chip shop', ['amenity', 'fast_food']), K('Pubs and bars', 'bar pub', ['amenity', 'pub|bar|nightclub|biergarten']), K('Caterers', 'catering', ['craft', 'caterer']), K('Bakers and butchers', 'bakery cake', ['shop', 'bakery|butcher|pastry|confectionery|deli']), K('Breweries', 'brewer', ['craft', 'brewery|distillery|winery']),
  K('Hotels and guest houses', 'accommodation b&b bed breakfast holiday let campsite', ['tourism', 'hotel|guest_house|motel|hostel|apartment|chalet|camp_site|caravan_site']), K('Hairdressers and barbers', 'salon', ['shop', 'hairdresser']), K('Beauty and tattoos', 'beautician nails spa massage', ['shop', 'beauty|massage|tattoo|cosmetics']), K('Gyms', 'fitness', ['leisure', 'fitness_centre|sports_centre|dance']),
  K('Convenience stores and supermarkets', 'corner shop grocer', ['shop', 'convenience|supermarket|greengrocer|off_licence|alcohol|newsagent']), K('Clothes and shoes', 'fashion boutique', ['shop', 'clothes|shoes|fashion_accessories|boutique|bag|tailor']), K('Gifts, books and toys', 'card', ['shop', 'gift|books|toys|stationery|craft|art']), K('Furniture and homeware', 'interior bed', ['shop', 'furniture|houseware|interior_decoration|bed|antiques|curtain']), K('DIY and hardware', 'tools builders merchant', ['shop', 'doityourself|hardware|tool_hire']), K('Florists', 'flowers', ['shop', 'florist']), K('Jewellers', 'jewellery watches', ['shop', 'jewelry|watches']), K('Bike and sports shops', 'bicycle', ['shop', 'bicycle|sports|outdoor|fishing']), K('Computers and phones', 'mobile it repair electronics', ['shop', 'computer|electronics|mobile_phone'], ['craft', 'electronics_repair']), K('Pet shops and groomers', 'dog', ['shop', 'pet|pet_grooming']),
  K('Accountants', 'bookkeeper tax', ['office', 'accountant|tax_advisor|bookkeeper']), K('Solicitors', 'lawyer legal', ['office', 'lawyer|notary']), K('Estate and letting agents', 'property', ['office', 'estate_agent|property_management'], ['shop', 'estate_agent']), K('Architects, surveyors and engineers', 'architect surveyor', ['office', 'architect|surveyor|engineer']), K('Insurance and finance', 'mortgage broker', ['office', 'insurance|financial|financial_advisor']), K('Recruitment agencies', 'employment', ['office', 'employment_agency']), K('Marketing, design and IT', 'advertising web software', ['office', 'advertising_agency|graphic_design|it|web_design|marketing']), K('Photographers', 'photo', ['craft', 'photographer'], ['shop', 'photo|photo_studio']), K('Printers and signs', 'signmaker printing', ['craft', 'printer|signmaker|print_shop'], ['shop', 'copyshop|printing']), K('Other offices', 'company business office', ['office', 'company|consulting']),
  K('Dentists', 'dental', ['amenity', 'dentist'], ['healthcare', 'dentist']), K('Doctors and clinics', 'gp physio', ['amenity', 'doctors|clinic'], ['healthcare', 'doctor|clinic|physiotherapist|alternative|podiatrist']), K('Pharmacies and opticians', 'chemist', ['amenity', 'pharmacy'], ['shop', 'chemist|optician|hearing_aids']), K('Vets', 'veterinary', ['amenity', 'veterinary']), K('Care homes', 'nursing', ['amenity', 'nursing_home|social_facility']), K('Nurseries and schools', 'childcare', ['amenity', 'kindergarten|childcare|school']), K('Driving schools and training', 'tutor', ['amenity', 'driving_school|training|language_school|music_school']), K('Funeral directors', 'undertaker', ['shop', 'funeral_directors']), K('Storage, couriers and removals', 'haulage warehouse', ['shop', 'storage_rental'], ['office', 'moving_company|courier|logistics']), K('Vehicle and tool hire', 'rental', ['amenity', 'car_rental'], ['shop', 'rental|tool_hire']),
];
const BY = new Map(KINDS.map((k) => [k.id, k]));
const flat = (s: unknown) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const root = (w: string) => (w.length > 5 ? w.replace(/(ers|ing|er|es|s)$/, '') : w.length > 3 ? w.replace(/s$/, '') : w);
export function searchKinds(typed: string, most = 10) {
  const words = flat(typed).split(' ').filter(Boolean).map(root);
  return words.length ? KINDS.filter((k) => { const there = flat(`${k.label} ${k.words}`).split(' '); return words.every((w) => there.some((t) => t.startsWith(w))); }).slice(0, most) : [];
}

// ------------------------------------------------------------------ where

const POSTCODE = /^([A-Z]{1,2}\d[A-Z\d]?)(?: ?(\d[A-Z]{2}))?$/;
/** What to ask postcodes.io about, or null if it can't be a place. The route puts it in an address. */
export function readWhere(where: string): { in: 'postcodes' | 'outcodes' | 'places'; q: string } | null {
  const w = where.replace(/\s+/g, ' ').trim(), p = POSTCODE.exec(w.toUpperCase());
  if (p) return p[2] ? { in: 'postcodes', q: `${p[1]}${p[2]}` } : { in: 'outcodes', q: p[1] };
  return /^[\p{L}][\p{L} '’.-]{1,59}$/u.test(w) ? { in: 'places', q: w } : null;
}
const inUK = (lat: unknown, lon: unknown): boolean => typeof lat === 'number' && typeof lon === 'number' && lat >= 49 && lat <= 61.5 && lon >= -9 && lon <= 2.5;
const SETTLED: Record<string, number> = { 'Capital City': 0, City: 0, Town: 1, 'Suburban Area': 2, Village: 3, Hamlet: 4, 'Other Settlement': 5 };
/** The places it could be: several towns share a name. */
export function readSpots(raw: any, where: string): Spot[] {
  const r = raw?.result;
  if (r && !Array.isArray(r)) return inUK(r.latitude, r.longitude) ? [{ label: String(r.postcode ?? r.outcode ?? where).slice(0, 10), lat: r.latitude, lon: r.longitude }] : [];
  const q = flat(where), all = (Array.isArray(r) ? r : []).filter((x: any) => x && Object.hasOwn(SETTLED, x.local_type) && inUK(x.latitude, x.longitude) && [x.name_1, x.name_2].some((n) => n && flat(n).startsWith(q)));
  const exact = all.filter((x: any) => [x.name_1, x.name_2].some((n) => flat(n) === q)), seen = new Set<string>();
  return (exact.length ? exact : all).sort((a: any, b: any) => SETTLED[a.local_type] - SETTLED[b.local_type]).flatMap((x: any) => { const label = [x.name_1, x.county_unitary || x.district_borough || x.region].filter(Boolean).map((s: unknown) => String(s).slice(0, 60)).join(', '); return seen.has(label) ? [] : (seen.add(label), [{ label, lat: x.latitude, lon: x.longitude }]); }).slice(0, 8);
}

// ------------------------------------------------------------------ asking

export interface Near { kinds: string[]; lat: number; lon: number; miles: number }
export function readNear(p: URLSearchParams): Near | null {
  const kinds = [...new Set((p.get('kinds') || '').split(',').filter(Boolean))], lat = Number(p.get('lat') || NaN), lon = Number(p.get('lon') || NaN), miles = Number(p.get('miles'));
  return kinds.length && kinds.length <= MOST_KINDS && kinds.every((k) => BY.has(k)) && inUK(lat, lon) && (MILES as readonly number[]).includes(miles) ? { kinds, lat, lon, miles } : null;
}
/**
 * How much time and memory to ask the map for. It turns a search away when that's more
 * than half of what it has spare, whatever the search would really have used, so a small
 * one asks for little. The bigger allowance is for big searches, and ones that ran out.
 */
export const ROOM = { small: { s: 8, mb: 16 }, big: { s: 18, mb: 64 } } as const;
export type Room = keyof typeof ROOM;
export const roomFor = (n: Near): Room => (n.kinds.length * n.miles ** 2 <= 50 ? 'small' : 'big');
/** The question for the map. Built only from the list above and checked numbers. */
export function mapQuery(n: Near, room: Room = roomFor(n)): string {
  const by = new Map<string, Set<string>>();
  for (const k of n.kinds) for (const [key, values] of BY.get(k)!.tags) by.set(key, new Set([...(by.get(key) ?? []), ...values.split('|')]));
  const around = `(around:${Math.round(n.miles * 1609.34)},${n.lat.toFixed(5)},${n.lon.toFixed(5)})`;
  // A box just round the circle. Without it, the server looks at every electrician in Europe before it looks near here.
  const up = (n.miles * 1.60934) / 111 + 0.001, across = up / Math.cos((n.lat * Math.PI) / 180), box = [n.lat - up, n.lon - across, n.lat + up, n.lon + across].map((x) => x.toFixed(4)).join();
  return `[out:json][timeout:${ROOM[room].s}][maxsize:${ROOM[room].mb * 1048576}][bbox:${box}];(${[...by].map(([key, v]) => `nwr["${key}"${v.size > 1 ? `~"^(${[...v].join('|')})$"` : `="${[...v][0]}"`}]["name"]${around};`).join('')});out tags center ${MOST_PLACES};`;
}

const text = (v: unknown, max = 160) => (typeof v === 'string' ? v.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');
const first = (v: unknown) => text(String(v ?? '').split(/[;,]/)[0]);
const EMAIL = /^[^\s@<>"(),;:]+@[^\s@<>"(),;:]+\.[a-z]{2,}$/i;
const cleanPhone = (v: unknown) => { const p = first(v); return /^\+?[\d ()-]{9,22}$/.test(p) && toE164(p) ? p : ''; };
const cleanEmail = (v: unknown) => { const e = first(v).replace(/^mailto:/i, '').toLowerCase(); return e.length <= 254 && EMAIL.test(e) ? e : ''; };
export function cleanPlaces(raw: any): { found: Place[]; full: boolean } {
  const seen = new Set<string>(), found: Place[] = [], list = Array.isArray(raw?.elements) ? raw.elements : [];
  for (const x of list) {
    const t = x?.tags, name = text(t?.name);
    if (!t || typeof t !== 'object' || !name || !['node', 'way', 'relation'].includes(x.type) || !Number.isSafeInteger(x.id)) continue;
    const postcode = text(t['addr:postcode'], 10).toUpperCase(), street = [text(t['addr:housenumber'], 20), text(t['addr:street'])].filter(Boolean).join(' ');
    // The same business is sometimes drawn twice: the building, and a point inside it.
    const same = `${flat(name)}|${postcode || street || `${Number(x.lat ?? x.center?.lat).toFixed(3)},${Number(x.lon ?? x.center?.lon).toFixed(3)}`}`;
    if (seen.has(same)) continue;
    seen.add(same);
    const kind = KINDS.find((k) => k.tags.some(([key, v]) => v.split('|').includes(t[key])))?.label ?? '';
    found.push({ id: `${x.type}/${x.id}`, name, kind, postcode, address: [text(t['addr:unit'], 40), text(t['addr:housename'], 80), street, text(t['addr:suburb'], 80), text(t['addr:city'], 80), postcode].filter(Boolean).join('\n'), phone: cleanPhone(t.phone ?? t['contact:phone'] ?? t.mobile ?? t['contact:mobile']), email: cleanEmail(t.email ?? t['contact:email']), website: safeLink(first(t.website ?? t['contact:website'] ?? t.url))?.slice(0, 300) ?? '', chain: !!(t.brand || t['brand:wikidata']) });
  }
  const ways = (p: Place) => (p.phone ? 2 : 0) + (p.email ? 2 : 0) + (p.website ? 1 : 0);
  return { found: found.sort((a, b) => ways(b) - ways(a) || a.name.localeCompare(b.name)), full: list.length >= MOST_PLACES };
}

/** The map's volunteers are busy. It says how long to leave it. */
class Busy extends Error { constructor(message: string, public wait: number) { super(message); } }
/** Seconds of waiting before giving up. On a bad day the map lets in about one try in five. */
const PATIENCE = 120;
const pause = (s: number, signal?: AbortSignal) => new Promise<void>((ok) => { if (signal?.aborted) return ok(); const t = setTimeout(ok, s * 1000); signal?.addEventListener('abort', () => { clearTimeout(t); ok(); }, { once: true }); });

async function ask(q: Record<string, string>, fetchImpl: typeof fetch): Promise<any> {
  let res: Response;
  try { res = await fetchImpl(`/api/places?${new URLSearchParams(q)}`); } catch { throw new Error('The map couldn’t be reached. Check you’re online, then try again.'); }
  const data = await res.json().catch(() => null);
  if (Number.isFinite(data?.wait) && data.wait > 0) throw new Busy(String(data.error || 'The map is busy. Try again in a minute.'), Math.min(data.wait, 30));
  if (!res.ok || !data) throw new Error(data?.error || 'The map couldn’t be reached. Try again shortly.');
  return data;
}
export const findSpots = async (where: string, fetchImpl: typeof fetch = fetch): Promise<Spot[]> => (await ask({ where }, fetchImpl)).spots ?? [];
/** When the map's busy, waits as long as it asks, a bit longer each time, and tries again for about two minutes at most. */
export async function findNear(n: Near, fetchImpl: typeof fetch = fetch, o: { onWait?: (seconds: number) => void; signal?: AbortSignal; wait?: typeof pause } = {}): Promise<{ found: Place[]; full: boolean }> {
  let d: any, waited = 0;
  for (let go = 1; ; go++) {
    try { d = await ask({ kinds: n.kinds.join(','), lat: String(n.lat), lon: String(n.lon), miles: String(n.miles) }, fetchImpl); break; } catch (e) {
      if (!(e instanceof Busy) || o.signal?.aborted) throw e;
      const s = Math.min(e.wait * go, 30);
      if ((waited += s) > PATIENCE) throw new Error('The map is very busy. Biscuit CRM kept trying for two minutes. Try again later, or look under Registered companies.');
      o.onWait?.(s);
      await (o.wait ?? pause)(s, o.signal);
      if (o.signal?.aborted) throw e;
    }
  }
  return { found: Array.isArray(d.found) ? d.found : [], full: d.full === true };
}

// ------------------------------------------------------------ yours already

const host = (v: unknown) => { const u = typeof v === 'string' && v ? safeLink(v) : null; return u ? new URL(u).hostname.replace(/^www\./, '') : ''; };
/** Many small firms use one of these as their website, so sharing one means nothing. */
const SHARED = /(^|\.)(facebook|instagram|linkedin|google|wixsite|yell|x|twitter|linktr|squareup|business)\./;
const plain = (s: unknown) => flat(String(s ?? '').replace(/&/g, ' and ')).replace(/\b(limited|ltd|plc|llp|the|co|company)\b/g, '').replace(/ /g, '');
const codeIn = (s: unknown) => /\b[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}\b/.exec(String(s ?? '').toUpperCase())?.[0].replace(/ /g, '') ?? '';
/** A customer already: the same phone, email or website, or the same name unless they're clearly somewhere else. */
export function knownPlaces(contacts: Contact[]): (p: Place) => Contact | undefined {
  const by = new Map<string, Contact>(), names = new Map<string, Contact[]>();
  for (const c of contacts) {
    if (c.isDeleted) continue;
    const phone = c.phone && toE164(c.phone), site = host(c.website), n = plain(c.company || c.name);
    if (phone) by.set(`p${phone}`, c);
    if (c.email) by.set(`e${c.email.trim().toLowerCase()}`, c);
    if (site && !SHARED.test(site)) by.set(`w${site}`, c);
    if (n) names.set(n, [...(names.get(n) ?? []), c]);
  }
  return (p) => {
    // A chain's branches share a website and often a number, but each one's a different place to sell to.
    const site = host(p.website), hit = (p.phone && by.get(`p${toE164(p.phone)}`)) || (p.email && by.get(`e${p.email}`)) || (site && !p.chain && !SHARED.test(site) && by.get(`w${site}`));
    return hit || names.get(plain(p.name))?.find((c) => { const a = codeIn(c.billingAddress) || codeIn(c.shippingAddress), b = codeIn(p.postcode); return !a || !b || a === b; });
  };
}

// ------------------------------------------------- from a page they've pasted

/** Phone numbers and email addresses in some text, such as a firm's contact page. UK numbers only. */
export function contactsIn(said: string): { phones: string[]; emails: string[] } {
  const t = said.slice(0, 50_000), phones = new Map<string, string>(), emails = new Set<string>();
  for (const m of t.matchAll(/(?<![\d+])(?:\+44|0044|0)[\d ()./-]{8,20}\d(?!\d)/g)) { const p = m[0].replace(/[./]/g, ' ').replace(/\s+/g, ' ').trim(), e = toE164(p); if (e && /^\+44[1-9]\d{8,9}$/.test(e) && !phones.has(e)) phones.set(e, p); }
  for (const m of t.matchAll(/[a-z0-9._%+-]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,24}/gi)) { const e = cleanEmail(m[0]); if (e && !/\.(png|jpe?g|gif|webp|svg)$/.test(e)) emails.add(e); }
  return { phones: [...phones.values()].slice(0, 6), emails: [...emails].slice(0, 6) };
}
