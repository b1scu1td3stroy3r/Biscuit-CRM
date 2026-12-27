// packages/storage/src/documentStore.ts
//
// Saves documents and their files. One that's kept on this computer has its
// files kept here too, so nothing in it is shared by team sync.

import { db } from './db';
import { newRecordId } from './contract/ids';
import { cleanInput, Doc, DocInput, docProblem, KEEP, readFile } from './documents';

/** `manages` is whether they can delete other people's. The screen decides, so this isn't a security boundary. */
export interface Me { name: string; manages: boolean }
export const mayRemove = (me: Me, d: Pick<Doc, 'by'>) => me.manages || (!!me.name && d.by === me.name);
const later = (was: string) => { const n = new Date().toISOString(); return n > was ? n : new Date(Date.parse(was) + 1).toISOString(); };

/** `file` becomes the newest version. `seen` is when the screen's copy was last saved, so two people on one computer can't undo each other. */
export async function saveDoc(me: Me, input: DocInput, o: { id?: string; seen?: string; file?: { bytes: Uint8Array; name: string } } = {}): Promise<Doc> {
  const file = o.file && readFile(o.file.bytes, o.file.name, me.name || 'Someone');
  return db.transaction('rw', db.documents, db.docFiles, async () => {
    const was = o.id ? await db.documents.get(o.id) : undefined;
    if (o.id && !was) throw new Error('That document isn’t here any more.');
    if (was && was.updatedAt !== o.seen) throw new Error('Someone’s changed this since you opened it. Go back and open it again.');
    const problem = docProblem(input, (was?.files.length ?? 0) + (file ? 1 : 0));
    if (problem) throw new Error(problem);
    const c = cleanInput(input), now = new Date().toISOString();
    if (c.onlyHere && was && !was.onlyHere && (was as { syncId?: string }).syncId) throw new Error('It’s already been shared with your team, so it can’t be kept on this computer now.');
    const files = [...(file ? [file.info] : []), ...(was?.files ?? [])];
    const row: Doc = { ...(was ?? { id: newRecordId(), by: me.name || 'Someone', createdAt: now }), ...c, files: files.slice(0, KEEP), updatedAt: was ? later(was.updatedAt) : now };
    await db.documents.put(row);
    if (file) await db.docFiles.add({ id: file.info.id, docId: row.id, data: file.data, onlyHere: c.onlyHere, createdAt: now });
    await db.docFiles.bulkDelete(files.slice(KEEP).map((f) => f.id));
    if (was && !!was.onlyHere !== !!c.onlyHere) await db.docFiles.where('docId').equals(row.id).modify({ onlyHere: c.onlyHere });
    return row;
  });
}

export async function removeDoc(me: Me, id: string): Promise<void> {
  await db.transaction('rw', db.documents, db.docFiles, async () => {
    const d = await db.documents.get(id);
    if (!d) return;
    if (!mayRemove(me, d)) throw new Error('Only a manager or whoever added it can delete it.');
    await db.documents.delete(id);
    await db.docFiles.where('docId').equals(id).delete();
  });
}
