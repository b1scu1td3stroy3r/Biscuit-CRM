'use client';

// Watches the business's webhook relay for incoming calls and pops the
// caller's record, on whichever screen is open. Polls every 5 seconds while
// the tab is visible; does nothing until the relay is set up in Telephony.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { PhoneIncoming, ShieldAlert, UserPlus, X } from 'lucide-react';
import { locale } from '../packages/storage/src/country';
import CallScamHelper from './CallScamHelper';
import { isUnproven } from '../packages/storage/src/scamDomains';
import { Contact, db } from '../packages/storage/src/db';
import { pullRelayEvents } from '../packages/storage/src/edgeWorkerRelay';
import { applyUnsubscribeEvent } from '../packages/storage/src/unsubscribes';
import { emit, loadRelaySettings, relayStatus } from '../packages/storage/src/relayClient';
import { findContactByNumber, isMissedCall, parseCallEvent, shouldScreenPop } from '../packages/storage/src/telephony';
import { keepLineEvent } from '../packages/storage/src/phoneLine';
import { addCaller, keepPhoneEvent } from '../packages/storage/src/missedCalls';
import { isSample, workspaceIsCurrent } from '../packages/storage/src/workspace';

interface Pop {
  key: string;
  callId?: string;
  phone: string;
  callerName?: string;
  contact?: Contact;
  at: string;
  test?: boolean;
  missed?: boolean;
  /** The colleague who took it. */
  by?: string;
}

interface Props {
  contacts: Contact[];
  onOpenContact: (contact: Contact) => void;
  currentUser: string;
}

const POLL_MS = 5000;

export default function InboundCallWatcher({ contacts, onOpenContact, currentUser }: Props) {
  const [pops, setPops] = useState<Pop[]>([]);
  const [worry, setWorry] = useState<Pop | null>(null);
  const contactsRef = useRef(contacts);
  contactsRef.current = contacts;
  const busy = useRef(false);

  const addPop = useCallback((p: Omit<Pop, 'key' | 'contact'>) => {
    const contact = findContactByNumber(contactsRef.current, p.phone);
    setPops((list) => {
      if (p.callId && list.some((x) => x.callId === p.callId)) return p.by ? list.map((x) => (x.callId === p.callId ? { ...x, by: p.by } : x)) : list;
      return [{ ...p, contact, key: `${p.callId || p.phone}-${p.at}` }, ...list].slice(0, 3);
    });
  }, []);

  const poll = useCallback(async () => {
    const settings = loadRelaySettings();
    // Collecting an event deletes it from the relay, so never into the sample business or, if another tab has switched account, the wrong one.
    if (isSample() || !workspaceIsCurrent()) return;
    if (!settings || busy.current || document.visibilityState !== 'visible') return;
    busy.current = true;
    try {
      let lastEventAt = relayStatus().lastEventAt;
      await pullRelayEvents(settings, async (event) => {
        if (!workspaceIsCurrent()) throw new Error('This browser has switched account.');
        lastEventAt = event.receivedAt;
        // Unsubscribe link clicks from campaign emails come through the same relay.
        if (event.source === 'unsubscribe') { await applyUnsubscribeEvent(event.body, event.receivedAt); return; }
        if (await keepLineEvent(event.source, event.body, event.receivedAt)) return;
        const call = parseCallEvent(event.body, event.contentType);
        if (!call) return;
        // Kept first, so a missed call is on the list to ring back whatever happens to its pop-up.
        await keepPhoneEvent(call, event.receivedAt);
        if (call.status === 'ended') {
          // The call is over: drop its pop if it is still showing, or say it was missed.
          if (call.callId) setPops((list) => (call.missed ? list.map((x) => (x.callId === call.callId ? { ...x, missed: true } : x)) : list.filter((x) => x.callId !== call.callId)));
          return;
        }
        if (shouldScreenPop(call)) addPop({ callId: call.callId, phone: call.from, callerName: call.callerName, at: event.receivedAt, missed: isMissedCall(event.receivedAt), by: call.by });
      });
      emit({ configured: true, lastPollAt: new Date().toISOString(), lastEventAt, error: null });
    } catch (err) {
      emit({ ...relayStatus(), configured: true, lastPollAt: new Date().toISOString(), error: err instanceof Error ? err.message : 'Relay error.' });
    } finally {
      busy.current = false;
    }
  }, [addPop]);

  useEffect(() => {
    emit({ ...relayStatus(), configured: !!loadRelaySettings() });
    poll();
    const timer = setInterval(poll, POLL_MS);
    const onSettings = () => poll();
    const onTest = (e: Event) => {
      const d = (e as CustomEvent).detail || {};
      if (d.phone) addPop({ phone: d.phone, callerName: d.callerName, at: new Date().toISOString(), test: true });
    };
    window.addEventListener('biscuit-relay-settings', onSettings);
    window.addEventListener('biscuit-test-screen-pop', onTest);
    document.addEventListener('visibilitychange', onSettings);
    return () => {
      clearInterval(timer);
      window.removeEventListener('biscuit-relay-settings', onSettings);
      window.removeEventListener('biscuit-test-screen-pop', onTest);
      document.removeEventListener('visibilitychange', onSettings);
    };
  }, [poll, addPop]);

  const logInbound = async (pop: Pop, contact: Contact) => {
    if (pop.test || !contact.id) return;
    await db.callLogs.add({
      contactId: contact.id,
      contactName: contact.name,
      companyName: contact.company,
      phoneNumber: pop.phone,
      callerName: pop.by || currentUser,
      direction: 'Inbound',
      durationSeconds: 0,
      outcome: pop.missed ? 'Busy / No Answer' : 'Spoke with DM',
      notes: pop.missed ? 'Missed call.' : 'Inbound call answered from screen pop.',
      timestamp: pop.at,
    });
  };

  const open = async (pop: Pop) => {
    setPops((list) => list.filter((x) => x.key !== pop.key));
    let contact = pop.contact;
    if (!contact) {
      contact = await addCaller(pop.phone, pop.callerName);
    }
    await logInbound(pop, contact);
    onOpenContact(contact);
  };

  // Kept apart from the pop-ups: a caller hanging up clears theirs, but not the advice being read.
  const helper = worry && <CallScamHelper number={worry.phone} callerName={worry.callerName} who={worry.contact?.company || worry.contact?.name} numberHeld={isUnproven(worry.contact) ? undefined : worry.contact?.phone} onClose={() => setWorry(null)} />;
  if (!pops.length) return helper || null;

  return (
    <>
    {helper}
    <div className="fixed top-4 right-4 z-50 space-y-2 w-[22rem] max-w-[calc(100vw-2rem)]">
      {pops.map((p) => (
        <div key={p.key} role="alert" className="p-4 rounded-xl bg-slate-900 border-2 border-indigo-500 shadow-2xl">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-full bg-indigo-500 text-white">
              <PhoneIncoming className="w-4 h-4" />
            </div>
            <div className="flex-1 min-w-0">
              <span className="text-[10px] font-bold text-indigo-300 uppercase tracking-wider">{p.test ? 'Test call' : p.missed ? `Missed call, ${new Date(p.at).toLocaleString(locale(), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : 'Incoming call'}</span>
              <h4 className="text-sm font-bold text-white truncate">{p.contact?.name || p.callerName || 'Unknown caller'}</h4>
              <p className="text-xs text-slate-400 font-mono truncate">
                {p.phone}
                {p.contact?.company ? ` · ${p.contact.company}` : ''}
                {p.contact?.accountNumber ? ` · ${p.contact.accountNumber}` : ''}
              </p>
              {p.by && <p className="text-xs font-semibold text-emerald-300">{p.by} took it</p>}
            </div>
            <button onClick={() => setPops((l) => l.filter((x) => x.key !== p.key))} className="text-slate-500 hover:text-white" aria-label="Dismiss">
              <X className="w-4 h-4" />
            </button>
          </div>
          {p.contact && !p.missed && <p className="mt-2 text-[11px] text-slate-400">Caller ID can be faked. If they ask for money, codes or access, ring back.</p>}
          <div className="mt-3 flex justify-end gap-2">
            {!p.missed && <button onClick={() => setWorry(p)} className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/50 px-3 py-1.5 text-xs font-bold text-amber-200 hover:bg-amber-500/10"><ShieldAlert className="h-3.5 w-3.5" /> Feels off</button>}
            <button onClick={() => open(p)} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-emerald-500 hover:bg-emerald-400 text-slate-950">
              {p.contact ? 'Open record' : <><UserPlus className="w-3.5 h-3.5" /> Add as new contact</>}
            </button>
          </div>
        </div>
      ))}
    </div>
    </>
  );
}
