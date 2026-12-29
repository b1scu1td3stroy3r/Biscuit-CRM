import { expect, test } from '@playwright/test';
import { rows, sample, tab, watch } from './help';

test('the month-end check agrees with the sample business, and says what’s wrong when it isn’t right', async ({ page }) => {
  const faults = watch(page);
  await sample(page);
  const open = async () => {
    await tab(page, 'More').click();
    await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: /^Full accounts/ }).click();
    const groups = page.getByRole('navigation', { name: 'Finance' });
    for (const g of await groups.locator('> div').first().getByRole('button').all()) { await g.click(); if (await groups.getByRole('button', { name: 'For your accountant' }).count()) break; }
    await groups.getByRole('button', { name: 'For your accountant' }).click();
    const box = page.getByRole('region', { name: 'Month-end check' });
    await box.getByLabel('From').fill('2020-01-01');
    await box.getByLabel('To').fill(new Date().toISOString().slice(0, 10));
    await box.getByRole('button', { name: 'Check these dates' }).click();
    return box;
  };
  let box = await open();
  await expect(box.getByRole('status')).toHaveText(/^Everything agrees/);
  await box.getByLabel(/^What does it say on/).fill('1.00');
  await expect(box.getByRole('status')).toHaveText(/^1 thing to look at/);
  await box.getByText('Still using another system?').click();
  await box.getByLabel('Customers owed you at the end in the other system').fill('£2,064.80');
  await expect(box.getByRole('cell', { name: 'Same' })).toHaveCount(1);
  const [file] = await Promise.all([page.waitForEvent('download'), box.getByRole('button', { name: 'Save the check' }).click()]);
  expect(file.suggestedFilename()).toMatch(/^month-end-.*\.csv$/);

  // One ledger entry goes missing.
  await page.evaluate(async () => {
    const done = <T,>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    const db = await done(indexedDB.open((await indexedDB.databases()).find((d) => d.name!.startsWith('biscuit_crm_db'))!.name!)), store = db.transaction('journalEntries', 'readwrite').objectStore('journalEntries');
    await done(store.delete(((await done(store.getAll())) as any[]).find((e) => /^pay:/.test(e.source)).id)); db.close();
  });
  await page.reload();
  box = await open();
  await expect(box.getByRole('region', { name: 'Customers' })).toContainText('unexplained');
  await expect(box.getByRole('region', { name: 'Customers' })).toContainText('INV-');
  expect(faults).toEqual([]);
});

test('an order paid by card reaches the ledger', async ({ page }) => {
  const faults = watch(page), said: string[] = [];
  page.on('dialog', (d) => { said.push(d.message()); void d.accept(); });
  await sample(page);
  await page.evaluate(async () => {
    const done = <T,>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    const db = await done(indexedDB.open((await indexedDB.databases()).find((d) => d.name!.startsWith('biscuit_crm_db'))!.name!));
    await done(db.transaction('procurementVendors', 'readwrite').objectStore('procurementVendors').put({ id: 'v-e2e', name: 'Example Timber', contact: '', email: 'sales@example.com', paymentTerms: 'Net 30', status: 'Approved', recordedAt: '2026-01-01T00:00:00Z', vatNumber: 'GB123456789' })); db.close();
  });
  await page.reload();
  await tab(page, 'More').click();
  await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: /^Suppliers and purchase orders/ }).click();
  await page.getByRole('button', { name: 'Raise Purchase Order' }).click();
  await page.getByLabel('Select Approved Vendor').selectOption('Example Timber');
  await page.getByLabel('Item Title / Category').fill('Oak boards');
  await page.getByLabel('Quantity', { exact: true }).fill('4');
  await page.getByLabel('Unit Price').fill('25');
  await page.getByRole('button', { name: /Procurement Card Upfront/ }).click();
  await page.getByRole('button', { name: 'Issue Purchase Order' }).click();
  await expect.poll(async () => (await rows(page, 'journalEntries')).filter((e) => /by card/.test(e.memo)).map((e) => [e.debitAccount.slice(0, 4), e.creditAccount.slice(0, 4), e.amount]).sort()).toEqual([['2201', '1200', 20], ['5000', '1200', 100]]);
  expect((await rows(page, 'financialTransactions')).filter((t) => /Card Upfront/.test(t.reference))).toHaveLength(1);
  expect([faults, said]).toEqual([[], []]);
});
