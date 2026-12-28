// packages/storage/src/workedOutStore.ts
//
// Works out a saved record's formulas (workedOut.ts), for showing on screen.

import { db } from './db';
import { OwnOn, showOwn } from './ownFields';
import { OWN_TABLE, scoreBook } from './ownFieldStore';
import { Book, dayOf, worker, WorkedOut } from './workedOut';

export interface Worked { id: string; label: string; says: string; /** Why there's no answer. */ why?: string }

export function sayWorked(w: WorkedOut, a: ReturnType<ReturnType<typeof worker>>): Worked {
  if ('why' in a) return { id: w.id, label: w.label, says: '', why: a.why };
  return { id: w.id, label: w.label, says: w.type === 'tick' ? (a.v ? 'Yes' : 'No') : showOwn({ id: w.id, on: w.on, label: w.label, type: w.type }, { [w.id]: a.v }), ...(a.v === '' ? { why: 'Nothing to show' } : {}) };
}
export const answersFor = async (on: OwnOn): Promise<number> => (await scoreBook()).worked.filter((w) => w.on === on).length;
export async function answersOn(on: OwnOn, id: number | string): Promise<Worked[]> {
  const book = await scoreBook(), mine = book.worked.filter((w) => w.on === on);
  if (!mine.length) return [];
  const r = await db.table(OWN_TABLE[on]).get(id as any);
  if (!r) return [];
  const work = worker(on, r, book, dayOf(Date.now()));
  return mine.map((w) => sayWorked(w, work(w.id)));
}

const NAME: Record<OwnOn, (r: any) => string> = { customer: (r) => r.company || r.name, job: (r) => `${r.number} ${r.title}`, stock: (r) => r.name, supplier: (r) => r.name };
/** A formula tried on a few real records, whoever can give an answer first. Nothing is saved. */
export async function tryOn(w: WorkedOut, book: Book, most = 3): Promise<{ name: string; says: string; why?: string }[]> {
  const today = dayOf(Date.now()), rows = (await db.table(OWN_TABLE[w.on]).limit(500).toArray()).filter((r: any) => !r.isDeleted);
  const all = rows.map((r: any) => { const a = sayWorked(w, worker(w.on, r, book, today)(w.id)); return { name: String(NAME[w.on](r) || 'No name'), says: a.says, why: a.why }; });
  return [...all.filter((x) => x.says), ...all.filter((x) => !x.says)].slice(0, most);
}
