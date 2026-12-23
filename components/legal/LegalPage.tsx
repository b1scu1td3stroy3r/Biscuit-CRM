import React from 'react';

// Shared layout for the privacy notice and terms: plain, readable, no app chrome.
export default function LegalPage({ title, updated, children }: { title: string; updated: string; children: React.ReactNode }) {
  return (
    <main className="max-w-3xl mx-auto px-6 py-12 text-slate-200 leading-relaxed">
      <p className="text-sm"><a href="/" className="text-amber-400 underline">← Back to Biscuit CRM</a></p>
      <h1 className="text-3xl font-bold text-white mt-6">{title}</h1>
      <p className="text-sm text-slate-400 mt-1">Last updated {updated}</p>
      <div className="mt-8 space-y-6 [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:text-white [&_h2]:mt-10 [&_ul]:list-disc [&_ul]:pl-6 [&_ul]:space-y-1 [&_a]:text-amber-400 [&_a]:underline">
        {children}
      </div>
    </main>
  );
}
