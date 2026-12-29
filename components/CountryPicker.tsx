'use client';

// Where a company is, what it keeps its books in and the clock it goes by, for the
// business details form and Your companies. What a country changes is in
// packages/storage/src/country.ts.

import React, { useEffect, useState } from 'react';
import { clockOutOfDate, COUNTRY_CHOICES, country, countryInfo, isZone, likelyZone, Where, zone, zonesFor } from '../packages/storage/src/country';
import { currencyName, home, HOME_CURRENCIES, NO_TAX } from '../packages/storage/src/homeCurrency';
import { chooseCountry, chooseZone, hasAmounts } from '../packages/storage/src/homeCurrencyStore';

const box = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 disabled:opacity-50';
const label = 'block space-y-1 text-xs text-slate-300';

/** Shows nothing for a country with one clock. */
function ClockField({ where, clock, onChange, disabled }: { where: Where; clock: string; onChange: (clock: string) => void; disabled?: boolean }) {
  const zones = zonesFor(where);
  if (zones.length < 2) return null;
  let now = '';
  try { now = new Date().toLocaleTimeString(countryInfo(where).locale, { timeZone: clock, hour: '2-digit', minute: '2-digit' }); } catch { /* shows without it */ }
  return (
    <div className="space-y-1 sm:col-span-2">
      <label className={label}>Time zone{now && `, where it’s ${now} now`}
        <select value={clock} disabled={disabled} onChange={(e) => onChange(e.target.value)} className={box}>{zones.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}</select>
      </label>
      {isZone(clock) && clockOutOfDate(clock) && <p role="alert" className="text-xs text-amber-200">This browser’s clocks are out of date: they stopped changing there in 2026, and it doesn’t know. Update it, or times will be an hour out in winter.</p>}
    </div>
  );
}

/** Choosing a country chooses its currency and clock too. Someone who keeps books in another currency can change that after. */
export function CountryFields({ where, currency, clock, onChange, disabled }: { where: Where; currency: string; clock: string; onChange: (where: Where, currency: string, clock: string) => void; disabled?: boolean }) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <label className={label}>Where it is
        <select value={where} disabled={disabled} onChange={(e) => { const w = e.target.value as Where; onChange(w, w === 'XX' ? currency : countryInfo(w).currency, likelyZone(w)); }} className={box}>
          {[...COUNTRY_CHOICES, ...(COUNTRY_CHOICES.includes(where) ? [] : [where])].map((c) => <option key={c} value={c}>{countryInfo(c).name}</option>)}
        </select>
      </label>
      <label className={label}>Keeps its books in
        <select value={currency} disabled={disabled} onChange={(e) => onChange(where, e.target.value, clock)} className={box}>{HOME_CURRENCIES.map((c) => <option key={c} value={c}>{currencyName(c)}</option>)}</select>
      </label>
      <ClockField where={where} clock={clock} disabled={disabled} onChange={(z) => onChange(where, currency, z)} />
      <p className="text-xs text-slate-400 sm:col-span-2">For now, Biscuit CRM isn’t offered in the European Economic Area, which includes Ireland, or in the United States.</p>
    </div>
  );
}

/** The open company's own. Once there are amounts in it, only the clock can change. */
export function WhereWeAre() {
  const [open, setOpen] = useState<boolean | null>(null);
  const [where, setWhere] = useState<Where>(country);
  const [currency, setCurrency] = useState(home);
  const [clock, setClock] = useState(zone);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { hasAmounts().then((yes) => setOpen(!yes), () => {}); }, []);
  if (open === null) return null;
  const moved = where !== country() || currency !== home(), changed = moved || clock !== zone();
  const save = async () => {
    setBusy(true); setError('');
    try { await (moved ? chooseCountry(where, currency, clock) : chooseZone(clock)); window.location.reload(); } catch (e) { setBusy(false); setError(e instanceof Error ? e.message : 'That didn’t work. Try again.'); }
  };
  return (
    <div className="space-y-2">
      {open ? <CountryFields where={where} currency={currency} clock={clock} disabled={busy} onChange={(w, c, z) => { setWhere(w); setCurrency(c); setClock(z); }} />
        : <ClockField where={where} clock={clock} disabled={busy} onChange={setClock} />}
      {!open && <p className="text-xs text-slate-400">This company already has amounts in it, so its country and currency can’t change: old dates and tax would change too. To keep books somewhere else, add another company.</p>}
      {changed && (
        <div role="note" className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-100">
          {moved && (where !== 'GB' || currency !== 'GBP') && <p>{NO_TAX}</p>}
          {moved && <p>Choose before you add anything with an amount. After that the currency is fixed.</p>}
          {!moved && <p>Shifts, booking hours and events keep the same times, on the new clock. Publish your booking pages and events again, so customers see it.</p>}
          <button type="button" disabled={busy} onClick={save} className="rounded-lg bg-amber-500 px-3 py-1.5 font-bold text-slate-950 disabled:opacity-50">{busy ? 'Saving…' : 'Use these, and load the page again'}</button>
        </div>
      )}
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
    </div>
  );
}
