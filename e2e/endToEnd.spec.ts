import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { addCustomer, ownBusiness, tab, watch } from './help';

// Faults found by an end-to-end test on 30 December 2026.
const put = (page: any, table: string, row: any) => page.evaluate(async ([t, r]: any) => {
  const done = <T,>(q: IDBRequest<T>) => new Promise<T>((ok, no) => { q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
  const db = await done(indexedDB.open((await indexedDB.databases()).find((d) => d.name!.startsWith('biscuit_crm_db'))!.name!));
  await done(db.transaction(t, 'readwrite').objectStore(t).put(r)); db.close();
}, [table, row]);
const today = () => new Date().toISOString().slice(0, 10);

test('money below zero has its minus in front of the pound sign', async ({ page }) => {
  const faults = watch(page);
  await ownBusiness(page);
  const bill = { entryDate: today(), reference: 'S-1', memo: 'Bill', reconciled: false, createdAt: new Date().toISOString(), vatCode: 'standard', vatRate: 20, grossAmount: 120, creditAccount: '2100 Trade Creditors' };
  await put(page, 'journalEntries', { ...bill, id: 1, debitAccount: '5000 Cost of Sales / Expense', amount: 100 });
  await put(page, 'journalEntries', { ...bill, id: 2, debitAccount: '2201 VAT on Purchases (Input)', amount: 20 });
  await page.reload();
  await page.getByRole('button', { name: 'Not now' }).click({ timeout: 5000 }).catch(() => {}); // the offer of a passcode, if it's made
  await tab(page, 'More').click();
  await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: /^Full accounts/ }).click();
  const groups = page.getByRole('navigation', { name: 'Finance' });
  await groups.getByRole('button', { name: 'Books and tax' }).click();
  await groups.getByRole('button', { name: 'Tax & HMRC' }).click();
  await expect(page.getByText('-£20.00', { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/£-/)).toHaveCount(0);
  expect(faults).toEqual([]);
});

test('restoring a backup says that automations are now off', async ({ page }) => {
  const said: string[] = [];
  page.on('dialog', (d) => { said.push(d.message()); void d.accept(); });
  await ownBusiness(page);
  await addCustomer(page, 'Kept Customer', 'kept@example.com');
  await put(page, 'automations', { id: 'a1', name: 'Thank them', enabled: true, trigger: { kind: 'customer_added' }, steps: [], review: true, seen: [], held: [], createdAt: '2026-12-30T09:00:00Z', updatedAt: '2026-12-30T09:00:00Z' });
  await page.getByRole('button', { name: /^Backups/ }).click();
  const box = page.getByRole('dialog', { name: 'Backups and restore' });
  const [file] = await Promise.all([page.waitForEvent('download'), box.getByRole('button', { name: /download/i }).last().click()]);
  await page.getByRole('button', { name: /^Backups/ }).click(); // it closes once the file's saved
  await Promise.all([page.waitForEvent('load'), page.getByLabel('Backup file').setInputFiles({ name: file.suggestedFilename(), mimeType: 'application/json', buffer: readFileSync(await file.path()) })]);
  expect(said.at(-1)).toMatch(/^Restored \d+ records/);
  expect(said.at(-1)).toContain('Automations and messages to other apps are switched off');
});

test('every screen says so when the shared folder needs permission again', async ({ page }) => {
  await ownBusiness(page);
  // Chrome's private folder stands in for a shared drive, and has no permission to lose, so that part's pretend.
  await page.addInitScript(() => { (FileSystemHandle.prototype as any).queryPermission = async () => localStorage.getItem('e2e_folder') || 'granted'; });
  const folder = async (state: string) => {
    await page.evaluate((s) => localStorage.setItem('e2e_folder', s), state);
    await page.reload();
    await page.getByRole('button', { name: 'Not now' }).click({ timeout: 5000 }).catch(() => {});
  };
  await page.evaluate(async () => {
    const done = <T,>(q: IDBRequest<T>) => new Promise<T>((ok, no) => { q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
    const db = await done(indexedDB.open((await indexedDB.databases()).find((d) => d.name!.startsWith('biscuit_crm_db'))!.name!));
    const value = await (await navigator.storage.getDirectory()).getDirectoryHandle('Shared drive', { create: true });
    await done(db.transaction('settings', 'readwrite').objectStore('settings').put({ key: 'biscuit_team_folder', value })); db.close();
    localStorage.setItem('biscuit_team_sync', JSON.stringify({ enabled: true, provider: 'folder', spaceId: 'co', spaceName: 'Company', actor: 'Robin Test' }));
  });
  await folder('prompt');
  const notice = page.getByRole('alert').filter({ hasText: 'aren’t getting each other’s changes' });
  await expect(notice).toContainText('Allow access again', { timeout: 30_000 });
  await notice.getByRole('button', { name: 'Team sync' }).click();
  await expect(page.getByRole('button', { name: 'Allow access again' }).first()).toBeVisible();
});
