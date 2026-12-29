'use client';

// Type / and a shortcut in any box in Biscuit, and the text goes in. One of
// these listens for the whole app, so no screen has to know about it. A screen
// that's about one customer says so with data-quick-customer="their number". A box
// with commands of its own lists them in data-quick-own, and they come first.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { liveQuery } from 'dexie';
import { X, Zap } from 'lucide-react';
import type { Contact, EmployeeProfile } from '../packages/storage/src/db';
import { factLabel, findActions, needsCustomer, prepare, Question, QuickAction, QuickList, Ready, shortcutBefore, startAnswers, Values } from '../packages/storage/src/quickActions';
import { countUse, customerFacts, doThen, forExtension, loadActions, loadLists, myFacts } from '../packages/storage/src/quickActionStore';
import { fillBoxes, formAround, isTextBox, saysBoxes, TextBox, typeInto } from '../packages/storage/src/quickFill';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const nameOf = (c: Contact) => c.company || c.name;

const OPEN = 'biscuit:quick';
/** Told to whoever's box it went in: the email window counts what's rewritten before it's sent. */
export const USED = 'biscuit:quick-used';
export interface UsedDetail { action: QuickAction; text: string; /** The note or task, when it should wait until an email has gone. */ later?: () => Promise<string[]> }
/** Set on a form where nothing has happened until it's sent. */
const waits = (el: Element) => !!el.closest('[data-quick-later]');

/** Opens the list for a box, for people who'd rather press than type. */
export function QuickButton({ box, className = '' }: { box: React.RefObject<TextBox | null>; className?: string }) {
  return <button type="button" onClick={() => window.dispatchEvent(new CustomEvent(OPEN, { detail: box.current }))} className={`inline-flex items-center gap-1 text-xs font-semibold text-amber-300 hover:text-amber-200 ${className}`}><Zap className="h-3.5 w-3.5" /> Quick actions</button>;
}

const customerAt = (el: Element): number | undefined => { const n = Number(el.closest('[data-quick-customer]')?.getAttribute('data-quick-customer')); return n > 0 ? n : undefined; };
const isOwn = (el: Element, word: string) => (el.getAttribute('data-quick-own') ?? '').split(' ').some((w) => w && w.startsWith(word));
interface Spot { el: TextBox; from: number; to: number }
interface Menu extends Spot { word: string; at: number; moved: boolean; left: number; top: number; up: boolean }
interface Run extends Spot { action: QuickAction; customer?: number }

export default function QuickType({ me, contacts, seesMoney, onManage, onChanged }: { me: EmployeeProfile | null; contacts: Contact[]; seesMoney: boolean; onManage: () => void; onChanged: () => void }) {
  const [actions, setActions] = useState<QuickAction[]>([]), [menu, setMenu] = useState<Menu | null>(null), [run, setRun] = useState<Run | null>(null), [said, setSaid] = useState<{ text: string; bad?: boolean } | null>(null);
  const now = useRef({ actions, menu, me, seesMoney, run, onChanged });
  useEffect(() => { now.current = { actions, menu, me, seesMoney, run, onChanged }; });
  useEffect(() => { const s = liveQuery(loadActions).subscribe({ next: setActions, error: () => {} }); return () => s.unsubscribe(); }, []);
  useEffect(() => { if (!said) return; const t = setTimeout(() => setSaid(null), 7000); return () => clearTimeout(t); }, [said]);

  const put = useCallback(async (r: Run, ready: Ready, steps: Ready['then']) => {
    if (!r.el.isConnected) throw new Error('The box this was for has closed.');
    if (ready.text) typeInto(r.el, ready.text, r.from, r.to); else typeInto(r.el, '', r.from, r.to);
    const { customer } = r, todo = steps.length && customer ? () => doThen(steps, customer, now.current.me) : undefined, later = waits(r.el);
    r.el.dispatchEvent(new CustomEvent<UsedDetail>(USED, { bubbles: true, detail: { action: r.action, text: ready.text, ...(later ? { later: todo } : {}) } }));
    const form = formAround(r.el);
    if (ready.subject) fillBoxes(form, [{ box: 'Subject', text: ready.subject }], r.el);
    const did = saysBoxes(fillBoxes(form, ready.boxes, r.el));
    if (todo && !later) { did.push(...(await todo())); now.current.onChanged(); }
    await countUse(r.action).catch(() => {});
    if (did.length) { const s = did.join('; '); setSaid({ text: `${s[0].toUpperCase()}${s.slice(1)}.${ready.boxes.length ? ' Check it, then save it yourself.' : ''}` }); }
  }, []);

  const pick = useCallback(async (a: QuickAction, m: Spot) => {
    setMenu(null);
    const r: Run = { action: a, el: m.el, from: m.from, to: m.to, customer: customerAt(m.el) };
    try {
      const plain = !a.questions.length && !a.then.length && (!needsCustomer(a) || r.customer);
      if (plain) {
        const [mine, theirs, lists] = await Promise.all([myFacts(now.current.me), r.customer ? customerFacts(r.customer, now.current.seesMoney) : {}, loadLists()]);
        const ready = prepare(a, { ...theirs, ...mine }, {}, {}, lists);
        if (!ready.missing.length && !ready.stops.length && !ready.error) return await put(r, ready, []);
      }
      setRun(r);
    } catch (e) { setSaid({ text: why(e), bad: true }); }
  }, [put]);

  useEffect(() => {
    const place = (el: TextBox) => { const b = el.getBoundingClientRect(), up = window.innerHeight - b.bottom < 300 && b.top > 300; return { left: Math.max(8, Math.min(b.left, window.innerWidth - 328)), top: up ? b.top - 4 : Math.min(b.bottom + 4, window.innerHeight - 120), up }; };
    const show = (el: TextBox, spot: { from: number; to: number; word: string } | null, asked = false) => {
      if (!spot || (!asked && spot.word && !findActions(now.current.actions, spot.word).length)) return setMenu(null);
      setMenu((m) => ({ el, ...spot, at: m?.word === spot.word && m.el === el ? m.at : 0, moved: false, ...place(el) }));
    };
    const typed = (e: Event) => {
      const el = e.target;
      if (now.current.run || !isTextBox(el)) return;
      const caret = el.selectionStart ?? 0, s = el.selectionEnd === caret ? shortcutBefore(el.value, caret) : null;
      if (s?.from === 0 && isOwn(el, s.word)) { now.current.menu = null; return setMenu(null); }
      if (s || now.current.menu) show(el, s && { from: s.from, to: caret, word: s.word });
    };
    const key = (e: KeyboardEvent) => {
      const m = now.current.menu;
      if (!m || e.isComposing) return;
      const list = findActions(now.current.actions, m.word);
      const mine = () => { e.preventDefault(); e.stopImmediatePropagation(); };
      if (e.key === 'Escape') { mine(); setMenu(null); }
      else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && list.length) { mine(); setMenu({ ...m, moved: true, at: (m.at + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length }); }
      // Enter after a lone / does what it always did, unless they've moved to one.
      else if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey && list[m.at] && (m.word || m.moved)) { mine(); pick(list[m.at], m); }
    };
    const away = (e: Event) => { if (now.current.menu && !(e.target as Element | null)?.closest?.('[data-quick-menu]')) setMenu(null); };
    const scrolled = (e: Event) => { const m = now.current.menu; if (m && !(e.target as Element | null)?.closest?.('[data-quick-menu]')) setMenu({ ...m, ...place(m.el) }); };
    const asked = (e: Event) => { const el = (e as CustomEvent).detail; if (!isTextBox(el)) return; const at = el.selectionStart ?? el.value.length; el.focus(); show(el, { from: at, to: el.selectionEnd ?? at, word: '' }, true); };
    // The browser extension asks for what it needs, only when its button is pressed. Only this page can ask, and gets the answer.
    const fetchFor = async (e: MessageEvent) => {
      if (e.source !== window || e.origin !== window.location.origin || e.data?.type !== 'biscuit-quick-actions?') return;
      const open = document.querySelector('[data-quick-customer]');
      window.postMessage({ type: 'biscuit-quick-actions', ...(await forExtension(now.current.me, open ? customerAt(open) : undefined, now.current.seesMoney)) }, window.location.origin);
    };
    // Not on the way in: opening the list redraws the page, and before the box has heard about the letter that would put the old words back.
    document.addEventListener('input', typed); window.addEventListener('keydown', key, true); document.addEventListener('pointerdown', away, true); document.addEventListener('focusin', away); document.addEventListener('scroll', scrolled, true); window.addEventListener(OPEN, asked); window.addEventListener('message', fetchFor);
    return () => { document.removeEventListener('input', typed); window.removeEventListener('keydown', key, true); document.removeEventListener('pointerdown', away, true); document.removeEventListener('focusin', away); document.removeEventListener('scroll', scrolled, true); window.removeEventListener(OPEN, asked); window.removeEventListener('message', fetchFor); };
  }, [pick]);

  const found = menu ? findActions(actions, menu.word, menu.word ? 8 : 50) : [];
  return (
    <>
      {menu && (
        <div data-quick-menu style={{ left: menu.left, ...(menu.up ? { bottom: window.innerHeight - menu.top } : { top: menu.top }) }} className="fixed z-[80] w-80 max-w-[calc(100vw-1rem)] overflow-hidden rounded-xl border border-slate-700 bg-slate-900 shadow-2xl">
          <ul role="listbox" aria-label="Quick actions" className="max-h-60 overflow-y-auto py-1">
            {found.map((a, i) => (
              <li key={a.id} role="option" aria-selected={i === menu.at} ref={(e) => { if (i === menu.at && menu.moved) e?.scrollIntoView({ block: 'nearest' }); }}>
                <button type="button" tabIndex={-1} onPointerDown={(e) => e.preventDefault()} onClick={() => pick(a, menu)} className={`flex w-full items-baseline gap-2 px-3 py-2 text-left text-sm ${i === menu.at ? 'bg-slate-800 text-white' : 'text-slate-200 hover:bg-slate-800/60'}`}><b className="shrink-0 text-amber-300">/{a.shortcut}</b><span className="truncate">{a.name}</span></button>
              </li>
            ))}
            {!found.length && <li className="px-3 py-2 text-sm text-slate-400">None yet.</li>}
          </ul>
          <div className="flex items-center justify-between gap-2 border-t border-slate-800 px-3 py-2 text-xs text-slate-400"><span>Enter puts it in</span><button type="button" tabIndex={-1} onPointerDown={(e) => e.preventDefault()} onClick={() => { setMenu(null); onManage(); }} className="text-slate-300 underline hover:text-white">See them all</button></div>
        </div>
      )}
      {run && <RunWindow run={run} contacts={contacts} me={me} seesMoney={seesMoney} onPut={put} onClose={() => { const el = run.el; setRun(null); if (el.isConnected) el.focus(); }} />}
      {said && <p role={said.bad ? 'alert' : 'status'} className={`fixed bottom-20 left-1/2 z-[90] w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-xl border bg-slate-900 px-4 py-3 text-sm shadow-2xl md:bottom-6 ${said.bad ? 'border-rose-500/50 text-rose-200' : 'border-slate-700 text-slate-100'}`}>{said.text}</p>}
    </>
  );
}

function RunWindow({ run, contacts, me, seesMoney, onPut, onClose }: { run: Run; contacts: Contact[]; me: EmployeeProfile | null; seesMoney: boolean; onPut: (r: Run, ready: Ready, steps: Ready['then']) => Promise<void>; onClose: () => void }) {
  const a = run.action, wants = needsCustomer(a), box = useRef<HTMLFormElement>(null);
  const [customer, setCustomer] = useState(run.customer), [facts, setFacts] = useState<Values | null>(null), [lists, setLists] = useState<QuickList[]>([]);
  const [answers, setAnswers] = useState(() => startAnswers(a)), [typed, setTyped] = useState<Record<string, string>>({}), [off, setOff] = useState<string[]>([]), [tried, setTried] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => { let on = true; Promise.all([myFacts(me), customer ? customerFacts(customer, seesMoney) : {}, loadLists()]).then(([mine, theirs, l]) => { if (on) { setFacts({ ...theirs, ...mine }); setLists(l); } }).catch((e) => setError(why(e))); return () => { on = false; }; }, [customer, me, seesMoney]);
  useEffect(() => { if (facts) box.current?.querySelector<HTMLElement>('[data-first] input,[data-first] textarea,[data-first] select')?.focus(); }, [facts === null]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!facts) return null;
  const ready = prepare(a, facts, answers, typed, lists), steps = customer ? ready.then.filter((t) => !off.includes(t.id)) : [];
  // Blanks for something they haven't got: asked for once, and kept on screen while they're filled in.
  const gaps = [...new Set([...prepare(a, facts, answers, {}, lists).missing])];
  const wrong = Object.keys(ready.wrong).length > 0, stuck = ready.missing.length > 0 || ready.stops.length > 0 || !!ready.error;
  const send = async (e: React.FormEvent) => {
    e.preventDefault(); e.stopPropagation(); setTried(true);
    if (wrong || stuck || busy) return;
    setBusy(true); setError('');
    try { await onPut({ ...run, customer }, ready, steps); onClose(); } catch (x) { setError(why(x)); setBusy(false); }
  };
  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/70 sm:items-center sm:p-4" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
      <form ref={box} data-no-quick onSubmit={send} role="dialog" aria-modal="true" aria-label={a.name} className="flex max-h-[92vh] w-full max-w-xl flex-col rounded-t-2xl border border-slate-700 bg-slate-900 shadow-2xl sm:rounded-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-800 p-4"><div><h3 className="font-bold text-slate-100">{a.name}</h3><p className="text-xs text-slate-400">/{a.shortcut}</p></div><button type="button" onClick={onClose} aria-label="Close" className="p-1 text-slate-400 hover:text-white"><X className="h-5 w-5" /></button></div>
        <div className="space-y-4 overflow-y-auto p-4">
          {wants && !run.customer && <label className="block space-y-1 text-xs text-slate-300" data-first={customer ? undefined : ''}>Who’s it for?<select className={input} value={customer ?? ''} onChange={(e) => { setCustomer(Number(e.target.value) || undefined); setTyped({}); }}><option value="">Choose a customer…</option>{[...contacts].filter((c) => !c.isDeleted).sort((x, y) => nameOf(x).localeCompare(nameOf(y))).map((c) => <option key={c.id} value={c.id}>{nameOf(c)}{c.company ? ` (${c.name})` : ''}</option>)}</select></label>}
          {a.questions.length > 0 && <div className="grid gap-3 sm:grid-cols-2" data-first={wants && !customer ? undefined : ''}>{a.questions.map((q) => <Ask key={q.id} q={q} lists={lists} value={answers[q.id] ?? ''} wrong={tried ? ready.wrong[q.id] : undefined} onChange={(v) => setAnswers((x) => ({ ...x, [q.id]: v }))} />)}</div>}
          {gaps.length > 0 && (!wants || customer) && <div className="space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3" data-first={a.questions.length ? undefined : ''}><p className="text-xs text-amber-200">Biscuit CRM doesn’t have {gaps.length === 1 ? 'this' : 'these'}, so fill {gaps.length === 1 ? 'it' : 'them'} in:</p><div className="grid gap-3 sm:grid-cols-2">{gaps.map((g) => <label key={g} className="block space-y-1 text-xs text-slate-300"><span className="capitalize">{factLabel(g)}</span><input className={input} value={typed[g] ?? ''} onChange={(e) => setTyped((x) => ({ ...x, [g]: e.target.value }))} /></label>)}</div></div>}
          {(ready.stops.length > 0 || ready.error) && <div role="alert" className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-sm text-rose-200">{ready.stops.map((s) => <p key={s}>{s}</p>)}{ready.error && <p>{ready.error}</p>}</div>}
          {(ready.text || ready.subject) && <div className="space-y-1"><p className="text-xs text-slate-400">What goes in</p><div className="max-h-60 overflow-y-auto whitespace-pre-wrap rounded-xl border border-slate-800 bg-slate-950 p-3 text-sm text-slate-200">{ready.subject && <p className="mb-2 border-b border-slate-800 pb-2 font-semibold">{ready.subject}</p>}{ready.text}</div></div>}
          {ready.boxes.some((b) => b.text) && <div className="text-xs text-slate-300"><p className="text-slate-400">It fills in these boxes too, if they’re empty</p><ul className="mt-1 space-y-0.5">{ready.boxes.filter((b) => b.text).map((b) => <li key={b.id}><b>{b.box}:</b> {b.text}</li>)}</ul></div>}
          {ready.then.length > 0 && <fieldset className="space-y-1.5 text-sm text-slate-200"><legend className="mb-1 text-xs text-slate-400">{waits(run.el) ? 'Once it’s sent' : 'And then'}</legend>{ready.then.map((t) => <label key={t.id} className="flex items-start gap-2"><input type="checkbox" className="mt-1" disabled={!customer} checked={!!customer && !off.includes(t.id)} onChange={() => setOff((x) => (x.includes(t.id) ? x.filter((i) => i !== t.id) : [...x, t.id]))} /><span>{t.kind === 'note' ? 'Add a note: ' : `Add a task for ${t.days === 0 ? 'today' : t.days === 1 ? 'tomorrow' : `${t.days} days’ time`}: `}{t.text}</span></label>)}</fieldset>}
          {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-slate-800 p-4">
          {tried && ready.missing.length > 0 && <p className="mr-auto text-xs text-amber-200">{wants && !customer ? 'Choose a customer first.' : `Still to fill in: ${ready.missing.map(factLabel).join(', ')}.`}</p>}
          <button type="button" onClick={onClose} className={`${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`}>Cancel</button><button disabled={busy || ready.stops.length > 0 || !!ready.error} className={`${btn} bg-amber-500 text-slate-950 hover:bg-amber-400`}>Put it in</button>
        </div>
      </form>
    </div>
  );
}

/** One question, asked the right way for what it is. */
export function Ask({ q, value, onChange, lists, wrong }: { q: Question; value: string; onChange: (v: string) => void; lists: QuickList[]; wrong?: string }) {
  const list = q.type === 'list' ? lists.find((l) => l.id === q.listId) : undefined;
  const all = { value, 'aria-invalid': !!wrong || undefined, onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => onChange(e.target.value), className: input };
  const what = <span>{q.label}{q.optional ? <span className="text-slate-500"> (optional)</span> : ''}</span>, bad = wrong && <span className="block text-rose-300">{wrong[0].toUpperCase() + wrong.slice(1)}</span>;
  if (q.type === 'yesno') return <label className="flex items-center gap-2 self-end py-2 text-sm text-slate-200"><input type="checkbox" checked={value === 'yes'} onChange={(e) => onChange(e.target.checked ? 'yes' : 'no')} />{q.label}</label>;
  return (
    <label className={`block space-y-1 text-xs text-slate-300 ${q.type === 'long' ? 'sm:col-span-2' : ''}`}>{what}
      {q.type === 'long' ? <textarea rows={3} {...all} />
        : q.type === 'choice' ? <select {...all}><option value="">Choose…</option>{q.options?.map((o) => <option key={o}>{o}</option>)}</select>
        : q.type === 'list' ? <select {...all}><option value="">{list?.rows.length ? 'Choose…' : 'That list is empty'}</option>{list?.rows.map((r) => <option key={r.id} value={r.id}>{r.cells.slice(0, 2).filter(Boolean).join(' · ')}</option>)}</select>
        : <input type={q.type === 'date' ? 'date' : 'text'} inputMode={q.type === 'number' || q.type === 'money' ? 'decimal' : undefined} {...all} />}
      {bad}
    </label>
  );
}
