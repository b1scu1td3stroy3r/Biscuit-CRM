import type { MetadataRoute } from 'next';
import { SITE_DESCRIPTION } from '../lib/site';

/** Lets people put Biscuit CRM on a phone's home screen, or install it on a computer, from the browser. See docs/install.md. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/', name: 'Biscuit CRM', short_name: 'Biscuit CRM', description: SITE_DESCRIPTION, lang: 'en-GB',
    start_url: '/', scope: '/', display: 'standalone', background_color: '#020617', theme_color: '#020617', categories: ['business', 'finance', 'productivity'],
    icons: [
      { src: '/app-icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/app-icon-512.png', sizes: '512x512', type: 'image/png' },
      // Android cuts icons to its own shape, so this one has room round the edge.
      { src: '/app-icon-cut-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
