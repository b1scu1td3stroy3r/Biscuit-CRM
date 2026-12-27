// packages/storage/src/scamDomains.ts
//
// Web and email domains that are made to look like one you trust. Pure
// functions, used by the email checker (emailCheck.ts).

/** Endings people can register names under, so acme.co.uk is the name and co.uk isn't. Not the full public list. */
const TWO_PART = new Set([
  'co.uk', 'org.uk', 'ltd.uk', 'plc.uk', 'me.uk', 'net.uk', 'gov.uk', 'ac.uk', 'sch.uk', 'nhs.uk', 'police.uk',
  'com.au', 'net.au', 'org.au', 'co.nz', 'co.za', 'com.br', 'co.in', 'co.jp', 'com.cn', 'com.hk', 'com.sg', 'com.mx', 'com.tr', 'co.il', 'co.kr',
  // Anyone can have a page on these, so two of them aren't the same owner.
  'github.io', 'web.app', 'firebaseapp.com', 'pages.dev', 'workers.dev', 'vercel.app', 'netlify.app', 'blogspot.com', 'weebly.com', 'wixsite.com', 'azurewebsites.net', 'myshopify.com',
]);

/** Mailboxes anyone can open, so the domain says nothing about who it is. */
const FREE_MAIL = new Set([
  'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'hotmail.co.uk', 'live.com', 'live.co.uk', 'msn.com', 'yahoo.com', 'yahoo.co.uk', 'icloud.com', 'me.com', 'mac.com',
  'aol.com', 'btinternet.com', 'sky.com', 'virginmedia.com', 'talktalk.net', 'proton.me', 'protonmail.com', 'gmx.com', 'gmx.co.uk', 'mail.com', 'zoho.com', 'yandex.com', 'tutanota.com',
]);
export const isFreeMail = (domain: string) => FREE_MAIL.has(domain);

/** Often imitated, so checked even if they aren't in your records. */
const OFTEN_COPIED = ['hmrc.gov.uk', 'microsoft.com', 'office.com', 'google.com', 'paypal.com', 'royalmail.com', 'docusign.com', 'companieshouse.gov.uk', 'barclays.co.uk', 'natwest.com', 'lloydsbank.com', 'santander.co.uk', 'hsbc.co.uk', 'xero.com', 'stripe.com'];

/** The Unicode form of an xn-- label (RFC 3492), or null if it isn't valid. */
export function decodePunycode(input: string): string | null {
  const out: number[] = [];
  const dash = input.lastIndexOf('-');
  for (let j = 0; j < Math.max(dash, 0); j++) out.push(input.charCodeAt(j));
  let n = 128, i = 0, bias = 72;
  for (let at = dash > 0 ? dash + 1 : 0; at < input.length;) {
    const start = i;
    for (let w = 1, k = 36; ; k += 36) {
      if (at >= input.length) return null;
      const c = input.charCodeAt(at++);
      const digit = c >= 48 && c <= 57 ? c - 22 : c >= 97 && c <= 122 ? c - 97 : c >= 65 && c <= 90 ? c - 65 : 36;
      if (digit >= 36) return null;
      i += digit * w;
      const t = k <= bias ? 1 : k >= bias + 26 ? 26 : k - bias;
      if (digit < t) break;
      w *= 36 - t;
      if (w > 0x7fffffff || i > 0x7fffffff) return null;
    }
    const len = out.length + 1;
    let delta = start === 0 ? Math.floor((i - start) / 700) : (i - start) >> 1;
    delta += Math.floor(delta / len);
    let k = 0;
    for (; delta > 455; k += 36) delta = Math.floor(delta / 35);
    bias = k + Math.floor((36 * delta) / (delta + 38));
    n += Math.floor(i / len);
    if (n > 0x10ffff) return null;
    i %= len;
    out.splice(i++, 0, n);
  }
  try { return String.fromCodePoint(...out); } catch { return null; }
}

/** Lower case, no trailing dot, with xn-- names shown as the letters they stand for. */
export function plainHost(host: string): string {
  return String(host || '').toLowerCase().replace(/\.+$/, '').split('.')
    .map((l) => (l.startsWith('xn--') ? decodePunycode(l.slice(4)) ?? l : l)).join('.');
}

/** The part someone registered: mail.accounts.acme.co.uk → acme.co.uk. */
export function registeredDomain(host: string): string {
  const parts = plainHost(host).split('.').filter(Boolean);
  if (parts.length <= 2) return parts.join('.');
  return parts.slice(TWO_PART.has(parts.slice(-2).join('.')) ? -3 : -2).join('.');
}

/**
 * Someone who has only got in touch, not a customer yet. Anyone can become one
 * by filling in a website form or ringing up, using any name and number, so
 * their details never vouch for anybody.
 */
export const isUnproven = (c?: { stage?: string } | null) => !!c && ['Prospect', 'Lead', 'Callback'].includes(String(c.stage));

export const domainOf = (email: string) => { const at = String(email || '').lastIndexOf('@'); return at < 0 ? '' : registeredDomain(email.slice(at + 1).trim()); };

export const hasOddLetters = (host: string) => /[^\x00-\x7f]/.test(plainHost(host));

const LOOKS_LIKE: Record<string, string> = {
  а: 'a', в: 'b', е: 'e', ё: 'e', к: 'k', м: 'm', н: 'h', о: 'o', р: 'p', с: 'c', т: 't', у: 'y', х: 'x', ѕ: 's', і: 'l', ј: 'j', ԁ: 'd', ɡ: 'g', ո: 'n', α: 'a', ο: 'o', ν: 'v', ρ: 'p', τ: 't', ι: 'l', κ: 'k', υ: 'u',
  0: 'o', 1: 'l', 3: 'e', 5: 's', i: 'l', ı: 'l',
};
/** The same for any two names that look the same at a glance: acrne and acme, paypa1 and paypal. */
export function glance(label: string): string {
  const base = label.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  return [...base].map((c) => LOOKS_LIKE[c] ?? c).join('').replace(/rn/g, 'm').replace(/vv/g, 'w').replace(/-/g, '');
}

/** One letter added, missing, wrong or swapped with its neighbour. */
export function oneSlip(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  return short.slice(i) === long.slice(i + 1);
}

export interface Lookalike { of: string; how: 'inside' | 'letters' | 'slip' | 'ending' | 'extra'; strong: boolean }

/** Whether a host is dressed up as one of the domains you deal with. `known` holds registered domains. */
export function lookalike(host: string, known: Iterable<string>): Lookalike | null {
  const plain = plainHost(host);
  const mine = registeredDomain(host);
  const trusted = new Set([...known].filter((k) => k.includes('.') && !FREE_MAIL.has(k)));
  const isKnown = trusted.has(mine) || OFTEN_COPIED.includes(mine);
  const label = mine.split('.')[0];
  if (!label) return null;
  const look = glance(label);
  const weaker: Lookalike[] = [];
  for (const of of new Set([...trusted, ...OFTEN_COPIED])) {
    if (of === mine) continue;
    if (!isKnown && `.${plain}.`.includes(`.${of}.`)) return { of, how: 'inside', strong: true };
    const theirs = of.split('.')[0];
    // Even a domain in your records can be a copy: someone may have added the scammer as a customer.
    if (label !== theirs && look === glance(theirs) && theirs.length >= 3) return { of, how: 'letters', strong: true };
    if (isKnown) continue;
    if (label === theirs) weaker.push({ of, how: 'ending', strong: false });
    else if (theirs.length >= 5 && oneSlip(label, theirs)) weaker.unshift({ of, how: 'slip', strong: theirs.length >= 7 });
    else if (theirs.length >= 5 && label.split('-').includes(theirs) || theirs.length >= 6 && (label.startsWith(theirs) || label.endsWith(theirs))) weaker.push({ of, how: 'extra', strong: false });
  }
  return weaker.find((w) => w.strong) || weaker[0] || null;
}
