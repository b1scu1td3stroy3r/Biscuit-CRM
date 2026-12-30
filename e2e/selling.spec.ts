import { expect, Page, test } from '@playwright/test';
import { ownBusiness, rows, watch } from './help';

/** Somebody who sells, their customer, and what that customer's bought, as if from earlier months. */
const seed = (page: Page) => page.evaluate(async () => {
  const done = <T,>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const now = new Date(), day = (ago: number) => new Date(now.getTime() - ago * 86_400_000).toISOString().slice(0, 10), last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 10)).toISOString().slice(0, 10);
  for (const d of await indexedDB.databases()) {
    if (!d.name?.startsWith('biscuit_crm_db')) continue;
    const db = await done(indexedDB.open(d.name)), t = db.transaction(['employees', 'contacts', 'invoices'], 'readwrite');
    await done(t.objectStore('employees').put({ id: 50, name: 'Ann Seller', role: 'Sales', department: 'Sales', tier: 'Staff', status: 'Active', xp: 0, level: 1, dealsClosed: 0, handoverActive: false }));
    await done(t.objectStore('contacts').put({ id: 60, accountNumber: 'A1', name: 'Pat', company: 'Quiet <b>Café</b>', email: '', stage: 'Sales', accountManager: 'Ann Seller', ownerId: 50 }));
    const inv = (id: string, issueDate: string, net: number, payments: object[]) => ({ id, number: id, contactId: 60, customerName: 'Quiet <b>Café</b>', customerEmail: '', issueDate, dueDate: issueDate, termsDays: 0, currency: 'GBP', fxRate: 1, lines: [{ description: 'x', quantity: 1, unitPrice: net, vatCode: 'standard' }], status: 'paid', payments, reminders: [], createdAt: issueDate, updatedAt: issueDate });
    const pay = (date: string, amount: number) => [{ id: `p${date}`, date, amount, amountGBP: amount, method: 'Bank Transfer' }];
    for (const [id, ago] of [['OLD-1', 400], ['OLD-2', 370], ['OLD-3', 340]] as const) await done(t.objectStore('invoices').put(inv(id, day(ago), 100, pay(day(ago), 120))));
    await done(t.objectStore('invoices').put({ ...inv('NEW-1', last, 1000, pay(last, 1200)), id: 'rec-new', number: 'NEW-1' }));
    db.close();
  }
  return last.slice(0, 7);
});

test('commission is worked out, agreed and given to payroll, and a quiet customer is pointed out', async ({ page }) => {
  const faults = watch(page);
  await ownBusiness(page);
  const month = await seed(page);
  await page.reload();
  // Biscuit offers a passcode to anyone with records who signs in with just a name.
  await page.getByRole('button', { name: 'Not now' }).click();
  // Two people on the team, so it opens in the full view.
  const screens = page.getByRole('navigation', { name: 'Screens' });
  await screens.getByRole('button', { name: 'Quotes', exact: true }).click();
  const quiet = page.getByRole('region', { name: 'Customers who might leave' });
  await expect(quiet.getByText(/months since they last bought/)).toBeVisible();
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true });
  await quiet.getByRole('button', { name: /^I’ve been in touch with/ }).click();
  await quiet.getByLabel(/^How did it go/).fill('Shut for a refit, back in March');
  await quiet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(quiet.getByText(/is off this list for 30 days/)).toBeVisible();

  await screens.getByRole('button', { name: /^Management/ }).click();
  await page.getByRole('tab', { name: 'Commission' }).click();
  const desk = page.getByRole('region', { name: 'Commission' });
  await desk.getByRole('button', { name: 'Set somebody’s commission' }).click();
  await desk.getByRole('combobox', { name: 'Who' }).selectOption({ label: 'Ann Seller' });
  await desk.getByLabel('Per cent of their sales, before VAT').fill('5');
  await desk.getByLabel('Counts from').fill(`${month}-01`);
  await desk.getByRole('checkbox', { name: /^Repeat invoices/ }).check();
  await desk.getByRole('button', { name: 'Save', exact: true }).click();
  const ann = desk.getByRole('article', { name: 'Ann Seller' });
  await expect(ann.getByText('£50.00', { exact: true })).toBeVisible();
  await ann.getByRole('button', { name: 'Change the amount' }).click();
  await ann.getByLabel(/^Add or take off/).fill('-10');
  await ann.getByRole('button', { name: /^Agree/ }).click();
  await expect(desk.getByRole('alert')).toContainText('Say why');
  await ann.getByLabel('Why').fill('Paid twice in October');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '2.png'), fullPage: true });
  await ann.getByRole('button', { name: /^Agree/ }).click();
  await expect(ann.getByText('£40.00', { exact: true })).toBeVisible();
  await ann.getByRole('button', { name: 'I’ve given it to payroll' }).click();
  await expect(ann.getByRole('button', { name: 'Undo' })).toHaveCount(0);
  expect((await rows(page, 'commission')).find((r) => r.kind === 'statement')).toMatchObject({ month, pay: 40, adjust: -10, sales: 1000, employeeId: 50 });
  expect(faults).toEqual([]);
});
