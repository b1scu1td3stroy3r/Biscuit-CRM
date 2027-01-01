'use client';

import { ukTax } from '../packages/storage/src/homeCurrency';
import { chargesTax, codesFor, taxLabel, usualCode } from '../packages/storage/src/vat';
import { locale, inUK } from '../packages/storage/src/country';
import { CustomerDocuments } from './DocumentsDesk';
import { ourBankHolidays } from '../packages/storage/src/leaveSettings';
import { NEXT_STEPS, NextStep, applyFollowUp, planFollowUp, suggestedNextStep } from '../packages/storage/src/callFollowUp';
import React, { useState, useEffect, useRef } from 'react';
import { 
  Handshake, X, Building2, User, Mail, Phone, PhoneCall, MapPin, Hash, CheckCircle2, 
  Clock, ArrowRight, ShieldCheck, FileText, Calendar, Plus, RefreshCw, AlertCircle
} from 'lucide-react';
import { Contact, CallLog, db, EmployeeProfile } from '../packages/storage/src/db';
import { CustomerSteps } from './SalesSteps';
import { CoveredBy } from './Territories';
import { findSelf } from '../packages/storage/src/selfProfile';
import { stepsLeft } from '../packages/storage/src/salesStepStore';
import { OwnFieldsCard } from './OwnFields';
import { LockedDetails } from './LockedDetails';
import { BoardItems } from './BoardItems';
import { stepLabel } from '../packages/storage/src/salesSteps';
import { LeadReasons } from './LeadScore';
import { CustomerRivals } from './Competitors';
import CallBrief from './CallBrief';
import type { Sees } from '../packages/storage/src/callBrief';
import { ReferredBy } from './Referrals';
import { PartnerOf } from './Partners';
import { CustomerLoyalty } from './LoyaltyPanel';
import { CustomerSurveys } from './Surveys';
import ContactPaste from './ContactPaste';
import { CustomerEmails } from './Mailbox';
import { MessageThem } from './ChatApps';
import { CompanyCard } from './CompanyDetails';
import { CustomerDeals } from './Deals';
import { CustomerPortalCard } from './CustomerPortal';
import { addCustomerNote } from '../packages/storage/src/customerNotes';
import EmailCustomer from './EmailCustomer';
import { QuickButton } from './QuickType';
import RecordTalk from './RecordTalk';
import { dialUrl } from '../packages/storage/src/telephony';

interface DealDetailDrawerProps {
  /** Opens the channel shared with them, making it the first time. */
  onTalk?: (contact: Contact) => void;
  contact: Contact | null;
  isOpen: boolean;
  onClose: () => void;
  onAdvanceStage: (contact: Contact) => void;
  /** Moves them straight to a stage, if their sales steps allow it. */
  onMoveTo: (contact: Contact, to: Contact['stage']) => Promise<unknown>;
  onContactUpdated: () => void;
  /** Raises a sales order without a quote, for people who sell. */
  onOrder?: (contact: Contact) => void;
  /** Who is logging calls (shown as the caller and given any follow-up task). */
  currentUser?: string;
  me: EmployeeProfile | null;
  /** Which screens they have, so nothing shows here that they couldn't see there. */
  sees: Sees;
}

const STAGES = [
  'Prospect',
  'Lead',
  'Callback',
  'Sales',
  'Procurement',
  'Logistics',
  'Customer Service',
  'Winback'
] as const;

export default function DealDetailDrawer({
  contact,
  isOpen,
  onClose,
  onAdvanceStage,
  onMoveTo,
  onTalk,
  me,
  sees,
  onContactUpdated,
  onOrder,
  currentUser = '',
}: DealDetailDrawerProps) {
  const [activeTab, setActiveTab] = useState<'overview' | 'notes' | 'milestones'>('overview');
  const [enableCreativeSignoffs, setEnableCreativeSignoffs] = useState<boolean>(false);

  useEffect(() => {
    let isMounted = true;
    async function loadIndustrySettings() {
      try {
        const setting = await db.settings.get('biscuit_industry_modules');
        if (setting && setting.value && isMounted) {
          const isEnabled = Boolean(
            setting.value.enableCreativeSignoffs || setting.value.industry === 'design_agency'
          );
          setEnableCreativeSignoffs(isEnabled);
          if (!isEnabled && activeTab === 'milestones') {
            setActiveTab('overview');
          }
        }
      } catch (err) {
        console.warn('Could not read biscuit_industry_modules:', err);
      }
    }
    loadIndustrySettings();
    return () => { isMounted = false; };
  }, [activeTab]);
  const [isEditing, setIsEditing] = useState(false);
  const [formData, setFormData] = useState<Partial<Contact>>({});
  const [stepsBlock, setStepsBlock] = useState('');
  const [newNote, setNewNote] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [emailing, setEmailing] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const noteBox = useRef<HTMLTextAreaElement>(null);
  const [showCallLog, setShowCallLog] = useState(false);
  const [callOutcome, setCallOutcome] = useState<CallLog['outcome']>('Spoke with DM');
  const [callNext, setCallNext] = useState<NextStep>('quote');
  const [callFollowOn, setCallFollowOn] = useState('');
  const [callDuration, setCallDuration] = useState('');
  const [callNotes, setCallNotes] = useState('');

  useEffect(() => { setStepsBlock(''); setIsEditing(false); }, [contact?.id]);
  useEffect(() => {
    // Not while they're typing: a colleague's change arriving mustn't wipe it.
    if (contact && !isEditing) setFormData(contact);
  }, [contact, isEditing]);
  useEffect(() => { setNewNote(''); setEmailing(false); setSaid(null); }, [contact?.id]);

  if (!isOpen || !contact) return null;

  const handleDial = (phoneNumber: string) => {
    const url = dialUrl(localStorage.getItem('biscuit_crm_cti_protocol'), phoneNumber);
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.rel = 'noopener';
    a.click();
    // Prompt to log the call outcome once it's done.
    setShowCallLog(true);
  };

  const handleSaveCallLog = async () => {
    if (!contact?.id) return;
    await db.callLogs.add({
      contactId: contact.id,
      contactName: contact.name || '',
      companyName: contact.company,
      phoneNumber: contact.phone || '',
      callerName: currentUser || 'Unknown',
      direction: 'Outbound',
      durationSeconds: Math.max(0, parseInt(callDuration || '0', 10) || 0),
      outcome: callOutcome,
      notes: callNotes,
      timestamp: new Date().toISOString(),
    });
    const plan = planFollowUp(contact, callNext, { today: new Date().toISOString(), dueOn: callFollowOn || undefined, assignee: currentUser || 'Unassigned', bankHolidays: await ourBankHolidays() });
    const done = await applyFollowUp(contact.id, plan).catch(() => undefined);
    if (done?.left) alert(`The call is logged. ${contact.name} hasn’t moved to ${plan.stage} yet. Still to do: ${done.left.join(', ')}.`);
    if (plan.task || plan.stage) onContactUpdated();
    setShowCallLog(false);
    setCallDuration('');
    setCallNotes('');
    setCallOutcome('Spoke with DM');
    setCallNext('quote');
    setCallFollowOn('');
  };

  const handleSaveContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!contact.id) return;
    setIsSaving(true);
    try {
      const now = new Date().toISOString();
      const { saidYesAt: _, stepsDone: _s, stepsFrom: _f, internalNotes: __, rivals: _r, referredById: _i, referredBy: _b, referralReward: _w, ...details } = formData; // changed by their own buttons since the panel opened
      const to = formData.stage;
      if (to && to !== contact.stage) {
        const left = await stepsLeft(contact.id, to);
        if (left.length) { setStepsBlock(`Still to do before ${to}: ${left.map((s) => stepLabel(s.step)).join(', ')}. Nothing was saved. Put the stage back to save the rest.`); return; }
        if (to === 'Winback') details.stepsFrom = now;
      }
      // Otherwise the last person would still see them, and get the credit when they pay.
      if ((details.accountManager || '') !== (contact.accountManager || '')) details.ownerId = findSelf(await db.employees.toArray(), details.accountManager || '')?.id;
      setStepsBlock('');
      const updated = {
        ...details,
        synced: false,
        updatedAt: now,
      };

      await db.contacts.update(contact.id, updated);
      await db.outbox.add({
        type: 'UPDATE',
        table: 'contacts',
        payload: { id: contact.id, ...updated },
        timestamp: Date.now(),
      });

      setIsEditing(false);
      onContactUpdated();
    } catch (err) {
      console.error(err);
    } finally {
      setIsSaving(false);
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newNote.trim() || !contact.id) return;
    setIsSaving(true); setSaid(null);
    try {
      const internalNotes = await addCustomerNote(contact.id, newNote);
      setNewNote('');
      setFormData((f) => ({ ...f, internalNotes }));
      onContactUpdated();
    } catch (err) {
      setSaid({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-hidden" data-quick-customer={contact.id}>
      <div 
        className="absolute inset-0 bg-black/60 backdrop-blur-xs transition-opacity"
        onClick={onClose}
      />

      <div className="absolute inset-y-0 right-0 max-w-full flex pl-4 sm:pl-10">
        <div className="w-screen min-w-0 max-w-md bg-slate-900 border-l border-slate-800 shadow-2xl flex flex-col justify-between">
          <div>
            <div className="p-6 border-b border-slate-800 bg-slate-950 flex items-center justify-between">
              <div>
                <span className="text-[10px] font-mono font-bold text-emerald-400 bg-emerald-950/60 border border-emerald-800/60 px-2 py-0.5 rounded-sm">
                  {contact.accountNumber}
                </span>
                <h2 className="text-lg font-bold text-slate-100 mt-2">{contact.name}</h2>
                <p className="text-xs text-slate-400">{contact.company || 'Private Client'}</p>
              </div>

              <button aria-label="Close" 
                onClick={onClose}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-800 transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex border-b border-slate-800 bg-slate-900/50 px-6">
              <button aria-pressed={activeTab === 'overview'}
                onClick={() => setActiveTab('overview')}
                className={`py-3 text-xs font-semibold border-b-2 mr-6 transition ${
                  activeTab === 'overview'
                    ? 'border-amber-500 text-amber-400'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                Overview
              </button>
              <button aria-pressed={activeTab === 'notes'}
                onClick={() => setActiveTab('notes')}
                className={`py-3 text-xs font-semibold border-b-2 mr-6 transition ${
                  activeTab === 'notes'
                    ? 'border-amber-500 text-amber-400'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                Notes & Timeline
              </button>
              {enableCreativeSignoffs && (
                <button aria-pressed={activeTab === 'milestones'}
                  onClick={() => setActiveTab('milestones')}
                  className={`py-3 text-xs font-semibold border-b-2 flex items-center gap-1.5 transition ${
                    activeTab === 'milestones'
                      ? 'border-amber-500 text-amber-400'
                      : 'border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5" /> Sign-Off & Proofing
                </button>
              )}
            </div>

            <div className="p-6 overflow-y-auto max-h-[calc(100vh-220px)] space-y-6">
              {said && <p role={said.ok ? 'status' : 'alert'} className={`rounded-lg border p-2.5 text-xs ${said.ok ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200' : 'border-rose-500/40 bg-rose-500/10 text-rose-200'}`}>{said.text}</p>}
              {activeTab === 'overview' && (
                <div>
                  {!isEditing ? (
                    <div className="space-y-4">
                      <div>
                        <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block mb-1">
                          Pipeline Stage
                        </span>
                        <div className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium bg-amber-500/10 text-amber-400 border border-amber-500/20">
                          {contact.stage}
                        </div>
                      </div>

                      <CallBrief key={contact.id} contact={contact} me={me} sees={sees} />
                      <CustomerSteps contact={contact} by={currentUser} onMove={(to) => onMoveTo(contact, to)} onChanged={onContactUpdated} />
                      <CustomerDeals contact={contact} by={currentUser} />
                      <LeadReasons contact={contact} onChanged={onContactUpdated} />
                      <CustomerRivals contact={contact} onChanged={onContactUpdated} />
                      <ReferredBy contact={contact} onChanged={onContactUpdated} />
                      <PartnerOf contact={contact} onChanged={onContactUpdated} />
                      <CustomerLoyalty contact={contact} by={currentUser} />
                      <OwnFieldsCard on="customer" id={contact.id!} values={contact.customFields} onSaved={onContactUpdated} />
                      <LockedDetails on="customer" id={contact.id!} />
                      <CustomerDocuments contactId={contact.id} />
                      <CustomerSurveys contactId={contact.id} />
                      <CustomerPortalCard contact={contact} by={currentUser} />
                      {onTalk && contact.id != null && <button type="button" onClick={() => onTalk(contact)} className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-2 text-xs font-bold text-slate-200 hover:bg-slate-700"><Handshake className="h-3.5 w-3.5" /> Message them on their page</button>}
                      {contact.id != null && <BoardItems key={`boards${contact.id}`} kind="customer" id={contact.id} />}
                      {contact.id != null && <RecordTalk key={contact.id} kind="customer" id={contact.id} />}

                      <div>
                        <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block mb-1">
                          Account Manager
                        </span>
                        <p className="text-xs text-slate-200">{contact.accountManager || 'Unassigned'}</p>
                        {contact.leadArea && <p className="text-[11px] text-slate-500">Said they’re in {contact.leadArea}</p>}
                        <CoveredBy contact={contact} onGive={async (to) => {
                          const change = { ...to, updatedAt: new Date().toISOString() };
                          await db.contacts.update(contact.id!, { ...change, synced: false });
                          await db.outbox.add({ type: 'UPDATE', table: 'contacts', payload: { id: contact.id, ...change }, timestamp: Date.now() });
                          onContactUpdated();
                        }} />
                      </div>

                      <div className="grid grid-cols-2 gap-4">
                        <div>
                          <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block mb-1">
                            Email
                          </span>
                          <a href={`mailto:${encodeURIComponent(String(contact.email || "").trim())}`} className="text-xs text-indigo-400 hover:underline break-all">
                            {contact.email}
                          </a>
                          <button onClick={() => { setSaid(null); setEmailing(true); }} className="mt-1.5 inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-semibold text-slate-200 transition hover:bg-slate-700"><Mail className="h-3.5 w-3.5" /> Write an email</button>
                        </div>
                        <div>
                          <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block mb-1">
                            Phone (Click to Dial)
                          </span>
                          {contact.phone ? (
                            <button
                              onClick={() => handleDial(contact.phone)}
                              className="inline-flex items-center gap-1.5 text-xs text-emerald-400 hover:text-emerald-300 font-mono font-semibold bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 px-2.5 py-1 rounded-lg transition"
                              title="Click to dial via 4Com / Softphone / VoIP"
                            >
                              <PhoneCall className="w-3.5 h-3.5" />
                              {contact.phone}
                            </button>
                          ) : (
                            <p className="text-xs text-slate-400">—</p>
                          )}
                          {showCallLog && (
                            <div className="mt-2 p-2.5 rounded-lg bg-slate-900 border border-slate-700 space-y-2">
                              <p className="text-[11px] font-semibold text-slate-300">Log this call</p>
                              <div className="grid grid-cols-2 gap-2">
                                <select aria-label="How the call went"
                                  value={callOutcome}
                                  onChange={(e) => { const o = e.target.value as CallLog['outcome']; setCallOutcome(o); setCallNext(suggestedNextStep(o)); }}
                                  className="bg-slate-950 border border-slate-800 rounded-lg px-2 py-1 text-[11px] text-slate-200"
                                >
                                  <option>Spoke with DM</option>
                                  <option>Left Voicemail</option>
                                  <option>Gatekeeper Block</option>
                                  <option>Busy / No Answer</option>
                                  <option>Wrong Number</option>
                                  <option>Scam Call</option>
                                </select>
                                <input aria-label="How long the call was, in seconds"
                                  type="number"
                                  min="0"
                                  value={callDuration}
                                  onChange={(e) => setCallDuration(e.target.value)}
                                  placeholder="Duration (s)"
                                  className="bg-slate-950 border border-slate-800 rounded-lg px-2 py-1 text-[11px] text-slate-200 placeholder-slate-600"
                                />
                              </div>
                              <input aria-label="Notes on the call"
                                type="text"
                                value={callNotes}
                                onChange={(e) => setCallNotes(e.target.value)}
                                placeholder="Call notes…"
                                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2 py-1 text-[11px] text-slate-200 placeholder-slate-600"
                              />
                              <div className="grid grid-cols-2 gap-2">
                                <select aria-label="Next step" value={callNext} onChange={(e) => setCallNext(e.target.value as NextStep)} className="bg-slate-950 border border-slate-800 rounded-lg px-2 py-1 text-[11px] text-slate-200">
                                  {NEXT_STEPS.map((n) => <option key={n.value} value={n.value}>{n.label}</option>)}
                                </select>
                                {callNext !== 'none' && callNext !== 'not_interested' && (
                                  <input aria-label="Follow up by" type="date" value={callFollowOn} onChange={(e) => setCallFollowOn(e.target.value)} className="bg-slate-950 border border-slate-800 rounded-lg px-2 py-1 text-[11px] text-slate-200" />
                                )}
                              </div>
                              <div className="flex justify-end gap-2">
                                <button onClick={() => setShowCallLog(false)} className="text-[11px] text-slate-400 hover:text-white px-2 py-1">Cancel</button>
                                <button onClick={handleSaveCallLog} className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950">Save call</button>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>

                      <ContactPaste key={`${contact.id}-paste`} contact={contact} onSaved={onContactUpdated} />
                      <MessageThem key={`${contact.id}-chat`} contact={contact} me={currentUser || 'Someone'} />
                      <CustomerEmails key={`${contact.id}-mail`} contact={contact} by={currentUser || 'Someone'} />
                      {inUK() && <CompanyCard key={`${contact.id}-company`} contact={contact} by={currentUser || 'Someone'} onSaved={onContactUpdated} />}

                      <div>
                        <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block mb-1">
                          Billing Address
                        </span>
                        <p className="text-xs text-slate-400 whitespace-pre-wrap">{contact.billingAddress || '—'}</p>
                      </div>

                      <div>
                        <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block mb-1">
                          Shipping Address
                        </span>
                        <p className="text-xs text-slate-400 whitespace-pre-wrap">{contact.shippingAddress || '—'}</p>
                      </div>

                      <div className="pt-2">
                        <button
                          onClick={() => setIsEditing(true)}
                          className="w-full py-2 px-3 text-xs font-semibold rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition"
                        >
                          Edit Details
                        </button>
                      </div>
                    </div>
                  ) : (
                    <form onSubmit={handleSaveContact} className="space-y-3.5">
                      <div>
                        <label className="text-xs text-slate-400 block mb-1">Stage</label>
                        <select aria-label="Stage"
                          value={formData.stage}
                          onChange={(e) => setFormData({ ...formData, stage: e.target.value as any })}
                          className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-slate-200"
                        >
                          {STAGES.map((s) => (
                            <option key={s} value={s}>{s}</option>
                          ))}
                        </select>
                        {stepsBlock && <p role="alert" className="mt-1 text-[11px] text-amber-200">{stepsBlock}</p>}
                      </div>

                      <div>
                        <label className="text-xs text-slate-400 block mb-1">Contact Name</label>
                        <input aria-label="Contact Name"
                          type="text"
                          value={formData.name || ''}
                          onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                          className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-slate-100"
                        />
                      </div>

                      <div>
                        <label className="text-xs text-slate-400 block mb-1">Company</label>
                        <input aria-label="Company"
                          type="text"
                          value={formData.company || ''}
                          onChange={(e) => setFormData({ ...formData, company: e.target.value })}
                          className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-slate-100"
                        />
                      </div>

                      <div>
                        <label className="text-xs text-slate-400 block mb-1">Email</label>
                        <input aria-label="Email"
                          type="email"
                          value={formData.email || ''}
                          onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                          className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-slate-100"
                        />
                      </div>

                      <div>
                        <label className="text-xs text-slate-400 block mb-1">Phone</label>
                        <input aria-label="Phone"
                          type="text"
                          value={formData.phone || ''}
                          onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                          className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-slate-100 font-mono"
                        />
                      </div>

                      <div>
                        <label className="text-xs text-slate-400 block mb-1">Account Manager</label>
                        <input aria-label="Account Manager"
                          type="text"
                          value={formData.accountManager || ''}
                          onChange={(e) => setFormData({ ...formData, accountManager: e.target.value })}
                          className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-slate-100"
                        />
                      </div>

                      <div>
                        <label className="text-xs text-slate-400 block mb-1">Billing Address</label>
                        <textarea aria-label="Billing Address"
                          rows={2}
                          value={formData.billingAddress || ''}
                          onChange={(e) => setFormData({ ...formData, billingAddress: e.target.value })}
                          className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-slate-100"
                        />
                      </div>

                      {!ukTax() && chargesTax() && (
                        <div>
                          <label className="text-xs text-slate-400 block mb-1" htmlFor="customer-tax">Tax they’re charged</label>
                          <select id="customer-tax" value={formData.taxCode || ''} onChange={(e) => setFormData({ ...formData, taxCode: e.target.value || undefined })} className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-slate-100"><option value="">The usual: {taxLabel(usualCode())}</option>{codesFor(formData.taxCode).filter((c) => c.code !== 'outside_scope').map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}</select>
                        </div>
                      )}

                      <div>
                        <label className="text-xs text-slate-400 block mb-1">Shipping Address</label>
                        <textarea aria-label="Shipping Address"
                          rows={2}
                          value={formData.shippingAddress || ''}
                          onChange={(e) => setFormData({ ...formData, shippingAddress: e.target.value })}
                          className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-slate-100"
                        />
                      </div>

                      <div className="flex gap-2 pt-2">
                        <button
                          type="button"
                          onClick={() => setIsEditing(false)}
                          className="flex-1 py-1.5 text-xs text-slate-400 border border-slate-800 rounded-lg"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={isSaving}
                          className="flex-1 py-1.5 text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg"
                        >
                          Save
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}

              {activeTab === 'notes' && (
                <div className="space-y-4">
                  <form onSubmit={handleAddNote} className="space-y-2">
                    <div className="flex items-center justify-between"><label htmlFor="deal-note" className="text-xs text-slate-300">Add a note</label><QuickButton box={noteBox} /></div>
                    <textarea
                      id="deal-note"
                      ref={noteBox}
                      rows={4}
                      placeholder="What’s happened? Type / for a quick action"
                      value={newNote}
                      onChange={(e) => setNewNote(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2.5 text-xs text-slate-100 focus:outline-hidden focus:border-amber-400"
                    />
                    <button
                      type="submit"
                      disabled={isSaving || !newNote.trim()}
                      className="w-full py-1.5 px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold transition"
                    >
                      Post Account Note
                    </button>
                  </form>

                  <div className="p-3 bg-slate-950/80 rounded-xl border border-slate-800/80 text-xs font-mono text-slate-300 max-h-80 overflow-y-auto whitespace-pre-wrap leading-relaxed">
                    {contact.internalNotes || 'No notes logged yet. Use the field above to add notes.'}
                  </div>
                </div>
              )}

              {activeTab === 'milestones' && enableCreativeSignoffs && (
                <div className="space-y-4">
                  <div className="p-3.5 bg-amber-500/10 border border-amber-500/20 rounded-xl flex items-start gap-2.5">
                    <ShieldCheck className="w-4 h-4 text-amber-400 mt-0.5 shrink-0" />
                    <div>
                      <p className="text-xs font-bold text-amber-300">Design Agency Creative Sign-Off Gate</p>
                      <p className="text-[11px] text-slate-400">
                        Enforce client scope, brand assets, and digital proof sign-offs before pushing deals to production or closing.
                      </p>
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    {[
                      { id: 'brief', title: '1. Creative Scope & Brief Locked', desc: 'Deliverables, specifications, and commercial budget agreed in writing.' },
                      { id: 'assets', title: '2. Asset & Copy Handoff Completed', desc: 'Vector logos, high-res assets, typography, and signed-off copy received.' },
                      { id: 'qa', title: '3. Internal QA & Studio Director Review', desc: 'Pre-flight checks passed: layout, bleed, responsive breakpoints, and color specs.' },
                      { id: 'signoff', title: '4. Client Digital Proof Sign-Off', desc: 'Written approval or digital sign-off verified by the client decision-maker.' }
                    ].map((step) => {
                      const signoffs = (contact.customFields as any)?.creativeSignoffs || {};
                      const isDone = !!signoffs[step.id]?.completed;
                      const signedBy = signoffs[step.id]?.signedBy || 'Lead Producer';
                      const signedAt = signoffs[step.id]?.timestamp;

                      return (
                        <div
                          key={step.id}
                          className={`p-3.5 rounded-xl border transition ${
                            isDone ? 'bg-emerald-950/20 border-emerald-500/30' : 'bg-slate-950 border-slate-800/80'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="space-y-1">
                              <p className={`text-xs font-bold ${isDone ? 'text-emerald-300' : 'text-slate-200'}`}>
                                {step.title}
                              </p>
                              <p className="text-[11px] text-slate-400">{step.desc}</p>
                              {isDone && (
                                <p className="text-[10px] text-emerald-400/80 font-mono mt-1">
                                  ✓ Signed by {signedBy} {signedAt ? `• ${new Date(signedAt).toLocaleDateString(locale())}` : ''}
                                </p>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={async () => {
                                const newSignoffs = {
                                  ...signoffs,
                                  [step.id]: isDone
                                    ? { completed: false }
                                    : { completed: true, signedBy: contact.accountManager || 'Producer', timestamp: new Date().toISOString()}
                                };
                                const updatedCustom = { ...((await db.contacts.get(contact.id!))?.customFields || {}), creativeSignoffs: newSignoffs };
                                await db.contacts.update(contact.id!, { customFields: updatedCustom, updatedAt: new Date().toISOString() });
                                onContactUpdated();
                              }}
                              className={`shrink-0 px-2.5 py-1 rounded-lg text-xs font-semibold flex items-center gap-1 border transition ${
                                isDone
                                  ? 'bg-emerald-500 text-slate-950 border-emerald-400'
                                  : 'bg-slate-900 text-slate-400 hover:text-slate-200 border-slate-700'
                              }`}
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              {isDone ? 'Approved' : 'Sign Off'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="p-4 border-t border-slate-800 bg-slate-950 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[10px] text-slate-500 font-mono">
              Updated: {contact.updatedAt?.slice(0, 10)}
            </span>
            {onOrder && <button onClick={() => onOrder(contact)} className="ml-auto rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800">New sales order</button>}
            <button
              onClick={() => onAdvanceStage(contact)}
              className="inline-flex items-center gap-1.5 py-1.5 px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold transition"
            >
              Advance Stage <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
      {emailing && <EmailCustomer contact={contact} by={currentUser} onClose={() => setEmailing(false)} onSent={(text) => { setEmailing(false); setSaid({ ok: true, text }); onContactUpdated(); }} />}
    </div>
  );
}
