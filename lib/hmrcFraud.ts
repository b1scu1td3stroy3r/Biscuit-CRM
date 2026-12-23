// lib/hmrcFraud.ts
//
// HMRC fraud prevention headers for the WEB_APP_VIA_SERVER connection method:
// the business uses Biscuit in a browser, and Biscuit's server calls HMRC.
//
// The browser collects what only it can see (screen, window, time zone, user
// agent, device ID) and sends it with each request as `Gov-Client-*` headers
// (packages/storage/src/hmrcClient.ts). This module keeps only the headers it
// recognises, checks their shape, and adds what the server knows: the client's
// public IP from the platform's forwarding header, and Biscuit's own details.
//
// Headers Biscuit cannot honestly fill are left out rather than invented:
// - Gov-Client-Public-Port: Vercel does not pass on the client's source port.
// - Gov-Client-Multi-Factor: Biscuit has no multi-factor step of its own;
//   sign-in to Google or Microsoft happens at their end.
// - Gov-Vendor-License-IDs: Biscuit is free and has no licences.
// HMRC asks vendors to explain any omissions when applying for production
// credentials; this list is that explanation.

export const VENDOR_PRODUCT_NAME = 'Biscuit CRM';

/** Client headers accepted from the browser, with a sanity check on each value. */
const CLIENT_HEADERS: Record<string, RegExp> = {
  'gov-client-browser-js-user-agent': /^[\x20-\x7e]{1,512}$/,
  'gov-client-device-id': /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  'gov-client-public-ip-timestamp': /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
  'gov-client-screens': /^width=[1-9]\d{0,4}&height=[1-9]\d{0,4}&scaling-factor=[\d.]{1,6}&colour-depth=\d{1,3}(,width=[1-9]\d{0,4}&height=[1-9]\d{0,4}&scaling-factor=[\d.]{1,6}&colour-depth=\d{1,3})*$/,
  'gov-client-timezone': /^UTC[+-]\d{2}:\d{2}$/,
  'gov-client-user-ids': /^[A-Za-z0-9%._~-]{1,64}=[A-Za-z0-9%._~-]{1,256}(&[A-Za-z0-9%._~-]{1,64}=[A-Za-z0-9%._~-]{1,256})*$/,
  'gov-client-window-size': /^width=[1-9]\d{0,4}&height=[1-9]\d{0,4}$/,
};

/** First address in x-forwarded-for, else x-real-ip. Only plain IPv4 or IPv6. */
export function clientPublicIp(get: (name: string) => string | null): string | null {
  const forwarded = (get('x-forwarded-for') || '').split(',')[0].trim();
  const ip = forwarded || (get('x-real-ip') || '').trim();
  return /^[0-9a-fA-F:.]{2,45}$/.test(ip) ? ip : null;
}

export interface FraudHeaderInput {
  /** Reads a header from the incoming browser request. */
  get: (name: string) => string | null;
  /** Biscuit's version, e.g. from package.json. */
  version: string;
  /** The public IP Biscuit's server calls HMRC from, if known. */
  vendorPublicIp?: string | null;
}

/** The full set of headers to send to HMRC for one request. */
export function buildFraudHeaders({ get, version, vendorPublicIp }: FraudHeaderInput): Record<string, string> {
  const out: Record<string, string> = {
    'Gov-Client-Connection-Method': 'WEB_APP_VIA_SERVER',
    'Gov-Vendor-Product-Name': encodeURIComponent(VENDOR_PRODUCT_NAME),
    'Gov-Vendor-Version': `biscuit-crm=${encodeURIComponent(version)}`,
  };

  for (const [name, pattern] of Object.entries(CLIENT_HEADERS)) {
    const value = get(name);
    if (value && pattern.test(value)) out[canonical(name)] = value;
  }

  const clientIp = clientPublicIp(get);
  if (clientIp) out['Gov-Client-Public-IP'] = clientIp;
  if (vendorPublicIp && /^[0-9a-fA-F:.]{2,45}$/.test(vendorPublicIp)) {
    out['Gov-Vendor-Public-IP'] = vendorPublicIp;
    if (clientIp) out['Gov-Vendor-Forwarded'] = `by=${encodeURIComponent(vendorPublicIp)}&for=${encodeURIComponent(clientIp)}`;
  }
  return out;
}

function canonical(name: string): string {
  return name.replace(/(^|-)([a-z])/g, (_, dash, c) => dash + c.toUpperCase()).replace('-Ip-', '-IP-').replace('-Js-', '-JS-').replace('-Ids', '-IDs').replace('-Id', '-ID');
}

let cachedVendorIp: { ip: string | null; at: number } | null = null;

/** Looks up the server's outbound IP once an hour. Failures leave the header out. */
export async function vendorPublicIp(fetchImpl: typeof fetch = fetch): Promise<string | null> {
  if (cachedVendorIp && Date.now() - cachedVendorIp.at < 60 * 60 * 1000) return cachedVendorIp.ip;
  let ip: string | null = null;
  try {
    const res = await fetchImpl('https://api.ipify.org', { cache: 'no-store' });
    const text = res.ok ? (await res.text()).trim() : '';
    ip = /^[0-9a-fA-F:.]{2,45}$/.test(text) ? text : null;
  } catch {
    ip = null;
  }
  cachedVendorIp = { ip, at: Date.now() };
  return ip;
}

/** For tests. */
export function resetVendorIpCache() {
  cachedVendorIp = null;
}
