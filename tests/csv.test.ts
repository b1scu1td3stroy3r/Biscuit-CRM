import { describe, expect, it } from 'vitest';
import { csvCell, toCsv } from '../packages/storage/src/csv';

describe('spreadsheet exports', () => {
  it.each(['=HYPERLINK("http://evil.test","Click")', '+cmd|x', '-1+cmd', '@SUM(A1)', '\t=1'])('make %s plain text', (v) => expect(csvCell(v).startsWith(`"'`)).toBe(true));
  it.each(['+44 7700 900123', '-45.00', '£-45.00', 'Smith & Sons'])('leave %s alone', (v) => expect(csvCell(v)).toBe(`"${v}"`));
  it('keep commas, quotes and # inside their own cell', () => {
    expect(toCsv([['Smith, "Jo"', '#12', null, 0]])).toBe('"Smith, ""Jo""","#12","","0"');
  });
});
