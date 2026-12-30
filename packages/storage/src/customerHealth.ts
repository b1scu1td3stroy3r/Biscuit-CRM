// packages/storage/src/customerHealth.ts
//
// Customers who might be about to leave, and why. Plain signs from what's
// already recorded, each one said in words. There's no score: "ten weeks since
// they bought, and it's usually four" is something you can ring somebody about.

import { Contact, CustomerTicket, db } from './db';
import { Contract, keyDates } from './contracts';
import { daysBetween, daysOverdue, Invoice, invoiceTotals, isOpen } from './invoicing';
import type { Quote } from './quoting';
import { LOW, SurveyInvite, SurveyResponse } from './surveyStore';

export interface Sign { bad: boolean; text: string }
export interface AtRisk { contact: Contact; level: 'risk' | 'watch'; signs: Sign[]; /** What they've spent in the last year, before VAT, if this person can see money. */ year: number }
export interface HealthRecords { contacts: Contact[]; invoices: Invoice[]; quotes: Quote[]; tickets: CustomerTicket[]; invites: SurveyInvite[]; answers: SurveyResponse[]; contracts: Contract[]; today: string; /** Leaves out what only people who see the business's money should. */ money: boolean }
/** After somebody's been in touch, a customer is left off for this long. */
export const REST = 30;
const HALF = 182;
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const middle = (l: number[]) => { const s = [...l].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const day = (v: unknown) => String(v ?? '').slice(0, 10);
const span = (n: number) => (n < 21 ? plural(n, 'day') : n < 70 ? plural(Math.round(n / 7), 'week') : plural(Math.round(n / 30.4), 'month'));

export function mightLeave(r: HealthRecords): AtRisk[] {
  const { today } = r, by = <T,>(l: T[], id: (x: T) => number | undefined) => { const m = new Map<number, T[]>(); for (const x of l) { const k = id(x); if (k != null) m.set(k, [...(m.get(k) ?? []), x]); } return m; };
  const bills = by(r.invoices.filter((i) => i.status !== 'draft' && i.status !== 'void' && i.issueDate && i.issueDate <= today), (i) => i.contactId);
  const said = by(r.quotes.filter((q) => q.status === 'accepted' || q.status === 'converted'), (q) => q.contactId), tickets = by(r.tickets, (t) => t.contactId), deals = by(r.contracts.filter((c) => c.side === 'customer'), (c) => c.contactId);
  const invite = new Map(r.invites.map((i) => [i.id, i.contactId])), scores = by(r.answers, (a) => invite.get(a.id));
  return r.contacts.flatMap((contact): AtRisk[] => {
    const id = contact.id;
    if (id == null || contact.isDeleted) return [];
    const mine = bills.get(id) ?? [], signs: Sign[] = [], add = (bad: boolean, text: string) => void signs.push({ bad, text });
    // Repeat invoices go out by themselves, so they don't show anybody choosing to buy.
    const bought = r.money ? mine.filter((i) => !i.id.startsWith('rec-') && invoiceTotals(i).net > 0).map((i) => i.issueDate!) : (said.get(id) ?? []).map((q) => day(q.decidedOn || q.updatedAt)).filter((d) => d <= today);
    // Within a week of each other is one job billed in parts.
    const days = [...new Set(bought)].sort().reduce<string[]>((l, d) => (l.length && daysBetween(l.at(-1)!, d) < 7 ? l : [...l, d]), []);
    if (!days.length && !mine.length && !(said.get(id)?.length) && !(deals.get(id)?.length)) return []; // not a customer yet
    if (contact.checkedIn?.at && daysBetween(day(contact.checkedIn.at), today) < REST) return [];
    if (days.length >= 3) {
      const every = Math.max(1, middle(days.slice(1).map((d, i) => daysBetween(days[i], d)))), since = daysBetween(days.at(-1)!, today);
      if (since >= 21 && since >= every * 1.75) add(since >= every * 3, `${span(since)} since they last bought. It’s usually about ${span(Math.round(every))}`);
    }
    const net = (from: number, to: number) => mine.filter((i) => { const n = daysBetween(i.issueDate!, today); return n >= from && n < to; }).reduce((t, i) => t + invoiceTotals(i).netGBP, 0);
    if (r.money) {
      const now = net(0, HALF), then = net(HALF, HALF * 2);
      if (then > 0 && now > 0 && now < then / 2 && mine.length >= 4) add(false, `Spending is down ${Math.round((1 - now / then) * 100)}% on the six months before`);
      const late = Math.max(0, ...mine.filter(isOpen).map((i) => daysOverdue(i, today)));
      if (late >= 30) add(false, `An invoice is ${plural(late, 'day')} overdue`);
    }
    const moans = (tickets.get(id) ?? []).filter((t) => t.type === 'Complaint' || t.type === 'Damaged Item' || t.type === 'Delivery Delay'), recent = moans.filter((t) => daysBetween(day(t.openedAt), today) <= 90), open = moans.filter((t) => t.status !== 'Resolved');
    if (recent.length >= 2) add(true, `${recent.length} complaints in the last 90 days`); else if (open.length) add(false, 'A complaint is still open');
    const low = (scores.get(id) ?? []).filter((a) => a.score <= LOW && daysBetween(day(a.receivedAt), today) <= 90).sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))[0];
    if (low) add(!low.handled, `Gave you ${low.score} out of 5${low.handled ? ', and it’s been followed up' : ''}`);
    for (const c of deals.get(id) ?? []) {
      const k = keyDates(c, today), left = k.endsOn ? daysBetween(today, k.endsOn) : NaN;
      if (k.state === 'ending' && left >= 0 && left <= 90) add(c.ending?.by === 'them', `${c.ending?.by === 'them' ? 'They’ve given notice on' : 'Nothing’s agreed after'} ${c.title}, which ends in ${plural(left, 'day')}`);
    }
    if (!signs.length) return [];
    return [{ contact, level: signs.some((s) => s.bad) || signs.length >= 3 ? 'risk' : 'watch', signs: signs.sort((a, b) => Number(b.bad) - Number(a.bad)), year: r.money ? Math.round(net(0, 365) * 100) / 100 : 0 }];
  }).sort((a, b) => Number(b.level === 'risk') - Number(a.level === 'risk') || b.year - a.year || b.signs.length - a.signs.length || (a.contact.company || a.contact.name).localeCompare(b.contact.company || b.contact.name));
}

/** Somebody's been in touch, so they come off the list for a while. */
export async function checkedIn(id: number, by: string, note: string): Promise<void> {
  if (!note.trim()) throw new Error('Say how it went, in a few words.');
  await db.transaction('rw', db.contacts, async () => {
    const c = await db.contacts.get(id);
    if (!c || c.isDeleted) throw new Error('That customer isn’t here any more.');
    const at = new Date().toISOString();
    await db.contacts.update(id, { checkedIn: { at, by, note: note.trim().slice(0, 500) }, internalNotes: `[CHECKED IN ${at.slice(0, 10)}, ${by}] ${note.trim().slice(0, 500)}${c.internalNotes ? `\n${c.internalNotes}` : ''}`, updatedAt: at });
  });
}
