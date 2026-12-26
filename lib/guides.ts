// lib/guides.ts
//
// The pages people find by searching. One list, so the front page, the sitemap
// and the pages themselves can't disagree. `checked` is when its facts were last
// compared with GOV.UK and HMRC: change it only after doing that again.

export const GUIDES = {
  invoicing: {
    path: '/free-invoicing-sole-traders',
    link: 'Free invoicing for sole traders',
    title: 'Free Invoicing for Sole Traders in the UK | Biscuit CRM',
    description: 'What a UK sole trader’s invoice must include, when to add VAT, what to do about late payers, and how to send invoices free with Biscuit.',
    checked: '2026-12-26',
  },
  vat: {
    path: '/making-tax-digital-vat',
    link: 'Making Tax Digital for VAT',
    title: 'Making Tax Digital for VAT: Free Software | Biscuit CRM',
    description: 'What Making Tax Digital for VAT asks of you, how Biscuit works out and sends a VAT return, and what to know before relying on it.',
    checked: '2026-12-26',
  },
  moving: {
    path: '/moving-from-xero-or-quickbooks',
    link: 'Moving from Xero or QuickBooks',
    title: 'Moving From Xero or QuickBooks, Step by Step | Biscuit CRM',
    description: 'What to export from Xero or QuickBooks, what comes across to Biscuit and what doesn’t, and how to switch without losing records you must keep.',
    checked: '2026-12-26',
  },
} as const;

export type Guide = (typeof GUIDES)[keyof typeof GUIDES];
/** The tags for a guide's page. */
export const guideMetadata = (g: Guide) => ({
  title: g.title,
  description: g.description,
  alternates: { canonical: g.path },
  openGraph: { type: 'article' as const, siteName: 'Biscuit CRM', locale: 'en_GB', title: g.title, description: g.description, url: g.path, images: '/opengraph-image.png' },
});
