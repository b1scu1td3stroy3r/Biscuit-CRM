import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { home, homeMoney, homeSign, homeUnit, isHome, setHome } from '../packages/storage/src/homeCurrency';
import { formatMoney } from '../packages/storage/src/invoicing';

const store = new Map<string, string>();
(globalThis as any).localStorage ??= { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) };
afterEach(() => setHome('GBP'));

describe('the currency a company keeps its books in', () => {
  it('is pounds unless it’s been set', () => {
    expect([home(), homeMoney(1234.5), homeMoney(-3, { maximumFractionDigits: 0, minimumFractionDigits: 0 }), homeUnit(), homeSign(), isHome(), isHome('EUR')]).toEqual(['GBP', '£1,234.50', '-£3', '£', '£', true, false]);
  });
  it.each([['EUR', '€1,234.50', '€', '€'], ['USD', 'US$1,234.50', 'US$', 'US$'], ['CHF', 'CHF\u00a01,234.50', 'CHF', 'CHF\u00a0']])('can be %s', (code, amount, unit, sign) => {
    setHome(code);
    expect([homeMoney(1234.5), formatMoney(1234.5, home()), homeUnit(), homeSign()]).toEqual([amount, amount, unit, sign]);
    expect(isHome('GBP')).toBe(false);
  });
  it('refuses anything that isn’t a currency', () => { for (const x of ['', 'gbp', 'EURO', '<b>']) expect(() => setHome(x)).toThrow(); expect(home()).toBe('GBP'); });
});

/**
 * A figure with a pound sign written beside it would be wrong for a company that
 * keeps its books in euros. If this fails for something you've added, use
 * homeMoney(n) for an amount, or homeUnit() in a label, from homeCurrency.ts. If it
 * really is about pounds (HMRC, payroll, Stripe), add the file below and say why.
 */
const BRITISH = new Set([
  // Tax and payroll, which are only ever UK
  'payroll.ts', 'cis.ts', 'incomeTax.ts', 'corporationTax.ts', 'giftAid.ts', 'bacs.ts', 'PayrollPanel.tsx', 'CisPanel.tsx', 'IncomeTaxPanel.tsx', 'CorporationTaxEstimate.tsx', 'HmrcVatPanel.tsx',
  // Card payments, events, subscriptions and the portal, which only work in pounds
  'cardCheck.ts', 'savedCards.ts', 'payLinks.ts', 'subscriptions.ts', 'subscriptionStore.ts', 'MotoPaymentForm.tsx', 'happenings.ts', 'happeningStore.ts', 'happeningPage.ts', 'happeningRelay.ts', 'portalHtml.ts', 'portalPage.ts',
  // Words about the UK, or reading what someone typed
  'Questions.tsx', 'starterCourses.ts', 'emailCheck.ts', 'emailHelp.ts', 'quickActions.ts', 'workedOut.ts',
  'homeCurrency.ts', 'HeadOffice.tsx',
]);
it('no other screen writes pounds itself', () => {
  const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : [join(d, e.name)]));
  const bad = [...files('components'), ...files('packages/storage/src')].filter((f) => /\.tsx?$/.test(f) && !BRITISH.has(f.split(/[\\/]/).pop()!)).flatMap((f) => readFileSync(f, 'utf8').split('\n').flatMap((l, i) => {
    const code = l.replace(/\/\*.*?\*\//g, '').replace(/(^|\s)(\/\/|\*).*$/, '').replace(/\/(?:\\.|\[(?:\\.|[^\]])*\]|[^/\s[])+\/[a-z]*/g, ''); // comments and patterns
    return /£\$?\{|£\d|\(£|'£'|£\s*</.test(code) || /style: 'currency', currency: 'GBP'/.test(code) ? [`${f}:${i + 1}`] : [];
  }));
  expect(bad).toEqual([]);
});
