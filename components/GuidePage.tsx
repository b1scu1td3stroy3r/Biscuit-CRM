import React from 'react';
import { headers } from 'next/headers';
import BiscuitLogo from './BiscuitLogo';
import DisplayButton from './DisplaySettings';
import { Guide, guideData, GUIDES } from '../lib/guides';
import { SITE_URL } from '../lib/site';
import { NOT_ADVICE } from './Questions';
import { REPO } from '../lib/supportLinks';

const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** A page someone finds by searching: plain HTML, one column, and a way to try Biscuit CRM. */
export default async function GuidePage({ guide, heading, intro, sources, children }: { guide: Guide; heading: string; intro: string; sources: [string, string][]; children: React.ReactNode }) {
  const nonce = (await headers()).get('x-nonce') || undefined;
  return (
    <div className="bg-slate-950 text-slate-100">
      <script type="application/ld+json" nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: JSON.stringify(guideData(guide, SITE_URL)).replace(/</g, '\\u003c') }} />
      <header className="max-w-6xl mx-auto px-5 sm:px-8 py-5 flex items-center justify-between gap-3 sm:gap-6">
        <a href="/" className="slab flex items-center gap-2.5 text-xl font-bold"><BiscuitLogo className="w-8 h-8" /> Biscuit CRM</a>
        <DisplayButton className="ml-auto" />
        <a href="/#start" className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-bold">Try it free</a>
      </header>
      <main className="max-w-3xl mx-auto px-5 sm:px-8 pt-8 sm:pt-14 pb-16">
        <h1 className="slab text-[2rem] leading-[1.15] sm:text-5xl sm:leading-[1.1] font-extrabold">{heading}</h1>
        <p className="mt-6 text-lg text-slate-300 leading-relaxed">{intro}</p>
        <p role="note" className="mt-6 rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 text-sm text-slate-300">{NOT_ADVICE}</p>
        <div className="guide mt-4 leading-relaxed text-slate-300 [&_h2]:text-2xl sm:[&_h2]:text-3xl [&_h2]:font-bold [&_h2]:text-slate-100 [&_h2]:mt-14 [&_h2]:mb-4 [&_h3]:text-lg [&_h3]:font-semibold [&_h3]:text-slate-100 [&_h3]:mt-7 [&_h3]:mb-1 [&_p]:my-4 [&_ul]:list-disc [&_ul]:pl-6 [&_ul]:my-4 [&_ul]:space-y-2 [&_ol]:list-decimal [&_ol]:pl-6 [&_ol]:my-4 [&_ol]:space-y-3 [&_li]:pl-1 [&_strong]:text-slate-100 [&_a]:text-amber-400 [&_a]:underline">
          {children}
        </div>
        <section aria-label="Try Biscuit CRM" className="mt-16 rounded-2xl bg-amber-500 text-slate-950 p-6 sm:p-8">
          <h2 className="slab text-2xl sm:text-3xl font-extrabold">Try it on a made-up business first</h2>
          <p className="mt-3 leading-relaxed">Look around with sample data. There’s nothing to sign up for, and it’s deleted when you leave.</p>
          <a href="/#start" className="mt-5 inline-block px-5 py-3 rounded-xl bg-slate-950 hover:bg-slate-800 text-white font-bold">Open Biscuit CRM</a>
        </section>
        <section className="mt-14 text-sm text-slate-400 leading-relaxed [&_a]:underline [&_a]:text-slate-300">
          <h2 className="text-base font-semibold text-slate-200">Where this comes from</h2>
          <p className="mt-2">Rules checked on {day(guide.checked)}. They change, so follow the links before you act on anything important. This is general information{guide.path === GUIDES.abroad.path ? '' : ' for UK businesses'}, not advice about yours.</p>
          <ul className="mt-3 space-y-1">{sources.map(([label, href]) => <li key={href}><a href={href} target="_blank" rel="noopener noreferrer">{label}</a></li>)}</ul>
        </section>
      </main>
      <footer className="border-t border-slate-800">
        <ul className="max-w-6xl mx-auto px-5 sm:px-8 py-8 flex flex-wrap gap-x-6 gap-y-3 text-sm text-slate-300 [&_a]:underline">
          <li><a href="/">Front page</a></li>
          {Object.values(GUIDES).filter((g) => g.path !== guide.path).map((g) => <li key={g.path}><a href={g.path}>{g.link}</a></li>)}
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
