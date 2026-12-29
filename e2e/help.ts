import { expect, Page } from '@playwright/test';

/** Faults a person might not see: scripts that failed, and anything the security policy blocked. */
export function watch(page: Page) {
  const found: string[] = [];
  page.on('pageerror', (e) => found.push(`script: ${e.message}`));
  page.on('console', (m) => {
    const t = m.text();
    if (m.type() === 'error' && !/^Failed to load resource/.test(t)) found.push(`console: ${t.slice(0, 400)}`);
  });
  return found;
}

export async function sample(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Look around with sample data' }).click();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await expect(page.getByText('Harbour Café').first()).toBeVisible();
}

/** The terms, which everyone's asked to agree to once. */
export async function agree(page: Page) {
  await page.getByRole('checkbox', { name: /I agree to the terms/ }).check();
  await page.getByRole('button', { name: 'Agree to the terms' }).click();
  await page.getByRole('button', { name: 'Open Biscuit CRM' }).click();
}

/** A sole trader with no Google or Microsoft account. */
export async function ownBusiness(page: Page, name = 'Robin Test') {
  await page.goto('/');
  await page.getByRole('button', { name: 'Use without a Google or Microsoft account' }).click();
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await agree(page);
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
}

export const tab = (page: Page, name: string) => page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name, exact: true });

export async function addCustomer(page: Page, name: string, email = '') {
  await tab(page, 'Customers').click();
  await page.getByRole('button', { name: 'Add a customer' }).first().click();
  await page.getByLabel('Contact name').fill(name);
  if (email) await page.getByLabel(/^Email/).fill(email);
  await page.getByRole('button', { name: 'Save customer' }).click();
}

/** Every row of a table in whichever Biscuit database is open, read behind the app's back. */
export const rows = (page: Page, table: string) => page.evaluate(async (t) => {
  const done = <T,>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  for (const d of await indexedDB.databases()) {
    if (!d.name?.startsWith('biscuit_crm_db')) continue;
    const db = await done(indexedDB.open(d.name));
    const all = db.objectStoreNames.contains(t) ? await done(db.transaction(t).objectStore(t).getAll()) : [];
    db.close();
    if (all.length) return all as any[];
  }
  return [] as any[];
}, table);
