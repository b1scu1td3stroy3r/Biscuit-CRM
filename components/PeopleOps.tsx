'use client';

// Starters, leavers and compliance: checklists with owners and due dates,
// and records that expire, with reminders before they lapse.

import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { AlertTriangle, CheckCircle2, Circle, ClipboardList, ShieldCheck, Trash2, UserMinus, UserPlus } from 'lucide-react';
import { dayHere, inUK } from '../packages/storage/src/country';
import { db, EmployeeProfile, LeaveRequest } from '../packages/storage/src/db';
import {
  COMPLIANCE_KINDS, ComplianceKind, ComplianceRecord, PeopleChecklist, complianceState, currentRecords, itemState, leaverHoliday, leaverPrivateDays, progress, reminders,
} from '../packages/storage/src/peopleOps';
import { cancelChecklist, deleteCompliance, finishChecklist, saveCompliance, setItemNote, startChecklist, tickItem } from '../packages/storage/src/peopleOpsStore';
import { loadBankHolidays, loadLeaveSettings } from '../packages/storage/src/leaveSettings';
import Recruitment from './Recruitment';
import PlannedJobs from './PlannedJobs';
import Benefits from './Benefits';
import StaffSurveys from './StaffSurveys';
import { hasAnything, ItItem, whatTheyHave } from '../packages/storage/src/itRegister';
import { addDays, ukDate } from '../packages/storage/src/invoicing';

const today = () => dayHere();
const stateStyle: Record<string, string> = {
  overdue: 'text-rose-300', due_soon: 'text-amber-300', later: 'text-slate-400', done: 'text-emerald-400',
  expired: 'bg-rose-500/15 text-rose-300 border-rose-500/30', expiring: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  ok: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30', no_expiry: 'bg-slate-800 text-slate-300 border-slate-700',
};

export default function PeopleOps({ me, canHire, canContract, seesPay = false }: { me: { name: string }; canHire: boolean; canContract: boolean; /** Planned jobs and benefits say what people are paid or given. */ seesPay?: boolean }) {
  const [staff, setStaff] = useState<EmployeeProfile[]>([]);
  const [lists, setLists] = useState<PeopleChecklist[]>([]);
  const [records, setRecords] = useState<ComplianceRecord[]>([]);
  const [leave, setLeave] = useState<LeaveRequest[]>([]);
  const [view, setView] = useState<'checklists' | 'compliance' | 'vacancies' | 'planned' | 'benefits' | 'surveys'>('checklists');
  const [items, setItems] = useState<ItItem[]>([]);
  const [error, setError] = useState('');
  const [start, setStart] = useState<{ kind: 'onboarding' | 'offboarding'; employeeId: string; date: string }>({ kind: 'onboarding', employeeId: '', date: addDays(today(), 7) });
  const [form, setForm] = useState<{ id?: string; employeeId: string; kind: ComplianceKind; title: string; completedOn: string; expiresOn: string; note: string }>({ employeeId: '', kind: 'training', title: '', completedOn: today(), expiresOn: '', note: '' });
  const [owed, setOwed] = useState<Record<string, string>>({});
  const [showClosed, setShowClosed] = useState(false);

  useEffect(() => {
    const subs = [
      liveQuery(() => db.itItems.toArray()).subscribe({ next: setItems, error: () => {} }),
      liveQuery(() => db.employees.toArray()).subscribe({ next: setStaff, error: () => {} }),
      liveQuery(() => db.peopleChecklists.toArray()).subscribe({ next: setLists, error: () => {} }),
      liveQuery(() => db.complianceRecords.toArray()).subscribe({ next: setRecords, error: () => {} }),
      liveQuery(() => db.leaveRequests.toArray()).subscribe({ next: setLeave, error: () => {} }),
    ];
    return () => subs.forEach(s => s.unsubscribe());
  }, []);

  const active = useMemo(() => staff.filter(s => s.status !== 'Dormant'), [staff]);
  const activeIds = useMemo(() => new Set(active.map(s => s.id!)), [active]);
  const due = useMemo(() => reminders(lists, records, today(), activeIds), [lists, records, activeIds]);
  const open = lists.filter(l => l.status === 'open').sort((a, b) => a.date.localeCompare(b.date));
  const closed = lists.filter(l => l.status !== 'open').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const current = useMemo(() => currentRecords(records).sort((a, b) => (a.expiresOn || '9999').localeCompare(b.expiresOn || '9999')), [records]);

  // Holiday owed for each open offboarding, from the leave records.
  useEffect(() => {
    const leavers = open.filter(l => l.kind === 'offboarding');
    if (!leavers.length) return;
    (async () => {
      const s = await loadLeaveSettings();
      const { dates } = await loadBankHolidays(s);
      const next: Record<string, string> = {};
      for (const l of leavers) {
        const e = staff.find(x => x.id === l.employeeId);
        if (!e) continue;
        const started = lists.find(x => x.kind === 'onboarding' && x.employeeId === l.employeeId && x.status !== 'cancelled')?.date;
        const days = leaverHoliday(e as any, leave, s, dates, l.date, started);
        const unknown = leaverPrivateDays(e as any, leave, s, dates, l.date);
        next[l.id] = (days >= 0 ? `${days} day${days === 1 ? '' : 's'} of holiday to pay` : `${-days} day${days === -1 ? '' : 's'} more holiday taken than earned`) + (unknown ? `, before ${unknown} day${unknown === 1 ? '' : 's'} off recorded on another computer. Their type is private, so check with them which were holiday` : '');
      }
      setOwed(next);
    })().catch(() => {});
  }, [open.map(l => l.id).join(), staff, leave]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (fn: () => Promise<unknown>) => {
    setError('');
    try { await fn(); } catch (e: any) { setError(e?.message || 'Something went wrong.'); }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <button aria-pressed={view === 'checklists'} onClick={() => setView('checklists')} className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 ${view === 'checklists' ? 'bg-amber-500 text-slate-950' : 'bg-slate-900 text-slate-300 border border-slate-800'}`}>
          <ClipboardList className="w-4 h-4" /> Starters & leavers ({open.length})
        </button>
        <button aria-pressed={view === 'compliance'} onClick={() => setView('compliance')} className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 ${view === 'compliance' ? 'bg-amber-500 text-slate-950' : 'bg-slate-900 text-slate-300 border border-slate-800'}`}>
          <ShieldCheck className="w-4 h-4" /> Compliance & training ({current.length})
        </button>
        <button aria-pressed={view === 'vacancies'} onClick={() => setView('vacancies')} className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 ${view === 'vacancies' ? 'bg-amber-500 text-slate-950' : 'bg-slate-900 text-slate-300 border border-slate-800'}`}>
          <UserPlus className="w-4 h-4" /> Vacancies
        </button>
        {seesPay && ([['planned', 'Planned jobs'], ['benefits', 'Benefits'], ['surveys', 'Staff surveys']] as const).map(([id, name]) => <button key={id} aria-pressed={view === id} onClick={() => setView(id)} className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${view === id ? 'bg-amber-500 text-slate-950' : 'bg-slate-800 text-slate-300'}`}>{name}</button>)}
      </div>

      {view === 'planned' && seesPay && <PlannedJobs by={me.name} onVacancy={() => setView('vacancies')} />}
      {view === 'benefits' && seesPay && <Benefits />}
      {view === 'surveys' && seesPay && <StaffSurveys />}
      {view === 'vacancies' && <Recruitment by={me.name} canHire={canHire} canContract={canContract} />}

      {(view === 'checklists' || view === 'compliance') && due.length > 0 && (
        <section aria-label="Needs attention" className="p-4 rounded-xl border border-amber-500/30 bg-amber-500/5">
          <h3 className="text-xs font-bold text-amber-200 flex items-center gap-1.5 mb-2"><AlertTriangle className="w-4 h-4" /> Needs attention ({due.length})</h3>
          <ul className="space-y-1 text-[11px]">
            {due.slice(0, 8).map((r, i) => (
              <li key={i} className={r.severity === 'overdue' ? 'text-rose-300' : 'text-amber-200'}>
                {r.severity === 'overdue' ? 'Overdue' : 'Soon'} · {ukDate(r.date)} · {r.text}{r.owner ? ` (${r.owner})` : ''}
              </li>
            ))}
            {due.length > 8 && <li className="text-slate-500">and {due.length - 8} more below</li>}
          </ul>
        </section>
      )}

      {error && <div role="alert" className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">{error}</div>}

      {view === 'checklists' && (
        <>
          <form
            onSubmit={e => { e.preventDefault(); const emp = staff.find(s => String(s.id) === start.employeeId); run(async () => { if (!emp) throw new Error('Pick a person.'); await startChecklist(start.kind, emp, start.date); }); }}
            className="p-4 rounded-xl bg-slate-900 border border-slate-800 flex flex-wrap items-end gap-3 text-xs"
          >
            <label className="space-y-1">
              <span className="block text-slate-400">Start a checklist</span>
              <select value={start.kind} onChange={e => setStart({ ...start, kind: e.target.value as any })} className="bg-slate-950 border border-slate-700 rounded-md px-2 py-1.5 text-slate-200">
                <option value="onboarding">New starter</option>
                <option value="offboarding">Leaver</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-slate-400">Person</span>
              <select value={start.employeeId} onChange={e => setStart({ ...start, employeeId: e.target.value })} aria-label="Person" className="bg-slate-950 border border-slate-700 rounded-md px-2 py-1.5 text-slate-200 min-w-[180px]">
                <option value="">Choose…</option>
                {active.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-slate-400">{start.kind === 'onboarding' ? 'Start date' : 'Last working day'}</span>
              <input type="date" value={start.date} onChange={e => setStart({ ...start, date: e.target.value })} className="bg-slate-950 border border-slate-700 rounded-md px-2 py-1.5 text-slate-200" />
            </label>
            <button className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold flex items-center gap-1.5">
              {start.kind === 'onboarding' ? <UserPlus className="w-4 h-4" /> : <UserMinus className="w-4 h-4" />} Start
            </button>
            <p className="w-full text-[11px] text-slate-500">New people are added in Org Roster. Starting a leaver checklist flags their customers and deals for handover; finishing it makes their account dormant and keeps their records.</p>
          </form>

          {open.length === 0 && <div className="p-10 text-center border-2 border-dashed border-slate-800 rounded-2xl text-xs text-slate-400">No starters or leavers in progress.</div>}

          {open.map(l => {
            const p = progress(l);
            return (
              <section key={l.id} aria-label={`${l.kind === 'onboarding' ? 'Starter' : 'Leaver'}: ${l.employeeName}`} className="rounded-xl bg-slate-900 border border-slate-800">
                <header className="p-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-white">{l.kind === 'onboarding' ? 'Starter' : 'Leaver'}: {l.employeeName}</h3>
                    <p className="text-[11px] text-slate-400">
                      {l.kind === 'onboarding' ? 'Starts' : 'Last day'} {ukDate(l.date)} · {p.done} of {p.total} done{p.requiredLeft ? ` · ${p.requiredLeft} required left` : ''}
                      {owed[l.id] ? ` · ${owed[l.id]}` : ''}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <button onClick={() => run(() => finishChecklist(l.id))} disabled={p.requiredLeft > 0} title={p.requiredLeft ? 'Tick every required step first' : ''}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 enabled:hover:bg-emerald-500 disabled:opacity-40 text-white text-[11px] font-semibold">
                      {l.kind === 'onboarding' ? 'Finish onboarding' : 'Finish and make dormant'}
                    </button>
                    <button onClick={() => run(() => cancelChecklist(l.id))} className="px-3 py-1.5 rounded-lg text-slate-400 hover:text-white text-[11px]">Cancel</button>
                  </div>
                </header>
                <ul className="divide-y divide-slate-800/60">
                  {l.items.map(i => {
                    const st = itemState(i, today());
                    return (
                      <li key={i.key} className="px-4 py-2.5 text-xs flex gap-3">
                        <button onClick={() => run(() => tickItem(l.id, i.key, me.name))} aria-label={`${i.doneAt ? 'Untick' : 'Tick'} ${i.label}`} className="mt-0.5 shrink-0">
                          {i.doneAt ? <CheckCircle2 className="w-4 h-4 text-emerald-400" /> : <Circle className="w-4 h-4 text-slate-500" />}
                        </button>
                        <div className="flex-1 min-w-0">
                          <div className={i.doneAt ? 'text-slate-500 line-through' : 'text-slate-100'}>{i.label}{i.required ? '' : <span className="text-slate-500"> (optional)</span>}</div>
                          {l.kind === 'offboarding' && (i.key === 'equipment' || i.key === 'access') && <StillHas items={items} personId={l.employeeId} what={i.key} />}
                          {i.help && !i.doneAt && <div className="text-[11px] text-slate-500">{i.help}</div>}
                          <input defaultValue={i.note || ''} onBlur={e => e.target.value !== (i.note || '') && run(() => setItemNote(l.id, i.key, e.target.value))} placeholder="Note"
                            aria-label={`Note for ${i.label}`} className="mt-1 w-full max-w-md bg-transparent border-b border-slate-800 focus:border-slate-600 text-[11px] text-slate-300 outline-hidden" />
                        </div>
                        <div className="text-right shrink-0 text-[11px]">
                          <div className="text-slate-400">{i.owner}</div>
                          <div className={stateStyle[st]}>{i.doneAt ? `Done ${ukDate(i.doneAt.slice(0, 10))}` : `${st === 'overdue' ? 'Overdue · ' : ''}${ukDate(i.dueDate)}`}</div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}

          {closed.length > 0 && (
            <div className="rounded-xl bg-slate-900 border border-slate-800">
              <button onClick={() => setShowClosed(s => !s)} className="w-full p-3 text-left text-xs font-semibold text-slate-300">{showClosed ? 'Hide' : 'Show'} finished and cancelled ({closed.length})</button>
              {showClosed && (
                <ul className="divide-y divide-slate-800/60 text-[11px]">
                  {closed.map(l => <li key={l.id} className="px-4 py-2 text-slate-400">{l.kind === 'onboarding' ? 'Starter' : 'Leaver'}: {l.employeeName} · {ukDate(l.date)} · {l.status === 'complete' ? `finished ${ukDate((l.completedAt || l.updatedAt).slice(0, 10))}` : 'cancelled'}</li>)}
                </ul>
              )}
            </div>
          )}
        </>
      )}

      {view === 'compliance' && (
        <>
          <form
            onSubmit={e => {
              e.preventDefault();
              run(async () => {
                const emp = staff.find(s => String(s.id) === form.employeeId);
                if (!emp) throw new Error('Pick a person.');
                await saveCompliance({ id: form.id, employeeId: emp.id!, employeeName: emp.name, kind: form.kind, title: form.title || (COMPLIANCE_KINDS.find(k => k.kind === form.kind)!.label), completedOn: form.completedOn || undefined, expiresOn: form.expiresOn || undefined, note: form.note || undefined });
                setForm({ employeeId: form.employeeId, kind: form.kind, title: '', completedOn: today(), expiresOn: '', note: '' });
              });
            }}
            className="p-4 rounded-xl bg-slate-900 border border-slate-800 grid grid-cols-2 md:grid-cols-6 gap-3 text-xs items-end"
          >
            <label className="space-y-1 col-span-2 md:col-span-1">
              <span className="block text-slate-400">Person</span>
              <select value={form.employeeId} onChange={e => setForm({ ...form, employeeId: e.target.value })} aria-label="Compliance person" className="w-full bg-slate-950 border border-slate-700 rounded-md px-2 py-1.5 text-slate-200">
                <option value="">Choose…</option>
                {active.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-slate-400">Type</span>
              <select value={form.kind} onChange={e => setForm({ ...form, kind: e.target.value as ComplianceKind })} className="w-full bg-slate-950 border border-slate-700 rounded-md px-2 py-1.5 text-slate-200">
                {COMPLIANCE_KINDS.map(k => <option key={k.kind} value={k.kind}>{k.label}</option>)}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-slate-400">Name</span>
              <input value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} placeholder={form.kind === 'training' ? 'e.g. First aid at work' : ''} aria-label="Compliance name" className="w-full bg-slate-950 border border-slate-700 rounded-md px-2 py-1.5 text-slate-200" />
            </label>
            <label className="space-y-1">
              <span className="block text-slate-400">Done / checked</span>
              <input type="date" value={form.completedOn} onChange={e => setForm({ ...form, completedOn: e.target.value })} className="w-full bg-slate-950 border border-slate-700 rounded-md px-2 py-1.5 text-slate-200" />
            </label>
            <label className="space-y-1">
              <span className="block text-slate-400">{form.kind === 'right_to_work' ? 'Check again by' : 'Expires'}</span>
              <input type="date" value={form.expiresOn} onChange={e => setForm({ ...form, expiresOn: e.target.value })} aria-label="Expires" className="w-full bg-slate-950 border border-slate-700 rounded-md px-2 py-1.5 text-slate-200" />
            </label>
            <button className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold">{form.id ? 'Save' : 'Add record'}</button>
            {form.kind === 'right_to_work' && <p className="col-span-2 md:col-span-6 text-[11px] text-slate-500">Only needed when someone's permission to work is time-limited: set the date their follow-up check is due. Biscuit CRM reminds you 60 days before. Don't record nationality or immigration details here; keep the check itself with your HR records.</p>}
          </form>

          {current.length === 0 ? (
            <div className="p-10 text-center border-2 border-dashed border-slate-800 rounded-2xl text-xs text-slate-400">No compliance records yet. Add training, {inUK() ? 'DBS' : 'criminal record'} checks, licences and follow-ups to get reminders before they lapse.</div>
          ) : (
            <div className="rounded-xl border border-slate-800 overflow-hidden">
              <table className="w-full text-xs">
                <thead className="bg-slate-900 text-slate-400 text-left">
                  <tr><th className="p-2.5">Person</th><th className="p-2.5">Record</th><th className="p-2.5">Done</th><th className="p-2.5">Expires</th><th className="p-2.5">Status</th><th className="p-2.5"></th></tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {current.map(r => {
                    const st = complianceState(r, today());
                    const left = !activeIds.has(r.employeeId);
                    return (
                      <tr key={r.id} className={left ? 'opacity-50' : ''}>
                        <th scope="row" className="p-2.5 text-slate-200">{r.employeeName}{left ? ' (left)' : ''}</th>
                        <td className="p-2.5 text-slate-300">{r.title}<span className="text-slate-500"> · {COMPLIANCE_KINDS.find(k => k.kind === r.kind)?.label}</span></td>
                        <td className="p-2.5 text-slate-400">{r.completedOn ? ukDate(r.completedOn) : '—'}</td>
                        <td className="p-2.5 text-slate-400">{r.expiresOn ? ukDate(r.expiresOn) : 'Never'}</td>
                        <td className="p-2.5">
                          <span className={`px-2 py-0.5 rounded-sm border text-[10px] font-bold ${stateStyle[st.state]}`}>
                            {st.state === 'expired' ? `Expired ${-st.days!} days ago` : st.state === 'expiring' ? `${st.days} days left` : st.state === 'ok' ? 'In date' : 'No expiry'}
                          </span>
                        </td>
                        <td className="p-2.5 text-right whitespace-nowrap">
                          {!left && r.expiresOn && (
                            <button onClick={() => setForm({ employeeId: String(r.employeeId), kind: r.kind, title: r.title, completedOn: today(), expiresOn: '', note: '' })} className="text-indigo-300 hover:text-white mr-3">Renew</button>
                          )}
                          <button onClick={() => run(() => deleteCompliance(r.id))} aria-label={`Delete ${r.title}`} className="text-slate-500 hover:text-rose-300"><Trash2 className="w-3.5 h-3.5 inline" /></button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-[11px] text-slate-500">Renewing adds a new record and keeps the old one as history.</p>
        </>
      )}
    </div>
  );
}

/** What the IT register says a leaver still has, on the step it belongs to. */
function StillHas({ items, personId, what }: { items: ItItem[]; personId: number; what: 'equipment' | 'access' }) {
  const h = whatTheyHave(items, personId), names = (what === 'equipment' ? h.devices : h.software).map((x) => x.name);
  if (!hasAnything(h) || !names.length) return null;
  return <p className="text-[11px] text-amber-300">{what === 'equipment' ? 'Still has' : 'Can still get into'}: {names.join(', ')}. Take {names.length === 1 ? 'it' : 'them'} off the list in IT Helpdesk → Kit, access and security.</p>;
}
