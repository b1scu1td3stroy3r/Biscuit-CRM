// packages/storage/src/emailCheck.ts
//
// Checks a suspicious email (a saved .eml file) or pasted message for signs of
// a scam. Everything happens here in the browser: nothing is sent, saved or
// opened. The message is hostile input, so its HTML is only ever read as text,
// never put on the page, and every loop over it has a limit.

import { domainOf, hasOddLetters, isFreeMail, isUnproven, Lookalike, lookalike, plainHost, registeredDomain } from './scamDomains';
import { findScamWords, Level, Sign } from './scamWords';

export const MAX_EMAIL_BYTES = 15 * 1024 * 1024;
const MAX_PART = 1024 * 1024;

export interface KnownPerson { name: string; email?: string }
export interface EmailReport {
  verdict: 'danger' | 'warning' | 'clear';
  from?: { name: string; address: string };
  subject?: string;
  signs: Sign[];
}

type Header = [name: string, value: string];
interface Link { href: string; text: string }
interface Parsed { headers: Header[]; text: string; links: Link[]; files: string[]; form: boolean; inner: boolean }

// ---- reading the file ----

const LATIN = 32768;
function toBinary(bytes: Uint8Array): string {
  const out: string[] = [];
  for (let i = 0; i < bytes.length; i += LATIN) out.push(String.fromCharCode(...bytes.subarray(i, i + LATIN)));
  return out.join('');
}
const toBytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);

function decode(bytes: Uint8Array, charset: string): string {
  try { return new TextDecoder(charset || 'utf-8').decode(bytes); } catch { return new TextDecoder('utf-8').decode(bytes); }
}
function fromBase64(s: string): Uint8Array {
  const clean = s.replace(/[^A-Za-z0-9+/]/g, '');
  try { return toBytes(atob(clean.slice(0, clean.length - (clean.length % 4 === 1 ? 1 : 0)))); } catch { return new Uint8Array(); }
}
const fromQuoted = (s: string) => toBytes(s.replace(/=[ \t]*\r?\n/g, '').replace(/=([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))));

/** =?utf-8?B?…?= and friends in names and subjects. */
function decodeWords(s: string): string {
  return s.replace(/\?=\s+=\?/g, '?==?').replace(/=\?([\w-]{1,40})(?:\*[\w-]*)?\?([BbQq])\?([^?\s]*)\?=/g, (_, cs, how, body) =>
    decode(/b/i.test(how) ? fromBase64(body) : fromQuoted(body.replace(/_/g, ' ')), cs));
}

function splitMessage(raw: string): { headers: Header[]; body: string } {
  const gap = /\r?\n\r?\n/.exec(raw);
  const head = (gap ? raw.slice(0, gap.index) : raw).slice(0, 512 * 1024);
  const headers: Header[] = [];
  for (const line of head.split(/\r?\n/).slice(0, 5000)) {
    if (/^[ \t]/.test(line) && headers.length) { const last = headers[headers.length - 1]; if (last[1].length < 20_000) last[1] += ` ${line.trim()}`; continue; }
    const at = line.indexOf(':');
    if (at > 0 && /^[!-9;-~]+$/.test(line.slice(0, at))) headers.push([line.slice(0, at).toLowerCase(), line.slice(at + 1).trim()]);
  }
  return { headers, body: gap ? raw.slice(gap.index + gap[0].length) : '' };
}
const first = (h: Header[], name: string) => h.find(([n]) => n === name)?.[1] || '';
const all = (h: Header[], name: string) => h.filter(([n]) => n === name).map(([, v]) => v);
function param(value: string, name: string): string {
  const m = new RegExp(`;\\s*${name}\\*?(?:0\\*?)?\\s*=\\s*(?:"([^"]{0,300})"|([^;\\s]{0,300}))`, 'i').exec(value.slice(0, 4000));
  const v = m ? m[1] ?? m[2] : '';
  const ext = /^[\w-]*'[\w-]*'(.*)$/.exec(v);
  if (ext) { try { return decodeURIComponent(ext[1]); } catch { return ext[1]; } }
  return decodeWords(v);
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', pound: '£', rsquo: '’', lsquo: '‘', zwnj: '', shy: '' };
const unescapeHtml = (s: string) => s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]{2,8}));?/gi, (m, hex, dec, name) => {
  if (name) return NAMED[name.toLowerCase()] ?? m;
  const code = hex ? parseInt(hex, 16) : Number(dec);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
});

/** The words and links in some HTML, read in one pass without ever building a page from it. */
export function readHtml(html: string): { text: string; links: Link[]; form: boolean } {
  const text: string[] = [], links: Link[] = [];
  let form = false, open: { href: string; from: number } | null = null;
  const close = () => { if (open && links.length < 500) links.push({ href: open.href, text: text.slice(open.from).join('').replace(/\s+/g, ' ').trim() }); open = null; };
  // Looking for closing tags in lower case once keeps this one pass, however many tags there are.
  const lower = html.toLowerCase();
  for (let i = 0; i < html.length;) {
    const lt = html.indexOf('<', i);
    text.push(unescapeHtml(html.slice(i, lt < 0 ? html.length : lt)));
    if (lt < 0) break;
    if (html.startsWith('<!--', lt)) { const end = html.indexOf('-->', lt + 4); if (end < 0) break; i = end + 3; continue; }
    let end = lt + 1, quote = '';
    for (; end < html.length; end++) { const c = html[end]; if (quote) { if (c === quote) quote = ''; } else if (c === '"' || c === "'") quote = c; else if (c === '>') break; }
    // An unclosed quote mustn't hide the rest of the message.
    if (end >= html.length) { end = html.indexOf('>', lt); if (end < 0) break; }
    const tag = html.slice(lt + 1, Math.min(end, lt + 8000));
    const name = /^\/?[a-z][a-z0-9]*/i.exec(tag)?.[0].toLowerCase() || '';
    i = end + 1;
    if (name === 'script' || name === 'style') { const stop = lower.indexOf(`</${name}`, i); if (stop < 0) break; i = stop; continue; }
    if (name === 'form' || name === 'input') form = true;
    if (name === 'a' || name === 'area') {
      close();
      const href = /(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
      if (href) open = { href: unescapeHtml(href[1] ?? href[2] ?? href[3]), from: text.length };
      if (name === 'area') close();
    } else if (name === '/a') close();
    else if (/^\/?(p|div|br|tr|li|h[1-6]|table|td)$/.test(name)) text.push(name === 'br' || name === 'td' || name === '/td' ? '\n' : '\n\n');
  }
  close();
  return { text: text.join(''), links, form };
}

function readPart(raw: string, into: Parsed, depth: number, budget: { parts: number }): void {
  if (depth > 8 || budget.parts-- <= 0) return;
  const { headers, body } = splitMessage(raw);
  if (depth === 0) into.headers = headers;
  const type = first(headers, 'content-type') || 'text/plain';
  const kind = type.split(';')[0].trim().toLowerCase();
  if (kind.startsWith('multipart/')) {
    const mark = param(type, 'boundary');
    if (mark) for (const part of `\n${body}`.split(`\n--${mark}`).slice(1, 200)) if (!part.startsWith('--')) readPart(part.replace(/^[ \t]*\r?\n/, ''), into, depth + 1, budget);
    return;
  }
  const disposition = first(headers, 'content-disposition');
  const name = param(disposition, 'filename') || param(type, 'name');
  if (kind === 'message/rfc822') { into.inner = true; const inside = splitMessage(body); readPart(`Content-Type: ${first(inside.headers, 'content-type') || 'text/plain'}\nContent-Transfer-Encoding: ${first(inside.headers, 'content-transfer-encoding')}\n\n${inside.body}`, into, depth + 1, budget); return; }
  if (name) into.files.push(name);
  if (/^\s*attachment/i.test(disposition) || !/^text\/(plain|html)$/.test(kind)) return;
  const how = first(headers, 'content-transfer-encoding').trim().toLowerCase();
  const some = body.slice(0, MAX_PART * 2);
  const words = decode(how === 'base64' ? fromBase64(some) : how === 'quoted-printable' ? fromQuoted(some) : toBytes(some), param(type, 'charset')).slice(0, MAX_PART);
  if (kind === 'text/html') { const h = readHtml(words); into.text += `\n\n${h.text}`; into.links.push(...h.links); into.form ||= h.form; }
  else { into.text += `\n\n${words}`; into.links.push(...plainLinks(words)); }
}

const plainLinks = (s: string): Link[] => [...s.matchAll(/\bhttps?:\/\/[^\s<>"')\]]{3,2000}/gi)].slice(0, 200).map((m) => ({ href: m[0], text: '' }));

/** Names and addresses from a From or Reply-To header. */
export function readAddresses(value: string): { name: string; address: string }[] {
  const parts: string[] = [];
  let now = '', quote = false, angle = false, note = 0;
  for (let i = 0; i < Math.min(value.length, 5000); i++) {
    const c = value[i];
    if (c === '\\' && (quote || note)) { if (!note) now += value[i + 1] || ''; i++; continue; }
    if (note) { if (c === '(') note++; else if (c === ')') note--; continue; }
    if (c === '"') { quote = !quote; continue; }
    if (!quote) {
      if (c === '(') { note++; continue; }
      if (c === '<') angle = true; else if (c === '>') angle = false;
      if (c === ',' && !angle) { parts.push(now); now = ''; continue; }
    }
    now += quote && (c === '<' || c === '>') ? (c === '<' ? '‹' : '›') : c;
  }
  return [...parts, now].map((p) => {
    const m = /<([^<>]*)>[^<>]*$/.exec(p);
    return { name: decodeWords(m ? p.slice(0, m.index).trim() : '').replace(/\s+/g, ' ').trim(), address: (m ? m[1] : p).trim().toLowerCase() };
  }).filter((a) => a.address.includes('@'));
}

// ---- who really sent it ----

export interface Proof { spf?: string; dkim?: string; dmarc?: string }

/**
 * Your mail provider's own check on the sender, or null if it can't be told
 * from one the sender wrote. Anyone can put an Authentication-Results line in
 * an email they send, so it only counts if it names the same server that the
 * top "Received: from … by …" line says took the message in: providers add
 * theirs above whatever arrived. Only the top result line is looked at.
 */
export function senderProof(headers: Header[], fromDomain: string): Proof | null {
  const by = all(headers, 'received').map((r) => /^from\s.{1,1500}?\sby\s+([a-z0-9.-]+)/i.exec(r)?.[1]).find(Boolean);
  const top = first(headers, 'authentication-results');
  if (!by || !top) return null;
  const server = registeredDomain(by);
  const id = /^\s*([a-z0-9.-]+)(?:\s+\d+)?\s*;/i.exec(top)?.[1];
  // Microsoft leaves its own name out.
  if (id ? registeredDomain(id) !== server : server !== 'outlook.com') return null;
  // Notes in brackets and quotes can hold anything the sender likes, so they go before reading results.
  const plain = top.replace(/"[^"]{0,500}"/g, ' ').replace(/\([^()]{0,500}\)/g, ' ').toLowerCase();
  const read = (k: string) => new RegExp(`(?:^|[;\\s])${k}=([a-z]+)`).exec(plain)?.[1];
  const about = /header\.from=([^\s;]+)/.exec(plain)?.[1];
  if (about && registeredDomain(about.replace(/^.*@/, '')) !== fromDomain) return null;
  return { spf: read('spf'), dkim: read('dkim'), dmarc: read('dmarc') };
}

// ---- links and files ----

const SHORT = new Set(['bit.ly', 'tinyurl.com', 't.co', 'goo.gl', 'is.gd', 'ow.ly', 'rebrand.ly', 'cutt.ly', 'rb.gy', 'shorturl.at', 'tiny.cc', 's.id']);

/** The address a link really opens, looking through the wrappers mail services put round links. */
function realUrl(href: string): URL | null {
  let url: URL | null = null;
  let next = href.trim().replace(/[\t\r\n]/g, '');
  for (let i = 0; i < 4; i++) {
    try { url = new URL(next); } catch { return url; }
    const host = url.hostname;
    const inner = /\.safelinks\.protection\.outlook\.com$/.test(host) ? url.searchParams.get('url') : /^(www\.)?google\.[a-z.]{2,6}$/.test(host) && url.pathname === '/url' ? url.searchParams.get('q') || url.searchParams.get('url') : null;
    if (!inner) return url;
    next = inner;
  }
  return url;
}

const NOT_SITES = /\.(pdf|docx?|xlsx?|pptx?|csv|txt|png|jpe?g|gif|zip|html?|js)$/;
const RUNS = /\.(exe|scr|com|pif|bat|cmd|ps1|vbs?|vbe|jse?|wsf|wsh|hta|msi|msix|appx|jar|lnk|url|iso|img|vhdx?|reg|dll|cpl|scf|chm|one|xll|apk|dmg|app|command|desktop|sh)$/;
const MACROS = /\.(docm|dotm|xlsm|xltm|xlam|pptm|ppam|ppsm|xls|doc|slk)$/;
const PACKED = /\.(zip|rar|7z|gz|tar|cab|ace|arj|z)$/;

const HOW: Record<Lookalike['how'], (of: string) => string> = {
  inside: (of) => `It has ${of} in the middle to look right, but the part that counts is at the end.`,
  letters: (of) => `Some letters are swapped for ones that look the same as in ${of}.`,
  slip: (of) => `It’s one letter away from ${of}.`,
  ending: (of) => `It has the same name as ${of} but a different ending, which anyone can register.`,
  extra: (of) => `It has extra words around the name in ${of}.`,
};

function checkLinks(links: Link[], known: Set<string>): Sign[] {
  const signs: Sign[] = [];
  for (const { href, text } of links) {
    if (/^\s*(mailto|tel|sms|cid|#)/i.test(href) || !href.trim()) continue;
    const url = realUrl(href);
    if (!url) continue;
    if (!/^https?:$/.test(url.protocol)) { signs.push({ id: 'link-runs', level: 'danger', title: 'A link that isn’t to a website', why: 'It would try to run or open something instead of a page.', quote: `${url.protocol}…` }); continue; }
    const host = plainHost(url.hostname);
    const shown = /(?:^|[\s/(])((?:[a-z0-9-]{1,63}\.){1,5}[a-z]{2,24})(?=$|[\s/:?).,])/i.exec(text)?.[1]?.toLowerCase();
    if (shown && !text.includes('@') && !NOT_SITES.test(shown) && registeredDomain(shown) !== registeredDomain(host)) signs.push({ id: 'link-differs', level: 'warning', title: 'A link goes somewhere other than it says', why: 'Some newsletters do this to count clicks, but it’s also how people are sent to fake sites.', quote: `Says ${shown}, opens ${host}` });
    const like = lookalike(host, known);
    if (like) signs.push({ id: 'link-lookalike', level: like.strong ? 'danger' : 'warning', title: `A link to a site that looks like ${like.of}`, why: HOW[like.how](like.of), quote: host });
    else if (hasOddLetters(host)) signs.push({ id: 'link-letters', level: 'warning', title: 'A link uses letters from other alphabets', why: 'They can look identical to ordinary ones.', quote: host });
    if (/^\d+\.\d+\.\d+\.\d+$|^\[/.test(host)) signs.push({ id: 'link-number', level: 'danger', title: 'A link to a bare number instead of a name', why: 'Real businesses don’t send links like this.', quote: host });
    if (url.username) signs.push({ id: 'link-user', level: 'danger', title: 'A link with a fake start', why: 'Everything before the @ is ignored. The real site is what comes after it.', quote: host });
    if (SHORT.has(host)) signs.push({ id: 'link-short', level: 'warning', title: 'A shortened link', why: 'It hides where it goes until you’ve opened it.', quote: host });
  }
  return signs;
}

function checkFiles(files: string[]): Sign[] {
  return files.flatMap((raw): Sign[] => {
    const name = raw.replace(/[\u202a-\u202e\u2066-\u2069]/g, '').trim().toLowerCase();
    const quote = name.slice(0, 120);
    if (/[\u202a-\u202e\u2066-\u2069]/.test(raw)) return [{ id: 'file-reversed', level: 'danger', title: 'An attachment with a disguised name', why: 'It has hidden characters that make the end of the name read differently.', quote }];
    if (RUNS.test(name)) return [{ id: 'file-runs', level: 'danger', title: 'An attachment that runs a program', why: 'Opening it could take over this computer. No real invoice comes this way.', quote }];
    if (/\.(s?html?|xhtml|svg|mht)$/.test(name)) return [{ id: 'file-page', level: 'danger', title: 'A web page as an attachment', why: 'These usually open a fake sign-in page from your own computer, so there’s no web address to check.', quote }];
    if (MACROS.test(name)) return [{ id: 'file-macros', level: 'warning', title: 'An Office file that can run macros', why: 'Don’t choose Enable content, whatever it says inside.', quote }];
    if (PACKED.test(name)) return [{ id: 'file-packed', level: 'warning', title: 'A compressed attachment', why: 'Zipping a file hides what’s in it from virus checks.', quote }];
    return [];
  });
}

// ---- putting it together ----

const RANK: Record<Level, number> = { danger: 0, warning: 1, info: 2 };
function report(signs: Sign[], more: Partial<EmailReport> = {}): EmailReport {
  const seen = new Set<string>();
  const kept = signs.filter((s) => { const k = `${s.id}|${s.quote || ''}`; if (seen.has(k)) return false; seen.add(k); return true; }).sort((a, b) => RANK[a.level] - RANK[b.level]);
  const verdict = kept.some((s) => s.level === 'danger') ? 'danger' : kept.some((s) => s.level === 'warning') ? 'warning' : 'clear';
  return { verdict, signs: kept.slice(0, 40), ...more };
}

const sameName = (s: string) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Customers, staff and suppliers, to compare senders against. Leads are left out: a scammer can make themselves one. */
export function peopleYouTrust(contacts: { name?: string; company?: string; email?: string; stage?: string; isDeleted?: boolean }[], staff: { name?: string; email?: string }[], suppliers: { name?: string; contact?: string; email?: string }[]): KnownPerson[] {
  const both = (email: string | undefined, ...names: (string | undefined)[]) => names.filter(Boolean).map((name) => ({ name: name!, email }));
  return [...contacts.filter((c) => !c.isDeleted && !isUnproven(c)).flatMap((c) => both(c.email, c.name, c.company)), ...staff.flatMap((s) => both(s.email, s.name)), ...suppliers.flatMap((v) => both(v.email, v.name, v.contact))];
}

/** Domains of the people you deal with, leaving out ones anybody can have. */
export function knownDomains(people: KnownPerson[]): Set<string> {
  return new Set(people.map((p) => domainOf(p.email || '')).filter((d) => d && !isFreeMail(d)));
}

/** A text, WhatsApp or email someone has pasted in: only the words and links can be checked. */
export function checkMessageText(text: string, people: KnownPerson[] = []): EmailReport {
  return report([...findScamWords(text), ...checkLinks(plainLinks(text.slice(0, MAX_PART)), knownDomains(people))]);
}

export function checkEmail(bytes: Uint8Array, people: KnownPerson[] = []): EmailReport {
  if (bytes.length > MAX_EMAIL_BYTES) throw new Error('That file is too big to check (over 15 MB).');
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11) throw new Error('That’s an Outlook .msg file, which Biscuit CRM can’t read. In Outlook on the web, open the email, choose the three dots, then Save as or Download, to get a .eml file.');
  const mail: Parsed = { headers: [], text: '', links: [], files: [], form: false, inner: false };
  readPart(toBinary(bytes), mail, 0, { parts: 200 });
  const fromLines = all(mail.headers, 'from');
  if (!fromLines.length) throw new Error('That doesn’t look like a saved email. Save it as a .eml file, or paste the words in instead.');

  const signs: Sign[] = [];
  const known = knownDomains(people);
  const froms = fromLines.flatMap(readAddresses);
  const from = froms[0] || { name: '', address: '' };
  const domain = domainOf(from.address);
  const lookSign = (address: string, id: string, what: string) => {
    const host = address.slice(address.lastIndexOf('@') + 1);
    const like = lookalike(host, known);
    if (like) signs.push({ id, level: like.strong ? 'danger' : 'warning', title: `${what} looks like ${like.of}, but isn’t`, why: HOW[like.how](like.of), quote: address });
    else if (hasOddLetters(host)) signs.push({ id: `${id}-letters`, level: 'warning', title: `${what} uses letters from other alphabets`, why: 'They can look identical to ordinary ones.', quote: address });
  };

  if (froms.length !== 1) signs.push({ id: 'from-many', level: 'danger', title: froms.length ? 'It claims more than one sender' : 'There’s no proper sender address', why: 'Different apps show different ones, which is a way to hide who it’s from.', quote: froms.map((f) => f.address).join(', ').slice(0, 160) || undefined });
  if (from.address) lookSign(from.address, 'from-lookalike', 'The sender’s address');

  const inName = /[^\s<>"'(),;:]+@[^\s<>"'(),;:]+\.[^\s<>"'(),;:]+/.exec(from.name)?.[0].toLowerCase();
  if (inName && domainOf(inName) !== domain) signs.push({ id: 'from-name-address', level: 'danger', title: 'The sender’s name shows a different address', why: 'Phones often show only the name, so this makes it look like someone else.', quote: `Shows ${inName}, really ${from.address}` });

  const shown = sameName(from.name);
  const theirs = shown.length >= 5 ? people.filter((p) => p.email && sameName(p.name) === shown) : [];
  if (theirs.length && !theirs.some((p) => p.email!.trim().toLowerCase() === from.address || (!isFreeMail(domain) && domainOf(p.email!) === domain))) {
    signs.push({ id: 'from-impostor', level: 'danger', title: `It uses ${from.name}’s name, but not their address`, why: 'You have someone by that name in Biscuit CRM with a different email address. Check with them another way.', quote: from.address });
  }

  const reply = readAddresses(first(mail.headers, 'reply-to')).find((r) => domainOf(r.address) !== domain);
  if (reply) {
    signs.push({ id: 'reply-elsewhere', level: isFreeMail(domainOf(reply.address)) && !isFreeMail(domain) ? 'danger' : 'warning', title: 'Replies go to a different address', why: 'Some services do this for good reasons. It’s also how a scammer who can’t read the real mailbox gets your answer.', quote: `From ${from.address}, replies to ${reply.address}` });
    lookSign(reply.address, 'reply-lookalike', 'The reply address');
  }

  const proof = senderProof(mail.headers, domain);
  if (!proof?.dmarc && !proof?.spf) signs.push({ id: 'proof-none', level: 'info', title: 'Biscuit CRM couldn’t confirm who sent it', why: 'There’s no result here that’s clearly from your own mail provider. Any others could have been written by the sender, so they’re ignored.' });
  else if (proof.dmarc === 'fail') signs.push({ id: 'proof-fail', level: 'danger', title: 'It didn’t come from who it says', why: `Your mail provider checked and ${domain} didn’t send or approve this.` });
  else if (proof.dmarc === 'pass') signs.push({ id: 'proof-pass', level: 'info', title: `It really was sent through ${domain}`, why: 'That only proves the address is real. The mailbox could have been broken into, or the address could belong to the scammer.' });
  else if (/fail/.test(proof.spf || '') && proof.dkim !== 'pass') signs.push({ id: 'proof-spf', level: 'warning', title: 'The sending server isn’t on their list', why: `${domain} doesn’t say this server may send for it.` });
  else signs.push({ id: 'proof-weak', level: 'info', title: 'The sender’s address isn’t protected against copying', why: `${domain} doesn’t tell mail providers how to spot fakes, so the address on its own proves little.` });

  if (mail.form) signs.push({ id: 'form', level: 'danger', title: 'It has a form to fill in', why: 'Never type details into an email.' });
  if (mail.inner) signs.push({ id: 'inner', level: 'info', title: 'There’s another email inside this one', why: 'Its words, links and files are checked here, but not who sent it. Save that one on its own to check its sender.' });
  signs.push(...findScamWords(`${decodeWords(first(mail.headers, 'subject'))}\n\n${mail.text}`), ...checkLinks(mail.links, known), ...checkFiles(mail.files));
  return report(signs, { from, subject: decodeWords(first(mail.headers, 'subject')).slice(0, 300) });
}
