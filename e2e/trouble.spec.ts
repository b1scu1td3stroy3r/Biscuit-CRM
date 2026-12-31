import { expect, test } from '@playwright/test';
import { addCustomer, agree, rows, sample, tab } from './help';

test('a change the browser can’t keep is said plainly, and what was typed is still there', async ({ page }) => {
  await page.addInitScript(() => {
    for (const how of ['put', 'add'] as const) {
      const real = IDBObjectStore.prototype[how];
      IDBObjectStore.prototype[how] = function (this: IDBObjectStore, ...a: any[]) {
        if ((window as any).fullDisk) throw new DOMException('Failed to write blobs (IOError)', 'DataError');
        return (real as any).apply(this, a);
      } as any;
    }
  });
  await sample(page);
  await page.evaluate(() => { (window as any).fullDisk = true; });
  await addCustomer(page, 'No Room');
  const said = page.getByRole('alert').filter({ hasText: 'Your last change wasn’t saved' });
  await expect(said).toBeVisible();
  await expect(page.getByLabel('Contact name')).toHaveValue('No Room');
  await expect(page.getByText('IOError')).toHaveCount(0);

  await said.getByRole('button', { name: 'Check for space' }).click();
  await expect(page.getByText('It still can’t.')).toBeVisible();
  await page.evaluate(() => { (window as any).fullDisk = false; });
  await page.getByRole('button', { name: 'Check for space' }).click();
  await expect(page.getByText('There’s room again.')).toBeVisible();
  await page.getByRole('alert').getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Save customer' }).click();
  await expect(page.getByLabel('Contact name')).toHaveCount(0);
  expect((await rows(page, 'contacts')).filter((c) => c.name === 'No Room')).toHaveLength(1);
});

test('one record that can’t be drawn doesn’t take the rest of Biscuit with it', async ({ page }) => {
  await sample(page);
  await page.evaluate(async () => {
    const done = <T,>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    const name = (await indexedDB.databases()).find((d) => d.name!.startsWith('biscuit_crm_db'))!.name!;
    const db = await done(indexedDB.open(name)), store = db.transaction('invoices', 'readwrite').objectStore('invoices');
    const one: any = (await done(store.getAll())).find((i: any) => i.status === 'sent');
    await done(store.put({ ...one, customerName: { not: 'text' } }));
    db.close();
  });
  await page.reload(); // what was read before is remembered
  await tab(page, 'Invoices').click();
  const said = page.getByRole('alert').filter({ hasText: 'couldn’t be shown' });
  await expect(said).toBeVisible();
  await expect(said.getByRole('link', { name: /^Report it/ })).toHaveAttribute('href', /github\.com.*bug_report/);
  await tab(page, 'Tasks').click();
  await expect(said).toHaveCount(0);
  await tab(page, 'Quotes').click();
  await expect(page.getByText('Okoro Dental').filter({ visible: true }).first()).toBeVisible();
});

test('a page left open says when there’s a newer Biscuit, and never reloads by itself', async ({ page }) => {
  await page.clock.install();
  await page.route('**/api/version', (r) => r.fulfill({ json: { build: 'a-newer-one' } }));
  await sample(page);
  await expect(page.getByText('There’s a newer Biscuit CRM.')).toHaveCount(0);
  await page.clock.fastForward('02:01:00');
  await expect(page.getByText('There’s a newer Biscuit CRM.')).toBeVisible();
  await page.getByRole('button', { name: 'Later' }).click();
  await expect(page.getByText('There’s a newer Biscuit CRM.')).toHaveCount(0);
});

test('a tab left behind by a newer one is told to reload', async ({ page }) => {
  await sample(page);
  await page.evaluate(async () => {
    const d = (await indexedDB.databases()).find((x) => x.name!.startsWith('biscuit_crm_db'))!;
    await new Promise<void>((ok, no) => { const r = indexedDB.open(d.name!, d.version! + 10); r.onsuccess = () => { r.result.close(); ok(); }; r.onerror = () => no(r.error); });
  });
  await expect(page.getByText('Biscuit CRM was updated in another tab.')).toBeVisible();
});

test('signing in on a page from before an update still opens Biscuit', async ({ page }) => {
  let gone = false, asked = 0;
  await page.route('**/_next/static/chunks/**', (r) => { if (!gone) return r.continue(); asked++; return r.fulfill({ status: 404, body: '' }); });
  await page.goto('/');
  await page.getByRole('button', { name: 'Use without a Google or Microsoft account' }).click();
  await page.getByLabel('Your name').fill('Sam Test');
  gone = true;
  page.once('framenavigated', () => { gone = false; }); // the new page asks for the new files
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await agree(page);
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  expect(asked).toBeGreaterThan(0);
});

test('if Biscuit really can’t be fetched, it says so instead of reloading for ever', async ({ page }) => {
  let loads = 0;
  page.on('load', () => { loads++; });
  await page.goto('/');
  await page.getByRole('button', { name: 'Use without a Google or Microsoft account' }).click();
  await page.getByLabel('Your name').fill('Sam Test');
  // Only the app's own files, so the page itself still works.
  const already = new Set(await page.evaluate(() => performance.getEntriesByType('resource').map((e) => e.name)));
  await page.route('**/_next/static/chunks/**', (r) => (already.has(r.request().url()) ? r.continue() : r.fulfill({ status: 404, body: '' })));
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await agree(page);
  await expect(page.getByText('Something went wrong on this screen')).toBeVisible();
  await page.waitForTimeout(1500);
  expect(loads).toBe(2);
});
