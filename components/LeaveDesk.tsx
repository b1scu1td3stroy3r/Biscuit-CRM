'use client';

// Holiday and leave, end to end: request → the right manager approves or
// declines → the balance updates → the requester is told (email if allowed,
// and in Biscuit) → approved leave goes in their own calendar.

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { Calendar, Check, Mail, Settings, Trash2, Users, X } from 'lucide-react';
import { country, dayHere, here, locale } from '../packages/storage/src/country';
import { publicHolidays } from '../packages/storage/src/publicHolidays';
import { db, EmployeeProfile, LeaveRequest } from '../packages/storage/src/db';
import {
  BALANCE_TYPES, LEAVE_TYPES, fromAllowance, typeIsPrivate, LeaveSettings, validDate, booksOwnLeave, canDecide, leaveDeciders, checkRequest, entitlementFor, isMine, leaveBalance,
} from '../packages/storage/src/leave';
import { loadStructure } from '../packages/storage/src/approvals';
import { DEFAULT_STRUCTURE, LeaveApproval } from '../packages/storage/src/businessStructure';
import { loadBankHolidays, loadLeaveSettings, saveLeaveSettings } from '../packages/storage/src/leaveSettings';
import { mailStatus, mailtoLink, sendMail, MailStatus } from '../packages/storage/src/mailer';
import { loadIdentity } from '../packages/storage/src/identity';
import { getGoogleAccessToken } from '../packages/storage/src/googleSession';
import { getMicrosoftAccessToken } from '../packages/storage/src/microsoftSync';
import { CalendarAccess, calendarNeedsWork, removeLeaveEntry, syncLeaveCalendar } from '../packages/storage/src/leaveCalendar';

const btn = 'px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition disabled:opacity-40 disabled:cursor-not-allowed';
const input = 'w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-hidden focus:border-emerald-400';
const today = () => dayHere();
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const fmtDays = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)} day${n === 1 ? '' : 's'}`;
const ukDate = (d: string) => !validDate(d) ? d : new Date(`${d}T00:00:00Z`).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

async function calendarToken(): Promise<CalendarAccess | null> {
  const who = loadIdentity();
  try {
    if (who?.provider === 'microsoft') return { provider: 'microsoft', token: await getMicrosoftAccessToken() };
    if (who?.provider === 'google') return { provider: 'google', token: await getGoogleAccessToken() };
  } catch {}
  return null;
}

interface Props {
  me: EmployeeProfile;
  canManage: boolean;
}

export default function LeaveDesk({ me, canManage }: Props) {
  const [requests, setRequests] = useState<LeaveRequest[]>([]);
  const [staff, setStaff] = useState<EmployeeProfile[]>([]);
  const [settings, setSettings] = useState<LeaveSettings | null>(null);
  const [rule, setRule] = useState<LeaveApproval>(DEFAULT_STRUCTURE.leave);
  const [bh, setBh] = useState<{ dates: Set<string>; error?: string }>({ dates: new Set() });
  const [mail, setMail] = useState<MailStatus>({ provider: null, canSend: false });
  const [form, setForm] = useState({ leaveType: 'Annual Leave', startDate: '', endDate: '', halfStart: false, halfEnd: false, notes: '' });
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string; mailto?: string } | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [decisionNote, setDecisionNote] = useState<Record<number, string>>({});

  useEffect(() => {
    const a = liveQuery(() => db.leaveRequests.toArray()).subscribe({ next: setRequests, error: () => {} });
    const b = liveQuery(() => db.employees.toArray()).subscribe({ next: setStaff, error: () => {} });
    const c = liveQuery(loadStructure).subscribe({ next: s => setRule(s.leave), error: () => {} });
    loadLeaveSettings().then(async s => {
      setSettings(s);
      setBh(await loadBankHolidays(s));
    });
    mailStatus().then(setMail).catch(() => {});
    return () => { a.unsubscribe(); b.unsubscribe(); c.unsubscribe(); };
  }, []);

  // Approved leave goes into the requester's own calendar the next time they open Biscuit;
  // declined or cancelled leave comes out again.
  useEffect(() => {
    const mine = requests.filter(r => isMine(r, me));
    if (calendarNeedsWork(mine)) syncLeaveCalendar(mine, me.name, calendarToken);
  }, [requests, me]);

  const t = today();
  const meNow = staff.find(s => s.id === me.id) || me;
  const balance = useMemo(() => (settings ? leaveBalance(meNow as any, requests, settings, bh.dates, t) : null), [meNow, requests, settings, bh, t]);
  const check = useMemo(() => (settings && validDate(form.startDate) && validDate(form.endDate) ? checkRequest(meNow as any, form, requests, settings, bh.dates, t) : null), [form, meNow, requests, settings, bh, t]);
  const deciders = leaveDeciders(meNow as any, staff as any, rule);
  const approver = deciders[0];
  const booksOwn = booksOwnLeave(meNow as any, staff as any, rule);
  const mine = requests.filter(r => isMine(r, meNow)).sort((a, b) => b.startDate.localeCompare(a.startDate));
  const toDecide = requests.filter(r => canDecide(meNow as any, r, staff as any, rule)).sort((a, b) => a.startDate.localeCompare(b.startDate));
  const soon = (() => { const end = new Date(); end.setUTCDate(end.getUTCDate() + 14); return end.toISOString().slice(0, 10); })();
  const off = requests.filter(r => r.status === 'Approved' && r.endDate >= t && r.startDate <= soon).sort((a, b) => a.startDate.localeCompare(b.startDate));

  const notify = useCallback(async (to: string | undefined, subject: string, text: string): Promise<string | undefined> => {
    if (!to) return undefined;
    if (mail.canSend) {
      try {
        await sendMail({ to: [to], subject, text });
        return undefined;
      } catch {}
    }
    return mailtoLink({ to: [to], subject, text });
  }, [mail.canSend]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings || !check) return;
    if (check.problems.length) return setMsg({ kind: 'error', text: check.problems.join(' ') });
    const autoApprove = booksOwn; // nobody above them (sole trader, MD)
    const id = await db.leaveRequests.add({
      employeeName: meNow.name,
      employeeId: meNow.id,
      department: meNow.department,
      leaveType: form.leaveType,
      startDate: form.startDate,
      endDate: form.endDate,
      halfStart: form.halfStart,
      halfEnd: form.halfEnd,
      days: check.days,
      notes: form.notes,
      status: autoApprove ? 'Approved' : 'Pending',
      approverId: approver?.id,
      approverName: approver?.name,
      ...(autoApprove ? { reviewedBy: 'No approver needed', reviewedAt: new Date().toISOString() } : {}),
      createdAt: new Date().toISOString(),
    });
    setForm({ ...form, startDate: '', endDate: '', halfStart: false, halfEnd: false, notes: '' });
    if (autoApprove) return setMsg({ kind: 'ok', text: `Booked: ${fmtDays(check.days)}. Nobody above you needs to approve it.` });
    if (!approver) return setMsg({ kind: 'ok', text: 'Asked. This computer doesn’t know who your managers are yet, so nobody has been told. It reaches them through team sync.' });
    const link = await notify(approver?.email, `Leave request from ${meNow.name}: ${ukDate(form.startDate)} to ${ukDate(form.endDate)}`, `${meNow.name} has asked for ${form.leaveType.toLowerCase()}: ${fmtDays(check.days)}, ${ukDate(form.startDate)} to ${ukDate(form.endDate)}.${form.notes ? `\n\nNote: ${form.notes}` : ''}\n\nApprove or decline it in Biscuit CRM: Employee Hub → Leave.`);
    setMsg({ kind: 'ok', text: `Sent to ${approver?.name} for approval${id ? '' : ''}.${link ? ' Let them know:' : approver?.email && mail.canSend ? ' They have been emailed.' : ''}`, mailto: link });
  };

  const decide = async (r: LeaveRequest, approve: boolean) => {
    if (!r.id || !canDecide(meNow as any, r, staff as any, rule)) return;
    const note = decisionNote[r.id] || '';
    if (approve && settings && fromAllowance(r)) {
      const requester = staff.find(s => isMine(r, s));
      if (requester) {
        const b = leaveBalance(requester as any, requests.filter(x => x.id !== r.id), settings, bh.dates, r.startDate);
        if (r.days > b.remaining && !confirm(`${requester.name} would go ${fmtDays(r.days - b.remaining)} over their allowance. Approve anyway?`)) return;
      }
    }
    await db.leaveRequests.update(r.id, { status: approve ? 'Approved' : 'Declined', reviewedBy: meNow.name, reviewedAt: new Date().toISOString(), decisionNote: note || undefined });
    const requester = staff.find(s => isMine(r, s));
    const link = await notify(requester?.email, `Your leave ${approve ? 'is approved' : 'was declined'}: ${ukDate(r.startDate)} to ${ukDate(r.endDate)}`, `${meNow.name} has ${approve ? 'approved' : 'declined'} your ${String(r.leaveType || 'leave').toLowerCase()} from ${ukDate(r.startDate)} to ${ukDate(r.endDate)} (${fmtDays(r.days)}).${note ? `\n\nNote: ${note}` : ''}${approve ? '\n\nIt will be added to your calendar next time you open Biscuit CRM.' : ''}`);
    setMsg({ kind: 'ok', text: `${approve ? 'Approved' : 'Declined'}.${link ? ' Let them know:' : requester?.email && mail.canSend ? ` ${requester.name} has been emailed.` : ''}`, mailto: link });
  };

  const cancel = async (r: LeaveRequest) => {
    if (!r.id) return;
    if (r.status === 'Approved' && r.endDate < t) return setMsg({ kind: 'error', text: 'Leave that has already been taken can’t be cancelled. Ask HR to correct it.' });
    if (!confirm('Cancel this leave?')) return;
    // Read again: the entry may have been added since this list was drawn.
    const eventId = (await db.leaveRequests.get(r.id))?.calendarEventId;
    if (eventId && !(await removeLeaveEntry(await calendarToken(), eventId))) {
      const entry = `“Out of office: ${meNow.name}” on ${ukDate(r.startDate)}`;
      if (!confirm(`Biscuit CRM couldn’t take this leave out of your calendar.\n\nCancel the leave anyway? You’d need to delete ${entry} from your calendar yourself.`)) {
        return setMsg({ kind: 'error', text: 'Not cancelled: Biscuit CRM couldn’t take it out of your calendar. Check you’re online and signed in with the account you booked it with, then try again.' });
      }
      await db.leaveRequests.delete(r.id);
      return setMsg({ kind: 'error', text: `Leave cancelled, but it’s still in your calendar. Delete ${entry} there.` });
    }
    await db.leaveRequests.delete(r.id);
  };

  if (!settings || !balance) return <div className="p-6 text-xs text-slate-400">Loading leave…</div>;

  return (
    <div className="space-y-5">
      {msg && (
        <div role="status" className={`flex items-start justify-between gap-3 p-3 rounded-xl border text-xs ${msg.kind === 'ok' ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200' : 'bg-rose-500/10 border-rose-500/30 text-rose-200'}`}>
          <span>{msg.text} {msg.mailto && <a href={msg.mailto} className="underline font-bold inline-flex items-center gap-1"><Mail className="w-3 h-3" /> open email</a>}</span>
          <button onClick={() => setMsg(null)} aria-label="Dismiss"><X className="w-3.5 h-3.5" /></button>
        </div>
      )}

      {/* Balance */}
      <div className="p-5 rounded-xl border border-slate-800 bg-slate-900/40">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h3 className="font-bold text-slate-100 text-sm">Your holiday: {ukDate(balance.year.from)} to {ukDate(balance.year.to)}</h3>
          {canManage && <button onClick={() => setShowSettings(true)} className={`${btn} bg-slate-800 text-slate-200`}><Settings className="w-3.5 h-3.5" /> Leave settings</button>}
        </div>
        <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
          {[
            ['Entitlement', balance.entitlement],
            ['Carried over', balance.carriedOver],
            [HOLIDAYS, -balance.bankHolidays],
            ['Taken', balance.taken],
            ['Booked', balance.booked],
            ['Left', balance.remaining],
          ].map(([k, v], i) => (
            <div key={k as string} className={`p-3 rounded-lg border ${i === 5 ? 'bg-emerald-500/10 border-emerald-500/30' : 'bg-slate-950/60 border-slate-800'}`}>
              <div className="text-[10px] text-slate-400">{k}</div>
              <div className={`text-lg font-black font-mono ${i === 5 ? 'text-emerald-300' : 'text-white'}`}>{Number(v) > 0 && i === 2 ? '' : ''}{Number.isInteger(v as number) ? v : (v as number).toFixed(1)}</div>
            </div>
          ))}
        </div>
        <p className="text-[10px] text-slate-500 mt-2">
          {balance.pending > 0 && `${fmtDays(balance.pending)} waiting for approval. `}
          {settings.bankHolidaysIncluded ? `${HOLIDAYS} come out of the entitlement. ` : ''}
          {balance.typePrivate > 0 && `${fmtDays(balance.typePrivate)} asked for on another computer ${balance.typePrivate === 1 ? 'isn’t' : 'aren’t'} counted here, because the type of leave isn’t shared. `}
          {bh.error || ''}
        </p>
      </div>

      <div className="grid md:grid-cols-3 gap-5">
        {/* Request */}
        <form onSubmit={submit} className="p-5 rounded-xl border border-slate-800 bg-slate-900/40 space-y-3">
          <h3 className="font-bold text-slate-100 text-sm flex items-center gap-2"><Calendar className="w-4 h-4 text-emerald-400" /> Ask for leave</h3>
          <label className="block space-y-1 text-[11px] text-slate-400">Type
            <select className={input} value={form.leaveType} onChange={e => setForm({ ...form, leaveType: e.target.value })}>
              {LEAVE_TYPES.map(l => <option key={l}>{l}</option>)}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1 text-[11px] text-slate-400">From<input className={input} type="date" value={form.startDate} onChange={e => setForm({ ...form, startDate: e.target.value, endDate: form.endDate && form.endDate >= e.target.value ? form.endDate : e.target.value })} required /></label>
            <label className="space-y-1 text-[11px] text-slate-400">To<input className={input} type="date" min={form.startDate} value={form.endDate} onChange={e => setForm({ ...form, endDate: e.target.value })} required /></label>
          </div>
          <div className="flex gap-4 text-[11px] text-slate-300">
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={form.halfStart} onChange={e => setForm({ ...form, halfStart: e.target.checked })} /> Afternoon only on first day</label>
          </div>
          <div className="flex gap-4 text-[11px] text-slate-300">
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={form.halfEnd} onChange={e => setForm({ ...form, halfEnd: e.target.checked })} /> Morning only on last day</label>
          </div>
          <label className="block space-y-1 text-[11px] text-slate-400">Note (optional)<input className={input} placeholder="e.g. Sam is covering" value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} /></label>
          {check && (
            <div className="text-[11px] space-y-1">
              <div className="text-white font-bold">{fmtDays(check.days)} {BALANCE_TYPES.has(form.leaveType) ? 'from your holiday' : '(not taken from holiday)'}</div>
              {check.problems.map(p => <div key={p} className="text-rose-300">{p}</div>)}
              {check.warnings.map(p => <div key={p} className="text-amber-300">{p}</div>)}
            </div>
          )}
          <p className="text-[10px] text-slate-500">If your team shares through team sync, everyone in it can see your name, these dates and the decision. The type and note stay on this computer and in the email to your approver.</p>
          <p className="text-[10px] text-slate-500">{booksOwn ? 'Nobody above you, so it’s booked straight away.' : !approver ? 'Needs approving, but this computer doesn’t know who your managers are yet. Turn on team sync, or ask your manager to add you.' : `Goes to ${approver.name} to approve.${deciders.length > 1 ? ` ${deciders.slice(1, 4).map(d => d.name).join(', ')}${deciders.length > 4 ? ` and ${deciders.length - 4} more` : ''} can decide it too.` : ''}`}</p>
          <button disabled={!check || check.problems.length > 0} className={`${btn} w-full justify-center bg-emerald-500 hover:bg-emerald-400 text-slate-950`}>{booksOwn ? 'Book it' : 'Send for approval'}</button>
        </form>

        {/* Mine */}
        <div className="md:col-span-2 p-5 rounded-xl border border-slate-800 bg-slate-900/40 space-y-3">
          <h3 className="font-bold text-slate-100 text-sm">Your requests</h3>
          {mine.length === 0 ? <p className="text-xs text-slate-500">Nothing booked yet.</p> : (
            <div className="space-y-2 max-h-72 overflow-y-auto">
              {mine.map(r => (
                <div key={r.id} className="p-3 rounded-lg bg-slate-950/60 border border-slate-800 flex items-center justify-between gap-2">
                  <div className="text-xs">
                    <div className="text-slate-200 font-semibold">{r.leaveType || 'Leave'} · {fmtDays(r.days)}</div>
                    <div className="text-[11px] text-slate-400">{ukDate(r.startDate)}{r.endDate !== r.startDate ? ` to ${ukDate(r.endDate)}` : ''}{r.notes ? ` · ${r.notes}` : ''}</div>
                    {r.status !== 'Pending' && r.reviewedBy && <div className="text-[10px] text-slate-500">{r.status} by {r.reviewedBy}{r.decisionNote ? `: “${r.decisionNote}”` : ''}</div>}
                    {r.status === 'Pending' && r.approverName && <div className="text-[10px] text-slate-500">Waiting for {r.approverName}</div>}
                  </div>
                  <div className="flex items-center gap-2">
                    {r.calendarEventId && <span className="text-[10px] text-indigo-300">In calendar</span>}
                    <span className={`text-[11px] px-2 py-0.5 rounded border ${r.status === 'Approved' ? 'text-emerald-300 bg-emerald-500/10 border-emerald-500/20' : r.status === 'Pending' ? 'text-amber-300 bg-amber-500/10 border-amber-500/20' : 'text-rose-300 bg-rose-500/10 border-rose-500/20'}`}>{r.status === ('Rejected' as any) ? 'Declined' : r.status}</span>
                    {(r.status === 'Pending' || (r.status === 'Approved' && r.endDate >= t)) && <button onClick={() => cancel(r)} title="Cancel" className="p-1 text-slate-500 hover:text-rose-400"><Trash2 className="w-3.5 h-3.5" /></button>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Approvals */}
      {toDecide.length > 0 && (
        <div className="p-5 rounded-xl border border-amber-500/30 bg-amber-500/5 space-y-3">
          <h3 className="font-bold text-amber-200 text-sm">Waiting for you ({toDecide.length})</h3>
          {toDecide.map(r => {
            const who = staff.find(s => isMine(r, s));
            const b = who && settings ? leaveBalance(who as any, requests.filter(x => x.id !== r.id), settings, bh.dates, r.startDate) : null;
            const clashes = requests.filter(x => x.id !== r.id && x.status === 'Approved' && x.department === r.department && x.startDate <= r.endDate && x.endDate >= r.startDate);
            return (
              <div key={r.id} className="p-3 rounded-lg bg-slate-950/60 border border-slate-800 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs">
                    <div className="text-white font-semibold">{r.employeeName} · {r.leaveType || 'Leave'} · {fmtDays(r.days)}</div>
                    <div className="text-[11px] text-slate-400">{ukDate(r.startDate)} to {ukDate(r.endDate)}{r.notes ? ` · ${r.notes}` : ''}</div>
                    {typeIsPrivate(r) && <div className="text-[10px] text-slate-400">The type and any note are private to {r.employeeName}. Biscuit CRM checked their allowance when they asked.</div>}
                    {b && fromAllowance(r) && <div className={`text-[10px] ${r.days > b.remaining ? 'text-rose-300' : 'text-slate-500'}`}>{fmtDays(b.remaining)} left before this</div>}
                    {clashes.length > 0 && <div className="text-[10px] text-amber-300">Also off then: {clashes.map(c => c.employeeName).join(', ')}</div>}
                  </div>
                  <div className="flex items-center gap-2">
                    <input aria-label="Note with your answer" className={`${input} w-44`} placeholder={typeIsPrivate(r) ? 'Note (by email only)' : 'Note (optional)'} value={decisionNote[r.id!] || ''} onChange={e => setDecisionNote({ ...decisionNote, [r.id!]: e.target.value })} />
                    <button onClick={() => decide(r, true)} className={`${btn} bg-emerald-600 hover:bg-emerald-500 text-white`}><Check className="w-3.5 h-3.5" /> Approve</button>
                    <button onClick={() => decide(r, false)} className={`${btn} bg-rose-600 hover:bg-rose-500 text-white`}><X className="w-3.5 h-3.5" /> Decline</button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Who's off */}
      <div className="p-5 rounded-xl border border-slate-800 bg-slate-900/40 space-y-2">
        <h3 className="font-bold text-slate-100 text-sm flex items-center gap-2"><Users className="w-4 h-4 text-sky-400" /> Who’s off in the next two weeks</h3>
        {off.length === 0 ? <p className="text-xs text-slate-500">Nobody.</p> : off.map(r => (
          <div key={r.id} className="text-xs text-slate-300">{r.employeeName} · {r.leaveType || 'Leave'} · {ukDate(r.startDate)}{r.endDate !== r.startDate ? ` to ${ukDate(r.endDate)}` : ''}</div>
        ))}
      </div>

      {showSettings && (
        <LeaveSettingsModal
          settings={settings}
          staff={staff}
          onClose={() => setShowSettings(false)}
          onSave={async (s, people) => {
            await saveLeaveSettings(s);
            for (const p of people) if (p.id) await db.employees.update(p.id, { holidayEntitlement: (p as any).holidayEntitlement, carriedOver: (p as any).carriedOver, workDays: (p as any).workDays } as any);
            setSettings(s);
            setBh(await loadBankHolidays(s));
            setShowSettings(false);
            setMsg({ kind: 'ok', text: 'Leave settings saved.' });
          }}
        />
      )}
    </div>
  );
}

const inUk = country() === 'GB', HOLIDAYS = inUk ? 'Bank holidays' : 'Public holidays';

function LeaveSettingsModal({ settings, staff, onClose, onSave }: { settings: LeaveSettings; staff: EmployeeProfile[]; onClose: () => void; onSave: (s: LeaveSettings, people: EmployeeProfile[]) => void }) {
  const [s, setS] = useState(settings);
  const [closed, setClosed] = useState('');
  const named = publicHolidays(country(), new Date().getFullYear()).map(h => h.name);
  const [people, setPeople] = useState<EmployeeProfile[]>(staff.filter(p => p.status !== 'Dormant'));
  const setP = (id: number | undefined, patch: any) => setPeople(list => list.map(p => (p.id === id ? { ...p, ...patch } : p)));
  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-start justify-center p-4 overflow-y-auto" role="dialog" aria-modal="true" aria-label="Leave settings">
      <div className="w-full max-w-3xl mt-10 rounded-2xl bg-slate-900 border border-slate-700 p-5 space-y-4">
        <div className="flex items-center justify-between"><h2 className="text-sm font-bold text-white">Leave settings</h2><button onClick={onClose} aria-label="Close"><X className="w-4 h-4 text-slate-400" /></button></div>
        <div className="grid md:grid-cols-3 gap-3">
          <label className="space-y-1 text-[11px] text-slate-400">Leave year starts
            <div className="flex gap-1">
              <input className={`${input} w-16`} type="number" min={1} max={31} value={s.yearStartDay} onChange={e => setS({ ...s, yearStartDay: Math.min(28, Math.max(1, Number(e.target.value) || 1)) })} />
              <select className={input} value={s.yearStartMonth} onChange={e => setS({ ...s, yearStartMonth: Number(e.target.value) })}>
                {['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'].map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
              </select>
            </div>
          </label>
          <label className="space-y-1 text-[11px] text-slate-400">Full-time days a year<input className={input} type="number" min={0} step={0.5} value={s.fullTimeEntitlement} onChange={e => setS({ ...s, fullTimeEntitlement: Math.max(0, Number(e.target.value) || 0) })} /></label>
          <label className="space-y-1 text-[11px] text-slate-400">Most days carried over<input className={input} type="number" min={0} value={s.carryOverMax} onChange={e => setS({ ...s, carryOverMax: Math.max(0, Number(e.target.value) || 0) })} /></label>
          {inUk && <label className="space-y-1 text-[11px] text-slate-400">Bank holidays for
            <select className={input} value={s.region} onChange={e => setS({ ...s, region: e.target.value as any })}>
              <option value="england-and-wales">England and Wales</option><option value="scotland">Scotland</option><option value="northern-ireland">Northern Ireland</option>
            </select>
          </label>}
          <label className="flex items-center gap-2 text-[11px] text-slate-300 mt-5"><input type="checkbox" checked={s.bankHolidaysIncluded} onChange={e => setS({ ...s, bankHolidaysIncluded: e.target.checked })} /> {HOLIDAYS} come out of the entitlement</label>
          <div className="space-y-1 text-[11px] text-slate-400">Full-time working days
            <div className="flex gap-1">{DAY_NAMES.map((d, i) => <label key={d} className={`px-1.5 py-1 rounded border cursor-pointer ${s.workDays.includes(i) ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-100' : 'border-slate-700'}`}><input type="checkbox" className="hidden" checked={s.workDays.includes(i)} onChange={e => setS({ ...s, workDays: e.target.checked ? [...s.workDays, i].sort() : s.workDays.filter(x => x !== i) })} />{d[0]}</label>)}</div>
          </div>
        </div>
        {!inUk && (
          <fieldset className="space-y-2 rounded-xl border border-slate-800 p-3 text-xs text-slate-300">
            <legend className="px-1 text-slate-400">Public holidays{country() !== 'XX' && ` in ${here().name}`}</legend>
            {named.length > 0 && <div className="flex flex-wrap gap-x-4 gap-y-1.5">{named.map(name => <label key={name} className="flex items-center gap-1.5"><input type="checkbox" checked={!s.holidaysWorked?.includes(name)} onChange={e => setS({ ...s, holidaysWorked: e.target.checked ? (s.holidaysWorked || []).filter(x => x !== name) : [...(s.holidaysWorked || []), name] })} /> {name}</label>)}</div>}
            <p className="text-slate-400">{named.length ? 'Untick any you work. These are the ones the whole country shares, so add your state’s, province’s or region’s below.' : 'Biscuit CRM doesn’t know the holidays where you are, so add them below.'}</p>
            <div className="flex flex-wrap items-end gap-2">
              <label className="space-y-1 text-[11px] text-slate-400">Another day you’re closed<input type="date" className={input} value={closed} onChange={e => setClosed(e.target.value)} /></label>
              <button type="button" disabled={!closed || s.closedOn?.includes(closed)} onClick={() => { setS({ ...s, closedOn: [...(s.closedOn || []), closed].sort() }); setClosed(''); }} className={`${btn} bg-slate-800 text-slate-200 disabled:opacity-50`}>Add</button>
            </div>
            {!!s.closedOn?.length && <ul className="flex flex-wrap gap-2">{s.closedOn.map(d => <li key={d} className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2 py-1">{ukDate(d)}<button type="button" aria-label={`Remove ${ukDate(d)}`} onClick={() => setS({ ...s, closedOn: s.closedOn!.filter(x => x !== d) })}><X className="h-3 w-3" /></button></li>)}</ul>}
          </fieldset>
        )}
        <p className="text-[10px] text-slate-500">{inUk ? 'UK law gives full-time staff at least 5.6 weeks (28 days on a five-day week), which can include bank holidays. Part-time staff get the same pro rata: Biscuit CRM works that out from their working days unless you set a figure.' : 'Biscuit CRM starts with 28 days a year, which is the least in the UK. Set what your own law and contracts say. Part-time staff get the same pro rata, unless you set a figure.'}</p>
        <div className="overflow-x-auto rounded-xl border border-slate-800 max-h-72">
          <table className="w-full text-left text-xs text-slate-300">
            <thead className="bg-slate-950 text-slate-400 border-b border-slate-800"><tr><th className="py-2 px-3">Person</th><th className="py-2 px-3">Working days</th><th className="py-2 px-3">Days a year</th><th className="py-2 px-3">Carried over</th></tr></thead>
            <tbody className="divide-y divide-slate-800/60">
              {people.map(p => {
                const wd: number[] = (p as any).workDays || [];
                return (
                  <tr key={p.id}>
                    <th scope="row" className="py-1.5 px-3 text-white">{p.name}<div className="text-[10px] text-slate-500">{p.department}</div></th>
                    <td className="py-1.5 px-3"><div className="flex gap-0.5">{DAY_NAMES.map((d, i) => { const on = wd.length ? wd.includes(i) : s.workDays.includes(i); return <button type="button" key={d} aria-pressed={on} onClick={() => { const base = wd.length ? wd : s.workDays; setP(p.id, { workDays: on ? base.filter(x => x !== i) : [...base, i].sort() }); }} className={`w-5 h-5 rounded text-[9px] border ${on ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-100' : 'border-slate-700 text-slate-500'}`}>{d[0]}</button>; })}</div></td>
                    <td className="py-1.5 px-3"><input aria-label={`Days of holiday for ${p.name}`} className={`${input} w-20 min-w-20`} type="number" min={0} step={0.5} placeholder={String(entitlementFor(p as any, s))} value={(p as any).holidayEntitlement ?? ''} onChange={e => setP(p.id, { holidayEntitlement: e.target.value === '' ? undefined : Math.max(0, Number(e.target.value)) })} /></td>
                    <td className="py-1.5 px-3"><input aria-label={`Days carried over for ${p.name}`} className={`${input} w-20 min-w-20`} type="number" min={0} step={0.5} value={(p as any).carriedOver ?? ''} onChange={e => setP(p.id, { carriedOver: e.target.value === '' ? undefined : Math.max(0, Number(e.target.value)) })} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="flex justify-end gap-2"><button onClick={onClose} className={`${btn} bg-slate-800 text-slate-300`}>Cancel</button><button onClick={() => onSave(s, people)} className={`${btn} bg-emerald-600 text-white`}>Save</button></div>
      </div>
    </div>
  );
}
