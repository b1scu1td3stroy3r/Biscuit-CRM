'use client';

// Where a company is and what it keeps its books in, for the business details form
// and Your companies. What a country changes is in packages/storage/src/country.ts.

import React, { useEffect, useState } from 'react';
import { COUNTRY_CHOICES, country, countryInfo, Where } from '../packages/storage/src/country';
import { currencyName, home, HOME_CURRENCIES, NO_TAX } from '../packages/storage/src/homeCurrency';
import { chooseCountry, hasAmounts } from '../packages/storage/src/homeCurrencyStore';

const box = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 disabled:opacity-50';
const label = 'block space-y-1 text-xs text-slate-300';

/** Choosing a country chooses its currency too. Someone who keeps books in another can change that after. */
export function CountryFields({ where, currency, onChange, disabled }: { where: Where; currency: string; onChange: (where: Where, currency: string) => void; disabled?: boolean }) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <label className={label}>Where it is
        <select value={where} disabled={disabled} onChange={(e) => { const w = e.target.value as Where; onChange(w, w === 'XX' ? currency : countryInfo(w).currency); }} className={box}>
          {COUNTRY_CHOICES.map((c) => <option key={c} value={c}>{countryInfo(c).name}</option>)}
        </select>
      </label>
      <label className={label}>Keeps its books in
        <select value={currency} disabled={disabled} onChange={(e) => onChange(where, e.target.value)} className={box}>{HOME_CURRENCIES.map((c) => <option key={c} value={c}>{currencyName(c)}</option>)}</select>
      </label>
    </div>
  );
}

/** The open company's own. Shows nothing once there are amounts in it, when it's settled. */
export function WhereWeAre() {
  const [open, setOpen] = useState(false);
  const [where, setWhere] = useState<Where>(country);
  const [currency, setCurrency] = useState(home);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { hasAmounts().then((yes) => setOpen(!yes), () => {}); }, []);
  if (!open) return null;
  const changed = where !== country() || currency !== home();
  const save = async () => {
    setBusy(true); setError('');
    try { await chooseCountry(where, currency); window.location.reload(); } catch (e) { setBusy(false); setError(e instanceof Error ? e.message : 'That didn’t work. Try again.'); }
  };
  return (
    <div className="space-y-2">
      <CountryFields where={where} currency={currency} disabled={busy} onChange={(w, c) => { setWhere(w); setCurrency(c); }} />
      {changed && (
        <div role="note" className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-100">
          {(where !== 'GB' || currency !== 'GBP') && <p>{NO_TAX}</p>}
          <p>Choose before you add anything with an amount. After that the currency is fixed.</p>
          <button type="button" disabled={busy} onClick={save} className="rounded-lg bg-amber-500 px-3 py-1.5 font-bold text-slate-950 disabled:opacity-50">{busy ? 'Saving…' : 'Use these, and load the page again'}</button>
        </div>
      )}
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
    </div>
  );
}
