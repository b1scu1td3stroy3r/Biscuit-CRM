import { expect, test } from '@playwright/test';
import { ownBusiness, rows, tab, watch } from './help';

test('a course for customers is written and kept, with what’s missing listed', async ({ page }) => {
  const faults = watch(page);
  await ownBusiness(page);
  await tab(page, 'More').click();
  await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: /^Marketing/ }).first().click();
  await page.getByRole('button', { name: 'Courses', exact: true }).click();
  await page.getByRole('button', { name: 'New course' }).click();
  const box = page.getByRole('dialog', { name: 'Course' });
  await expect(box.getByText('Give the course a title.')).toBeVisible();
  await box.getByLabel('Title', { exact: true }).fill('Looking after your <b>boiler</b>');
  await box.getByLabel('Lesson title').fill('Pressure');
  await box.getByLabel('The lesson').fill('Keep it **steady**.\n\n<script>alert(1)</script>');
  const shown = box.frameLocator('iframe');
  await expect(shown.getByText('steady', { exact: true })).toBeVisible();
  await expect(shown.getByText('<script>alert(1)</script>')).toBeVisible();
  await box.getByRole('button', { name: 'Add a lesson' }).click();
  await expect(box.getByText('Lesson 2 needs a title.')).toBeVisible();
  // Nothing can be published until there's somewhere to publish it.
  await expect(box.getByRole('button', { name: 'Publish' })).toBeDisabled();
  await box.getByRole('button', { name: 'Save for later' }).click();
  await expect(page.getByText('Not published · 2 lessons · 0 people can open it')).toBeVisible();
  const [c] = await rows(page, 'customerCourses');
  expect([c.lessons.map((l: any) => l.title), c.live]).toEqual([['Pressure', ''], undefined]);
  expect(faults.filter((f) => !f.includes('about:srcdoc'))).toEqual([]);
});
