import { expect, test } from '@playwright/test';
import { sample, tab, watch } from './help';

const BROKEN = /couldn’t be shown|Something went wrong on this screen|Something didn’t work/;

test('every screen in the simple view opens', async ({ page }) => {
  const faults = watch(page);
  await sample(page);
  for (const t of ['Customers', 'Quotes', 'Invoices', 'Money', 'Tasks']) {
    await tab(page, t).click();
    await expect(tab(page, t)).toHaveAttribute('aria-current', 'page');
    await expect(page.getByText(BROKEN)).toHaveCount(0);
  }
  await tab(page, 'More').click();
  const more = page.getByRole('dialog', { name: 'More' });
  const labels = await more.locator('section button > span:first-child').allInnerTexts();
  expect(labels.length).toBeGreaterThan(20);
  await page.keyboard.press('Escape');
  for (const l of labels) {
    // These open a pop-up or leave, rather than show a screen.
    if (['Sign out', 'Show everything', 'Stock levels', 'Share with your team', 'Your companies'].includes(l)) continue;
    await test.step(l, async () => {
      await tab(page, 'More').click();
      await more.getByRole('button').filter({ has: page.getByText(l, { exact: true }) }).first().click();
      await expect(more).toHaveCount(0);
      await page.waitForTimeout(400); // most screens read their records after they first draw
      await expect(page.getByText(BROKEN), l).toHaveCount(0);
      expect(faults, l).toEqual([]);
    });
  }
});

test('every screen in the full view opens, and every tab in the accounts', async ({ page }) => {
  const faults = watch(page);
  await sample(page);
  await tab(page, 'More').click();
  await page.getByRole('button', { name: /^Show everything/ }).click();
  const screens = page.getByRole('navigation', { name: 'Screens' });
  const n = await screens.getByRole('button').count();
  expect(n).toBeGreaterThan(5);
  for (let i = 0; i < n; i++) {
    await screens.getByRole('button').nth(i).click();
    await page.waitForTimeout(300);
    await expect(page.getByText(BROKEN)).toHaveCount(0);
    if (await page.getByRole('dialog', { name: 'Stock levels' }).count()) await page.getByRole('dialog', { name: 'Stock levels' }).getByRole('button', { name: 'Close' }).first().click();
  }
  await screens.getByRole('button', { name: 'Finance' }).click();
  const groups = page.getByRole('navigation', { name: 'Finance' });
  await expect(groups).toBeVisible();
  const rowOf = (i: number) => groups.locator('> div').nth(i).getByRole('button');
  let tabs = 0;
  for (let g = 0; g < await rowOf(0).count(); g++) {
    await rowOf(0).nth(g).click();
    for (let t = 0; t < await rowOf(1).count(); t++) {
      const one = rowOf(1).nth(t), name = await one.innerText();
      await one.click();
      await expect(one).toHaveAttribute('aria-current', 'true');
      await page.waitForTimeout(300);
      await expect(page.getByText(BROKEN), name).toHaveCount(0);
      expect(faults, name).toEqual([]);
      tabs++;
    }
  }
  expect(tabs).toBeGreaterThan(12);
  expect(faults).toEqual([]);
});

for (const path of ['/', '/about', '/faq', '/privacy', '/terms', '/accountant', '/free-invoicing-sole-traders', '/making-tax-digital-vat', '/moving-from-xero-or-quickbooks']) {
  test(`${path} opens, with its security headers`, async ({ page }) => {
    const faults = watch(page);
    const res = await page.goto(path);
    expect(res!.status()).toBe(200);
    expect(res!.headers()['content-security-policy']).toContain("frame-ancestors 'none'");
    await expect(page.locator('h1').first()).toBeVisible();
    expect(faults).toEqual([]);
  });
}
