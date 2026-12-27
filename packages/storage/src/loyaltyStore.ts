// packages/storage/src/loyaltyStore.ts
//
// Turns a reward someone has earned into a code of their own.

import { db } from './db';
import type { CreditNote } from './creditNotes';
import { addDays } from './invoicing';
import { loadStructure } from './approvals';
import { standing } from './loyalty';
import { cleanRule, PriceRule } from './pricing';

/** No letters or numbers that look alike when read out. */
const LETTERS = 'ACDEFGHJKMNPQRTUVWXY34679';
const random = (n: number) => { let s = ''; while (s.length < n) for (const b of globalThis.crypto.getRandomValues(new Uint8Array(n * 2))) if (b < 250 && s.length < n) s += LETTERS[b % LETTERS.length]; return s; };

export async function giveLoyaltyReward(contactId: number, by: string, today: string): Promise<PriceRule> {
  return db.transaction('rw', [db.contacts, db.invoices, db.table('creditNotes'), db.priceRules, db.settings, db.auditLogs], async () => {
    const [c, invoices, credits, rules, s] = await Promise.all([db.contacts.get(contactId), db.invoices.toArray(), db.table('creditNotes').toArray() as Promise<CreditNote[]>, db.priceRules.toArray(), loadStructure()]);
    if (!c || !s.loyalty) throw new Error('There’s no loyalty scheme set up.');
    const now = standing(c, invoices, credits, rules.flatMap((r) => cleanRule(r) ?? []), s.loyalty);
    if (!now.due) throw new Error('They haven’t earned another one yet.');
    const at = new Date().toISOString();
    const rule: PriceRule = {
      // The same reward has the same ID on every computer, so two people giving it at once give one.
      // Not by account number alone: older imports could give two customers the same one.
      id: `reward-${(c as { syncId?: string }).syncId ?? `${c.accountNumber}-${c.id}`}-${s.loyalty.since}-${now.rewards.length + 1}`,
      name: 'Loyalty reward', what: { kind: 'all' }, contactIds: [], breaks: [{ from: 1, kind: 'off', amount: s.loyalty.off }],
      code: `THANKS-${random(6)}`, codeFor: contactId, limit: 1, reward: true, ends: addDays(today, s.loyalty.days), createdAt: at, updatedAt: at,
    };
    await db.priceRules.add(rule);
    await db.auditLogs.add({ timestamp: at, actor: by || 'Someone', action: 'LOYALTY', entityId: `Contact_${c.id}`, details: `${c.name} [${c.accountNumber}]: given ${rule.code}, ${s.loyalty.off}% off until ${rule.ends}` });
    return rule;
  });
}
