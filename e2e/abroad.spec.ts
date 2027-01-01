import { expect, Page, test } from '@playwright/test';
import { ownBusiness, tab, watch } from './help';

// A company in Australia, going round every screen and every tab on it. Nothing it's shown should only be true in the UK.
const UK_ONLY = /HMRC|Companies House|\bC?TPS\b|\bBACS\b|Gift Aid|MHRA|\bDBS\b|\bP45\b|\bICO\b|\b7726\b|\bAcas\b|Ofqual|\bFCA\b|\bCIS\b|\bPAYE\b|[Bb]ank holiday|\bHSE\b|gov\.uk|National Insurance|Warrington|Faster Payment|[Ss]ort code|\bVAT\b|\bUK\b|in pounds|£|Self Assessment|Making Tax Digital/g;
/** Said on purpose: that Biscuit only knows the UK's tax and rates. */
const FAIR = [/outside the UK[^.]*\./g, /only knows the UK’s/g, /follow UK habits/g, /\(if you’re in the UK\)/g];

const wrong = (page: Page) => page.evaluate(() => {
  const main = document.body, boxes = [...main.querySelectorAll('input, textarea, select, button')].map((e) => `${e.getAttribute('placeholder') ?? ''} ${e.getAttribute('aria-label') ?? ''}`);
  const pound = main.querySelector('svg.lucide-pound-sterling') ? '£ icon' : '';
  return `${pound}\n${main.innerText}\n${[...main.querySelectorAll('option')].map((o) => o.textContent).join('\n')}\n${boxes.join('\n')}`;
}).then((text) => { for (const f of FAIR) text = text.replace(f, ''); return [...text.matchAll(UK_ONLY)].map((m) => text.slice(Math.max(0, m.index - 50), m.index + 40).replace(/\s+/g, ' ')); });

test('a company abroad isn’t shown what only holds in the UK', async ({ page }) => {
  test.setTimeout(300_000);
  const faults = watch(page), found = new Set<string>();
  await page.addInitScript(() => { localStorage.setItem('biscuit_home_country', 'AU'); localStorage.setItem('biscuit_home_currency', 'AUD'); });
  await ownBusiness(page);
  const look = async (at: string) => { await page.waitForTimeout(150); for (const w of await wrong(page)) found.add(`${at}: ${w}`); };
  await look('Home');
  await tab(page, 'More').click();
  const more = page.getByRole('dialog', { name: 'More' }), labels = await more.locator('section button > span:first-child').allInnerTexts();
  await look('More');
  expect(labels).not.toContain('Find businesses');
  await page.keyboard.press('Escape');
  for (const l of labels) {
    if (['Sign out', 'Show everything', 'Stock levels', 'Share with your team', 'Your companies'].includes(l)) continue;
    await tab(page, 'More').click();
    await more.getByRole('button').filter({ has: page.getByText(l, { exact: true }) }).first().click();
    await expect(more).toHaveCount(0);
    await page.waitForTimeout(300);
    await look(l);
    // Some open a pop-up over the screen.
    const over = page.getByRole('dialog');
    if (await over.count()) { await page.keyboard.press('Escape'); await page.waitForTimeout(200); if (await over.count()) await over.getByRole('button', { name: /^(Close|Cancel|Not now)/ }).first().click(); }
  }
  await tab(page, 'More').click();
  await page.getByRole('button', { name: /^Show everything/ }).click();
  const screens = page.getByRole('navigation', { name: 'Screens' });
  for (let i = 0; i < await screens.getByRole('button').count(); i++) {
    const name = await screens.getByRole('button').nth(i).innerText();
    await screens.getByRole('button').nth(i).click();
    await page.waitForTimeout(300);
    await look(name);
    const box = page.getByRole('dialog', { name: 'Stock levels' });
    if (await box.count()) { await box.getByRole('button', { name: 'Close' }).first().click(); continue; }
    // The tabs inside it.
    const tabs = page.locator('button[aria-pressed]:visible, nav:not([aria-label="Screens"]) button[aria-current]:visible, [role="tab"]:visible, nav[aria-label="Finance"] button:visible');
    for (const t of [...new Set(await tabs.allInnerTexts())]) {
      const one = tabs.filter({ hasText: t }).first();
      if (!t.trim() || !(await one.count())) continue;
      await one.click({ timeout: 2000 }).catch(() => {});
      await look(`${name}, ${t}`);
    }
  }
  // Finance has a second row of tabs under each of the first.
  await screens.getByRole('button', { name: 'Finance' }).click();
  const row = (i: number) => page.getByRole('navigation', { name: 'Finance' }).locator('> div').nth(i).getByRole('button');
  for (let g = 0; g < await row(0).count(); g++) {
    await row(0).nth(g).click();
    for (let t = 0; t < await row(1).count(); t++) { await row(1).nth(t).click(); await page.waitForTimeout(200); await look(`Finance, ${await row(1).nth(t).innerText()}`); }
  }
  expect([...found]).toEqual([]);
  expect(faults).toEqual([]);
});
