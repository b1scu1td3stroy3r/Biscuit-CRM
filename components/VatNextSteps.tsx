'use client';

// After the figures: take them to software that sends returns, then pay HMRC.
// Both happen on somebody else's site, so this only hands things over.

import React, { useState } from 'react';
import { Copy, Download, ExternalLink, Send } from 'lucide-react';
import { downloadText } from '../lib/downloadText';
import { locale } from '../packages/storage/src/country';
import { homeMoney } from '../packages/storage/src/homeCurrency';
import { loadInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { toXlsx } from '../packages/storage/src/xlsx';
import { vatDue, vatReference, vatSheets } from '../packages/storage/src/vatToSend';
import type { VatQuarter, VatReturn } from '../packages/storage/src/vat';

const longDate = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const link = 'inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-slate-700 px-3.5 py-1.5 text-xs font-bold text-slate-100 hover:bg-slate-800';
const step = 'text-sm font-bold text-white';

export default function VatNextSteps({ figures, quarter, vrn, scheme, today }: { figures: VatReturn; quarter: VatQuarter; vrn: string; scheme: string; today: string }) {
  const [said, setSaid] = useState('');
  const reference = vatReference(vrn), finished = quarter.to < today, due = vatDue(quarter.to);
  const save = async () => {
    const business = await loadInvoiceSettings().then((s) => s.company.name).catch(() => '');
    downloadText(toXlsx(vatSheets(figures, quarter, { business, vrn, scheme })), `VAT_return_${quarter.id}.xlsx`);
  };
  const copy = async () => { try { await navigator.clipboard.writeText(reference!); setSaid('Copied.'); } catch { setSaid('Your browser wouldn’t copy it. Select it instead.'); } };

  return (
    <section aria-label="Send and pay" className="space-y-5 rounded-2xl border border-slate-800 bg-slate-900/60 p-5 text-xs text-slate-300">
      <div>
        <h4 className="flex items-center gap-2 text-sm font-bold text-white"><Send className="h-4 w-4 text-emerald-400" /> Send it and pay it</h4>
        <p className="mt-1 max-w-3xl text-slate-400">Biscuit CRM works out your VAT but doesn’t send the return. You send it with software from HMRC’s list, then pay on GOV.UK.</p>
      </div>
      {!finished && <p className="max-w-3xl text-amber-300">This quarter hasn’t finished, so these figures can still change. Send and pay once it has.</p>}
      <ol className="max-w-3xl space-y-5">
        <li className="space-y-2">
          <p className={step}>1. Download the file</p>
          <p>It’s a spreadsheet of the nine boxes for {quarter.label}. They’re in the same cells every time, C2 to C10.</p>
          <button onClick={save} className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-purple-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-purple-500"><Download className="h-3.5 w-3.5" /> Download for bridging software</button>
        </li>
        <li className="space-y-2">
          <p className={step}>2. Send it to HMRC</p>
          <p>Open the file in bridging software, check the figures and send it from there. On HMRC’s page, look for software that works with spreadsheets. Some of it’s free. Don’t retype the figures or copy and paste them: HMRC’s rules need them to move as a file.</p>
          <a href="https://www.gov.uk/guidance/find-software-thats-compatible-with-making-tax-digital-for-vat" target="_blank" rel="noopener noreferrer" className={link}><ExternalLink className="h-3.5 w-3.5" /> Find software on GOV.UK</a>
        </li>
        <li className="space-y-2">
          <p className={step}>3. {figures.payable ? 'Pay HMRC' : 'Wait for your refund'}</p>
          {figures.box5 === 0 ? <p>There’s nothing to pay, but you still have to send the return by {longDate(due)}.</p>
            : figures.payable ? <>
              <p><b className="text-white">{homeMoney(figures.box5)}</b>, usually due by <b className="text-white">{longDate(due)}</b>. Your VAT account has the exact date. If HMRC collects your VAT by Direct Debit, you don’t need to pay it here as well.</p>
              {reference
                ? <p className="flex flex-wrap items-center gap-2">Your payment reference is <b className="select-all font-mono text-white">{reference}</b> <button onClick={copy} className={link}><Copy className="h-3.5 w-3.5" /> Copy the reference</button> <span role="status">{said}</span></p>
                : <p className="text-amber-300">Add your 9-digit VAT number above to see your payment reference.</p>}
              <a href="https://www.gov.uk/pay-vat" target="_blank" rel="noopener noreferrer" className={link}><ExternalLink className="h-3.5 w-3.5" /> Pay on GOV.UK</a>
              <p className="text-slate-400">Biscuit CRM can’t fill in the amount there or see that you’ve paid. Record the payment when it shows on your bank statement.</p>
            </>
            : <p>HMRC owes you <b className="text-white">{homeMoney(figures.box5)}</b>. Send the return by {longDate(due)}. It pays you back once it has dealt with it.</p>}
        </li>
      </ol>
      <p className="max-w-3xl text-slate-400">Check the figures against your records before you send them. This isn’t tax advice.</p>
    </section>
  );
}
