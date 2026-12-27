'use client';

import { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { Contact, db } from '../packages/storage/src/db';
import { CustomerGroup, groupFinder, GroupRecords } from '../packages/storage/src/customerGroups';

/** The saved groups, and a function that says who's in one. Null until everything's been read. */
export function useGroups(contacts: Contact[]): { groups: CustomerGroup[]; find: ReturnType<typeof groupFinder> } | null {
  const [d, setD] = useState<(GroupRecords & { groups: CustomerGroup[] }) | null>(null);
  useEffect(() => {
    const s = liveQuery(async () => {
      const [groups, calls, quotes, invoices, invites, responses] = await Promise.all([db.customerGroups.toArray(), db.callLogs.toArray(), db.quotes.toArray(), db.invoices.toArray(), db.surveyInvites.toArray(), db.surveyResponses.toArray()]);
      return { groups: groups.sort((a, b) => a.name.localeCompare(b.name)), calls, quotes, invoices, invites, responses };
    }).subscribe({ next: setD, error: () => {} });
    return () => s.unsubscribe();
  }, []);
  return useMemo(() => d && { groups: d.groups, find: groupFinder(contacts, d) }, [d, contacts]);
}
