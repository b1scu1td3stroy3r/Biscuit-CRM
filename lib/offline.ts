// lib/offline.ts
//
// Saves what Biscuit CRM needs to open with no connection. public/sw.js hands it
// out when the live site can't be reached.
//
// It's the program only: the page, its code and its fonts, the same for everybody.
// Records were already on the computer. The page is asked for without cookies, so
// it can't have anything of somebody's in it.
//
// A copy is used only once all of it is there. Each file is checked against the
// fingerprint the live site gives, every time, so a changed or damaged one is
// fetched again rather than kept.

export const LIST = '/offline-files.json', PREFIX = 'biscuit-offline-', READY = '/__ready', OFF_KEY = 'biscuit_offline_off', WORKER = '/sw.js';
const FILE = /^\/_next\/static\/[\w./@~+%()[\]-]+$/;

interface Tools { caches: CacheStorage; fetch: typeof fetch; now?: () => number }
export interface Wanted { id: string; files: Record<string, string> }

export function readList(raw: unknown): Wanted {
  const r = raw as Wanted, files = Object.entries(r?.files ?? {});
  if (!/^[0-9a-f]{20}$/.test(String(r?.id)) || !files.length || files.length > 1000 || !files.every(([p, h]) => FILE.test(p) && !p.includes('..') && /^[0-9a-f]{64}$/.test(String(h)))) throw new Error('The list of files isn’t right.');
  return { id: r.id, files: Object.fromEntries(files) };
}
const print = async (b: ArrayBuffer) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map((x) => x.toString(16).padStart(2, '0')).join('');
/** The program files a page asks for. */
export const askedFor = (html: string) => [...new Set([...html.matchAll(/\/_next\/static\/[^"'\\\s<>?&]+/g)].map((m) => m[0]))];

/** Saves the whole of the live version, or changes nothing that's used. Returns how many files it had to fetch. */
export async function keepCopy({ caches, fetch, now = Date.now }: Tools): Promise<number> {
  const ask = async (url: string, o: RequestInit = {}) => { const r = await fetch(url, { credentials: 'omit', redirect: 'error', ...o }); if (!r.ok) throw new Error(`${url} couldn’t be fetched (${r.status}).`); return r; };
  const want = readList(await (await ask(LIST, { cache: 'no-store' })).json()), name = PREFIX + want.id, box = await caches.open(name), left = Object.entries(want.files), names = (await caches.keys()).filter((n) => n.startsWith(PREFIX));
  let got = 0;
  const good = async (r: Response | undefined, hash: string) => !!r && (await print(await r.clone().arrayBuffer())) === hash;
  const work = async () => {
    for (let next = left.pop(); next; next = left.pop()) {
      const [path, hash] = next;
      if (await good(await box.match(path), hash)) continue;
      // Most files are the same from one version to the next.
      let r: Response | undefined;
      for (const n of names) if (n !== name && !r) { const had = await (await caches.open(n)).match(path); if (await good(had, hash)) r = had; }
      if (!r) {
        r = await ask(path);
        // What the browser remembered could be the damaged one.
        if (!(await good(r, hash))) r = await ask(path, { cache: 'reload' });
        if (!(await good(r, hash))) throw new Error(`${path} isn’t what the site said it would be.`);
        got++;
      }
      await box.put(path, r);
    }
  };
  await Promise.all([work(), work(), work(), work()]);
  const page = await ask('/', { cache: 'no-store' });
  if (!page.headers.get('content-type')?.startsWith('text/html')) throw new Error('That wasn’t the page.');
  // If the site was updated half way through, the page would want files that aren't here.
  const missing = askedFor(await page.clone().text()).filter((p) => !(p in want.files));
  if (missing.length) throw new Error('The site was updated while this was being saved. It’ll try again.');
  await box.put('/', page);
  await box.put(READY, new Response(String(now())));
  // The one before is kept too, for a page that's still open on it.
  const whole = await copies(caches);
  for (const n of names) if (n !== name && n !== whole.find((w) => w.name !== name)?.name) await caches.delete(n);
  return got;
}
/** Whole copies, newest first. */
export async function copies(caches: CacheStorage): Promise<{ name: string; at: number }[]> {
  const out: { name: string; at: number }[] = [];
  for (const name of await caches.keys()) if (name.startsWith(PREFIX)) { const r = await (await caches.open(name)).match(READY); if (r) out.push({ name, at: Number(await r.text()) }); }
  return out.sort((a, b) => b.at - a.at);
}

// ---------------------------------------------------------------- in the browser

export type Offline = { at: 'cant' | 'off' | 'none' | 'saving' } | { at: 'ready'; when: number } | { at: 'failed'; when?: number };
const TOLD = 'biscuit-offline-changed';
let busy: Promise<void> | null = null, failed = false;
const tell = () => window.dispatchEvent(new Event(TOLD));
export const canKeep = () => typeof window !== 'undefined' && window.isSecureContext && 'serviceWorker' in navigator && 'caches' in window && !!globalThis.crypto?.subtle;
export const turnedOff = () => { try { return localStorage.getItem(OFF_KEY) === '1'; } catch { return false; } };
export async function offlineNow(): Promise<Offline> {
  if (!canKeep()) return { at: 'cant' };
  if (turnedOff()) return { at: 'off' };
  const when = (await copies(caches).catch(() => []))[0]?.at;
  return failed && !busy ? { at: 'failed', when } : when ? { at: 'ready', when } : { at: busy ? 'saving' : 'none' };
}
export function onOffline(f: () => void) { window.addEventListener(TOLD, f); return () => window.removeEventListener(TOLD, f); }
/** One at a time. Going wrong never gets in anybody's way: they're online, and it tries again later. */
export function keepOffline(): Promise<void> {
  if (!canKeep() || turnedOff() || !navigator.onLine) return Promise.resolve();
  return (busy ??= (async () => {
    failed = false; tell();
    try {
      await navigator.serviceWorker.register(WORKER, { scope: '/', updateViaCache: 'none' });
      await keepCopy({ caches, fetch: (url, o) => fetch(url, o) });
      // Turned off while it was being saved.
      if (turnedOff()) await clearOut();
    } catch { failed = true; } finally { busy = null; tell(); }
  })());
}
async function clearOut() {
  for (const n of await caches.keys()) if (n.startsWith(PREFIX)) await caches.delete(n);
  const r = await navigator.serviceWorker.getRegistration('/');
  if (r?.active?.scriptURL.endsWith(WORKER) || r?.installing?.scriptURL.endsWith(WORKER)) await r.unregister();
}
export async function setOffline(on: boolean): Promise<void> {
  if (on) { localStorage.removeItem(OFF_KEY); tell(); return keepOffline(); }
  localStorage.setItem(OFF_KEY, '1');
  await clearOut(); tell();
}
