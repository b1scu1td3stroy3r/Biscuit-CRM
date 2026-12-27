// packages/storage/src/portalContracts.ts
//
// A contract as the customer portal shows it. The design is in
// docs/contract-signing.md. Rules only: asking and confirming are in
// portalSigning.ts.

import { Contract, contractPrint, facts } from './contracts';
import { cleanPortalContract, MAX_CONTRACT, type PortalContract } from './portalPage';

/** How long a customer can still see one they've signed, or one that ran out. */
export const KEEP_SIGNED = 30 * 86_400_000;
export const MAX_WAITING = 3;

/** Whether this can be in the portal at all: someone asked for it, for a customer, and it's shared with the team. */
export const waiting = (c: Contract) => c.side === 'customer' && c.contactId != null && !c.onlyHere && c.status === 'locked' && !!c.final && !!c.ask && !c.theirs;
const recent = (c: Contract, now: number) => c.side === 'customer' && c.contactId != null && !c.onlyHere && !!c.final && !!c.theirs?.portal && now - Date.parse(c.theirs.portal.confirmedAt) < KEEP_SIGNED;

/** What the customer sees, or null if any part of it couldn't be shown exactly as it's written. Never a shortened one. */
export async function toPortal(c: Contract, now: number): Promise<PortalContract | null> {
  const asked = waiting(c);
  if (asked ? now - Date.parse(c.ask!.by) > KEEP_SIGNED : !recent(c, now)) return null;
  const all: PortalContract = {
    id: c.id, title: c.title, version: c.version, ours: c.ourName ?? '', party: c.partyName, text: c.final!, facts: facts(c), print: await contractPrint(c), ref: '',
    who: asked ? c.ask!.who : c.theirs!.name, by: asked ? c.ask!.by : '', asked: asked ? c.ask!.at : '', code: asked && !!c.ask!.code,
    oursSigned: c.ours ? { name: c.ours.name, at: Date.parse(c.ours.at) } : null, signed: asked ? null : { name: c.theirs!.name, at: Date.parse(c.theirs!.at) },
  };
  const clean = cleanPortalContract(all);
  return clean && JSON.stringify(clean) === JSON.stringify(all) ? all : null;
}
export { MAX_CONTRACT };
