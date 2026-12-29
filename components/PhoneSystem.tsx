'use client';

// Calls → Phone system: the business's own number, answered by Biscuit. Also the
// bits other screens use: playing a voicemail, and sending a text from the number.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { liveQuery } from 'dexie';
import { Loader2, MessageSquare, Phone, Play, Plus, Send, Trash2 } from 'lucide-react';
import { clockHere } from '../packages/storage/src/country';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { loadInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { ourBankHolidays } from '../packages/storage/src/leaveSettings';
import type { PhoneEvent } from '../packages/storage/src/missedCalls';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { answerNumber, deleteMessage, hearMessage, LineNumber, lineNumbers, savePlan, sendText } from '../packages/storage/src/phoneLine';
import { cleanPlan, MAX_PEOPLE, MAX_TEAMS, menuWords, newPlan, PhonePlan, PhoneTeam, planProblems } from '../packages/storage/src/phonePlan';
import { rank } from '../packages/storage/src/progression';
import { toE164 } from '../packages/storage/src/telephony';

const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-40';
const quiet = `${btn} border border-slate-700 text-slate-200 hover:bg-slate-800`;
const main = `${btn} bg-emerald-600 text-white hover:bg-emerald-500`;
const input = 'w-full rounded-lg border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 focus:border-emerald-400 focus:outline-hidden';
const card = 'space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4';
const label = 'block space-y-1 text-xs text-slate-300';
const say = (e: unknown) => (e instanceof Error ? e.message : String(e));
const DAYS = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']] as const;

/** How calls are answered, or null if there's no phone system. */
export function usePhonePlan(): PhonePlan | null {
  const [plan, setPlan] = useState<PhonePlan | null>(null);
  useEffect(() => { const s = liveQuery(() => db.phoneSetup.get('plan')).subscribe({ next: (r) => setPlan(r ? cleanPlan(r) : null), error: () => {} }); return () => s.unsubscribe(); }, []);
  return plan;
}

/** One voicemail. The sound's fetched when somebody presses play, and never kept. */
export function Voicemail({ message: m }: { message: PhoneEvent }) {
  const [src, setSrc] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const made = useRef('');
  useEffect(() => () => { if (made.current) URL.revokeObjectURL(made.current); }, []);
  const run = async (f: () => Promise<void>) => { setBusy(true); setError(''); try { await f(); } catch (e) { setError(say(e)); } finally { setBusy(false); } };
  const long = `${Math.floor((m.seconds ?? 0) / 60)}:${String((m.seconds ?? 0) % 60).padStart(2, '0')}`;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
      <span className="font-semibold text-sky-300">Message, {long}</span>
      {m.gone ? <span className="text-slate-400">Deleted</span> : src ? <audio controls autoPlay src={src} className="h-8 max-w-full" aria-label="Voicemail" /> : <button disabled={busy} onClick={() => run(async () => { made.current = URL.createObjectURL(await hearMessage(m.recording!)); setSrc(made.current); })} className={quiet}>{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />} Play</button>}
      {!m.gone && <button disabled={busy} aria-label="Delete this message" onClick={() => { if (window.confirm('Delete this message for everyone? It can’t be brought back.')) run(() => deleteMessage(m.id, m.recording!)); }} className={quiet}><Trash2 className="h-3.5 w-3.5" /></button>}
      {error && <span role="alert" className="text-rose-300">{error}</span>}
    </div>
  );
}

/** A text from the business's number, to change before it goes. */
export function TextBox({ to, start, onSent, onClose }: { to: string; start: string; onSent: (ref: string, text: string) => Promise<unknown>; onClose: () => void }) {
  const [text, setText] = useState(start), [busy, setBusy] = useState(false), [error, setError] = useState('');
  // The same message keeps its ID, so trying again after a lost connection can't send it twice.
  const id = useRef({ text: '', id: '' });
  const send = async () => {
    setBusy(true); setError('');
    try {
      if (id.current.text !== text) id.current = { text, id: newRecordId() };
      const ref = await sendText({ id: id.current.id, to, text });
      await onSent(ref, text.trim());
      onClose();
    } catch (e) { setError(say(e)); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={(e) => { e.preventDefault(); send(); }} aria-label={`Text ${to}`} className="mt-3 space-y-2 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
      <textarea aria-label="Message" rows={3} maxLength={1600} value={text} onChange={(e) => setText(e.target.value)} className={input} />
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
      <div className="flex flex-wrap items-center gap-2"><button disabled={busy || !text.trim()} className={main}><Send className="h-3.5 w-3.5" /> Send to {to}</button><button type="button" onClick={onClose} className={quiet}>Cancel</button><span className="text-[11px] text-slate-400">Your phone company charges for each text. A long one counts as several.</span></div>
    </form>
  );
}

export default function PhoneSystem({ me, connected, alone, onRing }: { me: EmployeeProfile | null; connected: boolean; alone: boolean; /** Goes to where the relay's set up. */ onRing: () => void }) {
  const saved = usePhonePlan();
  const [p, setP] = useState<PhonePlan | null>(null), [numbers, setNumbers] = useState<LineNumber[] | null>(null), [note, setNote] = useState<{ ok: boolean; text: string } | null>(null), [busy, setBusy] = useState('');
  const may = alone || !me || me.department === 'MD' || rank(me.tier) >= 3;
  const start = async () => { const s = await loadInvoiceSettings().catch(() => null); setP(saved ?? newPlan(s?.company.name || '', clockHere())); };
  const run = async (what: string, f: () => Promise<string>) => { setBusy(what); setNote(null); try { setNote({ ok: true, text: await f() }); } catch (e) { setNote({ ok: false, text: say(e) }); } finally { setBusy(''); } };
  const find = () => run('numbers', async () => { const n = (await lineNumbers()).filter((x) => x.calls); setNumbers(n); return n.length ? 'Choose the number your customers ring.' : 'There are no numbers that take calls on that Twilio account yet. Buy one there first.'; });
  const set = (x: Partial<PhonePlan>) => p && setP({ ...p, ...x });
  const team = (id: string, x: Partial<PhoneTeam>) => p && set({ teams: p.teams.map((t) => (t.id === id ? { ...t, ...x } : t)) });
  const picked = numbers?.find((n) => n.number === p?.number);
  // Checked as they'll be saved, so a number typed the usual way counts.
  const tidy = useMemo(() => (p ? cleanPlan({ ...p, teams: p.teams.map((t) => ({ ...t, people: t.people.map((x) => ({ ...x, phone: toE164(x.phone) ?? '' })) })) }) : null), [p]);
  const bad = p?.teams.flatMap((t) => t.people.filter((x) => x.phone.trim() && !toE164(x.phone)).map((x) => x.phone)) ?? [];
  const problems = tidy ? [...bad.map((b) => `${b} doesn’t look like a phone number.`), ...planProblems(tidy)] : [];

  const save = () => run('save', async () => {
    const holidays = [...(await ourBankHolidays())].sort(), done = await savePlan({ ...tidy!, holidays });
    if (picked && !picked.ours) {
      if (picked.other && !window.confirm(`${picked.number} is answered by something else at the moment. Let Biscuit CRM answer it instead?`)) return 'Saved. Your number still goes where it did before.';
      await answerNumber(picked.id);
      setNumbers((n) => n && n.map((x) => (x.id === picked.id ? { ...x, ours: true, other: false } : x)));
    }
    setP(done);
    return picked || saved?.number === done.number ? 'Saved. Ring your number to hear it.' : 'Saved.';
  });

  if (!p) {
    const who = saved?.teams.map((t) => `${t.name}: ${t.people.map((x) => x.name).join(', ')}`).join('. ');
    return (
      <div className={card}>
        <h4 className="flex items-center gap-2 text-sm font-bold text-slate-100"><Phone className="h-4 w-4 text-emerald-400" /> {saved?.number ? `Biscuit CRM answers ${saved.number}` : 'Let Biscuit CRM answer your business’s number'}</h4>
        {saved ? <p className="max-w-2xl text-xs text-slate-300">{who}. {saved.always ? 'Open all the time.' : `Open ${saved.opens} to ${saved.closes}.`} {saved.voicemail ? 'Takes messages when nobody can answer.' : ''}</p> : (
          <div className="max-w-2xl space-y-2 text-xs text-slate-300">
            <p>A welcome, a menu, the right people’s phones ringing, messages when nobody’s free, and texts in your customer inbox. People answer on the phones they already have.</p>
            <p>The number is yours, from your own <a className="underline" href="https://www.twilio.com/en-us/voice/pricing" target="_blank" rel="noopener noreferrer">Twilio account</a>. Twilio charges you for the number, each minute and each text. Biscuit CRM adds nothing. For a UK number it also asks for proof of who you are.</p>
          </div>
        )}
        {!connected ? <p className="text-xs text-amber-300">It needs your relay. <button onClick={onRing} className="underline">Connect it under Ring</button>, then come back.</p> : may ? <button onClick={start} className={main}>{saved ? 'Change how it’s answered' : 'Set it up'}</button> : <p className="text-xs text-slate-400">A manager can change this.</p>}
      </div>
    );
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); save(); }} className="max-w-3xl space-y-4">
      <section className={card} aria-label="Your number">
        <h4 className="text-sm font-bold text-slate-100">1. Your number</h4>
        <div className="flex flex-wrap items-center gap-2"><button type="button" onClick={find} disabled={!!busy} className={quiet}>{busy === 'numbers' && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Find my numbers</button>{p.number && <span className="text-xs text-slate-300">Using <b>{p.number}</b>{p.texts ? ', for calls and texts' : ', for calls'}</span>}</div>
        {numbers?.map((n) => <label key={n.id} className="flex items-center gap-2 text-xs text-slate-200"><input type="radio" name="number" checked={p.number === n.number} onChange={() => { set({ number: n.number, texts: n.texts }); setNote(null); }} /> {n.number} <span className="text-slate-400">{n.texts ? 'Calls and texts' : 'Calls only'}{n.ours ? ' · Biscuit CRM answers it' : n.other ? ' · Answered by something else' : ''}</span></label>)}
      </section>

      <section className={card} aria-label="Who answers">
        <h4 className="text-sm font-bold text-slate-100">2. Who answers</h4>
        <p className="text-xs text-slate-400">They’re asked to press 1, so their own voicemail never takes a customer’s call. Your whole team can see these numbers.</p>
        {p.teams.map((t, i) => {
          const key = p.menu.find((m) => m.team === t.id)?.key ?? '';
          return (
            <fieldset key={t.id} className="space-y-2 rounded-lg border border-slate-800 p-3">
              <legend className="px-1 text-[11px] text-slate-400">{i === 0 ? 'Gets calls when nothing’s pressed' : 'Team'}</legend>
              <div className="flex flex-wrap items-center gap-2">
                <input aria-label="Team name" value={t.name} maxLength={40} onChange={(e) => team(t.id, { name: e.target.value })} className={`${input} !w-40`} />
                <label className="flex items-center gap-1.5 text-xs text-slate-300">Menu key <select value={key} onChange={(e) => set({ menu: [...p.menu.filter((m) => m.team !== t.id && m.key !== e.target.value), ...(e.target.value ? [{ key: e.target.value, team: t.id }] : [])] })} className={`${input} !w-20`}><option value="">None</option>{[1, 2, 3, 4, 5, 6, 7, 8, 9].map((k) => <option key={k} value={k}>{k}</option>)}</select></label>
                {p.teams.length > 1 && <button type="button" aria-label={`Remove ${t.name}`} onClick={() => set({ teams: p.teams.filter((x) => x.id !== t.id), menu: p.menu.filter((m) => m.team !== t.id) })} className={`${quiet} ml-auto`}><Trash2 className="h-3.5 w-3.5" /></button>}
              </div>
              {t.people.map((x, n) => <div key={n} className="flex flex-wrap gap-2"><input aria-label="Name" placeholder="Name" value={x.name} maxLength={60} onChange={(e) => team(t.id, { people: t.people.map((y, k) => (k === n ? { ...y, name: e.target.value } : y)) })} className={`${input} !w-40`} /><input aria-label="Phone number" type="tel" placeholder="Phone number" value={x.phone} maxLength={24} onChange={(e) => team(t.id, { people: t.people.map((y, k) => (k === n ? { ...y, phone: e.target.value } : y)) })} className={`${input} !w-44`} /><button type="button" aria-label={`Remove ${x.name || 'this person'}`} onClick={() => team(t.id, { people: t.people.filter((_, k) => k !== n) })} className={quiet}><Trash2 className="h-3.5 w-3.5" /></button></div>)}
              <div className="flex flex-wrap items-center gap-3">
                <button type="button" disabled={t.people.length >= MAX_PEOPLE} onClick={() => team(t.id, { people: [...t.people, { name: t.people.length ? '' : me?.name ?? '', phone: '' }] })} className={quiet}><Plus className="h-3.5 w-3.5" /> Add a person</button>
                {t.people.length > 1 && <label className="flex items-center gap-1.5 text-xs text-slate-300">Ring <select value={t.together ? 'all' : 'turn'} onChange={(e) => team(t.id, { together: e.target.value === 'all' })} className={`${input} !w-auto`}><option value="turn">one after another</option><option value="all">everyone at once</option></select></label>}
              </div>
              {t.together && t.people.length > 1 && <p className="text-[11px] text-amber-300">If one of these phones is off, its voicemail can pick up first and stop the others ringing. One after another avoids that.</p>}
            </fieldset>
          );
        })}
        <button type="button" disabled={p.teams.length >= MAX_TEAMS} onClick={() => set({ teams: [...p.teams, { id: newRecordId(), name: '', people: [], together: false }] })} className={quiet}><Plus className="h-3.5 w-3.5" /> Add a team</button>
      </section>

      <section className={card} aria-label="What callers hear">
        <h4 className="text-sm font-bold text-slate-100">3. What callers hear</h4>
        <label className={label}><span>Welcome</span><textarea rows={2} maxLength={500} value={p.greeting} onChange={(e) => set({ greeting: e.target.value })} className={input} /></label>
        {tidy && tidy.menu.length > 0 && <p className="text-xs text-slate-400">Then: “{menuWords(tidy)}”</p>}
        <div className="flex flex-wrap items-end gap-3 text-xs text-slate-300">
          <label>Ring each phone for <input type="number" min={10} max={60} value={p.ring} onChange={(e) => set({ ring: Number(e.target.value) })} className={`${input} mx-1 inline-block !w-16`} /> seconds</label>
          <label>then try everyone <select value={p.holds} onChange={(e) => set({ holds: Number(e.target.value) })} className={`${input} mx-1 inline-block !w-auto`}><option value={0}>no more</option><option value={1}>once more</option>{[2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} more times</option>)}</select></label>
        </div>
        <label className={label}><span>When nobody can answer</span><textarea rows={2} maxLength={500} value={p.busyWords} onChange={(e) => set({ busyWords: e.target.value })} className={input} /></label>
        <label className="flex items-center gap-1.5 text-xs text-slate-200"><input type="checkbox" checked={p.voicemail} onChange={(e) => set({ voicemail: e.target.checked })} /> Let them leave a message, up to three minutes</label>
        {p.voicemail && <p className="text-[11px] text-slate-400">Messages stay with Twilio until someone deletes them in Ring back. Say how long you keep them in your privacy notice.</p>}
        {p.texts && <label className={label}><span>Text to send when a mobile doesn’t get through. Leave it empty for none.</span><textarea rows={2} maxLength={480} placeholder="Sorry we missed your call. We’ll ring you back, or reply here with what you need." value={p.missedText} onChange={(e) => set({ missedText: e.target.value })} className={input} /></label>}
      </section>

      <section className={card} aria-label="When you’re open">
        <h4 className="text-sm font-bold text-slate-100">4. When you’re open</h4>
        <label className="flex items-center gap-1.5 text-xs text-slate-200"><input type="checkbox" checked={p.always} onChange={(e) => set({ always: e.target.checked })} /> All the time</label>
        {!p.always && <>
          <div className="flex flex-wrap gap-3">{DAYS.map(([d, n]) => <label key={d} className="flex items-center gap-1.5 text-xs text-slate-200"><input type="checkbox" checked={p.days.includes(d)} onChange={(e) => set({ days: e.target.checked ? [...p.days, d] : p.days.filter((x) => x !== d) })} /> {n}</label>)}</div>
          <div className="flex flex-wrap gap-3 text-xs text-slate-300"><label>From <input type="time" value={p.opens} onChange={(e) => set({ opens: e.target.value })} className={`${input} mx-1 inline-block !w-32`} /></label><label>until <input type="time" value={p.closes} onChange={(e) => set({ closes: e.target.value })} className={`${input} mx-1 inline-block !w-32`} /></label></div>
          <label className={label}><span>When you’re closed</span><textarea rows={2} maxLength={500} value={p.closedWords} onChange={(e) => set({ closedWords: e.target.value })} className={input} /></label>
          <p className="text-[11px] text-slate-400">Closed on your public holidays too. Save this again each December, to bring in the next year’s.</p>
        </>}
      </section>

      {problems.length > 0 && <ul className="list-disc space-y-0.5 pl-5 text-xs text-amber-300">{problems.map((x) => <li key={x}>{x}</li>)}</ul>}
      {note && <p role={note.ok ? 'status' : 'alert'} className={`text-xs ${note.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{note.text}</p>}
      <div className="flex flex-wrap gap-2"><button disabled={!!busy || !!problems.length} className={main}>{busy === 'save' && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Save and use it</button><button type="button" onClick={() => { setP(null); setNote(null); }} className={quiet}>Close</button></div>
      <p className="text-[11px] text-slate-400">This can’t make emergency calls, so don’t rely on it as your only phone.</p>
    </form>
  );
}
