// lib/site.ts
//
// What search engines and shared links say about Biscuit, in one place.

import { REPO, SOURCEFORGE_URL } from './supportLinks';

export const SITE_URL = (process.env.NEXT_PUBLIC_APP_URL || 'https://biscuitcrm.app').trim().replace(/\/+$/, '');
export const SITE_TITLE = 'Free CRM and Invoicing for UK Small Businesses | Biscuit CRM';
export const SITE_DESCRIPTION = 'Biscuit CRM is free, open-source CRM, invoicing and accounts for UK small businesses. Your records stay in your browser and your own Google or Microsoft storage.';

/**
 * Runs before the page is drawn. Someone who has used Biscuit in this browser
 * sees "Opening Biscuit" instead of a flash of the front page. Search engines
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
  featureList: ['Quotes and invoices', 'Accounts and VAT', 'Stock and purchasing', 'Jobs and hire', 'Customer service tickets', 'Website forms, booking and live chat', 'Rota, leave and training'],
  license: 'https://opensource.org/license/mit',
  sameAs: [REPO, SOURCEFORGE_URL],
  offers: { '@type': 'Offer', price: '0', priceCurrency: 'GBP' },
};

/** The name to show above Biscuit's search results. Other products are called Biscuit too. */
export const WEBSITE_DATA = {
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  name: 'Biscuit CRM',
  alternateName: 'biscuitcrm.app',
  url: `${SITE_URL}/`,
  inLanguage: 'en-GB',
};
