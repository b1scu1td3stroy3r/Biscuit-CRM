'use client';

// For a lost or stolen computer: ends the person's Google and Microsoft sign-ins with
// Biscuit on every computer (lib/signedOut.ts), then says what else to do, because
// some things can only be ended somewhere else.

import React, { useEffect, useRef, useState } from 'react';
import { ShieldAlert, X } from 'lucide-react';
import { isPersonalEmail, loadIdentity } from '../packages/storage/src/identity';
import { ukTax } from '../packages/storage/src/homeCurrency';
import { ENDED_EVENT, ENDED_NOTE, microsoftWasEnded } from '../packages/storage/src/microsoftSync';

export const OPEN_SIGN_OUT_EVERYWHERE = 'biscuit:open-sign-out-everywhere';
type Result = 'done' | 'no_drive' | 'failed';
type Answer = { google?: Result; microsoft?: Result };
const LABEL = { google: 'Google', microsoft: 'Microsoft' } as const;

const Out = ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href} target="_blank" rel="noopener noreferrer" className="font-semibold text-sky-300 underline">{children}</a>;

export default function SignOutEverywhere({ onSignOut }: { onSignOut: () => void }) {
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<Answer | null>(null), [error, setError] = useState('');
  const close = useRef<HTMLButtonElement>(null);
  const who = loadIdentity(), cloud = who?.provider === 'google' || who?.provider === 'microsoft';

  useEffect(() => {
    const show = () => { setAnswer(null); setError(''); setOpen(true); };
    window.addEventListener(OPEN_SIGN_OUT_EVERYWHERE, show);
    return () => window.removeEventListener(OPEN_SIGN_OUT_EVERYWHERE, show);
  }, []);
  useEffect(() => { if (open) close.current?.focus(); }, [open]);
  // Done on another computer. Someone who only backs up to OneDrive from here stays signed in with their own account.
  useEffect(() => {
    const over = () => {
      if (loadIdentity()?.provider !== 'microsoft') return;
      try { sessionStorage.setItem(ENDED_NOTE, '1'); } catch {}
      onSignOut();
    };
    window.addEventListener(ENDED_EVENT, over);
    if (microsoftWasEnded()) over();
    return () => window.removeEventListener(ENDED_EVENT, over);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!open) return null;
  const results = answer ? (Object.entries(answer) as ['google' | 'microsoft', Result][]) : [];
  const done = results.filter(([, r]) => r === 'done').map(([p]) => LABEL[p]), left = results.filter(([, r]) => r !== 'done');
  const go = async () => {
    setBusy(true); setError('');
    try {
      const res = await fetch('/api/auth/everywhere', { method: 'POST' });
      if (res.status === 401) throw new Error('This computer isn’t connected to Google or Microsoft just now. Sign out, sign in again, then come back here.');
      if (!res.ok) throw new Error('Biscuit CRM couldn’t do that just now. Try again in a minute.');
      const next = await res.json() as Answer;
      // One that was done before stays done: its cookie has gone, so a second try can't mention it.
      setAnswer((was) => ({ ...was, ...next }));
    } catch (e) { setError(e instanceof TypeError ? 'You’re offline, or Biscuit CRM can’t be reached. Nothing has been signed out.' : e instanceof Error ? e.message : String(e)); }
    setBusy(false);
  };
  // Part of it may have worked, so this computer signs out too rather than carry on half connected.
  const leave = () => (done.length ? onSignOut() : setOpen(false));
  const button = 'rounded-lg px-4 py-2 text-sm font-bold disabled:opacity-50';
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 md:items-center md:p-6">
      <div role="dialog" aria-modal="true" aria-labelledby="everywhere-h" className="max-h-[88vh] w-full max-w-xl space-y-4 overflow-y-auto rounded-t-2xl border border-slate-700 bg-slate-900 p-5 text-sm text-slate-300 md:rounded-2xl">
        <div className="flex items-center justify-between">
          <h2 id="everywhere-h" className="flex items-center gap-2 text-lg font-bold text-white"><ShieldAlert className="h-5 w-5 text-amber-400" /> Sign out everywhere</h2>
          <button ref={close} type="button" onClick={leave} disabled={busy} aria-label="Close" className="rounded-lg p-2 text-slate-300 hover:bg-slate-800"><X className="h-5 w-5" /></button>
        </div>
        {!cloud && !answer ? (
          <p>You don’t sign in with Google or Microsoft here, so there’s nothing for Biscuit CRM to end. {who?.provider === 'server' ? 'Change your password, or remove the app password, on your own server: that stops every computer that uses it.' : 'What you’ve typed in is only on this computer.'}</p>
        ) : done.length ? (
          <>
            <p role="status" className="font-semibold text-emerald-300">Your {done.join(' and ')} sign-in with Biscuit CRM has ended on every computer, including this one.</p>
            <p>A computer that’s in use can carry on for up to an hour, until the pass it already has runs out.</p>
          </>
        ) : !answer && (
          <>
            <p>For a lost or stolen computer. It ends your {who?.provider === 'google' ? 'Google' : 'Microsoft'} sign-in with Biscuit CRM on every computer, so none of them can sync, back up, send email or use your calendar until you sign in again. You’ll be signed out here too.</p>
            <p><b className="text-white">It can’t delete what’s already on a computer.</b> Someone who can get into it could still read the records kept in its browser.</p>
          </>
        )}
        {left.length > 0 && <div role="alert" className="space-y-1 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-amber-100">
          {left.map(([p, r]) => <p key={p}>{r === 'no_drive' ? <>Your Microsoft account has no OneDrive, which Biscuit CRM needs for this. Your {isPersonalEmail(who?.email || '') ? <Out href="https://account.live.com/consent/Manage">Microsoft account page</Out> : 'IT admin can end your sessions in Microsoft Entra, or you can from'} {!isPersonalEmail(who?.email || '') && <Out href="https://mysignins.microsoft.com/">My Sign-Ins</Out>} {isPersonalEmail(who?.email || '') && 'can remove Biscuit CRM instead.'}</> : `${LABEL[p]} couldn’t be reached, so that sign-in hasn’t ended. Try again in a minute.`}</p>)}
        </div>}
        {answer && <div>
          <p className="font-semibold text-white">If a computer was lost or stolen, do these too:</p>
          <ul className="mt-2 list-disc space-y-1.5 pl-5">
            <li>Change your {done.join(' and ') || 'Google or Microsoft'} password, and use that company’s own page to sign out the lost computer.</li>
            <li>If you’d connected Stripe on it, <Out href="https://dashboard.stripe.com/apikeys">expire the key in Stripe</Out>.</li>
            <li>If you’d connected PayPal on it, <Out href="https://developer.paypal.com/dashboard/applications/live">change or delete that app’s secret in PayPal</Out>.</li>
            {ukTax() && <li>If you’d connected HMRC on it, <Out href="https://www.gov.uk/permission-software-tax-information">take away Biscuit CRM’s permission at HMRC</Out>.</li>}
            <li>Try Windows, Google or Apple’s “find my device”. It may be able to lock or wipe it.</li>
            <li>If it had customers’ or staff details on it, you may have to tell {ukTax() ? <Out href="https://ico.org.uk/for-organisations/report-a-breach/">the ICO</Out> : 'your data protection regulator'}, sometimes within 72 hours.</li>
          </ul>
        </div>}
        {error && <p role="alert" className="text-rose-300">{error}</p>}
        <div className="flex justify-end gap-2">
          {done.length > 0 && !left.some(([, r]) => r === 'failed') ? <button type="button" onClick={onSignOut} className={`${button} bg-amber-500 text-slate-950`}>Finish</button> : <>
            <button type="button" onClick={leave} disabled={busy} className={`${button} text-slate-300`}>{answer || !cloud ? 'Close' : 'Cancel'}</button>
            {cloud && <button type="button" onClick={go} disabled={busy} className={`${button} bg-rose-600 text-white`}>{busy ? 'Signing out…' : answer ? 'Try again' : 'Sign out everywhere'}</button>}
          </>}
        </div>
      </div>
    </div>
  );
}
