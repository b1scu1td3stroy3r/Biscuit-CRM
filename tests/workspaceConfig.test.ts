import { describe, it, expect } from 'vitest';
import { applyStageOverrides } from '../lib/workspaceConfig';

const BASE = [
  { key: 'lead', label: 'Hot Leads', desc: 'New prospects', color: 'amber' },
  { key: 'sales', label: 'Active Sales', desc: 'In negotiation', color: 'emerald' },
] as const;

describe('applyStageOverrides', () => {
  it('returns defaults unchanged when there are no overrides', () => {
    const out = applyStageOverrides(BASE, {});
    expect(out.map((s) => s.label)).toEqual(['Hot Leads', 'Active Sales']);
  });

  it('overrides label and desc but preserves key, order and colour', () => {
    const out = applyStageOverrides(BASE, { lead: { label: 'Qualified Opportunities' } });
    expect(out[0].label).toBe('Qualified Opportunities');
    expect(out[0].key).toBe('lead');
    expect(out[0].color).toBe('amber');
    expect(out[1].label).toBe('Active Sales'); // order preserved
  });

  it('ignores empty/whitespace override values (falls back to default)', () => {
    const out = applyStageOverrides(BASE, { lead: { label: '   ', desc: '' } });
    expect(out[0].label).toBe('Hot Leads');
    expect(out[0].desc).toBe('New prospects');
  });
});
