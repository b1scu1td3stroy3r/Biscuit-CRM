'use client';

// Claiming back what you paid for yourself, and business miles: write the
// claim, send it, and see when it's approved and repaid. Whoever approves it
// can do that here too, with the receipts in front of them.

import { useInMoney } from './InMoney';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { liveQuery } from 'dexie';
import { Car, FileText, Paperclip, Plus, ReceiptText as ReceiptIcon, Trash2, X } from 'lucide-react';
import { dayHere, locale, taxWord, inUK, TaxWord } from '../packages/storage/src/country';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { ApprovalRequest, decideApproval, pendingFor } from '../packages/storage/src/approvals';
import { claimProblems, claimTotal, EXPENSE_TYPES, ExpenseClaim, ExpenseLine, MAX_RECEIPT_CHARS, mileageRates, possibleRepeats, receiptKind, samePerson, VEHICLES } from '../packages/storage/src/expenses';
import { addReceipt, deleteClaim, newClaim, newLine, paymentIdFor, Receipt, saveClaim, submitClaim, withdrawClaim } from '../packages/storage/src/expenseStore';
import ReadReceipt from './ReadReceipt';
import { ukDate } from '../packages/storage/src/invoicing';
import { loadTeamSyncSettings } from '../packages/storage/src/sync/teamSync';
import { home, homeUnit, ukTax } from '../packages/storage/src/homeCurrency';

const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home() });
const today = () => dayHere();
const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Photos from a phone are several megabytes; a receipt is still easy to read at a fraction of that. */
export async function readReceipt(file: File): Promise<string> {
  const asData = (b: Blob) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(new Error('That file couldn’t be read.')); r.readAsDataURL(b); });
  if (file.type === 'application/pdf') {
    if (file.size > 1_500_000) throw new Error('That PDF is over 1.5 MB. A photo of the receipt will do instead.');
    return asData(file);
  }
  const pic = await createImageBitmap(file).catch(() => { throw new Error('That picture couldn’t be opened. Try a JPEG or PNG, or a PDF.'); });
  const scale = Math.min(1, 1600 / Math.max(pic.width, pic.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(pic.width * scale);
  canvas.height = Math.round(pic.height * scale);
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(pic, 0, 0, canvas.width, canvas.height);
  for (const quality of [0.75, 0.5, 0.3]) {
    const data = canvas.toDataURL('image/jpeg', quality);
    if (data.length < MAX_RECEIPT_CHARS / 4 || quality === 0.3) return data;
  }
  throw new Error('That picture couldn’t be saved.');
}

export function ReceiptView({ id, onClose }: { id: string; onClose: () => void }) {
  const [r, setR] = useState<Receipt | null | undefined>();
  useEffect(() => { db.expenseReceipts.get(id).then((x) => setR(x ?? null), () => setR(null)); }, [id]);
  useEffect(() => { const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', esc); return () => window.removeEventListener('keydown', esc); }, [onClose]);
  const kind = r ? receiptKind(r.data) : null;
  return (
    <div role="dialog" aria-modal="true" aria-label="Receipt" className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" onClick={onClose}>
      <div className="flex max-h-full w-full max-w-2xl flex-col gap-3 rounded-2xl border border-slate-700 bg-slate-900 p-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-3"><h3 className="min-w-0 truncate text-sm font-bold">{r?.name || 'Receipt'}</h3><button autoFocus onClick={onClose} aria-label="Close"><X className="h-5 w-5" /></button></div>
        {r === null && <p className="text-sm text-slate-300">This receipt hasn’t reached this computer yet. It comes through team sync.</p>}
        {r && !kind && <p className="text-sm text-rose-300">This isn’t a picture or a PDF, so Biscuit CRM won’t open it.</p>}
        {kind === 'image' && <img src={r!.data} alt={`Receipt: ${r!.name}`} className="min-h-0 flex-1 overflow-auto object-contain" />}
        {kind === 'pdf' && <a href={r!.data} download={/\.pdf$/i.test(r!.name) ? r!.name : `${r!.name}.pdf`} className={`${btn} self-start bg-amber-500 text-slate-950`}>Download the PDF</a>}
      </div>
    </div>
  );
}

/** What's in a claim, for the person who wrote it and the person approving it. */
export function ClaimDetails({ id }: { id: string }) {
  const [data, setData] = useState<{ claim?: ExpenseClaim; all: ExpenseClaim[] } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    const sub = liveQuery(async () => ({ claim: await db.expenseClaims.get(id), all: await db.expenseClaims.toArray() })).subscribe({ next: setData, error: () => {} });
    return () => sub.unsubscribe();
  }, [id]);
  if (!data) return null;
  if (!data.claim) return <p className="text-xs text-slate-400">The claim hasn’t reached this computer yet. It comes through team sync.</p>;
  const repeats = new Map(possibleRepeats(data.claim, data.all).map((r) => [r.line.id, r.claim]));
  return (
    <>
      <ul className="divide-y divide-slate-800 rounded-lg border border-slate-800 text-xs">
        {data.claim.lines.map((l) => (
          <li key={l.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 p-2">
            <span className="min-w-0 flex-1">
              <span className="block text-slate-100">{l.description}</span>
              <span className="block text-slate-400">
                {ukDate(l.date)} · {l.kind === 'mileage' ? `${l.miles} miles, ${VEHICLES.find((v) => v.id === l.vehicle)?.label.toLowerCase()}` : EXPENSE_TYPES.find((t) => t.id === l.type)?.label}
                {l.kind === 'receipt' && Number(l.vat) > 0 ? ` · includes ${gbp(l.vat!)} ${taxWord()}` : ''}
              </span>
              {repeats.has(l.id) && <span className="block text-amber-300">Looks like one already on {repeats.get(l.id)!.number}. Check it isn’t claimed twice.</span>}
            </span>
            {l.receiptId ? <button onClick={() => setOpen(l.receiptId!)} className="inline-flex items-center gap-1 text-sky-300 underline"><Paperclip className="h-3 w-3" /> Receipt</button> : l.kind === 'receipt' ? <span className="text-amber-300">No receipt</span> : null}
            <span className="font-semibold tabular-nums">{gbp(l.gross)}</span>
          </li>
        ))}
      </ul>
      {open && <ReceiptView id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function LineEditor({ line, claimId, onChange, onRemove }: { line: ExpenseLine; claimId: string; onChange: (p: Partial<ExpenseLine>) => void; onRemove: () => void }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = onChange;
  const number = (v: string) => (v === '' ? undefined : Number(v));
  const attach = async (f?: File) => {
    if (!f) return;
    setBusy(true); setError('');
    try { set({ receiptId: (await addReceipt(claimId, f.name, await readReceipt(f))).id }); } catch (e) { setError(why(e)); }
    setBusy(false);
  };
  const [picture, setPicture] = useState(false);
  useEffect(() => { if (line.receiptId) db.expenseReceipts.get(line.receiptId).then((r) => setPicture(receiptKind(r?.data) === 'image'), () => {}); else setPicture(false); }, [line.receiptId]);
  const rates = mileageRates(line.vehicle ?? 'car', line.date || today());
  const label = 'block space-y-1 text-xs text-slate-300';
  return (
    <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/40 p-3">
      <div className="flex items-center justify-between">
        <h5 className="flex items-center gap-1.5 text-xs font-bold text-slate-200">{line.kind === 'mileage' ? <Car className="h-3.5 w-3.5" /> : <ReceiptIcon className="h-3.5 w-3.5" />}{line.kind === 'mileage' ? 'Journey' : 'Expense'}</h5>
        <button onClick={onRemove} aria-label="Remove this" className="text-slate-400 hover:text-rose-300"><Trash2 className="h-4 w-4" /></button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className={label}>Date<input type="date" max={today()} className={input} value={line.date} onChange={(e) => set({ date: e.target.value })} /></label>
        <label className={`${label} lg:col-span-2`}>{line.kind === 'mileage' ? 'From, to and why' : 'What it was for'}<input className={input} maxLength={200} value={line.description} placeholder={line.kind === 'mileage' ? 'Workshop to Harbour Café and back, fitting' : inUK() ? 'Train to Leeds, client meeting' : 'Train to see a client'} onChange={(e) => set({ description: e.target.value })} /></label>
        {line.kind === 'mileage' ? (
          <>
            <label className={label}>Vehicle<select className={input} value={line.vehicle} onChange={(e) => set({ vehicle: e.target.value as ExpenseLine['vehicle'] })}>{VEHICLES.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}</select></label>
            <label className={label}>Miles<input type="number" min="0" step="0.1" inputMode="decimal" className={input} value={line.miles ?? ''} onChange={(e) => set({ miles: number(e.target.value) })} /></label>
          </>
        ) : (
          <>
            <label className={label}>Kind<select className={input} value={line.type} onChange={(e) => set({ type: e.target.value as ExpenseLine['type'] })}>{EXPENSE_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select></label>
            <label className={label}>Total paid ({homeUnit()})<input type="number" min="0" step="0.01" inputMode="decimal" className={input} value={line.gross || ''} onChange={(e) => set({ gross: Number(e.target.value) || 0 })} /></label>
            <label className={label}>{TaxWord()} on the receipt ({homeUnit()})<input type="number" min="0" step="0.01" inputMode="decimal" className={input} value={line.vat ?? ''} placeholder="Leave blank if none" onChange={(e) => set({ vat: number(e.target.value) })} /></label>
            <div className={`${label} lg:col-span-2`}>
              <span>Receipt</span>
              {line.receiptId
                ? <><span className="flex items-center gap-3 py-2 text-emerald-300"><Paperclip className="h-3.5 w-3.5" /> Attached <button onClick={() => set({ receiptId: undefined })} className="text-slate-300 underline">Take it off</button></span>
                  {picture && <ReadReceipt picture={async () => (await db.expenseReceipts.get(line.receiptId!))!.data} onFound={(f) => {
                    // Only what's still blank: what someone typed is never replaced.
                    const p: Partial<ExpenseLine> = {}, said: string[] = [];
                    if (!line.gross && f.total) { p.gross = f.total; said.push(`the total, ${gbp(f.total)}`); }
                    if (line.vat == null && f.vat && (line.gross || f.total) === f.total) { p.vat = f.vat; said.push(`${taxWord()}, ${gbp(f.vat)}`); }
                    if (f.date && line.date === today() && f.date !== line.date) { p.date = f.date; said.push(`the date, ${ukDate(f.date)}`); }
                    if (!line.description.trim() && f.merchant) { p.description = f.merchant; said.push('the shop’s name'); }
                    if (f.type && f.type !== line.type && !line.description.trim()) p.type = f.type;
                    if (said.length) set(p);
                    return said.join(', ');
                  }} />}</>
                : <input type="file" aria-label="Receipt" accept="image/*,application/pdf" disabled={busy} onChange={(e) => attach(e.target.files?.[0])} className="block w-full text-xs text-slate-300 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-700 file:px-3 file:py-2 file:text-xs file:font-bold file:text-white" />}
              {error && <span role="alert" className="block text-rose-300">{error}</span>}
            </div>
          </>
        )}
      </div>
      {line.kind === 'mileage' && <p className="text-xs text-slate-400">HMRC’s approved rate for that date: {rates.first}p a mile{rates.after !== rates.first ? `, then ${rates.after}p after 10,000 miles in the tax year` : ''}. {line.gross > 0 && <>This journey: <b className="text-slate-200">{gbp(line.gross)}</b>.</>}</p>}
      {ukTax() && line.type === 'entertaining' && <p className="text-xs text-slate-400">VAT on entertaining customers can’t be reclaimed, so Biscuit CRM counts the whole amount as a cost.</p>}
    </div>
  );
}

export default function ExpensesDesk({ me, onRepay }: { me: EmployeeProfile; onRepay?: () => void }) {
  const [claims, setClaims] = useState<ExpenseClaim[]>([]);
  const [paid, setPaid] = useState<Map<string, string>>(new Map());
  const [waiting, setWaiting] = useState<ApprovalRequest[]>([]), inMoney = useInMoney();
  const [draft, showDraft] = useState<ExpenseClaim | null>(null);
  // The newest version, for changes that finish later, such as a photo being made smaller while someone types.
  const latest = useRef<ExpenseClaim | null>(null);
  const setDraft = (c: ExpenseClaim | null) => { latest.current = c; showDraft(c); };
  const [shown, setShown] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const sub = liveQuery(() => Promise.all([db.expenseClaims.toArray(), db.table('financialTransactions').toArray(), pendingFor(me)])).subscribe({
      next: ([c, t, w]) => { setClaims(c); setPaid(new Map((t as any[]).filter((x) => x.claimId).map((x) => [x.id, x.status]))); setWaiting(w.filter((r) => r.kind === 'expense')); },
      error: () => {},
    });
    return () => sub.unsubscribe();
  }, [me]);

  const mine = useMemo(() => claims.filter((c) => samePerson(c, { employeeId: me.id, employeeName: me.name })).sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [claims, me]);
  const isPaid = (c: ExpenseClaim) => paid.get(paymentIdFor(c.id)) === 'Settled';
  const owed = claims.filter((c) => c.status === 'approved' && !isPaid(c));
  const run = async (f: () => Promise<string | void>) => {
    setBusy(true); setMsg(null);
    try { const text = await f(); if (text) setMsg({ ok: true, text }); } catch (e) { setMsg({ ok: false, text: why(e) }); }
    setBusy(false);
  };

  // Saved as it's written, so nothing is lost if the page closes. Mileage is worked out as it's saved.
  const change = async (edit: (c: ExpenseClaim) => Partial<ExpenseClaim>) => {
    if (!latest.current) return;
    const next = { ...latest.current, ...edit(latest.current) };
    setDraft(next);
    try {
      const saved = await saveClaim(next);
      const now = latest.current;
      if (now?.id === saved.id) setDraft({ ...now, lines: now.lines.map((l) => (l.kind === 'mileage' ? { ...l, gross: saved.lines.find((s) => s.id === l.id)?.gross ?? l.gross } : l)) });
    } catch (e) { setMsg({ ok: false, text: why(e) }); }
  };
  const send = () => run(async () => {
    if (!draft) return;
    const problems = claimProblems(draft, today());
    if (problems.length) throw new Error(problems.join(' '));
    await saveClaim(draft);
    const r = await submitClaim(draft.id, me);
    setDraft(null);
    if (!r.request) return `Approved, as nobody above you needs to. ${gbp(claimTotal(r.claim))} is waiting to be repaid${onRepay ? ' under bills to pay' : ''}.`;
    const names = (await db.employees.bulkGet(r.request.approverIds)).filter((p): p is EmployeeProfile => !!p).map((p) => p.name);
    return `Sent${names.length ? ` to ${names.slice(0, 2).join(' or ')}` : ''}.${loadTeamSyncSettings()?.enabled ? ' It reaches them at the next team sync.' : ' Team sync is off, so they can only see it on this computer. Switch it on in Tools → Team sync.'}`;
  });

  const status = (c: ExpenseClaim): [string, string] =>
    c.status === 'draft' ? ['Not sent yet', 'text-slate-300'] : c.status === 'submitted' ? ['Waiting for approval', 'text-amber-300'] : c.status === 'declined' ? ['Sent back', 'text-rose-300'] : inMoney ? ['Approved', 'text-sky-300'] : isPaid(c) ? ['Repaid', 'text-emerald-300'] : ['Approved, to be repaid', 'text-sky-300'];

  return (
    <section aria-label="Expenses" className="space-y-5 text-slate-100">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-bold">{ukTax() ? 'Expenses and mileage' : 'Expenses'}</h3>
          <p className="text-xs text-slate-400">Claim back what you paid for yourself, and business miles in your own vehicle.</p>
        </div>
        {!draft && <button onClick={() => { setMsg(null); setDraft(newClaim(me)); }} className={`${btn} bg-amber-500 text-slate-950 hover:bg-amber-400`}><Plus className="h-4 w-4" /> New claim</button>}
      </div>

      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`rounded-lg border p-3 text-xs ${msg.ok ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200' : 'border-rose-500/40 bg-rose-500/10 text-rose-200'}`}>{msg.text}</p>}

      {draft && (
        <div className="space-y-3 rounded-2xl border border-amber-500/40 bg-slate-900/60 p-4">
          <label className="block space-y-1 text-xs text-slate-300">What’s the claim for? <span className="text-slate-500">(optional)</span><input className={input} maxLength={80} value={draft.title} placeholder="December, or a job’s name" onChange={(e) => change(() => ({ title: e.target.value }))} /></label>
          {draft.lines.map((l) => <LineEditor key={l.id} line={l} claimId={draft.id} onChange={(p) => change((c) => ({ lines: c.lines.map((x) => (x.id === l.id ? { ...x, ...p } : x)) }))} onRemove={() => change((c) => ({ lines: c.lines.filter((x) => x.id !== l.id) }))} />)}
          <div className="flex flex-wrap gap-2">
            <button onClick={() => change((c) => ({ lines: [...c.lines, newLine('receipt')] }))} className={`${btn} border border-slate-600`}><ReceiptIcon className="h-3.5 w-3.5" /> Add an expense</button>
            {/* The rates are HMRC’s, in pence, so nobody else is offered them. */}
            {ukTax() && <button onClick={() => change((c) => ({ lines: [...c.lines, newLine('mileage')] }))} className={`${btn} border border-slate-600`}><Car className="h-3.5 w-3.5" /> Add a journey</button>}
            {!ukTax() && <p className="basis-full text-xs text-slate-400">For business driving, add an expense with the amount your country’s rate gives. Biscuit CRM only knows the UK’s.</p>}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 pt-3">
            <p className="text-sm">Total <b className="tabular-nums">{gbp(claimTotal(draft))}</b></p>
            <div className="flex gap-2">
              <button onClick={() => { setDraft(null); setMsg(null); }} className={`${btn} border border-slate-600`}>Finish later</button>
              <button onClick={send} disabled={busy} className={`${btn} bg-emerald-500 text-slate-950`}>Send for approval</button>
            </div>
          </div>
          <p className="text-xs text-slate-400">Once sent, the claim and its receipts are shared through team sync, where anyone who can open the team’s space can read them. Cover card numbers in photos.</p>
        </div>
      )}

      {waiting.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-sm font-bold">For you to approve</h4>
          {waiting.map((r) => <Decide key={r.id} r={r} busy={busy} onDecide={(ok, note) => run(async () => { await decideApproval(r.id, me, ok, note); return ok ? `Approved. ${gbp(r.amount)} for ${r.requestedBy} is with the bills to pay.` : 'Sent back with your note.'; })} />)}
        </div>
      )}

      {onRepay && !inMoney && owed.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-500/40 bg-sky-500/10 p-3 text-xs text-sky-100">
          <span>{owed.length} approved {owed.length === 1 ? 'claim' : 'claims'} to repay, {gbp(owed.reduce((t, c) => t + claimTotal(c), 0))} in all. Pay from your bank, then record it, or let the bank statement match it.</span>
          <button onClick={onRepay} className="font-bold underline">Open bills to pay</button>
        </div>
      )}

      <div className="space-y-2">
        <h4 className="text-sm font-bold">Your claims</h4>
        {!mine.length && <p className="text-xs text-slate-400">None yet.</p>}
        {mine.filter((c) => c.id !== draft?.id).map((c) => {
          const [text, colour] = status(c);
          return (
            <div key={c.id} className="space-y-2 rounded-xl border border-slate-800 bg-slate-900/40 p-3">
              <button aria-expanded={shown === c.id} onClick={() => setShown(shown === c.id ? null : c.id)} className="flex w-full flex-wrap items-center justify-between gap-2 text-left text-xs">
                <span className="flex items-center gap-2"><FileText className="h-3.5 w-3.5 text-slate-400" /><span className="font-semibold">{c.title || c.number}</span><span className="text-slate-400">{c.title ? `${c.number} · ` : ''}{ukDate((c.submittedAt || c.createdAt).slice(0, 10))}</span></span>
                <span className="flex items-center gap-3"><span className={colour}>{text}</span><b className="tabular-nums">{gbp(claimTotal(c))}</b></span>
              </button>
              {c.status === 'declined' && c.decisionNote && <p className="text-xs text-rose-200">{c.decidedBy ? `${c.decidedBy}: ` : ''}{c.decisionNote}</p>}
              {shown === c.id && <ClaimDetails id={c.id} />}
              {!draft && (c.status === 'draft' || c.status === 'declined') && (
                <div className="flex gap-3 text-xs">
                  <button onClick={() => { setMsg(null); setDraft(c); }} className="font-bold text-amber-300 underline">{c.status === 'draft' ? 'Carry on' : 'Change and send again'}</button>
                  <button onClick={() => confirm('Delete this claim and its receipts? This can’t be undone.') && run(() => deleteClaim(c.id))} className="text-slate-300 underline">Delete</button>
                </div>
              )}
              {c.status === 'submitted' && <button onClick={() => run(async () => { await withdrawClaim(c.id); return 'Taken back. Change it and send it again.'; })} className="text-xs text-slate-300 underline">Take it back</button>}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function Decide({ r, busy, onDecide }: { r: ApprovalRequest; busy: boolean; onDecide: (ok: boolean, note?: string) => void }) {
  const [note, setNote] = useState('');
  return (
    <div className="space-y-2 rounded-xl border border-slate-700 bg-slate-900/60 p-3">
      <p className="text-xs"><b>{r.requestedBy}</b> · {r.title} · <b className="tabular-nums">{gbp(r.amount)}</b></p>
      <ClaimDetails id={r.ref} />
      <div className="flex flex-wrap items-center gap-2">
        <input aria-label="Note" className={`${input} max-w-sm`} placeholder="Note (needed to send it back)" value={note} onChange={(e) => setNote(e.target.value)} />
        <button disabled={busy} onClick={() => onDecide(true, note)} className={`${btn} bg-emerald-500 text-slate-950`}>Approve</button>
        <button disabled={busy} onClick={() => onDecide(false, note)} className={`${btn} border border-slate-600 text-rose-300`}>Send back</button>
      </div>
    </div>
  );
}
