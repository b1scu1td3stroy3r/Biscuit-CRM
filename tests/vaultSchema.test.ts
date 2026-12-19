import { describe, it, expect } from 'vitest';
import { sanitizeVaultContacts } from '../packages/storage/src/vaultSchema';

describe('sanitizeVaultContacts — untrusted deserialisation', () => {
  it('returns [] for non-array / junk input', () => {
    expect(sanitizeVaultContacts(null)).toEqual([]);
    expect(sanitizeVaultContacts('nope')).toEqual([]);
    expect(sanitizeVaultContacts({ evil: true })).toEqual([]);
    expect(sanitizeVaultContacts(42)).toEqual([]);
  });

  it('neutralises prototype-pollution keys', () => {
    const polluted = JSON.parse(
      '[{"name":"Evil","accountNumber":"A1","__proto__":{"isAdmin":true},"constructor":{"x":1}}]'
    );
    const out = sanitizeVaultContacts(polluted);
    expect(({} as any).isAdmin).toBeUndefined(); // prototype not polluted
    expect(Object.keys(out[0])).not.toContain('__proto__');
    expect(Object.keys(out[0])).not.toContain('constructor');
  });

  it('coerces or drops wrong-typed fields', () => {
    const out = sanitizeVaultContacts([
      { name: 'Bob', accountNumber: 'A2', dealValue: 'DROP TABLE', ownerId: 'x', email: 123, stage: 'Hacker', secondaryAssigneeIds: ['a', 5, 'b'] },
    ]);
    expect(out[0].dealValue).toBeUndefined();
    expect(out[0].ownerId).toBeUndefined();
    expect(out[0].email).toBe('');
    expect(out[0].stage).toBe('Lead'); // invalid stage falls back
    expect(out[0].secondaryAssigneeIds).toEqual([5]);
  });

  it('clamps oversized strings', () => {
    const big = 'x'.repeat(50000);
    const out = sanitizeVaultContacts([{ name: big, accountNumber: 'A3' }]);
    expect(out[0].name.length).toBe(10000);
  });

  it('drops records with no identity, keeps valid ones', () => {
    const out = sanitizeVaultContacts([
      { phone: '123' },
      { name: 'Keep', accountNumber: 'A5', customFields: { ok: 'yes', bad: { nested: 1 }, num: 7 } },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].name).toBe('Keep');
    expect(out[0].customFields).toEqual({ ok: 'yes', num: 7 }); // nested object dropped
  });

  it('caps a DoS-sized array', () => {
    const huge = Array.from({ length: 150000 }, (_, i) => ({ name: 'n' + i, accountNumber: 'A' + i }));
    expect(sanitizeVaultContacts(huge)).toHaveLength(100000);
  });
});
