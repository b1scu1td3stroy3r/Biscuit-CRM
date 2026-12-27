// What the extension keeps, and the few Chrome calls it makes.

import { cleanAction, cleanList, QuickAction, QuickList, Values } from '../packages/storage/src/quickActions';

export interface Carried { name: string; facts: Values }
export interface Kept { actions: QuickAction[]; lists: QuickList[]; me: Values; customer: Carried | null }

/* eslint-disable @typescript-eslint/no-explicit-any */
export const chromeApi = (globalThis as any).chrome;

const isValue = (v: any): boolean => ['string', 'number', 'boolean'].includes(typeof v) || (!!v && typeof v === 'object' && ((typeof v.money === 'number' && typeof v.currency === 'string') || typeof v.day === 'string'));
const values = (x: any): Values => Object.fromEntries(Object.entries(x && typeof x === 'object' ? x : {}).filter(([k, v]) => /^[a-z][a-z0-9_]{0,40}$/.test(k) && isValue(v))) as Values;
/** What came from the Biscuit page, checked like anything from another computer. */
export function cleanKept(x: any): Kept {
  const facts = values(x?.customer?.facts);
  return {
    actions: (Array.isArray(x?.actions) ? x.actions : []).slice(0, 1000).flatMap((a: unknown) => cleanAction(a) ?? []),
    lists: (Array.isArray(x?.lists) ? x.lists : []).slice(0, 200).flatMap((l: unknown) => cleanList(l) ?? []),
    me: values(x?.me),
    customer: Object.keys(facts).length ? { name: String(x.customer.name).slice(0, 200), facts } : null,
  };
}

/** The customer is only kept in memory, so it goes when the browser closes. */
export async function read(): Promise<Kept> {
  const [a, b] = await Promise.all([chromeApi.storage.local.get('kept'), chromeApi.storage.session.get('customer')]);
  const k = cleanKept({ ...a.kept, customer: b.customer });
  return { ...k, me: { ...k.me, today: { day: new Date().toLocaleDateString('sv-SE') } } };
}
export async function keep(k: Kept): Promise<void> {
  await chromeApi.storage.local.set({ kept: { actions: k.actions, lists: k.lists, me: k.me } });
  await (k.customer ? chromeApi.storage.session.set({ customer: k.customer }) : chromeApi.storage.session.remove('customer'));
}
