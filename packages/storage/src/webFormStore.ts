// packages/storage/src/webFormStore.ts
//
// Biscuit's side of website forms: publishing them to the business's relay, and
// turning what comes back into leads.
//
// Anyone can type anyone's name and email into a form, so an enquiry never
// changes a customer who's already here. It's kept as an enquiry linked to them,
// and a person decides.

import { clockHere, locale } from './country';
import { OwnField, readOwn } from './ownFields';
import { ownFields } from './ownFieldStore';
import type { Said } from './customerInbox';
import { db, Contact } from './db';
import { newRecordId } from './contract/ids';
import { sameCustomers } from './customerChecks';
import { pullRelayEvents, RelayEvent, RelaySettings } from './edgeWorkerRelay';
import { randomRef } from './refs';
import { loadRelaySettings } from './relayClient';
import { cleanOpenings, keepSide, Openings, Side, testId, testResult, VERSION } from './abTest';
import { areaFromAnswers } from './territories';
import { askedAbout } from './leadSharing';
import { loadSharer, sharedTo } from './leadSharingStore';
import { Answer, ChatLine, checkAnswers, cleanForm, FORM_ID, FormField, line, long, STANDARD_FIELDS, WebForm } from './webForms';
import { isApplication } from './recruitment';
import { partnerFrom } from './partners';
import { cleanFrom, tagOf, Visits } from './visits';
import { home } from './homeCurrency';
import { isSample, workspaceIsCurrent } from './workspace';

export interface MeetingBooked {
  start: string;
  end: string;
  where: string;
  /** The visitor's own page, where they can cancel. */
  link: string;
  cancelledAt?: string;
  /** The event in the calendar of whoever's page it is (bookings.ts). */
  calendarId?: string;
}

export interface Enquiry {
  /** The relay's own ID, so the same one collected twice is still one. */
  id: string;
  formId: string;
  formName: string;
  receivedAt: string;
  name: string;
  answers: Answer[];
  /** What was said, if it was a live chat. */
  chat?: ChatLine[];
  /** A meeting they booked. */
  booking?: MeetingBooked;
  /** Texts to our number, or a WhatsApp or Messenger chat somebody added (chatApps.ts), not a form. */
  via?: 'whatsapp' | 'messenger' | 'sms';
  /** The marketing wording they ticked, or empty. */
  marketing: string;
  /** Where they came from (visits.ts). Missing on ones from before December 2026. */
  from?: string;
  /** Which version of the page they had, if two were being tried (abTest.ts). */
  version?: string;
  /** The funnel the form was a page of (funnels.ts). */
  funnel?: string;
  contactId?: number;
  /** The form added this customer, rather than matching one already here. */
  added: boolean;
  status: 'new' | 'done' | 'spam';
  /** Who's looking after it (customerInbox.ts). */
  assignedTo?: string;
  /** What's been said since. */
  said?: Said[];
  updatedAt: string;
}

export function newWebForm(business: string, now = new Date().toISOString()): WebForm {
  return {
    id: newRecordId(), name: 'Contact us', source: 'Website', title: 'Get in touch', intro: '', points: [], fields: STANDARD_FIELDS.map((f) => ({ ...f })),
    button: 'Send', thanks: 'Thanks for getting in touch. We’ll reply soon.', business, privacyUrl: '', marketing: '', colour: '#1f2937', createdAt: now, updatedAt: now,
  };
}
export const newField = (type: FormField['type']): FormField => ({ key: `x${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`, label: '', type, required: false, ...(type === 'choice' ? { options: ['', ''] } : {}) });

/** A question whose answer goes in one of your own fields. Null for kinds a form can't ask well. */
export const ownQuestion = (f: OwnField): FormField | null => (f.type === 'date' || f.type === 'tick' || f.type === 'link' ? null
  : { key: f.id, label: f.label, type: f.type === 'notes' ? 'long' : f.type === 'choice' ? 'choice' : 'text', required: false, ...(f.type === 'choice' ? { options: (f.options ?? []).slice(0, 20).map((o) => o.label) } : {}) });

export const relayBase = (s: RelaySettings) => s.url.replace(/\/+$/, '');

export async function askRelay(s: RelaySettings, path: string, init: RequestInit, fetchImpl: typeof fetch, old = 'Your relay is an older version without website forms. Deploy it again, then publish.'): Promise<any> {
  let res: Response;
  try {
    res = await fetchImpl(`${relayBase(s)}${path}`, { ...init, headers: { Authorization: `Bearer ${s.pullToken}`, 'Content-Type': 'application/json' } });
  } catch {
    throw new Error('Biscuit CRM couldn’t reach your relay. Check you’re online, then try again.');
  }
  if (res.ok) return res.json().catch(() => ({}));
  const why = (await res.json().catch(() => ({})))?.error;
  // A relay from before forms existed says "Not found" to everything about them.
  throw new Error(res.status === 404 ? old : why || `Your relay returned ${res.status}.`);
}

/** Stops, before anything goes live, if the relay would say every time was the UK's. */
export async function knowsZones(s: RelaySettings, fetchImpl: typeof fetch): Promise<void> {
  const old = 'Your relay is an older version that only knows UK time, so customers would see the wrong times. Deploy it again, then publish.';
  if ((await askRelay(s, '/visits', { method: 'GET' }, fetchImpl, old))?.zones !== true) throw new Error(old);
}

/** The same for a price: an older relay would put a pound sign on it. */
export async function knowsCurrencies(s: RelaySettings, fetchImpl: typeof fetch): Promise<void> {
  const old = `Your relay is an older version that only knows pounds, so customers would see the wrong price. Deploy it again, then publish.`;
  if ((await askRelay(s, '/visits', { method: 'GET' }, fetchImpl, old))?.currencies !== true) throw new Error(old);
}

/** Saves the form and puts it live. */
export async function publishForm(f: WebForm, fetchImpl: typeof fetch = fetch, now = new Date().toISOString()): Promise<WebForm> {
  const { form, problems } = cleanForm(f.booking ? { ...f, booking: { ...f.booking, zone: undefined, country: undefined, ...clockHere() } } : f.result?.kind === 'calc' ? { ...f, result: { ...f.result, currency: home(), locale: locale() } } : f);
  if (!f.name.trim()) problems.unshift('Give the form a name, for you.');
  if (problems.length) throw new Error(problems.join(' '));
  const s = loadRelaySettings();
  if (!s) throw new Error('Connect your relay first.');
  if (isSample()) throw new Error('This is the sample business, so nothing goes live from here.');
  if (form.answers && !(await db.helpArticles.filter((a) => !!a.publishedAt).count())) throw new Error('Publish a help article first, under Customer Services, so there’s something to answer with.');
  if (form.test) form.test.id = await testId(form);
  // Asked first: an older relay would offer UK times.
  if (form.booking?.zone) await knowsZones(s, fetchImpl);
  const told = await askRelay(s, `/forms/${f.id}`, { method: 'PUT', body: JSON.stringify(form) }, fetchImpl);
  // An older relay would take the answers, and never say what the result was.
  if (form.result && !told?.result) { await askRelay(s, `/forms/${f.id}`, { method: 'DELETE' }, fetchImpl).catch(() => {}); throw new Error('Your relay is an older version without quizzes and calculators. Deploy it again, then publish.'); }
  if (form.booking && !told?.booking) throw new Error('Your relay is an older version without bookings. Deploy it again, then publish. The form itself has gone live.');
  // A relay from before live chat takes the form and says nothing about the chat.
  if (form.chat && !told?.chat) throw new Error('Your relay is an older version without live chat. Deploy it again, then publish. The form itself has gone live.');
  if (form.answers && !told?.answers) throw new Error('Your relay is an older version without automatic replies. Deploy it again, then publish. The form and chat have gone live without them.');
  if (form.test && !told?.test) throw new Error('Your relay is an older version without A/B tests, so everyone gets version A. Deploy it again, then publish. The form itself has gone live.');
  const saved: WebForm = { ...f, chat: undefined, answers: undefined, booking: undefined, test: undefined, result: undefined, ...form, url: `${relayBase(s)}/f/${f.id}`, publishedAt: now, updatedAt: now };
  await db.webForms.put(saved);
  return saved;
}

/** Takes it off the web. Enquiries already sent are kept. */
export async function takeDown(id: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const s = loadRelaySettings();
  if (!s) throw new Error('Connect the relay this form is on first.');
  const using = await db.funnels.filter((x) => !!x.publishedAt && x.steps.some((p) => p.kind === 'form' && p.formId === id)).first();
  if (using) throw new Error(`It’s a page of your funnel “${using.name}”, which would stop there. Take the funnel down first, under Funnels.`);
  await askRelay(s, `/forms/${id}`, { method: 'DELETE' }, fetchImpl);
  await db.webForms.update(id, { url: undefined, publishedAt: undefined, updatedAt: new Date().toISOString() });
}

export const embedCode = (f: Pick<WebForm, 'url' | 'title' | 'fields' | 'marketing'>) => {
  const height = 200 + f.fields.reduce((h, x) => h + (x.type === 'long' ? 220 : 100), 0) + (f.marketing ? 70 : 0);
  return `<iframe src="${f.url}?embed=1" title="${f.title.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}" style="width:100%;height:${height}px;border:0"></iframe>`;
};

/** How often each side of each test has been opened, from the relay. */
export async function loadOpenings(fetchImpl: typeof fetch = fetch): Promise<Openings[]> {
  const s = loadRelaySettings();
  if (!s) throw new Error('Connect your relay first.');
  return cleanOpenings((await askRelay(s, '/visits', { method: 'GET' }, fetchImpl, 'Your relay is an older version without A/B tests. Deploy it again to start.'))?.tests);
}

/** Ends a test: everyone gets the side you keep. How it went is kept with the form. */
export async function endTest(formId: string, side: Side, openings: Openings[], fetchImpl: typeof fetch = fetch, now = new Date().toISOString()): Promise<void> {
  const f = await db.webForms.get(formId);
  if (!f?.test) throw new Error('That test has already finished.');
  // Keeping a side publishes the form, and shouldn't put anything else live by surprise.
  if (f.updatedAt > (f.publishedAt || '')) throw new Error('This form has changes that aren’t published. Publish them first, or put them back.');
  const id = f.test.id, enquiries = await db.enquiries.filter((e) => e.formId === formId).toArray();
  const { a, b } = testResult(openings.find((o) => o.form === formId && o.id === id), formId, id, enquiries);
  const short = ({ opened, enquiries }: typeof a) => ({ opened, enquiries });
  await publishForm({ ...keepSide(f, side), pastTests: [{ endedAt: now, kept: side, a: short(a), b: short(b), was: { a: f.title, b: f.test.title } }, ...(f.pastTests || [])].slice(0, 20) }, fetchImpl, now);
}

/** How often the pages were opened, from the relay. */
export async function loadVisits(fetchImpl: typeof fetch = fetch): Promise<Visits[]> {
  const s = loadRelaySettings();
  if (!s) throw new Error('Connect your relay first.');
  const told = await askRelay(s, '/visits', { method: 'GET' }, fetchImpl, 'Your relay is an older version that doesn’t count visits. Deploy it again to start.');
  return (Array.isArray(told?.visits) ? told.visits : []).filter((v: any) => FORM_ID.test(String(v?.form)) && /^\d{4}-\d{2}-\d{2}$/.test(String(v.day)) && v.from && typeof v.from === 'object')
    .map((v: any) => ({ form: v.form, day: v.day, from: Object.fromEntries(Object.entries(v.from).filter(([k, n]) => cleanFrom(k) && Number.isSafeInteger(n) && (n as number) > 0)) as Record<string, number> }));
}

/** Where people choose a time. */
export const bookingLink = (f: Pick<WebForm, 'url'>) => f.url!.replace(/\/f\/([^/]*)$/, '/b/$1');

function cleanMeeting(raw: any): MeetingBooked | undefined {
  const start = Date.parse(raw?.start), end = Date.parse(raw?.end), link = line(raw?.link, 500);
  if (!(end > start) || end - start > 86_400_000) return undefined;
  return { start: new Date(start).toISOString(), end: new Date(end).toISOString(), where: line(raw.where, 200), link: /^https:\/\//.test(link) ? link : '' };
}

/** One line for the business's website: a button that opens the chat, or the form when nobody's here. */
export const chatCode = (f: Pick<WebForm, 'url' | 'id'>) => `<script src="${f.url!.replace(/\/f\/[^/]*$/, '')}/c/${f.id}/widget.js" async></script>`;

function cleanChat(raw: unknown, visitor: string): ChatLine[] {
  return (Array.isArray(raw) ? raw : []).slice(0, 200).filter((l) => l && typeof l === 'object').map((l: any, i) => {
    const us = l.from === 'us', at = Date.parse(l.at);
    return { id: String(i), from: us ? 'us' as const : 'them' as const, name: us ? line(l.name, 40) || 'Us' : visitor, text: long(l.text, us && l.auto ? 1500 : 1000), ...(us && (l.auto === 'answer' || l.auto === 'handover') ? { auto: l.auto as 'answer' | 'handover' } : {}), at: Number.isNaN(at) ? '' : new Date(at).toISOString() };
  }).filter((l) => l.text);
}

/** Saves one submission. Safe to call twice. Returns what it became, or null if it wasn't a real one. */
export async function receive(event: Pick<RelayEvent, 'id' | 'body' | 'receivedAt'>): Promise<Enquiry | null> {
  let raw: any;
  try { raw = JSON.parse(event.body); } catch { return null; }
  if (!raw || !FORM_ID.test(String(raw.form))) return null;
  if (typeof raw.cancel === 'string') return cancelled(raw.cancel, raw.form, event.receivedAt);
  if (!Array.isArray(raw.answers)) return null;
  const rows: any[] = raw.answers.slice(0, 20).filter((a: any) => a && typeof a === 'object' && /^[a-z0-9]{1,24}$/.test(String(a.key)));
  const at = Number.isNaN(Date.parse(event.receivedAt)) ? new Date().toISOString() : new Date(event.receivedAt).toISOString();

  // Read first: the transaction below doesn't cover the roster.
  const share = await loadSharer().catch(() => null), own = await ownFields('customer').catch(() => []);

  return db.transaction('rw', [db.webForms, db.enquiries, db.contacts, db.marketingSuppressions, db.outbox, db.campaigns, db.partners], async () => {
    const had = await db.enquiries.get(event.id);
    if (had) return had;
    const form = await db.webForms.get(raw.form);
    // The relay checked these. They're checked again because it's outside Biscuit. The form may have changed since it was sent, so go by what was asked.
    const types: Record<string, FormField['type']> = { email: 'email', phone: 'phone' };
    const asked: FormField[] = rows.map((a) => ({ key: a.key, label: String(a.label || '').slice(0, 120), type: types[a.key] || 'long', required: false }));
    const sent = new Map<string, string>(rows.map((a) => [a.key, String(a.value ?? '')]));
    const { answers, errors } = checkAnswers({ fields: asked }, (k) => sent.get(k) ?? null);
    const good = (k: string) => (errors[k] ? '' : (answers.find((a) => a.key === k)?.value || '').replace(/\s+/g, ' ').slice(0, 200));
    const who = { name: good('name'), email: good('email'), phone: good('phone'), company: good('company') };
    if (!who.name || (!who.email && !who.phone)) return null;

    const known = sameCustomers(who, await db.contacts.toArray())[0]?.customer;
    let contactId = known?.id;
    const marketing = String(raw.marketing || '').slice(0, 300);
    const from = cleanFrom(raw.from), version = VERSION.test(String(raw.version)) ? String(raw.version) : '';
    // A campaign's own link says more than what the form is usually for.
    const campaign = from.startsWith('link:') ? await db.campaigns.filter((c) => !!c.code && tagOf(c.code) === from.slice(5)).first() : undefined;
    // A partner's link makes a new lead theirs. Never somebody who's already here: anyone can open a link.
    const partner = from.startsWith('link:') ? partnerFrom(from, await db.partners.toArray()) : undefined;
    if (!known) {
      const stopped = !!who.email && !!(await db.marketingSuppressions.get(who.email.toLowerCase()));
      const now = new Date().toISOString();
      const fresh = {
        ...who, accountNumber: randomRef('ACC'), stage: 'Lead', leadSource: partner ? 'Partner' : campaign?.code || form?.source || 'Website', ...(partner ? { partnerId: partner.id, partnerOn: at.slice(0, 10) } : {}), leadCampaignId: campaign ? campaign.id : form?.campaignId, createdAt: at, updatedAt: now, synced: false,
        // Someone who unsubscribed stays unsubscribed: anyone could have typed their address.
        ...(stopped ? { marketingConsent: 'opted_out' } : marketing ? { marketingConsent: 'opted_in', consentSource: `Website form: “${marketing}”`, consentAt: at } : { marketingConsent: 'unknown' }),
      } as Contact;
      const leadArea = areaFromAnswers(answers);
      if (leadArea) fresh.leadArea = leadArea;
      // Only for new people: anyone can type a customer's address, so a form never changes a record that's already there.
      const mine = own.flatMap((f) => { const v = readOwn(f, errors[f.id] ? '' : answers.find((a) => a.key === f.id)?.value || ''); return v == null ? [] : [[f.id, v] as const]; });
      if (mine.length) fresh.customFields = Object.fromEntries(mine);
      const given = share?.(fresh, askedAbout({ answers, formName: form?.name || '' }));
      if (given) Object.assign(fresh, sharedTo(given));
      contactId = (await db.contacts.add(fresh)) as number;
      await db.outbox.add({ type: 'INSERT', table: 'contacts', payload: { accountNumber: fresh.accountNumber }, timestamp: Date.now() });
    }
    const chat = cleanChat(raw.chat, who.name);
    const booking = cleanMeeting(raw.booking);
    const enquiry: Enquiry = { id: event.id, formId: raw.form, formName: form?.name || 'Website form', receivedAt: at, name: who.name, answers, ...(chat.length ? { chat } : {}), ...(booking ? { booking } : {}), marketing, ...(from ? { from } : {}), ...(version ? { version } : {}), ...(FORM_ID.test(String(raw.funnel)) ? { funnel: String(raw.funnel) } : {}), contactId, added: !known, status: raw.solved === true && chat.length ? 'done' : 'new', updatedAt: new Date().toISOString() };
    await db.enquiries.add(enquiry);
    return enquiry;
  });
}

const WAITING = 'biscuit_waiting_cancellations';
const waitingCancels = async (): Promise<{ id: string; form: string; at: string }[]> => { const v = (await db.settings.get(WAITING))?.value; return Array.isArray(v) ? (v as any) : []; };
/** Applies any cancellation whose booking has arrived since. */
export async function applyWaitingCancels(): Promise<number> {
  const waiting = await waitingCancels();
  if (!waiting.length) return 0;
  const left: typeof waiting = [];
  let done = 0;
  for (const w of waiting) {
    if (await db.enquiries.get(w.id)) { if (await cancelled(w.id, w.form, w.at)) done++; }
    else if (Date.now() - Date.parse(w.at) < 60 * 86_400_000) left.push(w);
  }
  await db.settings.put({ key: WAITING, value: left, updatedAt: new Date().toISOString() } as any);
  return done;
}

/** The visitor cancelled. The enquiry comes back as new, so somebody sees. */
async function cancelled(id: string, form: string, at: string): Promise<Enquiry | null> {
  const e = await db.enquiries.get(id);
  if (!e && /^[0-9a-z]{13}-[0-9a-f-]{36}$/.test(id)) {
    // A colleague's computer collected the booking, and team sync hasn't brought it here yet. Keep this until it does.
    const waiting = await waitingCancels();
    await db.settings.put({ key: WAITING, value: [...waiting.filter((w) => w.id !== id), { id, form, at }].slice(-200), updatedAt: new Date().toISOString() } as any);
    return null;
  }
  if (!e?.booking || e.formId !== form || e.booking.cancelledAt) return null;
  const now = new Date().toISOString(), when = Number.isNaN(Date.parse(at)) ? now : new Date(at).toISOString();
  await db.enquiries.update(id, { booking: { ...e.booking, cancelledAt: when }, status: e.status === 'spam' ? 'spam' : 'new', updatedAt: now });
  return (await db.enquiries.get(id)) || null;
}

/** Marks it as spam. If it added a customer nobody has done anything with, they go too. */
export async function markSpam(id: string): Promise<{ removed: boolean }> {
  const done = await db.transaction('rw', [db.enquiries, db.contacts, db.quotes, db.invoices, db.callLogs, db.customerTickets], async () => {
    const e = await db.enquiries.get(id);
    if (!e) return false;
    const cid = e.contactId;
    let remove = e.added && cid !== undefined;
    if (remove) {
      const used = await Promise.all([db.quotes, db.invoices, db.callLogs, db.customerTickets].map((t) => (t as any).filter((r: any) => r.contactId === cid).count()));
      const others = await db.enquiries.filter((x) => x.contactId === cid && x.id !== id && x.status !== 'spam').count();
      const c = await db.contacts.get(cid!);
      remove = !!c && !others && used.every((n) => n === 0) && !c.saidYesAt && !c.internalNotes;
    }
    if (remove) await db.contacts.delete(cid!);
    await db.enquiries.update(id, { status: 'spam', updatedAt: new Date().toISOString(), ...(remove ? { contactId: undefined } : {}) });
    return remove;
  });
  if (done) globalThis.dispatchEvent?.(new Event('biscuit-contacts-changed'));
  return { removed: done };
}

const applicationIn = (body: string) => { try { return isApplication(JSON.parse(body)?.answers); } catch { return false; } };

let busy = false;

/** Collects anything waiting. Does nothing without a relay. */
export async function collectEnquiries(fetchImpl: typeof fetch = fetch): Promise<number> {
  const s = loadRelaySettings();
  if (!s || busy || isSample() || !workspaceIsCurrent()) return 0;
  busy = true;
  try {
    let added = 0;
    await pullRelayEvents(s, async (e) => {
      if (!workspaceIsCurrent()) throw new Error('This browser has switched account.');
      if (e.source === 'survey') {
        const staff = await (await import('./staffSurveys')).receiveStaff(e);
        if (staff !== null) return staff ? undefined : ('leave' as const);
        await (await import('./surveyStore')).receiveSurvey(e); return;
      }
      // A job application never becomes a customer.
      if (applicationIn(e.body)) return (await (await import('./recruitmentStore')).receiveApplication(e)) ? undefined : ('leave' as const);
      if (await receive(e)) added++;
    }, fetchImpl, 'submissions');
    if (added) globalThis.dispatchEvent?.(new Event('biscuit-contacts-changed'));
    return added;
  } finally {
    busy = false;
  }
}

/** Every minute while Biscuit is open and there's a form. Returns a function that stops it. */
export function startCollecting(everyMs = 60_000): () => void {
  const run = async () => { if (loadRelaySettings() && ((await db.webForms.count()) || (await db.surveys.count()) || (await db.staffSurveys.filter((x) => !!x.publishedAt || (!!x.closedAt && !x.openedAt)).count()) || (await db.vacancies.count()))) { await collectEnquiries(); await applyWaitingCancels(); await (await import('./bookings')).keepCalendar(); } };
  // Also without a relay: applications are deleted on time either way.
  const tidy = async () => { if (workspaceIsCurrent()) await (await import('./recruitmentStore')).tidyRecruitment(); };
  const events = async () => { if (!workspaceIsCurrent() || !(await db.happenings.count())) return; const m = await import('./happeningStore'); await m.tidyGuests(); await m.syncAllGuests(); };
  const go = () => { run().catch(() => {}); tidy().catch(() => {}); events().catch(() => {}); };
  const first = setTimeout(go, 5_000), timer = setInterval(go, everyMs);
  return () => { clearTimeout(first); clearInterval(timer); };
}
