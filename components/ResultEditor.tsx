'use client';

// In the form editor: a quiz's results, or a calculator's prices (formResult.ts),
// and a go at it, so somebody can see what they'd get before anybody else does.

import React, { useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { locale } from '../packages/storage/src/country';
import { Band, Calc, FormResult, MAX_BANDS, Quiz, resultFor } from '../packages/storage/src/formResult';
import { home, homeUnit } from '../packages/storage/src/homeCurrency';
import { checkAnswers, cleanForm, FormField, STANDARD_FIELDS, WebForm } from '../packages/storage/src/webForms';
import { newField, newWebForm } from '../packages/storage/src/webFormStore';

const btn = 'px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition disabled:opacity-40 disabled:cursor-not-allowed';
const input = 'w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-hidden focus:border-rose-400';
const box = 'p-2.5 rounded-lg border border-slate-800 bg-slate-950/60 text-slate-300 space-y-3';
const n = (s: string) => (s.trim() === '' ? undefined : Number(s));

const them = (): FormField[] => STANDARD_FIELDS.filter((f) => f.key === 'name' || f.key === 'email' || f.key === 'phone').map((f) => ({ ...f }));
const choice = (label: string, options: string[]): FormField => ({ ...newField('choice'), label, options, required: true });
export function newQuiz(business: string): WebForm {
  const q = [choice('How old is your boiler?', ['Under 5 years', '5 to 10 years', 'Over 10 years']), choice('When was it last serviced?', ['In the last year', 'Longer ago', 'I don’t know'])];
  return {
    ...newWebForm(business), name: 'Quiz', title: 'Does your boiler need looking at?', intro: 'Two quick questions, and we’ll tell you what we think.', fields: [...q, ...them()], button: 'See my result', thanks: 'We’ve got your details, and we’ll be in touch if you’d like some help.',
    result: { kind: 'quiz', points: { [q[0].key]: [0, 1, 2], [q[1].key]: [0, 2, 2] }, bands: [{ from: 0, title: 'It sounds fine', text: 'Keep up the yearly service.' }, { from: 3, title: 'It’s worth a look', text: 'It’s at the age where small faults start. A service would tell you more.' }] },
  };
}
export function newCalc(business: string): WebForm {
  const size: FormField = { ...newField('number'), label: 'How many square metres?', required: true }, kind = choice('Which finish?', ['Standard', 'Better']);
  return {
    ...newWebForm(business), name: 'Price calculator', title: 'What would it cost?', intro: 'Tell us a little, and you’ll see an estimate.', fields: [size, kind, ...them()], button: 'See my estimate', thanks: 'We’ve got your details, and we’ll be in touch to talk it through.',
    result: { kind: 'calc', base: 100, each: { [size.key]: 40 }, adds: {}, pct: { [kind.key]: [0, 20] }, give: 10, note: 'This is an estimate, not a quote. It includes VAT. We’ll give you a firm price once we’ve seen the job.', currency: home(), locale: locale() },
  };
}

export default function ResultEditor({ f, set }: { f: WebForm; set: (p: Partial<WebForm>) => void }) {
  const r = f.result!, put = (p: Partial<Quiz> | Partial<Calc>) => set({ result: { ...r, ...p } as FormResult }), choices = f.fields.filter((x) => x.type === 'choice'), numbers = f.fields.filter((x) => x.type === 'number');
  /** One box for each choice. */
  const each = (by: Record<string, number[]>, save: (v: Record<string, number[]>) => void, what: string) => choices.map((q) => (
    <div key={q.key} className="space-y-1"><p className="font-semibold text-slate-200 [overflow-wrap:anywhere]">{q.label || 'A question with no words yet'}</p><div className="grid grid-cols-2 gap-2">{(q.options ?? []).map((o, i) => o.trim() && <label key={i} className="flex items-center gap-2"><span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{o}</span><input type="number" step="any" aria-label={`${what} for ${o}, in ${q.label}`} className={`${input} w-20!`} value={by[q.key]?.[i] ?? ''} placeholder="0" onChange={(e) => { const row = (q.options ?? []).map((_, j) => by[q.key]?.[j] ?? 0); row[i] = n(e.target.value) ?? 0; save({ ...by, [q.key]: row }); }} /></label>)}</div></div>
  ));
  return (
    <section aria-label={r.kind === 'quiz' ? 'Quiz' : 'Calculator'} className={box}>
      <div className="flex items-start justify-between gap-2"><div><h3 className="text-xs font-bold text-white">{r.kind === 'quiz' ? 'What each answer scores' : 'How it’s worked out'}</h3><p className="text-[10px] text-slate-400">{r.kind === 'quiz' ? 'They never see the points, only the result.' : 'They only see the figure at the end. Anybody can work the prices out by trying answers, so don’t put in any you’d keep to yourself.'}</p></div><button type="button" onClick={() => set({ result: undefined })} aria-label="Make it an ordinary form" className="text-slate-400 hover:text-white"><X className="h-4 w-4" /></button></div>
      {r.kind === 'quiz' ? <>
        {choices.length ? each(r.points, (points) => put({ points }), 'Points') : <p className="text-amber-300">Add a question with choices, above.</p>}
        <div className="space-y-2"><h4 className="font-bold text-white">Results</h4>
          {r.bands.map((b, i) => { const at = (p: Partial<Band>) => put({ bands: r.bands.map((x, j) => (j === i ? { ...x, ...p } : x)) }); return (
            <div key={i} className="space-y-1 rounded-lg border border-slate-800 p-2"><div className="flex items-end gap-2"><label className="w-24">From (points)<input type="number" step="any" className={input} value={Number.isFinite(b.from) ? b.from : ''} onChange={(e) => at({ from: n(e.target.value) ?? NaN })} /></label><label className="min-w-0 flex-1">Heading of result {i + 1}<input className={input} maxLength={120} value={b.title} onChange={(e) => at({ title: e.target.value })} /></label><button type="button" aria-label={`Remove result ${i + 1}`} className="p-1.5 hover:text-rose-400" onClick={() => put({ bands: r.bands.filter((_, j) => j !== i) })}><Trash2 className="h-3.5 w-3.5" /></button></div><label className="block">What it says<textarea rows={2} className={input} value={b.text} onChange={(e) => at({ text: e.target.value })} /></label></div>
          ); })}
          {r.bands.length < MAX_BANDS && <button type="button" className={`${btn} bg-slate-800 text-slate-200`} onClick={() => put({ bands: [...r.bands, { from: (r.bands.at(-1)?.from ?? 0) + 1, title: '', text: '' }] })}><Plus className="h-3 w-3" /> Add a result</button>}
        </div>
      </> : <>
        <label className="block">Always added ({homeUnit()})<input type="number" min="0" step="any" className={input} value={r.base || ''} placeholder="0" onChange={(e) => put({ base: n(e.target.value) ?? 0 })} /></label>
        {numbers.map((q) => <label key={q.key} className="block">For each one, in “{q.label}” ({homeUnit()})<input type="number" step="any" className={input} value={r.each[q.key] ?? ''} placeholder="0" onChange={(e) => put({ each: { ...r.each, [q.key]: n(e.target.value) ?? 0 } })} /></label>)}
        {choices.length > 0 && <><div className="space-y-2"><h4 className="font-bold text-white">What each choice adds ({homeUnit()})</h4>{each(r.adds, (adds) => put({ adds }), 'Added')}</div><div className="space-y-2"><h4 className="font-bold text-white">Then, what each choice puts on or takes off (%)</h4>{each(r.pct, (pct) => put({ pct }), 'Per cent')}</div></>}
        <div className="grid grid-cols-2 gap-2"><label>Never less than ({homeUnit()})<input type="number" min="0" step="any" className={input} value={r.least ?? ''} onChange={(e) => put({ least: n(e.target.value) })} /></label><label>Show a range, % either way<input type="number" min="0" max="50" step="any" className={input} value={r.give ?? ''} onChange={(e) => put({ give: n(e.target.value) })} /></label></div>
        <label className="block">Under the figure<textarea rows={3} className={input} value={r.note} onChange={(e) => put({ note: e.target.value })} /><span className="block text-[10px] text-slate-400">Say it’s an estimate, and what it covers. If you sell to the public, the price has to include VAT.</span></label>
      </>}
      <Try f={f} />
    </section>
  );
}

/** Answers it the way a visitor would, with the same sums the relay does. */
function Try({ f }: { f: WebForm }) {
  const [a, setA] = useState<Record<string, string>>({}), { form } = cleanForm(f), asked = form.fields.filter((x) => x.type === 'choice' || x.type === 'number'), { answers, errors } = checkAnswers({ fields: asked }, (k) => a[k] ?? null);
  const wrong = asked.find((x) => a[x.key] && errors[x.key]), ready = asked.every((x) => !x.required || a[x.key]) && !wrong, r = form.result?.kind === 'calc' ? { ...form.result, currency: home(), locale: locale() } : form.result, told = ready && r ? resultFor({ ...form, result: r }, answers) : null;
  if (!asked.length) return null;
  return (
    <div role="group" aria-label="Try it" className="space-y-2 rounded-lg border border-slate-700 p-2.5"><h4 className="font-bold text-white">Try it</h4>
      {asked.map((x) => <label key={x.key} className="block">{x.label}{x.type === 'choice' ? <select className={input} value={a[x.key] ?? ''} onChange={(e) => setA({ ...a, [x.key]: e.target.value })}><option value="">Choose…</option>{x.options!.map((o) => <option key={o}>{o}</option>)}</select> : <input inputMode="decimal" className={input} value={a[x.key] ?? ''} onChange={(e) => setA({ ...a, [x.key]: e.target.value })} />}</label>)}
      <p role="status" className={wrong ? 'text-amber-300' : 'text-slate-200'}>{wrong ? errors[wrong.key] : told ? <><b className="block text-sm text-white">{told.title}</b>{told.text}</> : 'Answer the questions to see what they’d be told.'}</p>
    </div>
  );
}
