import { saveShown } from '../packages/storage/src/saveShown';
import { db } from '../packages/storage/src/db';
import { describe, expect, it } from 'vitest';
import { suggestApps } from '../packages/storage/src/boardApps';
import { lockProblem } from '../packages/storage/src/contracts';
import { riskyWords } from '../packages/storage/src/recruitment';
import { findScan, readScan } from '../packages/storage/src/warehouse';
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
  expect(all.filter((x) => /costses|settingses|backs\b|to rings|\ba courses|for a course$|somebody’s/.test(x))).toEqual([]);
  // No “costses”, “settingses” or “page reads”.
  expect(all.filter((x) => /(?:sses|gses|tses|lses|spents|backs|oweds|goings|flowss|to rings|a courses|a documents)\b/.test(x))).toEqual([]);
  expect([several('Project’s costs'), several('Ring-back settings'), several('How a goal’s going'), several('Room or kit')]).toEqual(['project costs', 'ring-back settings', 'how goals are going', 'rooms and kit']);
  expect([several('Item for hire'), several('Reply from the portal'), several('Shelf')]).toEqual(['items for hire', 'replies from the portal', 'shelves']);
});
it('names hidden characters instead of printing them', () => {
  const c = { title: 'Work', side: 'customer', partyName: 'Pat', text: 'We pay \u202eeno.' } as any;
  expect(lockProblem(c, 'Oak')).toMatch(/^There are hidden characters/);
  expect(lockProblem({ ...c, text: 'We pay one ⚑.' }, 'Oak')).toMatch(/can’t show ⚑/);
});
it('points out remarks about age, and not ordinary words', () => {
  for (const t of ['He seemed too old, about 60', 'In her late fifties', '58 years old', 'aged 24', 'nearly at retirement']) expect(riskyWords(t)).toContain('age');
  for (const t of ['Old school sign writing', 'Two years on the job', 'Managed 24 people', 'Good at engaging customers']) expect(riskyWords(t)).toEqual([]);
});
it('finds a shelf by its name, if only one has it', () => {
  const at = (id: string, site: string, name: string, x = {}) => ({ id, site, name, barcode: `BIN-${id}`, updatedAt: '', ...x });
  const items = [{ sku: 'A-02' }] as any, two = [at('1', 'Unit 1', 'A-01'), at('2', 'Unit 1', 'A-02'), at('3', 'Van', 'Top'), at('4', 'Unit 2', 'Top')];
  const find = (t: string, places = two) => findScan(readScan(t), items, places);
  expect(find('a-01').place?.id).toBe('1');
  expect(find('Unit 2, Top').place?.id).toBe('4');
  expect(find('A-02')).toMatchObject({ item: { sku: 'A-02' } }); // an item comes first, as before
  expect(find('Top').place).toBeUndefined();
  expect(find('a-01', [at('1', 'Unit 1', 'A-01', { retired: true })]).place).toBeUndefined();
});
it('saving a person from a screen that was open before the first sync keeps their sync ID', async () => {
  const id = await db.employees.add({ name: 'Priya', role: 'Sales' } as any), shown = (await db.employees.get(id))!;
  await db.employees.update(id, { syncId: 'S1', syncHash: 'H' } as any);
  await saveShown(db.employees, { ...shown, role: 'Manager' });
  expect(await db.employees.get(id)).toMatchObject({ role: 'Manager', syncId: 'S1', syncHash: 'H' });
  await saveShown(db.employees, { ...shown, syncVersion: 'older', syncId: 'S1' } as any); // what the screen had is kept, so a clash still shows
  expect(await db.employees.get(id)).toMatchObject({ syncVersion: 'older' });
});
