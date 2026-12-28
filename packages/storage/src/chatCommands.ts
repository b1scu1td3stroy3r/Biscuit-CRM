// packages/storage/src/chatCommands.ts
//
// Things people can ask Biscuit from the message box, such as /owed Acme. It's
// worked out here from the records already on this computer. Only the person who
// asked sees the answer, unless they choose to share it, and only for records
// their own screens show.

import { locale } from './country';
import type { LeaveRequest } from './db';
import { daysOverdue, formatMoney, invoiceTotals, isOpen } from './invoicing';
import type { LinkKind } from './messages';
import type { Rows } from './messageStore';
import { describe } from './recordNow';
import { home } from './homeCurrency';

export interface Asked { rows: Rows; kinds: LinkKind[]; money: boolean; stock: any[] | null; leave: LeaveRequest[]; today: string }
export interface Reply { title: string; lines: string[]; found?: { kind: LinkKind; row: any }[]; /** A task to add. */ task?: string }
export interface Command { word: string; ask: string; does: string; needs?: LinkKind | 'money' | 'stock' }

export const COMMANDS: Command[] = [
  { word: 'owed', ask: 'customer (optional)', does: 'What you’re owed, and who by', needs: 'money' },
  { word: 'invoice', ask: 'number or customer', does: 'How an invoice stands', needs: 'invoice' },
  { word: 'customer', ask: 'name', does: 'A customer’s phone, email and stage', needs: 'customer' },
  { word: 'jobs', ask: 'tomorrow, or someone’s name (optional)', does: 'Who’s where today', needs: 'job' },
  { word: 'stock', ask: 'item', does: 'How many are free to sell', needs: 'stock' },
  { word: 'ticket', ask: 'number or customer', does: 'How a customer’s problem stands', needs: 'ticket' },
  { word: 'off', ask: '', does: 'Who’s on leave today' },
  { word: 'task', ask: 'what needs doing', does: 'Adds a task for you, due in a week' },
  { word: 'help', ask: '', does: 'What you can ask' },
];
export const allowed = (a: Pick<Asked, 'kinds' | 'money' | 'stock'>) => COMMANDS.filter((c) => !c.needs || (c.needs === 'money' ? a.money && a.kinds.includes('invoice') : c.needs === 'stock' ? !!a.stock : a.kinds.includes(c.needs)));

/** "/owed Acme" as its two parts, or null if it isn't one of ours. A lone slash or a path isn't a command. */
export function readCommand(text: string): { word: string; rest: string } | null {
  const m = /^\/([a-z]+)(?:\s+([\s\S]*))?$/i.exec(text.trim()), word = m?.[1].toLowerCase();
  return word && COMMANDS.some((c) => c.word === word) ? { word, rest: (m![2] ?? '').trim() } : null;
}
const fits = (q: string, ...v: unknown[]) => { const all = v.map((x) => String(x ?? '')).join(' ').toLowerCase(); return q.toLowerCase().split(/\s+/).every((w) => all.includes(w)); };
const day = (s: string, n: number) => new Date(Date.parse(s) + n * 86_400_000).toISOString().slice(0, 10);

export function reply(text: string, a: Asked): Reply | null {
  const c = readCommand(text);
  if (!c) return null;
  const say = (title: string, lines: string[] = [], more: Partial<Reply> = {}): Reply => ({ title, lines, ...more });
  if (c.word === 'help') return say('You can ask me', allowed(a).map((x) => `/${x.word}${x.ask ? ` ${x.ask}` : ''}: ${x.does}`));
  // The same answer whether there's nothing there or it isn't theirs to see would mislead, so say which.
  if (!allowed(a).some((x) => x.word === c.word)) return say('That’s on a screen you don’t have, so ask someone who does.');
  const q = c.rest, rows = (k: LinkKind) => a.rows[k] ?? [];
  const many = (what: string, kind: LinkKind, list: any[]): Reply => (!list.length ? say(`I can’t find ${what}${q ? ` for “${q}”` : ''}.`) : say(list.length > 5 ? `The newest 5 of ${list.length}` : list.length === 1 ? 'Here it is' : `${list.length} found`, [], { found: list.slice(-5).reverse().map((row) => ({ kind, row })) }));
  if (['invoice', 'customer', 'ticket', 'stock', 'task'].includes(c.word) && !q) return say(`Add ${COMMANDS.find((x) => x.word === c.word)!.ask}, such as /${c.word} ${{ invoice: 'INV-0042', customer: 'Acme', ticket: 'Acme', stock: 'oak shelf', task: 'ring Acme' }[c.word]}.`);
  switch (c.word) {
    case 'invoice': return many('an invoice', 'invoice', rows('invoice').filter((i) => fits(q, i.number, i.customerName)));
    case 'ticket': return many('a ticket', 'ticket', rows('ticket').filter((t) => fits(q, t.ticketNumber, t.customerName, t.company)));
    case 'customer': {
      const list = rows('customer').filter((x) => fits(q, x.name, x.company, x.accountNumber));
      const r = many('a customer', 'customer', list);
      return list.length && list.length <= 5 ? { ...r, lines: list.map((x) => [x.name, x.phone, x.email].filter(Boolean).join(', ')) } : r;
    }
    case 'owed': {
      const open = rows('invoice').filter((i) => isOpen(i) && (!q || fits(q, i.customerName, i.number))), by = new Map<string, number>();
      for (const i of open) by.set(i.customerName, (by.get(i.customerName) ?? 0) + invoiceTotals(i).balance * (i.fxRate || 1));
      const total = [...by.values()].reduce((x, y) => x + y, 0), late = open.filter((i) => daysOverdue(i, a.today) > 0).reduce((x, i) => x + invoiceTotals(i).balance * (i.fxRate || 1), 0);
      if (!open.length) return say(q ? `Nothing’s owed by “${q}”.` : 'Nobody owes you anything.');
      return say(`${formatMoney(total, home())} owed${late > 0 ? `, ${formatMoney(late, home())} of it late` : ', none of it late'}`, q && open.length <= 5 ? open.map((i) => `${i.number}: ${describe('invoice', i, true, a.today)}`) : [...by].sort((x, y) => y[1] - x[1]).slice(0, 5).map(([n, v]) => `${n}: ${formatMoney(v, home())}`));
    }
    case 'jobs': {
      const tomorrow = /^tomorrow$/i.test(q), when = tomorrow ? day(a.today, 1) : a.today, who = tomorrow || /^today$/i.test(q) ? '' : q;
      const list = rows('job').filter((j) => j.date === when && j.status !== 'cancelled' && (!who || fits(who, j.employeeName, j.customerName))).sort((x, y) => String(x.startTime).localeCompare(String(y.startTime)));
      return list.length ? say(`${list.length} ${list.length === 1 ? 'job' : 'jobs'} ${tomorrow ? 'tomorrow' : 'today'}`, list.slice(0, 15).map((j) => `${j.startTime} ${j.employeeName || 'Nobody yet'}: ${j.title}, ${j.customerName}${j.status === 'done' ? ' (finished)' : ''}`)) : say(`No jobs ${tomorrow ? 'tomorrow' : 'today'}${who ? ` for “${who}”` : ''}.`);
    }
    case 'stock': {
      const list = a.stock!.filter((s) => fits(q, s.name, s.sku, s.barcode));
      return list.length ? say(list.length > 8 ? `The first 8 of ${list.length}` : 'In stock', list.slice(0, 8).map((s) => `${s.name}: ${Math.max(0, (s.onHand || 0) - (s.reserved || 0))} free${s.reserved ? `, ${s.reserved} set aside` : ''}${s.reorderPoint && s.onHand - s.reserved <= s.reorderPoint ? ' (running low)' : ''}`)) : say(`I can’t find “${q}” in stock.`);
    }
    case 'off': {
      // Who, and until when. Never why.
      const list = a.leave.filter((l) => l.status === 'Approved' && l.startDate <= a.today && l.endDate >= a.today);
      return list.length ? say('Off today', list.map((l) => `${l.employeeName}, back after ${new Date(`${l.endDate}T12:00:00Z`).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' })}`)) : say('Nobody’s booked off today.');
    }
    case 'task': return say(`Added for you, due in a week: ${q.slice(0, 200)}`, [], { task: q.slice(0, 200) });
  }
  return null;
}
/** An answer as a message, once someone's chosen to share it. */
export const asMessage = (r: Reply): string => [r.title, ...r.lines].join('\n');
