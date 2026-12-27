import { describe, expect, it } from 'vitest';
import { suggestApps } from '../packages/storage/src/boardApps';
import { lockProblem } from '../packages/storage/src/contracts';
import { findSignals } from '../packages/storage/src/callReview';
import { ENTITY_LABELS, several, SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';
import { stepOf } from '../packages/storage/src/teamForms';

// Found by running the last of the test list on 27 December 2026.
const said = (text: string, ...names: string[]) => findSignals([{ who: 'them', text, at: 0 } as any], names).filter((s) => s.kind === 'competitor').map((s) => s.word);

describe('a competitor’s name on a real call', () => {
  it('is heard however it’s split', () => {
    expect(said('fast print quoted us', 'Fastprint')).toEqual(['Fastprint']);
    expect(said('Fastprint quoted us', 'Fast Print')).toEqual(['Fast Print']);
    expect(said('we went to sign a rama once', 'Signarama')).toEqual(['Signarama']);
  });
  it('isn’t heard in other words', () => {
    expect(said('it was fast printing', 'Fastprint')).toEqual([]);
    expect(said('break fast prints', 'Fastprint')).toEqual([]);
    expect(said('we need it as a p', 'ASAP')).toEqual([]); // too short to split
  });
});
it('counts only the steps that apply', () => {
  const chain = [{ id: 'a', who: { kind: 'manager' } }, { id: 'b', who: { kind: 'rank', rank: 3 }, over: { field: 'cost', amount: 500 } }] as any;
  expect(stepOf(chain, 0, { cost: 200 })).toEqual({ at: 1, of: 1 });
  expect(stepOf(chain, 0, { cost: 900 })).toEqual({ at: 1, of: 2 });
  expect(stepOf(chain, 1, { cost: 900 })).toEqual({ at: 2, of: 2 });
});
it('suggests building boards in a builder’s own words', () => {
  for (const w of ['snagging', 'timber deliveries', 'loft conversions', 'joinery and plastering']) expect(suggestApps(w).map((a) => a.id)).toContain('building');
});
it('lists what’s shared in proper English', () => {
  const all = SYNCED_TABLES.map((t) => several(ENTITY_LABELS[t.entityType]));
  expect(all.filter((x) => /[^e]ys\b|equipments|historys|\bit tickets/.test(x))).toEqual([]);
  expect([several('Item for hire'), several('Reply from the portal'), several('Shelf')]).toEqual(['items for hire', 'replies from the portal', 'shelves']);
});
it('names hidden characters instead of printing them', () => {
  const c = { title: 'Work', side: 'customer', partyName: 'Pat', text: 'We pay \u202eeno.' } as any;
  expect(lockProblem(c, 'Oak')).toMatch(/^There are hidden characters/);
  expect(lockProblem({ ...c, text: 'We pay one ⚑.' }, 'Oak')).toMatch(/can’t show ⚑/);
});
