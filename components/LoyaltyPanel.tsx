'use client';

// Loyalty on screen: who's earned a reward in Marketing, where a customer
// stands on their panel, and the scheme in Business set-up. Rules in loyalty.ts.

import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { BadgePercent } from 'lucide-react';
import { locale } from '../packages/storage/src/country';
import { Contact, db } from '../packages/storage/src/db';
import { loadStructure } from '../packages/storage/src/approvals';
import type { CreditNote } from '../packages/storage/src/creditNotes';
import { Invoice, ukDate } from '../packages/storage/src/invoicing';
import { Level, levelOf, Loyalty, MAX_LEVELS, MAX_REWARDS, PointsReward, pointsOf, PointsUsed, standing, Standing, standings } from '../packages/storage/src/loyalty';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { giveLoyaltyReward, undoPoints, usePoints } from '../packages/storage/src/loyaltyStore';
import type { PriceRule } from '../packages/storage/src/pricing';
import { loadPriceBook } from '../packages/storage/src/pricingStore';
import { usedBy } from '../packages/storage/src/promos';
import type { Quote } from '../packages/storage/src/quoting';
import { home, homeUnit } from '../packages/storage/src/homeCurrency';

const field = 'bg-slate-950 border border-slate-700 rounded-md px-2 py-1.5 text-xs text-slate-100';
const btn = 'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50';
const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home(), maximumFractionDigits: n % 1 ? 2 : 0 });
const today = () => new Date().toLocaleDateString('sv-SE');
const nameOf = (c: Contact) => c.company || c.name;

interface Data { invoices: Invoice[]; credits: CreditNote[]; rules: PriceRule[]; quotes: Quote[]; used: PointsUsed[]; scheme?: Loyalty }
function useLoyalty(): Data | null {
  const [d, setD] = useState<Data | null>(null);
  useEffect(() => {
    const s = liveQuery(async () => {
      const [invoices, credits, book, quotes, set, used] = await Promise.all([db.invoices.toArray(), db.table('creditNotes').toArray(), loadPriceBook(), db.quotes.toArray(), loadStructure(), db.pointsUsed.toArray()]);
      return { invoices, credits, rules: book.rules, quotes, used, scheme: set.loyalty };
    }).subscribe({ next: setD, error: (e) => console.warn('Loyalty couldn’t be read', e) });
    return () => s.unsubscribe();
  }, []);
  return d;
}
function says(r: PriceRule, d: Data): string {
  const u = usedBy(r, d.quotes, today()), q = u.won[0] ?? u.out[0];
  return `${r.code}: ${r.breaks[0]?.amount}% off, ${q ? `${u.won[0] ? 'used on' : 'on'} quote ${q.number}` : r.off ? 'switched off' : r.ends && r.ends < today() ? `ran out ${ukDate(r.ends)}` : `until ${ukDate(r.ends)}`}`;
}
function Bar({ s, l }: { s: Standing; l: Loyalty }) {
  return <div className="h-1.5 overflow-hidden rounded-full bg-slate-800" role="progressbar" aria-label={`${nameOf(s.contact)}, towards the next reward`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.floor((s.towards / l.spend) * 100))}><div className="h-full bg-rose-500" style={{ width: `${Math.min(100, (s.towards / l.spend) * 100)}%` }} /></div>;
}
function Give({ s, by, onSaid }: { s: Standing; by: string; onSaid: (ok: boolean, text: string) => void }) {
  const [busy, setBusy] = useState(false);
  if (!s.due) return null;
  return <button disabled={busy} onClick={async () => {
    setBusy(true);
    try { const r = await giveLoyaltyReward(s.contact.id!, by, today()); onSaid(true, `${nameOf(s.contact)}’s code is ${r.code}. Tell them, and put it on their next quote by ${ukDate(r.ends)}.`); }
    catch (e) { onSaid(false, e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }} className={`${btn} bg-emerald-500 text-slate-950`}>Give reward{s.due > 1 ? ` (${s.due} due)` : ''}</button>;
}

type Said = (ok: boolean, text: string) => void;
/** Their level, and how far the next one is. */
function LevelLine({ c, d }: { c: Contact; d: Data }) {
  if (!d.scheme?.levels?.length) return null;
  const v = levelOf(c, d.invoices, d.credits, d.scheme, today());
  return <p className="text-[11px] text-slate-300">{v.level ? <><b className="text-amber-300">{v.level.name}</b>{v.level.gets && `: ${v.level.gets}`}</> : 'No level yet'}{v.next && <span className="text-slate-400">. {gbp(v.more)} more in 12 months for {v.next.name}</span>}</p>;
}
/** What they've got, what they've spent them on, and spending some. */
function PointsLine({ c, spent, d, by, onSaid }: { c: Contact; spent: number; d: Data; by: string; onSaid: Said }) {
  const [pick, setPick] = useState(''), [busy, setBusy] = useState(false), l = d.scheme!, p = pointsOf(c, spent, d.used, l), can = l.points!.rewards.filter((x) => x.points <= p.left).sort((a, b) => a.points - b.points), next = l.points!.rewards.filter((x) => x.points > p.left).sort((a, b) => a.points - b.points)[0], mine = d.used.filter((u) => u.contactId === c.id).sort((a, b) => b.at.localeCompare(a.at));
  const run = async (f: () => Promise<unknown>, ok: string) => { setBusy(true); try { await f(); onSaid(true, ok); setPick(''); } catch (e) { onSaid(false, e instanceof Error ? e.message : String(e)); } finally { setBusy(false); } };
  const what = can.find((x) => x.id === pick);
  return (
    <div className="space-y-1.5 text-[11px] text-slate-300">
      <p><b className="text-sm tabular-nums text-slate-100">{p.left.toLocaleString(locale())}</b> points{p.left < 0 ? ', after a refund' : ''}{next && <span className="text-slate-400">. {(next.points - p.left).toLocaleString(locale())} more for {next.name}</span>}</p>
      {can.length > 0 && <div className="flex flex-wrap gap-2"><select aria-label={`Reward for ${nameOf(c)}`} className={field} value={pick} onChange={(e) => setPick(e.target.value)}><option value="">Spend some on…</option>{can.map((x) => <option key={x.id} value={x.id}>{x.name}, {x.points}</option>)}</select>{what && <button disabled={busy} className={`${btn} bg-emerald-500 text-slate-950`} onClick={() => run(() => usePoints(c.id!, what.id, by), `${what.points} points spent on ${what.name} for ${nameOf(c)}. Now give it to them.`)}>Spend {what.points}</button>}</div>}
      {mine.slice(0, 5).map((u) => <p key={u.id} className={`text-slate-400 ${u.undoneBy ? 'line-through' : ''}`}>{ukDate(u.at.slice(0, 10))}: {u.what}, {u.points} points, by {u.by}{!u.undoneBy && <button disabled={busy} className="ml-2 text-slate-300 underline" aria-label={`Undo ${u.what} for ${nameOf(c)}`} onClick={() => run(() => undoPoints(u.id, by), 'Undone. They’ve got the points back.')}>Undo</button>}</p>)}
    </div>
  );
}

/** Marketing → Loyalty. */
export function LoyaltyTab({ contacts, by, onOpenContact }: { contacts: Contact[]; by: string; onOpenContact?: (c: Contact) => void }) {
  const d = useLoyalty();
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const rows = useMemo(() => (d?.scheme ? standings(contacts, d.invoices, d.credits, d.rules, d.scheme) : []), [contacts, d]);
  if (!d) return <p className="text-xs text-slate-400">Loading…</p>;
  const l = d.scheme, due = rows.reduce((a, r) => a + r.due, 0);
  return (
    <section aria-label="Loyalty" className="space-y-4">
      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 text-xs text-slate-300">
        <h2 className="flex items-center gap-2 text-sm font-bold text-white"><BadgePercent className="h-4 w-4 text-rose-400" /> Loyalty</h2>
        {l?.points ? <p className="mt-1">Customers earn {l.points.per} {l.points.per === 1 ? 'point' : 'points'} for every {gbp(1)} they pay, before VAT. Invoices from {ukDate(l.since)} count.</p> : l ? <p className="mt-1">Every {gbp(l.spend)} a customer pays, before VAT, earns {l.off}% off one quote, for {l.days} days. Invoices from {ukDate(l.since)} count.{due > 0 && <strong className="text-amber-300"> {due} {due === 1 ? 'reward is' : 'rewards are'} due.</strong>}</p>
          : <p className="mt-1">There’s no loyalty scheme yet. A director can start one in Management → Business set-up.</p>}
        {l && <p className="mt-1 text-slate-400">A message telling someone about an offer is marketing, so check they’re happy to have those from you first.</p>}
      </div>
      {said && <p role={said.ok ? 'status' : 'alert'} className={`text-xs ${said.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{said.text}</p>}
      {l && !rows.length && <p className="text-xs text-slate-400">Nobody has paid an invoice since {ukDate(l.since)} yet.</p>}
      {l && rows.length > 0 && <ul className="divide-y divide-slate-800 rounded-xl border border-slate-800 bg-slate-950/60">{rows.slice(0, 200).map((s) => (
        <li key={s.contact.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 p-3 text-xs text-slate-300">
          <div className="min-w-0 flex-1 basis-56 space-y-1.5"><p className="flex justify-between gap-2">{onOpenContact ? <button onClick={() => onOpenContact(s.contact)} className="break-words text-left font-semibold text-slate-100 hover:underline">{nameOf(s.contact)}</button> : <b>{nameOf(s.contact)}</b>}{!l.points && <span className="tabular-nums">{gbp(s.towards)} of {gbp(l.spend)}</span>}</p><LevelLine c={s.contact} d={d} />{l.points ? <PointsLine c={s.contact} spent={s.spent} d={d} by={by} onSaid={(ok, text) => setSaid({ ok, text })} /> : <Bar s={s} l={l} />}
            {s.rewards.map((r) => <p key={r.id} className="text-[11px] text-slate-400">{says(r, d)}</p>)}</div>
          <Give s={s} by={by} onSaid={(ok, text) => setSaid({ ok, text })} />
        </li>
      ))}</ul>}
      {rows.length > 200 && <p className="text-[11px] text-slate-500">The first 200 of {rows.length}, nearest a reward first.</p>}
    </section>
  );
}

/** On a customer's panel, once there's a scheme and they've paid for something. */
export function CustomerLoyalty({ contact, by }: { contact: Contact; by: string }) {
  const d = useLoyalty();
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => setSaid(null), [contact.id]);
  if (!d?.scheme) return null;
  const s = standing(contact, d.invoices, d.credits, d.rules, d.scheme);
  if (!s.spent && !s.rewards.length) return null;
  return <section aria-label="Loyalty" className="space-y-1.5"><h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Loyalty</h3>
    <LevelLine c={contact} d={d} />{d.scheme.points ? <PointsLine c={contact} spent={s.spent} d={d} by={by} onSaid={(ok, text) => setSaid({ ok, text })} /> : <><p className="text-xs text-slate-200">{gbp(s.towards)} of {gbp(d.scheme.spend)} towards {d.scheme.off}% off</p><Bar s={s} l={d.scheme} /></>}
    {s.rewards.map((r) => <p key={r.id} className="text-[11px] text-slate-400">{says(r, d)}</p>)}
    <Give s={s} by={by} onSaid={(ok, text) => setSaid({ ok, text })} />{said && <p role={said.ok ? 'status' : 'alert'} className={`text-[11px] ${said.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{said.text}</p>}</section>;
}

/** In Management → Business set-up. */
export function LoyaltyForm({ value, onChange }: { value?: Loyalty; onChange: (l: Loyalty | undefined) => void }) {
  const n = (k: 'spend' | 'off' | 'days', name: string, step = '1') => <label className="text-[11px] text-slate-400">{name}<input type="number" min={0} step={step} className={`${field} mt-1 block w-32`} value={Number.isFinite(value![k]) ? value![k] : ''} onChange={(e) => onChange({ ...value!, [k]: e.target.value === '' ? 0 : Number(e.target.value) })} /></label>;
  return (
    <section aria-label="Loyalty scheme" className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
      <label className="flex items-center gap-2 text-xs font-bold text-slate-100"><input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked ? { spend: 500, off: 10, days: 90, since: today() } : undefined)} /> Loyalty: rewards for customers who keep buying</label>
      <p className="text-[11px] text-slate-400">Counted from invoices they’ve paid. Marketing → Loyalty shows how everybody’s doing. A code is their own and works once. You hand over whatever points are spent on yourself.</p>
      {value && <fieldset className="flex flex-wrap gap-4 text-xs text-slate-200"><legend className="text-[11px] text-slate-400">What they earn</legend><label className="flex items-center gap-2"><input type="radio" name="loyalty-kind" checked={!value.points} onChange={() => onChange({ ...value, points: undefined })} /> A code for money off</label><label className="flex items-center gap-2"><input type="radio" name="loyalty-kind" checked={!!value.points} onChange={() => onChange({ ...value, points: { per: 1, rewards: [{ id: newRecordId(), name: '', points: 100 }] } })} /> Points to spend</label></fieldset>}
      {value && <div className="flex flex-wrap items-end gap-3">{!value.points && <>{n('spend', `Spend, before VAT (${homeUnit()})`, 'any')}{n('off', 'Earns (% off)', 'any')}{n('days', 'Lasts (days)')}</>}{value.points && <label className="text-[11px] text-slate-400">Points for each {homeUnit()}1, before VAT<input type="number" min={0} step="any" className={`${field} mt-1 block w-32`} value={Number.isFinite(value.points.per) ? value.points.per : ''} onChange={(e) => onChange({ ...value, points: { ...value.points!, per: e.target.valueAsNumber } })} /></label>}
        <label className="text-[11px] text-slate-400">Counting from<input type="date" required className={`${field} mt-1 block`} value={value.since} onChange={(e) => e.target.value && onChange({ ...value, since: e.target.value })} /></label></div>}
      {value?.points && <Rows name="What points can be spent on" add="Add a reward" full={value.points.rewards.length >= MAX_REWARDS} onAdd={() => onChange({ ...value, points: { ...value.points!, rewards: [...value.points!.rewards, { id: newRecordId(), name: '', points: 100 }] } })}>{value.points.rewards.map((x, i) => { const at = (p: Partial<PointsReward> | null) => onChange({ ...value, points: { ...value.points!, rewards: value.points!.rewards.flatMap((y, j) => (j !== i ? [y] : p ? [{ ...y, ...p }] : [])) } }); return <div key={x.id} className="flex flex-wrap items-end gap-2"><label className="min-w-40 flex-1 text-[11px] text-slate-400">Reward {i + 1}<input maxLength={80} placeholder="Free coffee" className={`${field} mt-1 block w-full`} value={x.name} onChange={(e) => at({ name: e.target.value })} /></label><label className="text-[11px] text-slate-400">Points<input type="number" min={1} className={`${field} mt-1 block w-24`} value={Number.isFinite(x.points) ? x.points : ''} onChange={(e) => at({ points: e.target.valueAsNumber })} /></label><button type="button" aria-label={`Remove reward ${i + 1}`} onClick={() => at(null)} className={`${btn} text-slate-400 hover:text-rose-300`}>Remove</button></div>; })}</Rows>}
      {value && <Rows name="Levels, by what they’ve paid in the last 12 months (optional)" add="Add a level" full={(value.levels ?? []).length >= MAX_LEVELS} onAdd={() => onChange({ ...value, levels: [...(value.levels ?? []), { id: newRecordId(), name: '', spend: (value.levels?.at(-1)?.spend || 500) * 2, gets: '' }] })}>{(value.levels ?? []).map((x, i) => { const at = (p: Partial<Level> | null) => onChange({ ...value, levels: value.levels!.flatMap((y, j) => (j !== i ? [y] : p ? [{ ...y, ...p }] : [])) }); return <div key={x.id} className="flex flex-wrap items-end gap-2"><label className="text-[11px] text-slate-400">Level {i + 1}<input maxLength={40} placeholder="Gold" className={`${field} mt-1 block w-32`} value={x.name} onChange={(e) => at({ name: e.target.value })} /></label><label className="text-[11px] text-slate-400">From, before VAT ({homeUnit()})<input type="number" min={0} step="any" className={`${field} mt-1 block w-28`} value={Number.isFinite(x.spend) ? x.spend : ''} onChange={(e) => at({ spend: e.target.valueAsNumber })} /></label><label className="min-w-40 flex-1 text-[11px] text-slate-400">What they get<input maxLength={300} placeholder="Free delivery" className={`${field} mt-1 block w-full`} value={x.gets} onChange={(e) => at({ gets: e.target.value })} /></label><button type="button" aria-label={`Remove level ${i + 1}`} onClick={() => at(null)} className={`${btn} text-slate-400 hover:text-rose-300`}>Remove</button></div>; })}</Rows>}
    </section>
  );
}

function Rows({ name, add, full, onAdd, children }: { name: string; add: string; full: boolean; onAdd: () => void; children: React.ReactNode }) {
  return <fieldset className="space-y-2 border-t border-slate-800 pt-3"><legend className="sr-only">{name}</legend><p aria-hidden className="text-[11px] font-bold text-slate-200">{name}</p>{children}{!full && <button type="button" onClick={onAdd} className={`${btn} bg-slate-800 text-slate-200`}>{add}</button>}</fieldset>;
}
