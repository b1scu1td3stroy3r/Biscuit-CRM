// The extension's button. On a Biscuit page it fetches your quick actions; on
// any other it switches typing on or off for that website.

import { chromeApi as chrome, cleanKept, keep, read } from './shared';

const here = document.getElementById('here')!, said = document.getElementById('said')!;
const say = (text: string, bad = false) => { said.textContent = text; said.setAttribute('role', bad ? 'alert' : 'status'); };
const button = (text: string, go: boolean, press: () => void) => { const b = document.createElement('button'); b.textContent = text; b.className = go ? 'go' : ''; b.onclick = press; here.append(b); return b; };
const line = (text: string, dim = false) => { const p = document.createElement('p'); p.textContent = text; p.className = dim ? 'dim' : ''; here.append(p); };

/** Runs in the page: asks Biscuit, if this is Biscuit, and waits a moment for the answer. */
function askPage(): Promise<unknown> {
  return new Promise((done) => {
    const got = (e: MessageEvent) => { if (e.source === window && e.origin === location.origin && e.data?.type === 'biscuit-quick-actions') end(e.data); };
    const end = (x: unknown) => { removeEventListener('message', got); clearTimeout(t); done(x); };
    const t = setTimeout(() => end(null), 1500);
    addEventListener('message', got);
    postMessage({ type: 'biscuit-quick-actions?' }, location.origin);
  });
}

async function draw() {
  here.replaceChildren();
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const k = await read(), url = tab?.url ? new URL(tab.url) : null;
  // Your own copy of Biscuit can be at any address, so its name is on the button for you to check.
  const isBiscuit = !!url && (/(^|\.)biscuitcrm\.app$/.test(url.hostname) || /biscuit/i.test(tab.title ?? '') || ['localhost', '127.0.0.1'].includes(url.hostname));
  const official = !!url && /(^|\.)biscuitcrm\.app$/.test(url.hostname);
  if (isBiscuit) button(official ? 'Get my quick actions' : `Get my quick actions from ${url!.host}`, true, async () => {
    say('Asking Biscuit CRM…');
    try {
      const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: askPage });
      if (!r?.result) return say('Biscuit CRM didn’t answer. Sign in, and unlock it if it’s locked, then try again.', true);
      const got = cleanKept(r.result);
      await keep(got);
      await draw();
      say(`Got ${got.actions.length} quick actions${got.customer ? `, and ${got.customer.name}` : ''}.`);
    } catch { say('That page can’t be read.', true); }
  });
  else if (url?.protocol === 'https:') {
    const origins = [`${url.origin}/*`], on = await chrome.permissions.contains({ origins });
    line(on ? `Typing / works on ${url.hostname}.` : `Biscuit CRM can’t see ${url.hostname}.`);
    button(on ? 'Stop using it here' : 'Use / on this site', !on, async () => { try { await (on ? chrome.permissions.remove({ origins }) : chrome.permissions.request({ origins })); await draw(); if (on) say('Stopped. Reload the page to finish.'); } catch { say('That didn’t work. Try again.', true); } });
  } else line('Open Biscuit CRM to get your quick actions, or a website to use them on.');
  if (k.customer) { line(`With you: ${k.customer.name}. Forgotten when the browser closes.`); button(`Forget ${k.customer.name}`, false, async () => { await keep({ ...k, customer: null }); await draw(); }); }
  line(k.actions.length ? `${k.actions.length} quick actions on this computer.` : 'No quick actions yet. Open Biscuit CRM, then press this button again.', true);
}
void draw();
