import { expect, Page, test } from '@playwright/test';
import { ownBusiness, rows, watch } from './help';

/** A second person, tomorrow's and the day after's shifts, and a swap they've said yes to. */
const seed = (page: Page) => page.evaluate(async () => {
  const done = <T,>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10), at = new Date().toISOString();
  for (const d of await indexedDB.databases()) {
    if (!d.name?.startsWith('biscuit_crm_db')) continue;
    const db = await done(indexedDB.open(d.name)), t = db.transaction(['employees', 'shifts', 'shiftSwaps', 'clockings'], 'readwrite');
    const me: any = (await done(t.objectStore('employees').getAll())).find((p: any) => p.name === 'Robin Test');
    for (const [id, name] of [[50, 'Ann <b>Fitter</b>'], [51, 'Bob Mate']] as const) await done(t.objectStore('employees').put({ id, name, role: 'Fitter', department: 'Operations', tier: 'Staff', status: 'Active', xp: 0, level: 1, dealsClosed: 0, handoverActive: false }));
    const shift = (id: string, employeeId: number, employeeName: string, n: number) => ({ id, employeeId, employeeName, date: day(n), start: '09:00', end: '17:00', breakMinutes: 30, publishedAt: at, createdAt: at, updatedAt: at });
    for (const s of [shift('mine', me.id, me.name, 2), shift('anns', 50, 'Ann <b>Fitter</b>', 3)]) await done(t.objectStore('shifts').put(s));
    await done(t.objectStore('shiftSwaps').put({ id: 'swap', shiftId: 'anns', shift: { date: day(3), start: '09:00', end: '17:00' }, fromId: 50, fromName: 'Ann <b>Fitter</b>', why: 'Dentist', state: 'taken', takenById: 51, takenByName: 'Bob Mate', createdAt: at, updatedAt: at }));
    const y = day(-1);
    await done(t.objectStore('clockings').put({ id: 'c1', employeeId: 50, employeeName: 'Ann <b>Fitter</b>', date: y, in: `${y}T09:00:00.000Z`, out: `${y}T17:00:00.000Z`, breakMinutes: 30, fixes: [], updatedAt: at }));
    db.close();
  }
  return day(-1);
});

/** As if it had been open, this many had answered, and it's been closed. */
const answered = (page: Page, n: number) => page.evaluate(async (count) => {
  const done = <T,>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  for (const d of await indexedDB.databases()) {
    if (!d.name?.startsWith('biscuit_crm_db')) continue;
    const db = await done(indexedDB.open(d.name)), t = db.transaction(['staffSurveys', 'staffAnswers'], 'readwrite'), s: any = (await done(t.objectStore('staffSurveys').getAll()))[0];
    for (let i = 0; i < count; i++) await done(t.objectStore('staffAnswers').put({ id: `a${i}`, surveyId: s.id, score: (i % 5) + 1, answers: [{ key: 'load', label: '', value: 'Too much' }, { key: 'better', label: '', value: `Comment <b>${i}</b>` }] }));
    await done(t.objectStore('staffSurveys').put({ ...s, closedAt: new Date().toISOString() }));
    db.close();
  }
}, n);

test('clocking in, a swapped shift, a planned job and a benefit', async ({ page }) => {
  const faults = watch(page), shot = (n: string) => (process.env.SHOT ? page.screenshot({ path: process.env.SHOT.replace('.png', `${n}.png`), fullPage: true }) : null);
  await ownBusiness(page);
  const yesterday = await seed(page);
  await page.reload();
  await page.getByRole('button', { name: 'Not now' }).click();
  await page.getByRole('navigation', { name: 'Screens' }).getByRole('button', { name: /Employee Hub/ }).click();

  await page.getByRole('button', { name: 'Clock in', exact: true }).click();
  const clock = page.getByRole('region', { name: 'Clock in' });
  await clock.getByRole('button', { name: 'Clock in', exact: true }).click();
  await expect(clock.getByRole('heading', { name: 'You’re clocked in' })).toBeVisible();
  await clock.getByRole('button', { name: 'Start break' }).click();
  await expect(clock.getByRole('heading', { name: 'You’re on a break' })).toBeVisible();
  await clock.getByRole('button', { name: 'Clock out' }).click();
  await expect(clock.getByText(/^Clocked out at/)).toBeVisible();
  // Yesterday may have been last week.
  const everybody = clock.getByRole('region', { name: 'Everybody’s hours' }), ann = everybody.getByRole('button', { name: /^Ann/ });
  if (new Date().getUTCDay() === 1) await clock.getByRole('button', { name: 'Week before' }).click();
  await ann.click();
  await everybody.getByRole('button', { name: /^Change 09:00/ }).click();
  const fix = clock.getByRole('form', { name: 'Change the times' });
  await fix.getByLabel('Finished').fill('18:00');
  await fix.getByRole('button', { name: 'Save' }).click();
  await expect(clock.getByRole('alert')).toContainText('Say why');
  await fix.getByLabel('Why').fill('Stayed to finish the job');
  await fix.getByRole('button', { name: 'Save' }).click();
  await expect(everybody.getByText(/Stayed to finish the job \(it said 09:00 to 17:00\)/)).toBeVisible();
  await everybody.getByRole('button', { name: /^Check Ann/ }).click();
  await expect(everybody.getByText('Checked', { exact: true }).first()).toBeVisible();
  await shot('1');
  expect((await rows(page, 'clockings')).find((c) => c.id === 'c1')).toMatchObject({ date: yesterday, breakMinutes: 30, checkedBy: 'Robin Test', fixes: [{ why: 'Stayed to finish the job' }] });

  await page.getByRole('button', { name: 'Rota', exact: true }).click();
  const swaps = page.getByRole('region', { name: 'Shift swaps' });
  await expect(swaps.getByText(/To agree:/)).toBeVisible();
  await swaps.getByRole('button', { name: 'Ask to swap a shift' }).click();
  await swaps.getByRole('combobox', { name: 'Who to ask' }).selectOption({ label: 'Bob Mate' });
  await swaps.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(swaps.getByText(/Nobody’s said yes yet/)).toBeVisible();
  await shot('2');
  await swaps.getByRole('button', { name: /^Agree/ }).click();
  await expect(swaps.getByText('Agreed, and the rota’s changed.')).toBeVisible();
  expect((await rows(page, 'shifts')).find((s) => s.id === 'anns')).toMatchObject({ employeeId: 51, employeeName: 'Bob Mate' });

  await page.getByRole('button', { name: /^Hiring, starters/ }).click();
  await page.getByRole('button', { name: 'Planned jobs' }).click();
  const jobs = page.getByRole('region', { name: 'Planned jobs' });
  await jobs.getByRole('button', { name: 'Add a job' }).click();
  await jobs.getByLabel('What’s the job?').fill('Apprentice joiner');
  await jobs.getByLabel(/^Pay a year/).fill('24000');
  await jobs.getByLabel(/^On top of pay/).fill('3600');
  await jobs.getByRole('button', { name: 'Save' }).click();
  await expect(jobs.getByText('£27,600 a year')).toBeVisible();
  await jobs.getByRole('button', { name: 'Try it in What if' }).click();
  await expect(jobs.getByText('It’s in Money, under What if.')).toBeVisible();
  await jobs.getByRole('button', { name: 'Agree it' }).click();
  await shot('3');
  await jobs.getByRole('button', { name: 'Make a vacancy' }).click();
  await expect(page.getByRole('region', { name: 'Vacancies' }).getByText('Apprentice joiner')).toBeVisible();

  await page.getByRole('button', { name: 'Benefits', exact: true }).click();
  const perks = page.getByRole('region', { name: 'Benefits', exact: true });
  await perks.getByRole('button', { name: 'Add a benefit' }).click();
  await perks.getByLabel('What’s it called?').fill('Free parking');
  await perks.getByLabel('What is it?').fill('A space behind the workshop');
  await perks.getByLabel('Link (optional)').fill('javascript:alert(1)');
  await perks.getByRole('button', { name: 'Save' }).click();
  await expect(perks.getByRole('alert')).toContainText('https://');
  await perks.getByLabel('Link (optional)').fill('');
  await perks.getByRole('button', { name: 'Save' }).click();
  await perks.getByRole('button', { name: 'Give somebody this: Free parking' }).click();
  await perks.getByRole('combobox', { name: 'Who' }).selectOption({ label: 'Bob Mate' });
  await perks.getByLabel(/^Costs you a month/).fill('40');
  await perks.getByRole('button', { name: 'Save' }).click();
  await expect(perks.getByText('£40.00', { exact: true })).toBeVisible();
  await shot('4');
  await page.getByRole('button', { name: 'Staff surveys' }).click();
  const surveys = page.getByRole('region', { name: 'Staff surveys' });
  await surveys.getByRole('button', { name: 'New survey' }).click();
  const form = surveys.getByRole('form', { name: 'Staff survey' });
  await form.getByLabel(/^How many people/).fill('8');
  await form.getByLabel('Your business’s name').fill('Oak Ltd');
  await form.getByRole('button', { name: 'What they’ll see' }).click();
  await expect(form.getByTitle('What they’ll see')).toHaveAttribute('srcdoc', /doesn’t ask who you are/);
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(surveys.getByText('Not sent yet.')).toBeVisible();
  await expect(surveys.getByRole('button', { name: 'Open it' })).toBeDisabled(); // no relay here
  // Put in behind the app's back, so it has to be opened again to see them.
  const again = async (n: number) => {
    await answered(page, n);
    await page.reload();
    await page.getByRole('navigation', { name: 'Screens' }).getByRole('button', { name: /Employee Hub/ }).click();
    await page.getByRole('button', { name: /^Hiring, starters/ }).click();
    await page.getByRole('button', { name: 'Staff surveys' }).click();
  };
  await again(4);
  await expect(surveys.getByText(/Fewer than 5 people have answered/)).toBeVisible();
  await again(6);
  await surveys.getByRole('button', { name: 'See the results' }).click();
  await expect(surveys.getByText('Comment <b>3</b>')).toBeVisible();
  await shot('6');
  await page.getByRole('button', { name: /Handbook/ }).first().click();
  const ours = page.getByRole('region', { name: 'What you get besides your pay' });
  await expect(ours.getByText('Free parking')).toBeVisible();
  await expect(ours.getByText('Bob')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Rota', exact: true }).click();
  await page.getByRole('button', { name: 'Clock in', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Clock in' }).getByRole('button', { name: 'Clock in', exact: true })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await shot('5');
  // The preview's sandbox refuses the test recorder's own script. That's the sandbox working.
  expect(faults.filter((f) => !/Blocked script execution in 'about:srcdoc'/.test(f))).toEqual([]);
});
