'use client';

import { locale, taxWord, TaxWord } from '../packages/storage/src/country';
import { useCosts } from './useCosts';
import { useInMoney } from './InMoney';
import React, { useState, useEffect, useMemo } from 'react';
import { db } from '../packages/storage/src/db';
import {
  Building,
  Plus,
  FileText,
  CheckCircle2,
  Clock,
  DollarSign,
  Upload,
  ShieldCheck,
  AlertCircle,
  Search,
  Filter,
  Download,
  Calendar,
  Layers,
  ArrowRight,
  TrendingDown,
  Building2,
  Check,
  X,
  FileSpreadsheet,
  Mail,
  Send,
  MessagesSquare,
} from 'lucide-react';
import { loadInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { missingForPurchaseOrder, PurchaseOrderDocument, purchaseOrderEmail, purchaseOrderVat } from '../packages/storage/src/purchaseOrderEmail';
import { purchaseOrderFileName, purchaseOrderPdf } from '../packages/storage/src/documentPdf';
import { downloadPdf, sendDocument } from '../packages/storage/src/sendDocument';
import { mailStatus } from '../packages/storage/src/mailer';
import { useRecords } from '../packages/storage/src/useRecords';
import { ApprovalRequest, canDecideApproval, decideApproval, loadStructure, requestApproval } from '../packages/storage/src/approvals';
import { approvalNeeded } from '../packages/storage/src/businessStructure';
import { db as approvalDb } from '../packages/storage/src/db';
import { addRecord } from '../packages/storage/src/recordTables';
import StockControl from './StockControl';
import { OwnFieldsCard, useHasOwn } from './OwnFields';
import { LockedDetails } from './LockedDetails';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { downloadCsv } from '../packages/storage/src/csv';
import { liveQuery } from 'dexie';
import { randomRef } from '../packages/storage/src/refs';
import { RecordTalkWindow } from './RecordTalk';
import { useOpenRecord, useWanted } from './openRecord';
import { BoardItems, useBoardLinks } from './BoardItems';
import { nextPONumber } from '../packages/storage/src/purchaseNumbers';
import { homeSign, homeUnit, ukTax } from '../packages/storage/src/homeCurrency';

export type TimeframeFilter = 'day' | 'week' | 'month' | 'quarter' | 'year' | 'ytd';

export interface Vendor {
  id: string;
  name: string;
  contact: string;
  email: string;
  vatNumber: string;
  status: 'Approved' | 'Pending Review' | 'Dormant';
  paymentTerms: string;
  /** The business's own fields (ownFields.ts). */
  customFields?: Record<string, unknown>;
}

export interface PurchaseOrder {
  id: string;
  poNumber: string;
  vendorName: string;
  item: string;
  description: string;
  quantity: number;
  unitPrice: number;
  amount: number;
  status: 'Draft' | 'Approved' | 'Sent' | 'Part received' | 'Received' | 'Cancelled';
  createdAt: string;
  approvedBy?: string;
  /** Turned down: it stays a draft that can't be sent until someone asks again and it's approved. */
  declinedBy?: string;
  approvalNote?: string;
  paymentType?: 'Finance Invoice' | 'Card Upfront';
  isPaidUpfront?: boolean;
}

export interface StockItem {
  id: string;
  sku: string;
  item: string;
  category: string;
  onHand: number;
  reserved: number;
  available: number;
  reorderLevel: number;
  location: string;
  lastRestocked: string;
}

export interface VendorQuote {
  id: string;
  quoteRef: string;
  vendorName: string;
  item: string;
  quantity: number;
  unitPrice: number;
  totalAmount: number;
  leadTimeDays: number;
  validUntil: string;
  status: 'Received' | 'Accepted' | 'Declined';
  createdAt: string;
}

export default function ProcurementDesk({ currentEmployee }: { currentEmployee?: any }) {
  const [activeTab, setActiveTab] = useState<'pos' | 'quotes' | 'vendors' | 'stock' | 'audit'>('pos');
  const [timeframe, setTimeframe] = useState<TimeframeFilter>('month');

  // Filters
  const [selectedVendorFilter, setSelectedVendorFilter] = useState<string>('all');
  const [itemSearchTerm, setItemSearchTerm] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  // Live Stock & Goods Inwards State

  // Stock comes from the stock engine's table (stockStore.ts), shared live with every screen.
  const [inventory, setInventory] = useState<StockItem[]>([]);
  const [receivePoId, setReceivePoId] = useState<string | null>(null);
  useEffect(() => {
    const sub = liveQuery(() => db.inventory.toArray()).subscribe({
      next: rows => setInventory(rows.map(r => ({ id: String(r.id), sku: r.sku, item: r.name, category: r.category, onHand: r.onHand, reserved: r.reserved, available: r.availableToSell, reorderLevel: r.reorderPoint ?? 0, location: r.binLocation, lastRestocked: r.updatedAt?.slice(0, 10) || '' }))),
      error: () => {},
    });
    return () => sub.unsubscribe();
  }, []);

  // Modals
  const [showPOModal, setShowPOModal] = useState(false);
  const [showVendorModal, setShowVendorModal] = useState(false);
  const [showQuoteModal, setShowQuoteModal] = useState(false);

  // PO Email Dispatch Modal State
  const [emailModalPO, setEmailModalPO] = useState<{
    po: PurchaseOrder;
    vendorEmail: string;
    quoteRef?: string;
    leadTimeDays?: number;
    doc: PurchaseOrderDocument;
  } | null>(null);
  const [canSend, setCanSend] = useState(false);
  const [sendMsg, setSendMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [emailSubject, setEmailSubject] = useState('');
  const [emailBody, setEmailBody] = useState('');
  const [emailMissing, setEmailMissing] = useState<string[]>([]);

  // Vendors, purchase orders and quotes live in their own tables (recordTables.ts),
  // shared live with every other screen.
  const [vendors, setVendors] = useRecords<Vendor>('procurementVendors');
  const ownSupplierFields = useHasOwn('supplier'), onBoards = useBoardLinks('supplier'), supplierFields = ownSupplierFields || onBoards;
  const [openVendor, setOpenVendor] = useState('');
  const [talk, setTalk] = useState<{ id: string; name: string } | null>(null);
  useOpenRecord('supplier', (id) => { setActiveTab('vendors'); setOpenVendor(id); });
  useWanted('stock', () => setActiveTab('stock'));
  useOpenRecord('purchase', (id) => { setActiveTab('pos'); void db.table('purchaseOrders').get(id).then((o: any) => o && setTalk({ id, name: o.poNumber })); });
  const [pos, setPos] = useRecords<PurchaseOrder>('purchaseOrders');
  const [quotes, setQuotes] = useRecords<VendorQuote>('vendorQuotes');

  // Form states
  const [newVendor, setNewVendor] = useState({ name: '', contact: '', email: '', vatNumber: '', paymentTerms: 'Net 30' });
  const [newPO, setNewPO] = useState({ vendorName: '', item: '', description: '', quantity: 1, unitPrice: 0, paymentType: 'Finance Invoice' as 'Finance Invoice' | 'Card Upfront' });
  const [newQuote, setNewQuote] = useState({ vendorName: '', quoteRef: '', item: '', quantity: 100, unitPrice: 0, leadTimeDays: 3, validUntil: '' });

  // Timeframe validation helper
  const isWithinTimeframe = (dateStr: string, tf: TimeframeFilter) => {
    const date = new Date(dateStr);
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    if (tf === 'day') {
      return date >= startOfToday;
    }
    if (tf === 'week') {
      const oneWeekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      return date >= oneWeekAgo;
    }
    if (tf === 'month') {
      const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
      return date >= startOfMonth;
    }
    if (tf === 'quarter') {
      const currentQuarter = Math.floor(now.getMonth() / 3);
      const startOfQuarter = new Date(now.getFullYear(), currentQuarter * 3, 1);
      return date >= startOfQuarter;
    }
    if (tf === 'year') {
      const startOfYear = new Date(now.getFullYear(), 0, 1);
      return date >= startOfYear;
    }
    if (tf === 'ytd') {
      const startOfYear = new Date(now.getFullYear(), 0, 1);
      return date >= startOfYear && date <= now;
    }
    return true;
  };

  // Drafts someone senior still has to decide on.
  const [waiting, setWaiting] = useState<ApprovalRequest[]>([]);
  useEffect(() => {
    const sub = liveQuery(() => approvalDb.approvals.where('status').equals('pending').toArray()).subscribe({ next: setWaiting, error: () => {} });
    return () => sub.unsubscribe();
  }, []);
  const requestFor = (po: PurchaseOrder) => (po.status === 'Draft' ? waiting.find((r) => r.ref === po.id) : undefined);
  const isDeclined = (po: PurchaseOrder) => po.status === 'Draft' && !requestFor(po) && !!(po.declinedBy || po.approvalNote);
  const statusOf = (po: PurchaseOrder) => (isDeclined(po) ? 'Declined' : requestFor(po) ? 'Waiting for approval' : po.status);

  // Filtered datasets
  const filteredPOs = useMemo(() => {
    return pos.filter(po => {
      if (!isWithinTimeframe(po.createdAt, timeframe)) return false;
      if (selectedVendorFilter !== 'all' && po.vendorName !== selectedVendorFilter) return false;
      if (statusFilter !== 'all' && statusOf(po) !== statusFilter) return false;
      if (itemSearchTerm) {
        const term = itemSearchTerm.toLowerCase();
        const matchItem = po.item?.toLowerCase().includes(term);
        const matchDesc = po.description?.toLowerCase().includes(term);
        const matchPO = po.poNumber.toLowerCase().includes(term);
        if (!matchItem && !matchDesc && !matchPO) return false;
      }
      return true;
    });
  }, [pos, timeframe, selectedVendorFilter, statusFilter, itemSearchTerm, waiting]);

  const filteredQuotes = useMemo(() => {
    return quotes.filter(q => {
      if (!isWithinTimeframe(q.createdAt, timeframe)) return false;
      if (selectedVendorFilter !== 'all' && q.vendorName !== selectedVendorFilter) return false;
      if (itemSearchTerm) {
        const term = itemSearchTerm.toLowerCase();
        const matchItem = q.item?.toLowerCase().includes(term);
        const matchRef = q.quoteRef.toLowerCase().includes(term);
        if (!matchItem && !matchRef) return false;
      }
      return true;
    });
  }, [quotes, timeframe, selectedVendorFilter, itemSearchTerm]);

  // Aggregate metrics
  // Drafts, whether waiting or declined, aren't money committed yet.
  const committedPOs = filteredPOs.filter((p) => p.status !== 'Draft' && p.status !== 'Cancelled');
  const totalPOSpend = committedPOs.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
  const totalQuotesValue = filteredQuotes.reduce((sum, q) => sum + (Number(q.totalAmount) || 0), 0);
  const costs = useCosts(), inMoney = useInMoney();
  /** A price, or why there isn't one. Never nothing, or £0. */
  const priced = (n: number | undefined) => (costs.hidden ? 'Hidden' : n == null ? 'No price yet' : `${homeSign()}${Number(n).toLocaleString(locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
  /** An order started by someone who couldn't see what it would cost. */
  const addPrice = (po: PurchaseOrder) => {
    const was: any[] = (po as any).lines?.length ? (po as any).lines : [{ sku: (po as any).sku, name: po.item, quantity: po.quantity, receivedQty: 0 }], lines: any[] = [];
    for (const l of was) {
      const said = prompt(`What does one ${l.name} cost, before ${taxWord()}?`, l.unitCost != null ? String(l.unitCost) : '');
      if (said === null) return;
      const n = Number(said.replace(/[£,\s]/g, ''));
      if (!said.trim() || !(n >= 0)) return alert('Give a price, such as 12.50.');
      lines.push({ ...l, unitCost: n });
    }
    const amount = Math.round(lines.reduce((t, l) => t + l.quantity * l.unitCost, 0) * 100) / 100;
    setPos(pos.map((p) => (p.id === po.id ? { ...p, lines, amount, unitPrice: lines.length === 1 ? lines[0].unitCost : amount } as any : p)));
  };
  const activeVendorsCount = new Set(filteredPOs.map(p => p.vendorName)).size;

  const vendorOf = (name: string) => vendors.find(v => v.name.trim().toLowerCase() === String(name || '').trim().toLowerCase());
  /** VAT to expect from a supplier: none unless their VAT number is saved. */
  const vatOn = (vendorName: string, net: number) => purchaseOrderVat({ net, vendorVatNumber: vendorOf(vendorName)?.vatNumber }).vat ?? 0;

  /** What the supplier is sent, from the order and the quote it came from if there was one. */
  const documentFor = (po: PurchaseOrder, quote?: VendorQuote): PurchaseOrderDocument => {
    const v = vendorOf(po.vendorName);
    const plain = `${po.quantity}x ${po.item}`;
    return {
      poNumber: po.poNumber, quoteRef: quote?.quoteRef || /^Fulfilled from Quote (.+?): /.exec(po.description || '')?.[1], vendorName: po.vendorName, vendorContact: v?.contact, vendorVatNumber: v?.vatNumber, paymentTerms: po.isPaidUpfront ? 'Paid by card' : v?.paymentTerms,
      item: po.item, quantity: po.quantity, unitPrice: po.unitPrice, lines: (po as any).lines, net: Number(po.amount) || 0, leadTimeDays: quote?.leadTimeDays,
      notes: po.description && po.description !== plain && !po.description.startsWith('Fulfilled from Quote') ? po.description : undefined,
      date: new Date(`${po.createdAt.slice(0, 10)}T12:00:00`).toLocaleDateString(locale()), sentBy: currentEmployee?.name,
    };
  };
  const openSend = async (po: PurchaseOrder, quote?: VendorQuote) => {
    const { company } = await loadInvoiceSettings();
    const doc = documentFor(po, quote);
    const vendorEmail = vendorOf(po.vendorName)?.email || '';
    const mail = purchaseOrderEmail(doc, company);
    setEmailMissing(missingForPurchaseOrder(company, vendorEmail));
    setEmailSubject(mail.subject);
    setEmailBody(mail.text);
    setSendMsg(null);
    mailStatus().then(m => setCanSend(m.canSend)).catch(() => {});
    setEmailModalPO({ po, vendorEmail, quoteRef: doc.quoteRef, leadTimeDays: quote?.leadTimeDays, doc });
  };
  const savePdf = async (doc: PurchaseOrderDocument) => {
    const { company } = await loadInvoiceSettings();
    downloadPdf(await purchaseOrderPdf(doc, company), purchaseOrderFileName(doc, company));
  };
  const emailOrder = async () => {
    if (!emailModalPO) return;
    setSendMsg({ ok: true, text: 'Sending…' });
    try {
      const { company } = await loadInvoiceSettings();
      const r = await sendDocument({ to: emailModalPO.vendorEmail, subject: emailSubject, text: emailBody, pdf: await purchaseOrderPdf(emailModalPO.doc, company), filename: purchaseOrderFileName(emailModalPO.doc, company) });
      if (r.sent) return await handleTransmitAndArchivePO(r.message);
      setSendMsg({ ok: true, text: emailModalPO.po.status === 'Approved' ? `${r.message} Then press “Mark as sent”.` : r.message });
    } catch (e) { setSendMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); }
  };

  // Handlers
  /**
   * Purchase orders over the business's limit wait as drafts until someone
   * senior enough approves them (Management → Approvals). Returns true if it can go ahead now.
   */
  const needsSignOff = async (id: string, poNumber: string, vendor: string, amount: number): Promise<{ ok: boolean; who?: string }> => {
    if (!currentEmployee?.id) return { ok: true };
    const s = await loadStructure();
    const need = approvalNeeded(s.rules, { poValue: amount });
    if (!need.rank) return { ok: true };
    const req = await requestApproval('purchase_order', id, `${poNumber} · ${vendor || 'supplier to confirm'}`, amount, need, currentEmployee);
    if (!req) return { ok: true };
    const names = (await approvalDb.employees.bulkGet(req.approverIds)).filter(Boolean).map((p) => p!.name);
    return { ok: false, who: names.join(' or ') || 'a director' };
  };

  const approveDraft = async (po: PurchaseOrder, vendorName: string) => {
    const open = (await approvalDb.approvals.where('ref').equals(po.id).toArray()).find((r) => r.status === 'pending');
    if (open) {
      if (!currentEmployee || !canDecideApproval(currentEmployee, open)) return alert(`${po.poNumber} is waiting for approval: ${open.reasons.join('; ')}.`);
      await decideApproval(open.id, currentEmployee, true);
    } else {
      const gate = await needsSignOff(po.id, po.poNumber, vendorName, Number(po.amount) || 0);
      if (!gate.ok) {
        setPos(pos.map(p => p.id === po.id ? { ...p, vendorName, declinedBy: undefined, approvalNote: undefined } : p));
        return alert(`${po.poNumber} needs approval from ${gate.who}. It's in their Approvals list.`);
      }
    }
    setPos(pos.map(p => p.id === po.id ? { ...p, vendorName, status: 'Approved', approvedBy: currentEmployee?.name || 'Procurement', declinedBy: undefined, approvalNote: undefined } : p));
  };

  const handleCreatePO = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPO.vendorName || !newPO.item) return;
    const poNum = nextPONumber(pos);
    // Someone who can't see costs starts the order, and someone who can adds the price.
    const blind = costs.hidden, calculatedAmount = Number(newPO.quantity) * Number(newPO.unitPrice);
    const stocked = inventory.find(i => i.item.toLowerCase() === newPO.item.trim().toLowerCase() || i.sku.toLowerCase() === newPO.item.trim().toLowerCase());
    const poId = `po-${Date.now()}`;
    const gate = blind ? { ok: false, who: costs.ask } : await needsSignOff(poId, poNum, newPO.vendorName, calculatedAmount);
    // Nothing is paid until it's approved.
    const isCard = newPO.paymentType === 'Card Upfront' && gate.ok && !inMoney;
    const entry: PurchaseOrder = {
      id: poId,
      poNumber: poNum,
      vendorName: newPO.vendorName,
      item: newPO.item,
      description: newPO.description || `${newPO.quantity}x ${newPO.item}`,
      quantity: Number(newPO.quantity) || 1,
      unitPrice: (blind ? undefined : Number(newPO.unitPrice) || 0) as number,
      amount: (blind ? undefined : calculatedAmount) as number,
      status: gate.ok ? 'Approved' : 'Draft',
      createdAt: new Date().toISOString().substring(0, 10),
      approvedBy: gate.ok ? (currentEmployee?.name || 'Authorized Procurement Officer') : undefined,
      paymentType: newPO.paymentType,
      isPaidUpfront: isCard,
      ...({ sku: stocked?.sku, lines: [{ sku: stocked?.sku, name: stocked?.item || newPO.item, quantity: Number(newPO.quantity) || 1, unitCost: blind ? undefined : Number(newPO.unitPrice) || 0, receivedQty: 0 }] } as any),
    };

    // If paid upfront via card, log immediate settled outgoing
    if (isCard) {
      try {
        const vat = vatOn(newPO.vendorName, calculatedAmount);
        addRecord('financialTransactions', {
          id: randomRef('TX', 10),
          type: 'outgoing',
          category: 'Supplier Payable',
          reference: `${poNum} (Corporate Card Upfront)`,
          counterparty: newPO.vendorName,
          grossAmount: calculatedAmount + vat,
          vatAmount: vat,
          netAmount: calculatedAmount,
          status: 'Settled',
          paymentMethod: 'Corporate Card',
          timestamp: new Date().toISOString()
        }).catch(console.warn);
      } catch (err) {
        console.warn(err);
      }
    }

    setPos([entry, ...pos]);
    setShowPOModal(false);
    if (blind) alert(`${poNum} is saved as a draft. ${costs.ask} needs to add the price before it can be approved.`);
    else if (!gate.ok) alert(`${poNum} needs approval from ${gate.who} before it can be sent${newPO.paymentType === 'Card Upfront' ? ' or paid' : ''}. It's in their Approvals list.`);
    setNewPO({ vendorName: '', item: '', description: '', quantity: 1, unitPrice: 0, paymentType: 'Finance Invoice' });
  };

  const handleCreateQuote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newQuote.vendorName || !newQuote.item) return;
    const ref = newQuote.quoteRef || randomRef('Q');
    const total = Number(newQuote.quantity) * Number(newQuote.unitPrice);
    const entry: VendorQuote = {
      id: `q-${Date.now()}`,
      quoteRef: ref,
      vendorName: newQuote.vendorName,
      item: newQuote.item,
      quantity: Number(newQuote.quantity) || 1,
      unitPrice: Number(newQuote.unitPrice) || 0,
      totalAmount: total,
      leadTimeDays: Number(newQuote.leadTimeDays) || 3,
      validUntil: newQuote.validUntil || new Date(Date.now() + 30 * 86400000).toISOString().substring(0, 10),
      status: 'Received',
      createdAt: new Date().toISOString().substring(0, 10)
    };
    setQuotes([entry, ...quotes]);
    setShowQuoteModal(false);
    setNewQuote({ vendorName: '', quoteRef: '', item: '', quantity: 100, unitPrice: 0, leadTimeDays: 3, validUntil: '' });
  };

  const handleConvertQuoteToPO = async (quote: VendorQuote) => {
    const poNum = nextPONumber(pos);
    const poId = `po-${Date.now()}`;
    const gate = await needsSignOff(poId, poNum, quote.vendorName, Number(quote.totalAmount) || 0);
    if (!gate.ok) alert(`${poNum} needs approval from ${gate.who} before it can be sent. It's in their Approvals list.`);
    const newPOEntry: PurchaseOrder = {
      id: poId,
      poNumber: poNum,
      vendorName: quote.vendorName,
      item: quote.item,
      description: `Fulfilled from Quote ${quote.quoteRef}: ${quote.quantity}x ${quote.item}`,
      quantity: quote.quantity,
      unitPrice: quote.unitPrice,
      amount: quote.totalAmount,
      status: gate.ok ? 'Approved' : 'Draft',
      createdAt: new Date().toISOString().substring(0, 10),
      approvedBy: gate.ok ? (currentEmployee?.name || 'Authorized Procurement Officer') : undefined
    };

    setPos([newPOEntry, ...pos]);
    setQuotes(quotes.map(q => q.id === quote.id ? { ...q, status: 'Accepted' } : q));

    // An order waiting for approval can't go to the supplier yet.
    if (!gate.ok) return;

    await openSend(newPOEntry, quote);
  };

  const handleTransmitAndArchivePO = async (how = '') => {
    if (!emailModalPO) return;
    const { po } = emailModalPO;
    if (pos.find(p => p.id === po.id)?.status === 'Draft') return alert(`${po.poNumber} is still waiting for approval.`);

    // Sending a copy again must not take an order that has arrived back to “Sent”.
    if (po.status !== 'Approved') {
      setEmailModalPO(null);
      if (how) alert(`✅ ${how}`);
      return;
    }

    // 1. Update PO status to Sent (from the latest list: sending an email takes a moment)
    setPos(list => list.map(p => p.id === po.id ? { ...p, status: p.status === 'Approved' ? 'Sent' : p.status } : p)); // sent again after some of it came: it still came

    // The bill to pay is added when the supplier's invoice is checked, or typed in.

    // 2. Post Finance To-Do Action in Newsfeed
    try {
      await db.newsFeed.add({
        title: `ACTION REQUIRED: Supplier Payable ${po.poNumber}`,
        content: `Procurement dispatched PO ${po.poNumber} to ${po.vendorName} (${homeSign()}${po.amount.toFixed(2)} Net + ${homeSign()}${vatOn(po.vendorName, po.amount).toFixed(2)} ${taxWord()}). Awaiting supplier invoice & settlement clearance.`,
        category: 'Finance To-Do',
        department: 'Finance',
        actor: currentEmployee?.name || 'Authorized Procurement Officer',
        badgeColor: 'border-amber-500/40 text-amber-300 bg-amber-500/10',
        createdAt: new Date().toISOString()
      });
    } catch (err) {
      console.warn('Failed to post newsfeed action', err);
    }

    setEmailModalPO(null);
    setActiveTab('audit');
    alert(`✅ ${how ? `${how}\n\n` : ''}Purchase order ${po.poNumber} is marked as sent, and queued for the Finance team.`);
  };

  const handleRegisterVendor = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newVendor.name) return;
    const entry: Vendor = {
      id: `ven-${newRecordId()}`,
      ...newVendor,
      status: 'Approved'
    };
    setVendors([...vendors, entry]);
    setShowVendorModal(false);
    setNewVendor({ name: '', contact: '', email: '', vatNumber: '', paymentTerms: 'Net 30' });
  };

  // Generate Procurement Audit Report (.CSV)
  const handleExportProcurementReport = () => {
    const reportData = [
      ['PROCUREMENT & VENDOR AUDIT REPORT'],
      ['Timeframe Horizon', timeframe.toUpperCase()],
      ['Generated By', currentEmployee?.name || 'Authorized Procurement Officer'],
      ['Generated At', new Date().toISOString()],
      ['Vendor Filter', selectedVendorFilter],
      ['Status Filter', statusFilter],
      ['', ''],
      ['AUDIT SUMMARY', ''],
      ['Total Purchase Orders Issued', committedPOs.length],
      [`Total Committed Spend (${homeUnit()})`, priced(totalPOSpend)],
      ['Total Received Quotes', filteredQuotes.length],
      [`Quotes Pipeline Value (${homeUnit()})`, priced(totalQuotesValue)],
      ['', ''],
      ['PURCHASE ORDER AUDIT LOG', ''],
      ['Date', 'PO Number', 'Vendor', 'Item / Spec', 'Quantity', `Unit Price (${homeUnit()})`, `Net Amount (${homeUnit()})`, `${TaxWord()} to expect (${homeUnit()})`, `Gross Amount (${homeUnit()})`, 'Status', 'Authorized By']
    ];

    filteredPOs.forEach(p => {
      const net = p.amount;
      const vat = vatOn(p.vendorName, net);
      const gross = net + vat;
      reportData.push([
        p.createdAt,
        p.poNumber,
        p.vendorName,
        p.item,
        p.quantity,
        ...(costs.hidden || net == null ? [priced(p.unitPrice), priced(net), priced(net), priced(net)] : [Number(p.unitPrice).toFixed(2), net.toFixed(2), vat.toFixed(2), gross.toFixed(2)]),
        statusOf(p),
        p.approvedBy || (p.status === 'Draft' ? '' : 'Automated')
      ]);
    });

    reportData.push(['', '']);
    reportData.push(['RECEIVED QUOTES TENDER COMPARISON', '']);
    reportData.push(['Received Date', 'Quote Ref', 'Vendor', 'Item', 'Quantity', `Unit Price (${homeUnit()})`, `Total Value (${homeUnit()})`, 'Lead Time (Days)', 'Valid Until', 'Status']);

    filteredQuotes.forEach(q => {
      reportData.push([
        q.createdAt,
        q.quoteRef,
        q.vendorName,
        q.item,
        q.quantity,
        ...(costs.hidden || q.totalAmount == null ? [priced(q.unitPrice), priced(q.totalAmount)] : [Number(q.unitPrice).toFixed(2), q.totalAmount.toFixed(2)]),
        q.leadTimeDays,
        q.validUntil,
        q.status
      ]);
    });

    downloadCsv(reportData, `BiscuitCRM_Procurement_Audit_${timeframe}_${new Date().toISOString().substring(0, 10)}.csv`);
  };

  return (
    <div className="space-y-6">
      {/* Top Banner & Audit Actions */}
      <div className="p-5 rounded-2xl bg-linear-to-r from-slate-900 via-slate-900/90 to-slate-950 border border-slate-800 shadow-xs flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-indigo-500/10 text-indigo-400 border border-indigo-500/20">
            <Building2 className="w-5 h-5"/>
          </div>
          <div>
            <h3 className="font-bold text-slate-100 text-sm flex items-center gap-2">
              Buying and suppliers

            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Purchase orders, suppliers’ quotes, and what you’ve spent.
          </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            onClick={handleExportProcurementReport}
            className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-bold inline-flex items-center gap-1.5 shadow-sm transition"
          >
            <Download className="w-3.5 h-3.5 text-indigo-400"/> Export Audit Report
          </button>
          {!costs.hidden && <button
            onClick={() => setShowQuoteModal(true)}
            className="px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold inline-flex items-center gap-1.5 transition shadow-sm"
          >
            <Plus className="w-3.5 h-3.5"/> Log Received Quote
          </button>}
          <button
            onClick={() => setShowVendorModal(true)}
            className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-bold inline-flex items-center gap-1.5 transition"
          >
            <Plus className="w-3.5 h-3.5"/> Register Vendor
          </button>
          <button
            onClick={() => setShowPOModal(true)}
            className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm transition"
          >
            <Plus className="w-3.5 h-3.5"/> Raise Purchase Order
          </button>
        </div>
      </div>

      {/* Navigation Sub-Tabs & Multi-Timeframe Controls */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-800 pb-3">
        {/* Sub-Tab Navigation */}
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'pos', label: `Purchase Orders (${filteredPOs.length})`, icon: FileText },
            { id: 'quotes', label: `Received Quotes (${filteredQuotes.length})`, icon: FileSpreadsheet },
            { id: 'vendors', label: `Approved Vendors (${vendors.length})`, icon: Building },
            { id: 'stock', label: `Live Stock Levels (${inventory.length})`, icon: Layers },
            { id: 'audit', label: 'What’s been spent', icon: ShieldCheck }
          ].map(tab => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id as any)}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition ${
                  active
                    ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-600/20'
                    : 'bg-slate-900/60 text-slate-400 hover:text-slate-200 hover:bg-slate-800 border border-slate-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5"/>
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Multi-Timeframe Filter Pill: Day, Week, Month, Quarter, Year, YTD */}
        <div className="flex flex-wrap items-center gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800">
          <Calendar className="w-3.5 h-3.5 text-slate-500 ml-2"/>
          {[
            { id: 'day', label: 'Day (Today)' },
            { id: 'week', label: 'Week' },
            { id: 'month', label: 'Month' },
            { id: 'quarter', label: 'Quarter' },
            { id: 'year', label: 'Year' },
            { id: 'ytd', label: 'YTD' }
          ].map(tf => (
            <button aria-pressed={timeframe === tf.id}
              key={tf.id}
              onClick={() => setTimeframe(tf.id as TimeframeFilter)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition ${
                timeframe === tf.id
                  ? 'bg-purple-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
              }`}
            >
              {tf.label}
            </button>
          ))}
        </div>
      </div>

      {/* Aggregate KPI Metric Cards */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 space-y-1">
          <div className="flex items-center justify-between text-slate-400 text-xs">
            <span>Committed PO Spend</span>
            <DollarSign className="w-4 h-4 text-rose-400"/>
          </div>
          <div className="text-2xl font-black text-rose-400 font-mono">
            {priced(totalPOSpend)}
          </div>
          <p className="text-[11px] text-slate-500">
            {committedPOs.length} POs issued in {timeframe.toUpperCase()}
          </p>
        </div>

        <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 space-y-1">
          <div className="flex items-center justify-between text-slate-400 text-xs">
            <span>Received Quotes Tender</span>
            <Layers className="w-4 h-4 text-amber-400"/>
          </div>
          <div className="text-2xl font-black text-amber-400 font-mono">
            {priced(totalQuotesValue)}
          </div>
          <p className="text-[11px] text-slate-500">
            {filteredQuotes.length} quotes actively evaluated
          </p>
        </div>

        <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 space-y-1">
          <div className="flex items-center justify-between text-slate-400 text-xs">
            <span>Active Suppliers Audited</span>
            <Building className="w-4 h-4 text-sky-400"/>
          </div>
          <div className="text-2xl font-black text-sky-400 font-mono">
            {activeVendorsCount} Vendors
          </div>
          <p className="text-[11px] text-slate-500">Across {vendors.length} registered partners</p>
        </div>

        <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 space-y-1">
          <div className="flex items-center justify-between text-slate-400 text-xs">
            <span>Average order</span>
            <TrendingDown className="w-4 h-4 text-emerald-400"/>
          </div>
          <div className="text-2xl font-black text-emerald-400 font-mono">
            {priced(committedPOs.length > 0 ? totalPOSpend / committedPOs.length : 0)}
          </div>
          <p className="text-[11px] text-slate-500">Average transaction size</p>
        </div>
      </div>

      {/* Advanced Filter Ribbon (Vendor Filter, Item Search & Status Selector) */}
      <div className="p-4 rounded-xl bg-slate-900/80 border border-slate-800 flex flex-col md:flex-row items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3 w-full md:w-auto flex-1">
          {/* Item / Part Number / Keyword Search */}
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-2.5"/>
            <input aria-label="Search purchases"
              type="text"
              placeholder="Filter by item, spec or description..."
              value={itemSearchTerm}
              onChange={(e) => setItemSearchTerm(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-9 pr-3 py-2 text-xs text-slate-200 focus:outline-hidden focus:border-indigo-500 font-mono"
            />
          </div>

          {/* Vendor Filter Dropdown */}
          <div className="flex items-center gap-1.5">
            <Filter className="w-3.5 h-3.5 text-slate-500"/>
            <select aria-label="Vendor"
              value={selectedVendorFilter}
              onChange={(e) => setSelectedVendorFilter(e.target.value)}
              className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-200 focus:outline-hidden focus:border-indigo-500"
            >
              <option value="all">All Vendors ({vendors.length})</option>
              {vendors.map(v => (
                <option key={v.id} value={v.name}>{v.name}</option>
              ))}
            </select>
          </div>

          {/* Status Filter Dropdown */}
          {talk && <RecordTalkWindow key={talk.id} kind="purchase" id={talk.id} name={talk.name} onClose={() => setTalk(null)} />}
      {activeTab === 'pos' && (
            <select aria-label="Status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-200 focus:outline-hidden focus:border-indigo-500"
            >
              <option value="all">All Statuses</option>
              <option value="Approved">Approved</option>
              <option value="Sent">Sent</option>
              <option value="Received">Received</option>
              <option value="Draft">Draft</option>
              <option value="Waiting for approval">Waiting for approval</option>
              <option value="Declined">Declined</option>
            </select>
          )}
        </div>

        <div className="text-xs text-slate-400 font-mono">
          Showing {activeTab === 'pos' ? filteredPOs.length : filteredQuotes.length} matching entries
        </div>
      </div>

      {/* VIEW 1: PURCHASE ORDERS */}
      {activeTab === 'pos' && (
        <div className="overflow-x-auto rounded-xl border border-slate-800">
          <table className="w-full text-left text-xs text-slate-300">
            <thead className="bg-slate-950 text-slate-400 uppercase tracking-wider border-b border-slate-800">
              <tr>
                <th className="py-3 px-4">PO Number</th>
                <th className="py-3 px-4">Vendor</th>
                <th className="py-3 px-4">Item & Line Description</th>
                <th className="py-3 px-4 text-center">Qty</th>
                <th className="py-3 px-4 text-right">Unit Price</th>
                <th className="py-3 px-4 text-right">Net Value</th>
                <th className="py-3 px-4 text-center">Status</th>
                <th className="py-3 px-4">Issued Date</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 bg-slate-900/60">
              {filteredPOs.map(po => (
                <tr key={po.id} className="hover:bg-slate-800/40 transition">
                  <th scope="row" className="py-3 px-4 font-mono font-bold text-indigo-400">{po.poNumber}<button onClick={() => setTalk({ id: po.id, name: po.poNumber })} aria-label={`Messages about ${po.poNumber}`} title="Messages about this" className="ml-1.5 rounded-sm p-1 align-middle text-slate-400 hover:bg-slate-800 hover:text-amber-300"><MessagesSquare className="h-3.5 w-3.5" /></button></th>
                  <td className="py-3 px-4 font-semibold text-white">{po.vendorName}</td>
                  <td className="py-3 px-4">
                    <div className="font-bold text-slate-200">{po.item}</div>
                    <div className="text-[10px] text-slate-400">{po.description}</div>
                  </td>
                  <td className="py-3 px-4 text-center font-mono">{po.quantity}</td>
                  <td className="py-3 px-4 text-right font-mono text-slate-400">{priced(po.unitPrice)}</td>
                  <td className="py-3 px-4 text-right font-mono font-bold text-slate-100">{priced(po.amount)}</td>
                  <td className="py-3 px-4 text-center">
                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                      po.status === 'Approved' ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30' :
                      po.status === 'Sent' ? 'bg-sky-500/20 text-sky-300 border-sky-500/30' :
                      po.status === 'Received' ? 'bg-purple-500/20 text-purple-300 border-purple-500/30' :
                      isDeclined(po) ? 'bg-rose-500/20 text-rose-300 border-rose-500/30' :
                      'bg-amber-500/20 text-amber-300 border-amber-500/30'
                    }`}>
                      {statusOf(po)}
                    </span>
                    {isDeclined(po) && <div className="mt-1 text-[10px] text-rose-300">{po.declinedBy ? `By ${po.declinedBy}` : ''}{po.declinedBy && po.approvalNote ? ': ' : ''}{po.approvalNote}</div>}
                  </td>
                  <td className="py-3 px-4 font-mono text-slate-400">{po.createdAt}</td>
                  <td className="py-3 px-4 text-right">
                    {po.status === 'Draft' && !costs.hidden && po.amount == null && <button onClick={() => addPrice(po)} className="mr-1 rounded-sm bg-amber-500 px-2.5 py-1 text-[10px] font-bold text-slate-950">Add the price</button>}
                    {po.status === 'Draft' && costs.hidden && <span className="text-[10px] text-slate-400">Waiting for {costs.ask}</span>}
                    {po.status === 'Draft' && !costs.hidden && po.amount != null && (!requestFor(po) || (currentEmployee && canDecideApproval(currentEmployee, requestFor(po)!))) && (
                      <button
                        onClick={() => {
                          let vendorName = po.vendorName;
                          if (!vendorName) {
                            vendorName = (prompt(`Which supplier is ${po.poNumber} for?`) || '').trim();
                            if (!vendorName) return;
                          }
                          approveDraft(po, vendorName).catch((err) => alert(err?.message || err));
                        }}
                        className="mr-1 px-2.5 py-1 rounded-sm bg-indigo-600 hover:bg-indigo-500 text-white text-[10px] font-bold transition"
                      >
                        {isDeclined(po) ? 'Ask again' : 'Approve'}
                      </button>
                    )}
                    {po.status !== 'Draft' && po.status !== 'Cancelled' && !costs.hidden && po.amount != null && (
                      <>
                        <button onClick={() => openSend(po)} className="px-2.5 py-1 rounded-sm bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 text-[10px] font-bold transition mr-1">{po.status === 'Approved' ? 'Send to supplier' : 'Send again'}</button>
                        <button onClick={() => savePdf(documentFor(po))} aria-label={`Download ${po.poNumber} as a PDF`} className="px-2.5 py-1 rounded-sm bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 text-[10px] font-bold transition mr-1">PDF</button>
                      </>
                    )}
                    {(po.status === 'Sent' || po.status === 'Approved' || (po.status as string) === 'Part received') && (
                      <button
                        onClick={() => {
                          setReceivePoId(po.id);
                          setActiveTab('stock');
                        }}
                        className="px-2.5 py-1 rounded-sm bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-bold transition inline-flex items-center gap-1 shadow-sm"
                      >
                        <Check className="w-3 h-3"/> Receive Goods
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {filteredPOs.length === 0 && (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-slate-500">
                    No purchase orders match the current filter and timeframe ({timeframe}).
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* VIEW 2: RECEIVED QUOTES & TENDER COMPARISON */}
      {activeTab === 'quotes' && (
        <div className="overflow-x-auto rounded-xl border border-slate-800">
          <table className="w-full text-left text-xs text-slate-300">
            <thead className="bg-slate-950 text-slate-400 uppercase tracking-wider border-b border-slate-800">
              <tr>
                <th className="py-3 px-4">Quote Ref</th>
                <th className="py-3 px-4">Vendor</th>
                <th className="py-3 px-4">Item Spec</th>
                <th className="py-3 px-4 text-center">Quantity</th>
                <th className="py-3 px-4 text-right">Unit Price</th>
                <th className="py-3 px-4 text-right">Total Tender ({homeUnit()})</th>
                <th className="py-3 px-4 text-center">Lead Time</th>
                <th className="py-3 px-4">Valid Until</th>
                <th className="py-3 px-4 text-center">Status</th>
                <th className="py-3 px-4 text-right">Tender Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 bg-slate-900/60">
              {filteredQuotes.map(q => (
                <tr key={q.id} className="hover:bg-slate-800/40 transition">
                  <th scope="row" className="py-3 px-4 font-mono font-bold text-amber-400">{q.quoteRef}</th>
                  <td className="py-3 px-4 font-semibold text-white">{q.vendorName}</td>
                  <td className="py-3 px-4 font-bold text-slate-200">{q.item}</td>
                  <td className="py-3 px-4 text-center font-mono">{q.quantity}</td>
                  <td className="py-3 px-4 text-right font-mono text-emerald-400 font-bold">{priced(q.unitPrice)}</td>
                  <td className="py-3 px-4 text-right font-mono font-bold text-white">{priced(q.totalAmount)}</td>
                  <td className="py-3 px-4 text-center font-mono">{q.leadTimeDays} days</td>
                  <td className="py-3 px-4 font-mono text-slate-400">{q.validUntil}</td>
                  <td className="py-3 px-4 text-center">
                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                      q.status === 'Accepted' ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30' :
                      q.status === 'Declined' ? 'bg-rose-500/20 text-rose-300 border-rose-500/30' :
                      'bg-amber-500/20 text-amber-300 border-amber-500/30'
                    }`}>
                      {q.status}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-right">
                    {q.status === 'Received' && !costs.hidden && (
                      <button
                        onClick={() => handleConvertQuoteToPO(q)}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] inline-flex items-center gap-1 shadow-sm transition"
                      >
                        <Check className="w-3 h-3"/> Convert to PO
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {filteredQuotes.length === 0 && (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-slate-500">
                    No supplier quotes recorded for this timeframe ({timeframe}).
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* VIEW 3: APPROVED VENDORS */}
      {activeTab === 'vendors' && (
        <div className="overflow-x-auto rounded-xl border border-slate-800">
          <table className="w-full text-left text-xs text-slate-300">
            <thead className="bg-slate-950 text-slate-400 uppercase tracking-wider border-b border-slate-800">
              <tr>
                <th className="py-3 px-4">Vendor Name</th>
                <th className="py-3 px-4">Contact Person</th>
                <th className="py-3 px-4">Email</th>
                <th className="py-3 px-4 font-mono">{ukTax() ? 'VAT Number' : 'Tax number'}</th>
                <th className="py-3 px-4">Terms</th>
                <th className="py-3 px-4 text-center">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 bg-slate-900/60">
              {vendors.map(v => (
                <React.Fragment key={v.id}>
                <tr className="hover:bg-slate-800/40 transition">
                  <th scope="row" className="py-3 px-4 font-bold text-white">{v.name}{supplierFields && <button aria-expanded={openVendor === v.id} aria-label={`${openVendor === v.id ? 'Less' : 'More'} about ${v.name}`} onClick={() => setOpenVendor(openVendor === v.id ? '' : v.id)} className="ml-2 text-[11px] font-normal text-indigo-400 underline">{openVendor === v.id ? 'Less' : 'More'}</button>}</th>
                  <td className="py-3 px-4 text-slate-300">{v.contact}</td>
                  <td className="py-3 px-4 text-slate-400">{v.email}</td>
                  <td className="py-3 px-4 font-mono text-purple-300">{v.vatNumber}</td>
                  <td className="py-3 px-4 font-mono text-slate-300">{v.paymentTerms}</td>
                  <td className="py-3 px-4 text-center">
                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                      v.status === 'Approved' ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30' :
                      v.status === 'Pending Review' ? 'bg-amber-500/20 text-amber-300 border-amber-500/30' :
                      'bg-slate-800 text-slate-400 border-slate-700'
                    }`}>
                      {v.status}
                    </span>
                  </td>
                </tr>
                {openVendor === v.id && <tr><td colSpan={6} className="space-y-2 px-4 pb-3"><OwnFieldsCard on="supplier" id={v.id} values={v.customFields} /><LockedDetails on="supplier" id={v.id} /><BoardItems kind="supplier" id={v.id} /></td></tr>}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}

            {/* VIEW: LIVE STOCK LEVELS & GOODS IN AUDIT */}
      {activeTab === 'stock' && (
        <StockControl currentUser={currentEmployee?.name || 'Procurement'} openReceivePoId={receivePoId} onDone={() => setReceivePoId(null)} />
      )}

      {/* VIEW 4: SPEND AUDIT TRAIL */}
      {activeTab === 'audit' && (
        <div className="p-5 rounded-2xl bg-slate-900/60 border border-slate-800 space-y-4">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-bold text-white flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400"/> What’s been spent, and who approved it
            </h4>
            <span className="text-xs font-mono text-slate-400">
              Audit Period: {timeframe.toUpperCase()}
            </span>
          </div>

          <div className="space-y-3">
            {filteredPOs.map(p => (
              <div key={p.id} className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between text-xs">
                <div className="flex items-center gap-3">
                  <div className="p-2 rounded-lg bg-indigo-500/10 text-indigo-400 border border-indigo-500/20">
                    <FileText className="w-4 h-4"/>
                  </div>
                  <div>
                    <div className="font-bold text-white flex items-center gap-2">
                      {p.poNumber} &bull; {p.vendorName}
                      <span className="text-[10px] text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-1.5 py-0.2 rounded-sm font-mono">
                        {statusOf(p)}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400">
                      Line: {p.quantity}x {p.item} ({priced(p.unitPrice)}{costs.hidden || p.unitPrice == null ? '' : ' each'}) &bull; Authorized by {p.approvedBy || 'Management'}
                    </div>
                  </div>
                </div>
                <div className="text-right font-mono">
                  <div className="font-bold text-white">{priced(p.amount)}</div>
                  <div className="text-[10px] text-slate-500">{p.createdAt}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* MODAL 1: RAISE PURCHASE ORDER */}
      {showPOModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md shadow-2xl p-6 space-y-4">
            <div className="flex items-start justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <Plus className="w-4 h-4 text-indigo-400"/> New purchase order
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">Once it’s sent, the warehouse can book it in when it arrives.</p>
              </div>
              <button aria-label="Close" onClick={() => setShowPOModal(false)} className="text-slate-400 hover:text-white p-1">
                <X className="w-5 h-5"/>
              </button>
            </div>

            <form onSubmit={handleCreatePO} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Select Approved Vendor</label>
                <select aria-label="Select Approved Vendor"
                  required
                  value={newPO.vendorName}
                  onChange={(e) => setNewPO({ ...newPO, vendorName: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white focus:outline-hidden focus:border-indigo-500"
                >
                  <option value="">-- Choose Vendor --</option>
                  {vendors.map(v => (
                    <option key={v.id} value={v.name}>{v.name} ({v.paymentTerms})</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Item Title / Category</label>
                <input aria-label="Item Title / Category"
                  type="text"
                  required
                  placeholder="e.g. Export Shipping Cartons"
                  value={newPO.item}
                  onChange={(e) => setNewPO({ ...newPO, item: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white focus:outline-hidden focus:border-indigo-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Quantity</label>
                  <input aria-label="Quantity"
                    type="number"
                    min="1"
                    required
                    value={newPO.quantity}
                    onChange={(e) => setNewPO({ ...newPO, quantity: parseInt(e.target.value) || 1 })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white font-mono focus:outline-hidden focus:border-indigo-500"
                  />
                </div>
                {costs.hidden ? <p className="text-xs text-slate-300"><b className="mb-1 block font-semibold">Unit price</b>{costs.say} They’ll add it before it’s sent.</p> : <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Unit Price ({homeUnit()})</label>
                  <input aria-label="Unit Price"
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={newPO.unitPrice}
                    onChange={(e) => setNewPO({ ...newPO, unitPrice: parseFloat(e.target.value) || 0 })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white font-mono focus:outline-hidden focus:border-indigo-500"
                  />
                </div>}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Procurement Payment Terms</label>
                <div className="grid grid-cols-2 gap-2">
                  <button aria-pressed={newPO.paymentType === 'Finance Invoice'}
                    type="button"
                    onClick={() => setNewPO({ ...newPO, paymentType: 'Finance Invoice' })}
                    className={`p-2 rounded-xl border text-left text-xs font-bold transition ${
                      newPO.paymentType === 'Finance Invoice'
                        ? 'bg-purple-600/20 border-purple-500 text-purple-300'
                        : 'bg-slate-950 border-slate-800 text-slate-400'
                    }`}
                  >
                    <div>Finance Receives &amp; Pays</div>
                    <div className="text-[10px] font-normal text-slate-400">Invoice credit terms</div>
                  </button>
                  <button aria-pressed={newPO.paymentType === 'Card Upfront'}
                    type="button"
                    disabled={!!inMoney}
                    onClick={() => setNewPO({ ...newPO, paymentType: 'Card Upfront' })}
                    className={`p-2 rounded-xl border text-left text-xs font-bold transition ${
                      newPO.paymentType === 'Card Upfront'
                        ? 'bg-emerald-600/20 border-emerald-500 text-emerald-300'
                        : 'bg-slate-950 border-slate-800 text-slate-400'
                    }`}
                  >
                    <div>Procurement Card Upfront</div>
                    <div className="text-[10px] font-normal text-slate-400">{inMoney ? `This goes straight in the books, which are in Money. Ask ${inMoney.ask}.` : 'Immediate settlement'}</div>
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Detailed Specifications</label>
                <input aria-label="Detailed Specifications"
                  type="text"
                  placeholder="Optional specifications or delivery bay instructions"
                  value={newPO.description}
                  onChange={(e) => setNewPO({ ...newPO, description: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white focus:outline-hidden focus:border-indigo-500"
                />
              </div>

              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex justify-between text-xs font-mono">
                <span className="text-slate-400">Total before {taxWord()}:</span>
                <span className="text-white font-bold">{priced(Number(newPO.quantity) * Number(newPO.unitPrice))}</span>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowPOModal(false)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-400 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs"
                >
                  Issue Purchase Order
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: LOG RECEIVED QUOTE */}
      {showQuoteModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md shadow-2xl p-6 space-y-4">
            <div className="flex items-start justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <FileSpreadsheet className="w-4 h-4 text-amber-400"/> Log Supplier Quote Tender
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">Record received quotes for pricing audit comparison.</p>
              </div>
              <button aria-label="Close" onClick={() => setShowQuoteModal(false)} className="text-slate-400 hover:text-white p-1">
                <X className="w-5 h-5"/>
              </button>
            </div>

            <form onSubmit={handleCreateQuote} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Supplier / Vendor</label>
                <select aria-label="Supplier / Vendor"
                  required
                  value={newQuote.vendorName}
                  onChange={(e) => setNewQuote({ ...newQuote, vendorName: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white focus:outline-hidden focus:border-indigo-500"
                >
                  <option value="">-- Choose Vendor --</option>
                  {vendors.map(v => (
                    <option key={v.id} value={v.name}>{v.name}</option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Quote Reference</label>
                  <input aria-label="Quote Reference"
                    type="text"
                    placeholder="e.g. Q-9481"
                    value={newQuote.quoteRef}
                    onChange={(e) => setNewQuote({ ...newQuote, quoteRef: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white font-mono focus:outline-hidden focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Item Spec</label>
                  <input aria-label="Item Spec"
                    type="text"
                    required
                    placeholder="e.g. Wooden Pallets"
                    value={newQuote.item}
                    onChange={(e) => setNewQuote({ ...newQuote, item: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white focus:outline-hidden focus:border-indigo-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Quantity</label>
                  <input aria-label="Quantity"
                    type="number"
                    min="1"
                    required
                    value={newQuote.quantity}
                    onChange={(e) => setNewQuote({ ...newQuote, quantity: parseInt(e.target.value) || 1 })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white font-mono focus:outline-hidden focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Unit Price ({homeUnit()})</label>
                  <input aria-label="Unit Price"
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={newQuote.unitPrice}
                    onChange={(e) => setNewQuote({ ...newQuote, unitPrice: parseFloat(e.target.value) || 0 })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white font-mono focus:outline-hidden focus:border-indigo-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Lead Time (Days)</label>
                  <input aria-label="Lead Time (Days)"
                    type="number"
                    min="1"
                    value={newQuote.leadTimeDays}
                    onChange={(e) => setNewQuote({ ...newQuote, leadTimeDays: parseInt(e.target.value) || 1 })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white font-mono focus:outline-hidden focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Valid Until Date</label>
                  <input aria-label="Valid Until Date"
                    type="date"
                    value={newQuote.validUntil}
                    onChange={(e) => setNewQuote({ ...newQuote, validUntil: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2 text-xs text-white font-mono focus:outline-hidden focus:border-indigo-500"
                  />
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex justify-between text-xs font-mono">
                <span className="text-slate-400">Total Tender Value:</span>
                <span className="text-amber-400 font-bold">{homeSign()}{(Number(newQuote.quantity) * Number(newQuote.unitPrice)).toFixed(2)}</span>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowQuoteModal(false)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-400 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs"
                >
                  Save Quote Tender
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: REGISTER VENDOR */}
      {showVendorModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md shadow-2xl p-6 space-y-4">
            <div className="flex items-start justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <Building className="w-4 h-4 text-indigo-400"/> Add a supplier
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">Register vendor details and payment settlement terms.</p>
              </div>
              <button aria-label="Close" onClick={() => setShowVendorModal(false)} className="text-slate-400 hover:text-white p-1">
                <X className="w-5 h-5"/>
              </button>
            </div>

            <form onSubmit={handleRegisterVendor} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Company Name</label>
                <input aria-label="Company Name"
                  type="text"
                  required
                  placeholder="e.g. Northern Pallets Ltd"
                  value={newVendor.name}
                  onChange={(e) => setNewVendor({ ...newVendor, name: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white focus:outline-hidden focus:border-indigo-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Contact Name</label>
                  <input aria-label="Contact Name"
                    type="text"
                    placeholder="e.g. David Brown"
                    value={newVendor.contact}
                    onChange={(e) => setNewVendor({ ...newVendor, contact: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white focus:outline-hidden focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Email Address</label>
                  <input aria-label="Email Address"
                    type="email"
                    placeholder="orders@vendor.co.uk"
                    value={newVendor.email}
                    onChange={(e) => setNewVendor({ ...newVendor, email: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white focus:outline-hidden focus:border-indigo-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">{ukTax() ? 'VAT Reg Number' : 'Tax number'}</label>
                  <input aria-label={ukTax() ? 'VAT Reg Number' : 'Tax number'}
                    type="text"
                    placeholder="GB 998 1029 44"
                    value={newVendor.vatNumber}
                    onChange={(e) => setNewVendor({ ...newVendor, vatNumber: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white font-mono focus:outline-hidden focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Payment Terms</label>
                  <select aria-label="Payment Terms"
                    value={newVendor.paymentTerms}
                    onChange={(e) => setNewVendor({ ...newVendor, paymentTerms: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white focus:outline-hidden focus:border-indigo-500"
                  >
                    <option value="Pre-payment">Pre-payment</option>
                    <option value="Net 14">Net 14 Days</option>
                    <option value="Net 30">Net 30 Days</option>
                    <option value="Net 60">Net 60 Days</option>
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowVendorModal(false)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-400 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs"
                >
                  Register Vendor
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 4: PURCHASE ORDER EMAIL POPUP & AUDIT ARCHIVE */}
      {emailModalPO && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-2xl shadow-2xl p-6 space-y-4">
            <div className="flex items-start justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <Mail className="w-5 h-5 text-indigo-400"/> Send the purchase order
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  {canSend ? <>Send <span className="text-indigo-400 font-mono font-bold">{emailModalPO.po.poNumber}</span> from your own mailbox with the PDF attached. It’s marked as sent for you.</> : <>Open <span className="text-indigo-400 font-mono font-bold">{emailModalPO.po.poNumber}</span> in your email app, attach the PDF and send it, then mark it as sent.</>}
                </p>
              </div>
              <button aria-label="Close" onClick={() => setEmailModalPO(null)} className="text-slate-400 hover:text-white p-1">
                <X className="w-5 h-5"/>
              </button>
            </div>

            {emailMissing.length > 0 && (
              <p role="note" className="p-3 rounded-xl border border-amber-500/30 bg-amber-500/10 text-xs text-amber-200">
                Left out because Biscuit doesn&apos;t have it: {emailMissing.join(', ')}. Add it below, or save it in Finance → Invoices → Settings and the supplier&apos;s record.
              </p>
            )}
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Vendor Recipient</label>
                  <input aria-label="Vendor Recipient"
                    type="text"
                    disabled
                    value={`${emailModalPO.po.vendorName} (${emailModalPO.vendorEmail || 'no email address saved'})`}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-slate-400 cursor-not-allowed"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Order total</label>
                  <input aria-label="Order total"
                    type="text"
                    disabled
                    value={`${homeSign()}${emailModalPO.po.amount.toFixed(2)} before ${taxWord()}, ${homeSign()}${(emailModalPO.po.amount + vatOn(emailModalPO.po.vendorName, emailModalPO.po.amount)).toFixed(2)} with it`}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-emerald-400 font-mono font-bold cursor-not-allowed"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Subject Line</label>
                <input aria-label="Subject Line"
                  type="text"
                  value={emailSubject}
                  onChange={(e) => setEmailSubject(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white focus:outline-hidden focus:border-indigo-500 font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Email Body & Purchase Specifications</label>
                <textarea aria-label="Email Body & Purchase Specifications"
                  rows={9}
                  value={emailBody}
                  onChange={(e) => setEmailBody(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 text-xs text-slate-200 focus:outline-hidden focus:border-indigo-500 font-mono leading-relaxed"
                />
              </div>

              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between text-xs">
                <span className="text-slate-400 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-400"/> Marking it as sent adds it to the spend audit trail.
                </span>
                <span className="font-mono text-purple-300 font-bold">
                  {emailModalPO.quoteRef ? `Quote ${emailModalPO.quoteRef}` : 'No quote'}
                </span>
              </div>
            </div>

            {sendMsg && <p role={sendMsg.ok ? 'status' : 'alert'} className={`text-xs ${sendMsg.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{sendMsg.text}</p>}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <div className="flex items-center gap-2">
                <button type="button" onClick={emailOrder} disabled={sendMsg?.text === 'Sending…'} className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-bold text-xs inline-flex items-center gap-1.5 transition disabled:opacity-50">
                  <Send className="w-3.5 h-3.5 text-sky-400"/> {canSend ? 'Send with PDF' : 'Open in email app'}
                </button>
                <button type="button" onClick={() => savePdf(emailModalPO.doc)} className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-bold text-xs inline-flex items-center gap-1.5 transition">
                  <Download className="w-3.5 h-3.5 text-sky-400"/> Download PDF
                </button>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEmailModalPO(null)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-400 hover:text-white"
                >
                  Close
                </button>
                {emailModalPO.po.status === 'Approved' && (
                <button
                  type="button"
                  onClick={() => handleTransmitAndArchivePO()}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs inline-flex items-center gap-1.5 shadow-sm transition"
                >
                  <CheckCircle2 className="w-4 h-4"/> Mark as sent
                </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
