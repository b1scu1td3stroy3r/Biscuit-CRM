import React from 'react';
import BiscuitLogo from '../BiscuitLogo';
import DisplayButton from '../DisplaySettings';
import { REPO } from '../../lib/supportLinks';

// Shared layout for About, Questions, the privacy notice and the terms: plain and readable.
export default function LegalPage({ title, updated, children }: { title: string; updated?: string; children: React.ReactNode }) {
  return (
    <div className="bg-slate-950 text-slate-200">
      <header className="max-w-6xl mx-auto px-5 sm:px-8 py-5 flex items-center justify-between gap-3 sm:gap-6">
        <a href="/" className="slab flex items-center gap-2.5 text-xl font-bold text-slate-100"><BiscuitLogo className="w-8 h-8" /> Biscuit CRM</a>
        <DisplayButton className="ml-auto" />
        <a href="/" className="text-sm underline text-slate-300 hover:text-white">Open Biscuit CRM</a>
      </header>
      <main className="max-w-3xl mx-auto px-5 sm:px-8 pt-8 pb-16 leading-relaxed">
        <h1 className="slab text-[2rem] leading-[1.15] sm:text-5xl sm:leading-[1.1] font-extrabold text-white">{title}</h1>
        {updated && <p className="text-sm text-slate-400 mt-3">Last updated {updated}</p>}
        <div className="mt-8 space-y-4 [&_h2]:text-2xl [&_h2]:font-bold [&_h2]:text-white [&_h2]:mt-12 [&_h2]:scroll-mt-6 [&_h3]:text-lg [&_h3]:font-semibold [&_h3]:text-white [&_h3]:mt-7 [&_ul]:list-disc [&_ul]:pl-6 [&_ul]:space-y-2 [&_strong]:text-slate-100 [&_a]:text-amber-400 [&_a]:underline [&_th]:text-left [&_th]:align-top [&_th]:py-3 [&_th]:pr-4 [&_th]:font-semibold [&_th]:text-slate-100 [&_td]:align-top [&_td]:py-3 [&_td]:pr-4 [&_tr]:border-b [&_tr]:border-slate-800">
          {children}
        </div>
      </main>
      <footer className="border-t border-slate-800">
        <ul className="max-w-6xl mx-auto px-5 sm:px-8 py-8 flex flex-wrap gap-x-6 gap-y-3 text-sm text-slate-300 [&_a]:underline">
          <li><a href="/">Front page</a></li>
          <li><a href="/faq">Questions</a></li>
          <li><a href="/about">About Biscuit CRM</a></li><li><a href="/accessibility">Accessibility</a></li>
          <li><a href="/privacy">Privacy</a></li>
          <li><a href="/terms">Terms</a></li>
          <li><a href={REPO} target="_blank" rel="noopener noreferrer">See the code</a></li>
        </ul>
      </footer>
    </div>
  );
}
