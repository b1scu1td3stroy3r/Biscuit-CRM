import { expect, test } from '@playwright/test';
import { rows, sample, tab } from './help';

test('during a worrying call, it says who the number belongs to', async ({ page }) => {
  await sample(page);
  await tab(page, 'More').click();
  await page.getByRole('button', { name: /^Scam check/ }).click();
  await page.getByRole('button', { name: 'Something feels off' }).click();
  const box = page.getByRole('dialog', { name: 'Does this call feel wrong?' }), number = box.getByLabel(/What number are they ringing from/);
  await number.fill('07700 900999');
  await expect(box.getByText('That number isn’t on any of your customers.')).toBeVisible();
  const known = await page.evaluate(async () => {
    const done = <T,>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    for (const d of await indexedDB.databases()) { if (!d.name?.startsWith('biscuit_crm_db')) continue; const db = await done(indexedDB.open(d.name)); const all: any[] = await done(db.transaction('contacts').objectStore('contacts').getAll()); db.close(); const c = all.find((x) => x.phone && x.phone.replace(/\D/g, '').length >= 10); if (c) return { phone: c.phone, who: c.company || c.name }; }
  });
  await number.fill(known!.phone);
  await expect(box.getByText('The number matches')).toContainText(known!.who);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}scam.png` });
});

test('hanging up on a scammer logs the call, and doesn’t set a task to send them a quote', async ({ page }) => {
  await sample(page);
  await tab(page, 'More').click();
  await page.getByRole('button', { name: /^Calls/ }).click();
  const before = (await rows(page, 'tasks')).length, calls = (await rows(page, 'callLogs')).length;
  await page.getByRole('button', { name: 'Log incoming' }).first().click();
  await page.getByRole('button', { name: 'Something feels off' }).click();
  const box = page.getByRole('dialog', { name: 'Does this call feel wrong?' });
  await expect(box.getByText('On the phone:')).toBeVisible();
  await expect(box.getByRole('button', { name: 'I’ve hung up' })).toHaveCount(0);
  await box.getByLabel('Asked for a code, PIN or password?').check();
  await expect(box.getByText('Hang up on your phone now')).toBeVisible();
  await box.getByRole('button', { name: 'I’ve hung up' }).click();
  await expect(box).toHaveCount(0);
  await expect.poll(async () => (await rows(page, 'callLogs')).length).toBe(calls + 1);
  expect((await rows(page, 'callLogs')).at(-1).outcome).toBe('Scam Call');
  // The report outlasts the call. The number is a customer's, so it isn't one to send to 7726.
  const report = page.getByRole('dialog', { name: 'Report the call' });
  await expect(report.getByText('it may be being faked', { exact: false })).toBeVisible();
  await expect(report.getByRole('button', { name: 'Copy the text' })).toHaveCount(0);
  await expect(report.getByText('Ring your bank first')).toHaveCount(0);
  await report.getByLabel('Money, or bank or card details').check();
  await expect(report.getByText('Ring your bank first')).toBeVisible();
  await report.getByLabel('Who did they say they were?').fill('our bank');
  await expect(report.getByLabel('Your report')).toHaveValue(/said they were: our bank[\s\S]*Asked for a code, PIN or password[\s\S]*What they got: money/);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}report.png` });
  await report.getByRole('button', { name: 'Close' }).click();
  await expect(report).toHaveCount(0);
  expect((await rows(page, 'callLogs')).at(-1).notes).toBe('Felt like a scam, so I hung up.');
  await expect(page.getByRole('button', { name: 'End call and log it' })).toHaveCount(0);
  expect((await rows(page, 'tasks')).length).toBe(before);
});

test('during a call, a quote and an invoice can be started without losing the call or its notes', async ({ page }) => {
  await sample(page);
  const calls = async () => { await tab(page, 'More').click(); await page.getByRole('button', { name: /^Calls/ }).click(); };
  await calls();
  await page.getByRole('button', { name: 'Log incoming' }).first().click();
  const does = page.getByRole('group', { name: /^Do something for/ }), bar = page.getByRole('region', { name: 'Your call' });
  await expect(page.getByText('Inbound call', { exact: true })).toBeInViewport();
  await page.getByLabel('Notes', { exact: true }).fill('Wants two signs');
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}call.png` });
  await does.getByRole('button', { name: 'New quote' }).click();
  await expect(bar).toContainText('On a call with');
  if (process.env.SHOT) { await page.waitForTimeout(800); await page.screenshot({ path: `${process.env.SHOT}call-quote.png` }); }
  await page.keyboard.press('Escape');
  await bar.getByRole('button', { name: 'Back to the call' }).click();
  await expect(page.getByLabel('Notes', { exact: true })).toHaveValue('Wants two signs');
  await does.getByRole('button', { name: 'New invoice' }).click();
  await expect(page.getByRole('dialog').last()).toContainText(/invoice/i);
  if (process.env.SHOT) { await page.waitForTimeout(800); await page.screenshot({ path: `${process.env.SHOT}call-invoice.png` }); }
  await page.keyboard.press('Escape');
  await bar.getByRole('button', { name: 'Back to the call' }).click();
  await does.getByRole('button', { name: 'Take a payment' }).click();
  await expect(bar).toBeVisible();
  // Only the caller's, so the wrong customer isn't charged.
  const caller = (await bar.locator('b').textContent())!, who = page.getByRole('table').getByRole('rowheader');
  await expect(page.getByText(`Only what ${caller} owes`)).toBeVisible();
  expect(new Set(await who.allTextContents())).toEqual(new Set([caller]));
  if (process.env.SHOT) { await page.waitForTimeout(800); await page.screenshot({ path: `${process.env.SHOT}call-pay.png` }); }
  await page.getByRole('button', { name: 'Show everyone' }).click();
  await expect.poll(async () => new Set(await who.allTextContents()).size).toBeGreaterThan(1);
  await bar.getByRole('button', { name: 'Back to the call' }).click();
  await page.getByRole('button', { name: 'End call and log it' }).click();
  await expect.poll(async () => (await rows(page, 'callLogs')).at(-1).notes).toBe('Wants two signs');
  await expect(bar).toHaveCount(0);
});

test('refreshing the page during a call keeps the call and its notes', async ({ page }) => {
  await sample(page);
  await tab(page, 'More').click();
  await page.getByRole('button', { name: /^Calls/ }).click();
  await page.getByRole('button', { name: 'Log incoming' }).first().click();
  await page.getByLabel('Notes', { exact: true }).fill('Wants two signs');
  await page.reload();
  const bar = page.getByRole('region', { name: 'Your call' });
  await expect(bar).toContainText('On a call with');
  await bar.getByRole('button', { name: 'Back to the call' }).click();
  await expect(page.getByLabel('Notes', { exact: true })).toHaveValue('Wants two signs');
  await page.getByRole('button', { name: 'End call and log it' }).click();
  await expect.poll(async () => (await rows(page, 'callLogs')).at(-1).notes).toBe('Wants two signs');
  await expect(page.getByText(/^Call with .* logged/)).toBeVisible(); // not hidden by what was said after the refresh
  await page.reload();
  await expect(tab(page, 'More')).toBeVisible();
  await expect(bar).toHaveCount(0);
});
