// packages/storage/src/contract/idMigration.ts
//
// Converts a local snapshot (IndexedDB auto-increment IDs) into records with
// stable UUIDv7 IDs and the metadata envelope, rewriting every reference
// between records. See docs/migration.md for how this is used.
//
// This is a pure function over a snapshot: it reads nothing and writes nothing.
// Nothing is deleted or replaced until a later step has verified its output.
// References that cannot be resolved are reported, never silently dropped.

import { newRecordId } from './ids';
import { StoredRecord } from './types';

export const MIGRATION_SCHEMA_VERSION = 1;

type TargetFn = (row: Record<string, unknown>) => string | null;

export interface ReferenceSpec {
  table: string;
  field: string;
  /** Table the value points at, or a function for polymorphic fields. null means "not a record reference". */
  target: string | TargetFn;
  /** The field holds a list of IDs. */
  many?: boolean;
  /** The field holds text such as "Contact_5": the prefix, followed by the ID. */
  prefix?: string;
}

/** Every known reference between tables, from docs/inventory.md. */
export const REFERENCES: ReferenceSpec[] = [
  { table: 'contacts', field: 'ownerId', target: 'employees' },
  { table: 'contacts', field: 'secondaryAssigneeIds', target: 'employees', many: true },
  { table: 'employees', field: 'primaryManagerId', target: 'employees' },
  { table: 'employees', field: 'matrixManagerIds', target: 'employees', many: true },
  { table: 'leaveRequests', field: 'employeeId', target: 'employees' },
  { table: 'holidays', field: 'employeeId', target: 'employees' },
  { table: 'itTickets', field: 'assignedTechId', target: 'employees' },
  { table: 'teamKpis', field: 'managerId', target: 'employees' },
  { table: 'teamKpis', field: 'targetEmployeeId', target: 'employees' },
  { table: 'complianceCertificates', field: 'employeeId', target: 'employees' },
  { table: 'callLogs', field: 'contactId', target: 'contacts' },
  { table: 'bankLines', field: 'matchedJournalId', target: 'journalEntries' },
  {
    table: 'journalEntries',
    field: 'linkedEntityId',
    // Orders and POs still live in localStorage with their own string IDs, so
    // only contact links can be resolved today. Others are reported.
    target: (row) => (row.linkedEntityType === 'contact' ? 'contacts' : null),
  },
  { table: 'auditLogs', field: 'entityId', target: 'contacts', prefix: 'Contact_' },
];

/** Tables keyed by something other than `id`. */
const PRIMARY_KEY: Record<string, string> = { settings: 'key' };

export interface MigrationIssue {
  table: string;
  legacyId: string | number;
  field: string;
  value: unknown;
  reason: 'dangling' | 'unresolved_type' | 'missing_primary_key' | 'duplicate_primary_key';
}

export interface MigrationPlan {
  workspaceId: string;
  records: Record<string, StoredRecord[]>;
  /** table -> legacy ID (as a string) -> new UUID */
  idMap: Record<string, Record<string, string>>;
  counts: Record<string, number>;
  issues: MigrationIssue[];
  /** True only when every reference resolved and every record had a usable key. */
  ok: boolean;
}

export function planIdMigration(
  tables: Record<string, unknown[]>,
  opts: { workspaceId: string; now?: string; actor?: string; newId?: () => string }
): MigrationPlan {
  const now = opts.now ?? new Date().toISOString();
  const newId = opts.newId ?? (() => newRecordId());
  const idMap: Record<string, Record<string, string>> = {};
  const issues: MigrationIssue[] = [];
  const counts: Record<string, number> = {};

  // Pass 1: give every record a new ID.
  for (const [table, rows] of Object.entries(tables)) {
    const pk = PRIMARY_KEY[table] ?? 'id';
    idMap[table] = {};
    for (const row of rows as Record<string, unknown>[]) {
      const legacy = row[pk];
      if (legacy === undefined || legacy === null || legacy === '') {
        issues.push({ table, legacyId: '(none)', field: pk, value: legacy, reason: 'missing_primary_key' });
        continue;
      }
      const k = String(legacy);
      if (idMap[table][k]) {
        issues.push({ table, legacyId: legacy as string | number, field: pk, value: legacy, reason: 'duplicate_primary_key' });
        continue;
      }
      idMap[table][k] = newId();
    }
  }

  const resolve = (target: string, value: unknown): string | undefined =>
    value === undefined || value === null ? undefined : idMap[target]?.[String(value)];

  // Pass 2: build envelopes and rewrite references.
  const records: Record<string, StoredRecord[]> = {};
  for (const [table, rows] of Object.entries(tables)) {
    const pk = PRIMARY_KEY[table] ?? 'id';
    const specs = REFERENCES.filter((r) => r.table === table);
    records[table] = [];
    const usedKeys = new Set<string>();

    for (const row of rows as Record<string, unknown>[]) {
      const legacy = row[pk] as string | number;
      const k = legacy === undefined || legacy === null ? '' : String(legacy);
      if (!k || usedKeys.has(k)) continue; // already reported in pass 1
      usedKeys.add(k);

      const data: Record<string, unknown> = { ...row };
      if (pk === 'id') delete data.id;

      for (const spec of specs) {
        const value = row[spec.field];
        if (value === undefined || value === null || value === '') continue;
        const target = typeof spec.target === 'function' ? spec.target(row) : spec.target;
        const issue = (v: unknown, reason: MigrationIssue['reason']) =>
          issues.push({ table, legacyId: legacy, field: spec.field, value: v, reason });

        if (!target) {
          issue(value, 'unresolved_type');
          continue;
        }
        if (spec.many) {
          if (!Array.isArray(value)) continue;
          data[spec.field] = value.map((v) => {
            const id = resolve(target, v);
            if (!id) issue(v, 'dangling');
            return id ?? v;
          });
        } else if (spec.prefix) {
          // Text that does not start with the prefix (e.g. "Settings_...") is not a reference.
          if (typeof value !== 'string' || !value.startsWith(spec.prefix)) continue;
          const id = resolve(target, value.slice(spec.prefix.length));
          if (id) data[spec.field] = spec.prefix + id;
          else issue(value, 'dangling');
        } else {
          const id = resolve(target, value);
          if (id) data[spec.field] = id;
          else issue(value, 'dangling');
        }
      }

      records[table].push({
        meta: {
          id: idMap[table][k],
          workspaceId: opts.workspaceId,
          entityType: table,
          schemaVersion: MIGRATION_SCHEMA_VERSION,
          createdAt: typeof row.createdAt === 'string' ? row.createdAt : now,
          updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : now,
          createdBy: opts.actor,
          updatedBy: opts.actor,
          revision: 1,
          deleted: false,
          legacyId: legacy,
        },
        data,
      });
    }
    counts[table] = records[table].length;
  }

  return { workspaceId: opts.workspaceId, records, idMap, counts, issues, ok: issues.length === 0 };
}

/**
 * Independent check of a plan's output: every rewritten reference must point
 * at a record that exists in the plan, and no two records may share an ID.
 * Returns human-readable problems; an empty list means the plan verified.
 */
export function verifyMigration(plan: MigrationPlan, source: Record<string, unknown[]>): string[] {
  const problems: string[] = [];
  const all = new Map<string, string>();
  for (const [table, recs] of Object.entries(plan.records)) {
    for (const r of recs) {
      if (all.has(r.meta.id)) problems.push(`Duplicate new ID ${r.meta.id} in ${table} and ${all.get(r.meta.id)}.`);
      all.set(r.meta.id, table);
    }
  }
  for (const [table, rows] of Object.entries(source)) {
    const migrated = plan.records[table]?.length ?? 0;
    const skipped = plan.issues.filter((i) => i.table === table && (i.reason === 'missing_primary_key' || i.reason === 'duplicate_primary_key')).length;
    if (migrated + skipped !== rows.length) problems.push(`${table}: ${rows.length} source rows but ${migrated} migrated and ${skipped} reported.`);
  }
  for (const spec of REFERENCES) {
    for (const r of plan.records[spec.table] ?? []) {
      const value = r.data[spec.field];
      if (value === undefined || value === null || value === '') continue;
      const target = typeof spec.target === 'function' ? spec.target(r.data) : spec.target;
      if (!target) continue;
      const values = spec.many && Array.isArray(value) ? value : [value];
      for (const v of values) {
        let id: unknown = v;
        if (spec.prefix) {
          if (typeof v !== 'string' || !v.startsWith(spec.prefix)) continue;
          id = v.slice(spec.prefix.length);
        }
        if (all.get(String(id)) !== target) {
          const reported = plan.issues.some((i) => i.table === spec.table && i.field === spec.field && i.legacyId === r.meta.legacyId);
          if (!reported) problems.push(`${spec.table} ${r.meta.legacyId}: ${spec.field} points at a missing ${target} record (${v}).`);
        }
      }
    }
  }
  return problems;
}
