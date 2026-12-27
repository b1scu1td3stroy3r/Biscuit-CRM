// packages/storage/src/webFormStore.ts
//
// Biscuit's side of website forms: publishing them to the business's relay, and
// turning what comes back into leads.
//
// Anyone can type anyone's name and email into a form, so an enquiry never
// changes a customer who's already here. It's kept as an enquiry linked to them,
// and a person decides.

import { db, Contact } from './db';
import { newRecordId } from './contract/ids';
import { sameCustomers } from './customerChecks';
import { pullRelayEvents, RelayEvent, RelaySettings } from './edgeWorkerRelay';
import { randomRef } from './refs';
import { loadRelaySettings } from './relayClient';
import { Answer, ChatLine, checkAnswers, cleanForm, FORM_ID, FormField, line, long, STANDARD_FIELDS, WebForm } from './webForms';
import { isSample, workspaceIsCurrent } from './workspace';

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
  /** The marketing wording they ticked, or empty. */
  marketing: string;
  contactId?: number;
  /** The form added this customer, rather than matching one already here. */
  added: boolean;
  status: 'new' | 'done' | 'spam';
  updatedAt: string;
}

export function newWebForm(business: string, now = new Date().toISOString()): WebForm {
  return {
    id: newRecordId(), name: 'Contact us', source: 'Website', title: 'Get in touch', intro: '', points: [], fields: STANDARD_FIELDS.map((f) => ({ ...f })),
    button: 'Send', thanks: 'Thanks for getting in touch. We’ll reply soon.', business, privacyUrl: '', marketing: '', colour: '#1f2937', createdAt: now, updatedAt: now,
  };
}
export const newField = (type: FormField['type']): FormField => ({ key: `x${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`, label: '', type, required: false, ...(type === 'choice' ? { options: ['', ''] } : {}) });

const base = (s: RelaySettings) => s.url.replace(/\/+$/, '');

async function ask(s: RelaySettings, path: string, init: RequestInit, fetchImpl: typeof fetch): Promise<any> {
  let res: Response;
  try {
    res = await fetchImpl(`${base(s)}${path}`, { ...init, headers: { Authorization: `Bearer ${s.pullToken}`, 'Content-Type': 'application/json' } });
  } catch {
    throw new Error('Biscuit couldn’t reach your relay. Check you’re online, then try again.');
  }
  if (res.ok) return res.json().catch(() => ({}));
  const why = (await res.json().catch(() => ({})))?.error;
  // A relay from before forms existed says "Not found" to everything about them.
  throw new Error(res.status === 404 ? 'Your relay is an older version without website forms. Deploy it again, then publish.' : why || `Your relay returned ${res.status}.`);
}

/** Saves the form and puts it live. */
export async function publishForm(f: WebForm, fetchImpl: typeof fetch = fetch, now = new Date().toISOString()): Promise<WebForm> {
  const { form, problems } = cleanForm(f);
  if (!f.name.trim()) problems.unshift('Give the form a name, for you.');
  if (problems.length) throw new Error(problems.join(' '));
  const s = loadRelaySettings();
  if (!s) throw new Error('Connect your relay first.');
  if (isSample()) throw new Error('This is the sample business, so nothing goes live from here.');
  const told = await ask(s, `/forms/${f.id}`, { method: 'PUT', body: JSON.stringify(form) }, fetchImpl);
  // A relay from before live chat takes the form and says nothing about the chat.
  if (form.chat && !told?.chat) throw new Error('Your relay is an older version without live chat. Deploy it again, then publish. The form itself has gone live.');
  const saved: WebForm = { ...f, chat: undefined, ...form, url: `${base(s)}/f/${f.id}`, publishedAt: now, updatedAt: now };
  await db.webForms.put(saved);
  return saved;
}

/** Takes it off the web. Enquiries already sent are kept. */
export async function takeDown(id: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const s = loadRelaySettings();
  if (!s) throw new Error('Connect the relay this form is on first.');
  await ask(s, `/forms/${id}`, { method: 'DELETE' }, fetchImpl);
  await db.webForms.update(id, { url: undefined, publishedAt: undefined, updatedAt: new Date().toISOString() });
}

export const embedCode = (f: Pick<WebForm, 'url' | 'title' | 'fields' | 'marketing'>) => {
  const height = 200 + f.fields.reduce((h, x) => h + (x.type === 'long' ? 220 : 100), 0) + (f.marketing ? 70 : 0);
  return `<iframe src="${f.url}?embed=1" title="${f.title.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}" style="width:100%;height:${height}px;border:0"></iframe>`;
};

/** One line for the business's website: a button that opens the chat, or the form when nobody's here. */
export const chatCode = (f: Pick<WebForm, 'url' | 'id'>) => `<script src="${f.url!.replace(/\/f\/[^/]*$/, '')}/c/${f.id}/widget.js" async></script>`;

function cleanChat(raw: unknown, visitor: string): ChatLine[] {
  return (Array.isArray(raw) ? raw : []).slice(0, 200).filter((l) => l && typeof l === 'object').map((l: any, i) => {
    const us = l.from === 'us', at = Date.parse(l.at);
    return { id: String(i), from: us ? 'us' as const : 'them' as const, name: us ? line(l.name, 40) || 'Us' : visitor, text: long(l.text, 1000), at: Number.isNaN(at) ? '' : new Date(at).toISOString() };
  }).filter((l) => l.text);
}

/** Saves one submission. Safe to call twice. Returns what it became, or null if it wasn't a real one. */
export async function receive(event: Pick<RelayEvent, 'id' | 'body' | 'receivedAt'>): Promise<Enquiry | null> {
  let raw: any;
  try { raw = JSON.parse(event.body); } catch { return null; }
  if (!raw || !FORM_ID.test(String(raw.form)) || !Array.isArray(raw.answers)) return null;
  const rows: any[] = raw.answers.slice(0, 20).filter((a: any) => a && typeof a === 'object' && /^[a-z0-9]{1,24}$/.test(String(a.key)));
  const at = Number.isNaN(Date.parse(event.receivedAt)) ? new Date().toISOString() : new Date(event.receivedAt).toISOString();

  return db.transaction('rw', [db.webForms, db.enquiries, db.contacts, db.marketingSuppressions, db.outbox], async () => {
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
    if (!known) {
      const stopped = !!who.email && !!(await db.marketingSuppressions.get(who.email.toLowerCase()));
      const now = new Date().toISOString();
      const fresh = {
        ...who, accountNumber: randomRef('ACC'), stage: 'Lead', leadSource: form?.source || 'Website', leadCampaignId: form?.campaignId, createdAt: at, updatedAt: now, synced: false,
        // Someone who unsubscribed stays unsubscribed: anyone could have typed their address.
        ...(stopped ? { marketingConsent: 'opted_out' } : marketing ? { marketingConsent: 'opted_in', consentSource: `Website form: “${marketing}”`, consentAt: at } : { marketingConsent: 'unknown' }),
      } as Contact;
      contactId = (await db.contacts.add(fresh)) as number;
      await db.outbox.add({ type: 'INSERT', table: 'contacts', payload: { accountNumber: fresh.accountNumber }, timestamp: Date.now() });
    }
    const chat = cleanChat(raw.chat, who.name);
    const enquiry: Enquiry = { id: event.id, formId: raw.form, formName: form?.name || 'Website form', receivedAt: at, name: who.name, answers, ...(chat.length ? { chat } : {}), marketing, contactId, added: !known, status: 'new', updatedAt: new Date().toISOString() };
    await db.enquiries.add(enquiry);
    return enquiry;
  });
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
  const run = async () => { if (loadRelaySettings() && (await db.webForms.count())) await collectEnquiries(); };
  const go = () => { run().catch(() => {}); };
  const first = setTimeout(go, 5_000), timer = setInterval(go, everyMs);
  return () => { clearTimeout(first); clearInterval(timer); };
}
