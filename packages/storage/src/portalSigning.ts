// packages/storage/src/portalSigning.ts
//
// Asking a customer to sign a contract in their portal, and what happens when
// they do. The design is in docs/contract-signing.md. Nothing a customer sends
// changes a contract: a person checks it first.

import { dayHere, locale } from './country';
import { db } from './db';
import { cleanContract, Contract, lostLetters, PortalProof, sealFor, Signature } from './contracts';
import { change } from './contractStore';
import { addDays, ukDate } from './invoicing';
import { validDate } from './leave';
import { askPortal, copyFor, loadPortal, settings } from './portalClient';
import { MAX_CONTRACT, MAX_WAITING, toPortal, waiting } from './portalContracts';
import { contractRef } from './portalKeys';
import { placeHere, sayer } from './portalHtml';
import { contractHtml, pageHtml } from './portalPage';
import { PortalReply, settle } from './portalReplies';
import { newSigningCode } from './signingCode';
import { isSample } from './workspace';

export interface AskInput { who: string; by: string; code: boolean; /** It's a deed, or needs a witness. */ witness: boolean }
export const DAYS_TO_SIGN = 14, MOST_DAYS = 90;
const now = () => new Date().toISOString();
const tidy = (s: string) => s.replace(/\s+/g, ' ').trim();

/** What stops this being signed in the portal, or null. */
export function askProblem(c: Contract, a: AskInput, today: string): string | null {
  if (c.side !== 'customer' || c.contactId == null) return 'Only a contract with one of your customers can be signed in the portal.';
  if (c.onlyHere) return 'This one’s kept on this computer, so it can’t go in the portal.';
  if (c.status !== 'locked' || !c.final) return 'Lock it for signing first.';
  if (c.theirs) return 'They’ve already signed it.';
  if (a.witness) return 'The portal can’t be used for this. A deed, or anything that needs a witness, has to be signed with the witness in the room.';
  const who = tidy(a.who);
  if (who.length < 2) return 'Say who should sign it.';
  if (lostLetters(who).length) return `The PDF can’t show ${lostLetters(who).join(' ')}. Use the closest letters in their name.`;
  if (!validDate(a.by) || a.by < today) return 'Choose a day from today to sign it by.';
  if (a.by > addDays(today, MOST_DAYS)) return `Choose a day in the next ${MOST_DAYS} days.`;
  if (c.final.length > MAX_CONTRACT) return `It’s too long for the portal, which takes ${MAX_CONTRACT.toLocaleString(locale())} characters. Email the PDF instead.`;
  return null;
}
const withAsk = (c: Contract, a: AskInput, by: string, code?: string): Contract => ({ ...c, ask: { who: tidy(a.who), by: a.by, code, at: now(), askedBy: by || 'Someone' } });

/** The page they'll get for this contract, drawn by the portal's own code. */
export async function previewSigning(c: Contract, a: AskInput): Promise<string> {
  const p = await toPortal(withAsk(c, a, '', a.code ? '0000000' : undefined), Date.now());
  if (!p) throw new Error(CANT_SHOW);
  const name = (await copyFor(c.contactId!)).business.name || c.ourName || 'The business';
  const say = sayer(placeHere());
  return pageHtml(name, contractHtml({ ...p, ref: 'x' }, dayHere(), name, say, { token: '', answers: {} }).replace('<details>', '<details open>'), '', say.lang);
}
const CANT_SHOW = 'Part of this contract can’t be shown exactly as it’s written, so it can’t be signed in the portal. It may have hidden letters in it from another program. Unlock it, retype that part, and lock it again.';

/** Puts it in the customer's portal. The code comes back on the contract, to give them by phone. */
export async function askToSign(id: string, a: AskInput, by: string, fetchImpl: typeof fetch = fetch): Promise<Contract> {
  if (isSample()) throw new Error('This is the sample business, so nothing goes to the portal from here.');
  const s = settings(), c = cleanContract(await db.contracts.get(id)), today = dayHere(Date.now());
  if (!c) throw new Error('That contract no longer exists.');
  const problem = askProblem(c, a, today);
  if (problem) throw new Error(problem);
  const access = (await db.portalAccess.where('contactId').equals(c.contactId!).toArray()).filter((x) => !x.ended && x.replyTo);
  if (!access.length) throw new Error('This customer can’t open the portal yet. Give them access first, on their record.');
  const told = await askPortal(s, 'GET', `customers/${access[0].portalId}`, undefined, fetchImpl);
  if (!Array.isArray(told?.can) || !told.can.includes('sign')) throw new Error('Your portal is an older version that can’t take signatures. Deploy it again first.');
  const others = (await db.contracts.where('contactId').equals(c.contactId!).toArray()).flatMap((x) => cleanContract(x) ?? []).filter((x) => x.id !== id && waiting(x) && x.ask!.by >= today);
  if (others.length >= MAX_WAITING) throw new Error(`They already have ${MAX_WAITING} contracts waiting. Withdraw one first.`);
  const next = withAsk(c, a, by, a.code ? newSigningCode() : undefined);
  if (!(await toPortal(next, Date.now()))) throw new Error(CANT_SHOW);
  const saved = await change(id, by, ['locked'], 'Lock it for signing first.', (fresh) => {
    if (fresh.updatedAt !== c.updatedAt) throw new Error('It’s just been changed. Look at it again first.');
    return { next: { ...fresh, ask: next.ask }, what: `Asked ${next.ask!.who} to sign in their portal by ${ukDate(a.by)}${a.code ? '' : ', without a code'}` };
  });
  // The rest of their page matters too: if this doesn't fit beside it, say so now.
  const there = (await copyFor(c.contactId!)).contracts.map((x) => x.id);
  if ([saved.id, ...others.map((x) => x.id)].some((x) => !there.includes(x))) { await withdrawAsk(id, by); throw new Error('It doesn’t fit on their page beside what’s already there. Email the PDF instead.'); }
  return saved;
}
/** Takes it off their page. Anything they'd already sent is then refused. */
export const withdrawAsk = (id: string, by: string) => change(id, by, ['locked'], 'It isn’t waiting to be signed.', (c) => ({ next: { ...c, ask: undefined }, what: 'Took it out of their portal' }));

/** An email to say it's there. It never has the code in it. */
export async function askEmail(c: Contract): Promise<{ to: string; subject: string; text: string }> {
  const contact = await db.contacts.get(c.contactId!), s = settings();
  return {
    to: String(contact?.email || '').trim(), subject: `${c.title}, to read and sign`,
    text: [`Hello ${c.ask?.who.split(' ')[0] || c.partyName},`, '', `${c.title} is ready for you to read and sign on your page with us:`, '', `${s.url}/`, '', `Please sign it by ${ukDate(c.ask!.by)}.${c.ask?.code ? ' You’ll need a code, which we’ll give you by phone or in person. We’ll never email it, so if a message like this has one in it, ring us.' : ''}`, '',
      'If you’d like anything changed, you can say so there.', '', 'Kind regards,', c.ourName || ''].join('\n'),
  };
}

// ---- when they answer ----

/** The contract an answer is about, if it's still exactly what they were shown. `warn` is something to check first. */
export async function contractFor(r: PortalReply): Promise<{ contract: Contract; warn: string[] } | { problem: string }> {
  if (!r.contract || r.contactId == null || !r.portalId) return { problem: 'This answer isn’t about a contract.' };
  const c = cleanContract(await db.contracts.get(r.contract.id));
  if (!c || c.contactId !== r.contactId) return { problem: 'That contract isn’t here any more.' };
  if (c.theirs) return { problem: 'It’s already signed for them.' };
  const shown = waiting(c) ? await toPortal(c, Date.parse(r.at)) : null;
  if (!shown || (await contractRef(r.portalId, shown)) !== r.contract.ref) return { problem: 'The contract has been changed or taken back since they answered, so this isn’t an answer to it.' };
  if (dayHere(Date.parse(r.at)) > c.ask!.by) return { problem: 'They answered after the day it had to be signed by. Ask them again.' };
  if (r.kind === 'changes') return { contract: c, warn: [] };
  if (!r.name || !r.access || !r.email) return { problem: 'Part of this signature is missing. Ask them to sign again.' };
  if (c.ask!.code && r.code !== c.ask!.code) return { problem: 'The code they typed is wrong. Don’t rely on this. Ring them on a number you already have, then let them try again.' };
  const same = (s: string) => s.toLowerCase().replace(/[^\p{L}]/gu, '');
  return {
    contract: c, warn: [
      ...(same(r.name) === same(c.ask!.who) ? [] : [`You asked ${c.ask!.who} to sign, and the name typed was ${r.name}.`]),
      ...(c.ask!.code ? [] : ['No code was asked for, so anyone who can open their email could have done this.']),
    ],
  };
}

/** A person agrees that this is the customer's signature. Only then does it go on the contract. */
export async function confirmSigned(replyId: string, by: string): Promise<Contract> {
  const r = await db.portalReplies.get(replyId);
  if (!r || r.state !== 'new' || r.kind !== 'signed') throw new Error('Somebody has already dealt with this.');
  const found = await contractFor(r);
  if ('problem' in found) throw new Error(found.problem);
  const { contract: c } = found, portal: PortalProof = { ref: r.contract!.ref, access: r.access!, sentTo: r.email!, code: c.ask!.code ? 'matched' : 'none', confirmedBy: by || 'Someone', confirmedAt: now() };
  const s = { name: r.name!, at: r.at, data: '', portal }, theirs: Signature = { ...s, seal: await sealFor(c, 'theirs', s) };
  const signed = await change(c.id, by, ['locked'], 'It isn’t waiting to be signed.', (fresh) => {
    if (fresh.updatedAt !== c.updatedAt) throw new Error('It’s just been changed. Look at it again first.');
    const next: Contract = { ...fresh, theirs, ask: undefined };
    if (next.ours) Object.assign(next, { status: 'signed', signedOn: dayHere(Math.max(Date.parse(next.ours.at), Date.parse(r.at))) });
    return { next, what: `${r.name} signed for ${fresh.partyName} in the customer portal${next.ours ? '. Both sides have signed' : ''}` };
  });
  await settle(replyId, 'done', by);
  return signed;
}
/** Whether signing in the portal can be offered at all. */
export const canOffer = (c: Contract) => !!loadPortal() && c.status === 'locked' && c.side === 'customer' && c.contactId != null && !c.onlyHere && !c.theirs;
