// Zendesk SLA Parity Engine Enabled
"use client";
import { locale } from '../packages/storage/src/country';
import type { WorkSource } from '../packages/storage/src/progression';
import { Contact, db } from "../packages/storage/src/db";
import { DEMO_MODE } from "../lib/demoMode";

import React, { useState, useEffect } from "react";
import {
  Layers, 
  Headphones, 
  PhoneIncoming, 
  PhoneCall, 
  PhoneOff, 
  Clock, 
  AlertCircle, 
  CheckCircle2, 
  Package, 
  Truck, 
  FileText, 
  Mail, 
  User, 
  Search, 
  ShieldAlert, 
  Plus, 
  Send,
  Zap,
  Target,
  Timer,
  ShieldCheck,
  DollarSign, BookOpen, Inbox, KeyRound } from "lucide-react";
import HelpArticles from './HelpArticles';
import CustomerInbox, { InboxCount } from './CustomerInbox';
import CustomerPortal, { PortalWaiting } from './CustomerPortal';
import { localDocs } from '../packages/storage/src/localDocs';
import { openTicket } from '../packages/storage/src/customerTickets';
import CustomerTickets, { useCustomerTickets } from './CustomerTickets';
import { useTicketTargets } from './TicketTargets';
import { liveQuery } from 'dexie';
import { orderNet } from '../packages/storage/src/quoteStore';
import type { TargetOrder } from '../packages/storage/src/targets';
import { sortNewestFirst } from '../packages/storage/src/recordTables';
import { home } from '../packages/storage/src/homeCurrency';

type CsOrder = TargetOrder & { id: string; customer: string; carrier?: string; trackingCode?: string; dispatchedAt?: string; items?: { name: string; quantity: number }[] };
const orderDay = (at?: string) => (at ? new Date(at).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' }) : '');

export default function CustomerServicesDesk({
  currentEmployee,
  contacts = [],
  onOpenContact,
  onTalk,
  onWork,
  ticketsAsked = 0
}: {
  /** Goes up each time another screen asks for the tickets, and back to 0 for the inbox. */
  ticketsAsked?: number;
  currentEmployee?: any;
  contacts?: Contact[];
  onOpenContact?: (contact: Contact) => void;
  /** Opens a channel shared with a customer. */
  onTalk?: (room: string) => void;
  onWork?: (source: WorkSource, itemKey: string, what: string) => void;
}) {
  const [activeSubTab, setActiveSubTab] = useState<"inbox" | "calls" | "tickets" | "orders" | "help" | "portal">(ticketsAsked ? "tickets" : "inbox");
  useEffect(() => { setActiveSubTab(ticketsAsked ? "tickets" : "inbox"); }, [ticketsAsked]);

  // Inbound Caller Matcher
  const [callerPhoneInput, setCallerPhoneInput] = useState<string>("");
  const matchedContact = React.useMemo(() => {
    const cleanInput = callerPhoneInput.replace(/[^0-9]/g, "");
    if (!cleanInput) return null;
    return contacts.find(c => {
      const cPhone = (c.phone || "").replace(/[^0-9]/g, "");
      return cPhone && (cPhone.includes(cleanInput) || cleanInput.includes(cPhone));
    }) || null;
  }, [callerPhoneInput, contacts]);

  const handleScreenPopDrawer = () => {
    if (matchedContact && onOpenContact) {
      onOpenContact(matchedContact);
    }
  };

  // Live Stock Modal for CS & Sales
  const [showStockModal, setShowStockModal] = useState(false);
  const [stockSearch, setStockSearch] = useState('');
  const [stockList, setStockList] = useState<any[]>([]);

  useEffect(() => {
    if (!showStockModal) return;
    db.inventory.toArray().then(rows => setStockList(rows.map(r => ({ id: String(r.id), sku: r.sku, item: r.name, category: r.category, onHand: r.onHand, reserved: r.reserved, available: r.availableToSell, location: r.binLocation, reorderLevel: r.reorderPoint ?? 0 })))).catch(() => setStockList([]));
  }, [showStockModal]);


  // Call console state. Nothing rings until a call actually comes in (or the
  // demo-only simulate button is used); real calls pop up via the relay.
  const [incomingCall, setIncomingCall] = useState<boolean>(false);
  const [activeCallTimer, setActiveCallTimer] = useState<number>(0);
  const [ringTimeSeconds, setRingTimeSeconds] = useState<number>(0);
  const [isCallConnected, setIsCallConnected] = useState<boolean>(false);
  const [callNotes, setCallNotes] = useState<string>("");
  const [ticketPriority, setTicketPriority] = useState<"Urgent" | "High" | "Normal">("Normal");
  const [ticketCategory, setTicketCategory] = useState<string>("Complaint");

  // Screen Pop Target Account derived dynamically from caller match or first available contact
  const selectedContact = matchedContact; // never a guess: it used to fall back to the first customer in the list

  const activeAccount = {
    name: selectedContact ? selectedContact.name : "No Customer Connected",
    company: selectedContact ? (selectedContact.company || "Private customer") : "Awaiting Call",
    accountRef: selectedContact ? (selectedContact.accountNumber || `ACC-${selectedContact.id || "0000"}`) : "ACC-NONE",
    phone: selectedContact ? (selectedContact.phone || "No direct dial") : "—",
    email: selectedContact ? (selectedContact.email || "No email registered") : "—",
    tier: selectedContact?.value && selectedContact.value > 5000 ? "Enterprise Key Account" : "Standard Account",
  };

  // Dynamic Service Tickets
  const tickets = useCustomerTickets();
  const { targets } = useTicketTargets();

  const [orders, setOrders] = useState<CsOrder[] | null>(null);
  useEffect(() => {
    const sub = liveQuery(() => db.table('dispatchOrders').toArray()).subscribe({ next: (all: CsOrder[]) => setOrders(sortNewestFirst(all as any[]) as CsOrder[]), error: () => setOrders([]) });
    return () => sub.unsubscribe();
  }, []);

  // Ring timer simulation
  useEffect(() => {
    let interval: any;
    if (incomingCall && !isCallConnected) {
      interval = setInterval(() => {
        setRingTimeSeconds(prev => prev + 1);
      }, 1000);
    } else if (isCallConnected) {
      interval = setInterval(() => {
        setActiveCallTimer(prev => prev + 1);
      }, 1000);
    }
    return () => clearInterval(interval);
  }, [incomingCall, isCallConnected]);

  // Answer Call handler
  const handleAnswerCall = () => {
    setIsCallConnected(true);
    setIncomingCall(false);

    // Gamification: Speed to answer reward
  };

  const handleEndCall = async () => {
    setIsCallConnected(false);
    const duration = activeCallTimer;
    setActiveCallTimer(0);
    setIncomingCall(false);

    try {
      await db.callLogs.add({
        contactId: matchedContact?.id || 0,
        contactName: matchedContact?.name || 'Unknown caller',
        companyName: matchedContact?.company || '',
        phoneNumber: callerPhoneInput,
        callerName: currentEmployee?.name || "Customer Service Agent",
        direction: "Inbound",
        durationSeconds: duration,
        outcome: "Spoke with DM",
        notes: callNotes.trim() || "Inbound inquiry handled via Customer Services Desk.",
        timestamp: new Date().toISOString()
      });
    } catch (err) {
      console.warn("Could not save to db.callLogs:", err);
    }


    setCallNotes("");
  };

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-2xl space-y-6">
      {/* Header and Sub-tabs */}
      <div className="flex flex-col gap-4 border-b border-slate-800 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-2 rounded-xl bg-teal-500/10 text-teal-400 border border-teal-500/20">
              <Headphones className="w-5 h-5" />
            </span>
            <div>
              <h2 className="text-xl font-bold text-white tracking-wide">Customer Services & Support Desk</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Inbound call screen-pops, SLA ticket resolution, order logistics tracking & account logging.
              </p>
            </div>
          </div>
        </div>

        {/* Customer Services Target & SLA Performance Ribbon */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 bg-slate-950/70 border border-slate-800 rounded-xl p-3 text-xs">
          {/* Operational SLA: Avg Call Wait Time */}
          <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 space-y-1">
            <div className="flex items-center justify-between text-slate-400 text-xs">
              <span>Avg Call Wait Time</span>
              <Clock className="w-4 h-4 text-amber-400" />
            </div>
            <div className="text-xl font-bold font-mono text-slate-500">—</div>
            <div className="text-[10px] text-slate-500 font-medium">Needs wait times from your phone system</div>
          </div>
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-indigo-500/20 text-indigo-400 flex items-center justify-center font-bold">
              <Target className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[10px] uppercase font-bold text-slate-400">Time to answer tickets</div>
              <div className="font-mono font-bold text-white flex items-center gap-1.5">
                {targets ? 'By priority' : 'No targets set'}
                <span className="text-[10px] px-1.5 py-0.2 rounded-sm font-semibold bg-indigo-500/20 text-indigo-300">
                  {tickets.filter(t => t.status !== 'Resolved').length} Open
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap self-start bg-slate-950 p-1 rounded-xl border border-slate-800 text-xs">
          <button aria-pressed={activeSubTab === "inbox"}
            onClick={() => setActiveSubTab("inbox")}
            className={`px-3.5 py-1.5 rounded-lg font-semibold flex items-center gap-1.5 transition ${
              activeSubTab === "inbox" ? "bg-amber-500 text-slate-950 font-bold" : "text-slate-400 hover:text-white"
            }`}
          >
            <Inbox className="w-3.5 h-3.5" /> Inbox<InboxCount contacts={contacts} />
          </button>
          <button aria-pressed={activeSubTab === "calls"}
            onClick={() => setActiveSubTab("calls")}
            className={`px-3.5 py-1.5 rounded-lg font-semibold flex items-center gap-1.5 transition ${
              activeSubTab === "calls" ? "bg-amber-500 text-slate-950 font-bold" : "text-slate-400 hover:text-white"
            }`}
          >
            <PhoneCall className="w-3.5 h-3.5" /> Call Pop & Telephony
          </button>
          <button aria-pressed={activeSubTab === "tickets"}
            onClick={() => setActiveSubTab("tickets")}
            className={`px-3.5 py-1.5 rounded-lg font-semibold flex items-center gap-1.5 transition ${
              activeSubTab === "tickets" ? "bg-amber-500 text-slate-950 font-bold" : "text-slate-400 hover:text-white"
            }`}
          >
            <AlertCircle className="w-3.5 h-3.5" /> Support Tickets ({tickets.filter(t => t.status !== "Resolved").length})
          </button>
          <button aria-pressed={activeSubTab === "orders"}
            onClick={() => setActiveSubTab("orders")}
            className={`px-3.5 py-1.5 rounded-lg font-semibold flex items-center gap-1.5 transition ${
              activeSubTab === "orders" ? "bg-amber-500 text-slate-950 font-bold" : "text-slate-400 hover:text-white"
            }`}
          >
            <Truck className="w-3.5 h-3.5" /> Order & Dispatch Tracker
          </button>
          <button aria-pressed={activeSubTab === "help"}
            onClick={() => setActiveSubTab("help")}
            className={`px-3.5 py-1.5 rounded-lg font-semibold flex items-center gap-1.5 transition ${
              activeSubTab === "help" ? "bg-amber-500 text-slate-950 font-bold" : "text-slate-400 hover:text-white"
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" /> Help articles
          </button>
          <button aria-pressed={activeSubTab === "portal"}
            onClick={() => setActiveSubTab("portal")}
            className={`px-3.5 py-1.5 rounded-lg font-semibold flex items-center gap-1.5 transition ${
              activeSubTab === "portal" ? "bg-amber-500 text-slate-950 font-bold" : "text-slate-400 hover:text-white"
            }`}
          >
            <KeyRound className="w-3.5 h-3.5" /> Customer portal<PortalWaiting />
          </button>
        </div>
      </div>

      {activeSubTab === "inbox" && <CustomerInbox me={currentEmployee?.name || 'Customer Services'} profile={currentEmployee} contacts={contacts} onOpenContact={onOpenContact} onTalk={onTalk} onTickets={() => setActiveSubTab("tickets")} />}

      {/* SUB-TAB 1: INBOUND CALL & SCREEN POP */}
      {activeSubTab === "calls" && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Left: Call Controls & Live Alert */}
          <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-5 space-y-4">
            <h3 className="text-xs uppercase tracking-wider font-bold text-slate-400 flex items-center gap-2">
              <PhoneIncoming className="w-4 h-4 text-teal-400" /> Inbound Telephony Gate
            </h3>

            {incomingCall && !isCallConnected ? (
              <div className="p-4 rounded-xl border border-teal-500/40 bg-teal-500/10 space-y-3 animate-pulse">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-teal-300 uppercase tracking-widest flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-teal-400 animate-ping"></span> Inbound Call Ringing
                  </span>
                  <span className="text-xs font-mono font-bold text-amber-400">{ringTimeSeconds}s</span>
                </div>
                <div>
                  <p className="text-base font-bold text-white">{activeAccount.company}</p>
                  <p className="text-xs text-slate-300">{activeAccount.name} • {activeAccount.phone}</p>
                </div>
                <div className="flex items-center gap-2 pt-2">
                  <button
                    onClick={handleAnswerCall}
                    className="flex-1 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 shadow-lg shadow-emerald-500/20 transition"
                  >
                    <PhoneCall className="w-4 h-4" /> Answer (<span className="text-[10px] text-slate-900 font-black">+35 XP Speed Bonus</span>)
                  </button>
                </div>
              </div>
            ) : isCallConnected ? (
              <div className="p-4 rounded-xl border border-emerald-500/40 bg-emerald-500/10 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-emerald-300 uppercase tracking-widest flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-400"></span> Call In Progress
                  </span>
                  <span className="text-sm font-mono font-black text-white">
                    {Math.floor(activeCallTimer / 60)}:{(activeCallTimer % 60).toString().padStart(2, "0")}
                  </span>
                </div>
                <div>
                  <p className="text-sm font-bold text-white">{activeAccount.company}</p>
                  <p className="text-xs text-slate-300">{activeAccount.name}</p>
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={handleScreenPopDrawer}
                    className="flex-1 py-2 rounded-lg bg-teal-600 hover:bg-teal-500 text-white font-bold text-xs flex items-center justify-center gap-1.5 transition shadow-sm"
                  >
                    <Layers className="w-3.5 h-3.5" /> Screen-Pop Account
                  </button>
                  <button
                    onClick={handleEndCall}
                    className="flex-1 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs flex items-center justify-center gap-1.5 transition"
                  >
                    <PhoneOff className="w-3.5 h-3.5" /> End & Log
                  </button>
                </div>
              </div>
            ) : (
              <div className="p-4 rounded-xl border border-slate-800 bg-slate-900/60 text-center py-8">
                <PhoneIncoming className="w-8 h-8 text-slate-600 mx-auto mb-2" />
                <p className="text-xs text-slate-400">Lines Ready. Waiting for next customer dial...</p>
                {DEMO_MODE && (
                  <button
                    onClick={() => { setIncomingCall(true); setRingTimeSeconds(2); }}
                    className="mt-3 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold text-xs border border-slate-700"
                  >
                    Simulate Inbound Call
                  </button>
                )}
              </div>
            )}

            {/* SLA Response Metric */}
            <div className="bg-slate-900/80 border border-slate-800 p-3 rounded-lg text-xs space-y-2">
              <div className="flex justify-between text-slate-400">
                <span>Avg Answer Speed:</span>
                <span className="font-mono text-slate-500">—</span>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>First Contact Resolution:</span>
                <span className="font-mono text-slate-500">—</span>
              </div>
              <p className="text-[10px] text-slate-500">These fill in once calls are logged; Biscuit CRM doesn’t estimate them.</p>
            </div>
          </div>

          {/* Right: Instant Screen-Pop Account Profile & Call Notes */}
          <div className="lg:col-span-2 bg-slate-950/80 border border-slate-800 rounded-xl p-5 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <span className="text-[10px] font-mono uppercase bg-indigo-500/20 text-indigo-300 px-2 py-0.5 rounded-sm font-bold">
                  Screen-Pop Active Account
                </span>
                <h3 className="text-lg font-bold text-white mt-1 flex items-center gap-2">
                  {activeAccount.company} <span className="text-xs font-normal text-slate-400">({activeAccount.accountRef})</span>
                </h3>
              </div>
              <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-amber-500/10 text-amber-400 border border-amber-500/20">
                {activeAccount.tier}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <div className="p-3 rounded-lg bg-slate-900 border border-slate-800">
                <p className="text-slate-400">Primary Contact</p>
                <p className="font-bold text-white mt-0.5">{activeAccount.name}</p>
              </div>
              <div className="p-3 rounded-lg bg-slate-900 border border-slate-800">
                <p className="text-slate-400">Phone</p>
                <p className="font-mono text-indigo-300 mt-0.5">{activeAccount.phone}</p>
              </div>
              <div className="p-3 rounded-lg bg-slate-900 border border-slate-800">
                <p className="text-slate-400">Email</p>
                <p className="font-mono text-indigo-300 mt-0.5">{activeAccount.email}</p>
              </div>
            </div>

            {/* Note & Email Logging */}
            <div className="space-y-2">
              <label className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5 text-amber-400" /> Log Call Interaction & Email Memo
              </label>
              <textarea
                aria-label="Notes on the call"
                value={callNotes}
                onChange={(e) => setCallNotes(e.target.value)}
                rows={3}
                placeholder="Enter customer inquiry notes, dispatch status given, complaint details, or promised follow-up actions..."
                className="w-full bg-slate-900 border border-slate-800 rounded-lg p-3 text-xs text-white placeholder-slate-500 focus:outline-hidden focus:border-indigo-500"
              />
              <div className="flex justify-end gap-2">
                <div className="flex items-center gap-2">
                  <select aria-label="Priority" 
                    value={ticketPriority} 
                    onChange={(e) => setTicketPriority(e.target.value as any)}
                    className="bg-slate-900 border border-slate-800 text-slate-300 rounded-sm px-2 py-1 text-[11px]"
                  >
                    <option value="Normal">Normal Priority</option>
                    <option value="High">High Priority</option>
                    <option value="Urgent">Urgent Priority</option>
                  </select>
                  <select aria-label="Category" 
                    value={ticketCategory} 
                    onChange={(e) => setTicketCategory(e.target.value)}
                    className="bg-slate-900 border border-slate-800 text-slate-300 rounded-sm px-2 py-1 text-[11px]"
                  >
                    <option value="Complaint">Complaint</option>
                    <option value="Delivery Delay">Delivery Delay</option>
                    <option value="Damaged Item">Damaged Item</option>
                    <option value="Invoice Query">Invoice Query</option>
                  </select>
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={async () => {
                      if (!callNotes.trim()) {
                        alert("Please enter case notes before creating a ticket.");
                        return;
                      }
                      try {
                        const t = await openTicket({
                          customerName: matchedContact?.name || (callerPhoneInput.trim() ? `Caller ${callerPhoneInput.trim()}` : 'Unknown caller'), company: matchedContact?.company, accountNumber: matchedContact?.accountNumber, contactId: matchedContact?.id,
                          type: ticketCategory as any, priority: ticketPriority, description: callNotes,
                        }, currentEmployee?.name || 'Customer Services');
                        alert(`Ticket ${t.ticketNumber} saved. It's under Support Tickets.`);
                      } catch (err: any) {
                        alert(err?.message || "The ticket couldn't be saved.");
                        return;
                      }
                      setCallNotes("");
                    }}
                    className="px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold flex items-center gap-1.5 transition shadow-sm"
                  >
                    <Plus className="w-3.5 h-3.5" /> Save as a ticket
                  </button>
                  <button
                    disabled={!callNotes.trim() || !matchedContact?.email}
                    title={matchedContact?.email ? 'Opens your email app with the notes filled in' : 'Match the caller to a customer with an email address first'}
                    onClick={() => { window.location.href = `mailto:${encodeURIComponent(matchedContact!.email!)}?subject=${encodeURIComponent('Summary of our call')}&body=${encodeURIComponent(callNotes)}`; }}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold flex items-center gap-1.5 border border-slate-700 transition disabled:opacity-50"
                  >
                    <Mail className="w-3.5 h-3.5 text-sky-400" /> Email a summary
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 2: SERVICE & COMPLAINT TICKETS */}
      {activeSubTab === "help" && <HelpArticles />}
      {activeSubTab === "portal" && <CustomerPortal contacts={contacts} by={currentEmployee?.name} me={currentEmployee} />}
      {activeSubTab === "tickets" && (
        <CustomerTickets me={currentEmployee?.name || 'Customer Services'} contacts={contacts} onWork={onWork} />
      )}

      {/* SUB-TAB 3: orders, from Operations */}
      {activeSubTab === "orders" && (
        <section aria-label="Orders" className="space-y-3">
          {!orders ? <p className="text-xs text-slate-400">Loading orders…</p> : !orders.length ? <p className="text-xs text-slate-400">No orders yet. They show here once one is raised from a quote or a customer.</p> : (
            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table className="stack-on-phone w-full text-left text-xs text-slate-300">
                <thead className="bg-slate-950 text-slate-400"><tr>{['Order', 'Customer', 'Raised', 'Where it is', 'What’s in it', 'Carrier and tracking'].map((h) => <th key={h} className="px-3 py-2.5">{h}</th>)}<th className="px-3 py-2.5 text-right">Before VAT</th></tr></thead>
                <tbody className="divide-y divide-slate-800/60 bg-slate-900/60">
                  {orders.slice(0, 100).map((o) => (
                    <tr key={o.id} className="align-top">
                      <td className="px-3 py-2.5 font-mono font-bold text-indigo-300">{o.orderNumber}</td>
                      <td className="px-3 py-2.5 font-medium text-white">{o.customer}</td>
                      <td data-label="Raised" className="px-3 py-2.5">{orderDay(o.recordedAt) || 'Not recorded'}</td>
                      <td data-label="Where it is" className="px-3 py-2.5">{o.status}{o.status === 'Dispatched' && o.dispatchedAt ? `, ${orderDay(o.dispatchedAt)}` : ''}</td>
                      <td data-label="What’s in it" className="px-3 py-2.5">{(o.items || []).map((i) => `${i.quantity} × ${i.name}`).join(', ') || 'Nothing listed'}</td>
                      <td data-label="Carrier and tracking" className="px-3 py-2.5">{[o.carrier, o.trackingCode].filter(Boolean).join(' · ') || 'Not booked yet'}</td>
                      <td data-label="Before VAT" className="px-3 py-2.5 text-right tabular-nums">{o.lineValues?.length ? orderNet(o as any).toLocaleString(locale(), { style: 'currency', currency: home() }) : 'Not recorded'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {orders && orders.length > 100 && <p className="text-[11px] text-slate-500">The newest 100 of {orders.length}. The rest are in Operations.</p>}
        </section>
      )}
      {/* MODAL: LIVE STOCK INSPECTION FOR CS */}
      {showStockModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-2xl shadow-2xl p-6 space-y-4">
            <div className="flex items-start justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <Layers className="w-5 h-5 text-emerald-400"/> Live Warehouse Stock Ledger (Sales & CS)
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Real-time stock availability verified directly from Goods In receiving.
                </p>
              </div>
              <button aria-label="Close" onClick={() => setShowStockModal(false)} className="text-slate-400 hover:text-white p-1">
                ✕
              </button>
            </div>

            <div className="overflow-x-auto rounded-xl border border-slate-800 max-h-80 overflow-y-auto">
              <table className="w-full text-left text-xs text-slate-300">
                <thead className="bg-slate-950 text-slate-400 uppercase tracking-wider border-b border-slate-800 sticky top-0">
                  <tr>
                    <th className="py-2.5 px-3">SKU</th>
                    <th className="py-2.5 px-3">Item Name</th>
                    <th className="py-2.5 px-3 text-right">On Hand</th>
                    <th className="py-2.5 px-3 text-right">Reserved</th>
                    <th className="py-2.5 px-3 text-right">Available to Sell</th>
                    <th className="py-2.5 px-3 text-center">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 bg-slate-900/60 font-mono">
                  {stockList.map(stk => (
                    <tr key={stk.id} className="hover:bg-slate-800/40">
                      <td className="py-2.5 px-3 text-indigo-400 font-bold">{stk.sku}</td>
                      <td className="py-2.5 px-3 font-sans font-bold text-white">{stk.item}</td>
                      <td className="py-2.5 px-3 text-right text-slate-200">{stk.onHand}</td>
                      <td className="py-2.5 px-3 text-right text-amber-400">{stk.reserved}</td>
                      <td className="py-2.5 px-3 text-right text-emerald-400 font-black text-sm">{stk.available}</td>
                      <td className="py-2.5 px-3 text-center">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                          stk.available <= stk.reorderLevel
                            ? 'bg-rose-500/20 text-rose-300 border-rose-500/30'
                            : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
                        }`}>
                          {stk.available <= stk.reorderLevel ? 'LOW STOCK' : 'IN STOCK'}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {stockList.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-500">
                        No items currently registered in inventory.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end pt-2">
              <button
                onClick={() => setShowStockModal(false)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
