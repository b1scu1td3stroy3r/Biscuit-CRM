import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { DEFAULT_DISPLAY, DISPLAY_KEY, DISPLAY_SCRIPT, displayAttributes, loadDisplay, PREFERS, saveDisplay, TEXT_SIZES, type Display } from '../lib/display';

const kept = new Map<string, string>();
const store = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) };
const asks = (...on: string[]) => (q: string) => ({ matches: on.includes(q) });
beforeEach(() => { kept.clear(); vi.stubGlobal('localStorage', store); });
afterEach(() => vi.unstubAllGlobals());

/** What the script that runs before the page is drawn puts on it. */
function early(match: (q: string) => { matches: boolean }) {
  const got: Record<string, string> = {};
  const document = { documentElement: { setAttribute: (k: string, v: unknown) => { got[k] = String(v); } } };
  new Function('document', 'localStorage', 'matchMedia', DISPLAY_SCRIPT)(document, store, match);
  return got;
}
const later = (d: Display, match: (q: string) => { matches: boolean }) => Object.fromEntries(Object.entries(displayAttributes(d, match)).filter(([, v]) => v !== null));

describe('display settings', () => {
  it('stays dark for everyone until they choose, but follows the computer on contrast and movement', () => {
    expect(later(loadDisplay(), asks(PREFERS.light))).toEqual({ 'data-theme': 'dark' });
    expect(later(loadDisplay(), asks(PREFERS.contrast, PREFERS.still))).toEqual({ 'data-theme': 'dark', 'data-contrast': 'high', 'data-still': '' });
  });
  it('a choice beats the computer', () => {
    expect(later({ ...DEFAULT_DISPLAY, contrast: false, still: false }, asks(PREFERS.contrast, PREFERS.still))).toEqual({ 'data-theme': 'dark' });
  });
  it('the page is drawn right first time: the early script agrees in every combination', () => {
    const yesNo = [undefined, true, false];
    for (const theme of ['dark', 'light', 'cream', 'device'] as const) for (const colours of ['usual', 'red-green', 'blue-yellow'] as const)
      for (const text of TEXT_SIZES) for (const spacing of [true, false]) for (const contrast of yesNo) for (const still of yesNo)
        for (const match of [asks(), asks(PREFERS.light, PREFERS.contrast, PREFERS.still)]) {
          kept.set(DISPLAY_KEY, JSON.stringify({ theme, colours, text, spacing, contrast, still }));
          expect(early(match)).toEqual(later(loadDisplay(), match));
        }
  });
  it('ignores anything damaged', () => {
    for (const bad of ['{', 'null', '7', '"x"', '{"theme":"pink","text":999,"colours":4,"contrast":"yes"}']) {
      kept.set(DISPLAY_KEY, bad);
      expect(loadDisplay()).toEqual(DEFAULT_DISPLAY);
      expect(early(asks())).toEqual({ 'data-theme': 'dark' });
    }
  });
  it('still changes the page when the browser won’t save', () => {
    const set = vi.fn();
    vi.stubGlobal('localStorage', { ...store, setItem: () => { throw new Error('full'); } });
    vi.stubGlobal('window', { matchMedia: asks(), dispatchEvent: () => true });
    vi.stubGlobal('document', { documentElement: { setAttribute: set, removeAttribute: () => {} } });
    saveDisplay({ ...DEFAULT_DISPLAY, theme: 'light' });
    expect(set).toHaveBeenCalledWith('data-theme', 'light');
  });
  it('belongs to the computer, so it isn’t put away with a company', () => {
    expect(readFileSync('packages/storage/src/workspace.ts', 'utf8')).toMatch(/NOT_STASHED = new Set\(\[[^\]]*'biscuit_display'/);
  });
});
