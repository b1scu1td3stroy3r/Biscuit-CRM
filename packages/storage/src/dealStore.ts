// packages/storage/src/dealStore.ts
//
// Saves deals (deals.ts). Every change adds a line to the deal's history.

import { locale } from './country';
import { loadStructure } from './approvals';
import { LOST_WHY, LostWhy, tidyName } from './competitors';
import { newRecordId } from './contract/ids';
import { db } from './db';
import { cleanDeal, Deal, DealInput, dealProblem } from './deals';
import type { Pipeline } from './pipelines';
import { home } from './homeCurrency';

const now = () => new Date().toISOString();
const pipelines = async (): Promise<Pipeline[]> => (await loadStructure()).pipelines ?? [];
const where = (all: Pipeline[], d: Pick<Deal, 'pipelineId' | 'stageId'>) => { const p = all.find((x) => x.id === d.pipelineId); return { pipeline: p?.name.trim() ?? 'a pipeline that’s gone', stage: p?.stages.find((s) => s.id === d.stageId)?.name.trim() ?? 'a stage that’s gone' }; };
const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home() });
const MAX_HISTORY = 100;

export async function listDeals(): Promise<Deal[]> { return (await db.deals.toArray()).flatMap((d) => cleanDeal(d) ?? []); }

const tidy = (d: DealInput) => ({ pipelineId: d.pipelineId, stageId: d.stageId, contactId: d.contactId, title: d.title.trim().slice(0, 120), value: Math.round(d.value * 100) / 100, owner: d.owner.trim(), expected: d.expected || undefined, next: d.next?.trim().slice(0, 500) || undefined });
async function check(d: DealInput, all: Pipeline[]) {
  const problem = dealProblem(d, all);
  if (problem) throw new Error(problem);
}

export async function addDeal(d: DealInput, by: string): Promise<Deal> {
  const all = await pipelines();
  await check(d, all);
  return db.transaction('rw', db.deals, db.contacts, async () => {
    const c = await db.contacts.get(d.contactId!);
    if (!c || c.isDeleted) throw new Error('That customer isn’t here any more.');
    if (d.contract && (await listDeals()).some((x) => x.contract?.id === d.contract!.id && x.contract.endsOn === d.contract!.endsOn)) throw new Error('A colleague has already added that renewal.');
    const at = now(), w = where(all, d);
    const deal: Deal = { ...tidy(d), id: newRecordId(), ...(d.contract ? { contract: d.contract } : {}), state: 'open', stageAt: at, history: [{ at, by: by || 'Someone', what: `Added to ${w.pipeline}, ${w.stage}` }], createdAt: at, createdBy: by || 'Someone', updatedAt: at };
    await db.deals.add(deal);
    return deal;
  });
}

/** `seen` is the deal's updatedAt when the person opened it, so nobody writes over a change they haven't seen. */
async function change(id: string, by: string, seen: string | null, f: (d: Deal) => { next: Partial<Deal>; what: string[] }): Promise<Deal> {
  return db.transaction('rw', db.deals, async () => {
    const d = cleanDeal(await db.deals.get(id));
    if (!d) throw new Error('That deal isn’t here any more.');
    if (seen !== null && d.updatedAt !== seen) throw new Error('Someone has just changed this deal. Close it and look again first.');
    const { next, what } = f(d);
    if (!what.length) return d;
    // Always later than what was there, so two changes in the same moment can still be told apart.
    const at = new Date(Math.max(Date.now(), (Date.parse(d.updatedAt) || 0) + 1)).toISOString();
    const out: Deal = { ...d, ...next, history: [...d.history, ...what.map((w) => ({ at, by: by || 'Someone', what: w }))].slice(-MAX_HISTORY), updatedAt: at };
    if (out.stageId !== d.stageId || out.pipelineId !== d.pipelineId) out.stageAt = at;
    await db.deals.put(out);
    return out;
  });
}

export async function editDeal(id: string, input: DealInput, by: string, seen: string): Promise<Deal> {
  const all = await pipelines(), n = tidy(input);
  await check(input, all);
  const c = await db.contacts.get(input.contactId!);
  if (!c || c.isDeleted) throw new Error('That customer isn’t here any more.');
  return change(id, by, seen, (d) => {
    const a = where(all, n);
    return { next: n, what: [
      ...(n.pipelineId !== d.pipelineId ? [`Moved to ${a.pipeline}, ${a.stage}`] : n.stageId !== d.stageId ? [`Moved to ${a.stage}`] : []),
      ...(n.value !== d.value ? [`Value changed from ${gbp(d.value)} to ${gbp(n.value)}`] : []),
      ...(n.owner !== d.owner ? [n.owner ? `Given to ${n.owner}` : 'Nobody’s looking after it now'] : []),
      ...(n.expected !== d.expected || n.title !== d.title || n.next !== d.next || n.contactId !== d.contactId ? ['Details changed'] : []),
    ] };
  });
}
export async function moveDeal(id: string, stageId: string, by: string, seen: string): Promise<Deal> {
  const all = await pipelines();
  return change(id, by, seen, (d) => {
    if (d.state !== 'open') throw new Error('It’s been settled. Open it again first.');
    const s = all.find((p) => p.id === d.pipelineId)?.stages.find((x) => x.id === stageId);
    if (!s) throw new Error('That stage isn’t there any more.');
    return { next: { stageId }, what: stageId === d.stageId ? [] : [`Moved to ${s.name.trim()}`] };
  });
}
const today = () => new Date().toLocaleDateString('sv-SE');
export const winDeal = (id: string, by: string, seen: string) => change(id, by, seen, (d) => {
  if (d.state !== 'open') throw new Error('It’s already been settled.');
  return { next: { state: 'won', closedOn: today() }, what: [`Won, ${gbp(d.value)}`] };
});
export const loseDeal = (id: string, why: LostWhy | '', to: string, by: string, seen: string) => change(id, by, seen, (d) => {
  if (d.state !== 'open') throw new Error('It’s already been settled.');
  if (!why) throw new Error('Say why it was lost.');
  return { next: { state: 'lost', closedOn: today(), lostWhy: why, lostTo: (why === 'competitor' || why === 'price') && tidyName(to) ? tidyName(to) : undefined }, what: [`Lost: ${LOST_WHY[why].toLowerCase()}`] };
});
export const reopenDeal = (id: string, by: string, seen: string) => change(id, by, seen, (d) => {
  if (d.state === 'open') throw new Error('It’s already open.');
  return { next: { state: 'open', closedOn: undefined, lostWhy: undefined, lostTo: undefined }, what: ['Opened again'] };
});
export const deleteDeal = (id: string) => db.deals.delete(id);
