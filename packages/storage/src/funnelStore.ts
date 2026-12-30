// packages/storage/src/funnelStore.ts
//
// Biscuit's side of funnels: putting them live, and where people drop out.

import { db } from './db';
import { newRecordId } from './contract/ids';
import { cleanFunnel, Funnel, FunnelStep, OUT, STEP_KEY } from './funnels';
import { belongsTo, Invoice } from './invoicing';
import type { Contact } from './db';
import { moneyPaid } from './marketing';
import { ENOUGH_OPENINGS } from './marketingFigures';
import { loadRelaySettings } from './relayClient';
import { cleanFrom, Visits } from './visits';
import { askRelay, Enquiry, relayBase } from './webFormStore';
import { FORM_ID } from './webForms';
import { isSample } from './workspace';

const OLD_RELAY = 'Your relay is an older version without funnels. Deploy it again, then publish.';
const newKey = () => crypto.randomUUID().replace(/-/g, '').slice(0, 10);

export const newStep = (kind: FunnelStep['kind']): FunnelStep => {
  const words = { key: newKey(), title: '', words: '', points: [] };
  return kind === 'form' ? { key: newKey(), kind, formId: '' } : kind === 'link' ? { ...words, kind, title: 'One last thing', button: 'Continue', url: '' } : { ...words, kind, button: 'Next' };
};
export function newFunnel(business: string, now = new Date().toISOString()): Funnel {
  return { id: newRecordId(), name: 'My offer', business, colour: '#1f2937', createdAt: now, updatedAt: now, steps: [
    { ...newStep('page'), button: 'Get started' } as FunnelStep,
    newStep('form'),
    { ...newStep('page'), title: 'What happens next', words: 'We’ll be in touch within one working day.' } as FunnelStep,
  ] };
}

export function funnelProblems(f: Funnel): string[] {
  const { problems } = cleanFunnel(f);
  return f.name.trim() ? problems : ['Give the funnel a name, for you.', ...problems];
}

export async function publishFunnel(f: Funnel, fetchImpl: typeof fetch = fetch, now = new Date().toISOString()): Promise<Funnel> {
  const problems = funnelProblems(f);
  if (problems.length) throw new Error(problems.join(' '));
  const s = loadRelaySettings();
  if (!s) throw new Error('Connect your relay first.');
  if (isSample()) throw new Error('This is the sample business, so nothing goes live from here.');
  const { funnel } = cleanFunnel(f);
  await askRelay(s, `/funnels/${f.id}`, { method: 'PUT', body: JSON.stringify(funnel) }, fetchImpl, OLD_RELAY);
  const saved: Funnel = { ...f, ...funnel, name: f.name.trim(), url: `${relayBase(s)}/go/${f.id}`, publishedAt: now, updatedAt: now };
  await db.funnels.put(saved);
  return saved;
}
export async function takeDownFunnel(id: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const s = loadRelaySettings();
  if (!s) throw new Error('Connect the relay this funnel is on first.');
  await askRelay(s, `/funnels/${id}`, { method: 'DELETE' }, fetchImpl, OLD_RELAY);
  await db.funnels.update(id, { url: undefined, publishedAt: undefined, updatedAt: new Date().toISOString() });
}

/** How often each page was opened, from the relay. `form` is "<funnel>.<page>". */
export async function loadFunnelVisits(fetchImpl: typeof fetch = fetch): Promise<Visits[]> {
  const s = loadRelaySettings();
  if (!s) throw new Error('Connect your relay first.');
  const told = await askRelay(s, '/visits', { method: 'GET' }, fetchImpl, OLD_RELAY);
  return (Array.isArray(told?.visits) ? told.visits : []).filter((v: any) => {
    const [id, key, more] = String(v?.form).split('.');
    return FORM_ID.test(id) && STEP_KEY.test(key || '') && more === undefined && /^\d{4}-\d{2}-\d{2}$/.test(String(v.day)) && v.from && typeof v.from === 'object';
  }).map((v: any) => ({ form: v.form, day: v.day, from: Object.fromEntries(Object.entries(v.from).filter(([k, n]) => cleanFrom(k) && Number.isSafeInteger(n) && (n as number) > 0)) as Record<string, number> }));
}

export interface StepFigure { key: string; opened: number; /** Of those, how many reached the next page, out of 100. Null until there are enough. */ wentOn: number | null; enquiries?: number }
export interface FunnelFigures {
  steps: StepFigure[];
  /** Pressed the button on a last page that leaves. Null if there isn't one. */
  out: number | null;
  enquiries: number;
  bought: number;
  paid: number;
  /** The page that loses the biggest share. */
  worst: string | null;
}

/**
 * How a funnel is doing. Openings aren't people, so a share is of openings and
 * never goes over 100. `since` is a UK date, or null for all time.
 */
export function funnelFigures(f: Pick<Funnel, 'id' | 'steps'>, r: { visits: Visits[]; enquiries: Enquiry[]; contacts: Contact[]; invoices: Invoice[] }, since: string | null): FunnelFigures {
  const opened = (key: string) => r.visits.filter((v) => v.form === `${f.id}.${key}` && (!since || v.day >= since)).reduce((a, v) => a + Object.values(v.from).reduce((x, n) => x + n, 0), 0);
  const mine = r.enquiries.filter((e) => e.funnel === f.id && e.status !== 'spam' && (!since || e.receivedAt.slice(0, 10) >= since));
  const last = f.steps[f.steps.length - 1], out = last?.kind === 'link' ? opened(OUT) : null, counts = f.steps.map((s) => opened(s.key));
  const steps = f.steps.map((s, i): StepFigure => {
    const enquiries = s.kind === 'form' ? mine.filter((e) => e.formId === s.formId).length : undefined;
    const next = i < f.steps.length - 1 ? counts[i + 1] : s.kind === 'form' ? enquiries! : out;
    return { key: s.key, opened: counts[i], wentOn: next === null || counts[i] < ENOUGH_OPENINGS ? null : Math.min(100, Math.round((next / counts[i]) * 100)), ...(enquiries === undefined ? {} : { enquiries }) };
  });
  const worst = steps.filter((s) => s.wentOn !== null && s.wentOn < 100).sort((a, b) => a.wentOn! - b.wentOn!)[0]?.key ?? null;

  // What people have been invoiced for since they first came through it, so an old customer's past doesn't count.
  const first = new Map<number, string>();
  for (const e of mine) if (e.contactId !== undefined && e.receivedAt < (first.get(e.contactId) ?? '~')) first.set(e.contactId, e.receivedAt);
  let bought = 0, paid = 0;
  for (const c of r.contacts) {
    const from = c.isDeleted ? undefined : first.get(c.id!)?.slice(0, 10);
    if (!from) continue;
    const theirs = r.invoices.filter((i) => i.status !== 'draft' && i.status !== 'void' && (i.issueDate || '') >= from && belongsTo(i, c));
    if (theirs.length) bought++;
    paid += theirs.reduce((a, i) => a + moneyPaid(i), 0);
  }
  return { steps, out, enquiries: mine.length, bought, paid: Math.round(paid * 100) / 100, worst };
}
