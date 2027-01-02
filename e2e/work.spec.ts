import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { addCustomer, ownBusiness, rows, sample, tab, watch } from './help';

const pence = (list: any[], account: string) => list.reduce((a, e) => a + Math.round(e.amount * 100) * ((e.debitAccount || '').startsWith(account) ? 1 : (e.creditAccount || '').startsWith(account) ? -1 : 0), 0);

test('a customer, an invoice and its payment, and the books agree', async ({ page }) => {
  const faults = watch(page);
  page.on('dialog', (d) => d.accept());
  await sample(page);
  const before = await rows(page, 'journalEntries');
  await addCustomer(page, 'Pat Example', 'pat@example.com');
  await expect(page.getByText('Pat Example').first()).toBeVisible();

  await tab(page, 'Invoices').click();
  await page.getByRole('button', { name: 'New invoice' }).first().click();
  const draft = page.getByRole('dialog', { name: 'Draft invoice' });
  await draft.getByLabel('Customer from your contacts').selectOption({ label: 'Pat Example · pat@example.com' });
  await draft.getByLabel('Description').fill('Shelves');
  await draft.getByLabel('Quantity').fill('3');
  await draft.getByLabel('Unit price').fill('33.33');
  await draft.getByRole('button', { name: 'Save draft' }).click();
  const row = page.getByRole('row').filter({ hasText: 'Pat Example' });
  await row.getByRole('button', { name: /^Issue / }).click();
  await expect(row.getByText('Issued', { exact: true })).toBeVisible();
  await row.getByRole('button', { name: 'Payment' }).click();
  await page.getByRole('button', { name: 'Record payment' }).click();
  await expect(page.getByRole('dialog', { name: /^Payment for/ })).toHaveCount(0);

  // 3 x 33.33 is 99.99, and 20% of that is 20.00.
  const inv = (await rows(page, 'invoices')).find((i) => i.customerName === 'Pat Example');
  expect(inv.status).toBe('paid');
  expect(inv.payments.map((p: any) => p.amount)).toEqual([119.99]);
  const after = (await rows(page, 'journalEntries')).filter((e) => !before.some((b) => b.id === e.id));
  expect({ bank: pence(after, '1200'), debtors: pence(after, '1100') }).toEqual({ bank: 11999, debtors: 0 });
  expect(after.filter((e) => /^4/.test(e.creditAccount)).reduce((a, e) => a + Math.round(e.amount * 100), 0)).toBe(9999);

  // Still there after the page is opened again.
  await page.reload();
  await tab(page, 'Invoices').click();
  await page.getByRole('button', { name: 'Paid', exact: true }).click();
  await expect(page.getByText(inv.number).first()).toBeVisible();
  expect(faults).toEqual([]);
});

test('a backup file brings everything back in an empty browser', async ({ page, browser }) => {
  page.on('dialog', (d) => d.accept());
  await ownBusiness(page);
  await addCustomer(page, 'Kept Customer', 'kept@example.com');
  await expect(page.getByText('Kept Customer').first()).toBeVisible();
  await page.getByRole('button', { name: /^Backups/ }).click();
  const box = page.getByRole('dialog', { name: 'Backups and restore' });
  const [file] = await Promise.all([page.waitForEvent('download'), box.getByRole('button', { name: /download/i }).last().click()]);
  const saved = await file.path();
  expect(readFileSync(saved, 'utf8')).toContain('Kept Customer');

  const other = await (await browser.newContext()).newPage();
  other.on('dialog', (d) => d.accept());
  await ownBusiness(other);
  expect(await rows(other, 'contacts')).toEqual([]);
  await other.getByRole('button', { name: /^Backups/ }).click();
  await Promise.all([other.waitForEvent('load'), other.getByLabel('Backup file').setInputFiles({ name: file.suggestedFilename(), mimeType: 'application/json', buffer: readFileSync(saved) })]);
  // Biscuit offers a passcode to anyone with records who signs in with just a name.
  await other.getByRole('button', { name: 'Not now' }).click();
  await tab(other, 'Customers').click();
  await expect(other.getByText('Kept Customer').first()).toBeVisible();
  await other.context().close();
});

test('a real business says who it is before its first quote or invoice', async ({ page }) => {
  const faults = watch(page);
  await ownBusiness(page);
  await addCustomer(page, 'Pat Example', 'pat@example.com');
  const details = page.getByRole('dialog', { name: 'Business details' }), draft = page.getByRole('dialog', { name: 'Draft invoice' });

  // Closing it gets nobody any further, for either.
  await tab(page, 'Quotes').click();
  await page.getByRole('combobox', { name: 'Customer', exact: true }).selectOption({ label: 'Pat Example' });
  await page.getByRole('button', { name: 'New quote' }).click();
  await expect(details).toContainText('Customers need to see who a quote is from');
  await details.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('button', { name: 'Save draft' })).toHaveCount(0);
  await tab(page, 'Invoices').click();
  await page.getByRole('button', { name: 'New invoice' }).first().click();
  await expect(details).toContainText('Customers need to see who an invoice is from');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await details.getByRole('button', { name: 'Cancel' }).click();
  await expect(draft).toHaveCount(0);

  // A name by itself isn't enough, and a space isn't an address.
  await page.getByRole('button', { name: 'New invoice' }).first().click();
  await details.getByLabel('Business name').fill('Robin’s Shelves');
  await details.getByLabel('Address').fill(' ');
  await details.getByRole('button', { name: 'Save' }).click();
  await expect(details.getByRole('alert')).toHaveText('Add your business name and address.');
  await details.getByLabel('Address').fill('1 Test Street, Exampleton');
  await details.getByRole('button', { name: 'Save' }).click();

  // Then it carries on where they were.
  await draft.getByLabel('Description').fill('Shelves');
  await draft.getByLabel('Unit price').fill('69');
  await draft.getByRole('button', { name: 'Save draft' }).click();
  await page.getByRole('button', { name: 'Issue Pat Example' }).click();
  await expect(page.getByText(/^Issued INV-/)).toBeVisible();
  await tab(page, 'Quotes').click();
  await page.getByRole('combobox', { name: 'Customer', exact: true }).selectOption({ label: 'Pat Example' });
  await page.getByRole('button', { name: 'New quote' }).click();
  await expect(page.getByRole('button', { name: 'Save draft' })).toBeVisible();
  await expect(details).toHaveCount(0);
  expect(faults).toEqual([]);
});
