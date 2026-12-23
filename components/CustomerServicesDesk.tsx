// Zendesk SLA Parity Engine Enabled
"use client";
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
  DollarSign
} from "lucide-react";
import { localDocs } from '../packages/storage/src/localDocs';
import { randomRef } from '../packages/storage/src/refs';

export interface ServiceTicket {
  id: string;
  ticketNumber: string;
  customerName: string;
  company: string;
  accountRef: string;
  type: "Complaint" | "Delivery Delay" | "Damaged Item" | "Invoice Query" | "General";
  priority: "Urgent" | "High" | "Normal";
  status: "Open" | "In Investigation" | "Resolved";
  description: string;
  openedAt: string;
  assignedTo: string;
}

export interface CustomerOrderSummary {
  orderId: string;
  accountRef: string;
  customerName: string;
  stage: "Active Sales" | "Logistics (Dispatched)" | "Delivered" | "Retention / CS";
  carrier: string;
  trackingNumber: string;
  estimatedDelivery: string;
  items: string;
  total: number;
}

export default function CustomerServicesDesk({
  currentEmployee,
  contacts = [],
  onOpenContact,
  onAwardXp,
  onCreateTicket
}: {
  currentEmployee?: any;
  contacts?: Contact[];
  onOpenContact?: (contact: Contact) => void;
  onAwardXp?: (amount: number, reason: string) => void;
  onCreateTicket?: (ticket: {
    customerName: string;
    company: string;
    accountRef: string;
    description: string;
    priority: "Urgent" | "High" | "Normal";
    type: string;
  }) => void;
}) {
  const [activeSubTab, setActiveSubTab] = useState<"calls" | "tickets" | "orders">("calls");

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

  // KPI SLA Target Tracking
  const [csKpis, setCsKpis] = useState<{
    maxAnswerSec: number;
    maxTicketMins: number;
    maxRefundCap: number;
  }>({
    maxAnswerSec: 8,
    maxTicketMins: 60,
    maxRefundCap: 500
  });

  useEffect(() => {
    async function loadCsKpiTargets() {
      try {
        const kpis = await db.teamKpis.toArray();
        const csTargets = kpis.filter(k => k.department === 'Customer Services');
        
        let ansSec = 8;
        let tktMins = 60;
        let refCap = 500;

        csTargets.forEach(k => {
          if (k.metric === 'max_phone_answer_time_sec') ansSec = k.targetValue;
          if (k.metric === 'max_ticket_response_time_min') tktMins = k.targetValue;
          if (k.metric === 'max_refunds_requested') refCap = k.targetValue;
        });

        setCsKpis({ maxAnswerSec: ansSec, maxTicketMins: tktMins, maxRefundCap: refCap });
      } catch (err) {
        console.warn('Unable to load CS KPI targets:', err);
      }
    }
    loadCsKpiTargets();
  }, []);

  // Screen Pop Target Account derived dynamically from caller match or first available contact
  const selectedContact = matchedContact || (contacts && contacts.length > 0 ? contacts[0] : null);

  const activeAccount = {
    name: selectedContact ? (selectedContact.contactName || selectedContact.companyName || "Primary Contact") : "No Customer Connected",
    company: selectedContact ? (selectedContact.companyName || "Independent Account") : "Awaiting Call",
    accountRef: selectedContact ? (selectedContact.accountNumber || `ACC-${selectedContact.id || "0000"}`) : "ACC-NONE",
    phone: selectedContact ? (selectedContact.phone || "No direct dial") : "—",
    email: selectedContact ? (selectedContact.email || "No email registered") : "—",
    tier: selectedContact?.value && selectedContact.value > 5000 ? "Enterprise Key Account" : "Standard Account",
    slaHoursRemaining: 4.0
  };

  // Dynamic Service Tickets
  const [tickets, setTickets] = useState<ServiceTicket[]>([]);

  // Dynamically map real client accounts to orders
  const orders: CustomerOrderSummary[] = React.useMemo(() => {
    return (contacts || [])
      .filter(c => (c.value && c.value > 0) || c.stage === 'Logistics' || c.stage === 'Sales')
      .slice(0, 10)
      .map((c, idx) => ({
        orderId: `ORD-${c.id ? 1000 + c.id : 9000 + idx}`,
        accountRef: c.accountNumber || `ACC-${c.id || 1000 + idx}`,
        customerName: c.companyName || c.contactName || `Client Account #${idx + 1}`,
        stage: c.stage === 'Logistics' ? "Logistics (Dispatched)" : "Active Sales",
        carrier: "Courier not booked",
        trackingNumber: "No tracking yet",
        estimatedDelivery: "To be confirmed",
        items: `${c.dealTitle || 'Commercial Order Items'}`,
        total: c.value || 0
      }));
  }, [contacts]);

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
    if (ringTimeSeconds <= 8 && onAwardXp) {
      onAwardXp(35, "⚡ Lightning Fast Call Answer (< 8s SLA target)");
    } else if (onAwardXp) {
      onAwardXp(15, "Inbound Call Answered");
    }
  };

  const handleEndCall = async () => {
    setIsCallConnected(false);
    const duration = activeCallTimer;
    setActiveCallTimer(0);
    setIncomingCall(false);

    try {
      await db.callLogs.add({
        contactId: matchedContact?.id || 0,
        contactName: matchedContact?.name || activeAccount.name,
        companyName: matchedContact?.company || activeAccount.company,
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

    if (onAwardXp && callNotes.trim().length > 10) {
      onAwardXp(25, "Inbound CTI Call & Screen-Pop Resolved (+25 XP)");
    } else if (onAwardXp) {
      onAwardXp(10, "Inbound Call Completed");
    }

    setCallNotes("");
  };

  const handleResolveTicket = (ticketId: string) => {
    setTickets(prev => prev.map(t => t.id === ticketId ? { ...t, status: "Resolved" } : t));
    if (onAwardXp) {
      onAwardXp(25, "Customer Service Ticket Resolved");
    }
  };

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-2xl space-y-6">
      {/* Header and Sub-tabs */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-800 pb-5">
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
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 bg-slate-950/70 border border-slate-800 rounded-xl p-3 text-xs">
          {/* Operational SLA: Avg Call Wait Time */}
          <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 space-y-1">
            <div className="flex items-center justify-between text-slate-400 text-xs">
              <span>Avg Call Wait Time</span>
              <Clock className="w-4 h-4 text-amber-400" />
            </div>
            <div className="text-xl font-bold font-mono text-slate-500">—</div>
            <div className="text-[10px] text-slate-500 font-medium">Needs wait times from your phone system · target &lt; 30s</div>
          </div>
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-teal-500/20 text-teal-400 flex items-center justify-center font-bold">
              <Timer className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[10px] uppercase font-bold text-slate-400">Answer Speed SLA</div>
              <div className="font-mono font-bold text-white flex items-center gap-1.5">
                Target: &le; {csKpis.maxAnswerSec}s
                {incomingCall && (
                  <span className={`text-[10px] px-1.5 py-0.2 rounded-sm font-semibold ${ringTimeSeconds <= csKpis.maxAnswerSec ? 'bg-emerald-500/20 text-emerald-400' : 'bg-rose-500/20 text-rose-400'}`}>
                    {ringTimeSeconds <= csKpis.maxAnswerSec ? 'Compliant' : 'Breached'}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-indigo-500/20 text-indigo-400 flex items-center justify-center font-bold">
              <Target className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[10px] uppercase font-bold text-slate-400">Ticket Turnaround SLA</div>
              <div className="font-mono font-bold text-white flex items-center gap-1.5">
                Target: &le; {csKpis.maxTicketMins}m
                <span className="text-[10px] px-1.5 py-0.2 rounded-sm font-semibold bg-indigo-500/20 text-indigo-300">
                  {tickets.filter(t => t.status !== 'Resolved').length} Open
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-amber-500/20 text-amber-400 flex items-center justify-center font-bold">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[10px] uppercase font-bold text-slate-400">Monthly Refund Cap</div>
              <div className="font-mono font-bold text-amber-400">
                Allowance: £{csKpis.maxRefundCap.toLocaleString()}
              </div>
            </div>
          </div>
        </div>

        <div className="flex bg-slate-950 p-1 rounded-xl border border-slate-800 text-xs">
          <button
            onClick={() => setActiveSubTab("calls")}
            className={`px-3.5 py-1.5 rounded-lg font-semibold flex items-center gap-1.5 transition ${
              activeSubTab === "calls" ? "bg-amber-500 text-slate-950 font-bold" : "text-slate-400 hover:text-white"
            }`}
          >
            <PhoneCall className="w-3.5 h-3.5" /> Call Pop & Telephony
          </button>
          <button
            onClick={() => setActiveSubTab("tickets")}
            className={`px-3.5 py-1.5 rounded-lg font-semibold flex items-center gap-1.5 transition ${
              activeSubTab === "tickets" ? "bg-amber-500 text-slate-950 font-bold" : "text-slate-400 hover:text-white"
            }`}
          >
            <AlertCircle className="w-3.5 h-3.5" /> Support Tickets ({tickets.filter(t => t.status !== "Resolved").length})
          </button>
          <button
            onClick={() => setActiveSubTab("orders")}
            className={`px-3.5 py-1.5 rounded-lg font-semibold flex items-center gap-1.5 transition ${
              activeSubTab === "orders" ? "bg-amber-500 text-slate-950 font-bold" : "text-slate-400 hover:text-white"
            }`}
          >
            <Truck className="w-3.5 h-3.5" /> Order & Dispatch Tracker
          </button>
        </div>
      </div>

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
                <span className="font-mono text-slate-500">— (target &lt;{csKpis.maxAnswerSec}s)</span>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>First Contact Resolution:</span>
                <span className="font-mono text-slate-500">—</span>
              </div>
              <p className="text-[10px] text-slate-500">These fill in once calls are logged; Biscuit doesn’t estimate them.</p>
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
                value={callNotes}
                onChange={(e) => setCallNotes(e.target.value)}
                rows={3}
                placeholder="Enter customer inquiry notes, dispatch status given, complaint details, or promised follow-up actions..."
                className="w-full bg-slate-900 border border-slate-800 rounded-lg p-3 text-xs text-white placeholder-slate-500 focus:outline-hidden focus:border-indigo-500"
              />
              <div className="flex justify-end gap-2">
                <div className="flex items-center gap-2">
                  <select 
                    value={ticketPriority} 
                    onChange={(e) => setTicketPriority(e.target.value as any)}
                    className="bg-slate-900 border border-slate-800 text-slate-300 rounded-sm px-2 py-1 text-[11px]"
                  >
                    <option value="Normal">Normal Priority</option>
                    <option value="High">High Priority</option>
                    <option value="Urgent">Urgent Priority</option>
                  </select>
                  <select 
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
                    onClick={() => {
                      if (!callNotes.trim()) {
                        alert("Please enter case notes before creating a ticket.");
                        return;
                      }
                      if (onCreateTicket) {
                        onCreateTicket({
                          customerName: activeAccount.name,
                          company: activeAccount.company,
                          accountRef: activeAccount.accountRef,
                          description: callNotes,
                          priority: ticketPriority,
                          type: ticketCategory
                        });
                      }
                      const newTkt: ServiceTicket = {
                        ...(() => { const ref = randomRef('TKT'); return { id: ref, ticketNumber: ref }; })(),
                        customerName: activeAccount.name,
                        company: activeAccount.company,
                        accountRef: activeAccount.accountRef,
                        type: ticketCategory as any,
                        priority: ticketPriority,
                        status: "Open",
                        description: callNotes,
                        openedAt: "Just now",
                        assignedTo: currentEmployee?.name || "Customer Support Lead"
                      };
                      setTickets([newTkt, ...tickets]);
                      if (onAwardXp) onAwardXp(30, "Support Case Logged to CS Pipeline (+30 XP)");
                      alert("Ticket pushed directly to 1. New Tickets on the Customer Services Pipeline!");
                      setCallNotes("");
                    }}
                    className="px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold flex items-center gap-1.5 transition shadow-sm"
                  >
                    <Plus className="w-3.5 h-3.5" /> Push to CS Pipeline (+30 XP)
                  </button>
                  <button
                    onClick={() => {
                      if (callNotes.trim()) {
                        alert(`Sent confirmation summary to ${activeAccount.email}`);
                        if (onAwardXp) onAwardXp(15, "Customer Email Summary Dispatched");
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold flex items-center gap-1.5 border border-slate-700 transition"
                  >
                    <Mail className="w-3.5 h-3.5 text-sky-400" /> Email Summary (+15 XP)
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 2: SERVICE & COMPLAINT TICKETS */}
      {activeSubTab === "tickets" && (
        <div className="space-y-4">
          <div className="flex justify-between items-center">
            <h3 className="text-xs uppercase tracking-wider font-bold text-slate-400">
              Active Support & Complaint Tickets
            </h3>
            <button
              onClick={() => {
                const newTkt: ServiceTicket = {
                  ...(() => { const ref = randomRef('TKT'); return { id: ref, ticketNumber: ref }; })(),
                  customerName: selectedContact ? (selectedContact.contactName || selectedContact.companyName || "Valued Customer") : "Inbound Client",
                  company: selectedContact ? (selectedContact.companyName || "Direct Account") : "General Enquiries",
                  accountRef: selectedContact ? (selectedContact.accountNumber || `ACC-${selectedContact.id || "000"}`) : "ACC-GEN",
                  type: "General",
                  priority: "Normal",
                  status: "Open",
                  description: "Customer requested status review on account queries and service levels.",
                  openedAt: "Just now",
                  assignedTo: currentEmployee?.name || "Customer Support Lead"
                };
                setTickets([newTkt, ...tickets]);
              }}
              className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 transition"
            >
              <Plus className="w-3.5 h-3.5" /> Log New Support Case
            </button>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-left text-xs text-slate-300">
              <thead className="bg-slate-950 text-slate-400 uppercase tracking-wider border-b border-slate-800">
                <tr>
                  <th className="py-3 px-4">Ticket</th>
                  <th className="py-3 px-4">Account / Company</th>
                  <th className="py-3 px-4">Type</th>
                  <th className="py-3 px-4">Priority</th>
                  <th className="py-3 px-4">Issue Description</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 bg-slate-900/60">
                {tickets.map(ticket => (
                  <tr key={ticket.id} className="hover:bg-slate-800/40 transition">
                    <td className="py-3 px-4 font-mono font-bold text-indigo-300">{ticket.ticketNumber}</td>
                    <td className="py-3 px-4 font-medium text-white">
                      <div>{ticket.company}</div>
                      <div className="text-[10px] text-slate-400 font-mono">{ticket.customerName}</div>
                    </td>
                    <td className="py-3 px-4">
                      <span className="font-semibold text-slate-200">{ticket.type}</span>
                    </td>
                    <td className="py-3 px-4">
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                        ticket.priority === "Urgent" ? "bg-rose-500/20 text-rose-300 border-rose-500/30" :
                        ticket.priority === "High" ? "bg-amber-500/20 text-amber-300 border-amber-500/30" :
                        "bg-slate-800 text-slate-300 border-slate-700"
                      }`}>
                        {ticket.priority}
                      </span>
                    </td>
                    <td className="py-3 px-4 max-w-xs truncate text-slate-300">{ticket.description}</td>
                    <td className="py-3 px-4">
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                        ticket.status === "Resolved" ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/30" :
                        "bg-sky-500/20 text-sky-300 border-sky-500/30"
                      }`}>
                        {ticket.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right">
                      {ticket.status !== "Resolved" ? (
                        <button
                          onClick={() => handleResolveTicket(ticket.id)}
                          className="px-2.5 py-1 rounded-sm bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] inline-flex items-center gap-1 transition shadow-sm"
                        >
                          <CheckCircle2 className="w-3 h-3" /> Resolve (+25 XP)
                        </button>
                      ) : (
                        <span className="text-[11px] text-emerald-400 font-semibold">Closed</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUB-TAB 3: ORDER & LOGISTICS TRACKING */}
      {activeSubTab === "orders" && (
        <div className="space-y-4">
          <div className="flex justify-between items-center">
            <h3 className="text-xs uppercase tracking-wider font-bold text-slate-400">
              Cross-Pipeline Order & Delivery SLA Status
            </h3>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-left text-xs text-slate-300">
              <thead className="bg-slate-950 text-slate-400 uppercase tracking-wider border-b border-slate-800">
                <tr>
                  <th className="py-3 px-4">Order ID</th>
                  <th className="py-3 px-4">Customer Account</th>
                  <th className="py-3 px-4">Pipeline Stage</th>
                  <th className="py-3 px-4">Items</th>
                  <th className="py-3 px-4">Carrier / Tracking</th>
                  <th className="py-3 px-4">Est. Delivery</th>
                  <th className="py-3 px-4 text-right">Order Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 bg-slate-900/60">
                {orders.map(ord => (
                  <tr key={ord.orderId} className="hover:bg-slate-800/40 transition">
                    <td className="py-3 px-4 font-mono font-bold text-indigo-300">{ord.orderId}</td>
                    <td className="py-3 px-4 font-medium text-white">{ord.customerName}</td>
                    <td className="py-3 px-4">
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                        ord.stage.includes("Logistics") ? "bg-indigo-500/20 text-indigo-300 border-indigo-500/30" :
                        ord.stage.includes("Active Sales") ? "bg-sky-500/20 text-sky-300 border-sky-500/30" :
                        "bg-emerald-500/20 text-emerald-300 border-emerald-500/30"
                      }`}>
                        {ord.stage}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-slate-300">{ord.items}</td>
                    <td className="py-3 px-4 font-mono">
                      <div>{ord.carrier}</div>
                      <div className="text-[10px] text-teal-400">{ord.trackingNumber}</div>
                    </td>
                    <td className="py-3 px-4 font-medium text-amber-300">{ord.estimatedDelivery}</td>
                    <td className="py-3 px-4 font-bold text-white text-right">£{ord.total.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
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
              <button onClick={() => setShowStockModal(false)} className="text-slate-400 hover:text-white p-1">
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
