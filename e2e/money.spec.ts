import { expect, Page, test } from '@playwright/test';
import { bankLineKey } from '../packages/storage/src/postings';
import { ownBusiness, rows, watch } from './help';

/** A customer, what they were invoiced, a bill, some time, and last month's books. */
const seed = (page: Page) => page.evaluate(async () => {
  const done = <T,>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const now = new Date(), last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 10)).toISOString().slice(0, 10);
  for (const d of await indexedDB.databases()) {
    if (!d.name?.startsWith('biscuit_crm_db')) continue;
    const db = await done(indexedDB.open(d.name)), t = db.transaction(['contacts', 'invoices', 'financialTransactions', 'timeEntries', 'journalEntries'], 'readwrite');
    await done(t.objectStore('contacts').put({ id: 60, accountNumber: 'A1', name: 'Pat', company: 'Oak <b>Café</b>', email: '', stage: 'Sales' }));
    await done(t.objectStore('invoices').put({ id: 'inv-1', number: 'NEW-1', contactId: 60, customerName: 'Oak <b>Café</b>', customerEmail: '', issueDate: last, dueDate: last, termsDays: 0, currency: 'GBP', fxRate: 1, status: 'sent', lines: [{ description: 'Kitchen', quantity: 1, unitPrice: 400, vatCode: 'standard' }], payments: [], createdAt: last, updatedAt: last }));
    await done(t.objectStore('financialTransactions').put({ id: 'bill-1', type: 'outgoing', category: 'Supplier Payable', reference: 'B1', counterparty: 'Timber Ltd', invoiceNumber: 'T-77', invoiceDate: last, grossAmount: 840, vatAmount: 140, netAmount: 700, status: 'Pending', paymentMethod: 'Bank Transfer', timestamp: last }));
    await done(t.objectStore('timeEntries').put({ id: 'time-1', employeeName: 'Ann', contactId: 60, date: last, minutes: 600, note: 'Fitting', billable: false, createdAt: last, updatedAt: last }));
    for (const [debitAccount, creditAccount, amount] of [['1200 Bank Current Account', '4000 Sales Revenue', 5000], ['5000 Cost of Sales / Expense', '1200 Bank Current Account', 2000], ['7100 Rent and Rates', '1200 Bank Current Account', 1000]] as const) await done(t.objectStore('journalEntries').add({ entryDate: last, reference: 'X', memo: '', debitAccount, creditAccount, amount }));
    db.close();
  }
});

test('a project’s costs are added up, and a decision is tried out first', async ({ page }) => {
  const faults = watch(page), shot = (n: string) => (process.env.SHOT ? page.screenshot({ path: process.env.SHOT.replace('.png', `${n}.png`), fullPage: true }) : null);
  await ownBusiness(page);
  await seed(page);
  await page.reload();
  await page.getByRole('button', { name: 'Not now' }).click();
  const money = () => page.getByRole('navigation').getByRole('button', { name: 'Money', exact: true }).click();
  await money();
  await page.getByRole('button', { name: /^Project costs/ }).click();
  const list = page.getByRole('region', { name: 'Project costs' });
  await list.getByRole('button', { name: 'Add a project' }).click();
  await list.getByLabel('What’s the project?').fill('Café kitchen');
  await list.getByRole('combobox', { name: 'Customer' }).selectOption({ label: 'Oak <b>Café</b>' });
  await list.getByLabel(/^Agreed price/).fill('1000');
  await list.getByLabel(/^What you expect it to cost/).fill('900');
  await list.getByRole('button', { name: 'Save' }).click();
  const one = page.getByRole('region', { name: 'Café kitchen' });
  // Saved first, then shown as ticked.
  const tick = async (name: RegExp) => { const box = one.getByRole('checkbox', { name }); await box.click(); await expect(box).toBeChecked(); };
  await tick(/NEW-1/);
  await one.getByRole('button', { name: 'Suppliers’ bills' }).click();
  await tick(/T-77/);
  await one.getByRole('button', { name: 'Time', exact: true }).click();
  await tick(/Fitting/);
  // Nobody's said what an hour costs, so it says so instead of calling it nothing.
  await expect(one.getByText('Some costs are missing')).toBeVisible();
  await one.getByRole('button', { name: 'Change', exact: true }).click();
  await one.getByLabel(/^What an hour of work costs you/).fill('25');
  await one.getByRole('button', { name: 'Save' }).click();
  await expect(one.getByText('Some costs are missing')).toHaveCount(0);
  await expect(one.getByText('It’s cost £50.00 more than you expected.')).toBeVisible();
  await expect(one.getByText('£400.00 invoiced, £600.00 to go')).toBeVisible();
  await one.getByLabel('What for').fill('Skip');
  await one.getByLabel(/^Amount, before tax/).fill('100');
  await one.getByRole('button', { name: 'Add the cost' }).click();
  await expect(one.getByText('It’s cost £50.00 more than the price.')).toBeVisible();
  await shot('1');
  expect(await rows(page, 'projectCosts')).toMatchObject([{ name: 'Café kitchen', contactId: 60, price: 1000, rate: 25, parts: { invoice: ['inv-1'], bill: ['bill-1'], time: ['time-1'] }, other: [{ what: 'Skip', amount: 100 }] }]);

  await money();
  await page.getByRole('button', { name: /^What if/ }).click();
  const what = page.getByRole('region', { name: 'What if' });
  await what.getByLabel('New plan').fill('Take on an apprentice');
  await what.getByRole('button', { name: 'Add', exact: true }).click();
  await what.getByRole('combobox', { name: 'What changes?' }).selectOption('person');
  await what.getByLabel(/^Their pay a year/).fill('24000');
  await what.getByLabel(/^What you’d pay on top/).fill('3600');
  await what.getByRole('button', { name: 'Add the change' }).click();
  const answer = what.getByRole('group', { name: 'The answer' });
  await expect(answer).toContainText('You’d be £27,600 worse off over 12 months: a loss of £3,600, instead of a profit of £24,000.');
  await expect(answer).toContainText('The bank would run out in');
  await what.getByRole('combobox', { name: 'What changes?' }).selectOption('price');
  await what.getByRole('button', { name: 'Add the change' }).click();
  await expect(what.getByRole('alert')).toContainText('Say how much');
  await what.getByLabel(/^By how much/).fill('10');
  await what.getByRole('button', { name: 'Add the change' }).click();
  await expect(answer).toContainText('a profit of £2,400');
  await shot('2');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await shot('3');
  expect(faults).toEqual([]);
});

test('in January, last year’s VAT can still be seen and downloaded', async ({ page }) => {
  const faults = watch(page);
  await page.clock.setFixedTime(new Date('2026-12-31T12:00:00Z'));
  await ownBusiness(page);
  await seed(page);
  await page.evaluate(async () => {
    const done = <T,>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    const name = (await indexedDB.databases()).find((d) => d.name?.startsWith('biscuit_crm_db'))!.name!, db = await done(indexedDB.open(name));
    await done(db.transaction('journalEntries', 'readwrite').objectStore('journalEntries').put({ id: 'vat-1', entryDate: '2026-12-31', description: 'Timber', debitAccount: '2201 VAT on Purchases (Input)', creditAccount: '1200 Bank Current Account', amount: 80, vatCode: 'standard' }));
    db.close();
  });
  await page.clock.setFixedTime(new Date('2027-01-01T12:00:00Z'));
  await page.reload();
  await page.getByRole('button', { name: 'Not now' }).click();
  await page.getByRole('navigation').getByRole('button', { name: 'Money', exact: true }).click();
  await page.getByRole('button', { name: /^VAT and HMRC/ }).click();
  const quarter = page.getByRole('combobox', { name: 'VAT quarter' }), box4 = page.getByRole('row', { name: /^Box 4/ });
  await expect(quarter).toHaveValue('2027-Q1');
  await expect(box4).toContainText('£0.00');
  await quarter.selectOption({ label: 'October to December 2026' });
  await expect(box4).toContainText('£80.00');
  await expect(page.getByText(/^VAT for October to December 2026 on/)).toBeVisible();
  const file = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download these figures (CSV)' }).click();
  expect((await file).suggestedFilename()).toMatch(/^VAT_figures_2026-Q4_/);
  // Sending it with other software, and paying. Nothing here offers to send it to HMRC.
  const next = page.getByRole('region', { name: 'Send and pay' });
  await expect(next).toContainText('7 February 2027');
  await expect(next.getByText(/hasn’t finished/)).toHaveCount(0);
  const book = page.waitForEvent('download');
  await next.getByRole('button', { name: 'Download for bridging software' }).click();
  expect((await book).suggestedFilename()).toBe('VAT_return_2026-Q4.xlsx');
  await expect(next.getByRole('link', { name: 'Find software on GOV.UK' })).toHaveAttribute('href', /^https:\/\/www\.gov\.uk\//);
  await expect(page.getByRole('button', { name: /Connect to HMRC|Submit VAT return/ })).toHaveCount(0);
  await quarter.selectOption({ label: 'January to March 2027' });
  await expect(next).toContainText('This quarter hasn’t finished');
  await quarter.selectOption({ label: 'October to December 2026' });
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', 'vat.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  expect(faults).toEqual([]);
});

test('an invoice whose money was recorded as a sale is spotted, and put right', async ({ page }) => {
  const faults = watch(page), line = { id: 7, date: '2026-12-10', description: 'OAK CAFE FASTER PAYMENT', type: 'CREDIT', amount: 200, status: 'MATCHED', matchedTo: { kind: 'posted', label: 'Posted without a document' } };
  const source = `bank:${bankLineKey(line)}`;
  await ownBusiness(page);
  await page.evaluate(async ({ line, source }) => {
    const done = <T,>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    const name = (await indexedDB.databases()).find((d) => d.name?.startsWith('biscuit_crm_db'))!.name!, db = await done(indexedDB.open(name)), t = db.transaction(['invoices', 'bankLines', 'journalEntries'], 'readwrite');
    await done(t.objectStore('invoices').put({ id: 'inv-9', number: 'NEW-9', customerName: 'Oak Café', customerEmail: '', issueDate: '2026-12-01', dueDate: '2026-12-15', termsDays: 14, currency: 'GBP', fxRate: 1, status: 'sent', lines: [{ description: 'Sign', quantity: 1, unitPrice: 200, vatCode: 'outside_scope' }], payments: [], reminders: [], createdAt: '2026-12-01', updatedAt: '2026-12-01' }));
    await done(t.objectStore('bankLines').put(line));
    await done(t.objectStore('journalEntries').put({ entryDate: '2026-12-01', reference: 'NEW-9', memo: 'Invoice', debitAccount: '1100 Trade Debtors', creditAccount: '4000 Sales Revenue', amount: 200, vatCode: 'outside_scope', source: 'issue:inv-9', posting: 'p-issue', line: 0, createdAt: '2026-12-01' }));
    await done(t.objectStore('journalEntries').put({ entryDate: line.date, reference: 'BANK-1', memo: line.description, debitAccount: '1200 Bank Current Account', creditAccount: '4000 Sales Revenue', amount: 200, vatCode: 'outside_scope', source, posting: 'p-bank', line: 0, reconciled: true, createdAt: line.date }));
    db.close();
  }, { line, source });
  await page.reload();
  await page.getByRole('button', { name: 'Not now' }).click();
  await page.getByRole('navigation').getByRole('button', { name: 'Money', exact: true }).click();
  const box = page.getByRole('region', { name: 'Not in the books yet' });
  await expect(box).toContainText('An invoice may have been paid already.');
  await expect(box).toContainText('NEW-9, Oak Café');
  if (process.env.SHOT) await box.screenshot({ path: process.env.SHOT.replace('.png', 'paid.png') });
  await box.getByRole('button', { name: 'Same money: mark NEW-9 as paid' }).click();
  await expect(box.getByRole('status')).toContainText('NEW-9 is marked as paid on 10 December 2026');
  expect((await rows(page, 'invoices'))[0]).toMatchObject({ status: 'paid', payments: [{ amount: 200, date: '2026-12-10' }] });
  expect((await rows(page, 'bankLines'))[0].matchedTo).toMatchObject({ kind: 'invoice', id: 'inv-9' });
  expect(faults).toEqual([]);
});
