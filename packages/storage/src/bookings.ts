// packages/storage/src/bookings.ts
//
// Keeps one person's calendar and the business's booking page in step. The
// computer where "use my calendar" was chosen does this, while Biscuit is open:
// it tells the relay when that calendar's busy (times only), adds each booking
// to it, and takes cancelled ones out.

import { db } from './db';
import { moment, Span } from './booking';
import { zone } from './country';
import { getGoogleAccessToken } from './googleSession';
import { getMicrosoftAccessToken } from './microsoftSync';
import { loadIdentity } from './identity';
import { loadRelaySettings } from './relayClient';
import type { WebForm } from './webForms';
import type { Enquiry } from './webFormStore';
import { isSample, workspaceIsCurrent } from './workspace';

export interface CalendarChoice { provider: 'google' | 'microsoft'; /** Send the visitor an invitation from this calendar. */ invite: boolean }
export interface Access { provider: 'google' | 'microsoft'; token: string }
const KEY = 'biscuit_booking_calendar';
const BUSY_EVERY = 10 * 60_000;

/** The signed-in calendar, or null for someone using Biscuit without an account. */
export function calendarHere(): 'google' | 'microsoft' | null {
  const p = loadIdentity()?.provider;
  return p === 'google' || p === 'microsoft' ? p : null;
}
export function calendarChoices(): Record<string, CalendarChoice> {
  try { return JSON.parse(globalThis.localStorage?.getItem(KEY) || '{}') || {}; } catch { return {}; }
}
export function chooseCalendar(formId: string, c: CalendarChoice | null): void {
  const all = calendarChoices();
  if (c) all[formId] = c; else delete all[formId];
  globalThis.localStorage?.setItem(KEY, JSON.stringify(all));
}

async function get(url: string, token: string, f: typeof fetch, headers: Record<string, string> = {}): Promise<any> {
  const r = await f(url, { headers: { Authorization: `Bearer ${token}`, ...headers } });
  if (!r.ok) throw new Error(`Your calendar couldn’t be read (${r.status}).`);
  return r.json();
}

/** When the calendar is busy. Only the times are asked for, never titles or who's coming. */
export async function busyIn(a: Access, from: number, to: number, f: typeof fetch = fetch): Promise<Span[]> {
  const out: Span[] = [], iso = (ms: number) => new Date(ms).toISOString();
  if (a.provider === 'google') {
    let page = '';
    for (let i = 0; i < 10; i++) {
      const q = new URLSearchParams({ singleEvents: 'true', maxResults: '250', timeMin: iso(from), timeMax: iso(to), fields: 'nextPageToken,items(start,end,status,transparency,attendees(self,responseStatus))', ...(page ? { pageToken: page } : {}) });
      const d = await get(`https://www.googleapis.com/calendar/v3/calendars/primary/events?${q}`, a.token, f);
      for (const e of d.items || []) {
        if (e.status === 'cancelled' || e.transparency === 'transparent' || e.attendees?.some((x: any) => x.self && x.responseStatus === 'declined')) continue;
        const at = (x: any) => (x?.dateTime ? Date.parse(x.dateTime) : x?.date ? moment(x.date, 0) : NaN);
        out.push([at(e.start), at(e.end)]);
      }
      if (!(page = d.nextPageToken || '')) break;
    }
  } else {
    // Outlook knows London by this name, but not every clock, so for the rest it's asked in UTC. A day off is the same dates either way.
    const uk = zone() === 'Europe/London';
    let next = `https://graph.microsoft.com/v1.0/me/calendarView?${new URLSearchParams({ startDateTime: iso(from), endDateTime: iso(to), $select: `start,end,showAs,isCancelled${uk ? '' : ',isAllDay'}`, $top: '250' })}`;
    for (let i = 0; i < 10 && next; i++) {
      const d = await get(next, a.token, f, { Prefer: `outlook.timezone="${uk ? 'Europe/London' : 'UTC'}"` });
      for (const e of d.value || []) {
        if (e.isCancelled || e.showAs === 'free' || e.showAs === 'workingElsewhere') continue;
        const at = (x: any) => { const m = String(x?.dateTime).match(/^(\d{4}-\d\d-\d\d)T(\d\d):(\d\d)/); return m ? moment(m[1], Number(m[2]) * 60 + Number(m[3]), uk || e.isAllDay ? zone() : 'UTC') : NaN; };
        out.push([at(e.start), at(e.end)]);
      }
      // Only ever back to Microsoft with this token.
      next = String(d['@odata.nextLink'] || '');
      if (next && !next.startsWith('https://graph.microsoft.com/')) next = '';
    }
  }
  return out.filter(([s, e]) => e > s).sort((x, y) => x[0] - y[0]);
}

export async function sendBusy(form: WebForm, a: Access, f: typeof fetch = fetch, now = Date.now()): Promise<void> {
  const s = loadRelaySettings();
  if (!s || !form.booking?.calendar || !form.url) return;
  const busy = await busyIn(a, now, now + (form.booking.aheadDays + 2) * 86_400_000, f);
  const r = await f(`${s.url.replace(/\/+$/, '')}/forms/${form.id}/busy`, { method: 'PUT', headers: { Authorization: `Bearer ${s.pullToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ busy }) });
  if (!r.ok) throw new Error(`Your relay returned ${r.status}.`);
}

/** The same ID each time, so a booking added twice is still one event. */
const eventId = (e: Pick<Enquiry, 'id'>) => e.id.slice(14).replace(/-/g, '');

async function add(e: Enquiry, a: Access, invite: boolean, f: typeof fetch): Promise<string | null> {
  const b = e.booking!, email = e.answers.find((x) => x.key === 'email')?.value, about = e.answers.filter((x) => x.key !== 'name').map((x) => `${x.label}: ${x.value}`).join('\n');
  const text = `Booked on your website.\n${about}`, title = `Meeting with ${e.name}`, ours = { Authorization: `Bearer ${a.token}`, 'Content-Type': 'application/json' };
  if (a.provider === 'google') {
    const id = eventId(e);
    // An invited visitor sees the event, so it says nothing they didn't type.
    const r = await f(`https://www.googleapis.com/calendar/v3/calendars/primary/events?sendUpdates=${invite && email ? 'all' : 'none'}`, { method: 'POST', headers: ours, body: JSON.stringify({ id, summary: title, description: text, location: b.where, start: { dateTime: b.start }, end: { dateTime: b.end }, ...(invite && email ? { attendees: [{ email }], guestsCanInviteOthers: false } : {}) }) });
    return r.ok || r.status === 409 ? id : null;
  }
  const r = await f('https://graph.microsoft.com/v1.0/me/events', { method: 'POST', headers: ours, body: JSON.stringify({ transactionId: eventId(e), subject: title, body: { contentType: 'text', content: text }, location: { displayName: b.where }, start: { dateTime: b.start.slice(0, 19), timeZone: 'UTC' }, end: { dateTime: b.end.slice(0, 19), timeZone: 'UTC' }, ...(invite && email ? { attendees: [{ emailAddress: { address: email }, type: 'required' }] } : {}) }) });
  return r.ok ? String((await r.json()).id || '') || null : null;
}
async function remove(id: string, a: Access, f: typeof fetch): Promise<boolean> {
  if (!/^[\w=+/-]+$/.test(id)) return true;
  const url = a.provider === 'google' ? `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(id)}?sendUpdates=all` : `https://graph.microsoft.com/v1.0/me/events/${encodeURIComponent(id)}`;
  const r = await f(url, { method: 'DELETE', headers: { Authorization: `Bearer ${a.token}` } });
  return r.ok || r.status === 404 || r.status === 410;
}

/** Adds new bookings to the calendar and takes cancelled or spam ones out. What fails is tried again next time. Returns how many changed. */
export async function settleBookings(a: Access, f: typeof fetch = fetch, now = Date.now()): Promise<number> {
  const mine = calendarChoices();
  let changed = 0;
  for (const { id } of await db.enquiries.filter((e) => !!e.booking && !!mine[e.formId]).toArray()) {
    const e = await db.enquiries.get(id); // another run may have dealt with it
    if (!e?.booking || !workspaceIsCurrent()) continue;
    const b = e.booking, off = !!b.cancelledAt || e.status === 'spam';
    if (off && b.calendarId) {
      if (!(await remove(b.calendarId, a, f))) continue;
      await db.enquiries.update(id, { booking: { ...b, calendarId: undefined }, updatedAt: new Date().toISOString() });
    } else if (!off && !b.calendarId && Date.parse(b.end) > now) {
      const made = await add(e, a, mine[e.formId].invite, f);
      if (!made) continue;
      const latest = await db.enquiries.get(id);
      if (latest?.booking) await db.enquiries.update(id, { booking: { ...latest.booking, calendarId: made }, updatedAt: new Date().toISOString() });
    } else continue;
    changed++;
  }
  return changed;
}

const signedIn = (p: 'google' | 'microsoft') => (p === 'google' ? getGoogleAccessToken() : getMicrosoftAccessToken()).catch(() => { throw new Error(`Biscuit CRM can’t reach your calendar, because your ${p === 'google' ? 'Google' : 'Microsoft'} sign-in has run out. Sign out of Biscuit CRM and in again, and it’ll catch up within a minute.`); });

let running = false, sentAt = 0;
/** Every minute, with the enquiries. Busy times go every ten, or at once if something changed. */
export async function keepCalendar(now = Date.now()): Promise<void> {
  const mine = calendarChoices(), here = calendarHere();
  if (running || !here || isSample() || !workspaceIsCurrent() || !Object.values(mine).some((c) => c.provider === here)) return;
  running = true;
  try {
    const a: Access = { provider: here, token: await signedIn(here) };
    const changed = await settleBookings(a, fetch, now);
    if (!changed && now - sentAt < BUSY_EVERY) return;
    for (const f of await db.webForms.toArray()) if (mine[f.id]?.provider === here) await sendBusy(f, a, fetch, now);
    sentAt = now;
  } finally { running = false; }
}
/** Straight after publishing, so the page doesn't wait for the next round. */
export async function sendBusyNow(form: WebForm): Promise<void> {
  const here = calendarHere();
  if (!here || !calendarChoices()[form.id]) return;
  await sendBusy(form, { provider: here, token: await signedIn(here) });
}
