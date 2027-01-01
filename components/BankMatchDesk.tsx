'use client';

// Bank reconciliation: import a statement, let Biscuit match what it can,
// then deal with the rest one click at a time. Lines are saved, so a
// half-finished reconciliation is still there next visit.

import { needsBooks } from './InMoney';
import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { Landmark, Sparkles, Check, EyeOff } from 'lucide-react';
import { TaxWord, taxWord } from '../packages/storage/src/country';
import { db, BankStatementLine, JournalEntry } from '../packages/storage/src/db';
import { MatchCandidate, readBankFile, planMatches, Payable } from '../packages/storage/src/bankMatch';
import { applyMatch, autoMatch, ignoreLine, importBankLines, loadPayables, postUnmatched, tickOffRecorded } from '../packages/storage/src/bankMatchStore';
import { Invoice, ukDate } from '../packages/storage/src/invoicing';
import { CARD_COMPANIES, feeFor, likelyPayout, PAYPAL_BALANCE, recordPayout, waitingPayouts } from '../packages/storage/src/cardPayouts';
import { CARD_MACHINE } from '../packages/storage/src/till';
import { COST_KINDS } from '../packages/storage/src/costKinds';
import { OWED, OWED_KINDS, owedIn, owedTo, stillOwed } from '../packages/storage/src/payroll';
import { findRecordedBankEntries } from '../packages/storage/src/ledger';
import { PURCHASE_VAT_CODES, VAT_CODES, VatBasis, VatCode, usualBuy, usualCode } from '../packages/storage/src/vat';
import StatementFolder from './StatementFolder';
import { homeSign } from '../packages/storage/src/homeCurrency';

function BankMatchDesk({ vatBasis, onMatched }: { vatBasis: VatBasis; onMatched?: () => void }) {
  const [lines, setLines] = useState<BankStatementLine[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [payables, setPayables] = useState<Payable[]>([]);
  const [journal, setJournal] = useState<JournalEntry[]>([]);
  const [notice, setNotice] = useState<string>('');
  const [error, setError] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [codes, setCodes] = useState<Record<number, VatCode>>({});
  const payOwed = useMemo(() => { const o = stillOwed(journal); return OWED_KINDS.filter(k => owedIn(o, k) > 0); }, [journal]);
  const [kinds, setKinds] = useState<Record<number, string>>({});
  const [memos, setMemos] = useState<Record<number, string>>({});
  const [showDone, setShowDone] = useState(false);

  useEffect(() => {
    const a = liveQuery(() => db.bankLines.toArray()).subscribe({ next: setLines, error: () => {} });
    const b = liveQuery(() => db.invoices.toArray()).subscribe({ next: setInvoices, error: () => {} });
    const c = liveQuery(() => loadPayables()).subscribe({ next: setPayables, error: () => {} });
    const d = liveQuery(() => db.journalEntries.toArray()).subscribe({ next: setJournal, error: () => {} });
    return () => { a.unsubscribe(); b.unsubscribe(); c.unsubscribe(); d.unsubscribe(); };
  }, []);

  const pending = useMemo(() => lines.filter(l => l.status === 'PENDING').sort((x, y) => x.date.localeCompare(y.date)), [lines]);
  const done = useMemo(() => lines.filter(l => l.status !== 'PENDING').sort((x, y) => y.date.localeCompare(x.date)), [lines]);
  // Money already in the ledger, such as a payment recorded on the Invoices tab.
  const recorded = useMemo(() => new Map(pending.flatMap(l => { const e = findRecordedBankEntries(l, journal); return e ? [[l.id!, e] as const] : []; })), [pending, journal]);
  const plan = useMemo(() => planMatches(pending.filter(l => !recorded.has(l.id!)).map(l => ({ ...l, id: l.id!, fingerprint: l.fingerprint || '' })), invoices, payables), [pending, recorded, invoices, payables]);
  const waiting = useMemo(() => waitingPayouts(journal), [journal]), takings = useMemo(() => waitingPayouts(journal, CARD_MACHINE), [journal]), paypals = useMemo(() => waitingPayouts(journal, PAYPAL_BALANCE), [journal]);
  const [machine, setMachine] = useState<Record<number, boolean>>({});
  const [payouts, setPayouts] = useState<Record<number, string[]>>({});
  const suggestionsFor = (id: number): MatchCandidate[] => {
    const auto = plan.auto.find(a => a.lineId === id);
    return auto ? [auto.match] : plan.suggestions.get(id) || [];
  };

  const run = async (fn: () => Promise<void>) => {
    setError(''); setBusy(true);
    try { await fn(); onMatched?.(); } catch (e: any) { setError(e?.message || 'Something went wrong.'); } finally { setBusy(false); }
  };

  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setNotice('');
    run(async () => {
      const { lines: parsed, turned } = readBankFile(file.name, await file.text());
      if (!parsed.length) throw new Error('No transactions found in that file. Export it from your bank as CSV or OFX.');
      const { added, skipped } = await importBankLines(parsed);
      const { matched, suggested } = await autoMatch(vatBasis);
      setNotice(`${added} line${added === 1 ? '' : 's'} added${skipped ? `, ${skipped} already here` : ''}. ${matched} matched automatically${suggested ? `, ${suggested} with suggestions` : ''}.${turned ? ` The dates in that file are ${turned} first, so that’s how they were read.` : ''}`);
    });
  };

  return (
    <div className="space-y-6">
      <div className="p-6 bg-slate-900 border border-slate-800 rounded-2xl flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <h3 className="text-sm font-bold text-white">Bank reconciliation</h3>
          <p className="text-xs text-slate-400 mt-1 max-w-2xl">
            Import a statement (CSV or OFX from your bank). Payments that clearly match an open invoice or a supplier bill are settled for you; the rest get suggestions. The file is read on this device and never uploaded. Importing the same statement twice is safe.
          </p>
        </div>
        <label className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold rounded-lg cursor-pointer transition flex items-center gap-2 shrink-0">
          <Landmark className="w-4 h-4" />
          <span>{busy ? 'Working…' : 'Import bank statement'}</span>
          <input type="file" accept=".csv,.ofx,.qfx,.txt" onChange={onFile} className="hidden" disabled={busy} aria-label="Import bank statement" />
        </label>
      </div>

      <StatementFolder full onPicked={onMatched} />

      {notice && <div role="status" className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs">{notice}</div>}
      {error && <div role="alert" className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">{error}</div>}

      {pending.length > 0 ? (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
          <div className="p-4 border-b border-slate-800 flex items-center justify-between gap-3">
            <span className="text-xs font-bold text-slate-200">To reconcile ({pending.length})</span>
            {plan.auto.length > 0 && (
              <button disabled={busy} onClick={() => run(async () => { const r = await autoMatch(vatBasis); setNotice(`${r.matched} matched automatically.`); })}
                className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-md text-[11px] font-semibold flex items-center gap-1">
                <Sparkles className="w-3 h-3" /> Apply {plan.auto.length} sure match{plan.auto.length === 1 ? '' : 'es'}
              </button>
            )}
          </div>
          <ul className="divide-y divide-slate-800/60 max-h-[600px] overflow-y-auto">
            {pending.map(l => {
              const sugg = suggestionsFor(l.id!);
              const already = recorded.get(l.id!);
              const code = codes[l.id!] ?? (l.type === 'CREDIT' ? usualCode() : usualBuy());
              return (
                <li key={l.id} className="p-4 text-xs space-y-3" data-testid="bank-line">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <div className="font-semibold text-white">{l.description}</div>
                      <div className="text-[11px] text-slate-400 font-mono">{ukDate(l.date)}</div>
                    </div>
                    <span className={`font-mono font-bold ${l.type === 'CREDIT' ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {l.type === 'CREDIT' ? '+' : '−'}{homeSign()}{l.amount.toFixed(2)}
                    </span>
                  </div>
                  {already && (
                    <div className="flex flex-wrap items-center justify-between gap-2 p-2 rounded-lg bg-slate-950 border border-slate-800">
                      <div>
                        <span className="text-slate-200 font-semibold">Already recorded: {already[0].memo || already[0].reference}</span>
                        <span className="text-slate-500"> · {already[0].entryDate}, same amount</span>
                      </div>
                      <button disabled={busy} onClick={() => run(() => tickOffRecorded(l.id!))}
                        className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded-md text-[11px] font-semibold flex items-center gap-1">
                        <Check className="w-3 h-3" /> Tick off
                      </button>
                    </div>
                  )}
                  {sugg.length > 0 && (
                    <div className="space-y-1.5">
                      {sugg.map(s => (
                        <div key={`${s.kind}:${s.id}`} className="flex flex-wrap items-center justify-between gap-2 p-2 rounded-lg bg-slate-950 border border-slate-800">
                          <div>
                            <span className="text-slate-200 font-semibold">{s.kind === 'invoice' ? 'Pays ' : s.refund ? 'Refund on credit note ' : 'Pays supplier bill '}{s.label}</span>
                            <span className="text-slate-500"> · {s.reasons.join(', ')}</span>
                          </div>
                          <button disabled={busy} onClick={() => run(() => applyMatch(l.id!, s, vatBasis))}
                            className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded-md text-[11px] font-semibold flex items-center gap-1">
                            <Check className="w-3 h-3" /> {s.partial ? 'Match as part payment' : 'Match'}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                  {l.type === 'CREDIT' && !already && takings.length > 0 && !/stripe|paypal/i.test(l.description) && !CARD_COMPANIES.test(l.description) && !machine[l.id!] && <button onClick={() => setMachine(m => ({ ...m, [l.id!]: true }))} className="text-[11px] text-slate-300 underline">It’s from our card machine</button>}
                  {l.type === 'CREDIT' && !already && (/stripe/i.test(l.description) ? waiting.length : /paypal/i.test(l.description) ? paypals.length : takings.length && (CARD_COMPANIES.test(l.description) || machine[l.id!])) ? (() => {
                    const by = /stripe/i.test(l.description) ? 'Stripe' : /paypal/i.test(l.description) ? 'PayPal' : null, list = by === 'Stripe' ? waiting : by ? paypals : takings, fees = by ? `${by}’s fee` : 'The card fee';
                    const picked = payouts[l.id!] ?? (likelyPayout(l, list, /./) ?? []).map(w => w.source);
                    const chosen = list.filter(w => picked.includes(w.source)), fee = feeFor(chosen, l.amount);
                    return (
                      <fieldset className="p-3 rounded-lg bg-slate-950 border border-slate-800 space-y-2">
                        <legend className="px-1 text-slate-200 font-semibold">Which {by === 'PayPal' ? 'PayPal payments' : by ? 'card payments' : 'card takings'} is this payout for?</legend>
                        {list.map(w => <label key={w.source} className="flex items-center gap-2"><input type="checkbox" checked={picked.includes(w.source)} onChange={e => setPayouts(p => ({ ...p, [l.id!]: e.target.checked ? [...picked, w.source] : picked.filter(x => x !== w.source) }))} /> <span className="flex-1">{w.label} <span className="text-slate-400">· {ukDate(w.date)}</span></span> <span className="font-mono">{homeSign()}{w.amount.toFixed(2)}</span></label>)}
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-slate-300">{!chosen.length ? 'Tick the ones it covers.' : fee < 0 ? 'These come to less than was paid in.' : `${fees}: ${homeSign()}${fee.toFixed(2)}`}</span>
                          <button disabled={busy || !chosen.length || fee < 0} onClick={() => run(async () => { const f = await recordPayout(l.id!, picked, by === 'Stripe' ? undefined : by ? PAYPAL_BALANCE : CARD_MACHINE); setNotice(`Payout recorded, with ${homeSign()}${f.toFixed(2)} of ${by ? `${by}’s` : 'card'} fees as a cost.`); })}
                            className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white rounded-md text-[11px] font-semibold flex items-center gap-1"><Check className="w-3 h-3" /> Record payout</button>
                        </div>
                      </fieldset>
                    );
                  })() : null}
                  {l.type === 'DEBIT' && !already && !sugg.length && /\brefund/i.test(l.description) && (
                    <p className="text-[11px] text-amber-300">Paying a customer back? Raise the credit note first in Credit Control, then match this line to it. Posting it here would count it as a purchase and reclaim its {taxWord()}.</p>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-slate-500">{already ? 'Or it’s different money:' : sugg.length ? 'Or no document:' : 'No matching document:'}</span>
                    <input value={memos[l.id!] ?? ''} onChange={e => setMemos(m => ({ ...m, [l.id!]: e.target.value }))} placeholder="What was it? (optional)"
                      aria-label="What was it" className="bg-slate-950 border border-slate-700 rounded-md px-2 py-1 text-[11px] text-slate-200 w-48" />
                    {l.type === 'DEBIT' && <select value={kinds[l.id!] ?? ''} onChange={e => setKinds(k => ({ ...k, [l.id!]: e.target.value }))} aria-label="What it was for"
                      className="bg-slate-950 border border-slate-700 rounded-md px-2 py-1 text-[11px] text-slate-200">
                      <option value="">Kind: not sure</option>
                      {payOwed.length > 0 && <optgroup label="Already recorded in Payroll">{payOwed.map(k => <option key={k} value={OWED[k].account}>{OWED[k].label}</option>)}</optgroup>}
                      {COST_KINDS.map(k => <option key={k.account} value={k.account}>{k.label}</option>)}
                    </select>}
                    {!owedTo(kinds[l.id!]) && <select value={code} onChange={e => setCodes(c => ({ ...c, [l.id!]: e.target.value as VatCode }))} aria-label={`${TaxWord()} treatment`}
                      className="bg-slate-950 border border-slate-700 rounded-md px-2 py-1 text-[11px] text-slate-200">
                      {(l.type === 'CREDIT' ? VAT_CODES : PURCHASE_VAT_CODES).map(c => <option key={c.code} value={c.code}>{c.label}</option>)}
                    </select>}
                    <button disabled={busy} onClick={() => run(() => postUnmatched(l.id!, code, memos[l.id!]?.trim() || undefined, kinds[l.id!]))}
                      className="px-2.5 py-1 bg-slate-700 hover:bg-slate-600 text-white rounded-md text-[11px] font-semibold">Post to ledger</button>
                    <button disabled={busy} onClick={() => run(() => ignoreLine(l.id!))} title="For transfers between your own accounts"
                      className="px-2.5 py-1 text-slate-400 hover:text-white rounded-md text-[11px] flex items-center gap-1"><EyeOff className="w-3 h-3" /> Ignore</button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        <div className="p-12 text-center border-2 border-dashed border-slate-800 rounded-2xl">
          <Landmark className="w-8 h-8 text-slate-600 mx-auto mb-2" />
          <p className="text-xs text-slate-400">{lines.length ? 'Everything is reconciled.' : 'No bank statement imported yet.'}</p>
          <p className="text-[11px] text-slate-600 mt-0.5">Export a statement from your online banking as CSV or OFX and import it here.</p>
        </div>
      )}

      {done.length > 0 && (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl">
          <button onClick={() => setShowDone(s => !s)} className="w-full p-4 text-left text-xs font-bold text-slate-300">
            {showDone ? 'Hide' : 'Show'} reconciled lines ({done.length})
          </button>
          {showDone && (
            <ul className="divide-y divide-slate-800/60 max-h-[400px] overflow-y-auto">
              {done.map(l => (
                <li key={l.id} className="px-4 py-2.5 text-[11px] flex justify-between gap-3">
                  <span className="text-slate-300">{ukDate(l.date)} · {l.description}</span>
                  <span className="text-slate-500 text-right">{l.type === 'CREDIT' ? '+' : '−'}{homeSign()}{l.amount.toFixed(2)} · {l.matchedTo?.label || (l.status === 'IGNORED' ? 'Ignored' : 'Reconciled')}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

export default needsBooks(BankMatchDesk, 'Bank statements are matched by someone who can open the books.');
