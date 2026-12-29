// lib/readAloud.ts
//
// Reads what's on the screen aloud, with the computer's own voices. Some
// browsers also offer voices that send the words to a company to be spoken.
// Those are never used: what's on a Biscuit screen is somebody's business.

import { frontDialog } from './dialogHelp';

export interface Voice { name: string; lang: string; localService: boolean; default?: boolean }

/** The best voice that stays on this computer: British first, then any English. */
export function pickVoice<V extends Voice>(all: V[]): V | null {
  const here = all.filter((v) => v.localService === true && /^en\b/i.test(v.lang.replace('_', '-')));
  const score = (v: V) => (/^en-gb/i.test(v.lang.replace('_', '-')) ? 2 : 0) + (v.default ? 1 : 0);
  return here.sort((a, b) => score(b) - score(a))[0] ?? null;
}

/** Short pieces, at the ends of sentences where it can. Long ones cut out in some browsers. */
export function pieces(text: string, most = 220): string[] {
  const out: string[] = [];
  for (const sentence of text.replace(/\s+/g, ' ').trim().match(/.+?(?:[.!?]+["”’)]*(?=\s|$)|$)/g) ?? []) {
    let left = sentence.trim();
    while (left.length > most) {
      const comma = left.lastIndexOf(', ', most), space = left.lastIndexOf(' ', most), at = comma > most / 2 ? comma + 1 : space > 0 ? space : most;
      out.push(left.slice(0, at).trim());
      left = left.slice(at).trim();
    }
    if (left) out.push(left);
  }
  return out;
}

const SKIP = 'nav,select,input,textarea,svg,script,style,noscript,kbd,[aria-hidden="true"],[inert],[data-reading-tools],[role="navigation"],[role="tablist"]';
const INLINE = new Set(['A', 'ABBR', 'B', 'BR', 'CODE', 'EM', 'I', 'LABEL', 'MARK', 'S', 'SMALL', 'SPAN', 'STRONG', 'SUB', 'SUP', 'TIME', 'U']);

export interface Spoken { text: string; el?: Element }

/** A customer's name you can press is words to read. Save and Cancel, with an edge or a colour, aren't. */
function isAction(el: Element): boolean {
  if (!el.matches('button,[role="button"]')) return false;
  // A filter or a tab, on or off.
  if (el.hasAttribute('aria-pressed')) return true;
  const s = getComputedStyle(el);
  return parseFloat(s.borderTopWidth) > 0 || !/^(transparent|rgba\(.*, 0\))$/.test(s.backgroundColor) || s.textDecorationLine.includes('underline');
}

/** The words in part of a page, a block at a time and in order, without its action buttons and boxes. */
export function wordsIn(roots: Element[]): Spoken[] {
  const out: Spoken[] = [];
  let text = '', at: Element | undefined;
  const cut = () => { const t = text.replace(/\s+/g, ' ').trim(); if (/[\p{L}\p{N}]/u.test(t)) out.push({ text: t, el: at }); text = ''; at = undefined; };
  const walk = (el: Element) => {
    if (el.matches(SKIP) || isAction(el)) return;
    if (!el.getClientRects().length && getComputedStyle(el).display !== 'contents') return;
    // Two spans side by side in a row of their own are two things, not one word.
    const block = !INLINE.has(el.tagName) || !getComputedStyle(el).display.startsWith('inline');
    if (block) cut();
    for (const n of el.childNodes) {
      if (n.nodeType === 3) { if (n.textContent?.trim()) at ??= el; text += n.textContent; }
      else if (n.nodeType === 1) { walk(n as Element); if (n.nodeName !== 'BR') continue; text += ' '; }
    }
    if (block) cut(); else text += ' ';
  };
  roots.forEach(walk);
  return out;
}

/** What Read aloud should read: what's picked out, or the pop-up in front, or the screen below the menu. */
export function whatToRead(): Spoken[] {
  const box = document.activeElement as HTMLTextAreaElement | null;
  if (box?.tagName === 'TEXTAREA' && box.value.trim()) return [{ text: box.selectionStart !== box.selectionEnd ? box.value.slice(box.selectionStart, box.selectionEnd) : box.value, el: box }];
  const picked = window.getSelection()?.toString().trim();
  if (picked) return [{ text: picked }];
  const front = frontDialog();
  if (front) return wordsIn([front]);
  const start = document.getElementById('content');
  if (start) { const after: Element[] = []; for (let n = start.nextElementSibling; n; n = n.nextElementSibling) after.push(n); return wordsIn(after); }
  const main = document.querySelector('main');
  return main ? wordsIn([main]) : [];
}

// ---- speaking ----

export type Reading = { on: boolean; paused: boolean; /** Whose button started it. */ by?: string };
let now: Reading = { on: false, paused: false }, run = 0, lit: Element | undefined;
const told = new Set<() => void>();
const set = (r: Reading) => { now = r; told.forEach((f) => f()); };
export const reading = () => now;
export const onReading = (f: () => void) => { told.add(f); return () => { told.delete(f); }; };

const light = (el?: Element) => { if (el === lit) return; lit?.removeAttribute('data-reading'); lit = el; el?.setAttribute('data-reading', ''); el?.scrollIntoView({ block: 'nearest' }); };

export const canSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;

/** Browsers load their voices a moment after they're first asked. */
export async function voice(): Promise<SpeechSynthesisVoice | null> {
  if (!canSpeak()) return null;
  const s = window.speechSynthesis;
  if (!s.getVoices().length) await new Promise<void>((done) => { const t = setTimeout(done, 1500); s.addEventListener('voiceschanged', () => { clearTimeout(t); done(); }, { once: true }); });
  return pickVoice(s.getVoices());
}

export const NO_VOICE = 'This browser has no English voice of its own on this computer. Biscuit CRM won’t use one that sends your words to a company. You can usually add a voice in your computer’s speech settings.';

export function stopReading() {
  run += 1;
  light();
  if (canSpeak()) window.speechSynthesis.cancel();
  if (now.on) set({ on: false, paused: false });
}

export function pauseReading() {
  if (!now.on) return;
  if (now.paused) window.speechSynthesis.resume(); else window.speechSynthesis.pause();
  set({ ...now, paused: !now.paused });
}

/** Reads these aloud, stopping anything already being read. Throws if there's no voice to use. */
export async function readAloud(what: Spoken[], o: { by?: string; rate?: number } = {}): Promise<void> {
  stopReading();
  const mine = ++run, v = await voice();
  if (mine !== run) return;
  if (!v) throw new Error(NO_VOICE);
  const list = what.flatMap((w) => pieces(w.text).map((text) => ({ text, el: w.el })));
  if (!list.length) throw new Error('There’s nothing here to read.');
  set({ on: true, paused: false, by: o.by });
  const next = (i: number) => {
    if (mine !== run) return;
    if (i >= list.length) return stopReading();
    const u = new SpeechSynthesisUtterance(list[i].text);
    u.voice = v; u.lang = v.lang; u.rate = o.rate ?? 1;
    u.onstart = () => { if (mine === run) light(list[i].el?.isConnected ? list[i].el : undefined); };
    u.onend = () => next(i + 1);
    u.onerror = () => { if (mine === run) stopReading(); };
    window.speechSynthesis.speak(u);
  };
  window.speechSynthesis.resume();
  next(0);
}
