'use client';

// One person's companies: which is open, moving to another, adding one, and
// bringing one back from a backup. Each is separate in every way: see
// packages/storage/src/workspace.ts.

import React, { useEffect, useRef, useState } from 'react';
import { Building2, Check, Loader2, Plus, X } from 'lucide-react';
import { CountryFields, WhereWeAre } from './CountryPicker';
import { country, countryInfo, here, locale, Where, taxWord } from '../packages/storage/src/country';
import { findBackedUpCompanies, goToCompany, myCompanies, type FoundCompany } from '../packages/storage/src/companySwitch';
import { accountOf, loadIdentity } from '../packages/storage/src/identity';
import { addCompany, companiesOf, workspaceSettings, type Company } from '../packages/storage/src/workspace';
import { cardCurrency } from '../packages/storage/src/cardCurrencies';
import { currencyName, home, NO_TAX, UK_SHAPED, ukTax } from '../packages/storage/src/homeCurrency';
import { hasAmounts } from '../packages/storage/src/homeCurrencyStore';
import { patchCompany } from '../packages/storage/src/invoiceSettings';

const COLOURS = ['bg-amber-400', 'bg-sky-400', 'bg-emerald-400', 'bg-fuchsia-400', 'bg-rose-400', 'bg-violet-400', 'bg-lime-400', 'bg-cyan-400'];
const dot = (i: number) => <span aria-hidden className={`h-2.5 w-2.5 shrink-0 rounded-full ${COLOURS[i % COLOURS.length]}`} />;

/** The open company's name and colour. Always on show when there's more than one, so nobody works in the wrong one. */
export function CompanyBadge({ onOpen, always }: { onOpen: () => void; always?: boolean }) {
  const list = myCompanies(), i = list.findIndex((c) => c.current);
  if (i < 0 || (list.length < 2 && !always)) return null;
  return (
    <button type="button" onClick={onOpen} aria-haspopup="dialog" className="inline-flex max-w-full items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-sm font-semibold text-slate-100 hover:border-amber-500/60">
      {list.length > 1 ? dot(i) : <Building2 className="h-3.5 w-3.5 text-slate-400" />}
      <span className="truncate">{list[i].name || 'Your company'}</span>
      <span className="text-xs font-normal text-slate-400 underline">{list.length > 1 ? 'Switch' : 'Companies'}</span>
    </button>
  );
}

const lastBackup = (id: string): string | null => {
  const s = workspaceSettings(id);
  const at = ['', '_microsoft', '_folder', '_webdav'].map((p) => { try { return JSON.parse(s.getItem(`biscuit_last_verified_backup${p}`) || 'null')?.verifiedAt as string | undefined; } catch { return undefined; } }).filter(Boolean).sort();
  return at.at(-1) ?? null;
};

export default function Companies({ open, onClose, onSetups }: { open: boolean; onClose: () => void; onSetups?: () => void }) {
  const [list, setList] = useState<Company[]>([]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [mine, setMine] = useState('');
  const [currency, setCurrency] = useState('GBP');
  const [where, setWhere] = useState<Where>('GB');
  const [clock, setClock] = useState('Europe/London');
  /** Whether the open company could still change: null until it's been looked up. */
  const [fixed, setFixed] = useState<boolean | null>(null);
  const [changing, setChanging] = useState(false);
  const [found, setFound] = useState<{ found: FoundCompany[]; looked: string[]; missed: string[] } | null>(null);
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    setList(myCompanies()); setError(''); setFound(null); setName(''); setCurrency('GBP'); setWhere('GB'); setClock('Europe/London'); setChanging(false); setFixed(null);
    hasAmounts().then(setFixed, () => setFixed(true));
    const back = document.activeElement as HTMLElement | null;
    close.current?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('keydown', key); back?.focus?.(); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!open) return null;

  const run = async (what: string, fn: () => Promise<void>) => {
    setBusy(what); setError('');
    try { await fn(); } catch (e: any) { setBusy(''); setError(e?.message || 'That didn’t work. Try again.'); setList(myCompanies()); }
  };
  const go = (id: string) => run(id, async () => { await goToCompany(id); window.location.replace('/'); });
  const add = (called: string, from?: string) => run(from || 'add', async () => {
    const me = loadIdentity();
    if (!me) throw new Error('Sign in first.');
    const account = accountOf(me);
    const id = addCompany(account, called, from, from ? 'GBP' : currency, from ? 'GB' : where, from || where === 'GB' ? undefined : clock); // a backup brings its own
    setList(companiesOf(account));
    setName('');
    await goToCompany(id);
    window.location.replace('/');
  });
  const unnamed = list.some((c) => c.current && !c.name);
  const box = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100';
  const button = 'rounded-lg px-4 py-2 text-sm font-bold disabled:opacity-50';
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 md:items-center md:p-6" onClick={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="companies-h" className="max-h-[88vh] w-full max-w-xl space-y-5 overflow-y-auto rounded-t-2xl border border-slate-700 bg-slate-900 p-5 md:rounded-2xl">
        <div className="flex items-center justify-between">
          <h2 id="companies-h" className="flex items-center gap-2 text-lg font-bold"><Building2 className="h-5 w-5 text-amber-400" /> Your companies</h2>
          <button ref={close} onClick={onClose} aria-label="Close" className="rounded-lg p-2 text-slate-300 hover:bg-slate-800"><X className="h-5 w-5" /></button>
        </div>
        <p className="text-sm text-slate-300">Each company is completely separate: its own customers, books, {taxWord()} number, invoice numbers, stock, team and backups. Nothing is copied from one to another.</p>
        <ul className="space-y-2" aria-label="Companies in this browser">
          {list.map((c, i) => {
            const at = lastBackup(c.id);
            return (
              <li key={c.id} className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 ${c.current ? 'border-amber-500/50 bg-amber-500/5' : 'border-slate-800 bg-slate-950'}`}>
                <div className="min-w-0">
                  <p className="flex items-center gap-2 font-semibold text-slate-100">{dot(i)} <span className="truncate">{c.name || 'Not named yet'}</span></p>
                  <p className="mt-0.5 text-xs text-slate-400">{at ? `Last backed up ${new Date(at).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' })}` : 'Never backed up'}{(c.currency !== 'GBP' || list.some((x) => x.currency !== 'GBP')) && ` · Books in ${currencyName(c.currency)}`}{(c.country !== 'GB' || list.some((x) => x.country !== 'GB')) && ` · ${countryInfo(c.country).name}`}</p>
                </div>
                {c.current
                  ? <span className="flex items-center gap-1 text-xs font-semibold text-amber-300"><Check className="h-4 w-4" /> Open now</span>
                  : <button disabled={!!busy} onClick={() => go(c.id)} aria-label={`Open ${c.name}`} className={`${button} bg-amber-500 text-slate-950 hover:bg-amber-400`}>{busy === c.id ? 'Opening…' : 'Open'}</button>}
              </li>
            );
          })}
        </ul>
        {list.length > 1 && <p className="text-xs text-slate-400">To see their figures side by side: Money or Finance, then For your accountant, then Part of a group.</p>}
        {error && <p role="alert" className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">{error}</p>}
        <div className="rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs text-slate-300">
          <strong className="text-slate-100">Only the company that’s open is working.</strong> The others don’t sync, back up, send reminders or collect enquiries until you open them. {ukTax() ? 'HMRC and Stripe disconnect' : 'Stripe disconnects'} each time you switch, so one company’s {ukTax() && 'tax and '}payments can’t go through the other. Connect them again when you need them.
        </div>
        {fixed === false && !unnamed && (changing ? (
          <WhereWeAre />
        ) : <button type="button" onClick={() => setChanging(true)} className="text-left text-xs text-slate-400 underline hover:text-white">This company is {country() === 'XX' ? 'outside the countries Biscuit CRM knows' : `in ${here().name}`} and keeps its books in {currencyName(home())}. Change it, while there are no amounts in it</button>)}
        {fixed && !unnamed && <WhereWeAre />}
        {unnamed ? (
          <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); run('name', async () => { await patchCompany({ name: mine.trim() }); setList(myCompanies()); setBusy(''); }); }}>
            <label className="block text-sm font-semibold text-slate-100" htmlFor="company-mine">First, what’s this company called?</label>
            <p className="text-xs text-slate-400">So you can tell them apart. It goes on your invoices too.</p>
            <div className="flex gap-2"><input id="company-mine" value={mine} maxLength={80} onChange={(e) => setMine(e.target.value)} className={box} /><button disabled={!!busy || !mine.trim()} className={`${button} bg-amber-500 text-slate-950`}>Save</button></div>
          </form>
        ) : (
          <>
            <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); add(name); }}>
              <label className="block text-sm font-semibold text-slate-100" htmlFor="company-new">Add a company</label>
              <div className="flex gap-2">
                <input id="company-new" value={name} maxLength={80} placeholder="Its name" onChange={(e) => setName(e.target.value)} className={box} />
                <button disabled={!!busy || !name.trim()} className={`${button} flex items-center gap-1 whitespace-nowrap bg-amber-500 text-slate-950 hover:bg-amber-400`}>{busy === 'add' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Add and open</button>
              </div>
              <CountryFields where={where} currency={currency} clock={clock} onChange={(w, c, z) => { setWhere(w); setCurrency(c); setClock(z); }} />
              {(currency !== 'GBP' || where !== 'GB') && <p role="note" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-100">{NO_TAX} Payroll, CIS and online subscriptions aren’t there either{cardCurrency(currency) ? '' : ', and Biscuit CRM can’t take card payments in that currency'}. {UK_SHAPED} You can still invoice in any currency. The currency can’t be changed once there’s an amount in it.</p>}
              <p className="text-xs text-slate-400">It starts empty, with the same passcode if you have one. Set up its backups, and encryption if you use it, before you put real records in.</p>
              {onSetups && <button type="button" disabled={!!busy} onClick={onSetups} className="text-left text-sm text-slate-300 underline hover:text-white disabled:opacity-50">Setting up the same things for each one? Set-ups to reuse</button>}
            </form>
            <div className="space-y-2">
              <button type="button" disabled={!!busy} onClick={() => run('look', async () => { setFound(await findBackedUpCompanies()); setBusy(''); })} className="text-left text-sm text-slate-300 underline hover:text-white disabled:opacity-50">{busy === 'look' ? 'Looking…' : 'Used another company on a different computer? Look in your backups'}</button>
              {found && (
                <div role="status" className="space-y-2 text-sm text-slate-300">
                  {found.found.map((c) => (
                    <div key={c.company} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950 px-4 py-3">
                      <span><strong className="text-slate-100">{c.name}</strong><span className="block text-xs text-slate-400">{c.where}, {new Date(c.createdAt).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' })}</span></span>
                      <button disabled={!!busy} onClick={() => add(c.name, c.company)} className={`${button} border border-slate-600 text-slate-100 hover:border-amber-500`}>{busy === c.company ? 'Opening…' : 'Add it here'}</button>
                    </div>
                  ))}
                  {found.found.length > 0 && <p className="text-xs text-slate-400">It opens empty. Then restore its backup from Backups: Google Drive and OneDrive offer it by themselves, and for a folder or your own server, choose it again first.</p>}
                  {!found.found.length && <p className="text-xs text-slate-400">{found.looked.length ? `No other companies in ${found.looked.join(', ')}.` : 'Nowhere to look yet. Connect Google Drive, OneDrive, your folder or your own server in Backups first.'}</p>}
                  {found.missed.length > 0 && <p className="text-xs text-amber-200">Biscuit CRM couldn’t look in {found.missed.join(', ')}.</p>}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
