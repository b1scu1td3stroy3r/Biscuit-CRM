// packages/storage/src/sync/ledgerSync.ts
//
// Shares the ledger and bank lines through team sync, so VAT returns and
// accounts are right whichever device recorded a sale or payment. Off until
// Finance or the MD switches it on for the whole space, because everyone who
// can open the space can then read the accounts.
//
// The switch is itself a shared record, so every device follows it. The VAT
// scheme travels with it: two devices on different schemes would count the
// same sale's VAT at different times.

import { db, JournalEntry } from '../db';
import { Invoice, invoiceTotals } from '../invoicing';
import { localDocs } from '../localDocs';
import { bankLineKey, contentOf, SOURCE, stableKey, timesUndone, undoPosting } from '../postings';
import type { SyncEngine } from './engine';
import { stable, TableSpec } from './tableBridge';
import { latestVatNumber, VAT_NUMBER } from './vatNumberSync';
import { BUSINESS_DETAILS, mergeDetails } from './businessDetailsSync';
import { BUSINESS_SETUP, latestSetup } from './businessSetupSync';

export const LEDGER_TABLES: TableSpec[] = [
  { entityType: 'journalEntry', table: 'journalEntries', key: 'auto', localOnly: ['linkedEntityId'] },
  { entityType: 'bankLine', table: 'bankLines', key: 'auto', localOnly: ['matchedJournalId'] },
];
export const LEDGER_SWITCH = 'ledgerSharing';
export const SWITCH_ID = 'ledger-sharing';
const HMRC_KEY = 'biscuit_crm_hmrc_settings';
export const VAT_SCHEME_EVENT = 'biscuit:vat-scheme';

export interface LedgerSharing { on: boolean; scheme: string; by: string; at: string }

export function ledgerSharing(engine: SyncEngine, spaceId: string): LedgerSharing | null {
  const r = engine.get(SWITCH_ID);
  return r && r.spaceId === spaceId && !r.deleted ? (r.data as unknown as LedgerSharing) : null;
}
export function setLedgerSharing(engine: SyncEngine, spaceId: string, v: LedgerSharing) {
  engine.put(spaceId, LEDGER_SWITCH, SWITCH_ID, v as unknown as Record<string, unknown>);
}

const hmrcSettings = (): Record<string, unknown> => { try { return JSON.parse(localDocs.getItem(HMRC_KEY) || '{}') || {}; } catch { return {}; } };

/**
 * Keeps the VAT scheme the same everywhere. `seen` is what this device last
 * agreed with the team: if the setting here has moved since, the person changed
 * it, so it's shared; otherwise the team's is taken. Returns the new `seen`.
 */
export function followScheme(engine: SyncEngine, spaceId: string, seen: string | undefined): string | undefined {
  const shared = ledgerSharing(engine, spaceId);
  if (!shared?.on) return undefined;
  const here = hmrcSettings().accountingScheme as string | undefined;
  if (seen && here && here !== seen && shared.scheme === seen) {
    setLedgerSharing(engine, spaceId, { ...shared, scheme: here });
    return here;
  }
  if (here !== shared.scheme) {
    localDocs.setItem(HMRC_KEY, JSON.stringify({ ...hmrcSettings(), accountingScheme: shared.scheme }));
    globalThis.dispatchEvent?.(new Event(VAT_SCHEME_EVENT));
  }
  return shared.scheme;
}

/**
 * Gives every entry and bank line an ID worked out from what it is, before
 * anything is shared or received. The same entry on two laptops (one restored
 * from the other's backup) or the same statement imported twice is then one
 * record, not two.
 */
export async function prepareLedger(): Promise<void> {
  await db.transaction('rw', db.journalEntries, db.bankLines, async () => {
    const seen = new Map<string, number>();
    const nth = (k: string) => { const n = (seen.get(k) ?? 0) + 1; seen.set(k, n); return n; };
    const entries = (await db.journalEntries.toArray()) as (JournalEntry & { syncId?: string })[];
    const taken = new Set(entries.map((e) => e.syncId).filter(Boolean));
    for (const e of entries) {
      const changes: Partial<JournalEntry> & { syncId?: string } = {};
      // Opening balances from before postings had a source: two laptops may each hold a set.
      if (!e.posting && e.reference === 'OPENING') Object.assign(changes, { source: SOURCE.opening, posting: `opening-${e.createdAt}`, line: nth(`opening ${e.createdAt}`) });
      const c = contentOf(e) as any;
      const said = JSON.stringify([c.entryDate, c.reference, c.memo, c.debitAccount, c.creditAccount, c.amount, c.createdAt]);
      const n = nth(said);
      if (!e.syncId) {
        const id = `je-${stableKey(e.posting ? `${e.posting}|${e.line}` : `${said}|${n}`)}`;
        if (!taken.has(id)) { changes.syncId = id; taken.add(id); }
      }
      if (Object.keys(changes).length) await db.journalEntries.update(e.id!, changes as any);
    }
    const lines = (await db.bankLines.toArray()) as any[];
    const ids = new Set(lines.map((l) => l.syncId).filter(Boolean));
    for (const l of lines) {
      if (l.syncId) continue;
      const n = nth(`line ${bankLineKey(l)}`);
      const id = `bl-${bankLineKey(l)}${n > 1 ? `-${n}` : ''}`;
      if (!ids.has(id)) { await db.bankLines.update(l.id, { syncId: id } as any); ids.add(id); }
    }
  });
}

type Version = { deleted: boolean; data: Record<string, unknown> };

/** Settles two versions of an entry or bank line that needn't bother anyone, or null if a person has to choose. */
export function mergeLedger(entityType: string, versions: Version[]): Record<string, unknown> | null {
  if (versions.some((v) => v.deleted)) return null;
  const all = versions.map((v) => v.data).sort((a, b) => stable(a).localeCompare(stable(b)));
  if (entityType === LEDGER_SWITCH) return versions[0].data;
  if (entityType === VAT_NUMBER) return latestVatNumber(all);
  if (entityType === BUSINESS_DETAILS) return mergeDetails(all);
  if (entityType === BUSINESS_SETUP) return latestSetup(all);
  if (entityType === 'leaveRequest') {
    // Two people who may decide it reached the same answer: the first counts. A different answer is for a person to settle.
    const decided = all.filter((d) => d.reviewedAt && (d.status === 'Approved' || d.status === 'Declined'));
    const rest = (d: any) => { const { reviewedBy: _b, reviewedAt: _a, updatedAt: _u, ...x } = d; return stable(x); };
    return decided.length === all.length && all.every((d) => rest(d) === rest(all[0])) ? [...all].sort((a, b) => String(a.reviewedAt).localeCompare(String(b.reviewedAt)))[0] : null;
  }
  if (entityType === 'journalEntry') {
    // Only ticking off against the bank changes an entry, and a tick is never taken back.
    const rest = (d: any) => { const { reconciled: _r, ...x } = d; return stable(x); };
    return all.every((d) => rest(d) === rest(all[0])) ? { ...all[0], reconciled: all.some((d) => d.reconciled) } : null;
  }
  if (entityType === 'bankLine') {
    const matched = all.filter((d) => d.status === 'RECONCILED');
    const to = (d: any) => `${d.matchedTo?.kind}|${d.matchedTo?.id ?? ''}`;
    if (new Set(matched.map(to)).size > 1) return null;
    return matched[0] ?? all.find((d) => d.status === 'IGNORED') ?? all[0];
  }
  return null;
}

/** Bank lines matched to different things by two people: once one is chosen, what the other match paid is undone. */
async function releaseOtherMatches(unsettled: Set<string>): Promise<void> {
  const chosen = new Map<string, { kind: string; id?: string }>();
  for (const l of (await db.bankLines.toArray()) as any[]) if (l.status === 'RECONCILED' && l.matchedTo && !unsettled.has(l.syncId)) chosen.set(bankLineKey(l), l.matchedTo);
  if (!chosen.size) return;
  const now = new Date().toISOString();
  for (const inv of (await db.invoices.toArray()) as (Invoice & { syncId?: string })[]) {
    if (unsettled.has(inv.syncId || '')) continue;
    const keep = inv.payments.filter((p) => {
      const to = p.id.startsWith('bank-') ? chosen.get(p.id.slice(5)) : undefined;
      return !to || (to.kind === 'invoice' && to.id === inv.id);
    });
    if (keep.length === inv.payments.length) continue;
    const next = { ...inv, payments: keep, updatedAt: now };
    const t = invoiceTotals(next);
    await db.invoices.update(inv.id, { payments: keep, updatedAt: now, status: t.balance <= 0 ? 'paid' : t.paid > 0 ? 'part_paid' : inv.sentAt ? 'sent' : 'issued' });
  }
  const bills = db.table('financialTransactions');
  for (const b of (await bills.toArray()) as any[]) {
    const to = b.bankLine && !unsettled.has(b.syncId) ? chosen.get(b.bankLine) : undefined;
    if (to && !(to.kind === 'payable' && to.id === b.id)) await bills.update(b.id, { status: 'Pending', settledAt: undefined, bankLine: undefined, updatedAt: now });
  }
}

/**
 * Makes sure each thing that happened counts once, and things undone when two
 * people's versions were settled don't count at all. Anything still waiting for
 * a person to choose is left alone. `unsettled` holds the sync IDs of those records.
 */
export async function settleLedger(unsettled: Set<string>): Promise<number> {
  const bills = db.table('financialTransactions');
  return db.transaction('rw', db.journalEntries, db.bankLines, db.invoices, bills, async () => {
    await releaseOtherMatches(unsettled);
    const entries = await db.journalEntries.toArray();
    const undone = timesUndone(entries);
    const bySource = new Map<string, Map<string, JournalEntry[]>>();
    for (const e of entries) {
      if (!e.source || !e.posting || e.undoes) continue;
      const group = bySource.get(e.source) ?? new Map<string, JournalEntry[]>();
      group.set(e.posting, [...(group.get(e.posting) ?? []), e]);
      bySource.set(e.source, group);
    }
    const invoices = new Map(((await db.invoices.toArray()) as (Invoice & { syncId?: string })[]).map((i) => [i.id, i]));
    const transactions = new Map(((await bills.toArray()) as any[]).map((b) => [b.id, b]));
    const lines = new Map(((await db.bankLines.toArray()) as any[]).map((l) => [bankLineKey(l), l]));

    const add: Omit<JournalEntry, 'id'>[] = [];
    for (const [source, group] of bySource) {
      const all = [...group.values()].sort((a, b) => a[0].createdAt.localeCompare(b[0].createdAt) || a[0].posting!.localeCompare(b[0].posting!));
      let keep: JournalEntry[] | undefined = all[0];
      const [kind, id, part] = source.split(':');
      if (kind === 'issue' || kind === 'void' || kind === 'pay') {
        const inv = invoices.get(id);
        if (!inv || unsettled.has(inv.syncId || '')) continue;
        // Issued twice, the invoice keeps one number: that's the sale that counts.
        if (kind === 'issue') keep = inv.status === 'draft' ? undefined : all.find((p) => p[0].reference === inv.number) ?? all[0];
        if (kind === 'void' && inv.status !== 'void') keep = undefined;
        if (kind === 'pay' && !inv.payments.some((p) => p.id === part)) keep = undefined;
      } else if (kind === 'billpay') {
        const b = transactions.get(id);
        if (!b || unsettled.has(b.syncId || '')) continue;
        if (b.status !== 'Settled') keep = undefined;
      } else if (kind === 'bank') {
        const l = lines.get(id);
        if (!l || unsettled.has(l.syncId || '')) continue;
        if (l.status !== 'RECONCILED' || l.matchedTo?.kind !== 'posted') keep = undefined;
      }
      for (const p of all) {
        const times = undone.get(p[0].posting!) ?? 0;
        if ((times % 2 === 0) !== (p === keep)) add.push(...undoPosting([...p].sort((a, b) => (a.line ?? 0) - (b.line ?? 0)), times));
      }
    }
    if (add.length) await db.journalEntries.bulkAdd(add as JournalEntry[]);
    return add.length;
  });
}
