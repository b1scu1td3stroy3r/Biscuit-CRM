import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

// Two features built apart have picked the same number before. A browser that already had
// one of them would never get the other's tables.
it('every database version is used once, in order', () => {
  const vs = [...readFileSync('packages/storage/src/db.ts', 'utf8').matchAll(/this\.version\((\d+)\)/g)].map((m) => Number(m[1])).filter((v) => v >= 24); // 22 is there twice, from before this test; Dexie joins those together
  expect(vs.length).toBeGreaterThan(12);
  expect(vs).toEqual([...new Set(vs)].sort((a, b) => a - b));
});
