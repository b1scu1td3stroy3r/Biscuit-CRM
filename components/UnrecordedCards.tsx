'use client';

// "Stripe took this, but Biscuit doesn't have it": shown on Invoices and Take payments.

import React, { useState } from 'react';
import { formatMoney, ukDate } from '../packages/storage/src/invoicing';
import { forgetCard, recordCard, Unrecorded } from '../packages/storage/src/cardCheck';
import { home } from '../packages/storage/src/homeCurrency';

export default function UnrecordedCards({ found, canEdit, onDone }: { found: Unrecorded[]; canEdit: boolean; onDone: (id: string) => void }) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const run = async (u: Unrecorded, what: () => Promise<unknown>) => {
    setBusy(u.id);
    setError('');
    try { await what(); onDone(u.id); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(''); }
  };
  if (!found.length) return null;
  return (
    <div role="alert" className="space-y-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-100">
      <p className="font-bold">{found.length === 1 ? 'A card payment went through but isn’t recorded here' : `${found.length} card payments went through but aren’t recorded here`}</p>
      {found.map((u) => (
        <div key={u.id} className="flex flex-wrap items-center justify-between gap-2">
          <span>{formatMoney(u.amount, home())} from {u.customer}, for {u.number}, on {ukDate(u.date)}</span>
          {canEdit && (
            <span className="flex gap-2">
              <button type="button" disabled={!!busy} onClick={() => run(u, () => recordCard(u))} className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50">Record it</button>
              <button type="button" disabled={!!busy} onClick={() => run(u, () => forgetCard(u.id))} className="rounded-lg border border-slate-600 px-3 py-1.5 text-xs font-bold text-slate-200 hover:bg-slate-800 disabled:opacity-50">Not needed</button>
            </span>
          )}
        </div>
      ))}
      <p className="text-xs text-amber-200/80">Don’t charge the card again. Press Not needed if you’ve refunded it in Stripe, or already recorded it by hand.</p>
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
    </div>
  );
}
