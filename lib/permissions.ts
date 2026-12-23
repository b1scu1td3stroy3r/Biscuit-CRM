// lib/permissions.ts
import { rank } from '../packages/storage/src/progression';
//
// Central, FAIL-CLOSED authorisation for Biscuit CRM.
//
// Every capability check resolves the acting user to a PermissionSubject and
// returns false whenever the user cannot be resolved — access is DENIED by
// default, never granted on a fallback. Keep all "only X can do Y" rules here
// rather than scattered through the UI, so there is a single source of truth.

export interface PermissionSubject {
  department: string;
  clearanceLevel: number;
  customPrivileges: Record<string, boolean | undefined>;
}

/**
 * Normalise whatever the app holds for the acting user (an EmployeeProfile, a
 * bare name string, or null/undefined) into a PermissionSubject. Returns null
 * when there is not enough information to make a trust decision; callers treat
 * null as "no privileges".
 *
 * A bare string (e.g. a display name) carries no role or clearance, so it
 * resolves to null. This is deliberate: privilege must come from a real profile,
 * never from an unauthenticated fallback such as a localStorage default.
 */
export function toSubject(user: unknown): PermissionSubject | null {
  if (!user || typeof user !== 'object') return null;
  const u = user as Record<string, any>;
  const department =
    typeof u.department === 'string'
      ? u.department
      : typeof u.role === 'string'
      ? u.role
      : '';
  const clearanceLevel =
    typeof u.clearanceLevel === 'number' ? u.clearanceLevel : 0;
  if (!department && clearanceLevel === 0) return null;
  return {
    department,
    clearanceLevel,
    customPrivileges:
      u.customPrivileges && typeof u.customPrivileges === 'object'
        ? u.customPrivileges
        : {},
  };
}

// Clearance ladder: 5 MD · 4 Director · 3 Manager/Head · 2 Team Leader · 1 IC
export const CLEARANCE = {
  IC: 1,
  TEAM_LEADER: 2,
  MANAGER: 3,
  DIRECTOR: 4,
  MD: 5,
} as const;

export function isMD(s: PermissionSubject | null): boolean {
  return !!s && (s.department === 'MD' || s.clearanceLevel >= CLEARANCE.MD);
}

// --- Capability checks (all fail CLOSED) ---

const STOCK_IMPORT_DEPTS = new Set(['MD', 'Operations', 'IT', 'Procurement']);

/** Import Stock CSV: MD, or a Manager+ in Operations / IT / Procurement. */
export function canImportStock(user: unknown): boolean {
  const s = toSubject(user);
  if (!s) return false;
  if (isMD(s)) return true;
  return (
    STOCK_IMPORT_DEPTS.has(s.department) && s.clearanceLevel >= CLEARANCE.MANAGER
  );
}

/** Add or edit company tax (HMRC) information: MD, or Finance Manager / Director. */
export function canEditTaxInfo(user: unknown): boolean {
  const s = toSubject(user);
  if (!s) return false;
  if (isMD(s)) return true;
  return s.department === 'Finance' && s.clearanceLevel >= CLEARANCE.MANAGER;
}

/** Management Hub & KPIs: Team Leader and above. */
export function canAccessManagerHub(user: unknown): boolean {
  const s = toSubject(user);
  if (!s) return false;
  // Team leaders and above by position, or by clearance.
  const tier = (user as Record<string, unknown>)?.tier;
  return isMD(s) || s.clearanceLevel >= CLEARANCE.TEAM_LEADER || (typeof tier === 'string' && rank(tier) >= 1);
}

/**
 * Manage user accounts — add, suspend, reactivate, offboard, and change another
 * user's clearance or privileges. Granted to: MD; anyone holding the
 * canManageRoster privilege; or an IT / HR user at Manager level or above.
 * This is a privilege-escalation surface, so it fails closed.
 */
export function canManageUsers(user: unknown): boolean {
  const s = toSubject(user);
  if (!s) return false;
  if (isMD(s)) return true;
  if (s.customPrivileges?.canManageRoster) return true;
  return (
    (s.department === 'IT' || s.department === 'HR') &&
    s.clearanceLevel >= CLEARANCE.MANAGER
  );
}
