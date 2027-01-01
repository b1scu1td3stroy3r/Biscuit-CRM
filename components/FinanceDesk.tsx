'use client';

import MoneyIcon from './MoneyIcon';
import TaxRates from './TaxRates';
import { dayHere, locale, TaxWord, taxWord, inUK, here } from '../packages/storage/src/country';
import CompanyDetails from './CompanyDetails';
import { inTrouble, sayStatus } from '../packages/storage/src/companyFacts';
import { changeHold } from '../packages/storage/src/companyCheck';
import { InMoneyNote, useInMoney } from './InMoney';
import React, { useState, useEffect, useMemo } from 'react';
import { sayNames } from '../packages/storage/src/keptStore';
import { KeptHint, useKept } from './KeptDetails';
import { MotoPaymentForm } from './MotoPaymentForm';
import StripeConnection, { useStripeAccount } from './StripeConnection';
import PayPalConnection, { usePayPal } from './PayPalConnection';
import { computeVatReturn, defaultVatBasis, postingsForBankLine, PURCHASE_VAT_CODES, rateFor, splitGross, splitNet, VAT_CODES, VatBasis, VatCode, buyCode, chargesTax, usualBuy, usualCode, VatQuarter, vatQuarters } from '../packages/storage/src/vat';
import { ChevronLeft,
  FileSpreadsheet,
  CheckCircle2,
  Clock,
  Send,
  ExternalLink,
  Mail,
  Plus,
  AlertCircle,
  RefreshCw,
  Key,
  CreditCard,
  PhoneCall,
  Copy,
  Check,
  ShieldAlert,
  ShieldCheck,
  Building2,
  Landmark,
  HeartHandshake,
  Search,
  Filter,
  Users,
  Download,
  Printer,
  Calendar,
  ArrowUpRight,
  ArrowDownLeft,
  DollarSign,
  TrendingUp,
  Truck,
  Ban,
  FileText,
  ReceiptText,
  X,
  Wallet,
} from 'lucide-react';
import { VAT_SCHEME_EVENT } from '../packages/storage/src/sync/ledgerSync';
import { giftAidDue, giftAidOn, giftProblem } from '../packages/storage/src/giftAid';
import { Contact, EmployeeProfile, db, GiftAidClaim, IndustryModulesConfig } from '../packages/storage/src/db';
import { printHtml } from '../lib/printWindow';
import { canEditTaxInfo } from '../lib/permissions';
import { localDocs } from '../packages/storage/src/localDocs';
import { downloadCsv } from '../packages/storage/src/csv';
import { randomRef } from '../packages/storage/src/refs';
import { useRecords } from '../packages/storage/src/useRecords';
import SupplierPayments, { PayByHandNote } from './SupplierPayments';
import HmrcVatPanel from './HmrcVatPanel';
import VatNextSteps from './VatNextSteps';
import InvoicesDesk from './InvoicesDesk';
import { OpenTills } from './TillDesk';
import { useWanted } from './openRecord';
import BankMatchDesk from './BankMatchDesk';
import ExpensesDesk from './ExpensesDesk';
import FixedAssets from './FixedAssets';
import CashFlowPanel from './CashFlowPanel';
import AccountantPack from './AccountantPack';
import AskBiscuit from './AskBiscuit';
import BudgetsPanel from './BudgetsPanel';
import ProjectCosts from './ProjectCosts';
import WhatIf from './WhatIf';
import CisPanel from './CisPanel';
import ReportsPanel from './ReportsPanel';
import IncomeTaxPanel from './IncomeTaxPanel';
import StatementFolder from './StatementFolder';
import CorporationTaxEstimate from './CorporationTaxEstimate';
import PayrollPanel, { PayeOwed, PayrollDue } from './PayrollPanel';
import { payrollPaid } from '../packages/storage/src/payroll';
import { CIS_RATES, CisRate, cisOn, CisSettings, loadCis, subKey } from '../packages/storage/src/cis';
import { categoryFor, isWagesAccount } from '../packages/storage/src/sync/wages';
import { COST_KINDS, lastKind, onAccount, SUBCONTRACTORS } from '../packages/storage/src/costKinds';
import { billPostings, inPounds, isForeign } from '../packages/storage/src/supplierBills';
import TimeDesk from './TimeDesk';
import ReadReceipt from './ReadReceipt';
import UnrecordedCards from './UnrecordedCards';
import { Unrecorded, unrecordedCards } from '../packages/storage/src/cardCheck';
import { paymentId } from '../packages/storage/src/payLinks';
import { readReceipt } from './ExpensesDesk';
import { EXPENSE_CATEGORY } from '../packages/storage/src/expenses';
import { liveQuery } from 'dexie';
import { AmountDue, CURRENCIES, Invoice, agedDebtors, amountsDue, belongsTo, creditStatus, draftFromDeal, formatMoney, invoiceTotals, isOpen, paymentSplit, startingVat, ukDate } from '../packages/storage/src/invoicing';
import { invoiceForContact, issueInvoice, leaveCashAccounting, mirrorToContact, payInvoice } from '../packages/storage/src/invoiceStore';
import { ledgerStatements } from '../packages/storage/src/ledger';
import { settleSupplierBill } from '../packages/storage/src/bankMatchStore';
import BooksWaiting from './BooksWaiting';
import PaidByCard from './PaidByCard';
import { billedAgain } from '../packages/storage/src/cardOrders';
import { CreditNote, isRefundTo, KnownRefund, Refund, REFUND_CATEGORY, refundsKnown } from '../packages/storage/src/creditNotes';
import { CreditNoteModal, CreditNotesPanel } from './CreditNotes';
import { moneyIn } from '../packages/storage/src/moneyIn';
import { fetchHomeRate, loadInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { NO_TAX, RATE_FROM, home, homeMoney, homeSign, homeUnit, isHome, booksInPounds, ukTax, takesCards } from '../packages/storage/src/homeCurrency';

/** What a supplier's bill was for, and what's held back from it. */
/** Finance's screens that are only about the UK. */
const UK_ONLY = new Set(['payroll', 'cis', 'tax_hmrc', 'income_tax', 'gift_aid']);
const NO_EXTRAS = { costAccount: '', cis: false, cisRate: 30 as CisRate, materials: '', reverseCharge: false as boolean | 'abroad', currency: home(), fxRate: '' };

export type TimeframeFilter = 'day' | 'week' | 'month' | 'quarter' | 'year' | 'last_year';
export type LedgerFilter = 'all' | 'incomings' | 'outgoings';

interface FinanceDeskProps {
  contacts: Contact[];
  onContactUpdated: () => void;
  currentUser: string;
  currentProfile?: EmployeeProfile | null;
  employees?: EmployeeProfile[];
  /** The tab to start on. */
  startOn?: 'dashboard' | 'payments' | 'credit_control' | 'payables' | 'reconciliation' | 'tax_hmrc' | 'expenses' | 'cash_flow' | 'project_costs' | 'what_if' | 'accountant' | 'budgets' | 'time' | 'reports' | 'cis' | 'income_tax' | 'tax_rates' | 'payroll';
  /** Back to the simple view's Money screen. */
  onBack?: () => void;
  /** Go to Invoices and open a new one. Told when it has. */
  newInvoice?: { for?: number } | null;
  onNewInvoiceOpened?: () => void;
  /** Take payments: only this customer's, so the wrong one isn't charged during a call. */
  payFor?: { id: number; name: string } | null;
  onEveryone?: () => void;
}

export interface FinancialTransaction {
  id: string;
  type: 'incoming' | 'outgoing';
  category: 'Customer Settlement' | 'Payroll' | 'Shipping Courier' | 'Supplier Payable' | 'Credit Note Adjustment' | 'Customer Refund' | typeof EXPENSE_CATEGORY;
  reference: string;
  counterparty: string;
  grossAmount: number;
  vatAmount: number;
  netAmount: number;
  /** Supplier bills: the supplier's invoice number and date, and the VAT treatment chosen. */
  invoiceNumber?: string;
  invoiceDate?: string;
  vatCode?: VatCode;
  costAccount?: string;
  cis?: import('../packages/storage/src/cis').BillCis;
  reverseCharge?: boolean | 'abroad';
  currency?: string;
  fxRate?: number;
  foreignAmount?: number;
  paidGBP?: number;
  status: 'Settled' | 'Pending' | 'On Hold';
  paymentMethod: 'Stripe Card' | 'BACS / Direct Debit' | 'Bank Transfer' | 'Direct Payroll' | 'Credit Offset';
  timestamp: string;
}

const DUE_STATUS: Record<AmountDue<Contact>['status'], string> = { draft: 'Draft', not_invoiced: 'Not invoiced', issued: 'Issued', sent: 'Sent', part_paid: 'Part paid', overdue: 'Overdue', paid: 'Paid', void: 'Void' };

export default function FinanceDesk({
  contacts,
  onContactUpdated,
  currentUser,
  currentProfile = null,
  employees = [],
  startOn,
  onBack,
  newInvoice,
  onNewInvoiceOpened,
  payFor,
  onEveryone
}: FinanceDeskProps) {


  const [operatingBank, setOperatingBank] = useState({
    bankName: '',
    sortCode: '',
    accountNumber: ''
  });
    useEffect(() => {
    async function loadSavedBank() {
      if (db?.settings) {
        const saved: any = await db.settings.get('operatingBank');
        if (saved) {
          setOperatingBank({
            bankName: saved.bankName || '',
            sortCode: saved.sortCode || '',
            accountNumber: saved.accountNumber || ''
          });
        }
      }
    }
    loadSavedBank();
  }, []);

  
  // --- Quickbooks Parity: AR Aging & Client-Side Vector PDF Invoice Engine ---
  
  // --- QuickBooks Parity: Automated P&L and Balance Sheet Engine ---
  const [showStatutoryModal, setShowStatutoryModal] = useState(false);
  const [reportType, setReportType] = useState<'pnl' | 'balanceSheet'>('pnl');

    const [liveLedger, setLiveLedger] = useState<any[]>([]);
  // The books are in a folder this computer can't open (inMoney.ts). The tabs that are nothing without them say who to ask.
  const inMoney = useInMoney();

  // Live, because the Invoices tab and other screens post to the ledger too. The
  // VAT return and the HMRC submission are worked out from this.
  useEffect(() => {
    const sub = liveQuery(() => db.journalEntries.toArray()).subscribe({ next: setLiveLedger, error: (err) => console.error('Reading the ledger failed:', err) });
    return () => sub.unsubscribe();
  }, []);

  const statutoryMetrics = useMemo(() => ledgerStatements(liveLedger), [liveLedger]);

  const handlePrintStatutoryReport = () => {
    const isPnl = reportType === 'pnl';
    const title = isPnl ? 'Profit and loss' : 'Balance sheet';

    printHtml(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>${title}</title>
          <style>
            body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; padding: 40px; color: #0f172a; }
            .header { border-bottom: 2px solid #e2e8f0; padding-bottom: 16px; margin-bottom: 24px; }
            table { width: 100%; border-collapse: collapse; margin-top: 16px; }
            th { text-align: left; padding: 10px; background: #f8fafc; border-bottom: 1px solid #cbd5e1; font-size: 13px; }
            td { padding: 12px 10px; border-bottom: 1px solid #e2e8f0; font-size: 13px; }
            .section-row { font-weight: bold; background: #f1f5f9; }
            .total-row { font-weight: bold; border-top: 2px solid #0f172a; border-bottom: 2px solid #0f172a; }
            .meta { font-size: 12px; color: #64748b; margin-top: 4px; }
          </style>
        </head>
        <body>
          <div class="header">
            <h1 style="margin: 0; font-size: 22px;">${title}</h1>
            <div class="meta">From Biscuit CRM's ledger, for management use. Not reviewed by an accountant. Generated ${new Date().toLocaleDateString(locale())}</div>
          </div>
          ${
            isPnl
              ? `<table>
                  <thead>
                    <tr><th>Nominal Category</th><th style="text-align: right;">Amount (${home()})</th></tr>
                  </thead>
                  <tbody>
                    <tr class="section-row"><td colspan="2">Trading Revenue</td></tr>
                    <tr><td>Gross Turnover / Sales Invoiced</td><td style="text-align: right;">${formatMoney(statutoryMetrics.revenue, home())}</td></tr>
                    <tr class="section-row"><td colspan="2">Direct Cost of Sales</td></tr>
                    <tr><td>Direct Labor & Procurement COGS</td><td style="text-align: right;">(${homeSign()}${statutoryMetrics.cogs.toLocaleString(locale(), { minimumFractionDigits: 2 })})</td></tr>
                    <tr class="total-row"><td>Gross Profit</td><td style="text-align: right;">${formatMoney(statutoryMetrics.grossProfit, home())}</td></tr>
                    <tr class="section-row"><td colspan="2">Operating Overheads</td></tr>
                    <tr><td>Administrative & Operational Expenses</td><td style="text-align: right;">(${homeSign()}${statutoryMetrics.expenses.toLocaleString(locale(), { minimumFractionDigits: 2 })})</td></tr>
                    <tr class="total-row"><td>Net Operating Profit / (Loss)</td><td style="text-align: right; color: ${statutoryMetrics.netProfit >= 0 ? '#0284c7' : '#dc2626'};">${formatMoney(statutoryMetrics.netProfit, home())}</td></tr>
                  </tbody>
                </table>`
              : `<table>
                  <thead>
                    <tr><th>What it is</th><th style="text-align: right;">Amount (${home()})</th></tr>
                  </thead>
                  <tbody>
                    <tr class="section-row"><td colspan="2">Assets</td></tr>
                    <tr><td>Current & Fixed Tangible Assets (Bank + Stock + AR)</td><td style="text-align: right;">${formatMoney(statutoryMetrics.assets, home())}</td></tr>
                    <tr class="section-row"><td colspan="2">Liabilities</td></tr>
                    <tr><td>Current Liabilities & Trade Creditors</td><td style="text-align: right;">(${homeSign()}${statutoryMetrics.liabilities.toLocaleString(locale(), { minimumFractionDigits: 2 })})</td></tr>
                    <tr class="total-row"><td>Net Assets</td><td style="text-align: right;">${formatMoney(statutoryMetrics.netAssets, home())}</td></tr>
                    <tr class="section-row"><td colspan="2">Capital & Reserves</td></tr>
                    <tr><td>Retained Earnings / Current Period Net Earnings</td><td style="text-align: right;">${formatMoney(statutoryMetrics.netProfit, home())}</td></tr>
                    <tr><td>Capital & Opening Balances</td><td style="text-align: right;">${formatMoney(statutoryMetrics.equity, home())}</td></tr>
                    <tr class="total-row"><td>Total Shareholders' Equity</td><td style="text-align: right;">${formatMoney(statutoryMetrics.shareholdersFunds, home())}</td></tr>
                  </tbody>
                </table>`
          }
        </body>
      </html>
    `);
  };

  const [arAgingFilter, setArAgingFilter] = useState<'all' | 'current' | '30' | '60' | '90'>('all');
  const [selectedInvoice, setSelectedInvoice] = useState<any>(null);

  // Real invoices, for credit control balances and holds.
  const [salesInvoices, setSalesInvoices] = useState<Invoice[]>([]);
  const [holdAfterDays, setHoldAfterDays] = useState(30);
  const [dealVat, setDealVat] = useState<VatCode>(usualCode);
  useEffect(() => {
    const sub = liveQuery(() => db.invoices.toArray()).subscribe({ next: setSalesInvoices, error: () => {} });
    loadInvoiceSettings().then(s => { setHoldAfterDays(s.credit.holdAfterDaysOverdue); setDealVat(startingVat(s.company)); }).catch(() => {});
    return () => sub.unsubscribe();
  }, []);
  // Aged debtors from real sales invoices (GBP), bucketed by days past due.
  const arAgingSummary = useMemo(() => {
    const a = agedDebtors(salesInvoices, dayHere());
    return { current: a.current + a.d1_30, days30: a.d31_60, days60: a.d61_90, days90Plus: a.d90plus, totalReceivables: a.total };
  }, [salesInvoices]);

  const handleSaveOperatingBank = async () => {
    if (db?.settings) {
      await db.settings.put({
        key: 'operatingBank',
        bankName: operatingBank.bankName,
        sortCode: operatingBank.sortCode,
        accountNumber: operatingBank.accountNumber,
        updatedAt: new Date().toISOString()
      } as any);
      alert('Bank details saved.');
    }
  };

  // Navigation & View Filters
  /** Post entries to the ledger. The screen follows it live. */
  const postToLedger = async (entries: any[]) => {
    if (!entries.length) return;
    await db.journalEntries.bulkAdd(entries);
  };

  const [activeTab, setActiveTab] = useState<'dashboard' | 'invoices' | 'credit_control' | 'payments' | 'payables' | 'payroll' | 'reconciliation' | 'ledger' | 'tax_hmrc' | 'gift_aid' | 'expenses' | 'assets' | 'project_costs' | 'what_if' | 'cash_flow' | 'accountant' | 'budgets' | 'time' | 'reports' | 'cis' | 'income_tax' | 'tax_rates'>(() => {
    // Back from HMRC sign-in: open the Tax & HMRC tab.
    try { if (typeof window !== 'undefined' && sessionStorage.getItem('biscuit_hmrc_result')) return 'tax_hmrc'; } catch {}
    return startOn && (ukTax() || !UK_ONLY.has(startOn)) ? startOn : 'dashboard';
  });
  useEffect(() => { if (newInvoice) setActiveTab('invoices'); }, [newInvoice]);
  useWanted('invoice', () => setActiveTab('invoices'));
  const [isGiftAidEnabled, setIsGiftAidEnabled] = useState(false);
  const [giftAidClaims, setGiftAidClaims] = useState<GiftAidClaim[]>([]);
  const [isNewGiftAidModalOpen, setIsNewGiftAidModalOpen] = useState(false);
  const [newDonation, setNewDonation] = useState({
    donorName: '',
    donorAddress: '',
    donorPostcode: '',
    donationAmount: 0,
    donationDate: dayHere(),
    declarationConfirmed: false
  });
  const [giftError, setGiftError] = useState<string | null>(null);
  // Hidden unless IT Helpdesk has it on for an organisation HMRC recognises.
  useEffect(() => {
    const config = liveQuery(() => db.settings.get('biscuit_industry_modules')).subscribe({ next: (s) => setIsGiftAidEnabled(giftAidOn(s?.value as IndustryModulesConfig | undefined)), error: () => {} });
    const claims = liveQuery(() => db.giftAidClaims.toArray()).subscribe({ next: setGiftAidClaims, error: () => {} });
    return () => { config.unsubscribe(); claims.unsubscribe(); };
  }, []);
  useEffect(() => { if (activeTab === 'gift_aid' && !isGiftAidEnabled) setActiveTab('dashboard'); }, [activeTab, isGiftAidEnabled]);
  const [timeframe, setTimeframe] = useState<TimeframeFilter>('month');
  const [ledgerFilter, setLedgerFilter] = useState<LedgerFilter>('all');
  const [searchTerm, setSearchTerm] = useState('');

  // HMRC & Tax Compliance State
  /** Which VAT quarter was picked, such as 2026-Q4. Empty until one is, for the one we're in. */
  const [taxQuarter, setTaxQuarter] = useState('');
  const [hmrcSettings, setHmrcSettings] = useState(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = localDocs.getItem('biscuit_crm_hmrc_settings');
        if (saved) return JSON.parse(saved);
      } catch (err) {
        console.warn('Failed to load HMRC settings', err);
      }
    }
    return {
      vrn: '',
      payeRef: '',
      utr: '',
      accountingScheme: 'Standard Accrual' as 'Standard Accrual' | 'Cash Accounting',
    };
  });

  // A colleague changed the VAT scheme for the team: use it, so saving here doesn't put the old one back.
  useEffect(() => {
    const reread = () => { try { const s = JSON.parse(localDocs.getItem('biscuit_crm_hmrc_settings') || 'null'); if (s) setHmrcSettings((h: any) => ({ ...h, accountingScheme: s.accountingScheme })); } catch {} };
    window.addEventListener(VAT_SCHEME_EVENT, reread);
    return () => window.removeEventListener(VAT_SCHEME_EVENT, reread);
  }, []);

          const userRoleStr = typeof currentUser === 'string' 
    ? currentUser 
    : (currentUser as any)?.role || (currentUser as any)?.name || '';

  // Fail closed: only MD, Finance Manager, or Finance Director may edit tax info.
  // (Previously this matched substrings of the user's name, which let any
  // Finance-dept user — including assistants — and any Director through.)
  const canEditTax = canEditTaxInfo(currentProfile);

  const handleSaveHmrcSettings = (updates: Partial<typeof hmrcSettings>) => {
    const next = { ...hmrcSettings, ...updates };
    setHmrcSettings(next);
    localDocs.setItem('biscuit_crm_hmrc_settings', JSON.stringify(next));
  };

  // VAT accounting basis comes from the "VAT scheme" HMRC setting: Standard
  // Accrual is invoice basis, Cash Accounting is cash basis. If it has never
  // been set, a new ledger uses invoice basis (HMRC's default) and a ledger
  // that already holds cash-basis entries stays on cash basis.
  const schemeSaved = (() => {
    try {
      return Boolean(JSON.parse(localDocs.getItem('biscuit_crm_hmrc_settings') || 'null')?.accountingScheme);
    } catch {
      return false;
    }
  })();
  const vatBasis: VatBasis = schemeSaved
    ? hmrcSettings.accountingScheme === 'Cash Accounting' ? 'cash' : 'invoice'
    : defaultVatBasis(liveLedger);
  const changeVatBasis = async (basis: VatBasis) => {
    if (basis === vatBasis && schemeSaved) return;
    const leaving = basis === 'invoice' && vatBasis === 'cash';
    const owed = leaving ? await leaveCashAccounting(undefined, true) : null;
    const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;
    const outstanding = owed && (owed.invoices || owed.bills)
      ? `\n\nLeaving cash accounting means counting the VAT on what's still unpaid. Biscuit CRM will add this to your ledger today: ${homeSign()}${owed.salesVat.toFixed(2)} VAT on ${count(owed.invoices, 'unpaid sales invoice')}, and ${homeSign()}${owed.purchaseVat.toFixed(2)} to reclaim on ${count(owed.bills, 'unpaid supplier bill')}. HMRC can let you spread the sales part over 6 months: ask your accountant before switching if you need that.`
      : '';
    const ok = window.confirm(
      `Use ${basis === 'invoice' ? 'Standard Accrual (invoice basis: VAT when invoices are issued)' : 'the Cash Accounting Scheme (cash basis: VAT when money moves)'}?${outstanding}\n\nEntries already in the ledger are not changed. Only switch at the start of a VAT period, and check with your accountant: the cash accounting scheme has eligibility rules.`
    );
    if (!ok) return;
    if (leaving) {
      try { await leaveCashAccounting(); } catch (err) {
        return alert(`Nothing was changed: ${err instanceof Error ? err.message : err}`);
      }
    }
    handleSaveHmrcSettings({ accountingScheme: basis === 'cash' ? 'Cash Accounting' : 'Standard Accrual' });
  };

  // The business's own Stripe account, connected in this browser.
  const [stripeAccount] = useStripeAccount();
  const [stripeOpen, setStripeOpen] = useState(false);
  const paypal = usePayPal();
  const [paypalOpen, setPaypalOpen] = useState(false);
  const [generatingId, setGeneratingId] = useState<number | null>(null);
  const [copiedId, setCopiedId] = useState<number | null>(null);

  // MOTO Phone Terminal Modal
  const [cardFor, setCardFor] = useState<AmountDue<Contact> | null>(null);
  // Cards charged at Stripe that never got recorded here. Looked for when Take payments opens, and again before every charge.
  const [unrecorded, setUnrecorded] = useState<Unrecorded[]>([]);
  useEffect(() => {
    if (activeTab === 'payments' && stripeAccount?.connected) unrecordedCards().then(setUnrecorded, () => {});
  }, [activeTab, stripeAccount?.connected]);

  // Credit Note Modal State
  const [creditNoteContact, setCreditNoteContact] = useState<Contact | null>(null);

  // Companies House Check State
  const [chSelectedContact, setChSelectedContact] = useState<Contact | null>(null);




  // Manual Outgoing Expense Modal State
  const [isOutgoingModalOpen, setIsOutgoingModalOpen] = useState(false);
  const [outgoingForm, setOutgoingForm] = useState({
    payee: '',
    category: 'Supplier Payable' as 'Supplier Payable' | 'Shipping Courier',
    amount: '',
    reference: '',
    method: 'Bank Transfer' as 'Bank Transfer' | 'BACS / Direct Debit',
    vatCode: (ukTax() ? 'zero' : 'exempt') as VatCode,
    costAccount: '',
  });

  // Supplier Invoices & Payables State
  const [payingTransaction, setPayingTransaction] = useState<FinancialTransaction | null>(null);
  const [payMethod, setPayMethod] = useState<'Bank Transfer' | 'Corporate Card'>('Bank Transfer');
  const [cardDetails, setCardDetails] = useState({ authCode: '' });
  const [bankDetails, setBankDetails] = useState({ remittanceRef: '' });
  const [isNewInvoiceModalOpen, setIsNewInvoiceModalOpen] = useState(false);
  const [cis, setCis] = useState<CisSettings>({ subs: {} });
  useEffect(() => { const s = liveQuery(loadCis).subscribe({ next: setCis, error: () => {} }); return () => s.unsubscribe(); }, []);
  const [billPhoto, setBillPhoto] = useState<File | null>(null);
  useEffect(() => { if (!isNewInvoiceModalOpen) setBillPhoto(null); }, [isNewInvoiceModalOpen]);
  const [newInvoiceForm, setNewInvoiceForm] = useState({
    vendorName: '',
    invoiceNumber: '',
    poReference: '',
    netAmount: '',
    vatCode: usualBuy(),
    vatAmount: '', // blank = worked out from the rate
    invoiceDate: dayHere(),
    paymentTerms: 'Net 30',
    ...NO_EXTRAS,
  });

  // Ledger transactions, credit notes and shipping costs live in their own
  // tables (recordTables.ts), shared live with Procurement and Operations.
  const [transactions, setTransactions, transactionsLoaded] = useRecords<FinancialTransaction>('financialTransactions');
  const [creditNotes] = useRecords<CreditNote>('creditNotes');
  const [shippingDeductions] = useRecords<{ id: string; orderNumber: string; customer?: string; carrier: string; amount: number; timestamp: string }>('shippingCosts');

  // Courier costs from Operations become settled ledger outgoings, once each.
  useEffect(() => {
    if (inMoney || !transactionsLoaded || !shippingDeductions.length) return;
    const existingRefs = new Set(transactions.map((t) => t.reference));
    const newEntries: FinancialTransaction[] = [];
    for (const item of shippingDeductions) {
      const ref = `SHIP-${item.orderNumber}`;
      if (existingRefs.has(ref)) continue;
      const split = splitGross(Number(item.amount) || 0, ukTax() ? 'standard' : 'exempt');
      newEntries.push({
        id: randomRef('TX', 10),
        type: 'outgoing',
        category: 'Shipping Courier',
        reference: ref,
        counterparty: `${item.carrier} (${item.customer || 'Dispatch'})`,
        grossAmount: split.gross,
        vatAmount: split.vat,
        netAmount: split.net,
        status: 'Settled',
        paymentMethod: 'Bank Transfer',
        timestamp: item.timestamp || new Date().toISOString(),
      } as FinancialTransaction);
    }
    if (newEntries.length) setTransactions((prev) => [...prev, ...newEntries]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transactionsLoaded, shippingDeductions, inMoney]);



  // Helper to record a transaction in ledger
  const recordTransaction = (tx: Omit<FinancialTransaction, 'id'>) => {
    if (inMoney) return; // the invoice says it was paid, and that's what the books go by
    const newTx: FinancialTransaction = {
      ...tx,
      id: randomRef('TX', 10)
    };
    setTransactions(prev => [newTx, ...prev]);
  };

  // Timeframe calculation filter
  const isWithinTimeframe = (timestampStr: string, tf: TimeframeFilter) => {
    const date = new Date(timestampStr);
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
    if (tf === 'last_year') {
      const startOfLastYear = new Date(now.getFullYear() - 1, 0, 1);
      const endOfLastYear = new Date(now.getFullYear() - 1, 11, 31, 23, 59, 59);
      return date >= startOfLastYear && date <= endOfLastYear;
    }
    return true;
  };

  // Aggregate Metrics based on timeframe
  const metrics = useMemo(() => {
    // Money in: invoice payments, and anything else received.
    const totalIntake = moneyIn(salesInvoices, contacts, transactions, d => isWithinTimeframe(d, timeframe));

    // 3. Outgoings: Ledger outgoings in timeframe (Payroll, Courier, Suppliers)
    const ledgerOutgoings = transactions
      .filter(t => t.type === 'outgoing' && t.status === 'Settled' && t.paymentMethod !== 'Credit Offset' && isWithinTimeframe(t.timestamp, timeframe)) // credit notes from older versions moved no money
      .reduce((sum, t) => sum + t.grossAmount, 0);

    // 4. Shipping deductions logged directly
    const shippingCosts = shippingDeductions
      .filter((d) => isWithinTimeframe(d.timestamp, timeframe))
      .reduce((sum, d) => sum + (Number(d.amount) || 0), 0);

    // Wages, PAYE and pensions paid, from Payroll or the bank.
    const totalOutgoings = ledgerOutgoings + payrollPaid(liveLedger, (d) => isWithinTimeframe(d, timeframe));
    const netRevenue = Math.max(0, totalIntake - shippingCosts);
    const operatingProfit = totalIntake - totalOutgoings;

    return {
      intake: totalIntake,
      outgoings: totalOutgoings,
      netRevenue,
      operatingProfit,
      shippingCosts
    };
  }, [salesInvoices, contacts, transactions, timeframe, shippingDeductions, liveLedger]);

  // Credit Control: Update Terms, Limits, and Holds
  const kept = useKept();
  const handleUpdateCreditStatus = async (
    contact: Contact,
    updates: {
      creditLimit?: number;
      creditTerms?: 'Upfront / Pro-Forma Only' | 'Net 14' | 'Net 30' | 'Net 60';
      creditHold?: boolean;
      upfrontOnly?: boolean;
    }
  ) => {
    if (!contact.id) return;
    await db.contacts.update(contact.id, {
      ...updates,
      ...(updates.creditHold === undefined ? {} : changeHold(updates.creditHold)),
      updatedAt: new Date().toISOString()
    });

    await db.auditLogs.add({
      timestamp: new Date().toISOString(),
      actor: currentUser,
      action: 'CREDIT_TERMS_ADJUSTED',
      entityId: contact.accountNumber,
      details: `Credit settings amended: ${JSON.stringify(updates)}`
    });

    onContactUpdated();
  };

  const refunds: KnownRefund[] = refundsKnown(creditNotes, transactions.filter((t) => t.category === REFUND_CATEGORY) as unknown as Refund[]);

  // After a credit note is saved (creditNotes.ts does the money and stock)
  const handleCreditNoteIssued = async (note: CreditNote, changed: Invoice[]) => {
    const contact = creditNoteContact!;
    for (const inv of changed) await mirrorToContact(inv, [contact]);
    await db.contacts.update(contact.id!, { dealValue: Math.max(0, (Number(contact.dealValue) || 0) - note.amount), updatedAt: new Date().toISOString() });
    await db.newsFeed.add({
      title: `Credit Note Issued: ${note.creditNoteNumber} (${formatMoney(note.grossAmount ?? note.amount, home())})`,
      content: `Finance issued credit note to ${note.customerName} [Ref: ${note.accountNumber}]. Reason: ${note.reason}.`,
      category: 'Credit Note',
      department: 'Finance',
      actor: currentUser,
      badgeColor: 'border-amber-500/30 text-amber-300 bg-amber-500/10',
      createdAt: new Date().toISOString()
    });
    setCreditNoteContact(null);
    onContactUpdated();
    alert(`✅ Credit note ${note.creditNoteNumber} issued for ${formatMoney(note.grossAmount ?? note.amount, home())} with ${taxWord()}.${note.refundDue ? ` ${formatMoney(note.refundDue, home())} is waiting under Refunds to pay.` : ''}`);
  };

  // Record Manual Outgoing (Supplier bill / expense)
  const handleRecordOutgoing = (e: React.FormEvent) => {
    e.preventDefault();
    const amt = parseFloat(outgoingForm.amount);
    if (isNaN(amt) || amt <= 0 || !outgoingForm.payee.trim()) {
      alert('Please provide a payee and valid amount.');
      return;
    }

    const reference = outgoingForm.reference || randomRef('OUT'), split = splitGross(amt, outgoingForm.vatCode);
    postToLedger(onAccount(postingsForBankLine({ date: dayHere(), description: isWagesAccount(outgoingForm.costAccount) ? 'Wages paid' : `Paid ${outgoingForm.payee.trim()}`, amount: amt, type: 'DEBIT' }, outgoingForm.vatCode, reference), outgoingForm.costAccount).map((x) => ({ ...x, reconciled: false })));
    recordTransaction({
      type: 'outgoing',
      category: categoryFor(outgoingForm.category, outgoingForm.costAccount),
      reference,
      counterparty: outgoingForm.payee,
      // The amount typed in is what was paid, VAT included.
      grossAmount: split.gross,
      vatAmount: split.vat,
      netAmount: split.net,
      vatCode: outgoingForm.vatCode,
      status: 'Settled',
      paymentMethod: outgoingForm.method,
      timestamp: new Date().toISOString()
    });

    setIsOutgoingModalOpen(false);
    setOutgoingForm({
      payee: '',
      category: 'Supplier Payable',
      amount: '',
      reference: '',
      vatCode: ukTax() ? 'zero' : 'exempt',
      costAccount: '',
      method: 'Bank Transfer'
    });
    alert('✅ Outgoing expense recorded in ledger.');
  };

  // Mark invoice settled via direct BACS or Bank Transfer
  // Settle a Pending Supplier Payable / Invoice
  const handleSettleSupplierInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payingTransaction) return;

    const methodUsed = payMethod === 'Corporate Card' ? 'Corporate Card' : 'Bank Transfer';
    if (isForeign(payingTransaction) && !(Number(paidGBP) > 0)) return alert(`Enter what left your bank, in ${home()}.`);
    const paidOut = isForeign(payingTransaction) ? Number(paidGBP) : payingTransaction.grossAmount;
    const refCode = payMethod === 'Corporate Card' 
      ? (cardDetails.authCode ? `CARD-${cardDetails.authCode}` : randomRef('CARD')) 
      : (bankDetails.remittanceRef || `${inUK() ? 'BACS' : 'PAY'}-${payingTransaction.reference}`);

    try {
      const paidAt = new Date().toISOString();
      await settleSupplierBill(payingTransaction.id, paidAt.slice(0, 10), vatBasis, { paymentMethod: methodUsed, reference: `${payingTransaction.reference} (${refCode})`, timestamp: paidAt, ...(isForeign(payingTransaction) ? { paidGBP: Math.round(Number(paidGBP) * 100) / 100 } : {}) });
    } catch (err) {
      return alert(`This payment wasn't recorded: ${err instanceof Error ? err.message : err}`);
    }

    // Post to Newsfeed. What someone was repaid isn't news for everyone.
    if (payingTransaction.category !== EXPENSE_CATEGORY) try {
      await db.newsFeed.add({
        title: `INVOICE PAID: ${payingTransaction.counterparty}`,
        content: `Finance recorded a payment of ${homeSign()}${paidOut.toFixed(2)} via ${methodUsed} [Ref: ${refCode}] for supplier bill ${payingTransaction.reference}.`,
        category: 'Invoice Settlement',
        department: 'Finance',
        actor: currentUser,
        badgeColor: 'border-emerald-500/30 text-emerald-300 bg-emerald-500/10',
        createdAt: new Date().toISOString()
      });
    } catch (err) {
      console.warn(err);
    }

    setPayingTransaction(null);
    alert(`✅ ${payingTransaction.category === EXPENSE_CATEGORY ? 'Expenses repaid' : 'Invoice settled'}: ${homeSign()}${paidOut.toFixed(2)} paid to ${payingTransaction.counterparty} via ${methodUsed}.`);
  };

  /** The VAT on the bill being typed in: what the supplier charged if it's been entered, or what the rate gives. */
  const newInvoiceTotals = (net: number) => {
    const typed = parseFloat(newInvoiceForm.vatAmount);
    const vat = newInvoiceForm.reverseCharge || rateFor(newInvoiceForm.vatCode) === 0 ? 0 : typed >= 0 ? Math.round(typed * 100) / 100 : splitNet(net, newInvoiceForm.vatCode).vat;
    return { vat, gross: Math.round((net + vat) * 100) / 100 };
  };

  /** Fills in what's known about a supplier: the kind of cost last used, and their CIS rate. */
  const forSupplier = (name: string) => {
    const sub = cis.subs[subKey(name)];
    return { ...(sub ? { cis: true, cisRate: sub.rate } : {}), costAccount: lastKind(name, transactions as any) ?? (sub ? SUBCONTRACTORS : '') };
  };
  const billCis = (net: number, gross: number) => (newInvoiceForm.cis ? cisOn(net, gross, Number(newInvoiceForm.materials) || 0, newInvoiceForm.cisRate) : undefined);
  const billToPay = (() => { const net = parseFloat(newInvoiceForm.netAmount) || 0, { gross } = newInvoiceTotals(net); try { const c = billCis(net, gross); return { held: c?.deducted ?? 0, pay: Math.round((gross - (c?.deducted ?? 0)) * 100) / 100, problem: '' }; } catch (e) { return { held: 0, pay: gross, problem: e instanceof Error ? e.message : '' }; } })();

  const [rateMsg, setRateMsg] = useState('');
  useEffect(() => { if (!isNewInvoiceModalOpen) setRateMsg(''); }, [isNewInvoiceModalOpen]);
  const getBillRate = async () => {
    setRateMsg('Getting the rate…');
    try {
      const r = await fetchHomeRate(newInvoiceForm.currency, newInvoiceForm.invoiceDate);
      setNewInvoiceForm((f) => ({ ...f, fxRate: String(r) }));
      setRateMsg(`The reference rate for the bill’s date: 1 ${newInvoiceForm.currency} = ${homeSign()}${r}. You can change it. ${RATE_FROM}`);
    } catch (e) { setRateMsg(e instanceof Error ? e.message : 'The rate couldn’t be found. Type it in.'); }
  };
  /** In the bill's own currency, and in pounds if that's different. */
  const billMoney = (n: number) => { const r = Number(newInvoiceForm.fxRate); return isHome(newInvoiceForm.currency) ? `${homeSign()}${n.toFixed(2)}` : `${formatMoney(n, newInvoiceForm.currency)}${r > 0 ? ` (${homeSign()}${(Math.round(n * r * 100) / 100).toFixed(2)})` : ''}`; };
  const [paidGBP, setPaidGBP] = useState('');

  // Add Manual Received Supplier Invoice
  const handleAddReceivedInvoice = (e: React.FormEvent) => {
    e.preventDefault();
    const net = parseFloat(newInvoiceForm.netAmount);
    if (isNaN(net) || net <= 0 || !newInvoiceForm.vendorName) {
      alert('Please provide a valid vendor and amount.');
      return;
    }

    let { vat, gross } = newInvoiceTotals(net), sterlingNet = net;
    const abroad = !isHome(newInvoiceForm.currency);
    if (abroad && newInvoiceForm.cis) return alert('CIS bills need to be in pounds.');
    const foreign = abroad ? { currency: newInvoiceForm.currency, fxRate: Number(newInvoiceForm.fxRate), foreignAmount: gross } : {};
    if (abroad) {
      if (!(Number(newInvoiceForm.fxRate) > 0)) return alert('Enter the exchange rate, or press Get rate.');
      const p = inPounds(net, vat, Number(newInvoiceForm.fxRate));
      sterlingNet = p.net; vat = p.vat; gross = p.gross;
    }
    const invRef = newInvoiceForm.invoiceNumber.trim() || randomRef('INV');

    if (billToPay.problem) return alert(billToPay.problem);
    const held = billCis(net, gross);
    const extras = { ...(newInvoiceForm.costAccount ? { costAccount: newInvoiceForm.costAccount } : {}), ...(held ? { cis: held } : {}), ...(newInvoiceForm.reverseCharge ? { reverseCharge: newInvoiceForm.reverseCharge } : {}), ...foreign };

    // Invoice basis: input VAT is reclaimable when the supplier invoice arrives.
    if (vatBasis === 'invoice') {
      postToLedger(billPostings({ invoiceNumber: invRef, counterparty: newInvoiceForm.vendorName, netAmount: sterlingNet, vatAmount: vat, grossAmount: gross, vatCode: newInvoiceForm.vatCode, ...extras }, newInvoiceForm.invoiceDate));
    }

    recordTransaction({
      type: 'outgoing',
      category: 'Supplier Payable',
      reference: `${invRef} [PO: ${newInvoiceForm.poReference || 'Direct'}]`,
      invoiceNumber: invRef,
      invoiceDate: newInvoiceForm.invoiceDate,
      vatCode: newInvoiceForm.vatCode,
      counterparty: newInvoiceForm.vendorName,
      ...extras,
      // What the supplier is paid. Tax held back goes to HMRC.
      grossAmount: abroad ? gross : billToPay.pay,
      vatAmount: vat,
      netAmount: sterlingNet,
      status: 'Pending',
      paymentMethod: 'Bank Transfer',
      timestamp: new Date().toISOString()
    });

    setIsNewInvoiceModalOpen(false);
    setNewInvoiceForm({
      vendorName: '',
      invoiceNumber: '',
      poReference: '',
      netAmount: '',
      vatCode: usualBuy(),
      vatAmount: '',
      invoiceDate: dayHere(),
      paymentTerms: 'Net 30',
      ...NO_EXTRAS,
    });
    alert('✅ Supplier invoice received and queued for payment.');
  };

  /** The invoice in this row, issued if it hasn't been. Null if it was issued before invoices had their own records. */
  const issueDue = async (due: AmountDue<Contact>) => {
    const { prefix, termsDays } = await loadInvoiceSettings();
    if (!due.invoice) return due.contact ? invoiceForContact(due.contact, { prefix, termsDays }) : null;
    const inv = await issueInvoice(due.invoice, { prefix, emailOptional: true });
    await mirrorToContact(inv);
    return inv;
  };

  /** Before a card is charged: is it already paid, and which invoice will the payment be marked with? */
  const readyToCharge = async (due: AmountDue<Contact>): Promise<string | undefined> => {
    const found = await unrecordedCards();
    setUnrecorded(found);
    let id = due.invoice?.id;
    if (!id && due.contact && due.status === 'not_invoiced') {
      // The payment needs an invoice to point at, so a deal gets its draft now. It's issued when the card goes through.
      const mine = (await db.invoices.toArray()).find((i) => i.status !== 'void' && belongsTo(i, due.contact as any));
      const { termsDays, company } = await loadInvoiceSettings();
      const draft = mine ?? draftFromDeal(due.contact as any, termsDays, startingVat(company, due.contact as any));
      if (!mine) await db.invoices.put(draft);
      id = draft.id;
    }
    const taken = found.find((u) => u.invoiceId === id);
    if (taken) throw new Error(`Stop: ${formatMoney(taken.amount, home())} has already been taken by card for this, on ${ukDate(taken.date)}. Close this and press Record it.`);
    const now = id ? await db.invoices.get(id) : undefined;
    if (now && now.status !== 'draft' && !isOpen(now)) throw new Error(`${now.number} has already been paid.`);
    return id;
  };

  const handleIssueInvoice = async (due: AmountDue<Contact>) => {
    try {
      await issueDue(due);
    } catch (err) {
      alert(`This invoice wasn't issued: ${err instanceof Error ? err.message : err}`);
    }
    onContactUpdated();
  };

  const handleMarkDirectSettled = async (due: AmountDue<Contact>) => {
    if (!confirm(`Record ${formatMoney(due.owed, due.currency)} from ${due.customer} as paid by bank transfer?`)) return;
    // Paying an invoice that was never issued makes the payment the tax point,
    // so issue it first. Reconciling the bank line later ticks this payment off.
    let split = splitGross(due.owed, usualCode());
    let reference = due.number || `INV-${due.contact?.accountNumber ?? ''}`;
    try {
      const inv = await issueDue(due);
      if (inv) {
        // Paid in another window since this row was drawn.
        if (!isOpen(inv)) return onContactUpdated();
        const owed = invoiceTotals(inv).balance;
        split = paymentSplit(inv, owed);
        reference = inv.number;
        const paid = await payInvoice(inv.id, { date: dayHere(), amount: owed, amountGBP: Math.round(owed * inv.fxRate * 100) / 100, method: 'Bank transfer' });
        await mirrorToContact(paid);
      }
    } catch (err) {
      alert(`This wasn't marked as paid: ${err instanceof Error ? err.message : err}`);
      return;
    }

    if (due.contact?.id) await db.contacts.update(due.contact.id, {
      invoiceStatus: 'Paid',
      paymentMethod: 'BACS / Bank Transfer',
      updatedAt: new Date().toISOString()
    });

    recordTransaction({
      type: 'incoming',
      category: 'Customer Settlement',
      reference,
      counterparty: due.customer,
      grossAmount: split.gross,
      vatAmount: split.vat,
      netAmount: split.net,
      status: 'Settled',
      paymentMethod: 'BACS / Direct Debit',
      timestamp: new Date().toISOString()
    });

    await db.newsFeed.add({
      title: `Invoice Settled: ${due.customer}`,
      content: `Finance marked ${formatMoney(split.gross, home())} from ${due.customer} as paid by bank transfer.`,
      category: 'Invoice Paid',
      department: 'Finance',
      actor: currentUser,
      badgeColor: 'border-emerald-500/30 text-emerald-300 bg-emerald-500/10',
      createdAt: new Date().toISOString()
    });

    onContactUpdated();
  };

  // Export HMRC MTD 9-Box VAT Return
  const handleExportMtdReturn = (boxValues: any, quarter: VatQuarter) => {
    const csvRows = [
      ['VAT return figures from Biscuit CRM. Not sent to HMRC'],
      ['VAT Registration Number (VRN)', hmrcSettings.vrn],
      ['Accounting Scheme', hmrcSettings.accountingScheme],
      ['Quarter', quarter.label],
      ['Generated By', currentUser],
      ['Timestamp', new Date().toISOString()],
      ['', ''],
      ['Box', 'Description', `Amount (${homeUnit()})`],
      ['Box 1', 'VAT due on sales and other outputs', boxValues.box1.toFixed(2)],
      ['Box 2', 'VAT due on goods bought from the EU into Northern Ireland (not worked out)', boxValues.box2.toFixed(2)],
      ['Box 3', 'Total VAT due (Box 1 + Box 2)', boxValues.box3.toFixed(2)],
      ['Box 4', 'VAT reclaimed on purchases and all other inputs', boxValues.box4.toFixed(2)],
      ['Box 5', 'Net VAT to be paid to HMRC or reclaimed (Box 3 - Box 4)', boxValues.box5.toFixed(2)],
      ['Box 6', 'Total value of sales excluding VAT', boxValues.box6.toFixed(2)],
      ['Box 7', 'Total value of purchases excluding VAT', boxValues.box7.toFixed(2)],
      ['Box 8', 'Goods sold from Northern Ireland to the EU (not worked out)', boxValues.box8.toFixed(2)],
      ['Box 9', 'Goods bought from the EU into Northern Ireland (not worked out)', boxValues.box9.toFixed(2)]
    ];

    downloadCsv(csvRows, `VAT_figures_${quarter.id}_${new Date().toISOString().substring(0, 10)}.csv`);
  };

  // Generate Audit & Financial Report Export
  const handleGenerateAuditReport = () => {
    const reportData = [
      ['Report Type', `Money in and out (${timeframe.toUpperCase()})`],
      ['Generated By', currentUser],
      ['Timestamp', new Date().toISOString()],
      ['', ''],
      ['SUMMARY METRICS', ''],
      ['Gross Intake (Receivables)', `${homeSign()}${metrics.intake.toFixed(2)}`],
      ['Total Outgoings (Overheads & Payroll)', `${homeSign()}${metrics.outgoings.toFixed(2)}`],
      ['Carrier Shipping Deductions', `${homeSign()}${metrics.shippingCosts.toFixed(2)}`],
      ['Net Settled Revenue', homeMoney(metrics.netRevenue)],
      [`Money in less money out, with ${taxWord()}`, homeMoney(metrics.operatingProfit)],
      ['', ''],
      ['TRANSACTION LEDGER BREAKDOWN', ''],
      ['Date', 'Type', 'Category', 'Reference', 'Counterparty', `Gross (${homeUnit()})`, `${TaxWord()} (${homeUnit()})`, `Net (${homeUnit()})`, 'Payment Method', 'Status']
    ];

    const filteredTx = transactions.filter(t => isWithinTimeframe(t.timestamp, timeframe));
    filteredTx.forEach(t => {
      reportData.push([
        t.timestamp.substring(0, 10),
        t.type.toUpperCase(),
        t.category,
        t.reference,
        t.counterparty,
        t.grossAmount.toFixed(2),
        t.vatAmount.toFixed(2),
        t.netAmount.toFixed(2),
        t.paymentMethod,
        t.status
      ]);
    });

    downloadCsv(reportData, `BiscuitCRM_Financial_Audit_${timeframe}_${new Date().toISOString().substring(0, 10)}.csv`);
  };

  // Filtered contacts and ledger transactions
  const oneJob = !!startOn && startOn !== 'dashboard';

  const filteredContacts = contacts.filter(c => {
    const term = searchTerm.toLowerCase();
    return (
      c.name.toLowerCase().includes(term) ||
      (c.company && c.company.toLowerCase().includes(term)) ||
      c.accountNumber.toLowerCase().includes(term)
    );
  });

  const financeGroups: { label: string; tabs: { id: typeof activeTab; label: string; icon: React.ComponentType<{ className?: string }> }[] }[] = [
    { label: 'Dashboard', tabs: [{ id: 'dashboard', label: 'Dashboard', icon: TrendingUp }] },
    { label: 'Money in', tabs: [
      { id: 'invoices', label: 'Invoices', icon: FileText },
      { id: 'payments', label: 'Take payments', icon: ArrowDownLeft },
      { id: 'credit_control', label: 'Credit control', icon: ShieldCheck },
      { id: 'time', label: 'Time', icon: Clock },
    ] },
    { label: 'Money out', tabs: [
      { id: 'payables', label: 'Bills to pay', icon: ArrowUpRight },
      { id: 'expenses', label: 'Expenses', icon: ReceiptText },
      { id: 'payroll', label: 'Payroll', icon: Users },
      { id: 'cis', label: 'CIS', icon: Users },
    ] },
    { label: 'Bank and planning', tabs: [
      { id: 'reconciliation', label: 'Bank Reconciliation', icon: Landmark },
      { id: 'cash_flow', label: 'Cash Flow', icon: TrendingUp },
      { id: 'budgets', label: 'Budgets', icon: MoneyIcon },
      { id: 'project_costs', label: 'Project costs', icon: Building2 },
      { id: 'what_if', label: 'What if', icon: TrendingUp },
    ] },
    { label: 'Books and tax', tabs: [
      { id: 'ledger', label: 'Ledger', icon: FileSpreadsheet },
      { id: 'reports', label: 'Reports', icon: FileText },
      { id: 'assets', label: 'Assets', icon: Building2 },
      { id: 'accountant', label: 'For Your Accountant', icon: Download },
      { id: 'tax_hmrc', label: 'Tax & HMRC', icon: Building2 },
      ...(ukTax() ? [] : [{ id: 'tax_rates' as const, label: 'Tax rates', icon: FileText }]),
      { id: 'income_tax', label: 'Income Tax', icon: FileText },
      ...(isGiftAidEnabled ? [{ id: 'gift_aid' as const, label: 'Gift Aid', icon: HeartHandshake }] : []),
    ] },
  ];
  // UK tax and payroll mean nothing to a company that isn't here.
  if (!ukTax()) for (const g of financeGroups) g.tabs = g.tabs.filter((t) => !UK_ONLY.has(t.id));
  const openGroup = financeGroups.find((g) => g.tabs.some((t) => t.id === activeTab)) ?? financeGroups[0];

  const due = useMemo(() => amountsDue(contacts, salesInvoices, dayHere(), dealVat), [contacts, salesInvoices, dealVat]);
  const owing = payFor ? due.filter((d) => d.contact?.id === payFor.id) : due;

  const displayTransactions = transactions.filter(t => {
    if (!isWithinTimeframe(t.timestamp, timeframe)) return false;
    if (ledgerFilter === 'incomings') return t.type === 'incoming';
    if (ledgerFilter === 'outgoings') return t.type === 'outgoing';
    return true;
  });

  return (
    <div className="space-y-6">
      {!ukTax() && activeTab !== 'tax_rates' && !chargesTax() && <p role="note" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-100">{NO_TAX}</p>}
      {activeTab === 'tax_rates' && !ukTax() && <TaxRates onChanged={() => { setDealVat(usualCode()); setNewInvoiceForm((f) => ({ ...f, vatCode: usualBuy() })); }} />}
      {/* Opened from the simple view for one job: show that job and nothing above it. */}
      {oneJob && onBack && <button onClick={onBack} className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-200 hover:bg-slate-800"><ChevronLeft className="h-4 w-4" /> Back to Money</button>}
      {!oneJob && <>
        {activeTab === 'dashboard' && <>
        {/* QuickBooks Parity: Accounts Receivable (AR) Aging Horizon */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 mb-6">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h4 className="text-sm font-semibold text-slate-200 flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-sky-400" />
                What customers owe you
              </h4>
              <p className="text-xs text-slate-400">By how late it is</p>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-400">Total Receivables:</span>
              <span className="text-sm font-bold text-emerald-400 font-mono">
                {homeSign()}{arAgingSummary.totalReceivables.toLocaleString(locale(), { minimumFractionDigits: 2 })}
              </span>
            </div>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="p-3 bg-slate-950/70 border border-slate-800 rounded-lg">
              <span className="text-[10px] text-slate-400 uppercase font-mono">Not due, or up to 30 days late</span>
              <p className="text-base font-bold text-slate-200 font-mono mt-1">
                {homeSign()}{arAgingSummary.current.toLocaleString(locale(), { minimumFractionDigits: 2 })}
              </p>
              <span className="text-[10px] text-emerald-400">From sales invoices</span>
            </div>
            <div className="p-3 bg-slate-950/70 border border-slate-800 rounded-lg">
              <span className="text-[10px] text-slate-400 uppercase font-mono">31–60 days late</span>
              <p className="text-base font-bold text-amber-300 font-mono mt-1">
                {homeSign()}{arAgingSummary.days30.toLocaleString(locale(), { minimumFractionDigits: 2 })}
              </p>
              <span className="text-[10px] text-amber-400">Reminders due</span>
            </div>
            <div className="p-3 bg-slate-950/70 border border-slate-800 rounded-lg">
              <span className="text-[10px] text-slate-400 uppercase font-mono">61–90 days late</span>
              <p className="text-base font-bold text-orange-400 font-mono mt-1">
                {homeSign()}{arAgingSummary.days60.toLocaleString(locale(), { minimumFractionDigits: 2 })}
              </p>
              <span className="text-[10px] text-orange-400">Check credit holds</span>
            </div>
            <div className="p-3 bg-slate-950/70 border border-slate-800 rounded-lg">
              <span className="text-[10px] text-slate-400 uppercase font-mono">Over 90 days late</span>
              <p className="text-base font-bold text-rose-400 font-mono mt-1">
                {homeSign()}{arAgingSummary.days90Plus.toLocaleString(locale(), { minimumFractionDigits: 2 })}
              </p>
              <span className="text-[10px] text-rose-400">Bad debt risk</span>
            </div>
          </div>
        </div>

        {/* For UK companies: a sort code means nothing elsewhere. The rest give theirs in their business details. */}
        {ukTax() && <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 mb-6">
          <div className="flex items-center justify-between mb-3">
            <h4 className="text-sm font-semibold text-slate-200 flex items-center gap-2">
              <Building2 className="w-4 h-4 text-emerald-400" />
              Your bank account
            </h4>
            {canEditTax && (
              <button type="button" onClick={handleSaveOperatingBank} className="px-3 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded-sm text-xs font-medium transition">
                Save bank details
              </button>
            )}
            {!canEditTax && (
              <span className="text-[10px] text-amber-400 flex items-center gap-1 font-mono">
                Finance &amp; Director View Only
              </span>
            )}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="text-[10px] text-slate-400 uppercase font-mono">Bank Name</label>
              <input aria-label="Bank Name"
                type="text"
                placeholder="e.g. Barclays Business / NatWest"
                disabled={!canEditTax}
                value={operatingBank.bankName}
                onChange={e => setOperatingBank(p => ({ ...p, bankName: e.target.value }))}
                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-slate-200 disabled:opacity-60"
              />
            </div>
            <div>
              <label className="text-[10px] text-slate-400 uppercase font-mono">Sort Code</label>
              <input aria-label="Sort Code"
                type="text"
                placeholder="00-00-00"
                disabled={!canEditTax}
                value={operatingBank.sortCode}
                onChange={e => setOperatingBank(p => ({ ...p, sortCode: e.target.value }))}
                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-slate-200 font-mono disabled:opacity-60"
              />
            </div>
            <div>
              <label className="text-[10px] text-slate-400 uppercase font-mono">Account Number</label>
              <input aria-label="Account Number"
                type="text"
                placeholder="8 Digits"
                disabled={!canEditTax}
                value={operatingBank.accountNumber}
                onChange={e => setOperatingBank(p => ({ ...p, accountNumber: e.target.value }))}
                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-slate-200 font-mono disabled:opacity-60"
              />
            </div>
          </div>
        </div>}

        </>}

      {/* Top Banner & Stripe Key Bar */}
      <div className="p-5 rounded-2xl bg-linear-to-r from-slate-900 via-slate-900/90 to-slate-950 border border-slate-800 shadow-xs flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-purple-500/10 text-purple-400 border border-purple-500/20">
            <MoneyIcon className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-bold text-slate-100 text-base flex flex-wrap items-center gap-2">
              Finance
              {stripeAccount && (
                <button type="button" onClick={() => setStripeOpen(true)} className={`text-[10px] font-mono px-2 py-0.5 rounded-full whitespace-nowrap flex items-center gap-1 border ${!stripeAccount.connected ? 'text-slate-300 bg-slate-800 border-slate-700 hover:text-white' : stripeAccount.mode === 'live' ? 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20' : 'text-amber-300 bg-amber-500/10 border-amber-500/20'}`}>
                  <CreditCard className="w-3 h-3" /> {!stripeAccount.connected ? 'Connect Stripe' : stripeAccount.mode === 'live' ? 'Stripe live' : 'Stripe test mode'}
                </button>
              )}
              {paypal && (
                <button type="button" onClick={() => setPaypalOpen(true)} className={`text-[10px] font-mono px-2 py-0.5 rounded-full whitespace-nowrap flex items-center gap-1 border ${!paypal.connected ? 'text-slate-300 bg-slate-800 border-slate-700 hover:text-white' : paypal.mode === 'live' ? 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20' : 'text-amber-300 bg-amber-500/10 border-amber-500/20'}`}>
                  <Wallet className="w-3 h-3" /> {!paypal.connected ? 'Connect PayPal' : paypal.mode === 'live' ? 'PayPal live' : 'PayPal sandbox'}
                </button>
              )}
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Money in, money out, the bank, and your books.
            </p>
          </div>
        </div>

        {!inMoney && <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
          <button
            onClick={() => setShowStatutoryModal(true)}
            className="px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-bold whitespace-nowrap inline-flex items-center gap-1.5 shadow-sm transition"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-sky-400" /> Profit and balance sheet
          </button>
          <button
            onClick={handleGenerateAuditReport}
            className="px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-bold whitespace-nowrap inline-flex items-center gap-1.5 shadow-sm transition"
          >
            <Download className="w-3.5 h-3.5 text-indigo-400" /> Export audit report
          </button>
        </div>}
      </div>

      {/* Navigation Sub-Tabs & Timeframe Switcher */}
      <div className="space-y-3 border-b border-slate-800 pb-3">
        {/* Five groups, then the screens in the one that's open. On a phone each row is swiped along. */}
        <nav aria-label="Finance" className="space-y-2">
          <div className="flex gap-1 overflow-x-auto rounded-xl border border-slate-800 bg-slate-950 p-1 [scrollbar-width:none]">
            {financeGroups.map((g) => (
              <button
                key={g.label}
                onClick={() => g !== openGroup && setActiveTab(g.tabs[0].id)}
                aria-current={g === openGroup || undefined}
                className={`shrink-0 whitespace-nowrap rounded-lg px-4 py-2 text-sm font-bold transition ${g === openGroup ? 'bg-purple-600 text-white' : 'text-slate-400 hover:bg-slate-900 hover:text-slate-200'}`}
              >
                {g.label}
              </button>
            ))}
          </div>
          {openGroup.tabs.length > 1 && (
            <div className="flex gap-1.5 overflow-x-auto [scrollbar-width:none] md:flex-wrap">
              {openGroup.tabs.map((tab) => {
                const Icon = tab.icon;
                return (
                  <button
                    key={tab.id}
                    onClick={() => setActiveTab(tab.id)}
                    aria-current={activeTab === tab.id || undefined}
                    className={`flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border px-3 py-2 text-xs font-bold transition ${activeTab === tab.id ? 'border-purple-500/60 bg-purple-500/15 text-purple-200' : 'border-slate-800 text-slate-400 hover:bg-slate-800 hover:text-slate-200'}`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    {tab.label}
                  </button>
                );
              })}
            </div>
          )}
        </nav>

        {/* Multi-Timeframe Filter Pill */}
        {!inMoney && (activeTab === 'dashboard' || activeTab === 'ledger') && <div className="flex w-fit max-w-full items-center gap-1 overflow-x-auto [scrollbar-width:none] bg-slate-950 p-1 rounded-xl border border-slate-800">
          <Calendar className="w-3.5 h-3.5 text-slate-500 ml-2" />
          {[
            { id: 'day', label: 'Day (Today)' },
            { id: 'week', label: 'Week' },
            { id: 'month', label: 'Month' },
            { id: 'quarter', label: 'Quarter' },
            { id: 'year', label: 'Year' },
            { id: 'last_year', label: 'Last Year' }
          ].map(tf => (
            <button aria-pressed={timeframe === tf.id}
              key={tf.id}
              onClick={() => setTimeframe(tf.id as TimeframeFilter)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition ${
                timeframe === tf.id
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
              }`}
            >
              {tf.label}
            </button>
          ))}
        </div>}
      </div>

      {/* KPI Cards: Dynamic across Day / Week / Month / Quarter / Year / Last Year */}
      {!inMoney && (activeTab === 'dashboard' || activeTab === 'ledger') && <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        {/* Gross Intake */}
        <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 space-y-1">
          <div className="flex items-center justify-between text-slate-400 text-xs">
            <span>Gross Incomings (Intake)</span>
            <ArrowDownLeft className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="text-2xl font-black text-emerald-400 font-mono">
            {homeSign()}{metrics.intake.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <p className="text-[11px] text-slate-500">Sales settlements captured in {timeframe.replace('_', ' ')}</p>
        </div>

        {/* Total Outgoings */}
        <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 space-y-1">
          <div className="flex items-center justify-between text-slate-400 text-xs">
            <span>Total Outgoings & Payroll</span>
            <ArrowUpRight className="w-4 h-4 text-rose-400" />
          </div>
          <div className="text-2xl font-black text-rose-400 font-mono">
            {homeSign()}{metrics.outgoings.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <p className="text-[11px] text-slate-500 flex items-center justify-between">
            <span>Costs and suppliers</span>
            {metrics.shippingCosts > 0 && (
              <span className="text-amber-400 text-[10px] font-mono">
                Inc. {homeSign()}{metrics.shippingCosts.toFixed(2)} courier
              </span>
            )}
          </p>
        </div>

        {/* Net Revenue */}
        <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 space-y-1">
          <div className="flex items-center justify-between text-slate-400 text-xs">
            <span>Net Settled Revenue</span>
            <DollarSign className="w-4 h-4 text-sky-400" />
          </div>
          <div className="text-2xl font-black text-sky-400 font-mono">
            {homeMoney(metrics.netRevenue)}
          </div>
          <p className="text-[11px] text-slate-500">Gross intake minus carrier logistics fees</p>
        </div>

        {/* Net Operating Profit */}
        <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 space-y-1">
          <div className="flex items-center justify-between text-slate-400 text-xs">
            <span>Money in less money out</span>
            <TrendingUp className="w-4 h-4 text-purple-400" />
          </div>
          <div className={`text-2xl font-black font-mono ${metrics.operatingProfit >= 0 ? 'text-purple-300' : 'text-rose-400'}`}>
            {homeMoney(metrics.operatingProfit)}
          </div>
          <p className="text-[11px] text-slate-500">With {taxWord()}, so it isn’t your profit. See Reports for that</p>
        </div>
      </div>}

      </>}

      {/* VIEW 1: DASHBOARD OVERVIEW */}
      {activeTab !== 'reconciliation' && <StatementFolder onOpen={() => setActiveTab('reconciliation')} onPicked={onContactUpdated} />}
      {activeTab === 'dashboard' && <PayrollDue onOpen={() => setActiveTab('payroll')} />}
      {(['dashboard', 'ledger', 'reports', 'tax_hmrc', 'accountant', 'income_tax'] as string[]).includes(activeTab) && <BooksWaiting canAdd={canEditTax} />}
      {activeTab === 'dashboard' && inMoney && <InMoneyNote who={inMoney}>Money in and out, profit, bills and the bank are there. You can still send invoices, take payments and see who owes what.</InMoneyNote>}
      {activeTab === 'dashboard' && <AskBiscuit onOpen={setActiveTab} />}
      {activeTab === 'dashboard' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Quick Actions & Compliance */}
          <div className="lg:col-span-1 space-y-4">
            <div className="p-5 rounded-2xl bg-slate-900/60 border border-slate-800 space-y-4">
              <h4 className="text-sm font-bold text-white flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-amber-400" /> Credit Exposure & Holds Summary
              </h4>
              <div className="space-y-2.5 text-xs text-slate-300">
                <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-950 border border-slate-800">
                  <span>Accounts on Credit Hold</span>
                  <span className="font-bold text-rose-400 font-mono">
                    {contacts.filter(c => c.creditHold).length} Accounts
                  </span>
                </div>
                <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-950 border border-slate-800">
                  <span>Upfront Payment Only</span>
                  <span className="font-bold text-amber-400 font-mono">
                    {contacts.filter(c => c.upfrontOnly).length} Accounts
                  </span>
                </div>
                <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-950 border border-slate-800">
                  <span>Credit Notes Raised</span>
                  <span className="font-bold text-indigo-400 font-mono">
                    {creditNotes.length} Issued ({homeSign()}{creditNotes.reduce((s, c) => s + c.amount, 0).toFixed(2)})
                  </span>
                </div>
              </div>

              {!inMoney && <div className="pt-2">
                <button
                  onClick={() => setIsOutgoingModalOpen(true)}
                  className="w-full py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs flex items-center justify-center gap-2 transition"
                >
                  <Plus className="w-4 h-4" /> Record money out
                </button>
              </div>}
            </div>
          </div>

          {/* Recent Financial Stream */}
          {!inMoney && <div className="lg:col-span-2 p-5 rounded-2xl bg-slate-900/60 border border-slate-800 space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-white flex items-center gap-2">
                <Clock className="w-4 h-4 text-indigo-400" /> Recent Treasury Movements ({timeframe})
              </h4>
              <button
                onClick={() => setActiveTab('ledger')}
                className="text-xs font-semibold text-purple-400 hover:text-purple-300"
              >
                View Full Ledger &rarr;
              </button>
            </div>

            <div className="divide-y divide-slate-800">
              {displayTransactions.slice(0, 5).map(tx => (
                <div key={tx.id} className="py-3 flex items-center justify-between text-xs">
                  <div className="flex items-center gap-3">
                    <span className={`p-2 rounded-lg border ${
                      tx.type === 'incoming'
                        ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'
                        : 'bg-rose-500/10 border-rose-500/20 text-rose-400'
                    }`}>
                      {tx.type === 'incoming' ? <ArrowDownLeft className="w-3.5 h-3.5" /> : <ArrowUpRight className="w-3.5 h-3.5" />}
                    </span>
                    <div>
                      <div className="font-bold text-white">{tx.counterparty}</div>
                      <div className="text-[10px] text-slate-400 font-mono">{tx.reference} &bull; {tx.category}</div>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className={`font-bold font-mono ${tx.type === 'incoming' ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {tx.type === 'incoming' ? '+' : '-'}{homeSign()}{tx.grossAmount.toFixed(2)}
                    </div>
                    <div className="text-[10px] text-slate-500">{tx.timestamp.substring(0, 10)}</div>
                  </div>
                </div>
              ))}
              {displayTransactions.length === 0 && (
                <div className="py-8 text-center text-xs text-slate-500">
                  No treasury movements logged in this timeframe ({timeframe}).
                </div>
              )}
            </div>
          </div>}
        </div>
      )}

      {/* VIEW 2: CREDIT CONTROL & COMPANIES HOUSE STATUS */}
      {activeTab === 'invoices' && (
        <InvoicesDesk contacts={contacts} onContactUpdated={onContactUpdated} canEdit canConnect={canEditTax} startNew={newInvoice} onStarted={onNewInvoiceOpened} />
      )}

      {activeTab === 'credit_control' && (
        <div className="space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="relative w-full md:w-80">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
              <input aria-label="Search customers"
                type="text"
                placeholder="Search company, account ref, or contact..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-9 pr-3 py-2 text-xs text-slate-200 focus:outline-hidden focus:border-purple-400"
              />
            </div>
          </div>

          {kept.credit && <p className="text-xs text-slate-300">Credit limits: <KeptHint k={kept.credit} /></p>}
          {kept.terms && <p className="text-xs text-slate-300">Credit terms: <KeptHint k={kept.terms} /></p>}
          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="stack-on-phone w-full text-left text-xs text-slate-300">
              <thead className="bg-slate-950 text-slate-400 whitespace-nowrap border-b border-slate-800">
                <tr>
                  <th className="py-3 px-3">Customer</th>
                  {inUK() && <th className="py-3 px-3">Companies House</th>}
                  <th className="py-3 px-3">Terms</th>
                  <th className="py-3 px-3">Limit and balance</th>
                  <th className="py-3 px-3">Hold</th>
                  <th className="py-3 px-3 text-right"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 bg-slate-900/60">
                {filteredContacts.map(contact => {
                  const credit = creditStatus(contact as any, salesInvoices, { holdAfterDaysOverdue: holdAfterDays }, dayHere());
                  const owed = credit.outstandingGBP;
                  const limit = Number(contact.creditLimit) || 0;
                  const owedBack = refunds.filter((r) => r.status === 'Pending' && isRefundTo(r, contact as any)).reduce((a, r) => a + r.grossAmount, 0);
                  const isOverLimit = limit > 0 && owed > limit;

                  return (
                    <tr key={contact.id} className="hover:bg-slate-800/40 transition">
                      <th scope="row" className="py-3 px-3 align-middle">
                        <div className="font-bold text-white">{contact.company || contact.name}</div>
                        <div className="text-[10px] text-slate-400 font-mono whitespace-nowrap">
                          <span className="text-purple-300">{contact.accountNumber}</span>{contact.crn && ` · ${inUK() ? 'CRN' : here().companyNumber} ${contact.crn}`}
                        </div>
                      </th>
                      {inUK() && <td data-label="Companies House" className="py-3 px-3 align-middle">
                        {contact.companyHouseStatus ? (
                          <button onClick={() => setChSelectedContact(contact)} className="block space-y-0.5 text-left">
                            <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${inTrouble(contact.companyHouseStatus) || contact.companyFacts?.strikeOff ? 'bg-rose-500/20 text-rose-300 border-rose-500/30' : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'}`}>{contact.companyFacts?.strikeOff && !inTrouble(contact.companyHouseStatus) ? 'About to be struck off' : sayStatus(contact.companyHouseStatus).split(':')[0]}</span>
                            <span className="block text-[11px] text-slate-400">Checked {contact.companyVerifiedAt ? contact.companyVerifiedAt.substring(0, 10) : 'before'}</span>
                          </button>
                        ) : (
                          <button
                            onClick={() => {
                              setChSelectedContact(contact);
                            }}
                            className="px-2.5 py-1 rounded-lg bg-indigo-500/10 text-indigo-300 border border-indigo-500/20 hover:bg-indigo-500/20 font-bold text-[11px] whitespace-nowrap inline-flex items-center gap-1 transition"
                          >
                            <Building2 className="w-3 h-3" /> Check company
                          </button>
                        )}
                      </td>}
                      <td data-label="Terms" className="py-3 px-3 align-middle">
                        <select aria-label="Credit terms" disabled={!!kept.terms && !kept.terms.may} title={kept.terms && !kept.terms.may ? `Only ${sayNames(kept.terms.who)} can change this` : undefined}
                          value={contact.creditTerms || 'Net 30'}
                          onChange={(e) => handleUpdateCreditStatus(contact, { creditTerms: e.target.value as any })}
                          className="bg-slate-950 border border-slate-800 rounded-lg px-2 py-1 text-xs text-slate-200 font-mono focus:outline-hidden focus:border-purple-400"
                        >
                          <option value="Upfront / Pro-Forma Only">Upfront / Pro-Forma</option>
                          <option value="Net 14">Net 14 Days</option>
                          <option value="Net 30">Net 30 Days</option>
                          <option value="Net 60">Net 60 Days</option>
                        </select>
                      </td>
                      <td data-label="Limit and balance" className="py-3 px-3 align-middle">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[10px] text-slate-400">Limit:</span>
                          <input aria-label={`Credit limit for ${contact.company || contact.name}`} disabled={!!kept.credit && !kept.credit.may} title={kept.credit && !kept.credit.may ? `Only ${sayNames(kept.credit.who)} can change this` : undefined}
                            type="number"
                            key={contact.creditLimit || 0} defaultValue={contact.creditLimit || ''}
                            placeholder="None"
                            min={0}
                            onBlur={(e) => handleUpdateCreditStatus(contact, { creditLimit: parseFloat(e.target.value) || 0 })}
                            className="w-20 bg-slate-950 border border-slate-800 rounded-sm px-1.5 py-0.5 text-xs text-slate-200 font-mono"
                          />
                        </div>
                        <div className={`text-[10px] font-mono mt-0.5 ${isOverLimit ? 'text-rose-400 font-bold' : 'text-slate-500'}`}>
                          Owes {formatMoney(owed, home())}{credit.oldestDaysOverdue > 0 ? ` · ${credit.oldestDaysOverdue} days late` : ''} {isOverLimit && '(over limit)'}
                        </div>
                        {owedBack > 0 && <div className="text-[10px] font-mono mt-0.5 text-amber-300 font-bold">You owe them {formatMoney(owedBack, home())}</div>}
                      </td>
                      <td data-label="Hold" className="py-3 px-3 align-middle">
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() => handleUpdateCreditStatus(contact, { creditHold: !contact.creditHold })}
                            className={`px-2 py-1 rounded text-[11px] font-bold whitespace-nowrap border transition ${
                              contact.creditHold
                                ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                                : credit.oldestDaysOverdue > 0 || isOverLimit
                                  ? 'bg-amber-500/10 text-amber-300 border-amber-500/30 hover:text-amber-200'
                                  : 'bg-slate-800 text-slate-400 border-slate-700 hover:text-slate-200'
                            }`}
                          >
                            {contact.creditHold ? 'On hold' : credit.oldestDaysOverdue > 0 ? 'Overdue' : isOverLimit ? 'Over limit' : 'Good standing'}
                          </button>
                          {!contact.creditHold && credit.onHold && (
                            <span title={credit.reasons.join('\n')} className="px-2 py-1 rounded text-[10px] font-bold border bg-rose-500/10 text-rose-300 border-rose-500/30">Auto hold</span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right space-x-1.5 align-middle">
                        <button
                          onClick={() => setCreditNoteContact(contact)}
                          className="px-2.5 py-1 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border border-amber-500/30 font-bold text-[11px] whitespace-nowrap inline-flex items-center gap-1 transition"
                          title="Raise Credit Note"
                        >
                          <FileText className="w-3 h-3" /> Credit note
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <CreditNotesPanel notes={creditNotes} contacts={contacts} vatBasis={vatBasis} />
        </div>
      )}

      {/* VIEW 3: RECEIVE PAYMENTS (INCOMINGS) */}
      {activeTab === 'payments' && <UnrecordedCards found={unrecorded} canEdit={canEditTax} onDone={(id) => { setUnrecorded((l) => l.filter((u) => u.id !== id)); onContactUpdated(); }} />}
      {activeTab === 'payments' && payFor && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-emerald-500/40 bg-emerald-500/5 p-3 text-sm text-emerald-100">
          <p className="min-w-0 flex-1">Only what <b>{payFor.name}</b> owes, because you’re on a call with them.</p>
          <button type="button" onClick={onEveryone} className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-bold text-slate-100 hover:bg-slate-800">Show everyone</button>
        </div>
      )}
      {activeTab === 'payments' && (
        owing.length === 0 ? <p className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-sm text-slate-400">{payFor ? `${payFor.name} doesn’t owe you anything right now.` : 'Nobody owes you anything right now.'}</p> : (
          <div className="overflow-x-auto rounded-xl border border-slate-800">
            {/* On a phone each row becomes a card, so the buttons are never off the side. */}
            <table className="w-full max-md:block text-left text-sm text-slate-300">
              <thead className="max-md:hidden bg-slate-950 text-xs text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="py-3 px-4">Customer</th>
                  <th className="py-3 px-4">Invoice</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Owed</th>
                  <th className="py-3 px-4"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="max-md:block divide-y divide-slate-800/60 bg-slate-900/60">
                {owing.map(row => {
                  const unissued = row.status === 'draft' || row.status === 'not_invoiced';
                  const btn = 'px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap transition';
                  return (
                    <tr key={row.key} className="max-md:grid max-md:grid-cols-[1fr_auto] max-md:items-center max-md:gap-x-3 max-md:gap-y-2 max-md:p-4 hover:bg-slate-800/40 transition">
                      <th scope="row" className="md:py-3 md:px-4 font-bold text-white">{row.customer}</th>
                      <td className="md:py-3 md:px-4 max-md:order-2 font-mono text-purple-300 whitespace-nowrap">{row.number || '—'}</td>
                      <td className="md:py-3 md:px-4 max-md:order-3 max-md:text-right">
                        <span className={`px-2 py-0.5 rounded text-xs font-bold border whitespace-nowrap ${
                          row.status === 'overdue' ? 'bg-rose-500/20 text-rose-300 border-rose-500/30'
                            : unissued ? 'bg-amber-500/20 text-amber-300 border-amber-500/30'
                            : 'bg-sky-500/20 text-sky-300 border-sky-500/30'
                        }`}>
                          {DUE_STATUS[row.status]}
                        </span>
                      </td>
                      <td className="md:py-3 md:px-4 text-right font-mono font-bold text-emerald-400 whitespace-nowrap">{formatMoney(row.owed, row.currency)}</td>
                      <td className="md:py-3 md:px-4 max-md:order-4 max-md:col-span-2">
                        <div className="flex flex-wrap md:justify-end gap-2">
                          {unissued && (
                            <button
                              onClick={() => handleIssueInvoice(row)}
                              title={vatBasis === 'invoice' ? 'Fix the invoice number and date, and record the tax' : 'Fix the invoice number and date'}
                              className={`${btn} bg-sky-600 hover:bg-sky-500 text-white`}
                            >
                              <FileText className="w-3.5 h-3.5" /> Issue
                            </button>
                          )}
                          <button onClick={() => handleMarkDirectSettled(row)} className={`${btn} bg-emerald-600 hover:bg-emerald-500 text-white`}>
                            <CheckCircle2 className="w-3.5 h-3.5" /> Paid by bank
                          </button>
                          {takesCards() && isHome(row.currency) && (
                            <button onClick={() => setCardFor(row)} className={`${btn} bg-purple-600 hover:bg-purple-500 text-white`}>
                              <CreditCard className="w-3.5 h-3.5" /> Take card payment
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
      )}

            {/* VIEW: RECEIVED SUPPLIER INVOICES & PAYABLES */}
      {activeTab === 'payables' && inMoney && <InMoneyNote who={inMoney}>What’s owed to suppliers, and paying it, is there.</InMoneyNote>}
      {activeTab === 'payables' && !inMoney && (() => {
        const supplierPayables = transactions.filter(t => t.category === 'Supplier Payable' || t.category === 'Shipping Courier' || t.category === EXPENSE_CATEGORY);
        const pendingPayables = supplierPayables.filter(t => t.status === 'Pending');
        const twice = billedAgain(transactions);
        const settledPayables = supplierPayables.filter(t => t.status === 'Settled');

        return (
          <div className="space-y-6">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <h4 className="text-sm font-bold text-white flex items-center gap-2">
                  <ArrowUpRight className="w-4 h-4 text-rose-400" /> Bills to pay
                </h4>
                <p className="text-xs text-slate-400 mt-0.5">
                  Manage received vendor invoices, execute {inUK() ? 'BACS' : 'bank'} or Corporate Card disbursements, and reconcile PO commitments.
                </p>
              </div>
              <button
                onClick={() => setIsNewInvoiceModalOpen(true)}
                className="px-3.5 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs inline-flex items-center gap-1.5 shadow-sm transition"
              >
                <Plus className="w-4 h-4" /> Log Received Supplier Invoice
              </button>
            </div>

            {/* Quick Summary Cards */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 space-y-1">
                <span className="text-slate-400 text-xs">Pending Supplier Bills</span>
                <div className="text-2xl font-black text-amber-400 font-mono">
                  {pendingPayables.length} Invoices
                </div>
                <p className="text-[11px] text-slate-500">
                  Total Outstanding: {homeSign()}{pendingPayables.reduce((s, p) => s + p.grossAmount, 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </p>
              </div>

              <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 space-y-1">
                <span className="text-slate-400 text-xs">Settled Supplier Invoices</span>
                <div className="text-2xl font-black text-emerald-400 font-mono">
                  {settledPayables.length} Paid
                </div>
                <p className="text-[11px] text-slate-500">
                  Disbursed: {homeSign()}{settledPayables.reduce((s, p) => s + p.grossAmount, 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </p>
              </div>

              {ukTax() && <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 space-y-1">
                <span className="text-slate-400 text-xs">Reclaimable Input VAT</span>
                <div className="text-2xl font-black text-indigo-400 font-mono">
                  {homeSign()}{supplierPayables.reduce((s, p) => s + p.vatAmount, 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </div>
                <p className="text-[11px] text-slate-500">Credited against HMRC VAT return</p>
              </div>}
            </div>

            {/* Invoices Awaiting Payment Table */}
            <div className="space-y-3">
              <h5 className="text-xs font-bold uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5" /> Not paid yet ({pendingPayables.length})
              </h5>

              <div className="overflow-x-auto rounded-xl border border-slate-800">
                <table className="w-full text-left text-xs text-slate-300">
                  <thead className="bg-slate-950 text-slate-400 uppercase tracking-wider border-b border-slate-800">
                    <tr>
                      <th className="py-3 px-4">Invoice / PO Ref</th>
                      <th className="py-3 px-4">Supplier / Payee</th>
                      <th className="py-3 px-4 text-right">Net ({homeUnit()})</th>
                      <th className="py-3 px-4 text-right">{TaxWord()} ({homeUnit()})</th>
                      <th className="py-3 px-4 text-right">Gross Due ({homeUnit()})</th>
                      <th className="py-3 px-4 text-center">Status</th>
                      <th className="py-3 px-4">Received Date</th>
                      <th className="py-3 px-4 text-right">Payment Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 bg-slate-900/60 font-mono">
                    {pendingPayables.map(tx => (
                      <tr key={tx.id} className="hover:bg-slate-800/40 transition">
                        <th scope="row" className="py-3 px-4 font-bold text-purple-300">{tx.reference}</th>
                        <td className="py-3 px-4 font-sans font-bold text-white">{tx.counterparty}{twice.has(tx.id) && <PaidByCard card={twice.get(tx.id)!} />}</td>
                        <td className="py-3 px-4 text-right text-slate-200">{homeSign()}{tx.netAmount.toFixed(2)}</td>
                        <td className="py-3 px-4 text-right text-slate-400">{homeSign()}{tx.vatAmount.toFixed(2)}</td>
                        <td className="py-3 px-4 text-right font-black text-rose-400">{isForeign(tx) ? <>{formatMoney(tx.foreignAmount ?? 0, tx.currency!)}<span className="block font-normal text-slate-400">about {homeSign()}{tx.grossAmount.toFixed(2)}</span></> : `${homeSign()}${tx.grossAmount.toFixed(2)}`}</td>
                        <td className="py-3 px-4 text-center font-sans">
                          <span className="px-2 py-0.5 rounded-sm text-[10px] font-bold border bg-amber-500/20 text-amber-300 border-amber-500/30">
                            Awaiting Payment
                          </span>
                        </td>
                        <td className="py-3 px-4 text-slate-400 font-sans">{tx.timestamp.substring(0, 10)}</td>
                        <td className="py-3 px-4 text-right space-x-2 font-sans">
                          <button
                            onClick={() => {
                              setPayingTransaction(tx);
                              setPayMethod('Bank Transfer');
                              setPaidGBP('');
                              setBankDetails({
                                remittanceRef: `${inUK() ? 'BACS' : 'PAY'}-${tx.reference.split(' [PO:')[0].substring(0, 12)}`
                              });
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] inline-flex items-center gap-1 shadow-sm transition"
                          >
                            <Building2 className="w-3 h-3" /> Pay Invoice
                          </button>
                        </td>
                      </tr>
                    ))}
                    {pendingPayables.length === 0 && (
                      <tr>
                        <td colSpan={8} className="py-8 text-center text-slate-500 font-sans">
                          All received supplier invoices have been cleared and paid.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {ukTax() && <SupplierPayments bills={pendingPayables.filter((t) => t.category !== EXPENSE_CATEGORY && !twice.has(t.id))} currentUser={currentUser} />}

            {/* Settled Supplier Invoices History */}
            <div className="space-y-3 pt-4">
              <h5 className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" /> Paid ({settledPayables.length})
              </h5>

              <div className="overflow-x-auto rounded-xl border border-slate-800">
                <table className="w-full text-left text-xs text-slate-300">
                  <thead className="bg-slate-950 text-slate-400 uppercase tracking-wider border-b border-slate-800">
                    <tr>
                      <th className="py-3 px-4">Payment Date</th>
                      <th className="py-3 px-4">Invoice / PO Ref</th>
                      <th className="py-3 px-4">Supplier</th>
                      <th className="py-3 px-4">Method</th>
                      <th className="py-3 px-4 text-right">Gross Paid</th>
                      <th className="py-3 px-4 text-center">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 bg-slate-900/60 font-mono">
                    {settledPayables.map(tx => (
                      <tr key={tx.id} className="hover:bg-slate-800/40">
                        <td className="py-3 px-4 text-slate-400 font-sans">{tx.timestamp.substring(0, 10)}</td>
                        <td className="py-3 px-4 font-bold text-slate-200">{tx.reference}</td>
                        <td className="py-3 px-4 font-sans font-semibold text-white">{tx.counterparty}</td>
                        <td className="py-3 px-4 font-sans text-slate-300">{tx.paymentMethod}</td>
                        <td className="py-3 px-4 text-right font-bold text-emerald-400">{homeSign()}{(tx.paidGBP ?? tx.grossAmount).toFixed(2)}</td>
                        <td className="py-3 px-4 text-center font-sans">
                          <span className="px-2 py-0.5 rounded-sm text-[10px] font-bold border bg-emerald-500/20 text-emerald-300 border-emerald-500/30">
                            Paid & Reconciled
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        );
      })()}

      {activeTab === 'payroll' && <PayrollPanel />}

      {/* VIEW 5: GRANULAR AUDIT LEDGER */}
      {activeTab === 'expenses' && (currentProfile?.id != null ? <ExpensesDesk me={currentProfile} onRepay={() => setActiveTab('payables')} /> : <p className="text-sm text-slate-400">Add yourself to the staff list first, so the claim has a name on it.</p>)}
      {activeTab === 'cash_flow' && <CashFlowPanel />}
      {activeTab === 'assets' && <FixedAssets />}
      {activeTab === 'budgets' && <BudgetsPanel />}
      {activeTab === 'project_costs' && <ProjectCosts />}
      {activeTab === 'what_if' && <WhatIf />}
      {activeTab === 'reports' && <ReportsPanel />}
      {activeTab === 'cis' && <CisPanel />}
      {activeTab === 'income_tax' && <IncomeTaxPanel />}
      {activeTab === 'time' && (currentProfile?.id != null ? <TimeDesk me={currentProfile} /> : <p className="text-sm text-slate-400">Add yourself to the staff list first, so the time has a name on it.</p>)}
      {activeTab === 'accountant' && <AccountantPack />}

      {activeTab === 'reconciliation' && <BankMatchDesk vatBasis={vatBasis} onMatched={onContactUpdated} />}

      {activeTab === 'ledger' && inMoney && <InMoneyNote who={inMoney}>Every entry in the books is there.</InMoneyNote>}
      {activeTab === 'ledger' && !inMoney && (
        <div className="space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-400 font-semibold">Ledger Filter:</span>
              {(['all', 'incomings', 'outgoings'] as LedgerFilter[]).map(f => (
                <button aria-pressed={ledgerFilter === f}
                  key={f}
                  onClick={() => setLedgerFilter(f)}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition capitalize ${
                    ledgerFilter === f
                      ? 'bg-purple-600 text-white'
                      : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
            <div className="text-xs text-slate-400">
              Showing {displayTransactions.length} transaction entries for {timeframe.replace('_', ' ')}
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-left text-xs text-slate-300">
              <thead className="bg-slate-950 text-slate-400 uppercase tracking-wider border-b border-slate-800">
                <tr>
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">Ref Code</th>
                  <th className="py-3 px-4">Type & Category</th>
                  <th className="py-3 px-4">Counterparty / Payee</th>
                  <th className="py-3 px-4">Payment Method</th>
                  <th className="py-3 px-4 text-right">Gross Amount</th>
                  <th className="py-3 px-4 text-right">{TaxWord()}</th>
                  <th className="py-3 px-4 text-right">Net Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 bg-slate-900/60">
                {displayTransactions.map(tx => (
                  <tr key={tx.id} className="hover:bg-slate-800/40 transition">
                    <td className="py-3 px-4 font-mono text-slate-400">{tx.timestamp.substring(0, 10)}</td>
                    <td className="py-3 px-4 font-mono font-bold text-purple-300">{tx.reference}</td>
                    <td className="py-3 px-4">
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold border mr-1.5 ${
                        tx.type === 'incoming'
                          ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
                          : 'bg-rose-500/20 text-rose-300 border-rose-500/30'
                      }`}>
                        {tx.type.toUpperCase()}
                      </span>
                      <span className="text-slate-300">{tx.category}</span>
                    </td>
                    <td className="py-3 px-4 font-bold text-white">{tx.counterparty}</td>
                    <td className="py-3 px-4 text-slate-400">{tx.paymentMethod}</td>
                    <td className={`py-3 px-4 font-mono font-bold text-right ${tx.type === 'incoming' ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {tx.type === 'incoming' ? '+' : '-'}{homeSign()}{tx.grossAmount.toFixed(2)}
                    </td>
                    <td className="py-3 px-4 font-mono text-right text-slate-400">{homeSign()}{tx.vatAmount.toFixed(2)}</td>
                    <td className="py-3 px-4 font-mono text-right font-semibold text-slate-200">{homeSign()}{tx.netAmount.toFixed(2)}</td>
                  </tr>
                ))}
                {displayTransactions.length === 0 && (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-500">
                      No transactions recorded under this filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* VIEW 6: TAX, VAT & HMRC COMPLIANCE SUITE */}
      {activeTab === 'tax_hmrc' && inMoney && <InMoneyNote who={inMoney}>VAT returns and Corporation Tax are worked out from the books.</InMoneyNote>}
      {activeTab === 'tax_hmrc' && !inMoney && (() => {
        // 9-box return from the ledger for the chosen quarter (cash basis: reconciled bank lines).
        const quarters = vatQuarters(liveLedger, dayHere()), quarter = quarters.find((q) => q.id === taxQuarter) ?? quarters[0];
        const vatReturn = computeVatReturn(liveLedger, quarter);
        const box5_netVatPayable = vatReturn.payable ? vatReturn.box5 : -vatReturn.box5;
        const boxValues = vatReturn;

        return (
          <div className="space-y-6">
            {/* HMRC Credentials & Statutory Identifiers */}
            <div className="p-5 rounded-2xl bg-slate-900/60 border border-slate-800 space-y-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                  <h4 className="text-sm font-bold text-white flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-purple-400" /> Your HMRC references
                  </h4>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Kept on this computer and in your backups.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select aria-label="VAT quarter"
                    value={quarter.id}
                    onChange={(e) => setTaxQuarter(e.target.value)}
                    className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-1.5 text-xs text-slate-200 font-bold focus:outline-hidden focus:border-purple-400"
                  >
                    {quarters.map((q) => <option key={q.id} value={q.id}>{q.label}</option>)}
                  </select>
                  <button
                    onClick={() => handleExportMtdReturn(boxValues, quarter)}
                    className="whitespace-nowrap px-3.5 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm transition"
                  >
                    <Download className="w-3.5 h-3.5" /> Download these figures (CSV)
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <div className="bg-slate-950 p-3 rounded-xl border border-slate-800">
                  <label className="text-[10px] uppercase font-bold text-slate-500 block">VAT Registration Number (VRN)</label>
                  <input aria-label="VAT Registration Number (VRN)"
                    type="text"
                    value={hmrcSettings.vrn}
                    onChange={(e) => handleSaveHmrcSettings({ vrn: e.target.value })}
                    disabled={!canEditTax} className={`mt-1 bg-transparent text-xs font-mono font-bold text-white w-full focus:outline-hidden ${!canEditTax ? "cursor-not-allowed opacity-60" : ""}`}
                  />
                </div>
                <div className="bg-slate-950 p-3 rounded-xl border border-slate-800">
                  <label className="text-[10px] uppercase font-bold text-slate-500 block">PAYE Employer Ref</label>
                  <input aria-label="PAYE Employer Ref"
                    type="text"
                    value={hmrcSettings.payeRef}
                    onChange={(e) => handleSaveHmrcSettings({ payeRef: e.target.value })}
                    disabled={!canEditTax} className={`mt-1 bg-transparent text-xs font-mono font-bold text-white w-full focus:outline-hidden ${!canEditTax ? "cursor-not-allowed opacity-60" : ""}`}
                  />
                </div>
                <div className="bg-slate-950 p-3 rounded-xl border border-slate-800">
                  <label className="text-[10px] uppercase font-bold text-slate-500 block">Corporation Tax UTR</label>
                  <input aria-label="Corporation Tax UTR"
                    type="text"
                    value={hmrcSettings.utr}
                    onChange={(e) => handleSaveHmrcSettings({ utr: e.target.value })}
                    disabled={!canEditTax} className={`mt-1 bg-transparent text-xs font-mono font-bold text-white w-full focus:outline-hidden ${!canEditTax ? "cursor-not-allowed opacity-60" : ""}`}
                  />
                </div>
                <div className="bg-slate-950 p-3 rounded-xl border border-slate-800">
                  <label className="text-[10px] uppercase font-bold text-slate-500 block">VAT Scheme</label>
                  <select aria-label="VAT Scheme"
                    value={vatBasis === 'cash' ? 'Cash Accounting' : 'Standard Accrual'}
                    onChange={(e) => changeVatBasis(e.target.value === 'Cash Accounting' ? 'cash' : 'invoice')}
                    className="mt-1 bg-transparent text-xs font-semibold text-white w-full focus:outline-hidden cursor-pointer"
                  >
                    <option value="Standard Accrual" className="bg-slate-900">Standard Accrual (invoice basis)</option>
                    <option value="Cash Accounting" className="bg-slate-900">Cash Accounting Scheme</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-[11px] text-slate-400 space-y-1">
              <p>
                VAT for {quarter.label} on {vatBasis === 'invoice' ? 'invoice basis: sales count when invoices are issued, purchases when supplier invoices arrive, and credit notes reduce them' : 'cash basis: from reconciled bank lines, when money actually moves'}. Check the figures with your accountant before filing.
              </p>
              <p>Change this with the VAT Scheme setting above.
              </p>
              {vatReturn.warnings.map((w) => (
                <p key={w} className="text-amber-400">{w}</p>
              ))}
              <OpenTills to={quarter.to} />
            </div>

            <HmrcVatPanel
              vrn={hmrcSettings.vrn || ''}
              onVrnChange={(v) => handleSaveHmrcSettings({ vrn: v })}
              computeReturn={(from, to) => computeVatReturn(liveLedger, { from, to })}
              currentUser={typeof currentUser === 'string' ? currentUser : String((currentUser as any)?.name || '')}
              canSubmit={canEditTax}
            />

            <VatNextSteps key={quarter.id} figures={vatReturn} quarter={quarter} vrn={hmrcSettings.vrn || ''} scheme={vatBasis === 'invoice' ? 'When invoiced (standard accounting)' : 'When money was received or paid (cash accounting)'} today={dayHere()} />

            {/* Statutory Overview KPI Cards */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* VAT Box 5 */}
              <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 space-y-1">
                <div className="flex items-center justify-between text-slate-400 text-xs">
                  <span>VAT for the quarter (box 5)</span>
                  <MoneyIcon className="w-4 h-4 text-emerald-400" />
                </div>
                <div className={`text-2xl font-black font-mono ${box5_netVatPayable >= 0 ? 'text-emerald-400' : 'text-sky-400'}`}>
                  {homeMoney(box5_netVatPayable)}
                </div>
                <p className="text-[11px] text-slate-500">
                  {box5_netVatPayable >= 0 ? 'To pay HMRC for this quarter' : 'To claim back from HMRC'}
                </p>
              </div>

              <PayeOwed onOpen={() => setActiveTab('payroll')} />

            </div>

            {/* MTD 9-BOX RETURN TABLE */}
            <div className="p-5 rounded-2xl bg-slate-900/60 border border-slate-800 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-sm font-bold text-white flex items-center gap-2">
                    <FileSpreadsheet className="w-4 h-4 text-indigo-400" /> Your VAT return figures
                  </h4>
                  <p className="text-xs text-slate-400 mt-0.5">
                    The 9 boxes, worked out from your ledger for the quarter chosen above. Check them before you send anything.
                  </p>
                </div>
              </div>

              <div className="overflow-x-auto rounded-xl border border-slate-800">
                <table className="w-full text-left text-xs text-slate-300">
                  <thead className="bg-slate-950 text-slate-400 uppercase tracking-wider border-b border-slate-800">
                    <tr>
                      <th className="py-3 px-4 w-24">Box No.</th>
                      <th className="py-3 px-4">What it is</th>
                      <th className="py-3 px-4 text-right w-44">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 bg-slate-900/60 font-mono">
                    <tr className="hover:bg-slate-800/40">
                      <td className="py-3 px-4 font-bold text-purple-300">Box 1</td>
                      <td className="py-3 px-4 font-sans text-slate-200">VAT due in the period on sales and other outputs</td>
                      <td className="py-3 px-4 text-right text-emerald-400 font-bold">{homeMoney(boxValues.box1)}</td>
                    </tr>
                    <tr className="hover:bg-slate-800/40">
                      <td className="py-3 px-4 font-bold text-purple-300">Box 2</td>
                      <td className="py-3 px-4 font-sans text-slate-200">VAT due on goods bought from the EU into Northern Ireland. Biscuit CRM doesn’t work this out</td>
                      <td className="py-3 px-4 text-right text-slate-400">{homeMoney(boxValues.box2)}</td>
                    </tr>
                    <tr className="hover:bg-slate-800/40 bg-slate-950/40">
                      <td className="py-3 px-4 font-bold text-purple-300">Box 3</td>
                      <td className="py-3 px-4 font-sans font-bold text-white">Total VAT due (sum of Box 1 and Box 2)</td>
                      <td className="py-3 px-4 text-right text-emerald-400 font-bold">{homeMoney(boxValues.box3)}</td>
                    </tr>
                    <tr className="hover:bg-slate-800/40">
                      <td className="py-3 px-4 font-bold text-purple-300">Box 4</td>
                      <td className="py-3 px-4 font-sans text-slate-200">VAT reclaimed in the period on purchases and other inputs</td>
                      <td className="py-3 px-4 text-right text-rose-400 font-bold">{homeMoney(boxValues.box4)}</td>
                    </tr>
                    <tr className="hover:bg-slate-800/40 bg-purple-950/20 border-y border-purple-500/30">
                      <td className="py-3.5 px-4 font-bold text-purple-300">Box 5</td>
                      <td className="py-3.5 px-4 font-sans font-bold text-white">Net VAT to be paid to HMRC or reclaimed by you (Box 3 minus Box 4)</td>
                      <td className="py-3.5 px-4 text-right font-black text-sm text-purple-200">{homeMoney(boxValues.box5)}</td>
                    </tr>
                    <tr className="hover:bg-slate-800/40">
                      <td className="py-3 px-4 font-bold text-purple-300">Box 6</td>
                      <td className="py-3 px-4 font-sans text-slate-200">Total value of sales and all other outputs excluding any VAT</td>
                      <td className="py-3 px-4 text-right text-slate-200">{homeMoney(boxValues.box6)}</td>
                    </tr>
                    <tr className="hover:bg-slate-800/40">
                      <td className="py-3 px-4 font-bold text-purple-300">Box 7</td>
                      <td className="py-3 px-4 font-sans text-slate-200">Total value of purchases and all other inputs excluding any VAT</td>
                      <td className="py-3 px-4 text-right text-slate-200">{homeMoney(boxValues.box7)}</td>
                    </tr>
                    <tr className="hover:bg-slate-800/40">
                      <td className="py-3 px-4 font-bold text-purple-300">Box 8</td>
                      <td className="py-3 px-4 font-sans text-slate-200">Goods sold from Northern Ireland to the EU, without VAT. Biscuit CRM doesn’t work this out</td>
                      <td className="py-3 px-4 text-right text-slate-400">{homeMoney(boxValues.box8)}</td>
                    </tr>
                    <tr className="hover:bg-slate-800/40">
                      <td className="py-3 px-4 font-bold text-purple-300">Box 9</td>
                      <td className="py-3 px-4 font-sans text-slate-200">Goods bought from the EU into Northern Ireland, without VAT. Biscuit CRM doesn’t work this out</td>
                      <td className="py-3 px-4 text-right text-slate-400">{homeMoney(boxValues.box9)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <CorporationTaxEstimate ledger={liveLedger} utr={hmrcSettings.utr} />
          </div>
        );
      })()}

      {/* VIEW 7: CHARITY & NON-PROFIT GIFT AID 25% TAX RECLAIM DESK */}
      {activeTab === 'gift_aid' && inMoney && <InMoneyNote who={inMoney}>Gift Aid claims are there.</InMoneyNote>}
      {activeTab === 'gift_aid' && isGiftAidEnabled && !inMoney && (() => {
        // Without a declaration there's nothing to claim, so those gifts are listed but never counted or exported.
        const eligible = giftAidClaims.filter(c => c.declarationConfirmed);
        const totalDonations = eligible.reduce((acc, c) => acc + (Number(c.donationAmount) || 0), 0);
        const totalReclaimable = eligible.reduce((acc, c) => acc + (Number(c.claimAmount) || 0), 0);
        const pendingClaims = eligible.filter(c => c.status === 'Pending Submission');
        const pendingAmount = pendingClaims.reduce((acc, c) => acc + (Number(c.claimAmount) || 0), 0);
        const settledAmount = eligible.filter(c => c.status === 'Reclaimed & Settled').reduce((acc, c) => acc + (Number(c.claimAmount) || 0), 0);

        const handleDownloadHMRCSpreadsheet = () => {
          const headers = ['Donor Name', 'Donor Address', 'Postcode', 'Donation Date', 'Donation Amount (GBP)', 'Gift Aid Reclaim 25% (GBP)', 'Status', 'Declaration Confirmed'];
          const rows = eligible.map(c => [
            c.donorName,
            c.donorAddress,
            c.donorPostcode,
            c.donationDate,
            c.donationAmount.toFixed(2),
            c.claimAmount.toFixed(2),
            c.status,
            c.declarationConfirmed ? 'YES' : 'NO'
          ]);
          downloadCsv([headers, ...rows], `Gift_Aid_claim_list_${dayHere()}.csv`);
        };

        return (
          <div className="space-y-6">
            {/* Header & KPI Summary */}
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div className="p-5 rounded-2xl bg-slate-900/60 border border-slate-800">
                <span className="text-xs text-slate-400 font-medium">Total Qualifying Gifts</span>
                <p className="text-2xl font-black text-white mt-1">{homeSign()}{totalDonations.toFixed(2)}</p>
                <p className="text-[11px] text-slate-500 mt-0.5">{eligible.length} {eligible.length === 1 ? 'gift' : 'gifts'} with a declaration</p>
              </div>

              <div className="p-5 rounded-2xl bg-emerald-950/20 border border-emerald-500/30">
                <span className="text-xs text-emerald-400 font-medium">Total 25% HMRC Reclaim</span>
                <p className="text-2xl font-black text-emerald-300 mt-1">{homeSign()}{totalReclaimable.toFixed(2)}</p>
                <p className="text-[11px] text-emerald-500/80 mt-0.5">+25p per {homeSign()}1 on eligible donations</p>
              </div>

              <div className="p-5 rounded-2xl bg-amber-950/20 border border-amber-500/30">
                <span className="text-xs text-amber-400 font-medium">Pending HMRC Submission</span>
                <p className="text-2xl font-black text-amber-300 mt-1">{homeSign()}{pendingAmount.toFixed(2)}</p>
                <p className="text-[11px] text-amber-500/80 mt-0.5">{pendingClaims.length} ready for batch claim</p>
              </div>

              <div className="p-5 rounded-2xl bg-indigo-950/20 border border-indigo-500/30">
                <span className="text-xs text-indigo-400 font-medium">Reclaimed & Banked</span>
                <p className="text-2xl font-black text-indigo-300 mt-1">{homeSign()}{settledAmount.toFixed(2)}</p>
                <p className="text-[11px] text-indigo-500/80 mt-0.5">Cleared funds received from HMRC</p>
              </div>
            </div>

            {/* Actions Bar */}
            <div className="p-5 rounded-2xl bg-slate-900/40 border border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <h4 className="font-bold text-slate-100 text-sm flex items-center gap-2">
                  <HeartHandshake className="w-4 h-4 text-rose-400" /> Gifts to claim on
                </h4>
                <p className="text-xs text-slate-400 mt-0.5">
                  Biscuit CRM doesn’t send claims yet. Export the list, claim through HMRC’s Charities Online, then mark each gift as submitted.
                </p>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={handleDownloadHMRCSpreadsheet}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 flex items-center gap-2 transition"
                >
                  <Download className="w-3.5 h-3.5" /> Export claim list (CSV)
                </button>
                <button
                  type="button"
                  onClick={() => setIsNewGiftAidModalOpen(true)}
                  className="px-3.5 py-2 rounded-xl text-xs font-bold bg-amber-500 hover:bg-amber-400 text-slate-950 flex items-center gap-2 transition shadow-sm"
                >
                  <Plus className="w-3.5 h-3.5" /> Log Donor Gift
                </button>
              </div>
            </div>

            {/* Claims Table */}
            <div className="rounded-2xl border border-slate-800 bg-slate-900/40 overflow-hidden">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-800 bg-slate-950/60 text-slate-400 uppercase font-mono text-[10px]">
                    <th className="py-3 px-4">Donor Name & Address</th>
                    <th className="py-3 px-4">Postcode</th>
                    <th className="py-3 px-4">Donation Date</th>
                    <th className="py-3 px-4 text-right">Donation Value</th>
                    <th className="py-3 px-4 text-right">25% HMRC Reclaim</th>
                    <th className="py-3 px-4">Batch Reference</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-mono">
                  {giftAidClaims.map(claim => (
                    <tr key={claim.id || claim.donorName} className="hover:bg-slate-800/30 transition">
                      <th scope="row" className="py-3.5 px-4 font-sans">
                        <span className="font-bold text-slate-200 block">{claim.donorName}</span>
                        <span className="text-[11px] text-slate-500">{claim.donorAddress}</span>
                      </th>
                      <td className="py-3.5 px-4 text-slate-300 uppercase">{claim.donorPostcode}</td>
                      <td className="py-3.5 px-4 text-slate-400">{claim.donationDate}</td>
                      <td className="py-3.5 px-4 text-right font-bold text-white">{homeSign()}{claim.donationAmount.toFixed(2)}</td>
                      <td className="py-3.5 px-4 text-right font-bold text-emerald-400">+{homeSign()}{claim.claimAmount.toFixed(2)}</td>
                      <td className="py-3.5 px-4 text-slate-400 text-[11px]">{claim.hmrcBatchReference || 'UNBATCHED'}</td>
                      <td className="py-3.5 px-4 font-sans">
                        <span className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider border ${
                          claim.status === 'Reclaimed & Settled'
                            ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                            : claim.status === 'Submitted to HMRC'
                            ? 'bg-indigo-500/10 text-indigo-400 border-indigo-500/30'
                            : 'bg-amber-500/10 text-amber-400 border-amber-500/30'
                        }`}>
                          {claim.status}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right font-sans">
                        {claim.status === 'Pending Submission' && !claim.declarationConfirmed && <span className="text-[11px] text-rose-400">No declaration: can’t claim</span>}
                        {claim.status === 'Pending Submission' && claim.declarationConfirmed && (
                          <button
                            type="button"
                            onClick={async () => {
                              const batchRef = randomRef(`GA-${new Date().getFullYear()}`, 4);
                              await db.giftAidClaims.update(claim.id!, {
                                status: 'Submitted to HMRC',
                                hmrcBatchReference: batchRef
                              });
                              const updated = await db.giftAidClaims.toArray();
                              setGiftAidClaims(updated);
                            }}
                            className="text-[11px] text-amber-400 hover:text-amber-300 font-medium hover:underline"
                          >
                            Mark Submitted
                          </button>
                        )}
                        {claim.status === 'Submitted to HMRC' && (
                          <button
                            type="button"
                            onClick={async () => {
                              await db.giftAidClaims.update(claim.id!, {
                                status: 'Reclaimed & Settled'
                              });
                              const updated = await db.giftAidClaims.toArray();
                              setGiftAidClaims(updated);
                            }}
                            className="text-[11px] text-emerald-400 hover:text-emerald-300 font-medium hover:underline"
                          >
                            Mark Settled
                          </button>
                        )}
                        {claim.status === 'Reclaimed & Settled' && (
                          <span className="text-[11px] text-slate-500">Completed</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Modal: Log New Donor Gift */}
            {isNewGiftAidModalOpen && (
              <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4">
                <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md shadow-2xl p-6 space-y-4">
                  <div className="flex items-center justify-between pb-3 border-b border-slate-800">
                    <h4 className="font-bold text-white text-sm flex items-center gap-2">
                      <HeartHandshake className="w-4 h-4 text-rose-400" /> Log Donor Gift & Gift Aid Declaration
                    </h4>
                    <button aria-label="Close" onClick={() => setIsNewGiftAidModalOpen(false)} className="text-slate-400 hover:text-white p-1">
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="space-y-3">
                    <div>
                      <label className="text-xs text-slate-400 block mb-1">Donor Full Name</label>
                      <input aria-label="Donor Full Name"
                        type="text"
                        value={newDonation.donorName}
                        onChange={(e) => setNewDonation({ ...newDonation, donorName: e.target.value })}
                        className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="text-xs text-slate-400 block mb-1">Donor House Address</label>
                      <input aria-label="Donor House Address"
                        type="text"
                        value={newDonation.donorAddress}
                        onChange={(e) => setNewDonation({ ...newDonation, donorAddress: e.target.value })}
                        className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-slate-100"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="text-xs text-slate-400 block mb-1">UK Postcode</label>
                        <input aria-label="UK Postcode"
                          type="text"
                          value={newDonation.donorPostcode}
                          onChange={(e) => setNewDonation({ ...newDonation, donorPostcode: e.target.value })}
                          className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-slate-100 uppercase font-mono"
                        />
                      </div>
                      <div>
                        <label className="text-xs text-slate-400 block mb-1">Gift Amount ({homeUnit()})</label>
                        <input aria-label="Gift Amount"
                          type="number"
                          value={newDonation.donationAmount}
                          onChange={(e) => setNewDonation({ ...newDonation, donationAmount: Number(e.target.value) || 0 })}
                          className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-slate-100 font-mono font-bold"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="text-xs text-slate-400 block mb-1">Donation Date</label>
                      <input aria-label="Donation Date"
                        type="date"
                        value={newDonation.donationDate}
                        onChange={(e) => setNewDonation({ ...newDonation, donationDate: e.target.value })}
                        className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-slate-100"
                      />
                    </div>
                    <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-400">Reclaimable Tax (25%):</span>
                        <span className="font-mono font-bold text-emerald-400">+{homeSign()}{giftAidDue(newDonation.donationAmount).toFixed(2)}</span>
                      </div>
                      <label className="flex items-start gap-2 text-[11px] text-slate-300 cursor-pointer pt-1 border-t border-slate-800">
                        <input
                          type="checkbox"
                          checked={newDonation.declarationConfirmed}
                          onChange={(e) => setNewDonation({ ...newDonation, declarationConfirmed: e.target.checked })}
                          className="mt-0.5 w-4 h-4 rounded-sm border-slate-700 text-amber-500 focus:ring-amber-500"
                        />
                        <span>The donor has given a Gift Aid declaration: they’re a UK taxpayer and have paid at least as much Income or Capital Gains Tax as you’ll claim.</span>
                      </label>
                    </div>
                  </div>

                  {giftError && <p role="alert" className="text-xs text-rose-400">{giftError}</p>}
                  <div className="flex gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setIsNewGiftAidModalOpen(false)}
                      className="flex-1 py-2 text-xs text-slate-400 border border-slate-800 rounded-lg hover:bg-slate-800"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const problem = giftProblem(newDonation);
                        setGiftError(problem);
                        if (problem) return;
                        const claimAmt = giftAidDue(newDonation.donationAmount);
                        const claimRecord: Omit<GiftAidClaim, 'id'> = {
                          donorName: newDonation.donorName,
                          donorAddress: newDonation.donorAddress,
                          donorPostcode: newDonation.donorPostcode,
                          donationAmount: newDonation.donationAmount,
                          claimAmount: claimAmt,
                          donationDate: newDonation.donationDate,
                          declarationConfirmed: newDonation.declarationConfirmed,
                          status: 'Pending Submission',
                          createdAt: new Date().toISOString()
                        };
                        await db.giftAidClaims.add(claimRecord as any);
                        const updated = await db.giftAidClaims.toArray();
                        setGiftAidClaims(updated);
                        setNewDonation({ donorName: '', donorAddress: '', donorPostcode: '', donationAmount: 0, donationDate: dayHere(), declarationConfirmed: false });
                        setIsNewGiftAidModalOpen(false);
                      }}
                      className="flex-1 py-2 text-xs font-bold bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg transition shadow-sm"
                    >
                      Save Donor Gift
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* MODAL: PAY SUPPLIER INVOICE (CARD OR BANK TRANSFER) */}
      {payingTransaction && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-lg shadow-2xl p-6 space-y-4">
            <div className="flex items-start justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <CreditCard className="w-5 h-5 text-emerald-400" /> Disburse Supplier Invoice Payment
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Paying <span className="text-white font-bold">{payingTransaction.counterparty}</span> &bull; {payingTransaction.reference}
                </p>
              </div>
              <button aria-label="Close" onClick={() => setPayingTransaction(null)} className="text-slate-400 hover:text-white p-1">
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Payment Method Selector */}
            <div className="grid grid-cols-2 gap-3">
              <button aria-pressed={payMethod === 'Bank Transfer'}
                type="button"
                onClick={() => setPayMethod('Bank Transfer')}
                className={`p-3 rounded-xl border text-left flex items-center gap-2.5 transition ${
                  payMethod === 'Bank Transfer'
                    ? 'bg-purple-600/20 border-purple-500 text-white'
                    : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                <Building2 className="w-4 h-4 text-purple-400" />
                <div>
                  <div className="text-xs font-bold">Bank Transfer{inUK() && ' / BACS'}</div>
                  <div className="text-[10px] text-slate-400">{inUK() ? 'Faster Payments remitted' : 'Sent from your bank'}</div>
                </div>
              </button>

              <button aria-pressed={payMethod === 'Corporate Card'}
                type="button"
                onClick={() => setPayMethod('Corporate Card')}
                className={`p-3 rounded-xl border text-left flex items-center gap-2.5 transition ${
                  payMethod === 'Corporate Card'
                    ? 'bg-purple-600/20 border-purple-500 text-white'
                    : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                <CreditCard className="w-4 h-4 text-emerald-400" />
                <div>
                  <div className="text-xs font-bold">Corporate Card</div>
                  <div className="text-[10px] text-slate-400">Visa / Mastercard debit</div>
                </div>
              </button>
            </div>

            <form onSubmit={handleSettleSupplierInvoice} className="space-y-4">
              <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-1 text-xs">
                <div className="flex justify-between text-slate-400">
                  <span>To pay, before {taxWord()}:</span>
                  <span className="font-mono text-white">{homeSign()}{payingTransaction.netAmount.toFixed(2)}</span>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>{TaxWord()}:</span>
                  <span className="font-mono text-slate-300">{homeSign()}{payingTransaction.vatAmount.toFixed(2)}</span>
                </div>
                {!!payingTransaction.cis?.deducted && <div className="flex justify-between text-slate-400"><span>CIS tax held back:</span><span className="font-mono text-amber-300">−{homeSign()}{payingTransaction.cis.deducted.toFixed(2)}</span></div>}
                <div className="flex justify-between font-bold pt-1 border-t border-slate-800 text-white">
                  <span>To pay in total:</span>
                  <span className="font-mono text-emerald-400 text-sm">{homeSign()}{payingTransaction.grossAmount.toFixed(2)}</span>
                </div>
              </div>

              {isForeign(payingTransaction) && <label className="block space-y-1 text-xs text-slate-300">What left your bank ({homeUnit()})<input type="number" step="0.01" min="0.01" required value={paidGBP} onChange={(e) => setPaidGBP(e.target.value)} className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white focus:outline-hidden focus:border-purple-400" /><span className="block text-slate-400">The supplier is owed {formatMoney(payingTransaction.foreignAmount ?? 0, payingTransaction.currency!)}. It was {homeSign()}{payingTransaction.grossAmount.toFixed(2)} at the bill’s rate, and any difference is recorded as an exchange gain or loss.</span></label>}
              <p className="text-[11px] text-slate-400">Biscuit CRM doesn&apos;t send money. Pay the supplier from your bank or card first, then record it here.</p>

              {payMethod === 'Bank Transfer' ? (
                <div className="space-y-3">
                  {payingTransaction.category !== EXPENSE_CATEGORY && <PayByHandNote name={payingTransaction.counterparty} />}
                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1">Payment reference</label>
                    <input aria-label="Payment reference"
                      type="text"
                      placeholder={inUK() ? 'e.g. BACS-PO-2026-003' : 'e.g. PO-2026-003'}
                      value={bankDetails.remittanceRef}
                      onChange={(e) => setBankDetails({ ...bankDetails, remittanceRef: e.target.value })}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white font-mono focus:outline-hidden focus:border-purple-400"
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-300 mb-1">Bank Auth Code (Optional)</label>
                      <input aria-label="Bank Auth Code (Optional)"
                        type="text"
                        placeholder="AUTH-9281"
                        value={cardDetails.authCode}
                        onChange={(e) => setCardDetails({ ...cardDetails, authCode: e.target.value })}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white font-mono focus:outline-hidden focus:border-purple-400"
                      />
                    </div>
                </div>
              )}

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setPayingTransaction(null)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-400 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs inline-flex items-center gap-1.5 shadow-sm"
                >
                  <CheckCircle2 className="w-4 h-4" /> Mark {isForeign(payingTransaction) ? formatMoney(payingTransaction.foreignAmount ?? 0, payingTransaction.currency!) : `${homeSign()}${payingTransaction.grossAmount.toFixed(2)}`} as paid
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: LOG RECEIVED SUPPLIER INVOICE */}
      {isNewInvoiceModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md shadow-2xl p-6 space-y-4">
            <div className="flex items-start justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <FileText className="w-5 h-5 text-purple-400" /> Log Received Supplier Invoice
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Record supplier PDF bill to queue for Finance settlement{ukTax() && ' and VAT reclaim'}.
                </p>
              </div>
              <button aria-label="Close" onClick={() => setIsNewInvoiceModalOpen(false)} className="text-slate-400 hover:text-white p-1">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleAddReceivedInvoice} className="space-y-3">
              <div className="space-y-2 rounded-xl border border-slate-800 p-3">
                <label className="block text-xs font-semibold text-slate-300">Got a photo of the bill? It’s read on this computer and isn’t kept.
                  <input type="file" accept="image/*" onChange={(e) => setBillPhoto(e.target.files?.[0] ?? null)} className="mt-1 block w-full text-xs text-slate-300 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-700 file:px-3 file:py-2 file:text-xs file:font-bold file:text-white" />
                </label>
                {billPhoto && <ReadReceipt key={`${billPhoto.name}${billPhoto.lastModified}`} picture={() => readReceipt(billPhoto)} onFound={(f) => {
                  const p: Partial<typeof newInvoiceForm> = {}, said: string[] = [];
                  if (!newInvoiceForm.vendorName && f.merchant) { p.vendorName = f.merchant; said.push('the supplier'); }
                  if (!newInvoiceForm.invoiceNumber && f.invoiceNumber) { p.invoiceNumber = f.invoiceNumber; said.push('its number'); }
                  if (f.date) { p.invoiceDate = f.date; said.push('the date'); }
                  if (!newInvoiceForm.netAmount && f.total) {
                    const vat = f.vat ?? 0;
                    p.netAmount = (Math.round((f.total - vat) * 100) / 100).toFixed(2);
                    p.vatAmount = vat.toFixed(2);
                    p.vatCode = buyCode(Math.round((f.total - vat) * 100) / 100, vat);
                    // Tax that can't be claimed back is part of the cost.
                    if (!ukTax() && rateFor(p.vatCode) === 0) { p.netAmount = f.total.toFixed(2); p.vatAmount = ''; }
                    said.push(vat ? 'the amounts' : `the total, with no ${taxWord()} found`);
                  }
                  setNewInvoiceForm({ ...newInvoiceForm, ...p });
                  return said.join(', ');
                }} />}
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Supplier / Vendor Name</label>
                <input aria-label="Supplier / Vendor Name"
                  type="text"
                  required
                  placeholder="e.g. Supplier Name Ltd"
                  value={newInvoiceForm.vendorName}
                  onChange={(e) => setNewInvoiceForm({ ...newInvoiceForm, vendorName: e.target.value })}
                  onBlur={(e) => { const name = e.target.value; if (name.trim()) setNewInvoiceForm((f) => ({ ...f, ...(f.costAccount ? {} : forSupplier(name)) })); }}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white focus:outline-hidden focus:border-purple-400"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Supplier Invoice No.</label>
                  <input aria-label="Supplier Invoice No."
                    type="text"
                    required
                    placeholder="INV-94812"
                    value={newInvoiceForm.invoiceNumber}
                    onChange={(e) => setNewInvoiceForm({ ...newInvoiceForm, invoiceNumber: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white font-mono focus:outline-hidden focus:border-purple-400"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Matching PO Number</label>
                  <input aria-label="Matching PO Number"
                    type="text"
                    placeholder="PO-2026-003"
                    value={newInvoiceForm.poReference}
                    onChange={(e) => setNewInvoiceForm({ ...newInvoiceForm, poReference: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white font-mono focus:outline-hidden focus:border-purple-400"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Net Invoice Amount{isHome(newInvoiceForm.currency) ? ` (${homeUnit()})` : ` (${newInvoiceForm.currency})`}</label>
                <input
                  aria-label="Net invoice amount"
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  placeholder="e.g. 1400.00"
                  value={newInvoiceForm.netAmount}
                  onChange={(e) => setNewInvoiceForm({ ...newInvoiceForm, netAmount: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white font-mono font-bold focus:outline-hidden focus:border-purple-400"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="bill-date" className="block text-xs font-semibold text-slate-300 mb-1">Date on the invoice</label>
                  <input
                    id="bill-date"
                    type="date"
                    required
                    value={newInvoiceForm.invoiceDate}
                    onChange={(e) => setNewInvoiceForm({ ...newInvoiceForm, invoiceDate: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white focus:outline-hidden focus:border-purple-400"
                  />
                </div>
                <div>
                  <label htmlFor="bill-vat-code" className="block text-xs font-semibold text-slate-300 mb-1">{TaxWord()} rate</label>
                  <select
                    id="bill-vat-code"
                    value={newInvoiceForm.vatCode}
                    onChange={(e) => setNewInvoiceForm({ ...newInvoiceForm, vatCode: e.target.value as VatCode, vatAmount: '' })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white focus:outline-hidden focus:border-purple-400"
                  >
                    {PURCHASE_VAT_CODES.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
                  </select>
                </div>
              </div>

              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="bill-currency" className="block text-xs font-semibold text-slate-300 mb-1">Currency</label>
                    <select id="bill-currency" value={newInvoiceForm.currency} onChange={(e) => { const currency = e.target.value; setRateMsg(''); setNewInvoiceForm({ ...newInvoiceForm, currency, fxRate: '', vatAmount: '', ...(!isHome(currency) ? { cis: false, vatCode: (ukTax() ? 'zero' : 'exempt') as VatCode, reverseCharge: false } : {}) }); }} className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white focus:outline-hidden focus:border-purple-400">{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select>
                  </div>
                  {!isHome(newInvoiceForm.currency) && <div>
                    <label htmlFor="bill-rate" className="block text-xs font-semibold text-slate-300 mb-1">{booksInPounds() ? 'Pounds' : home()} for 1 {newInvoiceForm.currency}</label>
                    <div className="flex gap-1"><input id="bill-rate" type="number" step="any" min="0" value={newInvoiceForm.fxRate} onChange={(e) => setNewInvoiceForm({ ...newInvoiceForm, fxRate: e.target.value })} className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white focus:outline-hidden focus:border-purple-400" /><button type="button" onClick={getBillRate} className="shrink-0 rounded-xl border border-slate-600 px-2 text-xs text-white">Get rate</button></div>
                  </div>}
                </div>
                {rateMsg && <p role="status" className="text-xs text-slate-400">{rateMsg}</p>}
                {ukTax() && !isHome(newInvoiceForm.currency) && <p className="text-xs text-slate-400">Suppliers abroad don’t usually charge UK VAT, so it’s set to zero. If you’re VAT registered and this is for a service, tick below. For goods, import VAT is separate and isn’t worked out here.</p>}
                {ukTax() && !isHome(newInvoiceForm.currency) && <label className="flex items-start gap-2 text-xs text-slate-300"><input type="checkbox" className="mt-0.5" checked={newInvoiceForm.reverseCharge === 'abroad'} onChange={(e) => setNewInvoiceForm({ ...newInvoiceForm, reverseCharge: e.target.checked ? 'abroad' : false, vatCode: e.target.checked ? 'standard' : 'zero', vatAmount: '' })} /> <span>A service from abroad, and I’m VAT registered: I account for the VAT (reverse charge).</span></label>}
              </div>

              <div>
                <label htmlFor="bill-kind" className="block text-xs font-semibold text-slate-300 mb-1">What it was for</label>
                <select id="bill-kind" aria-describedby="bill-wages" value={newInvoiceForm.costAccount} onChange={(e) => setNewInvoiceForm({ ...newInvoiceForm, costAccount: e.target.value })} className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white focus:outline-hidden focus:border-purple-400">
                  <option value="">Not sure</option>
                  {COST_KINDS.map((k) => <option key={k.account} value={k.account}>{k.label}</option>)}
                </select>
                <p id="bill-wages" className="mt-1 text-xs text-slate-400 empty:hidden">{isWagesAccount(newInvoiceForm.costAccount) && 'If you share with a team, they can see supplier bills. For what a person’s paid, use Record money out or Payroll instead, which keep their name on this computer.'}</p>
              </div>
              <div className="space-y-2 text-xs text-slate-300">
                {ukTax() && isHome(newInvoiceForm.currency) && <label className="flex items-center gap-2"><input type="checkbox" checked={newInvoiceForm.cis} onChange={(e) => setNewInvoiceForm({ ...newInvoiceForm, cis: e.target.checked, ...(e.target.checked ? { cisRate: cis.subs[subKey(newInvoiceForm.vendorName)]?.rate ?? 30, costAccount: newInvoiceForm.costAccount || SUBCONTRACTORS } : {}) })} /> Subcontractor, under CIS</label>}
                {newInvoiceForm.cis && (
                  <div className="space-y-2 rounded-xl border border-slate-800 p-3">
                    <label className="block space-y-1">Hold back<select value={newInvoiceForm.cisRate} onChange={(e) => setNewInvoiceForm({ ...newInvoiceForm, cisRate: Number(e.target.value) as CisRate })} className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white focus:outline-hidden focus:border-purple-400">{CIS_RATES.map((r) => <option key={r.rate} value={r.rate}>{r.label}</option>)}</select></label>
                    <label className="block space-y-1">Materials on the bill, before VAT ({homeUnit()})<input type="number" min="0" step="0.01" value={newInvoiceForm.materials} onChange={(e) => setNewInvoiceForm({ ...newInvoiceForm, materials: e.target.value })} className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white focus:outline-hidden focus:border-purple-400" /></label>
                    {billToPay.problem ? <p role="alert" className="text-rose-300">{billToPay.problem}</p> : <p className="text-slate-400">Held back for HMRC: {homeSign()}{billToPay.held.toFixed(2)}</p>}
                  </div>
                )}
                {ukTax() && isHome(newInvoiceForm.currency) && rateFor(newInvoiceForm.vatCode) > 0 && <label className="block space-y-1">Who accounts for the VAT<select value={newInvoiceForm.reverseCharge === 'abroad' ? 'abroad' : newInvoiceForm.reverseCharge ? 'uk' : ''} onChange={(e) => setNewInvoiceForm({ ...newInvoiceForm, reverseCharge: e.target.value === 'abroad' ? 'abroad' : e.target.value === 'uk', vatAmount: '' })} className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white focus:outline-hidden focus:border-purple-400"><option value="">The supplier charged it</option><option value="uk">I do: reverse charge from a UK supplier, such as building work</option><option value="abroad">I do: a service from abroad</option></select></label>}
              </div>

              {rateFor(newInvoiceForm.vatCode) > 0 && !newInvoiceForm.reverseCharge && (
                <div>
                  <label htmlFor="bill-vat" className="block text-xs font-semibold text-slate-300 mb-1">{TaxWord()} on the invoice ({isHome(newInvoiceForm.currency) ? homeUnit() : newInvoiceForm.currency})</label>
                  <input
                    id="bill-vat"
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder={newInvoiceTotals(parseFloat(newInvoiceForm.netAmount) || 0).vat.toFixed(2)}
                    value={newInvoiceForm.vatAmount}
                    onChange={(e) => setNewInvoiceForm({ ...newInvoiceForm, vatAmount: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white focus:outline-hidden focus:border-purple-400 font-mono"
                  />
                  <p className="text-[10px] text-slate-500 mt-1">Leave blank to work it out from the rate. If the supplier&apos;s figure is a little different, type theirs.</p>
                </div>
              )}

              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono flex justify-between">
                <span className="text-slate-400">Total to pay:</span>
                <span className="text-emerald-400 font-bold">
                  {billMoney(billToPay.pay)}
                </span>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setIsNewInvoiceModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-400 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs shadow-sm"
                >
                  Queue for Payment
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 1: COMPANIES HOUSE LOOKUP & INSOLVENCY CHECK */}
      {chSelectedContact && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-xl shadow-2xl p-6 space-y-4">
            <div className="flex items-start justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <Building2 className="w-5 h-5 text-indigo-400" />
                  Companies House
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  {chSelectedContact.company || chSelectedContact.name}
                </p>
              </div>
              <button aria-label="Close"
                onClick={() => setChSelectedContact(null)}
                className="text-slate-400 hover:text-white p-1 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <CompanyDetails contact={contacts.find((c) => c.id === chSelectedContact.id) || chSelectedContact} by={currentUser} onSaved={onContactUpdated} />
          </div>
        </div>
      )}

      {/* MODAL 2: ISSUE CREDIT NOTE */}
      {creditNoteContact && (
        <CreditNoteModal contact={creditNoteContact} invoices={salesInvoices} refunds={refunds} by={currentUser} onClose={() => setCreditNoteContact(null)} onIssued={handleCreditNoteIssued} />
      )}

      {/* MODAL 4: RECORD OUTGOING BILL */}
      {isOutgoingModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md shadow-2xl p-6 space-y-4">
            <div className="flex items-start justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <ArrowUpRight className="w-5 h-5 text-rose-400" /> Record money out
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Deducts from gross revenue and enters in audit ledger.
                </p>
              </div>
              <button aria-label="Close" onClick={() => setIsOutgoingModalOpen(false)} className="text-slate-400 hover:text-white p-1">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleRecordOutgoing} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Payee / Supplier</label>
                <input aria-label="Payee / Supplier"
                  type="text"
                  required
                  placeholder="e.g. Packaging Supply Co."
                  value={outgoingForm.payee}
                  onChange={(e) => setOutgoingForm({ ...outgoingForm, payee: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white focus:outline-hidden focus:border-purple-400"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Amount ({homeUnit()})</label>
                <input aria-label="Amount"
                  type="number"
                  step="0.01"
                  required
                  placeholder="e.g. 450.00"
                  value={outgoingForm.amount}
                  onChange={(e) => setOutgoingForm({ ...outgoingForm, amount: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white font-mono font-bold focus:outline-hidden focus:border-purple-400"
                />
              </div>

              <div>
                <label htmlFor="out-kind" className="block text-xs font-semibold text-slate-300 mb-1">What it was for</label>
                <select id="out-kind" value={outgoingForm.costAccount} onChange={(e) => setOutgoingForm({ ...outgoingForm, costAccount: e.target.value })} className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white focus:outline-hidden focus:border-purple-400"><option value="">Not sure</option>{COST_KINDS.map((k) => <option key={k.account} value={k.account}>{k.label}</option>)}</select>
                {isWagesAccount(outgoingForm.costAccount) && <p role="status" className="mt-1 text-xs text-slate-400">Who this was paid to stays on this computer. If your team shares the accounts, the books they see have the amount, without the name.</p>}
              </div>
              <div>
                <label htmlFor="out-vat" className="block text-xs font-semibold text-slate-300 mb-1">{TaxWord()} in that amount</label>
                <select id="out-vat" value={outgoingForm.vatCode} onChange={(e) => setOutgoingForm({ ...outgoingForm, vatCode: e.target.value as VatCode })} className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white focus:outline-hidden focus:border-purple-400">{PURCHASE_VAT_CODES.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}</select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Payment Method</label>
                <select aria-label="Payment Method"
                  value={outgoingForm.method}
                  onChange={(e) => setOutgoingForm({ ...outgoingForm, method: e.target.value as any })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-white focus:outline-hidden focus:border-purple-400"
                >
                  <option value="Bank Transfer">Bank Transfer</option>
                  {/* What's kept is the same everywhere, so reports add up. */}
                  <option value="BACS / Direct Debit">{inUK() ? 'BACS Direct Debit' : 'Direct debit'}</option>
                </select>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setIsOutgoingModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-400 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs"
                >
                  Record Outgoing
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {stripeOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Card payments">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-base font-bold text-white flex items-center gap-2"><CreditCard className="w-5 h-5 text-purple-400" /> Card payments</h3>
              <button onClick={() => setStripeOpen(false)} aria-label="Close" className="text-slate-400 hover:text-white p-1"><X className="w-5 h-5" /></button>
            </div>
            <StripeConnection status={stripeAccount} canManage={canEditTax} />
          </div>
        </div>
      )}

      {paypalOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto" role="dialog" aria-modal="true" aria-label="PayPal payments">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md shadow-2xl p-6 space-y-4 my-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-base font-bold text-white flex items-center gap-2"><Wallet className="w-5 h-5 text-sky-400" /> PayPal payments</h3>
              <button onClick={() => setPaypalOpen(false)} aria-label="Close" className="text-slate-400 hover:text-white p-1"><X className="w-5 h-5" /></button>
            </div>
            <PayPalConnection status={paypal} canManage={canEditTax} />
          </div>
        </div>
      )}

      {/* MODAL 5: MOTO VIRTUAL PHONE TERMINAL */}
      {cardFor && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md max-h-[90vh] overflow-y-auto shadow-2xl p-6 space-y-4">
            <div className="flex items-start justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <CreditCard className="w-5 h-5 text-purple-400" /> Take a card payment
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  {cardFor.customer}{cardFor.number && ` · ${cardFor.number}`} · {formatMoney(cardFor.owed, home())} owed
                </p>
              </div>
              <button aria-label="Close" onClick={() => setCardFor(null)} className="text-slate-400 hover:text-white p-1">
                <X className="w-5 h-5" />
              </button>
            </div>

            <MotoPaymentForm
              contact={{ name: cardFor.customer, company: cardFor.customer, accountNumber: cardFor.contact?.accountNumber ?? '' }}
              canManage={canEditTax}
              initialAmount={cardFor.owed.toFixed(2)}
              onClose={() => setCardFor(null)}
              beforeCharge={() => readyToCharge(cardFor)}
              onPaid={async (amount, stripeId) => {
                // Invoice basis: a card payment for an invoice never issued makes the payment the tax point.
                // The card has been charged by now, so a problem here must not hide the payment.
                let settled = true;
                let split = splitGross(amount, usualCode());
                let reference = cardFor.number || `CARD-${cardFor.contact?.accountNumber ?? ''}`;
                try {
                  const inv = await issueDue(cardFor);
                  if (inv) {
                    split = paymentSplit(inv, amount);
                    reference = inv.number;
                    const take = isOpen(inv) ? Math.min(amount, invoiceTotals(inv).balance) : 0;
                    if (take > 0) {
                      const after = await payInvoice(inv.id, { date: dayHere(), amount: take, amountGBP: take, method: 'Card (Stripe)', ...(stripeId ? { id: paymentId(stripeId), reference: stripeId.slice(-12) } : {}) });
                      await mirrorToContact(after);
                      settled = !isOpen(after);
                    }
                    if (amount > take) alert(`The card was charged ${homeSign()}${amount.toFixed(2)}, but only ${homeSign()}${take.toFixed(2)} was owed on ${inv.number}. Refund the difference or raise another invoice for it.`);
                  }
                } catch (err) {
                  settled = false;
                  alert(`The card payment went through, but it couldn't be put against an invoice: ${err instanceof Error ? err.message : err} Record it on the Invoices tab.`);
                }
                if (cardFor.contact?.id) await db.contacts.update(cardFor.contact.id, {
                  ...(settled ? { invoiceStatus: 'Paid' as const } : {}),
                  paymentMethod: 'Stripe Card',
                  updatedAt: new Date().toISOString(),
                });
                recordTransaction({
                  type: 'incoming',
                  category: 'Customer Settlement',
                  reference,
                  counterparty: cardFor.customer,
                  grossAmount: split.gross,
                  vatAmount: split.vat,
                  netAmount: split.net,
                  status: 'Settled',
                  paymentMethod: 'Stripe Card',
                  timestamp: new Date().toISOString(),
                });
                setTimeout(() => {
                  setCardFor(null);
                  onContactUpdated();
                }, 1200);
              }}
            />
          </div>
        </div>
      )}
    
      {/* Statutory Reports Modal (P&L & Balance Sheet) */}
      {showStatutoryModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-2xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between p-4 border-b border-slate-800">
              <div className="flex items-center gap-3">
                <FileSpreadsheet className="w-5 h-5 text-sky-400" />
                <h3 className="text-sm font-semibold text-slate-100">Profit and balance sheet</h3>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handlePrintStatutoryReport}
                  className="px-2.5 py-1 bg-sky-600 hover:bg-sky-500 text-white rounded-lg text-xs font-medium flex items-center gap-1 transition"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print or save as PDF
                </button>
                <button aria-label="Close"
                  type="button"
                  onClick={() => setShowStatutoryModal(false)}
                  className="p-1 text-slate-400 hover:text-slate-200 rounded-lg"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-4 border-b border-slate-800 flex gap-2">
              <button aria-pressed={reportType === 'pnl'}
                type="button"
                onClick={() => setReportType('pnl')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                  reportType === 'pnl' ? 'bg-sky-500/20 text-sky-400 border border-sky-500/30' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Profit & Loss (P&L)
              </button>
              <button aria-pressed={reportType === 'balanceSheet'}
                type="button"
                onClick={() => setReportType('balanceSheet')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                  reportType === 'balanceSheet' ? 'bg-sky-500/20 text-sky-400 border border-sky-500/30' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Balance Sheet
              </button>
            </div>

            <div className="p-6 overflow-y-auto font-mono text-xs text-slate-300 space-y-4">
              {reportType === 'pnl' ? (
                <div>
                  <div className="flex justify-between py-2 border-b border-slate-800 font-bold text-slate-100">
                    <span>1. TURNOVER / REVENUE</span>
                    <span>{homeMoney(statutoryMetrics.revenue)}</span>
                  </div>
                  <div className="flex justify-between py-2 border-b border-slate-800 text-slate-400">
                    <span>2. COST OF SALES (COGS)</span>
                    <span>({homeSign()}{statutoryMetrics.cogs.toLocaleString(locale(), { minimumFractionDigits: 2 })})</span>
                  </div>
                  <div className="flex justify-between py-2 border-b border-slate-700 font-bold text-emerald-400">
                    <span>GROSS PROFIT</span>
                    <span>{homeMoney(statutoryMetrics.grossProfit)}</span>
                  </div>
                  <div className="flex justify-between py-2 border-b border-slate-800 text-slate-400 mt-2">
                    <span>3. ADMINISTRATIVE OVERHEADS</span>
                    <span>({homeSign()}{statutoryMetrics.expenses.toLocaleString(locale(), { minimumFractionDigits: 2 })})</span>
                  </div>
                  <div className="flex justify-between py-3 border-t-2 border-slate-600 font-bold text-sm text-sky-400 mt-4">
                    <span>NET OPERATING SURPLUS / (DEFICIT)</span>
                    <span>{homeMoney(statutoryMetrics.netProfit)}</span>
                  </div>
                </div>
              ) : (
                <div>
                  <div className="flex justify-between py-2 border-b border-slate-800 font-bold text-slate-100">
                    <span>CURRENT & FIXED ASSETS</span>
                    <span>{homeMoney(statutoryMetrics.assets)}</span>
                  </div>
                  <div className="flex justify-between py-2 border-b border-slate-800 text-slate-400">
                    <span>CURRENT LIABILITIES & CREDITORS</span>
                    <span>({homeSign()}{statutoryMetrics.liabilities.toLocaleString(locale(), { minimumFractionDigits: 2 })})</span>
                  </div>
                  <div className="flex justify-between py-2 border-b border-slate-700 font-bold text-emerald-400">
                    <span>TOTAL NET ASSETS</span>
                    <span>{homeMoney(statutoryMetrics.netAssets)}</span>
                  </div>
                  <div className="flex justify-between py-3 border-t-2 border-slate-600 font-bold text-sm text-sky-400 mt-4">
                    <span>SHAREHOLDERS' FUNDS & RESERVES</span>
                    <span>{homeMoney(statutoryMetrics.shareholdersFunds)}</span>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
