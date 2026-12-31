'use client';

// Connects the business's own PayPal account in this browser. The app's secret
// is sent once to Biscuit CRM's server, which encrypts it into a cookie the page
// can't read (lib/paypalAccount.ts). It isn't kept in the page or in backups.

import React, { useCallback, useEffect, useState } from 'react';
import { ExternalLink, Unplug, Wallet } from 'lucide-react';
import { home, takesCards } from '../packages/storage/src/homeCurrency';

export type PayPalStatus = { connected: false } | { connected: true; mode: 'live' | 'sandbox'; idEnding: string };

const CHANGED = 'biscuit-paypal-changed';
/** That it's been connected here, so the server is only asked by the few who use it. */
const HERE = 'biscuit_paypal_here';
const note = (on: boolean) => { try { if (on) localStorage.setItem(HERE, '1'); else localStorage.removeItem(HERE); } catch { /* it's asked about next time */ } };
const noted = () => { try { return localStorage.getItem(HERE) === '1'; } catch { return true; } };

/** null while loading. */
export function usePayPal(): PayPalStatus | null {
  const [status, setStatus] = useState<PayPalStatus | null>(null);
  const refresh = useCallback(() => {
    if (!noted() || !takesCards()) { setStatus({ connected: false }); return; }
    fetch('/api/paypal/connection').then(async (r) => { if (!r.ok) throw new Error(); return r.json(); }).then((s) => { note(!!s?.connected); setStatus(s?.connected ? s : { connected: false }); }, () => setStatus({ connected: false }));
  }, []);
  useEffect(() => {
    refresh();
    window.addEventListener(CHANGED, refresh);
    return () => window.removeEventListener(CHANGED, refresh);
  }, [refresh]);
  return status;
}

const input = 'w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white font-mono focus:outline-hidden focus:border-sky-400';

export default function PayPalConnection({ status, canManage }: { status: PayPalStatus | null; canManage: boolean }) {
  const [clientId, setClientId] = useState('');
  const [secret, setSecret] = useState('');
  const [sandbox, setSandbox] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const send = async (init: RequestInit) => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/paypal/connection', init);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'That didn’t work. Try again.');
      setClientId('');
      setSecret('');
      note(!!data.connected);
      window.dispatchEvent(new Event(CHANGED));
    } catch (err) {
      setError(err instanceof Error && !(err instanceof TypeError) ? err.message : 'That didn’t work. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  if (!takesCards()) return <p className="text-xs text-slate-300">Biscuit CRM can’t take PayPal payments in {home()} yet.</p>;
  if (!status) return <p className="text-xs text-slate-400">Checking PayPal…</p>;

  if (status.connected) {
    return (
      <div className="space-y-3 text-xs text-slate-300">
        <p><b className="text-white">Your PayPal account is connected</b> in this browser, with the {status.mode} app ending <span className="font-mono">{status.idEnding}</span>. Payments go straight to your PayPal account.</p>
        {status.mode === 'sandbox' && <p className="text-amber-300">Sandbox: no real money moves, but invoices here are still marked as paid.</p>}
        <p className="text-slate-400">Go to Invoices and press <b>PayPal link</b> on one that’s owed.</p>
        {error && <p role="alert" className="text-rose-300">{error}</p>}
        {canManage && (
          <button type="button" disabled={busy} onClick={() => window.confirm('Disconnect PayPal in this browser? You’ll need the client ID and secret again to reconnect. Links you’ve already sent still work.') && send({ method: 'DELETE' })}
            className="px-3 py-2 rounded-xl border border-slate-700 text-slate-300 hover:text-white font-semibold inline-flex items-center gap-1.5 disabled:opacity-50">
            <Unplug className="w-3.5 h-3.5" /> Disconnect PayPal
          </button>
        )}
      </div>
    );
  }

  if (!canManage) return <p className="text-xs text-amber-300">PayPal isn’t connected in this browser. Ask your managing director or finance manager to connect it.</p>;

  return (
    <form
      onSubmit={(e) => { e.preventDefault(); send({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clientId, secret, mode: sandbox ? 'sandbox' : 'live' }) }); }}
      className="space-y-3 text-xs text-slate-300"
    >
      <p>Send customers a link to pay an invoice into <b className="text-white">your own PayPal business account</b>. Biscuit CRM takes no cut and never holds the money. PayPal charges its usual fee.</p>
      <ol className="list-decimal pl-4 space-y-1 text-slate-400">
        <li>Open <a href="https://developer.paypal.com/dashboard/applications/live" target="_blank" rel="noopener noreferrer" className="text-sky-300 underline inline-flex items-center gap-0.5">your PayPal apps <ExternalLink className="w-3 h-3" /></a>, switch to <b>Live</b> and make an app just for Biscuit CRM.</li>
        <li>Under its features, tick <b>Invoicing</b> and untick everything else it lets you.</li>
        <li>Copy its client ID and secret here, and keep the secret in your password manager. Signing out of Biscuit CRM disconnects it.</li>
      </ol>
      <label className="block space-y-1">
        <span className="font-semibold">Client ID</span>
        <input required value={clientId} onChange={(e) => setClientId(e.target.value)} autoComplete="off" spellCheck={false} className={input} />
      </label>
      <label className="block space-y-1">
        <span className="font-semibold">PayPal secret</span>
        <input required type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" spellCheck={false} className={input} />
      </label>
      <label className="flex gap-2 items-start"><input type="checkbox" checked={sandbox} onChange={(e) => setSandbox(e.target.checked)} className="mt-0.5" /> <span>This is a sandbox app, for trying it out with pretend money.</span></label>
      {error && <p role="alert" className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-300">{error}</p>}
      <button disabled={busy} className="px-4 py-2 rounded-xl bg-sky-700 hover:bg-sky-600 text-white font-bold inline-flex items-center gap-1.5 disabled:opacity-50">
        <Wallet className="w-3.5 h-3.5" /> {busy ? 'Checking with PayPal…' : 'Connect PayPal'}
      </button>
    </form>
  );
}
