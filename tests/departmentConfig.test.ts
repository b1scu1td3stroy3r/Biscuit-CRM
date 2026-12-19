import { describe, it, expect } from 'vitest';
import { effectiveAllowedTabs, SHAREABLE_TABS } from '../lib/departmentConfig';

const SENSITIVE = ['finance', 'roster', 'management', 'it_helpdesk', 'import'];

describe('effectiveAllowedTabs — RBAC-safe department sharing', () => {
  const base = ['kanban', 'telephony', 'templates'];

  it('preserves a department\'s default tabs (add-only)', () => {
    const eff = effectiveAllowedTabs('Sales', base, {});
    base.forEach((t) => expect(eff).toContain(t));
  });

  it('applies a legitimate shareable grant', () => {
    const eff = effectiveAllowedTabs('Sales', base, { Sales: ['operations', 'table'] });
    expect(eff).toContain('operations');
    expect(eff).toContain('table');
  });

  it('never grants sensitive tabs, even from a tampered config', () => {
    const tampered = { Sales: [...SENSITIVE, '__proto__', 'telephony', 'kanban'] };
    const eff = effectiveAllowedTabs('Sales', base, tampered as any);
    SENSITIVE.forEach((t) => expect(eff).not.toContain(t));
    expect(eff).not.toContain('__proto__');
  });

  it('only ever adds tabs from the shareable allowlist', () => {
    const eff = effectiveAllowedTabs('HR', ['hub'], { HR: [...SHAREABLE_TABS, 'finance', 'roster'] as any });
    eff.forEach((t) => {
      const ok = t === 'hub' || (SHAREABLE_TABS as readonly string[]).includes(t);
      expect(ok).toBe(true);
    });
  });

  it('does not mutate for an unknown department', () => {
    const eff = effectiveAllowedTabs('Nope', base, { Sales: ['operations'] });
    expect(eff.sort()).toEqual([...base].sort());
  });
});
