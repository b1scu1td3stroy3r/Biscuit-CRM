'use client';
import MoneyIcon from '../components/MoneyIcon';
import { MessagesSquare, MoreHorizontal, ChevronDown, Send, ShieldAlert,
  TrendingUp
} from 'lucide-react';
import { dayHere, taxWord, inUK, here } from '../packages/storage/src/country';
import ProcurementDesk from '../components/ProcurementDesk';
import OperationsDesk from '../components/OperationsDesk';
import JobsDesk from '../components/JobsDesk';
import WorkBoards from '../components/WorkBoards';
import { AppPic } from '../components/OwnApps';
import { BoardHost } from '../components/BoardItems';
import type { About } from '../packages/storage/src/boardLinks';
import { menuApps } from '../packages/storage/src/ownAppStore';
import type { WorkApp } from '../packages/storage/src/ownApps';
import Messages, { MessagesButton } from '../components/Messages';
import CallBar from '../components/CallBar';
import { startChatServices } from '../packages/storage/src/chatServices';
import { openRecord } from '../components/openRecord';
import { openOutside } from '../packages/storage/src/outsideChat';
import type { Found } from '../packages/storage/src/findAll';
import type { LinkKind, Message } from '../packages/storage/src/messages';
import WarehouseDesk from '../components/WarehouseDesk';
import TillDesk from '../components/TillDesk';
import { loadStructure } from '../packages/storage/src/approvals';
import DocumentsDesk from '../components/DocumentsDesk';
import ContractsDesk, { ContractNotice } from '../components/ContractsDesk';
import Dashboards from '../components/Dashboards';
import { TicketNotice } from '../components/TicketTargets';
import { Pipelines } from './Deals';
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
import Companies, { CompanyBadge } from '../components/Companies';
import Setups from '../components/Setups';
import { myCompanies } from '../packages/storage/src/companySwitch';
import { HOME_EVENT } from '../packages/storage/src/homeCurrencyStore';
import { savedDetails } from '../packages/storage/src/invoiceSettings';
import { isSample } from '../packages/storage/src/workspace';
import AccountingImport from '../components/AccountingImport';
import { canAccessManagerHub, canEditTaxInfo } from '../lib/permissions';
import { loadStageOverrides, applyStageOverrides, StageOverrides } from '../lib/workspaceConfig';
import WorkspaceConfigModal from '../components/WorkspaceConfigModal';
import { loadDepartmentExtraTabs, effectiveAllowedTabs, DepartmentExtraTabs } from '../lib/departmentConfig';
import DepartmentToolsModal from '../components/DepartmentToolsModal';

import { SalesPacingHUD } from '../components/SalesPacingHUD';
import SalesOrderForm from '../components/SalesOrderForm';
import LiveStockHUDModal from '../components/LiveStockHUDModal';
import LiveActivityToasts from '../components/LiveActivityToasts';
import { LeadBadge, useLeadScores } from '../components/LeadScore';
import { byScore } from '../packages/storage/src/leadScore';
import { startCollecting } from '../packages/storage/src/webFormStore';
import { startPortal } from '../packages/storage/src/portalClient';
import { startMembers } from '../packages/storage/src/memberClient';
import { startSubs } from '../packages/storage/src/subscriptionStore';
import { startCharging } from '../packages/storage/src/savedCards';
import { startAutomations } from '../packages/storage/src/automationRunner';
import { startPassingOn } from '../packages/storage/src/leadSharingStore';
import type { Area } from '../packages/storage/src/briefing';
import { startBoardRules } from '../packages/storage/src/boardRules';
import { startMailbox } from '../packages/storage/src/mailbox';
import { startApi } from '../packages/storage/src/apiDesk';
import { startWebhooks } from '../packages/storage/src/webhookSender';
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Package, 
  ShieldCheck, Zap, Database, Building2, ClipboardList, Hammer, Headphones, Calendar as CalendarIcon, 
  FileText, CheckCircle2, Loader2, FolderCheck, Plus, Search, 
  BadgeCheck, RefreshCw, ExternalLink, ChevronRight, ChevronLeft, ArrowRight, LayoutGrid, List, Clock,
  BookOpen, Copy, Mail, Check, UserCheck, Activity, DownloadCloud, Eye, EyeOff, MapPin,
  Cloud, CloudOff, Hash, Users, Download, FileSpreadsheet, AlertTriangle, AlertCircle, Timer,
  Target, RotateCcw, Laptop, Briefcase, HeartHandshake, LifeBuoy, Megaphone, Wrench, Crown,
  Lock, Phone, PhoneCall, Upload, Flame, Sparkles, LogOut, Trophy, ShoppingBasket } from 'lucide-react';
import {
  db,
  DepartmentRole,
  Contact,
  ProjectTask,
  AuditRecord,
  EmployeeProfile,
  OrgStructureType,
} from '../packages/storage/src/db';
import { syncOutboxToGoogleSheets } from '../packages/storage/src/sheetsSync';
import { findCloudBackup, googleDriveTarget, maybeAutoBackup } from '../packages/storage/src/driveBackup';
import { getMicrosoftAccessToken, disconnectMicrosoft, connectMicrosoft } from '../packages/storage/src/microsoftSync';
import { loadIdentity, saveIdentity, googleIdentity, localIdentity, fetchMicrosoftIdentity, Identity } from '../packages/storage/src/identity';
import BiscuitLogo from '../components/BiscuitLogo';
import DisplayButton, { ScreenName } from './DisplaySettings';
import { say } from '../lib/say';
import SplashPage from '../components/SplashPage';
import { migrateLegacyStock } from '../packages/storage/src/stockStore';
import { liveQuery } from 'dexie';
import { sendDueReminders } from '../packages/storage/src/invoiceChaser';
import { connectGoogle, disconnectGoogle, ensureGoogleSession, GOOGLE_CONNECTED_FLAG, GoogleSignInRedirect, purgeLegacyGoogleTokens } from '../packages/storage/src/googleSession';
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
import { moveCustomer } from '../packages/storage/src/salesStepStore';
import { boardStage } from '../packages/storage/src/pipelineStage';
import { recordWork, postWin } from '../packages/storage/src/progressionStore';
import type { WorkSource } from '../packages/storage/src/progression';
import FinanceDesk from '../components/FinanceDesk';
import ProjectBoard from '../components/ProjectBoard';
import { hydrateLocalDocs, localDocs } from '../packages/storage/src/localDocs';
import { migrateLegacyRecords } from '../packages/storage/src/recordTables';
import AutoSnapshotEngine from '../components/AutoSnapshotEngine';
import SyncDiagnosticsModal from '../components/SyncDiagnosticsModal';
import MakingDesk from '../components/MakingDesk';
import QualityDesk from '../components/QualityDesk';
import TeamForms from '../components/TeamForms';
import ManagementTools from '../components/ManagementTools';
import QuotesDesk from '../components/QuotesDesk';
import SupportCard from '../components/SupportCard';
import { ensureSelfProfile } from '../packages/storage/src/selfProfile';
import OrgRosterDesk from '../components/OrgRosterDesk';
import TelephonyDesk from '../components/TelephonyDesk';
import { keptCall } from '../packages/storage/src/liveCall';
import OnCallBar from '../components/OnCallBar';
import CallIntelligence from '../components/CallIntelligence';
import { tidyCalls } from '../packages/storage/src/callReviewStore';
import LiveChat from './LiveChat';
import InboundCallWatcher from '../components/InboundCallWatcher';
import ScamCheck from '../components/ScamCheck';
import { startTeamSync } from '../packages/storage/src/sync/teamSync';
import TeamSyncChip from '../components/TeamSyncChip';
import TeamSyncConflictBanner, { SettingsAskedBanner, ShareAccountsBanner, TeamSyncStoppedBanner } from '../components/TeamSyncConflictBanner';
import { CompanyFactsList } from '../components/CompanyDetails';
import { saveCompany } from '../packages/storage/src/companyCheck';
import { CompanyFacts, CompanyFound, companyNumber, findCompanies, inTrouble, lookUpCompany, sayStatus } from '../packages/storage/src/companyFacts';
import MarketingDesk, { leadSources } from '../components/MarketingDesk';
import DataImportWizard from '../components/DataImportWizard';
import DepartmentNewsfeed from '../components/DepartmentNewsfeed';
import LongList from './LongList';
import SignOutEverywhere, { OPEN_SIGN_OUT_EVERYWHERE } from './SignOutEverywhere';
import { KeepOffline } from './OpenOffline';
import SaveTrouble, { NewerBiscuit } from './SaveTrouble';
import { ScreenGuard } from './SafetyNet';
import DisconnectedBanner from './DisconnectedBanner';
import { UndoneBanner } from './KeptDetails';
import { customerProblems, sameCustomers, tidyCustomer } from '../packages/storage/src/customerChecks';
import { scopeContactsByOrg } from '../packages/storage/src/orgEngine';
import { randomRef } from '../packages/storage/src/refs';
import { homeSign, homeUnit } from '../packages/storage/src/homeCurrency';

declare global {
  interface Window {
    google?: any;
    gapi?: any;
  }
}

type ViewTabType = 'kanban' | 'table' | 'gantt' | 'templates' | 'hub' | 'finance' | 'roster' | 'telephony' | 'intelligence' | 'mailchimp' | 'import' | 'procurement' | 'customer-services' | 'operations' | 'it_helpdesk' | 'management' | 'quotes' | 'tasks' | 'scam-check' | 'jobs' | 'till' | 'warehouse' | 'making' | 'quality' | 'boards' | 'contracts' | 'documents' | 'forms' | 'messages' | 'dashboards' | 'customers' | 'invoices' | 'money'; // the last three belong to the simple view

const SEARCH_KEY = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘K' : 'Ctrl K';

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
    allowedTabs: ['operations', 'jobs', 'warehouse', 'making', 'quality', 'table', 'gantt', 'hub']
  },
  Procurement: {
    label: 'Procurement & Stock',
    icon: Building2,
    color: 'text-indigo-400 border-indigo-500/30 bg-indigo-500/10',
    defaultTab: 'procurement',
    allowedTabs: ['procurement', 'warehouse', 'making', 'quality', 'table', 'gantt', 'hub']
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
    icon: MoneyIcon, 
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
  const [showSyncModal, setShowSyncModal] = useState(false);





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
  const [ownPipeline, setOwnPipeline] = useState(false); // one of the business's own is on screen, not the main board
  const [showStageConfig, setShowStageConfig] = useState(false);
  useEffect(() => { loadStageOverrides().then(setStageOverrides); }, []);

  // Department tool-access customisation (IT/MD)
  const [deptExtraTabs, setDeptExtraTabs] = useState<DepartmentExtraTabs>({});
  const [showDeptTools, setShowDeptTools] = useState(false);
  useEffect(() => {
    const load = () => { loadDepartmentExtraTabs().then(setDeptExtraTabs); };
    load();
    // Team sync may have just brought in the MD's.
    window.addEventListener('biscuit-contacts-changed', load);
    return () => window.removeEventListener('biscuit-contacts-changed', load);
  }, []);

  // Sales Order Generator State
  const [salesOrderContact, setSalesOrderContact] = useState<any | null>(null);

  /** After an order is raised by hand (SalesOrderForm): move them on, tell everyone, and say what's short. */
  const orderRaised = async ({ orderNumber, shortfalls }: { orderNumber: string; shortfalls: { name: string; short: number }[] }, net: number, route: string) => {
    const customer = salesOrderContact!;
    setSalesOrderContact(null);
    await moveCustomer(customer.id!, 'Sales', senderName, `Order ${orderNumber}`).then(() => setContacts(prev => prev.map(c => c.id === customer.id ? { ...c, stage: 'Sales' } : c))).catch((err) => console.warn('The customer couldn’t be moved on', err));
    await db.newsFeed.add({
      title: `Sales order ${orderNumber} for ${customer.company || customer.name}`,
      content: `${homeSign()}${net.toFixed(2)} before ${taxWord()}, ${route === 'Invoice Terms' ? 'on account' : 'paid up front'}. It’s with Operations to pick.`,
      category: 'Sales Order', department: 'Sales', actor: senderName || 'Someone', badgeColor: 'border-sky-500/30 text-sky-300 bg-sky-500/10', createdAt: new Date().toISOString()
    }).catch((err) => console.warn(err));
    alert(shortfalls.length
      ? `Sales order ${orderNumber} saved. Not enough stock for:\n\n${shortfalls.map(s => `• ${s.name}: ${s.short} on back order`).join('\n')}\n\nThose lines will be reserved automatically when goods arrive. The rest is reserved and with Operations for picking.`
      : `Sales order ${orderNumber} saved. Stock is reserved and the order is with Operations for picking.`);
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
  /** Went back to their call while the page was still loading, so the screen they start on mustn't replace it. */
  const wentToCall = useRef(false);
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
  /** Who's on the phone, when taking a payment from the call screen. Forgotten on leaving Finance. */
  const [payFor, setPayFor] = useState<{ id: number; name: string } | null>(null);
  useEffect(() => { if (viewModeWanted !== 'finance') setPayFor(null); }, [viewModeWanted]);

  const [isCommandOpen, setIsCommandOpen] = useState(false);
  const [isHealthOpen, setIsHealthOpen] = useState(false);
  const [isStockHUDOpen, setIsStockHUDOpen] = useState(false);
  const [showCompanies, setShowCompanies] = useState(false);
  const [showSetups, setShowSetups] = useState(false);
  // Joined a team that keeps its books in another currency: labels already on the page need it too.
  useEffect(() => { const again = () => window.setTimeout(() => window.location.reload(), 1500); window.addEventListener(HOME_EVENT, again); return () => window.removeEventListener(HOME_EVENT, again); }, []);
  // After restoring a backup, the name is in the records but not yet in this browser's settings.
  const [, nameKnown] = useState(0);
  useEffect(() => {
    savedDetails().then(({ values }) => {
      if (!values.name || isSample() || localStorage.getItem('biscuit_crm_company_name') === values.name) return;
      localStorage.setItem('biscuit_crm_company_name', values.name);
      nameKnown((n) => n + 1);
    }).catch(() => {});
  }, []);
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
  const [searchResults, setSearchResults] = useState<CompanyFound[]>([]);
  const [isSearching, setIsSearching] = useState(false);

  const [isTaskModalOpen, setIsTaskModalOpen] = useState(false);
  const [newTask, setNewTask] = useState({
    title: '',
    companyName: '',
    startDate: dayHere(),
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
  // Shown to everyone once it's switched on in Business set-up.
  const [hasTill, setHasTill] = useState(false);
  useEffect(() => {
    const shop = liveQuery(loadStructure).subscribe({ next: (s) => setHasTill(!!s.till), error: () => {} });
    return () => shop.unsubscribe();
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
        const generatedAcc = randomRef('ACC');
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
      if (!wentToCall.current) setViewMode(DEPARTMENT_CONFIG[startDept].defaultTab);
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
        if (!wentToCall.current) setViewMode(DEPARTMENT_CONFIG[next.role].defaultTab);
      }
      // A new or cleared browser: offer the backup before anything is written over it.
      findCloudBackup(googleDriveTarget(accessToken, ws.driveFolderId)).catch(() => {});
    } catch (wsErr) {
      console.warn('Workspace provisioning fallback:', wsErr);
      provisionedRef.current = false;
      setSignInError('Signed in with Google, but Biscuit CRM could not set up your workspace. Try again.');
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
  useEffect(() => (identity ? startPassingOn() : undefined), [!!identity]);
  useEffect(() => (identity ? startSubs() : undefined), [!!identity]);
  // Saved cards, for people who can take payments, on a computer with Stripe connected.
  useEffect(() => (identity && (department === 'MD' || department === 'Finance') ? startCharging(() => loadData()) : undefined), [!!identity, department]); // eslint-disable-line react-hooks/exhaustive-deps
  // The same for boards (Boards → Automations), as whoever's signed in.
  useEffect(() => (identity && currentProfile?.id != null ? startBoardRules(currentProfile) : undefined), [!!identity, currentProfile?.id, currentProfile?.tier, currentProfile?.department]);

  // Messages to other apps (Marketing → Automations → Tell other apps). Nothing is sent until someone switches one on.
  useEffect(() => (identity ? startWebhooks() : undefined), [!!identity]);
  useEffect(() => (identity ? startApi() : undefined), [!!identity]);
  useEffect(() => (identity ? startMailbox(() => loadIdentity()?.name || 'Biscuit CRM') : undefined), [!!identity]);
  useEffect(() => (identity ? startChatServices() : undefined), [!!identity]);

  // Enquiries from website forms (Marketing → Website forms). Nothing is fetched without a relay and a form.
  useEffect(() => (identity ? startCollecting() : undefined), [!!identity]);

  // Customers' own pages (Customer Services → Customer portal). Nothing is sent without a portal connected.
  useEffect(() => (identity ? startPortal() : undefined), [!!identity]);
  useEffect(() => (identity ? startMembers() : undefined), [!!identity]);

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

  const signOutEverywhere = () => { window.dispatchEvent(new Event(OPEN_SIGN_OUT_EVERYWHERE)); };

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
      org_approved: 'Biscuit CRM is now approved for your whole organisation. Colleagues can sign in without asking an admin.',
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
            if (!wentToCall.current) setViewMode(DEPARTMENT_CONFIG[dept].defaultTab);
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
  /** The call that's going on. Its screen is kept, out of sight, while they do something else. */
  const [onCall, setOnCall] = useState<{ name: string; startedAt: number } | null>(null);
  // A call going on when the page was refreshed: TelephonyDesk picks it back up.
  useEffect(() => { const k = keptCall(); if (k) setOnCall({ name: k.name, startedAt: k.startedAt }); }, []);
  const [ticketsAsked, setTicketsAsked] = useState(0);
  /** A message to go straight to, from a search or a pop-up. */
  const [firstMessage, setFirstMessage] = useState<{ room: string; id?: string; doc?: string } | null>(null);
  const [firstDashboard, setFirstDashboard] = useState<string | null>(null);
  /** Apps people have made (ownApps.ts): the ones in this person's menu, and the one that's open. */
  const [ownApps, setOwnApps] = useState<WorkApp[]>([]);
  const [ownApp, setOwnApp] = useState<string | null>(null);
  useEffect(() => {
    if (!currentProfile) return setOwnApps([]);
    const s = liveQuery(() => menuApps(currentProfile)).subscribe({ next: setOwnApps, error: () => setOwnApps([]) });
    return () => s.unsubscribe();
  }, [currentProfile]);
  useEffect(() => { if (viewMode !== 'boards') setOwnApp(null); }, [viewMode]);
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
      : a === 'tickets' ? (has('customer-services') ? 'customer-services' : null) : a === 'documents' ? 'documents' : a === 'social' ? (has('mailchimp') ? 'mailchimp' : null) : a === 'team' ? (canAccessManagerHub(currentProfile) ? 'management' : null) : 'boards';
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
    setPickedCompany(null); setCompanyNote('');
    setSearchQuery('');
    setIsModalOpen(true);
  };

  const handleUpdateSenderName = (name: string) => {
    setSenderName(name);
    localStorage.setItem('biscuit_crm_sender_name', name);
  };

  const [companyNote, setCompanyNote] = useState('');
  const [pickedCompany, setPickedCompany] = useState<CompanyFacts | null>(null);
  const searchCompaniesHouse = async () => {
    if (!searchQuery.trim()) return;
    setIsSearching(true); setCompanyNote(''); setPickedCompany(null); setSearchResults([]);
    try {
      const found = await findCompanies(searchQuery);
      setSearchResults(found);
      if (!found.length) setCompanyNote('No company with that name. Sole traders and most partnerships aren’t on the register, so just fill it in below.');
    } catch (err: any) { setCompanyNote(err.message); } finally { setIsSearching(false); }
  };
  const selectCompany = async (item: CompanyFound) => {
    setIsSearching(true); setCompanyNote('');
    try {
      const f = await lookUpCompany(item.number);
      setNewContact(prev => ({ ...prev, company: f.name, crn: f.number, billingAddress: f.address || item.address }));
      setPickedCompany(f); setSearchResults([]);
    } catch (err: any) { setCompanyNote(err.message); } finally { setIsSearching(false); }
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
      const dateStr = dayHere(now);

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
    // The number may have been changed since it was looked up.
    if (pickedCompany && pickedCompany.number === companyNumber(newContact.crn)) await saveCompany(newId as number, pickedCompany, senderName || 'Someone').catch(console.warn);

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
    say(`${newContact.company || newContact.name} saved`);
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
  const callSees = { money: seesMoney, quotes: isMD || allowedTabs.includes('quotes'), jobs: isMD || allowedTabs.includes('jobs') };
  const seesDashboards = seesMoney || canAccessManagerHub(currentProfile);
  const messagesButton = <MessagesButton on={viewMode === 'messages'} onOpen={(m) => openMessage(m)} />;
  const openMessage = (m?: Message) => { if (m) setFirstMessage({ room: m.room, id: m.id }); setFinanceTab(undefined); goTo('messages'); };
  /** The records messages can link to: only the kinds this person has a screen for. */
  const linkKinds: LinkKind[] = [
    'customer',
    ...(seesMoney ? (['invoice'] as const) : []), ...(isMD || allowedTabs.includes('quotes') ? (['quote'] as const) : []), ...(isMD || allowedTabs.includes('jobs') ? (['job'] as const) : []),
    ...(isMD || allowedTabs.includes('customer-services') ? (['ticket'] as const) : []), ...(isMD || allowedTabs.includes('procurement') ? (['purchase'] as const) : []),
    ...(isMD || allowedTabs.includes('operations') ? (['order'] as const) : []), ...(canAccessManagerHub(currentProfile) ? (['approval'] as const) : []),
  ];
  const openLinked = (kind: LinkKind, row: any) => {
    if (kind === 'customer') return setSelectedDealForDrawer(row);
    openRecord(kind, row.id);
    if (kind === 'ticket') setTicketsAsked((n) => n + 1);
    setFinanceTab(undefined);
    goTo(kind === 'invoice' ? (simple ? 'invoices' : 'finance') : kind === 'quote' ? 'quotes' : kind === 'job' ? 'jobs' : kind === 'ticket' ? 'customer-services' : kind === 'order' ? 'operations' : kind === 'approval' ? 'management' : 'procurement');
  };
  /** From a board to what one of its columns points at, for the kinds this person has a screen for. */
  const openRow = (kind: About, id: string | number): (() => void) | undefined => {
    if (kind === 'customer') { const c = contacts.find((x) => x.id === id); return c && (() => setSelectedDealForDrawer(c)); }
    if (!(isMD || (kind === 'job' ? allowedTabs.includes('jobs') : allowedTabs.includes('procurement') || allowedTabs.includes('finance')))) return undefined;
    return () => { openRecord(kind, String(id)); setFinanceTab(undefined); goTo(kind === 'job' ? 'jobs' : 'procurement'); };
  };
  /** And back again. */
  const openBoardItem = (boardId: string, itemId: string) => { setSelectedDealForDrawer(null); openRecord('boardItem', `${boardId}:${itemId}`); goTo('boards'); };
  const openRoom = (room: string) => { setFirstMessage({ room }); goTo('messages'); };
  const openFound = (f: Found) => {
    if (f.type === 'record') return openLinked(f.kind, f.row);
    if (f.type === 'message') return openMessage(f.message);
    if (f.type === 'chatDoc') { setFirstMessage({ room: f.room, doc: f.id }); return goTo('messages'); }
    if (f.type !== 'task') openRecord(f.type, f.id);
    goTo(f.type === 'task' ? 'tasks' : f.type === 'page' ? 'hub' : 'documents');
  };
  /** Prices and terms, so the same people as the money, and managers. */
  const seesContracts = seesDashboards;
  const CurrentDeptIcon = DEPARTMENT_CONFIG[department].icon;

  const businessName = isSample() ? 'Sample business' : localStorage.getItem('biscuit_crm_company_name') || '';
  const more = (label: string, view: ViewTabType, text?: string): MoreItem => ({ label, text, view, onPick: () => { setFinanceTab(undefined); goTo(view); } });
  const moreScreens: { title: string; items: MoreItem[]; wide?: boolean }[] = [
    ...(ownApps.length ? [{ title: 'Your apps', wide: true, items: ownApps.map((a): MoreItem => ({ label: a.name, text: a.about, view: `boards:${a.id}`, onPick: () => { setOwnApp(a.id); goTo('boards'); } })) }] : []),
    { title: 'Selling', items: [
      ...(hasTill ? [more('Till', 'till', 'Sell over the counter, for cash or card')] : []),
      more('Jobs', 'jobs', 'Book work, photos, signatures and hours'),
      more('Calls', 'telephony', 'Dial, and log what was said'),
      { label: 'Call Intelligence', text: 'How calls went, coaching, and deals at risk', view: 'intelligence', onPick: () => { setCallToOpen(null); goTo('intelligence'); } },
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
      more('Quality', 'quality', 'What went wrong, why, and whether the fix worked'),
      { label: 'Stock levels', onPick: () => setIsStockHUDOpen(true) },
      more('Full accounts', 'finance', `Ledger, bills, bank and ${taxWord()}`),
    ] },
    { title: 'Your business', items: [
      ...(seesDashboards ? [more('Dashboards', 'dashboards', 'Sales, profit, stock and work side by side')] : []),
      more('Messages', 'messages', 'Talk to your team, about any customer, job or invoice'),
      { label: 'Apps and boards', text: 'Vehicles, vacancies, sites: track anything', view: 'boards', onPick: () => { setOwnApp(null); goTo('boards'); } },
      ...(seesContracts ? [more('Contracts', 'contracts', 'Write, sign, and know before one renews')] : []),
      more('Forms', 'forms', 'Checks, requests and reports your team fills in'),
      more('Documents', 'documents', 'Insurance, certificates and forms, before they run out'),
      more('Import data', 'import', 'From a spreadsheet, Xero or QuickBooks'),
      ...(canAccessManagerHub(currentProfile) ? [{ ...more('Business set-up', 'management', 'Quote rules and kinds of order'), onPick: () => { openRecord('setup', ''); setFinanceTab(undefined); goTo('management'); } }] : []),
      more('Add your team', 'roster', 'When you take someone on'),
      more('Rota, leave, handbook and training', 'hub'),
      ...(isSample() ? [] : [{ label: 'Your companies', text: 'Run more than one, kept completely apart', onPick: () => setShowCompanies(true) }]),
      ...(!isSample() && canAccessManagerHub(currentProfile) ? [{ label: 'Set-ups to reuse', text: 'Save how this one’s set up, and start another from it', onPick: () => setShowSetups(true) }] : []),
      { label: 'Share with your team', text: 'Team sync', onPick: () => setShowSyncModal(true) },
      more('Scam check', 'scam-check', 'Not sure about an email or call?'),
      more('Help and support', 'it_helpdesk'),
      { label: 'Show everything', text: 'Every department’s screens. Come back any time.', onPick: () => chooseView('full') },
      { label: 'Sign out', onPick: handleSignOut },
      ...(isSample() ? [] : [{ label: 'Sign out everywhere', text: 'If a computer’s been lost or stolen', onPick: signOutEverywhere }]),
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

  const screenName = (viewMode === 'boards' && ownApps.find((a) => a.id === ownApp)?.name) || ({ kanban: 'Pipeline', table: 'All customers', quotes: 'Quotes', invoices: 'Invoices', customers: 'Customers', money: 'Money', tasks: 'Tasks', management: 'Management', hub: 'Employee Hub', roster: 'Your team', finance: 'Finance', procurement: 'Suppliers and purchase orders', 'customer-services': 'Customer service' } as Record<string, string>)[viewMode]
    || moreScreens.flatMap((g) => g.items).find((i) => i.view === viewMode)?.label || 'Screen';

  return (
    <BoardHost.Provider value={{ me: currentProfile, open: openBoardItem }}>
    <main className={simple ? 'simple max-w-6xl mx-auto px-4 pt-5 pb-28 md:px-6 md:py-8' : 'max-w-[1540px] mx-auto px-6 py-8'}>
      <ScreenName name={screenName} />
      <SampleBanner onLeave={handleSignOut} />
      <Companies open={showCompanies} onClose={() => setShowCompanies(false)} onSetups={isSample() ? undefined : () => { setShowCompanies(false); setShowSetups(true); }} />
      {showSetups && <Setups onClose={() => setShowSetups(false)} />}
      {simple ? (
        <>
          <SimpleNav view={viewMode === 'finance' && financeTab ? 'money' : viewMode === 'boards' && ownApp ? `boards:${ownApp}` : viewMode} business={businessName} badge={!isSample() && myCompanies().length > 1 ? <CompanyBadge onOpen={() => setShowCompanies(true)} /> : null} online={isOnline} onOpen={(v) => { setFinanceTab(undefined); setViewMode(v as ViewTabType); window.scrollTo(0, 0); }} more={moreScreens}>
            {/* Backups and restore. Mounted in both views, because it also makes the automatic ones. */}
            <TeamSyncChip onOpen={() => setShowSyncModal(true)} />
            <AutoSnapshotEngine />
            {messagesButton}
          </SimpleNav>
          {!isSample() && <GettingStarted identity={identity} onOpen={handleSetupStep} />}
          <div ref={screenRef} id="content" tabIndex={-1} className="scroll-mt-20" />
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
            {!isSample() && <CompanyBadge always onOpen={() => setShowCompanies(true)} />}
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
                <Crown className="w-3.5 h-3.5 text-amber-400" /> View as:
              </span>
              <select aria-label="Department to view as"
                value={department}
                onChange={(e) => handleSelectDepartment(e.target.value as DepartmentRole)}
                className="bg-slate-950 text-amber-300 font-semibold text-xs border border-amber-500/30 rounded-lg px-2.5 py-1 focus:outline-hidden focus:ring-1 focus:ring-amber-400 cursor-pointer"
              >
                <option value="MD">👑 MD (Executive All-Access)</option>
                <option value="Sales">💼 Sales Division</option>
                <option value="Operations">🔧 Operations & Dispatch</option>
                <option value="Procurement">🏢 Procurement & Stock Intake</option>
                <option value="Customer Services">🎧 Customer Services & Support</option>
                <option value="Finance">{homeUnit()} Finance & Billing</option>
                <option value="HR">🤍 HR & People</option>
                <option value="Marketing">📢 Marketing & Outreach</option>
                <option value="IT">💻 IT & Systems</option>
              </select>
              <button onClick={() => chooseView('simple')} className="whitespace-nowrap text-[11px] text-slate-400 hover:text-slate-200 underline">Simple view</button>
              <button onClick={handleSignOut} className="whitespace-nowrap text-[11px] text-slate-500 hover:text-slate-300 underline">Sign out</button>
            {!isSample() && <button onClick={signOutEverywhere} title="If a computer’s been lost or stolen" className="whitespace-nowrap text-[11px] text-slate-500 hover:text-slate-300 underline">Sign out everywhere</button>}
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
            {!isSample() && <button onClick={signOutEverywhere} title="If a computer’s been lost or stolen" className="whitespace-nowrap text-[11px] text-slate-500 hover:text-slate-300 underline">Sign out everywhere</button>}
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
              title="Show or hide where your Drive files are kept"
            >
              {showDriveDetails ? <EyeOff className="w-3.5 h-3.5 text-sky-400" /> : <Eye className="w-3.5 h-3.5 text-slate-400" />}
              <span>{showDriveDetails ? 'Hide Drive details' : 'Drive details'}</span>
            </button>
          )}

          <button
            onClick={() => setIsCommandOpen(true)}
            aria-label={`Search, ${SEARCH_KEY}`}
            className="flex items-center gap-2 bg-slate-900 border border-slate-800 hover:border-slate-700 px-3 py-1.5 rounded-lg text-xs text-slate-400 transition"
          >
            <Search className="w-3.5 h-3.5" />
            <kbd className="text-[10px] bg-slate-800 text-slate-300 px-1.5 py-0.5 rounded-sm border border-slate-700">{SEARCH_KEY}</kbd>
          </button>
          <DisplayButton />
          {messagesButton}
          {/* Backups and restore (Google Drive / OneDrive) */}
          <TeamSyncChip onOpen={() => setShowSyncModal(true)} />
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
              <Flame className="w-3.5 h-3.5 text-amber-500 animate-pulse" /> Your level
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
                className="absolute right-0 mt-2 w-56 max-h-[75vh] overflow-y-auto rounded-xl bg-slate-900 border border-slate-800 shadow-2xl py-2 z-50 backdrop-blur-md"
                onMouseLeave={() => setToolsMenuOpen(false)}
              >
                <button aria-current={viewMode === 'table' ? 'page' : undefined}
                  onClick={() => { setViewMode('table'); setToolsMenuOpen(false); }}
                  className={`w-full text-left px-4 py-2 text-xs flex items-center gap-2 hover:bg-slate-800/80 transition ${
                    viewMode === 'table' ? 'text-amber-400 font-bold bg-slate-800/50' : 'text-slate-300'
                  }`}
                >
                  <List className="w-3.5 h-3.5 text-slate-400" /> Table Master View ({contacts.length})
                </button>

                <button aria-current={viewMode === 'tasks' ? 'page' : undefined}
                  onClick={() => { setViewMode('tasks'); setToolsMenuOpen(false); }}
                  className={`w-full text-left px-4 py-2 text-xs flex items-center gap-2 hover:bg-slate-800/80 transition ${
                    viewMode === 'tasks' ? 'text-amber-400 font-bold bg-slate-800/50' : 'text-slate-300'
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5 text-slate-400" /> Tasks
                </button>

                {seesDashboards && (
                  <button aria-current={viewMode === 'dashboards' ? 'page' : undefined}
                    onClick={() => { setViewMode('dashboards'); setToolsMenuOpen(false); }}
                    className={`w-full text-left px-4 py-2 text-xs flex items-center gap-2 hover:bg-slate-800/80 transition ${
                      viewMode === 'dashboards' ? 'text-amber-400 font-bold bg-slate-800/50' : 'text-slate-300'
                    }`}
                  >
                    <TrendingUp className="w-3.5 h-3.5 text-slate-400" /> Dashboards
                  </button>
                )}

                <button aria-current={viewMode === 'boards' && !ownApp ? 'page' : undefined}
                  onClick={() => { setOwnApp(null); setViewMode('boards'); setToolsMenuOpen(false); }}
                  className={`w-full text-left px-4 py-2 text-xs flex items-center gap-2 hover:bg-slate-800/80 transition ${
                    viewMode === 'boards' && !ownApp ? 'text-amber-400 font-bold bg-slate-800/50' : 'text-slate-300'
                  }`}
                >
                  <List className="w-3.5 h-3.5 text-slate-400" /> Apps and boards
                </button>
                {ownApps.length > 0 && <div role="group" aria-label="Your apps" className="my-2 border-y border-slate-800 py-2">
                  <p className="px-4 pb-1 text-[11px] font-semibold text-slate-400">Your apps</p>
                  {ownApps.map((a) => <button key={a.id} aria-current={viewMode === 'boards' && ownApp === a.id ? 'page' : undefined} onClick={() => { setOwnApp(a.id); setViewMode('boards'); setToolsMenuOpen(false); }}
                    className={`flex w-full items-center gap-2 px-4 py-2 text-left text-xs transition hover:bg-slate-800/80 ${viewMode === 'boards' && ownApp === a.id ? 'bg-slate-800/50 font-bold text-amber-400' : 'text-slate-300'}`}><span className="shrink-0 text-slate-400"><AppPic icon={a.icon} className="h-3.5 w-3.5" /></span> <span className="truncate">{a.name}</span></button>)}
                </div>}

                {seesContracts && (
                  <button aria-current={viewMode === 'contracts' ? 'page' : undefined}
                    onClick={() => { setViewMode('contracts'); setToolsMenuOpen(false); }}
                    className={`w-full text-left px-4 py-2 text-xs flex items-center gap-2 hover:bg-slate-800/80 transition ${
                      viewMode === 'contracts' ? 'text-amber-400 font-bold bg-slate-800/50' : 'text-slate-300'
                    }`}
                  >
                    <FileText className="w-3.5 h-3.5 text-slate-400" /> Contracts
                  </button>
                )}

                <button aria-current={viewMode === 'documents' ? 'page' : undefined}
                  onClick={() => { setViewMode('documents'); setToolsMenuOpen(false); }}
                  className={`w-full text-left px-4 py-2 text-xs flex items-center gap-2 hover:bg-slate-800/80 transition ${
                    viewMode === 'documents' ? 'text-amber-400 font-bold bg-slate-800/50' : 'text-slate-300'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5 text-slate-400" /> Documents
                </button>
                <button aria-current={viewMode === 'forms' ? 'page' : undefined}
                  onClick={() => { setViewMode('forms'); setToolsMenuOpen(false); }}
                  className={`w-full text-left px-4 py-2 text-xs flex items-center gap-2 hover:bg-slate-800/80 transition ${
                    viewMode === 'forms' ? 'text-amber-400 font-bold bg-slate-800/50' : 'text-slate-300'
                  }`}
                >
                  <ClipboardList className="w-3.5 h-3.5 text-slate-400" /> Forms
                </button>

                {(isMD || allowedTabs.includes('gantt')) && (
                  <button aria-current={viewMode === 'gantt' ? 'page' : undefined}
                    onClick={() => { setViewMode('gantt'); setToolsMenuOpen(false); }}
                    className={`w-full text-left px-4 py-2 text-xs flex items-center gap-2 hover:bg-slate-800/80 transition ${
                      viewMode === 'gantt' ? 'text-amber-400 font-bold bg-slate-800/50' : 'text-slate-300'
                    }`}
                  >
                    <CalendarIcon className="w-3.5 h-3.5 text-slate-400" /> Gantt & Milestones ({tasks.length})
                  </button>
                )}

                <button aria-current={viewMode === 'templates' ? 'page' : undefined}
                  onClick={() => { setViewMode('templates'); setToolsMenuOpen(false); }}
                  className={`w-full text-left px-4 py-2 text-xs flex items-center gap-2 hover:bg-slate-800/80 transition ${
                    viewMode === 'templates' ? 'text-amber-400 font-bold bg-slate-800/50' : 'text-slate-300'
                  }`}
                >
                  <BookOpen className="w-3.5 h-3.5 text-slate-400" /> Quick actions
                </button>

                {(isMD || allowedTabs.includes('telephony')) && (
                  <button aria-current={viewMode === 'telephony' ? 'page' : undefined}
                    onClick={() => { setViewMode('telephony'); setToolsMenuOpen(false); }}
                    className={`w-full text-left px-4 py-2 text-xs flex items-center gap-2 hover:bg-slate-800/80 transition ${
                      viewMode === 'telephony' ? 'text-amber-400 font-bold bg-slate-800/50' : 'text-slate-300'
                    }`}
                  >
                    <Phone className="w-3.5 h-3.5 text-slate-400" /> CTI Telephony & Dialing
                  </button>
                )}

                {(isMD || allowedTabs.includes('telephony')) && (
                  <button aria-current={viewMode === 'intelligence' ? 'page' : undefined}
                    onClick={() => { setCallToOpen(null); setViewMode('intelligence'); setToolsMenuOpen(false); }}
                    className={`w-full text-left px-4 py-2 text-xs flex items-center gap-2 hover:bg-slate-800/80 transition ${
                      viewMode === 'intelligence' ? 'text-amber-400 font-bold bg-slate-800/50' : 'text-slate-300'
                    }`}
                  >
                    <Sparkles className="w-3.5 h-3.5 text-slate-400" /> Call Intelligence
                  </button>
                )}

                {(isMD || allowedTabs.includes('mailchimp')) && (
                  <button aria-current={viewMode === 'mailchimp' ? 'page' : undefined}
                    onClick={() => { setViewMode('mailchimp'); setToolsMenuOpen(false); }}
                    className={`w-full text-left px-4 py-2 text-xs flex items-center gap-2 hover:bg-slate-800/80 transition ${
                      viewMode === 'mailchimp' ? 'text-amber-400 font-bold bg-slate-800/50' : 'text-slate-300'
                    }`}
                  >
                    <Send className="w-3.5 h-3.5 text-slate-400" /> Marketing & Campaigns
                  </button>
                )}
                <button aria-current={viewMode === 'scam-check' ? 'page' : undefined}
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
      <div ref={screenRef} role="navigation" aria-label="Screens" className="scroll-mt-20 flex bg-slate-900/90 border border-slate-800 rounded-xl p-1 gap-0.5 mb-6 shadow-xs overflow-x-auto [scrollbar-width:none] md:flex-wrap">
        {allowedTabs.includes('kanban') && (
          <button
            onClick={() => setViewMode('kanban')} aria-current={viewMode === 'kanban' ? 'page' : undefined}
            className={`px-2.5 py-2 text-xs font-semibold rounded-lg flex shrink-0 items-center gap-1.5 whitespace-nowrap transition ${viewMode === 'kanban' ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-slate-200'}`}
          >
            <LayoutGrid className="w-3.5 h-3.5" /> Pipeline
          </button>
        )}

        {(!isMD && allowedTabs.includes('telephony')) && (
          <button
            onClick={() => setViewMode('telephony')} aria-current={viewMode === 'telephony' ? 'page' : undefined}
            className={`px-2.5 py-2 text-xs font-semibold rounded-lg flex shrink-0 items-center gap-1.5 whitespace-nowrap transition ${viewMode === 'telephony' ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-slate-200'}`}
          >
            <Phone className="w-3.5 h-3.5 text-sky-400" /> Phone
          </button>
        )}

        {(!isMD && allowedTabs.includes('mailchimp')) && (
          <button
            onClick={() => setViewMode('mailchimp')} aria-current={viewMode === 'mailchimp' ? 'page' : undefined}
            className={`px-2.5 py-2 text-xs font-semibold rounded-lg flex shrink-0 items-center gap-1.5 whitespace-nowrap transition ${viewMode === 'mailchimp' ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-slate-200'}`}
          >
            <Megaphone className="w-3.5 h-3.5 text-purple-400" /> Marketing
          </button>
        )}

        {(isMD || allowedTabs.includes('quotes')) && (
          <button
            onClick={() => setViewMode('quotes')} aria-current={viewMode === 'quotes' ? 'page' : undefined}
            className={`px-2.5 py-2 text-xs font-semibold rounded-lg flex shrink-0 items-center gap-1.5 whitespace-nowrap transition ${viewMode === 'quotes' ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-slate-200'}`}
          >
            <FileText className="w-3.5 h-3.5 text-amber-400" /> Quotes
          </button>
        )}

        {(isMD || allowedTabs.includes('jobs')) && (
          <button
            onClick={() => setViewMode('jobs')} aria-current={viewMode === 'jobs' ? 'page' : undefined}
            className={`px-2.5 py-2 text-xs font-semibold rounded-lg flex shrink-0 items-center gap-1.5 whitespace-nowrap transition ${viewMode === 'jobs' ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-slate-200'}`}
          >
            <CalendarIcon className="w-3.5 h-3.5 text-sky-400" /> Jobs
          </button>
        )}

        {(isMD || allowedTabs.includes('finance')) && (
          <button
            onClick={() => { setFinanceTab(undefined); setViewMode('finance'); }} aria-current={viewMode === 'finance' ? 'page' : undefined}
            className={`px-2.5 py-2 text-xs font-semibold rounded-lg flex shrink-0 items-center gap-1.5 whitespace-nowrap transition ${viewMode === 'finance' ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-slate-200'}`}
          >
            <MoneyIcon className={`w-3.5 h-3.5 ${viewMode === 'finance' ? '' : 'text-emerald-400'}`} /> Finance
          </button>
        )}

        {(isMD || allowedTabs.includes('finance') || allowedTabs.includes('procurement')) && (
          <button
            onClick={() => setViewMode('procurement')} aria-current={viewMode === 'procurement' ? 'page' : undefined}
            className={`px-2.5 py-2 text-xs font-semibold rounded-lg flex shrink-0 items-center gap-1.5 whitespace-nowrap transition ${viewMode === 'procurement' ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-slate-200'}`}
          >
            <Building2 className={`w-3.5 h-3.5 ${viewMode === 'procurement' ? '' : 'text-indigo-400'}`} /> Procurement
          </button>
        )}

        {(isMD || department === 'Customer Services' || allowedTabs.includes('customer-services')) && (
          <button
            onClick={() => setViewMode('customer-services' as any)} aria-current={viewMode === 'customer-services' ? 'page' : undefined}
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
            onClick={() => setViewMode('till')} aria-current={viewMode === 'till' ? 'page' : undefined}
            className={`px-4 py-2 text-xs font-semibold rounded-lg flex shrink-0 items-center gap-2 whitespace-nowrap transition ${viewMode === 'till' ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-slate-200'}`}
          >
            <ShoppingBasket className="w-3.5 h-3.5 text-emerald-400" /> Till
          </button>
        )}

        {(isMD || allowedTabs.includes('making')) && (
          <button
            onClick={() => setViewMode('making')} aria-current={viewMode === 'making' ? 'page' : undefined}
            className={`px-4 py-2 text-xs font-semibold rounded-lg flex shrink-0 items-center gap-2 whitespace-nowrap transition ${viewMode === 'making' ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-slate-200'}`}
          >
            <Hammer className="w-3.5 h-3.5 text-indigo-400" /> Making
          </button>
        )}

        {(isMD || allowedTabs.includes('quality')) && (
          <button
            onClick={() => setViewMode('quality')} aria-current={viewMode === 'quality' ? 'page' : undefined}
            className={`px-4 py-2 text-xs font-semibold rounded-lg flex shrink-0 items-center gap-2 whitespace-nowrap transition ${viewMode === 'quality' ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-slate-200'}`}
          >
            <BadgeCheck className="w-3.5 h-3.5 text-indigo-400" /> Quality
          </button>
        )}

        {(isMD || allowedTabs.includes('warehouse')) && (
          <button
            onClick={() => setViewMode('warehouse')} aria-current={viewMode === 'warehouse' ? 'page' : undefined}
            className={`px-4 py-2 text-xs font-semibold rounded-lg flex shrink-0 items-center gap-2 whitespace-nowrap transition ${viewMode === 'warehouse' ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-slate-200'}`}
          >
            <Building2 className="w-3.5 h-3.5 text-indigo-400" /> Warehouse
          </button>
        )}

        {(isMD || department === 'Operations' || allowedTabs.includes('operations')) && (
          <button
            onClick={() => setViewMode('operations' as any)} aria-current={viewMode === 'operations' ? 'page' : undefined}
            className={`px-2.5 py-2 text-xs font-semibold rounded-lg flex shrink-0 items-center gap-1.5 whitespace-nowrap transition ${
              viewMode === ('operations' as any)
                ? 'bg-amber-500 text-slate-950 font-bold'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Wrench className="w-3.5 h-3.5 text-purple-400" /> Operations
          </button>
        )}

        <button aria-current={viewMode === 'messages' ? 'page' : undefined}
          onClick={() => openMessage()}
          className={`px-2.5 py-2 text-xs font-semibold rounded-lg flex shrink-0 items-center gap-1.5 whitespace-nowrap transition ${viewMode === 'messages' ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-slate-200'}`}
        >
          <MessagesSquare className="w-3.5 h-3.5" /> Messages
        </button>

        {(isMD || allowedTabs.includes('hub')) && (
          <button
            onClick={() => setViewMode('hub')} aria-current={viewMode === 'hub' ? 'page' : undefined}
            className={`px-2.5 py-2 text-xs font-semibold rounded-lg flex shrink-0 items-center gap-1.5 whitespace-nowrap transition ${viewMode === 'hub' ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-slate-200'}`}
          >
            <Users className="w-3.5 h-3.5" /> Employee Hub
          </button>
        )}

        {/* IT Operations & Incident Desk */}
        {(isMD || isIT || currentProfile?.department === 'IT' || allowedTabs?.includes('it_helpdesk')) && (
          <button
            onClick={() => setViewMode('it_helpdesk' as any)} aria-current={viewMode === 'it_helpdesk' ? 'page' : undefined}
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
            onClick={() => setViewMode('management' as any)} aria-current={viewMode === 'management' ? 'page' : undefined}
            className={`px-2.5 py-2 text-xs font-semibold rounded-lg flex shrink-0 items-center gap-1.5 whitespace-nowrap transition ${
              viewMode === 'management' ? 'bg-amber-500 text-slate-950 font-bold shadow-md shadow-amber-500/20' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Trophy className="w-3.5 h-3.5" /> Management
          </button>
        )}

        {(isMD || isIT) && (
          <button
            onClick={() => setViewMode('roster')} aria-current={viewMode === 'roster' ? 'page' : undefined}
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
            onClick={() => setViewMode('import')} aria-current={viewMode === 'import' ? 'page' : undefined}
            className={`px-2.5 py-2 text-xs font-semibold rounded-lg flex shrink-0 items-center gap-1.5 whitespace-nowrap transition ${viewMode === 'import' ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-slate-200'}`}
          >
            <Upload className="w-3.5 h-3.5 text-amber-400" /> Import data
          </button>
        )}
      </div>
      <div id="content" tabIndex={-1} />
      </>)}

      {/* Item 45: Cross-Department Live Stock HUD Modal */}
      <LiveStockHUDModal
        currentUser={currentProfile}
        isOpen={isStockHUDOpen}
        onClose={() => setIsStockHUDOpen(false)}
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

      {!isSample() && <SignOutEverywhere onSignOut={handleSignOut} />}
      <NewerBiscuit />
      <KeepOffline />
      <SaveTrouble />
      {/* Team sync conflicts need a person's decision: say so on every screen */}
      <DisconnectedBanner />
      <UndoneBanner />
      <TeamSyncStoppedBanner onReview={() => setShowSyncModal(true)} />
      <SettingsAskedBanner onReview={() => setShowSyncModal(true)} />
      <ShareAccountsBanner onReview={() => setShowSyncModal(true)} />
      <TeamSyncConflictBanner onReview={() => setShowSyncModal(true)} />

      {/* Incoming call pop-ups on every screen, once the relay is connected in Telephony */}
      <CallBar />
      <InboundCallWatcher contacts={contacts} onOpenContact={(c) => setSelectedDealForDrawer(c)} currentUser={senderName} />

      {/* Website chats on every screen, once a form with live chat is published */}
      <LiveChat contacts={contacts} onOpenContact={(c) => setSelectedDealForDrawer(c)} currentUser={senderName} />

      {/* From here to the pop-ups, one screen that can't be drawn doesn't take the rest with it. */}
      <ScreenGuard on={viewMode} name={screenName}>
      {/* Screen: Telephony & CTI */}
      {(viewMode === 'telephony' || onCall) && (isMD || allowedTabs.includes('telephony')) && (
        <div hidden={viewMode !== 'telephony'}>
        <TelephonyDesk
          contacts={contacts}
          onOpenContact={(c) => setSelectedDealForDrawer(c)}
          currentUser={senderName}
          me={currentProfile}
          onOpenReview={(id) => { setCallToOpen(id); setViewMode('intelligence'); }}
          sees={callSees}
          onLive={setOnCall}
          onQuote={callSees.quotes ? (c) => { setQuoteFor(c.id ?? null); goTo('quotes'); } : undefined}
          onInvoice={seesMoney ? (c) => { setNewInvoice({ for: c.id }); goTo(simple ? 'invoices' : 'finance'); } : undefined}
          onPayment={seesMoney ? (c) => { setPayFor(c.id != null ? { id: c.id, name: c.company || c.name } : null); setFinanceTab('payments'); goTo('finance'); } : undefined}
        />
        </div>
      )}
      {onCall && viewMode !== 'telephony' && <OnCallBar call={onCall} onBack={() => { wentToCall.current = true; goTo('telephony'); }} />}

      {/* Screen: Call Intelligence. For anyone who makes calls. */}
      {viewMode === 'intelligence' && (isMD || allowedTabs.includes('telephony')) && (
        <CallIntelligence me={currentProfile} contacts={contacts} openId={callToOpen} onOpenContact={(c) => setSelectedDealForDrawer(c)} />
      )}

      {/* Screen: Scam check. For everyone: anybody can be sent one. */}
      {viewMode === 'scam-check' && <ScamCheck />}

      {/* Screen: Marketing (campaigns from your own mailbox) */}
      {viewMode === 'mailchimp' && (isMD || allowedTabs.includes('mailchimp')) && (
        <MarketingDesk money={seesMoney} me={{ id: currentProfile?.id, name: currentProfile?.name || senderName || 'Marketing', department: isMD ? 'MD' : currentProfile?.department ?? department ?? 'Marketing' }} by={currentProfile?.name || senderName || 'Marketing'} contacts={contacts} onDataChanged={loadData} onOpenContact={setSelectedDealForDrawer} />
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
            onTalk={openRoom}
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
          payFor={payFor}
          onEveryone={() => setPayFor(null)}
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
        <QuotesDesk onOpenContact={setSelectedDealForDrawer} money={isMD || allowedTabs.includes('finance')} me={currentProfile} contacts={contacts} onAddCustomer={(added) => handleOpenAddModal('Lead', added)} simple={simple} startFor={quoteFor} onStarted={() => setQuoteFor(null)} onBookJob={isMD || allowedTabs.includes('jobs') ? (id) => { setQuoteToBook(id); goTo('jobs'); } : undefined} />
      )}

      {/* Screen: Jobs */}
      {viewMode === 'jobs' && (isMD || allowedTabs.includes('jobs')) && (
        <JobsDesk fromQuote={quoteToBook} onFromQuote={() => setQuoteToBook(null)} me={currentProfile} seesCosts={isMD || department === 'Finance' || canAccessManagerHub(currentProfile)} />
      )}

      {/* Screen: Making */}
      {viewMode === 'quality' && (isMD || allowedTabs.includes('quality')) && <QualityDesk by={currentProfile?.name || senderName || ''} />}
      {viewMode === 'making' && (isMD || allowedTabs.includes('making')) && <MakingDesk by={currentProfile?.name || senderName || ''} seesCosts={isMD || department === 'Finance' || canAccessManagerHub(currentProfile)} />}

      {/* Screen: Till. For everyone, once it's switched on in Business set-up. */}
      {viewMode === 'till' && hasTill && <TillDesk by={currentProfile?.name || senderName || ''} seesDays={seesMoney || canAccessManagerHub(currentProfile)} />}

      {/* Screen: Warehouse */}
      {viewMode === 'warehouse' && (isMD || allowedTabs.includes('warehouse')) && <WarehouseDesk by={currentProfile?.name || senderName || ''} />}

      {/* Screen: Boards. Open to everyone; each board says who it's for. */}
      {viewMode === 'boards' && <WorkBoards me={currentProfile} appId={ownApp} onApp={setOwnApp} openRow={openRow} dashboards={seesDashboards ? { money: seesMoney, onOpen: (id) => { setFirstDashboard(id); goTo('dashboards'); } } : undefined} />}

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
          <Pipelines contacts={scopedContacts} me={currentProfile?.name || senderName || ''} all={isMD} contracts={seesContracts} onOpenContact={setSelectedDealForDrawer} onChoose={setOwnPipeline} />
          <section aria-label="Customers" className={`${ownPipeline ? 'hidden' : 'grid'} grid-cols-1 md:grid-cols-7 gap-3 mb-8`}>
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
                  <LongList items={colContacts} step={50}>{(some) => some.map(c => {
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
                            <span role="img" aria-label="Synced" className="w-1.5 h-1.5 rounded-full bg-emerald-400" title="Synced" />
                          ) : (
                            <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" role="img" aria-label="Waiting to sync" title="Outbox Queued" />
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
                  })}</LongList>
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
              <LongList items={contacts} columns={6}>{(some) => some.map((c) => (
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
              ))}</LongList>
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
          <InvoicesDesk contacts={contacts} onContactUpdated={() => { loadData(); triggerDebouncedSync(); }} canEdit canConnect={canEditTaxInfo(currentProfile)} startNew={newInvoice} onStarted={() => setNewInvoice(null)} />
        </section>
      )}
      {viewMode === 'money' && <SimpleMoney onInvoices={() => goTo('invoices')} onOpen={(tab) => { setFinanceTab(tab); goTo('finance'); }} />}

      {/* Text to put in with a shortcut. Every department writes to people, so everyone has it. */}
      {viewMode === 'templates' && <QuickActions me={currentProfile} manages={isMD || canAccessManagerHub(currentProfile)} />}

      </ScreenGuard>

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

            {/* Companies House only knows UK companies. */}
            {inUK() && <div className="mb-4 p-3.5 bg-slate-950/60 rounded-xl border border-slate-800/80">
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
                  {searchResults.map((item) => (
                    <button type="button" key={item.number} disabled={isSearching} onClick={() => selectCompany(item)} className="block w-full p-2 rounded-sm text-left hover:bg-slate-800 text-xs">
                      <b className="font-semibold text-slate-200">{item.name}</b> <span className={inTrouble(item.status) ? 'text-rose-300' : 'text-slate-400'}>{sayStatus(item.status)}</span>
                      <span className="block text-slate-400 text-[11px]">{item.address}</span>
                    </button>
                  ))}
                </div>
              )}
              {companyNote && <p role="status" className="mt-2 text-xs text-slate-300">{companyNote}</p>}
              {pickedCompany && <div className="mt-2 rounded-lg border border-slate-800 bg-slate-950 p-3"><CompanyFactsList facts={pickedCompany} /></div>}
            </div>}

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
                      <optgroup label="Other">{leadSources().map(s => <option key={s} value={s}>{s}</option>)}</optgroup>
                    </select>
                  </label>
                  <label className="block text-xs font-semibold text-slate-400">Likely value ({homeUnit()})
                    <input
                      type="number"
                      min={0}
                      value={newContact.dealValue || ''}
                      onChange={(e) => setNewContact(prev => ({ ...prev, dealValue: Number(e.target.value) }))}
                      className={customerField}
                    />
                  </label>
                  <label className="block text-xs font-semibold text-slate-400">{here().companyNumber}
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
      <ScreenGuard on={String(selectedDealForDrawer?.id ?? '')} name="This customer" onClose={() => setSelectedDealForDrawer(null)}>
      <DealDetailDrawer
        contact={contacts.find(c => c.id === selectedDealForDrawer?.id) ?? selectedDealForDrawer}
        isOpen={Boolean(selectedDealForDrawer)}
        onClose={() => setSelectedDealForDrawer(null)}
        onAdvanceStage={advanceStage}
        onMoveTo={moveTo}
        currentUser={senderName}
        me={currentProfile}
        sees={callSees}
        onOrder={isMD || allowedTabs.includes('quotes') ? (c) => { setSelectedDealForDrawer(null); setSalesOrderContact(c); } : undefined}
        onTalk={currentProfile?.id != null ? (c) => { void openOutside(currentProfile, c.id!).then((room) => { setSelectedDealForDrawer(null); openRoom(room); }).catch((e) => alert(e instanceof Error ? e.message : String(e))); } : undefined}
        onContactUpdated={() => {
          loadData();
          triggerDebouncedSync();
        }}
      />
      </ScreenGuard>

      <QuickType me={currentProfile} contacts={contacts} seesMoney={seesMoney} onManage={() => { setSelectedDealForDrawer(null); goTo('templates'); }} onChanged={loadData} />

      {/* Command Palette & Health Wizard */}
      <CommandPalette
        isOpen={isCommandOpen}
        onClose={() => setIsCommandOpen(false)}
        kinds={linkKinds}
        money={seesMoney}
        onSelectView={(mode) => setViewMode(mode)}
        onOpenNewContact={() => handleOpenAddModal('Prospect')}
        onOpenNewMilestone={() => setIsTaskModalOpen(true)}
        onOpenNewTemplate={() => goTo('templates')}
        onOpenFound={openFound}
      />

      {salesOrderContact && <SalesOrderForm key={salesOrderContact.id} contact={salesOrderContact} by={senderName} me={currentProfile} onClose={() => setSalesOrderContact(null)} onRaised={orderRaised} />}

      <HealthWizard
        currentUserRole={currentProfile?.role || 'Managing Director'}
        isOpen={isHealthOpen}
        onClose={() => setIsHealthOpen(false)}
        folderId={folderId}
      />


      <SyncDiagnosticsModal isOpen={showSyncModal} onClose={() => setShowSyncModal(false)} />


    </main>
    </BoardHost.Provider>
  );
}
