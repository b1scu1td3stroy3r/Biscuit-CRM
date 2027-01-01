'use client';

// Telephony: click-to-dial through the computer's dialler or softphone, the
// live call console (timer, outcome, notes, recording), and the connection to
// the business's own phone system for incoming-call screen pops.

import { locale } from '../packages/storage/src/country';
import { ourBankHolidays } from '../packages/storage/src/leaveSettings';
import { FollowUpDone, NEXT_STEPS, NextStep, applyFollowUp, planFollowUp, suggestedNextStep } from '../packages/storage/src/callFollowUp';
import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Circle, Loader2, Mic, Phone, PhoneCall, PhoneIncoming, PhoneOff, Radio, ShieldAlert, Square } from 'lucide-react';
import { Contact, db, EmployeeProfile } from '../packages/storage/src/db';
import { CALL_LOG_OUTCOME, dialUrl, DialProtocol, safeProtocol, toE164 } from '../packages/storage/src/telephony';
import { ActiveRecording, recordingFileName, recordingSupported, SavedRecording, saveRecordingToGoogleDrive, saveRecordingToOneDrive, startCallRecording } from '../packages/storage/src/callRecorder';
import { dispatchTestScreenPop, loadRelaySettings, onRelayStatus, relayStatus, RelayStatus, saveRelaySettings, testRelay } from '../packages/storage/src/relayClient';
import { getGoogleSession, ensureGoogleSession } from '../packages/storage/src/googleSession';
import { ensureMicrosoftSession } from '../packages/storage/src/microsoftSync';
import CallScamHelper from './CallScamHelper';
import CallBrief from './CallBrief';
import { keepCall, keptCall } from '../packages/storage/src/liveCall';
import type { Sees } from '../packages/storage/src/callBrief';
import { isUnproven } from '../packages/storage/src/scamDomains';
import { Transcriber, Transcript, transcribe } from '../packages/storage/src/callTranscriber';
import { CallRules, dropEchoes, figuresOf, Line, livePrompts, Scorecard } from '../packages/storage/src/callReview';
import { loadCards, loadRules, saveReview, sideName } from '../packages/storage/src/callReviewStore';
import { SpeechNote, useSpeech } from './SpeechSetup';
import { CallCampaign, CampaignPerson, loadNext, recordCampaignCall, setNoCalls } from '../packages/storage/src/callCampaigns';
import { fillMerge, mergeValues } from '../packages/storage/src/marketing';
import { loadInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import RingBack, { usePhone } from './RingBack';
import PhoneSystem, { usePhonePlan } from './PhoneSystem';
import { callFromUs } from '../packages/storage/src/phoneLine';
import CallCampaigns, { sayWhy } from './CallCampaigns';
import CallFigures from './CallFigures';

interface TelephonyDeskProps {
  contacts: Contact[];
  onOpenContact: (contact: Contact) => void;
  currentUser: string;
  me: EmployeeProfile | null;
  /** Opens a call in Biscuit Intelligence. */
  onOpenReview: (id: string) => void;
  sees: Sees;
  /** Told when a call starts and ends, so it carries on while they use another screen. */
  onLive?: (call: { name: string; startedAt: number } | null) => void;
  /** What can be done for a customer during a call. Each is left out if this person can't. */
  onQuote?: (contact: Contact) => void;
  onInvoice?: (contact: Contact) => void;
  onPayment?: (contact: Contact) => void;
}

type Outcome = keyof typeof CALL_LOG_OUTCOME;
type OnList = { campaign: CallCampaign; person: CampaignPerson };
type Tab = 'ring' | 'back' | 'campaigns' | 'figures' | 'system';

const PROTOCOL_KEY = 'biscuit_crm_cti_protocol', MINE_KEY = 'biscuit_crm_my_phone';

/** Gives way to what was logged once the call ends. */
const PICKED_UP = 'The page was refreshed, so your call and notes were picked back up. If you were recording or listening, start that again.';

export default function TelephonyDesk({ contacts, onOpenContact, currentUser, me, onOpenReview, sees, onLive, onQuote, onInvoice, onPayment }: TelephonyDeskProps) {
  const [protocol, setProtocol] = useState<DialProtocol | 'ours'>('tel');
  const plan = usePhonePlan(), myPhones = plan ? [...new Map(plan.teams.flatMap((t) => t.people).map((p) => [p.phone, p])).values()] : [];
  const [mine, setMine] = useState('');
  const [active, setActive] = useState<{ contact: Contact; direction: 'Outbound' | 'Inbound'; startedAt: number; from?: OnList } | null>(null);
  const [tab, setTab] = useState<Tab>('ring');
  const phone = usePhone(contacts);
  const [noCalls, setNoCallsAsked] = useState(false);
  /** The next person on a campaign, when Biscuit couldn't ring them straight away. */
  const [upNext, setUpNext] = useState<{ contact: Contact; from: OnList } | null>(null);
  const [business, setBusiness] = useState('us');
  useEffect(() => { loadInvoiceSettings().then((s) => setBusiness(s.company.name || 'us')).catch(() => {}); }, []);
  const [seconds, setSeconds] = useState(0);
  const [outcome, setOutcome] = useState<Outcome>('Connected');
  const [notes, setNotes] = useState('');
  const [nextStep, setNextStep] = useState<NextStep>('quote');
  const [nextStepTouched, setNextStepTouched] = useState(false);
  const [followUpOn, setFollowUpOn] = useState('');
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [search, setSearch] = useState('');
  /** Who the scam help is about. It outlasts the call, so it can be reported. */
  const [feelsOff, setFeelsOff] = useState<{ contact: Contact; direction: 'Outbound' | 'Inbound' } | null>(null);

  // Recording
  const [consent, setConsent] = useState(false);
  const [includeComputerSound, setIncludeComputerSound] = useState(true);
  const recording = useRef<ActiveRecording | null>(null);
  const [recState, setRecState] = useState<'idle' | 'starting' | 'recording' | 'saving'>('idle');
  const [bothSides, setBothSides] = useState(false);
  const [saved, setSaved] = useState<SavedRecording | null>(null);

  // Writing it down
  const speech = useSpeech();
  const canWrite = speech.support?.state === 'ready' && me?.id != null;
  const [writeDown, setWriteDown] = useState(false);
  const [keepAudio, setKeepAudio] = useState(true);
  const [cards, setCards] = useState<Scorecard[]>([]);
  const [cardId, setCardId] = useState('');
  const rules = useRef<CallRules | null>(null);
  const writer = useRef<{ t: Transcriber; startedAt: number } | null>(null);
  const written = useRef<(Transcript & { seconds: number }) | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [writing, setWriting] = useState(false);
  const [reviewId, setReviewId] = useState<string | null>(null);
  useEffect(() => { Promise.all([loadCards(), loadRules()]).then(([c, r]) => { setCards(c); setCardId((id) => id || c[0].id); rules.current = r; }).catch(() => {}); }, []);

  // Relay
  const [relay, setRelay] = useState(() => loadRelaySettings() || { url: '', pullToken: '', storageKey: '' });
  const [status, setStatus] = useState<RelayStatus>(relayStatus());
  const [relayBusy, setRelayBusy] = useState(false);

  useEffect(() => {
    const how = localStorage.getItem(PROTOCOL_KEY);
    setProtocol(how === 'ours' ? 'ours' : safeProtocol(how));
    setMine(localStorage.getItem(MINE_KEY) || '');
    return onRelayStatus(setStatus);
  }, []);

  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setSeconds(Math.floor((Date.now() - active.startedAt) / 1000)), 1000);
    return () => clearInterval(t);
  }, [active]);

  // Don't leave a microphone open if the screen closes mid-call.
  useEffect(() => () => { writer.current?.t.stop(); recording.current?.cancel(); }, []);
  const live = useRef(onLive);
  live.current = onLive;
  const calling = useRef(false);
  useEffect(() => {
    if (active) { calling.current = true; live.current?.({ name: active.contact.company || active.contact.name, startedAt: active.startedAt }); }
    else if (calling.current) { calling.current = false; keepCall(null); live.current?.(null); }
  }, [active]);
  useEffect(() => {
    if (active?.contact.id != null) keepCall({ contactId: active.contact.id, name: active.contact.company || active.contact.name, direction: active.direction, startedAt: active.startedAt, from: active.from, notes, outcome, nextStep, nextStepTouched, followUpOn, noCalls });
  }, [active, notes, outcome, nextStep, nextStepTouched, followUpOn, noCalls]);
  // Pick a call back up after the page was refreshed.
  useEffect(() => {
    const k = keptCall();
    if (!k) return;
    let on = true;
    db.contacts.get(k.contactId).then((contact) => {
      if (!on || calling.current) return;
      if (!contact || contact.isDeleted) { keepCall(null); live.current?.(null); return; }
      setNotes(k.notes); setNextStep(k.nextStep as NextStep); setNextStepTouched(k.nextStepTouched); setFollowUpOn(k.followUpOn); setNoCallsAsked(k.noCalls);
      if (Object.hasOwn(CALL_LOG_OUTCOME, k.outcome)) setOutcome(k.outcome as Outcome);
      setSeconds(Math.floor((Date.now() - k.startedAt) / 1000));
      setActive({ contact, direction: k.direction, startedAt: k.startedAt, from: k.from });
      setNotice({ kind: 'ok', text: PICKED_UP });
    }).catch(() => {});
    return () => { on = false; };
  }, []);
  useEffect(() => () => live.current?.(null), []);
  /** Calls are started from the list below it, so its panel would be off the top of the screen. */
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => { if (active) panel.current?.scrollIntoView({ block: 'start' }); }, [active]);

  const startCall = (contact: Contact, direction: 'Outbound' | 'Inbound', from?: OnList) => {
    setActive({ contact, direction, startedAt: Date.now(), from });
    setUpNext(null);
    setNoCallsAsked(false);
    setNextStep('quote');
    setNextStepTouched(false);
    setFollowUpOn('');
    setFeelsOff(null);
    setSeconds(0);
    setNotes('');
    setOutcome('Connected');
    setConsent(false);
    setSaved(null);
    setNotice(null);
    setLines([]);
    setReviewId(null);
    written.current = null;
  };

  const dial = (contact: Contact, from?: OnList) => {
    const url = contact.phone ? dialUrl(protocol === 'ours' ? 'tel' : protocol, contact.phone) : null;
    if (!url) {
      setNotice({ kind: 'error', text: `${contact.name}'s number doesn't look valid. Edit it on their record.` });
      return;
    }
    startCall(contact, 'Outbound', from);
    if (protocol === 'ours' && plan) {
      const me = myPhones.find((p) => p.phone === mine)?.phone;
      setNotice({ kind: 'ok', text: 'Your phone’s about to ring. Pick up and press 1, and Biscuit CRM rings your customer from the business’s number.' });
      (me ? callFromUs(contact.phone!, me) : Promise.reject(new Error('Choose which phone is yours, under Click to dial.'))).catch((e) => { setActive(null); setNotice({ kind: 'error', text: e instanceof Error ? e.message : String(e) }); });
      return;
    }
    // An anchor click hands tel:/callto:/sip: links to the dialler without leaving Biscuit.
    const a = document.createElement('a');
    a.href = url;
    a.rel = 'noopener';
    a.click();
  };

  const write = canWrite && writeDown, keep = keepAudio || !write;
  const startRecording = async () => {
    setRecState('starting');
    setNotice(null);
    try {
      const r = await startCallRecording(includeComputerSound, keep);
      recording.current = r;
      setBothSides(r.bothSides);
      if (write) {
        try {
          const t = await transcribe(r.sound, { onLines: setLines, onStop: (why) => { setWriting(false); setNotice({ kind: 'error', text: why }); } });
          writer.current = { t, startedAt: Date.now() };
          setWriting(true);
        } catch (err) {
          // Carry on recording if there's something to record; otherwise there's no point holding the microphone.
          if (!keep) { recording.current = null; r.cancel(); throw err; }
          setNotice({ kind: 'error', text: `${err instanceof Error ? err.message : 'The call couldn’t be written down.'} It’s still being recorded.` });
        }
      }
      setRecState('recording');
      if (includeComputerSound && !r.bothSides) {
        setNotice({ kind: 'error', text: 'Recording your microphone only: the computer’s sound wasn’t shared, so the other person won’t be on the recording. Stop and try again, ticking “Share system audio” (or “Share tab audio”).' });
      }
    } catch (err) {
      setRecState('idle');
      setNotice({ kind: 'error', text: err instanceof Error && err.name === 'NotAllowedError' ? 'Microphone access was blocked. Allow it in the browser’s address bar, then try again.' : err instanceof Error ? err.message : 'Recording could not start.' });
    }
  };

  /** Stops recording and saves to the business's own cloud. Returns what was saved. */
  const stopRecording = async (): Promise<SavedRecording | null> => {
    const r = recording.current;
    if (!r || !active) return null;
    recording.current = null;
    setRecState('saving');
    // The words first: stopping the recording closes the sound they come from.
    if (writer.current) {
      const w = writer.current;
      writer.current = null;
      written.current = { ...(await w.t.stop()), seconds: Math.round((Date.now() - w.startedAt) / 1000) };
      setLines(written.current.lines);
      setWriting(false);
    }
    const blob = await r.stop();
    if (!r.keepsAudio) { setRecState('idle'); return null; }
    const name = recordingFileName(active.contact.name, r.startedAt, r.mimeType);
    try {
      let result: SavedRecording | null = null;
      const google = getGoogleSession() || (await ensureGoogleSession().catch(() => null));
      if (google) {
        result = await saveRecordingToGoogleDrive(google.accessToken, blob, name);
      } else {
        const ms = await ensureMicrosoftSession().catch(() => null);
        if (ms) result = await saveRecordingToOneDrive(ms.accessToken, blob, name);
      }
      if (!result) {
        // No cloud connected: give the file to the person rather than lose it.
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = name;
        a.click();
        URL.revokeObjectURL(url);
        setNotice({ kind: 'error', text: 'Google Drive or OneDrive isn’t connected, so the recording was downloaded to this computer instead.' });
      } else {
        setSaved(result);
        setNotice({ kind: 'ok', text: `Recording saved to ${result.provider === 'google' ? 'Google Drive (Biscuit Call Recordings)' : 'OneDrive (Biscuit app folder, Recordings)'}.` });
      }
      setRecState('idle');
      return result;
    } catch (err) {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
      setRecState('idle');
      setNotice({ kind: 'error', text: `${err instanceof Error ? err.message : 'Upload failed.'} The recording was downloaded to this computer so it isn’t lost.` });
      return null;
    }
  };

  const endCall = async (ringNext = false, scam = false) => {
    if (!active) return;
    // A scammer doesn't get a quote: nothing is set to follow up, whatever was chosen.
    const wrote = scam ? `${notes.trim()}${notes.trim() ? ' ' : ''}Felt like a scam, so I hung up.` : notes, step = scam ? 'none' : nextStep, result: Outcome = scam ? 'Scam call' : outcome;
    // Before saving the recording, which can take a while.
    const duration = Math.floor((Date.now() - active.startedAt) / 1000);
    const rec = recState === 'recording' ? await stopRecording() : saved;
    const { contact, direction, from } = active;
    const heldUp = recState === 'recording' || !!written.current;
    setActive(null);
    if (!contact.id) return;

    const recNote = rec ? ` Recording: ${rec.webUrl || rec.name}.` : '';
    const now = new Date().toISOString();
    const entry = `\n[CALL ${now.slice(0, 16).replace('T', ' ')} · ${direction} · ${duration}s] ${result}, by ${currentUser}. ${wrote || 'No notes.'}${recNote}`;
    // Read again: a note may have been added during the call.
    const internalNotes = `${(await db.contacts.get(contact.id))?.internalNotes || ''}${entry}`;

    const callLogId = await db.callLogs.add({
      contactId: contact.id,
      contactName: contact.name,
      companyName: contact.company,
      phoneNumber: contact.phone || '',
      callerName: currentUser,
      direction,
      durationSeconds: duration,
      outcome: CALL_LOG_OUTCOME[result],
      notes: `${wrote}${recNote}`.trim(),
      timestamp: now,
      ...(from ? { campaignId: from.campaign.id } : {}),
    });
    await db.contacts.update(contact.id, { internalNotes, lastCallDuration: duration, lastCallTimestamp: now, synced: false, updatedAt: now });
    await db.outbox.add({
      type: 'UPDATE',
      table: 'contacts',
      payload: { id: contact.id, internalNotes, lastCallDuration: duration, lastCallTimestamp: now, updatedAt: now },
      timestamp: Date.now(),
    });
    const holidays = await ourBankHolidays();
    if (noCalls) { await setNoCalls(contact.id, true, currentUser); window.dispatchEvent(new Event('biscuit-contacts-changed')); }
    // The campaign brings back anyone who didn't answer, so its place on the list stands in for a task.
    if (from) await recordCampaignCall(from.person.id, CALL_LOG_OUTCOME[result], { notInterested: step === 'not_interested', noCalls }, holidays);
    const plan = planFollowUp(contact, noCalls ? 'none' : step, { today: now, dueOn: followUpOn || undefined, assignee: currentUser, bankHolidays: holidays });
    const done = await applyFollowUp(contact.id, plan).catch(() => ({} as FollowUpDone));
    const said = written.current;
    written.current = null;
    setLines([]);
    if (said && me?.id != null) {
      await saveReview({ lines: said.lines, spans: said.spans, seconds: said.seconds, source: 'live', at: now, callLogId, contactId: contact.id, contactName: contact.name, employee: me, cardId, recordingUrl: rec?.webUrl })
        .then((r) => setReviewId(r.id), (err) => setNotice({ kind: 'error', text: `The call is logged. ${err instanceof Error ? err.message : 'What was said couldn’t be saved.'}` }));
    }
    const extra = [done.taskId ? `task added: ${plan.task!.title}, due ${plan.task!.dueDate}` : '', done.stage ? `moved to ${done.stage}` : '', done.left ? `not moved to ${plan.stage} yet, still to do: ${done.left.join(', ')}` : ''].filter(Boolean).join('; ');
    setNextStepTouched(false);
    setFollowUpOn('');
    const logged = `Call with ${contact.name} logged (${duration}s)${extra ? `; ${extra}` : ''}.`;
    setNotice((n) => (n && n.text !== PICKED_UP ? n : { kind: 'ok', text: logged }));
    if (!from || !ringNext) return;
    const next = await loadNext(from.campaign.id, { id: me?.id, name: currentUser }, holidays);
    if (next.kind === 'wait') { setNotice((n) => (n?.kind === 'error' ? n : { kind: 'ok', text: `${logged} ${sayWhy(next, from.campaign)}` })); return; }
    const on = { campaign: from.campaign, person: next.person };
    // Browsers only open the dialler soon after a click. If saving took a while, or there's something to read first, they press Ring themselves.
    if (!heldUp && navigator.userActivation?.isActive !== false) dial(next.contact, on);
    else setUpNext({ contact: next.contact, from: on });
  };

  const saveRelay = async () => {
    setRelayBusy(true);
    const s = { url: relay.url.trim(), pullToken: relay.pullToken.trim(), storageKey: relay.storageKey.trim() };
    const problem = await testRelay(s);
    setRelayBusy(false);
    if (problem) {
      setNotice({ kind: 'error', text: problem });
      return;
    }
    try { saveRelaySettings(s); } catch (e: any) { return setNotice({ kind: 'error', text: e.message }); }
    setNotice({ kind: 'ok', text: 'Connected to your relay. Incoming calls will pop up on any screen while Biscuit CRM is open.' });
  };

  const fmt = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  const shown = contacts.filter((c) => !search || `${c.name} ${c.company || ''} ${c.phone || ''}`.toLowerCase().includes(search.toLowerCase()));
  const relayBase = relay.url.trim().replace(/\/+$/, '') || 'https://your-relay.workers.dev';

  // What's been covered, and what's left to ask.
  const heard = writing || lines.length ? dropEchoes(lines) : [], liveCard = cards.find((c) => c.id === cardId), took = writer.current ? (Date.now() - writer.current.startedAt) / 1000 : 0;
  const prompts = writing && liveCard ? livePrompts(heard, liveCard, took, rules.current?.competitors, figuresOf(heard, writer.current?.t.spans, took)) : [];

  return (
    <div className="space-y-6">
      {reviewId && !active && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-sky-500/30 bg-sky-500/5 p-3">
          <p className="min-w-0 flex-1 text-xs text-sky-100">That call was written down. See how it went, what they need and what you said you’d do.</p>
          <button onClick={() => onOpenReview(reviewId)} className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-sky-500">Go through it</button>
        </div>
      )}
      {notice && (
        <p role="status" className={`text-xs p-3 rounded-xl border ${notice.kind === 'ok' ? 'text-emerald-300 bg-emerald-500/5 border-emerald-500/20' : 'text-amber-300 bg-amber-500/5 border-amber-500/20'}`}>{notice.text}</p>
      )}

      {/* Live call console */}
      {active && (
        <div ref={panel} className="scroll-mt-20 p-5 rounded-2xl bg-slate-900 border border-emerald-500/40 shadow-xl space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-800">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                {active.direction === 'Inbound' ? <PhoneIncoming className="w-5 h-5" /> : <PhoneCall className="w-5 h-5" />}
              </div>
              <div>
                <span className="text-[10px] font-mono text-emerald-400 uppercase font-semibold">{active.direction} call</span>
                <h3 className="text-sm font-bold text-slate-100">{active.contact.name}{active.contact.company ? ` (${active.contact.company})` : ''}</h3>
                <p className="text-xs text-slate-400 font-mono">{toE164(active.contact.phone || '') || active.contact.phone}</p>
              </div>
            </div>
            <div className="text-right">
              <div className="text-xl font-mono font-extrabold text-emerald-400">{fmt(seconds)}</div>
              {recState === 'recording' && (
                <span className="text-[11px] text-rose-400 font-semibold inline-flex items-center gap-1"><Circle className="w-2.5 h-2.5 fill-rose-500 animate-pulse" /> {recording.current?.keepsAudio === false ? 'Writing down' : 'Recording'} {bothSides ? 'both sides' : 'your side only'}</span>
              )}
            </div>
          </div>

          {active.contact.id != null && (
            <div className="flex flex-wrap gap-2" role="group" aria-label={`Do something for ${active.contact.name}`}>
              {([['Open their record', onOpenContact], ['New quote', onQuote], ['New invoice', onInvoice], ['Take a payment', onPayment]] as const).map(([what, go]) => go && <button key={what} type="button" onClick={() => go(contacts.find((c) => c.id === active.contact.id) ?? active.contact)} className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-100 hover:bg-slate-700">{what}</button>)}
            </div>
          )}

          <CallBrief key={active.contact.id} contact={active.contact} me={me} sees={sees} start />

          <div data-quick-customer={active.contact.id} className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="text-[11px] font-semibold text-slate-400">
              Outcome
              <select value={outcome} onChange={(e) => { const o = e.target.value as Outcome; setOutcome(o); if (!nextStepTouched) setNextStep(active.from && o !== 'Connected' ? 'none' : suggestedNextStep(CALL_LOG_OUTCOME[o])); }} className="block w-full mt-1 bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-slate-200">
                <option value="Connected">Spoke with the decision maker</option>
                <option value="Voicemail">Left voicemail</option>
                <option value="Gatekeeper">Stopped at reception</option>
                <option value="Busy / No Answer">Busy or no answer</option>
                <option value="Wrong number">Wrong number</option>
                <option value="Scam call">Scam call</option>
              </select>
            </label>
            <label className="text-[11px] font-semibold text-slate-400">
              Notes
              <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Wants a quote for Q1, or type / for a quick action" className="block w-full mt-1 bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-slate-100 focus:outline-hidden focus:border-emerald-400" />
            </label>
            <label className="text-[11px] font-semibold text-slate-400">
              Next step
              <select value={nextStep} onChange={(e) => { setNextStep(e.target.value as NextStep); setNextStepTouched(true); }} className="block w-full mt-1 bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-slate-200">
                {NEXT_STEPS.map((n) => <option key={n.value} value={n.value}>{n.label}</option>)}
              </select>
            </label>
            {nextStep !== 'none' && nextStep !== 'not_interested' && (
              <label className="text-[11px] font-semibold text-slate-400">
                By (optional, next working day if blank)
                <input type="date" value={followUpOn} onChange={(e) => setFollowUpOn(e.target.value)} className="block w-full mt-1 bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-slate-200" />
              </label>
            )}
          </div>

          <label className="flex items-start gap-2 text-xs text-slate-300"><input type="checkbox" checked={noCalls} onChange={(e) => setNoCallsAsked(e.target.checked)} className="mt-0.5" /> <span>They asked not to be called again. This takes them off every sales campaign.</span></label>
          {active.from && (() => {
            const { campaign: c } = active.from, words = (t: string) => fillMerge(t, mergeValues(active.contact as any, { senderName: currentUser, businessName: business }));
            const mail = outcome === 'Voicemail';
            return (
              <section aria-label="What to say" className="space-y-1 rounded-xl border border-sky-500/30 bg-sky-500/5 p-3">
                <h4 className="text-xs font-bold text-sky-200">{mail ? 'For their voicemail' : 'What to say'} · {c.name}</h4>
                <p className="max-h-64 overflow-y-auto whitespace-pre-wrap break-words text-sm text-slate-100">{words(mail ? c.voicemail : c.script) || 'Nothing written for this campaign.'}</p>
              </section>
            );
          })()}

          {recordingSupported() && (
            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
              {recState === 'idle' && !saved && !lines.length && (
                <>
                  <label className="flex items-start gap-2 text-xs text-slate-300">
                    <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5" />
                    <span>I’ve told the other person this call is being {write ? (keep ? 'recorded and written down' : 'written down') : 'recorded'}, and why.</span>
                  </label>
                  <label className="flex items-start gap-2 text-xs text-slate-400">
                    <input type="checkbox" checked={includeComputerSound} onChange={(e) => setIncludeComputerSound(e.target.checked)} className="mt-0.5" />
                    <span>The call is on this computer (softphone, Teams, headset). Record the computer’s sound too, so both sides are captured. Your browser will ask you to share and tick “Share system audio”.</span>
                  </label>
                  {canWrite && (
                    <div className="space-y-2 rounded-lg border border-slate-800 p-2.5">
                      <label className="flex items-start gap-2 text-xs text-slate-300">
                        <input type="checkbox" checked={writeDown} onChange={(e) => setWriteDown(e.target.checked)} className="mt-0.5" />
                        <span>Write down what’s said, and show me what I haven’t asked yet. It happens on this computer. Wear headphones, or the microphone hears them too.</span>
                      </label>
                      {writeDown && (
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pl-6 text-xs text-slate-300">
                          <label className="flex items-center gap-1.5">Mark it on <select value={cardId} onChange={(e) => setCardId(e.target.value)} className="min-w-0 rounded-lg border border-slate-800 bg-slate-950 px-2 py-1">{cards.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
                          <label className="flex items-center gap-1.5"><input type="checkbox" checked={keepAudio} onChange={(e) => setKeepAudio(e.target.checked)} /> Keep the recording as well</label>
                        </div>
                      )}
                    </div>
                  )}
                  {speech.support?.state !== 'ready' && <SpeechNote speech={speech} />}
                  <button onClick={startRecording} disabled={!consent} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold">
                    <Mic className="w-3.5 h-3.5" /> {write ? (keep ? 'Record and write it down' : 'Write it down') : 'Record call'}
                  </button>
                </>
              )}
              {recState === 'starting' && <p className="text-xs text-slate-400 inline-flex items-center gap-1.5"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Starting… allow the microphone and choose what to share.</p>}
              {recState === 'recording' && (
                <button onClick={() => stopRecording()} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 text-xs font-bold">
                  <Square className="w-3.5 h-3.5" /> {recording.current?.keepsAudio === false ? 'Stop writing it down' : 'Stop and save recording'}
                </button>
              )}
              {recState === 'saving' && <p className="text-xs text-slate-400 inline-flex items-center gap-1.5"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Saving…</p>}
              {(writing || lines.length > 0) && (
                <div className="grid gap-3 border-t border-slate-800 pt-3 md:grid-cols-2">
                  <div className="min-w-0">
                    <h4 className="mb-1 text-xs font-bold text-slate-200">What’s being said</h4>
                    {!heard.length && <p className="text-xs text-amber-300">No words are getting through yet. If it stays like this, stop and check the sound.</p>}
                    <ol className="space-y-1 text-xs">{heard.slice(-6).map((l, i) => <li key={`${l.at}-${i}`} className="flex gap-2"><span className={`w-16 shrink-0 font-bold ${l.who === 'us' ? 'text-sky-300' : l.who === 'them' ? 'text-emerald-300' : 'text-slate-400'}`}>{sideName(l.who)}</span><span className="min-w-0 break-words text-slate-200">{l.text}</span></li>)}</ol>
                  </div>
                  {writing && (
                    <div role="status" className="min-w-0">
                      <h4 className="mb-1 text-xs font-bold text-slate-200">You could say next</h4>
                      {!prompts.length && <p className="text-xs text-slate-400">Nothing to add. Keep listening.</p>}
                      <ul className="space-y-2">{prompts.map((p) => <li key={p.id} className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-2 text-xs"><span className="font-semibold text-amber-200">{p.text}</span>{p.tip && <span className="block text-slate-200">{p.tip}</span>}</li>)}</ul>
                    </div>
                  )}
                </div>
              )}
              {saved && recState === 'idle' && (
                <p className="text-xs text-emerald-400 inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Saved: {saved.webUrl ? <a href={saved.webUrl} target="_blank" rel="noopener noreferrer" className="underline">{saved.name}</a> : saved.name}
                </p>
              )}
            </div>
          )}

          <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-slate-800">
            <button onClick={() => setFeelsOff(active)} className="inline-flex items-center gap-1.5 border border-amber-500/50 text-amber-200 hover:bg-amber-500/10 font-semibold px-4 py-2 rounded-lg text-xs">
              <ShieldAlert className="w-3.5 h-3.5" /> Something feels off
            </button>
            <button onClick={() => endCall()} disabled={recState === 'starting' || recState === 'saving'} className="inline-flex items-center gap-1.5 bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white font-semibold px-4 py-2 rounded-lg text-xs">
              <PhoneOff className="w-3.5 h-3.5" /> End call and log it
            </button>
            {active.from && (
              <button onClick={() => endCall(true)} disabled={recState === 'starting' || recState === 'saving'} className="inline-flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-semibold px-4 py-2 rounded-lg text-xs">
                <PhoneCall className="w-3.5 h-3.5" /> Log it and ring the next
              </button>
            )}
          </div>
        </div>
      )}

      {feelsOff && <CallScamHelper number={feelsOff.contact.phone || undefined} callerName={feelsOff.contact.name} who={feelsOff.direction === 'Inbound' ? feelsOff.contact.company || feelsOff.contact.name : undefined} numberHeld={isUnproven(feelsOff.contact) ? undefined : feelsOff.contact.phone} onHungUp={() => void endCall(false, true)} onClose={() => setFeelsOff(null)} />}

      {upNext && !active && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3">
          <p className="min-w-0 flex-1 text-xs text-emerald-100">Next on {upNext.from.campaign.name}: <b>{upNext.contact.name}</b>{upNext.contact.company ? ` (${upNext.contact.company})` : ''}</p>
          <button onClick={() => dial(upNext.contact, upNext.from)} className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-500">Ring</button>
          <button onClick={() => setUpNext(null)} className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-bold text-slate-300 hover:bg-slate-800">Stop here</button>
        </div>
      )}

      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Calls">{([['ring', 'Ring'], ['back', `Ring back${phone.waiting.length ? ` (${phone.waiting.length})` : ''}`], ['campaigns', 'Campaigns'], ['figures', 'Figures'], ['system', 'Phone system']] as const).map(([id, name]) => <button key={id} aria-pressed={tab === id} onClick={() => setTab(id)} className={`rounded-lg px-3 py-2 text-xs font-bold transition ${tab === id ? 'bg-slate-700 text-white' : id === 'back' && phone.waiting.length ? 'text-amber-300 hover:bg-slate-800' : 'text-slate-400 hover:bg-slate-800 hover:text-white'}`}>{name}</button>)}</div>
      {tab === 'back' && <RingBack phone={phone} currentUser={currentUser} connected={status.configured} busy={!!active} onRing={(c) => dial(c)} onOpenContact={onOpenContact} />}
      {tab === 'campaigns' && <CallCampaigns contacts={contacts} me={me} currentUser={currentUser} holidays={phone.holidays} busy={!!active} onRing={(c, campaign, person) => dial(c, { campaign, person })} onOpenContact={onOpenContact} />}
      {tab === 'figures' && <CallFigures contacts={contacts} phone={phone} me={me} currentUser={currentUser} />}

      {tab === 'system' && <PhoneSystem me={me} connected={status.configured} alone={!me} onRing={() => setTab('ring')} />}

      {tab === 'ring' && <>
      {/* Dialling and phone system */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-5 rounded-2xl bg-slate-900/60 border border-slate-800 space-y-3">
          <h3 className="font-bold text-slate-100 text-sm flex items-center gap-2"><Phone className="w-4 h-4 text-sky-400" /> Click to dial</h3>
          <p className="text-xs text-slate-400">Biscuit CRM hands the number, in international format, to your computer’s dialler or softphone, then times and logs the call.</p>
          <label className="text-xs text-slate-300 flex items-center gap-2">
            Open numbers with
            <select
              value={protocol}
              onChange={(e) => {
                const next = e.target.value === 'ours' ? 'ours' : safeProtocol(e.target.value);
                setProtocol(next);
                localStorage.setItem(PROTOCOL_KEY, next);
              }}
              className="min-w-0 bg-slate-950 border border-slate-800 rounded-lg px-2 py-1 text-sky-300 font-mono"
            >
              <option value="tel">tel: (phone, Teams, most softphones)</option>
              <option value="callto">callto: (Skype and some VoIP apps)</option>
              <option value="sip">sip: (SIP softphones, desk phone apps)</option>
              {plan && <option value="ours">your business’s number (rings your phone first)</option>}
            </select>
          </label>
          {protocol === 'ours' && plan && <label className="flex items-center gap-2 text-xs text-slate-300">My phone is<select value={myPhones.some((p) => p.phone === mine) ? mine : ''} onChange={(e) => { setMine(e.target.value); localStorage.setItem(MINE_KEY, e.target.value); }} className="min-w-0 rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 text-slate-100"><option value="">Choose…</option>{myPhones.map((p) => <option key={p.phone} value={p.phone}>{p.name}, {p.phone}</option>)}</select></label>}
        </div>

        <div className="p-5 rounded-2xl bg-slate-900/60 border border-slate-800 space-y-3">
          <h3 className="font-bold text-slate-100 text-sm flex items-center gap-2"><Radio className="w-4 h-4 text-indigo-400" /> Incoming call pop-ups</h3>
          <p className="text-xs text-slate-400">
            Your phone system sends each incoming call to your Biscuit CRM webhook relay; Biscuit CRM matches the number to a contact and pops their record. Set up the relay with <span className="font-mono">workers/webhook-relay</span>, then in your phone system add a webhook for incoming calls to:
          </p>
          <p className="text-[11px] font-mono text-indigo-300 break-all bg-slate-950 border border-slate-800 rounded-lg p-2">{relayBase}/in/phone/&lt;your INBOUND_TOKEN&gt;</p>
          <div className="grid grid-cols-1 gap-2">
            <input aria-label="Relay address" value={relay.url} onChange={(e) => setRelay({ ...relay, url: e.target.value })} placeholder="Relay URL, e.g. https://biscuit-webhook-relay.you.workers.dev" className="px-3 py-1.5 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-200 font-mono" />
            <input aria-label="PULL_TOKEN" value={relay.pullToken} onChange={(e) => setRelay({ ...relay, pullToken: e.target.value })} type="password" autoComplete="off" placeholder="PULL_TOKEN" className="px-3 py-1.5 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-200 font-mono" />
            <input aria-label="STORAGE_KEY" value={relay.storageKey} onChange={(e) => setRelay({ ...relay, storageKey: e.target.value })} type="password" autoComplete="off" placeholder="STORAGE_KEY" className="px-3 py-1.5 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-200 font-mono" />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={saveRelay} disabled={relayBusy || !relay.url || !relay.pullToken || !relay.storageKey} className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-bold">
              {relayBusy ? 'Checking…' : status.configured ? 'Update relay' : 'Connect relay'}
            </button>
            {status.configured && (
              <button onClick={() => { saveRelaySettings(null); setRelay({ url: '', pullToken: '', storageKey: '' }); }} className="px-3 py-1.5 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800 text-xs font-bold">
                Disconnect
              </button>
            )}
            <button onClick={() => { const c = contacts.find((x) => x.phone); dispatchTestScreenPop(c?.phone || '+447700900123', c ? undefined : 'Test caller'); }} className="px-3 py-1.5 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800 text-xs font-bold">
              Show a test pop-up
            </button>
          </div>
          <p className="text-[11px] text-slate-500">
            {status.configured
              ? status.error
                ? <span className="text-amber-400">Relay problem: {status.error}</span>
                : `Connected. Last checked ${status.lastPollAt ? new Date(status.lastPollAt).toLocaleTimeString(locale()) : 'just now'}${status.lastEventAt ? `; last call event ${new Date(status.lastEventAt).toLocaleString(locale())}` : ''}.`
              : 'Not connected yet.'}
          </p>
        </div>
      </div>

      {/* Directory */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/40 overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-800 flex flex-wrap gap-3 justify-between items-center">
          <h4 className="font-semibold text-slate-200 text-sm">Contacts</h4>
          <input aria-label="Search contacts to ring" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, company or number" className="px-3 py-1.5 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-200 w-64" />
        </div>
        <table className="w-full text-left text-sm text-slate-300">
          <thead className="bg-slate-900/80 text-xs uppercase text-slate-400 border-b border-slate-800">
            <tr>
              <th className="px-5 py-3">Contact</th>
              <th className="px-5 py-3">Number</th>
              <th className="px-5 py-3">Last call</th>
              <th className="px-5 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800">
            {shown.length === 0 ? (
              <tr><td colSpan={4} className="px-5 py-8 text-center text-xs text-slate-500">{contacts.length ? 'No contacts match.' : 'No contacts yet.'}</td></tr>
            ) : (
              shown.map((c) => {
                const valid = !!(c.phone && toE164(c.phone));
                return (
                  <tr key={c.id} className="hover:bg-slate-800/30">
                    <th scope="row" className="px-5 py-3">
                      <button onClick={() => onOpenContact(c)} className="font-semibold text-slate-100 hover:underline text-left">{c.name}</button>
                      <div className="text-[11px] text-slate-400">{c.company || 'Private'} · <span className="font-mono text-emerald-400">{c.accountNumber}</span></div>
                    </th>
                    <td className="px-5 py-3 font-mono text-xs">
                      {c.phone ? <span className={valid ? 'text-sky-400' : 'text-amber-400'}>{valid ? toE164(c.phone) : `${c.phone} (check number)`}</span> : <span className="text-slate-500">No number</span>}
                      {c.noCalls && <span className="mt-0.5 block font-sans text-[11px] text-amber-300">Asked not to be called ({new Date(c.noCalls.at).toLocaleDateString(locale())}) <button onClick={() => { if (window.confirm(`Has ${c.name} told you they’re happy to be called?`)) void setNoCalls(c.id!, false, currentUser).then(() => window.dispatchEvent(new Event('biscuit-contacts-changed'))); }} className="underline">They’re happy to be now</button></span>}
                    </td>
                    <td className="px-5 py-3 text-xs text-slate-400 font-mono">{c.lastCallTimestamp ? `${c.lastCallDuration || 0}s, ${new Date(c.lastCallTimestamp).toLocaleDateString(locale())}` : 'Never'}</td>
                    <td className="px-5 py-3 text-right space-x-1.5 whitespace-nowrap">
                      <button onClick={() => startCall(c, 'Inbound')} disabled={!!active} className="px-2.5 py-1.5 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800 disabled:opacity-40 text-xs" title="Log an incoming call from this contact">
                        Log incoming
                      </button>
                      <button onClick={() => dial(c)} disabled={!valid || !!active} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-semibold text-xs">
                        <Phone className="w-3.5 h-3.5" /> Call
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      </>}
    </div>
  );
}
