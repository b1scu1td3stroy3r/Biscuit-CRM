// packages/storage/src/outsideChat.ts
//
// Channels shared with one customer or supplier. Here they're open channels
// like any other, so the whole team can see them. The other side never comes
// near the team's shared folder: Biscuit puts a copy of the conversation on
// their own page in the portal (portalClient.ts), and brings back what they
// write (portalReplies.ts).
//
// Everything said in one of these channels goes to them. So nothing gets in by
// accident: automations, bots, calls and documents aren't allowed, and a linked
// record is only named to them if it's already on their page.

import { dayHere } from './country';
import { db } from './db';
import { newRecordId } from './contract/ids';
import { cleanChannel, cleanSaid, cleanStored, ChatChannel, isOutsider, OUTSIDER } from './messages';
import { refTo } from './workBoardStore';
import type { EmployeeProfile } from './db';
import type { PortalPurchase } from './portalPage';

/** A customer by their number here, or a supplier by their ID. */
export type Who = number | string;
export interface Party { who: Who; kind: 'customer' | 'supplier'; name: string; person: string; email: string; ids: string[] }

export async function partyFor(who: Who): Promise<Party | null> {
  if (typeof who === 'number') {
    const c: any = await db.contacts.get(who);
    if (!c || c.isDeleted) return null;
    return { who, kind: 'customer', name: c.company || c.name, person: c.name || '', email: String(c.email || '').trim(), ids: [c.syncId, ...(Array.isArray(c.syncAliases) ? c.syncAliases : [])].filter((x) => typeof x === 'string' && x) };
  }
  const v: any = await db.table('procurementVendors').get(who);
  return !v || v.isDeleted ? null : { who, kind: 'supplier', name: String(v.name || ''), person: String(v.contact || ''), email: String(v.email || '').trim(), ids: [v.id] };
}
const channels = async () => (await db.chatChannels.toArray()).map(cleanChannel).filter((c): c is ChatChannel & { outside: NonNullable<ChatChannel['outside']> } => !!c?.outside);
/** The channel shared with someone, open one first. */
export async function channelWith(p: Party): Promise<ChatChannel | null> {
  const mine = (await channels()).filter((c) => c.outside.kind === p.kind && p.ids.includes(c.outside.id)).sort((a, b) => Number(!!a.closed) - Number(!!b.closed) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  return mine[0] ?? null;
}
/** Who's on the other side of a channel. */
export async function partyOf(channelId: string): Promise<Party | null> {
  const c = cleanChannel(await db.chatChannels.get(channelId));
  if (!c?.outside) return null;
  if (c.outside.kind === 'supplier') return partyFor(c.outside.id);
  const row: any = (await db.contacts.toArray()).find((x: any) => !x.isDeleted && (x.syncId === c.outside!.id || (Array.isArray(x.syncAliases) && x.syncAliases.includes(c.outside!.id))));
  return row ? partyFor(row.id) : null;
}

/** Opens the channel with a customer or supplier, making it the first time. */
export async function openOutside(me: EmployeeProfile, who: Who): Promise<string> {
  if (me.id == null) throw new Error('Add yourself to the team list first.');
  if (typeof who === 'number') { const c: any = await db.contacts.get(who); if (c && !c.syncId) await db.contacts.update(who, { syncId: newRecordId() } as any); }
  const p = await partyFor(who), by = await refTo('person', me.id);
  if (!p) throw new Error('They’re not in your records any more.');
  return db.transaction('rw', db.chatChannels, db.contacts, db.table('procurementVendors'), async () => {
    const had = await channelWith(p);
    if (had) { if (had.closed) await db.chatChannels.update(had.id, { closed: undefined }); return had.id; }
    // The same on every computer, so two colleagues starting one at once make one.
    const id = `out-${p.ids[0]}`.slice(0, 80);
    await db.chatChannels.put({ id, name: p.name.slice(0, 80) || 'Customer', createdBy: by, createdAt: new Date().toISOString(), outside: { kind: p.kind, id: p.ids[0], name: p.name.slice(0, 200) }, syncId: id } as any);
    return id;
  });
}

/** What was said, for their page: the newest 100. Null when there's no open channel. Linked records go as they are, for buildCopy to pick from. */
export interface RawTalk { at: number; who: string; us: boolean; text: string; links: { kind: string; id: string }[]; files: { id: string; name: string; type: string; size: number; key: string }[] }
export async function talkWith(p: Party): Promise<RawTalk[] | null> {
  const c = await channelWith(p);
  if (!c || c.closed) return null;
  const rows = (await db.chatMessages.where('channelId').equals(c.id).toArray()).map(cleanStored).filter((m) => !!m && !m.kid).sort((a, b) => a!.at.localeCompare(b!.at) || a!.id.localeCompare(b!.id)).slice(-100);
  return rows.flatMap((m) => {
    const s = cleanSaid(m);
    return s && !s.replyTo && !s.call && !s.doc ? [{ at: Date.parse(m!.at), who: s.by.name, us: !isOutsider(s.by), text: s.text, links: (s.links ?? []).map((l) => ({ kind: l.kind, id: l.id })), files: s.files ?? [] }] : [];
  });
}

/** Orders a supplier has been sent. They're kept by the supplier's name, so two with the same one get none. */
export async function purchasesFor(p: Party): Promise<PortalPurchase[]> {
  const same = (await db.table('procurementVendors').toArray()).filter((v: any) => !v.isDeleted && String(v.name).trim().toLowerCase() === p.name.trim().toLowerCase());
  if (same.length !== 1) return [];
  const STATUS = { Sent: 'sent', 'Part received': 'part', Received: 'received' } as const;
  return (await db.table('purchaseOrders').toArray()).filter((o: any) => !o.isDeleted && String(o.vendorName).trim().toLowerCase() === p.name.trim().toLowerCase() && Object.hasOwn(STATUS, o.status))
    .sort((a: any, b: any) => String(b.createdAt).localeCompare(String(a.createdAt)))
    // The same words as the order that's emailed: what Biscuit noted for itself is left out.
    .map((o: any) => ({ number: o.poNumber, placed: Number.isFinite(Date.parse(o.createdAt)) ? dayHere(o.createdAt) : '', what: o.item, notes: o.description && !String(o.description).startsWith('Fulfilled from Quote') && o.description !== `${o.quantity}x ${o.item}` ? o.description : '', qty: Number(o.quantity) || 0, each: Number(o.unitPrice) || 0, total: Number(o.amount) || 0, status: STATUS[o.status as keyof typeof STATUS] }));
}

/** Conversations where they had the last word, for the inbox. */
export interface Waiting { room: string; name: string; contactId?: number; at: string; text: string; answered: boolean }
export async function outsideTalks(): Promise<Waiting[]> {
  const out: Waiting[] = [];
  for (const c of await channels()) {
    if (c.closed) continue;
    const said = (await db.chatMessages.where('channelId').equals(c.id).toArray()).map((m) => ({ m, s: cleanSaid(cleanStored(m)) })).filter((x) => x.s).sort((a, b) => a.m.at.localeCompare(b.m.at) || a.m.id.localeCompare(b.m.id));
    const theirs = said.filter((x) => isOutsider(x.s!.by)).at(-1);
    if (!theirs) continue;
    const p = await partyOf(c.id);
    out.push({ room: c.id, name: p?.name || c.name, contactId: typeof p?.who === 'number' ? p.who : undefined, at: theirs.m.at, text: theirs.s!.text || (theirs.s!.files?.length ? `Sent ${theirs.s!.files![0].name}` : ''), answered: said.at(-1) !== theirs });
  }
  return out;
}
export const outsiderRef = (p: Party) => ({ id: `${OUTSIDER}${p.ids[0]}`.slice(0, 80), name: p.name.slice(0, 200) });
