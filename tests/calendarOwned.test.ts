import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.name === 'node_modules' ? [] : e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []));

// Google only lets Biscuit into calendars the person owns (lib/googleAuth.ts). A shared one would be refused.
it('every Google Calendar call is to the person’s own main calendar', () => {
  const calls = ['app', 'components', 'lib', 'packages'].flatMap(files).flatMap((f) => readFileSync(f, 'utf8').match(/googleapis\.com\/calendar\/v3\/[^`'"?]*/g) ?? []);
  expect(calls.length).toBeGreaterThan(4);
  for (const c of calls) expect(c).toMatch(/\/calendar\/v3\/calendars\/primary\/events/);
});
