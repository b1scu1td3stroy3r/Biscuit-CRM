'use client';

// Sales steps: the list on a customer's record of what's left before they move
// on, and the part of Business set-up where they're chosen. Rules in
// packages/storage/src/salesSteps.ts.

import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Circle, Plus, SkipForward, Trash2 } from 'lucide-react';
import { locale } from '../packages/storage/src/country';
import type { Contact } from '../packages/storage/src/db';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { loadIdentity } from '../packages/storage/src/identity';
import { ensureSelfProfile } from '../packages/storage/src/selfProfile';
import { outstanding, SalesStep, SKIP_LABEL, SkipRank, Stage, STEP_KIND, STEP_STAGES, StepKind, stepLabel } from '../packages/storage/src/salesSteps';
import { askToSkip, StepView, stepView, tickStep } from '../packages/storage/src/salesStepStore';
import type { OwnField } from '../packages/storage/src/ownFields';
import { loadStageOverrides, StageOverrides } from '../lib/workspaceConfig';

const btn = 'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50';
const field = 'bg-slate-950 border border-slate-700 rounded-md px-2 py-1.5 text-xs text-slate-100';
const day = (at?: string) => (at ? new Date(at).toLocaleDateString(locale(), { day: 'numeric', month: 'short' }) : '');

function useStageNames() {
  const [names, setNames] = useState<StageOverrides>({});
  useEffect(() => { loadStageOverrides().then(setNames); }, []);
  return (s: Stage) => names[s]?.label?.trim() || s;
}

/** Nothing at all for a business with no steps. */
export function CustomerSteps({ contact, by, onMove, onChanged }: { contact: Contact; by: string; onMove: (to: Stage) => Promise<unknown>; onChanged: () => void }) {
  const [view, setView] = useState<StepView | null>(null);
  const [why, setWhy] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState('');
  const name = useStageNames();
  const id = contact.id!;
  const load = useCallback(() => stepView(id).then(setView).catch(console.warn), [id]);
  useEffect(() => { load(); }, [load, contact]);
  useEffect(() => { setWhy(null); setSaid(''); }, [id, contact.stage]);
  if (!view) return null;
  const left = outstanding(view.states);
  const run = async (f: () => Promise<unknown>) => {
    setBusy(true); setSaid('');
    try { await f(); await load(); } catch (e) { setSaid(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  const skip = () => run(async () => {
    const me = await ensureSelfProfile(loadIdentity()?.name || by);
    const done = await askToSkip(id, view.to, why || '', me);
    setWhy(null);
    setSaid(done === 'asked' ? 'Sent to someone who can agree it.' : 'Skipped. Your reason is kept.');
  });
  const waiting = view.request?.status === 'pending' && left.length > 0;
  return (
    <section aria-label="Sales steps" className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 space-y-2">
      <h3 className="text-xs font-bold text-slate-100">Before they move to {name(view.to)}</h3>
      <ul className="space-y-1.5">
        {view.states.map(({ step, done, by: who, at, skipped }) => {
          const text = <span className="min-w-0 break-words"><span className={done ? 'text-slate-400' : 'text-slate-200'}>{stepLabel(step)}</span>
            {who && <span className="text-slate-500"> · {who}, {day(at)}</span>}
            {skipped && <span className="text-amber-300"> · skipped, agreed by {skipped.by}</span>}</span>;
          return (
            <li key={step.id} className="text-xs">
              {step.kind === 'tick'
                ? <label className="flex items-start gap-2 cursor-pointer"><input type="checkbox" className="mt-0.5 accent-emerald-500" checked={done} disabled={busy} onChange={(e) => { const on = e.target.checked; run(async () => { await tickStep(id, step, on, by); onChanged(); }); }} />{text}</label>
                : <span className="flex items-start gap-2">{done ? <CheckCircle2 aria-label="Done" className="w-3.5 h-3.5 mt-0.5 shrink-0 text-emerald-400" /> : <Circle aria-label="Not done" className="w-3.5 h-3.5 mt-0.5 shrink-0 text-slate-500" />}{text}</span>}
            </li>
          );
        })}
      </ul>
      {waiting && <p className="text-[11px] text-amber-200">Waiting for someone to agree to skip what’s left. Asked by {view.request!.requestedBy}, {day(view.request!.createdAt)}.</p>}
      {view.request?.status === 'declined' && left.length > 0 && <p className="text-[11px] text-rose-300">{view.request.decidedBy} said no to skipping: {view.request.note}</p>}
      {why !== null ? (
        <div className="space-y-2">
          <label className="block text-[11px] text-slate-400">Why it’s fine to skip {left.length === 1 ? 'it' : `these ${left.length}`}
            <input autoFocus className={`${field} w-full mt-1`} maxLength={300} value={why} onChange={(e) => setWhy(e.target.value)} /></label>
          <div className="flex gap-2">
            <button disabled={busy || !why.trim()} onClick={skip} className={`${btn} bg-amber-500 text-slate-950`}>Skip or ask</button>
            <button onClick={() => setWhy(null)} className={`${btn} border border-slate-700 text-slate-300`}>Cancel</button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <button disabled={busy || left.length > 0} onClick={() => run(() => onMove(view.to))} className={`${btn} bg-emerald-500 text-slate-950`}>Move to {name(view.to)}</button>
          {left.length > 0 && !waiting && <button onClick={() => { setWhy(''); setSaid(''); }} className={`${btn} border border-slate-700 text-slate-300`}><SkipForward className="w-3.5 h-3.5" /> Skip {left.length === 1 ? 'it' : 'these'}…</button>}
          {left.length > 0 && <span className="text-[11px] text-slate-500">{left.length} to do</span>}
        </div>
      )}
      <p role="status" className="text-[11px] text-slate-300 empty:hidden">{said}</p>
    </section>
  );
}

/** Part of Management → Business set-up; saved with the rest of it. */
export function SalesStepsForm({ value, fields, onChange }: { value?: SalesStep[]; fields: OwnField[]; onChange: (steps: SalesStep[]) => void }) {
  const steps = value ?? [];
  const name = useStageNames();
  const set = (id: string, patch: Partial<SalesStep>) => onChange(steps.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  return (
    <section aria-label="Sales steps" className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-3">
      <div>
        <h3 className="text-xs font-bold text-slate-100">Sales steps</h3>
        <p className="text-[11px] text-slate-400">What has to happen before a customer moves to each stage. Biscuit CRM checks what it can see, and someone ticks the rest. An order or invoice still moves them on, because it’s already happened.</p>
      </div>
      {STEP_STAGES.map((stage) => {
        const here = steps.filter((s) => s.before === stage);
        return (
          <div key={stage} className="space-y-2 border-t border-slate-800 pt-2">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-semibold text-slate-200">Before {name(stage)}</h4>
              <button aria-label={`Add step before ${name(stage)}`} disabled={steps.length >= 40} onClick={() => onChange([...steps, { id: newRecordId(), before: stage, kind: 'tick', label: '', skip: 2 }])} className={`${btn} border border-slate-700 text-slate-300`}><Plus className="w-3.5 h-3.5" /> Add step</button>
            </div>
            {here.map((s, i) => (
              <div key={s.id} className="space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <select aria-label={`${name(stage)} step ${i + 1}: how it’s done`} className={field} value={s.kind} onChange={(e) => { const kind = e.target.value as StepKind; set(s.id, kind === 'own' ? { kind, field: fields[0]?.id ?? '', label: fields[0] ? `${fields[0].label} is filled in` : '' } : { kind, field: undefined, ...(s.kind === 'own' ? { label: '' } : {}) }); }}>
                    {(Object.keys(STEP_KIND) as StepKind[]).filter((k) => k !== 'own' || fields.length || s.kind === 'own').map((k) => <option key={k} value={k}>{STEP_KIND[k].label}</option>)}
                  </select>
                  {s.kind === 'own' && <select aria-label={`${name(stage)} step ${i + 1}: which field`} className={field} value={s.field ?? ''} onChange={(e) => set(s.id, { field: e.target.value, label: `${fields.find((f) => f.id === e.target.value)?.label ?? ''} is filled in` })}>{!fields.some((f) => f.id === s.field) && <option value={s.field ?? ''}>Choose a field…</option>}{fields.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}</select>}
                  <input aria-label={`${name(stage)} step ${i + 1}: name`} className={`${field} flex-1 min-w-48`} maxLength={120} placeholder={s.kind === 'tick' ? 'What, e.g. Budget confirmed' : 'Your own name for it (optional)'} value={s.label} onChange={(e) => set(s.id, { label: e.target.value })} />
                  <label className="text-slate-400">Skipped by <select aria-label={`${name(stage)} step ${i + 1}: who can skip it`} className={field} value={s.skip} onChange={(e) => set(s.id, { skip: Number(e.target.value) as SkipRank })}>
                    {([0, 1, 2, 3] as const).map((n) => <option key={n} value={n}>{SKIP_LABEL[n]}</option>)}
                  </select></label>
                  <button aria-label={`Delete ${name(stage)} step ${i + 1}`} onClick={() => onChange(steps.filter((x) => x.id !== s.id))} className="text-slate-500 hover:text-rose-300"><Trash2 className="w-3.5 h-3.5" /></button>
                </div>
                {STEP_KIND[s.kind].hint && <p className="text-[11px] text-slate-500">{STEP_KIND[s.kind].hint}</p>}
              </div>
            ))}
          </div>
        );
      })}
    </section>
  );
}
