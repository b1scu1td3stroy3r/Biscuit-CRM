'use client';

// Help and support: report a problem, suggest an improvement, report a
// security problem privately, or read the guides. Reports open on GitHub with
// only safe details filled in (lib/supportLinks.ts).

import React, { useEffect, useState } from 'react';
import { BookOpen, Bug, LifeBuoy, Lightbulb, ShieldAlert } from 'lucide-react';
import { DONATE_URL, GUIDES_URL, SECURITY_REPORT_URL, SUPPORT_EMAIL, issueUrl } from '../lib/supportLinks';
import { type Agreed, agreedBy } from '../lib/terms';
import { accountOf, loadIdentity } from '../packages/storage/src/identity';
import { saveReceipt } from './AgreeTerms';
import pkg from '../package.json';

export default function SupportCard({ screen }: { screen: string }) {
  const details = () => ({ screen, version: pkg.version, userAgent: typeof navigator === 'undefined' ? '' : navigator.userAgent });
  const [agreed, setAgreed] = useState<Agreed>();
  useEffect(() => { const me = loadIdentity(); setAgreed(me ? agreedBy(accountOf(me)) : undefined); }, []);
  const link = 'flex items-start gap-2.5 p-3 rounded-xl border border-slate-800 bg-slate-950/60 hover:border-slate-600 hover:bg-slate-900 transition text-left';
  return (
    <section aria-label="Help and support" className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
      <div>
        <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2"><LifeBuoy className="w-4 h-4 text-amber-400" /> Help and support</h3>
        <p className="text-xs text-slate-400">Problems and ideas go to Biscuit CRM’s GitHub page, where they’re public: please don’t include customer, staff or business data. You’ll need a free GitHub account to post.</p>
      </div>
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2">
        <a className={link} href={issueUrl('problem', details())} target="_blank" rel="noopener noreferrer" onClick={(e) => { e.currentTarget.href = issueUrl('problem', details()); }}>
          <Bug className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
          <span><span className="block text-xs font-semibold text-slate-100">Report a problem</span><span className="block text-[11px] text-slate-400">Something isn’t working. Your Biscuit CRM version, browser and this screen are filled in for you.</span></span>
        </a>
        <a className={link} href={issueUrl('idea', details())} target="_blank" rel="noopener noreferrer" onClick={(e) => { e.currentTarget.href = issueUrl('idea', details()); }}>
          <Lightbulb className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
          <span><span className="block text-xs font-semibold text-slate-100">Suggest an improvement</span><span className="block text-[11px] text-slate-400">An idea that would make Biscuit CRM work better for you.</span></span>
        </a>
        <a className={link} href={SECURITY_REPORT_URL} target="_blank" rel="noopener noreferrer">
          <ShieldAlert className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" />
          <span><span className="block text-xs font-semibold text-slate-100">Report a security problem</span><span className="block text-[11px] text-slate-400">Private: only Biscuit CRM’s maintainer sees it. Use this if you could see data you shouldn’t.</span></span>
        </a>
        <a className={link} href={GUIDES_URL} target="_blank" rel="noopener noreferrer">
          <BookOpen className="w-4 h-4 text-sky-300 shrink-0 mt-0.5" />
          <span><span className="block text-xs font-semibold text-slate-100">Read the guides</span><span className="block text-[11px] text-slate-400">How Biscuit CRM works, where your data lives, and step-by-step set-up.</span></span>
        </a>
      </div>
      <p className="text-[11px] text-slate-500">Biscuit CRM {pkg.version} · free and open source. If it’s useful to you, you can <a href={DONATE_URL} target="_blank" rel="noopener noreferrer" className="underline hover:text-slate-300">chip in towards running costs</a>, such as hosting and the domain. It’s optional and unlocks nothing: every feature stays free.</p>
      <p className="text-[11px] text-slate-400 flex flex-wrap gap-x-4 gap-y-1 [&_a]:underline [&_a:hover]:text-slate-200">
        <a href="/faq" target="_blank" rel="noopener noreferrer">Questions and answers</a>
        <a href="/about" target="_blank" rel="noopener noreferrer">About Biscuit CRM</a>
        <a href="/accessibility" target="_blank" rel="noopener noreferrer">Accessibility</a>
        <a href="/privacy" target="_blank" rel="noopener noreferrer">Privacy notice</a>
        <a href="/terms" target="_blank" rel="noopener noreferrer">Terms of use</a>
        {agreed && <button type="button" className="underline hover:text-slate-200" onClick={() => saveReceipt(agreed, (localStorage.getItem('biscuit_crm_company_name') || '').trim())}>Save my terms receipt</button>}
        <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
      </p>
    </section>
  );
}
