'use client';

// Tasks as a plain to-do list. The same tasks as the board in the full view.

import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { Trash2 } from 'lucide-react';
import { dayHere } from '../packages/storage/src/country';
import { BoardTask, db, EmployeeProfile } from '../packages/storage/src/db';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { recordWork } from '../packages/storage/src/progressionStore';
import { groupTasks } from '../packages/storage/src/simpleView';
import { ukDate } from '../packages/storage/src/invoicing';

export default function SimpleTasks({ me }: { me: EmployeeProfile | null }) {
  const today = dayHere();
  const [tasks, setTasks] = useState<BoardTask[] | null>(null);
  const [title, setTitle] = useState('');
  const [due, setDue] = useState(today);
  const [showDone, setShowDone] = useState(false);
  useEffect(() => {
    const sub = liveQuery(() => db.tasks.toArray()).subscribe({ next: (t) => setTasks(t as unknown as BoardTask[]), error: () => setTasks([]) });
    return () => sub.unsubscribe();
  }, []);
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    await db.tasks.put({ id: newRecordId(), projectId: 'operations', title: title.trim(), assignee: me?.name || '', status: 'Backlog', startDate: today, dueDate: due, priority: 'Medium', progress: 0, dependencies: [], durationDays: 1 } as any);
    setTitle('');
  };
  const tick = async (t: BoardTask) => {
    const done = t.status !== 'Done';
    await db.tasks.update(t.id, { status: done ? 'Done' : 'Backlog', progress: done ? 100 : 0 } as any);
    if (done) recordWork(me?.id, 'task_done', t.id, t.title).catch(console.warn); // counts once, as on the board
  };
  if (!tasks) return <p className="text-sm text-slate-400">Loading tasks…</p>;
  const g = groupTasks(tasks, today);
  const list = (label: string, items: BoardTask[], tone = 'text-slate-300') => items.length > 0 && (
    <div>
      <h3 className={`mb-1 text-sm font-bold ${tone}`}>{label}</h3>
      <ul className="divide-y divide-slate-800 rounded-xl border border-slate-800 bg-slate-900/40">
        {items.map((t) => (
          <li key={t.id} className="flex items-center gap-3 p-3">
            <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
              <input type="checkbox" checked={t.status === 'Done'} onChange={() => tick(t)} className="h-5 w-5 shrink-0 accent-emerald-500" />
              <span className="min-w-0"><span className={`block text-sm ${t.status === 'Done' ? 'text-slate-400 line-through' : 'text-slate-100'}`}>{t.title}</span>{t.dueDate && t.dueDate !== today && <span className="block text-xs text-slate-400">{ukDate(t.dueDate)}</span>}</span>
            </label>
            <button onClick={() => { if (confirm(`Delete “${t.title}”?`)) db.tasks.delete(t.id); }} aria-label={`Delete ${t.title}`} className="p-2 text-slate-400 hover:text-rose-300"><Trash2 className="h-4 w-4" /></button>
          </li>
        ))}
      </ul>
    </div>
  );
  return (
    <section aria-label="Tasks" className="space-y-5">
      <h2 className="text-lg font-bold">Tasks</h2>
      <form onSubmit={add} className="flex flex-col gap-2 sm:flex-row">
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="What needs doing?" aria-label="New task" className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm" />
        <input type="date" value={due} onChange={(e) => setDue(e.target.value)} aria-label="Due" className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm" />
        <button className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-bold text-slate-950 hover:bg-emerald-400">Add</button>
      </form>
      {tasks.length === 0 && <p className="rounded-xl border border-dashed border-slate-700 p-8 text-center text-sm text-slate-400">Nothing to do yet. Logging a call can add a reminder here too.</p>}
      {list('Late', g.late, 'text-rose-300')}
      {list('Today', g.today, 'text-amber-300')}
      {list('Later', g.later)}
      {g.done.length > 0 && <button onClick={() => setShowDone(!showDone)} className="text-sm text-slate-300 underline">{showDone ? 'Hide' : 'Show'} {g.done.length} done</button>}
      {showDone && list('Done', g.done)}
    </section>
  );
}
