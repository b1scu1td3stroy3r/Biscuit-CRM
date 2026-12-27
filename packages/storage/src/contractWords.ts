// packages/storage/src/contractWords.ts
//
// How a contract's words are laid out, and the letters that can't be in one
// that's shown on a page. On its own so that the customer portal can use it
// without the rest of contracts.ts.

/** Headings get their numbers here, so moving one never leaves a gap. */
export function blocks(text: string): { heading?: string; body?: string }[] {
  let n = 0;
  return text.split(/\r?\n/).map((l) => { const h = /^#+\s*(.+)$/.exec(l); return h ? { heading: `${++n}. ${h[1].trim()}` } : { body: l }; });
}

/** Letters nobody can see, or that turn the ones around them back to front. They could make a page read differently from what's sealed. */
export const HIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u061C\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF]/;
