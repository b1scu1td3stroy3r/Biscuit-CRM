import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { existsSync, readFileSync } from 'node:fs';
import FrontPage from '../components/FrontPage';
import { GUIDES } from '../lib/guides';
import { RETURNING_SCRIPT, SITE_DESCRIPTION, SITE_TITLE, STRUCTURED_DATA, WEBSITE_DATA } from '../lib/site';
import { GOOGLE_CONNECTED_FLAG } from '../packages/storage/src/googleSession';
import { localIdentity, saveIdentity } from '../packages/storage/src/identity';
import robots from '../app/robots';
import sitemap from '../app/sitemap';

/** Runs the page's script against this browser's storage, and says whether it marked the page. */
function marked(search = '') {
  const document = { documentElement: { dataset: {} as Record<string, string> } };
  new Function('document', 'location', 'localStorage', RETURNING_SCRIPT)(document, { search }, globalThis.localStorage);
  return 'returning' in document.documentElement.dataset;
}

const kept = new Map<string, string>();
beforeEach(() => {
  kept.clear();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
});
afterEach(() => vi.unstubAllGlobals());

describe('who sees the front page', () => {
  it('a new visitor does', () => expect(marked()).toBe(false));
  it('someone already signed in goes straight to Biscuit', () => {
    saveIdentity(localIdentity('Bo', 'MD', true));
    expect(marked()).toBe(true);
    saveIdentity(null);
    expect(marked()).toBe(false);
    localStorage.setItem(GOOGLE_CONNECTED_FLAG, '1');
    expect(marked()).toBe(true);
  });
  it('someone coming back from Google or Microsoft does not see it flash past', () => {
    expect(marked('?google=connected')).toBe(true);
    expect(marked('?a=1&microsoft=cancelled')).toBe(true);
    expect(marked('?utm_source=google')).toBe(false);
  });
});

describe('what search engines are told', () => {
  it('fits in a search result, and matches the page', () => {
    expect(SITE_TITLE.length).toBeLessThanOrEqual(60);
    expect(SITE_DESCRIPTION.length).toBeLessThanOrEqual(170);
    expect(STRUCTURED_DATA.offers.price).toBe('0');
    expect(readFileSync('components/SplashPage.tsx', 'utf8')).toContain('Free CRM and invoicing for UK small businesses');
  });
  it('names Biscuit CRM in full, and only claims pages the front page links to', () => {
    expect(SITE_DESCRIPTION).toMatch(/^Biscuit CRM is /);
    expect(WEBSITE_DATA.name).toBe(STRUCTURED_DATA.name);
    expect(WEBSITE_DATA.url).toBe(STRUCTURED_DATA.url);
    const front = renderToStaticMarkup(createElement(FrontPage));
    for (const url of STRUCTURED_DATA.sameAs) expect(front).toContain(`href="${url}"`);
  });
  it('gives each guide a title and description that fit, and a page', () => {
    for (const g of Object.values(GUIDES)) {
      expect(g.title.length, g.title).toBeLessThanOrEqual(60);
      expect(g.description.length, g.description).toBeLessThanOrEqual(160);
      expect(existsSync(`app${g.path}/page.tsx`)).toBe(true);
    }
  });
  it('lists the public pages and keeps the server routes out', () => {
    expect(robots()).toMatchObject({ rules: { allow: '/', disallow: '/api/' }, sitemap: expect.stringMatching(/\/sitemap\.xml$/) });
    expect(sitemap().map((p) => new URL(p.url).pathname)).toEqual(['/', '/free-invoicing-sole-traders', '/making-tax-digital-vat', '/moving-from-xero-or-quickbooks', '/privacy', '/terms']);
  });
});
