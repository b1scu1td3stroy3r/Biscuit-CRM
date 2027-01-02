import { expect, Page, test } from '@playwright/test';
import { ownBusiness, rows, sample, tab, watch } from './help';

/** Puts made-up orders straight into the database, as if they'd been raised or sent earlier. */
const seed = (page: Page) => page.evaluate(async () => {
  const done = <T,>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  for (const d of await indexedDB.databases()) {
    if (!d.name?.startsWith('biscuit_crm_db')) continue;
    const db = await done(indexedDB.open(d.name));
    if (!(await done(db.transaction('inventory').objectStore('inventory').count()))) { db.close(); continue; }
    const t = db.transaction(['inventory', 'dispatchOrders', 'contacts'], 'readwrite'), inv = t.objectStore('inventory'), os = t.objectStore('dispatchOrders');
    const items = await done(inv.getAll()), shelf = items.find((i: any) => i.sku === 'OAK-SHELF-120'), who = (await done(t.objectStore('contacts').getAll()))[0] as any;
    const line = (id: string, quantity: number, status: string) => ({ id, sku: shelf.sku, name: shelf.name, quantity, reservedQty: quantity, status });
    const o = (id: string, customer: string, l: object, status: string) => ({ id, orderNumber: id, customer, contactId: who.id, destination: '1 Test Street', status, recordedAt: `2026-12-01T10:00:0${id.slice(-1)}Z`, items: [l], lineValues: [{ name: shelf.name, quantity: 2, unitPrice: 45, vatCode: 'standard' }], ...(status === 'Dispatched' ? { dispatchedAt: '2026-12-02T10:00:00Z' } : {}) });
    await done(os.put(o('TEST-1', 'Ann <i>One</i>', line('a', 2, 'Reserved'), 'Ready for Picking')));
    await done(os.put(o('TEST-2', 'Bob Two', line('b', 3, 'Reserved'), 'Ready for Picking')));
    await done(os.put(o('TEST-3', 'Cat Three', line('c', 2, 'Dispatched'), 'Dispatched')));
    await done(inv.put({ ...shelf, reserved: (shelf.reserved || 0) + 5 }));
    db.close();
    return shelf.onHand as number;
  }
  throw new Error('No stock found');
});

test('two orders are picked in one round, an item is counted, and a return is checked before it’s stock', async ({ page }) => {
  const faults = watch(page);
  await sample(page);
  const had = await seed(page), stock = async () => (await rows(page, 'inventory')).find((i) => i.sku === 'OAK-SHELF-120').onHand;
  await tab(page, 'More').click();
  await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: /^Warehouse/ }).first().click();
  const desk = page.getByRole('region', { name: 'Warehouse' });

  await desk.getByRole('button', { name: 'Pick a round' }).click();
  await desk.getByRole('checkbox', { name: /TEST-1/ }).check();
  await desk.getByRole('checkbox', { name: /TEST-2/ }).check();
  await desk.getByRole('button', { name: 'Start a round for 2' }).click();
  await expect(desk.getByText('2 for TEST-1, 3 for TEST-2')).toBeVisible();
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true });
  await desk.getByRole('button', { name: /^Got 5 Oak shelf/ }).click();
  await expect(desk.getByText('That’s everything.', { exact: false })).toBeVisible();
  expect((await rows(page, 'dispatchOrders')).filter((o) => /TEST-[12]/.test(o.id)).map((o) => o.status)).toEqual(['Picked', 'Picked']);

  await desk.getByRole('button', { name: 'To do' }).click();
  await desk.getByRole('button', { name: 'Count Oak shelf, 120 cm' }).click();
  await desk.getByRole('spinbutton').first().fill(String(had - 1));
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '2.png'), fullPage: true });
  await desk.getByRole('button', { name: 'Save the count' }).click();
  await expect(desk.getByText(`Oak shelf, 120 cm: -1, now ${had - 1}.`)).toBeVisible();
  await expect(desk.getByRole('button', { name: 'Count Oak shelf, 120 cm' })).toHaveCount(0);

  await desk.getByRole('button', { name: 'Sent back' }).click();
  await desk.getByLabel('Find the order').fill('test-3');
  await desk.getByRole('combobox', { name: 'Order' }).selectOption({ label: 'TEST-3, Cat Three' });
  await desk.getByRole('combobox', { name: 'What' }).selectOption({ index: 1 });
  await desk.getByLabel('How many', { exact: true }).fill('2');
  await desk.getByRole('button', { name: 'Write it down' }).click();
  await expect(desk.getByRole('button', { name: 'Sent back (1)' })).toBeVisible();
  expect(await stock()).toBe(had - 1);
  await desk.getByRole('button', { name: /^Check BACK/ }).click();
  await desk.getByLabel('How many can be sold again').fill('1');
  await desk.getByRole('combobox', { name: 'What’s happening to the others' }).selectOption('scrap');
  await desk.getByRole('button', { name: 'Save the check' }).click();
  await expect(desk.getByRole('heading', { name: 'Checked, with no credit note' })).toBeVisible();
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '3.png'), fullPage: true });
  expect(await stock()).toBe(had);
  expect(faults).toEqual([]);
});

test('the first thing scanned can be added as an item, and is found the next time', async ({ page }) => {
  const faults = watch(page), code = '5012345678900';
  await page.setViewportSize({ width: 384, height: 857 });
  await ownBusiness(page);
  await tab(page, 'More').click();
  await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: /^Warehouse/ }).first().click();
  const desk = page.getByRole('region', { name: 'Warehouse' }), box = desk.getByLabel('Scan or type a barcode, SKU or shelf');
  await box.fill(code);
  await box.press('Enter');
  await expect(desk.getByText('you haven’t got any stock items yet')).toBeVisible();
  // Not under the menu at the bottom of a phone.
  const add = (await desk.getByRole('button', { name: 'Add it as a new item' }).boundingBox())!, menu = (await page.getByRole('navigation', { name: 'Main' }).boundingBox())!;
  expect(add.y + add.height).toBeLessThan(menu.y);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await desk.getByRole('button', { name: 'Add it as a new item' }).click();
  const form = page.getByRole('dialog', { name: 'New stock item' });
  await expect(form.getByLabel('Barcode (optional)')).toHaveValue(code);
  await form.getByLabel('Name', { exact: true }).fill('Ginger nuts');
  await form.getByLabel('Opening stock (counted now)').fill('6');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '2.png') });
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(desk.getByText('Added Ginger nuts. Scanning it finds this from now on.')).toBeVisible();
  expect((await rows(page, 'inventory')).map((i) => [i.name, i.barcode, i.onHand])).toEqual([['Ginger nuts', code, 6]]);

  // None, and then counted from there.
  await desk.getByRole('button', { name: 'Count', exact: true }).click();
  await desk.getByLabel('How many are there').fill('0');
  await desk.getByRole('button', { name: 'Save the count' }).click();
  await expect(desk.getByText('None in stock.')).toBeVisible();
  await desk.getByRole('button', { name: 'Count', exact: true }).click();
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '4.png') });
  await desk.getByLabel('How many are there').fill('9');
  await desk.getByRole('button', { name: 'Save the count' }).click();
  await expect(desk.getByText('9 in stock')).toBeVisible();
  expect((await rows(page, 'inventory')).map((i) => i.onHand)).toEqual([9]);

  // Scanned again, and then something else, which can still be either.
  await box.fill(code);
  await box.press('Enter');
  await expect(desk.getByRole('heading', { name: 'Ginger nuts' })).toBeVisible();
  await expect(desk.getByRole('button', { name: 'Add it as a new item' })).toHaveCount(0);
  await box.fill('4006381333931');
  await box.press('Enter');
  await expect(desk.getByText('none of your items has it yet')).toBeVisible();
  await expect(desk.getByRole('button', { name: 'Add it as a new item' })).toBeVisible();
  await expect(desk.getByLabel(/^Or if it’s one you’ve got/)).toBeVisible();
  expect(faults).toEqual([]);
});
