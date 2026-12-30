import { expect, test } from '@playwright/test';
import { addCustomer, ownBusiness, rows, tab, watch } from './help';

test('a review page is set up, somebody is offered to ask, and a review is answered', async ({ page }) => {
  const faults = watch(page);
  await ownBusiness(page);
  await addCustomer(page, 'Pat Example', 'pat@example.com');
  await tab(page, 'More').click();
  await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: /^Marketing/ }).first().click();
  await page.getByRole('button', { name: 'Reviews', exact: true }).click();
  await page.getByRole('button', { name: 'Add a review page' }).click();
  const box = page.getByRole('dialog', { name: 'Review page' });
  await expect(box.getByRole('button', { name: 'Save' })).toBeDisabled();
  await box.getByLabel(/^Link to write a review/).fill('https://g.page/r/example/review');
  const email = box.getByLabel(/^Email(?! subject)/), was = await email.inputValue();
  await email.fill(`${was}\nGet 10% off for a review.`);
  await expect(box.getByText(/offers something for a review/)).toBeVisible();
  await email.fill(was);
  await expect(box.getByText(/offers something for a review/)).toHaveCount(0);
  await box.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { name: 'Google' })).toBeVisible();
  await expect(page.getByLabel('Ask someone else').getByRole('option', { name: 'Pat Example' })).toHaveCount(1);

  await page.getByRole('button', { name: 'Add one you’ve had' }).click();
  await page.getByLabel('Stars').selectOption('2');
  await page.getByLabel('Name on it').fill('Sam <b>Test</b>');
  await page.getByLabel('What they said').fill('Late, but tidy.');
  await page.getByRole('button', { name: 'Add it' }).click();
  await expect(page.getByRole('button', { name: 'Reviews (1 to answer)' })).toBeVisible();
  await expect(page.getByText('Sam <b>Test</b>')).toBeVisible();
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true });
  await page.getByRole('button', { name: 'Answer it' }).click();
  await page.getByLabel('Your answer').fill('Sorry we were late.');
  await page.getByRole('button', { name: 'I’ve posted it' }).click();
  await expect(page.getByRole('button', { name: 'Reviews', exact: true })).toBeVisible();
  expect((await rows(page, 'publicReviews'))[0]).toMatchObject({ stars: 2, reply: 'Sorry we were late.' });
  expect(faults).toEqual([]);
});
