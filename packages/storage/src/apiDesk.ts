// packages/storage/src/apiDesk.ts
//
// Biscuit's side of the API: makes keys, collects what other programs ask from
// the business's relay (apiRelay.ts), and answers from the records here. Like a
// webhook, a key belongs to the computer it was made on, and works while
// Biscuit is open there. Costs, notes and locked fields are never sent.

import { dayHere } from './country';
import { API_SCOPES, ApiAnswer, ApiAsk, apiRoute, ApiScope, sha256Hex } from './apiRelay';
import { newRecordId } from './contract/ids';
import { BoardTask, Contact, db } from './db';
import { openEvent, SealedEvent } from './edgeWorkerRelay';
import { Invoice, invoiceTotals } from './invoicing';
import { loadSharer, sharedTo } from './leadSharingStore';
import { Quote, quoteTotals } from './quoting';
import { randomRef } from './refs';
import { loadRelaySettings } from './relayClient';
import { toE164 } from './telephony';
import { safeLink } from './workBoards';
import { isSample, workspaceIsCurrent } from './workspace';
import { home } from './homeCurrency';

/** On this computer only: never in a backup or team sync. The keys themselves aren't in it. */
export const API_SETTING = 'biscuit_api', API_DONE = 'biscuit_api_done';
export interface ApiKey { id: string; name: string; scopes: ApiScope[]; /** Email addresses, phone numbers and postal addresses too. */ contactDetails: boolean; createdAt: string; usedAt?: string }
export interface ApiUse { at: string; key: string; what: string; status: number }
export interface ApiSetup { keys: ApiKey[]; log: ApiUse[] }
export const SCOPE_LABEL: Record<ApiScope, string> = { 'customers:read': 'See customers', 'customers:write': 'Add customers, change their details, and add notes', 'quotes:read': 'See quotes', 'invoices:read': 'See invoices', 'stock:read': 'See stock and selling prices', 'tasks:write': 'Add tasks' };
export const loadApi = async (): Promise<ApiSetup> => { const v = (await db.settings.get(API_SETTING))?.value as ApiSetup | undefined; return { keys: Array.isArray(v?.keys) ? v!.keys : [], log: Array.isArray(v?.log) ? v!.log : [] }; };
const change = (f: (s: ApiSetup) => ApiSetup) => db.transaction('rw', db.settings, async () => { await db.settings.put({ key: API_SETTING, value: f(await loadApi()), updatedAt: new Date().toISOString() }); });

async function relay(path: string, o: RequestInit, f: typeof fetch): Promise<Response> {
  const s = loadRelaySettings();
  if (!s) throw new Error('Connect your relay first.');
  if (!/^https:\/\//.test(s.url)) throw new Error('Your relay’s address has to start with https://.');
  let res: Response;
  try { res = await f(`${s.url.replace(/\/+$/, '')}/${path}`, { ...o, headers: { Authorization: `Bearer ${s.pullToken}`, ...(o.body ? { 'Content-Type': 'application/json' } : {}) } }); } catch { throw new Error('Your relay couldn’t be reached. If you set it up before the API was added, deploy it again.'); }
  if (res.status === 404) throw new Error('Your relay is from before the API was added. Deploy it again.');
  if (!res.ok) throw new Error(res.status === 401 ? 'Your relay refused its token. Connect it again.' : `Your relay had a problem (${res.status}).`);
  return res;
}
const hex = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('');

/** Makes a key and gives it back once. Only a fingerprint of it is kept, on the relay. */
export async function makeKey(d: { name: string; scopes: ApiScope[]; contactDetails: boolean }, f: typeof fetch = (u, o) => fetch(u, o)): Promise<string> {
  if (isSample()) throw new Error('The sample business can’t let other apps in. Start with your own first.');
  const name = d.name.trim().slice(0, 60), scopes = API_SCOPES.filter((s) => d.scopes.includes(s));
  if (!name) throw new Error('Say which app it’s for.');
  if (!scopes.length) throw new Error('Choose at least one thing it can do.');
  if ((await loadApi()).keys.length >= 20) throw new Error('That’s the most keys. Remove one you don’t use.');
  const id = hex(6), secret = hex(32);
  await relay(`apikeys/${id}`, { method: 'PUT', body: JSON.stringify({ hash: await sha256Hex(secret), scopes }) }, f);
  await change((s) => ({ ...s, keys: [...s.keys, { id, name, scopes, contactDetails: d.contactDetails, createdAt: new Date().toISOString() }] }));
  return `bk_${id}_${secret}`;
}
/** Stops it at the relay first, so a key is never shown as gone while it still works. */
export async function removeKey(id: string, f: typeof fetch = (u, o) => fetch(u, o)): Promise<void> {
  await relay(`apikeys/${id}`, { method: 'DELETE' }, f);
  await change((s) => ({ ...s, keys: s.keys.filter((k) => k.id !== id) }));
}

// ------------------------------------------------------------ what it answers

class No extends Error { constructor(public status: number, public code: string, message: string) { super(message); } }
const shared = (r: { id?: unknown; syncId?: string }) => String(r.syncId ?? r.id);
const text = (v: unknown, max: number, name: string): string => { if (v === undefined || v === null) return ''; if (typeof v !== 'string') throw new No(422, 'bad_value', `"${name}" should be text.`); const t = v.replace(/[\p{Cc}\p{Cf}]/gu, (c) => (c === '\n' ? '\n' : ' ')).trim(); if (t.length > max) throw new No(422, 'bad_value', `"${name}" can be up to ${max} characters.`); return t; };
const line = (v: unknown, max: number, name: string) => text(v, max, name).replace(/\s+/g, ' ');
const iso = (v: unknown) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);

const customer = (c: Contact, all: boolean) => ({ id: shared(c), account_number: c.accountNumber, name: c.name, company: c.company || null, company_number: c.crn || null, stage: c.stage, source: c.leadSource || null, deal_value: Number(c.dealValue) || null, account_manager: c.accountManager || null, created_at: iso(c.createdAt), updated_at: iso(c.updatedAt), ...(all ? { email: c.email || null, phone: c.phone || null, website: c.website || null, address: c.billingAddress || null, marketing: c.marketingConsent || 'unknown' } : {}) });
const lines = (l: any[]) => (Array.isArray(l) ? l : []).map((x) => ({ description: x.description, quantity: x.quantity, unit_price: x.unitPrice, discount_percent: x.discountPct || 0, vat_code: x.vatCode }));
const quote = (q: Quote, who: string | null, one: boolean) => { const t = quoteTotals(q); return { id: q.id, number: q.number, version: q.version, status: q.status, customer_id: who, customer_name: q.customerName, currency: home(), total: t.total, vat: t.vat, valid_until: q.validUntil || null, sent_at: iso(q.sentAt), updated_at: iso(q.updatedAt), ...(one ? { lines: lines(q.lines) } : {}) }; };
const invoice = (i: Invoice, who: string | null, one: boolean) => { const t = invoiceTotals(i); return { id: i.id, number: i.number, status: i.status, customer_id: who, customer_name: i.customerName, currency: i.currency, total: t.gross, vat: t.vat, owed: t.balance, issue_date: i.issueDate || null, due_date: i.dueDate || null, updated_at: iso(i.updatedAt), ...(one ? { lines: lines(i.lines), payments: i.payments.map((p) => ({ date: p.date, amount: p.amount, method: p.method })) } : {}) }; };
const item = (s: any) => ({ id: shared(s), sku: s.sku, name: s.name, category: s.category || null, barcode: s.barcode || null, price: s.unitPrice ?? null, on_hand: s.onHand, available: s.availableToSell, updated_at: iso(s.updatedAt) });

const LIST = ['limit', 'after', 'updated_since'];
function page<T extends { id: string; updated_at: string | null }>(rows: T[], q: Record<string, string>, more: string[] = []) {
  for (const k of Object.keys(q)) if (![...LIST, ...more].includes(k)) throw new No(400, 'bad_filter', `"${k}" isn’t something you can filter by here.`);
  const limit = q.limit === undefined ? 50 : Number(q.limit), since = q.updated_since === undefined ? null : iso(q.updated_since);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new No(400, 'bad_filter', '"limit" is a whole number from 1 to 100.');
  if (q.updated_since !== undefined && !since) throw new No(400, 'bad_filter', '"updated_since" is a date and time, such as 2027-01-31T09:00:00Z.');
  // By ID, so going through the pages misses nothing even while records change.
  const left = rows.filter((r) => (!since || (r.updated_at ?? '') >= since) && (!q.after || r.id > q.after)).sort((a, b) => (a.id < b.id ? -1 : 1)), data = left.slice(0, limit);
  return { data, has_more: left.length > data.length, next_after: left.length > data.length ? data.at(-1)!.id : null };
}
const gone = () => new No(404, 'not_found', 'There’s nothing with that ID.');
const findCustomer = async (id: string) => { const c = (await db.contacts.toArray()).find((x) => !x.isDeleted && shared(x) === id); if (!c) throw gone(); return c; };
const EMAIL = /^[^\s@<>"(),;:]+@[^\s@<>"(),;:]+\.[^\s@<>"(),;:]+$/;

/** Reads what can be set on a customer. Anything else is refused, so a typing mistake isn't silently lost. */
function details(b: Record<string, unknown>, allowed: string[]): Partial<Contact> {
  for (const k of Object.keys(b)) if (!allowed.includes(k)) throw new No(422, 'bad_field', `"${k}" can’t be set. You can send: ${allowed.join(', ')}.`);
  const out: Partial<Contact> = {}, has = (k: string) => Object.hasOwn(b, k);
  if (has('name')) out.name = line(b.name, 120, 'name');
  if (has('company')) out.company = line(b.company, 160, 'company');
  if (has('address')) out.billingAddress = text(b.address, 400, 'address');
  if (has('email')) { out.email = line(b.email, 254, 'email').toLowerCase(); if (out.email && !EMAIL.test(out.email)) throw new No(422, 'bad_value', '"email" isn’t an email address.'); }
  if (has('phone')) { out.phone = line(b.phone, 30, 'phone'); if (out.phone && !toE164(out.phone)) throw new No(422, 'bad_value', '"phone" isn’t a phone number.'); }
  if (has('website')) { const w = line(b.website, 300, 'website'), s = w ? safeLink(w) : ''; if (s === null) throw new No(422, 'bad_value', '"website" isn’t a web address.'); out.website = s; }
  return out;
}
const stamp = (now: Date) => now.toISOString().slice(0, 16).replace('T', ' ');

/** One question. Anything that changes a record is done in the same step as writing down that it was, so it can't happen twice. */
export async function answer(a: ApiAsk, k: ApiKey, now = new Date()): Promise<ApiAnswer> {
  try {
    const scope = apiRoute(a.method, a.path);
    if (!scope) throw new No(404, 'not_found', 'There’s nothing at that address.');
    // The relay checked this too. It's outside Biscuit, so it's checked again.
    if (!k.scopes.includes(scope)) throw new No(403, 'not_allowed', `This key isn’t allowed to do that. It needs ${scope}.`);
    const [what, id, sub] = a.path.split('/'), at = now.toISOString(), full = k.contactDetails;
    if (a.method === 'GET') {
      if (what === 'customers') return { status: 200, body: id ? customer(await findCustomer(id), full) : page((await db.contacts.toArray()).filter((c) => !c.isDeleted && (!a.query.stage || c.stage === a.query.stage)).map((c) => customer(c, full)), a.query, ['stage']) };
      if (what === 'stock') { const all = (await db.inventory.toArray()).map(item); if (!id) return { status: 200, body: page(all.filter((s) => !a.query.sku || s.sku === a.query.sku), a.query, ['sku']) }; const one = all.find((s) => s.id === id); if (!one) throw gone(); return { status: 200, body: one }; }
      const by = new Map((await db.contacts.toArray()).map((c) => [c.id, shared(c)]));
      if (what === 'quotes') { const who = (q: Quote) => by.get(q.contactId) ?? null; if (id) { const q = await db.quotes.get(id); if (!q) throw gone(); return { status: 200, body: quote(q, who(q), true) }; } return { status: 200, body: page((await db.quotes.toArray()).filter((q) => !a.query.status || q.status === a.query.status).map((q) => quote(q, who(q), false)), a.query, ['status']) }; }
      const who = (i: Invoice) => i.contactSyncId ?? (i.contactId === undefined ? null : by.get(i.contactId) ?? null);
      if (id) { const i = await db.invoices.get(id); if (!i) throw gone(); return { status: 200, body: invoice(i, who(i), true) }; }
      return { status: 200, body: page((await db.invoices.toArray()).filter((i) => !a.query.status || i.status === a.query.status).map((i) => invoice(i, who(i), false)), a.query, ['status']) };
    }

    const b = (a.body && typeof a.body === 'object' ? a.body : {}) as Record<string, unknown>, sharer = what === 'customers' && !id ? await loadSharer().catch(() => null) : null;
    const once = a.once ? `${k.id}|${a.once}` : a.id, print = await sha256Hex(JSON.stringify([a.method, a.path, b]));
    return await db.transaction('rw', [db.contacts, db.outbox, db.tasks, db.settings, db.marketingSuppressions], async () => {
      const kept = ((await db.settings.get(API_DONE))?.value ?? {}) as Record<string, { at: string; print: string; answer: ApiAnswer }>, had = Object.hasOwn(kept, once) ? kept[once] : undefined;
      if (had) { if (had.print !== print) throw new No(409, 'key_reused', 'That Idempotency-Key was used for something different.'); return had.answer; }
      let out: ApiAnswer;
      if (what === 'tasks') {
        for (const f of Object.keys(b)) if (!['title', 'due_date', 'customer_id', 'priority'].includes(f)) throw new No(422, 'bad_field', `"${f}" can’t be set. You can send: title, due_date, customer_id, priority.`);
        const title = line(b.title, 200, 'title'), due = b.due_date === undefined ? dayHere(at) : String(b.due_date), priority = b.priority === undefined ? 'Medium' : b.priority;
        if (!title) throw new No(422, 'bad_value', '"title" is needed.');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(due) || iso(due)?.slice(0, 10) !== due) throw new No(422, 'bad_value', '"due_date" is a day, such as 2027-01-31.');
        if (!['Low', 'Medium', 'High', 'Critical'].includes(String(priority))) throw new No(422, 'bad_value', '"priority" is Low, Medium, High or Critical.');
        const c = b.customer_id === undefined ? null : await findCustomer(String(b.customer_id));
        const t: BoardTask = { id: `api-${a.id}`, projectId: 'sales', title: c ? `${title} (${c.company || c.name})` : title, assignee: c?.accountManager || '', status: 'Backlog', startDate: at.slice(0, 10) < due ? dayHere(at) : due, dueDate: due, priority: priority as BoardTask['priority'], progress: 0, dependencies: [], durationDays: 1 };
        await db.tasks.add(t);
        out = { status: 201, body: { id: t.id, title: t.title, due_date: due, priority: t.priority } };
      } else if (sub === 'notes') {
        for (const f of Object.keys(b)) if (f !== 'text') throw new No(422, 'bad_field', `"${f}" can’t be set. You can send: text.`);
        const c = await findCustomer(id), said = text(b.text, 2000, 'text').replace(/\[(NOTE|EMAIL) /g, '($1 ');
        if (!said) throw new No(422, 'bad_value', '"text" is needed.');
        // Not stamped as a note a person wrote: that would count as somebody having been in touch.
        await save(c, { internalNotes: `${c.internalNotes ? `${c.internalNotes}\n` : ''}[APP ${stamp(now)}] From ${k.name}: ${said}` }, at);
        out = { status: 201, body: { customer_id: id, added: true } };
      } else if (id) {
        const c = await findCustomer(id), d = details(b, ['name', 'company', 'email', 'phone', 'website', 'address']);
        // Invoices and links to pay go to this address, so whoever has the key can't point them somewhere else.
        if (d.email !== undefined && c.email && d.email !== c.email.toLowerCase()) throw new No(409, 'email_kept', 'An email address that’s already there can only be changed by a person in Biscuit CRM.');
        if (d.email === '') delete d.email;
        if (d.name === '') throw new No(422, 'bad_value', '"name" can’t be empty.');
        if (!Object.keys(d).length) throw new No(422, 'bad_value', 'There’s nothing to change.');
        await save(c, d, at);
        out = { status: 200, body: customer({ ...c, ...d, updatedAt: at }, full) };
      } else {
        const { source, note, ...rest } = b, d = details(rest, ['name', 'company', 'email', 'phone', 'website', 'address', 'source', 'note']);
        const name = d.name || d.company, said = text(note, 2000, 'note').replace(/\[(NOTE|EMAIL) /g, '($1 ');
        if (!name) throw new No(422, 'bad_value', 'Send a "name" or a "company".');
        const same = d.email ? (await db.contacts.toArray()).find((c) => !c.isDeleted && c.email?.trim().toLowerCase() === d.email) : undefined;
        if (same) { out = { status: 409, body: { error: { code: 'already_there', message: 'There’s a customer with that email address.' }, customer_id: shared(same) } }; }
        else {
          const stopped = !!d.email && !!(await db.marketingSuppressions.get(d.email));
          const c = { email: '', phone: '', company: '', billingAddress: '', ...d, name, accountNumber: randomRef('ACC'), syncId: newRecordId(), crn: '', shippingAddress: '', stage: 'Lead', leadSource: line(source, 40, 'source') || k.name, marketingConsent: stopped ? 'opted_out' : 'unknown', internalNotes: `[APP ${stamp(now)}] Added by ${k.name}.${said ? ` ${said}` : ''}`, createdAt: at, updatedAt: at, synced: false } as Contact;
          const given = sharer?.(c, said);
          if (given) Object.assign(c, sharedTo(given));
          await db.contacts.add(c);
          await db.outbox.add({ type: 'INSERT', table: 'contacts', payload: { accountNumber: c.accountNumber }, timestamp: now.getTime() } as any);
          out = { status: 201, body: customer(c, full) };
        }
      }
      const fresh = Object.entries(kept).filter(([, v]) => Date.parse(v.at) > now.getTime() - 48 * 3_600_000).slice(-499);
      await db.settings.put({ key: API_DONE, value: Object.fromEntries([...fresh, [once, { at, print, answer: out }]]), updatedAt: at });
      return out;
    });
  } catch (e) {
    if (e instanceof No) return { status: e.status, body: { error: { code: e.code, message: e.message } } };
    console.error('[api]', e);
    return { status: 500, body: { error: { code: 'broken', message: 'Something went wrong in Biscuit CRM.' } } };
  }
}
async function save(c: Contact, d: Partial<Contact>, at: string) {
  await db.contacts.update(c.id!, { ...d, synced: false, updatedAt: at });
  await db.outbox.add({ type: 'UPDATE', table: 'contacts', payload: { id: c.id, ...d, updatedAt: at }, timestamp: Date.parse(at) } as any);
}

// ---------------------------------------------------------------- collecting

let busy = false;
export async function answerApi(f: typeof fetch = (u, o) => fetch(u, o)): Promise<number> {
  const s = loadRelaySettings();
  if (busy || !s || isSample() || !workspaceIsCurrent()) return 0;
  const { keys } = await loadApi();
  if (!keys.length) return 0;
  busy = true;
  let n = 0;
  try {
    const { events } = (await (await relay(`apirequests?keys=${keys.map((k) => k.id).join(',')}`, {}, f)).json()) as { events: SealedEvent[] };
    for (const sealed of events) {
      if (!workspaceIsCurrent()) break;
      const e = await openEvent(s.storageKey, sealed), a = JSON.parse(e.body) as ApiAsk, k = (await loadApi()).keys.find((x) => x.id === a.key);
      const got = k ? await answer({ ...a, id: e.id }, k) : { status: 401, body: { error: { code: 'unauthorised', message: 'That key has been removed.' } } };
      let said = JSON.stringify(got);
      if (said.length > 390_000) said = JSON.stringify({ status: 413, body: { error: { code: 'too_large', message: 'That’s too much for one answer. Ask for fewer with "limit".' } } });
      await relay(`apirequests/${e.id}`, { method: 'PUT', body: said }, f);
      const at = new Date().toISOString();
      await change((x) => ({ keys: x.keys.map((y) => (y.id === a.key ? { ...y, usedAt: at } : y)), log: [{ at, key: k?.name ?? 'A removed key', what: `${a.method} ${a.path}`, status: got.status }, ...x.log].slice(0, 100) }));
      n++;
    }
    if (n) globalThis.dispatchEvent?.(new Event('biscuit-contacts-changed'));
    return n;
  } finally { busy = false; }
}
/** Looks every few seconds while Biscuit is open here and there's a key. Returns a function that stops it. */
export function startApi(everyMs = 4000): () => void {
  let stop = false, t: ReturnType<typeof setTimeout>;
  // After a problem it waits longer, so a relay that's down isn't asked all day.
  const go = async (wait: number) => { let next = everyMs; try { await answerApi(); } catch { next = Math.min(wait * 2, 120_000); } if (!stop) t = setTimeout(() => go(next), next); };
  t = setTimeout(() => go(everyMs), 8000);
  return () => { stop = true; clearTimeout(t); };
}
