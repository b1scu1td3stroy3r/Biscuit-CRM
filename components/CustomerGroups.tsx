'use client';

// Marketing → Groups: save who you want to reach as rules, see who's in it now,
// and email them or download the list (customerGroups.ts).

import React, { useMemo, useState } from 'react';
import { locale, inUK } from '../packages/storage/src/country';
import { groupsUsed } from '../packages/storage/src/automation';
import { Download, Mail, Plus, Trash2, Users, X } from 'lucide-react';
import { Contact, db } from '../packages/storage/src/db';
import { downloadCsv } from '../packages/storage/src/csv';
import { CustomerGroup, groupProblems, MAX_RULES, newGroup, Rule, RuleKind, ruleProblem, RULES, sayGroup, STARTERS } from '../packages/storage/src/customerGroups';
import type { Campaign } from '../packages/storage/src/marketing';
import { OwnField, ownCells, ownHeads, startTest } from '../packages/storage/src/ownFields';
import { OwnTestPick } from './OwnFields';
import { useGroups } from './useGroups';
import { homeSign } from '../packages/storage/src/homeCurrency';

const btn = 'px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition disabled:opacity-40 disabled:cursor-not-allowed';
const box = 'bg-slate-950 border border-slate-800 rounded-lg px-2 py-1.5 text-xs text-slate-200 focus:outline-hidden focus:border-rose-400';
const nameOf = (c: Contact) => c.company || c.name;
const people = (n: number) => `${n.toLocaleString(locale())} ${n === 1 ? 'person' : 'people'}`;
type Find = NonNullable<ReturnType<typeof useGroups>>['find'];

export default function CustomerGroups({ contacts, campaigns, sources, onOpenContact, onEmail }: { contacts: Contact[]; campaigns: Campaign[]; sources: string[]; onOpenContact?: (c: Contact) => void; onEmail: (g: CustomerGroup) => void }) {
  const d = useGroups(contacts);
  const [editing, setEditing] = useState<CustomerGroup | null>(null);
  const [open, setOpen] = useState('');
  if (!d) return <p className="text-xs text-slate-400">Loading groups…</p>;

  const remove = async (g: CustomerGroup) => {
    const used = campaigns.filter(c => c.status === 'draft' && c.segment.groupId === g.id).length;
    const autos = (await db.automations.toArray()).filter(a => a.trigger.groupId === g.id || groupsUsed(a.steps).includes(g.id)).map(a => `“${a.name || 'Untitled'}”`);
    if (confirm(`Delete “${g.name}”? The customers in it aren’t touched.${used ? `\n\n${used} draft ${used === 1 ? 'campaign goes' : 'campaigns go'} to it, and will go to nobody until you choose someone else.` : ''}${autos.length ? `\n\nAutomations use it too: ${autos.join(', ')}. Nobody will start or get past a check on it.` : ''}`)) await db.customerGroups.delete(g.id);
  };
  const download = (g: CustomerGroup, list: Contact[]) => downloadCsv([['Name', 'Company', 'Email', 'Phone', 'Stage', 'Marketing consent', ...ownHeads(d.fields)], ...list.map(c => [c.name, c.company || '', c.email, c.phone || '', c.stage, c.marketingConsent || 'unknown', ...ownCells(d.fields, d.valuesOf(c))])], `${g.name.replace(/[^\w -]+/g, '').trim() || 'group'}.csv`);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-2xl text-xs text-slate-400">Save the kind of customer you want to reach, such as people who haven’t bought for a while. Biscuit CRM works out who’s in a group each time you look, so it’s always up to date.</p>
        <button onClick={() => setEditing(newGroup())} className={`${btn} bg-rose-600 hover:bg-rose-500 text-white`}><Plus className="w-3.5 h-3.5" /> New group</button>
      </div>

      {d.groups.length === 0 && (
        <section aria-label="Groups to start from" className="space-y-3 rounded-xl border border-dashed border-slate-800 p-6">
          <h3 className="flex items-center gap-1.5 text-sm font-bold text-white"><Users className="h-4 w-4 text-rose-400" /> Start from one of these</h3>
          <div className="grid gap-2 md:grid-cols-2">{STARTERS.map(s => <button key={s.name} onClick={() => setEditing(newGroup(s))} className="rounded-xl border border-slate-800 bg-slate-900/60 p-3 text-left hover:border-slate-600"><span className="block text-xs font-bold text-white">{s.name}</span><span className="mt-0.5 block text-[11px] text-slate-400">{people(d.find(s).length)} now</span></button>)}</div>
        </section>
      )}

      <ul className="space-y-2">{d.groups.map(g => {
        const list = d.find(g), broken = groupProblems(g, d.fields)[0], shown = open === g.id;
        return (
          <li key={g.id} className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0"><h3 className="break-words text-sm font-bold text-white">{g.name} <span className="font-normal text-slate-400">· {people(list.length)}</span></h3><p className="break-words text-[11px] text-slate-400">{sayGroup(g, d.fields)}</p>{broken && <p className="text-[11px] text-amber-300">Nobody’s in this until it’s fixed: {broken}</p>}</div>
              <div className="flex flex-wrap gap-1">
                <button aria-expanded={shown} disabled={!list.length} onClick={() => setOpen(shown ? '' : g.id)} className={`${btn} bg-slate-800 text-slate-200`}>{shown ? 'Hide' : 'See who'}</button>
                <button disabled={!list.length} onClick={() => onEmail(g)} className={`${btn} bg-slate-800 text-slate-200`}><Mail className="w-3 h-3" /> Email them</button>
                <button disabled={!list.length} onClick={() => download(g, list)} className={`${btn} bg-slate-800 text-slate-200`}><Download className="w-3 h-3" /> Download</button>
                <button onClick={() => setEditing(g)} className={`${btn} bg-slate-800 text-slate-200`}>Edit</button>
                <button aria-label={`Delete ${g.name}`} onClick={() => remove(g)} className={`${btn} text-slate-400 hover:text-rose-300`}><Trash2 className="w-3.5 h-3.5" /></button>
              </div>
            </div>
            {shown && <Members list={list} onOpenContact={onOpenContact} />}
          </li>
        );
      })}</ul>
      {editing && <Editor initial={editing} fields={d.fields} contacts={contacts} sources={sources} find={d.find} onOpenContact={onOpenContact} onClose={() => setEditing(null)} />}
    </div>
  );
}

function Members({ list, onOpenContact }: { list: Contact[]; onOpenContact?: (c: Contact) => void }) {
  return (
    <div className="space-y-1">
      <ul className="max-h-72 divide-y divide-slate-800 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950/60 text-xs">{list.slice(0, 200).map(c => <li key={c.id} className="flex items-center justify-between gap-2 px-3 py-2"><span className="min-w-0 break-words text-slate-200">{nameOf(c)}{c.company && c.name !== c.company && <span className="text-slate-500"> · {c.name}</span>}</span>{onOpenContact && <button onClick={() => onOpenContact(c)} aria-label={`Open ${nameOf(c)}`} className={`${btn} shrink-0 bg-slate-800 text-slate-200`}>Open</button>}</li>)}</ul>
      {list.length > 200 && <p className="text-[11px] text-slate-500">The first 200 of {people(list.length)}. Download the list to see everyone.</p>}
    </div>
  );
}

function Editor({ initial, fields, contacts, sources, find, onClose }: { initial: CustomerGroup; fields: OwnField[]; contacts: Contact[]; sources: string[]; find: Find; onOpenContact?: (c: Contact) => void; onClose: () => void }) {
  const [g, setG] = useState(initial), [error, setError] = useState('');
  const list = useMemo(() => find(g), [find, g]);
  const problems = groupProblems(g, fields), dirty = JSON.stringify(g) !== JSON.stringify(initial);
  const stages = useMemo(() => [...new Set(contacts.map(c => c.stage).filter(Boolean) as string[])].sort(), [contacts]);
  const from = useMemo(() => [...new Set([...sources, ...contacts.map(c => c.leadSource).filter(Boolean) as string[]])].sort(), [contacts, sources]);
  const put = (i: number, r: Rule) => setG(x => ({ ...x, rules: x.rules.map((y, j) => (j === i ? r : y)) }));
  const save = async () => { try { await db.customerGroups.put({ ...g, name: g.name.trim(), updatedAt: new Date().toISOString() }); onClose(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } };
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-4" role="dialog" aria-modal="true" aria-label="Customer group">
      <div className="mt-6 w-full max-w-2xl space-y-4 rounded-2xl border border-slate-700 bg-slate-900 p-5 shadow-2xl">
        <div className="flex items-center justify-between gap-2"><h2 className="break-words text-sm font-bold text-white">{g.name || 'New group'}</h2><button onClick={() => { if (!dirty || confirm('Close without saving your changes?')) onClose(); }} aria-label="Close" className="text-slate-400 hover:text-white"><X className="h-4 w-4" /></button></div>
        {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
        <label className="block space-y-1 text-[11px] text-slate-400">Name<input className={`${box} w-full`} maxLength={80} value={g.name} onChange={e => setG({ ...g, name: e.target.value })} /></label>
        {g.rules.length > 1 && <label className="flex flex-wrap items-center gap-2 text-xs text-slate-300">They need to match<select className={box} value={g.match} onChange={e => setG({ ...g, match: e.target.value as CustomerGroup['match'] })}><option value="all">every rule</option><option value="any">any one rule</option></select></label>}
        <ul className="space-y-2">{g.rules.map((r, i) => (
          <li key={i} aria-label={`Rule ${i + 1}`} className="space-y-1 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
            <div className="flex items-start justify-between gap-2"><div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-300"><RuleFields r={r} fields={fields} stages={stages} sources={from} onChange={x => put(i, x)} /></div><button onClick={() => setG({ ...g, rules: g.rules.filter((_, j) => j !== i) })} aria-label={`Remove rule ${i + 1}`} className="p-1 text-slate-400 hover:text-rose-400"><Trash2 className="h-3.5 w-3.5" /></button></div>
            {ruleProblem(r, fields) && <p className="text-[11px] text-amber-300">{ruleProblem(r, fields)}</p>}
          </li>
        ))}</ul>
        {g.rules.length < MAX_RULES && <label className="flex items-center gap-2 text-xs text-slate-300">Add a rule<select className={box} value="" onChange={e => { const s = RULES.find(x => x.kind === (e.target.value as RuleKind)); if (s) setG({ ...g, rules: [...g.rules, s.kind === 'own' ? { kind: 'own', ...startTest(fields[0]) } : { ...s.start }] }); }}><option value="">Choose…</option>{RULES.map(x => <option key={x.kind} value={x.kind}>{x.label}</option>)}</select></label>}
        <div className="space-y-2 border-t border-slate-800 pt-3">
          <p role="status" className="text-xs text-slate-300"><b className="text-white">{people(list.length)}</b> in it now{list.length ? `: ${list.slice(0, 5).map(nameOf).join(', ')}${list.length > 5 ? ` and ${(list.length - 5).toLocaleString(locale())} more` : ''}.` : '.'}</p>
          {dirty && problems.length > 0 && <p className="text-[11px] text-amber-300">{problems.join(' ')}</p>}
          <div className="flex justify-end"><button disabled={problems.length > 0} onClick={save} className={`${btn} bg-emerald-600 text-white`}>Save</button></div>
        </div>
      </div>
    </div>
  );
}

const num = (v: string) => (v.trim() === '' ? NaN : Number(v));
const shown = (n: number) => (Number.isFinite(n) ? n : '');
function Pick({ label, value, options, onChange }: { label: string; value: string; options: [string, string][]; onChange: (v: string) => void }) {
  return <select aria-label={label} className={box} value={value} onChange={e => onChange(e.target.value)}>{!options.some(([v]) => v === value) && <option value={value}>{value || 'Choose…'}</option>}{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>;
}
/** "In the last 90 days", or ever. */
function When({ days, ever, onChange }: { days: number | null; ever: string; onChange: (d: number | null) => void }) {
  return <><Pick label="When" value={days === null ? 'ever' : 'days'} options={[['days', 'in the last'], ['ever', ever]]} onChange={v => onChange(v === 'ever' ? null : 365)} />{days !== null && <><input aria-label="Days" type="number" min={1} max={3650} className={`${box} w-20`} value={shown(days)} onChange={e => onChange(num(e.target.value))} /> days</>}</>;
}

function RuleFields({ r, fields, stages, sources, onChange }: { r: Rule; fields: OwnField[]; stages: string[]; sources: string[]; onChange: (r: Rule) => void }) {
  const least = (r: { at: 'least' | 'most' }, few: string) => <Pick label="More or less" value={r.at} options={[['least', 'or more'], ['most', few]]} onChange={v => onChange({ ...r, at: v } as Rule)} />;
  const yes = (r: { is: boolean }, a: string, b: string) => <Pick label="Is or isn’t" value={r.is ? 'yes' : 'no'} options={[['yes', a], ['no', b]]} onChange={v => onChange({ ...r, is: v === 'yes' } as Rule)} />;
  switch (r.kind) {
    case 'bought': return <>{yes(r, 'Bought', 'Haven’t bought')}<When days={r.days} ever={r.is ? 'at any time' : 'ever'} onChange={days => onChange({ ...r, days })} /></>;
    case 'paid': return <>Paid {homeSign()}<input aria-label="Amount" type="number" min={0} step="0.01" className={`${box} w-24`} value={shown(r.amount)} onChange={e => onChange({ ...r, amount: num(e.target.value) })} />{least(r, 'or less')}<When days={r.days} ever="at any time" onChange={days => onChange({ ...r, days })} /></>;
    case 'times': return <>Bought<input aria-label="Times" type="number" min={0} className={`${box} w-16`} value={shown(r.count)} onChange={e => onChange({ ...r, count: num(e.target.value) })} />times {least(r, 'or fewer')}<When days={r.days} ever="at any time" onChange={days => onChange({ ...r, days })} /></>;
    case 'item': return <>{yes(r, 'Have bought', 'Haven’t bought')}<input aria-label="What they bought" maxLength={80} placeholder="oak table" className={`${box} w-44`} value={r.text} onChange={e => onChange({ ...r, text: e.target.value })} /></>;
    case 'place': return <>{yes(r, 'Address has', 'Address doesn’t have')}<input aria-label="Town or postcode" maxLength={80} placeholder={inUK() ? 'Warrington, or WA1' : 'A town, or a postcode'} className={`${box} w-44`} value={r.text} onChange={e => onChange({ ...r, text: e.target.value })} /></>;
    case 'owes': return <Pick label="What they owe" value={r.what} options={[['overdue', 'Have something overdue'], ['anything', 'Owe you money'], ['nothing', 'Don’t owe you anything']]} onChange={v => onChange({ ...r, what: v as 'overdue' })} />;
    case 'quote': return yes(r, 'Have a quote to answer', 'Have no quote to answer');
    case 'stage': return <>{yes(r, 'Are in', 'Aren’t in')}<Pick label="Stage" value={r.stage} options={stages.map(s => [s, s])} onChange={v => onChange({ ...r, stage: v })} /></>;
    case 'source': return <>{yes(r, 'Came from', 'Didn’t come from')}<Pick label="Lead source" value={r.source} options={sources.map(s => [s, s])} onChange={v => onChange({ ...r, source: v })} /></>;
    case 'score': return <>Are a<Pick label="Lead score" value={r.band} options={[['hot', 'hot'], ['warm', 'warm'], ['cold', 'cold']]} onChange={v => onChange({ ...r, band: v as 'hot' })} />lead</>;
    case 'added': return <>Added{yes(r, 'in the last', 'more than')}<input aria-label="Days" type="number" min={1} max={3650} className={`${box} w-20`} value={shown(r.days)} onChange={e => onChange({ ...r, days: num(e.target.value) })} /> days{r.is ? '' : ' ago'}</>;
    case 'survey': return <Pick label="What they said" value={r.said} options={[['unhappy', 'Gave you 1 or 2 in their last survey'], ['happy', 'Gave you 4 or 5 in their last survey']]} onChange={v => onChange({ ...r, said: v as 'happy' })} />;
    case 'own': return <OwnTestPick t={r} fields={fields} className={box} onChange={t => onChange({ kind: 'own', ...t })} />;
    default: return <>A rule this version of Biscuit CRM doesn’t know</>;
  }
}
