import { expect, test } from '@playwright/test';
import { addCustomer, ownBusiness, rows, tab, watch } from './help';

const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

test('what an advert cost is added once, and set against the leads it brought in', async ({ page }) => {
  const faults = watch(page);
  await ownBusiness(page);
  await addCustomer(page, 'Pat Radio');
  await expect.poll(async () => (await rows(page, 'contacts')).length).toBe(1);
  // Where they heard of the business, which is asked for elsewhere.
  await page.evaluate(async () => {
    const done = (r: IDBRequest) => new Promise<any>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    for (const d of await indexedDB.databases()) if (d.name?.startsWith('biscuit_crm_db')) { const db = await done(indexedDB.open(d.name)), s = db.transaction('contacts', 'readwrite').objectStore('contacts'); for (const c of await done(s.getAll())) await done(s.put({ ...c, leadSource: 'Radio' })); db.close(); }
    window.dispatchEvent(new Event('biscuit-contacts-changed'));
  });
  await tab(page, 'More').click();
  await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: /^Marketing/ }).first().click();
  await page.getByRole('button', { name: 'Adverts', exact: true }).click();
  const choose = (text: string) => page.getByLabel('Add a file').setInputFiles({ name: 'report.csv', mimeType: 'text/csv', buffer: Buffer.from(text) });
  await choose('Name,Phone\nA,1');
  await expect(page.getByRole('alert').filter({ hasText: 'can’t find a campaign' })).toBeVisible();

  const google = `Campaign report\n"Last week"\nCampaign,Day,Currency code,Cost,Clicks,Impr.\nSpring <b>boilers</b>,${day(3)},GBP,40.00,12,900\nSpring <b>boilers</b>,${day(0)},GBP,10.00,3,200\nTotal: Account,--,--,GBP,50.00,15,"1,100"`;
  await choose(google);
  const box = page.getByRole('region', { name: 'What’s in the file' });
  await expect(box.getByText('£50.00')).toBeVisible();
  await box.getByRole('button', { name: 'Add it' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Added £50.00 from Google Ads' })).toBeVisible();
  // The same file again replaces it.
  await choose(google);
  await expect(box.getByText('so nothing’s counted twice')).toBeVisible();
  await box.getByRole('button', { name: 'Add it' }).click();
  const table = page.getByRole('table', { name: 'By advert campaign' });
  await expect(table.getByText('Spring <b>boilers</b>')).toBeVisible();
  await expect(table.getByText('£50.00')).toBeVisible();
  expect((await rows(page, 'adSpend')).reduce((a: number, x: any) => a + x.spend, 0)).toBe(5000);

  // Matched by hand to where the customer said they came from.
  await expect(table.getByRole('row').nth(1).getByRole('cell').nth(3)).toHaveText('–');
  await page.getByLabel('Which leads came from Spring <b>boilers</b>').selectOption('lead:Radio');
  await expect(table.getByRole('row').nth(1).getByRole('cell').nth(3)).toHaveText('1');
  await expect(page.getByText('Some of these have fewer than 10 leads.')).toBeVisible();

  // Three days can fall in two months, and each is taken out on its own.
  const remove = page.getByRole('button', { name: /^Remove Google Ads/ });
  for (let left = await remove.count(); left; left--) { await remove.first().click(); await page.getByRole('button', { name: 'Yes, remove it' }).click(); await expect(remove).toHaveCount(left - 1); }
  await expect(table).toHaveCount(0);
  expect(faults).toEqual([]);
});
