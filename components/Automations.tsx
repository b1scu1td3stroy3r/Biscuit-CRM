'use client';

// Marketing → Automations: build one step by step, switch it on, and see who
// is part-way through and which emails are waiting to be checked.

import { homeUnit } from '../packages/storage/src/homeCurrency';
import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { ArrowDown, ArrowUp, Check, Clock, Filter, Flag, GitBranch, ListChecks, PencilLine, Mail, MoveRight, Play, Users, Plus, Power, RotateCcw, Trash2, X, Zap } from 'lucide-react';
import { locale, inUK } from '../packages/storage/src/country';
import { db, Contact } from '../packages/storage/src/db';
import {
  Automation, AutomationRun, automationProblems, allSteps, canStartByHand, canWaitFor, Condition, MAX_DEPTH, describeStep, newAutomation, newStep, STARTERS, Step, STOPS, SURGE, TriggerKind, TRIGGERS, whoStarts,
} from '../packages/storage/src/automation';
import { approveEmail, deleteAutomation, draftEmail, retryRun, runAutomations, runsHere, settleHeld, skipEmail, startFor, stopRun, switchOff, switchOn } from '../packages/storage/src/automationRunner';
import { CustomerGroup, groupProblems } from '../packages/storage/src/customerGroups';
import { MERGE_FIELDS } from '../packages/storage/src/marketing';
import type { OwnField } from '../packages/storage/src/ownFields';
import { WORKED_ID } from '../packages/storage/src/workedOut';
import { useGroups } from './useGroups';

const btn = 'px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition disabled:opacity-40 disabled:cursor-not-allowed';
const input = 'w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-hidden focus:border-rose-400';
const STAGES: Contact['stage'][] = ['Prospect', 'Lead', 'Callback', 'Sales', 'Logistics', 'Customer Service', 'Winback'];
const when = (iso: string) => new Date(iso).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const ICONS: Record<Step['kind'], React.ReactNode> = {
  wait: <Clock className="w-3.5 h-3.5 text-sky-300" />, only_if: <Filter className="w-3.5 h-3.5 text-amber-300" />, email: <Mail className="w-3.5 h-3.5 text-rose-300" />,
  task: <ListChecks className="w-3.5 h-3.5 text-emerald-300" />, move: <MoveRight className="w-3.5 h-3.5 text-indigo-300" />, fill: <PencilLine className="w-3.5 h-3.5 text-teal-300" />,
  split: <GitBranch className="w-3.5 h-3.5 text-fuchsia-300" />, finish: <Flag className="w-3.5 h-3.5 text-slate-400" />,
};
const ADD: [Step['kind'], string][] = [['wait', 'Wait'], ['only_if', 'Check'], ['email', 'Email'], ['task', 'Task'], ['move', 'Move stage'], ['fill', 'Fill in a field'], ['split', 'Split'], ['finish', 'Finish']];
type GroupName = (id: string) => string;
const triggerText = (a: Automation, group: GroupName) => (a.trigger.kind === 'by_hand' ? 'For people you choose' : a.trigger.kind === 'joins_group' ? `Someone comes into ${group(a.trigger.groupId || '')}` : a.trigger.kind === 'stage' ? `Someone moves to ${a.trigger.stage || '…'}` : TRIGGERS.find(t => t.kind === a.trigger.kind)!.label);
const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;

function useLive<T>(query: () => Promise<T[]>): T[] | undefined {
  const [rows, setRows] = useState<T[]>();
  useEffect(() => {
    const sub = liveQuery(query).subscribe({ next: setRows, error: () => setRows([]) });
    return () => sub.unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return rows;
}

export default function Automations({ sources, canSend, contacts }: { sources: string[]; canSend: boolean; contacts: Contact[] }) {
  const list = useLive<Automation>(() => db.automations.toArray());
  const runs = useLive<AutomationRun>(() => db.automationRuns.toArray());
  const [editing, setEditing] = useState<Automation | null>(null);
  const [starting, setStarting] = useState<Automation | null>(null);
  const [said, setSaid] = useState('');
  const [error, setError] = useState('');
  const groups = useGroups(contacts);
  if (!list || !runs || !groups) return <div className="text-xs text-slate-400">Loading automations…</div>;

  const act = async (f: () => Promise<unknown>) => {
    setError(''); setSaid('');
    try { await f(); runAutomations().catch(() => {}); } catch (e: any) { setError(e.message); }
  };
  const groupName: GroupName = id => { const g = groups.groups.find(x => x.id === id); return g ? `“${g.name}”` : 'a group that’s been deleted'; };
  const toCheck = runs.filter(r => r.status === 'review');
  const sorted = [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-xs text-slate-400 max-w-2xl">Follow-ups that happen by themselves. They run while Biscuit CRM is open on the computer that switched them on, and catch up when you open it again. Emails go from your own mailbox. Biscuit CRM can’t see replies, so stop someone’s follow-ups here if they write back.</p>
        <button onClick={() => setEditing(newAutomation())} className={`${btn} bg-rose-600 hover:bg-rose-500 text-white`}><Plus className="w-3.5 h-3.5" /> New automation</button>
      </div>
      {error && <div role="alert" className="p-2.5 rounded-lg text-xs bg-rose-500/10 text-rose-200 border border-rose-500/30">{error}</div>}

      {said && <div role="status" className="p-2.5 rounded-lg text-xs bg-emerald-500/10 text-emerald-200 border border-emerald-500/30">{said}</div>}

      {toCheck.length > 0 && (
        <section className="p-4 rounded-xl border border-amber-500/30 bg-amber-500/5 space-y-3">
          <h3 className="text-sm font-bold text-amber-200">Emails to check ({toCheck.length})</h3>
          {!canSend && <p className="text-[11px] text-amber-200">Biscuit CRM isn’t allowed to send email yet. Anything you approve waits until it is.</p>}
          {toCheck.length > 1 && <ApproveAll runs={toCheck} contacts={contacts} act={act} />}
          {toCheck.slice(0, 20).map(r => <ReviewCard key={r.id} run={r} automation={list.find(a => a.id === r.automationId)} act={act} />)}
          {toCheck.length > 20 && <p className="text-[11px] text-amber-200">The first 20 of {toCheck.length}. More appear as you go.</p>}
        </section>
      )}

      {sorted.length === 0 ? (
        <div className="grid md:grid-cols-2 gap-3">
          {STARTERS.map(s => (
            <button key={s.title} onClick={() => setEditing(s.make())} className="text-left p-4 rounded-xl border border-slate-800 bg-slate-900/60 hover:border-rose-500/50 transition space-y-1">
              <div className="text-sm font-bold text-white flex items-center gap-1.5"><Zap className="w-4 h-4 text-rose-400" /> {s.title}</div>
              <p className="text-[11px] text-slate-400">{s.about}</p>
            </button>
          ))}
        </div>
      ) : (
        <div className="space-y-3">
          {sorted.map(a => {
            const mine = runs.filter(r => r.automationId === a.id);
            const active = mine.filter(r => r.status === 'waiting' || r.status === 'working' || r.status === 'review');
            const failed = mine.filter(r => r.status === 'failed');
            const here = runsHere(a);
            return (
              <article key={a.id} className="p-4 rounded-xl border border-slate-800 bg-slate-900/60 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-white">{a.name || 'Untitled'} <span className={`ml-1 text-[10px] px-1.5 py-0.5 rounded border ${here ? 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10' : 'text-slate-400 border-slate-700'}`}>{here ? 'On' : a.enabled ? 'Runs on another computer' : 'Off'}</span></h3>
                    <p className="text-[11px] text-slate-400">{triggerText(a, groupName)}{a.stopWhen?.length ? `, until ${STOPS.filter(s => a.stopWhen!.includes(s.kind)).map(s => s.label).join(' or ')}` : ''} · {people(active.length)} part-way · {mine.filter(r => r.status === 'done').length} finished</p>
                  </div>
                  <div className="flex gap-2">
                    <button onClick={() => setEditing(a)} disabled={a.enabled} title={a.enabled ? 'Switch it off to edit' : undefined} className={`${btn} bg-slate-800 text-slate-200`}>Edit</button>
                    {here && canStartByHand(a) && <button onClick={() => { setSaid(''); setStarting(a); }} className={`${btn} bg-rose-600 hover:bg-rose-500 text-white`}><Users className="w-3.5 h-3.5" /> Start for…</button>}
                    {here ? (
                      <button onClick={() => { if (!active.length || confirm(`Switch it off? ${people(active.length)} part-way through will be stopped.`)) act(() => switchOff(a.id)); }} className={`${btn} bg-slate-800 text-slate-200`}><Power className="w-3.5 h-3.5" /> Switch off</button>
                    ) : (
                      <button onClick={() => { if (!a.enabled || confirm('This runs on another computer. Run it here instead? Switch it off there too, or both may contact the same people.')) act(() => switchOn(a.id)); }} className={`${btn} bg-emerald-600 hover:bg-emerald-500 text-white`}><Play className="w-3.5 h-3.5" /> {a.enabled ? 'Run it here' : 'Switch on'}</button>
                    )}
                    {!a.enabled && <button onClick={() => { if (confirm(`Delete “${a.name}” and its history?`)) act(() => deleteAutomation(a.id)); }} aria-label={`Delete ${a.name}`} className={`${btn} bg-slate-800 text-slate-400`}><Trash2 className="w-3.5 h-3.5" /></button>}
                  </div>
                </div>
                <StepChips steps={a.steps} group={groupName} fields={groups?.fields} />
                {here && a.held.length > 0 && (
                  <div className="p-3 rounded-lg border border-amber-500/30 bg-amber-500/5 text-xs text-amber-100 flex flex-wrap items-center justify-between gap-2">
                    <span>{a.trigger.kind === 'joins_group' ? `${people(a.held.length)} came into the group at once, or since its rules were changed` : `${a.held.length} things set this off at once, which looks like an import or a first sync`}, so nobody has been contacted.</span>
                    <span className="flex gap-2">
                      <button onClick={() => act(() => settleHeld(a.id, false))} className={`${btn} bg-slate-800 text-slate-200`}>Leave them out</button>
                      <button onClick={() => { if (confirm(`Start this for ${a.held.length}?`)) act(() => settleHeld(a.id, true)); }} className={`${btn} bg-amber-500 text-slate-950`}>Start for all {a.held.length}</button>
                    </span>
                  </div>
                )}
                {mine.length > 0 && (
                  <details open={failed.length > 0} className="text-xs">
                    <summary className="cursor-pointer text-slate-400">Who’s been through it{failed.length > 0 && <span className="text-rose-300"> · {failed.length} need a look</span>}</summary>
                    <div className="mt-2 max-h-72 overflow-y-auto divide-y divide-slate-800">
                      {[...failed, ...active, ...mine.filter(r => r.status === 'done' || r.status === 'stopped').sort((x, y) => y.updatedAt.localeCompare(x.updatedAt))].slice(0, 100).map(r => (
                        <div key={r.id} className="py-2 flex items-start justify-between gap-3">
                          <div>
                            <div className="text-slate-200 font-semibold">{r.contactName}</div>
                            <div className={`text-[11px] ${r.status === 'failed' ? 'text-rose-300' : 'text-slate-400'}`}>{r.log.at(-1)?.text}{r.status === 'waiting' && r.dueAt > new Date().toISOString() ? ` · next step ${when(r.dueAt)}` : ` · ${when(r.updatedAt)}`}</div>
                          </div>
                          {(r.status === 'waiting' || r.status === 'review') && <button onClick={() => act(() => stopRun(r.id))} className={`${btn} bg-slate-800 text-slate-300`}>Stop</button>}
                          {r.status === 'failed' && here && <button onClick={() => { if (r.steps[r.at]?.kind !== 'email' || confirm('Have you checked this email isn’t already in your Sent folder?')) act(() => retryRun(r.id)); }} className={`${btn} bg-slate-800 text-slate-300`}><RotateCcw className="w-3 h-3" /> Try again</button>}
                        </div>
                      ))}
                    </div>
                  </details>
                )}
              </article>
            );
          })}
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">Start from: {STARTERS.map(s => <button key={s.title} onClick={() => setEditing(s.make())} title={s.about} className={`${btn} bg-slate-900 border border-slate-800 text-slate-300`}>{s.title}</button>)}</div>
        </div>
      )}
      {editing && <Editor initial={editing} sources={sources} groups={groups.groups} fields={groups.fields} onClose={() => setEditing(null)} />}
      {starting && <StartFor a={starting} contacts={contacts} groups={groups} runs={runs} onClose={() => setStarting(null)} onStarted={n => { setStarting(null); setSaid(`Started for ${people(n)}.`); runAutomations().catch(() => {}); }} />}
    </div>
  );
}

/** For the same emails to a lot of people, once you've read one or two. Each goes to the address shown now. */
function ApproveAll({ runs, contacts, act }: { runs: AutomationRun[]; contacts: Contact[]; act: (f: () => Promise<unknown>) => void }) {
  const sets = new Map<string, AutomationRun[]>();
  for (const r of runs) { const k = `${r.automationId}|${r.steps[r.at]?.id}`; sets.set(k, [...(sets.get(k) || []), r]); }
  const email = new Map(contacts.map(c => [c.id!, c.email]));
  return <>{[...sets].filter(([, l]) => l.length > 1).map(([k, l]) => {
    const s = l[0].steps[l[0].at];
    return <div key={k} className="flex flex-wrap items-center justify-between gap-2 text-xs text-amber-100"><span>{people(l.length)} waiting for “{s?.kind === 'email' ? s.subject : ''}”, {l[0].automationName}</span><button onClick={() => { if (confirm(`Send “${s?.kind === 'email' ? s.subject : ''}” to all ${l.length}?\n\nRead one or two below first. This can’t be unsent.`)) act(async () => { for (const r of l) await approveEmail(r.id, new Date(), email.get(r.contactId)); }); }} className={`${btn} bg-emerald-600 text-white`}><Check className="w-3.5 h-3.5" /> Send all {l.length}</button></div>;
  })}</>;
}

function StartFor({ a, contacts, groups, runs, onClose, onStarted }: { a: Automation; contacts: Contact[]; groups: NonNullable<ReturnType<typeof useGroups>>; runs: AutomationRun[]; onClose: () => void; onStarted: (n: number) => void }) {
  const [who, setWho] = useState(''), [busyToo, setBusyToo] = useState(false), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const stopped = useLive(() => db.marketingSuppressions.toArray());
  const name = (c: Contact) => c.company || c.name;
  const chosen = useMemo(() => { const id = who.slice(2); return who.startsWith('g:') ? groups.find(groups.groups.find(g => g.id === id)) : who ? contacts.filter(c => String(c.id) === id) : []; }, [who, groups, contacts]);
  const { start, left, noEmail } = useMemo(() => whoStarts(a, chosen, runs, new Set((stopped || []).map(s => s.id)), { busyToo }), [a, chosen, runs, stopped, busyToo]);
  const why = [...left.reduce((m, l) => m.set(l.why, (m.get(l.why) || 0) + 1), new Map<string, number>())];
  const go = async () => {
    if (!confirm(`Start “${a.name}” for ${people(start.length)}?${a.review ? '\n\nYou’ll check each email before it goes.' : allSteps(a.steps).some(x => x.step.kind === 'email') ? '\n\nEmails go without you checking them, because that’s how this is set up.' : ''}`)) return;
    setBusy(true); setError('');
    try { onStarted(await startFor(a.id, start.map(c => c.id!), { busyToo })); } catch (e: any) { setError(e.message); setBusy(false); }
  };
  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-start justify-center p-4 overflow-y-auto" role="dialog" aria-modal="true" aria-label="Start for">
      <div className="w-full max-w-lg mt-6 rounded-2xl bg-slate-900 border border-slate-700 p-5 shadow-2xl space-y-3">
        <div className="flex items-center justify-between gap-2"><h2 className="text-sm font-bold text-white break-words">Start “{a.name}” for…</h2><button onClick={onClose} aria-label="Close" className="text-slate-400 hover:text-white"><X className="w-4 h-4" /></button></div>
        {error && <div role="alert" className="p-2.5 rounded-lg text-xs bg-rose-500/10 text-rose-200 border border-rose-500/30">{error}</div>}
        <select aria-label="Who" className={input} value={who} onChange={e => setWho(e.target.value)}>
          <option value="">Choose a group or a customer…</option>
          {groups.groups.length > 0 && <optgroup label="Groups">{groups.groups.map(g => <option key={g.id} value={`g:${g.id}`}>{g.name} ({groups.find(g).length})</option>)}</optgroup>}
          <optgroup label="Customers">{[...contacts].sort((x, y) => name(x).localeCompare(name(y))).map(c => <option key={c.id} value={`c:${c.id}`}>{name(c)}</option>)}</optgroup>
        </select>
        {!groups.groups.length && <p className="text-[11px] text-slate-500">Make a group under Groups to start this for everyone in it.</p>}
        <label className="flex items-start gap-2 text-[11px] text-slate-300"><input type="checkbox" className="mt-0.5" checked={busyToo} onChange={e => setBusyToo(e.target.checked)} /><span>Include people part-way through another follow-up<span className="block text-[10px] text-slate-500">They’d get both sets of emails.</span></span></label>
        {who && <div role="status" className="space-y-1 text-xs text-slate-300"><p><b className="text-white">{people(start.length)}</b> will start{start.length ? `: ${start.slice(0, 5).map(name).join(', ')}${start.length > 5 ? ` and ${start.length - 5} more` : ''}.` : '.'}</p>{noEmail.length > 0 && <p className="text-amber-200">{noEmail.length === start.length ? 'None of them can be emailed' : `${people(noEmail.length)} can’t be emailed`}, so they’ll only get the other steps: {noEmail.slice(0, 5).map(name).join(', ')}{noEmail.length > 5 ? ` and ${noEmail.length - 5} more` : ''}. Usually they haven’t agreed to marketing.</p>}{why.length > 0 && <p className="text-slate-400">Left out: {why.map(([w, n]) => `${n} ${w.charAt(0).toLowerCase()}${w.slice(1)}`).join(', ')}.</p>}</div>}
        <div className="flex justify-end"><button disabled={busy || !stopped || !start.length} onClick={go} className={`${btn} bg-emerald-600 text-white`}><Play className="w-3.5 h-3.5" /> Start</button></div>
      </div>
    </div>
  );
}

function ReviewCard({ run, automation, act }: { run: AutomationRun; automation?: Automation; act: (f: () => Promise<unknown>) => void }) {
  const [mail, setMail] = useState<{ to: string; subject: string; text: string } | null>(null);
  const step = run.steps[run.at];
  useEffect(() => {
    let on = true;
    db.contacts.get(run.contactId).then(async c => {
      if (!c || !automation || step?.kind !== 'email') return;
      const m = await draftEmail(automation, step, c);
      if (on) setMail({ to: c.email, subject: m.subject, text: m.text });
    }).catch(() => {});
    return () => { on = false; };
  }, [run.id, run.at, run.contactId, automation, step]);
  return (
    <div className="p-3 rounded-lg bg-slate-950/60 border border-slate-800 space-y-2">
      <div className="text-[11px] text-slate-400">To <b className="text-slate-200">{run.contactName}</b>{mail && ` (${mail.to})`} · {run.automationName}</div>
      {mail && <><div className="text-xs font-bold text-white">{mail.subject}</div><pre className="whitespace-pre-wrap font-sans text-xs text-slate-300 max-h-48 overflow-y-auto">{mail.text}</pre></>}
      <div className="flex justify-end gap-2">
        <button onClick={() => act(() => stopRun(run.id))} className={`${btn} bg-slate-800 text-slate-400`}>Stop for them</button>
        <button onClick={() => act(() => skipEmail(run.id))} className={`${btn} bg-slate-800 text-slate-200`}>Skip this email</button>
        <button disabled={!mail} onClick={() => act(() => approveEmail(run.id, new Date(), mail?.to))} className={`${btn} bg-emerald-600 hover:bg-emerald-500 text-white`}><Check className="w-3.5 h-3.5" /> Send</button>
      </div>
    </div>
  );
}

/** A list of steps to edit. A split holds two more of them. */
function Steps({ steps, onChange, sources, groups, fields, depth = 1, before = '' }: { steps: readonly Step[]; onChange: (s: Step[]) => void; sources: string[]; groups: CustomerGroup[]; fields: OwnField[]; depth?: number; before?: string }) {
  const setStep = (id: string, p: object) => onChange(steps.map(s => (s.id === id ? { ...s, ...p } as Step : s)));
  const shift = (i: number, by: number) => { const l = [...steps]; [l[i], l[i + by]] = [l[i + by], l[i]]; onChange(l); };
  return (
    <div className="space-y-3">
        {steps.map((s, i) => (
          <div key={s.id}>
            <div className="mx-auto w-px h-3 bg-slate-700 -mt-3" aria-hidden="true" />
            <div className="p-3 rounded-xl border border-slate-800 bg-slate-950/60 space-y-2">
              <div className="flex items-center justify-between">
                <div className="text-xs font-bold text-white flex items-center gap-1.5">{ICONS[s.kind]} {before}{i + 1}. {s.kind === 'only_if' ? 'Carry on only if' : ADD.find(x => x[0] === s.kind)![1]}</div>
                <div className="flex gap-1 text-slate-500">
                  <button disabled={i === 0} onClick={() => shift(i, -1)} aria-label={`Move step ${before}${i + 1} up`} className="p-1 disabled:opacity-30 hover:text-white"><ArrowUp className="w-3.5 h-3.5" /></button>
                  <button disabled={i === steps.length - 1} onClick={() => shift(i, 1)} aria-label={`Move step ${before}${i + 1} down`} className="p-1 disabled:opacity-30 hover:text-white"><ArrowDown className="w-3.5 h-3.5" /></button>
                  <button onClick={() => onChange(steps.filter(x => x.id !== s.id))} aria-label={`Remove step ${before}${i + 1}`} className="p-1 hover:text-rose-400"><Trash2 className="w-3.5 h-3.5" /></button>
                </div>
              </div>
              {s.kind === 'wait' && (
                <div className="flex gap-2">
                  <input aria-label="How long" className={`${input} max-w-24`} type="number" min={1} max={365} value={s.amount} onChange={e => setStep(s.id, { amount: Math.floor(Number(e.target.value)) || 0 })} />
                  <select aria-label="Hours or days" className={`${input} max-w-32`} value={s.unit} onChange={e => setStep(s.id, { unit: e.target.value })}><option value="hours">hours</option><option value="days">days</option></select>
                </div>
              )}
              {s.kind === 'move' && <StagePick value={s.stage} onChange={stage => setStep(s.id, { stage })} />}
              {s.kind === 'fill' && <FillPick field={s.field} value={s.value} fields={fields} onChange={p => setStep(s.id, p)} />}
              {s.kind === 'only_if' && <ConditionPick c={s.condition} sources={sources} groups={groups} onChange={condition => setStep(s.id, { condition })} />}
              {s.kind === 'task' && (
                <div className="grid grid-cols-[1fr_110px] gap-2">
                  <label className="space-y-1 text-[11px] text-slate-400">Task<input className={input} value={s.title} onChange={e => setStep(s.id, { title: e.target.value })} /></label>
                  <label className="space-y-1 text-[11px] text-slate-400">Due in days<input className={input} type="number" min={0} max={365} value={s.dueInDays} onChange={e => setStep(s.id, { dueInDays: Math.floor(Number(e.target.value)) || 0 })} /></label>
                </div>
              )}
              {s.kind === 'finish' && <p className="text-[11px] text-slate-400">It ends here for them. Without this, they carry on with the steps after the split.</p>}
              {s.kind === 'split' && (
                <>
                  <ConditionPick c={s.condition} sources={sources} groups={groups} onChange={condition => setStep(s.id, { condition, ...(canWaitFor(condition) ? {} : { within: undefined }) })} />
                  {canWaitFor(s.condition) && (
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-300">
                      <label className="flex items-center gap-1.5"><input type="checkbox" checked={!!s.within} onChange={e => setStep(s.id, { within: e.target.checked ? { amount: 5, unit: 'days' } : undefined })} /> Wait for it, up to</label>
                      <input aria-label="How long to wait for it" disabled={!s.within} className={`${input} max-w-20`} type="number" min={1} max={365} value={s.within?.amount ?? 5} onChange={e => setStep(s.id, { within: { unit: s.within!.unit, amount: Math.floor(Number(e.target.value)) || 0 } })} />
                      <select aria-label="Hours or days to wait for it" disabled={!s.within} className={`${input} max-w-24`} value={s.within?.unit ?? 'days'} onChange={e => setStep(s.id, { within: { amount: s.within!.amount, unit: e.target.value } })}><option value="hours">hours</option><option value="days">days</option></select>
                    </div>
                  )}
                  {(['yes', 'no'] as const).map(side => (
                    <section key={side} aria-label={`Step ${before}${i + 1}, ${side}`} className={`border-l-2 pl-3 space-y-2 ${side === 'yes' ? 'border-emerald-500/60' : 'border-amber-500/60'}`}>
                      <h4 className={`text-[11px] font-bold ${side === 'yes' ? 'text-emerald-300' : 'text-amber-300'}`}>{side === 'yes' ? (s.within ? 'Yes, as soon as it happens' : 'Yes') : s.within ? 'No, once the time is up' : 'No'}</h4>
                      {!s[side].length && <p className="text-[11px] text-slate-500">Nothing extra.</p>}
                      <Steps steps={s[side]} onChange={list => setStep(s.id, { [side]: list })} sources={sources} groups={groups} fields={fields} depth={depth + 1} before={`${before}${i + 1}, ${side}, `} />
                    </section>
                  ))}
                  <p className="text-[10px] text-slate-500">Both sides then carry on with the steps below, unless they reach a Finish.</p>
                </>
              )}
              {s.kind === 'email' && (
                <>
                  <label className="block space-y-1 text-[11px] text-slate-400">Subject<input className={input} value={s.subject} onChange={e => setStep(s.id, { subject: e.target.value })} /></label>
                  <label className="block space-y-1 text-[11px] text-slate-400">Message<textarea rows={7} className={input} value={s.body} onChange={e => setStep(s.id, { body: e.target.value })} /></label>
                  <p className="text-[10px] text-slate-500">You can use {MERGE_FIELDS.map(f => `{{${f}}}`).join(' ')}.</p>
                  <label className="flex items-start gap-2 text-[11px] text-slate-300"><input type="checkbox" className="mt-0.5" checked={s.service} onChange={e => setStep(s.id, { service: e.target.checked })} />
                    <span>It’s about something they bought or asked for, not marketing<span className="block text-[10px] text-slate-500">{s.service ? 'It goes without an unsubscribe line. Offers and news are marketing, so untick this for those.' : 'Only people you’re allowed to email get it, and it carries an unsubscribe line.'}</span></span></label>
                </>
              )}
            </div>
          </div>
        ))}
      <div role="group" aria-label={before ? `Add to ${before.replace(/, $/, '')}` : 'Add a step'} className="flex flex-wrap items-center gap-2"><span className="text-[11px] text-slate-400">Add:</span>
        {ADD.filter(([kind]) => kind !== 'split' || depth <= MAX_DEPTH).map(([kind, label]) => <button key={kind} onClick={() => onChange([...steps, newStep(kind)])} className={`${btn} bg-slate-800 text-slate-200`}>{ICONS[kind]} {label}</button>)}
      </div>
    </div>
  );
}

function StepChips({ steps, group, fields, before = '' }: { steps: readonly Step[]; group: GroupName; fields?: OwnField[]; before?: string }) {
  return (
    <ol className="flex flex-wrap items-start gap-1.5">
      {steps.map((s, i) => (
        <li key={s.id} className={`text-[11px] text-slate-300 px-2 py-1 rounded-md bg-slate-950 border border-slate-800 ${s.kind === 'split' ? 'w-full space-y-1.5' : ''}`}>
          <span className="flex items-center gap-1.5">{ICONS[s.kind]}<span>{before}{i + 1}. {describeStep(s, group, fields)}</span></span>
          {s.kind === 'split' && (['yes', 'no'] as const).map(side => <div key={side} className={`border-l-2 pl-2 space-y-1 ${side === 'yes' ? 'border-emerald-500/60' : 'border-amber-500/60'}`}><span className="text-slate-400">{side === 'yes' ? 'Yes' : 'No'}{s[side].length ? '' : ': nothing extra'}</span>{s[side].length > 0 && <StepChips fields={fields} steps={s[side]} group={group} />}</div>)}
        </li>
      ))}
    </ol>
  );
}

function Editor({ initial, sources, groups, fields: every, onClose }: { initial: Automation; sources: string[]; groups: CustomerGroup[]; fields: OwnField[]; onClose: () => void }) {
  const [a, setA] = useState(initial);
  const [error, setError] = useState('');
  // A group can ask about a field that works itself out, but nothing can be put in one.
  const fields = useMemo(() => every.filter(f => !WORKED_ID.test(f.id)), [every]);
  const problems = useMemo(() => automationProblems(a, groups.filter(g => !groupProblems(g, every).length), fields), [a, groups, every, fields]);
  const set = (p: Partial<Automation>) => setA(x => ({ ...x, ...p }));
  const save = async (on: boolean) => {
    setError('');
    try {
      await db.automations.put({ ...a, updatedAt: new Date().toISOString() });
      if (on) { await switchOn(a.id); runAutomations().catch(() => {}); }
      onClose();
    } catch (e: any) { setError(e.message); }
  };
  const marketing = allSteps(a.steps).some(({ step: s }) => s.kind === 'email' && !s.service);

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-start justify-center p-4 overflow-y-auto" role="dialog" aria-modal="true" aria-label="Automation">
      <div className="w-full max-w-2xl mt-6 rounded-2xl bg-slate-900 border border-slate-700 p-5 shadow-2xl space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-white">{a.name || 'New automation'}</h2>
          <button onClick={onClose} aria-label="Close" className="text-slate-400 hover:text-white"><X className="w-4 h-4" /></button>
        </div>
        {error && <div role="alert" className="p-2.5 rounded-lg text-xs bg-rose-500/10 text-rose-200 border border-rose-500/30">{error}</div>}
        <label className="block space-y-1 text-[11px] text-slate-400">Name<input className={input} value={a.name} onChange={e => set({ name: e.target.value })} /></label>

        <div className="p-3 rounded-xl border border-rose-500/30 bg-rose-500/5 space-y-2">
          <div className="text-xs font-bold text-white flex items-center gap-1.5"><Zap className="w-3.5 h-3.5 text-rose-400" /> When this happens</div>
          <div className="grid sm:grid-cols-2 gap-2">
            <select aria-label="What starts it" className={input} value={a.trigger.kind} onChange={e => set({ trigger: { kind: e.target.value as TriggerKind, stage: e.target.value === 'stage' ? 'Lead' : undefined, groupId: undefined } })}>
              {TRIGGERS.map(t => <option key={t.kind} value={t.kind}>{t.label}</option>)}
            </select>
            {a.trigger.kind === 'stage' && <StagePick value={a.trigger.stage || 'Lead'} onChange={stage => set({ trigger: { kind: 'stage', stage } })} />}
            {a.trigger.kind === 'joins_group' && <GroupPick groups={groups} value={a.trigger.groupId || ''} onChange={groupId => set({ trigger: { kind: 'joins_group', groupId } })} />}
          </div>
          <p className="text-[10px] text-slate-500">{a.trigger.kind === 'by_hand' ? '' : 'Only from when you switch it on. '}{TRIGGERS.find(t => t.kind === a.trigger.kind)!.hint}</p>
        </div>

        <Steps steps={a.steps} onChange={steps => set({ steps })} sources={sources} groups={groups} fields={fields} />

        <fieldset className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3"><legend className="px-1 text-xs font-bold text-white">Stop early for someone if</legend>{STOPS.map(s => <label key={s.kind} className="flex items-start gap-2 text-[11px] text-slate-300"><input type="checkbox" className="mt-0.5" checked={!!a.stopWhen?.includes(s.kind)} onChange={e => set({ stopWhen: STOPS.map(x => x.kind).filter(k => (k === s.kind ? e.target.checked : a.stopWhen?.includes(k))) })} /><span>{s.label}<span className="block text-[10px] text-slate-500">{s.hint}</span></span></label>)}</fieldset>

        <label className="flex items-start gap-2 text-[11px] text-slate-300"><input type="checkbox" className="mt-0.5" checked={a.review} onChange={e => set({ review: e.target.checked })} /><span>Let me check each email before it goes<span className="block text-[10px] text-slate-500">Untick it once you trust it, and emails go by themselves.</span></span></label>
        {marketing && <label className="flex items-start gap-2 text-[11px] text-slate-300"><input type="checkbox" className="mt-0.5" checked={a.includeBusinessUnknown} onChange={e => set({ includeBusinessUnknown: e.target.checked })} /><span>Include business addresses with no consent recorded<span className="block text-[10px] text-slate-500">{inUK() ? 'UK rules allow marketing to company addresses unless they object. Personal addresses always need consent.' : 'Some countries need consent before any marketing email, even to a business. Check yours before you tick this.'}</span></span></label>}
        {problems.length > 0 && <p className="text-[11px] text-amber-300">Before switching on: {problems.join(' ')}</p>}
        <p className="text-[10px] text-slate-500">If more than {SURGE} things set it off at once, Biscuit CRM asks you first.</p>
        <div className="flex justify-end gap-2">
          <button onClick={() => save(false)} className={`${btn} bg-slate-800 text-slate-200`}>Save, leave it off</button>
          <button onClick={() => save(true)} disabled={problems.length > 0} className={`${btn} bg-emerald-600 hover:bg-emerald-500 text-white`}><Play className="w-3.5 h-3.5" /> Save and switch on</button>
        </div>
      </div>
    </div>
  );
}

function FillPick({ field, value, fields, onChange }: { field: string; value: string; fields: OwnField[]; onChange: (p: { field?: string; value: string }) => void }) {
  const f = fields.find(x => x.id === field);
  return (
    <div className="grid sm:grid-cols-2 gap-2">
      <label className="space-y-1 text-[11px] text-slate-400">Field<select className={input} value={field} onChange={e => { const n = fields.find(x => x.id === e.target.value); onChange({ field: e.target.value, value: n?.type === 'tick' ? 'yes' : n?.type === 'choice' ? n.options?.[0]?.id ?? '' : n?.type === 'date' ? '0' : '' }); }}>{!f && <option value={field}>{field ? 'A field that’s been taken away' : fields.length ? 'Choose a field…' : 'Add one in Business set-up first'}</option>}{fields.map(x => <option key={x.id} value={x.id}>{x.label}</option>)}</select></label>
      {f && <label className="space-y-1 text-[11px] text-slate-400">{f.type === 'date' ? 'Days from then (0 is that day)' : 'What to put'}
        {f.type === 'choice' ? <select className={input} value={value} onChange={e => onChange({ value: e.target.value })}><option value="">Nothing (empty it)</option>{f.options?.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}</select>
          : f.type === 'tick' ? <select className={input} value={value} onChange={e => onChange({ value: e.target.value })}><option value="yes">Tick it</option><option value="">Untick it</option></select>
          : <input className={input} type={f.type === 'date' || f.type === 'number' || f.type === 'money' ? 'number' : 'text'} step="any" placeholder="Leave empty to clear it" value={value} onChange={e => onChange({ value: e.target.value })} />}
      </label>}
    </div>
  );
}

function StagePick({ value, onChange }: { value: Contact['stage']; onChange: (s: Contact['stage']) => void }) {
  return <select aria-label="Pipeline stage" className={input} value={value} onChange={e => onChange(e.target.value as Contact['stage'])}>{STAGES.map(s => <option key={s}>{s}</option>)}</select>;
}

function GroupPick({ groups, value, onChange }: { groups: CustomerGroup[]; value: string; onChange: (id: string) => void }) {
  return <select aria-label="Group" className={input} value={value} onChange={e => onChange(e.target.value)}>{!groups.some(g => g.id === value) && <option value={value}>{value ? 'A group that’s been deleted' : groups.length ? 'Choose a group…' : 'Make one under Groups first'}</option>}{groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select>;
}

function ConditionPick({ c, sources, groups, onChange }: { c: Condition; sources: string[]; groups: CustomerGroup[]; onChange: (c: Condition) => void }) {
  const pick = (kind: Condition['kind']) => onChange(kind === 'stage_is' || kind === 'stage_is_not' ? { kind, stage: 'Lead' } : kind === 'source_is' ? { kind, source: sources[0] || '' } : kind === 'value_at_least' ? { kind, amount: 1000 } : kind === 'in_group' || kind === 'not_in_group' ? { kind, groupId: groups[0]?.id || '' } : { kind });
  return (
    <div className="grid sm:grid-cols-2 gap-2">
      <select aria-label="What to check" className={input} value={c.kind} onChange={e => pick(e.target.value as Condition['kind'])}>
        <option value="stage_is">their stage is</option><option value="stage_is_not">their stage isn’t</option><option value="source_is">their lead source is</option>
        <option value="in_group">they’re in the group</option><option value="not_in_group">they’re not in the group</option>
        <option value="value_at_least">their deal is worth at least</option><option value="quote_unanswered">they haven’t answered the quote</option><option value="invoice_unpaid">the invoice is still unpaid</option>
        <option value="not_rung_back">nobody has rung them back</option>
        <option value="quote_accepted">they accept a quote</option><option value="quote_declined">they turn a quote down</option><option value="invoice_paid">they pay an invoice</option><option value="bought">they buy</option><option value="in_touch">they get in touch</option>
      </select>
      {(c.kind === 'stage_is' || c.kind === 'stage_is_not') && <StagePick value={c.stage} onChange={stage => onChange({ ...c, stage })} />}
      {c.kind === 'source_is' && <select aria-label="Lead source" className={input} value={c.source} onChange={e => onChange({ ...c, source: e.target.value })}>{sources.map(s => <option key={s}>{s}</option>)}</select>}
      {(c.kind === 'in_group' || c.kind === 'not_in_group') && <GroupPick groups={groups} value={c.groupId} onChange={groupId => onChange({ ...c, groupId })} />}
      {c.kind === 'value_at_least' && <input aria-label={`Amount (${homeUnit()})`} className={input} type="number" min={0} value={c.amount} onChange={e => onChange({ ...c, amount: Math.max(0, Number(e.target.value) || 0) })} />}
    </div>
  );
}
