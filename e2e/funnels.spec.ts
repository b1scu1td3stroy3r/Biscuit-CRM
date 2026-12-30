import { expect, test } from '@playwright/test';
import { ownBusiness, rows, tab, watch } from './help';

test('a funnel is put together and kept, with what’s missing listed', async ({ page }) => {
  const faults = watch(page);
  await ownBusiness(page);
  await tab(page, 'More').click();
  await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: /^Marketing/ }).first().click();
  await page.getByRole('button', { name: 'Funnels', exact: true }).click();
  await page.getByRole('button', { name: 'New funnel' }).click();
  const box = page.getByRole('dialog', { name: 'Funnel' });
  await expect(box.getByText('Page 1 needs a heading.')).toBeVisible();
  await box.getByLabel('Heading').fill('A free <b>survey</b>');
  await expect(box.frameLocator('iframe').getByRole('heading', { name: 'A free <b>survey</b>' })).toBeVisible();
  await box.getByRole('button', { name: 'A last page to pay or book' }).click();
  // Another page goes before the one that leaves.
  await box.getByRole('button', { name: 'A page', exact: true }).click();
  await expect(box.getByRole('list', { name: 'Pages' }).getByRole('button')).toHaveText([/^1\./, /^2\./, /^3\./, /^4\. No heading yet/, /^5\. One last thing/]);
  await expect(box.getByRole('button', { name: 'Put it live' })).toBeDisabled();
  await box.getByRole('button', { name: 'Save for later' }).click();
  await expect(page.getByText('Not live · 5 pages')).toBeVisible();
  expect((await rows(page, 'funnels'))[0].steps.map((s: any) => s.kind)).toEqual(['page', 'form', 'page', 'page', 'link']);
  // The preview runs no scripts, and says so when the test looks inside it.
  expect(faults.filter((f) => !f.includes('about:srcdoc'))).toEqual([]);
});
