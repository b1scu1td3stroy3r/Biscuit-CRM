'use client';

// Deliveries waiting to be checked before anyone can use them, and how each
// supplier's have done. Part of Stock.

import React, { useState } from 'react';
import { locale } from '../packages/storage/src/country';
import { decideCheck, QualityCheck, supplierQuality } from '../packages/storage/src/qualityChecks';

const btn = 'px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition disabled:opacity-40 disabled:cursor-not-allowed';
const input = 'w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-hidden focus:border-indigo-400';
const label = 'space-y-1 text-[11px] text-slate-400';
const when = (iso?: string) => (iso ? new Date(iso).toLocaleDateString(locale(), { dateStyle: 'medium' }) : '');

export default function DeliveryChecks({ checks, by, onSaved }: { checks: QualityCheck[]; by: string; onSaved: (kind: 'ok' | 'error', text: string) => void }) {
  const [failing, setFailing] = useState<string | null>(null);
  const waiting = checks.filter((c) => c.status === 'waiting').sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const failed = checks.filter((c) => c.status === 'done' && c.failed).sort((a, b) => (b.decidedAt || '').localeCompare(a.decidedAt || ''));
  const suppliers = supplierQuality(checks);
  const pass = async (c: QualityCheck) => { try { await decideCheck(c.id, { failed: 0, by }); onSaved('ok', `${c.quantity} × ${c.name} passed, and can be used.`); } catch (e) { onSaved('error', e instanceof Error ? e.message : String(e)); } };
  return (
    <div className="space-y-4">
      <p className="text-[11px] text-slate-400">These have arrived but are held, so no order or job can take them until they’ve passed.</p>
      {!waiting.length && <div className="p-10 text-center rounded-xl border border-dashed border-slate-800 text-xs text-slate-400">Nothing waiting. Tick “Check first” when recording a delivery, or set an item to always be checked.</div>}
      {waiting.map((c) => (
        <div key={c.id} className="p-3 rounded-xl bg-slate-950/60 border border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs"><b className="block text-white">{c.quantity} × {c.name}</b><span className="text-[11px] text-slate-400">{c.poNumber}{c.vendorName ? ` from ${c.vendorName}` : ''} · arrived {when(c.createdAt)}</span></div>
            {failing !== c.id && <span className="flex gap-2"><button onClick={() => pass(c)} className={`${btn} bg-emerald-600 text-white`}>All passed</button><button onClick={() => setFailing(c.id)} className={`${btn} bg-slate-800 text-slate-200`}>Some failed…</button></span>}
          </div>
          {failing === c.id && <Fail c={c} by={by} onClose={() => setFailing(null)} onSaved={(t) => { setFailing(null); onSaved('ok', t); }} />}
        </div>
      ))}
      {failed.length > 0 && (
        <div>
          <h3 className="mb-1 text-xs font-bold text-slate-200">Failed</h3>
          <ul className="divide-y divide-slate-800 text-[11px] text-slate-300">{failed.slice(0, 20).map((c) => <li key={c.id} className="py-1.5"><b>{c.failed} of {c.quantity} × {c.name}</b>, {c.poNumber}{c.vendorName ? ` from ${c.vendorName}` : ''}, {when(c.decidedAt)}{c.by ? `, ${c.by}` : ''}. {c.reason}. {c.outcome === 'return' ? 'Going back to the supplier.' : 'Written off.'}{c.action ? ` To stop it happening again: ${c.action}` : ''}</li>)}</ul>
        </div>
      )}
      {suppliers.length > 0 && (
        <div>
          <h3 className="mb-1 text-xs font-bold text-slate-200">By supplier</h3>
          <ul className="text-[11px] text-slate-300">{suppliers.map((s) => <li key={s.vendor}>{s.vendor}: {s.failed} of {s.checked} failed</li>)}</ul>
        </div>
      )}
    </div>
  );
}

function Fail({ c, by, onClose, onSaved }: { c: QualityCheck; by: string; onClose: () => void; onSaved: (t: string) => void }) {
  const [f, setF] = useState({ failed: '', reason: '', outcome: 'return' as 'return' | 'scrap', action: '' });
  const [err, setErr] = useState('');
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const failed = Number(f.failed);
      if (!failed) throw new Error('Say how many failed.');
      const note = await decideCheck(c.id, { ...f, failed, by });
      onSaved([`${failed} × ${c.name} taken off stock${f.outcome === 'return' && !note ? `, and ${c.poNumber} is open again for replacements` : ''}.`, failed < c.quantity ? `The other ${c.quantity - failed} can be used.` : '', note || ''].filter(Boolean).join(' '));
    } catch (x) { setErr(x instanceof Error ? x.message : String(x)); }
  };
  return (
    <form onSubmit={save} aria-label="Failed items" className="mt-3 grid gap-2 sm:grid-cols-3">
      <label className={label}>How many failed, of {c.quantity}<input type="number" min={1} max={c.quantity} className={input} value={f.failed} onChange={(e) => setF({ ...f, failed: e.target.value })} /></label>
      <label className={label}>What was wrong<input className={input} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></label>
      <label className={label}>What happens to them<select className={input} value={f.outcome} onChange={(e) => setF({ ...f, outcome: e.target.value as 'return' | 'scrap' })}><option value="return">Going back to the supplier</option><option value="scrap">Written off</option></select></label>
      <label className={`${label} sm:col-span-3`}>What will stop it happening again (optional)<input className={input} value={f.action} onChange={(e) => setF({ ...f, action: e.target.value })} /></label>
      {err && <p role="alert" className="text-xs text-rose-300 sm:col-span-3">{err}</p>}
      <div className="flex gap-2"><button className={`${btn} bg-indigo-600 text-white`}>Record it</button><button type="button" onClick={onClose} className={`${btn} bg-slate-800 text-slate-300`}>Cancel</button></div>
    </form>
  );
}
