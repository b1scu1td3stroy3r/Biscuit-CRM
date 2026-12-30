'use client';

// Management → Commission: what salespeople have earned, a month at a time, for a
// director to agree and hand to payroll. Rules in commission.ts.

import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { Download, Plus, Printer, X } from 'lucide-react';
import { agreeMonth, Books, loadBooks, looseRefunds, markGiven, mayAgree, monthEnd, MonthRow, monthRows, nextMonth, nobodys, Plan, savePlan, saveSplit, Share, sharesOf, statementsOf, undoMonth } from '../packages/storage/src/commission';
import { dayHere, locale } from '../packages/storage/src/country';
import { downloadCsv } from '../packages/storage/src/csv';
import type { EmployeeProfile } from '../packages/storage/src/db';
import { homeMoney, homeUnit } from '../packages/storage/src/homeCurrency';
import { ukDate } from '../packages/storage/src/invoicing';
import { printHtml } from '../lib/printWindow';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
const main = `${btn} bg-amber-500 text-slate-950 hover:bg-amber-400`;
const label = 'block space-y-1 text-xs text-slate-300';
const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
const monthName = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString(locale(), { month: 'long', year: 'numeric', timeZone: 'UTC' });
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const num = (s: string) => (s.trim() ? Number(s) : undefined);
const cash = (n: number) => (n < 0 ? `-${homeMoney(-n)}` : homeMoney(n));
type Act = (f: () => Promise<string>) => Promise<boolean>;

export default function CommissionDesk({ me }: { me: EmployeeProfile }) {
  const today = dayHere(), [b, setB] = useState<Books | null>(null), [failed, setFailed] = useState(false), [month, setMonth] = useState(nextMonth(today.slice(0, 7), -1));
  const [planning, setPlanning] = useState<Plan | 'new' | null>(null), [splitting, setSplitting] = useState<string | null>(null), [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => { const s = liveQuery(loadBooks).subscribe({ next: setB, error: () => setFailed(true) }); return () => s.unsubscribe(); }, []);
  if (failed) return <p role="alert" className="text-sm text-rose-300">Commission couldn’t be loaded. Reload the page to try again.</p>;
  if (!b) return <p className="text-sm text-slate-400">Loading…</p>;
  const act: Act = async (f) => { setNote(null); try { setNote({ ok: true, text: await f() }); return true; } catch (e) { setNote({ ok: false, text: e instanceof Error ? e.message : String(e) }); return false; } };
  const plans = b.rows.filter((r): r is Plan => r.kind === 'plan'), rows = monthRows(month, b), loose = nobodys(month, b), refunds = plans.length ? looseRefunds(month, b) : [], over = monthEnd(month) < today;
  const name = (id: number) => b.staff.find((s) => s.id === id)?.name ?? 'Someone who’s left', inv = splitting ? b.invoices.find((i) => i.id === splitting) : undefined;
  const csv = () => downloadCsv([['Month', 'Name', 'Sales counted', 'Commission', 'Bonus', 'Brought forward', 'Changed by', 'Why', 'To pay before tax', 'Carried forward', 'Agreed by', 'Given to payroll'], ...rows.filter((r) => r.agreed).map(({ agreed: a }) => [a!.month, a!.employeeName, a!.sales, a!.commission, a!.bonus, a!.carriedIn, a!.adjust, a!.adjustWhy ?? '', a!.pay, a!.carriedOut, a!.agreedBy, a!.givenOn ?? ''])], `Commission_${month}.csv`);

  return <section aria-label="Commission" className="max-w-4xl space-y-4">
    <div className="space-y-1 text-xs text-slate-400"><p>Works out what each person has earned, for you to agree and give to payroll. It doesn’t pay anyone, and the figures are before tax.</p><p className="text-amber-200"><b>Always do this on the same computer.</b> It’s part of people’s pay, so it stays here and in this computer’s backups, and other directors’ computers can’t see it.</p></div>
    {note && <p role={note.ok ? 'status' : 'alert'} className={`text-sm ${note.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{note.text}</p>}
    {planning ? <PlanForm was={planning === 'new' ? null : planning} b={b} me={me} today={today} act={act} onClose={() => setPlanning(null)} />
      : inv ? <SplitForm key={inv.id} inv={inv} b={b} me={me} act={act} onClose={() => setSplitting(null)} />
        : <>
          <div className="flex flex-wrap items-end justify-between gap-2"><label className={label}>Month<input type="month" max={today.slice(0, 7)} className={input} value={month} onChange={(e) => { if (/^\d{4}-\d{2}$/.test(e.target.value)) { setMonth(e.target.value); setNote(null); } }} /></label><span className="flex gap-2">{rows.some((r) => r.agreed) && <button onClick={csv} className={quiet}><Download className="h-4 w-4" /> For payroll (CSV)</button>}<button onClick={() => { setNote(null); setPlanning('new'); }} className={main}><Plus className="h-4 w-4" /> Set somebody’s commission</button></span></div>
          {!plans.length && <p className={`${card} text-sm text-slate-400`}>Nobody’s on commission yet. Set a rate for somebody, and what they’ve earned is worked out from your invoices.</p>}
          {plans.length > 0 && !rows.length && <p className={`${card} text-sm text-slate-400`}>Nobody was on commission in {monthName(month)}.</p>}
          {rows.map((r) => <Person key={`${r.plan.id}${month}`} r={r} b={b} me={me} month={month} today={today} over={over} act={act} onPlan={() => { setNote(null); setPlanning(r.plan); }} onSplit={(id) => { setNote(null); setSplitting(id); }} />)}
          {loose.length > 0 && <section aria-label="Nobody’s credited" className={card}><h3 className="text-sm font-bold">Not credited to anyone</h3><ul className="divide-y divide-slate-800 text-xs">{loose.slice(0, 50).map((l) => <li key={l.invoice.id} className="flex flex-wrap items-center gap-2 py-2"><span className="min-w-0 flex-1 basis-48">{l.invoice.number}, {l.invoice.customerName}: {cash(l.value)}<span className="block text-slate-400">{l.why}</span></span><button aria-label={`Say who sold ${l.invoice.number}`} onClick={() => { setNote(null); setSplitting(l.invoice.id); }} className={quiet}>Say who</button></li>)}</ul></section>}
          {refunds.length > 0 && <p className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-amber-200">Nothing has been taken off for {refunds.map((n) => `${n.creditNoteNumber} (${n.customerName})`).join(', ')}, because {refunds.length === 1 ? 'it doesn’t' : 'they don’t'} say which invoice was refunded. Change the amount by hand if it matters.</p>}
          {plans.some((x) => x.stopped) && <p className="text-xs text-slate-400">Stopped: {plans.filter((x) => x.stopped).map((x, i) => <React.Fragment key={x.id}>{i > 0 && ', '}<button onClick={() => setPlanning(x)} className="underline">{name(x.employeeId)}</button></React.Fragment>)}</p>}
        </>}
  </section>;
}

const terms = (x: Pick<Plan, 'rate' | 'over' | 'overRate' | 'bonusAt' | 'bonus' | 'when' | 'repeats'>) => [`${x.rate}% of ${x.when === 'paid' ? 'what’s been paid' : 'what’s been invoiced'}, before VAT`, x.over && `${x.overRate}% of anything over ${homeMoney(x.over)} in a month`, x.bonusAt && `${homeMoney(x.bonus!)} for reaching ${homeMoney(x.bonusAt)}`, x.repeats ? 'repeat invoices count' : 'repeat invoices don’t count'].filter(Boolean).join('; ');

function printStatement(r: MonthRow, month: string) {
  const a = r.agreed!, line = (t: string, n: number) => (n ? `<tr><td>${t}</td><td class="r">${esc(cash(n))}</td></tr>` : '');
  printHtml(`<!doctype html><html><head><title>Commission ${esc(monthName(month))}</title><style>body{font-family:Arial,sans-serif;padding:24px;color:#111;font-size:13px}table{width:100%;border-collapse:collapse;margin-top:14px}td,th{border-bottom:1px solid #ddd;padding:6px;text-align:left}.r{text-align:right}</style></head><body><h1 style="font-size:20px">Commission for ${esc(monthName(month))}</h1><p>${esc(a.employeeName)}<br>${esc(terms(a.plan))}</p><table><tr><th>Invoice</th><th>Customer</th><th class="r">Share</th><th class="r">Counted</th></tr>${a.lines.map((l) => `<tr><td>${esc(l.number)}</td><td>${esc(l.customer)}</td><td class="r">${l.pct}%</td><td class="r">${esc(cash(l.value))}</td></tr>`).join('')}</table><table><tr><td>Sales counted</td><td class="r">${esc(cash(a.sales))}</td></tr>${line('Commission', a.commission)}${line('Bonus', a.bonus)}${line('Brought forward', a.carriedIn)}${line(`Changed: ${esc(a.adjustWhy || '')}`, a.adjust)}<tr><th>To pay, before tax</th><th class="r">${esc(cash(a.pay))}</th></tr>${line('Carried forward', a.carriedOut)}</table><p>Agreed by ${esc(a.agreedBy)} on ${esc(ukDate(a.agreedAt.slice(0, 10)))}. If anything looks wrong, say so.</p></body></html>`);
}

function Person({ r, b, me, month, today, over, act, onPlan, onSplit }: { r: MonthRow; b: Books; me: EmployeeProfile; month: string; today: string; over: boolean; act: Act; onPlan: () => void; onSplit: (id: string) => void }) {
  const [adjust, setAdjust] = useState(''), [why, setWhy] = useState(''), [changing, setChanging] = useState(false), s = r.sums, name = r.agreed?.employeeName ?? r.person?.name ?? 'Someone who’s left', may = mayAgree(me, r.plan.employeeId, b.staff);
  const n = changing ? Number(adjust) || 0 : 0, latest = r.agreed && statementsOf(b.rows, r.plan.employeeId)[0]?.id === r.agreed.id;
  return <article aria-label={name} className={`${card} space-y-3 text-sm`}>
    <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="font-bold">{name}</h3><p className="text-xs text-slate-400">{terms(r.agreed?.plan ?? r.plan)}</p></div><div className="text-right"><b className="text-lg">{cash(r.agreed ? s.pay : Math.max(0, s.due + n))}</b><span className="block text-xs text-slate-400">{r.agreed ? r.agreed.givenOn ? `Given to payroll ${ukDate(r.agreed.givenOn)}` : `Agreed by ${r.agreed.agreedBy}` : over ? 'Not agreed yet' : 'So far this month'}</span></div></div>
    <p className="text-xs text-slate-300">{cash(s.sales)} of sales: {cash(s.commission)} commission{s.bonus ? `, ${cash(s.bonus)} bonus` : ''}{s.carriedIn ? `, ${cash(s.carriedIn)} brought forward` : ''}{r.agreed?.adjust ? `, ${cash(r.agreed.adjust)} changed by hand (${r.agreed.adjustWhy})` : ''}.{(r.agreed ? s.carriedOut : Math.min(0, s.due + n)) < 0 && <span className="text-amber-300"> {cash(r.agreed ? s.carriedOut : s.due + n)} is carried to next month. Check their contract allows it.</span>}</p>
    <details><summary className="cursor-pointer text-xs font-semibold text-slate-300">{r.lines.length} invoice{r.lines.length === 1 ? '' : 's'}</summary><ul className="divide-y divide-slate-800 text-xs">{r.lines.map((l) => <li key={l.invoiceId} className="flex flex-wrap items-center gap-2 py-1.5"><span className="min-w-0 flex-1 basis-40">{l.number}, {l.customer}{l.pct !== 100 ? ` (${l.pct}%)` : ''}</span><span className={l.value < 0 ? 'text-rose-300' : ''}>{cash(l.value)}</span>{!r.agreed && <button aria-label={`Split ${l.number}`} onClick={() => onSplit(l.invoiceId)} className="underline">Split</button>}</li>)}</ul></details>
    {r.agreed ? <div className="flex flex-wrap gap-2"><button onClick={() => printStatement(r, month)} className={quiet}><Printer className="h-4 w-4" /> Print their copy</button>{!r.agreed.givenOn && <button onClick={() => act(async () => { await markGiven(me, r.agreed!.id, today); return `${name}’s is marked as given to payroll.`; })} className={main}>I’ve given it to payroll</button>}{latest && !r.agreed.givenOn && <button onClick={() => act(async () => { await undoMonth(me, r.agreed!.id); return `${name}’s ${monthName(month)} is open again.`; })} className={quiet}>Undo</button>}</div>
      : r.first ? <p className="text-xs text-amber-300">Agree {monthName(r.first)} first. Until then, this includes sales from before.</p>
        : !may ? <p className="text-xs text-amber-300">Another director has to agree yours.</p>
          : <div className="space-y-2">{changing && <div className="grid gap-2 sm:grid-cols-[10rem_1fr]"><label className={label}>Add or take off ({homeUnit()})<input type="number" step="0.01" className={input} value={adjust} onChange={(e) => setAdjust(e.target.value)} /></label><label className={label}>Why<input className={input} maxLength={300} value={why} onChange={(e) => setWhy(e.target.value)} /></label></div>}
            <div className="flex flex-wrap gap-2"><button disabled={!over} title={over ? '' : 'The month isn’t over yet'} onClick={() => act(async () => { const a = await agreeMonth(me, r.plan.employeeId, month, today, s.due, n, why); return `Agreed: ${cash(a.pay)} for ${name}, before tax.`; })} className={main}>Agree {monthName(month)}</button><button onClick={() => { setChanging(!changing); setAdjust(''); setWhy(''); }} className={quiet}>{changing ? 'Leave it as it is' : 'Change the amount'}</button><button onClick={onPlan} className={quiet}>Change their rate</button></div></div>}
  </article>;
}

function PlanForm({ was, b, me, today, act, onClose }: { was: Plan | null; b: Books; me: EmployeeProfile; today: string; act: Act; onClose: () => void }) {
  const t = (n?: number) => (n != null ? String(n) : ''), taken = new Set(b.rows.flatMap((r) => (r.kind === 'plan' ? [r.employeeId] : [])));
  const [f, setF] = useState({ who: was ? String(was.employeeId) : '', rate: t(was?.rate), over: t(was?.over), overRate: t(was?.overRate), bonusAt: t(was?.bonusAt), bonus: t(was?.bonus), when: was?.when ?? ('paid' as Plan['when']), repeats: was?.repeats ?? false, since: was?.since ?? `${today.slice(0, 7)}-01`, stopped: !!was?.stopped });
  const set = (x: Partial<typeof f>) => setF((y) => ({ ...y, ...x })), people = b.staff.filter((s) => s.id != null && s.status !== 'Dormant' && !taken.has(s.id) && mayAgree(me, s.id, b.staff));
  const n = (k: 'rate' | 'over' | 'overRate' | 'bonusAt' | 'bonus', name: string) => <label className={label}>{name}<input type="number" min="0" step="0.01" className={input} value={f[k]} onChange={(e) => set({ [k]: e.target.value })} /></label>;
  return <form onSubmit={async (e) => { e.preventDefault(); if (await act(async () => { await savePlan(me, { employeeId: Number(f.who), rate: num(f.rate) ?? 0, over: num(f.over), overRate: num(f.overRate), bonusAt: num(f.bonusAt), bonus: num(f.bonus), when: f.when, repeats: f.repeats, since: f.since, stopped: f.stopped || undefined }); return 'Saved. It applies to every month that hasn’t been agreed.'; })) onClose(); }} aria-label="Commission plan" className={`${card} grid gap-3 sm:grid-cols-2`}>
    <h3 className="font-bold sm:col-span-2">{was ? `Commission for ${b.staff.find((s) => s.id === was.employeeId)?.name ?? 'someone who’s left'}` : 'Set somebody’s commission'}</h3>
    {!was && <label className={label}>Who<select required className={input} value={f.who} onChange={(e) => set({ who: e.target.value })}><option value="">Choose…</option>{people.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
    {n('rate', 'Per cent of their sales, before VAT')}
    <label className={label}>When it’s earned<select className={input} value={f.when} onChange={(e) => set({ when: e.target.value as Plan['when'] })}><option value="paid">When the customer pays</option><option value="invoiced">When they’re invoiced</option></select></label>
    <label className={label}>Counts from<input type="date" required className={input} value={f.since} onChange={(e) => set({ since: e.target.value })} /></label>
    {n('over', `Better rate over, in a month (${homeUnit()})`)}{n('overRate', 'Per cent of whatever’s over that')}{n('bonusAt', `Bonus for reaching (${homeUnit()})`)}{n('bonus', `The bonus (${homeUnit()})`)}
    <label className="flex items-center gap-2 text-xs text-slate-300 sm:col-span-2"><input type="checkbox" checked={f.repeats} onChange={(e) => set({ repeats: e.target.checked })} /> Repeat invoices count every time, not only new sales</label>
    {was && <label className="flex items-center gap-2 text-xs text-slate-300 sm:col-span-2"><input type="checkbox" checked={f.stopped} onChange={(e) => set({ stopped: e.target.checked })} /> They’re not on commission any more. Agree what they’re owed first</label>}
    <p className="text-xs text-slate-400 sm:col-span-2">Match what’s in their contract. Biscuit CRM can’t check it.</p>
    <div className="flex gap-2"><button className={main}>Save</button><button type="button" onClick={onClose} className={quiet}>Cancel</button></div>
  </form>;
}

function SplitForm({ inv, b, me, act, onClose }: { inv: Books['invoices'][number]; b: Books; me: EmployeeProfile; act: Act; onClose: () => void }) {
  const now = sharesOf(inv, b), [rows, setRows] = useState<{ who: string; pct: string }[]>(now.shares.length ? now.shares.map((s) => ({ who: String(s.employeeId), pct: String(s.pct) })) : [{ who: '', pct: '100' }]);
  const set = (i: number, x: Partial<{ who: string; pct: string }>) => setRows(rows.map((r, n) => (n === i ? { ...r, ...x } : r))), staff = b.staff.filter((s) => s.id != null && (s.status !== 'Dormant' || rows.some((r) => r.who === String(s.id))));
  const save = (shares: Share[], text: string) => act(async () => { await saveSplit(me, inv.id, shares); return text; }).then((ok) => { if (ok) onClose(); });
  return <form onSubmit={(e) => { e.preventDefault(); void save(rows.map((r) => ({ employeeId: Number(r.who), pct: Number(r.pct) })), `${inv.number} is split. If part of it’s been agreed already, the difference goes in the next month.`); }} aria-label="Who sold it" className={`${card} space-y-3`}>
    <h3 className="font-bold">Who sold {inv.number}, {inv.customerName}?</h3>
    {rows.map((r, i) => <div key={i} className="grid grid-cols-[1fr_6rem_auto] items-end gap-2"><label className={label}>Person {i + 1}<select required className={input} value={r.who} onChange={(e) => set(i, { who: e.target.value })}><option value="">Choose…</option>{staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label><label className={label}>Per cent<input type="number" min="0" max="100" step="0.01" required className={input} value={r.pct} onChange={(e) => set(i, { pct: e.target.value })} /></label><button type="button" aria-label={`Take out person ${i + 1}`} disabled={rows.length === 1} onClick={() => setRows(rows.filter((_, n) => n !== i))} className={quiet}><X className="h-4 w-4" /></button></div>)}
    <div className="flex flex-wrap gap-2"><button className={main}>Save</button><button type="button" onClick={() => setRows([...rows, { who: '', pct: '' }])} className={quiet}><Plus className="h-4 w-4" /> Somebody else</button>{now.how === 'split' && <button type="button" onClick={() => void save([], 'Back to whoever looks after the customer.')} className={quiet}>Take the split away</button>}<button type="button" onClick={onClose} className={quiet}>Cancel</button></div>
  </form>;
}
