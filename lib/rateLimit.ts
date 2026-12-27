// lib/rateLimit.ts
//
// A simple per-address limit for routes that spend Biscuit's own allowance with
// another service. Kept in memory, so each server instance counts separately:
// it stops one visitor using everything up, not a determined crowd. A rule in
// Vercel's firewall is the stronger version of this.

const WINDOW_MS = 60_000;
const MAX_KEYS = 5_000;
const hits = new Map<string, { n: number; until: number }>();

/** True once this address has made more than `max` requests to `name` in a minute. */
export function overLimit(req: Request, name: string, max: number, now = Date.now()): boolean {
  const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || req.headers.get('x-real-ip');
  if (!ip) return false; // run locally with nothing in front: everyone looks the same
  const key = `${name}|${ip}`;
  const h = hits.get(key);
  if (h && h.until > now) return ++h.n > max;
  if (hits.size >= MAX_KEYS) for (const [k, v] of hits) if (v.until <= now || hits.size >= MAX_KEYS) hits.delete(k);
  hits.set(key, { n: 1, until: now + WINDOW_MS });
  return false;
}
