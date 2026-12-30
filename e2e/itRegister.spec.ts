import { expect, test } from '@playwright/test';
import { ownBusiness, rows, tab, watch } from './help';

test('kit goes to somebody and comes back, a backup is checked, and an incident stays here', async ({ page }) => {
  const faults = watch(page);
  await ownBusiness(page);
  await tab(page, 'More').click();
  await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: /^Help and support/ }).first().click();
  await page.getByRole('button', { name: 'Kit, access and security' }).click();
  await page.getByRole('button', { name: 'Add kit' }).click();
  await page.getByLabel('What you call it').fill('Laptop <b>1</b>');
  await page.getByLabel('Who has it').selectOption({ label: 'Robin Test' });
  await page.getByLabel('Encrypted').selectOption('no');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Needs doing' }).getByText(/isn’t encrypted/)).toBeVisible();

  const parts = page.getByRole('navigation', { name: 'Kit, access and security' });
  await parts.getByRole('button', { name: /^Software/ }).click();
  await page.getByRole('button', { name: 'Add software' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Email');
  await page.getByLabel('Cost altogether').fill('10.50');
  await page.getByLabel('Robin Test').check();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(/£126(\.00)? a year/)).toBeVisible();

  await parts.getByRole('button', { name: 'By person' }).click();
  await page.getByRole('combobox', { name: 'Person', exact: true }).selectOption({ label: 'Robin Test' });
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true });
  await page.getByRole('button', { name: 'Laptop <b>1</b> is back' }).click();
  await page.getByRole('button', { name: 'Removed from Email' }).click();
  await expect(page.getByText(/has no kit and isn’t on the list/)).toBeVisible();

  await parts.getByRole('button', { name: /^Backups/ }).click();
  await page.getByRole('button', { name: 'Add a backup' }).click();
  await page.getByLabel('What’s backed up').fill('Office server');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(/no backup recorded yet/)).toBeVisible();
  await page.getByRole('button', { name: 'Record a check of Office server' }).click();
  await page.getByRole('button', { name: 'Record', exact: true }).click();
  await expect(page.getByText(/never tested/)).toBeVisible();

  await parts.getByRole('button', { name: /^Changes/ }).click();
  await page.getByRole('button', { name: 'Ask for a change' }).click();
  await page.getByLabel('What will change').fill('New router');
  await page.getByLabel('Why', { exact: true }).fill('It drops out');
  await page.getByLabel('How you’d undo it').fill('Plug the old one in');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: 'Agree', exact: true }).click(); // on their own, so they can
  await page.getByRole('button', { name: 'It worked' }).click();
  await expect(page.getByText('Done', { exact: true })).toBeVisible();

  await parts.getByRole('button', { name: /^Security incidents/ }).click();
  await page.getByRole('button', { name: 'Record an incident' }).click();
  await page.getByLabel('What happened, in a few words').fill('Lost phone');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(/Decide whether to report it: 7[12] hours left/)).toBeVisible();
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '2.png'), fullPage: true });

  const items = await rows(page, 'itItems');
  expect(items).toHaveLength(4);
  expect(items.find((i) => i.kind === 'device')).toMatchObject({ state: 'spare', encrypted: 'no' });
  expect(items.find((i) => i.kind === 'software')).toMatchObject({ peopleIds: [], cost: 10.5 });
  expect(await rows(page, 'securityIncidents')).toMatchObject([{ name: 'Lost phone', personalData: 'unsure' }]);
  expect(faults).toEqual([]);
});
