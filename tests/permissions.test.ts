import { describe, it, expect } from 'vitest';
import {
  toSubject,
  isMD,
  canImportStock,
  canEditTaxInfo,
  canAccessManagerHub,
  canManageUsers,
} from '../lib/permissions';

const md = { department: 'MD', clearanceLevel: 5 };
const opsManager = { department: 'Operations', clearanceLevel: 3 };
const opsIC = { department: 'Operations', clearanceLevel: 1 };
const financeManager = { department: 'Finance', clearanceLevel: 3 };
const financeIC = { department: 'Finance', clearanceLevel: 1 };
const salesDirector = { department: 'Sales', clearanceLevel: 4 };
const teamLeader = { department: 'Sales', clearanceLevel: 2 };
const itManager = { department: 'IT', clearanceLevel: 3 };
const itIC = { department: 'IT', clearanceLevel: 1 };

describe('toSubject — fail closed', () => {
  it('rejects a bare name string (no role/clearance)', () => {
    expect(toSubject('Terry White')).toBeNull();
  });
  it('rejects null/undefined', () => {
    expect(toSubject(null)).toBeNull();
    expect(toSubject(undefined)).toBeNull();
  });
  it('accepts a profile with department + clearance', () => {
    expect(toSubject(opsManager)).not.toBeNull();
  });
});

describe('isMD', () => {
  it('true for MD department and clearance 5', () => {
    expect(isMD(toSubject(md))).toBe(true);
    expect(isMD(toSubject({ department: 'Finance', clearanceLevel: 5 }))).toBe(true);
  });
  it('false for directors and below', () => {
    expect(isMD(toSubject(salesDirector))).toBe(false);
  });
});

describe('canImportStock', () => {
  it('allows MD and Manager+ in Ops/IT/Procurement', () => {
    expect(canImportStock(md)).toBe(true);
    expect(canImportStock(opsManager)).toBe(true);
    expect(canImportStock(itManager)).toBe(true);
    expect(canImportStock({ department: 'Procurement', clearanceLevel: 3 })).toBe(true);
  });
  it('denies ICs and unrelated departments', () => {
    expect(canImportStock(opsIC)).toBe(false);
    expect(canImportStock({ department: 'Sales', clearanceLevel: 3 })).toBe(false);
  });
  it('fails closed on unresolved user', () => {
    expect(canImportStock(null)).toBe(false);
    expect(canImportStock('Terry')).toBe(false);
    expect(canImportStock({})).toBe(false);
  });
});

describe('canEditTaxInfo', () => {
  it('allows MD and Finance Manager/Director', () => {
    expect(canEditTaxInfo(md)).toBe(true);
    expect(canEditTaxInfo(financeManager)).toBe(true);
    expect(canEditTaxInfo({ department: 'Finance', clearanceLevel: 4 })).toBe(true);
  });
  it('denies Finance IC and non-Finance directors', () => {
    expect(canEditTaxInfo(financeIC)).toBe(false);
    expect(canEditTaxInfo(salesDirector)).toBe(false);
  });
  it('fails closed on unresolved user', () => {
    expect(canEditTaxInfo(null)).toBe(false);
    expect(canEditTaxInfo('name')).toBe(false);
  });
});

describe('canAccessManagerHub', () => {
  it('allows Team Leader (clearance 2) and above', () => {
    expect(canAccessManagerHub(teamLeader)).toBe(true);
    expect(canAccessManagerHub(opsManager)).toBe(true);
    expect(canAccessManagerHub(md)).toBe(true);
  });
  it('denies ICs (clearance 1)', () => {
    expect(canAccessManagerHub(itIC)).toBe(false);
    expect(canAccessManagerHub(opsIC)).toBe(false);
  });
  it('fails closed on unresolved user', () => {
    expect(canAccessManagerHub(null)).toBe(false);
  });
});

describe('canManageUsers', () => {
  it('allows MD, IT/HR Manager+, and canManageRoster holders', () => {
    expect(canManageUsers(md)).toBe(true);
    expect(canManageUsers(itManager)).toBe(true);
    expect(canManageUsers({ department: 'HR', clearanceLevel: 3 })).toBe(true);
    expect(canManageUsers({ department: 'Sales', clearanceLevel: 2, customPrivileges: { canManageRoster: true } })).toBe(true);
  });
  it('denies IT IC and ordinary staff', () => {
    expect(canManageUsers(itIC)).toBe(false);
    expect(canManageUsers(teamLeader)).toBe(false);
  });
  it('fails closed on unresolved user', () => {
    expect(canManageUsers(null)).toBe(false);
    expect(canManageUsers('Terry')).toBe(false);
  });
});
