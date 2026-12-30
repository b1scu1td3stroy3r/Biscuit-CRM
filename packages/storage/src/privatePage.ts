// packages/storage/src/privatePage.ts
//
// What the customer portal (portal.ts) and the members' area (members.ts) both
// need to answer a request safely: the headers every page has, and reading what's
// been sent without trusting its length.

import { hmacHex } from './edgeWorkerRelay';
import { newPortalSecret } from './portalKeys';
import { pageHtml } from './portalPage';

/** A page with no scripts, that can't be framed, kept or searched for. */
export function page(title: string, body: string, status = 200, headers: Record<string, string> = {}, lang?: string, /** Only pages that show the site's own pictures need this. */ pictures = false): Response {
  const nonce = newPortalSecret();
  return new Response(pageHtml(title, body, nonce, lang), {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': `default-src 'none'; style-src 'nonce-${nonce}'; ${pictures ? "img-src 'self'; " : ''}form-action 'self'; frame-ancestors 'none'; base-uri 'none'`,
      // Not no-referrer: with that, browsers send "Origin: null" with this page's own forms, and those are refused.
      'Referrer-Policy': 'same-origin',
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex, nofollow',
      'Cross-Origin-Resource-Policy': 'same-origin', 'Cross-Origin-Opener-Policy': 'same-origin',
      'Strict-Transport-Security': 'max-age=31536000',
      ...headers,
    },
  });
}

/** Reads a body, or gives null if it's over the limit. Stops there, so a length that lies can't fill the memory. */
export async function readBytes(request: Request, max: number): Promise<Uint8Array<ArrayBuffer> | null> {
  if (Number(request.headers.get('content-length') || 0) > max) return null;
  const parts: Uint8Array[] = [], from = request.body?.getReader();
  let n = 0;
  for (;;) {
    const got = await from?.read();
    if (!got || got.done) break;
    n += got.value.length;
    if (n > max) { await from!.cancel().catch(() => {}); return null; }
    parts.push(got.value);
  }
  const out = new Uint8Array(n);
  n = 0;
  for (const p of parts) { out.set(p, n); n += p.length; }
  return out;
}
export async function read(request: Request, max: number): Promise<string | null> { const b = await readBytes(request, max); return b && new TextDecoder().decode(b); }

export const oneLine = (s: string | null, max: number) => (s || '').replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, max);
/** Enough to recognise an address for 10 minutes, and not to learn it. IPv6 goes by network, because one person has billions. */
export const addressHash = (request: Request, token: string) => { const ip = request.headers.get('cf-connecting-ip') || ''; return hmacHex(token, `ask|${ip.includes(':') ? ip.split(':').slice(0, 4).join(':') : ip}`); };

/** A name that's safe in a header. Browsers use the second one, which keeps accents. */
export const download = (name: string) => `attachment; filename="${name.replace(/[^\w. -]/g, '_') || 'file'}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`;
