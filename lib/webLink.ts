// lib/webLink.ts
//
// A typed or shared address, if it's safe to turn into a link: https only, and
// no name or password hidden in it. Anything else (javascript:, data:, a
// half-typed address) gives undefined, so no link is made.

export function webLink(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^\s*https:\/\//i.test(value)) return undefined;
  try {
    const u = new URL(value.trim());
    return u.protocol === 'https:' && !u.username && !u.password ? u.href : undefined;
  } catch {
    return undefined;
  }
}
