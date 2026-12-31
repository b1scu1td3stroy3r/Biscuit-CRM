import './globals.css';
import React from 'react';
import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import { connection } from 'next/server';
import localFont from 'next/font/local';
import { PageHelp } from '../components/DisplaySettings';
import SafetyNet from '../components/SafetyNet';
import { DISPLAY_SCRIPT } from '../lib/display';
import { SITE_DESCRIPTION, SITE_TITLE, SITE_URL } from '../lib/site';

/** Headlines on the front page. Hepta Slab, SIL Open Font Licence (fonts/hepta-slab-LICENSE.txt). */
const slab = localFont({ src: './fonts/hepta-slab-latin-wght-normal.woff2', variable: '--font-slab', weight: '100 900', display: 'swap', preload: false });

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  openGraph: { type: 'website', siteName: 'Biscuit CRM', locale: 'en_GB', title: SITE_TITLE, description: SITE_DESCRIPTION, url: '/' },
  twitter: { card: 'summary_large_image' },
};

export const viewport: Viewport = { themeColor: '#020617' };

// Rendered per request so each page gets a fresh Content-Security-Policy nonce (proxy.ts).
export default async function RootLayout({ children }: { children: React.ReactNode }) {
  await connection();
  const nonce = (await headers()).get('x-nonce') || undefined;
  return (
    <html lang="en-GB" className={slab.variable} suppressHydrationWarning>
      <body className="bg-slate-950 text-slate-100 min-h-screen antialiased">
        <script nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: DISPLAY_SCRIPT }} />
        <PageHelp />
        <SafetyNet>{children}</SafetyNet>
      </body>
    </html>
  );
}
