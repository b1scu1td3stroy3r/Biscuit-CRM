// lib/display.ts
//
// How Biscuit looks on this computer: light or dark, contrast, colours that
// are easier to tell apart, text size, spacing and movement. Kept in this
// browser only, for whoever uses it, so it stays put when the company changes.
// The styles are in app/display.css.

export const DISPLAY_KEY = 'biscuit_display';
export const TEXT_SIZES = [100, 115, 130, 150] as const;

export interface Display {
  theme: 'dark' | 'light' | 'cream' | 'device';
  /** Left out until someone chooses: the computer's own setting decides. */
  contrast?: boolean;
  colours: 'usual' | 'red-green' | 'blue-yellow';
  text: (typeof TEXT_SIZES)[number];
  spacing: boolean;
  /** Less movement. Left out until someone chooses: the computer's own setting decides. */
  still?: boolean;
  /** A bar with a button that reads the screen aloud. */
  aloud?: boolean;
  /** A button on the same bar to speak instead of type. */
  dictate?: boolean;
}

/** Sent when a choice changes, for the parts of the page that aren't only styles. */
export const DISPLAY_CHANGED = 'biscuit:display';

export const DEFAULT_DISPLAY: Display = { theme: 'dark', colours: 'usual', text: 100, spacing: false };

export const PREFERS = {
  light: '(prefers-color-scheme: light)',
  contrast: '(prefers-contrast: more)',
  still: '(prefers-reduced-motion: reduce)',
} as const;

type Match = (query: string) => { matches: boolean };

export function loadDisplay(store: Pick<Storage, 'getItem'> = localStorage): Display {
  try {
    const d = JSON.parse(store.getItem(DISPLAY_KEY) || 'null');
    if (!d || typeof d !== 'object') return { ...DEFAULT_DISPLAY };
    return {
      theme: ['light', 'cream', 'device'].includes(d.theme) ? d.theme : 'dark',
      ...(typeof d.contrast === 'boolean' ? { contrast: d.contrast } : {}),
      colours: d.colours === 'red-green' || d.colours === 'blue-yellow' ? d.colours : 'usual',
      text: TEXT_SIZES.includes(d.text) ? d.text : 100,
      spacing: d.spacing === true,
      ...(typeof d.still === 'boolean' ? { still: d.still } : {}),
      ...(d.aloud === true ? { aloud: true } : {}),
      ...(d.dictate === true ? { dictate: true } : {}),
    };
  } catch {
    return { ...DEFAULT_DISPLAY };
  }
}

/** What goes on <html>. `null` takes the attribute off. */
export function displayAttributes(d: Display, match: Match): Record<string, string | null> {
  return {
    'data-theme': d.theme === 'light' || d.theme === 'cream' || (d.theme === 'device' && match(PREFERS.light).matches) ? 'light' : 'dark',
    'data-paper': d.theme === 'cream' ? 'cream' : null,
    'data-contrast': d.contrast ?? match(PREFERS.contrast).matches ? 'high' : null,
    'data-colours': d.colours === 'usual' ? null : d.colours,
    'data-text': d.text === 100 ? null : String(d.text),
    'data-spacing': d.spacing ? 'wide' : null,
    'data-still': d.still ?? match(PREFERS.still).matches ? '' : null,
  };
}

export function applyDisplay(d: Display = loadDisplay()) {
  for (const [k, v] of Object.entries(displayAttributes(d, (q) => window.matchMedia(q)))) {
    if (v === null) document.documentElement.removeAttribute(k);
    else document.documentElement.setAttribute(k, v);
  }
}

export function saveDisplay(d: Display) {
  // A full or blocked store still changes this page.
  try { localStorage.setItem(DISPLAY_KEY, JSON.stringify(d)); } catch {}
  applyDisplay(d);
  window.dispatchEvent(new CustomEvent(DISPLAY_CHANGED));
}

/**
 * Does the same before the page is drawn, so a light screen never flashes dark.
 * It can't import anything; tests/display.test.ts checks it agrees with displayAttributes.
 */
export const DISPLAY_SCRIPT = `(function(){var d={};try{d=JSON.parse(localStorage.getItem('${DISPLAY_KEY}'))||{}}catch(e){}var r=document.documentElement,m=function(q){return matchMedia(q).matches},s=function(k,v){r.setAttribute('data-'+k,v)};s('theme',d.theme==='light'||d.theme==='cream'||(d.theme==='device'&&m('${PREFERS.light}'))?'light':'dark');if(d.theme==='cream')s('paper','cream');if(typeof d.contrast==='boolean'?d.contrast:m('${PREFERS.contrast}'))s('contrast','high');if(d.colours==='red-green'||d.colours==='blue-yellow')s('colours',d.colours);if([${TEXT_SIZES.slice(1)}].indexOf(d.text)>-1)s('text',d.text);if(d.spacing===true)s('spacing','wide');if(typeof d.still==='boolean'?d.still:m('${PREFERS.still}'))s('still','')})()`;
