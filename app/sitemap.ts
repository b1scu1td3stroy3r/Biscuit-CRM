import type { MetadataRoute } from 'next';
import { SITE_URL } from '../lib/site';

/** Every page someone could land on from a search. Change a date when its page changes. */
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: `${SITE_URL}/`, lastModified: '2026-12-26' },
    { url: `${SITE_URL}/privacy`, lastModified: '2026-12-23' },
    { url: `${SITE_URL}/terms`, lastModified: '2026-12-23' },
  ];
}
