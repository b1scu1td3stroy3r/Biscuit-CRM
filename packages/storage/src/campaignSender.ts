// packages/storage/src/campaignSender.ts
//
// Sends a campaign one email at a time from the person's own mailbox, saving
// each recipient's result as it goes, so a campaign can be paused, survive a
// closed tab, and carry on later without sending anyone a second copy.

import { db } from './db';
import { workspaceIsCurrent } from './workspace';
import { Campaign, MergeContext, Recipient, renderCampaignEmail, unsubscribeUrl } from './marketing';
import { mailStatus, sendMail } from './mailer';
import { loadRelaySettings } from './relayClient';
import { loadIdentity, isPersonalEmail } from './identity';

const DAY_KEY = 'biscuit_campaign_sent_today';

/** Rough daily sending limits of the mailbox providers, kept well under. */
export function dailyLimit(provider: 'google' | 'microsoft' | null, from = ''): number {
  if (provider === 'google') return isPersonalEmail(from) ? 400 : 1500;
  if (provider === 'microsoft') return isPersonalEmail(from) ? 250 : 5000;
  return 0;
}

export function sentToday(today = new Date().toISOString().slice(0, 10)): number {
  try {
    const v = JSON.parse(localStorage.getItem(DAY_KEY) || '{}');
    return v.day === today ? Number(v.count) || 0 : 0;
  } catch {
    return 0;
  }
}

export function countSend(today = new Date().toISOString().slice(0, 10)) {
  localStorage.setItem(DAY_KEY, JSON.stringify({ day: today, count: sentToday(today) + 1 }));
}

export interface SendProgress {
  sent: number;
  failed: number;
  left: number;
  stoppedBecause?: string;
}

/**
 * The contact behind a recipient, and whether anyone matching has opted out.
 * A shared campaign may be carried on by a colleague, whose local contact
 * numbers are different, so the number alone is never trusted: it could be
 * another customer entirely.
 */
export async function contactForRecipient(r: Recipient): Promise<{ contact: { name: string; email: string }; optedOut: boolean }> {
  const all = (await db.contacts.toArray()).filter((c) => !(c as any).isDeleted);
  const email = r.email.trim().toLowerCase();
  const shared = r.contactSyncId ? all.find((c) => (c as any).syncId === r.contactSyncId) : undefined;
  const numbered = !r.contactSyncId && r.contactId ? all.find((c) => c.id === r.contactId && c.name === r.name) : undefined;
  const sameEmail = all.filter((c) => (c.email || '').trim().toLowerCase() === email);
  const matches = [shared, numbered, ...sameEmail].filter(Boolean) as typeof all;
  return { contact: matches[0] || { name: r.name, email: r.email }, optedOut: matches.some((c) => (c as any).marketingConsent === 'opted_out') };
}

export async function sendCampaign(
  campaignId: string,
  ctx: Omit<MergeContext, 'unsubscribeUrl' | 'unsubscribeMailto'>,
  onProgress: (p: SendProgress) => void,
  shouldStop: () => boolean,
  delayMs = 1500
): Promise<SendProgress> {
  const status = await mailStatus();
  if (!status.canSend) throw new Error('Allow email sending first.');
  const limit = dailyLimit(status.provider, status.from || loadIdentity()?.email || '');
  const relay = loadRelaySettings();
  let campaign = (await db.campaigns.get(campaignId)) as Campaign;
  if (!campaign) throw new Error('Campaign not found.');
  campaign = { ...campaign, status: 'sending', startedAt: campaign.startedAt || new Date().toISOString() };
  await db.campaigns.put(campaign);

  let sent = 0, failed = 0;
  const report = (stoppedBecause?: string): SendProgress => ({ sent, failed, left: campaign.recipients.filter(r => r.status === 'queued').length, stoppedBecause });

  for (let i = 0; i < campaign.recipients.length; i++) {
    const r = campaign.recipients[i];
    if (r.status !== 'queued') continue;
    if (shouldStop() || !workspaceIsCurrent()) return pause('Paused.');
    if (sentToday() >= limit) return pause(`Stopped at today's sending limit for your mailbox (${limit}). Carry on tomorrow.`);

    // Re-check the suppression list right before each send.
    if (await db.marketingSuppressions.get(r.email)) {
      campaign.recipients[i] = { ...r, status: 'skipped', error: 'Unsubscribed' };
      await db.campaigns.put({ ...campaign, updatedAt: new Date().toISOString() });
      continue;
    }
    const { contact, optedOut } = await contactForRecipient(r);
    if (optedOut) {
      campaign.recipients[i] = { ...r, status: 'skipped', error: 'Unsubscribed' };
      await db.campaigns.put({ ...campaign, updatedAt: new Date().toISOString() });
      continue;
    }
    const unsub = relay ? await unsubscribeUrl(relay.url, campaign, r.email, relay.storageKey) : undefined;
    const mailto = `mailto:${status.from}?subject=Unsubscribe`;
    const email = renderCampaignEmail(campaign, contact as any, { ...ctx, unsubscribeUrl: unsub, unsubscribeMailto: mailto });
    const headers: Record<string, string> = { 'List-Unsubscribe': unsub ? `<${unsub}>, <${mailto}>` : `<${mailto}>`, 'X-Biscuit-Campaign': campaign.code || campaign.id };
    if (unsub) headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
    try {
      await sendMail({ to: [r.email], subject: email.subject, text: email.text, html: email.html, headers });
      campaign.recipients[i] = { ...r, status: 'sent', sentAt: new Date().toISOString(), error: undefined };
      sent++;
      countSend();
    } catch (e: any) {
      const msg = String(e?.message || 'Failed');
      if (/\(429\)|\(403\)|rate|quota|limit/i.test(msg)) {
        await db.campaigns.put({ ...campaign, updatedAt: new Date().toISOString() });
        return pause(`Your mailbox asked Biscuit to slow down: ${msg}. Carry on later.`);
      }
      campaign.recipients[i] = { ...r, status: 'failed', error: msg.slice(0, 200) };
      failed++;
    }
    await db.campaigns.put({ ...campaign, updatedAt: new Date().toISOString() });
    onProgress(report());
    if (delayMs) await new Promise(res => setTimeout(res, delayMs));
  }
  campaign = { ...campaign, status: 'sent', finishedAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  await db.campaigns.put(campaign);
  return report();

  async function pause(why: string): Promise<SendProgress> {
    campaign = { ...campaign, status: 'paused', updatedAt: new Date().toISOString() };
    await db.campaigns.put(campaign);
    const p = report(why);
    onProgress(p);
    return p;
  }
}
