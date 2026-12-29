import { NextResponse } from 'next/server';
import { companySearchProblem } from '../../../lib/companySearch';
import { SITE_URL } from '../../../lib/site';
import { cleanPlaces, mapQuery, roomFor, readNear, readSpots, readWhere } from '../../../packages/storage/src/placesFinder';

export const maxDuration = 30;

// Run by volunteers at Private.coffee, who allow any project, commercial ones too, and
// ask for fewer than ten at once. OpenStreetMap's main server doesn't allow apps.
const MAP = 'https://overpass.private.coffee/api/interpreter', AT_ONCE = 4;
// Asked when that one's busy. Run by Christian Dresel, whose FAQ allows commercial use, with
// four at once at most and growing gaps between retries. Its copy of the map is a day old.
const SPARE = 'https://ovp.dresel.systems/api/interpreter';
const WHO = `BiscuitCRM (+${SITE_URL}; https://github.com/b1scu1td3stroy3r/Biscuit-CRM/issues)`;
let asking = 0;
const no = (error: string, status: number) => NextResponse.json({ error }, { status });
/** The browser waits this long, then asks again. */
const busy = (wait: number) => NextResponse.json({ error: 'The map is busy. Try again in a minute.', wait: Math.min(Math.max(Math.ceil(wait), 5), 30) }, { status: 503 });
const fine = (data: unknown) => NextResponse.json(data, { headers: { 'Cache-Control': 'private, max-age=3600' } });

/** Where a place is, or the businesses near one. Asks fixed services only, with nothing typed used as an address. */
export async function GET(request: Request) {
  const refused = companySearchProblem(request, null, 'places', 20);
  if (refused) return no(refused.error, refused.status);
  const p = new URL(request.url).searchParams, where = p.get('where');
  if (where !== null) {
    const asked = readWhere(where);
    if (!asked) return no('Give a town, or a postcode such as WA1.', 400);
    try {
      const q = encodeURIComponent(asked.q);
      const url = asked.in === 'places' ? `https://api.postcodes.io/places?limit=50&q=${q}` : asked.in === 'outcodes' ? `https://api.postcodes.io/outcodes/${q}` : `https://api.postcodes.io/postcodes/${q}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { 'User-Agent': WHO } });
      if (res.status === 404) return fine({ spots: [] });
      if (!res.ok) return no('Biscuit CRM couldn’t look up that place. Try again shortly.', 502);
      return fine({ spots: readSpots(await res.json(), where) });
    } catch { return no('Biscuit CRM couldn’t look up that place. Try again shortly.', 502); }
  }
  const near = readNear(p);
  if (!near) return no('That search isn’t one Biscuit CRM can do.', 400);
  if (asking >= AT_ONCE) return busy(5);
  asking++;
  try {
    const own = (process.env.OVERPASS_URL || '').trim(), small = roomFor(near) === 'small', end = Date.now() + 27_000;
    const servers = /^https:\/\//.test(own) ? [{ url: own, ms: 27_000 }] : [{ url: MAP, ms: small ? 8_000 : 15_000 }, { url: SPARE, ms: 27_000 }];
    let wait = 0, silent = false;
    for (const { url, ms } of servers) {
      const signal = AbortSignal.timeout(Math.max(1, Math.min(ms, end - Date.now())));
      try {
        // The spare is slower, so it's always given longer.
        for (let room = url === SPARE ? 'big' as const : roomFor(near); ; room = 'big') {
          const res = await fetch(url, { method: 'POST', signal, headers: { 'User-Agent': WHO, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ data: mapQuery(near, room) }) });
          // 504 is how it says there's no room for this search yet, and 429 that we've asked too often.
          if ([429, 503, 504].includes(res.status)) { wait = Math.max(wait, Number(res.headers.get('retry-after')) || 10); break; }
          if (!res.ok) break;
          const data = await res.json();
          // It answers 200 even when it ran out of time or memory, with only some of the places or none.
          if (!/error|timed out|out of memory/i.test(String(data?.remark || ''))) return fine(cleanPlaces(data));
          if (room === 'big') return no('That was too much for the map. Try a smaller distance or fewer kinds of business.', 502);
        }
      } catch { silent = true; }
    }
    // A small search nobody answered is worth another go. A big one is likelier to need cutting down.
    if (wait || (silent && small)) return busy(wait || 10);
    return silent ? no('The map didn’t answer in time. Try again, or a smaller distance.', 504) : no('The map had a problem. Try again in a minute.', 502);
  } finally { asking--; }
}
