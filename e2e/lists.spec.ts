import { expect, Page, test } from '@playwright/test';
import { sample, tab } from './help';

/** Copies one of the sample's records many times over. */
const copies = (page: Page, table: string, n: number, field: string, word: string) => page.evaluate(async ([table, n, field, word]) => {
  const done = <T,>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const db = await done(indexedDB.open((await indexedDB.databases()).find((d) => d.name!.startsWith('biscuit_crm_db'))!.name!));
  const tx = db.transaction(table as string, 'readwrite'), store = tx.objectStore(table as string);
  const { syncId, syncHash, syncVersion, contactSyncId, ...one } = (await done(store.getAll())).find((r: any) => r.status !== 'draft') as any;
  for (let i = 1; i <= (n as number); i++) store.put({ ...one, id: table === 'contacts' ? 10_000 + i : `copy-${i}`, number: `INV-9${String(i).padStart(4, '0')}`, name: `${word} ${i}`, company: `${word} ${i}`, [field as string]: `${word} ${i} end` });
  await new Promise<void>((ok, no) => { tx.oncomplete = () => ok(); tx.onabort = () => no(tx.error); });
  db.close();
}, [table, n, field, word] as const);

test('a long list of customers shows part, shows more, and searches all of it', async ({ page }) => {
  await sample(page);
  await copies(page, 'contacts', 250, 'company', 'Bulk');
  await page.reload();
  const rows = page.getByRole('region', { name: 'Customers' }).getByRole('listitem');
  await expect(rows).toHaveCount(100);
  await expect(page.getByText('Showing 100 of 256')).toBeVisible();
  await page.getByRole('button', { name: 'Show 100 more' }).click();
  await expect(rows).toHaveCount(200);
  await page.getByRole('searchbox', { name: 'Search customers' }).fill('Bulk 249 end');
  await expect(rows).toHaveCount(1);
  await page.getByRole('searchbox', { name: 'Search customers' }).fill('');
  await expect(rows).toHaveCount(200);
  await page.getByRole('button', { name: 'Show 56 more' }).click();
  await expect(rows).toHaveCount(256);
  await expect(page.getByText(/^Showing/)).toHaveCount(0);
});

test('invoices can be searched by number, customer and what they were for', async ({ page }) => {
  await sample(page);
  await copies(page, 'invoices', 150, 'customerName', 'Bulk');
  await page.reload();
  await tab(page, 'Invoices').click();
  await page.getByRole('button', { name: 'All', exact: true }).click();
  const rows = page.getByRole('row').filter({ hasText: /INV-/ });
  await expect(page.getByText('Showing 100 of 155')).toBeVisible();
  const box = page.getByRole('searchbox', { name: 'Search invoices' });
  await box.fill('inv-90142');
  await expect(rows).toHaveCount(1);
  await box.fill('Bulk 77 end');
  await expect(rows).toHaveCount(1);
  await box.fill('counter repair');
  await expect(rows.filter({ hasText: 'Harbour Café' })).toHaveCount(1);
  await box.fill('nothing like this');
  await expect(page.getByText('Nothing matches this filter.')).toBeVisible();
});
