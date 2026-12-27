'use client';

// On a bank statement line: is this money from the till? (tillStore.ts)

import React, { useState } from 'react';
import { Check } from 'lucide-react';
import type { BankStatementLine } from '../packages/storage/src/db';
import { toIsoDate } from '../packages/storage/src/dates';
import { formatMoney, ukDate } from '../packages/storage/src/invoicing';
import { cardFee, CardDay, feeFits, likelyDays, p } from '../packages/storage/src/till';
import { lineIsCards, lineIsCash } from '../packages/storage/src/tillStore';

const gbp = (n: number) => formatMoney(n, 'GBP');
const go = 'px-2.5 py-1 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white rounded-md text-[11px] font-semibold flex items-center gap-1';

export default function TillBankLine({ line, waiting, busy, run }: { line: BankStatementLine; waiting: { cash: number; days: CardDay[] }; busy: boolean; run: (f: () => Promise<void>, said: string) => void }) {
  const [picked, setPicked] = useState<string[] | null>(null);
  const day = toIsoDate(line.date) || '', guess = likelyDays(day, line.amount, waiting.days), ids = picked ?? (guess ?? []).map((d) => d.id), chosen = waiting.days.filter((d) => ids.includes(d.id)), fee = cardFee(chosen, line.amount), fits = feeFits(chosen, line.amount);
  const cash = waiting.cash > 0 && p(line.amount) <= p(waiting.cash);
  if (!cash && !waiting.days.length) return null;
  return (
    <details open={!!guess} className="p-2 rounded-lg bg-slate-950 border border-slate-800 space-y-2">
      <summary className="cursor-pointer text-slate-200 font-semibold">Is this from your till?</summary>
      {cash && <button disabled={busy} className={go} onClick={() => run(() => lineIsCash(line.id!), `Recorded as cash from the till.`)}><Check className="w-3 h-3" /> It’s cash I paid in</button>}
      {waiting.days.length > 0 && <fieldset className="space-y-1"><legend className="text-slate-300">Card machine payout for:</legend>
        {waiting.days.map((d) => <label key={d.id} className="flex items-center gap-2"><input type="checkbox" checked={ids.includes(d.id)} onChange={(e) => setPicked(e.target.checked ? [...ids, d.id] : ids.filter((x) => x !== d.id))} /><span className="flex-1">{ukDate(d.day)}, {d.till}</span><span className="font-mono">{gbp(d.amount)}</span></label>)}
        <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-slate-300">{!chosen.length ? 'Tick the days it covers.' : fee < 0 ? 'These come to less than was paid in.' : fits ? `The card company’s fee: ${gbp(fee)}` : `That would be a fee of ${gbp(fee)}, which is too much.`}</span>
          <button disabled={busy || !fits} className={go} onClick={() => run(async () => { await lineIsCards(line.id!, ids); }, `Payout recorded, with ${gbp(fee)} of card fees as a cost.`)}><Check className="w-3 h-3" /> Record payout</button></div></fieldset>}
    </details>
  );
}
