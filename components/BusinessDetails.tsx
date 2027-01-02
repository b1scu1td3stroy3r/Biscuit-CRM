'use client';

// The business's name, address and bank details, asked for in Getting started
// and before the first quote or invoice: a customer has to be able to see who
// it's from. Only the sample business lets you try those without them.

import React, { useState } from 'react';
import { X } from 'lucide-react';
import { BUSINESS_DETAILS_EVENT, InvoiceSettings, saveSettingsForm } from '../packages/storage/src/invoiceSettings';
import { country, here } from '../packages/storage/src/country';
import { NO_TAX, ukTax } from '../packages/storage/src/homeCurrency';
import { WhereWeAre } from './CountryPicker';

export default function BusinessDetails({ settings, why, onClose, onSaved }: { settings: InvoiceSettings; why?: string; onClose: () => void; onSaved: (s: InvoiceSettings) => void }) {
  const c = settings.company;
  const [form, setForm] = useState({ name: c.name || '', address: c.address || '', vatNumber: c.vatNumber || '', sortCode: c.sortCode || '', accountNumber: c.accountNumber || '' });
  const [error, setError] = useState('');
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim() || !form.address.trim()) return setError('Add your business name and address.');
    try {
      const saved = await saveSettingsForm({ ...settings, company: { ...c, ...Object.fromEntries(Object.entries(form).map(([k, v]) => [k, v.trim()])) } }, settings);
      onSaved(saved);
      window.dispatchEvent(new Event(BUSINESS_DETAILS_EVENT));
    } catch (x) { setError(x instanceof Error ? x.message : 'That didn’t save. Try again.'); }
  };
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/70 flex items-start justify-center p-4" role="dialog" aria-modal="true" aria-label="Business details">
      <form onSubmit={save} className="w-full max-w-md my-8 rounded-2xl bg-slate-900 border border-slate-700 p-5 space-y-3">
        <div className="flex items-center justify-between"><h3 className="text-sm font-bold text-white">Your business</h3><button type="button" onClick={onClose} aria-label="Close"><X className="w-4 h-4 text-slate-400" /></button></div>
        {why && <p className="text-xs text-slate-300">{why}</p>}
        <WhereWeAre />
        {([['name', 'Business name'], ['address', 'Address'], ['vatNumber', `${here().taxNumber ?? ''} (leave empty if you’re not registered)`], ['sortCode', here().bankCode ?? ''], ['accountNumber', 'Account number']] as const).filter(([k]) => (k === 'vatNumber' ? ukTax() || (country() !== 'GB' && country() !== 'XX' && !!here().taxNumber) : k === 'sortCode' ? country() !== 'XX' && here().bankCode : k === 'accountNumber' ? country() !== 'XX' && !here().ibanOnly : true)).map(([k, label]) => (
          <label key={k} className="block space-y-1 text-[11px] text-slate-400">{label}
            {k === 'address'
              ? <textarea rows={2} required className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200" value={form[k]} placeholder={here().addressExample} onChange={e => setForm({ ...form, [k]: e.target.value })} />
              : <input className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200" value={form[k]} required={k === 'name'} autoFocus={k === 'name'} onChange={e => setForm({ ...form, [k]: e.target.value })} />}
          </label>
        ))}
        <p className="text-[10px] text-slate-500">You can change these any time in Finance → Invoices → Invoice settings. {ukTax() ? 'Without a VAT number, new invoices start with no VAT.' : `${country() === 'XX' || here().ibanOnly ? 'Add your IBAN there too. ' : ''}${NO_TAX}`}</p>
        {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
        <div className="flex justify-end gap-2"><button type="button" onClick={onClose} className="px-3 py-1.5 rounded-lg bg-slate-800 text-slate-300 text-xs">Cancel</button><button className="px-3 py-1.5 rounded-lg bg-amber-500 text-slate-950 text-xs font-bold">Save</button></div>
      </form>
    </div>
  );
}
