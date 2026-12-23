import { describe, expect, it } from 'vitest';
import { withoutOldSampleStock } from '../packages/storage/src/sampleData';

describe('old sample stock clean-up', () => {
  it('removes the three invented items only if untouched, and keeps everything else', () => {
    const saved = [
      { id: 'stk-1', sku: 'BOX-EXP-500', onHand: 450, reserved: 50, lastRestocked: '2026-11-02' },
      { id: 'stk-2', sku: 'STRP-HD-100', onHand: 790, reserved: 120, lastRestocked: '2026-11-04' }, // changed by the user
      { id: 'stk-3', sku: 'CRTE-WTR-200', onHand: 60, reserved: 15, lastRestocked: '2026-10-28' },
      { id: 'real-1', sku: 'FLOUR-25KG', onHand: 12, reserved: 0, lastRestocked: '2026-12-01' },
    ];
    expect(withoutOldSampleStock(saved).map((i) => i.id)).toEqual(['stk-2', 'real-1']);
    expect(withoutOldSampleStock(null as any)).toEqual([]);
  });
});
