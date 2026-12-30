// lib/departmentConfig.ts
//
// IT/MD-customisable department tool access ("add tooling from one department to
// another"). This is RBAC-adjacent, so it is deliberately constrained:
//
//  - ADD-ONLY: a department's hardcoded default tabs are never removed, so a bad
//    or tampered config can never lock a department out of its own tools.
//  - ALLOWLISTED: only operational tools may be shared. Sensitive surfaces
//    (finance, roster/user-admin, management hub, IT admin, data import) are NOT
//    shareable — granting their visibility would expose ledgers, user management,
//    etc. The per-action clearance checks still apply on top of tab visibility.
//  - FAIL-CLOSED: anything not on the allowlist is filtered out on both read and
//    write, so malformed settings can never widen access.

import { db } from '../packages/storage/src/db';

export const SHAREABLE_TABS = [
  'kanban', 'table', 'gantt', 'templates', 'hub',
  'telephony', 'mailchimp', 'procurement', 'customer-services', 'operations', 'jobs', 'warehouse', 'making', 'quality',
] as const;

const SHAREABLE_SET = new Set<string>(SHAREABLE_TABS);
const KEY = 'department_extra_tabs';

export type DepartmentExtraTabs = Record<string, string[]>;

function sanitize(raw: unknown): DepartmentExtraTabs {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const clean: DepartmentExtraTabs = {};
  for (const [dept, tabs] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(tabs)) continue;
    const filtered = tabs.filter((t): t is string => typeof t === 'string' && SHAREABLE_SET.has(t));
    if (filtered.length) clean[dept] = Array.from(new Set(filtered));
  }
  return clean;
}

export async function loadDepartmentExtraTabs(): Promise<DepartmentExtraTabs> {
  try {
    const row = await db.settings.get(KEY);
    return sanitize((row as any)?.value);
  } catch {
    return {};
  }
}

export async function saveDepartmentExtraTabs(overrides: DepartmentExtraTabs): Promise<void> {
  await db.settings.put({
    key: KEY,
    value: sanitize(overrides),
    updatedAt: new Date().toISOString(),
  } as any);
}

/**
 * Effective allowed tabs for a department: the hardcoded defaults PLUS any
 * granted shareable tools. Defaults are never dropped; grants are allowlist-only.
 */
export function effectiveAllowedTabs(
  department: string,
  baseAllowed: readonly string[],
  extras: DepartmentExtraTabs
): string[] {
  const granted = (extras[department] || []).filter((t) => SHAREABLE_SET.has(t));
  return Array.from(new Set([...baseAllowed, ...granted]));
}
