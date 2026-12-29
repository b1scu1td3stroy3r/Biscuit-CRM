'use client';

// Calls → Ring back: everyone who rang and didn't get through, longest wait first.

import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { Check, Hand, MessageCircle, MessageSquare, Phone, Settings2, UserPlus } from 'lucide-react';
import { locale } from '../packages/storage/src/country';
import { CallLog, Contact, db } from '../packages/storage/src/db';
import { addCaller, cleanSetup, Missed, missedCallers, notePerson, PhoneEvent, PhoneSetup, ringBackBy, RungBack, savePhoneSetup, startingSetup, textLinks } from '../packages/storage/src/missedCalls';
import { fillMerge, mergeValues } from '../packages/storage/src/marketing';
import { loadInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { ourBankHolidays } from '../packages/storage/src/leaveSettings';
import { showDue, TicketTargets } from '../packages/storage/src/ticketTargets';
import { recordOurText } from '../packages/storage/src/phoneLine';
import { TextBox, usePhonePlan, Voicemail } from './PhoneSystem';
import { useTicketTargets } from './TicketTargets';

const btn = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-40';
const quiet = `${btn} border border-slate-700 text-slate-200 hover:bg-slate-800`;
const when = (at: string) => new Date(at).toLocaleString(locale(), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const HOW: Record<RungBack['how'], string> = { spoke: 'spoke to them', rang_again: 'They rang again and got through', done: 'marked it dealt with' };

export interface PhoneWorld { waiting: Missed[]; back: RungBack[]; setup: PhoneSetup; open?: TicketTargets; holidays: Set<string>; now: number; ready: boolean }
/** Who's waiting, kept up to date, with what's needed to say when they should be rung by. */
export function usePhone(contacts: Contact[]): PhoneWorld {
  const { targets, now } = useTicketTargets();
  const [d, setD] = useState<{ events: PhoneEvent[]; logs: CallLog[]; setup: PhoneSetup } | null>(null);
  const [holidays, setHolidays] = useState<Set<string>>(new Set());
  useEffect(() => { ourBankHolidays().then(setHolidays).catch(() => {}); }, []);
  useEffect(() => {
    const s = liveQuery(async () => { const [events, logs, setup] = await Promise.all([db.phoneEvents.toArray(), db.callLogs.toArray(), db.phoneSetup.get('ring-back')]); return { events, logs, setup: cleanSetup(setup) }; }).subscribe({ next: setD, error: () => {} });
    return () => s.unsubscribe();
  }, []);
  const m = useMemo(() => (d ? missedCallers(d.events, d.logs, contacts, now) : { waiting: [], back: [] }), [d, contacts, now]);
  return { ...m, setup: d?.setup ?? startingSetup(), open: targets, holidays, now, ready: !!d };
}

export default function RingBack({ phone, currentUser, connected, busy, onRing, onOpenContact }: { phone: PhoneWorld; currentUser: string; /** The relay's set up, so missed calls can arrive. */ connected: boolean; busy: boolean; onRing: (c: Contact) => void; onOpenContact: (c: Contact) => void }) {
  const [business, setBusiness] = useState('us');
  const [error, setError] = useState(''), [texting, setTexting] = useState('');
  const plan = usePhonePlan(), ours = !!plan?.texts && connected;
  const [setting, setSetting] = useState<{ hours: string; text: string } | null>(null);
  useEffect(() => { loadInvoiceSettings().then((s) => setBusiness(s.company.name || 'us')).catch(() => {}); }, []);
  const run = async (f: () => Promise<unknown>) => { setError(''); try { await f(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } };
  const { waiting, back, setup } = phone;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="max-w-2xl text-xs text-slate-400">Everyone who rang and didn’t get through, longest wait first. They come off when somebody logs a call with them, or they ring again and get through.</p>
        <button onClick={() => setSetting(setting ? null : { hours: String(setup.hours), text: setup.text })} aria-expanded={!!setting} className={quiet}><Settings2 className="h-3.5 w-3.5" /> Settings</button>
      </div>
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
      {setting && (
        <form onSubmit={(e) => { e.preventDefault(); run(async () => { await savePhoneSetup({ hours: Number(setting.hours), text: setting.text }); setSetting(null); }); }} className="max-w-2xl space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <label className="block text-xs text-slate-300">Ring people back within <input type="number" min={0.5} max={80} step={0.5} value={setting.hours} onChange={(e) => setSetting({ ...setting, hours: e.target.value })} className="mx-1 w-20 rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 text-slate-100" /> working hours</label>
          <label className="block space-y-1 text-xs text-slate-300"><span>The text to send. {'{{businessName}}'} and {'{{firstName|there}}'} are filled in.</span><textarea rows={3} maxLength={480} value={setting.text} onChange={(e) => setSetting({ ...setting, text: e.target.value })} className="w-full rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-slate-100" /></label>
          <p className="text-[11px] text-slate-400">Working hours are the ones in Management → Business set-up, under ticket targets, or 9 to 5 on weekdays if there aren’t any. The whole team shares these settings.</p>
          <button className={`${btn} bg-emerald-600 text-white hover:bg-emerald-500`}>Save</button>
        </form>
      )}

      {phone.ready && !waiting.length && (
        <p className="rounded-xl border border-dashed border-slate-800 p-8 text-center text-xs text-slate-400">{connected || back.length ? 'Nobody’s waiting to be rung back.' : 'Nothing here yet. Missed calls arrive from your phone system once incoming calls are connected, under Ring.'}</p>
      )}
      <ul className="space-y-2">{waiting.map((m) => {
        const due = ringBackBy(m, setup.hours, phone.open, phone.holidays), late = due < phone.now, c = m.contact;
        const words = fillMerge(setup.text, mergeValues({ name: c?.name || '', company: c?.company, email: c?.email || '' } as any, { senderName: currentUser, businessName: business })), links = textLinks(m.phone, words);
        return (
          <li key={m.key} className={`rounded-xl border bg-slate-900/60 p-4 ${late ? 'border-rose-500/50' : 'border-slate-800'}`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                {c ? <button onClick={() => onOpenContact(c)} className="break-words text-left text-sm font-bold text-slate-100 hover:underline">{c.name}{c.company ? ` (${c.company})` : ''}</button> : <h4 className="break-words text-sm font-bold text-slate-100">{m.name}</h4>}
                <p className="font-mono text-xs text-slate-300">{m.phone || 'They hid their number'}</p>
                <p className="mt-1 text-xs text-slate-400">{m.calls.length > 1 ? `Rang ${m.calls.length} times, last ${when(m.last)}` : `Rang ${when(m.first)}`}{m.tries ? `. Rung back ${m.tries === 1 ? 'once' : `${m.tries} times`} without getting through` : ''}{m.texted ? (ours ? '. Texted' : '. Text opened') : ''}</p>
                {m.messages.map((v) => <div key={v.id} className="mt-2"><Voicemail message={v} /></div>)}
                {!m.sure && <p className="mt-1 text-xs text-amber-300">Your phone system didn’t say whether anyone answered. If someone did, press Dealt with.</p>}
                <p className={`mt-1 text-xs font-semibold ${late ? 'text-rose-300' : 'text-slate-300'}`}>{late ? 'Late: should have been rung by' : 'Ring by'} {showDue(due, phone.now)}{m.taken ? ` · ${m.taken.by === currentUser ? 'You’re' : `${m.taken.by} is`} ringing them` : ''}</p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {m.phone && <button disabled={busy} onClick={() => run(async () => onRing(c ?? await addCaller(m.phone, m.name === 'Unknown caller' ? undefined : m.name)))} className={`${btn} bg-emerald-600 text-white hover:bg-emerald-500`}>{c ? <Phone className="h-3.5 w-3.5" /> : <UserPlus className="h-3.5 w-3.5" />} {c ? 'Ring back' : 'Add as a lead and ring'}</button>}
                {m.taken?.by !== currentUser && <button onClick={() => run(() => notePerson(m, 'taken', currentUser))} className={quiet}><Hand className="h-3.5 w-3.5" /> I’ll do it</button>}
                {links && ours && <button aria-expanded={texting === m.key} onClick={() => setTexting(texting === m.key ? '' : m.key)} className={quiet}><MessageSquare className="h-3.5 w-3.5" /> Text</button>}
                {links && !ours && <a href={links.sms} onClick={() => run(() => notePerson(m, 'texted', currentUser))} className={quiet}><MessageSquare className="h-3.5 w-3.5" /> Text</a>}
                {links && <a href={links.whatsapp} target="_blank" rel="noopener noreferrer" onClick={() => run(() => notePerson(m, 'texted', currentUser))} className={quiet}><MessageCircle className="h-3.5 w-3.5" /> WhatsApp</a>}
                <button onClick={() => run(() => notePerson(m, 'done', currentUser))} className={quiet}><Check className="h-3.5 w-3.5" /> Dealt with</button>
              </div>
            </div>
            {texting === m.key && <TextBox to={m.phone} start={words} onClose={() => setTexting('')} onSent={async (ref, text) => { await notePerson(m, 'texted', currentUser); await recordOurText({ to: m.phone, name: c?.name || m.name, contactId: c?.id, text, ref, by: currentUser }); }} />}
          </li>
        );
      })}</ul>
      {waiting.length > 0 && <p className="text-[11px] text-slate-400">{ours ? 'Texts go from your business’s number, and replies come to the customer inbox. WhatsApp opens' : 'Text and WhatsApp open'} your own app with the words ready. You press send, and Biscuit CRM can’t see whether you did.</p>}
      {back.length > 0 && <details className="text-xs"><summary className="cursor-pointer text-slate-300">Got back to ({back.length})</summary><ul className="mt-2 space-y-1.5 border-l border-slate-800 pl-3">{back.slice(0, 50).map((b) => <li key={`${b.key}-${b.backAt}`} className="text-slate-400"><b className="text-slate-300">{b.name === 'Unknown caller' ? b.phone : b.name}</b> rang {when(b.first)}. {b.how === 'rang_again' ? HOW.rang_again : `${b.by || 'Someone'} ${HOW[b.how]}`} {when(b.backAt)}.</li>)}</ul></details>}
    </div>
  );
}
