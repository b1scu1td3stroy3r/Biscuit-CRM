// packages/storage/src/sampleData.ts
//
// Clean-up for invented records that earlier versions saved into real data.

// Earlier versions filled an empty stock list with three invented items and
// saved them. Remove those exact rows if they were never touched.
const OLD_SAMPLE_STOCK = [
  { id: 'stk-1', sku: 'BOX-EXP-500', onHand: 450, reserved: 50, lastRestocked: '2026-11-02' },
  { id: 'stk-2', sku: 'STRP-HD-100', onHand: 800, reserved: 120, lastRestocked: '2026-11-04' },
  { id: 'stk-3', sku: 'CRTE-WTR-200', onHand: 60, reserved: 15, lastRestocked: '2026-10-28' },
];
export function withoutOldSampleStock<T extends { id?: string; sku?: string; onHand?: number; reserved?: number; lastRestocked?: string }>(items: T[]): T[] {
  if (!Array.isArray(items)) return [];
  return items.filter((i) => !OLD_SAMPLE_STOCK.some((o) => o.id === i.id && o.sku === i.sku && o.onHand === i.onHand && o.reserved === i.reserved && o.lastRestocked === i.lastRestocked));
}
