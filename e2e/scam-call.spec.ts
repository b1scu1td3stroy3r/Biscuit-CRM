import { expect, test } from '@playwright/test';
import { sample, tab } from './help';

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
