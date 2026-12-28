// packages/storage/src/quickFill.ts
//
// Putting text into boxes on a page, for quick actions. Shared with the browser
// extension. It only ever types and chooses: it never presses a button, so
// nothing is saved or sent until a person does it.

import { locale } from './country';

export type TextBox = HTMLTextAreaElement | HTMLInputElement;
type Control = TextBox | HTMLSelectElement;
const SECRET = /pass|cc-|card|cvc|cvv|security.?code|one-time|otp|pin\b|sort.?code|account.?n/i;

/** Boxes for passwords, card and bank numbers are left alone. */
const secret = (e: Element) => e.getAttribute('type') === 'password' || SECRET.test(`${e.getAttribute('autocomplete') ?? ''} ${e.getAttribute('name') ?? ''} ${e.id}`) || !!e.closest('[data-no-quick]');
export function isTextBox(e: unknown): e is TextBox {
  const t = e as HTMLElement | null;
  if (!t?.tagName || (t as TextBox).disabled || (t as TextBox).readOnly) return false;
  return (t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && ['text', ''].includes(t.getAttribute('type') ?? ''))) && !secret(t);
}

/** Puts text in a box where the caret was, the way typing would, so undo works. Throws if it won't fit. */
export function typeInto(el: TextBox, text: string, from: number, to: number): void {
  const said = el.tagName === 'INPUT' ? text.replace(/\s*\n\s*/g, ' ') : text;
  const next = el.value.slice(0, from) + said + el.value.slice(to);
  if (el.maxLength > 0 && next.length > el.maxLength) throw new Error(`That’s too long for this box, which holds ${el.maxLength.toLocaleString(locale())} characters.`);
  el.focus();
  el.setSelectionRange(from, to);
  let typed = false;
  try { typed = !!said && document.execCommand('insertText', false, said) && el.value === next; } catch { /* not in this browser */ }
  if (!typed) { setValue(el, next); el.setSelectionRange(from + said.length, from + said.length); }
}
/** Sets a control's value so the page notices, including pages built with React. */
function setValue(el: Control, value: string): void {
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

export const tidyLabel = (s: string) => s.toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/[*:]/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** Everything a control might be called. */
export function namesOf(el: Element): string[] {
  const root = el.getRootNode() as Document | ShadowRoot;
  const words = (e: Element | null | undefined) => {
    if (!e) return '';
    const copy = e.cloneNode(true) as Element;
    copy.querySelectorAll('input,select,textarea,button').forEach((x) => x.remove());
    return copy.textContent ?? '';
  };
  const by = (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean).map((id) => words(root.getElementById?.(id))).join(' ');
  const beside = el.previousElementSibling?.tagName === 'LABEL' ? words(el.previousElementSibling) : '';
  return [el.getAttribute('aria-label') ?? '', by, ...[...((el as HTMLInputElement).labels ?? [])].map(words), beside, el.getAttribute('placeholder') ?? '', el.getAttribute('name') ?? ''].map(tidyLabel).filter(Boolean);
}
const seen = (e: Element) => e.getClientRects().length > 0;

export interface BoxResult { filled: string[]; full: string[]; missing: string[] }
/** Fills in boxes by their label. One that already has something in it is left as it is. */
export function fillBoxes(root: ParentNode, boxes: { box: string; text: string }[], skip?: Element): BoxResult {
  const out: BoxResult = { filled: [], full: [], missing: [] };
  const controls = [...root.querySelectorAll<HTMLElement>('input,textarea,select')].filter((e) => e !== skip && !(e as Control).disabled && !(e as TextBox).readOnly && seen(e) && !secret(e)).map((el) => ({ el, names: namesOf(el) }));
  for (const b of boxes) {
    const want = tidyLabel(b.box), text = b.text.trim();
    if (!want || !text) continue;
    const found = controls.find((c) => c.names.includes(want)) ?? controls.find((c) => c.names.some((n) => n.startsWith(`${want} `)));
    if (!found) { out.missing.push(b.box); continue; }
    const el = found.el as Control, type = el.getAttribute('type') ?? 'text';
    if (el.tagName === 'SELECT') {
      const o = [...(el as HTMLSelectElement).options].find((x) => !x.disabled && [tidyLabel(x.text), tidyLabel(x.value)].includes(tidyLabel(text)));
      if (!o) { out.missing.push(`${b.box}: ${text}`); continue; }
      if (el.value !== o.value) setValue(el, o.value);
    } else if (type === 'checkbox') {
      const yes = /^(yes|true|on|ticked)$/i.test(text);
      if ((el as HTMLInputElement).checked !== yes) el.click();
    } else if (['radio', 'file', 'button', 'submit', 'reset', 'image', 'hidden', 'range', 'color'].includes(type)) { out.missing.push(b.box); continue; }
    else if (el.value.trim()) { out.full.push(b.box); continue; }
    else {
      setValue(el, type === 'number' ? text.replace(/[£,\s]/g, '') : el.tagName === 'INPUT' ? text.replace(/\s*\n\s*/g, ' ') : text);
      if (!el.value) { out.missing.push(`${b.box}: ${text}`); continue; }
    }
    out.filled.push(b.box);
  }
  return out;
}
export const saysBoxes = (r: BoxResult): string[] => [
  ...(r.filled.length ? [`filled in ${r.filled.join(', ')}`] : []),
  ...(r.full.length ? [`left ${r.full.join(', ')} as ${r.full.length === 1 ? 'it was' : 'they were'}`] : []),
  ...(r.missing.length ? [`couldn’t fill in ${r.missing.join(', ')}`] : []),
];
/** The form a box belongs to: the smallest thing around it that holds other boxes too. */
export const formAround = (el: Element): ParentNode => el.closest('form,[role=dialog],[data-quick-form]') ?? el.ownerDocument;
