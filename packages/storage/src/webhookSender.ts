// packages/storage/src/webhookSender.ts
//
// Sends webhooks (webhooks.ts) once a minute, through the business's relay. A
// message may arrive twice if Biscuit closes at the wrong moment, but always
// with the same ID, so the other app can tell. It's never lost: it waits here
// until it's delivered or a person gives up on it.

import { dayHere } from './country';
import { db } from './db';
import { automationDevice } from './automationRunner';
import { newRecordId } from './contract/ids';
import { signPayload } from './edgeWorkerRelay';
import { addressProblem } from './outRelay';
import { loadRelaySettings } from './relayClient';
import { EventId, example, happened, Happenings, message, verdict, WAITS_MIN, Webhook, WEBHOOK_KEYS, WebhookKey, WebhookSend } from './webhooks';
import { workspaceIsCurrent } from './workspace';

/** More at once than this is an import or a first sync, not a day's work. */
export const SURGE = 25;
const STUCK_MS = 2 * 60_000, KEEP_DAYS = 30, KEEP_EACH = 200;

export const hookRunsHere = (h: Webhook) => h.enabled && h.deviceId === automationDevice();
const relayHost = () => { try { return new URL(loadRelaySettings()?.url ?? '').hostname; } catch { return ''; } };

async function keys(): Promise<Record<string, WebhookKey>> { return ((await db.settings.get(WEBHOOK_KEYS))?.value as Record<string, WebhookKey>) ?? {}; }
export const webhookKey = async (id: string): Promise<WebhookKey | null> => { const all = await keys(); return Object.hasOwn(all, id) ? all[id] : null; };
const newSecret = () => `whsec_${Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, '0')).join('')}`;

async function world(): Promise<Happenings> {
  const [contacts, quotes, invoices, tickets] = await Promise.all([db.contacts.toArray(), db.quotes.toArray(), db.invoices.toArray(), db.customerTickets.toArray()]);
  return { contacts, quotes, invoices, tickets };
}

export async function saveWebhook(d: { id?: string; name: string; url: string; events: EventId[]; contactDetails: boolean }, now = new Date().toISOString()): Promise<string> {
  const problem = !d.name.trim() ? 'Give it a name.' : !d.events.length ? 'Choose at least one thing to send.' : addressProblem(d.url, relayHost());
  if (problem) throw new Error(problem);
  const id = d.id ?? newRecordId();
  await db.transaction('rw', db.webhooks, db.settings, async () => {
    const was = await db.webhooks.get(id);
    if (was?.enabled) throw new Error('Switch it off before changing it.');
    const all = await keys(), url = d.url.trim();
    // A new address gets a new secret, so the old one can't make messages for it.
    const old = Object.hasOwn(all, id) ? all[id] : undefined;
    await db.settings.put({ key: WEBHOOK_KEYS, value: { ...all, [id]: old?.url === url ? old : { url, secret: newSecret() } }, updatedAt: now });
    await db.webhooks.put({ seen: [], createdAt: now, ...was, id, name: d.name.trim().slice(0, 80), events: d.events, contactDetails: d.contactDetails, enabled: false, stopped: undefined, updatedAt: now });
  });
  return id;
}

/** Only what happens from now on is sent. */
export async function switchHookOn(id: string, now = new Date()): Promise<void> {
  if (!loadRelaySettings()) throw new Error('Connect your relay first.');
  const h = await db.webhooks.get(id);
  if (!h) throw new Error('That webhook no longer exists.');
  if (!(await webhookKey(id))) throw new Error('Its address isn’t on this computer. Edit it and paste the address again.');
  const seen = happened(h.events, await world(), now.toISOString().slice(0, 10), false).map((x) => x.key);
  await db.webhooks.update(id, { enabled: true, deviceId: automationDevice(), seen, stopped: undefined, updatedAt: now.toISOString() });
}
/** Whatever is still waiting is dropped. */
export async function switchHookOff(id: string, why?: string): Promise<void> {
  await db.transaction('rw', db.webhooks, db.webhookSends, async () => {
    await db.webhooks.update(id, { enabled: false, stopped: why, updatedAt: new Date().toISOString() });
    await db.webhookSends.where('hookId').equals(id).filter((s) => s.status === 'waiting' || s.status === 'held').modify({ status: 'failed', result: 'Not sent: it was switched off' });
  });
}
export async function deleteWebhook(id: string): Promise<void> {
  await db.transaction('rw', db.webhooks, db.webhookSends, db.settings, async () => {
    await db.webhookSends.where('hookId').equals(id).delete();
    await db.webhooks.delete(id);
    const { [id]: _gone, ...rest } = await keys();
    await db.settings.put({ key: WEBHOOK_KEYS, value: rest, updatedAt: new Date().toISOString() });
  });
}
export const tryAgain = (id: string) => db.webhookSends.where('id').equals(id).filter((s) => s.status === 'failed').modify({ status: 'waiting', tries: 0, dueAt: new Date().toISOString(), result: undefined });
/** Send everything held back after a big batch, or leave it out. */
export const settleHeldSends = (hookId: string, send: boolean) => db.webhookSends.where('hookId').equals(hookId).filter((s) => s.status === 'held').modify(send ? { status: 'waiting', dueAt: new Date().toISOString() } : { status: 'failed', result: 'Left out' });

/** One message through the relay. The status is the other app's, or 0 if it couldn't be reached. */
export async function passOn(k: WebhookKey, id: string, event: string, body: string, f: typeof fetch = (u, o) => fetch(u, o)): Promise<{ status: number; why: string }> {
  const relay = loadRelaySettings();
  if (!relay) return { status: 0, why: 'Your relay isn’t connected on this computer' };
  let res: Response;
  try {
    res = await f(`${relay.url.replace(/\/+$/, '')}/out`, { method: 'POST', headers: { Authorization: `Bearer ${relay.pullToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ url: k.url, event, id, signature: await signPayload(k.secret, body), body }) });
  } catch { return { status: 0, why: 'Your relay couldn’t be reached. If you set it up before webhooks were added, deploy it again' }; }
  if (res.status === 404) return { status: 0, why: 'Your relay is from before webhooks were added. Deploy it again' };
  if (res.status === 401) return { status: 0, why: 'Your relay refused its token. Connect it again' };
  const said = await res.json().catch(() => ({})) as { status?: number; reason?: string; error?: string };
  if (!res.ok) return res.status >= 500 ? { status: 0, why: `Your relay had a problem (${res.status})` } : { status: 400, why: said.error || `Your relay refused it (${res.status})` };
  const status = Number(said.status) || 0;
  return { status, why: status === 0 ? (said.reason === 'timeout' ? 'The other app didn’t answer in time' : 'The other app couldn’t be reached') : status >= 300 && status < 400 ? 'The address has moved. Get the new one from the other app' : `The other app answered ${status}` };
}

/** Sends a made-up message now, so the other app can be set up before anything real goes. */
export async function sendTest(id: string, event?: EventId, f: typeof fetch = (u, o) => fetch(u, o)): Promise<string> {
  const h = await db.webhooks.get(id), k = await webhookKey(id);
  if (!h || !k) throw new Error('Its address isn’t on this computer. Edit it and paste the address again.');
  const e = event ?? h.events[0], sid = crypto.randomUUID();
  const r = await passOn(k, sid, e, message(sid, e, new Date().toISOString(), example(e, h.contactDetails), true), f);
  if (verdict(r.status) !== 'sent') throw new Error(`${r.why}.`);
  return 'The test message arrived.';
}

/** Looks for anything new, and puts it in the queue in the same transaction, so it can't be missed or doubled. */
async function look(now: Date): Promise<void> {
  const at = now.toISOString();
  for (const { id } of await db.webhooks.toArray()) {
    await db.transaction('rw', [db.webhooks, db.webhookSends, db.contacts, db.quotes, db.invoices, db.customerTickets], async () => {
      const h = await db.webhooks.get(id);
      if (!h || !hookRunsHere(h)) return;
      const all = happened(h.events, await world(), dayHere(at), h.contactDetails), seen = new Set(h.seen);
      const fresh = all.filter((x) => !seen.has(x.key));
      if (!fresh.length && all.length === seen.size) return;
      await db.webhooks.update(id, { seen: all.map((x) => x.key) });
      const held = fresh.length > SURGE || (fresh.length > 0 && !!(await db.webhookSends.where('hookId').equals(id).filter((s) => s.status === 'held').count()));
      await db.webhookSends.bulkAdd(fresh.map((x): WebhookSend => { const sid = crypto.randomUUID(); return { id: sid, hookId: id, event: x.event, about: x.about, body: message(sid, x.event, at, x.data), status: held ? 'held' : 'waiting', tries: 0, dueAt: at, createdAt: at }; }));
    });
  }
}

async function claim(id: string, at: string): Promise<{ s: WebhookSend; h: Webhook } | null> {
  return db.transaction('rw', db.webhookSends, db.webhooks, async () => {
    const s = await db.webhookSends.get(id), h = s && await db.webhooks.get(s.hookId);
    if (!s || !h || !hookRunsHere(h) || s.status !== 'waiting' || s.dueAt > at) return null;
    await db.webhookSends.update(id, { status: 'sending', claimedAt: at });
    return { s, h };
  });
}

let busy = false;
/** One pass: queue what's new, then send what's due, oldest first. */
export async function runWebhooks(now = new Date(), f: typeof fetch = (u, o) => fetch(u, o)): Promise<number> {
  if (busy || !workspaceIsCurrent()) return 0;
  busy = true;
  let sent = 0;
  try {
    const at = now.toISOString();
    await db.webhookSends.where('status').equals('sending').filter((s) => !s.claimedAt || Date.parse(s.claimedAt) < now.getTime() - STUCK_MS).modify({ status: 'waiting', claimedAt: undefined });
    await look(now);
    const due = (await db.webhookSends.where('status').equals('waiting').toArray()).filter((s) => s.dueAt <= at).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    for (const { id } of due) {
      if (!workspaceIsCurrent()) break;
      const got = await claim(id, at);
      if (!got) continue;
      const k = await webhookKey(got.h.id);
      const r = k ? await passOn(k, id, got.s.event, got.s.body, f) : { status: 400, why: 'Its address isn’t on this computer' };
      const v = verdict(r.status), tries = got.s.tries + 1, wait = WAITS_MIN[tries - 1];
      if (v === 'sent') { sent++; await db.webhookSends.update(id, { status: 'sent', tries, sentAt: at, claimedAt: undefined, result: undefined }); }
      else if (v === 'retry' && wait) await db.webhookSends.update(id, { status: 'waiting', tries, claimedAt: undefined, result: r.why, dueAt: new Date(now.getTime() + wait * 60_000).toISOString() });
      else await db.webhookSends.update(id, { status: 'failed', tries, claimedAt: undefined, result: r.why });
      if (v === 'gone') await switchHookOff(got.h.id, 'The other app says this address has been closed, so it was switched off.');
    }
    // The list is for finding problems, not a record.
    const old = new Date(now.getTime() - KEEP_DAYS * 86_400_000).toISOString();
    const done = (await db.webhookSends.where('status').equals('sent').toArray()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const per = new Map<string, number>();
    await db.webhookSends.bulkDelete(done.filter((s) => { const n = (per.get(s.hookId) ?? 0) + 1; per.set(s.hookId, n); return n > KEEP_EACH || s.createdAt < old; }).map((s) => s.id));
    return sent;
  } finally { busy = false; }
}

export function startWebhooks(everyMs = 60_000): () => void {
  const run = () => { runWebhooks().catch(() => {}); };
  const first = setTimeout(run, 12_000), timer = setInterval(run, everyMs);
  return () => { clearTimeout(first); clearInterval(timer); };
}
