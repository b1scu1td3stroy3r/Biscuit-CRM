'use client';

// Asks for the terms of use to be agreed to before Biscuit opens: once for each
// person in each business, and again when the terms change in a way that matters
// (lib/terms.ts). Nothing syncs or backs up until then. Anyone who'd rather not
// agree can still take their records with them.

import React, { useState } from 'react';
import { ScrollText } from 'lucide-react';
import { MAINTAINER } from '../lib/supportLinks';
import { agreeToTerms, LIABILITY_CAP, TERMS_CHANGES, termsFor } from '../lib/terms';
import { backupFile } from '../packages/storage/src/driveBackup';
import type { Account } from '../packages/storage/src/workspace';

interface Props { who: Account | null; hasRecords: boolean; onSignOut: () => void; children: React.ReactNode }

export default function AgreeTerms({ who, hasRecords, onSignOut, children }: Props) {
  const [, redraw] = useState(0);
  const [problem, setProblem] = useState('');
  if (!who) return children;
  const now = termsFor(who);
  if (now === 'agreed') return children;
  const update = now === 'changed' || hasRecords;

  const save = async () => {
    setProblem('');
    try {
      const { name, body } = await backupFile();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([body], { type: 'application/json' }));
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    } catch (e) { setProblem(e instanceof Error ? e.message : 'That didn’t save. Try again.'); }
  };
  const agree = (e: React.FormEvent) => {
    e.preventDefault();
    try { agreeToTerms(who); redraw((n) => n + 1); } catch { setProblem('This browser wouldn’t save that you agreed. Check it isn’t blocking storage for this site.'); }
  };
  const link = (href: string, text: string) => <a href={href} target="_blank" rel="noopener noreferrer" className="text-amber-400 underline">{text}</a>;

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
          <p>The main points of the {link('/terms', 'terms of use')}. “I” means {MAINTAINER}, who runs Biscuit.</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>Biscuit is free and comes as it is. I’m not responsible for losses from using it, as far as the law allows. If that doesn’t hold, the most I’d owe you is {LIABILITY_CAP}.</li>
            <li>Check VAT returns, payments and other figures before you rely on them. Biscuit isn’t professional advice.</li>
            <li>Keep your own backups.</li>
            <li>Personal data that passes through Biscuit’s server is covered by the {link('/terms#processing', 'data processing terms')}. The {link('/privacy', 'privacy notice')} says what does.</li>
          </ul>
        </div>
        <label className="flex items-start gap-2.5 rounded-xl border border-slate-700 bg-slate-950 p-3 text-sm">
          <input type="checkbox" required className="mt-1 h-4 w-4 shrink-0" />
          <span>I agree to the terms of use, including the data processing terms, for myself and any business I use Biscuit for. I’m allowed to agree for it, or someone who is has already agreed.</span>
        </label>
        {problem && <p role="alert" className="text-sm text-rose-400">{problem}</p>}
        <button className="w-full rounded-xl bg-amber-500 px-4 py-3 font-bold text-slate-950 hover:bg-amber-400">Agree and open Biscuit</button>
        <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
          <button type="button" onClick={onSignOut} className="py-1 text-slate-300 underline hover:text-white">Not now, sign out</button>
          {hasRecords && <button type="button" onClick={save} className="py-1 text-slate-300 underline hover:text-white">Save a copy of my records</button>}
        </div>
      </form>
    </main>
  );
}
