'use client';

// Management → Business set-up: the business's own way of scoring leads
// (leadScoring.ts). Shows what a change would do before it's saved.

import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { Plus, Trash2 } from 'lucide-react';
import { Contact, db } from '../packages/storage/src/db';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { startTest } from '../packages/storage/src/ownFields';
import { isNumber, LeadScoring, MOST_ADDED, MOST_RULES, PointKey, POINTS, scoreFields, scoreRuleProblem, ScoreRule, START, WARM } from '../packages/storage/src/leadScoring';
import { LeadScore, scoreLeads } from '../packages/storage/src/leadScore';
import type { Book } from '../packages/storage/src/workedOut';
import { useLeadRecords } from './LeadScore';
import { OwnTestPick } from './OwnFields';

const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50';
const box = 'rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100 focus:border-amber-400 focus:outline-hidden';
const num = (v: string) => (v.trim() === '' ? NaN : Number(v));
const shown = (n: number) => (Number.isFinite(n) ? n : '');
const count = (m: Map<number, LeadScore>) => { const n = { hot: 0, warm: 0, cold: 0 }; for (const s of m.values()) n[s.band]++; return `${n.hot} hot, ${n.warm} warm, ${n.cold} cold`; };

export function LeadScoringForm({ value, book, onChange }: { value?: LeadScoring; /** Without locked fields. */ book: Book; onChange: (s: LeadScoring | undefined) => void }) {
  const s = value ?? {}, rules = s.rules ?? [], fields = scoreFields(book), numbers = fields.filter(isNumber);
  const [contacts, setContacts] = useState<Contact[]>([]), records = useLeadRecords();
  useEffect(() => { const q = liveQuery(() => db.contacts.toArray()).subscribe({ next: setContacts, error: () => {} }); return () => q.unsubscribe(); }, []);
  const set = (p: Partial<LeadScoring>) => { const next = Object.fromEntries(Object.entries({ ...s, ...p }).filter(([, v]) => v !== undefined && !(Array.isArray(v) && !v.length) && !(typeof v === 'object' && !Object.keys(v).length))) as LeadScoring; onChange(Object.keys(next).length ? next : undefined); };
  const put = (i: number, r: ScoreRule) => set({ rules: rules.map((x, j) => (j === i ? r : x)) });
  const points = (k: PointKey, v: number) => { const next = { ...s.points }; if (v === POINTS[k][0]) delete next[k]; else next[k] = v; set({ points: next }); };
  const effect = useMemo(() => {
    if (!records) return null;
    const now = Date.now(), was = scoreLeads(contacts, records, now), next = scoreLeads(contacts, { ...records, scoring: { ...book, scoring: value } }, now);
    return { was, next, moved: contacts.filter((c) => c.id !== undefined && was.get(c.id)?.band !== next.get(c.id)?.band) };
  }, [contacts, records, book, value]);
  return (
    <section aria-label="Scoring leads" className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
      <div>
        <h3 className="text-xs font-bold text-slate-100">Scoring leads</h3>
        <p className="text-[11px] text-slate-400">Leads are scored out of 100 from their calls, quotes and what you know about them. Change the points to suit how you sell, and add rules about your own fields. Hot still only ever means someone’s said they’ll order, because no number of points can tell you that.</p>
      </div>
      <div className="flex flex-wrap gap-4 text-xs text-slate-300">
        <label className="flex items-center gap-2">Everyone starts on<input aria-label="Starting points" type="number" min={0} max={90} className={`${box} w-20`} value={shown(s.start ?? START)} onChange={(e) => { const v = num(e.target.value); set({ start: v === START ? undefined : v }); }} /></label>
        <label className="flex items-center gap-2">Warm from<input aria-label="Warm from" type="number" min={1} max={90} className={`${box} w-20`} value={shown(s.warm ?? WARM)} onChange={(e) => { const v = num(e.target.value); set({ warm: v === WARM ? undefined : v }); }} /></label>
      </div>
      <div className="space-y-2">
        <h4 className="text-xs font-semibold text-slate-200">Your own rules</h4>
        {rules.map((r, i) => { const wrong = scoreRuleProblem(r, fields); return (
          <div key={r.id} role="group" aria-label={`Scoring rule ${i + 1}`} className="space-y-1">
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-300">
              {'add' in r ? <>Add the number in<select aria-label="Number to add" className={box} value={r.add} onChange={(e) => put(i, { id: r.id, add: e.target.value })}>{!numbers.some((f) => f.id === r.add) && <option value={r.add}>A field that’s been taken away</option>}{numbers.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}</select>as points, up to {MOST_ADDED} either way</>
                : <>If<OwnTestPick t={r.test} fields={fields} className={box} onChange={(test) => put(i, { ...r, test })} />give<input aria-label="Points" type="number" min={-100} max={100} className={`${box} w-20`} value={shown(r.points)} onChange={(e) => put(i, { ...r, points: num(e.target.value) })} />points</>}
              <button aria-label={`Remove scoring rule ${i + 1}`} onClick={() => set({ rules: rules.filter((_, j) => j !== i) })} className="p-1 text-slate-500 hover:text-rose-300"><Trash2 className="h-3.5 w-3.5" /></button>
            </div>
            {wrong && <p className="text-[11px] text-amber-300">{wrong}</p>}
          </div>
        ); })}
        {fields.length ? <div className="flex flex-wrap gap-2">
          <button disabled={rules.length >= MOST_RULES} onClick={() => set({ rules: [...rules, { id: newRecordId(), test: startTest(fields[0]), points: 10 }] })} className={`${btn} border border-slate-700 text-slate-300`}><Plus className="h-3.5 w-3.5" /> Add a rule</button>
          {numbers.length > 0 && <button disabled={rules.length >= MOST_RULES} onClick={() => set({ rules: [...rules, { id: newRecordId(), add: numbers[0].id }] })} className={`${btn} border border-slate-700 text-slate-300`}><Plus className="h-3.5 w-3.5" /> Add a number to the score</button>}
        </div> : <p className="text-[11px] text-slate-500">Add a field or a formula to customers above, and you can score on it here.</p>}
      </div>
      <details className="text-xs text-slate-300"><summary className="cursor-pointer font-semibold text-slate-200">Biscuit CRM’s points{s.points && ` (${Object.keys(s.points).length} changed)`}</summary>
        <div className="mt-2 grid gap-1.5 sm:grid-cols-2">{(Object.keys(POINTS) as PointKey[]).map((k) => <label key={k} className="flex items-center gap-2"><input type="number" min={-100} max={100} className={`${box} w-20 shrink-0`} value={shown(s.points?.[k] ?? POINTS[k][0])} onChange={(e) => points(k, num(e.target.value))} /><span className="min-w-0">{POINTS[k][1]}{s.points?.[k] !== undefined && <span className="text-slate-500"> (usually {POINTS[k][0]})</span>}</span></label>)}</div>
        <p className="mt-1 text-[11px] text-slate-500">Put 0 to leave one out.</p>
      </details>
      {value && <button onClick={() => { if (confirm('Go back to Biscuit CRM’s points and remove your own rules? Nothing changes until you save the set-up.')) onChange(undefined); }} className="text-[11px] text-slate-400 underline">Go back to Biscuit CRM’s scoring</button>}
      {effect && effect.next.size > 0 && <p role="status" className="break-words text-[11px] text-slate-400">Your leads with this: <b className="text-slate-200">{count(effect.next)}</b>. {effect.moved.length ? `As saved now: ${count(effect.was)}. It would move ${effect.moved.slice(0, 5).map((c) => c.company || c.name).join(', ')}${effect.moved.length > 5 ? ` and ${effect.moved.length - 5} more` : ''}.` : 'Nobody moves between hot, warm and cold.'}</p>}
    </section>
  );
}
