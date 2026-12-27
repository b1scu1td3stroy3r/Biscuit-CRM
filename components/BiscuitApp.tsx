'use client';
import { MessagesSquare, MoreHorizontal, ChevronDown, Send, ShieldAlert,
  TrendingUp
} from 'lucide-react';
import ProcurementDesk from '../components/ProcurementDesk';
import OperationsDesk from '../components/OperationsDesk';
import JobsDesk from '../components/JobsDesk';
import WorkBoards from '../components/WorkBoards';
import Messages, { MessagesButton } from '../components/Messages';
import CallBar from '../components/CallBar';
import { startChatServices } from '../packages/storage/src/chatServices';
import { openRecord } from '../components/openRecord';
import type { LinkKind, Message } from '../packages/storage/src/messages';
import WarehouseDesk from '../components/WarehouseDesk';
import TillDesk from '../components/TillDesk';
import { loadStructure } from '../packages/storage/src/approvals';
import DocumentsDesk from '../components/DocumentsDesk';
import ContractsDesk, { ContractNotice } from '../components/ContractsDesk';
import Dashboards from '../components/Dashboards';
import { TicketNotice } from '../components/TicketTargets';
import CustomerTickets from '../components/CustomerTickets';
import CustomerServicesDesk from '../components/CustomerServicesDesk';
import ITHelpdesk from '../components/ITHelpdesk';
import ManagementHub from '../components/ManagementHub';
import GettingStarted from '../components/GettingStarted';
import SimpleNav, { MoreItem } from '../components/SimpleNav';
import SimpleCustomers from '../components/SimpleCustomers';
import SimpleMoney, { MoneyScreen } from '../components/SimpleMoney';
import SimpleTasks from '../components/SimpleTasks';
import InvoicesDesk from '../components/InvoicesDesk';
import { loadViewChoice, saveViewChoice, screenFor, startsSimple } from '../packages/storage/src/simpleView';
import SampleBanner from '../components/SampleBanner';
import { isSample } from '../packages/storage/src/workspace';
import AccountingImport from '../components/AccountingImport';
import { scheduleBiscuitSync } from '../packages/storage/src/biscuitSync';
import '../lib/cloudGuard';
import { canAccessManagerHub } from '../lib/permissions';
import { loadStageOverrides, applyStageOverrides, StageOverrides } from '../lib/workspaceConfig';
import WorkspaceConfigModal from '../components/WorkspaceConfigModal';
import { loadDepartmentExtraTabs, effectiveAllowedTabs, DepartmentExtraTabs } from '../lib/departmentConfig';
import DepartmentToolsModal from '../components/DepartmentToolsModal';

import { SalesPacingHUD } from '../components/SalesPacingHUD';
import LiveStockHUDModal from '../components/LiveStockHUDModal';
import AccountAuditDrawer from '../components/AccountAuditDrawer';
import LiveActivityToasts from '../components/LiveActivityToasts';
import { LeadBadge, useLeadScores } from '../components/LeadScore';
import { byScore } from '../packages/storage/src/leadScore';
import { startCollecting } from '../packages/storage/src/webFormStore';
import { startPortal } from '../packages/storage/src/portalClient';
import { startSubs } from '../packages/storage/src/subscriptionStore';
import { startCharging } from '../packages/storage/src/savedCards';
import { startAutomations } from '../packages/storage/src/automationRunner';
import type { Area } from '../packages/storage/src/briefing';
import { startBoardRules } from '../packages/storage/src/boardRules';
import { startWebhooks } from '../packages/storage/src/webhookSender';
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Package, 
  ShieldCheck, Zap, Database, Building2, ClipboardList, Hammer, Headphones, Calendar as CalendarIcon, 
  FileText, CheckCircle2, Loader2, FolderCheck, Plus, Search, 
  RefreshCw, ExternalLink, ChevronRight, ChevronLeft, ArrowRight, LayoutGrid, List, Clock,
  BookOpen, Copy, Mail, Check, UserCheck, Activity, DownloadCloud, Eye, EyeOff, MapPin,
  Cloud, CloudOff, Hash, Users, Download, FileSpreadsheet, AlertTriangle, AlertCircle, Timer,
  Target, RotateCcw, Laptop, Briefcase, HeartHandshake, LifeBuoy, Megaphone, Wrench, PoundSterling, Crown,
  Lock, Phone, PhoneCall, Upload, Flame, Sparkles, LogOut, Trophy, ShoppingBasket } from 'lucide-react';
import {
  db,
  DepartmentRole,
  Contact,
  ProjectTask,
  AuditRecord,
  EmployeeProfile,
  OrgStructureType,
  InventoryItem,
} from '../packages/storage/src/db';
import { syncOutboxToGoogleSheets } from '../packages/storage/src/sheetsSync';
import { findCloudBackup, googleDriveTarget, maybeAutoBackup } from '../packages/storage/src/driveBackup';
import { getMicrosoftAccessToken, disconnectMicrosoft, connectMicrosoft } from '../packages/storage/src/microsoftSync';
import { loadIdentity, saveIdentity, googleIdentity, localIdentity, fetchMicrosoftIdentity, Identity } from '../packages/storage/src/identity';
import BiscuitLogo from '../components/BiscuitLogo';
import SplashPage from '../components/SplashPage';
import { canTakeOrder } from '../packages/storage/src/invoicing';
import { migrateLegacyStock, reserveForOrder } from '../packages/storage/src/stockStore';
import { liveQuery } from 'dexie';
import { loadInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { sendDueReminders } from '../packages/storage/src/invoiceChaser';
import { connectGoogle, disconnectGoogle, ensureGoogleSession, GOOGLE_CONNECTED_FLAG, GoogleSignInRedirect, purgeLegacyGoogleTokens } from '../packages/storage/src/googleSession';
import { syncTaskToGoogleCalendar } from '../packages/storage/src/calendarSync';
import { logAuditEvent } from '../packages/storage/src/auditLogger';
import { exportPipelineToCSV, exportAuditLogsToCSV } from '../packages/storage/src/exportUtils';
import QuickActions from '../components/QuickActions';
import QuickType from '../components/QuickType';
import {
  resolveUserWorkspace, UserWorkspaceConfig } from '../packages/storage/src/workspaceManager';
import CommandPalette from '../components/CommandPalette';
import HealthWizard from '../components/HealthWizard';
import { CoveredBy } from '../components/Territories';
import DealDetailDrawer from '../components/DealDetailDrawer';
import EmployeeHub, { computeProgression } from '../components/EmployeeHub';
import { moveCustomer, stepsLeft } from '../packages/storage/src/salesStepStore';
import { stepLabel } from '../packages/storage/src/salesSteps';
import { boardStage } from '../packages/storage/src/pipelineStage';
import { recordWork, postWin } from '../packages/storage/src/progressionStore';
import type { WorkSource } from '../packages/storage/src/progression';
import FinanceDesk from '../components/FinanceDesk';
import ProjectBoard from '../components/ProjectBoard';
import EnterpriseFinanceOperationsDesk from '../components/EnterpriseFinanceOperationsDesk';
import MultiEntityConsolidationDesk from '../components/MultiEntityConsolidationDesk';
import { hydrateLocalDocs, localDocs } from '../packages/storage/src/localDocs';
import { addRecord, migrateLegacyRecords } from '../packages/storage/src/recordTables';
import AutoSnapshotEngine from '../components/AutoSnapshotEngine';
import UniversalCSVOnboardingModal from '../components/UniversalCSVOnboardingModal';
import SyncDiagnosticsModal from '../components/SyncDiagnosticsModal';
import BackgroundJobWorkerModal from '../components/BackgroundJobWorkerModal';
import EnterpriseAppConnectorModal from '../components/EnterpriseAppConnectorModal';
import MakingDesk from '../components/MakingDesk';
import TeamForms from '../components/TeamForms';
import IndustrySetupWizardModal from '../components/IndustrySetupWizardModal';
import ManagementTools from '../components/ManagementTools';
import QuotesDesk from '../components/QuotesDesk';
import SupportCard from '../components/SupportCard';
import OpenBankingSyncModal from '../components/OpenBankingSyncModal';
import TimeMachineAuditDrawer from '../components/TimeMachineAuditDrawer';
import { ensureSelfProfile } from '../packages/storage/src/selfProfile';
import OrgRosterDesk from '../components/OrgRosterDesk';
import TelephonyDesk from '../components/TelephonyDesk';
import CallIntelligence from '../components/CallIntelligence';
import { tidyCalls } from '../packages/storage/src/callReviewStore';
import LiveChat from './LiveChat';
import InboundCallWatcher from '../components/InboundCallWatcher';
import ScamCheck from '../components/ScamCheck';
import { startTeamSync } from '../packages/storage/src/sync/teamSync';
import TeamSyncConflictBanner, { TeamSyncStoppedBanner } from '../components/TeamSyncConflictBanner';
import MarketingDesk, { LEAD_SOURCES } from '../components/MarketingDesk';
import DataImportWizard from '../components/DataImportWizard';
import DepartmentNewsfeed from '../components/DepartmentNewsfeed';
import DisconnectedBanner from './DisconnectedBanner';
import { customerProblems, sameCustomers, tidyCustomer } from '../packages/storage/src/customerChecks';
import { scopeContactsByOrg } from '../packages/storage/src/orgEngine';
import { randomRef } from '../packages/storage/src/refs';

declare global {
  interface Window {
    google?: any;
    gapi?: any;
  }
}

type ViewTabType = 'kanban' | 'table' | 'gantt' | 'templates' | 'hub' | 'finance' | 'roster' | 'telephony' | 'intelligence' | 'mailchimp' | 'import' | 'procurement' | 'customer-services' | 'operations' | 'it_helpdesk' | 'management' | 'quotes' | 'tasks' | 'scam-check' | 'jobs' | 'till' | 'warehouse' | 'making' | 'boards' | 'contracts' | 'documents' | 'forms' | 'messages' | 'dashboards' | 'customers' | 'invoices' | 'money'; // the last three belong to the simple view

const DEPARTMENT_CONFIG: Record<DepartmentRole, { label: string; icon: any; color: string; defaultTab: ViewTabType; allowedTabs: ViewTabType[] }> = {
  MD: { 
    label: 'Managing Director (Executive All-Access)', 
    icon: Crown, 
    color: 'text-amber-400 bg-amber-500/10 border-amber-500/30', 
    defaultTab: 'kanban',
    allowedTabs: ['kanban', 'quotes', 'jobs', 'table', 'gantt', 'templates', 'hub', 'finance', 'roster', 'telephony', 'mailchimp', 'import', 'it_helpdesk', 'management']
  },
  Sales: { 
    label: 'Sales & Commercial', 
    icon: Briefcase, 
    color: 'text-amber-400 bg-amber-500/10 border-amber-500/20', 
    defaultTab: 'kanban',
    allowedTabs: ['kanban', 'quotes', 'telephony', 'templates', 'hub']
  },
  Operations: {
    label: 'Operations & Dispatch',
    icon: Wrench,
    color: 'text-indigo-400 bg-indigo-500/10 border-indigo-500/20',
    defaultTab: 'operations',
    allowedTabs: ['operations', 'jobs', 'warehouse', 'making', 'table', 'gantt', 'hub']
  },
  Procurement: {
    label: 'Procurement & Stock',
    icon: Building2,
    color: 'text-indigo-400 border-indigo-500/30 bg-indigo-500/10',
    defaultTab: 'procurement',
    allowedTabs: ['procurement', 'warehouse', 'making', 'table', 'gantt', 'hub']
  },
  'Customer Services': {
    label: 'Customer Services & Support',
    icon: Headphones,
    color: 'text-teal-400 border-teal-500/30 bg-teal-500/10',
    defaultTab: 'kanban',
    allowedTabs: ['kanban', 'quotes', 'jobs', 'telephony', 'customer-services', 'table', 'hub']
  },
  HR: { 
    label: 'People & HR', 
    icon: HeartHandshake, 
    color: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20', 
    defaultTab: 'hub',
    allowedTabs: ['hub']
  },
  Marketing: { 
    label: 'Growth & Marketing', 
    icon: Megaphone, 
    color: 'text-purple-400 bg-purple-500/10 border-purple-500/20', 
    defaultTab: 'mailchimp',
    allowedTabs: ['mailchimp', 'telephony', 'templates', 'hub']
  },
  IT: { 
    label: 'IT & Infrastructure', 
    icon: Laptop, 
    color: 'text-sky-400 bg-sky-500/10 border-sky-500/20', 
    defaultTab: 'table',
    allowedTabs: ['table', 'roster', 'import', 'it_helpdesk', 'management', 'hub']
  },
  Finance: { 
    label: 'Finance & Invoicing', 
    icon: PoundSterling, 
    color: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20', 
    defaultTab: 'finance',
    allowedTabs: ['finance', 'table', 'hub']
  },
};

const customerField = 'mt-1 w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm font-normal text-slate-100 focus:outline-hidden focus:border-emerald-400';
const PIPELINE_STAGES = [
  { key: 'Prospect', label: '0. Cold Prospects', desc: 'Target list for cold calling (never bought)', color: 'border-slate-500/40 text-slate-300 bg-slate-500/10' },
  { key: 'Lead', label: '1. Leads', desc: 'Inbound inquiries or warmed prospects ready for proposal', color: 'border-amber-500/40 text-amber-400 bg-amber-500/10' },
    { key: 'Callback', label: '1.5. Callback', desc: 'Scheduled follow-up & telephone callbacks', color: 'border-amber-500/40 text-amber-400 bg-amber-500/10' },
  { key: 'Sales', label: '2. Active Sales (Closed Deals)', desc: 'Converted deals alerted to Operations for picking & packaging', color: 'border-sky-500/40 text-sky-400 bg-sky-500/10' },
  { key: 'Logistics', label: '3. Logistics', desc: 'Dispatch SLA & delivery fulfillment', color: 'border-indigo-500/40 text-indigo-400 bg-indigo-500/10' },
  { key: 'Customer Service', label: '4. Retention / CS', desc: 'Onboarding follow-up & active support', color: 'border-emerald-500/40 text-emerald-400 bg-emerald-500/10' },
  { key: 'Winback', label: '5. Win-Backs', desc: 'Cold deals or inactive > 12 months', color: 'border-rose-500/40 text-rose-400 bg-rose-500/10' },
] as const;

type StageType = typeof PIPELINE_STAGES[number]['key'];

interface SLAStatus {
  daysInactive: number;
  level: 'normal' | 'warning' | 'breach';
  badgeLabel: string;
  badgeClass: string;
}

function calculateSLAStatus(contact: Contact): SLAStatus {
  const updated = new Date(contact.updatedAt || Date.now());
  const now = new Date();
  const diffDays = Math.max(0, Math.floor((now.getTime() - updated.getTime()) / (1000 * 60 * 60 * 24)));

  let warnDays = 5;
  let breachDays = 10;

  if (contact.stage === 'Prospect') { warnDays = 7; breachDays = 14; }
  else if (contact.stage === 'Lead') { warnDays = 2; breachDays = 4; }
  else if (contact.stage === 'Sales') { warnDays = 4; breachDays = 7; }
  else if (contact.stage === 'Procurement') { warnDays = 5; breachDays = 10; }
  else if (contact.stage === 'Logistics') { warnDays = 3; breachDays = 5; }
  else if (contact.stage === 'Customer Service') { warnDays = 14; breachDays = 30; }
  else if (contact.stage === 'Winback') { warnDays = 30; breachDays = 60; }

  if (diffDays >= breachDays) {
    return {
      daysInactive: diffDays,
      level: 'breach',
      badgeLabel: `${diffDays}d Stalled (SLA Breach)`,
      badgeClass: 'bg-rose-500/15 border-rose-500/40 text-rose-300 animate-pulse',
    };
  }

  if (diffDays >= warnDays) {
    return {
      daysInactive: diffDays,
      level: 'warning',
      badgeLabel: `${diffDays}d Idle (Action Needed)`,
      badgeClass: 'bg-amber-500/15 border-amber-500/40 text-amber-300',
    };
  }

  return {
    daysInactive: diffDays,
    level: 'normal',
    badgeLabel: diffDays === 0 ? 'Active Today' : `${diffDays}d in stage`,
    badgeClass: 'bg-slate-800/80 border-slate-700/80 text-slate-400',
  };
}


const stageMatchesCol = (cStage: string, colId: string | number) => {
  if (!cStage) return String(colId).includes('0');
  const s = String(cStage).toLowerCase().trim();
  const cid = String(colId).toLowerCase().trim();
  if (s === cid) return true;
  if ((s.includes('cold') || s.includes('prospect')) && cid.includes('cold')) return true;
  if ((s.includes('inbound') || s.includes('lead')) && cid.includes('inbound')) return true;
  if ((s.includes('active') || s.includes('sale')) && cid.includes('active')) return true;
  if (s.includes('procure') && false) return true;
  if ((s.includes('logistic') || s.includes('dispatch')) && cid.includes('logistic')) return true;
  if ((s.includes('retention') || s.includes('cs')) && cid.includes('retention')) return true;
  if ((s.includes('win') || s.includes('back')) && cid.includes('win')) return true;
  return false;
};

export default function BiscuitApp() {
  return <Dashboard />;
}

function Dashboard() {
  const [showIndustryWizard, setShowIndustryWizard] = useState(false);
  const [showOpenBankingModal, setShowOpenBankingModal] = useState(false);
  const [showAuditDrawer, setShowAuditDrawer] = useState(false);
  const [showCSVModal, setShowCSVModal] = useState(false);
  const [showSyncModal, setShowSyncModal] = useState(false);

  const [showComputeWorkerModal, setShowComputeWorkerModal] = useState(false);
  const [showConnectorsModal, setShowConnectorsModal] = useState(false);




  const handleQualifyMarketingLead = async (leadData: { name: string; company: string; email: string; phone?: string; dealValue?: number }) => {
    const assignedAcc = randomRef('ACC');
    await db.contacts.add({
      accountNumber: assignedAcc,
      name: leadData.name,
      company: leadData.company,
      email: leadData.email,
      phone: leadData.phone || '',
      crn: '',
      accountManager: currentProfile?.name || 'Sales Desk',
      billingAddress: '',
      shippingAddress: '',
      stage: 'Lead',
      dealValue: leadData.dealValue || 3500,
      synced: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    } as any);
  };
  // Pipeline label customisation (IT/MD)
  const [stageOverrides, setStageOverrides] = useState<StageOverrides>({});
  const [showStageConfig, setShowStageConfig] = useState(false);
  useEffect(() => { loadStageOverrides().then(setStageOverrides); }, []);

  // Department tool-access customisation (IT/MD)
  const [deptExtraTabs, setDeptExtraTabs] = useState<DepartmentExtraTabs>({});
  const [showDeptTools, setShowDeptTools] = useState(false);
  useEffect(() => { loadDepartmentExtraTabs().then(setDeptExtraTabs); }, []);

  // Sales Order Generator State
  const [salesOrderContact, setSalesOrderContact] = useState<any | null>(null);
  const [soItems, setSoItems] = useState<{ itemId: string; name: string; quantity: number; unitPrice: number; location: string }[]>([
    { itemId: '', name: '', quantity: 1, unitPrice: 0, location: '' }
  ]);
  const [soPaymentRoute, setSoPaymentRoute] = useState<'Invoice Terms' | 'Immediate Card'>('Invoice Terms');

  // Create Sales Order & Reserve Inventory Lines
  const handleCreateSalesOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!salesOrderContact) return;

    const totalVal = soItems.reduce((s, i) => s + (i.quantity * i.unitPrice), 0);

    // Credit holds: orders on account are blocked for customers on hold or over
    // their limit. Paying by card up front is always allowed.
    if (soPaymentRoute === 'Invoice Terms') {
      const [allInvoices, invSettings] = await Promise.all([db.invoices.toArray(), loadInvoiceSettings()]);
      const check = canTakeOrder(salesOrderContact, allInvoices, invSettings.credit, new Date().toISOString().slice(0, 10), totalVal * 1.2);
      if (!check.ok) {
        alert(`${salesOrderContact.company || salesOrderContact.name} is on credit hold, so this order can't go on account:\n\n• ${check.reasons.join('\n• ')}\n\nTake payment by card, or ask Finance to release the hold in Credit Control.`);
        return;
      }
    }
    const left = await stepsLeft(salesOrderContact.id!, 'Sales');
    if (left.length && !confirm(`These sales steps aren't done for ${salesOrderContact.company || salesOrderContact.name}:\n\n• ${left.map(s => stepLabel(s.step)).join('\n• ')}\n\nRaise the order anyway? It will be noted in the audit log.`)) return;
    const orderNum = randomRef('ORD');

    // Reserve stock through the stock engine: what's available is reserved,
    // anything short goes on back order and fills when goods arrive.
    let shortfalls: { name: string; short: number }[] = [];
    try {
      const plan = await reserveForOrder(orderNum, soItems.filter(si => si.quantity > 0).map((si, idx) => ({ id: `line-${idx + 1}`, sku: si.itemId || undefined, name: si.name, quantity: si.quantity, location: si.location })), senderName);
      shortfalls = plan.shortfalls;
      await addRecord('dispatchOrders', {
        id: `DSP-${Date.now()}`,
        orderNumber: orderNum,
        customer: salesOrderContact.company || salesOrderContact.name,
        contactId: salesOrderContact.id,
        destination: salesOrderContact.shippingAddress || salesOrderContact.billingAddress || '',
        carrier: '',
        trackingCode: '',
        status: 'Ready for Picking',
        paymentRoute: soPaymentRoute,
        lineValues: soItems.map(si => ({ name: si.name, quantity: si.quantity, unitPrice: si.unitPrice })),
        items: plan.lines.map(l => ({ ...l, location: l.location || '' })),
      });
    } catch (err) {
      alert(`The order couldn't be saved: ${err instanceof Error ? err.message : err}`);
      return;
    }

    // Move Contact to Active Sales / Closed Deals stage
    try {
      await moveCustomer(salesOrderContact.id!, 'Sales', senderName, `Order ${orderNum}`);
      setContacts(prev => prev.map(c => c.id === salesOrderContact.id ? { ...c, stage: 'Sales' } : c));
    } catch (err) {
      console.warn('Could not update contact stage in db', err);
    }

    try {
      await db.newsFeed.add({
        title: `SALES ORDER RAISED: ${orderNum} for ${salesOrderContact.company || salesOrderContact.name}`,
        content: `Sales team generated Sales Order ${orderNum} (£${totalVal.toFixed(2)}). Stock moved to 'Reserved' status and dispatched to Operations for picking. Payment method: ${soPaymentRoute}.`,
        category: 'Sales Order',
        department: 'Sales',
        actor: senderName || 'Someone',
        badgeColor: 'border-sky-500/30 text-sky-300 bg-sky-500/10',
        createdAt: new Date().toISOString()
      });
    } catch (err) {
      console.warn(err);
    }

    setSalesOrderContact(null);
    setSoItems([{ itemId: '', name: '', quantity: 1, unitPrice: 0, location: '' }]);
    alert(shortfalls.length
      ? `Sales order ${orderNum} saved. Not enough stock for:\n\n${shortfalls.map(s => `• ${s.name}: ${s.short} on back order`).join('\n')}\n\nThose lines will be reserved automatically when goods arrive. The rest is reserved and with Operations for picking.`
      : `Sales order ${orderNum} saved. Stock is reserved and the order is with Operations for picking.`);
  };
  // Who signed in. Nothing but the splash page shows until this has a role.
  const [identity, setIdentityState] = useState<Identity | null>(null);
  const [identityPending, setIdentityPending] = useState(true);
  const [signInError, setSignInError] = useState<string | null>(null);
  const setIdentity = useCallback((next: Identity | null) => {
    setIdentityState(next);
    saveIdentity(next);
  }, []);
  const startedDeptRef = useRef(false);
  // Staff start in their own department; nobody gets MD by default.
  const [department, setDepartment] = useState<DepartmentRole>('Sales');
  const [token, setToken] = useState<string | null>(null);
  const [folderId, setFolderId] = useState<string>('');
  const [workspaceConfig, setWorkspaceConfig] = useState<UserWorkspaceConfig | null>(null);
  const [showDriveDetails, setShowDriveDetails] = useState<boolean>(false);

  const [contacts, setContacts] = useState<Contact[]>([]);
  const [tasks, setTasks] = useState<ProjectTask[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditRecord[]>([]);
  const [currentProfile, setCurrentProfile] = useState<EmployeeProfile | null>(null);
  const [orgStructure, setOrgStructure] = useState<OrgStructureType>('Hierarchical');
  const [showEmail, setShowEmail] = useState<boolean>(false);
  const [roster, setRoster] = useState<EmployeeProfile[]>([]);

  const [isSyncing, setIsSyncing] = useState(false);
  const [isOnline, setIsOnline] = useState(true);
  const [lastSyncedSheetId, setLastSyncedSheetId] = useState<string | null>(null);
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const [viewModeWanted, setViewMode] = useState<ViewTabType>('kanban');
  const [viewChoice, setViewChoice] = useState(loadViewChoice);
  /** False until the staff list has loaded, which decides whether this person works alone. */
  const [rosterReady, setRosterReady] = useState(false);
  useEffect(() => { const t = setTimeout(() => setRosterReady(true), 4000); return () => clearTimeout(t); }, []);
  const [quoteFor, setQuoteFor] = useState<number | null>(null);
  const [callToOpen, setCallToOpen] = useState<string | null>(null);
  // What was said on calls is deleted when its time's up, whether or not anyone opens that screen.
  useEffect(() => { const tidy = () => { tidyCalls().catch((e) => console.warn('Old calls not tidied:', e)); }; const first = setTimeout(tidy, 5_000), again = setInterval(tidy, 6 * 3_600_000); return () => { clearTimeout(first); clearInterval(again); }; }, []);
  const [quoteToBook, setQuoteToBook] = useState<string | null>(null);
  const [financeTab, setFinanceTab] = useState<MoneyScreen | undefined>();

  const [isCommandOpen, setIsCommandOpen] = useState(false);
  const [isHealthOpen, setIsHealthOpen] = useState(false);
  const [isStockHUDOpen, setIsStockHUDOpen] = useState(false);
  const [selectedAuditContact, setSelectedAuditContact] = useState<any | null>(null);
  const [isAuditDrawerOpen, setIsAuditDrawerOpen] = useState(false);
  const [selectedDealForDrawer, setSelectedDealForDrawer] = useState<Contact | null>(null);

  const [senderName, setSenderName] = useState<string>('Managing Director');
  // Signing in (or switching account) names you after your account, unless you've set a name yourself.
  useEffect(() => {
    if (identity?.name?.trim() && !localStorage.getItem('biscuit_crm_sender_name')) setSenderName(identity.name.trim());
  }, [identity?.name]);
  const [supervisorEmail, setSupervisorEmail] = useState<string>('');

  const [regressingContact, setRegressingContact] = useState<Contact | null>(null);
  const [regressionReasonCategory, setRegressionReasonCategory] = useState<string>('Client Requested Timeline Postponement');
  const [regressionNotes, setRegressionNotes] = useState<string>('');
  const [isRegressing, setIsRegressing] = useState(false);
  const [postRegressionDraft, setPostRegressionDraft] = useState<{
    subject: string;
    body: string;
    recipient: string;
  } | null>(null);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [isSearching, setIsSearching] = useState(false);

  const [isTaskModalOpen, setIsTaskModalOpen] = useState(false);
  const [newTask, setNewTask] = useState({
    title: '',
    companyName: '',
    startDate: new Date().toISOString().slice(0, 10),
    endDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
    progress: 25,
  });

  const [customerIssue, setCustomerIssue] = useState<{ problems: string[]; matches: { customer: Contact; why: string }[] } | null>(null);
  const addAnyway = useRef(false);
  const [newContact, setNewContact] = useState({
    accountNumber: '',
    name: '',
    company: '',
    crn: '',
    email: '',
    phone: '',
    accountManager: '',
    billingAddress: '',
    shippingAddress: '',
    stage: 'Prospect' as StageType,
    dealValue: 0,
    leadSource: '',
    marketingConsent: 'unknown' as 'opted_in' | 'unknown',
  });
  // Live stock list (stock engine), for sales order lines.
  const [stockItems, setStockItems] = useState<InventoryItem[]>([]);
  const [hasTill, setHasTill] = useState(false);
  useEffect(() => {
    const shop = liveQuery(loadStructure).subscribe({ next: (s) => setHasTill(!!s.till), error: () => {} });
    const sub = liveQuery(() => db.inventory.toArray()).subscribe({ next: setStockItems, error: () => {} });
    return () => { sub.unsubscribe(); shop.unsubscribe(); };
  }, []);
  // Campaign codes, offered as lead sources when adding a contact.
  const [campaignCodes, setCampaignCodes] = useState<{ id: string; code: string }[]>([]);

  const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
  const syncTimeoutRef = useRef<NodeJS.Timeout | null>(null);


  // Team sync (off until switched on in Sync settings) and other background
  // writers announce contact changes so the screen reloads them.
  useEffect(() => {
    startTeamSync();
    const reload = () => { loadData(); };
    window.addEventListener('biscuit-contacts-changed', reload);
    return () => window.removeEventListener('biscuit-contacts-changed', reload);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadData = async () => {
    const rawContacts = await db.contacts.toArray();
    
    const contactList: Contact[] = [];
    for (const c of rawContacts) {
      if (!c.accountNumber && c.id) {
        const generatedAcc = `ACC-${10000 + c.id}`;
        await db.contacts.update(c.id, { accountNumber: generatedAcc });
        c.accountNumber = generatedAcc;
      }
      contactList.push(c);
    }

    const taskList = await db.projects.toArray();
    const storedAudits = await db.auditLogs.toArray();
    const roster = await db.employees.toArray();

    setContacts(contactList);
    setTasks(taskList);
    setRoster(roster);
    const orgSetting = await db.settings.get('biscuit_org_structure');
    if (orgSetting?.value) setOrgStructure(orgSetting.value as OrgStructureType);
    setAuditLogs(storedAudits);

    // Your own roster entry, made from your sign-in if you're new. Never someone else's.
    const activeUser = await ensureSelfProfile(senderName, contactList.filter(c => c.stage === 'Customer Service').length).catch(() => null);
    if (activeUser) {
      setCurrentProfile(activeUser);
      if (!roster.some(r => r.id === activeUser.id)) setRoster([...roster, activeUser]);
    }
    setRosterReady(true);

    // The department comes from who signed in. An MD can also look at another
    // department's screens, so their last choice is kept.
    const who = loadIdentity();
    const savedDept = localStorage.getItem('biscuit_crm_user_department') as DepartmentRole;
    const startDept = who?.role === 'MD' && savedDept && DEPARTMENT_CONFIG[savedDept] ? savedDept : who?.role;
    // Only on the first load: later reloads (after any save) must not move people off their screen.
    if (!startedDeptRef.current && startDept && DEPARTMENT_CONFIG[startDept]) {
      startedDeptRef.current = true;
      setDepartment(startDept);
      setViewMode(DEPARTMENT_CONFIG[startDept].defaultTab);
    }

    // Your name comes from your sign-in unless you've changed it yourself.
    const savedSender = localStorage.getItem('biscuit_crm_sender_name');
    if (savedSender) setSenderName(savedSender);
    else if (who?.name?.trim()) setSenderName(who.name.trim());

    const savedSupervisor = localStorage.getItem('biscuit_crm_supervisor_email');
    if (savedSupervisor) setSupervisorEmail(savedSupervisor);

    const cachedFolder = localStorage.getItem('biscuit_crm_drive_folder_id');
    const cachedEmail = localStorage.getItem('biscuit_crm_user_email');
    const cachedDomain = localStorage.getItem('biscuit_crm_user_domain');
    const cachedIsPersonal = localStorage.getItem('biscuit_crm_is_personal') === 'true';

    if (cachedFolder) {
      setFolderId(cachedFolder);
      if (cachedEmail) {
        setWorkspaceConfig({
          userEmail: cachedEmail,
          userName: savedSender || cachedEmail.split('@')[0],
          domain: cachedDomain || '',
          isPersonalAccount: cachedIsPersonal,
          driveFolderId: cachedFolder,
        });
      }
    }
  };

  // Workspace set-up runs once per page, the first time a Google token is available.
  const provisionedRef = useRef(false);
  const onGoogleConnected = useCallback(async (accessToken: string) => {
    if (provisionedRef.current) return;
    provisionedRef.current = true;
    try {
      const ws = await resolveUserWorkspace(accessToken);
      setWorkspaceConfig(ws);
      setFolderId(ws.driveFolderId);
      setSenderName(ws.userName);

      localStorage.setItem('biscuit_crm_drive_folder_id', ws.driveFolderId);
      localStorage.setItem('biscuit_crm_user_email', ws.userEmail);
      localStorage.setItem('biscuit_crm_user_domain', ws.domain);
      localStorage.setItem('biscuit_crm_is_personal', String(ws.isPersonalAccount));
      localStorage.setItem('biscuit_crm_sender_name', ws.userName);

      const prev = loadIdentity();
      // Someone signed in with Microsoft who also connects Google Drive stays who they are.
      // Someone signed in another way (Microsoft, or no account) who connects Google Drive stays who they are.
      const next = prev && prev.provider !== 'google' ? prev : googleIdentity(ws.userEmail, ws.userName, ws.accountId);
      // Keep a role the person already chose with this same account.
      if (!next.role && prev?.provider === 'google' && prev.email === next.email && prev.role) {
        next.role = prev.role;
        next.roleSource = prev.roleSource;
      }
      setIdentity(next);
      if (next.role) {
        setDepartment(next.role);
        localStorage.setItem('biscuit_crm_user_department', next.role);
        setViewMode(DEPARTMENT_CONFIG[next.role].defaultTab);
      }
      // A new or cleared browser: offer the backup before anything is written over it.
      findCloudBackup(googleDriveTarget(accessToken, ws.driveFolderId)).catch(() => {});
    } catch (wsErr) {
      console.warn('Workspace provisioning fallback:', wsErr);
      provisionedRef.current = false;
      setSignInError('Signed in with Google, but Biscuit could not set up your workspace. Try again.');
    } finally {
      setIdentityPending(false);
    }
  }, [setIdentity]);

  // Google access token from the server (the refresh token stays in an HttpOnly
  // cookie). Interactive calls send the browser to Google sign-in if needed.
  const authenticateToken = useCallback(async (interactive = true): Promise<string> => {
    const s = await ensureGoogleSession();
    if (s) {
      if (s.accessToken !== token) setToken(s.accessToken);
      await onGoogleConnected(s.accessToken);
      return s.accessToken;
    }
    if (interactive) {
      connectGoogle();
      throw new GoogleSignInRedirect();
    }
    throw new Error('Google is not connected.');
  }, [token, onGoogleConnected]);

  // Payment reminders go out by themselves (when turned on) while someone in
  // Finance or the MD has Biscuit open.
  useEffect(() => {
    if (identity?.role !== 'MD' && identity?.role !== 'Finance') return;
    const run = () => sendDueReminders().then(r => { if (r.sent) console.info(`Sent ${r.sent} payment reminder(s).`); }).catch(() => {});
    const first = setTimeout(run, 15_000);
    const hourly = setInterval(run, 60 * 60 * 1000);
    return () => { clearTimeout(first); clearInterval(hourly); };
  }, [identity?.role]);

  const leadScores = useLeadScores(contacts);

  // Automations switched on here (Marketing → Automations). Nothing runs until someone does.
  useEffect(() => (identity ? startAutomations() : undefined), [!!identity]);
  useEffect(() => (identity ? startSubs() : undefined), [!!identity]);
  // Saved cards, for people who can take payments, on a computer with Stripe connected.
  useEffect(() => (identity && (department === 'MD' || department === 'Finance') ? startCharging(() => loadData()) : undefined), [!!identity, department]); // eslint-disable-line react-hooks/exhaustive-deps
  // The same for boards (Boards → Automations), as whoever's signed in.
  useEffect(() => (identity && currentProfile?.id != null ? startBoardRules(currentProfile) : undefined), [!!identity, currentProfile?.id, currentProfile?.tier, currentProfile?.department]);

  // Messages to other apps (Marketing → Automations → Tell other apps). Nothing is sent until someone switches one on.
  useEffect(() => (identity ? startWebhooks() : undefined), [!!identity]);
  useEffect(() => (identity ? startChatServices() : undefined), [!!identity]);

  // Enquiries from website forms (Marketing → Website forms). Nothing is fetched without a relay and a form.
  useEffect(() => (identity ? startCollecting() : undefined), [!!identity]);

  // Customers' own pages (Customer Services → Customer portal). Nothing is sent without a portal connected.
  useEffect(() => (identity ? startPortal() : undefined), [!!identity]);

  const handleChooseRole = (role: DepartmentRole) => {
    if (!identity) return;
    setIdentity({ ...identity, role, roleSource: 'chosen' });
    setDepartment(role);
    localStorage.setItem('biscuit_crm_user_department', role);
    setViewMode(DEPARTMENT_CONFIG[role].defaultTab);
  };

  const handleSignOut = async () => {
    setIdentity(null);
    localStorage.removeItem('biscuit_crm_user_department');
    await Promise.all([disconnectGoogle(), disconnectMicrosoft()]).catch(() => {});
    // Then everything else tied to the person: the HMRC connection and the Stripe key.
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    // Start again from nothing: no records left in this page's memory.
    window.location.replace('/');
  };

  const handleDisconnectGoogle = () => {
    disconnectGoogle();
    provisionedRef.current = false;
    setToken(null);
  };

  const handleSyncToSheets = useCallback(async (silent = false) => {
    if (isSyncing || !navigator.onLine) return;
    setIsSyncing(true);
    try {
      const activeToken = await authenticateToken(!silent);
      let targetFolder = folderId || localStorage.getItem('biscuit_crm_drive_folder_id') || '';

      if (!targetFolder) {
        const ws = await resolveUserWorkspace(activeToken);
        targetFolder = ws.driveFolderId;
        setFolderId(targetFolder);
        setWorkspaceConfig(ws);
      }

      const res = await syncOutboxToGoogleSheets(activeToken, targetFolder);
      if (res.sheetId) setLastSyncedSheetId(res.sheetId);
      await loadData();
      // Full verified backup to Drive, at most every ten minutes. Never blocks sync.
      maybeAutoBackup(activeToken, targetFolder).then((verified) => {
        if (verified) window.dispatchEvent(new CustomEvent('biscuit:backup-verified'));
      });
    } catch (err: any) {
      console.warn('Background sync deferred:', err);
      if (!silent && !(err instanceof GoogleSignInRedirect)) alert(`Sync failed: ${err.message || err}`);
    } finally {
      setIsSyncing(false);
    }
  }, [isSyncing, folderId, authenticateToken]);

  const triggerDebouncedSync = useCallback(() => {
    if (syncTimeoutRef.current) clearTimeout(syncTimeoutRef.current);
    syncTimeoutRef.current = setTimeout(() => {
      handleSyncToSheets(true);
    }, 2500);
  }, [handleSyncToSheets]);

  // Result of Microsoft sign-in, passed back by /api/auth/microsoft/callback.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const googleResult = params.get('google');
    if (googleResult) {
      const googleMessages: Record<string, string> = {
        cancelled: 'Google sign-in was cancelled.',
        invalid_state: 'Google sign-in could not be verified. Please try again.',
        not_configured: 'Google sign-in is not set up on this server yet.',
        error: 'Google sign-in failed. Please try again.',
      };
      if (googleResult === 'connected') localStorage.setItem(GOOGLE_CONNECTED_FLAG, '1');
      params.delete('google');
      const q = params.toString();
      window.history.replaceState(null, '', window.location.pathname + (q ? `?${q}` : ''));
      if (googleResult !== 'connected') setTimeout(() => alert(googleMessages[googleResult] || googleMessages.error), 0);
    }
    // HMRC sign-in result: open Finance on the Tax & HMRC tab, where the
    // HMRC panel reads and shows the result.
    const hmrcResult = params.get('hmrc');
    if (hmrcResult) {
      try { sessionStorage.setItem('biscuit_hmrc_result', hmrcResult); } catch {}
      params.delete('hmrc');
      const q = params.toString();
      window.history.replaceState(null, '', window.location.pathname + (q ? `?${q}` : ''));
      setViewMode('finance');
    }
    const result = params.get('microsoft');
    if (!result) return;
    const messages: Record<string, string> = {
      connected: 'Microsoft 365 is connected. OneDrive backups will now run every ten minutes.',
      org_approved: 'Biscuit is now approved for your whole organisation. Colleagues can sign in without asking an admin.',
      cancelled: 'Microsoft sign-in was cancelled.',
      invalid_state: 'Microsoft sign-in could not be verified. Please try again.',
      not_configured: 'Microsoft sign-in is not set up on this server yet.',
      error: 'Microsoft sign-in failed. Please try again.',
    };
    if (result === 'connected') localStorage.setItem('biscuit_ms_connected', '1');
    params.delete('microsoft');
    const query = params.toString();
    window.history.replaceState(null, '', window.location.pathname + (query ? `?${query}` : ''));
    setTimeout(() => alert(messages[result] || messages.error), 0);
  }, []);

  // Start-up checks. These must stay after the effect above, which sets the
  // connected flags when the browser has just come back from signing in.
  useEffect(() => {
    purgeLegacyGoogleTokens();
    if (localStorage.getItem(GOOGLE_CONNECTED_FLAG) === '1' || localStorage.getItem('biscuit_crm_drive_folder_id')) {
      authenticateToken(false).catch(() => {
        // Show the sign-in buttons again, unless a Microsoft sign-in is still being checked.
        const checkingMicrosoft = localStorage.getItem('biscuit_ms_connected') === '1' && loadIdentity()?.provider !== 'google';
        if (!checkingMicrosoft) setIdentityPending(false);
      });
    }
  }, [authenticateToken]);

  // Signing in: restore who it was, then confirm the cloud session still works.
  // Microsoft also says who signed in and their job title.
  useEffect(() => {
    let cancelled = false;
    const saved = loadIdentity();
    const googleFlag = localStorage.getItem(GOOGLE_CONNECTED_FLAG) === '1' || !!localStorage.getItem('biscuit_crm_drive_folder_id');
    const msFlag = localStorage.getItem('biscuit_ms_connected') === '1' || new URLSearchParams(window.location.search).get('microsoft') === 'connected';
    if (saved) setIdentityState(saved);
    if (msFlag && (!saved || saved.provider === 'microsoft')) {
      (async () => {
        try {
          const accessToken = await getMicrosoftAccessToken();
          if (!accessToken) throw new Error('Microsoft is not connected.');
          const next = await fetchMicrosoftIdentity(accessToken);
          if (!next.role && saved?.provider === 'microsoft' && saved.email === next.email && saved.role) {
            next.role = saved.role;
            next.roleSource = saved.roleSource;
          }
          if (cancelled) return;
          setIdentity(next);
          // Use their own name, as Google sign-in does, unless they've already set one.
          if (!localStorage.getItem('biscuit_crm_sender_name') && next.name) handleUpdateSenderName(next.name);
          if (next.role) {
            const keep = next.role === 'MD' ? (localStorage.getItem('biscuit_crm_user_department') as DepartmentRole) : null;
            const dept = keep && DEPARTMENT_CONFIG[keep] ? keep : next.role;
            setDepartment(dept);
            setViewMode(DEPARTMENT_CONFIG[dept].defaultTab);
          }
        } catch (err) {
          console.warn('Microsoft identity:', err);
          if (!cancelled && !saved) setSignInError('Microsoft sign-in did not finish. Try again.');
        } finally {
          if (!cancelled) setIdentityPending(false);
        }
      })();
    } else if (!googleFlag) {
      setIdentityPending(false);
    }
    return () => { cancelled = true; };
  }, [setIdentity]);

  // Business data that used to live in localStorage is loaded from IndexedDB
  // (and moved there on first run) before any screen reads it.
  const [localDocsReady, setLocalDocsReady] = useState(false);
  useEffect(() => {
    hydrateLocalDocs()
      // Then move the old JSON blocks into their own tables (once, verified).
      .then(() => migrateLegacyRecords())
      .then((r) => { if (r.problems.length) console.warn('Record move:', r.problems); })
      .then(() => migrateLegacyStock())
      .catch((err) => console.error('Loading local business data failed:', err))
      .finally(() => setLocalDocsReady(true));
  }, []);

  useEffect(() => {
    loadData();

    setIsOnline(navigator.onLine);
    const handleOnline = () => {
      setIsOnline(true);
      handleSyncToSheets(true);
    };
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsCommandOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('keydown', handleKeyDown);
      if (syncTimeoutRef.current) clearTimeout(syncTimeoutRef.current);
    };
  }, [handleSyncToSheets]);

  // Your own roster entry decides what you can manage, so load it as soon as it's known who you are.
  useEffect(() => {
    if (identity?.role) loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identity?.email, identity?.role, senderName]);

  // Any XP award (training, a manager's award, an invoice paid) refreshes your header.
  useEffect(() => {
    const onXp = async () => {
      if (currentProfile?.id == null) return;
      const fresh = await db.employees.get(currentProfile.id);
      if (fresh) setCurrentProfile(fresh);
    };
    window.addEventListener('biscuit:xp', onXp);
    return () => window.removeEventListener('biscuit:xp', onXp);
  }, [currentProfile?.id]);

  // XP only for real work (progression.ts). Each item pays once, keyed by what was done.
  const recordMyWork = async (source: WorkSource, itemKey: string, what: string) => {
    if (currentProfile?.id == null) return;
    const r = await recordWork(currentProfile.id, source, itemKey, what).catch((e) => { console.warn('XP not recorded:', e); return null; });
    if (r) {
      const fresh = await db.employees.get(currentProfile.id);
      if (fresh) setCurrentProfile(fresh);
    }
  };


  

  const handleSelectDepartment = (dept: DepartmentRole) => {
    setDepartment(dept);
    const targetConf = DEPARTMENT_CONFIG[dept === 'Operations & Dispatch' as any ? 'Operations' : dept];
    if (targetConf) setViewMode(targetConf.defaultTab);
    localStorage.setItem('biscuit_crm_user_department', dept);
    setViewMode(DEPARTMENT_CONFIG[dept].defaultTab);
  };

  const isMD = department === 'MD';
  const simple = isMD && startsSimple({ role: identity?.role, personal: identity?.personal, staff: roster.filter((p) => p.status !== 'Dormant').length, choice: viewChoice });
  const viewMode = screenFor(viewModeWanted, simple) as ViewTabType;
  const chooseView = (c: 'simple' | 'full') => { saveViewChoice(c); setViewChoice(c); window.scrollTo(0, 0); };

  /** What to do with the next customer added, when another screen asked for one. */
  const afterAddRef = useRef<((id: number) => void) | null>(null);
  const [newInvoice, setNewInvoice] = useState<{ for?: number } | null>(null);
  const [ticketsAsked, setTicketsAsked] = useState(0);
  /** A message to go straight to, from a search or a pop-up. */
  const [firstMessage, setFirstMessage] = useState<{ room: string; id: string } | null>(null);
  const [firstDashboard, setFirstDashboard] = useState<string | null>(null);
  const screenRef = useRef<HTMLDivElement>(null);
  /** Opens a screen from the checklist, and brings it into view: it starts below the fold. */
  const goTo = (view: ViewTabType) => {
    setViewMode(view);
    setTimeout(() => screenRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };
  /** Where a point in "What needs your attention" leads, if this person has that screen. */
  const goToArea = (a: Area): (() => void) | undefined => {
    const has = (t: ViewTabType) => isMD || !!allowedTabs?.includes(t);
    const to: ViewTabType | null = a === 'invoices' ? (simple ? 'invoices' : has('finance') ? 'finance' : null) : a === 'bank' ? (simple ? 'money' : has('finance') ? 'finance' : null)
      : a === 'quotes' ? (has('quotes') ? 'quotes' : null) : a === 'jobs' ? (has('jobs') ? 'jobs' : null) : a === 'stock' ? (has('procurement') ? 'procurement' : null)
      : a === 'tickets' ? (has('customer-services') ? 'customer-services' : null) : a === 'documents' ? 'documents' : a === 'team' ? (canAccessManagerHub(currentProfile) ? 'management' : null) : 'boards';
    return to ? () => goTo(to) : undefined;
  };
  const handleSetupStep = (what: 'customer' | 'invoice' | 'quotes' | 'import' | 'roster') => {
    if (what === 'customer') return handleOpenAddModal('Lead');
    if (what === 'invoice') setNewInvoice({});
    goTo(what === 'invoice' ? (simple ? 'invoices' : 'finance') : what);
  };

  const handleOpenAddModal = (presetStage?: StageType, then?: (id: number) => void) => {
    afterAddRef.current = then || null;
    setCustomerIssue(null);
    let defaultStage: StageType = 'Prospect';
    if (presetStage) {
      defaultStage = presetStage;
    } else if (department === 'Sales') {
      defaultStage = 'Prospect';
    } else if (department === 'Marketing') {
      defaultStage = 'Lead';
    } else if (department === 'Operations' || department === 'Procurement') {
      defaultStage = 'Customer Service';
    } else {
      defaultStage = 'Lead';
    }

    setNewContact({
      accountNumber: randomRef('ACC'),
      name: '',
      company: '',
      crn: '',
      email: '',
      phone: '',
      accountManager: senderName,
      billingAddress: '',
      shippingAddress: '',
      stage: defaultStage,
      dealValue: 0,
      leadSource: '',
      marketingConsent: 'unknown',
    });
    db.campaigns.toArray().then(list => setCampaignCodes(list.filter(c => c.code).map(c => ({ id: c.id, code: c.code })))).catch(() => {});
    setSearchResults([]);
    setSearchQuery('');
    setIsModalOpen(true);
  };

  const handleUpdateSenderName = (name: string) => {
    setSenderName(name);
    localStorage.setItem('biscuit_crm_sender_name', name);
  };

  const searchCompaniesHouse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    setIsSearching(true);
    try {
      const res = await fetch(`/api/companies-house?q=${encodeURIComponent(searchQuery)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setSearchResults(data.items || []);
    } catch (err: any) {
      alert(err?.message || 'Companies House lookup failed.');
    } finally {
      setIsSearching(false);
    }
  };

    const selectCompany = (item: any) => {
    setNewContact(prev => ({
      ...prev,
      company: item.title,
      crn: item.company_number,
      billingAddress: item.address_snippet || '',
    
    }));
    setSearchResults([]);
  };

  const advanceStage = async (contact: Contact) => {
    const currentIndex = PIPELINE_STAGES.findIndex(s => s.key === boardStage(contact.stage));
    if (currentIndex >= PIPELINE_STAGES.length - 1) return;
    await moveTo(contact, PIPELINE_STAGES[currentIndex + 1].key);
  };

  /** If sales steps are still to do, they aren't moved and their record opens to show what's left. */
  const moveTo = async (contact: Contact, nextStage: Contact['stage']) => {
    const { moved } = await moveCustomer(contact.id!, nextStage, senderName);
    if (!moved) {
      setSelectedDealForDrawer(contact);
      return;
    }
    const now = new Date().toISOString();

    if (nextStage === 'Customer Service') {
      const who = contact.company || contact.name;
      await postWin(`Deal won: ${who}`, `${senderName} won ${who}${contact.accountNumber ? ` [${contact.accountNumber}]` : ''}.`, senderName, 'Company-Wide', currentProfile?.id, String(contact.syncId || contact.id));
      await recordMyWork('deal_won', String(contact.syncId || contact.id), who);
    }

    // Local audit trail too (achievements and history read it), not only Drive.
    db.auditLogs.add({
      timestamp: now,
      actor: senderName,
      action: 'UPDATE_STAGE',
      entityId: `Contact_${contact.id}`,
      details: `Advanced stage to "${nextStage}" for ${contact.name} [${contact.accountNumber}]`,
    }).catch(console.warn);

    authenticateToken(false).then(async (t) => {
      const activeFolder = folderId || localStorage.getItem('biscuit_crm_drive_folder_id');
      if (activeFolder) {
        await logAuditEvent(t, activeFolder, {
          timestamp: now,
          actor: senderName,
          action: 'UPDATE_STAGE',
          entityId: `Contact_${contact.id}`,
          details: `Advanced stage to "${nextStage}" for ${contact.name} [${contact.accountNumber}]`,
        });
      }
    }).catch(console.warn);

    await loadData();
    triggerDebouncedSync();
  };

  const initiateStageRegression = (contact: Contact) => {
    setRegressingContact(contact);
    setRegressionReasonCategory('Client Requested Timeline Postponement');
    setRegressionNotes('');
    setPostRegressionDraft(null);
  };

  const handleConfirmRegression = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!regressingContact || !regressingContact.id) return;
    setIsRegressing(true);

    try {
      const currentIndex = PIPELINE_STAGES.findIndex(s => s.key === boardStage(regressingContact.stage));
      if (currentIndex <= 0) return;

      const previousStage = PIPELINE_STAGES[currentIndex - 1].key;
      const now = new Date().toISOString();
      const dateStr = now.slice(0, 10);

      const regressionEntry = `\n[DEAL REGRESSION ${dateStr}]: Reverted from ${regressingContact.stage} back to ${previousStage} by ${senderName}.\nReason: ${regressionReasonCategory}\nExplanation: ${regressionNotes}`;
      const updatedInternalNotes = `${regressingContact.internalNotes || ''}${regressionEntry}`;

      await db.contacts.update(regressingContact.id, {
        stage: previousStage,
        internalNotes: updatedInternalNotes,
        synced: false,
        updatedAt: now,
      });

      await db.outbox.add({
        type: 'UPDATE',
        table: 'contacts',
        payload: {
          id: regressingContact.id,
          stage: previousStage,
          internalNotes: updatedInternalNotes,
          updatedAt: now,
        },
        timestamp: Date.now(),
      });

      setPostRegressionDraft({
        subject: `[URGENT DEAL REGRESSION] ${regressingContact.name} [Ref: ${regressingContact.accountNumber}]`,
        body: `DEAL REGRESSION NOTIFICATION\n\nAccount: ${regressingContact.accountNumber}\nName: ${regressingContact.name}\nPrevious: ${regressingContact.stage}\nReverted To: ${previousStage}\nReason: ${regressionReasonCategory}\nNotes: ${regressionNotes}`,
        recipient: supervisorEmail || senderName,
      });

      await loadData();
      triggerDebouncedSync();
    } finally {
      setIsRegressing(false);
    }
  };

  const handleDispatchRegressionAlert = () => {
    if (!postRegressionDraft) return;
    const recipient = encodeURIComponent(postRegressionDraft.recipient);
    const subject = encodeURIComponent(postRegressionDraft.subject);
    const body = encodeURIComponent(postRegressionDraft.body);
    window.open(`https://mail.google.com/mail/?view=cm&fs=1&to=${recipient}&su=${subject}&body=${body}`, '_blank');
    setRegressingContact(null);
    setPostRegressionDraft(null);
  };

  const handleCreateContact = async (e: React.FormEvent) => {
    e.preventDefault();
    const tidy = tidyCustomer(newContact as any);
    const problems = customerProblems(tidy);
    const matches = problems.length || addAnyway.current ? [] : sameCustomers(tidy, await db.contacts.toArray());
    addAnyway.current = false;
    if (problems.length || matches.length) return setCustomerIssue({ problems, matches });
    setCustomerIssue(null);

    const assignedAcc = newContact.accountNumber || randomRef('ACC');

    const camp = campaignCodes.find(c => c.code === newContact.leadSource);
    const now = new Date().toISOString();
    const newId = await db.contacts.add({
        ...tidy,
      createdAt: now,
      leadSource: newContact.leadSource || undefined,
      leadCampaignId: camp?.id,
      marketingConsent: newContact.marketingConsent,
      ...(newContact.marketingConsent === 'opted_in' ? { consentSource: 'Recorded when added', consentAt: now } : {}),
      accountNumber: assignedAcc,
      synced: false,
      updatedAt: new Date().toISOString(),
    });

    await db.outbox.add({
      type: 'INSERT',
      table: 'contacts',
      payload: {  accountNumber: assignedAcc },
      timestamp: Date.now(),
    });


    authenticateToken(false).then(t => {
      const activeFolder = folderId || localStorage.getItem('biscuit_crm_drive_folder_id');
      if (activeFolder) {
        logAuditEvent(t, activeFolder, {
          timestamp: new Date().toISOString(),
          actor: senderName,
          action: 'CREATE_CONTACT',
          entityId: `Contact_${newId}`,
          details: `Manual business intake: ${newContact.company || newContact.name} [Account No: ${assignedAcc}] into stage "${newContact.stage}"`,
        });
      }
    }).catch(console.warn);

    setIsModalOpen(false);
    await loadData();
    triggerDebouncedSync();
    afterAddRef.current?.(newId as number);
    afterAddRef.current = null;
  };

  // Resolve visible contacts scoped to active user clearance and org topology
  const scopedContacts = scopeContactsByOrg(contacts, currentProfile, roster, orgStructure);

    const currentPipelineStages: Array<{ key: string; label: string; desc: string; color: string }> =
      applyStageOverrides(PIPELINE_STAGES, stageOverrides);
  const isIT = department === 'IT';
  const isSales = department === 'Sales';
  const isMarketing = department === 'Marketing';
  const isOperations = department === 'Operations' || department === 'Procurement';
  
  const canAddBusiness = isMD || isSales || isMarketing || isOperations;
  const canViewDriveDetails = isMD || isIT;

  const allowedTabs = effectiveAllowedTabs(
    department,
    DEPARTMENT_CONFIG[department].allowedTabs,
    deptExtraTabs
  ) as ViewTabType[];
  const seesMoney = isMD || allowedTabs.includes('finance');
  const seesDashboards = seesMoney || canAccessManagerHub(currentProfile);
  const messagesButton = <MessagesButton on={viewMode === 'messages'} onOpen={(m) => openMessage(m)} />;
  const openMessage = (m?: Message) => { if (m) setFirstMessage({ room: m.room, id: m.id }); setFinanceTab(undefined); goTo('messages'); };
  /** The records messages can link to: only the kinds this person has a screen for. */
  const linkKinds: LinkKind[] = [
    'customer',
    ...(seesMoney ? (['invoice'] as const) : []), ...(isMD || allowedTabs.includes('quotes') ? (['quote'] as const) : []), ...(isMD || allowedTabs.includes('jobs') ? (['job'] as const) : []),
    ...(isMD || allowedTabs.includes('customer-services') ? (['ticket'] as const) : []), ...(isMD || allowedTabs.includes('procurement') ? (['purchase'] as const) : []),
  ];
  const openLinked = (kind: LinkKind, row: any) => {
    if (kind === 'customer') return setSelectedDealForDrawer(row);
    openRecord(kind, row.id);
    if (kind === 'ticket') setTicketsAsked((n) => n + 1);
    setFinanceTab(undefined);
    goTo(kind === 'invoice' ? (simple ? 'invoices' : 'finance') : kind === 'quote' ? 'quotes' : kind === 'job' ? 'jobs' : kind === 'ticket' ? 'customer-services' : 'procurement');
  };
  /** Prices and terms, so the same people as the money, and managers. */
  const seesContracts = seesDashboards;
  const CurrentDeptIcon = DEPARTMENT_CONFIG[department].icon;

  const businessName = isSample() ? 'Sample business' : localStorage.getItem('biscuit_crm_company_name') || '';
  const more = (label: string, view: ViewTabType, text?: string): MoreItem => ({ label, text, view, onPick: () => { setFinanceTab(undefined); goTo(view); } });
  const moreScreens: { title: string; items: MoreItem[] }[] = [
    { title: 'Selling', items: [
      ...(hasTill ? [more('Till', 'till', 'Sell over the counter, for cash or card')] : []),
      more('Jobs', 'jobs', 'Book work, photos, signatures and hours'),
      more('Calls', 'telephony', 'Dial, and log what was said'),
      { label: 'Biscuit Intelligence', text: 'How calls went, coaching, and deals at risk', view: 'intelligence', onPick: () => { setCallToOpen(null); goTo('intelligence'); } },
      more('Marketing and website forms', 'mailchimp', 'Emails, automations and enquiries from your website'),
      more('Quick actions', 'templates', 'Type / and a word to write it for you'),
      { label: 'Customer inbox', text: 'Enquiries, chats and tickets in one place', view: 'customer-services', onPick: () => { setTicketsAsked(0); goTo('customer-services'); } },
      { label: 'Customer problems', text: 'Tickets and complaints', view: 'customer-services', onPick: () => { setTicketsAsked((n) => n + 1); goTo('customer-services'); } },
      more('Projects', 'gantt', 'Milestones and dates'),
    ] },
    { title: 'Stock and suppliers', items: [
      more('Suppliers and purchase orders', 'procurement'),
      more('Orders to send out', 'operations', 'Pick, pack and dispatch'),
      more('Warehouse', 'warehouse', 'Scan, shelves, batches and expiry dates'),
      more('Making', 'making', 'Recipes, what’s being made and what to order'),
      { label: 'Stock levels', onPick: () => setIsStockHUDOpen(true) },
      more('Full accounts', 'finance', 'Ledger, bills, bank and VAT'),
    ] },
    { title: 'Your business', items: [
      ...(seesDashboards ? [more('Dashboards', 'dashboards', 'Sales, profit, stock and work side by side')] : []),
      more('Messages', 'messages', 'Talk to your team, about any customer, job or invoice'),
      more('Boards', 'boards', 'Vehicles, vacancies, sites: track anything'),
      ...(seesContracts ? [more('Contracts', 'contracts', 'Write, sign, and know before one renews')] : []),
      more('Forms', 'forms', 'Checks, requests and reports your team fills in'),
      more('Documents', 'documents', 'Insurance, certificates and forms, before they run out'),
      more('Import data', 'import', 'From a spreadsheet, Xero or QuickBooks'),
      ...(canAccessManagerHub(currentProfile) ? [more('Business set-up', 'management', 'Quote rules and kinds of order')] : []),
      more('Add your team', 'roster', 'When you take someone on'),
      more('Rota, leave, handbook and training', 'hub'),
      { label: 'Share with your team', text: 'Team sync', onPick: () => setShowSyncModal(true) },
      more('Scam check', 'scam-check', 'Not sure about an email or call?'),
      more('Help and support', 'it_helpdesk'),
      { label: 'Show everything', text: 'Every department’s screens. Come back any time.', onPick: () => chooseView('full') },
      { label: 'Sign out', onPick: handleSignOut },
    ] },
  ];

  const userTier = currentProfile?.tier || (isMD ? 'Director' : 'Staff');
  const userXP = currentProfile?.xp ?? 0;
  const prog = computeProgression(userTier, userXP);
  const progressPercent = Math.min(100, Math.max(0, ((userXP - prog.baseXP) / (prog.nextXP - prog.baseXP)) * 100));

  if (!identity?.role) {
    return (
      <SplashPage
        onGoogle={() => { setSignInError(null); connectGoogle(); }}
        onMicrosoft={() => { setSignInError(null); connectMicrosoft(); }}
        onLocal={(name, role, soleTrader) => { const who = localIdentity(name, role, soleTrader); setIdentity(who); setDepartment(who.role!); setViewMode(DEPARTMENT_CONFIG[who.role!].defaultTab); }}
        pending={identityPending && !identity}
        identity={identity}
        onChooseRole={handleChooseRole}
        onSignOut={handleSignOut}
        error={signInError}
      />
    );
  }

  if (!localDocsReady || !rosterReady) {
    return (
      <main className="max-w-[1540px] mx-auto px-6 py-8 text-sm text-slate-400">Loading your workspace...</main>
    );
  }

  return (
    <main className={simple ? 'simple max-w-6xl mx-auto px-4 pt-5 pb-28 md:px-6 md:py-8' : 'max-w-[1540px] mx-auto px-6 py-8'}>
      <SampleBanner onLeave={handleSignOut} />
      {simple ? (
        <>
          <SimpleNav view={viewMode === 'finance' && financeTab ? 'money' : viewMode} business={businessName} online={isOnline} onOpen={(v) => { setFinanceTab(undefined); setViewMode(v as ViewTabType); window.scrollTo(0, 0); }} more={moreScreens}>
            {/* Backups and restore. Mounted in both views, because it also makes the automatic ones. */}
            <AutoSnapshotEngine />
            {messagesButton}
          </SimpleNav>
          {!isSample() && <GettingStarted identity={identity} onOpen={handleSetupStep} />}
          <div ref={screenRef} className="scroll-mt-20" />
        </>
      ) : (<>
      {/* Top Header */}
      <header className="flex flex-wrap items-center justify-between border-b border-slate-800 pb-5 mb-5 gap-x-6 gap-y-3">
        <div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className="text-2xl font-extrabold tracking-tight whitespace-nowrap flex items-center gap-2">
              <BiscuitLogo /> Biscuit CRM
            </h1>
            <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap border ${DEPARTMENT_CONFIG[department].color}`}>
              <CurrentDeptIcon className="w-3.5 h-3.5" />
              {DEPARTMENT_CONFIG[department].label}
            </span>
            {!isMD && (
              <span className="inline-flex items-center gap-1 text-[10px] font-mono text-slate-400 bg-slate-900 border border-slate-800 px-2 py-0.5 rounded-sm">
                <Lock className="w-2.5 h-2.5 text-slate-500" /> Screen Locked
              </span>
            )}
          </div>
          {currentProfile?.email && <div className="flex items-center gap-1.5 text-xs text-slate-400">
            <span>{currentProfile.email}</span>
            <button 
              type="button"
              onClick={() => setShowEmail(!showEmail)} 
              title={showEmail ? "Hide account email" : "Show account email"}
              className="text-slate-500 hover:text-slate-300 transition-colors p-0.5 rounded-sm focus:outline-hidden"
            >
              {showEmail ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            </button>
          </div>}
        </div>

        {/* MD Persona Switcher */}
        {isMD ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-slate-900/90 px-3 py-1.5 rounded-xl border border-amber-500/40 shadow-inner">
              <span className="text-[11px] font-bold text-amber-400 uppercase tracking-wider whitespace-nowrap flex items-center gap-1.5">
                <Crown className="w-3.5 h-3.5 text-amber-400" /> MD Console:
              </span>
              <select
                value={department}
                onChange={(e) => handleSelectDepartment(e.target.value as DepartmentRole)}
                className="bg-slate-950 text-amber-300 font-semibold text-xs border border-amber-500/30 rounded-lg px-2.5 py-1 focus:outline-hidden focus:ring-1 focus:ring-amber-400 cursor-pointer"
              >
                <option value="MD">👑 MD (Executive All-Access)</option>
                <option value="Sales">💼 Sales Division</option>
                <option value="Operations">🔧 Operations & Dispatch</option>
                <option value="Procurement">🏢 Procurement & Stock Intake</option>
                <option value="Customer Services">🎧 Customer Services & Support</option>
                <option value="Finance">£ Finance & Billing</option>
                <option value="HR">🤍 HR & People</option>
                <option value="Marketing">📢 Marketing & Outreach</option>
                <option value="IT">💻 IT & Systems</option>
              </select>
              <button onClick={() => chooseView('simple')} className="whitespace-nowrap text-[11px] text-slate-400 hover:text-slate-200 underline">Simple view</button>
              <button onClick={handleSignOut} className="whitespace-nowrap text-[11px] text-slate-500 hover:text-slate-300 underline">Sign out</button>
            </div>
        ) : (
          <div className="flex items-center gap-2">
            {identity?.role === 'MD' ? (
              <button
                onClick={() => handleSelectDepartment('MD')}
                className="text-[11px] text-slate-500 hover:text-amber-400 transition flex items-center gap-1"
              >
                <Crown className="w-3 h-3" /> Back to MD view
              </button>
            ) : (
              <span className="text-[11px] text-slate-500" title={identity?.jobTitle ? `Job title: ${identity.jobTitle}` : undefined}>
                {identity?.roleSource === 'job_title' ? 'Role from your job title' : 'Your role'}: {DEPARTMENT_CONFIG[department]?.label || department}
              </span>
            )}
            <button onClick={handleSignOut} className="whitespace-nowrap text-[11px] text-slate-500 hover:text-slate-300 underline">Sign out</button>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          {/* IT & MD Exclusive Drive Diagnostics Visibility Toggle */}
          {canViewDriveDetails && (
            <button
              onClick={() => setShowDriveDetails(!showDriveDetails)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${
                showDriveDetails
                  ? 'bg-sky-500/15 border-sky-500/30 text-sky-300'
                  : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
              title="Toggle Drive Workspace Diagnostic Details"
            >
              {showDriveDetails ? <EyeOff className="w-3.5 h-3.5 text-sky-400" /> : <Eye className="w-3.5 h-3.5 text-slate-400" />}
              <span>{showDriveDetails ? 'Hide Drive Workspace' : 'View Drive Workspace'}</span>
            </button>
          )}

          <button
            onClick={() => setIsCommandOpen(true)}
            className="flex items-center gap-2 bg-slate-900 border border-slate-800 hover:border-slate-700 px-3 py-1.5 rounded-lg text-xs text-slate-400 transition"
          >
            <Search className="w-3.5 h-3.5" />
            <kbd className="text-[10px] bg-slate-800 text-slate-300 px-1.5 py-0.5 rounded-sm border border-slate-700">⌘K</kbd>
          </button>
          {messagesButton}
          {/* Backups and restore (Google Drive / OneDrive) */}
          <AutoSnapshotEngine />
          <button
            onClick={() => setIsHealthOpen(true)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border ${isOnline ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' : 'bg-amber-500/10 text-amber-300 border-amber-500/20'}`}
            title="Run a system check"
          >
            <span className={`w-2 h-2 rounded-full ${isOnline ? 'bg-emerald-400' : 'bg-amber-400'}`}></span>
            {isOnline ? 'Online' : 'Offline: changes saved here'}
          </button>
        </div>
      </header>

      {/* First sign-in: the setup checklist, for the owner / MD */}
      {identity?.role === 'MD' && !isSample() && <GettingStarted identity={identity} onOpen={handleSetupStep} />}

      {/* DASHBOARD EXPERIENCE (XP) BAR & LEVEL PROGRESSION */}
      <div className="p-4 rounded-2xl bg-linear-to-r from-slate-900 via-slate-900/90 to-slate-950 border border-slate-800 shadow-md mb-6 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="relative">
            <div className="w-12 h-12 rounded-xl bg-amber-500/10 border-2 border-amber-500/30 flex items-center justify-center text-amber-400 font-extrabold text-lg shadow-inner">
              {senderName.charAt(0)}
            </div>
            <span className="absolute -bottom-1 -right-1 px-1 py-0.2 rounded-full text-[9px] font-mono font-bold bg-amber-500 text-slate-950">
              Lv.{prog.level}
            </span>
          </div>

          <div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 [&>span]:whitespace-nowrap">
              <span className="font-bold text-slate-100 text-sm">{senderName}</span>
              <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-sm border ${prog.badge}`}>
                {prog.title}
              </span>
              <span className="text-[10px] font-mono text-slate-400 bg-slate-950 border border-slate-800 px-1.5 py-0.5 rounded-sm">
                {userTier} ({prog.isLeadership ? '5-Level Ladder' : '10-Level System'})
              </span>
            </div>
            <p className="text-[11px] text-slate-400 mt-0.5 flex items-center gap-1.5">
              <span>{department} Division</span>
              <span>&bull;</span>
              <span className="text-amber-400 font-mono font-semibold">{userXP} Total XP Earned</span>
            </p>
          </div>
        </div>

        <div className="w-full md:w-80 space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-300 flex items-center gap-1.5">
              <Flame className="w-3.5 h-3.5 text-amber-500 animate-pulse" /> Rep Experience Ladder
            </span>
            <span className="font-mono text-amber-400 font-bold text-[11px]">
              {userXP} / {prog.nextXP} XP
            </span>
          </div>
          <div className="w-full bg-slate-950 rounded-full h-2 overflow-hidden border border-slate-800">
            <div 
              className="bg-linear-to-r from-amber-500 via-amber-400 to-emerald-400 h-full rounded-full transition-all duration-700"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
          <div className="flex justify-between items-center text-[10px] text-slate-500 font-mono">
            <span>Level {prog.level} of {prog.maxLevels}</span>
            <span>{Math.max(0, prog.nextXP - userXP)} XP to Next Level</span>
          </div>
        </div>
      </div>

      {/* DEPARTMENT & COMPANY-WIDE NEWSFEED */}
      <DepartmentNewsfeed
        currentProfile={currentProfile}
        currentDepartment={department}
      />

      {/* REVEALABLE PRIVATE DRIVE WORKSPACE BANNER (MD & IT ONLY, HIDDEN BY DEFAULT) */}
      {canViewDriveDetails && showDriveDetails && (
        <div className="p-4 rounded-xl bg-slate-900/80 border border-sky-500/30 flex flex-col md:flex-row items-start md:items-center justify-between mb-6 gap-3 animate-in fade-in slide-in-from-top-2 duration-300">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-sky-500/10 text-sky-400 border border-sky-500/20">
              <FolderCheck className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-xs font-semibold text-slate-200">
                  User Private Drive Workspace: {folderId ? <code className="font-mono text-emerald-400 text-[11px]">{folderId}</code> : 'Awaiting Google Authentication'}
                </h3>
                {token && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                    <CheckCircle2 className="w-3 h-3" /> Connected
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-400">
                Data is isolated to the user's private Google account. Zero telemetry or central server storage.
              </p>
            </div>
          </div>

          <button
            onClick={() => setShowDriveDetails(false)}
            className="text-xs text-slate-400 hover:text-slate-200 underline"
          >
            Hide Workspace Details
          </button>
        </div>
      )}

      {/* ACTION TOOLBAR (COMPACT & CLEAN) */}
      <div className="p-3.5 rounded-xl bg-slate-900/60 border border-slate-800 flex flex-col sm:flex-row items-start sm:items-center justify-between mb-6 gap-3">
        <div className="flex items-center gap-2 text-xs text-slate-400">
          <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
          <span>Logged in as: <strong className="text-slate-200">{senderName}</strong></span>
          <span>&bull;</span>
          <span className="text-amber-400 font-semibold">{DEPARTMENT_CONFIG[department].label}</span>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          {canAddBusiness && (
            <button
              onClick={() => handleOpenAddModal()}
              className="inline-flex items-center gap-1.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold px-3 py-1.5 rounded-lg text-xs transition shadow-sm"
            >
              <Plus className="w-3.5 h-3.5" />
              {isSales && 'Add Lead / Account'}
              {isMarketing && 'Add Inbound Lead'}
              {isOperations && 'Add Customer Account'}
              {isMD && 'Add a customer'}
            </button>
          )}

          {(isMD || isIT) && (
            <button
              onClick={() => setViewMode('import')}
              className="inline-flex items-center gap-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold px-3 py-1.5 rounded-lg text-xs transition shadow-sm"
            >
              <Upload className="w-3.5 h-3.5" /> Import data
            </button>
          )}

          {/* Executive Workspace Tools & Analytics Popover */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setToolsMenuOpen(!toolsMenuOpen)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition border shadow ${
                ['table', 'gantt', 'tasks', 'boards', 'contracts', 'documents', 'forms', 'dashboards', 'templates', 'telephony', 'intelligence', 'mailchimp', 'scam-check'].includes(viewMode)
                  ? 'bg-amber-500 text-slate-950 border-amber-400 font-bold'
                  : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border-slate-700 hover:text-white'
              }`}
            >
              <MoreHorizontal className="w-3.5 h-3.5" />
              <span>Tools & Analytics</span>
              <ChevronDown className="w-3 h-3 text-slate-400" />
            </button>

            {toolsMenuOpen && (
              <div
                className="absolute right-0 mt-2 w-56 rounded-xl bg-slate-900 border border-slate-800 shadow-2xl py-2 z-50 backdrop-blur-md"
                onMouseLeave={() => setToolsMenuOpen(false)}
              >
                <button
                  onClick={() => { setViewMode('table'); setToolsMenuOpen(false); }}
                  className={`w-full text-left px-4 py-2 text-xs flex items-center gap-2 hover:bg-slate-800/80 transition ${
                    viewMode === 'table' ? 'text-amber-400 font-bold bg-slate-800/50' : 'text-slate-300'
                  }`}
                >
                  <List className="w-3.5 h-3.5 text-slate-400" /> Table Master View ({contacts.length})
                </button>

                <button
                  onClick={() => { setViewMode('tasks'); setToolsMenuOpen(false); }}
                  className={`w-full text-left px-4 py-2 text-xs flex items-center gap-2 hover:bg-slate-800/80 transition ${
                    viewMode === 'tasks' ? 'text-amber-400 font-bold bg-slate-800/50' : 'text-slate-300'
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5 text-slate-400" /> Tasks
                </button>

                {seesDashboards && (
                  <button
                    onClick={() => { setViewMode('dashboards'); setToolsMenuOpen(false); }}
                    className={`w-full text-left px-4 py-2 text-xs flex items-center gap-2 hover:bg-slate-800/80 transition ${
                      viewMode === 'dashboards' ? 'text-amber-400 font-bold bg-slate-800/50' : 'text-slate-300'
                    }`}
                  >
                    <TrendingUp className="w-3.5 h-3.5 text-slate-400" /> Dashboards
                  </button>
                )}

                <button
                  onClick={() => { setViewMode('boards'); setToolsMenuOpen(false); }}
                  className={`w-full text-left px-4 py-2 text-xs flex items-center gap-2 hover:bg-slate-800/80 transition ${
                    viewMode === 'boards' ? 'text-amber-400 font-bold bg-slate-800/50' : 'text-slate-300'
                  }`}
                >
                  <List className="w-3.5 h-3.5 text-slate-400" /> Boards
                </button>

                {seesContracts && (
                  <button
                    onClick={() => { setViewMode('contracts'); setToolsMenuOpen(false); }}
                    className={`w-full text-left px-4 py-2 text-xs flex items-center gap-2 hover:bg-slate-800/80 transition ${
                      viewMode === 'contracts' ? 'text-amber-400 font-bold bg-slate-800/50' : 'text-slate-300'
                    }`}
                  >
                    <FileText className="w-3.5 h-3.5 text-slate-400" /> Contracts
                  </button>
                )}

                <button
                  onClick={() => { setViewMode('documents'); setToolsMenuOpen(false); }}
                  className={`w-full text-left px-4 py-2 text-xs flex items-center gap-2 hover:bg-slate-800/80 transition ${
                    viewMode === 'documents' ? 'text-amber-400 font-bold bg-slate-800/50' : 'text-slate-300'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5 text-slate-400" /> Documents
                </button>
                <button
                  onClick={() => { setViewMode('forms'); setToolsMenuOpen(false); }}
                  className={`w-full text-left px-4 py-2 text-xs flex items-center gap-2 hover:bg-slate-800/80 transition ${
                    viewMode === 'forms' ? 'text-amber-400 font-bold bg-slate-800/50' : 'text-slate-300'
                  }`}
                >
                  <ClipboardList className="w-3.5 h-3.5 text-slate-400" /> Forms
                </button>

                {(isMD || allowedTabs.includes('gantt')) && (
                  <button
                    onClick={() => { setViewMode('gantt'); setToolsMenuOpen(false); }}
                    className={`w-full text-left px-4 py-2 text-xs flex items-center gap-2 hover:bg-slate-800/80 transition ${
                      viewMode === 'gantt' ? 'text-amber-400 font-bold bg-slate-800/50' : 'text-slate-300'
                    }`}
                  >
                    <CalendarIcon className="w-3.5 h-3.5 text-slate-400" /> Gantt & Milestones ({tasks.length})
                  </button>
                )}

                <button
                  onClick={() => { setViewMode('templates'); setToolsMenuOpen(false); }}
                  className={`w-full text-left px-4 py-2 text-xs flex items-center gap-2 hover:bg-slate-800/80 transition ${
                    viewMode === 'templates' ? 'text-amber-400 font-bold bg-slate-800/50' : 'text-slate-300'
                  }`}
                >
                  <BookOpen className="w-3.5 h-3.5 text-slate-400" /> Quick actions
                </button>

                {(isMD || allowedTabs.includes('telephony')) && (
                  <button
                    onClick={() => { setViewMode('telephony'); setToolsMenuOpen(false); }}
                    className={`w-full text-left px-4 py-2 text-xs flex items-center gap-2 hover:bg-slate-800/80 transition ${
                      viewMode === 'telephony' ? 'text-amber-400 font-bold bg-slate-800/50' : 'text-slate-300'
                    }`}
                  >
                    <Phone className="w-3.5 h-3.5 text-slate-400" /> CTI Telephony & Dialing
                  </button>
                )}

                {(isMD || allowedTabs.includes('telephony')) && (
                  <button
                    onClick={() => { setCallToOpen(null); setViewMode('intelligence'); setToolsMenuOpen(false); }}
                    className={`w-full text-left px-4 py-2 text-xs flex items-center gap-2 hover:bg-slate-800/80 transition ${
                      viewMode === 'intelligence' ? 'text-amber-400 font-bold bg-slate-800/50' : 'text-slate-300'
                    }`}
                  >
                    <Sparkles className="w-3.5 h-3.5 text-slate-400" /> Biscuit Intelligence
                  </button>
                )}

                {(isMD || allowedTabs.includes('mailchimp')) && (
                  <button
                    onClick={() => { setViewMode('mailchimp'); setToolsMenuOpen(false); }}
                    className={`w-full text-left px-4 py-2 text-xs flex items-center gap-2 hover:bg-slate-800/80 transition ${
                      viewMode === 'mailchimp' ? 'text-amber-400 font-bold bg-slate-800/50' : 'text-slate-300'
                    }`}
                  >
                    <Send className="w-3.5 h-3.5 text-slate-400" /> Marketing & Campaigns
                  </button>
                )}
                <button
                  onClick={() => { setViewMode('scam-check'); setToolsMenuOpen(false); }}
                  className={`w-full text-left px-4 py-2 text-xs flex items-center gap-2 hover:bg-slate-800/80 transition ${
                    viewMode === 'scam-check' ? 'text-amber-400 font-bold bg-slate-800/50' : 'text-slate-300'
                  }`}
                >
                  <ShieldAlert className="w-3.5 h-3.5 text-slate-400" /> Scam check
                </button>
                <button
                  onClick={() => { setShowSyncModal(true); setToolsMenuOpen(false); }}
                  className="w-full text-left px-4 py-2 text-xs flex items-center gap-2 hover:bg-slate-800/80 transition text-slate-300"
                >
                  <RefreshCw className="w-3.5 h-3.5 text-slate-400" /> Team sync
                </button>
              </div>
            )}
          </div>
          {(isMD || department === "IT") && (!token ? (
            <button
              onClick={() => handleSyncToSheets(false)}
              className="inline-flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-500 text-white font-semibold px-3 py-1.5 rounded-lg text-xs transition shadow-sm"
            >
              <Database className="w-3.5 h-3.5" /> Connect Google Drive
            </button>
          ) : (
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => handleSyncToSheets(false)}
                disabled={isSyncing}
                className="inline-flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-700 transition"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} /> Sync to Drive
              </button>
              <button
                onClick={handleDisconnectGoogle}
                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-slate-800 transition border border-slate-800"
                title="Disconnect Google session"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Navigation Tab Bar */}
      <div ref={screenRef} className="scroll-mt-20 flex bg-slate-900/90 border border-slate-800 rounded-xl p-1 gap-0.5 mb-6 shadow-xs overflow-x-auto [scrollbar-width:none] md:flex-wrap">
        {allowedTabs.includes('kanban') && (
          <button
            onClick={() => setViewMode('kanban')}
            className={`px-2.5 py-2 text-xs font-semibold rounded-lg flex shrink-0 items-center gap-1.5 whitespace-nowrap transition ${viewMode === 'kanban' ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-slate-200'}`}
          >
            <LayoutGrid className="w-3.5 h-3.5" /> Pipeline
          </button>
        )}

        {(!isMD && allowedTabs.includes('telephony')) && (
          <button
            onClick={() => setViewMode('telephony')}
            className={`px-2.5 py-2 text-xs font-semibold rounded-lg flex shrink-0 items-center gap-1.5 whitespace-nowrap transition ${viewMode === 'telephony' ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-slate-200'}`}
          >
            <Phone className="w-3.5 h-3.5 text-sky-400" /> Phone
          </button>
        )}

        {(!isMD && allowedTabs.includes('mailchimp')) && (
          <button
            onClick={() => setViewMode('mailchimp')}
            className={`px-2.5 py-2 text-xs font-semibold rounded-lg flex shrink-0 items-center gap-1.5 whitespace-nowrap transition ${viewMode === 'mailchimp' ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-slate-200'}`}
          >
            <Megaphone className="w-3.5 h-3.5 text-purple-400" /> Marketing
          </button>
        )}

        {(isMD || allowedTabs.includes('quotes')) && (
          <button
            onClick={() => setViewMode('quotes')}
            className={`px-2.5 py-2 text-xs font-semibold rounded-lg flex shrink-0 items-center gap-1.5 whitespace-nowrap transition ${viewMode === 'quotes' ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-slate-200'}`}
          >
            <FileText className="w-3.5 h-3.5 text-amber-400" /> Quotes
          </button>
        )}

        {(isMD || allowedTabs.includes('jobs')) && (
          <button
            onClick={() => setViewMode('jobs')}
            className={`px-2.5 py-2 text-xs font-semibold rounded-lg flex shrink-0 items-center gap-1.5 whitespace-nowrap transition ${viewMode === 'jobs' ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-slate-200'}`}
          >
            <CalendarIcon className="w-3.5 h-3.5 text-sky-400" /> Jobs
          </button>
        )}

        {(isMD || allowedTabs.includes('finance')) && (
          <button
            onClick={() => { setFinanceTab(undefined); setViewMode('finance'); }}
            className={`px-2.5 py-2 text-xs font-semibold rounded-lg flex shrink-0 items-center gap-1.5 whitespace-nowrap transition ${viewMode === 'finance' ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-slate-200'}`}
          >
            <PoundSterling className={`w-3.5 h-3.5 ${viewMode === 'finance' ? '' : 'text-emerald-400'}`} /> Finance
          </button>
        )}

        {(isMD || allowedTabs.includes('finance') || allowedTabs.includes('procurement')) && (
          <button
            onClick={() => setViewMode('procurement')}
            className={`px-2.5 py-2 text-xs font-semibold rounded-lg flex shrink-0 items-center gap-1.5 whitespace-nowrap transition ${viewMode === 'procurement' ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-slate-200'}`}
          >
            <Building2 className={`w-3.5 h-3.5 ${viewMode === 'procurement' ? '' : 'text-indigo-400'}`} /> Procurement
          </button>
        )}

        {(isMD || department === 'Customer Services' || allowedTabs.includes('customer-services')) && (
          <button
            onClick={() => setViewMode('customer-services' as any)}
            className={`px-2.5 py-2 text-xs font-semibold rounded-lg flex shrink-0 items-center gap-1.5 whitespace-nowrap transition ${
              viewMode === ('customer-services' as any)
                ? 'bg-amber-500 text-slate-950 font-bold'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Headphones className="w-3.5 h-3.5 text-teal-400" /> Customer service
          </button>
        )}

        {hasTill && (
          <button
            onClick={() => setViewMode('till')}
            className={`px-4 py-2 text-xs font-semibold rounded-lg flex items-center gap-2 transition ${viewMode === 'till' ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-slate-200'}`}
          >
            <ShoppingBasket className="w-3.5 h-3.5 text-emerald-400" /> Till
          </button>
        )}

        {(isMD || allowedTabs.includes('making')) && (
          <button
            onClick={() => setViewMode('making')}
            className={`px-4 py-2 text-xs font-semibold rounded-lg flex items-center gap-2 transition ${viewMode === 'making' ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-slate-200'}`}
          >
            <Hammer className="w-3.5 h-3.5 text-indigo-400" /> Making
          </button>
        )}

        {(isMD || allowedTabs.includes('warehouse')) && (
          <button
            onClick={() => setViewMode('warehouse')}
            className={`px-4 py-2 text-xs font-semibold rounded-lg flex items-center gap-2 transition ${viewMode === 'warehouse' ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-slate-200'}`}
          >
            <Building2 className="w-3.5 h-3.5 text-indigo-400" /> Warehouse
          </button>
        )}

        {(isMD || department === 'Operations' || allowedTabs.includes('operations')) && (
          <button
            onClick={() => setViewMode('operations' as any)}
            className={`px-2.5 py-2 text-xs font-semibold rounded-lg flex shrink-0 items-center gap-1.5 whitespace-nowrap transition ${
              viewMode === ('operations' as any)
                ? 'bg-amber-500 text-slate-950 font-bold'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Wrench className="w-3.5 h-3.5 text-purple-400" /> Operations
          </button>
        )}

        <button
          onClick={() => openMessage()}
          className={`px-2.5 py-2 text-xs font-semibold rounded-lg flex shrink-0 items-center gap-1.5 whitespace-nowrap transition ${viewMode === 'messages' ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-slate-200'}`}
        >
          <MessagesSquare className="w-3.5 h-3.5" /> Messages
        </button>

        {(isMD || allowedTabs.includes('hub')) && (
          <button
            onClick={() => setViewMode('hub')}
            className={`px-2.5 py-2 text-xs font-semibold rounded-lg flex shrink-0 items-center gap-1.5 whitespace-nowrap transition ${viewMode === 'hub' ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-slate-200'}`}
          >
            <Users className="w-3.5 h-3.5" /> Employee Hub
          </button>
        )}

        {/* IT Operations & Incident Desk */}
        {(isMD || isIT || currentProfile?.department === 'IT' || allowedTabs?.includes('it_helpdesk')) && (
          <button
            onClick={() => setViewMode('it_helpdesk' as any)}
            className={`px-2.5 py-2 text-xs font-semibold rounded-lg flex shrink-0 items-center gap-1.5 whitespace-nowrap transition ${
              viewMode === 'it_helpdesk' ? 'bg-indigo-600 text-white font-bold shadow-md shadow-indigo-600/30' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <LifeBuoy className="w-3.5 h-3.5" /> IT Helpdesk
          </button>
        )}

        {/* Supervisor Management Hub — Team Leader (clearance 2) and above only */}
        {canAccessManagerHub(currentProfile) && (
          <button
            onClick={() => setViewMode('management' as any)}
            className={`px-2.5 py-2 text-xs font-semibold rounded-lg flex shrink-0 items-center gap-1.5 whitespace-nowrap transition ${
              viewMode === 'management' ? 'bg-amber-500 text-slate-950 font-bold shadow-md shadow-amber-500/20' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Trophy className="w-3.5 h-3.5" /> Management
          </button>
        )}

        {(isMD || isIT) && (
          <button
            onClick={() => setViewMode('roster')}
            className={`px-2.5 py-2 text-xs font-semibold rounded-lg flex shrink-0 items-center gap-1.5 whitespace-nowrap transition ${viewMode === 'roster' ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-slate-200'}`}
          >
            <Crown className="w-3.5 h-3.5 text-sky-400" /> Org Roster
          </button>
        )}

        {/* Cross-Department Live Stock HUD (Item 45) */}
        <button
          onClick={() => setIsStockHUDOpen(true)}
          className="px-2.5 py-2 text-xs font-semibold rounded-lg flex shrink-0 items-center gap-1.5 whitespace-nowrap bg-emerald-950/60 border border-emerald-700/60 text-emerald-300 hover:bg-emerald-900/60 hover:text-emerald-200 transition"
          title="Open live stock and reserved inventory lookup"
        >
          <Package className="w-3.5 h-3.5 text-emerald-400" /> Live stock
        </button>

        {(isMD || isIT) && (
          <button
            onClick={() => setViewMode('import')}
            className={`px-2.5 py-2 text-xs font-semibold rounded-lg flex shrink-0 items-center gap-1.5 whitespace-nowrap transition ${viewMode === 'import' ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-slate-200'}`}
          >
            <Upload className="w-3.5 h-3.5 text-amber-400" /> Import data
          </button>
        )}
      </div>
      </>)}

      {/* Item 45: Cross-Department Live Stock HUD Modal */}
      <LiveStockHUDModal
        currentUser={currentProfile}
        isOpen={isStockHUDOpen}
        onClose={() => setIsStockHUDOpen(false)}
      />
      {/* Enterprise Unified Account Audit & Activity Timeline Drawer */}
      <AccountAuditDrawer
        contact={selectedAuditContact}
        isOpen={isAuditDrawerOpen}
        onClose={() => setIsAuditDrawerOpen(false)}
        currentUser={senderName}
      />

      {/* Global Automated Workflow Activity Toasts */}
      <LiveActivityToasts />


      {/* Screen: Data Import & Onboarding Wizard */}
      {viewMode === 'import' && (isMD || isIT) && (
        <AccountingImport onImported={() => { loadData(); triggerDebouncedSync(); }} />
      )}
      {viewMode === 'import' && (isMD || isIT) && (
        <DataImportWizard
          currentUser={senderName}
          onImportComplete={() => {
            loadData();
            triggerDebouncedSync();
          }}
        />
      )}

      {/* Team sync conflicts need a person's decision: say so on every screen */}
      <DisconnectedBanner />
      <TeamSyncStoppedBanner onReview={() => setShowSyncModal(true)} />
      <TeamSyncConflictBanner onReview={() => setShowSyncModal(true)} />

      {/* Incoming call pop-ups on every screen, once the relay is connected in Telephony */}
      <CallBar />
      <InboundCallWatcher contacts={contacts} onOpenContact={(c) => setSelectedDealForDrawer(c)} currentUser={senderName} />

      {/* Website chats on every screen, once a form with live chat is published */}
      <LiveChat contacts={contacts} onOpenContact={(c) => setSelectedDealForDrawer(c)} currentUser={senderName} />

      {/* Screen: Telephony & CTI */}
      {viewMode === 'telephony' && (isMD || allowedTabs.includes('telephony')) && (
        <TelephonyDesk
          contacts={contacts}
          onOpenContact={(c) => setSelectedDealForDrawer(c)}
          currentUser={senderName}
          me={currentProfile}
          onOpenReview={(id) => { setCallToOpen(id); setViewMode('intelligence'); }}
        />
      )}

      {/* Screen: Biscuit Intelligence. For anyone who makes calls. */}
      {viewMode === 'intelligence' && (isMD || allowedTabs.includes('telephony')) && (
        <CallIntelligence me={currentProfile} contacts={contacts} openId={callToOpen} onOpenContact={(c) => setSelectedDealForDrawer(c)} />
      )}

      {/* Screen: Scam check. For everyone: anybody can be sent one. */}
      {viewMode === 'scam-check' && <ScamCheck />}

      {/* Screen: Marketing (campaigns from your own mailbox) */}
      {viewMode === 'mailchimp' && (isMD || allowedTabs.includes('mailchimp')) && (
        <MarketingDesk by={currentProfile?.name || senderName || 'Marketing'} contacts={contacts} onDataChanged={loadData} onOpenContact={setSelectedDealForDrawer} />
      )}

      {/* Screen: Org Roster Desk */}
      {viewMode === 'roster' && (isMD || isIT) && (
        <OrgRosterDesk
          currentRepName={senderName}
          userRole={department}
          currentProfile={currentProfile}
          contacts={contacts}
          onDataChanged={loadData}
        />
      )}

      {/* Screen: Finance Desk */}
      {viewMode === 'procurement' && (
        <div className="mt-4">
          <ProcurementDesk currentEmployee={currentProfile} />
        </div>
      )}

      {/* Screen: Customer Services Desk */}
      {viewMode === 'customer-services' && (
        <div className="mt-4">
          <CustomerServicesDesk
            ticketsAsked={ticketsAsked}
            currentEmployee={currentProfile}
            contacts={contacts}
            onOpenContact={(contact) => {
              setSelectedDealForDrawer(contact);
            }}
            onWork={recordMyWork}
          />
        </div>
      )}
      {viewMode === ('operations' as any) && (
        <div className="mt-4">
          <OperationsDesk onWork={recordMyWork} />
        </div>
      )}
      {viewMode === 'finance' && (isMD || allowedTabs.includes('finance')) && (
        <FinanceDesk
          contacts={contacts}
          onContactUpdated={() => {
            loadData();
            triggerDebouncedSync();
          }}
          currentUser={senderName}
          currentProfile={currentProfile}
          employees={roster}
          newInvoice={newInvoice}
          onNewInvoiceOpened={() => setNewInvoice(null)}
          startOn={financeTab}
          onBack={() => { setFinanceTab(undefined); goTo('money'); }}
        />
      )}

      {/* Screen: IT Helpdesk */}
      {viewMode === 'it_helpdesk' && (
        <div className="space-y-6">
          <SupportCard screen="IT Helpdesk" />
          <ITHelpdesk
            currentProfile={currentProfile}
            onWork={recordMyWork}
          />
        </div>
      )}

      {/* Screen: Management Hub — gated again at render for defence in depth */}
      {viewMode === 'management' && canAccessManagerHub(currentProfile) && (
        <ManagementTools
          me={currentProfile}
          onOpenLeave={() => setViewMode('hub')}
          kpis={<ManagementHub currentProfile={currentProfile} />}
          support={isMD ? <SupportCard screen="Management" /> : undefined}
        />
      )}

      {/* Screen: Quotes */}
      {viewMode === 'quotes' && (isMD || allowedTabs.includes('quotes')) && (
        <QuotesDesk money={isMD || allowedTabs.includes('finance')} me={currentProfile} contacts={contacts} onAddCustomer={(added) => handleOpenAddModal('Lead', added)} simple={simple} startFor={quoteFor} onStarted={() => setQuoteFor(null)} onBookJob={isMD || allowedTabs.includes('jobs') ? (id) => { setQuoteToBook(id); goTo('jobs'); } : undefined} />
      )}

      {/* Screen: Jobs */}
      {viewMode === 'jobs' && (isMD || allowedTabs.includes('jobs')) && (
        <JobsDesk fromQuote={quoteToBook} onFromQuote={() => setQuoteToBook(null)} me={currentProfile} seesCosts={isMD || department === 'Finance' || canAccessManagerHub(currentProfile)} />
      )}

      {/* Screen: Making */}
      {viewMode === 'making' && (isMD || allowedTabs.includes('making')) && <MakingDesk by={currentProfile?.name || senderName || ''} seesCosts={isMD || department === 'Finance' || canAccessManagerHub(currentProfile)} />}

      {/* Screen: Till. For everyone, once it's switched on in Business set-up. */}
      {viewMode === 'till' && hasTill && <TillDesk by={currentProfile?.name || senderName || ''} seesDays={seesMoney || canAccessManagerHub(currentProfile)} />}

      {/* Screen: Warehouse */}
      {viewMode === 'warehouse' && (isMD || allowedTabs.includes('warehouse')) && <WarehouseDesk by={currentProfile?.name || senderName || ''} />}

      {/* Screen: Boards. Open to everyone; each board says who it's for. */}
      {viewMode === 'boards' && <WorkBoards me={currentProfile} dashboards={seesDashboards ? { money: seesMoney, onOpen: (id) => { setFirstDashboard(id); goTo('dashboards'); } } : undefined} />}

      {/* Screen: Documents */}
      {viewMode === 'forms' && <TeamForms me={currentProfile} onBoards={() => setViewMode('boards')} />}
      {viewMode === 'documents' && <DocumentsDesk me={{ name: currentProfile?.name || senderName || '', manages: isMD || canAccessManagerHub(currentProfile) }} />}
      {/* Screen: Messages. For everyone; private channels only open for the people in them. */}
      {viewMode === 'messages' && <Messages records={{ kinds: linkKinds, money: seesMoney, onOpen: openLinked, stock: isMD || allowedTabs.some((t) => t === 'warehouse' || t === 'operations' || t === 'procurement') || isSales }} onTeamSync={() => setShowSyncModal(true)} start={firstMessage} onStarted={() => setFirstMessage(null)} />}

      {/* Screen: Contracts */}
      {viewMode === 'contracts' && seesContracts && <ContractsDesk by={currentProfile?.name || senderName || ''} />}
      {seesContracts && viewMode !== 'contracts' && <ContractNotice onOpen={() => goTo('contracts')} />}

      <TicketNotice me={currentProfile} onOpen={isMD || allowedTabs.includes('customer-services') ? () => { setTicketsAsked((n) => n + 1); goTo('customer-services'); } : undefined} />

      {/* Screen: Dashboards */}
      {viewMode === 'dashboards' && seesDashboards && <Dashboards me={currentProfile} money={seesMoney} first={firstDashboard} onGo={goToArea} />}

      {/* Screen: Employee Hub */}
      {viewMode === 'hub' && (isMD || allowedTabs.includes('hub')) && (
        <EmployeeHub
          currentRepName={senderName}
          onAuthenticateMicrosoft={getMicrosoftAccessToken}
          contacts={contacts}
          onRepNameChange={handleUpdateSenderName}
          onAdvanceContactStage={advanceStage}
          onAuthenticateGoogle={authenticateToken}
          canManageLeave={isMD || department === 'HR'}
        />
      )}

      {/* Screen: Pipeline Board */}
      {viewMode === 'kanban' && (isMD || allowedTabs.includes('kanban')) && (
        <>
          <SalesPacingHUD
            currentUser={senderName}
          />
          {(isMD || isIT) && (
            <div className="flex justify-end gap-2 mb-3">
              <button
                onClick={() => setShowDeptTools(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-700 hover:text-white transition"
              >
                ⚙ Department Tools
              </button>
              <button
                onClick={() => setShowStageConfig(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-700 hover:text-white transition"
              >
                ⚙ Customise Pipeline Labels
              </button>
            </div>
          )}
          {showStageConfig && (
            <WorkspaceConfigModal
              baseStages={PIPELINE_STAGES as any}
              overrides={stageOverrides}
              onClose={() => setShowStageConfig(false)}
              onSaved={(o) => setStageOverrides(o)}
            />
          )}
          {showDeptTools && (
            <DepartmentToolsModal
              departments={Object.entries(DEPARTMENT_CONFIG).map(([role, cfg]) => ({ role, label: cfg.label, defaultTabs: cfg.allowedTabs }))}
              extras={deptExtraTabs}
              onClose={() => setShowDeptTools(false)}
              onSaved={(e) => setDeptExtraTabs(e)}
            />
          )}
          {department === 'Customer Services' && (
            <div className="mb-8"><CustomerTickets me={senderName} contacts={contacts} onWork={recordMyWork} /></div>
          )}
          <section className="grid grid-cols-1 md:grid-cols-7 gap-3 mb-8">
          {currentPipelineStages.map((col, idx) => {
            const colContacts = scopedContacts.filter(c => boardStage(c.stage) === col.key).sort(byScore(leadScores));
            const isFirstCol = idx === 0;
            const isLastCol = idx === PIPELINE_STAGES.length - 1;

              const isManagerOrAbove = Boolean(
    currentProfile?.role?.toLowerCase().includes('leader') ||
    currentProfile?.role?.toLowerCase().includes('manager') ||
    currentProfile?.role?.toLowerCase().includes('director')
  );

  return (
              <div key={col.key} className="rounded-xl border border-slate-800 bg-slate-900/40 p-2.5 flex flex-col min-h-[500px]">
                <div className="pb-2.5 border-b border-slate-800/80 mb-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-sm border ${col.color}`}>
                      {col.label}
                    </span>
                    <span className="shrink-0 pt-0.5 text-[11px] font-mono text-slate-500">{colContacts.length}</span>
                  </div>
                  <p className="text-[10px] text-slate-500 mt-1 leading-tight">{col.desc}</p>
                </div>

                <div className="space-y-2.5 flex-1 overflow-y-auto">
                  {colContacts.map(c => {
                    const sla = calculateSLAStatus(c);

                    return (
                      <div 
                        key={c.id} 
                        onClick={() => setSelectedDealForDrawer(c)}
                        className={`p-3 rounded-lg border transition shadow-xs space-y-2 cursor-pointer group ${
                          sla.level === 'breach'
                            ? 'bg-rose-950/20 border-rose-500/60 hover:border-rose-400'
                            : sla.level === 'warning'
                            ? 'bg-amber-950/20 border-amber-500/50 hover:border-amber-400'
                            : 'border-slate-800 bg-slate-900/90 hover:border-amber-500/70'
                        }`}
                      >
                        <div className="flex items-start justify-between">
                          <div>
                            <div className="font-semibold text-slate-100 text-xs leading-tight group-hover:text-amber-400 transition-colors flex items-center gap-1">
                              <span>{c.name}</span>
                              <Eye className="w-3 h-3 opacity-0 group-hover:opacity-100 text-amber-400 transition-opacity" />
                            </div>
                            <div className="text-[10px] text-slate-400 mt-0.5 truncate max-w-[140px]">{c.company || 'Private Account'}</div>
                          </div>
                          {c.synced ? (
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" title="Synced" />
                          ) : (
                            <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" title="Outbox Queued" />
                          )}
                        </div>

                        <div className="flex flex-wrap gap-1 pt-0.5">
                          <span className={`inline-flex items-center gap-1 text-[9px] font-mono px-1.5 py-0.5 rounded-sm border ${sla.badgeClass}`}>
                            {sla.badgeLabel}
                          </span>
                          <LeadBadge score={leadScores.get(c.id!)} />
                        </div>

                        <div className="flex items-center gap-1 flex-wrap">
                          <span className="text-[9px] font-mono text-emerald-400 bg-emerald-950/60 border border-emerald-800/60 px-1.5 py-0.5 rounded-sm font-semibold">
                            {c.accountNumber}
                          </span>
                          {c.mailchimpStatus === 'Synced' && (
                            <span className="text-[9px] font-mono text-purple-300 bg-purple-950/60 border border-purple-800/60 px-1.5 py-0.5 rounded-sm font-semibold">
                              Mailchimp
                            </span>
                          )}
                        </div>

                        <div className="text-[10px] text-slate-400 space-y-0.5">
                          {c.email && <div className="truncate" title={c.email}>{c.email}</div>}
                          {c.phone && (
                            <a
                              href={`tel:${c.phone.replace(/[^0-9+]/g, '')}`}
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex items-center gap-1 text-emerald-400 hover:text-emerald-300 font-mono"
                            >
                              <PhoneCall className="w-2.5 h-2.5" />
                              {c.phone}
                            </a>
                          )}
                        </div>

                        <div className="flex items-center gap-1 pt-1 border-t border-slate-800/60">
                          {!isFirstCol && (
                            <button
                              onClick={async (e) => {
                                e.stopPropagation();
                                const isManagement = isMD || (currentProfile?.tier && ['Director', 'Executive', 'Leadership', 'Manager'].includes(currentProfile.tier));
                                if (isManagement) {
                                  const currentIdx = (PIPELINE_STAGES as unknown as any[]).findIndex((s: any) => s.key === c.stage || s.label === c.stage || s === c.stage);
                                  if (currentIdx > 0) {
                                    const prevStageObj: any = PIPELINE_STAGES[currentIdx - 1];
                                    const prevStage = typeof prevStageObj === 'string' ? prevStageObj : (prevStageObj.key || prevStageObj.label);
                                    await db.contacts.update(c.id!, { 
                                      stage: prevStage, 
                                      updatedAt: new Date().toISOString() 
                                    });
                                    setContacts(prev => prev.map(item => item.id === c.id ? { ...item, stage: prevStage } : item));
                                    await db.auditLogs.add({
                                      timestamp: new Date().toISOString(),
                                      actor: senderName,
                                      action: 'STAGE_REGRESSION_OVERRIDE',
                                      entityId: `Contact_${c.id}`,
                                      details: `Management override regressed "${c.name}" from ${c.stage} to ${prevStage}`,
                                    }).catch(console.warn);
                                    triggerDebouncedSync();
                                    return;
                                  }
                                }
                                initiateStageRegression(c);
                              }}
                              className="p-1 text-[10px] bg-slate-800 hover:bg-rose-950/50 hover:text-rose-300 text-slate-400 rounded-sm border border-slate-700/60 transition"
                              title="Revert stage (Executive / Manager Override Active)"
                            >
                              <ChevronLeft className="w-3 h-3 text-rose-400" />
                            </button>
                          )}

                          {!isLastCol && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                advanceStage(c);
                              }}
                              className="flex-1 inline-flex items-center justify-center gap-1 text-[10px] font-medium py-1 px-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-sm border border-slate-700/60 hover:border-amber-500/40 transition"
                            >
                              <span>Next</span>
                              <ChevronRight className="w-3 h-3 text-amber-400" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </section>
        </>
      )}


      {/* Screen: Table View */}
      {viewMode === 'table' && (isMD || allowedTabs.includes('table')) && (
        <section className="rounded-xl border border-slate-800 bg-slate-900/40 overflow-hidden mb-8">
          <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
            <h2 className="font-semibold text-slate-200 text-sm">All Customer Accounts</h2>
            <div className="flex items-center gap-2">
              {canAddBusiness && (
                <button
                  onClick={() => handleOpenAddModal()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add a customer
                </button>
              )}
              <button
                onClick={() => exportPipelineToCSV(contacts)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold border border-slate-700 transition"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
                Export CSV
              </button>
            </div>
          </div>
          <table className="w-full text-left text-sm text-slate-300">
            <thead className="bg-slate-900/80 text-xs uppercase text-slate-400 border-b border-slate-800">
              <tr>
                <th className="px-6 py-3">Account No</th>
                <th className="px-6 py-3">Customer</th>
                <th className="px-6 py-3">Company</th>
                <th className="px-6 py-3">Phone</th>
                <th className="px-6 py-3">Stage</th>
                <th className="px-6 py-3">Mailchimp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {contacts.map((c) => (
                <tr key={c.id} onClick={() => setSelectedDealForDrawer(c)} className="hover:bg-slate-800/30 cursor-pointer">
                  <td className="px-6 py-4 font-mono text-emerald-400 font-semibold text-xs">{c.accountNumber}</td>
                  <td className="px-6 py-4 font-semibold text-slate-100">{c.name}</td>
                  <td className="px-6 py-4">{c.company || '—'}</td>
                  <td className="px-6 py-4 font-mono text-xs text-sky-400">{c.phone || '—'}</td>
                  <td className="px-6 py-4 text-xs">{c.stage}</td>
                  <td className="px-6 py-4 text-xs">
                    <span className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                      c.mailchimpStatus === 'Synced' ? 'border-purple-500/30 text-purple-300 bg-purple-500/10' : 'border-slate-800 text-slate-400'
                    }`}>
                      {c.mailchimpStatus || 'Not Synced'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {/* Screen: Gantt View */}
      {viewMode === 'gantt' && (isMD || allowedTabs.includes('gantt')) && (
        <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-6 mb-8">
          <div className="flex items-center justify-between pb-4 border-b border-slate-800 mb-6">
            <div>
              <h2 className="font-semibold text-slate-100 text-base">Project Milestones & Interactive Gantt</h2>
              <p className="text-xs text-slate-400 mt-0.5">SLA fulfillment and delivery schedules</p>
            </div>
            <div className="flex items-center gap-2">
              {canAddBusiness && (
                <button
                  onClick={() => handleOpenAddModal('Customer Service')}
                  className="bg-emerald-600 hover:bg-emerald-500 text-white font-semibold px-3 py-1.5 rounded-lg text-xs transition flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" /> Add CS Client
                </button>
              )}
              <button
                onClick={() => setIsTaskModalOpen(true)}
                className="bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold px-3 py-1.5 rounded-lg text-xs transition"
              >
                + New Milestone
              </button>
            </div>
          </div>
          <div className="space-y-4">
            {tasks.map((task) => (
              <div key={task.id} className="p-4 rounded-xl bg-slate-900/80 border border-slate-800">
                <div className="flex justify-between items-center mb-2">
                  <h4 className="font-semibold text-slate-200 text-sm">{task.title}</h4>
                  <span className="text-xs text-emerald-400 font-mono">Progress: {task.progress}%</span>
                </div>
                <div className="w-full bg-slate-800 rounded-full h-2.5 overflow-hidden">
                  <div className="bg-amber-500 h-full rounded-full" style={{ width: `${task.progress}%` }} />
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Screen: Tasks (every department) */}
      {viewMode === 'tasks' && (simple ? <SimpleTasks me={currentProfile} /> : <ProjectBoard currentUser={currentProfile} />)}
      {viewMode === 'customers' && (
        <SimpleCustomers
          contacts={contacts}
          onAdd={() => handleOpenAddModal('Lead')}
          onOpen={setSelectedDealForDrawer}
          onQuote={(c) => { setQuoteFor(c.id ?? null); goTo('quotes'); }}
          onInvoice={(c) => { setNewInvoice({ for: c.id }); goTo('invoices'); }}
        />
      )}
      {viewMode === 'invoices' && (
        <section aria-label="Invoices" className="space-y-4">
          <h2 className="text-lg font-bold">Invoices</h2>
          <InvoicesDesk contacts={contacts} onContactUpdated={() => { loadData(); triggerDebouncedSync(); }} canEdit startNew={newInvoice} onStarted={() => setNewInvoice(null)} />
        </section>
      )}
      {viewMode === 'money' && <SimpleMoney onInvoices={() => goTo('invoices')} onOpen={(tab) => { setFinanceTab(tab); goTo('finance'); }} />}

      {/* Text to put in with a shortcut. Every department writes to people, so everyone has it. */}
      {viewMode === 'templates' && <QuickActions me={currentProfile} manages={isMD || canAccessManagerHub(currentProfile)} />}

      {/* Manual Business Intake Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-xl p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-4 border-b border-slate-800 mb-4">
              <div>
                <h3 className="font-bold text-lg text-slate-100 flex items-center gap-2">
                  <Building2 className="w-5 h-5 text-emerald-400" /> Add a customer
                </h3>
              </div>
              <button onClick={() => setIsModalOpen(false)} aria-label="Close" className="text-slate-400 hover:text-slate-200">✕</button>
            </div>

            <div className="mb-4 p-3.5 bg-slate-950/60 rounded-xl border border-slate-800/80">
              <label className="text-xs font-semibold text-slate-300 block mb-1">
                Is it a UK limited company? Look it up to fill in its details
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="Company name" aria-label="Company name to look up"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-slate-100 flex-1 min-w-0 focus:outline-hidden focus:border-sky-500"
                />
                <button
                  type="button"
                  onClick={searchCompaniesHouse}
                  disabled={isSearching}
                  className="bg-sky-600 hover:bg-sky-500 text-white font-semibold px-3 py-1.5 rounded-lg text-xs transition flex items-center gap-1.5"
                >
                  {isSearching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                  Look up
                </button>
              </div>

              {searchResults.length > 0 && (
                <div className="mt-2 max-h-36 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950 p-2 space-y-1">
                  {searchResults.map((item, idx) => (
                    <div
                      key={idx}
                      onClick={() => selectCompany(item)}
                      className="p-2 rounded-sm hover:bg-slate-800 cursor-pointer text-xs flex justify-between items-center transition"
                    >
                      <div>
                        <div className="font-semibold text-slate-200">{item.title}</div>
                        <div className="text-slate-400 text-[10px]">{item.address_snippet}</div>
                      </div>
                      <span className="font-mono text-sky-400 shrink-0 ml-2">#{item.company_number}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <form onSubmit={handleCreateContact} onChange={() => setCustomerIssue(null)} className="space-y-3.5">
              <div className="grid sm:grid-cols-2 gap-3">
                <label className="block text-xs font-semibold text-slate-300">Contact name
                  <input
                    autoFocus
                    type="text"
                    autoComplete="off"
                    value={newContact.name}
                    onChange={(e) => setNewContact(prev => ({ ...prev, name: e.target.value }))}
                    className={customerField}
                    required
                  />
                </label>
                <label className="block text-xs font-semibold text-slate-300">Business name <span className="font-normal text-slate-500">(if they have one)</span>
                  <input
                    type="text"
                    autoComplete="off"
                    value={newContact.company}
                    onChange={(e) => setNewContact(prev => ({ ...prev, company: e.target.value }))}
                    className={customerField}
                  />
                </label>
                <label className="block text-xs font-semibold text-slate-300">Email <span className="font-normal text-slate-500">(needed to send them an invoice)</span>
                  <input
                    type="email"
                    autoComplete="off"
                    value={newContact.email}
                    onChange={(e) => setNewContact(prev => ({ ...prev, email: e.target.value }))}
                    className={customerField}
                  />
                </label>
                <label className="block text-xs font-semibold text-slate-300">Phone
                  <input
                    type="tel"
                    autoComplete="off"
                    value={newContact.phone}
                    onChange={(e) => setNewContact(prev => ({ ...prev, phone: e.target.value }))}
                    className={customerField}
                  />
                </label>
              </div>
              <label className="block text-xs font-semibold text-slate-300">Address for invoices
                <textarea
                  rows={2}
                  value={newContact.billingAddress}
                  onChange={(e) => setNewContact(prev => ({ ...prev, billingAddress: e.target.value }))}
                  className={customerField}
                />
              </label>
              <CoveredBy adding contact={newContact} onGive={(to) => setNewContact(prev => ({ ...prev, ...to }))} />

              <details className="rounded-xl border border-slate-800 bg-slate-950/40 px-4 py-3">
                <summary className="cursor-pointer text-xs font-semibold text-slate-300">More details (optional)</summary>
                <div className="mt-3 grid sm:grid-cols-2 gap-3">
                  <label className="block text-xs font-semibold text-slate-400">Where they are now
                    <select
                      value={newContact.stage}
                      onChange={(e) => setNewContact(prev => ({ ...prev, stage: e.target.value as any }))}
                      className={customerField}
                    >
                      {currentPipelineStages.map(s => (
                        <option key={s.key} value={s.key}>{s.label}</option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-xs font-semibold text-slate-400">How they found you
                    <select
                      value={newContact.leadSource}
                      onChange={(e) => setNewContact(prev => ({ ...prev, leadSource: e.target.value }))}
                      className={customerField}
                    >
                      <option value="">Not set</option>
                      {campaignCodes.length > 0 && <optgroup label="Campaigns">{campaignCodes.map(c => <option key={c.id} value={c.code}>{c.code}</option>)}</optgroup>}
                      <optgroup label="Other">{LEAD_SOURCES.map(s => <option key={s} value={s}>{s}</option>)}</optgroup>
                    </select>
                  </label>
                  <label className="block text-xs font-semibold text-slate-400">Likely value (£)
                    <input
                      type="number"
                      min={0}
                      value={newContact.dealValue || ''}
                      onChange={(e) => setNewContact(prev => ({ ...prev, dealValue: Number(e.target.value) }))}
                      className={customerField}
                    />
                  </label>
                  <label className="block text-xs font-semibold text-slate-400">Company number
                    <input
                      type="text"
                      value={newContact.crn}
                      onChange={(e) => setNewContact(prev => ({ ...prev, crn: e.target.value }))}
                      className={customerField}
                    />
                  </label>
                  <label className="block text-xs font-semibold text-slate-400">Account reference
                    <input
                      type="text"
                      value={newContact.accountNumber}
                      onChange={(e) => setNewContact(prev => ({ ...prev, accountNumber: e.target.value }))}
                      className={`${customerField} font-mono`}
                    />
                  </label>
                  <label className="flex items-start gap-2 text-xs text-slate-300 sm:mt-6">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={newContact.marketingConsent === 'opted_in'}
                      onChange={(e) => setNewContact(prev => ({ ...prev, marketingConsent: e.target.checked ? 'opted_in' : 'unknown' }))}
                    />
                    <span>They have agreed to receive marketing emails</span>
                  </label>
                </div>
              </details>

              {customerIssue && (
                <div role="alert" className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200 space-y-2">
                  {customerIssue.problems.map((t) => <p key={t}>{t}</p>)}
                  {customerIssue.matches.length > 0 && (
                    <>
                      <p className="font-semibold">You may already have this customer:</p>
                      <ul className="space-y-1.5">
                        {customerIssue.matches.slice(0, 5).map(({ customer: c, why }) => (
                          <li key={c.id} className="flex items-center justify-between gap-3">
                            <span>{c.company ? `${c.company} (${c.name})` : c.name}: {why}</span>
                            <button type="button" onClick={() => { setIsModalOpen(false); if (afterAddRef.current) { afterAddRef.current(c.id!); afterAddRef.current = null; } else setSelectedDealForDrawer(c); }} className="shrink-0 underline font-semibold text-amber-100">Use this one</button>
                          </li>
                        ))}
                      </ul>
                      <button type="submit" onClick={() => { addAnyway.current = true; }} className="rounded-lg border border-amber-500/50 px-3 py-1.5 font-semibold text-amber-100">Add as a new customer anyway</button>
                    </>
                  )}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 text-sm text-slate-400 hover:text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold px-4 py-2 rounded-lg text-sm transition shadow-sm"
                >
                  Save customer
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Deal Detail Drawer */}
      <DealDetailDrawer
        contact={contacts.find(c => c.id === selectedDealForDrawer?.id) ?? selectedDealForDrawer}
        isOpen={Boolean(selectedDealForDrawer)}
        onClose={() => setSelectedDealForDrawer(null)}
        onAdvanceStage={advanceStage}
        onMoveTo={moveTo}
        currentUser={senderName}
        onContactUpdated={() => {
          loadData();
          triggerDebouncedSync();
        }}
      />

      <QuickType me={currentProfile} contacts={contacts} seesMoney={seesMoney} onManage={() => { setSelectedDealForDrawer(null); goTo('templates'); }} onChanged={loadData} />

      {/* Command Palette & Health Wizard */}
      <CommandPalette
        isOpen={isCommandOpen}
        onClose={() => setIsCommandOpen(false)}
        contacts={contacts}
        onSelectView={(mode) => setViewMode(mode)}
        onOpenNewContact={() => handleOpenAddModal('Prospect')}
        onOpenNewMilestone={() => setIsTaskModalOpen(true)}
        onOpenNewTemplate={() => goTo('templates')}
        onOpenMessage={openMessage}
      />

      {/* MODAL: SALES ORDER GENERATOR & STOCK RESERVATION */}
      {salesOrderContact && (() => {
        const availableInventory = stockItems.map(i => ({ id: i.sku, item: i.name, available: i.availableToSell, location: i.binLocation, unitPrice: i.unitPrice }));

        const orderSubtotal = soItems.reduce((s, i) => s + (i.quantity * i.unitPrice), 0);

        return (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-2xl shadow-2xl p-6 space-y-4">
              <div className="flex items-start justify-between border-b border-slate-800 pb-3">
                <div>
                  <h3 className="text-base font-bold text-white flex items-center gap-2">
                    <Package className="w-5 h-5 text-sky-400" /> Generate Official Sales Order
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Customer: <span className="text-white font-bold">{salesOrderContact.company || salesOrderContact.name}</span> &bull; Stock will be placed in <span className="text-amber-400 font-bold">'Reserved'</span> status upon creation.
                  </p>
                </div>
                <button onClick={() => setSalesOrderContact(null)} className="text-slate-400 hover:text-white p-1">
                  ✕
                </button>
              </div>

              {/* Payment Route Selection */}
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">Settlement &amp; Invoicing Route</label>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setSoPaymentRoute('Invoice Terms')}
                    className={`p-3 rounded-xl border text-left text-xs font-bold transition ${
                      soPaymentRoute === 'Invoice Terms'
                        ? 'bg-purple-600/20 border-purple-500 text-purple-200'
                        : 'bg-slate-950 border-slate-800 text-slate-400'
                    }`}
                  >
                    <div>Finance Invoices on Credit Terms</div>
                    <div className="text-[10px] font-normal text-slate-500">Standard Net 30/60 Days</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSoPaymentRoute('Immediate Card')}
                    className={`p-3 rounded-xl border text-left text-xs font-bold transition ${
                      soPaymentRoute === 'Immediate Card'
                        ? 'bg-emerald-600/20 border-emerald-500 text-emerald-200'
                        : 'bg-slate-950 border-slate-800 text-slate-400'
                    }`}
                  >
                    <div>Immediate Card / Stripe Link</div>
                    <div className="text-[10px] font-normal text-slate-500">Pre-payment or MOTO card terminal</div>
                  </button>
                </div>
              </div>

              {/* Multi-Line Items Table */}
              <form onSubmit={handleCreateSalesOrder} className="space-y-4">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-slate-300">Sales Order Line Items</label>
                    <button
                      type="button"
                      onClick={() => {
                        const defaultItem = availableInventory[0] || { id: '', item: 'Service', location: '', unitPrice: 0 };
                        setSoItems([...soItems, { itemId: defaultItem.id, name: defaultItem.item, quantity: 1, unitPrice: defaultItem.unitPrice || 0, location: defaultItem.location }]);
                      }}
                      className="text-xs text-sky-400 hover:text-sky-300 font-bold"
                    >
                      + Add Another Line
                    </button>
                  </div>

                  <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                    {soItems.map((item, idx) => (
                      <div key={idx} className="p-3 rounded-xl bg-slate-950 border border-slate-800 grid grid-cols-12 gap-2 items-center text-xs">
                        <div className="col-span-5">
                          <label className="text-[10px] text-slate-500 block mb-0.5">Stock Item</label>
                          <select
                            value={item.name}
                            onChange={(e) => {
                              const match = availableInventory.find(i => i.item === e.target.value);
                              const updated = [...soItems];
                              updated[idx] = {
                                ...updated[idx],
                                name: e.target.value,
                                itemId: match?.id || '',
                                location: match?.location || '',
                                unitPrice: updated[idx].unitPrice || match?.unitPrice || 0
                              };
                              setSoItems(updated);
                            }}
                            className="w-full bg-slate-900 border border-slate-800 rounded-lg p-1.5 text-xs text-white"
                          >
                            {!availableInventory.some(i => i.item === item.name) && <option value={item.name}>{item.name || 'Choose…'}</option>}
                            {availableInventory.map(invItem => (
                              <option key={invItem.id} value={invItem.item}>
                                {invItem.item} ({invItem.available} available)
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="col-span-2">
                          <label className="text-[10px] text-slate-500 block mb-0.5">Qty</label>
                          <input
                            type="number"
                            min="1"
                            value={item.quantity}
                            onChange={(e) => {
                              const updated = [...soItems];
                              updated[idx].quantity = parseInt(e.target.value) || 1;
                              setSoItems(updated);
                            }}
                            className="w-full bg-slate-900 border border-slate-800 rounded-lg p-1.5 text-xs text-white font-mono"
                          />
                        </div>

                        <div className="col-span-3">
                          <label className="text-[10px] text-slate-500 block mb-0.5">Unit Price (£)</label>
                          <input
                            type="number"
                            step="0.01"
                            value={item.unitPrice}
                            onChange={(e) => {
                              const updated = [...soItems];
                              updated[idx].unitPrice = parseFloat(e.target.value) || 0;
                              setSoItems(updated);
                            }}
                            className="w-full bg-slate-900 border border-slate-800 rounded-lg p-1.5 text-xs text-white font-mono"
                          />
                        </div>

                        <div className="col-span-2 text-right">
                          <label className="text-[10px] text-slate-500 block mb-0.5">Subtotal</label>
                          <div className="font-mono font-bold text-white pt-1">
                            £{(item.quantity * item.unitPrice).toFixed(2)}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between text-xs font-mono">
                  <span className="text-slate-400">Total Order Commitment:</span>
                  <span className="text-emerald-400 font-black text-sm">£{orderSubtotal.toFixed(2)} Net (£{(orderSubtotal * 1.2).toFixed(2)} with VAT)</span>
                </div>

                <div className="flex items-center justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setSalesOrderContact(null)}
                    className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-400 hover:text-white"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-bold text-xs shadow-sm inline-flex items-center gap-1.5"
                  >
                    <CheckCircle2 className="w-4 h-4" /> Issue Sales Order &amp; Reserve Stock
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      <HealthWizard
        currentUserRole={currentProfile?.role || 'Managing Director'}
        isOpen={isHealthOpen}
        onClose={() => setIsHealthOpen(false)}
        folderId={folderId}
      />
          <IndustrySetupWizardModal
        isOpen={showIndustryWizard}
        onClose={() => setShowIndustryWizard(false)}
        onApplyProfile={(profile) => {
          console.log('Applied profile:', profile);
        }}
      />

      <OpenBankingSyncModal isOpen={showOpenBankingModal} onClose={() => setShowOpenBankingModal(false)} />
      <TimeMachineAuditDrawer isOpen={showAuditDrawer} onClose={() => setShowAuditDrawer(false)} />

          <UniversalCSVOnboardingModal isOpen={showCSVModal} onClose={() => setShowCSVModal(false)} />
      <SyncDiagnosticsModal isOpen={showSyncModal} onClose={() => setShowSyncModal(false)} />
      <BackgroundJobWorkerModal isOpen={showComputeWorkerModal} onClose={() => setShowComputeWorkerModal(false)} />
      <EnterpriseAppConnectorModal isOpen={showConnectorsModal} onClose={() => setShowConnectorsModal(false)} />


    </main>
  );
}
