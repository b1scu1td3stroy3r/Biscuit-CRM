// packages/storage/src/sync/teamSync.ts
//
// Runs team sync in the app: settings, the saved engine state, a background
// run every minute while switched on, and conflict resolution. Off by default
// until it has been tested on real two-person Google Workspace and Microsoft
// 365 accounts (docs/sync-and-access.md).
//
// Shared tables are listed in SYNCED_TABLES. A record that points at another
// by its local auto-number (a quote's customer, an employee's manager) shares
// that link as the target's sync ID instead; each device turns it back into its
// own number (TableSpec.refs). Journal entries and bank lines have their own
// rules for two people posting at once, and are only shared when Finance or the
// MD switches that on for the space (ledgerSync.ts).

import Dexie from 'dexie';
import { locale } from '../country';
import { db, guardBooks } from '../db';
import { newestVerifiedBackup } from '../driveBackup';
import { IN_MONEY_EVENT } from '../inMoney';
import { getGoogleAccessToken } from '../googleSession';
import { getMicrosoftAccessToken } from '../microsoftSync';
import { newRecordId } from '../contract/ids';
import { loadIdentity } from '../identity';
import { asSignedIn, samePersonByName } from '../selfProfile';
import { settleBack } from '../goodsBack';
import { isSample, usedByAnotherCompany, workspaceIsCurrent } from '../workspace';
import { newSyncState, SyncEngine, SyncState } from './engine';
import { GOOGLE_TEAM_SYNC_OFF, googleTeamSyncOn } from '../googleTeamSync';
import { GoogleDriveStore } from './googleDriveStore';
import { SharePointStore } from './sharePointStore';
import { FOLDER_NEEDS_PERMISSION, folderState, folderSyncStore, webDavSyncStore } from '../ownStorage';
import type { CanOpen, ChangeLogStore, SpaceFiles, SpaceInfo, SyncedRecord } from './types';
import type { Result, StorageError } from '../contract/types';
import { BridgeMeta } from './contactBridge';
import { CONTACT_SPEC } from './contactBridge';
import { autoMerge, paymentClash, withAllPayments } from './invoiceMerge';
import { mergePurchaseOrder } from './purchaseMerge';
import { mergeOrder } from './orderMerge';
import { takeBackProjects } from './projectSharing';
import { takeBackWages } from './wages';
import { COUNT_FIELDS, prepareStock, recountStock } from './stockCounts';
import { Applied, applyRemoteChanges, buildRefIndex, conflictsFor, fingerprint, keyOf, LocalTable, recordLocalChanges, RefIndex, letGo, resolvePendingRefs, shareMissing, syncableData, TableSpec, withdrawPrivate } from './tableBridge';
import { followScheme, LEDGER_TABLES, LedgerSharing, ledgerSharing, mergeLedger, prepareLedger, LEDGER_SWITCH, SWITCH_ID as LEDGER_SWITCH_ID, setLedgerSharing, settleLedger } from './ledgerSync';
import { joinRates, sendRates, takeRates } from './taxRateSync';
import { checkCurrency, joinCurrency, sendZone, takeZone } from './homeCurrencySync';
import { home, ukTax } from '../homeCurrency';
import { followVatNumber, SharedVatNumber, sharedVatNumber } from './vatNumberSync';
import { BANK_RULE, BANK_VOTE, Cast, castBankVote, followBankVotes, forgetBankVotes, setBankRule } from './bankVoteSync';
import { followSetup, mayChangeSetup, sharedSetup } from './businessSetupSync';
import { mergeCustomer } from './customerMerge';
import { ALL_GUARDED, alreadyUsed, answer, Asked, believe, Believed, GuardedKind, isGuarded, View } from './whoChanged';
import { followDepartmentTools, sharedDepartmentTools } from './departmentToolsSync';
import { DETAIL_LABELS, followDetails, readDetails, SeenDetails, sharedDetails } from './businessDetailsSync';
import { followChat } from '../messageStore';
import { followLocks, withoutLocked } from '../lockStore';
import { sendLocked } from '../costStore';
import { loadLocks } from '../locks';
import { stripAll } from '../costs';
import { isLocked } from '../privateApps';
import { followPrivateApps } from '../privateAppStore';
import { followOutsideForms } from '../outsideFormStore';
import { followKept, settleKept } from '../keptStore';
import { LOCK_TYPES, notCleanNow, notReady, openers, sayReady } from './lockedDetails';
import { calledOff, calledOffAt, callOff, carryOver, Lost, MoneyMove, moneyMove, movedBy, notCleaned, notThere, markBooks, onlyBooks, refused, sayMove, strays, takeOut, timeToRemove } from './moneyFolder';
import { doubtedFiles, LEGACY_SPACELESS_UNTIL } from './signedFileStore';
import { CHAT_TYPES } from './privateChannels';
import type { SyncReport } from './engine';
import { KeptDownloads, KeptTable } from './keptDownloads';
import type { Listings } from './whatsNew';
import { ALL_FOLDERS, Folder, FOLDER_OF, folderOf } from './folders';

/** What team sync shares, in the order it is applied. */
export const SYNCED_TABLES: TableSpec[] = [
  CONTACT_SPEC,
  // Staff come straight after contacts: almost everything below points at them.
  { entityType: 'employee', table: 'employees', key: 'auto', matchBy: 'email', matchAlso: samePersonByName, automatic: asSignedIn, refs: { primaryManagerId: { entityType: 'employee' }, matrixManagerIds: { entityType: 'employee', many: true } } },
  { entityType: 'project', table: 'projects', key: 'auto' },
  { entityType: 'itTicket', table: 'itTickets', key: 'auto', refs: { assignedTechId: { entityType: 'employee' } } },
  { entityType: 'goodsBack', table: 'goodsBack', key: 'text', refs: { contactId: { entityType: 'contact' } } },
  { entityType: 'fault', table: 'faults', key: 'text', refs: { ownerId: { entityType: 'employee' } } },
  // Security incidents (securityIncidents) are left out on purpose: they stay where they're written.
  { entityType: 'itItem', table: 'itItems', key: 'text', refs: { holderId: { entityType: 'employee' }, peopleIds: { entityType: 'employee', many: true } } },
  { entityType: 'customerTicket', table: 'customerTickets', key: 'text', refs: { contactId: { entityType: 'contact' } } },
  { entityType: 'template', table: 'templates', key: 'auto' },
  { entityType: 'stockItem', table: 'inventory', key: 'auto', localOnly: COUNT_FIELDS },
  { entityType: 'giftAidClaim', table: 'giftAidClaims', key: 'auto' },
  { entityType: 'vendor', table: 'procurementVendors', key: 'text', madeApart: true },
  { entityType: 'purchaseOrder', table: 'purchaseOrders', key: 'text' },
  { entityType: 'vendorQuote', table: 'vendorQuotes', key: 'text' },
  { entityType: 'dispatchOrder', table: 'dispatchOrders', key: 'text', matchBy: 'portalOrderId', refs: { contactId: { entityType: 'contact' } } },
  { entityType: 'creditNote', table: 'creditNotes', key: 'text', refs: { contactId: { entityType: 'contact' } } },
  // What people are paid stays on the device that recorded it: a space is open to every department in it.
  { entityType: 'transaction', table: 'financialTransactions', key: 'text', isPrivate: (t) => t.category === 'Payroll' },
  // Only while the team shares its books (projectSharing.ts).
  { entityType: 'projectCost', table: 'projectCosts', key: 'text', matchBy: 'id', refs: { contactId: { entityType: 'contact' } } },
  // Claims and receipts are shared once they're sent for approval, never while they're being written.
  { entityType: 'expenseClaim', table: 'expenseClaims', key: 'text', refs: { employeeId: { entityType: 'employee' } }, isPrivate: (c) => c.status === 'draft' },
  { entityType: 'expenseReceipt', table: 'expenseReceipts', key: 'text', isPrivate: (r) => !r.sent },
  { entityType: 'timeEntry', table: 'timeEntries', key: 'text', isPrivate: (e) => e.locked !== undefined, refs: { contactId: { entityType: 'contact' }, employeeId: { entityType: 'employee' } } },
  { entityType: 'job', table: 'jobs', key: 'text', refs: { contactId: { entityType: 'contact' }, employeeId: { entityType: 'employee' } } },
  { entityType: 'jobPhoto', table: 'jobPhotos', key: 'text' },
  { entityType: 'equipment', table: 'equipment', key: 'text', refs: { contactId: { entityType: 'contact' } } },
  { entityType: 'equipmentLog', table: 'equipmentLog', key: 'text' },
  { entityType: 'qualityCheck', table: 'qualityChecks', key: 'text' },
  { entityType: 'recurringInvoice', table: 'recurringInvoices', key: 'text', refs: { contactId: { entityType: 'contact' } } },
  { entityType: 'contract', table: 'contracts', key: 'text', refs: { contactId: { entityType: 'contact' } }, isPrivate: (c) => c.onlyHere === true || c.side === 'staff' },
  { entityType: 'contractLog', table: 'contractLog', key: 'text', isPrivate: (l) => l.onlyHere === true },
  { entityType: 'contractClause', table: 'contractClauses', key: 'text' },
  { entityType: 'shippingCost', table: 'shippingCosts', key: 'text' },
  { entityType: 'invoice', table: 'invoices', key: 'text', localOnly: ['contactId'] },
  { entityType: 'campaign', table: 'campaigns', key: 'text' },
  { entityType: 'adSpend', table: 'adSpend', key: 'text', matchBy: 'id' },
  { entityType: 'adLink', table: 'adLinks', key: 'text', matchBy: 'id' },
  { entityType: 'suppression', table: 'marketingSuppressions', key: 'text' },
  { entityType: 'webForm', table: 'webForms', key: 'text' },
  { entityType: 'enquiry', table: 'enquiries', key: 'text', refs: { contactId: { entityType: 'contact' } } },
  { entityType: 'survey', table: 'surveys', key: 'text' },
  { entityType: 'customerGroup', table: 'customerGroups', key: 'text' },
  { entityType: 'helpArticle', table: 'helpArticles', key: 'text' },
  { entityType: 'helpSite', table: 'helpSite', key: 'text' },
  { entityType: 'surveyInvite', table: 'surveyInvites', key: 'text', refs: { contactId: { entityType: 'contact' } } },
  // Only these: the secret in a link is never kept, and the rest is about this computer.
  { entityType: 'portalAccess', table: 'portalAccess', key: 'text', refs: { contactId: { entityType: 'contact' } }, only: ['contactId', 'vendorId', 'portalId', 'publicKey', 'replyTo', 'replyKey', 'email', 'madeAt', 'by', 'ended', 'updatedAt'] },
  // The team sees a shift once it's published, not while the rota is being worked out.
  { entityType: 'shift', table: 'shifts', key: 'text', refs: { employeeId: { entityType: 'employee' } }, isPrivate: (s) => !s.publishedAt },
  // What somebody would be paid (plannedJobs) and who has which benefit (benefitsHeld) are left out on purpose.
  { entityType: 'clocking', table: 'clockings', key: 'text', refs: { employeeId: { entityType: 'employee' } } },
  { entityType: 'shiftSwap', table: 'shiftSwaps', key: 'text', refs: { fromId: { entityType: 'employee' }, toId: { entityType: 'employee' }, takenById: { entityType: 'employee' } } },
  { entityType: 'benefit', table: 'benefits', key: 'text' },
  { entityType: 'orgGoal', table: 'orgGoals', key: 'text', refs: { ownerId: { entityType: 'employee' } } },
  { entityType: 'goalCheck', table: 'goalChecks', key: 'text' },
  { entityType: 'process', table: 'processes', key: 'text', refs: { ownerId: { entityType: 'employee' } } },
  { entityType: 'space', table: 'spaces', key: 'text' },
  { entityType: 'spaceBooking', table: 'spaceBookings', key: 'text', refs: { byId: { entityType: 'employee' } } },
  { entityType: 'partner', table: 'partners', key: 'text' },
  { entityType: 'partnerPay', table: 'partnerPay', key: 'text', matchBy: 'id' },
  { entityType: 'pointsUsed', table: 'pointsUsed', key: 'text', refs: { contactId: { entityType: 'contact' } } },
  { entityType: 'hireItem', table: 'hireItems', key: 'text' },
  { entityType: 'hire', table: 'hires', key: 'text', refs: { contactId: { entityType: 'contact' } } },
  // Ones kept on this computer, and handbook pages that aren't published, stay here.
  { entityType: 'document', table: 'documents', key: 'text', refs: { contactId: { entityType: 'contact' } }, isPrivate: (d) => d.onlyHere === true },
  { entityType: 'documentFile', table: 'docFiles', key: 'text', isPrivate: (f) => f.onlyHere === true },
  { entityType: 'handbookPage', table: 'handbook', key: 'text', isPrivate: (p) => !p.publishedAt },
  { entityType: 'handbookRead', table: 'handbookReads', key: 'text', refs: { employeeId: { entityType: 'employee' } } },
  // The portal gives each of these its ID, so two computers collecting the same one have the same thing.
  { entityType: 'portalOrder', table: 'portalOrders', key: 'text', matchBy: 'id', refs: { contactId: { entityType: 'contact' } } },
  { entityType: 'portalReply', table: 'portalReplies', key: 'text', matchBy: 'id', refs: { contactId: { entityType: 'contact' } } },
  { entityType: 'deal', table: 'deals', key: 'text', refs: { contactId: { entityType: 'contact' } } },
  { entityType: 'surveyResponse', table: 'surveyResponses', key: 'text' },
  { entityType: 'customerCourse', table: 'customerCourses', key: 'text' },
  // Only these: the rest is what this computer has seen in the members' area.
  { entityType: 'courseAccess', table: 'courseAccess', key: 'text', refs: { contactId: { entityType: 'contact' } }, only: ['memberId', 'contactId', 'email', 'madeAt', 'by', 'ended', 'updatedAt'] },
  { entityType: 'courseGrant', table: 'courseGrants', key: 'text', refs: { contactId: { entityType: 'contact' } }, only: ['memberId', 'contactId', 'courseId', 'until', 'givenAt', 'by', 'sale', 'was', 'updatedAt'] },
  { entityType: 'courseFile', table: 'courseFiles', key: 'text' },
  { entityType: 'courseSale', table: 'courseSales', key: 'text', matchBy: 'id', refs: { contactId: { entityType: 'contact' } } },
  { entityType: 'courseAsk', table: 'courseAsks', key: 'text', matchBy: 'id' },
  { entityType: 'funnel', table: 'funnels', key: 'text' },
  { entityType: 'reviewPlace', table: 'reviewPlaces', key: 'text' },
  { entityType: 'reviewAsk', table: 'reviewAsks', key: 'text', refs: { contactId: { entityType: 'contact' } } },
  { entityType: 'publicReview', table: 'publicReviews', key: 'text' },
  { entityType: 'priceRule', table: 'priceRules', key: 'text', refs: { contactIds: { entityType: 'contact', many: true }, codeFor: { entityType: 'contact' } } },
  { entityType: 'bundle', table: 'bundles', key: 'text' },
  // Your own stay on the computer they were made on. Uses are one row per computer a month, with no names.
  { entityType: 'quickAction', table: 'quickActions', key: 'text', isPrivate: (a) => a.scope === 'mine' },
  { entityType: 'quickList', table: 'quickLists', key: 'text' },
  { entityType: 'quickUse', table: 'quickUses', key: 'text', isPrivate: (u) => u.mine === true },
  { entityType: 'socialPost', table: 'socialPosts', key: 'text' },
  { entityType: 'socialPic', table: 'socialPics', key: 'text' },
  { entityType: 'website', table: 'website', key: 'text' },
  { entityType: 'webPage', table: 'webPages', key: 'text' },
  { entityType: 'webPic', table: 'webPics', key: 'text' },
  { entityType: 'happening', table: 'happenings', key: 'text' },
  { entityType: 'guest', table: 'guests', key: 'text' },
  { entityType: 'tillShift', table: 'tillShifts', key: 'text' },
  { entityType: 'tillSale', table: 'tillSales', key: 'text', refs: { contactId: { entityType: 'contact' } } },
  { entityType: 'recipe', table: 'recipes', key: 'text' },
  { entityType: 'make', table: 'makes', key: 'text' },
  { entityType: 'station', table: 'stations', key: 'text' },
  { entityType: 'stockPlace', table: 'stockPlaces', key: 'text' },
  // Some movements have a fixed ID because they must only happen once (moveStock): recorded on two computers, they're still one.
  { entityType: 'stockMovement', table: 'stockMovements', key: 'text', matchBy: 'id' },
  // People and management (#71): shared once records could point at staff by a shared ID.
  { entityType: 'callLog', table: 'callLogs', key: 'auto', refs: { contactId: { entityType: 'contact' } } },
  // The phone system's events have fixed IDs, so two computers collecting the same one have the same thing.
  { entityType: 'phoneEvent', table: 'phoneEvents', key: 'text', matchBy: 'id' },
  { entityType: 'phoneSetup', table: 'phoneSetup', key: 'text', matchBy: 'id' },
  { entityType: 'callCampaign', table: 'callCampaigns', key: 'text' },
  { entityType: 'campaignPerson', table: 'callCampaignPeople', key: 'text', refs: { contactId: { entityType: 'contact' }, agentId: { entityType: 'employee' } } },
  // What was said on a call stays on the computer it was made on until someone shares it. The score can be shared without the words.
  { entityType: 'callReview', table: 'callReviews', key: 'text', refs: { contactId: { entityType: 'contact' }, employeeId: { entityType: 'employee' }, madeById: { entityType: 'employee' } }, localOnly: ['callLogId'], isPrivate: (r) => r.shared !== 'all' },
  { entityType: 'callScore', table: 'callScores', key: 'text', refs: { contactId: { entityType: 'contact' }, employeeId: { entityType: 'employee' } }, isPrivate: (r) => r.shared !== 'all' && r.shared !== 'score' },
  { entityType: 'callExample', table: 'callExamples', key: 'text' },
  { entityType: 'callSetup', table: 'callSetup', key: 'text' },
  { entityType: 'quote', table: 'quotes', key: 'text', refs: { contactId: { entityType: 'contact' }, createdById: { entityType: 'employee' } } },
  { entityType: 'approval', table: 'approvals', key: 'text', isPrivate: (a) => a.locked !== undefined, refs: { contactId: { entityType: 'contact' }, requestedById: { entityType: 'employee' }, approverIds: { entityType: 'employee', many: true }, decidedById: { entityType: 'employee' } } },
  // Who, when and the decision, so it reaches the approver. The type of leave and any notes can be about someone's health or family, so they stay private.
  { entityType: 'leaveRequest', table: 'leaveRequests', key: 'auto', refs: { employeeId: { entityType: 'employee' }, approverId: { entityType: 'employee' } },
    only: ['employeeName', 'employeeId', 'department', 'startDate', 'endDate', 'halfStart', 'halfEnd', 'days', 'status', 'approverId', 'approverName', 'reviewedBy', 'reviewedAt', 'createdAt'] },
  { entityType: 'trainingModule', table: 'trainingModules', key: 'text' },
  { entityType: 'trainingPic', table: 'trainingPics', key: 'text' },
  { entityType: 'staffSkill', table: 'staffSkills', key: 'text', refs: { employeeId: { entityType: 'employee' } } },
  { entityType: 'trainingAssignment', table: 'trainingAssignments', key: 'text', refs: { employeeId: { entityType: 'employee' } } },
  { entityType: 'oneToOne', table: 'oneToOnes', key: 'text', refs: { employeeId: { entityType: 'employee' }, managerId: { entityType: 'employee' } } },
  { entityType: 'goal', table: 'goals', key: 'text', refs: { employeeId: { entityType: 'employee' } } },
  { entityType: 'target', table: 'teamKpis', key: 'auto', refs: { managerId: { entityType: 'employee' }, targetEmployeeId: { entityType: 'employee' } } },
  { entityType: 'board', table: 'boards', key: 'text', refs: { scope: { entityType: 'employee', prefix: 'team:' } } },
  // Personal boards stay on the computer they were made on.
  { entityType: 'workBoard', table: 'workBoards', key: 'text', refs: { scope: { entityType: 'employee', prefix: 'team:' }, createdById: { entityType: 'employee' } }, isPrivate: (b) => String(b.scope).startsWith('personal:') || isLocked(b.scope) },
  { entityType: 'workApp', table: 'workApps', key: 'text', refs: { scope: { entityType: 'employee', prefix: 'team:' }, createdById: { entityType: 'employee' } }, isPrivate: (a) => String(a.scope).startsWith('personal:') || isLocked(a.scope) },
  { entityType: 'teamForm', table: 'teamForms', key: 'text', isPrivate: (f) => isLocked(f.scope), refs: { scope: { entityType: 'employee', prefix: 'team:' }, createdById: { entityType: 'employee' } } },
  { entityType: 'workItem', table: 'workItems', key: 'text', isPrivate: (i) => i.personal === true || i.locked !== undefined },
  { entityType: 'workComment', table: 'workComments', key: 'text', isPrivate: (c) => c.personal === true || c.locked !== undefined },
  // Words in a private channel are encrypted before they're stored, so what's shared is already sealed (privateChannels.ts).
  { entityType: 'chatChannel', table: 'chatChannels', key: 'text' },
  { entityType: 'chatMessage', table: 'chatMessages', key: 'text', localOnly: ['author', 'authorOf', 'gotAt'] },
  { entityType: 'chatReaction', table: 'chatReactions', key: 'text' },
  { entityType: 'chatDoc', table: 'chatDocs', key: 'text' },
  { entityType: 'chatPart', table: 'chatParts', key: 'text' },
  { entityType: 'chatSignal', table: 'chatSignals', key: 'text' },
  { entityType: 'chatShared', table: 'chatShared', key: 'text' },
  { entityType: 'xpEvent', table: 'xpEvents', key: 'auto', refs: { employeeId: { entityType: 'employee' } } },
  { entityType: 'task', table: 'tasks', key: 'text' },
];

/** Tables other records point at by auto-number, so their rows need a sync ID before anything is shared. */
const REF_TARGETS = SYNCED_TABLES.filter((t) => t.key === 'auto');

/** Gives every row of every referenced table a sync ID, so references can be shared in one pass. */
export async function ensureSyncIds(): Promise<void> {
  for (const spec of REF_TARGETS) {
    const t = db.table(spec.table);
    for (const row of await t.toArray()) if (row.id != null && !row.syncId) await t.update(row.id, { syncId: newRecordId() });
  }
}

/** This device's sync IDs and numbers for every referenced table. */
export async function loadRefIndex(): Promise<RefIndex> {
  const rows: Record<string, any[]> = {};
  for (const spec of REF_TARGETS) rows[spec.entityType] = await db.table(spec.table).toArray();
  return buildRefIndex(rows);
}

/** Names that don't take an s on the end. */
const SEVERAL: Record<string, string> = {
  'Goods sent back': 'goods sent back', 'Project’s costs': 'project costs', 'Ring-back settings': 'ring-back settings', 'Person to ring': 'people to ring',
  'Way into a course': 'who can open courses', 'Somebody’s course': 'who has which course', 'Picture or file for a course': 'pictures and files for courses', 'Request for a course link': 'requests for course links',
  'Place work is done': 'places work is done', 'Picture for a post': 'pictures for posts', 'Points spent': 'points spent', 'What a partner’s owed': 'what partners are owed', 'How a goal’s going': 'how goals are going', 'How work flows': 'how work flows',
  'Room or kit': 'rooms and kit', 'Room or kit booking': 'room and kit bookings', 'Part of a document': 'parts of documents', 'Handbook page read': 'handbook pages read', 'Locked details': 'locked details', 'Group’s key': 'groups’ keys',
};
/** More than one of them, in the middle of a sentence. */
export function several(label: string): string {
  if (Object.hasOwn(SEVERAL, label)) return SEVERAL[label];
  const s = label.toLowerCase().replace(/^it /, 'IT ').replace(/^gift aid/, 'Gift Aid').replace(/^xp /, 'XP ').replace(/^1:1$/, '1:1');
  const [, first, rest] = /^(.+?)( (?:being|for|work|from|of|set-up) .*| set-up| for bank details)?$/.exec(s)!;
  if (/(equipment|history|staff|messages)$/.test(first)) return s;
  return `${/^people$/.test(first) ? first : /[^aeiou]y$/.test(first) ? first.replace(/y$/, 'ies') : /(?:s|sh|ch|x)$/.test(first) ? `${first}es` : /shelf$/.test(first) ? first.replace(/f$/, 'ves') : `${first}s`}${rest ?? ''}`;
}
export const ENTITY_LABELS: Record<string, string> = {
  contact: 'Contact', project: 'Project', itTicket: 'IT ticket', customerTicket: 'Customer ticket', template: 'Template', stockItem: 'Stock item', stockPlace: 'Shelf', socialPost: 'Social media post', socialPic: 'Picture for a post', website: 'Website', webPage: 'Website page', webPic: 'Website picture', happening: 'Event', guest: 'Event guest', tillShift: 'Till', tillSale: 'Till sale', recipe: 'Recipe', make: 'Thing being made', station: 'Place work is done', priceRule: 'Price rule', bundle: 'Bundle', quickAction: 'Quick action', quickList: 'Quick action list', quickUse: 'Quick action count', giftAidClaim: 'Gift Aid claim',
  vendor: 'Supplier', purchaseOrder: 'Purchase order', vendorQuote: 'Supplier quote', dispatchOrder: 'Dispatch order',
  adSpend: 'Advert cost', adLink: 'Advert match',
  courseSale: 'Course sale', courseFile: 'Picture or file for a course', projectCost: 'Project’s costs',
  customerCourse: 'Course for customers', courseAccess: 'Way into a course', courseGrant: 'Somebody’s course', courseAsk: 'Request for a course link', funnel: 'Funnel', goodsBack: 'Goods sent back', fault: 'Fault', itItem: 'IT record', reviewPlace: 'Review page', reviewAsk: 'Review request', publicReview: 'Review', creditNote: 'Credit note', transaction: 'Transaction', expenseClaim: 'Expense claim', expenseReceipt: 'Receipt', timeEntry: 'Time entry', job: 'Job', jobPhoto: 'Job photo', recurringInvoice: 'Repeat invoice', contract: 'Contract', contractLog: 'Contract history', contractClause: 'Contract clause', equipment: 'Equipment', equipmentLog: 'Equipment history', qualityCheck: 'Delivery check', shippingCost: 'Shipping cost', invoice: 'Invoice', campaign: 'Campaign', suppression: 'Unsubscribe', webForm: 'Website form', enquiry: 'Website enquiry', survey: 'Survey', customerGroup: 'Customer group', helpArticle: 'Help article', helpSite: 'Help page', surveyInvite: 'Survey invitation', surveyResponse: 'Survey reply', stockMovement: 'Stock movement',
  shift: 'Shift', clocking: 'Clocked time', shiftSwap: 'Shift swap', benefit: 'Staff benefit', orgGoal: 'Company goal', goalCheck: 'How a goal’s going', process: 'How work flows', space: 'Room or kit', spaceBooking: 'Room or kit booking', partner: 'Partner', partnerPay: 'What a partner’s owed', pointsUsed: 'Points spent', hireItem: 'Item for hire', hire: 'Hire', document: 'Document', documentFile: 'Document file', handbookPage: 'Handbook page', handbookRead: 'Handbook page read',
  portalAccess: 'Portal access record', portalReply: 'Reply from the portal', portalOrder: 'Order from the portal', deal: 'Deal',
  employee: 'Staff member', callLog: 'Call log', phoneEvent: 'Incoming call', phoneSetup: 'Ring-back settings', callCampaign: 'Calling campaign', campaignPerson: 'Person to ring', callReview: 'Call review', callScore: 'Call score', callExample: 'Call example', callSetup: 'Call scorecard', quote: 'Quote', approval: 'Approval', leaveRequest: 'Leave request', trainingModule: 'Training module', trainingPic: 'Training picture', trainingAssignment: 'Training assignment', staffSkill: 'Skill',
  oneToOne: '1:1', goal: 'Goal', target: 'Target', board: 'Whiteboard', workBoard: 'Board', workApp: 'App', workItem: 'Board item', teamForm: 'Form', workComment: 'Board comment', chatChannel: 'Channel', chatMessage: 'Message', chatReaction: 'Reaction', chatDoc: 'Document', chatPart: 'Part of a document', chatSignal: 'Call', chatShared: 'Messages set-up', chatKey: 'Key for private messages', chatGrant: 'Private channel', lockGrant: 'Group’s key', lockRule: 'Locked details', lockedValue: 'Locked detail', deviceCan: 'Version check', xpEvent: 'XP award', task: 'Task', journalEntry: 'Ledger entry', bankLine: 'Bank line', bankVote: 'Supplier bank check', bankRule: 'Two people for bank details',
};

export interface TeamSyncResult {
  report: SyncReport;
  recorded: number;
  applied: Applied;
  conflicts: SyncedRecord[];
}

export interface TeamSyncSettings {
  enabled: boolean;
  /** Where it syncs: Google Drive, SharePoint, a local or network folder, or your own WebDAV server. */
  provider: 'google' | 'microsoft' | 'folder' | 'webdav';
  /** SharePoint only: the Graph site ID. */
  siteId?: string;
  /** The space (shared folder) contacts sync through. */
  spaceId: string;
  spaceName: string;
  /** Shown to teammates as who made a change. */
  actor?: string;
  /**
   * The team's second folder, for the books (docs/folders-plan.md), if this
   * computer uses it. Without it, one folder holds everything.
   */
  money?: { spaceId: string; spaceName: string };
  /** Or the team has one that this computer isn't using, and who to ask (inMoney.ts). Set once the books have moved. */
  inMoney?: { ask: string; /** What was here is hidden, and stays until this person agrees the books have moved. */ kept?: boolean };
  /** Set while `money` can't be opened by this computer any more. */
  lost?: Lost;
  /** Set from choosing `money` until all of it's here, so nobody's shown half the books. */
  arriving?: { ask: string };
  /** A second folder that's been made, and has nothing in it yet. */
  making?: { spaceId: string; spaceName: string };
}

/** One shared folder, and the kinds of record that go in it. */
type Place = TeamSyncSettings & { folders: readonly Folder[] };
/** Everyone's first: a second folder's no use to someone who can't open that one. */
function placesOf(s: TeamSyncSettings): Place[] {
  if (s.money) return [{ ...s, folders: ['everyone'] }, { ...s, ...s.money, folders: ['money'] }];
  return [{ ...s, folders: s.inMoney ? ['everyone'] : ALL_FOLDERS }];
}
/** Where a kind of record is shared. */
function placeOf(s: TeamSyncSettings, entityType: string): Place {
  const at = placesOf(s).find((p) => p.folders.includes(folderOf(entityType)));
  if (!at) throw new Error(`That’s kept in Money, which this computer can’t open. Ask ${s.inMoney?.ask || 'someone who can'}.`);
  return at;
}

const SETTINGS_KEY = 'biscuit_team_sync';
const RUN_EVERY_MS = 60_000;

const DRAFT_KEY = 'biscuit_team_sync_draft';
export type TeamSyncDraft = { provider?: TeamSyncSettings['provider']; actor?: string };

/** What someone chose in the Team sync window before picking a space, so reopening it doesn't start over. */
export function loadTeamSyncDraft(): TeamSyncDraft {
  try { return JSON.parse(globalThis.localStorage?.getItem(DRAFT_KEY) || '{}') || {}; } catch { return {}; }
}
export function saveTeamSyncDraft(patch: TeamSyncDraft) {
  try { globalThis.localStorage?.setItem(DRAFT_KEY, JSON.stringify({ ...loadTeamSyncDraft(), ...patch })); } catch { /* storage full or blocked: the window just starts over */ }
}

/**
 * Which storage the Team sync window opens on: the saved setting, then the last
 * one chosen, then the account's own cloud. Someone using Biscuit without an
 * account has no Google Drive or SharePoint, so they start on a folder.
 */
export function initialTeamSyncProvider(settings: Pick<TeamSyncSettings, 'provider'> | null, draft: TeamSyncDraft, identityProvider?: 'google' | 'microsoft' | 'server' | 'local'): TeamSyncSettings['provider'] {
  if (settings?.provider) return settings.provider;
  if (draft.provider && (draft.provider !== 'google' || googleTeamSyncOn())) return draft.provider;
  if (identityProvider === 'local') return 'folder';
  if (identityProvider === 'server') return 'webdav';
  if (identityProvider === 'microsoft') return 'microsoft';
  return googleTeamSyncOn() ? 'google' : 'folder';
}

export function loadTeamSyncSettings(): TeamSyncSettings | null {
  try {
    const s = JSON.parse(globalThis.localStorage?.getItem(SETTINGS_KEY) || 'null');
    return s && s.provider && s.spaceId ? s : null;
  } catch {
    return null;
  }
}

export function saveTeamSyncSettings(s: TeamSyncSettings | null) {
  // Two of one person's companies in one space would become one company, on everyone's computer.
  const other = s && usedByAnotherCompany(SETTINGS_KEY, (v) => v.provider === s.provider && [v.spaceId, v.money?.spaceId].some((id) => !!id && [s.spaceId, s.money?.spaceId].includes(id)));
  if (other) throw new Error(`${other} already uses ${s!.provider === 'folder' || s!.provider === 'webdav' ? `a space called “${s!.spaceName}”` : 'that space'}. Each company needs its own, or their records would be mixed together. Create a new one for this company.`);
  if (s) globalThis.localStorage?.setItem(SETTINGS_KEY, JSON.stringify(s));
  else globalThis.localStorage?.removeItem(SETTINGS_KEY);
  if (s?.inMoney) guardBooks();
  globalThis.dispatchEvent?.(new Event(IN_MONEY_EVENT));
  listings.clear();
  restartTeamSync();
}

export type StoreWithSpaces = ChangeLogStore & SpaceFiles & { createSpace(name: string): Promise<Result<SpaceInfo>>; removeSpace(spaceId: string): Promise<Result<void>> };

/** Which change files are in each shared folder, for as long as this tab is open. By account, because two people can see different things. */
const listings = new Map<string, Listings>();
function keptFor(where: string): Listings | undefined {
  const me = loadIdentity();
  if (!me) return undefined;
  const who = `${where}|${me.provider}|${me.accountId || me.email || me.name}`;
  let l = listings.get(who);
  if (!l) listings.set(who, (l = new Map()));
  return l;
}

export function storeFor(s: Pick<TeamSyncSettings, 'provider' | 'siteId'> & { actor?: string }): StoreWithSpaces {
  if (s.provider === 'google') {
    if (!googleTeamSyncOn()) throw new Error(GOOGLE_TEAM_SYNC_OFF);
    return new GoogleDriveStore(getGoogleAccessToken, undefined, keptFor('google'));
  }
  if (s.provider === 'folder') return folderSyncStore(s.actor);
  if (s.provider === 'webdav') return webDavSyncStore(s.actor);
  if (!s.siteId) throw new Error('Choose a SharePoint site first.');
  return new SharePointStore(s.siteId, getMicrosoftAccessToken, undefined, undefined, keptFor(`microsoft|${s.siteId}`));
}

/** Turns a SharePoint site address (https://contoso.sharepoint.com/sites/Sales) into its Graph site ID. */
export async function resolveSharePointSite(siteUrl: string, fetchImpl: typeof fetch = fetch): Promise<{ id: string; name: string }> {
  let u: URL;
  try {
    u = new URL(siteUrl.trim());
  } catch {
    throw new Error('Paste the full site address, e.g. https://yourcompany.sharepoint.com/sites/Sales');
  }
  if (u.protocol !== 'https:' || !/\.sharepoint\.com$/i.test(u.hostname)) throw new Error('That is not a SharePoint site address.');
  const path = u.pathname.replace(/\/+$/, '');
  const res = await fetchImpl(`https://graph.microsoft.com/v1.0/sites/${u.hostname}:${path || '/'}?$select=id,displayName`, {
    headers: { Authorization: `Bearer ${await getMicrosoftAccessToken()}` },
  });
  if (res.status === 403) throw new Error('Biscuit CRM does not have access to SharePoint sites yet. An admin needs to grant the Sites permission first.');
  if (!res.ok) throw new Error(`SharePoint could not find that site (${res.status}).`);
  const d = await res.json();
  return { id: d.id, name: d.displayName };
}

// ---- saved state ----

interface Saved {
  engine: SyncState;
  meta: BridgeMeta;
  /** What the space keeps its books in, once this device has agreed to it (homeCurrencySync.ts). */
  currency?: string;
  /** This computer has already sent its last about the books here. Choosing the space again mustn't send more. */
  split?: boolean;
  /** It joined while the books were moving, or had moved, and that isn't settled here yet. Its own books were never the team's. */
  newHere?: boolean;
  /** Somebody's said the books have moved, and they're still here. Nothing about money is sent or dropped meanwhile. `sending`: they've gone, so what was done here since goes out before anything's dropped. */
  doubt?: 'waiting' | 'sending';
  /**
   * Whether this computer's books may go to the space while the accounts are shared.
   * The switch is a shared record, so anyone who can write to the space can set it.
   * Missing before there was a question: then it's yes if it was sharing already.
   */
  agreed?: boolean;
  /** The VAT scheme this device last agreed with the team (ledgerSync.ts). */
  scheme?: string;
  /** The VAT number this device last agreed with the team (vatNumberSync.ts). */
  vatNumber?: string;
  /** The business details this device last agreed with the team (businessDetailsSync.ts). */
  details?: SeenDetails;
  /** Whose changes to the business's own settings count here (whoChanged.ts). */
  believed?: Partial<Record<GuardedKind, Believed>>;
  /** The kinds it's been asking about, so what was here before each isn't asked about. */
  asked?: GuardedKind[];
}

const stateKey = (s: TeamSyncSettings) => `team:${s.provider}:${s.siteId || 'drive'}:${s.spaceId}`;

async function loadSaved(s: TeamSyncSettings): Promise<Saved> {
  const row = await db.syncState.get(stateKey(s));
  if (row?.value) return row.value as Saved;
  return { engine: newSyncState(newRecordId(), s.actor), meta: { known: {} } };
}

const hasAgreed = (saved: Saved) => saved.agreed ?? saved.scheme !== undefined;
/**
 * Whether to ask before following the switch. A computer that only sells has
 * nothing the invoices don't say already. A director's or Finance's can have all
 * of the books, and so can one with bank statements on it.
 */
async function askFirst(newHere: boolean): Promise<boolean> {
  const lines = (await db.table('bankLines').toArray()).some((r) => !r.syncHash);
  if (!['MD', 'Finance'].includes(loadIdentity()?.role || '')) return lines;
  // Someone who's just joined a team that shares them already, and has none of their own.
  return !newHere || lines || (await db.table('journalEntries').count()) > 0;
}

/** The only way one is made here, so every one knows what its folder holds. Each folder has an engine and notes of its own, and never sees the other's. */
function engineFor(s: Place, store: ChangeLogStore, saved: Saved): SyncEngine {
  const engine = new SyncEngine(store, saved.engine);
  engine.holds = (spaceId, entityType) => spaceId === s.spaceId && s.folders.includes(folderOf(entityType));
  return engine;
}

/** One folder while it's being synced: what's saved for it, its engine, and how it went. */
interface Side {
  place: Place;
  saved: Saved;
  downloads: KeptDownloads;
  engine: SyncEngine;
  report: SyncReport;
}
const nothingYet = (): SyncReport => ({ pushed: {}, pulled: {}, rejectedBatches: [], errors: {}, spaces: [] });
const arrived = (x: Side) => !x.report.errors[x.place.spaceId];
const canWrite = (x: Side) => arrived(x) && x.report.spaces.find((i) => i.id === x.place.spaceId)?.access === 'write';
/** Sends what's been written since the folder was last synced in this run. */
async function pushMore({ engine, report }: Side) {
  const sent = await engine.push();
  for (const [k, n] of Object.entries(sent.pushed)) report.pushed[k] = (report.pushed[k] ?? 0) + n;
  Object.assign(report.errors, sent.errors);
}
/** How the whole team's sync went. With one folder, it's that folder's report. */
const together = (sides: Side[]): SyncReport => sides.length === 1 ? sides[0].report : {
  pushed: Object.assign({}, ...sides.map((x) => x.report.pushed)), pulled: Object.assign({}, ...sides.map((x) => x.report.pulled)), errors: Object.assign({}, ...sides.map((x) => x.report.errors)),
  rejectedBatches: sides.flatMap((x) => x.report.rejectedBatches), spaces: sides.flatMap((x) => x.report.spaces), begun: sides.flatMap((x) => x.report.begun ?? []), old: sides.flatMap((x) => x.report.old ?? []),
};

/** What's shared through Money, for taking it off a computer that doesn't use it. */
const MONEY_SPECS = [...SYNCED_TABLES, ...LEDGER_TABLES].filter((t) => folderOf(t.entityType) === 'money');

/** Changes the settings without starting sync again, unless somebody has chosen a different space meanwhile. */
function useSettings(change: (s: TeamSyncSettings) => TeamSyncSettings, was: TeamSyncSettings) {
  const now = loadTeamSyncSettings();
  if (!now || now.provider !== was.provider || now.spaceId !== was.spaceId) return;
  const next = change(now);
  globalThis.localStorage?.setItem(SETTINGS_KEY, JSON.stringify(next));
  if (next.inMoney || next.lost) guardBooks();
  globalThis.dispatchEvent?.(new Event(IN_MONEY_EVENT));
}

async function save(s: TeamSyncSettings, saved: Saved) {
  await db.syncState.put({ key: stateKey(s), value: saved, updatedAt: new Date().toISOString() });
}

function dexieTable(name: string): LocalTable {
  const t = db.table(name);
  return {
    all: () => t.toArray(),
    add: async (row) => {
      if (name === 'xpEvents' && row.key) {
        // The same award (same key) was already made on this device: it's one award, not two.
        const same = await t.where('key').equals(row.key).first();
        if (same) return;
      }
      return t.add(row);
    },
    update: async (key, changes) => {
      await t.update(key as any, changes);
    },
    remove: async (key) => {
      await t.delete(key as any);
    },
  };
}

// ---- which customer an invoice is for ----
//
// contactId is a number that differs on every device, so it is never shared.
// contactSyncId is the same for everyone, and each device works out its own
// contactId from it.

/** Gives invoices raised before sync was switched on their customer's shared ID. Run after contacts have theirs. */
export async function shareInvoiceCustomers(): Promise<void> {
  for (const inv of await db.invoices.toArray()) {
    if (inv.contactSyncId || inv.contactId == null) continue;
    const syncId = ((await db.contacts.get(inv.contactId)) as any)?.syncId;
    if (syncId) await db.invoices.update(inv.id, { contactSyncId: syncId });
  }
}

/** Points each shared invoice at this device's own copy of its customer. */
export async function linkInvoiceCustomers(): Promise<void> {
  const local = new Map((await db.contacts.toArray()).filter((c: any) => c.syncId).map((c: any) => [c.syncId, c.id]));
  for (const inv of await db.invoices.toArray()) {
    if (!inv.contactSyncId) continue;
    const id = local.get(inv.contactSyncId);
    if (inv.contactId !== id) await db.invoices.update(inv.id, { contactId: id });
  }
}

// ---- status ----

export interface TeamSyncStatus {
  running: boolean;
  /** This run is taking far longer than usual. */
  slow?: boolean;
  /** Change files fetched so far, when there are enough to take a while. */
  progress?: { done: number; total: number } | null;
  lastRunAt: string | null;
  lastResult: { recorded: number; added: number; updated: number; removed: number; pushed: number } | null;
  /**
   * The last run that actually sent or received something. Runs overlap (switching
   * sync on, the timer, Sync now), so the latest run often has nothing left to do;
   * these say when changes really went out and came in.
   */
  lastSent: { count: number; at: string } | null;
  lastReceived: { count: number; at: string } | null;
  /** This computer's own change files that had been deleted or altered in the shared folder, and were put back. */
  lastMended?: { count: number; at: string } | null;
  /** Change files that couldn't be trusted, so nothing in them was used. `names`: whose computers they say they're from. */
  leftOut?: { count: number; names: string[] } | null;
  /** Colleagues' computers whose oldest files in a shared folder only they can replace, and whether it's too late to read them. */
  oldFiles?: { by: string; expired: boolean }[];
  error: string | null;
  /** Why nothing is being shared, for the notice on every screen. Unlike `error`, it stays while the next try runs. */
  stopped: string | null;
  conflicts: SyncedRecord[];
  /** Whether this space shares the ledger and bank lines, and who switched it. Null until the first sync says. */
  ledger: LedgerSharing | null;
  /** Somebody's switched on sharing the accounts, and nobody here has said yes, so this computer's haven't gone anywhere. `name` is what they typed, and `by` is who the storage says it was. */
  ledgerAsk?: { name: string; by: string; entries: number; lines: number } | null;
  /** The team's VAT number, and this device's if it's a different one. Null until someone shares one. */
  vat: (SharedVatNumber & { differs?: string }) | null;
  /** Who last changed the team's business details, and which of this device's are different. Null until someone shares some. */
  details: { by: string; differs: string[] } | null;
  /** Changes to bank details, approval rules or the VAT number that somebody here has to look at first. `mine`: it's this person's job to decide for everyone. */
  asks?: (Asked & { mine: boolean })[];
  /** The books are on their way to a folder of their own, or there already. `left`: computers whose old files here still have some in. */
  move?: (MoneyMove & { /** Who the storage says said so. */ by: string; doubt: boolean; left: { who: string; mine: boolean }[]; /** Who has opened Money, and when. */ open: { who: string; at: string }[] }) | null;
}

let status: TeamSyncStatus = { running: false, lastRunAt: null, lastResult: null, lastSent: null, lastReceived: null, error: null, stopped: null, conflicts: [], ledger: null, vat: null, details: null };
let failures = 0, refusedFiles = 0;
let detailsChoice: 'team' | 'mine' | undefined;
const listeners = new Set<(s: TeamSyncStatus) => void>();
const emit = (patch: Partial<TeamSyncStatus>) => {
  status = { ...status, ...patch };
  listeners.forEach((l) => l(status));
};
const clock = (iso: string) => new Date(iso).toLocaleTimeString(locale());
const changeCount = (n: number) => `${n} ${n === 1 ? 'change' : 'changes'}`;

/** Said on the Team sync screen when some files couldn't be trusted. */
export function leftOutText({ count, names }: { count: number; names: string[] }): string {
  const one = count === 1, who = names.length ? ` ${one ? 'It says it’s' : 'They say they’re'} from ${names.join(' and ')}’s computer.` : '';
  return `${one ? 'A change file' : `${count} change files`} in the team folder can’t be trusted, so nothing in ${one ? 'it' : 'them'} was used.${who} ${one ? 'It may not have' : 'They may not have'} finished copying. If this is still here tomorrow, somebody may have changed ${one ? 'it' : 'them'}: check who can write to the folder.`;
}
/** What to do about colleagues' oldest files, in words. Empty if there are none. */
export function oldFilesText(files: TeamSyncStatus['oldFiles']): string {
  if (!files?.length) return '';
  const names = [...new Set(files.map((f) => f.by).filter(Boolean))].join(', ');
  const whose = `${files.length === 1 ? 'One colleague’s computer' : `${files.length} colleagues’ computers`}${names ? ` (${names})` : ''}`;
  const open = `Open the latest Biscuit there and let it sync`;
  return files.some((f) => f.expired)
    ? `${whose} left change files too old for Biscuit to read, so a computer that joins now won’t get what was in them. ${open}, and they’ll be put right.`
    : `${whose} has files here from before 27 December 2026. ${open} before ${new Date(LEGACY_SPACELESS_UNTIL).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}, or a computer that joins after that won’t get what’s in them.`.replace(/computers( \(.*?\))? has/, 'computers$1 have');
}

/** "Last synced 18:20:30. Sent 1 change at 18:20:14; received 2 changes at 18:19:02." */
export function syncSummary(s: Pick<TeamSyncStatus, 'lastRunAt' | 'lastSent' | 'lastReceived'>): string {
  if (!s.lastRunAt) return 'Waiting for the first sync.';
  const parts = [
    s.lastSent ? `sent ${changeCount(s.lastSent.count)} at ${clock(s.lastSent.at)}` : '',
    s.lastReceived ? `received ${changeCount(s.lastReceived.count)} at ${clock(s.lastReceived.at)}` : '',
  ].filter(Boolean);
  const tail = parts.length ? ` ${parts.join('; ').replace(/^./, (c) => c.toUpperCase())}.` : ' Nothing sent or received yet.';
  return `Last synced ${clock(s.lastRunAt)}.${tail}`;
}

export const teamSyncStatus = () => status;
export function onTeamSyncStatus(l: (s: TeamSyncStatus) => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** What a sync error means for the person looking at it, instead of the provider's own wording. */
export function syncErrorText(e: StorageError, s: Pick<TeamSyncSettings, 'provider' | 'spaceName'>): string {
  if (s.provider === 'folder' || s.provider === 'webdav') {
    return e.kind === 'not_found' ? `Biscuit CRM can't find “${s.spaceName}” any more, so nothing is being sent or received. Check the folder or server is connected and hasn't been moved.` : e.message;
  }
  const where = s.provider === 'google' ? 'Google Drive' : 'SharePoint';
  if (e.kind === 'quota' && !/\(507\)$/.test(e.message)) return `${where} has asked Biscuit CRM to slow down. Nothing is lost, and it will carry on by itself.`;
  if (e.kind === 'not_found') return `You can no longer open “${s.spaceName}”. It was unshared or deleted, so nothing is being sent or received. Ask its owner to share it with you again in ${where}.`;
  if (e.kind === 'permission_denied' && !/\(401\)$/.test(e.message)) return `You can view “${s.spaceName}” but not change it. Your own changes stay on this device until its owner gives you edit access in ${where}.`;
  return e.message;
}

// ---- running ----

const ANSWER_WITHIN_MS = 15_000;
const SLOW_AFTER_MS = 20_000;
/** Fewer files than this arrive too quickly to be worth counting on screen. */
const SHOW_PROGRESS_FROM = 100;
const LONGEST_WAIT_MS = 60 * 60_000;
/** Storage that asked for a pause, and until when. Asking again sooner makes the pause longer. */
let pause: { key: string; until: number } | null = null;
let asking: { key: string; answer: Promise<Result<SpaceInfo>> } | null = null;

/**
 * Asks a folder or server for the space before starting a run. When a network
 * drive has gone, the computer takes about 20 seconds to give up on each file,
 * and a run touches many, so without this a sync hangs for minutes. Only one
 * question waits at a time: a later run joins it instead of adding another.
 */
export async function storageAnswers(key: string, ask: () => Promise<Result<SpaceInfo>>, withinMs = ANSWER_WITHIN_MS): Promise<string | null> {
  if (asking?.key !== key) {
    const mine = { key, answer: ask() };
    asking = mine;
    mine.answer.catch(() => {}).finally(() => { if (asking === mine) asking = null; });
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'late'>((r) => { timer = setTimeout(() => r('late'), withinMs); });
  const got = await Promise.race([asking!.answer, late]).finally(() => clearTimeout(timer));
  const waiting = 'Your changes are safe on this device and will go out when it’s back.';
  if (got === 'late') return `The shared folder or server isn’t answering. Check it’s connected. ${waiting}`;
  if (got.ok || got.error.kind === 'permission_denied') return null; // the run itself reports a permission problem
  return got.error.kind === 'not_found'
    ? `Biscuit CRM can’t find the shared space. Check the network drive or server is connected, and that the folder hasn’t been moved or deleted. ${waiting}`
    : `The shared folder or server can’t be reached. Check it’s connected. ${waiting}`;
}

/**
 * A single failed try over the internet is usually a blip, so it takes two. A
 * folder, a server or a space that has gone won't mend itself in a minute.
 * Someone who can only view isn't stopped: they still get everything.
 */
function whyStopped(s: TeamSyncSettings, problems: { text: string; sure: boolean }[]): string | null {
  failures = problems.length ? failures + 1 : 0;
  if (!problems.length) return null;
  const own = s.provider === 'folder' || s.provider === 'webdav';
  return own || failures > 1 || problems.some((p) => p.sure) ? problems.map((p) => p.text).join(' ') : null;
}

/** What Chrome, Firefox and Safari each throw when a request never got an answer. */
const offline = (e: unknown) => e instanceof TypeError && /failed to fetch|networkerror|load failed/i.test(e.message);

let queue: Promise<unknown> = Promise.resolve();
/** One run at a time, so two runs never interleave writes to the same state. */
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = queue.then(fn, fn);
  queue = next.catch(() => {});
  return next;
}

/** This device's business details differ from the team's: use the team's here, or give the team these. */
export function chooseDetails(choice: 'team' | 'mine') {
  detailsChoice = choice;
  return runTeamSyncNow();
}

/** Who can decide for everyone. The others can only decide for their own computer. */
const mayDecide = async (kind: GuardedKind) => (kind === 'businessSetup' ? mayChangeSetup() : kind === 'departmentTools' ? ['MD', 'IT'].includes(loadIdentity()?.role || '') : ['MD', 'Finance'].includes(loadIdentity()?.role || ''));

function viewsOf(engine: SyncEngine, spaceId: string, saved: Saved): Record<GuardedKind, View> {
  // A company in the UK has no rates of its own, so there's nothing to ask about.
  const see = (k: GuardedKind): View => (k === 'taxRates' && ukTax() ? { data: null, asks: [] } : believe(engine, spaceId, k, saved.believed?.[k]));
  return Object.fromEntries(ALL_GUARDED.map((k) => [k, see(k)])) as Record<GuardedKind, View>;
}

/** A person's answer about a change that's waiting. `yes` uses it. Finance or a director decides for everyone; anyone else, for this computer. */
export async function answerChange(kind: GuardedKind, version: string, yes: boolean): Promise<void> {
  await serial(async () => {
    const s = settingsNow(), { place, saved, engine } = await everyoneNow(s), view = viewsOf(engine, place.spaceId, saved)[kind];
    const now = answer(engine, place.spaceId, kind, view, version, yes, await mayDecide(kind), loadIdentity()?.name || s.actor || 'Someone');
    await save(place, { ...saved, believed: { ...saved.believed, ...(now ? { [kind]: now } : {}) }, engine: engine.exportState() });
  });
  inWords(await runTeamSyncNow());
}

export function runTeamSyncNow(): Promise<TeamSyncResult | null> {
  return serial(async () => {
    const s = loadTeamSyncSettings();
    if (!s?.enabled || !workspaceIsCurrent() || isSample()) return null; // made-up records must never reach a real team
    if (s.provider === 'google' && !googleTeamSyncOn()) {
      emit({ running: false, error: GOOGLE_TEAM_SYNC_OFF, stopped: GOOGLE_TEAM_SYNC_OFF });
      return null;
    }
    if (pause && pause.key === stateKey(s) && Date.now() < pause.until) return null;
    pause = null;
    emit({ running: true, slow: false, error: null, progress: null });
    const slow = setTimeout(() => emit({ slow: true }), SLOW_AFTER_MS);
    const sides: Side[] = [];
    try {
      const places = placesOf(s);
      let locks = await loadLocks(), tables = withoutLocked(SYNCED_TABLES, locks);
      let unreachable: StorageError | null = null;
      // Chrome can take the permission back when the page reloads. Reading fails too, so this isn't someone who can only view.
      if (s.provider === 'folder') {
        const folder = await folderState('team');
        if (folder.name && !folder.allowed) throw new Error(FOLDER_NEEDS_PERMISSION);
      }
      for (const place of places) {
        if (s.provider === 'folder' || s.provider === 'webdav') {
          let gone = false;
          const problem = await storageAnswers(`${s.provider}/${place.spaceId}`, async () => { const r = await storeFor(s).getSpace(place.spaceId); gone = !r.ok && r.error.kind === 'not_found'; return r; });
          if (problem && !sides.length) throw new Error(problem);
          if (problem) unreachable = { kind: gone ? 'not_found' : 'retryable', message: `${place.spaceName}: ${problem}` }; // the rest of the team's work goes on without it
        }
        const kept = await loadSaved(place);
        const downloads = new KeptDownloads(storeFor(s), db.syncState as unknown as KeptTable, stateKey(place), places.filter((p) => p !== place).map(stateKey));
        await downloads.open();
        const engine = engineFor(place, downloads, kept);
        engine.clean = (type, d) => stripAll(type, d, locks);
        sides.push({ place, saved: kept, downloads, engine, report: nothingYet() });
      }
      // With one folder, these are the same one. There's no `money` if the team's is one this computer can't open.
      const everyone = sides[0];
      let money: Side | undefined = sides.find((x) => x.place.folders.includes('money'));
      const sideOf = (spec: TableSpec) => sides.find((x) => x.place.folders.includes(folderOf(spec.entityType)))!;
      const shared = (all: TableSpec[]) => all.filter(sideOf); // the rest stays where it is, sent nowhere
      tables = shared(tables);
      /** For the rest of this run, nothing about money is sent or taken: it's on its way to a folder of its own, or already there. */
      const leaveMoney = () => { if (money !== everyone) return; everyone.place.folders = ['everyone']; money = undefined; tables = shared(tables); };
      // Kept until there's nothing in doubt, however many syncs that takes: a move can finish after somebody's first.
      const newHere = !everyone.saved.currency || !!everyone.saved.newHere;
      everyone.saved.newHere = newHere;
      const { engine, saved } = everyone;
      // Before anything new arrives: what a computer was using before it knew to ask stays, unasked.
      saved.believed = alreadyUsed(engine, s.spaceId, saved.asked, saved.believed);
      saved.asked = ALL_GUARDED;
      const progress = (done: number, total: number) => { if (total >= SHOW_PROGRESS_FROM && done % 25 === 0) emit({ progress: { done, total } }); };
      let joining: SyncReport | null = null;
      if (!saved.currency) {
        // Nothing of this computer's is sent, and nothing of theirs lands, until both are in the same currency.
        joining = await engine.sync(s.spaceId, progress);
        const problem = joining.errors[s.spaceId];
        if (problem && !joining.begun?.includes(s.spaceId)) {
          // Stopped before the space could say. What did arrive is kept, and if the storage said to slow down, wait as long as it asked.
          await save(s, { ...saved, engine: engine.exportState() });
          if (problem.kind === 'quota') pause = { key: stateKey(s), until: Date.now() + Math.min(problem.retryAfterMs ?? 0, LONGEST_WAIT_MS) };
          throw new Error(syncErrorText(problem, s));
        }
        if (onlyBooks(engine, s.spaceId)) throw new Error(`“${s.spaceName}” only has a team’s books in it, so it can’t be the folder everyone uses. Choose that one first, then this one for the books.`);
        await joinCurrency(engine, s.spaceId);
        joinRates(engine, s.spaceId);
        saved.currency = home();
      }
      sendZone(engine, s.spaceId);
      sendRates(engine, s.spaceId, loadIdentity()?.name || s.actor || '', viewsOf(engine, s.spaceId, saved).taxRates);
      const notSynced = (e: StorageError): SyncReport => ({ ...nothingYet(), errors: { [money.place.spaceId]: e } });
      /** The second folder, once the first has gone. If the storage has said to slow down, or can't be reached, it isn't asked. */
      const syncMoney = async (asked: SyncReport) => {
        const stop = unreachable ?? Object.values(asked.errors).find((e) => e.kind === 'quota');
        if (stop) return notSynced(stop);
        return money.engine.sync(money.place.spaceId, progress);
      };
      let first: SyncReport | null = null;
      if (money && money !== everyone && !money.saved.currency) {
        // The same goes for the books: see what's there before adding to it. The currency was settled above.
        first = await syncMoney(joining ?? nothingYet());
        if (!first.errors[money.place.spaceId] || first.begun?.includes(money.place.spaceId)) money.saved.currency = home();
      }
      const ready = (x: Side) => !!x.saved.currency;
      // What's changed here since the last sync goes out first, if the move is over: a computer
      // with both folders carries it across. But a newcomer's own books were never the team's.
      const before = moneyMove(engine, s.spaceId), split = money !== everyone;
      if (before && (before.state === 'moving' || newHere || saved.split || saved.doubt === 'waiting')) leaveMoney();
      const sentMoney = money === everyone;
      let recorded = 0;
      await prepareStock();
      await ensureSyncIds();
      // Before anything's noted, so a change that isn't allowed is put back here instead of being sent.
      await settleKept(engine, s.spaceId).catch((e) => console.warn('Details only some can change couldn’t be checked this time:', e));
      let ix = await loadRefIndex();
      const seesPay = ['MD', 'Finance'].includes(loadIdentity()?.role || '');
      // The ledger goes first: a payment taken while this runs is then on the
      // invoice without its entries for a minute, never the other way round.
      // Choosing the books' own folder was saying yes. In the one everyone uses, a person says it.
      const follows = money !== everyone || hasAgreed(saved) || !(await askFirst(newHere));
      const shareLedger = !!money && ready(money) && ((follows && !!ledgerSharing(money.engine, money.place.spaceId)?.on)
        // The switch goes with the books. What was shared from here until then still is, this once.
        || (saved.doubt === 'sending' && !ledgerSharing(engine, s.spaceId) && (await db.table('journalEntries').toArray()).some((r) => !!r.syncHash)));
      let scheme = money?.saved.scheme;
      if (shareLedger) {
        scheme = followScheme(money.engine, money.place.spaceId, scheme);
        await prepareLedger();
        for (const spec of LEDGER_TABLES) recorded += await recordLocalChanges(money.engine, dexieTable(spec.table), spec, money.place.spaceId, money.saved.meta, ix);
      }
      // In the folder everyone uses, projects go with the books. The books' own folder is only for people who can see them.
      const withBooks = (spec: TableSpec, shared: boolean) => spec.entityType !== 'projectCost' || !money || money !== everyone || shared;
      if (money && money === everyone && ready(money) && !newHere && !saved.doubt && !ledgerSharing(money.engine, money.place.spaceId)?.on && !shareLedger) recorded += await takeBackProjects(money.engine, money.place.spaceId, money.saved.meta, seesPay);
      for (const spec of tables) {
        const side = sideOf(spec), { engine, place, saved } = side;
        if (!ready(side)) continue; // noted once it's been read
        if (!withBooks(spec, shareLedger)) continue;
        if (spec.entityType === 'transaction') recorded += await takeBackWages(engine, place.spaceId);
        recorded += await withdrawPrivate(engine, dexieTable(spec.table), spec, place.spaceId, saved.meta, seesPay);
        if (spec.table === 'invoices') await shareInvoiceCustomers(); // contacts come first in the list, so they have IDs by now
        recorded += await recordLocalChanges(engine, dexieTable(spec.table), spec, place.spaceId, saved.meta, ix);
      }
      // In the same file as the records they go with, so nobody has one without the other.
      await sendLocked(engine, s.spaceId).catch((e) => console.warn('Locked details couldn’t be sent this time:', e));
      // Each record now says its change is noted, so keep the notes before anything can go
      // wrong. Without them (no internet, or the tab closed), the next sync would see nothing
      // to send, and put the old version back.
      for (const x of sides) if (x.engine.waiting) await save(x.place, { ...x.saved, engine: x.engine.exportState() });
      // Asking again straight after being told to wait would only make it longer.
      const report = everyone.report = joining?.errors[s.spaceId] ? joining : await engine.sync(s.spaceId, progress);
      if (joining && report !== joining) { report.pulled[s.spaceId] = (report.pulled[s.spaceId] ?? 0) + (joining.pulled[s.spaceId] ?? 0); report.rejectedBatches.unshift(...joining.rejectedBatches); }
      checkCurrency(engine, s.spaceId);
      const move = moneyMove(engine, s.spaceId);
      if (move) leaveMoney();
      else if (arrived(everyone)) saved.newHere = undefined;
      let lost = s.lost;
      await takeZone(engine, s.spaceId);
      // Money second, so the invoices and people its records point at are here first. If the
      // storage has said to slow down, it means this folder too.
      if (money && money !== everyone) {
        const id = money.place.spaceId;
        money.report = first?.errors[id] ? first : await syncMoney(report);
        if (first && money.report !== first) { money.report.pulled[id] = (money.report.pulled[id] ?? 0) + (first.pulled[id] ?? 0); money.report.rejectedBatches.unshift(...first.rejectedBatches); }
        // Before anything reaches the records: hidden as soon as the storage says no, and back as soon as it says yes.
        if (lost && !money.report.errors[id]) { lost = undefined; useSettings((now) => ({ ...now, lost: undefined }), s); }
        else if (!lost && move?.state === 'moved' && arrived(everyone) && refused(money.report, id)) {
          lost = { since: new Date().toISOString(), ask: move.ask, saw: Object.fromEntries(openers(engine, s.spaceId).map((o) => [o.deviceId, o.at])) };
          useSettings((now) => ({ ...now, lost }), s);
        }
      }
      for (const x of sides) if (canWrite(x)) {
        let missing = 0;
        for (const spec of shareLedger ? [...LEDGER_TABLES, ...tables] : tables) if (sideOf(spec) === x && withBooks(spec, shareLedger)) missing += await shareMissing(x.engine, dexieTable(spec.table), spec, x.place.spaceId, x.saved.meta, ix);
        if (missing) {
          recorded += missing;
          await pushMore(x);
        }
      }
      let agreed: Awaited<ReturnType<typeof followKept>> | null = null;
      try {
        // Before anything reaches the records, so a detail that's just been locked never lands on one.
        const r = await followLocks(engine, s.spaceId, canWrite(everyone), SYNCED_TABLES, ix);
        ({ locks } = r);
        tables = shared(withoutLocked(SYNCED_TABLES, locks, r.costs));
        if (await followPrivateApps(engine, s.spaceId, { writes: canWrite(everyone), ...r.team }).catch((e) => { console.warn('Private apps couldn’t be followed this time:', e); return false; })) r.changed = true;
        if (await followOutsideForms(engine, s.spaceId, { writes: canWrite(everyone), ...r.team }).catch((e) => { console.warn('Forms from outside a private app couldn’t be followed this time:', e); return false; })) r.changed = true;
        agreed = await followKept(engine, s.spaceId, { writes: canWrite(everyone), ...r.team });
        const { keep } = agreed;
        tables = tables.map((spec) => ({ ...spec, keep: keep(spec.entityType) }));
        if (r.changed || agreed.changed) await pushMore(everyone);
      } catch (e) { console.warn('Locked details couldn’t be followed this time:', e); }
      for (const x of sides) await combinePayments(x.engine, x.place.spaceId, x.report);
      await takeRates(viewsOf(engine, s.spaceId, saved).taxRates);
      let vatNumber = saved.vatNumber, vatDiffers: string | undefined, newSetup = false;
      let details = saved.details, detailsDiffer: string[] = [];
      const views = viewsOf(engine, s.spaceId, saved);
      if (!report.errors[s.spaceId]) { // only once the team's has had a chance to arrive
        const writes = report.spaces.find((x) => x.id === s.spaceId)?.access === 'write';
        const who = loadIdentity();
        const before = sharedVatNumber(engine, s.spaceId), setupBefore = sharedSetup(engine, s.spaceId), toolsBefore = sharedDepartmentTools(engine, s.spaceId);
        ({ seen: vatNumber, differs: vatDiffers } = await followVatNumber(engine, s.spaceId, vatNumber, writes && ['MD', 'Finance'].includes(who?.role || ''), who?.name || 'Someone', views.vatNumber));
        const detailsBefore = JSON.stringify(sharedDetails(engine, s.spaceId));
        const followed = await followDetails(engine, s.spaceId, details, { name: who?.name || 'Someone', email: who?.email, mayChange: writes && ['MD', 'Finance'].includes(who?.role || ''), isMD: who?.role === 'MD' }, views.businessDetails, detailsChoice);
        detailsChoice = undefined;
        details = followed.seen;
        detailsDiffer = followed.differs.map((k) => DETAIL_LABELS[k]);
        newSetup = await followSetup(engine, s.spaceId, writes, views.businessSetup);
        newSetup = await followDepartmentTools(engine, s.spaceId, writes, views.departmentTools) || newSetup;
        if (sharedVatNumber(engine, s.spaceId)?.at !== before?.at || sharedSetup(engine, s.spaceId)?.at !== setupBefore?.at || sharedDepartmentTools(engine, s.spaceId)?.at !== toolsBefore?.at || JSON.stringify(sharedDetails(engine, s.spaceId)) !== detailsBefore) await pushMore(everyone);
      }
      if (money) await followBankVotes(money.engine, money.place.spaceId);
      const applied: Applied = { added: 0, updated: 0, removed: 0 };
      const booksOn = !!money && follows && !!ledgerSharing(money.engine, money.place.spaceId)?.on;
      for (const spec of tables) {
        if (!withBooks(spec, booksOn)) continue;
        const { engine, place, saved } = sideOf(spec);
        const a = await applyRemoteChanges(engine, dexieTable(spec.table), spec, place.spaceId, saved.meta, ix);
        applied.added += a.added;
        applied.updated += a.updated;
        applied.removed += a.removed;
        // New staff or customers from this table can be pointed at by the tables after it.
        if (spec.key === 'auto' && a.added) ix = await loadRefIndex();
      }
      for (const spec of tables) await resolvePendingRefs(dexieTable(spec.table), spec, ix);
      // Anything agreed whose record didn't arrive with it.
      if ((applied.added || applied.updated || agreed?.changed || agreed?.fresh) && await settleKept(engine, s.spaceId, canWrite(everyone), true).catch((e) => { console.warn('Details only some can change couldn’t be checked this time:', e); return false; })) await pushMore(everyone);
      await linkInvoiceCustomers();
      const said = money ? ledgerSharing(money.engine, money.place.spaceId) : null, asking = !!said?.on && !follows, ledger = asking ? null : said;
      // Yes lasts until it's switched off. Switched on again, by whoever, it's asked again.
      if (money === everyone && !move && !saved.doubt && arrived(everyone)) saved.agreed = !!ledger?.on;
      if (ledger?.on) {
        scheme = followScheme(money.engine, money.place.spaceId, scheme);
        await prepareLedger();
        for (const spec of LEDGER_TABLES) {
          const a = await applyRemoteChanges(money.engine, dexieTable(spec.table), spec, money.place.spaceId, money.saved.meta, ix);
          applied.added += a.added;
          applied.updated += a.updated;
          applied.removed += a.removed;
        }
        // Only once everything has arrived (from both folders: it goes by the invoices as well as the books), and only by someone whose corrections the others will get.
        if (shareLedger && sides.every(arrived) && canWrite(money)) {
          await settleLedger(new Set(sides.flatMap((x) => conflictsFor(x.engine, x.place.spaceId)).map((c) => c.id)));
        }
      } else scheme = undefined;
      // A return two people checked apart: once one answer's been chosen, the count follows it.
      if (arrived(everyone) && canWrite(everyone)) await settleBack(new Set(conflictsFor(engine, s.spaceId).map((c) => c.id)));
      const recounted = await recountStock();
      try {
        if (await followChat(engine, s.spaceId, canWrite(everyone))) await pushMore(everyone);
      } catch (e) { console.warn('Private messages couldn’t be followed this time:', e); } // never at the cost of the records
      let mended = 0, nowInMoney: string | undefined, removed = false, kept = false, back = false;
      for (const x of sides) if (canWrite(x)) {
        try { mended += await x.engine.mend(x.place.spaceId); } catch (e) { console.warn('Biscuit CRM: this computer’s own change files couldn’t be checked this time.', e); }
      }
      const conflicts = sides.flatMap((x) => conflictsFor(x.engine, x.place.spaceId)).filter((c) => !CHAT_TYPES.has(c.entityType) && !LOCK_TYPES.has(c.entityType) && !isGuarded(c.entityType));
      // Someone who can only view has nothing the team is waiting for.
      const viewer = report.errors[s.spaceId]?.kind === 'permission_denied' || report.spaces.find((x) => x.id === s.spaceId)?.access === 'read';
      if (move?.state === 'moved' && (arrived(everyone) || viewer)) {
        if (split && money && canWrite(money)) {
          // Something a computer that was away has sent since. Into Money before it's taken out of here.
          if (carryOver(engine, s.spaceId, money.engine, money.place.spaceId)) await pushMore(money);
          if (!money.engine.waiting && canWrite(everyone) && takeOut(engine, s.spaceId)) await pushMore(everyone);
        }
        if (split) saved.split = true;
        if (!s.money && !s.inMoney && (sentMoney || saved.doubt || newHere || saved.split) && (!engine.waiting || viewer)) {
          const had = !saved.split && (sentMoney || !!saved.doubt);
          if (had && strays(engine, s.spaceId).length) saved.doubt = 'waiting';
          else if (saved.doubt === 'waiting') saved.doubt = 'sending';
          else {
          saved.doubt = undefined;
          // Everything from here is safely with the team, so what they shared goes. Anything never shared stays, unseen.
          nowInMoney = move.ask;
          saved.split = true;
          saved.newHere = undefined;
          if (sentMoney && seesPay) kept = true;
          else if (sentMoney) {
            // Written down first. If Biscuit closed half way, what's gone from here would look like deletions.
            await save(everyone.place, { ...saved, engine: engine.exportState() });
            for (const spec of MONEY_SPECS) applied.removed += await letGo(dexieTable(spec.table), spec, saved.meta, (r) => !!r.syncHash);
            await forgetBankVotes();
          }
          }
        }
        if (money && split && arrived(money) && canWrite(everyone) && sayReady(engine, s.spaceId, { open: new Date().toISOString() })) await pushMore(everyone);
        if (money && lost && refused(money.report, money.place.spaceId) && timeToRemove(lost, openers(engine, s.spaceId), engine.deviceId, money.engine.unsent(money.place.spaceId).length)) {
          // The same as above, and it matters more: let back in, this computer would delete the books for everyone.
          money.saved.meta = { known: {} };
          await save(money.place, { ...money.saved, engine: money.engine.exportState() });
          for (const spec of MONEY_SPECS) applied.removed += await letGo(dexieTable(spec.table), spec, money.saved.meta, (r) => !!r.syncHash);
          await forgetBankVotes();
          nowInMoney = move.ask;
          removed = true;
        }
        if (canWrite(everyone) && !nowInMoney && !sentMoney && !saved.doubt) {
          try { if ((await engine.cleanFiles(s.spaceId, storeFor(s))).done && sayReady(engine, s.spaceId, { clean: true })) await pushMore(everyone); }
          catch (e) { console.warn('Biscuit CRM: this computer’s old files will be cleaned another time.', e); }
        }
      }
      if (!move && arrived(everyone) && calledOff(engine, s.spaceId) && (s.inMoney || s.money || saved.split || saved.doubt)) {
        if (s.money && saved.split) { // They really have moved, whoever says otherwise.
          if (money && canWrite(money) && canWrite(everyone)) { sayMove(engine, s.spaceId, { state: 'moved', ask: loadIdentity()?.name || s.actor || '', at: new Date().toISOString() }); await pushMore(everyone); }
        } else {
          await bringBack(engine, s.spaceId, saved, !!s.money);
          back = true;
        }
      }
      const after = viewsOf(engine, s.spaceId, saved); // with anything just said here
      saved.believed = Object.fromEntries(Object.entries(after).filter(([, v]) => v.now).map(([k, v]) => [k, v.now!]));
      const vat = after.vatNumber.data as SharedVatNumber | null, teamDetails = after.businessDetails.data && readDetails(after.businessDetails.data);
      const asks: (Asked & { mine: boolean })[] = [];
      for (const v of Object.values(after)) for (const a of v.asks) asks.push({ ...a, mine: !viewer && await mayDecide(a.kind) });
      Object.assign(saved, { vatNumber, details });
      if (money) money.saved.scheme = scheme;
      for (const x of sides) {
        await save(x.place, { ...x.saved, engine: x.engine.exportState() });
        await x.downloads.clear();
        if (removed && x === money) await db.syncState.delete(stateKey(x.place)); // it has a copy of all of them
      }
      if (nowInMoney !== undefined) useSettings((now) => ({ ...now, inMoney: { ask: nowInMoney!, ...(kept ? { kept: true } : {}) }, making: undefined, ...(removed ? { money: undefined, lost: undefined, arriving: undefined } : {}) }), s);
      else if (back) useSettings(asBefore, s);
      else if (s.arriving && money && arrived(money)) useSettings((now) => ({ ...now, arriving: undefined }), s);
      const whole = together(sides);
      // Being taken out of Money isn't something going wrong: the screens say who to ask.
      const errors = Object.values(whole.errors).filter((e) => !(lost && money && e === money.report.errors[money.place.spaceId])), nameOf = (e: StorageError) => ({ provider: s.provider, spaceName: sides.find((x) => Object.values(x.report.errors).includes(e))?.place.spaceName ?? s.spaceName });
      // Shut out of a folder. If they're let back in, it may be to that folder alone, which Microsoft's list of what's new leaves out. So it has to earn its place again (whatsNew.ts).
      if (errors.some((e) => e.kind === 'not_found')) listings.clear();
      const slowDown = errors.find((e) => e.kind === 'quota');
      if (slowDown) pause = { key: stateKey(s), until: Date.now() + Math.min(slowDown.retryAfterMs ?? 0, LONGEST_WAIT_MS) };
      // This computer's own are put back (mend), and said so. Ones the engine refused are only seen once, so they're remembered until the page closes.
      const doubted = s.provider === 'folder' || s.provider === 'webdav' ? sides.flatMap((x) => doubtedFiles(x.place.spaceId)).filter((d) => d.deviceId !== engine.deviceId) : [];
      refusedFiles += whole.rejectedBatches.length;
      const leftOut = { count: doubted.length + refusedFiles, names: [...new Set(doubted.flatMap((d) => d.by ?? []))] };
      const at = new Date().toISOString();
      const pushed = Object.values(whole.pushed).reduce((a, b) => a + b, 0);
      const received = applied.added + applied.updated + applied.removed;
      emit({
        running: false,
        progress: null,
        lastRunAt: at,
        lastResult: { recorded, ...applied, pushed },
        ...(pushed ? { lastSent: { count: pushed, at } } : {}),
        ...(mended ? { lastMended: { count: mended, at } } : {}),
        ...(received ? { lastReceived: { count: received, at } } : {}),
        leftOut: leftOut.count ? leftOut : null,
        oldFiles: [...new Map((whole.old ?? []).map((o) => [o.deviceId, { by: o.by, expired: o.expired }])).values()],
        error: errors.length ? [...new Set(errors.map((e) => syncErrorText(e, nameOf(e))))].join(' ') : null,
        stopped: whyStopped(s, errors.filter((e) => (e.kind !== 'permission_denied' || /\(401\)$/.test(e.message)) && !(e.kind === 'quota' && (pushed || Object.values(whole.pulled).some((n) => n > 0)))).map((e) => ({ text: syncErrorText(e, nameOf(e)), sure: e.kind === 'not_found' }))),
        conflicts,
        ledger,
        ledgerAsk: asking ? { name: said.by, by: money.engine.authorOf(money.engine.get(LEDGER_SWITCH_ID)!), entries: await db.table('journalEntries').count(), lines: await db.table('bankLines').count() } : null,
        vat: vat && { ...vat, differs: vatDiffers },
        asks,
        details: teamDetails && { by: teamDetails.by, differs: detailsDiffer },
        move: move && { ...move, by: movedBy(engine, s.spaceId), doubt: !!saved.doubt, open: openers(engine, s.spaceId).map(({ who, at }) => ({ who, at })), left: move.state === 'moved' ? notCleaned(engine, s.spaceId) : [] },
      });
      if (applied.added + applied.updated + applied.removed + recounted || newSetup) globalThis.dispatchEvent?.(new Event('biscuit-contacts-changed'));
      if (!errors.length) for (const x of sides) if (canWrite(x)) {
        // Everything is saved and on screen by now, so this can't lose anything.
        try {
          if (await x.engine.summarise(x.place.spaceId, storeFor(s))) await save(x.place, { ...x.saved, engine: x.engine.exportState() });
        } catch (e) { console.warn('Biscuit CRM: summing up this computer’s changes will be tried again later.', e); }
      }
      return { report: whole, recorded, applied, conflicts };
    } catch (err) {
      for (const x of sides) await x.downloads.stopped();
      const text = offline(err) ? 'There’s no internet connection just now. What you change is kept here, and goes to your team when it’s back.' : err instanceof Error ? err.message : 'Sync failed.';
      emit({ running: false, progress: null, lastRunAt: new Date().toISOString(), error: text, stopped: whyStopped(s, [{ text, sure: false }]) });
      return null;
    } finally {
      clearTimeout(slow);
    }
  });
}

const versionsOf = (r: SyncedRecord) => [{ version: r.version, deleted: r.deleted, data: r.data }, ...r.conflicts];

/** Nothing for a person to choose between: the versions only differ in when they were saved. */
export function sameContents(versions: { deleted: boolean; data: Record<string, unknown> }[], when: string[] = ['updatedAt']): boolean {
  if (versions.some((v) => v.deleted)) return false;
  const text = (d: Record<string, unknown>) => JSON.stringify(Object.keys(d).filter((k) => !when.includes(k) && d[k] !== undefined).sort().map((k) => [k, d[k]]));
  return new Set(versions.map((v) => text(v.data || {}))).size === 1;
}

/**
 * Settles what needs nobody's opinion: invoices where two people each recorded
 * a payment (both are kept), customers where they changed different details, purchase
 * orders where one booked in a delivery, orders one of them has sent, tax rates, and
 * records both people left the same. Skipped
 * for people who can only view.
 */
export async function combinePayments(engine: SyncEngine, spaceId: string, report: SyncReport): Promise<void> {
  if (report.errors[spaceId] || report.spaces.find((x) => x.id === spaceId)?.access !== 'write') return;
  let merged = 0;
  for (const r of conflictsFor(engine, spaceId)) {
    if (isGuarded(r.entityType)) continue; // it would put one person's change in another's name
    if (!FOLDER_OF.has(r.entityType)) continue; // from a newer Biscuit, which knows what to do with it
    // Without locked details: someone who still had one isn't disagreeing about anything a person here can settle.
    const tidy = (d: Record<string, unknown>) => engine.clean?.(r.entityType, d) ?? d, was = engine.before(r.id);
    const versions = versionsOf(r).map((v) => ({ ...v, data: tidy(v.data) }));
    // Two people can each have added a supplier from the same list, at different times.
    const data = sameContents(versions, r.entityType === 'vendor' ? ['updatedAt', 'recordedAt'] : undefined) ? versions[0].data : r.entityType === 'invoice' ? autoMerge(versions) : r.entityType === 'contact' ? mergeCustomer(was && tidy(was), versions) : r.entityType === 'purchaseOrder' ? mergePurchaseOrder(was && tidy(was), versions) : r.entityType === 'dispatchOrder' ? mergeOrder(versions) : mergeLedger(r.entityType, versions);
    if (!data) continue;
    engine.put(spaceId, r.entityType, r.id, data, { resolves: versions.map((v) => v.version) });
    merged++;
  }
  if (!merged) return;
  const sent = await engine.push();
  for (const [k, n] of Object.entries(sent.pushed)) report.pushed[k] = (report.pushed[k] ?? 0) + n;
  Object.assign(report.errors, sent.errors);
}

/**
 * Keep one version of a conflicted record, then sync so everyone gets the decision.
 * On an invoice, payments only the other version has are kept too, unless they
 * may be the same payment twice. bothPayments says they are both real.
 */
export function resolveConflict(recordId: string, keepVersion: string, bothPayments = false): Promise<void> {
  return serial(async () => {
    const s = loadTeamSyncSettings();
    if (!s) throw new Error('Team sync is not set up.');
    const locks = await loadLocks();
    // Whichever folder it's in. If it's in neither, the last one says so, as it always has.
    let place!: Place, saved!: Saved, engine!: SyncEngine;
    for (place of placesOf(s)) {
      saved = await loadSaved(place);
      engine = engineFor(place, storeFor(s), saved);
      engine.clean = (type, d) => stripAll(type, d, locks);
      if (conflictsFor(engine, place.spaceId).some((c) => c.id === recordId)) break;
    }
    const r = engine.get(recordId);
    const versions = r ? versionsOf(r) : [];
    const keep = versions.find((v) => v.version === keepVersion);
    const clash = r?.entityType === 'invoice' ? paymentClash(versions) : 'none';
    if (r && keep && (clash === 'add' || (clash === 'ask' && bothPayments))) {
      engine.put(r.spaceId, r.entityType, r.id, withAllPayments(keep, versions), { resolves: versions.map((v) => v.version) });
    } else {
      engine.resolve(recordId, keepVersion);
    }
    await save(place, { ...saved, engine: engine.exportState() });
  }).then(() => runTeamSyncNow().then(() => undefined));
}

/**
 * Shares the ledger and bank lines with everyone in the space, or stops. Every
 * device follows on its next sync. Entries already shared stay where they are.
 */
export function shareLedgerWithTeam(on: boolean, scheme: string, by: string): Promise<void> {
  return serial(async () => {
    const s = loadTeamSyncSettings();
    if (!s?.enabled) throw new Error('Switch team sync on first.');
    const place = placeOf(s, LEDGER_SWITCH), saved = await loadSaved(place);
    const engine = engineFor(place, storeFor(s), saved);
    setLedgerSharing(engine, place.spaceId, { on, scheme, by, at: new Date().toISOString() });
    await save(place, { ...saved, engine: engine.exportState(), scheme: on ? scheme : undefined, agreed: on });
  }).then(() => runTeamSyncNow().then(() => undefined));
}

/** The person here says yes: this computer's books go to the space, and the team's come here. */
export async function agreeToShareLedger(): Promise<void> {
  await serial(async () => {
    const s = settingsNow(), { place, saved, engine } = await everyoneNow(s);
    if (!ledgerSharing(engine, place.spaceId)?.on) throw new Error('Sharing the accounts has been switched off since, so there’s nothing to agree to.');
    await save(place, { ...saved, agreed: true });
  });
  inWords(await runTeamSyncNow());
}

/** Sets the two-person rule for everyone. Whoever does it first is the one who can change it. */
export async function shareBankRule(r: { on: boolean; owners: Record<string, string>; name: string }): Promise<void> {
  await serial(async () => {
    const s = loadTeamSyncSettings();
    if (!s?.enabled) throw new Error('Switch team sync on first (More → Share with your team).');
    const place = placeOf(s, BANK_RULE), saved = await loadSaved(place);
    const engine = engineFor(place, storeFor(s), saved);
    setBankRule(engine, place.spaceId, r);
    await save(place, { ...saved, engine: engine.exportState() });
  });
  const done = await runTeamSyncNow();
  if (!done || Object.keys(done.report.errors).length) throw new Error('Saved, but it couldn’t be shared yet. Biscuit CRM will keep trying.');
}

/** The computers writing to this team's folder or server. Empty on Google and SharePoint, which know who people are. */
export async function teamComputers(): Promise<{ key: string; actor: string }[]> {
  const s = loadTeamSyncSettings();
  if (!s?.enabled || (s.provider !== 'folder' && s.provider !== 'webdav')) return [];
  const r = await (storeFor(s) as any).devices(placeOf(s, BANK_RULE).spaceId);
  if (!r.ok) throw new Error(syncErrorText(r.error, s));
  return r.value.map((d: any) => ({ key: `key:${d.fp}`.toLowerCase(), actor: String(d.actor || 'Unnamed computer') }));
}

/** Sends a supplier's bank details for a colleague to check, or confirms a colleague's, and shares it at once. */
export async function shareBankVote(c: Cast): Promise<void> {
  await serial(async () => {
    const s = loadTeamSyncSettings();
    if (!s?.enabled) throw new Error('Two people are needed for this, so switch team sync on first (More → Share with your team).');
    const place = placeOf(s, BANK_VOTE), saved = await loadSaved(place);
    const engine = engineFor(place, storeFor(s), saved);
    await castBankVote(engine, place.spaceId, c);
    await save(place, { ...saved, engine: engine.exportState() });
  });
  const done = await runTeamSyncNow();
  if (!done || Object.keys(done.report.errors).length) throw new Error('Saved, but it couldn’t be shared yet. Biscuit CRM will keep trying.');
}

const CLOSE_EVERY_MS = 12_000;
let soon: ReturnType<typeof setTimeout> | null = null;
/** Sends what's just been written without waiting for the next minute. A few in a row go together, as one file. */
export function syncSoon(ms = 1500) {
  if (soon || !loadTeamSyncSettings()?.enabled) return;
  soon = setTimeout(() => { soon = null; runTeamSyncNow(); }, ms);
}
/** Looks for colleagues' changes more often while a conversation is on screen. Returns how to stop. */
export function syncClosely(everyMs = CLOSE_EVERY_MS): () => void {
  const t = setInterval(() => { if (document.visibilityState === 'visible' && !status.running && loadTeamSyncSettings()?.enabled) runTeamSyncNow(); }, everyMs);
  return () => clearInterval(t);
}

let timer: ReturnType<typeof setInterval> | null = null;
let unhook: (() => void) | null = null;

/** After an edit, and at the least between two syncs that edits start. A big team's sync takes longer, so it's left longer. */
const EDIT_AFTER_MS = 3000, EDIT_GAP_MS = 10_000;
let edited: ReturnType<typeof setTimeout> | null = null;
let lastRun = { began: 0, ended: 0, followUp: false }, wroteWhileRunning = false;

/** Something the team shares was saved here, so send it without waiting for the next minute. */
function editSaved(followUp = false) {
  if (edited || !loadTeamSyncSettings()?.enabled) return;
  const gap = Math.max(EDIT_GAP_MS, 5 * (lastRun.ended - lastRun.began));
  edited = setTimeout(() => { edited = null; lastRun.followUp = followUp; void runTeamSyncNow(); }, Math.max(EDIT_AFTER_MS, lastRun.ended + gap - Date.now()));
}

/** Whether what was just written to the browser's database includes anything the team shares. Exported for tests. */
export function sharedWrite(parts: Record<string, unknown>, name = db.name): boolean {
  return Object.keys(parts).some((k) => k.startsWith(`idb://${name}/`) && SYNCED_TABLES.some((t) => k.startsWith(`idb://${name}/${t.table}/`)));
}

/** Syncs when something happens, as well as every minute: an edit, the connection coming back, and coming back to this window. */
function listen(): () => void {
  const wrote = (parts: Record<string, unknown>) => {
    if (!sharedWrite(parts)) return;
    // A sync saves what it receives, which isn't an edit. One made meanwhile can't be told apart, so see the end of the run.
    if (status.running) wroteWhileRunning = true; else editSaved();
  };
  const off = onTeamSyncStatus((s) => {
    if (s.running) { if (lastRun.ended >= lastRun.began) { lastRun.began = Date.now(); wroteWhileRunning = false; } return; }
    if (lastRun.ended >= lastRun.began) return;
    lastRun.ended = Date.now();
    // Looks once more, and only once: that sync's own writes don't start another.
    if (wroteWhileRunning && !lastRun.followUp && !s.error) editSaved(true);
    lastRun.followUp = false;
  });
  // The network often says it's back a moment before it is, so a second look follows.
  let again: ReturnType<typeof setTimeout>[] = [];
  const online = () => { again.forEach(clearTimeout); again = [setTimeout(() => void runTeamSyncNow(), 1000), setTimeout(() => { if (status.error) void runTeamSyncNow(); }, 8000)]; };
  const looked = () => {
    if (document.visibilityState === 'visible') { if (!status.running && Date.now() - lastRun.ended > EDIT_GAP_MS) void runTeamSyncNow(); return; }
    // Leaving with an edit still waiting: send it now, because a hidden window's timers are slowed down or stopped.
    if (edited) { clearTimeout(edited); edited = null; void runTeamSyncNow(); }
  };
  Dexie.on('storagemutated', wrote as never);
  window.addEventListener('online', online);
  document.addEventListener('visibilitychange', looked);
  return () => {
    off(); again.forEach(clearTimeout);
    if (edited) clearTimeout(edited);
    edited = null;
    Dexie.on.storagemutated.unsubscribe(wrote as never);
    window.removeEventListener('online', online);
    document.removeEventListener('visibilitychange', looked);
  };
}

export function startTeamSync() {
  if (timer || typeof window === 'undefined') return;
  const tick = () => {
    if (document.visibilityState === 'visible') runTeamSyncNow();
  };
  timer = setInterval(tick, RUN_EVERY_MS);
  unhook = listen();
  tick();
}

export function stopTeamSync() {
  if (timer) clearInterval(timer);
  timer = null;
  unhook?.();
  unhook = null;
  failures = 0;
  emit({ stopped: null });
}

function restartTeamSync() {
  stopTeamSync();
  if (loadTeamSyncSettings()?.enabled) startTeamSync();
}

// ---- the books in a folder of their own (moneyFolder.ts) ----

/** The team's folder as it was at the last sync, for asking questions about it. */
async function everyoneNow(s: TeamSyncSettings) {
  const place = placesOf(s)[0], saved = await loadSaved(place);
  return { place, saved, engine: engineFor(place, storeFor(s), saved) };
}
const settingsNow = () => { const s = loadTeamSyncSettings(); if (!s?.enabled) throw new Error('Switch team sync on first.'); return s; };
const inWords = (r: { report: SyncReport } | null) => { const e = teamSyncStatus().error; if (!r || e) throw new Error(e || 'Team sync didn’t finish. Try again in a minute.'); };

/** The books are staying with everyone. A folder this computer had started filling is kept, to carry on with another time. */
const asBefore = (s: TeamSyncSettings): TeamSyncSettings => ({ ...s, making: s.money ?? s.making, money: undefined, inMoney: undefined, lost: undefined, arriving: undefined });

/**
 * Has what's here go back to everyone at the next sync, where they've lost it.
 * `mine`: this computer had begun to use the other folder, so changes it made
 * since then were only noted there.
 */
async function bringBack(engine: SyncEngine, spaceId: string, saved: Saved, mine: boolean) {
  engine.cleanAgain(spaceId);
  notCleanNow(engine, spaceId);
  saved.split = false;
  saved.doubt = undefined;
  const off = calledOffAt(engine);
  for (const spec of MONEY_SPECS) {
    const local = dexieTable(spec.table);
    for (const row of await local.all()) {
      if (!row.syncId || !row.syncHash || spec.isPrivate?.(row)) continue;
      const r = engine.get(row.syncId);
      // What's been deleted since it was called off was deleted by somebody who meant it.
      if (r && (r.deleted ? !!off && r.version > off : !(mine && fingerprint(syncableData(spec, r.data)) !== row.syncHash))) continue;
      await local.update(keyOf(row), { syncHash: undefined, syncVersion: undefined });
    }
  }
}

/** For a move that isn't finished, or that somebody only said had happened. Everyone's books come back. */
export async function stopMove(): Promise<void> {
  if (loadIdentity()?.role !== 'MD') throw new Error('Only a director can do this.');
  inWords(await runTeamSyncNow());
  await serial(async () => {
    const s = settingsNow(), { place, saved, engine } = await everyoneNow({ ...s, money: undefined, inMoney: undefined }), at = place.spaceId, m = moneyMove(engine, at);
    if (s.money && saved.split) throw new Error('The books are in their own folder now, so this can’t be stopped.');
    if (!m) return;
    callOff(engine, at);
    await bringBack(engine, at, saved, !!s.money);
    if (!ledgerSharing(engine, at)) setLedgerSharing(engine, at, { on: true, scheme: saved.scheme ?? 'Standard Accrual', by: loadIdentity()?.name || s.actor || '', at: new Date().toISOString() });
    saved.agreed = true; // it's this person's own doing
    await save(place, { ...saved, engine: engine.exportState() });
    useSettings(asBefore, s);
  });
  inWords(await runTeamSyncNow());
}

/** This person's happy that the books have moved, so what was hidden here goes. */
export async function dropKept(): Promise<void> {
  await serial(async () => {
    const s = settingsNow();
    if (!s.inMoney?.kept) return;
    const { place, saved } = await everyoneNow(s);
    for (const spec of MONEY_SPECS) await letGo(dexieTable(spec.table), spec, saved.meta, (r) => !!r.syncHash);
    await forgetBankVotes();
    await save(place, saved);
    useSettings((now) => ({ ...now, inMoney: now.inMoney && { ask: now.inMoney.ask } }), s);
  });
}

/** What has to be put right before the books can move. Empty when it's all ready. */
export async function beforeMoving(): Promise<string[]> {
  const s = settingsNow(), { place, saved, engine } = await everyoneNow(s), out: string[] = [], at = place.spaceId;
  if (moneyMove(engine, at)?.state === 'moved') return ['The books have been moved already.'];
  if (!ledgerSharing(engine, at)?.on) out.push('Share the accounts first, so all of the books are in one place, and let everyone sync.');
  else if (!hasAgreed(saved)) out.push('Somebody’s switched on sharing the accounts, and this computer’s aren’t shared yet. Answer that first, below.');
  const behind = notReady(engine, at, Date.now(), true);
  if (behind.length) out.push(`These need to open Biscuit CRM again, so they have the new version: ${[...new Set(behind.map((b) => b.who || 'an unnamed computer'))].join(', ')}. An older one would go on sending bills to everyone.`);
  const clashes = teamSyncStatus().conflicts.filter((c) => FOLDER_OF.get(c.entityType) === 'money').length;
  if (clashes) out.push(`Settle the ${clashes === 1 ? 'change' : `${clashes} changes`} to the books that two people made differently.`);
  const rule = engine.get('bank-rule'), me = engine.authorOf({ spaceId: at, version: null }).toLowerCase();
  if (rule && !rule.deleted && (rule.data as any).on === true && engine.authorOf(rule).toLowerCase() !== me) out.push(`${String((rule.data as any).name || 'Somebody else')} set the rule that two people check bank details, so they need to do this.`);
  const backup = newestVerifiedBackup();
  if (!backup || Date.now() - Date.parse(backup.verifiedAt) > BACKUP_WITHIN_MS) out.push('Back up first (Backups). It has to be from the last hour.');
  return out;
}
const BACKUP_WITHIN_MS = 60 * 60_000;

/** Makes the folder. Nothing goes in it until moveBooks. */
export async function makeMoneyFolder(name: string): Promise<SpaceInfo> {
  const s = settingsNow();
  if (s.making) return { id: s.making.spaceId, name: s.making.spaceName, access: 'write' };
  if (name.trim().toLowerCase() === s.spaceName.trim().toLowerCase()) throw new Error('Give it a different name from the one everyone uses.');
  const r = await storeFor(s).createSpace(name.trim());
  if (!r.ok) throw new Error(syncErrorText(r.error, s));
  useSettings((now) => ({ ...now, making: { spaceId: r.value.id, spaceName: r.value.name } }), s);
  return r.value;
}

/** Who the storage says can open a folder. Null if it can't or won't say. */
export async function whoCanOpen(spaceId: string): Promise<CanOpen[] | null> {
  const store = storeFor(settingsNow()) as { whoCanOpen?: (id: string) => Promise<CanOpen[] | null> };
  try { return (await store.whoCanOpen?.(spaceId)) ?? null; } catch { return null; }
}

/**
 * Moves the books. It can be stopped anywhere and started again: until everything
 * has been read back from Money, nothing has been taken out of Everyone.
 */
export async function moveBooks(ask: string, step: (doing: string) => void = () => {}): Promise<void> {
  step('Getting everyone’s latest changes');
  inWords(await runTeamSyncNow());
  await serial(async () => {
    const s = settingsNow(), to = s.money ?? s.making;
    if (!to) throw new Error('Make the folder first.');
    const { place, saved, engine } = await everyoneNow({ ...s, money: to }), from = s.spaceId, begun = moneyMove(engine, from);
    if (begun?.state === 'moved') return;
    if (!begun) {
      const wrong = await beforeMoving();
      if (wrong.length) throw new Error(wrong.join(' '));
      step('Telling the team it’s starting');
      sayMove(engine, from, { state: 'moving', ask, at: new Date().toISOString() });
      const sent = await engine.push();
      await save(place, { ...saved, engine: engine.exportState() });
      if (sent.errors[from]) throw new Error(syncErrorText(sent.errors[from], s));
      emit({ move: { ...moneyMove(engine, from)!, by: '', doubt: false, left: [], open: [] } }); // so the screen doesn't say it's over
    }
    // What's set again there rather than copied, before anything else goes in.
    const money = placesOf({ ...s, money: to })[1], kept = await loadSaved(money), its = engineFor(money, storeFor(s), kept);
    const there = await its.pull(to.spaceId);
    if (there.errors[to.spaceId]) throw new Error(syncErrorText(there.errors[to.spaceId], { provider: s.provider, spaceName: to.spaceName }));
    const sharing = ledgerSharing(engine, from), rule = engine.get('bank-rule');
    markBooks(its, to.spaceId);
    if (sharing && !ledgerSharing(its, to.spaceId)) setLedgerSharing(its, to.spaceId, sharing);
    if (rule && !rule.deleted && !its.get('bank-rule')) setBankRule(its, to.spaceId, rule.data as any);
    const sent = await its.push();
    await save(money, { ...kept, engine: its.exportState(), currency: home(), scheme: sharing?.scheme });
    if (sent.errors[to.spaceId]) throw new Error(syncErrorText(sent.errors[to.spaceId], { provider: s.provider, spaceName: to.spaceName }));
    useSettings((now) => ({ ...now, money: to, making: undefined, inMoney: undefined }), s);
  });
  step('Copying the books');
  inWords(await runTeamSyncNow());
  await serial(async () => {
    const s = settingsNow(), [everyone, money] = placesOf(s), a = await loadSaved(everyone), b = await loadSaved(money);
    if (!money) throw new Error('The folder for the books has gone from this computer’s settings. Choose it again.');
    const engine = engineFor(everyone, storeFor(s), a), its = engineFor(money, storeFor(s), b), from = everyone.spaceId, to = money.spaceId;
    if (moneyMove(engine, from)?.state !== 'moving') return;
    const failed = (sent: { errors: Record<string, StorageError> }) => { const e = Object.values(sent.errors)[0]; if (e) throw new Error(syncErrorText(e, s)); };
    // Anything this computer never had a row for.
    if (carryOver(engine, from, its, to)) {
      const sent = await its.push();
      await save(money, { ...b, engine: its.exportState() });
      failed(sent);
    }
    step('Reading them back');
    const fresh = engineFor(money, storeFor(s), { engine: newSyncState(newRecordId()), meta: { known: {} } });
    failed(await fresh.pull(to));
    const missing = notThere(engine, from, fresh);
    if (missing) throw new Error(`${missing} of the books’ records ${missing === 1 ? 'isn’t' : 'aren’t'} in “${money.spaceName}” yet, so nothing’s been taken out of “${everyone.spaceName}”. Try again in a few minutes.`);
    step('Taking them out of the folder everyone can open');
    const was = moneyMove(engine, from)!;
    takeOut(engine, from);
    sayMove(engine, from, { ...was, state: 'moved', at: new Date().toISOString() }); // last, so nobody hears it's over before it is
    const sent = await engine.push();
    await save(everyone, { ...a, engine: engine.exportState() });
    failed(sent);
  });
  step('Cleaning this computer’s old files');
  await runTeamSyncNow();
}

/** For someone who's been let into Money: the folder they've picked, who made it, and whether it's really the books. */
export async function lookAtMoney(space: SpaceInfo): Promise<{ madeBy: string }> {
  const s = settingsNow();
  if (space.id === s.spaceId) throw new Error('That’s the folder everyone uses. Choose the one for the books.');
  const place = placesOf({ ...s, inMoney: undefined, money: { spaceId: space.id, spaceName: space.name } })[1];
  const engine = engineFor(place, storeFor(s), { engine: newSyncState(newRecordId()), meta: { known: {} } }), r = await engine.pull(space.id);
  if (r.errors[space.id]) throw new Error(syncErrorText(r.errors[space.id], { provider: s.provider, spaceName: space.name }));
  const made = engine.list('ledgerSharing')[0];
  if (!made) throw new Error(`“${space.name}” doesn’t have a team’s books in it.`);
  return { madeBy: engine.authorOf(made) || 'someone your storage doesn’t name' };
}
/** Uses it from now on. Only ever from a person choosing it, never because a shared record says to. */
export async function useMoneyFolder(space: SpaceInfo): Promise<void> {
  await lookAtMoney(space);
  await dropKept();
  await serial(async () => { useSettings((now) => ({ ...now, money: { spaceId: space.id, spaceName: space.name }, inMoney: undefined, lost: undefined, making: undefined, arriving: { ask: now.inMoney?.ask ?? now.lost?.ask ?? '' } }), settingsNow()); });
  inWords(await runTeamSyncNow());
}

/** What someone who's been taken out of Money did there that never reached anyone, in words they'd know. */
export async function unsentBooks(): Promise<string[]> {
  const s = loadTeamSyncSettings();
  if (!s?.money || !s.lost) return [];
  const place = placesOf(s)[1], engine = engineFor(place, storeFor(s), await loadSaved(place));
  const last = new Map(engine.unsent(place.spaceId).map((c) => [c.id, c]));
  return [...last.values()].map((c) => {
    const d = (c.data ?? {}) as any, about = [d.counterparty || d.memo || d.description, d.reference, d.entryDate || d.date].filter((x) => typeof x === 'string' && x).join(', ').slice(0, 160), much = Number(d.grossAmount ?? d.amount);
    return `${ENTITY_LABELS[c.entityType] ?? 'Record'}${c.op === 'delete' ? ' deleted' : ''}${about ? `: ${about}` : ''}${much ? `, ${much.toFixed(2)}` : ''}`;
  });
}
