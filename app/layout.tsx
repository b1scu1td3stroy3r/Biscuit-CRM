import './globals.css';
import React from 'react';
import { connection } from 'next/server';
import SafetyNet from '../components/SafetyNet';

export const metadata = {
  title: 'Biscuit CRM 🍪',
  description: 'Business OS that runs on your own Google Workspace or Microsoft 365 storage',
};

// Rendered per request so each page gets a fresh Content-Security-Policy nonce (proxy.ts).
export default async function RootLayout({ children }: { children: React.ReactNode }) {
  await connection();
  return (
    <html lang="en">
      <body className="bg-slate-950 text-slate-100 min-h-screen antialiased">
        <SafetyNet>{children}</SafetyNet>
      </body>
    </html>
  );
}
