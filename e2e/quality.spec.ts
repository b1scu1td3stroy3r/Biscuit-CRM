import { expect, test } from '@playwright/test';
import { ownBusiness, rows, tab, watch } from './help';

test('a fault is written down, planned, fixed, and opened again when it comes back', async ({ page }) => {
  const faults = watch(page);
  await ownBusiness(page);
  await tab(page, 'More').click();
  await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: /^Quality/ }).first().click();
  const desk = page.getByRole('region', { name: 'Quality', exact: true });
  await desk.getByRole('button', { name: 'Write one down' }).click();
  await desk.getByLabel('What happened').fill('Shelf fell <b>down</b>');
  await desk.getByLabel(/^Rough cost/).fill('45.50');
  await desk.getByRole('checkbox', { name: /^Serious/ }).check();
  await desk.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(desk.getByRole('heading', { name: 'Shelf fell <b>down</b>' })).toBeVisible();
  await desk.getByRole('button', { name: 'Save the plan' }).click();
  await expect(desk.getByRole('alert')).toContainText('Say why it happened');
  await desk.getByLabel(/^Why it happened/).fill('Wrong fixings for plasterboard');
  await desk.getByLabel('What will stop it happening again').fill('Check the wall first, on the job sheet');
  await desk.getByRole('combobox', { name: 'Who’s doing it' }).selectOption({ label: 'Robin Test' });
  await desk.getByRole('button', { name: 'Save the plan' }).click();
  await desk.getByRole('button', { name: 'It’s fixed' }).click();
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true });
  await expect(desk.getByRole('button', { name: 'It worked' })).toBeDisabled(); // too soon to say
  await desk.getByLabel('What you found').fill('Another one came down');
  await desk.getByRole('button', { name: 'It’s come back' }).click();
  await expect(desk.getByText('Open again.', { exact: false })).toBeVisible();
  await desk.getByRole('button', { name: 'All faults' }).click();
  await expect(desk.getByText('Finding out why')).toBeVisible();
  await desk.getByRole('button', { name: 'Suppliers' }).click();
  await expect(desk.getByText('Nothing to go by yet.', { exact: false })).toBeVisible();
  expect(await rows(page, 'faults')).toMatchObject([{ state: 'open', serious: true, cost: 45.5, looks: [{ worked: false, note: 'Another one came down' }] }]);
  expect(faults).toEqual([]);
});

test('a purchase order can be given a promised day', async ({ page }) => {
  const faults = watch(page);
  await ownBusiness(page);
  await tab(page, 'More').click();
  await page.evaluate(async () => {
    const done = <T,>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    for (const d of await indexedDB.databases()) {
      if (!d.name?.startsWith('biscuit_crm_db')) continue;
      const db = await done(indexedDB.open(d.name));
      await done(db.transaction('purchaseOrders', 'readwrite').objectStore('purchaseOrders').put({ id: 'po-t', poNumber: 'PO-TEST', vendorName: 'Pots', item: 'Mug', description: '', quantity: 2, unitPrice: 1, amount: 2, status: 'Sent', createdAt: '2026-12-01', lines: [{ name: 'Mug', quantity: 2, unitCost: 1, receivedQty: 0 }] }));
      db.close();
    }
  });
  await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: /^Suppliers and purchase orders/ }).first().click();
  await page.getByRole('button', { name: /Live Stock Levels/ }).first().click();
  await page.getByRole('button', { name: /^Goods in/ }).click();
  await page.getByLabel('Day PO-TEST was promised for').fill('2026-12-05');
  await expect.poll(async () => (await rows(page, 'purchaseOrders')).find((p) => p.id === 'po-t').dueBy).toBe('2026-12-05');
  await tab(page, 'More').click();
  await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: /^Quality/ }).first().click();
  await page.getByRole('button', { name: 'Suppliers', exact: true }).click();
  await expect(page.getByText('1 of 1 orders')).toBeVisible();
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '2.png'), fullPage: true });
  expect(faults).toEqual([]);
});
