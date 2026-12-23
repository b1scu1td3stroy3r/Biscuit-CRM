import { describe, expect, it } from 'vitest';
import { randomRef } from '../packages/storage/src/refs';

describe('randomRef', () => {
  it('uses only unambiguous characters', () => {
    for (let i = 0; i < 500; i++) expect(randomRef('CRN')).toMatch(/^CRN-[A-HJ-NP-Z2-9]{8}$/);
  });
  it('does not repeat in practice', () => {
    const seen = new Set(Array.from({ length: 20000 }, () => randomRef('INV')));
    expect(seen.size).toBe(20000);
  });
  it('spreads evenly across all 32 symbols', () => {
    const counts = new Map<string, number>();
    for (const ch of Array.from({ length: 4000 }, () => randomRef('', 8)).join('')) counts.set(ch, (counts.get(ch) ?? 0) + 1);
    expect(counts.size).toBe(32);
    for (const n of counts.values()) expect(n).toBeGreaterThan(700); // expected 1000 each
  });
});
