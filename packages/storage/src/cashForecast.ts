// packages/storage/src/cashForecast.ts
//
// The cash-flow forecast from the records as they stand. Every screen that
// mentions it asks here, so two of them can't disagree.

import { waitingPayouts } from './cardPayouts';
import { bankBalance, cashFlow, CashFlow, CashPlan, WaitingBill } from './cashFlow';
import type { JournalEntry } from './db';
import type { Invoice } from './invoicing';
import { OWED, stillOwed } from './payroll';

export function forecast(r: { today: string; invoices: Invoice[]; ledger: JournalEntry[]; bills: WaitingBill[]; plan: CashPlan; quarterly: boolean }): CashFlow {
  return cashFlow({
    today: r.today, start: r.plan.balance?.amount ?? bankBalance(r.ledger, r.today), invoices: r.invoices, bills: r.bills, plan: r.plan.items,
    withStripe: waitingPayouts(r.ledger).reduce((t, w) => t + w.amount, 0),
    pay: stillOwed(r.ledger, r.quarterly).map((o) => ({ label: OWED[o.to].label, due: o.due, amount: o.amount })),
  });
}
