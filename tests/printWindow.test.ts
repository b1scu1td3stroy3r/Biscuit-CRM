import { readdirSync, readFileSync } from 'fs';
import { expect, it } from 'vitest';

// The Content-Security-Policy blocks these without an error on screen: the button just stops working.
it('screens print through lib/printWindow, never by writing a page with its own script', () => {
  const bad = readdirSync('components', { recursive: true })
    .map(String)
    .filter((f) => f.endsWith('.tsx') && readFileSync(`components/${f}`, 'utf8').includes('.document.write('));
  expect(bad).toEqual([]);
});
