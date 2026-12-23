'use client';

// First sign-in: a short checklist that gets a business to a working, safe
// setup. Each step checks the real data, so it ticks itself off.

import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Circle, X } from 'lucide-react';
import { db } from '../packages/storage/src/db';
import { loadInvoiceSettings, saveInvoiceSettings, InvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { getLastVerifiedBackup } from '../packages/storage/src/driveBackup';
import { mailStatus, MailStatus } from '../packages/storage/src/mailer';
import { connectGoogleMail } from '../packages/storage/src/googleSession';
import { connectMicrosoftMail } from '../packages/storage/src/microsoftSync';

const KEY = 'biscuit_setup';
type Skips = Partial<Record<'data' | 'team' | 'mail', true>>;

interface Props {
  onOpen: (view: 'import' | 'roster') => void;
}

export default function GettingStarted({ onOpen }: Props) {
  const [state, setState] = useState<{ dismissed?: boolean; skipped: Skips } | null>(null);
  const [settings, setSettings] = useState<InvoiceSettings | null>(null);
  const [counts, setCounts] = useState({ data: 0, team: 0 });
  const [backedUp, setBackedUp] = useState(false);
  const [mail, setMail] = useState<MailStatus>({ provider: null, canSend: false });
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ name: '', address: '', vatNumber: '', sortCode: '', accountNumber: '' });

  const refresh = useCallback(async () => {
    const saved: any = (await db.settings.get(KEY).catch(() => null))?.value;
    setState({ dismissed: !!saved?.dismissed, skipped: saved?.skipped || {} });
    const s = await loadInvoiceSettings();
    setSettings(s);
    setForm({ name: s.company.name || '', address: s.company.address || '', vatNumber: s.company.vatNumber || '', sortCode: s.company.sortCode || '', accountNumber: s.company.accountNumber || '' });
    const [contacts, invoices, stock, staff] = await Promise.all([db.contacts.count(), db.invoices.count(), db.inventory.count(), db.employees.count()]);
    setCounts({ data: contacts + invoices + stock, team: staff });
    setBackedUp(!!(getLastVerifiedBackup('google') || getLastVerifiedBackup('microsoft')));
    mailStatus().then(setMail).catch(() => {});
  }, []);

  useEffect(() => {
    refresh();
    const again = () => refresh();
    window.addEventListener('biscuit:backup-verified', again);
    window.addEventListener('focus', again);
    return () => { window.removeEventListener('biscuit:backup-verified', again); window.removeEventListener('focus', again); };
  }, [refresh]);

  const persist = async (next: { dismissed?: boolean; skipped: Skips }) => {
    setState(next);
    await db.settings.put({ key: KEY, value: next, updatedAt: new Date().toISOString() } as any);
  };

  if (!state || !settings || state.dismissed) return null;
  const skip = (k: keyof Skips) => persist({ ...state, skipped: { ...state.skipped, [k]: true } });

  const steps = [
    {
      id: 'business',
      title: 'Your business details',
      text: 'Name, address, VAT number and bank details. They go on invoices and emails.',
      done: !!(settings.company.name && settings.company.address),
      action: <button onClick={() => setEditing(true)} className="text-amber-300 underline">Add them</button>,
    },
    {
      id: 'data',
      title: 'Bring your data in',
      text: 'Customers, invoices, stock: from a spreadsheet, or an export from Xero, QuickBooks or another CRM.',
      done: counts.data > 0 || !!state.skipped.data,
      action: <><button onClick={() => onOpen('import')} className="text-amber-300 underline">Import</button> · <button onClick={() => skip('data')} className="text-slate-400 underline">Starting fresh</button></>,
    },
    {
      id: 'team',
      title: 'Add your team',
      text: 'Who works here and who they report to, for leave approvals and the org chart.',
      done: counts.team > 1 || !!state.skipped.team,
      action: <><button onClick={() => onOpen('roster')} className="text-amber-300 underline">Add people</button> · <button onClick={() => skip('team')} className="text-slate-400 underline">It’s just me</button></>,
    },
    {
      id: 'backup',
      title: 'Turn on backups',
      text: 'Your data lives in this browser. A backup in your own Google Drive, OneDrive, folder or server means you can always get it back.',
      done: backedUp,
      action: <button onClick={() => window.dispatchEvent(new Event('biscuit:open-backups'))} className="text-amber-300 underline">Back up now</button>,
    },
    {
      id: 'mail',
      title: 'Let Biscuit send email',
      text: 'Invoices, reminders and campaigns go from your own mailbox.',
      done: mail.canSend || !!state.skipped.mail,
      action: mail.provider ? <><button onClick={() => (mail.provider === 'google' ? connectGoogleMail() : connectMicrosoftMail())} className="text-amber-300 underline">Allow</button> · <button onClick={() => skip('mail')} className="text-slate-400 underline">Not now</button></> : null,
    },
  ];
  const done = steps.filter(s => s.done).length;

  return (
    <section className="mb-6 p-5 rounded-2xl border border-amber-500/30 bg-amber-500/5" aria-label="Getting started">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-sm font-bold text-white">Getting started · {done} of {steps.length} done</h2>
          <p className="text-xs text-slate-400 mt-0.5">A few minutes now and Biscuit is ready for real work.</p>
        </div>
        <button onClick={() => persist({ ...state, dismissed: true })} className="text-xs text-slate-400 hover:text-white inline-flex items-center gap-1" title="Hide this checklist">{done === steps.length ? 'Done, hide this' : 'Hide'} <X className="w-3.5 h-3.5" /></button>
      </div>
      <div className="mt-3 h-1.5 rounded-full bg-slate-800 overflow-hidden"><div className="h-full bg-amber-400" style={{ width: `${(done / steps.length) * 100}%` }} /></div>
      <ol className="mt-4 grid md:grid-cols-5 gap-3">
        {steps.map(s => (
          <li key={s.id} className={`p-3 rounded-xl border text-xs ${s.done ? 'border-emerald-500/30 bg-emerald-500/5' : 'border-slate-800 bg-slate-950/60'}`}>
            <div className="flex items-center gap-1.5 font-bold text-white">{s.done ? <CheckCircle2 className="w-4 h-4 text-emerald-400" /> : <Circle className="w-4 h-4 text-slate-500" />} {s.title}</div>
            <p className="text-[11px] text-slate-400 mt-1">{s.text}</p>
            {!s.done && s.action && <div className="mt-2 text-[11px]">{s.action}</div>}
          </li>
        ))}
      </ol>

      {editing && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-start justify-center p-4" role="dialog" aria-modal="true" aria-label="Business details">
          <form
            className="w-full max-w-md mt-16 rounded-2xl bg-slate-900 border border-slate-700 p-5 space-y-3"
            onSubmit={async e => {
              e.preventDefault();
              if (!form.name.trim()) return;
              const next = { ...settings, company: { ...settings.company, ...Object.fromEntries(Object.entries(form).map(([k, v]) => [k, v.trim()])) } };
              await saveInvoiceSettings(next);
              localStorage.setItem('biscuit_crm_company_name', form.name.trim());
              setEditing(false);
              refresh();
            }}
          >
            <div className="flex items-center justify-between"><h3 className="text-sm font-bold text-white">Your business</h3><button type="button" onClick={() => setEditing(false)} aria-label="Close"><X className="w-4 h-4 text-slate-400" /></button></div>
            {([['name', 'Business name'], ['address', 'Address'], ['vatNumber', 'VAT number (if registered)'], ['sortCode', 'Sort code'], ['accountNumber', 'Account number']] as const).map(([k, label]) => (
              <label key={k} className="block space-y-1 text-[11px] text-slate-400">{label}
                {k === 'address'
                  ? <textarea rows={2} className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200" value={form[k]} onChange={e => setForm({ ...form, [k]: e.target.value })} />
                  : <input className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200" value={form[k]} required={k === 'name'} onChange={e => setForm({ ...form, [k]: e.target.value })} />}
              </label>
            ))}
            <p className="text-[10px] text-slate-500">You can change these any time in Finance → Invoices → Invoice settings.</p>
            <div className="flex justify-end gap-2"><button type="button" onClick={() => setEditing(false)} className="px-3 py-1.5 rounded-lg bg-slate-800 text-slate-300 text-xs">Cancel</button><button className="px-3 py-1.5 rounded-lg bg-amber-500 text-slate-950 text-xs font-bold">Save</button></div>
          </form>
        </div>
      )}
    </section>
  );
}
