'use client';

// Scam check: look over a suspicious email or message, get help with a call,
// and know what to do if it's gone wrong. Nothing checked here is saved.

import React, { useRef, useState } from 'react';
import { AlertTriangle, Info, Mail, PhoneCall, ShieldAlert } from 'lucide-react';
import { db } from '../packages/storage/src/db';
import { checkEmail, checkMessageText, EmailReport, KnownPerson, MAX_EMAIL_BYTES, peopleYouTrust } from '../packages/storage/src/emailCheck';
import CallScamHelper from './CallScamHelper';

/** From this browser's records, to compare senders against. */
async function peopleYouKnow(): Promise<KnownPerson[]> {
  const [contacts, staff, suppliers] = await Promise.all([
    db.contacts.toArray(), db.employees.toArray(), db.table('procurementVendors').toArray(),
  ].map((p) => (p as Promise<any[]>).catch(() => [])));
  return peopleYouTrust(contacts, staff, suppliers);
}
const VERDICT = {
  danger: { box: 'border-rose-500/50 bg-rose-500/10', text: 'text-rose-200', title: 'Strong warning signs', next: 'Don’t reply, pay, open its files or use its links. If it might be real, contact them on a number or address you already had.' },
  warning: { box: 'border-amber-500/40 bg-amber-500/5', text: 'text-amber-200', title: 'Some warning signs', next: 'Check another way before you act on it, using a number or address you already had.' },
  clear: { box: 'border-slate-600 bg-slate-900', text: 'text-slate-100', title: 'No warning signs found', next: 'That isn’t proof it’s genuine: a careful scam can look perfect. If it asks for money or details, still check another way.' },
} as const;

function Result({ report }: { report: EmailReport }) {
  const v = VERDICT[report.verdict];
  return (
    <div role="status" className={`space-y-3 rounded-2xl border p-4 ${v.box}`}>
      <div>
        <h3 className={`text-lg font-bold ${v.text}`}>{v.title}</h3>
        <p className="text-sm text-slate-200">{v.next}</p>
      </div>
      {report.from && <p className="break-all text-xs text-slate-300">From <strong className="text-white">{report.from.name || '(no name)'}</strong> at <span className="font-mono text-white">{report.from.address || '(no address)'}</span>{report.subject ? <> · {report.subject}</> : null}</p>}
      <ul className="space-y-2">
        {report.signs.map((s, i) => (
          <li key={`${s.id}-${i}`} className="flex items-start gap-2 text-sm">
            {s.level === 'info' ? <Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" /> : <AlertTriangle className={`mt-0.5 h-4 w-4 shrink-0 ${s.level === 'danger' ? 'text-rose-400' : 'text-amber-400'}`} />}
            <div className="min-w-0">
              <p className="font-semibold text-slate-100"><span className="sr-only">{s.level === 'danger' ? 'Strong sign: ' : s.level === 'warning' ? 'Warning: ' : 'Note: '}</span>{s.title}</p>
              <p className="text-xs text-slate-300">{s.why}</p>
              {s.quote && <p className="mt-0.5 break-all font-mono text-[11px] text-slate-400">{s.quote}</p>}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function ScamCheck() {
  const [text, setText] = useState('');
  const [report, setReport] = useState<EmailReport | null>(null);
  const [problem, setProblem] = useState('');
  const [over, setOver] = useState(false);
  const [call, setCall] = useState(false);
  const pick = useRef<HTMLInputElement>(null);

  const run = async (check: (people: KnownPerson[]) => EmailReport | Promise<EmailReport>) => {
    setProblem('');
    setReport(null);
    try { setReport(await check(await peopleYouKnow())); } catch (err) { setProblem(err instanceof Error ? err.message : 'That couldn’t be checked.'); }
  };
  const file = (f?: File | null) => {
    if (!f) return;
    run(async (people) => {
      if (f.size > MAX_EMAIL_BYTES) throw new Error('That file is too big to check (over 15 MB).');
      return checkEmail(new Uint8Array(await f.arrayBuffer()), people);
    });
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="flex items-center gap-2 text-lg font-bold text-white"><ShieldAlert className="h-5 w-5 text-amber-400" /> Scam check</h2>
        <p className="max-w-3xl text-sm text-slate-300">Not sure about an email, text or call? Check it here. It’s all done in this browser: nothing is sent, saved or opened.</p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section aria-labelledby="scam-email" className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
          <h3 id="scam-email" className="flex items-center gap-2 text-sm font-bold text-white"><Mail className="h-4 w-4 text-sky-400" /> An email or message</h3>
          <div
            onDragOver={(e) => { e.preventDefault(); setOver(true); }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); file(e.dataTransfer.files?.[0]); }}
            className={`rounded-xl border-2 border-dashed p-4 text-center ${over ? 'border-sky-400 bg-sky-500/10' : 'border-slate-700'}`}
          >
            <button type="button" onClick={() => pick.current?.click()} className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-bold text-white hover:bg-sky-500">Choose a saved email</button>
            <input ref={pick} type="file" accept=".eml,message/rfc822" aria-label="Saved email" className="hidden" onChange={(e) => { file(e.target.files?.[0]); e.target.value = ''; }} />
            <p className="mt-2 text-xs text-slate-400">or drop the .eml file here. This is the best check, as it shows who really sent it.</p>
          </div>
          <details className="text-xs text-slate-300">
            <summary className="cursor-pointer font-semibold text-slate-200">How do I save an email?</summary>
            <ul className="mt-1 list-disc space-y-1 pl-5">
              <li><strong>Gmail:</strong> open it, choose the three dots, then Download message.</li>
              <li><strong>Outlook on the web:</strong> open it, choose the three dots, then Save as or Download.</li>
              <li>Don’t forward it to yourself: that changes who it’s from.</li>
            </ul>
          </details>
          <label className="block text-xs font-semibold text-slate-200">Or paste the words from an email, text or WhatsApp
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={5} maxLength={60000} className="mt-1 block w-full rounded-lg border border-slate-700 bg-slate-950 p-2 text-sm font-normal text-slate-100 focus:border-sky-400 focus:outline-hidden" />
          </label>
          <button type="button" disabled={!text.trim()} onClick={() => run((people) => checkMessageText(text, people))} className="rounded-lg border border-slate-700 px-4 py-2 text-sm font-bold text-slate-100 hover:bg-slate-800 disabled:opacity-50">Check these words</button>
        </section>

        <div className="space-y-4">
          {problem && <p role="alert" className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-3 text-sm text-amber-200">{problem}</p>}
          {report && <Result report={report} />}
          <section aria-labelledby="scam-call" className="space-y-2 rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
            <h3 id="scam-call" className="flex items-center gap-2 text-sm font-bold text-white"><PhoneCall className="h-4 w-4 text-emerald-400" /> On a call now?</h3>
            <p className="text-xs text-slate-300">A few quick questions, and what to say to get off the phone.</p>
            <button type="button" onClick={() => setCall(true)} className="rounded-lg bg-amber-500 px-4 py-2 text-sm font-bold text-slate-950 hover:bg-amber-400">Something feels off</button>
          </section>
          <section aria-labelledby="scam-report" className="space-y-2 rounded-2xl border border-slate-800 bg-slate-900/60 p-4 text-xs text-slate-300">
            <h3 id="scam-report" className="text-sm font-bold text-white">Reporting it (UK)</h3>
            <ul className="list-disc space-y-1 pl-5">
              <li><strong>Paid, or gave bank details:</strong> ring your bank first, on 159 or the number on your card.</li>
              <li><strong>Emails:</strong> forward to <span className="font-mono text-slate-100">report@phishing.gov.uk</span>.</li>
              <li><strong>Texts and scam numbers:</strong> forward to 7726, free.</li>
              <li><strong>Lost money or been hacked:</strong> <a href="https://www.reportfraud.police.uk" target="_blank" rel="noopener noreferrer" className="underline">Report Fraud</a> or 0300 123 2040. In Scotland, Police Scotland on 101.</li>
              <li><strong>Personal data got out:</strong> your business may have 72 hours to tell the ICO, so don’t wait.</li>
            </ul>
          </section>
        </div>
      </div>
      {call && <CallScamHelper onClose={() => setCall(false)} />}
    </div>
  );
}
