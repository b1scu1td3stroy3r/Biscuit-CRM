'use client';

// The organisation chart, drawn live from the staff roster's reporting lines
// (each person's manager, set in Org Roster). Anyone can view it.

import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { dayHere } from '../packages/storage/src/country';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { OrgNode, orgTree } from '../packages/storage/src/leave';

function Card({ p, onLeave }: { p: EmployeeProfile; onLeave: boolean }) {
  return (
    <div className="inline-block min-w-[150px] max-w-[190px] px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-left">
      <div className="text-xs font-bold text-white truncate">{p.name}</div>
      <div className="text-[10px] text-slate-400 truncate">{p.role || p.tier}</div>
      <div className="text-[10px] text-slate-500 truncate">{p.department}{onLeave ? ' · on leave today' : ''}</div>
    </div>
  );
}

function Branch({ node, offToday, index = 0, count = 1, root = false }: { node: OrgNode; offToday: Set<number>; index?: number; count?: number; root?: boolean }) {
  return (
    <li className={`relative flex flex-col items-center px-2 ${root ? '' : 'pt-4 before:absolute before:top-0 before:left-1/2 before:w-px before:h-4 before:bg-slate-700'}`}>
      {!root && count > 1 && <span aria-hidden="true" className={`absolute top-0 h-px bg-slate-700 ${index === 0 ? 'left-1/2 right-0' : index === count - 1 ? 'left-0 right-1/2' : 'left-0 right-0'}`} />}
      <Card p={node.person as EmployeeProfile} onLeave={node.person.id != null && offToday.has(node.person.id)} />
      {node.reports.length > 0 && (
        <ul className="relative flex justify-center pt-4 before:absolute before:top-0 before:left-1/2 before:w-px before:h-4 before:bg-slate-700">
          {node.reports.map((r, i) => <Branch key={r.person.id ?? r.person.name} node={r} offToday={offToday} index={i} count={node.reports.length} />)}
        </ul>
      )}
    </li>
  );
}

export default function OrgChart() {
  const [staff, setStaff] = useState<EmployeeProfile[] | null>(null);
  const [offToday, setOffToday] = useState<Set<number>>(new Set());
  useEffect(() => {
    const a = liveQuery(() => db.employees.toArray()).subscribe({ next: setStaff, error: () => setStaff([]) });
    const t = dayHere();
    const b = liveQuery(() => db.leaveRequests.toArray()).subscribe({
      next: list => setOffToday(new Set(list.filter(r => r.status === 'Approved' && r.startDate <= t && r.endDate >= t && r.employeeId != null).map(r => r.employeeId!))),
      error: () => {},
    });
    return () => { a.unsubscribe(); b.unsubscribe(); };
  }, []);
  if (!staff) return <div className="p-6 text-xs text-slate-400">Loading…</div>;
  const tree = orgTree(staff as any);
  const unmanaged = tree.filter(n => n.reports.length === 0);
  const tops = tree.filter(n => n.reports.length > 0);
  if (!staff.length) return <div className="p-10 text-center text-xs text-slate-400 border border-dashed border-slate-800 rounded-xl">No staff on the roster yet. Add people in Org Roster to see the chart.</div>;
  return (
    <div className="space-y-4">
      <p className="text-[11px] text-slate-400">Built from each person’s manager in Org Roster. {staff.length} people.</p>
      <div className="overflow-x-auto pb-4">
        {tops.length > 0 ? (
          <ul className="flex justify-center min-w-max">
            {tops.map(n => <Branch key={n.person.id ?? n.person.name} node={n} offToday={offToday} root />)}
          </ul>
        ) : (
          <p className="text-xs text-slate-500">Nobody has a manager set yet.</p>
        )}
      </div>
      {unmanaged.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-xs font-bold text-slate-300">No manager set ({unmanaged.length})</h4>
          <div className="flex flex-wrap gap-2">{unmanaged.map(n => <Card key={n.person.id ?? n.person.name} p={n.person as EmployeeProfile} onLeave={n.person.id != null && offToday.has(n.person.id)} />)}</div>
        </div>
      )}
    </div>
  );
}
