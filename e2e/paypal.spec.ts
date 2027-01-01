import { expect, Page, test } from '@playwright/test';
import { ownBusiness, rows, sample, tab, watch } from './help';

const PAGE = 'https://www.sandbox.paypal.com/invoice/p/#TEST', ID = 'INV2-AAAA-BBBB-CCCC-DDDD';
const seed = (page: Page) => page.evaluate(async () => {
  const done = <T,>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const day = new Date().toISOString().slice(0, 10);
  for (const d of await indexedDB.databases()) {
    if (!d.name?.startsWith('biscuit_crm_db')) continue;
    const db = await done(indexedDB.open(d.name)), t = db.transaction(['contacts', 'invoices'], 'readwrite');
    await done(t.objectStore('contacts').put({ id: 60, accountNumber: 'A1', name: 'Pat', company: 'Oak Café', email: 'pat@oak.example', stage: 'Sales' }));
    // No list of reminders, as if it was damaged: the screen has to open all the same.
    await done(t.objectStore('invoices').put({ id: 'inv-00001', number: 'INV-0001', contactId: 60, customerName: 'Oak Café', customerEmail: 'pat@oak.example', issueDate: day, dueDate: day, termsDays: 0, currency: 'GBP', fxRate: 1, status: 'sent', lines: [{ description: 'Kitchen', quantity: 1, unitPrice: 100, vatCode: 'standard' }], payments: [], createdAt: day, updatedAt: day }));
    db.close();
  }
});

// With a stand-in for PayPal, because there are no keys here.
test('an invoice is paid with PayPal: connected, sent, paid and recorded once', async ({ page, context }) => {
  const faults = watch(page), shot = (n: string) => (process.env.SHOT ? page.screenshot({ path: `${process.env.SHOT}${n}.png` }) : null);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  let connected = false, paid = false; const asked: any[] = [];
  await page.route('**/api/paypal/connection', (r) => { if (r.request().method() === 'POST') { asked.push(r.request().postDataJSON()); connected = true; } return r.fulfill({ json: connected ? { connected, mode: 'sandbox', idEnding: 'id42' } : { connected } }); });
  await page.route('**/api/paypal/link', (r) => { const b = r.request().postDataJSON(); asked.push(b); return r.fulfill({ json: b.check ? { links: [{ id: ID, payments: paid ? [{ id: '3HX12345AB678901C', amount: 120, date: new Date().toISOString().slice(0, 10) }] : [] }] } : { id: ID, url: PAGE, currency: 'GBP' } }); });
  await ownBusiness(page);
  await seed(page);
  await page.reload();
  await page.getByRole('button', { name: 'Not now' }).click();
  // Nobody who hasn't connected it costs a request.
  await tab(page, 'Invoices').click();
  await expect(page.getByText('INV-0001').first()).toBeVisible();
  await expect(page.getByRole('button', { name: /PayPal link/ })).toHaveCount(0);
  expect(asked).toEqual([]);

  await page.getByRole('button', { name: 'Ways to pay' }).click();
  const box = page.getByRole('dialog', { name: 'Ways customers can pay' });
  await shot('connect');
  await box.getByLabel('Client ID').fill('A'.repeat(40)); await box.getByLabel('PayPal secret').fill('E'.repeat(40)); await box.getByRole('checkbox', { name: /sandbox app/ }).check();
  await box.getByRole('button', { name: 'Connect PayPal' }).click();
  await expect(box.getByText('Your PayPal account is connected')).toBeVisible();
  expect(asked).toEqual([{ clientId: 'A'.repeat(40), secret: 'E'.repeat(40), mode: 'sandbox' }]);
  await box.getByRole('button', { name: 'Close', exact: true }).click();

  await page.getByRole('button', { name: 'PayPal link for INV-0001' }).click();
  await expect(page.getByText('The PayPal link for INV-0001 is copied.')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(PAGE);
  await shot('invoice');
  paid = true;
  await page.getByRole('button', { name: 'Check payments' }).click();
  await expect(page.getByText('Paid with PayPal: INV-0001')).toBeVisible();
  await page.getByRole('button', { name: 'Check payments' }).click();
  expect((await rows(page, 'invoices'))[0]).toMatchObject({ status: 'paid', payments: [{ id: 'paypal-3HX12345AB678901C', amount: 120, method: 'PayPal (link)' }], paypalLink: { closed: true } });
  expect((await rows(page, 'journalEntries')).filter((e) => e.debitAccount === '1240 PayPal Balance').map((e) => e.amount)).toEqual([120]);
  expect(faults).toEqual([]);
});

test('it can be installed from the browser', async ({ page, request }) => {
  await page.goto('/');
  const link = page.locator('link[rel="manifest"]');
  await expect(link).toHaveCount(1);
  const m = await (await request.get((await link.getAttribute('href'))!)).json();
  expect(m).toMatchObject({ name: 'Biscuit CRM', display: 'standalone', start_url: '/' });
  for (const i of m.icons) { const r = await request.get(i.src); expect([i.src, r.status(), r.headers()['content-type']]).toEqual([i.src, 200, 'image/png']); }
  const cdp = await page.context().newCDPSession(page);
  expect((await cdp.send('Page.getAppManifest')).errors).toEqual([]);
  expect((await cdp.send('Page.getInstallabilityErrors')).installabilityErrors.filter((e) => e.errorId !== 'in-incognito')).toEqual([]);
});

test('on a phone, the invoices are in reach', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await sample(page);
  await tab(page, 'Invoices').click();
  await expect(page.getByText('Owed to you')).toBeVisible();
  await expect(page.getByText('61–90 days', { exact: true })).toBeHidden();
  await tab(page, 'Quotes').click();
  // One row of suggestions to swipe, and the page itself doesn't slide sideways.
  const tries = page.getByRole('list', { name: 'Try one of these' });
  expect((await tries.boundingBox())!.height).toBeLessThan(60);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  if (process.env.SHOT) for (const t of ['Invoices', 'Quotes', 'Money']) { await tab(page, t).click(); await page.waitForTimeout(700); await page.screenshot({ path: `${process.env.SHOT}after-${t}.png` }); }
});
