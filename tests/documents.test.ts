import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../packages/storage/src/db';
import { cleanDoc, cleanLink, Doc, due, fileName, findDocs, KEEP, kindOf, MAX_BYTES, openable, placeOf, readFile, showSize, toBase64 } from '../packages/storage/src/documents';
import { mayRemove, removeDoc, saveDoc } from '../packages/storage/src/documentStore';
import { briefing } from '../packages/storage/src/briefing';
import { ENTITY_LABELS, SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';

const b = (...x: (string | number[])[]) => new Uint8Array(x.flatMap((p) => (typeof p === 'string' ? [...new TextEncoder().encode(p)] : p)));
const PDF = b('%PDF-1.7 hello'), PNG = b([0x89], 'PNG\r\n', [0x1a], '\n....'), JPG = b([0xff, 0xd8, 0xff, 0xe0, 1, 2]), ZIP = [0x50, 0x4b, 3, 4];
const T = '2027-03-10', ann = { name: 'Ann', manages: true }, bob = { name: 'Bob', manages: false };

describe('what a file really is', () => {
  it('goes by what’s in it, not its name', () => {
    expect([kindOf(PDF, 'x.exe'), kindOf(PNG, 'x.pdf'), kindOf(JPG, 'a'), kindOf(b('RIFF1234WEBPVP8'), 'x'), kindOf(b(ZIP, 'word/document.xml'), 'a.DOCX'), kindOf(b(ZIP, 'xl/workbook.xml'), 'a.xlsx'), kindOf(b(ZIP, 'ppt/x'), 'a.pptx'), kindOf(b(ZIP, 'mimetypeapplication/vnd.oasis.opendocument.text'), 'a.odt'), kindOf(b('a,b\n1,£2'), 'x.csv'), kindOf(b('hi'), 'x.TXT')]).toEqual(['pdf', 'png', 'jpg', 'webp', 'docx', 'xlsx', 'pptx', 'odt', 'csv', 'txt']);
  });
  it('refuses anything that could run', () => {
    for (const [bytes, name] of [[b('MZ....'), 'invoice.pdf'], [b('<html><script>'), 'a.html'], [b('<svg onload=x>'), 'a.svg'], [b('<svg onload=x>'), 'a.png'], [b(ZIP, 'word/document.xml word/vbaProject.bin'), 'a.docx'], [b(ZIP, 'word/x'), 'a.docm'], [b(ZIP, 'evil.exe'), 'a.zip'], [b(ZIP, 'evil.exe'), 'a.docx'], [b('RIFF1234WAVE'), 'a.webp'], [b('x', [0], 'y'), 'a.txt'], [b([0xff, 0xfe, 0x41]), 'a.csv'], [b('#!/bin/sh'), 'run.sh']] as const) expect(kindOf(bytes, name), name).toBeNull();
    expect(() => readFile(b('MZ'), 'a.exe', 'Ann')).toThrow('without macros'); expect(() => readFile(b(), 'a.txt', 'Ann')).toThrow('empty'); expect(() => readFile(new Uint8Array(MAX_BYTES + 1), 'a.pdf', 'Ann')).toThrow('add a link');
  });
  it('opens one only while it’s still what it says', () => {
    const ok = { data: toBase64(PDF) }, info = { name: 'Policy', kind: 'pdf' as const };
    expect(openable(ok, info)).toMatchObject({ name: 'Policy.pdf', mime: 'application/pdf', picture: false }); expect(openable({ data: toBase64(PNG) }, { name: 'a.exe', kind: 'png' })).toMatchObject({ name: 'a.exe.png', picture: true });
    for (const bad of [undefined, { data: toBase64(b('<script>')) }, { data: toBase64(PNG) }, { data: 'javascript:alert(1)' }, { data: 5 as any }, { data: `${toBase64(PDF)}"` }, { data: 'A'.repeat(2_000_004) }]) expect(openable(bad, info)).toBeNull();
  });
  it('gives files names that are safe to save', () => expect(['../../etc/passwd.pdf', 'a\u202Efdp.exe', 'Ann’s <b>policy</b>.pdf', '...', 'Zürich, 2027.pdf'].map(fileName)).toEqual(['etc passwd', 'a fdp', 'Ann s b policy b', 'Document', 'Zürich 2027']));
  it('survives a big one', () => { const big = new Uint8Array(MAX_BYTES).fill(1); big.set(PDF); const r = readFile(big, 'a.pdf', 'A'); expect(openable({ data: r.data }, r.info)!.bytes.length).toBe(MAX_BYTES); });
});

describe('links', () => {
  it('have to be https, with no password in them', () => {
    for (const bad of ['http://x.com', 'ftp://x.example/a', 'javascript:alert(1)', 'data:text/html,x', 'https://me:pw@x.com', 'https://me@x.com', 'x.com', 'https://localhost', ' ', null, 5, `https://x.com/${'a'.repeat(2000)}`]) expect(cleanLink(bad), String(bad).slice(0, 40)).toBeNull();
    expect(cleanLink(' https://drive.google.com/file/d/1 ')).toBe('https://drive.google.com/file/d/1');
  });
  it('say where they go, and aren’t fooled by lookalikes', () => expect(['https://docs.google.com/x', 'https://acme.sharepoint.com/x', 'https://1drv.ms/x', 'https://drive.google.com.evil.example/x', 'https://notsharepoint.com/x'].map(placeOf)).toEqual(['Google Drive', 'SharePoint', 'OneDrive', 'drive.google.com.evil.example', 'notsharepoint.com']));
});

describe('keeping them', () => {
  beforeEach(async () => { for (const t of db.tables) await t.clear(); });
  const file = (name = 'policy.pdf', bytes = PDF) => ({ bytes, name });
  const add = (o = {}, f: any = file()) => saveDoc(bob, { title: 'Public liability', ...o }, { file: f });

  it('needs a name, and a file or a link', async () => {
    await expect(add({ title: ' ' })).rejects.toThrow('name'); await expect(add({}, undefined).then(() => saveDoc(bob, { title: 'x' }))).rejects.toThrow('Add a file');
    await expect(add({ link: 'http://x.com' })).rejects.toThrow('https'); await expect(add({ reviewOn: '2027-02-31' })).rejects.toThrow('real date');
  });
  it('keeps the last few versions, and nothing more', async () => {
    let d = await add();
    for (let i = 1; i < KEEP + 2; i++) d = await saveDoc(ann, { title: d.title }, { id: d.id, seen: d.updatedAt, file: file(`v${i}.pdf`) });
    expect([d.files.length, d.files[0].name, d.files[0].by, d.by]).toEqual([KEEP, `v${KEEP + 1}`, 'Ann', 'Bob']);
    expect((await db.docFiles.toArray()).map((f) => f.id).sort()).toEqual(d.files.map((f) => f.id).sort());
  });
  it('won’t let one tab undo another', async () => {
    const d = await add(); await saveDoc(ann, { title: 'New' }, { id: d.id, seen: d.updatedAt });
    await expect(saveDoc(bob, { title: 'Old' }, { id: d.id, seen: d.updatedAt, file: file() })).rejects.toThrow('changed this'); expect(await db.docFiles.count()).toBe(1);
  });
  it('keeps private ones, and their files, out of team sync', async () => {
    const spec = (t: string) => SYNCED_TABLES.find((s) => s.table === t)!, priv = async (d: Doc) => [spec('documents').isPrivate!((await db.documents.get(d.id))!), ...(await db.docFiles.where('docId').equals(d.id).toArray()).map((f) => spec('docFiles').isPrivate!(f))];
    let d = await add({ onlyHere: true }); expect(await priv(d)).toEqual([true, true]);
    d = await saveDoc(bob, { title: 'x', onlyHere: true }, { id: d.id, seen: d.updatedAt, file: file() }); expect(await priv(d)).toEqual([true, true, true]);
    d = await saveDoc(bob, { title: 'x' }, { id: d.id, seen: d.updatedAt }); expect(await priv(d)).toEqual([false, false, false]);
    d = await saveDoc(bob, { title: 'x', onlyHere: true }, { id: d.id, seen: d.updatedAt }); expect(await priv(d)).toEqual([true, true, true]); // never shared, so it can still come back
    d = await saveDoc(bob, { title: 'x' }, { id: d.id, seen: d.updatedAt }); await db.documents.update(d.id, { syncId: 's' } as any);
    await expect(saveDoc(bob, { title: 'x', onlyHere: true }, { id: d.id, seen: d.updatedAt })).rejects.toThrow('already been shared');
    for (const t of ['document', 'documentFile', 'handbookPage', 'handbookRead']) expect(ENTITY_LABELS[t]).toBeTruthy();
  });
  it('lets whoever added it, or a manager, delete it, with its files', async () => {
    const d = await add(), other = await add(); await expect(removeDoc({ name: 'Cat', manages: false }, d.id)).rejects.toThrow('Only a manager'); expect(mayRemove({ name: '', manages: false }, { by: '' })).toBe(false);
    await removeDoc(bob, d.id); await removeDoc(ann, other.id); expect([await db.documents.count(), await db.docFiles.count()]).toEqual([0, 0]);
  });
});

describe('finding them', () => {
  const doc = (id: string, o: Partial<Doc> = {}): Doc => ({ id, title: id, files: [], by: 'A', createdAt: '', updatedAt: '', ...o });
  it('looks everywhere it should', () => {
    const l = [doc('Van 10', { folder: 'Vans' }), doc('Van 2', { folder: 'Vans' }), doc('Lease', { aboutName: 'Mill Café', link: 'https://drive.google.com/x' }), doc('Gas', { files: [{ id: 'f', name: 'cert-77', kind: 'pdf', size: 1, at: '', by: '' }] })];
    const f = (w: string, folder: string | null = null) => findDocs(l, w, folder).map((d) => d.id);
    expect([f('van'), f('MILL lease'), f('77'), f('google'), f('', 'Vans'), f('gas', 'Vans'), f('', 'Not in a folder')]).toEqual([['Van 2', 'Van 10'], ['Lease'], ['Gas'], ['Lease'], ['Van 2', 'Van 10'], [], ['Gas', 'Lease']]);
  });
  it('says what’s due, here and in what needs your attention', () => {
    expect(['2027-03-09', '2027-03-10', '2027-04-09', '2027-04-10', undefined].map((reviewOn) => due({ reviewOn }, T))).toEqual(['now', 'now', 'soon', null, null]);
    const r = { quotes: [], invoices: [], contacts: [], orders: [], jobs: [], repeats: [], ledger: [], stock: [], tickets: [], boards: [], team: [], leave: [], work: [], pattern: { workDays: [1, 2, 3, 4, 5], bankHolidays: [], hoursPerDay: 7 }, documents: [doc('Insurance', { reviewOn: '2027-03-20' }), doc('Gas', { reviewOn: '2027-03-01', aboutName: 'Mill' }), doc('Fine', { reviewOn: '2028-01-01' })] } as any;
    expect(briefing(r, T, false).map((p) => [p.level, p.what, p.why])).toEqual([['now', 'Gas needs looking at', 'For Mill. Its date was 01/03/2027.'], ['soon', 'Insurance will soon need looking at', 'Its date is 20/03/2027.']]);
  });
  it('trusts nothing from another computer', () => {
    for (const bad of [null, 5, {}, { id: 1, title: 'x' }, { id: 'x' }]) expect(cleanDoc(bad)).toBeNull();
    expect(cleanDoc({ id: 'x', title: 'T', link: 'javascript:alert(1)', files: [{ id: 'f', kind: 'constructor' }, { id: 'g', kind: 'pdf', size: 'x', name: 5 }, null], reviewOn: 'soon', contactId: 'c' })).toMatchObject({ link: undefined, reviewOn: undefined, contactId: undefined, by: 'Someone', files: [{ id: 'g', name: 'Document', size: 0 }] });
  });
  it('shows sizes people can read', () => expect([12, 45_600, 1_250_000].map(showSize)).toEqual(['12 bytes', '46 KB', '1.3 MB']));
});
