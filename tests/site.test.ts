import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { existsSync, readFileSync } from 'node:fs';
import About, { metadata as aboutTags } from '../app/about/page';
import Accessibility, { metadata as accessibilityTags } from '../app/accessibility/page';
import Faq, { metadata as faqTags } from '../app/faq/page';
import { ON_FRONT_PAGE, TOPICS } from '../components/Questions';
import Privacy, { metadata as privacyTags } from '../app/privacy/page';
import Terms, { metadata as termsTags } from '../app/terms/page';
import { GOOGLE_SCOPE } from '../lib/googleAuth';
import { EXTRA_SCOPES } from '../lib/extraScopes';
import { MS_SCOPE } from '../lib/microsoftAuth';
import FrontPage from '../components/FrontPage';
import { guideData, GUIDES } from '../lib/guides';
import { RETURNING_SCRIPT, SITE_DESCRIPTION, SITE_TITLE, STRUCTURED_DATA, WEBSITE_DATA } from '../lib/site';
import { GOOGLE_CONNECTED_FLAG } from '../packages/storage/src/googleSession';
import { localIdentity, saveIdentity } from '../packages/storage/src/identity';
import { agreeToTerms, agreedBy, LIABILITY_CAP, TERMS_TICK, TERMS_VERSION, termsFor, termsReceipt } from '../lib/terms';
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
  it('gives every other page its own title, description and shared link', () => {
    const pages = [aboutTags, faqTags, accessibilityTags, privacyTags, termsTags];
    for (const m of pages) {
      expect(m.title.length, m.title).toBeLessThanOrEqual(60);
      expect(m.description.length, m.description).toBeLessThanOrEqual(160);
      expect(m.title).toContain('Biscuit CRM');
      expect(m.openGraph).toMatchObject({ title: m.title, description: m.description, url: m.alternates.canonical });
      expect(existsSync(`app${m.alternates.canonical}/page.tsx`)).toBe(true);
    }
    expect(new Set([...pages, ...Object.values(GUIDES)].flatMap((m) => [m.title, m.description])).size).toBe(2 * (pages.length + Object.keys(GUIDES).length));
  });
  it('names the maker, as the front page does', () => {
    expect(renderToStaticMarkup(createElement(FrontPage))).toContain(STRUCTURED_DATA.author.name);
  });
  it('every guide is linked from the front page, and dated', () => {
    const front = renderToStaticMarkup(createElement(FrontPage));
    for (const g of Object.values(GUIDES)) {
      expect(front).toContain(`href="${g.path}"`);
      expect(g.updated >= g.checked).toBe(true);
      const [page, trail] = guideData(g, 'https://b.example') as any[];
      expect([page.url, page.dateModified, trail.itemListElement[1].item]).toEqual([`https://b.example${g.path}`, g.updated, `https://b.example${g.path}`]);
    }
  });
  it('says plainly, on the page and in the search result, what HMRC is never sent', () => {
    expect(GUIDES.incomeTax.description).toMatch(/send it with other software/);
    expect(readFileSync('app/making-tax-digital-income-tax/page.tsx', 'utf8')).toMatch(/can’t send that file to HMRC/);
    expect(readFileSync('app/cis-deductions-statements/page.tsx', 'utf8')).toMatch(/Verify subcontractors or send your return/);
  });
  it('lists the public pages and keeps the server routes out', () => {
    expect(robots()).toMatchObject({ rules: { allow: '/', disallow: '/api/' }, sitemap: expect.stringMatching(/\/sitemap\.xml$/) });
    expect(sitemap().map((p) => new URL(p.url).pathname)).toEqual(['/', '/free-invoicing-sole-traders', '/making-tax-digital-vat', '/making-tax-digital-income-tax', '/cis-deductions-statements', '/moving-from-xero-or-quickbooks', '/free-crm-canada-australia-new-zealand', '/faq', '/about', '/accessibility', '/privacy', '/terms']);
  });
});

describe('about, privacy and terms', () => {
  const page = (p: () => React.ReactNode) => renderToStaticMarkup(createElement(p));
  it('say who is responsible and how to complain, and link to each other', () => {
    const privacy = page(Privacy), terms = page(Terms);
    for (const html of [privacy, terms, page(About), page(Accessibility)]) for (const path of ['/about', '/accessibility', '/privacy', '/terms']) expect(html).toContain(`href="${path}"`);
    expect(privacy).toMatch(/within 30 days/);
    expect(privacy).toContain('Limited Use');
    expect(privacy).toContain('href="/terms#processing"');
    expect(terms).toContain('id="processing"');
  });
  it('ask for agreement once, again when the terms change, and separately for each person', () => {
    const bo = { provider: 'google' as const, id: '1', label: 'bo@example.com' }, al = { provider: 'google' as const, id: '2', label: 'al@example.com' };
    expect(termsFor(bo)).toBe('never');
    agreeToTerms(bo);
    expect([termsFor(bo), termsFor({ provider: 'google', label: 'Bo@example.com' }), termsFor(al), termsFor({ ...bo, provider: 'microsoft' })]).toEqual(['agreed', 'agreed', 'never', 'never']);
    agreeToTerms(al);
    expect([termsFor(bo), termsFor(al)]).toEqual(['agreed', 'agreed']);
    localStorage.setItem('biscuit_terms_agreed', localStorage.getItem('biscuit_terms_agreed')!.replaceAll(TERMS_VERSION, '2026-01-01'));
    expect(termsFor(bo)).toBe('changed');
    localStorage.setItem('biscuit_terms_agreed', '{broken');
    expect(termsFor(bo)).toBe('never');
  });
  it('give a receipt that says who agreed, when, and to what', () => {
    const bo = { provider: 'google' as const, id: '1', label: 'bo@example.com' };
    expect(agreedBy(bo)).toBeUndefined();
    const a = agreeToTerms(bo, new Date('2026-12-29T12:00:00Z'));
    expect(agreedBy(bo)).toEqual(a);
    const r = termsReceipt(a, 'Bo’s Bakery');
    for (const part of ['bo@example.com', 'Bo’s Bakery', 'Tue, 29 Dec 2026 12:00:00 GMT', TERMS_VERSION, TERMS_TICK]) expect(r).toContain(part);
    expect(termsReceipt({ ...a, version: '2026-01-01' }, '')).not.toContain(TERMS_TICK);
  });
  it('use the full name on every public page, and say tax pages aren’t advice', () => {
    const alone = /(?<![\w/@.-])Biscuit(?! CRM|[\w-]|\.[a-z])/;
    for (const p of [Privacy, Terms, About, Accessibility, Faq, FrontPage]) expect(page(p).replace(/<[^>]+>/g, ' ').match(alone)?.[0]).toBeUndefined();
    for (const g of Object.values(GUIDES)) expect(readFileSync(`app${g.path}/page.tsx`, 'utf8')).not.toMatch(alone);
    for (const p of [Faq, FrontPage]) expect(page(p)).toMatch(/not tax, accounting or legal advice|isn’t tax, accounting or legal advice/);
    expect(readFileSync('components/GuidePage.tsx', 'utf8')).toContain('{NOT_ADVICE}');
  });
  it('the limit is a term of its own, and the same wherever it is shown', () => {
    const terms = page(Terms);
    expect(terms).toContain(LIABILITY_CAP);
    expect(terms).toMatch(/separate term/);
    expect(terms).toContain('cannot be limited by law');
  });
  it('never show a personal email address', () => {
    for (const p of [Privacy, Terms, About, Accessibility]) for (const [, domain] of page(p).matchAll(/[\w.+-]+@([\w.-]+\w)/g)) expect(domain).toBe('biscuitcrm.app');
  });
  // If this fails, Biscuit asks people for something new: say so in the privacy notice's permissions table, then change it here.
  it('cover every permission Biscuit asks Google and Microsoft for', () => {
    expect(GOOGLE_SCOPE.split(' ').map((s) => s.split('/').pop())).toEqual(['openid', 'email', 'profile', 'drive.file', 'calendar.events.owned']);
    expect(MS_SCOPE).toBe('openid profile email offline_access User.Read Files.ReadWrite.AppFolder Calendars.ReadWrite');
    expect(EXTRA_SCOPES).toEqual({ mail: { google: 'https://www.googleapis.com/auth/gmail.send', microsoft: 'Mail.Send' }, inbox: { google: '', microsoft: 'Mail.Read' }, team: { google: 'https://www.googleapis.com/auth/drive', microsoft: 'Sites.Selected' } });
    expect(page(Privacy)).toContain('covers your whole mailbox');
  });
});

describe('questions and answers', () => {
  const html = renderToStaticMarkup(createElement(Faq));
  it('asks each question once, and the front page uses the same answers', () => {
    const all = TOPICS.flatMap((t) => t.items.map((i) => i.q));
    expect(new Set(all).size).toBe(all.length);
    expect(html.match(/<details/g)).toHaveLength(all.length);
    expect(ON_FRONT_PAGE.length).toBeGreaterThan(5);
    expect(ON_FRONT_PAGE.length).toBeLessThan(10);
    expect(renderToStaticMarkup(createElement(FrontPage))).toContain('href="/faq"');
  });
  it('links only to guides that exist, and shows no personal email address', () => {
    for (const [, name] of html.matchAll(/blob\/main\/docs\/([\w-]+\.md)/g)) expect(existsSync(`docs/${name}`), name).toBe(true);
    for (const [, domain] of html.matchAll(/[\w.+-]+@([\w.-]+\w)/g)) expect(domain).toBe('biscuitcrm.app');
  });
});
