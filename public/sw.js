// Opens Biscuit CRM when there's no connection. lib/offline.ts saves the files it
// uses; this only hands them out. Kept as small as it can be, because it stays in
// the browser.
//
// The live site always comes first. A saved copy is used only when the live one
// can't be reached, is broken, or takes too long. It never touches anything but
// the front address and Biscuit CRM's own program files: not /api, not another
// site, and nothing with a customer's details in.

const PREFIX = 'biscuit-offline-', READY = '/__ready';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

/** The newest whole copy. One that's part way through being saved isn't used. */
async function newest() {
  let best = null, when = 0;
  for (const name of await caches.keys()) {
    if (!name.startsWith(PREFIX)) continue;
    const c = await caches.open(name), ready = await c.match(READY), at = ready ? Number(await ready.text()) : 0;
    if (at > when) { best = c; when = at; }
  }
  return best;
}

/** The live one, or the saved one if that fails or takes longer than `wait`. */
async function liveFirst(request, saved, wait, bad) {
  const live = fetch(request);
  live.catch(() => {});
  const copy = await saved();
  if (!copy) return live;
  let timer;
  const slow = new Promise((ok) => { timer = setTimeout(ok, wait, null); });
  try {
    const got = await Promise.race([live, slow]);
    return got && !bad(got) ? got : copy;
  } catch { return copy; } finally { clearTimeout(timer); }
}

self.addEventListener('fetch', (e) => {
  const { request } = e, url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate' && url.pathname === '/') e.respondWith(liveFirst(request, async () => (await newest())?.match('/'), 6000, (r) => r.status >= 500));
  // An address names one version for ever, so whichever copy has it will do. A page left open over an update still gets its own files.
  else if (url.pathname.startsWith('/_next/static/')) e.respondWith(liveFirst(request, async () => { for (const name of await caches.keys()) if (name.startsWith(PREFIX)) { const r = await (await caches.open(name)).match(url.pathname); if (r) return r; } return null; }, 4000, (r) => !r.ok));
});
