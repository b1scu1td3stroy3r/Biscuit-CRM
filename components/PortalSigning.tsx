'use client';

// Asking a customer to sign a contract in their portal, and checking it when
// they have. Rules in packages/storage/src/portalSigning.ts.

import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { AlertTriangle, Eye, Mail, Phone } from 'lucide-react';
import { country, dayHere, locale, zone } from '../packages/storage/src/country';
import { db } from '../packages/storage/src/db';
import type { Contract } from '../packages/storage/src/contracts';
import { addDays, ukDate } from '../packages/storage/src/invoicing';
import { mailStatus, mailtoLink, sendMail } from '../packages/storage/src/mailer';
import { keepPortal } from '../packages/storage/src/portalClient';
import { PortalReply, setAside } from '../packages/storage/src/portalReplies';
import { askEmail, AskInput, askProblem, askToSign, confirmSigned, contractFor, DAYS_TO_SIGN, previewSigning, withdrawAsk } from '../packages/storage/src/portalSigning';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const main = `${btn} bg-amber-500 text-slate-950 hover:bg-amber-400`;
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
const label = 'block space-y-1 text-xs text-slate-300';
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const when = (iso: string) => new Date(iso).toLocaleString(locale(), { dateStyle: 'long', timeStyle: 'short', timeZone: zone() });
const spaced = (code: string) => `${code.slice(0, 3)} ${code.slice(3, 5)} ${code.slice(5)}`;

export function AskToSign({ c, by, onDone }: { c: Contract; by: string; onDone: () => void }) {
  const today = dayHere();
  const [f, setF] = useState<AskInput>({ who: '', by: addDays(today, DAYS_TO_SIGN), code: true, witness: false });
  const [html, setHtml] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (x: Partial<AskInput>) => { setF({ ...f, ...x }); setHtml(''); setError(''); };
  const problem = askProblem(c, f, today);
  const run = async (job: () => Promise<unknown>) => { setBusy(true); setError(''); try { await job(); } catch (e) { setError(why(e)); } finally { setBusy(false); } };
  return (
    <div className="space-y-3 border-t border-slate-800 pt-3">
      <p className="text-xs text-amber-200">Experimental. Nobody outside the project has tried to break into it yet. For something large, sign in person.{country() !== 'GB' && ' It was built with the law of England and Wales in mind. Check that signing online counts where you and your customer are.'}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={label}><span>Who should sign it</span><input maxLength={80} value={f.who} onChange={(e) => set({ who: e.target.value })} placeholder="Their full name" className={input} /></label>
        <label className={label}><span>Sign by</span><input type="date" min={today} value={f.by} onChange={(e) => set({ by: e.target.value })} className={input} /></label>
      </div>
      <label className="flex items-start gap-2 text-xs text-slate-300"><input type="checkbox" checked={f.witness} onChange={(e) => set({ witness: e.target.checked })} className="mt-0.5" /><span>It’s a deed, or someone has to witness it</span></label>
      <label className="flex items-start gap-2 text-xs text-slate-300"><input type="checkbox" checked={f.code} onChange={(e) => set({ code: e.target.checked })} className="mt-0.5" /><span>Ask for a code I’ll give them by phone or in person. Without it, anyone who can open their email could sign.</span></label>
      {!c.ours && <p className="text-xs text-slate-400">You haven’t signed yet. That’s the safer way round: check theirs first, then sign.</p>}
      {c.ours && <p className="text-xs text-amber-200">You’ve already signed, so their signature may make it binding before you’ve checked it.</p>}
      {f.who.trim() && problem && <p role="alert" className="text-xs text-rose-300">{problem}</p>}
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
      {html && <iframe title="What they’ll see" sandbox="" srcDoc={html} className="h-[60vh] w-full rounded-xl border border-slate-700 bg-white" />}
      <div className="flex flex-wrap gap-2">
        {!html ? <button disabled={busy || !!problem} onClick={() => run(async () => setHtml(await previewSigning(c, f)))} className={main}><Eye className="h-4 w-4" /> See what they’ll see</button>
          : <button disabled={busy || !!problem} onClick={() => run(async () => { await askToSign(c.id, f, by); keepPortal().catch(() => {}); onDone(); })} className={main}>Put it in their portal</button>}
      </div>
    </div>
  );
}

/** What's happening with one that's been asked for. */
export function Asked({ c, by }: { c: Contract; by: string }) {
  const [canSend, setCanSend] = useState(false);
  const [said, setSaid] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { mailStatus().then((m) => setCanSend(m.canSend)).catch(() => {}); }, []);
  if (!c.ask) return null;
  const run = async (job: () => Promise<string>) => { setBusy(true); setError(''); setSaid(''); try { setSaid(await job()); } catch (e) { setError(why(e)); } finally { setBusy(false); } };
  const email = () => run(async () => {
    const m = await askEmail(c);
    if (!canSend) { window.location.href = mailtoLink({ ...m, to: [m.to] }); return 'An email has opened in your mail app. Press send there.'; }
    await sendMail({ to: [m.to], subject: m.subject, text: m.text });
    return `Sent to ${m.to}.`;
  });
  return (
    <div className="space-y-2 rounded-lg border border-sky-500/30 bg-sky-500/10 p-3 text-xs text-sky-100">
      {c.ask.code ? <p className="flex items-start gap-2"><Phone className="h-4 w-4 shrink-0" /><span>Ring {c.ask.who} on a number you already have, and give them this code: <b className="select-all whitespace-nowrap font-mono text-base">{spaced(c.ask.code)}</b>. Don’t email or text it with the link. If someone emails to ask for it, ring them.</span></p> : <p>No code was asked for, so check with them yourself before you rely on it.</p>}
      {error && <p role="alert" className="text-rose-300">{error}</p>}
      {said && <p role="status">{said}</p>}
      <div className="flex flex-wrap gap-2"><button disabled={busy} onClick={email} className={quiet}><Mail className="h-4 w-4" /> Email them to say it’s there</button><button disabled={busy} onClick={() => run(async () => { await withdrawAsk(c.id, by); keepPortal().catch(() => {}); return ''; })} className={quiet}>Take it back</button></div>
    </div>
  );
}

/** What a customer sent back about a contract. */
export function ContractAnswer({ reply: r, name, by }: { reply: PortalReply; name: string; by?: string }) {
  const [found, setFound] = useState<Awaited<ReturnType<typeof contractFor>> | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { const s = liveQuery(() => contractFor(r)).subscribe({ next: setFound, error: () => setFound({ problem: 'This couldn’t be checked. Reload the page to try again.' }) }); return () => s.unsubscribe(); }, [r]);
  if (!found) return null;
  const run = async (job: () => Promise<unknown>) => { setBusy(true); setError(''); try { await job(); keepPortal().catch(() => {}); } catch (e) { setError(why(e)); } finally { setBusy(false); } };
  const signed = r.kind === 'signed', bad = 'problem' in found ? found.problem : '', warn = 'problem' in found ? [] : found.warn;
  return (
    <div role="status" className={`space-y-2 rounded-lg border p-3 text-xs ${signed && !bad ? 'border-emerald-500/40 bg-emerald-500/10' : 'border-slate-700 bg-slate-950/60'}`}>
      <p className="break-words text-slate-100">{signed ? <><b>{r.name || 'Someone'} has signed</b> {r.contract?.title}, version {r.contract?.version}, for {name}</> : <><b>{name} would like something changed</b> in {r.contract?.title}, version {r.contract?.version}</>}, on {when(r.at)}.</p>
      {r.text && <p className="whitespace-pre-line break-words rounded-lg bg-slate-900 p-2 text-slate-200">{r.text}</p>}
      {bad && <p className="flex gap-1.5 text-amber-200"><AlertTriangle className="h-4 w-4 shrink-0" /> {bad}</p>}
      {warn.map((w) => <p key={w} className="flex gap-1.5 text-amber-200"><AlertTriangle className="h-4 w-4 shrink-0" /> {w}</p>)}
      {signed && !bad && <p className="text-slate-300">{'contract' in found && found.contract.ask?.code ? 'The code was right. ' : ''}Check this is someone who can sign for {name}. Once both sides have signed, email them the signed PDF: it’s the only copy that isn’t yours.</p>}
      {error && <p role="alert" className="text-rose-300">{error}</p>}
      <div className="flex flex-wrap gap-2">
        {signed && !bad && <button disabled={busy} onClick={() => run(() => confirmSigned(r.id, by || ''))} className={`${btn} bg-emerald-500 text-slate-950`}>Confirm the signature</button>}
        <button disabled={busy} onClick={() => run(() => setAside(r.id, by))} className={quiet}>{bad && !r.contract ? 'Dismiss' : 'Set aside, so they can answer again'}</button>
      </div>
      {!signed && !bad && <p className="text-slate-400">To change it, open the contract and unlock it. That takes this version off their page.</p>}
    </div>
  );
}
/** Everything waiting about one contract. */
export function ContractAnswers({ c, by }: { c: Contract; by: string }) {
  const [rows, setRows] = useState<PortalReply[]>([]);
  useEffect(() => { const s = liveQuery(() => db.portalReplies.where('state').equals('new').filter((r) => r.contract?.id === c.id && r.contactId === c.contactId).toArray()).subscribe({ next: setRows, error: () => setRows([]) }); return () => s.unsubscribe(); }, [c.id, c.contactId]);
  return <>{rows.map((r) => <ContractAnswer key={r.id} reply={r} name={c.partyName} by={by} />)}</>;
}
