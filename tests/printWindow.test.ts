import { readdirSync, readFileSync } from 'fs';
import { expect, it } from 'vitest';

// The Content-Security-Policy blocks these without an error on screen: the button just stops working.
it('no screen puts a script in a page it writes; printing goes through lib/printWindow', () => {
  const bad = readdirSync('components', { recursive: true })
    .map(String)
    .filter((f) => f.endsWith('.tsx') && /document\.write\(|<script>/.test(readFileSync(`components/${f}`, 'utf8')));
  expect(bad).toEqual([]);
});
