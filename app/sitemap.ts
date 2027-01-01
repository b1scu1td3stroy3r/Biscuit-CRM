import type { MetadataRoute } from 'next';
import { GUIDES } from '../lib/guides';
import { SITE_URL } from '../lib/site';

/** Every page someone could land on from a search. Change a date when its page changes. */
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: `${SITE_URL}/`, lastModified: '2026-12-29' },
    ...Object.values(GUIDES).map((g) => ({ url: `${SITE_URL}${g.path}`, lastModified: g.updated })),
    { url: `${SITE_URL}/faq`, lastModified: '2026-12-29' },
    { url: `${SITE_URL}/about`, lastModified: '2026-12-29' },
    { url: `${SITE_URL}/accessibility`, lastModified: '2026-12-29' },
    { url: `${SITE_URL}/privacy`, lastModified: '2026-12-30' },
    { url: `${SITE_URL}/terms`, lastModified: '2026-12-29' },
  ];
}
