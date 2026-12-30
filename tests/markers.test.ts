// The privacy tests hide a word, then check it never reaches somebody else's
// computer or the shared folder. Much of what they search is encrypted, so it
// looks random, and a short word turns up in it by chance. "MARK" could fail as
// many as 1 full run in 76 with nothing wrong. Six letters or more doesn't.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

/** Everything on a computer, in the shared folder or in a backup, searched for a word that's too short. */
const SHORT = /(?:everything|folder|buildSnapshot)\(\)[^;\n]{0,60}?\.not\.to(?:Contain\((['"`])[\w+/-]{1,5}\1\)|Match\(\/[\w-]{1,5}\/i?\))/g;
const tooShort = (code: string) => [...code.matchAll(SHORT)].map((m) => m[0]);

it('hides words too long to turn up in encrypted text by chance', () => {
  const found = readdirSync(__dirname).filter((f) => /\.test\.tsx?$/.test(f) && f !== 'markers.test.ts')
    .flatMap((f) => readFileSync(join(__dirname, f), 'utf8').split('\n').flatMap((l, i) => tooShort(l).map((x) => `${f}:${i + 1}  ${x}`)));
  expect(found, 'These search stored data for a word so short that it can turn up in encrypted text by chance. Hide a longer one, such as PRIVATEMARK or EVILFORGED').toEqual([]);
});

it('spots a short one however it’s written, and leaves the rest alone', () => {
  for (const bad of ["expect(await d.everything()).not.toContain('MARK')", "expect(folder()).not.toContain('EVIL')", 'expect(await rae.everything(), "rae").not.toContain("LATER")', 'expect(JSON.stringify(await jo.on(() => jo.backup.buildSnapshot()))).not.toContain(`MARK`)', 'expect(folder()).not.toMatch(/MARK/)']) expect(tooShort(bad), bad).toHaveLength(1);
  // Found is different from not found, a space or bracket is never in encrypted text, and other things aren't encrypted.
  for (const good of ["expect(await d.everything()).not.toContain('PRIVATEMARK')", "expect(folder()).not.toContain('SECRET')", "expect(await d.everything()).toContain('MARK')", "expect(folder()).not.toContain('a b')", "expect(folder()).not.toContain('(x)')", "expect(page).not.toContain('VAT')", "await nothing(folder()); expect(page).not.toContain('VAT')"]) expect(tooShort(good), good).toEqual([]);
});
