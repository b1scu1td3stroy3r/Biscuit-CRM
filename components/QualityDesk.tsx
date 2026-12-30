'use client';

// Quality: what's gone wrong, why, what's been changed so it doesn't happen
// again, and whether that worked. And which suppliers send things late or faulty.
// Rules in faults.ts.

import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { ChevronLeft, Plus } from 'lucide-react';
import { dayHere } from '../packages/storage/src/country';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { changeFault, dueState, Fault, FaultFrom, fixDone, FROM, keepsHappening, LOOK_AGAIN, lookAgain, mayLook, needsDoing, NewFault, notWrittenDown, others, planFix, raiseFault, STATES, supplierRecords } from '../packages/storage/src/faults';
import type { GoodsBack } from '../packages/storage/src/goodsBack';
import { homeMoney, homeUnit } from '../packages/storage/src/homeCurrency';
import { addDays, ukDate } from '../packages/storage/src/invoicing';
import type { QualityCheck } from '../packages/storage/src/qualityChecks';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
const main = `${btn} bg-amber-500 text-slate-950 hover:bg-amber-400`;
const go = `${btn} bg-emerald-500 text-slate-950`;
const label = 'block space-y-1 text-xs text-slate-300';
const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
const today = () => dayHere();
const TONE = { late: 'text-rose-300', look: 'text-amber-300', soon: 'text-amber-300', none: 'text-slate-400' };
const ORDER = ['late', 'look', 'soon', 'none'];
const pct = (a: number, b: number) => `${Math.round((a / b) * 100)}%`;

interface Data { faults: Fault[]; staff: EmployeeProfile[]; checks: QualityCheck[]; back: GoodsBack[]; tickets: any[]; pos: any[]; items: { sku: string; name: string }[]; vendors: string[] }
type Act = (f: () => Promise<string>) => Promise<boolean>;

export default function QualityDesk({ by }: { by: string }) {
  const [d, setD] = useState<Data | null>(null), [failed, setFailed] = useState(false);
  const [tab, setTab] = useState<'faults' | 'suppliers'>('faults'), [open, setOpen] = useState<string | null>(null), [adding, setAdding] = useState<NewFault | null>(null), [closed, setClosed] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    const s = liveQuery(async () => {
      const [faults, staff, checks, back, tickets, pos, items, vendors] = await Promise.all([db.faults.toArray(), db.employees.toArray(), db.qualityChecks.toArray(), db.goodsBack.toArray(), db.customerTickets.toArray(), db.table('purchaseOrders').toArray(), db.inventory.toArray(), db.table('procurementVendors').toArray()]);
      return { faults, staff: staff.sort((a, b) => a.name.localeCompare(b.name)), checks, back, tickets, pos, items: items.map((i) => ({ sku: i.sku, name: i.name })).sort((a, b) => a.name.localeCompare(b.name)), vendors: [...new Set([...vendors.map((v: any) => v.companyName || v.vendorName || v.name), ...pos.map((p: any) => p.vendorName)].filter((v): v is string => typeof v === 'string' && !!v.trim()))].sort() };
    }).subscribe({ next: setD, error: () => setFailed(true) });
    return () => s.unsubscribe();
  }, []);
  if (failed) return <p role="alert" className="text-sm text-rose-300">Quality couldn’t be loaded. Reload the page to try again.</p>;
  if (!d) return <p className="text-sm text-slate-400">Loading…</p>;
  const t = today(), act: Act = async (f) => { setNote(null); try { setNote({ ok: true, text: await f() }); return true; } catch (e) { setNote({ ok: false, text: e instanceof Error ? e.message : String(e) }); return false; } };
  const one = d.faults.find((f) => f.id === open), waiting = needsDoing(d.faults, t);
  const start = (f: NewFault) => { setNote(null); setOpen(null); setAdding(f); };
  const said = note && <p role={note.ok ? 'status' : 'alert'} className={`text-sm ${note.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{note.text}</p>;

  return (
    <section aria-label="Quality" className="max-w-4xl space-y-4">
      <div><h1 className="text-xl font-bold">Quality</h1><p className="text-xs text-slate-400">What went wrong, why, and whether the fix worked. It’s for putting things right, not for blaming anyone.</p></div>
      <div className="flex flex-wrap gap-x-4 border-b border-slate-800 text-sm">{([['faults', `Faults${waiting ? ` (${waiting} to do)` : ''}`], ['suppliers', 'Suppliers']] as const).map(([k, l]) => <button key={k} aria-pressed={tab === k} onClick={() => { setTab(k); setOpen(null); setAdding(null); setNote(null); }} className={`-mb-px border-b-2 px-1 py-2 ${tab === k ? 'border-amber-400 text-white' : 'border-transparent text-slate-400'}`}>{l}</button>)}</div>
      {said}
      {tab === 'suppliers' ? <Suppliers d={d} t={t} />
        : adding ? <FaultForm start={adding} d={d} onClose={() => setAdding(null)} onSave={(f) => act(async () => { const row = await raiseFault(f, by, t); setAdding(null); setOpen(row.id); return `Written down as ${row.number}.`; })} />
          : one ? <One key={one.id} f={one} d={d} t={t} by={by} act={act} onBack={() => { setOpen(null); setNote(null); }} onOpen={setOpen} />
            : <List d={d} t={t} closed={closed} setClosed={setClosed} onOpen={(id) => { setNote(null); setOpen(id); }} onAdd={start} />}
    </section>
  );
}

function List({ d, t, closed, setClosed, onOpen, onAdd }: { d: Data; t: string; closed: boolean; setClosed: (b: boolean) => void; onOpen: (id: string) => void; onAdd: (f: NewFault) => void }) {
  const rows = d.faults.filter((f) => closed || f.state !== 'closed').map((f) => ({ f, s: dueState(f, t) })).sort((a, b) => Number(a.f.state === 'closed') - Number(b.f.state === 'closed') || ORDER.indexOf(a.s.due) - ORDER.indexOf(b.s.due) || Number(b.f.serious) - Number(a.f.serious) || b.f.foundOn.localeCompare(a.f.foundOn));
  const missing = notWrittenDown(d, t), again = keepsHappening(d.faults, t);
  return <div className="space-y-4">
    <div className="flex justify-end"><button onClick={() => onAdd({ what: '', serious: false, from: 'other', foundOn: t })} className={main}><Plus className="h-4 w-4" /> Write one down</button></div>
    {!rows.length ? <p className={`${card} text-sm text-slate-400`}>{d.faults.length ? 'Nothing open.' : 'Nothing here yet. When something goes wrong, write it down, even if it’s been sorted: the second time it happens, you’ll want to know about the first.'}</p> : <ul className="divide-y divide-slate-800 rounded-2xl border border-slate-800 bg-slate-900/40">{rows.map(({ f, s }) => <li key={f.id}><button onClick={() => onOpen(f.id)} className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 p-3 text-left text-sm hover:bg-slate-800/50"><span className="min-w-0 flex-1 basis-56"><b className="break-words">{f.what}</b><span className="block text-xs text-slate-400">{[f.number, FROM[f.from], f.vendor, f.about].filter(Boolean).join(' · ')}</span></span>{f.serious && <span className="rounded-sm border border-rose-500/40 bg-rose-500/10 px-1.5 text-xs text-rose-300">Serious</span>}<span className="text-xs text-slate-300">{STATES[f.state]}{s.text && <span className={`block ${TONE[s.due]}`}>{s.text}</span>}</span></button></li>)}</ul>}
    {d.faults.some((f) => f.state === 'closed') && <label className="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked={closed} onChange={(e) => setClosed(e.target.checked)} /> Show closed</label>}
    {missing.length > 0 && <section aria-label="Not written down yet" className={card}><h2 className="font-bold">Not written down yet</h2><p className="text-xs text-slate-400">From failed deliveries, returns and complaints in the last 60 days. Not all of them need it: choose the ones worth stopping.</p><ul className="mt-2 max-h-72 divide-y divide-slate-800 overflow-y-auto text-sm">{missing.map((m) => <li key={m.sourceId} className="flex flex-wrap items-center gap-2 py-2"><span className="min-w-0 flex-1 basis-56 break-words">{m.what}<span className="block text-xs text-slate-400">{[ukDate(m.foundOn), m.vendor, m.about].filter(Boolean).join(' · ')}</span></span><button aria-label={`Write down: ${m.what}`} onClick={() => onAdd(m)} className={quiet}>Write it down</button></li>)}</ul></section>}
    {again.length > 0 && <section aria-label="Keeps happening" className={card}><h2 className="font-bold">Keeps happening</h2><ul className="mt-1 text-sm">{again.slice(0, 10).map((r) => <li key={r.name}>{r.name}: {r.count} in the last year{r.cost ? `, costing about ${homeMoney(r.cost)}` : ''}</li>)}</ul></section>}
  </div>;
}

function FaultForm({ start, d, onSave, onClose }: { start: NewFault; d: Data; onSave: (f: NewFault) => Promise<boolean>; onClose: () => void }) {
  const [f, setF] = useState({ ...start, qtyText: start.qty != null ? String(start.qty) : '', costText: start.cost != null ? String(start.cost) : '' });
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const save = (e: React.FormEvent) => { e.preventDefault(); const { qtyText, costText, ...x } = f; void onSave({ ...x, qty: qtyText.trim() ? Number(qtyText) : undefined, cost: costText.trim() ? Number(costText) : undefined }); };
  return <form onSubmit={save} aria-label="Fault" className={`${card} grid gap-3 sm:grid-cols-2`}>
    <h2 className="font-bold sm:col-span-2">What went wrong</h2>
    <label className={`${label} sm:col-span-2`}>What happened<input className={input} maxLength={200} placeholder="Two shelves arrived cracked" value={f.what} onChange={(e) => set({ what: e.target.value })} /></label>
    <label className={label}>Where it came from<select className={input} value={f.from} onChange={(e) => set({ from: e.target.value as FaultFrom })}>{Object.entries(FROM).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
    <label className={label}>Day it was found<input type="date" max={today()} required className={input} value={f.foundOn} onChange={(e) => set({ foundOn: e.target.value })} /></label>
    <label className={label}>Item (optional)<select className={input} value={f.sku ?? ''} onChange={(e) => set({ sku: e.target.value || undefined, item: d.items.find((i) => i.sku === e.target.value)?.name })}><option value="">None</option>{f.sku && !d.items.some((i) => i.sku === f.sku) && <option value={f.sku}>{f.item || f.sku}</option>}{d.items.map((i) => <option key={i.sku} value={i.sku}>{i.name}</option>)}</select></label>
    <label className={label}>Supplier (optional)<select className={input} value={f.vendor ?? ''} onChange={(e) => set({ vendor: e.target.value || undefined })}><option value="">None</option>{f.vendor && !d.vendors.includes(f.vendor) && <option>{f.vendor}</option>}{d.vendors.map((v) => <option key={v}>{v}</option>)}</select></label>
    <label className={label}>Order, job or customer (optional)<input className={input} maxLength={200} value={f.about ?? ''} onChange={(e) => set({ about: e.target.value })} /></label>
    <div className="grid grid-cols-2 gap-3"><label className={label}>How many<input type="number" min="0" step="any" className={input} value={f.qtyText} onChange={(e) => set({ qtyText: e.target.value })} /></label><label className={label}>Rough cost ({homeUnit()})<input type="number" min="0" step="0.01" className={input} value={f.costText} onChange={(e) => set({ costText: e.target.value })} /></label></div>
    <label className={`${label} sm:col-span-2`}>What was done there and then<textarea rows={2} maxLength={2000} className={input} value={f.doneNow ?? ''} onChange={(e) => set({ doneNow: e.target.value })} /></label>
    <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={f.serious} onChange={(e) => set({ serious: e.target.checked })} /> Serious: somebody could have been hurt, or a customer lost</label>
    <div className="flex gap-2"><button className={main}>Save</button><button type="button" onClick={onClose} className={quiet}>Cancel</button></div>
  </form>;
}

function One({ f, d, t, by, act, onBack, onOpen }: { f: Fault; d: Data; t: string; by: string; act: Act; onBack: () => void; onOpen: (id: string) => void }) {
  const [editing, setEditing] = useState(false), [planning, setPlanning] = useState(false);
  const [p, setP] = useState({ why: f.why ?? '', fix: f.fix ?? '', owner: f.ownerId != null ? String(f.ownerId) : '', fixBy: f.fixBy ?? addDays(t, 14) });
  const [done, setDone] = useState({ on: t, lookOn: addDays(t, LOOK_AGAIN) }), [found, setFound] = useState('');
  const staff = d.staff.filter((x) => x.id != null && x.status !== 'Dormant'), people = staff.length, owner = d.staff.find((x) => x.id === f.ownerId)?.name, s = dueState(f, t), rel = others(f, d.faults, t), more = [...new Map([...rel.item, ...rel.vendor].map((x) => [x.id, x])).values()];
  if (editing) return <FaultForm start={{ what: f.what, serious: f.serious, from: f.from, foundOn: f.foundOn, about: f.about, sku: f.sku, item: f.item, vendor: f.vendor, qty: f.qty, cost: f.cost, doneNow: f.doneNow }} d={d} onClose={() => setEditing(false)} onSave={(x) => act(async () => { await changeFault(f.id, x, t); setEditing(false); return 'Saved.'; })} />;
  const early = f.state === 'watching' && !!f.lookOn && t < f.lookOn;
  const look = (worked: boolean) => act(async () => { await lookAgain(f.id, { worked, note: found, by, people }, t); setFound(''); return worked ? 'Closed. It worked.' : 'Open again. The reason you had may not be the real one, or not the only one.'; });
  return <div className="space-y-3">
    <button onClick={onBack} className="inline-flex items-center gap-1 text-xs font-semibold text-slate-300 hover:text-white"><ChevronLeft className="h-4 w-4" /> All faults</button>
    <div className={`${card} space-y-2 text-sm`}>
      <div className="flex flex-wrap items-start justify-between gap-2"><h2 className="text-lg font-bold break-words">{f.what}</h2><span className="text-xs text-slate-300">{STATES[f.state]}{s.text && <span className={`block ${TONE[s.due]}`}>{s.text}</span>}</span></div>
      <p className="text-xs text-slate-400">{[f.number, `found ${ukDate(f.foundOn)}`, FROM[f.from], f.item, f.vendor, f.about, f.qty && `${f.qty} affected`, f.cost != null && `about ${homeMoney(f.cost)}`, f.serious && 'serious', `written down by ${f.by}`].filter(Boolean).join(' · ')}</p>
      {f.doneNow && <p className="whitespace-pre-line text-xs"><b>There and then:</b> {f.doneNow}</p>}
      {f.why && <p className="whitespace-pre-line text-xs"><b>Why it happened:</b> {f.why}</p>}
      {f.fix && <p className="whitespace-pre-line text-xs"><b>To stop it happening again:</b> {f.fix}</p>}
      {f.fix && <p className="text-xs text-slate-400">{owner ? `${owner}, ` : ''}{f.fixedOn ? `done ${ukDate(f.fixedOn)}${f.fixedBy ? ` by ${f.fixedBy}` : ''}` : f.fixBy ? `by ${ukDate(f.fixBy)}` : 'needs a new plan'}</p>}
      {f.looks.length > 0 && <ul className="border-l border-slate-700 pl-3 text-xs">{f.looks.map((x) => <li key={x.id}>{ukDate(x.on)}, {x.by}: {x.worked ? 'it worked' : 'it came back'}{x.note ? `. ${x.note}` : ''}</li>)}</ul>}
      {f.state !== 'closed' && <button onClick={() => setEditing(true)} className={quiet}>Change details</button>}
    </div>

    {(f.state === 'open' || planning) && <form onSubmit={async (e) => { e.preventDefault(); if (await act(async () => { await planFix(f.id, { why: p.why, fix: p.fix, ownerId: p.owner ? Number(p.owner) : undefined, fixBy: p.fixBy }); return 'Plan saved.'; })) setPlanning(false); }} aria-label="Plan" className={`${card} grid gap-3 sm:grid-cols-2`}>
      <h3 className="font-bold sm:col-span-2">Why, and what will stop it</h3>
      <label className={`${label} sm:col-span-2`}>Why it happened<textarea rows={2} maxLength={4000} className={input} value={p.why} onChange={(e) => setP({ ...p, why: e.target.value })} /><span className="block text-slate-400">Keep asking why until you reach something you can change. “They were careless” usually isn’t it.</span></label>
      <label className={`${label} sm:col-span-2`}>What will stop it happening again<textarea rows={2} maxLength={4000} className={input} value={p.fix} onChange={(e) => setP({ ...p, fix: e.target.value })} /></label>
      <label className={label}>Who’s doing it<select className={input} value={p.owner} onChange={(e) => setP({ ...p, owner: e.target.value })}><option value="">Choose…</option>{staff.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
      <label className={label}>Done by<input type="date" className={input} value={p.fixBy} onChange={(e) => setP({ ...p, fixBy: e.target.value })} /></label>
      <div className="flex gap-2"><button className={main}>Save the plan</button>{planning && <button type="button" onClick={() => setPlanning(false)} className={quiet}>Cancel</button>}</div>
    </form>}

    {f.state === 'fixing' && !planning && <form onSubmit={(e) => { e.preventDefault(); void act(async () => { const r = await fixDone(f.id, { on: done.on, lookOn: done.lookOn, by }, t); return `Marked as fixed. Check whether it worked on ${ukDate(r.lookOn)}.`; }); }} aria-label="Fixed" className={`${card} grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto_auto]`}>
      <label className={label}>Day it was done<input type="date" max={t} className={input} value={done.on} onChange={(e) => setDone({ ...done, on: e.target.value })} /></label>
      <label className={label}>Look again on<input type="date" className={input} value={done.lookOn} onChange={(e) => setDone({ ...done, lookOn: e.target.value })} /></label>
      <button className={go}>It’s fixed</button><button type="button" onClick={() => setPlanning(true)} className={quiet}>Change the plan</button>
    </form>}

    {f.state === 'watching' && <div className={`${card} space-y-3`} role="group" aria-label="Did it work"><h3 className="font-bold">Did it work?</h3>
      {!mayLook(f, by, people) ? <p className="text-sm text-amber-300">Somebody other than {f.fixedBy || 'whoever fixed it'} has to check this.</p> : <>
        {early && <p className="text-xs text-slate-400">You chose to look on {ukDate(f.lookOn)}. If it’s come back already, say so now.</p>}
        <label className={label}>What you found<textarea rows={2} maxLength={2000} className={input} value={found} onChange={(e) => setFound(e.target.value)} /></label>
        <div className="flex flex-wrap gap-2"><button disabled={early} onClick={() => look(true)} className={go}>It worked</button><button onClick={() => look(false)} className={quiet}>It’s come back</button></div></>}
    </div>}

    {more.length > 0 && <section aria-label="Others like it" className={card}><h3 className="text-sm font-bold">{[rel.item.length && `${rel.item.length} more about ${f.item || f.sku}`, rel.vendor.length && `${rel.vendor.length} more from ${f.vendor}`].filter(Boolean).join(', ')}, in the last year</h3><ul className="text-xs">{more.slice(0, 10).map((x) => <li key={x.id}><button onClick={() => onOpen(x.id)} className="text-left underline">{ukDate(x.foundOn)}: {x.what}</button>{x.why ? <span className="text-slate-400"> · {x.why}</span> : null}</li>)}</ul></section>}
  </div>;
}

function Suppliers({ d, t }: { d: Data; t: string }) {
  const rows = supplierRecords(d.pos, d.checks, d.faults, t);
  return <div className="space-y-3">
    <p className="text-xs text-slate-400">The last year, from your own orders and checks. There’s no mark out of ten, because with a handful of orders it would look surer than it is. To count towards being on time, an order needs a promised day: add it under Procurement, Live Stock Levels, Goods in.</p>
    {!rows.length ? <p className={`${card} text-sm text-slate-400`}>Nothing to go by yet. Add the day each order was promised for, and check deliveries when they arrive.</p> : <div className="overflow-x-auto rounded-2xl border border-slate-800"><table className="w-full text-left text-sm"><thead className="bg-slate-950 text-xs text-slate-300"><tr><th scope="col" className="p-3">Supplier</th><th scope="col" className="p-3">Late</th><th scope="col" className="p-3">Failed checks</th><th scope="col" className="p-3">Faults</th></tr></thead><tbody className="divide-y divide-slate-800">{rows.map((r) => <tr key={r.vendor}><th scope="row" className="p-3 font-semibold">{r.vendor}</th><td className="p-3">{r.promised ? `${r.late} of ${r.promised} orders${r.promised >= 5 ? ` (${pct(r.late, r.promised)})` : ''}` : 'No promised days'}</td><td className="p-3">{r.checked ? `${r.failed} of ${r.checked} items${r.checked >= 20 ? ` (${pct(r.failed, r.checked)})` : ''}` : 'None checked'}</td><td className="p-3">{r.faults}</td></tr>)}</tbody></table></div>}
  </div>;
}
