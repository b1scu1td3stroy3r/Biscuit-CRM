'use client';

// Management → Business set-up: fields that work themselves out (workedOut.ts).
// Saved with the rest of the set-up. Each is tried on real records as it's written.

import React, { useEffect, useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { OWN_ON, OwnField, OwnOn } from '../packages/storage/src/ownFields';
import { Book, MAX_SUM, MAX_WORKED, newWorkedId, sumProblem, toSaved, toTyped, usable, WORKED_TYPE, WorkedOut, WorkedType } from '../packages/storage/src/workedOut';
import { tryOn } from '../packages/storage/src/workedOutStore';

const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50';
const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 focus:border-amber-400 focus:outline-hidden';

export function WorkedOutForm({ value, own, onChange }: { value?: WorkedOut[]; /** The ones that aren't locked. */ own: OwnField[]; onChange: (w: WorkedOut[]) => void }) {
  const all = value ?? [], book: Book = { own, worked: all };
  return (
    <section aria-label="Fields that work themselves out" className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
      <div>
        <h3 className="text-xs font-bold text-slate-100">Fields that work themselves out</h3>
        <p className="text-[11px] text-slate-400">Write a formula once, and Biscuit CRM shows the answer on every record: an area from a width and a height, the days until a renewal, or a commission. They’re always up to date and can’t be typed over. Customers’ ones work in groups, automations that start from a group, lead scores and downloads too.</p>
        <details className="mt-1 text-[11px] text-slate-400"><summary className="cursor-pointer text-slate-300">How to write one</summary>
          <ul className="mt-1 ml-4 list-disc space-y-0.5">
            <li>Put a field’s name in square brackets, then use + - * / and brackets: <code>[Width] * [Height]</code></li>
            <li>A percentage: <code>[Deal value] * 5%</code></li>
            <li>Days until a date: <code>[Renewal date] - today</code>. A date in 30 days: <code>today + 30</code>. A year on: <code>addmonths([Start date], 12)</code></li>
            <li>One thing or another: <code>if([Size] = &quot;Large&quot;, 200, 120)</code>. Join tests with <code>and</code> or <code>or</code>.</li>
            <li>If a field’s empty, so is the answer. To use something instead: <code>ifempty([Discount], 0)</code></li>
            <li>Also: <code>round(…, 2)</code>, <code>roundup</code>, <code>rounddown</code>, <code>min</code>, <code>max</code>, <code>not</code>, and <code>nothing</code> for no answer.</li>
          </ul>
        </details>
      </div>
      {(Object.keys(OWN_ON) as OwnOn[]).map((on) => { const here = all.filter((w) => w.on === on); return (
        <div key={on} className="space-y-3 border-t border-slate-800 pt-2">
          <div className="flex items-center justify-between gap-2"><h4 className="text-xs font-semibold text-slate-200">{OWN_ON[on]}</h4><button aria-label={`Add formula to ${OWN_ON[on].toLowerCase()}`} disabled={here.length >= MAX_WORKED} onClick={() => onChange([...all, { id: newWorkedId(), on, label: '', type: on === 'customer' || on === 'stock' ? 'money' : 'number', sum: '' }])} className={`${btn} border border-slate-700 text-slate-300`}><Plus className="h-3.5 w-3.5" /> Add formula</button></div>
          {here.map((w, i) => <One key={w.id} w={w} at={`${OWN_ON[on]} formula ${i + 1}`} book={book} onChange={(p) => onChange(all.map((x) => (x.id === w.id ? { ...x, ...p } : x)))} onRemove={() => onChange(all.filter((x) => x.id !== w.id))} />)}
        </div>
      ); })}
    </section>
  );
}

function One({ w, at, book, onChange, onRemove }: { w: WorkedOut; at: string; book: Book; onChange: (p: Partial<WorkedOut>) => void; onRemove: () => void }) {
  const box = useRef<HTMLTextAreaElement>(null);
  const [tries, setTries] = useState<Awaited<ReturnType<typeof tryOn>> | null>(null);
  const typed = toTyped(w.sum, w.on, book), wrong = w.sum.trim() ? sumProblem(w, book) : null, ready = !!w.sum.trim() && !wrong;
  const key = ready ? JSON.stringify([w.sum, w.type, book.worked.map((x) => [x.id, x.sum, x.type]), book.own]) : '';
  useEffect(() => {
    if (!key) return setTries(null);
    let on = true;
    const t = setTimeout(() => tryOn(w, book).then((r) => on && setTries(r)).catch(() => on && setTries(null)), 250);
    return () => { on = false; clearTimeout(t); };
    // `key` covers everything it depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const put = (text: string) => onChange({ sum: toSaved(text, w.on, book) });
  const add = (name: string) => {
    const el = box.current, from = el?.selectionStart ?? typed.length, to = el?.selectionEnd ?? from, bit = `[${name}]`;
    put(typed.slice(0, from) + bit + typed.slice(to));
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(from + bit.length, from + bit.length); });
  };
  return (
    <div role="group" aria-label={at} className="space-y-1.5 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <input aria-label={`${at}: name`} maxLength={80} placeholder="Name, e.g. Days to renewal" className={`${input} !w-auto min-w-40 flex-1`} value={w.label} onChange={(e) => onChange({ label: e.target.value })} />
        <label className="flex items-center gap-1.5 text-slate-400">Shown as<select aria-label={`${at}: shown as`} className={`${input} !w-auto`} value={w.type} onChange={(e) => onChange({ type: e.target.value as WorkedType })}>{(Object.keys(WORKED_TYPE) as WorkedType[]).map((t) => <option key={t} value={t}>{WORKED_TYPE[t]}</option>)}</select></label>
        <button aria-label={`Remove ${at}`} onClick={onRemove} className="p-1 text-slate-500 hover:text-rose-300"><Trash2 className="h-3.5 w-3.5" /></button>
      </div>
      <div className="flex flex-wrap items-start gap-2">
        <textarea ref={box} aria-label={`${at}: formula`} rows={2} maxLength={MAX_SUM} spellCheck={false} placeholder="[Width] * [Height]" className={`${input} !w-auto min-w-56 flex-1 font-mono`} value={typed} onChange={(e) => put(e.target.value)} />
        <select aria-label={`${at}: put a field in`} className={`${input} !w-auto max-w-full`} value="" onChange={(e) => e.target.value && add(e.target.value)}><option value="">Put a field in…</option>{usable(w.on, book, w.id).map((u) => <option key={u.id} value={u.label}>{u.label}</option>)}</select>
      </div>
      {wrong && <p role="status" className="text-amber-300">{wrong}</p>}
      {ready && tries && <p role="status" className="break-words text-slate-400">{tries.length ? <>Tried on your records: {tries.map((t, i) => <span key={i}>{i > 0 && '; '}{t.name}: <b className="font-semibold text-slate-200">{t.says || t.why}</b></span>)}.</> : 'There’s nothing to try it on yet.'}</p>}
    </div>
  );
}
