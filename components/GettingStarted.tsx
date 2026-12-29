'use client';

// First sign-in: a short checklist that gets a business to a working, safe
// setup. Each step checks the real data, so it ticks itself off.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Circle, X } from 'lucide-react';
import { liveQuery } from 'dexie';
import { db } from '../packages/storage/src/db';
import { BUSINESS_DETAILS_EVENT, loadInvoiceSettings, saveSettingsForm, InvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { newestVerifiedBackup } from '../packages/storage/src/driveBackup';
import { mailStatus, MailStatus } from '../packages/storage/src/mailer';
import { connectGoogleMail } from '../packages/storage/src/googleSession';
import type { Identity } from '../packages/storage/src/identity';
import { loadLock } from '../lib/appLock';
import { SetPasscode } from './PasscodeCard';
import { connectMicrosoftMail } from '../packages/storage/src/microsoftSync';
import { WhereWeAre } from './CountryPicker';
import { country, here } from '../packages/storage/src/country';
import { NO_TAX, ukTax } from '../packages/storage/src/homeCurrency';

const KEY = 'biscuit_setup';
type Skips = Partial<Record<'data' | 'team' | 'mail' | 'passcode', true>>;

interface Props {
  identity: Identity | null;
  onOpen: (what: 'customer' | 'invoice' | 'quotes' | 'import' | 'roster') => void;
}

export default function GettingStarted({ identity, onOpen }: Props) {
  const [state, setState] = useState<{ dismissed?: boolean; skipped: Skips } | null>(null);
  const [settings, setSettings] = useState<InvoiceSettings | null>(null);
  const [counts, setCounts] = useState({ customers: 0, sales: 0, team: 0 });
  const [backedUp, setBackedUp] = useState(false);
  const [mail, setMail] = useState<MailStatus>({ provider: null, canSend: false });
  const [editing, setEditing] = useState(false);
  const [locking, setLocking] = useState(false);
  // Steps tick off as soon as the records are there.
  useEffect(() => {
    const sub = liveQuery(() => Promise.all([db.contacts.count(), db.invoices.count(), db.quotes.count(), db.employees.count()])).subscribe({
      next: ([customers, invoices, quotes, team]) => setCounts({ customers, sales: invoices + quotes, team }), error: () => {},
    });
    return () => sub.unsubscribe();
  }, []);
  const [form, setForm] = useState({ name: '', address: '', vatNumber: '', sortCode: '', accountNumber: '' });

  const open = useRef(false);
  useEffect(() => { open.current = editing; }, [editing]);

  const refresh = useCallback(async () => {
    const saved: any = (await db.settings.get(KEY).catch(() => null))?.value;
    setState({ dismissed: !!saved?.dismissed, skipped: saved?.skipped || {} });
    const s = await loadInvoiceSettings();
    setSettings(s);
    setForm({ name: s.company.name || '', address: s.company.address || '', vatNumber: s.company.vatNumber || '', sortCode: s.company.sortCode || '', accountNumber: s.company.accountNumber || '' });
    setBackedUp(!!newestVerifiedBackup());
    mailStatus().then(setMail).catch(() => {});
  }, []);

  useEffect(() => {
    refresh();
    const again = () => { if (!open.current) refresh(); }; // not over what they're typing
    window.addEventListener('biscuit:backup-verified', again);
    window.addEventListener('focus', again);
    window.addEventListener(BUSINESS_DETAILS_EVENT, again);
    return () => { window.removeEventListener('biscuit:backup-verified', again); window.removeEventListener('focus', again); window.removeEventListener(BUSINESS_DETAILS_EVENT, again); };
  }, [refresh]);

  const persist = async (next: { dismissed?: boolean; skipped: Skips }) => {
    setState(next);
    await db.settings.put({ key: KEY, value: next, updatedAt: new Date().toISOString() } as any);
  };

  if (!state || !settings || state.dismissed) return null;
  const skip = (k: keyof Skips) => persist({ ...state, skipped: { ...state.skipped, [k]: true } });

  const link = 'text-amber-300 underline';
  const later = 'text-slate-400 underline';
  const nameOnly = identity?.provider === 'local';
  const cloud = identity?.provider === 'google' || identity?.provider === 'microsoft';
  /** `go` is the main action, shown as a button on whichever step comes next. */
  type Step = { id: string; title: string; text: string; done: boolean; go: string; onGo: () => void; also?: React.ReactNode };
  const steps: Step[] = [
    {
      id: 'business',
      title: 'Your business details',
      text: 'Name, address and bank details. They go on your invoices.',
      done: !!(settings.company.name && settings.company.address),
      go: 'Add them', onGo: () => setEditing(true),
    },
    {
      id: 'customer',
      title: 'Your first customer',
      text: 'Add one now, or bring them all in from a spreadsheet, Xero, QuickBooks or another CRM.',
      done: counts.customers > 0,
      go: 'Add a customer', onGo: () => onOpen('customer'),
      also: <button onClick={() => onOpen('import')} className={link}>Import instead</button>,
    },
    {
      id: 'invoice',
      title: 'Your first invoice',
      text: 'Fill it in and save it as a draft. Nothing is sent until you say so.',
      done: counts.sales > 0 || !!state.skipped.data,
      go: 'Make an invoice', onGo: () => onOpen('invoice'),
      also: <><button onClick={() => onOpen('quotes')} className={link}>Start with a quote</button> · <button onClick={() => skip('data')} className={later}>Later</button></>,
    },
    // A sole trader has no team to add.
    ...(identity?.personal ? [] : [{
      id: 'team',
      title: 'Add your team',
      text: 'Who works here and who they report to, for leave approvals and the org chart.',
      done: counts.team > 1 || !!state.skipped.team,
      go: 'Add people', onGo: () => onOpen('roster'),
      also: <button onClick={() => skip('team')} className={later}>It’s just me</button>,
    }]),
    {
      id: 'backup',
      title: 'Turn on backups',
      text: 'Your data lives in this browser, so clearing it would lose everything. A backup in your own Google Drive, OneDrive, folder or server means you can get it back.',
      done: backedUp,
      go: 'Back up now', onGo: () => window.dispatchEvent(new Event('biscuit:open-backups')),
    },
    ...(nameOnly ? [{
      id: 'passcode',
      title: 'Set a passcode',
      text: 'You sign in with just your name, so anyone using this browser could type it and open your data.',
      done: !!loadLock().pinHash || !!state.skipped.passcode,
      go: 'Set a passcode', onGo: () => setLocking(true),
      also: <button onClick={() => skip('passcode')} className={later}>Not now</button>,
    }] : []),
    ...(cloud ? [{
      id: 'mail',
      title: 'Let Biscuit CRM send email',
      text: 'Invoices and reminders go from your own mailbox. Without this, they open in your email app.',
      done: mail.canSend || !!state.skipped.mail,
      go: 'Allow', onGo: () => (identity?.provider === 'google' ? connectGoogleMail() : connectMicrosoftMail()),
      also: <button onClick={() => skip('mail')} className={later}>Not now</button>,
    }] : []),
  ];
  const next = steps.find(s => !s.done)?.id;
  const done = steps.filter(s => s.done).length;

  return (
    <section className="mb-6 p-5 rounded-2xl border border-amber-500/30 bg-amber-500/5" aria-label="Getting started">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-sm font-bold text-white">Getting started · {done} of {steps.length} done</h2>
          <p className="text-xs text-slate-400 mt-0.5">From here to your first invoice takes a few minutes.</p>
        </div>
        <button onClick={() => persist({ ...state, dismissed: true })} className="text-xs text-slate-400 hover:text-white inline-flex items-center gap-1" title="Hide this checklist">{done === steps.length ? 'Done, hide this' : 'Hide'} <X className="w-3.5 h-3.5" /></button>
      </div>
      <div className="mt-3 h-1.5 rounded-full bg-slate-800 overflow-hidden"><div className="h-full bg-amber-400" style={{ width: `${(done / steps.length) * 100}%` }} /></div>
      <ol className={`mt-4 grid gap-3 ${steps.length === 6 ? 'md:grid-cols-3' : 'md:grid-cols-5'}`}>
        {steps.map(s => (
          <li key={s.id} className={`p-3 rounded-xl border text-xs ${s.done ? 'border-emerald-500/30 bg-emerald-500/5' : s.id === next ? 'border-amber-500/70 bg-slate-950/60' : 'border-slate-800 bg-slate-950/60'}`}>
            <div className="flex items-center gap-1.5 font-bold text-white">{s.done ? <CheckCircle2 className="w-4 h-4 text-emerald-400" /> : <Circle className="w-4 h-4 text-slate-500" />} {s.title}</div>
            <p className="text-xs text-slate-400 mt-1">{s.text}</p>
            {!s.done && (
              <div className="mt-2 text-xs space-y-1.5">
                <button onClick={s.onGo} className={s.id === next ? 'block w-full rounded-lg bg-amber-500 hover:bg-amber-400 px-3 py-2 text-sm font-bold text-slate-950' : link}>{s.go}</button>
                {s.also && <div>{s.also}</div>}
              </div>
            )}
          </li>
        ))}
      </ol>

      {locking && <div className="fixed inset-0 z-50 overflow-y-auto"><SetPasscode onDone={() => { setLocking(false); refresh(); }} /></div>}
      {editing && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-start justify-center p-4" role="dialog" aria-modal="true" aria-label="Business details">
          <form
            className="w-full max-w-md mt-16 rounded-2xl bg-slate-900 border border-slate-700 p-5 space-y-3"
            onSubmit={async e => {
              e.preventDefault();
              if (!form.name.trim()) return;
              const next = { ...settings, company: { ...settings.company, ...Object.fromEntries(Object.entries(form).map(([k, v]) => [k, v.trim()])) } };
              await saveSettingsForm(next, settings);
              setEditing(false);
              refresh();
            }}
          >
            <div className="flex items-center justify-between"><h3 className="text-sm font-bold text-white">Your business</h3><button type="button" onClick={() => setEditing(false)} aria-label="Close"><X className="w-4 h-4 text-slate-400" /></button></div>
            <WhereWeAre />
            {([['name', 'Business name'], ['address', 'Address'], ['vatNumber', `${here().taxNumber ?? ''} (leave empty if you’re not registered)`], ['sortCode', here().bankCode ?? ''], ['accountNumber', 'Account number']] as const).filter(([k]) => (k === 'vatNumber' ? ukTax() || (country() !== 'GB' && country() !== 'XX' && !!here().taxNumber) : k === 'sortCode' ? country() !== 'XX' && here().bankCode : k === 'accountNumber' ? country() !== 'XX' && !here().ibanOnly : true)).map(([k, label]) => (
              <label key={k} className="block space-y-1 text-[11px] text-slate-400">{label}
                {k === 'address'
                  ? <textarea rows={2} className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200" value={form[k]} placeholder={here().addressExample} onChange={e => setForm({ ...form, [k]: e.target.value })} />
                  : <input className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200" value={form[k]} required={k === 'name'} onChange={e => setForm({ ...form, [k]: e.target.value })} />}
              </label>
            ))}
            <p className="text-[10px] text-slate-500">You can change these any time in Finance → Invoices → Invoice settings. {ukTax() ? 'Without a VAT number, new invoices start with no VAT.' : `${country() === 'XX' || here().ibanOnly ? 'Add your IBAN there too. ' : ''}${NO_TAX}`}</p>
            <div className="flex justify-end gap-2"><button type="button" onClick={() => setEditing(false)} className="px-3 py-1.5 rounded-lg bg-slate-800 text-slate-300 text-xs">Cancel</button><button className="px-3 py-1.5 rounded-lg bg-amber-500 text-slate-950 text-xs font-bold">Save</button></div>
          </form>
        </div>
      )}
    </section>
  );
}
