'use client';

// Management tools, scoped by position:
//   team leaders and assistant managers → the people who report to them
//   managers → their department and everyone below them
//   directors → everyone
// Tabs: team overview, workload, people (1:1s, goals, XP awards), approvals,
// announcements, KPIs, and (directors) how the business is set up.

import { dayHere, locale, taxWord } from '../packages/storage/src/country';
import { fillFromStock } from '../packages/storage/src/costs';
import { quoteTotals } from '../packages/storage/src/quoting';
import { normaliseSku } from '../packages/storage/src/stock';
import React, { useEffect, useMemo, useState } from 'react';
import { ukDate } from '../packages/storage/src/invoicing';
import { Coins, AlertTriangle, Award, LifeBuoy, Lock, Building2, CheckCircle2, ClipboardCheck, Gauge, Timer, Megaphone, NotebookPen, Plus, Target, Trash2, Users, XCircle } from 'lucide-react';
import { db, EmployeeProfile, LeaveRequest, NewsItem, XpEvent } from '../packages/storage/src/db';
import { AnnouncementAudience, audiencesFor, awardLimit, normaliseTier, rank, scopeOf } from '../packages/storage/src/progression';
import { managerAward, postAnnouncement, xpHistory } from '../packages/storage/src/progressionStore';
import { HelpsWith, useOrgGoals } from './OrgGoals';
import { attentionList, Goal, OneToOne, saveGoal, saveOneToOne, teamOverview, TeamRow } from '../packages/storage/src/management';
import { loadBook, needsTwo, storedBook } from '../packages/storage/src/bankVotes';
import { acceptBankRule, BANK_VOTES_EVENT } from '../packages/storage/src/sync/bankVoteSync';
import { loadTeamSyncSettings, shareBankRule, teamComputers } from '../packages/storage/src/sync/teamSync';
import { ClaimDetails } from './ExpensesDesk';
import { SalesStepsForm } from './SalesSteps';
import { CompetitorsForm } from './Competitors';
import { ReferralForm } from './Referrals';
import { PipelinesForm } from './Deals';
import { LoyaltyForm } from './LoyaltyPanel';
import { TerritoriesForm } from './Territories';
import { LeadSharingForm } from './LeadSharing';
import { OwnFieldsForm } from './OwnFields';
import { WorkedOutForm } from './WorkedOutForm';
import { LeadScoringForm } from './LeadScoringForm';
import { WhoCanSee } from './LockedDetails';
import { loadLocks, ownDetail, type Locks } from '../packages/storage/src/locks';
import { Agree } from './TeamForms';
import { fieldsOn } from '../packages/storage/src/ownFields';
import { APPROVAL_LABEL, ApprovalRequest, decideApproval, loadStructure, pendingFor, saveStructure } from '../packages/storage/src/approvals';
import { ApprovalRule, BusinessStructure, ORDER_TYPE_LABEL, OrderType, OrgShape, preset, RANK_LABEL, RULE_LABEL, RuleKind, SHAPE_LABEL, validateStructure } from '../packages/storage/src/businessStructure';
import { loadIdentity } from '../packages/storage/src/identity';
import { canDecide } from '../packages/storage/src/leave';
import { useSyncRefresh } from '../packages/storage/src/useSyncRefresh';
import CommissionDesk from './CommissionDesk';
import AppraisalsDesk from './AppraisalsDesk';
import WorkloadPanel from './WorkloadPanel';
import EstimatesPanel from './EstimatesPanel';
import { useOpenRecord } from './openRecord';
import { TargetsForm } from './TicketTargets';
import { home, homeSign, homeUnit } from '../packages/storage/src/homeCurrency';

type Tab = 'team' | 'commission' | 'workload' | 'estimates' | 'people' | 'appraisals' | 'approvals' | 'announce' | 'kpis' | 'setup' | 'support' | 'see';
const input = 'w-full bg-slate-950 border border-slate-800 rounded-lg px-2 py-1.5 text-xs text-slate-100 focus:outline-hidden focus:border-amber-400';
const btn = 'inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold disabled:opacity-40';
const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home() });

export default function ManagementTools({ me, kpis, onOpenLeave, support }: { me: EmployeeProfile | null; kpis?: React.ReactNode; onOpenLeave?: () => void; support?: React.ReactNode }) {
  const [tab, setTab] = useState<Tab>('team');
  useOpenRecord('approval', () => setTab('approvals'));
  // From the menu. Only a director has that tab.
  useOpenRecord('setup', () => { if (isDirector) setTab('setup'); });
  const [roster, setRoster] = useState<EmployeeProfile[]>([]);
  const [rows, setRows] = useState<TeamRow[]>([]);
  const [ones, setOnes] = useState<OneToOne[]>([]);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  const [leavePending, setLeavePending] = useState<LeaveRequest[]>([]);
  const [mine, setMine] = useState<NewsItem[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const today = dayHere();

  const isDirector = !!me && (rank(me.tier) >= 3 || me.department === 'MD');

  const load = async () => {
    if (!me) return;
    const setup = await loadStructure();
    const [people, leave, tasks, training, compliance, o, g, news] = await Promise.all([
      db.employees.toArray(), db.leaveRequests.toArray(), db.tasks.toArray(), db.trainingAssignments.toArray(),
      db.complianceRecords.toArray(), db.oneToOnes.toArray(), db.goals.toArray(), db.newsFeed.toArray(),
    ]);
    setRoster(people);
    setOnes(o); setGoals(g);
    setRows(teamOverview(me, people, { leave, tasks, training, compliance, oneToOnes: o, goals: g }, today));
    setApprovals(await pendingFor(me));
    setLeavePending(leave.filter((r) => r.status === 'Pending' && canDecide(me as any, r, people as any, setup.leave)));
    setMine(news.filter((n) => n.category === 'Announcement' && n.actor === me.name).sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
  };
  useEffect(() => { load(); }, [me?.id]);
  useSyncRefresh(load);

  const run = async (f: () => Promise<any>, ok: string) => {
    setMsg(null);
    try { await f(); setMsg({ ok: true, text: ok }); await load(); return true; }
    catch (e: any) { setMsg({ ok: false, text: e?.message || 'That didn’t work.' }); return false; }
  };

  if (!me) return <p className="text-xs text-slate-400">Loading…</p>;
  const position = normaliseTier(me.tier);
  const reach = rank(me.tier) >= 3 ? 'everyone' : rank(me.tier) === 2 ? `the ${me.department} department and anyone who reports to you` : 'the people who report to you';
  const attention = attentionList(rows, today);
  const inbox = approvals.length + leavePending.length;

  const tabs: { id: Tab; label: string; icon: React.ReactNode }[] = [
    { id: 'team', label: 'Team overview', icon: <Users className="w-3.5 h-3.5" /> },
    { id: 'workload', label: 'Workload', icon: <Gauge className="w-3.5 h-3.5" /> },
    { id: 'estimates', label: 'Estimates & departments', icon: <Timer className="w-3.5 h-3.5" /> },
    { id: 'people', label: '1:1s, goals & XP', icon: <Target className="w-3.5 h-3.5" /> },
    { id: 'appraisals', label: 'Appraisals', icon: <NotebookPen className="w-3.5 h-3.5" /> },
    { id: 'approvals', label: `Approvals${inbox ? ` (${inbox})` : ''}`, icon: <ClipboardCheck className="w-3.5 h-3.5" /> },
    { id: 'announce', label: 'Announcements', icon: <Megaphone className="w-3.5 h-3.5" /> },
    { id: 'see', label: 'Who can see what', icon: <Lock className="w-3.5 h-3.5" /> },
    ...(kpis ? [{ id: 'kpis' as Tab, label: 'KPIs & targets', icon: <Award className="w-3.5 h-3.5" /> }] : []),
    ...(isDirector ? [{ id: 'commission' as Tab, label: 'Commission', icon: <Coins className="w-3.5 h-3.5" /> }] : []),
    ...(isDirector ? [{ id: 'setup' as Tab, label: 'Business set-up', icon: <Building2 className="w-3.5 h-3.5" /> }] : []),
    ...(support ? [{ id: 'support' as Tab, label: 'Help and support', icon: <LifeBuoy className="w-3.5 h-3.5" /> }] : []),
  ];

  return (
    <div className="space-y-4">
      <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-4 space-y-3">
        <div>
          <h2 className="text-sm font-bold text-slate-100">Management</h2>
          <p className="text-xs text-slate-400">You're a {position.toLowerCase()}, so this covers {reach}{rows.length ? ` (${rows.length} ${rows.length === 1 ? 'person' : 'people'})` : ''}.</p>
        </div>
        <div className="flex flex-wrap gap-1 bg-slate-950 border border-slate-800 rounded-lg p-0.5" role="tablist">
          {tabs.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => { setTab(t.id); setMsg(null); }}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 ${tab === t.id ? 'bg-amber-500 text-slate-950' : 'text-slate-400 hover:text-slate-200'}`}>{t.icon}{t.label}</button>
          ))}
        </div>
      </div>
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-xs rounded-lg px-3 py-2 border ${msg.ok ? 'text-emerald-200 bg-emerald-500/10 border-emerald-500/20' : 'text-rose-200 bg-rose-500/10 border-rose-500/20'}`}>{msg.text}</p>}

      {tab === 'see' && <WhoCanSee />}

      {tab === 'team' && (
        <div className="space-y-3">
          {rows.length === 0 ? <p className="text-xs text-slate-500">Nobody is in your team on the roster yet. Set each person's manager in Org Roster.</p> : (
            <>
              {attention.length > 0 && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3">
                  <h3 className="text-xs font-bold text-amber-200 flex items-center gap-1 mb-1"><AlertTriangle className="w-3.5 h-3.5" /> Needs your attention</h3>
                  <ul className="text-[11px] space-y-0.5">{attention.slice(0, 12).map((a, i) => <li key={i} className={a.level === 'high' ? 'text-rose-200' : 'text-amber-100'}>{a.who}: {a.what}</li>)}</ul>
                </div>
              )}
              <div className="overflow-x-auto rounded-xl border border-slate-800">
                <table className="w-full text-[11px]">
                  <thead className="bg-slate-900 text-slate-400"><tr>{['Person', 'Today', 'Level', 'Tasks', 'Training', 'Compliance', 'Last 1:1', 'Goals'].map((h) => <th key={h} className="text-left px-3 py-2">{h}</th>)}</tr></thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.person.id} className="border-t border-slate-800">
                        <td className="px-3 py-2 text-slate-100">{r.person.name}<span className="text-slate-500"> · {normaliseTier(r.person.tier)}, {r.person.department}</span></td>
                        <td className="px-3 py-2">{r.away ? <span className="text-purple-300">{r.away.leaveType || 'Leave'} until {r.away.endDate}</span> : <span className="text-emerald-300">In</span>}</td>
                        <td className="px-3 py-2 text-slate-300">{r.level} · {r.levelTitle}</td>
                        <td className="px-3 py-2 text-slate-300">{r.openTasks}{r.overdueTasks ? <span className="text-rose-300"> ({r.overdueTasks} late)</span> : ''}</td>
                        <td className="px-3 py-2 text-slate-300">{r.trainingDue + r.trainingOverdue ? `${r.trainingDue} to do` : 'Up to date'}{r.trainingOverdue ? <span className="text-rose-300"> · {r.trainingOverdue} overdue</span> : ''}</td>
                        <td className="px-3 py-2">{r.complianceLapsed ? <span className="text-rose-300">{r.complianceLapsed} lapsed</span> : r.complianceSoon ? <span className="text-amber-300">{r.complianceSoon} due soon</span> : <span className="text-slate-500">OK</span>}</td>
                        <td className="px-3 py-2 text-slate-400">{r.lastOneToOne || 'None'}</td>
                        <td className="px-3 py-2 text-slate-400">{r.activeGoals}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {tab === 'workload' && <WorkloadPanel me={me} />}
      {tab === 'estimates' && <EstimatesPanel me={me} />}

      {tab === 'people' && <PeopleTab me={me} rows={rows} ones={ones} goals={goals} run={run} />}

      {tab === 'appraisals' && <AppraisalsDesk me={me} />}

      {tab === 'approvals' && (
        <div className="space-y-3">
          {leavePending.length > 0 && (
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 flex items-center justify-between">
              <p className="text-xs text-slate-200">{leavePending.length} leave request{leavePending.length > 1 ? 's' : ''} waiting for you ({leavePending.map((l) => l.employeeName).join(', ')}).</p>
              {onOpenLeave && <button onClick={onOpenLeave} className={`${btn} bg-amber-500 text-slate-950`}>Review leave</button>}
            </div>
          )}
          {approvals.length === 0 && leavePending.length === 0 && <p className="text-xs text-slate-500">Nothing waiting for you.</p>}
          {approvals.filter((a) => a.kind === 'form').map((a) => <Agree key={a.id} r={a} me={me} onDone={load} />)}
          {approvals.filter((a) => a.kind !== 'form').map((a) => <ApprovalCard key={a.id} a={a} onDecide={(ok, note) => run(() => decideApproval(a.id, me, ok, note), ok ? 'Approved.' : 'Sent back with your note.')} />)}
        </div>
      )}

      {tab === 'announce' && <AnnounceTab me={me} mine={mine} run={run} />}
      {tab === 'commission' && isDirector && me && <CommissionDesk me={me} />}
      {tab === 'kpis' && kpis}
      {tab === 'setup' && isDirector && <SetupTab run={run} />}
      {tab === 'support' && support}
    </div>
  );
}

function ApprovalCard({ a, onDecide }: { a: ApprovalRequest; onDecide: (ok: boolean, note?: string) => void }) {
  const [note, setNote] = useState('');
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 space-y-2">
      <div className="flex flex-wrap justify-between gap-2">
        <p className="text-xs font-semibold text-slate-100">{APPROVAL_LABEL[a.kind] ?? 'Request'}: {a.title}{a.kind === 'sales_steps' && !a.amount ? '' : ` · ${gbp(a.amount)}`}</p>
        <span className="text-[10px] text-slate-500">from {a.requestedBy} · {a.createdAt.slice(0, 10)}</span>
      </div>
      <ul className="text-[11px] text-amber-200 list-disc ml-5">{a.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
      {a.kind === 'expense' && <ClaimDetails id={a.ref} />}
      {a.needsCosts && <QuoteMargin id={a.ref} />}
      <div className="flex flex-wrap gap-2 items-center">
        <input aria-label="Note" className={`${input} max-w-sm`} placeholder="Note (needed to send it back)" value={note} onChange={(e) => setNote(e.target.value)} />
        <button onClick={() => onDecide(true, note)} className={`${btn} bg-emerald-500 text-slate-950`}><CheckCircle2 className="w-3.5 h-3.5" /> Approve</button>
        <button onClick={() => onDecide(false, note)} className={`${btn} border border-slate-700 text-rose-300`}><XCircle className="w-3.5 h-3.5" /> Send back</button>
      </div>
    </div>
  );
}

/** For a quote written by someone who can't see costs: what its margin is, with anything they couldn't fill in taken from stock. */
function QuoteMargin({ id }: { id: string }) {
  const [say, setSay] = useState('Working out the margin…');
  useEffect(() => {
    void (async () => {
      const q = await db.quotes.get(id), stock = new Map((await db.inventory.toArray()).map((i) => [normaliseSku(i.sku), i.unitCost]));
      const t = q && quoteTotals(fillFromStock('quote', q, (sku) => stock.get(normaliseSku(sku))));
      setSay(!t ? 'That quote hasn’t arrived on this computer yet.' : t.marginPct == null ? 'Something on it has no cost, so its margin can’t be worked out. Open the quote to see which.' : t.net < t.cost! ? `It loses ${gbp(t.cost! - t.net)}: it’s being sold for less than it costs.` : `It makes ${gbp(t.net - t.cost!)}, a margin of ${t.marginPct}%.`);
    })().catch(() => setSay('The margin couldn’t be worked out.'));
  }, [id]);
  return <p className="text-xs text-slate-200">{say}</p>;
}

function PeopleTab({ me, rows, ones, goals, run }: { me: EmployeeProfile; rows: TeamRow[]; ones: OneToOne[]; goals: Goal[]; run: (f: () => Promise<any>, ok: string) => Promise<boolean | undefined> }) {
  const [who, setWho] = useState<number | null>(rows[0]?.person.id ?? null);
  const [note, setNote] = useState({ date: dayHere(), notes: '', actions: [] as OneToOne['actions'] });
  const [goal, setGoal] = useState({ title: '', measure: '', dueOn: '' }), bigger = useOrgGoals();
  const [award, setAward] = useState({ amount: 25, reason: '' });
  const [history, setHistory] = useState<XpEvent[]>([]);
  useEffect(() => { if (who != null) xpHistory(who, 8).then(setHistory); }, [who, rows]);
  if (!rows.length) return <p className="text-xs text-slate-500">Nobody is in your team on the roster yet.</p>;
  const person = rows.find((r) => r.person.id === who)?.person;
  const theirOnes = ones.filter((o) => o.employeeId === who).sort((a, b) => b.date.localeCompare(a.date));
  const theirGoals = goals.filter((g) => g.employeeId === who && g.status !== 'dropped');
  const limit = awardLimit(me.tier);

  return (
    <div className="grid lg:grid-cols-[220px_1fr] gap-4">
      <ul className="space-y-1" aria-label="Team members">
        {rows.map((r) => (
          <li key={r.person.id}><button aria-pressed={who === r.person.id} onClick={() => setWho(r.person.id!)} className={`w-full text-left px-3 py-2 rounded-lg text-xs ${who === r.person.id ? 'bg-amber-500/15 text-amber-200 border border-amber-500/30' : 'text-slate-300 hover:bg-slate-900 border border-transparent'}`}>{r.person.name}<span className="block text-[10px] text-slate-500">Level {r.level} · {r.levelTitle}</span></button></li>
        ))}
      </ul>
      {person && (
        <div className="space-y-4">
          <section className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 space-y-2">
            <h3 className="text-xs font-bold text-slate-100">1:1 with {person.name}</h3>
            <p className="text-[11px] text-slate-400">With team sync on, anyone who can open the shared space can read these notes. Keep anything private in Appraisals, which stay on this computer.</p>
            <div className="flex gap-2 items-center text-[11px] text-slate-400">Date <input aria-label="Date" type="date" value={note.date} onChange={(e) => setNote({ ...note, date: e.target.value })} className="bg-slate-950 border border-slate-800 rounded-md px-2 py-1 text-slate-200" /></div>
            <textarea aria-label="1:1 notes" rows={3} className={input} placeholder="How it went, wins, worries, support needed" value={note.notes} onChange={(e) => setNote({ ...note, notes: e.target.value })} />
            {note.actions.map((a, i) => (
              <div key={i} className="flex gap-2 items-center">
                <input aria-label={`Action ${i + 1}`} className={input} value={a.text} placeholder="Action" onChange={(e) => setNote({ ...note, actions: note.actions.map((x, j) => j === i ? { ...x, text: e.target.value } : x) })} />
                <select aria-label="Who will do it" value={a.owner} onChange={(e) => setNote({ ...note, actions: note.actions.map((x, j) => j === i ? { ...x, owner: e.target.value as any } : x) })} className="bg-slate-950 border border-slate-800 rounded-md px-2 py-1 text-xs text-slate-200"><option value="employee">{person.name}</option><option value="manager">Me</option></select>
              </div>
            ))}
            <div className="flex gap-2">
              <button onClick={() => setNote({ ...note, actions: [...note.actions, { text: '', done: false, owner: 'employee' }] })} className={`${btn} border border-slate-700 text-slate-300`}><Plus className="w-3.5 h-3.5" /> Action</button>
              <button onClick={async () => { if (await run(() => saveOneToOne(me, { employeeId: person.id!, ...note }), '1:1 saved.')) setNote({ date: dayHere(), notes: '', actions: [] }); }} className={`${btn} bg-amber-500 text-slate-950`}>Save 1:1</button>
            </div>
            {theirOnes.length > 0 && (
              <ul className="space-y-2 pt-2 border-t border-slate-800">
                {theirOnes.slice(0, 5).map((o) => (
                  <li key={o.id} className="text-[11px]">
                    <p className="text-slate-400">{ukDate(o.date)} · {o.managerName}</p>
                    {o.notes && <p className="text-slate-200 whitespace-pre-line">{o.notes}</p>}
                    {o.actions.map((a, i) => (
                      <label key={i} className="flex items-center gap-1 text-slate-300">
                        <input type="checkbox" checked={a.done} onChange={() => run(() => saveOneToOne(me, { ...o, actions: o.actions.map((x, j) => j === i ? { ...x, done: !x.done } : x) }), 'Updated.')} />
                        <span className={a.done ? 'line-through text-slate-500' : ''}>{a.text}</span><span className="text-slate-500">({a.owner === 'manager' ? o.managerName : person.name})</span>
                      </label>
                    ))}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 space-y-2">
            <h3 className="text-xs font-bold text-slate-100">Goals</h3>
            <p className="text-[11px] text-slate-400">The company’s and teams’ goals are in Employee Hub → My goals.</p>
            {theirGoals.map((g) => (
              <div key={g.id} className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className={`flex-1 ${g.status === 'done' ? 'text-emerald-300' : 'text-slate-200'}`}>{g.title}{g.measure ? <span className="text-slate-500"> · {g.measure}</span> : ''}{g.dueOn ? <span className="text-slate-500"> · by {g.dueOn}</span> : ''}</span>
                <input aria-label={`Progress on ${g.title}`} type="range" min={0} max={100} step={5} value={g.progress} onChange={(e) => run(() => saveGoal(me, { ...g, progress: Number(e.target.value) }), 'Progress saved.')} className="accent-amber-500 w-32" />
                <span className="w-10 text-right text-slate-400">{g.progress}%</span>
                <button aria-label={`Drop ${g.title}`} onClick={() => run(() => saveGoal(me, { ...g, status: 'dropped' }), 'Goal dropped.')} className="text-slate-500 hover:text-rose-300"><Trash2 className="w-3.5 h-3.5" /></button>
                {g.status === 'active' && <div className="w-full"><HelpsWith me={me} goal={g} goals={bigger} onSaved={() => void run(async () => {}, 'Saved.')} /></div>}
              </div>
            ))}
            <div className="grid md:grid-cols-[1fr_1fr_140px_auto] gap-2">
              <input aria-label="Goal" className={input} placeholder="Goal, e.g. Win 5 new accounts" value={goal.title} onChange={(e) => setGoal({ ...goal, title: e.target.value })} />
              <input aria-label="How it's measured" className={input} placeholder="How it's measured (optional)" value={goal.measure} onChange={(e) => setGoal({ ...goal, measure: e.target.value })} />
              <input aria-label="Goal due" type="date" className={input} value={goal.dueOn} onChange={(e) => setGoal({ ...goal, dueOn: e.target.value })} />
              <button onClick={async () => { if (await run(() => saveGoal(me, { employeeId: person.id!, title: goal.title, measure: goal.measure || undefined, dueOn: goal.dueOn || undefined, progress: 0, status: 'active' }), 'Goal added.')) setGoal({ title: '', measure: '', dueOn: '' }); }} className={`${btn} bg-amber-500 text-slate-950`}>Add goal</button>
            </div>
          </section>

          <section className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 space-y-2">
            <h3 className="text-xs font-bold text-slate-100">Award XP</h3>
            <p className="text-[11px] text-slate-400">For something worth recognising. Up to {limit} XP at a time; it shows in their history with your name and reason.</p>
            <div className="grid md:grid-cols-[100px_1fr_auto] gap-2">
              <input aria-label="XP amount" type="number" min={1} max={limit} className={input} value={award.amount} onChange={(e) => setAward({ ...award, amount: Number(e.target.value) })} />
              <input aria-label="Reason for award" className={input} placeholder="What for, e.g. Covered three shifts in a week" value={award.reason} onChange={(e) => setAward({ ...award, reason: e.target.value })} />
              <button onClick={async () => { if (await run(() => managerAward(me, person.id!, award.amount, award.reason), `${award.amount} XP awarded to ${person.name}.`)) setAward({ amount: 25, reason: '' }); }} className={`${btn} bg-amber-500 text-slate-950`}><Award className="w-3.5 h-3.5" /> Award</button>
            </div>
            {history.length > 0 && <ul className="text-[11px] text-slate-400 pt-1">{history.map((h) => <li key={h.id} className="flex justify-between"><span>{h.reason}{h.awardedBy ? ` (${h.awardedBy})` : ''}</span><span className="text-amber-300">+{h.amount}</span></li>)}</ul>}
          </section>
        </div>
      )}
    </div>
  );
}

function AnnounceTab({ me, mine, run }: { me: EmployeeProfile; mine: NewsItem[]; run: (f: () => Promise<any>, ok: string) => Promise<boolean | undefined> }) {
  const audiences = audiencesFor(me.tier);
  const [f, setF] = useState({ title: '', content: '', audience: audiences[audiences.length - 1] || 'team' as AnnouncementAudience, pinDays: 0 });
  const label: Record<AnnouncementAudience, string> = { team: 'My team', department: `${me.department} department`, company: 'Whole company' };
  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 space-y-2">
        <input aria-label="Announcement headline" maxLength={120} className={input} placeholder="Headline" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
        <textarea aria-label="Announcement details" rows={3} maxLength={600} className={input} placeholder="Details (optional)" value={f.content} onChange={(e) => setF({ ...f, content: e.target.value })} />
        <div className="flex flex-wrap gap-2 items-center text-[11px] text-slate-400">
          <label>Who sees it <select value={f.audience} onChange={(e) => setF({ ...f, audience: e.target.value as AnnouncementAudience })} className="bg-slate-950 border border-slate-800 rounded-md px-2 py-1 text-slate-200">{audiences.map((a) => <option key={a} value={a}>{label[a]}</option>)}</select></label>
          <label>Pin <select value={f.pinDays} onChange={(e) => setF({ ...f, pinDays: Number(e.target.value) })} className="bg-slate-950 border border-slate-800 rounded-md px-2 py-1 text-slate-200"><option value={0}>No</option><option value={1}>1 day</option><option value={7}>1 week</option><option value={30}>30 days</option></select></label>
          <button onClick={async () => { if (await run(() => postAnnouncement(me, { ...f, pinDays: f.pinDays || undefined }), 'Posted to the ticker.')) setF({ ...f, title: '', content: '' }); }} className={`${btn} bg-amber-500 text-slate-950`}><Megaphone className="w-3.5 h-3.5" /> Post to the ticker</button>
        </div>
      </div>
      <h3 className="text-xs font-bold text-slate-300">Your announcements</h3>
      {mine.length === 0 && <p className="text-xs text-slate-500">None yet.</p>}
      {mine.map((n) => (
        <div key={n.id} className="flex items-center justify-between rounded-lg border border-slate-800 px-3 py-2 text-[11px]">
          <span className="text-slate-200">{n.title} <span className="text-slate-500">· {n.teamOf != null ? 'team' : n.department === 'Company-Wide' ? 'company' : n.department} · {n.createdAt.slice(0, 10)}</span></span>
          <button aria-label={`Delete ${n.title}`} onClick={() => run(() => db.newsFeed.delete(n.id!), 'Removed from the ticker.')} className="text-slate-500 hover:text-rose-300"><Trash2 className="w-3.5 h-3.5" /></button>
        </div>
      ))}
    </div>
  );
}

function SetupTab({ run }: { run: (f: () => Promise<any>, ok: string) => Promise<boolean | undefined> }) {
  const [s, setS] = useState<BusinessStructure | null>(null);
  const [locks, setLocks] = useState<Locks | null>(null);
  useEffect(() => { loadStructure().then(setS); loadLocks().then(setLocks); }, []);
  const errors = useMemo(() => (s ? validateStructure(s) : []), [s]);
  if (!s) return null;
  const setRule = (i: number, patch: Partial<ApprovalRule>) => setS({ ...s, rules: s.rules.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  const toggleType = (t: OrderType) => setS({ ...s, orders: { ...s.orders, types: s.orders.types.includes(t) ? s.orders.types.filter((x) => x !== t) : [...s.orders.types, t] } });

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-2">
        <h3 className="text-xs font-bold text-slate-100">Shape of the business</h3>
        <div className="grid md:grid-cols-2 gap-2">
          {(Object.keys(SHAPE_LABEL) as OrgShape[]).map((k) => (
            <label key={k} className={`flex items-center gap-2 text-xs rounded-lg border px-3 py-2 ${s.shape === k ? 'border-amber-500/50 text-amber-200' : 'border-slate-800 text-slate-300'}`}>
              <input type="radio" name="shape" checked={s.shape === k} onChange={() => {
                if (s.shape !== k && confirm('Use the suggested approval rules and order types for this shape? Your quote settings and sites are kept.')) { const p = preset(k); setS({ ...s, ...p, quotes: s.quotes, sites: s.sites.length ? s.sites : p.sites }); }
                else setS({ ...s, shape: k });
              }} />
              {SHAPE_LABEL[k]}
            </label>
          ))}
        </div>
        {s.shape === 'multi_site' && (
          <label className="block text-[11px] text-slate-400">Sites (one per line)
            <textarea aria-label="Sites" rows={3} className={input} value={s.sites.join('\n')} onChange={(e) => setS({ ...s, sites: e.target.value.split('\n') })} />
          </label>
        )}
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-2">
        <h3 className="text-xs font-bold text-slate-100">When someone senior must approve</h3>
        <p className="text-[11px] text-slate-500">Anyone at or above the level can approve their own. If nobody that senior is on the roster, the most senior people approve.</p>
        {s.rules.length === 0 && <p className="text-[11px] text-slate-400">No rules: nothing needs approval.</p>}
        {s.rules.map((r, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2 text-xs">
            <select aria-label={`Rule ${i + 1} type`} value={r.kind} onChange={(e) => setRule(i, { kind: e.target.value as RuleKind })} className="bg-slate-950 border border-slate-800 rounded-md px-2 py-1 text-slate-200">
              <option value="quote_discount">Quote discount over (%)</option><option value="quote_value">Quote net value over ({homeUnit()})</option>
              <option value="quote_margin">Quote margin under (%)</option><option value="po_value">Purchase order over ({homeUnit()})</option>
            </select>
            <input aria-label={`Rule ${i + 1} threshold`} type="number" min={0} value={r.threshold} onChange={(e) => setRule(i, { threshold: Number(e.target.value) })} className="w-28 bg-slate-950 border border-slate-800 rounded-md px-2 py-1 text-slate-200" />
            <span className="text-slate-400">needs</span>
            <select aria-label={`Rule ${i + 1} approver`} value={r.rank} onChange={(e) => setRule(i, { rank: Number(e.target.value) as 1 | 2 | 3 })} className="bg-slate-950 border border-slate-800 rounded-md px-2 py-1 text-slate-200">
              {([1, 2, 3] as const).map((n) => <option key={n} value={n}>{RANK_LABEL[n]}</option>)}
            </select>
            <span className="text-[10px] text-slate-500">{RULE_LABEL[r.kind](r.threshold)}</span>
            <button aria-label={`Delete rule ${i + 1}`} onClick={() => setS({ ...s, rules: s.rules.filter((_, j) => j !== i) })} className="text-slate-500 hover:text-rose-300"><Trash2 className="w-3.5 h-3.5" /></button>
          </div>
        ))}
        <button onClick={() => setS({ ...s, rules: [...s.rules, { kind: 'quote_discount', threshold: 10, rank: 2 }] })} className={`${btn} border border-slate-700 text-slate-300`}><Plus className="w-3.5 h-3.5" /> Add rule</button>
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-2">
        <h3 className="text-xs font-bold text-slate-100">Who can approve leave</h3>
        <p className="text-[11px] text-slate-400">The MD and directors always can. Nobody approves their own.</p>
        <label className="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked={s.leave.managers} onChange={(e) => setS({ ...s, leave: { ...s.leave, managers: e.target.checked } })} /> Managers: someone’s own manager, those above, and managers of their department</label>
        <label className="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked={s.leave.hr} onChange={(e) => setS({ ...s, leave: { ...s.leave, hr: e.target.checked } })} /> HR: for everyone except directors and HR’s own staff</label>
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-2">
        <h3 className="text-xs font-bold text-slate-100">Paying suppliers</h3>
        <TwoPeople run={run} setup={s} onSetup={setS} />
      </section>

      <OwnFieldsForm value={s.ownFields} onChange={(ownFields) => setS({ ...s, ownFields })} />

      <WorkedOutForm value={s.workedOut} own={(s.ownFields ?? []).filter((f) => !locks?.has(ownDetail(f.id)))} onChange={(workedOut) => setS({ ...s, workedOut })} />

      <LeadScoringForm value={s.leadScoring} book={{ own: (s.ownFields ?? []).filter((f) => !locks?.has(ownDetail(f.id))), worked: s.workedOut ?? [] }} onChange={(leadScoring) => setS({ ...s, leadScoring })} />

      <SalesStepsForm value={s.salesSteps} fields={fieldsOn(s.ownFields, 'customer').filter((f) => !locks?.has(ownDetail(f.id)))} onChange={(salesSteps) => setS({ ...s, salesSteps })} />

      <PipelinesForm value={s.pipelines} onChange={(pipelines) => setS({ ...s, pipelines })} />

      <CompetitorsForm value={s.competitors} onChange={(competitors) => setS({ ...s, competitors })} />

      <ReferralForm value={s.referralReward} onChange={(referralReward) => setS({ ...s, referralReward })} />

      <LoyaltyForm value={s.loyalty} onChange={(loyalty) => setS({ ...s, loyalty })} />

      <section className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-2">
        <h3 className="text-xs font-bold text-slate-100">Orders from the customer portal</h3>
        <label className="block space-y-1 text-[11px] text-slate-400">What to tell customers about delivery: when, how, and what it costs. They see it before they order.
          <textarea rows={3} maxLength={1000} value={s.deliveryNote ?? ''} onChange={(e) => setS({ ...s, deliveryNote: e.target.value })} placeholder={`We deliver on Fridays. It’s free over ${homeSign()}100, and ${homeSign()}8 plus ${taxWord()} below that.`} className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200" /></label>
      </section>

      <TerritoriesForm value={s.territories} onChange={(territories) => setS({ ...s, territories })} />

      <LeadSharingForm value={s.leadSharing} onChange={(leadSharing) => setS({ ...s, leadSharing })} />

      <TargetsForm value={s.tickets} onChange={(tickets) => setS({ ...s, tickets })} />

      <section className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-2">
        <h3 className="text-xs font-bold text-slate-100">Quotes</h3>
        <div className="grid md:grid-cols-3 gap-2 text-[11px] text-slate-400">
          <label>Number prefix<input aria-label="Quote prefix" className={input} value={s.quotes.prefix} onChange={(e) => setS({ ...s, quotes: { ...s.quotes, prefix: e.target.value.toUpperCase() } })} /></label>
          <label>Valid for (days)<input aria-label="Quote validity" type="number" min={1} max={365} className={input} value={s.quotes.validityDays} onChange={(e) => setS({ ...s, quotes: { ...s.quotes, validityDays: Number(e.target.value) } })} /></label>
          <label>Usual deposit (%)<input aria-label="Usual deposit" type="number" min={0} max={100} className={input} value={s.quotes.depositPct} onChange={(e) => setS({ ...s, quotes: { ...s.quotes, depositPct: Number(e.target.value) } })} /></label>
        </div>
        <label className="block text-[11px] text-slate-400">Terms printed on every quote<textarea aria-label="Quote terms" rows={2} className={input} value={s.quotes.terms} onChange={(e) => setS({ ...s, quotes: { ...s.quotes, terms: e.target.value } })} /></label>
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-2">
        <h3 className="text-xs font-bold text-slate-100">Selling over the counter</h3>
        <label className="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked={!!s.till} onChange={(e) => setS({ ...s, till: e.target.checked || undefined })} /> Show the till to everyone</label>
        <p className="text-[11px] text-slate-400">Scan or pick, take cash or use your own card machine, print or email receipts, and count up at the end of the day.</p>
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-2">
        <h3 className="text-xs font-bold text-slate-100">Orders you take</h3>
        {(Object.keys(ORDER_TYPE_LABEL) as OrderType[]).map((t) => (
          <label key={t} className="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked={s.orders.types.includes(t)} onChange={() => toggleType(t)} /> {ORDER_TYPE_LABEL[t]}</label>
        ))}
        <label className="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked={s.orders.partShipments} onChange={(e) => setS({ ...s, orders: { ...s.orders, partShipments: e.target.checked } })} /> Send what's in stock now and the rest later</label>
      </section>

      {errors.length > 0 && <ul role="alert" className="text-xs text-rose-300 list-disc ml-5">{errors.map((e) => <li key={e}>{e}</li>)}</ul>}
      <button disabled={errors.length > 0} onClick={() => run(() => saveStructure({ ...s, sites: s.sites.map((x) => x.trim()).filter(Boolean) }), 'Saved. New quotes, purchase orders, leave, sales steps and territories follow these rules. With team sync on, the whole team gets them.')} className={`${btn} bg-amber-500 text-slate-950`}>Save set-up</button>
    </div>
  );
}

/** Two people for supplier bank details. Whoever sets it is the only one who can change it. */
function TwoPeople({ run, setup, onSetup }: { run: (f: () => Promise<void>, ok: string) => void; setup: BusinessStructure; onSetup: (s: BusinessStructure) => void }) {
  const [book, setBook] = useState(loadBook);
  const [computers, setComputers] = useState<{ key: string; actor: string }[]>([]);
  const [owners, setOwners] = useState<Record<string, string> | null>(null);
  const [staff, setStaff] = useState<string[]>([]);
  const [problem, setProblem] = useState('');
  const sync = !!loadTeamSyncSettings()?.enabled;
  const on = needsTwo(setup, book), rule = book.rule;
  const mine = !rule || rule.author === book.me;
  useEffect(() => {
    const read = () => { storedBook().then(setBook).catch(() => {}); };
    read();
    db.employees.toArray().then((e) => setStaff([...new Set(e.map((x) => x.name))].sort())).catch(() => {});
    teamComputers().then(setComputers).catch((e) => setProblem(e.message));
    window.addEventListener(BANK_VOTES_EVENT, read);
    return () => window.removeEventListener(BANK_VOTES_EVENT, read);
  }, []);
  const who = owners ?? rule?.owners ?? {};
  const me = loadIdentity()?.name || 'Someone';
  const save = (next: boolean) => run(async () => {
    const s = { ...(await loadStructure()), twoForPayments: next || undefined };
    await saveStructure(s);
    onSetup({ ...setup, twoForPayments: next || undefined });
    await shareBankRule({ on: next, owners: who, name: me });
    setOwners(null);
  }, next ? 'On. Suppliers’ bank details now need two people.' : 'Off. One person can confirm bank details again.');
  const unnamed = computers.filter((c) => !Object.hasOwn(who, c.key) || !who[c.key]).length;
  return (
    <div className="space-y-2 text-xs text-slate-300">
      <p>Two people for bank details: <strong className={on ? 'text-emerald-300' : 'text-slate-400'}>{on ? 'on' : 'off'}</strong>. Whoever enters a supplier’s details can’t be the one who confirms them.</p>
      {!sync && !on && <p className="text-[11px] text-slate-500">Needs team sync, so there’s somebody else to ask.</p>}
      {rule && <p className="text-[11px] text-slate-400">Set by {rule.name}{mine ? ' (you)' : `. Only ${rule.name} can change it`}.</p>}
      {book.claim && !mine && <div className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-2.5 space-y-1.5"><p>{book.claim.name} has set this too, and wants it <strong>{book.claim.on ? 'on' : 'off'}</strong>. Nothing changes here unless you accept. Do that only if {rule!.name} has left or asked you to, and check with {book.claim.name} in person.</p><button className={`${btn} border border-amber-500/50 text-amber-200`} onClick={() => run(acceptBankRule, `This computer now follows ${book.claim!.name}.`)}>Accept {book.claim.name}’s setting</button></div>}
      {computers.length > 0 && mine && (
        <div className="space-y-1.5">
          <p className="text-[11px] text-slate-400">Your folder or server can tell computers apart, not people. Say whose each one is, so nobody can do both parts from two of them. Check with each person: a computer can call itself anything.</p>
          {computers.map((c) => <label key={c.key} className="flex flex-wrap items-center gap-2"><span className="min-w-40">“{c.actor}” <span className="font-mono text-[10px] text-slate-500">{c.key.slice(4, 12)}</span></span><select aria-label={`Whose computer is ${c.actor}`} value={who[c.key] || ''} onChange={(e) => setOwners({ ...who, [c.key]: e.target.value })} className="bg-slate-950 border border-slate-800 rounded-md px-2 py-1 text-slate-200"><option value="">Not sure: don’t count it</option>{[...new Set([...staff, ...(who[c.key] ? [who[c.key]] : [])])].map((n) => <option key={n}>{n}</option>)}</select></label>)}
          {on && unnamed > 0 && <p className="text-[11px] text-amber-300">{unnamed === 1 ? 'One computer isn’t' : `${unnamed} computers aren’t`} put down to anyone, so nothing done on {unnamed === 1 ? 'it' : 'them'} counts.</p>}
        </div>
      )}
      {problem && <p role="alert" className="text-[11px] text-rose-300">{problem}</p>}
      <div className="flex flex-wrap gap-2">
        {on && computers.length > 0 && mine && <button disabled={!owners} onClick={() => save(true)} className={`${btn} bg-amber-500 text-slate-950`}>Save whose computers these are</button>}
        <button disabled={!sync || !mine} onClick={() => save(!on)} className={`${btn} border border-slate-700 text-slate-200`}>{on ? 'Turn it off' : 'Turn it on'}</button>
      </div>
      {!on && sync && <p className="text-[11px] text-slate-500">Suppliers you’ve already confirmed will need confirming once more, by a second person. Everyone in your team space can see these bank details.</p>}
    </div>
  );
}
