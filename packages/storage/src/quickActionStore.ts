// packages/storage/src/quickActionStore.ts
// Quick actions: saving them, what Biscuit knows to put in them, doing the
// follow-on work, and counting how often they're used. Rules are in quickActions.ts.

import { locale } from './country';
import { Contact, db, EmployeeProfile } from './db';
import { newRecordId } from './contract/ids';
import { addCustomerNote } from './customerNotes';
import { belongsTo, invoiceTotals, isOpen } from './invoicing';
import { loadInvoiceSettings } from './invoiceSettings';
import { quoteTotals } from './quoting';
import { actionProblem, cleanList, listProblem, QuickAction, QuickList, STOCK_LIST, STARTERS, Then, Values, withStarters } from './quickActions';
import { home, homeSign } from './homeCurrency';

const now = () => new Date().toISOString();
const day = () => new Date().toLocaleDateString('sv-SE');

export async function loadActions(): Promise<QuickAction[]> { return withStarters(await db.quickActions.toArray()); }
/** Lists people have made, and one that's always there: what's in stock, with its price. */
export async function loadLists(): Promise<QuickList[]> {
  const [rows, stock] = await Promise.all([db.quickLists.toArray(), db.inventory.toArray()]);
  const items: QuickList = { id: STOCK_LIST, name: 'Stock items', columns: ['Name', 'Price', 'SKU', 'Category', 'In stock'], updatedAt: '', rows: stock.map((i) => ({ id: i.sku, cells: [i.name, i.unitPrice ? `${homeSign()}${i.unitPrice}` : '', i.sku, i.category || '', String(i.availableToSell ?? '')] })).sort((a, b) => a.cells[0].localeCompare(b.cells[0])) };
  return [...rows.flatMap((r) => cleanList(r) ?? []).sort((a, b) => a.name.localeCompare(b.name)), items];
}

export const newAction = (scope: QuickAction['scope']): QuickAction => ({ id: newRecordId(), name: '', shortcut: '', folder: '', scope, text: '', questions: [], boxes: [], then: [], createdAt: now(), updatedAt: now() });
export const newList = (): QuickList => ({ id: newRecordId(), name: '', columns: ['Name', 'Price'], rows: [{ id: newRecordId(), cells: ['', ''] }], updatedAt: now() });

/**
 * Only managers change the team's. Anyone else can put one forward, and nobody
 * is offered it until a manager agrees. That's what the screens allow, not a
 * wall: everyone in a shared space can write to it.
 */
export async function saveAction(a: QuickAction, by: { manages: boolean; name: string }): Promise<void> {
  const [all, lists] = await Promise.all([loadActions(), loadLists()]);
  const was = all.find((x) => x.id === a.id);
  if (!by.manages && was?.scope === 'team' && was.suggestedBy !== by.name) throw new Error('Only managers can change the team’s quick actions. Make your own copy instead.');
  const row: QuickAction = { ...a, name: a.name.trim(), shortcut: a.shortcut.trim().toLowerCase().replace(/^\//, ''), folder: a.folder.trim(), subject: a.subject?.trim() || undefined, suggestedBy: a.scope === 'team' && !by.manages ? by.name || 'Someone' : undefined, removed: undefined, updatedAt: now() };
  const problem = actionProblem(row, lists, all);
  if (problem) throw new Error(problem);
  await db.quickActions.put({ ...(await db.quickActions.get(a.id)), ...row });
}
export async function deleteAction(a: QuickAction): Promise<void> {
  // One that came with Biscuit would come straight back, so it's remembered as deleted.
  if (STARTERS.some((s) => s.id === a.id)) await db.quickActions.put({ ...a, removed: true, updatedAt: now() });
  else await db.quickActions.delete(a.id);
}
export async function saveList(l: QuickList): Promise<void> {
  const rows = l.rows.map((r) => ({ id: r.id, cells: l.columns.map((_, i) => (r.cells[i] ?? '').trim()) })).filter((r) => r.cells.some(Boolean));
  const row = { ...l, name: l.name.trim(), columns: l.columns.map((c) => c.trim()), rows, updatedAt: now() };
  const problem = listProblem(row, await loadLists());
  if (problem) throw new Error(problem);
  await db.quickLists.put({ ...(await db.quickLists.get(l.id)), ...row });
}
/** What stops a list being deleted, or null once it's gone. */
export async function deleteList(id: string): Promise<string | null> {
  const used = (await loadActions()).find((a) => a.questions.some((q) => q.listId === id));
  if (used) return `${used.name} picks from this list. Change that first.`;
  await db.quickLists.delete(id);
  return null;
}

const first = (name = '') => name.trim().split(/\s+/)[0] || undefined;
const pounds = (n: number | undefined, currency = home()) => (n ? { money: n, currency } : undefined);
const date = (d?: string) => (d && /^\d{4}-\d{2}-\d{2}/.test(d) ? { day: d.slice(0, 10) } : undefined);

/** You, your business and today. */
export async function myFacts(me: Pick<EmployeeProfile, 'name'> | null, today = day()): Promise<Values> {
  const s = await loadInvoiceSettings().catch(() => null);
  return { my_name: me?.name || undefined, my_first_name: first(me?.name), my_business: s?.company.name || undefined, today: { day: today } };
}
/** What's known about a customer. `money` is whether this person can see invoices. */
export async function customerFacts(contactId: number, money: boolean, today = day()): Promise<Values> {
  const c: Contact | undefined = await db.contacts.get(contactId);
  if (!c || c.isDeleted) return {};
  const quotes = (await db.quotes.where('contactId').equals(contactId).toArray()).filter((q) => ['sent', 'approved', 'accepted'].includes(q.status)).sort((a, b) => (b.sentAt || b.createdAt).localeCompare(a.sentAt || a.createdAt));
  const owing = money ? (await db.invoices.toArray()).filter((i) => belongsTo(i, c) && isOpen(i) && invoiceTotals(i).balance > 0).sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999')) : [];
  const q = quotes.find((x) => x.status === 'sent') ?? quotes[0], i = owing[0], t = i && invoiceTotals(i);
  return {
    first_name: first(c.name), full_name: c.name || undefined, company: c.company || undefined, customer: c.company || c.name || undefined, email: c.email || undefined, phone: c.phone || undefined, address: c.shippingAddress || c.billingAddress || undefined,
    account_number: c.accountNumber || undefined, stage: c.stage, deal_value: pounds(c.dealValue), account_manager: c.accountManager || undefined,
    ...(q ? { quote_number: q.number, quote_total: pounds(quoteTotals(q).total), quote_valid_until: date(q.validUntil), quote_sent: date(q.sentAt) } : {}),
    ...(i && t ? { invoice_number: i.number, invoice_total: pounds(t.gross, i.currency), invoice_owed: pounds(t.balance, i.currency), invoice_due: date(i.dueDate), days_overdue: i.dueDate ? Math.max(0, Math.round((Date.parse(today) - Date.parse(i.dueDate)) / 86_400_000)) : undefined } : {}),
  };
}

/** Adds the note or task an action asks for. Returns what it did, in words. */
export async function doThen(steps: Then[], contactId: number, me: Pick<EmployeeProfile, 'name' | 'department'> | null, today = day()): Promise<string[]> {
  const did: string[] = [];
  for (const s of steps) {
    if (s.kind === 'note') { await addCustomerNote(contactId, s.text); did.push('note added'); continue; }
    const dueDate = new Date(Date.parse(`${today}T00:00:00Z`) + s.days * 86_400_000).toISOString().slice(0, 10);
    await db.tasks.put({ id: newRecordId(), projectId: (me?.department || 'sales').toLowerCase(), title: s.text, assignee: me?.name || 'Unassigned', status: 'Backlog', startDate: today, dueDate, priority: 'Medium', progress: 0, dependencies: [], durationDays: 1 });
    did.push(`task added for ${new Date(`${dueDate}T00:00:00Z`).toLocaleDateString(locale(), { day: 'numeric', month: 'long', timeZone: 'UTC' })}`);
  }
  return did;
}

// ---------------------------------------------------------------- how often each is used

/** One action, one computer, one month. No names: it's for improving the text, not for watching people. */
export interface QuickUse { id: string; actionId: string; month: string; uses: number; /** Sent in an email, and how many of those were rewritten first. */ emails: number; rewritten: number; mine?: boolean; updatedAt: string }
const COMPUTER = 'biscuit_quick_computer';
function computer(): string {
  try { let id = localStorage.getItem(COMPUTER); if (!id) localStorage.setItem(COMPUTER, (id = newRecordId())); return id; } catch { return 'here'; }
}
export async function countUse(a: Pick<QuickAction, 'id' | 'scope'>, what: 'uses' | 'emails' | 'rewritten' = 'uses', today = day()): Promise<void> {
  const month = today.slice(0, 7), id = `quse-${a.id}-${month}-${computer()}`;
  await db.transaction('rw', db.quickUses, async () => {
    const was = await db.quickUses.get(id);
    await db.quickUses.put({ ...(was ?? { id, actionId: a.id, month, uses: 0, emails: 0, rewritten: 0, ...(a.scope === 'mine' ? { mine: true } : {}) }), [what]: (was?.[what] ?? 0) + 1, updatedAt: now() });
  });
}
export interface Usage { action: QuickAction; uses: number; emails: number; rewritten: number }
/** The team's actions over the last few months, most used first. */
export function usage(actions: QuickAction[], rows: QuickUse[], months: string[]): Usage[] {
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
  return actions.filter((a) => a.scope === 'team' && !a.suggestedBy).map((action) => {
    const r = rows.filter((x) => x.actionId === action.id && months.includes(x.month));
    return { action, uses: r.reduce((t, x) => t + n(x.uses), 0), emails: r.reduce((t, x) => t + n(x.emails), 0), rewritten: r.reduce((t, x) => t + Math.min(n(x.emails), n(x.rewritten)), 0) };
  }).sort((a, b) => b.uses - a.uses || a.action.name.localeCompare(b.action.name));
}
export const lastMonths = (count: number, today = day()): string[] => Array.from({ length: count }, (_, i) => new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 - i, 1)).toISOString().slice(0, 7));

/** What the browser extension is given when someone asks it to fetch: the text, never the customer list. */
export async function forExtension(me: EmployeeProfile | null, contactId: number | undefined, money: boolean) {
  const [actions, lists, mine, facts] = await Promise.all([loadActions(), loadLists(), myFacts(me), contactId ? customerFacts(contactId, money) : null]);
  const asked = new Set(actions.flatMap((a) => a.questions.map((q) => q.listId)));
  return { actions: actions.filter((a) => !a.suggestedBy), lists: lists.filter((l) => asked.has(l.id)), me: mine, customer: facts && Object.keys(facts).length ? { name: String(facts.customer ?? 'Customer'), facts } : null };
}
