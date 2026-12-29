'use client';

// Asks for the terms of use to be agreed to before Biscuit CRM opens: once for each
// person in each business, and again when the terms change in a way that matters
// (lib/terms.ts). Nothing syncs or backs up until then. Anyone who'd rather not
// agree can still take their records with them. Afterwards it offers a receipt,
// because the only other record is in this browser.

import React, { useState } from 'react';
import { ScrollText } from 'lucide-react';
import { MAINTAINER, PRIVACY_EMAIL } from '../lib/supportLinks';
import { type Agreed, agreeToTerms, LIABILITY_CAP, TERMS_CHANGES, TERMS_TICK, termsFor, termsReceipt } from '../lib/terms';
import { backupFile } from '../packages/storage/src/driveBackup';
import type { Account } from '../packages/storage/src/workspace';

interface Props { who: Account | null; hasRecords: boolean; onSignOut: () => void; children: React.ReactNode }

const saveAs = (name: string, body: string, type: string) => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([body], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
};
export const saveReceipt = (a: Agreed, business: string) => saveAs(`Biscuit CRM terms receipt ${a.version}.txt`, termsReceipt(a, business), 'text/plain');
/** An email to me, for them to read and send themselves. */
export const receiptEmail = (a: Agreed, business: string) => `mailto:${PRIVACY_EMAIL}?subject=${encodeURIComponent('Address for notices, and our terms receipt')}&body=${encodeURIComponent(`Please email this address about a data breach or a change to who handles our data:\n\n\n${termsReceipt(a, business)}`)}`;

/** So a screen reader says what happened when the form goes. */
const focusOnce = (h: HTMLHeadingElement | null) => h?.focus();

export default function AgreeTerms({ who, hasRecords, onSignOut, children }: Props) {
  const [done, setDone] = useState<Agreed | null>(null);
  const [problem, setProblem] = useState('');
  if (!who) return children;
  const now = termsFor(who);
  if (now === 'agreed' && !done) return children;
  const update = now === 'changed' || hasRecords;

  const save = async () => {
    setProblem('');
    try {
      const { name, body } = await backupFile();
      saveAs(name, body, 'application/json');
    } catch (e) { setProblem(e instanceof Error ? e.message : 'That didn’t save. Try again.'); }
  };
  const agree = (e: React.FormEvent) => {
    e.preventDefault();
    try { setDone(agreeToTerms(who)); } catch { setProblem('This browser wouldn’t save that you agreed. Check it isn’t blocking storage for this site.'); }
  };
  const link = (href: string, text: string) => <a href={href} target="_blank" rel="noopener noreferrer" className="text-amber-400 underline">{text}</a>;

  const business = done ? (localStorage.getItem('biscuit_crm_company_name') || '').trim() : '';
  if (done) return (
    <main className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center px-6 py-14">
      <section aria-labelledby="agreed-title" className="w-full max-w-lg p-6 rounded-2xl bg-slate-900 border border-slate-800 shadow-2xl space-y-4">
        <h1 id="agreed-title" tabIndex={-1} ref={focusOnce} className="text-lg font-bold flex items-center gap-2 outline-none"><ScrollText className="w-5 h-5 text-amber-400" aria-hidden="true" /> Thanks, that’s agreed</h1>
        <p className="text-sm text-slate-300">Keep a receipt. This is only remembered in your browser, and I don’t get a copy. You can save it later from Help and support.</p>
        <button type="button" onClick={() => saveReceipt(done, business)} className="w-full rounded-xl border border-slate-600 px-4 py-3 font-semibold hover:bg-slate-800">Save my receipt</button>
        <p className="text-sm text-slate-300"><strong className="text-slate-100">Using it for a business?</strong> <a href={receiptEmail(done, business)} className="text-amber-400 underline">Email me an address for notices</a>, so I can tell you about a data breach or a change to who handles your data. It opens in your email with your receipt filled in, for you to check and send.</p>
        <button type="button" onClick={() => setDone(null)} className="w-full rounded-xl bg-amber-500 px-4 py-3 font-bold text-slate-950 hover:bg-amber-400">Open Biscuit CRM</button>
      </section>
    </main>
  );

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center px-6 py-14">
      <form onSubmit={agree} aria-labelledby="terms-title" className="w-full max-w-lg p-6 rounded-2xl bg-slate-900 border border-slate-800 shadow-2xl space-y-4">
        <h1 id="terms-title" className="text-lg font-bold flex items-center gap-2"><ScrollText className="w-5 h-5 text-amber-400" aria-hidden="true" /> {update ? 'The terms have changed' : 'Before you start'}</h1>
        {update && (
          <div className="space-y-2 text-sm text-slate-300">
            <p>Your records are as you left them. What’s new:</p>
            <ul className="list-disc space-y-1 pl-5">{TERMS_CHANGES.map((c) => <li key={c}>{c}</li>)}</ul>
          </div>
        )}
        <div className="space-y-2 text-sm text-slate-300">
          <p>The main points of the {link('/terms', 'terms of use')}. “I” means {MAINTAINER}, who runs Biscuit CRM.</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>Biscuit CRM is free and comes as it is. I’m not responsible for losses from using it, as far as the law allows. If that doesn’t hold, the most I’d owe you is {LIABILITY_CAP}.</li>
            <li>Check VAT returns, payments and other figures before you rely on them. Biscuit CRM isn’t professional advice.</li>
            <li>Keep your own backups.</li>
            <li>Personal data that passes through Biscuit CRM’s server is covered by the {link('/terms#processing', 'data processing terms')}. The {link('/privacy', 'privacy notice')} says what does.</li>
          </ul>
        </div>
        <label className="flex items-start gap-2.5 rounded-xl border border-slate-700 bg-slate-950 p-3 text-sm">
          <input type="checkbox" required className="mt-1 h-4 w-4 shrink-0" />
          <span>{TERMS_TICK}</span>
        </label>
        {problem && <p role="alert" className="text-sm text-rose-400">{problem}</p>}
        <button className="w-full rounded-xl bg-amber-500 px-4 py-3 font-bold text-slate-950 hover:bg-amber-400">Agree to the terms</button>
        <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
          <button type="button" onClick={onSignOut} className="py-1 text-slate-300 underline hover:text-white">Not now, sign out</button>
          {hasRecords && <button type="button" onClick={save} className="py-1 text-slate-300 underline hover:text-white">Save a copy of my records</button>}
        </div>
      </form>
    </main>
  );
}
