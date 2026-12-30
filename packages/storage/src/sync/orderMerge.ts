// packages/storage/src/sync/orderMerge.ts
//
// One person sends an order while somebody else is still picking it. They aren't
// disagreeing: the goods have gone, and the stock count already says so. Before this,
// whichever change was shared last showed, so a sent order went back to Picked and
// could be sent again. Found on two Microsoft accounts on 30 December 2026.
// A pure function, and the result is the same on every device whatever order the
// versions come in.

import { stable } from './tableBridge';

type Data = Record<string, any>;
/** What picking, packing and sending change. Anything else that differs is for a person to look at. */
const SENDING = new Set(['status', 'items', 'carrier', 'trackingCode', 'shippingCost', 'destination', 'dispatchedAt', 'updatedAt']);
const lines = (d: Data): Data[] => (Array.isArray(d.items) ? d.items : []);
/** The order itself: what was asked for, and by whom. */
const asked = (d: Data) => stable([Object.fromEntries(Object.entries(d).filter(([k, v]) => !SENDING.has(k) && v !== undefined)), lines(d).map((l) => [l.id, l.sku ?? null, l.name ?? null, l.quantity ?? null])]);

/** The order as it was sent, or null if nobody has sent it or a person needs to decide. */
export function mergeOrder(versions: { deleted: boolean; data: Data }[]): Data | null {
  if (versions.some((v) => v.deleted || v.data.status === 'Cancelled')) return null;
  const all = versions.map((v) => v.data), sent = all.filter((d) => d.status === 'Dispatched');
  if (!sent.length || all.some((d) => asked(d) !== asked(all[0]))) return null;
  // Sent by two people at once: the same goods, once. The first counts, unless they say different things about it.
  const about = (d: Data) => stable([lines(d), d.carrier || '', d.trackingCode || '', Number(d.shippingCost) || 0, d.destination || '']);
  if (sent.some((d) => about(d) !== about(sent[0]))) return null;
  return [...sent].sort((a, b) => `${a.dispatchedAt} ${stable(a)}`.localeCompare(`${b.dispatchedAt} ${stable(b)}`))[0];
}
