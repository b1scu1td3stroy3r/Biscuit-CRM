// packages/storage/src/websitePublish.ts
//
// Update my website: sends the files to the business's own Worker
// (workers/website), which puts them live. The Cloudflare key stays there.
// The address and publishing token stay in this browser.

import { db } from './db';
import type { OnWeb, Last } from './website';
import { fingerprint, OutFile } from './websitePages';
import { readyToGo } from './websiteStore';
import { isSample, usedByAnotherCompany, workspaceIsCurrent } from './workspace';

const KEY = 'biscuit_website_settings';
export interface WebsiteLink { url: string; token: string }
export function loadWebsiteLink(): WebsiteLink | null {
  try { const s = JSON.parse(globalThis.localStorage?.getItem(KEY) || 'null'); return s?.url && s?.token ? { url: String(s.url), token: String(s.token) } : null; } catch { return null; }
}
/** What was being put live, kept until Biscuit hears that it worked. Without it, its own update would look like somebody else's. */
function unheard(url: string): OnWeb | undefined {
  try { const s = JSON.parse(globalThis.localStorage?.getItem(KEY) || 'null'); return s?.url === url && s.sent?.print ? (s.sent as OnWeb) : undefined; } catch { return undefined; }
}
const note = (s: WebsiteLink, sent?: OnWeb) => globalThis.localStorage?.setItem(KEY, JSON.stringify({ url: s.url, token: s.token, ...(sent ? { sent } : {}) }));
/** The last one it knows is on the web, or the one it never heard about if that's what's there. */
async function lastOn(s: WebsiteLink, there: string, last?: Last): Promise<OnWeb | undefined> {
  const mine = unheard(s.url);
  if (!there || mine?.print !== there || last?.web?.print === there) return last?.web;
  await db.website.put({ id: 'last', at: last?.at ?? '', by: last?.by ?? '', files: last?.files ?? {}, web: mine }); note(s);
  return mine;
}
export const forgetWebsiteLink = () => globalThis.localStorage?.removeItem(KEY);

export class WebsiteError extends Error { constructor(message: string, readonly status = 0) { super(message); } }
/** How long to wait for an answer. Without a limit, one that never came would say Sending for ever. */
const WAIT = 45_000;
const LATE = -1;
async function ask(s: WebsiteLink, path: string, init: RequestInit, fetchImpl: typeof fetch, limit = WAIT): Promise<any> {
  if (isSample()) throw new Error('This is the sample business, so nothing goes on the web from here.');
  if (!workspaceIsCurrent()) throw new Error('This browser has switched account. Reload the page.');
  const stop = new AbortController(), clock = setTimeout(() => stop.abort(), limit), late = () => new WebsiteError('Your website didn’t answer in time. Try again: it carries on from where it got to.', LATE);
  let res: Response, told: any;
  try {
    res = await fetchImpl(`${s.url}/_publish/${path}`, { ...init, redirect: 'error', credentials: 'omit', cache: 'no-store', signal: stop.signal, headers: { ...init.headers, Authorization: `Bearer ${s.token}` } });
    told = await res.json().catch(() => null);
  } catch { throw stop.signal.aborted ? late() : new WebsiteError('Biscuit CRM couldn’t reach your website. Check that you’re online, then try again.'); } finally { clearTimeout(clock); }
  if (!told && stop.signal.aborted) throw late();
  if (res.ok && told) return told;
  if (res.status === 401) throw new WebsiteError('Your website refused the publishing token. If it was changed, connect again with the new one.', 401);
  throw new WebsiteError(typeof told?.error === 'string' ? told.error : `Your website returned ${res.status}.`, res.status);
}
const post = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/** Checks the address, the token, and that the website's key can't reach anything else. Then keeps the first two in this browser. */
export async function connectWebsite(url: string, token: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  let at: URL;
  try { at = new URL(url.trim()); } catch { throw new Error('That address isn’t right. It looks like https://biscuit-website.yourname.workers.dev'); }
  if (at.hostname !== 'localhost' && (at.protocol !== 'https:' || !at.hostname.endsWith('.workers.dev'))) throw new Error('Use the address that ends in .workers.dev, starting with https://. That’s so even if your website has an address of its own.');
  const s = { url: at.origin, token: token.trim() };
  if (!s.token) throw new Error('Paste the publishing token.');
  const other = usedByAnotherCompany(KEY, (v) => v.url === s.url);
  if (other) throw new Error(`${other} already uses that website. Each company needs its own, or one would replace the other’s.`);
  const told = await ask(s, 'site?check', {}, fetchImpl).catch((e) => { throw e instanceof WebsiteError && e.status === 404 ? new Error('That address answered, but it isn’t set up for Biscuit CRM to update.') : e; });
  if (told.biscuit !== 'website') throw new Error('That address answered, but it isn’t set up for Biscuit CRM to update.');
  if (told.key === 'strong') throw new Error('The website’s Cloudflare key can do more than change the website. If it got out, someone could change your other pages too. Delete that key, make one for this Worker only, and run set-keys.sh again.');
  if (told.key !== 'ok') throw new Error(`The website’s Cloudflare key couldn’t be checked. ${told.key === 'bad' ? 'It may have run out, or be for something else.' : 'Try again in a minute.'}${told.why ? ` (${String(told.why).slice(0, 300)})` : ''}`);
  globalThis.localStorage?.setItem(KEY, JSON.stringify(s));
}

/** The website sets its own safety settings, so ours isn't sent. */
const sent = (files: OutFile[]) => files.filter((f) => f.path !== '_headers');
const TYPES: Record<string, string> = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', jpg: 'image/jpeg', png: 'image/png', txt: 'text/plain; charset=utf-8', xml: 'application/xml; charset=utf-8' };
const ending = (path: string) => path.slice(path.lastIndexOf('.') + 1);
const bytesOf = (d: OutFile['data']) => (typeof d === 'string' ? new TextEncoder().encode(d) : d);
function base64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
interface Packed { path: string; hash: string; size: number; type: string; body: string }
/** The kind of file is part of its name to Cloudflare, so the same words as a page and as a stylesheet stay apart. */
const pack = (files: OutFile[]): Promise<Packed[]> => Promise.all(sent(files).map(async (f) => { const b = bytesOf(f.data), body = base64(b); return { path: `/${f.path}`, hash: await fingerprint(body + ending(f.path)), size: b.length, type: TYPES[ending(f.path)], body }; }));
const wholeOf = (packed: Packed[]) => fingerprint(JSON.stringify(packed.map((f) => [f.path, f.hash]).sort((a, b) => (a[0] < b[0] ? -1 : 1))));

export type SiteState = 'ours' | 'empty' | 'other';
const stateOf = (site: string, web?: OnWeb): SiteState => (!site ? 'empty' : site === web?.print ? 'ours' : 'other');
/** Whether the website is what Biscuit last put there. */
export async function lookAtWebsite(fetchImpl: typeof fetch = fetch): Promise<SiteState> {
  const s = loadWebsiteLink(), last = (await db.website.get('last')) as Last | undefined;
  if (!s) throw new Error('Connect your website first.');
  const { site } = await ask(s, 'site', {}, fetchImpl);
  return stateOf(site, await lastOn(s, site, last));
}

type Me = { id?: number; department: string; name: string };
export interface Update { sent: number; /** False if Cloudflare has it but the old one was still showing when we stopped looking. */ live: boolean }
/**
 * Puts the website live. If the one there isn't what Biscuit last sent, it's
 * refused (status 409) unless `over`. Pressing it again after a failure is safe:
 * nothing changes for visitors until the last step, and that replaces everything at once.
 */
export async function updateWebsite(me: Me, seen: Record<string, string>, over = false, say: (what: string) => void = () => {}, fetchImpl: typeof fetch = fetch, wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): Promise<Update> {
  const s = loadWebsiteLink();
  if (!s) throw new Error('Connect your website first.');
  const r = await readyToGo(me, seen), packed = await pack(r.files), print = await wholeOf(packed);
  const mine = (): OnWeb => ({ at: new Date().toISOString(), by: me.name, files: r.prints, print });
  const keep = async () => { await db.website.put({ id: 'last', at: r.last?.at ?? '', by: r.last?.by ?? '', files: r.last?.files ?? {}, web: mine() }); note(s); };
  say('Checking what’s changed…');
  // The last time may have worked without Biscuit hearing back.
  const there = (await ask(s, 'site', {}, fetchImpl)).site;
  const web = await lastOn(s, there, r.last);
  if (there === print) { await keep(); return { sent: 0, live: true }; }
  let { pass, send } = await ask(s, 'start', post({ files: Object.fromEntries(packed.map((f) => [f.path, { hash: f.hash, size: f.size }])), // An empty one has nothing to lose. If a colleague fills it first, this is refused.
    was: there === '' ? '' : web?.print ?? '', over }), fetchImpl) as { pass: string | null; send: string[][] };
  const total = send.flat().length, upload = pass!; let done = 0;
  if (send.length) pass = null;
  for (const some of send) {
    say(`Sending ${total === 1 ? 'one file' : `${total} files`}…${done ? ` ${done} done` : ''}`);
    const form = new FormData(); let size = 0;
    for (const h of some) { const f = packed.find((x) => x.hash === h); if (!f) throw new Error('Cloudflare asked for a file that isn’t in the website. Try again.'); form.append(h, new File([f.body], h, { type: f.type })); size += f.body.length; }
    // Longer for big pictures on a slow connection. Sending the same files twice does no harm.
    const go = () => ask(s, 'files', { method: 'POST', headers: { 'X-Upload': upload }, body: form }, fetchImpl, WAIT + size / 25);
    pass = (await go().catch((e) => { if (e?.status !== LATE) throw e; say('That’s taking a while, so it’s sending them again…'); return go(); })).pass ?? pass;
    done += some.length;
  }
  if (!pass) throw new Error('Cloudflare didn’t get every file, so nothing has changed. Try again.');
  say('Putting it live…');
  note(s, mine());
  await ask(s, 'finish', post({ pass, print }), fetchImpl);
  await keep();
  // It takes a few seconds to reach everywhere.
  for (let i = 0; i < 20; i++) {
    if ((await ask(s, 'site', {}, fetchImpl).catch(() => null))?.site === print) return { sent: total, live: true };
    await wait(3000);
  }
  return { sent: total, live: false };
}
