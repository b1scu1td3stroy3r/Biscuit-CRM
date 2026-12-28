'use client';

import { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import type { OwnField } from '../packages/storage/src/ownFields';
import { scoreBook } from '../packages/storage/src/ownFieldStore';
import { scoreFields } from '../packages/storage/src/leadScoring';
import { dayOf, withWorked } from '../packages/storage/src/workedOut';
import { Contact, db } from '../packages/storage/src/db';
import { CustomerGroup, groupFinder, GroupRecords } from '../packages/storage/src/customerGroups';

/** The saved groups, and a function that says who's in one. Null until everything's been read. */
export function useGroups(contacts: Contact[]): { groups: CustomerGroup[]; /** With the ones that work themselves out. */ fields: OwnField[]; valuesOf: (c: Contact) => Record<string, unknown>; find: ReturnType<typeof groupFinder> } | null {
  const [d, setD] = useState<(GroupRecords & { groups: CustomerGroup[]; fields: OwnField[] }) | null>(null);
  useEffect(() => {
    const s = liveQuery(async () => {
      const [groups, calls, quotes, invoices, invites, responses, scoring] = await Promise.all([db.customerGroups.toArray(), db.callLogs.toArray(), db.quotes.toArray(), db.invoices.toArray(), db.surveyInvites.toArray(), db.surveyResponses.toArray(), scoreBook()]);
      return { groups: groups.sort((a, b) => a.name.localeCompare(b.name)), calls, quotes, invoices, invites, responses, scoring, fields: scoreFields(scoring) };
    }).subscribe({ next: setD, error: () => {} });
    return () => s.unsubscribe();
  }, []);
  return useMemo(() => d && { groups: d.groups, fields: d.fields, valuesOf: (c: Contact) => withWorked('customer', c, d.scoring!, dayOf(Date.now())), find: groupFinder(contacts, d) }, [d, contacts]);
}
