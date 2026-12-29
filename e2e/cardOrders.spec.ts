import { expect, test } from '@playwright/test';
import { ownBusiness, tab, watch } from './help';

test('a bill for an order already paid by card says not to pay it again', async ({ page }) => {
  const faults = watch(page);
  await ownBusiness(page);
  // As a version from before 29 December 2026 left it.
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((ok, no) => { const r = indexedDB.open('biscuit_crm_db'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    const tx = db.transaction('financialTransactions', 'readwrite'), bill = { type: 'outgoing', category: 'Supplier Payable', counterparty: 'Timber Co', grossAmount: 120, vatAmount: 20, netAmount: 100, timestamp: '2026-11-10T09:00:00.000Z' };
    tx.objectStore('financialTransactions').put({ ...bill, id: 'TX-1', reference: 'PO-1 (Corporate Card Upfront)', status: 'Settled', paymentMethod: 'Corporate Card' });
    tx.objectStore('financialTransactions').put({ ...bill, id: 'b1', reference: 'S-9 [PO: PO-1]', status: 'Pending', paymentMethod: 'Bank Transfer' });
    tx.objectStore('financialTransactions').put({ ...bill, id: 'b2', reference: 'S-10 [PO: PO-2]', status: 'Pending', paymentMethod: 'Bank Transfer' });
    await new Promise((ok) => { tx.oncomplete = ok; }); db.close();
  });
  await page.reload();
  await page.getByRole('button', { name: 'Not now' }).click(); // the offer of a passcode
  await tab(page, 'Money').click();
  await page.getByRole('button', { name: /Bills to pay/ }).first().click();
  await expect(page.getByRole('row', { name: /S-9 \[PO: PO-1\]/ })).toContainText('Don’t pay this again. £120.00 was paid by card on 10 Nov');
  await expect(page.getByRole('row', { name: /S-10/ })).not.toContainText('Don’t pay');
  await expect(page.getByText('isn’t in the books yet')).toHaveCount(0);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true });
  expect(faults).toEqual([]);
});
