// lib/site.ts
//
// What search engines and shared links say about Biscuit CRM, in one place.

import { MAINTAINER, REPO, SOURCEFORGE_URL } from './supportLinks';

export const SITE_URL = (process.env.NEXT_PUBLIC_APP_URL || 'https://biscuitcrm.app').trim().replace(/\/+$/, '');
export const SITE_TITLE = 'Free CRM and Invoicing for UK Small Businesses | Biscuit CRM';
export const SITE_DESCRIPTION = 'Biscuit CRM is free, open-source CRM, invoicing, accounts, stock and job booking for UK small businesses. Your records stay in your browser and your own storage.';

/**
 * The tags for any page but the front one. Without its own, a page shared in a
 * message or on social media shows the front page's title and address.
 */
export const pageMetadata = (path: string, title: string, description: string, type: 'website' | 'article' = 'website') => ({
  title,
  description,
  alternates: { canonical: path },
  openGraph: { type, siteName: 'Biscuit CRM', locale: 'en_GB', title, description, url: path, images: '/opengraph-image.png' },
});

/**
 * Runs before the page is drawn. Someone who has used Biscuit CRM in this browser
 * sees "Opening Biscuit CRM" instead of a flash of the front page. Search engines
 * and new visitors get the front page. The keys match identity.ts,
 * googleSession.ts and WorkspaceGate.tsx.
 */
export const RETURNING_SCRIPT = `try{var s=localStorage;if(s.getItem('biscuit_identity')||s.getItem('biscuit_google_connected')==='1'||s.getItem('biscuit_ms_connected')==='1'||/[?&](google|microsoft)=/.test(location.search))document.documentElement.dataset.returning=''}catch(e){}`;

/** Facts for search engines. Nothing here that isn't on the page. */
export const STRUCTURED_DATA = {
  '@context': 'https://schema.org',
  '@type': 'SoftwareApplication',
  name: 'Biscuit CRM',
  url: `${SITE_URL}/`,
  description: SITE_DESCRIPTION,
  applicationCategory: 'BusinessApplication',
  operatingSystem: 'Any, in a web browser',
  image: `${SITE_URL}/opengraph-image.png`,
  screenshot: `${SITE_URL}/front/customers.webp`,
  isAccessibleForFree: true,
  featureList: ['Quotes and invoices', 'Accounts and VAT', 'CIS statements', 'Bank statement matching', 'Stock and purchasing', 'Jobs and hire', 'A till', 'Email marketing', 'Customer service tickets', 'Website forms, booking and live chat', 'Rota, leave and training', 'Projects and boards', 'Card and PayPal links on invoices', 'Call notes and scam call checks', 'Import from Xero and QuickBooks'],
  license: 'https://opensource.org/license/mit',
  sameAs: [REPO, SOURCEFORGE_URL],
  author: { '@type': 'Person', name: MAINTAINER, url: `${SITE_URL}/about`, sameAs: ['https://github.com/b1scu1td3stroy3r'] },
  offers: { '@type': 'Offer', price: '0', priceCurrency: 'GBP' },
};

/** The name to show above Biscuit CRM's search results. Other products are called Biscuit CRM too. */
export const WEBSITE_DATA = {
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  name: 'Biscuit CRM',
  alternateName: 'biscuitcrm.app',
  url: `${SITE_URL}/`,
  inLanguage: 'en-GB',
};
