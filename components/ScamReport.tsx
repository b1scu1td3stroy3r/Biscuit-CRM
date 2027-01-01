'use client';

// After hanging up on a scam call: what to do first, and the call written up to
// report. Nothing here is sent or saved by Biscuit CRM.

import React, { useEffect, useState } from 'react';
import { Copy, Download } from 'lucide-react';
import ReportTo from './ReportTo';
import { helpHere } from '../packages/storage/src/countryHelp';
import { inUK } from '../packages/storage/src/country';
import { LOST, Lost, textFor7726, writeReport } from '../packages/storage/src/scamReport';
import { loadInvoiceSettings } from '../packages/storage/src/invoiceSettings';

const LINK = 'font-semibold text-sky-300 underline', FIELD = 'mt-1 block w-full rounded-lg border border-slate-700 bg-slate-950 p-2 text-sm font-normal text-slate-100';

export default function ScamReport({ at, number, matches, signs }: { at: Date; number?: string; matches?: string; signs: string[] }) {
  const help = helpHere();
  const [lost, setLost] = useState<Lost[]>([]);
  const [claimed, setClaimed] = useState('');
  const [more, setMore] = useState('');
  const [business, setBusiness] = useState('');
  const [done, setDone] = useState('');
  useEffect(() => { loadInvoiceSettings().then((s) => setBusiness(s.company.name || '')).catch(() => {}); }, []);

  const report = writeReport({ at, number, matches, signs, claimed, more, lost, business }), text = inUK() ? textFor7726({ number, matches }) : null, got = (l: Lost) => lost.includes(l);
  const copy = (what: string, said: string) => navigator.clipboard.writeText(what).then(() => setDone(said), () => setDone('It couldn’t be copied. Select the words and copy them yourself.'));
  const download = () => {
    const a = document.createElement('a'), url = URL.createObjectURL(new Blob([report], { type: 'text/plain;charset=utf-8' }));
    a.href = url; a.download = `scam-call-${at.toISOString().slice(0, 10)}.txt`; a.click(); URL.revokeObjectURL(url);
    setDone('Downloaded.');
  };

  return (
    <div className="space-y-4">
      <fieldset className="space-y-1.5">
        <legend className="mb-1 text-sm font-semibold text-slate-200">Did they get any of these? Leave them blank if not.</legend>
        {LOST.map((l) => <label key={l.id} className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-800 px-3 py-2 text-sm text-slate-200 hover:bg-slate-800/60"><input type="checkbox" checked={got(l.id)} onChange={(e) => setLost((s) => (e.target.checked ? [...s, l.id] : s.filter((x) => x !== l.id)))} className="mt-1" /> {l.ask}</label>)}
      </fieldset>

      <section className="rounded-xl border border-slate-700 bg-slate-950 p-3" aria-labelledby="scam-next">
        <h3 id="scam-next" className="text-sm font-semibold text-white">What to do now</h3>
        <ol className="mt-2 list-decimal space-y-2 pl-5 text-sm text-slate-200">
          {(got('money') || got('code')) && <li><strong>Ring your bank first,</strong> on {help.bank}.</li>}
          {got('code') && <li>Change that password, and sign out everywhere it’s used.</li>}
          {got('computer') && <li>Turn off that computer’s internet, and get IT to look before anyone uses it.</li>}
          {(got('people') || got('computer')) && <li>If they may have seen people’s details, check whether you have to tell <ReportTo to={{ ...help.privacy, then: '.' }} className={LINK} />{!help.privacy.url && '.'} {help.privacy.then}</li>}
          {text && <li>From a mobile, text <strong className="font-mono text-white">{text}</strong> to <strong>7726</strong>, free, so the network can look into the number. <button type="button" onClick={() => copy(text, 'The text is copied.')} className={LINK}>Copy the text</button></li>}
          {matches && <li>Ring <strong>{matches}</strong> on the number you hold, and tell them it may be being faked. Don’t report their number before you’ve spoken to them.</li>}
          <li>{lost.length ? <strong>Report it to the police.</strong> : 'You can report an attempt too.'} {help.report.map((r, i) => <React.Fragment key={r.text}>{i > 0 && ' '}<ReportTo to={r} className={LINK} /></React.Fragment>)}</li>
          {help.danger && <li>If anyone’s in danger, ring {help.danger}.</li>}
        </ol>
      </section>

      <label className="block text-xs font-semibold text-slate-200">Who did they say they were?<input value={claimed} onChange={(e) => setClaimed(e.target.value)} maxLength={200} placeholder="e.g. our bank’s fraud team" className={FIELD} /></label>
      <label className="block text-xs font-semibold text-slate-200">Anything else worth telling them?<textarea value={more} onChange={(e) => setMore(e.target.value)} maxLength={2000} rows={2} className={FIELD} /></label>
      <label className="block text-xs font-semibold text-slate-200">Your report<textarea readOnly value={report} rows={12} className={`${FIELD} font-mono text-xs`} /></label>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => copy(report, 'The report is copied.')} className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-sm font-bold text-white hover:bg-indigo-500"><Copy className="h-4 w-4" /> Copy the report</button>
        <button type="button" onClick={download} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-2 text-sm font-bold text-slate-100 hover:bg-slate-800"><Download className="h-4 w-4" /> Download it</button>
      </div>
      <p role="status" className="min-h-4 text-xs text-emerald-300">{done}</p>
      <p className="text-xs text-slate-400">Biscuit CRM doesn’t send this to anyone or keep it, so copy it before you close this.</p>
    </div>
  );
}
