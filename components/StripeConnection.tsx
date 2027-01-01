'use client';

// Connects the business's own Stripe account in this browser. The secret key is
// sent once to Biscuit's server, which encrypts it into a cookie the page can't
// read (lib/stripeAccount.ts); it isn't kept anywhere in the page or in backups.

import React, { useCallback, useEffect, useState } from 'react';
import { CreditCard, ExternalLink, Unplug } from 'lucide-react';
import { home, takesCards } from '../packages/storage/src/homeCurrency';

export type StripeStatus = { connected: false } | { connected: true; mode: 'live' | 'test'; publishableKey: string; keyEnding: string; moto: boolean };

const CHANGED = 'biscuit-stripe-changed';
/** Whether it's connected here, once the server's been asked, so most people are only asked about once. */
const HERE = 'biscuit_stripe_here';
const note = (on: boolean) => { try { localStorage.setItem(HERE, on ? '1' : '0'); } catch { /* it's asked about next time */ } };
const knownOff = () => { try { return localStorage.getItem(HERE) === '0'; } catch { return false; } };

/** null while loading. */
export function useStripeAccount(): [StripeStatus | null, () => void] {
  const [status, setStatus] = useState<StripeStatus | null>(null);
  const refresh = useCallback(() => {
    if (knownOff()) { setStatus({ connected: false }); return; }
    fetch('/api/stripe/connection').then(async (r) => { if (!r.ok) throw new Error(); return r.json(); }).then((s) => { note(!!s?.connected); setStatus(s?.connected && takesCards() ? s : { connected: false }); }, () => setStatus({ connected: false }));
  }, []);
  useEffect(() => {
    refresh();
    window.addEventListener(CHANGED, refresh);
    return () => window.removeEventListener(CHANGED, refresh);
  }, [refresh]);
  return [status, refresh];
}

const input = 'w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white font-mono focus:outline-hidden focus:border-purple-400';

export default function StripeConnection({ status, canManage }: { status: StripeStatus | null; canManage: boolean }) {
  const [publishableKey, setPublishableKey] = useState('');
  const [secretKey, setSecretKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const send = async (init: RequestInit) => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/stripe/connection', init);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'That didn’t work. Try again.');
      setPublishableKey('');
      setSecretKey('');
      note(!!data.connected);
      window.dispatchEvent(new Event(CHANGED));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That didn’t work. Try again.');
    } finally {
      setBusy(false);
    }
  };

  if (!takesCards()) return <p className="text-xs text-slate-300">Biscuit CRM can’t take card payments in {home()} yet. You can still record a card payment you took another way.</p>;
  if (!status) return <p className="text-xs text-slate-400">Checking Stripe…</p>;

  if (status.connected) {
    return (
      <div className="space-y-3 text-xs text-slate-300">
        <p>
          <b className="text-white">Your Stripe account is connected</b> in this browser, with the {status.mode} key ending <span className="font-mono">{status.keyEnding}</span>. Payments go straight to your Stripe account{home() !== 'GBP' && `, in ${home()}`}.
        </p>
        {status.mode === 'test' && <p className="text-amber-300">Test mode: no real money moves.</p>}
        {canManage && (
          <label className="flex gap-2 items-start">
            <input type="checkbox" checked={status.moto} disabled={busy} onChange={(e) => send({ method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ moto: e.target.checked }) })} className="mt-0.5" />
            <span>Stripe has switched on phone payments (MOTO) for my account.</span>
          </label>
        )}
        <p className="text-slate-400">{status.moto ? 'Phone payments are flagged to the bank as phone payments (MOTO).' : 'Phone payments (MOTO) are off, so the customer’s bank may ask them to approve the payment in their banking app.'}</p>
        {error && <p role="alert" className="text-rose-300">{error}</p>}
        {canManage && (
          <button type="button" disabled={busy} onClick={() => window.confirm('Disconnect Stripe in this browser? You’ll need the key again to reconnect. To stop the key working everywhere, expire it in Stripe.') && send({ method: 'DELETE' })}
            className="px-3 py-2 rounded-xl border border-slate-700 text-slate-300 hover:text-white font-semibold inline-flex items-center gap-1.5 disabled:opacity-50">
            <Unplug className="w-3.5 h-3.5" /> Disconnect
          </button>
        )}
      </div>
    );
  }

  if (!canManage) return <p className="text-xs text-amber-300">Card payments aren’t connected in this browser. Ask your managing director or finance manager to connect Stripe.</p>;

  return (
    <form
      onSubmit={(e) => { e.preventDefault(); send({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ publishableKey, secretKey }) }); }}
      className="space-y-3 text-xs text-slate-300"
    >
      <p>Take card payments into <b className="text-white">your own Stripe account</b>. Biscuit CRM takes no cut and never holds the money.</p>
      <ol className="list-decimal pl-4 space-y-1 text-slate-400">
        <li>
          Open your <a href="https://dashboard.stripe.com/apikeys" target="_blank" rel="noopener noreferrer" className="text-purple-300 underline inline-flex items-center gap-0.5">Stripe API keys <ExternalLink className="w-3 h-3" /></a> and choose <b>Create secret key</b>.
        </li>
        <li>Allow <b>Payment Intents: Write</b>. To send customers a link to pay an invoice, or sell places at events, also allow <b>Payment Links: Write</b> and <b>Checkout Sessions: Read</b>. To charge saved cards for repeat invoices, also allow <b>Payment Methods: Write</b> and <b>Customers: Read</b>. Nothing else.</li>
        <li>Save it in your password manager: Stripe shows a live key once, and signing out of Biscuit CRM disconnects it.</li>
      </ol>
      <label className="block space-y-1">
        <span className="font-semibold">Publishable key</span>
        <input required value={publishableKey} onChange={(e) => setPublishableKey(e.target.value)} placeholder="pk_live_…" autoComplete="off" spellCheck={false} className={input} />
      </label>
      <label className="block space-y-1">
        <span className="font-semibold">Limited secret key</span>
        <input required type="password" value={secretKey} onChange={(e) => setSecretKey(e.target.value)} placeholder="rk_live_…" autoComplete="off" spellCheck={false} className={input} />
      </label>
      {error && <p role="alert" className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-300">{error}</p>}
      <button disabled={busy} className="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold inline-flex items-center gap-1.5 disabled:opacity-50">
        <CreditCard className="w-3.5 h-3.5" /> {busy ? 'Checking with Stripe…' : 'Connect Stripe'}
      </button>
    </form>
  );
}
