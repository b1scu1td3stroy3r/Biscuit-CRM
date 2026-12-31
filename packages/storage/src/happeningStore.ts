// packages/storage/src/happeningStore.ts
//
// Biscuit's side of events people book: putting them on the web, keeping a copy
// of who's coming, and writing to them. The relay has the real list
// (happeningRelay.ts); this one follows it.

import { dayHere } from './country';
import { sha256Hex } from './apiRelay';
import { db } from './db';
import { newRecordId } from './contract/ids';
import { hmacHex, newEventId, openEvent, RelaySettings, sealEvent } from './edgeWorkerRelay';
import { loadInvoiceSettings } from './invoiceSettings';
import { isEmail, sendMail } from './mailer';
import { loadRelaySettings } from './relayClient';
import { asksLeisure, cleanHappening, deleteFrom, ended, fillMail, Guest, GuestPay, Happening, paidWords, placesOf, refundWords, sayWhen, sellerWords, toPublic, upcoming } from './happenings';
import type { Ask } from './payLinks';
import { askTickets, closeLinks, missedPayments, readyLinks, retireLinks, sellerNow, ticketMoney } from './ticketStore';
import { line, long } from './webForms';
import { askRelay, relayBase, knowsCurrencies, knowsZones } from './webFormStore';
import { isSample, workspaceIsCurrent } from './workspace';
import { home, takesCards } from './homeCurrency';
import { usualCode } from './vat';

const OLD_RELAY = 'Your relay is an older version without events. Deploy it again, then try once more.';
const stamp = () => new Date().toISOString();
const later = (was: string) => new Date(Math.max(Date.now(), (Date.parse(was) || 0) + 1)).toISOString();
const relay = (): RelaySettings => {
  const s = loadRelaySettings();
  if (!s) throw new Error('Connect your relay first, under Marketing → Website forms.');
  if (isSample()) throw new Error('This is the sample business, so nothing goes live from here.');
  return s;
};

export async function newHappening(): Promise<Happening> {
  const name = (await loadInvoiceSettings().catch(() => null))?.company.name ?? '', now = stamp(), from = await sellerNow().catch(() => ({}));
  return { id: newRecordId(), title: '', about: '', where: '', day: '', from: '10:00', endDay: '', to: '12:00', closeHours: 0, places: 20, most: 2, waiting: true, cancelled: false, business: name, colour: '#1f2937', privacyUrl: '', price: 0, vatCode: usualCode(), ...from, leisure: undefined, refundDays: null, keepMonths: 3, createdAt: now, updatedAt: '' };
}
/** Kept here only. Nothing on the web changes until it's published. */
export async function saveHappening(h: Happening): Promise<Happening> {
  if (!h.title.trim()) throw new Error('Give the event a name.');
  return db.transaction('rw', db.happenings, async () => {
    const was = await db.happenings.get(h.id);
    if (was ? was.updatedAt !== h.updatedAt : h.updatedAt) throw new Error('Someone else has changed this since you opened it. Copy anything you want to keep, then open it again.');
    const next = { ...h, title: h.title.trim(), endDay: h.endDay === h.day ? '' : h.endDay, url: was?.url, publishedAt: was?.publishedAt, cancelled: was?.cancelled ?? false, after: was?.after, links: was?.links, linksFor: was?.linksFor, turn: was?.turn, closing: was?.closing, updatedAt: later(h.updatedAt) };
    await db.happenings.put(next);
    return next;
  });
}
export async function publishHappening(id: string, fetchImpl: typeof fetch = fetch, call: Ask = askTickets): Promise<Happening> {
  let h = await db.happenings.get(id);
  if (!h) throw new Error('That event isn’t here any more.');
  if (h.price && !takesCards()) throw new Error(`Tickets can’t be sold in ${home()} yet.`);
  if (h.price) { h = { ...h, ...(await sellerNow()) }; await db.happenings.put(h); }
  const check = () => { const c = cleanHappening(toPublic(h!), Date.now()); if (c.problems.length) throw new Error(c.problems.join(' ')); return c.happening; };
  let happening = check();
  const s = relay();
  if (h.price) {
    if (h.leisure === undefined && asksLeisure()) throw new Error('Say whether it’s a leisure event, because it changes when people can cancel.');
    // Asked first: an older relay would put it up as free.
    const { ready } = await askRelay(s, `/happenings/${id}/stripe`, { method: 'GET' }, fetchImpl, 'Your relay is an older version without paid tickets. Deploy it again, then try once more.');
    if (!ready) throw new Error('Your relay can’t hear from Stripe yet, so nobody’s payment would be noticed. Follow “Taking payment” in the events guide first.');
    // And one from before other currencies would show it in pounds.
    if (happening.currency) await knowsCurrencies(s, fetchImpl);
    h = await readyLinks(id, relayBase(s), call);
    happening = check();
  }
  // Asked first: an older relay would say UK times.
  if (happening.zone) await knowsZones(s, fetchImpl);
  await askRelay(s, `/happenings/${id}`, { method: 'PUT', body: JSON.stringify(happening) }, fetchImpl, OLD_RELAY);
  const now = later(h.updatedAt);
  await db.happenings.update(id, { url: `${relayBase(s)}/e/${id}`, publishedAt: now, updatedAt: now });
  return (await db.happenings.get(id))!;
}
/** Everyone's page says so straight away. The bookings stay, so they can be written to. */
export async function cancelHappening(id: string, fetchImpl: typeof fetch = fetch, call: Ask = askTickets): Promise<{ stillOpen: boolean }> {
  const h = await db.happenings.get(id);
  if (!h || h.cancelled) return { stillOpen: false };
  if (h.url) await askRelay(relay(), `/happenings/${id}`, { method: 'POST', body: JSON.stringify({ cancelled: true }) }, fetchImpl, OLD_RELAY);
  await db.happenings.update(id, { cancelled: true, updatedAt: later(h.updatedAt) });
  if (!h.linksFor && !h.closing?.length) return { stillOpen: false };
  await retireLinks(id);
  // Cancelling never waits for Stripe. Anything paid after this shows up to be refunded.
  return { stillOpen: await closeLinks(id, call).then((n) => n > 0, () => true) };
}
/** Off the web, with its bookings there. For one with people coming, cancel it instead. */
export async function deleteHappening(id: string, fetchImpl: typeof fetch = fetch, call: Ask = askTickets): Promise<void> {
  const h = await db.happenings.get(id);
  if (!h) return;
  const undone = await unfinished(h);
  if (undone) throw new Error(undone);
  if (h.url) {
    const over = ended(h, Date.now());
    if (!over && !h.cancelled && (await db.guests.where('eventId').equals(id).filter((g) => g.state !== 'gone').count())) throw new Error('People have booked. Cancel the event first, so their pages say so, and let them know.');
    if (h.linksFor || h.closing?.length) { await retireLinks(id); await closeLinks(id, call); }
    await askRelay(relay(), `/happenings/${id}`, { method: 'DELETE' }, fetchImpl, OLD_RELAY).catch((e) => { if (!/any more/.test(String(e?.message))) throw e; }); // it's gone already, or it's put right before anything's deleted here
  }
  await db.transaction('rw', db.happenings, db.guests, async () => { await db.guests.bulkDelete((await db.guests.where('eventId').equals(id).primaryKeys()) as string[]); await db.happenings.delete(id); });
}

/** Money still to sort out, which would be lost track of with the list. */
async function unfinished(h: Happening): Promise<string | null> {
  const m = await ticketMoney(h, await db.guests.where('eventId').equals(h.id).toArray());
  return m.owed.length ? `${m.owed.length} ${m.owed.length === 1 ? 'person is' : 'people are'} still owed a refund. Sort that out first.` : m.sales.length || m.backs.length ? 'Some of its ticket money isn’t in your books yet. Do that first.' : null;
}

// ---------------------------------------------------------- who's coming

const core = (g: Partial<Guest> | undefined) => JSON.stringify([g?.name, g?.email, g?.phone, g?.note, g?.n, g?.state, g?.at, !!g?.hand, g?.pay ? [g.pay.due, g.pay.until, g.pay.id, g.pay.pi, g.pay.amount, g.pay.at, !!g.pay.test, !!g.pay.refund, !!g.pay.other] : null]);
const STATES: Record<string, Guest['state']> = { in: 'in', wait: 'wait', pay: 'pay', over: 'over', off: 'gone' };
const whole = (v: unknown) => (Number.isInteger(v) ? (v as number) : 0);
function payOf(g: any): GuestPay | undefined {
  if (!whole(g.due) && !g.paid) return undefined;
  const p = g.paid;
  return { due: whole(g.due), ...(g.until ? { until: whole(g.until) } : {}), ...(p ? { id: line(p.id, 300), amount: whole(p.amount), at: line(p.at, 40), ...(p.pi ? { pi: line(p.pi, 100) } : {}), ...(p.test ? { test: true } : {}) } : {}), ...(g.refund ? { refund: true } : {}), ...(g.other ? { other: true } : {}) };
}
/** Makes the copy here match the relay. Safe on several computers at once: they all write the same thing. */
export async function syncGuests(id: string, fetchImpl: typeof fetch = fetch): Promise<number> {
  const s = relay(), told = await askRelay(s, `/happenings/${id}`, { method: 'GET' }, fetchImpl, OLD_RELAY);
  if (!Array.isArray(told?.guests)) return 0;
  const now = stamp(), here = new Set<string>(), read: Guest[] = [];
  for (const g of told.guests.slice(0, 5000)) {
    if (typeof g?.id !== 'string' || !(g.n >= 1)) continue;
    here.add(g.id); // still there, even if it can't be opened
    try {
      const x = JSON.parse((await openEvent(s.storageKey, g.data)).body), when = Date.parse(g.at);
      read.push({ id: g.id, eventId: id, name: line(x.name, 200), email: line(x.email, 200), phone: line(x.phone, 200), note: long(x.note, 4000), n: Math.min(100, Math.floor(g.n)), state: STATES[g.s] ?? 'in', at: Number.isNaN(when) ? now : new Date(when).toISOString(), ...(g.hand ? { hand: true } : {}), ...(payOf(g) ? { pay: payOf(g) } : {}), updatedAt: now });
    } catch { /* made with a storage key that's since been changed */ }
  }
  // Money that isn't for any place: it's listed so somebody sends it back.
  for (const l of Array.isArray(told.loose) ? told.loose.slice(0, 500) : []) {
    if (typeof l?.id !== 'string' || !whole(l.amount)) continue;
    const from = read.find((g) => g.id === l.guest) ?? (await db.guests.get(String(l.guest || '-')));
    read.push({ id: `loose-${l.id}`, eventId: id, name: from?.name ?? 'Someone with no booking', email: from?.email ?? '', phone: from?.phone ?? '', note: '', n: 0, state: 'gone', at: line(l.at, 40) || now, pay: { ...payOf({ paid: l })!, refund: true }, updatedAt: now });
  }
  return db.transaction('rw', db.guests, db.happenings, async () => {
    if (!(await db.happenings.get(id))) return 0;
    const had = new Map((await db.guests.where('eventId').equals(id).toArray()).map((g) => [g.id, g]));
    let changed = 0;
    for (const g of read) { const was = had.get(g.id); if (core(was) !== core(g)) { await db.guests.put({ ...was, ...g, pay: g.pay, updatedAt: was ? later(was.updatedAt) : now }); changed++; } }
    for (const g of had.values()) if (g.state !== 'gone' && !here.has(g.id)) { await db.guests.update(g.id, { state: 'gone', updatedAt: later(g.updatedAt) }); changed++; }
    return changed;
  });
}
let syncing = false;
/** Every event on the web that isn't over. One that can't be reached doesn't stop the rest. */
export async function syncAllGuests(fetchImpl: typeof fetch = fetch): Promise<void> {
  if (syncing || !loadRelaySettings() || isSample() || !workspaceIsCurrent()) return;
  syncing = true;
  try { for (const h of await db.happenings.toArray()) if (h.url && !ended(h, Date.now() - 86_400_000)) await syncGuests(h.id, fetchImpl).catch(() => {}); } finally { syncing = false; }
}

/** Asks Stripe about payments the relay didn't hear of, and tells it. How many there were. */
export async function checkPayments(id: string, fetchImpl: typeof fetch = fetch, call: Ask = askTickets): Promise<number> {
  await syncGuests(id, fetchImpl);
  const { missed, trouble } = await missedPayments(id, call), s = relay();
  for (const { guest, ...paid } of missed) await askRelay(s, `/happenings/${id}`, { method: 'POST', body: JSON.stringify({ guest, paid }) }, fetchImpl, OLD_RELAY);
  if (missed.length) await syncGuests(id, fetchImpl);
  await closeLinks(id, call);
  // What was found is safe by now, so it can be said.
  if (trouble) throw trouble;
  return missed.length;
}

export interface ByHand { name: string; email: string; phone: string; note: string; n: number; /** They're paying some other way, such as cash. */ other?: boolean }
/** Somebody who rang. The relay checks there's room. */
export async function addGuest(id: string, g: ByHand, fetchImpl: typeof fetch = fetch): Promise<void> {
  const name = line(g.name, 200), email = line(g.email, 200);
  if (!name) throw new Error('Add their name.');
  if (email && !isEmail(email)) throw new Error('Check their email address.');
  const s = relay(), gid = newEventId(Date.now()), data = await sealEvent(s.storageKey, { id: gid, source: 'guest', receivedAt: stamp(), body: JSON.stringify({ name, email, phone: line(g.phone, 200), note: long(g.note, 4000) }) });
  await askRelay(s, `/happenings/${id}/${gid}`, { method: 'PUT', body: JSON.stringify({ n: g.n, data, ...(g.other ? { other: true } : {}) }) }, fetchImpl, OLD_RELAY);
  await syncGuests(id, fetchImpl);
}
/** From the waiting list to a place, if there's still one. With a price, it's kept a day for them to pay, unless they're paying some other way. */
export async function givePlace(g: Pick<Guest, 'id' | 'eventId'>, fetchImpl: typeof fetch = fetch, other = false): Promise<void> {
  try { await askRelay(relay(), `/happenings/${g.eventId}/${g.id}`, { method: 'POST', body: JSON.stringify(other ? { other: true } : {}) }, fetchImpl, OLD_RELAY); } finally { await syncGuests(g.eventId, fetchImpl).catch(() => {}); }
}
export async function removeGuest(g: Pick<Guest, 'id' | 'eventId'>, fetchImpl: typeof fetch = fetch): Promise<void> {
  await askRelay(relay(), `/happenings/${g.eventId}/${g.id}`, { method: 'DELETE' }, fetchImpl, OLD_RELAY);
  await syncGuests(g.eventId, fetchImpl);
}
/** Ticked off at the door. Works with no signal. */
export const setCame = async (id: string, came: boolean) => { await db.transaction('rw', db.guests, async () => { const g = await db.guests.get(id); if (g) await db.guests.update(id, { came, updatedAt: later(g.updatedAt) }); }); };

/** Their own page, where they can cancel. */
export const guestLink = async (h: Pick<Happening, 'id' | 'url'>, gid: string, storageKey: string) => (h.url ? `${h.url}/${gid}.${await hmacHex(storageKey, `guest|${h.id}|${gid}`)}` : '');
/** One email each, so nobody sees anyone else's address. Nobody gets the same words twice, however often it's pressed, or by whom. */
export async function writeToGuests(id: string, ids: string[], subject: string, text: string, onOne: (done: number) => void = () => {}, fetchImpl: typeof fetch = fetch): Promise<{ sent: number; already: number; failed: string[]; stopped?: string }> {
  const h = await db.happenings.get(id), s = loadRelaySettings();
  if (!h) throw new Error('That event isn’t here any more.');
  if (!subject.trim() || !text.trim()) throw new Error('Write a subject and a message.');
  if (text.includes('{link}') && !s) throw new Error('This computer isn’t connected to your relay, so it can’t make their links. Use one that is.');
  const p = toPublic(h), failed: string[] = [];
  let sent = 0, already = 0, inARow = 0;
  const wordsFor = (g: Guest, link: string) => ({ name: g.name.split(/\s+/)[0], event: h.title, when: sayWhen(p.start, p.end), where: h.where, places: placesOf(g.n), business: h.business, paid: paidWords(h, g, Date.now()), terms: h.price ? `${refundWords(p)}\n\n${sellerWords(p)}` : '', link });
  for (const gid of ids) {
    const about = await db.guests.get(gid);
    if (!about) continue;
    // What this person would read, so a second change of day is a new message and the same one again isn't.
    const same = wordsFor(about, ''), key = `m${(await sha256Hex(`${fillMail(subject, same)}\n${fillMail(text, same)}`)).slice(0, 24)}`;
    const g = await db.transaction('rw', db.guests, async () => {
      const x = await db.guests.get(gid);
      if (!x || x.eventId !== id || x.state === 'gone' || !isEmail(x.email)) return null;
      if (x.mails?.[key]) { already++; return null; }
      await db.guests.update(gid, { mails: { ...x.mails, [key]: stamp() }, updatedAt: later(x.updatedAt) });
      return x;
    });
    if (!g) continue;
    const words = wordsFor(g, s ? await guestLink(h, gid, s.storageKey) : '');
    try { await sendMail({ to: [g.email], subject: fillMail(subject, words).replace(/\s+/g, ' ').trim(), text: fillMail(text, words) }, fetchImpl); sent++; inARow = 0; onOne(sent); } catch (e) {
      // It didn't go, so it can be tried again.
      await db.transaction('rw', db.guests, async () => { const x = await db.guests.get(gid); if (x) { const { [key]: _, ...mails } = x.mails ?? {}; await db.guests.update(gid, { mails, updatedAt: later(x.updatedAt) }); } });
      failed.push(g.name);
      // Three in a row is the mailbox, not the addresses.
      if (++inARow === 3) return { sent, already, failed, stopped: e instanceof Error ? e.message : String(e) };
    }
  }
  return { sent, already, failed };
}

/** Names go once they've been kept long enough. How many came stays. */
export async function tidyGuests(today = dayHere()): Promise<number> {
  let gone = 0;
  for (const h of await db.happenings.toArray()) {
    if (h.after || !h.day || upcoming(h, Date.parse(`${today}T00:00:00Z`)) || deleteFrom(h) > today || (await unfinished(h))) continue;
    await db.transaction('rw', db.happenings, db.guests, async () => {
      const all = await db.guests.where('eventId').equals(h.id).toArray(), sum = (f: (g: Guest) => boolean) => all.filter(f).reduce((t, g) => t + g.n, 0);
      await db.happenings.update(h.id, { after: { booked: sum((g) => g.state === 'in'), came: sum((g) => !!g.came), ...(h.price ? { sold: all.filter((g) => g.pay?.id && !g.pay.test && !g.refunded).reduce((t, g) => t + (g.pay!.amount ?? 0), 0) } : {}) }, updatedAt: later(h.updatedAt) });
      await db.guests.bulkDelete(all.map((g) => g.id));
      gone += all.length;
    });
  }
  return gone;
}
