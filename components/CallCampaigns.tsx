'use client';

// Calls → Campaigns: a list of people to ring one after another, with what to say.

import ReportTo from './ReportTo';
import { helpHere } from '../packages/storage/src/countryHelp';
import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { AlertTriangle, Pause, Pencil, Play, Plus, ShieldCheck, SkipForward, Trash2 } from 'lucide-react';
import { locale, inUK } from '../packages/storage/src/country';
import { Contact, db, EmployeeProfile } from '../packages/storage/src/db';
import { Agent, CallCampaign, campaignProblems, CampaignPerson, deleteCampaign, isScreened, leaveOut, newCampaign, Next, nextToRing, PersonResult, progressOf, RESULT_LABEL, saveCampaign, SCREEN_DAYS, setCampaignState, setScreened, whoToRing } from '../packages/storage/src/callCampaigns';
import { callFigures, through } from '../packages/storage/src/callFigures';
import { toE164 } from '../packages/storage/src/telephony';
import { isOpenLead } from '../packages/storage/src/leadScore';
import { MERGE_FIELDS } from '../packages/storage/src/marketing';
import { LeadBadge, useLeadScores } from './LeadScore';
import { useGroups } from './useGroups';
import { home } from '../packages/storage/src/homeCurrency';

const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-40';
const quiet = `${btn} border border-slate-700 text-slate-200 hover:bg-slate-800`;
const main = `${btn} bg-emerald-600 text-white hover:bg-emerald-500`;
const input = 'w-full rounded-lg border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 focus:border-emerald-400 focus:outline-hidden';
const label = 'block space-y-1 text-xs text-slate-300';
const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home(), maximumFractionDigits: 0 });
const uk = (d: string) => d.slice(0, 10).split('-').reverse().join('/');

/** Why nobody's being rung now, in words. */
export function sayWhy(n: Next, c: Pick<CallCampaign, 'from' | 'to'>): string {
  if (n.kind === 'ring') return '';
  return { finished: 'There’s nobody left for you to ring.', paused: 'It’s paused.', screen: `The numbers need checking first, against ${inUK() ? 'the TPS and CTPS' : 'the do-not-call list'}.`, closed: `It’s outside the hours for this campaign (${c.from} to ${c.to}${'weekends' in c && !(c as CallCampaign).weekends ? ', working days' : ''}).`, later: `Everyone’s been tried. The next one is due ${n.from ? uk(n.from) : 'soon'}.` }[n.why];
}

interface Props { contacts: Contact[]; me: EmployeeProfile | null; currentUser: string; holidays: Set<string>; busy: boolean; onRing: (c: Contact, campaign: CallCampaign, person: CampaignPerson) => void; onOpenContact: (c: Contact) => void }

export default function CallCampaigns(p: Props) {
  const { contacts, me, currentUser, holidays, busy, onRing, onOpenContact } = p;
  const [d, setD] = useState<{ campaigns: CallCampaign[]; people: CampaignPerson[]; staff: EmployeeProfile[]; logs: any[]; quotes: any[]; invoices: any[] } | null>(null);
  const [editing, setEditing] = useState<CallCampaign | null>(null);
  const [error, setError] = useState(''), [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 30_000); return () => clearInterval(t); }, []);
  useEffect(() => {
    const s = liveQuery(async () => { const [campaigns, people, staff, logs, quotes, invoices] = await Promise.all([db.callCampaigns.toArray(), db.callCampaignPeople.toArray(), db.employees.toArray(), db.callLogs.toArray(), db.quotes.toArray(), db.invoices.toArray()]); return { campaigns: campaigns.sort((a, b) => Number(a.state === 'finished') - Number(b.state === 'finished') || b.createdAt.localeCompare(a.createdAt)), people, staff, logs, quotes, invoices }; }).subscribe({ next: setD, error: () => setError('Your campaigns couldn’t be loaded. Reload the page to try again.') });
    return () => s.unsubscribe();
  }, []);
  const scores = useLeadScores(contacts), byId = useMemo(() => new Map(contacts.map((c) => [c.id!, c])), [contacts]);
  const agent: Agent = { id: me?.id, name: currentUser };
  const run = async (f: () => Promise<unknown>) => { setError(''); try { await f(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } };

  if (!d) return <p className="text-xs text-slate-400">{error || 'Loading…'}</p>;
  if (editing) return <Editor start={editing} fresh={!d.campaigns.some((c) => c.id === editing.id)} already={d.people} campaigns={d.campaigns} contacts={contacts} staff={d.staff} me={agent} onDone={() => setEditing(null)} />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="max-w-2xl text-xs text-slate-400">Work through a list, warmest first. Biscuit CRM puts up the next person and what to say, hands the number to your phone, and brings back anyone who didn’t answer.</p>
        <button onClick={() => setEditing(newCampaign(currentUser))} className={main}><Plus className="h-3.5 w-3.5" /> New campaign</button>
      </div>
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
      {!d.campaigns.length && <p className="rounded-xl border border-dashed border-slate-800 p-8 text-center text-xs text-slate-400">No campaigns yet. Try one for quotes nobody has answered, or customers who’ve gone quiet.</p>}
      {d.campaigns.map((c) => {
        const next = nextToRing(c, d.people, byId, (id) => scores.get(id)?.score ?? 0, agent, holidays, now), g = progressOf(c.id, d.people);
        const f = callFigures({ logs: d.logs, contacts, quotes: d.quotes, invoices: d.invoices }, c.createdAt.slice(0, 10), '9999-12-31', { campaign: c.id }).all, rate = through(f);
        const done = c.state === 'finished', screened = isScreened(c, now.getTime());
        return (
          <section key={c.id} aria-label={c.name} className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h4 className="break-words text-sm font-bold text-slate-100">{c.name}</h4>
                <p className="text-xs text-slate-400">{done ? 'Finished' : c.state === 'running' ? 'Going' : 'Not started, or paused'} · {g.all - g.left} of {g.all} done · {f.made} {f.made === 1 ? 'call' : 'calls'}{rate !== null ? `, ${rate}% got through` : ''}{f.sales ? ` · ${gbp(f.sales)} invoiced within 30 days of a call` : ''}</p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {!done && (c.state === 'running' ? <button onClick={() => run(() => setCampaignState(c.id, 'paused'))} className={quiet}><Pause className="h-3.5 w-3.5" /> Pause</button> : <button onClick={() => run(() => setCampaignState(c.id, 'running'))} className={main}><Play className="h-3.5 w-3.5" /> Start</button>)}
                {!done && <button onClick={() => setEditing(c)} className={quiet}><Pencil className="h-3.5 w-3.5" /> Change</button>}
                <button onClick={() => run(() => setCampaignState(c.id, done ? 'paused' : 'finished'))} className={quiet}>{done ? 'Open it again' : 'Finish'}</button>
                <button aria-label={`Delete ${c.name}`} onClick={() => { if (window.confirm(`Delete ${c.name}? The calls stay in the call log.`)) run(() => deleteCampaign(c.id)); }} className={quiet}><Trash2 className="h-3.5 w-3.5" /></button>
              </div>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-slate-800" role="progressbar" aria-label="Done" aria-valuemin={0} aria-valuemax={g.all} aria-valuenow={g.all - g.left}><div className="h-full bg-emerald-500" style={{ width: `${g.all ? ((g.all - g.left) / g.all) * 100 : 0}%` }} /></div>
            <p className="text-[11px] text-slate-400">{(Object.keys(RESULT_LABEL) as PersonResult[]).filter((k) => g.by[k]).map((k) => `${RESULT_LABEL[k]}: ${g.by[k]}`).join(' · ')}</p>
            {!done && c.selling && !screened && (
              <div className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-amber-100">
                <p className="flex gap-1.5"><AlertTriangle className="h-4 w-4 shrink-0" /> <span>{helpHere().calls.rule} <ReportTo to={{ text: helpHere().calls.list, url: helpHere().calls.url }} />. Open the list below and take off anyone who’s on them, unless they’ve told you they’re happy for you to ring. Biscuit CRM can’t check for you{inUK() && ': the registers charge for lists'}.{!inUK() && ' The rules, and who they leave out, are your country’s, so check those too.'}{c.screened ? ` It was last done on ${uk(c.screened.at)}, over ${SCREEN_DAYS} days ago.` : ''}</span></p>
                <button onClick={() => run(() => setScreened(c.id, currentUser))} className={quiet}><ShieldCheck className="h-3.5 w-3.5" /> I’ve checked every number on this list</button>
              </div>
            )}
            {!done && c.selling && screened && c.screened && <p className="text-[11px] text-slate-400">Numbers checked by {c.screened.by} on {uk(c.screened.at)}. They’ll need checking again after {SCREEN_DAYS} days.</p>}
            {!done && g.left > 0 && (() => {
              const list = d.people.filter((x) => x.campaignId === c.id && !x.result).flatMap((x) => { const who = byId.get(x.contactId); return who ? [{ x, who, number: toE164(who.phone || '') || who.phone || 'No number' }] : []; });
              return (
                <details className="text-xs"><summary className="cursor-pointer text-slate-300">Still to ring ({list.length})</summary>
                  <button onClick={() => run(() => navigator.clipboard.writeText(list.map((l) => l.number).join('\n')))} className={`${quiet} mt-2`}>Copy the numbers</button>
                  <ul className="mt-2 max-h-72 divide-y divide-slate-800 overflow-y-auto">{list.map(({ x, who, number }) => <li key={x.id} className="flex items-center justify-between gap-3 py-1.5"><span className="min-w-0 break-words text-slate-200">{who.name}{who.company ? ` (${who.company})` : ''} <span className="font-mono text-slate-400">{number}</span>{x.agentName ? <span className="text-slate-400"> · {x.agentName}</span> : ''}</span><button disabled={busy} aria-label={`Take ${who.name} off`} onClick={() => run(() => leaveOut(x.id))} className="shrink-0 text-slate-300 underline">Take off</button></li>)}</ul>
                </details>
              );
            })()}
            {next.kind === 'ring' ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
                <div className="min-w-0 text-xs"><span className="text-slate-400">Next: </span><button onClick={() => onOpenContact(next.contact)} className="break-words font-bold text-slate-100 hover:underline">{next.contact.name}{next.contact.company ? ` (${next.contact.company})` : ''}</button> <LeadBadge score={scores.get(next.contact.id!)} />{next.person.tries > 0 && <span className="text-slate-400"> · tried {next.person.tries === 1 ? 'once' : `${next.person.tries} times`}</span>}</div>
                <div className="flex gap-1.5"><button disabled={busy} onClick={() => run(() => leaveOut(next.person.id))} className={quiet}><SkipForward className="h-3.5 w-3.5" /> Leave out</button><button disabled={busy} onClick={() => onRing(next.contact, c, next.person)} className={main}>Ring</button></div>
              </div>
            ) : !done && next.why !== 'paused' && next.why !== 'screen' && <p className="text-xs text-slate-300">{sayWhy(next, c)}</p>}
          </section>
        );
      })}
      <p className="text-[11px] text-slate-400">Biscuit CRM rings one person at a time and only when you’re ready, so nobody picks up to silence. Your phone needs to show a number people can ring back.</p>
    </div>
  );
}

type From = 'leads' | 'quotes' | 'callback' | 'quiet' | 'group' | 'none';
function Editor({ start, fresh, already, campaigns, contacts, staff, me, onDone }: { start: CallCampaign; fresh: boolean; already: CampaignPerson[]; campaigns: CallCampaign[]; contacts: Contact[]; staff: EmployeeProfile[]; me: Agent; onDone: () => void }) {
  const [c, setC] = useState(start), [from, setFrom] = useState<From>(fresh ? 'leads' : 'none'), [group, setGroup] = useState(''), [error, setError] = useState(''), [saving, setSaving] = useState(false);
  const [agents, setAgents] = useState<string[]>([me.name]);
  const [quoted, setQuoted] = useState<Set<number>>(new Set()), [recent, setRecent] = useState<Set<number>>(new Set());
  const groups = useGroups(contacts);
  useEffect(() => {
    db.quotes.where('status').equals('sent').toArray().then((q) => setQuoted(new Set(q.map((x) => x.contactId!)))).catch(() => {});
    const since = new Date(Date.now() - 90 * 86_400_000).toISOString();
    db.callLogs.where('timestamp').above(since).toArray().then((l) => setRecent(new Set(l.map((x) => x.contactId)))).catch(() => {});
  }, []);
  const set = (x: Partial<CallCampaign>) => setC({ ...c, ...x });
  const live = contacts.filter((x) => !x.isDeleted);
  const chosen = from === 'leads' ? live.filter(isOpenLead) : from === 'quotes' ? live.filter((x) => quoted.has(x.id!)) : from === 'callback' ? live.filter((x) => x.stage === 'Callback') : from === 'quiet' ? live.filter((x) => !recent.has(x.id!)) : from === 'group' ? (() => { const g = groups?.groups.find((x) => x.id === group); try { return g && groups ? groups.find(g) : []; } catch { return []; } })() : [];
  const going = new Set(campaigns.filter((x) => x.state !== 'finished').map((x) => x.id));
  const { ring, left } = whoToRing(chosen, c, new Set(already.filter((p) => p.campaignId === c.id || (going.has(p.campaignId) && !p.result)).map((p) => p.contactId)));
  const people = staff.filter((s) => s.status !== 'Dormant' && s.id !== undefined).sort((a, b) => a.name.localeCompare(b.name));
  const sharing: Agent[] = people.length > 1 ? [...new Set(agents)].map((n) => { const s = people.find((x) => x.name === n); return { id: s?.id ?? (n === me.name ? me.id : undefined), name: n }; }) : [];
  const save = async () => { setSaving(true); setError(''); try { await saveCampaign(c, chosen, sharing); onDone(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setSaving(false); } };
  const why = [...left.reduce((m, l) => m.set(l.why, (m.get(l.why) ?? 0) + 1), new Map<string, number>())];
  return (
    <form onSubmit={(e) => { e.preventDefault(); save(); }} className="max-w-3xl space-y-4 rounded-xl border border-slate-800 bg-slate-900/60 p-5">
      <h4 className="text-sm font-bold text-slate-100">{fresh ? 'New campaign' : `Change ${start.name}`}</h4>
      <label className={label}><span>Name</span><input value={c.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} placeholder="January follow-ups" className={input} /></label>
      <fieldset className="space-y-2"><legend className="mb-1 text-xs text-slate-300">What are the calls for?</legend>
        <label className="flex items-start gap-2 text-xs text-slate-200"><input type="radio" name="selling" checked={c.selling} onChange={() => set({ selling: true })} className="mt-0.5" /> <span>Selling or promoting something. Numbers have to be checked against {inUK() ? 'the TPS and CTPS' : 'the do-not-call list'} first.</span></label>
        <label className="flex items-start gap-2 text-xs text-slate-200"><input type="radio" name="selling" checked={!c.selling} onChange={() => set({ selling: false })} className="mt-0.5" /> <span>Something they’ve asked for or bought, such as a delivery or a service that’s due. If you’d mention an offer too, it’s selling.</span></label>
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={label}><span>{fresh ? 'Who to ring' : 'Add more people'}</span><select value={from} onChange={(e) => setFrom(e.target.value as From)} className={input}>{!fresh && <option value="none">Nobody else</option>}<option value="leads">Everyone who hasn’t bought yet</option><option value="quotes">People with a quote to answer</option><option value="callback">Everyone in Callback</option><option value="quiet">Nobody’s rung them for 90 days</option><option value="group">A group</option></select></label>
        {from === 'group' && <label className={label}><span>Group</span><select value={group} onChange={(e) => setGroup(e.target.value)} className={input}><option value="">{groups?.groups.length ? 'Choose a group…' : 'Make one in Marketing → Groups first'}</option>{groups?.groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label>}
      </div>
      {from !== 'none' && <p role="status" className="text-xs text-slate-300">{ring.length} to ring.{why.length ? ` Left out: ${why.map(([w, n]) => `${w.toLowerCase()} (${n})`).join(', ')}.` : ''}</p>}
      {people.length > 1 && from !== 'none' && <fieldset><legend className="mb-1 text-xs text-slate-300">Share them out between</legend><div className="flex flex-wrap gap-x-4 gap-y-1.5">{[...new Set([me.name, ...people.map((x) => x.name)])].map((n) => <label key={n} className="flex items-center gap-1.5 text-xs text-slate-200"><input type="checkbox" checked={agents.includes(n)} onChange={(e) => setAgents(e.target.checked ? [...agents, n] : agents.filter((x) => x !== n))} /> {n}</label>)}</div>{!agents.length && <p className="mt-1 text-[11px] text-amber-300">With nobody ticked, two people could ring the same customer.</p>}</fieldset>}
      <label className={label}><span>What to say</span><textarea rows={6} maxLength={4000} value={c.script} onChange={(e) => set({ script: e.target.value })} className={input} /></label>
      <label className={label}><span>What to say to their voicemail</span><textarea rows={2} maxLength={1000} value={c.voicemail} onChange={(e) => set({ voicemail: e.target.value })} className={input} /></label>
      <p className="text-[11px] text-slate-400">Filled in for each person: {MERGE_FIELDS.map((f) => `{{${f}}}`).join(', ')}.</p>
      <div className="flex flex-wrap items-end gap-3 text-xs text-slate-300">
        <label>Ring each person up to <input type="number" min={1} max={6} value={c.tries} onChange={(e) => set({ tries: Number(e.target.value) })} className={`${input} mx-1 inline-block !w-16`} /> times</label>
        <label>leaving <input type="number" min={1} max={30} value={c.gapDays} onChange={(e) => set({ gapDays: Number(e.target.value) })} className={`${input} mx-1 inline-block !w-16`} /> days between</label>
        <label>from <input type="time" value={c.from} onChange={(e) => set({ from: e.target.value })} className={`${input} mx-1 inline-block !w-32`} /></label>
        <label>until <input type="time" value={c.to} onChange={(e) => set({ to: e.target.value })} className={`${input} mx-1 inline-block !w-32`} /></label>
        <label className="flex items-center gap-1.5"><input type="checkbox" checked={c.weekends} onChange={(e) => set({ weekends: e.target.checked })} /> Weekends too</label>
      </div>
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
      <div className="flex gap-2"><button disabled={saving || (fresh && !ring.length) || !!campaignProblems(c).length} className={main}>{fresh ? 'Make the list' : 'Save'}</button><button type="button" onClick={onDone} className={quiet}>Cancel</button></div>
    </form>
  );
}
