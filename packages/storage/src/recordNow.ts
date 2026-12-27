// packages/storage/src/recordNow.ts
// One line on how a record stands, for links in messages and answers to commands.

import { daysOverdue, formatMoney, invoiceTotals, ukDate } from './invoicing';
import { JOB_STATUS } from './jobs';
import type { LinkKind } from './messages';

/** How a record stands now, not when it was linked. */
export function describe(kind: LinkKind, r: any, money: boolean, today = new Date().toLocaleDateString('sv-SE')): string {
  switch (kind) {
    case 'customer': return r.stage || '';
    case 'invoice': {
      if (r.status === 'void') return 'Void';
      if (r.status === 'draft') return 'Draft';
      if (r.status === 'paid') return 'Paid';
      const late = daysOverdue(r, today);
      return [money ? `${formatMoney(invoiceTotals(r).balance, r.currency)} owed` : 'Not paid yet', late > 0 ? `${late} ${late === 1 ? 'day' : 'days'} late` : r.dueDate ? `due ${ukDate(r.dueDate)}` : ''].filter(Boolean).join(', ');
    }
    case 'quote': return String(r.status || '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
    case 'job': return `${JOB_STATUS[r.status as keyof typeof JOB_STATUS] ?? r.status}, ${ukDate(r.date)} at ${r.startTime}, ${r.employeeName || 'nobody yet'}`;
    case 'ticket': return [r.status, r.priority !== 'Normal' ? r.priority : '', r.assignedTo ? `with ${r.assignedTo}` : 'nobody on it'].filter(Boolean).join(', ');
    case 'purchase': return r.status || '';
    case 'order': {
      const items: any[] = Array.isArray(r.items) ? r.items : [], n = (k: string) => items.reduce((t, i) => t + (Number(i[k]) || 0), 0), all = n('quantity'), held = Math.min(all, n('reservedQty'));
      return r.status === 'Dispatched' || r.status === 'Cancelled' || !all ? r.status || '' : [r.status, held >= all ? 'all the stock is reserved' : `${held} of ${all} reserved, ${all - held} waiting for stock`].join(', ');
    }
    case 'approval': return r.status === 'pending' ? 'Waiting for an answer' : [`${String(r.status || '').replace(/^./, (c) => c.toUpperCase())}${r.decidedBy ? ` by ${r.decidedBy}` : ''}`, r.note].filter(Boolean).join(': ');
  }
}
