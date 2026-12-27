// packages/storage/src/marketing.ts
//
// Email campaigns sent from the business's own mailbox, with consent and
// unsubscribe handled properly, and results traced from campaign to lead to
// paid invoice. Pure functions; the screen and sender live elsewhere.
//
// UK rules followed (PECR and UK GDPR):
// - individuals (personal email addresses) need opt-in consent, or the
//   "soft opt-in" for existing customers
// - corporate addresses can get B2B marketing unless they've objected
// - every message names the sender and offers a free way to unsubscribe
// - unsubscribes are honoured and kept on a suppression list, even if the
//   contact is later deleted

import { isPersonalEmail } from './identity';
import { unsubscribeSeal } from './edgeWorkerRelay';
import { CREDIT_METHOD, Invoice, belongsTo, invoiceTotals } from './invoicing';
import { tagOf } from './visits';

export type Consent = 'opted_in' | 'soft_opt_in' | 'opted_out' | 'unknown';

export const CONSENT_LABELS: Record<Consent, string> = {
  opted_in: 'Opted in',
  soft_opt_in: 'Existing customer (soft opt-in)',
  opted_out: 'Unsubscribed',
  unknown: 'Not recorded',
};

export interface MarketingContact {
  id?: number;
  syncId?: string;
  name: string;
  company?: string;
  email: string;
  stage?: string;
  accountManager?: string;
  marketingConsent?: Consent;
  consentSource?: string;
  consentAt?: string;
  leadSource?: string;
  leadCampaignId?: string;
  isDeleted?: boolean;
  [k: string]: any;
}

export interface Suppression {
  /** Lower-case email address. */
  id: string;
  reason: 'unsubscribed' | 'bounced' | 'complaint' | 'manual';
  campaignId?: string;
  at: string;
}

export interface Segment {
  stages: string[];
  leadSources: string[];
  /** Include corporate addresses with nothing recorded (PECR allows B2B unless they object). */
  includeBusinessUnknown: boolean;
  /** Only people in this customer group (customerGroups.ts). If it's been deleted, nobody. */
  groupId?: string;
  search?: string;
}

export interface Recipient {
  email: string;
  contactId?: number;
  contactSyncId?: string;
  name: string;
  status: 'queued' | 'sent' | 'failed' | 'skipped';
  sentAt?: string;
  error?: string;
}

export interface Campaign {
  id: string;
  name: string;
  /** Short code put on leads and deals, e.g. "SPRING26". */
  code: string;
  subject: string;
  body: string;
  segment: Segment;
  status: 'draft' | 'sending' | 'paused' | 'sent';
  recipients: Recipient[];
  /** Random key for this campaign's unsubscribe links. */
  unsubKey: string;
  /** What the campaign cost (GBP), for return on spend. */
  cost?: number;
  startedAt?: string;
  finishedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export const MERGE_FIELDS = ['firstName', 'lastName', 'name', 'company', 'email', 'accountManager', 'senderName', 'businessName'] as const;

export function newCampaign(now = new Date().toISOString()): Campaign {
  const key = Array.from(globalThis.crypto.getRandomValues(new Uint8Array(24)), b => b.toString(16).padStart(2, '0')).join('');
  return {
    id: globalThis.crypto.randomUUID(),
    name: '',
    code: '',
    subject: '',
    body: 'Hi {{firstName|there}},\n\n\n\nBest wishes,\n{{senderName}}',
    segment: { stages: [], leadSources: [], includeBusinessUnknown: false },
    status: 'draft',
    recipients: [],
    unsubKey: key,
    createdAt: now,
    updatedAt: now,
  };
}

export function campaignCode(name: string): string {
  return (name.toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 10) || 'CAMPAIGN');
}

const norm = (e: string) => String(e || '').trim().toLowerCase();

/** Why a contact can't get marketing email, or null if they can. */
export function marketingBlock(c: MarketingContact, suppressed: Set<string>, includeBusinessUnknown: boolean): string | null {
  const email = norm(c.email);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return 'No valid email';
  if (c.isDeleted) return 'Deleted';
  if (suppressed.has(email)) return 'Unsubscribed';
  const consent = c.marketingConsent || 'unknown';
  if (consent === 'opted_out') return 'Unsubscribed';
  if (consent === 'opted_in' || consent === 'soft_opt_in') return null;
  if (includeBusinessUnknown && !isPersonalEmail(email)) return null;
  return isPersonalEmail(email) ? 'Personal address without consent' : 'No consent recorded';
}

export function segmentContacts(contacts: MarketingContact[], seg: Segment, suppressions: Suppression[]) {
  const suppressed = new Set(suppressions.map(s => norm(s.id)));
  const q = (seg.search || '').trim().toLowerCase();
  const seen = new Set<string>();
  const included: MarketingContact[] = [];
  const excluded: { contact: MarketingContact; reason: string }[] = [];
  for (const c of contacts) {
    if (seg.stages.length && !seg.stages.includes(c.stage || '')) continue;
    if (seg.leadSources.length && !seg.leadSources.includes(c.leadSource || '')) continue;
    if (q && !`${c.name} ${c.company || ''} ${c.email}`.toLowerCase().includes(q)) continue;
    const block = marketingBlock(c, suppressed, seg.includeBusinessUnknown);
    const email = norm(c.email);
    if (!block && seen.has(email)) {
      excluded.push({ contact: c, reason: 'Duplicate address' });
      continue;
    }
    if (block) excluded.push({ contact: c, reason: block });
    else {
      seen.add(email);
      included.push(c);
    }
  }
  return { included, excluded };
}

/** Merge fields used in a text that Biscuit doesn't know. */
export function unknownMergeFields(text: string): string[] {
  const out = new Set<string>();
  for (const m of String(text).matchAll(/\{\{\s*([^}|]+?)\s*(?:\|[^}]*)?\}\}/g)) {
    if (!(MERGE_FIELDS as readonly string[]).includes(m[1])) out.add(m[1]);
  }
  return [...out];
}

export interface MergeContext {
  senderName: string;
  businessName: string;
  businessAddress?: string;
  unsubscribeUrl?: string;
  unsubscribeMailto?: string;
}

export function mergeValues(c: MarketingContact, ctx: MergeContext): Record<string, string> {
  const parts = String(c.name || '').trim().split(/\s+/);
  return {
    firstName: parts[0] || '',
    lastName: parts.length > 1 ? parts[parts.length - 1] : '',
    name: c.name || '',
    company: c.company || '',
    email: c.email || '',
    accountManager: c.accountManager || ctx.senderName,
    senderName: ctx.senderName,
    businessName: ctx.businessName,
  };
}

export function fillMerge(text: string, values: Record<string, string>): string {
  return String(text).replace(/\{\{\s*([^}|]+?)\s*(?:\|([^}]*))?\}\}/g, (_, key: string, fallback?: string) => values[key] || (fallback ?? '').trim());
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function linkify(escaped: string): string {
  return escaped.replace(/\bhttps:\/\/[^\s<]+[^\s<.,;:!?)]/g, u => `<a href="${u}">${u}</a>`);
}

/** Links to the business's own form and booking pages say which campaign they're from. Never who they were sent to. */
export const tagLinks = (text: string, code?: string): string =>
  code && tagOf(code) ? text.replace(/https:\/\/[^\s<>"?#]+\/[fb]\/[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}(?![\w/?#-])/g, (u) => `${u}?from=${tagOf(code)}`) : text;

/** The finished email for one person: text and HTML, both with the legal footer. */
export function renderCampaignEmail(campaign: Pick<Campaign, 'subject' | 'body'> & { code?: string }, c: MarketingContact, ctx: MergeContext) {
  const v = mergeValues(c, ctx);
  const subject = fillMerge(campaign.subject, v).replace(/[\r\n]+/g, ' ').trim();
  const body = tagLinks(fillMerge(campaign.body, v).trim(), campaign.code);
  const mailbox = (ctx.unsubscribeMailto || '').replace(/^mailto:/, '').split('?')[0];
  const unsubText = ctx.unsubscribeUrl
    ? `To stop getting these emails, unsubscribe here: ${ctx.unsubscribeUrl}`
    : `To stop getting these emails, reply with "unsubscribe" in the subject${mailbox ? ` or email ${mailbox}` : ''}.`;
  const footer = [ctx.businessName, ctx.businessAddress].filter(Boolean).join(', ');
  const text = `${body}\n\n--\n${footer ? `${footer}\n` : ''}${unsubText}`;
  const paras = body.split(/\n{2,}/).map(p => `<p>${linkify(escapeHtml(p)).replace(/\n/g, '<br>')}</p>`).join('');
  const unsubHtml = ctx.unsubscribeUrl
    ? `<a href="${escapeHtml(ctx.unsubscribeUrl)}">Unsubscribe</a>`
    : `Reply with "unsubscribe" in the subject to stop these emails.`;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1f2937">${paras}<hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0 12px"><p style="font-size:12px;color:#6b7280">${escapeHtml(footer)}${footer ? '<br>' : ''}${unsubHtml}</p></div>`;
  return { subject, text, html };
}

// ---------------------------------------------------------------- unsubscribe links

async function hmacHex(keyHex: string, msg: string): Promise<string> {
  const keyBytes = new Uint8Array((keyHex.match(/../g) || []).map(h => parseInt(h, 16)));
  const key = await globalThis.crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await globalThis.crypto.subtle.sign('HMAC', key, new TextEncoder().encode(msg));
  return Array.from(new Uint8Array(sig).slice(0, 16), b => b.toString(16).padStart(2, '0')).join('');
}

export async function unsubscribeTag(campaign: Pick<Campaign, 'id' | 'unsubKey'>, email: string): Promise<string> {
  return hmacHex(campaign.unsubKey, `${campaign.id}|${norm(email)}`);
}

/** A link to the business's relay, which records the click for Biscuit to collect. */
export async function unsubscribeUrl(relayUrl: string, campaign: Pick<Campaign, 'id' | 'unsubKey'>, email: string, storageKey?: string): Promise<string> {
  const t = await unsubscribeTag(campaign, email);
  const q = new URLSearchParams({ c: campaign.id, e: norm(email), t, ...(storageKey ? { s: await unsubscribeSeal(storageKey, campaign.id, norm(email), t) } : {}) });
  return `${relayUrl.replace(/\/+$/, '')}/u?${q}`;
}

/** Checks an unsubscribe event collected from the relay. Returns the email to suppress, or null. */
export async function verifyUnsubscribe(body: string, campaigns: Pick<Campaign, 'id' | 'unsubKey'>[]): Promise<{ email: string; campaignId: string } | null> {
  let q: URLSearchParams;
  try {
    q = new URLSearchParams(body.trim().startsWith('{') ? (JSON.parse(body) as Record<string, string>) : body);
  } catch {
    return null;
  }
  const c = campaigns.find(x => x.id === q.get('c'));
  const email = norm(q.get('e') || '');
  const tag = q.get('t') || '';
  if (!c || !email || !/^[0-9a-f]{32}$/.test(tag)) return null;
  const expected = await unsubscribeTag(c, email);
  let diff = 0;
  for (let i = 0; i < 32; i++) diff |= expected.charCodeAt(i) ^ tag.charCodeAt(i);
  return diff === 0 ? { email, campaignId: c.id } : null;
}

// ---------------------------------------------------------------- results

/** What came in, in pounds. A credit note lowers what's owed, but no money moved. */
export const moneyPaid = (i: Pick<Invoice, 'payments'>): number => i.payments.reduce((a, p) => a + (p.method === CREDIT_METHOD ? 0 : Number(p.amountGBP) || 0), 0);

export interface CampaignResult {
  sent: number;
  failed: number;
  queued: number;
  leads: number;
  customers: number;
  invoicedGBP: number;
  paidGBP: number;
  cost: number;
  /** Paid revenue per £1 spent, or null when there's no cost recorded. */
  returnPerPound: number | null;
}

/**
 * Leads are contacts whose lead source is this campaign. Revenue is what
 * those leads were invoiced and have paid (GBP), plus any invoice tagged with
 * the campaign's code.
 */
export function campaignResult(campaign: Campaign, contacts: MarketingContact[], invoices: Invoice[]): CampaignResult {
  const leads = contacts.filter(c => !c.isDeleted && (c.leadCampaignId === campaign.id || (!!campaign.code && c.leadSource === campaign.code)));
  const mine = invoices.filter(i => i.status !== 'draft' && i.status !== 'void' && (i.source === campaign.code || leads.some(l => belongsTo(i, l))));
  let invoiced = 0, paid = 0;
  const buyers = new Set<string>();
  for (const i of mine) {
    const t = invoiceTotals(i);
    invoiced += t.grossGBP;
    paid += moneyPaid(i);
    buyers.add(i.contactSyncId || String(i.contactId ?? i.customerEmail));
  }
  const count = (s: Recipient['status']) => campaign.recipients.filter(r => r.status === s).length;
  const cost = Number(campaign.cost) || 0;
  return {
    sent: count('sent'),
    failed: count('failed'),
    queued: count('queued'),
    leads: leads.length,
    customers: buyers.size,
    invoicedGBP: Math.round(invoiced * 100) / 100,
    paidGBP: Math.round(paid * 100) / 100,
    cost,
    returnPerPound: cost > 0 ? Math.round((paid / cost) * 100) / 100 : null,
  };
}

/** Recipients for a campaign from its segment, keeping anyone already sent to. */
export function buildRecipients(campaign: Campaign, included: MarketingContact[]): Recipient[] {
  const done = new Map(campaign.recipients.filter(r => r.status === 'sent').map(r => [norm(r.email), r]));
  const list: Recipient[] = [...done.values()];
  for (const c of included) {
    const e = norm(c.email);
    if (done.has(e)) continue;
    list.push({ email: e, contactId: c.id, contactSyncId: c.syncId, name: c.name, status: 'queued' });
  }
  return list;
}
