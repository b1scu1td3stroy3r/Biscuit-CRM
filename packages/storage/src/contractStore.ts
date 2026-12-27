// packages/storage/src/contractStore.ts
//
// Saving contracts (contracts.ts has the rules). Everything that happens to one
// is written to its history, in a table of its own, so two people adding to it
// don't clash.

import { db } from './db';
import { newRecordId } from './contract/ids';
import { ukDate } from './invoicing';
import { receiptKind } from './expenses';
import { Clause, Contract, ContractLog, earliestEnd, fill, lockProblem, lostLetters, sealFor, Signature, Terms, termsProblem } from './contracts';

const now = () => new Date().toISOString();
const tidy = (t: Terms): Terms => ({ ...t, title: t.title.replace(/\s+/g, ' ').trim(), partyName: t.partyName.replace(/\s+/g, ' ').trim(), partyEmail: t.partyEmail?.trim() || undefined,
  // What someone on your team is paid and agrees to never goes to everyone else.
  onlyHere: t.side === 'staff' || t.onlyHere || undefined });

const entry = (c: Pick<Contract, 'id' | 'onlyHere'>, by: string, what: string, extra: Partial<ContractLog> = {}): ContractLog => ({ id: newRecordId(), contractId: c.id, at: now(), by: by || 'Someone', what, onlyHere: c.onlyHere, ...extra });

/** Changes one contract, with its history, all or nothing. */
export async function change(id: string, by: string, from: Contract['status'][], refuse: string, make: (c: Contract) => { next: Contract; what: string; extra?: Partial<ContractLog> }): Promise<Contract> {
  return db.transaction('rw', db.contracts, db.contractLog, async () => {
    const c = await db.contracts.get(id);
    if (!c) throw new Error('That contract no longer exists.');
    if (!from.includes(c.status)) throw new Error(refuse);
    const { next, what, extra } = make(c);
    const row = { ...next, updatedAt: now() };
    await db.contracts.put(row);
    await db.contractLog.put(entry(row, by, what, extra));
    return row;
  });
}

export async function saveContract(terms: Terms, by: string, id?: string): Promise<Contract> {
  const t = tidy(terms), problem = termsProblem(t);
  if (problem) throw new Error(problem);
  if (!id) {
    const c: Contract = { ...t, id: newRecordId(), status: 'draft', version: 0, createdAt: now(), updatedAt: now() };
    await db.transaction('rw', db.contracts, db.contractLog, async () => { await db.contracts.put(c); await db.contractLog.put(entry(c, by, 'Started')); });
    return c;
  }
  return db.transaction('rw', db.contracts, db.contractLog, async () => {
    const was = await db.contracts.get(id);
    if (!was) throw new Error('That contract no longer exists.');
    if (was.status !== 'draft') throw new Error('It’s locked. Unlock it to make changes.');
    if (t.onlyHere && !was.onlyHere && (was as any).syncId) throw new Error('It’s already been shared with your team, so it can’t be kept on this computer now. Copy it and keep the copy here instead.');
    const row: Contract = { ...was, ...t, updatedAt: now() };
    await db.contracts.put(row);
    // Its history is shared, or kept here, along with it.
    if (!!was.onlyHere !== !!t.onlyHere) await db.contractLog.where('contractId').equals(id).modify({ onlyHere: t.onlyHere });
    return row;
  });
}

/** Fixes the words, ready to send and sign. */
export const lockContract = (id: string, us: string, by: string) => change(id, by, ['draft'], 'It’s already locked.', (c) => {
  const problem = lockProblem(c, us);
  if (problem) throw new Error(problem);
  const version = c.version + 1, final = fill(c.text, c, us);
  return { next: { ...c, status: 'locked', version, final, ourName: us.trim(), ours: undefined, theirs: undefined, ask: undefined }, what: `Locked version ${version}`, extra: { id: `${c.id}-v${version}`, version, text: final } };
});

/** Back to a draft. Anyone who had signed agreed to the old words, so their signature goes. */
export const unlockContract = (id: string, by: string) => change(id, by, ['locked'], 'Only a contract that’s waiting to be signed can be unlocked.', (c) => ({
  next: { ...c, status: 'draft', final: undefined, ourName: undefined, ours: undefined, theirs: undefined, ask: undefined },
  what: `Unlocked to change it${c.ours || c.theirs ? `. Signature removed: ${[c.ours?.name, c.theirs?.name].filter(Boolean).join(', ')}` : ''}`,
}));

/** Signs on this screen. It's agreed once both sides have. */
export async function signContract(id: string, who: 'ours' | 'theirs', name: string, data: string, by: string, today: string): Promise<Contract> {
  const signer = name.replace(/\s+/g, ' ').trim();
  if (!signer) throw new Error('Add the name of the person signing.');
  const lost = lostLetters(signer);
  if (lost.length) throw new Error(`The PDF can’t show ${lost.join(' ')} in a typed name. Use the closest letters; the signature itself is kept as it’s drawn.`);
  if (receiptKind(data) !== 'image') throw new Error('Sign in the box first.');
  const c = await db.contracts.get(id);
  if (!c || c.status !== 'locked') throw new Error('It isn’t ready to sign.');
  const s = { name: signer, at: now(), data }, signature: Signature = { ...s, seal: await sealFor(c, who, s) };
  return change(id, by, ['locked'], 'It isn’t ready to sign.', (fresh) => {
    if (fresh.updatedAt !== c.updatedAt) throw new Error('It changed while you were signing. Read it again, then sign.');
    if (fresh[who]) throw new Error('That side has already signed.');
    const next: Contract = { ...fresh, [who]: signature };
    if (next.ours && next.theirs) Object.assign(next, { status: 'signed', signedOn: today });
    return { next, what: `${signer} signed for ${who === 'ours' ? fresh.ourName : fresh.partyName}${next.status === 'signed' ? '. Both sides have signed' : ''}` };
  });
}

/** Signed on paper or in another app: keep the signed copy. Works from a draft too, for contracts you already have. */
export async function attachSigned(id: string, p: { name: string; data: string; signedOn: string }, by: string, today: string): Promise<Contract> {
  if (!receiptKind(p.data)) throw new Error('Choose a photo, or a PDF under 1.5 MB.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.signedOn) || p.signedOn > today) throw new Error('Choose the day it was signed.');
  return change(id, by, ['draft', 'locked'], 'It’s already signed.', (c) => ({ next: { ...c, status: 'signed', signedOn: p.signedOn }, what: `Added the signed copy, signed ${ukDate(p.signedOn)}`, extra: { name: p.name.slice(0, 120), data: p.data } }));
}

export const giveNotice = (id: string, p: { on: string; by: 'us' | 'them'; lastDay?: string }, by: string) => change(id, by, ['signed'], 'It hasn’t been signed.', (c) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.on)) throw new Error('Choose the day notice was given.');
  const lastDay = p.lastDay || earliestEnd(c, p.on);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(lastDay) || lastDay < p.on) throw new Error('The last day is before notice was given.');
  return { next: { ...c, ending: { on: p.on, by: p.by, lastDay } }, what: `${p.by === 'us' ? 'You gave notice' : `${c.partyName} gave notice`} on ${ukDate(p.on)}. Last day ${ukDate(lastDay)}` };
});
export const withdrawNotice = (id: string, by: string) => change(id, by, ['signed'], 'It hasn’t been signed.', (c) => ({ next: { ...c, ending: undefined }, what: 'Notice withdrawn' }));

/** A new draft from an old one: a renewal on new terms, or the same contract for someone else. */
export async function copyContract(id: string, by: string): Promise<Contract> {
  const c = await db.contracts.get(id);
  if (!c) throw new Error('That contract no longer exists.');
  const { title, side, contactId, vendorId, partyName, partyEmail, text, value, per, noticeDays, onlyHere } = c;
  // Its dates, and so whether it renews, are for the person to set.
  return saveContract({ title: `${title} (copy)`, side, contactId, vendorId, partyName, partyEmail, text, value, per, noticeDays, onlyHere }, by);
}

/** Only one that was never locked. Anything a customer may have seen is kept. */
export async function deleteContract(id: string): Promise<void> {
  await db.transaction('rw', db.contracts, db.contractLog, async () => {
    const c = await db.contracts.get(id);
    if (!c) return;
    if (c.version || c.status !== 'draft') throw new Error('It’s been locked or signed before, so it’s kept as a record.');
    await db.contractLog.where('contractId').equals(id).delete();
    await db.contracts.delete(id);
  });
}

export async function saveClause(c: Pick<Clause, 'title' | 'text'>, id?: string): Promise<Clause> {
  if (!c.title.trim() || !c.text.trim()) throw new Error('A clause needs a name and some words.');
  const row = { id: id ?? newRecordId(), title: c.title.trim(), text: c.text.trim(), updatedAt: now() };
  await db.contractClauses.put({ ...(id ? await db.contractClauses.get(id) : {}), ...row });
  return row;
}
