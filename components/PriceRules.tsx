'use client';

// Prices and bundles: what different customers pay, how it changes with how
// many they buy, and things sold together.

import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { ChevronLeft, Plus, Trash2 } from 'lucide-react';
import { taxWord } from '../packages/storage/src/country';
import { Contact, db } from '../packages/storage/src/db';
import { Break, Bundle, bundleFigures, bundleProblem, linePrice, MAX_BREAKS, MAX_PARTS, money, PriceBook, PriceRule, saysBreaks, saysDates, What } from '../packages/storage/src/pricing';
import { codeResult, saysLimits, tidyCode } from '../packages/storage/src/promos';
import type { Quote } from '../packages/storage/src/quoting';
import { deleteRule, loadPriceBook, newBundle, newCode, newRule, retireBundle, saveBundle, saveRule } from '../packages/storage/src/pricingStore';
import { homeUnit } from '../packages/storage/src/homeCurrency';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
const main = `${btn} bg-amber-500 text-slate-950 hover:bg-amber-400`;
const go = `${btn} bg-emerald-500 text-slate-950`;
const label = 'block space-y-1 text-xs text-slate-300';
const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
const list = 'divide-y divide-slate-800 rounded-2xl border border-slate-800 bg-slate-900/40';
const today = () => new Date().toLocaleDateString('sv-SE');
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const nameOf = (c: Contact) => c.company || c.name;
const byName = <T,>(xs: T[], f: (x: T) => string) => [...xs].sort((a, b) => f(a).localeCompare(f(b)));

export function usePriceBook(): PriceBook | null {
  const [book, setBook] = useState<PriceBook | null>(null);
  useEffect(() => { const s = liveQuery(loadPriceBook).subscribe({ next: setBook, error: () => {} }); return () => s.unsubscribe(); }, []);
  return book;
}
const saysWhat = (w: What, book: PriceBook) => (w.kind === 'all' ? 'everything' : w.kind === 'category' ? `everything in ${w.category}` : w.kind === 'bundle' ? book.bundles.find((b) => b.id === w.id)?.name ?? 'a bundle that’s gone' : book.items.find((i) => i.sku === w.sku)?.name ?? `${w.sku}, which isn’t in stock any more`);

export default function PriceRules({ contacts, canEdit, onBack }: { contacts: Contact[]; canEdit: boolean; onBack: () => void }) {
  const book = usePriceBook();
  const [rule, setRule] = useState<PriceRule | null>(null), [bundle, setBundle] = useState<Bundle | null>(null), [gone, setGone] = useState(false), [error, setError] = useState(''), [quotes, setQuotes] = useState<Quote[]>([]);
  useEffect(() => { const s = liveQuery(() => db.quotes.toArray()).subscribe({ next: setQuotes, error: () => {} }); return () => s.unsubscribe(); }, []);
  if (!book) return <p className="text-sm text-slate-400">Loading prices…</p>;
  if (rule) return <RuleForm was={rule} book={book} contacts={contacts} onClose={() => setRule(null)} />;
  if (bundle) return <BundleForm was={bundle} book={book} onClose={() => setBundle(null)} />;
  const t = today(), who = (r: PriceRule) => (r.contactIds === null ? 'Everyone' : byName(contacts.filter((c) => r.contactIds!.includes(c.id!)), nameOf).map(nameOf).join(', ') || 'Nobody here yet');
  const shown = book.bundles.filter((b) => gone || !b.retired), rules = book.rules.filter((r) => !r.code), codes = book.rules.filter((r) => r.code);
  return (
    <section aria-label="Prices and bundles" className="max-w-4xl space-y-6">
      <div><button onClick={onBack} className="inline-flex items-center gap-1 text-xs font-semibold text-slate-300 hover:text-white"><ChevronLeft className="h-4 w-4" /> Quotes</button><h2 className="mt-2 text-xl font-bold">Prices and bundles</h2><p className="text-xs text-slate-400">Quotes use these by themselves. If more than one fits, the customer gets the lowest, and they never add together. A bundle is its own price, or its parts at the customer’s prices if that’s less.{canEdit ? '' : ' Only managers can change them.'}</p></div>
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <Check book={book} contacts={contacts} />
      <div className="space-y-3">
        <div className="flex items-center justify-between"><h3 className="font-bold">Price rules</h3>{canEdit && <button onClick={() => setRule(newRule())} className={main}><Plus className="h-4 w-4" /> New price rule</button>}</div>
        {rules.length ? <ul className={list}>{byName(rules, (r) => r.name).map((r) => { const over = !!r.ends && r.ends < t, later = !!r.starts && r.starts > t; return (
          <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 p-3"><div className={`min-w-0 flex-1 basis-60 ${r.off || over ? 'opacity-60' : ''}`}><p className="text-sm font-semibold">{r.name} <span className="text-xs font-normal text-slate-400">{r.off ? 'Switched off' : over ? 'Ended' : later ? 'Not started' : ''}</span></p><p className="text-xs text-slate-300">{saysBreaks(r)}, on {saysWhat(r.what, book)}</p><p className="text-xs text-slate-400">{who(r)}{saysDates(r) ? ` · ${saysDates(r)}` : ''}</p></div>
            {canEdit && <div className="flex gap-2"><button onClick={() => setRule(r)} className={quiet}>Change</button><button onClick={() => saveRule({ ...r, off: !r.off || undefined }).catch((e) => setError(why(e)))} className={quiet}>{r.off ? 'Switch on' : 'Switch off'}</button><button aria-label={`Delete ${r.name}`} onClick={() => { if (window.confirm(`Delete ${r.name}? Quotes already made keep their prices.`)) deleteRule(r.id).catch((e) => setError(why(e))); }} className="p-2 text-slate-400 hover:text-rose-300"><Trash2 className="h-4 w-4" /></button></div>}
          </li>
        ); })}</ul> : <p className={`${card} text-sm text-slate-400`}>None yet, so everyone pays the selling price on each stock item. Add one for trade customers, bigger orders or a sale.</p>}
      </div>
      <div className="space-y-3">
        <div className="flex items-center justify-between"><h3 className="font-bold">Promo codes</h3>{canEdit && <button onClick={() => setRule(newCode())} className={main}><Plus className="h-4 w-4" /> New promo code</button>}</div>
        {codes.length ? <ul className={list}>{byName(codes, (r) => r.code!).map((r) => { const over = !!r.ends && r.ends < t, later = !!r.starts && r.starts > t, u = codeResult(r, quotes, t), forOne = r.codeFor !== undefined ? contacts.find((c) => c.id === r.codeFor) : undefined; return (
          <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 p-3"><div className={`min-w-0 flex-1 basis-60 ${r.off || over ? 'opacity-60' : ''}`}><p className="text-sm font-semibold"><span className="font-mono">{r.code}</span> <span className="text-xs font-normal text-slate-400">{r.name}{r.off ? ' · Switched off' : over ? ' · Ended' : later ? ' · Not started' : ''}</span></p><p className="text-xs text-slate-300">{saysBreaks(r)}, on {saysWhat(r.what, book)}{saysLimits(r) ? `, ${saysLimits(r)}` : ''}</p><p className="text-xs text-slate-400">{r.codeFor !== undefined ? `Only ${forOne ? nameOf(forOne) : 'a customer who isn’t here yet'} · ` : ''}{saysDates(r) ? `${saysDates(r)} · ` : ''}{u.won ? `Used on ${u.won} accepted ${u.won === 1 ? 'quote' : 'quotes'}, ${money(u.sales)} before ${taxWord()}` : 'Not used yet'}{u.out ? ` · ${u.out} waiting for an answer` : ''}</p></div>
            {canEdit && <div className="flex gap-2">{!r.reward && <button onClick={() => setRule(r)} className={quiet}>Change</button>}<button onClick={() => saveRule({ ...r, off: !r.off || undefined }).catch((e) => setError(why(e)))} className={quiet}>{r.off ? 'Switch on' : 'Switch off'}</button>{!r.reward && !u.won && !u.out && <button aria-label={`Delete ${r.code}`} onClick={() => { if (window.confirm(`Delete ${r.code}?`)) deleteRule(r.id).catch((e) => setError(why(e))); }} className="p-2 text-slate-400 hover:text-rose-300"><Trash2 className="h-4 w-4" /></button>}</div>}
          </li>
        ); })}</ul> : <p className={`${card} text-sm text-slate-400`}>None yet. A code gives its price only on quotes it’s been put on, so you can offer it to whoever you like.</p>}
      </div>
      <div className="space-y-3">
        <div className="flex items-center justify-between"><h3 className="font-bold">Bundles</h3>{canEdit && <button disabled={!book.items.length} onClick={() => setBundle(newBundle())} className={main}><Plus className="h-4 w-4" /> New bundle</button>}</div>
        {shown.length ? <ul className={list}>{byName(shown, (b) => b.name).map((b) => { const f = bundleFigures(b, book.items), bad = bundleProblem(b, book.items); return (
          <li key={b.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 p-3"><div className={`min-w-0 flex-1 basis-60 ${b.retired ? 'opacity-60' : ''}`}><p className="text-sm font-semibold">{b.name}{b.retired ? <span className="text-xs font-normal text-slate-400"> No longer sold</span> : ''}</p><p className="text-xs text-slate-300">{b.parts.map((p) => `${p.quantity} × ${book.items.find((i) => i.sku === p.sku)?.name ?? p.sku}`).join(', ')}</p>{bad ? <p className="text-xs text-rose-300">{bad}</p> : <p className="text-xs text-slate-400">{f.apart != null && f.apart > f.price ? `${money(f.apart)} bought apart. ` : ''}{f.canMake ? `Enough in stock for ${f.canMake}.` : 'Not enough in stock for one.'}{f.cost != null && f.price < f.cost ? <b className="text-rose-300"> It sells for less than it costs.</b> : ''}</p>}</div><b className="text-sm">{bad ? '' : money(f.price)}</b>
            {canEdit && <div className="flex gap-2"><button onClick={() => setBundle(b)} className={quiet}>Change</button><button onClick={() => retireBundle(b.id, !b.retired)} className={quiet}>{b.retired ? 'Sell again' : 'Stop selling'}</button></div>}
          </li>
        ); })}</ul> : <p className={`${card} text-sm text-slate-400`}>{book.items.length ? 'No bundles yet. Put stock items together and sell them as one line, with each part taken from stock.' : 'Add some stock items first. A bundle is made of them.'}</p>}
        {book.bundles.some((b) => b.retired) && <label className="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked={gone} onChange={(e) => setGone(e.target.checked)} /> Show ones no longer sold</label>}
      </div>
    </section>
  );
}

function Check({ book, contacts }: { book: PriceBook; contacts: Contact[] }) {
  const [f, setF] = useState({ who: '', what: '', quantity: '1' });
  const n = Math.max(1, Number(f.quantity) || 1), b = book.bundles.find((x) => `b:${x.id}` === f.what);
  const p = f.what ? linePrice({ sku: b ? undefined : f.what, bundle: b ? { id: b.id, name: b.name, parts: [] } : undefined, quantity: n }, book, f.who ? Number(f.who) : undefined, today()) : null;
  const cost = b ? bundleFigures(b, book.items).cost : book.items.find((i) => i.sku === f.what)?.unitCost;
  return (
    <div className={`${card} space-y-3`}><h3 className="text-sm font-bold">What would they pay?</h3>
      <div className="grid gap-3 sm:grid-cols-[2fr_2fr_1fr]">
        <label className={label}>Customer<select className={input} value={f.who} onChange={(e) => setF({ ...f, who: e.target.value })}><option value="">Somebody new</option>{byName(contacts, nameOf).map((c) => <option key={c.id} value={c.id}>{nameOf(c)}</option>)}</select></label>
        <label className={label}>Buying<select className={input} value={f.what} onChange={(e) => setF({ ...f, what: e.target.value })}><option value="">Choose…</option><Things book={book} /></select></label>
        <label className={label}>How many<input type="number" min="1" className={input} value={f.quantity} onChange={(e) => setF({ ...f, quantity: e.target.value })} /></label>
      </div>
      {f.what && <p role="status" className="text-sm">{p ? <><b>{money(p.each)} each</b>{n > 1 ? `, ${money(p.each * n)} in all` : ''}. {p.rule ? `That’s ${p.rule.name}; it’s usually ${money(p.usual)}.` : 'That’s the usual price.'}{p.next ? ` ${p.next.more} more would make them ${money(p.next.each)} each.` : ''}{cost != null && p.each < cost ? <b className="text-rose-300"> That’s less than it costs you.</b> : ''}</> : 'That has no selling price, so there’s nothing to work from.'}</p>}
    </div>
  );
}

const Things = ({ book }: { book: PriceBook }) => <>{book.bundles.some((b) => !b.retired) && <optgroup label="Bundles">{byName(book.bundles.filter((b) => !b.retired), (b) => b.name).map((b) => <option key={b.id} value={`b:${b.id}`}>{b.name}</option>)}</optgroup>}<optgroup label="Stock">{byName(book.items, (i) => i.name).map((i) => <option key={i.id} value={i.sku}>{i.name}{i.unitPrice ? ` (${money(i.unitPrice)})` : ''}</option>)}</optgroup></>;

function RuleForm({ was, book, contacts, onClose }: { was: PriceRule; book: PriceBook; contacts: Contact[]; onClose: () => void }) {
  const [r, setR] = useState(was), [error, setError] = useState(''), [find, setFind] = useState(''), coded = was.code !== undefined;
  const set = (p: Partial<PriceRule>) => setR((x) => ({ ...x, ...p })), wide = r.what.kind === 'all' || r.what.kind === 'category';
  const what = r.what.kind === 'all' ? 'all' : r.what.kind === 'category' ? 'category' : r.what.kind === 'bundle' ? `b:${r.what.id}` : r.what.sku;
  const setBreak = (i: number, p: Partial<Break>) => set({ breaks: r.breaks.map((b, j) => (j === i ? { ...b, ...p } : b)) });
  const toggle = (id: number) => set({ contactIds: r.contactIds!.includes(id) ? r.contactIds!.filter((x) => x !== id) : [...r.contactIds!, id] });
  const pick = (v: string) => { const w: What = v === 'all' ? { kind: 'all' } : v === 'category' ? { kind: 'category', category: '' } : v.startsWith('b:') ? { kind: 'bundle', id: v.slice(2) } : { kind: 'item', sku: v }; set({ what: w, ...(w.kind === 'all' || w.kind === 'category' ? { breaks: r.breaks.map((b) => (b.kind === 'price' ? { ...b, kind: 'off' as const, amount: 0 } : b)) } : {}) }); };
  return (
    <form onSubmit={async (e) => { e.preventDefault(); try { await saveRule(r); onClose(); } catch (x) { setError(why(x)); } }} aria-label={coded ? 'Promo code' : 'Price rule'} className="max-w-3xl space-y-4">
      <h2 className="text-lg font-bold">{was.name ? `Change ${was.code || was.name}` : coded ? 'New promo code' : 'New price rule'}</h2>
      <div className={`${card} grid gap-3 sm:grid-cols-2`}>
        {coded && <label className={label}>Code<input required className={`${input} font-mono`} maxLength={20} placeholder="SPRING10" value={r.code} onChange={(e) => set({ code: tidyCode(e.target.value) })} /></label>}
        <label className={label}>{coded ? 'What it’s for, so you know' : 'Name'}<input className={input} maxLength={80} placeholder={coded ? 'Spring leaflet' : 'Trade price'} value={r.name} onChange={(e) => set({ name: e.target.value })} /></label>
        <label className={label}>{coded ? 'Money off' : 'What it’s for'}<select className={input} value={what} onChange={(e) => pick(e.target.value)}><option value="all">Everything</option><option value="category">One category</option><Things book={book} /></select></label>
        {r.what.kind === 'category' && <label className={label}>Category<input list="price-categories" className={input} value={r.what.category} onChange={(e) => set({ what: { kind: 'category', category: e.target.value } })} /><datalist id="price-categories">{[...new Set(book.items.map((i) => i.category).filter(Boolean))].map((c) => <option key={c} value={c} />)}</datalist></label>}
        <label className={label}>Starts (optional)<input type="date" className={input} value={r.starts ?? ''} onChange={(e) => set({ starts: e.target.value || undefined })} /></label>
        <label className={label}>Last day (optional)<input type="date" className={input} value={r.ends ?? ''} onChange={(e) => set({ ends: e.target.value || undefined })} /></label>
      </div>
      <fieldset className={`${card} space-y-3`}><legend className="sr-only">Price</legend><h3 className="text-sm font-bold">The price</h3>
        {r.breaks.map((b, i) => <div key={i} className="flex flex-wrap items-end gap-2"><label className={`${label} w-28`}>From how many<input type="number" min="1" className={input} value={b.from || ''} onChange={(e) => setBreak(i, { from: Number(e.target.value) })} /></label><label className={`${label} w-36`}>How<select className={input} value={b.kind} onChange={(e) => setBreak(i, { kind: e.target.value as Break['kind'] })}><option value="off">% off</option>{!wide && <option value="price">{homeUnit()} each</option>}</select></label><label className={`${label} w-32`}>{b.kind === 'off' ? 'Percent' : `Price (${homeUnit()})`}<input type="number" min="0" step="any" className={input} value={Number.isFinite(b.amount) ? b.amount : ''} onChange={(e) => setBreak(i, { amount: e.target.value === '' ? NaN : Number(e.target.value) })} /></label>{r.breaks.length > 1 && <button type="button" aria-label={`Remove price ${i + 1}`} onClick={() => set({ breaks: r.breaks.filter((_, j) => j !== i) })} className="p-2 text-slate-400 hover:text-rose-300"><Trash2 className="h-4 w-4" /></button>}</div>)}
        {r.breaks.length < MAX_BREAKS && <button type="button" onClick={() => { const last = [...r.breaks].sort((a, b) => b.from - a.from)[0]; set({ breaks: [...r.breaks, { ...last, from: Math.max(10, last.from * 2) }] }); }} className={quiet}><Plus className="h-4 w-4" /> A better price for more</button>}
      </fieldset>
      {coded ? <fieldset className={`${card} grid gap-3 sm:grid-cols-2`}><legend className="sr-only">Limits</legend><h3 className="text-sm font-bold sm:col-span-2">Limits</h3>
        <label className={label}>Least they have to spend, {homeUnit()} before {taxWord()} (optional)<input type="number" min="0" step="any" className={input} value={r.minSpend ?? ''} onChange={(e) => set({ minSpend: e.target.value === '' ? undefined : Number(e.target.value) })} /></label>
        <label className={label}>How many times in all (optional)<input type="number" min="1" className={input} value={r.limit ?? ''} onChange={(e) => set({ limit: e.target.value === '' ? undefined : Number(e.target.value) })} /></label>
        <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={!!r.onceEach} onChange={(e) => set({ onceEach: e.target.checked || undefined })} /> Each customer can use it once</label>
        <p className="text-xs text-slate-400 sm:col-span-2">Quotes with it on don’t need approval for what it takes off. Someone who already pays less keeps their lower price.</p></fieldset>
      : <fieldset className={`${card} space-y-3`}><legend className="sr-only">Who gets it</legend><h3 className="text-sm font-bold">Who gets it</h3>
        <div className="flex gap-4 text-sm"><label className="flex items-center gap-2"><input type="radio" checked={r.contactIds === null} onChange={() => set({ contactIds: null })} /> Everyone</label><label className="flex items-center gap-2"><input type="radio" checked={r.contactIds !== null} onChange={() => set({ contactIds: r.contactIds ?? [] })} /> Only customers I choose</label></div>
        {r.contactIds && <><input aria-label="Find a customer" placeholder="Find a customer" className={`${input} max-w-sm`} value={find} onChange={(e) => setFind(e.target.value)} /><div className="grid max-h-56 gap-1 overflow-y-auto sm:grid-cols-2">{byName(contacts.filter((c) => nameOf(c).toLowerCase().includes(find.toLowerCase())), nameOf).slice(0, 100).map((c) => <label key={c.id} className="flex items-center gap-2 rounded-lg p-1.5 text-sm hover:bg-slate-800/60"><input type="checkbox" checked={r.contactIds!.includes(c.id!)} onChange={() => toggle(c.id!)} /> {nameOf(c)}</label>)}</div><p className="text-xs text-slate-400">{r.contactIds.length} chosen</p></>}
      </fieldset>}
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <div className="flex gap-2"><button className={go}>Save</button><button type="button" onClick={onClose} className={quiet}>Cancel</button></div>
    </form>
  );
}

function BundleForm({ was, book, onClose }: { was: Bundle; book: PriceBook; onClose: () => void }) {
  const [b, setB] = useState(was), [error, setError] = useState('');
  const set = (p: Partial<Bundle>) => setB((x) => ({ ...x, ...p })), f = bundleFigures(b, book.items), fine = !bundleProblem({ ...b, name: b.name || 'x' }, book.items);
  return (
    <form onSubmit={async (e) => { e.preventDefault(); try { await saveBundle(b); onClose(); } catch (x) { setError(why(x)); } }} aria-label="Bundle" className="max-w-3xl space-y-4">
      <h2 className="text-lg font-bold">{was.name ? `Change ${was.name}` : 'New bundle'}</h2>
      <div className={`${card} space-y-3`}>
        <label className={label}>Name<input className={input} maxLength={120} placeholder="Shelf kit" value={b.name} onChange={(e) => set({ name: e.target.value })} /></label>
        <h3 className="text-sm font-bold">What’s in it</h3>
        {b.parts.map((p, i) => <div key={p.sku} className="flex items-center gap-2 text-sm"><span className="flex-1">{book.items.find((x) => x.sku === p.sku)?.name ?? p.sku}</span><input aria-label={`How many ${p.sku}`} type="number" min="1" className={`${input} !w-24`} value={p.quantity || ''} onChange={(e) => set({ parts: b.parts.map((x, j) => (j === i ? { ...x, quantity: Number(e.target.value) } : x)) })} /><button type="button" aria-label={`Take out ${p.sku}`} onClick={() => set({ parts: b.parts.filter((_, j) => j !== i) })} className="p-2 text-slate-400 hover:text-rose-300"><Trash2 className="h-4 w-4" /></button></div>)}
        {b.parts.length < MAX_PARTS && <select aria-label="Add to the bundle" className={`${input} max-w-sm`} value="" onChange={(e) => e.target.value && set({ parts: [...b.parts, { sku: e.target.value, quantity: 1 }] })}><option value="">Add from stock…</option>{byName(book.items.filter((i) => !b.parts.some((p) => p.sku === i.sku)), (i) => i.name).map((i) => <option key={i.id} value={i.sku}>{i.name}{i.unitPrice ? ` (${money(i.unitPrice)})` : ''}</option>)}</select>}
      </div>
      <div className={`${card} grid gap-3 sm:grid-cols-2`}>
        <label className={label}>Price<select className={input} value={b.price.kind} onChange={(e) => set({ price: { kind: e.target.value as 'fixed' | 'off', amount: e.target.value === 'fixed' ? f.apart ?? 0 : 10 } })}><option value="off">A percentage off its parts</option><option value="fixed">Its own price</option></select></label>
        <label className={label}>{b.price.kind === 'off' ? 'Percent off' : `Price (${homeUnit()})`}<input type="number" min="0" step="any" className={input} value={Number.isFinite(b.price.amount) ? b.price.amount : ''} onChange={(e) => set({ price: { ...b.price, amount: e.target.value === '' ? NaN : Number(e.target.value) } })} /></label>
        {fine && <p className="text-sm sm:col-span-2">Sells for <b>{money(f.price)}</b>{f.apart != null ? `, against ${money(f.apart)} apart` : ''}{f.cost != null ? `. Costs you ${money(f.cost)}` : ''}.{f.cost != null && f.price < f.cost ? <b className="text-rose-300"> That’s a loss on every one.</b> : ''}</p>}
        <p className="text-xs text-slate-400 sm:col-span-2">A bundle has one {taxWord()} rate on a quote. If the things in it have different rates, such as a book and a lamp, quote them separately.</p>
      </div>
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <div className="flex gap-2"><button className={go}>Save</button><button type="button" onClick={onClose} className={quiet}>Cancel</button></div>
    </form>
  );
}
