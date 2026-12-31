'use client';

// Your own fields: choosing them in Business set-up, and filling them in on a
// customer, job, stock item or supplier. Rules in packages/storage/src/ownFields.ts.

import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { ArrowDown, ArrowUp, Plus, Trash2, X } from 'lucide-react';
import {
  cantRead, fieldsOn, MAX_OWN, newOwnId, OWN_ON, OWN_OPS, OWN_TYPE, OwnField, OwnOn, OwnTest, OwnType, OwnValue, OwnValues, ownValue, readOwn, showOwn, startTest,
} from '../packages/storage/src/ownFields';
import { answersOn, answersFor } from '../packages/storage/src/workedOutStore';
import type { Worked } from '../packages/storage/src/workedOutStore';
import { everyOwnField, ownFields, saveOwn } from '../packages/storage/src/ownFieldStore';
import { KeptHint, useKept } from './KeptDetails';
import { homeUnit } from '../packages/storage/src/homeCurrency';

const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50';
const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 focus:border-amber-400 focus:outline-hidden';
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The fields in use, kept up to date. Null until they've been read. */
export function useOwnFields(on: OwnOn): OwnField[] | null {
  const [all, setAll] = useState<OwnField[] | null>(null);
  useEffect(() => { const s = liveQuery(() => ownFields(on)).subscribe({ next: setAll, error: () => setAll([]) }); return () => s.unsubscribe(); }, [on]);
  return all;
}

/** Whether there are any at all, counting locked ones. */
export function useHasOwn(on: OwnOn): boolean {
  const [has, setHas] = useState(false);
  useEffect(() => { const s = liveQuery(async () => fieldsOn(await everyOwnField(), on).length > 0 || (await answersFor(on)) > 0).subscribe({ next: setHas, error: () => {} }); return () => s.unsubscribe(); }, [on]);
  return has;
}

/** What works itself out on a saved record, kept up to date. */
export function useWorked(on: OwnOn, id: number | string): Worked[] {
  const [list, setList] = useState<Worked[]>([]);
  useEffect(() => { const s = liveQuery(() => answersOn(on, id)).subscribe({ next: setList, error: () => setList([]) }); return () => s.unsubscribe(); }, [on, id]);
  return list;
}
export function WorkedList({ list }: { list: Worked[] }) {
  if (!list.length) return null;
  return <dl aria-label="Worked out for you" className="grid gap-x-4 gap-y-1.5 text-xs sm:grid-cols-2">{list.map((w) => <div key={w.id} className="min-w-0"><dt className="text-[11px] text-slate-500">{w.label} <span title="Worked out from other fields, so it can’t be typed over">(worked out)</span></dt><dd className={`break-words ${w.says ? 'text-slate-200' : 'text-slate-500'}`}>{w.says || w.why}</dd></div>)}</dl>;
}

export type Drafts = Record<string, string>;
export const draftsOf = (fields: OwnField[], values: OwnValues): Drafts => Object.fromEntries(fields.map((f) => { const v = ownValue(f, values); return [f.id, v === undefined ? '' : v === true ? 'yes' : String(v)]; }));
/** What was typed, ready to save. Says which one can't be read. */
export function readDrafts(fields: OwnField[], drafts: Drafts): Record<string, OwnValue | undefined> {
  const out: Record<string, OwnValue | undefined> = {};
  for (const f of fields) { if (!(f.id in drafts)) continue; const v = readOwn(f, drafts[f.id]); if (v === null) throw new Error(cantRead(f)); out[f.id] = v; }
  return out;
}

export function OwnInputs({ fields, drafts, onChange }: { fields: OwnField[]; drafts: Drafts; onChange: (d: Drafts) => void }) {
  const put = (id: string, v: string) => onChange({ ...drafts, [id]: v }), kept = useKept();
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {fields.map((f) => { const v = drafts[f.id] ?? '', name = `${f.label}${f.must ? ' (needed to finish)' : ''}`, k = kept[`own:${f.id}`], fixed = !!k && !k.may; return f.type === 'tick'
        ? <label key={f.id} className="flex items-center gap-2 self-end py-1.5 text-xs text-slate-300"><input type="checkbox" disabled={fixed} checked={v === 'yes'} onChange={(e) => put(f.id, e.target.checked ? 'yes' : '')} /> <span>{name}<KeptHint k={k} /></span></label>
        : <label key={f.id} className={`block min-w-0 space-y-1 text-[11px] text-slate-400 ${f.type === 'notes' ? 'sm:col-span-2' : ''}`}>{name}{f.type === 'money' ? ` (${homeUnit()})` : ''}
          {f.type === 'notes' ? <textarea rows={3} disabled={fixed} maxLength={2000} className={input} value={v} onChange={(e) => put(f.id, e.target.value)} />
            : f.type === 'choice' ? <select disabled={fixed} className={input} value={v} onChange={(e) => put(f.id, e.target.value)}><option value="">Not chosen</option>{f.options?.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select>
            : <input disabled={fixed} className={input} type={f.type === 'date' ? 'date' : f.type === 'number' || f.type === 'money' ? 'number' : f.type === 'link' ? 'url' : 'text'} step="any" maxLength={f.type === 'link' ? 1000 : 200} placeholder={f.type === 'link' ? 'https://' : undefined} value={v} onChange={(e) => put(f.id, e.target.value)} />}<KeptHint k={k} />
        </label>; })}
    </div>
  );
}

/** Shows a record's own fields, and lets you change them. Nothing at all if there are none. */
export function OwnFieldsCard({ on, id, values, readOnly, onSaved }: { on: OwnOn; id: number | string; values: OwnValues; readOnly?: boolean; onSaved?: () => void }) {
  const fields = useOwnFields(on), worked = useWorked(on, id);
  const [drafts, setDrafts] = useState<Drafts | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => { setDrafts(null); setError(''); }, [id]);
  if (!fields || (!fields.length && !worked.length)) return null;
  const save = async () => {
    setBusy(true); setError('');
    try {
      const was = draftsOf(fields, values), now = readDrafts(fields, drafts!);
      // Only what was changed here, so it doesn't undo what someone else has just done to the others.
      await saveOwn(on, id, Object.fromEntries(Object.entries(now).filter(([k]) => drafts![k] !== was[k])));
      setDrafts(null); onSaved?.();
    } catch (e) { setError(why(e)); }
    setBusy(false);
  };
  return (
    <section aria-label="Your own fields" className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
      <div className="flex items-center justify-between gap-2"><h3 className="text-xs font-bold text-slate-100">Your own fields</h3>{!drafts && !readOnly && fields.length > 0 && <button onClick={() => setDrafts(draftsOf(fields, values))} className={`${btn} border border-slate-700 text-slate-300`}>Change</button>}</div>
      {drafts ? <form onSubmit={(e) => { e.preventDefault(); save(); }} className="space-y-2">
        <OwnInputs fields={fields} drafts={drafts} onChange={setDrafts} />
        {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
        <div className="flex gap-2"><button disabled={busy} className={`${btn} bg-emerald-500 text-slate-950`}>Save fields</button><button type="button" onClick={() => { setDrafts(null); setError(''); }} className={`${btn} border border-slate-700 text-slate-300`}>Cancel</button></div>
      </form> : <dl className="grid gap-x-4 gap-y-1.5 text-xs sm:grid-cols-2">{fields.map((f) => { const v = showOwn(f, values), link = f.type === 'link' && v; return <div key={f.id} className={`min-w-0 ${f.type === 'notes' ? 'sm:col-span-2' : ''}`}><dt className="text-[11px] text-slate-500">{f.label}{f.must && !v ? ' (needed to finish)' : ''}</dt><dd className="whitespace-pre-line break-words text-slate-200">{link ? <a href={link} target="_blank" rel="noopener noreferrer" className="text-indigo-400 underline">{link}</a> : v || (f.type === 'tick' ? 'No' : '—')}</dd></div>; })}</dl>}
      {!drafts && <WorkedList list={worked} />}
    </section>
  );
}

/** Part of Management → Business set-up; saved with the rest of it. */
export function OwnFieldsForm({ value, onChange }: { value?: OwnField[]; onChange: (f: OwnField[]) => void }) {
  const fields = value ?? [];
  // A saved field's type can't change, because what's on people's records wouldn't fit it any more.
  const [saved, setSaved] = useState<Set<string>>(new Set());
  useEffect(() => { const s = liveQuery(everyOwnField).subscribe({ next: (all) => setSaved(new Set(all.map((f) => f.id))), error: () => {} }); return () => s.unsubscribe(); }, []);
  const set = (id: string, p: Partial<OwnField>) => onChange(fields.map((f) => (f.id === id ? { ...f, ...p } : f)));
  const swap = (a: string, b: string) => { const l = [...fields], i = l.findIndex((f) => f.id === a), j = l.findIndex((f) => f.id === b); [l[i], l[j]] = [l[j], l[i]]; onChange(l); };
  const remove = (f: OwnField) => onChange(saved.has(f.id) ? fields.map((x) => (x.id === f.id ? { ...x, off: true } : x)) : fields.filter((x) => x.id !== f.id));
  return (
    <section aria-label="Your own fields" className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
      <div>
        <h3 className="text-xs font-bold text-slate-100">Your own fields</h3>
        <p className="text-[11px] text-slate-400">Anything you need to keep that Biscuit CRM doesn’t ask for, such as a renewal date or a gate code. Customers’ fields work in groups, sales steps, automations, website forms and imports too. Everyone you share Biscuit CRM with can see them, unless you lock one in Who can see what. Don’t keep health details, passwords or card numbers here.</p>
      </div>
      {(Object.keys(OWN_ON) as OwnOn[]).map((on) => { const here = fieldsOn(fields, on), gone = fields.filter((f) => f.on === on && f.off); return (
        <div key={on} className="space-y-2 border-t border-slate-800 pt-2">
          <div className="flex items-center justify-between gap-2"><h4 className="text-xs font-semibold text-slate-200">{OWN_ON[on]}</h4><button aria-label={`Add field to ${OWN_ON[on].toLowerCase()}`} disabled={here.length >= MAX_OWN} onClick={() => onChange([...fields, { id: newOwnId(), on, label: '', type: 'text' }])} className={`${btn} border border-slate-700 text-slate-300`}><Plus className="h-3.5 w-3.5" /> Add field</button></div>
          {here.map((f, i) => { const at = `${OWN_ON[on]} field ${i + 1}`; return (
            <div key={f.id} className="space-y-1.5 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <input aria-label={`${at}: name`} maxLength={80} placeholder="Name, e.g. Contract renewal" className={`${input} !w-auto min-w-40 flex-1`} value={f.label} onChange={(e) => set(f.id, { label: e.target.value })} />
                <select aria-label={`${at}: kind`} disabled={saved.has(f.id)} title={saved.has(f.id) ? 'Add a new field instead' : undefined} className={`${input} !w-auto disabled:opacity-60`} value={f.type} onChange={(e) => { const type = e.target.value as OwnType; set(f.id, { type, options: type === 'choice' ? [{ id: newOwnId(), label: '' }, { id: newOwnId(), label: '' }] : undefined }); }}>{(Object.keys(OWN_TYPE) as OwnType[]).map((t) => <option key={t} value={t}>{OWN_TYPE[t]}</option>)}</select>
                {on === 'job' && f.type !== 'tick' && <label className="flex items-center gap-1.5 text-slate-300"><input type="checkbox" checked={!!f.must} onChange={(e) => set(f.id, { must: e.target.checked || undefined })} /> Needed to finish a job</label>}
                {on === 'job' && f.type === 'tick' && <label className="flex items-center gap-1.5 text-slate-300"><input type="checkbox" checked={!!f.must} onChange={(e) => set(f.id, { must: e.target.checked || undefined })} /> Has to be ticked to finish a job</label>}
                <span className="flex gap-1 text-slate-500"><button aria-label={`Move ${at} up`} disabled={!i} onClick={() => swap(f.id, here[i - 1].id)} className="p-1 disabled:opacity-30 hover:text-white"><ArrowUp className="h-3.5 w-3.5" /></button><button aria-label={`Move ${at} down`} disabled={i === here.length - 1} onClick={() => swap(f.id, here[i + 1].id)} className="p-1 disabled:opacity-30 hover:text-white"><ArrowDown className="h-3.5 w-3.5" /></button><button aria-label={`Take away ${at}`} onClick={() => remove(f)} className="p-1 hover:text-rose-300"><Trash2 className="h-3.5 w-3.5" /></button></span>
              </div>
              {f.type === 'choice' && <div className="flex flex-wrap gap-1.5 pl-3">{f.options?.map((o, n) => <span key={o.id} className="inline-flex items-center rounded-lg border border-slate-700 bg-slate-950"><input aria-label={`${at}: choice ${n + 1}`} maxLength={80} placeholder={`Choice ${n + 1}`} className="w-28 bg-transparent px-2 py-1 text-xs text-slate-100 focus:outline-hidden" value={o.label} onChange={(e) => set(f.id, { options: f.options!.map((x) => (x.id === o.id ? { ...x, label: e.target.value } : x)) })} /><button aria-label={`Remove ${at} choice ${n + 1}`} onClick={() => set(f.id, { options: f.options!.filter((x) => x.id !== o.id) })} className="px-1.5 text-slate-500 hover:text-rose-300"><X className="h-3 w-3" /></button></span>)}{(f.options?.length ?? 0) < 50 && <button aria-label={`Add a choice to ${at}`} onClick={() => set(f.id, { options: [...(f.options ?? []), { id: newOwnId(), label: '' }] })} className={`${btn} border border-slate-700 text-slate-300`}><Plus className="h-3 w-3" /> Choice</button>}</div>}
            </div>
          ); })}
          {gone.length > 0 && <p className="text-[11px] text-slate-500">Taken away, with what’s on records kept: {gone.map((f) => <button key={f.id} disabled={here.length >= MAX_OWN} onClick={() => set(f.id, { off: undefined })} className="mr-2 underline">Bring back {f.label || 'one with no name'}</button>)}</p>}
        </div>
      ); })}
    </section>
  );
}

/** The parts of a group's rule about one of your fields. */
export function OwnTestPick({ t, fields, className, onChange }: { t: OwnTest; fields: OwnField[]; className: string; onChange: (t: OwnTest) => void }) {
  const f = fields.find((x) => x.id === t.field);
  const text: Record<OwnTest['op'], [string, string]> = { filled: f?.type === 'tick' ? ['is ticked', 'isn’t ticked'] : ['is filled in', 'is empty'], has: ['has the words', 'doesn’t have the words'], choice: ['is', 'isn’t'], least: ['is at least', ''], most: ['is at most', ''], next: ['is in the next', 'isn’t in the next'], last: ['was in the last', 'wasn’t in the last'] };
  return (
    <>
      <select aria-label="Which field" className={className} value={t.field} onChange={(e) => { const n = fields.find((x) => x.id === e.target.value); if (n) onChange(startTest(n)); }}>{!f && <option value={t.field}>{t.field ? 'A field that’s been taken away' : 'Choose…'}</option>}{fields.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
      {f && <select aria-label="What about it" className={className} value={`${t.op}|${t.is}`} onChange={(e) => { const [op, is] = e.target.value.split('|') as [OwnTest['op'], string]; const same = op === t.op || ([op, t.op].every((o) => o === 'least' || o === 'most')) || [op, t.op].every((o) => o === 'next' || o === 'last'); onChange({ field: f.id, op, is: is === 'true', ...(op === 'filled' ? {} : { value: same ? t.value : op === 'choice' ? f.options?.[0]?.id ?? '' : op === 'has' ? '' : op === 'least' || op === 'most' ? 0 : 30 }) }); }}>{OWN_OPS[f.type].flatMap((op) => ([true, false] as const).filter((is) => text[op][is ? 0 : 1]).map((is) => <option key={`${op}${is}`} value={`${op}|${is}`}>{text[op][is ? 0 : 1]}</option>))}</select>}
      {f && t.op === 'choice' && <select aria-label="Choice" className={className} value={String(t.value ?? '')} onChange={(e) => onChange({ ...t, value: e.target.value })}>{!f.options?.some((o) => o.id === t.value) && <option value={String(t.value ?? '')}>Choose…</option>}{f.options?.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select>}
      {f && t.op === 'has' && <input aria-label="Words" maxLength={80} className={`${className} w-44`} value={String(t.value ?? '')} onChange={(e) => onChange({ ...t, value: e.target.value })} />}
      {f && ['least', 'most', 'next', 'last'].includes(t.op) && <><input aria-label={t.op === 'next' || t.op === 'last' ? 'Days' : 'Amount'} type="number" step="any" className={`${className} w-24`} value={Number.isFinite(t.value) ? t.value : ''} onChange={(e) => onChange({ ...t, value: e.target.value.trim() === '' ? NaN : Number(e.target.value) })} />{(t.op === 'next' || t.op === 'last') && 'days'}</>}
    </>
  );
}
