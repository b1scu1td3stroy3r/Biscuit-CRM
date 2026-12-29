import { expect, Page, test } from '@playwright/test';
import { addCustomer, agree, tab, watch } from './help';

/** Signed in with a Microsoft account, as far as this browser knows. The server's answers are stand-ins. */
async function signedIn(page: Page, server: { ended: boolean; result: object }) {
  await page.route('https://graph.microsoft.com/**', (r) => r.fulfill({ json: { id: 'a1', displayName: 'Ann Test', mail: 'ann@example.com', userPrincipalName: 'ann@example.com', value: [] } }));
  await page.route('**/api/auth/microsoft/refresh', (r) => (server.ended ? r.fulfill({ status: 401, json: { error: 'x', everywhere: true } }) : r.fulfill({ json: { access_token: 'at', expires_in: 3600 } })));
  await page.route('**/api/auth/everywhere', (r) => { server.ended = !JSON.stringify(server.result).includes('failed'); return r.fulfill({ json: server.result }); });
  await page.addInitScript(() => { if (!localStorage.getItem('e2e')) { localStorage.setItem('e2e', '1'); localStorage.setItem('biscuit_ms_connected', '1'); localStorage.setItem('biscuit_identity', JSON.stringify({ provider: 'microsoft', email: 'ann@example.com', accountId: 'a1', name: 'Ann Test', personal: false, role: 'MD', roleSource: 'job_title' })); } });
  await page.goto('/');
  await agree(page);
  await expect(page.getByRole('navigation', { name: 'Main' }).or(page.getByRole('navigation', { name: 'Screens' }))).toBeVisible();
  if (await page.getByRole('button', { name: 'Simple view' }).count()) await page.getByRole('button', { name: 'Simple view' }).click();
}

test('signing out everywhere says what it did and what’s left to do, then signs out here', async ({ page }) => {
  const faults = watch(page), server = { ended: false, result: { microsoft: 'failed' } as object };
  await signedIn(page, server);
  await tab(page, 'More').click();
  await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: /^Sign out everywhere/ }).click();
  const box = page.getByRole('dialog', { name: 'Sign out everywhere' });
  await expect(box).toContainText('It can’t delete what’s already on a computer');
  await box.getByRole('button', { name: 'Sign out everywhere' }).click();
  await expect(box.getByRole('alert')).toContainText('hasn’t ended');
  await expect(box).not.toContainText('has ended on every computer');
  server.result = { microsoft: 'done' };
  await box.getByRole('button', { name: 'Try again' }).click();
  await expect(box.getByRole('status')).toContainText('has ended on every computer');
  await expect(box.getByRole('link', { name: /HMRC/ })).toHaveAttribute('href', 'https://www.gov.uk/permission-software-tax-information');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await box.getByRole('button', { name: 'Finish' }).click();
  await expect(page.getByRole('button', { name: 'Continue with Microsoft' })).toBeVisible();
  expect(faults).toEqual([]);
});

test('another computer is signed out, told why, and still has its records', async ({ page }) => {
  const server = { ended: false, result: {} };
  await signedIn(page, server);
  await addCustomer(page, 'Marigold Ltd');
  await expect(page.getByText('Marigold Ltd').first()).toBeVisible();
  server.ended = true; // done from somewhere else
  await page.reload();
  await expect(page.getByText('You signed out everywhere, so this computer was signed out too.')).toBeVisible();
  await expect(page.getByText('Marigold Ltd')).toHaveCount(0);
  const kept = await page.evaluate(async () => { const db = await new Promise<IDBDatabase>((ok) => { const r = indexedDB.open('biscuit_crm_db'); r.onsuccess = () => ok(r.result); }); return new Promise<string[]>((ok) => { const r = db.transaction('contacts').objectStore('contacts').getAll(); r.onsuccess = () => ok(r.result.map((c: any) => c.name)); }); });
  expect(kept).toContain('Marigold Ltd');
});
