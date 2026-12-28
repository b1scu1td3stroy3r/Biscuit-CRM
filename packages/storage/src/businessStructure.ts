// packages/storage/src/businessStructure.ts
// How a business is set up: its shape (sole trader to multi-site), when quotes
// and purchase orders need someone senior to approve them, and which kinds of
// sales order it takes. Pure rules; saved under one settings key.

import { locale } from './country';
import { cleanOwnFields, OwnField, ownFieldsProblem } from './ownFields';
import { cleanScoring, LeadScoring, scoringProblem } from './leadScoring';
import { rank, Tier } from './progression';
import { cleanWorked, workedProblem, WorkedOut } from './workedOut';
import { cleanCompetitors, Competitor, competitorsProblem } from './competitors';
import { cleanPipelines, Pipeline, pipelinesProblem } from './pipelines';
import { cleanLoyalty, Loyalty, loyaltyProblem } from './loyalty';
import { cleanReward, ReferralReward, rewardProblem } from './referrals';
import { cleanSharing, LeadSharing, sharingProblem } from './leadSharing';
import { cleanTerritories, territoriesProblem, Territory } from './territories';
import { cleanSteps, SalesStep, stepsProblem } from './salesSteps';
import { cleanTargets, targetsProblem, TicketTargets } from './ticketTargets';
import { homeSign } from './homeCurrency';

export type OrgShape = 'sole_trader' | 'flat' | 'hierarchical' | 'matrix' | 'multi_site';
export type OrderType = 'on_account' | 'pay_upfront' | 'made_to_order' | 'recurring' | 'collection';
export type RuleKind = 'quote_discount' | 'quote_value' | 'quote_margin' | 'po_value';
/** 1 team leader / assistant manager, 2 manager, 3 director. */
export type ApproverRank = 1 | 2 | 3;

export interface ApprovalRule { kind: RuleKind; threshold: number; rank: ApproverRank }

export interface BusinessStructure {
  shape: OrgShape;
  /** Sites or branches, for multi-site businesses. */
  sites: string[];
  quotes: { prefix: string; validityDays: number; depositPct: number; terms: string };
  orders: { types: OrderType[]; partShipments: boolean; customerPoOver?: number };
  rules: ApprovalRule[];
  leave: LeaveApproval;
  /** One person enters a supplier's bank details, and a different one confirms them (bankVotes.ts). */
  twoForPayments?: boolean;
  /** They sell over the counter, so everyone sees the till (till.ts). */
  till?: boolean;
  /** How quickly customers' tickets should be answered and sorted out (ticketTargets.ts). None until someone sets them. */
  tickets?: TicketTargets;
  /** What has to happen before a customer moves on (salesSteps.ts). None until someone adds them. */
  salesSteps?: SalesStep[];
  /** Competitors, and what to say when they come up (competitors.ts). */
  competitors?: Competitor[];
  /** What someone gets for sending a new customer (referrals.ts). None until someone sets it. */
  referralReward?: ReferralReward;
  /** What customers earn by spending (loyalty.ts). None until someone sets it. */
  loyalty?: Loyalty;
  /** Pipelines of the business's own, beside the main one (pipelines.ts). None until someone adds them. */
  pipelines?: Pipeline[];
  /** What customers ordering in the portal are told about delivery (portalShop.ts). */
  deliveryNote?: string;
  /** Who looks after which area (territories.ts). None until someone adds them. */
  territories?: Territory[];
  /** Who gets a new lead by what it's about or worth, and how soon they should reply (leadSharing.ts). */
  leadSharing?: LeadSharing;
  /** The business's own fields on customers, jobs, stock and suppliers (ownFields.ts). */
  ownFields?: OwnField[];
  /** Fields that work themselves out from others (workedOut.ts). The formulas, never the answers. */
  workedOut?: WorkedOut[];
  /** The business's own points for scoring leads (leadScoring.ts). Biscuit's until someone changes them. */
  leadScoring?: LeadScoring;
}

/** Who can approve leave. A director or the MD always can. */
export interface LeaveApproval {
  /** Someone's own manager and the managers above them, or a manager of their department. */
  managers: boolean;
  /** Anyone in HR, for everyone outside HR except directors. */
  hr: boolean;
}

export const SHAPE_LABEL: Record<OrgShape, string> = {
  sole_trader: 'Sole trader or freelancer',
  flat: 'Small team (everyone reports to the owner)',
  hierarchical: 'Teams and managers',
  matrix: 'Matrix (people report to a line manager and project leads)',
  multi_site: 'Several sites or branches',
};

export const ORDER_TYPE_LABEL: Record<OrderType, string> = {
  on_account: 'On account (invoice, pay later)',
  pay_upfront: 'Pay up front (card or bank transfer before dispatch)',
  made_to_order: 'Made to order (deposit, then balance)',
  recurring: 'Recurring (repeat every month or year)',
  collection: 'Collection from your premises',
};

export const RULE_LABEL: Record<RuleKind, (t: number) => string> = {
  quote_discount: (t) => `Quote discount over ${t}%`,
  quote_value: (t) => `Quote worth over ${homeSign()}${t.toLocaleString(locale())}`,
  quote_margin: (t) => `Quote margin under ${t}%`,
  po_value: (t) => `Purchase order over ${homeSign()}${t.toLocaleString(locale())}`,
};

export const RANK_LABEL: Record<ApproverRank, string> = { 1: 'a team leader or assistant manager', 2: 'a manager', 3: 'a director' };

const HIERARCHY_RULES: ApprovalRule[] = [
  { kind: 'quote_discount', threshold: 10, rank: 1 },
  { kind: 'quote_discount', threshold: 20, rank: 2 },
  { kind: 'quote_margin', threshold: 20, rank: 2 },
  { kind: 'quote_value', threshold: 25000, rank: 3 },
  { kind: 'po_value', threshold: 1000, rank: 2 },
  { kind: 'po_value', threshold: 10000, rank: 3 },
];

export function preset(shape: OrgShape): BusinessStructure {
  const base = { shape, sites: [] as string[], quotes: { prefix: 'Q', validityDays: 30, depositPct: 0, terms: '' }, orders: { types: ['on_account', 'pay_upfront'] as OrderType[], partShipments: true }, leave: { managers: true, hr: true } };
  switch (shape) {
    case 'sole_trader':
      return { ...base, orders: { types: ['pay_upfront', 'on_account'], partShipments: false }, rules: [], leave: { managers: false, hr: false } };
    case 'flat':
      // Everyone reports to the owner, so there's no layer of managers to ask.
      return { ...base, leave: { managers: false, hr: true }, rules: [{ kind: 'quote_discount', threshold: 15, rank: 3 }, { kind: 'po_value', threshold: 2500, rank: 3 }] };
    case 'multi_site':
      return { ...base, sites: ['Head office'], orders: { ...base.orders, types: ['on_account', 'pay_upfront', 'collection'] }, rules: HIERARCHY_RULES };
    default:
      return { ...base, rules: HIERARCHY_RULES };
  }
}

export const DEFAULT_STRUCTURE = preset('hierarchical');

export function normaliseStructure(raw: Partial<BusinessStructure> | undefined | null): BusinessStructure {
  const shape = (raw?.shape && raw.shape in SHAPE_LABEL ? raw.shape : 'hierarchical') as OrgShape;
  const p = preset(shape);
  const tickets = cleanTargets(raw?.tickets);
  const salesSteps = cleanSteps(raw?.salesSteps);
  const competitors = cleanCompetitors(raw?.competitors);
  const referralReward = cleanReward(raw?.referralReward);
  const loyalty = cleanLoyalty(raw?.loyalty);
  const pipelines = cleanPipelines(raw?.pipelines);
  const territories = cleanTerritories(raw?.territories);
  const leadSharing = cleanSharing(raw?.leadSharing);
  const ownFields = cleanOwnFields(raw?.ownFields);
  const workedOut = cleanWorked(raw?.workedOut);
  const leadScoring = cleanScoring(raw?.leadScoring);
  return {
    shape,
    sites: Array.isArray(raw?.sites) ? raw!.sites.filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim()) : p.sites,
    quotes: { ...p.quotes, ...(raw?.quotes || {}) },
    orders: { ...p.orders, ...(raw?.orders || {}), types: raw?.orders?.types?.length ? raw.orders.types.filter((t) => t in ORDER_TYPE_LABEL) : p.orders.types },
    rules: Array.isArray(raw?.rules) ? raw!.rules.filter((r) => r && r.kind in RULE_LABEL && r.threshold >= 0 && [1, 2, 3].includes(r.rank)) : p.rules,
    leave: { managers: typeof raw?.leave?.managers === 'boolean' ? raw.leave.managers : p.leave.managers, hr: typeof raw?.leave?.hr === 'boolean' ? raw.leave.hr : p.leave.hr },
    ...(raw?.twoForPayments === true ? { twoForPayments: true } : {}),
    ...(raw?.till === true ? { till: true } : {}),
    ...(tickets ? { tickets } : {}),
    ...(salesSteps.length ? { salesSteps } : {}),
    ...(competitors.length ? { competitors } : {}),
    ...(referralReward ? { referralReward } : {}),
    ...(loyalty ? { loyalty } : {}),
    ...(pipelines.length ? { pipelines } : {}),
    ...(typeof raw?.deliveryNote === 'string' && raw.deliveryNote.trim() ? { deliveryNote: raw.deliveryNote.trim().slice(0, 1000) } : {}),
    ...(territories.length ? { territories } : {}),
    ...(leadSharing ? { leadSharing } : {}),
    ...(ownFields.length ? { ownFields } : {}),
    ...(workedOut.length ? { workedOut } : {}),
    ...(leadScoring ? { leadScoring } : {}),
  };
}

export function validateStructure(s: BusinessStructure): string[] {
  const errs: string[] = [];
  if (!s.orders.types.length) errs.push('Pick at least one kind of order.');
  if (!(s.quotes.validityDays >= 1 && s.quotes.validityDays <= 365)) errs.push('Quotes must be valid for 1 to 365 days.');
  if (!(s.quotes.depositPct >= 0 && s.quotes.depositPct <= 100)) errs.push('Deposit must be 0 to 100%.');
  if (!/^[A-Z0-9-]{1,6}$/i.test(s.quotes.prefix)) errs.push('Quote prefix: up to 6 letters, numbers or dashes.');
  if (s.shape === 'multi_site' && !s.sites.length) errs.push('Add at least one site.');
  const late = s.tickets && targetsProblem(s.tickets);
  if (late) errs.push(late);
  const own = s.ownFields && ownFieldsProblem(s.ownFields);
  if (own) errs.push(own);
  const sums = s.workedOut && workedProblem(s.workedOut, s.ownFields);
  if (sums) errs.push(sums);
  const scoring = s.leadScoring && scoringProblem(s.leadScoring, { own: s.ownFields ?? [], worked: s.workedOut ?? [] });
  if (scoring) errs.push(scoring);
  const steps = s.salesSteps && stepsProblem(s.salesSteps, s.ownFields);
  if (steps) errs.push(steps);
  const rivals = s.competitors && competitorsProblem(s.competitors);
  if (rivals) errs.push(rivals);
  const reward = s.referralReward && rewardProblem(s.referralReward);
  if (reward) errs.push(reward);
  const loyal = s.loyalty && loyaltyProblem(s.loyalty);
  if (loyal) errs.push(loyal);
  const lines = s.pipelines && pipelinesProblem(s.pipelines);
  if (lines) errs.push(lines);
  const areas = s.territories && territoriesProblem(s.territories.map((t) => ({ ...t, name: t.name.trim() })));
  if (areas) errs.push(areas);
  const share = s.leadSharing && sharingProblem(s.leadSharing);
  if (share) errs.push(share);
  for (const r of s.rules) {
    if ((r.kind === 'quote_discount' || r.kind === 'quote_margin') && r.threshold > 100) errs.push(`${RULE_LABEL[r.kind](r.threshold)} can't be over 100%.`);
  }
  return errs;
}

export interface ApprovalNeed { rank: 0 | ApproverRank; reasons: string[]; /** Someone who can see what things cost has to look at it. */ needsCosts?: boolean }

/** The most senior approval the facts trigger, and why. 0 = no approval needed. */
export function approvalNeeded(rules: ApprovalRule[], facts: { discountPct?: number; value?: number; marginPct?: number | null; /** Whoever's asking can't see costs, so the margin can't be checked here. */ marginHidden?: boolean; poValue?: number }): ApprovalNeed {
  let need: 0 | ApproverRank = 0;
  const reasons: string[] = [];
  let needsCosts = false;
  for (const r of rules) {
    if (r.kind === 'quote_margin' && facts.marginHidden) { needsCosts = true; if (r.rank > need) need = r.rank; continue; }
    const hit =
      (r.kind === 'quote_discount' && facts.discountPct != null && facts.discountPct > r.threshold) ||
      (r.kind === 'quote_value' && facts.value != null && facts.value > r.threshold) ||
      (r.kind === 'quote_margin' && facts.marginPct != null && facts.marginPct < r.threshold) ||
      (r.kind === 'po_value' && facts.poValue != null && facts.poValue > r.threshold);
    if (!hit) continue;
    reasons.push(`${RULE_LABEL[r.kind](r.threshold)} needs ${RANK_LABEL[r.rank]}`);
    if (r.rank > need) need = r.rank;
  }
  if (needsCosts) reasons.push('Its margin has to be checked by someone who can see what things cost');
  return { rank: need, reasons, ...(needsCosts ? { needsCosts } : {}) };
}

export interface Staff { id?: number; name: string; tier: Tier | string; department: string; primaryManagerId?: number; status?: string }

/**
 * Who can approve something that needs `needRank`, raised by `requester`.
 * Someone senior enough in the requester's management chain first, then anyone
 * of that rank in their department, then any director. If nobody on the roster
 * is that senior, the most senior people can approve (so small businesses
 * aren't stuck). If the requester is senior enough themselves, it's approved.
 */
export function approversFor<T extends Staff>(needRank: 0 | ApproverRank, requester: T, people: T[]): { selfApproves: boolean; approvers: T[] } {
  if (needRank === 0 || rank(requester.tier) >= needRank) return { selfApproves: true, approvers: [] };
  const active = people.filter((p) => p.status !== 'Dormant' && p.id !== requester.id);
  const chain: T[] = [];
  let cur: T | undefined = requester;
  const seen = new Set<number>();
  while (cur?.primaryManagerId != null && !seen.has(cur.primaryManagerId)) {
    seen.add(cur.primaryManagerId);
    cur = active.find((p) => p.id === cur!.primaryManagerId);
    if (cur) chain.push(cur);
  }
  const senior = (p: T) => rank(p.tier) >= needRank;
  const inChain = chain.filter(senior);
  if (inChain.length) return { selfApproves: false, approvers: inChain };
  const inDept = active.filter((p) => senior(p) && p.department === requester.department);
  if (inDept.length) return { selfApproves: false, approvers: inDept };
  const directors = active.filter((p) => rank(p.tier) >= 3);
  if (directors.length) return { selfApproves: false, approvers: directors };
  const top = Math.max(-1, ...active.map((p) => rank(p.tier)));
  if (top <= rank(requester.tier)) return { selfApproves: true, approvers: [] };
  return { selfApproves: false, approvers: active.filter((p) => rank(p.tier) === top) };
}
