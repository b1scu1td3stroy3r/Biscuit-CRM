// scripts/check-accessibility.mjs
//
// Opens Biscuit in a real browser with the sample business, goes to every screen
// and every pop-up it can open, and checks each with axe-core. Fails if anything
// breaks WCAG 2.2 A or AA that a tool can find. Run `npm run build` first, then
// `npm run check:accessibility`. Needs Chrome; uses nothing outside this computer.
//
// A tool finds perhaps a third of what matters. It can't say whether a label
// makes sense, or whether the order does. See docs/accessibility.md.

import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { chromium } from 'playwright-core';

const PORT = 3199, HOME = `http://localhost:${PORT}`, only = process.argv.find((a) => a.startsWith('--only='))?.slice(7);
const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const LOOKS = { dark: { theme: 'dark' }, light: { theme: 'light' }, cream: { theme: 'cream' }, 'high contrast': { theme: 'dark', contrast: true }, 'light, high contrast': { theme: 'light', contrast: true }, 'red-green': { theme: 'light', colours: 'red-green' }, 'blue-yellow': { theme: 'dark', colours: 'blue-yellow' } };
const PUBLIC = ['/', '/faq', '/about', '/accessibility', '/privacy', '/terms', '/accountant', '/free-invoicing-sole-traders'];
/** Buttons that leave, print, download or open another program. */
const LEAVE = /sign out|start with my own|simple view|print|download|export|backup|google|microsoft|stripe|copy|call |ring|dial|record|share your screen|dictate|read aloud|reset|clear|delete|remove|restore/i;

const found = new Map(), stuck = new Set(), opened = new Set();
const layer = '.fixed.inset-0';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const server = spawn('npx', ['next', 'start', '-p', String(PORT)], { stdio: 'ignore', detached: true });
const done = async (code) => { try { process.kill(-server.pid); } catch {} process.exit(code); };
for (let i = 0; ; i++) { try { if ((await fetch(HOME)).ok) break; } catch {} if (i > 60) { console.error('Biscuit didn’t start. Run npm run build first.'); await done(1); } await wait(500); }

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME, args: ['--no-sandbox'] } : { channel: 'chrome' });
let context, page;
const crashes = new Set();
/** A browser nobody has used Biscuit in. */
async function fresh() {
  await context?.close();
  context = await browser.newContext({ viewport: { width: 1360, height: 900 }, bypassCSP: true, reducedMotion: 'reduce' });
  // Nothing leaves this computer, and results don't depend on somebody else's server.
  await context.route((u) => u.hostname !== 'localhost', (r) => r.abort());
  page = await context.newPage();
  page.on('pageerror', (e) => crashes.add(`${e.name}: ${e.message} ${(e.stack || '').split('\n').slice(1, 4).join(' ')}`));
  page.on('dialog', (d) => d.dismiss().catch(() => {}));
  const mine = page;
  context.on('page', (p) => { if (p !== mine) p.close().catch(() => {}); });
}

async function look(name) {
  await page.evaluate((d) => { localStorage.setItem('biscuit_display', JSON.stringify({ still: true, ...d })); window.dispatchEvent(new StorageEvent('storage', { key: 'biscuit_display' })); }, LOOKS[name]);
  await wait(60);
}
async function check(where, looks, inside) {
  for (const name of looks) {
    await look(name);
    if (!(await page.evaluate(() => 'axe' in window))) await page.evaluate(axe);
    const bad = await page.evaluate(async ([tags, scope]) => {
      const all = scope ? [...document.querySelectorAll(scope)].filter((e) => e.getClientRects().length) : [], at = scope ? all[all.length - 1] : document;
      if (!at) return [];
      const r = await window.axe.run(at, { runOnly: tags, rules: { 'target-size': { enabled: true } } });
      return r.violations.flatMap((v) => v.nodes.map((n) => ({ id: v.id, help: v.help, html: n.html.replace(/\s+/g, ' ').slice(0, 230), why: (n.any[0] ?? n.all[0] ?? n.none[0])?.message ?? '' })));
    }, [TAGS, inside]);
    for (const b of bad) {
      // An open menu covers part of what's behind it. That's what menus do, and where it falls depends on the fonts.
      if (b.id === 'target-size' && /obscured/.test(b.why)) continue;
      const key = `${b.id}|${b.html}`, was = found.get(key);
      if (was) { was.looks.add(name); was.where.add(where); } else found.set(key, { ...b, looks: new Set([name]), where: new Set([where]) });
    }
  }
}

async function start() {
  await fresh();
  await page.goto(HOME);
  await page.evaluate(() => localStorage.setItem('biscuit_display', '{"still":true}'));
  await page.getByRole('button', { name: 'Look around with sample data' }).click();
  await page.getByRole('navigation', { name: 'Main' }).waitFor({ timeout: 30_000 });
  await wait(1200);
}
async function showEverything() {
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByText('Show everything').click();
  await page.getByRole('navigation', { name: 'Screens' }).waitFor();
  await wait(600);
}
const layers = () => page.evaluate((s) => [...document.querySelectorAll(s)].filter((e) => e.tagName !== 'SECTION' && e.getClientRects().length).length, layer);
/** Closes whatever's open the way a keyboard would. Notes any that Esc doesn't close. */
async function close(name) {
  for (let i = 0; i < 3 && (await layers()); i++) {
    const before = await layers();
    await page.keyboard.press('Escape');
    await wait(150);
    if ((await layers()) < before) continue;
    stuck.add(name);
    await page.locator(layer).last().getByRole('button', { name: /^(close|cancel|back|not now|done)/i }).first().click({ timeout: 800 }).catch(() => {});
    await wait(150);
  }
  return (await layers()) === 0;
}

/** Presses every button on a screen, once each, and checks any pop-up that opens. */
async function popups(screen, back, scope) {
  const list = () => page.evaluate(([s]) => {
    const start = document.querySelector('#content'), shown = (b) => b.getClientRects().length && !b.disabled && !b.closest('[data-reading-tools]');
    return [...document.querySelectorAll('main button')].filter((b) => shown(b) && (s === 'header' ? start?.compareDocumentPosition(b) & 2 : start?.compareDocumentPosition(b) & 4) && !b.closest('nav,[role=navigation]')).map((b) => (b.getAttribute('aria-label') || b.textContent || '').replace(/\s+/g, ' ').trim());
  }, [scope]);
  const tried = new Set();
  for (let guard = 0; guard < 90; guard++) {
    const names = await list(), kind = (n) => n.replace(/[\d£.,:%()]+/g, '#');
    // Rows of the same button open the same pop-up.
    const next = names.findIndex((n) => n && !LEAVE.test(n) && !tried.has(kind(n)));
    if (next < 0) break;
    const name = names[next];
    tried.add(kind(name));
    const was = await page.evaluate(() => document.querySelector('[aria-current="page"]')?.textContent);
    await page.evaluate(([s, i]) => {
      const start = document.querySelector('#content'), shown = (b) => b.getClientRects().length && !b.disabled && !b.closest('[data-reading-tools]');
      [...document.querySelectorAll('main button')].filter((b) => shown(b) && (s === 'header' ? start?.compareDocumentPosition(b) & 2 : start?.compareDocumentPosition(b) & 4) && !b.closest('nav,[role=navigation]'))[i]?.click();
    }, [scope, next]);
    await wait(220);
    if (await layers()) {
      const title = await page.evaluate((s) => { const l = [...document.querySelectorAll(s)].filter((e) => e.getClientRects().length).pop(), d = l?.matches('[role=dialog]') ? l : l?.querySelector('[role=dialog]'); return d?.getAttribute('aria-label') || document.getElementById(d?.getAttribute('aria-labelledby') || '')?.textContent?.trim() || '(no name)'; }, layer);
      if (!opened.has(title)) { opened.add(title); await check(`${screen} > ${title}`, ['dark', 'light'], layer); }
      if (!(await close(`${screen} > ${title}`))) { await back(true); continue; }
    } else if ((await page.evaluate(() => document.querySelector('[aria-current="page"]')?.textContent)) !== was) await back(false);
    else await check(`${screen} after “${name.slice(0, 40)}”`, ['dark', 'light']);
  }
}

const t0 = Date.now();
await fresh();
if (!only) for (const path of PUBLIC) { await page.goto(HOME + path); await wait(400); await check(path, Object.keys(LOOKS)); }

// The terms, then the way in: someone starting with their own business has to tick the box first.
if (!only) {
  const main = () => page.getByRole('navigation', { name: 'Main' }), agree = () => page.getByRole('button', { name: 'Agree to the terms' });
  await fresh();
  await page.goto(HOME);
  await page.getByRole('button', { name: 'Use without a Google or Microsoft account' }).click();
  await page.getByLabel('Your name').fill('Bo Baker');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await agree().waitFor({ timeout: 30_000 });
  await check('agreeing to the terms', Object.keys(LOOKS));
  await agree().click();
  await wait(400);
  if (await main().count()) crashes.add('Biscuit opened without the terms being agreed to');
  await page.getByRole('checkbox').check();
  await agree().click();
  const open = page.getByRole('button', { name: 'Open Biscuit CRM' });
  await open.waitFor();
  await check('the terms receipt', Object.keys(LOOKS));
  await open.click();
  await main().waitFor({ timeout: 30_000 });
  await page.reload();
  await main().waitFor({ timeout: 30_000 }).catch(() => crashes.add('Biscuit asked for the terms to be agreed to twice'));
}

for (const view of ['simple', 'full']) {
  const nav = () => page.getByRole('navigation', { name: view === 'simple' ? 'Main' : 'Screens' }).getByRole('button');
  const begin = async () => { await start(); if (view === 'full') await showEverything(); };
  await begin();
  const names = (await nav().allInnerTexts()).map((s) => s.trim());
  for (const [i, name] of names.entries()) {
    if (only && name !== only) continue;
    const go = async (fresh) => { if (fresh) await begin(); await nav().nth(i).click({ timeout: 5000 }); await wait(500); };
    await go(false);
    const screen = `${view}: ${name}`;
    if (await layers()) { await check(screen, Object.keys(LOOKS), layer); opened.add(name); if (!(await close(screen))) await begin(); continue; }
    await check(screen, Object.keys(LOOKS));
    await popups(screen, go);
    if (i === 0) { await go(false); await popups(`${view}: top of the page`, go, 'header'); }
    if (process.env.VERBOSE) console.log(`${screen}: ${Math.round((Date.now() - t0) / 1000)}s, ${found.size} so far, ${opened.size} pop-ups`);
  }
}
await browser.close();

for (const f of [...found.values()].sort((a, b) => a.id.localeCompare(b.id))) console.log(`\n${f.help} (${f.id})\n  Where: ${[...f.where].slice(0, 3).join('; ')}${f.where.size > 3 ? ` and ${f.where.size - 3} more` : ''}. Looks: ${[...f.looks].join(', ')}\n  ${f.why}\n  ${f.html}`);
for (const s of stuck) console.log(`\nEsc doesn’t close it: ${s}`);
for (const c of crashes) console.log(`\nError on the page: ${c}`);
console.log(`\n${found.size + stuck.size + crashes.size ? `${found.size + stuck.size + crashes.size} to fix` : 'Nothing found'}. ${opened.size} pop-ups, ${Math.round((Date.now() - t0) / 1000)} seconds.`);
if (process.env.VERBOSE) console.log([...opened].sort().join(' | '));
await done(found.size + stuck.size + crashes.size ? 1 : 0);
