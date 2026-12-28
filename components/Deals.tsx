'use client';

// The business's own pipelines on screen: choosing one, its board, a deal's
// details, the deals on a customer's panel, and the set-up. Rules in deals.ts.

import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { ArrowDown, ArrowUp, CalendarClock, ChevronLeft, ChevronRight, Plus, Trash2, X } from 'lucide-react';
import { locale, taxWord } from '../packages/storage/src/country';
import { loadStructure } from '../packages/storage/src/approvals';
import { LOST_WHY, LostWhy } from '../packages/storage/src/competitors';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { cleanContract, Contract } from '../packages/storage/src/contracts';
import { Contact, db } from '../packages/storage/src/db';
import { boardOf, canSee, comingUp, daysSince, Deal, DealInput, renewalWorth } from '../packages/storage/src/deals';
import { addDeal, deleteDeal, editDeal, listDeals, loseDeal, moveDeal, reopenDeal, winDeal } from '../packages/storage/src/dealStore';
import { ukDate } from '../packages/storage/src/invoicing';
import { MAX_PIPELINES, MAX_STAGES, Pipeline, TEMPLATES } from '../packages/storage/src/pipelines';
import { outOf } from '../packages/storage/src/winLoss';
import { home, homeUnit } from '../packages/storage/src/homeCurrency';

const field = 'bg-slate-950 border border-slate-700 rounded-md px-2 py-1.5 text-xs text-slate-100';
const btn = 'inline-flex items-center justify-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold disabled:opacity-40';
const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home(), maximumFractionDigits: n % 1 ? 2 : 0 });
const said = (e: unknown) => (e instanceof Error ? e.message : String(e));
const nameOf = (c?: Contact) => (c ? c.company || c.name : 'A customer who isn’t on your list');
const todayIs = () => new Date().toLocaleDateString('sv-SE');

interface World { pipelines: Pipeline[]; deals: Deal[] }
function useWorld(): World | null {
  const [w, setW] = useState<World | null>(null);
  useEffect(() => { const s = liveQuery(async () => ({ pipelines: (await loadStructure()).pipelines ?? [], deals: await listDeals() })).subscribe({ next: setW, error: () => setW({ pipelines: [], deals: [] }) }); return () => s.unsubscribe(); }, []);
  return w;
}
function usePeople(): string[] {
  const [people, setPeople] = useState<string[]>([]);
  useEffect(() => { db.employees.toArray().then((all) => setPeople(all.filter((p) => p.status !== 'Dormant').map((p) => p.name).sort())).catch(() => {}); }, []);
  return people;
}

/** Above the board: which pipeline to look at. Nothing at all until the business adds one. */
export function Pipelines({ contacts, me, all, contracts, onOpenContact, onChoose }: { contacts: Contact[]; /** The ones this person can see. */ me: string; all: boolean; contracts: boolean; onOpenContact: (c: Contact) => void; onChoose: (own: boolean) => void }) {
  const w = useWorld();
  const [id, setId] = useState('');
  const p = w?.pipelines.find((x) => x.id === id);
  // Back to the main board if this one's removed, or the screen is left.
  useEffect(() => { onChoose(!!p); return () => onChoose(false); }, [!!p]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!w?.pipelines.length) return null;
  return (
    <>
      <div role="group" aria-label="Pipeline" className="mb-3 flex flex-wrap gap-1.5">
        {[{ id: '', name: 'Customers' }, ...w.pipelines].map((x) => <button key={x.id} aria-pressed={(p?.id ?? '') === x.id} onClick={() => setId(x.id)} className={`${btn} border ${(p?.id ?? '') === x.id ? 'border-amber-500/50 bg-amber-500 text-slate-950' : 'border-slate-700 bg-slate-900 text-slate-300 hover:text-white'}`}>{x.name}</button>)}
      </div>
      {p && <DealBoard key={p.id} pipeline={p} w={w} contacts={contacts} me={me} all={all} contracts={contracts} onOpenContact={onOpenContact} />}
    </>
  );
}

function DealBoard({ pipeline: p, w, contacts, me, all, contracts, onOpenContact }: { pipeline: Pipeline; w: World; contacts: Contact[]; me: string; all: boolean; contracts: boolean; onOpenContact: (c: Contact) => void }) {
  const [mine, setMine] = useState(false), [closed, setClosed] = useState(false), [open, setOpen] = useState<Deal | null>(null), [adding, setAdding] = useState<Partial<DealInput> | null>(null), [error, setError] = useState('');
  const byId = useMemo(() => new Map(contacts.filter((c) => c.id != null && !c.isDeleted).map((c) => [c.id!, c])), [contacts]);
  const today = todayIs(), ids = useMemo(() => new Set(byId.keys()), [byId]);
  const seen = w.deals.filter((d) => canSee(d, ids, me, all)), deals = mine ? seen.filter((d) => d.owner === me) : seen, v = boardOf(p, deals, today);
  const settled = deals.filter((d) => d.pipelineId === p.id && d.state !== 'open').sort((a, b) => (b.closedOn ?? '').localeCompare(a.closedOn ?? '')).slice(0, 50);
  const act = async (f: () => Promise<unknown>) => { setError(''); try { await f(); } catch (e) { setError(said(e)); } };
  return (
    <section aria-label={p.name} className="mb-8 space-y-3">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border border-slate-800 bg-slate-900/60 p-3 text-xs text-slate-300">
        <span><b className="text-white">{v.count}</b> open, worth <b className="text-white">{gbp(v.total)}</b></span>
        <span title="Each deal’s value, times the chance you’ve set for its stage">Likely to bring in <b className="text-white">{gbp(v.likely)}</b></span>
        {v.late > 0 && <span className="text-amber-200">{v.late} past {v.late === 1 ? 'its' : 'their'} date</span>}
        <span>Won in the last year: <b className="text-white">{outOf(v.won, v.lost)}</b>{v.won > 0 && `, ${gbp(v.wonValue)}`}</span>
        <span className="ml-auto flex flex-wrap items-center gap-3"><label className="flex items-center gap-1.5"><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Only mine</label><button onClick={() => setAdding({})} className={`${btn} bg-amber-500 text-slate-950`}><Plus className="h-3.5 w-3.5" /> Add a deal</button></span>
      </div>
      {contracts && <Renewals pipeline={p} deals={w.deals} contacts={byId} onAdd={setAdding} />}
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
      <div className="grid gap-3 md:auto-cols-[minmax(13rem,1fr)] md:grid-flow-col md:overflow-x-auto">
        {v.columns.map((col) => (
          <section key={col.stage?.id ?? 'none'} aria-label={col.stage?.name ?? 'No stage'} className="rounded-xl border border-slate-800 bg-slate-900/40 p-2.5">
            <h3 className="mb-2.5 flex items-start justify-between gap-2 border-b border-slate-800 pb-2 text-xs font-semibold text-slate-100"><span className="min-w-0 break-words">{col.stage?.name ?? 'Their stage was removed'}</span><span className="shrink-0 text-right font-normal text-slate-400">{col.deals.length}{col.total > 0 && <span className="block">{gbp(col.total)}</span>}</span></h3>
            <ul className="space-y-2">
              {col.deals.map((d) => { const n = p.stages.findIndex((s) => s.id === d.stageId), late = !!d.expected && d.expected < today; return (
                <li key={d.id} className="space-y-1.5 rounded-lg border border-slate-800 bg-slate-950/70 p-2.5 text-xs">
                  <button onClick={() => setOpen(d)} className="block w-full text-left"><b className="block break-words text-white hover:underline">{d.title}</b><span className="block break-words text-slate-300">{nameOf(byId.get(d.contactId ?? -1))}</span></button>
                  <p className="text-slate-300">{gbp(d.value)}{d.owner && <span className="text-slate-400"> · {d.owner}</span>}</p>
                  {d.expected && <p className={late ? 'font-semibold text-amber-200' : 'text-slate-400'}>{late ? 'Was due' : 'Due'} {ukDate(d.expected)}</p>}
                  {d.next && <p className="line-clamp-2 break-words text-slate-400">Next: {d.next}</p>}
                  <div className="flex items-center gap-1"><button aria-label={`Move ${d.title} back`} disabled={n <= 0} onClick={() => act(() => moveDeal(d.id, p.stages[n - 1].id, me, d.updatedAt))} className="rounded-md border border-slate-700 p-1 text-slate-300 disabled:opacity-30"><ChevronLeft className="h-3.5 w-3.5" /></button><button aria-label={`Move ${d.title} on`} disabled={n >= p.stages.length - 1} onClick={() => act(() => moveDeal(d.id, p.stages[n + 1].id, me, d.updatedAt))} className="rounded-md border border-slate-700 p-1 text-slate-300 disabled:opacity-30"><ChevronRight className="h-3.5 w-3.5" /></button><span className="ml-auto text-[11px] text-slate-400">{((x) => (x ? `${x} day${x === 1 ? '' : 's'} here` : 'Since today'))(daysSince(d.stageAt, today))}</span></div>
                </li>); })}
              {!col.deals.length && <li className="py-3 text-center text-[11px] text-slate-500">Nothing here</li>}
            </ul>
          </section>
        ))}
      </div>
      {settled.length > 0 && <div className="text-xs"><button aria-expanded={closed} onClick={() => setClosed((x) => !x)} className="text-slate-300 underline">{closed ? 'Hide' : 'Show'} won and lost</button>
        {closed && <ul className="mt-2 divide-y divide-slate-800 rounded-xl border border-slate-800">{settled.map((d) => <li key={d.id}><button onClick={() => setOpen(d)} className="flex w-full flex-wrap justify-between gap-2 px-3 py-2 text-left hover:bg-slate-900"><span className="min-w-0 break-words text-slate-200">{d.title}, {nameOf(byId.get(d.contactId ?? -1))}</span><span className={d.state === 'won' ? 'text-emerald-300' : 'text-slate-400'}>{d.state === 'won' ? 'Won' : `Lost${d.lostWhy ? `: ${LOST_WHY[d.lostWhy].toLowerCase()}` : ''}`}, {gbp(d.value)}{d.closedOn && `, ${ukDate(d.closedOn)}`}</span></button></li>)}</ul>}</div>}
      {(open || adding) && <DealForm key={open?.id ?? 'new'} deal={open} start={{ pipelineId: p.id, ...adding }} pipelines={w.pipelines} contacts={[...byId.values()]} me={me} onOpenContact={onOpenContact} onClose={() => { setOpen(null); setAdding(null); }} />}
    </section>
  );
}

/** Contracts ending soon that nobody has started on. Only for people who can see contracts. */
function Renewals({ pipeline, deals, contacts, onAdd }: { pipeline: Pipeline; deals: Deal[]; contacts: Map<number, Contact>; onAdd: (d: Partial<DealInput>) => void }) {
  const [list, setList] = useState<Contract[]>([]), [show, setShow] = useState(false);
  useEffect(() => { const s = liveQuery(() => db.contracts.toArray()).subscribe({ next: (r) => setList(r.flatMap((c) => cleanContract(c) ?? [])), error: () => {} }); return () => s.unsubscribe(); }, []);
  const up = comingUp(list, deals, todayIs()).filter((x) => contacts.has(x.contract.contactId!));
  if (!up.length) return null;
  return (
    <div className="rounded-xl border border-sky-500/30 bg-sky-500/5 p-3 text-xs text-sky-100">
      <button aria-expanded={show} onClick={() => setShow((x) => !x)} className="flex w-full items-center gap-1.5 text-left font-semibold"><CalendarClock className="h-4 w-4" /> {up.length} contract{up.length === 1 ? '' : 's'} coming to the end of {up.length === 1 ? 'its' : 'their'} term <span className="ml-auto font-normal underline">{show ? 'Hide' : 'Show'}</span></button>
      {show && <ul className="mt-2 divide-y divide-sky-500/20">{up.map(({ contract: c, endsOn, noticeBy }) => <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5"><span className="min-w-0 break-words">{c.title}, {nameOf(contacts.get(c.contactId!))}. {c.renewMonths ? `Renews after ${ukDate(endsOn)}${noticeBy ? `, notice by ${ukDate(noticeBy)}` : ''}` : `Ends ${ukDate(endsOn)}`}.</span>
        <button onClick={() => onAdd({ contactId: c.contactId, title: `Renew ${c.title}`.slice(0, 120), value: renewalWorth(c), expected: endsOn, contract: { id: c.id, endsOn } })} className={`${btn} border border-sky-500/40`}>Add to {pipeline.name}</button></li>)}</ul>}
    </div>
  );
}

function DealForm({ deal, start, pipelines, contacts, me, onOpenContact, onClose }: { deal: Deal | null; start: Partial<DealInput>; pipelines: Pipeline[]; contacts: Contact[]; me: string; onOpenContact?: (c: Contact) => void; onClose: () => void }) {
  const people = usePeople();
  const first = pipelines.find((p) => p.id === (start.pipelineId ?? pipelines[0]?.id)) ?? pipelines[0];
  const [f, setF] = useState<DealInput>(deal ?? { title: '', value: 0, owner: me, ...start, pipelineId: first.id, stageId: first.stages[0]?.id ?? '', contactId: start.contactId });
  const [worth, setWorth] = useState(f.value ? String(f.value) : ''), [losing, setLosing] = useState(false), [why, setWhy] = useState<LostWhy | ''>(''), [to, setTo] = useState('');
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const p = pipelines.find((x) => x.id === f.pipelineId), locked = !!deal && deal.state !== 'open', customer = contacts.find((c) => c.id === f.contactId);
  const run = async (g: () => Promise<unknown>) => { setBusy(true); setError(''); try { await g(); onClose(); } catch (e) { setError(said(e)); setBusy(false); } };
  const input = { ...f, value: worth.trim() ? Number(worth.replace(/[£,\s]/g, '')) : 0 };
  const save = (e: React.FormEvent) => { e.preventDefault(); run(() => (deal ? editDeal(deal.id, input, me, deal.updatedAt) : addDeal(input, me))); };
  const same = !!deal && JSON.stringify([input.pipelineId, input.stageId, input.contactId, input.title, input.value, input.owner, input.expected || '', input.next || '']) === JSON.stringify([deal.pipelineId, deal.stageId, deal.contactId, deal.title, deal.value, deal.owner, deal.expected || '', deal.next || '']);
  const label = 'block space-y-1 text-[11px] text-slate-400', wide = `${field} w-full`;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/80 p-4" role="dialog" aria-modal="true" aria-label={deal ? deal.title : 'Add a deal'}>
      <div className="my-6 w-full max-w-lg space-y-4 rounded-2xl border border-slate-700 bg-slate-900 p-5 text-xs text-slate-200">
        <div className="flex items-start justify-between gap-2"><h2 className="min-w-0 break-words text-sm font-bold text-white">{deal ? deal.title : `Add a deal to ${p?.name ?? 'a pipeline'}`}</h2><button onClick={onClose} aria-label="Close" className="text-slate-400 hover:text-white"><X className="h-4 w-4" /></button></div>
        {locked && <p className={`rounded-lg border p-2.5 ${deal!.state === 'won' ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-100' : 'border-slate-700 bg-slate-950/60'}`}>{deal!.state === 'won' ? 'Won' : `Lost${deal!.lostWhy ? `: ${LOST_WHY[deal!.lostWhy].toLowerCase()}` : ''}${deal!.lostTo ? `, to ${deal!.lostTo}` : ''}`}{deal!.closedOn && ` on ${ukDate(deal!.closedOn)}`}, worth {gbp(deal!.value)}.</p>}
        <form onSubmit={save} className="space-y-3">
          <fieldset disabled={locked || busy} className="grid grid-cols-2 gap-3">
            <label className={`${label} col-span-2`}>Customer<select required className={wide} value={f.contactId ?? ''} onChange={(e) => setF({ ...f, contactId: e.target.value ? Number(e.target.value) : undefined })}><option value="">Choose…</option>{f.contactId != null && !customer && <option value={f.contactId}>A customer you can’t see</option>}{[...contacts].sort((a, b) => nameOf(a).localeCompare(nameOf(b))).map((c) => <option key={c.id} value={c.id}>{nameOf(c)}</option>)}</select></label>
            <label className={`${label} col-span-2`}>What it’s for<input required maxLength={120} className={wide} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Kitchen refit, or their yearly service" /></label>
            <label className={label}>Pipeline<select className={wide} value={f.pipelineId} onChange={(e) => { const n = pipelines.find((x) => x.id === e.target.value)!; setF({ ...f, pipelineId: n.id, stageId: n.stages[0]?.id ?? '' }); }}>{!p && <option value={f.pipelineId}>One that’s been removed</option>}{pipelines.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
            <label className={label}>Stage<select className={wide} value={f.stageId} onChange={(e) => setF({ ...f, stageId: e.target.value })}>{!p?.stages.some((s) => s.id === f.stageId) && <option value={f.stageId}>Choose…</option>}{p?.stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
            <label className={label}>Worth, before {taxWord()} ({homeUnit()})<input inputMode="decimal" className={wide} value={worth} onChange={(e) => setWorth(e.target.value)} placeholder="0" /></label>
            <label className={label}>Should be settled by<input type="date" className={wide} value={f.expected ?? ''} onChange={(e) => setF({ ...f, expected: e.target.value || undefined })} /></label>
            <label className={`${label} col-span-2`}>Who’s looking after it<select className={wide} value={f.owner} onChange={(e) => setF({ ...f, owner: e.target.value })}><option value="">Nobody yet</option>{[...new Set([...(me ? [me] : []), ...(f.owner ? [f.owner] : []), ...people])].map((x) => <option key={x}>{x}</option>)}</select></label>
            <label className={`${label} col-span-2`}>What happens next<textarea rows={2} maxLength={500} className={wide} value={f.next ?? ''} onChange={(e) => setF({ ...f, next: e.target.value })} /></label>
          </fieldset>
          {error && <p role="alert" className="text-rose-300">{error}</p>}
          {!locked && <div className="flex flex-wrap gap-1.5"><button disabled={busy || same} className={`${btn} bg-amber-500 text-slate-950`}>{deal ? 'Save' : 'Add it'}</button>
            {deal && <><button type="button" disabled={busy || !same} onClick={() => run(() => winDeal(deal.id, me, deal.updatedAt))} className={`${btn} bg-emerald-600 text-white`}>Won</button><button type="button" disabled={busy || !same} onClick={() => setLosing((x) => !x)} aria-expanded={losing} className={`${btn} bg-slate-700 text-white`}>Lost…</button>{!same && <span className="self-center text-slate-400">Save first to mark it won or lost.</span>}</>}</div>}
        </form>
        {deal && losing && !locked && <form onSubmit={(e) => { e.preventDefault(); run(() => loseDeal(deal.id, why, to, me, deal.updatedAt)); }} className="flex flex-wrap items-end gap-2 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
          <label className={label}>Why?<select required className={`${field} block`} value={why} onChange={(e) => setWhy(e.target.value as LostWhy)}><option value="">Choose…</option>{(Object.keys(LOST_WHY) as LostWhy[]).map((k) => <option key={k} value={k}>{LOST_WHY[k]}</option>)}</select></label>
          {(why === 'competitor' || why === 'price') && <label className={label}>Who did they choose? (if you know)<input maxLength={80} className={`${field} block`} value={to} onChange={(e) => setTo(e.target.value)} /></label>}
          <button disabled={busy || !why} className={`${btn} bg-rose-600 text-white`}>Mark it lost</button></form>}
        {deal?.state === 'won' && <p className="text-slate-400">Winning a deal doesn’t raise a quote, order or invoice. Do that from the customer as usual.</p>}
        {deal && <div className="flex flex-wrap gap-1.5 border-t border-slate-800 pt-3">
          {customer && onOpenContact && <button onClick={() => { onClose(); onOpenContact(customer); }} className={`${btn} bg-slate-800 text-slate-200`}>Open customer</button>}
          {locked && <button disabled={busy} onClick={() => run(() => reopenDeal(deal.id, me, deal.updatedAt))} className={`${btn} bg-slate-800 text-slate-200`}>Open it again</button>}
          <button disabled={busy} onClick={() => { if (confirm(`Delete “${deal.title}” and its history? To keep it in your results, mark it lost instead.`)) run(() => deleteDeal(deal.id)); }} className={`${btn} ml-auto text-slate-400 hover:text-rose-300`}><Trash2 className="h-3.5 w-3.5" /> Delete</button></div>}
        {deal && deal.history.length > 0 && <details><summary className="cursor-pointer text-slate-300">History</summary><ol className="mt-2 space-y-1 text-slate-400">{[...deal.history].reverse().map((h, n) => <li key={n} className="break-words">{h.what}. {h.by}, {ukDate(h.at.slice(0, 10))}</li>)}</ol></details>}
      </div>
    </div>
  );
}

/** On a customer's panel, once the business has pipelines of its own. */
export function CustomerDeals({ contact, by }: { contact: Contact; by: string }) {
  const w = useWorld(), [open, setOpen] = useState<Deal | null>(null), [adding, setAdding] = useState(false);
  if (!w?.pipelines.length || contact.id == null) return null;
  const mine = w.deals.filter((d) => d.contactId === contact.id).sort((a, b) => Number(a.state !== 'open') - Number(b.state !== 'open') || (b.closedOn ?? '').localeCompare(a.closedOn ?? '')), place = (d: Deal) => { const p = w.pipelines.find((x) => x.id === d.pipelineId); return `${p?.name ?? 'Removed pipeline'}, ${d.state === 'open' ? p?.stages.find((s) => s.id === d.stageId)?.name ?? 'no stage' : d.state}`; };
  return (
    <section aria-label="Deals">
      <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">Deals</h3>
      {mine.length > 0 && <ul className="mb-2 space-y-1.5">{mine.slice(0, 20).map((d) => <li key={d.id}><button onClick={() => setOpen(d)} className="block w-full rounded-lg border border-slate-800 bg-slate-950/60 px-2.5 py-1.5 text-left text-xs hover:border-slate-600"><span className="flex justify-between gap-2 text-slate-200"><b className="min-w-0 break-words">{d.title}</b><span>{gbp(d.value)}</span></span><span className="text-slate-400">{place(d)}</span></button></li>)}</ul>}
      <button onClick={() => setAdding(true)} className={`${btn} border border-slate-700 text-slate-200`}><Plus className="h-3.5 w-3.5" /> Add a deal</button>
      {(open || adding) && <DealForm key={open?.id ?? 'new'} deal={open} start={{ contactId: contact.id }} pipelines={w.pipelines} contacts={[contact]} me={by} onClose={() => { setOpen(null); setAdding(false); }} />}
    </section>
  );
}

/** In Management → Business set-up. */
export function PipelinesForm({ value, onChange }: { value?: Pipeline[]; onChange: (p: Pipeline[]) => void }) {
  const list = value ?? [], [deals, setDeals] = useState<Deal[] | null>(null);
  useEffect(() => { const s = liveQuery(listDeals).subscribe({ next: setDeals, error: () => {} }); return () => s.unsubscribe(); }, []);
  const set = (id: string, patch: Partial<Pipeline>) => onChange(list.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  const add = (t: (typeof TEMPLATES)[number] | null) => onChange([...list, { id: newRecordId(), name: t?.name ?? '', stages: (t?.stages ?? [['', 0]] as [string, number][]).map(([name, chance]) => ({ id: newRecordId(), name, chance })) }]);
  // Until they've been counted, nothing can be removed.
  const inPipe = (id: string) => (deals ? deals.filter((d) => d.pipelineId === id).length : 1), inStage = (id: string) => (deals ? deals.filter((d) => d.stageId === id && d.state === 'open').length : 1);
  return (
    <section aria-label="Pipelines" className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
      <div><h3 className="text-xs font-bold text-slate-100">Pipelines of your own</h3>
        <p className="text-[11px] text-slate-400">The main one shows where each customer is. These hold deals, so one customer can have a renewal in one and something new in another. The chance is how often a deal at that stage is won, and works out what’s likely to come in.</p></div>
      {list.map((p) => (
        <fieldset key={p.id} className="space-y-2 border-t border-slate-800 pt-3">
          <div className="flex items-center gap-2"><input aria-label="Pipeline name" maxLength={60} className={`${field} min-w-0 flex-1 font-semibold`} placeholder="Name" value={p.name} onChange={(e) => set(p.id, { name: e.target.value })} />
            <button type="button" aria-label={`Remove ${p.name || 'this pipeline'}`} disabled={inPipe(p.id) > 0} title={inPipe(p.id) ? 'It has deals in it. Delete them or move them first.' : undefined} onClick={() => onChange(list.filter((x) => x.id !== p.id))} className="p-1 text-slate-400 hover:text-rose-300 disabled:opacity-30"><Trash2 className="h-3.5 w-3.5" /></button></div>
          <ol className="space-y-1.5">{p.stages.map((s, i) => { const at = `${p.name || 'Pipeline'} stage ${i + 1}`, swap = (j: number) => { const n = [...p.stages]; [n[i], n[j]] = [n[j], n[i]]; set(p.id, { stages: n }); }; return (
            <li key={s.id} className="flex flex-wrap items-center gap-1.5 text-xs text-slate-400">
              <input aria-label={`${at}: name`} maxLength={60} className={`${field} min-w-32 flex-1`} placeholder="Stage" value={s.name} onChange={(e) => set(p.id, { stages: p.stages.map((x) => (x.id === s.id ? { ...x, name: e.target.value } : x)) })} />
              <label className="flex items-center gap-1"><input aria-label={`${at}: chance`} type="number" min={0} max={100} className={`${field} w-16`} value={s.chance} onChange={(e) => set(p.id, { stages: p.stages.map((x) => (x.id === s.id ? { ...x, chance: Math.min(100, Math.max(0, Math.round(Number(e.target.value) || 0))) } : x)) })} />%</label>
              <button type="button" aria-label={`Move ${at} up`} disabled={!i} onClick={() => swap(i - 1)} className="p-1 hover:text-white disabled:opacity-30"><ArrowUp className="h-3.5 w-3.5" /></button><button type="button" aria-label={`Move ${at} down`} disabled={i === p.stages.length - 1} onClick={() => swap(i + 1)} className="p-1 hover:text-white disabled:opacity-30"><ArrowDown className="h-3.5 w-3.5" /></button>
              <button type="button" aria-label={`Remove ${at}`} disabled={p.stages.length === 1 || inStage(s.id) > 0} title={inStage(s.id) ? 'There are open deals at this stage. Move them first.' : undefined} onClick={() => set(p.id, { stages: p.stages.filter((x) => x.id !== s.id) })} className="p-1 hover:text-rose-300 disabled:opacity-30"><Trash2 className="h-3.5 w-3.5" /></button>
            </li>); })}</ol>
          <button type="button" disabled={p.stages.length >= MAX_STAGES} onClick={() => set(p.id, { stages: [...p.stages, { id: newRecordId(), name: '', chance: 0 }] })} className={`${btn} border border-slate-700 text-slate-300`}><Plus className="h-3.5 w-3.5" /> Add a stage</button>
        </fieldset>
      ))}
      {list.length < MAX_PIPELINES && <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-800 pt-3 text-[11px] text-slate-400">Add one:{TEMPLATES.filter((t) => !list.some((p) => p.name === t.name)).map((t) => <button type="button" key={t.name} onClick={() => add(t)} className={`${btn} border border-slate-700 text-slate-200`}>{t.name}</button>)}<button type="button" onClick={() => add(null)} className={`${btn} border border-slate-700 text-slate-200`}>Blank</button></div>}
    </section>
  );
}
