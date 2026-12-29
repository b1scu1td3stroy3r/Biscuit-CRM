'use client';

// Finance → Money out → Bills to pay: pay supplier bills with a file for the bank. A supplier
// whose bank details are new or have changed is on hold until someone confirms
// them (packages/storage/src/paymentGuard.ts).

import React, { useEffect, useState } from 'react';
import { AlertTriangle, Download, ShieldAlert, ShieldCheck } from 'lucide-react';
import { dayHere, locale } from '../packages/storage/src/country';
import { db } from '../packages/storage/src/db';
import { localDocs } from '../packages/storage/src/localDocs';
import { checkBatch, PayerAccount } from '../packages/storage/src/bacs';
import { billReference } from '../packages/storage/src/supplierBills';
import { BANK_KEY, bankState, bankWarnings, BankDetails, confirmBank, Held, HOW_LABEL, HowChecked, isHeld, loadBanks, loadChecks, numbersHeld, storedBanksAndChecks, supplierKey, tidyBank } from '../packages/storage/src/paymentGuard';
import { loadBook, needsTwo, storedBook, teamBankState, TeamHeld } from '../packages/storage/src/bankVotes';
import { loadStructure } from '../packages/storage/src/approvals';
import { BANK_VOTES_EVENT } from '../packages/storage/src/sync/bankVoteSync';
import { shareBankVote } from '../packages/storage/src/sync/teamSync';
import { cancelPaymentFile, makePaymentFile, PayableBill, waitingToPay } from '../packages/storage/src/supplierPayments';
import { home } from '../packages/storage/src/homeCurrency';

const field = 'rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-xs text-slate-100 focus:border-emerald-400 focus:outline-hidden';
const money = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home() });
const day = (iso: string) => new Date(iso).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' });
const spaced = (b: BankDetails) => `${b.sortCode.replace(/(\d\d)(?=\d)/g, '$1-')}, ${b.accountNumber}`;

/** Whether this business wants two people, kept up to date with team sync. Null until it's known. */
function useTwoPeople(): boolean | null {
  const [two, setTwo] = useState<boolean | null>(null);
  useEffect(() => {
    const read = () => { Promise.all([loadStructure(), storedBook()]).then(([s, b]) => setTwo(needsTwo(s, b))).catch(() => {}); };
    read();
    const on = ['biscuit-contacts-changed', BANK_VOTES_EVENT];
    on.forEach((e) => window.addEventListener(e, read));
    return () => on.forEach((e) => window.removeEventListener(e, read));
  }, []);
  return two;
}

/** One line on where a supplier's details stand, with the warnings that apply. */
export function BankStatus({ name, held, warnings }: { name: string; held: TeamHeld; warnings: string[] }) {
  return (
    <div className="space-y-1 text-[11px]">
      {held.state === 'ok' && held.last && <p className="flex items-start gap-1.5 text-emerald-300"><ShieldCheck className="mt-px h-3.5 w-3.5 shrink-0" /> Confirmed {day(held.last.at)} by {held.last.by}: {HOW_LABEL[held.last.how] || 'checked'}{held.last.number ? ` (${held.last.number})` : ''}.{held.enteredBy ? ` Entered by ${held.enteredBy}.` : ''}</p>}
      {held.state === 'waiting' && <p className="flex items-start gap-1.5 text-amber-300"><ShieldAlert className="mt-px h-3.5 w-3.5 shrink-0" /> On hold: {held.mine ? `you entered these, so somebody else needs to confirm them with ${name}. They’ll see it in Finance → Money out → Bills to pay.` : `${held.enteredBy} entered these. Check them with ${name}, then confirm.`}{held.last && ` They were ${spaced(held.last)}, confirmed on ${day(held.last.at)}.`}{held.unowned && ' First, whoever set the two-person rule needs to say whose computers these are, in Management → Business set-up.'}</p>}
      {held.state === 'new' && <p className="flex items-start gap-1.5 text-amber-300"><ShieldAlert className="mt-px h-3.5 w-3.5 shrink-0" /> On hold: nobody has confirmed these bank details with {name}.</p>}
      {held.state === 'changed' && held.last && <p className="flex items-start gap-1.5 font-semibold text-rose-300"><ShieldAlert className="mt-px h-3.5 w-3.5 shrink-0" /> On hold: these are different from the details confirmed on {day(held.last.at)} ({spaced(held.last)}).</p>}
      {held.state === 'missing' && <p className="text-slate-400">Add a 6-digit sort code and 8-digit account number.</p>}
      {warnings.map((w) => <p key={w} className="flex items-start gap-1.5 text-amber-300"><AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" /> {w}</p>)}
    </div>
  );
}

/** The reminder shown before a bill is paid by hand from the bank's own website. */
export function PayByHandNote({ name }: { name: string }) {
  const banks = loadBanks();
  const two = useTwoPeople();
  const held: TeamHeld = two ? teamBankState(name, banks, loadBook()) : bankState(name, banks, loadChecks());
  return (
    <div className="space-y-2 rounded-xl border border-slate-700 bg-slate-950 p-3">
      <BankStatus name={name} held={held.state === 'missing' ? { state: 'new' } : held} warnings={bankWarnings(name, banks)} />
      {held.state !== 'ok' && <p className="text-[11px] text-slate-300">Before you pay, ring them on a number you already had, not one from the bill or a recent email. If you’ve paid already and it feels wrong, ring your bank now: 159 reaches most UK banks.</p>}
    </div>
  );
}

function ConfirmBank({ name, seen, first, two, by, numbers, onDone }: { name: string; seen: BankDetails; first: boolean; two: boolean; by: string; numbers: string[]; onDone: (error?: string) => void }) {
  const [how, setHow] = useState<HowChecked | ''>('');
  const [number, setNumber] = useState(numbers[0] || '');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!how) return;
    setBusy(true);
    try { await (two ? shareBankVote({ supplier: name, seen, act: 'confirmed', name: by, how, number }) : confirmBank(name, seen, how, by, number)); onDone(); } catch (err) { onDone(err instanceof Error ? err.message : 'That wasn’t saved.'); } finally { setBusy(false); }
  };
  const option = (value: HowChecked, label: string) => (
    <label className="flex items-start gap-2 text-xs text-slate-200"><input type="radio" name={`how-${supplierKey(name)}`} checked={how === value} onChange={() => setHow(value)} className="mt-0.5" /> {label}</label>
  );
  return (
    <div className="space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/5 p-3">
      <p className="text-xs text-slate-200">Read these to {name} and have them agree every digit: <strong className="font-mono">{spaced(seen)}</strong></p>
      {option('rang', 'I rang them on a number we already had')}
      {how === 'rang' && (
        <div className="space-y-1 pl-5">
          <label className="block text-[11px] text-slate-300">Number you rang <input value={number} onChange={(e) => setNumber(e.target.value)} className={`${field} ml-1 w-44`} /></label>
          {numbers.length > 0 && <p className="text-[11px] text-slate-400">In Biscuit CRM: {numbers.join(', ')}. Check it wasn’t changed recently too.</p>}
          <p className="text-[11px] text-amber-200">Not a number from the email, letter or call that gave you these details. Use an old invoice, or their website typed in yourself.</p>
        </div>
      )}
      {option('person', 'I checked with them face to face')}
      {first && option('paid', 'We’ve paid this exact account before, and they got the money')}
      <button type="button" onClick={save} disabled={!how || busy} className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50">Confirm these details</button>
    </div>
  );
}

export default function SupplierPayments({ bills, currentUser }: { bills: PayableBill[]; currentUser: string }) {
  const [payer, setPayer] = useState<PayerAccount>(() => {
    const blank = { accountName: '', sortCode: '', accountNumber: '' };
    try { return { ...blank, ...JSON.parse(localDocs.getItem('biscuit_crm_bank_details') || '{}') }; } catch { return blank; }
  });
  const [banks, setBanks] = useState(loadBanks);
  const [checks, setChecks] = useState(loadChecks);
  const two = useTwoPeople();
  const [book, setBook] = useState(loadBook);
  const [sending, setSending] = useState('');
  const [refs, setRefs] = useState<Record<string, string>>({});
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState('');
  const [contacts, setContacts] = useState<any[]>([]);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => { db.contacts.toArray().then(setContacts).catch(() => {}); }, []);

  const unpaid = bills.filter(waitingToPay);
  const list = unpaid.filter((b) => !b.bacsBatchRef);
  const files = [...new Set(unpaid.map((b) => b.bacsBatchRef).filter(Boolean))] as string[];
  // Nothing can be ticked until it's known which rule applies.
  const stateOf = (b: PayableBill): TeamHeld => (two === null ? { state: 'missing' } : two ? teamBankState(b.counterparty, banks, book) : bankState(b.counterparty, banks, checks));
  const ready = list.filter((b) => stateOf(b).state === 'ok');
  const chosen = ready.filter((b) => picked.has(b.id));
  const problems = chosen.length ? checkBatch(payer, chosen.map((b) => ({ id: b.id, payeeName: b.counterparty, ...tidyBank(banks[supplierKey(b.counterparty)])!, amount: b.grossAmount, reference: refs[b.id] ?? billReference(b) }))) : [];

  const refresh = async () => { const now = await storedBanksAndChecks(); setBanks(now.banks); setChecks(now.checks); setBook(await storedBook()); };
  useEffect(() => {
    const f = () => { refresh().catch(() => {}); };
    window.addEventListener(BANK_VOTES_EVENT, f);
    return () => window.removeEventListener(BANK_VOTES_EVENT, f);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const sendForCheck = async (b: PayableBill, seen: BankDetails) => {
    setSending(b.id); setNotice(null);
    try { await shareBankVote({ supplier: b.counterparty, seen, act: 'entered', name: currentUser }); setNotice({ ok: true, text: `Sent. ${b.counterparty} can be paid once a colleague has confirmed the details.` }); }
    catch (err) { setNotice({ ok: false, text: err instanceof Error ? err.message : 'That wasn’t sent.' }); }
    finally { setSending(''); await refresh().catch(() => {}); }
  };
  const saveBank = (name: string, part: Partial<BankDetails>) => {
    const key = supplierKey(name);
    const next = { ...banks, [key]: { sortCode: '', accountNumber: '', ...(Object.hasOwn(banks, key) ? banks[key] : {}), ...part } };
    setBanks(next);
    setConfirming('');
    localDocs.setItem(BANK_KEY, JSON.stringify(next));
  };
  const savePayer = (next: PayerAccount) => { setPayer(next); localDocs.setItem('biscuit_crm_bank_details', JSON.stringify(next)); };

  const download = async (format: 'std18' | 'csv') => {
    setNotice(null);
    try {
      const file = await makePaymentFile({ ids: chosen.map((b) => b.id), payer, format, references: refs });
      const url = URL.createObjectURL(new Blob([file.content], { type: format === 'csv' ? 'text/csv;charset=utf-8' : 'text/plain;charset=us-ascii' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `${file.batchRef}_${dayHere()}.${format === 'csv' ? 'csv' : 'txt'}`;
      a.click();
      URL.revokeObjectURL(url);
      setPicked(new Set());
      setNotice({ ok: true, text: `${file.batchRef}: ${file.count} payment${file.count === 1 ? '' : 's'}, ${money(file.totalPence / 100)}. Upload it to your bank and approve it there. Nothing is paid until you do; then mark the bills as paid here.` });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'The file couldn’t be made.' });
      await refresh().catch(() => {});
    }
  };

  if (!unpaid.length) return null;
  return (
    <section aria-label="Pay by bank file" className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/50 p-4">
      <div>
        <h5 className="text-sm font-bold text-white">Pay by bank file</h5>
        <p className="max-w-3xl text-xs text-slate-400">Tick the bills to pay, then upload the file to your business bank. New or changed bank details are on hold until you’ve confirmed them with the supplier: a changed account number is how invoice fraud gets paid.</p>
      </div>
      {notice && <p role="status" className={`rounded-xl border p-3 text-xs ${notice.ok ? 'border-emerald-500/30 bg-emerald-500/5 text-emerald-300' : 'border-rose-500/30 bg-rose-500/5 text-rose-300'}`}>{notice.text}</p>}

      <ul className="space-y-2">
        {list.map((b) => {
          const held = stateOf(b);
          const bank = (Object.hasOwn(banks, supplierKey(b.counterparty)) && banks[supplierKey(b.counterparty)]) || { sortCode: '', accountNumber: '' };
          const seen = tidyBank(bank);
          return (
            <li key={b.id} className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex min-w-44 flex-1 items-center gap-2 text-sm font-semibold text-white">
                  <input type="checkbox" checked={held.state === 'ok' && picked.has(b.id)} disabled={held.state !== 'ok'} onChange={(e) => setPicked((p) => { const n = new Set(p); if (e.target.checked) n.add(b.id); else n.delete(b.id); return n; })} aria-label={`Pay ${b.counterparty} ${money(b.grossAmount)}`} />
                  {b.counterparty}
                </label>
                <label className="text-[11px] text-slate-400">Sort code <input value={bank.sortCode} onChange={(e) => saveBank(b.counterparty, { sortCode: e.target.value })} inputMode="numeric" placeholder="12-34-56" className={`${field} ml-1 w-24`} /></label>
                <label className="text-[11px] text-slate-400">Account <input value={bank.accountNumber} onChange={(e) => saveBank(b.counterparty, { accountNumber: e.target.value })} inputMode="numeric" placeholder="12345678" className={`${field} ml-1 w-24`} /></label>
                <label className="text-[11px] text-slate-400">Reference <input value={refs[b.id] ?? billReference(b)} maxLength={18} onChange={(e) => setRefs((r) => ({ ...r, [b.id]: e.target.value }))} className={`${field} ml-1 w-36 uppercase`} /></label>
                <span className="font-mono text-sm font-bold text-white">{money(b.grossAmount)}</span>
              </div>
              <BankStatus name={b.counterparty} held={held} warnings={bankWarnings(b.counterparty, banks)} />
              {two && seen && (held.state === 'new' || held.state === 'changed') && <button type="button" disabled={!!sending} onClick={() => sendForCheck(b, seen)} className="rounded-lg border border-amber-500/50 px-3 py-1.5 text-xs font-bold text-amber-200 hover:bg-amber-500/10 disabled:opacity-50">{sending === b.id ? 'Sending…' : 'Ask a colleague to check'}</button>}
              {(two ? held.state === 'waiting' && !held.mine : isHeld(held)) && seen && (confirming === b.id
                ? <ConfirmBank name={b.counterparty} seen={seen} first={two ? !held.last : held.state === 'new'} two={!!two} by={currentUser} numbers={numbersHeld(b.counterparty, contacts)} onDone={(error) => { setNotice(error ? { ok: false, text: error } : null); setConfirming(''); refresh().catch(() => {}); }} />
                : <button type="button" onClick={() => setConfirming(b.id)} className="rounded-lg border border-amber-500/50 px-3 py-1.5 text-xs font-bold text-amber-200 hover:bg-amber-500/10">I’ve checked with them</button>)}
            </li>
          );
        })}
      </ul>

      {ready.length > 0 && (
        <div className="space-y-3 border-t border-slate-800 pt-3">
          <div className="flex flex-wrap gap-3 text-[11px] text-slate-400">
            <label>Your account name <input value={payer.accountName} onChange={(e) => savePayer({ ...payer, accountName: e.target.value })} className={`${field} ml-1 w-44`} /></label>
            <label>Your sort code <input value={payer.sortCode} onChange={(e) => savePayer({ ...payer, sortCode: e.target.value })} inputMode="numeric" className={`${field} ml-1 w-24`} /></label>
            <label>Your account <input value={payer.accountNumber} onChange={(e) => savePayer({ ...payer, accountNumber: e.target.value })} inputMode="numeric" className={`${field} ml-1 w-24`} /></label>
          </div>
          {problems.length > 0 && <ul className="space-y-0.5 text-[11px] text-amber-300">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
          <p className="text-xs text-amber-200">Before you give this file to your bank, check who’s being paid, their account numbers and the amounts. Once a payment’s made, it can be hard to get back.</p>
          <div className="flex flex-wrap items-center gap-2">
            {(['std18', 'csv'] as const).map((f) => (
              <button key={f} type="button" onClick={() => download(f)} disabled={!chosen.length || problems.length > 0} className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold disabled:cursor-not-allowed disabled:opacity-50 ${f === 'std18' ? 'bg-emerald-600 text-white hover:bg-emerald-500' : 'border border-slate-700 text-slate-200 hover:bg-slate-800'}`}><Download className="h-3.5 w-3.5" /> {f === 'std18' ? 'Standard 18 file' : 'CSV file'}</button>
            ))}
            <span className="text-xs text-slate-300">{chosen.length} chosen, {money(chosen.reduce((a, b) => a + b.grossAmount, 0))}</span>
          </div>
        </div>
      )}

      {files.map((ref) => {
        const inFile = unpaid.filter((b) => b.bacsBatchRef === ref);
        return (
          <p key={ref} className="text-[11px] text-slate-400">
            <span className="font-mono text-slate-200">{ref}</span>: {inFile.length} bill{inFile.length === 1 ? '' : 's'}, {money(inFile.reduce((a, b) => a + b.grossAmount, 0))}, waiting to be marked as paid.{' '}
            <button type="button" onClick={() => { if (window.confirm(`Only do this if ${ref} never went to your bank, or these bills could be paid twice. Put them back on the list?`)) cancelPaymentFile(ref).then(() => setNotice(null)).catch(() => setNotice({ ok: false, text: 'That wasn’t saved.' })); }} className="underline hover:text-slate-200">It never went to the bank</button>
          </p>
        );
      })}
    </section>
  );
}
