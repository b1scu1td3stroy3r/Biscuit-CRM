'use client';

// What a whole project has cost, against its price (projectCosts.ts). Tick the
// invoices, jobs, bills, expenses and time that belong to it.

import { needsBooks } from './InMoney';
import { useCosts } from './useCosts';
import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { ChevronLeft, CircleAlert, Download, Plus, Trash2 } from 'lucide-react';
import { dayHere, locale } from '../packages/storage/src/country';
import { downloadCsv } from '../packages/storage/src/csv';
import { Contact, db } from '../packages/storage/src/db';
import { home, homeUnit } from '../packages/storage/src/homeCurrency';
import { ukDate } from '../packages/storage/src/invoicing';
import { addCost, deleteProject, finishProject, inProject, Item, itemsOf, NewProject, PART_LABEL, PartKind, ProjectCost, projectRows, projectSums, ProjectSums, Records, removeCost, saveProject, setParts, whoseParts } from '../packages/storage/src/projectCosts';

const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home() });
const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-purple-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const main = `${btn} bg-purple-600 text-white hover:bg-purple-500`, quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
const label = 'block space-y-1 text-xs text-slate-300';
const card = 'rounded-xl border border-slate-800 bg-slate-900/60 p-4';
const KINDS = Object.keys(PART_LABEL) as PartKind[];
const AT_ONCE = 50;
type Data = Records & { projects: ProjectCost[]; contacts: Contact[] };
const said = (e: unknown) => (e instanceof Error ? e.message : 'That couldn’t be saved. Try again.');
const nameOf = (c: Contact) => c.company || c.name;

function ProjectCosts() {
  const [d, setD] = useState<Data | null>(null), [open, setOpen] = useState<string | null>(null), [form, setForm] = useState<string | null>(null), [done, setDone] = useState(false), [failed, setFailed] = useState(false);
  const costs = useCosts();
  useEffect(() => {
    const s = liveQuery(async (): Promise<Data> => {
      const [projects, contacts, invoices, credits, jobs, bills, claims, time] = await Promise.all([db.projectCosts.toArray(), db.contacts.toArray(), db.invoices.toArray(), db.table('creditNotes').toArray(), db.jobs.toArray(), db.table('financialTransactions').toArray(), db.expenseClaims.toArray(), db.timeEntries.toArray()]);
      return { projects, contacts, invoices, credits, jobs, bills, claims, time };
    }).subscribe({ next: setD, error: () => setFailed(true) });
    return () => s.unsubscribe();
  }, []);
  const list = useMemo(() => (d ? d.projects.map((x) => ({ x, s: projectSums(x, d, d.projects, gbp) })).sort((a, b) => Number(b.s.over) - Number(a.s.over) || b.x.createdAt.localeCompare(a.x.createdAt)) : []), [d]);
  if (costs.hidden) return <p role="note" className={`${card} text-sm text-slate-200`}>What things cost is kept to a group of people. {costs.say}</p>;
  if (failed) return <p role="alert" className="text-sm text-rose-300">Project costs couldn’t be opened. Reload the page to try again.</p>;
  if (!d) return <p className="text-sm text-slate-400">Adding it up…</p>;
  const one = list.find((r) => r.x.id === open);
  if (one) return <One key={one.x.id} x={one.x} s={one.s} d={d} onBack={() => setOpen(null)} />;
  const show = list.filter((r) => !!r.x.finished === done);
  return (
    <section aria-label="Project costs" className="space-y-4 text-slate-100">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-bold">Project costs</h3>
          <p className="max-w-2xl text-xs text-slate-400">What a whole project has cost, against its price. Add the invoices, jobs, bills, expenses and time that belong to it. Everything’s before tax, and nothing here changes your books.</p>
        </div>
        <div className="flex gap-2">
          {list.length > 0 && <button className={quiet} onClick={() => downloadCsv(projectRows(show), 'project-costs.csv')}><Download className="h-3.5 w-3.5" /> Spreadsheet</button>}
          {form === null && <button className={main} onClick={() => setForm('new')}><Plus className="h-3.5 w-3.5" /> Add a project</button>}
        </div>
      </div>
      {form !== null && <Form contacts={d.contacts} onClose={(id) => { setForm(null); if (id) setOpen(id); }} />}
      {list.some((r) => r.x.finished) && <div className="flex gap-2">{[false, true].map((f) => <button key={String(f)} aria-pressed={done === f} onClick={() => setDone(f)} className={done === f ? `${btn} bg-slate-200 text-slate-950` : quiet}>{f ? 'Finished' : 'Going on'} ({list.filter((r) => !!r.x.finished === f).length})</button>)}</div>}
      {!show.length ? form === null && <p className={`${card} text-sm text-slate-400`}>{list.length ? 'None here.' : 'No projects yet. Add one to see whether it’s making money.'}</p> : (
        <ul className="space-y-2">
          {show.map(({ x, s }) => (
            <li key={x.id}><button onClick={() => setOpen(x.id)} className={`${card} grid w-full gap-3 text-left hover:border-slate-600 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)]`}>
              <span className="min-w-0"><span className="block text-sm font-bold [overflow-wrap:anywhere]">{x.name}</span><span className="block text-xs text-slate-400 [overflow-wrap:anywhere]">{x.customerName || 'No customer chosen'}</span>{s.say[0] && <Warn>{s.say[0]}</Warn>}</span>
              <Figure name={x.price != null ? 'Price' : 'Invoiced'} n={s.worth} /><Figure name="Cost so far" n={s.total} /><Figure name="Left" n={s.left} tone={s.left < 0 ? 'text-rose-300' : 'text-emerald-300'} note={s.margin !== undefined ? `${s.margin}% of ${x.price != null ? 'the price' : 'what’s invoiced'}` : undefined} />
            </button></li>
          ))}
        </ul>
      )}
    </section>
  );
}

const Figure = ({ name, n, tone = 'text-slate-100', note }: { name: string; n: number; tone?: string; note?: string }) => <span className="block text-xs text-slate-400"><span className="block">{name}</span><b className={`block text-base tabular-nums ${tone}`}>{gbp(n)}</b>{note && <span className="block">{note}</span>}</span>;
const Warn = ({ children }: { children: React.ReactNode }) => <span className="mt-1 flex items-start gap-1.5 text-xs font-semibold text-amber-300"><CircleAlert aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" /><span>{children}</span></span>;

function Form({ x, contacts, onClose }: { x?: ProjectCost; contacts: Contact[]; onClose: (id?: string) => void }) {
  const text = (n?: number) => (n == null ? '' : String(n));
  const [f, setF] = useState({ name: x?.name ?? '', contactId: text(x?.contactId), price: text(x?.price), expected: text(x?.expected), rate: text(x?.rate) }), [problem, setProblem] = useState(''), [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = (s: string) => (s.trim() === '' ? undefined : Number(s)), c = contacts.find((k) => String(k.id) === f.contactId);
    const next: NewProject = { name: f.name, contactId: c?.id, customerName: c ? nameOf(c) : undefined, price: n(f.price), expected: n(f.expected), rate: n(f.rate) };
    setBusy(true);
    try { const row = await saveProject(next, x?.id); onClose(row.id); } catch (err) { setProblem(said(err)); setBusy(false); }
  };
  return (
    <form onSubmit={save} aria-label={x ? 'Change the project' : 'New project'} className={`${card} grid items-start gap-3 sm:grid-cols-2`}>
      <label className={label}>What’s the project?<input className={input} maxLength={100} value={f.name} onChange={set('name')} /></label>
      <label className={label}>Customer<select className={input} value={f.contactId} onChange={set('contactId')}><option value="">None chosen</option>{[...contacts].sort((a, b) => nameOf(a).localeCompare(nameOf(b))).map((c) => <option key={c.id} value={c.id}>{nameOf(c)}</option>)}</select></label>
      <label className={label}>Agreed price, before tax ({homeUnit()})<input type="number" min="0" step="0.01" className={input} value={f.price} onChange={set('price')} /><span className="block text-slate-400">Leave it empty if you charge by the hour.</span></label>
      <label className={label}>What you expect it to cost in all ({homeUnit()})<input type="number" min="0" step="0.01" className={input} value={f.expected} onChange={set('expected')} /><span className="block text-slate-400">You don’t have to. With it, you’re told before it goes over.</span></label>
      <label className={label}>What an hour of work costs you ({homeUnit()})<input type="number" min="0" step="0.01" className={input} value={f.rate} onChange={set('rate')} /><span className="block text-slate-400">Pay, plus what you pay on top of it. One figure for everybody on the project.</span></label>
      <div className="space-y-2 sm:col-span-2">{problem && <p role="alert" className="text-xs text-rose-300">{problem}</p>}<div className="flex gap-2"><button className={main} disabled={busy}>Save</button><button type="button" className={quiet} onClick={() => onClose()}>Cancel</button></div></div>
    </form>
  );
}

function One({ x, s, d, onBack }: { x: ProjectCost; s: ProjectSums; d: Data; onBack: () => void }) {
  const [editing, setEditing] = useState(false), [kind, setKind] = useState<PartKind>('invoice'), [find, setFind] = useState(''), [everyone, setEveryone] = useState(false), [problem, setProblem] = useState(''), [sure, setSure] = useState(false);
  const [other, setOther] = useState({ what: '', amount: '', on: dayHere() });
  const whose = useMemo(() => whoseParts(d.projects), [d.projects]), all = useMemo(() => itemsOf(d, x.rate), [d, x.rate]);
  const act = async (f: () => Promise<unknown>) => { setProblem(''); try { await f(); return true; } catch (e) { setProblem(said(e)); return false; } };
  const mine = (i: Item) => s.items.some((k) => k.kind === i.kind && k.id === i.id), ticked = (i: Item) => inProject(whose, i)?.id === x.id;
  const byCustomer = kind === 'invoice' || kind === 'job' || kind === 'time', narrow = byCustomer && x.contactId != null && !everyone, q = find.trim().toLowerCase();
  const here = all.filter((i) => i.kind === kind && (mine(i) || ((!narrow || i.contactId === x.contactId) && (!q || i.label.toLowerCase().includes(q)))));
  const free = here.filter((i) => !mine(i) && !inProject(whose, i)), shown = [...here.slice(0, AT_ONCE), ...here.slice(AT_ONCE).filter(mine)]; // Ticking one doesn't move it.
  const addOther = async (e: React.FormEvent) => { e.preventDefault(); if (await act(() => addCost(x.id, { what: other.what, amount: Number(other.amount), on: other.on }))) setOther({ what: '', amount: '', on: dayHere() }); };
  const rows: [string, number][] = ([['Jobs', s.cost.job], ['Suppliers’ bills', s.cost.bill], ['Expenses', s.cost.expense], ['Time', s.cost.time], ['Other costs', s.cost.other]] as [string, number][]).filter(([, n]) => n !== 0);
  return (
    <section aria-label={x.name} className="space-y-4 text-slate-100">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0"><button onClick={onBack} className="mb-1 inline-flex items-center gap-1 text-xs text-slate-400 hover:text-white"><ChevronLeft className="h-3.5 w-3.5" /> All project costs</button><h3 className="text-base font-bold [overflow-wrap:anywhere]">{x.name}</h3><p className="text-xs text-slate-400">{[x.customerName, x.finished && `finished ${ukDate(x.finished)}`].filter(Boolean).join(', ')}</p></div>
        <div className="flex flex-wrap gap-2">
          <button className={quiet} onClick={() => setEditing(!editing)}>Change</button>
          <button className={quiet} onClick={() => act(() => finishProject(x.id, x.finished ? undefined : dayHere()))}>{x.finished ? 'It’s going on again' : 'It’s finished'}</button>
          <button className={quiet} aria-label="Delete this project" onClick={() => setSure(true)}><Trash2 className="h-3.5 w-3.5" /></button>
        </div>
      </div>
      {sure && <div className={`${card} space-y-2 text-sm`}><p>Delete {x.name}? What’s in it stays where it is, in your invoices, bills and jobs. {x.other.length > 0 && 'The other costs you typed in go with it.'}</p><div className="flex gap-2"><button className={`${btn} bg-rose-600 text-white`} onClick={async () => { if (await act(() => deleteProject(x.id))) onBack(); }}>Delete it</button><button className={quiet} onClick={() => setSure(false)}>Keep it</button></div></div>}
      {editing && <Form x={x} contacts={d.contacts} onClose={() => setEditing(false)} />}
      {problem && <p role="alert" className="text-sm text-rose-300">{problem}</p>}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className={card}><Figure name={x.price != null ? 'Price' : 'Invoiced so far'} n={s.worth} note={x.price != null ? `${gbp(s.invoiced)} invoiced, ${gbp(s.toInvoice ?? 0)} to go` : 'No agreed price'} /></div>
        <div className={card}><Figure name="Cost so far" n={s.total} note={x.expected ? `You expected ${gbp(x.expected)} in all` : undefined} /></div>
        <div className={card}><Figure name="Left so far" n={s.left} tone={s.left < 0 ? 'text-rose-300' : 'text-emerald-300'} note={s.margin !== undefined ? `${s.margin}% of ${x.price != null ? 'the price' : 'what’s invoiced'}` : undefined} /></div>
        {s.likely !== undefined && <div className={card}><Figure name="Left at the end, if it costs what you expected" n={s.likely} tone={s.likely < 0 ? 'text-rose-300' : 'text-slate-100'} /></div>}
      </div>
      {s.say.map((t) => <Warn key={t}>{t}</Warn>)}
      {s.missing.length > 0 && <div role="note" className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-100"><p className="font-bold">Some costs are missing, so less is left than it says.</p><ul className="mt-1 list-inside list-disc">{s.missing.map((m) => <li key={m}>{m}</li>)}</ul></div>}
      {rows.length > 0 && <dl aria-label="What it’s cost" className={`${card} space-y-1 text-sm`}>{rows.map(([n, v]) => <div key={n} className="flex justify-between gap-3"><dt className="text-slate-300">{n}</dt><dd className="tabular-nums">{gbp(v)}</dd></div>)}</dl>}

      <div className={`${card} space-y-3`}>
        <h4 className="text-sm font-bold">What belongs to it</h4>
        <div className="flex flex-wrap gap-2">{KINDS.map((k) => { const n = s.items.filter((i) => i.kind === k).length; return <button key={k} aria-pressed={kind === k} onClick={() => { setKind(k); setFind(''); }} className={kind === k ? `${btn} bg-slate-200 text-slate-950` : quiet}>{PART_LABEL[k]}{n ? ` (${n})` : ''}</button>; })}</div>
        <div className="flex flex-wrap items-center gap-3"><input aria-label={`Find in ${PART_LABEL[kind].toLowerCase()}`} placeholder="Find" className={`${input} max-w-xs`} value={find} onChange={(e) => setFind(e.target.value)} />{byCustomer && x.contactId != null && <label className="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked={everyone} onChange={(e) => setEveryone(e.target.checked)} /> Show every customer’s</label>}{free.length > 1 && (narrow || q) && <button className={quiet} onClick={() => act(() => setParts(x.id, kind, free.map((i) => i.id), true))}>Add all {free.length}</button>}</div>
        {!shown.length ? <p className="text-xs text-slate-400">{q ? 'Nothing matches.' : narrow ? `None for ${x.customerName} yet.` : 'None yet.'}</p> : (
          <ul className="divide-y divide-slate-800 text-xs">
            {shown.map((i) => {
              const at = inProject(whose, i), elsewhere = at && at.id !== x.id, came = mine(i) && !ticked(i);
              return <li key={i.id}><label className="flex items-start gap-3 py-2"><input type="checkbox" className="mt-0.5" checked={mine(i)} disabled={!!elsewhere || came} onChange={(e) => act(() => setParts(x.id, kind, [i.id], e.target.checked))} /><span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{i.date ? `${ukDate(i.date)} · ` : ''}{i.label}{elsewhere && <span className="block text-slate-400">In {at.name}</span>}{came && <span className="block text-slate-400">Came with its job</span>}{i.draft && <span className="block text-slate-400">Not sent yet, so it isn’t counted</span>}{i.missing && <span className="block text-amber-300">Missing: {i.missing}</span>}</span><span className="tabular-nums">{gbp(i.amount)}</span></label></li>;
            })}
          </ul>
        )}
        {here.length > shown.length && <p className="text-xs text-slate-400">Showing {shown.length} of {here.length}. Type in Find to see others.</p>}
        <p className="text-xs text-slate-400">Don’t add the same cost twice: a bill for materials that are already on a job, or time that’s already in a job’s hours. Pay from Payroll isn’t here, because time covers it.</p>
      </div>

      <div className={`${card} space-y-3`}>
        <h4 className="text-sm font-bold">Other costs</h4>
        <p className="text-xs text-slate-400">Anything that isn’t in Biscuit CRM, such as stock you already had. It only counts here, not in your books.</p>
        {x.other.length > 0 && <ul className="divide-y divide-slate-800 text-xs">{x.other.map((o) => <li key={o.id} className="flex items-center justify-between gap-3 py-2"><span className="[overflow-wrap:anywhere]">{ukDate(o.on)} · {o.what}</span><span className="flex items-center gap-3 tabular-nums">{gbp(o.amount)}<button aria-label={`Remove ${o.what}`} onClick={() => act(() => removeCost(x.id, o.id))} className="text-slate-400 hover:text-white"><Trash2 className="h-3.5 w-3.5" /></button></span></li>)}</ul>}
        <form onSubmit={addOther} className="grid items-end gap-3 sm:grid-cols-4"><label className={`${label} sm:col-span-2`}>What for<input className={input} maxLength={100} value={other.what} onChange={(e) => setOther({ ...other, what: e.target.value })} /></label><label className={label}>Amount, before tax ({homeUnit()})<input type="number" step="0.01" className={input} value={other.amount} onChange={(e) => setOther({ ...other, amount: e.target.value })} /></label><label className={label}>When<input type="date" className={input} value={other.on} onChange={(e) => setOther({ ...other, on: e.target.value })} /></label><button className={`${main} sm:justify-self-start`}>Add the cost</button></form>
      </div>
    </section>
  );
}

export default needsBooks(ProjectCosts, 'What projects cost comes from the bills.');
