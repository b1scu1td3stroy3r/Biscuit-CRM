// lib/dialogHelp.ts
//
// Pop-ups for people using a keyboard or a screen reader. Biscuit has about
// sixty, and they're all a full-screen layer (`fixed inset-0`), so this looks
// after every one from here, new ones included:
// - it's announced as a dialog, by its heading, if it doesn't already say
// - the keyboard moves into it, stays in it, and goes back when it closes

const LAYER = '.fixed.inset-0';
const CAN_FOCUS = 'a[href],button:not([disabled]),input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]:not([tabindex="-1"])';

/** The bar with Read aloud and Dictate, which can be used from inside a pop-up. */
export const TOOLS = '[data-reading-tools]';
/** The pop-up in front, if there is one. */
export const frontDialog = (): HTMLElement | undefined => [...document.querySelectorAll<HTMLElement>(LAYER)].filter((l) => l.tagName !== 'SECTION' && shown(l)).pop();

/** The button that shuts a pop-up and does nothing else. Never one like “Cancel invoice” or “Close ticket”. */
const closer = (layer: HTMLElement) => {
  const all = [...layer.querySelectorAll<HTMLButtonElement>('button')].filter((b) => shown(b) && !b.disabled);
  const says = (b: HTMLElement) => (b.textContent ?? '').trim().toLowerCase();
  return all.find((b) => b.getAttribute('aria-label') === 'Close') ?? ['cancel', 'not now', 'close'].map((w) => all.find((b) => says(b) === w)).find(Boolean);
};
const shown = (el: HTMLElement) => el.getClientRects().length > 0;

function describe(layer: HTMLElement): HTMLElement {
  const own = layer.matches('[role=dialog],[role=alertdialog]') ? layer : layer.querySelector<HTMLElement>('[role=dialog],[role=alertdialog]');
  if (own) return own;
  layer.setAttribute('role', 'dialog');
  layer.setAttribute('aria-modal', 'true');
  if (!layer.hasAttribute('aria-label') && !layer.hasAttribute('aria-labelledby')) {
    layer.setAttribute('aria-label', layer.querySelector('h1,h2,h3,h4')?.textContent?.trim() || 'Pop-up');
  }
  return layer;
}

/** Starts looking after pop-ups. Returns a function that stops. */
export function watchDialogs(): () => void {
  let open: { layer: HTMLElement; back: Element | null }[] = [];
  /** Where the keyboard last was, noted before a pop-up can take it. */
  let last: Element | null = null;
  /** Pop-ups somebody has typed in. */
  const typed = new WeakSet<HTMLElement>();

  const add = (layer: HTMLElement) => {
    // The till fills the screen as a section of its own, and isn't a pop-up.
    if (layer.tagName === 'SECTION' || open.some((o) => o.layer === layer)) return;
    const dialog = describe(layer);
    open.push({ layer, back: last });
    if (!layer.contains(document.activeElement)) {
      if (!dialog.hasAttribute('tabindex')) dialog.setAttribute('tabindex', '-1');
      dialog.focus({ preventScroll: true });
    }
  };

  const onChange = (changes: MutationRecord[]) => {
    const gone = open.filter((o) => !o.layer.isConnected);
    if (gone.length) {
      open = open.filter((o) => o.layer.isConnected);
      const back = gone[0].back;
      // Many put it back themselves, or have opened another one.
      if ((!document.activeElement || document.activeElement === document.body) && back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true });
    }
    for (const c of changes) for (const n of c.addedNodes) {
      if (!(n instanceof HTMLElement) || !n.isConnected) continue;
      if (n.matches(LAYER)) add(n);
      n.querySelectorAll<HTMLElement>(LAYER).forEach(add);
    }
    if (!open.some((o) => o.layer.contains(document.activeElement)) && document.activeElement !== document.body) last = document.activeElement;
  };

  const onFocus = (e: FocusEvent) => {
    const t = e.target as Element;
    // A pop-up that focuses itself does it before it's been seen here.
    if (!t.closest?.(LAYER) || open.some((o) => o.layer.contains(t))) last = t;
  };

  /**
   * Esc closes the one in front, by pressing its own Close button. Most do it
   * themselves, so this waits to see.
   */
  const onEscape = () => {
    const top = open[open.length - 1];
    if (!top) return;
    setTimeout(() => {
      if (!top.layer.isConnected || open[open.length - 1] !== top) return;
      const close = closer(top.layer);
      if (!close) return;
      close.click();
    }, 30);
  };
  /** If something's been typed, the first Esc goes to Close instead, so nothing's lost by accident. Comes before a pop-up's own Esc. */
  const beforeEscape = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.isComposing) return;
    const top = open[open.length - 1]?.layer, close = top && typed.has(top) ? closer(top) : undefined;
    if (!close || document.activeElement === close) return;
    e.preventDefault(); e.stopPropagation();
    close.focus();
  };
  const onType = (e: Event) => { const l = (e.target as Element | null)?.closest?.<HTMLElement>(LAYER); if (l && e.isTrusted) typed.add(l); };

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !e.defaultPrevented && !e.isComposing) return onEscape();
    if (e.key !== 'Tab' || e.defaultPrevented) return;
    const top = open[open.length - 1]?.layer;
    if (!top) return;
    const tools = document.querySelector<HTMLElement>(TOOLS);
    const stops = [...top.querySelectorAll<HTMLElement>(CAN_FOCUS), ...(tools ? tools.querySelectorAll<HTMLElement>(CAN_FOCUS) : [])].filter(shown);
    if (!stops.length) return e.preventDefault();
    const at = document.activeElement as HTMLElement, first = stops[0], end = stops[stops.length - 1];
    const go = (to: HTMLElement) => { e.preventDefault(); to.focus(); };
    const inBar = !!tools?.contains(at), inside = inBar || (top.contains(at) && at !== top && !at.matches('[role=dialog]'));
    const last = stops.filter((s) => top.contains(s)).pop(), bar = stops.find((s) => tools?.contains(s));
    if (e.shiftKey) { if (at === first || !inside) go(end); else if (at === bar && last) go(last); }
    else if (at === end || (!inBar && !top.contains(at))) go(first);
    else if (at === last && bar) go(bar);
  };

  const watcher = new MutationObserver(onChange);
  document.querySelectorAll<HTMLElement>(LAYER).forEach(add);
  watcher.observe(document.body, { childList: true, subtree: true });
  document.addEventListener('focusin', onFocus);
  document.addEventListener('keydown', onKey);
  document.addEventListener('keydown', beforeEscape, true);
  document.addEventListener('input', onType);
  return () => {
    watcher.disconnect();
    document.removeEventListener('focusin', onFocus);
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('keydown', beforeEscape, true);
    document.removeEventListener('input', onType);
  };
}
