// packages/storage/src/sync/customerMerge.ts
//
// Two people changing different details of one customer aren't disagreeing, so
// both changes are kept. That needs the customer as it was before either of
// them (SyncEngine.before): without it, an old value can't be told from a new
// one. A pure function, and the result is the same on every device whatever
// order the versions come in.

import { stable } from './tableBridge';

type Data = Record<string, unknown>;

/**
 * Details that only make sense together. Consent is for one email address, and a
 * stage goes with the steps done to reach it. Whoever let them order did it
 * knowing where orders would go. If two people change different
 * parts of the same set, a person still chooses.
 */
const TOGETHER = [
  ['email', 'marketingConsent', 'consentSource', 'consentAt', 'mailchimpStatus'],
  ['accountManager', 'ownerId', 'secondaryAssigneeIds', 'sharedOut'],
  ['stage', 'stepsDone', 'stepsFrom', 'saidYesAt'],
  ['company', 'crn', 'companyHouseStatus', 'companyVerifiedAt', 'companyFacts', 'creditHold', 'creditHoldReason', 'upfrontOnly'],
  ['invoiceStatus', 'invoiceNumber', 'invoiceDate', 'paymentMethod'],
  ['leadSource', 'leadCampaignId'],
  ['shippingAddress', 'addressChangedOn', 'ordering'],
  ['referredById', 'referredBy', 'referralReward'],
];

const empty = (v: unknown) => v === undefined || v === null || v === '';
const same = (a: unknown, b: unknown) => (empty(a) && empty(b)) || stable(a) === stable(b);
const isMap = (v: unknown): v is Data => !!v && typeof v === 'object' && !Array.isArray(v);
const keysOf = (...all: Data[]) => [...new Set(all.flatMap((d) => Object.keys(d)))].sort();

/** Each set of keys comes from whoever changed it. Null if two people changed the same set to different things. */
function take(before: Data, versions: Data[], sets: string[][]): Data | null {
  const out: Data = {};
  for (const set of sets) {
    const changed = versions.filter((v) => set.some((k) => !same(v[k], before[k])));
    if (changed.some((v) => set.some((k) => !same(v[k], changed[0][k])))) return null;
    const from = changed[0] ?? before;
    for (const k of set) if (!empty(from[k])) out[k] = from[k];
  }
  return out;
}

/** The customer with everyone's changes, or null if a person needs to decide. */
export function mergeCustomer(before: Data | null, versions: { deleted: boolean; data: Data }[]): Data | null {
  if (!before || versions.some((v) => v.deleted)) return null;
  const all = versions.map((v) => v.data);
  // The business's own fields are separate details, each settled on its own.
  const own = (d: Data) => (isMap(d.customFields) ? d.customFields : {});
  const fields = take(own(before), all.map(own), keysOf(own(before), ...all.map(own)).map((k) => [k]));
  const alone = keysOf(before, ...all).filter((k) => k !== 'updatedAt' && k !== 'customFields' && !TOGETHER.some((t) => t.includes(k)));
  const rest = take(before, all, [...TOGETHER, ...alone.map((k) => [k])]);
  if (!fields || !rest) return null;
  const at = all.map((d) => d.updatedAt).filter((x): x is string => typeof x === 'string').sort().pop();
  return { ...rest, ...(Object.keys(fields).length ? { customFields: fields } : {}), ...(at ? { updatedAt: at } : {}) };
}
