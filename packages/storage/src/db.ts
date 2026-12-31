
export interface MutationDeltaRecord {
  id: string;
  timestamp: number;
  nodeId: string;
  tableName: string;
  entityId: string;
  operation: 'PUT' | 'DELETE';
  payload: any;
  applied: boolean;
}


export interface OrganisationRecord {
  id: string;
  name: string;
  currency: string;
  country: string;
  isParent: boolean;
  registrationNumber?: string;
  intercompanyAccountCode?: string;
}

export interface IntercompanyEliminationRecord {
  id: string;
  date: string;
  entityAId: string;
  entityBId: string;
  description: string;
  amount: number;
  eliminated: boolean;
}

export interface CloudBackupConfig {
  id: string;
  provider: 's3' | 'cloudflare_r2' | 'backblaze';
  endpoint: string;
  bucketName: string;
  accessKeyId: string;
  secretAccessKey: string;
  autoSyncMinutes: number;
  lastSyncedAt?: string;
}


export interface BillOfMaterialRecord {
  id: string;
  parentSku: string;
  componentSku: string;
  quantityRequired: number;
  leadTimeDays: number;
}

export interface CryptographicSignedDoc {
  id: string;
  documentTitle: string;
  signerName: string;
  signerEmail: string;
  sha256Hash: string;
  signatureDataUrl: string;
  timestamp: string;
  status: 'Legally Sealed' | 'Pending';
}


export interface FixedAssetRecord {
  id: string;
  name: string;
  category: 'Equipment' | 'Vehicles' | 'Computers & IT' | 'Leasehold' | 'Fixtures & Fittings';
  purchaseDate: string;
  costBasis: number;
  salvageValue: number;
  usefulLifeYears: number;
  method: 'Straight Line' | 'Reducing Balance';
  accumulatedDepreciation: number;
  currentBookValue: number;
  lastDepreciationDate?: string;
}

export interface ThreeWayMatchRecord {
  id: string;
  purchaseOrderId: string;
  goodsReceiptId: string;
  billId: string;
  supplierName: string;
  poAmount: number;
  grnAmount: number;
  billAmount: number;
  variancePct: number;
  status: 'Matched' | 'Tolerance Exception' | 'Quantity Mismatch' | 'Price Mismatch';
  approved: boolean;
  matchedAt: string;
  /** Set when the bill is exported in a Bacs payment batch, so it can't be paid twice. */
  bacsBatchRef?: string;
  bacsExportedAt?: string;
}


export interface ProjectRecord {
  id: string;
  name: string;
  department: string;
  status: 'Planning' | 'In Progress' | 'On Hold' | 'Completed';
  startDate: string;
  targetDate: string;
  owner: string;
  priority: 'Low' | 'Medium' | 'High' | 'Critical';
  budget?: number;
  createdAt: string;
}

export interface TaskRecord {
  id: string;
  projectId: string;
  title: string;
  assignee: string;
  status: 'Backlog' | 'In Progress' | 'Review' | 'Done';
  dueDate: string;
  priority: 'Low' | 'Medium' | 'High' | 'Critical';
  progress: number;
  createdAt: string;
}


export interface InventoryItem {
  id?: number;
  sku: string;
  name: string;
  category: string;
  binLocation: string;
  onHand: number;
  reserved: number;
  availableToSell: number;
  reorderPoint?: number;
  /** How many to order when it runs low. */
  reorderQty?: number;
  status: 'Healthy' | 'Low Stock' | 'Critical';
  unitPrice?: number;
  /** The VAT charged when it's sold. Standard if nobody has said. */
  vatCode?: import('./vat').VatCode;
  /** What it costs to buy (for purchase orders and stock value). */
  unitCost?: number;
  preferredVendor?: string;
  /** Hold deliveries of this until someone has checked them (qualityChecks.ts). */
  checkOnArrival?: boolean;
  /** The manufacturer's barcode, or your own. */
  barcode?: string;
  /** Follow it by batch, or by each one's serial number (warehouse.ts). */
  tracks?: import('./warehouse').Tracks;
  /** The shelf people pick it from, how low that can get, and what to fill it to (warehouseRounds.ts). */
  pickPlace?: string;
  pickMin?: number;
  pickFill?: number;
  /** Customers with ordering switched on can order it in the portal (portalShop.ts). */
  offered?: boolean;
  /** A random name for it in the portal, so its stock code never goes there. */
  orderKey?: string;
  /** What it costs in the shop, VAT included (till.ts). */
  tillPrice?: number;
  updatedAt: string;
  /** Team sync's ID for this item, the same on every device. */
  syncId?: string;
  /** Stock from before movement history began. Shared, so every device works out the same count (sync/stockCounts.ts). */
  countStart?: { onHand: number; reserved: number };
  /** The business's own fields (ownFields.ts). */
  customFields?: Record<string, any>;
}



export interface JournalEntry {
  id?: number;
  entryDate: string;
  reference: string;
  memo: string;
  debitAccount: string;
  creditAccount: string;
  amount: number;
  linkedEntityId?: number;
  linkedEntityType?: 'contact' | 'order' | 'po';
  reconciled: boolean;
  createdAt: string;
  /** VAT treatment of the bank line this entry came from (see vat.ts). */
  vatCode?: import('./vat').VatCode;
  vatRate?: number;
  /** The VAT-inclusive amount of the whole bank line. */
  grossAmount?: number;
  /** What this entry records, which entries were made with it, and its place among them (postings.ts). */
  source?: string;
  posting?: string;
  line?: number;
  /** Services bought from abroad also count as a sale in box 6 of the VAT return, though nothing was sold. */
  box6?: number;
  /** The posting this one cancels or puts back. */
  undoes?: string;
}

export interface BankStatementLine {
  id?: number;
  date: string;
  description: string;
  amount: number;
  type: 'DEBIT' | 'CREDIT';
  matchedJournalId?: number;
  status: 'PENDING' | 'RECONCILED' | 'IGNORED';
  /** For skipping lines already imported (bankMatch.ts). */
  fingerprint?: string;
  /** What this line paid, once matched. */
  matchedTo?: { kind: 'invoice' | 'payable' | 'posted'; id?: string; label: string };
  importedAt?: string;
}
import { watchSaves } from './saveTrouble';
import { addressNote } from './addressNote';
import { inMoney, MONEY_TABLES, needBooks } from './inMoney';
import { loadedDatabaseName } from './workspace';
import Dexie, { Table } from 'dexie';

export type CloudProvider = 'google' | 'microsoft' | 'local';
export type DepartmentRole = 'Sales' | 'Operations' | 'Procurement' | 'Customer Services' | 'Finance' | 'HR' | 'Marketing' | 'IT' | 'MD';
export type StaffHierarchyTier = 'Staff' | 'Team Leader' | 'Assistant Manager' | 'Manager' | 'Director';
export type OrgStructureType = 'Linear' | 'Hierarchical' | 'Matrix';
export type ClearanceLevel = 1 | 2 | 3 | 4 | 5; // 1: IC, 2: Team Lead, 3: Dept Head, 4: Director, 5: Executive/MD

export interface CustomPrivileges {
  canViewTeamPipelines?: boolean;
  canViewFinancials?: boolean;
  canApproveLeave?: boolean;
  canAuditActivity?: boolean;
  canReallocateAccounts?: boolean;
  // Granular capability overrides decoupled from department names
  canRunPayroll?: boolean;         // Enables running payroll (assigned to HR or Finance)
  canApproveRefunds?: boolean;     // CS refund authorization sign-off
  canDispatchWms?: boolean;        // Warehouse pick, pack & dispatch actions
  canIssuePO?: boolean;            // Procurement supplier purchase order generation
  canManageRoster?: boolean;       // IT/HR staff tier management & offboarding
  allowedViewTabs?: string[];      // Explicit tab overrides (e.g. ['kanban', 'hub'])
}

export interface EmployeeProfile {
  id?: number;
  name: string;
  email?: string;
  role: string;
  department: DepartmentRole;
  tier: StaffHierarchyTier;
  status: 'Active' | 'On Leave' | 'Dormant';
  xp: number;
  level: number;
  /** All XP ever earned, across ladders (xp restarts at a promotion). */
  lifetimeXp?: number;
  dealsClosed: number;
  handoverActive: boolean;

  // Organizational Topology & Hierarchy
  clearanceLevel?: ClearanceLevel;
  primaryManagerId?: number;         // Hierarchical direct report
  matrixManagerIds?: number[];       // Matrix dotted-line managers
  assignedProjectIds?: string[];     // Matrix project allocations
  customPrivileges?: CustomPrivileges;

  // HR Company Directory & Professional Profiles
  phoneExtension?: string;
  companyPhone?: string;
  linkedInUrl?: string;
  duolingoProfile?: string;
  openLearnProfile?: string;
  credlyProfile?: string;
}

export interface WhiteboardNote {
  id?: number;
  title?: string;
  author: string;
  department?: DepartmentRole;
  content: string;
  createdAt: string;
  color?: string;
  [key: string]: any;
}

export interface LeaveRequest {
  id?: number;
  employeeName: string;
  employeeId?: number;
  department: DepartmentRole;
  leaveType?: string;
  startDate: string;
  endDate: string;
  days: number;
  reason?: string;
  status: 'Pending' | 'Approved' | 'Declined';
  reviewedBy?: string;
  reviewedAt?: string;
  notes?: string;
  calendarEventId?: string;
  createdAt?: string;
  [key: string]: any;
}

export type ITTicketCategory = 'Hardware' | 'Software' | 'Network' | 'Access/RBAC' | 'Workstation' | 'Security';
export type ITTicketPriority = 'P1-Critical' | 'P2-High' | 'P3-Medium' | 'P4-Low';
export type ITTicketStatus = 'Triage' | 'In Progress' | 'Waiting on User' | 'Resolved' | 'Closed';

export interface ITTicketAuditLog {
  timestamp: string;
  actor: string;
  action: string;
  details?: string;
}

export interface ITTicket {
  id?: number;
  ticketNumber: string;
  title: string;
  description: string;
  category: ITTicketCategory;
  priority: ITTicketPriority;
  status: ITTicketStatus;
  requesterName: string;
  requesterEmail: string;
  requesterDepartment: DepartmentRole;
  assignedTechId?: number;
  assignedTechName?: string;
  resolutionNotes?: string;
  slaBreached?: boolean;
  targetResolutionHours: number;
  history: ITTicketAuditLog[];
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string;
  closedAt?: string;
}

export type InternalTicketType = 'IT' | 'HR';
export interface InternalTicket {
  id?: number;
  ticketNumber: string;
  type: InternalTicketType;
  category: string;
  subject: string;
  details: string;
  priority: 'Low' | 'Medium' | 'High' | 'Urgent';
  status: 'Open' | 'In Review' | 'Resolved' | 'Closed';
  requesterName: string;
  requesterEmail: string;
  requesterDepartment: DepartmentRole;
  assignedTo?: string;
  resolutionNotes?: string;
  createdAt: string;
  updatedAt: string;
}

/** A customer's problem or question, handled by Customer Services (customerTickets.ts). */
export type CustomerTicketStatus = 'New' | 'Ongoing' | 'Disputed' | 'Resolved';
export interface CustomerTicket {
  id: string;
  ticketNumber: string;
  contactId?: number;
  customerName: string;
  company?: string;
  accountNumber?: string;
  type: 'General' | 'Complaint' | 'Delivery Delay' | 'Damaged Item' | 'Invoice Query';
  priority: 'Urgent' | 'High' | 'Normal';
  status: CustomerTicketStatus;
  description: string;
  assignedTo?: string;
  history: { at: string; by: string; text: string }[];
  openedAt: string;
  updatedAt: string;
  /** The first time someone got back to them. */
  repliedAt?: string;
  /** Times spent waiting for the customer, when the clock stops. The last is still going if it has no end. */
  waits?: { from: string; to?: string }[];
  /** If it came back after being resolved. */
  reopenedAt?: string;
  resolvedAt?: string;
}

export type KPIHorizon = 'Daily' | 'Weekly' | 'Monthly';
export type KPIMetric = 
  | 'deals_closed' 
  | 'revenue_booked' 
  | 'calls_logged' 
  | 'outbound_dials'
  | 'avg_outbound_call_duration'
  | 'decision_makers_spoken'
  | 'max_phone_answer_time_sec'
  | 'max_ticket_response_time_min'
  | 'max_refunds_requested'
  | 'tickets_resolved' 
  | 'slas_met' 
  | 'custom';

export interface TeamKPI {
  id?: number;
  managerId: number;
  managerName: string;
  targetScope: 'Team' | 'Individual';
  targetEmployeeId?: number;
  targetEmployeeName?: string;
  department: DepartmentRole;
  horizon: KPIHorizon;
  metric: KPIMetric;
  title: string;
  targetValue: number;
  unit: string;
  startDate: string;
  endDate: string;
  createdAt: string;
  notes?: string;
}

export interface CompanySetting {
  id?: string;
  key: string;
  value: any;
  updatedAt: string;
}

export type IndustryVertical = 
  | 'general' 
  | 'design_agency' 
  | 'pharma_healthcare' 
  | 'financial_services' 
  | 'education_provider' 
  | 'charity_nonprofit'
  | 'construction'
  | 'insurance'
  | 'veterinary'
  | 'museums_sports';

export interface IndustryModulesConfig {
  industry: IndustryVertical;
  enableMhraCompliance: boolean;
  enableFcaCompliance: boolean;
  enableOfqualCompliance: boolean;
  enableCreativeSignoffs: boolean;
  enableGiftAid: boolean;
  /** Gift Aid needs both: see giftAid.ts. */
  giftAidBody?: 'charity' | 'trust' | 'casc';
  giftAidReference?: string;
  // Focus Group additions
  enableInsuranceSchedules?: boolean;        // Insurance policy terms, underwriting & renewal schedules
  enableVeterinaryRecords?: boolean;         // Veterinary pet / patient records (breed, microchip, vaccinations)
  enableSportsMuseumMemberships?: boolean;   // Museums & Sports season passes, memberships & gift-aid admission
  updatedAt: string;
  configuredBy?: string;
}

export interface Contact {
  customFields?: Record<string, any>;
  id?: number;
  accountNumber: string;
  name: string;
  company?: string;
  crn?: string;
  email: string;
  phone?: string;
  website?: string;
  accountManager?: string;
  ownerId?: number;                  // Direct linkage to EmployeeProfile.id
  secondaryAssigneeIds?: number[];   // Matrix co-management
  billingAddress?: string;
  /** The tax rate this customer's lines start on, if it isn't the usual one (taxRates.ts). */
  taxCode?: string;
  shippingAddress?: string;
  /** The day that last changed. Kept by every way of changing it: see addressNote.ts. */
  addressChangedOn?: string;
  /** They buy as a business and can order in the portal. */
  ordering?: { by: string; at: string };
  stage: 'Prospect' | 'Lead' | 'Callback' | 'Sales' | 'Procurement' | 'Logistics' | 'Customer Service' | 'Winback';
  dealValue?: number;
  invoiceStatus?: 'Draft' | 'Sent' | 'Issued' | 'Paid' | 'Overdue';
  invoiceNumber?: string;
  invoiceDate?: string;
  paymentMethod?: string;
  synced?: boolean;
  cloudOrigin?: CloudProvider;
  syncHash?: string;
  isDeleted?: boolean;
  deletedAt?: string;
  /** When it was added here. Missing on customers from before December 2026 and imported ones. */
  createdAt?: string;
  updatedAt?: string;
  internalNotes?: string;
  mailchimpStatus?: 'Synced' | 'Pending' | 'Excluded';
  /** Marketing consent (marketing.ts). */
  marketingConsent?: 'opted_in' | 'soft_opt_in' | 'opted_out' | 'unknown';
  consentSource?: string;
  consentAt?: string;
  /** When someone recorded that they've had the price, said they'll order and raised no objections. Empty if that changed. */
  saidYesAt?: string;
  /** They asked not to be rung to be sold to. Campaigns leave them out. */
  noCalls?: { at: string; by: string };
  /** Where the lead came from: a campaign code or a source such as Website. */
  leadSource?: string;
  leadCampaignId?: string;
  /** The last time somebody got in touch because they might leave (customerHealth.ts). */
  checkedIn?: { at: string; by: string; note: string };
  /** Competitors you're up against for this customer now (competitors.ts). */
  rivals?: string[];
  /** Who sent them (referrals.ts): a customer, and their name, or only a name. */
  referredById?: number;
  referredBy?: string;
  /** The partner who's paid for them, and from when (partners.ts). */
  partnerId?: string;
  partnerOn?: string;
  /** Set when Biscuit gave them to someone by itself (leadSharing.ts): who, when, why, and who had them before. */
  sharedOut?: { to: string; at: string; why: string; had?: string[] };
  /** What whoever sent them was given for it. */
  referralReward?: { amount: number; at: string; by: string; note?: string };
  [key: string]: any;
}

export interface ProjectTask {
  id?: number;
  title: string;
  companyName: string;
  startDate: string;
  endDate: string;
  progress: number;
  googleCalendarEventId?: string;
}

export interface StoredTemplate {
  id?: number;
  category: string;
  title: string;
  subject: string;
  body: string;
  lastUsed?: string;
}

export interface AuditRecord {
  id?: number;
  timestamp: string;
  actor: string;
  action: string;
  entityId: string;
  details: string;
  synced?: boolean;
  cloudOrigin?: CloudProvider;
  syncHash?: string;
  isDeleted?: boolean;
  deletedAt?: string;
}

export interface OutboxItem {
  id?: number;
  type: 'INSERT' | 'UPDATE' | 'DELETE';
  table: string;
  payload: any;
  timestamp: number;
}

export interface NewsItem {
  id?: number;
  title: string;
  content: string;
  category: string;
  department: DepartmentRole | 'Company-Wide';
  actor: string;
  badgeColor?: string;
  createdAt: string;
  reactions?: Record<string, number>;
  /** Team announcements: shown to this manager's reports (and the manager). */
  teamOf?: number;
  /** Announcements stay at the front until this date. */
  pinnedUntil?: string;
  /** What it is about (the deal, for a win), so it's only announced once. */
  ref?: string;
  /** Who it is about (level-ups, wins), for linking to their profile. */
  subjectId?: number;
}

/** A card on the project board (Projects screen). */
export interface BoardTask {
  id: string;
  projectId: string;
  title: string;
  assignee: string;
  status: 'Backlog' | 'In Progress' | 'Review' | 'Done';
  startDate: string;
  dueDate: string;
  priority: 'Low' | 'Medium' | 'High' | 'Critical';
  progress: number;
  dependencies: string[];
  durationDays: number;
  /** Hours of work it should take, for planning people's weeks. */
  hours?: number;
}

/** One XP award. `key` stops the same event paying twice (e.g. 'invoice_paid:INV-0042'). */
export interface XpEvent {
  id?: number;
  key: string;
  employeeId: number;
  employeeName: string;
  amount: number;
  source: import('./progression').XpSource;
  reason: string;
  awardedBy?: string;
  createdAt: string;
}

export interface CallLog {
  id?: number;
  contactId: number;
  contactName: string;
  companyName?: string;
  phoneNumber: string;
  callerName: string;
  direction: 'Outbound' | 'Inbound';
  durationSeconds: number;
  outcome: 'Spoke with DM' | 'Left Voicemail' | 'Gatekeeper Block' | 'Busy / No Answer' | 'Wrong Number' | 'Scam Call';
  notes: string;
  timestamp: string;
  /** Kinds of thing that came up that put the deal at risk (callReview.ts). Never what was said. */
  risks?: string[];
  /** The calling campaign it was part of (callCampaigns.ts). */
  campaignId?: string;
}

export interface ComplianceCertificate {
  id?: number;
  employeeId: number;
  employeeName: string;
  department: string;
  certificationName: string; // e.g., 'MHRA Good Distribution Practice (GDP)', 'Information Governance & Caldicott'
  issuingBody: string;       // e.g., 'MHRA', 'CPD Standards Office', 'Internal Compliance'
  completedDate: string;
  expiryDate: string;
  status: 'Active' | 'Expiring Soon' | 'Expired';
  certificateRef?: string;
  notes?: string;
  createdAt: string;
}

export interface GiftAidClaim {
  id?: number;
  donorName: string;
  donorAddress: string;
  donorPostcode: string;
  donationAmount: number;
  claimAmount: number; // 25% reclaimable
  donationDate: string;
  declarationConfirmed: boolean;
  status: 'Pending Submission' | 'Submitted to HMRC' | 'Reclaimed & Settled';
  hmrcBatchReference?: string;
  createdAt: string;
}

export class BiscuitDB extends Dexie {
  contacts!: Table<Contact, number>;
  inventory!: Table<InventoryItem, number>;
  journalEntries!: Table<JournalEntry, number>;
  bankLines!: Table<BankStatementLine, number>;
  projects!: Table<ProjectTask, number>;
  templates!: Table<StoredTemplate, number>;
  auditLogs!: Table<AuditRecord, number>;
  employees!: Table<EmployeeProfile, number>;
  outbox!: Table<OutboxItem, number>;
  newsFeed!: Table<NewsItem, number>;
  leaveRequests!: Table<LeaveRequest, number>;
  holidays!: Table<LeaveRequest, number>;
  callLogs!: Table<CallLog, number>;
  whiteboardNotes!: Table<WhiteboardNote, number>;
  settings!: Table<CompanySetting, string>;
  itTickets!: Table<ITTicket, number>;
  internalTickets!: Table<InternalTicket, number>;
  customerTickets!: Table<CustomerTicket, string>;
  teamKpis!: Table<TeamKPI, number>;
  complianceCertificates!: Table<ComplianceCertificate, number>;
  giftAidClaims!: Table<GiftAidClaim, number>;
  localDocs!: Table<{ key: string; value: string; updatedAt: string }, string>;
  syncState!: Table<{ key: string; value: unknown; updatedAt: string }, string>;
  invoices!: Table<import('./invoicing').Invoice, string>;
  /** Part of people's pay, so never shared by team sync. */
  commission!: Table<import('./commission').CommissionRow, string>;
  partners!: Table<import('./partners').Partner, string>;
  partnerPay!: Table<import('./partners').PartnerPay, string>;
  pointsUsed!: Table<import('./loyalty').PointsUsed, string>;
  clockings!: Table<import('./clock').Clocking, string>;
  orgGoals!: Table<import('./orgGoals').OrgGoal, string>;
  goalChecks!: Table<import('./orgGoals').GoalCheck, string>;
  processes!: Table<import('./processes').Process, string>;
  spaces!: Table<import('./spaces').Space, string>;
  spaceBookings!: Table<import('./spaces').SpaceBooking, string>;
  shiftSwaps!: Table<import('./shiftSwaps').ShiftSwap, string>;
  benefits!: Table<import('./benefits').Benefit, string>;
  /** What people would be paid, and what they've been given. Never shared by team sync. */
  plannedJobs!: Table<import('./plannedJobs').PlannedJob, string>;
  /** What staff said, with nothing about who. Never shared by team sync. */
  staffSurveys!: Table<import('./staffSurveys').StaffSurvey, string>;
  staffAnswers!: Table<import('./staffSurveys').StaffAnswer, string>;
  benefitsHeld!: Table<import('./benefits').Held, string>;
  projectCosts!: Table<import('./projectCosts').ProjectCost, string>;
  faults!: Table<import('./faults').Fault, string>;
  goodsBack!: Table<import('./goodsBack').GoodsBack, string>;
  itItems!: Table<import('./itRegister').ItItem, string>;
  securityIncidents!: Table<import('./itRegister').Incident, string>;
  peopleChecklists!: Table<import('./peopleOps').PeopleChecklist, string>;
  complianceRecords!: Table<import('./peopleOps').ComplianceRecord, string>;
  campaigns!: Table<import('./marketing').Campaign, string>;
  marketingSuppressions!: Table<import('./marketing').Suppression, string>;
  socialPosts!: Table<import('./socialPosts').SocialPost, string>;
  socialPics!: Table<import('./socialPosts').SocialPic, string>;
  tillSales!: Table<import('./till').TillSale, string>;
  tillShifts!: Table<import('./till').TillShift, string>;
  recipes!: Table<import('./making').Recipe, string>;
  makes!: Table<import('./making').Make, string>;
  stations!: Table<import('./making').Station, string>;
  stockPlaces!: Table<import('./warehouse').StockPlace, string>;
  stockMovements!: Table<import('./stock').StockMovement, string>;
  xpEvents!: Table<XpEvent, number>;
  tasks!: Table<BoardTask, string>;
  quotes!: Table<import('./quoting').Quote, string>;
  approvals!: Table<import('./approvals').ApprovalRequest, string>;
  oneToOnes!: Table<import('./management').OneToOne, string>;
  appraisals!: Table<import('./appraisals').Appraisal, string>;
  documents!: Table<import('./documents').Doc, string>;
  docFiles!: Table<import('./documents').DocFile, string>;
  handbook!: Table<import('./handbook').Page, string>;
  handbookReads!: Table<import('./handbook').PageRead, string>;
  goals!: Table<import('./management').Goal, string>;
  boards!: Table<import('./whiteboard').Board, string>;
  trainingModules!: Table<import('./training').TrainingModule, string>;
  trainingAssignments!: Table<import('./training').TrainingAssignment, string>;
  happenings!: Table<import('./happenings').Happening, string>;
  guests!: Table<import('./happenings').Guest, string>;
  customerMail!: Table<import('./mailbox').Mail, string>;
  website!: Table<import('./website').SiteRow, string>;
  webPages!: Table<import('./website').WebPage, string>;
  webPics!: Table<import('./website').WebPic, string>;
  trainingPics!: Table<import('./courses').TrainingPic, string>;
  automations!: Table<import('./automation').Automation, string>;
  automationRuns!: Table<import('./automation').AutomationRun, string>;
  webhooks!: Table<import('./webhooks').Webhook, string>;
  webhookSends!: Table<import('./webhooks').WebhookSend, string>;
  webForms!: Table<import('./webForms').WebForm, string>;
  enquiries!: Table<import('./webFormStore').Enquiry, string>;
  fixedAssets!: Table<import('./fixedAssets').FixedAsset, string>;
  jobs!: Table<import('./jobs').Job, string>;
  jobPhotos!: Table<import('./jobs').JobPhoto, string>;
  surveys!: Table<import('./surveys').Survey, string>;
  shifts!: Table<import('./rota').Shift, string>;
  hireItems!: Table<import('./hire').HireItem, string>;
  hires!: Table<import('./hire').Hire, string>;
  portalReplies!: Table<import('./portalReplies').PortalReply, string>;
  portalAccess!: Table<import('./portalClient').PortalAccess, string>;
  surveyInvites!: Table<import('./surveyStore').SurveyInvite, string>;
  surveyResponses!: Table<import('./surveyStore').SurveyResponse, string>;
  customerCourses!: Table<import('./memberClient').OwnCourse, string>;
  courseAccess!: Table<import('./memberClient').CourseAccess, string>;
  courseGrants!: Table<import('./memberClient').CourseGrant, string>;
  adSpend!: Table<import('./adSpend').AdSpend, string>;
  adLinks!: Table<import('./adSpend').AdLink, string>;
  courseFiles!: Table<import('./courseFiles').CourseFilePart, string>;
  courseSales!: Table<import('./courseMoney').SoldCourse, string>;
  courseAsks!: Table<import('./memberClient').CourseAsk, string>;
  funnels!: Table<import('./funnels').Funnel, string>;
  reviewPlaces!: Table<import('./reviews').ReviewPlace, string>;
  reviewAsks!: Table<import('./reviews').ReviewAsk, string>;
  publicReviews!: Table<import('./reviews').PublicReview, string>;
  equipment!: Table<import('./equipment').Equipment, string>;
  equipmentLog!: Table<import('./equipment').EquipmentLog, string>;
  qualityChecks!: Table<import('./qualityChecks').QualityCheck, string>;
  teamForms!: Table<import('./teamForms').TeamForm, string>;
  deals!: Table<import('./deals').Deal, string>;
  portalOrders!: Table<import('./portalShop').OrderRequest, string>;
  workBoards!: Table<import('./workBoards').WorkBoard, string>;
  privateRows!: Table<import('./privateAppStore').PrivateRow, string>;
  boardPics!: Table<import('./boardPicStore').BoardPic, string>;
  workApps!: Table<import('./ownApps').WorkApp, string>;
  customerGroups!: Table<import('./customerGroups').CustomerGroup, string>;
  helpArticles!: Table<import('./helpArticles').HelpArticle, string>;
  helpSite!: Table<import('./helpArticles').HelpSite, string>;
  workItems!: Table<import('./workBoards').WorkItem, string>;
  staffSkills!: Table<import('./skills').StaffSkill, string>;
  workComments!: Table<import('./workComments').WorkComment, string>;
  priceRules!: Table<import('./pricing').PriceRule, string>;
  bundles!: Table<import('./pricing').Bundle, string>;
  callReviews!: Table<import('./callReviewStore').CallReview, string>;
  phoneEvents!: Table<import('./missedCalls').PhoneEvent, string>;
  phoneSetup!: Table<import('./missedCalls').PhoneSetup | import('./phonePlan').PhonePlan, string>;
  callCampaigns!: Table<import('./callCampaigns').CallCampaign, string>;
  callCampaignPeople!: Table<import('./callCampaigns').CampaignPerson, string>;
  callScores!: Table<import('./callReviewStore').CallScore, string>;
  callExamples!: Table<import('./callReviewStore').CallExample, string>;
  callSetup!: Table<import('./callReview').Scorecard | import('./callReview').CallRules, string>;
  quickActions!: Table<import('./quickActions').QuickAction, string>;
  quickLists!: Table<import('./quickActions').QuickList, string>;
  quickUses!: Table<import('./quickActionStore').QuickUse, string>;
  vacancies!: Table<import('./recruitment').Vacancy, string>;
  applicants!: Table<import('./recruitment').Applicant, string>;
  chatChannels!: Table<import('./messages').ChatChannel, string>;
  chatMessages!: Table<import('./messages').StoredMessage, string>;
  chatReactions!: Table<import('./messages').StoredReaction, string>;
  lockedValues!: Table<import('./locks').LockedValue, string>;
  chatRooms!: Table<import('./sync/privateChannels').PrivateRoom, string>;
  chatFiles!: Table<import('./chatFiles').ChatFile, string>;
  chatDocs!: Table<import('./chatDocs').StoredDoc, string>;
  chatParts!: Table<import('./chatDocs').StoredPart, string>;
  chatSignals!: Table<import('./calls').StoredSignal, string>;
  chatShared!: Table<import('./chatBots').Shared, string>;
  contracts!: Table<import('./contracts').Contract, string>;
  contractLog!: Table<import('./contracts').ContractLog, string>;
  contractClauses!: Table<import('./contracts').Clause, string>;
  recurringInvoices!: Table<import('./recurring').RecurringInvoice, string>;
  timeEntries!: Table<import('./timeTracking').TimeEntry, string>;
  expenseClaims!: Table<import('./expenses').ExpenseClaim, string>;
  expenseReceipts!: Table<import('./expenseStore').Receipt, string>;

  constructor() {
    super(loadedDatabaseName());
    this.version(4).stores({
      contacts: '++id, accountNumber, email, stage, synced, updatedAt, ownerId',
      projects: '++id, title, companyName, startDate, endDate',
      templates: '++id, category, title',
      auditLogs: '++id, timestamp, actor, action, synced',
      employees: '++id, name, department, status, role, clearanceLevel, primaryManagerId',
      outbox: '++id, type, table, timestamp',
      newsFeed: '++id, category, department, createdAt',
      leaveRequests: '++id, employeeName, department, status, startDate',
      holidays: '++id, employeeName, department, status, startDate',
      callLogs: '++id, contactId, phoneNumber, callerName, timestamp',
      whiteboardNotes: '++id, author, department, createdAt',
      settings: 'key, updatedAt'
    });
    // Each version below adds only its NEW tables; Dexie carries unchanged
    // tables forward. Versions MUST be strictly increasing — the previous schema
    // declared SIX separate version(5) blocks, which Dexie cannot order, silently
    // dropping most of these tables from the runtime schema.
    this.version(5).stores({
      mutationLog: 'id, timestamp, nodeId, tableName, entityId'
    });
    this.version(6).stores({
      organisations: 'id, name, isParent',
      intercompanyEliminations: 'id, date, entityAId, entityBId, eliminated',
      cloudBackupConfig: 'id, provider'
    });
    this.version(7).stores({
      billOfMaterials: 'id, parentSku, componentSku',
      signedContracts: 'id, documentTitle, signerEmail, sha256Hash',
      itcmdbLinks: 'id, assetId, ticketId'
    });
    this.version(8).stores({
      fixedAssets: 'id, category, purchaseDate',
      threeWayMatches: 'id, purchaseOrderId, billId, status, approved'
    });
    this.version(9).stores({
      tasks: 'id, projectId, status, assignee, dueDate'
    });
    // Sales quotes, approvals, 1:1s and goals, and whiteboard canvases.
    this.version(22).stores({
      quotes: 'id, number, contactId, status, createdById, updatedAt',
      approvals: 'id, kind, ref, status, requestedById, createdAt',
      oneToOnes: 'id, employeeId, managerId, date',
      goals: 'id, employeeId, status, dueOn',
      boards: 'id, scope, updatedAt'
    });
    // Customer Services tickets (customerTickets.ts).
    this.version(23).stores({
      customerTickets: 'id, status, contactId, openedAt'
    });
    this.version(10).stores({
      itTickets: '++id, ticketNumber, category, priority, status, requesterEmail, assignedTechId, createdAt, resolvedAt',
      internalTickets: '++id, ticketNumber, type, category, priority, status, requesterEmail, createdAt',
      teamKpis: '++id, managerId, targetScope, targetEmployeeId, department, horizon, metric, startDate, endDate, createdAt'
    });
    this.version(11).stores({
      complianceCertificates: '++id, employeeId, department, certificationName, expiryDate, status, createdAt',
      giftAidClaims: '++id, donorName, donationDate, status, hmrcBatchReference, createdAt'
    });
    // Tables declared on the class and used across the app (inventory, journal
    // entries, bank statement lines) but previously absent from every schema
    // version, so their object stores never existed at runtime.
    this.version(12).stores({
      inventory: '++id, sku, category, status, updatedAt',
      journalEntries: '++id, entryDate, reference, reconciled, createdAt',
      bankLines: '++id, date, status, type, matchedJournalId'
    });
    // Business data moved out of localStorage (see localDocs.ts).
    this.version(13).stores({
      localDocs: 'key, updatedAt'
    });
    // Team sync: a stable sync ID on contacts, and the sync engine's saved state.
    this.version(14).stores({
      contacts: '++id, accountNumber, email, stage, synced, updatedAt, ownerId, syncId',
      syncState: 'key'
    });
    // Former localDocs JSON blocks, now one row per record (recordTables.ts).
    this.version(15).stores({
      procurementVendors: 'id, recordedAt',
      purchaseOrders: 'id, recordedAt, status',
      vendorQuotes: 'id, recordedAt',
      dispatchOrders: 'id, recordedAt, status',
      creditNotes: 'id, recordedAt',
      financialTransactions: 'id, recordedAt, status, type',
      shippingCosts: 'id, recordedAt'
    });
    // Sales invoices as their own records (invoicing.ts), one or more per customer.
    this.version(16).stores({
      invoices: 'id, number, contactId, status, dueDate, updatedAt'
    });
    // Email campaigns and the unsubscribe list (marketing.ts).
    this.version(17).stores({
      campaigns: 'id, status, updatedAt',
      marketingSuppressions: 'id, at'
    });
    // Stock movement history (stock.ts): every change to a count, with its reason.
    this.version(18).stores({
      stockMovements: 'id, sku, type, at'
    });
    // Bank lines kept between visits, with a fingerprint so a statement can be imported twice safely.
    this.version(19).stores({
      bankLines: '++id, date, status, type, matchedJournalId, fingerprint'
    });
    // Starter/leaver checklists and expiring compliance records (peopleOps.ts).
    this.version(20).stores({
      peopleChecklists: 'id, employeeId, kind, status, date',
      complianceRecords: 'id, employeeId, kind, expiresOn'
    });
    // XP history (one row per award, deduplicated by key) and the training area.
    this.version(21).stores({
      xpEvents: '++id, &key, employeeId, source, createdAt',
      trainingModules: 'id, status, updatedAt',
      trainingAssignments: 'id, moduleId, employeeId, status, dueOn',
      // The project board always read and wrote db.tasks, which never existed, so tasks vanished on reload.
      tasks: 'id, projectId, status, assignee, dueDate'
    });
    // Sales quotes, approvals, 1:1s and goals, and whiteboard canvases.
    this.version(22).stores({
      quotes: 'id, number, contactId, status, createdById, updatedAt',
      approvals: 'id, kind, ref, status, requestedById, createdAt',
      oneToOnes: 'id, employeeId, managerId, date',
      goals: 'id, employeeId, status, dueOn',
      boards: 'id, scope, updatedAt'
    });
    // Automations and who's part-way through them (automation.ts). Not shared: each runs on one computer.
    this.version(24).stores({
      automations: 'id',
      automationRuns: 'id, automationId, status'
    });
    // Website forms and what people send through them (webFormStore.ts).
    this.version(25).stores({
      webForms: 'id',
      enquiries: 'id, status, receivedAt'
    });
    // Expense claims and their receipts (expenses.ts). Receipts are separate, so a decision doesn't send the pictures again.
    this.version(26).stores({
      expenseClaims: 'id, status, createdAt',
      expenseReceipts: 'id, claimId'
    });
    // Time spent on customers' work (timeTracking.ts).
    this.version(27).stores({
      timeEntries: 'id, date, contactId, employeeId'
    });
    // Jobs at customers' addresses, their photos (kept apart, so a change to a job doesn't send them again), and repeat invoices.
    this.version(28).stores({
      jobs: 'id, date, status, contactId, employeeId',
      jobPhotos: 'id, jobId',
      recurringInvoices: 'id, contactId, status'
    });
    // Equipment and what's been done to it, and checks on deliveries.
    this.version(29).stores({
      equipment: 'id, contactId',
      equipmentLog: 'id, equipmentId',
      qualityChecks: 'id, status'
    });
    // Customer surveys: who was asked, and what they said (surveyStore.ts).
    this.version(30).stores({
      surveys: 'id',
      surveyInvites: 'id, contactId',
      surveyResponses: 'id'
    });
    // Boards people design themselves, and what's on them.
    this.version(31).stores({
      workBoards: 'id',
      workItems: 'id, boardId'
    });
    // Help articles for customers, and whose help page it is (helpStore.ts).
    this.version(32).stores({
      helpArticles: 'id',
      helpSite: 'id'
    });
    // What people say about an item on a board.
    this.version(33).stores({
      workComments: 'id, itemId, boardId'
    });
    // Messages to other apps, and the queue of them (webhooks.ts). Not shared: each runs on one computer.
    this.version(34).stores({
      webhooks: 'id',
      webhookSends: 'id, hookId, status'
    });
    // Saved rules for who's in a group of customers.
    this.version(35).stores({
      customerGroups: 'id'
    });
    // Contracts, everything that's happened to them, and clauses to reuse.
    this.version(36).stores({
      contracts: 'id, contactId',
      contractLog: 'id, contractId',
      contractClauses: 'id'
    });
    // Who can see their page in the customer portal (portalClient.ts).
    this.version(37).stores({
      portalAccess: 'id, contactId, portalId'
    });
    // What each person can do, and until when (skills.ts).
    this.version(38).stores({
      staffSkills: 'id, employeeId'
    });
    // What customers have said in the portal, waiting for a person (portalReplies.ts).
    this.version(39).stores({
      portalReplies: 'id, contactId, state'
    });
    // Shelves and bays, for knowing where stock is.
    this.version(40).stores({
      stockPlaces: 'id'
    });
    // Who's working when (rota.ts), and things hired out to customers (hire.ts).
    this.version(41).stores({
      shifts: 'id, date, employeeId',
      hireItems: 'id',
      hires: 'id, contactId, status'
    });
    // Vacancies and the people who apply. Never shared (recruitmentStore.ts).
    this.version(42).stores({
      vacancies: 'id',
      applicants: 'id, vacancyId'
    });
    // Appraisals. Team sync never shares these (appraisals.ts).
    this.version(43).stores({
      appraisals: 'id, employeeId'
    });
    // What customers pay, and things sold together.
    this.version(44).stores({
      priceRules: 'id',
      bundles: 'id'
    });
    // The business's documents and their files (documents.ts), and the staff handbook (handbook.ts).
    this.version(45).stores({
      documents: 'id, contactId',
      docFiles: 'id, docId',
      handbook: 'id',
      handbookReads: 'id, pageId'
    });
    // Text to put in with a shortcut, lists to choose from, and how often each is used (quickActionStore.ts).
    this.version(46).stores({
      quickActions: 'id',
      quickLists: 'id',
      quickUses: 'id'
    });
    // What was said on calls, and how they went (callReviewStore.ts).
    this.version(47).stores({
      callReviews: 'id',
      callScores: 'id',
      callExamples: 'id',
      callSetup: 'id'
    });
    // What you make, what's being made, and where (making.ts).
    this.version(48).stores({
      recipes: 'id',
      makes: 'id, status',
      stations: 'id'
    });
    // Messages between colleagues (messages.ts). chatRooms holds the keys to private channels, so it's never shared or backed up.
    this.version(49).stores({
      chatChannels: 'id',
      chatMessages: 'id, channelId, [channelId+at]',
      chatReactions: 'id, messageId',
      chatRooms: 'id',
      chatFiles: 'id', // the files themselves, on this computer
      chatDocs: 'id, channelId',
      chatParts: 'id, docId',
      chatSignals: 'id', // setting up calls (calls.ts)
      chatShared: 'id' // the team's connection and its bots (chatBots.ts)
    });
    // Forms a team fills in (teamForms.ts).
    this.version(50).stores({
      teamForms: 'id, boardId'
    });
    // Selling over the counter, and each till's day (till.ts).
    this.version(51).stores({
      tillSales: 'id, number, shiftId, refundOf, day',
      tillShifts: 'id',
      stockMovements: 'id, sku, type, at, itemSyncId'
    });
    // Orders customers send in the portal (portalOrderStore.ts). A table of its own, because older versions can't show one.
    this.version(52).stores({
      portalOrders: 'id, contactId, state'
    });
    // Social media posts, planned and posted by hand (socialPosts.ts).
    this.version(53).stores({
      socialPosts: 'id',
      socialPics: 'id, postId'
    });
    // Deals in the business's own pipelines (deals.ts).
    this.version(54).stores({
      deals: 'id, pipelineId, contactId'
    });
    // Pictures in training courses (courses.ts).
    this.version(55).stores({
      trainingPics: 'id, moduleId'
    });
    // The business's own website: how it looks, its pages and its pictures (website.ts).
    this.version(56).stores({
      website: 'id',
      webPages: 'id',
      webPics: 'id'
    });
    // Details only a group of people can see (lockStore.ts). Kept away from the records they belong to, so nothing that reads a record can give them away.
    this.version(57).stores({
      lockedValues: 'id, rec, detail'
    });
    // What the phone system says about incoming calls (missedCalls.ts), and lists of people to ring (callCampaigns.ts).
    this.version(58).stores({
      phoneEvents: 'id, at',
      phoneSetup: 'id',
      callCampaigns: 'id',
      callCampaignPeople: 'id, campaignId, contactId'
    });
    // Events people book a place at, and who's coming (happenings.ts).
    this.version(59).stores({
      happenings: 'id',
      guests: 'id, eventId'
    });
    // Emails with customers, read from Outlook (mailbox.ts). Only on this computer.
    this.version(60).stores({
      customerMail: 'id, contactId'
    });
    // Apps people make out of their boards (ownApps.ts).
    this.version(61).stores({
      workApps: 'id'
    });
    // Photos on board items (boardPicStore.ts).
    this.version(62).stores({
      boardPics: 'id, state'
    });
    // Which version of a private app's records this computer has (privateAppStore.ts).
    this.version(63).stores({
      privateRows: 'id, scope'
    });
    // Where customers can leave a public review, who's been asked, and what's been said (reviews.ts).
    this.version(64).stores({
      reviewPlaces: 'id',
      reviewAsks: 'id, contactId',
      publicReviews: 'id, placeId'
    });
    // Pages people go through in order (funnels.ts).
    this.version(65).stores({
      funnels: 'id'
    });
    // Kit, software, backups and changes, and security incidents, which aren't shared (itRegister.ts).
    this.version(66).stores({
      itItems: 'id, kind',
      securityIncidents: 'id'
    });
    // Courses for customers, who can open them and how they get in (memberClient.ts).
    this.version(67).stores({
      customerCourses: 'id',
      courseAccess: 'id, contactId, memberId',
      courseGrants: 'id, contactId, memberId, courseId',
      courseAsks: 'id'
    });
    // Things customers have sent back, until they've been looked at (goodsBack.ts).
    this.version(68).stores({
      goodsBack: 'id, status, orderId'
    });
    // What's gone wrong, why, and whether the fix worked (faults.ts).
    this.version(69).stores({
      faults: 'id, state'
    });
    // Courses people have bought (courseMoney.ts).
    this.version(70).stores({
      courseSales: 'id, contactId, courseId'
    });
    // Commission: rates, splits and agreed months. Only on this computer (commission.ts).
    this.version(71).stores({
      commission: 'id, kind'
    });
    // Pictures and files in lessons, in pieces (courseFiles.ts).
    this.version(72).stores({
      courseFiles: 'id, file'
    });
    // What belongs to each project, to add up what it's cost (projectCosts.ts).
    this.version(73).stores({
      projectCosts: 'id'
    });
    // What adverts cost, and which leads are whose (adSpend.ts).
    this.version(75).stores({
      adSpend: 'id, source',
      adLinks: 'id'
    });
    // Clocking in, swapping shifts, jobs being planned, staff benefits and staff surveys. There's no 74.
    this.version(76).stores({
      clockings: 'id, employeeId',
      shiftSwaps: 'id, shiftId',
      plannedJobs: 'id',
      benefits: 'id',
      benefitsHeld: 'id, benefitId',
      staffSurveys: 'id',
      staffAnswers: 'id, surveyId'
    });
    // Partners who are paid for sending customers, and loyalty points people have spent.
    this.version(77).stores({
      partners: 'id',
      partnerPay: 'id, partnerId',
      pointsUsed: 'id, contactId'
    });
    // The company's goals and how they're going, how work flows, and rooms and kit people book.
    this.version(78).stores({
      orgGoals: 'id',
      goalChecks: 'id, goalId',
      processes: 'id',
      spaces: 'id',
      spaceBookings: 'id, spaceId'
    });
    // Keep this last. Another version added below it would switch it off, and with it the warning about a changed address.
    this.contacts.hook('updating', (changes, _id, was) => addressNote(changes as Record<string, any>, was));
  }
}

export const db = new BiscuitDB();
watchSaves(db);

let guarded = false;
/**
 * The last line of defence: with the books in Money, nothing can add to them
 * here, whichever part of Biscuit tries. What anyone can do goes through
 * addToBooks.ts, which knows to write nothing. Only set where it's needed, as it
 * makes Dexie look up every row it adds.
 */
export function guardBooks() {
  if (guarded) return;
  guarded = true;
  for (const t of MONEY_TABLES) db.table(t).hook('creating', () => { if (!inMoney()?.arriving) needBooks('This goes in the books'); }) /* arriving: it's sync putting them here */;
}
if (inMoney()) guardBooks();
