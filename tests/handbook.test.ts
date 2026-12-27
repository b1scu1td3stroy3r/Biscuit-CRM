import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../packages/storage/src/db';
import { blocks, cleanPage, findPages, markRead, mayWrite, removePage, savePage, toRead, whoRead } from '../packages/storage/src/handbook';
import { SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';

const person = (id: number, name: string, tier = 'Staff', department = 'Operations', status = 'Active') => ({ id, name, role: '', email: '', department, tier, status, xp: 0, level: 1, dealsClosed: 0, handoverActive: false }) as any;
const boss = person(1, 'Ann', 'Director'), bob = person(2, 'Bob'), cat = person(3, 'Cat', 'Staff', 'HR'), gone = person(4, 'Gone', 'Staff', 'Operations', 'Dormant'), lead = person(5, 'Lee', 'Team Leader');
beforeEach(async () => { for (const t of db.tables) await t.clear(); await db.employees.bulkAdd([boss, bob, cat, gone, lead]); });
const reads = () => db.handbookReads.toArray(), pages = () => db.handbook.toArray();

describe('writing it', () => {
  it('is for managers, HR and the MD, by the roster', async () => {
    expect([boss, bob, cat, lead, person(9, 'M', 'Staff', 'MD'), person(9, 'M', 'Manager'), null].map(mayWrite)).toEqual([true, false, true, false, true, true, false]);
    await expect(savePage({ ...bob, tier: 'Director' }, { title: 'x', body: 'y' })).rejects.toThrow('Only managers');
    const p = await savePage(cat, { title: ' Lock  up ', body: ' x ' }); expect(p).toMatchObject({ title: 'Lock up', body: 'x', version: 1, by: 'Cat', publishedAt: undefined });
    await expect(removePage(bob, p.id)).rejects.toThrow('Only managers'); await expect(savePage({ ...bob, id: 99 }, { title: 'x', body: 'y' })).rejects.toThrow('Only managers');
  });
  it('keeps drafts here until they’re published', async () => {
    const spec = SYNCED_TABLES.find((s) => s.table === 'handbook')!; let p = await savePage(boss, { title: 'A', body: '', mustRead: true });
    expect([spec.isPrivate!(p), toRead([p], [], bob)]).toEqual([true, []]); await expect(savePage(boss, { title: 'A', body: ' ' }, { id: p.id, seen: p.updatedAt, publish: true })).rejects.toThrow('Write the page');
    await expect(markRead(bob, p)).rejects.toThrow('isn’t here');
    p = await savePage(boss, { title: 'A', body: 'b' }, { id: p.id, seen: p.updatedAt, publish: true }); expect([spec.isPrivate!(p), p.version]).toEqual([false, 1]);
    await expect(savePage(boss, { title: 'A', body: '' }, { id: p.id, seen: p.updatedAt })).rejects.toThrow('Write the page');
  });
  it('won’t let one tab undo another', async () => { const p = await savePage(boss, { title: 'A', body: 'b' }); await savePage(cat, { title: 'A', body: 'c' }, { id: p.id, seen: p.updatedAt }); await expect(savePage(boss, { title: 'A', body: 'd' }, { id: p.id, seen: p.updatedAt })).rejects.toThrow('changed this page'); });
});

describe('who’s read it', () => {
  it('counts each person once, for the version they read', async () => {
    let p = await savePage(boss, { title: 'Fire', body: 'Go left', mustRead: true }, { publish: true });
    await Promise.all([markRead(bob, p), markRead(bob, p)]); expect(await db.handbookReads.count()).toBe(1);
    expect([toRead(await pages(), await reads(), bob).length, toRead(await pages(), await reads(), cat).length]).toEqual([0, 1]);
    expect(whoRead(p, await reads(), await db.employees.toArray())).toMatchObject({ read: [{ name: 'Bob' }], not: ['Ann', 'Cat', 'Lee'] }); // not whoever's left
    p = await savePage(boss, { title: 'Fire', body: 'Go left.', mustRead: true }, { id: p.id, seen: p.updatedAt }); expect([p.version, p.old, toRead([p], await reads(), bob).length]).toEqual([1, [], 0]); // a spelling fix
    const seen = p; p = await savePage(boss, { title: 'Fire', body: 'Go right', mustRead: true }, { id: p.id, seen: p.updatedAt, again: true });
    expect([p.version, p.old.map((o) => [o.version, o.body]), toRead([p], await reads(), bob).length]).toEqual([2, [[1, 'Go left.']], 1]);
    await expect(markRead(bob, seen)).rejects.toThrow('just been changed'); await markRead(bob, p); expect(toRead([p], await reads(), bob)).toEqual([]);
    await removePage(boss, p.id); expect([await db.handbook.count(), await db.handbookReads.count()]).toEqual([0, 0]);
  });
  it('asks only for pages that have to be read', async () => { const p = await savePage(boss, { title: 'Tips', body: 'b' }, { publish: true }); expect(toRead([p], [], bob)).toEqual([]); });
});

describe('how a page is drawn', () => {
  it('understands headings, lists, bold and links', () => expect(blocks('## Hi\nOne\ntwo\n\nThree **now**\n- a\n- b\n1. x\n2) see https://a.example/b.\n\n- c')).toEqual([
    { kind: 'heading', lines: [[{ text: 'Hi' }]] }, { kind: 'para', lines: [[{ text: 'One' }], [{ text: 'two' }]] }, { kind: 'para', lines: [[{ text: 'Three ' }, { text: 'now', bold: true }]] }, { kind: 'bullets', lines: [[{ text: 'a' }], [{ text: 'b' }]] },
    { kind: 'steps', lines: [[{ text: 'x' }], [{ text: 'see ' }, { text: 'https://a.example/b', link: 'https://a.example/b' }, { text: '.' }]] }, { kind: 'bullets', lines: [[{ text: 'c' }]] }]));
  it('never makes a link of anything but https', () => { for (const s of ['javascript:alert(1)', 'http://x.example', '<img src=x onerror=alert(1)>', 'https://x.example/"onx=1']) for (const b of blocks(s).flatMap((x) => x.lines.flat())) if (b.link) expect(b.link).toBe('https://x.example/'); });
  it('trusts nothing from another computer', () => { for (const bad of [null, {}, { id: 'x', title: 't' }]) expect(cleanPage(bad)).toBeNull(); expect(cleanPage({ id: 'x', title: '', body: 'b', version: -1, old: [{ title: 5 }, { title: 'a', body: 'b', version: 'x' }] })).toMatchObject({ title: 'Untitled', version: 1, old: [{ version: 1 }] }); });
  it('finds every word', () => expect(findPages([{ title: 'Sick days', topic: 'Time off', body: 'Ring Ann' }, { title: 'Keys', body: '' }] as any, 'TIME ann').map((p) => p.title)).toEqual(['Sick days']));
});
