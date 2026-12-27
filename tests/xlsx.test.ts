import { describe, expect, it } from 'vitest';
import { toXlsx } from '../packages/storage/src/xlsx';

describe('Excel files', () => {
  const text = new TextDecoder().decode(toXlsx([{ name: 'A/B: totals', rows: [['Name', 'Amount'], ['=1+1 <b>&"', 12.5], ['bad\u0001\ud800', ''], ...Array.from({ length: 1 }, () => Array.from({ length: 28 }, (_, i) => i))] }, { name: 'Two', rows: [] }]));
  it('keeps text as text and numbers as numbers', () => {
    expect(text).toContain('t="inlineStr"><is><t xml:space="preserve">=1+1 &lt;b&gt;&amp;&quot;</t>');
    expect(text).toContain('<c r="B2" s="1"><v>12.5</v></c>');
    expect(text).not.toContain('<f>');
  });
  it('drops what a workbook can’t hold and names columns past Z', () => {
    expect(text).toContain('bad\ufffd<');
    expect(text).toContain('r="AB4"');
    expect(text).toContain('name="A B  totals"');
  });
});
