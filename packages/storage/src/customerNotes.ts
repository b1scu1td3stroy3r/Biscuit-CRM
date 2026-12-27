// packages/storage/src/customerNotes.ts
//
// Adding to the notes on a customer, which is also their deal. The notes are
// read and added to in one step, so a note someone else has just added, or one
// that arrived through team sync, is never written over.

import { db } from './db';

export type NoteKind = 'NOTE' | 'EMAIL';
export async function addCustomerNote(contactId: number, text: string, kind: NoteKind = 'NOTE', now = new Date().toISOString()): Promise<string> {
  const said = text.trim();
  if (!said) throw new Error('Write something first.');
  return db.transaction('rw', db.contacts, db.outbox, async () => {
    const c = await db.contacts.get(contactId);
    if (!c) throw new Error('That customer isn’t here any more.');
    const internalNotes = `${c.internalNotes || ''}\n[${kind} ${now.slice(0, 16).replace('T', ' ')}]: ${said}`;
    await db.contacts.update(contactId, { internalNotes, synced: false, updatedAt: now });
    await db.outbox.add({ type: 'UPDATE', table: 'contacts', payload: { id: contactId, internalNotes, updatedAt: now }, timestamp: Date.parse(now) });
    return internalNotes;
  });
}
