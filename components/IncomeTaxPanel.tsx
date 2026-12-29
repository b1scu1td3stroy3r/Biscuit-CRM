'use client';

// Making Tax Digital for Income Tax: the year so far under HMRC's headings,
// and a file for the software that sends it (incomeTax.ts).

import { needsBooks } from './InMoney';
import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { Check, Download } from 'lucide-react';
import { dayHere } from '../packages/storage/src/country';
import { db, JournalEntry } from '../packages/storage/src/db';
import { downloadCsv } from '../packages/storage/src/csv';
import { AssetKind, changedSince, HEADINGS, Heading, IncomeTaxSettings, INCOME_TAX_KEY, invoicedRecords, paidRecords, quarterlyUpdate, quartersOf, readSettings, saveIncomeTax, taxYearOf, updateSheets } from '../packages/storage/src/incomeTax';
import { currentVatBasis } from '../packages/storage/src/invoiceStore';
import { addDays, Invoice, ukDate } from '../packages/storage/src/invoicing';
import { loadInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { toXlsx } from '../packages/storage/src/xlsx';
import { downloadText } from '../lib/downloadText';

const gbp = (n: number) => n.toLocaleString('en-GB', { style: 'currency', currency: 'GBP' });
const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-purple-400 focus:outline-hidden disabled:opacity-50';
const btn = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const label = 'block space-y-1 text-xs text-slate-300';
const FIRST_YEAR = 2026; // when the scheme began
const yearName = (y: number) => `${y} to ${y + 1}`;
const plain = (account: string) => account.replace(/^\s*\d+\s*/, '');

function IncomeTaxPanel() {
  const [data, setData] = useState<{ ledger: JournalEntry[]; invoices: Invoice[]; assets: AssetKind[]; s: IncomeTaxSettings; business: string; vat: 'invoice' | 'cash' } | null>(null);
  const [picked, setPicked] = useState<{ year?: number; quarter?: number }>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    const sub = liveQuery(() => Promise.all([db.journalEntries.toArray(), db.invoices.toArray(), db.settings.get(INCOME_TAX_KEY), loadInvoiceSettings(), currentVatBasis(), db.fixedAssets.toArray()])).subscribe({
      next: ([ledger, invoices, s, inv, vat, assets]) => setData({ ledger, invoices, assets, s: readSettings(s?.value), business: inv.company.name || '', vat }),
      error: () => setMsg({ ok: false, text: 'These records couldn’t be loaded. Reload the page to try again.' }),
    });
    return () => sub.unsubscribe();
  }, []);
  const records = useMemo(() => data && (data.s.basis === 'cash' ? paidRecords(data.ledger, data.invoices, data.assets) : invoicedRecords(data.ledger)), [data]);
  if (!data || !records) return msg ? <p role="alert" className="text-sm text-rose-300">{msg.text}</p> : <p className="text-sm text-slate-400">Adding it up…</p>;

  const { s } = data, today = dayHere(), thisYear = taxYearOf(today, s.period);
  const year = picked.year ?? thisYear, quarters = quartersOf(year, s.period);
  const isSent = (n: number) => s.sent.some((x) => x.year === year && x.quarter === n);
  // The next one to send.
  const usual = quarters.find((q) => q.due >= today && !isSent(q.n))?.n ?? 4;
  const quarter = quarters.find((q) => q.n === (picked.quarter ?? usual))!;
  const u = quarterlyUpdate(records, quarter, s);
  const sent = s.sent.find((x) => x.year === year && x.quarter === quarter.n), changes = sent ? changedSince(sent, u) : [];
  const sentThisYear = s.sent.some((x) => x.year === year), ended = quarter.to < today;
  // HMRC takes an update up to 10 days before the period ends.
  const sendable = addDays(quarter.to, -10) <= today;
  const run = async (f: () => Promise<unknown>, text?: string) => { setMsg(null); try { await f(); if (text) setMsg({ ok: true, text }); } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); } };
  const change = (x: Partial<IncomeTaxSettings>) => run(() => saveIncomeTax((now) => ({ ...now, ...x })));
  const file = `income-tax-${year}-quarter-${quarter.n}`;
  const shown = HEADINGS.filter((h) => h.side === 'income' || !s.simple);

  return (
    <section aria-label="Income Tax" className="space-y-5 text-slate-100">
      <div className="max-w-3xl space-y-2">
        <h3 className="text-base font-bold">Income Tax for sole traders</h3>
        <p className="text-xs text-slate-400">Under Making Tax Digital, sole traders send HMRC their totals four times a year. It started in April 2026 for anyone with over £50,000 a year from self-employment and property before costs. That falls to £30,000 in April 2027 and £20,000 in April 2028. It isn’t for limited companies.</p>
        <p className="text-xs text-slate-400"><b className="text-slate-200">Biscuit CRM adds it up but doesn’t send it.</b> Download the file, then bring it into software from <a className="text-amber-300 underline" href="https://www.gov.uk/guidance/find-software-thats-compatible-with-making-tax-digital-for-income-tax" target="_blank" rel="noopener noreferrer">HMRC’s list</a> that takes a spreadsheet. Import the file rather than typing or pasting the figures: HMRC doesn’t allow those. An accountant has looked at the headings with made-up figures. Ask yours about anything unusual.</p>
      </div>
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`rounded-lg border p-3 text-xs ${msg.ok ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200' : 'border-rose-500/40 bg-rose-500/10 text-rose-200'}`}>{msg.text}</p>}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className={label}><span>Tax year</span><select className={input} value={year} onChange={(e) => setPicked({ year: Number(e.target.value), quarter: Number(e.target.value) === thisYear ? undefined : 4 })}>{[thisYear, thisYear - 1].filter((y) => y >= FIRST_YEAR || y === thisYear).map((y) => <option key={y} value={y}>{yearName(y)}</option>)}</select></label>
        <label className={label}><span>Update</span><select className={input} value={quarter.n} onChange={(e) => setPicked({ year, quarter: Number(e.target.value) })}>{quarters.map((q) => <option key={q.n} value={q.n}>{ukDate(q.from)} to {ukDate(q.to)}{isSent(q.n) ? ' (sent)' : ''}</option>)}</select></label>
        <label className={label}><span>Money counts</span><select className={input} value={s.basis} onChange={(e) => change({ basis: e.target.value as IncomeTaxSettings['basis'] })}><option value="cash">When it’s paid (most sole traders)</option><option value="traditional">When it’s invoiced</option></select></label>
        <label className={label}><span>Quarters</span><select className={input} disabled={sentThisYear} value={s.period} onChange={(e) => { setPicked({}); change({ period: e.target.value as IncomeTaxSettings['period'] }); }}><option value="standard">From 6 April (standard)</option><option value="calendar">From 1 April (calendar)</option></select></label>
      </div>
      {sentThisYear && <p className="text-xs text-slate-400">HMRC doesn’t let you change the quarters once you’ve sent an update for the year.</p>}
      <label className="flex items-start gap-2 text-xs text-slate-300"><input type="checkbox" className="mt-0.5" checked={s.simple} onChange={(e) => change({ simple: e.target.checked })} /><span>Send one total for costs. HMRC allows it if your turnover for the year is below £90,000.</span></label>
      {s.basis === 'traditional' && data.vat === 'cash' && <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">Your VAT is on cash accounting, so Biscuit CRM’s ledger only has invoices and bills once they’re paid. Unpaid ones aren’t in these figures.</p>}

      <p className="text-sm">{ukDate(quarter.from)} to {ukDate(quarter.to)}. {sent ? `You marked it as sent on ${ukDate(sent.on)}.` : <>{quarter.due < today ? 'It was due by' : ended ? 'Send it by' : 'Not finished yet. It’s due by'} <b>{ukDate(quarter.due)}</b>.</>} Each update covers the tax year so far, so it replaces the one before.</p>
      {changes.length > 0 && <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200"><p className="font-bold">These have changed since you sent it</p><ul className="mt-1 list-disc pl-5">{changes.map((c) => <li key={c.label}>{c.label}: {gbp(c.was)} then, {gbp(c.is)} now</li>)}</ul><p className="mt-1">{quarter.n === 4 ? 'This was the last update of the year, so send it again before your tax return.' : 'You don’t need to send it again. The next update corrects it.'}</p></div>}
      {u.checks.length > 0 && <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200"><p className="font-bold">Check before you send it</p><ul className="mt-1 list-disc space-y-1 pl-5">{u.checks.map((c) => <li key={c}>{c}</li>)}</ul></div>}

      <div className="max-w-3xl overflow-x-auto rounded-xl border border-slate-800">
        <table aria-label="Totals for HMRC" className="w-full text-left text-xs tabular-nums">
          <thead className="border-b border-slate-800 bg-slate-950 text-slate-400"><tr><th className="p-2.5">HMRC’s heading</th><th className="p-2.5 text-right">Year so far</th></tr></thead>
          <tbody>
            {shown.map((h) => <tr key={h.id} className={u.figures[h.id] ? '' : 'text-slate-500'}><td className="p-2.5">{h.label}</td><td className="p-2.5 text-right">{gbp(u.figures[h.id])}</td></tr>)}
            <tr className="border-t border-slate-700 font-bold"><td className="p-2.5">Total expenses</td><td className="p-2.5 text-right">{gbp(u.costs)}</td></tr>
            <tr className="font-bold"><td className="p-2.5">{u.income >= u.costs ? 'Income less expenses' : 'Expenses more than income'}</td><td className="p-2.5 text-right">{gbp(Math.abs(u.income - u.costs))}</td></tr>
          </tbody>
        </table>
      </div>
      <p className="max-w-3xl text-xs text-slate-400">This isn’t your taxable profit: private use and allowances are dealt with in your tax return. {s.basis === 'cash' ? 'Equipment is in here once it’s paid for, except cars.' : 'Equipment isn’t in here.'}</p>
      <p className="max-w-3xl text-xs text-slate-400"><b className="text-slate-300">VAT:</b> if you’re registered, these figures leave out the VAT you charge and reclaim, so they won’t match what went through your bank. {s.basis === 'cash' && 'HMRC lets you count money with or without VAT, as long as income and costs are done the same way. Keep to one way from year to year, and ask an accountant before you change. '}The VAT itself goes on your VAT return. If you aren’t registered, the VAT you pay is part of each cost.</p>
      <div className="flex flex-wrap gap-2">
        <button className={`${btn} bg-purple-600 text-white`} onClick={() => run(async () => downloadText(toXlsx(updateSheets(u, s, data.business)), `${file}.xlsx`))}><Download className="h-3.5 w-3.5" /> Download for Excel</button>
        <button className={`${btn} border border-slate-700`} onClick={() => run(async () => downloadCsv(updateSheets(u, s, data.business)[0].rows, `${file}.csv`))}><Download className="h-3.5 w-3.5" /> Totals as CSV</button>
        <button className={`${btn} border border-slate-700`} onClick={() => run(async () => downloadCsv(updateSheets(u, s, data.business)[1].rows, `${file}-records.csv`))}><Download className="h-3.5 w-3.5" /> Records as CSV</button>
        {sendable && (!sent || changes.length > 0) ? <button className={`${btn} border border-slate-700`} onClick={() => { setPicked({ year, quarter: quarter.n }); run(() => saveIncomeTax((now) => ({ ...now, sent: [...now.sent.filter((x) => !(x.year === year && x.quarter === quarter.n)), { year, quarter: quarter.n, on: today, figures: u.figures, simple: s.simple }] })), 'Marked as sent. If anything in it changes, Biscuit CRM will tell you here.'); }}><Check className="h-3.5 w-3.5" /> I’ve sent this</button> : null}
        {sent && <button className={`${btn} text-slate-300 underline`} onClick={() => run(() => saveIncomeTax((now) => ({ ...now, sent: now.sent.filter((x) => !(x.year === year && x.quarter === quarter.n)) })))}>I didn’t send it</button>}
      </div>

      {u.accounts.length > 0 && (
        <details className="max-w-3xl rounded-xl border border-slate-800 p-4 text-xs">
          <summary className="cursor-pointer text-sm font-semibold">Change which heading something is under</summary>
          <p className="mt-2 text-slate-400">Move one if it doesn’t fit your trade. A taxi driver’s fuel goes under goods, for example, and professional indemnity insurance under professional fees. Moving one here doesn’t change your ledger.</p>
          <ul className="mt-3 space-y-2">
            {u.accounts.map((a) => (
              <li key={a.code} className="grid items-center gap-2 sm:grid-cols-[1fr_7rem_1.4fr]">
                <span id={`it-${a.code}`}>{plain(a.account)}</span><span className="tabular-nums sm:text-right">{gbp(a.amount)}</span>
                <select aria-labelledby={`it-${a.code}`} className={input} value={a.heading} onChange={(e) => { const to = e.target.value as Heading | 'none'; run(() => saveIncomeTax((now) => ({ ...now, moved: { ...now.moved, [a.code]: to } }))); }}>
                  {HEADINGS.filter((h) => h.side === (a.code.startsWith('4') ? 'income' : 'cost')).map((h) => <option key={h.id} value={h.id}>{h.label}</option>)}
                  <option value="none">Leave it out</option>
                </select>
              </li>
            ))}
          </ul>
        </details>
      )}
      <details className="rounded-xl border border-slate-800 p-4 text-xs">
        <summary className="cursor-pointer text-sm font-semibold">The {u.records.length} {u.records.length === 1 ? 'record' : 'records'} behind these totals</summary>
        <div className="mt-3 overflow-x-auto"><table aria-label="Records" className="w-full text-left tabular-nums"><thead className="text-slate-400"><tr><th className="p-2">Date</th><th className="p-2">What</th><th className="p-2">Heading</th><th className="p-2 text-right">Amount</th></tr></thead>
          <tbody>{u.records.slice(-200).reverse().map((r, i) => <tr key={i} className="border-t border-slate-800"><td className="whitespace-nowrap p-2">{ukDate(r.date)}</td><td className="p-2">{r.memo || r.reference}</td><td className="p-2">{HEADINGS.find((h) => h.id === r.heading)!.label}</td><td className="p-2 text-right">{gbp(r.pence / 100)}</td></tr>)}</tbody></table></div>
        {u.records.length > 200 && <p className="mt-2 text-slate-400">The latest 200 are shown. The download has them all.</p>}
      </details>
    </section>
  );
}

export default needsBooks(IncomeTaxPanel, 'Your totals for HMRC come from the books.');
