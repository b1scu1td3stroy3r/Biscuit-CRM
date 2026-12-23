import { describe, expect, it } from 'vitest';
import { isRecordId } from '../packages/storage/src/contract/ids';
import { planIdMigration, verifyMigration } from '../packages/storage/src/contract/idMigration';

// A small workspace in the shape a backup snapshot has: numeric IDs, with links.
const source = () => ({
  employees: [
    { id: 1, name: 'Mo (MD)' },
    { id: 2, name: 'Priya', primaryManagerId: 1, matrixManagerIds: [1] },
  ],
  contacts: [{ id: 5, name: 'Acme', ownerId: 2, secondaryAssigneeIds: [1, 2], createdAt: '2026-01-02T00:00:00.000Z' }],
  callLogs: [{ id: 9, contactId: 5, timestamp: 't' }],
  journalEntries: [
    { id: 3, reference: 'INV-1', linkedEntityType: 'contact', linkedEntityId: 5 },
    { id: 4, reference: 'PO-1', linkedEntityType: 'po', linkedEntityId: 77 },
  ],
  bankLines: [{ id: 1, matchedJournalId: 3 }],
  auditLogs: [
    { id: 1, entityId: 'Contact_5', action: 'UPDATE_STAGE' },
    { id: 2, entityId: 'Settings_company', action: 'X' },
  ],
  settings: [{ key: 'company_profile', name: 'Acme' }],
});

describe('planIdMigration', () => {
  it('gives every record a UUIDv7 and keeps the old ID for traceability', () => {
    const plan = planIdMigration(source(), { workspaceId: 'ws-acme', now: 'now' });
    for (const recs of Object.values(plan.records)) {
      for (const r of recs) {
        expect(isRecordId(r.meta.id)).toBe(true);
        expect(r.meta).toMatchObject({ workspaceId: 'ws-acme', revision: 1, deleted: false });
        expect(r.data.id).toBeUndefined();
      }
    }
    expect(plan.records.contacts[0].meta.legacyId).toBe(5);
    expect(plan.records.contacts[0].meta.createdAt).toBe('2026-01-02T00:00:00.000Z');
    expect(plan.records.settings[0].data.key).toBe('company_profile');
  });

  it('rewrites every reference so links between records survive', () => {
    const plan = planIdMigration(source(), { workspaceId: 'ws' });
    const id = (t: string, legacy: number) => plan.idMap[t][String(legacy)];
    const contact = plan.records.contacts[0].data;
    expect(contact.ownerId).toBe(id('employees', 2));
    expect(contact.secondaryAssigneeIds).toEqual([id('employees', 1), id('employees', 2)]);
    expect(plan.records.employees[1].data.primaryManagerId).toBe(id('employees', 1));
    expect(plan.records.callLogs[0].data.contactId).toBe(id('contacts', 5));
    expect(plan.records.bankLines[0].data.matchedJournalId).toBe(id('journalEntries', 3));
    expect(plan.records.journalEntries[0].data.linkedEntityId).toBe(id('contacts', 5));
    expect(plan.records.auditLogs[0].data.entityId).toBe(`Contact_${id('contacts', 5)}`);
    expect(plan.records.auditLogs[1].data.entityId).toBe('Settings_company');
  });

  it('separates the same legacy number in different tables', () => {
    const plan = planIdMigration(source(), { workspaceId: 'ws' });
    expect(plan.idMap.employees['1']).not.toBe(plan.idMap.bankLines['1']);
    expect(verifyMigration(plan, source())).toEqual([]);
  });

  it('reports what it cannot resolve instead of dropping it', () => {
    const plan = planIdMigration(source(), { workspaceId: 'ws' });
    expect(plan.ok).toBe(false);
    expect(plan.issues).toEqual([
      { table: 'journalEntries', legacyId: 4, field: 'linkedEntityId', value: 77, reason: 'unresolved_type' },
    ]);
    // The unresolved value is kept, not lost.
    expect(plan.records.journalEntries[1].data.linkedEntityId).toBe(77);
  });

  it('reports dangling links, missing keys and duplicates', () => {
    const src = {
      employees: [{ id: 1, name: 'A' }, { id: 1, name: 'Dup' }, { name: 'No key' }],
      callLogs: [{ id: 1, contactId: 404 }],
      contacts: [],
    };
    const plan = planIdMigration(src, { workspaceId: 'ws' });
    expect(plan.issues.map((i) => i.reason).sort()).toEqual(['dangling', 'duplicate_primary_key', 'missing_primary_key']);
    expect(plan.records.employees).toHaveLength(1);
    expect(verifyMigration(plan, src)).toEqual([]);
  });

  it('verification catches a plan that has been tampered with', () => {
    const plan = planIdMigration(source(), { workspaceId: 'ws' });
    plan.records.callLogs[0].data.contactId = plan.idMap.employees['1'];
    plan.records.contacts.pop();
    const problems = verifyMigration(plan, source());
    expect(problems.some((p) => p.startsWith('contacts:'))).toBe(true);
    expect(problems.some((p) => p.includes('callLogs 9'))).toBe(true);
  });
});
