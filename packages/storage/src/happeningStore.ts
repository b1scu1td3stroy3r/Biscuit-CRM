// packages/storage/src/happeningStore.ts
//
// Biscuit's side of events people book: putting them on the web, keeping a copy
// of who's coming, and writing to them. The relay has the real list
// (happeningRelay.ts); this one follows it.

import { db } from './db';
import { newRecordId } from './contract/ids';
import { hmacHex, newEventId, openEvent, RelaySettings, sealEvent } from './edgeWorkerRelay';
import { loadInvoiceSettings } from './invoiceSettings';
import { isEmail, sendMail } from './mailer';
import { loadRelaySettings } from './relayClient';
import { cleanHappening, deleteFrom, ended, fillMail, Guest, Happening, placesOf, sayWhen, toPublic, upcoming } from './happenings';
import { line, long } from './webForms';
import { askRelay, relayBase } from './webFormStore';
import { isSample, workspaceIsCurrent } from './workspace';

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
  const name = (await loadInvoiceSettings().catch(() => null))?.company.name ?? '', now = stamp();
  return { id: newRecordId(), title: '', about: '', where: '', day: '', from: '10:00', endDay: '', to: '12:00', closeHours: 0, places: 20, most: 2, waiting: true, cancelled: false, business: name, colour: '#1f2937', privacyUrl: '', keepMonths: 3, createdAt: now, updatedAt: '' };
}
/** Kept here only. Nothing on the web changes until it's published. */
export async function saveHappening(h: Happening): Promise<Happening> {
  if (!h.title.trim()) throw new Error('Give the event a name.');
  return db.transaction('rw', db.happenings, async () => {
    const was = await db.happenings.get(h.id);
    if (was ? was.updatedAt !== h.updatedAt : h.updatedAt) throw new Error('Someone else has changed this since you opened it. Copy anything you want to keep, then open it again.');
    const next = { ...h, title: h.title.trim(), endDay: h.endDay === h.day ? '' : h.endDay, url: was?.url, publishedAt: was?.publishedAt, cancelled: was?.cancelled ?? false, after: was?.after, updatedAt: later(h.updatedAt) };
    await db.happenings.put(next);
    return next;
  });
}
export async function publishHappening(id: string, fetchImpl: typeof fetch = fetch): Promise<Happening> {
  const h = await db.happenings.get(id);
  if (!h) throw new Error('That event isn’t here any more.');
  const { happening, problems } = cleanHappening(toPublic(h), Date.now());
  if (problems.length) throw new Error(problems.join(' '));
  const s = relay();
  await askRelay(s, `/happenings/${id}`, { method: 'PUT', body: JSON.stringify(happening) }, fetchImpl, OLD_RELAY);
  const now = stamp();
  await db.happenings.update(id, { url: `${relayBase(s)}/e/${id}`, publishedAt: now, updatedAt: now > h.updatedAt ? now : later(h.updatedAt) });
  return (await db.happenings.get(id))!;
}
/** Everyone's page says so straight away. The bookings stay, so they can be written to. */
export async function cancelHappening(id: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const h = await db.happenings.get(id);
  if (!h || h.cancelled) return;
  if (h.url) await askRelay(relay(), `/happenings/${id}`, { method: 'POST', body: JSON.stringify({ cancelled: true }) }, fetchImpl, OLD_RELAY);
  await db.happenings.update(id, { cancelled: true, updatedAt: later(h.updatedAt) });
}
/** Off the web, with its bookings there. For one with people coming, cancel it instead. */
export async function deleteHappening(id: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const h = await db.happenings.get(id);
  if (!h) return;
  if (h.url) {
    const over = ended(h, Date.now());
    if (!over && !h.cancelled && (await db.guests.where('eventId').equals(id).filter((g) => g.state !== 'gone').count())) throw new Error('People have booked. Cancel the event first, so their pages say so, and let them know.');
    await askRelay(relay(), `/happenings/${id}`, { method: 'DELETE' }, fetchImpl, OLD_RELAY).catch((e) => { if (!/any more/.test(String(e?.message))) throw e; }); // it's gone already, or it's put right before anything's deleted here
  }
  await db.transaction('rw', db.happenings, db.guests, async () => { await db.guests.bulkDelete((await db.guests.where('eventId').equals(id).primaryKeys()) as string[]); await db.happenings.delete(id); });
}

// ---------------------------------------------------------- who's coming

const core = (g: Partial<Guest> | undefined) => JSON.stringify([g?.name, g?.email, g?.phone, g?.note, g?.n, g?.state, g?.at, !!g?.hand]);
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
      read.push({ id: g.id, eventId: id, name: line(x.name, 200), email: line(x.email, 200), phone: line(x.phone, 200), note: long(x.note, 4000), n: Math.min(100, Math.floor(g.n)), state: g.s === 'wait' ? 'wait' : 'in', at: Number.isNaN(when) ? now : new Date(when).toISOString(), ...(g.hand ? { hand: true } : {}), updatedAt: now });
    } catch { /* made with a storage key that's since been changed */ }
  }
  return db.transaction('rw', db.guests, db.happenings, async () => {
    if (!(await db.happenings.get(id))) return 0;
    const had = new Map((await db.guests.where('eventId').equals(id).toArray()).map((g) => [g.id, g]));
    let changed = 0;
    for (const g of read) { const was = had.get(g.id); if (core(was) !== core(g)) { await db.guests.put({ ...was, ...g, updatedAt: was ? later(was.updatedAt) : now }); changed++; } }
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

export interface ByHand { name: string; email: string; phone: string; note: string; n: number }
/** Somebody who rang. The relay checks there's room. */
export async function addGuest(id: string, g: ByHand, fetchImpl: typeof fetch = fetch): Promise<void> {
  const name = line(g.name, 200), email = line(g.email, 200);
  if (!name) throw new Error('Add their name.');
  if (email && !isEmail(email)) throw new Error('Check their email address.');
  const s = relay(), gid = newEventId(Date.now()), data = await sealEvent(s.storageKey, { id: gid, source: 'guest', receivedAt: stamp(), body: JSON.stringify({ name, email, phone: line(g.phone, 200), note: long(g.note, 4000) }) });
  await askRelay(s, `/happenings/${id}/${gid}`, { method: 'PUT', body: JSON.stringify({ n: g.n, data }) }, fetchImpl, OLD_RELAY);
  await syncGuests(id, fetchImpl);
}
/** From the waiting list to a place, if there's still one. */
export async function givePlace(g: Pick<Guest, 'id' | 'eventId'>, fetchImpl: typeof fetch = fetch): Promise<void> {
  try { await askRelay(relay(), `/happenings/${g.eventId}/${g.id}`, { method: 'POST', body: '{}' }, fetchImpl, OLD_RELAY); } finally { await syncGuests(g.eventId, fetchImpl).catch(() => {}); }
}
export async function removeGuest(g: Pick<Guest, 'id' | 'eventId'>, fetchImpl: typeof fetch = fetch): Promise<void> {
  await askRelay(relay(), `/happenings/${g.eventId}/${g.id}`, { method: 'DELETE' }, fetchImpl, OLD_RELAY);
  await syncGuests(g.eventId, fetchImpl);
}
/** Ticked off at the door. Works with no signal. */
export const setCame = async (id: string, came: boolean) => { await db.transaction('rw', db.guests, async () => { const g = await db.guests.get(id); if (g) await db.guests.update(id, { came, updatedAt: later(g.updatedAt) }); }); };

/** Their own page, where they can cancel. */
export const guestLink = async (h: Pick<Happening, 'id' | 'url'>, gid: string, storageKey: string) => (h.url ? `${h.url}/${gid}.${await hmacHex(storageKey, `guest|${h.id}|${gid}`)}` : '');
/** One email each, so nobody sees anyone else's address. `batch` is this message: nobody gets it twice, however often it's pressed. */
export async function writeToGuests(id: string, ids: string[], subject: string, text: string, batch: string, onOne: (done: number) => void = () => {}, fetchImpl: typeof fetch = fetch): Promise<{ sent: number; failed: string[]; stopped?: string }> {
  const h = await db.happenings.get(id), s = loadRelaySettings();
  if (!h) throw new Error('That event isn’t here any more.');
  if (!subject.trim() || !text.trim()) throw new Error('Write a subject and a message.');
  if (text.includes('{link}') && !s) throw new Error('This computer isn’t connected to your relay, so it can’t make their links. Use one that is.');
  const p = toPublic(h), failed: string[] = [];
  let sent = 0, inARow = 0;
  for (const gid of ids) {
    const g = await db.transaction('rw', db.guests, async () => {
      const x = await db.guests.get(gid);
      if (!x || x.eventId !== id || x.state === 'gone' || !isEmail(x.email) || x.mails?.[batch]) return null;
      await db.guests.update(gid, { mails: { ...x.mails, [batch]: stamp() }, updatedAt: later(x.updatedAt) });
      return x;
    });
    if (!g) continue;
    const words = { name: g.name.split(/\s+/)[0], event: h.title, when: sayWhen(p.start, p.end), where: h.where, places: placesOf(g.n), business: h.business, link: s ? await guestLink(h, gid, s.storageKey) : '' };
    try { await sendMail({ to: [g.email], subject: fillMail(subject, words).replace(/\s+/g, ' ').trim(), text: fillMail(text, words) }, fetchImpl); sent++; inARow = 0; onOne(sent); } catch (e) {
      // It didn't go, so it can be tried again.
      await db.transaction('rw', db.guests, async () => { const x = await db.guests.get(gid); if (x) { const { [batch]: _, ...mails } = x.mails ?? {}; await db.guests.update(gid, { mails, updatedAt: later(x.updatedAt) }); } });
      failed.push(g.name);
      // Three in a row is the mailbox, not the addresses.
      if (++inARow === 3) return { sent, failed, stopped: e instanceof Error ? e.message : String(e) };
    }
  }
  return { sent, failed };
}

/** Names go once they've been kept long enough. How many came stays. */
export async function tidyGuests(today = new Date().toISOString().slice(0, 10)): Promise<number> {
  let gone = 0;
  for (const h of await db.happenings.toArray()) {
    if (h.after || !h.day || upcoming(h, Date.parse(`${today}T00:00:00Z`)) || deleteFrom(h) > today) continue;
    await db.transaction('rw', db.happenings, db.guests, async () => {
      const all = await db.guests.where('eventId').equals(h.id).toArray(), sum = (f: (g: Guest) => boolean) => all.filter(f).reduce((t, g) => t + g.n, 0);
      await db.happenings.update(h.id, { after: { booked: sum((g) => g.state === 'in'), came: sum((g) => !!g.came) }, updatedAt: later(h.updatedAt) });
      await db.guests.bulkDelete(all.map((g) => g.id));
      gone += all.length;
    });
  }
  return gone;
}
