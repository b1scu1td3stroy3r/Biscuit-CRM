import './globals.css';
import Script from 'next/script';
import React from 'react';
import SafetyNet from '../components/SafetyNet';

export const metadata = {
  title: 'Biscuit CRM 🍪',
  description: 'Business OS that runs on your own Google Workspace or Microsoft 365 storage',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <Script src="https://apis.google.com/js/api.js" strategy="afterInteractive" />
      </head>
      <body className="bg-slate-950 text-slate-100 min-h-screen antialiased">
        <SafetyNet>{children}</SafetyNet>
      </body>
    </html>
  );
}
