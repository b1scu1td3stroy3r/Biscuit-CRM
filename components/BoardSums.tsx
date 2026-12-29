'use client';

// The part of a board's designer for columns that work something out, and for
// what the other columns insist on (boardSums.ts).

import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { Check, Checks, isNumber, makes, Op, OP, saySum, Sum, SumKind, What, WHAT } from '../packages/storage/src/boardSums';
import { Field, FieldType, MAX_FIELDS, WorkBoard, WorkItem } from '../packages/storage/src/workBoards';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const auto = `${input} !w-auto max-w-full`;
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
type Loaded = { board: WorkBoard; items: WorkItem[] };
type Of<K extends SumKind> = Extract<Sum, { kind: K }>;

const KIND: Record<SumKind, string> = { two: 'Two columns put together', linked: 'Something from another board', plus: 'A date some time after another', days: 'Days until or since a date' };

/** `boards` as loaded, so a total's kind is known. `id` is the board being changed, if it's been saved. */
export function SumsEditor({ id, fields, sums, boards, onChange }: { id?: string; fields: Field[]; sums: Sum[]; boards: Loaded[]; onChange: (s: Sum[]) => void }) {
  const named = fields.filter((f) => f.name.trim()), here = boards.find((b) => b.board.id === id)?.board;
  // Boards with a column that points at this one.
  const linked = boards.flatMap(({ board }) => board.fields.filter((f) => f.type === 'item' && !!id && f.boardId === id).map((link) => ({ board, link })));
  const kindOf = (s: Of<'linked'>): FieldType | undefined => (s.what === 'count' ? 'number' : boards.find((b) => b.board.id === s.board)?.board.fields.find((f) => f.id === s.of && !f.broken)?.type);
  // Totals from other boards can be used too, so a budget can have what's been spent taken off it.
  const usable: { id: string; name: string; type: FieldType }[] = [...named.map((f) => ({ id: f.id, name: f.name, type: f.type })), ...sums.flatMap((s) => { const type = s.kind === 'linked' && s.name.trim() ? kindOf(s) : undefined; return type ? [{ id: s.id, name: s.name, type }] : []; })];
  const numbers = usable.filter((u) => isNumber(u.type)), dates = usable.filter((u) => u.type === 'date');
  const patch = (sid: string, p: object) => onChange(sums.map((s) => (s.id === sid ? ({ ...s, ...p } as Sum) : s)));

  const start = (kind: SumKind, was: { id: string; name: string }): Sum | null => {
    const at = { id: was.id, name: was.name };
    if (kind === 'two') return numbers.length ? { ...at, kind, op: 'times', a: numbers[0].id, b: (numbers[1] ?? numbers[0]).id } : null;
    if (kind === 'linked') return linked.length ? { ...at, kind, board: linked[0].board.id, link: linked[0].link.id, what: 'count' } : null;
    if (kind === 'plus') return dates.length ? { ...at, kind, a: dates[0].id, n: 12, unit: 'month' } : null;
    return dates.length ? { ...at, kind, a: dates[0].id, way: 'until' } : null;
  };
  const can = (Object.keys(KIND) as SumKind[]).filter((k) => start(k, { id: '', name: '' }));
  const pick = (label: string, value: string, from: { id: string; name: string }[], set: (v: string) => void) => <select aria-label={label} className={auto} value={value} onChange={(e) => set(e.target.value)}>{!from.some((f) => f.id === value) && <option value={value}>Choose…</option>}{from.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>;

  const parts = (s: Sum, called: string) => {
    if (s.kind === 'two') {
      const a = usable.find((u) => u.id === s.a), b = usable.find((u) => u.id === s.b), odd = a && b && !makes(s.op, a.type, b.type);
      return <>{pick(`${called}: first column`, s.a, numbers, (v) => patch(s.id, { a: v }))}<select aria-label={`${called}: how`} className={auto} value={s.op} onChange={(e) => patch(s.id, { op: e.target.value as Op })}>{(Object.keys(OP) as Op[]).map((o) => <option key={o} value={o}>{OP[o]}</option>)}</select>{pick(`${called}: second column`, s.b, numbers, (v) => patch(s.id, { b: v }))}{odd && <span className="text-amber-200">Those two can’t be put together that way.</span>}</>;
    }
    if (s.kind === 'plus') return <><input type="number" min={-3650} max={3650} aria-label={`${called}: how many`} className={`${input} !w-20`} value={s.n || ''} onChange={(e) => patch(s.id, { n: Math.trunc(Number(e.target.value)) || 0 })} /><select aria-label={`${called}: days or months`} className={auto} value={s.unit} onChange={(e) => patch(s.id, { unit: e.target.value })}><option value="day">days</option><option value="month">months</option></select><span>after</span>{pick(`${called}: which date`, s.a, dates, (v) => patch(s.id, { a: v }))}
      <label className="flex items-center gap-1.5"><input type="checkbox" disabled={fields.some((f) => f.deadline)} checked={!!s.deadline && !fields.some((f) => f.deadline)} onChange={(e) => onChange(sums.map((x) => { const { deadline: _d, ...rest } = x; return (x.id === s.id && e.target.checked ? { ...rest, deadline: true } : rest) as Sum; }))} /> This is the deadline{fields.some((f) => f.deadline) ? ' (another column is)' : ''}</label></>;
    if (s.kind === 'days') return <><span>Days</span><select aria-label={`${called}: until or since`} className={auto} value={s.way} onChange={(e) => patch(s.id, { way: e.target.value })}><option value="until">until</option><option value="since">since</option></select>{pick(`${called}: which date`, s.a, dates, (v) => patch(s.id, { a: v }))}</>;
    if (s.kind !== 'linked') return <span className="text-amber-200">This was added by a newer version of Biscuit CRM. It’s kept, but can’t be changed here.</span>;
    const other = boards.find((b) => b.board.id === s.board)?.board, on = linked.find((l) => l.board.id === s.board && l.link.id === s.link);
    // Not anything there that's a total itself.
    const from = (what: What) => (other?.fields ?? []).filter((f) => !f.broken && f.calc?.kind !== 'linked' && !usesTotal(f, other!) && ((isNumber(f.type) && !(f.type === 'percent' && what === 'total')) || (f.type === 'date' && (what === 'lowest' || what === 'highest'))));
    const setWhat = (what: What) => { const { of, ...rest } = s, l = from(what); onChange(sums.map((x) => (x.id === s.id ? ((what === 'count' ? { ...rest, what } : { ...rest, what, of: l.some((f) => f.id === of) ? of : l[0]?.id }) as Sum) : x))); };
    if (!other || !on) return <span className="text-amber-200">{other ? 'The two boards aren’t linked any more.' : 'It uses a board that’s gone, or isn’t shared with you.'}</span>;
    return <><span>From</span><select aria-label={`${called}: which board`} className={auto} value={`${s.board} ${s.link}`} onChange={(e) => { const [board, link] = e.target.value.split(' '); onChange(sums.map((x) => (x.id === s.id ? { id: s.id, name: s.name, kind: 'linked', board, link, what: 'count' } : x))); }}>{linked.map((l) => <option key={`${l.board.id} ${l.link.id}`} value={`${l.board.id} ${l.link.id}`}>{l.board.name}{linked.filter((x) => x.board.id === l.board.id).length > 1 ? ` (${l.link.name.toLowerCase()})` : ''}</option>)}</select>
      <select aria-label={`${called}: what to show`} className={auto} value={s.what} onChange={(e) => setWhat(e.target.value as What)}>{(Object.keys(WHAT) as What[]).filter((w) => w === 'count' || from(w).length).map((w) => <option key={w} value={w}>{WHAT[w]}</option>)}</select>
      {s.what !== 'count' && <><span>of</span>{pick(`${called}: which column`, s.of ?? '', from(s.what), (v) => patch(s.id, { of: v }))}</>}
      <label className="flex items-center gap-1.5"><input type="checkbox" checked={!!s.open} onChange={(e) => patch(s.id, { open: e.target.checked || undefined })} /> Leave out finished</label></>;
  };

  return (
    <div className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
      <div><h3 className="text-sm font-bold">Columns that work something out</h3><p className="text-xs text-slate-400">Nobody types in these. They’re worked out from the columns above, or from boards that link to this one, and they come after the others.</p></div>
      {sums.length > 0 && <ol className="space-y-3">{sums.map((s, n) => { const called = s.name || `Worked-out column ${n + 1}`; return (
        <li key={s.id} className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/50 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <input aria-label={`Worked-out column ${n + 1} name`} className={`${input} min-w-32 flex-1`} maxLength={60} value={s.name} onChange={(e) => patch(s.id, { name: e.target.value })} placeholder="Such as: Cost so far" />
            {Object.hasOwn(KIND, s.kind) && <select aria-label={`Worked-out column ${n + 1} kind`} className={auto} value={s.kind} onChange={(e) => { const next = start(e.target.value as SumKind, s); if (next) onChange(sums.map((x) => (x.id === s.id ? next : x))); }}>{(Object.keys(KIND) as SumKind[]).filter((k) => k === s.kind || can.includes(k)).map((k) => <option key={k} value={k}>{KIND[k]}</option>)}</select>}
            <button type="button" aria-label={`Remove ${called}`} onClick={() => onChange(sums.filter((x) => x.id !== s.id))} className={quiet}><Trash2 className="h-3.5 w-3.5" /></button>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">{parts(s, called)}</div>
          {Object.hasOwn(KIND, s.kind) && <p className="text-xs text-slate-500">{saySum(s, { fields, sums }, boards)}</p>}
        </li>); })}</ol>}
      {can.length > 0 ? <button type="button" disabled={fields.length + sums.length >= MAX_FIELDS} onClick={() => { const s = start(linked.length ? 'linked' : can[0], { id: newRecordId(), name: '' }); if (s) onChange([...sums, s]); }} className={quiet}><Plus className="h-3.5 w-3.5" /> Add one that works something out</button>
        : <p className="text-xs text-slate-400">Add a number, money or date column first{here || !id ? ', or link another board to this one' : ''}.</p>}
    </div>
  );
}
/** Whether it's worked out from a total, which can't be added up again. */
const usesTotal = (f: Field, b: WorkBoard) => { const c = f.calc; return !!c && c.kind !== 'linked' && [c.kind === 'two' ? c.b : undefined, 'a' in c ? c.a : undefined].some((id) => b.sums?.find((s) => s.id === id)?.kind === 'linked'); };

/** What one column insists on. */
export function CheckRow({ f, fields, checks, onChange }: { f: Field; fields: Field[]; checks: Checks; onChange: (c: Checks) => void }) {
  const c: Check = checks[f.id] ?? {}, name = f.name || 'Column';
  const set = (p: Check) => { const next = Object.fromEntries(Object.entries({ ...c, ...p }).filter(([, v]) => v !== undefined && v !== false)) as Check, { [f.id]: _was, ...rest } = checks; onChange(Object.keys(next).length ? { ...rest, [f.id]: next } : rest); };
  const choices = fields.filter((x) => x.type === 'status' && x.id !== f.id && x.name.trim() && x.options?.some((o) => o.label.trim())), on = choices.find((x) => x.id === c.when?.field);
  const number = (v: string) => { const n = Number(v.replace(/[£$€,%\s]/g, '')); return v.trim() && Number.isFinite(n) ? n : undefined; };
  const box = (label: string, v: number | undefined, put: (n: number | undefined) => void) => <label className="flex items-center gap-1.5">{label}<input key={String(v)} inputMode="decimal" aria-label={`${name}: ${label.toLowerCase()}`} className={`${input} !w-20 !py-1`} defaultValue={v ?? ''} onBlur={(e) => put(number(e.target.value))} /></label>;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-300">
      <label className="flex items-center gap-1.5"><input type="checkbox" aria-label={`${name}: ${f.type === 'tick' ? 'has to be ticked' : 'has to be filled in'}`} checked={!!c.must} onChange={(e) => set({ must: e.target.checked || undefined, when: undefined })} /> {f.type === 'tick' ? 'Has to be ticked' : 'Has to be filled in'}</label>
      {c.must && choices.length > 0 && <span className="flex flex-wrap items-center gap-1.5"><select aria-label={`${name}: when it has to be`} className={`${auto} !py-1`} value={c.when?.field ?? ''} onChange={(e) => { const x = choices.find((y) => y.id === e.target.value); set({ when: x ? { field: x.id, is: x.options!.find((o) => o.label.trim())!.id } : undefined }); }}><option value="">always</option>{choices.map((x) => <option key={x.id} value={x.id}>only when {x.name} is</option>)}</select>
        {on && <select aria-label={`${name}: which choice`} className={`${auto} !py-1`} value={c.when!.is} onChange={(e) => set({ when: { field: on.id, is: e.target.value } })}>{on.options!.filter((o) => o.label.trim()).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select>}</span>}
      {isNumber(f.type) && <>{box('No less than', c.min, (min) => set({ min }))}{box('No more than', c.max, (max) => set({ max }))}</>}
      {f.type === 'text' && <label className="flex items-center gap-1.5"><input type="checkbox" aria-label={`${name}: no two the same`} checked={!!c.once} onChange={(e) => set({ once: e.target.checked || undefined })} /> No two the same</label>}
    </div>
  );
}
