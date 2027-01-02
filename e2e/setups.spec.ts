import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { agree, ownBusiness, rows, tab, watch } from './help';

test('one company’s set-up starts another, in that one’s name', async ({ page }) => {
  const faults = watch(page);
  await ownBusiness(page);
  const more = async (name: RegExp) => { await tab(page, 'More').click(); await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name }).first().click(); };

  // The first company, with a form and a funnel.
  await more(/^Your companies/);
  await page.getByLabel('First, what’s this company called?').fill('Oak Plumbing');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByLabel('Add a company')).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).click();
  await more(/^Marketing/);
  await page.getByRole('button', { name: 'Website forms', exact: true }).click();
  await page.getByRole('button', { name: /^New form/ }).first().click();
  const form = page;
  await form.getByLabel('Heading', { exact: true }).first().fill('Ask Oak Plumbing');
  await form.getByRole('button', { name: /^Save/ }).first().click();
  expect((await rows(page, 'webForms'))[0].title).toBe('Ask Oak Plumbing');

  // Saving it.
  await more(/^Set-ups to reuse/);
  const box = page.getByRole('dialog', { name: 'Set-ups to reuse' });
  await box.getByLabel('What to call it').fill('Trades starter');
  await box.getByRole('button', { name: 'See what’s in it' }).click();
  await expect(box.getByText('Website forms and booking pages: 1')).toBeVisible();
  const waiting = page.waitForEvent('download');
  await box.getByRole('button', { name: 'Save the file' }).click();
  const saved = await waiting, text = await readFile(await saved.path(), 'utf8');
  expect(saved.suggestedFilename()).toBe('Trades starter.biscuit-setup.json');
  await box.getByRole('button', { name: 'Close' }).click();

  // The next company, which is empty until it's used.
  await more(/^Your companies/);
  await page.getByLabel('Add a company').fill('Birch Plumbing');
  await page.getByRole('button', { name: 'Add and open' }).click();
  await agree(page); // each company agrees to the terms for itself
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await more(/^Set-ups to reuse/);
  await box.getByRole('button', { name: 'Use one here' }).click();
  await box.getByLabel('Choose the file').setInputFiles({ name: 'wrong.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
  await expect(box.getByRole('alert')).toHaveText('That isn’t a set-up saved by Biscuit CRM.');
  await box.getByLabel('Choose the file').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(text) });
  await expect(box.getByLabel(/^The business’s name/)).toHaveValue('Birch Plumbing');
  await box.getByLabel('Its colour').fill('#14532d');
  await box.getByRole('button', { name: 'Add it to Birch Plumbing' }).click();
  await expect(box.getByRole('heading', { name: 'Added to Birch Plumbing' })).toBeFocused();
  await expect(box.getByText('Nothing’s on the web and nothing’s been sent.')).toBeVisible();
  await box.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Not now', exact: true }).click(); // a passcode, now there's something here

  await more(/^Marketing/);
  await page.getByRole('button', { name: 'Website forms', exact: true }).click();
  await page.getByRole('button', { name: 'Edit', exact: true }).first().click();
  await expect(page.getByLabel('Heading', { exact: true })).toHaveValue('Ask Birch Plumbing');
  await expect(page.getByText('Oak Plumbing')).toHaveCount(0);
  expect(faults.filter((f) => !f.includes('about:srcdoc'))).toEqual([]);
});

test('Business set-up in the menu opens the set-up', async ({ page }) => {
  const faults = watch(page);
  await ownBusiness(page);
  for (let i = 0; i < 2; i++) {
    await tab(page, 'More').click();
    await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: /^Business set-up/ }).click();
    await expect(page.getByRole('tab', { name: 'Business set-up' })).toHaveAttribute('aria-selected', 'true');
    // And again with the screen already open on something else.
    await page.getByRole('tab', { name: 'Team overview' }).click();
  }
  expect(faults).toEqual([]);
});
