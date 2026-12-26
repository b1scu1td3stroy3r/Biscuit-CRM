'use client';

// Requests staff raise from the Employee Hub. IT ones go to the IT Helpdesk and
// are shared through team sync. HR ones are confidential, and a team space is
// open to every department in it, so they stay on the computer they were
// written on: HR deals with them here if they use this computer, and otherwise
// they go to HR by email.

import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { db, EmployeeProfile, InternalTicket, ITTicket } from '../packages/storage/src/db';
import { loadTeamSyncSettings } from '../packages/storage/src/sync/teamSync';

export const hrEmailLink = (t: Pick<InternalTicket, 'ticketNumber' | 'subject' | 'details'>, to: string) =>
  `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(`${t.ticketNumber}: ${t.subject}`)}&body=${encodeURIComponent(t.details)}`;

const isMine = (t: { requesterName: string; requesterEmail: string }, me: EmployeeProfile) =>
  t.requesterEmail && me.email ? t.requesterEmail.toLowerCase() === me.email.toLowerCase() : t.requesterName === me.name;

export default function HubRequests({ me, handlesHr }: { me: EmployeeProfile; handlesHr: boolean }) {
  const [it, setIt] = useState<ITTicket[]>([]);
  const [hr, setHr] = useState<InternalTicket[]>([]);
  const [hrEmail, setHrEmail] = useState('');
  useEffect(() => {
    const sub = liveQuery(() => Promise.all([db.itTickets.toArray(), db.internalTickets.where('type').equals('HR').toArray(), db.employees.toArray()])).subscribe({
      next: ([a, b, staff]) => {
        setIt(a); setHr(b);
        setHrEmail(staff.find((e) => e.department === 'HR' && e.email && e.status !== 'Dormant')?.email || '');
      },
      error: () => {},
    });
    return () => sub.unsubscribe();
  }, []);

  const newest = <T extends { createdAt: string }>(rows: T[]) => [...rows].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const myIt = newest(it.filter((t) => isMine(t, me)));
  const hrShown = newest(handlesHr ? hr : hr.filter((t) => isMine(t, me)));
  const setStatus = (t: InternalTicket, status: InternalTicket['status']) => db.internalTickets.update(t.id!, { status, assignedTo: me.name, updatedAt: new Date().toISOString() });

  return (
    <div className="space-y-5 pt-4 border-t border-slate-800 text-xs">
      <section aria-label="My IT requests" className="space-y-2">
        <h4 className="font-semibold text-slate-200">My IT requests</h4>
        {!loadTeamSyncSettings()?.enabled && <p className="text-slate-500">Team sync is off, so only this computer has these. Switch it on (Tools → Team sync) for IT to see them on theirs.</p>}
        {myIt.length === 0 && <p className="text-slate-500">None yet.</p>}
        {myIt.map((t) => (
          <div key={t.id} className="flex items-center justify-between gap-3 p-2.5 rounded-lg border border-slate-800 bg-slate-950/40">
            <span className="text-slate-200"><span className="font-mono text-indigo-300">{t.ticketNumber}</span> {t.title}</span>
            <span className="text-slate-400 whitespace-nowrap">{t.status}{t.assignedTechName ? `, with ${t.assignedTechName}` : ''}</span>
          </div>
        ))}
      </section>

      <section aria-label="HR requests" className="space-y-2">
        <h4 className="font-semibold text-slate-200">{handlesHr ? 'HR requests on this computer' : 'My HR requests'}</h4>
        <p className="text-slate-500">HR requests are confidential, so they stay on this computer and aren’t shared through team sync. If HR works on another computer, email it to them.</p>
        {hrShown.length === 0 && <p className="text-slate-500">None yet.</p>}
        {hrShown.map((t) => (
          <div key={t.id} className="p-2.5 rounded-lg border border-slate-800 bg-slate-950/40 space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-slate-200"><span className="font-mono text-indigo-300">{t.ticketNumber}</span> {t.subject}{handlesHr ? <span className="text-slate-500"> from {t.requesterName}</span> : null}</span>
              <span className="flex items-center gap-2">
                <a href={hrEmailLink(t, hrEmail)} className="underline text-sky-300">Email to HR</a>
                {handlesHr ? (
                  <select aria-label={`Status of ${t.ticketNumber}`} value={t.status} onChange={(e) => setStatus(t, e.target.value as InternalTicket['status'])} className="bg-slate-950 border border-slate-800 rounded-lg px-2 py-1 text-slate-200">
                    {(['Open', 'In Review', 'Resolved', 'Closed'] as const).map((s) => <option key={s}>{s}</option>)}
                  </select>
                ) : <span className="text-slate-400">{t.status}</span>}
              </span>
            </div>
            <p className="text-slate-400 whitespace-pre-wrap">{t.details}</p>
          </div>
        ))}
      </section>
    </div>
  );
}
