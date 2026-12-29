import { beforeEach, describe, expect, it } from 'vitest';
import { cleanPics, isPhoto, MAX_PIC, MAX_PICS, Pic, toBytes, toData } from '../packages/storage/src/boardPics';
import { addPic, dropPics, fetchPic, forBackup, Place, sendPics } from '../packages/storage/src/boardPicStore';
import { sealFile } from '../packages/storage/src/chatFiles';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { buildSnapshot, restoreSnapshot } from '../packages/storage/src/driveBackup';
import { hasChanged, loadForms, saveTeamForm, sendForm } from '../packages/storage/src/teamFormStore';
import { sumOf, TeamForm } from '../packages/storage/src/teamForms';
import { addItem, deleteItem, deleteWorkBoard, loadWorkBoards, saveWorkBoard, setItem } from '../packages/storage/src/workBoardStore';
import { cleanBoard, cleanItem, Field, showValue } from '../packages/storage/src/workBoards';

const mia = { id: 1, name: 'Mia', department: 'MD', tier: 'Director', status: 'Active' } as unknown as EmployeeProfile;
const sam = { id: 2, name: 'Sam', department: 'Sales', tier: 'Staff', status: 'Active' } as unknown as EmployeeProfile;
const jpeg = (n = 40, mark = 1) => toData(new Uint8Array([0xff, 0xd8, 0xff, ...Array.from({ length: n }, () => mark)]));
const F: Field[] = [{ id: 'p', name: 'Photos', type: 'photo' }, { id: 't', name: 'Text', type: 'text' }];
const make = (scope = 'company', more = {}) => saveWorkBoard(mia, { name: 'Vans', scope, fields: F, ...more });
const pics = async (id: string) => (await db.workItems.get(id))!.values?.p as Pic[] | undefined;
const DAY = 86_400_000;

/** A shared folder. */
function folder() {
  const files = new Map<string, any>(), s = { files, fail: false };
  const no = (kind: string) => ({ ok: false, error: { kind, message: 'No connection.' } }) as any;
  const at = (spaceId = 'one') => ({ spaceId, store: {
    putFile: async (sp: string, id: string, b: ArrayBuffer) => (s.fail ? no('offline') : (files.set(`${sp}/${id}`, b), { ok: true, value: undefined })),
    getFile: async (sp: string, id: string) => (s.fail ? no('offline') : files.has(`${sp}/${id}`) ? { ok: true, value: files.get(`${sp}/${id}`)! } : no('not_found')),
    dropFile: async (sp: string, id: string) => (s.fail ? no('offline') : (files.delete(`${sp}/${id}`), { ok: true, value: undefined })),
  } }) as unknown as Place;
  return Object.assign(s, { at });
}

beforeEach(async () => { for (const t of db.tables) await t.clear(); await db.employees.bulkAdd([{ ...mia }, { ...sam }]); });

describe('what an item holds', () => {
  const key = 'k'.repeat(43), p = (n: number) => ({ id: `${n}`.padStart(8, '0') + '-0000-4000-8000-000000000000', key });
  it('only a short list of photos, each checked', () => {
    expect(cleanPics([p(1), p(1), { ...p(2), data: 'x' }, null, 5, { id: '../x', key }, { id: p(3).id, key: 'short' }])).toEqual([p(1), p(2)]);
    expect([cleanPics([]), cleanPics('x'), cleanPics({ id: p(1).id, key }), cleanPics([null])]).toEqual([undefined, undefined, undefined, undefined]);
    expect(cleanPics(Array.from({ length: 20 }, (_, n) => p(n)))).toHaveLength(MAX_PICS);
    expect([showValue(F[0], [p(1)]), showValue(F[0], [p(1), p(2)])]).toEqual(['1 photo', '2 photos']);
  });
  it('the column’s kept beside the others, so an older version leaves it alone', async () => {
    const b = await make(), raw: any = await db.workBoards.get(b.id);
    expect([raw.fields.map((f: Field) => f.id), raw.links.map((f: any) => [f.id, f.type])]).toEqual([['t'], [['p', 'photo']]]);
    expect(cleanBoard({ ...raw, fields: [{ id: 'n', name: 'New', type: 'text' }] })!.fields.map((f) => f.id)).toContain('p');
  });
  it('a photo is a JPEG and not too big, whatever it says', async () => {
    expect(isPhoto(jpeg())).toBe(true);
    for (const bad of ['', 'data:text/html;base64,PHNjcmlwdD4=', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:image/jpeg;base64,PHNjcmlwdD4=', `${jpeg()}"><script>`, jpeg(MAX_PIC)]) { expect(isPhoto(bad)).toBe(false); await expect(addPic(bad)).rejects.toThrow(/couldn’t be used/); }
    expect(toData(toBytes(jpeg(70_000, 9)))).toBe(jpeg(70_000, 9));
    await addPic(jpeg());
    await expect(addPic(jpeg(), 100)).rejects.toThrow(/no more room/);
  });
  it('can be insisted on, and none counts as empty', async () => {
    const b = await make('company', { checks: { p: { must: true } } });
    await expect(addItem(mia, b.id, 'Van')).rejects.toThrow();
    const i = await addItem(mia, b.id, 'Van', { p: [await addPic(jpeg())] });
    await expect(setItem(mia, i.id, { field: 'p', value: [] })).rejects.toThrow();
    await expect(setItem(mia, i.id, { field: 'p', value: 'junk' })).rejects.toThrow(/isn’t a photo/);
    expect(await pics(i.id)).toHaveLength(1);
  });
});

describe('sending them', () => {
  it('goes encrypted to the shared folder once it’s on an item, and a colleague can open it', async () => {
    const s = folder(), b = await make(), p = await addPic(jpeg(500, 7));
    expect(await sendPics(s.at())).toBe(0); // not on anything yet
    const i = await addItem(mia, b.id, 'Van', { p: [p] });
    expect(await sendPics(s.at())).toBe(1);
    expect(await sendPics(s.at())).toBe(0);
    const sealed = Buffer.from(s.files.get(`one/${p.id}`) as string, 'base64');
    expect(sealed.length).toBeGreaterThan(500);
    expect(sealed.includes(Buffer.from([7, 7, 7, 7, 7, 7]))).toBe(false);
    await db.boardPics.clear(); // a colleague's computer
    expect(await fetchPic((await pics(i.id))![0], s.at())).toBe(jpeg(500, 7));
    s.files.clear();
    expect(await fetchPic(p, null)).toBe(jpeg(500, 7)); // kept, so it's not fetched again
  });
  it('one on a board that’s only yours never goes', async () => {
    const s = folder(), b = await make('personal:1');
    await addItem(mia, b.id, 'Mine', { p: [await addPic(jpeg())] });
    await sendPics(s.at());
    expect(s.files.size).toBe(0);
  });
  it('goes when a board that was only yours is shared', async () => {
    const s = folder(), b = await make('personal:1');
    await addItem(mia, b.id, 'Mine', { p: [await addPic(jpeg())] });
    await saveWorkBoard(mia, { name: 'Vans', scope: 'company', fields: F }, b.id);
    expect(await sendPics(s.at())).toBe(1);
  });
  it('waits if it can’t go, and goes again if the team moves to another space', async () => {
    const s = folder(), b = await make(), p = await addPic(jpeg());
    await addItem(mia, b.id, 'Van', { p: [p] });
    s.fail = true;
    expect(await sendPics(s.at())).toBe(0);
    expect(await db.boardPics.get(p.id)).toMatchObject({ state: 'waiting', problem: 'No connection.' });
    s.fail = false;
    expect([await sendPics(s.at()), await sendPics(s.at('two'))]).toEqual([1, 1]);
    expect(s.files.size).toBe(2);
  });
  it('one got back after a restore still goes to a new space', async () => {
    const s = folder(), b = await make(), p = await addPic(jpeg());
    await addItem(mia, b.id, 'Van', { p: [p] }); await sendPics(s.at());
    await db.boardPics.update(p.id, { data: undefined }); // as a backup leaves it
    await fetchPic(p, s.at());
    expect(await sendPics(s.at('two'))).toBe(1);
  });
  it('one that’s deleted while it’s going doesn’t stay in the folder', async () => {
    const s = folder(), b = await make(), p = await addPic(jpeg()), i = await addItem(mia, b.id, 'Van', { p: [p] }), at = s.at(), put = at.store.putFile;
    at.store.putFile = async (...x) => { await setItem(mia, i.id, { field: 'p', value: undefined }); return put(...x); };
    await sendPics(at); await sendPics(at);
    expect([s.files.size, await db.boardPics.count()]).toEqual([0, 0]);
  });
  it('what comes back is only opened if it’s the right photo', async () => {
    const s = folder(), b = await make(), p = await addPic(jpeg()), q = await addPic(jpeg(40, 2));
    await addItem(mia, b.id, 'Van', { p: [p, q] });
    await sendPics(s.at()); await db.boardPics.clear();
    s.files.set(`one/${p.id}`, s.files.get(`one/${q.id}`)!); // swapped
    await expect(fetchPic(p, s.at())).rejects.toThrow();
    s.files.set(`one/${p.id}`, (await sealFile(p.id, p.key, new TextEncoder().encode('<script>alert(1)</script>').buffer as ArrayBuffer)) as any);
    await expect(fetchPic(p, s.at())).rejects.toThrow(/isn’t a photo/);
    s.files.clear();
    await expect(fetchPic(p, s.at())).rejects.toThrow(/hasn’t arrived/);
    await expect(fetchPic(p, null)).rejects.toThrow(/team sync/);
  });
});

describe('deleting them', () => {
  const sent = async () => { const s = folder(), b = await make(), a = await addPic(jpeg()), c = await addPic(jpeg(40, 2)), i = await addItem(mia, b.id, 'Van', { p: [a, c] }); await sendPics(s.at()); expect(s.files.size).toBe(2); return { s, b, a, c, i }; };
  it('one that’s taken off goes from the shared folder too, even if it can’t straight away', async () => {
    const { s, a, c, i } = await sent();
    await setItem(mia, i.id, { field: 'p', value: [c] });
    s.fail = true; await sendPics(s.at()); expect(s.files.size).toBe(2);
    s.fail = false; await sendPics(s.at());
    expect([...s.files.keys()]).toEqual([`one/${c.id}`]);
    expect((await db.boardPics.toArray()).map((p) => p.id)).toEqual([c.id]);
    expect(a.id).not.toBe(c.id);
  });
  it('so do an item’s, a board’s, and a column’s', async () => {
    const one = await sent(); await deleteItem(mia, one.i.id); await sendPics(one.s.at()); expect(one.s.files.size).toBe(0);
    const two = await sent(); await deleteWorkBoard(mia, two.b.id); await sendPics(two.s.at()); expect(two.s.files.size).toBe(0);
    const three = await sent(); await saveWorkBoard(mia, { name: 'Vans', scope: 'company', fields: [F[1]] }, three.b.id); await sendPics(three.s.at()); expect(three.s.files.size).toBe(0);
    expect(await pics(three.i.id)).toBeUndefined();
  });
  it('changing something else leaves them', async () => {
    const { s, i } = await sent();
    await setItem(mia, i.id, { field: 't', value: 'x' }); await setItem(mia, i.id, { name: 'Lorry' }); await sendPics(s.at());
    expect([s.files.size, (await pics(i.id))!.length]).toEqual([2, 2]);
  });
  it('one that never went is just forgotten', async () => {
    const p = await addPic(jpeg()); await dropPics([p]);
    expect(await db.boardPics.count()).toBe(0);
  });
  it('one that was never put on anything goes after a week, and a colleague’s is fetched again after a month', async () => {
    const { s, a, i } = await sent(), loose = await addPic(jpeg());
    await sendPics(s.at(), Date.now() + 6 * DAY); expect(await db.boardPics.get(loose.id)).toBeTruthy();
    await sendPics(s.at(), Date.now() + 8 * DAY); expect(await db.boardPics.get(loose.id)).toBeUndefined();
    await db.boardPics.delete(a.id); await fetchPic(a, s.at());
    await sendPics(s.at(), Date.now() + 29 * DAY); expect(await db.boardPics.get(a.id)).toBeTruthy();
    await sendPics(null, Date.now() + 31 * DAY); expect(await db.boardPics.get(a.id)).toBeTruthy(); // nowhere to get it from
    await sendPics(s.at(), Date.now() + 31 * DAY);
    expect((await db.boardPics.toArray()).map((p) => p.state)).toEqual(['sent']); // the one added here stays
    expect(await pics(i.id)).toHaveLength(2);
  });
});

describe('backups', () => {
  it('hold every photo that’s nowhere else, and where to find the rest', async () => {
    const b = await make(), p = await addPic(jpeg(90, 3));
    await addItem(mia, b.id, 'Van', { p: [p] });
    const snap = await buildSnapshot();
    expect((snap.tables.boardPics as any[])[0].data).toBe(jpeg(90, 3));
    await db.boardPics.clear(); await restoreSnapshot(snap);
    expect(await fetchPic(p, null)).toBe(jpeg(90, 3));
    const row = { ...p, data: jpeg(), at: '', space: 'one' };
    expect(forBackup([{ ...row, state: 'sent' }, { ...row, state: 'here' }, { ...row, state: 'waiting' }, { ...row, state: 'drop' }], 'one').map((x) => !!x.data)).toEqual([false, false, true]);
    expect(forBackup([{ ...row, state: 'sent' }], 'two')[0].data).toBeTruthy(); // the team's moved, and it hasn't gone yet
    expect(forBackup([{ ...row, state: 'sent' }], undefined)[0].data).toBeTruthy(); // sync is off
  });
});

describe('on a form', () => {
  const form = (boardId: string): TeamForm => ({ id: 'f', boardId, name: 'Check', scope: 'company', questions: [{ field: 'p', must: true }], steps: [{ id: 's', who: { kind: 'rank', rank: 3 } }], updatedAt: '', updatedBy: '' });
  it('can be asked for, and swapping one after it’s sent shows', async () => {
    const b = await make(); await saveTeamForm(mia, form(b.id));
    await expect(sendForm(sam, { id: 'x1', formId: 'f', answers: { p: [] } })).rejects.toThrow(/needed/);
    const p = await addPic(jpeg()), q = await addPic(jpeg(40, 2));
    const i = await sendForm(sam, { id: 'x1', formId: 'f', answers: { p: [p] } }), [r] = await db.approvals.toArray();
    expect(r.said).toEqual([{ q: 'Photos', a: '1 photo' }]);
    expect(JSON.stringify(r)).not.toContain(p.key);
    expect(hasChanged(r, i)).toBe(false);
    expect(hasChanged(r, { ...i, values: { ...i.values, p: [q] } })).toBe(true);
    expect(sumOf({ name: 'x', values: { t: 'a' } }, ['t'])).toBe('["x",["t","a"]]'); // as it always was
  });
});

it('an item from anywhere is checked', () => {
  expect(cleanItem({ id: 'i', boardId: 'b', name: 'x', values: { p: [{ id: 'bad' }], t: 'ok' }, createdAt: '', updatedAt: '' }, F)!.values).toEqual({ t: 'ok' });
});
