import { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { db, TeamKPI } from '../packages/storage/src/db';
import { loadLeaveSettings, ourBankHolidays } from '../packages/storage/src/leaveSettings';
import type { TargetRecords } from '../packages/storage/src/targets';

export interface TargetData { targets: TeamKPI[]; records: TargetRecords; workDays: number[]; bankHolidays: Set<string>; today: string }

/** Targets and everything they're counted from, kept up to date. */
export function useTargets(): TargetData | null {
  const [data, setData] = useState<Omit<TargetData, 'workDays' | 'bankHolidays'> | null>(null);
  const [week, setWeek] = useState<Pick<TargetData, 'workDays' | 'bankHolidays'> | null>(null);
  useEffect(() => { Promise.all([loadLeaveSettings(), ourBankHolidays()]).then(([s, bankHolidays]) => setWeek({ workDays: s.workDays, bankHolidays })).catch(() => setWeek({ workDays: [1, 2, 3, 4, 5], bankHolidays: new Set() })); }, []);
  useEffect(() => {
    const sub = liveQuery(async () => {
      const [targets, quotes, orders, invoices, jobs, contacts, calls, tickets, itTickets, people] = await Promise.all([
        db.teamKpis.toArray(), db.quotes.toArray(), db.table('dispatchOrders').toArray(), db.invoices.toArray(), db.jobs.toArray(), db.contacts.toArray(),
        db.callLogs.toArray(), db.customerTickets.toArray(), db.itTickets.toArray(), db.employees.toArray(),
      ]);
      return { targets, records: { quotes, orders, invoices, jobs, contacts, calls, tickets, itTickets, people }, today: new Date().toLocaleDateString('sv-SE') };
    }).subscribe({ next: setData, error: (e) => console.warn('Targets couldn’t be read', e) });
    return () => sub.unsubscribe();
  }, []);
  return data && week ? { ...data, ...week } : null;
}
