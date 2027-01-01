// packages/storage/src/sync/folders.ts
//
// Which shared folder each kind of record belongs in (docs/folders-plan.md).
//
// A team still has one folder, which holds both. This is here first so that when
// there are two, nothing can end up in Everyone because nobody thought about it:
// every kind has to be on this list, and a test fails if one isn't.

export type Folder = 'everyone' | 'money';

/** Only for people who can open Money, once there is one. */
const MONEY = [
  'journalEntry', 'bankLine', 'ledgerSharing',
  'transaction', 'giftAidClaim',
  // What's on a project, and what suppliers charged for it.
  'projectCost',
  // Suppliers' bank details, and who confirmed them.
  'bankRule', 'bankVote', 'booksOnly',
];

const EVERYONE = [
  // The business, and the team
  'businessDetails', 'businessSetup', 'vatNumber', 'homeCurrency', 'taxRates', 'departmentTools', 'moneyFolder', 'employee', 'template', 'approval', 'leaveRequest', 'shift', 'clocking', 'shiftSwap', 'benefit', 'orgGoal', 'goalCheck', 'process', 'space', 'spaceBooking', 'partner', 'partnerPay', 'pointsUsed',
  'trainingModule', 'trainingPic', 'trainingAssignment', 'staffSkill', 'oneToOne', 'goal', 'target', 'xpEvent', 'handbookPage', 'handbookRead',
  // Locked details, which are sealed before they're sent
  'deviceCan', 'lockRule', 'lockedValue', 'lockGrant', 'sealedRow', 'openForm', 'sentForm', 'keepRule', 'keptValue',
  // Customers and selling
  'contact', 'customerGroup', 'deal', 'quote', 'priceRule', 'bundle', 'campaign', 'adSpend', 'adLink', 'suppression', 'webForm', 'funnel', 'customerCourse', 'courseAccess', 'courseGrant', 'courseAsk', 'courseSale', 'courseFile', 'enquiry', 'survey', 'surveyInvite', 'surveyResponse', 'reviewPlace', 'reviewAsk', 'publicReview',
  'helpArticle', 'helpSite', 'customerTicket', 'portalAccess', 'portalOrder', 'portalReply', 'contract', 'contractLog', 'contractClause', 'document', 'documentFile',
  'callLog', 'phoneEvent', 'phoneSetup', 'callCampaign', 'campaignPerson', 'callReview', 'callScore', 'callExample', 'callSetup',
  'socialPost', 'socialPic', 'website', 'webPage', 'webPic', 'happening', 'guest',
  // Invoices, and what's been paid on them: sales and service need to see that
  'invoice', 'recurringInvoice', 'creditNote', 'tillShift', 'tillSale',
  // The person claiming and their manager both need these
  'expenseClaim', 'expenseReceipt',
  // Work, buying and stock
  'project', 'job', 'jobPhoto', 'timeEntry', 'equipment', 'equipmentLog', 'qualityCheck', 'hireItem', 'hire', 'vendor', 'purchaseOrder', 'vendorQuote', 'dispatchOrder',
  'shippingCost', 'stockItem', 'stockPlace', 'stockMovement', 'recipe', 'make', 'station', 'goodsBack', 'fault', 'itTicket', 'itItem',
  // Boards and messages
  'board', 'workBoard', 'workApp', 'workItem', 'workComment', 'teamForm', 'task', 'quickAction', 'quickList', 'quickUse',
  'chatChannel', 'chatMessage', 'chatReaction', 'chatDoc', 'chatPart', 'chatSignal', 'chatShared', 'chatKey', 'chatGrant',
];

export const FOLDER_OF: ReadonlyMap<string, Folder> = new Map([...EVERYONE.map((k) => [k, 'everyone'] as const), ...MONEY.map((k) => [k, 'money'] as const)]);

/** What a team's one folder holds today: everything. */
export const ALL_FOLDERS: readonly Folder[] = ['everyone', 'money'];

/** Throws for a kind that isn't on the list: better that it stops than that it goes to everyone. */
export function folderOf(entityType: string): Folder {
  const f = FOLDER_OF.get(entityType);
  if (!f) throw new Error(`“${entityType}” isn’t in sync/folders.ts, so Biscuit CRM can’t tell who should receive it.`);
  return f;
}
