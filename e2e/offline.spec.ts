import { expect, Page, test } from '@playwright/test';
import { addCustomer, ownBusiness, rows, tab } from './help';

test.use({ serviceWorkers: 'allow' });

/** A whole copy's been saved, and it's being looked after. */
const ready = (page: Page) => expect.poll(() => page.evaluate(async () => {
  if (!navigator.serviceWorker.controller) return 'nobody’s looking after it';
  for (const n of await caches.keys()) if (n.startsWith('biscuit-offline-') && (await (await caches.open(n)).match('/__ready'))) return 'ready';
  return 'nothing saved';
}), { timeout: 40_000 }).toBe('ready');
const backups = (page: Page) => page.getByRole('button', { name: /^Backups/ }).first().click();

test('Biscuit opens with no connection, and what’s done is still there afterwards', async ({ page, context }) => {
  await ownBusiness(page);
  await addCustomer(page, 'Before Cut');
  await ready(page);
  const broken: string[] = [];
  page.on('pageerror', (e) => broken.push(e.message));
  await context.setOffline(true);

  // A new tab, as if the computer had just been switched on.
  const again = await context.newPage();
  again.on('pageerror', (e) => broken.push(e.message));
  await page.close();
  await again.goto('/');
  await again.getByRole('button', { name: 'Not now' }).click();
  await expect(again.getByText('Offline: changes saved here')).toBeVisible();
  // It can't look for a backup to restore, and mustn't look as if there is one.
  await expect(again.getByRole('button', { name: 'Backups: not yet', exact: true })).toBeVisible();
  await tab(again, 'Customers').click();
  await expect(again.getByText('Before Cut').first()).toBeVisible();
  await addCustomer(again, 'During Cut');
  await expect.poll(async () => (await rows(again, 'contacts')).map((c) => c.name).sort().join()).toBe('Before Cut,During Cut');
  // Every screen, most of which hadn't been opened when it was saved.
  for (const name of ['Quotes', 'Invoices', 'Tasks']) { await tab(again, name).click(); await expect(again.getByText('Something went wrong on this screen')).toHaveCount(0); }
  if (process.env.SHOT) await again.screenshot({ path: process.env.SHOT, fullPage: true });
  await again.reload();
  await tab(again, 'Customers').click();
  await expect(again.getByText('During Cut').first()).toBeVisible();
  expect(broken).toEqual([]);

  await context.setOffline(false);
  await again.reload();
  await expect(again.getByText('Offline: changes saved here')).toHaveCount(0);
  await tab(again, 'Customers').click();
  await expect(again.getByText('During Cut').first()).toBeVisible();
});

test('it can be turned off, and then nothing’s left behind', async ({ page, context }) => {
  await ownBusiness(page);
  await ready(page);
  await backups(page);
  const card = page.getByRole('region', { name: 'Opening with no connection' });
  await expect(card.getByRole('status')).toContainText(/^Ready\. Saved on/);
  if (process.env.SHOT) await card.screenshot({ path: process.env.SHOT.replace('.png', '2.png') });
  await card.getByRole('button', { name: 'Turn it off' }).click();
  await expect(card.getByRole('status')).toHaveText('Turned off on this device.');
  expect(await page.evaluate(async () => [(await caches.keys()).length, (await navigator.serviceWorker.getRegistrations()).length])).toEqual([0, 0]);
  await context.setOffline(true);
  await expect(page.reload()).rejects.toThrow(/ERR_INTERNET_DISCONNECTED/);
  await context.setOffline(false);
  await page.goto('/');
  await backups(page);
  await card.getByRole('button', { name: 'Turn it on' }).click();
  await expect(card.getByRole('status')).toContainText(/^Ready/);
});

test('somebody who’s only reading about it saves nothing', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Look around with sample data' })).toBeVisible();
  await page.getByRole('button', { name: 'Look around with sample data' }).click();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await page.waitForTimeout(10_000);
  expect(await page.evaluate(async () => [(await caches.keys()).length, (await navigator.serviceWorker.getRegistrations()).length])).toEqual([0, 0]);
});
