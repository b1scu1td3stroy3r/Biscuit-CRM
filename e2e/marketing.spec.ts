import { expect, Page, test } from '@playwright/test';
import { ownBusiness, rows, watch } from './help';

/** A customer who came through a partner two months ago and has paid, and a form that's live. */
const seed = (page: Page) => page.evaluate(async () => {
  const done = <T,>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const now = new Date(), last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 10)).toISOString().slice(0, 10), at = now.toISOString();
  for (const d of await indexedDB.databases()) {
    if (!d.name?.startsWith('biscuit_crm_db')) continue;
    const db = await done(indexedDB.open(d.name)), t = db.transaction(['contacts', 'invoices', 'partners', 'webForms', 'employees'], 'readwrite');
    await done(t.objectStore('employees').put({ id: 50, name: 'Ann Fitter', role: 'Fitter', department: 'Operations', tier: 'Staff', status: 'Active', xp: 0, level: 1, dealsClosed: 0, handoverActive: false }));
    await done(t.objectStore('partners').put({ id: 'jo', name: 'Jo <b>Kitchens</b>', code: 'jo-kitchens', rate: 10, months: 12, createdAt: at, updatedAt: at }));
    await done(t.objectStore('contacts').put({ id: 90, accountNumber: 'A90', name: 'Harbour Café', email: 'hi@example.com', phone: '', stage: 'Won', value: 0, partnerId: 'jo', partnerOn: last, createdAt: at, updatedAt: at, synced: true }));
    await done(t.objectStore('invoices').put({ id: 'i1', number: 'INV-1', contactId: 90, customerName: 'Harbour Café', issueDate: last, dueDate: last, status: 'paid', currency: 'GBP', fxRate: 1, lines: [{ description: 'Work', quantity: 1, unitPrice: 1000, vatCode: 'standard' }], payments: [{ id: 'p', date: last, amount: 1200, amountGBP: 1200, method: 'Bank Transfer' }], createdAt: at, updatedAt: at }));
    await done(t.objectStore('webForms').put({ id: 'f1', name: 'Quote form', title: 'Hi', intro: '', points: [], fields: [], button: 'Send', thanks: 'Ta', marketing: '', business: 'Oak', colour: '#1f2937', url: 'https://relay.example/f/f1', leadSource: 'Website', createdAt: at, updatedAt: at, publishedAt: at }));
    db.close();
  }
});

test('a quiz, a calculator, a partner’s share, and points and levels', async ({ page }) => {
  const faults = watch(page), shot = (n: string) => (process.env.SHOT ? page.screenshot({ path: process.env.SHOT.replace('.png', `${n}.png`), fullPage: true }) : null);
  await ownBusiness(page);
  await seed(page);
  await page.reload();
  await page.getByRole('button', { name: 'Not now' }).click();
  const screens = page.getByRole('navigation', { name: 'Screens' });
  const marketing = async () => { await page.getByRole('button', { name: 'Tools & Analytics' }).click(); await page.getByRole('button', { name: 'Marketing & Campaigns' }).click(); };
  await marketing();
  const go = (name: string) => page.getByRole('button', { name, exact: true }).click();

  await go('Website forms');
  await go('New quiz');
  const quiz = page.getByRole('region', { name: 'Quiz' }), tryIt = quiz.getByRole('group', { name: 'Try it' });
  await tryIt.getByLabel('How old is your boiler?').selectOption('Over 10 years');
  await tryIt.getByLabel('When was it last serviced?').selectOption('In the last year');
  await expect(tryIt.getByRole('status')).toContainText('It sounds fine');
  await quiz.getByLabel('Points for Over 10 years, in How old is your boiler?').fill('3');
  await expect(tryIt.getByRole('status')).toContainText('It’s worth a look');
  await quiz.scrollIntoViewIfNeeded(); if (process.env.SHOT) await quiz.screenshot({ path: '/tmp/mquiz.png' });
  await page.getByRole('button', { name: 'Save, not live yet' }).click();

  await go('New calculator');
  const calc = page.getByRole('region', { name: 'Calculator' }), guess = calc.getByRole('group', { name: 'Try it' });
  await guess.getByLabel('How many square metres?').fill('ten');
  await guess.getByLabel('Which finish?').selectOption('Better');
  await expect(guess.getByRole('status')).toContainText('Type a number');
  await guess.getByLabel('How many square metres?').fill('10');
  await expect(guess.getByRole('status')).toContainText('£540 to £660');
  if (process.env.SHOT) await calc.screenshot({ path: '/tmp/mcalc.png' });
  await page.getByRole('button', { name: 'Save, not live yet' }).click();
  await expect.poll(async () => (await rows(page, 'webForms')).map((f) => f.result?.kind ?? '-').sort().join()).toBe('-,calc,quiz');

  await go('Partners');
  const jo = page.getByRole('article', { name: /^Jo/ });
  await jo.getByRole('button', { name: 'Agree £100.00' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Agreed: £100.00' })).toBeVisible();
  await jo.getByRole('button', { name: 'Their links' }).click();
  await expect(jo.getByText('https://relay.example/f/f1?from=p-jo-kitchens')).toBeVisible();
  await shot('partners');
  await jo.getByRole('button', { name: 'They’ve been paid' }).click();
  await expect(jo.getByText(/£100.00\s*paid /)).toBeVisible();
  expect(await rows(page, 'partnerPay')).toMatchObject([{ sales: 1000, due: 100, agreedBy: 'Robin Test' }]);

  await screens.getByRole('button', { name: /^Management/ }).click();
  await page.getByRole('tab', { name: 'Business set-up' }).click();
  const scheme = page.getByRole('region', { name: 'Loyalty scheme' });
  await scheme.getByRole('checkbox', { name: /^Loyalty: rewards/ }).check();
  await scheme.getByLabel('Points to spend').check();
  await scheme.getByRole('textbox', { name: 'Reward 1' }).fill('Free coffee');
  await scheme.getByRole('button', { name: 'Add a level' }).click();
  await scheme.getByRole('textbox', { name: 'Level 1' }).fill('Gold');
  await scheme.getByLabel(/^From, before VAT/).fill('800');
  if (process.env.SHOT) await scheme.screenshot({ path: '/tmp/msetup.png' });
  await scheme.getByLabel('Counting from').fill('2020-01-01');
  await page.getByRole('button', { name: 'Save set-up' }).click();
  await expect(page.getByText(/^Saved\. New quotes/)).toBeVisible();

  await marketing();
  await go('Loyalty');
  await expect(page.getByText('Gold', { exact: true })).toBeVisible();
  await page.getByLabel(/^Reward for Harbour/).selectOption({ label: 'Free coffee, 100' });
  await go('Spend 100');
  await expect(page.getByText('900', { exact: true })).toBeVisible();
  await shot('points');
  await page.getByRole('button', { name: /^Undo Free coffee/ }).click();
  await expect(page.getByText('1,000', { exact: true })).toBeVisible();
  // The preview has no scripts, and the test recorder tries to put one in.
  expect(faults.filter((f) => !f.includes('about:srcdoc'))).toEqual([]);
});
