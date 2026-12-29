// packages/storage/src/savedCards.ts
//
// Charging a card a customer agreed to have kept, for their repeat invoices.
// The card is saved in the business's own Stripe account when they pay an
// invoice through a link that says what it'll be charged. Biscuit keeps only
// Stripe's names for it and its last four digits, which are no use without the
// business's key.
//
// For businesses, and for people who subscribed on their own page
// (subscriptions.ts), where they can see what they agreed to and end it. Nobody
// else's card is kept: subscriptions sold to people have had rules of their own
// since 1 January 2027.

import { dayHere } from './country';
import { unrecordedCards } from './cardCheck';
import { db } from './db';
import { Invoice, invoiceTotals, isOpen } from './invoicing';
import { issueInvoice, mirrorToContact, payInvoice } from './invoiceStore';
import { loadInvoiceSettings } from './invoiceSettings';
import { Ask, askLinks, paymentId, withPayLink } from './payLinks';
import { addDays } from './invoicing';
import { dueDates, howOften, makeDueInvoices, RecurringInvoice, setRecurringStatus } from './recurring';
import { isSample, workspaceIsCurrent } from './workspace';
import { cardIn, home, homeMoney, homeUnit, isHome, leastCard, takesCards } from './homeCurrency';

export interface NewCard { customer: string; method: string; brand: string; last4: string; /** The last month it works, such as 2028-04. */ exp: string }
export interface SavedCard extends NewCard {
  savedAt: string;
  /** The most they agreed to each time, including VAT, and the words they agreed to. */
  agreed: { amount: number; terms: string };
  /** Charge it when it's due, without someone pressing the button. */
  auto?: boolean;
}

const ask: Ask = async (body) => {
  const res = await fetch('/api/stripe/saved-card', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, ...cardIn() }) });
  return { ok: res.ok, status: res.status, data: await res.json().catch(() => ({})) };
};

const gbp = (n: number) => homeMoney(n);
/** "$60.00 CAD": whoever's agreeing to it might take a dollar for their own. */
const inFull = (n: number) => `${homeMoney(n)}${home() === 'GBP' || homeUnit().includes(home()) ? '' : ` ${home()}`}`;
/** The repeat invoice this came from. */
export const repeatIdOf = (invoiceId: string) => /^rec-(.+)-\d{4}-\d{2}-\d{2}$/.exec(invoiceId)?.[1];
export const cardName = (c: Pick<SavedCard, 'brand' | 'last4'>) => `${c.brand ? c.brand[0].toUpperCase() + c.brand.slice(1) : 'Card'} ending ${c.last4}`;

/** A business, or a person with a subscription that's running and a page to end it on. */
export const mayKeep = (r: Pick<RecurringInvoice, 'buyer' | 'consumer'>) => r.buyer === 'business' || (r.buyer === 'consumer' && !!r.consumer?.joined && !r.consumer.ended);

/** What they see beside the button when they pay. */
export function termsFor(r: Pick<RecurringInvoice, 'lines' | 'every' | 'unit'>, amount: number, company: { name: string; email?: string }): string {
  if (!company.name.trim() || !company.email?.trim()) throw new Error('Add your business name and email in invoice settings first, so they know who’s keeping their card and how to cancel.');
  const what = r.lines.map((l) => l.description.trim()).join(', ').slice(0, 300);
  return `By paying, you agree that ${company.name.trim()} can keep this card and charge it ${inFull(amount)} ${howOften(r)} for ${what}, until you or they cancel. You’ll be emailed a receipt each time. To cancel, email ${company.email.trim()}.`;
}

/** A link to pay this invoice that also keeps their card for the next ones. */
export async function linkThatKeepsCard(invoiceId: string, call: Ask = askLinks): Promise<Invoice> {
  const inv = await db.invoices.get(invoiceId), r = inv && await db.recurringInvoices.get(repeatIdOf(inv.id) || '');
  if (!inv || !r) throw new Error('That isn’t one of their repeat invoices.');
  if (!mayKeep(r)) throw new Error('Cards can only be kept for businesses, and for people who’ve subscribed on their own page. Press Change and say who’s buying.');
  if (r.status !== 'active') throw new Error('This repeat isn’t running, so there’s nothing to keep a card for.');
  if (!isOpen(inv)) throw new Error('Issue the invoice first, or use the next one if it’s been paid.');
  return withPayLink(inv, call, termsFor(r, invoiceTotals(inv).gross, (await loadInvoiceSettings()).company));
}

/** They paid through one of those links. Safe to call again for the same payment. */
export async function cardKept(inv: Invoice, card: NewCard, terms: string, now = new Date().toISOString()): Promise<void> {
  await db.transaction('rw', db.recurringInvoices, async () => {
    const r = await db.recurringInvoices.get(repeatIdOf(inv.id) || '');
    if (!r || r.status === 'ended' || r.card?.method === card.method) return;
    // Agreeing to be charged isn't agreeing for it to happen unwatched: someone here chooses that.
    await db.recurringInvoices.put({ ...r, card: { ...card, savedAt: now, agreed: { amount: invoiceTotals(inv).gross, terms } }, cardProblem: undefined, updatedAt: now });
  });
}

/** Why their card can't be charged for this invoice, or null. */
export function cantCharge(r: RecurringInvoice | undefined, inv: Invoice, today: string): string | null {
  const c = r?.card;
  if (!r || !c || repeatIdOf(inv.id) !== r.id) return 'There’s no card for this.';
  if (r.status !== 'active') return 'This repeat isn’t running.';
  if (!mayKeep(r)) return 'Cards can only be charged for businesses, and for people who’ve subscribed on their own page.';
  if (!takesCards() || !isHome(inv.currency)) return `Only invoices in ${takesCards() ? (home() === 'GBP' ? 'pounds' : home()) : 'a currency Stripe takes'} can be charged.`;
  if (inv.status !== 'draft' && !isOpen(inv)) return 'There’s nothing to pay on it.';
  const owed = invoiceTotals(inv).balance;
  if (owed < leastCard()) return 'There’s nothing to pay on it.';
  if (owed > c.agreed.amount) return `It’s ${gbp(owed)}, and they agreed to ${gbp(c.agreed.amount)}. Send them a card link so they can agree to the new amount.`;
  if (today.slice(0, 7) > c.exp) return 'Their card has expired. Send them a card link so they can use another.';
  return null;
}

const setProblem = (id: string, cardProblem: RecurringInvoice['cardProblem']) => db.recurringInvoices.update(id, { cardProblem, updatedAt: new Date().toISOString() });

export interface Calls { card?: Ask; links?: Ask; typed?: () => Promise<{ invoiceId: string }[]>; /** Asks whether they've ended it. */ heard?: () => Promise<unknown> }
/** Issues it if it's still a draft, charges what's owed and records the payment. */
export async function chargeCard(invoiceId: string, today: string, calls: Calls = {}): Promise<Invoice> {
  if (isSample()) throw new Error('This is the sample business, so no card is charged.');
  const call = calls.card ?? ask, links = calls.links ?? askLinks;
  const found = await db.invoices.get(invoiceId);
  let r = await db.recurringInvoices.get(repeatIdOf(invoiceId) || '');
  if (!found || !r) throw new Error('That invoice no longer exists.');
  if (r.consumer) {
    // They may have ended it a minute ago on their own page. If the relay can't say, nothing is charged.
    try { await (calls.heard ?? (async () => { const { loadRelaySettings } = await import('./relayClient'); if (!loadRelaySettings()) throw new Error('Connect your relay on this computer.'); return (await import('./subscriptionStore')).syncSubs(); }))(); } catch (e: any) { throw new Error(`Biscuit CRM couldn’t check whether they’ve ended it, so nothing was charged. ${e?.message || ''}`.trim()); }
    r = await db.recurringInvoices.get(r.id);
  }
  const now = await db.invoices.get(invoiceId);
  if (!now || !r) throw new Error('They’ve ended their subscription, so nothing was charged.');
  const no = cantCharge(r, now, today);
  if (no) throw new Error(no);
  // Somebody may have read their card out over the phone already.
  if ((await (calls.typed ?? unrecordedCards)()).some((u) => u.invoiceId === invoiceId)) throw new Error('A card payment for this invoice is waiting to be recorded. Deal with that first.');
  let inv = found;
  if (inv.payLink && !inv.payLink.closed) {
    // Switched off, then checked, so they can't pay by link while their card is being charged.
    const said = async (body: object) => { const a = await links(body); if (!a.ok) throw new Error(a.data?.error || 'Stripe had a problem. Try again in a moment.'); return a.data; };
    await said({ close: inv.payLink.id });
    const { payments } = await said({ check: inv.payLink.id });
    if (payments.some((p: { id: string }) => !inv.payments.some((x) => x.id === paymentId(p.id)))) throw new Error('They’ve just paid this by link. Press “Check card payments” to record it.');
    await db.invoices.update(inv.id, { payLink: { ...inv.payLink, closed: true }, updatedAt: new Date().toISOString() });
  }
  inv = await issueInvoice((await db.invoices.get(invoiceId))!, { prefix: (await loadInvoiceSettings()).prefix, emailOptional: true });
  const again = cantCharge(r, inv, today);
  if (again) throw new Error(again);
  const a = await call({ invoice: inv.id, number: inv.number, amount: invoiceTotals(inv).balance, customer: r.card!.customer, method: r.card!.method, email: inv.customerEmail });
  if (!a.ok) {
    const text = a.data?.error || 'Stripe had a problem. Try again in a moment: Biscuit CRM checks what’s been charged first.';
    // Not knowing isn't a decline, so it's tried again by itself; a decline waits for a person.
    if (a.data?.code === 'DECLINED' || a.data?.code === 'CARD_GONE') await setProblem(r.id, { invoiceId, at: new Date().toISOString(), text });
    throw new Error(text);
  }
  const p = a.data as { id: string; amount: number; date: string };
  const owed = invoiceTotals((await db.invoices.get(invoiceId))!).balance;
  // Charged from another computer for a different amount, before either knew of the other.
  if (p.amount > owed) throw new Error(`${inv.number}: Stripe took ${gbp(p.amount)}, but only ${gbp(owed)} is owed. Look in Stripe: some may need refunding.`);
  const after = await payInvoice(inv.id, { id: paymentId(p.id), date: p.date, amount: p.amount, amountGBP: p.amount, method: 'Card (Stripe)', reference: p.id.slice(-12) });
  await setProblem(r.id, undefined);
  await mirrorToContact(after);
  return after;
}

export const setAuto = (id: string, auto: boolean) => db.transaction('rw', db.recurringInvoices, async () => {
  const r = await db.recurringInvoices.get(id);
  if (r?.card) await db.recurringInvoices.put({ ...r, card: { ...r.card, auto }, updatedAt: new Date().toISOString() });
});

/** Forgets their card, in Stripe first so no other computer can still charge it. */
export async function removeCard(id: string, call: Ask = ask): Promise<void> {
  const r = await db.recurringInvoices.get(id);
  if (!r?.card) return;
  const a = await call({ remove: r.card.method });
  if (!a.ok) throw new Error(a.data?.error || 'Stripe had a problem, so their card is still saved. Try again in a moment.');
  await db.recurringInvoices.update(id, { card: undefined, cardProblem: undefined, updatedAt: new Date().toISOString() });
}

/** Ends a repeat and forgets the card. It ends even if Stripe can't be reached; then the message says the card is still there. */
export async function endRepeat(id: string, today: string, call: Ask = ask): Promise<string | null> {
  await setRecurringStatus(id, 'ended', today);
  try { await removeCard(id, call); return null; } catch (e: any) { return `It’s ended, so Biscuit CRM won’t charge their card. The card is still saved in Stripe, though: ${e.message}`; }
}

/** How late an automatic charge can be. After this, a person looks first. */
export const LATEST_DAYS = 14;
/** What would be charged by itself, or why someone needs to look first. */
export function autoPlan(r: RecurringInvoice, invoices: Pick<Invoice, 'id' | 'status'>[], today: string): { charge?: string; make?: boolean; hold?: string } {
  if (!r.card?.auto || r.status !== 'active' || !mayKeep(r)) return {};
  const dates = dueDates(r, today).map((d) => `rec-${r.id}-${d}`);
  const mine = invoices.filter((i) => repeatIdOf(i.id) === r.id && i.status !== 'paid' && i.status !== 'void').map((i) => i.id);
  const waiting = [...new Set([...mine, ...dates])];
  if (!waiting.length || r.cardProblem) return {};
  if (waiting.length > 1) return { hold: `${waiting.length} invoices are waiting, so nothing was charged by itself. Check them, then charge the ones that are right.` };
  if (waiting[0].slice(-10) < addDays(today, -LATEST_DAYS)) return { hold: `This is more than ${LATEST_DAYS} days old, so it wasn’t charged by itself.` };
  return { charge: waiting[0], make: !mine.length };
}

let busy = false;
/** Charges what's due for anyone set to be charged by itself. Returns how many went through. */
export async function chargeDue(today: string, calls: Calls = {}): Promise<number> {
  if (busy || isSample() || !workspaceIsCurrent()) return 0;
  busy = true;
  let done = 0;
  try {
    for (const { id } of await db.recurringInvoices.toArray()) {
      const r = (await db.recurringInvoices.get(id))!;
      const plan = r.card?.auto ? autoPlan(r, await db.invoices.toArray(), today) : {};
      if (!plan.charge) continue;
      if (plan.make && (await makeDueInvoices(today, id)).problems.length) continue;
      // One that fails is kept with the repeat, and mustn't stop the rest.
      try { await chargeCard(plan.charge, today, calls); done++; } catch (e) { console.warn('Saved card', e); }
      if (!workspaceIsCurrent()) break;
    }
  } finally { busy = false; }
  return done;
}

/** Every hour while Biscuit is open on a computer with Stripe connected. Returns a function that stops it. */
export function startCharging(onCharged: () => void, everyMs = 3_600_000): () => void {
  const run = async () => {
    if (isSample() || !(await db.recurringInvoices.filter((r) => !!r.card?.auto && r.status === 'active').count())) return;
    const status = await fetch('/api/stripe/connection').then((x) => x.json());
    if (status?.connected && await chargeDue(dayHere())) onCharged();
  };
  const go = () => { run().catch(() => {}); };
  const first = setTimeout(go, 45_000), timer = setInterval(go, everyMs);
  return () => { clearTimeout(first); clearInterval(timer); };
}
