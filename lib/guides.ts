// lib/guides.ts
//
// The pages people find by searching. One list, so the front page, the sitemap
// and the pages themselves can't disagree. `checked` is when its facts were last
// compared with GOV.UK and HMRC: change it only after doing that again. `updated`
// is when the page's words last changed, for the sitemap.

import { pageMetadata } from './site';

export const GUIDES = {
  invoicing: {
    path: '/free-invoicing-sole-traders',
    link: 'Free invoicing for sole traders',
    title: 'Free Invoicing for Sole Traders in the UK | Biscuit CRM',
    description: 'What a UK sole trader’s invoice must include, when to add VAT, what to do when someone pays late, and how to send one free.',
    checked: '2026-12-26',
    updated: '2026-12-29',
  },
  vat: {
    path: '/making-tax-digital-vat',
    link: 'Making Tax Digital for VAT',
    title: 'Making Tax Digital for VAT: Free Software | Biscuit CRM',
    description: 'What Making Tax Digital for VAT asks of you, and how Biscuit CRM works out your VAT return for free. You send it with other software, then pay on GOV.UK.',
    checked: '2026-12-26',
    updated: '2027-01-01',
  },
  incomeTax: {
    path: '/making-tax-digital-income-tax',
    link: 'Making Tax Digital for Income Tax',
    title: 'Making Tax Digital for Income Tax, Explained | Biscuit CRM',
    description: 'Who must use Making Tax Digital for Income Tax, the quarterly deadlines, and how to add up each update for free. You send it with other software.',
    checked: '2026-12-27',
    updated: '2026-12-29',
  },
  cis: {
    path: '/cis-deductions-statements',
    link: 'CIS deductions and statements',
    title: 'CIS Deductions and Statements, Worked Out Free | Biscuit CRM',
    description: 'How to work out CIS deductions, what to give subcontractors, the monthly HMRC deadlines, and how to get the sums and statements done for free.',
    checked: '2026-12-27',
    updated: '2026-12-29',
  },
  moving: {
    path: '/moving-from-xero-or-quickbooks',
    link: 'Moving from Xero or QuickBooks',
    title: 'Moving From Xero or QuickBooks, Step by Step | Biscuit CRM',
    description: 'What to export from Xero or QuickBooks, what comes across to Biscuit CRM and what doesn’t, and how to switch without losing records you must keep.',
    checked: '2026-12-26',
    updated: '2027-01-01',
  },
  abroad: {
    path: '/free-crm-canada-australia-new-zealand',
    link: 'Canada, Australia and New Zealand',
    title: 'Free CRM: Canada, Australia, New Zealand | Biscuit CRM',
    description: 'Free CRM and invoicing for small businesses in Canada, Australia and New Zealand: your own tax rates, dates and currency, and what it can’t do yet.',
    checked: '2027-01-01',
    updated: '2027-01-01',
  },
} as const;

export type Guide = (typeof GUIDES)[keyof typeof GUIDES];
/** The tags for a guide's page. */
export const guideMetadata = (g: Guide) => pageMetadata(g.path, g.title, g.description, 'article');

/** Facts about a guide for search engines: which page it is, where it sits, and when it changed. */
export const guideData = (g: Guide, site: string) => [
  { '@context': 'https://schema.org', '@type': 'WebPage', name: g.link, url: `${site}${g.path}`, description: g.description, dateModified: g.updated, inLanguage: 'en-GB', isPartOf: { '@type': 'WebSite', name: 'Biscuit CRM', url: `${site}/` } },
  { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Biscuit CRM', item: `${site}/` }, { '@type': 'ListItem', position: 2, name: g.link, item: `${site}${g.path}` }] },
];
